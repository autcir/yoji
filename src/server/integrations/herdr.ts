import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { createConnection } from 'node:net';
import { resolve } from 'node:path';
import type {
  HerdrCliProfile,
  HerdrRoutingRecommendation,
  HerdrRuntimeStatus,
  HerdrSessionState,
  HerdrStructuredEvidence,
  HerdrTerminalLine,
  OrchestrationPlan,
} from '../../shared/commandCenter';
import { redactSecrets } from '../security';

function nowIso(): string {
  return new Date().toISOString();
}

const SAFE_ID_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;

/**
 * Canonical catalog of CLI coding agents supported by Herdr (github.com/herdrdev/herdr).
 * Explicitly distinguishes full integration + session resume vs terminal-state-only detection.
 */
const HERDR_CLI_DEFINITIONS: Array<Omit<HerdrCliProfile, 'binaryInstalledLocally' | 'localVersion'>> = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    binary: 'claude',
    supportTier: 'full_session_resume',
    supportsSessionResume: true,
    recommendedVerticalIds: ['v02-backend', 'v01-architecture', 'v06-database'],
    defaultCapabilities: ['full_session_resume', 'multi_file_edit', 'mcp_tools', 'diff_verification'],
    notes: 'Full Herdr integration with session ID tracking and post-restart session resume.',
  },
  {
    id: 'codex-cli',
    name: 'Codex CLI',
    binary: 'codex',
    supportTier: 'full_session_resume',
    supportsSessionResume: true,
    recommendedVerticalIds: ['v03-frontend', 'v07-qa', 'v02-backend'],
    defaultCapabilities: ['full_session_resume', 'sandbox_exec', 'patch_generation'],
    notes: 'Full Herdr integration with session resume and structured sandbox output.',
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    binary: 'opencode',
    supportTier: 'full_session_resume',
    supportsSessionResume: true,
    recommendedVerticalIds: ['v04-security', 'v09-code-review', 'v02-backend'],
    defaultCapabilities: ['full_session_resume', 'multi_provider_llm', 'security_review'],
    notes: 'Full Herdr integration; strong fit for independent security & code review panes.',
  },
  {
    id: 'gemini-cli',
    name: 'Gemini CLI',
    binary: 'gemini',
    supportTier: 'full_session_resume',
    supportsSessionResume: true,
    recommendedVerticalIds: ['v01-architecture', 'v11-documentation', 'v08-ai-agents'],
    defaultCapabilities: ['full_session_resume', 'long_context_analysis', 'mcp_tools'],
    notes: 'Full Herdr integration with large-context architecture and documentation workflows.',
  },
  {
    id: 'cursor-agent',
    name: 'Cursor Agent CLI',
    binary: 'cursor-agent',
    supportTier: 'full_session_resume',
    supportsSessionResume: true,
    recommendedVerticalIds: ['v03-frontend', 'v10-product-ux'],
    defaultCapabilities: ['full_session_resume', 'ui_refactoring'],
    notes: 'Full Herdr integration with session tracking.',
  },
  {
    id: 'amp',
    name: 'Amp CLI',
    binary: 'amp',
    supportTier: 'full_session_resume',
    supportsSessionResume: true,
    recommendedVerticalIds: ['v02-backend', 'v07-qa'],
    defaultCapabilities: ['full_session_resume', 'code_synthesis'],
    notes: 'Full Herdr integration with thread/session resume.',
  },
  {
    id: 'github-copilot-cli',
    name: 'GitHub Copilot CLI',
    binary: 'gh',
    supportTier: 'terminal_state_only',
    supportsSessionResume: false,
    recommendedVerticalIds: ['v05-devops', 'v12-release'],
    defaultCapabilities: ['terminal_state_detection', 'gh_workflow_assist'],
    notes: 'Tracked via terminal state detection only (no native Herdr session resume).',
  },
  {
    id: 'kimi-code-cli',
    name: 'Kimi Code CLI',
    binary: 'kimi',
    supportTier: 'terminal_state_only',
    supportsSessionResume: false,
    recommendedVerticalIds: ['v02-backend', 'v08-ai-agents'],
    defaultCapabilities: ['terminal_state_detection'],
    notes: 'Detected via Herdr terminal activity state; session resume not supported.',
  },
  {
    id: 'qwen-code',
    name: 'Qwen Code',
    binary: 'qwen',
    supportTier: 'terminal_state_only',
    supportsSessionResume: false,
    recommendedVerticalIds: ['v02-backend', 'v07-qa'],
    defaultCapabilities: ['terminal_state_detection'],
    notes: 'Detected via Herdr terminal state only.',
  },
  {
    id: 'hermes-agent',
    name: 'Hermes Agent',
    binary: 'hermes',
    supportTier: 'terminal_state_only',
    supportsSessionResume: false,
    recommendedVerticalIds: ['v08-ai-agents', 'v05-devops'],
    defaultCapabilities: ['terminal_state_detection'],
    notes: 'Detected via Herdr terminal state only.',
  },
  {
    id: 'grok-cli',
    name: 'Grok CLI',
    binary: 'grok',
    supportTier: 'terminal_state_only',
    supportsSessionResume: false,
    recommendedVerticalIds: ['v01-architecture'],
    defaultCapabilities: ['terminal_state_detection'],
    notes: 'Detected via Herdr terminal state only.',
  },
  {
    id: 'droid',
    name: 'Droid CLI',
    binary: 'droid',
    supportTier: 'terminal_state_only',
    supportsSessionResume: false,
    recommendedVerticalIds: ['v05-devops', 'v02-backend'],
    defaultCapabilities: ['terminal_state_detection'],
    notes: 'Detected via Herdr terminal state only.',
  },
  {
    id: 'kilo-code-cli',
    name: 'Kilo Code CLI',
    binary: 'kilocode',
    supportTier: 'terminal_state_only',
    supportsSessionResume: false,
    recommendedVerticalIds: ['v03-frontend', 'v09-code-review'],
    defaultCapabilities: ['terminal_state_detection'],
    notes: 'Detected via Herdr terminal state only.',
  },
];

