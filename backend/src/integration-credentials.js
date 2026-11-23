import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { HttpError, string } from './validation.js';

export function credentialsEnabled() {
  return /^[a-f\d]{64}$/i.test(process.env.INTEGRATION_ENCRYPTION_KEY || '');
}

export function requireCredentials() {
  if (!credentialsEnabled()) throw new HttpError(503, 'Integration credential storage needs server setup.');
  return Buffer.from(process.env.INTEGRATION_ENCRYPTION_KEY, 'hex');
}

export function seal(value, context) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', requireCredentials(), iv).setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}

export function unseal(value, context) {
  const key = requireCredentials();
  try {
    const buffer = Buffer.from(value, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, buffer.subarray(0, 12));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(buffer.subarray(12, 28));
    return Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    throw new HttpError(409, 'The saved credential could not be decrypted. Reconnect this integration.');
  }
}

export function credential(value, label) {
  const secret = string(value, label, 4096);
  if (!/^[\x21-\x7e]+$/.test(secret)) throw new HttpError(400, `Enter a valid ${label.toLowerCase()}.`);
  return secret;
}

export async function integrationFetch(name, url, options = {}) {
  try {
    return await fetch(url, { signal: AbortSignal.timeout(8000), ...options, redirect: 'error' });
  } catch {
    throw new HttpError(502, `Could not reach ${name}. Try again.`);
  }
}

export async function integrationJson(name, response) {
  try {
    return await response.json();
  } catch {
    throw new HttpError(502, `${name} returned an invalid response. Try again.`);
  }
}
