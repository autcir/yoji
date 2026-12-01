import { redactSecrets } from '../security';
import { safeFetchWithRetry } from './httpClient';

const TIMEOUT_MS = 12_000;

export interface OpenHandsLifecycleResult<T = unknown> {
  ok: boolean;
  supported: boolean;
  statusCode?: number;
  data?: T;
  error?: string;
}

function authHeaders(apiKey: string | null, json = false): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (json) headers['Content-Type'] = 'application/json';
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  return headers;
}

function cleanBase(endpointUrl: string): string {
  return endpointUrl.trim().replace(/\/+$/, '');
}

export async function checkOpenHandsHealth(
  endpointUrl: string | undefined,
  apiKey: string | null,
): Promise<{ ok: boolean; latencyMs: number; statusCode?: number; error?: string }> {
  if (!endpointUrl) {
    return { ok: false, latencyMs: 0, error: 'OpenHands Agent Server URL is not configured' };
  }
  const base = cleanBase(endpointUrl);
  const res = await safeFetchWithRetry(`${base}/api/options/config`, {
    method: 'GET',
    headers: authHeaders(apiKey),
    timeoutMs: TIMEOUT_MS,
    maxRetries: 2,
  });
  if (!res.ok) {
    return {
      ok: false,
      latencyMs: res.latencyMs,
      statusCode: res.status || undefined,
      error: redactSecrets(res.status ? `OpenHands server responded HTTP ${res.status}` : res.error || 'Failed to connect to OpenHands'),
    };
  }
  return { ok: true, latencyMs: res.latencyMs, statusCode: res.status };
}

export async function dispatchOpenHandsRun(
  endpointUrl: string,
  apiKey: string | null,
  payload: { prompt: string; repository?: string; branch?: string },
): Promise<{ ok: boolean; externalRunId?: string; workspaceUrl?: string; error?: string }> {
  const base = cleanBase(endpointUrl);
  const res = await safeFetchWithRetry(`${base}/api/conversations`, {
    method: 'POST',
    headers: authHeaders(apiKey, true),
    timeoutMs: TIMEOUT_MS,
    maxRetries: 0,
    body: JSON.stringify({
      initial_user_msg: payload.prompt,
      selected_repository: payload.repository,
      selected_branch: payload.branch,
    }),
  });
  if (!res.ok) {
    return {
      ok: false,
      error: redactSecrets(res.status ? `OpenHands dispatch failed (HTTP ${res.status})` : res.error || 'OpenHands dispatch failed'),
    };
  }
  try {
    const body = JSON.parse(res.text || '{}') as { conversation_id?: string; id?: string };
    const id = body.conversation_id || body.id;
    return {
      ok: true,
      externalRunId: id,
      workspaceUrl: id ? `${base}/conversations/${encodeURIComponent(id)}` : undefined,
    };
  } catch {
    return { ok: true };
  }
}

export async function getOpenHandsSessionStatus(
  endpointUrl: string,
  apiKey: string | null,
  externalRunId: string,
): Promise<OpenHandsLifecycleResult<{ status: string; title?: string; raw?: unknown }>> {
  const base = cleanBase(endpointUrl);
  const res = await safeFetchWithRetry(`${base}/api/conversations/${encodeURIComponent(externalRunId)}`, {
    method: 'GET',
    headers: authHeaders(apiKey),
    timeoutMs: TIMEOUT_MS,
    maxRetries: 1,
  });
  if (res.status === 404 || res.status === 405 || res.status === 501) {
    return { ok: false, supported: false, statusCode: res.status, error: 'NOT SUPPORTED by connected OpenHands version' };
  }
  if (!res.ok) {
    return { ok: false, supported: true, statusCode: res.status, error: redactSecrets(res.error || `HTTP ${res.status}`) };
  }
  try {
    const parsed = JSON.parse(res.text || '{}') as { status?: string; runtime_status?: string; title?: string };
    return {
      ok: true,
      supported: true,
      statusCode: res.status,
      data: { status: parsed.status || parsed.runtime_status || 'running', title: parsed.title, raw: parsed },
    };
  } catch {
    return { ok: true, supported: true, statusCode: res.status, data: { status: 'unknown' } };
  }
}

export async function getOpenHandsEvents(
  endpointUrl: string,
  apiKey: string | null,
  externalRunId: string,
): Promise<OpenHandsLifecycleResult<unknown[]>> {
  const base = cleanBase(endpointUrl);
  const res = await safeFetchWithRetry(`${base}/api/conversations/${encodeURIComponent(externalRunId)}/events`, {
    method: 'GET',
    headers: authHeaders(apiKey),
    timeoutMs: TIMEOUT_MS,
    maxRetries: 1,
  });
  if (res.status === 404 || res.status === 405 || res.status === 501) {
    return { ok: false, supported: false, statusCode: res.status, error: 'NOT SUPPORTED by connected OpenHands version' };
  }
  if (!res.ok) {
    return { ok: false, supported: true, statusCode: res.status, error: redactSecrets(res.error || `HTTP ${res.status}`) };
  }
  try {
    const parsed = JSON.parse(res.text || '[]') as unknown;
    const events = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { events?: unknown[] })?.events)
        ? (parsed as { events: unknown[] }).events
        : [];
    return { ok: true, supported: true, statusCode: res.status, data: events };
  } catch {
    return { ok: true, supported: true, statusCode: res.status, data: [] };
  }
}

