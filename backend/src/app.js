import { configuredPublicOrigin } from './app-origin.js';
import express from 'express';
import mongoose from 'mongoose';
import { parse } from 'csv-parse/sync';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { adminPortalPath, isAdminPortalPath, isLegacyAdminPath } from '../../shared/admin-portal.js';
import { currencies } from '../../shared/constants.js';
import { businessDay, countsInBurn, workspaceTimeZones } from '../../shared/finance.js';
import { reportScopes } from '../../shared/report-scopes.js';
import { categoryLabels, categoryOptions, classifyTransaction, fallbackCategory } from '../../shared/transaction-category.js';
import { cents, choice, dateValue, earliestTransactionYear, emailAddress, entryFields, HttpError, passwordValue, phoneNumber, profilePhoto, requestedFiscalPeriod, string } from './validation.js';
import { BankReview, Company, Entry, PendingSignup, Session, User } from './models.js';
import { accountIdentity, authenticate, authenticateAccount, beginSession, deliverLink, digest, endSession, hashPassword, identity, mailState, matchPassword, needsPasswordUpgrade, permit, token, tokenExpiry } from './auth.js';
import { withRegistrationTransaction } from './database.js';
import { BillingDraft, BillingSubscription } from './billing-models.js';
import { billingRequired, selectedPlan, trialEnrollmentEnabled } from './billing-config.js';
import { completeGoogle, finishGoogleSetup, getGoogleSetup, googleEnabled, startGoogle } from './google-auth.js';
import { activeEntries, operatingEntries, summarize, summarizeCurrentFiscalYear, summarizeQuarters } from './analytics.js';
import { createDemo } from './demo.js';
import { buildReport, reportHistory, sendExcel } from './reports.js';
import { sendPdf } from './report-pdf.js';
import { queueRunwayEmail } from './notifications.js';
import { workspaceAccess, requireWorkspaceAccess, requirePlanFeature } from './billing-access.js';
import { registerBillingRoutes, registerBillingCallbacks } from './billing-routes.js';
import { registerIntegrationRoutes } from './integrations.js';
import { registerBankRoutes } from './bank-reconciliation.js';
import { registerPlanningRoutes } from './planning.js';
import { registerFinanceInbox } from './finance-inbox.js';
import { changeWorkspaceCategories, withWorkspaceCategories } from './workspace-categories.js';
import { registerAdminRoutes } from './admin-routes.js';
import { requirePlatformSetting } from './admin-settings.js';
import { authLegalVersions, captureAuthAgreement, recordAuthAgreement } from './auth-legal.js';
import { publicSite, siteForVisitors } from './site-content.js';
import { respondToWebsite, sitemap } from './website-http.js';
import { noIndex, robotsText } from '../../shared/search.js';
import { traceApi } from './admin-telemetry.js';
import { sendSupabaseCode, supabaseOtpEnabled, verifySupabaseCode } from './supabase-auth.js';

const wrap = (handler) => (req, res, next) => Promise.resolve().then(() => handler(req, res, next)).catch(next);
const deny = (status, message, code) => { throw new HttpError(status, message, code); };
const auth = wrap(authenticate);
const accountAuth = wrap(authenticateAccount);
const workspaceAuth = wrap(async (req, res, next) => {
  await authenticate(req, res, () => {});
  req.access = await workspaceAccess(req.company);
  requireWorkspaceAccess(req.access);
  next();
});
const withFeature = (feature) => (req, _res, next) => {
  try { requirePlanFeature(req.access, feature); next(); } catch (error) { next(error); }
};
const admin = permit('admin');
const editor = permit('admin', 'finance');
const isProd = () => process.env.NODE_ENV === 'production';
const requiredCsvColumns = ['description', 'category', 'date', 'amount'];
const csvColumns = [...requiredCsvColumns, 'type', 'notes', 'excludefromburn', 'currency', 'exchangerate'];
const mobileAccountCreation = new Set(['/auth/register', '/auth/resend', '/auth/verify', '/auth/invitation']);

function limit(window, capacity, identify = (req) => req.ip) {
  const requests = new Map();
  return (req, _res, next) => {
    const now = Date.now();
    const key = identify(req);
    if (!key) return next();
    if (requests.size > 2_000) {
      for (const [ip, record] of requests) if (record.until <= now) requests.delete(ip);
      if (requests.size > 2_000 && !requests.has(key)) return next(new HttpError(429, 'Please try again later.'));
    }
    const saved = requests.get(key);
    const record = saved?.until > now ? saved : { count: 0, until: now + window };
    if (++record.count > capacity) return next(new HttpError(429, 'Too many attempts. Please try again later.'));
    requests.set(key, record);
    next();
  };
}

function origin(req) {
  return new URL(configuredPublicOrigin() || `${req.protocol}://${req.get('host')}`).origin;
}

const id = (value) => {
  if (!mongoose.isObjectIdOrHexString(value)) deny(404, 'Record not found.');
  return value;
};
function transactionBankAccount(company, value) {
  if (value == null || value === '') return null;
  const bankAccount = new mongoose.Types.ObjectId(id(value));
  const account = company.bankAccounts?.find(({ _id }) => bankAccount.equals(_id));
  if (!account) deny(400, 'Bank account not found.');
  return account;
}

const monthCount = (value, minimum = 3, maximum = 12) => {
  const count = Number(value ?? 6);
  if ((value !== undefined && typeof value !== 'string') || !Number.isInteger(count) || count < minimum || count > maximum) {
    deny(400, `Choose a range from ${minimum} to ${maximum} months.`);
  }
  return count;
};

function row(entry) {
  return {
    id: String(entry._id), description: entry.description, category: entry.category,
    date: entry.date.toISOString().slice(0, 10), type: entry.type, cents: entry.cents, notes: entry.notes,
    ...(entry.bankAccount && { bankAccount: String(entry.bankAccount) }),
    ...(entry.foreignAmount && { foreignAmount: entry.foreignAmount }),
    excludeFromBurn: !countsInBurn(entry), createdBy: entry.createdBy, updatedBy: entry.updatedBy,
  };
}

const actorOf = (user) => ({ id: user._id, name: user.name || 'Team member' });
const eventFor = (user, action, changes) => ({ action, at: new Date(), by: actorOf(user), changes });
const revisionOf = (entry) => entry.revision === undefined ? { $exists: false } : entry.revision;

function changedFields(before, after) {
  return Object.fromEntries(Object.entries(after).flatMap(([field, value]) => {
    const previous = before[field] ?? (field === 'excludeFromBurn' ? false : null);
    const unchanged = field === 'foreignAmount' && previous && value
      ? previous.currency === value.currency && previous.cents === value.cents && previous.rate === value.rate
      : JSON.stringify(previous) === JSON.stringify(value);
    return unchanged ? [] : [[field, { before: previous, after: value }]];
  }));
}

