import { requirePlatformSetting } from './admin-settings.js';
import { createHash, randomUUID } from 'node:crypto';
import { eligiblePaymentMethods, planAccess, razorpayMandateAuthTypes, seatCount, trialDays, trialDuration, workspaceCount } from '../../shared/billing.js';
import { BillingDraft, BillingEvent, BillingMandate, BillingNotification, BillingPayment, BillingSubscription } from './billing-models.js';
import { billingConfig, checkoutSelection, currentTerms, pricingConfig, requirePurchasable, selectedPlan } from './billing-config.js';
import { mandateId } from './cashfree.js';
import { billingGateway, mandateSnapshot, providerName, recordProvider } from './billing-gateways.js';
import { Company, User } from './models.js';
import { withRegistrationTransaction } from './database.js';
import { accessTerms, hasSubscriptionAccess, teamFitsPlan } from './billing-access.js';
import { businessDetails } from './onboarding.js';
import { HttpError } from './validation.js';

export const day = 86_400_000;
export const hour = 3_600_000;
export const billingTransaction = (write) => withRegistrationTransaction(write, { required: true });

export async function recordEvent({ key, type, company, subscription, user, at = new Date(), details }, session) {
  await BillingEvent.updateOne({ key }, { $setOnInsert: { key, type, company, subscription, user, at, details } }, { upsert: true, session });
}

export async function scheduleNotice(subscription, type, dueAt, session, suffix = '') {
  const key = `${subscription._id}:${type}${suffix}`;
  await BillingNotification.updateOne({ key }, { $setOnInsert: {
    key, company: subscription.company, subscription: subscription._id, type, dueAt,
  } }, { upsert: true, session });
}

const sameId = (a, b) => a != null && b != null && String(a) === String(b);

export function assertBillingOwner(user, company) {
  if (company?.demo || (company && !sameId(user._id, company.owner))) throw new HttpError(403, 'Only the workspace owner can manage subscription billing.');
}

export function gatewayFor(mandate, config = billingConfig()) {
  if (mandate.mode !== config.mode || recordProvider(mandate) !== config.provider) {
    throw new HttpError(503, 'This authorization belongs to a different payment gateway environment.');
  }
  return billingGateway(config);
}

function trialKey(user, company) {
  const policy = process.env.BILLING_TRIAL_POLICY || 'account';
  const taxId = company.taxId;
  const subject = policy === 'business' && company.country && (taxId || company.name)
    ? [company.country, taxId || company.name.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()].join(':')
    : user.email;
  return createHash('sha256').update(subject).digest('hex');
}

async function scheduleTrialNotices(subscription, now, session) {
  for (const [type, offset] of [['welcome', 0], ['progress', 2], ['ending', 4], ['last-day', 6], ['expired', trialDays]]) {
    await scheduleNotice(subscription, type, new Date(+now + offset * day), session);
  }
}

async function createTrialSubscription(user, company, selection, config, now, session) {
  const priced = await pricingConfig(session, config);
  requirePurchasable(selection, priced);
  const key = trialKey(user, company);
  if (await BillingSubscription.exists({ trialKey: key }).session(session)) throw new HttpError(409, 'This account or business has already used its free trial.', 'TRIAL_USED');
  const [subscription] = await BillingSubscription.create([{
    user: user._id, company: company._id, workspace: company._id, terms: currentTerms(selection, priced),
    mode: config.mode, provider: config.provider, status: 'trialing', trialStart: now,
    trialEnd: new Date(+now + trialDuration), trialKey: key,
  }], { session });
  await scheduleTrialNotices(subscription, now, session);
  await recordEvent({ key: `subscription:${subscription._id}:trial`, type: 'trial-activated',
    company: company._id, subscription: subscription._id, user: user._id, at: now, details: selection }, session);
}

