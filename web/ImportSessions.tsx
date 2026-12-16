// "Bring in chats": the person's Claude Code, Codex and Antigravity sessions from outside Taskdesk, taken over as
// tasks (server/sessionimport.ts). In the welcome tour (after the agent connection) and in Settings › Updates and system
// (⌘K "Bring in chats").
//
// First a simple choice, one line each: bring in all (the default), pick sessions, or skip (the tour only). Only
// "Pick chats" shows the list, grouped by day. Keys, choice: ↑/↓ (J/K) move, A all, P pick, N skip, ↵ goes on.
// List: ↑/↓ (J/K) move, Space or X ticks, A ticks all or none, ↵ brings in, Esc goes back to the choice.
// In the tour the tour's own key handler passes every key here first (`bindKeys`), as for ImportComputer.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, type SessionSource } from './api.ts';
import { I } from './icons.tsx';
import { Button, IconRow } from './ui/parts.tsx';
import { Shimmer } from './ui.tsx';
import { Checkbox } from './components/ui/checkbox.tsx';
import { TourChoice } from './TourChoice.tsx';
import { useT } from './i18n.ts';
import type { Foot } from './SetupShell.tsx';
import { ENGINE_LABEL, ago, batches, enginesFound, folderName, grouped, picksOf, rowsOf } from './sessionpick.ts';

type Choice = 'all' | 'pick' | 'none';

