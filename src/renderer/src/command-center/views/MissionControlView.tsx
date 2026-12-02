import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
} from 'react';
import {
  Activity,
  Bot,
  Brain,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileText,
  FolderGit2,
  FolderKanban,
  GitBranch,
  Inbox,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  ListChecks,
  LogOut,
  Moon,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Scale,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Square,
  Sun,
  Terminal,
} from 'lucide-react';
import type {
  Agent,
  Approval,
  AutonomousMandate,
  BrainSession,
  CapabilityActivationSnapshot,
  ClosedLoopWorkflow,
  DaemonRuntimeState,
  EngineeringVertical,
  HerdrCliProfile,
  HerdrRoutingRecommendation,
  HerdrRuntimeStatus,
  HerdrSession,
  ModelComparisonReport,
  ModelRole,
  ModelRoute,
  OrchestrationPlan,
  OrchestrationStep,
  PortfolioReadinessReport,
  PortfolioSignal,
  Project,
  Repository,
  UserPublic,
} from '../../../../shared/commandCenter';
import { api } from '../apiClient';
import {
  computeInboxSummary,
  formatRelativeTime,
  groupMissionsByWorkspace,
  groupPlanStepsByLane,
  humanStatus,
  starterPromptsForVertical,
  toneForStatus,
  type ArtifactComment,
} from '../agentManagerHelpers';
import { getThemeById, type AutCirThemeId } from '../themes';
import { AgentManagerInspector, type InspectorTab } from './AgentManagerInspector';
import { AntigravityComposer, type ComposerMode } from './AntigravityComposer';
import { ThemeStudioView } from './ThemeStudioView';

interface Props {
  projects: Project[];
  repositories: Repository[];
  verticals: EngineeringVertical[];
  plans: OrchestrationPlan[];
  approvals: Approval[];
  brainSessions: BrainSession[];
  currentUser: UserPublic;
  organizationName: string;
  erosConfigured: boolean;
  themeId: AutCirThemeId;
  onSelectTheme: (themeId: AutCirThemeId) => void;
  onToggleTheme: () => void;
  onOpenPalette: () => void;
  onNavigate: (view: string) => void;
  onLogout: () => void;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

type CenterMode = 'agent_thread' | 'inbox' | 'parallel_grid' | 'herdr_fleet' | 'themes';

const DEVOPS_MODULES = [
  { id: 'brain', label: 'Central Brain', icon: Brain },
  { id: 'governor', label: 'Governor', icon: Scale },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'repositories', label: 'Repositories', icon: GitBranch },
  { id: 'tasks', label: 'Tasks', icon: CheckSquare },
  { id: 'approvals', label: 'Approvals', icon: ShieldCheck },
  { id: 'verticals', label: 'Verticals', icon: Layers },
  { id: 'agents', label: 'Agent Fleet', icon: Bot },
  { id: 'runs', label: 'Runs', icon: Activity },
  { id: 'documents', label: 'Knowledge', icon: FileText },
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'governance', label: 'Governance', icon: Sliders },
];

