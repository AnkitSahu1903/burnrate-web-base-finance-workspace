import pg from 'pg';
import { migrationTarget } from './supabase-migration-target.js';
import { mirrorCmsObject, readCmsObject, validateSupabaseStorage } from '../backend/src/supabase-storage.js';

const pool = new pg.Pool({ connectionString: process.env.BURNRATE_MIGRATION_DATABASE_URL, connectionTimeoutMillis: 10_000 });
try {
  if (process.env.BURNRATE_STORAGE_CMS !== 'true' || !process.env.BURNRATE_MIGRATION_DATABASE_URL) {
    throw new Error('Set the operator database connection and storage configuration.');
  }
  const apply = process.argv.includes('--apply');
  migrationTarget({ apply });
  validateSupabaseStorage();
  let after = '';
  let checked = 0;
  for (;;) {
    const { rows } = await pool.query(`
      select a.id, a.mime, a.data, a.bytes, o.sha256 from burnrate.cms_assets as a
      left join burnrate.cms_asset_objects as o on o.asset_id = a.id
      where a.id > $1 order by a.id limit 20
    `, [after]);
    if (!rows.length) break;
    for (const item of rows) {
      if (!item.data || item.bytes !== item.data.length) throw new Error('Stored CMS asset size differs from metadata.');
      if (apply) await mirrorCmsObject(pool, item);
      else if (item.sha256) await readCmsObject(item.id, item.sha256, item.bytes);
      checked++;
    }
    after = rows.at(-1).id;
  }
  console.log(`Checked ${checked} CMS records. ${apply ? 'Uploaded and verified every object.' : 'Verified existing objects where present.'}`);
} catch {
  console.error('CMS Storage verification or upload failed. Check the private bucket, database and server credentials.');
  process.exitCode = 1;
} finally { await pool.end(); }
