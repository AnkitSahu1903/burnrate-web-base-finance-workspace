import './compat.ts';
import { Buffer } from 'node:buffer';
import { gunzipSync } from 'node:zlib';
import express from 'express';
import pg from 'pg';
import { createApp } from './source/backend/src/app.js';
import { configuredPublicOrigin, setPublicOrigin } from './source/backend/src/app-origin.js';
import { billingConfig } from './source/backend/src/billing-config.js';
import { connectDatabase, databaseModels } from './source/backend/src/database.js';
import { requireCredentials } from './source/backend/src/integration-credentials.js';
import { supabaseStaffMfaEnabled, validateSupabaseAuth } from './source/backend/src/supabase-auth.js';
import { validateSupabaseStorage } from './source/backend/src/supabase-storage.js';
import packedReportFont from './report-font.js';

const projectOrigin = Deno.env.get('SUPABASE_URL');
const defaultOrigins: Record<string, string> = {
  'https://idgltuhoheuxnbbynkbp.supabase.co':
    'https://burnrate-web-base-finance-workspace-git-1c66c6-csankitsahu-1863.vercel.app',
  'https://ynjkzoyfbbpjykurfufe.supabase.co':
    'https://burnrate-web-base-finance-workspace.vercel.app',
};
const publicOrigin = Deno.env.get('BURNRATE_WEB_ORIGIN') ?? defaultOrigins[projectOrigin ?? ''];
if (publicOrigin) setPublicOrigin(publicOrigin);

const app = express();
app.disable('x-powered-by');

let initialization: Promise<unknown> | undefined;

function initialize() {
  initialization ??= (async () => {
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
    billingConfig();
    validateSupabaseAuth();
    if (supabaseStaffMfaEnabled()) requireCredentials();
    validateSupabaseStorage();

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
    } catch (error) {
      await pool.end().catch(() => {});
      throw error;
    }
  })().catch((error) => {
    initialization = undefined;
    const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,50}$/.test(error.code)
      ? error.code : 'initialization';
    console.error('BurnRate Edge API startup failed.', code);
    throw error;
  });
  return initialization;
}

const reportFont = gunzipSync(Buffer.from(packedReportFont, 'base64'));
const api = createApp({ serveWeb: false, streamLedger: false, reportFont });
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
