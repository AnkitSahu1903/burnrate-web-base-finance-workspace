import { createHash } from 'node:crypto';
import { supabaseEndpoint } from './supabase-endpoint.js';

export const cmsStorageEnabled = () => process.env.BURNRATE_STORAGE_CMS === 'true';

export function validateSupabaseStorage() {
  if (!cmsStorageEnabled()) return;
  supabaseEndpoint();
  if (!process.env.BURNRATE_SUPABASE_SECRET_KEY?.startsWith('sb_secret_')) {
    throw new Error('Set BURNRATE_SUPABASE_SECRET_KEY in the backend runtime secret manager.');
  }
}

const checksum = (data) => createHash('sha256').update(data).digest('hex');

function objectRequest(id, sha, download, options) {
  if (!/^[a-f\d]{24}$/.test(id) || !/^[a-f\d]{64}$/.test(sha)) throw new Error('Invalid CMS object identity.');
  const prefix = download ? 'object/authenticated' : 'object';
  return fetch(`${supabaseEndpoint()}/storage/v1/${prefix}/burnrate-cms/${id}/${sha}`, {
    ...options, redirect: 'error', signal: AbortSignal.timeout(8_000),
    headers: { apikey: process.env.BURNRATE_SUPABASE_SECRET_KEY, ...options?.headers },
  });
}

export async function readCmsObject(id, sha, bytes) {
  const response = await objectRequest(id, sha, true);
  if (!response.ok) throw new Error('CMS object download failed.');
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length !== bytes || checksum(data) !== sha) throw new Error('CMS object integrity check failed.');
  return data;
}

export async function mirrorCmsObject(pool, { id, data, mime }) {
  const sha = checksum(data);
  const response = await objectRequest(id, sha, false, {
    method: 'POST', headers: { 'Content-Type': mime, 'x-upsert': 'true' }, body: data,
  });
  if (!response.ok) throw new Error('CMS object upload failed.');
  await readCmsObject(id, sha, data.length);
  await pool.query(`
    insert into burnrate.cms_asset_objects (asset_id, sha256, bytes)
    values ($1, $2, $3) on conflict (asset_id) do update
    set sha256 = excluded.sha256, bytes = excluded.bytes
  `, [id, sha, data.length]);
}

export async function cmsObject(pool, id) {
  const { rows } = await pool.query('select sha256, bytes from burnrate.cms_asset_objects where asset_id = $1', [id]);
  const object = rows[0];
  return object ? readCmsObject(id, object.sha256, object.bytes) : null;
}
