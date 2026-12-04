import { Staff, Website, WebsiteVersion } from './admin-models.js';
import { allowed, previewEnabled, totp, verifyStaffCredentials } from './admin-auth.js';
import { withRegistrationTransaction } from './database.js';
import { unseal } from './integration-credentials.js';
import { plans } from '../../shared/billing.js';
import { defaultWebsite, websiteSections } from '../../shared/website.js';
import { siteId, websiteFields } from './site-content.js';
import { mergeCms } from '../../shared/cms.js';
import { assetRefs } from './cms-validation.js';
import { CmsAsset } from './cms-models.js';
import { activateDueSite, publishSnapshot } from './site-publishing.js';
import { HttpError } from './validation.js';

const stale = () => new HttpError(409, 'The website draft changed. Reload the latest revision before continuing.');

export async function getWebsite(_req, res) {
  await activateDueSite();
  const [saved, history] = await Promise.all([
    Website.findById(siteId).lean(),
    WebsiteVersion.find().sort({ version: -1 }).limit(40).select('version actor reason at restores').lean(),
  ]);
  res.json({
    live: { ...(saved?.live ?? defaultWebsite), cms: mergeCms(saved?.live?.cms) }, draft: saved?.draft ? { ...saved.draft, cms: mergeCms(saved.draft.cms) } : null, revision: saved?.revision ?? 0,
    version: saved?.version ?? 0, scheduled: saved?.scheduled ? { at: saved.scheduled.at, actor: saved.scheduled.actor } : null, savedBy: saved?.savedBy, savedAt: saved?.savedAt, publishedAt: saved?.publishedAt, history,
  });
}

export async function websiteChanges(req, res) {
  const version = Number(req.params.version);
  if (!Number.isSafeInteger(version) || version < 1) throw new HttpError(404, 'Published version not found.');
  const [item, prior] = await Promise.all([
    WebsiteVersion.findOne({ version }).select('snapshot').lean(),
    version > 1 ? WebsiteVersion.findOne({ version: version - 1 }).select('snapshot').lean() : null,
  ]);
  if (!item || (version > 1 && !prior)) throw new HttpError(404, 'Published version not found.');
  const before = prior?.snapshot ?? defaultWebsite;
  const after = item.snapshot;
  const list = (group, entities) => entities.flatMap(({ id, label, fields }) => fields.flatMap(({ id: field, label: fieldLabel }) => {
    const previous = before[group]?.[id]?.[field];
    const revised = after[group]?.[id]?.[field];
    return previous === revised ? [] : [{ label: `${label} · ${fieldLabel}`, before: previous, after: revised }];
  }));
  const planFields = [{ id: 'title', label: 'Tagline' }, { id: 'description', label: 'Description' },
    { id: 'monthly', label: 'Monthly (₹ per user)' }, { id: 'yearly', label: 'Yearly equivalent (₹ per user per month)' }];
  const previousCms = mergeCms(before.cms);
  const revisedCms = mergeCms(after.cms);
  const cmsChanges = Object.keys(revisedCms).flatMap((key) => JSON.stringify(previousCms[key]) === JSON.stringify(revisedCms[key]) ? [] : [{
    label: key, before: JSON.stringify(previousCms[key], null, 2), after: JSON.stringify(revisedCms[key], null, 2),
  }]);
  res.json({ items: [...list('content', websiteSections), ...list('plans', plans.map(({ id, name }) => ({ id, label: name, fields: planFields }))), ...cmsChanges] });
}

async function editWebsite(req, callback) {
  return withRegistrationTransaction(async (session) => {
    if (!await Staff.exists({ _id: req.staff._id, enabled: true, role: 'superadmin' }).session(session)) {
      throw new HttpError(403, 'Only an active super admin can manage the website.');
    }
    const saved = await Website.findById(siteId).session(session) ?? new Website({ _id: siteId, version: 0, revision: 0 });
    if (!Number.isSafeInteger(req.body?.revision) || req.body.revision !== saved.revision) throw stale();
    const output = await callback(saved, session);
    saved.revision += 1;
    await saved.save({ session });
    return output;
  }, { required: true });
}

