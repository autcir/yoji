import { createHash } from 'node:crypto';
import { parse as parseBabelAst } from '@babel/parser';
import type {
  ApiEndpointEntry,
  DatabaseSchemaEntry,
  DetectedTechnology,
  IndexedFileEntry,
  IndexedSymbol,
  TechnicalDebtFinding,
  TestMappingEntry,
} from '../../shared/commandCenter';
import { redactSecrets } from '../security';

export interface FileAnalysisOutput {
  entry: IndexedFileEntry;
  apis: ApiEndpointEntry[];
  databases: DatabaseSchemaEntry[];
  testMapping?: TestMappingEntry;
  debtFindings: TechnicalDebtFinding[];
  securityFindings: TechnicalDebtFinding[];
}

export function sha256Hex(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

export function detectLanguageFromPath(relPath: string): string {
  const lower = relPath.toLowerCase();
  const base = lower.split('/').pop() ?? lower;
  if (base === 'dockerfile' || base.startsWith('dockerfile.')) return 'dockerfile';
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.ts') || lower.endsWith('.mts') || lower.endsWith('.cts')) return 'typescript';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'javascript';
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.rs')) return 'rust';
  if (lower.endsWith('.sql')) return 'sql';
  if (lower.endsWith('.prisma')) return 'prisma';
  if (lower.endsWith('.tf') || lower.endsWith('.tfvars')) return 'terraform';
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return 'yaml';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.toml')) return 'toml';
  if (lower.endsWith('.md') || lower.endsWith('.mdx')) return 'markdown';
  if (lower.endsWith('.css') || lower.endsWith('.scss')) return 'css';
  if (lower.endsWith('.html')) return 'html';
  if (lower.endsWith('.sh')) return 'shell';
  return 'other';
}

export function classifyFileKind(relPath: string): IndexedFileEntry['kind'] {
  const lower = relPath.toLowerCase();
  const base = lower.split('/').pop() ?? lower;
  if (
    lower.includes('.test.') ||
    lower.includes('.spec.') ||
    lower.includes('/__tests__/') ||
    lower.startsWith('tests/') ||
    lower.startsWith('test/') ||
    /^test_.*\.py$/.test(base)
  ) {
    return 'test';
  }
  if (
    lower.endsWith('.sql') ||
    lower.endsWith('.prisma') ||
    lower.includes('schema.ts') ||
    lower.includes('migrations/')
  ) {
    return 'schema';
  }
  if (
    base === 'dockerfile' ||
    base.startsWith('dockerfile.') ||
    base.includes('docker-compose') ||
    base === 'compose.yml' ||
    base === 'compose.yaml' ||
    lower.endsWith('.tf') ||
    lower.startsWith('.github/workflows/') ||
    lower.includes('/k8s/') ||
    lower.includes('/kubernetes/') ||
    lower.includes('/helm/')
  ) {
    return 'infra';
  }
  if (lower.endsWith('.md') || lower.endsWith('.mdx') || lower.startsWith('docs/')) {
    return 'doc';
  }
  if (
    lower.endsWith('.json') ||
    lower.endsWith('.toml') ||
    lower.endsWith('.yml') ||
    lower.endsWith('.yaml') ||
    base.startsWith('.env') ||
    base.includes('.config.')
  ) {
    return 'config';
  }
  return 'source';
}

type AstNode = Record<string, unknown> & {
  type?: string;
  loc?: { start?: { line?: number } };
  start?: number | null;
  end?: number | null;
};

function nodeLine(node: AstNode): number {
  return node.loc?.start?.line ?? 1;
}

function nodeSlice(content: string, node: AstNode): string {
  if (typeof node.start === 'number' && typeof node.end === 'number') {
    return content.slice(node.start, node.end);
  }
  return '';
}

function getPropertyKeyName(key: AstNode | undefined): string | null {
  if (!key) return null;
  if (key.type === 'Identifier' && typeof key.name === 'string') return key.name;
  if (key.type === 'StringLiteral' && typeof key.value === 'string') return key.value;
  return null;
}

/**
 * Genuine @babel/parser TypeScript/TSX/JS/JSX AST analyzer.
 * Extracts symbols, imports, Express/BFF HTTP routes, Drizzle/store schemas, and test counts.
 */
function analyzeTypeScriptFile(
  relPath: string,
  content: string,
  kind: IndexedFileEntry['kind'],
): {
  symbols: IndexedSymbol[];
  imports: string[];
  apis: ApiEndpointEntry[];
  databases: DatabaseSchemaEntry[];
  testCount: number;
} {
  const isJsOnly = relPath.endsWith('.js') || relPath.endsWith('.mjs') || relPath.endsWith('.cjs');
  const isJsx = relPath.endsWith('.tsx') || relPath.endsWith('.jsx') || isJsOnly;
  const plugins: Array<'typescript' | 'jsx' | 'decorators-legacy' | 'importAttributes'> = ['decorators-legacy', 'importAttributes'];
  if (!isJsOnly) plugins.push('typescript');
  if (isJsx) plugins.push('jsx');

  const ast = parseBabelAst(content, {
    sourceType: 'unambiguous',
    errorRecovery: true,
    allowReturnOutsideFunction: true,
    plugins,
  }) as unknown as AstNode;

  const symbols: IndexedSymbol[] = [];
  const imports = new Set<string>();
  const apis: ApiEndpointEntry[] = [];
  const databases: DatabaseSchemaEntry[] = [];
  let testCount = 0;

  const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head']);

  const recordDeclaration = (decl: AstNode, exported: boolean): void => {
    if (!decl || typeof decl.type !== 'string') return;
    if (decl.type === 'FunctionDeclaration') {
      const id = decl.id as AstNode | undefined;
      if (id && typeof id.name === 'string') {
        const isComponent = (relPath.endsWith('.tsx') || relPath.endsWith('.jsx')) && /^[A-Z]/.test(id.name);
        symbols.push({
          name: id.name,
          kind: isComponent ? 'component' : 'function',
          line: nodeLine(decl),
          exported,
        });
      }
    } else if (decl.type === 'ClassDeclaration') {
      const id = decl.id as AstNode | undefined;
      if (id && typeof id.name === 'string') {
        symbols.push({
          name: id.name,
          kind: 'class',
          line: nodeLine(decl),
          exported,
        });
      }
    } else if (decl.type === 'TSInterfaceDeclaration') {
      const id = decl.id as AstNode | undefined;
      if (id && typeof id.name === 'string') {
        symbols.push({
          name: id.name,
          kind: 'interface',
          line: nodeLine(decl),
          exported,
        });
        if (id.name === 'PersistedState') {
          const body = (decl.body as AstNode | undefined)?.body;
          const fields = Array.isArray(body)
            ? body
                .filter((m): m is AstNode => Boolean(m && typeof m === 'object' && (m as AstNode).type === 'TSPropertySignature'))
                .map((m) => getPropertyKeyName(m.key as AstNode | undefined))
                .filter((n): n is string => Boolean(n))
                .slice(0, 30)
            : [];
          databases.push({
            name: 'PersistedState (CommandCenterStore)',
            kind: 'store_entity',
            filePath: relPath,
            fields,
            engine: 'Local JSON Store (AES-256-GCM Vault)',
          });
        }
      }
    } else if (decl.type === 'TSTypeAliasDeclaration') {
      const id = decl.id as AstNode | undefined;
      if (id && typeof id.name === 'string') {
        symbols.push({
          name: id.name,
          kind: 'type',
          line: nodeLine(decl),
          exported,
        });
      }
    } else if (decl.type === 'VariableDeclaration' && Array.isArray(decl.declarations)) {
      for (const rawDecl of decl.declarations as AstNode[]) {
        const id = rawDecl.id as AstNode | undefined;
        const init = rawDecl.init as AstNode | undefined;
        if (!id || id.type !== 'Identifier' || typeof id.name !== 'string' || !init) continue;
        const name = id.name;

        if (init.type === 'CallExpression' && init.callee) {
          const calleeText = nodeSlice(content, init.callee as AstNode);
          if (/\b(pgTable|sqliteTable|mysqlTable)\b/.test(calleeText)) {
            const args = Array.isArray(init.arguments) ? (init.arguments as AstNode[]) : [];
            const tableArg = args[0];
            const tableName =
              tableArg?.type === 'StringLiteral' && typeof tableArg.value === 'string' ? tableArg.value : name;
            const fields: string[] = [];
            const colsArg = args[1];
            if (colsArg?.type === 'ObjectExpression' && Array.isArray(colsArg.properties)) {
              for (const prop of colsArg.properties as AstNode[]) {
                if (prop.type === 'ObjectProperty') {
                  const propName = getPropertyKeyName(prop.key as AstNode | undefined);
                  if (propName) fields.push(propName);
                }
              }
            }
            databases.push({
              name: tableName,
              kind: 'table',
              filePath: relPath,
              fields: fields.slice(0, 25),
              engine: calleeText.includes('pgTable') ? 'PostgreSQL (Drizzle)' : 'SQL (Drizzle)',
            });
            symbols.push({
              name: tableName,
              kind: 'table',
              line: nodeLine(rawDecl),
              exported,
            });
          }
        }

        if (exported && (init.type === 'ArrowFunctionExpression' || init.type === 'FunctionExpression')) {
          const isComponent = (relPath.endsWith('.tsx') || relPath.endsWith('.jsx')) && /^[A-Z]/.test(name);
          symbols.push({
            name,
            kind: isComponent ? 'component' : 'function',
            line: nodeLine(rawDecl),
            exported: true,
          });
        }
      }
    }
  };

  const visitedDecls = new WeakSet<object>();

  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const n = node as AstNode;
    if (typeof n.type !== 'string') return;

    if (n.type === 'ImportDeclaration') {
      const source = n.source as AstNode | undefined;
      if (source?.type === 'StringLiteral' && typeof source.value === 'string') {
        imports.add(source.value);
      }
    } else if (n.type === 'ExportNamedDeclaration' || n.type === 'ExportDefaultDeclaration') {
      const source = n.source as AstNode | undefined;
      if (source?.type === 'StringLiteral' && typeof source.value === 'string') {
        imports.add(source.value);
      }
      const decl = n.declaration as AstNode | undefined;
      if (decl && typeof decl === 'object') {
        visitedDecls.add(decl);
        recordDeclaration(decl, true);
      }
    } else if (n.type === 'ExportAllDeclaration') {
      const source = n.source as AstNode | undefined;
      if (source?.type === 'StringLiteral' && typeof source.value === 'string') {
        imports.add(source.value);
      }
    } else if (
      (n.type === 'FunctionDeclaration' ||
        n.type === 'ClassDeclaration' ||
        n.type === 'TSInterfaceDeclaration' ||
        n.type === 'TSTypeAliasDeclaration' ||
        n.type === 'VariableDeclaration') &&
      !visitedDecls.has(n)
    ) {
      recordDeclaration(n, false);
    } else if (n.type === 'CallExpression') {
      const callee = n.callee as AstNode | undefined;
      const args = Array.isArray(n.arguments) ? (n.arguments as AstNode[]) : [];
      if (callee?.type === 'MemberExpression') {
        const prop = callee.property as AstNode | undefined;
        const obj = callee.object as AstNode | undefined;
        const methodName = prop?.type === 'Identifier' && typeof prop.name === 'string' ? prop.name.toLowerCase() : '';
        const receiver = obj ? nodeSlice(content, obj).toLowerCase() : '';
        const firstArg = args[0];
        if (
          HTTP_METHODS.has(methodName) &&
          (receiver.includes('router') || receiver === 'app' || receiver.endsWith('.app')) &&
          args.length >= 2 &&
          firstArg?.type === 'StringLiteral' &&
          typeof firstArg.value === 'string'
        ) {
          const routePath = firstArg.value;
          if (routePath.startsWith('/')) {
            const fullCall = nodeSlice(content, n);
            const authProtected =
              fullCall.includes('requirePerm') ||
              fullCall.includes('authenticate') ||
              !routePath.startsWith('/health');
            const line = nodeLine(n);
            apis.push({
              method: methodName.toUpperCase(),
              path: routePath,
              filePath: relPath,
              line,
              framework: 'Express BFF',
              authProtected,
            });
            symbols.push({
              name: `${methodName.toUpperCase()} ${routePath}`,
              kind: 'route',
              line,
              exported: false,
            });
          }
        }
      }

      if (kind === 'test' && callee) {
        const fnName =
          callee.type === 'Identifier' && typeof callee.name === 'string'
            ? callee.name
            : callee.type === 'MemberExpression' && callee.object
              ? nodeSlice(content, callee.object as AstNode)
              : '';
        if (fnName === 'it' || fnName === 'test') {
          testCount += 1;
        }
      }
    }

    for (const [k, v] of Object.entries(n)) {
      if (k === 'loc' || k === 'tokens' || k === 'comments' || k === 'extra') continue;
      if (v && typeof v === 'object') {
        walk(v);
      }
    }
  };

  walk(ast.program ?? ast);

  return {
    symbols: symbols.slice(0, 80),
    imports: Array.from(imports).slice(0, 80),
    apis,
    databases,
    testCount,
  };
}

