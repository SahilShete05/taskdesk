// A Bot's work list in the details panel (web/worklist.ts, docs/bots.md "Work list"): what it does now, what waits,
// and what runs on a schedule, with a summary and a selectable list. The Bot keeps the list itself through the api
// tool; its owner and team change it here. Keys: ⇧E adds work (opens the panel on Backlog), ⌘K "Bot work: …" opens a list.
import { useEffect, useRef, useState } from 'react';
import { history, quiet, record, undoable, type UndoStep } from './undo.ts';
import { api, type Task, type WorkflowJob } from './api.ts';
import { I } from './icons.tsx';
import { ago } from './md.tsx';
import { cronText, nextRunText, schedTitle } from './Panel.tsx';
import { pausedTip, runJobNow, toggleJob } from './jobs.tsx';
import { isMine } from './team.ts';
import { getLang, langLocale, t, useT } from './i18n.ts';
import { STATUS_LABEL, sortWork, type WorkItem, type WorkStatus } from './worklist.ts';
import { safeHref } from './links.ts';
import { Badge, Button, Dot, Empty, IconButton, Select, StatusMark } from "./ui.tsx";
import { Card, CardHeader, CardTitle } from "./components/ui/card.tsx";
import { Input } from "./components/ui/input.tsx";

export type WorkTab = 'doing' | 'backlog' | 'jobs' | 'done';
/** Opens the work list on a tab (`add`: and puts the cursor into "Add work"). App opens the panel first. */
export const WORK_EVENT = 'taskdesk:work';
export type WorkEvent = { tab: WorkTab; add?: boolean };

/** "5m ago", or "just now" (md.tsx ago says "now" under a minute). */
const since = (at: number) => (ago(at) === t('now') ? t('just now') : t('{t} ago', { t: ago(at) }));
/** The date locale: German in German, else the browser's own (as before). */
const loc = () => (getLang() === 'en' ? undefined : langLocale());
const flash = (m: string) => window.dispatchEvent(new CustomEvent('taskdesk:flash', { detail: m }));
const set = (task: Task, item: Parameters<typeof api.setWork>[1]) => api.setWork(task.id, item).catch((e: Error) => flash(e.message));

/** The tab a Bot's list opens on: what it does now, else what waits, else its routines. */
export function firstTab(task: Pick<Task, 'work' | 'workflow'>): WorkTab {
  const w = task.work ?? [];
  if (w.some((x) => x.status === 'doing')) return 'doing';
  if (w.some((x) => x.status === 'backlog')) return 'backlog';
  if (task.workflow?.jobs.length) return 'jobs';
  return w.length ? 'done' : 'backlog';
}

function ItemRow({ task, w, onRemove }: { task: Task; w: WorkItem; onRemove: (w: WorkItem) => void }) {
  const tr = useT();
  const next: WorkStatus = w.status === 'backlog' ? 'doing' : w.status === 'doing' ? 'done' : 'backlog';
  const facts = [w.from && tr('from {who}', { who: w.from }), w.status === 'done' && w.doneAt ? tr('done {when}', { when: since(w.doneAt) }) : since(w.createdAt)].filter(Boolean).join(' · ');
  return (
    <Card className={`work-item ${w.status}`} data-testid="work-item">
      <IconButton size="sm" className={`work-dot ${w.status}`} label={tr('Move to {status}', { status: tr(STATUS_LABEL[next]) })} tip={tr('{now} · click: {next}', { now: tr(STATUS_LABEL[w.status]), next: tr(STATUS_LABEL[next]) })} onClick={() => (record(tr('Moved “{title}” to {status}', { title: w.title.slice(0, 40), status: tr(STATUS_LABEL[next]) }), () => api.setWork(task.id, { id: w.id, status: w.status })), set(task, { id: w.id, status: next }))}>
        <StatusMark state={w.status === 'done' ? 'done' : w.status === 'doing' ? 'progress' : 'todo'} />
      </IconButton>
      <div className="work-body">
        <div className="work-title" title={facts}>
          {safeHref(w.url) ? (
            <a href={safeHref(w.url)!} target="_blank" rel="noreferrer">
              {w.title}
            </a>
          ) : (
            w.title
          )}
        </div>
        {w.note && <div className="work-note">{w.note}</div>}
      </div>
      <IconButton size="sm" className="work-x" label={tr('Remove')} tip={tr('Remove from the list (Undo for a few seconds)')} onClick={() => onRemove(w)}>
        <I.close />
      </IconButton>
    </Card>
  );
}

