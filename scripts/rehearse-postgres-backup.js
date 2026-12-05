import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const quote = (identifier) => '"' + identifier.replaceAll('"', '""') + '"';
const repository = fileURLToPath(new URL('..', import.meta.url));

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function connection(name) {
  const url = new URL(process.env[name] || 'invalid:');
  const database = decodeURIComponent(url.pathname.slice(1));
  const user = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !/^[\w-]+$/.test(database) || !user || url.port === '6543') {
    throw new Error(`Set ${name} to a direct or session-pooler PostgreSQL URL.`);
  }
  if ([...url.searchParams.keys()].some((key) => key !== 'sslmode')) {
    throw new Error(`Use only sslmode in ${name}. Supply a custom CA through PGSSLROOTCERT and NODE_EXTRA_CA_CERTS.`);
  }
  const sslMode = url.searchParams.get('sslmode') || 'prefer';
  if (!local && sslMode !== 'verify-full') {
    throw new Error(`Set sslmode=verify-full in ${name}.`);
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('PG')));
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  return {
    identity: [hostname, url.port || '5432', database, /\.(\w{20})$/.exec(user)?.[1] ?? ''].join('/'),
    client: new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 10_000 }),
    env: {
      ...env, PGHOST: hostname, PGPORT: url.port || '5432', PGDATABASE: database,
      PGUSER: user, PGPASSWORD: password, PGSSLMODE: sslMode,
      ...(sslMode.startsWith('verify-') && process.env.PGSSLROOTCERT && { PGSSLROOTCERT: process.env.PGSSLROOTCERT }),
      PGCONNECT_TIMEOUT: '10', PGCLIENTENCODING: 'UTF8',
    },
  };
}

function utility(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: 'ignore' });
    child.once('error', () => reject(new Error(`Cannot start ${command}. Install compatible PostgreSQL client utilities.`)));
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`${command} failed. Check client version, connectivity and privileges.`)));
  });
}

async function inventory(client) {
  const { rows: tables } = await client.query(`
    select relname from pg_class where relnamespace = 'burnrate'::regnamespace
      and relkind in ('r', 'p', 'm') order by relname collate "C"
  `);
  const contents = {};
  for (const { relname: name } of tables) {
    const hash = createHash('sha256');
    let count = 0;
    await client.query(`declare verify_rows no scroll cursor for
      select digest from (
        select encode(sha256(convert_to(to_jsonb(record)::text, 'UTF8')), 'hex') as digest
        from burnrate.${quote(name)} as record
      ) as fingerprints order by digest collate "C"`);
    for (;;) {
      const { rows } = await client.query('fetch forward 2000 from verify_rows');
      if (!rows.length) break;
      count += rows.length;
      for (const { digest } of rows) hash.update(digest);
    }
    await client.query('close verify_rows');
    contents[name] = { count, sha256: hash.digest('hex') };
  }
  const { rows: ledger } = await client.query(`
    select company_id, type, sum(cents)::text as cents, count(*)::text as entries
    from burnrate.entries group by company_id, type order by company_id collate "C", type collate "C"
  `);
  return { contents, ledger };
}

async function snapshot(client, exportSnapshot = false) {
  await client.query('begin isolation level repeatable read read only');
  await client.query("set local timezone to 'UTC'");
  await client.query("set local bytea_output to 'hex'");
  await client.query("set local extra_float_digits to 3");
  if (!exportSnapshot) return;
  const { rows } = await client.query('select pg_export_snapshot() as id');
  return rows[0].id;
}

async function main() {
  const base = process.env.BURNRATE_BACKUP_DIR;
  if (!base || !isAbsolute(base)) throw new Error('Set BURNRATE_BACKUP_DIR to an absolute path on an access-controlled volume.');
  const directory = await realpath(base);
  const location = relative(await realpath(repository), directory);
  if (!location || !location.startsWith('..' + '/') && location !== '..' && !isAbsolute(location)) {
    throw new Error('The backup directory must be outside the repository.');
  }
  const source = connection('BURNRATE_BACKUP_SOURCE_URL');
  const target = connection('BURNRATE_BACKUP_RESTORE_URL');
  if (source.identity === target.identity) throw new Error('Use two distinct databases.');
  const archiveDir = await mkdtemp(join(directory, 'burnrate-'));
  const archive = resolve(archiveDir, 'burnrate.dump');
  let expected;
  try {
    await source.client.connect();
    const id = await snapshot(source.client, true);
    expected = await inventory(source.client);
    await utility('pg_dump', ['--format=custom', '--schema=burnrate', `--snapshot=${id}`, '--file', archive], source.env);
    await chmod(archive, 0o600);
    await source.client.query('rollback');
  } finally { await source.client.end(); }

  await utility('pg_restore', ['--list', archive], target.env);
  const checksum = await sha256(archive);
  await writeFile(join(archiveDir, 'manifest.json'), JSON.stringify({ archiveSha256: checksum, ...expected }, null, 2),
    { mode: 0o600, flag: 'wx' });
  console.log(`Protected backup saved to ${archiveDir}.`);

  try {
    await target.client.connect();
    const existing = await target.client.query("select to_regnamespace('burnrate') as schema");
    if (existing.rows[0].schema) throw new Error('The rehearsal target must have no burnrate schema.');
    await target.client.query(`do $$ begin
      if not exists (select from pg_roles where rolname = 'burnrate_runtime') then
        create role burnrate_runtime nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
      end if;
    end $$`);
    await utility('pg_restore', ['--exit-on-error', '--single-transaction', '--no-owner', '--no-privileges', '--dbname', target.env.PGDATABASE, archive], target.env);
    await snapshot(target.client);
    const actual = await inventory(target.client);
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('Restored rows or financial totals differ from the source snapshot.');
    if (await sha256(archive) !== checksum) throw new Error('Backup archive changed during rehearsal.');
    await target.client.query('rollback');
    console.log(`Restore verified across ${Object.keys(expected.contents).length} relations, including ledger totals.`);
  } finally { await target.client.end(); }
}

try {
  await main();
} catch (error) {
  // Client errors can contain usernames or data. Print only known operator errors.
  const safe = /^(Set BURNRATE_|Use (?:only sslmode|two distinct)|Cannot start pg_|pg_(?:dump|restore) failed|The (?:backup directory|rehearsal target)|Restored rows|Backup archive changed)/;
  console.error(safe.test(error.message) ? error.message : `Backup rehearsal failed (${error.code ?? error.name}).`);
  process.exitCode = 1;
}
