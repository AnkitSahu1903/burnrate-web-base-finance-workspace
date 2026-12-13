import { legalVersion } from './auth-legal.js';
import { cmsObject, cmsStorageEnabled, mirrorCmsObject } from './supabase-storage.js';
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { leadStates, leadFields, publicPages } from '../../shared/cms.js';
import { CmsAsset, ContactLead, LegalAcceptance, WebsiteTraffic } from './cms-models.js';
import { siteForVisitors, publicSite } from './site-content.js';
import { assetRefs } from './cms-validation.js';
import { HttpError, choice, emailAddress, phoneNumber, string } from './validation.js';
import { mailState, sendMail } from './auth.js';
import { withRegistrationTransaction } from './database.js';
import { captureIncident } from './admin-telemetry.js';

const day = 86_400_000;
const missing = () => new HttpError(404, 'Record not found.');
const id = (value) => {
  if (!mongoose.isObjectIdOrHexString(value)) throw missing();
  return value;
};
const hash = (value) => createHash('sha256').update(value).digest('hex');
const expires = (date, days) => new Date(+date + days * day);
const queryPage = (value) => Math.min(2000, Math.max(1, Number.parseInt(value, 10) || 1));
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function submitLead(req, res) {
  const site = await siteForVisitors();
  const { contact, technical } = site.cms;
  if (technical.maintenance && (!technical.startsAt || Date.parse(technical.startsAt) <= Date.now()) &&
      (!technical.endsAt || Date.parse(technical.endsAt) > Date.now())) {
    throw new HttpError(503, 'The contact form is temporarily unavailable.', 'SITE_MAINTENANCE');
  }
  if (!contact.enabled) throw missing();
  const input = req.body ?? {};
  if (input.website) return res.status(201).json({ message: contact.success });
  if (input.consent !== undefined && input.consent !== true) {
    throw new HttpError(400, 'Confirm consent before sending your enquiry.');
  }
  const values = {};
  for (const { key, label, enabled, required } of contact.fields) {
    if (!enabled || !leadFields.some((field) => field.key === key)) continue;
    const value = string(input[key], label, key === 'message' ? 5000 : 254, required ? 1 : 0);
    values[key] = key === 'email' ? emailAddress(value) : key === 'phone' && value ? phoneNumber(value) : value;
  }
  const category = input.category === undefined ? 'Uncategorized' : choice(input.category, contact.categories, 'enquiry category');
  const date = new Date();
  const requestKey = typeof input.requestKey === 'string' && /^[a-f\d-]{36}$/i.test(input.requestKey) ? input.requestKey : null;
  const dedupe = hash(JSON.stringify([values.email, values.subject, values.message, requestKey ?? Math.floor(+date / (5 * 60_000))]));
  let saved = false;
  try {
    const record = await ContactLead.create({ ...values, category, source: 'Contact page',
      ...(input.consent === true && { consent: contact.consent, consentAt: date }),
      dedupe, expiresAt: expires(date, 365), history: [{ action: 'new', at: date }] });
    saved = Boolean(record);
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  if (saved && mailState().mail) {
    const config = (await publicSite()).cms.contact;
    const messages = [
      ...(config.acknowledge ? [[values.email, 'BurnRate received your enquiry', contact.success]] : []),
      ...(config.notifyEmail ? [[config.notifyEmail, 'New BurnRate enquiry', 'Open Contact Forms & Leads in BurnRate Admin to review the enquiry.']] : []),
    ];
    for (const [email, subject, content] of messages) {
      void sendMail(email, subject, content, { kind: 'contact-enquiry' }).catch(() =>
        captureIncident({ area: 'Contact', code: 'enquiry-email-failed', title: 'Contact notification failed', requestId: req.requestId }));
    }
  }
  res.status(saved ? 201 : 200).json({ message: contact.success, created: saved });
}

function leadCriteria(query) {
  const days = Number(query.days);
  return {
    search: typeof query.q === 'string' ? query.q.trim().slice(0, 90) : '',
    status: leadStates.includes(query.state) ? query.state : null,
    from: [7, 30, 90, 365].includes(days) ? new Date(Date.now() - day * days) : null,
  };
}

export async function listLeads(req, res) {
  const { search, status, from } = leadCriteria(req.query);
  const page = queryPage(req.query.page);
  const direction = req.query.sort === 'oldest' ? 'asc nulls first' : 'desc nulls last';
  const { rows: [{ items, total }] } = await mongoose.connection.pool.query(`
    with matching as not materialized (
      select id, name, email, company, subject, message, category, status, created_at
      from burnrate.contact_leads
      where (expires_at is null or expires_at > statement_timestamp())
        and ($1::text is null or status = $1)
        and ($2::timestamptz is null or created_at >= $2)
        and ($3::text = '' or strpos(lower(name), lower($3)) > 0 or strpos(lower(email), lower($3)) > 0
          or strpos(lower(company), lower($3)) > 0 or strpos(lower(subject), lower($3)) > 0)
    )
    select (select count(*)::int from matching) as total,
      coalesce(json_agg(inbox order by "createdAt" ${direction}, "_id" ${direction}), '[]'::json) as items
    from (
      select id as "_id", name, email, company, subject, left(message, 180) as preview, category, status, created_at as "createdAt"
      from matching order by created_at ${direction}, id ${direction} limit 20 offset $4
    ) as inbox`, [status, from, search, (page - 1) * 20]);
  res.json({ items, total, page, size: 20 });
}

export async function leadDetail(req, res) {
  const item = await ContactLead.findById(id(req.params.id)).select('-dedupe').lean();
  if (!item) throw missing();
  res.json(item);
}

export async function updateLead(req, res, audit) {
  const { status, note, expectedStatus } = req.body ?? {};
  if (status == null && !note) throw new HttpError(400, 'Choose a status or add an internal note.');
  const next = status == null ? undefined : choice(status, leadStates, 'lead status');
  const memo = note == null ? undefined : string(note, 'Internal note', 1000);
  const expected = expectedStatus == null ? undefined : choice(expectedStatus, leadStates, 'expected enquiry status');
  const updated = await withRegistrationTransaction(async (session) => {
    const record = await ContactLead.findById(id(req.params.id)).session(session);
    if (!record) throw missing();
    const before = record.status;
    if (expected && before !== expected) throw new HttpError(409, 'The enquiry status changed. Review the latest status before updating.');
    record.status = next ?? before;
    record.history.push({ action: next ?? 'note', at: new Date(), actor: req.staff.name, note: memo });
    await record.save({ session });
    await audit(req, next ? 'lead.status-changed' : 'lead.note-added', record._id, { status: before }, { status: record.status, noteAdded: Boolean(memo) }, session);
    return { status: record.status };
  });
  res.json(updated);
}

const csvCell = (value) => typeof value === 'string' && (/^[=+@-]/.test(value.trimStart()) || /^[\r\t\n]/.test(value)) ? `'${value}` : value ?? '';
const csv = (rows, columns) => [columns, ...rows.map((row) => columns.map((key) => row[key]))]
  .map((row) => row.map((value) => `"${String(csvCell(value)).replaceAll('"', '""')}"`).join(',')).join('\r\n') + '\r\n';
export async function exportLeads(req, res, audit) {
  const { search, status, from } = leadCriteria(req.query);
  const regex = search ? new RegExp(escapeRegex(search), 'i') : null;
  const filters = { ...(status && { status }), ...(from && { createdAt: { $gte: from } }),
    ...(regex && { $or: [{ email: regex }, { name: regex }, { company: regex }, { subject: regex }] }) };
  const direction = req.query.sort === 'oldest' ? 1 : -1;
  const rows = await ContactLead.find(filters).sort({ createdAt: direction, _id: direction }).limit(2000)
    .select('name email company category subject status createdAt').lean();
  await audit(req, 'lead.exported', 'contact', null, { records: rows.length });
  const columns = ['name', 'email', 'company', 'category', 'subject', 'status', 'createdAt'];
  const formatted = rows.map((row) => Object.fromEntries(columns.map((key) =>
    [key, key === 'createdAt' ? row[key]?.toISOString() : row[key]])));
  res.attachment('burnrate-contact-enquiries.csv').type('text/csv').send(csv(formatted, columns));
}

const trafficTypes = ['view', 'cta', 'navigation', 'contact', 'impression', 'dismiss', 'engagement'];
const channels = ['Direct', 'Search', 'Social', 'Referral', 'Campaign'];
const deviceTypes = ['Desktop', 'Tablet', 'Mobile'];
const cleanPath = (value) => typeof value === 'string' && (/^\/(?:p|legal)\/[a-z0-9-]{1,80}$/.test(value) || publicPages.some(({ path }) => path === value));
export async function collectTraffic(req, res) {
  const input = req.body ?? {};
  if (input.consent !== true || !(await publicSite()).cms.technical.analytics) return res.sendStatus(204);
  const guid = (value) => typeof value === 'string' && /^[a-f\d-]{36}$/i.test(value);
  if (!guid(input.visitor) || !guid(input.visit) || !cleanPath(input.page)) throw new HttpError(400, 'Invalid website event.');
  const type = choice(input.type, trafficTypes, 'event type');
  const agent = req.get('user-agent') ?? '';
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox\//.test(agent) ? 'Firefox' :
    /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : 'Other';
  const system = /Android/.test(agent) ? 'Android' : /iPhone|iPad/.test(agent) ? 'iOS' :
    /Mac OS/.test(agent) ? 'macOS' : /Windows/.test(agent) ? 'Windows' : /Linux/.test(agent) ? 'Linux' : 'Other';
  const at = new Date();
  await WebsiteTraffic.create({ type, visitor: hash(input.visitor), visit: hash(input.visit), page: input.page, browser, system,
    device: deviceTypes.includes(input.device) ? input.device : 'Desktop', channel: channels.includes(input.channel) ? input.channel : 'Direct',
    item: typeof input.item === 'string' && /^[a-z0-9-]{1,80}$/.test(input.item) ? input.item : undefined,
    duration: type === 'engagement' && Number.isInteger(input.duration) ? Math.max(0, Math.min(7200, input.duration)) : undefined,
    at, expiresAt: expires(at, 180),
  });
  res.sendStatus(204);
}

export function analyticsRange(query) {
  const rangeDays = [7, 30, 90, 365].includes(Number(query.days)) ? Number(query.days) : 30;
  const parse = (value) => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  const from = parse(query.from);
  const until = parse(query.to);
  const end = until ? new Date(+until + day) : new Date();
  const start = from ?? new Date(+end - rangeDays * day);
  if (!Number.isFinite(+start) || !Number.isFinite(+end) || +end <= +start || +end - +start > 367 * day) {
    throw new HttpError(400, 'Choose a date range of up to one year.');
  }
  const period = ['day', 'week', 'month', 'year'].includes(query.period) ? query.period : 'day';
  return { start, end, period };
}

export async function websiteAnalytics(req, res) {
  const { start, end, period } = analyticsRange(req.query);
  const zone = (await publicSite()).cms.technical.timezone;
  const filters = { at: { $gte: start, $lt: end } };
  const count = (field) => [{ $group: { _id: field, count: { $sum: 1 } } }, { $sort: { count: -1, _id: 1 } }, { $limit: 18 }];
  const [results, visits, earlier] = await Promise.all([WebsiteTraffic.aggregate([
    { $match: filters },
    { $facet: {
      counts: count('$type'), popular: [{ $match: { type: 'view' } }, ...count('$page')],
      visitors: [{ $match: { type: 'view' } }, { $group: { _id: '$visitor' } }, { $count: 'count' }],
      devices: [{ $match: { type: 'view' } }, ...count('$device')],
      browsers: [{ $match: { type: 'view' } }, ...count('$browser')],
      systems: [{ $match: { type: 'view' } }, ...count('$system')],
      channels: [{ $match: { type: 'view' } }, ...count('$channel')],
      engagement: [{ $match: { type: 'engagement' } }, { $group: { _id: null, seconds: { $avg: '$duration' } } }],
      series: [{ $match: { type: 'view' } }, { $group: {
        _id: { $dateTrunc: { date: '$at', unit: period, timezone: zone, ...(period === 'week' && { startOfWeek: 'monday' }) } }, count: { $sum: 1 },
      } }, { $sort: { _id: 1 } }],
      announcements: [{ $match: { item: { $exists: true }, type: { $in: ['impression', 'cta', 'dismiss'] } } },
        { $group: { _id: { id: '$item', type: '$type' }, count: { $sum: 1 } } }],
    } },
  ]),
  WebsiteTraffic.aggregate([
    { $match: { ...filters, type: 'view' } }, { $sort: { at: 1, _id: 1 } },
    { $group: { _id: '$visit', views: { $sum: 1 }, entry: { $first: '$page' }, exit: { $last: '$page' } } },
    { $facet: { entry: count('$entry'), exit: count('$exit'), total: [{ $group: {
      _id: null, count: { $sum: 1 }, single: { $sum: { $cond: [{ $eq: ['$views', 1] }, 1, 0] } },
    } }] } },
  ]),
  WebsiteTraffic.countDocuments({ type: 'view', at: { $gte: new Date(+start - (+end - +start)), $lt: start } }),
  ]);
  const report = { ...results[0], visits };
  if (req.query.export === 'csv') return res.attachment('burnrate-website-analytics.csv').type('text/csv').send(csv(
    report.series.map(({ _id, count }) => ({ date: _id.toISOString(), views: count })), ['date', 'views']));
  res.json({ ...report, previousViews: earlier, start, end, period });
}

const signatures = {
  'image/png': (data) => data.length >= 33 && data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
  'image/jpeg': (data) => data.length >= 16 && data.subarray(0, 3).toString('hex') === 'ffd8ff' && data.subarray(-2).toString('hex') === 'ffd9',
  'image/webp': (data) => data.length >= 20 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP',
  'video/mp4': (data) => data.length >= 24 && data.toString('ascii', 4, 8) === 'ftyp',
  'application/pdf': (data) => data.length >= 24 && data.toString('ascii', 0, 5) === '%PDF-',
  'font/woff2': (data) => data.length >= 48 && data.toString('ascii', 0, 4) === 'wOF2' && data.readUInt32BE(8) === data.length,
};
export async function uploadAsset(req, res, audit) {
  const mime = choice(req.query.mime, Object.keys(signatures), 'media type');
  const bytes = req.body?.length;
  if (!Buffer.isBuffer(req.body) || bytes > 6_000_000 || !signatures[mime](req.body)) {
    throw new HttpError(400, 'Select a supported image, MP4, PDF, or WOFF2 file up to 6 MB.');
  }
  const filename = string(req.query.name, 'Filename', 110).replace(/[^a-zA-Z0-9._ -]/g, '-');
  const item = await CmsAsset.create({ filename, mime, bytes, data: req.body, staff: req.staff._id });
  await audit(req, 'website.asset-uploaded', item._id, null, { filename, mime, bytes });
  if (cmsStorageEnabled()) {
    try { await mirrorCmsObject(mongoose.connection.pool, { id: item.id, data: req.body, mime }); }
    catch { console.error('CMS asset is stored in the database. Supabase Storage mirroring failed.'); }
  }
  res.status(201).json({ id: item.id, filename, mime, bytes });
}

export async function listAssets(_req, res) {
  const { rows } = await mongoose.connection.pool.query(`
    select id as "_id", filename, mime, bytes, created_at as "createdAt"
    from burnrate.cms_assets order by created_at desc nulls last, id desc limit 150`);
  res.json(rows);
}
export async function serveAsset(req, res) {
  const key = id(req.params.id);
  if (!req.staff && !assetRefs((await siteForVisitors()).cms).includes(key)) throw missing();
  const item = await CmsAsset.findById(key).select('filename mime').lean();
  if (!item) throw missing();
  let data;
  if (cmsStorageEnabled()) {
    try { data = await cmsObject(mongoose.connection.pool, key); }
    catch { console.error('CMS Storage download failed. Using the database copy.'); }
  }
  if (!data) {
    const saved = await CmsAsset.findById(key).select('+data').lean();
    if (!saved?.data) throw missing();
    data = Buffer.isBuffer(saved.data) ? saved.data : Buffer.from(saved.data.buffer);
  }
  if (item.mime === 'application/pdf') res.attachment(item.filename);
  res.type(item.mime);
  if (item.mime === 'video/mp4') {
    res.set('Accept-Ranges', 'bytes');
    const range = req.range(data.length);
    if (range === -1) return res.status(416).set('Content-Range', `bytes */${data.length}`).end();
    if (!req.headers['if-range'] && range?.type === 'bytes' && range.length === 1) {
      const [{ start, end }] = range;
      return res.status(206).set('Content-Range', `bytes ${start}-${end}/${data.length}`).send(data.subarray(start, end + 1));
    }
  }
  res.send(data);
}

export async function legalConsentState(req, res) {
  const site = await siteForVisitors();
  const docs = site.cms.legal.filter((item) => item.acceptance).map((item) => ({
    id: item.id, title: item.title, version: legalVersion(item),
  }));
  const records = await LegalAcceptance.find({ user: req.user._id, evidence: null }).sort({ acceptedAt: -1 }).limit(300).lean();
  res.json(docs.map((doc) => ({ ...doc, accepted: Boolean(records.find((item) => item.document === doc.id && item.version === doc.version && !item.withdrawnAt)) })));
}
export async function changeLegalConsent(req, res) {
  const site = await siteForVisitors();
  const item = site.cms.legal.find(({ id }) => id === req.body?.document);
  if (!item?.acceptance) throw missing();
  const version = legalVersion(item);
  if (req.body.version !== version) throw new HttpError(409, 'The policy changed. Open the latest version before continuing.');
  const target = { user: req.user._id, document: item.id, version, withdrawnAt: null, evidence: null };
  if (req.body.accepted === false) {
    await LegalAcceptance.updateMany(target, { $set: { withdrawnAt: new Date() } });
  } else if (req.body.accepted === true) {
    await LegalAcceptance.updateOne(target, { $setOnInsert: { ...target, siteVersion: site.version, acceptedAt: new Date() } }, { upsert: true });
  } else throw new HttpError(400, 'Choose whether to accept this version.');
  res.sendStatus(204);
}
