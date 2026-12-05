-- The Express API remains the authorization boundary. Browser roles have no
-- direct access. A dedicated database login runs only the application schema.
set local lock_timeout = '5s';

do $$
begin
  if not exists (select from pg_roles where rolname = 'burnrate_runtime') then
    create role burnrate_runtime nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end
$$;

create table burnrate.scheduled_jobs (
  name text primary key check (name in ('expiry', 'website', 'runway', 'forecast', 'billing')),
  requested_at timestamptz not null,
  completed_at timestamptz,
  retry_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0)
);

create table burnrate.auth_identities (
  user_id text primary key references burnrate.users(id) on delete cascade,
  auth_user_id uuid not null unique,
  verified_email text not null,
  ready_at timestamptz
);

create table burnrate.cms_asset_objects (
  asset_id text primary key references burnrate.cms_assets(id) on delete cascade,
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  bytes integer not null check (bytes > 0 and bytes <= 6000000)
);

revoke all on schema burnrate from public;
revoke all on all tables in schema burnrate from public;
revoke all on all sequences in schema burnrate from public;
revoke execute on all routines in schema burnrate from public;
alter default privileges in schema burnrate revoke execute on routines from public;

do $$
declare
  relation record;
  client_role text;
begin
  foreach client_role in array array['anon', 'authenticated', 'service_role']
  loop
    if exists (select from pg_roles where rolname = client_role) then
      execute format('revoke all on schema burnrate from %I', client_role);
      execute format('revoke all on all tables in schema burnrate from %I', client_role);
      execute format('revoke all on all sequences in schema burnrate from %I', client_role);
      execute format('revoke execute on all routines in schema burnrate from %I', client_role);
    end if;
  end loop;

  grant usage on schema burnrate to burnrate_runtime;

  for relation in select tablename from pg_tables where schemaname = 'burnrate'
  loop
    execute format('alter table burnrate.%I enable row level security', relation.tablename);
    if relation.tablename not in ('mongo_archive', 'scheduled_jobs', 'auth_identities') then
      execute format('grant select, insert, update, delete on burnrate.%I to burnrate_runtime', relation.tablename);
      execute format('create policy burnrate_runtime on burnrate.%I to burnrate_runtime using (true) with check (true)',
        relation.tablename);
    end if;
  end loop;

  grant select on burnrate.auth_identities to burnrate_runtime;
  create policy runtime_identity_read on burnrate.auth_identities for select to burnrate_runtime using (true);

  grant select, update (completed_at, retry_at, attempts) on burnrate.scheduled_jobs to burnrate_runtime;
  create policy runtime_job_read on burnrate.scheduled_jobs for select to burnrate_runtime using (true);
  create policy runtime_job_update on burnrate.scheduled_jobs for update to burnrate_runtime using (true) with check (true);
end
$$;
