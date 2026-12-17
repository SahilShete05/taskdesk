// What Taskdesk installs, as an inline list where it is needed (server/installer.ts): the AI account step installs
// Claude Code when Claude is picked, the GitHub step the GitHub CLI (and on a Mac offers Apple's Command Line Tools).
// One calm list instead of a terminal. Each item shows a spinner while it installs and a tick when it is there; items already there are ticked at
// once. A progress bar and one line say what happens now; the installers' own output stays behind "Details". An item
// that failed says why, with Retry. An optional item (Apple's Command Line Tools on a Mac) has its own Install (G) in
// its row (key G, or `extraKey`) and never holds the step up. A fresh computer has nothing installed: without this step the tester did not know
// Claude Code was being installed, and the sign-in failed because it was not there yet.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type InstallItem, type InstallStatus } from './api.ts';
import { Button, StatusMark } from './ui/parts.tsx';
import { Shimmer } from './components/ui/shimmer.tsx';
import { TourMore } from './TourChoice.tsx';
import { serverText, t, useT } from './i18n.ts';

/** `only`: just these items (the model step installs Claude Code alone). `onStatus`: every status, for the tour.
 *  `onReady`: once, when the items shown turn ready (never again on every poll).
 *  `enterStarts`: Enter installs too. `quiet`: the setup wizard's install step, whose footer has the screen's one main
 *  button: Install and Retry here are plain buttons (I, R). `extraKey`: the optional item's key (G; the GitHub step,
 *  where G signs in, uses T). */
