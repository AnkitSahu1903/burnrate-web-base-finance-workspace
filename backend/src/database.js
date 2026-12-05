import { existsSync } from 'node:fs';
import mongoose from 'mongoose';
import { PostgresConnection, PostgresCollection } from './postgres-driver.js';
import { cmsModels } from './cms-models.js';
import { adminModels } from './admin-models.js';
import { billingModels } from './billing-models.js';
import { BankReview, ForecastSnapshot, PlannedPayment, SavedScenario, Company, EmailDelivery, Entry, GoogleFlow, Integration, PendingSignup, Session, User } from './models.js';

export const databaseModels = [Company, User, PendingSignup, Session, Entry, EmailDelivery, GoogleFlow, Integration, BankReview, PlannedPayment, SavedScenario, ForecastSnapshot, ...billingModels, ...adminModels, ...cmsModels];
const transactionsByDatabase = new WeakMap();
const postgresDriver = { Connection: PostgresConnection, Collection: PostgresCollection };
const mongoDriver = mongoose.driver.get();

export function databaseCutover() {
  const mode = process.env.BURNRATE_DB_CUTOVER;
  if (mode && mode !== 'source' && mode !== 'target') {
    throw new Error('BURNRATE_DB_CUTOVER must be source, target, or empty.');
  }
  return mode || null;
}

export function databaseUri() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const { DATABASE_URL, MONGODB_URI, NODE_ENV } = process.env;
  const cutover = databaseCutover();
  if (cutover === 'source') {
    if (!/^mongodb(?:\+srv)?:\/\//.test(MONGODB_URI ?? '')) {
      throw new Error('Source cutover requires MONGODB_URI.');
    }
    return MONGODB_URI;
  }
  if (cutover === 'target') {
    if (!/^postgres(?:ql)?:\/\//.test(DATABASE_URL ?? '')) {
      throw new Error('Target cutover requires DATABASE_URL.');
    }
    return DATABASE_URL;
  }
  if (DATABASE_URL) return DATABASE_URL;
  if (NODE_ENV === 'production' && !MONGODB_URI) throw new Error('Production requires DATABASE_URL or MONGODB_URI.');
  return MONGODB_URI || 'mongodb://127.0.0.1:27017/burnrate';
}

export async function connectDatabase(uri, { postgresPool } = {}) {
  const postgres = /^postgres(?:ql)?:\/\//.test(uri);
  if ((mongoose.connection instanceof PostgresConnection) !== postgres) {
    mongoose.setDriver(postgres ? postgresDriver : mongoDriver);
    for (const model of databaseModels) delete model.$init;
  }
  await mongoose.connect(uri, postgres ? { postgresPool } : {
    serverSelectionTimeoutMS: 5500, w: 'majority', journal: true,
  });
  return mongoose.connection.db;
}

export function databaseEngine() {
  return mongoose.connection instanceof PostgresConnection ? 'postgres' : 'mongo';
}

export function startDatabaseMaintenance() {
  if (mongoose.connection instanceof PostgresConnection) mongoose.connection.startExpiry();
}

export async function supportsTransactions() {
  if (mongoose.connection instanceof PostgresConnection) return true;
  const db = mongoose.connection.db;
  if (!transactionsByDatabase.has(db)) {
    const topology = await db.admin().command({ hello: 1 });
    transactionsByDatabase.set(db, Boolean(topology.setName || topology.msg === 'isdbgrid' || topology.serviceId));
  }
  return transactionsByDatabase.get(db);
}

export async function withRegistrationTransaction(write, { required = false } = {}) {
  if (!(await supportsTransactions())) {
    if (required) throw new Error('Billing requires a MongoDB replica set or sharded cluster.');
    return write(null);
  }
  return mongoose.connection.transaction(write, {
    readPreference: 'primary', writeConcern: { w: 'majority', j: true },
  });
}
