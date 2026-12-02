export type AutCirThemeId =
  | 'antigravity-dark'
  | 'antigravity-light'
  | 'claude-parchment'
  | 'catppuccin-mocha'
  | 'catppuccin-latte'
  | 'tokyo-night'
  | 'nord'
  | 'gruvbox-dark'
  | 'rose-pine';

export interface ThemePalettePreview {
  bg: string;
  surface: string;
  surface2: string;
  text: string;
  accent: string;
  ok: string;
  warn: string;
  danger: string;
  terminalBg: string;
}

export interface AutCirThemeDefinition {
  id: AutCirThemeId;
  name: string;
  family: 'Antigravity' | 'Design.md' | 'Omarchy';
  mode: 'dark' | 'light';
  tagline: string;
  inspiration: string;
  palette: ThemePalettePreview;
}

export const THEME_STORAGE_KEY = 'autcir_theme_id';

export const AUTCIR_THEMES: AutCirThemeDefinition[] = [
  {
    id: 'antigravity-dark',
    name: 'Antigravity Carbon',
    family: 'Antigravity',
    mode: 'dark',
    tagline: 'Google Antigravity signature carbon graphite canvas with crisp hairline depth',
    inspiration: 'Google Antigravity IDE',
    palette: {
      bg: '#18191c',
      surface: '#131416',
      surface2: '#212328',
      text: '#eceef2',
      accent: '#8ab4f8',
      ok: '#5bb974',
      warn: '#f6ad55',
      danger: '#f28b82',
      terminalBg: '#0e1013',
    },
  },
  {
    id: 'claude-parchment',
    name: 'Claude Editorial',
    family: 'Design.md',
    mode: 'light',
    tagline: 'Warm literary parchment canvas, terracotta focal accent, and deep charcoal ink',
    inspiration: 'getdesign.md/claude/design-md',
    palette: {
      bg: '#f5f4ed',
      surface: '#f0eee6',
      surface2: '#e8e6dc',
      text: '#141413',
      accent: '#c96442',
      ok: '#2f6f4e',
      warn: '#a6601a',
      danger: '#b83c2c',
      terminalBg: '#141413',
    },
  },
  {
    id: 'catppuccin-mocha',
    name: 'Catppuccin Mocha',
    family: 'Omarchy',
    mode: 'dark',
    tagline: 'Soothing pastel dark palette with velvety mauve highlights and deep crust chrome',
    inspiration: 'Omarchy · Catppuccin Mocha',
    palette: {
      bg: '#1e1e2e',
      surface: '#181825',
      surface2: '#313244',
      text: '#cdd6f4',
      accent: '#cba6f7',
      ok: '#a6e3a1',
      warn: '#f9e2af',
      danger: '#f38ba8',
      terminalBg: '#11111b',
    },
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    family: 'Omarchy',
    mode: 'dark',
    tagline: 'Midnight indigo canvas illuminated by electric Tokyo cobalt and crisp storm grays',
    inspiration: 'Omarchy · Tokyo Night',
    palette: {
      bg: '#1a1b26',
      surface: '#16161e',
      surface2: '#24283b',
      text: '#c0caf5',
      accent: '#7aa2f7',
      ok: '#9ece6a',
      warn: '#e0af68',
      danger: '#f7768e',
      terminalBg: '#13141c',
    },
  },
  {
    id: 'nord',
    name: 'Nord Arctic',
    family: 'Omarchy',
    mode: 'dark',
    tagline: 'Polar night slate surfaces balanced with frost glacier cyan and aurora status tones',
    inspiration: 'Omarchy · Nord',
    palette: {
      bg: '#2e3440',
      surface: '#272c36',
      surface2: '#3b4252',
      text: '#eceff4',
      accent: '#88c0d0',
      ok: '#a3be8c',
      warn: '#ebcb8b',
      danger: '#bf616a',
      terminalBg: '#222731',
    },
  },
  {
    id: 'gruvbox-dark',
    name: 'Gruvbox Dark',
    family: 'Omarchy',
    mode: 'dark',
    tagline: 'Retro warm charcoal surfaces with amber-orange punch and high-legibility cream text',
    inspiration: 'Omarchy · Gruvbox',
    palette: {
      bg: '#282828',
      surface: '#1d2021',
      surface2: '#3c3836',
      text: '#ebdbb2',
      accent: '#fe8019',
      ok: '#b8bb26',
      warn: '#fabd2f',
      danger: '#fb4934',
      terminalBg: '#181a1b',
    },
  },
  {
    id: 'rose-pine',
    name: 'Rosé Pine',
    family: 'Omarchy',
    mode: 'dark',
    tagline: 'All natural pine, faux fur, and understated iris & foam highlights for deep focus',
    inspiration: 'Omarchy · Rosé Pine',
    palette: {
      bg: '#191724',
      surface: '#1f1d2e',
      surface2: '#26233a',
      text: '#e0def4',
      accent: '#c4a7e7',
      ok: '#9ccfd8',
      warn: '#f6c177',
      danger: '#eb6f92',
      terminalBg: '#14121f',
    },
  },
  {
    id: 'catppuccin-latte',
    name: 'Catppuccin Latte',
    family: 'Omarchy',
    mode: 'light',
    tagline: 'Daylight pastel companion to Mocha with crisp mauve accents and soft mantle chrome',
    inspiration: 'Omarchy · Catppuccin Latte',
    palette: {
      bg: '#eff1f5',
      surface: '#e6e9ef',
      surface2: '#dce0e8',
      text: '#4c4f69',
      accent: '#8839ef',
      ok: '#40a02b',
      warn: '#df8e1d',
      danger: '#d20f39',
      terminalBg: '#1e1e2e',
    },
  },
  {
    id: 'antigravity-light',
    name: 'Antigravity Studio',
    family: 'Antigravity',
    mode: 'light',
    tagline: 'High-clarity studio white workspace with neutral cool surfaces and precision cobalt',
    inspiration: 'Google Antigravity Light',
    palette: {
      bg: '#ffffff',
      surface: '#f7f8fa',
      surface2: '#f1f3f6',
      text: '#1b1d21',
      accent: '#1a73e8',
      ok: '#137333',
      warn: '#b06000',
      danger: '#c5221f',
      terminalBg: '#0e1013',
    },
  },
];

