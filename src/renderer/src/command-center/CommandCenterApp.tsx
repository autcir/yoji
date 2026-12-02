import { useCallback, useEffect, useState, type ReactElement } from 'react';
import {
  Activity,
  Bot,
  Brain,
  CheckSquare,
  FileText,
  FolderKanban,
  GitBranch,
  Inbox,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Scale,
  Search,
  ShieldCheck,
  Sliders,
  Sun,
  Terminal,
} from 'lucide-react';
import type {
  Agent,
  AgentRun,
  Approval,
  AuditEvent,
  AuthStatus,
  BrainSession,
  BudgetLimit,
  EngineeringVertical,
  GovernancePolicy,
  Incident,
  IntegrationPublic,
  KnowledgeDocument,
  MemoryEntry,
  ModelRoute,
  OrchestrationPlan,
  Organization,
  OverviewSummary,
  Project,
  Repository,
  Task,
  TeamNotification,
  UserPublic,
} from '../../../shared/commandCenter';
import './commandCenter.css';
import { ApiError, api, setSessionToken } from './apiClient';
import { AuthGate } from './AuthGate';
import { AgentsRunsView } from './views/AgentsRunsView';
import { ApprovalsInboxView } from './views/ApprovalsInboxView';
import { BrainView } from './views/BrainView';
import { DocumentsGovernanceView } from './views/DocumentsGovernanceView';
import { GovernorView } from './views/GovernorView';
import { MissionControlView } from './views/MissionControlView';
import { OverviewView } from './views/OverviewView';
import { ProjectsReposView } from './views/ProjectsReposView';
import { TasksView } from './views/TasksView';
import { VerticalsView } from './views/VerticalsView';
import {
  AUTCIR_THEMES,
  THEME_STORAGE_KEY,
  getThemeById,
  resolveThemeId,
  toggleLightDarkTheme,
  type AutCirThemeId,
} from './themes';

type NavView =
  | 'brain'
  | 'governor'
  | 'mission_control'
  | 'overview'
  | 'projects'
  | 'repositories'
  | 'tasks'
  | 'agents'
  | 'verticals'
  | 'runs'
  | 'approvals'
  | 'inbox'
  | 'documents'
  | 'governance';

const NAV_ITEMS: Array<{ id: NavView; label: string; group: string; icon: typeof LayoutDashboard }> = [
  { id: 'mission_control', label: 'Agent Manager', group: 'Intelligence', icon: Terminal },
  { id: 'brain', label: 'Brain', group: 'Intelligence', icon: Brain },
  { id: 'governor', label: 'Governor', group: 'Intelligence', icon: Scale },
  { id: 'overview', label: 'Overview', group: 'Operations', icon: LayoutDashboard },
  { id: 'projects', label: 'Projects', group: 'Engineering', icon: FolderKanban },
  { id: 'repositories', label: 'Repositories', group: 'Engineering', icon: GitBranch },
  { id: 'tasks', label: 'Tasks', group: 'Engineering', icon: CheckSquare },
  { id: 'agents', label: 'Agents', group: 'Execution', icon: Bot },
  { id: 'verticals', label: 'Verticals', group: 'Execution', icon: Layers },
  { id: 'runs', label: 'Runs', group: 'Execution', icon: Activity },
  { id: 'approvals', label: 'Approvals', group: 'Supervision', icon: ShieldCheck },
  { id: 'inbox', label: 'Inbox', group: 'Supervision', icon: Inbox },
  { id: 'documents', label: 'Knowledge', group: 'Knowledge', icon: FileText },
  { id: 'governance', label: 'Governance', group: 'Governance', icon: Sliders },
];

