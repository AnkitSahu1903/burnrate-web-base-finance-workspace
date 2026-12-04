import mongoose from 'mongoose';
import { Staff, StaffAudit, StaffInvite, StaffSession, PlatformSetting } from '../backend/src/admin-models.js';
import { bootstrapAdminInvitation } from '../backend/src/admin-staff.js';
import { connectDatabase, databaseUri, withRegistrationTransaction } from '../backend/src/database.js';
import { emailAddress } from '../backend/src/validation.js';

const [action, rawEmail] = process.argv.slice(2);
if (!['invite', 'adopt', 'disable'].includes(action) || !rawEmail) {
  console.error('Usage: node scripts/manage-admin-staff.js invite EMAIL | adopt EMAIL | disable EMAIL');
  process.exit(2);
}

try {
  const email = emailAddress(rawEmail);
  await connectDatabase(databaseUri());
  await Promise.all([Staff, StaffAudit, StaffInvite, StaffSession, PlatformSetting].map((model) => model.init()));
  if (action === 'invite') {
    console.log(await bootstrapAdminInvitation(email));
  } else if (action === 'adopt') {
    await withRegistrationTransaction(async (session) => {
      const current = await Staff.findOne({ masterSlot: 'primary' }).session(session);
      if (current?.email === email) return;
      if (current) throw new Error('The master account is already designated.');
      const existing = await Staff.findOne({ email, role: 'superadmin', enabled: true }).select('+totpSecret +password').session(session);
      if (!existing?.totpSecret || !existing.password) throw new Error('This email has no active, enrolled super administrator account.');
      existing.masterSlot = 'primary';
      await existing.save({ session });
      await StaffSession.deleteMany({ staff: { $ne: existing._id } }, { session });
      await StaffAudit.create([{ actor: 'Staff provisioning', action: 'staff.master-designated', target: String(existing._id),
        reason: 'Migrate to one active master account', at: new Date() }], { session });
    }, { required: true });
    console.log('Master account designated.');
  } else {
    await withRegistrationTransaction(async (session) => {
      const staff = await Staff.findOne({ email }).session(session);
      if (!staff) throw new Error('Staff account not found.');
      if (!staff.enabled) return;
      if (staff.role === 'superadmin') {
        await PlatformSetting.findOneAndUpdate({ _id: 'staff-bootstrap' }, { $set: { updatedAt: new Date() } }, { upsert: true, session });
        if (!await Staff.exists({ _id: { $ne: staff._id }, role: 'superadmin', enabled: true }).session(session)) {
          throw new Error('Keep at least one active super admin.');
        }
      }
      staff.enabled = false;
      await staff.save({ session });
      await StaffSession.deleteMany({ staff: staff._id }, { session });
      await StaffAudit.create([{ actor: 'Staff provisioning', action: 'staff.disabled', target: String(staff._id),
        before: { enabled: true }, after: { enabled: false }, at: new Date() }], { session });
    }, { required: true });
    console.log('Staff account disabled and sessions revoked.');
  }
} catch (error) {
  console.error(error.name === 'MongoServerSelectionError' ? 'Could not connect to MongoDB.' : error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
