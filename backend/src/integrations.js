import mongoose from 'mongoose';
import { digest, token } from './auth.js';
import { finishGoogleIntegration, googleIntegrationState, disconnectGoogleIntegration, previewGoogleIntegration, startGoogleIntegration } from './google-integrations.js';
import { credential, credentialsEnabled, integrationFetch, integrationJson, requireCredentials, seal, unseal } from './integration-credentials.js';
import { inspectMcp, mcpEndpoints } from './mcp-integration.js';
import { serveWorkspaceMcp, workspaceMcpPath } from './workspace-mcp.js';
import { Integration } from './models.js';
import { HttpError, string } from './validation.js';

const providers = {
  openai: {
    name: 'OpenAI', url: 'https://api.openai.com/v1/models',
    headers: (key) => ({ Authorization: `Bearer ${key}` }),
  },
  anthropic: {
    name: 'Anthropic', url: 'https://api.anthropic.com/v1/models?limit=25',
    headers: (key) => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' }),
  },
  gemini: {
    name: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=25',
    headers: (key) => ({ 'x-goog-api-key': key }),
  },
};

const query = (req, kind, key) => ({ company: req.company._id, kind, key });
const context = ({ company, kind, key }) => `${company}:${kind}:${key}`;

function aiTarget(req, kind = 'ai') {
  const { provider } = req.params;
  if (!Object.hasOwn(providers, provider)) throw new HttpError(404, 'AI provider not found.');
  return query(req, kind, provider);
}

async function modelsFor(provider, key) {
  const { name, url, headers } = providers[provider];
  const response = await integrationFetch(name, url, { headers: headers(key) });
  if (response.status === 401 || response.status === 403) {
    throw new HttpError(400, `${name} denied access. Check the API key and its model-list permission.`);
  }
  if (response.status === 400 && provider === 'gemini') throw new HttpError(400, 'Google Gemini rejected the API key.');
  if (!response.ok) throw new HttpError(502, `${name} returned HTTP ${response.status}. Try again.`);
  const data = await integrationJson(name, response);
  const models = provider === 'gemini' ? data.models : data.data;
  if (!Array.isArray(models)) throw new HttpError(502, `${name} returned an invalid model list.`);
  return {
    models: models.slice(0, 25).map((model) => model?.id || model?.name).filter((value) => typeof value === 'string'),
    moreModels: models.length > 25 || Boolean(data.has_more || data.nextPageToken),
  };
}

async function saveConnection(target, fields) {
  try {
    await Integration.updateOne(target, { $set: fields }, { upsert: true });
  } catch (error) {
    if (error.code === 11000) throw new HttpError(409, 'This connection was just added. Reload and try again.');
    throw error;
  }
}

const mcpUrl = (base, provider) => new URL(workspaceMcpPath(provider), base).href;

async function getConnections(req, res, base) {
  const records = req.company.demo ? [] : await Integration.find({ company: req.company._id }).sort({ createdAt: 1 }).lean();
  const endpoints = mcpEndpoints();
  res.json({
    storageEnabled: credentialsEnabled(),
    google: googleIntegrationState(req.company.billingRoot
      ? records.find(({ kind, key }) => kind === 'google' && key === String(req.user._id))?.google
      : req.user.googleWorkspace),
    ai: records.filter(({ kind }) => kind === 'ai').map(({ key }) => key),
    mcpAccess: req.user.role === 'admin' ? Object.fromEntries(
      records.filter(({ kind }) => kind === 'mcp-access').map(({ key }) => [key, mcpUrl(base, key)]),
    ) : {},
    mcp: records.filter(({ kind }) => kind === 'mcp').map(({ _id, key, name }) => ({
      id: String(_id), name, endpoint: key, available: endpoints.includes(key),
    })),
    mcpEndpoints: req.user.role === 'admin' ? endpoints : [],
  });
}

async function createMcpAccess(req, res, base) {
  const target = aiTarget(req, 'mcp-access');
  const value = `br_mcp_${token()}`;
  try {
    await Integration.create({ ...target, tokenHash: digest(value) });
  } catch (error) {
    if (error.code === 11000) throw new HttpError(409, 'MCP access is already active for this provider. Revoke it to generate a new token.');
    throw error;
  }
  res.status(201).json({ url: mcpUrl(base, target.key), token: value });
}

