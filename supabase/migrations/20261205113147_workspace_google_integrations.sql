set local lock_timeout = '5s';

alter table burnrate.google_flows add column integration_workspace text;
alter table burnrate.integrations add column google jsonb;
