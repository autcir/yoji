import { useMemo, useState, type ReactElement } from 'react';
import { Check, Moon, Palette, Search, Sparkles, Sun, Terminal } from 'lucide-react';
import {
  AUTCIR_THEMES,
  filterThemes,
  getThemeById,
  type AutCirThemeId,
} from '../themes';

interface Props {
  activeThemeId: AutCirThemeId;
  onSelectTheme: (themeId: AutCirThemeId) => void;
}

export function ThemeStudioView({ activeThemeId, onSelectTheme }: Props): ReactElement {
  const [modeFilter, setModeFilter] = useState<'all' | 'dark' | 'light'>('all');
  const [query, setQuery] = useState('');

  const activeTheme = useMemo(() => getThemeById(activeThemeId), [activeThemeId]);
  const visibleThemes = useMemo(() => filterThemes(modeFilter, query), [modeFilter, query]);

  return (
    <div className="ag-grid-wrap">
      <div className="ag-themes-inner">
        {/* Header */}
        <div className="ag-themes-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Palette size={18} style={{ color: 'var(--cc-accent)' }} />
              <h1 style={{ margin: 0, fontSize: 20, fontWeight: 600, letterSpacing: '-0.02em' }}>
                Appearance & Omarchy Themes
              </h1>
            </div>
            <div className="cc-row-meta" style={{ marginTop: 4 }}>
              Curated Antigravity, Claude Design.md, and Omarchy 4 developer palettes — applied live across Agent Manager, Artifacts, and Herdr Terminals.
            </div>
          </div>
          <div className="ag-themes-active-badge">
            <span
              className="ag-swatch-dot"
              style={{ background: activeTheme.palette.accent }}
              aria-hidden="true"
            />
            <span>Active: <strong>{activeTheme.name}</strong></span>
            <span className="cc-mono" style={{ fontSize: 11, color: 'var(--cc-text-3)' }}>
              {activeTheme.inspiration}
            </span>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="ag-themes-controls">
          <div className="ag-segmented" role="tablist" aria-label="Filter themes by mode">
            <button
              type="button"
              role="tab"
              aria-selected={modeFilter === 'all'}
              className={`ag-seg-btn ${modeFilter === 'all' ? 'active' : ''}`}
              onClick={() => setModeFilter('all')}
            >
              All ({AUTCIR_THEMES.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={modeFilter === 'dark'}
              className={`ag-seg-btn ${modeFilter === 'dark' ? 'active' : ''}`}
              onClick={() => setModeFilter('dark')}
            >
              <Moon size={12} />
              Dark ({AUTCIR_THEMES.filter((t) => t.mode === 'dark').length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={modeFilter === 'light'}
              className={`ag-seg-btn ${modeFilter === 'light' ? 'active' : ''}`}
              onClick={() => setModeFilter('light')}
            >
              <Sun size={12} />
              Light ({AUTCIR_THEMES.filter((t) => t.mode === 'light').length})
            </button>
          </div>

          <div className="ag-themes-search-wrap">
            <Search size={13} style={{ color: 'var(--cc-text-3)', flexShrink: 0 }} />
            <input
              aria-label="Search themes"
              className="ag-themes-search"
              placeholder="Search Catppuccin, Claude, Tokyo Night, Nord..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>

        {/* Theme Cards Grid */}
        <div className="ag-themes-grid">
          {visibleThemes.map((t) => {
            const isActive = t.id === activeThemeId;
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={isActive}
                className={`ag-theme-card ${isActive ? 'active' : ''}`}
                onClick={() => onSelectTheme(t.id)}
              >
                {/* Live Miniature IDE Preview Chrome */}
                <div
                  className="ag-theme-preview"
                  style={{
                    background: t.palette.bg,
                    borderColor: isActive ? t.palette.accent : undefined,
                  }}
                >
                  <div className="ag-tp-sidebar" style={{ background: t.palette.surface }}>
                    <span className="ag-tp-line" style={{ background: t.palette.accent, width: '72%' }} />
                    <span className="ag-tp-line" style={{ background: t.palette.text, opacity: 0.25, width: '88%' }} />
                    <span className="ag-tp-line" style={{ background: t.palette.text, opacity: 0.18, width: '64%' }} />
                    <span className="ag-tp-line" style={{ background: t.palette.ok, opacity: 0.75, width: '52%', marginTop: 'auto' }} />
                  </div>
                  <div className="ag-tp-main">
                    <div className="ag-tp-canvas">
                      <span className="ag-tp-title" style={{ background: t.palette.text, opacity: 0.8 }} />
                      <div className="ag-tp-composer" style={{ background: t.palette.surface2 }}>
                        <span className="ag-tp-line" style={{ background: t.palette.text, opacity: 0.35, width: '62%' }} />
                        <span className="ag-tp-send" style={{ background: t.palette.accent }} />
                      </div>
                    </div>
                    <div className="ag-tp-term" style={{ background: t.palette.terminalBg }}>
                      <span className="ag-tp-dot" style={{ background: t.palette.ok }} />
                      <span className="ag-tp-dot" style={{ background: t.palette.warn }} />
                      <span className="ag-tp-dot" style={{ background: t.palette.danger }} />
                      <span className="ag-tp-line" style={{ background: t.palette.accent, opacity: 0.7, width: '48%', marginLeft: 4 }} />
                    </div>
                  </div>
                </div>

                {/* Metadata & Swatches */}
                <div className="ag-theme-meta">
                  <div className="ag-theme-title-row">
                    <span className="ag-theme-name">{t.name}</span>
                    {isActive ? (
                      <span className="ag-status ok" style={{ fontSize: 11 }}>
                        <Check size={12} />
                        Active
                      </span>
                    ) : (
                      <span className="ag-mission-sub">{t.family}</span>
                    )}
                  </div>
                  <div className="ag-theme-tagline">{t.tagline}</div>
                  <div className="ag-theme-footer">
                    <div className="ag-swatch-row" aria-label={`${t.name} color tokens`}>
                      {[
                        t.palette.bg,
                        t.palette.surface2,
                        t.palette.accent,
                        t.palette.ok,
                        t.palette.warn,
                        t.palette.danger,
                      ].map((hex, i) => (
                        <span
                          key={`${t.id}-sw-${i}`}
                          className="ag-swatch"
                          style={{ background: hex }}
                          title={hex}
                        />
                      ))}
                    </div>
                    <span className="cc-mono" style={{ fontSize: 10.5, color: 'var(--cc-text-3)' }}>
                      {t.mode}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Live Design Token Spec Strip */}
        <div className="ag-inspector-block" style={{ marginTop: 4 }}>
          <div className="ag-inspector-row">
            <strong style={{ fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Sparkles size={13} style={{ color: 'var(--cc-accent)' }} />
              Active Design Tokens — {activeTheme.name}
            </strong>
            <span className="cc-mono" style={{ fontSize: 11, color: 'var(--cc-text-3)' }}>
              Shortcut: ⌘⇧T · Persisted locally
            </span>
          </div>
          <div className="ag-token-grid">
            {(
              [
                ['Canvas', activeTheme.palette.bg],
                ['Sidebar', activeTheme.palette.surface],
                ['Composer', activeTheme.palette.surface2],
                ['Primary Ink', activeTheme.palette.text],
                ['Accent', activeTheme.palette.accent],
                ['Terminal PTY', activeTheme.palette.terminalBg],
              ] as const
            ).map(([label, hex]) => (
              <div key={label} className="ag-token-item">
                <span className="ag-swatch" style={{ background: hex, width: 14, height: 14 }} />
                <div>
                  <div style={{ fontSize: 11, color: 'var(--cc-text-3)' }}>{label}</div>
                  <div className="cc-mono" style={{ fontSize: 11.5, color: 'var(--cc-text)' }}>
                    {hex}
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="cc-row-meta" style={{ marginTop: 2, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Terminal size={12} />
            Herdr PTY terminal panes adapt dynamically to match your selected Omarchy / Antigravity / Claude Design.md palette.
          </div>
        </div>
      </div>
    </div>
  );
}
