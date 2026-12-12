import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import Razorpay from 'razorpay';
import { billingWebhookRelay } from '../../supabase/functions/billing-webhook/relay.js';
import { trialDuration } from '../../shared/billing.js';
import { openTestDatabase } from '../testing/database.js';
import { createApp } from '../src/app.js';
import { hasSubscriptionAccess } from '../src/billing-access.js';
import { billingConfig, currentTerms } from '../src/billing-config.js';
import { applyPayment, nextPeriod, processBillingWebhook, processRazorpayWebhook, queueCharge, runBillingCycle } from '../src/billing-lifecycle.js';
import { BillingDraft, BillingEvent, BillingMandate, BillingNotification, BillingPayment, BillingSubscription, BillingUpgrade } from '../src/billing-models.js';
import { authDetails, mandateId, paymentId, verifiedWebhook } from '../src/cashfree.js';
import { databaseModels } from '../src/database.js';
import { Company, Integration, User } from '../src/models.js';
import { authLegalVersions } from '../src/auth-legal.js';

const testLegalAgreement = { accepted: true, versions: authLegalVersions({ cms: { legal: [] } }) };

const accountPassword = 'trial-test-password-only';
const testSecret = 'sandbox-unit-test-secret';
const networkFetch = globalThis.fetch;
const remoteMandates = new Map();
const remotePayments = new Map();
const dbName = 'burnrate_billing_test_' + randomUUID().replaceAll('-', '');
let server;
let closeDatabase;
let origin;

function gatewayFixture(url, options) {
  const path = url.pathname;
  assert.equal(url.origin, 'https://sandbox.cashfree.com');
  assert.equal(options.headers['x-api-version'], '2026-01-01');
  const body = options.body ? JSON.parse(options.body) : null;
  if (path === '/pg/subscriptions') {
    assert.equal(body.authorization_details.authorization_amount, 0);
    assert.equal(body.plan_details.plan_type, 'ON_DEMAND');
    assert.deepEqual(body.authorization_details.payment_methods, ['upi']);
    if (remoteMandates.has(body.subscription_id)) return Response.json({}, { status: 409 });
    const row = {
      subscription_id: body.subscription_id, cf_subscription_id: String(remoteMandates.size + 1),
      subscription_session_id: 'sandbox-test-session-' + remoteMandates.size, subscription_status: 'INITIALIZED',
      plan_details: body.plan_details, authorisation_details: { authorization_amount: 0, authorization_status: 'INITIALIZED' },
    };
    remoteMandates.set(body.subscription_id, row);
    return Response.json(row);
  }
  if (path === '/pg/subscriptions/pay') {
    const mandate = remoteMandates.get(body.subscription_id);
    assert.equal(mandate.subscription_status, 'ACTIVE');
    assert.equal(body.payment_type, 'CHARGE');
    assert.ok(options.headers['x-idempotency-key']);
    const row = { ...body, payment_status: 'PENDING', cf_subscription_id: mandate.cf_subscription_id,
      cf_payment_id: 'sandbox-fixture-' + remotePayments.size };
    remotePayments.set(body.payment_id, row);
    return Response.json(row);
  }
  const [, id, payment] = /^\/pg\/subscriptions\/([^/]+)(?:\/payments\/([^/]+))?/.exec(path) ?? [];
  const mandate = remoteMandates.get(id);
  if (payment) return remotePayments.has(payment) ? Response.json(remotePayments.get(payment)) : Response.json({}, { status: 404 });
  if (!mandate) return Response.json({}, { status: 404 });
  if (path.endsWith('/manage') && body?.action === 'CANCEL') mandate.subscription_status = 'CANCELLED';
  return Response.json(mandate);
}

before(async () => {
  Object.assign(process.env, {
    NODE_ENV: 'test', BILLING_MODE: 'sandbox', BILLING_PROVIDER: 'cashfree', CASHFREE_CLIENT_ID: 'sandbox-unit-test-id',
    CASHFREE_CLIENT_SECRET: testSecret, CASHFREE_ZERO_AUTH_METHODS: 'upi', BILLING_GRACE_HOURS: '96', BILLING_TAX_BPS: '0',
  });
  delete process.env.RESEND_API_KEY;
  delete process.env.MAIL_FROM;
  delete process.env.APP_URL;
  closeDatabase = await openTestDatabase(dbName);
  await Promise.all(databaseModels.map((model) => model.init()));
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
  globalThis.fetch = (input, options) => {
    const url = new URL(input);
    return url.hostname === 'sandbox.cashfree.com' ? gatewayFixture(url, options) : networkFetch(input, options);
  };
});

after(async () => {
  globalThis.fetch = networkFetch;
  if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await closeDatabase?.();
});

class Browser {
  async request(path, expect, method = 'GET', body) {
    const response = await networkFetch(origin + '/api' + path, {
      method, headers: { ...(this.cookie && { Cookie: this.cookie }), ...(this.workspace && { 'X-BurnRate-Workspace': this.workspace }), ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body), redirect: 'manual',
    });
    const cookie = response.headers.get('set-cookie');
    if (cookie) this.cookie = cookie.split(';')[0];
    const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
    assert.equal(response.status, expect, JSON.stringify(data));
    return data;
  }
}

async function webhook(data, accepted = true, expected = accepted ? 204 : 401) {
  const raw = JSON.stringify(data);
  const stamp = String(Date.now());
  const signature = createHmac('sha256', testSecret).update(stamp + raw).digest('base64');
  const response = await networkFetch(origin + '/api/billing/cashfree/webhook', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-webhook-timestamp': stamp,
      'x-webhook-signature': signature, origin: 'https://sandbox.cashfree.com' }, body: accepted ? raw : raw + ' ',
  });
  assert.equal(response.status, expected, await response.text());
}

