import { BillingSubscription, BillingPayment, BillingUpgrade } from './billing-models.js';
import { Company, User } from './models.js';
import { billingScope } from './admin-queries.js';
import { hasSubscriptionAccess } from './billing-access.js';
import { cancelSubscription } from './billing-subscriptions.js';
import { HttpError } from './validation.js';
import { reauthenticate } from './admin-security.js';
import mongoose from 'mongoose';

const textSearch = (value) => typeof value === 'string' ? value.trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
export async function subscriptionDirectory(req, res) {
  const query = textSearch(req.query.q);
  const page = Math.min(2000, Math.max(1, Number.parseInt(req.query.page, 10) || 1));
  const plan = ['starter', 'growth', 'team'].includes(req.query.plan) ? { 'terms.plan': req.query.plan } : {};
  const now = new Date();
  const status = req.query.access === 'trial' ? { status: 'trialing', trialEnd: { $gt: now } } :
    req.query.access === 'paid' ? { paidThrough: { $gt: now } } :
      ['trialing', 'active', 'past_due', 'cancelled'].includes(req.query.status) ? { status: req.query.status } : {};
  const matches = query ? await Company.find({ name: new RegExp(query, 'i'), demo: { $ne: true } }).limit(500).select('_id').lean() : [];
  const filters = { ...billingScope(), ...plan, ...status, ...(query && { company: { $in: matches.map(({ _id }) => _id) } }) };
  const [rows, total] = await Promise.all([
    BillingSubscription.find(filters).sort({ updatedAt: -1 }).skip((page - 1) * 20).limit(20)
      .select('company user status terms mode provider trialStart trialEnd paidThrough graceUntil nextBillAt mandate cancelledAt').lean(),
    BillingSubscription.countDocuments(filters),
  ]);
  const companies = await Company.find({ _id: { $in: rows.map(({ company }) => company) } }).select('name').lean();
  res.json({ rows: rows.map((item) => ({ ...item, access: hasSubscriptionAccess(item), name: companies.find(({ _id }) => String(_id) === String(item.company))?.name })),
    page, size: 20, total });
}

export async function subscriptionDetails(req, res) {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) throw new HttpError(404, 'Subscription not found.');
  const item = await BillingSubscription.findOne({ _id: req.params.id, ...billingScope() })
    .select('company user status terms mode provider trialStart trialEnd paidThrough graceUntil nextBillAt mandate cancelledAt').lean();
  if (!item) throw new HttpError(404, 'Subscription not found.');
  const [company, owner, payments, orders] = await Promise.all([
    Company.findById(item.company).select('name').lean(),
    User.findById(item.user).select('name').lean(),
    BillingPayment.find({ subscription: item._id }).sort({ updatedAt: -1 }).limit(25).select('status terms dueAt settledAt createdAt').lean(),
    BillingUpgrade.find({ subscription: item._id, ...billingScope() }).sort({ updatedAt: -1 }).limit(25).select('status terms settledAt createdAt').lean(),
  ]);
  res.json({ item, company, owner, payments, orders });
}

export async function staffCancelSubscription(req, res, audit) {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) throw new HttpError(404, 'Subscription not found.');
  const item = await BillingSubscription.findOne({ _id: req.params.id, ...billingScope() }).select('company status').lean();
  const company = item && await Company.findById(item.company).select('name owner billingManaged').lean();
  if (!company?.owner) throw new HttpError(404, 'Subscription owner not found.');
  await reauthenticate(req);
  await audit(req, 'subscription.cancellation-requested', item._id, { status: item.status }, null);
  await cancelSubscription({ _id: company.owner }, company);
  const saved = await BillingSubscription.findById(item._id).select('status paidThrough').lean();
  await audit(req, 'subscription.cancellation-processed', item._id, { status: item.status }, saved);
  res.json(saved);
}