/** How the last run ended, as a dot's tone: quiet (nothing to say) green, a report blue, failed red, none grey. */
const endTone = (end: string | undefined) => (end === "quiet" ? "ok" : end === "report" ? "info" : end === "failed" ? "bad" : "muted");
const lastText = (j: WorkflowJob) =>
  !j.last ? (j.lastRunAt ? t('Last run {when}', { when: since(j.lastRunAt) }) : t('Not run yet')) : `${since(j.last.at)}: ${j.last.text || (j.last.end === 'quiet' ? t('nothing new') : j.last.end === 'failed' ? t('failed') : t('reported'))}`;

/** One routine (a scheduled job): folded to its bold title, the last run's dot and two icon buttons; a click on the
 *  title opens what it does, when it runs, how the last run ended, and Delete. */
function RoutineRow({ task, j }: { task: Task; j: WorkflowJob }) {
  const tr = useT();
  const [gone, setGone] = useState(false);
  const [open, setOpen] = useState(false);
  if (gone) return null;
  const mine = isMine(task);
  const title = j.title || schedTitle(j.prompt);
  return (
    <Card className={`work-routine ${j.paused ? 'paused' : ''} ${open ? 'open' : ''}`} data-testid="work-routine">
      <div className="work-rhead">
        <Button
          variant="ghost"
          className="work-rtoggle"
          aria-expanded={open}
          data-tip={open ? tr('Hide the details') : tr('Show what it does, when it runs and the last run')}
          onClick={() => setOpen(!open)}
          onDoubleClick={() => {
            if (!mine) return;
            const name = window.prompt(tr('Name of this schedule'), title);
            if (name !== null) (record(tr('Renamed the schedule “{title}”', { title }), () => api.nameJob(task.id, j.id, j.title ?? '')), void api.nameJob(task.id, j.id, name));
          }}
        >
          <I.chevron />
          <Dot tone={endTone(j.last?.end)} size="sm" className="work-last-dot" label={tr('Last run: {text}', { text: lastText(j) })} tip={tr('Last run: {text}', { text: lastText(j) })} />
          <span className="work-rtitle">{title}</span>
          {j.paused ? <Badge size="sm" tip={pausedTip(j)}><I.pause /><span className="sr-only">{tr('paused')}</span></Badge> : j.failures ? <Badge size="sm" tone="bad" tip={tr('Runs in a row that ended with Failed:; at 3 the schedule pauses')}>{tr('{n} failed', { n: j.failures })}</Badge> : null}
        </Button>
        <span className="work-ricons">
          <IconButton size="sm" label={tr('Run now')} disabled={!mine || !!task.busy} tip={task.busy ? tr('The agent is working') : tr('Run now: a run at once, without the gate; the schedule stays · ⇧F')} onClick={() => runJobNow(task, j)}>
            <I.play />
          </IconButton>
          <IconButton size="sm" on={!!j.paused} label={j.paused ? tr('Resume') : tr('Pause')} disabled={!mine} tip={j.paused ? tr('Resume: it runs on its schedule again · ⇧Z') : tr('Pause: no runs until you resume it · ⇧Z')} onClick={() => toggleJob(task, j)}>
            <I.pause />
          </IconButton>
        </span>
      </div>
      {open && (
        <div className="work-rdetails">
          {j.about && <div className="work-note">{j.about}</div>}
          <div className="work-facts">
            <span data-tip={tr('Cron: {cron}', { cron: j.cron })}>{cronText(j.cron)}</span> · <span data-tip={j.paused ? pausedTip(j) : tr('Next run')}>{j.paused ? tr('paused') : tr('next {when}', { when: nextRunText(j.nextRunAt) })}</span>
          </div>
          <div className={`work-last ${j.last?.end ?? 'none'}`} data-tip={tr('How the last run ended')}>
            <Dot tone={endTone(j.last?.end)} size="sm" className="work-last-dot" />
            {lastText(j)}
          </div>
          <div className="work-rmore" title={[j.prompt, j.gate ? tr('Gate: {gate}', { gate: j.gate }) + (j.skips ? tr(' ({n} skipped)', { n: j.skips }) : '') : '', j.tally ? tr('Since {date}: {checks} checks, {runs} runs, {quiet} quiet', { date: new Date(j.tally.since).toLocaleDateString(loc()), checks: j.tally.checks, runs: j.tally.runs, quiet: j.tally.quiet }) : ''].filter(Boolean).join('\n')}>
            {j.tally ? tr('{runs} runs, {quiet} quiet since {date}', { runs: j.tally.runs, quiet: j.tally.quiet, date: new Date(j.tally.since).toLocaleDateString(loc()) }) : tr('Double-click the title to rename')}
            <Button
              variant="danger"
              size="sm"
              disabled={!mine}
              onClick={() => {
                setGone(true);
                api.unscheduleJob(task.id, j.id).catch((e: Error) => {
                  setGone(false);
                  flash(e.message);
                });
              }}
            >
              {tr('Delete')}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function AddItem({ task, status, focus }: { task: Task; status: WorkStatus; focus: number }) {
  const tr = useT();
  const [text, setText] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus) ref.current?.focus();
  }, [focus]);
  return (
    <form
      className="work-add"
      onSubmit={(e) => {
        e.preventDefault();
        const title = text.trim();
        if (!title) return;
        setText('');
        void undoable(tr('Added “{title}” to the work list', { title: title.slice(0, 40) }), () => api.setWork(task.id, { title, status }), (r) => r.item && api.setWork(task.id, { id: r.item.id, remove: true })).catch((e: Error) => flash(e.message));
      }}
    >
      <I.plus />
      <Input
        bare
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            ref.current?.blur();
          }
        }}
        placeholder={status === 'doing' ? tr('Add work it does now…') : tr('Add work for the Bot…')}
        aria-label={tr('Add work')}
        data-tip={tr('Add work · ⇧E')}
      />
    </form>
  );
}

