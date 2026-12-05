-- Run as the database admin in one transaction with the exact Supabase project
-- URL set in burnrate.edge_jobs_origin. Drain the previous worker first.
create extension if not exists http with schema extensions;

do $$
declare
  origin text := current_setting('burnrate.edge_jobs_origin', true);
begin
  if origin is null or origin !~ '^https://[a-z0-9]{20}\.supabase\.co$' then
    raise exception 'Set the exact Supabase origin before scheduling the Edge worker';
  end if;

  perform cron.schedule('burnrate-edge-issue', '15 seconds', $job$
    delete from burnrate.edge_job_tickets where valid_until <= statement_timestamp();

    with due as materialized (
      select j.name as job, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') as token
      from burnrate.scheduled_jobs as j
      where j.name in ('website', 'forecast', 'runway', 'billing')
        and exists (select from pg_roles where rolname = 'burnrate_runtime' and rolcanlogin
          and (rolvaliduntil is null or rolvaliduntil > statement_timestamp()))
        and (j.completed_at is null or j.requested_at > j.completed_at)
        and (j.retry_at is null or j.retry_at <= statement_timestamp())
    ), issued as (
      insert into burnrate.edge_job_tickets (job, digest, valid_until)
      select job, encode(sha256(convert_to(token, 'UTF8')), 'hex'), statement_timestamp() + interval '90 seconds'
      from due on conflict (job) do nothing
      returning job
    )
    insert into burnrate.edge_job_dispatch (job, token)
    select job, due.token from due join issued using (job);
  $job$);

  -- Use a separate job so the ticket issuance has committed before the HTTP
  -- endpoint consumes the ticket. Keep the raw values out of pg_net's queue.
  perform cron.schedule('burnrate-edge-dispatch', '15 seconds', format($job$
    set local http.curlopt_timeout_msec = '8000';
    select request.status
    from burnrate.edge_job_dispatch as d
    join burnrate.edge_job_tickets as t using (job)
    cross join lateral extensions.http((
      'POST', %L,
      array[extensions.http_header('x-burnrate-cron-ticket', d.token)],
      'application/json', jsonb_build_object('name', d.job)::text
    )::extensions.http_request) as request
    where t.valid_until > statement_timestamp();
  $job$, origin || '/functions/v1/burnrate-api/internal/jobs'));
end
$$;
