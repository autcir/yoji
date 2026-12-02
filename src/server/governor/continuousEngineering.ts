import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type {
  ContinuousEngineeringReport,
  ContinuousFinding,
  CycloneDxSbomSummary,
  ProjectIntelligenceIndex,
  SbomComponent,
} from '../../shared/commandCenter';

function nowIso(): string {
  return new Date().toISOString();
}

function isBinaryAvailable(binary: 'osv-scanner' | 'trivy'): boolean {
  try {
    execFileSync(binary, ['--version'], { stdio: 'ignore', timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

function parseNpmDependencies(rootDir: string): SbomComponent[] {
  const pkgPath = join(rootDir, 'package.json');
  if (!existsSync(pkgPath)) return [];
  try {
    const raw = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const out: SbomComponent[] = [];
    for (const [name, version] of Object.entries(raw.dependencies ?? {})) {
      const cleanVer = String(version).replace(/^[\^~>=<*\s]+/, '') || '0.0.0';
      out.push({
        name,
        version: String(version),
        ecosystem: 'npm',
        purl: `pkg:npm/${encodeURIComponent(name)}@${encodeURIComponent(cleanVer)}`,
        scope: 'required',
        sourceFile: 'package.json',
      });
    }
    for (const [name, version] of Object.entries(raw.devDependencies ?? {})) {
      const cleanVer = String(version).replace(/^[\^~>=<*\s]+/, '') || '0.0.0';
      out.push({
        name,
        version: String(version),
        ecosystem: 'npm',
        purl: `pkg:npm/${encodeURIComponent(name)}@${encodeURIComponent(cleanVer)}`,
        scope: 'optional',
        sourceFile: 'package.json',
      });
    }
    return out;
  } catch {
    return [];
  }
}

function parsePythonRequirements(rootDir: string): SbomComponent[] {
  const reqPath = join(rootDir, 'requirements.txt');
  if (!existsSync(reqPath)) return [];
  try {
    const lines = readFileSync(reqPath, 'utf8').split(/\r?\n/);
    const out: SbomComponent[] = [];
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const m = line.match(/^([A-Za-z0-9_.-]+)\s*(?:==|>=|<=|~=|!=)?\s*([A-Za-z0-9_.*+-]*)/);
      if (!m) continue;
      const name = m[1];
      const ver = m[2] || 'unspecified';
      out.push({
        name,
        version: ver,
        ecosystem: 'pypi',
        purl: `pkg:pypi/${encodeURIComponent(name.toLowerCase())}@${encodeURIComponent(ver)}`,
        scope: 'required',
        sourceFile: 'requirements.txt',
      });
    }
    return out;
  } catch {
    return [];
  }
}

function parseCargoLock(rootDir: string): SbomComponent[] {
  const lockPath = join(rootDir, 'Cargo.lock');
  if (!existsSync(lockPath)) return [];
  try {
    const content = readFileSync(lockPath, 'utf8');
    const out: SbomComponent[] = [];
    const blocks = content.split('[[package]]').slice(1);
    for (const block of blocks.slice(0, 200)) {
      const nameMatch = block.match(/name\s*=\s*"([^"]+)"/);
      const verMatch = block.match(/version\s*=\s*"([^"]+)"/);
      if (!nameMatch || !verMatch) continue;
      out.push({
        name: nameMatch[1],
        version: verMatch[1],
        ecosystem: 'cargo',
        purl: `pkg:cargo/${encodeURIComponent(nameMatch[1])}@${encodeURIComponent(verMatch[1])}`,
        scope: 'required',
        sourceFile: 'Cargo.lock',
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Generates a real CycloneDX 1.5 Software Bill of Materials (SBOM) from actual repository
 * manifests and lockfiles on disk (never invented/mocked components).
 */
export function generateCycloneDxSbom(rootDir: string, repositoryFullName: string): CycloneDxSbomSummary {
  const absRoot = resolve(rootDir);
  const components: SbomComponent[] = [
    ...parseNpmDependencies(absRoot),
    ...parsePythonRequirements(absRoot),
    ...parseCargoLock(absRoot),
  ];
  const ecosystems: Record<string, number> = {};
  for (const comp of components) {
    ecosystems[comp.ecosystem] = (ecosystems[comp.ecosystem] ?? 0) + 1;
  }
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: `urn:uuid:${randomUUID()}`,
    generatedAt: nowIso(),
    repositoryFullName,
    componentCount: components.length,
    ecosystems,
    components: components.slice(0, 250),
  };
}

/**
 * Executes a real Continuous Engineering audit combining CycloneDX 1.5 SBOM inspection,
 * local scanner tool presence (OSV-Scanner, Trivy, Renovate), and indexed Project Intelligence
 * findings (security risks, debt hotspots, stale indexes, and unpinned dependencies).
 */
export function runContinuousEngineeringScan(input: {
  rootDir: string;
  repositoryFullName: string;
  projectId?: string;
  projectIndexes: ProjectIntelligenceIndex[];
}): ContinuousEngineeringReport {
  const started = Date.now();
  const absRoot = resolve(input.rootDir);
  const sbom = generateCycloneDxSbom(absRoot, input.repositoryFullName);
  const osvScanner = isBinaryAvailable('osv-scanner');
  const trivy = isBinaryAvailable('trivy');
  const renovateConfig =
    existsSync(join(absRoot, 'renovate.json')) ||
    existsSync(join(absRoot, '.github', 'renovate.json')) ||
    existsSync(join(absRoot, '.github', 'dependabot.yml'));

  const findings: ContinuousFinding[] = [];

  // 1. Supply chain / dependency pinning & automation checks
  const unpinned = sbom.components.filter(
    (c) => c.version === '*' || c.version === 'latest' || c.version === 'unspecified',
  );
  if (unpinned.length > 0) {
    findings.push({
      id: `ce-${randomUUID().slice(0, 8)}`,
      severity: 'high',
      category: 'dependency',
      title: `${unpinned.length} unpinned dependency version(s) detected in SBOM`,
      detail: `Components without pinned semver bounds: ${unpinned.slice(0, 5).map((u) => u.name).join(', ')}.`,
      evidenceFile: unpinned[0].sourceFile,
      recommendedVerticalId: 'v04-security',
    });
  }

  if (!osvScanner || !trivy) {
    const missing = [!osvScanner ? 'osv-scanner' : null, !trivy ? 'trivy' : null].filter(Boolean).join(', ');
    findings.push({
      id: `ce-${randomUUID().slice(0, 8)}`,
      severity: 'medium',
      category: 'security',
      title: `External vulnerability scanner CLI unavailable locally (${missing})`,
      detail: 'CycloneDX 1.5 SBOM was generated locally from manifests, but OSV-Scanner/Trivy binary execution requires installing the scanner CLI in the runner or CI pipeline.',
      evidenceFile: 'package.json',
      recommendedVerticalId: 'v05-devops',
    });
  }

  if (!renovateConfig) {
    findings.push({
      id: `ce-${randomUUID().slice(0, 8)}`,
      severity: 'low',
      category: 'dependency',
      title: 'No Renovate or Dependabot configuration detected',
      detail: 'Add renovate.json or .github/dependabot.yml for policy-governed dependency update PRs.',
      recommendedVerticalId: 'v05-devops',
    });
  }

  // 2. Pull live findings from indexed repositories for this project/workspace
  const scopedIndexes = input.projectId
    ? input.projectIndexes.filter((idx) => idx.projectId === input.projectId)
    : input.projectIndexes;

  for (const idx of scopedIndexes) {
    if (idx.status === 'stale') {
      findings.push({
        id: `ce-${randomUUID().slice(0, 8)}`,
        severity: 'medium',
        category: 'drift',
        title: `Project Intelligence index is stale for ${idx.repositoryFullName}`,
        detail: `Last indexed commit ${idx.commitSha.slice(0, 10)} was invalidated by repository activity. Re-run incremental AST indexing.`,
        recommendedVerticalId: 'v01-architecture',
      });
    }
    if (idx.securityFindings.length > 0) {
      findings.push({
        id: `ce-${randomUUID().slice(0, 8)}`,
        severity: 'high',
        category: 'security',
        title: `${idx.securityFindings.length} static security finding(s) in ${idx.repositoryFullName}`,
        detail: idx.securityFindings.slice(0, 3).map((f) => `${f.filePath}: ${f.summary}`).join(' | '),
        evidenceFile: idx.securityFindings[0].filePath,
        recommendedVerticalId: 'v04-security',
      });
    }
    if (idx.technicalDebtFindings.length >= 10) {
      findings.push({
        id: `ce-${randomUUID().slice(0, 8)}`,
        severity: 'low',
        category: 'tech_debt',
        title: `${idx.technicalDebtFindings.length} technical debt hotspot(s) tracked in ${idx.repositoryFullName}`,
        detail: `Top debt note: ${idx.technicalDebtFindings[0].filePath} — ${idx.technicalDebtFindings[0].summary}`,
        evidenceFile: idx.technicalDebtFindings[0].filePath,
        recommendedVerticalId: 'v09-code-review',
      });
    }
    if (idx.filesIndexed > 20 && idx.testCatalog.length === 0) {
      findings.push({
        id: `ce-${randomUUID().slice(0, 8)}`,
        severity: 'high',
        category: 'test_gap',
        title: `Zero automated test suites detected in ${idx.repositoryFullName}`,
        detail: `${idx.filesIndexed} files indexed without mapped test suites.`,
        recommendedVerticalId: 'v07-qa',
      });
    }
  }

  return {
    id: `cer-${randomUUID().slice(0, 8)}`,
    projectId: input.projectId,
    generatedAt: nowIso(),
    durationMs: Math.max(1, Date.now() - started),
    sbom,
    toolAvailability: {
      osvScanner,
      trivy,
      renovateConfig,
      cyclonedxFormat: true,
    },
    findings,
    proposedDecisionCount: findings.filter((f) => f.severity === 'high' || f.severity === 'critical').length,
  };
}
