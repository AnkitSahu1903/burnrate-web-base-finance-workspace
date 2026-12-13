import mongoose from 'mongoose';

const { Schema, model } = mongoose;
const reference = { type: Schema.Types.ObjectId, required: true };
const expiresAt = { type: Date, expires: 0 };
const dateField = { type: Date, required: true };
const accountEmail = { type: String, required: true, trim: true, lowercase: true };
const privateString = { type: String, select: false };

const foreignAmount = new Schema({ currency: String, cents: Number, rate: String }, { _id: false });

const bankAccount = new Schema({
  name: String,
  bankName: String,
  accountNumber: String,
  ifsc: String,
  currency: String,
  foreignClosing: foreignAmount,
  cashCents: Number,
  cashAsOf: Date,
  coverage: [{ _id: false, start: Date, end: Date }],
});

const company = new Schema({
  name: { type: String, required: true },
  currency: { type: String, default: 'USD' },
  cashCents: { type: Number, default: 0 },
  cashAsOf: { type: Date, default: null },
  preferBankAccounts: { type: Boolean, default: false },
  bankAccounts: { type: [bankAccount], default: undefined },
  bankImportLease: { token: String, until: Date },
  threshold: { type: Number, default: 6 },
  timeZone: String,
  owner: Schema.Types.ObjectId,
  billingManaged: { type: Boolean, default: false },
  billingRevision: Number,
  billingRoot: Schema.Types.ObjectId,
  billingSlot: Number,
  businessType: String,
  industry: String,
  country: String,
  financialYearStart: Number,
  transactionCategories: Schema.Types.Mixed,
  address: String,
  taxId: { type: String, select: false },
  teamLock: String,
  teamLockUntil: Date,
  cashMinimum: { type: Number, default: 0 },
  runwayEmail: { type: Boolean, default: false },
  runwayEmailState: { episode: String, leaseUntil: Date, sentAt: Date },
  adminRestrictedAt: Date,
  demo: { type: Boolean, default: false },
  expiresAt,
}, { timestamps: true });
company.index({ billingRoot: 1, billingSlot: 1 }, { unique: true, partialFilterExpression: { billingRoot: { $type: 'objectId' } } });

const user = new Schema({
  company: { type: Schema.Types.ObjectId, ref: 'Company', required() { return !this.trialAccount; } },
  trialAccount: Boolean,
  name: String,
  photo: { type: Buffer, select: false },
  photoUpdatedAt: Date,
  email: { ...accountEmail, unique: true },
  phone: String,
  googleSubject: { type: String, unique: true, sparse: true },
  googleWorkspace: {
    subject: String,
    email: String,
    scopes: [String],
    expired: Boolean,
    secret: { type: String, select: false },
  },
  role: { type: String, enum: ['admin', 'finance', 'viewer'], required: true },
  password: privateString,
  verified: { type: Boolean, default: false },
  workspaceTourPending: Boolean,
  tokenHash: privateString,
  tokenExpires: Date,
  resetHash: { ...privateString, index: { sparse: true } },
  resetExpires: Date,
  pendingEmail: {
    address: String, stage: { type: String, enum: ['current', 'new'] },
    tokenHash: { ...privateString, index: { sparse: true } }, expiresAt: Date,
  },
  passwordVersion: Number,
  adminSuspendedAt: Date,
  expiresAt,
}, { timestamps: true });

const session = new Schema({
  user: reference,
  digest: { type: String, unique: true },
  passwordVersion: Number,
  expiresAt,
});

const pendingSignup = new Schema({
  legalAgreement: Schema.Types.Mixed,
  email: accountEmail, name: String, phone: String, companyName: String, currency: String,
  trial: { plan: String, cycle: String },
  password: privateString, tokenHash: { ...privateString, unique: true }, expiresAt,
}, { timestamps: true });
pendingSignup.index({ email: 1, createdAt: -1 });

const googleFlow = new Schema({
  legalAgreement: Schema.Types.Mixed,
  digest: { type: String, unique: true },
  stateDigest: String,
  verifier: String,
  nonce: String,
  session: Schema.Types.ObjectId,
  integrationApp: String,
  integrationReturn: String,
  integrationWorkspace: Schema.Types.ObjectId,
  trial: { plan: String, cycle: String },
  subject: String,
  email: String,
  name: String,
  expiresAt,
});

