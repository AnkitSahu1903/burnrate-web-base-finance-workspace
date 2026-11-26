import { isPlanUpgrade, minimumCheckoutAmountCents, nextPeriod, seatCount, workspaceCount } from '../../shared/billing.js';
import { accessTerms, hasSubscriptionAccess, teamFitsPlan } from './billing-access.js';
import { billingConfig, checkoutSelection, currentTerms, promoCheckoutTerms } from './billing-config.js';
import { recordProvider } from './billing-gateways.js';
import { BillingMandate, BillingPayment, BillingSubscription, BillingUpgrade } from './billing-models.js';
import { assertBillingOwner, billingTransaction, lockBillingWorkspace, recordEvent, scheduleNotice } from './billing-subscriptions.js';
import { razorpayClient, razorpayId, razorpayStandardCheckout, upgradeLinkSnapshot, verifiedCheckoutSignature } from './razorpay.js';
import { HttpError } from './validation.js';

export const upgradeCheckoutEnabled = (config) => Boolean(config.paymentLinksEnabled);

function requireCheckoutConfig(upgrade, config = billingConfig()) {
  if (!upgradeCheckoutEnabled(config) || (upgrade && upgrade.mode !== config.mode)) {
    throw new HttpError(503, 'Razorpay checkout is unavailable.', 'BILLING_UNAVAILABLE');
  }
  return config;
}

function gatewayForUpgrade(upgrade, config) {
  return razorpayClient(requireCheckoutConfig(upgrade, config));
}

async function reserveUpgrade(company, input, config, now, kind) {
  return billingTransaction(async (session) => {
    const subscription = await BillingSubscription.findOne({ company: company._id }).session(session);
    if (!subscription) throw new HttpError(409, 'Start a workspace plan before paying.');
    const current = accessTerms(subscription);
    const standardCheckout = kind === 'standard';
    const planPayment = kind === 'plan-payment' || standardCheckout;
    const oneTime = kind !== 'upgrade';
    if (kind === 'renewal' && hasSubscriptionAccess(subscription, now)) throw new HttpError(409, 'Your workspace already has access for the current period.');
    if (kind === 'upgrade' && !isPlanUpgrade(current.plan, input.plan)) throw new HttpError(400, 'Choose a higher plan to upgrade.');
    if (subscription.mandate && (subscription.mode !== config.mode || recordProvider(subscription) !== config.provider)) {
      throw new HttpError(409, 'This workspace has an AutoPay mandate in another payment environment.');
    }
    const selection = kind === 'renewal' ? null : checkoutSelection(planPayment ? input.selection : {
      plan: input.plan, cycle: current.cycle, seats: seatCount(current), workspaces: workspaceCount(current),
    });
    const { terms, promo } = standardCheckout && input.promoCode !== undefined ? promoCheckoutTerms(selection, input.promoCode, config) :
      { terms: selection ? currentTerms(selection, config) : subscription.terms };
    if (!Number.isSafeInteger(terms.amountCents) || terms.amountCents < minimumCheckoutAmountCents) throw new HttpError(409, 'This plan has no payable amount.');
    if ((standardCheckout ? input.amount : input.amountCents) !== terms.amountCents) {
      throw new HttpError(409, 'The payment amount changed. Refresh your plan details.');
    }
    if (subscription.pendingUpgrade) {
      const saved = await BillingUpgrade.findById(subscription.pendingUpgrade).session(session);
      if (saved?.status === 'open') {
        if (saved.mode !== config.mode || Boolean(saved.standardCheckout) !== standardCheckout ||
            Boolean(saved.oneTime) !== oneTime || saved.terms.plan !== terms.plan ||
            saved.terms.cycle !== terms.cycle || seatCount(saved.terms) !== seatCount(terms) ||
            workspaceCount(saved.terms) !== workspaceCount(terms) || saved.terms.amountCents !== terms.amountCents ||
            saved.promo?.code !== promo?.code || saved.promo?.discountCents !== promo?.discountCents) {
          throw new HttpError(409, 'Close the existing checkout before starting a different payment.');
        }
        return saved;
      }
    }
    if (subscription.pendingMandate && !planPayment) throw new HttpError(409, 'Finish or close your pending AutoPay setup before continuing.');
    if (subscription.payment && await BillingPayment.exists({ _id: subscription.payment,
      status: { $in: ['queued', 'submitting', 'pending'] } }).session(session)) {
      throw new HttpError(409, 'Wait for the current payment to finish before starting another payment.');
    }
    if (planPayment) {
      await lockBillingWorkspace(company, session);
      await teamFitsPlan(company, terms, session);
      if (subscription.pendingMandate) {
        await BillingMandate.updateOne({ _id: subscription.pendingMandate, status: { $in: ['creating', 'pending', 'failed'] } },
          { $set: { status: 'superseded', revokeRequested: true } }, { session });
        subscription.pendingMandate = undefined;
      }
    }
    const [upgrade] = await BillingUpgrade.create([{ company: company._id, subscription: subscription._id, terms, promo,
      mode: config.mode, oneTime, standardCheckout, status: 'open', expiresAt: new Date(+now + 45 * 60_000) }], { session });
    subscription.pendingUpgrade = upgrade._id;
    await subscription.save({ session });
    return upgrade;
  });
}

