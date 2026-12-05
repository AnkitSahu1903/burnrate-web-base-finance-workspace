import express from 'express';
import { billingCycles, eligiblePaymentMethods, plans, workspaceCount } from '../../shared/billing.js';
import { billingConfig, checkoutSelection, currentTerms, pricingConfig, promoCheckoutTerms, requirePurchasable } from './billing-config.js';
import { BillingDraft, BillingMandate, BillingPayment, BillingSubscription, BillingUpgrade } from './billing-models.js';
import { assertBillingOwner, beginCheckout, billingTransaction, cancelSubscription, discardMandate, lockBillingWorkspace, pendingMandate, reconcileMandate, resumeCheckout, startTrial, startWorkspaceTrial, subscriptionView } from './billing-subscriptions.js';
import { processBillingWebhook, processRazorpayWebhook, retryCharge } from './billing-lifecycle.js';
import { beginStandardCheckout, beginUpgrade, closeUpgrade, processStandardCheckoutWebhook, processUpgradeWebhook, reconcileUpgrade, resumeUpgrade, standardOrderLocked, upgradeCheckoutEnabled, verifyStandardCheckout } from './billing-upgrades.js';
import { verifiedRazorpayWebhook, verifiedUpgradeReturn } from './razorpay.js';
import { verifiedWebhook } from './cashfree.js';
import { saveOnboarding } from './onboarding.js';
import { choice, HttpError, string } from './validation.js';
import { accountIdentity } from './auth.js';
import { accessTerms, hasSubscriptionAccess, requireWorkspaceAccess } from './billing-access.js';
import { Company } from './models.js';
import { currencies } from '../../shared/constants.js';
import { workspaceTimeZone, workspaceTimeZones } from '../../shared/finance.js';

function checkoutSummary(upgrade) {
  return { id: String(upgrade._id), status: upgrade.status, terms: upgrade.terms, expiresAt: upgrade.expiresAt,
    oneTime: Boolean(upgrade.oneTime), standardCheckout: Boolean(upgrade.standardCheckout), priceLocked: standardOrderLocked(upgrade),
    promo: upgrade.promo && { code: upgrade.promo.code, discountCents: upgrade.promo.discountCents,
      percent: upgrade.promo.percent, amountPaise: upgrade.promo.amountPaise } };
}