function analyzePythonFile(
  relPath: string,
  content: string,
  kind: IndexedFileEntry['kind'],
): {
  symbols: IndexedSymbol[];
  imports: string[];
  apis: ApiEndpointEntry[];
  databases: DatabaseSchemaEntry[];
  testCount: number;
} {
  const symbols: IndexedSymbol[] = [];
  const imports = new Set<string>();
  const apis: ApiEndpointEntry[] = [];
  const databases: DatabaseSchemaEntry[] = [];
  let testCount = 0;

  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNo = i + 1;
    const fromImp = /^\s*from\s+([a-zA-Z0-9_.]+)\s+import\b/.exec(line);
    if (fromImp) imports.add(fromImp[1]);
    const directImp = /^\s*import\s+([a-zA-Z0-9_.]+)/.exec(line);
    if (directImp) imports.add(directImp[1]);

    const cls = /^\s*class\s+([A-Za-z_][A-Za-z0-9_]*)\s*(\(([^)]*)\))?:/.exec(line);
    if (cls) {
      symbols.push({ name: cls[1], kind: 'class', line: lineNo, exported: !cls[1].startsWith('_') });
      if (cls[3] && /\b(Base|SQLModel|Model|Document)\b/.test(cls[3])) {
        databases.push({
          name: cls[1],
          kind: 'model',
          filePath: relPath,
          fields: [],
          engine: 'Python ORM',
        });
      }
    }
    const fn = /^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(line);
    if (fn) {
      symbols.push({ name: fn[1], kind: 'function', line: lineNo, exported: !fn[1].startsWith('_') });
      if (kind === 'test' && fn[1].startsWith('test_')) testCount += 1;
    }
    const fastApiRoute = /^\s*@(?:app|router)\.(get|post|put|patch|delete)\(\s*["']([^"']+)["']/.exec(line);
    if (fastApiRoute) {
      apis.push({
        method: fastApiRoute[1].toUpperCase(),
        path: fastApiRoute[2],
        filePath: relPath,
        line: lineNo,
        framework: 'FastAPI',
      });
    }
  }

  return { symbols: symbols.slice(0, 60), imports: Array.from(imports).slice(0, 60), apis, databases, testCount };
}

