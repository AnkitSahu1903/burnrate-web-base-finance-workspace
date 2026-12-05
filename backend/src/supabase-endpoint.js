export function supabaseEndpoint(url = process.env.BURNRATE_SUPABASE_URL) {
  const endpoint = new URL(url || 'invalid:');
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname);
  if (endpoint.href !== endpoint.origin + '/' ||
      (endpoint.protocol !== 'https:' && !(local && endpoint.protocol === 'http:' && process.env.NODE_ENV !== 'production'))) {
    throw new Error('Set BURNRATE_SUPABASE_URL to the authorized Supabase project origin.');
  }
  return endpoint.origin;
}