/** `onFoot`: in the setup wizard its footer (web/SetupShell.tsx) shows this part's Back and main button instead of its own. */
export function ImportSessions({ tour = false, onDone, onSkip, onBack, bindKeys, onFoot }: { tour?: boolean; onDone?: (count: number) => void; onSkip?: () => void; onBack?: () => void; bindKeys?: (fn: ((e: KeyboardEvent) => boolean) | null) => void; onFoot?: (f: Foot) => void }) {
  const tr = useT();
  const [sources, setSources] = useState<SessionSource[] | null>(null);
  const [error, setError] = useState('');
  const [choice, setChoice] = useState<Choice>('all');
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [cursor, setCursor] = useState(0);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ imported: number; failed: { id: string; error: string }[] } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    setSources(null);
    setError('');
    api.sessionSources().then(
      (r) => setSources(r.sources),
      (e: Error) => setError(e.message),
    );
  }, []);
  useEffect(load, [load]);

  const rows = useMemo(() => rowsOf(sources ?? []), [sources]);
  const now = Date.now();
  const today = new Date(now).setHours(0, 0, 0, 0);
  const groups = useMemo(() => grouped(rows, today), [rows, today]);
  const errors = (sources ?? []).filter((s) => s.error);
  const computers = (sources ?? []).filter((s) => s.computer);
  const choices: Choice[] = ['all', 'pick'];

  const toggle = useCallback((key: string) => setPicked((p) => {
    const n = new Set(p);
    if (n.has(key)) n.delete(key);
    else n.add(key);
    return n;
  }), []);
  const allOrNone = useCallback(() => setPicked((p) => (p.size === rows.length ? new Set() : new Set(rows.map((r) => r.key)))), [rows]);

  const bring = useCallback((keys: Set<string>) => {
    if (busy) return;
    if (!keys.size) return onSkip?.();
    setBusy(true);
    void (async () => {
      // The server brings in PICKS_PER_REQUEST at a time: send every pick, one batch after the other.
      const done: { imported: number; failed: { id: string; error: string }[] } = { imported: 0, failed: [] };
      const all = batches(picksOf(rows, keys));
      for (let i = 0; i < all.length; i++) {
        try {
          const r = await api.importSessions(all[i]);
          done.imported += r.imported.length;
          done.failed.push(...r.failed);
        } catch (e) {
          const why = (e as Error).message;
          // Nothing answered yet: the error alone. Else what came in, and the picks not sent with the error.
          if (i === 0) {
            setBusy(false);
            setError(why);
            return;
          }
          for (const b of all.slice(i)) done.failed.push(...b.map((p) => ({ id: p.id, error: why })));
          break;
        }
      }
      setBusy(false);
      setResult(done);
      setPicked(new Set());
      setPicking(false);
      if (!tour) load();
    })();
  }, [busy, rows, onSkip, tour, load]);

  /** ↵ on the choice: bring in all, open the list, or go on without. */
  const go = useCallback((c: Choice = choice) => {
    if (c === 'all') bring(new Set(rows.map((r) => r.key)));
    else if (c === 'pick') {
      setPicking(true);
      setCursor(0);
    } else onSkip?.();
  }, [choice, bring, rows, onSkip]);

  /** One key; true when it was this part's. */
  const onKey = useCallback((e: KeyboardEvent): boolean => {
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    const k = e.key;
    if (result) {
      if (tour && k === 'Enter') onDone?.(result.imported);
      else return false;
      return true;
    }
    if (!rows.length) {
      if (tour && sources && k === 'Enter') onSkip?.();
      else return false;
      return true;
    }
    if (picking) {
      if (k === 'ArrowDown' || k === 'j') setCursor((c) => Math.min(c + 1, rows.length - 1));
      else if (k === 'ArrowUp' || k === 'k') setCursor((c) => Math.max(c - 1, 0));
      else if ((k === ' ' || k === 'x') && rows[cursor]) toggle(rows[cursor].key);
      else if (k === 'a') allOrNone();
      else if (k === 'Enter' && picked.size) bring(picked);
      else if (k === 'Escape') setPicking(false);
      else return false;
      return true;
    }
    const i = choices.indexOf(choice);
    if (k === 'ArrowDown' || k === 'j') setChoice(choices[Math.min(i + 1, choices.length - 1)]);
    else if (k === 'ArrowUp' || k === 'k') setChoice(choices[Math.max(i - 1, 0)]);
    else if (k === 'a') setChoice('all');
    else if (k === 'p') go('pick');
    else if (k === 'Enter') go();
    else return false;
    return true;
  }, [result, tour, rows, sources, picking, cursor, picked, choice, choices, toggle, allOrNone, bring, go, onDone, onSkip]);

  // In the tour its key handler asks this part first; in Settings only while this part has the focus.
  useEffect(() => {
    if (bindKeys) {
      bindKeys(onKey);
      return () => bindKeys(null);
    }
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (!box.current?.contains(el)) return;
      if (onKey(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [bindKeys, onKey]);

  // The row under the cursor stays in view.
  useEffect(() => {
    if (picking) box.current?.querySelector('.imp-row.cur')?.scrollIntoView({ block: 'nearest' });
  }, [picking, cursor]);

  const many = rows.length === 1 ? tr('Bring in your {engine} chat', { engine: enginesFound(rows) }) : tr('Bring in all {n} chats from {engines}', { n: rows.length, engines: enginesFound(rows) });
  // The wizard's footer: the same Back and main button this part shows on its own elsewhere.
  useEffect(() => {
    if (!onFoot) return;
    const back = picking ? () => setPicking(false) : onBack;
    if (result) return onFoot({ back, primary: { label: tr('Continue'), onClick: () => onDone?.(result.imported) } });
    if (!rows.length) return onFoot({ back, primary: { label: tr('Continue'), onClick: () => onSkip?.(), disabled: !sources && !error } });
    if (picking) return onFoot({ back, primary: { label: picked.size ? tr('Bring in {n}', { n: picked.size }) : tr('Tick chats to bring in'), onClick: () => bring(picked), disabled: !picked.size, busy } });
    onFoot({ back, primary: { label: choice === 'all' ? tr('Bring in {n}', { n: rows.length }) : choice === 'pick' ? tr('Pick chats') : tr('Continue'), onClick: () => go(), busy } });
  });

  if (result)
    return (
      <div className="imp" ref={box}>
        <IconRow as="p" wrap className="imp-done" icon={<I.check />}>
          {result.imported === 0
            ? tr('Nothing was brought in.')
            : result.imported === 1
              ? tr('Brought in 1 chat. It waits in your chat list: write to it and it goes on where it stopped.')
              : tr('Brought in {n} chats. They wait in your chat list: write to one and it goes on where it stopped.', { n: result.imported })}
        </IconRow>
        {!!result.failed.length && <p className="imp-err">{tr('{n} could not be read: {why}', { n: result.failed.length, why: [...new Set(result.failed.map((f) => f.error))].join('; ') })}</p>}
        {onFoot ? null : tour ? (
          <div className="tour-foot">
            <span />
            <Button variant="primary" kbd="↵" onClick={() => onDone?.(result.imported)}>
              {tr('Continue')}
            </Button>
          </div>
        ) : (
          <Button size="sm" onClick={() => setResult(null)}>
            {tr('Bring in more')}
          </Button>
        )}
      </div>
    );

  return (
    <div className="imp" ref={box} tabIndex={-1}>
      {!sources && !error && <Shimmer>{tour ? tr('Looking for your chats…') : tr('Looking for your chats on this computer and your other computers…')}</Shimmer>}
      {error && (
        <p className="imp-err">
          {error}{' '}
          <Button size="sm" onClick={load}>
            {tr('Try again')}
          </Button>
        </p>
      )}
      {sources && !rows.length && (
        <p className="muted">
          {tr('No chats found from the last 90 days.')} {!computers.length && tr('Chats on your own computer show here once it is paired and online.')}
        </p>
      )}

      {!!rows.length && !picking && (
        <div className="tour-uses stack imp-choices" role="radiogroup" aria-label={tr('Which chats to bring in')}>
          <TourChoice on={choice === 'all'} k="A" title={many} onPick={() => setChoice('all')} />
          <TourChoice on={choice === 'pick'} k="P" title={tr('Pick which chats to bring in')} onPick={() => go('pick')} />
        </div>
      )}
      {/* The tour's Skip already says "not now"; a third choice for the same would only add a button to wonder about. */}
      {!!rows.length && !picking && tour && (
        <p className="tour-note">{tr('You can also bring them in later from Settings.')}</p>
      )}

      {!!rows.length && picking && (
        <div className="imp-pick">
          <div className="imp-pick-head">
            <Button variant="ghost" size="sm" kbd="esc" tip={tr('Back to the choice (esc)')} onClick={() => setPicking(false)}>
              {tr('Back')}
            </Button>
            <span className="imp-pick-count">{tr('{n} of {total} picked', { n: picked.size, total: rows.length })}</span>
            <Button variant="ghost" size="sm" kbd="A" tip={tr('Tick all or none (A)')} onClick={allOrNone}>
              {picked.size === rows.length ? tr('None') : tr('All')}
            </Button>
          </div>
          <div className="imp-scroll" role="listbox" aria-multiselectable aria-label={tr('Chats')}>
            {groups.map((g) => (
              <div key={g.label} className="imp-group" role="group" aria-label={tr(g.label)}>
                <p className="imp-group-label">{tr(g.label)}</p>
                {g.rows.map((r) => {
                  const i = rows.indexOf(r);
                  const on = picked.has(r.key);
                  return (
                    <div
                      key={r.key}
                      role="option"
                      aria-selected={on}
                      className={`imp-row ${on ? 'on' : ''} ${i === cursor ? 'cur' : ''}`}
                      onClick={() => {
                        setCursor(i);
                        toggle(r.key);
                      }}
                    >
                      <Checkbox className="imp-box" checked={on} tabIndex={-1} aria-hidden />
                      <span className="imp-title" title={r.title}>{r.title}</span>
                      <span className="imp-meta" title={r.cwd ?? ''}>
                        <i className={`imp-dot e-${r.engine}`} aria-hidden />
                        {[ENGINE_LABEL[r.engine], folderName(r.cwd), computers.length ? r.fromName : '', ago(r.at, now)].filter(Boolean).join(' · ')}
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}

      {errors.map((s) => (
        <p key={s.id} className="imp-err">{s.name}: {s.error}</p>
      ))}

      {!onFoot && (tour || !!rows.length) && (
        <div className={tour ? 'tour-foot' : 'imp-foot'}>
          {onBack && !picking ? (
            <Button variant="ghost" kbd="←" onClick={onBack}>
              {tr('Back')}
            </Button>
          ) : (
            <span />
          )}
          {!rows.length ? (
            tour && sources && (
              <Button variant="primary" kbd="↵" onClick={onSkip}>
                {tr('Continue')}
              </Button>
            )
          ) : picking ? (
            <Button variant="primary" kbd="↵" busy={busy} disabled={!picked.size} onClick={() => bring(picked)}>
              {picked.size ? tr('Bring in {n}', { n: picked.size }) : tr('Tick chats to bring in')}
            </Button>
          ) : (
            <Button variant="primary" kbd="↵" busy={busy} onClick={() => go()}>
              {choice === 'all' ? tr('Bring in {n}', { n: rows.length }) : choice === 'pick' ? tr('Pick chats') : tr('Continue')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