function analyzeRustFile(
  relPath: string,
  content: string,
): {
  symbols: IndexedSymbol[];
  imports: string[];
  apis: ApiEndpointEntry[];
  testCount: number;
} {
  const symbols: IndexedSymbol[] = [];
  const imports = new Set<string>();
  const apis: ApiEndpointEntry[] = [];
  let testCount = 0;

  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNo = i + 1;
    const useMatch = /^\s*(?:pub\s+)?use\s+([a-zA-Z0-9_:]+)/.exec(line);
    if (useMatch) imports.add(useMatch[1]);
    const fnMatch = /^\s*(pub\s+)?(?:async\s+)?fn\s+([a-zA-Z_][a-zA-Z0-9_]*)/.exec(line);
    if (fnMatch) {
      symbols.push({ name: fnMatch[2], kind: 'function', line: lineNo, exported: Boolean(fnMatch[1]) });
    }
    const structMatch = /^\s*(pub\s+)?struct\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(line);
    if (structMatch) {
      symbols.push({ name: structMatch[2], kind: 'struct', line: lineNo, exported: Boolean(structMatch[1]) });
    }
    const traitMatch = /^\s*(pub\s+)?trait\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(line);
    if (traitMatch) {
      symbols.push({ name: traitMatch[2], kind: 'trait', line: lineNo, exported: Boolean(traitMatch[1]) });
    }
    if (/^\s*#\[(?:tokio::)?test\]/.test(line)) testCount += 1;
    const axumRoute = /\.route\(\s*"([^"]+)"\s*,\s*(get|post|put|patch|delete)\(/.exec(line);
    if (axumRoute) {
      apis.push({
        method: axumRoute[2].toUpperCase(),
        path: axumRoute[1],
        filePath: relPath,
        line: lineNo,
        framework: 'Rust/Axum',
      });
    }
  }
  return { symbols: symbols.slice(0, 60), imports: Array.from(imports).slice(0, 60), apis, testCount };
}

