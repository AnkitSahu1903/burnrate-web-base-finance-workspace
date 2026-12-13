import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, scryptSync, sign } from 'node:crypto';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { once } from 'node:events';
import ExcelJS from 'exceljs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { openTestDatabase } from '../testing/database.js';
import { LegalAcceptance } from '../src/cms-models.js';
import { createApp } from '../src/app.js';
import { buildSuggestions, prioritizeSuggestions } from '../../frontend/src/insight-suggestions.js';
import { monthStart, project, summarize, summarizeQuarters } from '../src/analytics.js';
import { connectDatabase, databaseModels } from '../src/database.js';
import { BankReview, Company, EmailDelivery, Entry, GoogleFlow, Integration, PendingSignup, Session, User } from '../src/models.js';
import { digest, hashPassword, token } from '../src/auth.js';
import { BillingSubscription } from '../src/billing-models.js';
import { checkRunwayEmail } from '../src/notifications.js';
import { businessDay, dateKey, fiscalPeriod, fundingCategory, moneyLocale, transferCategory } from '../../shared/finance.js';
import { authLegalVersions } from '../src/auth-legal.js';

const testLegalAgreement = { accepted: true, versions: authLegalVersions({ cms: { legal: [] } }) };

const dbName = `burnrate_test_${randomUUID().replaceAll('-', '')}`;
const password = 'test-only-password';
const now = new Date();
const date = now.toISOString().slice(0, 10);
let server;
let closeDatabase;
let origin;

before(async () => {
  process.env.NODE_ENV = 'test';
  delete process.env.APP_URL;
  delete process.env.RESEND_API_KEY;
  delete process.env.MAIL_FROM;
  closeDatabase = await openTestDatabase(dbName);
  await Promise.all(databaseModels.map((model) => model.init()));
});

beforeEach(async () => {
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  server = undefined;
});

after(async () => {
  await closeDatabase?.();
});

test('database connections require a PostgreSQL URL', async () => {
  await assert.rejects(connectDatabase('invalid://database'), /requires a PostgreSQL connection string/);
});

class Client {
  async request(path, expected, method = 'GET', body) {
    const headers = {};
    const cookies = [this.cookie, path.startsWith('/auth/google/') && this.googleCookie].filter(Boolean);
    if (cookies.length) headers.Cookie = cookies.join('; ');
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const result = await fetch(`${origin}/api${path}`, {
      method, headers, redirect: 'manual', body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const header of result.headers.getSetCookie()) {
      const [cookie] = header.split(';');
      if (cookie.startsWith('burnrate_session=')) this.cookie = cookie;
      if (cookie.startsWith('burnrate_google=')) this.googleCookie = cookie;
    }
    const json = result.headers.get('content-type')?.includes('application/json') ? await result.json() : null;
    assert.equal(result.status, expected, json?.message);
    return json ?? result;
  }
}

function mockIdentityProvider(kid) {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return {
    keys: () => Response.json({ keys: [jwk] }, { headers: { 'Cache-Control': 'max-age=0' } }),
    token: (claims, tampered = false) => {
      const iat = Math.floor(Date.now() / 1000);
      const value = `${encode({ alg: 'RS256', kid })}.${encode({ iat, exp: iat + 180, ...claims })}`;
      const signature = sign('RSA-SHA256', Buffer.from(value), privateKey);
      if (tampered) signature[0] ^= 1;
      return Response.json({ id_token: `${value}.${signature.toString('base64url')}` });
    },
  };
}

test('authentication stores versioned legal evidence only for a verified account', async () => {
  const browser = new Client();
  const email = 'legal-evidence@example.test';
  const credentials = { email, password };
  const details = { ...credentials, company: 'Legal evidence', name: 'Legal evidence' };

  assert.equal((await browser.request('/auth/register', 400, 'POST', details)).code, 'LEGAL_AGREEMENT_REQUIRED');
  assert.equal((await browser.request('/auth/login', 400, 'POST', credentials)).code, 'LEGAL_AGREEMENT_REQUIRED');
  assert.equal((await browser.request('/auth/register', 409, 'POST', {
    ...details, legalAgreement: { accepted: true, versions: {} },
  })).code, 'LEGAL_AGREEMENT_CHANGED');

  const { legalVersions } = await browser.request('/auth/options', 200);
  const legalAgreement = { accepted: true, versions: legalVersions };
  const { link } = await browser.request('/auth/register', 201, 'POST', { ...details, legalAgreement });
  const pending = await PendingSignup.findOne({ email }).lean();
  assert.match(pending.legalAgreement.acceptedAtIst, /[+]05:30$/);
  assert.equal(await LegalAcceptance.countDocuments({ 'evidence.accountEmail': email }), 0);
  await browser.request('/auth/verify', 200, 'POST', { token: linkToken(link), password });
  const user = await User.findOne({ email });
  await browser.request('/auth/login', 401, 'POST', { ...credentials, password: 'wrong-password', legalAgreement });
  await browser.request('/auth/login', 200, 'POST', { ...credentials, legalAgreement });
  const evidence = await LegalAcceptance.find({ user: user._id }).lean();
  assert.equal(evidence.length, 4);
  const signups = evidence.filter((row) => row.evidence.source === 'email-signup');
  assert.equal(signups.length, 2);
  assert.equal(signups[0].evidence.agreementId, signups[1].evidence.agreementId);
  for (const row of evidence) {
    assert.equal(row.version, legalVersions[row.document]);
    assert.equal(+new Date(row.evidence.acceptedAtIst), +new Date(row.acceptedAt));
    assert.equal(row.evidence.action, row.document === 'privacy-policy' ? 'acknowledged' : 'accepted');
    assert.ok(row.evidence.body.length > 1000);
  }
  assert.equal(new Date(signups[0].acceptedAt).toISOString(), pending.legalAgreement.acceptedAt);
});

const linkToken = (link) => new URL(link).hash.split('=')[1];
const requestLogin = (client, email, status = 200) => client.request('/auth/login', status, 'POST', { legalAgreement: testLegalAgreement, email, password });

async function register(name) {
  const client = new Client();
  const email = `${name.toLowerCase()}@example.test`;
  const registration = await client.request('/auth/register', 201, 'POST', { legalAgreement: testLegalAgreement, company: name, name, email, password });
  assert.equal(registration.delivered, false);
  assert.equal((await requestLogin(client, email, 403)).code, 'UNVERIFIED');
  const resent = await client.request('/auth/resend', 200, 'POST', { email, password });
  await client.request('/auth/verify', 400, 'POST', { token: linkToken(registration.link), password });
  const verification = { token: linkToken(resent.link), password };
  await client.request('/auth/verify', 200, 'POST', verification);
  await client.request('/auth/verify', 400, 'POST', verification);
  await requestLogin(client, email);
  return client;
}

async function clientFor(company, name, role) {
  const user = await User.create({ company: company._id, name, email: `${name}@example.test`, role, verified: true });
  const value = token();
  await Session.create({ user: user._id, digest: digest(value), expiresAt: new Date(Date.now() + 60_000) });
  const client = new Client();
  client.cookie = `burnrate_session=${value}`;
  return client;
}

test('new users can dismiss their workspace tour without affecting other accounts', async () => {
  const owner = await register('TourOwner');
  const { user, company } = await owner.request('/auth/me', 200);
  assert.equal(user.workspaceTourPending, true);

  const existing = await clientFor({ _id: company.id }, 'tour-existing', 'viewer');
  assert.equal((await existing.request('/auth/me', 200)).user.workspaceTourPending, undefined);
  await new Client().request('/auth/workspace-tour', 401, 'POST');
  await existing.request('/auth/workspace-tour', 204, 'POST');
  assert.equal((await owner.request('/auth/me', 200)).user.workspaceTourPending, true);

  await owner.request('/auth/workspace-tour', 204, 'POST');
  await owner.request('/auth/workspace-tour', 204, 'POST');
  const returning = await requestLogin(new Client(), 'tourowner@example.test');
  assert.equal(returning.user.workspaceTourPending, undefined);
});

test('native and browser sessions share a workspace while keeping their credentials separate', async () => {
  const browser = await register('MobileOwner');
  const previous = process.env.BURNRATE_NATIVE_ENABLED;
  process.env.BURNRATE_NATIVE_ENABLED = 'true';
  try {
    const webAccount = await browser.request('/auth/me', 200);
    const appOrigin = 'capacitor://localhost';
    const preflight = await fetch(`${origin}/api/auth/login`, { method: 'OPTIONS', headers: {
      Origin: appOrigin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,authorization',
    } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), appOrigin);
    assert.equal(preflight.headers.get('Access-Control-Allow-Credentials'), null);
    const login = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { Origin: appOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'mobileowner@example.test', password, legalAgreement: testLegalAgreement }) });
    assert.equal(login.status, 200);
    assert.equal(login.headers.get('Set-Cookie'), null);
    const authorization = `Bearer ${login.headers.get('X-BurnRate-Session')}`;
    assert.match(authorization, /^Bearer brn_[a-f0-9]{64}$/);
    assert.equal((await login.json()).company.id, webAccount.company.id);
    const request = (path, { headers, ...options } = {}) => fetch(`${origin}/api${path}`, {
      ...options, headers: { Origin: 'https://localhost', Authorization: authorization, ...headers },
    });
    assert.equal((await request('/auth/me')).status, 200);
    const entry = await request('/transactions', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'expense', date, description: 'From Android', category: 'Software', amount: 42 }) });
    assert.equal(entry.status, 201, JSON.stringify(await entry.json()));
    assert.ok((await browser.request('/transactions', 200)).records.some(({ description }) => description === 'From Android'));
    assert.equal((await request('/auth/me', { headers: { Origin: 'https://other.example' } })).status, 401);
    assert.equal((await request('/auth/me', { headers: { Authorization: '', Cookie: browser.cookie } })).status, 401);
    assert.equal((await request('/billing/checkout', { method: 'POST' })).status, 403);
    assert.equal((await request('/auth/logout', { method: 'POST' })).status, 204);
    assert.equal((await request('/auth/me')).status, 401);
    await browser.request('/auth/me', 200);
  } finally {
    if (previous === undefined) delete process.env.BURNRATE_NATIVE_ENABLED;
    else process.env.BURNRATE_NATIVE_ENABLED = previous;
  }
});

test('isolated demo returns historical runway and a seeded ledger', async () => {
  const demo = new Client();
  await demo.request('/auth/demo', 201, 'POST', {});
  await demo.request('/integrations/ai/openai/mcp', 403, 'POST');
  const summary = await demo.request('/analytics', 200);
  assert.equal(summary.current.expense, 4825000);
  assert.equal(summary.cash.balance, 28450000);
  assert.equal(summary.forecast.historyMonths, 3);
  assert.ok(summary.forecast.months >= 9 && summary.forecast.months <= 10);
  assert.equal((await demo.request('/transactions?size=3', 200)).records.length, 3);
});

