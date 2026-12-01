import type { ReactElement } from 'react';
import { ArrowUpRight, CheckCircle2, XCircle, AlertTriangle, RefreshCw } from 'lucide-react';
import type { OverviewSummary } from '../../../../shared/commandCenter';

interface OverviewViewProps {
  overview: OverviewSummary | null;
  loading: boolean;
  onRefresh: () => void;
  onNavigate: (view: string) => void;
  onQuickAction: (kind: 'project' | 'repo' | 'task' | 'approval' | 'incident') => void;
}

function statusClass(status: string): string {
  if (status === 'connected' || status === 'succeeded' || status === 'success' || status === 'approved') return 'ok';
  if (status === 'failed' || status === 'failure' || status === 'error' || status === 'sev1' || status === 'sev2') return 'danger';
  if (status === 'running' || status === 'in_progress') return 'accent';
  if (status === 'awaiting_approval' || status === 'pending' || status === 'warning') return 'warn';
  return '';
}

export function OverviewView({ overview, loading, onRefresh, onNavigate, onQuickAction }: OverviewViewProps): ReactElement {
  if (loading && !overview) {
    return (
      <div className="cc-panel">
        <div className="cc-empty">Loading live operational telemetry...</div>
      </div>
    );
  }

  const c = overview?.counts ?? {
    activeProjects: 0,
    connectedRepositories: 0,
    openTasks: 0,
    blockedTasks: 0,
    activeRuns: 0,
    failedRuns: 0,
    pendingApprovals: 0,
    openPullRequests: 0,
    failedWorkflows: 0,
    activeIncidents: 0,
    unreadNotifications: 0,
  };

  return (
    <div className="cc-container">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 600, letterSpacing: '-0.02em' }}>Operational Command Overview</div>
          <div className="cc-topbar-meta">
            Real-time state from connected GitHub repositories, agent supervision ledger, approvals queue, and incident log.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="cc-btn" onClick={onRefresh}>
            <RefreshCw size={13} /> Refresh
          </button>
          <button type="button" className="cc-btn cc-btn-primary" onClick={() => onQuickAction('repo')}>
            Connect GitHub Repo
          </button>
        </div>
      </div>

      {/* Primary KPI Strip */}
      <div className="cc-kpi-row">
        <div className="cc-kpi" onClick={() => onNavigate('projects')} style={{ cursor: 'pointer' }}>
          <span className="cc-kpi-label">Active Projects</span>
          <span className="cc-kpi-value">{c.activeProjects}</span>
          <span className="cc-kpi-sub">{c.connectedRepositories} repos linked</span>
        </div>
        <div className="cc-kpi" onClick={() => onNavigate('tasks')} style={{ cursor: 'pointer' }}>
          <span className="cc-kpi-label">Open Tasks</span>
          <span className="cc-kpi-value">{c.openTasks}</span>
          <span className="cc-kpi-sub" style={{ color: c.blockedTasks > 0 ? 'var(--cc-warn)' : undefined }}>
            {c.blockedTasks} blocked
          </span>
        </div>
        <div className="cc-kpi" onClick={() => onNavigate('runs')} style={{ cursor: 'pointer' }}>
          <span className="cc-kpi-label">Agent Runs</span>
          <span className="cc-kpi-value">{c.activeRuns}</span>
          <span className="cc-kpi-sub" style={{ color: c.failedRuns > 0 ? 'var(--cc-danger)' : undefined }}>
            {c.failedRuns} failed
          </span>
        </div>
        <div className="cc-kpi" onClick={() => onNavigate('repositories')} style={{ cursor: 'pointer' }}>
          <span className="cc-kpi-label">PRs to Review</span>
          <span className="cc-kpi-value">{c.openPullRequests}</span>
          <span className="cc-kpi-sub" style={{ color: c.failedWorkflows > 0 ? 'var(--cc-danger)' : undefined }}>
            {c.failedWorkflows} CI failures
          </span>
        </div>
        <div className="cc-kpi" onClick={() => onNavigate('approvals')} style={{ cursor: 'pointer' }}>
          <span className="cc-kpi-label">Pending Approvals</span>
          <span className="cc-kpi-value" style={{ color: c.pendingApprovals > 0 ? 'var(--cc-warn)' : undefined }}>
            {c.pendingApprovals}
          </span>
          <span className="cc-kpi-sub">Human sign-off required</span>
        </div>
        <div className="cc-kpi" onClick={() => onNavigate('approvals')} style={{ cursor: 'pointer' }}>
          <span className="cc-kpi-label">Active Incidents</span>
          <span className="cc-kpi-value" style={{ color: c.activeIncidents > 0 ? 'var(--cc-danger)' : undefined }}>
            {c.activeIncidents}
          </span>
          <span className="cc-kpi-sub">{c.unreadNotifications} unread alerts</span>
        </div>
      </div>

      {/* Integration Health Bar */}
      <div className="cc-panel">
        <div className="cc-panel-head">
          <div>
            <h2 className="cc-panel-title">Control Plane & Integration Health</h2>
            <span className="cc-panel-sub">Verified server-side connector statuses — no simulated telemetry</span>
          </div>
          <button type="button" className="cc-btn cc-btn-sm" onClick={() => onNavigate('governance')}>
            Configure Integrations
          </button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}>
          {(overview?.integrations ?? []).map((item) => (
            <div
              key={item.id}
              style={{
                padding: '11px 14px',
                borderRight: '1px solid var(--cc-border)',
                borderBottom: '1px solid var(--cc-border)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span style={{ fontWeight: 500, fontSize: 12 }}>{item.name}</span>
                <span className="cc-mono" style={{ fontSize: 11, color: 'var(--cc-text-3)' }}>{item.tier}</span>
              </div>
              <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span className={`cc-status ${statusClass(item.status)}`}>
                  <span className="cc-status-dot" />
                  {item.status.replace('_', ' ')}
                </span>
                {item.lastLatencyMs !== undefined && (
                  <span className="cc-mono" style={{ fontSize: 11, color: 'var(--cc-text-3)' }}>
                    {item.lastLatencyMs}ms
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Attention Queue: Approvals & Incidents */}
      <div className="cc-grid-2">
        <div className="cc-panel">
          <div className="cc-panel-head">
            <div>
              <h2 className="cc-panel-title">Human Approvals Queue</h2>
              <span className="cc-panel-sub">Decisions awaiting authorized RBAC sign-off</span>
            </div>
            <button type="button" className="cc-btn cc-btn-sm" onClick={() => onNavigate('approvals')}>
              Open Queue
            </button>
          </div>
          {overview && overview.pendingApprovals.length > 0 ? (
            <div className="cc-row-list">
              {overview.pendingApprovals.map((apr) => (
                <div className="cc-row-item" key={apr.id}>
                  <div>
                    <div className="cc-row-title">{apr.title}</div>
                    <div className="cc-row-meta">
                      {apr.type.replace('_', ' ')} · {apr.resource} · requested by {apr.requesterName}
                    </div>
                  </div>
                  <span className={`cc-status ${apr.riskLevel === 'critical' || apr.riskLevel === 'high' ? 'danger' : 'warn'}`}>
                    <span className="cc-status-dot" />
                    {apr.riskLevel}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="cc-empty">
              <strong>No pending approvals</strong>
              Plans, deployments, and critical changes requiring review will appear here.
            </div>
          )}
        </div>

        <div className="cc-panel">
          <div className="cc-panel-head">
            <div>
              <h2 className="cc-panel-title">Active Incidents & Blocked Work</h2>
              <span className="cc-panel-sub">Operational issues and blocked engineering tasks</span>
            </div>
            <button type="button" className="cc-btn cc-btn-sm" onClick={() => onQuickAction('incident')}>
              Declare Incident
            </button>
          </div>
          {overview && (overview.activeIncidents.length > 0 || overview.blockedTasks.length > 0) ? (
            <div className="cc-row-list">
              {overview.activeIncidents.map((inc) => (
                <div className="cc-row-item" key={inc.id}>
                  <div>
                    <div className="cc-row-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <AlertTriangle size={13} color="var(--cc-danger)" />
                      <span className="cc-mono">{inc.severity.toUpperCase()}</span>
                      <span>{inc.title}</span>
                    </div>
                    <div className="cc-row-meta">{inc.status} · {inc.impact || inc.summary || 'No impact statement yet'}</div>
                  </div>
                </div>
              ))}
              {overview.blockedTasks.map((task) => (
                <div className="cc-row-item" key={task.id}>
                  <div>
                    <div className="cc-row-title">
                      <span className="cc-mono" style={{ color: 'var(--cc-text-3)', marginRight: 6 }}>{task.key}</span>
                      {task.title}
                    </div>
                    <div className="cc-row-meta">
                      Blocked{task.blockedBy ? ` by ${task.blockedBy}` : ''}{task.blockedReason ? ` · ${task.blockedReason}` : ''}
                    </div>
                  </div>
                  <span className="cc-status warn">
                    <span className="cc-status-dot" />
                    blocked
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="cc-empty">
              <strong>No active incidents or blocked tasks</strong>
              All tracked operations are clear.
            </div>
          )}
        </div>
      </div>

      {/* Live GitHub Pull Requests & CI/CD Workflows */}
      <div className="cc-grid-2">
        <div className="cc-panel">
          <div className="cc-panel-head">
            <div>
              <h2 className="cc-panel-title">Pull Requests Requiring Review</h2>
              <span className="cc-panel-sub">Live open PRs synced from connected GitHub repositories</span>
            </div>
            <button type="button" className="cc-btn cc-btn-sm" onClick={() => onNavigate('repositories')}>
              Repositories
            </button>
          </div>
          {overview && overview.openPullRequests.length > 0 ? (
            <div className="cc-row-list">
              {overview.openPullRequests.map((pr) => (
                <div className="cc-row-item" key={`${pr.repositoryId}-${pr.number}`}>
                  <div>
                    <div className="cc-row-title">
                      <a href={pr.url} target="_blank" rel="noopener noreferrer" className="cc-link">
                        #{pr.number} {pr.title} <ArrowUpRight size={12} style={{ verticalAlign: 'middle' }} />
                      </a>
                    </div>
                    <div className="cc-row-meta">
                      <span className="cc-mono">{pr.repoFullName}</span> · {pr.headRef} → {pr.baseRef} · by {pr.author}
                      {pr.draft ? ' · Draft' : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="cc-empty">
              <strong>No open pull requests synced</strong>
              Connect a GitHub repository (e.g. <span className="cc-mono">owner/repo</span>) to pull live PRs.
            </div>
          )}
        </div>

        <div className="cc-panel">
          <div className="cc-panel-head">
            <div>
              <h2 className="cc-panel-title">Deployments & CI/CD Workflows</h2>
              <span className="cc-panel-sub">Live GitHub Actions workflow runs across connected repos</span>
            </div>
          </div>
          {overview && overview.recentDeployments.length > 0 ? (
            <div className="cc-row-list">
              {overview.recentDeployments.map((wf) => (
                <div className="cc-row-item" key={`${wf.repositoryId}-${wf.id}`}>
                  <div>
                    <div className="cc-row-title">
                      <a href={wf.url} target="_blank" rel="noopener noreferrer" className="cc-link">
                        {wf.name}
                      </a>
                    </div>
                    <div className="cc-row-meta">
                      <span className="cc-mono">{wf.repoFullName}</span> · {wf.branch} · <span className="cc-mono">{wf.commitSha}</span>
                    </div>
                  </div>
                  <span className={`cc-status ${statusClass(wf.conclusion || wf.status)}`}>
                    {wf.conclusion === 'success' ? <CheckCircle2 size={13} /> : wf.conclusion === 'failure' ? <XCircle size={13} /> : <span className="cc-status-dot" />}
                    {wf.conclusion || wf.status}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="cc-empty">
              <strong>No CI/CD runs synced yet</strong>
              Workflow status appears automatically once repositories are connected and synced.
            </div>
          )}
        </div>
      </div>

      {/* Recent Runs & Immutable Audit Trail */}
      <div className="cc-grid-2">
        <div className="cc-panel">
          <div className="cc-panel-head">
            <div>
              <h2 className="cc-panel-title">Recent Agent Runs</h2>
              <span className="cc-panel-sub">External execution ledger (OpenHands / EROS)</span>
            </div>
            <button type="button" className="cc-btn cc-btn-sm" onClick={() => onNavigate('runs')}>
              All Runs
            </button>
          </div>
          {overview && overview.recentRuns.length > 0 ? (
            <div className="cc-row-list">
              {overview.recentRuns.map((run) => (
                <div className="cc-row-item" key={run.id}>
                  <div>
                    <div className="cc-row-title">
                      <span className="cc-mono" style={{ color: 'var(--cc-text-3)', marginRight: 6 }}>{run.id}</span>
                      {run.summary}
                    </div>
                    <div className="cc-row-meta">
                      {run.provider} · triggered by {run.triggeredBy} · {new Date(run.startedAt).toLocaleString()}
                    </div>
                  </div>
                  <span className={`cc-status ${statusClass(run.status)}`}>
                    <span className="cc-status-dot" />
                    {run.status.replace('_', ' ')}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="cc-empty">
              <strong>No agent runs recorded</strong>
              Register an agent and dispatch a run via OpenHands or EROS.
            </div>
          )}
        </div>

        <div className="cc-panel">
          <div className="cc-panel-head">
            <div>
              <h2 className="cc-panel-title">Recent Audit Activity</h2>
              <span className="cc-panel-sub">Append-only governance log</span>
            </div>
            <button type="button" className="cc-btn cc-btn-sm" onClick={() => onNavigate('governance')}>
              Full Audit Log
            </button>
          </div>
          {overview && overview.recentAudit.length > 0 ? (
            <div className="cc-row-list">
              {overview.recentAudit.slice(0, 6).map((ev) => (
                <div className="cc-row-item" key={ev.id}>
                  <div>
                    <div className="cc-row-title">
                      <span className="cc-mono" style={{ fontSize: 12 }}>{ev.action}</span> · {ev.actorEmail}
                    </div>
                    <div className="cc-row-meta">{ev.details}</div>
                  </div>
                  <span className={`cc-status ${ev.outcome === 'success' ? 'ok' : 'danger'}`}>
                    <span className="cc-status-dot" />
                    {ev.outcome}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="cc-empty">
              <strong>No audit events yet</strong>
              Workspace actions will be logged immutably here.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
