import express from 'express';
import { billingCycles, plans } from '../../shared/billing.js';
import { billingConfig, currentTerms, eligiblePaymentMethods, selectedPlan } from './billing-config.js';
import { BillingDraft, BillingMandate, BillingPayment, BillingSubscription } from './billing-models.js';
import { assertBillingOwner, beginCheckout, cancelSubscription, discardMandate, pendingMandate, reconcileMandate, subscriptionView } from './billing-subscriptions.js';
import { processBillingWebhook, processRazorpayWebhook, retryCharge } from './billing-lifecycle.js';
import { verifiedRazorpayWebhook } from './razorpay.js';
import { verifiedWebhook } from './cashfree.js';
import { saveOnboarding } from './onboarding.js';
import { HttpError } from './validation.js';

async function billingState(user, company) {
  const config = billingConfig();
  const manageable = !company || (!company.demo && String(company.owner) === String(user._id));
  const subscription = company ? await BillingSubscription.findOne({ company: company._id }).lean() : null;
  const currentMandate = manageable && subscription ? await BillingMandate.findById(subscription.mandate).lean() : null;
  const draft = !company ? await BillingDraft.findOne({ user: user._id }).select('selection business step').lean() : null;
  const pending = manageable ? await pendingMandate(user, company) : null;
  const payments = manageable && subscription ? await BillingPayment.find({ subscription: subscription._id })
    .sort({ createdAt: -1 }).limit(50).select('terms dueAt scheduledAt status settledAt createdAt').lean() : [];
  return {
    mode: config.mode, provider: config.provider, checkoutAvailable: config.enabled, taxConfigured: config.taxConfigured,
    graceHours: config.graceHours, manageable, managed: Boolean(company?.billingManaged),
    subscription: subscriptionView(subscription, currentMandate), draft, payments,
    pending: pending ? { status: pending.status, terms: { ...pending.terms, methods: pending.methods }, expiresAt: pending.checkoutExpires } : null,
    canRetry: subscription?.status === 'past_due' && !subscription.retryRequested &&
      payments.some((payment) => String(payment._id) === String(subscription.payment) && payment.status === 'failed'),
    quotes: Object.fromEntries(plans.map(({ id }) => [id, Object.fromEntries(
      billingCycles.map((cycle) => {
        const terms = currentTerms({ plan: id, cycle }, config);
        return [cycle, { ...terms, methods: eligiblePaymentMethods(terms, config) }];
      }))])),
  };
}

export function registerBillingCallbacks(api, wrap) {
  api.post('/billing/cashfree/webhook', express.raw({ type: 'application/json', limit: '64kb' }), wrap(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const config = billingConfig();
    if (!config.enabled || config.provider !== 'cashfree') throw new HttpError(503, 'Cashfree webhooks are unavailable.');
    const event = verifiedWebhook(req.body, req.get('x-webhook-timestamp'), req.get('x-webhook-signature'), config.secret);
    if (!event) throw new HttpError(401, 'Invalid Cashfree signature.');
    await processBillingWebhook(event, req.body);
    res.sendStatus(204);
  }));
  api.post('/billing/razorpay/webhook', express.raw({ type: 'application/json', limit: '64kb' }), wrap(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const config = billingConfig();
    if (!config.enabled || config.provider !== 'razorpay' || !config.webhookSecret) {
      throw new HttpError(503, 'Razorpay webhooks are unavailable.');
    }
    const event = verifiedRazorpayWebhook(req.body, req.get('x-razorpay-signature'), config.webhookSecret);
    if (!event) throw new HttpError(401, 'Invalid Razorpay signature.');
    await processRazorpayWebhook(event, req.get('x-razorpay-event-id'), req.body);
    res.sendStatus(204);
  }));
  const returnFromCashfree = (req, res) => {
    const target = req.query.destination === 'billing' ? 'billing' : 'onboarding';
    res.redirect(303, `/#${target}=cashfree-return`);
  };
  api.get('/billing/cashfree/return', returnFromCashfree);
  api.post('/billing/cashfree/return', returnFromCashfree);
}

export function registerBillingRoutes(api, { accountAuth, wrap, limit, origin }) {
  const mutationLimit = limit(60_000, 30, (req) => String(req.user._id));
  api.get('/billing/quote', wrap((req, res) => {
    const selection = selectedPlan({ plan: req.query.plan, cycle: req.query.billing });
    const config = billingConfig();
    const terms = currentTerms(selection, config);
    res.json({ terms, taxConfigured: config.taxConfigured, provider: config.provider,
      checkoutAvailable: config.enabled && eligiblePaymentMethods(terms, config).length > 0 });
  }));
  api.get('/billing', accountAuth, wrap(async (req, res) => res.json(await billingState(req.user, req.company))));
  api.patch('/billing/onboarding', accountAuth, mutationLimit, wrap(async (req, res) => {
    if (req.company) throw new HttpError(409, 'Your workspace is already set up.');
    res.json(await saveOnboarding(req.user, req.body ?? {}));
  }));
  api.post('/billing/checkout', accountAuth, mutationLimit, wrap(async (req, res) => {
    assertBillingOwner(req.user, req.company);
    res.json(await beginCheckout(req.user, req.company, req.body ?? {}, origin(req)));
  }));
  api.post('/billing/reconcile', accountAuth, mutationLimit, wrap(async (req, res) => {
    assertBillingOwner(req.user, req.company);
    await reconcileMandate(await pendingMandate(req.user, req.company));
    res.sendStatus(204);
  }));
  api.delete('/billing/checkout', accountAuth, mutationLimit, wrap(async (req, res) => {
    await discardMandate(req.user, req.company);
    res.sendStatus(204);
  }));
  api.post('/billing/cancel', accountAuth, mutationLimit, wrap(async (req, res) => {
    await cancelSubscription(req.user, req.company);
    res.sendStatus(204);
  }));
  api.post('/billing/retry', accountAuth, mutationLimit, wrap(async (req, res) => {
    await retryCharge(req.user, req.company);
    res.sendStatus(204);
  }));
}
