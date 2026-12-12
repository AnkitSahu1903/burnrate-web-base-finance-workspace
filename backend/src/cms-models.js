import mongoose from 'mongoose';

const { Schema, model } = mongoose;
const objectId = Schema.Types.ObjectId;
const asset = new Schema({
  filename: String, mime: String, bytes: Number, data: { type: Buffer, select: false }, staff: objectId,
}, { timestamps: true });
const lead = new Schema({
  name: String, email: String, company: String, phone: String, subject: String, message: String,
  category: String, source: String, status: { type: String, default: 'new', index: true }, consent: String,
  consentAt: Date, dedupe: { type: String, unique: true }, expiresAt: { type: Date, expires: 0 },
  history: [{ _id: false, action: String, at: Date, actor: String, note: String }],
}, { timestamps: true });
lead.index({ createdAt: -1 });
const traffic = new Schema({
  type: String, visitor: String, visit: String, page: String, channel: String, device: String, browser: String,
  system: String, item: String, duration: Number, at: Date, expiresAt: { type: Date, expires: 0 },
}, { versionKey: false });
traffic.index({ type: 1, at: -1 });
traffic.index({ visitor: 1, at: -1 });
const acceptance = new Schema({
  user: objectId, document: String, version: String, siteVersion: Number, acceptedAt: Date, withdrawnAt: Date, evidence: Schema.Types.Mixed,
});
acceptance.index({ user: 1, document: 1, acceptedAt: -1 });

export const CmsAsset = model('CmsAsset', asset);
export const ContactLead = model('ContactLead', lead);
export const WebsiteTraffic = model('WebsiteTraffic', traffic);
export const LegalAcceptance = model('LegalAcceptance', acceptance);
export const cmsModels = [CmsAsset, ContactLead, WebsiteTraffic, LegalAcceptance];
