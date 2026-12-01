import { useState, type FormEvent, type ReactElement } from 'react';
import { ArrowUpRight, Cpu, FolderGit2, GitBranch, GitCommit, GitPullRequest, Plus, RefreshCw, Trash2, CheckCircle2, XCircle, UserPlus, UserMinus } from 'lucide-react';
import type { EngineeringVertical, Project, Repository, Task, UserPublic } from '../../../../shared/commandCenter';
import { api } from '../apiClient';
import { ProjectIntelligencePanel } from './ProjectIntelligencePanel';

interface ProjectsReposViewProps {
  mode: 'projects' | 'repositories';
  projects: Project[];
  repositories: Repository[];
  tasks: Task[];
  members: UserPublic[];
  verticals: EngineeringVertical[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function ProjectsReposView({
  mode,
  projects,
  repositories,
  tasks,
  members,
  verticals,
  onRefresh,
  onToast,
}: ProjectsReposViewProps): ReactElement {
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [projectSubView, setProjectSubView] = useState<'overview' | 'intelligence'>('overview');
  const [selectedRepoId, setSelectedRepoId] = useState<string | null>(null);
  const [repoTab, setRepoTab] = useState<'prs' | 'commits' | 'workflows' | 'branches' | 'issues' | 'releases'>('prs');
  const [indexingId, setIndexingId] = useState<string | null>(null);

  // Create Project Form
  const [showProjectForm, setShowProjectForm] = useState(false);
  const [projName, setProjName] = useState('');
  const [projKey, setProjKey] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [projEnv, setProjEnv] = useState<Project['environment']>('production');

  // Connect Repo Form
  const [showRepoForm, setShowRepoForm] = useState(false);
  const [repoSlug, setRepoSlug] = useState('');
  const [repoProjectId, setRepoProjectId] = useState(projects[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [memberToAdd, setMemberToAdd] = useState('');

  async function handleUpdateProjectStatus(projectId: string, status: Project['status']): Promise<void> {
    try {
      await api.updateProject(projectId, { status });
      await onRefresh();
      onToast(`Project status set to ${status}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update project');
    }
  }

  async function handleDeleteProject(project: Project): Promise<void> {
    try {
      await api.deleteProject(project.id);
      if (selectedProjectId === project.id) setSelectedProjectId(null);
      await onRefresh();
      onToast(`Deleted project ${project.key}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete project');
    }
  }

  async function handleAddProjectMember(projectId: string): Promise<void> {
    if (!memberToAdd) return;
    try {
      await api.addProjectMember(projectId, memberToAdd);
      setMemberToAdd('');
      await onRefresh();
      onToast('Member assigned to project');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to assign project member');
    }
  }

  async function handleRemoveProjectMember(projectId: string, userId: string): Promise<void> {
    try {
      await api.removeProjectMember(projectId, userId);
      await onRefresh();
      onToast('Member removed from project');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove project member');
    }
  }

  async function handleCreateProject(e: FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    try {
      await api.createProject({ name: projName, key: projKey, description: projDesc, environment: projEnv });
      setProjName('');
      setProjKey('');
      setProjDesc('');
      setShowProjectForm(false);
      await onRefresh();
      onToast('Project created');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setBusy(false);
    }
  }

  async function handleConnectRepo(e: FormEvent): Promise<void> {
    e.preventDefault();
    const targetProject = repoProjectId || projects[0]?.id;
    if (!targetProject) {
      onToast('Create a project first before connecting a GitHub repository');
      return;
    }
    setBusy(true);
    try {
      const { repository } = await api.connectRepository({ fullName: repoSlug, projectId: targetProject });
      setRepoSlug('');
      setShowRepoForm(false);
      setSelectedRepoId(repository.id);
      await onRefresh();
      onToast(
        repository.syncStatus === 'synced'
          ? `Connected & synced ${repository.fullName}`
          : `Connected ${repository.fullName} (sync warning: ${repository.lastSyncError || 'check token'})`,
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to connect repository');
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncRepo(id: string): Promise<void> {
    setSyncingId(id);
    try {
      const { repository } = await api.syncRepository(id);
      await onRefresh();
      onToast(
        repository.syncStatus === 'synced'
          ? `Synced ${repository.fullName} from GitHub`
          : `Sync error: ${repository.lastSyncError}`,
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Repository sync failed');
    } finally {
      setSyncingId(null);
    }
  }

  async function handleIndexRepo(id: string): Promise<void> {
    setIndexingId(id);
    try {
      const { index } = await api.indexRepository(id);
      await onRefresh();
      onToast(`Indexed ${index.repositoryFullName} @ ${index.commitSha.slice(0, 10)} (${index.filesIndexed} files, ${index.apiCatalog.length} APIs)`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Repository indexing failed');
    } finally {
      setIndexingId(null);
    }
  }

  async function handleAttachLocalWorkspaceRepo(): Promise<void> {
    const targetProject = repoProjectId || projects[0]?.id;
    if (!targetProject) {
      onToast('Create a project first before attaching a local workspace repository');
      return;
    }
    setBusy(true);
    try {
      const { repository } = await api.attachLocalRepository({ projectId: targetProject, useWorkspaceRoot: true });
      setSelectedRepoId(repository.id);
      await onRefresh();
      onToast(`Attached local repository ${repository.fullName}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to attach local workspace repository');
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnectRepo(id: string, fullName: string): Promise<void> {
    try {
      await api.disconnectRepository(id);
      if (selectedRepoId === id) setSelectedRepoId(null);
      await onRefresh();
      onToast(`Disconnected ${fullName}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to disconnect repository');
    }
  }

  if (mode === 'projects') {
    const activeProject = projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null;
    const projectRepos = activeProject ? repositories.filter((r) => r.projectId === activeProject.id) : [];
    const projectTasks = activeProject ? tasks.filter((t) => t.projectId === activeProject.id) : [];

    return (
      <div className="cc-container">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 600 }}>Projects & Project Intelligence</div>
            <div className="cc-topbar-meta">Engineering initiatives, repository AST indexing, architecture map, API & database catalogs</div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {activeProject && (
              <div className="cc-tabs">
                <button
                  type="button"
                  className={`cc-tab ${projectSubView === 'overview' ? 'active' : ''}`}
                  onClick={() => setProjectSubView('overview')}
                >
                  Projects & Access
                </button>
                <button
                  type="button"
                  className={`cc-tab ${projectSubView === 'intelligence' ? 'active' : ''}`}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  onClick={() => setProjectSubView('intelligence')}
                >
                  <Cpu size={13} />
                  <span>Project Intelligence ({activeProject.key})</span>
                </button>
              </div>
            )}
            <button type="button" className="cc-btn cc-btn-primary" onClick={() => setShowProjectForm((v) => !v)}>
              <Plus size={14} /> New Project
            </button>
          </div>
        </div>

        {showProjectForm && (
          <form className="cc-panel cc-panel-body" onSubmit={handleCreateProject}>
            <div className="cc-grid-2">
              <div className="cc-field">
                <label className="cc-label">Project Name</label>
                <input className="cc-input" placeholder="EROS Control Plane" value={projName} onChange={(e) => setProjName(e.target.value)} required />
              </div>
              <div className="cc-field">
                <label className="cc-label">Project Key</label>
                <input className="cc-input cc-mono" placeholder="EROS" value={projKey} onChange={(e) => setProjKey(e.target.value)} maxLength={10} />
              </div>
            </div>
            <div className="cc-grid-2">
              <div className="cc-field">
                <label className="cc-label">Environment</label>
                <select className="cc-select" value={projEnv} onChange={(e) => setProjEnv(e.target.value as Project['environment'])}>
                  <option value="production">Production</option>
                  <option value="staging">Staging</option>
                  <option value="development">Development</option>
                </select>
              </div>
              <div className="cc-field">
                <label className="cc-label">Description</label>
                <input className="cc-input" placeholder="Scope, ownership, and SLOs" value={projDesc} onChange={(e) => setProjDesc(e.target.value)} />
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="submit" className="cc-btn cc-btn-primary" disabled={busy}>Create Project</button>
              <button type="button" className="cc-btn" onClick={() => setShowProjectForm(false)}>Cancel</button>
            </div>
          </form>
        )}

        {projectSubView === 'intelligence' && activeProject ? (
          <ProjectIntelligencePanel
            project={activeProject}
            verticals={verticals}
            onRefreshGlobal={onRefresh}
            onToast={onToast}
          />
        ) : (
        <div className="cc-grid-main-side">
          <div className="cc-panel">
            <div className="cc-panel-head">
              <h2 className="cc-panel-title">All Projects ({projects.length})</h2>
            </div>
            {projects.length === 0 ? (
              <div className="cc-empty">
                <strong>No projects created yet</strong>
                Create your first project to attach GitHub repositories, engineering tasks, and agent runs.
              </div>
            ) : (
              <table className="cc-table">
                <thead>
                  <tr>
                    <th>Key</th>
                    <th>Name</th>
                    <th>Environment</th>
                    <th>Repos</th>
                    <th>Open Tasks</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {projects.map((p) => {
                    const rCount = repositories.filter((r) => r.projectId === p.id).length;
                    const tCount = tasks.filter((t) => t.projectId === p.id && t.status !== 'done').length;
                    return (
                      <tr
                        key={p.id}
                        onClick={() => setSelectedProjectId(p.id)}
                        style={{ cursor: 'pointer', background: activeProject?.id === p.id ? 'var(--cc-accent-subtle)' : undefined }}
                      >
                        <td className="cc-mono" style={{ fontWeight: 600 }}>{p.key}</td>
                        <td>
                          <div style={{ fontWeight: 500 }}>{p.name}</div>
                          {p.description && <div className="cc-row-meta">{p.description}</div>}
                        </td>
                        <td>{p.environment}</td>
                        <td className="cc-num">{rCount}</td>
                        <td className="cc-num">{tCount}</td>
                        <td>
                          <span className={`cc-status ${p.status === 'active' ? 'ok' : ''}`}>
                            <span className="cc-status-dot" />
                            {p.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          <div className="cc-panel">
            <div className="cc-panel-head">
              <h2 className="cc-panel-title">{activeProject ? `${activeProject.key} — ${activeProject.name}` : 'Project Details'}</h2>
              {activeProject && (
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <select
                    className="cc-select"
                    style={{ width: 112, padding: '3px 6px', fontSize: 12 }}
                    value={activeProject.status}
                    onChange={(e) => void handleUpdateProjectStatus(activeProject.id, e.target.value as Project['status'])}
                  >
                    <option value="active">active</option>
                    <option value="paused">paused</option>
                    <option value="archived">archived</option>
                  </select>
                  <button
                    type="button"
                    className="cc-btn cc-btn-sm cc-btn-danger"
                    onClick={() => void handleDeleteProject(activeProject)}
                    title="Delete project"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              )}
            </div>
            {activeProject ? (
              <div className="cc-panel-body">
                <div className="cc-row-meta" style={{ marginBottom: 12 }}>
                  Environment: {activeProject.environment} · Status: {activeProject.status} · Updated {new Date(activeProject.updatedAt).toLocaleString()}
                </div>
                <p style={{ margin: '0 0 14px', color: 'var(--cc-text-2)' }}>
                  {activeProject.description || 'No project description provided.'}
                </p>

                <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 6 }}>
                  Project Access Members ({activeProject.memberIds.length})
                </div>
                <div style={{ marginBottom: 10 }}>
                  {activeProject.memberIds.map((uid) => {
                    const m = members.find((u) => u.id === uid);
                    const isOwner = activeProject.ownerId === uid;
                    return (
                      <div key={uid} style={{ padding: '5px 0', borderBottom: '1px solid var(--cc-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>{m ? `${m.name} (${m.role})` : uid}{isOwner ? ' · owner' : ''}</span>
                        {!isOwner && (
                          <button
                            type="button"
                            className="cc-btn cc-btn-sm cc-btn-ghost"
                            onClick={() => void handleRemoveProjectMember(activeProject.id, uid)}
                            title="Remove member"
                          >
                            <UserMinus size={12} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                {members.some((m) => !activeProject.memberIds.includes(m.id)) && (
                  <div style={{ display: 'flex', gap: 6, marginBottom: 14 }}>
                    <select className="cc-select" value={memberToAdd} onChange={(e) => setMemberToAdd(e.target.value)}>
                      <option value="">Assign team member...</option>
                      {members
                        .filter((m) => !activeProject.memberIds.includes(m.id))
                        .map((m) => (
                          <option key={m.id} value={m.id}>{m.name} ({m.role})</option>
                        ))}
                    </select>
                    <button
                      type="button"
                      className="cc-btn cc-btn-sm"
                      disabled={!memberToAdd}
                      onClick={() => void handleAddProjectMember(activeProject.id)}
                    >
                      <UserPlus size={12} /> Add
                    </button>
                  </div>
                )}

                <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 6 }}>Linked Repositories ({projectRepos.length})</div>
                {projectRepos.length === 0 ? (
                  <div className="cc-row-meta" style={{ marginBottom: 14 }}>No GitHub repositories attached yet.</div>
                ) : (
                  <div style={{ marginBottom: 14 }}>
                    {projectRepos.map((r) => (
                      <div key={r.id} style={{ padding: '6px 0', borderBottom: '1px solid var(--cc-border)' }}>
                        <span className="cc-mono">{r.fullName}</span> · {r.defaultBranch} · {r.syncStatus}
                      </div>
                    ))}
                  </div>
                )}
                <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 6 }}>Tasks ({projectTasks.length})</div>
                {projectTasks.length === 0 ? (
                  <div className="cc-row-meta">No tasks tracked under this project yet.</div>
                ) : (
                  projectTasks.slice(0, 6).map((t) => (
                    <div key={t.id} style={{ padding: '6px 0', borderBottom: '1px solid var(--cc-border)', display: 'flex', justifyContent: 'space-between' }}>
                      <span><span className="cc-mono" style={{ color: 'var(--cc-text-3)', marginRight: 6 }}>{t.key}</span>{t.title}</span>
                      <span className="cc-row-meta">{t.status.replace('_', ' ')}</span>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div className="cc-empty">Select a project to inspect linked repositories and tasks.</div>
            )}
          </div>
        </div>
        )}
      </div>
    );
  }

  // Repositories View
  const activeRepo = repositories.find((r) => r.id === selectedRepoId) ?? repositories[0] ?? null;
  const snap = activeRepo?.snapshot ?? null;

  return (
    <div className="cc-container">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 600 }}>Repositories & Code Intelligence</div>
          <div className="cc-topbar-meta">Live GitHub REST API + local Git repositories — branches, commits, PRs, CI workflows, and incremental AST indexing</div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="cc-btn" disabled={busy || projects.length === 0} onClick={() => void handleAttachLocalWorkspaceRepo()}>
            <FolderGit2 size={14} /> Attach Local Workspace
          </button>
          <button type="button" className="cc-btn cc-btn-primary" onClick={() => setShowRepoForm((v) => !v)}>
            <Plus size={14} /> Connect GitHub Repo
          </button>
        </div>
      </div>

      {showRepoForm && (
        <form className="cc-panel cc-panel-body" onSubmit={handleConnectRepo}>
          <div className="cc-grid-2">
            <div className="cc-field">
              <label className="cc-label">GitHub Repository (owner/repo or URL)</label>
              <input
                className="cc-input cc-mono"
                placeholder="firecrawl/yoji"
                value={repoSlug}
                onChange={(e) => setRepoSlug(e.target.value)}
                required
              />
            </div>
            <div className="cc-field">
              <label className="cc-label">Attach to Project</label>
              <select
                className="cc-select"
                value={repoProjectId || projects[0]?.id || ''}
                onChange={(e) => setRepoProjectId(e.target.value)}
                required
              >
                {projects.length === 0 && <option value="">Create a project first</option>}
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.key} — {p.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button type="submit" className="cc-btn cc-btn-primary" disabled={busy || projects.length === 0}>
              {busy ? 'Syncing from GitHub...' : 'Connect & Sync Live'}
            </button>
            <button type="button" className="cc-btn" onClick={() => setShowRepoForm(false)}>Cancel</button>
            <span className="cc-row-meta">Public repos work immediately; configure GITHUB_TOKEN in Integrations for private repos & 5,000 req/hr.</span>
          </div>
        </form>
      )}

      <div className="cc-grid-main-side">
        <div className="cc-panel">
          <div className="cc-panel-head">
            <h2 className="cc-panel-title">Connected Repositories ({repositories.length})</h2>
          </div>
          {repositories.length === 0 ? (
            <div className="cc-empty">
              <strong>No repositories connected</strong>
              Create a project and connect any real GitHub repository (e.g. <span className="cc-mono">firecrawl/yoji</span>) to load real PRs, commits, and CI runs.
            </div>
          ) : (
            <table className="cc-table">
              <thead>
                <tr>
                  <th>Repository</th>
                  <th>Branch</th>
                  <th>Open PRs</th>
                  <th>Sync Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {repositories.map((repo) => {
                  const openPrs = repo.snapshot?.pullRequests.filter((p) => p.state === 'open').length ?? 0;
                  return (
                    <tr
                      key={repo.id}
                      onClick={() => setSelectedRepoId(repo.id)}
                      style={{ cursor: 'pointer', background: activeRepo?.id === repo.id ? 'var(--cc-accent-subtle)' : undefined }}
                    >
                      <td>
                        <div className="cc-mono" style={{ fontWeight: 600 }}>{repo.fullName}</div>
                        <div className="cc-row-meta">
                          {repo.provider} · {repo.visibility}
                          {repo.indexedCommitSha ? ` · idx:${repo.indexedCommitSha.slice(0, 8)} (${repo.indexStatus ?? 'indexed'})` : ` · ${repo.indexStatus ?? 'not_indexed'}`}
                        </div>
                      </td>
                      <td className="cc-mono">{repo.defaultBranch}</td>
                      <td className="cc-num">{openPrs}</td>
                      <td>
                        <span className={`cc-status ${repo.syncStatus === 'synced' ? 'ok' : repo.syncStatus === 'error' ? 'danger' : ''}`}>
                          <span className="cc-status-dot" />
                          {repo.syncStatus}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="cc-btn cc-btn-sm cc-btn-primary"
                            onClick={() => void handleIndexRepo(repo.id)}
                            disabled={indexingId === repo.id}
                            title="Run incremental AST & architecture indexing"
                          >
                            <Cpu size={12} /> {indexingId === repo.id ? 'Indexing' : 'Index'}
                          </button>
                          {repo.provider === 'github' && (
                            <button
                              type="button"
                              className="cc-btn cc-btn-sm"
                              onClick={() => void handleSyncRepo(repo.id)}
                              disabled={syncingId === repo.id}
                            >
                              <RefreshCw size={12} /> {syncingId === repo.id ? 'Syncing' : 'Sync'}
                            </button>
                          )}
                          <button
                            type="button"
                            className="cc-btn cc-btn-sm cc-btn-ghost"
                            onClick={() => void handleDisconnectRepo(repo.id, repo.fullName)}
                            title="Disconnect repository"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="cc-panel">
          <div className="cc-panel-head">
            <div>
              <h2 className="cc-panel-title cc-mono">{activeRepo ? activeRepo.fullName : 'Repository Inspector'}</h2>
              {activeRepo && (
                <span className="cc-panel-sub">
                  {activeRepo.lastSyncedAt ? `Synced ${new Date(activeRepo.lastSyncedAt).toLocaleString()}` : 'Not synced yet'}
                </span>
              )}
            </div>
            {activeRepo && (
              <a href={activeRepo.url} target="_blank" rel="noopener noreferrer" className="cc-btn cc-btn-sm">
                GitHub <ArrowUpRight size={12} />
              </a>
            )}
          </div>
          {activeRepo ? (
            <div className="cc-panel-body">
              {activeRepo.lastSyncError && <div className="cc-alert error">{activeRepo.lastSyncError}</div>}
              {snap && (
                <>
                  <div className="cc-row-meta" style={{ marginBottom: 12 }}>
                    {snap.description || 'No repository description'} · {snap.language || 'Mixed'} · {snap.stars} stars · {snap.openIssuesCount} open issues
                  </div>
                  <div className="cc-tabs" style={{ marginBottom: 12 }}>
                    <button type="button" className={`cc-tab ${repoTab === 'prs' ? 'active' : ''}`} onClick={() => setRepoTab('prs')}>
                      PRs ({snap.pullRequests.length})
                    </button>
                    <button type="button" className={`cc-tab ${repoTab === 'commits' ? 'active' : ''}`} onClick={() => setRepoTab('commits')}>
                      Commits ({snap.recentCommits.length})
                    </button>
                    <button type="button" className={`cc-tab ${repoTab === 'workflows' ? 'active' : ''}`} onClick={() => setRepoTab('workflows')}>
                      CI ({snap.workflowRuns.length})
                    </button>
                    <button type="button" className={`cc-tab ${repoTab === 'branches' ? 'active' : ''}`} onClick={() => setRepoTab('branches')}>
                      Branches ({snap.branches.length})
                    </button>
                    <button type="button" className={`cc-tab ${repoTab === 'issues' ? 'active' : ''}`} onClick={() => setRepoTab('issues')}>
                      Issues ({snap.issues.length})
                    </button>
                    <button type="button" className={`cc-tab ${repoTab === 'releases' ? 'active' : ''}`} onClick={() => setRepoTab('releases')}>
                      Releases ({snap.releases.length})
                    </button>
                  </div>

                  <div className="cc-row-list">
                    {repoTab === 'prs' && (snap.pullRequests.length > 0 ? snap.pullRequests.map((pr) => (
                      <div className="cc-row-item" key={pr.number} style={{ padding: '8px 0' }}>
                        <div>
                          <div className="cc-row-title">
                            <GitPullRequest size={12} style={{ marginRight: 5, verticalAlign: 'middle' }} />
                            <a href={pr.url} target="_blank" rel="noopener noreferrer" className="cc-link">#{pr.number} {pr.title}</a>
                          </div>
                          <div className="cc-row-meta">{pr.state} · {pr.headRef} → {pr.baseRef} · {pr.author}</div>
                        </div>
                      </div>
                    )) : <div className="cc-empty">No pull requests returned.</div>)}

                    {repoTab === 'commits' && (snap.recentCommits.length > 0 ? snap.recentCommits.map((c) => (
                      <div className="cc-row-item" key={c.sha} style={{ padding: '8px 0' }}>
                        <div>
                          <div className="cc-row-title">
                            <GitCommit size={12} style={{ marginRight: 5, verticalAlign: 'middle' }} />
                            <a href={c.url} target="_blank" rel="noopener noreferrer" className="cc-link">{c.message}</a>
                          </div>
                          <div className="cc-row-meta"><span className="cc-mono">{c.sha}</span> · {c.author} · {c.date ? new Date(c.date).toLocaleString() : ''}</div>
                        </div>
                      </div>
                    )) : <div className="cc-empty">No commits returned.</div>)}

                    {repoTab === 'workflows' && (snap.workflowRuns.length > 0 ? snap.workflowRuns.map((w) => (
                      <div className="cc-row-item" key={w.id} style={{ padding: '8px 0' }}>
                        <div>
                          <div className="cc-row-title">
                            <a href={w.url} target="_blank" rel="noopener noreferrer" className="cc-link">{w.name}</a>
                          </div>
                          <div className="cc-row-meta">{w.branch} · <span className="cc-mono">{w.commitSha}</span></div>
                        </div>
                        <span className={`cc-status ${w.conclusion === 'success' ? 'ok' : w.conclusion === 'failure' ? 'danger' : 'warn'}`}>
                          {w.conclusion === 'success' ? <CheckCircle2 size={12} /> : w.conclusion === 'failure' ? <XCircle size={12} /> : <span className="cc-status-dot" />}
                          {w.conclusion || w.status}
                        </span>
                      </div>
                    )) : <div className="cc-empty">No GitHub Actions runs found.</div>)}

                    {repoTab === 'branches' && (snap.branches.length > 0 ? snap.branches.map((b) => (
                      <div className="cc-row-item" key={b.name} style={{ padding: '8px 0' }}>
                        <div className="cc-mono"><GitBranch size={12} style={{ marginRight: 5, verticalAlign: 'middle' }} />{b.name}</div>
                        <div className="cc-row-meta cc-mono">{b.sha}{b.protected ? ' · protected' : ''}</div>
                      </div>
                    )) : <div className="cc-empty">No branches returned.</div>)}

                    {repoTab === 'issues' && (snap.issues.length > 0 ? snap.issues.map((i) => (
                      <div className="cc-row-item" key={i.number} style={{ padding: '8px 0' }}>
                        <div>
                          <div className="cc-row-title">
                            <a href={i.url} target="_blank" rel="noopener noreferrer" className="cc-link">#{i.number} {i.title}</a>
                          </div>
                          <div className="cc-row-meta">{i.author}{i.labels.length ? ` · ${i.labels.join(', ')}` : ''}</div>
                        </div>
                      </div>
                    )) : <div className="cc-empty">No open issues found.</div>)}

                    {repoTab === 'releases' && (snap.releases.length > 0 ? snap.releases.map((r) => (
                      <div className="cc-row-item" key={r.id} style={{ padding: '8px 0' }}>
                        <div>
                          <div className="cc-row-title">
                            <a href={r.url} target="_blank" rel="noopener noreferrer" className="cc-link">{r.tagName} — {r.name}</a>
                          </div>
                          <div className="cc-row-meta">{r.publishedAt ? new Date(r.publishedAt).toLocaleDateString() : 'Draft'}</div>
                        </div>
                      </div>
                    )) : <div className="cc-empty">No releases published.</div>)}
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="cc-empty">Select a connected repository to inspect live GitHub telemetry.</div>
          )}
        </div>
      </div>
    </div>
  );
}
