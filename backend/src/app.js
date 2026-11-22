import express from 'express';
import mongoose from 'mongoose';
import { parse } from 'csv-parse/sync';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { currencies } from '../../shared/constants.js';
import { cents, choice, dateValue, emailAddress, entryFields, HttpError, passwordValue, string } from './validation.js';
import { Company, Entry, Session, User } from './models.js';
import { authenticate, beginSession, deliverLink, digest, endSession, hashPassword, identity, mailState, matchPassword, permit, token, tokenExpiry } from './auth.js';
import { summarize } from './analytics.js';
import { createDemo } from './demo.js';
import { buildReport, sendExcel } from './reports.js';
import { sendPdf } from './report-pdf.js';

const wrap = (handler) => (req, res, next) => Promise.resolve().then(() => handler(req, res, next)).catch(next);
const deny = (status, message, code) => { throw new HttpError(status, message, code); };
const auth = wrap(authenticate);
const admin = permit('admin');
const editor = permit('admin', 'finance');
const isProd = () => process.env.NODE_ENV === 'production';
const requiredCsvColumns = ['description', 'category', 'date', 'amount'];
const csvColumns = [...requiredCsvColumns, 'type', 'notes'];

function limit(window, capacity) {
  const requests = new Map();
  return (req, _res, next) => {
    const now = Date.now();
    if (requests.size > 2_000) {
      for (const [ip, record] of requests) if (record.until <= now) requests.delete(ip);
      if (requests.size > 2_000 && !requests.has(req.ip)) return next(new HttpError(429, 'Please try again later.'));
    }
    const saved = requests.get(req.ip);
    const record = saved?.until > now ? saved : { count: 0, until: now + window };
    if (++record.count > capacity) return next(new HttpError(429, 'Too many attempts. Please try again later.'));
    requests.set(req.ip, record);
    next();
  };
}

function origin(req) {
  return new URL(process.env.APP_URL || `${req.protocol}://${req.get('host')}`).origin;
}

const id = (value) => {
  if (!mongoose.isObjectIdOrHexString(value)) deny(404, 'Record not found.');
  return value;
};
const monthCount = (value, minimum = 3) => {
  const count = Number(value ?? 6);
  if (!Number.isInteger(count) || count < minimum || count > 12) deny(400, `Choose a range from ${minimum} to 12 months.`);
  return count;
};

function row(entry) {
  return {
    id: String(entry._id), description: entry.description, category: entry.category,
    date: entry.date.toISOString().slice(0, 10), type: entry.type, cents: entry.cents, notes: entry.notes,
  };
}

