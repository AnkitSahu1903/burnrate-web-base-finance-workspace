import { managementMetrics } from './admin-dash-metrics.js';
import { Company, EmailDelivery, PendingSignup, User } from './models.js';
import { BillingEvent, BillingMandate, BillingPayment, BillingSubscription, BillingUpgrade } from './billing-models.js';
import { Incident, Occurrence, ProductActivity, PromoCampaign, ServiceHeartbeat, SupportNote } from './admin-models.js';
import { hasSubscriptionAccess, workspaceAccess } from './billing-access.js';
import { billingMode } from './billing-config.js';
import { allowed, previewEnabled } from './admin-auth.js';

const day = 86_400_000;
const scope = { demo: { $ne: true } };
const billingScope = () => previewEnabled() ? {} : billingMode() === 'sandbox' ? { mode: { $ne: 'production' } } : { mode: { $ne: 'sandbox' } };
const reportingZone = () => process.env.ADMIN_REPORT_TIMEZONE || 'Asia/Kolkata';
const groupCount = (key) => ({ _id: key, count: { $sum: 1 } });
const windowDays = (value) => [7, 30, 90, 365].includes(Number(value)) ? Number(value) : 30;
const dateFrom = (days) => new Date(Date.now() - days * day);
const roleFields = 'name email verified role createdAt adminSuspendedAt company trialAccount';
const companyFields = 'name owner billingRoot billingSlot billingManaged createdAt adminRestrictedAt';
const activityFields = 'type user company outcome at';
const pages = (value) => Math.min(10_000, Math.max(1, parseInt(value, 10) || 1));
const size = 20;
const escaped = (value) => typeof value === 'string' ? value.trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
const same = (first, second) => first != null && second != null && String(first) === String(second);

function paymentScope(from) {
  return { status: 'paid', settledAt: { $gte: from } };
}