export async function startTrial(account, input, now = new Date()) {
  await requirePlatformSetting('trial-enrollment');
  const business = businessDetails(input.business);
  const config = billingConfig();
  try {
    return await billingTransaction(async (session) => {
      const user = await User.findOne({ _id: account._id, verified: true, trialAccount: true }).session(session);
      if (!user) throw new HttpError(409, 'Choose a plan and verify your account to start a free trial.');
      if (user.company) return Company.findOne({ _id: user.company, owner: user._id }).session(session);
      const draft = await BillingDraft.findOne({ user: user._id }).session(session);
      if (!draft) throw new HttpError(409, 'Choose a plan to start your free trial.');
      if (draft.mandate) throw new HttpError(409, 'Close or finish the pending payment authorization before continuing.');
      const selection = selectedPlan(input.selection ?? draft.selection);
      const [company] = await Company.create([{ ...business, timeZone: business.country === 'IN' ? 'Asia/Kolkata' : 'UTC', owner: user._id, billingManaged: true }], { session });
      user.company = company._id;
      await user.save({ session });
      await createTrialSubscription(user, company, selection, config, now, session);
      await draft.deleteOne({ session });
      return company;
    });
  } catch (error) {
    if (error.code !== 11000 || !error.keyPattern?.trialKey) throw error;
    throw new HttpError(409, 'This account or business has already used its free trial.', 'TRIAL_USED');
  }
}

export async function startWorkspaceTrial(user, company, input, now = new Date()) {
  await requirePlatformSetting('trial-enrollment');
  if (!company) throw new HttpError(409, 'Set up your organization to start your trial.');
  assertBillingOwner(user, company);
  const selection = selectedPlan(input);
  const config = billingConfig();
  try {
    await billingTransaction(async (session) => {
      const current = await Company.findById(company._id).select('+taxId').session(session);
      if (!current) throw new HttpError(404, 'Your workspace is unavailable.');
      assertBillingOwner(user, current);
      if (await BillingSubscription.exists({ company: current._id }).session(session)) throw new HttpError(409, 'This workspace already has a subscription.');
      if (await BillingDraft.exists({ user: user._id, mandate: { $ne: null } }).session(session)) throw new HttpError(409, 'Close the pending payment authorization before continuing.');
      await lockBillingWorkspace(current, session);
      await teamFitsPlan(current, selection, session);
      await createTrialSubscription(user, current, selection, config, now, session);
    });
  } catch (error) {
    if (error.code !== 11000 || !error.keyPattern?.trialKey) throw error;
    throw new HttpError(409, 'This account or business has already used its free trial.', 'TRIAL_USED');
  }
}

function sameTerms(first, second) {
  return first.plan === second.plan && first.cycle === second.cycle &&
    seatCount(first) === seatCount(second) && workspaceCount(first) === workspaceCount(second);
}

function checkedMandate(mandate, remote) {
  const snapshot = mandateSnapshot(mandate, remote);
  const razorpay = recordProvider(mandate) === 'razorpay';
  if (snapshot?.reference !== mandateId(mandate) || !snapshot.id ||
      (mandate.gatewayId && mandate.gatewayId !== snapshot.id) ||
      snapshot.currency !== 'INR' || snapshot.amountCents !== 0 ||
      ((!razorpay || snapshot.state === 'authorized') && snapshot.maxCents !== mandate.terms.amountCents) ||
      (snapshot.state === 'authorized' && !mandate.methods.includes(snapshot.method))) {
    throw new HttpError(502, `${providerName(recordProvider(mandate))} could not confirm a ₹0 authorization for this plan.`, 'INVALID_MANDATE');
  }
  return snapshot;
}

async function claimGatewayCreation(mandate) {
  if (recordProvider(mandate) !== 'razorpay') return;
  const startedAt = new Date();
  const claimed = await BillingMandate.updateOne({ _id: mandate._id, status: 'creating', gatewayCreationStartedAt: null,
    revokeRequested: { $ne: true } }, { $set: { gatewayCreationStartedAt: startedAt } });
  if (!claimed.modifiedCount) {
    throw new HttpError(409, 'The AutoPay link is still being prepared. Resume checkout in a moment.');
  }
  mandate.gatewayCreationStartedAt = startedAt;
}