export async function sendOpenHandsMessage(
  endpointUrl: string,
  apiKey: string | null,
  externalRunId: string,
  message: string,
): Promise<OpenHandsLifecycleResult> {
  const base = cleanBase(endpointUrl);
  const res = await safeFetchWithRetry(`${base}/api/conversations/${encodeURIComponent(externalRunId)}/message`, {
    method: 'POST',
    headers: authHeaders(apiKey, true),
    timeoutMs: TIMEOUT_MS,
    maxRetries: 0,
    body: JSON.stringify({ message }),
  });
  if (res.status === 404 || res.status === 405 || res.status === 501) {
    return { ok: false, supported: false, statusCode: res.status, error: 'NOT SUPPORTED by connected OpenHands version' };
  }
  if (!res.ok) {
    return { ok: false, supported: true, statusCode: res.status, error: redactSecrets(res.error || `HTTP ${res.status}`) };
  }
  return { ok: true, supported: true, statusCode: res.status };
}

export async function pauseOpenHandsRun(
  endpointUrl: string,
  apiKey: string | null,
  externalRunId: string,
): Promise<OpenHandsLifecycleResult> {
  const base = cleanBase(endpointUrl);
  const res = await safeFetchWithRetry(`${base}/api/conversations/${encodeURIComponent(externalRunId)}/pause`, {
    method: 'POST',
    headers: authHeaders(apiKey),
    timeoutMs: TIMEOUT_MS,
    maxRetries: 0,
  });
  if (res.status === 404 || res.status === 405 || res.status === 501) {
    return { ok: false, supported: false, statusCode: res.status, error: 'Pause is NOT SUPPORTED by connected OpenHands server version' };
  }
  if (!res.ok) {
    return { ok: false, supported: true, statusCode: res.status, error: redactSecrets(res.error || `HTTP ${res.status}`) };
  }
  return { ok: true, supported: true, statusCode: res.status };
}

export async function resumeOpenHandsRun(
  endpointUrl: string,
  apiKey: string | null,
  externalRunId: string,
): Promise<OpenHandsLifecycleResult> {
  const base = cleanBase(endpointUrl);
  const res = await safeFetchWithRetry(`${base}/api/conversations/${encodeURIComponent(externalRunId)}/resume`, {
    method: 'POST',
    headers: authHeaders(apiKey),
    timeoutMs: TIMEOUT_MS,
    maxRetries: 0,
  });
  if (res.status === 404 || res.status === 405 || res.status === 501) {
    return { ok: false, supported: false, statusCode: res.status, error: 'Resume is NOT SUPPORTED by connected OpenHands server version' };
  }
  if (!res.ok) {
    return { ok: false, supported: true, statusCode: res.status, error: redactSecrets(res.error || `HTTP ${res.status}`) };
  }
  return { ok: true, supported: true, statusCode: res.status };
}

export async function getOpenHandsGitDiff(
  endpointUrl: string,
  apiKey: string | null,
  externalRunId: string,
): Promise<OpenHandsLifecycleResult<{ changedFiles: string[]; diff: string }>> {
  const base = cleanBase(endpointUrl);
  const res = await safeFetchWithRetry(`${base}/api/conversations/${encodeURIComponent(externalRunId)}/git/changes`, {
    method: 'GET',
    headers: authHeaders(apiKey),
    timeoutMs: TIMEOUT_MS,
    maxRetries: 1,
  });
  if (res.status === 404 || res.status === 405 || res.status === 501) {
    return { ok: false, supported: false, statusCode: res.status, error: 'Git diff inspection is NOT SUPPORTED by connected OpenHands version' };
  }
  if (!res.ok) {
    return { ok: false, supported: true, statusCode: res.status, error: redactSecrets(res.error || `HTTP ${res.status}`) };
  }
  try {
    const parsed = JSON.parse(res.text || '[]') as Array<{ path?: string }> | { files?: string[]; diff?: string };
    const changedFiles = Array.isArray(parsed)
      ? parsed.map((item) => item.path || '').filter(Boolean)
      : Array.isArray(parsed.files)
        ? parsed.files
        : [];
    const diff = !Array.isArray(parsed) && typeof parsed.diff === 'string' ? redactSecrets(parsed.diff) : '';
    return { ok: true, supported: true, statusCode: res.status, data: { changedFiles, diff } };
  } catch {
    return { ok: true, supported: true, statusCode: res.status, data: { changedFiles: [], diff: '' } };
  }
}

export async function stopOpenHandsRun(
  endpointUrl: string,
  apiKey: string | null,
  externalRunId: string,
): Promise<{ ok: boolean; error?: string }> {
  const base = cleanBase(endpointUrl);
  const res = await safeFetchWithRetry(`${base}/api/conversations/${encodeURIComponent(externalRunId)}/stop`, {
    method: 'POST',
    headers: authHeaders(apiKey),
    timeoutMs: TIMEOUT_MS,
    maxRetries: 1,
  });
  if (!res.ok) {
    return { ok: false, error: redactSecrets(res.status ? `OpenHands stop returned HTTP ${res.status}` : res.error || 'Stop failed') };
  }
  return { ok: true };
}

export async function closeOpenHandsSession(
  endpointUrl: string,
  apiKey: string | null,
  externalRunId: string,
): Promise<OpenHandsLifecycleResult> {
  const base = cleanBase(endpointUrl);
  const res = await safeFetchWithRetry(`${base}/api/conversations/${encodeURIComponent(externalRunId)}`, {
    method: 'DELETE',
    headers: authHeaders(apiKey),
    timeoutMs: TIMEOUT_MS,
    maxRetries: 0,
  });
  if (res.status === 404 || res.status === 405 || res.status === 501) {
    return { ok: false, supported: false, statusCode: res.status, error: 'Session deletion is NOT SUPPORTED by connected OpenHands version' };
  }
  if (!res.ok) {
    return { ok: false, supported: true, statusCode: res.status, error: redactSecrets(res.error || `HTTP ${res.status}`) };
  }
  return { ok: true, supported: true, statusCode: res.status };
}
