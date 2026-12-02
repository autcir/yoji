import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
} from 'react';
import {
  Activity,
  ArrowUp,
  Check,
  ChevronDown,
  GitBranch,
  Layers,
  LayoutGrid,
  Plus,
  Slash,
  Sparkles,
  Terminal,
  Zap,
} from 'lucide-react';
import type {
  EngineeringVertical,
  HerdrCliProfile,
  Repository,
} from '../../../../shared/commandCenter';
import {
  detectComposerTrigger,
  filterMentions,
  filterSlashWorkflows,
  type MentionItem,
  type SlashWorkflowItem,
} from '../agentManagerHelpers';

export type ComposerMode = 'planning' | 'fast';
type OpenPopover = null | 'quick' | 'mode' | 'cli' | 'vertical';

interface Props {
  compact: boolean;
  busy: boolean;
  canManage: boolean;
  composerMode: ComposerMode;
  onChangeMode: (mode: ComposerMode) => void;
  dockCliId: string;
  onChangeCliId: (cliId: string) => void;
  selectedVerticalId: string;
  onChangeVerticalId: (verticalId: string) => void;
  dockPrompt: string;
  onChangePrompt: (prompt: string) => void;
  herdrCatalog: HerdrCliProfile[];
  verticals: EngineeringVertical[];
  repositories: Repository[];
  verticalCliBindings: Record<string, string>;
  onSelectRepoId: (repoId: string) => void;
  onSubmit: (overridePrompt?: string) => Promise<void>;
  onSpawnSquad: () => Promise<void>;
  onProbeCapabilities: () => Promise<void>;
  onOpenMandateForm: () => void;
}

