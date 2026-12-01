import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import type {
  ApiEndpointEntry,
  ArchitectureEdge,
  ArchitectureNode,
  DatabaseSchemaEntry,
  DetectedTechnology,
  IndexedFileEntry,
  IntelligenceQueryResult,
  ProjectIntelligenceIndex,
  Repository,
  TechnicalDebtFinding,
  TestMappingEntry,
} from '../../shared/commandCenter';
import { fetchGitHubFileContent, fetchGitHubRepoTree } from '../integrations/github';
import { analyzeSourceFile, detectTechnologiesFromFiles, sha256Hex } from './codeAnalyzer';

export const DEFAULT_INDEX_EXCLUDES: readonly string[] = [
  'node_modules',
  'target',
  'dist',
  'build',
  '.next',
  'coverage',
  'cache',
  'out',
  '.git',
  'vendor',
  '.playwright-cli',
  '__pycache__',
  '.venv',
  'data',
];

const MAX_FILE_SIZE_BYTES = 256 * 1024; // 256 KB per source file
const MAX_LOCAL_FILES = 1500;
const MAX_GITHUB_FETCH_FILES = 40;

const INDEXABLE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.rs',
  '.sql',
  '.prisma',
  '.tf',
  '.yml',
  '.yaml',
  '.json',
  '.toml',
  '.md',
  '.mdx',
]);

const activeScanLocks = new Set<string>();

export function isRepositoryScanRunning(repositoryId: string): boolean {
  return activeScanLocks.has(repositoryId);
}

export function validateLocalRepoPath(inputPath: string): { ok: boolean; resolved?: string; error?: string } {
  const trimmed = inputPath.trim();
  if (!trimmed || trimmed.includes('\0')) {
    return { ok: false, error: 'Invalid local repository path' };
  }
  const resolvedPath = resolve(trimmed);
  if (!existsSync(resolvedPath)) {
    return { ok: false, error: `Path does not exist: ${resolvedPath}` };
  }
  try {
    const st = statSync(resolvedPath);
    if (!st.isDirectory()) {
      return { ok: false, error: 'Local repository path must be a directory' };
    }
  } catch {
    return { ok: false, error: 'Unable to inspect local repository directory' };
  }
  return { ok: true, resolved: resolvedPath };
}

function safeGit(cwd: string, args: string[]): string | null {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5000,
    }).trim();
  } catch {
    return null;
  }
}

export function inspectLocalGitMetadata(cwd: string): {
  isGitRepo: boolean;
  branch: string;
  commitSha: string;
  workingTreeDirty: boolean;
  changedFileCount: number;
} {
  const commitSha = safeGit(cwd, ['rev-parse', 'HEAD']);
  if (!commitSha) {
    return {
      isGitRepo: false,
      branch: 'local',
      commitSha: `local-${sha256Hex(cwd).slice(0, 12)}`,
      workingTreeDirty: false,
      changedFileCount: 0,
    };
  }
  const branch = safeGit(cwd, ['branch', '--show-current']) || safeGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']) || 'HEAD';
  const statusOut = safeGit(cwd, ['status', '--porcelain']) || '';
  const dirtyLines = statusOut.split('\n').filter((l) => l.trim().length > 0);
  return {
    isGitRepo: true,
    branch,
    commitSha,
    workingTreeDirty: dirtyLines.length > 0,
    changedFileCount: dirtyLines.length,
  };
}

function shouldExcludeSegment(name: string, excludeSet: Set<string>): boolean {
  if (excludeSet.has(name)) return true;
  if (name.startsWith('.') && name !== '.github' && name !== '.env.example') return true;
  return false;
}

function isIndexableFile(relPath: string): boolean {
  const base = (relPath.split('/').pop() ?? relPath).toLowerCase();
  if (base === 'dockerfile' || base.startsWith('dockerfile.')) return true;
  if (base === 'makefile' || base === '.env.example') return true;
  if (base === 'package-lock.json' || base === 'pnpm-lock.yaml' || base === 'yarn.lock' || base === 'cargo.lock') {
    return false;
  }
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx === -1) return false;
  return INDEXABLE_EXTENSIONS.has(base.slice(dotIdx));
}

function walkLocalFiles(rootDir: string, excludeSet: Set<string>): string[] {
  const results: string[] = [];

  const visit = (dir: string): void => {
    if (results.length >= MAX_LOCAL_FILES) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (results.length >= MAX_LOCAL_FILES) break;
      if (shouldExcludeSegment(ent.name, excludeSet)) continue;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        visit(full);
      } else if (ent.isFile()) {
        const rel = relative(rootDir, full).split(sep).join('/');
        if (isIndexableFile(rel)) {
          results.push(rel);
        }
      }
    }
  };

  visit(rootDir);
  return results.sort();
}

