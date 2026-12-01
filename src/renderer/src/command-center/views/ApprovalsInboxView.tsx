import { useState, type FormEvent, type ReactElement } from 'react';
import { AlertTriangle, Check, Plus, X, CheckCheck, Archive } from 'lucide-react';
import type {
  Approval,
  ApprovalType,
  Incident,
  IncidentSeverity,
  IncidentStatus,
  Project,
  RiskLevel,
  TeamNotification,
  UserPublic,
} from '../../../../shared/commandCenter';
import { api } from '../apiClient';

interface ApprovalsInboxViewProps {
  mode: 'approvals' | 'inbox';
  approvals: Approval[];
  incidents: Incident[];
  notifications: TeamNotification[];
  projects: Project[];
  currentUser: UserPublic;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

const CAN_DECIDE_ROLES = new Set(['owner', 'admin', 'tech_lead', 'devops', 'reviewer']);

export function ApprovalsInboxView({
  mode,
  approvals,
  incidents,
  notifications,
  projects,
  currentUser,
  onRefresh,
  onToast,
}: ApprovalsInboxViewProps): ReactElement {
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [showReqForm, setShowReqForm] = useState(false);
  const [showIncForm, setShowIncForm] = useState(false);

  // Approval request state
  const [aprTitle, setAprTitle] = useState('');
  const [aprType, setAprType] = useState<ApprovalType>('deployment');
  const [aprResource, setAprResource] = useState('');
  const [aprRisk, setAprRisk] = useState<RiskLevel>('high');
  const [aprContext, setAprContext] = useState('');
  const [aprRationale, setAprRationale] = useState('');

  // Incident state
  const [incTitle, setIncTitle] = useState('');
  const [incSeverity, setIncSeverity] = useState<IncidentSeverity>('sev2');
  const [incImpact, setIncImpact] = useState('');
  const [incSummary, setIncSummary] = useState('');

  // Inbox filter
  const [inboxFilter, setInboxFilter] = useState<'unread' | 'assigned' | 'critical' | 'all' | 'archived'>('unread');
  const [inboxProject, setInboxProject] = useState('all');
  const [busy, setBusy] = useState(false);

  const canDecide = CAN_DECIDE_ROLES.has(currentUser.role);

  async function handleCreateApproval(e: FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    try {
      await api.createApproval({
        title: aprTitle,
        type: aprType,
        resource: aprResource,
        riskLevel: aprRisk,
        context: aprContext,
        rationale: aprRationale,
      });
      setAprTitle('');
      setAprResource('');
      setAprContext('');
      setAprRationale('');
      setShowReqForm(false);
      await onRefresh();
      onToast('Approval request submitted');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to request approval');
    } finally {
      setBusy(false);
    }
  }

  async function handleDecide(id: string, decision: 'approved' | 'rejected'): Promise<void> {
    try {
      await api.decideApproval(id, { decision, note: decisionNotes[id] || undefined });
      await onRefresh();
      onToast(`Approval ${decision}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Decision rejected by server');
    }
  }

  async function handleDeclareIncident(e: FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    try {
      await api.createIncident({
        title: incTitle,
        severity: incSeverity,
        impact: incImpact,
        summary: incSummary,
      });
      setIncTitle('');
      setIncImpact('');
      setIncSummary('');
      setShowIncForm(false);
      await onRefresh();
      onToast('Incident declared');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to declare incident');
    } finally {
      setBusy(false);
    }
  }

  async function handleIncidentStatus(id: string, status: IncidentStatus): Promise<void> {
    try {
      await api.updateIncident(id, { status });
      await onRefresh();
      onToast(`Incident marked ${status}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update incident');
    }
  }

  if (mode === 'approvals') {
    return (
      <div className="cc-container">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 600 }}>Approvals & Active Incidents</div>
            <div className="cc-topbar-meta">
              Backend-authorized human decisions (your role: <span className="cc-mono">{currentUser.role}</span> · {canDecide ? 'authorized to decide' : 'request-only'})
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="cc-btn" onClick={() => setShowIncForm((v) => !v)}>
              <AlertTriangle size={13} /> Declare Incident
            </button>
            <button type="button" className="cc-btn cc-btn-primary" onClick={() => setShowReqForm((v) => !v)}>
              <Plus size={14} /> Request Approval
            </button>
          </div>
        </div>

        {showReqForm && (
          <form className="cc-panel cc-panel-body" onSubmit={handleCreateApproval}>
            <div className="cc-grid-2">
              <div className="cc-field">
                <label className="cc-label">Approval Title</label>
                <input className="cc-input" placeholder="Promote EROS API v1.8 to production" value={aprTitle} onChange={(e) => setAprTitle(e.target.value)} required />
              </div>
              <div className="cc-field">
                <label className="cc-label">Target Resource / Scope</label>
                <input className="cc-input cc-mono" placeholder="autcir/eros-control-plane@main" value={aprResource} onChange={(e) => setAprResource(e.target.value)} required />
              </div>
            </div>
            <div className="cc-grid-2">
              <div className="cc-field">
                <label className="cc-label">Decision Type</label>
                <select className="cc-select" value={aprType} onChange={(e) => setAprType(e.target.value as ApprovalType)}>
                  <option value="plan">Execution Plan</option>
                  <option value="pull_request">Pull Request Merge</option>
                  <option value="critical_file_edit">Critical File Edit</option>
                  <option value="deployment">Production Deployment</option>
                  <option value="access_change">Access / RBAC Change</option>
                  <option value="policy_change">Policy Change</option>
                </select>
              </div>
              <div className="cc-field">
                <label className="cc-label">Risk Level</label>
                <select className="cc-select" value={aprRisk} onChange={(e) => setAprRisk(e.target.value as RiskLevel)}>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </div>
            </div>
            <div className="cc-grid-2">
              <div className="cc-field">
                <label className="cc-label">Technical Context</label>
                <textarea className="cc-textarea" value={aprContext} onChange={(e) => setAprContext(e.target.value)} placeholder="Diff summary, affected services, and verification runs" />
              </div>
              <div className="cc-field">
                <label className="cc-label">Rationale & Rollback Plan</label>
                <textarea className="cc-textarea" value={aprRationale} onChange={(e) => setAprRationale(e.target.value)} placeholder="Why this change is safe and how to roll back" />
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="submit" className="cc-btn cc-btn-primary" disabled={busy}>Submit Request</button>
              <button type="button" className="cc-btn" onClick={() => setShowReqForm(false)}>Cancel</button>
            </div>
          </form>
        )}

        {showIncForm && (
          <form className="cc-panel cc-panel-body" onSubmit={handleDeclareIncident}>
            <div className="cc-grid-2">
              <div className="cc-field">
                <label className="cc-label">Incident Title</label>
                <input className="cc-input" placeholder="Elevated 5xx error rate on EROS gateway" value={incTitle} onChange={(e) => setIncTitle(e.target.value)} required />
              </div>
              <div className="cc-field">
                <label className="cc-label">Severity</label>
                <select className="cc-select" value={incSeverity} onChange={(e) => setIncSeverity(e.target.value as IncidentSeverity)}>
                  <option value="sev1">SEV-1 (Critical Outage)</option>
                  <option value="sev2">SEV-2 (Major Degradation)</option>
                  <option value="sev3">SEV-3 (Minor Impact)</option>
                  <option value="sev4">SEV-4 (Low / Tracking)</option>
                </select>
              </div>
            </div>
            <div className="cc-grid-2">
              <div className="cc-field">
                <label className="cc-label">Customer / Service Impact</label>
                <input className="cc-input" value={incImpact} onChange={(e) => setIncImpact(e.target.value)} placeholder="Deployment webhooks delayed" />
              </div>
              <div className="cc-field">
                <label className="cc-label">Initial Summary</label>
                <input className="cc-input" value={incSummary} onChange={(e) => setIncSummary(e.target.value)} placeholder="Observed during rollout" />
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="submit" className="cc-btn cc-btn-danger" disabled={busy}>Declare Incident</button>
              <button type="button" className="cc-btn" onClick={() => setShowIncForm(false)}>Cancel</button>
            </div>
          </form>
        )}

        <div className="cc-panel">
          <div className="cc-panel-head">
            <h2 className="cc-panel-title">Human Approvals ({approvals.length})</h2>
          </div>
          {approvals.length === 0 ? (
            <div className="cc-empty">
              <strong>No approval requests</strong>
              Deployment gates, critical edits, and agent plan approvals will be routed here.
            </div>
          ) : (
            <div className="cc-row-list">
              {approvals.map((apr) => (
                <div className="cc-row-item" key={apr.id} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                    <div>
                      <div className="cc-row-title">{apr.title}</div>
                      <div className="cc-row-meta">
                        {apr.type.replace('_', ' ')} · <span className="cc-mono">{apr.resource}</span> · requested by {apr.requesterName} ({apr.requesterType}) · {new Date(apr.createdAt).toLocaleString()}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                      <span className={`cc-status ${apr.riskLevel === 'critical' || apr.riskLevel === 'high' ? 'danger' : 'warn'}`}>
                        <span className="cc-status-dot" />
                        {apr.riskLevel} risk
                      </span>
                      <span className={`cc-status ${apr.status === 'approved' ? 'ok' : apr.status === 'rejected' ? 'danger' : 'warn'}`}>
                        <span className="cc-status-dot" />
                        {apr.status}
                      </span>
                    </div>
                  </div>
                  {(apr.context || apr.rationale) && (
                    <div style={{ fontSize: 12, color: 'var(--cc-text-2)' }}>
                      {apr.context && <div><strong>Context:</strong> {apr.context}</div>}
                      {apr.rationale && <div><strong>Rationale:</strong> {apr.rationale}</div>}
                    </div>
                  )}
                  {apr.status === 'pending' ? (
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <input
                        className="cc-input"
                        style={{ maxWidth: 340 }}
                        placeholder="Optional decision rationale / audit note"
                        value={decisionNotes[apr.id] ?? ''}
                        onChange={(e) => setDecisionNotes((m) => ({ ...m, [apr.id]: e.target.value }))}
                      />
                      <button type="button" className="cc-btn cc-btn-ok cc-btn-sm" onClick={() => void handleDecide(apr.id, 'approved')}>
                        <Check size={13} /> Approve
                      </button>
                      <button type="button" className="cc-btn cc-btn-danger cc-btn-sm" onClick={() => void handleDecide(apr.id, 'rejected')}>
                        <X size={13} /> Reject
                      </button>
                    </div>
                  ) : (
                    <div className="cc-row-meta">
                      Decided by {apr.decidedByName} at {apr.decidedAt ? new Date(apr.decidedAt).toLocaleString() : ''}
                      {apr.decisionNote ? ` · Note: ${apr.decisionNote}` : ''}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="cc-panel">
          <div className="cc-panel-head">
            <h2 className="cc-panel-title">Incidents ({incidents.length})</h2>
          </div>
          {incidents.length === 0 ? (
            <div className="cc-empty">No incidents recorded.</div>
          ) : (
            <div className="cc-row-list">
              {incidents.map((inc) => (
                <div className="cc-row-item" key={inc.id}>
                  <div>
                    <div className="cc-row-title">
                      <span className="cc-mono" style={{ color: 'var(--cc-danger)', marginRight: 8 }}>{inc.severity.toUpperCase()}</span>
                      {inc.title}
                    </div>
                    <div className="cc-row-meta">
                      {inc.impact || inc.summary || 'No impact details'} · Opened {new Date(inc.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <select
                    className="cc-select"
                    style={{ width: 145 }}
                    value={inc.status}
                    onChange={(e) => void handleIncidentStatus(inc.id, e.target.value as IncidentStatus)}
                  >
                    <option value="open">Open</option>
                    <option value="investigating">Investigating</option>
                    <option value="mitigated">Mitigated</option>
                    <option value="resolved">Resolved</option>
                  </select>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Team Inbox & Notifications
  const filteredNotifs = notifications.filter((n) => {
    if (inboxProject !== 'all' && n.projectId !== inboxProject) return false;
    if (inboxFilter === 'archived') return n.archived;
    if (n.archived) return false;
    if (inboxFilter === 'unread') return !n.read;
    if (inboxFilter === 'assigned') return n.assignedUserId === currentUser.id;
    if (inboxFilter === 'critical') return n.severity === 'critical';
    return true;
  });

  async function markNotif(id: string, patch: { read?: boolean; archived?: boolean }): Promise<void> {
    await api.updateNotification(id, patch);
    await onRefresh();
  }

  async function markAllRead(): Promise<void> {
    await api.markAllNotificationsRead();
    await onRefresh();
    onToast('All notifications marked read');
  }

  return (
    <div className="cc-container">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 600 }}>Team Inbox & Operational Alerts</div>
          <div className="cc-topbar-meta">Events from GitHub, CI/CD failures, agent runs, approvals, and incidents</div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <select className="cc-select" style={{ width: 165 }} value={inboxProject} onChange={(e) => setInboxProject(e.target.value)}>
            <option value="all">All Projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.key} — {p.name}</option>
            ))}
          </select>
          <button type="button" className="cc-btn" onClick={() => void markAllRead()}>
            <CheckCheck size={13} /> Mark All Read
          </button>
        </div>
      </div>

      <div className="cc-tabs">
        {(
          [
            ['unread', 'Unread'],
            ['assigned', 'Assigned to Me'],
            ['critical', 'Critical'],
            ['all', 'All Active'],
            ['archived', 'Archived'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" className={`cc-tab ${inboxFilter === id ? 'active' : ''}`} onClick={() => setInboxFilter(id)}>
            {label}
          </button>
        ))}
      </div>

      <div className="cc-panel">
        {filteredNotifs.length === 0 ? (
          <div className="cc-empty">
            <strong>Inbox is clear</strong>
            No notifications match this filter.
          </div>
        ) : (
          <div className="cc-row-list">
            {filteredNotifs.map((n) => (
              <div className="cc-row-item" key={n.id}>
                <div>
                  <div className="cc-row-title" style={{ fontWeight: n.read ? 400 : 600 }}>
                    {n.title}
                  </div>
                  <div className="cc-row-meta">
                    <span className="cc-mono">{n.source}</span> · {n.severity} · {n.body} · {new Date(n.createdAt).toLocaleString()}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  {!n.read && (
                    <button type="button" className="cc-btn cc-btn-sm" onClick={() => void markNotif(n.id, { read: true })}>
                      Read
                    </button>
                  )}
                  <button
                    type="button"
                    className="cc-btn cc-btn-sm cc-btn-ghost"
                    onClick={() => void markNotif(n.id, { archived: !n.archived })}
                    title={n.archived ? 'Unarchive' : 'Archive'}
                  >
                    <Archive size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
