import { useState, type FormEvent, type ReactElement } from 'react';
import { Lock, ShieldCheck, Sun, Moon } from 'lucide-react';
import type { AuthStatus, UserPublic } from '../../../shared/commandCenter';
import { api, setSessionToken } from './apiClient';
import { getThemeById, type AutCirThemeId } from './themes';

interface AuthGateProps {
  status: AuthStatus;
  theme: AutCirThemeId;
  onToggleTheme: () => void;
  onAuthenticated: (user: UserPublic) => void;
}

export function AuthGate({ status, theme, onToggleTheme, onAuthenticated }: AuthGateProps): ReactElement {
  const themeMode = getThemeById(theme).mode;
  const isClaimMode = !status.claimed;
  const [organizationName, setOrganizationName] = useState(status.organizationName || 'AutCir Engineering');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = isClaimMode
        ? await api.claimWorkspace({ email, name, password, organizationName })
        : await api.login({ email, password });
      setSessionToken(result.token);
      onAuthenticated(result.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="cc-auth-page" data-cc-theme={theme}>
      <div className="cc-auth-card">
        <div className="cc-auth-brand" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="cc-brand-mark">AC</span>
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>AutCir DevOps Command Center</div>
              <div className="cc-org-sub">EROS Ecosystem Control Plane</div>
            </div>
          </div>
          <button type="button" className="cc-btn cc-btn-ghost cc-btn-sm" onClick={onToggleTheme} title="Toggle theme">
            {themeMode === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </button>
        </div>

        <h1 className="cc-auth-title">
          {isClaimMode ? 'Initialize Workspace Owner' : `Sign in to ${status.organizationName}`}
        </h1>
        <p className="cc-auth-sub">
          {isClaimMode
            ? 'First-run setup: create the initial RBAC Owner account. Credentials are hashed server-side with scrypt and sessions stay strictly in memory.'
            : 'Authenticate with your team account. Permissions, approvals, and integration secrets are enforced on the server.'}
        </p>

        {error && <div className="cc-alert error">{error}</div>}

        <form onSubmit={handleSubmit}>
          {isClaimMode && (
            <>
              <div className="cc-field">
                <label className="cc-label" htmlFor="cc-org">Organization Name</label>
                <input
                  id="cc-org"
                  className="cc-input"
                  value={organizationName}
                  onChange={(e) => setOrganizationName(e.target.value)}
                  required
                />
              </div>
              <div className="cc-field">
                <label className="cc-label" htmlFor="cc-name">Full Name</label>
                <input
                  id="cc-name"
                  className="cc-input"
                  placeholder="Elena Rossi"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>
            </>
          )}

          <div className="cc-field">
            <label className="cc-label" htmlFor="cc-email">Work Email</label>
            <input
              id="cc-email"
              type="email"
              className="cc-input"
              placeholder="engineer@autcir.dev"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div className="cc-field">
            <label className="cc-label" htmlFor="cc-pass">
              {isClaimMode ? 'Password (min. 10 characters)' : 'Password'}
            </label>
            <input
              id="cc-pass"
              type="password"
              className="cc-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={isClaimMode ? 10 : 1}
              required
            />
          </div>

          <button type="submit" className="cc-btn cc-btn-primary" style={{ width: '100%', height: 36 }} disabled={busy}>
            {isClaimMode ? <ShieldCheck size={15} /> : <Lock size={15} />}
            {busy ? 'Authenticating...' : isClaimMode ? 'Initialize Workspace & Sign In' : 'Sign In'}
          </button>
        </form>

        <div style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--cc-border)', fontSize: 11, color: 'var(--cc-text-3)' }}>
          Control Plane: {status.erosConfigured ? 'EROS endpoint configured' : 'Standalone workspace mode (EROS unconfigured)'}
        </div>
      </div>
    </div>
  );
}
