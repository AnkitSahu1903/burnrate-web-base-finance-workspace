import { existsSync } from 'node:fs';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { Company, Entry, GoogleFlow, Integration, PendingSignup, Session, User } from './models.js';
import { startRunwayEmails } from './notifications.js';

if (existsSync('.env')) process.loadEnvFile('.env');
if (process.env.NODE_ENV === 'production') {
  if (!process.env.MONGODB_URI || !process.env.APP_URL?.startsWith('https://')) {
    throw new Error('Production requires MONGODB_URI and an HTTPS APP_URL.');
  }
}
const port = Number(process.env.PORT || 4000);
await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/burnrate', { serverSelectionTimeoutMS: 5500 });
await Promise.all([Company.init(), Entry.init(), GoogleFlow.init(), Integration.init(), PendingSignup.init(), Session.init(), User.init()]);
const server = createApp().listen(port, process.env.HOST || '127.0.0.1', () => {
  console.log(`BurnRate API listening on port ${port}`);
  startRunwayEmails();
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(async () => {
    await mongoose.disconnect();
    process.exit(0);
  }));
}
