import mongoose from 'mongoose';
import { Staff, StaffAudit, StaffSession } from './admin-models.js';
import { verifyStaffPassword } from './admin-auth.js';
import { hashPassword } from './auth.js';
import { withRegistrationTransaction } from './database.js';
import { HttpError } from './validation.js';

const forbidden = (message) => new HttpError(403, message, 'STAFF_REAUTH_REQUIRED');

export async function reauthenticate(req) {
  try {
    return await verifyStaffPassword(req.staff.email, req.body?.password);
  } catch (error) {
    if (error.status === 401) throw forbidden(error.message);
    throw error;
  }
}

export async function securityOverview(req, res) {
  const [sessions, activity] = await Promise.all([
    StaffSession.find({ staff: req.staff._id, expiresAt: { $gt: new Date() }, mfaPendingUntil: null })
      .select('device createdAt expiresAt').sort({ createdAt: -1 }).limit(30).lean(),
    StaffAudit.find({ $or: [{ staff: req.staff._id, action: /^staff\./ }, { action: 'staff.sign-in-denied' }] })
      .select('action at after requestId').sort({ at: -1 }).limit(35).lean(),
  ]);
  res.json({ sessions, activity, current: req.staffSessionId });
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
  });
  res.sendStatus(204);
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
  });
  res.sendStatus(204);
}
