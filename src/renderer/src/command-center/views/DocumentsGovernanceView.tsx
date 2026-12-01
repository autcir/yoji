import { useState, type FormEvent, type ReactElement } from 'react';
import { CheckCircle2, Plus, RefreshCw, Shield, Trash2, Unplug, Save } from 'lucide-react';
import type {
  AuditEvent,
  AuditVerifyResult,
  BudgetLimit,
  DocumentCategory,
  DocumentSourceOfTruth,
  EngineeringVertical,
  GovernancePolicy,
  IntegrationId,
  IntegrationPublic,
  KnowledgeDocument,
  MemoryEntry,
  MemoryStatus,
  MemoryType,
  ModelRoute,
  ModelRouteProvider,
  ModelRouteResolution,
  Project,
  Repository,
  Role,
  UserPublic,
} from '../../../../shared/commandCenter';
import { api } from '../apiClient';
import { MarkdownView } from '../MarkdownView';

interface DocumentsGovernanceViewProps {
  mode: 'documents' | 'governance';
  documents: KnowledgeDocument[];
  memoryEntries: MemoryEntry[];
  verticals: EngineeringVertical[];
  modelRoutes: ModelRoute[];
  projects: Project[];
  repositories: Repository[];
  members: UserPublic[];
  integrations: IntegrationPublic[];
  policies: GovernancePolicy[];
  budgets: BudgetLimit[];
  auditLogs: AuditEvent[];
  currentUser: UserPublic;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

const ROLES: Role[] = ['owner', 'admin', 'tech_lead', 'developer', 'devops', 'reviewer', 'observer'];
const MEMORY_TYPES: MemoryType[] = [
  'organization',
  'project',
  'repository',
  'architecture',
  'engineering_decision',
  'technical_debt',
  'agent',
  'run_history',
  'operational_knowledge',
  'user_preference',
];

export function DocumentsGovernanceView({
  mode,
  documents,
  memoryEntries,
  verticals,
  modelRoutes,
  projects,
  repositories,
  members,
  integrations,
  policies,
  budgets,
  auditLogs,
  currentUser,
  onRefresh,
  onToast,
}: DocumentsGovernanceViewProps): ReactElement {
  // Knowledge sub-tab (Documents vs Central Brain Memory)
  const [knowledgeTab, setKnowledgeTab] = useState<'docs' | 'memory'>('docs');

  // Documents state
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [showNewDoc, setShowNewDoc] = useState(false);
  const [docTitle, setDocTitle] = useState('');
  const [docCategory, setDocCategory] = useState<DocumentCategory>('adr');
  const [docSource, setDocSource] = useState<DocumentSourceOfTruth>('repository');
  const [docSourceUrl, setDocSourceUrl] = useState('');
  const [docProjectId, setDocProjectId] = useState('');
  const [docRepoId, setDocRepoId] = useState('');
  const [docContent, setDocContent] = useState('# Context\n\n## Decision\n\n## Consequences\n');
  const [editDraft, setEditDraft] = useState<string | null>(null);

  // Central Brain Memory state
  const [showNewMem, setShowNewMem] = useState(false);
  const [memTypeFilter, setMemTypeFilter] = useState<string>('');
  const [memTitle, setMemTitle] = useState('');
  const [memType, setMemType] = useState<MemoryType>('engineering_decision');
  const [memStatus, setMemStatus] = useState<MemoryStatus>('active');
  const [memProjectId, setMemProjectId] = useState('');
  const [memVerticalId, setMemVerticalId] = useState('');
  const [memSource, setMemSource] = useState('');
  const [memContent, setMemContent] = useState('');
  const [supersedeId, setSupersedeId] = useState<string | null>(null);
  const [supersedeContent, setSupersedeContent] = useState('');

  // Governance tabs
  const [govTab, setGovTab] = useState<'integrations' | 'team' | 'router' | 'policies' | 'audit'>('integrations');
  const [intEdits, setIntEdits] = useState<Record<string, { endpointUrl: string; secret: string }>>({});
  const [testingInt, setTestingInt] = useState<string | null>(null);

  // Model Router form
  const [rtName, setRtName] = useState('');
  const [rtProvider, setRtProvider] = useState<ModelRouteProvider>('openhands');
  const [rtModelId, setRtModelId] = useState('');
  const [rtComplexity, setRtComplexity] = useState<'any' | 'low' | 'medium' | 'high'>('any');
  const [rtCostTier, setRtCostTier] = useState<'low' | 'medium' | 'high'>('medium');
  const [rtLatencyTier, setRtLatencyTier] = useState<'fast' | 'balanced' | 'deep'>('balanced');
  const [rtConfigured, setRtConfigured] = useState(true);
  const [rtFallbackId, setRtFallbackId] = useState('');
  const [rtResolution, setRtResolution] = useState<ModelRouteResolution | null>(null);

  // Add Member
  const [memName, setMemName] = useState('');
  const [memEmail, setMemEmail] = useState('');
  const [memPass, setMemPass] = useState('');
  const [memRole, setMemRole] = useState<Role>('developer');

  // Add Budget
  const [bdgScope, setBdgScope] = useState<'organization' | 'project' | 'agent'>('organization');
  const [bdgName, setBdgName] = useState('');
  const [bdgLimit, setBdgLimit] = useState('500');
  const [busy, setBusy] = useState(false);
  const [auditVerify, setAuditVerify] = useState<AuditVerifyResult | null>(null);

  async function handleCreateDoc(e: FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    try {
      const { document } = await api.createDocument({
        title: docTitle,
        category: docCategory,
        sourceOfTruth: docSource,
        sourceUrl: docSourceUrl || undefined,
        projectId: docProjectId || undefined,
        repositoryId: docRepoId || undefined,
        contentMarkdown: docContent,
      });
      setDocTitle('');
      setShowNewDoc(false);
      setSelectedDocId(document.id);
      setEditDraft(null);
      await onRefresh();
      onToast(`Saved document "${document.title}"`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create document');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveDoc(doc: KnowledgeDocument): Promise<void> {
    if (editDraft === null) return;
    try {
      await api.updateDocument(doc.id, { contentMarkdown: editDraft });
      setEditDraft(null);
      await onRefresh();
      onToast('Document updated');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save document');
    }
  }

  async function handleDeleteDoc(doc: KnowledgeDocument): Promise<void> {
    try {
      await api.deleteDocument(doc.id);
      if (selectedDocId === doc.id) setSelectedDocId(null);
      setEditDraft(null);
      await onRefresh();
      onToast(`Deleted document "${doc.title}"`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete document');
    }
  }

  async function handleCreateMemory(e: FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    try {
      const { entry } = await api.createMemoryEntry({
        title: memTitle,
        type: memType,
        status: memStatus,
        projectId: memProjectId || undefined,
        verticalId: memVerticalId || undefined,
        source: memSource || `manual:${currentUser.email}`,
        content: memContent,
      });
      setMemTitle('');
      setMemContent('');
      setMemSource('');
      setShowNewMem(false);
      await onRefresh();
      onToast(`Recorded ${entry.type} memory "${entry.title}"`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create memory entry');
    } finally {
      setBusy(false);
    }
  }

  async function handleSupersedeMemory(entry: MemoryEntry): Promise<void> {
    if (!supersedeContent.trim()) return;
    setBusy(true);
    try {
      const res = await api.updateMemoryEntry(entry.id, {
        content: supersedeContent,
        supersede: true,
        status: 'approved_decision',
      });
      setSupersedeId(null);
      setSupersedeContent('');
      await onRefresh();
      onToast(`Created version v${res.entry.version} superseding ${entry.id}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to supersede memory');
    } finally {
      setBusy(false);
    }
  }

  async function handleInvalidateMemory(entry: MemoryEntry): Promise<void> {
    try {
      await api.invalidateMemoryEntry(entry.id, `Marked obsolete by ${currentUser.email}`);
      await onRefresh();
      onToast(`Invalidated memory "${entry.title}"`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to invalidate memory');
    }
  }

  if (mode === 'documents') {
    const activeDoc = documents.find((d) => d.id === selectedDocId) ?? documents[0] ?? null;
    const visibleMemories = memoryEntries.filter((m) => !memTypeFilter || m.type === memTypeFilter);

    return (
      <div className="cc-container">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 600 }}>Knowledge & Central Brain Memory</div>
            <div className="cc-topbar-meta">
              Engineering documents (ADRs, runbooks) and structured versioned Brain Memory with provenance & zero cross-project leakage
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div className="cc-tabs">
              <button type="button" className={`cc-tab ${knowledgeTab === 'docs' ? 'active' : ''}`} onClick={() => setKnowledgeTab('docs')}>
                Documents ({documents.length})
              </button>
              <button type="button" className={`cc-tab ${knowledgeTab === 'memory' ? 'active' : ''}`} onClick={() => setKnowledgeTab('memory')}>
                Central Brain Memory ({memoryEntries.length})
              </button>
            </div>
            {knowledgeTab === 'docs' ? (
              <button type="button" className="cc-btn cc-btn-primary" onClick={() => setShowNewDoc((v) => !v)}>
                <Plus size={14} /> New Document
              </button>
            ) : (
              <button type="button" className="cc-btn cc-btn-primary" onClick={() => setShowNewMem((v) => !v)}>
                <Plus size={14} /> Record Memory
              </button>
            )}
          </div>
        </div>

        {knowledgeTab === 'memory' ? (
          <>
            {showNewMem && (
              <form className="cc-panel cc-panel-body" onSubmit={handleCreateMemory}>
                <div className="cc-grid-2">
                  <div className="cc-field">
                    <label className="cc-label">Memory Title</label>
                    <input className="cc-input" placeholder="ADR: All production rollouts require V04 Security Gate" value={memTitle} onChange={(e) => setMemTitle(e.target.value)} required />
                  </div>
                  <div className="cc-grid-2">
                    <div className="cc-field">
                      <label className="cc-label">Memory Type (10 Structured Categories)</label>
                      <select className="cc-select" value={memType} onChange={(e) => setMemType(e.target.value as MemoryType)}>
                        {MEMORY_TYPES.map((t) => (
                          <option key={t} value={t}>{t.replace('_', ' ')}</option>
                        ))}
                      </select>
                    </div>
                    <div className="cc-field">
                      <label className="cc-label">Decision Status</label>
                      <select className="cc-select" value={memStatus} onChange={(e) => setMemStatus(e.target.value as MemoryStatus)}>
                        <option value="active">Active Knowledge</option>
                        <option value="approved_decision">Approved Decision (immutable — supersede only)</option>
                      </select>
                    </div>
                  </div>
                </div>
                <div className="cc-grid-2">
                  <div className="cc-field">
                    <label className="cc-label">Project Scope (isolated per project)</label>
                    <select className="cc-select" value={memProjectId} onChange={(e) => setMemProjectId(e.target.value)}>
                      <option value="">Organization-wide</option>
                      {projects.map((p) => <option key={p.id} value={p.id}>{p.key} — {p.name}</option>)}
                    </select>
                  </div>
                  <div className="cc-field">
                    <label className="cc-label">Vertical & Source Provenance</label>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <select className="cc-select" value={memVerticalId} onChange={(e) => setMemVerticalId(e.target.value)}>
                        <option value="">No specific vertical</option>
                        {verticals.map((v) => <option key={v.id} value={v.id}>{v.code} {v.name}</option>)}
                      </select>
                      <input className="cc-input" placeholder="Source (e.g. ADR-012 / PR #44)" value={memSource} onChange={(e) => setMemSource(e.target.value)} />
                    </div>
                  </div>
                </div>
                <div className="cc-field">
                  <label className="cc-label">Content (secrets are automatically redacted server-side)</label>
                  <textarea className="cc-textarea" style={{ minHeight: 88 }} value={memContent} onChange={(e) => setMemContent(e.target.value)} required />
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="submit" className="cc-btn cc-btn-primary" disabled={busy}>Save Memory Entry</button>
                  <button type="button" className="cc-btn" onClick={() => setShowNewMem(false)}>Cancel</button>
                </div>
              </form>
            )}

            <div className="cc-panel">
              <div className="cc-panel-head" style={{ flexWrap: 'wrap' }}>
                <div>
                  <h2 className="cc-panel-title">Structured Brain Memory ({visibleMemories.length})</h2>
                  <span className="cc-panel-sub">Approved decisions cannot be overwritten silently — use Supersede to create a versioned successor.</span>
                </div>
                <select className="cc-select" style={{ width: 210, padding: '4px 8px' }} value={memTypeFilter} onChange={(e) => setMemTypeFilter(e.target.value)}>
                  <option value="">All 10 memory types</option>
                  {MEMORY_TYPES.map((t) => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}
                </select>
              </div>
              {visibleMemories.length === 0 ? (
                <div className="cc-empty">
                  <strong>No memory entries recorded</strong>
                  Record engineering decisions, architecture constraints, technical debt, or complete a Brain plan to populate Central Memory.
                </div>
              ) : (
                <div className="cc-row-list">
                  {visibleMemories.map((entry) => {
                    const proj = projects.find((p) => p.id === entry.projectId);
                    const vert = verticals.find((v) => v.id === entry.verticalId);
                    return (
                      <div className="cc-row-item" key={entry.id} style={{ flexDirection: 'column', gap: 6 }}>
                        <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                          <div>
                            <div className="cc-row-title">
                              {entry.title}{' '}
                              <span className="cc-row-meta cc-mono">v{entry.version} · {entry.type.replace('_', ' ')}</span>
                            </div>
                            <div className="cc-row-meta">
                              Scope: {proj ? proj.key : entry.scope}
                              {vert ? ` · ${vert.code} ${vert.name}` : ''}
                              {' · '}Source: {entry.source} · Author: {entry.author}
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className={`cc-status ${entry.status === 'approved_decision' ? 'ok' : entry.status === 'invalidated' ? 'danger' : 'accent'}`}>
                              <span className="cc-status-dot" />
                              {entry.status.replace('_', ' ')}
                            </span>
                            {entry.status === 'approved_decision' && (
                              <button
                                type="button"
                                className="cc-btn cc-btn-sm"
                                onClick={() => {
                                  setSupersedeId(entry.id);
                                  setSupersedeContent(entry.content);
                                }}
                              >
                                Supersede (v{entry.version + 1})
                              </button>
                            )}
                            {entry.status !== 'invalidated' && (
                              <button type="button" className="cc-btn cc-btn-sm cc-btn-ghost" onClick={() => void handleInvalidateMemory(entry)}>
                                Invalidate
                              </button>
                            )}
                          </div>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--cc-text-2)', whiteSpace: 'pre-wrap' }}>{entry.content}</div>
                        {supersedeId === entry.id && (
                          <div style={{ width: '100%', marginTop: 6, padding: 10, border: '1px solid var(--cc-border)', borderRadius: 6, background: 'var(--cc-surface-2)' }}>
                            <div className="cc-label" style={{ marginBottom: 4 }}>Create Version v{entry.version + 1} (preserves audit trail of v{entry.version})</div>
                            <textarea className="cc-textarea" style={{ minHeight: 64 }} value={supersedeContent} onChange={(e) => setSupersedeContent(e.target.value)} />
                            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                              <button type="button" className="cc-btn cc-btn-sm cc-btn-primary" disabled={busy} onClick={() => void handleSupersedeMemory(entry)}>
                                Publish v{entry.version + 1}
                              </button>
                              <button type="button" className="cc-btn cc-btn-sm" onClick={() => setSupersedeId(null)}>Cancel</button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            {showNewDoc && (
          <form className="cc-panel cc-panel-body" onSubmit={handleCreateDoc}>
            <div className="cc-grid-2">
              <div className="cc-field">
                <label className="cc-label">Document Title</label>
                <input className="cc-input" placeholder="ADR-014: EROS Control Plane Cutover" value={docTitle} onChange={(e) => setDocTitle(e.target.value)} required />
              </div>
              <div className="cc-field">
                <label className="cc-label">Category & Official Source of Truth</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <select className="cc-select" value={docCategory} onChange={(e) => setDocCategory(e.target.value as DocumentCategory)}>
                    <option value="adr">ADR</option>
                    <option value="runbook">Runbook</option>
                    <option value="incident_report">Incident Report</option>
                    <option value="deployment_notes">Deployment Notes</option>
                    <option value="checklist">Operational Checklist</option>
                  </select>
                  <select className="cc-select" value={docSource} onChange={(e) => setDocSource(e.target.value as DocumentSourceOfTruth)}>
                    <option value="repository">Git Repository</option>
                    <option value="eros">EROS Control Plane</option>
                    <option value="local">Local Workspace</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="cc-grid-2">
              <div className="cc-field">
                <label className="cc-label">Project / Repo Link (optional)</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <select className="cc-select" value={docProjectId} onChange={(e) => setDocProjectId(e.target.value)}>
                    <option value="">No project</option>
                    {projects.map((p) => <option key={p.id} value={p.id}>{p.key}</option>)}
                  </select>
                  <select className="cc-select" value={docRepoId} onChange={(e) => setDocRepoId(e.target.value)}>
                    <option value="">No repo</option>
                    {repositories.map((r) => <option key={r.id} value={r.id}>{r.fullName}</option>)}
                  </select>
                </div>
              </div>
              <div className="cc-field">
                <label className="cc-label">Canonical Source URL (optional)</label>
                <input className="cc-input" placeholder="https://github.com/org/repo/blob/main/docs/adr-014.md" value={docSourceUrl} onChange={(e) => setDocSourceUrl(e.target.value)} />
              </div>
            </div>
            <div className="cc-field">
              <label className="cc-label">Markdown Content</label>
              <textarea className="cc-textarea cc-mono" style={{ minHeight: 140 }} value={docContent} onChange={(e) => setDocContent(e.target.value)} />
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="submit" className="cc-btn cc-btn-primary" disabled={busy}>Create Document</button>
              <button type="button" className="cc-btn" onClick={() => setShowNewDoc(false)}>Cancel</button>
            </div>
          </form>
        )}

        <div className="cc-grid-main-side">
          <div className="cc-panel">
            <div className="cc-panel-head">
              <h2 className="cc-panel-title">Documents ({documents.length})</h2>
            </div>
            {documents.length === 0 ? (
              <div className="cc-empty">
                <strong>No documents authored</strong>
                Create an ADR, runbook, or incident postmortem in Markdown.
              </div>
            ) : (
              <div className="cc-row-list">
                {documents.map((doc) => (
                  <div
                    className="cc-row-item"
                    key={doc.id}
                    onClick={() => {
                      setSelectedDocId(doc.id);
                      setEditDraft(null);
                    }}
                    style={{ cursor: 'pointer', background: activeDoc?.id === doc.id ? 'var(--cc-accent-subtle)' : undefined }}
                  >
                    <div>
                      <div className="cc-row-title">{doc.title}</div>
                      <div className="cc-row-meta">
                        {doc.category.replace('_', ' ')} · Source: {doc.sourceOfTruth} · Updated by {doc.updatedByName}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="cc-panel">
            <div className="cc-panel-head">
              <div>
                <h2 className="cc-panel-title">{activeDoc ? activeDoc.title : 'Document Reader'}</h2>
                {activeDoc && (
                  <span className="cc-panel-sub">
                    {activeDoc.category.replace('_', ' ')} · Official source: {activeDoc.sourceOfTruth}
                  </span>
                )}
              </div>
              {activeDoc && (
                <div style={{ display: 'flex', gap: 6 }}>
                  {editDraft === null ? (
                    <>
                      <button type="button" className="cc-btn cc-btn-sm" onClick={() => setEditDraft(activeDoc.contentMarkdown)}>
                        Edit Markdown
                      </button>
                      <button type="button" className="cc-btn cc-btn-sm cc-btn-danger" onClick={() => void handleDeleteDoc(activeDoc)}>
                        <Trash2 size={12} /> Delete
                      </button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="cc-btn cc-btn-sm cc-btn-primary" onClick={() => void handleSaveDoc(activeDoc)}>
                        <Save size={12} /> Save
                      </button>
                      <button type="button" className="cc-btn cc-btn-sm" onClick={() => setEditDraft(null)}>
                        Cancel
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
            <div className="cc-panel-body">
              {activeDoc ? (
                editDraft !== null ? (
                  <div className="cc-grid-2">
                    <textarea
                      className="cc-textarea cc-mono"
                      style={{ minHeight: 340 }}
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                    />
                    <div style={{ border: '1px solid var(--cc-border)', borderRadius: 6, padding: 12 }}>
                      <MarkdownView markdown={editDraft} />
                    </div>
                  </div>
                ) : (
                  <MarkdownView markdown={activeDoc.contentMarkdown} />
                )
              ) : (
                <div className="cc-empty">Select a document to read or edit.</div>
              )}
            </div>
          </div>
        </div>
          </>
        )}
      </div>
    );
  }

  // Team, Integrations & Governance View
  async function handleSaveIntegration(item: IntegrationPublic): Promise<void> {
    const draft = intEdits[item.id] ?? { endpointUrl: item.endpointUrl ?? '', secret: '' };
    try {
      await api.configureIntegration(item.id, {
        endpointUrl: draft.endpointUrl,
        secret: draft.secret || undefined,
      });
      setIntEdits((prev) => ({ ...prev, [item.id]: { endpointUrl: draft.endpointUrl, secret: '' } }));
      await onRefresh();
      onToast(`Updated ${item.name} (secret encrypted server-side)`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to configure integration');
    }
  }

  async function handleTestIntegration(id: IntegrationId): Promise<void> {
    setTestingInt(id);
    try {
      const res = await api.testIntegration(id);
      await onRefresh();
      onToast(res.ok ? `${res.integration.name} connected (${res.integration.lastLatencyMs}ms)` : `${res.integration.name}: ${res.integration.lastError}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Health check failed');
    } finally {
      setTestingInt(null);
    }
  }

  async function handleDisconnectIntegration(id: IntegrationId): Promise<void> {
    try {
      await api.disconnectIntegration(id);
      await onRefresh();
      onToast('Integration disconnected and secret purged');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Disconnect failed');
    }
  }

  async function handleAddMember(e: FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    try {
      await api.addMember({ name: memName, email: memEmail, password: memPass, role: memRole });
      setMemName('');
      setMemEmail('');
      setMemPass('');
      await onRefresh();
      onToast('Team member added');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to add member');
    } finally {
      setBusy(false);
    }
  }

  async function handleRoleChange(id: string, role: Role): Promise<void> {
    try {
      await api.updateMember(id, { role });
      await onRefresh();
      onToast(`Role updated to ${role}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Role update denied');
    }
  }

  async function handleCreateBudget(e: FormEvent): Promise<void> {
    e.preventDefault();
    try {
      await api.createBudget({ scope: bdgScope, scopeName: bdgName, monthlyLimitUsd: Number(bdgLimit) });
      setBdgName('');
      await onRefresh();
      onToast('Budget limit configured');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create budget');
    }
  }

  async function handleDeletePolicy(id: string): Promise<void> {
    try {
      await api.deletePolicy(id);
      await onRefresh();
      onToast('Governance policy deleted');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete policy');
    }
  }

  async function handleDeleteBudget(id: string): Promise<void> {
    try {
      await api.deleteBudget(id);
      await onRefresh();
      onToast('Budget limit deleted');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete budget');
    }
  }

  async function handleVerifyAuditChain(): Promise<void> {
    try {
      const res = await api.verifyAuditChain();
      setAuditVerify(res);
      onToast(res.valid ? `Audit hash chain verified (${res.totalEvents} events)` : `Tampering detected at ${res.brokenAtId}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Audit verification failed');
    }
  }

  async function handleCreateModelRoute(e: FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    try {
      await api.createModelRoute({
        name: rtName,
        provider: rtProvider,
        modelId: rtModelId,
        complexity: rtComplexity,
        costTier: rtCostTier,
        latencyTier: rtLatencyTier,
        configured: rtConfigured,
        fallbackRouteId: rtFallbackId || undefined,
      });
      setRtName('');
      setRtModelId('');
      setRtFallbackId('');
      await onRefresh();
      onToast('Model route added to router registry');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create model route');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleRoute(route: ModelRoute): Promise<void> {
    try {
      await api.updateModelRoute(route.id, { enabled: !route.enabled });
      await onRefresh();
      onToast(`Route "${route.name}" ${!route.enabled ? 'enabled' : 'disabled'}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update route');
    }
  }

  async function handleDeleteRoute(id: string): Promise<void> {
    try {
      await api.deleteModelRoute(id);
      await onRefresh();
      onToast('Model route removed');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete route');
    }
  }

  async function handleTestRouterResolve(): Promise<void> {
    try {
      const res = await api.resolveModelRoute({ complexity: 'high', requireTools: true });
      setRtResolution(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Route preview failed');
    }
  }

  return (
    <div className="cc-container">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 600 }}>Team, Integrations, Model Router & Governance</div>
          <div className="cc-topbar-meta">Server-side secret vault (AES-256-GCM), RBAC access control, configurable Model Router, policies, budgets, and immutable audit log</div>
        </div>
        <div className="cc-tabs">
          <button type="button" className={`cc-tab ${govTab === 'integrations' ? 'active' : ''}`} onClick={() => setGovTab('integrations')}>Integrations</button>
          <button type="button" className={`cc-tab ${govTab === 'team' ? 'active' : ''}`} onClick={() => setGovTab('team')}>Team & RBAC ({members.length})</button>
          <button type="button" className={`cc-tab ${govTab === 'router' ? 'active' : ''}`} onClick={() => setGovTab('router')}>Model Router ({modelRoutes.length})</button>
          <button type="button" className={`cc-tab ${govTab === 'policies' ? 'active' : ''}`} onClick={() => setGovTab('policies')}>Policies & Budgets</button>
          <button type="button" className={`cc-tab ${govTab === 'audit' ? 'active' : ''}`} onClick={() => setGovTab('audit')}>Audit Log ({auditLogs.length})</button>
        </div>
      </div>

      {govTab === 'integrations' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 14 }}>
          {integrations.map((item) => {
            const draft = intEdits[item.id] ?? { endpointUrl: item.endpointUrl ?? '', secret: '' };
            const isNotImpl = item.status === 'not_implemented';
            return (
              <div className="cc-panel" key={item.id}>
                <div className="cc-panel-head">
                  <div>
                    <h3 className="cc-panel-title">{item.name}</h3>
                    <span className="cc-panel-sub">Tier {item.tier} · Secret: {item.secretSource}</span>
                  </div>
                  <span className={`cc-status ${item.status === 'connected' ? 'ok' : item.status === 'error' ? 'danger' : ''}`}>
                    <span className="cc-status-dot" />
                    {item.status.replace('_', ' ')}
                  </span>
                </div>
                <div className="cc-panel-body">
                  <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--cc-text-2)' }}>{item.description}</p>
                  {item.lastError && <div className="cc-alert error">{item.lastError}</div>}
                  {item.discoveredTools && item.discoveredTools.length > 0 && (
                    <div className="cc-row-meta" style={{ marginBottom: 10 }}>
                      Discovered MCP tools: <span className="cc-mono">{item.discoveredTools.join(', ')}</span>
                    </div>
                  )}
                  {!isNotImpl && (
                    <>
                      {item.id !== 'github' && (
                        <div className="cc-field">
                          <label className="cc-label">Endpoint URL (HTTPS; SSRF-checked)</label>
                          <input
                            className="cc-input cc-mono"
                            placeholder="https://..."
                            value={draft.endpointUrl}
                            onChange={(e) => setIntEdits((p) => ({ ...p, [item.id]: { ...draft, endpointUrl: e.target.value } }))}
                          />
                        </div>
                      )}
                      <div className="cc-field">
                        <label className="cc-label">
                          API Token / Secret ({item.hasSecret ? 'stored server-side — enter new value to rotate' : 'optional'})
                        </label>
                        <input
                          type="password"
                          className="cc-input"
                          placeholder={item.hasSecret ? '•••••••• (encrypted in server vault)' : 'Paste token'}
                          value={draft.secret}
                          onChange={(e) => setIntEdits((p) => ({ ...p, [item.id]: { ...draft, secret: e.target.value } }))}
                        />
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button type="button" className="cc-btn cc-btn-primary cc-btn-sm" onClick={() => void handleSaveIntegration(item)}>
                          Save Config
                        </button>
                        <button
                          type="button"
                          className="cc-btn cc-btn-sm"
                          onClick={() => void handleTestIntegration(item.id)}
                          disabled={testingInt === item.id}
                        >
                          <RefreshCw size={12} /> {testingInt === item.id ? 'Testing...' : 'Health Check'}
                        </button>
                        {item.hasSecret && (
                          <button type="button" className="cc-btn cc-btn-sm cc-btn-ghost" onClick={() => void handleDisconnectIntegration(item.id)}>
                            <Unplug size={12} /> Disconnect
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {govTab === 'team' && (
        <div className="cc-grid-main-side">
          <div className="cc-panel">
            <div className="cc-panel-head">
              <h2 className="cc-panel-title">Workspace Members ({members.length})</h2>
            </div>
            <table className="cc-table">
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Role (RBAC)</th>
                  <th>Status</th>
                  <th>Last Login</th>
                </tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <div style={{ fontWeight: 500 }}>{m.name}</div>
                      <div className="cc-row-meta">{m.email}</div>
                    </td>
                    <td>
                      <select
                        className="cc-select"
                        style={{ width: 135, padding: '3px 6px' }}
                        value={m.role}
                        disabled={m.id === currentUser.id}
                        onChange={(e) => void handleRoleChange(m.id, e.target.value as Role)}
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                    </td>
                    <td>{m.status}</td>
                    <td className="cc-row-meta">{m.lastLoginAt ? new Date(m.lastLoginAt).toLocaleString() : 'Never'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form className="cc-panel cc-panel-body" onSubmit={handleAddMember}>
            <div style={{ fontWeight: 600, marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Shield size={14} /> Add Team Member
            </div>
            <div className="cc-field">
              <label className="cc-label">Full Name</label>
              <input className="cc-input" value={memName} onChange={(e) => setMemName(e.target.value)} required />
            </div>
            <div className="cc-field">
              <label className="cc-label">Work Email</label>
              <input type="email" className="cc-input" value={memEmail} onChange={(e) => setMemEmail(e.target.value)} required />
            </div>
            <div className="cc-field">
              <label className="cc-label">Initial Password (min. 10 chars)</label>
              <input type="password" className="cc-input" minLength={10} value={memPass} onChange={(e) => setMemPass(e.target.value)} required />
            </div>
            <div className="cc-field">
              <label className="cc-label">RBAC Role</label>
              <select className="cc-select" value={memRole} onChange={(e) => setMemRole(e.target.value as Role)}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
            <button type="submit" className="cc-btn cc-btn-primary" disabled={busy}>Create Member</button>
          </form>
        </div>
      )}

      {govTab === 'router' && (
        <div className="cc-grid-main-side">
          <div className="cc-panel">
            <div className="cc-panel-head">
              <div>
                <h2 className="cc-panel-title">Configured Model Routes ({modelRoutes.length})</h2>
                <span className="cc-panel-sub">Selects strictly from enabled & configured routes with controlled fallback. Zero hardcoded rankings.</span>
              </div>
              <button type="button" className="cc-btn cc-btn-sm" onClick={() => void handleTestRouterResolve()}>
                Test High-Complexity Route
              </button>
            </div>
            {rtResolution && (
              <div className="cc-panel-body" style={{ paddingBottom: 0 }}>
                <div className={`cc-alert ${rtResolution.selected ? 'ok' : 'warn'}`}>
                  {rtResolution.reason}
                  {rtResolution.fallbackChain.length > 0
                    ? ` Fallback chain: ${rtResolution.fallbackChain.map((f) => f.name).join(' -> ')}`
                    : ''}
                </div>
              </div>
            )}
            {modelRoutes.length === 0 ? (
              <div className="cc-empty">
                <strong>No model routes configured</strong>
                Add routes pointing to your configured OpenHands, EROS, MCP, or compatible LLM providers.
              </div>
            ) : (
              <table className="cc-table">
                <thead>
                  <tr>
                    <th>Route</th>
                    <th>Provider / Model</th>
                    <th>Profile</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {modelRoutes.map((rt) => (
                    <tr key={rt.id}>
                      <td>
                        <div style={{ fontWeight: 500 }}>{rt.name}</div>
                        <div className="cc-row-meta cc-mono">Priority {rt.priority} · {rt.totalRequests} reqs</div>
                      </td>
                      <td className="cc-mono">{rt.provider} / {rt.modelId}</td>
                      <td className="cc-row-meta">
                        {rt.complexity} · cost:{rt.costTier} · {rt.latencyTier}
                      </td>
                      <td>
                        <span className={`cc-status ${rt.enabled && rt.configured ? 'ok' : 'warn'}`}>
                          <span className="cc-status-dot" />
                          {rt.enabled ? (rt.configured ? 'active' : 'unconfigured') : 'disabled'}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" className="cc-btn cc-btn-sm" onClick={() => void handleToggleRoute(rt)}>
                            {rt.enabled ? 'Disable' : 'Enable'}
                          </button>
                          <button type="button" className="cc-btn cc-btn-sm cc-btn-ghost" onClick={() => void handleDeleteRoute(rt.id)}>
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <form className="cc-panel cc-panel-body" onSubmit={handleCreateModelRoute}>
            <div style={{ fontWeight: 600, marginBottom: 12 }}>Register Model Route</div>
            <div className="cc-field">
              <label className="cc-label">Route Name</label>
              <input className="cc-input" placeholder="Primary Architecture & Security Route" value={rtName} onChange={(e) => setRtName(e.target.value)} required />
            </div>
            <div className="cc-grid-2">
              <div className="cc-field">
                <label className="cc-label">Provider</label>
                <select className="cc-select" value={rtProvider} onChange={(e) => setRtProvider(e.target.value as ModelRouteProvider)}>
                  <option value="openhands">OpenHands Runtime</option>
                  <option value="eros">EROS Control Plane</option>
                  <option value="mcp">MCP Tool Server</option>
                  <option value="openai_compatible">OpenAI-Compatible BFF</option>
                  <option value="anthropic_compatible">Anthropic-Compatible BFF</option>
                  <option value="gemini_compatible">Gemini-Compatible BFF</option>
                </select>
              </div>
              <div className="cc-field">
                <label className="cc-label">Model Identifier</label>
                <input className="cc-input cc-mono" placeholder="provider-configured-model-id" value={rtModelId} onChange={(e) => setRtModelId(e.target.value)} required />
              </div>
            </div>
            <div className="cc-grid-2">
              <div className="cc-field">
                <label className="cc-label">Complexity</label>
                <select className="cc-select" value={rtComplexity} onChange={(e) => setRtComplexity(e.target.value as 'any' | 'low' | 'medium' | 'high')}>
                  <option value="any">Any</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </div>
              <div className="cc-field">
                <label className="cc-label">Cost / Latency</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <select className="cc-select" value={rtCostTier} onChange={(e) => setRtCostTier(e.target.value as 'low' | 'medium' | 'high')}>
                    <option value="low">Low $</option>
                    <option value="medium">Med $$</option>
                    <option value="high">High $$$</option>
                  </select>
                  <select className="cc-select" value={rtLatencyTier} onChange={(e) => setRtLatencyTier(e.target.value as 'fast' | 'balanced' | 'deep')}>
                    <option value="fast">Fast</option>
                    <option value="balanced">Balanced</option>
                    <option value="deep">Deep</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="cc-field">
              <label className="cc-label">Fallback Route (optional)</label>
              <select className="cc-select" value={rtFallbackId} onChange={(e) => setRtFallbackId(e.target.value)}>
                <option value="">None</option>
                {modelRoutes.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.modelId})</option>)}
              </select>
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, marginBottom: 12, cursor: 'pointer' }}>
              <input type="checkbox" checked={rtConfigured} onChange={(e) => setRtConfigured(e.target.checked)} />
              Provider credentials are configured in backend runtime
            </label>
            <button type="submit" className="cc-btn cc-btn-primary" disabled={busy}>Add Model Route</button>
          </form>
        </div>
      )}

      {govTab === 'policies' && (
        <div className="cc-grid-2">
          <div className="cc-panel">
            <div className="cc-panel-head">
              <h2 className="cc-panel-title">Governance Policies ({policies.length})</h2>
            </div>
            <div className="cc-row-list">
              {policies.map((p) => (
                <div className="cc-row-item" key={p.id}>
                  <div>
                    <div className="cc-row-title">{p.name}</div>
                    <div className="cc-row-meta">{p.description}</div>
                    <div className="cc-row-meta">Gates: {p.requireApprovalFor.join(', ') || 'None'}</div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className={`cc-status ${p.enforcement === 'enforce' ? 'ok' : 'warn'}`}>
                      <span className="cc-status-dot" />
                      {p.enforcement}
                    </span>
                    <button
                      type="button"
                      className="cc-btn cc-btn-sm cc-btn-ghost"
                      onClick={() => void handleDeletePolicy(p.id)}
                      title="Delete policy"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="cc-panel">
            <div className="cc-panel-head">
              <h2 className="cc-panel-title">Agent & Workspace Budgets ({budgets.length})</h2>
            </div>
            <div className="cc-panel-body">
              {budgets.map((b) => (
                <div key={b.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--cc-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: 500 }}>{b.scopeName}</div>
                    <div className="cc-row-meta">{b.scope} · Alert at {b.alertThresholdPct}%</div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="cc-mono">
                      ${b.spentUsd.toFixed(2)} / ${b.monthlyLimitUsd.toFixed(2)}
                    </span>
                    <button
                      type="button"
                      className="cc-btn cc-btn-sm cc-btn-ghost"
                      onClick={() => void handleDeleteBudget(b.id)}
                      title="Delete budget"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              ))}
              <form onSubmit={handleCreateBudget} style={{ marginTop: 14 }}>
                <div className="cc-grid-2">
                  <div className="cc-field">
                    <label className="cc-label">Scope</label>
                    <select className="cc-select" value={bdgScope} onChange={(e) => setBdgScope(e.target.value as 'organization' | 'project' | 'agent')}>
                      <option value="organization">Organization</option>
                      <option value="project">Project</option>
                      <option value="agent">Agent</option>
                    </select>
                  </div>
                  <div className="cc-field">
                    <label className="cc-label">Monthly Limit (USD)</label>
                    <input type="number" min="1" className="cc-input cc-mono" value={bdgLimit} onChange={(e) => setBdgLimit(e.target.value)} required />
                  </div>
                </div>
                <div className="cc-field">
                  <label className="cc-label">Budget Name</label>
                  <input className="cc-input" placeholder="OpenHands Monthly Compute" value={bdgName} onChange={(e) => setBdgName(e.target.value)} required />
                </div>
                <button type="submit" className="cc-btn cc-btn-primary cc-btn-sm">Add Budget Limit</button>
              </form>
            </div>
          </div>
        </div>
      )}

      {govTab === 'audit' && (
        <div className="cc-panel">
          <div className="cc-panel-head">
            <div>
              <h2 className="cc-panel-title">Tamper-Evident Audit Log ({auditLogs.length} events)</h2>
              <span className="cc-panel-sub">SHA-256 hash-chained append-only trail with secret redaction</span>
            </div>
            <button type="button" className="cc-btn cc-btn-sm" onClick={() => void handleVerifyAuditChain()}>
              <CheckCircle2 size={12} /> Verify Hash Chain
            </button>
          </div>
          {auditVerify && (
            <div className="cc-panel-body" style={{ paddingBottom: 0 }}>
              <div className={`cc-alert ${auditVerify.valid ? 'ok' : 'error'}`}>
                {auditVerify.valid
                  ? `Integrity verified: all ${auditVerify.totalEvents} audit event hashes match the SHA-256 chain.`
                  : `Integrity check FAILED at event ${auditVerify.brokenAtId ?? 'unknown'} (${auditVerify.totalEvents} total events).`}
              </div>
            </div>
          )}
          {auditLogs.length === 0 ? (
            <div className="cc-empty">No audit events recorded or insufficient permission (`audit:read`).</div>
          ) : (
            <table className="cc-table">
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Outcome</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.map((ev) => (
                  <tr key={ev.id}>
                    <td className="cc-mono" style={{ fontSize: 11 }}>{new Date(ev.timestamp).toLocaleString()}</td>
                    <td>
                      <div>{ev.actorEmail}</div>
                      <div className="cc-row-meta">{ev.actorRole}</div>
                    </td>
                    <td className="cc-mono">{ev.action}</td>
                    <td>
                      <span className={`cc-status ${ev.outcome === 'success' ? 'ok' : 'danger'}`}>
                        <span className="cc-status-dot" />
                        {ev.outcome}
                      </span>
                    </td>
                    <td style={{ color: 'var(--cc-text-2)' }}>{ev.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
