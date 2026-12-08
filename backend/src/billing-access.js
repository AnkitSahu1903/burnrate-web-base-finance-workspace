import { planAccess, seatCount, workspaceCount } from '../../shared/billing.js';
import { BillingSubscription } from './billing-models.js';
import { Company, User } from './models.js';
import { HttpError } from './validation.js';

export function hasSubscriptionAccess(subscription, now = new Date()) {
  if (!subscription) return false;
  return +subscription.trialEnd > +now || +subscription.paidThrough > +now ||
    (subscription.status !== 'cancelled' && (!subscription.trialEnd || Boolean(subscription.paidThrough)) && +subscription.graceUntil > +now);
}

export const accessTerms = (subscription) => subscription?.accessTerms ?? subscription?.terms;

export async function workspaceAccess(company, now) {
  if (company.adminRestrictedAt || (company.billingRoot && await Company.exists({ _id: company.billingRoot, adminRestrictedAt: { $type: 'date' } }))) {
    return { allowed: false, reason: 'Restricted by BurnRate support' };
  }
  if (!company.billingManaged) return { allowed: true, ...planAccess() };
  const subscription = await BillingSubscription.findOne({ company: company.billingRoot ?? company._id })
    .select('terms accessTerms status trialEnd paidThrough graceUntil').lean();
  const terms = accessTerms(subscription);
  if (!terms) return { allowed: false };
  const seats = Math.min(seatCount(terms), seatCount(subscription.terms));
  const included = (company.billingSlot ?? 1) <= workspaceCount(terms);
  return { allowed: included && hasSubscriptionAccess(subscription, now), ...planAccess(terms.plan),
    plan: terms.plan, seats, canInvite: (company.billingSlot ?? 1) <= workspaceCount(subscription.terms),
    teamRoles: planAccess(subscription.terms.plan).team };
}

export function requireWorkspaceAccess(access) {
  if (access.reason) throw new HttpError(403, 'This workspace is restricted. Contact BurnRate support.', 'WORKSPACE_RESTRICTED');
  if (!access.allowed) throw new HttpError(402, 'Open Plan and Billing in your profile to restore workspace access.', 'SUBSCRIPTION_REQUIRED');
}

export function requirePlanFeature(access, feature) {
  if (!access[feature]) throw new HttpError(403, `This feature requires the ${feature === 'growth' ? 'Growth' : 'Team'} plan.`, 'PLAN_FEATURE_REQUIRED');
}

export async function teamFitsPlan(company, terms, session) {
  const extras = await Company.find({ billingRoot: company._id, billingSlot: { $lte: workspaceCount(terms) } })
    .select('_id').session(session).lean();
  const limit = seatCount(terms);
  const team = planAccess(terms.plan).team;
  const members = await User.find({ company: { $in: [company, ...extras].map(({ _id }) => _id) }, _id: { $ne: company.owner } })
    .select('company role').session(session).lean();
  const counts = new Map();
  for (const member of members) {
    const key = String(member.company);
    counts.set(key, (counts.get(key) ?? 1) + 1);
  }
  if ([...counts.values()].some((count) => count > limit) || (!team && members.some(({ role }) => role !== 'finance'))) {
    throw new HttpError(409, 'Remove extra users and set remaining teammates to Finance where required before selecting this plan.', 'TEAM_LIMIT');
  }
}