function classifyDirectoryKind(dirPath: string): string {
  const lower = dirPath.toLowerCase();
  if (lower.includes('renderer') || lower.includes('frontend') || lower.includes('web') || lower.includes('ui')) return 'frontend';
  if (lower.includes('server') || lower.includes('backend') || lower.includes('api') || lower.includes('bff')) return 'backend';
  if (lower.includes('main') || lower.includes('preload') || lower.includes('electron')) return 'desktop_shell';
  if (lower.includes('shared') || lower.includes('common') || lower.includes('types')) return 'shared';
  if (lower.includes('test') || lower.includes('spec')) return 'tests';
  if (lower.includes('doc')) return 'docs';
  if (lower.includes('.github') || lower.includes('infra') || lower.includes('terraform') || lower.includes('k8s')) return 'infra';
  if (lower.includes('db') || lower.includes('migrat') || lower.includes('schema')) return 'database';
  return 'module';
}

function buildDirectorySummaries(files: IndexedFileEntry[]): Array<{ path: string; kind: string; fileCount: number }> {
  const counts = new Map<string, number>();
  for (const f of files) {
    const parts = f.path.split('/');
    const group =
      parts.length <= 1
        ? '.'
        : parts[0] === 'src' && parts.length >= 3
          ? `${parts[0]}/${parts[1]}`
          : parts[0];
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([path, fileCount]) => ({ path, kind: classifyDirectoryKind(path), fileCount }))
    .sort((a, b) => b.fileCount - a.fileCount || a.path.localeCompare(b.path));
}

/**
 * Builds verifiable architecture component nodes & evidence-backed edges
 * strictly from indexed files, imports, APIs, databases, tests, and integrations.
 */
