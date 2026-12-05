-- Store BurnRate application data outside Supabase's exposed public schema.
create schema burnrate;
revoke all on schema burnrate from public;

create table burnrate.companies (
  id text primary key,
  name text not null,
  currency text default 'USD',
  cash_cents bigint default 0,
  cash_as_of timestamptz,
  prefer_bank_accounts boolean default false,
  bank_accounts jsonb,
  bank_import_lease jsonb,
  threshold double precision default 6,
  time_zone text,
  owner_id text,
  billing_managed boolean default false,
  billing_revision integer,
  billing_root_id text,
  billing_slot integer,
  business_type text,
  industry text,
  country text,
  financial_year_start integer,
  address text,
  tax_id text,
  team_lock text,
  team_lock_until timestamptz,
  cash_minimum bigint default 0,
  runway_email boolean default false,
  runway_email_state jsonb,
  admin_restricted_at timestamptz,
  demo boolean default false,
  expires_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
);

create table burnrate.users (
  id text primary key,
  company_id text references burnrate.companies(id) on delete cascade,
  trial_account boolean,
  name text,
  photo bytea,
  photo_updated_at timestamptz,
  email text not null unique,
  phone text,
  google_subject text unique,
  google_workspace jsonb,
  -- Preserve role labels from legacy accounts for review before the authorization cutover.
  role text not null,
  password text,
  verified boolean default false,
  token_hash text,
  token_expires timestamptz,
  reset_hash text,
  reset_expires timestamptz,
  pending_email jsonb,
  password_version integer,
  admin_suspended_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
);

create table burnrate.pending_signups (
  id text primary key,
  email text not null,
  name text,
  phone text,
  company_name text,
  currency text,
  trial jsonb,
  password text,
  token_hash text unique,
  expires_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
);

create table burnrate.sessions (
  id text primary key,
  user_id text not null references burnrate.users(id) on delete cascade,
  digest text unique,
  password_version integer,
  expires_at timestamptz
);

create table burnrate.entries (
  id text primary key,
  company_id text not null references burnrate.companies(id) on delete cascade,
  description text not null,
  category text not null,
  type text not null check (type in ('income', 'expense')),
  date timestamptz not null,
  cents bigint not null check (cents > 0),
  notes text default '',
  exclude_from_burn boolean default false,
  created_by jsonb,
  updated_by jsonb,
  activity jsonb,
  revision integer,
  deleted_at timestamptz,
  import_key text,
  bank_account_id text,
  bank_evidence jsonb,
  expires_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
);

create table burnrate.email_deliveries (
  id text primary key,
  recipient text not null,
  kind text not null,
  company_id text,
  status text not null,
  provider_status integer,
  provider_id text,
  created_at timestamptz,
  updated_at timestamptz
);

create table burnrate.google_flows (
  id text primary key,
  digest text unique,
  state_digest text,
  verifier text,
  nonce text,
  session_id text,
  integration_app text,
  trial jsonb,
  subject text,
  email text,
  name text,
  expires_at timestamptz
);

create table burnrate.integrations (
  id text primary key,
  company_id text not null references burnrate.companies(id) on delete cascade,
  kind text not null,
  key text not null,
  name text,
  secret text,
  token_hash text unique,
  expires_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  unique (company_id, kind, key)
);

create table burnrate.bank_reviews (
  id text primary key,
  company_id text not null references burnrate.companies(id) on delete cascade,
  account_id text not null,
  key text,
  entry jsonb not null,
  expires_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  unique nulls not distinct (company_id, key)
);

create table burnrate.planned_payments (
  id text primary key,
  company_id text not null references burnrate.companies(id) on delete cascade,
  description text,
  type text check (type in ('income', 'expense')),
  cents bigint,
  date timestamptz,
  repeat text check (repeat in ('once', 'weekly', 'monthly')),
  expires_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  unique (company_id, id)
);

create table burnrate.planned_payment_clearances (
  id text primary key,
  company_id text not null,
  payment_id text not null,
  position integer not null check (position >= 0),
  date timestamptz,
  transaction_id text,
  foreign key (company_id, payment_id)
    references burnrate.planned_payments (company_id, id) on delete cascade,
  unique (payment_id, position),
  unique (company_id, transaction_id)
);

create table burnrate.saved_scenarios (
  id text primary key,
  company_id text not null references burnrate.companies(id) on delete cascade,
  name text,
  changes jsonb,
  expires_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
);