async function changeTeam(req, change) {
  const marker = token();
  const now = new Date();
  const root = await Company.findOneAndUpdate({ _id: req.billingCompany._id,
    $or: [{ teamLockUntil: null }, { teamLockUntil: { $lte: now } }],
  }, { $set: { teamLock: marker, teamLockUntil: new Date(+now + 30_000) } }, { new: true }).lean();
  if (!root) deny(409, 'Another team change is in progress. Try again.');
  try {
    const company = req.company.billingRoot ? { ...req.company, owner: root.owner } : root;
    const user = await User.findOne({ _id: req.user._id, role: 'admin', verified: true,
      $or: [{ company: company._id }, { _id: root.owner }] }).lean();
    if (!user) deny(403, 'Only administrators can manage the team.');
    const access = await workspaceAccess(company);
    requireWorkspaceAccess(access);
    requirePlanFeature(access, 'growth');
    if (root.billingManaged && await BillingSubscription.exists({ company: root._id, pendingUpgrade: { $ne: null } })) {
      deny(409, 'Finish or close your plan checkout before changing the team.');
    }
    return await change(company, String(company.owner) === String(user._id), access);
  } finally {
    await Company.updateOne({ _id: root._id, teamLock: marker }, { $unset: { teamLock: '', teamLockUntil: '' } });
  }
}

function csvHeaders(headings) {
  const headers = headings.map((heading) => heading.toLowerCase());
  if (new Set(headers).size !== headers.length || headers.some((name) => !csvColumns.includes(name)) ||
      !requiredCsvColumns.every((name) => headers.includes(name))) {
    deny(400, 'Use unique CSV headers: description, category, date, amount, and optional type, notes, excludeFromBurn, currency and exchangeRate.');
  }
  return headers;
}

async function saveImportedEntries(req, entries, { batchId = '', bank = false, csvIdentity, inactive = [], session } = {}) {
  // Bank import identity uses the original default categories so retries and existing imports match.
  const identityEntries = bank ? entries.map((entry) => ({ ...entry, category: fallbackCategory(entry.type), excludeFromBurn: false })) : (csvIdentity ?? entries);
  const batch = digest(JSON.stringify([batchId, identityEntries.map((entry) => {
    if (!entry.foreignAmount) return entry;
    const { currency, cents } = entry.foreignAmount;
    return { ...entry, cents, foreignAmount: { currency } };
  })]));
  if (inactive.length) {
    const keys = inactive.map((index) => `${batch}:${index}`);
    const imported = await Entry.find({ company: req.company._id, importKey: { $in: keys } }).select('importKey').session(session).lean();
    const known = new Set(imported.map(({ importKey }) => importKey));
    const unavailable = keys.findIndex((key) => !known.has(key));
    if (unavailable >= 0) deny(400, `CSV record ${inactive[unavailable] + 1}: Choose an available category in this workspace.`);
  }
  const importedAt = new Date();
  const result = await Entry.bulkWrite(entries.map((entry, index) => ({
    updateOne: {
      filter: { company: req.company._id, importKey: `${batch}:${index}` },
      update: { $setOnInsert: { ...entry, createdAt: importedAt, updatedAt: importedAt, expiresAt: req.company.expiresAt,
        createdBy: actorOf(req.user), revision: 0, activity: [eventFor(req.user, 'imported')] } },
      upsert: true,
      timestamps: false,
    },
  })), { ordered: false, session });
  return { imported: result.upsertedCount, skipped: entries.length - result.upsertedCount };
}

async function databaseHealth(res) {
  try {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.db.command({ ping: 1 }, { timeoutMS: 2000 });
      return res.json({ status: 'ok' });
    }
  } catch {
    // A successful ping is required before reporting readiness.
  }
  res.status(503).json({ status: 'unavailable' });
}

