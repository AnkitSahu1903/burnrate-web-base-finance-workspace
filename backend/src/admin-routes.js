import express from 'express';
import { randomBytes } from 'node:crypto';
import { staffCancelSubscription, subscriptionDetails, subscriptionDirectory } from './admin-commercial.js';
import { changeStaffPassword, reauthenticate, revokeSession, securityOverview } from './admin-security.js';
import { collectTraffic, submitLead, listLeads, leadDetail, updateLead, exportLeads, websiteAnalytics, listAssets, serveAsset, uploadAsset, legalConsentState, changeLegalConsent } from './website-operations.js';
import { Website } from './admin-models.js';
import { publicSite, siteId } from './site-content.js';
import { defaultWebsite } from '../../shared/website.js';
import { mergeCms } from '../../shared/cms.js';
import { acceptStaffInvite, editStaffProfile, inviteSetup, listStaffInvites, revokeStaffInvite, sendStaffInvite, staffPhoto } from './admin-staff.js';
import { getWebsite, publishWebsite, saveWebsiteDraft, websiteChanges, websitePreviewCredentials } from './admin-website.js';
import mongoose from 'mongoose';
import { adminEnabled, permitStaff, previewEnabled, requireStaff, staffLogin, staffLogout, staffView, singleMaster, startStaffSession, verifyStaffAuthenticator, verifyStaffEmail } from './admin-auth.js';
import { supabaseStaffMfaEnabled } from './supabase-auth.js';
import { Incident, Occurrence, PlatformSetting, PromoCampaign, Staff, StaffAudit, SupportNote } from './admin-models.js';
import { adminActivity, adminBilling, adminCampaigns, adminDirectory, adminIncidents, adminOverview, adminPaymentDetails, adminWorkspace, billingScope, companyFields, pages } from './admin-queries.js';
import { campaignFields, campaignStatus, promoRule, quotePromo } from './admin-promotions.js';
import { platformSettings } from './admin-settings.js';
import { captureIncident, clientSignals, recordActivity } from './admin-telemetry.js';
import { billingConfig, billingMode, checkoutSelection, currentTerms, pricingConfig } from './billing-config.js';
import { BillingMandate, BillingNotification, BillingPayment, BillingSubscription, BillingUpgrade } from './billing-models.js';
import { retryCharge } from './billing-lifecycle.js';
import { reconcileUpgrade } from './billing-upgrades.js';
import { deliverLink, digest, mailState, token, tokenExpiry } from './auth.js';
import { withRegistrationTransaction } from './database.js';
import { Company, EmailDelivery, PendingSignup, Session, User } from './models.js';
import { HttpError, choice, string } from './validation.js';

const day = 86_400_000;
const missing = () => new HttpError(404, 'Record not found.');
const conflict = (message) => new HttpError(409, message);
const validId = (value) => {
  if (!mongoose.isObjectIdOrHexString(value)) throw missing();
  return value;
};
const same = (value, other) => String(value) === String(other);

async function audit(req, action, target, before, after, session) {
  await StaffAudit.create([{ staff: req.staff._id, actor: req.staff.name, action, target: String(target), reason: req.reason,
    before, after, requestId: req.requestId, at: new Date() }], { session });
}

function withReason(req) {
  req.reason = string(req.body?.reason, 'Reason', 480, 4);
}

async function change(req, callback) {
  withReason(req);
  return withRegistrationTransaction(callback);
}

async function lookupWorkspace(id, session = null) {
  const company = await Company.findOne({ _id: validId(id), demo: { $ne: true } }).select(companyFields).session(session).lean();
  if (!company) throw missing();
  return company;
}

async function lookupPayment(req) {
  const kind = choice(req.params.kind, ['checkout', 'renewal'], 'payment type');
  const filter = { _id: validId(req.params.id) };
  const payment = kind === 'checkout' ? await BillingUpgrade.findOne({ ...filter, ...billingScope() }).lean() : await BillingPayment.findOne(filter).lean();
  if (!payment || (kind === 'renewal' && !await BillingMandate.exists({ _id: payment.mandate, ...billingScope() }))) throw missing();
  const company = await lookupWorkspace(payment.company);
  return { payment, kind, company };
}

