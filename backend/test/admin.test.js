import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { randomBytes, randomUUID } from 'node:crypto';
import { openTestDatabase } from '../testing/database.js';
import { adminPortalPath } from '../../shared/admin-portal.js';
import { createApp } from '../src/app.js';
import { databaseModels, withRegistrationTransaction } from '../src/database.js';
import { Staff, StaffAudit, StaffInvite, PromoCampaign, ProductActivity } from '../src/admin-models.js';
import { captureIncident } from '../src/admin-telemetry.js';
import { bootstrapAdminInvitation } from '../src/admin-staff.js';
import { hashPassword } from '../src/auth.js';
import { Company, User } from '../src/models.js';
import { BillingUpgrade } from '../src/billing-models.js';
import { billingConfig, promoCheckoutTerms } from '../src/billing-config.js';
import { authLegalVersions } from '../src/auth-legal.js';

const testLegalAgreement = { accepted: true, versions: authLegalVersions({ cms: { legal: [] } }) };

const env = { ADMIN_PORTAL_ENABLED: 'true', ADMIN_PREVIEW: 'false', BILLING_MODE: 'disabled', INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString('hex') };

test('BurnRate staff permissions, promotions, support, and approval workflows', async (t) => {
  Object.assign(process.env, env);
  const closeDatabase = await openTestDatabase(`burnrate_admin_test_${randomUUID().replaceAll('-', '')}`);
  t.after(closeDatabase);
  await Promise.all(databaseModels.map((model) => model.init()));
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = () => {
    let cookie;
    return async (path, { body, status = 200 } = {}) => {
      const response = await fetch(`${origin}/api${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { ...(body && { 'content-type': 'application/json', origin }), ...(cookie && { cookie }) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const payload = response.status === 204 ? null : await response.json();
      assert.equal(response.status, status, `${path}: ${JSON.stringify(payload)}`);
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      return payload;
    };
  };
  const pass = 'Test-only staff password 123';
  const hashed = await hashPassword(pass);
  const staffLogin = async (role, email) => {
    await Staff.create({ name: email, role, email, password: hashed });
    const call = browser();
    const body = { email, password: pass };
    await call('/admin/session', { body });
    await browser()('/admin/session', { body: { ...body, password: 'Wrong staff password' }, status: 401 });
    return call;
  };
  const org = await Company.create({ name: 'Tests Finance', currency: 'INR' });
  const user = await User.create({ name: 'Customer Owner', email: 'customer@example.test', company: org._id, role: 'admin', password: hashed, verified: true });
  org.owner = user._id;
  await org.save();
  const [staff, reviewer, support] = await Promise.all([
    staffLogin('administrator', 'admin@example.test'),
    staffLogin('administrator', 'reviewer@example.test'),
    staffLogin('support', 'support@example.test'),
  ]);
  const customer = browser();
  const login = { email: user.email, password: pass, legalAgreement: testLegalAgreement };
  await customer('/auth/login', { body: login });
  await customer('/admin/directory', { status: 401 });
  await support('/admin/promotions', { status: 403 });
  await browser()('/admin/preview-session', { body: {}, status: 404 });
  assert.equal((await staff('/admin/directory?q=customer%40example.test')).items[0].name, org.name);

  const fields = { code: 'PORTAL20', percent: 20, plans: ['starter'], cycles: ['monthly'], totalLimit: 1, organizationLimit: 1, reason: 'Test campaign' };
  const campaign = await staff('/admin/promotions', { body: fields, status: 201 });
  const input = { selection: { plan: 'starter', cycle: 'monthly' }, code: 'portal20' };
  await customer('/billing/promo', { body: input, status: 400 });
  await staff(`/admin/promotions/${campaign._id}/state`, { body: { status: 'active', reason: 'Activate for test' } });
  assert.equal((await customer('/billing/promo', { body: input })).promo.percent, 20);
  await customer('/billing/promo', { body: { ...input, selection: { plan: 'growth', cycle: 'monthly' } }, status: 400 });
  const config = billingConfig();
  const reserve = (company) => withRegistrationTransaction(async (session) => {
    const { terms, promo } = await promoCheckoutTerms(input.selection, input.code, config, { company, reserve: true, session });
    return BillingUpgrade.create([{ company, subscription: new mongoose.Types.ObjectId(), promo, terms, mode: 'sandbox', status: 'open',
      expiresAt: new Date(Date.now() + 60_000) }], { session });
  });
  const reservations = await Promise.allSettled([reserve(org._id), reserve(new mongoose.Types.ObjectId())]);
  assert.equal(reservations.filter(({ status }) => status === 'fulfilled').length, 1);
  assert.equal(reservations.find(({ status }) => status === 'rejected').reason.code, 'PROMO_LIMIT');
  assert.equal((await staff('/admin/promotions')).items[0].usage.pending, 1);
  await BillingUpgrade.updateOne({ 'promo.campaign': campaign._id }, { $set: { status: 'expired' } });
  await customer('/billing/promo', { body: input });
  await staff(`/admin/promotions/${campaign._id}/state`, { body: { status: 'paused', reason: 'Pause after test' } });
  await customer('/billing/promo', { body: input, status: 400 });
  assert.equal(await PromoCampaign.countDocuments({ code: 'PORTAL20' }), 1);

  await support(`/admin/workspaces/${org._id}/notes`, { body: { text: 'Test support note.' }, status: 201 });
  assert.equal((await support(`/admin/workspaces/${org._id}`)).notes[0].text, 'Test support note.');
  await support(`/admin/workspaces/${org._id}/access`, { body: { status: 'restrict', reason: 'Verify workspace access controls' }, status: 204 });
  await customer('/transactions', { status: 403 });
  await support(`/admin/workspaces/${org._id}/access`, { body: { status: 'restore', reason: 'Restore the test workspace' }, status: 204 });
  await customer('/transactions');
  await support(`/admin/users/${user._id}/access`, { body: { status: 'suspend', reason: 'Verify suspension controls' }, status: 204 });
  await customer('/auth/me', { status: 401 });
  await customer('/auth/login', { body: login, status: 403 });
  await support(`/admin/users/${user._id}/access`, { body: { status: 'restore', reason: 'Restore the test user' }, status: 204 });
  await customer('/auth/login', { body: login });

  await staff('/admin/settings/trial-enrollment', { body: { action: 'request', enabled: false, reason: 'Verify the release approval flow' }, status: 204 });
  await staff('/admin/settings/trial-enrollment', { body: { action: 'approve', reason: 'Verify separation of duties' }, status: 409 });
  await reviewer('/admin/settings/trial-enrollment', { body: { action: 'approve', reason: 'Approve the test change' }, status: 204 });
  assert.equal((await customer('/auth/options')).trialEnrollmentEnabled, false);
  await captureIncident({ area: 'Billing', code: 'test_issue', title: 'Test incident', company: org._id, requestId: 'test-request-id' });
  const incident = (await staff('/admin/incidents')).items[0];
  const overview = await staff('/admin/overview');
  assert.equal(overview.openErrors, 1);
  assert.equal(overview.alerts[0].code, 'test_issue');
  const supportOverview = await support('/admin/overview');
  assert.equal(supportOverview.openErrors, null);
  assert.deepEqual(supportOverview.alerts, []);
  const review = { body: { status: 'acknowledged', reason: 'Start investigating the issue' }, status: 204 };
  await staff(`/admin/incidents/${incident._id}/state`, review);
  assert.equal((await staff('/admin/incidents?state=unresolved')).items[0].status, 'acknowledged');
  await staff(`/admin/incidents/${incident._id}/state`, { body: { status: 'resolved', reason: 'Verify incident resolution' }, status: 204 });
  assert.equal((await staff(`/admin/incidents/${incident._id}`)).events[0].requestId, 'test-request-id');
  await reviewer(`/admin/incidents/${incident._id}/state`, { ...review, status: 409 });
  assert.deepEqual((await staff('/admin/incidents?state=unresolved')).items, []);
  assert.deepEqual((await staff('/admin/overview')).alerts, []);
  await captureIncident({ area: 'Billing', code: 'test_issue', title: 'Test incident' });
  assert.equal((await staff('/admin/incidents?state=unresolved')).items[0].status, 'open');
  assert.equal(await StaffAudit.countDocuments({ action: 'promotion.activated' }), 1);
  assert.equal(await StaffAudit.countDocuments({ action: 'setting.approve' }), 1);
  assert.ok(await ProductActivity.exists({ user: user._id, type: 'Signed in' }));
});

test('staff invitations enroll with a password and website publishing verifies that password', async (t) => {
  Object.assign(process.env, env, { ADMIN_SINGLE_MASTER: 'true', RESEND_API_KEY: 'local-test', MAIL_FROM: 'staff@example.test' });
  const closeDatabase = await openTestDatabase(`burnrate_admin_staff_test_${randomUUID().replaceAll('-', '')}`);
  t.after(closeDatabase);
  await Promise.all(databaseModels.map((model) => model.init()));
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const outbound = [];
  const request = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url !== 'https://api.resend.com/emails') return request(url, options);
    outbound.push(JSON.parse(options.body));
    return Response.json({ id: `mock-mail-${outbound.length}` });
  });
  const browser = () => {
    let cookie;
    return async (path, { body, method = body ? 'POST' : 'GET', status = 200, raw = false } = {}) => {
      const response = await fetch(`${origin}/api${path}`, {
        method, headers: { ...(body && { 'content-type': 'application/json', origin }), ...(cookie && { cookie }) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const payload = raw ? Buffer.from(await response.arrayBuffer()) : response.status === 204 ? null : await response.json();
      assert.equal(response.status, status, `${path}: ${JSON.stringify(payload)}`);
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      return payload;
    };
  };
  const password = 'Fixture-only BurnRate staff password';
  const superEmail = 'superadmin@example.test';
  const priorAppUrl = process.env.APP_URL;
  process.env.APP_URL = origin;
  t.after(() => { if (priorAppUrl === undefined) delete process.env.APP_URL; else process.env.APP_URL = priorAppUrl; });
  assert.equal(await bootstrapAdminInvitation(superEmail, { once: true }), 'Invitation sent.');
  assert.equal(await bootstrapAdminInvitation(superEmail, { once: true }), null);
  assert.equal(outbound.length, 1);
  assert.deepEqual(outbound[0].to, [superEmail]);
  const issued = outbound.shift();
  const bootstrapLink = new URL(issued.text.match(/https?:\/\/\S+$/)[0]);
  assert.equal(bootstrapLink.origin, origin);
  const bootstrapToken = bootstrapLink.hash.split('/')[1];
  const newInvitation = await StaffInvite.findOne({ email: superEmail }).select('+enrollmentSecret');
  assert.equal(newInvitation.enrollmentSecret, undefined);
  await StaffInvite.updateOne({ email: superEmail }, { $set: { enrollmentSecret: 'previously-generated-setup-secret' } });
  const superAdmin = browser();
  const publicBrowser = browser();
  assert.deepEqual(await publicBrowser('/admin/invite/setup', { body: { token: bootstrapToken } }), { email: superEmail, role: 'superadmin' });
  await publicBrowser('/admin/invite/accept', { body: { token: bootstrapToken, password, email: 'unrelated@example.test' }, status: 201 });
  await publicBrowser('/admin/invite/setup', { body: { token: bootstrapToken }, status: 404 });
  assert.ok(await Staff.exists({ email: superEmail, masterSlot: 'primary' }));
  assert.equal(await Staff.exists({ email: 'unrelated@example.test' }), null);
  const master = await superAdmin('/admin/session', { body: { email: superEmail, password } });
  assert.ok(master.permissions.includes('invitations'));
  assert.ok(!(await superAdmin('/admin/staff')).roles.includes('superadmin'));
  const email = 'invitee@example.test';
  await publicBrowser('/admin/session', { body: { email, password }, status: 401 });
  const invitation = { email, role: 'administrator' };
  await superAdmin('/admin/staff/invitations', { body: { ...invitation, role: 'superadmin' }, status: 400 });
  await superAdmin('/admin/staff/invitations', { body: invitation, status: 201 });
  assert.equal(outbound.length, 1);
  assert.deepEqual(outbound[0].to, [email]);
  const link = new URL(outbound[0].text.match(/https?:\/\/\S+$/)[0]);
  assert.equal(link.pathname, adminPortalPath);
  const token = link.hash.split('/')[1];
  const setup = await publicBrowser('/admin/invite/setup', { body: { token } });
  assert.deepEqual(setup, { email, role: 'administrator' });
  await publicBrowser('/admin/invite/accept', { body: { token, password: 'short' }, status: 400 });
  const enrollment = { token, password };
  await publicBrowser('/admin/invite/accept', { body: enrollment, status: 201 });
  await publicBrowser('/admin/invite/accept', { body: enrollment, status: 404 });
  const invited = browser();
  const identity = await invited('/admin/session', { body: { email, password } });
  assert.equal(identity.role, 'administrator');
  assert.equal(identity.name, 'invitee');
  assert.ok(!identity.permissions.includes('invitations'));
  await invited('/admin/directory');
  await invited('/admin/staff/invitations', { body: { ...invitation, email: 'second@example.test', role: 'support' }, status: 403 });
  await invited('/admin/settings', { status: 403 });
  const revokedEmail = 'revoked@example.test';
  await superAdmin('/admin/staff/invitations', { body: { email: revokedEmail, role: 'support' }, status: 201 });
  const revoked = (await superAdmin('/admin/staff')).invites.find(({ email }) => email === revokedEmail);
  await superAdmin(`/admin/staff/invitations/${revoked._id}/revoke`, { body: {}, status: 204 });
  const revokedLink = new URL(outbound[1].text.match(/https?:\/\/\S+$/)[0]);
  await publicBrowser('/admin/invite/setup', { body: { token: revokedLink.hash.split('/')[1] }, status: 404 });
  assert.ok(await StaffAudit.exists({ action: 'staff.invitation-revoked', reason: 'Access invitation revoked' }));
  await invited('/admin/website', { status: 403 });
  await invited('/admin/website/publish', { body: { reason: 'Credentials cannot grant website permissions' }, status: 403 });
  const jpeg = Buffer.from('ffd8ffdbffd9', 'hex');
  const updated = await invited('/admin/profile', { method: 'PATCH', body: { name: 'Updated staff', photo: `data:image/jpeg;base64,${jpeg.toString('base64')}` } });
  assert.equal(updated.name, 'Updated staff');
  assert.deepEqual(await invited('/admin/profile/photo', { raw: true }), jpeg);
  await invited('/admin/profile', { method: 'PATCH', body: { name: updated.name, phone: '+91123456' }, status: 400 });
  await invited('/admin/profile', { method: 'PATCH', body: { name: updated.name, photo: null } });
  await invited('/admin/profile/photo', { raw: true, status: 404 });

  const editor = await superAdmin('/admin/website');
  const draft = structuredClone(editor.live);
  draft.content.home.title = 'New public headline';
  draft.plans.starter.monthly = 699;
  await superAdmin('/admin/website/draft', { body: { revision: editor.revision, draft, reason: 'Test draft publishing' }, status: 204 });
  await superAdmin('/admin/website/draft', { body: { revision: editor.revision, draft, reason: 'Test stale update' }, status: 409 });
  assert.equal((await publicBrowser('/website')).plans.starter.monthly, 499);
  const quotePath = '/billing/quote?plan=starter&billing=monthly';
  assert.equal((await publicBrowser(quotePath)).terms.baseCents, 49_900);
  const freshDraft = await superAdmin('/admin/website');
  const publish = { revision: freshDraft.revision, password, reason: 'Publish test price and content update' };
  await superAdmin('/admin/website/publish', { body: { ...publish, password: 'invalid password' }, status: 403 });
  const result = await superAdmin('/admin/website/publish', { body: publish });
  assert.equal(result.version, 1);
  const live = await publicBrowser('/website');
  assert.equal(live.content.home.title, 'New public headline');
  assert.equal(live.plans.starter.monthly, 699);
  assert.equal((await publicBrowser(quotePath)).terms.baseCents, 69_900);
  const published = await superAdmin('/admin/website');
  assert.equal(published.history[0].version, 1);
  const changes = await superAdmin('/admin/website/versions/1');
  assert.deepEqual(changes.items.find(({ label }) => label.startsWith('Starter')), { label: 'Starter · Monthly (₹ per user)', before: 499, after: 699 });
  const restore = { ...publish, revision: published.revision, restoreVersion: 0 };
  await superAdmin('/admin/website/publish', { body: restore });
  assert.equal((await publicBrowser(quotePath)).terms.baseCents, 49_900);
  assert.equal(await StaffAudit.countDocuments({ action: 'website.published' }), 1);
  assert.equal(await StaffAudit.countDocuments({ action: 'website.restored' }), 1);
});
