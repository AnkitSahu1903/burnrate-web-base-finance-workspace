alter table burnrate.planned_payments
  add column source_key text,
  add column reminder_days integer check (reminder_days in (0, 1, 3, 7));
create unique index planned_payments_source_key on burnrate.planned_payments (company_id, source_key) where source_key is not null;
create index planned_payments_reminder on burnrate.planned_payments (company_id) where reminder_days is not null;

alter table burnrate.google_flows
  add column integration_return text check (integration_return = 'payments');

create table burnrate.merchant_rules (
  company_id text not null references burnrate.companies(id) on delete cascade,
  type text not null check (type in ('income', 'expense')),
  key text not null,
  merchant text not null,
  category text not null,
  primary key (company_id, type, key)
);

create table burnrate.settlement_matches (
  id uuid not null default gen_random_uuid(),
  company_id text not null references burnrate.companies(id) on delete cascade,
  fees bigint not null check (fees >= 0),
  matched_by text references burnrate.users(id) on delete set null,
  created_at timestamptz not null default statement_timestamp(),
  primary key (company_id, id)
);

create table burnrate.settlement_entries (
  company_id text not null,
  match_id uuid not null,
  entry_id text not null references burnrate.entries(id) on delete cascade,
  is_deposit boolean not null,
  primary key (company_id, entry_id),
  foreign key (company_id, match_id) references burnrate.settlement_matches(company_id, id) on delete cascade
);
create index settlement_entries_match on burnrate.settlement_entries (company_id, match_id);
create unique index settlement_entries_deposit on burnrate.settlement_entries (company_id, match_id) where is_deposit;

create table burnrate.payment_suggestions (
  company_id text not null references burnrate.companies(id) on delete cascade,
  source_key text not null,
  reference text not null,
  description text not null,
  cents bigint not null check (cents > 0),
  type text not null check (type in ('income', 'expense')),
  date date not null,
  primary key (company_id, source_key)
);

create table burnrate.payment_reminders (
  company_id text not null references burnrate.companies(id) on delete cascade,
  payment_id text not null references burnrate.planned_payments(id) on delete cascade,
  due_date date not null,
  claimed_until timestamptz not null,
  sent_at timestamptz,
  primary key (payment_id, due_date)
);
create index payment_reminders_expiry on burnrate.payment_reminders (due_date);

revoke all on burnrate.merchant_rules, burnrate.settlement_matches, burnrate.settlement_entries,
  burnrate.payment_suggestions, burnrate.payment_reminders from public;

-- Use the same private-schema policy as the existing application tables.
do $$
declare
  relation text;
begin
  foreach relation in array array['merchant_rules', 'settlement_matches', 'settlement_entries', 'payment_suggestions', 'payment_reminders']
  loop
    execute format('alter table burnrate.%I enable row level security', relation);
    execute format('grant select, insert, update, delete on burnrate.%I to burnrate_runtime', relation);
    execute format('create policy burnrate_runtime on burnrate.%I to burnrate_runtime using (true) with check (true)', relation);
  end loop;
end
$$;
