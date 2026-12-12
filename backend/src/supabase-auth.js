import mongoose from 'mongoose';
import { captureAuthAgreement, recordAuthAgreement } from './auth-legal.js';
import { publicSite } from './site-content.js';
import { beginSession } from './auth.js';
import { Company, User } from './models.js';
import { supabaseEndpoint } from './supabase-endpoint.js';
import { HttpError, emailAddress } from './validation.js';

export const supabaseOtpEnabled = () => process.env.BURNRATE_SUPABASE_OTP === 'true';
export const supabaseStaffMfaEnabled = () => process.env.BURNRATE_SUPABASE_STAFF_MFA === 'true';

export function validateSupabaseAuth() {
  if (!supabaseOtpEnabled() && !supabaseStaffMfaEnabled()) return;
  supabaseEndpoint();
  if (!process.env.BURNRATE_SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_')) {
    throw new Error('Set BURNRATE_SUPABASE_PUBLISHABLE_KEY to the project publishable key.');
  }
}

export async function supabaseAuthRequest(path, body, accessToken, method = 'POST') {
  try {
    return await fetch(`${supabaseEndpoint()}/auth/v1/${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(8_000),
      headers: {
        apikey: process.env.BURNRATE_SUPABASE_PUBLISHABLE_KEY,
        ...(body && { 'Content-Type': 'application/json' }),
        ...(accessToken && { Authorization: `Bearer ${accessToken}` }),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
  } catch {
    throw new HttpError(503, 'Email code sign-in is temporarily unavailable.');
  }
}

async function linkedIdentity(email) {
  const { rows } = await mongoose.connection.pool.query(`
    select m.user_id, m.auth_user_id from burnrate.auth_identities as m
    join burnrate.users as u on u.id = m.user_id
    where u.email = $1 and m.verified_email = u.email and m.ready_at is not null
      and u.verified and u.admin_suspended_at is null and u.expires_at is null and u.password is not null
  `, [email]);
  return rows[0];
}

export async function sendSupabaseCode(req, res) {
  if (!supabaseOtpEnabled()) throw new HttpError(404, 'Email code sign-in is unavailable.');
  const email = emailAddress(req.body?.email);
  if (await linkedIdentity(email)) {
    const response = await supabaseAuthRequest('otp', { email, create_user: false });
    if (response.status >= 500) throw new HttpError(503, 'Email code sign-in is temporarily unavailable.');
  }
  // The response is identical for unlinked addresses and invalid provider users.
  res.status(202).json({ delivered: true });
}

export async function verifySupabaseCode(req, res) {
  if (!supabaseOtpEnabled()) throw new HttpError(404, 'Email code sign-in is unavailable.');
  const agreement = captureAuthAgreement(req.body?.legalAgreement, await publicSite(), 'email-code-signin');
  const email = emailAddress(req.body?.email);
  const code = req.body?.code;
  const invalid = new HttpError(401, 'Check your email address and sign-in code.');
  if (typeof code !== 'string' || !/^\d{6,10}$/.test(code)) throw invalid;
  const linked = await linkedIdentity(email);
  if (!linked) throw invalid;
  const response = await supabaseAuthRequest('verify', { email, token: code, type: 'email' });
  if (response.status >= 500) throw new HttpError(503, 'Email code sign-in is temporarily unavailable.');
  if (!response.ok) throw invalid;
  const verified = await response.json().catch(() => null);
  if (typeof verified?.access_token !== 'string' || !verified.access_token) throw invalid;
  // BurnRate issues its own session. Revoke the temporary provider session before continuing.
  const signedOut = await supabaseAuthRequest('logout?scope=local', undefined, verified.access_token);
  if (!signedOut.ok) throw new HttpError(503, 'Email code sign-in is temporarily unavailable.');
  if (verified.user?.id !== linked.auth_user_id || verified.user.email?.toLowerCase() !== email ||
      !verified.user.email_confirmed_at) throw invalid;
  const user = await User.findOne({ _id: linked.user_id, email, verified: true, expiresAt: null });
  if (!user) throw invalid;
  const company = user.company ? await Company.findById(user.company) : null;
  if ((!company && (user.company || !user.trialAccount)) || company?.demo) throw invalid;
  res.json(await beginSession(req, res, user, company, (session) => recordAuthAgreement(user, agreement, session)));
}