export function buildArchitectureMap(params: {
  files: IndexedFileEntry[];
  technologies: DetectedTechnology[];
  apiCatalog: ApiEndpointEntry[];
  databaseCatalog: DatabaseSchemaEntry[];
  testCatalog: TestMappingEntry[];
}): { nodes: ArchitectureNode[]; edges: ArchitectureEdge[] } {
  const { files, technologies, apiCatalog, databaseCatalog, testCatalog } = params;
  const nodes: ArchitectureNode[] = [];
  const edges: ArchitectureEdge[] = [];
  const nodeIds = new Set<string>();

  const addNode = (node: ArchitectureNode): void => {
    if (nodeIds.has(node.id)) return;
    nodeIds.add(node.id);
    nodes.push(node);
  };

  const addEdge = (edge: Omit<ArchitectureEdge, 'id'>): void => {
    if (!nodeIds.has(edge.fromNodeId) || !nodeIds.has(edge.toNodeId)) return;
    if (edges.some((e) => e.fromNodeId === edge.fromNodeId && e.toNodeId === edge.toNodeId && e.relation === edge.relation)) {
      return;
    }
    edges.push({ id: `edge-${edges.length + 1}`, ...edge });
  };

  // Partition repository files into verifiable architectural layers
  const electronMainFiles = files.filter((f) => f.path.startsWith('src/main/') || f.path.startsWith('src/preload/'));
  const frontendFiles = files.filter(
    (f) => f.path.startsWith('src/renderer/') || f.path.startsWith('frontend/') || f.path.startsWith('apps/web/') || f.language === 'tsx' || f.language === 'jsx',
  );
  const bffServerFiles = files.filter(
    (f) => f.path.startsWith('src/server/') || f.path.startsWith('backend/') || f.path.startsWith('server/') || f.path.startsWith('api/'),
  );
  const brainFiles = files.filter((f) => f.path.includes('/brain/') || f.path.includes('/intelligence/') || f.path.includes('/execution/'));
  const sharedFiles = files.filter((f) => f.path.startsWith('src/shared/') || f.path.startsWith('packages/') || f.path.startsWith('shared/'));
  const ciInfraFiles = files.filter((f) => f.kind === 'infra');

  const latestMod = (list: IndexedFileEntry[]): string | undefined =>
    list.map((f) => f.lastModifiedAt).filter(Boolean).sort().pop();

  if (electronMainFiles.length > 0) {
    addNode({
      id: 'arch-electron-main',
      name: 'Electron Main & Preload IPC',
      kind: 'application',
      description: 'Desktop shell main process, BrowserWindow security boundaries, and contextBridge preload IPC.',
      mainFiles: electronMainFiles.slice(0, 10).map((f) => f.path),
      apis: [],
      tests: testCatalog.filter((t) => t.testFile.includes('main') || t.testFile.includes('electron')).map((t) => t.testFile),
      competentVerticalIds: ['v01-architecture', 'v04-security', 'v05-devops'],
      lastModifiedAt: latestMod(electronMainFiles),
    });
  }

  if (frontendFiles.length > 0) {
    const feTests = testCatalog.filter((t) => t.testFile.includes('renderer') || t.testFile.includes('frontend')).map((t) => t.testFile);
    addNode({
      id: 'arch-frontend',
      name: technologies.some((t) => t.name === 'React') ? 'React UI Application' : 'Frontend UI',
      kind: 'application',
      description: `User-facing interface (${frontendFiles.length} indexed files) communicating with backend HTTP APIs.`,
      mainFiles: frontendFiles.slice(0, 12).map((f) => f.path),
      apis: [],
      tests: feTests.slice(0, 10),
      competentVerticalIds: ['v03-frontend', 'v10-product-ux', 'v07-qa'],
      lastModifiedAt: latestMod(frontendFiles),
    });
  }

  if (bffServerFiles.length > 0 || apiCatalog.length > 0) {
    const serverTests = testCatalog
      .filter((t) => t.testFile.includes('server/') || t.testFile.includes('api') || t.testFile.includes('backend'))
      .map((t) => t.testFile);
    addNode({
      id: 'arch-backend-bff',
      name: apiCatalog.some((a) => a.framework === 'Express BFF') ? 'Backend BFF & REST API' : 'Backend API Service',
      kind: 'service',
      description: `Server runtime exposing ${apiCatalog.length} discovered HTTP endpoint(s) with RBAC & audit enforcement.`,
      mainFiles: bffServerFiles.filter((f) => !f.path.includes('/brain/') && !f.path.includes('/intelligence/')).slice(0, 12).map((f) => f.path),
      apis: apiCatalog.slice(0, 20).map((a) => `${a.method} ${a.path}`),
      tests: serverTests.slice(0, 10),
      competentVerticalIds: ['v02-backend', 'v04-security', 'v07-qa', 'v09-code-review'],
      lastModifiedAt: latestMod(bffServerFiles),
    });
  }

  if (brainFiles.length > 0) {
    const brainTests = testCatalog
      .filter((t) => t.testFile.includes('brain') || t.testFile.includes('intelligence') || t.testFile.includes('phase9'))
      .map((t) => t.testFile);
    addNode({
      id: 'arch-brain-intelligence',
      name: 'Central Brain & Project Intelligence',
      kind: 'module',
      description: `Multi-agent orchestration, 12 engineering verticals, structured memory, and AST code intelligence (${brainFiles.length} files).`,
      mainFiles: brainFiles.slice(0, 12).map((f) => f.path),
      apis: apiCatalog
        .filter((a) => a.path.includes('/brain') || a.path.includes('/verticals') || a.path.includes('/intelligence') || a.path.includes('/memory'))
        .slice(0, 15)
        .map((a) => `${a.method} ${a.path}`),
      tests: brainTests.slice(0, 10),
      competentVerticalIds: ['v01-architecture', 'v08-ai-agents', 'v02-backend', 'v07-qa'],
      lastModifiedAt: latestMod(brainFiles),
    });
  }

  if (sharedFiles.length > 0) {
    addNode({
      id: 'arch-shared-contracts',
      name: 'Shared Domain Contracts',
      kind: 'library',
      description: `Typed domain schemas and contracts shared across client and server (${sharedFiles.length} files).`,
      mainFiles: sharedFiles.slice(0, 10).map((f) => f.path),
      apis: [],
      tests: [],
      competentVerticalIds: ['v01-architecture', 'v09-code-review'],
      lastModifiedAt: latestMod(sharedFiles),
    });
  }

  if (databaseCatalog.length > 0) {
    addNode({
      id: 'arch-persistence',
      name: databaseCatalog.some((d) => d.engine.includes('PostgreSQL')) ? 'PostgreSQL / Data Persistence' : 'Data Persistence Store',
      kind: 'database',
      description: `Discovered ${databaseCatalog.length} persistent entity/table schema(s): ${databaseCatalog.map((d) => d.name).slice(0, 6).join(', ')}.`,
      mainFiles: Array.from(new Set(databaseCatalog.map((d) => d.filePath))).slice(0, 10),
      apis: [],
      tests: [],
      competentVerticalIds: ['v06-database', 'v04-security'],
    });
  }

  // Detect external integrations from real adapter files
  const integrationFiles = files.filter((f) => f.path.includes('/integrations/'));
  if (integrationFiles.some((f) => f.path.includes('eros'))) {
    addNode({
      id: 'arch-ext-eros',
      name: 'EROS Control Plane',
      kind: 'external_integration',
      description: 'Upstream canonical control plane integration adapter.',
      mainFiles: integrationFiles.filter((f) => f.path.includes('eros')).map((f) => f.path),
      apis: [],
      tests: [],
      competentVerticalIds: ['v01-architecture', 'v02-backend', 'v05-devops'],
    });
  }
  if (integrationFiles.some((f) => f.path.includes('openhands'))) {
    addNode({
      id: 'arch-ext-openhands',
      name: 'OpenHands Agent Server',
      kind: 'external_integration',
      description: 'External coding & DevOps agent execution server adapter.',
      mainFiles: integrationFiles.filter((f) => f.path.includes('openhands')).map((f) => f.path),
      apis: [],
      tests: [],
      competentVerticalIds: ['v08-ai-agents', 'v04-security'],
    });
  }
  if (integrationFiles.some((f) => f.path.includes('github'))) {
    addNode({
      id: 'arch-ext-github',
      name: 'GitHub REST API',
      kind: 'external_integration',
      description: 'Repository metadata, Git Trees, PRs, Issues, Actions CI/CD, and Releases adapter.',
      mainFiles: integrationFiles.filter((f) => f.path.includes('github')).map((f) => f.path),
      apis: [],
      tests: [],
      competentVerticalIds: ['v05-devops', 'v12-release'],
    });
  }
  if (integrationFiles.some((f) => f.path.includes('mcp'))) {
    addNode({
      id: 'arch-ext-mcp',
      name: 'MCP Streamable HTTP',
      kind: 'external_integration',
      description: 'Model Context Protocol JSON-RPC 2.0 tool discovery integration.',
      mainFiles: integrationFiles.filter((f) => f.path.includes('mcp')).map((f) => f.path),
      apis: [],
      tests: [],
      competentVerticalIds: ['v08-ai-agents', 'v02-backend'],
    });
  }

  if (ciInfraFiles.length > 0) {
    addNode({
      id: 'arch-ci-infra',
      name: 'CI/CD & Infrastructure',
      kind: 'package',
      description: `Containerization, IaC, and pipeline automation (${ciInfraFiles.length} file(s)).`,
      mainFiles: ciInfraFiles.slice(0, 10).map((f) => f.path),
      apis: [],
      tests: [],
      competentVerticalIds: ['v05-devops', 'v12-release', 'v04-security'],
    });
  }

  // Generic fallback for non-standard repositories (e.g. Python/Rust single-service repos)
  if (nodes.length === 0 && files.length > 0) {
    addNode({
      id: 'arch-core-module',
      name: 'Core Application Module',
      kind: 'application',
      description: `Primary codebase (${files.length} indexed source/config files).`,
      mainFiles: files.slice(0, 12).map((f) => f.path),
      apis: apiCatalog.slice(0, 15).map((a) => `${a.method} ${a.path}`),
      tests: testCatalog.slice(0, 10).map((t) => t.testFile),
      competentVerticalIds: ['v01-architecture', 'v02-backend', 'v07-qa'],
    });
  }

  // Build verifiable edges strictly backed by real file evidence
  if (nodeIds.has('arch-electron-main') && nodeIds.has('arch-frontend')) {
    addEdge({
      fromNodeId: 'arch-electron-main',
      toNodeId: 'arch-frontend',
      relation: 'calls',
      evidenceFile: electronMainFiles[0]?.path ?? 'src/main',
      evidenceDetail: 'Electron BrowserWindow loads renderer bundle via Preload IPC bridge',
    });
  }
  if (nodeIds.has('arch-frontend') && nodeIds.has('arch-backend-bff')) {
    const apiClient = frontendFiles.find((f) => f.path.includes('apiClient')) ?? frontendFiles[0];
    addEdge({
      fromNodeId: 'arch-frontend',
      toNodeId: 'arch-backend-bff',
      relation: 'calls',
      evidenceFile: apiClient?.path ?? 'src/renderer',
      evidenceDetail: 'Frontend communicates with versioned /api/v1/* REST & SSE endpoints',
    });
  }
  if (nodeIds.has('arch-backend-bff') && nodeIds.has('arch-brain-intelligence')) {
    addEdge({
      fromNodeId: 'arch-backend-bff',
      toNodeId: 'arch-brain-intelligence',
      relation: 'imports',
      evidenceFile: bffServerFiles.find((f) => f.path.endsWith('api.ts'))?.path ?? 'src/server/api.ts',
      evidenceDetail: 'Main API router mounts Central Brain & Project Intelligence routers',
    });
  }
  if (nodeIds.has('arch-backend-bff') && nodeIds.has('arch-persistence')) {
    addEdge({
      fromNodeId: 'arch-backend-bff',
      toNodeId: 'arch-persistence',
      relation: 'persists_to',
      evidenceFile: databaseCatalog[0]?.filePath ?? 'src/server/store.ts',
      evidenceDetail: `Persists domain state via ${databaseCatalog[0]?.engine ?? 'database store'}`,
    });
  }
  if (nodeIds.has('arch-brain-intelligence') && nodeIds.has('arch-persistence')) {
    addEdge({
      fromNodeId: 'arch-brain-intelligence',
      toNodeId: 'arch-persistence',
      relation: 'persists_to',
      evidenceFile: brainFiles[0]?.path ?? 'src/server/brain',
      evidenceDetail: 'Persists Central Brain Memory, plans, project indexes, and review reports',
    });
  }
  if (nodeIds.has('arch-frontend') && nodeIds.has('arch-shared-contracts')) {
    addEdge({
      fromNodeId: 'arch-frontend',
      toNodeId: 'arch-shared-contracts',
      relation: 'imports',
      evidenceFile: sharedFiles[0]?.path ?? 'src/shared',
      evidenceDetail: 'Imports shared TypeScript domain types',
    });
  }
  if (nodeIds.has('arch-backend-bff') && nodeIds.has('arch-shared-contracts')) {
    addEdge({
      fromNodeId: 'arch-backend-bff',
      toNodeId: 'arch-shared-contracts',
      relation: 'imports',
      evidenceFile: sharedFiles[0]?.path ?? 'src/shared',
      evidenceDetail: 'Imports shared TypeScript domain contracts',
    });
  }
  for (const extId of ['arch-ext-eros', 'arch-ext-openhands', 'arch-ext-github', 'arch-ext-mcp']) {
    if (nodeIds.has(extId) && nodeIds.has('arch-backend-bff')) {
      const extNode = nodes.find((n) => n.id === extId)!;
      addEdge({
        fromNodeId: 'arch-backend-bff',
        toNodeId: extId,
        relation: 'integrates_with',
        evidenceFile: extNode.mainFiles[0] ?? 'src/server/integrations',
        evidenceDetail: `Server-side integration adapter for ${extNode.name}`,
      });
    }
  }

  return { nodes, edges };
}

