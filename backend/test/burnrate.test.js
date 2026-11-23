import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { once } from 'node:events';
import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { monthStart, project, summarize } from '../src/analytics.js';
import { Company, Entry, PendingSignup, Session, User } from '../src/models.js';
import { hashPassword } from '../src/auth.js';
import { checkRunwayEmail } from '../src/notifications.js';
import { businessDay, fundingCategory, moneyLocale } from '../../shared/finance.js';

const dbName = `burnrate_test_${randomUUID().replaceAll('-', '')}`;
const password = 'test-only-password';
const now = new Date();
const date = now.toISOString().slice(0, 10);
let server;
let origin;

before(async () => {
  process.env.NODE_ENV = 'test';
  delete process.env.APP_URL;
  delete process.env.RESEND_API_KEY;
  delete process.env.MAIL_FROM;
  await mongoose.connect(process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017', { dbName, serverSelectionTimeoutMS: 4000 });
  await Promise.all([Company.init(), Entry.init(), PendingSignup.init(), Session.init(), User.init()]);
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    server.close();
    await once(server, 'close');
  }
  if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

class Client {
  async request(path, expected, method = 'GET', body) {
    const headers = {};
    if (this.cookie) headers.Cookie = this.cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const result = await fetch(`${origin}/api${path}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (result.headers.get('set-cookie')) this.cookie = result.headers.get('set-cookie').split(';')[0];
    const json = result.headers.get('content-type')?.includes('application/json') ? await result.json() : null;
    assert.equal(result.status, expected, json?.message);
    return json ?? result;
  }
}

const linkToken = (link) => new URL(link).hash.split('=')[1];
const requestLogin = (client, email, status = 200) => client.request('/auth/login', status, 'POST', { email, password });

async function register(name) {
  const client = new Client();
  const email = `${name.toLowerCase()}@example.test`;
  const registration = await client.request('/auth/register', 201, 'POST', { company: name, name, email, password });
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

test('isolated demo returns historical runway and a seeded ledger', async () => {
  const demo = new Client();
  await demo.request('/auth/demo', 201, 'POST', {});
  const summary = await demo.request('/analytics', 200);
  assert.equal(summary.current.expense, 4825000);
  assert.equal(summary.cash.balance, 28450000);
  assert.equal(summary.forecast.historyMonths, 3);
  assert.ok(summary.forecast.months >= 9 && summary.forecast.months <= 10);
  assert.equal((await demo.request('/transactions?size=3', 200)).records.length, 3);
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
  const joined = await viewer.request('/auth/invitation', 200, 'POST', { token: linkToken(invitation.link), name: 'Viewer', password });
  assert.equal(joined.user.role, 'viewer');
  await viewer.request('/transactions', 403, 'POST', expense);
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

  const ledger = await admin.request('/transactions?size=1', 200);
  assert.equal(ledger.records.length, 1);
  assert.equal(ledger.total, 2);
  assert.deepEqual(ledger.totals, { income: 12000, expense: 3500, netChange: 8500 });
  assert.deepEqual((await admin.request('/transactions?type=expense&size=1', 200)).totals, {
    expense: 3500, income: 0, netChange: -3500,
  });

  await admin.request('/company', 200, 'PATCH', { cash: '1000', cashAsOf: closingDate });
  await admin.request('/transactions', 201, 'POST', { ...expense, description: 'Already reconciled', amount: '200', date: closingDate });
  assert.equal((await admin.request('/analytics', 200)).cash.balance, 108500);

  const csv = `description,category,date,amount\nService fee,Operations,${date},25`;
  await admin.request('/transactions/import', 200, 'POST', { csv });
  await admin.request('/transactions/import', 200, 'POST', { csv });
  assert.equal((await admin.request('/analytics', 200)).cash.balance, 106000);

  const edit = { ...expense, amount: '120' };
  await admin.request(`/transactions/${savedIncome.id}`, 200, 'PATCH', edit);
  assert.equal((await admin.request('/analytics', 200)).cash.balance, 82000);
  await admin.request(`/transactions/${savedIncome.id}`, 200, 'PATCH', { ...edit, date: closingDate });
  assert.equal((await admin.request('/analytics', 200)).cash.balance, 94000);
  await admin.request(`/transactions/${savedExpense.id}`, 204, 'DELETE');
  assert.equal((await admin.request('/analytics', 200)).cash.balance, 97500);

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
  const signup = await person.request('/auth/register', 201, 'POST', { email, name: 'Verified owner', company: 'New workspace', password });
  const chosen = 'new-owner-passphrase';
  await person.request('/auth/verify', 200, 'POST', { token: linkToken(signup.link), password: chosen });
  await requestLogin(person, email, 401);
  const first = await person.request('/auth/login', 200, 'POST', { email, password: chosen });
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
  await person.request('/auth/login', 401, 'POST', { email, password: chosen });
  await person.request('/auth/login', 200, 'POST', { email, password: newPass });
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
  const second = await admin.request('/auth/invitation', 200, 'POST', { token: linkToken(invite.link), name: 'Second admin', password });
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
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');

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
  await workspace.request('/reports/pdf?months=0', 400);
  await workspace.request('/reports/xlsx?months=everything', 400);
});
