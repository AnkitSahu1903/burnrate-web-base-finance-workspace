-- Cron creates a short-lived ticket for its own Edge request. Client roles never
-- see tickets, and the runtime can consume them but cannot issue them.
create table burnrate.edge_job_tickets (
  job text primary key references burnrate.scheduled_jobs(name) on delete cascade,
  digest text not null unique check (digest ~ '^[0-9a-f]{64}$'),
  valid_until timestamptz not null
);

alter table burnrate.edge_job_tickets enable row level security;
revoke all on burnrate.edge_job_tickets from public;
grant select, delete on burnrate.edge_job_tickets to burnrate_runtime;
create policy runtime_ticket_read on burnrate.edge_job_tickets for select to burnrate_runtime using (true);
create policy runtime_ticket_consume on burnrate.edge_job_tickets for delete to burnrate_runtime using (true);
