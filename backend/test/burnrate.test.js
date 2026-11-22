import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { once } from 'node:events';
import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { monthStart, project } from '../src/analytics.js';
import { Company, Entry, Session, User } from '../src/models.js';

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
  await Promise.all([Company.init(), Entry.init(), Session.init(), User.init()]);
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
  await client.request('/auth/verify', 400, 'POST', { token: linkToken(registration.link) });
  const verification = { token: linkToken(resent.link) };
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
  assert.deepEqual(workbook.worksheets.map(({ name }) => name), ['Summary', 'Monthly trend', 'Category breakdown']);
  assert.equal(workbook.getWorksheet('Summary').getCell('B7').value, 3000);

  await admin.request(`/team/${joined.user.id}`, 200, 'PATCH', { role: 'finance' });
  const financeEntry = await viewer.request('/transactions', 201, 'POST', expense);
  await viewer.request(`/transactions/${financeEntry.id}`, 204, 'DELETE');
  await admin.request(`/team/${joined.user.id}`, 204, 'DELETE');
  await viewer.request('/auth/me', 401);
  await admin.request('/auth/logout', 204, 'POST');
  await admin.request('/auth/me', 401);
});

test('forecast distinguishes cash-positive, depleted, and insufficient history', () => {
  assert.equal(project(10000, null, now).status, 'insufficient');
  assert.equal(project(10000, { expense: 1000, income: 1000 }, now).status, 'cash-positive');
  assert.equal(project(0, { expense: 1000, income: 500 }, now).months, 0);
});
