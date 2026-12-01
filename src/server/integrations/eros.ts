import { redactSecrets } from '../security';
import { safeFetchWithRetry } from './httpClient';

const TIMEOUT_MS = 10_000;

export async function checkErosHealth(
  endpointUrl: string | undefined,
  token: string | null,
): Promise<{ ok: boolean; latencyMs: number; statusCode?: number; version?: string; error?: string }> {
  if (!endpointUrl) {
    return { ok: false, latencyMs: 0, error: 'EROS Control Plane endpoint URL is not configured' };
  }
  const base = endpointUrl.trim().replace(/\/+$/, '');
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'AutCir-DevOps-Command-Center/1.0',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await safeFetchWithRetry(`${base}/api/v1/health`, {
    method: 'GET',
    headers,
    timeoutMs: TIMEOUT_MS,
    maxRetries: 2,
  });

  if (!res.ok) {
    return {
      ok: false,
      latencyMs: res.latencyMs,
      statusCode: res.status || undefined,
      error: redactSecrets(res.status ? `EROS health probe returned HTTP ${res.status}` : res.error || 'Unable to reach EROS Control Plane'),
    };
  }
  let version: string | undefined;
  try {
    const data = JSON.parse(res.text || '{}') as { version?: string };
    version = data.version;
  } catch {
    // Optional JSON body.
  }
  return { ok: true, latencyMs: res.latencyMs, statusCode: res.status, version };
}
