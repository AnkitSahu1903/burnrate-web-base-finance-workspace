-- Run as the database administrator before enabling application RLS, and
-- again after the private runtime migration creates the Auth and CMS tables.
-- The existing Render connection keeps its original credentials.
begin;
set local lock_timeout = '5s';

do $$
declare
  render_role constant name := 'burnrate_recovery_runtime';
  role_id oid;
  relation record;
begin
  select oid into role_id
  from pg_roles
  where rolname = render_role and rolcanlogin and not rolsuper and not rolbypassrls
    and not rolcreatedb and not rolcreaterole and not rolreplication;

  if role_id is null
     or exists (select from pg_auth_members where member = role_id)
     or not has_schema_privilege(role_id, 'burnrate', 'USAGE') then
    raise exception 'Expected the dedicated Render application login';
  end if;

  -- Preserve the application privileges the Render role already uses.
  for relation in
    select c.oid, c.relname, c.relowner
    from pg_class as c
    where c.relnamespace = 'burnrate'::regnamespace and c.relkind = 'r'
      and c.relname not in ('mongo_archive', 'scheduled_jobs', 'edge_job_tickets',
        'edge_job_dispatch', 'auth_identities', 'cms_asset_objects', 'staff_auth_identities')
      and has_table_privilege(role_id, c.oid, 'SELECT')
      and has_table_privilege(role_id, c.oid, 'INSERT')
      and has_table_privilege(role_id, c.oid, 'UPDATE')
      and has_table_privilege(role_id, c.oid, 'DELETE')
  loop
    if relation.relowner = role_id then
      raise exception 'Render must not own the application tables';
    end if;

    if not exists (select from pg_policy where polrelid = relation.oid and polname = 'burnrate_render') then
      execute format('create policy burnrate_render on burnrate.%I to %I using (true) with check (true)',
        relation.relname, render_role);
    end if;
  end loop;

  if to_regclass('burnrate.auth_identities') is not null then
    grant select on burnrate.auth_identities to burnrate_recovery_runtime;
    if not exists (select from pg_policy where polrelid = 'burnrate.auth_identities'::regclass
                   and polname = 'burnrate_render_identity_read') then
      create policy burnrate_render_identity_read on burnrate.auth_identities for select
        to burnrate_recovery_runtime using (true);
    end if;
  end if;

  if to_regclass('burnrate.cms_asset_objects') is not null then
    grant select, insert, update on burnrate.cms_asset_objects to burnrate_recovery_runtime;
    if not exists (select from pg_policy where polrelid = 'burnrate.cms_asset_objects'::regclass
                   and polname = 'burnrate_render_cms') then
      create policy burnrate_render_cms on burnrate.cms_asset_objects
        to burnrate_recovery_runtime using (true) with check (true);
    end if;
  end if;

  if to_regclass('burnrate.staff_auth_identities') is not null then
    grant select, update (factor_id) on burnrate.staff_auth_identities to burnrate_recovery_runtime;
    if not exists (select from pg_policy where polrelid = 'burnrate.staff_auth_identities'::regclass
                   and polname = 'burnrate_render_staff_identity') then
      create policy burnrate_render_staff_identity on burnrate.staff_auth_identities
        to burnrate_recovery_runtime using (true) with check (true);
    end if;
  end if;
end
$$;

commit;