async function startAccount(plan, cycle = 'monthly') {
  const email = `${plan}-${randomUUID()}@example.test`;
  const selection = { plan, cycle };
  const browser = new Browser();
  const signup = await browser.request('/auth/register', 201, 'POST', { email, name: 'Trial Owner', password: accountPassword, trial: selection, legalAgreement: testLegalAgreement });
  const [, token] = new URL(signup.link).hash.split('=');
  assert.match(signup.link, /#verify-trial=/);
  const identity = await browser.request('/auth/verify', 200, 'POST', { token });
  assert.equal(identity.company, null);
  assert.equal(identity.user.phone, undefined);
  assert.equal((await User.findById(identity.user.id)).company, undefined);
  const restored = new Browser();
  await restored.request('/auth/login', 200, 'POST', { email, password: accountPassword, legalAgreement: testLegalAgreement });
  assert.deepEqual((await restored.request('/billing', 200)).draft.selection, selection);
  await restored.request('/analytics', 403);
  const business = { name: `${plan} Example Company`, businessType: 'Private limited company', industry: 'Technology',
    country: 'IN', currency: 'INR', financialYearStart: 4, address: '', taxId: '' };
  await restored.request('/billing/onboarding', 200, 'PATCH', { business });
  assert.equal((await restored.request('/billing', 200)).draft.business.currency, 'INR');
  return { browser: restored, selection, identity, business };
}

async function checkout(browser, selection) {
  const body = { selection, amountCents: currentTerms(selection).amountCents, phone: '9876543210' };
  const checked = await browser.request('/billing/checkout', 200, 'POST', body);
  assert.equal(checked.mode, 'sandbox');
  const repeated = await browser.request('/billing/checkout', 200, 'POST', body);
  assert.equal(repeated.sessionId, checked.sessionId);
  const client = await browser.request('/auth/me', 200);
  const mandate = await BillingMandate.findOne({ user: client.user.id, status: 'pending' }).lean();
  assert.ok(mandate);
  return mandate;
}

async function authorize(mandate) {
  const provider = remoteMandates.get(mandateId(mandate));
  provider.subscription_status = 'ACTIVE';
  Object.assign(authDetails(provider), { authorization_status: 'SUCCESS', payment_group: 'upi',
    payment_method: { upi: { upi_id: 'example@upi' } } });
  const payload = { type: 'SUBSCRIPTION_AUTH_STATUS', data: { subscription_id: mandateId(mandate) } };
  await webhook(payload, false);
  await webhook(payload);
  await webhook(payload);
}

test('Cashfree signatures use the exact raw bytes and renewals clamp month-end dates', () => {
  const raw = Buffer.from('{"amount":1.00}');
  const stamp = '1795636000000';
  const signature = createHmac('sha256', testSecret).update(stamp).update(raw).digest('base64');
  assert.deepEqual(verifiedWebhook(raw, stamp, signature, testSecret), { amount: 1 });
  assert.equal(verifiedWebhook(Buffer.from('{"amount":1}'), stamp, signature, testSecret), null);
  assert.equal(nextPeriod(new Date('2028-01-31T12:00:00Z'), 'monthly').toISOString(), '2028-02-29T12:00:00.000Z');
});

test('verified trial onboarding, renewal, cancellation, ownership and plan limits', async (t) => {
  assert.equal(billingConfig().mode, 'sandbox');
  const trials = {};
  for (const plan of ['starter', 'growth', 'team']) {
    await t.test(`${plan} creates exactly one workspace after successful authorization`, async () => {
      const user = await startAccount(plan, plan === 'team' ? 'yearly' : 'monthly');
      const mandate = await checkout(user.browser, user.selection);
      assert.equal((await user.browser.request('/auth/me', 200)).company, null);
      await authorize(mandate);
      const { company } = await user.browser.request('/auth/me', 200);
      assert.equal(company.financialYearStart, 4);
      assert.equal(company.ownerId, user.identity.user.id);
      assert.equal(company.currency, 'INR');
      assert.equal(await Company.countDocuments({ owner: user.identity.user.id }), 1);
      assert.equal(await BillingDraft.countDocuments({ user: user.identity.user.id }), 0);
      const billing = await user.browser.request('/billing', 200);
      assert.equal(billing.subscription.status, 'trialing');
      assert.equal(+new Date(billing.subscription.trialEnd) - +new Date(billing.subscription.trialStart), trialDuration);
      assert.deepEqual(billing.subscription.paymentMethod, { method: 'upi', status: 'authorized' });
      const subscription = await BillingSubscription.findById(billing.subscription.id).lean();
      assert.equal(subscription.amountDueTodayCents, 0);
      assert.equal(String(subscription.workspace), company.id);
      assert.equal(await BillingNotification.countDocuments({ subscription: subscription._id }), 5);
      const stats = await user.browser.request('/analytics', 200);
      assert.equal(Boolean(stats.trend), plan !== 'starter');
      assert.equal(Boolean(stats.scenarios), plan !== 'starter');
      await user.browser.request('/reports/history', plan === 'starter' ? 403 : 200);
      await user.browser.request('/transactions/activity', plan === 'team' ? 200 : 403);
      if (plan === 'growth') {
        const invitation = await user.browser.request('/team/invite', 201, 'POST', { email: 'growth-person-1@example.test', role: 'finance' });
        for (const n of [2, 3]) await user.browser.request('/team/invite', n === 3 ? 409 : 201, 'POST', {
          email: `growth-person-${n}@example.test`, role: 'finance',
        });
        const member = new Browser();
        await member.request('/auth/invitation', 200, 'POST', { token: new URL(invitation.link).hash.split('=')[1],
          name: 'Finance member', password: accountPassword, legalAgreement: testLegalAgreement });
        const memberBilling = await member.request('/billing', 200);
        assert.equal(memberBilling.manageable, false);
        assert.equal(memberBilling.subscription.paymentMethod, null);
        await member.request('/billing/cancel', 403, 'POST');
        await user.browser.request('/team/invite', 403, 'POST', { email: 'growth-viewer@example.test', role: 'viewer' });
        await user.browser.request('/reports/pdf?encrypted=true', 403);
      }
      trials[plan] = { ...user, mandate, subscription };
    });
  }

  await t.test('failed authorization retains the company draft and starts no trial', async () => {
    const user = await startAccount('starter');
    await user.browser.request('/billing/checkout', 409, 'POST', { selection: user.selection, amountCents: 1, phone: '9876543210' });
    const mandate = await checkout(user.browser, user.selection);
    authDetails(remoteMandates.get(mandateId(mandate))).authorization_status = 'FAILED';
    await webhook({ type: 'SUBSCRIPTION_AUTH_STATUS', data: { subscription_id: mandateId(mandate) } });
    assert.equal((await user.browser.request('/billing', 200)).pending.status, 'failed');
    assert.equal((await user.browser.request('/auth/me', 200)).company, null);
    await user.browser.request('/billing/checkout', 204, 'DELETE');
    await user.browser.request('/billing/onboarding', 200, 'PATCH', { selection: { plan: 'growth', cycle: 'yearly' } });
    assert.equal((await user.browser.request('/billing', 200)).draft.selection.plan, 'growth');
  });

  await t.test('trial cancellation retains access until expiration and stops renewal', async () => {
    const { browser, subscription } = trials.team;
    await browser.request('/billing/cancel', 204, 'POST');
    await browser.request('/billing/cancel', 204, 'POST');
    const saved = await BillingSubscription.findById(subscription._id).lean();
    assert.equal(saved.status, 'cancelled');
    assert.equal(saved.nextBillAt, undefined);
    assert.equal(hasSubscriptionAccess(saved, new Date(+saved.trialEnd - 1)), true);
    assert.equal(hasSubscriptionAccess(saved, saved.trialEnd), false);
    assert.equal(await queueCharge(saved._id, saved.trialEnd), undefined);
    assert.equal(await BillingPayment.countDocuments({ subscription: saved._id }), 0);
  });

  await t.test('billing worker queues one charge, failure is retryable, and signed success restores access', async () => {
    const { browser, subscription } = trials.starter;
    const now = new Date(+subscription.trialEnd);
    const queued = await Promise.all([queueCharge(subscription._id, now), queueCharge(subscription._id, now)]);
    assert.equal(queued.filter(Boolean).length, 1);
    const charge = queued.find(Boolean);
    await runBillingCycle(now);
    const pending = await BillingPayment.findById(charge._id).lean();
    assert.equal(pending.status, 'pending');
    assert.ok(+pending.scheduledAt > +subscription.trialEnd);
    const failedTime = new Date(+pending.scheduledAt + 4 * 3_600_000);
    const remote = remotePayments.get(paymentId(pending));
    remote.payment_status = 'FAILED';
    await runBillingCycle(failedTime);
    assert.equal((await BillingPayment.findById(pending._id)).status, 'failed');
    await browser.request('/billing/retry', 204, 'POST');
    await runBillingCycle(failedTime);
    const current = await BillingSubscription.findById(subscription._id).lean();
    const retry = await BillingPayment.findById(current.payment).lean();
    assert.equal(retry.attempt, 2);
    assert.equal(retry.status, 'pending');
    const payment = remotePayments.get(paymentId(retry));
    payment.payment_status = 'SUCCESS';
    const payload = { type: 'SUBSCRIPTION_PAYMENT_SUCCESS', data: payment };
    const raw = Buffer.from(JSON.stringify(payload));
    const settled = new Date(+retry.scheduledAt + 1000);
    await processBillingWebhook(payload, raw, settled);
    await processBillingWebhook(payload, raw, settled);
    assert.equal((await BillingSubscription.findById(subscription._id)).status, 'active');
    assert.equal((await BillingPayment.findById(retry._id)).status, 'paid');
    assert.equal(await BillingEvent.countDocuments({ key: `payment:${retry._id}:paid` }), 1);
    assert.equal(await BillingPayment.countDocuments({ subscription: subscription._id }), 2);
    await assert.rejects(applyPayment(retry, trials.starter.mandate, { ...payment, payment_amount: 1 }, settled));
  });

  await t.test('existing workspace uses a replacement mandate and retains one subscription', async () => {
    const { browser, subscription } = trials.starter;
    const newMandate = await checkout(browser, { plan: 'growth', cycle: 'yearly' });
    await authorize(newMandate);
    const changed = await BillingSubscription.findById(subscription._id).lean();
    assert.equal(changed.terms.plan, 'growth');
    assert.equal(changed.terms.cycle, 'yearly');
    assert.equal(await BillingSubscription.countDocuments({ company: changed.company }), 1);
    assert.equal((await BillingMandate.findById(trials.starter.mandate._id)).revokeRequested, true);
    assert.equal((await browser.request('/analytics', 200)).trend, undefined);
    assert.equal((await browser.request('/billing', 200)).subscription.accessPlan, 'starter');
  });

  await t.test('workspace placement rolls back if trial initialization fails and can be retried', async (subtest) => {
    const { browser, selection, identity } = await startAccount('team');
    const mandate = await checkout(browser, selection);
    const provider = remoteMandates.get(mandateId(mandate));
    provider.subscription_status = 'ACTIVE';
    Object.assign(authDetails(provider), { authorization_status: 'SUCCESS', payment_group: 'upi' });
    const event = { type: 'SUBSCRIPTION_AUTH_STATUS', data: { subscription_id: mandateId(mandate) } };
    const failure = subtest.mock.method(BillingNotification, 'updateOne', () => { throw new Error('Test-only notification write failure'); });
    try {
      await webhook(event, true, 500);
      assert.equal(await Company.countDocuments({ owner: identity.user.id }), 0);
      assert.equal(await BillingSubscription.countDocuments({ user: identity.user.id }), 0);
      assert.equal((await browser.request('/auth/me', 200)).company, null);
    } finally {
      failure.mock.restore();
    }
    await webhook(event);
    assert.equal(await Company.countDocuments({ owner: identity.user.id }), 1);
    assert.equal(await BillingSubscription.countDocuments({ user: identity.user.id }), 1);
  });

  await t.test('business eligibility prevents a second trial with a different account', async () => {
    process.env.BILLING_TRIAL_POLICY = 'business';
    try {
      const first = await startAccount('growth');
      const second = await startAccount('growth');
      await authorize(await checkout(first.browser, first.selection));
      const result = await second.browser.request('/billing/checkout', 409, 'POST', { selection: second.selection,
        amountCents: currentTerms(second.selection).amountCents, phone: '9876543210' });
      assert.equal(result.code, 'TRIAL_USED');
      assert.equal((await second.browser.request('/auth/me', 200)).company, null);
    } finally {
      delete process.env.BILLING_TRIAL_POLICY;
    }
  });

  await t.test('expired access is enforced on the server while billing remains accessible', async () => {
    const { browser, subscription } = trials.team;
    await BillingSubscription.updateOne({ _id: subscription._id }, { trialEnd: new Date(Date.now() - 1) });
    await browser.request('/analytics', 402);
    await browser.request('/transactions', 402);
    await browser.request('/billing', 200);
    await browser.request('/auth/me', 200);
  });
});

test('payment review quotes a plan and onboarding can be saved while authorization is unavailable', async (t) => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousMode = process.env.BILLING_MODE;
  const previousProvider = process.env.BILLING_PROVIDER;
  const previousTax = process.env.BILLING_TAX_BPS;
  try {
    process.env.NODE_ENV = 'production';
    process.env.BILLING_MODE = 'disabled';
    process.env.BILLING_PROVIDER = 'razorpay';
    delete process.env.BILLING_TAX_BPS;
    const browser = new Browser();
    const options = await browser.request('/auth/options', 200);
    assert.equal(options.trialEnrollmentEnabled, true);
    assert.equal(options.billingRequired, true);
    const quote = await browser.request('/billing/quote?plan=growth&billing=yearly', 200);
    assert.deepEqual(quote.terms, { plan: 'growth', cycle: 'yearly', baseCents: 958800, taxCents: 172584, amountCents: 1131384 });
    assert.equal(quote.taxConfigured, true);
    assert.equal(quote.checkoutAvailable, false);
    const quantityQuote = await browser.request('/billing/quote?plan=growth&billing=monthly&seats=2&workspaces=3', 200);
    assert.equal(quantityQuote.terms.baseCents, 599400);
    assert.equal(quantityQuote.terms.amountCents, 707292);
    await browser.request('/billing/quote?plan=unknown&billing=yearly', 400);
    process.env.BILLING_TAX_BPS = '0';
    const override = await browser.request('/billing/quote?plan=growth&billing=yearly', 200);
    assert.equal(override.terms.amountCents, 958800);
    process.env.BILLING_TAX_BPS = '1800';

    process.env.NODE_ENV = 'test'; // Local verification links keep mail off during tests.
    const draft = await startAccount('growth', 'yearly');
    const result = await draft.browser.request('/billing/checkout', 503, 'POST', {
      selection: draft.selection, amountCents: quote.terms.amountCents, phone: '9876543210',
    });
    assert.equal(result.code, 'BILLING_UNAVAILABLE');
    const { company } = await draft.browser.request('/billing/onboarding', 200, 'POST', { business: draft.business });
    assert.equal(company.name, draft.business.name);
    assert.equal((await draft.browser.request('/billing', 200)).subscription.access, true);
    assert.equal(await Company.countDocuments({ owner: draft.identity.user.id }), 1);
    assert.equal(await BillingMandate.countDocuments({ user: draft.identity.user.id }), 0);
  } finally {
    process.env.NODE_ENV = previousNodeEnv;
    process.env.BILLING_MODE = previousMode;
    if (previousProvider === undefined) delete process.env.BILLING_PROVIDER;
    else process.env.BILLING_PROVIDER = previousProvider;
    process.env.BILLING_TAX_BPS = previousTax;
  }
});