async function reserveMandate(user, company, selection, expectedAmount, config, authType) {
  assertBillingOwner(user, company);
  const now = new Date();
  return billingTransaction(async (session) => {
    const priced = await pricingConfig(session, config);
    const terms = currentTerms(selection, priced);
    const draft = await BillingDraft.findOne({ user: user._id }).session(session);
    if (!company && (!draft?.business || draft.step !== 2)) throw new HttpError(409, 'Complete your company details first.');
    const subscription = company ? await BillingSubscription.findOne({ company: company._id }).session(session) : null;
    if (subscription?.pendingUpgrade) throw new HttpError(409, 'Finish or close your pending upgrade checkout first.');
    if (company) {
      company = await Company.findById(company._id).select('+taxId').session(session);
      if (!company) throw new HttpError(409, 'Your workspace is unavailable.');
      assertBillingOwner(user, company);
      await teamFitsPlan(company, terms, session);
      if (subscription?.mandate && (subscription.mode !== config.mode || recordProvider(subscription) !== config.provider)) {
        throw new HttpError(409, 'This subscription belongs to a different payment gateway environment.');
      }
      const payment = subscription?.payment ? await BillingPayment.findById(subscription.payment).session(session).lean() : null;
      if (payment && ['submitting', 'pending'].includes(payment.status)) throw new HttpError(409, 'Wait for the current billing payment to settle before changing the mandate.');
      if (payment?.status === 'failed' && subscription.status !== 'cancelled' &&
          !sameTerms(subscription.terms, terms)) {
        throw new HttpError(409, 'Resolve the failed payment before changing plans. You can replace the payment method for the current plan.');
      }
    }

    const pointer = subscription ? subscription.pendingMandate : draft?.mandate;
    if (pointer) {
      const pending = await BillingMandate.findById(pointer).session(session);
      if (pending && pending.mode === config.mode && recordProvider(pending) === config.provider && sameId(pending.user, user._id) &&
          ['creating', 'pending'].includes(pending.status) && Math.max(+pending.checkoutExpires, +(pending.bankApprovalUntil ?? 0)) > +now) {
        if (!sameTerms(pending.terms, terms)) {
          throw new HttpError(409, 'Close the pending payment authorization before changing plans.');
        }
        if (authType && authType !== (pending.authType ?? 'netbanking')) {
          throw new HttpError(409, 'Close the pending payment authorization before changing how you approve AutoPay.');
        }
        if (pending.terms.amountCents !== expectedAmount) throw new HttpError(409, 'The quoted amount changed. Refresh your billing details.');
        return pending;
      }
      if (pending) await BillingMandate.updateOne({ _id: pending._id, status: { $in: ['creating', 'pending', 'failed'] } },
        { $set: { status: 'superseded', revokeRequested: true } }, { session });
    }

    requirePurchasable(selection, priced);
    const methods = eligiblePaymentMethods(terms, config);
    if (!methods.length) throw new HttpError(409, 'No payment method supports this amount. Choose another billing period or quantity.');
    if (terms.amountCents !== expectedAmount) throw new HttpError(409, 'The quoted amount changed. Refresh your billing details.');
    const companyIdentity = company ?? draft.business;
    const key = trialKey(user, companyIdentity);
    const usedTrial = await BillingSubscription.exists({ trialKey: key }).session(session);
    let purpose = subscription ? 'change' : usedTrial ? 'subscribe' : 'trial';
    if (!company && usedTrial) throw new HttpError(409, 'This account or business has already used its free trial.', 'TRIAL_USED');
    if (subscription?.status === 'cancelled' && !hasSubscriptionAccess(subscription, now)) purpose = 'subscribe';
    if (subscription?.status === 'cancelled' && purpose === 'change' &&
        !sameTerms(subscription.terms, terms)) {
      throw new HttpError(409, 'The current plan stays available until access ends. You can resume it now or choose a new plan after that date.');
    }
    const [mandate] = await BillingMandate.create([{
      user: user._id, company: company?._id, subscription: subscription?._id, purpose, terms, methods, authType, mode: config.mode, provider: config.provider,
      status: 'creating', merchantCustomerRef: `brc-${user._id}`, requestId: randomUUID(), checkoutExpires: new Date(+now + 45 * 60_000),
    }], { session });
    if (subscription) {
      subscription.pendingMandate = mandate._id;
      await subscription.save({ session });
    } else {
      await BillingDraft.updateOne({ user: user._id }, { $set: { selection, mandate: mandate._id } }, { upsert: true, session });
    }
    await recordEvent({ key: `mandate:${mandate._id}:checkout`, type: 'checkout-started', user: user._id,
      company: company?._id, subscription: subscription?._id, details: { plan: terms.plan, cycle: terms.cycle } }, session);
    return mandate;
  });
}