// English keys, translated where shown.
const EMPTY: Record<WorkTab, string> = {
  doing: 'Nothing in progress.',
  backlog: 'Nothing waits.',
  jobs: 'No routines on a schedule.',
  done: 'Nothing done yet.',
};

/** Show current work and the next routine before opening a specific list. */
export function WorkPanel({ task }: { task: Task }) {
  const tr = useT();
  const all = sortWork(task.work ?? []);
  const lists: Record<Exclude<WorkTab, 'jobs'>, WorkItem[]> = { doing: all.filter((w) => w.status === 'doing'), backlog: all.filter((w) => w.status === 'backlog'), done: all.filter((w) => w.status === 'done') };
  const jobs = [...(task.workflow?.jobs ?? [])].sort((a, b) => Number(!!a.paused) - Number(!!b.paused) || a.nextRunAt - b.nextRunAt);
  const [tab, setTab] = useState<WorkTab>(() => firstTab(task));
  const [expanded, setExpanded] = useState(false);
  const [focus, setFocus] = useState(0);
  const [removed, setRemoved] = useState<WorkItem | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<WorkEvent>).detail;
      setExpanded(true);
      setTab(d.tab);
      if (d.add) setFocus((n) => n + 1);
    };
    window.addEventListener(WORK_EVENT, on);
    return () => window.removeEventListener(WORK_EVENT, on);
  }, []);
  useEffect(() => {
    if (!removed) return;
    const timer = setTimeout(() => setRemoved(null), 6000);
    return () => clearTimeout(timer);
  }, [removed]);
  const removedStep = useRef<UndoStep | null>(null);
  const remove = (w: WorkItem) => {
    setRemoved(w);
    removedStep.current = record(tr('Removed “{title}” from the work list', { title: w.title.slice(0, 40) }), () => readd(w));
    void quiet(() => set(task, { id: w.id, remove: true }));
  };
  const undo = (w: WorkItem) => {
    setRemoved(null);
    if (removedStep.current) history.drop(removedStep.current);
    void readd(w);
  };
  const readd = (w: WorkItem) => set(task, { title: w.title, status: w.status, ...(w.note ? { note: w.note } : {}), ...(w.from ? { from: w.from } : {}), ...(w.url ? { url: w.url } : {}) });
  const tabs = [
    ['doing', tr('Now'), lists.doing.length],
    ['backlog', tr('Backlog'), lists.backlog.length],
    ['jobs', tr('Schedule'), jobs.length],
    ['done', tr('Done'), lists.done.length],
  ] as const;
  const shown = tab === 'jobs' ? null : lists[tab];
  const next = jobs.find((job) => !job.paused);
  const hasWork = all.length > 0 || jobs.length > 0;
  const add = () => {
    setExpanded(true);
    setTab('backlog');
    setFocus((n) => n + 1);
  };
  const openList = () => {
    setTab(firstTab(task));
    setExpanded(true);
  };
  const paused = !next && jobs.length > 0;
  const current = lists.doing[0];
  if (!hasWork && !expanded) {
    return (
      <Card className="bot-detail-card work" data-testid="work-list">
        <Button size="sm" variant="ghost" icon={<I.plus />} onClick={add} tip={tr('Add work · ⇧E')}>{tr('Add work')}</Button>
      </Card>
    );
  }
  return (
    <Card className="bot-detail-card work" data-testid="work-list">
      <CardHeader className="bot-detail-heading">
        <CardTitle>{tr('Work')}</CardTitle>
        {paused && !expanded && (
          <Button size="sm" variant="ghost" className="bot-paused" onClick={() => {
            setTab('jobs');
            setExpanded(true);
          }}>
            <Badge size="sm"><I.pause />{tr('{n} paused', { n: jobs.length })}</Badge>
          </Button>
        )}
        <span className="bot-detail-actions">
          <IconButton size="sm" label={tr('Add work')} tip={tr('Add work · ⇧E')} onClick={add}><I.plus /></IconButton>
          <IconButton size="sm" label={expanded ? tr('Show summary') : tr('View all work')} onClick={expanded ? () => setExpanded(false) : openList}>
            {expanded ? <I.back /> : <I.chevron />}
          </IconButton>
        </span>
      </CardHeader>
      {!expanded ? (
        <>
          {current && <Button className="bot-work-summary" variant="ghost" onClick={openList}><I.play />{current.title}</Button>}
          {next && (
            <Button className="bot-work-summary" variant="ghost" onClick={() => {
              setTab('jobs');
              setExpanded(true);
            }}>
              <I.clock />
              <span className="bot-work-title">{next.title || schedTitle(next.prompt)}</span>
              <span>{nextRunText(next.nextRunAt)}</span>
            </Button>
          )}
          {!current && !next && !paused && all.length > 0 && (
            <Button className="bot-work-summary" variant="ghost" onClick={openList}>
              {lists.backlog.length ? tr('Backlog') : tr('Done')}
              <Badge size="sm">{lists.backlog.length || lists.done.length}</Badge>
            </Button>
          )}
        </>
      ) : (
        <>
          <Select ariaLabel={tr('Bot work')} value={tab} onChange={(v) => setTab(v as WorkTab)}
            options={tabs.map(([id, label, n]) => ({ value: id, label: `${label} · ${n}` }))} />
          {removed && (
            <div className="work-undo">
              {tr('Removed “{title}”', { title: removed.title })}
              <Button variant="ghost" size="sm" className="link-btn" onClick={() => undo(removed)}>
                {tr('Undo')}
              </Button>
            </div>
          )}
          {shown ? shown.map((w) => <ItemRow key={w.id} task={task} w={w} onRemove={remove} />) : jobs.map((j) => <RoutineRow key={j.id} task={task} j={j} />)}
          {(shown ? !shown.length : !jobs.length) && <Empty size="sm" className="work-empty">{tr(EMPTY[tab])}</Empty>}
          {(tab === 'backlog' || tab === 'doing') && <AddItem task={task} status={tab} focus={focus} />}
        </>
      )}
    </Card>
  );
}
