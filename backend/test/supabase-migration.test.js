import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import mongoose from 'mongoose';
import { billingWebhookRelay } from '../../supabase/functions/billing-webhook/relay.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth.js';
import { openTestDatabase } from '../testing/database.js';
import { authLegalVersions } from '../src/auth-legal.js';

const testLegalAgreement = { accepted: true, versions: authLegalVersions({ cms: { legal: [] } }) };

test('the Edge relay forwards signed bytes and provider event IDs, and rejects invalid signatures', async () => {
  const raw = Buffer.from('{  "event": "payment.captured" }');
  const secret = 'local-payment-fixture';
  const signature = createHmac('sha256', secret).update(raw).digest('hex');
  const settings = {
    RAZORPAY_WEBHOOK_SECRET: secret, BURNRATE_WEBHOOK_PROVIDER: 'razorpay',
    BURNRATE_WEBHOOK_ORIGIN: 'https://burnrate.example.test',
  };
  let forwarded = 0;
  const handle = billingWebhookRelay((name) => settings[name], async (destination, request) => {
    assert.equal(destination.href, 'https://burnrate.example.test/api/billing/razorpay/webhook');
    assert.equal(request.headers.get('x-razorpay-event-id'), 'fixture_event');
    assert.deepEqual(Buffer.from(request.body), raw);
    forwarded++;
    return new Response(null, { status: 204 });
  });
  const send = (signed) => handle(new Request('https://supabase.example.test/functions/v1/billing-webhook/razorpay', {
    method: 'POST', body: raw, headers: {
      'Content-Type': 'application/json', 'x-razorpay-signature': signed, 'x-razorpay-event-id': 'fixture_event',
    },
  }));
  assert.equal((await send(signature)).status, 204);
  assert.equal((await send('0'.repeat(64))).status, 401);
  assert.equal(forwarded, 1);
});

test('the Cashfree relay verifies the timestamp and forwards to the same-project Edge receiver', async () => {
  const raw = Buffer.from('{"type":"SUBSCRIPTION_AUTH_STATUS"}');
  const timestamp = '1796476800000';
  const secret = 'local-cashfree-signing-fixture';
  const origin = 'https://burnrate-staging.supabase.co';
  const signature = createHmac('sha256', secret).update(timestamp).update(raw).digest('base64');
  const settings = {
    CASHFREE_CLIENT_SECRET: secret, BURNRATE_WEBHOOK_PROVIDER: 'cashfree',
    BURNRATE_WEBHOOK_ORIGIN: origin, SUPABASE_URL: origin,
  };
  let forwarded = 0;
  const handle = billingWebhookRelay((name) => settings[name], async (destination, request) => {
    assert.equal(destination.href, origin + '/functions/v1/burnrate-api/api/billing/cashfree/webhook');
    assert.equal(request.headers.get('x-webhook-timestamp'), timestamp);
    assert.equal(request.headers.get('x-webhook-signature'), signature);
    assert.deepEqual(Buffer.from(request.body), raw);
    forwarded++;
    return new Response(null, { status: 204 });
  });
  const send = (stamp) => handle(new Request(origin + '/functions/v1/billing-webhook/cashfree', {
    method: 'POST', body: raw,
    headers: { 'Content-Type': 'application/json', 'x-webhook-signature': signature, 'x-webhook-timestamp': stamp },
  }));
  assert.equal((await send(timestamp)).status, 204);
  assert.equal((await send('1796476800001')).status, 401);
  assert.equal(forwarded, 1);
});

