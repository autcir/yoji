import { useState, type FormEvent, type ReactElement } from 'react';
import { ArrowUpRight, Play, Plus, Square, Trash2 } from 'lucide-react';
import type {
  Agent,
  AgentProvider,
  AgentRun,
  AgentType,
  EngineeringVertical,
  Project,
  Repository,
  Task,
} from '../../../../shared/commandCenter';
import { api } from '../apiClient';

interface AgentsRunsViewProps {
  mode: 'agents' | 'runs';
  agents: Agent[];
  runs: AgentRun[];
  projects: Project[];
  repositories: Repository[];
  tasks: Task[];
  verticals: EngineeringVertical[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

function runStatusClass(status: string): string {
  if (status === 'succeeded' || status === 'idle' || status === 'connected') return 'ok';
  if (status === 'failed' || status === 'error') return 'danger';
  if (status === 'running') return 'accent';
  if (status === 'awaiting_approval' || status === 'queued' || status === 'stopped') return 'warn';
  return '';
}

export function AgentsRunsView({
  mode,
  agents,
  runs,
  projects,
  repositories,
  tasks,
  verticals,
  onRefresh,
  onToast,
}: AgentsRunsViewProps): ReactElement {
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [showRegister, setShowRegister] = useState(false);
  const [showDispatch, setShowDispatch] = useState(false);

  // Register agent form
  const [agentName, setAgentName] = useState('');
  const [agentProvider, setAgentProvider] = useState<AgentProvider>('openhands');
  const [agentType, setAgentType] = useState<AgentType>('coding');
  const [agentModel, setAgentModel] = useState('');
  const [agentCaps, setAgentCaps] = useState('code_edit, tests, pr_review');
  const [agentTools, setAgentTools] = useState('github.read, github.pr, tests.run');
  const [agentProjectId, setAgentProjectId] = useState('');
  const [agentVerticalIds, setAgentVerticalIds] = useState<string[]>(['v02-backend']);

  // Dispatch run form
  const [runAgentId, setRunAgentId] = useState(agents[0]?.id ?? '');
  const [runRepoId, setRunRepoId] = useState('');
  const [runTaskId, setRunTaskId] = useState('');
  const [runBranch, setRunBranch] = useState('');
  const [runSummary, setRunSummary] = useState('');
  const [busy, setBusy] = useState(false);

  function toggleVertical(id: string): void {
    setAgentVerticalIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleRegisterAgent(e: FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    try {
      const { agent } = await api.registerAgent({
        name: agentName,
        provider: agentProvider,
        type: agentType,
        model: agentModel || 'external-runtime',
        capabilities: agentCaps.split(',').map((s) => s.trim()).filter(Boolean),
        supportedTools: agentTools.split(',').map((s) => s.trim()).filter(Boolean),
        assignedVerticalIds: agentVerticalIds,
        assignedProjectId: agentProjectId || undefined,
      });
      setAgentName('');
      setAgentModel('');
      setShowRegister(false);
      setSelectedAgentId(agent.id);
      await onRefresh();
      onToast(`Registered agent ${agent.name}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to register agent');
    } finally {
      setBusy(false);
    }
  }

  async function handleDispatchRun(e: FormEvent): Promise<void> {
    e.preventDefault();
    const targetAgent = runAgentId || agents[0]?.id;
    if (!targetAgent) {
      onToast('Register an agent first');
      return;
    }
    setBusy(true);
    try {
      const { run } = await api.dispatchRun({
        agentId: targetAgent,
        repositoryId: runRepoId || undefined,
        taskId: runTaskId || undefined,
        branch: runBranch || undefined,
        summary: runSummary,
      });
      setRunSummary('');
      setShowDispatch(false);
      setSelectedRunId(run.id);
      await onRefresh();
      onToast(`Run ${run.id} recorded (${run.status})`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Run dispatch failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleStopRun(runId: string): Promise<void> {
    try {
      await api.stopRun(runId);
      await onRefresh();
      onToast(`Stopped run ${runId}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to stop run');
    }
  }

  async function handleDeleteAgent(agent: Agent): Promise<void> {
    try {
      await api.deleteAgent(agent.id);
      if (selectedAgentId === agent.id) setSelectedAgentId(null);
      await onRefresh();
      onToast(`Removed agent ${agent.name}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove agent');
    }
  }

  if (mode === 'agents') {
    const activeAgent = agents.find((a) => a.id === selectedAgentId) ?? agents[0] ?? null;
    const agentRuns = activeAgent ? runs.filter((r) => r.agentId === activeAgent.id) : [];

    return (
      <div className="cc-container">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 600 }}>Agents Registry & Supervision</div>
            <div className="cc-topbar-meta">
              Supervise external OpenHands, EROS, and MCP agents. Execution stays in external runtimes — never inside Electron.
            </div>
          </div>
          <button type="button" className="cc-btn cc-btn-primary" onClick={() => setShowRegister((v) => !v)}>
            <Plus size={14} /> Register Agent
          </button>
        </div>

        {showRegister && (
          <form className="cc-panel cc-panel-body" onSubmit={handleRegisterAgent}>
            <div className="cc-grid-2">
              <div className="cc-field">
                <label className="cc-label">Agent Name</label>
                <input className="cc-input" placeholder="OpenHands Release Engineer" value={agentName} onChange={(e) => setAgentName(e.target.value)} required />
              </div>
              <div className="cc-field">
                <label className="cc-label">Execution Provider</label>
                <select className="cc-select" value={agentProvider} onChange={(e) => setAgentProvider(e.target.value as AgentProvider)}>
                  <option value="openhands">OpenHands Agent Server (P0)</option>
                  <option value="eros">EROS Control Plane Orchestrator (P0)</option>
                  <option value="mcp">MCP Streamable HTTP (P1)</option>
                  <option value="claude_code">Claude Code (NOT IMPLEMENTED)</option>
                  <option value="codex">Codex (NOT IMPLEMENTED)</option>
                </select>
              </div>
            </div>
            <div className="cc-grid-2">
              <div className="cc-field">
                <label className="cc-label">Agent Role / Type</label>
                <select className="cc-select" value={agentType} onChange={(e) => setAgentType(e.target.value as AgentType)}>
                  <option value="coding">Coding</option>
                  <option value="devops">DevOps / Release</option>
                  <option value="review">Code Review</option>
                  <option value="mcp">MCP Tool Runner</option>
                  <option value="orchestrator">Orchestrator</option>
                </select>
              </div>
              <div className="cc-field">
                <label className="cc-label">Model Identifier</label>
                <input className="cc-input cc-mono" placeholder="Configured on runtime server" value={agentModel} onChange={(e) => setAgentModel(e.target.value)} />
              </div>
            </div>
            <div className="cc-grid-2">
              <div className="cc-field">
                <label className="cc-label">Capabilities (comma separated)</label>
                <input className="cc-input" value={agentCaps} onChange={(e) => setAgentCaps(e.target.value)} />
              </div>
              <div className="cc-field">
                <label className="cc-label">Supported Tools (comma separated)</label>
                <input className="cc-input cc-mono" value={agentTools} onChange={(e) => setAgentTools(e.target.value)} />
              </div>
            </div>
            <div className="cc-field">
              <label className="cc-label">Scoped Project (optional — leave empty for workspace access)</label>
              <select className="cc-select" value={agentProjectId} onChange={(e) => setAgentProjectId(e.target.value)}>
                <option value="">All authorized projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.key} — {p.name}</option>
                ))}
              </select>
            </div>
            <div className="cc-field">
              <label className="cc-label">Assigned Engineering Verticals (used by Central Brain auto-selection)</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                {verticals.map((v) => (
                  <label key={v.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={agentVerticalIds.includes(v.id)}
                      onChange={() => toggleVertical(v.id)}
                    />
                    <span className="cc-mono">{v.code}</span> {v.name}
                  </label>
                ))}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="submit" className="cc-btn cc-btn-primary" disabled={busy}>Register Agent</button>
              <button type="button" className="cc-btn" onClick={() => setShowRegister(false)}>Cancel</button>
            </div>
          </form>
        )}

        <div className="cc-grid-main-side">
          <div className="cc-panel">
            <div className="cc-panel-head">
              <h2 className="cc-panel-title">Registered Agents ({agents.length})</h2>
            </div>
            {agents.length === 0 ? (
              <div className="cc-empty">
                <strong>No agents registered</strong>
                Register an OpenHands, EROS, or MCP agent to track status, assigned tasks, runs, and costs.
              </div>
            ) : (
              <table className="cc-table">
                <thead>
                  <tr>
                    <th>Agent</th>
                    <th>Provider</th>
                    <th>Adapter</th>
                    <th>Status</th>
                    <th>Runs</th>
                    <th>Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {agents.map((a) => (
                    <tr
                      key={a.id}
                      onClick={() => setSelectedAgentId(a.id)}
                      style={{ cursor: 'pointer', background: activeAgent?.id === a.id ? 'var(--cc-accent-subtle)' : undefined }}
                    >
                      <td>
                        <div style={{ fontWeight: 500 }}>{a.name}</div>
                        <div className="cc-row-meta">{a.type} · {a.model}</div>
                      </td>
                      <td className="cc-mono">{a.provider}</td>
                      <td>
                        <span className={`cc-status ${runStatusClass(a.adapterStatus)}`}>
                          <span className="cc-status-dot" />
                          {a.adapterStatus.replace('_', ' ')}
                        </span>
                      </td>
                      <td>
                        <span className={`cc-status ${runStatusClass(a.status)}`}>
                          <span className="cc-status-dot" />
                          {a.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="cc-num">{a.totalRuns}</td>
                      <td className="cc-mono">${a.totalCostUsd.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="cc-panel">
            <div className="cc-panel-head">
              <h2 className="cc-panel-title">{activeAgent ? activeAgent.name : 'Agent Detail'}</h2>
              {activeAgent && (
                <button
                  type="button"
                  className="cc-btn cc-btn-sm cc-btn-danger"
                  onClick={() => void handleDeleteAgent(activeAgent)}
                  title="Remove agent"
                >
                  <Trash2 size={12} /> Remove
                </button>
              )}
            </div>
            {activeAgent ? (
              <div className="cc-panel-body">
                <div className="cc-row-meta" style={{ marginBottom: 10 }}>
                  Provider: <span className="cc-mono">{activeAgent.provider}</span> · Adapter: {activeAgent.adapterStatus} · Model: {activeAgent.model}
                </div>
                {activeAgent.adapterStatus === 'not_implemented' && (
                  <div className="cc-alert warn">
                    Adapter <strong>{activeAgent.provider}</strong> is declared as NOT IMPLEMENTED. Configure OpenHands or EROS to dispatch live runs.
                  </div>
                )}
                {activeAgent.lastError && <div className="cc-alert error">{activeAgent.lastError}</div>}
                <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 4 }}>Assigned Verticals</div>
                <div className="cc-row-meta" style={{ marginBottom: 10 }}>
                  {activeAgent.assignedVerticalIds.length > 0
                    ? activeAgent.assignedVerticalIds
                        .map((vid) => {
                          const v = verticals.find((item) => item.id === vid);
                          return v ? `${v.code} ${v.name}` : vid;
                        })
                        .join(' · ')
                    : 'None assigned (general pool)'}
                </div>
                <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 4 }}>Capabilities & Supported Tools</div>
                <div className="cc-row-meta" style={{ marginBottom: 10 }}>
                  {activeAgent.capabilities.join(' · ') || 'None specified'}
                  {activeAgent.supportedTools.length > 0 ? ` — Tools: ${activeAgent.supportedTools.join(', ')}` : ''}
                </div>
                <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 4 }}>Availability & Usage</div>
                <div className="cc-row-meta cc-mono" style={{ marginBottom: 14 }}>
                  Availability: {activeAgent.availability} · Tokens: {activeAgent.usage?.totalTokens ?? 0} · Cost: ${activeAgent.totalCostUsd.toFixed(2)}
                </div>
                <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 6 }}>Recent Runs ({agentRuns.length})</div>
                {agentRuns.length === 0 ? (
                  <div className="cc-row-meta">No runs dispatched for this agent yet.</div>
                ) : (
                  agentRuns.slice(0, 6).map((r) => (
                    <div key={r.id} style={{ padding: '6px 0', borderBottom: '1px solid var(--cc-border)', display: 'flex', justifyContent: 'space-between' }}>
                      <span><span className="cc-mono" style={{ color: 'var(--cc-text-3)', marginRight: 6 }}>{r.id}</span>{r.summary}</span>
                      <span className={`cc-status ${runStatusClass(r.status)}`}>{r.status}</span>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div className="cc-empty">Select an agent to inspect adapter state, capabilities, and execution history.</div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Runs & Execution View
  const activeRun = runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null;
  const resolveAgentName = (id: string) => agents.find((a) => a.id === id)?.name ?? id;
  const repoName = (id?: string) => (id ? repositories.find((r) => r.id === id)?.fullName ?? id : '—');
  const projectName = (id?: string) => (id ? projects.find((p) => p.id === id)?.key ?? id : '—');

  return (
    <div className="cc-container">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 600 }}>Runs & Execution Supervision</div>
          <div className="cc-topbar-meta">Inspect run status, event streams, logs, evidence, PR links, and authorized Stop/Dispatch actions</div>
        </div>
        <button type="button" className="cc-btn cc-btn-primary" onClick={() => setShowDispatch((v) => !v)}>
          <Play size={13} /> Dispatch Run
        </button>
      </div>

      {showDispatch && (
        <form className="cc-panel cc-panel-body" onSubmit={handleDispatchRun}>
          <div className="cc-grid-2">
            <div className="cc-field">
              <label className="cc-label">Target Agent</label>
              <select className="cc-select" value={runAgentId || agents[0]?.id || ''} onChange={(e) => setRunAgentId(e.target.value)} required>
                {agents.length === 0 && <option value="">Register an agent first</option>}
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>{a.name} ({a.provider} — {a.adapterStatus})</option>
                ))}
              </select>
            </div>
            <div className="cc-field">
              <label className="cc-label">Repository (optional)</label>
              <select className="cc-select" value={runRepoId} onChange={(e) => setRunRepoId(e.target.value)}>
                <option value="">None</option>
                {repositories.map((r) => (
                  <option key={r.id} value={r.id}>{r.fullName}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="cc-grid-2">
            <div className="cc-field">
              <label className="cc-label">Linked Task (optional)</label>
              <select className="cc-select" value={runTaskId} onChange={(e) => setRunTaskId(e.target.value)}>
                <option value="">None</option>
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>{t.key} — {t.title}</option>
                ))}
              </select>
            </div>
            <div className="cc-field">
              <label className="cc-label">Branch (optional)</label>
              <input className="cc-input cc-mono" placeholder="main" value={runBranch} onChange={(e) => setRunBranch(e.target.value)} />
            </div>
          </div>
          <div className="cc-field">
            <label className="cc-label">Run Objective / Instructions</label>
            <textarea className="cc-textarea" placeholder="Run integration tests and generate remediation patch proposal" value={runSummary} onChange={(e) => setRunSummary(e.target.value)} required />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="submit" className="cc-btn cc-btn-primary" disabled={busy || agents.length === 0}>Dispatch to Runtime</button>
            <button type="button" className="cc-btn" onClick={() => setShowDispatch(false)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="cc-grid-main-side">
        <div className="cc-panel">
          <div className="cc-panel-head">
            <h2 className="cc-panel-title">Execution History ({runs.length})</h2>
          </div>
          {runs.length === 0 ? (
            <div className="cc-empty">
              <strong>No runs recorded</strong>
              Dispatch a run through a configured OpenHands or EROS agent.
            </div>
          ) : (
            <table className="cc-table">
              <thead>
                <tr>
                  <th>Run ID</th>
                  <th>Objective</th>
                  <th>Agent</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => setSelectedRunId(r.id)}
                    style={{ cursor: 'pointer', background: activeRun?.id === r.id ? 'var(--cc-accent-subtle)' : undefined }}
                  >
                    <td className="cc-mono">{r.id}</td>
                    <td>
                      <div style={{ fontWeight: 500 }}>{r.summary}</div>
                      <div className="cc-row-meta">{projectName(r.projectId)} · {repoName(r.repositoryId)}{r.branch ? ` @ ${r.branch}` : ''}</div>
                    </td>
                    <td>{resolveAgentName(r.agentId)}</td>
                    <td>
                      <span className={`cc-status ${runStatusClass(r.status)}`}>
                        <span className="cc-status-dot" />
                        {r.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      {(r.status === 'running' || r.status === 'queued' || r.status === 'awaiting_approval') && (
                        <button type="button" className="cc-btn cc-btn-sm cc-btn-danger" onClick={() => void handleStopRun(r.id)}>
                          <Square size={11} /> Stop
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="cc-panel">
          <div className="cc-panel-head">
            <h2 className="cc-panel-title cc-mono">{activeRun ? activeRun.id : 'Run Inspector'}</h2>
            {activeRun?.workspaceUrl && (
              <a href={activeRun.workspaceUrl} target="_blank" rel="noopener noreferrer" className="cc-btn cc-btn-sm">
                Workspace <ArrowUpRight size={12} />
              </a>
            )}
          </div>
          {activeRun ? (
            <div className="cc-panel-body">
              <div style={{ fontWeight: 600, marginBottom: 4 }}>{activeRun.summary}</div>
              <div className="cc-row-meta" style={{ marginBottom: 12 }}>
                Provider: <span className="cc-mono">{activeRun.provider}</span> · Triggered by {activeRun.triggeredBy} · Cost ${activeRun.costUsd.toFixed(2)}
                {activeRun.durationMs !== undefined ? ` · ${(activeRun.durationMs / 1000).toFixed(1)}s` : ''}
              </div>
              <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 6 }}>Event Stream</div>
              {activeRun.events.map((ev) => (
                <div key={ev.id} style={{ padding: '6px 0', borderBottom: '1px solid var(--cc-border)' }}>
                  <div style={{ fontSize: 12, color: ev.level === 'error' ? 'var(--cc-danger)' : ev.level === 'warn' ? 'var(--cc-warn)' : 'var(--cc-text)' }}>
                    {ev.step ? `[${ev.step}] ` : ''}{ev.message}
                  </div>
                  <div className="cc-row-meta cc-mono">{new Date(ev.timestamp).toLocaleString()}</div>
                </div>
              ))}
              {activeRun.logs.length > 0 && (
                <>
                  <div style={{ fontWeight: 600, fontSize: 12, marginTop: 14, marginBottom: 6 }}>Logs</div>
                  <pre className="cc-mono" style={{ background: 'var(--cc-bg)', border: '1px solid var(--cc-border)', borderRadius: 6, padding: 10, fontSize: 11, overflowX: 'auto', margin: 0 }}>
                    {activeRun.logs.join('\n')}
                  </pre>
                </>
              )}
            </div>
          ) : (
            <div className="cc-empty">Select a run to inspect its event timeline, logs, and runtime links.</div>
          )}
        </div>
      </div>
    </div>
  );
}