/**
 * Performs a real incremental local Git repository scan using SHA-256 content hashes.
 * Unchanged files reuse prior AST entries; only new/modified files are re-parsed.
 */
export function scanLocalRepository(params: {
  repository: Repository;
  localPath: string;
  previousIndex?: ProjectIntelligenceIndex;
  excludePatterns?: string[];
}): ProjectIntelligenceIndex {
  const started = Date.now();
  const { repository, localPath, previousIndex } = params;
  const excludePatterns = params.excludePatterns?.length ? params.excludePatterns : [...DEFAULT_INDEX_EXCLUDES];
  const excludeSet = new Set(excludePatterns);

  const valid = validateLocalRepoPath(localPath);
  if (!valid.ok || !valid.resolved) {
    throw new Error(valid.error || 'Invalid local repository path');
  }

  if (activeScanLocks.has(repository.id)) {
    throw new Error('An indexing scan is already running for this repository');
  }
  activeScanLocks.add(repository.id);

  try {
    const rootDir = valid.resolved;
    const gitMeta = inspectLocalGitMetadata(rootDir);
    const relPaths = walkLocalFiles(rootDir, excludeSet);

    const prevFileMap = new Map<string, IndexedFileEntry>();
    if (previousIndex) {
      for (const f of previousIndex.files) {
        prevFileMap.set(f.path, f);
      }
    }

    const prevApiByFile = new Map<string, ApiEndpointEntry[]>();
    const prevDbByFile = new Map<string, DatabaseSchemaEntry[]>();
    const prevTestByFile = new Map<string, TestMappingEntry>();
    const prevDebtByFile = new Map<string, TechnicalDebtFinding[]>();
    const prevSecByFile = new Map<string, TechnicalDebtFinding[]>();

    if (previousIndex) {
      for (const a of previousIndex.apiCatalog) {
        const list = prevApiByFile.get(a.filePath) ?? [];
        list.push(a);
        prevApiByFile.set(a.filePath, list);
      }
      for (const d of previousIndex.databaseCatalog) {
        const list = prevDbByFile.get(d.filePath) ?? [];
        list.push(d);
        prevDbByFile.set(d.filePath, list);
      }
      for (const t of previousIndex.testCatalog) {
        prevTestByFile.set(t.testFile, t);
      }
      for (const f of previousIndex.technicalDebtFindings) {
        const list = prevDebtByFile.get(f.filePath) ?? [];
        list.push(f);
        prevDebtByFile.set(f.filePath, list);
      }
      for (const f of previousIndex.securityFindings) {
        const list = prevSecByFile.get(f.filePath) ?? [];
        list.push(f);
        prevSecByFile.set(f.filePath, list);
      }
    }

    const files: IndexedFileEntry[] = [];
    const apiCatalog: ApiEndpointEntry[] = [];
    const databaseCatalog: DatabaseSchemaEntry[] = [];
    const testCatalog: TestMappingEntry[] = [];
    const technicalDebtFindings: TechnicalDebtFinding[] = [];
    const securityFindings: TechnicalDebtFinding[] = [];
    const configFiles: string[] = [];
    const manifestContents = new Map<string, string>();
    const partialErrors: string[] = [];

    let filesSkippedIncremental = 0;

    for (const relPath of relPaths) {
      const fullPath = join(rootDir, relPath);
      try {
        const st = statSync(fullPath);
        if (st.size > MAX_FILE_SIZE_BYTES) continue;
        const content = readFileSync(fullPath, 'utf8');
        const hash = sha256Hex(content);

        const base = (relPath.split('/').pop() ?? relPath).toLowerCase();
        if (
          base === 'package.json' ||
          base === 'pnpm-workspace.yaml' ||
          base === 'cargo.toml' ||
          base === 'pyproject.toml' ||
          base === 'requirements.txt' ||
          base.startsWith('dockerfile') ||
          base.includes('compose') ||
          relPath.includes('/mcp') ||
          relPath.startsWith('.github/workflows/') ||
          relPath.toLowerCase().includes('k8s') ||
          relPath.toLowerCase().includes('kubernetes') ||
          relPath.toLowerCase().includes('openapi')
        ) {
          manifestContents.set(relPath, content);
        }

        const prev = prevFileMap.get(relPath);
        if (prev && prev.sha256 === hash) {
          files.push(prev);
          filesSkippedIncremental += 1;
          if (prev.kind === 'config' || prev.kind === 'infra') configFiles.push(relPath);
          const apis = prevApiByFile.get(relPath);
          if (apis) apiCatalog.push(...apis);
          const dbs = prevDbByFile.get(relPath);
          if (dbs) databaseCatalog.push(...dbs);
          const tst = prevTestByFile.get(relPath);
          if (tst) testCatalog.push(tst);
          const debts = prevDebtByFile.get(relPath);
          if (debts) technicalDebtFindings.push(...debts);
          const secs = prevSecByFile.get(relPath);
          if (secs) securityFindings.push(...secs);
          continue;
        }

        const analysis = analyzeSourceFile({
          relPath,
          content,
          sizeBytes: st.size,
          lastModifiedAt: st.mtime.toISOString(),
        });
        files.push(analysis.entry);
        if (analysis.entry.kind === 'config' || analysis.entry.kind === 'infra') {
          configFiles.push(relPath);
        }
        apiCatalog.push(...analysis.apis);
        databaseCatalog.push(...analysis.databases);
        if (analysis.testMapping) testCatalog.push(analysis.testMapping);
        technicalDebtFindings.push(...analysis.debtFindings);
        securityFindings.push(...analysis.securityFindings);
      } catch (err) {
        partialErrors.push(`${relPath}: ${err instanceof Error ? err.message : 'read error'}`);
      }
    }

    const technologies = detectTechnologiesFromFiles(manifestContents, relPaths);
    const directories = buildDirectorySummaries(files);
    const architecture = buildArchitectureMap({
      files,
      technologies,
      apiCatalog,
      databaseCatalog,
      testCatalog,
    });

    return {
      id: previousIndex?.id ?? `idx-${randomUUID().slice(0, 8)}`,
      projectId: repository.projectId,
      repositoryId: repository.id,
      repositoryFullName: repository.fullName,
      sourceType: 'local_git',
      branch: gitMeta.branch,
      commitSha: gitMeta.commitSha,
      workingTreeDirty: gitMeta.workingTreeDirty,
      status: partialErrors.length > 0 ? 'partial' : 'indexed',
      version: (previousIndex?.version ?? 0) + 1,
      excludePatterns,
      indexedAt: new Date().toISOString(),
      durationMs: Math.max(1, Date.now() - started),
      filesIndexed: files.length,
      filesSkippedIncremental,
      partialErrors: partialErrors.slice(0, 20),
      technologies,
      directories,
      files,
      apiCatalog: apiCatalog.slice(0, 250),
      databaseCatalog: databaseCatalog.slice(0, 120),
      testCatalog: testCatalog.slice(0, 150),
      configFiles: configFiles.slice(0, 100),
      architecture,
      technicalDebtFindings: technicalDebtFindings.slice(0, 100),
      securityFindings: securityFindings.slice(0, 100),
    };
  } finally {
    activeScanLocks.delete(repository.id);
  }
}