/** @param {{ serveWeb?: boolean, streamLedger?: boolean, hostedAdmin?: boolean, hostedNative?: boolean, reportFont?: import("node:buffer").Buffer }} options */
export function createApp({ serveWeb = true, streamLedger = true, hostedAdmin = false, hostedNative = false, reportFont } = {}) {
  const app = express();
  app.disable('x-powered-by');
  const ledgerStreams = new Map();
  const ledgerChanged = (company) => {
    for (const stream of ledgerStreams.get(String(company)) ?? []) {
      if (!stream.write('event: ledger\ndata: changed\n\n')) stream.end();
    }
  };
  const finishImport = (req, res, result) => {
    if (result.imported) {
      ledgerChanged(req.company._id);
      if (req.company.runwayEmail) queueRunwayEmail(req.company._id);
    }
    res.json(result);
  };
  const proxy = process.env.TRUST_PROXY || (process.env.RENDER === 'true' ? '1' : '');
  if (proxy) app.set('trust proxy', /^\d+$/.test(proxy) ? Number(proxy) : proxy);
  app.use((req, res, next) => {
    const cashfree = req.path === '/checkout';
    const razorpay = req.path === '/';
    const paymentScript = cashfree ? ' https://sdk.cashfree.com' : razorpay ? ' https://checkout.razorpay.com' : '';
    const draftFrame = req.query.cmsPreview === '1' && (/^\/(?:p|legal)\/[a-z0-9-]+$/.test(req.path) ||
      ['/', '/features', '/pricing', '/faq', '/runway-calculator', '/contact'].includes(req.path));
    const paymentSources = cashfree ? ' https://payments.cashfree.com https://sandbox.cashfree.com; connect-src \'self\' https://*.cashfree.com; frame-src https://*.cashfree.com' :
      razorpay ? ' https://api.razorpay.com https://checkout.razorpay.com; connect-src \'self\' https://*.razorpay.com; frame-src https://api.razorpay.com https://checkout.razorpay.com' : '';
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': draftFrame ? 'SAMEORIGIN' : 'DENY',
      'Content-Security-Policy': `default-src 'self'; script-src 'self'${paymentScript}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors ${draftFrame ? "'self'" : "'none'"}; base-uri 'none'; form-action 'self'${paymentSources}${isAdminPortalPath(req.path) ? "; frame-src 'self'" : ''}`,
    });
    if (isProd() && req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
    if (isLegacyAdminPath(req.path)) return res.sendStatus(404);
    next();
  });
  if (process.env.BURNRATE_STANDBY === 'true') {
    app.get('/api/health', wrap(async (_req, res) => databaseHealth(res)));
    app.use((_req, res) => res.set('Cache-Control', 'no-store').status(503).json({ message: 'BurnRate is in standby.' }));
    return app;
  }
  const api = express.Router();
  app.use('/api', api);
  api.use(traceApi);
  registerBillingCallbacks(api, wrap);
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const supplied = req.get('origin');
    if (hostedNative || process.env.BURNRATE_NATIVE_ENABLED === 'true') {
      res.vary('Origin');
      if (supplied === 'capacitor://localhost' || supplied === 'https://localhost') {
        if (isProd() && !req.secure && !hostedNative) return next(new HttpError(403, 'Use HTTPS to connect to BurnRate.'));
        req.burnrateNative = true;
        res.set({
          'Access-Control-Allow-Origin': supplied,
          'Access-Control-Allow-Methods': 'GET, HEAD, POST, PATCH, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-BurnRate-Workspace',
          'Access-Control-Expose-Headers': 'Content-Disposition, X-Report-Password, X-BurnRate-Session',
        });
        if (req.method === 'OPTIONS') return res.sendStatus(204);
        const path = req.path.toLowerCase().replace(/\/+$/, '');
        if ((path.startsWith('/billing/') && !['GET', 'HEAD'].includes(req.method)) || path.startsWith('/auth/google/') ||
            (isProd() && mobileAccountCreation.has(path))) {
          return next(new HttpError(403, 'This action is unavailable in the mobile app.'));
        }
        return next();
      }
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && (supplied && supplied !== origin(req) || req.get('sec-fetch-site') === 'cross-site')) {
      return next(new HttpError(403, 'Request origin is not allowed.'));
    }
    next();
  });
  api.use(express.json({ limit: '750kb' }));
  const loginLimit = limit(15 * 60_000, 120);
  const addressKey = (req) => typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : null;
  const passwordLimit = limit(15 * 60_000, 15, addressKey);
  const deliveryLimit = limit(15 * 60_000, 8, addressKey);
  const recoveryLimit = limit(15 * 60_000, 4, addressKey);
  const emailChangeLimit = limit(15 * 60_000, 4, (req) => String(req.user._id));

  api.get('/health', wrap(async (_req, res) => databaseHealth(res)));
  api.get('/website', wrap(async (_req, res) => res.json(await siteForVisitors())));
  api.get('/website/sitemap', wrap((req, res) => sitemap(req, res, origin(req))));
  api.get('/auth/options', wrap(async (_req, res) => {
    const site = await publicSite();
    const { technical } = site.cms;
    const mail = mailState();
    res.json({ ...mail, registrationEnabled: mail.registrationEnabled && technical.registration,
      registrationMessage: technical.registration ? undefined : technical.registrationMessage, googleEnabled: googleEnabled(),
      supabaseOtpEnabled: supabaseOtpEnabled(), billingRequired: billingRequired(), trialEnrollmentEnabled: await trialEnrollmentEnabled(), legalVersions: authLegalVersions(site) });
  }));
  api.get('/auth/me', accountAuth, wrap(async (req, res) => res.json(await accountIdentity(req.company, req.user))));
  api.post('/auth/workspace-tour', accountAuth, wrap(async (req, res) => {
    if (req.company && !req.company.demo && req.user.company &&
        String(req.company._id) === String(req.user.company) && req.user.workspaceTourPending) {
      await User.updateOne({ _id: req.user._id, workspaceTourPending: true }, { $set: { workspaceTourPending: false } });
    }
    res.sendStatus(204);
  }));
  api.post('/auth/google/start', loginLimit, wrap(startGoogle));
  api.post('/auth/google/link', loginLimit, auth, wrap(startGoogle));
  api.get('/auth/google/callback', loginLimit, wrap(completeGoogle));
  api.get('/auth/google/setup', loginLimit, wrap(getGoogleSetup));
  api.post('/auth/google/setup', loginLimit, wrap(finishGoogleSetup));
  registerBillingRoutes(api, { accountAuth, wrap, limit, origin });
  registerIntegrationRoutes(api, { auth: workspaceAuth, admin, limit, origin, wrap });
  registerAdminRoutes(api, { accountAuth, wrap, limit, origin, hostedAdmin });
  registerBankRoutes(api, { auth: workspaceAuth, editor, wrap, changed: ledgerChanged, notify: queueRunwayEmail });
  registerFinanceInbox(api, { auth: workspaceAuth, editor, wrap, changed: ledgerChanged });
  registerPlanningRoutes(api, { auth: workspaceAuth, growth: withFeature('growth'), editor, wrap, changed: ledgerChanged, limit });

  api.patch('/auth/profile', auth, wrap(async (req, res) => {
    const { name, phone, photo } = req.body;
    const fields = { name: string(name, 'Name', 80) };
    const update = { $set: fields };
    if (photo === null) update.$unset = { photo: '', photoUpdatedAt: '' };
    else if (photo !== undefined) {
      fields.photo = profilePhoto(photo);
      fields.photoUpdatedAt = new Date();
    }
    if (phone === null || phone === '') update.$unset = { ...update.$unset, phone: '' };
    else if (phone !== undefined) fields.phone = phoneNumber(phone);
    const user = await User.findByIdAndUpdate(req.user._id, update, { new: true });
    if (!user) deny(401, 'Sign in to continue.');
    res.json(await accountIdentity(req.company, user));
  }));

  api.post('/auth/profile/email', auth, emailChangeLimit, deliveryLimit, wrap(async (req, res) => {
    if (req.company.demo) deny(403, 'Create your own account to change your email address.');
    const address = emailAddress(req.body?.email);
    if (address === req.user.email || await User.exists({ email: address })) deny(409, 'Choose a different email address.');
    const value = token();
    const saved = await User.updateOne({ _id: req.user._id, email: req.user.email }, { $set: {
      pendingEmail: { address, stage: 'current', tokenHash: digest(value), expiresAt: tokenExpiry() },
    } });
    if (!saved.matchedCount) deny(409, 'Your account email changed. Refresh your profile.');
    res.json(await deliverLink({ email: req.user.email, action: 'confirm-email', emailStage: 'current', value,
      appOrigin: origin(req), company: req.company._id }));
  }));

  api.post('/auth/profile/email/confirm', loginLimit, wrap(async (req, res) => {
    const value = string(req.body?.token, 'Email confirmation token', 64, 64);
    const query = { 'pendingEmail.tokenHash': digest(value), 'pendingEmail.expiresAt': { $gt: new Date() }, verified: true };
    const candidate = await User.findOne(query).select('company pendingEmail.address pendingEmail.stage').lean();
    if (!candidate) deny(400, 'This email confirmation link is invalid or expired.');
    const { address, stage } = candidate.pendingEmail;
    if (stage === 'current') {
      const next = token();
      const changed = await User.updateOne({ ...query, _id: candidate._id }, { $set: {
        'pendingEmail.stage': 'new', 'pendingEmail.tokenHash': digest(next), 'pendingEmail.expiresAt': tokenExpiry(),
      } });
      if (!changed.modifiedCount) deny(400, 'This email confirmation link is invalid or expired.');
      const delivery = await deliverLink({ email: address, action: 'confirm-email', emailStage: 'new', value: next,
        appOrigin: origin(req), company: candidate.company });
      return res.json({ status: 'verify-new', ...delivery });
    }
    try {
      const updated = await User.updateOne({ ...query, _id: candidate._id, 'pendingEmail.stage': 'new' }, {
        $set: { email: address }, $unset: { pendingEmail: '', resetHash: '', resetExpires: '' },
      });
      if (!updated.modifiedCount) deny(400, 'This email confirmation link is invalid or expired.');
    } catch (error) {
      if (error.code !== 11000) throw error;
      deny(409, 'This email is already in use. Request a new change from your profile.');
    }
    res.json({ status: 'changed' });
  }));

  api.get('/auth/profile/photo', auth, wrap(async (req, res) => {
    const user = await User.findById(req.user._id).select('photo');
    if (!user?.photo) deny(404, 'Profile photo not found.');
    res.type('jpeg').send(user.photo);
  }));

  api.post('/auth/demo', loginLimit, wrap(async (req, res) => {
    if (!mailState().demoEnabled) deny(404, 'Demo is unavailable.');
    const { company, user } = await createDemo();
    res.status(201).json(await beginSession(req, res, user, company));
  }));

  api.post('/auth/register', loginLimit, deliveryLimit, wrap(async (req, res) => {
    const site = await publicSite();
    const { technical } = site.cms;
    if (!technical.registration) throw new HttpError(503, technical.registrationMessage, 'REGISTRATION_PAUSED');
    const input = req.body;
    const legalAgreement = captureAuthAgreement(input?.legalAgreement, site, 'email-signup');
    const email = emailAddress(input.email);
    const name = string(input.name, 'Name', 80);
    const trial = input.trial ? selectedPlan(input.trial) : null;
    const phone = input.phone !== undefined ? phoneNumber(input.phone) : undefined;
    if (trial) await requirePlatformSetting('trial-enrollment');
    if (!trial && billingRequired()) deny(400, 'Choose a plan to create a BurnRate account.', 'PLAN_REQUIRED');
    const companyName = trial ? undefined : string(input.company, 'Company name', 80);
    const currency = trial ? undefined : choice(input.currency || 'USD', currencies, 'currency');
    const password = trial || input.password !== undefined ? await hashPassword(passwordValue(input.password)) : undefined;
    if (isProd() && !mailState().mail) deny(503, 'Email verification is unavailable.');
    const value = token();
    if (await User.exists({ email, verified: true })) return res.status(201).json({ delivered: true });
    await PendingSignup.create({ email, name, phone, companyName, currency, password, legalAgreement, ...(trial && { trial }), tokenHash: digest(value), expiresAt: tokenExpiry() });
    req.telemetrySignup = true;
    res.status(201).json(await deliverLink({ email, action: trial ? 'verify-trial' : 'verify', value, appOrigin: origin(req) }));
  }));

  api.post('/auth/resend', loginLimit, deliveryLimit, wrap(async (req, res) => {
    const email = emailAddress(req.body.email);
    const password = passwordValue(req.body.password);
    const candidate = await PendingSignup.findOne({ email, password: { $exists: true }, expiresAt: { $gt: new Date() } })
      .sort({ createdAt: -1, _id: -1 }).select('+password +tokenHash');
    const user = candidate ?? await User.findOne({ email, verified: false, password: { $exists: true } }).select('+password +tokenHash');
    if (!(await matchPassword(password, user?.password))) deny(401, 'Check your email and password.');
    const value = token();
    const updated = candidate
      ? await PendingSignup.updateOne({ _id: candidate._id, tokenHash: candidate.tokenHash }, { tokenHash: digest(value), expiresAt: tokenExpiry() })
      : await User.updateOne({ _id: user._id, verified: false, tokenHash: user.tokenHash }, { tokenHash: digest(value), tokenExpires: tokenExpiry() });
    if (!updated.modifiedCount) deny(409, 'The verification request changed. Try again.');
    res.json(await deliverLink({ email, action: candidate?.trial?.plan ? 'verify-trial' : 'verify', value, appOrigin: origin(req) }));
  }));

  api.post('/auth/verify', loginLimit, wrap(async (req, res) => {
    const value = string(req.body.token, 'Verification token', 64, 64);
    const tokenHash = digest(value);
    const preview = await PendingSignup.findOne({ tokenHash, expiresAt: { $gt: new Date() } }).select('trial').lean();
    const trial = preview?.trial?.plan ? selectedPlan(preview.trial) : null;
    const password = trial ? null : await hashPassword(passwordValue(req.body.password));
    const { user, company } = await withRegistrationTransaction(async (session) => {
      const now = new Date();
      const candidate = await PendingSignup.findOneAndDelete({ tokenHash, expiresAt: { $gt: now } }, { session }).select('+password').lean();
      if (candidate) {
        const { email, name, phone, companyName, currency } = candidate;
        const existing = await User.findOne({ email }).select('_id verified').session(session).lean();
        if (existing?.verified) deny(400, 'This verification link is invalid or expired.');
        const owner = existing?._id ?? new mongoose.Types.ObjectId();
        if (trial && candidate.trial?.plan) {
          const user = await User.findOneAndUpdate({ _id: owner, email, verified: false }, {
            $set: { name, phone, password: candidate.password, verified: true, role: 'admin', trialAccount: true, workspaceTourPending: true },
            $unset: { company: '', tokenHash: '', tokenExpires: '', expiresAt: '' },
          }, { upsert: true, new: true, session });
          await BillingDraft.updateOne({ user: owner }, { $set: { selection: trial } }, { upsert: true, session });
          await recordAuthAgreement(user, candidate.legalAgreement, session);
          await PendingSignup.deleteMany({ email }, { session });
          return { user, company: null };
        }
        if (!password) deny(400, 'This verification link is invalid or expired.');
        const company = await new Company({ name: companyName, currency, owner }).save({ session });
        let user;
        try {
          user = await User.findOneAndUpdate({ _id: owner, email, verified: false }, {
            $set: { name, phone, password, verified: true, company: company._id, role: 'admin', workspaceTourPending: true },
            $unset: { tokenHash: '', tokenExpires: '', expiresAt: '' },
          }, { upsert: true, new: true, runValidators: true, session });
        } catch (error) {
          if (error.code !== 11000) throw error;
          if (!session) await Company.deleteOne({ _id: company._id });
          deny(400, 'This verification link is invalid or expired.');
        }
        await recordAuthAgreement(user, candidate.legalAgreement, session);
        await PendingSignup.deleteMany({ email }, { session });
        return { user, company };
      }
      if (!password) deny(400, 'This verification link is invalid or expired.');
      const user = await User.findOneAndUpdate({
        tokenHash, tokenExpires: { $gt: now }, verified: false, password: { $exists: true },
      }, { $set: { verified: true, password, workspaceTourPending: true }, $unset: { tokenHash: '', tokenExpires: '' } }, { new: true, session });
      if (!user) deny(400, 'This verification link is invalid or expired.');
      const company = await Company.findById(user.company).session(session);
      if (!company || (company.demo && +company.expiresAt <= Date.now())) deny(400, 'This workspace has expired.');
      return { user, company };
    });
    res.json({ verified: true, ...await beginSession(req, res, user, company) });
  }));

  api.post('/auth/forgot', loginLimit, recoveryLimit, wrap(async (req, res) => {
    const email = emailAddress(req.body.email);
    if (!mailState().registrationEnabled) deny(503, 'Password recovery email is temporarily unavailable.');
    const value = token();
    const user = await User.findOneAndUpdate({ email, verified: true, password: { $exists: true }, expiresAt: null }, {
      $set: { resetHash: digest(value), resetExpires: new Date(Date.now() + 30 * 60_000) },
    });
    const delivery = () => deliverLink({ email, action: 'reset', value, appOrigin: origin(req), company: user.company });
    if (user && !isProd() && !mailState().mail) return res.status(202).json(await delivery());
    if (user) void delivery().catch(() => console.error('Password recovery email delivery failed.'));
    res.status(202).json({ delivered: true });
  }));

  api.post('/auth/reset', loginLimit, wrap(async (req, res) => {
    const value = string(req.body.token, 'Reset token', 64, 64);
    const password = await hashPassword(passwordValue(req.body.password));
    const user = await User.findOneAndUpdate({ resetHash: digest(value), resetExpires: { $gt: new Date() }, verified: true }, {
      $set: { password }, $inc: { passwordVersion: 1 }, $unset: { resetHash: '', resetExpires: '' },
    });
    if (!user) deny(400, 'This reset link is invalid or expired.');
    res.json({ reset: true });
  }));

  api.post('/auth/invitation', loginLimit, wrap(async (req, res) => {
    const value = string(req.body.token, 'Invitation token', 64, 64);
    const name = string(req.body.name, 'Name', 80);
    const password = await hashPassword(passwordValue(req.body.password));
    const agreement = captureAuthAgreement(req.body?.legalAgreement, await publicSite(), 'invitation-signup');
    const { user, company } = await withRegistrationTransaction(async (session) => {
      const user = await User.findOneAndUpdate({
        tokenHash: digest(value), tokenExpires: { $gt: new Date() }, verified: false, password: { $exists: false },
      }, { $set: { name, password, verified: true, workspaceTourPending: true }, $unset: { tokenHash: '', tokenExpires: '' } }, { new: true, session });
      if (!user) deny(400, 'This invitation link is invalid or expired.');
      const company = await Company.findById(user.company).session(session);
      if (!company || company.demo && +company.expiresAt <= Date.now()) deny(400, 'This workspace has expired.');
      await recordAuthAgreement(user, agreement, session);
      return { user, company };
    });
    res.json(await beginSession(req, res, user, company));
  }));

  api.post('/auth/email-code/send', loginLimit, deliveryLimit, wrap(sendSupabaseCode));
  api.post('/auth/email-code/verify', loginLimit, passwordLimit, wrap(verifySupabaseCode));

  api.post('/auth/login', loginLimit, passwordLimit, wrap(async (req, res) => {
    const agreement = captureAuthAgreement(req.body?.legalAgreement, await publicSite(), 'password-signin');
    const email = emailAddress(req.body.email);
    const password = passwordValue(req.body.password);
    const user = await User.findOne({ email }).select('+password');
    const candidate = user?.verified ? null : await PendingSignup.findOne({ email, password: { $exists: true }, expiresAt: { $gt: new Date() } })
      .sort({ createdAt: -1, _id: -1 }).select('+password');
    if (!(await matchPassword(password, candidate?.password ?? user?.password))) deny(401, 'Check your email and password.');
    if (!user?.verified) deny(403, 'Verify your email to continue.', 'UNVERIFIED');
    const company = user.company ? await Company.findById(user.company) : null;
    if ((!company && (user.company || !user.trialAccount)) || (company?.demo && +company.expiresAt <= Date.now())) deny(401, 'Your workspace is unavailable.');
    if (needsPasswordUpgrade(user.password)) {
      await User.updateOne({ _id: user._id, password: user.password }, { $set: { password: await hashPassword(password) } });
    }
    res.json(await beginSession(req, res, user, company, (session) => recordAuthAgreement(user, agreement, session)));
  }));

  api.post('/auth/logout', wrap(async (req, res) => {
    await endSession(req, res);
    res.sendStatus(204);
  }));

  api.get('/analytics', workspaceAuth, wrap(async (req, res) => {
    const months = monthCount(req.query.months);
    const now = new Date();
    const fiscal = requestedFiscalPeriod(req.query.fiscalYear, req.company, now);
    const [{ recentEntries, ...stats }, bankPending] = await Promise.all([
      summarize(req.company, req.access.growth ? months : 3, now, true, false, fiscal),
      BankReview.countDocuments({ company: req.company._id }),
    ]);
    const recent = recentEntries.map(row);
    if (req.access.growth) return res.json({ ...stats, recent, bankPending });
    const { trend, scenarios, alerts, previous, periodExpenses, forecast: { target, ...forecast }, ...baseline } = stats;
    res.json({ ...baseline, forecast, recent, bankPending });
  }));
  api.get('/analytics/quarters', workspaceAuth, withFeature('growth'), wrap(async (req, res) => {
    const count = choice(req.query.count ?? '2', ['1', '2', '3', '4'], 'quarter range');
    const now = new Date();
    res.json(await summarizeQuarters(req.company, Number(count), now, requestedFiscalPeriod(req.query.fiscalYear, req.company, now)));
  }));
  api.get('/alerts', workspaceAuth, withFeature('growth'), wrap(async (req, res) => res.json({ alerts: (await summarizeCurrentFiscalYear(req.company)).alerts })));

  api.get('/transactions/changes', (req, _res, next) => {
    if (typeof req.query.workspace === 'string') req.headers['x-burnrate-workspace'] = req.query.workspace;
    next();
  }, workspaceAuth, (req, res) => {
    if (!streamLedger) return res.sendStatus(204);
    const company = String(req.company._id);
    const streams = ledgerStreams.get(company) ?? new Set();
    streams.add(res);
    ledgerStreams.set(company, streams);
    const heartbeat = setInterval(() => { if (!res.write(': heartbeat\n\n')) res.end(); }, 15_000);
    // Reconnect regularly to recheck workspace access and catch up after interruptions.
    const expiry = setTimeout(() => res.end(), 60_000);
    res.on('close', () => {
      clearInterval(heartbeat);
      clearTimeout(expiry);
      streams.delete(res);
      if (!streams.size) ledgerStreams.delete(company);
    });
    res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    res.write('retry: 2500\n\n');
  });

  api.get('/transactions', workspaceAuth, wrap(async (req, res) => {
    const { q, type, category, from, to, account, entry } = req.query;
    const fiscal = requestedFiscalPeriod(req.query.fiscalYear, req.company);
    const conditions = { company: req.company._id, ...activeEntries };
    if (entry) conditions._id = new mongoose.Types.ObjectId(id(entry));
    if (account) conditions.bankAccount = new mongoose.Types.ObjectId(id(account));
    if (type) conditions.type = choice(type, ['expense', 'income'], 'transaction type');
    if (category) conditions.category = string(category, 'Category', 40);
    if (q) conditions.description = { $regex: string(q, 'Search', 120).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    if (from || to) {
      conditions.date = {};
      if (from) conditions.date.$gte = dateValue(from);
      if (to) conditions.date.$lte = dateValue(to);
      if (from && to && conditions.date.$gte > conditions.date.$lte) deny(400, 'The start date must precede the end date.');
    }
    if (fiscal) {
      const lower = conditions.date?.$gte;
      const upper = conditions.date?.$lte;
      conditions.date = { $gte: lower > fiscal.start ? lower : fiscal.start, $lte: upper < fiscal.day ? upper : fiscal.day };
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
        { $facet: {
          operating: [{ $match: operatingEntries }, { $group: { _id: '$type', cents: { $sum: '$cents' } } }],
          cash: [{ $group: { _id: '$type', cents: { $sum: '$cents' }, count: { $sum: 1 } } }],
        } },
      ]),
    ]);
    const { income = 0, expense = 0 } = Object.fromEntries(groups[0].operating.map(({ _id, cents }) => [_id, cents]));
    const total = groups[0].cash.reduce((count, group) => count + group.count, 0);
    const cashMovement = groups[0].cash.reduce((balance, group) => balance + (group._id === 'income' ? group.cents : -group.cents), 0);
    res.json({ records: records.map(row), total, page, size, totals: { income, expense, netChange: income - expense }, cashMovement });
  }));

  api.get('/transactions/activity', workspaceAuth, withFeature('team'), wrap(async (req, res) => {
    const fiscal = requestedFiscalPeriod(req.query.fiscalYear, req.company);
    const activity = await Entry.aggregate([
      { $match: { company: req.company._id, 'activity.0': { $exists: true }, ...(fiscal && { date: { $gte: fiscal.start, $lte: fiscal.day } }) } },
      { $project: { description: 1, activity: 1 } },
      { $unwind: { path: '$activity', includeArrayIndex: 'eventIndex' } }, { $sort: { 'activity.at': -1, _id: -1, eventIndex: -1 } }, { $limit: 50 },
    ]);
    res.json({ activity: activity.map((entry) => ({ id: String(entry._id), description: entry.description, ...entry.activity })) });
  }));

  api.post('/transactions', workspaceAuth, editor, wrap(async (req, res) => {
    const saved = await withWorkspaceCategories(req.company._id, async (company, session) => {
      const account = transactionBankAccount(company, req.body.bankAccount);
      const fields = entryFields(req.body, company, {
        multiCurrency: req.access.multiCurrency, bankCurrency: account && (account.currency ?? company.currency),
      });
      const [entry] = await Entry.create([{
        ...fields, ...(account && { bankAccount: account._id }), company: company._id, expiresAt: company.expiresAt,
        createdBy: actorOf(req.user), activity: [eventFor(req.user, 'created')], revision: 0,
      }], { session });
      return entry;
    });
    ledgerChanged(req.company._id);
    if (req.company.runwayEmail) queueRunwayEmail(req.company._id);
    res.status(201).json(row(saved));
  }));

  api.patch('/transactions/:id', workspaceAuth, editor, wrap(async (req, res) => {
    const scope = { _id: id(req.params.id), company: req.company._id, ...activeEntries };
    const saved = await withWorkspaceCategories(req.company._id, async (company, session) => {
      const previous = await Entry.findOne(scope).session(session).lean();
      if (!previous) deny(404, 'Transaction not found.');
      const account = transactionBankAccount(company, req.body.bankAccount === undefined ? previous.bankAccount : req.body.bankAccount);
      const input = { ...req.body, excludeFromBurn: req.body.excludeFromBurn ?? previous.excludeFromBurn };
      if (previous.foreignAmount && input.currency === undefined && input.exchangeRate === undefined) {
        if (cents(input.amount) !== previous.cents) deny(400, 'Choose the original currency and its exchange rate to change this amount.');
        const { currency, rate, cents: original } = previous.foreignAmount;
        Object.assign(input, { currency, exchangeRate: rate, amount: (original / 100).toFixed(2) });
      }
      const fields = entryFields(input, company, {
        previous, multiCurrency: req.access.multiCurrency, bankCurrency: account && (account.currency ?? company.currency),
      });
      fields.foreignAmount ??= null;
      if (req.body.bankAccount !== undefined) fields.bankAccount = account?._id ?? null;
      const changes = changedFields(previous, fields);
      if (!Object.keys(changes).length) return previous;
      return Entry.findOneAndUpdate({ ...scope, revision: revisionOf(previous) }, {
        $set: { ...fields, updatedBy: actorOf(req.user) }, $inc: { revision: 1 }, $push: { activity: eventFor(req.user, 'edited', changes) },
        ...(['date', 'cents', 'type', 'bankAccount', 'foreignAmount'].some((field) => Object.hasOwn(changes, field)) && { $unset: { bankEvidence: '' } }),
      }, { new: true, session });
    });
    if (!saved) deny(409, 'This transaction changed. Reload it before editing again.');
    ledgerChanged(req.company._id);
    if (req.company.runwayEmail) queueRunwayEmail(req.company._id);
    res.json(row(saved));
  }));

  api.delete('/transactions/:id', workspaceAuth, editor, wrap(async (req, res) => {
    const removed = await Entry.findOneAndUpdate({ _id: id(req.params.id), company: req.company._id, ...activeEntries }, {
      $set: { deletedAt: new Date(), updatedBy: actorOf(req.user) }, $inc: { revision: 1 }, $push: { activity: eventFor(req.user, 'deleted') },
    });
    if (!removed) deny(404, 'Transaction not found.');
    ledgerChanged(req.company._id);
    if (req.company.runwayEmail) queueRunwayEmail(req.company._id);
    res.sendStatus(204);
  }));

  api.post('/transactions/import', workspaceAuth, editor, wrap(async (req, res) => {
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
    const batchId = req.body.batchId === undefined ? '' : string(req.body.batchId, 'Import batch', 64);
    const result = await withWorkspaceCategories(req.company._id, (company, session) => {
      const entries = records.map((record, index) => {
        try {
          return entryFields(record, company, { ...req.access, historical: true });
        } catch (error) {
          if (!(error instanceof HttpError) || error.status === 403) throw error;
          deny(400, `CSV record ${index + 1}: ${error.message}`);
        }
      });
      const csvIdentity = entries.map((entry, index) => ({
        ...entry, category: categoryLabels(company, entry.type, records[index].category).source,
      }));
      const active = Object.fromEntries(['expense', 'income'].map((type) => [type, new Set(categoryOptions(company, type))]));
      const inactive = entries.flatMap((entry, index) => active[entry.type].has(entry.category) ? [] : [index]);
      return saveImportedEntries(req, entries, { batchId, csvIdentity, inactive, session });
    });
    finishImport(req, res, result);
  }));

  api.post('/transactions/import/bank', workspaceAuth, editor, wrap(async (req, res) => {
    const { records } = req.body;
    if (!Array.isArray(records) || !records.length || records.length > 1000) {
      deny(400, 'Include 1–1,000 transactions per bank import.');
    }
    const result = await withWorkspaceCategories(req.company._id, (company, session) => {
      const entries = records.map((record, index) => {
        try {
          const type = choice(record?.type, ['income', 'expense'], 'transaction type');
          const { date, description, amount, notes, currency, exchangeRate } = record;
          const category = record.category ?? classifyTransaction({ type, description, notes }, company);
          return entryFields({ date, description, amount, notes, type, category, currency, exchangeRate }, company, req.access);
        } catch (error) {
          if (!(error instanceof HttpError) || error.status === 403) throw error;
          deny(400, `Bank transaction ${index + 1}: ${error.message}`);
        }
      });
      return saveImportedEntries(req, entries, { bank: true, session });
    });
    finishImport(req, res, result);
  }));

  api.patch('/company/categories', workspaceAuth, admin, wrap(async (req, res) => {
    const company = await changeWorkspaceCategories(req.company._id, req.body);
    ledgerChanged(req.company._id);
    res.json(identity(company.billingRoot ? { ...company.toObject(), owner: req.billingCompany.owner } : company, req.user));
  }));

  api.patch('/company', workspaceAuth, admin, wrap(async (req, res) => {
    const { name, cash, cashAsOf, threshold, currency, timeZone, runwayEmail, preferBankAccounts } = req.body;
    const patch = {};
    if (name !== undefined) patch.name = string(name, 'Company name', 80);
    if (timeZone !== undefined) patch.timeZone = choice(timeZone, workspaceTimeZones, 'time zone');
    if (runwayEmail !== undefined) {
      if (runwayEmail) requirePlanFeature(req.access, 'growth');
      if (typeof runwayEmail !== 'boolean') deny(400, 'Choose whether to send runway emails.');
      if (runwayEmail && isProd() && !mailState().mail) deny(503, 'Runway email delivery is unavailable.');
      patch.runwayEmail = runwayEmail;
    }
    if (preferBankAccounts !== undefined) {
      if (typeof preferBankAccounts !== 'boolean') deny(400, 'Choose a cash balance source.');
      if (preferBankAccounts && !req.company.bankAccounts?.some((account) => account.cashAsOf)) {
        deny(400, 'Confirm a closing balance for at least one bank account.');
      }
      patch.preferBankAccounts = preferBankAccounts;
    }
    if (cash !== undefined) {
      patch.preferBankAccounts = preferBankAccounts ?? false;
      patch.cashCents = cents(cash, { allowZero: true, allowNegative: true });
    }
    if (cash !== undefined || cashAsOf !== undefined) {
      const today = businessDay({ ...req.company, ...patch });
      patch.cashAsOf = cashAsOf === undefined ? today : dateValue(cashAsOf);
      if (patch.cashAsOf > today) deny(400, 'Cash balance date must be today or earlier.');
    }
    if (threshold !== undefined) {
      requirePlanFeature(req.access, 'growth');
      patch.threshold = Number(threshold);
      if (typeof threshold === 'boolean' || !Number.isFinite(patch.threshold) || patch.threshold < 1 || patch.threshold > 36) {
        deny(400, 'Set an alert threshold from 1 to 36 months.');
      }
    }
    if (currency !== undefined) {
      patch.currency = choice(currency, currencies, 'currency');
      if (patch.currency !== req.company.currency) deny(400, 'The base currency is fixed when the workspace is created.');
    }
    const company = await Company.findByIdAndUpdate(req.company._id, { $set: patch, ...(runwayEmail === false ? { $unset: { runwayEmailState: '' } } : {}) }, { new: true });
    ledgerChanged(req.company._id);
    if (company.runwayEmail) queueRunwayEmail(company._id);
    res.json(identity(company.billingRoot ? { ...company.toObject(), owner: req.billingCompany.owner } : company, req.user));
  }));

  api.get('/team', workspaceAuth, withFeature('growth'), admin, wrap(async (req, res) => {
    const members = await User.find({ $or: [{ company: req.company._id }, { _id: req.company.owner }] }).select('email name role verified').sort({ createdAt: 1 }).lean();
    res.json({ ownerId: String(req.company.owner), members: members.map(({ _id, ...fields }) => ({ id: String(_id), ...fields })) });
  }));

  api.post('/team/invite', workspaceAuth, withFeature('growth'), admin, loginLimit, wrap(async (req, res) => {
    const email = emailAddress(req.body.email);
    const role = choice(req.body.role, ['admin', 'finance', 'viewer'], 'role');
    const value = token();
    const fields = { role, tokenHash: digest(value), tokenExpires: tokenExpiry() };
    await changeTeam(req, async (company, owner, access) => {
      const existing = await User.findOne({ company: company._id, email }).select('_id role').lean();
      if (!access.team && role !== 'finance') requirePlanFeature(access, 'team');
      if (access.teamRoles === false && role !== 'finance') deny(409, 'Your upcoming plan supports Finance roles only.');
      if (!access.canInvite && access.plan) deny(409, 'This workspace is outside the upcoming subscription.');
      if (!existing && access.seats && 1 + await User.countDocuments({ company: company._id, _id: { $ne: company.owner } }) >= access.seats) {
        deny(409, 'Your plan has reached its workspace user limit.', 'TEAM_LIMIT');
      }
      if ((role === 'admin' || existing?.role === 'admin') && !owner) deny(403, 'Only the owner can manage administrators.');
      await User.updateOne({ company: company._id, email, verified: false, password: { $exists: false } },
        { $set: fields, $setOnInsert: { expiresAt: company.expiresAt } }, { upsert: true });
    });
    const localLink = new URL('/', origin(req));
    localLink.hash = `invite=${value}`;
    const delivery = req.company.demo || !req.body.sendEmail ? { link: localLink.href, delivered: false } : (
      await deliverLink({ email, action: 'invite', value, appOrigin: origin(req), company: req.company._id })
    );
    res.status(201).json(delivery);
  }));

  api.patch('/team/:id', workspaceAuth, admin, wrap(async (req, res) => {
    const role = choice(req.body.role, ['admin', 'finance', 'viewer'], 'role');
    const updated = await changeTeam(req, async (company, owner, access) => {
      if (!access.team && role !== 'finance') requirePlanFeature(access, 'team');
      if (access.teamRoles === false && role !== 'finance') deny(409, 'Your upcoming plan supports Finance roles only.');
      const member = await User.findOne({ _id: id(req.params.id), company: company._id });
      if (!member) deny(404, 'Team member not found.');
      if (String(member._id) === String(company.owner)) deny(403, 'Transfer ownership before changing the owner’s role.');
      if ((role === 'admin' || member.role === 'admin') && !owner) deny(403, 'Only the owner can manage administrators.');
      member.role = role;
      return member.save();
    });
    res.json({ id: updated.id, role: updated.role });
  }));

  api.delete('/team/:id', workspaceAuth, admin, wrap(async (req, res) => {
    await changeTeam(req, async (company, owner) => {
      const member = await User.findOne({ _id: id(req.params.id), company: company._id });
      if (!member) deny(404, 'Team member not found.');
      if (String(member._id) === String(company.owner)) deny(403, 'Transfer ownership before removing the owner.');
      if (member.role === 'admin' && !owner) deny(403, 'Only the owner can manage administrators.');
      await member.deleteOne();
      await Session.deleteMany({ user: member._id });
    });
    res.sendStatus(204);
  }));

  api.post('/team/:id/ownership', workspaceAuth, withFeature('team'), admin, wrap(async (req, res) => {
    if (req.company.billingRoot) deny(409, 'Transfer organization ownership from the primary workspace.');
    const company = await changeTeam(req, async (workspace, owner, access) => {
      requirePlanFeature(access, 'team');
      if (!owner) deny(403, 'Only the current owner can transfer ownership.');
      const target = await User.findOne({ _id: id(req.params.id), company: workspace._id, role: 'admin', verified: true }).select('_id').lean();
      if (!target) deny(400, 'Choose an active administrator.');
      const updated = await Company.findOneAndUpdate({ _id: workspace._id, owner: req.user._id, teamLock: workspace.teamLock },
        { $set: { owner: target._id } }, { new: true });
      if (!updated) deny(409, 'Ownership changed. Reload the team before continuing.');
      return updated;
    });
    res.json(identity(company, req.user));
  }));

  api.get('/reports/history', workspaceAuth, withFeature('growth'), wrap(async (req, res) => {
    const now = new Date();
    res.json(await reportHistory(req.company, now, requestedFiscalPeriod(req.query.fiscalYear, req.company, now)));
  }));

  api.get('/reports/:format', workspaceAuth, withFeature('growth'), wrap(async (req, res) => {
    const format = choice(req.params.format, ['pdf', 'xlsx'], 'report format');
    const now = new Date();
    const day = businessDay(req.company, now);
    const maxMonths = (day.getUTCFullYear() - earliestTransactionYear) * 12 + day.getUTCMonth() + 1;
    const months = req.query.months === 'all' ? 'all' : monthCount(req.query.months, 1, maxMonths);
    await requirePlatformSetting('report-exports');
    const scope = choice(req.query.scope ?? 'all', Object.keys(reportScopes), 'transaction scope');
    const encrypted = choice(req.query.encrypted ?? 'false', ['true', 'false'], 'report encryption') === 'true';
    if (encrypted) requirePlanFeature(req.access, 'team');
    if (encrypted && format !== 'pdf') deny(400, 'Password protection is available for PDF reports.');
    const report = await buildReport(req.company, months, now, scope, requestedFiscalPeriod(req.query.fiscalYear, req.company, now));
    if (res.destroyed) return;
    if (format === 'pdf') sendPdf(res, req.company, report, { encrypted, font: reportFont });
    else await sendExcel(res, req.company, report, req.user);
  }));

  api.use((_req, _res, next) => next(new HttpError(404, 'API endpoint not found.')));
  app.use((error, req, res, next) => {
    req.failureCode = error.code;
    if (res.headersSent) return next(error);
    if (error.code === 11000) return res.status(409).json({
      message: error.keyPattern?.mode && error.keyPattern?.code ? 'This promo code already exists in the current billing environment.' : 'This record already exists.',
    });
    const status = error instanceof HttpError || error.status === 413 || error.type === 'entity.parse.failed' ? error.status : 500;
    if (status === 500) console.error(error.name, error.code ?? '');
    res.status(status).json({
      message: status === 500 ? 'Unexpected server error. Please try again.' : status === 413 ? 'The upload is too large.' : (
        error.type === 'entity.parse.failed' ? 'Request contains invalid JSON.' : error.message
      ),
      code: error instanceof HttpError ? error.code : undefined,
      requestId: req.requestId,
    });
  });

  const web = serveWeb ? fileURLToPath(new URL('../../frontend/dist/', import.meta.url)) : null;
  if (web && existsSync(web)) {
    app.get('*', (req, res, next) => {
      if (!isAdminPortalPath(req.path)) return next();
      res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'private, no-store' })
        .sendFile(`${adminPortalPath.slice(1)}/index.html`, { root: web });
    });
    app.get('/sitemap.xml', wrap((req, res) => sitemap(req, res, origin(req))));
    app.get('/robots.txt', (req, res) => res.type('text/plain').send(robotsText(origin(req))));
    app.get(['/index.html', '/burnrate-offline.html'], (_req, res, next) => {
      res.set('X-Robots-Tag', noIndex);
      next();
    });
    app.use(express.static(web, { index: false }));
    app.get('*', wrap((req, res) => respondToWebsite(req, res, web, origin(req))));
  }
  return app;
}