async function saveAi(req, res) {
  const target = aiTarget(req);
  const key = credential(req.body?.key, 'API key');
  const secret = seal(key, context(target));
  const result = await modelsFor(target.key, key);
  await saveConnection(target, { secret });
  res.json(result);
}

async function checkAi(req, res) {
  const target = aiTarget(req);
  const record = await Integration.findOne(target).select('+secret').lean();
  if (!record) throw new HttpError(404, 'Connect this AI provider first.');
  res.json(await modelsFor(target.key, unseal(record.secret, context(target))));
}

async function saveMcp(req, res) {
  const endpoint = string(req.body?.endpoint, 'MCP server URL', 512);
  if (!mcpEndpoints().includes(endpoint)) throw new HttpError(400, 'Choose an MCP server URL configured for this deployment.');
  const target = query(req, 'mcp', endpoint);
  const name = string(req.body?.name, 'Server name', 80);
  const bearer = req.body?.token === undefined || req.body.token === '' ? '' : credential(req.body.token, 'Bearer token');
  const secret = bearer ? seal(bearer, context(target)) : null;
  if (!secret && !credentialsEnabled()) {
    const hasToken = await Integration.exists({ ...target, secret: { $type: 'string' } });
    if (hasToken) requireCredentials();
  }
  const result = await inspectMcp(endpoint, bearer);
  await saveConnection(target, { name, secret });
  res.json(result);
}

function mcpTarget(req) {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) throw new HttpError(404, 'MCP server not found.');
  return { company: req.company._id, kind: 'mcp', _id: req.params.id };
}

async function checkMcp(req, res) {
  const record = await Integration.findOne(mcpTarget(req)).select('+secret').lean();
  if (!record) throw new HttpError(404, 'MCP server not found.');
  if (!mcpEndpoints().includes(record.key)) throw new HttpError(409, 'This MCP server URL is no longer configured for this deployment.');
  const bearer = record.secret ? unseal(record.secret, context(record)) : '';
  res.json(await inspectMcp(record.key, bearer));
}

export function registerIntegrationRoutes(api, { auth, admin, limit, origin, wrap }) {
  const activeWorkspace = (req, _res, next) => {
    if (req.company.demo) return next(new HttpError(403, 'Sign in to a workspace to connect integrations.'));
    next();
  };
  const external = limit(60_000, 30, (req) => String(req.user._id));
  const personal = [auth, activeWorkspace, external];
  const workspaceAdmin = [auth, activeWorkspace, admin, external];

  api.get('/integrations', auth, wrap((req, res) => getConnections(req, res, origin(req))));
  api.get('/integrations/google/callback', limit(60_000, 30), wrap(finishGoogleIntegration));
  api.post('/integrations/google/:app/start', personal, wrap(startGoogleIntegration));
  api.post('/integrations/google/:app/preview', personal, wrap(previewGoogleIntegration));
  api.delete('/integrations/google', personal, wrap(disconnectGoogleIntegration));

  api.put('/integrations/ai/:provider', workspaceAdmin, wrap(saveAi));
  api.post('/integrations/ai/:provider/check', workspaceAdmin, wrap(checkAi));
  api.delete('/integrations/ai/:provider', workspaceAdmin, wrap(async (req, res) => {
    await Integration.deleteOne(aiTarget(req));
    res.status(204).end();
  }));

  api.post('/integrations/ai/:provider/mcp', workspaceAdmin, wrap((req, res) => createMcpAccess(req, res, origin(req))));
  api.delete('/integrations/ai/:provider/mcp', workspaceAdmin, wrap(async (req, res) => {
    await Integration.deleteOne(aiTarget(req, 'mcp-access'));
    res.status(204).end();
  }));
  api.all('/mcp/:provider', limit(60_000, 120), wrap((req, res) => serveWorkspaceMcp(req, res, origin(req))));

  api.put('/integrations/mcp', workspaceAdmin, wrap(saveMcp));
  api.post('/integrations/mcp/:id/check', workspaceAdmin, wrap(checkMcp));
  api.delete('/integrations/mcp/:id', workspaceAdmin, wrap(async (req, res) => {
    await Integration.deleteOne(mcpTarget(req));
    res.status(204).end();
  }));
}