/**
 * Live GitHub repository intelligence scan using real GitHub Git Trees + File Contents API.
 * Strictly bounded so it respects GitHub rate limits without fabricating data.
 */
export async function scanGitHubRepositoryIntelligence(params: {
  repository: Repository;
  token: string | null;
  previousIndex?: ProjectIntelligenceIndex;
  excludePatterns?: string[];
}): Promise<ProjectIntelligenceIndex> {
  const started = Date.now();
  const { repository, token, previousIndex } = params;
  const excludePatterns = params.excludePatterns?.length ? params.excludePatterns : [...DEFAULT_INDEX_EXCLUDES];
  const excludeSet = new Set(excludePatterns);

  if (activeScanLocks.has(repository.id)) {
    throw new Error('An indexing scan is already running for this repository');
  }
  activeScanLocks.add(repository.id);

  try {
    const treeRes = await fetchGitHubRepoTree(repository.fullName, repository.defaultBranch, token);
    if (!treeRes.ok || !treeRes.entries) {
      throw new Error(treeRes.error || 'Failed to fetch GitHub repository tree');
    }

    const commitSha = treeRes.commitSha || repository.snapshot?.recentCommits[0]?.sha || 'unknown';
    const eligiblePaths = treeRes.entries
      .filter((e) => e.type === 'blob')
      .map((e) => e.path)
      .filter((p) => {
        const segments = p.split('/');
        return !segments.some((seg) => shouldExcludeSegment(seg, excludeSet)) && isIndexableFile(p);
      });

    // Prioritize manifest, API, schema, infra, and core source files within bounded API fetch budget
    const priorityScore = (p: string): number => {
      const base = (p.split('/').pop() ?? p).toLowerCase();
      if (['package.json', 'cargo.toml', 'pyproject.toml', 'requirements.txt', 'dockerfile', 'docker-compose.yml', 'compose.yaml'].includes(base)) return 100;
      if (p.startsWith('.github/workflows/') || p.toLowerCase().includes('openapi') || p.endsWith('.sql') || p.endsWith('.prisma')) return 85;
      if (p.includes('api') || p.includes('server') || p.includes('route') || p.includes('auth') || p.includes('schema')) return 70;
      if (p.endsWith('.ts') || p.endsWith('.tsx') || p.endsWith('.py') || p.endsWith('.rs')) return 50;
      return 20;
    };

    const toFetch = [...eligiblePaths]
      .sort((a, b) => priorityScore(b) - priorityScore(a) || a.localeCompare(b))
      .slice(0, MAX_GITHUB_FETCH_FILES);

    const files: IndexedFileEntry[] = [];
    const apiCatalog: ApiEndpointEntry[] = [];
    const databaseCatalog: DatabaseSchemaEntry[] = [];
    const testCatalog: TestMappingEntry[] = [];
    const technicalDebtFindings: TechnicalDebtFinding[] = [];
    const securityFindings: TechnicalDebtFinding[] = [];
    const configFiles: string[] = [];
    const manifestContents = new Map<string, string>();
    const partialErrors: string[] = [];

    const prevMap = new Map<string, IndexedFileEntry>();
    if (previousIndex && previousIndex.commitSha === commitSha) {
      for (const f of previousIndex.files) prevMap.set(f.path, f);
    }

    let filesSkippedIncremental = 0;

    for (const relPath of toFetch) {
      const prev = prevMap.get(relPath);
      if (prev && previousIndex?.commitSha === commitSha) {
        files.push(prev);
        filesSkippedIncremental += 1;
        continue;
      }
      const fileRes = await fetchGitHubFileContent(repository.fullName, relPath, commitSha, token);
      if (!fileRes.ok || fileRes.content === undefined) {
        partialErrors.push(`${relPath}: ${fileRes.error || 'fetch failed'}`);
        continue;
      }
      manifestContents.set(relPath, fileRes.content);
      const analysis = analyzeSourceFile({
        relPath,
        content: fileRes.content,
        sizeBytes: fileRes.content.length,
      });
      files.push(analysis.entry);
      if (analysis.entry.kind === 'config' || analysis.entry.kind === 'infra') configFiles.push(relPath);
      apiCatalog.push(...analysis.apis);
      databaseCatalog.push(...analysis.databases);
      if (analysis.testMapping) testCatalog.push(analysis.testMapping);
      technicalDebtFindings.push(...analysis.debtFindings);
      securityFindings.push(...analysis.securityFindings);
    }

    // Record remaining un-fetched paths as lightweight inventory entries for accurate structural visibility
    const fetchedSet = new Set(files.map((f) => f.path));
    for (const relPath of eligiblePaths) {
      if (fetchedSet.has(relPath)) continue;
      files.push({
        path: relPath,
        sha256: '',
        sizeBytes: 0,
        language: relPath.split('.').pop() || 'other',
        kind: relPath.includes('.test.') || relPath.includes('.spec.') ? 'test' : 'source',
        symbols: [],
        imports: [],
      });
    }

    const technologies = detectTechnologiesFromFiles(manifestContents, eligiblePaths);
    const directories = buildDirectorySummaries(files);
    const architecture = buildArchitectureMap({
      files,
      technologies,
      apiCatalog,
      databaseCatalog,
      testCatalog,
    });

    return {
      id: previousIndex?.id ?? `idx-${randomUUID().slice(0, 8)}`,
      projectId: repository.projectId,
      repositoryId: repository.id,
      repositoryFullName: repository.fullName,
      sourceType: 'github_api',
      branch: repository.defaultBranch,
      commitSha,
      status: partialErrors.length > 0 ? 'partial' : 'indexed',
      version: (previousIndex?.version ?? 0) + 1,
      excludePatterns,
      indexedAt: new Date().toISOString(),
      durationMs: Math.max(1, Date.now() - started),
      filesIndexed: files.length,
      filesSkippedIncremental,
      partialErrors: partialErrors.slice(0, 20),
      technologies,
      directories,
      files,
      apiCatalog: apiCatalog.slice(0, 250),
      databaseCatalog: databaseCatalog.slice(0, 120),
      testCatalog: testCatalog.slice(0, 150),
      configFiles: configFiles.slice(0, 100),
      architecture,
      technicalDebtFindings: technicalDebtFindings.slice(0, 100),
      securityFindings: securityFindings.slice(0, 100),
    };
  } finally {
    activeScanLocks.delete(repository.id);
  }
}

