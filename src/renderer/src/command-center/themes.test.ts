import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTCIR_THEMES,
  filterThemes,
  getThemeById,
  resolveThemeId,
  toggleLightDarkTheme,
} from './themes';

test('theme registry includes Antigravity, Claude Design.md, and Omarchy palettes', () => {
  assert.ok(AUTCIR_THEMES.length >= 9);
  const ids = new Set(AUTCIR_THEMES.map((t) => t.id));
  assert.ok(ids.has('antigravity-dark'));
  assert.ok(ids.has('claude-parchment'));
  assert.ok(ids.has('catppuccin-mocha'));
  assert.ok(ids.has('catppuccin-latte'));
  assert.ok(ids.has('tokyo-night'));
  assert.ok(ids.has('nord'));
  assert.ok(ids.has('gruvbox-dark'));
  assert.ok(ids.has('rose-pine'));
});

test('resolveThemeId maps legacy dark/light values and falls back safely', () => {
  assert.equal(resolveThemeId('dark'), 'antigravity-dark');
  assert.equal(resolveThemeId('light'), 'antigravity-light');
  assert.equal(resolveThemeId('catppuccin-mocha'), 'catppuccin-mocha');
  assert.equal(resolveThemeId('unknown-theme'), 'antigravity-dark');
  assert.equal(resolveThemeId(null), 'antigravity-dark');
});

test('toggleLightDarkTheme pairs Catppuccin and Antigravity cleanly', () => {
  assert.equal(toggleLightDarkTheme('catppuccin-mocha'), 'catppuccin-latte');
  assert.equal(toggleLightDarkTheme('catppuccin-latte'), 'catppuccin-mocha');
  assert.equal(toggleLightDarkTheme('antigravity-dark'), 'antigravity-light');
  assert.equal(toggleLightDarkTheme('tokyo-night'), 'claude-parchment');
  assert.equal(getThemeById('claude-parchment').palette.accent, '#c96442');
});

test('filterThemes narrows by mode and search query', () => {
  const lightThemes = filterThemes('light');
  assert.ok(lightThemes.every((t) => t.mode === 'light'));
  assert.ok(lightThemes.some((t) => t.id === 'claude-parchment'));

  const omarchyCat = filterThemes('all', 'catppuccin');
  assert.equal(omarchyCat.length, 2);
});