export async function saveWebsiteDraft(req, res, audit) {
  const draft = websiteFields(req.body?.draft);
  const references = assetRefs(draft.cms);
  const assets = references.length ? await CmsAsset.find({ _id: { $in: references } }).select('mime').lean() : [];
  if (assets.length !== references.length) {
    throw new HttpError(400, 'One or more referenced assets could not be found.');
  }
  const types = new Map(assets.map(({ _id, mime }) => [String(_id), mime]));
  const { headingFontAsset, bodyFontAsset } = draft.cms.branding;
  if ([headingFontAsset, bodyFontAsset].some((id) => id && types.get(id) !== 'font/woff2')) throw new HttpError(400, 'Choose a WOFF2 asset for custom typography.');
  if (draft.cms.design.blocks.some(({ image }) => image && !types.get(image)?.startsWith('image/'))) throw new HttpError(400, 'Choose an image asset for canvas elements.');
  if (Buffer.byteLength(JSON.stringify(draft)) > 650_000) throw new HttpError(413, 'This draft is too large to publish.');

  await editWebsite(req, async (saved, session) => {
    saved.draft = draft;
    saved.savedAt = new Date();
    saved.savedBy = req.staff.name;
    await audit(req, 'website.draft-saved', siteId, null, { revision: saved.revision + 1 }, session);
  });
  res.sendStatus(204);
}

export async function publishWebsite(req, res, audit) {
  try {
    const staff = await verifyStaffCredentials(req.staff.email, req.body);
    if (!allowed(staff, 'website')) throw new HttpError(403, 'Only a super admin can publish website changes.');
  } catch (failure) {
    if (failure.status === 401) throw new HttpError(403, failure.message, 'STAFF_REAUTH_REQUIRED');
    throw failure;
  }
  const restore = req.body?.restoreVersion;
  if (restore !== undefined && (!Number.isSafeInteger(restore) || restore < 0)) {
    throw new HttpError(400, 'Choose a published version to restore.');
  }
  const schedule = req.body?.publishAt;
  const publishAt = typeof schedule === 'string' && schedule ? new Date(schedule) : null;
  if (publishAt && (!Number.isFinite(+publishAt) || +publishAt < Date.now() + 15_000)) {
    throw new HttpError(400, 'Schedule publishing at least 15 seconds in the future.');
  }
  const result = await editWebsite(req, async (saved, session) => {
    if (req.body.cancelSchedule === true) {
      if (!saved.scheduled) throw new HttpError(409, 'There is no scheduled publication.');
      await audit(req, 'website.schedule-cancelled', siteId, { at: saved.scheduled.at }, null, session);
      saved.scheduled = undefined;
      return { version: saved.version };
    }
    if (saved.scheduled) throw new HttpError(409, 'Cancel the scheduled publication before publishing another version.');
    let snapshot = saved.draft;
    if (restore === 0) snapshot = defaultWebsite;
    if (restore > 0) {
      snapshot = (await WebsiteVersion.findOne({ version: restore }).session(session).lean())?.snapshot;
      if (!snapshot) throw new HttpError(404, 'Published version no longer exists.');
    }
    if (!snapshot) throw new HttpError(409, 'Save a website draft before publishing.');
    const changed = websiteFields(snapshot);
    if (publishAt) {
      if (restore !== undefined) throw new HttpError(400, 'Restore the selected version immediately.');
      saved.scheduled = { at: publishAt, actor: req.staff.name, staff: req.staff._id, reason: req.reason, requestId: req.requestId, snapshot: changed };
      await audit(req, 'website.scheduled', siteId, null, { at: publishAt }, session);
      return { scheduledAt: publishAt };
    }
    const published = await publishSnapshot(saved, changed, { id: req.staff._id, name: req.staff.name, reason: req.reason, requestId: req.requestId },
      session, saved.live ?? defaultWebsite, restore);
    if (restore === undefined) saved.draft = undefined;
    return published;
  });
  res.json(result);
}

export async function websiteDraftPreview(_req, res) {
  const website = await Website.findById(siteId).select('draft live version').lean();
  const snapshot = website?.draft ?? website?.live ?? defaultWebsite;
  res.json({ ...snapshot, cms: mergeCms(snapshot.cms), version: website?.version ?? 0 });
}

export async function websitePreviewCredentials(req, res) {
  if (!previewEnabled() || req.staff.email !== 'preview.superadmin@burnrate.invalid') throw new HttpError(404, 'Preview credentials are unavailable.');
  const account = await Staff.findById(req.staff._id).select('+totpSecret lastTotpStep').lean();
  const step = Math.floor(Date.now() / 30_000);
  if (account.lastTotpStep >= step) throw new HttpError(409, 'Wait for the next authenticator code before publishing another version.');
  res.json({ password: process.env.ADMIN_PREVIEW_PASSWORD, code: totp(unseal(account.totpSecret, `admin-totp:${req.staff.email}`), step) });
}
