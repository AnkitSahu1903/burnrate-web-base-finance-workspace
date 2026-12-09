import mongoose from 'mongoose';
import { runBillingCycle } from './billing-lifecycle.js';
import { runRunwayEmailChecks } from './notifications.js';
import { runPaymentReminders } from './payment-review.js';
import { runForecastSnapshots } from './planning.js';
import { activateDueSite } from './site-publishing.js';

const jobs = {
  expiry: () => mongoose.connection.expireRecords(),
  website: activateDueSite,
  runway: async () => {
    await runRunwayEmailChecks();
    await runPaymentReminders();
  },
  forecast: runForecastSnapshots,
  billing: runBillingCycle,
};

export function runScheduledWork(pool, name) {
  if (!Object.hasOwn(jobs, name)) throw new Error('Unknown BurnRate job.');
  return runScheduledJob(pool, name, jobs[name]);
}

export async function runScheduledJob(pool, name, work) {
  const client = await pool.connect();
  let held = false;
  try {
    const lock = await client.query('select pg_try_advisory_lock(14437183, hashtext($1)) as held', [name]);
    held = lock.rows[0].held;
    if (!held) return;
    const { rows } = await client.query(`
      select requested_at::text as requested_at from burnrate.scheduled_jobs
      where name = $1 and (completed_at is null or requested_at > completed_at)
        and (retry_at is null or retry_at <= statement_timestamp())
    `, [name]);
    if (!rows.length) return;

    const { requested_at: requestedAt } = rows[0];
    try {
      await work();
    } catch (error) {
      await client.query(`
        update burnrate.scheduled_jobs
        set attempts = attempts + 1,
            retry_at = statement_timestamp() + least(attempts + 1, 10) * interval '30 seconds'
        where name = $1
      `, [name]);
      throw error;
    }
    await client.query(`
      update burnrate.scheduled_jobs
      set completed_at = $2, attempts = 0, retry_at = null where name = $1
    `, [name, requestedAt]);
  } finally {
    // Destroy a session if the unlock fails or its connection has broken.
    let discard = false;
    if (held) {
      try {
        const { rows } = await client.query('select pg_advisory_unlock(14437183, hashtext($1)) as unlocked', [name]);
        discard = !rows[0].unlocked;
      } catch { discard = true; }
    }
    client.release(discard);
  }
}

export function startSupabaseJobs(pool) {
  let pending;
  function poll() {
    if (pending) return;
    pending = Promise.all(Object.entries(jobs).map(([name, work]) =>
      runScheduledJob(pool, name, work).catch((error) =>
        console.error('Supabase scheduled job failed.', name, error.code ?? error.name))))
      .finally(() => { pending = undefined; });
  }
  poll();
  const timer = setInterval(poll, 5_000).unref();
  return async () => {
    clearInterval(timer);
    await pending;
  };
}
