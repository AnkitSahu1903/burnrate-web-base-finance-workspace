import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import pg from 'pg';
import { collectionTables, transformDocument } from '../backend/src/postgres-records.js';

const { MongoClient } = mongoose.mongo;
const schema = 'burnrate';
const archive = 'mongo_archive';
const clearances = 'planned_payment_clearances';


async function getColumns(sql) {
  const { rows } = await sql.query(`
    select table_name, column_name, data_type
    from information_schema.columns
    where table_schema = $1`, [schema]);
  const tables = new Map();
  for (const column of rows) {
    if (!tables.has(column.table_name)) tables.set(column.table_name, new Map());
    tables.get(column.table_name).set(column.column_name, column.data_type);
  }
  return tables;
}

async function writeBatch(sql, table, rows) {
  if (!rows.length) return;
  const name = `${schema}.${table}`;
  const records = `jsonb_populate_recordset(null::${name}, $1::jsonb)`;
  const payload = [JSON.stringify(rows)];
  // Preserve existing data. A rerun commits only if every stored value matches the snapshot.
  await sql.query(`insert into ${name} select * from ${records} where true on conflict (id) do nothing`, payload);
  const { rows: [{ matched }] } = await sql.query(`
    select count(*)::text as matched
    from ${records} as incoming join ${name} as stored using (id)
    where stored is not distinct from incoming`, payload);
  if (Number(matched) !== rows.length) throw new Error(`Existing ${table} rows differ from the source snapshot.`);
}

export async function migrateMongoToPostgres(source, sql, { apply = false } = {}) {
  const sources = await source.listCollections({}, { nameOnly: true }).toArray();
  const names = new Set(sources.filter(({ name, type }) => type !== 'view' && !name.startsWith('system.')).map(({ name }) => name));
  const targets = [...collectionTables.values(), clearances, archive];
  const counts = new Map(targets.map((table) => [table, 0]));
  const summary = [];
  await sql.query('begin');
  try {
    const tables = await getColumns(sql);
    const missing = targets.filter((table) => !tables.get(table)?.has('id'));
    if (missing.length) throw new Error(`Apply the initial BurnRate schema before importing. Missing tables: ${missing.join(', ')}.`);
    await sql.query(`lock table ${targets.map((table) => `${schema}.${table}`).join(', ')} in share row exclusive mode`);

    // Parent tables are loaded first. Unknown collections are preserved as canonical Extended JSON.
    for (const [collection, table] of [...collectionTables, ...[...names].filter((name) => !collectionTables.has(name)).map((name) => [name, undefined])]) {
      if (!names.has(collection)) continue;
      const documents = source.collection(collection);
      const expected = await documents.countDocuments({});
      let imported = 0;
      let archived = 0;
      let bytes = 0;
      let batch = [];
      const flush = async () => {
        if (table) {
          await writeBatch(sql, table, batch.map(({ row }) => row));
          counts.set(table, counts.get(table) + batch.length);
        }
        const children = batch.flatMap((document) => document.children ?? []);
        await writeBatch(sql, clearances, children);
        counts.set(clearances, counts.get(clearances) + children.length);
        const archivedRows = batch.flatMap((document) => document.archived ? [document.archived] : []);
        await writeBatch(sql, archive, archivedRows);
        counts.set(archive, counts.get(archive) + archivedRows.length);
        archived += archivedRows.length;
        imported += batch.length;
        batch = [];
        bytes = 0;
      };
      for await (const document of documents.find({}, { promoteValues: false }).sort({ _id: 1 })) {
        const mapped = transformDocument(collection, document, tables.get(table));
        const size = Buffer.byteLength(JSON.stringify(mapped));
        if (batch.length && (batch.length >= 250 || bytes + size > 2 * 1024 * 1024)) await flush();
        batch.push(mapped);
        bytes += size;
      }
      await flush();
      if (imported !== expected || await documents.countDocuments({}) !== expected) {
        throw new Error(`MongoDB collection ${collection} changed during the import. Use an isolated snapshot.`);
      }
      summary.push({ source: collection, target: table ?? archive, documents: imported, archived });
    }

    for (const [table, expected] of counts) {
      const { rows: [{ count }] } = await sql.query(`select count(*)::text from ${schema}.${table}`);
      if (Number(count) !== expected) throw new Error(`Unexpected rows in ${schema}.${table}. Use an empty staging database or the same snapshot.`);
    }
    await sql.query(apply ? 'commit' : 'rollback');
    return summary;
  } catch (error) {
    await sql.query('rollback').catch(() => {});
    throw error;
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--apply')) throw new Error('Usage: npm run db:migrate [-- --apply]');
  if (existsSync('.env')) process.loadEnvFile('.env');
  const { MIGRATION_MONGODB_URI, MIGRATION_DATABASE_URL } = process.env;
  if (!MIGRATION_MONGODB_URI || !MIGRATION_DATABASE_URL) {
    throw new Error('Set MIGRATION_MONGODB_URI and MIGRATION_DATABASE_URL for the migration.');
  }
  const mongo = new MongoClient(MIGRATION_MONGODB_URI, { serverSelectionTimeoutMS: 5500 });
  const sql = new pg.Client({ connectionString: MIGRATION_DATABASE_URL, connectionTimeoutMillis: 5500 });
  try {
    await mongo.connect();
    await sql.connect();
    const apply = args[0] === '--apply';
    const summary = await migrateMongoToPostgres(mongo.db(), sql, { apply });
    console.table(summary);
    console.log(apply ? 'PostgreSQL import committed.' : 'PostgreSQL rehearsal passed and was rolled back.');
  } finally {
    await Promise.allSettled([sql.end(), mongo.close()]);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    const marker = [error.name, error.code, error.table, error.column, error.constraint].filter(Boolean).join(' ');
    // Connection errors and SQL error details can contain credentials or source row values.
    console.error(`Migration failed. ${error.constructor === Error && !error.code ? error.message : marker}`);
    process.exitCode = 1;
  }
}
