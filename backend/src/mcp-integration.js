import { integrationFetch } from './integration-credentials.js';
import { HttpError } from './validation.js';

const versions = ['2025-11-25', '2025-06-18', '2025-03-26'];
const maxResponseBytes = 1024 * 1024;
const invalidResponse = () => new HttpError(502, 'The MCP server returned an invalid or unsupported response.');

export function mcpEndpoints() {
  const endpoints = new Set(['https://developers.openai.com/mcp']);
  for (const value of (process.env.MCP_SERVER_URLS || '').split(',')) {
    try {
      const url = new URL(value.trim());
      if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash &&
          !url.port && /^[a-z\d-]+(?:\.[a-z\d-]+)+$/i.test(url.hostname) &&
          /\.[a-z][a-z\d-]*$/i.test(url.hostname) && !/\.(?:local|localhost|internal)$/i.test(url.hostname)) {
        endpoints.add(url.href);
      }
    } catch {
      // Ignore empty and invalid deployment entries.
    }
  }
  return [...endpoints];
}

function resultFrom(message, id) {
  if (message?.id !== id) return undefined;
  if (message.jsonrpc !== '2.0' || !message.result || message.error) throw invalidResponse();
  return message.result;
}

async function readResult(response, id) {
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (!response.body || !['application/json', 'text/event-stream'].includes(type)) throw invalidResponse();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxResponseBytes) throw invalidResponse();
      buffer += decoder.decode(value, { stream: true });
      if (type === 'text/event-stream') {
        for (let end = buffer.match(/\r?\n\r?\n/); end; end = buffer.match(/\r?\n\r?\n/)) {
          const data = buffer.slice(0, end.index).split(/\r?\n/)
            .filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
          buffer = buffer.slice(end.index + end[0].length);
          if (!data) continue;
          const result = resultFrom(JSON.parse(data), id);
          if (result) return result;
        }
      }
    }
    if (type === 'application/json') {
      const result = resultFrom(JSON.parse(buffer + decoder.decode()), id);
      if (result) return result;
    }
    throw invalidResponse();
  } catch {
    throw invalidResponse();
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function inspectMcp(endpoint, bearer) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  const signal = AbortSignal.timeout(10_000);

  async function send(method, params, id) {
    const response = await integrationFetch('the MCP server', endpoint, {
      method: 'POST', headers, signal,
      body: JSON.stringify({ jsonrpc: '2.0', method, params, id }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if ([401, 403].includes(response.status)) throw new HttpError(400, 'The MCP server denied access. Check the bearer token.');
      throw new HttpError(502, `The MCP server returned HTTP ${response.status}.`);
    }
    return response;
  }

  const initial = await send('initialize', {
    protocolVersion: versions[0], capabilities: {}, clientInfo: { name: 'BurnRate', version: '1.0.0' },
  }, 1);
  const session = initial.headers.get('mcp-session-id');
  const server = await readResult(initial, 1);
  if (!versions.includes(server.protocolVersion)) throw invalidResponse();
  headers['MCP-Protocol-Version'] = server.protocolVersion;
  if (session) headers['MCP-Session-Id'] = session;
  try {
    await (await send('notifications/initialized')).body?.cancel();
    const service = { protocolVersion: server.protocolVersion, tools: [], moreTools: false };
    if (!server.capabilities?.tools) return service;
    const { tools, nextCursor } = await readResult(await send('tools/list', {}, 2), 2);
    if (!Array.isArray(tools)) throw invalidResponse();
    service.tools = tools.slice(0, 30).map((tool) => String(tool?.name || '').slice(0, 120)).filter(Boolean);
    service.moreTools = tools.length > 30 || Boolean(nextCursor);
    return service;
  } finally {
    if (session) {
      const response = await fetch(endpoint, {
        method: 'DELETE', headers, redirect: 'error', signal: AbortSignal.timeout(1000),
      }).catch(() => null);
      await response?.body?.cancel().catch(() => {});
    }
  }
}
