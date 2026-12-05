import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { runScheduledJob } from '../src/scheduled-jobs.js';
import { mirrorCmsObject, readCmsObject } from '../src/supabase-storage.js';
import { openTestDatabase } from '../testing/database.js';

test('the runtime role is restricted and Cron work is claimed without losing a concurrent tick', {
  skip: !process.env.TEST_DATABASE_URL,
}, async (context) => {
  const close = await openTestDatabase(`burnrate_runtime_test_${randomUUID().replaceAll('-', '')}`);
  context.after(close);
  const owner = mongoose.connection.pool;
  const runtime = await owner.connect();
  try {
    await runtime.query('set role burnrate_runtime');
    assert.equal((await runtime.query('select count(*) from burnrate.entries')).rows[0].count, '0');
    await assert.rejects(runtime.query('select * from burnrate.mongo_archive'), { code: '42501' });
    await assert.rejects(runtime.query("insert into burnrate.scheduled_jobs values ('billing', now())"), { code: '42501' });
    const { rows: [ticketPermissions] } = await runtime.query(`
      select has_table_privilege(current_user, 'burnrate.edge_job_tickets', 'INSERT') as issue,
             has_table_privilege(current_user, 'burnrate.edge_job_tickets', 'DELETE') as consume
    `);
    assert.deepEqual(ticketPermissions, { issue: false, consume: true });
    await assert.rejects(runtime.query('select token from burnrate.edge_job_dispatch'), { code: '42501' });
    const { rows } = await runtime.query(`select count(*) from pg_tables where schemaname = 'burnrate' and not rowsecurity`);
    assert.equal(rows[0].count, '0');
  } finally {
    await runtime.query('reset role');
    runtime.release();
  }

  await owner.query("insert into burnrate.scheduled_jobs (name, requested_at) values ('billing', '2026-12-05 01:00:00.000001+00')");
  let started;
  const entered = new Promise((resolve) => { started = resolve; });
  let finish;
  const blocked = new Promise((resolve) => { finish = resolve; });
  const first = runScheduledJob(owner, 'billing', async () => { started(); await blocked; });
  await entered;
  try {
    await runScheduledJob(owner, 'billing', () => assert.fail('A second worker ran the same tick.'));
    await owner.query("update burnrate.scheduled_jobs set requested_at = '2026-12-05 01:00:00.000002+00' where name = 'billing'");
  } finally {
    finish();
    await first;
  }
  let runs = 0;
  await runScheduledJob(owner, 'billing', () => { runs++; });
  await runScheduledJob(owner, 'billing', () => { runs++; });
  assert.equal(runs, 1);
});

test('CMS Storage records only byte-verified private objects', async (context) => {
  const previous = process.env.BURNRATE_SUPABASE_URL;
  process.env.BURNRATE_SUPABASE_URL = 'https://storage.example.test';
  context.after(() => {
    if (previous === undefined) delete process.env.BURNRATE_SUPABASE_URL;
    else process.env.BURNRATE_SUPABASE_URL = previous;
  });
  const data = Buffer.from([0, 12, 255]);
  const id = '644000000000000000000123';
  const hash = createHash('sha256').update(data).digest('hex');
  const requests = [];
  let corrupted = false;
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push(url);
    if (options.method === 'POST') return new Response(null, { status: 201 });
    return new Response(corrupted ? Buffer.from([0, 12, 0]) : data);
  });
  let recorded;
  await mirrorCmsObject({ query: (_sql, values) => { recorded = values; } }, { id, data, mime: 'image/png' });
  assert.deepEqual(recorded, [id, hash, data.length]);
  assert.ok(requests[1].includes('/object/authenticated/burnrate-cms/'));
  corrupted = true;
  await assert.rejects(readCmsObject(id, hash, data.length), /integrity/);
});

test('standby allows health checks and prevents application and payment writes', async (context) => {
  const previous = process.env.BURNRATE_STANDBY;
  process.env.BURNRATE_STANDBY = 'true';
  const app = createApp();
  if (previous === undefined) delete process.env.BURNRATE_STANDBY;
  else process.env.BURNRATE_STANDBY = previous;
  const server = app.listen(0, '127.0.0.1');
  context.after(() => server.close());
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const webhook = await fetch(base + '/api/billing/razorpay/webhook', { method: 'POST' });
  assert.equal(webhook.status, 503);
  assert.equal((await webhook.json()).message, 'BurnRate is in standby.');
  const site = await fetch(base + '/api/website');
  assert.equal(site.status, 503);
  assert.equal((await site.json()).message, 'BurnRate is in standby.');
});