create table burnrate.forecast_snapshots (
  id text primary key,
  company_id text not null references burnrate.companies(id) on delete cascade,
  week timestamptz,
  as_of timestamptz,
  cash double precision,
  income double precision,
  expense double precision,
  months double precision,
  status text,
  anchor_date text,
  source text,
  provisional boolean,
  history_months integer,
  lowest double precision,
  forecast_minimum double precision,
  first_below timestamptz,
  model_version integer,
  expires_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  unique nulls not distinct (company_id, week)
);

create table burnrate.billing_drafts (
  id text primary key,
  user_id text not null unique,
  selection jsonb not null,
  business jsonb,
  step integer default 1,
  mandate_id text,
  created_at timestamptz,
  updated_at timestamptz
);

create table burnrate.billing_mandates (
  id text primary key,
  user_id text not null,
  company_id text,
  subscription_id text,
  purpose text,
  terms jsonb not null,
  methods jsonb,
  auth_type text,
  provider text default 'cashfree',
  mode text not null,
  status text not null,
  checkout_expires timestamptz,
  checked_at timestamptz,
  revoke_checked_at timestamptz,
  gateway_id text,
  gateway_order_id text,
  gateway_token_id text,
  customer_id text,
  merchant_customer_ref text,
  gateway_creation_started_at timestamptz,
  bank_approval_until timestamptz,
  request_id text not null unique,
  method text,
  last4 text,
  authorized_at timestamptz,
  revoke_requested boolean,
  revoked_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
);

create table burnrate.billing_subscriptions (
  id text primary key,
  user_id text not null,
  company_id text not null unique,
  workspace_id text not null,
  mandate_id text,
  pending_mandate_id text,
  pending_upgrade_id text,
  terms jsonb not null,
  access_terms jsonb,
  provider text default 'cashfree',
  mode text not null,
  status text not null,
  trial_start timestamptz,
  trial_end timestamptz,
  trial_key text unique,
  amount_due_today_cents bigint default 0,
  paid_through timestamptz,
  next_bill_at timestamptz,
  grace_until timestamptz,
  cancelled_at timestamptz,
  payment_id text,
  retry_requested boolean,
  created_at timestamptz,
  updated_at timestamptz
);

create table burnrate.promo_campaigns (
  id text primary key,
  code text not null,
  mode text not null,
  status text not null,
  percent double precision,
  amount_paise bigint,
  starts_at timestamptz,
  ends_at timestamptz,
  name text,
  description text,
  eligibility text,
  organization_id text,
  maximum_paise bigint,
  plans jsonb,
  cycles jsonb,
  minimum_paise bigint,
  total_limit integer,
  organization_limit integer,
  revision integer default 0,
  created_at timestamptz,
  updated_at timestamptz,
  unique (mode, code)
);

create table burnrate.billing_upgrades (
  id text primary key,
  company_id text not null,
  subscription_id text not null,
  terms jsonb not null,
  mode text not null,
  promo jsonb,
  one_time boolean,
  standard_checkout boolean,
  status text not null,
  expires_at timestamptz not null,
  checked_at timestamptz,
  creating_at timestamptz,
  gateway_id text,
  gateway_order_id text unique,
  payment_id text,
  settled_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
);

create table burnrate.billing_payments (
  id text primary key,
  subscription_id text not null,
  company_id text not null,
  mandate_id text not null,
  terms jsonb not null,
  due_at timestamptz not null,
  scheduled_at timestamptz,
  attempt integer not null,
  request_id text not null unique,
  status text not null,
  gateway_payment_id text,
  gateway_order_id text,
  gateway_charge_started_at timestamptz,
  settled_at timestamptz,
  checked_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  unique (subscription_id, due_at, attempt)
);

create table burnrate.billing_events (
  id text primary key,
  key text not null unique,
  company_id text,
  subscription_id text,
  user_id text,
  type text not null,
  at timestamptz not null,
  details jsonb
);

create table burnrate.billing_notifications (
  id text primary key,
  key text not null unique,
  company_id text not null,
  subscription_id text not null,
  type text not null,
  due_at timestamptz not null,
  sent_at timestamptz,
  lease_until timestamptz,
  skipped_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
);

create table burnrate.platform_staff (
  id text primary key,
  name text not null,
  email text not null unique,
  role text not null,
  enabled boolean default true,
  password text,
  totp_secret text,
  last_totp_step bigint,
  master_slot text unique,
  enrolled_from_invite_id text,
  recovery_hashes jsonb,
  photo bytea,
  photo_updated_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
);