function localRequest(req, origin) {
  if (!previewEnabled()) return false;
  const loopback = ['127.0.0.1', 'localhost', '[::1]'];
  return loopback.includes(new URL(origin(req)).hostname) &&
    ['127.0.0.1', '::ffff:127.0.0.1', '::1'].includes(req.socket.remoteAddress);
}

async function resend(req, res, origin) {
  withReason(req);
  const type = choice(req.params.type, ['user', 'signup'], 'recipient type');
  const model = type === 'signup' ? PendingSignup : User;
  const record = await model.findById(validId(req.params.id)).select('+tokenHash +password email company verified tokenExpires expiresAt trial').lean();
  if (!record || record.verified || (type === 'signup' && !(record.expiresAt > new Date()))) throw missing();
  if (record.company) await lookupWorkspace(record.company);
  if (await EmailDelivery.exists({ recipient: record.email, kind: { $in: ['invitation', 'verification'] }, createdAt: { $gte: new Date(Date.now() - 60_000) } })) {
    throw conflict('An email was sent recently. Wait one minute before trying again.');
  }
  const action = type === 'signup' ? record.trial?.plan ? 'verify-trial' : 'verify' : record.password ? 'verify' : 'invite';
  if (previewEnabled()) {
    await EmailDelivery.create({ recipient: record.email, company: record.company, kind: action === 'invite' ? 'invitation' : 'verification', status: 'accepted' });
    await audit(req, 'email.preview', record._id);
    return res.json({ message: 'Sample delivery recorded.' });
  }
  if (!mailState().mail) throw new HttpError(503, 'Email delivery is unavailable.');
  const value = token();
  const expires = type === 'signup' ? { expiresAt: tokenExpiry() } : { tokenExpires: tokenExpiry() };
  const result = await model.updateOne({ _id: record._id, tokenHash: record.tokenHash ?? null, ...(type === 'user' && { verified: false }) },
    { $set: { tokenHash: digest(value), ...expires } });
  if (!result.modifiedCount) throw conflict('The verification request changed. Try again.');
  await audit(req, 'email.requested', record._id, null, { action });
  const sent = await deliverLink({ email: record.email, action, value, appOrigin: origin(req), company: record.company });
  if (!sent.delivered) throw new HttpError(502, 'The email provider did not accept the resend.');
  return res.json({ message: 'Email accepted by the delivery provider.' });
}