export async function beginCheckout(user, company, input, origin) {
  const config = billingConfig();
  const client = billingGateway(config);
  const selection = checkoutSelection(input.selection);
  const authType = config.provider === 'razorpay' ? input.authType : undefined;
  if (authType !== undefined && !razorpayMandateAuthTypes.includes(authType)) {
    throw new HttpError(400, 'Choose a supported bank authorization method.');
  }
  const phone = typeof input.phone === 'string' ? input.phone.trim() : (user.phone || '').replace(/^\+91/, '');
  if (!/^[6-9]\d{9}$/.test(phone)) throw new HttpError(400, 'Enter a 10-digit Indian mobile number.');
  const mandate = await reserveMandate(user, company, selection, input.amountCents, config, authType);
  const destination = company ? 'billing' : 'onboarding';
  const returnUrl = new URL(`/api/billing/cashfree/return?destination=${destination}`, origin).href;
  let remote;
  try {
    remote = await client.get(mandate);
  } catch (error) {
    if (mandate.status !== 'creating' || error.providerStatus !== 404) throw error;
    await claimGatewayCreation(mandate);
    try {
      remote = await client.create(mandate, user, phone, returnUrl);
    } catch (creationError) {
      if (config.provider === 'razorpay') {
        if ([400, 401, 403, 422].includes(creationError.providerStatus)) {
          await billingTransaction(async (session) => {
            const failed = await BillingMandate.updateOne({ _id: mandate._id, status: 'creating', gatewayId: null },
              { $set: { status: 'failed' } }, { session });
            if (failed.modifiedCount) await clearMandatePointer(mandate, session);
          });
          throw creationError;
        }
        remote = await client.get(mandate).catch(() => { throw creationError; });
      } else {
        if (creationError.providerStatus !== 409) throw creationError;
        remote = await client.get(mandate);
      }
    }
  }
  return checkoutResult(mandate, remote, destination);
}

export async function resumeCheckout(user, company) {
  assertBillingOwner(user, company);
  const mandate = await pendingMandate(user, company);
  if (!mandate || !['creating', 'pending'].includes(mandate.status)) {
    throw new HttpError(409, 'This AutoPay checkout has ended. Start a new setup from Plan and Billing.');
  }
  try {
    return await checkoutResult(mandate, await gatewayFor(mandate).get(mandate), company ? 'billing' : 'onboarding');
  } catch (error) {
    if (error.providerStatus !== 404 || mandate.status !== 'creating') throw error;
    throw new HttpError(409, 'The AutoPay link is still being prepared. Resume checkout in a moment, or close it to start over.');
  }
}

async function checkoutResult(mandate, remote, destination) {
  let snapshot;
  try {
    snapshot = checkedMandate(mandate, remote);
  } catch (error) {
    await BillingMandate.updateOne({ _id: mandate._id, status: { $in: ['creating', 'pending'] } },
      { $set: { status: 'failed', revokeRequested: true } });
    throw error;
  }
  if (snapshot.state === 'authorized') {
    await applyAuthorization(mandate, remote);
    if (!await BillingMandate.exists({ _id: mandate._id, status: 'authorized' })) {
      throw new HttpError(409, 'This checkout is closed. Refresh your billing status.');
    }
    return { confirmed: true };
  }
  const closed = ['failed', 'revoked'].includes(snapshot.state);
  const saved = await BillingMandate.updateOne({ _id: mandate._id, status: { $in: ['creating', 'pending'] }, revokeRequested: { $ne: true } },
    { $set: { status: closed ? 'failed' : 'pending', gatewayId: snapshot.id, gatewayOrderId: snapshot.orderId,
      customerId: snapshot.customerId, gatewayTokenId: snapshot.tokenId,
      ...(snapshot.bankPending && { bankApprovalUntil: new Date(+mandate.checkoutExpires + 10 * day) }),
      ...(closed && { revokeRequested: true }) } });
  if (!saved.matchedCount || closed) throw new HttpError(409, 'This checkout has closed. Refresh your billing status.');
  if (!snapshot.sessionId && !snapshot.checkoutUrl) return { awaiting: true };
  return { ...(snapshot.sessionId && { sessionId: snapshot.sessionId }), ...(snapshot.checkoutUrl && { url: snapshot.checkoutUrl }),
    provider: recordProvider(mandate), mode: mandate.mode, destination };
}