test('workspace categories flow through transactions, imports, bank reviews and analytics', async () => {
  const company = await Company.create({ name: 'Workspace categories', currency: 'INR' });
  const owner = await clientFor(company, 'categories-owner', 'admin');
  const viewer = await clientFor(company, 'categories-viewer', 'viewer');
  const change = (action, fields = {}) => owner.request('/company/categories', 200, 'PATCH', { type: 'expense', action, ...fields });
  const fiscal = fiscalPeriod(businessDay(company));
  const day = dateKey(fiscal.day);
  const expense = { date: day, type: 'expense', category: 'Field research', amount: '25', description: 'Site visit' };
  await viewer.request('/company/categories', 403, 'PATCH', { type: 'expense', action: 'add', name: expense.category });
  await change('mode', { mode: 'custom' });
  await change('add', { name: expense.category });
  await owner.request('/company/categories', 200, 'PATCH', { type: 'income', action: 'add', name: 'Research grants' });
  await owner.request('/transactions', 400, 'POST', { ...expense, category: 'Travel' });
  const recorded = await owner.request('/transactions', 201, 'POST', expense);
  await owner.request('/transactions', 201, 'POST', { ...expense, type: 'income', category: 'Research grants' });
  const csv = `description,category,date,amount,type\nSurvey tools,Field research,${day},10,expense`;
  assert.equal((await owner.request('/transactions/import', 200, 'POST', { csv })).imported, 1);

  const account = await owner.request('/bank/accounts', 201, 'POST', {
    bankName: 'HDFC Bank', name: 'Operating', accountNumber: '00123456789', ifsc: 'hdfc0001234',
  });
  assert.equal(account.bankName, 'HDFC Bank');
  assert.equal(account.accountLastFour, '6789');
  assert.equal(account.accountNumber, undefined);
  assert.equal(account.ifsc, 'HDFC0001234');
  await owner.request('/bank/accounts', 201, 'POST', { bankName: 'HDFC Bank', name: 'Reserve' });
  await owner.request('/bank/accounts', 400, 'POST', { bankName: 'HDFC Bank', name: 'Invalid branch', ifsc: 'ABC' });
  await BankReview.create({ company: company._id, account: account.id, key: 'category-review',
    entry: { ...expense, date: new Date(day), cents: 2500 } });

  await change('rename', { current: expense.category, name: 'Fieldwork' });
  assert.equal((await owner.request('/transactions/import', 200, 'POST', { csv })).skipped, 1);
  assert.equal((await owner.request('/bank', 200)).accounts[0].pending[0].category, 'Fieldwork');
  const analytics = await owner.request(`/analytics?fiscalYear=${fiscal.year}`, 200);
  assert.deepEqual(analytics.categories.map(({ name, cents }) => ({ name, cents })), [{ name: 'Fieldwork', cents: 3500 }]);
  assert.ok(analytics.transactionCategories.some(({ name }) => name === 'Research grants'));
  await change('archive', { current: 'Fieldwork' });
  await owner.request('/transactions', 400, 'POST', { ...expense, category: 'Fieldwork' });
  assert.equal((await owner.request('/transactions/import', 200, 'POST', { csv })).skipped, 1);
  await owner.request('/transactions/import', 400, 'POST', { csv: csv.replace('Survey tools', 'New survey tools') });
  await owner.request(`/transactions/${recorded.id}`, 200, 'PATCH', { ...expense, category: 'Fieldwork', notes: 'Existing category retained' });
  await change('restore', { current: 'Fieldwork' });
  await owner.request('/transactions', 201, 'POST', { ...expense, category: 'Fieldwork' });

  const defaults = await change('mode', { mode: 'default' });
  assert.equal(defaults.company.transactionCategories.expense.mode, 'default');
  assert.equal(defaults.company.transactionCategories.income.mode, 'custom');
  assert.ok(defaults.company.transactionCategories.expense.custom.some(({ name }) => name === 'Fieldwork'));
  await owner.request('/transactions', 400, 'POST', { ...expense, category: 'Fieldwork' });
  await owner.request('/transactions/import', 400, 'POST', { csv: csv.replace('Survey tools', 'Another field visit') });
  await owner.request(`/transactions/${recorded.id}`, 200, 'PATCH', { ...expense, category: 'Fieldwork', notes: 'Retained in Default' });
  await owner.request('/transactions', 201, 'POST', { ...expense, category: 'Travel' });
  await owner.request('/transactions', 201, 'POST', { ...expense, type: 'income', category: 'Research grants' });
  await change('mode', { mode: 'custom' });
  await owner.request('/transactions', 400, 'POST', { ...expense, category: 'Travel' });
  await owner.request('/transactions', 201, 'POST', { ...expense, category: 'Fieldwork' });
});

test('fiscal views scope the ledger, cash movement, trends and reports at the April boundary', async () => {
  const company = await Company.create({ name: 'Fiscal boundary', currency: 'INR' });
  const owner = await clientFor(company, 'fiscal-owner', 'admin');
  const { year } = fiscalPeriod(businessDay(company));
  const march = `${year}-03-31`;
  const april = `${year}-04-01`;
  await Entry.insertMany([
    { company: company._id, date: new Date(march), type: 'income', category: 'Services', cents: 10_000, description: 'March receipt' },
    { company: company._id, date: new Date(april), type: 'expense', category: 'Payroll', cents: 3000, description: 'April expense' },
  ]);
  const result = await summarize(company, 12, new Date(`${april}T12:00:00Z`), true, false, fiscalPeriod(new Date(april)));
  assert.deepEqual(result.fiscalTotals, { income: 0, expense: 3000, count: 1 });
  assert.equal(result.previous.income, 0);
  assert.equal(result.cash.balance, 7000);
  assert.equal(result.cash.ledger.balance, -3000);
  assert.deepEqual(result.trend.map(({ month }) => month), [`${year}-04`]);
  assert.deepEqual(result.insights.recentMonths, []);
  assert.deepEqual(result.recentEntries.map(({ description }) => description), ['April expense']);
  assert.deepEqual(result.transactionCategories.map(({ name }) => name), ['Payroll']);
  const old = await owner.request(`/transactions?fiscalYear=${year - 1}&to=${april}`, 200);
  assert.deepEqual(old.records.map(({ date }) => date), [march]);
  const current = await owner.request(`/transactions?fiscalYear=${year}&from=${march}`, 200);
  assert.deepEqual(current.records.map(({ date }) => date), [april]);
  const quarters = await owner.request(`/analytics/quarters?count=4&fiscalYear=${year}`, 200);
  assert.equal(quarters.quarters[0].start, april);
  const report = await owner.request(`/reports/history?fiscalYear=${year - 1}`, 200);
  assert.deepEqual(report.months.map(({ firstDate }) => firstDate), [march]);
});

test('quarterly analytics covers full past quarters and respects the workspace business date', async () => {
  const company = await Company.create({ name: 'Quarterly analytics', currency: 'INR', timeZone: 'Asia/Kolkata' });
  const client = await clientFor(company, 'quarterly-viewer', 'viewer');
  const otherCompany = await Company.create({ name: 'Other quarterly data' });
  const expense = (day, cents, category, fields = {}) => ({
    company: company._id, date: new Date(day), cents, category, type: 'expense', description: 'Quarterly transaction', ...fields,
  });
  await Entry.insertMany([
    expense('2025-03-31', 9999, 'Software'),
    expense('2025-04-01', 1000, 'Software'),
    expense('2025-06-30', 2000, 'Software'),
    expense('2025-06-30', 4000, 'Operations', { excludeFromBurn: true }),
    expense('2025-06-30', 5000, fundingCategory, { type: 'income' }),
    expense('2025-07-01', 1500, 'Payroll'),
    expense('2025-07-01', 7500, 'Sales', { type: 'income' }),
    expense('2025-07-01', 9999, 'Software', { company: otherCompany._id }),
    expense('2025-07-01', 9999, 'Software', { deletedAt: new Date('2025-07-01') }),
    expense('2025-07-02', 9999, 'Software'),
  ]);

  const { quarters: [previous, current] } = await summarizeQuarters(company, 2, new Date('2025-06-30T20:00:00Z'));
  assert.deepEqual([previous.start, previous.end, previous.partial, previous.expense, previous.income],
    ['2025-04-01', '2025-06-30', false, 3000, 0]);
  assert.deepEqual(previous.categories.map(({ name, cents }) => [name, cents]), [['Software', 3000]]);
  assert.deepEqual(previous.transactionCategories.find(({ name }) => name === fundingCategory),
    { type: 'income', name: fundingCategory, cents: 5000, count: 1 });
  assert.equal(previous.transactionCategories.find(({ name }) => name === 'Operations').cents, 4000);
  assert.deepEqual([current.start, current.end, current.partial, current.expense, current.income],
    ['2025-07-01', '2025-07-01', true, 1500, 7500]);
  assert.deepEqual(current.categories.map(({ name, cents }) => [name, cents]), [['Payroll', 1500]]);

  assert.equal((await client.request('/analytics/quarters?count=4', 200)).quarters.length, 4);
  await client.request('/analytics/quarters?count=5', 400);
  await new Client().request('/analytics/quarters', 401);
});

test('transaction changes invalidate open workspace views and refresh the shared analytics snapshot', async () => {
  const company = await Company.create({ name: 'Live ledger' });
  const editor = await clientFor(company, 'live-editor', 'finance');
  const viewer = await clientFor(company, 'live-viewer', 'viewer');
  const other = await clientFor(await Company.create({ name: 'Other ledger' }), 'other-viewer', 'viewer');
  const path = '/transactions/changes';
  await new Client().request(path, 401);
  await other.request(`${path}?workspace=${company.id}`, 403);

  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5_000)]);
  const feed = await fetch(`${origin}/api${path}`, { headers: { Cookie: viewer.cookie }, signal });
  assert.equal(feed.status, 200);
  assert.match(feed.headers.get('content-type'), /^text\/event-stream/);
  const events = feed.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  async function nextEvent() {
    while (!buffer.includes('\n\n')) {
      const { value, done } = await events.read();
      assert.equal(done, false);
      buffer += value;
    }
    const boundary = buffer.indexOf('\n\n');
    const event = buffer.slice(0, boundary);
    buffer = buffer.slice(boundary + 2);
    return event;
  }

  try {
    assert.match(await nextEvent(), /^retry:/);
    const snapshot = () => viewer.request('/analytics?months=6', 200);
    assert.deepEqual((await snapshot()).recent, []);
    const expense = { date, description: 'Cloud hosting', amount: '50', type: 'expense', category: 'Infrastructure' };
    const saved = await editor.request('/transactions', 201, 'POST', expense);
    assert.equal(await nextEvent(), 'event: ledger\ndata: changed');
    const added = await snapshot();
    assert.equal(added.recent[0].id, saved.id);
    assert.equal(added.current.expense, saved.cents);
    assert.deepEqual(added.periodExpenses, [{ name: 'Infrastructure', cents: 5000 }]);

    await editor.request(`/transactions/${saved.id}`, 200, 'PATCH', { ...expense, amount: '75', excludeFromBurn: true });
    assert.match(await nextEvent(), /^event: ledger/);
    const edited = await snapshot();
    assert.equal(edited.recent[0].cents, 7500);
    assert.equal(edited.cash.ledger.expense, 7500);
    assert.deepEqual(edited.periodExpenses, []);

    const earlier = monthStart(now, -4).toISOString().slice(0, 10);
    const csv = `description,category,date,amount,type\nOps,Operations,${earlier},125,expense\n`;
    assert.equal((await editor.request('/transactions/import', 200, 'POST', { csv })).imported, 1);
    assert.match(await nextEvent(), /^event: ledger/);
    assert.deepEqual((await snapshot()).periodExpenses, [{ name: 'Operations', cents: 12500 }]);
    assert.deepEqual((await viewer.request('/analytics?months=3', 200)).periodExpenses, []);

    await editor.request('/transactions/import/bank', 200, 'POST', { records: [{ date, description: 'Client invoice', amount: '200', type: 'income', category: 'Sales' }] });
    assert.match(await nextEvent(), /^event: ledger/);
    assert.equal((await snapshot()).current.income, 20000);

    await editor.request(`/transactions/${saved.id}`, 204, 'DELETE');
    assert.match(await nextEvent(), /^event: ledger/);
    const deleted = await snapshot();
    assert.equal(deleted.cash.ledger.expense, 12500);
    assert.ok(deleted.recent.every((record) => record.id !== saved.id));
  } finally {
    controller.abort();
    await events.cancel().catch(() => {});
  }
});

test('verification, tenant boundaries, roles, ledger, CSV, runway, alerts and exports', async () => {
  const admin = await register('Studio');
  const outsider = await register('Separate');
  const expense = { description: 'Hosting + storage', category: 'Infrastructure', type: 'expense', amount: '450.10', date };
  await admin.request('/company', 200, 'PATCH', { cash: '3000', cashAsOf: date, threshold: 6 });
  const early = await admin.request('/analytics', 200);
  assert.equal(early.forecast.status, 'insufficient');
  const added = await admin.request('/transactions', 201, 'POST', expense);
  assert.equal(added.cents, 45010);
  const edited = await admin.request(`/transactions/${added.id}`, 200, 'PATCH', { ...expense, amount: '325.15' });
  assert.equal(edited.cents, 32515);
  await outsider.request(`/transactions/${added.id}`, 404, 'PATCH', expense);
  await outsider.request(`/transactions/${added.id}`, 404, 'DELETE');
  assert.equal((await outsider.request('/transactions', 200)).total, 0);
  assert.equal((await admin.request('/transactions?q=%2B', 200)).total, 1);

  const previousMonth = monthStart(now, -1).toISOString().slice(0, 10);
  const csv = `description,category,date,amount,type\nSubscription,Sales,${date},100.50,income\nPayroll,Payroll,${previousMonth},1000,expense\nConsulting,Services,${previousMonth},500,income\n`;
  await admin.request('/transactions/import', 400, 'POST', { csv: csv + `Bad entry,Wrong,${date},17,expense\n` });
  assert.equal((await admin.request('/transactions', 200)).total, 1);
  const results = await Promise.all([
    admin.request('/transactions/import', 200, 'POST', { csv }),
    admin.request('/transactions/import', 200, 'POST', { csv }),
  ]);
  assert.equal(results.reduce((total, result) => total + result.imported, 0), 3);
  assert.equal(results.reduce((total, result) => total + result.skipped, 0), 3);
  assert.equal((await admin.request('/transactions?type=income&size=1', 200)).total, 2);

  const summary = await admin.request('/analytics?months=3', 200);
  assert.equal(summary.current.net, 22465);
  assert.equal(summary.forecast.months, 6);
  assert.deepEqual(summary.forecast.target, { months: 6, gap: 0 });
  assert.equal(summary.forecast.historyMonths, 1);
  assert.ok(summary.scenarios[0].months < summary.forecast.months);
  assert.ok(summary.scenarios[2].months > summary.forecast.months);
  assert.deepEqual(summary.alerts, []);
  await admin.request('/company', 200, 'PATCH', { threshold: 7 });
  assert.equal((await admin.request('/alerts', 200)).alerts[0].id, 'runway');

  const invitation = await admin.request('/team/invite', 201, 'POST', { email: 'viewer@example.test', role: 'viewer' });
  const viewer = new Client();
  const joined = await viewer.request('/auth/invitation', 200, 'POST', { legalAgreement: testLegalAgreement, token: linkToken(invitation.link), name: 'Viewer', password });
  assert.equal(joined.user.role, 'viewer');
  await viewer.request('/transactions', 403, 'POST', expense);
  await viewer.request('/transactions/import/bank', 403, 'POST', { records: [] });
  await viewer.request('/company', 403, 'PATCH', { threshold: 8 });
  await viewer.request('/team', 403);
  assert.equal((await viewer.request('/transactions', 200)).total, 4);

  const pdf = await viewer.request('/reports/pdf?months=12', 200);
  assert.match(pdf.headers.get('content-type'), /^application\/pdf/);
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  const file = await viewer.request('/reports/xlsx', 200);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await file.arrayBuffer()));
  assert.deepEqual(workbook.worksheets.map(({ name }) => name), ['Summary', 'Monthly trend', 'Category breakdown', 'Transactions']);
  const exportSummary = workbook.getWorksheet('Summary');
  assert.equal(exportSummary.getCell('B7').value, 3000);
  assert.equal(exportSummary.getCell('B8').value, 3000);
  assert.equal(exportSummary.getCell('B8').font.color.argb, 'FF17634A');
  assert.equal(exportSummary.getCell('B9').value, -224.65);
  assert.equal(exportSummary.getCell('B9').font.color.argb, 'FFA2312B');

  await admin.request(`/team/${joined.user.id}`, 200, 'PATCH', { role: 'finance' });
  const financeEntry = await viewer.request('/transactions', 201, 'POST', expense);
  await viewer.request(`/transactions/${financeEntry.id}`, 204, 'DELETE');
  await admin.request(`/team/${joined.user.id}`, 204, 'DELETE');
  await viewer.request('/auth/me', 401);
  await admin.request('/auth/logout', 204, 'POST');
  await admin.request('/auth/me', 401);
});

