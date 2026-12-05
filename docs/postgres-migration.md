# Rehearse the MongoDB-to-PostgreSQL migration

The SQL migration creates BurnRate's tables in the private `burnrate` schema. The importer reads MongoDB and writes to an isolated PostgreSQL database. Express uses PostgreSQL when the backend has a `DATABASE_URL`.

1. Check collection counts in MongoDB Compass or Atlas Data Explorer for the intended MongoDB source. Take a MongoDB backup and restore it into an isolated MongoDB database. Use that copy for the rehearsal so writes and TTL expiry cannot change the source mid-import. Disable MongoDB's TTL monitor on the isolated rehearsal server if the copy contains expiring records.
2. Create a staging Supabase project. From the repository root, use `supabase init` if you have no local config, then run `supabase login` and `supabase link --project-ref <staging-project-ref>`. Run `supabase db push --remote --dry-run` to review pending migrations and `supabase db push --remote` to apply [the initial schema](../supabase/migrations/20261205062619_initial_burnrate.sql). Supabase CLI v3 targets the local database when `--remote` is omitted. The same SQL works on a clean PostgreSQL 15+ database.
3. In the ignored local `.env`, set `MIGRATION_MONGODB_URI` to the restored source, including the database name. Set `MIGRATION_DATABASE_URL` to the staging database's direct or session pooler connection string with TLS. Use a database account that can write to the staging schema and a MongoDB account with read access. The connection strings belong in environment secrets.
4. Run `npm run db:migrate`. It writes and verifies rows inside one PostgreSQL transaction and rolls the transaction back. The summary shows the source, target, document count, and archive count.
5. Run `npm run db:migrate -- --apply` against the same source and staging target when the rehearsal passes. The importer commits only if every mapped row matches and the destination has exactly the expected rows. A repeat import of the same snapshot verifies the existing rows. Changed rows or extra target rows require a clean staging target.

Existing MongoDB IDs are stored as text. Ledger amounts are stored as integer minor units, timestamps retain their original instants, and password hashes and encrypted credentials are copied as stored. The importer puts collections outside the app schema and unmapped top-level fields in `burnrate.mongo_archive` as BSON Extended JSON. Entries from legacy `expenses` and `revenues` stay archived until their units, dates, and overlap with the current ledger are reconciled. Keep the original backup for recovery and collection metadata.

Run the backend integration tests with `TEST_DATABASE_URL` pointing at a disposable PostgreSQL server. The suite creates uniquely named test databases and removes them on teardown.

Before production cutover, verify workspace isolation, financial totals, logins, imports, reports, webhook deduplication, and billing in staging. Review existing user roles with `select role, count(*) from burnrate.users group by role`. The importer preserves historical role labels verbatim. Validate any mapping of legacy labels to current roles before enabling access. Plan a write freeze and payment event replay for the final import.

## Production cutover

1. Save the destination's `DATABASE_URL` and `BURNRATE_DB_CUTOVER=target` on the backend. Keep `MONGODB_URI`, the integration encryption key, and payment provider credentials. Deploy the release and verify that `/api/health` reports cutover mode `target` and database `postgres`. The app checks the target connection, pauses its workers, and returns 503 for other requests during cutover. Use cutover mode `source` to start a frozen instance against MongoDB when needed.
2. Wait for the previous release to drain and pause any separate workers that share MongoDB. Capture the final MongoDB snapshot, import it, and reconcile ledger totals, accounts and billing. Keep payment event delivery or replay available during the freeze.
3. Clear the cutover variable and deploy to resume traffic and billing against PostgreSQL. Verify sign-in, workspace isolation, ledger totals, and billing after traffic resumes.

Keep the MongoDB source and the previous release available until reconciliation is complete. If PostgreSQL has accepted writes, reconcile them before switching traffic back to the MongoDB release.
