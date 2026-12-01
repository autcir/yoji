import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './fonts.css';
import './styles.css';
import { App } from './App';
import { getConfig, setConfig } from './config';
import { connect } from './data';
import { bridge } from './platform';
import { QuickWindow } from './QuickWindow';
import { guardFileDrops } from './paneDrop';
import { installTheme } from './theme';
import { setAppVisible } from '../../shared/visibility';
import { TrayApp } from './TrayApp';

installTheme();
guardFileDrops();

/** Polling pauses while the window is hidden or minimised (Electron reports that as document visibility). */
const reportVisible = () => setAppVisible(document.visibilityState === 'visible');
reportVisible();
document.addEventListener('visibilitychange', reportVisible);

const view = location.hash.replace(/^#\/?/, '') || 'main';

async function boot() {
  const cfg = await bridge.getConfig();
  setConfig(cfg);
  if (bridge.isMac) document.documentElement.classList.add('mac');
  // Windows draws its caption buttons into yoji's chrome row, Linux keeps its own title bar (styles.css, windows.ts).
  if (bridge.os === 'windows' || bridge.os === 'linux') document.documentElement.classList.add(`os-${bridge.os}`);
  document.documentElement.classList.add(`view-${view}`);
  if (view !== 'main' && cfg.convexUrl) connect(cfg.convexUrl, !!cfg.account);
  bridge.onConfig((c) => {
    const prev = getConfig();
    setConfig(c);
    if (view !== 'main' && c.convexUrl && (c.convexUrl !== prev?.convexUrl || c.account !== prev?.account)) {
      connect(c.convexUrl, !!c.account);
    }
  });
  createRoot(document.getElementById('root')!).render(
    <StrictMode>{view === 'tray' ? <TrayApp /> : view === 'quick' ? <QuickWindow /> : <App />}</StrictMode>,
  );
}

void boot();
