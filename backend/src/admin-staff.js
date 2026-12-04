import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { PlatformSetting, Staff, StaffAudit, StaffInvite, staffRoles } from './admin-models.js';
import { matchingTotpStep, previewEnabled, singleMaster, staffView } from './admin-auth.js';
import { digest, hashPassword, mailState, sendMail, token, tokenExpiry } from './auth.js';
import { withRegistrationTransaction } from './database.js';
import { seal, unseal } from './integration-credentials.js';
import { HttpError, choice, emailAddress, profilePhoto, string } from './validation.js';

const unavailable = () => new HttpError(404, 'This invitation is invalid, expired, or has already been used.');
const conflict = (message) => new HttpError(409, message);

export function base32(bytes) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...bytes].map((value) => value.toString(2).padStart(8, '0')).join('');
  return bits.match(/.{1,5}/g).map((chunk) => alphabet[parseInt(chunk.padEnd(5, '0'), 2)]).join('');
}

export async function editStaffProfile(req, res) {
  const input = req.body ?? {};
  if (Object.keys(input).some((key) => !['name', 'photo'].includes(key))) throw new HttpError(400, 'Only a name and profile photo can be edited.');
  const name = string(input.name, 'Display name', 80);
  const changedPhoto = input.photo !== undefined;
  const photo = changedPhoto && input.photo !== null ? profilePhoto(input.photo) : null;
  const staff = await withRegistrationTransaction(async (session) => {
    const saved = await Staff.findOne({ _id: req.staff._id, enabled: true }).session(session);
    if (!saved) throw new HttpError(401, 'Your admin session has expired.');
    if (name === saved.name && !changedPhoto) return saved;
    const before = { name: saved.name, hasPhoto: Boolean(saved.photoUpdatedAt) };
    saved.name = name;
    if (changedPhoto) {
      saved.photo = photo ?? undefined;
      saved.photoUpdatedAt = photo ? new Date() : undefined;
    }
    await saved.save({ session });
    await StaffAudit.create([{ staff: saved._id, actor: name, action: 'staff.profile-updated', target: String(saved._id), before,
      after: { name, hasPhoto: changedPhoto ? Boolean(photo) : before.hasPhoto }, at: new Date() }], { session });
    return saved;
  }, { required: true });
  res.json(staffView(staff));
}

export async function staffPhoto(req, res) {
  const staff = await Staff.findOne({ _id: req.staff._id, enabled: true }).select('+photo');
  if (!staff?.photo) return res.sendStatus(404);
  return res.set('Cache-Control', 'private, no-store').type('jpeg').send(staff.photo);
}

export const inviteRoles = (staff) => staffRoles.filter((role) => {
  if (role === 'superadmin' && singleMaster()) return false;
  return staff.role === 'superadmin' || !['superadmin', 'administrator'].includes(role);
});
const inviteState = (item) => item.acceptedAt ? 'accepted' : item.revokedAt ? 'revoked' :
  item.delivery === 'failed' ? 'failed' : item.delivery === 'sending' ? 'sending' : item.expiresAt <= new Date() ? 'expired' : 'pending';

export async function listStaffInvites(req, res) {
  const [items, staff] = await Promise.all([
    StaffInvite.find().sort({ updatedAt: -1 }).limit(100).lean(),
    Staff.find().select('name email role enabled createdAt').sort({ name: 1 }).limit(120).lean(),
  ]);
  res.json({ invites: items.map((item) => ({ ...item, status: inviteState(item) })), staff, roles: inviteRoles(req.staff) });
}

export async function sendStaffInvite(req, res, origin, audit, { bootstrap = false, once = false } = {}) {
  const input = req.body ?? {};
  const email = emailAddress(input.email);
  const role = choice(input.role, bootstrap ? ['superadmin'] : inviteRoles(req.staff), 'role');
  const local = previewEnabled();
  if (!local && !mailState().mail) throw new HttpError(503, 'Invitation email is unavailable.');
  const value = token();
  const tokenHash = digest(value);
  const expiresAt = tokenExpiry();
  const secret = randomBytes(20).toString('hex');
  const enrollmentSecret = seal(secret, `staff-invite:${tokenHash}`);
  const target = await withRegistrationTransaction(async (session) => {
    if (bootstrap) {
      await PlatformSetting.findOneAndUpdate({ _id: 'staff-bootstrap' }, { $set: { updatedAt: new Date() } }, { upsert: true, session });
      const active = await Staff.exists({ role: 'superadmin', enabled: true, ...(singleMaster() && { masterSlot: 'primary' }) }).session(session);
      const other = await StaffInvite.exists({ email: { $ne: email }, role: 'superadmin', expiresAt: { $gt: new Date() },
        acceptedAt: null, revokedAt: null, delivery: { $in: ['sending', 'sent'] } }).session(session);
      if (active || other) {
        if (once) return null;
        throw conflict('An active or invited super admin already exists. Use the admin portal for additional invitations.');
      }
    }
    if (await Staff.exists({ email }).session(session)) throw conflict('This email already belongs to a admin account.');
    const previous = await StaffInvite.findOne({ email }).session(session);
    if (bootstrap && once && previous && previous.delivery !== 'failed') return null;
    if (previous && previous.delivery !== 'failed' && !previous.revokedAt && previous.expiresAt > new Date()) {
      if (!bootstrap && !inviteRoles(req.staff).includes(previous.role)) throw new HttpError(403, 'Your role cannot replace this invitation.');
      if (Date.now() - +previous.updatedAt < 30_000) throw conflict('Wait 30 seconds before resending this invitation.');
    }
    const saved = await StaffInvite.findOneAndUpdate({ email }, {
      $set: { role, tokenHash, enrollmentSecret, expiresAt, invitedBy: req.staff.name, delivery: local ? 'sent' : 'sending', ...(local && { sentAt: new Date() }) },
      $unset: { revokedAt: '', acceptedAt: '', ...(!local && { sentAt: '' }) },
    }, { upsert: true, new: true, session });
    await audit(req, 'staff.invitation-created', saved._id, previous ? { role: previous.role, status: inviteState(previous) } : null, { email, role }, session);
    return saved;
  }, { required: true });
  if (!target) return res.sendStatus(204);
  const link = new URL('/admin', origin(req));
  link.hash = `invite/${value}`;
  if (local) return res.status(201).json({ message: 'Sample invitation created. Open the local link to test enrollment.', previewLink: link.href });
  try {
    await sendMail(email, 'Your invitation to BurnRate Admin', `You were invited to BurnRate Admin. This one-time link expires in 24 hours. Set a password and connect your authenticator at ${link.href}`, {
      kind: 'staff-invitation', idempotencyKey: `burnrate/staff-invite/${tokenHash}`,
    });
  } catch {
    await StaffInvite.updateOne({ _id: target._id, tokenHash, delivery: 'sending' }, { $set: { delivery: 'failed' } });
    throw new HttpError(502, 'The invitation email could not be sent. Try again from Invitations.');
  }
  const applied = await StaffInvite.updateOne({ _id: target._id, tokenHash, delivery: 'sending', revokedAt: null },
    { $set: { delivery: 'sent', sentAt: new Date() } });
  if (!applied.modifiedCount) throw conflict('The invitation changed before delivery completed.');
  return res.status(201).json({ message: 'Invitation sent.' });
}

