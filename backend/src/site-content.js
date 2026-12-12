import mongoose from 'mongoose';
import { plans } from '../../shared/billing.js';
import { defaultWebsite, websiteSections } from '../../shared/website.js';
import { withDefaultLegalDocuments } from '../../shared/legal.js';
import { inWindow, mergeCms } from '../../shared/cms.js';
import { cmsFields } from './cms-validation.js';
import { activateDueSite, siteId } from './site-publishing.js';
import { billingMode } from './billing-config.js';
import { campaignStatus } from './admin-promotions.js';
import { PromoCampaign, Website } from './admin-models.js';
import { emailAddress, HttpError, string } from './validation.js';

export { siteId };
export const publicSite = async (session = null) => {
  if (!session) await activateDueSite();
  const saved = mongoose.connection.readyState === 1
    ? await Website.findById(siteId).select('live version publishedAt').session(session).lean()
    : null;
  return { ...defaultWebsite, ...saved?.live, cms: mergeCms(saved?.live?.cms), version: saved?.version ?? 0, publishedAt: saved?.publishedAt };
};

export function websiteFields(input) {
  const content = Object.fromEntries(websiteSections.map(({ id, fields }) => [id,
    Object.fromEntries(fields.map((field) => [field.id, field.id === 'email'
      ? emailAddress(input?.content?.[id]?.[field.id])
      : string(input?.content?.[id]?.[field.id], field.label, field.max)])),
  ]));
  const catalog = {};
  for (const { id, name } of plans) {
    const { monthly, yearly, title, description, available, recommended } = input?.plans?.[id] ?? {};
    for (const rate of [monthly, yearly]) {
      if (!Number.isSafeInteger(rate) || rate < 1 || rate > 1_000_000) {
        throw new HttpError(400, `${name} prices must be whole rupees between ₹1 and ₹10,00,000 per user per month.`);
      }
    }
    if (yearly > monthly) throw new HttpError(400, `${name} yearly equivalent must be at or below the monthly rate.`);
    catalog[id] = { monthly, yearly, available: available !== false, recommended: recommended === undefined ? id === 'growth' : recommended === true, title: string(title, `${name} tagline`, 100), description: string(description, `${name} description`, 260) };
  }
  if (!Object.values(catalog).some(({ available }) => available)) throw new HttpError(400, 'Keep at least one plan available.');
  return { content, plans: catalog, cms: cmsFields(input?.cms) };
}

export function publishedLegalDocuments(legal) {
  return withDefaultLegalDocuments(legal.filter((item) => item.state === 'published' && inWindow(item)));
}

export async function siteForVisitors() {
  const site = await publicSite();
  const { contact, announcements, legal, pages, products, design, ...rest } = site.cms;
  const { acknowledge, notifyEmail, ...contactFields } = contact;
  const liveAnnouncements = announcements.filter((item) => item.enabled && inWindow(item));
  const codes = liveAnnouncements.flatMap(({ promo }) => promo ? [promo] : []);
  const campaigns = codes.length ? await PromoCampaign.find({ code: { $in: codes }, mode: billingMode() }).select('code status startsAt endsAt').lean() : [];
  const enabledCodes = new Set(campaigns.filter((item) => campaignStatus(item) === 'active').map(({ code }) => code));
  const publishedPages = pages.filter((item) => item.state === 'published' && inWindow(item));
  const publishedLegal = publishedLegalDocuments(legal);
  const visible = new Set(['site', ...publishedPages.map(({ id }) => id), ...publishedLegal.map(({ id }) => `legal:${id}`)]);
  return {
    ...site,
    cms: { ...rest, home: { ...rest.home, blocks: rest.home.blocks.filter(({ enabled }) => enabled) }, contact: contactFields,
      announcements: liveAnnouncements.filter(({ promo }) => !promo || enabledCodes.has(promo)),
      legal: publishedLegal, pages: publishedPages,
      design: { blocks: design.blocks.filter(({ page }) => visible.has(page)), styles: design.styles.filter(({ page }) => visible.has(page)) },
      products: { categories: products.categories, items: products.items.filter(({ status }) => status !== 'Hidden') },
    },
  };
}