test('reviewed bank transactions are validated together, imported once and recorded in the ledger activity', async () => {
  const owner = await register('BankImport');
  const endpoint = '/transactions/import/bank';
  const fee = { type: 'expense', description: 'Statement fee', amount: '15.25', date };
  const payment = { type: 'income', description: 'Statement deposit', amount: '200.00', date, notes: 'Reference 0012', category: 'Sales' };
  const transfer = { type: 'expense', description: 'Transfer between our accounts', amount: '50.00', date };
  const funding = { type: 'income', description: 'Loan proceeds', amount: '100.00', date: '2020-01-02' };
  await owner.request(endpoint, 400, 'POST', { records: [fee, { ...payment, amount: '-200.00' }] });
  await owner.request(endpoint, 400, 'POST', { records: [fee, { ...payment, category: 'Travel' }] });
  assert.equal((await owner.request('/transactions', 200)).total, 0);
  const records = [fee, payment, fee, transfer, funding];
  const results = await Promise.all([1, 2].map(() => owner.request(endpoint, 200, 'POST', { records })));
  assert.equal(results.reduce((count, result) => count + result.imported, 0), 5);
  assert.equal(results.reduce((count, result) => count + result.skipped, 0), 5);
  assert.deepEqual(await owner.request(endpoint, 200, 'POST', { records: [{ ...fee, category: 'Operations' }, ...records.slice(1)] }), { imported: 0, skipped: 5 });
  const ledger = await owner.request('/transactions', 200);
  assert.deepEqual(ledger.totals, { income: 20000, expense: 3050, netChange: 16950 });
  assert.equal(ledger.cashMovement, 21950);
  assert.equal(ledger.records.filter(({ category }) => category === 'Bank fees').length, 2);
  const deposit = ledger.records.find(({ description }) => description === payment.description);
  assert.equal(deposit.category, 'Sales');
  assert.equal(deposit.notes, payment.notes);
  assert.ok(ledger.records.find(({ category }) => category === transferCategory).excludeFromBurn);
  const analytics = await owner.request('/analytics?months=3', 200);
  assert.equal(analytics.current.expense, 3050);
  assert.equal(analytics.cash.ledger.balance, 21950);
  assert.deepEqual(analytics.categories.map(({ name, cents }) => [name, cents]), [['Bank fees', 3050]]);
  assert.deepEqual(analytics.transactionCategories.sort((a, b) => a.name.localeCompare(b.name)), [
    { type: 'expense', name: 'Bank fees', cents: 3050, count: 2 },
    { type: 'income', name: fundingCategory, cents: 10000, count: 1 },
    { type: 'expense', name: transferCategory, cents: 5000, count: 1 },
    { type: 'income', name: 'Sales', cents: 20000, count: 1 },
  ]);
  const { activity } = await owner.request('/transactions/activity', 200);
  assert.equal(activity.length, 5);
  assert.ok(activity.every(({ action, by }) => action === 'imported' && by.name === 'BankImport'));

  const legacy = { type: 'expense', description: 'AWS hosting', amount: '45.00', date };
  const csv = `description,category,date,amount,type\n${legacy.description},Other,${date},${legacy.amount},expense\n`;
  await owner.request('/transactions/import', 200, 'POST', { csv });
  assert.deepEqual(await owner.request(endpoint, 200, 'POST', { records: [legacy] }), { imported: 0, skipped: 1 });
});

test('cash reflects ledger changes after a closing date and totals span filtered pages', async () => {
  const admin = await register('Reconciliation');
  const closingDate = new Date(+now - 86_400_000).toISOString().slice(0, 10);
  const income = { description: 'Client payment', category: 'Sales', amount: '120', date, type: 'income' };
  const expense = { description: 'Hosting', category: 'Infrastructure', amount: '35', date, type: 'expense' };
  const savedIncome = await admin.request('/transactions', 201, 'POST', income);
  const savedExpense = await admin.request('/transactions', 201, 'POST', expense);
  const initial = await admin.request('/analytics', 200);
  assert.equal(initial.cash.reconciledAsOf, null);
  assert.equal(initial.cash.balance, 8500);
  assert.deepEqual(initial.cash.ledger, { income: 12000, expense: 3500, balance: 8500 });

  const ledger = await admin.request('/transactions?size=1', 200);
  assert.equal(ledger.records.length, 1);
  assert.equal(ledger.total, 2);
  assert.deepEqual(ledger.totals, { income: 12000, expense: 3500, netChange: 8500 });
  assert.deepEqual((await admin.request('/transactions?type=expense&size=1', 200)).totals, {
    expense: 3500, income: 0, netChange: -3500,
  });

  await admin.request('/company', 200, 'PATCH', { cash: '1000', cashAsOf: closingDate });
  await admin.request('/transactions', 201, 'POST', { ...expense, description: 'Already reconciled', amount: '200', date: closingDate });
  const reconciled = (await admin.request('/analytics', 200)).cash;
  assert.equal(reconciled.balance, 108500);
  assert.deepEqual(reconciled.ledger, { income: 12000, expense: 23500, balance: -11500 });

  const csv = `description,category,date,amount\nService fee,Operations,${date},25`;
  await admin.request('/transactions/import', 200, 'POST', { csv });
  await admin.request('/transactions/import', 200, 'POST', { csv });
  const imported = (await admin.request('/analytics', 200)).cash;
  assert.equal(imported.balance, 106000);
  assert.equal(imported.ledger.balance, -14000);

  const edit = { ...expense, amount: '120' };
  await admin.request(`/transactions/${savedIncome.id}`, 200, 'PATCH', edit);
  assert.equal((await admin.request('/analytics', 200)).cash.balance, 82000);
  await admin.request(`/transactions/${savedIncome.id}`, 200, 'PATCH', { ...edit, date: closingDate });
  assert.equal((await admin.request('/analytics', 200)).cash.balance, 94000);
  await admin.request(`/transactions/${savedExpense.id}`, 204, 'DELETE');
  const deleted = (await admin.request('/analytics', 200)).cash;
  assert.equal(deleted.balance, 97500);
  assert.equal(deleted.ledger.balance, -34500);

  await admin.request('/company', 200, 'PATCH', { cash: '-50', cashAsOf: date });
  assert.equal((await admin.request('/analytics', 200)).cash.balance, -5000);
  const report = await admin.request('/reports/xlsx?months=1', 200);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(await report.arrayBuffer()));
  const summary = book.getWorksheet('Summary');
  assert.equal(summary.getCell('B8').value, -50);
  assert.equal(summary.getCell('B8').font.color.argb, 'FFA2312B');
  assert.equal(summary.getCell('B9').value, closingDate.slice(0, 7) === date.slice(0, 7) ? -345 : -25);
});

test('profile updates persist for the signed-in user, including a private photo', async () => {
  const member = await register('Profile');
  const guest = new Client();
  const jpeg = '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAQf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCaAKEX/9k=';
  const data = { name: 'Edited name', photo: `data:image/jpeg;base64,${jpeg}` };
  await guest.request('/auth/profile', 401, 'PATCH', data);
  await member.request('/auth/profile', 400, 'PATCH', { ...data, photo: 'data:image/jpeg;base64,AAAA' });

  await member.request('/auth/profile', 400, 'PATCH', { name: data.name, phone: '123' });
  const { user } = await member.request('/auth/profile', 200, 'PATCH', { ...data, phone: '+91 98765 43210', role: 'viewer', email: 'other@example.test' });
  assert.equal(user.name, data.name);
  assert.equal(user.role, 'admin');
  assert.equal(user.email, 'profile@example.test');
  assert.equal(user.phone, '+919876543210');
  assert.ok(user.photoUpdatedAt);
  assert.equal(user.photo, undefined);
  assert.deepEqual((await member.request('/auth/me', 200)).user, user);
  await guest.request('/auth/profile/photo', 401);
  const photo = await member.request('/auth/profile/photo', 200);
  assert.equal(photo.headers.get('content-type'), 'image/jpeg');
  assert.equal(Buffer.from(await photo.arrayBuffer()).toString('base64'), jpeg);
  const removed = await member.request('/auth/profile', 200, 'PATCH', { name: data.name, photo: null });
  assert.equal(removed.user.photoUpdatedAt, null);
  await member.request('/auth/profile/photo', 404);

  const email = 'updated-profile@example.test';
  await guest.request('/auth/profile/email', 401, 'POST', { email });
  const request = await member.request('/auth/profile/email', 200, 'POST', { email });
  assert.equal((await member.request('/auth/me', 200)).user.pendingEmail, email);
  const firstToken = linkToken(request.link);
  const next = await guest.request('/auth/profile/email/confirm', 200, 'POST', { token: firstToken });
  assert.equal(next.status, 'verify-new');
  assert.equal((await member.request('/auth/me', 200)).user.email, 'profile@example.test');
  await guest.request('/auth/profile/email/confirm', 400, 'POST', { token: firstToken });
  const nextToken = linkToken(next.link);
  assert.equal((await guest.request('/auth/profile/email/confirm', 200, 'POST', { token: nextToken })).status, 'changed');
  assert.equal((await member.request('/auth/me', 200)).user.email, email);
  await guest.request('/auth/profile/email/confirm', 400, 'POST', { token: nextToken });
  await requestLogin(new Client(), 'profile@example.test', 401);
  await requestLogin(new Client(), email);
});

