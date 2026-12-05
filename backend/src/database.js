import { existsSync } from 'node:fs';
import mongoose from 'mongoose';
import { PostgresConnection, PostgresCollection } from './postgres-driver.js';
import { cmsModels } from './cms-models.js';
import { adminModels } from './admin-models.js';
import { billingModels } from './billing-models.js';
import { BankReview, ForecastSnapshot, PlannedPayment, SavedScenario, Company, EmailDelivery, Entry, GoogleFlow, Integration, PendingSignup, Session, User } from './models.js';

export const databaseModels = [Company, User, PendingSignup, Session, Entry, EmailDelivery, GoogleFlow, Integration, BankReview, PlannedPayment, SavedScenario, ForecastSnapshot, ...billingModels, ...adminModels, ...cmsModels];
const postgresDriver = { Connection: PostgresConnection, Collection: PostgresCollection };

export function databaseUri() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const { DATABASE_URL } = process.env;
  if (!DATABASE_URL) throw new Error('Set DATABASE_URL to the BurnRate PostgreSQL connection string.');
  return DATABASE_URL;
}

export async function connectDatabase(uri, { postgresPool } = {}) {
  if (!/^postgres(?:ql)?:\/\//.test(uri ?? '')) throw new Error('BurnRate requires a PostgreSQL connection string.');
  if (!(mongoose.connection instanceof PostgresConnection)) {
    mongoose.setDriver(postgresDriver);
    for (const model of databaseModels) delete model.$init;
  }
  await mongoose.connect(uri, { postgresPool });
  return mongoose.connection.db;
}

export function startDatabaseMaintenance() {
  mongoose.connection.startExpiry();
}

export function withRegistrationTransaction(write) {
  return mongoose.connection.transaction(write);
}
