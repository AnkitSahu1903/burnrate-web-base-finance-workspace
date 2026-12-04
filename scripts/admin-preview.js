import { startWebsitePublishing } from '../backend/src/site-publishing.js';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import mongoose from 'mongoose';
import { priceTerms } from '../shared/billing.js';
import { createApp } from '../backend/src/app.js';
import { connectDatabase, databaseModels } from '../backend/src/database.js';
import { Staff, PromoCampaign, ProductActivity, ServiceHeartbeat } from '../backend/src/admin-models.js';
import { Company, User, EmailDelivery, PendingSignup } from '../backend/src/models.js';
import { BillingEvent, BillingSubscription, BillingUpgrade } from '../backend/src/billing-models.js';
import { hashPassword } from '../backend/src/auth.js';
import { seal } from '../backend/src/integration-credentials.js';
import { captureIncident } from '../backend/src/admin-telemetry.js';

if (process.env.NODE_ENV === 'production') throw new Error('Run the preview in a development environment.');
const port = Number(process.env.BURNRATE_PREVIEW_PORT ?? 4173);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Choose a local TCP port between 1024 and 65535.');
Object.assign(process.env, { NODE_ENV: 'development', APP_URL: `http://127.0.0.1:${port}`, ADMIN_PORTAL_ENABLED: 'true',
  ADMIN_PREVIEW: 'true', ADMIN_SINGLE_MASTER: 'true', BILLING_MODE: 'disabled', BILLING_PROVIDER: 'razorpay', RESEND_API_KEY: '', MAIL_FROM: '',
  GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', DEMO_MODE: 'false',
  INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString('hex'), ADMIN_PREVIEW_PASSWORD: randomBytes(24).toString('hex') });
const root = await mkdtemp(join(tmpdir(), 'burnrate-admin-preview-'));
const day = 86_400_000;
const today = Date.now();
const age = (days) => new Date(today - days * day);
let mongod;
let server;
let stopped = false;

async function stop() {
  if (stopped) return;
  stopped = true;
  server?.close();
  server?.closeAllConnections();
  await mongoose.disconnect();
  if (mongod && mongod.exitCode === null && mongod.signalCode === null && mongod.pid) {
    await new Promise((resolve) => { mongod.once('exit', resolve); mongod.kill(); });
  }
  await rm(root, { recursive: true, force: true });
}

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void stop(); });

async function startMongo() {
  const candidate = createServer();
  await new Promise((resolve, reject) => candidate.once('error', reject).listen(0, '127.0.0.1', resolve));
  const mongoPort = candidate.address().port;
  await new Promise((resolve) => candidate.close(resolve));
  mongod = spawn(process.env.BURNRATE_MONGOD || 'mongod', ['--bind_ip', '127.0.0.1', '--port', String(mongoPort), '--dbpath', root,
    '--replSet', 'burnratePreview', '--wiredTigerCacheSizeGB', '0.25', '--logpath', join(root, 'mongodb.log')], { stdio: 'ignore' });
  let startupError;
  mongod.once('error', (error) => { startupError = error; });
  const uri = `mongodb://127.0.0.1:${mongoPort}/burnrate_admin_preview?directConnection=true`;
  const client = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 700 });
  try {
    for (let i = 0; i < 15; i++) {
      if (startupError) throw startupError;
      if (mongod.exitCode !== null) throw new Error('The isolated preview MongoDB process exited.');
      try { await client.connect(); break; } catch (error) { if (i === 14) throw error; await sleep(200); }
    }
    await client.db('admin').command({ replSetInitiate: {
      _id: 'burnratePreview', members: [{ _id: 0, host: `127.0.0.1:${mongoPort}` }],
    } });
    for (let i = 0; i < 60; i++) {
      if ((await client.db('admin').command({ hello: 1 })).isWritablePrimary) return uri;
      await sleep(200);
    }
    throw new Error('The preview MongoDB replica did not become writable.');
  } finally {
    await client.close();
  }
}