test('Google authorization binds to the browser, creates a workspace, and links an existing profile', async (t) => {
  const config = { APP_URL: origin, GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret' };
  const previous = Object.fromEntries(Object.keys(config).map((key) => [key, process.env[key]]));
  Object.assign(process.env, config);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const googleUser = new Client();
  const stranger = new Client();
  const provider = mockIdentityProvider('google-test');
  let claims;
  let authorization;
  let tampered = false;
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url, options) => {
    if (url === 'https://www.googleapis.com/oauth2/v3/certs') return provider.keys();
    if (url !== 'https://oauth2.googleapis.com/token') return realFetch(url, options);
    assert.equal(options.body.get('redirect_uri'), `${origin}/api/auth/google/callback`);
    assert.equal(options.body.get('client_id'), config.GOOGLE_CLIENT_ID);
    assert.equal(createHash('sha256').update(options.body.get('code_verifier')).digest('base64url'), authorization.searchParams.get('code_challenge'));
    return provider.token({
      iss: 'https://accounts.google.com', aud: config.GOOGLE_CLIENT_ID,
      nonce: authorization.searchParams.get('nonce'), email_verified: true, ...claims,
    }, tampered);
  });
  const start = async (client, mode = 'start', body) => {
    authorization = new URL((await client.request(`/auth/google/${mode}`, 200, 'POST', mode === 'start' ? { ...body, legalAgreement: testLegalAgreement } : body)).url);
    assert.equal(authorization.origin, 'https://accounts.google.com');
    assert.notEqual(authorization.searchParams.get('state'), client.googleCookie.split('=')[1]);
    assert.equal(authorization.searchParams.get('prompt'), mode === 'link' ? 'select_account' : null);
    return `/auth/google/callback?code=fake-code&state=${authorization.searchParams.get('state')}`;
  };
  const callback = async (client, path, redirect) => {
    const response = await client.request(path, 303);
    assert.equal(response.headers.get('location'), `/#${redirect}`);
  };

  assert.equal((await googleUser.request('/auth/options', 200)).googleEnabled, true);
  claims = { sub: 'new-google-user', email: 'google-new@gmail.com', name: 'Google New', nonce: 'wrong' };
  await callback(googleUser, await start(googleUser), 'login=google-failed');
  delete claims.nonce;
  tampered = true;
  await callback(googleUser, await start(googleUser), 'login=google-failed');
  await googleUser.request('/auth/me', 401);
  tampered = false;
  const signupCallback = await start(googleUser);
  await callback(stranger, signupCallback, 'login=google-failed');
  await callback(googleUser, signupCallback, 'google-setup');
  await callback(googleUser, signupCallback, 'login=google-failed');
  assert.deepEqual(await googleUser.request('/auth/google/setup', 200), { email: claims.email, name: claims.name });

  const workspace = { name: 'New Google Owner', company: 'Google Workspace', currency: 'INR' };
  const created = await googleUser.request('/auth/google/setup', 201, 'POST', { ...workspace, legalAgreement: testLegalAgreement });
  assert.equal(created.user.googleLinked, true);
  assert.equal(created.company.currency, 'INR');
  await googleUser.request('/auth/google/setup', 401, 'POST', { ...workspace, legalAgreement: testLegalAgreement });
  await googleUser.request('/auth/logout', 204, 'POST');
  claims.email = 'renamed-google-account@gmail.com';
  await callback(googleUser, await start(googleUser), 'overview');
  assert.equal((await googleUser.request('/auth/me', 200)).user.id, created.user.id);

  const member = await register('GoogleLink');
  const existing = (await member.request('/auth/me', 200)).user;
  claims = { sub: 'existing-google-user', email: existing.email };
  await callback(stranger, await start(stranger), 'login=google-link');
  claims.email = 'different@example.test';
  await callback(member, await start(member, 'link'), 'profile=google-email');
  claims.email = existing.email;
  await callback(member, await start(member, 'link'), 'profile=google-connected');
  const authenticated = (await member.request('/auth/me', 200)).user;
  assert.equal(authenticated.googleLinked, true);
  await member.request('/auth/logout', 204, 'POST');
  await callback(member, await start(member), 'overview');
  assert.equal((await member.request('/auth/me', 200)).user.id, existing.id);

  const trialUser = new Client();
  const trial = { plan: 'team', cycle: 'yearly' };
  claims = { sub: 'trial-google-user', email: 'google-trial@gmail.com', name: 'Google Trial' };
  await callback(trialUser, await start(trialUser, 'start', { trial }), 'google-setup');
  assert.deepEqual((await trialUser.request('/auth/google/setup', 200)).trial, trial);
  const account = await trialUser.request('/auth/google/setup', 201, 'POST', { legalAgreement: testLegalAgreement, name: claims.name });
  assert.equal(account.company, null);
  assert.equal(account.user.phone, undefined);
});

test('forecast distinguishes break-even, cash-positive, depleted, and insufficient history', () => {
  assert.equal(project(10000, null, now).status, 'insufficient');
  assert.equal(project(10000, { expense: 1000, income: 1000 }, now).status, 'balanced');
  assert.equal(project(0, { expense: 1000, income: 1500 }, now).status, 'cash-positive');
  assert.equal(project(0, { expense: 1000, income: 500 }, now).months, 0);
  assert.equal(project(-500, { expense: 1000, income: 500 }, now).status, 'depleted');
});

test('an email owner can reclaim an unverified registration and reset their password once', async () => {
  const person = new Client();
  const email = 'recoverable@example.test';
  const staleWorkspace = await Company.create({ name: 'Stale signup' });
  await User.create({ company: staleWorkspace._id, email, role: 'admin', name: 'Unverified', password: await hashPassword('unverified-passphrase') });
  const signup = await person.request('/auth/register', 201, 'POST', { legalAgreement: testLegalAgreement, email, name: 'Verified owner', company: 'New workspace', password });
  const chosen = 'new-owner-passphrase';
  await person.request('/auth/verify', 200, 'POST', { token: linkToken(signup.link), password: chosen });
  await requestLogin(person, email, 401);
  const first = await person.request('/auth/login', 200, 'POST', { legalAgreement: testLegalAgreement, email, password: chosen });
  assert.equal(first.company.name, 'New workspace');
  const originalSession = person.cookie;
  assert.deepEqual(await person.request('/auth/forgot', 202, 'POST', { email: 'absent@example.test' }), { delivered: true });
  const recovery = await person.request('/auth/forgot', 202, 'POST', { email });
  const newPass = 'replacement-passphrase';
  const reset = { token: linkToken(recovery.link), password: newPass };
  await person.request('/auth/reset', 200, 'POST', reset);
  await person.request('/auth/reset', 400, 'POST', reset);
  person.cookie = originalSession;
  await person.request('/auth/me', 401);
  await person.request('/auth/login', 401, 'POST', { legalAgreement: testLegalAgreement, email, password: chosen });
  await person.request('/auth/login', 200, 'POST', { legalAgreement: testLegalAgreement, email, password: newPass });
});

test('a signup sets its password once at verification and can sign in again from a fresh session', async () => {
  const signupClient = new Client();
  const email = 'returning@example.test';
  const { link } = await signupClient.request('/auth/register', 201, 'POST', { legalAgreement: testLegalAgreement, email, name: 'Returning user', company: 'Returning workspace' });
  const pending = await PendingSignup.findOne({ email }).lean();
  assert.ok(pending);
  assert.equal(pending.password, undefined);
  await requestLogin(signupClient, email, 401);

  const verification = { token: linkToken(link), password };
  const { verified, ...initialSession } = await signupClient.request('/auth/verify', 200, 'POST', verification);
  assert.equal(verified, true);
  assert.deepEqual(await signupClient.request('/auth/me', 200), initialSession);
  assert.equal((await User.findOne({ email }).lean()).password, undefined);
  const saved = await User.findOne({ email }).select('+password').lean();
  assert.match(saved.password, /^scrypt-v1:[a-f0-9]{32}:[a-f0-9]{128}$/);
  const original = await requestLogin(signupClient, email);
  await signupClient.request('/auth/logout', 204, 'POST');
  await signupClient.request('/auth/me', 401);

  const returning = new Client();
  const session = await requestLogin(returning, email.toUpperCase());
  assert.deepEqual(session, original);
  assert.deepEqual(await returning.request('/auth/me', 200), original);
});

test('failed registration rolls back the workspace and preserves the verification link in PostgreSQL', async (t) => {
  const email = 'retry-signup@example.test';
  const company = 'Retry signup workspace';
  const client = new Client();
  const { link } = await client.request('/auth/register', 201, 'POST', { legalAgreement: testLegalAgreement, email, name: 'Retry signup', company });
  const verification = { token: linkToken(link), password };
  const failedWrite = t.mock.method(User, 'findOneAndUpdate', async () => {
    throw new Error('Simulated account write failure');
  });
  try {
    await client.request('/auth/verify', 500, 'POST', verification);
    assert.equal(await Company.countDocuments({ name: company }), 0);
    assert.equal(await User.countDocuments({ email }), 0);
    assert.equal(await PendingSignup.countDocuments({ email }), 1);
  } finally {
    failedWrite.mock.restore();
  }
  const saved = await client.request('/auth/verify', 200, 'POST', verification);
  assert.equal(saved.company.name, company);
  assert.equal(await PendingSignup.countDocuments({ email }), 0);
});