export async function beginUpgrade(user, company, input, origin, kind = 'upgrade') {
  if (!company) throw new HttpError(409, 'Create a workspace before paying.');
  assertBillingOwner(user, company);
  const config = billingConfig();
  const gateway = gatewayForUpgrade(null, config);
  const now = new Date();
  const upgrade = await reserveUpgrade(company, input, config, now, kind);
  return openUpgrade(upgrade, gateway, origin, now);
}

export async function resumeUpgrade(upgrade, origin) {
  if (!upgrade) throw new HttpError(404, 'Checkout not found.');
  if (upgrade.status !== 'open') return { id: String(upgrade._id), status: upgrade.status };
  if (upgrade.standardCheckout) return openStandardOrder(upgrade, requireCheckoutConfig(upgrade), new Date());
  return openUpgrade(upgrade, gatewayForUpgrade(upgrade), origin, new Date());
}

export async function beginStandardCheckout(user, company, input) {
  if (!company) throw new HttpError(409, 'Create a workspace before paying.');
  assertBillingOwner(user, company);
  if (!Number.isSafeInteger(input.amount) || input.amount < minimumCheckoutAmountCents || input.currency !== 'INR') {
    throw new HttpError(400, 'Use INR and a whole amount of at least 100 paise.');
  }
  const config = requireCheckoutConfig();
  const now = new Date();
  return openStandardOrder(await reserveUpgrade(company, input, config, now, 'standard'), config, now);
}

async function claimCheckoutCreation(upgrade, now) {
  const claimed = await BillingUpgrade.updateOne({ _id: upgrade._id, status: 'open', gatewayId: null, gatewayOrderId: null, $or: [
    { creatingAt: null }, { creatingAt: { $lte: new Date(+now - 15_000) } },
  ] }, { $set: { creatingAt: now } });
  if (!claimed.modifiedCount) throw new HttpError(409, 'Your checkout is opening. Try again in a moment.');
}

async function openStandardOrder(checkout, config, now) {
  const gateway = razorpayStandardCheckout(config);
  let order = checkout.gatewayOrderId || checkout.creatingAt ? await gateway.getOrder(checkout) : null;
  if (!order && +checkout.expiresAt <= +now) return finishUpgrade(checkout, 'expired', now);
  if (!order) {
    await claimCheckoutCreation(checkout, now);
    try {
      order = await gateway.createOrder(checkout);
    } catch (error) {
      if (!checkout.creatingAt && [400, 401, 403, 422].includes(error.providerStatus)) {
        await finishUpgrade(checkout, 'cancelled', now);
        throw error;
      }
      order = await gateway.getOrder(checkout).catch(() => { throw error; });
      if (!order) throw error;
    }
  }
  const saved = await BillingUpgrade.updateOne({ _id: checkout._id, status: 'open',
    $or: [{ gatewayOrderId: null }, { gatewayOrderId: order.id }] }, { $set: { gatewayOrderId: order.id } });
  if (!saved.matchedCount || order.status === 'paid') {
    return reconcileUpgrade(await BillingUpgrade.findById(checkout._id).lean());
  }
  return { id: String(checkout._id), status: 'open', order_id: order.id, amount: order.amount, currency: order.currency, key_id: config.clientId };
}

