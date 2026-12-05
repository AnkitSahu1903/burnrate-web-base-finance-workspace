import mongoose from 'mongoose';
import { billingConfig } from '../backend/src/billing-config.js';
import { runBillingCycle } from '../backend/src/billing-lifecycle.js';
import { connectDatabase, databaseCutover, databaseModels, databaseUri, supportsTransactions } from '../backend/src/database.js';

try {
  const uri = databaseUri();
  if (databaseCutover()) {
    console.log('Billing cycle paused for database cutover.');
  } else {
    if (!billingConfig().enabled) throw new Error('Configure the payment gateway before running the billing worker.');
    await connectDatabase(uri);
    if (!(await supportsTransactions())) throw new Error('Billing requires a MongoDB replica set.');
    await Promise.all(databaseModels.map((model) => model.init()));
    await runBillingCycle();
  }
} catch (error) {
  console.error('BurnRate billing worker failed:', error.name, error.code || '');
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