const THEME_BY_ID = new Map<AutCirThemeId, AutCirThemeDefinition>(
  AUTCIR_THEMES.map((theme) => [theme.id, theme]),
);

export function resolveThemeId(raw?: string | null): AutCirThemeId {
  if (!raw) return 'antigravity-dark';
  if (raw === 'dark') return 'antigravity-dark';
  if (raw === 'light') return 'antigravity-light';
  return THEME_BY_ID.has(raw as AutCirThemeId) ? (raw as AutCirThemeId) : 'antigravity-dark';
}

export function getThemeById(themeId: AutCirThemeId): AutCirThemeDefinition {
  return THEME_BY_ID.get(themeId) ?? AUTCIR_THEMES[0];
}

export function toggleLightDarkTheme(currentId: AutCirThemeId): AutCirThemeId {
  const current = getThemeById(currentId);
  if (currentId === 'catppuccin-mocha') return 'catppuccin-latte';
  if (currentId === 'catppuccin-latte') return 'catppuccin-mocha';
  if (currentId === 'antigravity-dark') return 'antigravity-light';
  if (currentId === 'antigravity-light') return 'antigravity-dark';
  return current.mode === 'dark' ? 'claude-parchment' : 'antigravity-dark';
}

export function filterThemes(
  modeFilter: 'all' | 'dark' | 'light',
  query = '',
): AutCirThemeDefinition[] {
  const q = query.trim().toLowerCase();
  return AUTCIR_THEMES.filter((t) => {
    if (modeFilter !== 'all' && t.mode !== modeFilter) return false;
    if (!q) return true;
    return (
      t.name.toLowerCase().includes(q) ||
      t.family.toLowerCase().includes(q) ||
      t.tagline.toLowerCase().includes(q) ||
      t.inspiration.toLowerCase().includes(q)
    );
  });
}
