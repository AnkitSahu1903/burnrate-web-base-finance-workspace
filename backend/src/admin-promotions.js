import { billingCycles, discountedTerms, plans } from '../../shared/billing.js';
import { PromoCampaign } from './admin-models.js';
import mongoose from 'mongoose';
import { BillingSubscription, BillingUpgrade } from './billing-models.js';
import { HttpError, choice, string } from './validation.js';

export const invalidPromo = () => new HttpError(400, 'This promo code is invalid or no longer available.', 'INVALID_PROMO_CODE');
export function promoCode(value) {
  if (typeof value !== 'string' || !/^[a-z0-9-]{1,32}$/i.test(value.trim())) throw invalidPromo();
  return value.trim().toUpperCase();
}

export function promoRule(input) {
  if (input.amountPaise === undefined && Number.isFinite(input.percent) && input.percent > 0 && input.percent < 100 &&
      Number(input.percent.toFixed(2)) === input.percent) return { percent: input.percent };
  if (input.percent === undefined && Number.isSafeInteger(input.amountPaise) && input.amountPaise > 0) return { amountPaise: input.amountPaise };
  throw new HttpError(400, 'Enter one percentage below 100 or one fixed amount in whole paise.');
}

function positive(value, name) {
  if (value == null) return null;
  if (!Number.isSafeInteger(value) || value < 1) throw new HttpError(400, `${name} must be a positive whole number.`);
  return value;
}

function date(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT/.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new HttpError(400, 'Enter a valid campaign date.');
  }
  return new Date(value);
}

function options(values, supported, name) {
  if (values === undefined) return [];
  if (!Array.isArray(values) || values.length > supported.length) throw new HttpError(400, `Choose valid ${name}.`);
  return [...new Set(values.map((value) => choice(value, supported, name)))];
}

export function campaignFields(input) {
  const startsAt = date(input.startsAt);
  const endsAt = date(input.endsAt);
  if (startsAt && endsAt && startsAt >= endsAt) throw new HttpError(400, 'Campaign end must be after its start.');
  const totalLimit = positive(input.totalLimit, 'Total limit');
  const organizationLimit = positive(input.organizationLimit, 'Per-organization limit');
  if (totalLimit && organizationLimit > totalLimit) throw new HttpError(400, 'The per-organization limit exceeds the total limit.');
  const organization = input.organization ? string(input.organization, 'Billing organization ID', 24, 24) : null;
  if (organization && !mongoose.isObjectIdOrHexString(organization)) throw new HttpError(400, 'Use a valid billing organization ID.');
  return { code: promoCode(input.code), ...promoRule(input), startsAt, endsAt, totalLimit, organizationLimit, organization,
    name: string(input.name ?? '', 'Campaign name', 100, 0), description: string(input.description ?? '', 'Campaign description', 400, 0),
    eligibility: choice(input.eligibility ?? 'all', ['all', 'new', 'existing'], 'eligibility'),
    maximumPaise: positive(input.maximumPaise, 'Maximum discount'),
    plans: options(input.plans, plans.map(({ id }) => id), 'plans'), cycles: options(input.cycles, billingCycles, 'billing periods'),
    minimumPaise: positive(input.minimumPaise, 'Minimum subtotal'), status: 'draft' };
}

export function campaignStatus(campaign, now = new Date()) {
  if (campaign.status === 'archived') return 'archived';
  if (campaign.endsAt && campaign.endsAt <= now) return 'expired';
  if (campaign.status === 'active' && campaign.startsAt && campaign.startsAt > now) return 'scheduled';
  return campaign.status;
}

export function quotePromo(regularTerms, taxBps, rule) {
  const discounted = discountedTerms(regularTerms, taxBps, rule);
  if (!discounted) throw new HttpError(400, 'This promo code requires a larger package. At least ₹1 must remain payable.', 'PROMO_AMOUNT_TOO_HIGH');
  return { terms: discounted.terms, promo: { ...rule, discountCents: discounted.discountCents, regularTerms } };
}

export async function campaignRule(code, mode, terms, { company, now = new Date(), session = null, reserve = false, replaceCheckoutId } = {}) {
  let campaign = await PromoCampaign.findOne({ code, mode }).session(session).lean();
  if (!campaign) return null;
  if (reserve) {
    // Serialize orders sharing this campaign. The order itself is the reservation and settles with the checkout.
    campaign = await PromoCampaign.findOneAndUpdate({ _id: campaign._id }, { $inc: { revision: 1 } }, { session, new: true }).lean();
  }
  if (campaignStatus(campaign, now) !== 'active' || (campaign.plans.length && !campaign.plans.includes(terms.plan)) ||
      (campaign.cycles.length && !campaign.cycles.includes(terms.cycle)) || terms.baseCents < (campaign.minimumPaise ?? 0)) throw invalidPromo();
  if (campaign.organization && String(campaign.organization) !== String(company)) throw invalidPromo();
  if (campaign.eligibility && campaign.eligibility !== 'all') {
    if (!company) throw invalidPromo();
    const previouslyPaid = await BillingSubscription.exists({ company, paidThrough: { $type: 'date' } }).session(session);
    if (Boolean(previouslyPaid) !== (campaign.eligibility === 'existing')) throw invalidPromo();
  }
  const used = { 'promo.campaign': campaign._id, status: { $in: ['open', 'paid'] },
    ...(replaceCheckoutId && { _id: { $ne: replaceCheckoutId } }) };
  if (campaign.totalLimit && await BillingUpgrade.countDocuments(used).session(session) >= campaign.totalLimit) {
    throw new HttpError(409, 'This promo code has reached its redemption limit.', 'PROMO_LIMIT');
  }
  if (campaign.organizationLimit && company && await BillingUpgrade.countDocuments({ ...used, company }).session(session) >= campaign.organizationLimit) {
    throw new HttpError(409, 'This organization has reached its redemption limit.', 'PROMO_LIMIT');
  }
  return { code, campaign: campaign._id, ...(campaign.maximumPaise && { maximumPaise: campaign.maximumPaise }), ...(campaign.percent !== undefined ? { percent: campaign.percent } : { amountPaise: campaign.amountPaise }) };
}
