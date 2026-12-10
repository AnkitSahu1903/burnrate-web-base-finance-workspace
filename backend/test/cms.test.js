import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openTestDatabase } from '../testing/database.js';
import { createApp } from '../src/app.js';
import { Staff, StaffAudit, Website, WebsiteVersion } from '../src/admin-models.js';
import { ContactLead, WebsiteTraffic } from '../src/cms-models.js';
import { defaultCms } from '../../shared/cms.js';
import { defaultWebsite } from '../../shared/website.js';
import { hashPassword } from '../src/auth.js';
import { databaseModels } from '../src/database.js';
import { cmsFields, safeLink } from '../src/cms-validation.js';

test('structured CMS validation rejects protected links, low contrast and redirect loops', () => {
  for (const value of ['javascript:alert(1)', '//example.test', '/api/auth', '/admin', '/p/../checkout']) {
    assert.throws(() => safeLink(value), { status: 400 });
  }
  assert.equal(safeLink('/#login'), '/#login');
  assert.equal(safeLink('https://example.test/help'), 'https://example.test/help');
  assert.throws(() => cmsFields({ ...defaultCms, branding: { ...defaultCms.branding, primary: '#ffffff' } }), { status: 400 });
  assert.throws(() => cmsFields({ ...defaultCms, technical: { ...defaultCms.technical, redirects: [
    { from: '/one', to: '/two' }, { from: '/two', to: '/one' },
  ] } }), { status: 400 });
  assert.throws(() => cmsFields({ ...defaultCms, design: { blocks: [{ id: 'bad-button', page: 'home', type: 'button', slot: 'end',
    text: 'Try now', href: 'javascript:alert(1)' }], styles: [] } }), { status: 400 });
});

