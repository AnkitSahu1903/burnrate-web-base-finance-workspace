import { createPublicKey, verify } from 'node:crypto';

const jwtSegment = /^[A-Za-z0-9_-]+$/;
const cache = new Map();

async function loadKeys(url) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('Identity provider keys are unavailable.');
  const { keys } = await response.json();
  const maxAge = Number(response.headers.get('cache-control')?.match(/\bmax-age=(\d+)/i)?.[1] ?? 300);
  const fetchedAt = Date.now();
  return { keys, fetchedAt, expiresAt: fetchedAt + Math.min(maxAge, 3600) * 1000 };
}

async function refreshKeys(url) {
  let entry = cache.get(url);
  if (!entry?.loading) {
    entry = { loading: loadKeys(url) };
    cache.set(url, entry);
  }
  try {
    const loaded = await entry.loading;
    cache.set(url, loaded);
    return loaded;
  } catch (error) {
    cache.delete(url);
    throw error;
  }
}

async function signingKey(url, kid) {
  let entry = cache.get(url);
  if (!entry?.keys || entry.expiresAt <= Date.now()) entry = await refreshKeys(url);
  const matches = (key) => key.kid === kid && key.kty === 'RSA' &&
    (key.use === undefined || key.use === 'sig') && (key.alg === undefined || key.alg === 'RS256');
  let jwk = entry.keys.find(matches);
  if (!jwk && Date.now() - entry.fetchedAt >= 30_000) jwk = (await refreshKeys(url)).keys.find(matches);
  if (!jwk) throw new Error('Unknown identity provider signing key.');
  return createPublicKey({ key: jwk, format: 'jwk' });
}

export async function verifyIdentityToken(value, { keysUrl, issuers, audience, nonce }) {
  const parts = typeof value === 'string' && value.length <= 16_384 ? value.split('.') : [];
  if (parts.length !== 3 || !parts.every((part) => jwtSegment.test(part))) throw new Error('Invalid identity token.');
  const [header, payload, signature] = parts;
  const { alg, kid } = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
  if (alg !== 'RS256' || typeof kid !== 'string' || !kid || kid.length > 256) throw new Error('Invalid identity token header.');
  const key = await signingKey(keysUrl, kid);
  if (!verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), key, Buffer.from(signature, 'base64url'))) {
    throw new Error('Invalid identity token signature.');
  }
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  const now = Date.now() / 1000;
  if (!issuers.includes(claims.iss) || claims.aud !== audience || (claims.azp !== undefined && claims.azp !== audience) ||
      typeof nonce !== 'string' || claims.nonce !== nonce || !Number.isFinite(claims.exp) || claims.exp <= now ||
      !Number.isFinite(claims.iat) || claims.iat > now + 60 || claims.iat >= claims.exp ||
      (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now + 60)) ||
      typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) {
    throw new Error('Invalid identity token claims.');
  }
  return claims;
}