export function AntigravityComposer({
  compact,
  busy,
  canManage,
  composerMode,
  onChangeMode,
  dockCliId,
  onChangeCliId,
  selectedVerticalId,
  onChangeVerticalId,
  dockPrompt,
  onChangePrompt,
  herdrCatalog,
  verticals,
  repositories,
  verticalCliBindings,
  onSelectRepoId,
  onSubmit,
  onSpawnSquad,
  onProbeCapabilities,
  onOpenMandateForm,
}: Props): ReactElement {
  const [openPopover, setOpenPopover] = useState<OpenPopover>(null);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [dismissedTrigger, setDismissedTrigger] = useState<string | null>(null);
  const cardRef = useRef<HTMLFormElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const activeVertical = useMemo(
    () => verticals.find((v) => v.id === selectedVerticalId) ?? verticals[0],
    [verticals, selectedVerticalId],
  );
  const boundProfile = useMemo(
    () => herdrCatalog.find((c) => c.id === dockCliId),
    [herdrCatalog, dockCliId],
  );

  const trigger = useMemo(() => detectComposerTrigger(dockPrompt), [dockPrompt]);
  const triggerSignature = trigger ? `${trigger.kind}:${trigger.startIndex}:${trigger.query}` : null;

  const slashItems = useMemo(
    () => (trigger?.kind === '/' ? filterSlashWorkflows(trigger.query) : []),
    [trigger],
  );

  const mentionItems = useMemo(
    () => (trigger?.kind === '@' ? filterMentions(trigger.query, verticals, herdrCatalog, repositories) : []),
    [trigger, verticals, herdrCatalog, repositories],
  );

  const autocompleteVisible =
    Boolean(trigger) &&
    triggerSignature !== dismissedTrigger &&
    ((trigger?.kind === '/' && slashItems.length > 0) ||
      (trigger?.kind === '@' && mentionItems.length > 0));

  useEffect(() => {
    setHighlightIdx(0);
  }, [triggerSignature]);

  useEffect(() => {
    if (!openPopover) return;
    const handleOutside = (e: MouseEvent) => {
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) {
        setOpenPopover(null);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [openPopover]);

  const applySlashWorkflow = (wf: SlashWorkflowItem) => {
    setDismissedTrigger(null);
    setOpenPopover(null);
    if (wf.mode === 'action') {
      onChangePrompt('');
      if (wf.actionId === 'spawn_squad') void onSpawnSquad();
      else if (wf.actionId === 'probe') void onProbeCapabilities();
      else if (wf.actionId === 'mandate') onOpenMandateForm();
      return;
    }
    onChangeMode(wf.mode);
    if (wf.verticalId) onChangeVerticalId(wf.verticalId);
    onChangePrompt(wf.templatePrompt || '');
    textareaRef.current?.focus();
  };

  const applyMention = (item: MentionItem) => {
    if (!trigger) return;
    const prefix = dockPrompt.slice(0, trigger.startIndex);
    const nextText = `${prefix}${item.token} `;
    onChangePrompt(nextText);
    setDismissedTrigger(null);
    if (item.kind === 'vertical') onChangeVerticalId(item.id);
    else if (item.kind === 'cli') onChangeCliId(item.id);
    else if (item.kind === 'repo') onSelectRepoId(item.id);
    textareaRef.current?.focus();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (autocompleteVisible && trigger) {
      const count = trigger.kind === '/' ? slashItems.length : mentionItems.length;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlightIdx((idx) => (idx + 1) % count);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlightIdx((idx) => (idx - 1 + count) % count);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        if (trigger.kind === '/' && slashItems[highlightIdx]) {
          applySlashWorkflow(slashItems[highlightIdx]);
        } else if (trigger.kind === '@' && mentionItems[highlightIdx]) {
          applyMention(mentionItems[highlightIdx]);
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setDismissedTrigger(triggerSignature);
        return;
      }
    }

    if (e.key === 'Escape' && openPopover) {
      e.preventDefault();
      setOpenPopover(null);
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!busy && canManage && dockPrompt.trim()) {
        void onSubmit();
      }
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    setOpenPopover(null);
    void onSubmit();
  };

  return (
    <form ref={cardRef} className="ag-composer-card" onSubmit={handleFormSubmit}>
      {/* Live / Slash Workflow or @ Mention Autocomplete Menu */}
      {autocompleteVisible && trigger && (
        <div
          className="ag-autocomplete"
          role="listbox"
          aria-label={trigger.kind === '/' ? 'Slash workflows' : 'Context mentions'}
        >
          <div className="ag-autocomplete-head">
            <span>
              {trigger.kind === '/' ? 'DevOps Slash Workflows' : 'Mention Repo, Vertical Agent, or Herdr CLI'}
            </span>
            <span className="cc-mono">↑↓ · Enter · Esc</span>
          </div>
          {trigger.kind === '/'
            ? slashItems.map((wf, idx) => (
                <button
                  key={wf.command}
                  type="button"
                  role="option"
                  aria-selected={idx === highlightIdx}
                  className={`ag-autocomplete-item ${idx === highlightIdx ? 'active' : ''}`}
                  onMouseEnter={() => setHighlightIdx(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applySlashWorkflow(wf);
                  }}
                >
                  <div className="ag-autocomplete-main">
                    <span className="ag-autocomplete-cmd">{wf.command}</span>
                    <span className="ag-autocomplete-title">{wf.title}</span>
                  </div>
                  <div className="ag-autocomplete-desc">{wf.description}</div>
                </button>
              ))
            : mentionItems.map((item, idx) => (
                <button
                  key={`${item.kind}-${item.id}`}
                  type="button"
                  role="option"
                  aria-selected={idx === highlightIdx}
                  className={`ag-autocomplete-item ${idx === highlightIdx ? 'active' : ''}`}
                  onMouseEnter={() => setHighlightIdx(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyMention(item);
                  }}
                >
                  <div className="ag-autocomplete-main">
                    <span className="ag-autocomplete-cmd">{item.token}</span>
                    <span className="ag-autocomplete-title">{item.label}</span>
                  </div>
                  <div className="ag-autocomplete-desc">{item.meta}</div>
                </button>
              ))}
        </div>
      )}

      {/* + Quick Actions Popover */}
      {openPopover === 'quick' && (
        <div className="ag-popover-menu" style={{ left: 12 }} role="menu" aria-label="Quick DevOps actions">
          <div className="ag-popover-head">Quick DevOps Actions</div>
          <button
            type="button"
            className="ag-popover-item"
            disabled={busy || !canManage}
            onClick={() => {
              setOpenPopover(null);
              void onSpawnSquad();
            }}
          >
            <span className="ag-popover-item-left">
              <LayoutGrid size={14} />
              <span>
                <strong>Spawn 3-Agent Squad</strong>
                <span className="ag-popover-sub">V02 Backend · V03 Frontend · V04 Security in parallel</span>
              </span>
            </span>
          </button>
          <button
            type="button"
            className="ag-popover-item"
            disabled={busy}
            onClick={() => {
              setOpenPopover(null);
              void onProbeCapabilities();
            }}
          >
            <span className="ag-popover-item-left">
              <Activity size={14} />
              <span>
                <strong>Run Live Capability Probe</strong>
                <span className="ag-popover-sub">Verify vLLM, OSV, Trivy, OTLP, Herdr, EROS & GitHub</span>
              </span>
            </span>
          </button>
          <button
            type="button"
            className="ag-popover-item"
            onClick={() => {
              setOpenPopover(null);
              onOpenMandateForm();
            }}
          >
            <span className="ag-popover-item-left">
              <GitBranch size={14} />
              <span>
                <strong>Assign Permanent Mandate</strong>
                <span className="ag-popover-sub">Continuous Engineering Governor loop on a repository</span>
              </span>
            </span>
          </button>
          <button
            type="button"
            className="ag-popover-item"
            onClick={() => {
              setOpenPopover(null);
              onChangePrompt('/');
              setDismissedTrigger(null);
              textareaRef.current?.focus();
            }}
          >
            <span className="ag-popover-item-left">
              <Slash size={14} />
              <span>
                <strong>Browse / Slash Workflows</strong>
                <span className="ag-popover-sub">/plan · /security-audit · /ci-triage · /release-check</span>
              </span>
            </span>
          </button>
        </div>
      )}

      {/* Planning / Fast Mode Popover */}
      {openPopover === 'mode' && (
        <div className="ag-popover-menu" style={{ left: 46 }} role="menu" aria-label="Select execution mode">
          <div className="ag-popover-head">Execution Mode</div>
          <button
            type="button"
            className={`ag-popover-item ${composerMode === 'planning' ? 'active' : ''}`}
            onClick={() => {
              onChangeMode('planning');
              setOpenPopover(null);
            }}
          >
            <span className="ag-popover-item-left">
              <Sparkles size={14} />
              <span>
                <strong>Planning</strong>
                <span className="ag-popover-sub">
                  Central Brain decomposes DAG plan, emits artifacts, and dispatches parallel Herdr CLIs
                </span>
              </span>
            </span>
            {composerMode === 'planning' && <Check size={14} style={{ color: 'var(--cc-accent)', flexShrink: 0 }} />}
          </button>
          <button
            type="button"
            className={`ag-popover-item ${composerMode === 'fast' ? 'active' : ''}`}
            onClick={() => {
              onChangeMode('fast');
              setOpenPopover(null);
            }}
          >
            <span className="ag-popover-item-left">
              <Zap size={14} />
              <span>
                <strong>Fast CLI</strong>
                <span className="ag-popover-sub">
                  Spawn a direct Herdr PTY terminal session on the chosen Vertical & CLI immediately
                </span>
              </span>
            </span>
            {composerMode === 'fast' && <Check size={14} style={{ color: 'var(--cc-accent)', flexShrink: 0 }} />}
          </button>
        </div>
      )}

      {/* 13 Herdr CLI Model Picker Popover */}
      {openPopover === 'cli' && (
        <div className="ag-popover-menu ag-popover-tall" style={{ left: 120 }} role="menu" aria-label="Select Herdr CLI engine">
          <div className="ag-popover-head">
            <span>Herdr CLI Engine ({herdrCatalog.length})</span>
            <span className="cc-mono">Execution Fabric</span>
          </div>
          {herdrCatalog.map((cli) => {
            const active = cli.id === dockCliId;
            return (
              <button
                key={cli.id}
                type="button"
                className={`ag-popover-item ${active ? 'active' : ''}`}
                onClick={() => {
                  onChangeCliId(cli.id);
                  setOpenPopover(null);
                }}
              >
                <span className="ag-popover-item-left">
                  <Terminal size={13} />
                  <span>
                    <strong className="cc-mono" style={{ fontSize: 12 }}>{cli.name}</strong>
                    <span className="ag-popover-sub">
                      {cli.supportsSessionResume ? 'Full Session Resume' : 'Terminal State Only'} ·{' '}
                      {cli.binaryInstalledLocally ? `PATH ok` : cli.binary}
                    </span>
                  </span>
                </span>
                {active && <Check size={14} style={{ color: 'var(--cc-accent)', flexShrink: 0 }} />}
              </button>
            );
          })}
        </div>
      )}

      {/* 12 Specialist Vertical Agent Picker Popover */}
      {openPopover === 'vertical' && (
        <div className="ag-popover-menu ag-popover-tall" style={{ left: 220 }} role="menu" aria-label="Select specialist vertical agent">
          <div className="ag-popover-head">
            <span>Specialist Vertical Agents ({verticals.length})</span>
          </div>
          {verticals.map((v) => {
            const active = v.id === selectedVerticalId;
            const boundCli = herdrCatalog.find((c) => c.id === verticalCliBindings[v.id])?.name || 'Claude Code';
            return (
              <button
                key={v.id}
                type="button"
                className={`ag-popover-item ${active ? 'active' : ''}`}
                onClick={() => {
                  onChangeVerticalId(v.id);
                  setOpenPopover(null);
                }}
              >
                <span className="ag-popover-item-left">
                  <Layers size={13} />
                  <span>
                    <strong>
                      <span className="cc-mono" style={{ color: 'var(--cc-accent)', marginRight: 6 }}>
                        {v.code}
                      </span>
                      {v.name}
                    </strong>
                    <span className="ag-popover-sub">Bound CLI: {boundCli}</span>
                  </span>
                </span>
                {active && <Check size={14} style={{ color: 'var(--cc-accent)', flexShrink: 0 }} />}
              </button>
            );
          })}
        </div>
      )}

      <textarea
        ref={textareaRef}
        aria-label="Mission prompt for vertical agent"
        className={`ag-composer-textarea ${compact ? 'compact' : ''}`}
        rows={compact ? 2 : 3}
        placeholder={
          composerMode === 'planning'
            ? `Ask anything, type / for DevOps workflows or @ to mention repos, verticals & CLIs...`
            : `Run a direct task on ${activeVertical?.code || 'V02'} ${activeVertical?.name || 'Backend'} via ${boundProfile?.name || dockCliId}...`
        }
        value={dockPrompt}
        onChange={(e) => {
          onChangePrompt(e.target.value);
          setDismissedTrigger(null);
        }}
        onKeyDown={handleKeyDown}
      />

      <div className="ag-composer-bar">
        <div className="ag-composer-left">
          <button
            type="button"
            className={`ag-plus-btn ${openPopover === 'quick' ? 'active' : ''}`}
            aria-label="Quick DevOps actions"
            aria-expanded={openPopover === 'quick'}
            title="Quick DevOps actions"
            onClick={() => setOpenPopover((p) => (p === 'quick' ? null : 'quick'))}
          >
            <Plus size={14} />
          </button>

          <button
            type="button"
            className={`ag-picker-btn ${openPopover === 'mode' ? 'active' : ''}`}
            aria-label="Execution mode"
            aria-expanded={openPopover === 'mode'}
            onClick={() => setOpenPopover((p) => (p === 'mode' ? null : 'mode'))}
          >
            {composerMode === 'planning' ? <Sparkles size={12} /> : <Zap size={12} />}
            <span>{composerMode === 'planning' ? 'Planning' : 'Fast CLI'}</span>
            <ChevronDown size={11} />
          </button>

          <button
            type="button"
            className={`ag-picker-btn mono ${openPopover === 'cli' ? 'active' : ''}`}
            aria-label="Herdr CLI model engine"
            aria-expanded={openPopover === 'cli'}
            onClick={() => setOpenPopover((p) => (p === 'cli' ? null : 'cli'))}
          >
            <Terminal size={12} />
            <span className="ag-picker-truncate">{boundProfile?.name || dockCliId}</span>
            <ChevronDown size={11} />
          </button>

          <button
            type="button"
            className={`ag-picker-btn ${openPopover === 'vertical' ? 'active' : ''}`}
            aria-label="Target specialist vertical agent"
            aria-expanded={openPopover === 'vertical'}
            onClick={() => setOpenPopover((p) => (p === 'vertical' ? null : 'vertical'))}
          >
            <span className="cc-mono" style={{ fontSize: 11, color: 'var(--cc-accent)' }}>
              {activeVertical?.code || 'V02'}
            </span>
            <span className="ag-picker-truncate">{activeVertical?.name || 'Backend'}</span>
            <ChevronDown size={11} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <span className="ag-composer-hint cc-hide-sm">⌘↵</span>
          <button
            type="submit"
            className="ag-send-circle"
            aria-label={composerMode === 'planning' ? 'Plan and dispatch mission' : 'Run agent'}
            title={composerMode === 'planning' ? 'Plan & Dispatch (Cmd+Enter)' : 'Run Agent (Cmd+Enter)'}
            disabled={busy || !canManage || !dockPrompt.trim()}
          >
            <ArrowUp size={16} />
          </button>
        </div>
      </div>
    </form>
  );
}
