import mongoose from 'mongoose';

const { Schema, model } = mongoose;
const id = Schema.Types.ObjectId;
const expiresAt = { type: Date, expires: 0 };
export const staffRoles = ['superadmin', 'administrator', 'support', 'billing', 'engineering'];
const staff = new Schema({
  name: { type: String, required: true }, email: { type: String, required: true, unique: true },
  role: { type: String, enum: staffRoles, required: true }, enabled: { type: Boolean, default: true },
  password: { type: String, select: false },
  // Keep legacy security fields mapped so updates preserve existing records.
  totpSecret: { type: String, select: false },
  lastTotpStep: Number,
  masterSlot: { type: String, unique: true, sparse: true },
  enrolledFromInvite: id,
  recoveryHashes: { type: [String], select: false, default: undefined },
  photo: { type: Buffer, select: false },
  photoUpdatedAt: Date,
}, { timestamps: true });
const session = new Schema({ staff: { type: id, required: true, index: true }, digest: { type: String, unique: true }, expiresAt,
  device: String, supabaseAuthUser: { type: String, select: false }, supabaseFactor: { type: String, select: false },
  mfaPending: { type: String, select: false }, mfaCurrent: { type: String, select: false }, mfaPendingUntil: Date,
}, { timestamps: true });
const campaign = new Schema({
  code: { type: String, required: true }, mode: { type: String, required: true },
  status: { type: String, enum: ['draft', 'active', 'paused', 'archived'], required: true },
  percent: Number, amountPaise: Number, startsAt: Date, endsAt: Date, name: String, description: String,
  eligibility: String, organization: id, maximumPaise: Number,
  plans: [String], cycles: [String], minimumPaise: Number, totalLimit: Number, organizationLimit: Number,
  revision: { type: Number, default: 0 },
}, { timestamps: true });
campaign.index({ mode: 1, code: 1 }, { unique: true });

const audit = new Schema({
  staff: id, actor: String, action: { type: String, required: true }, target: String,
  reason: String, requestId: String, before: Schema.Types.Mixed, after: Schema.Types.Mixed,
  at: { type: Date, required: true, index: true },
});
const activity = new Schema({
  type: { type: String, required: true }, user: id, company: id, outcome: String,
  at: { type: Date, required: true }, expiresAt, key: String,
});
activity.index({ at: -1 });
activity.index({ user: 1, at: -1 });
activity.index({ company: 1, at: -1 });
activity.index({ key: 1 }, { unique: true, sparse: true });

const incident = new Schema({
  area: String, code: String, title: String, severity: String,
  status: { type: String, enum: ['open', 'acknowledged', 'resolved'], default: 'open' },
  firstAt: Date, lastAt: { type: Date, index: true }, count: Number, lastRequest: String, lastVersion: String,
});
incident.index({ area: 1, code: 1 }, { unique: true });
const occurrence = new Schema({
  incident: { type: id, index: true }, company: id, reference: id, requestId: String, appVersion: String,
  at: Date, expiresAt,
});
const setting = new Schema({
  _id: String, enabled: Boolean, pending: { staff: id, name: String, enabled: Boolean, reason: String, at: Date },
}, { timestamps: true });
const note = new Schema({ company: { type: id, index: true }, staff: id, author: String, text: String, at: Date });
const heartbeat = new Schema({ _id: String, at: Date });

const invitation = new Schema({
  email: { type: String, required: true, unique: true },
  role: { type: String, enum: staffRoles, required: true },
  tokenHash: { type: String, select: false, unique: true, sparse: true },
  enrollmentSecret: { type: String, select: false },
  expiresAt: Date, acceptedAt: Date, revokedAt: Date, sentAt: Date,
  delivery: { type: String, enum: ['sending', 'sent', 'failed'], required: true },
  invitedBy: String,
}, { timestamps: true });
const website = new Schema({
  _id: String, version: Number, revision: Number, live: Schema.Types.Mixed,
  draft: Schema.Types.Mixed, scheduled: Schema.Types.Mixed, savedBy: String, savedAt: Date, publishedAt: Date,
});
const websiteVersion = new Schema({
  version: { type: Number, required: true, unique: true },
  snapshot: Schema.Types.Mixed, actor: String, reason: String, at: Date, restores: Number,
});
export const StaffInvite = model('StaffInvite', invitation);
export const Website = model('PlatformWebsite', website);
export const WebsiteVersion = model('PlatformWebsiteVersion', websiteVersion);

export const Staff = model('PlatformStaff', staff);
export const StaffSession = model('PlatformSession', session);
export const PromoCampaign = model('PromoCampaign', campaign);
export const StaffAudit = model('StaffAudit', audit);
export const ProductActivity = model('ProductActivity', activity);
export const Incident = model('PlatformIncident', incident);
export const Occurrence = model('IncidentOccurrence', occurrence);
export const PlatformSetting = model('PlatformSetting', setting);
export const SupportNote = model('SupportNote', note);
export const ServiceHeartbeat = model('ServiceHeartbeat', heartbeat);
export const adminModels = [Staff, StaffSession, StaffInvite, Website, WebsiteVersion, PromoCampaign, StaffAudit, ProductActivity, Incident, Occurrence, PlatformSetting, SupportNote, ServiceHeartbeat];
