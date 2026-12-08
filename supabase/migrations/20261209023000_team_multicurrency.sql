-- Ledger amounts and bank anchors stay in the workspace base currency.
set local lock_timeout = '5s';

alter table burnrate.entries add column foreign_amount jsonb;
