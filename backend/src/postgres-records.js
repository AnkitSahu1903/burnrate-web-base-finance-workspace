import { createHash } from 'node:crypto';
import mongoose from 'mongoose';

const { BSON } = mongoose.mongo;
const { EJSON } = BSON;

export const collectionTables = new Map(Object.entries({
  companies: 'companies',
  users: 'users',
  pendingsignups: 'pending_signups',
  sessions: 'sessions',
  entries: 'entries',
  emaildeliveries: 'email_deliveries',
  googleflows: 'google_flows',
  integrations: 'integrations',
  bankreviews: 'bank_reviews',
  plannedpayments: 'planned_payments',
  savedscenarios: 'saved_scenarios',
  forecastsnapshots: 'forecast_snapshots',
  billingdrafts: 'billing_drafts',
  billingmandates: 'billing_mandates',
  billingsubscriptions: 'billing_subscriptions',
  billingupgrades: 'billing_upgrades',
  billingpayments: 'billing_payments',
  billingevents: 'billing_events',
  billingnotifications: 'billing_notifications',
  platformstaffs: 'platform_staff',
  platformsessions: 'platform_sessions',
  staffinvites: 'staff_invites',
  platformwebsites: 'platform_websites',
  platformwebsiteversions: 'platform_website_versions',
  promocampaigns: 'promo_campaigns',
  staffaudits: 'staff_audits',
  productactivities: 'product_activities',
  platformincidents: 'platform_incidents',
  incidentoccurrences: 'incident_occurrences',
  platformsettings: 'platform_settings',
  supportnotes: 'support_notes',
  serviceheartbeats: 'service_heartbeats',
  cmsassets: 'cms_assets',
  contactleads: 'contact_leads',
  websitetraffics: 'website_traffic',
  legalacceptances: 'legal_acceptances',
}));

function archiveRow(collection, kind, payload) {
  const sourceId = EJSON.serialize(payload._id, { relaxed: false });
  const id = createHash('sha256').update(JSON.stringify([collection, kind, sourceId])).digest('hex');
  return { id, collection, kind, payload: EJSON.serialize(payload, { relaxed: false }) };
}

function jsonValue(value) {
  if (value instanceof BSON.ObjectId) return value.toHexString();
  if (value instanceof Date) return value.toISOString();
  if (value instanceof BSON.Int32 || value instanceof BSON.Double) return jsonValue(value.value);
  if (value instanceof BSON.Long && !Number.isSafeInteger(value.toNumber())) return EJSON.serialize(value, { relaxed: false });
  if (value instanceof BSON.Long) return value.toNumber();
  if (value instanceof BSON.BSONValue || Buffer.isBuffer(value)) return EJSON.serialize(value, { relaxed: false });
  if (Array.isArray(value)) return value.map(jsonValue);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonValue(item)]));
  if (typeof value === 'number' && !Number.isFinite(value)) return EJSON.serialize(value, { relaxed: false });
  return value;
}

function columnValue(value, type) {
  if (value == null) return null;
  if (type === 'jsonb') return jsonValue(value);
  if (value instanceof BSON.Int32 || value instanceof BSON.Double) value = value.value;
  if (type === 'text' && value instanceof BSON.ObjectId) return value.toHexString();
  if (type === 'text' && typeof value === 'string') return value;
  if (type === 'uuid' && typeof value === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value)) return value;
  if (type === 'timestamp with time zone' && value instanceof Date) return value.toISOString();
  if (type === 'boolean' && typeof value === 'boolean') return value;
  if (type === 'bytea' && (value instanceof BSON.Binary || Buffer.isBuffer(value))) {
    const bytes = Buffer.isBuffer(value) ? value : value.value();
    return '\\x' + Buffer.from(bytes).toString('hex');
  }
  if (type === 'bigint' && value instanceof BSON.Long) return value.toString();
  if ((type === 'bigint' || type === 'integer') && Number.isSafeInteger(value)) return value;
  if (type === 'integer' && value instanceof BSON.Long && Number.isSafeInteger(value.toNumber())) return value.toNumber();
  if (type === 'double precision' && typeof value === 'number') return String(value);
  if (type === 'double precision' && value instanceof BSON.Long && Number.isSafeInteger(value.toNumber())) return value.toNumber();
  throw new Error(`Expected a value compatible with ${type}.`);
}

export function transformDocument(collection, document, columns) {
  if (!Object.hasOwn(document, '_id')) throw new Error(`Missing document ID in ${collection}.`);
  if (!collectionTables.has(collection)) return { archived: archiveRow(collection, 'legacy_collection', document) };
  if (document._id == null) throw new Error(`Missing application document ID in ${collection}.`);

  const row = {};
  const extras = {};
  for (const [field, value] of Object.entries(document)) {
    if (field === '__v' || (collection === 'plannedpayments' && field === 'cleared')) continue;
    const snake = field === '_id' ? 'id' : field.replace(/[A-Z]/g, (letter) => '_' + letter.toLowerCase());
    const column = columns.has(snake) ? snake : `${snake}_id`;
    if (!columns.has(column)) {
      Object.defineProperty(extras, field, { value, enumerable: true });
      continue;
    }
    if (Object.hasOwn(row, column)) throw new Error(`Multiple fields map to ${collection}.${column}.`);
    try {
      row[column] = columnValue(value, columns.get(column));
    } catch {
      throw new Error(`Unsupported value for ${collection}.${field} (${columns.get(column)}).`);
    }
  }

  if (collection === 'plannedpayments' && document.cleared != null && !Array.isArray(document.cleared)) {
    throw new Error('Expected an array for plannedpayments.cleared.');
  }
  const children = collection === 'plannedpayments' ? (document.cleared ?? []).map((item, position) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Invalid planned payment clearance.');
    if (Object.keys(item).some((field) => field !== 'date' && field !== 'transaction')) extras.cleared = document.cleared;
    return {
      id: `${row.id}:${position}`,
      company_id: row.company_id,
      payment_id: row.id,
      position,
      date: columnValue(item.date, 'timestamp with time zone'),
      transaction_id: columnValue(item.transaction, 'text'),
    };
  }) : [];
  const archived = Object.keys(extras).length ? archiveRow(collection, 'unmapped_fields', { ...extras, _id: document._id }) : undefined;
  return { row, children, archived };
}