test('a verified user with an older password hash can sign in and upgrades the saved hash', async () => {
  const company = await Company.create({ name: 'Older account' });
  const email = 'older-hash@example.test';
  const salt = '1'.repeat(32);
  const oldHash = `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
  const user = await User.create({ company: company._id, email, role: 'admin', verified: true, password: oldHash });
  await requestLogin(new Client(), email);
  assert.match((await User.findById(user._id).select('+password').lean()).password, /^scrypt-v1:/);
  await requestLogin(new Client(), email);
});

test('email registration stores provider outcomes without the message or verification link', async (t) => {
  process.env.RESEND_API_KEY = 'test-key';
  process.env.MAIL_FROM = 'BurnRate <burnrate@example.test>';
  t.after(() => {
    delete process.env.RESEND_API_KEY;
    delete process.env.MAIL_FROM;
  });
  const originalFetch = globalThis.fetch;
  const email = 'email-audit@example.test';
  let accepted = true;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url !== 'https://api.resend.com/emails') return originalFetch(url, init);
    assert.deepEqual(JSON.parse(init.body).to, [email]);
    return accepted ? Response.json({ id: 'test-provider-id' }) : new Response(null, { status: 422 });
  });
  const input = { email: email.toUpperCase(), name: 'Email audit', company: 'Email workspace', legalAgreement: testLegalAgreement };
  assert.deepEqual(await new Client().request('/auth/register', 201, 'POST', input), { delivered: true });
  accepted = false;
  await new Client().request('/auth/register', 502, 'POST', input);
  const attempts = await EmailDelivery.find({ recipient: email }).sort({ createdAt: 1, _id: 1 }).lean();
  assert.deepEqual(attempts.map(({ kind, status, providerStatus, providerId }) => ({ kind, status, providerStatus, providerId })), [
    { kind: 'verification', status: 'accepted', providerStatus: 200, providerId: 'test-provider-id' },
    { kind: 'verification', status: 'rejected', providerStatus: 422, providerId: undefined },
  ]);
  assert.ok(attempts.every((attempt) => !attempt.text && !attempt.link && !attempt.token));
  assert.equal(await PendingSignup.countDocuments({ email }), 2);
});

test('funding and exclusions adjust cash, repeated CSV rows survive, and edits and deletions are audited', async () => {
  const owner = await register('AuditFunding');
  const funding = await owner.request('/transactions', 201, 'POST', { date, type: 'income', description: 'Investor funds', category: fundingCategory, amount: '10000' });
  assert.equal(funding.excludeFromBurn, true);
  assert.equal(funding.createdBy.name, 'AuditFunding');
  const operating = { date, type: 'expense', description: 'Hosting', category: 'Infrastructure', amount: '200' };
  const expense = await owner.request('/transactions', 201, 'POST', operating);
  await owner.request('/transactions', 201, 'POST', { ...operating, description: 'One-off', excludeFromBurn: true });
  const stats = await owner.request('/analytics', 200);
  assert.equal(stats.cash.balance, 960000);
  assert.equal(stats.current.income, 0);
  assert.equal(stats.current.expense, 20000);
  assert.equal(stats.forecast.provisional, true);
  assert.ok(stats.forecast.months > 0);
  const csv = `description,category,date,amount\nRepeated fee,Operations,${date},10\nRepeated fee,Operations,${date},10`;
  assert.deepEqual(await owner.request('/transactions/import', 200, 'POST', { csv }), { imported: 2, skipped: 0 });
  assert.deepEqual(await owner.request('/transactions/import', 200, 'POST', { csv }), { imported: 0, skipped: 2 });
  assert.deepEqual(await owner.request('/transactions/import', 200, 'POST', { csv, batchId: 'separate-payments' }), { imported: 2, skipped: 0 });
  const edited = await owner.request(`/transactions/${expense.id}`, 200, 'PATCH', { ...operating, amount: '250' });
  assert.equal(edited.updatedBy.name, 'AuditFunding');
  await owner.request(`/transactions/${expense.id}`, 204, 'DELETE');
  const history = (await owner.request('/transactions/activity', 200)).activity.filter((item) => item.id === expense.id);
  assert.deepEqual(history.map((item) => item.action), ['deleted', 'edited', 'created']);
  assert.deepEqual(history[1].changes.cents, { before: 20000, after: 25000 });
  assert.equal((await owner.request('/transactions?q=Hosting', 200)).total, 0);
  const workbook = new ExcelJS.Workbook();
  const report = await owner.request('/reports/xlsx?months=all', 200);
  await workbook.xlsx.load(Buffer.from(await report.arrayBuffer()));
  assert.equal(workbook.getWorksheet('Summary').getCell('B14').value, 0);
  const ledger = workbook.getWorksheet('Transactions');
  const row = ledger.getColumn(2).values.findIndex((value) => value === 'Investor funds');
  assert.equal(ledger.getCell(`G${row}`).value, 'No');
});

test('India workspaces cross midnight and month-end locally and send one email per low-runway episode', async () => {
  const instant = new Date('2026-09-30T20:00:00Z');
  assert.equal(businessDay({ currency: 'INR' }, instant).toISOString(), '2026-10-01T00:00:00.000Z');
  assert.equal(new Intl.NumberFormat(moneyLocale('INR')).format(12345678), '1,23,45,678');
  const company = await Company.create({ name: 'India workspace', currency: 'INR', runwayEmail: true });
  const owner = await User.create({ company: company._id, email: 'runway-alert@example.test', name: 'Owner', role: 'admin', verified: true });
  await Company.updateOne({ _id: company._id }, { owner: owner._id });
  await Entry.create({ company: company._id, date: new Date('2026-10-01'), type: 'expense', category: 'Operations', cents: 1000, description: 'IST transaction' });
  const load = () => Company.findById(company._id).lean();
  assert.equal((await summarize(await load(), 3, instant)).current.expense, 1000);
  const deliveries = [];
  const send = async (...args) => { deliveries.push(args); };
  const workspace = await load();
  await Promise.all([checkRunwayEmail(workspace, send, instant), checkRunwayEmail(workspace, send, instant)]);
  await checkRunwayEmail(await load(), send, instant);
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0][0], owner.email);
  await Company.updateOne({ _id: company._id }, { cashCents: 5000000, cashAsOf: instant });
  await checkRunwayEmail(await load(), send, instant);
  await Company.updateOne({ _id: company._id }, { cashCents: 0 });
  await checkRunwayEmail(await load(), send, instant);
  assert.equal(deliveries.length, 2);
});

test('only the owner can grant admin access or transfer to an active administrator', async () => {
  const owner = await register('OwnerTransfer');
  const ownerId = (await owner.request('/auth/me', 200)).user.id;
  const invite = await owner.request('/team/invite', 201, 'POST', { email: 'second-admin@example.test', role: 'admin' });
  const admin = new Client();
  const second = await admin.request('/auth/invitation', 200, 'POST', { legalAgreement: testLegalAgreement, token: linkToken(invite.link), name: 'Second admin', password });
  assert.equal(second.user.role, 'admin');
  await admin.request('/team/invite', 403, 'POST', { email: 'third-admin@example.test', role: 'admin' });
  await admin.request(`/team/${ownerId}/ownership`, 403, 'POST');
  await owner.request(`/team/${ownerId}`, 403, 'DELETE');
  const transferred = await owner.request(`/team/${second.user.id}/ownership`, 200, 'POST');
  assert.equal(transferred.company.ownerId, second.user.id);
  assert.equal(transferred.user.role, 'admin');
  await owner.request(`/team/${second.user.id}`, 403, 'DELETE');
});

test('PDF and Excel exports support each period and Excel includes the complete scoped ledger', async () => {
  const workspace = await register('ReportScope');
  const other = await Company.create({ name: 'Separate report workspace' });
  const currentMonth = monthStart(now).toISOString().slice(0, 10);
  const priorMonth = monthStart(now, -1).toISOString().slice(0, 10);
  const twoMonthsAgo = monthStart(now, -2).toISOString().slice(0, 10);
  const oldest = monthStart(now, -16).toISOString().slice(0, 10);
  const rows = [
    { date: oldest, description: 'Historical insurance', type: 'expense', category: 'Operations', amount: '10' },
    { date: twoMonthsAgo, description: 'Earlier consultation', type: 'income', category: 'Services', amount: '30' },
    { date: priorMonth, description: 'Prior hosting', type: 'expense', category: 'Infrastructure', amount: '50' },
    { date, description: 'Current payment', type: 'income', category: 'Sales', amount: '200', notes: 'Paid in full' },
  ];
  for (const row of rows) await workspace.request('/transactions', 201, 'POST', row);
  await Entry.create({ company: other._id, date: new Date(oldest), description: 'Other workspace entry', type: 'expense', category: 'Operations', cents: 1000 });

  for (const [range, start, count, net] of [
    ['1', currentMonth, 1, 200], ['2', priorMonth, 2, 150], ['3', twoMonthsAgo, 3, 180], ['all', oldest, 4, 170],
  ]) {
    const suffix = range === 'all' ? 'all' : `${range}m`;
    const pdf = await workspace.request(`/reports/pdf?months=${range}`, 200);
    assert.match(pdf.headers.get('content-disposition'), new RegExp(`-${suffix}-${date}\\.pdf`));
    assert.equal(pdf.headers.has('x-report-password'), false);
    const pdfContent = Buffer.from(await pdf.arrayBuffer()).toString('latin1');
    assert.ok(pdfContent.startsWith('%PDF-'));
    assert.doesNotMatch(pdfContent, /\/Encrypt \d+ 0 R/);

    const excel = await workspace.request(`/reports/xlsx?months=${range}`, 200);
    assert.match(excel.headers.get('content-disposition'), new RegExp(`-${suffix}-${date}\\.xlsx`));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await excel.arrayBuffer()));
    const summary = workbook.getWorksheet('Summary');
    assert.equal(summary.getCell('B8').value, 'Not recorded');
    assert.equal(summary.getCell('B9').value, 0);
    assert.equal(summary.getCell('B12').value, start);
    assert.equal(summary.getCell('B13').value, date);
    assert.equal(summary.getCell('B16').value, net);
    const ledger = workbook.getWorksheet('Transactions');
    assert.equal(ledger.rowCount, count + 1);
    assert.deepEqual(ledger.getColumn(2).values.slice(2), rows.slice(-count).map((row) => row.description));
    assert.equal(ledger.getCell(`F${count + 1}`).value, 'Paid in full');
    assert.equal(workbook.getWorksheet('Monthly trend').rowCount, count + 1);
  }
  const encrypted = await workspace.request('/reports/pdf?months=2&encrypted=true', 200);
  assert.match(encrypted.headers.get('content-disposition'), new RegExp(`-2m-${date}-protected\\.pdf`));
  assert.match(encrypted.headers.get('x-report-password'), /^[A-Za-z0-9]{8}$/);
  assert.equal(encrypted.headers.get('cache-control'), 'no-store');
  const encryptedContent = Buffer.from(await encrypted.arrayBuffer()).toString('latin1');
  assert.match(encryptedContent, /\/Encrypt \d+ 0 R/);
  assert.match(encryptedContent, /\/CFM \/AESV3/);
  await new Client().request('/reports/pdf?encrypted=true', 401);
  await workspace.request('/reports/pdf?months=0', 400);
  await workspace.request('/reports/pdf?encrypted=unknown', 400);
  await workspace.request('/reports/xlsx?encrypted=true', 400);
  await workspace.request('/reports/xlsx?months=everything', 400);
});

test('report periods follow recorded history and both formats export only the selected transactions', async () => {
  const company = await Company.create({ name: 'Report filters' });
  const workspace = await clientFor(company, 'report-admin', 'admin');
  await new Client().request('/reports/history', 401);
  assert.deepEqual(await workspace.request('/reports/history', 200), { asOf: date, firstDate: null, maxMonths: 0, months: [] });

  const earliestMonth = monthStart(now, -18).toISOString().slice(0, 10);
  const firstDate = `${earliestMonth.slice(0, 7)}-09`;
  const rows = [
    { date: firstDate, description: 'Archived product sale', type: 'income', category: 'Sales', amount: '80' },
    { date, description: 'Current product sale', type: 'income', category: 'Sales', amount: '25', excludeFromBurn: true },
    { date, description: 'Funding deposit', type: 'income', category: fundingCategory, amount: '50' },
    { date, description: 'Equipment expense', type: 'expense', category: 'Operations', amount: '40' },
  ];
  for (const row of rows) await workspace.request('/transactions', 201, 'POST', row);
  const hidden = { type: 'income', category: 'Sales', cents: 1000 };
  const otherWorkspace = await Company.create({ name: 'Unrelated reports' });
  await Entry.create([
    { company: company._id, ...hidden, date: monthStart(now, -30), description: 'Deleted product sale', deletedAt: now },
    { company: company._id, ...hidden, date: monthStart(now, 1), description: 'Future product sale' },
    { company: otherWorkspace._id, ...hidden, date: monthStart(now, -30), description: 'Other workspace sale' },
  ]);

  const history = await workspace.request('/reports/history', 200);
  assert.equal(history.firstDate, firstDate);
  assert.equal(history.maxMonths, 19);
  assert.deepEqual(history.months[0], { month: firstDate.slice(0, 7), scope: 'sales', firstDate, count: 1, cents: 8000 });
  assert.equal(history.months.reduce((sum, row) => sum + row.count, 0), rows.length);

  for (const [scope, period, expected, total] of [
    ['sales', '19', [0, 1], 105], ['income', 'all', [0, 1, 2], 155], ['expense', '1', [3], 40],
  ]) {
    const query = `months=${period}&scope=${scope}`;
    const excel = await workspace.request(`/reports/xlsx?${query}`, 200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await excel.arrayBuffer()));
    assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ['Summary', 'Monthly totals', 'Transactions']);
    const summary = workbook.getWorksheet('Summary');
    assert.equal(summary.getCell('B7').value, { '19': earliestMonth, all: firstDate, '1': `${date.slice(0, 7)}-01` }[period]);
    assert.equal(summary.getCell('B9').value, expected.length);
    assert.equal(summary.getCell('B10').value, total);
    assert.deepEqual(workbook.getWorksheet('Transactions').getColumn(2).values.slice(2), expected.map((i) => rows[i].description));

    const pdf = await workspace.request(`/reports/pdf?${query}`, 200);
    assert.match(pdf.headers.get('content-disposition'), new RegExp(`-${scope}-`));
    const loading = getDocument({ data: new Uint8Array(await pdf.arrayBuffer()), useSystemFonts: true });
    try {
      const document = await loading.promise;
      const pages = await Promise.all(Array.from({ length: document.numPages }, (_, i) => document.getPage(i + 1)));
      const contents = await Promise.all(pages.map((page) => page.getTextContent()));
      const body = contents.flatMap(({ items }) => items.map(({ str }) => str)).join(' ');
      for (const [index, row] of rows.entries()) assert.equal(body.includes(row.description), expected.includes(index));
      assert.doesNotMatch(body, /Cash reserve, burn, and runway|Deleted product sale|Future product sale|Other workspace sale/);
    } finally {
      await loading.destroy();
    }
  }

  await workspace.request('/reports/xlsx?scope=unknown', 400);
  await workspace.request('/reports/xlsx?months=1000000', 400);
});

test('Integration connections protect credentials and isolate the workspace and signed-in Google account', async (t) => {
  const endpoint = 'https://tools.example.test/mcp';
  const encryptionKey = Buffer.alloc(32, 0xad);
  const config = {
    APP_URL: origin, INTEGRATION_ENCRYPTION_KEY: encryptionKey.toString('base64'), MCP_SERVER_URLS: endpoint,
    GOOGLE_WORKSPACE_CLIENT_ID: 'workspace-client', GOOGLE_WORKSPACE_CLIENT_SECRET: 'workspace-client-secret',
  };
  const previous = Object.fromEntries(Object.keys(config).map((key) => [key, process.env[key]]));
  Object.assign(process.env, config);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const admin = await register('IntegrationAdmin');
  const outsider = await register('IntegrationOutsider');
  const viewer = new Client();
  const invitation = await admin.request('/team/invite', 201, 'POST', { email: 'integration-viewer@example.test', role: 'viewer' });
  await viewer.request('/auth/invitation', 200, 'POST', { legalAgreement: testLegalAgreement, token: linkToken(invitation.link), name: 'Viewer', password });

  const refreshToken = 'fake-private-google-refresh-token';
  const apiKey = 'fake-private-model-key';
  const mcpToken = 'fake-private-server-token';
  let expectedMcpToken = mcpToken;
  const mcpMethods = [];
  let authorization;
  let expired = false;
  let selectedScopes;
  let issueRefreshToken = true;
  let refreshScope;
  const googlePreviews = {
    'gmail.googleapis.com/gmail/v1/users/me/profile': { emailAddress: 'connected@example.test', messagesTotal: 80, threadsTotal: 35 },
    'sheets.googleapis.com/v4/spreadsheets/example-file-id': { properties: { title: 'Budget' }, sheets: [{ properties: { title: 'Summary' } }] },
    'www.googleapis.com/calendar/v3/calendars/primary/events': { items: [{ summary: 'Finance review', start: { date: '2026-11-24' } }] },
    'www.googleapis.com/drive/v3/files': { files: [{ name: 'Balance sheet', modifiedTime: '2026-11-24T03:00:00Z' }] },
    'docs.googleapis.com/v1/documents/example-file-id': { title: 'Budget notes', tabs: [{ tabProperties: { title: 'Notes' } }] },
    'slides.googleapis.com/v1/presentations/example-file-id': { title: 'Quarterly update', slides: [{ objectId: 'overview' }] },
    'forms.googleapis.com/v1/forms/example-file-id': { info: { title: 'Expense form' }, items: [{ questionItem: {} }] },
    'people.googleapis.com/v1/people/me/connections': { connections: [{ names: [{ displayName: 'Sample contact' }] }] },
  };
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.startsWith(origin)) return realFetch(url, options);
    assert.equal(options.redirect, 'error');
    if (url === 'https://api.openai.com/v1/models') {
      return options.headers.Authorization === `Bearer ${apiKey}`
        ? Response.json({ data: [{ id: 'mock-gpt' }] })
        : new Response(null, { status: 401 });
    }
    if (url === endpoint) {
      assert.equal(options.headers.Authorization, expectedMcpToken ? `Bearer ${expectedMcpToken}` : undefined);
      const request = options.body ? JSON.parse(options.body) : { method: 'DELETE' };
      mcpMethods.push(request.method);
      if (request.method === 'initialize') {
        const result = { protocolVersion: '2025-06-18', capabilities: { tools: {} } };
        return new Response(`event: message\r\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: request.id, result })}\r\n\r\n`,
          { headers: { 'Content-Type': 'text/event-stream', 'MCP-Session-Id': 'mock-session' } });
      }
      assert.equal(options.headers['MCP-Session-Id'], 'mock-session');
      assert.equal(options.headers['MCP-Protocol-Version'], '2025-06-18');
      if (request.method === 'tools/list') return Response.json({ jsonrpc: '2.0', id: request.id, result: { tools: [{ name: 'search_docs' }] } });
      return new Response(null, { status: 202 });
    }
    if (url === 'https://oauth2.googleapis.com/token') {
      assert.equal(options.body.get('client_id'), config.GOOGLE_WORKSPACE_CLIENT_ID);
      if (options.body.get('grant_type') === 'refresh_token') {
        assert.equal(options.body.get('refresh_token'), refreshToken);
        if (expired) return Response.json({ error: 'invalid_grant' }, { status: 400 });
        return Response.json({ access_token: 'mock-access', scope: refreshScope });
      }
      assert.equal(options.body.get('redirect_uri'), `${origin}/api/integrations/google/callback`);
      assert.equal(createHash('sha256').update(options.body.get('code_verifier')).digest('base64url'), authorization.searchParams.get('code_challenge'));
      return Response.json({ access_token: 'mock-access', refresh_token: issueRefreshToken ? refreshToken : undefined,
        scope: selectedScopes ?? authorization.searchParams.get('scope') });
    }
    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
      return Response.json({ sub: 'connected-google-account', email: 'connected@example.test', email_verified: true });
    }
    if (url === 'https://oauth2.googleapis.com/revoke') {
      assert.equal(options.body.get('token'), refreshToken);
      return new Response(null, { status: 200 });
    }
    const { hostname, pathname } = new URL(url);
    const payload = googlePreviews[hostname + pathname];
    if (payload) {
      assert.equal(options.headers.Authorization, 'Bearer mock-access');
      return Response.json(payload);
    }
    assert.fail(`Unexpected upstream request to ${url}`);
  });

  await new Client().request('/integrations', 401);
  await viewer.request('/integrations/ai/openai', 403, 'PUT', { key: apiKey });
  assert.deepEqual((await admin.request('/integrations/ai/openai', 200, 'PUT', { key: apiKey })).models, ['mock-gpt']);
  await admin.request('/integrations/ai/openai', 400, 'PUT', { key: 'invalid-key' });
  process.env.INTEGRATION_ENCRYPTION_KEY = encryptionKey.toString('hex');
  assert.deepEqual((await admin.request('/integrations/ai/openai/check', 200, 'POST')).models, ['mock-gpt']);
  process.env.INTEGRATION_ENCRYPTION_KEY = encryptionKey.subarray(0, 16).toString('hex');
  assert.deepEqual((await admin.request('/integrations/ai/openai', 200, 'PUT', { key: apiKey })).models, ['mock-gpt']);
  assert.deepEqual((await admin.request('/integrations/ai/openai/check', 200, 'POST')).models, ['mock-gpt']);
  await outsider.request('/integrations/ai/openai/check', 404, 'POST');

  const settings = { endpoint, name: 'Docs server', token: mcpToken };
  await admin.request('/integrations/mcp', 400, 'PUT', { ...settings, endpoint: 'https://unconfigured.example.test/mcp' });
  const mcp = await admin.request('/integrations/mcp', 200, 'PUT', settings);
  assert.deepEqual(mcp.tools, ['search_docs']);
  assert.deepEqual(mcpMethods, ['initialize', 'notifications/initialized', 'tools/list', 'DELETE']);
  const [server] = (await admin.request('/integrations', 200)).mcp;
  await outsider.request(`/integrations/mcp/${server.id}`, 204, 'DELETE');
  await viewer.request(`/integrations/mcp/${server.id}/check`, 403, 'POST');
  assert.deepEqual(await admin.request(`/integrations/mcp/${server.id}/check`, 200, 'POST'), mcp);
  const stored = JSON.stringify(await Integration.find({}).select('+secret').lean());
  assert.ok(!stored.includes(apiKey) && !stored.includes(mcpToken));

  const start = async (app) => {
    authorization = new URL((await admin.request(`/integrations/google/${app}/start`, 200, 'POST')).url);
    return `/integrations/google/callback?code=test-code&state=${authorization.searchParams.get('state')}`;
  };
  const callback = await start('gmail');
  assert.equal(authorization.searchParams.get('scope'), 'openid email https://www.googleapis.com/auth/gmail.metadata');
  const follow = async (client, path, result) => {
    assert.equal((await client.request(path, 303)).headers.get('location'), `/#integration=${result}`);
  };
  await follow(viewer, callback, 'google-failed');
  await follow(admin, callback, 'google-connected');
  await follow(admin, callback, 'google-failed');
  const status = await admin.request('/integrations', 200);
  assert.equal(status.google.email, 'connected@example.test');
  assert.deepEqual(status.google.apps, ['gmail']);
  assert.ok(!JSON.stringify(status).includes(refreshToken));
  assert.equal((await viewer.request('/integrations', 200)).google.email, null);
  assert.deepEqual((await viewer.request('/integrations', 200)).ai, ['openai']);
  await viewer.request('/integrations/google/gmail/preview', 409, 'POST');
  assert.equal((await admin.request('/integrations/google/gmail/preview', 200, 'POST')).rows[0].detail, '80');

  const all = await start('all');
  const expectedScopes = ['gmail.metadata', 'spreadsheets.readonly', 'calendar.events.owned.readonly', 'drive.metadata.readonly',
    'documents.readonly', 'presentations.readonly', 'forms.body.readonly', 'contacts.readonly'];
  const scopeString = (...scopes) => ['openid', 'email', ...scopes.map((scope) => `https://www.googleapis.com/auth/${scope}`)].join(' ');
  assert.equal(authorization.searchParams.get('scope'), scopeString(...expectedScopes));
  assert.equal(authorization.searchParams.get('login_hint'), 'connected-google-account');
  selectedScopes = scopeString(expectedScopes[0], expectedScopes[2]);
  await follow(admin, all, 'google-partial');
  assert.deepEqual((await admin.request('/integrations', 200)).google.apps, ['gmail', 'calendar']);
  await admin.request('/integrations/google/drive/preview', 409, 'POST');

  selectedScopes = scopeString();
  await follow(admin, await start('all'), 'google-permission');
  assert.deepEqual((await admin.request('/integrations', 200)).google.apps, ['gmail', 'calendar']);
  await follow(admin, (await start('all')).replace('code=test-code', 'error=access_denied'), 'google-cancelled');

  selectedScopes = undefined;
  issueRefreshToken = false;
  refreshScope = scopeString(expectedScopes[0], expectedScopes[2]);
  await follow(admin, await start('all'), 'google-partial');
  assert.deepEqual((await admin.request('/integrations', 200)).google.apps, ['gmail', 'calendar']);
  refreshScope = scopeString(...expectedScopes);
  await follow(admin, await start('all'), 'google-all-connected');
  const apps = ['gmail', 'sheets', 'calendar', 'drive', 'docs', 'slides', 'forms', 'contacts'];
  assert.deepEqual((await admin.request('/integrations', 200)).google.apps, apps);
  assert.deepEqual((await viewer.request('/integrations', 200)).google.apps, []);
  const expectedLabels = ['Messages', 'Summary', 'Finance review', 'Balance sheet', 'Notes', 'Slides', 'Questions', 'Sample contact'];
  for (const [index, app] of apps.entries()) {
    const file = ['sheets', 'docs', 'slides', 'forms'].includes(app) ? { file: 'example-file-id' } : undefined;
    const result = await admin.request(`/integrations/google/${app}/preview`, 200, 'POST', file);
    assert.equal(result.rows[0].label, expectedLabels[index]);
  }
  expired = true;
  assert.equal((await admin.request('/integrations/google/gmail/preview', 409, 'POST')).code, 'GOOGLE_RECONNECT');
  assert.equal((await admin.request('/integrations', 200)).google.expired, true);
  await follow(admin, await start('all'), 'google-failed');
  expired = false;
  issueRefreshToken = true;
  await follow(admin, await start('all'), 'google-all-connected');
  assert.equal((await admin.request('/integrations', 200)).google.expired, false);

  assert.equal((await admin.request('/integrations/google', 200, 'DELETE')).revoked, true);
  await admin.request(`/integrations/mcp/${server.id}`, 204, 'DELETE');
  await admin.request('/integrations/ai/openai', 204, 'DELETE');
  const disconnected = await admin.request('/integrations', 200);
  assert.deepEqual(disconnected.google.apps, []);
  assert.deepEqual(disconnected.ai, []);
  assert.deepEqual(disconnected.mcp, []);

  delete process.env.INTEGRATION_ENCRYPTION_KEY;
  expectedMcpToken = '';
  await outsider.request('/integrations/mcp', 503, 'PUT', settings);
  assert.deepEqual(await outsider.request('/integrations/mcp', 200, 'PUT', { name: settings.name, endpoint }), mcp);
  const [publicServer] = (await outsider.request('/integrations', 200)).mcp;
  assert.deepEqual(await outsider.request(`/integrations/mcp/${publicServer.id}/check`, 200, 'POST'), mcp);
});

