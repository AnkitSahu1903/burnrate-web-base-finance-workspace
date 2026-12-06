import { configuredPublicOrigin } from './app-origin.js';
import { captureIncident, heartbeat } from './admin-telemetry.js';
import { createHash, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { nextPeriod, planById } from '../../shared/billing.js';
import { mailState, sendMail } from './auth.js';
import { billingConfig } from './billing-config.js';
import { BillingEvent, BillingMandate, BillingNotification, BillingPayment, BillingSubscription, BillingUpgrade } from './billing-models.js';
import { billingTransaction, day, gatewayFor, hour, reconcileMandate, recordEvent, scheduleNotice } from './billing-subscriptions.js';
import { reconcileUpgrade, upgradeCheckoutEnabled } from './billing-upgrades.js';
import { mandateId, paymentId } from './cashfree.js';
import { gatewayFilter, mandateSnapshot, paymentSnapshot, recordProvider } from './billing-gateways.js';
import { razorpayId } from './razorpay.js';
import { Company, User } from './models.js';
import { HttpError } from './validation.js';

const settled = ['paid', 'failed', 'cancelled'];
const sameId = (a, b) => a != null && b != null && String(a) === String(b);

export { nextPeriod };

export async function queueCharge(id, now = new Date()) {
  const config = billingConfig();
  return billingTransaction(async (session) => {
    const subscription = await BillingSubscription.findOne({ _id: id, ...gatewayFilter(config),
      status: { $in: ['trialing', 'active', 'past_due'] }, pendingUpgrade: null, nextBillAt: { $lte: now } }).session(session);
    if (!subscription) return;
    const saved = subscription.payment ? await BillingPayment.findById(subscription.payment).session(session) : null;
    if (saved && (!subscription.retryRequested || saved.status !== 'failed')) return;
    const mandate = await BillingMandate.findOne({ _id: subscription.mandate, status: 'authorized',
      revokeRequested: { $ne: true } }).session(session);
    if (!mandate || !await Company.exists({ _id: subscription.company, billingManaged: true }).session(session)) return;
    const [payment] = await BillingPayment.create([{
      subscription: subscription._id, company: subscription.company, mandate: mandate._id,
      terms: subscription.terms, dueAt: subscription.nextBillAt,
      attempt: (saved?.attempt ?? 0) + 1, requestId: randomUUID(), status: 'queued',
    }], { session });
    subscription.payment = payment._id;
    subscription.retryRequested = false;
    subscription.status = 'past_due';
    subscription.graceUntil ??= new Date(+subscription.nextBillAt + config.graceHours * hour);
    await subscription.save({ session });
    await recordEvent({ key: `payment:${payment._id}:queued`, type: 'payment-queued',
      company: payment.company, subscription: payment.subscription, at: now, details: { attempt: payment.attempt } }, session);
    return payment;
  });
}

export async function retryCharge(user, company, now = new Date(), expectedPayment) {
  const config = billingConfig();
  if (!config.enabled) throw new HttpError(503, 'Subscription billing is unavailable.');
  if (!company || String(company.owner) !== String(user._id)) throw new HttpError(403, 'Only the owner can retry payment.');
  await billingTransaction(async (session) => {
    const subscription = await BillingSubscription.findOne({ company: company._id, status: 'past_due', ...gatewayFilter(config) }).session(session);
    if (subscription?.pendingUpgrade) throw new HttpError(409, 'Finish or close your pending upgrade checkout first.');
    const payment = subscription?.payment ? await BillingPayment.findById(subscription.payment).session(session) : null;
    if (expectedPayment && !sameId(payment?._id, expectedPayment)) throw new HttpError(409, 'This renewal is no longer the current payment.');
    if (payment?.status !== 'failed') throw new HttpError(409, 'A confirmed failed payment is required before retrying.');
    const mandate = await BillingMandate.findOne({ _id: subscription.mandate, status: 'authorized', revokeRequested: { $ne: true } }).session(session);
    if (!mandate) throw new HttpError(409, 'Authorize a new payment method first.');
    if (subscription.retryRequested) return;
    subscription.retryRequested = true;
    await subscription.save({ session });
    await recordEvent({ key: `payment:${payment._id}:retry`, type: 'payment-retry-requested',
      subscription: subscription._id, company: company._id, user: user._id, at: now }, session);
  });
}

export async function applyPayment(payment, mandate, data, now = new Date()) {
  const snapshot = paymentSnapshot(mandate, data);
  if (snapshot?.mandateReference !== mandateId(mandate) || snapshot.reference !== paymentId(payment) ||
      (snapshot.mandateId && snapshot.mandateId !== mandate.gatewayId) ||
      (snapshot.currency && snapshot.currency !== 'INR') || snapshot.amountCents !== payment.terms.amountCents) {
    throw new HttpError(502, 'The payment gateway returned details that do not match the renewal.');
  }
  const { status } = snapshot;
  if (!status) return;
  if (status === 'pending') {
    await BillingPayment.updateOne({ _id: payment._id, mandate: mandate._id, status: 'submitting' },
      { $set: { status, gatewayPaymentId: snapshot.paymentId } });
    return;
  }
  if (status === 'paid' && +now < +payment.dueAt) throw new HttpError(502, 'The payment gateway reported a payment before its renewal date.');
  // Cashfree retries eligible UPI debits for up to three hours. Reconcile
  // the final status before offering a new attempt on a separate payment ID.
  if (status === 'failed' && mandate.method === 'upi' && +now < +payment.scheduledAt + 4 * hour) return;
  return settlePaymentStatus(payment, mandate, status, snapshot.paymentId, now);
}

async function settlePaymentStatus(payment, mandate, status, gatewayPaymentId, now) {
  await billingTransaction(async (session) => {
    const current = await BillingPayment.findOne({ _id: payment._id, mandate: mandate._id, status: { $in: ['submitting', 'pending', 'failed'] } }).session(session);
    if (!current || (current.status === 'failed' && status !== 'paid')) return;
    const subscription = await BillingSubscription.findById(current.subscription).session(session);
    if (!subscription || !sameId(subscription.payment, current._id)) return;
    current.status = status;
    current.gatewayPaymentId = gatewayPaymentId ? String(gatewayPaymentId) : undefined;
    current.settledAt = now;
    await current.save({ session });
    if (status === 'paid') {
      const paidThrough = nextPeriod(new Date(Math.max(+current.dueAt, +now)), current.terms.cycle);
      subscription.paidThrough = paidThrough;
      subscription.accessTerms = current.terms;
      subscription.payment = undefined;
      subscription.retryRequested = false;
      if (subscription.status !== 'cancelled') {
        const config = billingConfig();
        subscription.status = 'active';
        subscription.nextBillAt = paidThrough;
        subscription.graceUntil = new Date(+paidThrough + config.graceHours * hour);
      }
      await subscription.save({ session });
      await scheduleNotice(subscription, 'paid', now, session, `:${current._id}`);
    } else if (subscription.status !== 'cancelled') {
      subscription.status = 'past_due';
      // An externally cancelled charge should permit a fresh attempt as well.
      if (status === 'cancelled') {
        current.status = 'failed';
        await current.save({ session });
      }
      await subscription.save({ session });
      await scheduleNotice(subscription, 'payment-failed', now, session, `:${current._id}`);
    }
    await recordEvent({ key: `payment:${current._id}:${status}`, type: `payment-${status}`, company: current.company,
      subscription: current.subscription, at: now, details: { amountCents: current.terms.amountCents } }, session);
  });
}

async function submitPayment(payment, mandate, gateway, now) {
  if (payment.status === 'queued') {
    payment = await BillingPayment.findOneAndUpdate({ _id: payment._id, status: 'queued' },
      { $set: { status: 'submitting', scheduledAt: new Date(+now + 48 * hour), checkedAt: now } }, { new: true }).lean();
    if (!payment) return;
  }
  // If the request timed out, reconcile this same payment before trying again.
  if (payment.status === 'submitting') {
    let existing;
    try {
      existing = await gateway.getPayment(mandate, payment);
    } catch (error) {
      if (error.providerStatus !== 404) throw error;
    }
    if (existing) {
      await BillingPayment.updateOne({ _id: payment._id, status: 'submitting' }, { $set: { status: 'pending' } });
      return applyPayment(payment, mandate, existing, now);
    }
    const subscription = await BillingSubscription.findById(payment.subscription).select('status payment mandate').lean();
    if (!subscription || subscription.status === 'cancelled' || !sameId(subscription.payment, payment._id) ||
        !sameId(subscription.mandate, mandate._id) || !await Company.exists({ _id: payment.company, billingManaged: true })) {
      await BillingPayment.updateOne({ _id: payment._id, status: 'submitting' }, { $set: { status: 'cancelled' } });
      return;
    }
    // Keep the original request body stable across ambiguous retries.
    const failUnsubmitted = () => settlePaymentStatus(payment, mandate, 'failed', null, now);
    if (+payment.scheduledAt <= +now + 2 * hour) return failUnsubmitted();
    try {
      await gateway.charge(mandate, payment);
    } catch (error) {
      if (![400, 422].includes(error.providerStatus)) throw error;
      // Cashfree rejected the same idempotent request and its lookup returned 404.
      return failUnsubmitted();
    }
    await BillingPayment.updateOne({ _id: payment._id, status: 'submitting' }, { $set: { status: 'pending' } });
    return;
  }
  if (payment.status === 'pending') return applyPayment(payment, mandate, await gateway.getPayment(mandate, payment), now);
}

async function submitRazorpayPayment(payment, mandate, gateway, now) {
  if (payment.status === 'queued') {
    payment = await BillingPayment.findOneAndUpdate({ _id: payment._id, status: 'queued' },
      { $set: { status: 'submitting', scheduledAt: now, checkedAt: now } }, { new: true }).lean();
    if (!payment) return;
  }
  if (payment.gatewayOrderId) {
    const settled = await gateway.getPayment(mandate, payment);
    if (settled) return applyPayment(payment, mandate, settled, now);
  }
  if (payment.status !== 'submitting' || payment.gatewayChargeStartedAt) return;

  const subscription = await BillingSubscription.findById(payment.subscription).select('status payment mandate').lean();
  if (!subscription || subscription.status === 'cancelled' || !sameId(subscription.payment, payment._id) ||
      !sameId(subscription.mandate, mandate._id) || !await Company.exists({ _id: payment.company, billingManaged: true })) {
    await BillingPayment.updateOne({ _id: payment._id, status: 'submitting', gatewayChargeStartedAt: null }, { $set: { status: 'cancelled' } });
    return;
  }
  if (mandate.status !== 'authorized' || mandate.revokeRequested) return;
  let order = await gateway.getOrder(payment);
  if (!order) {
    try {
      order = await gateway.createOrder(payment);
    } catch (error) {
      if (![400, 409].includes(error.providerStatus)) throw error;
      order = await gateway.getOrder(payment);
      if (!order) throw error;
    }
  }

  // Commit the order and claim one gateway submission before making the debit
  // request. A timeout is reconciled against the same order instead of re-debiting.
  const claimed = await billingTransaction(async (session) => {
    const locked = await BillingSubscription.updateOne({
      _id: subscription._id, status: { $ne: 'cancelled' }, payment: payment._id, mandate: mandate._id,
    }, { $set: { updatedAt: now } }, { session });
    if (!locked.matchedCount) return null;
    return BillingPayment.findOneAndUpdate({ _id: payment._id, status: 'submitting', gatewayChargeStartedAt: null },
      { $set: { gatewayChargeStartedAt: now, gatewayOrderId: order.id } }, { new: true, session }).lean();
  });
  if (!claimed) return;
  try {
    const gatewayPaymentId = await gateway.charge(mandate, claimed);
    await BillingPayment.updateOne({ _id: payment._id, status: 'submitting' }, { $set: { status: 'pending', gatewayPaymentId } });
  } catch (error) {
    if (![400, 422].includes(error.providerStatus)) throw error;
    const result = await gateway.getPayment(mandate, claimed);
    if (result) return applyPayment(claimed, mandate, result, now);
    await settlePaymentStatus(claimed, mandate, 'failed', null, now);
  }
}

async function revokeMandate(mandate, now) {
  const gateway = gatewayFor(mandate);
  const processing = await BillingPayment.find({ mandate: mandate._id, status: { $in: ['submitting', 'pending'] } }).lean();
  for (const payment of processing) {
    try {
      await gateway.cancelPayment?.(mandate, payment);
    } catch (error) {
      if (![400, 404, 409].includes(error.providerStatus)) throw error;
    }
  }
  let remote;
  try {
    remote = mandateSnapshot(mandate, await gateway.get(mandate));
    if (remote.state !== 'revoked') {
      await gateway.cancel(mandate);
      remote = mandateSnapshot(mandate, await gateway.get(mandate));
    }
  } catch (error) {
    if (error.providerStatus !== 404) throw error;
  }
  if (!remote || remote.state === 'revoked') {
    await BillingMandate.updateOne({ _id: mandate._id, revokeRequested: true },
      { $set: { status: 'revoked', revokedAt: now } });
  }
}

async function handleMandateRevocation(mandate, now) {
  await billingTransaction(async (session) => {
    const result = await BillingMandate.updateOne({ _id: mandate._id, status: 'authorized' },
      { $set: { status: 'revoked', revokedAt: now, revokeRequested: true } }, { session });
    if (!result.modifiedCount) return;
    const subscription = await BillingSubscription.findOneAndUpdate({ _id: mandate.subscription, mandate: mandate._id, status: { $ne: 'cancelled' } },
      { $set: { status: 'cancelled', cancelledAt: now }, $unset: { nextBillAt: '', graceUntil: '' } }, { new: true, session });
    if (subscription) await recordEvent({ key: `mandate:${mandate._id}:provider-cancelled`, type: 'mandate-revoked',
      company: subscription.company, subscription: subscription._id, at: now }, session);
  });
}

export async function processBillingWebhook(event, raw, now = new Date()) {
  const type = event?.type;
  if (!['SUBSCRIPTION_AUTH_STATUS', 'SUBSCRIPTION_STATUS_CHANGED', 'SUBSCRIPTION_PAYMENT_SUCCESS',
    'SUBSCRIPTION_PAYMENT_FAILED', 'SUBSCRIPTION_PAYMENT_CANCELLED'].includes(type)) return;
  const data = event.data;
  const providerId = data?.subscription_id ?? data?.subscription_details?.subscription_id;
  const id = /^brm-([0-9a-f]{24})$/.exec(providerId ?? '')?.[1];
  if (!id) return;
  const config = billingConfig();
  if (config.provider !== 'cashfree') return;
  const mandate = await BillingMandate.findOne({ _id: id, ...gatewayFilter(config) }).lean();
  if (!mandate) return;
  const key = 'cashfree:' + createHash('sha256').update(raw).digest('hex');
  if (await BillingEvent.exists({ key })) return;
  if (type === 'SUBSCRIPTION_AUTH_STATUS' || type === 'SUBSCRIPTION_STATUS_CHANGED') {
    if (mandate.status === 'authorized' && type === 'SUBSCRIPTION_STATUS_CHANGED') {
      const remote = mandateSnapshot(mandate, await gatewayFor(mandate).get(mandate));
      if (remote.reference === providerId && remote.id === mandate.gatewayId && remote.state === 'revoked') await handleMandateRevocation(mandate, now);
    } else await reconcileMandate(mandate);
  } else if (data.payment_type === 'CHARGE') {
    const id = /^brp-([0-9a-f]{24})$/.exec(data.payment_id ?? '')?.[1];
    const payment = id ? await BillingPayment.findOne({ _id: id, mandate: mandate._id }).lean() : null;
    if (payment && (type === 'SUBSCRIPTION_PAYMENT_SUCCESS' || !settled.includes(payment.status))) {
      await applyPayment(payment, mandate, data, now);
    }
  }
  await recordEvent({ key, type, company: mandate.company, subscription: mandate.subscription, at: now });
}

export async function processRazorpayWebhook(event, eventId, raw, now = new Date()) {
  const config = billingConfig();
  if (config.provider !== 'razorpay') return;
  const type = event?.event;
  if (!['invoice.paid', 'invoice.expired', 'payment.captured', 'payment.failed', 'order.paid',
    'token.confirmed', 'token.rejected', 'token.cancelled', 'token.paused'].includes(type)) return;
  const key = 'razorpay:' + (/^[a-zA-Z0-9_-]{1,128}$/.test(eventId || '') ? eventId :
    createHash('sha256').update(raw).digest('hex'));
  if (await BillingEvent.exists({ key })) return;

  const details = event.payload;
  const invoice = razorpayId('invoice', details?.invoice?.entity?.id);
  const order = razorpayId('order', details?.order?.entity?.id ?? details?.payment?.entity?.order_id ?? details?.invoice?.entity?.order_id);
  const token = razorpayId('token', details?.token?.entity?.id);
  const filters = [...(invoice ? [{ gatewayId: invoice }] : []), ...(order ? [{ gatewayOrderId: order }] : []),
    ...(token ? [{ gatewayTokenId: token }] : [])];
  if (!filters.length) return;
  const pendingPayment = order ? await BillingPayment.findOne({ gatewayOrderId: order, status: { $in: ['submitting', 'pending'] } }).lean() : null;
  const provider = gatewayFilter(config);
  const mandate = await BillingMandate.findOne({ ...provider, ...(pendingPayment ? { _id: pendingPayment.mandate } : { $or: filters }) }).lean();
  if (!mandate) return;
  if (pendingPayment) {
    const snapshot = await gatewayFor(mandate, config).getPayment(mandate, pendingPayment);
    if (snapshot) await applyPayment(pendingPayment, mandate, snapshot, now);
  } else if (mandate.status === 'authorized' && ['token.cancelled', 'token.paused', 'token.rejected'].includes(type)) {
    const snapshot = await gatewayFor(mandate, config).get(mandate);
    if (['revoked', 'failed', 'paused'].includes(snapshot.state)) await handleMandateRevocation(mandate, now);
  } else {
    await reconcileMandate(mandate);
  }
  await recordEvent({ key, type, company: mandate.company, subscription: mandate.subscription, at: now });
}

const notices = {
  welcome: ['Your BurnRate trial has started', 'Your workspace is ready. Start by recording or importing your transactions.'],
  progress: ['Get more from your BurnRate trial', 'Open your workspace to review your cash balance and runway.'],
  ending: ['Your BurnRate trial ends soon', 'Open Plan and Billing in your profile to review your plan and payment settings.'],
  'last-day': ['Your BurnRate trial ends in 24 hours', 'Open Plan and Billing in your profile to review AutoPay.'],
  expired: ['Your BurnRate trial has ended', 'Open Plan and Billing in your profile to set up AutoPay or check your payment. Workspace access resumes after payment clears.'],
  paid: ['Your BurnRate payment was received', 'Open Plan and Billing in your profile to view your payment and renewal date.'],
  'payment-failed': ['Your BurnRate payment needs attention', 'Open Plan and Billing in your profile to retry the payment or replace your payment method.'],
};

async function processNotification(id, now) {
  const notice = await BillingNotification.findOneAndUpdate({ _id: id, sentAt: null, skippedAt: null,
    $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }],
  }, { $set: { leaseUntil: new Date(+now + 5 * 60_000) } }, { new: true }).lean();
  if (!notice) return;
  const subscription = await BillingSubscription.findById(notice.subscription).lean();
  const company = await Company.findById(notice.company).select('owner name').lean();
  const owner = company ? await User.findOne({ _id: company.owner, company: company._id, verified: true }).select('email').lean() : null;
  const trialReminder = ['progress', 'ending', 'last-day'].includes(notice.type);
  if (!owner || !subscription || !notices[notice.type] ||
      (trialReminder && (+subscription.trialEnd <= +now || subscription.status === 'cancelled' || subscription.paidThrough)) ||
      (notice.type === 'expired' && (subscription.status === 'cancelled' || subscription.paidThrough))) {
    await BillingNotification.updateOne({ _id: id }, { $set: { skippedAt: now } });
    return;
  }
  const [subject, message] = notices[notice.type];
  const end = subscription.trialEnd ? `\nTrial ends: ${subscription.trialEnd.toISOString()} UTC.` : '';
  await sendMail(owner.email, subject, `${message}${end}\n\n${new URL('/#profile', configuredPublicOrigin()).href}`,
    { company: company._id, kind: 'billing', idempotencyKey: `burnrate/${notice.key}` });
  await BillingNotification.updateOne({ _id: id }, { $set: { sentAt: now }, $unset: { leaseUntil: '' } });
}

