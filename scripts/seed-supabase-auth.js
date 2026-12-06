import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { migrationTarget } from './supabase-migration-target.js';

const accounts = {
  customer: {
    table: 'users',
    identities: 'auth_identities',
    id: 'user_id',
    eligible: 'a.verified and a.admin_suspended_at is null and a.expires_at is null and a.password is not null',
  },
  staff: {
    table: 'platform_staff',
    identities: 'staff_auth_identities',
    id: 'staff_id',
    eligible: 'a.enabled and a.password is not null',
  },
};

const ready = (account, id, email) =>
  account?.id === id && account.email?.toLowerCase() === email && Boolean(account.email_confirmed_at);

async function adminRequest(origin, key, path, body) {
  const response = await fetch(`${origin}/auth/v1/admin/users${path}`, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { apikey: key, 'Content-Type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  });
  return { status: response.status, ok: response.ok, user: await response.json().catch(() => null) };
}

async function reserve(client, account, { id, email }) {
  const { table, identities, id: mappingId, eligible } = account;
  await client.query('begin');
  try {
    // A verified email can belong to both a BurnRate customer and a staff account.
    await client.query("select pg_advisory_xact_lock(hashtextextended('burnrate-auth:' || $1, 0))", [email]);
    const { rows } = await client.query(`
      select distinct auth_user_id from (
        select m.auth_user_id from burnrate.auth_identities m
        join burnrate.users a on a.id = m.user_id and a.email = m.verified_email
        where a.email = $1 and ${accounts.customer.eligible}
        union
        select m.auth_user_id from burnrate.staff_auth_identities m
        join burnrate.platform_staff a on a.id = m.staff_id and a.email = m.verified_email
        where a.email = $1 and ${accounts.staff.eligible}
      ) as matches
    `, [email]);
    if (rows.length > 1) throw new Error('Conflicting previously reserved identities.');
    const proposed = rows[0]?.auth_user_id ?? randomUUID();
    await client.query(`
      insert into burnrate.${identities} (${mappingId}, auth_user_id, verified_email)
      select a.id, $2, a.email from burnrate.${table} a
      where a.id = $1 and a.email = $3 and ${eligible}
      on conflict (${mappingId}) do nothing
    `, [id, proposed, email]);
    const mapping = (await client.query(`
      select auth_user_id, verified_email from burnrate.${identities} where ${mappingId} = $1
    `, [id])).rows[0];
    await client.query('commit');
    return mapping?.verified_email === email && mapping.auth_user_id === proposed ? mapping.auth_user_id : null;
  } catch (error) {
    await client.query('rollback');
    throw error;
  }
}

const client = new pg.Client({ connectionString: process.env.BURNRATE_MIGRATION_DATABASE_URL, connectionTimeoutMillis: 10_000 });

try {
  const apply = process.argv.includes('--apply');
  const type = process.argv.includes('--staff') ? 'staff' : 'customer';
  const account = accounts[type];
  const { table, identities, id: mappingId, eligible } = account;
  const { origin, key } = migrationTarget({ apply });
  await client.connect();
  const { rows } = await client.query(`
    select a.id, a.email from burnrate.${table} as a
    left join burnrate.${identities} as m on m.${mappingId} = a.id
    where ${eligible} and (m.ready_at is null or m.verified_email <> a.email)
    order by a.id
  `);
  console.log(`${rows.length} active ${type} accounts to link.`);
  if (apply) {
    let failed = 0;
    let linked = 0;
    for (const row of rows) {
      const { id, email } = row;
      try {
        const authId = await reserve(client, account, row);
        if (!authId) { failed++; continue; }
        let lookup = await adminRequest(origin, key, '/' + authId);
        if (lookup.status === 404) {
          await adminRequest(origin, key, '', { id: authId, email, email_confirm: true });
          lookup = await adminRequest(origin, key, '/' + authId);
        }
        if (!lookup.ok || !ready(lookup.user, authId, email)) { failed++; continue; }
        const { rowCount } = await client.query(`
          update burnrate.${identities} as m set ready_at = statement_timestamp()
          from burnrate.${table} as a
          where m.${mappingId} = $1 and m.auth_user_id = $2 and m.verified_email = $3
            and a.id = m.${mappingId} and a.email = m.verified_email and ${eligible}
        `, [id, authId, email]);
        linked += rowCount;
        failed += 1 - rowCount;
      } catch { failed++; }
    }
    console.log(`${linked} accounts linked and ${failed} require review.`);
    if (failed) process.exitCode = 1;
  }
} catch {
  console.error('Supabase Auth linking failed. Verify project access, configuration, and migration history.');
  process.exitCode = 1;
} finally {
  await client.end();
}
