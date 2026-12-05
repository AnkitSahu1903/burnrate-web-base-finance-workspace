import mongoose from 'mongoose';
import { Staff, StaffAudit, StaffSession } from './admin-models.js';
import { digest, mailState, matchPassword, sendMail, token } from './auth.js';
import { HttpError, emailAddress } from './validation.js';

const cookieName = 'burnrate_staff';
const maxAge = 8 * 60 * 60_000;
const cookie = () => ({ path: '/api/admin', httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production' });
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

const sessionDigest = (req) => {
  const value = req.headers.cookie?.match(/(?:^|;\s*)burnrate_staff=([a-f0-9]{64})(?:;|$)/)?.[1];
  return value ? digest(value) : null;
};

export async function requireStaff(req, _res, next) {
  const saved = sessionDigest(req);
  const session = saved && await StaffSession.findOne({ digest: saved, expiresAt: { $gt: new Date() } }).lean();
  const staff = session && await Staff.findOne({ _id: session.staff, ...activeStaff() }).lean();
  if (!staff) throw new HttpError(401, 'Sign in with your BurnRate Admin account.');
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
  const response = await startStaffSession(req, res, staff);
  if (process.env.ADMIN_LOGIN_NOTIFICATIONS === 'true' && mailState().mail) {
    void sendMail(staff.email, 'BurnRate Admin sign-in', `An admin sign-in succeeded from ${staffDevice(req)}. Review active sessions in BurnRate Admin.`,
      { kind: 'staff-security' }).catch(() => console.error('Cannot send staff sign-in notification.'));
  }
  return response;
}

function staffDevice(req) {
  const agent = req.get('user-agent') ?? '';
  const device = /Mobile|Android|iPhone/i.test(agent) ? 'Mobile' : 'Desktop';
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' :
    /Safari\//.test(agent) ? 'Safari' : 'Browser';
  return `${device} · ${browser}`;
}
export async function startStaffSession(req, res, staff) {
  const currentCredentials = staff.password ? { password: staff.password } : {};
  if (!await Staff.exists({ _id: staff._id, ...activeStaff(), ...currentCredentials })) {
    throw new HttpError(403, 'This account does not have portal access.');
  }
  const value = token();
  const previous = sessionDigest(req);
  if (previous) await StaffSession.deleteOne({ digest: previous });
  await StaffAudit.create({ staff: staff._id, actor: staff.name, action: 'staff.sign-in', requestId: req.requestId, after: { device: staffDevice(req) }, at: new Date() });
  await StaffSession.create({ staff: staff._id, digest: digest(value), device: staffDevice(req), expiresAt: new Date(Date.now() + maxAge) });
  res.cookie(cookieName, value, { ...cookie(), maxAge });
  return res.json(staffView(staff));
}

export async function staffLogout(req, res) {
  const previous = sessionDigest(req);
  if (previous) await StaffSession.deleteOne({ digest: previous });
  res.clearCookie(cookieName, cookie()).sendStatus(204);
}
