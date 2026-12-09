import { configuredPublicOrigin } from './app-origin.js';
import { workspaceAccess } from './billing-access.js';
import { createHash } from 'node:crypto';
import { authenticate, digest, token } from './auth.js';
import { credentialsEnabled, integrationFetch, integrationJson, seal, unseal } from './integration-credentials.js';
import { GoogleFlow, Integration, User } from './models.js';
import { HttpError, string } from './validation.js';

const tokenUrl = 'https://oauth2.googleapis.com/token';
const scopeBase = 'https://www.googleapis.com/auth/';
const callbackPath = '/api/integrations/google/callback';
const row = (label, detail) => ({ label, detail });
const preview = (title, rows) => ({ title, rows });
const compactDate = (value) => typeof value === 'string' ? value.slice(0, 10) : '';
const numbered = (value) => Number.isSafeInteger(value) ? value.toLocaleString('en') : '—';

const apps = {
  gmail: {
    scope: 'gmail.metadata',
    url: () => 'https://gmail.googleapis.com/gmail/v1/users/me/profile',
    preview: (data) => preview(data.emailAddress, [
      row('Messages', numbered(data.messagesTotal)), row('Threads', numbered(data.threadsTotal)),
    ]),
  },
  sheets: {
    scope: 'spreadsheets.readonly', file: 'spreadsheets',
    url: (id) => `https://sheets.googleapis.com/v4/spreadsheets/${id}?fields=properties(title),sheets(properties(title,gridProperties(rowCount,columnCount)))`,
    preview: (data) => preview(data.properties?.title, (data.sheets || []).slice(0, 10).map(({ properties }) =>
      row(properties.title, properties.gridProperties
        ? `${numbered(properties.gridProperties.rowCount)} rows × ${numbered(properties.gridProperties.columnCount)} columns` : ''))),
  },
  calendar: {
    scope: 'calendar.events.owned.readonly',
    url: () => `https://www.googleapis.com/calendar/v3/calendars/primary/events?${new URLSearchParams({
      singleEvents: 'true', maxResults: '5', orderBy: 'startTime', timeMin: new Date().toISOString(),
      fields: 'summary,items(summary,start(date,dateTime))',
    })}`,
    preview: (data) => preview(data.summary || 'Upcoming events', (data.items || []).map((event) =>
      row(event.summary || 'Untitled event', compactDate(event.start?.date || event.start?.dateTime)))),
  },
  drive: {
    scope: 'drive.metadata.readonly',
    url: () => `https://www.googleapis.com/drive/v3/files?${new URLSearchParams({
      pageSize: '5', orderBy: 'modifiedTime desc', q: 'trashed = false', fields: 'files(name,modifiedTime)',
    })}`,
    preview: (data) => preview('Recently modified files', (data.files || []).map((file) => row(file.name, compactDate(file.modifiedTime)))),
  },
  docs: {
    scope: 'documents.readonly', file: 'document',
    url: (id) => `https://docs.googleapis.com/v1/documents/${id}?includeTabsContent=true&fields=title,tabs(tabProperties(title))`,
    preview: (data) => preview(data.title, (data.tabs || []).slice(0, 10).map(({ tabProperties }) => row(tabProperties?.title || 'Untitled tab', ''))),
  },
  slides: {
    scope: 'presentations.readonly', file: 'presentation',
    url: (id) => `https://slides.googleapis.com/v1/presentations/${id}?fields=title,slides(objectId)`,
    preview: (data) => preview(data.title, [row('Slides', numbered((data.slides || []).length))]),
  },
  forms: {
    scope: 'forms.body.readonly', file: 'forms',
    url: (id) => `https://forms.googleapis.com/v1/forms/${id}?fields=info(title),items(questionItem(question),questionGroupItem(questions))`,
    preview: (data) => preview(data.info?.title, [row('Questions', numbered((data.items || []).reduce((total, item) =>
      total + (item.questionItem ? 1 : item.questionGroupItem?.questions?.length || 0), 0)))]),
  },
  contacts: {
    scope: 'contacts.readonly',
    url: () => 'https://people.googleapis.com/v1/people/me/connections?pageSize=5&personFields=names%2CemailAddresses',
    preview: (data) => preview('Google Contacts', (data.connections || []).map((person) =>
      row(person.names?.[0]?.displayName || 'Unnamed contact', person.emailAddresses?.[0]?.value || ''))),
  },
};
const allApps = 'all';
const appScopes = Object.values(apps).map(({ scope }) => scopeBase + scope);

