import { supabaseEndpoint } from '../backend/src/supabase-endpoint.js';

export function migrationTarget({ apply }) {
  const origin = supabaseEndpoint();
  const database = new URL(process.env.BURNRATE_MIGRATION_DATABASE_URL || 'invalid:');
  const project = /^([a-z]{20})\.supabase\.co$/.exec(new URL(origin).hostname)?.[1];
  if (!project || database.searchParams.get('sslmode') !== 'verify-full' ||
      (database.hostname !== `db.${project}.supabase.co` &&
        !(database.hostname.endsWith('.pooler.supabase.com') && decodeURIComponent(database.username).endsWith('.' + project)))) {
    throw new Error('Use the corresponding Supabase project and a TLS-verified database URL.');
  }
  const key = process.env.BURNRATE_SUPABASE_SECRET_KEY;
  if (apply && (!key?.startsWith('sb_secret_') || process.env.BURNRATE_MIGRATION_PROJECT !== project)) {
    throw new Error('Set the Supabase server secret and explicitly confirm the migration project.');
  }
  return { origin, key };
}
