import mongoose from 'mongoose';
import { Staff, StaffAudit, StaffSession } from './admin-models.js';
import { digest, mailState, matchPassword, sendMail, token } from './auth.js';
import { withRegistrationTransaction } from './database.js';
import { seal, unseal } from './integration-credentials.js';
import { supabaseAuthRequest, supabaseStaffMfaEnabled } from './supabase-auth.js';
import { HttpError, emailAddress } from './validation.js';

const cookieName = 'burnrate_staff';
const maxAge = 8 * 60 * 60_000;
const cookie = () => ({ path: '/api/admin', httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production' });
const mfaCookieName = 'burnrate_staff_mfa';
const mfaCookie = () => ({ ...cookie(), path: '/api/admin/mfa' });
const mfaDuration = 5 * 60_000;
const mfaContext = 'burnrate-staff-supabase-mfa';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const mfaError = () => new HttpError(401, 'Check your verification code or restart admin sign-in.');
const mfaUnavailable = () => new HttpError(503, 'Admin verification is temporarily unavailable.');
export const singleMaster = () => process.env.ADMIN_SINGLE_MASTER === 'true' ||
  (process.env.NODE_ENV === 'production' && process.env.ADMIN_SINGLE_MASTER !== 'false');
const masterAccount = { role: 'superadmin', masterSlot: 'primary' };
const enrolledStaff = { role: { $ne: 'superadmin' }, enrolledFromInvite: { $type: 'objectId' } };
const activeStaff = () => ({ enabled: true, ...(singleMaster() && { $or: [masterAccount, enrolledStaff] }) });
export const adminEnabled = () => process.env.ADMIN_PORTAL_ENABLED === 'true' ||
  (process.env.ADMIN_PORTAL_ENABLED === undefined && process.env.NODE_ENV === 'production' && process.env.RENDER === 'true');
export const previewEnabled = () => adminEnabled() && process.env.NODE_ENV === 'development' &&
  process.env.ADMIN_PREVIEW === 'true' && /^burnrate_admin_preview(?:_|$)/.test(mongoose.connection.name ?? '');
const permissions = {
  superadmin: ['directory', 'activity', 'billing', 'promotions', 'incidents', 'support', 'settings', 'audit', 'invitations', 'website', 'leads', 'website-analytics', 'security'],
  administrator: ['directory', 'activity', 'billing', 'promotions', 'incidents', 'support', 'settings', 'audit', 'invitations'],
  support: ['directory', 'activity', 'support'],
  billing: ['directory', 'billing', 'promotions'],
  engineering: ['activity', 'incidents'],
};

export function allowed(staff, capability) {
  if (singleMaster() && ['invitations', 'settings'].includes(capability) &&
      (staff?.role !== masterAccount.role || staff.masterSlot !== masterAccount.masterSlot)) return false;
  return permissions[staff?.role]?.includes(capability) ?? false;
}

const sessionDigest = (req, name = cookieName) => {
  const value = req.headers.cookie?.match(new RegExp('(?:^|;\\s*)' + name + '=([a-f0-9]{64})(?:;|$)'))?.[1];
  return value ? digest(value) : null;
};

async function staffIdentity(staff) {
  const { rows } = await mongoose.connection.pool.query(`
    select auth_user_id, factor_id from burnrate.staff_auth_identities
    where staff_id = $1 and verified_email = $2 and ready_at is not null
  `, [String(staff._id), staff.email]);
  return rows[0];
}

export async function requireStaff(req, _res, next) {
  const saved = sessionDigest(req);
  const session = saved && await StaffSession.findOne({ digest: saved, expiresAt: { $gt: new Date() } })
    .select('+supabaseAuthUser +supabaseFactor').lean();
  const staff = session && await Staff.findOne({ _id: session.staff, ...activeStaff() }).lean();
  if (!staff) throw new HttpError(401, 'Sign in with your BurnRate Admin account.');
  if (supabaseStaffMfaEnabled()) {
    const identity = session.supabaseAuthUser && session.supabaseFactor && await staffIdentity(staff);
    if (!identity || identity.auth_user_id !== session.supabaseAuthUser || identity.factor_id !== session.supabaseFactor) {
      throw mfaError();
    }
  }
  req.staff = staff;
  req.staffSessionId = session._id;
  next();
}

export function permitStaff(capability) {
  return (req, _res, next) => allowed(req.staff, capability) ? next() : next(new HttpError(403, 'Your role does not have access.'));
}

export function staffView(staff) {
  return { name: staff.name, email: staff.email, role: staff.role, photoUpdatedAt: staff.photoUpdatedAt ?? null, permissions: (permissions[staff.role] ?? []).filter((capability) => allowed(staff, capability)), singleMaster: singleMaster() };
}

export async function verifyStaffPassword(email, password) {
  if (typeof password !== 'string' || !password.length || password.length > 128) {
    throw new HttpError(400, 'Enter your admin password.');
  }
  const staff = await Staff.findOne({ email, ...activeStaff() }).select('+password').lean();
  if (!(await matchPassword(password, staff?.password))) throw new HttpError(401, 'Check your admin email address and password.');
  return staff;
}

export async function staffLogin(req, res) {
  let staff;
  try {
    staff = await verifyStaffPassword(emailAddress(req.body?.email), req.body?.password);
  } catch (error) {
    if ([400, 401].includes(error.status)) await StaffAudit.create({ action: 'staff.sign-in-denied', actor: 'Admin sign-in',
      requestId: req.requestId, after: { device: staffDevice(req) }, at: new Date() });
    throw error;
  }
  if (supabaseStaffMfaEnabled()) return beginStaffMfa(res, staff);
  return completeStaffLogin(req, res, staff);
}

async function completeStaffLogin(req, res, staff, verifiedMfa) {
  const response = await startStaffSession(req, res, staff, verifiedMfa);
  if (process.env.ADMIN_LOGIN_NOTIFICATIONS === 'true' && mailState().mail) {
    void sendMail(staff.email, 'BurnRate Admin sign-in', `An admin sign-in succeeded from ${staffDevice(req)}. Review active sessions in BurnRate Admin.`,
      { kind: 'staff-security' }).catch(() => console.error('Cannot send staff sign-in notification.'));
  }
  return response;
}

async function providerRequest(path, body, accessToken, method) {
  const response = await supabaseAuthRequest(path, body, accessToken, method).catch(() => { throw mfaUnavailable(); });
  if (response.status >= 500) throw mfaUnavailable();
  if (response.status === 429) throw new HttpError(429, 'Wait before requesting another admin verification code.');
  if (!response.ok) throw mfaError();
  return response.status === 204 ? null : response.json().catch(() => { throw mfaUnavailable(); });
}

async function beginStaffMfa(res, staff) {
  const identity = await staffIdentity(staff);
  if (!identity) throw new HttpError(403, 'This admin account needs Supabase verification setup.');
  const pending = { authUserId: identity.auth_user_id, passwordStamp: digest(staff.password) };
  const encrypted = seal(JSON.stringify(pending), mfaContext);
  await providerRequest('otp', { email: staff.email, create_user: false });
  const value = token();
  const expiresAt = new Date(Date.now() + mfaDuration);
  await StaffSession.create({
    staff: staff._id, digest: digest(value), expiresAt, mfaPendingUntil: expiresAt, mfaPending: encrypted,
  });
  res.cookie(mfaCookieName, value, { ...mfaCookie(), maxAge: mfaDuration });
  return res.status(202).json({ verification: 'email' });
}

async function staffMfa(req) {
  if (!supabaseStaffMfaEnabled()) throw new HttpError(404, 'Admin verification is unavailable.');
  const saved = sessionDigest(req, mfaCookieName);
  const session = saved && await StaffSession.findOne({ digest: saved, mfaPendingUntil: { $gt: new Date() } })
    .select('+mfaPending').lean();
  if (!session?.mfaPending) throw mfaError();
  const state = JSON.parse(unseal(session.mfaPending, mfaContext));
  const staff = await Staff.findOne({ _id: session.staff, ...activeStaff() }).select('+password').lean();
  if (!staff?.password || digest(staff.password) !== state.passwordStamp) throw mfaError();
  const identity = await staffIdentity(staff);
  if (identity?.auth_user_id !== state.authUserId) throw mfaError();
  return { session, state, staff, identity };
}

export async function verifyStaffEmail(req, res) {
  const code = req.body?.code;
  if (typeof code !== 'string' || !/^\d{6,10}$/.test(code)) throw mfaError();
  const { session, state, staff, identity } = await staffMfa(req);
  if (state.challengeId) throw mfaError();
  const verified = await providerRequest('verify', { email: staff.email, token: code, type: 'email' });
  const accessToken = verified?.access_token;
  if (typeof accessToken !== 'string' || !accessToken) throw mfaError();
  try {
    if (verified.user?.id !== state.authUserId || verified.user.email?.toLowerCase() !== staff.email ||
        !verified.user.email_confirmed_at) throw mfaError();
    const user = await providerRequest('user', undefined, accessToken, 'GET');
    if (user?.id !== state.authUserId) throw mfaError();
    let factor = (user?.factors ?? []).find((item) => item.factor_type === 'totp' && item.status === 'verified' &&
      (!identity.factor_id || item.id === identity.factor_id));
    if (identity.factor_id && !factor) throw new HttpError(403, 'Contact the account owner to restore your admin authenticator.');
    let setupKey;
    if (!factor) {
      factor = await providerRequest('factors', { factor_type: 'totp', issuer: 'BurnRate Admin' }, accessToken);
      setupKey = factor?.totp?.secret;
      if (!/^[A-Z2-7]{16,128}$/.test(setupKey ?? '')) throw mfaUnavailable();
    }
    if (!uuid.test(factor?.id ?? '')) throw mfaUnavailable();
    const challenge = await providerRequest(`factors/${factor.id}/challenge`, {}, accessToken);
    if (!uuid.test(challenge?.id ?? '')) throw mfaUnavailable();
    const pending = seal(JSON.stringify({ ...state, accessToken, factorId: factor.id, challengeId: challenge.id }), mfaContext);
    const result = await StaffSession.updateOne({ _id: session._id, mfaPending: session.mfaPending,
      mfaPendingUntil: { $gt: new Date() } }, { $set: { mfaPending: pending } });
    if (result.modifiedCount !== 1) throw mfaError();
    return res.json({ verification: 'authenticator', ...(setupKey && { setupKey }) });
  } catch (error) {
    await supabaseAuthRequest('logout?scope=local', undefined, accessToken).catch(() => {});
    throw error;
  }
}

export async function verifyStaffAuthenticator(req, res) {
  const code = req.body?.code;
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw mfaError();
  const { session, state, staff } = await staffMfa(req);
  if (!state.challengeId) throw mfaError();
  const verified = await providerRequest(`factors/${state.factorId}/verify`, { challenge_id: state.challengeId, code }, state.accessToken);
  // This access token comes directly from the trusted Auth server over TLS.
  const promotedToken = verified?.access_token;
  let claims;
  try { claims = JSON.parse(Buffer.from(promotedToken.split('.')[1], 'base64url').toString('utf8')); }
  catch { throw mfaUnavailable(); }
  if (claims.aal !== 'aal2' || claims.sub !== state.authUserId) throw mfaError();
  await providerRequest('logout?scope=local', undefined, promotedToken);
  return completeStaffLogin(req, res, staff, { pending: session, authUserId: state.authUserId, factorId: state.factorId });
}

async function consumeStaffMfa(staff, { pending, authUserId, factorId }, session) {
  const removed = await StaffSession.deleteOne({ _id: pending._id, mfaPending: pending.mfaPending,
    mfaPendingUntil: { $gt: new Date() } }).session(session);
  if (removed.deletedCount !== 1) throw mfaError();
  const bound = await session.sql.query(`
    update burnrate.staff_auth_identities set factor_id = $1
    where staff_id = $2 and auth_user_id = $3 and verified_email = $4 and ready_at is not null
      and (factor_id is null or factor_id = $1)
  `, [factorId, String(staff._id), authUserId, staff.email]);
  if (bound.rowCount !== 1) throw mfaError();
  return { supabaseAuthUser: authUserId, supabaseFactor: factorId };
}

function staffDevice(req) {
  const agent = req.get('user-agent') ?? '';
  const device = /Mobile|Android|iPhone/i.test(agent) ? 'Mobile' : 'Desktop';
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' :
    /Safari\//.test(agent) ? 'Safari' : 'Browser';
  return `${device} · ${browser}`;
}
export async function startStaffSession(req, res, staff, verifiedMfa) {
  if (supabaseStaffMfaEnabled() && !verifiedMfa) throw mfaError();
  const currentCredentials = staff.password ? { password: staff.password } : {};
  const value = token();
  const previous = sessionDigest(req);
  const device = staffDevice(req);
  await withRegistrationTransaction(async (session) => {
    if (!await Staff.exists({ _id: staff._id, ...activeStaff(), ...currentCredentials }).session(session)) {
      throw new HttpError(403, 'This account does not have portal access.');
    }
    const proof = verifiedMfa && await consumeStaffMfa(staff, verifiedMfa, session);
    if (previous) await StaffSession.deleteOne({ digest: previous }).session(session);
    await StaffAudit.create([{ staff: staff._id, actor: staff.name, action: 'staff.sign-in',
      requestId: req.requestId, after: { device }, at: new Date() }], { session });
    await StaffSession.create([{ staff: staff._id, digest: digest(value), device,
      expiresAt: new Date(Date.now() + maxAge), ...proof }], { session });
  });
  if (verifiedMfa) res.clearCookie(mfaCookieName, mfaCookie());
  res.cookie(cookieName, value, { ...cookie(), maxAge });
  return res.json(staffView(staff));
}

export async function staffLogout(req, res) {
  const previous = sessionDigest(req);
  if (previous) await StaffSession.deleteOne({ digest: previous });
  res.clearCookie(cookieName, cookie()).sendStatus(204);
}