export async function bootstrapAdminInvitation(email, { once = false } = {}) {
  const source = process.env.APP_URL;
  if (!source || (process.env.NODE_ENV === 'production' && !source.startsWith('https://'))) {
    throw new Error('Configure APP_URL before inviting the first super admin.');
  }
  const origin = new URL(source).origin;
  const request = { body: { email, role: 'superadmin' }, staff: { name: 'Admin provisioning', role: 'superadmin' } };
  const response = {
    status: () => response,
    json: ({ message }) => message,
    sendStatus: () => null,
  };
  return sendStaffInvite(request, response, () => origin, async (_req, event, target, before, after, session) => {
    await StaffAudit.create([{ actor: 'Admin provisioning', action: event, target: String(target), before, after,
      reason: 'Initial admin invitation', at: new Date() }], { session });
  }, { bootstrap: true, once });
}

export async function revokeStaffInvite(req, res, audit) {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) throw unavailable();
  await withRegistrationTransaction(async (session) => {
    const item = await StaffInvite.findOne({ _id: req.params.id, acceptedAt: null, revokedAt: null }).select('+tokenHash +enrollmentSecret').session(session);
    if (!item) throw unavailable();
    if (!inviteRoles(req.staff).includes(item.role)) throw new HttpError(403, 'Your role cannot revoke this invitation.');
    item.revokedAt = new Date();
    item.tokenHash = undefined;
    item.enrollmentSecret = undefined;
    await item.save({ session });
    await audit(req, 'staff.invitation-revoked', item._id, { role: item.role }, { revoked: true }, session);
  }, { required: true });
  res.sendStatus(204);
}

async function findInvite(value, session = null) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw unavailable();
  const saved = await StaffInvite.findOne({ tokenHash: digest(value), delivery: 'sent', acceptedAt: null,
    revokedAt: null, expiresAt: { $gt: new Date() } }).select('+tokenHash +enrollmentSecret').session(session);
  if (!saved?.enrollmentSecret) throw unavailable();
  return saved;
}

const inviteSecret = (saved) => unseal(saved.enrollmentSecret, `staff-invite:${saved.tokenHash}`);

export async function inviteSetup(req, res) {
  const saved = await findInvite(req.body?.token);
  res.json({ email: saved.email, role: saved.role, secret: base32(Buffer.from(inviteSecret(saved), 'hex')) });
}

export async function acceptStaffInvite(req, res) {
  const { token: inviteToken, code, password } = req.body ?? {};
  const name = string(req.body?.name, 'Display name', 80);
  if (typeof password !== 'string' || password.length < 14 || password.length > 128) {
    throw new HttpError(400, 'Use a password between 14 and 128 characters.');
  }
  const invitation = await findInvite(inviteToken);
  const secret = inviteSecret(invitation);
  const step = matchingTotpStep(secret, code);
  if (step === undefined) throw new HttpError(400, 'The authenticator code is incorrect or expired.');
  const passwordHash = await hashPassword(password);
  await withRegistrationTransaction(async (session) => {
    const item = await findInvite(inviteToken, session);
    const isMaster = singleMaster() && item.role === 'superadmin';
    if (isMaster && await Staff.exists({ masterSlot: 'primary' }).session(session)) throw unavailable();
    if (await Staff.exists({ email: item.email }).session(session)) throw unavailable();
    const [staff] = await Staff.create([{
      name, email: item.email, role: item.role, password: passwordHash,
      ...(isMaster && { masterSlot: 'primary' }), enrolledFromInvite: item._id,
      totpSecret: seal(secret, `admin-totp:${item.email}`), lastTotpStep: step,
    }], { session });
    item.acceptedAt = new Date();
    item.tokenHash = undefined;
    item.enrollmentSecret = undefined;
    await item.save({ session });
    await StaffAudit.create([{ staff: staff._id, actor: name, action: 'staff.invitation-accepted', target: String(item._id),
      after: { role: staff.role }, at: new Date() }], { session });
  }, { required: true });
  res.status(201).json({ email: invitation.email });
}
