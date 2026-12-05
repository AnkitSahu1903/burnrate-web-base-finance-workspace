-- Run as the database admin after the old scheduler has been drained.
begin;

create extension if not exists pg_cron;

select cron.schedule('burnrate-expiry', '* * * * *', $job$
  insert into burnrate.scheduled_jobs (name, requested_at) values ('expiry', statement_timestamp())
  on conflict (name) do update set requested_at = excluded.requested_at;
$job$);

select cron.schedule('burnrate-website', '30 seconds', $job$
  insert into burnrate.scheduled_jobs (name, requested_at) values ('website', statement_timestamp())
  on conflict (name) do update set requested_at = excluded.requested_at;
$job$);

select cron.schedule('burnrate-runway', '*/10 * * * *', $job$
  insert into burnrate.scheduled_jobs (name, requested_at) values ('runway', statement_timestamp())
  on conflict (name) do update set requested_at = excluded.requested_at;
$job$);

select cron.schedule('burnrate-forecast', '0 * * * *', $job$
  insert into burnrate.scheduled_jobs (name, requested_at) values ('forecast', statement_timestamp())
  on conflict (name) do update set requested_at = excluded.requested_at;
$job$);

select cron.schedule('burnrate-billing', '* * * * *', $job$
  insert into burnrate.scheduled_jobs (name, requested_at) values ('billing', statement_timestamp())
  on conflict (name) do update set requested_at = excluded.requested_at;
$job$);

commit;
