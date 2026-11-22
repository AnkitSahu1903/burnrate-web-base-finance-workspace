import mongoose from 'mongoose';

const { Schema, model } = mongoose;
const reference = { type: Schema.Types.ObjectId, required: true };
const expiresAt = { type: Date, expires: 0 };
const dateField = { type: Date, required: true };

const company = new Schema({
  name: { type: String, required: true },
  currency: { type: String, default: 'USD' },
  cashCents: { type: Number, default: 0 },
  cashAsOf: { type: Date, default: Date.now },
  threshold: { type: Number, default: 6 },
  demo: { type: Boolean, default: false },
  expiresAt,
}, { timestamps: true });

const user = new Schema({
  company: reference,
  name: String,
  email: { type: String, required: true, unique: true },
  role: { type: String, enum: ['admin', 'finance', 'viewer'], required: true },
  password: String,
  verified: { type: Boolean, default: false },
  tokenHash: String,
  tokenExpires: Date,
  expiresAt,
}, { timestamps: true });

const session = new Schema({
  user: reference,
  digest: { type: String, unique: true },
  expiresAt,
});

const entry = new Schema({
  company: reference,
  description: { type: String, required: true },
  category: { type: String, required: true },
  type: { type: String, enum: ['expense', 'income'], required: true },
  date: dateField,
  cents: { type: Number, required: true },
  notes: { type: String, default: '' },
  importKey: String,
  expiresAt,
}, { timestamps: true });
entry.index({ company: 1, date: -1, createdAt: -1, _id: -1 });
entry.index({ company: 1, importKey: 1 }, { unique: true, partialFilterExpression: { importKey: { $type: 'string' } } });

export const Company = model('Company', company);
export const User = model('User', user);
export const Session = model('Session', session);
export const Entry = model('Entry', entry);