async function billingState(user, company) {
  const config = await pricingConfig();
  const manageable = !company || (!company.demo && String(company.owner) === String(user._id));
  const subscription = company ? await BillingSubscription.findOne({ company: company._id }).lean() : null;
  const [currentMandate, draft, pending, upgrade, payments, upgrades] = await Promise.all([
    manageable && subscription?.mandate ? BillingMandate.findById(subscription.mandate).lean() : null,
    !company ? BillingDraft.findOne({ user: user._id }).select('selection business step').lean() : null,
    !manageable ? null : subscription ? subscription.pendingMandate && BillingMandate.findOne({ _id: subscription.pendingMandate, user: user._id }).lean() : pendingMandate(user, company),
    manageable && subscription?.pendingUpgrade ? BillingUpgrade.findById(subscription.pendingUpgrade).lean() : null,
    manageable && subscription ? BillingPayment.find({ subscription: subscription._id })
      .sort({ createdAt: -1 }).limit(50).select('terms dueAt scheduledAt status settledAt createdAt').lean() : [],
    manageable && subscription ? BillingUpgrade.find({ subscription: subscription._id, status: { $in: ['paid', 'payment_review'] } })
      .sort({ settledAt: -1 }).limit(50).select('terms status settledAt createdAt').lean() : [],
  ]);
  const view = subscriptionView(subscription, currentMandate);
  const processing = payments.some((payment) => String(payment._id) === String(subscription?.payment) && ['queued', 'submitting', 'pending'].includes(payment.status));
  const upgradeAvailable = upgradeCheckoutEnabled(config);
  const canPayOnce = manageable && upgradeAvailable && view && !view.access && !processing && !subscription.pendingMandate && !upgrade &&
    (!subscription.mandate || (view.mode === config.mode && view.provider === config.provider)) &&
    Number.isSafeInteger(view.amountCents) && view.amountCents >= 100;
  return {
    mode: config.mode, provider: config.provider, checkoutAvailable: config.enabled, taxConfigured: config.taxConfigured,
    taxBps: config.taxBps, prices: config.prices, methods: config.methods ?? [], paymentLimits: config.paymentLimits,
    graceHours: config.graceHours, manageable, managed: Boolean(company?.billingManaged),
    subscription: view, draft,
    payments: [...payments, ...upgrades].sort((a, b) => +b.createdAt - +a.createdAt).slice(0, 50),
    upgradeAvailable, canPayOnce: Boolean(canPayOnce), upgrade: upgrade ? checkoutSummary(upgrade) : null,
    pending: pending ? { status: pending.status, terms: { ...pending.terms, methods: pending.methods }, expiresAt: pending.checkoutExpires,
      authType: pending.authType, bankProcessing: +pending.bankApprovalUntil > Date.now() } : null,
    canRetry: subscription?.status === 'past_due' && !subscription.retryRequested &&
      payments.some((payment) => String(payment._id) === String(subscription.payment) && payment.status === 'failed'),
    processing,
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
    if (!config.paymentLinksEnabled || !config.webhookSecret) {
      throw new HttpError(503, 'Razorpay webhooks are unavailable.');
    }
    const event = verifiedRazorpayWebhook(req.body, req.get('x-razorpay-signature'), config.webhookSecret);
    if (!event) throw new HttpError(401, 'Invalid Razorpay signature.');
    if (['payment_link.paid', 'payment_link.expired', 'payment_link.cancelled'].includes(event.event)) await processUpgradeWebhook(event);
    else if (!await processStandardCheckoutWebhook(event, config.mode) && config.enabled) {
      await processRazorpayWebhook(event, req.get('x-razorpay-event-id'), req.body);
    }
    res.sendStatus(204);
  }));
  api.get('/billing/razorpay/upgrade/return', wrap(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const config = billingConfig();
    const verified = upgradeCheckoutEnabled(config) ? verifiedUpgradeReturn(req.query, config.secret) : null;
    if (!verified) return res.redirect(303, '/#billing=upgrade-unverified');
    const upgrade = await BillingUpgrade.findById(verified.upgradeId).lean();
    if (!upgrade || upgrade.mode !== config.mode || (upgrade.gatewayId && upgrade.gatewayId !== verified.id)) {
      return res.redirect(303, '/#billing=upgrade-unverified');
    }
    const result = await reconcileUpgrade(upgrade, verified.id).catch(() => null);
    res.redirect(303, result?.status === 'paid' ? '/#profile=billing/payments' : `/#billing=upgrade-return.${verified.upgradeId}`);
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
  const promoLimit = limit(60_000, 20, (req) => String(req.user._id));
  api.get('/billing/quote', wrap(async (req, res) => {
    const quantity = (value) => value === undefined ? undefined : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
    const selection = checkoutSelection({ plan: req.query.plan, cycle: req.query.billing,
      seats: quantity(req.query.seats), workspaces: quantity(req.query.workspaces) });
    const config = await pricingConfig();
    requirePurchasable(selection, config);
    const terms = currentTerms(selection, config);
    res.json({ terms, taxConfigured: config.taxConfigured, provider: config.provider,
      checkoutAvailable: config.enabled && eligiblePaymentMethods(terms, config).length > 0 });
  }));
  api.get('/billing', accountAuth, wrap(async (req, res) => res.json(await billingState(req.user, req.billingCompany))));
  api.post('/billing/upgrade', accountAuth, mutationLimit, wrap(async (req, res) => {
    res.json(await beginUpgrade(req.user, req.billingCompany, req.body ?? {}, origin(req)));
  }));
  api.post('/billing/one-time-payment', accountAuth, mutationLimit, wrap(async (req, res) => {
    res.json(await beginUpgrade(req.user, req.billingCompany, req.body ?? {}, origin(req), 'renewal'));
  }));
  api.post('/billing/plan-payment', accountAuth, mutationLimit, wrap(async (req, res) => {
    res.json(await beginUpgrade(req.user, req.billingCompany, req.body ?? {}, origin(req), 'plan-payment'));
  }));
  api.post('/billing/promo', accountAuth, promoLimit, wrap(async (req, res) => {
    if (!req.billingCompany) throw new HttpError(404, 'Workspace not found.');
    assertBillingOwner(req.user, req.billingCompany);
    const config = await pricingConfig();
    const selection = checkoutSelection(req.body?.selection);
    requirePurchasable(selection, config);
    const { terms, promo } = await promoCheckoutTerms(selection, req.body?.code, config, { company: req.billingCompany._id });
    const { code, percent, amountPaise, maximumPaise, discountCents } = promo;
    res.set('Cache-Control', 'no-store').json({ terms, taxBps: config.taxBps, promo: { code, percent, amountPaise, maximumPaise, discountCents } });
  }));
  api.post('/billing/create-order', accountAuth, mutationLimit, wrap(async (req, res) => {
    res.json(await beginStandardCheckout(req.user, req.billingCompany, req.body ?? {}));
  }));
  api.post('/billing/verify-payment', accountAuth, mutationLimit, wrap(async (req, res) => {
    const result = await verifyStandardCheckout(req.user, req.billingCompany, req.body ?? {});
    res.status(result.status === 'pending' ? 202 : 200).json(result);
  }));
  api.get('/billing/upgrade/:id', accountAuth, wrap(async (req, res) => {
    const root = req.billingCompany;
    if (!root || !/^[a-f0-9]{24}$/.test(req.params.id)) throw new HttpError(404, 'Checkout not found.');
    assertBillingOwner(req.user, root);
    const checkout = await BillingUpgrade.findOne({ _id: req.params.id, company: root._id, mode: billingConfig().mode }).lean();
    if (!checkout) throw new HttpError(404, 'Checkout not found.');
    res.json(checkoutSummary(checkout));
  }));
  for (const [action, handle] of Object.entries({
    reconcile: (checkout) => reconcileUpgrade(checkout),
    resume: (checkout, req) => resumeUpgrade(checkout, origin(req)),
  })) {
    api.post('/billing/upgrade/:id/' + action, accountAuth, mutationLimit, wrap(async (req, res) => {
      const root = req.billingCompany;
      if (!root || !/^[a-f0-9]{24}$/i.test(req.params.id)) throw new HttpError(404, 'Checkout not found.');
      assertBillingOwner(req.user, root);
      res.json(await handle(await BillingUpgrade.findOne({ _id: req.params.id, company: root._id }).lean(), req));
    }));
  }
  api.delete('/billing/upgrade', accountAuth, mutationLimit, wrap(async (req, res) => {
    const root = req.billingCompany;
    if (!root) throw new HttpError(404, 'Upgrade checkout not found.');
    assertBillingOwner(req.user, root);
    const subscription = await BillingSubscription.findOne({ company: root._id }).select('pendingUpgrade').lean();
    if (subscription?.pendingUpgrade) await closeUpgrade(await BillingUpgrade.findById(subscription.pendingUpgrade).lean());
    res.sendStatus(204);
  }));
  api.post('/billing/onboarding', accountAuth, mutationLimit, wrap(async (req, res) => {
    const company = await startTrial(req.user, req.body ?? {});
    if (!company) throw new HttpError(409, 'Your workspace is already set up.');
    res.json(await accountIdentity(company, req.user));
  }));
  api.post('/billing/trial', accountAuth, mutationLimit, wrap(async (req, res) => {
    await startWorkspaceTrial(req.user, req.billingCompany, req.body);
    res.sendStatus(204);
  }));
  api.patch('/billing/onboarding', accountAuth, mutationLimit, wrap(async (req, res) => {
    if (req.company) throw new HttpError(409, 'Your workspace is already set up.');
    res.json(await saveOnboarding(req.user, req.body ?? {}));
  }));
  api.post('/billing/checkout', accountAuth, mutationLimit, wrap(async (req, res) => {
    assertBillingOwner(req.user, req.billingCompany);
    res.json(await beginCheckout(req.user, req.billingCompany, req.body ?? {}, origin(req)));
  }));
  api.post('/billing/checkout/resume', accountAuth, mutationLimit, wrap(async (req, res) => {
    res.json(await resumeCheckout(req.user, req.billingCompany));
  }));
  api.post('/billing/reconcile', accountAuth, mutationLimit, wrap(async (req, res) => {
    assertBillingOwner(req.user, req.billingCompany);
    await reconcileMandate(await pendingMandate(req.user, req.billingCompany));
    res.sendStatus(204);
  }));
  api.delete('/billing/checkout', accountAuth, mutationLimit, wrap(async (req, res) => {
    await discardMandate(req.user, req.billingCompany);
    res.sendStatus(204);
  }));
  api.post('/billing/cancel', accountAuth, mutationLimit, wrap(async (req, res) => {
    await cancelSubscription(req.user, req.billingCompany);
    res.sendStatus(204);
  }));
  api.post('/billing/retry', accountAuth, mutationLimit, wrap(async (req, res) => {
    await retryCharge(req.user, req.billingCompany);
    res.sendStatus(204);
  }));
  api.get('/workspaces', accountAuth, wrap(async (req, res) => {
    const root = req.billingCompany;
    if (!root || !root.billingManaged || !root.owner?.equals(req.user._id)) return res.json({ items: [] });
    const subscription = await BillingSubscription.findOne({ company: root._id }).lean();
    const active = hasSubscriptionAccess(subscription) && !root.adminRestrictedAt;
    const limit = active ? workspaceCount(accessTerms(subscription)) : 0;
    const purchasedLimit = subscription?.paidThrough ? workspaceCount(subscription.terms) : 0;
    const extras = await Company.find({ billingRoot: root._id }).sort('billingSlot').select('name currency timeZone billingSlot adminRestrictedAt').lean();
    const items = [], pausedItems = [];
    for (const company of [root, ...extras]) {
      const scoped = (company.billingSlot ?? 1) <= limit && !company.adminRestrictedAt;
      (scoped ? items : pausedItems).push({ id: String(company._id), name: company.name, currency: company.currency,
        timeZone: workspaceTimeZone(company), primary: company === root });
    }
    const usedSlots = limit ? extras.filter(({ billingSlot }) => billingSlot <= limit).length + 1 : 0;
    const creationLimit = Math.min(limit, purchasedLimit);
    const occupied = extras.filter(({ billingSlot }) => billingSlot <= creationLimit).length + 1;
    res.json({ items, pausedItems, limit, purchasedLimit, usedSlots, canCreate: occupied < creationLimit });
  }));
  api.post('/workspaces', accountAuth, mutationLimit, wrap(async (req, res) => {
    const root = req.billingCompany;
    if (!root?.billingManaged) throw new HttpError(409, 'Choose a subscription with additional workspaces first.');
    assertBillingOwner(req.user, root);
    const name = string(req.body?.name, 'Workspace name', 80);
    const currency = req.body.currency === undefined ? root.currency : choice(req.body.currency, currencies, 'base currency');
    const timeZone = req.body.timeZone === undefined ? root.timeZone : choice(req.body.timeZone, workspaceTimeZones, 'time zone');
    const workspace = await billingTransaction(async (session) => {
      await lockBillingWorkspace(root, session);
      const restricted = await Company.exists({ _id: root._id, adminRestrictedAt: { $type: 'date' } }).session(session);
      const subscription = await BillingSubscription.findOne({ company: root._id }).session(session).lean();
      requireWorkspaceAccess({ allowed: hasSubscriptionAccess(subscription), reason: restricted });
      const limit = Math.min(workspaceCount(accessTerms(subscription)), workspaceCount(subscription.terms));
      const extras = await Company.find({ billingRoot: root._id }).select('billingSlot').session(session).lean();
      const occupied = new Set(extras.map(({ billingSlot }) => billingSlot));
      let slot = 2;
      while (occupied.has(slot)) slot++;
      if (!subscription.paidThrough || slot > limit) throw new HttpError(409, 'Your subscription has no available workspace slots.', 'WORKSPACE_LIMIT');
      const { country, industry, businessType, financialYearStart } = root;
      const [created] = await Company.create([{ name, currency, timeZone, country, industry, businessType, financialYearStart,
        billingManaged: true, billingRoot: root._id, billingSlot: slot }], { session });
      return created;
    });
    res.status(201).json({ id: String(workspace._id), name: workspace.name });
  }));
}