async function overviewPayments(from, plan, mode, includeAmount) {
  const match = { ...paymentScope(from), ...plan };
  const summary = { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$terms.amountCents' } } };
  const [oneTime, recurring] = await Promise.all([
    BillingUpgrade.aggregate([{ $match: { ...match, ...mode } }, summary]),
    BillingPayment.aggregate([
      { $match: match },
      { $lookup: { from: BillingMandate.collection.name, localField: 'mandate', foreignField: '_id', as: 'mandate' } },
      { $match: mode.mode ? { 'mandate.mode': mode.mode } : {} }, summary,
    ]),
  ]);
  return { count: (oneTime[0]?.count ?? 0) + (recurring[0]?.count ?? 0),
    ...(includeAmount && { amount: (oneTime[0]?.amount ?? 0) + (recurring[0]?.amount ?? 0) }) };
}

export async function adminOverview(req) {
  const days = windowDays(req.query.days);
  const from = dateFrom(days);
  const now = new Date();
  const planQuery = ['starter', 'growth', 'team'].includes(req.query.plan) ? { 'terms.plan': req.query.plan } : {};
  const timeline = {
    $dateToString: { date: '$at', format: '%Y-%m-%d', timezone: reportingZone() },
  };
  const mode = billingScope();
  const byRole = {
    directory: allowed(req.staff, 'directory'), activity: allowed(req.staff, 'activity'),
    billing: allowed(req.staff, 'billing'), incidents: allowed(req.staff, 'incidents'),
  };
  const active = async (range) => {
    const results = await ProductActivity.aggregate([
      { $match: { at: { $gte: dateFrom(range) }, user: { $type: 'objectId' },
        type: { $in: ['Signed in', 'Workspace created', 'Checkout started', 'Transaction added', 'Transactions updated', 'Transactions imported', 'Bank import completed', 'Forecast opened', 'Scenario saved', 'Report exported', 'Integration connected', 'Integration used'] } } },
      { $group: { _id: '$user' } }, { $count: 'count' },
    ]);
    return results[0]?.count ?? 0;
  };
  const [siteMetrics, [activity], users, organizations, workspaces, detached, results, byWeek, alerts, openErrors, first, setup, payments] = await Promise.all([
    managementMetrics(req.staff, from, mode),
    byRole.activity ? ProductActivity.aggregate([
      { $match: { at: { $gte: from } } }, { $facet: {
        series: [{ $group: { _id: timeline, actions: { $sum: 1 } } }, { $sort: { _id: 1 } }],
        funnel: [{ $group: groupCount('$type') }],
      } },
    ]) : [],
    byRole.directory ? User.countDocuments({ verified: true, expiresAt: null }) : null,
    byRole.directory ? Company.countDocuments({ ...scope, billingRoot: null }) : null,
    byRole.directory ? Company.countDocuments(scope) : null,
    byRole.directory ? User.countDocuments({ verified: true, trialAccount: true, company: null }) : null,
    byRole.directory ? BillingSubscription.aggregate([
      { $match: { ...mode, ...planQuery } }, { $project: { trialing: { $and: [{ $gt: ['$trialEnd', now] }, { $eq: ['$status', 'trialing'] }] },
        paid: { $gt: ['$paidThrough', now] }, cohort: { $gte: ['$trialStart', from] }, converted: { $ne: [{ $ifNull: ['$paidThrough', null] }, null] } } },
      { $group: { _id: null, trials: { $sum: { $toInt: '$trialing' } }, paid: { $sum: { $toInt: '$paid' } },
        cohort: { $sum: { $toInt: '$cohort' } }, converted: { $sum: { $toInt: { $and: ['$cohort', '$converted'] } } } } },
    ]) : [],
    byRole.activity ? Promise.all([active(7), active(30)]) : [],
    byRole.incidents ? Incident.find({ status: { $ne: 'resolved' } }).sort({ lastAt: -1, _id: -1 }).limit(4).select('title area code status count lastAt severity').lean() : [],
    byRole.incidents ? Incident.countDocuments({ status: { $ne: 'resolved' } }) : null,
    byRole.activity ? ProductActivity.findOne().sort({ at: 1 }).select('at').lean() : null,
    byRole.directory ? PendingSignup.distinct('email', { expiresAt: { $gt: now } }) : [],
    byRole.billing || byRole.activity ? overviewPayments(from, planQuery, mode, byRole.billing) : null,
  ]);
  const { funnel = [], series = [] } = activity ?? {};
  const activityCount = Object.fromEntries(funnel.map(({ _id, count }) => [_id, count]));
  const counts = results[0] ?? { trials: 0, paid: 0, converted: 0, cohort: 0 };
  return { days, siteMetrics, users, organizations, workspaces, incomplete: detached, pendingVerification: setup.length,
    trials: byRole.directory ? counts.trials : null, paid: byRole.directory ? counts.paid : null,
    conversion: byRole.directory && counts.cohort ? Math.round(100 * counts.converted / counts.cohort) : null,
    active7: byWeek[0], active30: byWeek[1], payments, alerts, openErrors, first: first?.at,
    today: new Intl.DateTimeFormat('en-CA', { timeZone: reportingZone(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(now),
    series: series.map(({ _id, actions }) => ({ date: _id, actions })),
    flow: [
      { label: 'Signup requests', value: activityCount['Signup requested'] ?? 0 },
      { label: 'Emails verified', value: activityCount['Email verified'] ?? 0 },
      { label: 'Workspaces created', value: activityCount['Workspace created'] ?? 0 },
      { label: 'Checkouts started', value: activityCount['Checkout started'] ?? 0 },
      { label: 'Payments confirmed', value: payments?.count ?? 0 },
    ],
  };
}

export async function adminDirectory(query) {
  const search = escaped(query.q);
  const page = pages(query.page);
  const match = search ? new RegExp(search, 'i') : null;
  const objectId = /^[a-f0-9]{24}$/i.test(query.q?.trim?.() || '') ? query.q.trim() : null;
  if (query.view === 'users') {
    const filter = { verified: true, expiresAt: null, ...(match && { $or: [{ email: match }, { name: match }, ...(objectId ? [{ _id: objectId }] : [])] }) };
    const [users, total] = await Promise.all([
      User.find(filter).select(roleFields).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * size).limit(size).lean(),
      User.countDocuments(filter),
    ]);
    const ids = users.flatMap(({ company }) => company ? [company] : []);
    const companies = ids.length ? await Company.find({ _id: { $in: ids } }).select('name').lean() : [];
    const names = new Map(companies.map(({ _id, name }) => [String(_id), name]));
    return { items: users.map((user) => ({ ...user, workspace: names.get(String(user.company)) })), total, page, size };
  }
  const team = match ? await User.find({ expiresAt: null, $or: [{ email: match }, { name: match }, ...(objectId ? [{ _id: objectId }] : [])] })
    .limit(500).select(roleFields).lean() : [];
  const filters = { ...scope, ...(query.view === 'organizations' && { billingRoot: null }),
    ...(match && { $or: [{ name: match }, { _id: { $in: team.flatMap(({ company }) => company ? [company] : []) } }, ...(objectId ? [{ _id: objectId }] : [])] }) };
  const [companies, total, incomplete, pending] = await Promise.all([
    Company.find(filters).select(companyFields).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * size).limit(size).lean(),
    Company.countDocuments(filters),
    User.find({ verified: true, trialAccount: true, company: null, ...(match && { $or: [{ email: match }, { name: match }, ...(objectId ? [{ _id: objectId }] : [])] }) }).select(roleFields).sort({ createdAt: -1 }).limit(10).lean(),
    PendingSignup.find({ expiresAt: { $gt: new Date() }, ...(match && { $or: [{ email: match }, { name: match }] }) }).select('email name createdAt').sort({ createdAt: -1 }).limit(10).lean(),
  ]);
  if (!companies.length) return { items: [], total, page, size, incomplete, pending };
  const roots = companies.map(({ billingRoot, _id }) => billingRoot ?? _id);
  const companyIds = companies.map(({ _id }) => _id);
  const [subscriptions, owners, members, activity, restrictions] = await Promise.all([
    BillingSubscription.find({ company: { $in: roots }, ...billingScope() }).select('company terms accessTerms status trialEnd paidThrough graceUntil').lean(),
    User.find({ _id: { $in: companies.map(({ owner }) => owner).filter(Boolean) } }).select('name email').lean(),
    User.aggregate([{ $match: { company: { $in: companyIds } } }, { $group: groupCount('$company') }]),
    ProductActivity.aggregate([{ $match: { company: { $in: companyIds } } }, { $group: { _id: '$company', at: { $max: '$at' } } }]),
    Company.distinct('_id', { _id: { $in: roots }, adminRestrictedAt: { $type: 'date' } }),
  ]);
  const rows = companies.map((company) => {
    const subscription = subscriptions.find(({ company: id }) => same(id, company.billingRoot ?? company._id));
    const restricted = company.adminRestrictedAt || restrictions.some((id) => same(id, company.billingRoot));
    const withinLimit = !company.billingSlot || company.billingSlot <= (subscription?.accessTerms?.workspaces ?? subscription?.terms?.workspaces ?? 1);
    const enabled = !company.billingManaged || (withinLimit && hasSubscriptionAccess(subscription));
    return { ...company, owner: owners.find(({ _id }) => same(_id, company.owner)),
      subscription, access: restricted ? 'restricted' : enabled ? 'enabled' : 'paused',
      members: members.find(({ _id }) => same(_id, company._id))?.count ?? 0,
      lastActive: activity.find(({ _id }) => same(_id, company._id))?.at };
  });
  return { items: rows, total, page, size, incomplete, pending };
}

export async function adminWorkspace(company, staff) {
  const rootId = company.billingRoot ?? company._id;
  const [root, members, subscription, activity, notes, workspaces] = await Promise.all([
    company.billingRoot ? Company.findById(rootId).select(companyFields).lean() : company,
    User.find({ $or: [{ company: company._id }, { _id: company.owner ?? null }] }).select(roleFields).sort({ name: 1 }).limit(100).lean(),
    BillingSubscription.findOne({ company: rootId, ...billingScope() }).select('terms status trialStart trialEnd paidThrough graceUntil nextBillAt mandate pendingUpgrade').lean(),
    allowed(staff, 'activity') ? ProductActivity.find({ company: company._id }).select(activityFields).sort({ at: -1 }).limit(25).lean() : [],
    allowed(staff, 'support') ? SupportNote.find({ company: company._id }).sort({ at: -1 }).limit(20).lean() : [],
    Company.find({ billingRoot: rootId, ...scope }).select('name billingSlot adminRestrictedAt').sort({ billingSlot: 1 }).limit(100).lean(),
  ]);
  const access = await workspaceAccess(company);
  const email = allowed(staff, 'support') && members.length ? await EmailDelivery.find({
    $or: [{ company: company._id }, { recipient: { $in: members.map(({ email }) => email) } }],
  }).sort({ createdAt: -1 }).limit(15).select('recipient kind status createdAt').lean() : [];
  return { company, root, members, subscription, activity, notes, email, workspaces,
    access: { allowed: access.allowed, reason: access.reason ?? (access.allowed ? null : 'Billing access paused'), seats: access.seats } };
}

export async function adminBilling(query) {
  const checkoutFilter = { ...billingScope(), ...(['open', 'paid', 'expired', 'cancelled'].includes(query.state) ? { status: query.state } : {}) };
  const renewalFilter = ['queued', 'submitting', 'pending', 'paid', 'failed', 'cancelled'].includes(query.state) ? { status: query.state } : {};
  if (['starter', 'growth', 'team'].includes(query.plan)) checkoutFilter['terms.plan'] = renewalFilter['terms.plan'] = query.plan;
  if ([7, 30, 90, 365].includes(Number(query.days))) {
    const field = query.state === 'paid' ? 'settledAt' : 'createdAt';
    checkoutFilter[field] = renewalFilter[field] = { $gte: dateFrom(Number(query.days)) };
  }
  if (query.company && /^[a-f0-9]{24}$/i.test(query.company)) {
    checkoutFilter.company = query.company;
    renewalFilter.company = query.company;
  }
  const mandates = await BillingMandate.find(billingScope()).select('_id').lean();
  renewalFilter.mandate = { $in: mandates.map(({ _id }) => _id) };
  const [checkouts, renewals, overdue] = await Promise.all([
    query.state === 'failed' || query.state === 'pending' ? [] : BillingUpgrade.find(checkoutFilter).sort({ createdAt: -1 }).limit(60)
      .select('company terms status gatewayId gatewayOrderId paymentId checkedAt createdAt settledAt expiresAt mode promo.code promo.discountCents').lean(),
    ['open', 'expired'].includes(query.state) ? [] : BillingPayment.find(renewalFilter).sort({ createdAt: -1 }).limit(60)
      .select('company terms status gatewayOrderId gatewayPaymentId checkedAt createdAt settledAt attempt dueAt').lean(),
    BillingUpgrade.countDocuments({ ...billingScope(), status: 'open', createdAt: { $lte: new Date(Date.now() - 45 * 60_000) } }),
  ]);
  const companyIds = [...checkouts, ...renewals].map(({ company }) => company);
  const companies = await Company.find({ _id: { $in: companyIds } }).select('name').lean();
  return { checkouts, renewals, companies, overdue };
}

export async function adminPaymentDetails(payment, kind) {
  const events = await BillingEvent.find({ subscription: payment.subscription }).sort({ at: -1 }).limit(40).select('type at').lean();
  const company = await Company.findById(payment.company).select('name').lean();
  return { kind, company, payment: { _id: payment._id, company: payment.company, status: payment.status, terms: payment.terms, dueAt: payment.dueAt,
    createdAt: payment.createdAt, settledAt: payment.settledAt, mode: payment.mode,
    reference: payment.gatewayOrderId ?? payment.gatewayId ?? payment.gatewayPaymentId ?? payment.paymentId }, events };
}

export async function adminCampaigns() {
  const campaigns = await PromoCampaign.find({ mode: billingMode() }).sort({ createdAt: -1 }).limit(200).lean();
  const usage = await BillingUpgrade.aggregate([
    { $match: { 'promo.campaign': { $in: campaigns.map(({ _id }) => _id) }, status: { $in: ['open', 'paid'] } } },
    { $group: { _id: '$promo.campaign', pending: { $sum: { $cond: [{ $eq: ['$status', 'open'] }, 1, 0] } },
      redeemed: { $sum: { $cond: [{ $eq: ['$status', 'paid'] }, 1, 0] } },
      discountPaise: { $sum: { $cond: [{ $eq: ['$status', 'paid'] }, '$promo.discountCents', 0] } },
      revenuePaise: { $sum: { $cond: [{ $eq: ['$status', 'paid'] }, '$terms.amountCents', 0] } } } },
  ]);
  return { campaigns, usage };
}

export async function adminActivity(query) {
  const cutoff = dateFrom(windowDays(query.days));
  const filter = { at: { $gte: cutoff } };
  if (/^[a-f0-9]{24}$/i.test(query.company || '')) filter.company = query.company;
  const [events, counts] = await Promise.all([
    ProductActivity.find(filter).select(activityFields).sort({ at: -1 }).limit(80).lean(),
    ProductActivity.aggregate([{ $match: { at: { $gte: cutoff } } }, { $group: groupCount('$type') }, { $sort: { count: -1 } }]),
  ]);
  const companies = await Company.find({ _id: { $in: events.map(({ company }) => company).filter(Boolean) } }).select('name').lean();
  return { events, companies, counts };
}

export async function adminIncidents(query) {
  const status = query.state === 'unresolved' ? { status: { $ne: 'resolved' } } :
    ['open', 'acknowledged', 'resolved'].includes(query.state) ? { status: query.state } : {};
  const [items, services, rejectedEmail, emailPending] = await Promise.all([
    Incident.find(status).sort({ lastAt: -1 }).limit(80).lean(),
    ServiceHeartbeat.find().select('at').lean(),
    EmailDelivery.countDocuments({ status: { $in: ['rejected', 'unknown'] }, createdAt: { $gte: dateFrom(1) } }),
    EmailDelivery.countDocuments({ status: 'pending', createdAt: { $lte: new Date(Date.now() - 60 * 60_000) } }),
  ]);
  const lastHour = new Date(Date.now() - 60 * 60_000);
  const impact = await Occurrence.aggregate([{ $match: { incident: { $in: items.map(({ _id }) => _id) } } },
    { $group: { _id: '$incident', organizations: { $addToSet: '$company' },
      lastHour: { $sum: { $cond: [{ $gte: ['$at', lastHour] }, 1, 0] } } } },
    { $project: { lastHour: 1, affected: { $size: { $setDifference: ['$organizations', [null]] } } } }]);
  return { items, impact, services, rejectedEmail, emailPending };
}

export { billingScope, companyFields, pages, roleFields };
