import { adminEnabled, singleMaster } from './admin-auth.js';
import { bootstrapAdminInvitation } from './admin-staff.js';
import { startWebsitePublishing } from './site-publishing.js';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { connectDatabase, databaseModels, databaseUri, startDatabaseMaintenance } from './database.js';
import { billingConfig } from './billing-config.js';
import { startBillingWorker } from './billing-lifecycle.js';
import { startForecastSnapshots } from './planning.js';
import { startRunwayEmails } from './notifications.js';
import { startPaymentReminders } from './payment-review.js';
import { startSupabaseJobs } from './scheduled-jobs.js';
import { supabaseStaffMfaEnabled, validateSupabaseAuth } from './supabase-auth.js';
import { requireCredentials } from './integration-credentials.js';
import { validateSupabaseStorage } from './supabase-storage.js';

let jobDriver;
let stopJobs;

try {
  const uri = databaseUri();
  jobDriver = process.env.BURNRATE_JOB_DRIVER || 'local';
  if (!['local', 'off', 'supabase'].includes(jobDriver)) throw new Error('Invalid BURNRATE_JOB_DRIVER.');
  if (jobDriver === 'supabase' && new URL(uri).port === '6543') {
    throw new Error('Supabase scheduled jobs require a direct or session-mode database connection.');
  }
  if (process.env.NODE_ENV === 'production' && !process.env.APP_URL?.startsWith('https://')) {
    console.error('Production requires an HTTPS APP_URL.');
    process.exit(1);
  }
  if (process.env.BURNRATE_STANDBY === 'true') jobDriver = 'off';
  validateSupabaseAuth();
  if (supabaseStaffMfaEnabled()) requireCredentials();
  await validateSupabaseStorage();
  const db = await connectDatabase(uri);
  billingConfig();
  await Promise.all(databaseModels.map((model) => model.init()));
  console.log(`BurnRate connected to database ${db.databaseName}`);
} catch (error) {
  console.error('Unable to initialize the database. Check the backend database connection and schema.', error.name, error.code ?? '');
  await mongoose.disconnect();
  process.exit(1);
}
const port = Number(process.env.PORT || 4000);
const server = createApp().listen(port, process.env.HOST || '127.0.0.1', () => {
  console.log(`BurnRate API listening on port ${port}`);
  if (jobDriver === 'supabase') stopJobs = startSupabaseJobs(mongoose.connection.pool);
  if (jobDriver !== 'local') return;
  startDatabaseMaintenance();
  startWebsitePublishing();
  if (process.env.NODE_ENV === 'production' && process.env.ADMIN_BOOTSTRAP_EMAIL && adminEnabled() && singleMaster()) {
    void bootstrapAdminInvitation(process.env.ADMIN_BOOTSTRAP_EMAIL, { once: true }).then((message) => {
      if (message) console.log('Initial admin invitation sent.');
    }).catch((error) => console.error('Could not send the initial admin invitation.', error.status ?? error.name));
  }
  startRunwayEmails();
  startPaymentReminders();
  startForecastSnapshots();
  startBillingWorker();
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    const drained = stopJobs?.();
    server.close(async () => {
      await drained;
      await mongoose.disconnect();
      process.exit(0);
    });
  });
}