async function openUpgrade(upgrade, gateway, origin, now) {
  let link;
  if (upgrade.gatewayId || upgrade.creatingAt || +upgrade.expiresAt <= +now) link = await gateway.getUpgradeLink(upgrade);
  if (!link && +upgrade.expiresAt > +now) {
    await claimCheckoutCreation(upgrade, now);
    try {
      link = await gateway.createUpgradeLink(upgrade, new URL('/api/billing/razorpay/upgrade/return', origin).href);
    } catch (error) {
      if (!upgrade.creatingAt && [400, 401, 403, 422].includes(error.providerStatus)) {
        await billingTransaction(async (session) => {
          const cancelled = await BillingUpgrade.updateOne({ _id: upgrade._id, status: 'open', creatingAt: now, gatewayId: null },
            { $set: { status: 'cancelled' } }, { session });
          if (cancelled.modifiedCount) await BillingSubscription.updateOne({ _id: upgrade.subscription, pendingUpgrade: upgrade._id },
            { $unset: { pendingUpgrade: '' } }, { session });
        });
        throw error;
      }
      link = await gateway.getUpgradeLink(upgrade).catch(() => { throw error; });
      if (!link) throw error;
    }
  }
  return applyUpgradeLink(upgrade, link, now);
}

async function applyUpgradeLink(upgrade, link, now) {
  const snapshot = link ? upgradeLinkSnapshot(upgrade, link) : null;
  const status = snapshot?.status ?? (+upgrade.expiresAt <= +now ? 'expired' : 'open');
  if (status === 'created' || status === 'open') {
    if (snapshot) {
      const saved = await BillingUpgrade.updateOne({ _id: upgrade._id, status: 'open' }, { $set: { gatewayId: snapshot.id } });
      if (!saved.matchedCount) {
        const current = await BillingUpgrade.findById(upgrade._id).select('status').lean();
        return { id: String(upgrade._id), status: current?.status ?? 'cancelled' };
      }
    }
    return { id: String(upgrade._id), status: 'open', url: snapshot?.url };
  }
  return finishUpgrade(upgrade, status, now, snapshot);
}

async function finishUpgrade(upgrade, status, now, snapshot) {
  return billingTransaction(async (session) => {
    const current = await BillingUpgrade.findById(upgrade._id).session(session);
    if (current.status !== 'open') return { id: String(current._id), status: current.status };
    const subscription = await BillingSubscription.findOne({ _id: current.subscription, pendingUpgrade: current._id }).session(session);
    if (!subscription) throw new HttpError(409, 'This checkout is no longer attached to the workspace plan.');
    current.status = status;
    if (!current.standardCheckout) current.gatewayId = snapshot?.id;
    subscription.pendingUpgrade = undefined;
    if (status === 'paid') {
      if (subscription.mandate) await BillingMandate.updateOne({ _id: subscription.mandate }, { $set: { status: 'superseded', revokeRequested: true } }, { session });
      current.paymentId = snapshot.paymentId;
      current.settledAt = now;
      const planTerms = current.promo?.regularTerms ?? current.terms;
      subscription.set({ terms: planTerms, accessTerms: planTerms, mode: current.mode, provider: 'razorpay',
        status: 'active', paidThrough: nextPeriod(now, current.terms.cycle),
        nextBillAt: undefined, graceUntil: undefined, cancelledAt: undefined, mandate: undefined, payment: undefined, retryRequested: false });
      await recordEvent({ key: `upgrade:${current._id}:paid`, type: current.oneTime ? 'one-time-payment-paid' : 'upgrade-paid', company: current.company,
        subscription: subscription._id, at: now, details: { plan: current.terms.plan, amountCents: current.terms.amountCents,
          ...(current.promo && { promoCode: current.promo.code, discountCents: current.promo.discountCents }) } }, session);
      await scheduleNotice(subscription, 'paid', now, session, `:upgrade:${current._id}`);
    }
    await subscription.save({ session });
    await current.save({ session });
    return { id: String(current._id), status };
  });
}