test('live Payment Links can run while Razorpay AutoPay is awaiting approval', (t) => {
  t.mock.property(process, 'env', {
    ...process.env,
    APP_URL: 'https://billing.example.test',
    BILLING_MODE: 'production',
    BILLING_PROVIDER: 'razorpay',
    BILLING_LIVE_CONFIRMED: 'true',
    RAZORPAY_EMANDATE_CONFIRMED: 'false',
    RAZORPAY_KEY_ID: ' rzp_live_fixture ',
    RAZORPAY_KEY_SECRET: ' fixture-only ',
    RAZORPAY_WEBHOOK_SECRET: ' fixture-webhook ',
  });
  assert.equal(billingConfig().paymentLinksEnabled, true);
  assert.equal(billingConfig().enabled, false);
  assert.equal(billingConfig().clientId, 'rzp_live_fixture');
  delete process.env.RAZORPAY_WEBHOOK_SECRET;
  assert.equal(billingConfig().paymentLinksEnabled, false);
});

test('Razorpay bills an immediate trial once and unlocks purchased workspaces after settlement', async (t) => {
  const signingSecret = 'razorpay-test-webhook-secret';
  const options = { BILLING_PROVIDER: 'razorpay', RAZORPAY_KEY_ID: 'rzp_test_fixture',
    RAZORPAY_KEY_SECRET: 'razorpay-api-test-fixture', RAZORPAY_WEBHOOK_SECRET: signingSecret };
  Object.assign(process.env, options);
  process.env.BILLING_TAX_BPS = '1800';
  t.after(() => {
    for (const key of Object.keys(options)) delete process.env[key];
    process.env.BILLING_PROVIDER = 'cashfree';
    process.env.BILLING_TAX_BPS = '0';
  });
  const total = 117764;

  let invoice;
  let rejectRegistration = true;
  let tokenStatus = 'initiated';
  let registrationRequests = 0;
  let renewalRequests = 0;
  let renewalState;
  let order;
  const answer = (body, status = 200) => Response.json(body, { status });
  t.mock.method(globalThis, 'fetch', (input, settings) => {
    const url = new URL(input);
    if (url.hostname !== 'api.razorpay.com') return networkFetch(input, settings);
    assert.equal(settings.headers.Authorization, 'Basic ' + Buffer.from(options.RAZORPAY_KEY_ID + ':' + options.RAZORPAY_KEY_SECRET).toString('base64'));
    const body = settings.body ? JSON.parse(settings.body) : null;
    if (url.pathname === '/v1/subscription_registration/auth_links') {
      registrationRequests += 1;
      assert.equal(body.amount, 0);
      assert.equal(body.currency, 'INR');
      assert.equal(body.subscription_registration.method, 'emandate');
      assert.equal(body.subscription_registration.auth_type, 'debitcard');
      assert.equal(body.subscription_registration.max_amount, total);
      assert.equal(body.subscription_registration.first_payment_amount, undefined);
      assert.equal(body.subscription_registration.bank_account, undefined);
      assert.equal(body.sms_notify, false);
      assert.equal(body.email_notify, false);
      assert.equal(body.customer.contact, '9876543210');
      if (rejectRegistration) return answer({ error: { description: 'Internal provider error details' } }, 401);
      invoice = { id: 'inv_Fixture', customer_id: 'cust_Fixture', order_id: 'order_Registration', amount: 0,
        currency: 'INR', receipt: body.receipt, status: 'issued', short_url: 'https://rzp.io/i/Fixture' };
      throw new Error('Simulated timeout after Razorpay created the AutoPay checkout');
    }
    if (url.pathname === '/v1/invoices') {
      assert.equal(url.searchParams.get('type'), 'link');
      assert.equal(url.searchParams.get('receipt'), invoice.receipt);
      return answer({ items: [invoice] });
    }
    if (url.pathname === '/v1/invoices/inv_Fixture') return answer(invoice);
    if (url.pathname === '/v1/payments/pay_Registration') {
      return answer({ id: 'pay_Registration', order_id: 'order_Registration', status: 'captured', amount: 0,
        currency: 'INR', method: 'emandate', token_id: 'token_Fixture' });
    }
    if (url.pathname === '/v1/customers/cust_Fixture/tokens') {
      return answer({ items: [{ id: 'token_Fixture', method: 'emandate', recurring: true, max_amount: total,
        recurring_details: { status: tokenStatus }, expired_at: Math.floor(Date.now() / 1000) + 365 * 86400,
        bank_details: { account_number: 'test-only-value-never-saved' } }] });
    }
    if (url.pathname === '/v1/customers/cust_Fixture') {
      return answer({ id: 'cust_Fixture', email: 'billing@example.test', contact: '+919876543210' });
    }
    if (url.pathname === '/v1/orders') {
      if (settings.method === 'GET') return answer({ items: order ? [order] : [] });
      assert.equal(body.amount, total);
      order = { id: 'order_Renewal', amount: body.amount, currency: body.currency, receipt: body.receipt };
      return answer(order);
    }
    if (url.pathname === '/v1/orders/order_Renewal') return answer(order);
    if (url.pathname === '/v1/orders/order_Renewal/payments') {
      const items = renewalState ? [{ id: 'pay_Renewal', order_id: order.id, amount: order.amount, currency: 'INR',
        method: 'emandate', status: renewalState, token_id: 'token_Fixture', customer_id: 'cust_Fixture' }] : [];
      return answer({ items });
    }
    if (url.pathname === '/v1/payments/create/recurring') {
      renewalRequests += 1;
      assert.equal(body.token, 'token_Fixture');
      assert.equal(body.order_id, order.id);
      // The gateway may have accepted a request even if its response is lost.
      throw new Error('Simulated transport timeout after dispatch');
    }
    throw new Error('Unexpected Razorpay API in test: ' + url.pathname);
  });

  const { browser, selection, identity, business } = await startAccount('starter');
  const [first, second] = await Promise.all([
    browser.request('/billing/onboarding', 200, 'POST', { business }),
    browser.request('/billing/onboarding', 200, 'POST', { business }),
  ]);
  const primary = first.company.id;
  assert.equal(primary, second.company.id);
  const trial = (await browser.request('/billing', 200)).subscription;
  assert.equal(trial.status, 'trialing');
  assert.equal(trial.plan, selection.plan);
  assert.equal(trial.authorized, false);
  assert.equal(trial.nextBillAt, undefined);
  assert.equal(+new Date(trial.trialEnd) - +new Date(trial.trialStart), trialDuration);
  assert.equal(await BillingMandate.countDocuments({ user: identity.user.id }), 0);
  await browser.request('/analytics', 200);
  await browser.request('/alerts', 403);
  await browser.request('/workspaces', 409, 'POST', { name: 'Secondary' });
  assert.equal(await queueCharge(trial.id, new Date(trial.trialEnd)), undefined);

  const quote = await browser.request('/billing/quote?plan=starter&billing=monthly&seats=1&workspaces=2', 200);
  assert.equal(quote.terms.baseCents, 99800);
  assert.equal(quote.terms.taxCents, 17964);
  assert.equal(quote.terms.amountCents, total);
  await browser.request('/billing/quote?plan=starter&billing=monthly&seats=2&workspaces=2', 400);
  assert.equal((await browser.request('/billing/quote?plan=team&billing=yearly&seats=10&workspaces=1000', 200)).checkoutAvailable, false);
  const checkoutBody = { selection: { ...selection, seats: 1, workspaces: 2 }, amountCents: total, phone: '9876543210' };
  await browser.request('/billing/checkout', 409, 'POST', { ...checkoutBody, amountCents: 99800 });
  await browser.request('/billing/checkout', 400, 'POST', { ...checkoutBody, authType: 'upi' });
  const checkoutDenied = await browser.request('/billing/checkout', 503, 'POST', { ...checkoutBody, authType: 'debitcard' });
  assert.equal(checkoutDenied.code, 'GATEWAY_ACCESS_DENIED');
  assert.doesNotMatch(checkoutDenied.message, /Internal provider error details/);
  assert.equal((await browser.request('/billing', 200)).pending, null);
  rejectRegistration = false;
  const checkout = await browser.request('/billing/checkout', 200, 'POST', { ...checkoutBody, authType: 'debitcard' });
  assert.equal(checkout.provider, 'razorpay');
  assert.match(checkout.url, /^https:\/\/rzp\.io\//);
  assert.equal((await browser.request('/billing', 200)).pending.authType, 'debitcard');
  await browser.request('/billing/checkout', 409, 'POST', { ...checkoutBody, authType: 'netbanking' });
  assert.equal((await browser.request('/billing/checkout/resume', 200, 'POST')).url, checkout.url);
  assert.equal((await browser.request('/billing/checkout', 200, 'POST', checkoutBody)).url, checkout.url);
  assert.equal(registrationRequests, 2);

  const edgeOrigin = 'https://burnrate-staging.supabase.co';
  const relayConfig = {
    SUPABASE_URL: edgeOrigin, BURNRATE_WEBHOOK_ORIGIN: edgeOrigin, BURNRATE_WEBHOOK_RECEIVER: 'burnrate-web-api',
    BURNRATE_WEBHOOK_PROVIDER: 'razorpay', RAZORPAY_WEBHOOK_SECRET: signingSecret,
  };
  const edgeReceiver = '/functions/v1/burnrate-web-api';
  const relay = billingWebhookRelay((key) => relayConfig[key], (destination, options) => {
    assert.equal(destination.href, edgeOrigin + edgeReceiver + '/api/billing/razorpay/webhook');
    return networkFetch(origin + destination.pathname.slice(edgeReceiver.length), options);
  });

  async function sendEvent(event, id, valid = true) {
    const raw = JSON.stringify(event);
    const signature = createHmac('sha256', signingSecret).update(raw).digest('hex');
    const response = await relay(new Request(edgeOrigin + '/functions/v1/billing-webhook/razorpay', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature, 'x-razorpay-event-id': id },
      body: valid ? raw : raw + ' ',
    }));
    assert.equal(response.status, valid ? 204 : 401, await response.text());
  }

  const invoiceEvent = { event: 'invoice.paid', payload: { invoice: { entity: { id: invoice.id } } } };
  invoice.status = 'paid';
  invoice.payment_id = 'pay_Registration';
  await sendEvent(invoiceEvent, 'evt_paid');
  assert.equal((await browser.request('/billing', 200)).subscription.authorized, false);
  const waiting = await BillingMandate.findOne({ user: identity.user.id, status: 'pending' }).lean();
  assert.ok(waiting.bankApprovalUntil);
  await BillingMandate.updateOne({ _id: waiting._id }, { checkoutExpires: new Date(Date.now() - 60_000) });
  await runBillingCycle(new Date(Date.now() + 2 * 60_000));
  assert.equal((await BillingMandate.findById(waiting._id)).status, 'pending');
  const confirmed = { event: 'token.confirmed', payload: { token: { entity: { id: 'token_Fixture' } } } };
  tokenStatus = 'confirmed';
  await sendEvent(confirmed, 'evt_confirmed', false);
  assert.equal((await browser.request('/billing', 200)).subscription.authorized, false);
  await sendEvent(confirmed, 'evt_confirmed');
  await sendEvent(confirmed, 'evt_confirmed');
  assert.equal(await BillingEvent.countDocuments({ key: 'razorpay:evt_confirmed' }), 1);
  assert.equal((await browser.request('/billing', 200)).subscription.paymentMethod.method, 'enach');
  const subscription = await BillingSubscription.findOne({ user: identity.user.id }).lean();
  assert.equal(subscription.provider, 'razorpay');
  assert.equal(+subscription.trialEnd - +subscription.trialStart, trialDuration);
  assert.equal(await Company.countDocuments({ owner: identity.user.id }), 1);
  assert.equal(subscription.trialEnd.toISOString(), trial.trialEnd);
  assert.equal(+subscription.nextBillAt, +subscription.trialEnd);
  assert.equal(subscription.terms.workspaces, 2);
  assert.equal((await browser.request('/billing', 200)).subscription.workspaceLimit, 1);
  await browser.request('/workspaces', 409, 'POST', { name: 'Secondary' });
  const expiry = new Date(Date.now() - 1_000);
  await BillingSubscription.updateOne({ _id: subscription._id }, { trialEnd: expiry, nextBillAt: expiry });
  await browser.request('/analytics', 402);
  await browser.request('/transactions', 402);
  assert.equal((await browser.request('/auth/me', 200)).company.cashCents, undefined);
  assert.equal((await browser.request('/billing', 200)).subscription.access, false);

  await runBillingCycle(expiry);
  assert.equal(renewalRequests, 1);
  const secondCheck = new Date(+expiry + 2 * 60_000);
  renewalState = 'authorized';
  await runBillingCycle(secondCheck);
  assert.equal(renewalRequests, 1);
  const pendingPayment = await BillingPayment.findOne({ subscription: subscription._id });
  assert.equal(pendingPayment.status, 'pending');
  assert.equal(pendingPayment.settledAt, undefined);
  await browser.request('/analytics', 402);
  assert.equal(await BillingNotification.countDocuments({ subscription: subscription._id, type: 'payment-failed' }), 0);
  renewalState = 'captured';
  const orderEvent = { event: 'order.paid', payload: { order: { entity: { id: order.id } } } };
  await processRazorpayWebhook(orderEvent, 'evt_renewal', Buffer.from(JSON.stringify(orderEvent)), secondCheck);
  await processRazorpayWebhook(orderEvent, 'evt_renewal', Buffer.from(JSON.stringify(orderEvent)), secondCheck);
  assert.equal((await BillingSubscription.findById(subscription._id)).status, 'active');
  assert.equal((await BillingPayment.findOne({ subscription: subscription._id })).status, 'paid');
  assert.equal(renewalRequests, 1);
  await browser.request('/analytics', 200);
  assert.equal((await browser.request('/billing', 200)).subscription.workspaceLimit, 2);
  const extra = await browser.request('/workspaces', 201, 'POST', { name: 'Secondary' });
  await browser.request('/workspaces', 409, 'POST', { name: 'Over the limit' });
  assert.deepEqual((await browser.request('/workspaces', 200)).items.map(({ id }) => id), [primary, extra.id]);

  browser.workspace = extra.id;
  assert.equal((await browser.request('/auth/me', 200)).company.id, extra.id);
  await browser.request('/transactions', 201, 'POST', { description: 'Only in secondary', category: 'Software',
    type: 'expense', date: new Date().toISOString().slice(0, 10), amount: '10' });
  assert.equal((await browser.request('/transactions', 200)).records.length, 1);
  browser.workspace = primary;
  assert.equal((await browser.request('/transactions', 200)).records.length, 0);

  const unrelated = await startAccount('starter');
  const denied = await unrelated.browser.request('/analytics', 403);
  assert.equal(denied.code, 'ONBOARDING_REQUIRED');
  unrelated.browser.workspace = extra.id;
  assert.equal((await unrelated.browser.request('/analytics', 403)).code, 'WORKSPACE_UNAVAILABLE');
});

