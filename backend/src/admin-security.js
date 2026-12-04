import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { Staff, StaffAudit, StaffSession } from './admin-models.js';
import { matchingTotpStep, verifyStaffCredentials } from './admin-auth.js';
import { base32 } from './admin-staff.js';
import { digest, hashPassword } from './auth.js';
import { withRegistrationTransaction } from './database.js';
import { seal, unseal } from './integration-credentials.js';
import { HttpError } from './validation.js';

const forbidden = (message) => new HttpError(403, message, 'STAFF_REAUTH_REQUIRED');

export async function reauthenticate(req, options) {
  try {
    return await verifyStaffCredentials(req.staff.email, req.body, options);
  } catch (error) {
    if (error.status === 401) throw forbidden(error.message);
    throw error;
  }
}

export async function securityOverview(req, res) {
  const [sessions, activity, staff] = await Promise.all([
    StaffSession.find({ staff: req.staff._id, expiresAt: { $gt: new Date() } }).select('device createdAt expiresAt').sort({ createdAt: -1 }).limit(30).lean(),
    StaffAudit.find({ $or: [{ staff: req.staff._id, action: /^staff\./ }, { action: 'staff.sign-in-denied' }] })
      .select('action at after requestId').sort({ at: -1 }).limit(35).lean(),
    Staff.findById(req.staff._id).select('+recoveryHashes').lean(),
  ]);
  res.json({ sessions, activity, current: req.staffSessionId, recoveryCodes: staff.recoveryHashes?.length ?? 0 });
}

export async function revokeSession(req, res, audit) {
  if (!mongoose.isObjectIdOrHexString(req.params.id) || String(req.staffSessionId) === req.params.id) {
    throw new HttpError(400, 'Use sign out to close your current session.');
  }
  await reauthenticate(req);
  await withRegistrationTransaction(async (session) => {
    const changed = await StaffSession.deleteOne({ _id: req.params.id, staff: req.staff._id }, { session });
    if (!changed.deletedCount) throw new HttpError(404, 'Session not found.');
    await audit(req, 'staff.session-revoked', req.params.id, null, null, session);
  }, { required: true });
  res.sendStatus(204);
}

export async function renewRecovery(req, res, audit) {
  const staff = await reauthenticate(req);
  const codes = Array.from({ length: 8 }, () => randomBytes(12).toString('base64url'));
  await withRegistrationTransaction(async (session) => {
    await Staff.updateOne({ _id: staff._id, enabled: true }, { $set: { recoveryHashes: codes.map(digest) } }, { session });
    await audit(req, 'staff.recovery-codes-renewed', staff._id, null, { count: codes.length }, session);
  }, { required: true });
  res.json({ codes });
}

export async function changeStaffPassword(req, res, audit) {
  const { replacement } = req.body ?? {};
  if (typeof replacement !== 'string' || replacement.length < 14 || replacement.length > 128) throw new HttpError(400, 'Choose a password of 14 to 128 characters.');
  const staff = await reauthenticate(req);
  const password = await hashPassword(replacement);
  await withRegistrationTransaction(async (session) => {
    const saved = await Staff.updateOne({ _id: staff._id, enabled: true, password: staff.password }, { $set: { password } }, { session });
    if (!saved.matchedCount) throw new HttpError(409, 'Your credentials changed. Try again.');
    await StaffSession.deleteMany({ staff: staff._id, _id: { $ne: req.staffSessionId } }, { session });
    await audit(req, 'staff.password-changed', staff._id, null, { otherSessionsRevoked: true }, session);
  }, { required: true });
  res.sendStatus(204);
}

export async function beginStaffMfa(req, res) {
  const staff = await reauthenticate(req, { allowRecovery: true });
  const secret = randomBytes(20);
  const context = `replace-staff-mfa:${req.staffSessionId}`;
  await StaffSession.updateOne({ _id: req.staffSessionId, staff: staff._id }, { $set: {
    mfaPending: seal(secret.toString('hex'), context), mfaPendingUntil: new Date(Date.now() + 10 * 60_000), mfaCurrent: staff.totpSecret,
  } });
  res.json({ secret: base32(secret) });
}

export async function finishStaffMfa(req, res, audit) {
  const staff = req.staff;
  const context = `replace-staff-mfa:${req.staffSessionId}`;
  await withRegistrationTransaction(async (session) => {
    const current = await StaffSession.findOne({ _id: req.staffSessionId, staff: staff._id, mfaPendingUntil: { $gt: new Date() } })
      .select('+mfaPending +mfaCurrent').session(session);
    if (!current?.mfaPending) throw new HttpError(409, 'Restart authenticator setup.');
    const secret = unseal(current.mfaPending, context);
    const step = matchingTotpStep(secret, req.body?.newCode);
    if (step === undefined) throw new HttpError(400, 'Enter a valid code from the new authenticator.');
    const saved = await Staff.updateOne({ _id: staff._id, enabled: true, totpSecret: current.mfaCurrent }, {
      $set: { totpSecret: seal(secret, `admin-totp:${staff.email}`), lastTotpStep: step, recoveryHashes: [] },
    }, { session });
    if (!saved.modifiedCount) throw new HttpError(409, 'Your authenticator changed. Restart setup.');
    await StaffSession.deleteMany({ staff: staff._id, _id: { $ne: req.staffSessionId } }, { session });
    await StaffSession.updateOne({ _id: req.staffSessionId }, { $unset: { mfaPending: '', mfaPendingUntil: '', mfaCurrent: '' } }, { session });
    await audit(req, 'staff.mfa-replaced', staff._id, null, { otherSessionsRevoked: true }, session);
  }, { required: true });
  res.sendStatus(204);
}