test('BurnRate MCP tokens authenticate read-only tools for the issuing workspace and provider', async () => {
  const first = await Company.create({ name: 'MCP first workspace', cashCents: 123456 });
  const second = await Company.create({ name: 'MCP second workspace', cashCents: 900000 });
  const admin = await clientFor(first, 'mcp-admin', 'admin');
  const otherAdmin = await clientFor(second, 'mcp-other', 'admin');
  const viewer = await clientFor(first, 'mcp-viewer', 'viewer');

  const path = '/integrations/ai/openai/mcp';
  await viewer.request(path, 403, 'POST');
  await admin.request('/integrations/ai/unknown/mcp', 404, 'POST');

  const openai = await admin.request(path, 201, 'POST');
  assert.equal(openai.url, `${origin}/api/mcp/openai`);
  await admin.request(path, 409, 'POST');
  const anthropic = await admin.request('/integrations/ai/anthropic/mcp', 201, 'POST');
  const gemini = await admin.request('/integrations/ai/gemini/mcp', 201, 'POST');
  const status = await admin.request('/integrations', 200);
  assert.deepEqual(status.mcpAccess, { openai: openai.url, anthropic: anthropic.url, gemini: gemini.url });
  assert.deepEqual((await viewer.request('/integrations', 200)).mcpAccess, {});
  assert.deepEqual(status.ai, []);
  assert.ok(!JSON.stringify(status).includes(openai.token));
  assert.ok(await Integration.exists({ kind: 'mcp-access', tokenHash: digest(openai.token) }));

  const otherOpenai = await otherAdmin.request(path, 201, 'POST');
  const post = (url, token, body, headers) => fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      ...(token && { Authorization: `Bearer ${token}` }), ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', ...body }),
  });
  const call = { id: 3, method: 'tools/call', params: { name: 'get_finance_summary' } };
  assert.equal((await post(openai.url, null, call, { Cookie: admin.cookie })).status, 401);
  assert.equal((await post(openai.url, anthropic.token, call)).status, 401);
  assert.equal((await post(openai.url, openai.token, call, { Origin: 'https://other.example.test' })).status, 403);
  const handshake = await post(openai.url, openai.token, { id: 1, method: 'initialize', params: {
    protocolVersion: '2025-06-18', clientInfo: { name: 'test-client', version: '1.0.0' }, capabilities: {},
  } });
  assert.equal((await handshake.json()).result.protocolVersion, '2025-06-18');
  const protocol = { 'MCP-Protocol-Version': '2025-06-18' };
  assert.equal((await post(openai.url, openai.token, { method: 'notifications/initialized' }, protocol)).status, 202);
  const advertised = await post(openai.url, openai.token, { id: 2, method: 'tools/list' }, protocol);
  const { result: { tools } } = await advertised.json();
  assert.deepEqual(tools.map((tool) => tool.name), ['get_finance_summary']);
  assert.equal(tools[0].annotations.readOnlyHint, true);

  for (const [connection, cashBalanceCents] of [[openai, 123456], [anthropic, 123456], [gemini, 123456], [otherOpenai, 900000]]) {
    const response = await post(connection.url, connection.token, call, protocol);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { result } = await response.json();
    assert.equal(result.structuredContent.cashBalanceCents, cashBalanceCents);
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  }
  await viewer.request(path, 403, 'DELETE');
  await admin.request(path, 204, 'DELETE');
  assert.equal((await admin.request('/integrations', 200)).mcpAccess.openai, undefined);
  assert.equal((await post(openai.url, openai.token, call)).status, 401);
  assert.equal((await post(otherOpenai.url, otherOpenai.token, call)).status, 200);
  assert.equal((await post(anthropic.url, anthropic.token, call)).status, 200);
  assert.notEqual((await admin.request(path, 201, 'POST')).token, openai.token);
});

