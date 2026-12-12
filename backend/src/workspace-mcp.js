import { workspaceAccess } from './billing-access.js';
import { summarizeCurrentFiscalYear } from './analytics.js';
import { digest } from './auth.js';
import { Company, Integration } from './models.js';
import { HttpError } from './validation.js';

export const workspaceMcpPath = (provider) => `/api/mcp/${provider}`;

const protocolVersions = ['2025-11-25', '2025-06-18'];
const serverInfo = { name: 'burnrate', version: '1.0.0' };
const summaryTool = {
  name: 'get_finance_summary',
  description: 'Read the BurnRate workspace cash balance, month-to-date operating totals, and runway forecast. Monetary values are in cents in the workspace currency.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: false },
};

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

async function authorizedWorkspace(req) {
  const bearer = req.get('authorization')?.match(/^Bearer (br_mcp_[a-f0-9]{64})$/i)?.[1];
  if (!bearer) return null;
  const access = await Integration.findOne({ kind: 'mcp-access', key: req.params.provider, tokenHash: digest(bearer) }).select('company').lean();
  const company = access ? await Company.findOne({ _id: access.company, demo: { $ne: true } })
    .select('currency cashCents cashAsOf threshold timeZone billingManaged').lean() : null;
  return company && (await workspaceAccess(company)).allowed ? company : null;
}

async function financeSummary(company) {
  const { asOf, cash, current, forecast } = await summarizeCurrentFiscalYear(company);
  const data = {
    asOf,
    currency: company.currency,
    cashBalanceCents: cash.balance,
    monthToDate: { incomeCents: current.income, expensesCents: current.expense, netBurnCents: current.net },
    forecast: {
      monthlyNetBurnCents: forecast.net,
      runwayMonths: forecast.months,
      cashDepletionDate: forecast.depletion,
      status: forecast.status,
      provisional: forecast.provisional,
    },
  };
  return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
}

export async function serveWorkspaceMcp(req, res, origin) {
  const suppliedOrigin = req.get('origin');
  if (suppliedOrigin && suppliedOrigin !== origin) throw new HttpError(403, 'Request origin is not allowed.');
  const company = await authorizedWorkspace(req);
  if (!company) {
    res.set('WWW-Authenticate', 'Bearer');
    throw new HttpError(401, 'A valid BurnRate MCP token is required.');
  }
  if (req.method !== 'POST') return res.set('Allow', 'POST').status(405).end();
  if (!req.is('application/json')) return res.status(415).end();
  if (!req.accepts('application/json')) return res.status(406).end();

  const message = req.body;
  const id = typeof message?.id === 'string' || typeof message?.id === 'number' ? message.id : null;
  const error = (code, message, status = 200) => res.status(status).json({ jsonrpc: '2.0', id, error: { code, message } });
  const reply = (result) => res.json({ jsonrpc: '2.0', id, result });
  const version = req.get('mcp-protocol-version');
  if (version && !protocolVersions.includes(version)) return error(-32600, 'Unsupported MCP protocol version.', 400);
  if (!object(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string' || ('id' in message && id === null)) {
    return error(-32600, 'Invalid JSON-RPC request.', 400);
  }
  const { method, params } = message;
  if (id === null) {
    if (method.startsWith('notifications/')) return res.status(202).end();
    return error(-32600, 'A request ID is required.', 400);
  }
  if (params !== undefined && !object(params)) return error(-32602, 'Expected object parameters.');

  switch (method) {
    case 'initialize': {
      const requested = params?.protocolVersion;
      if (typeof requested !== 'string') return error(-32602, 'A protocol version is required.');
      const protocolVersion = protocolVersions.includes(requested) ? requested : protocolVersions[0];
      return reply({ protocolVersion, capabilities: { tools: {} }, serverInfo });
    }
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: [summaryTool] });
    case 'tools/call':
      if (params?.name !== summaryTool.name) return error(-32602, 'Unknown tool.');
      if (params.arguments !== undefined && (!object(params.arguments) || Object.keys(params.arguments).length)) {
        return error(-32602, 'This tool takes no arguments.');
      }
      return reply(await financeSummary(company));
    default:
      return error(-32601, 'Method not found.');
  }
}
