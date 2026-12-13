import { configuredPublicOrigin } from './app-origin.js';
import { captureAuthAgreement, recordAuthAgreement } from './auth-legal.js';
import { publicSite } from './site-content.js';
import { requirePlatformSetting } from './admin-settings.js';
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { trialHref } from '../../shared/billing.js';
import { BillingDraft } from './billing-models.js';
import { billingRequired, selectedPlan } from './billing-config.js';
import { currencies } from '../../shared/constants.js';
import { authenticate, beginSession, digest, token } from './auth.js';
import { withRegistrationTransaction } from './database.js';
import { Company, GoogleFlow, User } from './models.js';
import { verifyIdentityToken } from './oidc.js';
import { choice, emailAddress, HttpError, phoneNumber, string } from './validation.js';

const cookieName = 'burnrate_google';
const cookieOptions = () => ({ httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api/auth/google' });
const flowDuration = 10 * 60_000;
const browserToken = (req) => req.headers.cookie?.match(/(?:^|;\s*)burnrate_google=([a-f0-9]{64})(?:;|$)/)?.[1];

function config() {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = process.env;
  const appUrl = configuredPublicOrigin();
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !appUrl) return null;
  return { clientId: GOOGLE_CLIENT_ID, secret: GOOGLE_CLIENT_SECRET, redirectUri: new URL('/api/auth/google/callback', appUrl).href };
}

export const googleEnabled = () => Boolean(config());

async function createFlow(res, fields) {
  const value = token();
  await GoogleFlow.create({ ...fields, digest: digest(value), expiresAt: new Date(Date.now() + flowDuration) });
  res.cookie(cookieName, value, { ...cookieOptions(), maxAge: flowDuration });
}

export async function startGoogle(req, res) {
  const google = config();
  if (!google) throw new HttpError(503, 'Google sign-in is unavailable.');
  if (req.user && (req.company.demo || req.user.googleSubject)) throw new HttpError(400, 'Google cannot be connected to this profile.');
  const legalAgreement = req.sessionId ? undefined
    : captureAuthAgreement(req.body?.legalAgreement, await publicSite(), 'google-signin');
  const verifier = token();
  const nonce = token();
  const state = token();
  const trial = !req.sessionId && req.body?.trial ? selectedPlan(req.body.trial) : undefined;
  if (trial) await requirePlatformSetting('trial-enrollment');
  await createFlow(res, { verifier, nonce, stateDigest: digest(state), session: req.sessionId, trial, legalAgreement });
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: google.clientId, redirect_uri: google.redirectUri, response_type: 'code', scope: 'openid email profile',
    state, nonce, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  });
  if (req.sessionId) url.searchParams.set('prompt', 'select_account');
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
  const claims = await verifyIdentityToken(idToken, {
    keysUrl: 'https://www.googleapis.com/oauth2/v3/certs', issuers: ['https://accounts.google.com', 'accounts.google.com'],
    audience: google.clientId, nonce: flow.nonce,
  });
  if (claims.email_verified !== true) throw new Error('Google email is unverified.');
  const email = emailAddress(claims.email);
  return {
    email, subject: claims.sub, name: (typeof claims.name === 'string' && claims.name.trim() || email.split('@')[0]).slice(0, 80),
    gmail: email.endsWith('@gmail.com'), hosted: typeof claims.hd === 'string' && Boolean(claims.hd),
  };
}

export async function completeGoogle(req, res) {
  const google = config();
  const value = browserToken(req);
  const { state } = req.query;
  if (!google || !value || typeof state !== 'string' || !/^[a-f0-9]{64}$/.test(state)) return res.redirect(303, '/#login=google-failed');
  const flow = await GoogleFlow.findOneAndDelete({ digest: digest(value), stateDigest: digest(state), verifier: { $exists: true },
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
      const linked = await User.updateOne({ _id: req.user._id, email: account.email, verified: true, googleSubject: null }, { $set: { googleSubject: account.subject } });
      if (!linked.modifiedCount) throw new Error('Google account could not be linked.');
      return finish('/#profile=google-connected');
    }

    if (!flow.legalAgreement) return finish('/#login=google-failed');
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
      const company = user.company ? await Company.findById(user.company) : null;
      if ((!company && (user.company || !user.trialAccount)) || company?.demo) throw new Error('Google workspace is unavailable.');
      await beginSession(req, res, user, company, (session) => recordAuthAgreement(user, flow.legalAgreement, session));
      return finish(flow.trial?.plan ? trialHref(flow.trial) : company ? '/#overview' : '/#onboarding');
    }
    if (!(await publicSite()).cms.technical.registration) return finish('/#login=registration-paused');
    if (!account.gmail && !account.hosted) return finish('/#login=google-verify');
    const { subject, email, name } = account;
    if (billingRequired() && !flow.trial?.plan) return finish('/pricing');
    await createFlow(res, { subject, email, name, trial: flow.trial });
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
  res.json({ email: account.email, name: account.name, ...(account.trial?.plan && { trial: account.trial }) });
}

export async function finishGoogleSetup(req, res) {
  const site = await publicSite();
  const { technical } = site.cms;
  if (!technical.registration) throw new HttpError(503, technical.registrationMessage, 'REGISTRATION_PAUSED');
  const name = string(req.body.name, 'Name', 80);
  const query = setupQuery(req);
  const agreement = captureAuthAgreement(req.body?.legalAgreement, site, 'google-signup');
  const preview = await GoogleFlow.findOne(query).select('trial').lean();
  const trial = preview?.trial?.plan ? selectedPlan(preview.trial) : null;
  const phone = req.body.phone !== undefined ? phoneNumber(req.body.phone) : undefined;
  if (!trial && billingRequired()) throw new HttpError(400, 'Choose a plan to create a BurnRate account.');
  const companyName = trial ? undefined : string(req.body.company, 'Company name', 80);
  const currency = trial ? undefined : choice(req.body.currency || 'USD', currencies, 'currency');
  const { user, company } = await withRegistrationTransaction(async (session) => {
    const account = await GoogleFlow.findOneAndDelete(query, { session }).lean();
    if (!account) throw new HttpError(401, 'Google setup expired. Continue with Google again.');
    const owner = new mongoose.Types.ObjectId();
    if (trial) {
      const user = await new User({ _id: owner, trialAccount: true, name, phone, email: account.email, googleSubject: account.subject,
        verified: true, role: 'admin', workspaceTourPending: true }).save({ session });
      await BillingDraft.create([{ user: owner, selection: trial }], { session });
      await recordAuthAgreement(user, agreement, session);
      return { user, company: null };
    }
    const company = await new Company({ name: companyName, currency, owner }).save({ session });
    try {
      const user = await new User({ _id: owner, company: company._id, name, phone, email: account.email, googleSubject: account.subject,
        verified: true, role: 'admin', workspaceTourPending: true }).save({ session });
      await recordAuthAgreement(user, agreement, session);
      return { user, company };
    } catch (error) {
      if (error.code !== 11000) throw error;
      if (!session) await Company.deleteOne({ _id: company._id });
      throw new HttpError(409, 'This account already exists. Return to sign in.');
    }
  });
  res.clearCookie(cookieName, cookieOptions());
  res.status(201).json(await beginSession(req, res, user, company));
}