test('Supabase email codes issue a session only for the mapped, active customer account', {
  skip: !process.env.TEST_DATABASE_URL,
}, async (context) => {
  const close = await openTestDatabase(`burnrate_auth_test_${randomUUID().replaceAll('-', '')}`);
  const pool = mongoose.connection.pool;
  const id = '644000000000000000000125';
  const authId = randomUUID();
  const email = 'known@example.test';
  await pool.query(
    "insert into burnrate.users (id, email, role, trial_account, verified, password) values ($1, $2, 'admin', true, true, 'fixture-hash')",
    [id, email],
  );
  await pool.query('insert into burnrate.auth_identities values ($1, $2, $3, statement_timestamp())', [id, authId, email]);
  const previous = { url: process.env.BURNRATE_SUPABASE_URL, flag: process.env.BURNRATE_SUPABASE_OTP };
  process.env.BURNRATE_SUPABASE_URL = 'https://auth.example.test';
  process.env.BURNRATE_SUPABASE_OTP = 'true';
  const server = createApp().listen(0, '127.0.0.1');
  context.after(async () => {
    for (const [key, value] of Object.entries({
      BURNRATE_SUPABASE_URL: previous.url, BURNRATE_SUPABASE_OTP: previous.flag,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await new Promise((resolve) => server.close(resolve));
    await close();
  });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/auth/email-code`;
  const realFetch = globalThis.fetch;
  let providerSubject = randomUUID();
  let requests = 0;
  let revocations = 0;
  let providerLogoutStatus = 204;
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    if (!url.startsWith('https://auth.example.test/')) return realFetch(url, options);
    requests++;
    if (url.endsWith('/otp')) {
      assert.deepEqual(JSON.parse(options.body), { email, create_user: false });
      return Response.json({});
    }
    if (url.endsWith('/logout?scope=local')) {
      assert.equal(options.headers.Authorization, 'Bearer temporary-provider-token');
      revocations++;
      return new Response(null, { status: providerLogoutStatus });
    }
    return Response.json({
      access_token: 'temporary-provider-token',
      user: { id: providerSubject, email, email_confirmed_at: '2026-12-05T00:00:00Z' },
    });
  });
  const post = (path, body) => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(path === '/verify' ? { ...body, legalAgreement: testLegalAgreement } : body),
  });
  assert.equal((await post('/send', { email: 'unlinked@example.test' })).status, 202);
  assert.equal(requests, 0);
  assert.equal((await post('/send', { email })).status, 202);
  assert.equal((await post('/verify', { email, code: '123456' })).status, 401);
  providerSubject = authId;
  providerLogoutStatus = 503;
  const unavailable = await post('/verify', { email, code: '123456' });
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get('set-cookie'), null);
  providerLogoutStatus = 204;
  const verified = await post('/verify', { email, code: '123456' });
  assert.equal(verified.status, 200);
  assert.match(verified.headers.get('set-cookie'), /^burnrate_session=/);
  assert.equal((await verified.json()).user.id, id);
  assert.equal(revocations, 3);
  await pool.query('update burnrate.users set admin_suspended_at = statement_timestamp() where id = $1', [id]);
  assert.equal((await post('/verify', { email, code: '123456' })).status, 401);
});

test('admin sign-in requires mapped Supabase MFA and invalidates legacy and reset-factor sessions', {
  skip: !process.env.TEST_DATABASE_URL,
}, async (context) => {
  const close = await openTestDatabase(`burnrate_staff_mfa_test_${randomUUID().replaceAll('-', '')}`);
  const previous = {};
  const settings = {
    ADMIN_PORTAL_ENABLED: 'true',
    BURNRATE_SUPABASE_STAFF_MFA: 'false',
    BURNRATE_SUPABASE_URL: 'https://auth.example.test',
    BURNRATE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
    INTEGRATION_ENCRYPTION_KEY: '9'.repeat(64),
  };
  for (const [key, value] of Object.entries(settings)) {
    previous[key] = process.env[key];
    process.env[key] = value;
  }
  const server = createApp().listen(0, '127.0.0.1');
  context.after(async () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await new Promise(resolve => server.close(resolve));
    await close();
  });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/admin`;
  const pool = mongoose.connection.pool;
  const staff = '644000000000000000000126';
  const email = 'admin@example.test';
  const password = 'Staff fixture password 826';
  const authId = randomUUID();
  const factorId = randomUUID();
  const challengeId = randomUUID();
  await pool.query(`
    insert into burnrate.platform_staff (id, name, email, role, master_slot, password)
    values ($1, 'Fixture Admin', $2, 'superadmin', 'primary', $3)
  `, [staff, email, await hashPassword(password)]);
  await pool.query(`
    insert into burnrate.staff_auth_identities (staff_id, auth_user_id, verified_email, ready_at)
    values ($1, $2, $3, now())
  `, [staff, authId, email]);
  const post = (path, body, cookie) => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
    body: JSON.stringify(body),
  });
  const getSession = (cookie) => fetch(base + '/session', { headers: { Cookie: cookie } });
  const cookie = (response, name) => response.headers.getSetCookie().find(value => value.startsWith(name + '='))?.split(';', 1)[0];
  const old = await post('/session', { email, password });
  const oldCookie = cookie(old, 'burnrate_staff');
  assert.ok(oldCookie);
  process.env.BURNRATE_SUPABASE_STAFF_MFA = 'true';
  assert.equal((await getSession(oldCookie)).status, 401);

  const realFetch = globalThis.fetch;
  let revocations = 0;
  let level = 'aal1';
  const promoted = () => 'header.' + Buffer.from(JSON.stringify({ aal: level, sub: authId })).toString('base64url') + '.signature';
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    if (!url.startsWith('https://auth.example.test/')) return realFetch(url, options);
    const path = new URL(url).pathname;
    if (path === '/auth/v1/otp') {
      assert.deepEqual(JSON.parse(options.body), { email, create_user: false });
      return Response.json({});
    }
    if (path === '/auth/v1/verify') {
      if (JSON.parse(options.body).token !== '111111') return new Response(null, { status: 403 });
      return Response.json({ access_token: 'first-token', user: { id: authId, email, email_confirmed_at: '2026-12-05T01:00:00Z' } });
    }
    if (path === '/auth/v1/user') return Response.json({ id: authId, factors: [] });
    if (path === '/auth/v1/factors') return Response.json({ id: factorId, totp: { secret: 'ABCDEFGHIJKLMNOP' } });
    if (path === `/auth/v1/factors/${factorId}/challenge`) return Response.json({ id: challengeId });
    if (path === `/auth/v1/factors/${factorId}/verify`) {
      assert.deepEqual(JSON.parse(options.body), { challenge_id: challengeId, code: '222222' });
      assert.equal(options.headers.Authorization, 'Bearer first-token');
      return Response.json({ access_token: promoted() });
    }
    if (path === '/auth/v1/logout') {
      assert.equal(options.headers.Authorization, 'Bearer ' + promoted());
      revocations++;
      return new Response(null, { status: 204 });
    }
    assert.fail(path);
  });

  const pending = await post('/session', { email, password });
  const pendingCookie = cookie(pending, 'burnrate_staff_mfa');
  assert.equal(pending.status, 202);
  assert.ok(pendingCookie);
  assert.equal(cookie(pending, 'burnrate_staff'), undefined);
  assert.equal((await post('/mfa/authenticator', { code: '222222' }, pendingCookie)).status, 401);
  assert.equal((await post('/mfa/email', { code: '123456' }, pendingCookie)).status, 401);
  assert.equal((await getSession(pendingCookie.replace('_mfa', ''))).status, 401);
  const emailVerified = await post('/mfa/email', { code: '111111' }, pendingCookie);
  assert.deepEqual(await emailVerified.json(), { verification: 'authenticator', setupKey: 'ABCDEFGHIJKLMNOP' });
  assert.equal(cookie(emailVerified, 'burnrate_staff'), undefined);
  assert.equal((await post('/mfa/authenticator', { code: '222222' }, pendingCookie)).status, 401);
  level = 'aal2';
  const confirmed = await post('/mfa/authenticator', { code: '222222' }, pendingCookie);
  const staffCookie = cookie(confirmed, 'burnrate_staff');
  assert.equal(confirmed.status, 200);
  assert.equal((await confirmed.json()).role, 'superadmin');
  assert.equal(revocations, 1);
  assert.equal((await getSession(staffCookie)).status, 200);
  assert.equal((await post('/mfa/authenticator', { code: '222222' }, pendingCookie)).status, 401);
  await pool.query('update burnrate.staff_auth_identities set factor_id = null where staff_id = $1', [staff]);
  assert.equal((await getSession(staffCookie)).status, 401);
});
