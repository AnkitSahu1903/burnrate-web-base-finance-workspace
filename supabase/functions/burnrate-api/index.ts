import './compat.ts';
import { createHash } from 'node:crypto';
import express from 'express';
import pg from 'pg';
import { configuredPublicOrigin, setPublicOrigin } from './source/backend/src/app-origin.js';
import { connectDatabase, databaseModels } from './source/backend/src/database.js';
import { billingConfig } from './source/backend/src/billing-config.js';
import { mailState } from './source/backend/src/auth.js';
import { runScheduledWork } from './source/backend/src/scheduled-jobs.js';

interface EdgeResponse {
  status(code: number): this;
  set(name: string, value: string): this;
  json(body: { status: string }): void;
  sendStatus(code: number): void;
}

if (Deno.env.get('SUPABASE_URL') === 'https://ynjkzoyfbbpjykurfufe.supabase.co') {
  const origin = Deno.env.get('BURNRATE_WEB_ORIGIN') ?? 'https://burnrate-web-base-finance-workspace.vercel.app';
  setPublicOrigin(origin);
}

const app = express();
app.disable('x-powered-by');
let initialization: Promise<pg.Pool> | undefined;
let jobLocks: pg.Pool | undefined;

function initialize() {
  initialization ??= (async () => {

    const connection = new URL(Deno.env.get('BURNRATE_EDGE_DATABASE_URL') ?? 'invalid:');
    const origin = new URL(configuredPublicOrigin() ?? 'invalid:');
    const ca = Deno.env.get('BURNRATE_DATABASE_CA_PEM');
    if (Deno.env.get('NODE_ENV') !== 'production' || origin.protocol !== 'https:' || origin.href !== origin.origin + '/' || !ca ||
        !['postgres:', 'postgresql:'].includes(connection.protocol) ||
        !connection.hostname.endsWith('.pooler.supabase.com') ||
        !connection.username.startsWith('burnrate_runtime.') ||
        connection.port !== '6543' || connection.search || connection.hash) throw new Error('Missing or invalid Edge configuration.');
    const pool = new pg.Pool({
      connectionString: connection.href,
      ssl: { ca, rejectUnauthorized: true },
      max: 3,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 5000,
    });
    const billing = billingConfig();
    if (billing.mode === 'production' && (!billing.paymentLinksEnabled || !mailState().mail)) {
      throw new Error('The live billing and mail configuration is required.');
    }
    await connectDatabase(connection.href, { postgresPool: pool });
    await Promise.all(databaseModels.map((model) => model.init()));
    return pool;
  })().catch((error) => {
    initialization = undefined;
    const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,50}$/.test(error.code) ? error.code : 'initialization';
    console.error('BurnRate Edge startup failed.', code);
    throw error;
  });
  return initialization;
}

const mounts = ['/burnrate-api', '/functions/v1/burnrate-api'];
const cronPaths = mounts.map((mount) => mount + '/internal/jobs');
const cronNames = new Set(['website', 'runway', 'forecast', 'billing']);
const parseTicketBody = express.json({ limit: '1kb', inflate: false });

async function handleJob(ticket: string, name: string, response: EdgeResponse) {
  const pool = await initialize();
  const digest = createHash('sha256').update(ticket).digest('hex');
  const consumed = await pool.query(`
    delete from burnrate.edge_job_tickets
    where job = $1 and digest = $2 and valid_until > statement_timestamp()
    returning job
  `, [name, digest]);
  if (consumed.rowCount !== 1) return response.sendStatus(401);
  if (!jobLocks) {
    const connection = new URL(Deno.env.get('BURNRATE_EDGE_DATABASE_URL')!);
    connection.port = '5432';
    jobLocks = new pg.Pool({
      connectionString: connection.href,
      ssl: { ca: Deno.env.get('BURNRATE_DATABASE_CA_PEM'), rejectUnauthorized: true },
      max: 2,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 5000,
    });
    jobLocks.on('error', () => console.error('BurnRate Edge job lock pool connection closed.'));
  }
  await runScheduledWork(jobLocks, name);
  return response.sendStatus(204);
}

app.post(cronPaths, parseTicketBody, (request: { get(name: string): string | undefined; body?: { name?: string } }, response: EdgeResponse) => {
  const ticket = request.get('x-burnrate-cron-ticket');
  const name = request.body?.name;
  response.set('Cache-Control', 'no-store');
  if (Deno.env.get('BURNRATE_EDGE_ENABLE') !== 'true') return response.sendStatus(503);
  if (!ticket || !/^[a-f0-9]{64}$/.test(ticket) || !name || !cronNames.has(name)) return response.sendStatus(401);
  void handleJob(ticket, name, response).catch(() => {
    console.error('BurnRate Edge scheduled job failed.', name);
    response.sendStatus(503);
  });
});

app.get(mounts.map((mount) => mount + '/api/health'), (_request: unknown, response: EdgeResponse) => {
  response.set('Cache-Control', 'no-store');
  const unavailable = () => response.status(503).json({ status: 'unavailable' });
  if (Deno.env.get('BURNRATE_EDGE_ENABLE') !== 'true') return unavailable();
  void initialize().then(() => response.status(200).json({ status: 'ok' }), unavailable);
});
if (Deno.env.get('BURNRATE_EDGE_WEBHOOKS') === 'true') {
  const webhookPaths = new Set(['/api/billing/razorpay/webhook', '/api/billing/cashfree/webhook']);
  const { createApp } = await import('./source/backend/src/app.js');
  const receiver = createApp({ serveWeb: false });
  app.use(mounts, (
    request: { method: string; path: string },
    response: EdgeResponse,
    next: () => void,
  ) => {
    response.set('Cache-Control', 'no-store');
    if (request.method !== 'POST' || !webhookPaths.has(request.path)) return response.sendStatus(404);
    if (Deno.env.get('BURNRATE_EDGE_ENABLE') !== 'true') return response.sendStatus(503);
    void initialize().then(next, () => response.sendStatus(503));
  }, receiver);
}
app.use((_request: unknown, response: EdgeResponse) => response.sendStatus(404));
app.listen(8000, '0.0.0.0');
