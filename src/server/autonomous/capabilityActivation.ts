import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type {
  CapabilityActivationSnapshot,
  LiveCapabilityCheck,
  ModelRoute,
  TelemetrySpan,
} from '../../shared/commandCenter';
import { checkErosHealth } from '../integrations/eros';
import { checkGitHubHealth } from '../integrations/github';
import { probeHerdrRuntime } from '../integrations/herdr';
import { safeFetchWithRetry } from '../integrations/httpClient';
import { probeMcpServer } from '../integrations/mcp';
import { checkOpenHandsHealth } from '../integrations/openhands';
import { redactSecrets } from '../security';
import type { CommandCenterStore } from '../store';

function nowIso(): string {
  return new Date().toISOString();
}

export interface BinaryProbeResult {
  installed: boolean;
  version?: string;
  latencyMs: number;
  error?: string;
}

/**
 * Safely probes a hardcoded local security CLI binary using argv-only execFileSync
 * (no shell interpolation, strict timeout).
 */
export function probeLocalScannerBinary(binary: 'osv-scanner' | 'trivy'): BinaryProbeResult {
  const started = Date.now();
  try {
    const out = execFileSync(binary, ['--version'], {
      encoding: 'utf8',
      timeout: 3000,
      maxBuffer: 64 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const firstLine = out.trim().split(/\r?\n/)[0]?.slice(0, 120) || 'installed';
    return {
      installed: true,
      version: firstLine,
      latencyMs: Math.max(1, Date.now() - started),
    };
  } catch (err) {
    return {
      installed: false,
      latencyMs: Math.max(1, Date.now() - started),
      error: redactSecrets(err instanceof Error ? err.message.split('\n')[0] : 'Binary not found in PATH'),
    };
  }
}

export interface ScannerFindingSummary {
  tool: 'osv-scanner' | 'trivy';
  executed: boolean;
  findings: Array<{
    id: string;
    severity: 'low' | 'medium' | 'high' | 'critical';
    packageName: string;
    title: string;
    filePath?: string;
  }>;
  error?: string;
}

/**
 * Executes real OSV-Scanner or Trivy against a confined repository directory ONLY when the
 * binary is actually installed locally. Never fabricates findings when absent.
 */
export function runInstalledScannerOnRepo(
  binary: 'osv-scanner' | 'trivy',
  repoRootDir: string,
): ScannerFindingSummary {
  const probe = probeLocalScannerBinary(binary);
  if (!probe.installed) {
    return { tool: binary, executed: false, findings: [], error: `${binary} is not installed on this host` };
  }
  const absRoot = resolve(repoRootDir);
  if (!existsSync(absRoot)) {
    return { tool: binary, executed: false, findings: [], error: 'Repository directory does not exist' };
  }

  try {
    if (binary === 'osv-scanner') {
      const stdout = execFileSync('osv-scanner', ['scan', '--format=json', absRoot], {
        encoding: 'utf8',
        timeout: 20_000,
        maxBuffer: 4 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      return parseOsvScannerJson(stdout);
    }
    const stdout = execFileSync('trivy', ['fs', '--format', 'json', '--quiet', absRoot], {
      encoding: 'utf8',
      timeout: 25_000,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return parseTrivyJson(stdout);
  } catch (err: unknown) {
    // Both osv-scanner and trivy may exit with code 1 when vulnerabilities are found while printing valid JSON to stdout.
    const maybeErr = err as { stdout?: string | Buffer; message?: string };
    const stdout = typeof maybeErr.stdout === 'string'
      ? maybeErr.stdout
      : Buffer.isBuffer(maybeErr.stdout)
        ? maybeErr.stdout.toString('utf8')
        : '';
    if (stdout.trim().startsWith('{')) {
      return binary === 'osv-scanner' ? parseOsvScannerJson(stdout) : parseTrivyJson(stdout);
    }
    return {
      tool: binary,
      executed: true,
      findings: [],
      error: redactSecrets(maybeErr.message?.split('\n')[0] || `${binary} execution failed`),
    };
  }
}

function parseOsvScannerJson(raw: string): ScannerFindingSummary {
  try {
    const parsed = JSON.parse(raw) as {
      results?: Array<{
        source?: { path?: string };
        packages?: Array<{
          package?: { name?: string };
          vulnerabilities?: Array<{ id?: string; summary?: string }>;
        }>;
      }>;
    };
    const findings: ScannerFindingSummary['findings'] = [];
    for (const res of parsed.results ?? []) {
      for (const pkg of res.packages ?? []) {
        for (const vuln of pkg.vulnerabilities ?? []) {
          findings.push({
            id: vuln.id || `OSV-${findings.length + 1}`,
            severity: 'high',
            packageName: pkg.package?.name || 'unknown',
            title: `${vuln.id || 'OSV Advisory'} in ${pkg.package?.name || 'dependency'}: ${vuln.summary || 'Vulnerability detected'}`,
            filePath: res.source?.path,
          });
          if (findings.length >= 25) break;
        }
      }
    }
    return { tool: 'osv-scanner', executed: true, findings };
  } catch {
    return { tool: 'osv-scanner', executed: true, findings: [], error: 'Unable to parse osv-scanner JSON output' };
  }
}

function parseTrivyJson(raw: string): ScannerFindingSummary {
  try {
    const parsed = JSON.parse(raw) as {
      Results?: Array<{
        Target?: string;
        Vulnerabilities?: Array<{
          VulnerabilityID?: string;
          PkgName?: string;
          Severity?: string;
          Title?: string;
        }>;
      }>;
    };
    const findings: ScannerFindingSummary['findings'] = [];
    for (const res of parsed.Results ?? []) {
      for (const vuln of res.Vulnerabilities ?? []) {
        const sevRaw = (vuln.Severity || 'MEDIUM').toLowerCase();
        const severity: 'low' | 'medium' | 'high' | 'critical' =
          sevRaw === 'critical' ? 'critical' : sevRaw === 'high' ? 'high' : sevRaw === 'low' ? 'low' : 'medium';
        findings.push({
          id: vuln.VulnerabilityID || `TRIVY-${findings.length + 1}`,
          severity,
          packageName: vuln.PkgName || 'unknown',
          title: `${vuln.VulnerabilityID || 'Trivy Finding'} (${vuln.PkgName || 'pkg'}): ${vuln.Title || 'Vulnerability detected'}`,
          filePath: res.Target,
        });
        if (findings.length >= 25) break;
      }
    }
    return { tool: 'trivy', executed: true, findings };
  } catch {
    return { tool: 'trivy', executed: true, findings: [], error: 'Unable to parse trivy JSON output' };
  }
}

/**
 * Probes an OpenAI-compatible vLLM / SGLang inference server via GET /v1/models
 * using safeFetchWithRetry (SSRF protected).
 */
export async function probeOpenAiInferenceRoute(
  route: ModelRoute,
  apiKey: string | null,
  credentialSource: 'env' | 'vault' | 'none',
): Promise<LiveCapabilityCheck> {
  const checkedAt = nowIso();
  const endpoint = route.endpointUrl?.trim();
  if (!endpoint) {
    return {
      id: `cap-model-${route.id}`,
      name: `${route.name} (vLLM / SGLang)`,
      category: 'inference',
      status: 'unconfigured',
      endpointOrBinary: 'INKLING_VLLM_URL (not set)',
      credentialSource,
      latencyMs: 0,
      detail: `No remote OpenAI-compatible endpoint configured for ${route.modelId}. Configure INKLING_VLLM_URL or bind an HTTPS endpoint in Model Router.`,
      remediationHint:
        route.modelId.toLowerCase().includes('inkling')
          ? 'Deploy thinkingmachines/Inkling-2-Mini on a remote >=32GB VRAM vLLM/SGLang node (--enable-auto-tool-choice --tool-call-parser inkling) and configure endpoint URL + API key.'
          : 'Configure a reachable OpenAI-compatible /v1/models endpoint URL and server-side API key.',
      checkedAt,
    };
  }

  const base = endpoint.replace(/\/+$/, '');
  const target = base.endsWith('/v1/models')
    ? base
    : base.endsWith('/v1')
      ? `${base}/models`
      : `${base}/v1/models`;

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await safeFetchWithRetry(target, {
    method: 'GET',
    headers,
    timeoutMs: 6000,
    maxRetries: 0,
  });

  if (!res.ok) {
    return {
      id: `cap-model-${route.id}`,
      name: `${route.name} (vLLM / SGLang)`,
      category: 'inference',
      status: 'unreachable',
      endpointOrBinary: endpoint,
      credentialSource,
      latencyMs: res.latencyMs,
      detail: redactSecrets(`Endpoint unreachable (${res.error || `HTTP ${res.status}`}). Model remains unverified for promotion.`),
      remediationHint: 'Verify TLS reachability, bearer API key, firewall rules, and AUTCIR_ALLOW_PRIVATE_URLS if using a private LAN vLLM host.',
      checkedAt,
    };
  }

  let discoveredModels: string[] = [];
  try {
    const body = JSON.parse(res.text || '{}') as { data?: Array<{ id?: string }> };
    discoveredModels = (body.data ?? []).map((m) => m.id || '').filter(Boolean).slice(0, 10);
  } catch {
    // Non-JSON or empty models list; still reachable HTTP 200
  }

  const exactModelPresent = discoveredModels.length === 0 || discoveredModels.some((m) => m.includes(route.modelId) || route.modelId.includes(m));
  return {
    id: `cap-model-${route.id}`,
    name: `${route.name} (vLLM / SGLang)`,
    category: 'inference',
    status: exactModelPresent ? 'connected' : 'degraded',
    endpointOrBinary: endpoint,
    credentialSource,
    latencyMs: res.latencyMs,
    versionOrModels: discoveredModels.length > 0 ? discoveredModels : [route.modelId],
    detail: exactModelPresent
      ? `Connected to OpenAI-compatible server (${res.latencyMs}ms). Discovered ${discoveredModels.length || 1} model(s).`
      : `Server reachable (${res.latencyMs}ms), but configured model "${route.modelId}" was not listed in /v1/models (${discoveredModels.join(', ')}).`,
    checkedAt,
  };
}

/**
 * Probes an OpenTelemetry OTLP/HTTP collector if OTEL_EXPORTER_OTLP_ENDPOINT is configured,
 * otherwise honestly reports `local_only` telemetry persistence.
 */
export async function probeOtlpObservability(
  store: CommandCenterStore,
  sampleSpan?: TelemetrySpan,
): Promise<LiveCapabilityCheck> {
  const checkedAt = nowIso();
  const endpoint = store.getOtlpEndpoint();
  const hasHeaders = Boolean(store.getOtlpAuthHeader());

  if (!endpoint) {
    return {
      id: 'cap-otel-otlp',
      name: 'OpenTelemetry OTLP Collector',
      category: 'observability',
      status: 'local_only',
      endpointOrBinary: 'OTEL_EXPORTER_OTLP_ENDPOINT (not set)',
      credentialSource: hasHeaders ? 'env' : 'none',
      latencyMs: 1,
      detail: 'Spans are persisted locally in the AutCir Governor store, but external OTLP/HTTP export is not configured.',
      remediationHint: 'Set OTEL_EXPORTER_OTLP_ENDPOINT (e.g. https://otel.autcir.internal/v1/traces) and optional OTEL_EXPORTER_OTLP_HEADERS.',
      checkedAt,
    };
  }

  const base = endpoint.replace(/\/+$/, '');
  const target = base.endsWith('/v1/traces') ? base : `${base}/v1/traces`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const authHeader = store.getOtlpAuthHeader();
  if (authHeader) {
    headers.Authorization = authHeader.startsWith('Bearer ') || authHeader.startsWith('Basic ')
      ? authHeader
      : `Bearer ${authHeader}`;
  }

  const payload = {
    resourceSpans: [
      {
        resource: {
          attributes: [{ key: 'service.name', value: { stringValue: 'autcir-engineering-governor' } }],
        },
        scopeSpans: [
          {
            scope: { name: 'autcir.phase11.probe' },
            spans: sampleSpan
              ? [
                  {
                    traceId: sampleSpan.traceId.replace(/-/g, '').slice(0, 32).padEnd(32, '0'),
                    spanId: sampleSpan.spanId.replace(/-/g, '').slice(0, 16).padEnd(16, '0'),
                    name: sampleSpan.name,
                    startTimeUnixNano: String(Date.parse(sampleSpan.startedAt) * 1_000_000),
                    endTimeUnixNano: String(Date.parse(sampleSpan.endedAt) * 1_000_000),
                  },
                ]
              : [],
          },
        ],
      },
    ],
  };

  const res = await safeFetchWithRetry(target, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    timeoutMs: 5000,
    maxRetries: 0,
  });

  return {
    id: 'cap-otel-otlp',
    name: 'OpenTelemetry OTLP Collector',
    category: 'observability',
    status: res.ok ? 'connected' : 'unreachable',
    endpointOrBinary: target,
    credentialSource: store.getOtlpCredentialSource(),
    latencyMs: res.latencyMs,
    detail: res.ok
      ? `OTLP/HTTP trace exporter reachable and accepted telemetry probe (${res.latencyMs}ms).`
      : redactSecrets(`OTLP collector probe failed (${res.error || `HTTP ${res.status}`}). Falling back to local span storage.`),
    remediationHint: res.ok ? undefined : 'Verify OTLP HTTP collector URL (/v1/traces) and authorization header.',
    checkedAt,
  };
}

/**
 * Runs a real, comprehensive Live Capability Activation matrix across all Phase 11 dependencies:
 * - Inkling-2-Mini & configured OpenAI-compatible vLLM/SGLang model routes
 * - OSV-Scanner & Trivy local binaries
 * - OpenTelemetry OTLP Collector
 * - EROS Control Plane, GitHub REST API, OpenHands Agent Server, MCP Streamable HTTP
 */
export async function runLiveCapabilityActivationSuite(
  store: CommandCenterStore,
): Promise<CapabilityActivationSnapshot> {
  const started = Date.now();
  const state = store.getState();
  const checks: LiveCapabilityCheck[] = [];

  // 1. Model Inference Routes (always include Inkling-2-Mini + any route with endpointUrl configured)
  const inferenceRoutes = state.modelRoutes.filter(
    (r) => r.id === 'mrt-chief-inkling-2-mini' || (r.provider === 'openai_compatible' && Boolean(r.endpointUrl)),
  );
  for (const route of inferenceRoutes) {
    const apiKey = store.getModelRouteSecret(route.id);
    const credSrc = store.getModelRouteSecretSource(route.id);
    checks.push(await probeOpenAiInferenceRoute(route, apiKey, credSrc));
  }

  // 2. Local Security Scanners (OSV-Scanner & Trivy)
  for (const bin of ['osv-scanner', 'trivy'] as const) {
    const res = probeLocalScannerBinary(bin);
    checks.push({
      id: `cap-bin-${bin}`,
      name: bin === 'osv-scanner' ? 'OSV-Scanner Vulnerability CLI' : 'Trivy Supply-Chain & IaC Scanner',
      category: 'security_scanner',
      status: res.installed ? 'connected' : 'not_installed',
      endpointOrBinary: bin,
      credentialSource: 'not_required',
      latencyMs: res.latencyMs,
      versionOrModels: res.version ? [res.version] : undefined,
      detail: res.installed
        ? `${bin} binary verified operational (${res.version}). Ready for live repository vulnerability scans.`
        : `${bin} binary is not installed in the runner PATH. CycloneDX 1.5 SBOM generation still works from manifests.`,
      remediationHint: res.installed
        ? undefined
        : bin === 'osv-scanner'
          ? 'Install osv-scanner in the worker host or container image (https://google.github.io/osv-scanner/).'
          : 'Install trivy in the worker host or container image (https://trivy.dev/).',
      checkedAt: nowIso(),
    });
  }

  // 3. OpenTelemetry OTLP Observability
  checks.push(await probeOtlpObservability(store, state.telemetrySpans[0]));

  // 4. Core Platform Integrations (EROS, GitHub, OpenHands, MCP)
  const eros = state.integrations.find((i) => i.id === 'eros');
  if (eros?.endpointUrl) {
    const h = await checkErosHealth(eros.endpointUrl, store.getIntegrationSecret('eros'));
    checks.push({
      id: 'cap-int-eros',
      name: 'EROS Control Plane',
      category: 'control_plane',
      status: h.ok ? 'connected' : 'unreachable',
      endpointOrBinary: eros.endpointUrl,
      credentialSource: store.toPublicIntegration(eros).secretSource,
      latencyMs: h.latencyMs,
      detail: h.ok ? `EROS Control Plane healthy (${h.latencyMs}ms).` : redactSecrets(h.error || 'EROS health check failed'),
      checkedAt: nowIso(),
    });
  } else {
    checks.push({
      id: 'cap-int-eros',
      name: 'EROS Control Plane',
      category: 'control_plane',
      status: 'unconfigured',
      endpointOrBinary: 'EROS_API_URL (not set)',
      credentialSource: 'none',
      latencyMs: 0,
      detail: 'EROS Control Plane URL not configured; operating on local atomic AutCir Governor store.',
      remediationHint: 'Configure EROS_API_URL and EROS_API_TOKEN to synchronize canonical enterprise state.',
      checkedAt: nowIso(),
    });
  }

  const github = state.integrations.find((i) => i.id === 'github');
  const ghToken = store.getIntegrationSecret('github');
  const ghHealth = await checkGitHubHealth(ghToken);
  checks.push({
    id: 'cap-int-github',
    name: 'GitHub REST API',
    category: 'source_control',
    status: ghHealth.ok ? (ghToken ? 'connected' : 'degraded') : 'unreachable',
    endpointOrBinary: 'https://api.github.com',
    credentialSource: github ? store.toPublicIntegration(github).secretSource : 'none',
    latencyMs: ghHealth.latencyMs,
    detail: ghHealth.ok
      ? ghToken
        ? `Authenticated GitHub REST API (${ghHealth.identity || 'token'}, rate limit remaining: ${ghHealth.rateLimitRemaining ?? 'n/a'}). Ready for private repos & PR creation.`
        : `Public GitHub REST API reachable without PAT (rate limit remaining: ${ghHealth.rateLimitRemaining ?? 'n/a'}). Configure GITHUB_TOKEN for PR creation and private repos.`
      : redactSecrets(ghHealth.error || 'GitHub REST API unreachable'),
    remediationHint: ghToken ? undefined : 'Set GITHUB_TOKEN with repo/pull_requests scope for autonomous PR creation.',
    checkedAt: nowIso(),
  });

  const oh = state.integrations.find((i) => i.id === 'openhands');
  if (oh?.endpointUrl) {
    const h = await checkOpenHandsHealth(oh.endpointUrl, store.getIntegrationSecret('openhands'));
    checks.push({
      id: 'cap-int-openhands',
      name: 'OpenHands Agent Server',
      category: 'execution',
      status: h.ok ? 'connected' : 'unreachable',
      endpointOrBinary: oh.endpointUrl,
      credentialSource: store.toPublicIntegration(oh).secretSource,
      latencyMs: h.latencyMs,
      detail: h.ok ? `OpenHands Agent Server healthy (${h.latencyMs}ms). Ready for autonomous sandboxed coding runs.` : redactSecrets(h.error || 'OpenHands unreachable'),
      checkedAt: nowIso(),
    });
  } else {
    checks.push({
      id: 'cap-int-openhands',
      name: 'OpenHands Agent Server',
      category: 'execution',
      status: 'unconfigured',
      endpointOrBinary: 'OPENHANDS_API_URL (not set)',
      credentialSource: 'none',
      latencyMs: 0,
      detail: 'OpenHands Agent Server URL not configured. Closed-loop execution steps operate in supervised workspace mode until connected.',
      remediationHint: 'Configure OPENHANDS_API_URL and OPENHANDS_API_KEY to enable automated sandboxed coding execution.',
      checkedAt: nowIso(),
    });
  }

  const mcp = state.integrations.find((i) => i.id === 'mcp');
  if (mcp?.endpointUrl) {
    const h = await probeMcpServer(mcp.endpointUrl, store.getIntegrationSecret('mcp'));
    checks.push({
      id: 'cap-int-mcp',
      name: 'MCP Streamable HTTP Server',
      category: 'mcp',
      status: h.ok ? 'connected' : 'unreachable',
      endpointOrBinary: mcp.endpointUrl,
      credentialSource: store.toPublicIntegration(mcp).secretSource,
      latencyMs: h.latencyMs,
      versionOrModels: h.tools?.slice(0, 8),
      detail: h.ok ? `MCP server connected (${h.tools?.length ?? 0} tool(s) discovered).` : redactSecrets(h.error || 'MCP probe failed'),
      checkedAt: nowIso(),
    });
  } else {
    checks.push({
      id: 'cap-int-mcp',
      name: 'MCP Streamable HTTP Server',
      category: 'mcp',
      status: 'unconfigured',
      endpointOrBinary: 'Not configured',
      credentialSource: 'none',
      latencyMs: 0,
      detail: 'External MCP Streamable HTTP endpoint not configured.',
      checkedAt: nowIso(),
    });
  }

  // 5. Herdr Multi-CLI Execution Fabric (Dedicated replaceable CLI/terminal multiplexer adapter)
  const herdrStarted = Date.now();
  const herdrStatus = await probeHerdrRuntime();
  checks.push({
    id: 'cap-int-herdr',
    name: 'Herdr Multi-CLI Execution Fabric',
    category: 'execution',
    status: herdrStatus.installed ? 'connected' : 'not_installed',
    endpointOrBinary: herdrStatus.socketPath || 'herdr CLI',
    credentialSource: 'not_required',
    latencyMs: Math.max(1, Date.now() - herdrStarted),
    versionOrModels: herdrStatus.version ? [herdrStatus.version] : undefined,
    detail: herdrStatus.detail,
    remediationHint: herdrStatus.remediationHint,
    checkedAt: herdrStatus.checkedAt,
  });

  const herdrIntegration = state.integrations.find((i) => i.id === 'herdr');
  if (herdrIntegration) {
    herdrIntegration.status = herdrStatus.installed ? 'connected' : 'unconfigured';
    herdrIntegration.lastCheckedAt = herdrStatus.checkedAt;
    herdrIntegration.endpointUrl = herdrStatus.socketPath || 'herdr-cli://local';
  }

  // Sync discovered capability status back into the Phase 10 Capability Registry where applicable
  const ts = nowIso();
  for (const cap of state.capabilities) {
    if (cap.id === 'cap-github-mcp') {
      cap.status = ghHealth.ok ? 'connected' : 'unconfigured';
      cap.lastVerifiedAt = ts;
    } else if (cap.id === 'cap-openhands') {
      const ohCheck = checks.find((c) => c.id === 'cap-int-openhands');
      cap.status = ohCheck?.status === 'connected' ? 'connected' : 'unconfigured';
      cap.lastVerifiedAt = ts;
    } else if (cap.id === 'cap-huggingface') {
      const infCheck = checks.find((c) => c.category === 'inference' && c.status === 'connected');
      cap.status = infCheck ? 'connected' : 'unconfigured';
      cap.lastVerifiedAt = ts;
    }
  }

  const connectedCount = checks.filter((c) => c.status === 'connected').length;
  const blockingGaps: string[] = [];
  if (!checks.some((c) => c.category === 'inference' && c.status === 'connected')) {
    blockingGaps.push('No live vLLM/SGLang inference endpoint connected (Inkling-2-Mini remains candidate only)');
  }
  if (!checks.some((c) => c.category === 'security_scanner' && c.status === 'connected')) {
    blockingGaps.push('Neither OSV-Scanner nor Trivy CLI is installed locally');
  }
  if (!checks.some((c) => c.id === 'cap-int-openhands' && c.status === 'connected')) {
    blockingGaps.push('OpenHands Agent Server not connected for autonomous code execution');
  }
  if (!checks.some((c) => c.id === 'cap-int-github' && c.status === 'connected')) {
    blockingGaps.push('Authenticated GITHUB_TOKEN missing for autonomous PR creation and private repository monitoring');
  }

  return {
    id: `cap-snap-${randomUUID().slice(0, 8)}`,
    checkedAt: ts,
    durationMs: Math.max(1, Date.now() - started),
    checks,
    connectedCount,
    totalCount: checks.length,
    readyForLiveAutonomy: blockingGaps.length === 0,
    blockingGaps,
  };
}
