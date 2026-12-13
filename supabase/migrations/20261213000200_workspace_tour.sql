-- Accounts without a tour preference are ineligible, including accounts created by older API instances.
alter table burnrate.users add column if not exists workspace_tour_pending boolean;
