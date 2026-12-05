-- Use the same expiring models as PostgresConnection.expireRecords. The Cron
-- owner runs this function and browser/client roles cannot execute it.
create function burnrate.expire_records()
returns integer
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  relation_name text;
  removed integer;
  total integer := 0;
begin
  foreach relation_name in array array[
    'companies', 'users', 'pending_signups', 'sessions', 'entries',
    'google_flows', 'integrations', 'bank_reviews', 'planned_payments',
    'saved_scenarios', 'forecast_snapshots', 'platform_sessions',
    'product_activities', 'incident_occurrences', 'contact_leads', 'website_traffic'
  ]
  loop
    execute format('delete from burnrate.%1$I where id in (
      select id from burnrate.%1$I where expires_at <= statement_timestamp()
      order by expires_at, id limit 500 for update skip locked
    )', relation_name);
    get diagnostics removed = row_count;
    total := total + removed;
  end loop;
  return total;
end
$$;

revoke execute on function burnrate.expire_records() from public;