test('paid Team workspace slots are enforced and each workspace keeps its own settings and connections', async (t) => {
  const { browser, business } = await startAccount('team', 'yearly');
  const { company: primary } = await browser.request('/billing/onboarding', 200, 'POST', { business });
  const trial = await browser.request('/workspaces', 200);
  assert.deepEqual([trial.limit, trial.purchasedLimit, trial.canCreate], [1, 0, false]);

  const terms = currentTerms({ plan: 'team', cycle: 'yearly', seats: 3, workspaces: 3 });
  await BillingSubscription.updateOne({ company: primary.id }, { $set: {
    terms, accessTerms: terms, status: 'active', paidThrough: new Date(Date.now() + 86_400_000),
  } });
  const paid = await browser.request('/workspaces', 200);
  assert.deepEqual([paid.limit, paid.purchasedLimit, paid.canCreate], [3, 3, true]);
  await browser.request('/workspaces', 400, 'POST', { name: 'Invalid', currency: 'ZZZ' });
  await browser.request('/workspaces', 400, 'POST', { name: 'Invalid', timeZone: 'Invalid/Zone' });
  const [retail, services] = await Promise.all([
    browser.request('/workspaces', 201, 'POST', { name: 'Retail', currency: 'EUR', timeZone: 'UTC' }),
    browser.request('/workspaces', 201, 'POST', { name: 'Services' }),
  ]);
  const full = await browser.request('/workspaces', 200);
  assert.equal(full.canCreate, false);
  assert.deepEqual(new Set(full.items.map(({ id }) => id)), new Set([primary.id, retail.id, services.id]));
  assert.deepEqual(full.items.find(({ id }) => id === retail.id), {
    id: retail.id, name: 'Retail', currency: 'EUR', timeZone: 'UTC', primary: false,
  });
  await browser.request('/workspaces', 409, 'POST', { name: 'Fourth workspace' });

  await Integration.create({ company: retail.id, kind: 'ai', key: 'openai' });
  browser.workspace = retail.id;
  assert.equal((await browser.request('/auth/me', 200)).company.currency, 'EUR');
  assert.deepEqual((await browser.request('/integrations', 200)).ai, ['openai']);
  const google = { APP_URL: origin, GOOGLE_WORKSPACE_CLIENT_ID: 'local-google-client',
    GOOGLE_WORKSPACE_CLIENT_SECRET: 'local-google-secret', INTEGRATION_ENCRYPTION_KEY: 'a'.repeat(64) };
  const previous = Object.fromEntries(Object.keys(google).map((key) => [key, process.env[key]]));
  Object.assign(process.env, google);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const authorization = await browser.request('/integrations/google/drive/start', 200, 'POST');
  const state = new URL(authorization.url).searchParams.get('state');
  const response = await networkFetch(`${origin}/api/integrations/google/callback?${new URLSearchParams({ state, error: 'access_denied' })}`, {
    headers: { Cookie: browser.cookie }, redirect: 'manual',
  });
  assert.equal(response.headers.get('location'), `/?workspace=${retail.id}#integration=google-cancelled`);
  t.mock.method(globalThis, 'fetch', (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') {
      return Response.json({ access_token: 'local-google-access', scope: 'https://www.googleapis.com/auth/drive.metadata.readonly',
        refresh_token: 'local-google-refresh' });
    }
    if (url.hostname === 'openidconnect.googleapis.com') {
      return Response.json({ sub: 'retail-google-subject', email: 'retail@example.test', email_verified: true });
    }
    if (url.hostname === 'www.googleapis.com') return Response.json({ files: [{ name: 'Retail accounts' }] });
    return networkFetch(input, options);
  });
  const connect = await browser.request('/integrations/google/drive/start', 200, 'POST');
  const connected = await networkFetch(`${origin}/api/integrations/google/callback?${new URLSearchParams({
    state: new URL(connect.url).searchParams.get('state'), code: 'local-google-code',
  })}`, { headers: { Cookie: browser.cookie }, redirect: 'manual' });
  assert.equal(connected.headers.get('location'), `/?workspace=${retail.id}#integration=google-connected`);
  assert.equal((await browser.request('/integrations', 200)).google.email, 'retail@example.test');
  assert.equal((await browser.request('/integrations/google/drive/preview', 200, 'POST')).rows[0].label, 'Retail accounts');
  browser.workspace = services.id;
  assert.deepEqual((await browser.request('/integrations', 200)).ai, []);
  assert.equal((await browser.request('/integrations', 200)).google.email, null);
  browser.workspace = primary.id;
  assert.deepEqual((await browser.request('/integrations', 200)).ai, []);
  assert.equal((await browser.request('/integrations', 200)).google.email, null);

  const reduced = currentTerms({ ...terms, workspaces: 1 });
  await BillingSubscription.updateOne({ company: primary.id }, { $set: { terms: reduced, accessTerms: reduced } });
  const directory = await browser.request('/workspaces', 200);
  assert.deepEqual(directory.items.map(({ id }) => id), [primary.id]);
  assert.deepEqual(new Set(directory.pausedItems.map(({ id }) => id)), new Set([retail.id, services.id]));
  assert.equal(directory.canCreate, false);
});

