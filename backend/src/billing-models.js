import mongoose from 'mongoose';
import { billingCycles, plans, razorpayMandateAuthTypes } from '../../shared/billing.js';

const { Schema, model } = mongoose;
const ref = (name) => ({ type: Schema.Types.ObjectId, ref: name });
const plan = { type: String, enum: plans.map(({ id }) => id), required: true };
const provider = { type: String, enum: ['cashfree', 'razorpay'], default: 'cashfree' };
const cycle = { type: String, enum: billingCycles, required: true };
const terms = new Schema({
  plan, cycle, seats: Number, workspaces: Number, baseCents: Number, taxCents: Number, amountCents: Number,
}, { _id: false });
const business = new Schema({
  name: String, businessType: String, industry: String, country: String, currency: String,
  financialYearStart: Number, address: String, taxId: String,
}, { _id: false });

const draft = new Schema({
  user: { ...ref('User'), required: true, unique: true },
  selection: { type: new Schema({ plan, cycle }, { _id: false }), required: true },
  business, step: { type: Number, default: 1 }, mandate: ref('BillingMandate'),
}, { timestamps: true });

const mandate = new Schema({
  user: { ...ref('User'), required: true, index: true }, company: ref('Company'),
  subscription: ref('BillingSubscription'), purpose: { type: String, enum: ['trial', 'subscribe', 'change'] },
  terms: { type: terms, required: true }, methods: [String], authType: { type: String, enum: razorpayMandateAuthTypes },
  provider,
  mode: { type: String, enum: ['sandbox', 'production'], required: true },
  status: { type: String, enum: ['creating', 'pending', 'authorized', 'failed', 'superseded', 'revoked'], required: true },
  checkoutExpires: Date, checkedAt: Date, revokeCheckedAt: Date, gatewayId: String, gatewayOrderId: String, gatewayTokenId: String, customerId: String, merchantCustomerRef: String,
  gatewayCreationStartedAt: Date, bankApprovalUntil: Date,
  requestId: { type: String, required: true, unique: true },
  method: String, last4: String, authorizedAt: Date, revokeRequested: Boolean, revokedAt: Date,
}, { timestamps: true });
mandate.index({ revokeRequested: 1, revokedAt: 1 });
mandate.index({ gatewayId: 1 }, { sparse: true });
mandate.index({ gatewayOrderId: 1 }, { sparse: true });
mandate.index({ gatewayTokenId: 1 }, { sparse: true });

const subscription = new Schema({
  user: { ...ref('User'), required: true }, company: { ...ref('Company'), required: true, unique: true },
  workspace: { ...ref('Company'), required: true }, mandate: ref('BillingMandate'),
  pendingMandate: ref('BillingMandate'), pendingUpgrade: ref('BillingUpgrade'), terms: { type: terms, required: true }, accessTerms: terms,
  provider,
  mode: { type: String, enum: ['disabled', 'sandbox', 'production'], required: true },
  status: { type: String, enum: ['trialing', 'active', 'past_due', 'cancelled'], required: true },
  trialStart: Date, trialEnd: Date, trialKey: String, amountDueTodayCents: { type: Number, default: 0 },
  paidThrough: Date, nextBillAt: Date, graceUntil: Date, cancelledAt: Date,
  payment: ref('BillingPayment'), retryRequested: Boolean,
}, { timestamps: true });
subscription.index({ trialKey: 1 }, { unique: true, partialFilterExpression: { trialKey: { $type: 'string' } } });
subscription.index({ status: 1, nextBillAt: 1 });

const upgrade = new Schema({
  company: { ...ref('Company'), required: true, index: true }, subscription: { ...ref('BillingSubscription'), required: true },
  terms: { type: terms, required: true }, mode: { type: String, enum: ['sandbox', 'production'], required: true },
  promo: new Schema({ campaign: ref('PromoCampaign'), code: String, percent: Number, amountPaise: Number, maximumPaise: Number, discountCents: Number, regularTerms: terms }, { _id: false }),
  oneTime: Boolean, standardCheckout: Boolean,
  status: { type: String, enum: ['open', 'paid', 'expired', 'cancelled', 'replaced', 'payment_review'], required: true },
  expiresAt: { type: Date, required: true }, checkedAt: Date, creatingAt: Date,
  gatewayId: String, gatewayOrderId: String, paymentId: String, settledAt: Date,
}, { timestamps: true });
upgrade.index({ status: 1, mode: 1, checkedAt: 1 });
upgrade.index({ 'promo.campaign': 1, status: 1, company: 1 });
upgrade.index({ gatewayOrderId: 1 }, { unique: true, sparse: true });

const payment = new Schema({
  subscription: { ...ref('BillingSubscription'), required: true },
  company: { ...ref('Company'), required: true, index: true }, mandate: { ...ref('BillingMandate'), required: true },
  terms: { type: terms, required: true }, dueAt: { type: Date, required: true }, scheduledAt: Date,
  attempt: { type: Number, required: true }, requestId: { type: String, required: true, unique: true },
  status: { type: String, enum: ['queued', 'submitting', 'pending', 'paid', 'failed', 'cancelled'], required: true },
  gatewayPaymentId: String, gatewayOrderId: String, gatewayChargeStartedAt: Date, settledAt: Date, checkedAt: Date,
}, { timestamps: true });
payment.index({ subscription: 1, dueAt: 1, attempt: 1 }, { unique: true });
payment.index({ status: 1, checkedAt: 1 });
payment.index({ gatewayOrderId: 1 }, { sparse: true });

const event = new Schema({
  key: { type: String, required: true, unique: true }, company: ref('Company'),
  subscription: ref('BillingSubscription'), user: ref('User'), type: { type: String, required: true },
  at: { type: Date, required: true }, details: Schema.Types.Mixed,
});
event.index({ subscription: 1, at: -1 });

const notification = new Schema({
  key: { type: String, required: true, unique: true }, company: { ...ref('Company'), required: true },
  subscription: { ...ref('BillingSubscription'), required: true }, type: { type: String, required: true },
  dueAt: { type: Date, required: true }, sentAt: Date, leaseUntil: Date, skippedAt: Date,
}, { timestamps: true });
notification.index({ sentAt: 1, skippedAt: 1, dueAt: 1 });

export const BillingDraft = model('BillingDraft', draft);
export const BillingMandate = model('BillingMandate', mandate);
export const BillingSubscription = model('BillingSubscription', subscription);
export const BillingUpgrade = model('BillingUpgrade', upgrade);
export const BillingPayment = model('BillingPayment', payment);
export const BillingEvent = model('BillingEvent', event);
export const BillingNotification = model('BillingNotification', notification);
export const billingModels = [BillingDraft, BillingMandate, BillingSubscription, BillingPayment, BillingEvent, BillingNotification, BillingUpgrade];
