import './compat.ts';
import { Buffer } from 'node:buffer';
import { gunzipSync } from 'node:zlib';
import express from 'express';
import pg from 'pg';
import { createApp } from './source/backend/src/app.js';
import { configuredPublicOrigin, setPublicOrigin } from './source/backend/src/app-origin.js';
import { billingConfig } from './source/backend/src/billing-config.js';
import { connectDatabase, databaseModels } from './source/backend/src/database.js';
import { credentialsEnabled, requireCredentials } from './source/backend/src/integration-credentials.js';
import { supabaseStaffMfaEnabled, validateSupabaseAuth } from './source/backend/src/supabase-auth.js';
import { cmsStorageEnabled, configureHostedCmsStorage, validateSupabaseStorage } from './source/backend/src/supabase-storage.js';
import packedReportFont from './report-font.js';

const productionProject = 'https://ynjkzoyfbbpjykurfufe.supabase.co';
const projectOrigin = Deno.env.get('SUPABASE_URL');
const isProductionProject = projectOrigin === productionProject;
const defaultOrigins: Record<string, string> = {
  'https://idgltuhoheuxnbbynkbp.supabase.co':
    'https://burnrate-web-base-finance-workspace-git-1c66c6-csankitsahu-1863.vercel.app',
  [productionProject]:
    'https://burnrate-web-base-finance-workspace.vercel.app',
};
const publicOrigin = Deno.env.get('BURNRATE_WEB_ORIGIN') ?? defaultOrigins[projectOrigin ?? ''];
if (publicOrigin) setPublicOrigin(publicOrigin);
if (isProductionProject) {
  const key = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default;
  configureHostedCmsStorage(productionProject, key);
}

const app = express();
app.disable('x-powered-by');

let initialization: Promise<unknown> | undefined;
let phase = 'runtime configuration';

function initialize() {
  initialization ??= (async () => {
    phase = 'runtime configuration';
    const database = new URL(Deno.env.get('BURNRATE_EDGE_DATABASE_URL') ?? 'invalid:');
    const origin = new URL(configuredPublicOrigin() ?? 'invalid:');
    const ca = Deno.env.get('BURNRATE_DATABASE_CA_PEM');
    if (Deno.env.get('NODE_ENV') !== 'production' || origin.protocol !== 'https:' ||
        origin.href !== origin.origin + '/' || !ca ||
        !['postgres:', 'postgresql:'].includes(database.protocol) ||
        !database.hostname.endsWith('.pooler.supabase.com') ||
        !database.username.startsWith('burnrate_runtime.') ||
        database.port !== '6543' || database.search || database.hash) {
      throw new Error('Invalid Edge API configuration.');
    }
    phase = 'billing configuration';
    billingConfig();
    phase = 'authentication configuration';
    validateSupabaseAuth();
    if (supabaseStaffMfaEnabled()) requireCredentials();
    phase = 'CMS storage configuration';
    await validateSupabaseStorage({ checkBucket: isProductionProject });
    phase = 'PostgreSQL schema';

    const pool = new pg.Pool({
      connectionString: database.href,
      ssl: { ca, rejectUnauthorized: true },
      max: 3,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 5000,
    });
    pool.on('error', () => console.error('BurnRate Edge API database connection closed.'));
    try {
      await connectDatabase(database.href, { postgresPool: pool });
      await Promise.all(databaseModels.map((model) => model.init()));
      console.info('BurnRate Edge API ready.', JSON.stringify({
        google: Boolean(Deno.env.get('GOOGLE_CLIENT_ID') && Deno.env.get('GOOGLE_CLIENT_SECRET')),
        workspaceGoogle: Boolean(Deno.env.get('GOOGLE_WORKSPACE_CLIENT_ID') && Deno.env.get('GOOGLE_WORKSPACE_CLIENT_SECRET')),
        integrationEncryption: credentialsEnabled(),
        cmsStorage: cmsStorageEnabled(),
      }));
    } catch (error) {
      await pool.end().catch(() => {});
      throw error;
    }
  })().catch((error) => {
    initialization = undefined;
    const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,50}$/.test(error.code)
      ? error.code : 'initialization';
    console.error('BurnRate Edge API startup failed.', phase, code);
    throw error;
  });
  return initialization;
}

const reportFont = gunzipSync(Buffer.from(packedReportFont, 'base64'));
const api = createApp({
  serveWeb: false, streamLedger: false, reportFont,
  hostedAdmin: isProductionProject && Deno.env.get('ADMIN_PORTAL_ENABLED') !== 'false',
  hostedNative: isProductionProject && Deno.env.get('BURNRATE_NATIVE_ENABLED') !== 'false',
});
const mounts = ['/burnrate-web-api', '/functions/v1/burnrate-web-api'];

app.use(mounts, (
  request: { path: string },
  response: { status(code: number): { json(body: { status: string }): void }; set(name: string, value: string): void; sendStatus(code: number): void },
  next: () => void,
) => {
  if (!request.path.startsWith('/api/')) return response.sendStatus(404);
  const unavailable = () => {
    response.set('Cache-Control', 'no-store');
    response.status(503).json({ status: 'unavailable' });
  };
  void initialize().then(() => next(), unavailable);
}, api);
app.use((_request: unknown, response: { sendStatus(code: number): void }) => response.sendStatus(404));
app.listen(8000, '0.0.0.0');