export async function lockBillingWorkspace(company, session) {
  const result = await Company.updateOne({ _id: company._id, owner: company.owner, $or: [
    { teamLockUntil: null }, { teamLockUntil: { $lte: new Date() } },
  ] }, { $set: { billingManaged: true }, $inc: { billingRevision: 1 } }, { session });
  if (!result.matchedCount) throw new HttpError(409, 'A workspace membership change is in progress. Try again.');
}

export async function applyAuthorization(mandate, remote, now = new Date()) {
  const snapshot = checkedMandate(mandate, remote);
  if (snapshot.state !== 'authorized') return false;
  return commitAuthorization(mandate, snapshot, now).catch(async (error) => {
    if (error.code !== 'TRIAL_USED' && !(error.code === 11000 && error.keyPattern?.trialKey)) throw error;
    await BillingMandate.updateOne({ _id: mandate._id, status: { $in: ['creating', 'pending'] } },
      { $set: { status: 'failed', revokeRequested: true } });
    await recordEvent({ key: `mandate:${mandate._id}:ineligible`, type: 'trial-ineligible', user: mandate.user, at: now });
    return false;
  });
}

async function commitAuthorization(mandate, snapshot, now) {
  return billingTransaction(async (session) => {
    const current = await BillingMandate.findOne({ _id: mandate._id, status: { $in: ['creating', 'pending'] },
      revokeRequested: { $ne: true } }).session(session);
    if (!current) return false;
    const user = await User.findOne({ _id: current.user, verified: true }).session(session);
    if (!user) throw new HttpError(409, 'The account for this authorization is unavailable.');
    const draft = await BillingDraft.findOne({ user: user._id }).session(session);
    let company = user.company ? await Company.findById(user.company).select('+taxId').session(session) : null;
    let subscription = current.subscription ? await BillingSubscription.findById(current.subscription).session(session) : null;
    if (company && !sameId(company.owner, user._id)) {
      current.status = 'superseded';
      current.revokeRequested = true;
      await current.save({ session });
      return false;
    }
    assertBillingOwner(user, company);
    if (subscription ? !sameId(subscription.pendingMandate, current._id) || !sameId(subscription.company, company?._id)
      : !sameId(draft?.mandate, current._id) || (company && !sameId(company._id, current.company))) return false;
    if (!company) {
      if (user.company || !user.trialAccount || !draft?.business) throw new HttpError(409, 'Company onboarding is incomplete.');
      const business = draft.business.toObject();
      [company] = await Company.create([{ ...business, timeZone: business.country === 'IN' ? 'Asia/Kolkata' : 'UTC', owner: user._id, billingManaged: true }], { session });
      user.company = company._id;
      await user.save({ session });
    } else {
      await lockBillingWorkspace(company, session);
      await teamFitsPlan(company, current.terms, session);
    }
    const config = billingConfig();
    if (!subscription) {
      const trialing = current.purpose === 'trial';
      const key = trialKey(user, company);
      if (trialing && await BillingSubscription.exists({ trialKey: key }).session(session)) {
        throw new HttpError(409, 'This account or business has already used its free trial.', 'TRIAL_USED');
      }
      const trialEnd = trialing ? new Date(+now + trialDuration) : undefined;
      [subscription] = await BillingSubscription.create([{
        user: user._id, company: company._id, workspace: company._id, mode: current.mode, provider: recordProvider(current),
        mandate: current._id, terms: current.terms, status: trialing ? 'trialing' : 'past_due',
        ...(trialing && { trialStart: now, trialEnd, trialKey: key }),
        nextBillAt: trialEnd ?? now, graceUntil: new Date(+(trialEnd ?? now) + config.graceHours * hour),
      }], { session });
      if (trialing) await scheduleTrialNotices(subscription, now, session);
    } else {
      const payment = subscription.payment ? await BillingPayment.findById(subscription.payment).session(session) : null;
      if (payment && ['submitting', 'pending'].includes(payment.status)) throw new HttpError(409, 'A payment is processing. Try again once it settles.');
      if (payment?.status === 'queued') {
        payment.status = 'cancelled';
        await payment.save({ session });
        subscription.payment = undefined;
      }
      const firstAuthorization = !subscription.mandate;
      if (!firstAuthorization) await BillingMandate.updateOne({ _id: subscription.mandate }, { $set: { status: 'superseded', revokeRequested: true } }, { session });
      subscription.mandate = current._id;
      subscription.pendingMandate = undefined;
      subscription.accessTerms ??= subscription.terms.toObject();
      subscription.terms = current.terms;
      subscription.provider = recordProvider(current);
      subscription.mode = current.mode;
      if (firstAuthorization || subscription.status === 'cancelled') {
        subscription.cancelledAt = undefined;
        subscription.status = +subscription.paidThrough > +now ? 'active' : +subscription.trialEnd > +now ? 'trialing' : 'past_due';
        subscription.nextBillAt = +subscription.paidThrough > +now ? subscription.paidThrough : +subscription.trialEnd > +now ? subscription.trialEnd : now;
        subscription.graceUntil = new Date(+subscription.nextBillAt + config.graceHours * hour);
        subscription.payment = undefined;
      }
      if (payment?.status === 'failed' && subscription.payment) subscription.retryRequested = true;
      await subscription.save({ session });
    }
    current.status = 'authorized';
    current.company = company._id;
    current.subscription = subscription._id;
    current.set({ gatewayId: snapshot.id, gatewayOrderId: snapshot.orderId, gatewayTokenId: snapshot.tokenId,
      customerId: snapshot.customerId, method: snapshot.method, last4: snapshot.last4, authorizedAt: now });
    await current.save({ session });
    if (draft) await BillingDraft.deleteOne({ _id: draft._id }, { session });
    await recordEvent({ key: `mandate:${current._id}:authorized`, type: current.purpose === 'trial' ? 'trial-activated' : 'mandate-authorized',
      company: company._id, subscription: subscription._id, user: user._id, at: now,
      details: { plan: subscription.terms.plan, cycle: subscription.terms.cycle, amountCents: subscription.terms.amountCents } }, session);
    return true;
  });
}