function config() {
  const { GOOGLE_WORKSPACE_CLIENT_ID, GOOGLE_WORKSPACE_CLIENT_SECRET } = process.env;
  const appUrl = configuredPublicOrigin();
  if (!GOOGLE_WORKSPACE_CLIENT_ID || !GOOGLE_WORKSPACE_CLIENT_SECRET || !appUrl || !credentialsEnabled()) return null;
  return {
    client: GOOGLE_WORKSPACE_CLIENT_ID, secret: GOOGLE_WORKSPACE_CLIENT_SECRET,
    redirectUri: new URL(callbackPath, appUrl).href,
  };
}

function getApp(key) {
  if (!Object.hasOwn(apps, key)) throw new HttpError(404, 'Google app not found.');
  return apps[key];
}

function requestedScopes(key) {
  return key === allApps ? appScopes : [scopeBase + getApp(key).scope];
}

function grantedScopes(grant) {
  const returned = String(grant.scope || '').split(/\s+/);
  return appScopes.filter((scope) => returned.includes(scope));
}

const context = (req) => `google:${req.company._id}:${req.user._id}`;
const accountQuery = (req) => ({ _id: req.user._id, company: req.company._id, verified: true });
const workspaceQuery = (req) => ({ company: req.company._id, kind: 'google', key: String(req.user._id) });
const googleApi = (url, accessToken) => integrationFetch('Google', url, { headers: { Authorization: `Bearer ${accessToken}` } });

async function googleGrant(req) {
  if (req.company.billingRoot) {
    const record = await Integration.findOne(workspaceQuery(req)).select('+secret').lean();
    return record && { ...record.google, secret: record.secret };
  }
  const user = await User.findOne(accountQuery(req))
    .select('googleWorkspace.subject googleWorkspace.scopes googleWorkspace.expired googleWorkspace.secret').lean();
  return user?.googleWorkspace;
}

async function saveGoogleGrant(req, previous, account) {
  if (!req.company.billingRoot) {
    const saved = await User.updateOne({
      ...accountQuery(req), 'googleWorkspace.secret': previous?.secret ?? { $exists: false },
      'googleWorkspace.scopes': previous?.scopes ?? { $exists: false },
    }, { $set: { googleWorkspace: account } });
    return Boolean(saved.matchedCount);
  }
  const { secret, ...google } = account;
  const query = workspaceQuery(req);
  if (!previous) {
    await Integration.create({ ...query, google, secret });
    return true;
  }
  const saved = await Integration.updateOne({ ...query, secret: previous.secret, 'google.scopes': previous.scopes }, { $set: { google, secret } });
  return Boolean(saved.matchedCount);
}

export function googleIntegrationState(account) {
  return {
    available: Boolean(config()),
    email: account?.email ?? null,
    apps: Object.keys(apps).filter((key) => account?.scopes?.includes(scopeBase + apps[key].scope)),
    expired: account?.expired ?? false,
  };
}

export async function startGoogleIntegration(req, res) {
  const google = config();
  if (!google) throw new HttpError(503, 'Google Workspace integrations need server setup.');
  const app = req.params.app;
  const scopes = requestedScopes(app);
  const subject = (await googleGrant(req))?.subject;
  const state = token();
  const verifier = token();
  await GoogleFlow.create({
    digest: digest(state), verifier, session: req.sessionId, integrationApp: app,
    integrationReturn: app === 'sheets' && req.body?.fromPayments === true ? 'payments' : undefined,
    integrationWorkspace: req.company.billingRoot ? req.company._id : undefined,
    expiresAt: new Date(Date.now() + 10 * 60_000),
  });
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: google.client, redirect_uri: google.redirectUri, response_type: 'code',
    scope: ['openid', 'email', ...scopes].join(' '), access_type: 'offline', prompt: subject ? 'consent' : 'consent select_account',
    state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    include_granted_scopes: 'true',
  });
  if (subject) url.searchParams.set('login_hint', subject);
  res.json({ url: url.href });
}

async function tokenRequest(google, params) {
  return integrationFetch('Google', tokenUrl, {
    method: 'POST',
    body: new URLSearchParams({ client_id: google.client, client_secret: google.secret, ...params }),
  });
}

function refreshAuthorization(google, secret, req) {
  return tokenRequest(google, { grant_type: 'refresh_token', refresh_token: unseal(secret, context(req)) });
}