function analyzeSqlOrPrismaFile(relPath: string, content: string): DatabaseSchemaEntry[] {
  const results: DatabaseSchemaEntry[] = [];
  if (relPath.toLowerCase().endsWith('.sql')) {
    const regex = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?([a-zA-Z0-9_.]+)["`]?\s*\(([\s\S]*?)\);/gi;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(content)) !== null) {
      const tableName = m[1];
      const body = m[2];
      const fields = body
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !/^(PRIMARY|FOREIGN|CONSTRAINT|UNIQUE|CHECK|--)/i.test(l))
        .map((l) => l.split(/\s+/)[0].replace(/["`,]/g, ''))
        .filter(Boolean)
        .slice(0, 25);
      results.push({ name: tableName, kind: 'table', filePath: relPath, fields, engine: 'SQL / PostgreSQL' });
    }
  } else if (relPath.toLowerCase().endsWith('.prisma')) {
    const regex = /model\s+([A-Za-z0-9_]+)\s*\{([\s\S]*?)\}/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(content)) !== null) {
      const fields = m[2]
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('//') && !l.startsWith('@@'))
        .map((l) => l.split(/\s+/)[0])
        .slice(0, 25);
      results.push({ name: m[1], kind: 'model', filePath: relPath, fields, engine: 'Prisma' });
    }
  }
  return results;
}