async function each(items, action) {
  for (const item of items) {
    try { await action(item); } catch (error) {
      console.error('Billing task failed:', String(item._id), error.code || error.name);
      void captureIncident({ area: 'Billing worker', code: error.code ?? error.name, title: 'Billing worker task failed', company: item.company, reference: item._id, severity: 'high' });
    }
  }
}

export async function runBillingCycle(now = new Date()) {
  if (mongoose.connection.readyState !== 1) return;
  const config = billingConfig();
  heartbeat('Billing worker');
  if (upgradeCheckoutEnabled(config)) {
    const upgrades = await BillingUpgrade.find({ mode: config.mode, $or: [
      { status: 'open', $or: [{ checkedAt: null }, { checkedAt: { $lte: new Date(+now - 60_000) } }] },
      { status: 'replaced', checkedAt: { $lte: new Date(+now - 3_600_000) } },
    ],
    }).sort({ checkedAt: 1 }).limit(25).lean();
    await each(upgrades, async (upgrade) => {
      const claimed = await BillingUpgrade.updateOne({ _id: upgrade._id, status: upgrade.status, checkedAt: upgrade.checkedAt ?? null }, { $set: { checkedAt: now } });
      if (claimed.modifiedCount) await reconcileUpgrade(upgrade, undefined, now);
    });
  }
  if (!config.enabled) return processDueNotifications(now);
  const due = await BillingSubscription.find({ ...gatewayFilter(config), status: { $in: ['trialing', 'active', 'past_due'] },
    mandate: { $ne: null }, pendingUpgrade: null, nextBillAt: { $lte: now }, $or: [{ payment: null }, { retryRequested: true }],
  }).sort({ nextBillAt: 1 }).limit(50).select('_id').lean();
  await each(due, ({ _id }) => queueCharge(_id, now));
  const pending = await BillingPayment.find({ status: { $in: ['queued', 'submitting', 'pending'] },
    $or: [{ checkedAt: null }, { checkedAt: { $lte: new Date(+now - 60_000) } }],
  }).sort({ checkedAt: 1 }).limit(50).lean();
  await each(pending, async (payment) => {
    const claimed = await BillingPayment.updateOne({ _id: payment._id, status: payment.status, checkedAt: payment.checkedAt ?? null }, { checkedAt: now });
    if (!claimed.modifiedCount) return;
    const mandate = await BillingMandate.findOne({ _id: payment.mandate, ...gatewayFilter(config) }).lean();
    if (!mandate) return;
    const gateway = gatewayFor(mandate, config);
    if (recordProvider(mandate) === 'razorpay') await submitRazorpayPayment(payment, mandate, gateway, now);
    else await submitPayment(payment, mandate, gateway, now);
  });
  const authorizing = await BillingMandate.find({ ...gatewayFilter(config), status: { $in: ['creating', 'pending'] },
    revokeRequested: { $ne: true }, $or: [{ checkedAt: null }, { checkedAt: { $lte: new Date(+now - 2 * 60_000) } }],
  }).sort({ checkedAt: 1 }).limit(50).lean();
  await each(authorizing, async (mandate) => {
    const claimed = await BillingMandate.updateOne({ _id: mandate._id, status: mandate.status, checkedAt: mandate.checkedAt ?? null }, { checkedAt: now });
    if (!claimed.modifiedCount) return;
    await reconcileMandate(mandate);
    if (+mandate.checkoutExpires <= +now) await BillingMandate.updateOne({
      _id: mandate._id, status: { $in: ['creating', 'pending'] },
      $or: [{ bankApprovalUntil: null }, { bankApprovalUntil: { $lte: now } }],
    }, { $set: { status: 'failed', revokeRequested: true } });
  });
  const revoking = await BillingMandate.find({ ...gatewayFilter(config), revokeRequested: true, revokedAt: null,
    updatedAt: { $lte: new Date(+now - 30_000) }, $or: [{ revokeCheckedAt: null }, { revokeCheckedAt: { $lte: new Date(+now - 60_000) } }],
  }).sort({ revokeCheckedAt: 1 }).limit(50).lean();
  await each(revoking, async (mandate) => {
    const claimed = await BillingMandate.updateOne({ _id: mandate._id, revokedAt: null, revokeCheckedAt: mandate.revokeCheckedAt ?? null }, { revokeCheckedAt: now });
    if (claimed.modifiedCount) await revokeMandate(mandate, now);
  });
  await processDueNotifications(now);
}

async function processDueNotifications(now) {
  if (!mailState().mail || !configuredPublicOrigin()) return;
  const messages = await BillingNotification.find({ dueAt: { $lte: now }, sentAt: null, skippedAt: null,
    $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }],
  }).sort({ dueAt: 1 }).limit(50).select('_id').lean();
  await each(messages, ({ _id }) => processNotification(_id, now));
}

export function startBillingWorker() {
  const config = billingConfig();
  if ((!config.enabled && !config.paymentLinksEnabled && !mailState().mail) || process.env.BILLING_WEB_WORKER === 'false') return;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try { await runBillingCycle(); } catch (error) {
      console.error('The billing worker could not complete a cycle.');
      void captureIncident({ area: 'Billing worker', code: error.code ?? error.name, title: 'Billing worker cycle failed', severity: 'high' });
    }
    finally { running = false; }
  };
  void run();
  setInterval(run, 60_000).unref();
}
