const maximumBytes = 64 * 1024;
const text = new TextEncoder();
const providers = {
  razorpay: {
    signature: 'x-razorpay-signature',
    secret: 'RAZORPAY_WEBHOOK_SECRET',
    decode: (value) => /^[a-f\d]{64}$/i.test(value) ? Uint8Array.from(value.match(/../g), (octet) => parseInt(octet, 16)) : null,
    headers: ['x-razorpay-signature', 'x-razorpay-event-id'],
  },
  cashfree: {
    signature: 'x-webhook-signature',
    secret: 'CASHFREE_CLIENT_SECRET',
    decode: (value) => /^[A-Za-z0-9+/]{43}=$/.test(value) ?
      Uint8Array.from(atob(value), (character) => character.charCodeAt(0)) : null,
    headers: ['x-webhook-signature', 'x-webhook-timestamp'],
  },
};

async function readBytes(request) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const buffer = new Uint8Array(maximumBytes);
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return buffer.subarray(0, size);
    if (size + value.length > maximumBytes) {
      await reader.cancel();
      return null;
    }
    buffer.set(value, size);
    size += value.length;
  }
}

async function verify(provider, request, config, secret, raw) {
  const signature = config.decode(request.headers.get(config.signature) ?? '');
  if (!signature) return false;
  let message = raw;
  if (provider === 'cashfree') {
    const timestamp = request.headers.get('x-webhook-timestamp') ?? '';
    if (!/^\d{10,16}$/.test(timestamp)) return false;
    const prefix = text.encode(timestamp);
    message = new Uint8Array(prefix.length + raw.length);
    message.set(prefix);
    message.set(raw, prefix.length);
  }
  const key = await crypto.subtle.importKey('raw', text.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, signature, message);
}

const respond = (status) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });

export function billingWebhookRelay(env, forward = fetch) {
  return async (request) => {
    const pathname = new URL(request.url).pathname;
    const provider = /\/billing-webhook\/(razorpay|cashfree)$/.exec(pathname)?.[1];
    if (!provider) return respond(404);
    if (request.method !== 'POST') return respond(405);
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return respond(415);
    const encoding = request.headers.get('content-encoding');
    if (encoding && encoding.toLowerCase() !== 'identity') return respond(415);
    if (Number(request.headers.get('content-length')) > maximumBytes) return respond(413);

    const config = providers[provider];
    const secret = env(config.secret);
    if (!secret || env('BURNRATE_WEBHOOK_PROVIDER') !== provider) return respond(503);
    let origin;
    try {
      origin = new URL(env('BURNRATE_WEBHOOK_ORIGIN') ?? '');
      if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') return respond(503);
    } catch { return respond(503); }

    try {
      const raw = await readBytes(request);
      if (!raw) return respond(413);
      if (!await verify(provider, request, config, secret, raw)) return respond(401);
      const headers = new Headers({ 'Content-Type': 'application/json' });
      for (const name of config.headers) {
        const value = request.headers.get(name);
        if (value) headers.set(name, value);
      }
      // The receiver verifies the same signature and owns provider deduplication.
      const edgeFunction = env('BURNRATE_WEBHOOK_RECEIVER') === 'burnrate-web-api' ? 'burnrate-web-api' : 'burnrate-api';
      const mount = origin.origin === env('SUPABASE_URL') ? `/functions/v1/${edgeFunction}` : '';
      const upstream = await forward(new URL(`${mount}/api/billing/${provider}/webhook`, origin), {
        method: 'POST', headers, body: raw, redirect: 'error', signal: AbortSignal.timeout(15_000),
      });
      await upstream.body?.cancel();
      return respond(upstream.ok ? 204 : 502);
    } catch { return respond(502); }
  };
}
