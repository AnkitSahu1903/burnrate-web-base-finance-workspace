create table burnrate.staff_auth_identities (
  staff_id text primary key references burnrate.platform_staff(id) on delete cascade,
  auth_user_id uuid not null unique,
  verified_email text not null,
  ready_at timestamptz,
  factor_id uuid
);

alter table burnrate.platform_sessions add column supabase_auth_user uuid, add column supabase_factor uuid;
alter table burnrate.staff_auth_identities enable row level security;
revoke all on burnrate.staff_auth_identities from public;

grant select, update (factor_id) on burnrate.staff_auth_identities to burnrate_runtime;
create policy runtime_staff_identity_read on burnrate.staff_auth_identities
  for select to burnrate_runtime using (true);
create policy runtime_staff_factor_update on burnrate.staff_auth_identities
  for update to burnrate_runtime using (true) with check (true);