export function registerAdminRoutes(api, { wrap, limit, origin, accountAuth, hostedAdmin }) {
  const adminAvailable = () => hostedAdmin || adminEnabled();
  api.get('/website/assets/:id', wrap(serveAsset));
  api.post('/website/events', limit(60_000, 180), wrap(collectTraffic));
  api.post('/website/contact', limit(15 * 60_000, 8), wrap(submitLead));
  api.get('/website/legal/consent', accountAuth, wrap(legalConsentState));
  api.post('/website/legal/consent', accountAuth, limit(60_000, 20), wrap(changeLegalConsent));
  const admin = express.Router();
  api.use('/admin', admin);
  admin.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  admin.use((_req, _res, next) => adminAvailable() ? next() : next(missing()));
  const authLimit = limit(15 * 60_000, 12);
  const credentialLimit = limit(15 * 60_000, 8);
  const changes = limit(60_000, 45, (req) => String(req.staff?._id));
  const get = (path, capability, handler) => admin.get(path, permitStaff(capability), wrap(handler));
  const post = (path, capability, handler) => admin.post(path, permitStaff(capability), changes, wrap(handler));

  admin.get('/options', (req, res) => res.json({ preview: !supabaseStaffMfaEnabled() && localRequest(req, origin), singleMaster: singleMaster() }));
  admin.post('/session', authLimit, wrap(staffLogin));
  admin.post('/mfa/email', authLimit, wrap(verifyStaffEmail));
  admin.post('/mfa/authenticator', authLimit, wrap(verifyStaffAuthenticator));
  admin.post('/invite/setup', limit(15 * 60_000, 30), wrap(inviteSetup));
  admin.post('/invite/accept', credentialLimit, wrap(acceptStaffInvite));
  admin.post('/preview-session', authLimit, wrap(async (req, res) => {
    if (!localRequest(req, origin)) throw missing();
    const role = choice(req.body?.role ?? (singleMaster() ? 'superadmin' : 'administrator'), ['superadmin', 'administrator', 'reviewer', 'support', 'billing', 'engineering'], 'preview role');
    const staff = await Staff.findOne({ email: `preview.${role}@burnrate.invalid`, enabled: true }).lean();
    if (!staff) throw missing();
    return startStaffSession(req, res, staff);
  }));
  admin.use(wrap(requireStaff));
  admin.get('/session', (req, res) => res.json({ ...staffView(req.staff), preview: localRequest(req, origin) }));
  admin.post('/logout', wrap(staffLogout));
  admin.patch('/profile', changes, wrap(editStaffProfile));
  admin.get('/profile/photo', wrap(staffPhoto));
  get('/security', 'security', securityOverview);
  admin.post('/security/session/:id/revoke', permitStaff('security'), credentialLimit, wrap((req, res) => revokeSession(req, res, audit)));
  admin.post('/security/password', permitStaff('security'), credentialLimit, wrap((req, res) => changeStaffPassword(req, res, audit)));
  get('/staff', 'invitations', listStaffInvites);
  post('/staff/invitations', 'invitations', async (req, res) => {
    req.reason = 'Access invitation issued';
    await sendStaffInvite(req, res, origin, audit);
  });
  post('/staff/invitations/:id/revoke', 'invitations', async (req, res) => {
    req.reason = 'Access invitation revoked';
    await revokeStaffInvite(req, res, audit);
  });
  get('/website', 'website', getWebsite);
  get('/website/preview', 'website', async (_req, res) => {
    const saved = await Website.findById(siteId).select('draft live version').lean();
    const source = saved?.draft ?? saved?.live ?? defaultWebsite;
    res.json({ ...source, cms: mergeCms(source.cms), version: saved?.version ?? 0 });
  });
  get('/website/backup', 'website', async (req, res) => {
    const site = await publicSite();
    await audit(req, 'website.backup-downloaded', siteId, null, { version: site.version });
    res.attachment(`burnrate-website-v${site.version}.json`).json(site);
  });
  get('/website/assets', 'website', listAssets);
  get('/website/assets/:id', 'website', serveAsset);
  admin.post('/website/assets', permitStaff('website'), changes, express.raw({ type: 'application/octet-stream', limit: '6mb' }),
    wrap((req, res) => uploadAsset(req, res, audit)));
  get('/leads', 'leads', listLeads);
  get('/leads/export', 'leads', (req, res) => exportLeads(req, res, audit));
  get('/leads/:id', 'leads', leadDetail);
  post('/leads/:id', 'leads', (req, res) => updateLead(req, res, audit));
  get('/website/analytics', 'website-analytics', websiteAnalytics);
  get('/website/versions/:version', 'website', websiteChanges);
  get('/website/preview-auth', 'website', websitePreviewCredentials);
  post('/website/draft', 'website', async (req, res) => {
    withReason(req);
    await saveWebsiteDraft(req, res, audit);
  });
  admin.post('/website/publish', permitStaff('website'), credentialLimit, wrap(async (req, res) => {
    withReason(req);
    await publishWebsite(req, res, audit);
  }));
  admin.get('/overview', wrap(async (req, res) => res.json(await adminOverview(req))));
  get('/directory', 'directory', async (req, res) => res.json(await adminDirectory(req.query)));
  get('/workspaces/:id', 'directory', async (req, res) => res.json(await adminWorkspace(await lookupWorkspace(req.params.id), req.staff)));
  get('/activity', 'activity', async (req, res) => res.json(await adminActivity(req.query)));
  get('/subscriptions', 'billing', subscriptionDirectory);
  get('/subscriptions/:id', 'billing', subscriptionDetails);
  admin.post('/subscriptions/:id/cancel', permitStaff('billing'), credentialLimit, wrap(async (req, res) => {
    withReason(req);
    await staffCancelSubscription(req, res, audit);
  }));
  get('/billing', 'billing', async (req, res) => res.json(await adminBilling(req.query)));
  get('/billing/:kind/:id', 'billing', async (req, res) => {
    const { payment, kind } = await lookupPayment(req);
    res.json(await adminPaymentDetails(payment, kind));
  });
  get('/promotions', 'promotions', async (_req, res) => {
    const { campaigns, usage } = await adminCampaigns();
    return res.json({ taxBps: billingConfig().taxBps, mode: billingMode(), items: campaigns.map((campaign) =>
      ({ ...campaign, state: campaignStatus(campaign), usage: usage.find(({ _id }) => same(_id, campaign._id)) })) });
  });
  get('/incidents', 'incidents', async (req, res) => res.json(await adminIncidents(req.query)));
  get('/incidents/:id', 'incidents', async (req, res) => {
    const item = await Incident.findById(validId(req.params.id)).lean();
    if (!item) throw missing();
    const events = await Occurrence.find({ incident: item._id }).sort({ at: -1 }).limit(30).lean();
    res.json({ item, events });
  });
  get('/settings', 'settings', async (_req, res) => {
    const saved = await PlatformSetting.find({ _id: { $in: Object.keys(platformSettings) } }).lean();
    res.json(Object.entries(platformSettings).map(([key, details]) => ({
      key, ...details, enabled: true, ...saved.find(({ _id }) => _id === key),
    })));
  });
  get('/audit', 'audit', async (req, res) => {
    const page = pages(req.query.page);
    const [items, total] = await Promise.all([StaffAudit.find().sort({ at: -1, _id: -1 }).skip((page - 1) * 25).limit(25).lean(), StaffAudit.countDocuments()]);
    res.json({ items, total, size: 25, page });
  });

  post('/promotions/quote', 'promotions', async (req, res) => {
    const config = await pricingConfig();
    const regular = currentTerms(checkoutSelection(req.body?.selection), config);
    const max = req.body?.maximumPaise;
    if (max != null && (!Number.isSafeInteger(max) || max < 1)) throw new HttpError(400, 'Use a valid maximum discount.');
    const { terms, promo } = quotePromo(regular, config.taxBps, { ...promoRule(req.body ?? {}), maximumPaise: max });
    res.json({ subtotal: regular.baseCents, discount: promo.discountCents, tax: terms.taxCents, total: terms.amountCents });
  });
  post('/promotions', 'promotions', async (req, res) => {
    const input = req.body ?? {};
    const fields = campaignFields({ ...input, code: input.code || `BR-${randomBytes(6).toString('hex').toUpperCase()}` });
    const campaign = await change(req, async (session) => {
      const [item] = await PromoCampaign.create([{ ...fields, mode: billingMode() }], { session });
      await audit(req, 'promotion.created', item.code, null, fields, session);
      return item;
    });
    res.status(201).json(campaign);
  });
  get('/promotions/:id', 'promotions', async (req, res) => {
    const item = await PromoCampaign.findOne({ _id: validId(req.params.id), mode: billingMode() }).lean();
    if (!item) throw missing();
    res.json(item);
  });
  post('/promotions/:id/edit', 'promotions', async (req, res) => {
    const result = await change(req, async (session) => {
      const item = await PromoCampaign.findOne({ _id: validId(req.params.id), mode: billingMode() }).session(session);
      if (!item) throw missing();
      if (!['paused', 'draft'].includes(item.status)) throw conflict('Pause this promotion before editing its rules.');
      const { status, ...fields } = campaignFields({ ...req.body, code: item.code });
      const before = item.toObject();
      item.set({ percent: undefined, amountPaise: undefined, ...fields });
      item.revision += 1;
      await item.save({ session });
      await audit(req, 'promotion.updated', item.code, before, item.toObject(), session);
      return { code: item.code };
    });
    res.json(result);
  });
  post('/promotions/:id/state', 'promotions', async (req, res) => {
    const status = choice(req.body?.status, ['active', 'paused', 'archived'], 'campaign state');
    const item = await change(req, async (session) => {
      const campaign = await PromoCampaign.findOne({ _id: validId(req.params.id), mode: billingMode() }).session(session);
      if (!campaign) throw missing();
      if (status !== 'archived' && ['expired', 'archived'].includes(campaignStatus(campaign))) throw conflict('This campaign has expired.');
      if (campaign.status === status) return campaign;
      const before = campaign.status;
      campaign.status = status;
      await campaign.save({ session });
      await audit(req, `promotion.${status === 'active' ? 'activated' : status}`, campaign.code, { status: before }, { status }, session);
      return campaign;
    });
    res.json(item);
  });
  post('/workspaces/:id/notes', 'support', async (req, res) => {
    const content = string(req.body?.text, 'Note', 600);
    req.reason = 'Support note added';
    const note = await withRegistrationTransaction(async (session) => {
      const company = await lookupWorkspace(req.params.id, session);
      const [record] = await SupportNote.create([{ company: company._id, staff: req.staff._id, author: req.staff.name, text: content, at: new Date() }], { session });
      await audit(req, 'support.note-added', company._id, null, { note: String(record._id) }, session);
      return record;
    });
    res.status(201).json(note);
  });
  post('/workspaces/:id/access', 'support', async (req, res) => {
    const status = choice(req.body?.status, ['restrict', 'restore'], 'access action');
    await change(req, async (session) => {
      const company = await lookupWorkspace(req.params.id, session);
      if (Boolean(company.adminRestrictedAt) === (status === 'restrict')) return;
      await Company.updateOne({ _id: company._id }, status === 'restrict' ? { $set: { adminRestrictedAt: new Date() } } :
        { $unset: { adminRestrictedAt: '' } }, { session });
      await audit(req, `workspace.${status}`, company._id, { restricted: Boolean(company.adminRestrictedAt) }, { restricted: status === 'restrict' }, session);
    });
    res.sendStatus(204);
  });
  post('/workspaces/:id/trial', 'billing', async (req, res) => {
    const endsAt = typeof req.body?.endsAt === 'string' ? new Date(req.body.endsAt) : new Date(NaN);
    const now = new Date();
    if (!(endsAt > now) || +endsAt > +now + 14 * day) throw new HttpError(400, 'Choose a trial end within the next 14 days.');
    await change(req, async (session) => {
      const company = await lookupWorkspace(req.params.id, session);
      const subscription = await BillingSubscription.findOne({ ...billingScope(), company: company.billingRoot ?? company._id,
        status: 'trialing', paidThrough: null, mandate: null, pendingMandate: null }).session(session);
      if (!subscription || !(endsAt > subscription.trialEnd)) throw conflict('Choose a later date for a trial without a payment mandate.');
      const previous = subscription.trialEnd;
      subscription.trialEnd = endsAt;
      await subscription.save({ session });
      for (const [type, days] of [['ending', 3], ['last-day', 1], ['expired', 0]]) {
        await BillingNotification.updateMany({ subscription: subscription._id, type, sentAt: null, skippedAt: null, leaseUntil: null },
          { $set: { dueAt: new Date(Math.max(+now, +endsAt - days * day)) } }, { session });
      }
      await audit(req, 'trial.extended', company._id, { endsAt: previous }, { endsAt }, session);
    });
    res.sendStatus(204);
  });
  post('/users/:id/access', 'support', async (req, res) => {
    const status = choice(req.body?.status, ['revoke-sessions', 'suspend', 'restore'], 'access action');
    await change(req, async (session) => {
      const user = await User.findOne({ _id: validId(req.params.id), expiresAt: null, verified: true }).session(session);
      if (!user) throw missing();
      const wasSuspended = Boolean(user.adminSuspendedAt);
      if (status !== 'revoke-sessions' && wasSuspended === (status === 'suspend')) return;
      if (status !== 'restore') {
        user.passwordVersion = (user.passwordVersion ?? 0) + 1;
        await Session.deleteMany({ user: user._id }, { session });
      }
      if (status !== 'revoke-sessions') user.adminSuspendedAt = status === 'suspend' ? new Date() : undefined;
      await user.save({ session });
      await audit(req, `user.${status}`, user._id, { suspended: wasSuspended }, { suspended: Boolean(user.adminSuspendedAt) }, session);
    });
    res.sendStatus(204);
  });
  post('/email/:type/:id/resend', 'support', (req, res) => resend(req, res, origin));

  post('/billing/:kind/:id/reconcile', 'billing', async (req, res) => {
    withReason(req);
    const { payment, kind, company } = await lookupPayment(req);
    if (previewEnabled()) {
      await audit(req, 'billing.preview-check', payment._id, { status: payment.status }, { status: payment.status });
      return res.json({ status: payment.status, message: 'Sample payment checked in the preview database.' });
    }
    if (kind === 'checkout') {
      await audit(req, 'billing.gateway-check-requested', payment._id, { status: payment.status });
      const result = await reconcileUpgrade(payment);
      await audit(req, 'billing.gateway-checked', payment._id, { status: payment.status }, { status: result.status });
      return res.json(result);
    }
    if (payment.status !== 'failed') throw conflict('Only a confirmed failed renewal can be retried.');
    await audit(req, 'billing.renewal-retry-requested', payment._id, { status: payment.status });
    await retryCharge({ _id: company.owner }, company, new Date(), payment._id);
    res.json({ status: 'queued', message: 'The worker will retry the confirmed failed renewal.' });
  });
  post('/incidents/:id/state', 'incidents', async (req, res) => {
    const status = choice(req.body?.status, ['acknowledged', 'resolved'], 'incident state');
    await change(req, async (session) => {
      const item = await Incident.findById(validId(req.params.id)).session(session);
      if (!item) throw missing();
      if (item.status === status) return;
      if (item.status === 'resolved') throw conflict('This issue was already resolved. Refresh to view its latest status.');
      const before = item.status;
      item.status = status;
      await item.save({ session });
      await audit(req, `incident.${status}`, item._id, { status: before }, { status }, session);
    });
    res.sendStatus(204);
  });
  admin.post('/settings/:key/master', permitStaff('settings'), credentialLimit, wrap(async (req, res) => {
    const key = req.params.key;
    if (!singleMaster() || req.staff.role !== 'superadmin' || !Object.hasOwn(platformSettings, key)) throw missing();
    if (typeof req.body?.enabled !== 'boolean') throw new HttpError(400, 'Choose a feature state.');
    await reauthenticate(req);
    await change(req, async (session) => {
      const previous = await PlatformSetting.findById(key).session(session);
      await PlatformSetting.updateOne({ _id: key }, { $set: { enabled: req.body.enabled }, $unset: { pending: '' } }, { upsert: true, session });
      await audit(req, 'setting.master-updated', key, { enabled: previous?.enabled ?? true }, { enabled: req.body.enabled }, session);
    });
    res.sendStatus(204);
  }));
  post('/settings/:key', 'settings', async (req, res) => {
    if (singleMaster()) throw new HttpError(409, 'Use the master administrator verification flow.');
    const { key } = req.params;
    if (!Object.hasOwn(platformSettings, key)) throw missing();
    const action = choice(req.body?.action, ['request', 'approve', 'cancel'], 'settings action');
    await change(req, async (session) => {
      const saved = await PlatformSetting.findById(key).session(session) ?? new PlatformSetting({ _id: key, enabled: true });
      const before = saved.toObject();
      if (action === 'request') {
        if (saved.pending?.staff) throw conflict('Resolve the pending approval first.');
        if (typeof req.body.enabled !== 'boolean' || req.body.enabled === saved.enabled) throw conflict('Choose a change to the current state.');
        saved.pending = { staff: req.staff._id, name: req.staff.name, enabled: req.body.enabled, reason: req.reason, at: new Date() };
      } else {
        if (!saved.pending?.staff) throw conflict('There is no pending change.');
        if (action === 'approve') {
          if (same(saved.pending.staff, req.staff._id)) throw conflict('Another administrator must approve this change.');
          saved.enabled = saved.pending.enabled;
        }
        saved.pending = undefined;
      }
      await saved.save({ session });
      await audit(req, `setting.${action}`, key, { enabled: before.enabled, pending: before.pending }, { enabled: saved.enabled, pending: saved.pending }, session);
    });
    res.sendStatus(204);
  });

  api.post('/telemetry/client', limit(60_000, 15), accountAuth, wrap(async (req, res) => {
    if (!adminAvailable() || req.company?.demo) return res.sendStatus(204);
    const code = req.body?.code;
    if (typeof code !== 'string' || !Object.hasOwn(clientSignals, code)) throw new HttpError(400, 'Unknown client signal.');
    const version = typeof req.body?.version === 'string' && /^[\w.-]{1,40}$/.test(req.body.version) ? req.body.version : undefined;
    const signal = clientSignals[code];
    recordActivity({ type: signal.title, outcome: 'failed', user: req.user._id, company: req.company?._id });
    await captureIncident({ ...signal, code, company: req.company?._id, requestId: req.requestId, appVersion: version });
    res.sendStatus(204);
  }));
}
