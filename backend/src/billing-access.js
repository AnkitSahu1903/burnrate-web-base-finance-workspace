import { planAccess, planById } from '../../shared/billing.js';
import { BillingSubscription } from './billing-models.js';
import { User } from './models.js';
import { HttpError } from './validation.js';

export function hasSubscriptionAccess(subscription, now = new Date()) {
  if (!subscription) return false;
  return +subscription.trialEnd > +now || +subscription.paidThrough > +now ||
    (subscription.status !== 'cancelled' && +subscription.graceUntil > +now);
}

export async function workspaceAccess(company, now) {
  if (!company.billingManaged) return { allowed: true, ...planAccess() };
  const subscription = await BillingSubscription.findOne({ company: company._id }).select('terms status trialEnd paidThrough graceUntil').lean();
  const plan = subscription?.terms?.plan;
  return { allowed: hasSubscriptionAccess(subscription, now), ...planAccess(plan), plan };
}

export function requireWorkspaceAccess(access) {
  if (!access.allowed) throw new HttpError(402, 'Your subscription needs attention. Open Subscription & Billing to restore access.', 'SUBSCRIPTION_REQUIRED');
}

export function requirePlanFeature(access, feature) {
  if (!access[feature]) throw new HttpError(403, `This feature requires the ${feature === 'team' ? 'Team' : 'Growth'} plan.`, 'PLAN_FEATURE_REQUIRED');
}

export async function teamFitsPlan(company, plan, session) {
  const members = await User.find({ company: company._id }).select('role').session(session).lean();
  if (members.length > planById(plan).seats || (!planAccess(plan).team && members.some((member) =>
    member.role !== 'finance' && String(member._id) !== String(company.owner)))) {
    throw new HttpError(409, 'Remove extra seats and change non-owner roles to Finance before selecting this plan.', 'TEAM_LIMIT');
  }
}
