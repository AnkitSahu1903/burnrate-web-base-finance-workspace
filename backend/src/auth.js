import { withRegistrationTransaction } from './database.js';
import { configuredPublicOrigin } from './app-origin.js';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Company, EmailDelivery, Session, User } from './models.js';
import { HttpError } from './validation.js';
import { fiscalStartMonth, workspaceTimeZone } from '../../shared/finance.js';
import { workspaceAccess } from './billing-access.js';

const derive = promisify(scrypt);
const passwordPrefix = 'scrypt-v1:';
const scryptOptions = { N: 2 ** 15, r: 8, p: 3, maxmem: 48 * 1024 * 1024 };
const hashPattern = /^([0-9a-f]{32}):([0-9a-f]{128})$/;
const sessionDuration = 7 * 86_400_000;
const production = () => process.env.NODE_ENV === 'production';
const cookieName = 'burnrate_session';
const cookieOptions = () => ({ httpOnly: true, secure: production(), sameSite: 'lax', path: '/' });

export const token = () => randomBytes(32).toString('hex');
export const digest = (value) => createHash('sha256').update(value).digest('hex');
export const tokenExpiry = () => new Date(Date.now() + 24 * 60 * 60 * 1000);

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = await derive(password, salt, 64, scryptOptions);
  return `${passwordPrefix}${salt}:${hash.toString('hex')}`;
}

export const needsPasswordUpgrade = (stored) => typeof stored === 'string' && hashPattern.test(stored);

export async function matchPassword(password, stored) {
  const current = typeof stored === 'string' && stored.startsWith(passwordPrefix);
  const match = typeof stored === 'string' && hashPattern.exec(current ? stored.slice(passwordPrefix.length) : stored);
  const check = await derive(password, match?.[1] ?? '0'.repeat(32), 64, match && !current ? {} : scryptOptions);
  return Boolean(match && timingSafeEqual(check, Buffer.from(match[2], 'hex')));
}

