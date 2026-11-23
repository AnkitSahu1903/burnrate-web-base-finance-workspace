import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Company, Session, User } from './models.js';
import { HttpError } from './validation.js';
import { workspaceTimeZone } from '../../shared/finance.js';

const derive = promisify(scrypt);
const sessionDuration = 7 * 86_400_000;
const production = () => process.env.NODE_ENV === 'production';
const cookieName = 'burnrate_session';
const cookieOptions = () => ({ httpOnly: true, secure: production(), sameSite: 'lax', path: '/' });

export const token = () => randomBytes(32).toString('hex');
export const digest = (value) => createHash('sha256').update(value).digest('hex');
export const tokenExpiry = () => new Date(Date.now() + 24 * 60 * 60 * 1000);

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = await derive(password, salt, 64);
  return `${salt}:${hash.toString('hex')}`;
}

const dummyHash = `${'0'.repeat(32)}:${'0'.repeat(128)}`;
export async function matchPassword(password, stored) {
  const [salt, saved] = (stored || dummyHash).split(':');
  const check = await derive(password, salt, 64);
  return timingSafeEqual(check, Buffer.from(saved, 'hex')) && Boolean(stored);
}

function requestToken(req) {
  const value = req.headers.cookie?.match(/(?:^|;\s*)burnrate_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  return value ? digest(value) : undefined;
}

export function identity(company, user) {
  return {
    user: {
      id: user.id ?? String(user._id), name: user.name, email: user.email, role: user.role,
      photoUpdatedAt: user.photoUpdatedAt ?? null, googleLinked: Boolean(user.googleSubject),
    },
    company: {
      id: company.id ?? String(company._id), name: company.name, currency: company.currency,
      cashCents: company.cashCents, cashAsOf: company.cashAsOf, threshold: company.threshold, demo: company.demo,
      timeZone: workspaceTimeZone(company), ownerId: company.owner ? String(company.owner) : null, runwayEmail: company.runwayEmail ?? false,
    },
    demoEnabled: !production() && process.env.DEMO_MODE !== 'false',
  };
}

export async function beginSession(req, res, user, company) {
  const value = token();
  const maxAge = company.demo ? Math.min(sessionDuration, +company.expiresAt - Date.now()) : sessionDuration;
  await Session.create({ user: user._id, passwordVersion: user.passwordVersion ?? 0, digest: digest(value), expiresAt: new Date(Date.now() + maxAge) });
  const previous = requestToken(req);
  if (previous) await Session.deleteOne({ digest: previous });
  res.cookie(cookieName, value, { ...cookieOptions(), maxAge });
  return identity(await ensureOwner(company), user);
}

export async function endSession(req, res) {
  const previous = requestToken(req);
  if (previous) await Session.deleteOne({ digest: previous });
  res.clearCookie(cookieName, cookieOptions());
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

export async function authenticate(req, _res, next) {
  const value = requestToken(req);
  const session = value ? await Session.findOne({ digest: value, expiresAt: { $gt: new Date() } }).lean() : null;
  const user = session ? await User.findById(session.user).lean() : null;
  const company = user?.verified && (user.passwordVersion ?? 0) === (session?.passwordVersion ?? 0) ? await Company.findById(user.company).lean() : null;
  if (!company || (company.demo && +company.expiresAt <= Date.now())) throw new HttpError(401, 'Sign in to continue.');
  req.user = user;
  req.company = await ensureOwner(company);
  req.sessionId = session._id;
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

export async function sendMail(email, subject, text, idempotencyKey) {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', signal: AbortSignal.timeout(8_000),
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: JSON.stringify({ from: process.env.MAIL_FROM, to: [email], subject, text }),
  });
  if (!response.ok) throw new Error(`Email provider returned HTTP ${response.status}`);
}

export async function deliverLink({ email, action, value, appOrigin }) {
  const origin = process.env.APP_URL || appOrigin;
  const link = new URL('/', origin);
  link.hash = `${action}=${value}`;
  const invitation = action === 'invite';
  const reset = action === 'reset';
  if (!mailState().mail) {
    if (!production() || invitation) return { link: link.href, delivered: false };
    throw new HttpError(503, 'Email verification is unavailable. Contact your workspace administrator.');
  }
  try {
    const actionText = reset ? 'Reset your BurnRate password' : invitation ? 'Accept your BurnRate invitation' : 'Verify your BurnRate email';
    await sendMail(email, actionText, `${actionText} using the link below. This link expires in ${reset ? '30 minutes' : '24 hours'}.\n\n${link.href}`);
    return { delivered: true };
  } catch {
    // The caller can retry a failed verification delivery.
  }
  if (invitation) return { link: link.href, delivered: false };
  throw new HttpError(502, 'Email delivery failed. Request a new verification link.');
}
