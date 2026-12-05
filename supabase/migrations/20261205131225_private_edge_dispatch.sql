-- The dispatcher reads raw tickets on a separate, owner-only relation. The API
-- runtime only sees ticket digests, and a consumed ticket cascades here.
create table burnrate.edge_job_dispatch (
  job text primary key references burnrate.edge_job_tickets(job) on delete cascade,
  token text not null unique check (token ~ '^[0-9a-f]{64}$')
);

alter table burnrate.edge_job_dispatch enable row level security;
revoke all on burnrate.edge_job_dispatch from public, burnrate_runtime;