function csvHeaders(headings) {
  const headers = headings.map((heading) => heading.toLowerCase());
  if (new Set(headers).size !== headers.length || headers.some((name) => !csvColumns.includes(name)) ||
      !requiredCsvColumns.every((name) => headers.includes(name))) {
    deny(400, 'Use unique CSV headers: description, category, date, amount, and optional type and notes.');
  }
  return headers;
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY);
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    });
    next();
  });
  const api = express.Router();
  app.use('/api', api);
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const supplied = req.get('origin');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && (supplied && supplied !== origin(req) || req.get('sec-fetch-site') === 'cross-site')) {
      return next(new HttpError(403, 'Request origin is not allowed.'));
    }
    next();
  });
  api.use(express.json({ limit: '750kb' }));
  const loginLimit = limit(15 * 60_000, 35);

  api.get('/health', (_req, res) => res.status(mongoose.connection.readyState === 1 ? 200 : 503).json({
    status: mongoose.connection.readyState === 1 ? 'ok' : 'unavailable',
  }));
  api.get('/auth/options', (_req, res) => res.json(mailState()));
  api.get('/auth/me', auth, (req, res) => res.json(identity(req.company, req.user)));

  api.post('/auth/demo', loginLimit, wrap(async (req, res) => {
    if (!mailState().demoEnabled) deny(404, 'Demo is unavailable.');
    const { company, user } = await createDemo();
    res.status(201).json(await beginSession(req, res, user, company));
  }));

  api.post('/auth/register', loginLimit, wrap(async (req, res) => {
    const input = req.body;
    const email = emailAddress(input.email);
    const name = string(input.name, 'Name', 80);
    const companyName = string(input.company, 'Company name', 80);
    const currency = choice(input.currency || 'USD', currencies, 'currency');
    const password = await hashPassword(passwordValue(input.password));
    if (isProd() && !mailState().mail) deny(503, 'Email verification is unavailable.');
    const value = token();
    const company = await Company.create({ name: companyName, currency });
    try {
      await User.create({
        company: company._id, email, name, password, role: 'admin', tokenHash: digest(value), tokenExpires: tokenExpiry(),
      });
    } catch (error) {
      await Company.deleteOne({ _id: company._id });
      throw error;
    }
    res.status(201).json(await deliverLink({ email, action: 'verify', value, appOrigin: origin(req) }));
  }));

  api.post('/auth/resend', loginLimit, wrap(async (req, res) => {
    const email = emailAddress(req.body.email);
    const password = passwordValue(req.body.password);
    const user = await User.findOne({ email, verified: false, password: { $exists: true } });
    if (!(await matchPassword(password, user?.password))) deny(401, 'Check your email and password.');
    const value = token();
    await User.updateOne({ _id: user._id, verified: false }, { tokenHash: digest(value), tokenExpires: tokenExpiry() });
    res.json(await deliverLink({ email, action: 'verify', value, appOrigin: origin(req) }));
  }));

  api.post('/auth/verify', loginLimit, wrap(async (req, res) => {
    const value = string(req.body.token, 'Verification token', 64, 64);
    const user = await User.findOneAndUpdate({
      tokenHash: digest(value), tokenExpires: { $gt: new Date() }, verified: false, password: { $exists: true },
    }, { $set: { verified: true }, $unset: { tokenHash: '', tokenExpires: '' } }, { new: true });
    if (!user) deny(400, 'This verification link is invalid or expired.');
    res.json({ verified: true });
  }));

  api.post('/auth/invitation', loginLimit, wrap(async (req, res) => {
    const value = string(req.body.token, 'Invitation token', 64, 64);
    const name = string(req.body.name, 'Name', 80);
    const password = await hashPassword(passwordValue(req.body.password));
    const user = await User.findOneAndUpdate({
      tokenHash: digest(value), tokenExpires: { $gt: new Date() }, verified: false, password: { $exists: false },
    }, { $set: { name, password, verified: true }, $unset: { tokenHash: '', tokenExpires: '' } }, { new: true });
    if (!user) deny(400, 'This invitation link is invalid or expired.');
    const company = await Company.findById(user.company);
    if (!company || company.demo && +company.expiresAt <= Date.now()) deny(400, 'This workspace has expired.');
    res.json(await beginSession(req, res, user, company));
  }));

  api.post('/auth/login', loginLimit, wrap(async (req, res) => {
    const email = emailAddress(req.body.email);
    const password = passwordValue(req.body.password);
    const user = await User.findOne({ email });
    if (!(await matchPassword(password, user?.password))) deny(401, 'Check your email and password.');
    if (!user.verified) deny(403, 'Verify your email to continue.', 'UNVERIFIED');
    const company = await Company.findById(user.company);
    if (!company) deny(401, 'Your workspace is unavailable.');
    res.json(await beginSession(req, res, user, company));
  }));

  api.post('/auth/logout', wrap(async (req, res) => {
    await endSession(req, res);
    res.sendStatus(204);
  }));

  api.get('/analytics', auth, wrap(async (req, res) => res.json(await summarize(req.company, monthCount(req.query.months)))));
  api.get('/alerts', auth, wrap(async (req, res) => res.json({ alerts: (await summarize(req.company, 3)).alerts })));

  api.get('/transactions', auth, wrap(async (req, res) => {
    const { q, type, category, from, to } = req.query;
    const conditions = { company: req.company._id };
    if (type) conditions.type = choice(type, ['expense', 'income'], 'transaction type');
    if (category) conditions.category = string(category, 'Category', 40);
    if (q) conditions.description = { $regex: string(q, 'Search', 120).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    if (from || to) {
      conditions.date = {};
      if (from) conditions.date.$gte = dateValue(from);
      if (to) conditions.date.$lte = dateValue(to);
      if (from && to && conditions.date.$gte > conditions.date.$lte) deny(400, 'The start date must precede the end date.');
    }
    const page = Number(req.query.page ?? 1);
    const size = Number(req.query.size ?? 20);
    if (!Number.isInteger(page) || page < 1 || page > 10_000 || !Number.isInteger(size) || size < 1 || size > 100) {
      deny(400, 'Invalid pagination.');
    }
    const [records, groups] = await Promise.all([
      Entry.find(conditions).sort({ date: -1, createdAt: -1, _id: -1 }).skip((page - 1) * size).limit(size).lean(),
      Entry.aggregate([
        { $match: conditions },
        { $group: { _id: '$type', cents: { $sum: '$cents' }, count: { $sum: 1 } } },
      ]),
    ]);
    const { income = 0, expense = 0 } = Object.fromEntries(groups.map(({ _id, cents }) => [_id, cents]));
    const total = groups.reduce((count, group) => count + group.count, 0);
    res.json({ records: records.map(row), total, page, size, totals: { income, expense, netChange: income - expense } });
  }));

  api.post('/transactions', auth, editor, wrap(async (req, res) => {
    const saved = await Entry.create({
      ...entryFields(req.body), company: req.company._id, expiresAt: req.company.expiresAt,
    });
    res.status(201).json(row(saved));
  }));

  api.patch('/transactions/:id', auth, editor, wrap(async (req, res) => {
    const saved = await Entry.findOneAndUpdate({
      _id: id(req.params.id), company: req.company._id,
    }, { $set: entryFields(req.body) }, { new: true });
    if (!saved) deny(404, 'Transaction not found.');
    res.json(row(saved));
  }));

  api.delete('/transactions/:id', auth, editor, wrap(async (req, res) => {
    const removed = await Entry.findOneAndDelete({ _id: id(req.params.id), company: req.company._id });
    if (!removed) deny(404, 'Transaction not found.');
    res.sendStatus(204);
  }));

  api.post('/transactions/import', auth, editor, wrap(async (req, res) => {
    let records;
    try {
      records = parse(string(req.body.csv, 'CSV', 500_000), {
        bom: true, trim: true, skip_empty_lines: true, columns: csvHeaders,
        to: 1001, max_record_size: 4000,
      });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      deny(400, 'Cannot read the CSV. Check the headers, quotes, and column counts.');
    }
    if (!records.length || records.length > 1000) deny(400, 'Include 1–1,000 transactions per CSV import.');
    const entries = new Map();
    for (const [index, record] of records.entries()) {
      try {
        const entry = entryFields(record);
        const importKey = digest(JSON.stringify(entry));
        entries.set(importKey, entry);
      } catch (error) {
        deny(400, `CSV record ${index + 1}: ${error.message}`);
      }
    }
    const result = await Entry.bulkWrite(Array.from(entries, ([importKey, entry]) => ({
      updateOne: {
        filter: { company: req.company._id, importKey },
        update: { $setOnInsert: { ...entry, createdAt: new Date(), expiresAt: req.company.expiresAt } },
        upsert: true,
        timestamps: false,
      },
    })), { ordered: false });
    res.json({ imported: result.upsertedCount, skipped: records.length - result.upsertedCount });
  }));

  api.patch('/company', auth, admin, wrap(async (req, res) => {
    const { name, cash, cashAsOf, threshold, currency } = req.body;
    const patch = {};
    if (name !== undefined) patch.name = string(name, 'Company name', 80);
    if (cash !== undefined) patch.cashCents = cents(cash, { allowZero: true, allowNegative: true });
    if (cash !== undefined || cashAsOf !== undefined) {
      patch.cashAsOf = cashAsOf === undefined ? new Date() : dateValue(cashAsOf);
      if (+patch.cashAsOf > Date.now()) deny(400, 'Cash balance date must be today or earlier.');
    }
    if (threshold !== undefined) {
      patch.threshold = Number(threshold);
      if (typeof threshold === 'boolean' || !Number.isFinite(patch.threshold) || patch.threshold < 1 || patch.threshold > 36) {
        deny(400, 'Set an alert threshold from 1 to 36 months.');
      }
    }
    if (currency !== undefined) {
      patch.currency = choice(currency, currencies, 'currency');
      if (patch.currency !== req.company.currency) deny(400, 'The base currency is fixed when the workspace is created.');
    }
    const company = await Company.findByIdAndUpdate(req.company._id, { $set: patch }, { new: true });
    res.json(identity(company, req.user));
  }));

  api.get('/team', auth, admin, wrap(async (req, res) => {
    const members = await User.find({ company: req.company._id }).select('email name role verified').sort({ createdAt: 1 }).lean();
    res.json({ members: members.map(({ _id, ...fields }) => ({ id: String(_id), ...fields })) });
  }));

  api.post('/team/invite', auth, admin, loginLimit, wrap(async (req, res) => {
    const email = emailAddress(req.body.email);
    const role = choice(req.body.role, ['finance', 'viewer'], 'role');
    const value = token();
    const fields = { role, tokenHash: digest(value), tokenExpires: tokenExpiry() };
    await User.updateOne({
      company: req.company._id, email, verified: false, password: { $exists: false },
    }, { $set: fields, $setOnInsert: { expiresAt: req.company.expiresAt } }, { upsert: true });
    const localLink = new URL('/', origin(req));
    localLink.hash = `invite=${value}`;
    const delivery = req.company.demo || !req.body.sendEmail ? { link: localLink.href, delivered: false } : (
      await deliverLink({ email, action: 'invite', value, appOrigin: origin(req) })
    );
    res.status(201).json(delivery);
  }));

  api.patch('/team/:id', auth, admin, wrap(async (req, res) => {
    const role = choice(req.body.role, ['finance', 'viewer'], 'role');
    const updated = await User.findOneAndUpdate({
      _id: id(req.params.id), company: req.company._id, role: { $ne: 'admin' },
    }, { role }, { new: true });
    if (!updated) deny(404, 'Editable team member not found.');
    res.json({ id: updated.id, role: updated.role });
  }));

  api.delete('/team/:id', auth, admin, wrap(async (req, res) => {
    const member = await User.findOneAndDelete({
      _id: id(req.params.id), company: req.company._id, role: { $ne: 'admin' },
    });
    if (!member) deny(404, 'Removable team member not found.');
    await Session.deleteMany({ user: member._id });
    res.sendStatus(204);
  }));

  api.get('/reports/:format', auth, wrap(async (req, res) => {
    const format = choice(req.params.format, ['pdf', 'xlsx'], 'report format');
    const months = req.query.months === 'all' ? 'all' : monthCount(req.query.months, 1);
    const report = await buildReport(req.company, months);
    if (format === 'pdf') sendPdf(res, req.company, report);
    else await sendExcel(res, req.company, report, req.user);
  }));

  api.use((_req, _res, next) => next(new HttpError(404, 'API endpoint not found.')));
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.code === 11000) return res.status(409).json({ message: 'This email or import record already exists.' });
    const status = error instanceof HttpError || error.status === 413 || error.type === 'entity.parse.failed' ? error.status : 500;
    if (status === 500) console.error(error.name, error.code ?? '');
    res.status(status).json({
      message: status === 500 ? 'Unexpected server error. Please try again.' : status === 413 ? 'The upload is too large.' : (
        error.type === 'entity.parse.failed' ? 'Request contains invalid JSON.' : error.message
      ),
      code: error instanceof HttpError ? error.code : undefined,
    });
  });

  const web = fileURLToPath(new URL('../../frontend/dist/', import.meta.url));
  if (existsSync(web)) {
    app.use(express.static(web, { index: false }));
    app.get('*', (_req, res) => res.sendFile('index.html', { root: web }));
  }
  return app;
}