export async function reconcileMandate(mandate) {
  if (!mandate || !['creating', 'pending'].includes(mandate.status)) return;
  let remote;
  try {
    remote = await gatewayFor(mandate).get(mandate);
  } catch (error) {
    if (error.providerStatus === 404 && mandate.status === 'creating') return;
    throw error;
  }
  let snapshot;
  try {
    snapshot = checkedMandate(mandate, remote);
  } catch (error) {
    await BillingMandate.updateOne({ _id: mandate._id, status: { $in: ['creating', 'pending'] } },
      { $set: { status: 'failed', revokeRequested: true } });
    throw error;
  }
  if (snapshot.state === 'authorized') return applyAuthorization(mandate, remote);
  if (snapshot.state === 'pending' && (snapshot.orderId || snapshot.bankPending || snapshot.tokenId)) {
    const fields = {
      ...(snapshot.orderId && { gatewayId: snapshot.id, gatewayOrderId: snapshot.orderId, customerId: snapshot.customerId, status: 'pending' }),
      ...(snapshot.tokenId && { gatewayTokenId: snapshot.tokenId }),
      ...(snapshot.bankPending && { bankApprovalUntil: new Date(+mandate.checkoutExpires + 10 * day) }),
    };
    await BillingMandate.updateOne({ _id: mandate._id, status: { $in: ['creating', 'pending'] } }, { $set: fields });
  }
  if (['failed', 'revoked', 'paused'].includes(snapshot.state)) {
    await billingTransaction(async (session) => {
      const updated = await BillingMandate.updateOne({ _id: mandate._id, status: { $in: ['creating', 'pending'] } }, {
        $set: { status: 'failed', revokeRequested: true },
      }, { session });
      if (updated.modifiedCount) await recordEvent({ key: `mandate:${mandate._id}:failed`, type: 'authorization-failed',
        company: mandate.company, subscription: mandate.subscription, user: mandate.user }, session);
    });
  }
}