const brands = [
  ['Cedarline Studio', 'Ananya Shah', 'growth', 'active'], ['Harbortrail Logistics', 'Dev Mehta', 'team', 'active'],
  ['Northstar Labs', 'Riya Rao', 'growth', 'trialing'], ['Mango Leaf Design', 'Ishaan Das', 'starter', 'active'],
  ['Kitegrain Foods', 'Meera Verma', 'growth', 'trialing'], ['Silverline Commerce', 'Arjun Pillai', 'team', 'past_due'],
  ['Paperboat Works', 'Diya Singh', 'growth', 'active'], ['Riverbend Analytics', 'Kabir Roy', 'starter', 'trialing'],
  ['Wildfern Products', 'Naina Kumar', 'growth', 'active'], ['Monsoon Digital', 'Aman Joshi', 'team', 'trialing'],
  ['Asterfield Services', 'Mira Iyer', 'starter', 'active'], ['Lotus Row Collective', 'Nikhil Sen', 'team', 'active'],
];
const workflow = ['Transaction added', 'Transactions imported', 'Bank import completed', 'Forecast opened', 'Report exported', 'Scenario saved', 'Integration used'];

async function fixtures() {
  const superEmail = 'preview.superadmin@burnrate.invalid';
  await Staff.create({ email: superEmail, role: 'superadmin', masterSlot: 'primary', name: 'Master Super Admin',
    password: await hashPassword(process.env.ADMIN_PREVIEW_PASSWORD),
    totpSecret: seal(randomBytes(20).toString('hex'), `admin-totp:${superEmail}`) });
  const promo = await PromoCampaign.create({ mode: 'disabled', code: 'WELCOME15', percent: 15, status: 'active', startsAt: age(8),
    endsAt: age(-16), plans: ['starter', 'growth'], totalLimit: 60, organizationLimit: 1 });
  await PromoCampaign.insertMany([
    { mode: 'disabled', code: 'FOUNDERS500', amountPaise: 50_000, status: 'active', startsAt: age(-5), plans: ['growth', 'team'], totalLimit: 25 },
    { mode: 'disabled', code: 'TEAM10', percent: 10, status: 'draft', plans: ['team'], cycles: ['yearly'], organizationLimit: 1 },
    { mode: 'disabled', code: 'EARLYACCESS', amountPaise: 20_000, status: 'paused', startsAt: age(70), endsAt: age(2) },
  ]);
  const events = [];
  const organizations = [];
  for (const [index, [name, ownerName, plan, status]] of brands.entries()) {
    const terms = priceTerms({ plan, cycle: index % 4 ? 'monthly' : 'yearly' }, 1800);
    if (plan === 'team') { terms.workspaces = 3; terms.seats = 10; }
    const company = await Company.create({ name, currency: 'INR', billingManaged: true, timeZone: 'Asia/Kolkata', createdAt: age(index + 2) });
    const owner = await User.create({ name: ownerName, email: `owner-${index + 1}@example.test`, company: company._id, verified: true, role: 'admin', createdAt: age(index + 2) });
    company.owner = owner._id;
    await company.save();
    if (index % 4 === 1 || index % 4 === 2) {
      await User.create({ name: 'Finance team member', email: `finance-${index + 1}@example.test`, company: company._id, verified: index % 4 === 1,
        role: 'finance', ...((index % 4 === 2) && { tokenExpires: age(-1) }) });
    }
    if (plan === 'team' && index < 10) {
      await Company.create({ name: `${name} · Operations`, currency: 'INR', billingRoot: company._id, billingSlot: 2, billingManaged: true, owner: owner._id, createdAt: age(index + 1) });
    }
    const subscription = await BillingSubscription.create({ user: owner._id, company: company._id, workspace: company._id,
      mode: 'disabled', provider: 'razorpay', status, terms, accessTerms: terms, trialStart: age(index + 2),
      trialEnd: status === 'trialing' ? age(-(index % 3 + 2)) : age(3),
      ...(status === 'active' ? { paidThrough: age(-19) } : status === 'past_due' ? { paidThrough: age(1) } : {}) });
    const purchased = status === 'active';
    const pending = index === 5 || index === 9;
    if (purchased || pending) {
      const checkout = await BillingUpgrade.create({ company: company._id, subscription: subscription._id, terms, status: purchased ? 'paid' : 'open',
        mode: 'sandbox', oneTime: true, standardCheckout: true, gatewayOrderId: `order_sample_${index + 1}`,
        expiresAt: purchased ? age(1) : age(-1), createdAt: age(index === 5 ? 1 : index / 2),
        ...(purchased && { settledAt: age(index / 2), paymentId: `pay_sample_${index + 1}` }),
        ...(purchased && index < 4 && { promo: { campaign: promo._id, code: promo.code, discountCents: 7500 } }) });
      if (pending) await BillingSubscription.updateOne({ _id: subscription._id }, { $set: { pendingUpgrade: checkout._id } });
      await BillingEvent.create({ key: `preview:${index}`, company: company._id, subscription: subscription._id,
        type: purchased ? 'one-time-payment-paid' : 'checkout-opened', at: age(index / 2) });
      events.push({ type: 'Checkout started', user: owner._id, company: company._id, at: age(index / 2) });
    }
    await EmailDelivery.create({ recipient: owner.email, company: company._id, kind: 'verification', status: index === 5 ? 'rejected' : 'accepted', createdAt: age(index / 10) });
    for (const [offset, type] of [[0.2, 'Signup requested'], [0.1, 'Email verified'], [0, 'Workspace created']]) {
      events.push({ type, user: owner._id, company: company._id, at: age(index + 2 + offset) });
    }
    organizations.push({ company, owner });
  }
  for (let index = 0; index < 30; index++) {
    const count = 3 + (index * 17 + (index % 4) * 8) % 16;
    for (let action = 0; action < count; action++) {
      const { company, owner } = organizations[(index * 3 + action) % organizations.length];
      const at = age(index + (action % 7) / 12);
      events.push({ type: workflow[(index + action) % workflow.length], user: owner._id, company: company._id, at });
    }
  }
  await ProductActivity.insertMany(events.map((record) => ({ ...record, outcome: 'completed', expiresAt: new Date(+record.at + 180 * day) })));
  await PendingSignup.insertMany(['Aarav Bhat', 'Sara Joseph', 'Kunal Bose'].map((name, index) => ({
    name, email: `signup-${index + 1}@example.test`, expiresAt: age(-1), tokenHash: randomUUID(), createdAt: age(.05 * (index + 1)),
  })));
  await User.create({ name: 'Alina Thomas', email: 'setup-incomplete@example.test', role: 'admin', verified: true, trialAccount: true, createdAt: age(.3) });
  for (const [area, code, title, severity, count] of [
    ['Billing', 'gateway_timeout', 'Payment gateway timed out', 'high', 5],
    ['Bank import', 'bank-file', 'Bank file could not be read', 'medium', 8],
    ['Reports', 'report-download', 'Report download did not complete', 'medium', 3],
  ]) {
    for (let index = 0; index < count; index++) {
      await captureIncident({ area, code, title, severity, company: organizations[index % 4].company._id,
        at: age((count - index) / 50), requestId: randomUUID(), appVersion: 'local-preview' });
    }
  }
  await ServiceHeartbeat.create({ _id: 'Billing worker', at: age(0) });
}

try {
  const uri = await startMongo();
  await connectDatabase(uri);
  await Promise.all(databaseModels.map((model) => model.init()));
  await fixtures();
  server = createApp().listen(port, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  startWebsitePublishing();
  console.log(`BurnRate Admin local preview: http://127.0.0.1:${port}/admin`);
} catch (error) {
  console.error(error);
  await stop();
  process.exitCode = 1;
}
