import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import mongoose from 'mongoose';
import { trialDuration } from '../../shared/billing.js';
import { createApp } from '../src/app.js';
import { hasSubscriptionAccess } from '../src/billing-access.js';
import { billingConfig, currentTerms } from '../src/billing-config.js';
import { applyPayment, nextPeriod, processBillingWebhook, processRazorpayWebhook, queueCharge, runBillingCycle } from '../src/billing-lifecycle.js';
import { BillingDraft, BillingEvent, BillingMandate, BillingNotification, BillingPayment, BillingSubscription } from '../src/billing-models.js';
import { authDetails, mandateId, paymentId, verifiedWebhook } from '../src/cashfree.js';
import { databaseModels, supportsTransactions } from '../src/database.js';
import { Company, User } from '../src/models.js';

const accountPassword = 'trial-test-password-only';
const testSecret = 'sandbox-unit-test-secret';
const networkFetch = globalThis.fetch;
const remoteMandates = new Map();
const remotePayments = new Map();
const dbName = 'burnrate_billing_test_' + randomUUID().replaceAll('-', '');
let server;
let origin;
let canTransact;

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
    NODE_ENV: 'test', BILLING_MODE: 'sandbox', CASHFREE_CLIENT_ID: 'sandbox-unit-test-id',
    CASHFREE_CLIENT_SECRET: testSecret, CASHFREE_ZERO_AUTH_METHODS: 'upi', BILLING_GRACE_HOURS: '96', BILLING_TAX_BPS: '0',
  });
  delete process.env.RESEND_API_KEY;
  delete process.env.MAIL_FROM;
  delete process.env.APP_URL;
  await mongoose.connect(process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017', { dbName, serverSelectionTimeoutMS: 4000 });
  await Promise.all(databaseModels.map((model) => model.init()));
  canTransact = await supportsTransactions();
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
  if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

class Browser {
  async request(path, expect, method = 'GET', body) {
    const response = await networkFetch(origin + '/api' + path, {
      method, headers: { ...(this.cookie && { Cookie: this.cookie }), ...(body && { 'content-type': 'application/json' }) },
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
  const signup = await browser.request('/auth/register', 201, 'POST', { email, name: 'Trial Owner', password: accountPassword, trial: selection });
  const [, token] = new URL(signup.link).hash.split('=');
  assert.match(signup.link, /#verify-trial=/);
  const identity = await browser.request('/auth/verify', 200, 'POST', { token });
  assert.equal(identity.company, null);
  assert.equal((await User.findById(identity.user.id)).company, undefined);
  const restored = new Browser();
  await restored.request('/auth/login', 200, 'POST', { email, password: accountPassword });
  assert.deepEqual((await restored.request('/billing', 200)).draft.selection, selection);
  await restored.request('/analytics', 403);
  const business = { name: `${plan} Example Company`, businessType: 'Private limited company', industry: 'Technology',
    country: 'IN', currency: 'INR', financialYearStart: 4, address: '', taxId: '' };
  await restored.request('/billing/onboarding', 200, 'PATCH', { business });
  assert.equal((await restored.request('/billing', 200)).draft.business.currency, 'INR');
  return { browser: restored, selection, identity };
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
  if (!canTransact) return t.skip('Billing activation requires a replica set.');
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
          name: 'Finance member', password: accountPassword });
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
    assert.ok((await browser.request('/analytics', 200)).trend);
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
  if (!canTransact) return t.skip('Trial signup requires a replica set.');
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
    assert.equal(options.trialEnrollmentEnabled, false);
    assert.equal(options.billingRequired, false);
    const quote = await browser.request('/billing/quote?plan=growth&billing=yearly', 200);
    assert.deepEqual(quote.terms, { plan: 'growth', cycle: 'yearly', baseCents: 958800, taxCents: 172584, amountCents: 1131384 });
    assert.equal(quote.taxConfigured, true);
    assert.equal(quote.checkoutAvailable, false);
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
    assert.equal(await Company.countDocuments({ owner: draft.identity.user.id }), 0);
    assert.equal(await BillingMandate.countDocuments({ user: draft.identity.user.id }), 0);
  } finally {
    process.env.NODE_ENV = previousNodeEnv;
    process.env.BILLING_MODE = previousMode;
    if (previousProvider === undefined) delete process.env.BILLING_PROVIDER;
    else process.env.BILLING_PROVIDER = previousProvider;
    process.env.BILLING_TAX_BPS = previousTax;
  }
});

test('Razorpay starts a trial only on a verified ₹0 bank mandate and submits each renewal once', async (t) => {
  if (!canTransact) return t.skip('Billing activation requires a replica set.');
  const signingSecret = 'razorpay-test-webhook-secret';
  const options = { BILLING_PROVIDER: 'razorpay', RAZORPAY_KEY_ID: 'rzp_test_fixture',
    RAZORPAY_KEY_SECRET: 'razorpay-api-test-fixture', RAZORPAY_WEBHOOK_SECRET: signingSecret };
  Object.assign(process.env, options);
  t.after(() => { for (const key of Object.keys(options)) delete process.env[key]; });

  let invoice;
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
      assert.equal(body.subscription_registration.max_amount, 49900);
      assert.equal(body.subscription_registration.first_payment_amount, undefined);
      assert.equal(body.subscription_registration.bank_account, undefined);
      assert.equal(body.sms_notify, false);
      assert.equal(body.email_notify, false);
      invoice = { id: 'inv_Fixture', customer_id: 'cust_Fixture', order_id: 'order_Registration', amount: 0,
        currency: 'INR', receipt: body.receipt, status: 'issued', short_url: 'https://rzp.io/i/Fixture' };
      return answer(invoice);
    }
    if (url.pathname === '/v1/invoices/inv_Fixture') return answer(invoice);
    if (url.pathname === '/v1/payments/pay_Registration') {
      return answer({ id: 'pay_Registration', order_id: 'order_Registration', status: 'captured', amount: 0,
        currency: 'INR', method: 'emandate', token_id: 'token_Fixture' });
    }
    if (url.pathname === '/v1/customers/cust_Fixture/tokens') {
      return answer({ items: [{ id: 'token_Fixture', method: 'emandate', recurring: true, max_amount: 49900,
        recurring_details: { status: tokenStatus }, expired_at: Math.floor(Date.now() / 1000) + 365 * 86400,
        bank_details: { account_number: 'test-only-value-never-saved' } }] });
    }
    if (url.pathname === '/v1/customers/cust_Fixture') {
      return answer({ id: 'cust_Fixture', email: 'billing@example.test', contact: '+919876543210' });
    }
    if (url.pathname === '/v1/orders') {
      if (settings.method === 'GET') return answer({ items: order ? [order] : [] });
      assert.equal(body.amount, 49900);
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

  const browserAccount = await startAccount('starter');
  const { browser, selection, identity } = browserAccount;
  const checkoutBody = { phone: '9876543210', selection, amountCents: 49900 };
  const checkout = await browser.request('/billing/checkout', 200, 'POST', checkoutBody);
  assert.equal(checkout.provider, 'razorpay');
  assert.match(checkout.url, /^https:\/\/rzp\.io\//);
  assert.equal((await browser.request('/billing/checkout', 200, 'POST', checkoutBody)).url, checkout.url);
  assert.equal(registrationRequests, 1);

  async function sendEvent(event, id, valid = true) {
    const raw = JSON.stringify(event);
    const signature = createHmac('sha256', signingSecret).update(raw).digest('hex');
    const response = await networkFetch(origin + '/api/billing/razorpay/webhook', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature, 'x-razorpay-event-id': id },
      body: valid ? raw : raw + ' ',
    });
    assert.equal(response.status, valid ? 204 : 401, await response.text());
  }

  const invoiceEvent = { event: 'invoice.paid', payload: { invoice: { entity: { id: invoice.id } } } };
  invoice.status = 'paid';
  invoice.payment_id = 'pay_Registration';
  await sendEvent(invoiceEvent, 'evt_paid');
  assert.equal((await browser.request('/auth/me', 200)).company, null);
  const waiting = await BillingMandate.findOne({ user: identity.user.id }).lean();
  assert.ok(waiting.bankApprovalUntil);
  await BillingMandate.updateOne({ _id: waiting._id }, { checkoutExpires: new Date(Date.now() - 60_000) });
  await runBillingCycle(new Date(Date.now() + 2 * 60_000));
  assert.equal((await BillingMandate.findById(waiting._id)).status, 'pending');
  const confirmed = { event: 'token.confirmed', payload: { token: { entity: { id: 'token_Fixture' } } } };
  tokenStatus = 'confirmed';
  await sendEvent(confirmed, 'evt_confirmed', false);
  assert.equal((await browser.request('/auth/me', 200)).company, null);
  await sendEvent(confirmed, 'evt_confirmed');
  await sendEvent(confirmed, 'evt_confirmed');
  assert.equal((await browser.request('/billing', 200)).subscription.paymentMethod.method, 'enach');
  const subscription = await BillingSubscription.findOne({ user: identity.user.id }).lean();
  assert.equal(subscription.provider, 'razorpay');
  assert.equal(+subscription.trialEnd - +subscription.trialStart, trialDuration);
  assert.equal(await Company.countDocuments({ owner: identity.user.id }), 1);

  await runBillingCycle(subscription.trialEnd);
  assert.equal(renewalRequests, 1);
  const secondCheck = new Date(+subscription.trialEnd + 2 * 60_000);
  renewalState = 'authorized';
  await runBillingCycle(secondCheck);
  assert.equal(renewalRequests, 1);
  const pendingPayment = await BillingPayment.findOne({ subscription: subscription._id });
  assert.equal(pendingPayment.status, 'pending');
  assert.equal(pendingPayment.settledAt, undefined);
  assert.equal(await BillingNotification.countDocuments({ subscription: subscription._id, type: 'payment-failed' }), 0);
  renewalState = 'captured';
  const orderEvent = { event: 'order.paid', payload: { order: { entity: { id: order.id } } } };
  await processRazorpayWebhook(orderEvent, 'evt_renewal', Buffer.from(JSON.stringify(orderEvent)), secondCheck);
  await processRazorpayWebhook(orderEvent, 'evt_renewal', Buffer.from(JSON.stringify(orderEvent)), secondCheck);
  assert.equal((await BillingSubscription.findById(subscription._id)).status, 'active');
  assert.equal((await BillingPayment.findOne({ subscription: subscription._id })).status, 'paid');
  assert.equal(renewalRequests, 1);
});