export async function pendingMandate(user, company, session = null) {
  const subscription = company ? await BillingSubscription.findOne({ company: company._id }).session(session).lean() : null;
  const draft = !subscription ? await BillingDraft.findOne({ user: user._id }).session(session).lean() : null;
  const id = subscription?.pendingMandate ?? draft?.mandate;
  return id ? BillingMandate.findOne({ _id: id, user: user._id }).session(session).lean() : null;
}

async function clearMandatePointer(mandate, session) {
  await BillingDraft.updateOne({ user: mandate.user, mandate: mandate._id }, { $unset: { mandate: '' } }, { session });
  if (mandate.subscription) await BillingSubscription.updateOne({ _id: mandate.subscription, pendingMandate: mandate._id },
    { $unset: { pendingMandate: '' } }, { session });
}

export async function discardMandate(user, company) {
  assertBillingOwner(user, company);
  await billingTransaction(async (session) => {
    const pending = await pendingMandate(user, company, session);
    if (!pending) return;
    const result = await BillingMandate.updateOne({ _id: pending._id, status: { $in: ['creating', 'pending', 'failed'] } },
      { $set: { status: 'superseded', revokeRequested: true } }, { session });
    if (!result.matchedCount) return;
    await clearMandatePointer(pending, session);
    await recordEvent({ key: `mandate:${pending._id}:discarded`, type: 'checkout-discarded', company: company?._id, user: user._id }, session);
  });
}

export async function cancelSubscription(user, company, now = new Date()) {
  assertBillingOwner(user, company);
  if (!company) throw new HttpError(404, 'No workspace subscription was found.');
  return billingTransaction(async (session) => {
    const subscription = await BillingSubscription.findOne({ company: company._id }).session(session);
    if (!subscription) throw new HttpError(404, 'No workspace subscription was found.');
    if (subscription.pendingUpgrade) throw new HttpError(409, 'Finish or close your pending upgrade checkout first.');
    if (subscription.status === 'cancelled') return;
    await lockBillingWorkspace(company, session);
    const payment = subscription.payment ? await BillingPayment.findById(subscription.payment).session(session) : null;
    if (payment?.status === 'queued') {
      payment.status = 'cancelled';
      await payment.save({ session });
    }
    const mandates = [subscription.mandate, subscription.pendingMandate].filter(Boolean);
    await BillingMandate.updateMany({ _id: { $in: mandates } }, { $set: { revokeRequested: true } }, { session });
    subscription.status = 'cancelled';
    subscription.cancelledAt = now;
    subscription.pendingMandate = undefined;
    subscription.nextBillAt = undefined;
    subscription.graceUntil = undefined;
    await subscription.save({ session });
    await recordEvent({ key: `subscription:${subscription._id}:cancel:${+now}`, type: 'subscription-cancelled', company: company._id,
      subscription: subscription._id, user: user._id, at: now }, session);
  });
}

export function subscriptionView(subscription, mandate, now = new Date()) {
  if (!subscription) return null;
  const trialTime = +subscription.trialEnd - +now;
  const due = subscription.status === 'trialing' ? trialTime <= 0 : subscription.status === 'active' &&
    (+subscription.nextBillAt <= +now || +subscription.paidThrough <= +now);
  return {
    id: String(subscription._id), ...subscription.terms, mode: subscription.mode, provider: recordProvider(subscription),
    status: due ? 'past_due' : subscription.status,
    trialStart: subscription.trialStart, trialEnd: subscription.trialEnd,
    daysRemaining: Math.max(0, Math.ceil((trialTime || 0) / day)), paidThrough: subscription.paidThrough,
    nextBillAt: subscription.nextBillAt, graceUntil: subscription.graceUntil, cancelledAt: subscription.cancelledAt,
    access: hasSubscriptionAccess(subscription, now), features: planAccess(accessTerms(subscription).plan),
    accessPlan: accessTerms(subscription).plan, currentTerms: accessTerms(subscription), usersPerWorkspace: seatCount(subscription.terms),
    workspaceLimit: workspaceCount(accessTerms(subscription)), authorized: Boolean(subscription.mandate),
    paymentMethod: mandate?.method ? { method: mandate.method, last4: mandate.last4, status: mandate.status } : null,
  };
}