test('hosted Razorpay upgrades take effect once a full payment is verified', async (t) => {
  const secret = 'upgrade-test-api-secret';
  const webhookSecret = 'upgrade-test-webhook-secret';
  const settings = { BILLING_PROVIDER: 'razorpay', BILLING_TAX_BPS: '1800', RAZORPAY_KEY_ID: 'rzp_test_upgrade',
    RAZORPAY_KEY_SECRET: secret, RAZORPAY_WEBHOOK_SECRET: webhookSecret };
  Object.assign(process.env, settings);
  t.after(() => {
    for (const key of Object.keys(settings)) delete process.env[key];
    process.env.BILLING_PROVIDER = 'cashfree';
    process.env.BILLING_TAX_BPS = '0';
  });

  const links = new Map();
  let creations = 0;
  let referenceLookups = 0;
  let rejectLink = true;
  let loseCreateResponse = false;
  t.mock.method(globalThis, 'fetch', (input, options) => {
    const url = new URL(input);
    if (url.hostname !== 'api.razorpay.com') return networkFetch(input, options);
    if (url.pathname === '/v1/payment_links' && options.method === 'POST') {
      const body = JSON.parse(options.body);
      assert.equal(body.callback_url, origin + '/api/billing/razorpay/upgrade/return');
      assert.equal(body.callback_method, 'get');
      assert.equal(body.accept_partial, false);
      if (rejectLink) return Response.json({ error: { description: 'Request rejected' } }, { status: 400 });
      const id = 'plink_Upgrade' + ++creations;
      const link = { id, status: 'created', short_url: 'https://rzp.io/rzp/' + id, ...body };
      links.set(id, link);
      if (loseCreateResponse) throw new Error('Simulated timeout after Razorpay created the payment link');
      return Response.json(link);
    }
    if (url.pathname === '/v1/payment_links') {
      referenceLookups += 1;
      return Response.json({ payment_links: [...links.values()].filter((link) => link.reference_id === url.searchParams.get('reference_id')) });
    }
    const [, id, cancel] = /^\/v1\/payment_links\/([^/]+)(\/cancel)?$/.exec(url.pathname) ?? [];
    const link = links.get(id);
    if (!link) throw new Error('Unexpected Razorpay upgrade request: ' + url.pathname);
    if (cancel) link.status = 'cancelled';
    return Response.json(link);
  });

  const { browser, business, identity } = await startAccount('starter');
  await browser.request('/billing/onboarding', 200, 'POST', { business });
  const original = (await browser.request('/billing', 200)).subscription;
  const quote = { plan: 'growth', amountCents: 117882 };
  await browser.request('/billing/upgrade', 409, 'POST', { ...quote, amountCents: 1 });
  assert.equal((await browser.request('/billing/upgrade', 502, 'POST', quote)).code, 'GATEWAY_REJECTED');
  assert.equal((await browser.request('/billing', 200)).upgrade, null);
  rejectLink = false;
  const abandoned = await browser.request('/billing/upgrade', 200, 'POST', quote);
  assert.equal(referenceLookups, 0);
  await browser.request('/billing/upgrade', 204, 'DELETE');
  assert.equal(links.get('plink_Upgrade1').status, 'cancelled');

  const checkout = await browser.request('/billing/upgrade', 200, 'POST', quote);
  assert.notEqual(checkout.id, abandoned.id);
  assert.equal(checkout.url, 'https://rzp.io/rzp/plink_Upgrade2');
  assert.equal((await browser.request('/billing/upgrade', 200, 'POST', quote)).url, checkout.url);
  assert.equal(creations, 2);
  assert.equal((await browser.request('/billing', 200)).subscription.accessPlan, 'starter');
  await browser.request('/reports/history', 403);

  function callback(link, signatureOverride) {
    const payment = 'pay_' + link.id.slice(6);
    const status = 'paid';
    const signature = createHmac('sha256', secret)
      .update([link.id, link.reference_id, status, payment].join('|')).digest('hex');
    const query = new URLSearchParams({ razorpay_payment_link_id: link.id, razorpay_payment_link_reference_id: link.reference_id,
      razorpay_payment_link_status: status, razorpay_payment_id: payment, razorpay_signature: signatureOverride ?? signature });
    return networkFetch(origin + '/api/billing/razorpay/upgrade/return?' + query, { redirect: 'manual' });
  }

  function captured(link, amount = link.amount) {
    Object.assign(link, { status: 'paid', amount_paid: amount, payments: [{
      status: 'captured', amount, method: 'upi', payment_id: 'pay_' + link.id.slice(6),
    }] });
  }

  const growth = links.get('plink_Upgrade2');
  assert.equal((await callback(growth, '0'.repeat(64))).headers.get('location'), '/#billing=upgrade-unverified');
  captured(growth, growth.amount - 1);
  assert.equal((await callback(growth)).headers.get('location'), '/#billing=upgrade-return.' + checkout.id);
  assert.equal((await browser.request('/billing', 200)).subscription.accessPlan, 'starter');
  captured(growth);
  assert.equal((await callback(growth)).headers.get('location'), '/#profile=billing/payments');
  assert.equal((await callback(growth)).headers.get('location'), '/#profile=billing/payments');
  const grown = await browser.request('/billing', 200);
  assert.equal(grown.subscription.id, original.id);
  assert.equal(grown.subscription.accessPlan, 'growth');
  assert.equal(grown.subscription.currentTerms.amountCents, quote.amountCents);
  assert.equal(grown.subscription.status, 'active');
  assert.ok(+new Date(grown.subscription.paidThrough) > +new Date(original.trialEnd));
  assert.equal(grown.payments.length, 1);
  await browser.request('/reports/history', 200);
  await browser.request('/transactions/activity', 403);

  const workspace = (await browser.request('/auth/me', 200)).company;
  const oldMandate = await BillingMandate.create({ company: workspace.id, user: identity.user.id, subscription: original.id,
    terms: grown.subscription.currentTerms, methods: ['enach'], status: 'authorized', mode: 'sandbox', provider: 'razorpay', requestId: randomUUID() });
  const renewalDue = new Date();
  await BillingSubscription.updateOne({ _id: original.id }, { $set: { mandate: oldMandate._id, nextBillAt: renewalDue } });
  const team = await browser.request('/billing/upgrade', 200, 'POST', { plan: 'team', amountCents: 176882 });
  assert.equal(await queueCharge(original.id, renewalDue), undefined);
  const teamLink = links.get('plink_Upgrade3');
  captured(teamLink);
  const raw = JSON.stringify({ event: 'payment_link.paid', payload: { payment_link: { entity: teamLink } } });
  const signature = createHmac('sha256', webhookSecret).update(raw).digest('hex');
  const webhook = await networkFetch(origin + '/api/billing/razorpay/webhook', { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature }, body: raw });
  assert.equal(webhook.status, 204, await webhook.text());
  assert.equal((await browser.request(`/billing/upgrade/${team.id}/reconcile`, 200, 'POST')).status, 'paid');
  const upgraded = await browser.request('/billing', 200);
  assert.equal(upgraded.subscription.currentTerms.plan, 'team');
  assert.equal(upgraded.subscription.authorized, false);
  assert.equal((await BillingMandate.findById(oldMandate._id)).revokeRequested, true);
  assert.equal(upgraded.payments.length, 2);
  await browser.request('/transactions/activity', 200);
  await browser.request('/billing/upgrade', 400, 'POST', quote);

  const oneTimeBody = { amountCents: upgraded.subscription.amountCents };
  assert.equal(upgraded.canPayOnce, false);
  await browser.request('/billing/one-time-payment', 409, 'POST', oneTimeBody);
  await BillingSubscription.updateOne({ _id: original.id }, { $set: { trialEnd: new Date(0), paidThrough: new Date(0) } });
  await browser.request('/analytics', 402);
  assert.equal((await browser.request('/billing', 200)).canPayOnce, true);
  await browser.request('/billing/one-time-payment', 409, 'POST', { amountCents: 100 });
  loseCreateResponse = true;
  const oneTime = await browser.request('/billing/one-time-payment', 200, 'POST', oneTimeBody);
  loseCreateResponse = false;
  const oneTimeLink = links.get('plink_Upgrade4');
  assert.equal(oneTimeLink.amount, oneTimeBody.amountCents);
  assert.match(oneTimeLink.description, /subscription payment$/);
  assert.equal((await browser.request('/billing/one-time-payment', 200, 'POST', oneTimeBody)).url, oneTime.url);
  assert.equal((await browser.request('/billing', 200)).upgrade.oneTime, true);
  assert.equal(creations, 4);
  await browser.request('/analytics', 402);
  captured(oneTimeLink);
  assert.equal((await callback(oneTimeLink)).headers.get('location'), '/#profile=billing/payments');
  const restored = await browser.request('/billing', 200);
  assert.equal(restored.subscription.currentTerms.plan, 'team');
  assert.equal(restored.subscription.authorized, false);
  assert.equal(restored.payments.length, 3);
  await browser.request('/analytics', 200);

  const pendingMandate = await BillingMandate.create({ company: workspace.id, user: identity.user.id, subscription: original.id,
    terms: restored.subscription.currentTerms, methods: ['enach'], status: 'pending', mode: 'sandbox', provider: 'razorpay', requestId: randomUUID() });
  await BillingSubscription.updateOne({ _id: original.id }, { $set: { pendingMandate: pendingMandate._id } });
  const packageSelection = { plan: 'growth', cycle: 'yearly', seats: 2, workspaces: 3 };
  const packagePayment = { selection: packageSelection, amountCents: 6_788_304 };
  await browser.request('/billing/plan-payment', 400, 'POST', { ...packagePayment, selection: { ...packageSelection, seats: 4 } });
  await browser.request('/billing/plan-payment', 409, 'POST', { ...packagePayment, amountCents: 1 });
  const packageCheckout = await browser.request('/billing/plan-payment', 200, 'POST', packagePayment);
  const packageLink = links.get('plink_Upgrade5');
  assert.equal(packageLink.amount, packagePayment.amountCents);
  assert.equal((await BillingMandate.findById(pendingMandate._id)).status, 'superseded');
  assert.equal((await browser.request('/billing', 200)).subscription.currentTerms.plan, 'team');
  assert.equal((await browser.request(`/billing/upgrade/${packageCheckout.id}/resume`, 200, 'POST')).url, packageCheckout.url);
  assert.equal(creations, 5);
  captured(packageLink);
  assert.equal((await callback(packageLink)).headers.get('location'), '/#profile=billing/payments');
  const changed = await browser.request('/billing', 200);
  assert.deepEqual(changed.subscription.currentTerms, { ...packageSelection, baseCents: 5_752_800, taxCents: 1_035_504, amountCents: packagePayment.amountCents });
  assert.equal(changed.subscription.authorized, false);
  assert.equal(changed.subscription.nextBillAt, undefined);
  assert.equal(changed.subscription.workspaceLimit, 3);
  await browser.request('/transactions/activity', 403);

  const addResources = Razorpay.prototype.addResources;
  let standardOrder;
  let standardCreates = 0;
  let standardStatus = 'authorized';
  const standardPayment = () => ({ id: 'pay_StandardFixture', order_id: standardOrder.id, currency: 'INR',
    amount: standardOrder.amount, status: standardStatus, amount_refunded: 0 });
  t.mock.method(Razorpay.prototype, 'addResources', function () {
    addResources.call(this);
    assert.equal(this.key_id, settings.RAZORPAY_KEY_ID);
    this.orders.create = async (fields) => {
      assert.match(fields.receipt, /^brs-[a-f0-9]{24}$/);
      assert.equal(fields.amount, 58882);
      assert.equal(fields.currency, 'INR');
      assert.equal(fields.subscription_id, undefined);
      standardCreates += 1;
      standardOrder = { ...fields, id: 'order_StandardFixture', status: 'created' };
      return standardOrder;
    };
    this.orders.fetch = async (id) => {
      assert.equal(id, standardOrder.id);
      return standardOrder;
    };
    this.orders.fetchPayments = async () => ({ items: [standardPayment()] });
    this.payments.fetch = async (id) => {
      assert.equal(id, 'pay_StandardFixture');
      return standardPayment();
    };
  });
  const standardInput = { selection: { plan: 'starter', cycle: 'monthly', seats: 1, workspaces: 1 }, amount: 58882, currency: 'INR' };
  await new Browser().request('/billing/create-order', 401, 'POST', standardInput);
  await browser.request('/billing/create-order', 400, 'POST', { ...standardInput, amount: 99 });
  await browser.request('/billing/create-order', 409, 'POST', { ...standardInput, amount: 100 });
  const standard = await browser.request('/billing/create-order', 200, 'POST', standardInput);
  assert.equal(standard.order_id, 'order_StandardFixture');
  assert.equal(standard.amount, 58882);
  assert.equal(standard.currency, 'INR');
  assert.equal(standard.key_id, settings.RAZORPAY_KEY_ID);
  assert.ok(!JSON.stringify(standard).includes(secret));
  assert.equal((await browser.request('/billing/create-order', 200, 'POST', standardInput)).order_id, standard.order_id);
  assert.equal((await browser.request(`/billing/upgrade/${standard.id}/resume`, 200, 'POST')).order_id, standard.order_id);
  const standardReview = (await browser.request('/billing', 200)).upgrade;
  assert.equal(standardReview.standardCheckout, true);
  assert.equal(standardReview.priceLocked, true);
  assert.equal(standardCreates, 1);

  const signedPayment = { razorpay_order_id: standard.order_id, razorpay_payment_id: 'pay_StandardFixture' };
  const orderSignature = createHmac('sha256', secret).update(`${standard.order_id}|pay_StandardFixture`).digest('hex');
  await browser.request('/billing/verify-payment', 400, 'POST', signedPayment);
  await browser.request('/billing/verify-payment', 400, 'POST', { ...signedPayment, razorpay_signature: '0'.repeat(64) });
  const validPayment = { ...signedPayment, razorpay_signature: orderSignature };
  assert.equal((await browser.request('/billing/verify-payment', 202, 'POST', validPayment)).status, 'pending');
  assert.equal((await browser.request('/billing', 200)).subscription.accessPlan, 'growth');
  standardOrder.status = 'attempted';
  standardOrder.attempts = 1;
  standardOrder.amount_paid = 0;
  const savedOrderInput = {
    selection: standardInput.selection, amountCents: standardInput.amount, checkoutId: standard.id,
  };
  const attempt = await browser.request('/billing/plan-payment', 409, 'POST', savedOrderInput);
  assert.equal(attempt.code, 'PAYMENT_IN_PROGRESS');
  assert.equal(creations, 5);
  standardStatus = 'captured';
  standardOrder.status = 'paid';
  assert.deepEqual(await browser.request('/billing/plan-payment', 200, 'POST', savedOrderInput), { id: standard.id, status: 'paid' });
  assert.equal((await browser.request('/billing/verify-payment', 200, 'POST', validPayment)).status, 'paid');
  const standardPaid = await browser.request('/billing', 200);
  assert.equal(standardPaid.subscription.accessPlan, 'starter');
  assert.equal(standardPaid.payments.length, 5);
});