const emailDelivery = new Schema({
  recipient: accountEmail,
  kind: { type: String, enum: ['verification', 'invitation', 'password-reset', 'email-change', 'runway-alert', 'billing', 'staff-invitation', 'contact-enquiry', 'staff-security', 'payment-reminder'], required: true },
  company: Schema.Types.ObjectId,
  status: { type: String, enum: ['pending', 'accepted', 'rejected', 'unknown'], required: true },
  providerStatus: Number,
  providerId: String,
}, { timestamps: true });
emailDelivery.index({ recipient: 1, createdAt: -1 });

const actor = new Schema({ id: Schema.Types.ObjectId, name: String }, { _id: false });
const event = new Schema({ action: String, at: Date, by: actor, changes: Schema.Types.Mixed }, { _id: false });

const entry = new Schema({
  company: reference,
  description: { type: String, required: true },
  category: { type: String, required: true },
  type: { type: String, enum: ['expense', 'income'], required: true },
  date: dateField,
  cents: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  notes: { type: String, default: '' },
  foreignAmount,
  excludeFromBurn: { type: Boolean, default: false },
  createdBy: actor,
  updatedBy: actor,
  activity: [event],
  revision: Number,
  deletedAt: Date,
  importKey: String,
  bankAccount: Schema.Types.ObjectId,
  bankEvidence: { reference: String, balance: Number },
  expiresAt,
}, { timestamps: true });
entry.index({ company: 1, date: -1, createdAt: -1, _id: -1 });
entry.index({ company: 1, bankAccount: 1, date: 1 });
entry.index({ company: 1, importKey: 1 }, { unique: true, partialFilterExpression: { importKey: { $type: 'string' } } });

const integration = new Schema({
  company: reference,
  kind: { type: String, enum: ['ai', 'mcp', 'mcp-access', 'google'], required: true },
  key: { type: String, required: true },
  name: String,
  secret: { type: String, select: false },
  google: { subject: String, email: String, scopes: [String], expired: Boolean },
  tokenHash: { type: String, select: false },
}, { timestamps: true });
integration.index({ company: 1, kind: 1, key: 1 }, { unique: true });
integration.index({ tokenHash: 1 }, { unique: true, partialFilterExpression: { tokenHash: { $type: 'string' } } });

export const Company = model('Company', company);
export const User = model('User', user);
export const Session = model('Session', session);
export const Entry = model('Entry', entry);
export const PendingSignup = model('PendingSignup', pendingSignup);
export const GoogleFlow = model('GoogleFlow', googleFlow);
export const Integration = model('Integration', integration);
export const EmailDelivery = model('EmailDelivery', emailDelivery);

const bankReview = new Schema({
  company: reference,
  account: reference,
  key: String,
  entry: { type: Schema.Types.Mixed, required: true },
  expiresAt,
}, { timestamps: true });
bankReview.index({ company: 1, key: 1 }, { unique: true });

const plannedPayment = new Schema({
  company: reference,
  description: String,
  type: { type: String, enum: ['income', 'expense'] },
  cents: Number,
  date: Date,
  repeat: { type: String, enum: ['once', 'weekly', 'monthly'] },
  sourceKey: String,
  reminderDays: Number,
  cleared: [{ _id: false, date: Date, transaction: Schema.Types.ObjectId }],
  expiresAt,
}, { timestamps: true });
plannedPayment.index({ company: 1, date: 1 });
plannedPayment.index({ company: 1, 'cleared.transaction': 1 }, {
  unique: true, partialFilterExpression: { 'cleared.transaction': { $type: 'objectId' } },
});

const scenarioChange = new Schema({
  action: { type: String, enum: ['add', 'move', 'omit'] },
  payment: Schema.Types.ObjectId,
  occurrence: Date,
  description: String,
  type: String,
  cents: Number,
  date: Date,
  repeat: String,
}, { _id: false });

const savedScenario = new Schema({
  company: reference,
  name: String,
  changes: [scenarioChange],
  expiresAt,
}, { timestamps: true });
savedScenario.index({ company: 1, createdAt: 1 });

const forecastSnapshot = new Schema({
  company: reference,
  week: Date,
  asOf: Date,
  cash: Number,
  income: Number,
  expense: Number,
  months: Number,
  status: String,
  anchorDate: String,
  source: String,
  provisional: Boolean,
  historyMonths: Number,
  lowest: Number,
  forecastMinimum: Number,
  firstBelow: Date,
  modelVersion: Number,
  expiresAt,
}, { timestamps: true });
forecastSnapshot.index({ company: 1, week: -1 }, { unique: true });

export const BankReview = model('BankReview', bankReview);
export const PlannedPayment = model('PlannedPayment', plannedPayment);
export const SavedScenario = model('SavedScenario', savedScenario);
export const ForecastSnapshot = model('ForecastSnapshot', forecastSnapshot);
