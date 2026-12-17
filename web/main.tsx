import { localizeKeys } from './keys.ts';
import { installKeymap } from './keymap.ts';
import { guardComposing } from './typing.ts';
import { Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { startTooltips } from './tooltip.ts';
import '@fontsource/geist/400.css';
import '@fontsource/geist/500.css';
import '@fontsource/geist/600.css';
import '@fontsource/geist-mono/400.css';
import '@fontsource/geist-mono/500.css';
import './tailwind.css';
import './tokens.css';
import './styles.css';
import './theme.ts';
import './featurestyles.ts';
import { App } from './App.tsx';
import { reportError, watchErrors } from './errors.ts';
import { BugReport } from './BugReport.tsx';
import { t } from './i18n.ts';
import { Button } from './ui.tsx';

watchErrors();
// Before any key handler: a key the input method is composing with is its own (typing.ts).
guardComposing(window);

if (navigator.userAgent.includes('Electron')) document.documentElement.classList.add('electron');
// Windows and Linux: the key hints read Ctrl, Alt and Shift instead of ⌘, ⌥ and ⇧ (keys.ts).
localizeKeys(document.body);
// The person's own keys go in front of every key handler of the app (keymap.ts): installed before the app starts.
installKeymap();
// The Mac app draws its window buttons over the page (room for them: --mac-buttons); Windows and Linux have a title bar.
if (navigator.userAgent.includes('Electron') && navigator.userAgent.includes('Macintosh')) document.documentElement.classList.add('mac-app');
// A file dropped outside a drop zone must not open in the window.
for (const type of ['dragover', 'drop'] as const) window.addEventListener(type, (e) => e.preventDefault());

// A lazy chunk of an older build is gone after an update: load the new build instead of failing.
window.addEventListener('vite:preloadError', (e) => {
  e.preventDefault();
  location.reload();
});

// An error while rendering unmounts the whole app and leaves a white window. Show what happened instead, and load
// again by itself once (most such errors come from a state that a fresh load no longer has); a second error within
// a minute waits for the person (R or the button), so a lasting bug never loops.
const RELOAD_KEY = 'taskdesk-crash-reload';
type CrashState = { error: Error | null; waiting: boolean; reporting: boolean; sent: string };
class Crashed extends Component<{ children: ReactNode }, CrashState> {
  state: CrashState = { error: null, waiting: false, reporting: false, sent: '' };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error('[taskdesk] render error', error);
    reportError('render', error);
    let last = 0;
    try {
      last = Number(sessionStorage.getItem(RELOAD_KEY)) || 0;
    } catch {}
    // A second error within a minute: the person decides (Load again, or report it).
    if (Date.now() - last < 60_000) return this.setState({ waiting: true });
    try {
      sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    } catch {}
    setTimeout(() => location.reload(), 1500);
  }
  componentDidUpdate() {
    if (this.state.error && !this.state.reporting) window.addEventListener('keydown', onReloadKey);
    else window.removeEventListener('keydown', onReloadKey);
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="crashed" role="alert">
        <div className="crashed-box">
          <b>{t('Taskdesk hit an error')}</b>
          <code>{error.message}</code>
          <Button onClick={() => location.reload()} data-tip={t('Load again · R')}>
            {t('Load again')}
          </Button>
          {this.state.waiting && !this.state.sent && (
            <Button variant="ghost" onClick={() => this.setState({ reporting: true })}>
              {t('Report this bug')}
            </Button>
          )}
          {this.state.sent && <span className="hint">{this.state.sent}</span>}
        </div>
        {this.state.reporting && (
          <BugReport open={{ task: null, shot: null, crash: `${error.name}: ${error.message}` }} onClose={() => this.setState({ reporting: false })} onSent={(sent) => this.setState({ reporting: false, sent })} />
        )}
      </div>
    );
  }
}
function onReloadKey(e: KeyboardEvent) {
  if (e.key === 'r' || e.key === 'R') location.reload();
}

startTooltips();
createRoot(document.getElementById('root')!).render(
  <Crashed>
    <App />
  </Crashed>,
);
try {
  sessionStorage.removeItem('taskdesk-boot-retries'); // the boot guard in index.html: the app runs
} catch {}
