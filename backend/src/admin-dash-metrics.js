import { ContactLead, WebsiteTraffic } from './cms-models.js';
import { StaffAudit, PromoCampaign, Website } from './admin-models.js';
import { BillingSubscription, BillingUpgrade } from './billing-models.js';
import { allowed } from './admin-auth.js';
import { campaignStatus } from './admin-promotions.js';
import { billingMode } from './billing-config.js';
import { siteForVisitors, siteId } from './site-content.js';

export async function managementMetrics(staff, from, scope) {
  const website = allowed(staff, 'website');
  const analytics = allowed(staff, 'website-analytics');
  const billing = allowed(staff, 'billing');
  const leads = allowed(staff, 'leads');
  const promotions = allowed(staff, 'promotions');
  const events = { type: 'view', at: { $gte: from } };
  const [visits, site, saved, unread, enquiries, campaigns, redemptions, recurring, cancellations, audit] = await Promise.all([
    analytics ? WebsiteTraffic.aggregate([{ $match: events }, { $facet: {
      views: [{ $count: 'value' }], visitors: [{ $group: { _id: '$visitor' } }, { $count: 'value' }],
      pricing: [{ $match: { page: '/pricing' } }, { $count: 'value' }],
    } }]) : [],
    website ? siteForVisitors() : null,
    website ? Website.findById(siteId).select('scheduled.at draft.cms.pages draft.content').lean() : null,
    leads ? ContactLead.countDocuments({ status: 'new' }) : null,
    leads ? ContactLead.countDocuments({ createdAt: { $gte: from } }) : null,
    promotions ? PromoCampaign.find({ mode: billingMode(), status: 'active' }).select('status startsAt endsAt').lean() : [],
    promotions ? BillingUpgrade.countDocuments({ ...scope, status: 'paid', settledAt: { $gte: from }, 'promo.code': { $exists: true } }) : null,
    billing ? BillingSubscription.aggregate([
      { $match: { ...scope, mandate: { $type: 'objectId' }, status: 'active', nextBillAt: { $type: 'date' } } },
      { $group: { _id: '$terms.cycle', amount: { $sum: '$terms.baseCents' }, count: { $sum: 1 } } },
    ]) : [],
    billing ? BillingSubscription.countDocuments({ ...scope, cancelledAt: { $gte: from } }) : null,
    allowed(staff, 'audit') ? StaffAudit.find().sort({ at: -1 }).limit(6).select('action actor at').lean() : [],
  ]);
  const monthly = (recurring.find(({ _id }) => _id === 'monthly')?.amount ?? 0) +
    (recurring.find(({ _id }) => _id === 'yearly')?.amount ?? 0) / 12;
  return {
    views: analytics ? visits[0]?.views[0]?.value ?? 0 : null,
    visitors: analytics ? visits[0]?.visitors[0]?.value ?? 0 : null,
    pricingViews: analytics ? visits[0]?.pricing[0]?.value ?? 0 : null,
    mrr: billing ? Math.round(monthly) : null, arr: billing ? Math.round(monthly * 12) : null,
    recurring: billing ? recurring.reduce((sum, row) => sum + row.count, 0) : null, cancellations,
    publishedPages: site?.cms.pages.length, draftPages: saved?.draft?.cms?.pages?.filter(({ state }) => state === 'draft').length ?? 0,
    announcements: site?.cms.announcements.length, unread, enquiries, redemptions,
    livePromos: promotions ? campaigns.filter((item) => campaignStatus(item) === 'active').length : null,
    scheduled: saved?.scheduled?.at, hasDraft: Boolean(saved?.draft), audit,
  };
}