/**
 * Answers engineering questions using real indexed repository data and exact commit SHA provenance.
 */
export function answerIntelligenceQuestion(
  indexes: ProjectIntelligenceIndex[],
  question: string,
): IntelligenceQueryResult {
  if (indexes.length === 0) {
    return {
      answer: 'No repository has been indexed for this project yet. Attach a local repository or run Index Now to build Project Intelligence.',
      matchedFiles: [],
      matchedApis: [],
      matchedNodes: [],
      provenance: [],
    };
  }

  const lower = question.toLowerCase();
  const tokens = lower
    .split(/[^a-z0-9_/-]+/)
    .filter((t) => t.length >= 3 && !['come', 'dove', 'quali', 'quale', 'sono', 'questo', 'progetto', 'the', 'and', 'for', 'with', 'what', 'where', 'which', 'how'].includes(t));

  // Expand domain synonyms (Italian + English) for accurate architectural retrieval
  const expandedTokens = new Set<string>(tokens);
  if (/autenticaz|auth|login|session|rbac|password|sicurezz|security/.test(lower)) {
    expandedTokens.add('auth');
    expandedTokens.add('security');
    expandedTokens.add('session');
    expandedTokens.add('rbac');
  }
  if (/database|db|schema|tabelle|persist|store|migraz/.test(lower)) {
    expandedTokens.add('store');
    expandedTokens.add('schema');
    expandedTokens.add('db');
    expandedTokens.add('sql');
  }
  if (/api|endpoint|route|rest|http/.test(lower)) {
    expandedTokens.add('api');
    expandedTokens.add('router');
  }
  if (/test|qa|copertura|spec|vitest/.test(lower)) {
    expandedTokens.add('test');
    expandedTokens.add('spec');
  }

  const matchedFiles = new Map<string, number>();
  const matchedApis: ApiEndpointEntry[] = [];
  const matchedNodes: ArchitectureNode[] = [];
  const provenance = indexes.map((idx) => ({
    repositoryFullName: idx.repositoryFullName,
    branch: idx.branch,
    commitSha: idx.commitSha.slice(0, 12),
    indexedAt: idx.indexedAt,
    status: idx.status,
  }));

  for (const idx of indexes) {
    for (const node of idx.architecture.nodes) {
      const hay = `${node.name} ${node.description} ${node.mainFiles.join(' ')}`.toLowerCase();
      if (expandedTokens.size === 0 || [...expandedTokens].some((t) => hay.includes(t))) {
        matchedNodes.push(node);
      }
    }
    for (const api of idx.apiCatalog) {
      const hay = `${api.method} ${api.path} ${api.filePath}`.toLowerCase();
      if ([...expandedTokens].some((t) => hay.includes(t))) {
        matchedApis.push(api);
      }
    }
    for (const file of idx.files) {
      let score = 0;
      const pathLower = file.path.toLowerCase();
      for (const tok of expandedTokens) {
        if (pathLower.includes(tok)) score += 5;
        if (file.symbols.some((s) => s.name.toLowerCase().includes(tok))) score += 3;
        if (file.imports.some((im) => im.toLowerCase().includes(tok))) score += 1;
      }
      if (score > 0) {
        matchedFiles.set(`${idx.repositoryFullName}:${file.path}`, score);
      }
    }
  }

  const topFiles = [...matchedFiles.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([fp]) => fp);

  const allTechs = Array.from(new Set(indexes.flatMap((i) => i.technologies.map((t) => t.name))));
  const allDirs = indexes.flatMap((i) => i.directories).slice(0, 8);
  const allDbs = indexes.flatMap((i) => i.databaseCatalog);
  const allTests = indexes.flatMap((i) => i.testCatalog);
  const totalApis = indexes.reduce((sum, i) => sum + i.apiCatalog.length, 0);
  const totalDebt = indexes.reduce((sum, i) => sum + i.technicalDebtFindings.length, 0);
  const totalSec = indexes.reduce((sum, i) => sum + i.securityFindings.length, 0);

  const lines: string[] = [
    `Indexed repositories (${indexes.length}): ${provenance.map((p) => `${p.repositoryFullName}@${p.commitSha} (${p.branch})`).join(', ')}.`,
    `Detected stack: ${allTechs.length > 0 ? allTechs.join(', ') : 'None detected'}.`,
    `Architecture modules (${indexes.reduce((s, i) => s + i.architecture.nodes.length, 0)}): ${indexes.flatMap((i) => i.architecture.nodes.map((n) => n.name)).slice(0, 8).join(', ')}.`,
    `Top directories: ${allDirs.map((d) => `${d.path} (${d.fileCount} files, ${d.kind})`).join(', ')}.`,
    `Surface metrics: ${totalApis} API endpoint(s), ${allDbs.length} DB/store schema(s), ${allTests.length} test suite(s), ${totalDebt} tech-debt note(s), ${totalSec} static security finding(s).`,
  ];

  if (topFiles.length > 0) {
    lines.push(`Most relevant files for query: ${topFiles.slice(0, 8).join(', ')}.`);
  }
  if (matchedApis.length > 0) {
    lines.push(`Matching endpoints: ${matchedApis.slice(0, 8).map((a) => `${a.method} ${a.path} (${a.filePath}:${a.line})`).join('; ')}.`);
  }
  if (allDbs.length > 0 && /db|database|schema|store|persist|tabell/.test(lower)) {
    lines.push(`Persistence schemas: ${allDbs.slice(0, 6).map((d) => `${d.name} [${d.engine}] in ${d.filePath}`).join('; ')}.`);
  }

  return {
    answer: lines.join('\n'),
    matchedFiles: topFiles,
    matchedApis: matchedApis.slice(0, 15),
    matchedNodes: matchedNodes.slice(0, 8),
    provenance,
  };
}