test('guided sample import previews a forecast range and resolves a pending overlap without counting it twice', async () => {
  const client = new Client();
  await client.request('/auth/demo', 201, 'POST', {});
  const bank = await client.request('/bank', 200);
  const account = bank.accounts[0];
  const starting = await client.request('/analytics', 200);
  assert.equal(starting.cash.source, 'accounts');
  assert.equal(starting.cash.balance, 28_450_000);
  const date = starting.asOf;
  const request = {
    account: account.id, period: { start: date, end: date },
    records: [
      { date, description: 'Card processing adjustment', type: 'expense', amount: '15000.00', category: 'Bank fees' },
      { date, description: 'Software tools', type: 'expense', amount: '1200.00', category: 'Software' },
    ],
    evidence: [{ reference: '', balance: null }, { reference: '', balance: null }],
  };
  const preview = await client.request('/bank/preview', 200, 'POST', request);
  assert.deepEqual(preview.statuses.map(({ kind }) => kind), ['review', 'new']);
  assert.equal(preview.impact.range.cashHigh, starting.cash.balance - 120_000);
  assert.equal(preview.impact.range.cashLow, starting.cash.balance - 1_620_000);
  assert.equal(preview.impact.range.stable, false);
  assert.equal(preview.impact.effects[0].changesRunway, true);
  const mismatch = await client.request('/bank/import', 409, 'POST', { ...request, choices: { 0: 'new' }, checksum: preview.checksum });
  assert.equal(mismatch.code, 'RECHECK_STATEMENT');
  assert.deepEqual(await client.request('/bank/import', 200, 'POST', { ...request, checksum: preview.checksum }),
    { imported: 1, skipped: 0, pending: 1 });
  const after = await client.request('/bank', 200);
  const pending = after.accounts[0].pending;
  assert.equal(pending.length, 1);
  assert.equal((await client.request('/analytics', 200)).bankPending, 1);
  const review = { account: account.id, reviewIds: [pending[0].id], choices: { 0: 'duplicate' } };
  const marked = await client.request('/bank/preview', 200, 'POST', review);
  assert.deepEqual(await client.request('/bank/import', 200, 'POST', { ...review, checksum: marked.checksum }),
    { imported: 0, skipped: 1, pending: 0 });
  assert.equal((await client.request('/bank', 200)).accounts[0].pending.length, 0);
  const resolved = await client.request('/analytics', 200);
  assert.equal(resolved.bankPending, 0);
  assert.equal(resolved.cash.balance, starting.cash.balance - 120_000);
});

test('a confirmed statement balance starts account cash without suppressing repeated same-day payments', async () => {
  const client = await register('StatementCash');
  const account = await client.request('/bank/accounts', 201, 'POST', { name: 'Checking' });
  const records = [1, 2].map(() => ({ date, description: 'Daily charge', type: 'expense', amount: '5.00', category: 'Bank fees' }));
  const input = { account: account.id, period: { start: date, end: date }, closing: { date, amount: '90.00' }, records,
    evidence: [{ balance: 9500 }, { balance: 9000 }] };
  const preview = await client.request('/bank/preview', 200, 'POST', input);
  assert.equal(preview.impact.range.cashLow, 9000);
  assert.deepEqual(await client.request('/bank/import', 200, 'POST', { ...input, checksum: preview.checksum }),
    { imported: 2, skipped: 0, pending: 0 });
  const stats = await client.request('/analytics', 200);
  assert.equal(stats.cash.balance, 9000);
  assert.equal(stats.current.expense, 1000);
  const overlap = { account: account.id, period: input.period, records: [records[1]], evidence: [input.evidence[1]] };
  const repeated = await client.request('/bank/preview', 200, 'POST', overlap);
  assert.equal(repeated.statuses[0].kind, 'duplicate');
  await client.request('/bank/import', 200, 'POST', { ...overlap, checksum: repeated.checksum });
  assert.equal((await client.request('/analytics', 200)).current.expense, 1000);
});

test('the sample provides weekly history, named scenarios and a payment that can be linked to its actual', async () => {
  const client = new Client();
  await client.request('/auth/demo', 201, 'POST', {});
  const plan = await client.request('/planning', 200);
  assert.equal(plan.forecast.weeks.length, 13);
  assert.equal(plan.history.length, 2);
  assert.equal(plan.variants.length, 2);
  assert.ok(plan.forecast.firstBelow);
  assert.ok(plan.variants.find(({ name }) => name === 'Hire a developer').runway.months < plan.baseline.months);
  const payment = plan.payments.find(({ description }) => description === 'Figma subscription');
  const { matches } = await client.request(`/planning/payments/${payment.id}/matches?occurrence=${payment.date}`, 200);
  assert.ok(matches.length > 0);
  await client.request(`/planning/payments/${payment.id}/clear`, 200, 'POST', { occurrence: payment.date, transaction: matches[0].id });
  const next = await client.request('/planning', 200);
  assert.ok(!next.forecast.weeks.flatMap(({ items }) => items).some(({ id }) => id === payment.id));
  assert.equal(next.cash.balance, plan.cash.balance);
  assert.equal(next.forecast.closing, plan.forecast.closing + 24_000);
  await client.request(`/planning/payments/${payment.id}/clear/${payment.date}`, 200, 'DELETE');
  assert.equal((await client.request('/planning', 200)).forecast.closing, plan.forecast.closing);
});

test('transaction insights use the full ledger, match comparable days, and change when operating facts change', async () => {
  const businessDate = new Date('2026-03-31T12:00:00Z');
  const company = await Company.create({
    name: 'Insight fixtures', currency: 'INR', cashCents: 2_000_000, cashAsOf: new Date('2026-03-30'),
  });
  const record = (date, type, category, cents, description, fields = {}) => ({
    company: company._id, date: new Date(date), type, category, cents, description, ...fields,
  });
  const [old] = await Entry.insertMany([
    record('2024-01-15', 'income', 'Services', 250_000, 'Early consulting receipt'),
    ...['2025-12', '2026-01', '2026-02', '2026-03'].flatMap((month, index) => [
      record(`${month}-10`, 'income', 'Sales', 300_000 + index * 20_000, 'Project milestone'),
      record(`${month}-12`, 'expense', 'Software', 90_000, 'Cloud license'),
      record(`${month}-16`, 'expense', 'Payroll', 80_000, 'Payroll'),
    ]),
    record('2026-03-30', 'expense', 'Marketing', 40_000, 'Month-end campaign'),
    record('2026-03-22', 'income', fundingCategory, 1_000_000, 'Fundraising proceeds'),
    record('2026-03-22', 'expense', transferCategory, 400_000, 'Transfer out'),
    record('2026-03-22', 'expense', 'Other', 50_000, 'Excluded adjustment', { excludeFromBurn: true }),
    record('2026-03-22', 'expense', 'Other', 9_000_000, 'Deleted', { deletedAt: businessDate }),
    record('2026-04-01', 'expense', 'Other', 9_000_000, 'Future'),
  ]);
  const metrics = await summarize(company, 3, businessDate, true);
  const facts = metrics.insights;
  assert.equal(facts.scope.first, '2024-01-15');
  assert.equal(facts.scope.count, 17);
  assert.equal(facts.scope.operating.count, 14);
  assert.equal(facts.scope.operating.income, 1_570_000);
  assert.equal(facts.selected.totals.income, 1_020_000);
  assert.equal(facts.comparable.day, 28);
  assert.equal(facts.month.expense, 210_000);
  assert.equal(facts.comparable.current.expense, 170_000);
  assert.equal(facts.comparable.previous.expense, 170_000);
  assert.equal(facts.selected.exclusions.funding.income, 1_000_000);
  assert.equal(facts.exclusions.transfer.expense, 400_000);
  assert.equal(facts.exclusions.excluded.expense, 50_000);
  assert.equal(facts.selected.largestReceipt.description, 'Project milestone');
  assert.equal(facts.selected.largestReceipt.cents, 360_000);
  assert.ok(facts.repeated.some(({ description, total }) => description === 'Cloud license' && total === 270_000));
  const options = { currency: 'INR' };
  const before = buildSuggestions(metrics, options);
  assert.equal(before[0].tone, 'positive');
  assert.match(before[0].title, /model a small expansion/);
  assert.equal(buildSuggestions({ ...metrics, bankPending: 1 }, options)[0].tone, 'watch');
  assert.equal(buildSuggestions({ ...metrics, cash: { ...metrics.cash, reconciledAsOf: null } }, options)[0].tone, 'watch');
  const detailed = buildSuggestions(metrics, { ...options, detailed: true });
  assert.equal(prioritizeSuggestions(detailed).length, 5);
  assert.equal(prioritizeSuggestions(detailed)[0].key, 'cash');
  assert.ok(detailed.some(({ key }) => key === 'history'));
  assert.ok(detailed.some(({ key, title }) => key === 'repeat-expense' && title.includes('Cloud license')));
  assert.match(decodeURIComponent(before.find(({ key }) => key === 'receipt').href), /entry=[a-f0-9]{24}/);

  await Entry.create(record('2026-03-15', 'expense', 'Infrastructure', 400_000, 'Unexpected server charges'));
  const after = buildSuggestions(await summarize(company, 3, businessDate, true), options);
  assert.equal(after[0].tone, 'risk');
  assert.ok(after.some(({ key, detail }) => key === 'comparison' && detail.includes('Infrastructure')));
  assert.ok(!after.some(({ title }) => title.includes('model a small expansion')));

  const client = await clientFor(company, 'insight-evidence', 'finance');
  const entry = await client.request(`/transactions?entry=${old.id}`, 200);
  assert.equal(entry.total, 1);
  assert.equal(entry.records[0].description, 'Early consulting receipt');
  const unrelated = await clientFor(await Company.create({ name: 'Unrelated ledger' }), 'insights-isolated', 'finance');
  assert.equal((await unrelated.request(`/transactions?entry=${old.id}`, 200)).total, 0);
});

test('manual payroll can be saved, reassigned and removed from a bank account', async () => {
  const company = await Company.create({ name: 'Manual payroll', timeZone: 'Asia/Kolkata', bankAccounts: [
    { name: 'Business main' }, { name: 'Payroll' },
  ] });
  const [main, payroll] = company.bankAccounts.map((account) => account.id);
  const client = await clientFor(company, 'manual-payroll', 'admin');
  const other = await Company.create({ name: 'Other company', bankAccounts: [{ name: 'Checking' }] });
  const input = { type: 'expense', category: 'Payroll', description: 'Payroll', amount: '1000000', date };

  const entry = await client.request('/transactions', 201, 'POST', { ...input, bankAccount: main });
  assert.equal(entry.bankAccount, main);
  assert.equal(entry.cents, 100_000_000);
  assert.equal((await client.request(`/transactions?account=${main}`, 200)).total, 1);
  await client.request('/transactions', 400, 'POST', { ...input, bankAccount: other.bankAccounts[0].id });

  const path = `/transactions/${entry.id}`;
  await client.request(path, 400, 'PATCH', { ...input, bankAccount: other.bankAccounts[0].id });
  assert.equal((await client.request(path, 200, 'PATCH', { ...input, bankAccount: payroll })).bankAccount, payroll);
  assert.equal((await client.request(`/transactions?account=${main}`, 200)).total, 0);
  assert.equal((await client.request(`/transactions?account=${payroll}`, 200)).total, 1);
  assert.equal((await client.request(path, 200, 'PATCH', { ...input, bankAccount: '' })).bankAccount, undefined);
  assert.equal((await client.request(`/transactions?account=${payroll}`, 200)).total, 0);
  await client.request(path, 204, 'DELETE');
  assert.equal((await client.request('/transactions', 200)).total, 0);
});