export async function reconcileUpgrade(upgrade, gatewayId, now = new Date()) {
  if (!upgrade) throw new HttpError(404, 'Upgrade checkout not found.');
  if (gatewayId && upgrade.gatewayId && gatewayId !== upgrade.gatewayId) throw new HttpError(400, 'This payment link does not match the upgrade.');
  if (upgrade.status !== 'open') return { id: String(upgrade._id), status: upgrade.status };
  if (upgrade.standardCheckout) {
    if (gatewayId) throw new HttpError(400, 'This checkout uses a Razorpay order.');
    const gateway = razorpayStandardCheckout(requireCheckoutConfig(upgrade));
    const order = upgrade.gatewayOrderId || upgrade.creatingAt ? await gateway.getOrder(upgrade) : null;
    if (order && !upgrade.gatewayOrderId) await BillingUpgrade.updateOne({ _id: upgrade._id, status: 'open', gatewayOrderId: null },
      { $set: { gatewayOrderId: order.id } });
    const paymentId = order && await gateway.capturedPayment(upgrade, order);
    if (paymentId) return finishUpgrade(upgrade, 'paid', now, { paymentId });
    if (!order && +upgrade.expiresAt <= +now) return finishUpgrade(upgrade, 'expired', now);
    return { id: String(upgrade._id), status: 'open' };
  }
  const gateway = gatewayForUpgrade(upgrade);
  const known = gatewayId ? { ...upgrade, gatewayId } : upgrade;
  return applyUpgradeLink(known, await gateway.getUpgradeLink(known), now);
}

export async function closeUpgrade(upgrade) {
  if (!upgrade || upgrade.status !== 'open') return;
  if (upgrade.standardCheckout) throw new HttpError(409, 'This Razorpay order can be resumed from Plan and Billing.');
  const gateway = gatewayForUpgrade(upgrade);
  const link = await gateway.getUpgradeLink(upgrade);
  if (!link) {
    if (+upgrade.expiresAt > Date.now()) throw new HttpError(409, 'Checkout is still opening. Try again shortly.');
    return applyUpgradeLink(upgrade, null, new Date());
  }
  const snapshot = upgradeLinkSnapshot(upgrade, link);
  if (snapshot.status !== 'created') return applyUpgradeLink(upgrade, link, new Date());
  try {
    return await applyUpgradeLink(upgrade, await gateway.cancelUpgradeLink(snapshot.id), new Date());
  } catch {
    const latest = await reconcileUpgrade(upgrade, snapshot.id);
    if (latest.status === 'open') throw new HttpError(409, 'Razorpay could not close this checkout. Try again.');
    return latest;
  }
}

export async function processUpgradeWebhook(event) {
  const link = event.payload?.payment_link?.entity;
  if (!link || typeof link.reference_id !== 'string' || !/^bru-[a-f0-9]{24}$/.test(link.reference_id)) return;
  const upgrade = await BillingUpgrade.findById(link.reference_id.slice(4)).lean();
  if (upgrade) await reconcileUpgrade(upgrade, link.id);
}

export async function verifyStandardCheckout(user, company, input) {
  if (!company) throw new HttpError(404, 'Checkout not found.');
  assertBillingOwner(user, company);
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = input;
  if (!razorpayId('order', orderId) || !razorpayId('payment', paymentId) ||
      typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) {
    throw new HttpError(400, 'Provide a valid Razorpay order ID, payment ID, and signature.');
  }
  const config = requireCheckoutConfig();
  const checkout = await BillingUpgrade.findOne({ company: company._id, mode: config.mode, standardCheckout: true, gatewayOrderId: orderId }).lean();
  if (!checkout || !verifiedCheckoutSignature(checkout.gatewayOrderId, paymentId, signature, config.secret)) {
    throw new HttpError(400, 'Razorpay payment signature could not be verified.');
  }
  if (checkout.status === 'paid' && checkout.paymentId === paymentId) return { id: String(checkout._id), status: 'paid' };
  if (checkout.status !== 'open') throw new HttpError(409, 'This Razorpay checkout has already ended.');
  const gateway = razorpayStandardCheckout(config);
  const order = await gateway.getOrder(checkout);
  const captured = await gateway.capturedPayment(checkout, order, paymentId);
  return captured ? finishUpgrade(checkout, 'paid', new Date(), { paymentId: captured }) : { id: String(checkout._id), status: 'pending' };
}

export async function processStandardCheckoutWebhook(event, mode) {
  if (!['payment.captured', 'order.paid'].includes(event.event)) return false;
  const orderId = razorpayId('order', event.payload?.order?.entity?.id) ?? razorpayId('order', event.payload?.payment?.entity?.order_id);
  if (!orderId) return false;
  const checkout = await BillingUpgrade.findOne({ mode, standardCheckout: true, gatewayOrderId: orderId }).lean();
  if (!checkout) return false;
  await reconcileUpgrade(checkout);
  return true;
}
