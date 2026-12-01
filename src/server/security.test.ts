import { createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { safeFetchWithRetry } from './integrations/httpClient';
import {
  ALL_ROLES,
  RateLimiter,
  SCRYPT_PARAMS,
  SessionManager,
  computeAuditHash,
  hasPermission,
  hashPassword,
  isPrivateOrLoopbackIp,
  redactSecrets,
  sealSecret,
  unsealSecret,
  validateAndResolveExternalUrl,
  validateExternalUrl,
  validateGitHubRepoSlug,
  verifyHmacSha256Signature,
  verifyPassword,
} from './security';

describe('AutCir server security primitives (Gate 2 & Gate 4)', () => {
  const servers: Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const srv = servers.pop();
      if (srv) await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it('enforces RBAC permissions across all 7 roles', () => {
    expect(ALL_ROLES).toEqual(['owner', 'admin', 'tech_lead', 'developer', 'devops', 'reviewer', 'observer']);
    expect(hasPermission('owner', 'governance:write')).toBe(true);
    expect(hasPermission('admin', 'governance:write')).toBe(true);
    expect(hasPermission('tech_lead', 'governance:write')).toBe(false);
    expect(hasPermission('tech_lead', 'approvals:decide')).toBe(true);
    expect(hasPermission('devops', 'integrations:write')).toBe(true);
    expect(hasPermission('devops', 'governance:write')).toBe(false);
    expect(hasPermission('reviewer', 'approvals:decide')).toBe(true);
    expect(hasPermission('reviewer', 'tasks:write')).toBe(false);
    expect(hasPermission('developer', 'approvals:decide')).toBe(false);
    expect(hasPermission('developer', 'tasks:write')).toBe(true);
    expect(hasPermission('developer', 'audit:read')).toBe(false);
    expect(hasPermission('observer', 'read')).toBe(true);
    expect(hasPermission('observer', 'tasks:write')).toBe(false);
    expect(hasPermission('observer', 'audit:read')).toBe(false);
  });

  it('hashes and verifies passwords with hardened scrypt v2 parameters (N=32768, r=8, p=1)', () => {
    const hash = hashPassword('AutCir-Strong-Pass-2026!');
    expect(hash.startsWith(`scrypt:v2:${SCRYPT_PARAMS.N}:${SCRYPT_PARAMS.r}:${SCRYPT_PARAMS.p}:`)).toBe(true);
    expect(verifyPassword('AutCir-Strong-Pass-2026!', hash)).toBe(true);
    expect(verifyPassword('wrong-password', hash)).toBe(false);
    // Reject tampered low-cost N parameter
    const weakFake = hash.replace(`scrypt:v2:${SCRYPT_PARAMS.N}:`, 'scrypt:v2:1024:');
    expect(verifyPassword('AutCir-Strong-Pass-2026!', weakFake)).toBe(false);
  });

  it('seals and unseals secrets with AES-256-GCM AAD binding and unique 96-bit nonces', () => {
    const sealedA = sealSecret('ghp_example_secret_value', 'integration:github');
    const sealedB = sealSecret('ghp_example_secret_value', 'integration:github');
    expect(sealedA.startsWith('autcir-enc:v1:')).toBe(true);
    expect(sealedA).not.toBe(sealedB); // Unique random 12-byte IV per seal
    expect(sealedA).not.toContain('ghp_example_secret_value');
    expect(unsealSecret(sealedA, 'integration:github')).toBe('ghp_example_secret_value');
    // Tampered AAD or tampered auth tag must fail decryption.
    expect(unsealSecret(sealedA, 'integration:eros')).toBeNull();
    const parts = sealedA.split(':');
    parts[3] = 'AAAAAAAAAAAAAAAAAAAAAA';
    expect(unsealSecret(parts.join(':'), 'integration:github')).toBeNull();
  });

  it('redacts Bearer tokens, GitHub PATs, API keys, Slack tokens, sealed blobs, and URL credentials', () => {
    const raw =
      'Failed Authorization: Bearer abcdef1234567890 with ghp_1234567890abcdef1234567890 and github_pat_1234567890_abcdef1234567890 and sk-live_secretkey12345678 and https://alice:topsecret@eros.example.com/api?token=mysecret';
    const clean = redactSecrets(raw);
    expect(clean).not.toContain('abcdef1234567890');
    expect(clean).not.toContain('ghp_1234567890');
    expect(clean).not.toContain('github_pat_1234567890');
    expect(clean).not.toContain('sk-live_secretkey12345678');
    expect(clean).not.toContain('alice:topsecret');
    expect(clean).not.toContain('mysecret');
    expect(clean).toContain('Bearer [REDACTED]');
    expect(clean).toContain('[REDACTED_GITHUB_TOKEN]');
    expect(clean).toContain('[REDACTED_GITHUB_PAT]');
  });

  it('computes deterministic SHA-256 audit hashes sensitive to any modification', () => {
    const entry = {
      id: 'aud-1',
      timestamp: '2026-12-01T12:00:00.000Z',
      actorUserId: 'usr-1',
      actorEmail: 'owner@autcir.dev',
      actorRole: 'owner' as const,
      action: 'project:create',
      resourceType: 'project',
      resourceId: 'prj-1',
      outcome: 'success' as const,
      details: 'Created project EROS',
      prevHash: 'GENESIS',
    };
    const h1 = computeAuditHash(entry, 'GENESIS');
    const h2 = computeAuditHash({ ...entry, details: 'Tampered details' }, 'GENESIS');
    expect(h1).toHaveLength(64);
    expect(h1).not.toBe(h2);
  });

  it('verifies HMAC-SHA256 webhook signatures in constant time', () => {
    const secret = 'whsec_autcir_test_secret';
    const body = Buffer.from('{"event":"workflow_run","status":"completed"}', 'utf8');
    const validSig = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
    expect(verifyHmacSha256Signature(body, secret, validSig)).toBe(true);
    expect(verifyHmacSha256Signature(Buffer.from('{"event":"tampered"}'), secret, validSig)).toBe(false);
    expect(verifyHmacSha256Signature(body, secret, 'sha256=deadbeef')).toBe(false);
    expect(verifyHmacSha256Signature(body, secret, undefined)).toBe(false);
  });

  it('blocks SSRF to IPv4 private ranges, IPv6 loopback/ULA/link-local/IPv4-mapped, cloud metadata, and non-HTTPS', async () => {
    // Cloud metadata blocked even with allowPrivate: true
    expect(validateExternalUrl('http://169.254.169.254/latest/meta-data', { allowPrivate: false }).ok).toBe(false);
    expect(validateExternalUrl('http://169.254.169.254/latest/meta-data', { allowPrivate: true }).ok).toBe(false);
    expect(validateExternalUrl('http://metadata.google.internal/computeMetadata/v1/', { allowPrivate: true }).ok).toBe(false);
    expect(validateExternalUrl('https://[fd00:ec2::254]/latest/meta-data', { allowPrivate: true }).ok).toBe(false);

    // IPv4 & IPv6 private/loopback ranges blocked when allowPrivate: false
    expect(validateExternalUrl('https://127.0.0.1:8080/api', { allowPrivate: false }).ok).toBe(false);
    expect(validateExternalUrl('https://10.0.0.5/api', { allowPrivate: false }).ok).toBe(false);
    expect(validateExternalUrl('https://[::1]:8080/api', { allowPrivate: false }).ok).toBe(false);
    expect(validateExternalUrl('https://[fc00::1]/api', { allowPrivate: false }).ok).toBe(false);
    expect(validateExternalUrl('https://[fe80::1]/api', { allowPrivate: false }).ok).toBe(false);
    expect(isPrivateOrLoopbackIp('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateOrLoopbackIp('::ffff:7f00:1')).toBe(true);
    expect(isPrivateOrLoopbackIp('::ffff:169.254.169.254')).toBe(true);

    // Protocol & credential checks
    expect(validateExternalUrl('http://eros.example.com/api', { allowPrivate: false }).ok).toBe(false);
    expect(validateExternalUrl('https://user:pass@eros.example.com/api', { allowPrivate: false }).ok).toBe(false);
    expect(validateExternalUrl('https://eros.example.com/api', { allowPrivate: false }).ok).toBe(true);
    expect(validateExternalUrl('http://localhost:8080', { allowPrivate: true }).ok).toBe(true);

    // DNS-resolved check blocks localhost when allowPrivate=false
    const dnsLocal = await validateAndResolveExternalUrl('https://localhost/api', { allowPrivate: false });
    expect(dnsLocal.ok).toBe(false);
  });

  it('enforces sliding-window rate limits and consecutive auth failure lockout', () => {
    const limiter = new RateLimiter();
    expect(limiter.check('ip-1', 2, 60_000, 1000).allowed).toBe(true);
    expect(limiter.check('ip-1', 2, 60_000, 1001).allowed).toBe(true);
    const blocked = limiter.check('ip-1', 2, 60_000, 1002);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);

    // Brute-force lockout after 3 failures
    expect(limiter.recordAuthFailure('login-1', 3, 60_000, 2000).locked).toBe(false);
    expect(limiter.recordAuthFailure('login-1', 3, 60_000, 2001).locked).toBe(false);
    expect(limiter.recordAuthFailure('login-1', 3, 60_000, 2002).locked).toBe(true);
    expect(limiter.check('login-1', 15, 60_000, 2003).allowed).toBe(false);
    limiter.resetAuthFailures('login-1');
    expect(limiter.check('login-1', 15, 60_000, 2004).allowed).toBe(true);
  });

  it('retries transient 503 errors, aborts on timeout, and blocks redirects in safeFetchWithRetry', async () => {
    let transientCalls = 0;
    const srv = createServer((req, res) => {
      if (req.url === '/flaky') {
        transientCalls += 1;
        if (transientCalls === 1) {
          res.statusCode = 503;
          res.end('temporary overload');
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true, attempts: transientCalls }));
        return;
      }
      if (req.url === '/redirect') {
        res.statusCode = 302;
        res.setHeader('Location', 'http://169.254.169.254/latest/meta-data');
        res.end();
        return;
      }
      if (req.url === '/slow') {
        setTimeout(() => {
          res.statusCode = 200;
          res.end('too late');
        }, 500);
        return;
      }
      res.statusCode = 404;
      res.end();
    });
    servers.push(srv);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const addr = srv.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind local mock server');
    const base = `http://127.0.0.1:${addr.port}`;

    // 1. Transient 503 recovers via retry on GET
    const retryRes = await safeFetchWithRetry(`${base}/flaky`, {
      allowPrivate: true,
      maxRetries: 2,
      timeoutMs: 2000,
    });
    expect(retryRes.ok).toBe(true);
    if (retryRes.ok) {
      expect(retryRes.attempts).toBe(2);
      expect(retryRes.status).toBe(200);
    }

    // 2. Redirect to metadata is strictly blocked (redirect: 'error')
    const redirectRes = await safeFetchWithRetry(`${base}/redirect`, {
      allowPrivate: true,
      maxRetries: 0,
      timeoutMs: 2000,
    });
    expect(redirectRes.ok).toBe(false);

    // 3. Slow upstream aborts cleanly on timeout
    const slowRes = await safeFetchWithRetry(`${base}/slow`, {
      allowPrivate: true,
      maxRetries: 0,
      timeoutMs: 120,
    });
    expect(slowRes.ok).toBe(false);
  });

  it('validates GitHub owner/repo slugs safely', () => {
    expect(validateGitHubRepoSlug('firecrawl/yoji')).toEqual({
      owner: 'firecrawl',
      name: 'yoji',
      fullName: 'firecrawl/yoji',
    });
    expect(validateGitHubRepoSlug('https://github.com/vercel/next.js.git')).toEqual({
      owner: 'vercel',
      name: 'next.js',
      fullName: 'vercel/next.js',
    });
    expect(validateGitHubRepoSlug('../etc/passwd')).toBeNull();
    expect(validateGitHubRepoSlug('invalid slug/repo')).toBeNull();
  });

  it('issues, validates, and revokes Bearer sessions in memory', () => {
    const mgr = new SessionManager();
    const s = mgr.create('usr-1');
    expect(mgr.get(s.token)?.userId).toBe('usr-1');
    mgr.revoke(s.token);
    expect(mgr.get(s.token)).toBeNull();
  });
});