export function InstallList({ only, onStatus, onReady, autoStart = false, enterStarts = false, quiet = false, extraKey = 'g' }: { only?: InstallItem['id'][]; onStatus?: (s: InstallStatus) => void; onReady?: () => void; autoStart?: boolean; enterStarts?: boolean; quiet?: boolean; extraKey?: string }) {
  const tr = useT();
  const [st, setSt] = useState<InstallStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const shown = st ? { ...st, items: st.items.filter((i) => !only || only.includes(i.id)) } : null;
  // Optional items (Apple's Command Line Tools) never hold the tour up: only their own button installs them.
  const ready = !!shown && shown.items.every((i) => i.optional || i.state === 'present' || i.state === 'done');

  const look = useCallback(() => {
    api.installStatus().then((s) => {
      setSt(s);
      setErr(null);
    }).catch((e) => setErr((e as Error).message));
  }, []);
  useEffect(look, [look]);
  // While it runs: every second, so the ticks come in as they happen; else every 5 s (an outside agent may install).
  useEffect(() => {
    const t = setInterval(look, st?.running ? 1000 : 5000);
    return () => clearInterval(t);
  }, [look, st?.running]);
  useEffect(() => {
    if (shown) onStatus?.(shown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st]);
  const wasReady = useRef(false);
  useEffect(() => {
    if (ready && !wasReady.current) onReady?.();
    wasReady.current = ready;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  // The main Install never starts an optional item, also when `only` lists it to show its row (Apple's tools).
  const start = useCallback(() => {
    setAsked(true);
    setErr(null);
    const needed = only?.filter((id) => !st?.items.find((i) => i.id === id)?.optional);
    api.install(needed).then(setSt).catch((e) => setErr((e as Error).message));
  }, [only, st]);
  // One optional item, on its own click (G), once the needed ones are there (its run can take Apple's installer 15
  // minutes, and one run at a time): the server installs it only when named.
  const extra = shown?.items.find((i) => i.optional && (i.state === 'missing' || i.state === 'failed')) ?? null;
  const startExtra = useCallback((id: InstallItem['id']) => {
    setErr(null);
    api.install([id]).then(setSt).catch((e) => setErr((e as Error).message));
  }, []);
  useEffect(() => {
    if (autoStart && shown && !ready && !shown.running && !asked) start();
  }, [autoStart, shown, ready, asked, start]);

  // I installs, as the button (R retries after a failure; Enter too with `enterStarts`); the tour's own keys do the rest.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement | null)?.tagName === 'INPUT') return;
      const k = e.key.toLowerCase();
      if (k === extraKey && !e.shiftKey && extra && ready && shown && !shown.running) {
        e.preventDefault();
        e.stopImmediatePropagation();
        startExtra(extra.id);
        return;
      }
      if ((k === 'i' || k === 'r' || (enterStarts && k === 'enter' && !e.shiftKey)) && shown && !ready) {
        e.preventDefault();
        // Before the tour's own handler on the same window (it would go on to the next screen).
        e.stopImmediatePropagation();
        if (!shown.running) start();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [shown, ready, start, enterStarts, extra, startExtra, extraKey]);

  if (!shown) return err ? <p className="tm-note" role="alert">{err}</p> : <Shimmer className="muted">{tr('Checking this computer…')}</Shimmer>;
  const needed = counted(shown.items);
  const failed = needed.some((i) => i.state === 'failed');
  const missing = needed.filter((i) => i.state === 'missing' || i.state === 'failed').length;
  const pct = Math.round(progressOf(needed) * 100);
  const apple = needed.find((i) => i.id === 'clt' && i.state === 'running');
  return (
    <div className="ti">
      <ul className="tour-checks" aria-label={tr('What Taskdesk needs')}>
        {shown.items.map((i) => (
          <li key={i.id} className={`tour-check ${markOf(i)}`}>
            <span className="tour-check-mark">
              {i.state === 'running' ? <StatusMark state="working" size={20} label={tr('Installing {name}', { name: i.title })} /> : <StatusMark state={i.state === 'present' || i.state === 'done' ? 'ok' : i.state === 'failed' ? 'error' : 'todo'} size={20} />}
            </span>
            <span className="tour-check-text">
              <b>{i.title}</b>
              <span>{lineOf(i)}</span>
            </span>
            {i.optional && (i.state === 'missing' || i.state === 'failed') && ready && !shown.running && (
              <Button size="sm" className="tour-check-act" kbd={extraKey.toUpperCase()} onClick={() => startExtra(i.id)} tip={tr('Opens Apple’s own installer in its window ({key})', { key: extraKey.toUpperCase() })}>
                {i.state === 'failed' ? tr('Try again') : tr('Install')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {/* Only an optional item left to offer (Apple's tools on the GitHub step): no bar, nothing runs. */}
      {needed.length > 0 && (
      <div className="ti-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={tr('Install progress')}>
        <div className="coach-bar">
          <div style={{ width: `${pct}%` }} />
        </div>
        <p className="tm-note" role="status">{apple ? tr('Waiting for Apple’s installer: finish it in its own window. This takes 5 to 15 minutes.') : ready ? tr('Everything is installed.') : shown.running ? `${nowOf(needed)} ${tr('This takes a minute or two.')}` : failed ? tr('Something did not install. Check the internet connection, then try again.') : tr('{n} of {total} to install. Nothing needs an admin password.', { n: missing, total: needed.length })}</p>
      </div>
      )}
      {!ready && !shown.running && (
        <div className="tm-actions">
          <Button variant={quiet ? 'outline' : 'primary'} kbd={quiet ? undefined : enterStarts ? '↵' : failed ? 'R' : 'I'} onClick={start} tip={failed ? tr('Try again (R)') : tr('Install what is missing (I)')}>
            {failed ? tr('Retry') : missing === needed.length ? tr('Install') : tr('Install the rest')}
          </Button>
        </div>
      )}
      {err && <p className="tm-note" role="alert">{err}</p>}
      {shown.log && (
        <TourMore summary={tr('Details')}>
          <pre className="ti-log">{shown.log.trim()}</pre>
        </TourMore>
      )}
    </div>
  );
}

const markOf = (i: InstallItem) => (i.state === 'present' || i.state === 'done' ? 'ok' : i.state === 'failed' ? 'bad' : i.state === 'running' ? 'running' : 'warn');
function lineOf(i: InstallItem): string {
  if (i.state === 'present') return t('Already on this computer');
  if (i.state === 'done') return t('Installed');
  if (i.state === 'running') return i.id === 'clt' ? t('In Apple’s installer window…') : t('Installing now…');
  if (i.state === 'waiting') return t('Next in line');
  if (i.state === 'failed') return (i.error && serverText(i.error)) || t('Did not install.');
  return serverText(i.about);
}
/** The same rule as the server's `counted` (server/installer.ts): the needed items, and an optional one only while it is
 *  part of a run. */
const counted = (items: InstallItem[]) => items.filter((i) => !i.optional || (i.state !== 'present' && i.state !== 'missing'));
/** The same rule as the server's progressOf (server/installer.ts), for the items counted. */
function progressOf(items: InstallItem[]): number {
  if (!items.length) return 1;
  return items.reduce((s, i) => s + (i.state === 'present' || i.state === 'done' ? 1 : i.state === 'running' ? 0.5 : 0), 0) / items.length;
}
function nowOf(items: InstallItem[]): string {
  const run = items.find((i) => i.state === 'running');
  return run ? t('Installing {name}.', { name: run.title }) : t('Starting.');
}
