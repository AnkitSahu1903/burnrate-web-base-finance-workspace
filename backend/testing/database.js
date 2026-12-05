import { readFile, readdir } from 'node:fs/promises';
import mongoose from 'mongoose';
import pg from 'pg';
import { connectDatabase } from '../src/database.js';

const migrations = new URL('../../supabase/migrations/', import.meta.url);

export async function openTestDatabase(name) {
  if (!/^burnrate_(?:[a-z_]*_)?test_[a-f0-9]{32}$/.test(name)) throw new Error('Expected a unique BurnRate test database name.');
  const { TEST_DATABASE_URL: connectionString } = process.env;
  if (!/^postgres(?:ql)?:\/\//.test(connectionString ?? '')) {
    throw new Error('Set TEST_DATABASE_URL to a disposable PostgreSQL server.');
  }
  const admin = new pg.Client({ connectionString });
  const target = new URL(connectionString);
  target.pathname = '/' + name;
  let created = false;
  const close = async () => {
    try {
      if (mongoose.connection.name === name) await mongoose.disconnect();
      if (created) await admin.query(`drop database "${name}"`);
    } finally { await admin.end(); }
  };
  try {
    await admin.connect();
    await admin.query(`create database "${name}"`);
    created = true;
    const db = new pg.Client({ connectionString: target.href });
    try {
      await db.connect();
      const files = (await readdir(migrations)).filter((file) => file.endsWith('.sql')).sort();
      for (const file of files) await db.query(await readFile(new URL(file, migrations), 'utf8'));
    } finally { await db.end(); }
    await connectDatabase(target.href);
    return close;
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}