export async function finishGoogleIntegration(req, res) {
  let workspace = '';
  let fromPayments = false;
  const finish = (result) => res.redirect(303, `/${workspace}${fromPayments ? `#runway=payments/sheets-${result}` : `#integration=${result}`}`);
  const google = config();
  const { state, code, error } = req.query;
  if (!google || typeof state !== 'string' || !/^[a-f0-9]{64}$/.test(state)) return finish('google-failed');
  try {
    delete req.headers['x-burnrate-workspace'];
    await authenticate(req, res, () => {});
    const flow = await GoogleFlow.findOneAndDelete({
      digest: digest(state), session: req.sessionId, integrationApp: { $exists: true }, expiresAt: { $gt: new Date() },
    }).lean();
    if (!flow) return finish('google-failed');
    fromPayments = flow.integrationReturn === 'payments';
    if (flow.integrationWorkspace) {
      req.headers['x-burnrate-workspace'] = String(flow.integrationWorkspace);
      await authenticate(req, res, () => {});
      workspace = `?${new URLSearchParams({ workspace: String(req.company._id) })}`;
    }
    if (req.company.demo || !(await workspaceAccess(req.company)).allowed) return finish('google-failed');
    if (error === 'access_denied') return finish('google-cancelled');
    const requested = requestedScopes(flow.integrationApp);
    const previous = await googleGrant(req);
    const exchange = await tokenRequest(google, {
      grant_type: 'authorization_code', code: string(code, 'Google code', 2048),
      redirect_uri: google.redirectUri, code_verifier: flow.verifier,
    });
    if (!exchange.ok) return finish('google-failed');
    const grant = await integrationJson('Google', exchange);
    let scopes = grantedScopes(grant);
    if (!requested.some((scope) => scopes.includes(scope))) return finish('google-permission');
    const userInfo = await googleApi('https://openidconnect.googleapis.com/v1/userinfo', grant.access_token);
    if (!userInfo.ok) return finish('google-failed');
    const account = await integrationJson('Google', userInfo);
    if (!account.sub || !account.email || account.email_verified !== true) return finish('google-failed');
    if (previous?.subject && previous.subject !== account.sub) return finish('google-account');
    const secret = grant.refresh_token ? seal(grant.refresh_token, context(req)) : (!previous?.expired ? previous?.secret : null);
    if (!secret) return finish('google-failed');
    if (!grant.refresh_token && scopes.some((scope) => !previous.scopes?.includes(scope))) {
      // An older refresh token may not carry the scopes granted to the new access token.
      const refresh = await refreshAuthorization(google, secret, req);
      if (!refresh.ok) return finish('google-failed');
      const refreshed = await integrationJson('Google', refresh);
      const durable = refreshed.scope ? grantedScopes(refreshed) : previous.scopes ?? [];
      scopes = scopes.filter((scope) => durable.includes(scope));
      if (!requested.some((scope) => scopes.includes(scope))) return finish('google-permission');
    }
    if (!await saveGoogleGrant(req, previous, { subject: account.sub, email: account.email, scopes, secret, expired: false })) {
      return finish('google-failed');
    }
    if (flow.integrationApp === allApps) return finish(scopes.length === appScopes.length ? 'google-all-connected' : 'google-partial');
    return finish('google-connected');
  } catch {
    return finish('google-failed');
  }
}

export async function disconnectGoogleIntegration(req, res) {
  if (req.company.billingRoot) {
    await Integration.deleteOne(workspaceQuery(req));
    // Revoking the Google grant can also invalidate tokens issued to the same account in other workspaces.
    return res.json({ disconnected: true, revoked: false });
  }
  const removed = await User.findOneAndUpdate(accountQuery(req), { $unset: { googleWorkspace: '' } })
    .select('googleWorkspace.secret googleWorkspace.subject').lean();
  if (!removed?.googleWorkspace?.secret) return res.json({ disconnected: true, revoked: true });
  if (removed.googleWorkspace.subject && await Integration.exists({ kind: 'google', key: String(req.user._id),
    'google.subject': removed.googleWorkspace.subject })) return res.json({ disconnected: true, revoked: false });
  try {
    const refreshToken = unseal(removed.googleWorkspace.secret, context(req));
    const response = await integrationFetch('Google', 'https://oauth2.googleapis.com/revoke', {
      method: 'POST', body: new URLSearchParams({ token: refreshToken }),
    });
    const revoked = response.ok || response.status === 400 &&
      (await integrationJson('Google', response)).error === 'invalid_token';
    if (revoked) return res.json({ disconnected: true, revoked: true });
  } catch {
    // The local grant is gone even if Google could not confirm revocation.
  }
  return res.json({ disconnected: true, revoked: false });
}

function fileId(value, kind) {
  const input = string(value, 'Google file link or ID', 2048);
  const pattern = /^[a-zA-Z\d_-]{8,256}$/;
  if (pattern.test(input)) return input;
  try {
    const url = new URL(input);
    const path = url.pathname.match(new RegExp(`^/${kind}/(?:u/\\d+/)?d/([\\w-]+)(?:/|$)`));
    if (url.origin === 'https://docs.google.com' && path && pattern.test(path[1])) return path[1];
  } catch {
    // The input is neither an ID nor a URL.
  }
  throw new HttpError(400, 'Enter a Google file ID or its editing link.');
}

async function readGoogleIntegration(req, app, address) {
  const google = config();
  if (!google) throw new HttpError(503, 'Google Workspace integrations need server setup.');
  const account = await googleGrant(req);
  if (!account?.secret || !account.scopes?.includes(scopeBase + app.scope)) {
    throw new HttpError(409, 'Connect this Google app first.', 'GOOGLE_RECONNECT');
  }
  const reconnect = new HttpError(409, 'Google access expired. Reconnect this app to continue.', 'GOOGLE_RECONNECT');
  if (account.expired) throw reconnect;
  const refresh = await refreshAuthorization(google, account.secret, req);
  if (!refresh.ok) {
    if (refresh.status === 400 && (await integrationJson('Google', refresh)).error === 'invalid_grant') {
      if (req.company.billingRoot) {
        await Integration.updateOne({ ...workspaceQuery(req), secret: account.secret }, { $set: { 'google.expired': true } });
      } else {
        await User.updateOne({ ...accountQuery(req), 'googleWorkspace.secret': account.secret }, { $set: { 'googleWorkspace.expired': true } });
      }
      throw reconnect;
    }
    throw new HttpError(502, 'Google could not refresh this connection. Try again.');
  }
  const grant = await integrationJson('Google', refresh);
  const response = await googleApi(address, grant.access_token);
  if (response.status === 401) throw reconnect;
  if (response.status === 404) throw new HttpError(404, 'Google could not find this item for the connected account.');
  if (response.status === 403) throw new HttpError(403, 'Google denied this request. Check the file’s permissions and whether this API is enabled.');
  if (!response.ok) throw new HttpError(response.status === 400 ? 400 : 502, 'Google could not read this item. Check the file and tab name.');
  return integrationJson('Google', response);
}

export async function previewGoogleIntegration(req, res) {
  const app = getApp(req.params.app);
  const address = app.url(app.file ? fileId(req.body?.file, app.file) : undefined);
  res.json(app.preview(await readGoogleIntegration(req, app, address)));
}

export async function readPaymentSheet(req) {
  if (req.company.demo) {
    throw new HttpError(403, 'Sign in to a live workspace to import from Sheets.');
  }
  const file = fileId(req.body?.file, 'spreadsheets');
  const tab = string(req.body?.tab, 'Sheet tab', 100).replaceAll("'", "''");
  const range = encodeURIComponent(`'${tab}'!A1:F202`);
  const address = `https://sheets.googleapis.com/v4/spreadsheets/${file}/values/${range}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`;
  const data = await readGoogleIntegration(req, apps.sheets, address);
  const [header = [], ...rows] = (data.values ?? []).filter((row) => row.some((value) => value !== ''));
  const dateIndex = header.findIndex((value) => String(value).trim().toLowerCase() === 'due_date');
  const csvLine = (row) => header.map((_, index) => `"${String(row[index] ?? '').replaceAll('"', '""')}"`).join(',');
  const normalized = rows.map((row) => row.map((value, index) => {
    if (index !== dateIndex || !Number.isInteger(value) || value < 2 || value > 2_958_465) return value;
    return new Date(Date.UTC(1899, 11, 30) + value * 86_400_000).toISOString().slice(0, 10);
  }));
  return [header, ...normalized].map(csvLine).join('\n');
}

export async function paymentSheetState(req) {
  if (req.company.demo || !config()) return null;
  const state = googleIntegrationState(await googleGrant(req));
  return { connected: state.apps.includes('sheets') && !state.expired };
}