create table burnrate.platform_sessions (
  id text primary key,
  staff_id text not null references burnrate.platform_staff(id) on delete cascade,
  digest text unique,
  expires_at timestamptz,
  device text,
  mfa_pending text,
  mfa_current text,
  mfa_pending_until timestamptz,
  created_at timestamptz,
  updated_at timestamptz
);

create table burnrate.staff_invites (
  id text primary key,
  email text not null unique,
  role text not null,
  token_hash text unique,
  enrollment_secret text,
  expires_at timestamptz,
  accepted_at timestamptz,
  revoked_at timestamptz,
  sent_at timestamptz,
  delivery text not null,
  invited_by text,
  created_at timestamptz,
  updated_at timestamptz
);

create table burnrate.platform_websites (
  id text primary key,
  version integer,
  revision integer,
  live jsonb,
  draft jsonb,
  scheduled jsonb,
  saved_by text,
  saved_at timestamptz,
  published_at timestamptz
);

create table burnrate.platform_website_versions (
  id text primary key,
  version integer not null unique,
  snapshot jsonb,
  actor text,
  reason text,
  at timestamptz,
  restores integer
);

create table burnrate.staff_audits (
  id text primary key,
  staff_id text,
  actor text,
  action text not null,
  target text,
  reason text,
  request_id text,
  before jsonb,
  after jsonb,
  at timestamptz not null
);

create table burnrate.product_activities (
  id text primary key,
  type text not null,
  user_id text,
  company_id text,
  outcome text,
  at timestamptz not null,
  expires_at timestamptz,
  key text unique
);

create table burnrate.platform_incidents (
  id text primary key,
  area text,
  code text,
  title text,
  severity text,
  status text default 'open',
  first_at timestamptz,
  last_at timestamptz,
  count integer,
  last_request text,
  last_version text,
  unique nulls not distinct (area, code)
);

create table burnrate.incident_occurrences (
  id text primary key,
  incident_id text,
  company_id text,
  reference_id text,
  request_id text,
  app_version text,
  at timestamptz,
  expires_at timestamptz
);

create table burnrate.platform_settings (
  id text primary key,
  enabled boolean,
  pending jsonb,
  created_at timestamptz,
  updated_at timestamptz
);

create table burnrate.support_notes (
  id text primary key,
  company_id text,
  staff_id text,
  author text,
  text text,
  at timestamptz
);

create table burnrate.service_heartbeats (
  id text primary key,
  at timestamptz
);

create table burnrate.cms_assets (
  id text primary key,
  filename text,
  mime text,
  bytes integer,
  data bytea,
  staff_id text,
  created_at timestamptz,
  updated_at timestamptz
);

create table burnrate.contact_leads (
  id text primary key,
  name text,
  email text,
  company text,
  phone text,
  subject text,
  message text,
  category text,
  source text,
  status text default 'new',
  consent text,
  consent_at timestamptz,
  dedupe text unique,
  expires_at timestamptz,
  history jsonb,
  created_at timestamptz,
  updated_at timestamptz
);

create table burnrate.website_traffic (
  id text primary key,
  type text,
  visitor text,
  visit text,
  page text,
  channel text,
  device text,
  browser text,
  system text,
  item text,
  duration double precision,
  at timestamptz,
  expires_at timestamptz
);

create table burnrate.legal_acceptances (
  id text primary key,
  user_id text,
  document text,
  version text,
  site_version integer,
  accepted_at timestamptz,
  withdrawn_at timestamptz
);

create table burnrate.mongo_archive (
  id text primary key,
  collection text not null,
  kind text not null check (kind in ('legacy_collection', 'unmapped_fields')),
  payload jsonb not null
);

-- Workspace selectors, import deduplication, and one-use account tokens.
create unique index companies_billing_slot_idx on burnrate.companies (billing_root_id, billing_slot)
  nulls not distinct where billing_root_id is not null;
create index users_company_idx on burnrate.users (company_id);
create index users_reset_hash_idx on burnrate.users (reset_hash) where reset_hash is not null;
create index users_pending_email_token_idx on burnrate.users ((pending_email ->> 'tokenHash'))
  where pending_email ->> 'tokenHash' is not null;
create index sessions_user_idx on burnrate.sessions (user_id);
create index pending_signups_email_idx on burnrate.pending_signups (email, created_at desc);
create index entries_company_date_idx on burnrate.entries (company_id, date desc, created_at desc, id desc);
create index entries_bank_date_idx on burnrate.entries (company_id, bank_account_id, date);
create unique index entries_import_key_idx on burnrate.entries (company_id, import_key) where import_key is not null;
create index email_deliveries_recipient_idx on burnrate.email_deliveries (recipient, created_at desc);
create index planned_payments_company_date_idx on burnrate.planned_payments (company_id, date);
create index saved_scenarios_company_created_idx on burnrate.saved_scenarios (company_id, created_at);

