import { redactSecrets } from '../security';
import { safeFetchWithRetry } from './httpClient';

const TIMEOUT_MS = 10_000;

export async function probeMcpServer(
  endpointUrl: string | undefined,
  token: string | null,
): Promise<{ ok: boolean; latencyMs: number; tools?: string[]; error?: string }> {
  if (!endpointUrl) {
    return { ok: false, latencyMs: 0, error: 'MCP server endpoint URL is not configured' };
  }
  const started = Date.now();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const initRes = await safeFetchWithRetry(endpointUrl.trim(), {
    method: 'POST',
    headers,
    timeoutMs: TIMEOUT_MS,
    maxRetries: 1,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'AutCir-DevOps-Command-Center', version: '1.0.0' },
      },
    }),
  });

  if (!initRes.ok) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: redactSecrets(initRes.status ? `MCP initialize returned HTTP ${initRes.status}` : initRes.error || 'Unable to reach MCP server'),
    };
  }

  const sessionId = initRes.headers?.get('mcp-session-id');
  if (sessionId) headers['mcp-session-id'] = sessionId;

  const toolsRes = await safeFetchWithRetry(endpointUrl.trim(), {
    method: 'POST',
    headers,
    timeoutMs: TIMEOUT_MS,
    maxRetries: 1,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {},
    }),
  });

  const latencyMs = Date.now() - started;
  if (!toolsRes.ok) return { ok: true, latencyMs, tools: [] };
  const contentType = toolsRes.headers?.get('content-type') || '';
  if (!contentType.includes('application/json') || !toolsRes.text) {
    return { ok: true, latencyMs, tools: [] };
  }
  try {
    const body = JSON.parse(toolsRes.text) as { result?: { tools?: Array<{ name?: string }> } };
    const tools = (body.result?.tools ?? []).map((t) => t.name || '').filter(Boolean);
    return { ok: true, latencyMs, tools };
  } catch {
    return { ok: true, latencyMs, tools: [] };
  }
}
