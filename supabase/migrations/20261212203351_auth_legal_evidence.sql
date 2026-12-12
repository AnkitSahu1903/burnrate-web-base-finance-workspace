alter table burnrate.pending_signups add column if not exists legal_agreement jsonb;
alter table burnrate.google_flows add column if not exists legal_agreement jsonb;
alter table burnrate.legal_acceptances add column if not exists evidence jsonb;