const ALLOWED_CLI_BINARIES = new Set(HERDR_CLI_DEFINITIONS.map((d) => d.binary));

function probeHardcodedBinary(binary: string): { installed: boolean; version?: string } {
  if (binary !== 'herdr' && !ALLOWED_CLI_BINARIES.has(binary)) {
    return { installed: false };
  }
  try {
    const out = execFileSync(binary, ['--version'], {
      encoding: 'utf8',
      timeout: 2000,
      maxBuffer: 32 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const firstLine = out.trim().split(/\r?\n/)[0]?.slice(0, 100) || 'installed';
    return { installed: true, version: redactSecrets(firstLine) };
  } catch {
    return { installed: false };
  }
}

export function getHerdrCliCatalog(): HerdrCliProfile[] {
  return HERDR_CLI_DEFINITIONS.map((def) => {
    const probe = probeHardcodedBinary(def.binary);
    return {
      ...def,
      binaryInstalledLocally: probe.installed,
      localVersion: probe.version,
    };
  });
}

export function resolveHerdrSocketPath(): string | undefined {
  const configured = process.env.HERDR_SOCKET_PATH?.trim();
  if (configured) {
    // Reject obvious control chars or shell metacharacters
    if (/[\0\r\n;|&$`]/.test(configured)) return undefined;
    return resolve(configured);
  }
  const xdg = process.env.XDG_RUNTIME_DIR?.trim();
  const candidates = [
    ...(xdg ? [resolve(xdg, 'herdr.sock'), resolve(xdg, 'herdr', 'herdr.sock')] : []),
    '/tmp/herdr.sock',
  ];
  return candidates.find((p) => existsSync(p));
}

async function probeUnixSocket(socketPath: string): Promise<boolean> {
  try {
    if (!existsSync(socketPath)) return false;
    const st = statSync(socketPath);
    if (!st.isSocket()) return false;
  } catch {
    return false;
  }

  return await new Promise<boolean>((resolvePromise) => {
    const conn = createConnection({ path: socketPath });
    const timer = setTimeout(() => {
      conn.destroy();
      resolvePromise(false);
    }, 1500);
    conn.once('connect', () => {
      clearTimeout(timer);
      conn.end();
      resolvePromise(true);
    });
    conn.once('error', () => {
      clearTimeout(timer);
      resolvePromise(false);
    });
  });
}

export async function probeHerdrRuntime(): Promise<HerdrRuntimeStatus> {
  const checkedAt = nowIso();
  const cliProbe = probeHardcodedBinary('herdr');
  const socketPath = resolveHerdrSocketPath();
  const socketReachable = socketPath ? await probeUnixSocket(socketPath) : false;
  const catalog = getHerdrCliCatalog();
  const installedCliCount = catalog.filter((c) => c.binaryInstalledLocally).length;

  let activePanesDiscovered = 0;
  if (cliProbe.installed) {
    try {
      const listOut = execFileSync('herdr', ['list', '--json'], {
        encoding: 'utf8',
        timeout: 3000,
        maxBuffer: 256 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const parsed = JSON.parse(listOut);
      if (Array.isArray(parsed)) activePanesDiscovered = parsed.length;
    } catch {
      // Herdr daemon may have zero active panes or different list flag
    }
  }

  const transportMode: HerdrRuntimeStatus['transportMode'] = socketReachable
    ? 'socket_api'
    : cliProbe.installed
      ? 'cli_binary'
      : 'not_installed';

  const persistenceSemantics =
    'Herdr TUI keeps CLI processes alive when Electron disconnects; after host reboot it restores layout and supported sessions (not original OS PIDs).';

  const detail =
    transportMode === 'socket_api'
      ? `Herdr Unix socket reachable at ${socketPath} (${activePanesDiscovered} active pane(s); ${installedCliCount}/${catalog.length} CLI binaries detected).`
      : transportMode === 'cli_binary'
        ? `Herdr CLI detected (${cliProbe.version}); ${activePanesDiscovered} active pane(s), ${installedCliCount}/${catalog.length} CLI binaries installed locally.`
        : `Herdr CLI/socket is not installed on this host (${installedCliCount}/${catalog.length} coding CLI binaries detected). Execution Fabric adapter is ready and waiting for local Herdr installation.`;

  return {
    provider: 'herdr',
    installed: cliProbe.installed || socketReachable,
    version: cliProbe.version,
    socketPath,
    socketReachable,
    transportMode,
    persistenceSemantics,
    activePanesDiscovered,
    installedCliCount,
    totalCatalogClis: catalog.length,
    checkedAt,
    detail,
    remediationHint:
      transportMode === 'not_installed'
        ? 'Install Herdr from https://github.com/herdrdev/herdr on the workstation/runner host (or export HERDR_SOCKET_PATH) and install desired coding CLIs (claude, codex, opencode, gemini).'
        : undefined,
  };
}

/**
 * Invokes Herdr CLI safely (argv-only, no shell) when installed locally.
 * Never fabricates execution when Herdr is absent.
 */
export function runHerdrCliCommand(
  args: string[],
  timeoutMs = 8000,
): { ok: boolean; stdout: string; stderr: string; notInstalled?: boolean } {
  const probe = probeHardcodedBinary('herdr');
  if (!probe.installed) {
    return {
      ok: false,
      stdout: '',
      stderr: 'Herdr binary is not installed in PATH on this host.',
      notInstalled: true,
    };
  }
  try {
    const stdout = execFileSync('herdr', args, {
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, stdout: redactSecrets(stdout), stderr: '' };
  } catch (err: unknown) {
    const e = err as { stdout?: string | Buffer; stderr?: string | Buffer; message?: string };
    const stdout = typeof e.stdout === 'string' ? e.stdout : Buffer.isBuffer(e.stdout) ? e.stdout.toString('utf8') : '';
    const stderr =
      typeof e.stderr === 'string'
        ? e.stderr
        : Buffer.isBuffer(e.stderr)
          ? e.stderr.toString('utf8')
          : e.message || 'Herdr command failed';
    return { ok: false, stdout: redactSecrets(stdout), stderr: redactSecrets(stderr) };
  }
}

export function spawnHerdrPane(input: {
  paneId: string;
  cliBinary: string;
  workingDirectory: string;
  initialPrompt?: string;
}): { ok: boolean; executionMode: 'live_herdr_cli' | 'herdr_not_installed'; output: string; state: HerdrSessionState } {
  if (!SAFE_ID_REGEX.test(input.paneId) || !ALLOWED_CLI_BINARIES.has(input.cliBinary)) {
    return {
      ok: false,
      executionMode: 'herdr_not_installed',
      output: 'Rejected invalid paneId or unapproved CLI binary name.',
      state: 'failed',
    };
  }
  const absDir = resolve(input.workingDirectory);
  if (!existsSync(absDir)) {
    return {
      ok: false,
      executionMode: 'herdr_not_installed',
      output: `Working directory does not exist: ${absDir}`,
      state: 'failed',
    };
  }

  const args = ['spawn', '--name', input.paneId, '--cwd', absDir, '--', input.cliBinary];
  const res = runHerdrCliCommand(args);
  if (res.notInstalled) {
    return {
      ok: false,
      executionMode: 'herdr_not_installed',
      output:
        'Herdr runtime is not installed on this host. Session specification registered in AutCir Execution Fabric; install Herdr CLI (github.com/herdrdev/herdr) on the runner host to attach live PTY execution.',
      state: 'runtime_unavailable',
    };
  }
  if (!res.ok) {
    return {
      ok: false,
      executionMode: 'live_herdr_cli',
      output: res.stderr || 'Failed to spawn Herdr pane',
      state: 'failed',
    };
  }
  if (input.initialPrompt) {
    runHerdrCliCommand(['send', input.paneId, input.initialPrompt]);
  }
  return {
    ok: true,
    executionMode: 'live_herdr_cli',
    output: res.stdout || `Spawned live Herdr pane "${input.paneId}" (${input.cliBinary}) in ${absDir}`,
    state: input.initialPrompt ? 'running' : 'idle',
  };
}

export function sendPromptToHerdrPane(
  paneId: string,
  prompt: string,
): { ok: boolean; notInstalled?: boolean; detail: string } {
  if (!SAFE_ID_REGEX.test(paneId)) {
    return { ok: false, detail: 'Invalid paneId' };
  }
  const res = runHerdrCliCommand(['send', paneId, prompt.slice(0, 4000)]);
  if (res.notInstalled) {
    return {
      ok: false,
      notInstalled: true,
      detail: 'Herdr binary is not installed locally — prompt recorded in session history; connect a live Herdr host to dispatch to the CLI PTY.',
    };
  }
  return {
    ok: res.ok,
    detail: res.ok ? res.stdout || `Dispatched prompt to Herdr pane ${paneId}` : res.stderr,
  };
}

export function captureHerdrPaneOutput(
  paneId: string,
): { ok: boolean; notInstalled?: boolean; lines: string[]; stateHint?: HerdrSessionState; error?: string } {
  if (!SAFE_ID_REGEX.test(paneId)) {
    return { ok: false, lines: [], error: 'Invalid paneId' };
  }
  const res = runHerdrCliCommand(['capture', paneId]);
  if (res.notInstalled) {
    return {
      ok: false,
      notInstalled: true,
      lines: [],
      stateHint: 'runtime_unavailable',
      error: 'Herdr binary is not installed on this host.',
    };
  }
  if (!res.ok) {
    return { ok: false, lines: [], error: res.stderr };
  }
  const lines = res.stdout.split(/\r?\n/).filter((l) => l.length > 0).slice(-200);
  const tail = lines.slice(-5).join('\n');
  let stateHint: HerdrSessionState = 'running';
  if (/(\?\s*$|confirm|approve|y\/n|waiting for input)/i.test(tail)) stateHint = 'awaiting_input';
  else if (/(all tests passed|done|completed|ready for review|\$\s*$)/i.test(tail)) stateHint = 'idle';
  return { ok: true, lines, stateHint };
}

export function stopHerdrPane(paneId: string): { ok: boolean; notInstalled?: boolean; detail: string } {
  if (!SAFE_ID_REGEX.test(paneId)) return { ok: false, detail: 'Invalid paneId' };
  const res = runHerdrCliCommand(['kill', paneId]);
  if (res.notInstalled) {
    return { ok: true, notInstalled: true, detail: 'Session marked stopped in AutCir Execution Fabric (Herdr not installed locally).' };
  }
  return { ok: res.ok, detail: res.ok ? `Stopped Herdr pane ${paneId}` : res.stderr };
}

/**
 * Pure routing engine: maps Central Brain OrchestrationPlan vertical steps to the optimal
 * Herdr coding CLI (e.g., Backend -> Claude Code, Frontend -> Codex CLI, Security/Review -> OpenCode).
 */
export function buildHerdrPlanRouting(plan: OrchestrationPlan): HerdrRoutingRecommendation[] {
  const catalogById = new Map(HERDR_CLI_DEFINITIONS.map((c) => [c.id, c]));

  const pickCliId = (verticalId: string): { cliId: string; rationale: string } => {
    switch (verticalId) {
      case 'v02-backend':
      case 'v06-database':
        return {
          cliId: 'claude-code',
          rationale: 'Backend & data layer engineering routed to Claude Code (full session resume + multi-file edits).',
        };
      case 'v03-frontend':
      case 'v10-product-ux':
        return {
          cliId: 'codex-cli',
          rationale: 'Frontend & UI implementation routed to Codex CLI (full session resume + fast component iteration).',
        };
      case 'v04-security':
      case 'v09-code-review':
        return {
          cliId: 'opencode',
          rationale: 'Independent Security & Code Review routed to OpenCode (model separation from coding agent).',
        };
      case 'v01-architecture':
      case 'v11-documentation':
      case 'v08-ai-agents':
        return {
          cliId: 'gemini-cli',
          rationale: 'Architecture & cross-repo documentation routed to Gemini CLI (long-context comprehension).',
        };
      case 'v05-devops':
      case 'v12-release':
        return {
          cliId: 'github-copilot-cli',
          rationale: 'DevOps & GitHub CI/CD release operations routed to GitHub Copilot CLI (terminal-state tracked).',
        };
      default:
        return {
          cliId: 'amp',
          rationale: 'QA & general verification routed to Amp CLI (full session resume).',
        };
    }
  };

  return plan.steps.map((step) => {
    const choice = pickCliId(step.verticalId);
    const def = catalogById.get(choice.cliId) ?? HERDR_CLI_DEFINITIONS[0];
    return {
      stepId: step.id,
      stepTitle: step.title,
      verticalId: step.verticalId,
      recommendedCliId: def.id,
      recommendedCliName: def.name,
      supportTier: def.supportTier,
      rationale: choice.rationale,
    };
  });
}

/**
 * Parses captured Herdr terminal output into structured, secret-redacted engineering evidence
 * (detected touched file paths, executed commands, test pass signals, and errors).
 */
export function extractStructuredEvidenceFromTerminal(
  buffer: HerdrTerminalLine[],
): HerdrStructuredEvidence {
  const joined = buffer.map((l) => redactSecrets(l.text)).join('\n');
  const fileMatches = joined.match(/(?:src|convex|scripts|tests|app|packages)\/[a-zA-Z0-9._/-]+\.[a-zA-Z0-9]{1,8}/g) ?? [];
  const detectedFiles = Array.from(new Set(fileMatches)).slice(0, 20);

  const cmdMatches = buffer
    .filter((l) => l.stream === 'prompt' || /^\s*(\$|npm |pnpm |bun |npx |pytest |cargo |git )/.test(l.text))
    .map((l) => redactSecrets(l.text).slice(0, 140));
  const detectedCommands = Array.from(new Set(cmdMatches)).slice(0, 15);

  const testsMentioned = /\b(vitest|jest|pytest|cargo test|tests? passed|0 failed|passing)\b/i.test(joined);
  const errorsDetected = buffer
    .filter((l) => l.stream === 'stderr' || /\b(error:|failed|exception|traceback|fatal)\b/i.test(l.text))
    .map((l) => redactSecrets(l.text).slice(0, 180))
    .slice(0, 10);

  const summary = `Collected ${buffer.length} terminal line(s): ${detectedFiles.length} file ref(s), ${detectedCommands.length} command/prompt(s), testsMentioned=${testsMentioned}, errors=${errorsDetected.length}.`;

  return {
    extractedAt: nowIso(),
    summary,
    detectedFiles,
    detectedCommands,
    testsMentioned,
    errorsDetected,
  };
}