function analyzeOpenApiSpec(relPath: string, content: string): ApiEndpointEntry[] {
  const lower = relPath.toLowerCase();
  if (!lower.includes('openapi') && !lower.includes('swagger')) return [];
  const apis: ApiEndpointEntry[] = [];
  if (lower.endsWith('.json')) {
    try {
      const parsed = JSON.parse(content) as { paths?: Record<string, Record<string, unknown>> };
      if (parsed.paths && typeof parsed.paths === 'object') {
        for (const [path, methods] of Object.entries(parsed.paths)) {
          if (!methods || typeof methods !== 'object') continue;
          for (const method of Object.keys(methods)) {
            if (['get', 'post', 'put', 'patch', 'delete'].includes(method.toLowerCase())) {
              apis.push({ method: method.toUpperCase(), path, filePath: relPath, line: 1, framework: 'OpenAPI' });
            }
          }
        }
      }
    } catch {
      // ignore invalid json
    }
  } else if (lower.endsWith('.yml') || lower.endsWith('.yaml')) {
    const lines = content.split('\n');
    let currentPath: string | null = null;
    for (let i = 0; i < lines.length; i += 1) {
      const pathMatch = /^\s{2}(\/[^\s:]+):\s*$/.exec(lines[i]);
      if (pathMatch) {
        currentPath = pathMatch[1];
        continue;
      }
      if (currentPath) {
        const methodMatch = /^\s{4}(get|post|put|patch|delete):\s*$/i.exec(lines[i]);
        if (methodMatch) {
          apis.push({
            method: methodMatch[1].toUpperCase(),
            path: currentPath,
            filePath: relPath,
            line: i + 1,
            framework: 'OpenAPI',
          });
        }
      }
    }
  }
  return apis;
}