-- Billing workers and provider lookup.
create index billing_mandates_user_idx on burnrate.billing_mandates (user_id);
create index billing_mandates_revoke_idx on burnrate.billing_mandates (revoke_requested, revoked_at);
create index billing_mandates_gateway_idx on burnrate.billing_mandates (gateway_id) where gateway_id is not null;
create index billing_mandates_gateway_order_idx on burnrate.billing_mandates (gateway_order_id) where gateway_order_id is not null;
create index billing_mandates_gateway_token_idx on burnrate.billing_mandates (gateway_token_id) where gateway_token_id is not null;
create index billing_subscriptions_due_idx on burnrate.billing_subscriptions (status, next_bill_at);
create index billing_upgrades_company_idx on burnrate.billing_upgrades (company_id);
create index billing_upgrades_checked_idx on burnrate.billing_upgrades (status, mode, checked_at);
create index billing_upgrades_promo_idx on burnrate.billing_upgrades ((promo ->> 'campaign'), status, company_id);
create index billing_payments_company_idx on burnrate.billing_payments (company_id);
create index billing_payments_checked_idx on burnrate.billing_payments (status, checked_at);
create index billing_payments_gateway_idx on burnrate.billing_payments (gateway_order_id) where gateway_order_id is not null;
create index billing_events_subscription_idx on burnrate.billing_events (subscription_id, at desc);
create index billing_notifications_due_idx on burnrate.billing_notifications (sent_at, skipped_at, due_at);

-- Admin, website operations, and cold migration archive.
create index platform_sessions_staff_idx on burnrate.platform_sessions (staff_id);
create index staff_audits_at_idx on burnrate.staff_audits (at);
create index product_activities_at_idx on burnrate.product_activities (at desc);
create index product_activities_user_idx on burnrate.product_activities (user_id, at desc);
create index product_activities_company_idx on burnrate.product_activities (company_id, at desc);
create index platform_incidents_last_at_idx on burnrate.platform_incidents (last_at);
create index incident_occurrences_incident_idx on burnrate.incident_occurrences (incident_id);
create index support_notes_company_idx on burnrate.support_notes (company_id);
create index contact_leads_status_idx on burnrate.contact_leads (status);
create index contact_leads_created_idx on burnrate.contact_leads (created_at desc);
create index website_traffic_type_idx on burnrate.website_traffic (type, at desc);
create index website_traffic_visitor_idx on burnrate.website_traffic (visitor, at desc);
create index legal_acceptances_user_idx on burnrate.legal_acceptances (user_id, document, accepted_at desc);
create index mongo_archive_collection_idx on burnrate.mongo_archive (collection, kind);

-- Support cleanup of the same time-limited records covered by Mongo TTL indexes.
create index companies_expiry_idx on burnrate.companies (expires_at) where expires_at is not null;
create index users_expiry_idx on burnrate.users (expires_at) where expires_at is not null;
create index pending_signups_expiry_idx on burnrate.pending_signups (expires_at) where expires_at is not null;
create index sessions_expiry_idx on burnrate.sessions (expires_at) where expires_at is not null;
create index entries_expiry_idx on burnrate.entries (expires_at) where expires_at is not null;
create index google_flows_expiry_idx on burnrate.google_flows (expires_at) where expires_at is not null;
create index integrations_expiry_idx on burnrate.integrations (expires_at) where expires_at is not null;
create index bank_reviews_expiry_idx on burnrate.bank_reviews (expires_at) where expires_at is not null;
create index planned_payments_expiry_idx on burnrate.planned_payments (expires_at) where expires_at is not null;
create index saved_scenarios_expiry_idx on burnrate.saved_scenarios (expires_at) where expires_at is not null;
create index forecast_snapshots_expiry_idx on burnrate.forecast_snapshots (expires_at) where expires_at is not null;
create index platform_sessions_expiry_idx on burnrate.platform_sessions (expires_at) where expires_at is not null;
create index product_activities_expiry_idx on burnrate.product_activities (expires_at) where expires_at is not null;
create index incident_occurrences_expiry_idx on burnrate.incident_occurrences (expires_at) where expires_at is not null;
create index contact_leads_expiry_idx on burnrate.contact_leads (expires_at) where expires_at is not null;
create index website_traffic_expiry_idx on burnrate.website_traffic (expires_at) where expires_at is not null;

revoke all on all tables in schema burnrate from public;
