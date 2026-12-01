import { redactSecrets, validateAndResolveExternalUrl } from '../security';

const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

export interface SafeFetchOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxRetries?: number;
  allowPrivate?: boolean;
}

export interface SafeFetchResult {
  ok: boolean;
  status: number;
  headers?: Headers;
  text?: string;
  latencyMs: number;
  attempts: number;
  error?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return await res.text();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`Response exceeded ${maxBytes} byte safety cap`);
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function safeFetchWithRetry(rawUrl: string, opts: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const started = Date.now();
  const resolved = await validateAndResolveExternalUrl(rawUrl, { allowPrivate: opts.allowPrivate });
  if (!resolved.ok) {
    return { ok: false, status: 0, latencyMs: Date.now() - started, attempts: 0, error: resolved.error };
  }

  const method = opts.method ?? 'GET';
  const timeoutMs = opts.timeoutMs ?? 12_000;
  // Retry only safe/idempotent requests unless caller explicitly sets maxRetries.
  const maxRetries = opts.maxRetries ?? (method === 'GET' ? 2 : 0);

  let attempts = 0;
  let lastError = 'Network request failed';

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    attempts += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(resolved.url.toString(), {
        method,
        headers: opts.headers,
        body: opts.body,
        redirect: 'error',
        signal: controller.signal,
      });

      if (RETRYABLE_STATUSES.has(res.status) && attempt < maxRetries) {
        const retryAfter = Number(res.headers.get('retry-after'));
        const delayMs = Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(1500, retryAfter * 1000)
          : Math.min(1200, 250 * 2 ** attempt);
        clearTimeout(timer);
        await sleep(delayMs);
        continue;
      }

      const text = await readBoundedText(res, MAX_RESPONSE_BYTES);
      clearTimeout(timer);
      return {
        ok: res.ok,
        status: res.status,
        headers: res.headers,
        text,
        latencyMs: Date.now() - started,
        attempts,
        error: res.ok ? undefined : redactSecrets(`HTTP ${res.status}`),
      };
    } catch (err) {
      clearTimeout(timer);
      lastError = redactSecrets(err instanceof Error ? err.message : 'Network error');
      if (attempt < maxRetries) {
        await sleep(Math.min(1000, 200 * 2 ** attempt));
        continue;
      }
    }
  }

  return {
    ok: false,
    status: 0,
    latencyMs: Date.now() - started,
    attempts,
    error: lastError,
  };
}
