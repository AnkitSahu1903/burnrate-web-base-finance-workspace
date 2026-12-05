import { adminEnabled, singleMaster } from './admin-auth.js';
import { bootstrapAdminInvitation } from './admin-staff.js';
import { startWebsitePublishing } from './site-publishing.js';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { connectDatabase, databaseCutover, databaseModels, databaseUri, startDatabaseMaintenance, supportsTransactions } from './database.js';
import { billingConfig } from './billing-config.js';
import { startBillingWorker } from './billing-lifecycle.js';
import { startForecastSnapshots } from './planning.js';
import { startRunwayEmails } from './notifications.js';

try {
  const uri = databaseUri();
  if (process.env.NODE_ENV === 'production' && !process.env.APP_URL?.startsWith('https://')) {
    console.error('Production requires an HTTPS APP_URL.');
    process.exit(1);
  }
  const db = await connectDatabase(uri);
  const billing = billingConfig();
  if ((billing.enabled || billing.paymentLinksEnabled) && !(await supportsTransactions())) throw new Error('Billing requires a MongoDB replica set.');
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
  if (databaseCutover()) return;
  startDatabaseMaintenance();
  startWebsitePublishing();
  if (process.env.NODE_ENV === 'production' && process.env.ADMIN_BOOTSTRAP_EMAIL && adminEnabled() && singleMaster()) {
    void bootstrapAdminInvitation(process.env.ADMIN_BOOTSTRAP_EMAIL, { once: true }).then((message) => {
      if (message) console.log('Initial admin invitation sent.');
    }).catch((error) => console.error('Could not send the initial admin invitation.', error.status ?? error.name));
  }
  startRunwayEmails();
  startForecastSnapshots();
  startBillingWorker();
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(async () => {
    await mongoose.disconnect();
    process.exit(0);
  }));
}