test('master portal publishes CMS revisions, receives enquiries, and records opted-in analytics', async (t) => {
  Object.assign(process.env, { ADMIN_PORTAL_ENABLED: 'true', ADMIN_SINGLE_MASTER: 'true', ADMIN_PREVIEW: 'false',
    BILLING_MODE: 'disabled', RESEND_API_KEY: '', MAIL_FROM: '', INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString('hex') });
  const closeDatabase = await openTestDatabase(`burnrate_cms_test_${randomUUID().replaceAll('-', '')}`);
  t.after(closeDatabase);
  await Promise.all(databaseModels.map((model) => model.init()));
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const client = () => {
    let cookie;
    return async (path, { body, method = body ? 'POST' : 'GET', status = 200, binary, raw } = {}) => {
      const response = await fetch(`${origin}/api${path}`, { method,
        headers: { ...(body && { 'content-type': binary ? 'application/octet-stream' : 'application/json', origin }), ...(cookie && { cookie }) },
        body: binary ? body : body ? JSON.stringify(body) : undefined });
      const text = await response.text();
      const result = text && !raw ? JSON.parse(text) : text;
      assert.equal(response.status, status, `${path}: ${text.slice(0, 450)}`);
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      return result;
    };
  };
  const admin = client();
  const visitor = client();
  const password = 'Local master test password 389';
  const [primary, legacy, uninvited] = await Promise.all([
    Staff.create({ name: 'Master', email: 'master@example.test', role: 'superadmin', masterSlot: 'primary',
      password: await hashPassword(password), totpSecret: 'legacy-authenticator-secret' }),
    Staff.create({ name: 'Old admin', email: 'oldadmin@example.test', role: 'superadmin',
      password: await hashPassword(password) }),
    Staff.create({ name: 'Uninvited admin', email: 'uninvited@example.test', role: 'administrator',
      password: await hashPassword(password) }),
  ]);
  assert.ok(primary._id && legacy._id);
  await visitor('/admin/website/preview', { status: 401 });
  await visitor('/admin/session', { status: 401, body: { email: legacy.email, password } });
  await visitor('/admin/session', { status: 401, body: { email: uninvited.email, password } });
  const signed = await admin('/admin/session', { body: { email: primary.email, password } });
  assert.ok(signed.singleMaster);
  assert.ok(signed.permissions.includes('invitations'));

  const media = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(25)]);
  await admin('/admin/website/assets?mime=image%2Fpng&name=invalid.png', { body: Buffer.from('unsupported'), binary: true, status: 400 });
  const asset = await admin('/admin/website/assets?mime=image%2Fpng&name=demo.png', { body: media, binary: true, status: 201 });
  const fontFile = await readFile(new URL('../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', import.meta.url));
  const font = await admin('/admin/website/assets?mime=font%2Fwoff2&name=custom.woff2', { body: fontFile, binary: true, status: 201 });
  await visitor(`/website/assets/${asset.id}`, { status: 404 });
  const snapshot = { ...structuredClone(defaultWebsite), cms: structuredClone(defaultCms) };
  snapshot.cms.branding.logo = asset.id;
  snapshot.cms.branding.tagline = 'Manage business cash with confidence';
  snapshot.cms.branding.font = 'Custom';
  snapshot.cms.branding.headingFontAsset = font.id;
  snapshot.cms.pages.push({ id: 'integration-release', slug: 'integration-release', title: 'Integration release', body: 'Approved release details',
    template: 'campaign', state: 'published', indexed: true, sitemap: true });
  snapshot.cms.pages.push({ id: 'private-draft', slug: 'private-draft', title: 'Draft campaign', template: 'campaign', state: 'draft' });
  snapshot.cms.design.blocks.push(
    { id: 'custom-button', page: 'home', slot: 'after-hero', type: 'button', text: 'Explore the release', href: '/p/integration-release',
      style: { align: 'center', motion: 'rise', font: 'heading', spacing: 16 } },
    { id: 'private-text', page: 'private-draft', slot: 'end', type: 'text', text: 'Private content' },
  );
  snapshot.cms.design.styles.push({ page: 'features', target: 'text.features.spendingTitle', text: 'Understand your spending', color: '#211c3d' });
  snapshot.cms.legal.push({ id: 'privacy', title: 'Test privacy policy', kind: 'Privacy Policy', body: 'Example policy text.',
    state: 'published', acceptance: true });
  snapshot.cms.announcements.push({ id: 'news', title: 'Local release notice', message: 'Sample notice.', type: 'bar', enabled: true, target: 'all' });
  snapshot.plans.starter.monthly = 799;
  await admin('/admin/website/draft', { status: 204, body: { draft: snapshot, revision: 0, reason: 'Verify the structured CMS' } });
  assert.equal((await admin('/admin/website/preview')).cms.branding.logo, asset.id);
  assert.equal((await admin('/admin/website/preview')).cms.design.blocks.length, 2);
  assert.equal((await visitor('/website')).cms.design.blocks.length, 0);
  await visitor(`/website/assets/${font.id}`, { status: 404 });
  assert.equal((await visitor('/website')).cms.branding.logo, '');
  assert.equal((await visitor('/billing/quote?plan=starter&billing=monthly')).terms.baseCents, 49_900);
  const schedule = new Date(Date.now() + 90_000).toISOString();
  assert.ok((await admin('/admin/website/publish', { body: { password, reason: 'Schedule the test release',
    publishAt: schedule, revision: 1 } })).scheduledAt);
  await Website.updateOne({ _id: 'burnrate' }, { $set: { 'scheduled.at': new Date(Date.now() - 1000) } });
  const live = await visitor('/website');
  assert.equal(live.version, 1);
  assert.ok(live.cms.pages.some(({ slug }) => slug === 'integration-release'));
  assert.deepEqual(live.cms.design.blocks.map(({ id }) => id), ['custom-button']);
  assert.equal(live.cms.design.blocks[0].style.motion, 'rise');
  assert.equal(live.cms.design.styles[0].text, 'Understand your spending');
  assert.equal(live.cms.branding.headingFontAsset, font.id);
  await visitor(`/website/assets/${font.id}`, { raw: true });
  assert.equal(live.cms.legal[0].id, 'privacy');
  assert.equal(live.cms.announcements[0].id, 'news');
  await visitor(`/website/assets/${asset.id}`, { raw: true });
  assert.equal((await visitor('/billing/quote?plan=starter&billing=monthly')).terms.baseCents, 79_900);
  assert.ok((await admin('/admin/website/versions/1')).items.some(({ label }) => label === 'branding'));
  assert.equal(await WebsiteVersion.countDocuments(), 1);

  const contact = { name: '=Demo sample', email: 'lead@example.test', subject: 'Billing question',
    message: `This is an isolated test enquiry.\n\n${'Second paragraph with follow-up details. '.repeat(8).trim()}`, category: 'Billing', consent: true };
  await visitor('/website/contact', { status: 400, body: { ...contact, consent: false } });
  await visitor('/website/contact', { status: 201, body: contact });
  await visitor('/website/contact', { body: contact });
  assert.equal(await ContactLead.countDocuments(), 1);
  const list = await admin('/admin/leads?q=Billing%20QUESTION&days=7&state=new');
  assert.equal(list.total, 1);
  const lead = list.items[0]._id;
  assert.equal(list.items[0].preview, contact.message.slice(0, 180));
  assert.equal(list.items[0].message, undefined);
  await visitor(`/admin/leads/${lead}`, { status: 401 });
  assert.equal((await admin(`/admin/leads/${lead}`)).message, contact.message);
  await admin(`/admin/leads/${lead}`, { body: { status: 'qualified', expectedStatus: 'new', note: 'Review from test' } });
  await admin(`/admin/leads/${lead}`, { body: { status: 'read', expectedStatus: 'new' }, status: 409 });
  assert.equal((await admin(`/admin/leads/${lead}`)).history[1].note, 'Review from test');
  assert.equal((await admin('/admin/leads?state=new')).total, 0);
  assert.match(await admin('/admin/leads/export', { raw: true }), /'=Demo sample/);

  const simplifiedEnquiry = { name: 'General enquiry', email: 'enquiry@example.test', message: 'Can you tell me more?' };
  await visitor('/website/contact', { status: 201, body: simplifiedEnquiry });
  await visitor('/website/contact', { body: simplifiedEnquiry });
  const simplifiedLead = await ContactLead.findOne({ email: simplifiedEnquiry.email }).lean();
  assert.equal(simplifiedLead.category, 'Uncategorized');
  assert.ok(simplifiedLead.consent == null);
  assert.ok(simplifiedLead.consentAt == null);
  assert.equal(await ContactLead.countDocuments({ email: simplifiedEnquiry.email }), 1);

  const event = { type: 'view', visitor: randomUUID(), visit: randomUUID(), page: '/pricing', device: 'Desktop' };
  await visitor('/website/events', { status: 204, body: { ...event, consent: false } });
  assert.equal(await WebsiteTraffic.countDocuments(), 0);
  await visitor('/website/events', { status: 204, body: { ...event, consent: true } });
  assert.equal((await admin('/admin/website/analytics?days=7&period=week')).visitors[0].count, 1);
  assert.equal((await admin('/admin/overview?days=7')).siteMetrics.views, 1);

  await visitor('/admin/session', { body: { email: primary.email, password } });
  assert.equal((await admin('/admin/security')).sessions.length, 2);
  const replacement = 'Replacement master password 218';
  await admin('/admin/security/password', { status: 403, body: { password: 'Wrong password', replacement } });
  await admin('/admin/security/password', { status: 204, body: { password, replacement } });
  await visitor('/admin/session', { status: 401 });
  await visitor('/admin/session', { status: 401, body: { email: primary.email, password } });
  await visitor('/admin/session', { body: { email: primary.email, password: replacement } });
  assert.equal(await StaffAudit.countDocuments({ action: 'website.published' }), 1);
});
