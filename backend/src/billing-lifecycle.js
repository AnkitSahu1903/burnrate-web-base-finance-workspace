import { createHash, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { planById } from '../../shared/billing.js';
import { mailState, sendMail } from './auth.js';
import { billingConfig } from './billing-config.js';
import { BillingEvent, BillingMandate, BillingNotification, BillingPayment, BillingSubscription } from './billing-models.js';
import { billingTransaction, day, gatewayFor, hour, reconcileMandate, recordEvent, scheduleNotice } from './billing-subscriptions.js';
import { mandateId, paymentId } from './cashfree.js';
import { Company, User } from './models.js';
import { HttpError } from './validation.js';

const settled = ['paid', 'failed', 'cancelled'];
const terminalMandateStates = ['CANCELLED', 'CUSTOMER_CANCELLED', 'EXPIRED', 'COMPLETED'];
const sameId = (a, b) => a != null && b != null && String(a) === String(b);

export function nextPeriod(date, cycle) {
  const result = new Date(date);
  const originalDay = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + (cycle === 'yearly' ? 12 : 1));
  const endOfMonth = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(originalDay, endOfMonth));
  return result;
}

export async function queueCharge(id, now = new Date()) {
  const config = billingConfig();
  return billingTransaction(async (session) => {
    const subscription = await BillingSubscription.findOne({ _id: id, mode: config.mode,
      status: { $in: ['trialing', 'active', 'past_due'] }, nextBillAt: { $lte: now } }).session(session);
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

export async function retryCharge(user, company, now = new Date()) {
  const config = billingConfig();
  if (!config.enabled) throw new HttpError(503, 'Cashfree billing is unavailable.');
  if (!company || String(company.owner) !== String(user._id)) throw new HttpError(403, 'Only the owner can retry payment.');
  await billingTransaction(async (session) => {
    const subscription = await BillingSubscription.findOne({ company: company._id, status: 'past_due', mode: config.mode }).session(session);
    const payment = subscription?.payment ? await BillingPayment.findById(subscription.payment).session(session) : null;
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
  if (data?.subscription_id !== mandateId(mandate) || data.payment_id !== paymentId(payment) ||
      data.payment_type !== 'CHARGE' || (data.cf_subscription_id && String(data.cf_subscription_id) !== mandate.gatewayId) ||
      (data.payment_currency && data.payment_currency !== 'INR') ||
      Math.round(Number(data.payment_amount) * 100) !== payment.terms.amountCents) {
    throw new HttpError(502, 'Cashfree returned payment details that do not match the renewal.');
  }
  const status = { SUCCESS: 'paid', FAILED: 'failed', CANCELLED: 'cancelled' }[data.payment_status];
  if (!status) return;
  if (status === 'paid' && +now < +payment.dueAt) throw new HttpError(502, 'Cashfree reported a payment before its renewal date.');
  // Cashfree retries eligible UPI debits for up to three hours. Reconcile
  // the final status before offering a new attempt on a separate payment ID.
  if (status === 'failed' && mandate.method === 'upi' && +now < +payment.scheduledAt + 4 * hour) return;
  return settlePaymentStatus(payment, mandate, status, data.cf_payment_id, now);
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

async function revokeMandate(mandate, now) {
  const gateway = gatewayFor(mandate);
  const processing = await BillingPayment.find({ mandate: mandate._id, status: { $in: ['submitting', 'pending'] } }).lean();
  for (const payment of processing) {
    try {
      await gateway.cancelPayment(mandate, payment);
    } catch (error) {
      if (![400, 404, 409].includes(error.providerStatus)) throw error;
    }
  }
  let remote;
  try {
    remote = await gateway.get(mandate);
    if (!terminalMandateStates.includes(remote.subscription_status)) {
      await gateway.cancel(mandate);
      remote = await gateway.get(mandate);
    }
  } catch (error) {
    if (error.providerStatus !== 404) throw error;
  }
  if (!remote || terminalMandateStates.includes(remote.subscription_status)) {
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
  const mandate = await BillingMandate.findOne({ _id: id, mode: billingConfig().mode }).lean();
  if (!mandate) return;
  const key = 'cashfree:' + createHash('sha256').update(raw).digest('hex');
  if (await BillingEvent.exists({ key })) return;
  if (type === 'SUBSCRIPTION_AUTH_STATUS' || type === 'SUBSCRIPTION_STATUS_CHANGED') {
    if (mandate.status === 'authorized' && type === 'SUBSCRIPTION_STATUS_CHANGED') {
      const remote = await gatewayFor(mandate).get(mandate);
      if (remote.subscription_id === providerId && String(remote.cf_subscription_id) === mandate.gatewayId &&
          terminalMandateStates.includes(remote.subscription_status)) await handleMandateRevocation(mandate, now);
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

const notices = {
  welcome: ['Your BurnRate trial has started', 'Your workspace is ready. Start by recording or importing your transactions.'],
  progress: ['Get more from your BurnRate trial', 'Open your workspace to review your cash balance and runway.'],
  ending: ['Your BurnRate trial ends soon', 'Review your chosen plan and payment authorization in Subscription & Billing.'],
  'last-day': ['Your BurnRate trial ends in 24 hours', 'You can cancel from Subscription & Billing before your trial ends.'],
  expired: ['Your BurnRate trial has ended', 'Your authorized renewal is due. Cashfree will notify you before debiting the payment method.'],
  paid: ['Your BurnRate payment was received', 'View the payment and renewal date in Subscription & Billing.'],
  'payment-failed': ['Your BurnRate payment needs attention', 'Open Subscription & Billing to retry the payment or replace your payment method.'],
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
      (trialReminder && (+subscription.trialEnd <= +now || subscription.status === 'cancelled')) ||
      (notice.type === 'expired' && subscription.status === 'cancelled')) {
    await BillingNotification.updateOne({ _id: id }, { $set: { skippedAt: now } });
    return;
  }
  const [subject, message] = notices[notice.type];
  const end = subscription.trialEnd ? `\nTrial ends: ${subscription.trialEnd.toISOString()} UTC.` : '';
  await sendMail(owner.email, subject, `${message}${end}\n\n${new URL('/#billing', process.env.APP_URL).href}`,
    { company: company._id, kind: 'billing', idempotencyKey: `burnrate/${notice.key}` });
  await BillingNotification.updateOne({ _id: id }, { $set: { sentAt: now }, $unset: { leaseUntil: '' } });
}

async function each(items, action) {
  for (const item of items) {
    try { await action(item); } catch (error) {
      console.error('Billing task failed:', String(item._id), error.code || error.name);
    }
  }
}

export async function runBillingCycle(now = new Date()) {
  if (mongoose.connection.readyState !== 1) return;
  const config = billingConfig();
  if (!config.enabled) return;
  const due = await BillingSubscription.find({ mode: config.mode, status: { $in: ['trialing', 'active', 'past_due'] },
    nextBillAt: { $lte: now }, $or: [{ payment: null }, { retryRequested: true }],
  }).sort({ nextBillAt: 1 }).limit(50).select('_id').lean();
  await each(due, ({ _id }) => queueCharge(_id, now));
  const pending = await BillingPayment.find({ status: { $in: ['queued', 'submitting', 'pending'] },
    $or: [{ checkedAt: null }, { checkedAt: { $lte: new Date(+now - 60_000) } }],
  }).sort({ checkedAt: 1 }).limit(50).lean();
  await each(pending, async (payment) => {
    const claimed = await BillingPayment.updateOne({ _id: payment._id, status: payment.status, checkedAt: payment.checkedAt ?? null }, { checkedAt: now });
    if (!claimed.modifiedCount) return;
    const mandate = await BillingMandate.findOne({ _id: payment.mandate, mode: config.mode }).lean();
    if (mandate) await submitPayment(payment, mandate, gatewayFor(mandate, config), now);
  });
  const authorizing = await BillingMandate.find({ mode: config.mode, status: { $in: ['creating', 'pending'] },
    revokeRequested: { $ne: true }, $or: [{ checkedAt: null }, { checkedAt: { $lte: new Date(+now - 2 * 60_000) } }],
  }).sort({ checkedAt: 1 }).limit(50).lean();
  await each(authorizing, async (mandate) => {
    const claimed = await BillingMandate.updateOne({ _id: mandate._id, status: mandate.status, checkedAt: mandate.checkedAt ?? null }, { checkedAt: now });
    if (!claimed.modifiedCount) return;
    await reconcileMandate(mandate);
    if (+mandate.checkoutExpires <= +now) await BillingMandate.updateOne({ _id: mandate._id, status: { $in: ['creating', 'pending'] } },
      { $set: { status: 'failed', revokeRequested: true } });
  });
  const revoking = await BillingMandate.find({ mode: config.mode, revokeRequested: true, revokedAt: null,
    updatedAt: { $lte: new Date(+now - 30_000) }, $or: [{ revokeCheckedAt: null }, { revokeCheckedAt: { $lte: new Date(+now - 60_000) } }],
  }).sort({ revokeCheckedAt: 1 }).limit(50).lean();
  await each(revoking, async (mandate) => {
    const claimed = await BillingMandate.updateOne({ _id: mandate._id, revokedAt: null, revokeCheckedAt: mandate.revokeCheckedAt ?? null }, { revokeCheckedAt: now });
    if (claimed.modifiedCount) await revokeMandate(mandate, now);
  });
  if (!mailState().mail || !process.env.APP_URL) return;
  const messages = await BillingNotification.find({ dueAt: { $lte: now }, sentAt: null, skippedAt: null,
    $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }],
  }).sort({ dueAt: 1 }).limit(50).select('_id').lean();
  await each(messages, ({ _id }) => processNotification(_id, now));
}

export function startBillingWorker() {
  if (!billingConfig().enabled || process.env.BILLING_WEB_WORKER === 'false') return;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try { await runBillingCycle(); } catch { console.error('The billing worker could not complete a cycle.'); }
    finally { running = false; }
  };
  void run();
  setInterval(run, 60_000).unref();
}