function requestToken(req) {
  if (req.burnrateNative) {
    const value = /^Bearer (brn_[a-f0-9]{64})$/.exec(req.get('authorization') || '')?.[1];
    return value ? digest(value) : undefined;
  }
  const value = req.headers.cookie?.match(/(?:^|;\s*)burnrate_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  return value ? digest(value) : undefined;
}

export function identity(company, user, canReadCash = true) {
  return {
    user: {
      id: user.id ?? String(user._id), name: user.name, email: user.email, phone: user.phone, role: user.role,
      pendingEmail: +user.pendingEmail?.expiresAt > Date.now() ? user.pendingEmail.address : undefined,
      ...(company && !company.demo && user.company && String(company._id) === String(user.company) &&
        user.workspaceTourPending && { workspaceTourPending: true }),
      photoUpdatedAt: user.photoUpdatedAt ?? null, googleLinked: Boolean(user.googleSubject),
    },
    company: company ? {
      id: company.id ?? String(company._id), name: company.name, currency: company.currency,
      ...(canReadCash && { cashCents: company.cashCents, cashAsOf: company.cashAsOf }), threshold: company.threshold, demo: company.demo,
      timeZone: workspaceTimeZone(company), ownerId: company.owner ? String(company.owner) : null, runwayEmail: company.runwayEmail ?? false,
      financialYearStart: fiscalStartMonth, transactionCategories: company.transactionCategories ?? {},
      ...(company.billingManaged && { billingManaged: true }),
      ...(company.billingSlot && { billingSlot: company.billingSlot }),
    } : null,
    demoEnabled: !production() && process.env.DEMO_MODE !== 'false',
  };
}

export async function accountIdentity(company, user) {
  return identity(company, user, !company || (await workspaceAccess(company)).allowed);
}

export async function beginSession(req, res, user, company, beforeSession) {
  if (user.adminSuspendedAt) throw new HttpError(403, 'This account is suspended. Contact BurnRate support.', 'ACCOUNT_SUSPENDED');
  req.telemetryUser = user._id;
  req.telemetryCompany = company?._id;
  req.telemetryDemo = company?.demo;
  const workspace = company ? await ensureOwner(company) : null;
  const value = req.burnrateNative ? `brn_${token()}` : token();
  const maxAge = company?.demo ? Math.min(sessionDuration, +company.expiresAt - Date.now()) : sessionDuration;
  const previous = requestToken(req);
  const saveSession = async (session) => {
    if (beforeSession) await beforeSession(session);
    await new Session({ user: user._id, passwordVersion: user.passwordVersion ?? 0, digest: digest(value),
      expiresAt: new Date(Date.now() + maxAge) }).save({ session });
    if (previous) await Session.deleteOne({ digest: previous }, { session });
  };
  if (beforeSession) await withRegistrationTransaction(saveSession);
  else await saveSession();
  if (req.burnrateNative) res.set('X-BurnRate-Session', value);
  else res.cookie(cookieName, value, { ...cookieOptions(), maxAge });
  return accountIdentity(workspace, user);
}

export async function endSession(req, res) {
  const previous = requestToken(req);
  if (previous) await Session.deleteOne({ digest: previous });
  if (!req.burnrateNative) res.clearCookie(cookieName, cookieOptions());
}

async function ensureOwner(company) {
  if (!company.owner) {
    const firstAdmin = await User.findOne({ company: company._id, role: 'admin', verified: true }).sort({ createdAt: 1, _id: 1 }).select('_id').lean();
    if (firstAdmin) {
      return await Company.findOneAndUpdate({ _id: company._id, owner: null }, { $set: { owner: firstAdmin._id } }, { new: true }).lean()
        ?? await Company.findById(company._id).lean() ?? company;
    }
  }
  return company;
}

export async function authenticateAccount(req, _res, next) {
  const value = requestToken(req);
  const session = value ? await Session.findOne({ digest: value, expiresAt: { $gt: new Date() } }).lean() : null;
  const user = session ? await User.findById(session.user).lean() : null;
  if (!user?.verified || (user.passwordVersion ?? 0) !== (session?.passwordVersion ?? 0)) throw new HttpError(401, 'Sign in to continue.');
  if (user.adminSuspendedAt) throw new HttpError(403, 'This account is suspended. Contact BurnRate support.', 'ACCOUNT_SUSPENDED');
  const home = user.company ? await Company.findById(user.company).lean() : null;
  if ((!home && (user.company || !user.trialAccount)) || (home?.demo && +home.expiresAt <= Date.now())) throw new HttpError(401, 'Sign in to continue.');
  const root = home?.billingRoot ? await Company.findById(home.billingRoot).lean() : home;
  if (home && !root) throw new HttpError(401, 'Your workspace is unavailable.');
  const billingCompany = root ? await ensureOwner(root) : null;
  const requested = req.get('x-burnrate-workspace');
  let company = home?.billingRoot ? { ...home, owner: billingCompany.owner } : billingCompany;
  if (requested && requested !== String(home?._id)) {
    if (!/^[a-f\d]{24}$/i.test(requested) || !billingCompany?.owner?.equals(user._id)) {
      throw new HttpError(403, 'This workspace is unavailable to your account.', 'WORKSPACE_UNAVAILABLE');
    }
    const selected = requested === String(billingCompany._id) ? billingCompany :
      await Company.findOne({ _id: requested, billingRoot: billingCompany._id }).lean();
    if (!selected) throw new HttpError(403, 'This workspace is unavailable to your account.', 'WORKSPACE_UNAVAILABLE');
    company = { ...selected, owner: billingCompany.owner };
  }
  req.user = user;
  req.company = company;
  req.telemetryUser = user._id;
  req.telemetryCompany = company?._id;
  req.telemetryDemo = company?.demo;
  req.billingCompany = billingCompany;
  req.sessionId = session._id;
  next();
}

export async function authenticate(req, res, next) {
  await authenticateAccount(req, res, () => {});
  if (!req.company) throw new HttpError(403, 'Finish setting up your workspace to continue.', 'ONBOARDING_REQUIRED');
  next();
}

export const permit = (...roles) => (req, _res, next) => {
  if (!roles.includes(req.user.role)) return next(new HttpError(403, 'Your role cannot make this change.'));
  next();
};

export function mailState() {
  const mail = Boolean(process.env.RESEND_API_KEY && process.env.MAIL_FROM);
  return { mail, registrationEnabled: mail || !production(), demoEnabled: !production() && process.env.DEMO_MODE !== 'false' };
}

export async function sendMail(email, subject, text, { kind, company, idempotencyKey }) {
  const delivery = await EmailDelivery.create({ recipient: email, kind, company, status: 'pending' });
  let response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(8_000),
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json',
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: JSON.stringify({ from: process.env.MAIL_FROM, to: [email], subject, text }),
    });
  } finally {
    const data = response?.ok ? await response.json().catch(() => null) : null;
    await EmailDelivery.updateOne({ _id: delivery._id }, { $set: {
      status: response?.ok ? 'accepted' : response && response.status < 500 ? 'rejected' : 'unknown',
      providerStatus: response?.status,
      providerId: typeof data?.id === 'string' ? data.id : undefined,
    } }).catch(() => console.error('Could not update email delivery status.'));
  }
  if (!response.ok) throw new Error(`Email provider returned HTTP ${response.status}`);
}

export async function deliverLink({ email, action, value, appOrigin, company, emailStage }) {
  const origin = configuredPublicOrigin() || appOrigin;
  const link = new URL('/', origin);
  link.hash = `${action}=${value}`;
  const invitation = action === 'invite';
  const reset = action === 'reset';
  if (!mailState().mail) {
    if (!production() || invitation) return { link: link.href, delivered: false };
    throw new HttpError(503, 'Email verification is unavailable. Contact your workspace administrator.');
  }
  try {
    const actionText = emailStage === 'current' ? 'Confirm your BurnRate email change' : emailStage === 'new' ? 'Verify your new BurnRate email' :
      reset ? 'Reset your BurnRate password' : invitation ? 'Accept your BurnRate invitation' : 'Verify your BurnRate email';
    const kind = emailStage ? 'email-change' : reset ? 'password-reset' : invitation ? 'invitation' : 'verification';
    await sendMail(email, actionText, `${actionText} using the link below. This link expires in ${reset ? '30 minutes' : '24 hours'}.\n\n${link.href}`, { kind, company });
    return { delivered: true };
  } catch {
    // The caller can retry a failed verification delivery.
  }
  if (invitation) return { link: link.href, delivered: false };
  throw new HttpError(502, 'Email delivery failed. Request a new verification link.');
}
