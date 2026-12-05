import { readFile, readdir } from 'node:fs/promises';
import mongoose from 'mongoose';
import pg from 'pg';
import { connectDatabase } from '../src/database.js';

const migrations = new URL('../../supabase/migrations/', import.meta.url);

export async function openTestDatabase(name) {
  if (!/^burnrate_(?:[a-z_]*_)?test_[a-f0-9]{32}$/.test(name)) throw new Error('Expected a unique BurnRate test database name.');
  if (!process.env.TEST_DATABASE_URL) {
    await mongoose.connect(process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017', {
      dbName: name, serverSelectionTimeoutMS: 4000,
    });
    return async () => {
      try {
        if (mongoose.connection.readyState === 1 && mongoose.connection.name === name) {
          await mongoose.connection.dropDatabase();
        }
      } finally { await mongoose.disconnect(); }
    };
  }

  const admin = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  const target = new URL(process.env.TEST_DATABASE_URL);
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