export function MissionControlView({
  projects,
  repositories,
  verticals,
  plans,
  approvals,
  brainSessions,
  currentUser,
  organizationName,
  erosConfigured,
  themeId,
  onSelectTheme,
  onToggleTheme,
  onOpenPalette,
  onNavigate,
  onLogout,
  onRefresh,
  onToast,
}: Props): ReactElement {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Core Phase 11 + Herdr state
  const [latestCapabilities, setLatestCapabilities] = useState<CapabilityActivationSnapshot | null>(null);
  const [otlpConfig, setOtlpConfig] = useState<{ endpointUrl: string; credentialSource: 'vault' | 'env' | 'none' }>({
    endpointUrl: '',
    credentialSource: 'none',
  });
  const [modelRoutes, setModelRoutes] = useState<Array<ModelRoute & { hasSecret?: boolean; secretSource?: string }>>([]);
  const [modelComparisons, setModelComparisons] = useState<ModelComparisonReport[]>([]);
  const [mandates, setMandates] = useState<AutonomousMandate[]>([]);
  const [signals, setSignals] = useState<PortfolioSignal[]>([]);
  const [workflows, setWorkflows] = useState<ClosedLoopWorkflow[]>([]);
  const [daemonState, setDaemonState] = useState<(DaemonRuntimeState & { processedIdempotencyKeysCount: number }) | null>(null);
  const [readiness, setReadiness] = useState<PortfolioReadinessReport | null>(null);
  const [defaultMandatePrompt, setDefaultMandatePrompt] = useState('');

  // Herdr Execution Fabric state
  const [herdrRuntime, setHerdrRuntime] = useState<HerdrRuntimeStatus | null>(null);
  const [herdrCatalog, setHerdrCatalog] = useState<HerdrCliProfile[]>([]);
  const [herdrSessions, setHerdrSessions] = useState<HerdrSession[]>([]);
  const [herdrAgents, setHerdrAgents] = useState<Agent[]>([]);
  const [verticalCliBindings, setVerticalCliBindings] = useState<Record<string, string>>({});
  const [planRoutingPreview, setPlanRoutingPreview] = useState<HerdrRoutingRecommendation[]>([]);

  // Antigravity Layout & Resizable Panes State
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [workspacesOpen, setWorkspacesOpen] = useState(true);
  const [agentsOpen, setAgentsOpen] = useState(true);
  const [devopsOpen, setDevopsOpen] = useState(false);
  const [traceOpen, setTraceOpen] = useState(true);

  const [centerMode, setCenterMode] = useState<CenterMode>('agent_thread');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('artifacts');
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorWidth, setInspectorWidth] = useState(410);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalHeight, setTerminalHeight] = useState(210);
  const [sidebarFilter, setSidebarFilter] = useState('');

  const [selectedVerticalId, setSelectedVerticalId] = useState<string>('v02-backend');
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [expandedStageIdx, setExpandedStageIdx] = useState<Record<string, boolean>>({});
  const [artifactComments, setArtifactComments] = useState<ArtifactComment[]>([]);

  // Composer & Terminal State
  const [composerMode, setComposerMode] = useState<ComposerMode>('planning');
  const [dockRepoId, setDockRepoId] = useState<string>('');
  const [dockCliId, setDockCliId] = useState<string>('claude-code');
  const [dockPrompt, setDockPrompt] = useState<string>('');
  const [terminalInput, setTerminalInput] = useState<string>('');
  const [selectedPlanIdForRoute, setSelectedPlanIdForRoute] = useState<string>('');

  // Parallel Grid Command Wall State
  const [gridVerticalId, setGridVerticalId] = useState<string>('v02-backend');
  const [gridCliId, setGridCliId] = useState<string>('claude-code');
  const [gridPrompt, setGridPrompt] = useState<string>('');
  const [broadcastText, setBroadcastText] = useState<string>('');
  const [tileInputs, setTileInputs] = useState<Record<string, string>>({});

  // Inspector form state
  const [credRouteId, setCredRouteId] = useState<string>('mrt-chief-inkling-2-mini');
  const [credEndpoint, setCredEndpoint] = useState<string>('');
  const [credApiKey, setCredApiKey] = useState<string>('');
  const [otlpEndpointInput, setOtlpEndpointInput] = useState<string>('');
  const [otlpHeaderInput, setOtlpHeaderInput] = useState<string>('');
  const [compareRole, setCompareRole] = useState<ModelRole>('chief_intelligence');
  const [showAddCandidate, setShowAddCandidate] = useState(false);
  const [candName, setCandName] = useState('');
  const [candModelId, setCandModelId] = useState('');
  const [candEndpoint, setCandEndpoint] = useState('');
  const [showMandateForm, setShowMandateForm] = useState(false);
  const [mandateRepoId, setMandateRepoId] = useState('');
  const [mandateTitle, setMandateTitle] = useState('');
  const [mandatePrompt, setMandatePrompt] = useState('');
  const [mandateInterval, setMandateInterval] = useState('300');
  const [mandateBudget, setMandateBudget] = useState('25');

  const dragModeRef = useRef<null | 'inspector' | 'terminal'>(null);

  const canManage = ['owner', 'admin', 'tech_lead', 'devops', 'developer'].includes(currentUser.role);
  const canGovern = ['owner', 'admin', 'devops'].includes(currentUser.role);
  const canApprove = ['owner', 'admin', 'tech_lead', 'devops', 'reviewer'].includes(currentUser.role);
  const activeTheme = useMemo(() => getThemeById(themeId), [themeId]);

  const loadData = useCallback(async () => {
    try {
      const [autoRes, herdrRes] = await Promise.all([api.getAutonomousOverview(), api.getHerdrStatus()]);
      setLatestCapabilities(autoRes.latestCapabilities);
      setOtlpConfig(autoRes.otlpConfig);
      setOtlpEndpointInput(autoRes.otlpConfig.endpointUrl || '');
      setModelRoutes(autoRes.modelRoutes);
      setModelComparisons(autoRes.modelComparisons);
      setMandates(autoRes.mandates);
      setSignals(autoRes.signals);
      setWorkflows(autoRes.workflows);
      setDaemonState(autoRes.daemonState);
      setReadiness(autoRes.readiness);
      setDefaultMandatePrompt(autoRes.defaultMandatePrompt);
      setMandatePrompt((prev) => prev || autoRes.defaultMandatePrompt);

      setHerdrRuntime(herdrRes.runtime);
      setHerdrCatalog(herdrRes.catalog);
      setHerdrSessions(herdrRes.sessions);
      setHerdrAgents(herdrRes.registeredAgents);
      setVerticalCliBindings(herdrRes.verticalCliBindings);

      setSelectedSessionId((prev) => prev ?? herdrRes.sessions[0]?.id ?? null);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load Agent Manager');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!dockRepoId && repositories.length > 0) setDockRepoId(repositories[0].id);
    if (!mandateRepoId && repositories.length > 0) setMandateRepoId(repositories[0].id);
    if (!selectedPlanIdForRoute && plans.length > 0) setSelectedPlanIdForRoute(plans[0].id);
  }, [repositories, plans, dockRepoId, mandateRepoId, selectedPlanIdForRoute]);

  useEffect(() => {
    const bound = verticalCliBindings[selectedVerticalId];
    if (bound) setDockCliId(bound);
  }, [selectedVerticalId, verticalCliBindings]);

  // IDE Keyboard Shortcuts (Cmd/Ctrl+B, Cmd/Ctrl+J, Cmd/Ctrl+., Cmd/Ctrl+Shift+N, Cmd/Ctrl+Shift+T)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'b' && !e.shiftKey) {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if (key === 'j' && !e.shiftKey) {
        e.preventDefault();
        setTerminalOpen((v) => !v);
      } else if (e.key === '.') {
        e.preventDefault();
        setInspectorOpen((v) => !v);
      } else if (e.shiftKey && key === 'n') {
        e.preventDefault();
        setSelectedWorkflowId(null);
        setSelectedPlanId(null);
        setCenterMode('agent_thread');
        setInspectorOpen(false);
      } else if (e.shiftKey && key === 't') {
        e.preventDefault();
        setCenterMode('themes');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Split Pane Drag Handlers
  const startInspectorResize = (e: ReactMouseEvent) => {
    e.preventDefault();
    dragModeRef.current = 'inspector';
    const startX = e.clientX;
    const startWidth = inspectorWidth;
    const onMove = (mv: MouseEvent) => {
      const next = Math.max(320, Math.min(680, startWidth + (startX - mv.clientX)));
      setInspectorWidth(next);
    };
    const onUp = () => {
      dragModeRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startTerminalResize = (e: ReactMouseEvent) => {
    e.preventDefault();
    dragModeRef.current = 'terminal';
    const startY = e.clientY;
    const startHeight = terminalHeight;
    const onMove = (mv: MouseEvent) => {
      const next = Math.max(150, Math.min(440, startHeight + (startY - mv.clientY)));
      setTerminalHeight(next);
    };
    const onUp = () => {
      dragModeRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const activeVertical = useMemo(
    () => verticals.find((v) => v.id === selectedVerticalId) ?? verticals[0],
    [verticals, selectedVerticalId],
  );
  const activeWorkflow = useMemo(
    () => (selectedWorkflowId ? workflows.find((w) => w.id === selectedWorkflowId) ?? null : null),
    [workflows, selectedWorkflowId],
  );
  const activePlan = useMemo(() => {
    if (selectedPlanId) return plans.find((p) => p.id === selectedPlanId) ?? null;
    if (activeWorkflow?.planId) return plans.find((p) => p.id === activeWorkflow.planId) ?? null;
    return null;
  }, [plans, selectedPlanId, activeWorkflow]);
  const activeSession = useMemo(
    () => herdrSessions.find((s) => s.id === selectedSessionId) ?? herdrSessions[0] ?? null,
    [herdrSessions, selectedSessionId],
  );
  const cliNameById = useMemo(() => {
    const m = new Map<string, HerdrCliProfile>();
    for (const c of herdrCatalog) m.set(c.id, c);
    return m;
  }, [herdrCatalog]);

  const inbox = useMemo(
    () => computeInboxSummary(workflows, approvals, signals),
    [workflows, approvals, signals],
  );

  const workspaceGroups = useMemo(
    () => groupMissionsByWorkspace(repositories, workflows, plans, sidebarFilter),
    [repositories, workflows, plans, sidebarFilter],
  );

  const filteredVerticals = useMemo(() => {
    const q = sidebarFilter.trim().toLowerCase();
    if (!q) return verticals;
    return verticals.filter((v) => {
      const boundName = cliNameById.get(verticalCliBindings[v.id] || '')?.name || '';
      return (
        v.name.toLowerCase().includes(q) ||
        v.code.toLowerCase().includes(q) ||
        boundName.toLowerCase().includes(q)
      );
    });
  }, [verticals, sidebarFilter, cliNameById, verticalCliBindings]);

  const activePtyCount = useMemo(
    () => herdrSessions.filter((s) => s.state !== 'stopped').length,
    [herdrSessions],
  );

  const recentMissions = useMemo(() => {
    const all = workspaceGroups.flatMap((g) => g.missions.map((m) => ({ ...m, workspaceName: g.name })));
    return all.sort((a, b) => Date.parse(b.timestamp || '0') - Date.parse(a.timestamp || '0')).slice(0, 4);
  }, [workspaceGroups]);

  const activePlanLanes = useMemo(
    () => (activePlan ? groupPlanStepsByLane(activePlan.steps) : []),
    [activePlan],
  );

  const handleBindVerticalCli = async (verticalId: string, cliId: string) => {
    setBusy(true);
    try {
      const res = await api.bindVerticalToHerdrCli(verticalId, cliId);
      setVerticalCliBindings(res.verticalCliBindings);
      if (verticalId === selectedVerticalId) setDockCliId(cliId);
      onToast(`Assigned ${cliNameById.get(cliId)?.name || cliId} to ${verticalId}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Binding update failed');
    } finally {
      setBusy(false);
    }
  };

  const dispatchMission = async (overridePrompt?: string) => {
    const promptText = (overridePrompt ?? dockPrompt).trim();
    if (!promptText) {
      onToast('Enter a DevOps objective or task to launch.');
      return;
    }
    setBusy(true);
    try {
      const repo = repositories.find((r) => r.id === dockRepoId);
      const projectId = repo?.projectId ?? projects[0]?.id;

      if (composerMode === 'planning') {
        let sessionId = brainSessions[0]?.id;
        if (!sessionId) {
          const created = await api.createBrainSession({
            title: `${activeVertical?.code || 'AG'} · ${promptText.slice(0, 48)}`,
            projectId,
          });
          sessionId = created.session.id;
        }
        const brainRes = await api.sendBrainMessage(sessionId, {
          content: promptText,
          projectId,
          createTasks: true,
        });
        setSelectedWorkflowId(null);
        setSelectedPlanId(brainRes.plan.id);
        setSelectedPlanIdForRoute(brainRes.plan.id);
        try {
          const routeRes = await api.routePlanToHerdr(brainRes.plan.id, true);
          setPlanRoutingPreview(routeRes.recommendations);
          if (routeRes.createdSessions.length > 0) {
            setSelectedSessionId(routeRes.createdSessions[0].id);
            setTerminalOpen(true);
          }
          onToast(
            `Plan ${brainRes.plan.id} created (${brainRes.plan.steps.length} steps) & dispatched ${routeRes.createdSessions.length} Herdr CLI pane(s)`,
          );
        } catch {
          onToast(`Brain plan ${brainRes.plan.id} created (${brainRes.plan.steps.length} steps)`);
        }
        setDockPrompt('');
        setCenterMode('agent_thread');
        setInspectorTab('artifacts');
        setInspectorOpen(true);
        await Promise.all([loadData(), onRefresh()]);
      } else {
        const res = await api.spawnHerdrSession({
          cliId: dockCliId,
          projectId,
          repositoryId: repo?.id,
          verticalId: selectedVerticalId,
          title: `${activeVertical?.code || 'AGT'} · ${promptText.slice(0, 64)}`,
          initialPrompt: promptText,
        });
        setSelectedSessionId(res.session.id);
        setTerminalOpen(true);
        setDockPrompt('');
        onToast(
          res.session.executionMode === 'live_herdr_cli'
            ? `Spawned live Herdr pane ${res.session.paneId} (${res.session.cliName})`
            : `Registered Herdr session ${res.session.paneId} (Herdr CLI not installed on this host)`,
        );
        await loadData();
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Mission dispatch failed');
    } finally {
      setBusy(false);
    }
  };

  const handleAddArtifactComment = (targetKey: string, targetLabel: string, body: string) => {
    const item: ArtifactComment = {
      id: `cmt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      targetKey,
      targetLabel,
      author: currentUser.name,
      body,
      createdAt: new Date().toISOString(),
      sentToAgent: false,
    };
    setArtifactComments((prev) => [item, ...prev]);
    onToast(`Added inline review comment on ${targetLabel}`);
  };

  const handleSendCommentToAgent = async (comment: ArtifactComment) => {
    setBusy(true);
    try {
      const feedbackMessage = `[Artifact Review Feedback on ${comment.targetLabel}]: ${comment.body}`;
      if (activeSession && activeSession.state !== 'stopped') {
        await api.sendHerdrSessionPrompt(activeSession.id, feedbackMessage);
        onToast(`Dispatched review feedback to ${activeSession.cliName} (${activeSession.paneId})`);
      } else {
        const repo = repositories.find((r) => r.id === dockRepoId);
        const projectId = repo?.projectId ?? projects[0]?.id;
        let sessionId = brainSessions[0]?.id;
        if (!sessionId) {
          const created = await api.createBrainSession({
            title: `Review Feedback · ${comment.targetLabel}`,
            projectId,
          });
          sessionId = created.session.id;
        }
        await api.sendBrainMessage(sessionId, {
          content: feedbackMessage,
          projectId,
          createTasks: false,
        });
        onToast('Sent inline review feedback to Central Brain');
      }
      setArtifactComments((prev) =>
        prev.map((c) => (c.id === comment.id ? { ...c, sentToAgent: true } : c)),
      );
      await Promise.all([loadData(), onRefresh()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to send feedback');
    } finally {
      setBusy(false);
    }
  };

  const handleRunStepOnHerdr = async (step: OrchestrationStep) => {
    setBusy(true);
    try {
      const cliId = verticalCliBindings[step.verticalId] || 'claude-code';
      const repo = repositories.find((r) => r.id === dockRepoId);
      const res = await api.spawnHerdrSession({
        cliId,
        projectId: activePlan?.projectId ?? repo?.projectId ?? projects[0]?.id,
        repositoryId: repo?.id,
        verticalId: step.verticalId,
        planId: activePlan?.id,
        title: `${step.verticalId} · ${step.title.slice(0, 56)}`,
        initialPrompt: `Execute plan step "${step.title}" for ${step.verticalId} (risk=${step.riskLevel || 'low'}).`,
      });
      setSelectedSessionId(res.session.id);
      setTerminalOpen(true);
      onToast(`Spawned ${res.session.cliName} (${res.session.paneId}) for ${step.verticalId}`);
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to launch step on Herdr');
    } finally {
      setBusy(false);
    }
  };

  const handleSpawnParallelSquad = async () => {
    setBusy(true);
    try {
      const repo = repositories.find((r) => r.id === dockRepoId);
      const projectId = repo?.projectId ?? projects[0]?.id;
      const squad = [
        {
          verticalId: 'v02-backend',
          cliId: verticalCliBindings['v02-backend'] || 'claude-code',
          title: 'V02 Backend · API & Service Verification',
          prompt: 'Inspect backend API routes, verify auth guards, and run unit tests.',
        },
        {
          verticalId: 'v03-frontend',
          cliId: verticalCliBindings['v03-frontend'] || 'codex-cli',
          title: 'V03 Frontend · UI & Responsive Audit',
          prompt: 'Audit component responsiveness, theme contrast, and type safety.',
        },
        {
          verticalId: 'v04-security',
          cliId: verticalCliBindings['v04-security'] || 'opencode',
          title: 'V04 Security · Dependency & Policy Review',
          prompt: 'Inspect dependency tree, RBAC boundaries, and credential redaction.',
        },
      ];
      const spawned: HerdrSession[] = [];
      for (const member of squad) {
        const res = await api.spawnHerdrSession({
          cliId: member.cliId,
          projectId,
          repositoryId: repo?.id,
          verticalId: member.verticalId,
          title: member.title,
          initialPrompt: member.prompt,
        });
        spawned.push(res.session);
      }
      if (spawned[0]) setSelectedSessionId(spawned[0].id);
      setCenterMode('parallel_grid');
      onToast(`Spawned ${spawned.length} parallel Vertical Agents across Herdr CLIs`);
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to spawn parallel squad');
    } finally {
      setBusy(false);
    }
  };

  const handleSpawnCustomGridPane = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const repo = repositories.find((r) => r.id === dockRepoId);
      const v = verticals.find((item) => item.id === gridVerticalId);
      const prompt = gridPrompt.trim() || `Inspect workspace as ${v?.code || gridVerticalId} ${v?.name || ''}.`;
      const res = await api.spawnHerdrSession({
        cliId: gridCliId,
        projectId: repo?.projectId ?? projects[0]?.id,
        repositoryId: repo?.id,
        verticalId: gridVerticalId,
        title: `${v?.code || 'AGT'} · ${prompt.slice(0, 54)}`,
        initialPrompt: prompt,
      });
      setGridPrompt('');
      setSelectedSessionId(res.session.id);
      onToast(`Spawned ${res.session.cliName} pane ${res.session.paneId}`);
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to spawn pane');
    } finally {
      setBusy(false);
    }
  };

  const handleBroadcastAllPanes = async (e: FormEvent) => {
    e.preventDefault();
    const msg = broadcastText.trim();
    if (!msg) return;
    const activeList = herdrSessions.filter((s) => s.state !== 'stopped');
    if (activeList.length === 0) {
      onToast('No active Herdr panes to broadcast to.');
      return;
    }
    setBusy(true);
    try {
      await Promise.all(activeList.map((s) => api.sendHerdrSessionPrompt(s.id, msg)));
      setBroadcastText('');
      onToast(`Broadcast prompt dispatched to ${activeList.length} active Herdr pane(s)`);
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Broadcast failed');
    } finally {
      setBusy(false);
    }
  };

  const handleStopAllPanes = async () => {
    const activeList = herdrSessions.filter((s) => s.state !== 'stopped');
    if (activeList.length === 0) return;
    setBusy(true);
    try {
      await Promise.all(activeList.map((s) => api.stopHerdrSession(s.id)));
      onToast(`Stopped ${activeList.length} Herdr pane(s)`);
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to stop panes');
    } finally {
      setBusy(false);
    }
  };

  const handleSendTilePrompt = async (e: FormEvent, session: HerdrSession) => {
    e.preventDefault();
    const msg = (tileInputs[session.id] || '').trim();
    if (!msg) return;
    setBusy(true);
    try {
      await api.sendHerdrSessionPrompt(session.id, msg);
      setTileInputs((prev) => ({ ...prev, [session.id]: '' }));
      onToast(`Sent command to ${session.paneId}`);
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Send failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSendTerminalPrompt = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeSession || !terminalInput.trim()) return;
    setBusy(true);
    try {
      const res = await api.sendHerdrSessionPrompt(activeSession.id, terminalInput.trim());
      setTerminalInput('');
      onToast(res.dispatch.ok ? `Sent prompt to ${activeSession.paneId}` : res.dispatch.detail);
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to dispatch prompt');
    } finally {
      setBusy(false);
    }
  };

  const handleCaptureTerminal = async (sessionId: string) => {
    setBusy(true);
    try {
      const res = await api.captureHerdrSessionOutput(sessionId);
      onToast(res.captureOk ? 'Captured live Herdr terminal buffer' : 'Herdr binary not installed locally');
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Capture failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCollectEvidence = async (session: HerdrSession) => {
    setBusy(true);
    try {
      const res = await api.collectHerdrSessionEvidence(
        session.id,
        session.planId || activePlan?.id || selectedPlanIdForRoute || undefined,
      );
      onToast(res.evidence.summary);
      setInspectorTab('artifacts');
      setInspectorOpen(true);
      await Promise.all([loadData(), onRefresh()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Evidence extraction failed');
    } finally {
      setBusy(false);
    }
  };

  const handleStopSession = async (sessionId: string) => {
    setBusy(true);
    try {
      await api.stopHerdrSession(sessionId);
      onToast('Herdr session stopped');
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Stop failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterHerdrCli = async (cliId: string) => {
    setBusy(true);
    try {
      const res = await api.registerHerdrCliAgent(cliId);
      onToast(
        res.alreadyRegistered
          ? `${res.agent.name} is already in Unified Agent Registry`
          : `Registered ${res.agent.name} into Unified Agent Registry`,
      );
      await Promise.all([loadData(), onRefresh()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRoutePlanToHerdr = async (planId: string, spawnSessions: boolean) => {
    if (!planId) {
      onToast('Create a Brain plan first to route steps across Herdr CLIs.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.routePlanToHerdr(planId, spawnSessions);
      setPlanRoutingPreview(res.recommendations);
      if (res.createdSessions.length > 0) {
        setSelectedSessionId(res.createdSessions[0].id);
        setTerminalOpen(true);
        onToast(`Spawned ${res.createdSessions.length} parallel Herdr CLI pane(s) for ${res.planId}`);
      } else {
        onToast(`Computed multi-CLI routing matrix for ${res.recommendations.length} step(s)`);
      }
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Plan routing failed');
    } finally {
      setBusy(false);
    }
  };

  const handleProbeCapabilities = async () => {
    setBusy(true);
    try {
      const res = await api.probeLiveCapabilities();
      setLatestCapabilities(res.snapshot);
      setInspectorTab('capabilities');
      setInspectorOpen(true);
      onToast(`Live Capability Probe: ${res.snapshot.connectedCount}/${res.snapshot.totalCount} connected`);
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Capability probe failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveModelCreds = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.updateCapabilityCredentials({
        targetType: 'model_route',
        routeId: credRouteId,
        endpointUrl: credEndpoint,
        apiKey: credApiKey || undefined,
      });
      setCredApiKey('');
      onToast('Saved server-side model endpoint & encrypted credentials');
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Credential update failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveOtlpCreds = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.updateCapabilityCredentials({
        targetType: 'otlp',
        otlpEndpoint: otlpEndpointInput,
        otlpAuthHeader: otlpHeaderInput || undefined,
      });
      setOtlpHeaderInput('');
      onToast('Saved OpenTelemetry OTLP collector configuration');
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'OTLP config update failed');
    } finally {
      setBusy(false);
    }
  };

  const handleAddCandidate = async (e: FormEvent) => {
    e.preventDefault();
    if (!candName.trim() || !candModelId.trim()) return;
    setBusy(true);
    try {
      await api.addModelCandidate({
        name: candName.trim(),
        modelId: candModelId.trim(),
        role: compareRole,
        endpointUrl: candEndpoint.trim() || undefined,
      });
      setCandName('');
      setCandModelId('');
      setCandEndpoint('');
      setShowAddCandidate(false);
      onToast('Added benchmark candidate model');
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to add candidate');
    } finally {
      setBusy(false);
    }
  };

  const handleRunComparison = async () => {
    setBusy(true);
    try {
      const res = await api.compareModelsForRole({ targetRole: compareRole, autoSelect: true });
      onToast(`Model Comparison (${compareRole}): ${humanStatus(res.report.selectionDecision)}`);
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Comparison failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateMandate = async (e: FormEvent) => {
    e.preventDefault();
    if (!mandateRepoId) {
      onToast('Attach a repository first (Repositories) to assign a permanent mandate.');
      return;
    }
    setBusy(true);
    try {
      await api.createAutonomousMandate({
        repositoryId: mandateRepoId,
        title: mandateTitle.trim() || undefined,
        mandatePrompt: mandatePrompt.trim() || defaultMandatePrompt,
        intervalSeconds: Number(mandateInterval) || 300,
        maxCycleBudgetUsd: Number(mandateBudget) || 25,
      });
      setMandateTitle('');
      setShowMandateForm(false);
      onToast('Permanent repository mandate assigned to Engineering Governor');
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create mandate');
    } finally {
      setBusy(false);
    }
  };

  const handleRunMandateNow = async (mandateId: string) => {
    setBusy(true);
    try {
      const res = await api.runMandateCycleNow(mandateId);
      if (res.workflows.length > 0) {
        setSelectedWorkflowId(res.workflows[0].id);
        setSelectedPlanId(null);
        setCenterMode('agent_thread');
        setInspectorOpen(true);
      }
      onToast(res.summary);
      await Promise.all([loadData(), onRefresh()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Mandate cycle failed');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleMandateStatus = async (mandateId: string, nextStatus: 'active' | 'paused') => {
    setBusy(true);
    try {
      await api.updateAutonomousMandate(mandateId, { status: nextStatus });
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const handleAuthorizeWorkflow = async (workflowId: string, decision: 'approve' | 'reject') => {
    setBusy(true);
    try {
      await api.authorizeClosedLoopWorkflow(workflowId, {
        decision,
        note: decision === 'approve' ? 'Authorized via Agent Manager Gate' : 'Rejected via Agent Manager Gate',
      });
      onToast(
        decision === 'approve'
          ? 'Workflow authorized: executed review, verification, and Brain Memory update'
          : 'Protected workflow rejected',
      );
      await Promise.all([loadData(), onRefresh()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Authorization failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDaemonControl = async (body: { enabled?: boolean; action?: 'tick'; forceDue?: boolean }) => {
    setBusy(true);
    try {
      const res = await api.controlAutonomousDaemon(body);
      if (res.tickResult) {
        onToast(
          `Daemon tick: ${res.tickResult.mandatesEvaluated} mandate(s), ${res.tickResult.newSignalsDetected} signal(s), ${res.tickResult.workflowsLaunched} workflow(s)`,
        );
      } else {
        onToast(`Autonomous Daemon ${res.daemonState.enabled ? 'enabled' : 'paused'}`);
      }
      await Promise.all([loadData(), onRefresh()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Daemon control failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCrashRecovery = async () => {
    setBusy(true);
    try {
      const res = await api.triggerCrashRecovery();
      onToast(res.recovery.summary);
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Recovery check failed');
    } finally {
      setBusy(false);
    }
  };

  const openMissionItem = (kind: 'workflow' | 'plan', id: string) => {
    if (kind === 'workflow') {
      setSelectedWorkflowId(id);
      setSelectedPlanId(null);
    } else {
      setSelectedWorkflowId(null);
      setSelectedPlanId(id);
      setSelectedPlanIdForRoute(id);
    }
    setCenterMode('agent_thread');
    setInspectorTab('artifacts');
    setInspectorOpen(true);
  };

  if (loading) {
    return (
      <div className="ag-shell" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div className="cc-row-meta">Loading AutCir Agent Manager...</div>
      </div>
    );
  }

  const boundProfile = cliNameById.get(dockCliId);
  const starters = starterPromptsForVertical(activeVertical);
  const isHeroEmpty = centerMode === 'agent_thread' && !activeWorkflow && !activePlan;
  const userInitials = currentUser.name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const topTitle =
    centerMode === 'inbox'
      ? 'Inbox'
      : centerMode === 'parallel_grid'
        ? 'Parallel Grid'
        : centerMode === 'herdr_fleet'
          ? 'Herdr CLIs'
          : centerMode === 'themes'
            ? 'Themes'
            : activeWorkflow
              ? activeWorkflow.title
              : activePlan
                ? activePlan.objective
                : 'New mission';

  const composerElement = (compact: boolean) => (
    <AntigravityComposer
      compact={compact}
      busy={busy}
      canManage={canManage}
      composerMode={composerMode}
      onChangeMode={setComposerMode}
      dockCliId={dockCliId}
      onChangeCliId={setDockCliId}
      selectedVerticalId={selectedVerticalId}
      onChangeVerticalId={setSelectedVerticalId}
      dockPrompt={dockPrompt}
      onChangePrompt={setDockPrompt}
      herdrCatalog={herdrCatalog}
      verticals={verticals}
      repositories={repositories}
      verticalCliBindings={verticalCliBindings}
      onSelectRepoId={setDockRepoId}
      onSubmit={dispatchMission}
      onSpawnSquad={handleSpawnParallelSquad}
      onProbeCapabilities={handleProbeCapabilities}
      onOpenMandateForm={() => {
        setInspectorTab('mandates');
        setShowMandateForm(true);
        setInspectorOpen(true);
      }}
    />
  );

  return (
    <div className="ag-shell">
      {sidebarOpen && <div className="ag-mobile-backdrop" onClick={() => setSidebarOpen(false)} />}

      {/* UNIFIED ANTIGRAVITY LEFT SIDEBAR */}
      <aside className={`ag-sidebar ${sidebarOpen ? '' : 'collapsed'}`} aria-label="Agent Manager Navigation">
        <div className="ag-sidebar-head">
          <div className="ag-brand-row">
            <span className="ag-brand-glyph" aria-hidden="true">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1">
                <circle cx="12" cy="12" r="9" opacity="0.45" />
                <path d="M7.5 16.5L12 6.5l4.5 10" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M9.5 13h5" strokeLinecap="round" />
              </svg>
            </span>
            <span className="ag-brand-title">Agent Manager</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
            <button
              type="button"
              className="ag-icon-btn"
              onClick={onOpenPalette}
              title="Command Palette (Cmd+K)"
              aria-label="Open command palette"
            >
              <Search size={14} />
            </button>
            <button
              type="button"
              className="ag-icon-btn"
              onClick={() => setSidebarOpen(false)}
              title="Collapse sidebar (Cmd+B)"
              aria-label="Collapse sidebar"
            >
              <PanelLeftClose size={14} />
            </button>
          </div>
        </div>

        {/* Antigravity Primary Items: Inbox + Start mission */}
        <div className="ag-sidebar-primary">
          <button
            type="button"
            className={`ag-nav-row ${centerMode === 'inbox' ? 'active' : ''}`}
            onClick={() => setCenterMode('inbox')}
          >
            <span className="ag-nav-row-left">
              <Inbox size={15} />
              <span>Inbox</span>
            </span>
            {inbox.attentionCount > 0 && <span className="ag-nav-meta warn">{inbox.attentionCount}</span>}
          </button>

          <button
            type="button"
            className={`ag-nav-row ${isHeroEmpty ? 'active' : ''}`}
            onClick={() => {
              setSelectedWorkflowId(null);
              setSelectedPlanId(null);
              setCenterMode('agent_thread');
              setInspectorOpen(false);
            }}
          >
            <span className="ag-nav-row-left">
              <Plus size={15} />
              <span>Start mission</span>
            </span>
          </button>
        </div>

        {/* Scrollable Workspaces & 12 Specialist Agents */}
        <div className="ag-sidebar-scroll">
          <div className="ag-sidebar-search-wrap">
            <input
              aria-label="Filter workspaces and agents"
              className="ag-search"
              placeholder="Filter workspaces or CLIs..."
              value={sidebarFilter}
              onChange={(e) => setSidebarFilter(e.target.value)}
            />
          </div>

          {/* Workspaces Tree */}
          <div>
            <button
              type="button"
              className="ag-section-toggle"
              aria-expanded={workspacesOpen}
              onClick={() => setWorkspacesOpen((v) => !v)}
            >
              <span>Workspaces</span>
              {workspacesOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>

            {workspacesOpen && (
              <div className="ag-workspace-block">
                {workspaceGroups.map((group) => (
                  <div key={group.id}>
                    <div className="ag-workspace-head">
                      <span className="ag-workspace-name">
                        <FolderGit2 size={13} style={{ color: 'var(--cc-text-3)', flexShrink: 0 }} />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{group.name}</span>
                      </span>
                      <button
                        type="button"
                        className="ag-icon-btn"
                        style={{ width: 22, height: 22 }}
                        title={`New mission in ${group.name}`}
                        aria-label={`New mission in ${group.name}`}
                        onClick={() => {
                          if (group.repositoryId) setDockRepoId(group.repositoryId);
                          setSelectedWorkflowId(null);
                          setSelectedPlanId(null);
                          setCenterMode('agent_thread');
                          setInspectorOpen(false);
                        }}
                      >
                        <Plus size={12} />
                      </button>
                    </div>

                    {group.missions.length > 0 && (
                      <div className="ag-workspace-missions">
                        {group.missions.slice(0, 6).map((m) => {
                          const isActive =
                            centerMode === 'agent_thread' &&
                            ((m.kind === 'workflow' && activeWorkflow?.id === m.id) ||
                              (m.kind === 'plan' && !activeWorkflow && activePlan?.id === m.id));
                          return (
                            <button
                              key={`${m.kind}-${m.id}`}
                              type="button"
                              className={`ag-mission-row ${isActive ? 'active' : ''}`}
                              onClick={() => openMissionItem(m.kind, m.id)}
                            >
                              <div className="ag-mission-row-top">
                                <span className="ag-mission-title">{m.title}</span>
                                <span className="ag-mission-sub" style={{ flexShrink: 0 }}>
                                  {formatRelativeTime(m.timestamp)}
                                </span>
                              </div>
                              <div className="ag-mission-row-top">
                                <span className="ag-mission-sub">{m.subtitle}</span>
                                <span className={`ag-status ${toneForStatus(m.status)}`} style={{ fontSize: 10.5 }}>
                                  {humanStatus(m.status)}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 12 Specialist Agents (Verticals) -> Herdr CLI Engine */}
          <div>
            <button
              type="button"
              className="ag-section-toggle"
              aria-expanded={agentsOpen}
              onClick={() => setAgentsOpen((v) => !v)}
            >
              <span>Specialist Agents ({filteredVerticals.length})</span>
              {agentsOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>

            {agentsOpen && (
              <div className="ag-agent-list">
                {filteredVerticals.map((v) => {
                  const boundCli = verticalCliBindings[v.id] || 'claude-code';
                  const sessionCount = herdrSessions.filter((s) => s.verticalId === v.id && s.state !== 'stopped').length;
                  const isSelected = selectedVerticalId === v.id;
                  return (
                    <div key={v.id} className={`ag-agent-compact ${isSelected ? 'active' : ''}`}>
                      <button
                        type="button"
                        className="ag-agent-trigger"
                        onClick={() => {
                          setSelectedVerticalId(v.id);
                          setCenterMode('agent_thread');
                        }}
                      >
                        <span className="ag-agent-code">{v.code}</span>
                        <span className="ag-agent-label">{v.name}</span>
                        {sessionCount > 0 && (
                          <span className="ag-status ok" style={{ fontSize: 10 }}>
                            {sessionCount}
                          </span>
                        )}
                      </button>
                      <select
                        aria-label={`Herdr CLI engine for ${v.name}`}
                        className="ag-cli-mini-select"
                        value={boundCli}
                        disabled={busy || !canGovern}
                        onChange={(e) => void handleBindVerticalCli(v.id, e.target.value)}
                      >
                        {herdrCatalog.map((cli) => (
                          <option key={cli.id} value={cli.id}>
                            {cli.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Bottom Antigravity Utility Navigation */}
        <div className="ag-sidebar-bottom">
          <button
            type="button"
            className={`ag-nav-row ${centerMode === 'parallel_grid' ? 'active' : ''}`}
            onClick={() => setCenterMode('parallel_grid')}
          >
            <span className="ag-nav-row-left">
              <LayoutGrid size={14} />
              <span>Parallel Grid</span>
            </span>
            <span className="ag-nav-meta">{herdrSessions.length}</span>
          </button>

          <button
            type="button"
            className={`ag-nav-row ${centerMode === 'herdr_fleet' ? 'active' : ''}`}
            onClick={() => setCenterMode('herdr_fleet')}
          >
            <span className="ag-nav-row-left">
              <Terminal size={14} />
              <span>Herdr CLIs</span>
            </span>
            <span className="ag-nav-meta">{herdrCatalog.length}</span>
          </button>

          <button
            type="button"
            className={`ag-nav-row ${centerMode === 'themes' ? 'active' : ''}`}
            onClick={() => setCenterMode('themes')}
            title="Omarchy & Design.md Themes (Cmd+Shift+T)"
          >
            <span className="ag-nav-row-left">
              <Palette size={14} style={{ color: 'var(--cc-accent)' }} />
              <span>Themes</span>
            </span>
            <span className="ag-nav-meta" style={{ maxWidth: 96, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {activeTheme.name.split(' ')[0]}
            </span>
          </button>

          <button
            type="button"
            className="ag-nav-row"
            aria-expanded={devopsOpen}
            onClick={() => setDevopsOpen((v) => !v)}
          >
            <span className="ag-nav-row-left">
              <Sliders size={14} />
              <span>DevOps Modules</span>
            </span>
            {devopsOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>

          {devopsOpen && (
            <div className="ag-devops-grid">
              {DEVOPS_MODULES.map((mod) => {
                const Icon = mod.icon;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    className="ag-devops-link"
                    onClick={() => onNavigate(mod.id)}
                  >
                    <Icon size={12} />
                    <span>{mod.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="ag-user-footer">
            <div className="ag-user-ident" title={`${currentUser.name} · ${organizationName}`}>
              <span className="ag-avatar">{userInitials}</span>
              <span className="ag-user-name">{currentUser.name}</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <button
                type="button"
                className="ag-icon-btn"
                onClick={onToggleTheme}
                aria-label={activeTheme.mode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                title={`Quick toggle light/dark (Active: ${activeTheme.name})`}
              >
                {activeTheme.mode === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
              </button>
              <button
                type="button"
                className="ag-icon-btn"
                onClick={onLogout}
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut size={14} />
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* MAIN WORKSPACE BODY */}
      <div className="ag-workspace-body">
        {/* Minimal 46px Antigravity Top Chrome Bar */}
        <header className="ag-topbar">
          <div className="ag-topbar-left">
            {!sidebarOpen && (
              <button
                type="button"
                className="ag-icon-btn"
                onClick={() => setSidebarOpen(true)}
                aria-label="Expand sidebar"
                title="Expand sidebar (Cmd+B)"
              >
                <PanelLeftOpen size={15} />
              </button>
            )}
            <span className="ag-topbar-title">{topTitle}</span>
            <span className="ag-topbar-sep cc-hide-sm">·</span>
            <span className="ag-topbar-meta cc-hide-sm">
              {boundProfile?.name || dockCliId}
              {herdrRuntime ? ` · Herdr ${herdrRuntime.installed ? 'live' : 'offline'}` : ''}
              {erosConfigured ? ' · EROS' : ''}
            </span>
          </div>

          <div className="ag-topbar-right">
            <button
              type="button"
              className={`ag-ghost-btn ${centerMode === 'themes' ? 'active' : ''}`}
              onClick={() => setCenterMode((m) => (m === 'themes' ? 'agent_thread' : 'themes'))}
              title="Open Omarchy & Design.md Themes (Cmd+Shift+T)"
            >
              <Palette size={13} style={{ color: 'var(--cc-accent)' }} />
              <span className="cc-hide-sm">{activeTheme.name}</span>
            </button>

            <button
              type="button"
              className={`ag-ghost-btn ${terminalOpen ? 'active' : ''}`}
              onClick={() => setTerminalOpen((v) => !v)}
              title="Toggle Herdr PTY Terminal Drawer (Cmd+J)"
            >
              <Terminal size={13} />
              <span>Terminal{activePtyCount > 0 ? ` (${activePtyCount})` : ''}</span>
            </button>

            <button
              type="button"
              className="ag-ghost-btn"
              disabled={busy}
              onClick={() => void handleProbeCapabilities()}
              title="Run Live Capability Probe"
            >
              <Activity size={13} />
              <span className="cc-hide-sm">Probe</span>
            </button>

            <button
              type="button"
              className={`ag-ghost-btn ${inspectorOpen ? 'active' : ''}`}
              onClick={() => setInspectorOpen((v) => !v)}
              aria-label={inspectorOpen ? 'Hide review panel' : 'Open review panel'}
              title={inspectorOpen ? 'Hide review panel (Cmd+.)' : 'Open review panel (Cmd+.)'}
            >
              {inspectorOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
              <span>Review</span>
            </button>
          </div>
        </header>

        {/* SPLIT: CENTER CANVAS + DRAGGABLE RESIZER + OPTIONAL SIDE-BY-SIDE REVIEW PANEL */}
        <div className="ag-split">
          <main className="ag-center" aria-label="Agent Workspace Canvas">
            {/* MODE 1A: SERENE ANTIGRAVITY "START NEW MISSION" HERO */}
            {isHeroEmpty && (
              <div className="ag-hero-scroll">
                <div className="ag-hero-inner">
                  {/* Minimalist Orbital Emblem */}
                  <div className="ag-hero-emblem" aria-hidden="true">
                    <svg width="34" height="34" viewBox="0 0 36 36" fill="none">
                      <circle cx="18" cy="18" r="15.5" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1.25" />
                      <ellipse cx="18" cy="18" rx="13" ry="6.2" transform="rotate(-24 18 18)" stroke="var(--cc-accent)" strokeOpacity="0.65" strokeWidth="1.25" />
                      <path d="M12.5 23.5L18 10.5l5.5 13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                      <path d="M14.8 19.2h6.4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                    </svg>
                  </div>

                  <div className="ag-hero-heading-row">
                    <h1 className="ag-hero-title">Start new mission in</h1>
                    <select
                      aria-label="Target workspace repository"
                      className="ag-hero-repo-select"
                      value={dockRepoId}
                      onChange={(e) => setDockRepoId(e.target.value)}
                    >
                      <option value="">AutCir Workspace</option>
                      {repositories.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.fullName}
                        </option>
                      ))}
                    </select>
                  </div>

                  <p className="ag-hero-sub">
                    {activeVertical?.code || 'V02'} {activeVertical?.name || 'Backend'} · Engine{' '}
                    {boundProfile?.name || dockCliId} (
                    {boundProfile?.supportsSessionResume ? 'Session Resume' : 'Terminal State'}) · Type{' '}
                    <span className="cc-mono">/</span> for workflows or <span className="cc-mono">@</span> for agents
                  </p>

                  {composerElement(false)}

                  <div className="ag-starter-row">
                    {starters.map((s) => (
                      <button
                        key={s.label}
                        type="button"
                        className="ag-starter-chip"
                        disabled={busy}
                        onClick={() => setDockPrompt(s.prompt)}
                      >
                        <span className="ag-starter-label">{s.label}</span>
                        <span className="ag-starter-desc">{s.prompt}</span>
                      </button>
                    ))}
                  </div>

                  {/* Quiet Clickable DevOps Control Plane Summary Strip (Strictly Real Live State) */}
                  <div className="ag-pulse-strip" aria-label="Control Plane Summary">
                    <button
                      type="button"
                      className="ag-pulse-cell"
                      onClick={() => onNavigate('repositories')}
                    >
                      <span className="ag-pulse-label">Repositories</span>
                      <span className="ag-pulse-val cc-num">{repositories.length}</span>
                    </button>
                    <button
                      type="button"
                      className="ag-pulse-cell"
                      onClick={() => {
                        setInspectorTab('mandates');
                        setInspectorOpen(true);
                      }}
                    >
                      <span className="ag-pulse-label">Mandates</span>
                      <span className="ag-pulse-val cc-num">
                        {mandates.filter((m) => m.status === 'active').length}/{mandates.length}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="ag-pulse-cell"
                      onClick={() => setCenterMode('parallel_grid')}
                    >
                      <span className="ag-pulse-label">Herdr PTYs</span>
                      <span className="ag-pulse-val cc-num">{activePtyCount}</span>
                    </button>
                    <button
                      type="button"
                      className="ag-pulse-cell"
                      onClick={() => {
                        setInspectorTab('capabilities');
                        setInspectorOpen(true);
                      }}
                    >
                      <span className="ag-pulse-label">Live Caps</span>
                      <span className="ag-pulse-val cc-num">
                        {latestCapabilities
                          ? `${latestCapabilities.connectedCount}/${latestCapabilities.totalCount}`
                          : 'Unprobed'}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="ag-pulse-cell"
                      onClick={() => {
                        setInspectorTab('reliability');
                        setInspectorOpen(true);
                      }}
                    >
                      <span className="ag-pulse-label">Daemon</span>
                      <span className={`ag-pulse-val ${daemonState?.enabled ? 'ok' : ''}`}>
                        {daemonState?.enabled ? 'Active' : 'Paused'}
                      </span>
                    </button>
                  </div>

                  {recentMissions.length > 0 && (
                    <div className="ag-recent-strip">
                      <div className="ag-recent-head">Recent missions</div>
                      {recentMissions.map((m) => (
                        <button
                          key={`recent-${m.kind}-${m.id}`}
                          type="button"
                          className="ag-recent-row"
                          onClick={() => openMissionItem(m.kind, m.id)}
                        >
                          <span className="ag-mission-title">{m.title}</span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                            <span className="ag-mission-sub">{m.workspaceName}</span>
                            <span className={`ag-status ${toneForStatus(m.status)}`}>{humanStatus(m.status)}</span>
                            <span className="ag-mission-sub">{formatRelativeTime(m.timestamp)}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* MODE 1B: ACTIVE MISSION CONVERSATION THREAD */}
            {centerMode === 'agent_thread' && (activeWorkflow || activePlan) && (
              <>
                <div className="ag-thread-scroll">
                  <div className="ag-thread-inner">
                    {/* Parallel Execution DAG Swimlane Bar when an Orchestration Plan is active */}
                    {activePlan && activePlanLanes.length > 0 && (
                      <div className="ag-dag-strip" aria-label="Parallel execution DAG lanes">
                        <div className="ag-dag-head">
                          <span style={{ fontWeight: 600 }}>Parallel DAG Swimlanes</span>
                          <span className="cc-mono" style={{ fontSize: 10.5, color: 'var(--cc-text-3)' }}>
                            {activePlanLanes.length} lanes · click node to run on Herdr CLI
                          </span>
                        </div>
                        <div className="ag-dag-lanes">
                          {activePlanLanes.map((lane) => (
                            <div key={lane.lane} className="ag-dag-lane">
                              <span className="ag-dag-lane-tag">L{lane.lane}</span>
                              <div className="ag-dag-nodes">
                                {lane.steps.map((step) => {
                                  const cliId = verticalCliBindings[step.verticalId] || 'claude-code';
                                  const cliName = cliNameById.get(cliId)?.name || cliId;
                                  return (
                                    <button
                                      key={step.id}
                                      type="button"
                                      className="ag-dag-node"
                                      disabled={busy || !canManage}
                                      title={`Launch ${step.verticalId} on ${cliName}`}
                                      onClick={() => void handleRunStepOnHerdr(step)}
                                    >
                                      <span className="cc-mono" style={{ color: 'var(--cc-accent)', fontSize: 10.5 }}>
                                        {step.verticalId}
                                      </span>
                                      <span className="ag-dag-node-title">{step.title}</span>
                                      <span className="ag-mission-sub cc-mono">{cliName}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {activeWorkflow ? (
                      <>
                        <div className="ag-user-bubble">
                          <div className="ag-user-bubble-meta">
                            <span>Closed-Loop Mission · {activeWorkflow.repositoryFullName}</span>
                            <span className={`ag-status ${toneForStatus(activeWorkflow.currentStage)}`}>
                              {humanStatus(activeWorkflow.currentStage)}
                            </span>
                          </div>
                          <div style={{ fontWeight: 500 }}>{activeWorkflow.title}</div>
                        </div>

                        <div className="ag-agent-turn">
                          <button
                            type="button"
                            className="ag-thought-toggle"
                            aria-expanded={traceOpen}
                            onClick={() => setTraceOpen((v) => !v)}
                          >
                            {traceOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                            <span>Execution trace · {activeWorkflow.stageHistory.length} steps</span>
                          </button>

                          {traceOpen && (
                            <div className="ag-timeline">
                              {activeWorkflow.stageHistory.map((step, idx) => {
                                const key = `wf-${activeWorkflow.id}-${idx}`;
                                const isOpen = expandedStageIdx[key] ?? idx === activeWorkflow.stageHistory.length - 1;
                                return (
                                  <div key={key} className="ag-step-item">
                                    <button
                                      type="button"
                                      className="ag-step-head"
                                      onClick={() => setExpandedStageIdx((prev) => ({ ...prev, [key]: !isOpen }))}
                                    >
                                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                                        {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                                        <span style={{ fontWeight: 500, textTransform: 'capitalize' }}>
                                          {humanStatus(step.stage)}
                                        </span>
                                        <span className="ag-mission-sub">· {step.actor}</span>
                                      </span>
                                      <span className={`ag-status ${toneForStatus(step.status)}`}>{step.status}</span>
                                    </button>
                                    {isOpen && (
                                      <div className="ag-step-body">
                                        <div>{step.summary}</div>
                                        <div className="ag-mission-sub" style={{ marginTop: 3 }}>
                                          {step.evidenceRef ? `Artifact ${step.evidenceRef} · ` : ''}
                                          {new Date(step.timestamp).toLocaleTimeString()}
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {/* Antigravity Inline Artifact Cards */}
                          <div className="ag-artifact-stack">
                            <div className="ag-artifact-card">
                              <div className="ag-artifact-left">
                                <span className="ag-artifact-icon">
                                  <FileCode2 size={15} />
                                </span>
                                <div style={{ minWidth: 0 }}>
                                  <div className="ag-mission-title">implementation_plan.md</div>
                                  <div className="ag-mission-sub">
                                    {activeWorkflow.planId || 'Pending decomposition'} · Decision{' '}
                                    {activeWorkflow.decisionId || 'pending'}
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                className="cc-btn cc-btn-sm"
                                onClick={() => {
                                  setInspectorTab('artifacts');
                                  setInspectorOpen(true);
                                }}
                              >
                                Open
                              </button>
                            </div>

                            <div className="ag-artifact-card">
                              <div className="ag-artifact-left">
                                <span className="ag-artifact-icon">
                                  <ListChecks size={15} />
                                </span>
                                <div style={{ minWidth: 0 }}>
                                  <div className="ag-mission-title">Verification & Brain Memory</div>
                                  <div className="ag-mission-sub">
                                    PR: {humanStatus(activeWorkflow.pullRequestStatus)} · Memory{' '}
                                    {activeWorkflow.memoryEntryId || 'pending'}
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                className="cc-btn cc-btn-sm"
                                onClick={() => {
                                  setInspectorTab('artifacts');
                                  setInspectorOpen(true);
                                }}
                              >
                                Review
                              </button>
                            </div>
                          </div>

                          {/* Human Authorization Gate */}
                          {activeWorkflow.currentStage === 'awaiting_authorization' && (
                            <div className="ag-gate-bar" role="region" aria-label="Protected operation authorization gate">
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <ShieldAlert size={18} style={{ color: 'var(--cc-warn)', flexShrink: 0 }} />
                                <div>
                                  <div style={{ fontSize: 13, fontWeight: 600 }}>
                                    Review Policy Gate ({activeWorkflow.approvalId})
                                  </div>
                                  <div className="ag-mission-sub">
                                    Authorizing executes implementation, independent review, verification, and Brain Memory update.
                                  </div>
                                </div>
                              </div>
                              {canApprove && (
                                <div style={{ display: 'flex', gap: 8 }}>
                                  <button
                                    type="button"
                                    className="cc-btn cc-btn-primary cc-btn-sm"
                                    disabled={busy}
                                    onClick={() => void handleAuthorizeWorkflow(activeWorkflow.id, 'approve')}
                                  >
                                    <ShieldCheck size={13} />
                                    Proceed
                                  </button>
                                  <button
                                    type="button"
                                    className="cc-btn cc-btn-sm"
                                    disabled={busy}
                                    onClick={() => void handleAuthorizeWorkflow(activeWorkflow.id, 'reject')}
                                  >
                                    Reject
                                  </button>
                                </div>
                              )}
                            </div>
                          )}

                          {activeWorkflow.currentStage === 'failed' && (
                            <div>
                              <button
                                type="button"
                                className="cc-btn cc-btn-sm"
                                disabled={busy}
                                onClick={async () => {
                                  setBusy(true);
                                  try {
                                    await api.retryClosedLoopWorkflow(activeWorkflow.id);
                                    onToast('Retried workflow cleanly');
                                    await loadData();
                                  } catch (err) {
                                    onToast(err instanceof Error ? err.message : 'Retry failed');
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                              >
                                <RotateCcw size={12} />
                                Retry Mission
                              </button>
                            </div>
                          )}
                        </div>
                      </>
                    ) : activePlan ? (
                      <>
                        <div className="ag-user-bubble">
                          <div className="ag-user-bubble-meta">
                            <span>Central Brain Plan · {activePlan.id}</span>
                            <span className={`ag-status ${toneForStatus(activePlan.stage)}`}>
                              {humanStatus(activePlan.stage)}
                            </span>
                          </div>
                          <div style={{ fontWeight: 500 }}>{activePlan.objective}</div>
                        </div>

                        <div className="ag-agent-turn">
                          <button
                            type="button"
                            className="ag-thought-toggle"
                            aria-expanded={traceOpen}
                            onClick={() => setTraceOpen((v) => !v)}
                          >
                            {traceOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                            <span>
                              Orchestrated {activePlan.steps.length} specialist vertical(s) across Herdr CLIs
                            </span>
                          </button>

                          {traceOpen && (
                            <div className="ag-timeline">
                              {activePlan.steps.map((step, idx) => {
                                const key = `plan-${activePlan.id}-${step.id}`;
                                const isOpen = expandedStageIdx[key] ?? idx === 0;
                                const boundCliId = verticalCliBindings[step.verticalId] || 'claude-code';
                                const cliProfile = cliNameById.get(boundCliId);
                                return (
                                  <div key={key} className="ag-step-item">
                                    <button
                                      type="button"
                                      className="ag-step-head"
                                      onClick={() => setExpandedStageIdx((prev) => ({ ...prev, [key]: !isOpen }))}
                                    >
                                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                                        {isOpen ? (
                                          <ChevronDown size={13} style={{ flexShrink: 0 }} />
                                        ) : (
                                          <ChevronRight size={13} style={{ flexShrink: 0 }} />
                                        )}
                                        <span
                                          className="cc-mono"
                                          style={{ fontSize: 11, color: 'var(--cc-accent)', whiteSpace: 'nowrap', flexShrink: 0 }}
                                        >
                                          {step.verticalId}
                                        </span>
                                        <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                          {step.title}
                                        </span>
                                      </span>
                                      <span className="ag-mission-sub cc-mono" style={{ flexShrink: 0 }}>
                                        {cliProfile?.name || boundCliId} · {step.status}
                                      </span>
                                    </button>
                                    {isOpen && (
                                      <div className="ag-step-body">
                                        <div>
                                          Lane {step.lane ?? step.order}
                                          {step.dependsOnStepIds.length > 0
                                            ? ` · depends on ${step.dependsOnStepIds.join(', ')}`
                                            : ''}
                                          {' · '}Risk {step.riskLevel || 'low'}
                                        </div>
                                        <div className="ag-mission-sub" style={{ marginTop: 3 }}>
                                          Runtime: {cliProfile?.name || boundCliId} (
                                          {cliProfile?.supportsSessionResume ? 'Session Resume' : 'Terminal State'})
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          <div className="ag-artifact-card">
                            <div className="ag-artifact-left">
                              <span className="ag-artifact-icon">
                                <FileCode2 size={15} />
                              </span>
                              <div style={{ minWidth: 0 }}>
                                <div className="ag-mission-title">implementation_plan.md</div>
                                <div className="ag-mission-sub">
                                  {activePlan.steps.length} delegated steps · Delivery state:{' '}
                                  {humanStatus(activePlan.deliveryState || activePlan.stage)}
                                </div>
                              </div>
                            </div>
                            <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                              <button
                                type="button"
                                className="cc-btn cc-btn-primary cc-btn-sm"
                                disabled={busy || !canManage}
                                onClick={() => void handleRoutePlanToHerdr(activePlan.id, true)}
                              >
                                <Play size={12} />
                                Dispatch CLIs
                              </button>
                              <button
                                type="button"
                                className="cc-btn cc-btn-sm"
                                onClick={() => {
                                  setInspectorTab('artifacts');
                                  setInspectorOpen(true);
                                }}
                              >
                                Review
                              </button>
                            </div>
                          </div>
                        </div>
                      </>
                    ) : null}
                  </div>
                </div>

                <div className="ag-composer-dock">
                  <div className="ag-composer-dock-inner">{composerElement(true)}</div>
                </div>
              </>
            )}

            {/* MODE 2: ANTIGRAVITY TASK-FIRST INBOX */}
            {centerMode === 'inbox' && (
              <div className="ag-inbox-wrap">
                <div className="ag-inbox-inner">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div>
                      <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600, letterSpacing: '-0.02em' }}>Inbox</h1>
                      <div className="cc-row-meta">
                        {inbox.attentionCount > 0
                          ? `${inbox.attentionCount} item(s) waiting for human review or policy authorization`
                          : 'All caught up — no blocked missions or pending approvals'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="ag-ghost-btn"
                      disabled={busy}
                      onClick={() => void loadData()}
                    >
                      <RefreshCw size={13} />
                      Refresh
                    </button>
                  </div>

                  {inbox.awaitingWorkflows.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div className="ag-recent-head">Awaiting Policy Authorization</div>
                      {inbox.awaitingWorkflows.map((wf) => (
                        <div key={wf.id} className="ag-inbox-card">
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 13.5, fontWeight: 600 }}>{wf.title}</div>
                            <div className="ag-mission-sub" style={{ marginTop: 2 }}>
                              {wf.repositoryFullName} · Gate {wf.approvalId} · {wf.stageHistory.length} steps
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              type="button"
                              className="cc-btn cc-btn-sm"
                              onClick={() => openMissionItem('workflow', wf.id)}
                            >
                              Open
                            </button>
                            {canApprove && (
                              <>
                                <button
                                  type="button"
                                  className="cc-btn cc-btn-primary cc-btn-sm"
                                  disabled={busy}
                                  onClick={() => void handleAuthorizeWorkflow(wf.id, 'approve')}
                                >
                                  Proceed
                                </button>
                                <button
                                  type="button"
                                  className="cc-btn cc-btn-sm"
                                  disabled={busy}
                                  onClick={() => void handleAuthorizeWorkflow(wf.id, 'reject')}
                                >
                                  Reject
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {inbox.pendingApprovals.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div className="ag-recent-head">Pending EROS Approvals ({inbox.pendingApprovals.length})</div>
                      {inbox.pendingApprovals.map((apr) => (
                        <div key={apr.id} className="ag-inbox-card">
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 13, fontWeight: 600 }}>{apr.title}</div>
                            <div className="ag-mission-sub" style={{ marginTop: 2 }}>
                              {apr.rationale || apr.context} · Risk: {apr.riskLevel}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="cc-btn cc-btn-sm"
                            onClick={() => onNavigate('approvals')}
                          >
                            Review in Approvals
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div className="ag-recent-head">Recent Repository Signals ({inbox.recentSignals.length})</div>
                    {inbox.recentSignals.length === 0 ? (
                      <div className="ag-inbox-card">
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 500 }}>No repository signals yet</div>
                          <div className="ag-mission-sub">
                            Assign a permanent mandate in the Review panel to monitor CI failures, CVEs, and drift automatically.
                          </div>
                        </div>
                        <button
                          type="button"
                          className="cc-btn cc-btn-sm"
                          onClick={() => {
                            setInspectorTab('mandates');
                            setShowMandateForm(true);
                            setInspectorOpen(true);
                          }}
                        >
                          Configure Mandates
                        </button>
                      </div>
                    ) : (
                      inbox.recentSignals.map((sig) => (
                        <div key={sig.id} className="ag-inbox-card">
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 13, fontWeight: 500 }}>{sig.title}</div>
                            <div className="ag-mission-sub">
                              {sig.source} · {sig.status} · {formatRelativeTime(sig.detectedAt)}
                            </div>
                          </div>
                          <span
                            className={`ag-status ${
                              sig.severity === 'critical' || sig.severity === 'high' ? 'danger' : 'warn'
                            }`}
                          >
                            {sig.severity}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* MODE 3: UPGRADED PARALLEL MULTI-AGENT COMMAND WALL */}
            {centerMode === 'parallel_grid' && (
              <div className="ag-grid-wrap">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                  <div>
                    <h1 style={{ margin: 0, fontSize: 18, fontWeight: 600, letterSpacing: '-0.02em' }}>
                      Parallel Multi-Agent Grid
                    </h1>
                    <div className="cc-row-meta">
                      Concurrent Specialist Vertical Agents executing across persistent Herdr CLI terminals
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="cc-btn cc-btn-primary cc-btn-sm"
                      disabled={busy || !canManage}
                      onClick={() => void handleSpawnParallelSquad()}
                    >
                      <Play size={12} />
                      Spawn 3-Agent Squad
                    </button>
                    {activePtyCount > 0 && canManage && (
                      <button
                        type="button"
                        className="cc-btn cc-btn-sm"
                        disabled={busy}
                        onClick={() => void handleStopAllPanes()}
                      >
                        <Square size={11} />
                        Stop All ({activePtyCount})
                      </button>
                    )}
                  </div>
                </div>

                {/* Launch Custom Agent Pane + Broadcast Prompt Bar */}
                {canManage && (
                  <div className="ag-grid-toolbar">
                    <form className="ag-grid-form" onSubmit={(e) => void handleSpawnCustomGridPane(e)}>
                      <select
                        aria-label="Vertical for new parallel pane"
                        className="ag-inline-select"
                        value={gridVerticalId}
                        onChange={(e) => {
                          setGridVerticalId(e.target.value);
                          const bound = verticalCliBindings[e.target.value];
                          if (bound) setGridCliId(bound);
                        }}
                      >
                        {verticals.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.code} · {v.name}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="Herdr CLI for new parallel pane"
                        className="ag-inline-select cc-mono"
                        value={gridCliId}
                        onChange={(e) => setGridCliId(e.target.value)}
                      >
                        {herdrCatalog.map((cli) => (
                          <option key={cli.id} value={cli.id}>
                            {cli.name}
                          </option>
                        ))}
                      </select>
                      <input
                        aria-label="Initial prompt for new agent pane"
                        className="cc-input"
                        style={{ flex: 1, minWidth: 180, fontSize: 12 }}
                        placeholder="Optional initial prompt for this specialist pane..."
                        value={gridPrompt}
                        onChange={(e) => setGridPrompt(e.target.value)}
                      />
                      <button type="submit" className="cc-btn cc-btn-sm" disabled={busy}>
                        <Plus size={12} />
                        Launch Pane
                      </button>
                    </form>

                    {activePtyCount > 0 && (
                      <form className="ag-grid-form" onSubmit={(e) => void handleBroadcastAllPanes(e)}>
                        <span className="ag-mission-sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                          <Radio size={12} style={{ color: 'var(--cc-accent)' }} />
                          Broadcast ({activePtyCount})
                        </span>
                        <input
                          aria-label="Broadcast prompt to all active Herdr panes"
                          className="cc-input"
                          style={{ flex: 1, fontSize: 12 }}
                          placeholder="Send a coordinated instruction to all active agent panes..."
                          value={broadcastText}
                          onChange={(e) => setBroadcastText(e.target.value)}
                        />
                        <button
                          type="submit"
                          className="cc-btn cc-btn-primary cc-btn-sm"
                          disabled={busy || !broadcastText.trim()}
                        >
                          <Send size={11} />
                          Broadcast
                        </button>
                      </form>
                    )}
                  </div>
                )}

                {herdrSessions.length === 0 ? (
                  <div className="ag-inbox-card">
                    <div>
                      <div style={{ fontSize: 13.5, fontWeight: 600 }}>No parallel CLI agents running yet</div>
                      <div className="ag-mission-sub" style={{ marginTop: 2 }}>
                        Spawn the 3-Agent Squad or launch a custom specialist pane above to run multiple Herdr CLIs side-by-side.
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="ag-parallel-grid">
                    {herdrSessions.map((sess) => {
                      const v = verticals.find((item) => item.id === sess.verticalId);
                      const tail = sess.terminalBuffer.slice(-5);
                      return (
                        <div key={sess.id} className="ag-agent-tile">
                          <div className="ag-agent-tile-head">
                            <div style={{ minWidth: 0 }}>
                              <div className="ag-mission-title">
                                {v ? `${v.code} · ${v.name}` : sess.verticalId || 'Vertical Agent'}
                              </div>
                              <div className="ag-mission-sub">
                                {sess.cliName} · {sess.paneId}
                              </div>
                            </div>
                            <span className={`ag-status ${toneForStatus(sess.state)}`}>
                              {humanStatus(sess.state)}
                            </span>
                          </div>

                          <div className="ag-agent-tile-term">
                            {tail.map((line, idx) => (
                              <div key={idx} className={`cc-herdr-line-${line.stream}`}>
                                {line.text}
                              </div>
                            ))}
                          </div>

                          {canManage && sess.state !== 'stopped' && (
                            <form
                              className="ag-tile-input-row"
                              onSubmit={(e) => void handleSendTilePrompt(e, sess)}
                            >
                              <input
                                aria-label={`Send command to ${sess.paneId}`}
                                className="ag-tile-input"
                                placeholder={`Steer ${sess.cliName}...`}
                                value={tileInputs[sess.id] || ''}
                                onChange={(e) =>
                                  setTileInputs((prev) => ({ ...prev, [sess.id]: e.target.value }))
                                }
                              />
                              <button
                                type="submit"
                                className="cc-btn cc-btn-sm"
                                disabled={busy || !(tileInputs[sess.id] || '').trim()}
                                aria-label={`Dispatch to ${sess.paneId}`}
                              >
                                <Send size={10} />
                              </button>
                            </form>
                          )}

                          <div className="ag-agent-tile-foot">
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button
                                type="button"
                                className="cc-btn cc-btn-sm"
                                onClick={() => {
                                  setSelectedSessionId(sess.id);
                                  if (sess.verticalId) setSelectedVerticalId(sess.verticalId);
                                  setTerminalOpen(true);
                                  setCenterMode('agent_thread');
                                }}
                              >
                                Focus
                              </button>
                              <button
                                type="button"
                                className="cc-btn cc-btn-sm"
                                disabled={busy}
                                onClick={() => void handleCollectEvidence(sess)}
                              >
                                Evidence
                              </button>
                            </div>
                            <button
                              type="button"
                              className="cc-btn cc-btn-sm"
                              disabled={busy || sess.state === 'stopped'}
                              onClick={() => void handleStopSession(sess.id)}
                            >
                              <Square size={10} />
                              Stop
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* MODE 4: HERDR 13-CLI EXECUTION FABRIC */}
            {centerMode === 'herdr_fleet' && (
              <div className="ag-grid-wrap">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                  <div>
                    <h1 style={{ margin: 0, fontSize: 18, fontWeight: 600, letterSpacing: '-0.02em' }}>
                      Herdr Multi-CLI Execution Fabric
                    </h1>
                    <div className="cc-row-meta">
                      13 coding CLI runtimes cleanly decoupled from Central Brain/Governor and EROS Policy Engine
                    </div>
                  </div>
                  <span className={`ag-status ${toneForStatus(herdrRuntime?.transportMode || 'not_installed')}`}>
                    {herdrRuntime?.installed
                      ? `Installed (${herdrRuntime.version || 'socket'})`
                      : 'Herdr binary not installed on host'}
                  </span>
                </div>

                {herdrRuntime && (
                  <div className="ag-inspector-block">
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>Runtime & Persistence Semantics</div>
                    <div style={{ fontSize: 12, color: 'var(--cc-text-2)' }}>{herdrRuntime.detail}</div>
                    <div style={{ fontSize: 12, color: 'var(--cc-text-2)' }}>{herdrRuntime.persistenceSemantics}</div>
                    {herdrRuntime.remediationHint && (
                      <div className="cc-row-meta">Setup: {herdrRuntime.remediationHint}</div>
                    )}
                  </div>
                )}

                <div className="ag-inspector-block">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <div>
                      <div style={{ fontSize: 12.5, fontWeight: 600 }}>Brain Plan to Multi-CLI Router</div>
                      <div className="cc-row-meta">
                        Routes each vertical step to its assigned Herdr CLI engine in parallel
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <select
                        aria-label="Select Brain plan to route to Herdr CLIs"
                        className="ag-inline-select"
                        style={{ maxWidth: 230 }}
                        value={selectedPlanIdForRoute}
                        onChange={(e) => setSelectedPlanIdForRoute(e.target.value)}
                      >
                        {plans.length === 0 ? (
                          <option value="">No Brain plans yet</option>
                        ) : (
                          plans.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.id} · {p.objective.slice(0, 36)}
                            </option>
                          ))
                        )}
                      </select>
                      <button
                        type="button"
                        className="cc-btn cc-btn-sm"
                        disabled={busy || !selectedPlanIdForRoute}
                        onClick={() => void handleRoutePlanToHerdr(selectedPlanIdForRoute, false)}
                      >
                        Preview Routing
                      </button>
                      <button
                        type="button"
                        className="cc-btn cc-btn-primary cc-btn-sm"
                        disabled={busy || !selectedPlanIdForRoute || !canManage}
                        onClick={() => void handleRoutePlanToHerdr(selectedPlanIdForRoute, true)}
                      >
                        <Play size={12} />
                        Spawn Parallel Panes
                      </button>
                    </div>
                  </div>

                  {planRoutingPreview.length > 0 && (
                    <div className="ag-kv-list" style={{ marginTop: 4 }}>
                      {planRoutingPreview.map((r) => (
                        <div key={r.stepId} className="ag-kv-row">
                          <div>
                            <strong style={{ fontSize: 12 }}>{r.verticalId}</strong> →{' '}
                            <code className="cc-mono">{r.recommendedCliName}</code>
                            <div className="cc-row-meta">
                              {r.stepTitle} — {r.rationale}
                            </div>
                          </div>
                          <span className={`ag-status ${toneForStatus(r.supportTier)}`}>
                            {r.supportTier === 'full_session_resume' ? 'Session Resume' : 'Terminal State Only'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="ag-parallel-grid">
                  {herdrCatalog.map((cli) => {
                    const isRegistered = herdrAgents.some((a) => a.model === cli.id);
                    return (
                      <div key={cli.id} className="ag-inspector-block">
                        <div className="ag-inspector-row">
                          <strong style={{ fontSize: 12.5 }}>{cli.name}</strong>
                          <span className={`ag-status ${toneForStatus(cli.supportTier)}`}>
                            {cli.supportsSessionResume ? 'Session Resume' : 'Terminal State'}
                          </span>
                        </div>
                        <div className="cc-row-meta" style={{ marginTop: 0 }}>
                          Binary <code className="cc-mono">{cli.binary}</code> ·{' '}
                          {cli.binaryInstalledLocally ? `Detected (${cli.localVersion || 'ok'})` : 'Not in PATH'}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--cc-text-2)' }}>{cli.notes}</div>
                        <div className="ag-inspector-row" style={{ marginTop: 4 }}>
                          <span className="cc-row-meta" style={{ marginTop: 0 }}>
                            {cli.recommendedVerticalIds.slice(0, 2).join(', ')}
                          </span>
                          <button
                            type="button"
                            className="cc-btn cc-btn-sm"
                            disabled={busy || !canManage}
                            onClick={() => void handleRegisterHerdrCli(cli.id)}
                          >
                            {isRegistered ? 'Registered' : 'Register Agent'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* MODE 5: OMARCHY & DESIGN.MD THEME STUDIO */}
            {centerMode === 'themes' && (
              <ThemeStudioView activeThemeId={themeId} onSelectTheme={onSelectTheme} />
            )}

            {/* DRAGGABLE HORIZONTAL RESIZER + COLLAPSIBLE BOTTOM HERDR PTY TERMINAL DRAWER */}
            {terminalOpen && (
              <>
                <div
                  className="ag-resizer-h"
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Resize terminal height"
                  onMouseDown={startTerminalResize}
                />
                <section
                  className="ag-terminal-drawer"
                  style={{ height: terminalHeight }}
                  aria-label="Herdr CLI Terminal Drawer"
                >
                  <div className="ag-terminal-bar">
                    <div className="ag-terminal-tabs" role="tablist" aria-label="Active Herdr PTY panes">
                      {herdrSessions.length === 0 ? (
                        <span className="cc-mono" style={{ color: 'var(--cc-term-muted)', fontSize: 11 }}>
                          No active Herdr PTY panes — launch Fast CLI or Planning to open one
                        </span>
                      ) : (
                        herdrSessions.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            role="tab"
                            aria-selected={activeSession?.id === s.id}
                            className={`ag-terminal-tab ${activeSession?.id === s.id ? 'active' : ''}`}
                            onClick={() => setSelectedSessionId(s.id)}
                          >
                            {s.cliName} · {s.paneId}
                          </button>
                        ))
                      )}
                    </div>

                    {activeSession && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="cc-btn cc-btn-sm"
                          disabled={busy}
                          onClick={() => void handleCaptureTerminal(activeSession.id)}
                        >
                          Capture
                        </button>
                        <button
                          type="button"
                          className="cc-btn cc-btn-sm"
                          disabled={busy}
                          onClick={() => void handleCollectEvidence(activeSession)}
                        >
                          Evidence
                        </button>
                        <button
                          type="button"
                          className="cc-btn cc-btn-sm"
                          disabled={busy || activeSession.state === 'stopped'}
                          onClick={() => void handleStopSession(activeSession.id)}
                        >
                          Stop
                        </button>
                      </div>
                    )}
                  </div>

                  {activeSession && (
                    <>
                      <div className="ag-terminal-body">
                        {activeSession.terminalBuffer.map((line, i) => (
                          <div key={i} className={`cc-herdr-line-${line.stream}`}>
                            {line.text}
                          </div>
                        ))}
                      </div>
                      {canManage && activeSession.state !== 'stopped' && (
                        <form className="ag-terminal-input-row" onSubmit={handleSendTerminalPrompt}>
                          <input
                            aria-label="Send prompt to active Herdr terminal pane"
                            className="ag-terminal-input"
                            placeholder={`Send follow-up prompt to ${activeSession.cliName} (${activeSession.paneId})...`}
                            value={terminalInput}
                            onChange={(e) => setTerminalInput(e.target.value)}
                          />
                          <button
                            type="submit"
                            className="cc-btn cc-btn-primary cc-btn-sm"
                            disabled={busy || !terminalInput.trim()}
                          >
                            <Send size={11} />
                            Send
                          </button>
                        </form>
                      )}
                    </>
                  )}
                </section>
              </>
            )}
          </main>

          {/* DRAGGABLE VERTICAL RESIZER + SIDE-BY-SIDE ANTIGRAVITY ARTIFACT REVIEW & INSPECTOR */}
          {inspectorOpen && (
            <>
              <div
                className="ag-resizer-v"
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize review panel"
                onMouseDown={startInspectorResize}
              />
              <AgentManagerInspector
                widthPx={inspectorWidth}
                inspectorTab={inspectorTab}
                onChangeTab={setInspectorTab}
                onClose={() => setInspectorOpen(false)}
                busy={busy}
                canManage={canManage}
                canGovern={canGovern}
                canApprove={canApprove}
                activeWorkflow={activeWorkflow}
                activePlan={activePlan}
                activeSession={activeSession}
                herdrSessions={herdrSessions}
                herdrCatalog={herdrCatalog}
                verticalCliBindings={verticalCliBindings}
                readiness={readiness}
                signals={signals}
                latestCapabilities={latestCapabilities}
                otlpConfig={otlpConfig}
                modelRoutes={modelRoutes}
                modelComparisons={modelComparisons}
                mandates={mandates}
                repositories={repositories}
                daemonState={daemonState}
                comments={artifactComments}
                onAddComment={handleAddArtifactComment}
                onSendCommentToAgent={handleSendCommentToAgent}
                onRunStepOnHerdr={handleRunStepOnHerdr}
                onRouteActivePlan={() =>
                  activePlan ? handleRoutePlanToHerdr(activePlan.id, true) : Promise.resolve()
                }
                onAuthorizeWorkflow={handleAuthorizeWorkflow}
                onCollectEvidence={handleCollectEvidence}
                credRouteId={credRouteId}
                setCredRouteId={setCredRouteId}
                credEndpoint={credEndpoint}
                setCredEndpoint={setCredEndpoint}
                credApiKey={credApiKey}
                setCredApiKey={setCredApiKey}
                otlpEndpointInput={otlpEndpointInput}
                setOtlpEndpointInput={setOtlpEndpointInput}
                otlpHeaderInput={otlpHeaderInput}
                setOtlpHeaderInput={setOtlpHeaderInput}
                compareRole={compareRole}
                setCompareRole={setCompareRole}
                showAddCandidate={showAddCandidate}
                setShowAddCandidate={setShowAddCandidate}
                candName={candName}
                setCandName={setCandName}
                candModelId={candModelId}
                setCandModelId={setCandModelId}
                candEndpoint={candEndpoint}
                setCandEndpoint={setCandEndpoint}
                showMandateForm={showMandateForm}
                setShowMandateForm={setShowMandateForm}
                mandateRepoId={mandateRepoId}
                setMandateRepoId={setMandateRepoId}
                mandateTitle={mandateTitle}
                setMandateTitle={setMandateTitle}
                mandatePrompt={mandatePrompt}
                setMandatePrompt={setMandatePrompt}
                mandateInterval={mandateInterval}
                setMandateInterval={setMandateInterval}
                mandateBudget={mandateBudget}
                setMandateBudget={setMandateBudget}
                onProbeCapabilities={handleProbeCapabilities}
                onSaveModelCreds={handleSaveModelCreds}
                onSaveOtlpCreds={handleSaveOtlpCreds}
                onRunComparison={handleRunComparison}
                onAddCandidate={handleAddCandidate}
                onCreateMandate={handleCreateMandate}
                onRunMandateNow={handleRunMandateNow}
                onToggleMandateStatus={handleToggleMandateStatus}
                onDaemonControl={handleDaemonControl}
                onCrashRecovery={handleCrashRecovery}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