export function CommandCenterApp(): ReactElement {
  const [themeId, setThemeId] = useState<AutCirThemeId>(() => {
    try {
      return resolveThemeId(window.localStorage.getItem(THEME_STORAGE_KEY));
    } catch {
      return 'antigravity-dark';
    }
  });
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [user, setUser] = useState<UserPublic | null>(null);
  const [org, setOrg] = useState<Organization | null>(null);

  const [activeView, setActiveView] = useState<NavView>('mission_control');
  const [collapsed, setCollapsed] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Domain state fetched strictly from /api/v1/*
  const [overview, setOverview] = useState<OverviewSummary | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [notifications, setNotifications] = useState<TeamNotification[]>([]);
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationPublic[]>([]);
  const [members, setMembers] = useState<UserPublic[]>([]);
  const [policies, setPolicies] = useState<GovernancePolicy[]>([]);
  const [budgets, setBudgets] = useState<BudgetLimit[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditEvent[]>([]);
  const [verticals, setVerticals] = useState<EngineeringVertical[]>([]);
  const [brainSessions, setBrainSessions] = useState<BrainSession[]>([]);
  const [orchestrationPlans, setOrchestrationPlans] = useState<OrchestrationPlan[]>([]);
  const [memoryEntries, setMemoryEntries] = useState<MemoryEntry[]>([]);
  const [modelRoutes, setModelRoutes] = useState<ModelRoute[]>([]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  const handleSelectTheme = useCallback(
    (nextId: AutCirThemeId) => {
      setThemeId(nextId);
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, nextId);
      } catch {
        // Ignore storage quota / sandbox restrictions.
      }
      showToast(`Theme: ${getThemeById(nextId).name}`);
    },
    [showToast],
  );

  const handleToggleTheme = useCallback(() => {
    setThemeId((prev) => {
      const next = toggleLightDarkTheme(prev);
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 4000);
    return () => clearTimeout(t);
  }, [toastMsg]);

  const loadAuthStatus = useCallback(async () => {
    try {
      const status = await api.getAuthStatus();
      setAuthStatus(status);
      setAuthError(null);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to reach AutCir BFF (/api/v1/auth/status)');
    }
  }, []);

  useEffect(() => {
    void loadAuthStatus();
  }, [loadAuthStatus]);

  const refreshAll = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [
        meRes,
        ovRes,
        prjRes,
        repRes,
        tskRes,
        agtRes,
        runRes,
        aprRes,
        incRes,
        ntfRes,
        docRes,
        intRes,
        teamRes,
        polRes,
        bdgRes,
        vrtRes,
        brnSesRes,
        brnPlnRes,
        memRes,
        mrtRes,
      ] = await Promise.all([
        api.getMe(),
        api.getOverview(),
        api.getProjects(),
        api.getRepositories(),
        api.getTasks(),
        api.getAgents(),
        api.getRuns(),
        api.getApprovals(),
        api.getIncidents(),
        api.getNotifications(),
        api.getDocuments(),
        api.getIntegrations(),
        api.getTeam(),
        api.getPolicies(),
        api.getBudgets(),
        api.getVerticals(),
        api.getBrainSessions(),
        api.getBrainPlans(),
        api.getMemoryEntries(),
        api.getModelRoutes(),
      ]);

      setOrg(meRes.organization);
      setOverview(ovRes);
      setProjects(prjRes.projects);
      setRepositories(repRes.repositories);
      setTasks(tskRes.tasks);
      setAgents(agtRes.agents);
      setRuns(runRes.runs);
      setApprovals(aprRes.approvals);
      setIncidents(incRes.incidents);
      setNotifications(ntfRes.notifications);
      setDocuments(docRes.documents);
      setIntegrations(intRes.integrations);
      setMembers(teamRes.members);
      setPolicies(polRes.policies);
      setBudgets(bdgRes.budgets);
      setVerticals(vrtRes.verticals);
      setBrainSessions(brnSesRes.sessions);
      setOrchestrationPlans(brnPlnRes.plans);
      setMemoryEntries(memRes.entries);
      setModelRoutes(mrtRes.routes);

      try {
        const audRes = await api.getAuditLogs();
        setAuditLogs(audRes.auditLogs);
      } catch {
        setAuditLogs([]);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setSessionToken(null);
        setUser(null);
        void loadAuthStatus();
        return;
      }
      showToast(err instanceof Error ? err.message : 'Failed to load workspace data');
    } finally {
      setLoading(false);
    }
  }, [user, loadAuthStatus, showToast]);

  useEffect(() => {
    if (user) void refreshAll();
  }, [user, refreshAll]);

  // Global keyboard shortcuts (Cmd/Ctrl+K Command Palette, Cmd/Ctrl+\ Sidebar)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        setCollapsed((v) => !v);
      } else if (e.key === 'Escape' && paletteOpen) {
        setPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen]);

  async function handleLogout(): Promise<void> {
    try {
      await api.logout();
    } catch {
      // Clear local session regardless.
    }
    setSessionToken(null);
    setUser(null);
    void loadAuthStatus();
  }

  const activeTheme = getThemeById(themeId);

  if (authError) {
    return (
      <div className="cc-auth-page" data-cc-theme={themeId}>
        <div className="cc-auth-card">
          <h1 className="cc-auth-title">AutCir Control Plane Unreachable</h1>
          <p className="cc-auth-sub">{authError}</p>
          <button type="button" className="cc-btn cc-btn-primary" onClick={() => void loadAuthStatus()}>
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  if (!authStatus) {
    return (
      <div className="cc-auth-page" data-cc-theme={themeId}>
        <div className="cc-auth-sub">Connecting to AutCir DevOps Command Center...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthGate
        status={authStatus}
        theme={themeId}
        onToggleTheme={handleToggleTheme}
        onAuthenticated={(u) => setUser(u)}
      />
    );
  }

  const activeNavMeta = NAV_ITEMS.find((i) => i.id === activeView) ?? NAV_ITEMS[0];
  const groups = ['Intelligence', 'Operations', 'Engineering', 'Execution', 'Supervision', 'Knowledge', 'Governance'];

  function badgeFor(id: NavView): { count: number; alert?: boolean } | null {
    if (id === 'verticals' && verticals.length > 0) {
      return { count: verticals.length };
    }
    if (!overview) return null;
    if (id === 'approvals') {
      const n = overview.counts.pendingApprovals + overview.counts.activeIncidents;
      return n > 0 ? { count: n, alert: true } : null;
    }
    if (id === 'inbox' && overview.counts.unreadNotifications > 0) {
      return { count: overview.counts.unreadNotifications };
    }
    if (id === 'tasks' && overview.counts.openTasks > 0) {
      return { count: overview.counts.openTasks };
    }
    if (id === 'runs' && overview.counts.failedRuns > 0) {
      return { count: overview.counts.failedRuns, alert: true };
    }
    return null;
  }

  const paletteMatches = NAV_ITEMS.filter((item) =>
    item.label.toLowerCase().includes(paletteQuery.trim().toLowerCase()),
  );

  const isAgentManager = activeView === 'mission_control';
  const themeMatches = AUTCIR_THEMES.filter((t) => {
    const q = paletteQuery.trim().toLowerCase();
    if (!q) return false;
    return (
      t.name.toLowerCase().includes(q) ||
      t.family.toLowerCase().includes(q) ||
      'theme'.includes(q) ||
      'omarchy'.includes(q)
    );
  });

  return (
    <div className="cc-root" data-cc-theme={themeId}>
      {isAgentManager ? (
        <MissionControlView
          projects={projects}
          repositories={repositories}
          verticals={verticals}
          plans={orchestrationPlans}
          approvals={approvals}
          brainSessions={brainSessions}
          currentUser={user}
          organizationName={org?.name ?? authStatus.organizationName}
          erosConfigured={authStatus.erosConfigured}
          themeId={themeId}
          onSelectTheme={handleSelectTheme}
          onToggleTheme={handleToggleTheme}
          onOpenPalette={() => setPaletteOpen(true)}
          onNavigate={(v) => setActiveView(v as NavView)}
          onLogout={() => void handleLogout()}
          onRefresh={refreshAll}
          onToast={showToast}
        />
      ) : (
        <>
          {mobileNavOpen && <div className="cc-mobile-backdrop" onClick={() => setMobileNavOpen(false)} />}
          <aside className={`cc-sidebar ${collapsed ? 'collapsed' : ''} ${mobileNavOpen ? 'mobile-open' : ''}`}>
            <div className="cc-sidebar-head">
              <div className="cc-org-label">
                <span className="cc-brand-mark">AC</span>
                {!collapsed && (
                  <div style={{ minWidth: 0 }}>
                    <div className="cc-org-name">{org?.name ?? authStatus.organizationName}</div>
                    <div className="cc-org-sub">DevOps Command Center</div>
                  </div>
                )}
              </div>
              <button
                type="button"
                className="cc-btn cc-btn-ghost cc-btn-sm"
                onClick={() => setCollapsed((v) => !v)}
                title="Toggle sidebar (Cmd+\)"
              >
                {collapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
              </button>
            </div>

            <nav className="cc-nav" aria-label="Primary">
              {groups.map((group) => {
                const items = NAV_ITEMS.filter((i) => i.group === group);
                return (
                  <div key={group}>
                    {!collapsed && <div className="cc-nav-group-label">{group}</div>}
                    {items.map((item) => {
                      const Icon = item.icon;
                      const badge = badgeFor(item.id);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className={`cc-nav-item ${activeView === item.id ? 'active' : ''}`}
                          onClick={() => {
                            setActiveView(item.id);
                            setMobileNavOpen(false);
                          }}
                          title={item.label}
                        >
                          <span className="cc-nav-item-left">
                            <Icon size={15} />
                            {!collapsed && <span>{item.label}</span>}
                          </span>
                          {!collapsed && badge && (
                            <span className={`cc-nav-count ${badge.alert ? 'alert' : ''}`}>{badge.count}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </nav>

            <div className="cc-sidebar-foot">
              {!collapsed && (
                <div className="cc-user-meta">
                  <div className="cc-user-name">{user.name}</div>
                  <div className="cc-user-role">{user.role.replace('_', ' ')}</div>
                </div>
              )}
              <button type="button" className="cc-btn cc-btn-ghost cc-btn-sm" onClick={() => void handleLogout()} title="Sign out">
                <LogOut size={14} />
              </button>
            </div>
          </aside>

          <div className="cc-main">
            <header className="cc-topbar">
              <div className="cc-topbar-left">
                <button
                  type="button"
                  className="cc-btn cc-btn-ghost cc-btn-sm cc-mobile-menu-btn"
                  onClick={() => setMobileNavOpen((v) => !v)}
                  aria-label="Toggle navigation menu"
                >
                  <Menu size={16} />
                </button>
                <button
                  type="button"
                  className="cc-btn cc-btn-ghost cc-btn-sm"
                  onClick={() => setActiveView('mission_control')}
                  title="Return to Antigravity Agent Manager"
                >
                  <Terminal size={13} />
                  Agent Manager
                </button>
                <span className="cc-topbar-meta">/</span>
                <h1 className="cc-page-title">{activeNavMeta.label}</h1>
                <span className="cc-topbar-meta cc-hide-sm">
                  · {authStatus.erosConfigured ? 'EROS Connected' : 'Standalone Mode'}
                </span>
              </div>
              <div className="cc-topbar-actions">
                <button type="button" className="cc-btn cc-btn-sm" onClick={() => setPaletteOpen(true)}>
                  <Search size={13} /> Jump <span className="cc-kbd">⌘K</span>
                </button>
                <button
                  type="button"
                  className="cc-btn cc-btn-sm"
                  onClick={handleToggleTheme}
                  title={`Current theme: ${activeTheme.name} — toggle light/dark`}
                >
                  {activeTheme.mode === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
                  {activeTheme.name}
                </button>
              </div>
            </header>

            <main className="cc-content">
              {activeView === 'brain' && (
                <BrainView
                  sessions={brainSessions}
                  plans={orchestrationPlans}
                  verticals={verticals}
                  projects={projects}
                  agents={agents}
                  approvals={approvals}
                  memoryEntries={memoryEntries}
                  modelRoutes={modelRoutes}
                  currentUser={user}
                  onRefresh={refreshAll}
                  onToast={showToast}
                  onNavigate={(v) => setActiveView(v as NavView)}
                />
              )}

              {activeView === 'governor' && (
                <GovernorView
                  projects={projects}
                  verticals={verticals}
                  currentUser={user}
                  onRefresh={refreshAll}
                  onToast={showToast}
                />
              )}

          {activeView === 'overview' && (
            <OverviewView
              overview={overview}
              loading={loading}
              onRefresh={() => void refreshAll()}
              onNavigate={(v) => setActiveView(v as NavView)}
              onQuickAction={(kind) => {
                if (kind === 'project') setActiveView('projects');
                else if (kind === 'repo') setActiveView('repositories');
                else if (kind === 'task') setActiveView('tasks');
                else setActiveView('approvals');
              }}
            />
          )}

          {(activeView === 'projects' || activeView === 'repositories') && (
            <ProjectsReposView
              mode={activeView}
              projects={projects}
              repositories={repositories}
              tasks={tasks}
              members={members}
              verticals={verticals}
              onRefresh={refreshAll}
              onToast={showToast}
            />
          )}

          {activeView === 'tasks' && (
            <TasksView
              tasks={tasks}
              projects={projects}
              repositories={repositories}
              members={members}
              agents={agents}
              currentUser={user}
              onRefresh={refreshAll}
              onToast={showToast}
            />
          )}

          {(activeView === 'agents' || activeView === 'runs') && (
            <AgentsRunsView
              mode={activeView}
              agents={agents}
              runs={runs}
              projects={projects}
              repositories={repositories}
              tasks={tasks}
              verticals={verticals}
              onRefresh={refreshAll}
              onToast={showToast}
            />
          )}

          {activeView === 'verticals' && (
            <VerticalsView
              verticals={verticals}
              agents={agents}
              tasks={tasks}
              plans={orchestrationPlans}
              memoryEntries={memoryEntries}
              repositories={repositories}
              modelRoutes={modelRoutes}
              onRefresh={refreshAll}
              onToast={showToast}
            />
          )}

          {(activeView === 'approvals' || activeView === 'inbox') && (
            <ApprovalsInboxView
              mode={activeView}
              approvals={approvals}
              incidents={incidents}
              notifications={notifications}
              projects={projects}
              currentUser={user}
              onRefresh={refreshAll}
              onToast={showToast}
            />
          )}

          {(activeView === 'documents' || activeView === 'governance') && (
            <DocumentsGovernanceView
              mode={activeView}
              documents={documents}
              memoryEntries={memoryEntries}
              verticals={verticals}
              modelRoutes={modelRoutes}
              projects={projects}
              repositories={repositories}
              members={members}
              integrations={integrations}
              policies={policies}
              budgets={budgets}
              auditLogs={auditLogs}
              currentUser={user}
              onRefresh={refreshAll}
              onToast={showToast}
            />
          )}
        </main>
      </div>
        </>
      )}

      {paletteOpen && (
        <div className="cc-overlay" onClick={() => setPaletteOpen(false)}>
          <div className="cc-modal" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="cc-modal-head">
              <h2 className="cc-modal-title">Command Palette</h2>
              <span className="cc-kbd">ESC</span>
            </div>
            <input
              autoFocus
              className="cc-input"
              placeholder="Jump to view or switch theme (Catppuccin, Claude, Tokyo Night)..."
              value={paletteQuery}
              onChange={(e) => setPaletteQuery(e.target.value)}
            />
            <div className="cc-row-list" style={{ marginTop: 10, maxHeight: 340, overflowY: 'auto' }}>
              {paletteMatches.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="cc-nav-item"
                    onClick={() => {
                      setActiveView(item.id);
                      setPaletteOpen(false);
                      setPaletteQuery('');
                    }}
                  >
                    <span className="cc-nav-item-left">
                      <Icon size={14} />
                      <span>{item.label}</span>
                    </span>
                    <span className="cc-row-meta">{item.group}</span>
                  </button>
                );
              })}
              {themeMatches.map((t) => (
                <button
                  key={`pal-theme-${t.id}`}
                  type="button"
                  className="cc-nav-item"
                  onClick={() => {
                    handleSelectTheme(t.id);
                    setPaletteOpen(false);
                    setPaletteQuery('');
                  }}
                >
                  <span className="cc-nav-item-left">
                    <Palette size={14} style={{ color: t.palette.accent }} />
                    <span>Theme: {t.name}</span>
                  </span>
                  <span className="cc-row-meta">{t.family}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {toastMsg && <div className="cc-toast" role="status">{toastMsg}</div>}
    </div>
  );
}