function scanDebtAndSecurity(
  relPath: string,
  content: string,
  kind: IndexedFileEntry['kind'],
): { debtFindings: TechnicalDebtFinding[]; securityFindings: TechnicalDebtFinding[] } {
  const debtFindings: TechnicalDebtFinding[] = [];
  const securityFindings: TechnicalDebtFinding[] = [];
  if (kind === 'doc') return { debtFindings, securityFindings };

  const lines = content.split('\n');
  if (kind === 'source' && lines.length > 900) {
    debtFindings.push({
      id: `debt-${sha256Hex(`${relPath}:size`).slice(0, 8)}`,
      severity: lines.length > 1500 ? 'high' : 'medium',
      filePath: relPath,
      line: 1,
      summary: `Large module (${lines.length} lines) — candidate for modular decomposition.`,
    });
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNo = i + 1;
    if (/\b(TODO|FIXME|HACK|XXX)\b/.test(line) && debtFindings.length < 40) {
      const snippet = redactSecrets(line.trim()).slice(0, 140);
      debtFindings.push({
        id: `debt-${sha256Hex(`${relPath}:${lineNo}`).slice(0, 8)}`,
        severity: /\b(FIXME|HACK)\b/.test(line) ? 'medium' : 'low',
        filePath: relPath,
        line: lineNo,
        summary: snippet,
      });
    }

    if (kind !== 'test' && !relPath.endsWith('codeAnalyzer.ts') && !relPath.endsWith('security.ts')) {
      if (/\beval\s*\(/.test(line) || /\bnew\s+Function\s*\(/.test(line)) {
        securityFindings.push({
          id: `sec-${sha256Hex(`${relPath}:${lineNo}:eval`).slice(0, 8)}`,
          severity: 'high',
          filePath: relPath,
          line: lineNo,
          summary: 'Dynamic code evaluation (eval / new Function) detected.',
        });
      }
      if (line.includes('dangerouslySetInnerHTML')) {
        securityFindings.push({
          id: `sec-${sha256Hex(`${relPath}:${lineNo}:xss`).slice(0, 8)}`,
          severity: 'high',
          filePath: relPath,
          line: lineNo,
          summary: 'Raw HTML injection surface (dangerouslySetInnerHTML) detected.',
        });
      }
      if (/\bexecSync\s*\(|\bexec\s*\(\s*`/.test(line)) {
        securityFindings.push({
          id: `sec-${sha256Hex(`${relPath}:${lineNo}:exec`).slice(0, 8)}`,
          severity: 'medium',
          filePath: relPath,
          line: lineNo,
          summary: 'Shell execution call detected — verify argv-only execFileSync usage.',
        });
      }
      if (/(ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})/.test(line)) {
        securityFindings.push({
          id: `sec-${sha256Hex(`${relPath}:${lineNo}:secret`).slice(0, 8)}`,
          severity: 'high',
          filePath: relPath,
          line: lineNo,
          summary: 'Potential hardcoded credential pattern detected (redacted).',
        });
      }
    }
  }

  return { debtFindings, securityFindings };
}

export function analyzeSourceFile(params: {
  relPath: string;
  content: string;
  sizeBytes: number;
  lastModifiedAt?: string;
}): FileAnalysisOutput {
  const { relPath, content, sizeBytes, lastModifiedAt } = params;
  const language = detectLanguageFromPath(relPath);
  const kind = classifyFileKind(relPath);
  const sha256 = sha256Hex(content);

  let symbols: IndexedSymbol[] = [];
  let imports: string[] = [];
  let apis: ApiEndpointEntry[] = [];
  let databases: DatabaseSchemaEntry[] = [];
  let testCount = 0;

  if (language === 'typescript' || language === 'tsx' || language === 'javascript' || language === 'jsx') {
    const out = analyzeTypeScriptFile(relPath, content, kind);
    symbols = out.symbols;
    imports = out.imports;
    apis = out.apis;
    databases = out.databases;
    testCount = out.testCount;
  } else if (language === 'python') {
    const out = analyzePythonFile(relPath, content, kind);
    symbols = out.symbols;
    imports = out.imports;
    apis = out.apis;
    databases = out.databases;
    testCount = out.testCount;
  } else if (language === 'rust') {
    const out = analyzeRustFile(relPath, content);
    symbols = out.symbols;
    imports = out.imports;
    apis = out.apis;
    testCount = out.testCount;
  } else if (language === 'sql' || language === 'prisma') {
    databases = analyzeSqlOrPrismaFile(relPath, content);
  } else if (language === 'yaml' || language === 'json') {
    apis = analyzeOpenApiSpec(relPath, content);
  }

  const { debtFindings, securityFindings } = scanDebtAndSecurity(relPath, content, kind);

  let testMapping: TestMappingEntry | undefined;
  if (kind === 'test') {
    const coveredFiles = imports.filter((imp) => imp.startsWith('.'));
    const framework =
      content.includes("from 'vitest'") || content.includes('from "vitest"')
        ? 'Vitest'
        : content.includes("from 'node:test'")
          ? 'node:test'
          : language === 'python'
            ? 'pytest'
            : language === 'rust'
              ? 'cargo test'
              : 'Test Suite';
    testMapping = {
      testFile: relPath,
      framework,
      coveredFiles,
      testCount: Math.max(1, testCount),
    };
  }

  return {
    entry: {
      path: relPath,
      sha256,
      sizeBytes,
      language,
      kind,
      symbols,
      imports,
      lastModifiedAt,
    },
    apis,
    databases,
    testMapping,
    debtFindings,
    securityFindings,
  };
}

/**
 * Evidence-backed technology detector. Every detected technology cites the real
 * manifest or repository file that proves its presence — never guessed.
 */
export function detectTechnologiesFromFiles(
  fileContents: Map<string, string>,
  allPaths: string[],
): DetectedTechnology[] {
  const detected = new Map<string, DetectedTechnology>();

  const add = (tech: DetectedTechnology): void => {
    if (!detected.has(tech.name)) {
      detected.set(tech.name, tech);
    }
  };

  for (const path of allPaths) {
    const lower = path.toLowerCase();
    const base = lower.split('/').pop() ?? lower;
    const content = fileContents.get(path) ?? '';

    if (base === 'package.json') {
      add({
        name: 'Node.js',
        category: 'runtime',
        evidenceFile: path,
        evidenceDetail: 'Manifest package.json detected',
        confidence: 1,
      });
      try {
        const pkg = JSON.parse(content) as {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
        const hasDep = (k: string): string | undefined => deps[k];

        if (hasDep('typescript') || allPaths.some((p) => p.endsWith('.ts') || p.endsWith('.tsx'))) {
          add({
            name: 'TypeScript',
            category: 'language',
            evidenceFile: path,
            evidenceDetail: hasDep('typescript') ? `typescript@${hasDep('typescript')}` : '.ts/.tsx sources present',
            confidence: 1,
          });
        }
        if (hasDep('react')) {
          add({
            name: 'React',
            category: 'framework',
            evidenceFile: path,
            evidenceDetail: `react@${hasDep('react')}`,
            confidence: 1,
          });
        }
        if (hasDep('next')) {
          add({
            name: 'Next.js',
            category: 'framework',
            evidenceFile: path,
            evidenceDetail: `next@${hasDep('next')}`,
            confidence: 1,
          });
        }
        if (hasDep('electron')) {
          add({
            name: 'Electron',
            category: 'runtime',
            evidenceFile: path,
            evidenceDetail: `electron@${hasDep('electron')}`,
            confidence: 1,
          });
        }
        if (hasDep('express')) {
          add({
            name: 'Express BFF',
            category: 'framework',
            evidenceFile: path,
            evidenceDetail: `express@${hasDep('express')}`,
            confidence: 1,
          });
        }
        if (hasDep('vite') || hasDep('electron-vite')) {
          add({
            name: 'Vite',
            category: 'build',
            evidenceFile: path,
            evidenceDetail: hasDep('electron-vite') ? `electron-vite@${hasDep('electron-vite')}` : `vite@${hasDep('vite')}`,
            confidence: 1,
          });
        }
        if (hasDep('vitest')) {
          add({
            name: 'Vitest',
            category: 'testing',
            evidenceFile: path,
            evidenceDetail: `vitest@${hasDep('vitest')}`,
            confidence: 1,
          });
        }
        if (hasDep('pg') || hasDep('postgres') || hasDep('@neondatabase/serverless') || hasDep('drizzle-orm')) {
          add({
            name: 'PostgreSQL',
            category: 'database',
            evidenceFile: path,
            evidenceDetail: 'PostgreSQL client/ORM dependency in package.json',
            confidence: 0.95,
          });
        }
        if (hasDep('redis') || hasDep('ioredis')) {
          add({
            name: 'Redis',
            category: 'database',
            evidenceFile: path,
            evidenceDetail: 'Redis client dependency in package.json',
            confidence: 0.95,
          });
        }
        if (hasDep('@modelcontextprotocol/sdk') || Object.keys(deps).some((d) => d.includes('mcp'))) {
          add({
            name: 'MCP (Model Context Protocol)',
            category: 'protocol',
            evidenceFile: path,
            evidenceDetail: 'MCP SDK dependency in package.json',
            confidence: 1,
          });
        }
      } catch {
        // ignore invalid json
      }
    }

    if (base === 'pnpm-workspace.yaml') {
      add({
        name: 'pnpm Workspace',
        category: 'build',
        evidenceFile: path,
        evidenceDetail: 'Monorepo workspace manifest pnpm-workspace.yaml',
        confidence: 1,
      });
    }

    if (base === 'cargo.toml') {
      add({
        name: 'Rust / Cargo',
        category: 'language',
        evidenceFile: path,
        evidenceDetail: 'Cargo.toml manifest detected',
        confidence: 1,
      });
      if (/sqlx|postgres|tokio-postgres|diesel/i.test(content)) {
        add({
          name: 'PostgreSQL',
          category: 'database',
          evidenceFile: path,
          evidenceDetail: 'PostgreSQL crate declared in Cargo.toml',
          confidence: 0.95,
        });
      }
      if (/redis/i.test(content)) {
        add({
          name: 'Redis',
          category: 'database',
          evidenceFile: path,
          evidenceDetail: 'Redis crate declared in Cargo.toml',
          confidence: 0.95,
        });
      }
    }

    if (base === 'pyproject.toml' || base === 'requirements.txt') {
      add({
        name: 'Python',
        category: 'language',
        evidenceFile: path,
        evidenceDetail: `Python manifest ${base} detected`,
        confidence: 1,
      });
      if (/fastapi/i.test(content)) {
        add({
          name: 'FastAPI',
          category: 'framework',
          evidenceFile: path,
          evidenceDetail: `FastAPI declared in ${base}`,
          confidence: 1,
        });
      }
      if (/psycopg|asyncpg|sqlalchemy|postgres/i.test(content)) {
        add({
          name: 'PostgreSQL',
          category: 'database',
          evidenceFile: path,
          evidenceDetail: `PostgreSQL driver declared in ${base}`,
          confidence: 0.95,
        });
      }
      if (/redis/i.test(content)) {
        add({
          name: 'Redis',
          category: 'database',
          evidenceFile: path,
          evidenceDetail: `Redis client declared in ${base}`,
          confidence: 0.95,
        });
      }
    }

    if (base === 'dockerfile' || base.startsWith('dockerfile.')) {
      add({
        name: 'Docker',
        category: 'infra',
        evidenceFile: path,
        evidenceDetail: 'Container image definition Dockerfile',
        confidence: 1,
      });
    }

    if (base === 'docker-compose.yml' || base === 'docker-compose.yaml' || base === 'compose.yml' || base === 'compose.yaml') {
      add({
        name: 'Docker Compose',
        category: 'infra',
        evidenceFile: path,
        evidenceDetail: `Container stack manifest ${base}`,
        confidence: 1,
      });
      if (/image:\s*['"]?postgres/i.test(content)) {
        add({
          name: 'PostgreSQL',
          category: 'database',
          evidenceFile: path,
          evidenceDetail: 'PostgreSQL service image in Compose manifest',
          confidence: 1,
        });
      }
      if (/image:\s*['"]?redis/i.test(content)) {
        add({
          name: 'Redis',
          category: 'database',
          evidenceFile: path,
          evidenceDetail: 'Redis service image in Compose manifest',
          confidence: 1,
        });
      }
    }

    if (lower.endsWith('.tf')) {
      add({
        name: 'Terraform',
        category: 'infra',
        evidenceFile: path,
        evidenceDetail: 'Infrastructure-as-Code Terraform configuration',
        confidence: 1,
      });
    }

    if (
      (lower.endsWith('.yml') || lower.endsWith('.yaml')) &&
      (lower.includes('k8s/') || lower.includes('kubernetes/') || /\bkind:\s*(Deployment|Service|StatefulSet|Ingress)\b/.test(content))
    ) {
      add({
        name: 'Kubernetes',
        category: 'infra',
        evidenceFile: path,
        evidenceDetail: 'Kubernetes resource manifest detected',
        confidence: 0.95,
      });
    }

    if (lower.startsWith('.github/workflows/') && (lower.endsWith('.yml') || lower.endsWith('.yaml'))) {
      add({
        name: 'GitHub Actions',
        category: 'ci',
        evidenceFile: path,
        evidenceDetail: `Workflow pipeline ${base}`,
        confidence: 1,
      });
    }

    if (
      (lower.includes('openapi') || lower.includes('swagger')) &&
      (lower.endsWith('.yml') || lower.endsWith('.yaml') || lower.endsWith('.json'))
    ) {
      add({
        name: 'OpenAPI',
        category: 'protocol',
        evidenceFile: path,
        evidenceDetail: `OpenAPI specification ${path}`,
        confidence: 1,
      });
    }

    if (lower.includes('/mcp') && (lower.endsWith('.ts') || lower.endsWith('.py') || lower.endsWith('.rs'))) {
      if (/tools\/list|jsonrpc|modelcontextprotocol/i.test(content)) {
        add({
          name: 'MCP (Model Context Protocol)',
          category: 'protocol',
          evidenceFile: path,
          evidenceDetail: 'JSON-RPC 2.0 MCP client/adapter implementation',
          confidence: 0.95,
        });
      }
    }
  }

  // Fallback language evidence purely from real file extensions
  if (!detected.has('TypeScript') && allPaths.some((p) => p.endsWith('.ts') || p.endsWith('.tsx'))) {
    const sample = allPaths.find((p) => p.endsWith('.ts') || p.endsWith('.tsx'))!;
    add({ name: 'TypeScript', category: 'language', evidenceFile: sample, evidenceDetail: 'TypeScript source files', confidence: 1 });
  }
  if (!detected.has('JavaScript') && allPaths.some((p) => p.endsWith('.js') || p.endsWith('.jsx') || p.endsWith('.mjs'))) {
    const sample = allPaths.find((p) => p.endsWith('.js') || p.endsWith('.jsx') || p.endsWith('.mjs'))!;
    add({ name: 'JavaScript', category: 'language', evidenceFile: sample, evidenceDetail: 'JavaScript source files', confidence: 1 });
  }
  if (!detected.has('Python') && allPaths.some((p) => p.endsWith('.py'))) {
    const sample = allPaths.find((p) => p.endsWith('.py'))!;
    add({ name: 'Python', category: 'language', evidenceFile: sample, evidenceDetail: 'Python source files', confidence: 1 });
  }
  if (!detected.has('Rust / Cargo') && allPaths.some((p) => p.endsWith('.rs'))) {
    const sample = allPaths.find((p) => p.endsWith('.rs'))!;
    add({ name: 'Rust / Cargo', category: 'language', evidenceFile: sample, evidenceDetail: 'Rust source files', confidence: 1 });
  }
  if (!detected.has('PostgreSQL') && allPaths.some((p) => p.endsWith('.sql'))) {
    const sample = allPaths.find((p) => p.endsWith('.sql'))!;
    add({ name: 'PostgreSQL / SQL', category: 'database', evidenceFile: sample, evidenceDetail: 'SQL schema/migration files', confidence: 0.85 });
  }

  return Array.from(detected.values());
}