test('Team preserves original transaction and statement currency while aggregating in the workspace currency', async () => {
  const company = await Company.create({ name: 'Team currency workspace', currency: 'INR', timeZone: 'Asia/Kolkata', billingManaged: true });
  const client = await clientFor(company, 'team-currency', 'admin');
  const user = await User.findOne({ company: company._id });
  const terms = { plan: 'team', cycle: 'monthly', seats: 3, workspaces: 1 };
  await BillingSubscription.create({ user: user._id, company: company._id, workspace: company._id, terms,
    mode: 'disabled', status: 'active', paidThrough: new Date(+now + 86_400_000) });

  const bank = await client.request('/bank/accounts', 201, 'POST', { name: 'USD checking', currency: 'USD' });
  assert.equal(bank.currency, 'USD');
  const closingDate = new Date(+now - 86_400_000).toISOString().slice(0, 10);
  const statement = {
    account: bank.id, exchangeRate: '80.00000000', period: { start: closingDate, end: closingDate },
    closing: { date: closingDate, amount: '120' },
    records: [{ date: closingDate, description: 'Statement charge', type: 'expense', category: 'Bank fees', amount: '10' }],
    evidence: [{ balance: 12000 }],
  };
  const preview = await client.request('/bank/preview', 200, 'POST', statement);
  assert.equal(preview.impact.range.cashLow, 960_000);
  await client.request('/bank/import', 200, 'POST', { ...statement, checksum: preview.checksum });
  const { accounts } = await client.request('/bank', 200);
  assert.deepEqual(accounts[0].foreignClosing, { currency: 'USD', rate: '80', cents: 12_000 });
  assert.equal(accounts[0].closing, 960_000);
  assert.equal((await client.request('/bank/preview', 200, 'POST', { ...statement, exchangeRate: '81' })).statuses[0].kind, 'duplicate');

  const expense = { description: 'USD subscription', type: 'expense', category: 'Software', date, amount: '12.34', bankAccount: bank.id };
  await client.request('/transactions', 400, 'POST', expense);
  await client.request('/transactions', 400, 'POST', { ...expense, currency: 'EUR', exchangeRate: '82.50' });
  const saved = await client.request('/transactions', 201, 'POST', { ...expense, currency: 'USD', exchangeRate: '82.5000' });
  assert.deepEqual(saved.foreignAmount, { currency: 'USD', rate: '82.5', cents: 1234 });
  assert.equal(saved.cents, 101_805);
  assert.equal((await client.request('/analytics', 200)).cash.balance, 858_195);

  const path = `/transactions/${saved.id}`;
  const edited = await client.request(path, 200, 'PATCH', { ...expense, description: 'Updated USD subscription', amount: '1018.05' });
  assert.deepEqual(edited.foreignAmount, saved.foreignAmount);
  await client.request(path, 400, 'PATCH', { ...expense, amount: '25.00' });
  const revised = await client.request(path, 200, 'PATCH', { ...expense, currency: 'USD', amount: '0.01', exchangeRate: '80.5' });
  assert.equal(revised.cents, 81);
  assert.equal(revised.foreignAmount.cents, 1);

  const csv = `description,category,date,amount,type,currency,exchangeRate\nUSD client,Sales,${date},1,income,USD,80`;
  assert.deepEqual(await client.request('/transactions/import', 200, 'POST', { csv }), { imported: 1, skipped: 0 });
  assert.deepEqual(await client.request('/transactions/import', 200, 'POST', { csv: csv.replace(/80$/, '81') }), { imported: 0, skipped: 1 });
  const report = await client.request('/reports/xlsx?months=1', 200);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await report.arrayBuffer()));
  const transactions = workbook.getWorksheet('Transactions');
  assert.equal(transactions.getCell('J1').value, 'Original currency');
  assert.ok(transactions.getColumn('J').values.includes('USD'));

  for (const plan of ['growth', 'starter']) {
    await BillingSubscription.updateOne({ company: company._id }, { $set: { 'terms.plan': plan } });
    await client.request('/bank/accounts', 403, 'POST', { name: 'Other foreign account', currency: 'EUR' });
    await client.request('/bank/preview', 403, 'POST', statement);
    await client.request('/transactions', 403, 'POST', { ...expense, currency: 'USD', exchangeRate: '82' });
    await client.request('/transactions/import', 403, 'POST', { csv });
    const base = await client.request('/transactions', 201, 'POST', { ...expense, bankAccount: '', currency: 'INR' });
    assert.equal(base.cents, 1234);
    assert.equal(base.foreignAmount, undefined);
    assert.equal((await client.request('/bank', 200)).accounts[0].foreignClosing.currency, 'USD');
  }

  await client.request('/company', 400, 'PATCH', { currency: 'USD' });
  const dollarCompany = await Company.create({ name: 'USD workspace', currency: 'USD' });
  const dollarClient = await clientFor(dollarCompany, 'single-currency-usd', 'admin');
  const dollarEntry = await dollarClient.request('/transactions', 201, 'POST', { ...expense, bankAccount: '', currency: 'USD' });
  assert.equal(dollarEntry.cents, 1234);
  assert.equal(dollarEntry.foreignAmount, undefined);
});

test('guided decisions preview the current cash plan, validate templates, and save in the issuing workspace', async () => {
  const client = new Client();
  await client.request('/auth/demo', 201, 'POST', {});
  const plan = await client.request('/planning', 200);
  const changes = { template: 'hire', name: 'Add a designer', date: plan.asOf, amount: '12000' };
  const preview = await client.request('/planning/decisions/preview', 200, 'POST', changes);
  assert.equal(preview.baseline.lowest, plan.forecast.lowest);
  assert.ok(preview.forecast.lowest < preview.baseline.lowest);
  assert.equal(preview.changes[0].repeat, 'monthly');
  const saved = await client.request('/planning/decisions', 201, 'POST', changes);
  const updated = await client.request('/planning', 200);
  assert.equal(updated.variants.find(({ id }) => id === saved.id).forecast.lowest, preview.forecast.lowest);
  const payment = plan.payments.find(({ type, repeat }) => type === 'income' && repeat === 'once');
  const late = await client.request('/planning/decisions/preview', 200, 'POST', {
    template: 'late', name: 'Late cash', payment: payment.id, occurrence: payment.date, delay: '30',
  });
  assert.equal(late.changes[0].action, 'move');
  await client.request('/planning/decisions/preview', 400, 'POST', {
    template: 'cut', payment: payment.id, occurrence: payment.date, amount: '0',
  });
  const stranger = new Client();
  await stranger.request('/auth/demo', 201, 'POST', {});
  assert.ok(!(await stranger.request('/planning', 200)).variants.some(({ id }) => id === saved.id));

  const answer = await client.request('/planning/ask', 200, 'POST', { question: 'Why did cash fall?' });
  assert.equal(answer.kind, 'cash');
  assert.ok(answer.count > 0 && answer.evidence.length > 0);
  assert.ok((await client.request(`/transactions?entry=${answer.evidence[0].id}`, 200)).total > 0);
  const defer = await client.request('/planning/ask', 200, 'POST', { question: 'What can I defer to stay above my buffer?' });
  assert.equal(defer.kind, 'defer');
  assert.ok(defer.candidatesChecked > 0);
  assert.ok(defer.options.every(({ lowest }) => lowest > defer.lowest));
  assert.equal((await client.request('/planning/ask', 200, 'POST', { question: 'What stocks should I buy?' })).kind, 'unsupported');
});

test('merchant corrections reach bank review and settlement matches persist without changing the ledger', async () => {
  const client = new Client();
  await client.request('/auth/demo', 201, 'POST', {});
  const { accounts: [account] } = await client.request('/bank', 200);
  const { asOf } = await client.request('/planning', 200);
  const create = (description, amount, type = 'income') => client.request('/transactions', 201, 'POST',
    { description, amount, type, date: asOf, category: type === 'income' ? 'Sales' : 'Other' });
  const source = await create('UPI INVOICE ACME 1234567890', '800', 'expense');
  await client.request(`/finance/merchants/${source.id}`, 200, 'PUT', { merchant: 'Acme Supplies', category: 'Operations' });
  const bank = await client.request('/bank/preview', 200, 'POST', {
    account: account.id, period: { start: asOf, end: asOf },
    evidence: [{}],
    records: [{ date: asOf, type: 'expense', description: 'UPI INVOICE ACME 2345678901', category: 'Other', amount: '700' }],
  });
  assert.deepEqual(bank.suggestions[0], { merchant: 'Acme Supplies', category: 'Operations' });

  const first = await create('Razorpay payment A', '1200');
  const second = await create('Razorpay payment B', '800');
  const deposit = await create('Razorpay settlement', '1950');
  const candidates = await client.request(`/finance/settlements/${deposit.id}`, 200);
  assert.deepEqual(new Set(candidates.candidates.map(({ id }) => id)), new Set([first.id, second.id]));
  await client.request(`/finance/settlements/${deposit.id}`, 400, 'POST', { entries: [first.id, second.id], fees: '0' });
  const before = await client.request('/analytics', 200);
  const body = { entries: [first.id, second.id], fees: '50' };
  await client.request(`/finance/settlements/${deposit.id}`, 201, 'POST', body);
  await client.request(`/finance/settlements/${deposit.id}`, 409, 'POST', body);
  const inbox = await client.request('/finance/inbox', 200);
  assert.equal(inbox.matches[0].credits.length, 2);
  assert.equal(inbox.matches[0].stale, false);
  assert.equal((await client.request('/analytics', 200)).cash.balance, before.cash.balance);
  await client.request(`/transactions/${second.id}`, 204, 'DELETE');
  assert.equal((await client.request('/finance/inbox', 200)).matches[0].stale, true);
  await client.request(`/finance/settlements/${inbox.matches[0].id}`, 204, 'DELETE');
});

test('open payments import once and enter the forecast only after review', async () => {
  const client = new Client();
  const { company } = await client.request('/auth/demo', 201, 'POST', {});
  const base = await client.request('/planning', 200);
  const review = await client.request('/planning/payment-review', 200);
  assert.ok(review.suggestions.some(({ source }) => source === 'recurring'));
  const csv = `reference,description,due_date,amount,type,currency\nR-012,Invoice to collect,${base.asOf},25000,income,${company.currency}`;
  const path = '/planning/payment-review/import';
  assert.deepEqual(await client.request(path, 201, 'POST', { csv }), { added: 1, existing: 0 });
  assert.deepEqual(await client.request(path, 201, 'POST', { csv }), { added: 0, existing: 1 });
  await client.request(path, 400, 'POST', { csv: csv.replace('25000', '26000') });
  assert.equal((await client.request('/planning', 200)).forecast.closing, base.forecast.closing);
  const { suggestions } = await client.request('/planning/payment-review', 200);
  const draft = suggestions.find(({ reference }) => reference === 'R-012');
  const accepted = await client.request('/planning/payment-review/accept', 201, 'POST', { sourceKey: draft.sourceKey, reminderDays: 3 });
  assert.equal(accepted.reminderDays, 3);
  const retry = await client.request('/planning/payment-review/accept', 200, 'POST', { sourceKey: draft.sourceKey, reminderDays: 0 });
  assert.equal(retry.id, accepted.id);
  assert.equal((await client.request('/planning', 200)).forecast.closing, base.forecast.closing + 2500000);
  assert.ok(!(await client.request('/planning/payment-review', 200)).suggestions.some(({ sourceKey }) => sourceKey === draft.sourceKey));
});

test('payment reminders send at most once per due date', async () => {
  const { checkPaymentReminders } = await import('../src/payment-review.js');
  const company = await Company.create({ name: 'Reminder workshop', currency: 'INR' });
  const client = await clientFor(company, 'payment-reminder-admin', 'admin');
  const owner = await User.findOne({ company: company._id }).lean();
  await Company.updateOne({ _id: company._id }, { $set: { owner: owner._id } });
  const plan = await client.request('/planning', 200);
  await client.request('/planning/payments', 201, 'POST', {
    description: 'Invoice follow-up', type: 'income', amount: '2000', date: plan.asOf, repeat: 'once', reminderDays: 0,
  });
  const sent = [];
  const send = async (email, subject, text) => { sent.push({ email, subject, text }); };
  await Promise.all([checkPaymentReminders({ send }), checkPaymentReminders({ send })]);
  await checkPaymentReminders({ send });
  assert.equal(sent.filter(({ email }) => email === owner.email).length, 1);
  assert.match(sent.find(({ email }) => email === owner.email).text, /Invoice follow-up/);
});

test('read-only Sheets import converts date cells into staged payments', async (t) => {
  const { seal } = await import('../src/integration-credentials.js');
  const settings = { APP_URL: origin, INTEGRATION_ENCRYPTION_KEY: 'a'.repeat(64),
    GOOGLE_WORKSPACE_CLIENT_ID: 'test-sheets-client', GOOGLE_WORKSPACE_CLIENT_SECRET: 'test-sheets-secret' };
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  Object.assign(process.env, settings);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const company = await Company.create({ name: 'Sheets import test', currency: 'INR' });
  const client = await clientFor(company, 'sheets-cashflow', 'admin');
  const user = await User.findOne({ company: company._id }).lean();
  await User.updateOne({ _id: user._id }, { $set: { googleWorkspace: {
    subject: 'fixture', scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'], expired: false,
    secret: seal('testing-refresh-value', `google:${company._id}:${user._id}`),
  } } });
  const realFetch = globalThis.fetch;
  const today = businessDay(company);
  const serial = Math.round((+today - Date.UTC(1899, 11, 30)) / 86_400_000);
  t.mock.method(globalThis, 'fetch', (url, options) => {
    const target = new URL(url);
    if (target.hostname === 'oauth2.googleapis.com') return Promise.resolve(Response.json({ access_token: 'fixture' }));
    if (target.hostname === 'sheets.googleapis.com') {
      assert.equal(options.headers.Authorization, 'Bearer fixture');
      assert.match(decodeURIComponent(target.pathname), /\/values\/'Open invoices'!A1:F202/);
      return Promise.resolve(Response.json({ values: [
        ['reference', 'description', 'due_date', 'amount', 'type', 'currency'],
        ['SHEET-01', 'Acme, studio invoice', serial, 6700, 'income', 'INR'],
      ] }));
    }
    return realFetch(url, options);
  });
  const path = '/planning/payment-review';
  const initial = await client.request(path, 200);
  assert.equal(initial.sheets.connected, true);
  assert.deepEqual(await client.request(path + '/sheets', 201, 'POST', { file: 'spreadsheet_fixture_id', tab: 'Open invoices' }),
    { added: 1, existing: 0 });
  const { suggestions } = await client.request(path, 200);
  const staged = suggestions.find(({ reference }) => reference === 'SHEET-01');
  assert.equal(staged.description, 'Acme, studio invoice');
  assert.equal(staged.date, today.toISOString().slice(0, 10));
});