test('Razorpay promo quotes price and settle percentage and fixed discounts on the server', async (t) => {
  const secret = 'promo-api-test-secret';
  const settings = {
    BILLING_PROVIDER: 'razorpay', BILLING_TAX_BPS: '1800', RAZORPAY_KEY_ID: 'rzp_test_promo', RAZORPAY_KEY_SECRET: secret,
    BILLING_PROMO_CODES: JSON.stringify({
      WELCOME10: { percent: 10 }, OTHER10: { percent: 10 }, SAVE250: { amountPaise: 25000 },
      SAVE499: { amountPaise: 49900 }, BROKEN: { percent: 5, amountPaise: 2000 },
    }),
  };
  const originalSettings = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  Object.assign(process.env, settings);
  t.after(() => {
    for (const [key, value] of Object.entries(originalSettings)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const orders = new Map();
  const capturedPayment = (order) => ({ id: order.id.replace('order_', 'pay_'), order_id: order.id,
    amount: order.capturedAmount ?? order.amount, currency: 'INR', status: 'captured', amount_refunded: 0 });
  const addResources = Razorpay.prototype.addResources;
  t.mock.method(Razorpay.prototype, 'addResources', function () {
    addResources.call(this);
    this.orders.create = async (fields) => {
      const order = { ...fields, id: `order_Promo${orders.size + 1}`, status: 'created' };
      orders.set(order.id, order);
      return order;
    };
    this.orders.fetch = async (id) => orders.get(id);
    this.orders.fetchPayments = async (id) => ({ items: [capturedPayment(orders.get(id))] });
    this.payments.fetch = async (id) => capturedPayment(orders.get(id.replace('pay_', 'order_')));
  });

  const { browser, business } = await startAccount('starter');
  const selection = { plan: 'starter', cycle: 'monthly', seats: 1, workspaces: 1 };
  const quote = (code, expected = 200) => browser.request('/billing/promo', expected, 'POST', { code, selection });
  await new Browser().request('/billing/promo', 401, 'POST', { code: 'WELCOME10', selection });
  await quote('WELCOME10', 404);
  await browser.request('/billing/onboarding', 200, 'POST', { business });

  assert.equal((await quote('UNKNOWN', 400)).code, 'INVALID_PROMO_CODE');
  assert.equal((await quote('BROKEN', 400)).code, 'INVALID_PROMO_CODE');
  assert.equal((await quote('SAVE499', 400)).code, 'PROMO_AMOUNT_TOO_HIGH');
  await browser.request('/billing/promo', 400, 'POST', { code: 'WELCOME10', selection: { ...selection, seats: 2 } });

  const percentage = await quote(' welcome10 ');
  assert.deepEqual(percentage.promo, { code: 'WELCOME10', percent: 10, discountCents: 4990 });
  assert.deepEqual(percentage.terms, { ...selection, baseCents: 44910, taxCents: 8084, amountCents: 52994 });
  const fixed = await quote('SAVE250');
  assert.deepEqual(fixed.promo, { code: 'SAVE250', amountPaise: 25000, discountCents: 25000 });
  assert.deepEqual(fixed.terms, { ...selection, baseCents: 24900, taxCents: 4482, amountCents: 29382 });

  const create = (amount, promoCode, expected = 200) => browser.request('/billing/create-order', expected, 'POST',
    { selection, currency: 'INR', amount, promoCode });
  await create(52994, undefined, 409);
  await create(52994, 'UNKNOWN', 400);
  await create(52994, 'SAVE499', 400);
  await create(52993, 'WELCOME10', 409);
  assert.equal(orders.size, 0);

  const percentOrder = await create(52994, 'WELCOME10');
  await create(52994, 'OTHER10', 409);
  assert.equal((await create(52994, 'welcome10')).order_id, percentOrder.order_id);
  process.env.BILLING_PROMO_CODES = '{"SAVE250":{"amountPaise":25000}}';
  await quote('WELCOME10', 400);

  async function settle(checkout, promo, amount) {
    const order = orders.get(checkout.order_id);
    assert.equal(order.amount, amount);
    const resumed = await browser.request(`/billing/upgrade/${checkout.id}/resume`, 200, 'POST');
    assert.equal(resumed.order_id, order.id);
    assert.equal(resumed.amount, amount);
    const open = await browser.request('/billing', 200);
    assert.deepEqual(open.upgrade.promo, promo);
    assert.equal(open.upgrade.terms.amountCents, amount);

    order.status = 'paid';
    const payment = capturedPayment(order);
    const signature = createHmac('sha256', secret).update(`${order.id}|${payment.id}`).digest('hex');
    const receipt = { razorpay_order_id: order.id, razorpay_payment_id: payment.id, razorpay_signature: signature };
    order.capturedAmount = amount - 1;
    assert.equal((await browser.request('/billing/verify-payment', 502, 'POST', receipt)).code, 'INVALID_GATEWAY_RESPONSE');
    assert.equal((await browser.request('/billing', 200)).upgrade.id, checkout.id);
    delete order.capturedAmount;
    assert.equal((await browser.request('/billing/verify-payment', 200, 'POST', receipt)).status, 'paid');
    assert.equal((await browser.request('/billing/verify-payment', 200, 'POST', receipt)).status, 'paid');
    const paid = await browser.request('/billing', 200);
    assert.equal(paid.subscription.currentTerms.amountCents, 58882);
    assert.equal(paid.payments.find((row) => row._id === checkout.id).terms.amountCents, amount);
    const event = await BillingEvent.findOne({ key: `upgrade:${checkout.id}:paid` }).lean();
    assert.deepEqual(event.details, { plan: 'starter', amountCents: amount, promoCode: promo.code, discountCents: promo.discountCents });
  }

  await settle(percentOrder, { code: 'WELCOME10', discountCents: 4990, percent: 10 }, 52994);
  await settle(await create(29382, 'SAVE250'), { code: 'SAVE250', discountCents: 25000, amountPaise: 25000 }, 29382);
  assert.equal(orders.size, 2);
});

test('hosted payment retries replace unpaid links only after validating edited orders', async (t) => {
  const settings = {
    BILLING_PROVIDER: 'razorpay', BILLING_TAX_BPS: '1800', RAZORPAY_KEY_ID: 'rzp_test_review', RAZORPAY_KEY_SECRET: 'review-test-secret',
    BILLING_PROMO_CODES: '{"SAVE250":{"amountPaise":25000}}', RAZORPAY_WEBHOOK_SECRET: 'review-test-webhook-secret',
  };
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  Object.assign(process.env, settings);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const links = new Map();
  let captureOnCancel = false;
  t.mock.method(globalThis, 'fetch', (input, options) => {
    const url = new URL(input);
    if (url.hostname !== 'api.razorpay.com') return networkFetch(input, options);
    if (url.pathname === '/v1/payment_links' && options.method === 'POST') {
      const fields = JSON.parse(options.body);
      const id = 'plink_Review' + (links.size + 1);
      const link = { ...fields, id, status: 'created', short_url: 'https://rzp.io/rzp/' + id };
      links.set(id, link);
      return Response.json(link);
    }
    const [, id, cancel] = /^\/v1\/payment_links\/([^/]+)(\/cancel)?$/.exec(url.pathname) ?? [];
    const link = links.get(id);
    assert.ok(link, 'Expected a known Razorpay payment link');
    if (cancel && captureOnCancel) {
      link.status = 'paid';
      link.amount_paid = link.amount;
      link.payments = [{ status: 'captured', payment_id: 'pay_ReviewPaid', amount: link.amount }];
      return Response.json({ error: { description: 'Link already paid' } }, { status: 400 });
    }
    if (cancel) link.status = 'cancelled';
    return Response.json(link);
  });

  const { browser, business } = await startAccount('starter');
  const { company } = await browser.request('/billing/onboarding', 200, 'POST', { business });
  await User.create({ company: company.id, name: 'Checkout teammate', email: 'checkout-teammate@example.test', role: 'finance', verified: true });
  const selection = { plan: 'growth', cycle: 'monthly', seats: 2, workspaces: 2 };
  const regularPrice = 471528;
  const discountPrice = regularPrice - 29500;
  const pay = (expected, checkoutId, amountCents = regularPrice, promoCode, packageSelection = selection) =>
    browser.request('/billing/plan-payment', expected, 'POST', { selection: packageSelection, amountCents, promoCode, checkoutId });
  const first = await pay(200);
  const summary = await browser.request(`/billing/upgrade/${first.id}`, 200);
  assert.deepEqual(summary.terms, { ...selection, baseCents: 399600, taxCents: 71928, amountCents: regularPrice });
  assert.equal(summary.status, 'open');
  await new Browser().request(`/billing/upgrade/${first.id}`, 401);
  assert.equal((await pay(200, first.id)).url, first.url);
  await pay(409, first.id, discountPrice);
  assert.equal(links.size, 1);

  const discounted = await pay(200, first.id, discountPrice, 'SAVE250');
  assert.notEqual(discounted.id, first.id);
  assert.equal(links.get('plink_Review1').status, 'cancelled');
  assert.equal(links.get('plink_Review2').amount, discountPrice);
  assert.equal((await browser.request(`/billing/upgrade/${first.id}`, 200)).status, 'cancelled');
  assert.equal((await pay(200, discounted.id, discountPrice, 'SAVE250')).url, discounted.url);

  links.get('plink_Review2').status = 'expired';
  const renewed = await pay(200, discounted.id, discountPrice, 'SAVE250');
  assert.notEqual(renewed.id, discounted.id);
  const renewedSummary = await browser.request(`/billing/upgrade/${renewed.id}`, 200);
  assert.deepEqual(renewedSummary.promo, { code: 'SAVE250', discountCents: 25000, amountPaise: 25000 });
  assert.equal(renewedSummary.terms.amountCents, discountPrice);

  const starter = { plan: 'starter', cycle: 'monthly', seats: 1, workspaces: 1 };
  const invalid = await pay(409, renewed.id, 58882, undefined, starter);
  assert.equal(invalid.code, 'TEAM_LIMIT');
  assert.equal(links.get('plink_Review3').status, 'created');
  assert.equal(links.size, 3);

  const edited = { plan: 'team', cycle: 'monthly', seats: 3, workspaces: 3 };
  const editedRegular = 1591938;
  const editedDiscount = editedRegular - 29500;
  const changed = await pay(200, renewed.id, editedDiscount, 'SAVE250', edited);
  assert.notEqual(changed.id, renewed.id);
  assert.equal(links.get('plink_Review3').status, 'cancelled');
  assert.equal(links.get('plink_Review4').amount, editedDiscount);
  const changedSummary = await browser.request(`/billing/upgrade/${changed.id}`, 200);
  assert.deepEqual(changedSummary.promo, { code: 'SAVE250', discountCents: 25000, amountPaise: 25000 });
  assert.deepEqual(changedSummary.terms, { ...edited, baseCents: 1324100, taxCents: 238338, amountCents: editedDiscount });

  captureOnCancel = true;
  const paid = await pay(200, changed.id, editedRegular, undefined, edited);
  assert.deepEqual(paid, { id: changed.id, status: 'paid' });
  assert.deepEqual(await pay(200, changed.id, editedRegular, undefined, edited), paid);
  assert.equal(links.size, 4);
  const billing = await browser.request('/billing', 200);
  assert.equal(billing.subscription.currentTerms.amountCents, editedRegular);
  assert.equal(billing.payments[0].terms.amountCents, editedDiscount);

  const unissued = await BillingUpgrade.create({ company: company.id, subscription: billing.subscription.id,
    terms: billing.subscription.currentTerms, standardCheckout: true, oneTime: true, mode: 'sandbox',
    status: 'open', expiresAt: new Date(Date.now() + 60000), creatingAt: new Date() });
  await BillingSubscription.updateOne({ _id: billing.subscription.id }, { $set: { pendingUpgrade: unissued._id } });
  const previousId = String(unissued._id);
  assert.equal((await browser.request(`/billing/upgrade/${previousId}`, 200)).priceLocked, true);
  await pay(409, previousId, regularPrice);
  assert.equal(links.size, 4);
  await BillingUpgrade.updateOne({ _id: unissued._id }, { $unset: { creatingAt: '' } });
  assert.equal((await browser.request(`/billing/upgrade/${previousId}`, 200)).priceLocked, false);
  const replacement = await pay(200, previousId, regularPrice);
  assert.notEqual(replacement.id, previousId);
  assert.equal((await browser.request(`/billing/upgrade/${previousId}`, 200)).status, 'cancelled');
  assert.equal(links.get('plink_Review5').amount, regularPrice);

  captureOnCancel = false;
  await browser.request('/billing/upgrade', 204, 'DELETE');
  let order;
  const orders = new Map();
  let legacyAttempts = [];
  const legacyPayment = () => ({ id: 'pay_AbandonedStandard', order_id: order.id, amount: order.amount,
    currency: 'INR', status: 'captured', amount_refunded: 0 });
  const addResources = Razorpay.prototype.addResources;
  t.mock.method(Razorpay.prototype, 'addResources', function () {
    addResources.call(this);
    this.orders.create = async (fields) => {
      const created = { ...fields, id: 'order_Review' + (orders.size + 1), status: 'created', attempts: 0, amount_paid: 0 };
      orders.set(created.id, created);
      order ??= created;
      return created;
    };
    this.orders.fetch = async (id) => orders.get(id);
    this.orders.fetchPayments = async (id) => ({ items: id === order.id ? legacyAttempts : [{
      id: 'pay_InlineFixture', order_id: id, currency: 'INR', amount: orders.get(id).amount, status: 'captured', amount_refunded: 0,
    }] });
    this.payments.fetch = async () => legacyPayment();
  });
  const legacy = await browser.request('/billing/create-order', 200, 'POST', { selection, amount: regularPrice, currency: 'INR' });
  await pay(409, legacy.id, discountPrice - 1, 'SAVE250');
  assert.equal(links.size, 5);

  await BillingUpgrade.updateOne({ _id: legacy.id }, { $set: { expiresAt: new Date(0) } });
  assert.equal((await browser.request(`/billing/upgrade/${legacy.id}/resume`, 409, 'POST')).code, 'SAVED_ORDER_EXPIRED');
  await BillingUpgrade.updateOne({ _id: legacy.id }, { $set: { expiresAt: new Date(Date.now() + 60_000) } });
  Object.assign(order, { status: 'attempted', attempts: 2 });
  legacyAttempts = [{ ...legacyPayment(), status: 'failed', currency: '' }];
  assert.equal((await pay(409, legacy.id, discountPrice, 'SAVE250')).code, 'PAYMENT_IN_PROGRESS');
  legacyAttempts.push({ ...legacyPayment(), id: 'pay_SecondAttempt', status: 'created' });
  assert.equal((await pay(409, legacy.id, discountPrice, 'SAVE250')).code, 'PAYMENT_IN_PROGRESS');
  assert.equal((await browser.request(`/billing/upgrade/${legacy.id}`, 200)).status, 'open');
  legacyAttempts[1].status = 'failed';
  const migrated = await pay(200, legacy.id, discountPrice, 'SAVE250');
  assert.equal(links.get('plink_Review6').amount, discountPrice);
  assert.equal((await browser.request(`/billing/upgrade/${legacy.id}`, 200)).status, 'replaced');
  assert.equal((await browser.request(`/billing/upgrade/${legacy.id}/resume`, 200, 'POST')).status, 'replaced');

  Object.assign(order, { status: 'paid', attempts: 1, amount_paid: order.amount });
  legacyAttempts = [legacyPayment()];
  await runBillingCycle(new Date(Date.now() + 61 * 60_000));
  const late = await browser.request('/billing', 200);
  assert.equal(late.upgrade.id, migrated.id);
  assert.deepEqual(late.subscription.currentTerms, billing.subscription.currentTerms);
  assert.equal(late.payments.find(({ _id }) => _id === legacy.id).status, 'payment_review');
  assert.equal((await pay(409, legacy.id, discountPrice, 'SAVE250')).code, 'PAYMENT_NEEDS_REVIEW');
  assert.equal(links.size, 6);

  const startInline = (expected, checkoutId, amount = discountPrice, promoCode = 'SAVE250') =>
    browser.request('/billing/create-order', expected, 'POST', { selection, amount, currency: 'INR', promoCode, checkoutId });

  await startInline(409, migrated.id, discountPrice - 1);
  assert.equal(links.get('plink_Review6').status, 'created');
  assert.equal(orders.size, 1);

  const inline = await startInline(200, migrated.id);
  assert.equal(links.get('plink_Review6').status, 'cancelled');
  assert.equal((await browser.request('/billing', 200)).upgrade.standardCheckout, true);
  assert.equal(inline.amount, discountPrice);
  assert.equal(inline.key_id, settings.RAZORPAY_KEY_ID);
  assert.equal(inline.url, undefined);
  assert.deepEqual(await startInline(200, inline.id), inline);
  assert.equal(orders.size, 2);

  const inlineOrder = orders.get(inline.order_id);
  Object.assign(inlineOrder, { status: 'paid', attempts: 1, amount_paid: inlineOrder.amount });
  const raw = JSON.stringify({ event: 'order.paid', payload: { order: { entity: { id: inline.order_id } } } });
  const signature = createHmac('sha256', settings.RAZORPAY_WEBHOOK_SECRET).update(raw).digest('hex');
  for (const attempt of [1, 2]) {
    const webhook = await networkFetch(origin + '/api/billing/razorpay/webhook', { method: 'POST', body: raw,
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature, 'x-razorpay-event-id': 'evt_inline_order' } });
    assert.equal(webhook.status, 204, 'Webhook delivery ' + attempt);
  }
  const settled = await browser.request('/billing', 200);
  assert.equal(settled.subscription.accessPlan, 'growth');
  assert.equal(settled.payments.filter(({ _id, status }) => _id === inline.id && status === 'paid').length, 1);
});
