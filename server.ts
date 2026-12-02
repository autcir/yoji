import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import express from 'express';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import { createApiRouter } from './src/server/api';
import { AutonomousGovernorDaemon } from './src/server/autonomous/daemon';
import { CommandCenterStore } from './src/server/store';

function resolveServerArgs(): { port: number; host: string } {
  const argv = process.argv.slice(2);
  let port = Number(process.env.PORT || 3000);
  let host = process.env.HOST || '0.0.0.0';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--port' && argv[i + 1]) {
      const parsed = Number(argv[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) port = parsed;
      i += 1;
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice(7));
      if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) port = parsed;
    } else if (arg === '--host' && argv[i + 1]) {
      host = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--host=')) {
      host = arg.slice(7);
    }
  }

  return { port, host };
}

function isAllowedOrigin(origin: string, reqHost: string | undefined): boolean {
  try {
    const parsed = new URL(origin);
    if (reqHost && parsed.host.toLowerCase() === reqHost.toLowerCase()) return true;
  } catch {
    return false;
  }
  const extra = (process.env.AUTCIR_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return extra.includes(origin);
}

async function startServer(): Promise<void> {
  const { port, host } = resolveServerArgs();
  const app = express();
  const store = new CommandCenterStore(process.env.AUTCIR_STATE_FILE || undefined);

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // Strict security headers & non-wildcard CORS boundary on API endpoints.
  app.use('/api/v1', (req, res, next) => {
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');

    const origin = req.headers.origin;
    if (typeof origin === 'string' && origin.trim()) {
      const reqHost = req.headers['x-forwarded-host']?.toString().split(',')[0]?.trim() || req.headers.host;
      if (isAllowedOrigin(origin, reqHost)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      } else {
        res.status(403).json({ error: 'Cross-origin API request denied by CORS policy' });
        return;
      }
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  const daemon = new AutonomousGovernorDaemon(store, 'embedded_bff');
  daemon.start();

  app.use('/api/v1', createApiRouter(store, undefined, daemon));

  const isProd = process.env.NODE_ENV === 'production';
  const webDist = resolve(process.cwd(), 'out', 'web');
  let vite: ViteDevServer | null = null;

  if (!isProd) {
    vite = await createViteServer({
      configFile: resolve(process.cwd(), 'vite.web.config.ts'),
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (existsSync(webDist)) {
    app.use(express.static(webDist));
    app.use((_req, res) => {
      res.sendFile(resolve(webDist, 'index.html'));
    });
  } else {
    app.use((_req, res) => {
      res.status(503).json({ error: 'Web bundle not built. Run npm run build first.' });
    });
  }

  const httpServer = app.listen(port, host, () => {
    console.log(`[AutCir DevOps Command Center] Listening on http://${host}:${port}`);
  });

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[AutCir DevOps Command Center] Received ${signal}, shutting down cleanly...`);
    daemon.stop();
    httpServer.close(async () => {
      try {
        if (vite) await vite.close();
      } finally {
        process.exit(0);
      }
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

void startServer();
