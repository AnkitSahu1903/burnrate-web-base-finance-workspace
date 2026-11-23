import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { currencies } from '../../shared/constants.js';
import { authenticate, beginSession, digest, token } from './auth.js';
import { Company, GoogleFlow, User } from './models.js';
import { choice, emailAddress, HttpError, string } from './validation.js';

const cookieName = 'burnrate_google';
const cookieOptions = () => ({ httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api/auth/google' });
const flowDuration = 10 * 60_000;
const browserToken = (req) => req.headers.cookie?.match(/(?:^|;\s*)burnrate_google=([a-f0-9]{64})(?:;|$)/)?.[1];

function config() {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, APP_URL } = process.env;
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !APP_URL) return null;
  return { clientId: GOOGLE_CLIENT_ID, secret: GOOGLE_CLIENT_SECRET, redirectUri: new URL('/api/auth/google/callback', APP_URL).href };
}

export const googleEnabled = () => Boolean(config());

async function createFlow(res, fields) {
  const value = token();
  await GoogleFlow.create({ ...fields, digest: digest(value), expiresAt: new Date(Date.now() + flowDuration) });
  res.cookie(cookieName, value, { ...cookieOptions(), maxAge: flowDuration });
  return value;
}

export async function startGoogle(req, res) {
  const google = config();
  if (!google) throw new HttpError(503, 'Google sign-in is unavailable.');
  if (req.user && (req.company.demo || req.user.googleSubject)) throw new HttpError(400, 'Google cannot be connected to this profile.');
  const verifier = token();
  const nonce = token();
  const state = await createFlow(res, { verifier, nonce, session: req.sessionId });
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: google.clientId, redirect_uri: google.redirectUri, response_type: 'code', scope: 'openid email profile',
    state, nonce, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  res.json({ url: url.href });
}

async function exchangeCode(google, code, flow) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({ code, client_id: google.clientId, client_secret: google.secret,
      redirect_uri: google.redirectUri, code_verifier: flow.verifier, grant_type: 'authorization_code' }),
  });
  if (!response.ok) throw new Error('Google token exchange failed.');
  const { id_token: idToken } = await response.json();
  // The server receives this ID token directly from Google's token endpoint over TLS.
  const claims = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8'));
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss) || claims.aud !== google.clientId ||
      (claims.azp !== undefined && claims.azp !== google.clientId) || claims.nonce !== flow.nonce ||
      !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000 ||
      claims.email_verified !== true || typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) {
    throw new Error('Invalid Google identity.');
  }
  const email = emailAddress(claims.email);
  return {
    email, subject: claims.sub, name: (typeof claims.name === 'string' && claims.name.trim() || email.split('@')[0]).slice(0, 80),
    gmail: email.endsWith('@gmail.com'), hosted: typeof claims.hd === 'string' && Boolean(claims.hd),
  };
}

export async function completeGoogle(req, res) {
  const google = config();
  const value = browserToken(req);
  if (!google || !value || value !== req.query.state) return res.redirect(303, '/#login=google-failed');
  const flow = await GoogleFlow.findOneAndDelete({ digest: digest(value), verifier: { $exists: true },
    integrationApp: { $exists: false }, expiresAt: { $gt: new Date() } }).lean();
  if (!flow) return res.redirect(303, '/#login=google-failed');
  const finish = (location) => {
    res.clearCookie(cookieName, cookieOptions());
    return res.redirect(303, location);
  };
  const errorRoute = flow.session ? 'profile' : 'login';
  if (req.query.error === 'access_denied') return finish(`/#${errorRoute}=google-cancelled`);
  try {
    const account = await exchangeCode(google, string(req.query.code, 'Google code', 2048), flow);
    if (flow.session) {
      await authenticate(req, res, () => {});
      if (!flow.session.equals(req.sessionId) || req.company.demo) throw new Error('Google link requires the original session.');
      if (req.user.email !== account.email) return finish('/#profile=google-email');
      const linked = await User.updateOne({ _id: req.user._id, verified: true, googleSubject: null }, { $set: { googleSubject: account.subject } });
      if (!linked.modifiedCount) throw new Error('Google account could not be linked.');
      return finish('/#profile=google-connected');
    }

    let user = await User.findOne({ googleSubject: account.subject, verified: true });
    if (!user) {
      const existing = await User.findOne({ email: account.email }).select('verified');
      if (existing) {
        if (!existing.verified) return finish('/#login=google-pending');
        if (!account.gmail) return finish('/#login=google-link');
        user = await User.findOneAndUpdate({ _id: existing._id, verified: true,
          $or: [{ googleSubject: null }, { googleSubject: account.subject }],
        }, { $set: { googleSubject: account.subject } }, { new: true });
        if (!user) return finish('/#login=google-link');
      }
    }
    if (user) {
      const company = await Company.findById(user.company);
      if (!company || company.demo) throw new Error('Google workspace is unavailable.');
      await beginSession(req, res, user, company);
      return finish('/#overview');
    }
    if (!account.gmail && !account.hosted) return finish('/#login=google-verify');
    const { subject, email, name } = account;
    await createFlow(res, { subject, email, name });
    return res.redirect(303, '/#google-setup');
  } catch (error) {
    if (error.code === 11000 && flow.session) return finish('/#profile=google-in-use');
    return finish(`/#${errorRoute}=google-failed`);
  }
}

function setupQuery(req) {
  const value = browserToken(req);
  if (!googleEnabled() || !value) throw new HttpError(401, 'Google setup expired. Continue with Google again.');
  return { digest: digest(value), subject: { $exists: true }, expiresAt: { $gt: new Date() } };
}

export async function getGoogleSetup(req, res) {
  const account = await GoogleFlow.findOne(setupQuery(req)).lean();
  if (!account) throw new HttpError(401, 'Google setup expired. Continue with Google again.');
  res.json({ email: account.email, name: account.name });
}

export async function finishGoogleSetup(req, res) {
  const name = string(req.body.name, 'Name', 80);
  const companyName = string(req.body.company, 'Company name', 80);
  const currency = choice(req.body.currency || 'USD', currencies, 'currency');
  const account = await GoogleFlow.findOneAndDelete(setupQuery(req)).lean();
  if (!account) throw new HttpError(401, 'Google setup expired. Continue with Google again.');
  res.clearCookie(cookieName, cookieOptions());
  const owner = new mongoose.Types.ObjectId();
  const company = await Company.create({ name: companyName, currency, owner });
  let user;
  try {
    user = await User.create({ _id: owner, company: company._id, name, email: account.email, googleSubject: account.subject, verified: true, role: 'admin' });
  } catch (error) {
    await Company.deleteOne({ _id: company._id });
    if (error.code === 11000) throw new HttpError(409, 'This account already exists. Return to sign in.');
    throw error;
  }
  res.status(201).json(await beginSession(req, res, user, company));
}
