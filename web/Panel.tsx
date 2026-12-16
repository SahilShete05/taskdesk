// Right-hand details panel: the task's summary (when it says more than the title), running subagents, everything the
// session made (artifacts, links, media, files), the context and the environment (place, folder, branch, model). The
// lower sections fold and move (panelorder.ts).
import { perEvent } from './evcache.ts';
import { keyText } from './keys.ts';
import { type ReactElement, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { record } from './undo.ts';
import { api, type ChatEvent, type GitInfo, type LinearIssue, type Link, type Subagent, type Task } from './api.ts';
import { I } from './icons.tsx';
import { ModelLabel } from './Models.tsx';
import { placeName, usePlaces } from './Places.tsx';
import { isArtifact, viewArtifact } from './Artifact.tsx';
import { safeHref } from './links.ts';
import { duration, kTok, tildify } from './md.tsx';
import { isServerMode } from './mode.ts';
import { isMine } from './team.ts';
import { JobButtons, pausedTip } from './jobs.tsx';
import { ArtifactsPanel } from './Artifacts.tsx';
import { showPlan } from './plan.ts';
import { StepsPanel } from './Steps.tsx';
import { t, uiLocale, useT } from './i18n.ts';
import { cronText } from './cron.ts';
export { cronText };
import { contextPct, loadFolded, loadOrder, moveBy, moveTo, saveFolded, saveOrder, type SectionId, toggleFold } from './panelorder.ts';
import { Count, Dot, Empty, Progress, Segmented, Badge, Button, IconButton, Skeleton } from "./ui.tsx";

const URL_RE = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s)<>"'`\]]+)/g;
const MEDIA_RE = /\.(mp4|webm|mov|png|jpe?g|gif|webp)$/i;
const PR_RE = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/;
const LOCAL_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/;

const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

function linkLabel(l: Link) {
  if (l.label) return l.label;
  const pr = l.url.match(PR_RE);
  if (pr) return `${pr[1].split('/')[1]} #${pr[2]}`;
  return l.url.replace(/^https?:\/\//, '').replace(/\/$/, '');
}

/** Ticks once a second while something runs, so elapsed times stay current. */
function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

function SubagentRow({ a, now }: { a: Subagent; now: number }) {
  const tr = useT();
  const running = a.status === 'running';
  const time = duration((a.endedAt ?? now) - a.startedAt);
  const facts = [a.type && a.type !== 'general-purpose' ? a.type : null, time, a.toolUses ? tr('{n} tools', { n: a.toolUses }) : null].filter(Boolean).join(' · ');
  const line = running ? a.summary || (a.lastTool ? tr('Using {tool}', { tool: a.lastTool }) : tr('Starting…')) : a.summary;
  return (
    <div className={`subagent ${a.status}`} title={a.summary ?? a.description}>
      <span className="subagent-mark">
        {running ? <Skeleton shape="circle" /> : a.status === 'completed' ? <I.check /> : <I.stop />}
      </span>
      <div className="subagent-body">
        <div className="subagent-title">{a.description}</div>
        <div className="subagent-facts">
          {facts}
          {a.status === 'failed' && <span className="del"> · {tr('failed')}</span>}
          {a.status === 'stopped' && <span> · {tr('stopped')}</span>}
        </div>
        {line && <div className="subagent-line">{line}</div>}
      </div>
    </div>
  );
}

const LIMIT = 5;

/** Shows the first `limit` items; a "Show N more" button opens the rest. */
function useMore<T>(items: T[], limit = LIMIT) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const shown = open ? items : items.slice(0, limit);
  const more =
    items.length > limit ? (
      <Button variant="ghost" size="sm" className="link-btn pmore" onClick={() => setOpen((v) => !v)}>
        {open ? tr('Show less') : tr('Show {n} more', { n: items.length - limit })}
      </Button>
    ) : null;
  return [shown, more] as const;
}

/** Linear issues the session names, with their live status. Reloads when the chat grows and once a minute. */
function useLinear(taskId: string, eventCount: number) {
  const [issues, setIssues] = useState<LinearIssue[]>([]);
  useEffect(() => setIssues([]), [taskId]);
  useEffect(() => {
    let live = true;
    const load = () =>
      api
        .linear(taskId)
        .then((r) => live && setIssues(r.issues))
        .catch(() => {});
    const t = setTimeout(load, 300);
    const id = setInterval(load, 60_000);
    return () => {
      live = false;
      clearTimeout(t);
      clearInterval(id);
    };
  }, [taskId, eventCount]);
  return issues;
}

function LinearRows({ issues }: { issues: LinearIssue[] }) {
  const [shown, more] = useMore(issues);
  if (!issues.length) return null;
  return (
    <section className="plinear">
      <h3>
        Linear <Count>{issues.length}</Count>
      </h3>
      {shown.map((i) => (
        <a key={i.identifier} className="lin-row" href={i.url} target="_blank" rel="noreferrer" title={`${i.identifier} ${i.title}${i.assignee ? ` · ${i.assignee}` : ''}`}>
          <Dot color={i.state.color} />
          <span className="lin-id">{i.identifier}</span>
          <span className="lin-title">{i.title}</span>
          <span className={`lin-state ${i.state.type}`} style={{ color: i.state.color, borderColor: i.state.color }}>
            {i.state.name}
          </span>
        </a>
      ))}
      {more}
    </section>
  );
}

/** The connectors (MCP servers) the session has: their count (a click opens ⇧M, the tip says which folder rule chose
 *  them) and, below, only the ones that failed. */
function Connectors({ task, onEdit }: { task: Task; onEdit: () => void }) {
  const tr = useT();
  const mcp = task.mcp;
  if (mcp === undefined) return null;
  const list = (mcp?.servers ?? []).filter((s) => s.name !== 'claude-in-chrome');
  const broken = list.filter((s) => s.status !== 'connected' && s.status !== 'pending');
  const why = !mcp
    ? tr('Codex: its own connector list')
    : mcp.rule
      ? tr('Rule: {folder}', { folder: tildify(mcp.rule) })
      : mcp.limited
        ? tr('Rule: every other folder')
        : tr('Rule: every other folder (all connectors)');
  if (!broken.length) return null;
  return (
    <>
      <dt>{tr('Connectors')}</dt>
      <dd>
        <Button variant="ghost" size="sm" className="link-btn model-btn warn-text" data-tip={`${broken.map((s) => `${s.name}: ${s.status}`).join(', ')} · ${why} · ⇧M`} onClick={onEdit}>
          <span className="model-text">{broken.length === 1 ? tr('{n} needs attention', { n: 1 }) : tr('{n} need attention', { n: broken.length })}</span>
        </Button>
      </dd>
    </>
  );
}

/** Until the one-sentence summary exists: the first sentence of the task text, cut short. */
function firstSentence(text: string) {
  const s = text.trim().split(/(?<=[.!?])\s/)[0] ?? '';
  return s.length > 160 ? `${s.slice(0, 157)}…` : s;
}

type PanelProps = { task: Task; events: ChatEvent[] | undefined; info: GitInfo | null; onConnectors: () => void; onPreview?: (l: Link) => void;
  /** The person's own default (Settings › AI providers › Compact long chats at): 1M instead of 400k. */
  fullContext?: boolean };

type OutKind = 'artifact' | 'pr' | 'local' | 'link' | 'media' | 'doc' | 'file';
/** One thing the session made or showed, at the time it first came up. */
type Output = { key: string; kind: OutKind; label: string; url?: string; path?: string; at: number; added?: number; removed?: number };

const EDIT_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];

/** What one event adds to the outputs (`label`: a label for an output that came up without one). Cached per event: the
 *  URL scan of every message is the costly part, and a long chat has thousands. */
type Found = { o: Output; label?: string } | { edit: string; at: number; added: number; removed: number };
const foundIn = perEvent((ev: ChatEvent): Found[] => {
  const found: Found[] = [];
  const addUrl = (url: string, label: string, at: number) => {
    let clean = url.replace(/[.,;:]+$/, '');
    const pr = clean.match(PR_RE);
    if (pr) clean = pr[0];
    if (clean.startsWith('file://')) {
      const path = safeDecode(clean.slice(7));
      const name = path.split('/').pop() ?? path;
      found.push({ o: { key: `f:${path}`, kind: MEDIA_RE.test(path) ? 'media' : 'doc', label: label || name, path, at }, label });
      return;
    }
    if (LOCAL_RE.test(clean) && clean.includes('/media?path=')) return;
    const kind: OutKind = isArtifact(clean) ? 'artifact' : PR_RE.test(clean) ? 'pr' : LOCAL_RE.test(clean) ? 'local' : 'link';
    found.push({ o: { key: clean, kind, label, url: clean, at }, label });
  };
  const scan = (text: string | undefined, at: number) => {
    for (const m of (text ?? '').matchAll(URL_RE)) addUrl(m[2] ?? m[3], m[1] ?? '', at);
  };
  if (ev.kind === 'ask' || ev.kind === 'done') {
    for (const l of ev.links) addUrl(l.url, l.label, ev.at);
    for (const path of ev.media ?? []) found.push({ o: { key: `f:${path}`, kind: 'media', label: path.split('/').pop() ?? path, path, at: ev.at } });
    scan(ev.kind === 'ask' ? `${ev.question}\n${ev.context ?? ''}` : ev.summary, ev.at);
  } else if (ev.kind === 'assistant' || ev.kind === 'user') scan(ev.text, ev.at);
  else if (ev.kind === 'tool' && ev.file && EDIT_TOOLS.includes(ev.name)) found.push({ edit: ev.file, at: ev.at, added: ev.added ?? 0, removed: ev.removed ?? 0 });
  return found;
});

/** Every artifact, link, media file and changed file of the session, in the order they first came up. */
function collectOutputs(events: ChatEvent[]): Output[] {
  const out = new Map<string, Output>();
  for (const ev of events) {
    for (const f of foundIn(ev)) {
      if ('edit' in f) {
        const key = `e:${f.edit}`;
        const old = out.get(key);
        out.set(key, { key, kind: 'file', label: old?.label ?? f.edit.split('/').pop() ?? f.edit, path: f.edit, at: old?.at ?? f.at, added: (old?.added ?? 0) + f.added, removed: (old?.removed ?? 0) + f.removed });
        continue;
      }
      const old = out.get(f.o.key);
      if (!old) out.set(f.o.key, { ...f.o });
      else if (f.label && !old.label) old.label = f.label;
    }
  }
  return [...out.values()].sort((a, b) => a.at - b.at);
}

const KIND_ICON: Record<OutKind, () => ReactElement> = {
  artifact: I.artifact,
  pr: I.branch,
  local: I.globe,
  link: I.external,
  media: I.play,
  doc: I.copy,
  file: I.code,
};
const KIND_NAME: Record<OutKind, string> = { artifact: 'Artifact', pr: 'Pull request', local: 'Local page', link: 'Link', media: 'Media', doc: 'File', file: 'Changed file' }; // i18n-ignore: translated where shown

const clock = (ts: number) => new Date(ts).toLocaleTimeString(uiLocale() ?? [], { hour: '2-digit', minute: '2-digit', hour12: false });

function OutputRow({ o }: { o: Output }) {
  const tr = useT();
  const Icon = KIND_ICON[o.kind];
  const label = o.url ? linkLabel({ label: o.label, url: o.url }) : o.label;
  const meta =
    o.kind === 'file' ? (
      <span className="diffstat">
        {(o.added ?? 0) > 0 && <span className="add">+{o.added}</span>}
        {(o.removed ?? 0) > 0 && <span className="del">−{o.removed}</span>}
      </span>
    ) : (
      <span className="out-time">{clock(o.at)}</span>
    );
  const body = (
    <>
      <span className={`out-icon k-${o.kind}`}>
        <Icon />
      </span>
      <span className={`out-label ${o.kind === 'file' ? 'mono' : ''}`}>{label}</span>
      {meta}
    </>
  );
  const media = o.kind === 'media' && o.path ? `/media?path=${encodeURIComponent(o.path)}` : null;
  if (o.kind === 'artifact' && o.url)
    return (
      <button type="button" className="out-row" onClick={() => viewArtifact({ label: o.label, url: o.url ?? '' })} title={`${tr(KIND_NAME[o.kind])} · ${o.url}`}>
        {body}
      </button>
    );
  const href = safeHref(o.url) ?? (media ? `${location.origin}${media}` : null);
  if (href)
    return (
      <a className="out-row" href={href} target="_blank" rel="noreferrer" title={`${tr(KIND_NAME[o.kind])} · ${o.url ?? o.path}`}>
        {body}
      </a>
    );
  return (
    <div className="out-row" title={`${tr(KIND_NAME[o.kind])} · ${o.path}`}>
      {body}
    </div>
  );
}

const Fact = ({ icon: Icon, label }: { icon: () => ReactElement; label: string }) => (
  <dt>
    <span className="fact-ic">
      <Icon />
    </span>
    {label}
  </dt>
);

/** Where the agent works: place, folder, branch, model and broken connectors, one list of facts. */
function Env({ task, info, onConnectors }: Omit<PanelProps, 'events'>) {
  const tr = useT();
  const branch = !task.incognito && info?.branch;
  return (
    <section className="dev-only">
      <h3>{tr('Environment')}</h3>
      <dl className="facts">
        <Fact icon={I.server} label={tr('Runs on')} />
        <dd>{task.incognito ? tr('Its own box on this server') : <PlaceLabel task={task} />}</dd>
        <Fact icon={I.folder} label={tr('Folder')} />
        <dd>
          {task.incognito ? (
            <span title={tr('The agent runs in an empty box: none of your files, memory, connectors or settings, and no Taskdesk tools.')}>{tr('Incognito box')}</span>
          ) : (
            <span className="pval" title={task.cwd}>
              {tildify(task.cwd)}
            </span>
          )}
        </dd>
        {branch && (
          <>
            <Fact icon={I.branch} label={tr('Branch')} />
            <dd>
              <span className="pval" title={info.branch ?? ''}>
                {branch}
              </span>
              {(info.changed > 0 || info.ahead > 0) && (
                <span className="env-git">{[info.changed > 0 && tr('{n} changed', { n: info.changed }), info.ahead > 0 && tr('{n} ahead', { n: info.ahead })].filter(Boolean).join(' · ')}</span>
              )}
            </dd>
          </>
        )}
        <Fact icon={I.cpu} label={tr('Model')} />
        <dd>
          <ModelLabel task={task} button />
        </dd>
        {!task.incognito && <Connectors task={task} onEdit={onConnectors} />}
      </dl>
    </section>
  );
}

/** How full the session's context is. Where it compacts is a setting (Settings › AI providers › Compact long chats at; ⇧K for one
 *  task), not a control here. Other engines can report their own capacity. */
function ContextSection({ task, fullContext }: { task: Task; fullContext: boolean }) {
  const tr = useT();
  const provider = task.provider ?? 'claude';
  const reported = task.reportedContext?.provider === provider ? task.reportedContext : undefined;
  if (task.incognito || (provider !== 'claude' && !reported)) return null;
  const win = reported?.capacity ?? task.contextWindow ?? (fullContext ? 1_000_000 : 400_000);
  const used = reported?.used ?? task.contextUsed;
  const pct = contextPct(used, win);
  return (
    <section className="ctx dev-only">
      <h3>
        {tr('Context')} {pct !== null && <Badge size="sm">{pct}%</Badge>}
      </h3>
      <Progress meter label={tr('Context used')} value={pct ?? 0} tone={pct !== null && pct >= 80 ? 'warn' : 'muted'} />
      <div className="ctx-line">{used !== undefined ? tr('{used} of {total} used', { used: kTok(used), total: reported ? kTok(win) : win >= 1_000_000 ? '1M' : `${Math.round(win / 1000)}k` }) : tr('Nothing used yet')}</div>
    </section>
  );
}

function TaskBrief({ task }: { task: Task }) {
  useEffect(() => {
    if (!task.brief && task.prompt) api.brief(task.id).catch(() => {});
  }, [task.id, task.brief, task.prompt]);
  // A task can come without its prompt (an older or imported one): no brief then, never a crash.
  const text = task.brief ?? (task.prompt ? firstSentence(task.prompt) : '');
  // The header shows the title already: no second copy of it.
  if (!text || text.trim().replace(/[.!?]$/, '') === task.title.trim()) return null;
  return (
    <section>
      <div className="ptask">{text}</div>
    </section>
  );
}

/** The running subagents as a raised card; finished ones behind a toggle. */
function RunningCard({ list }: { list: Subagent[] }) {
  const tr = useT();
  const [showDone, setShowDone] = useState(false);
  const live = list.filter((a) => a.status === 'running');
  const done = list.filter((a) => a.status !== 'running').reverse();
  const now = useNow(live.length > 0);
  if (!list.length) return null;
  return (
    <section className={`run-card ${live.length ? 'live' : ''}`}>
      <h3>
        {live.length ? (
          <>
            <Dot tone="ok" pulse /> {live.length === 1 ? tr('{n} subagent running', { n: 1 }) : tr('{n} subagents running', { n: live.length })}
          </>
        ) : (
          tr('No subagent running')
        )}
      </h3>
      {live.map((a) => (
        <SubagentRow key={a.id} a={a} now={now} />
      ))}
      {done.length > 0 && (
        <Button variant="ghost" size="sm" className="link-btn psub-toggle" onClick={() => setShowDone((v) => !v)}>
          {showDone ? tr('Hide {n} finished', { n: done.length }) : tr('Show {n} finished', { n: done.length })}
        </Button>
      )}
      {showDone && done.map((a) => <SubagentRow key={a.id} a={a} now={now} />)}
    </section>
  );
}

const FILTERS: { id: string; label: string; kinds: OutKind[] }[] = [
  { id: 'all', label: 'All', kinds: ['artifact', 'pr', 'local', 'link', 'media', 'doc', 'file'] },
  { id: 'links', label: 'Links', kinds: ['artifact', 'pr', 'local', 'link'] }, // i18n-ignore: translated where shown
  { id: 'media', label: 'Media', kinds: ['media'] }, // i18n-ignore: translated where shown
  { id: 'files', label: 'Files', kinds: ['doc', 'file'] }, // i18n-ignore: translated where shown
];

/**
 * The sections below the fixed top (previews, brief, subagents, steps): each folds with a click on its heading
 * (or Enter), moves by dragging its heading or with ⌥↑ ⌥↓, and the order and folds stay on this device.
 */
function Movable({ sections }: { sections: Record<SectionId, ReactNode> }) {
  const tr = useT();
  const [order, setOrder] = useState(loadOrder);
  const [folded, setFolded] = useState(loadFolded);
  const [dragging, setDragging] = useState<SectionId | null>(null);
  const [over, setOver] = useState<SectionId | null>(null);
  const refs = useRef<Partial<Record<SectionId, HTMLDivElement | null>>>({});
  const shown = () => order.filter((id) => (refs.current[id]?.childElementCount ?? 0) > 0);
  const reorder = (next: SectionId[]) => {
    setOrder(next);
    saveOrder(next);
  };
  const fold = (id: SectionId) => {
    const next = toggleFold(folded, id);
    setFolded(next);
    saveFolded(next);
  };
  // The heading is the handle: focusable, says what it does, and tells screen readers whether it is open.
  useLayoutEffect(() => {
    for (const id of order) {
      const h = refs.current[id]?.querySelector<HTMLElement>(':scope > section > h3');
      if (!h) continue;
      // Only what changed: this runs on every render (each live event), and every attribute written restyles the
      // heading's siblings; outside the Mac the key observer (keys.ts) wrote the title back as "Alt+↑" each time too.
      const set = (a: string, v: string) => {
        if (h.getAttribute(a) !== v) h.setAttribute(a, v);
      };
      set('tabindex', '0');
      set('role', 'button');
      set('aria-expanded', String(!folded.includes(id)));
      // A title, not data-tip: the tooltip would take the ::after the chevron uses.
      set('title', keyText(folded.includes(id) ? tr('Open (↵) · drag or ⌥↑ ⌥↓ to move') : tr('Fold (↵) · drag or ⌥↑ ⌥↓ to move')));
    }
  });
  // True when the event is on the section's own heading, not on a control inside it.
  const onHead = (e: { target: EventTarget; currentTarget: EventTarget }) => {
    const t = e.target as Element;
    const h = t.closest('h3');
    return !!h && h.parentElement?.parentElement === e.currentTarget && !t.closest('button, a, input, select, textarea, [role="tab"]');
  };
  return (
    <>
      {order.map((id) => (
        <div
          key={id}
          ref={(el) => {
            refs.current[id] = el;
          }}
          className={`psec${folded.includes(id) ? ' folded' : ''}${over === id && dragging !== id ? ' drop' : ''}${dragging === id ? ' dragging' : ''}`}
          data-sec={id}
          onMouseDown={(e) => {
            // Only the heading starts a drag, so text in the section stays selectable.
            e.currentTarget.draggable = onHead(e);
          }}
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', id);
            setDragging(id);
          }}
          onDragEnd={(e) => {
            e.currentTarget.draggable = false;
            setDragging(null);
            setOver(null);
          }}
          onDragOver={(e) => {
            if (!dragging || dragging === id) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (over !== id) setOver(id);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null) && over === id) setOver(null);
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (!dragging || dragging === id) return;
            // From above: land below the target; from below: land above it.
            const down = order.indexOf(dragging) < order.indexOf(id);
            reorder(moveTo(order, dragging, down ? (order[order.indexOf(id) + 1] ?? null) : id));
            setDragging(null);
            setOver(null);
          }}
          onClick={(e) => {
            if (onHead(e)) fold(id);
          }}
          onKeyDown={(e) => {
            if (!onHead(e)) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fold(id);
            } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
              e.preventDefault();
              reorder(moveBy(order, id, e.key === 'ArrowUp' ? -1 : 1, shown()));
              // Keep the focus on the heading that moved.
              requestAnimationFrame(() => refs.current[id]?.querySelector<HTMLElement>(':scope > section > h3')?.focus());
            }
          }}
        >
          {sections[id]}
        </div>
      ))}
    </>
  );
}

/** The right panel's Background jobs tab: the subagents this task runs (and the finished ones behind a toggle). The
 *  session's background shells are not in the task's data, so they are not listed here. */
export function JobsPanel({ task }: { task: Task }) {
  const tr = useT();
  const list = task.subagents ?? [];
  return (
    <div className="rp-jobs">
      {list.length ? <RunningCard key={`j${task.id}`} list={list} /> : <Empty size="sm" center icon={<I.orchestrator />} title={tr('No background jobs')}>{tr('Subagents the agent starts show here while they run.')}</Empty>}
    </div>
  );
}

/** Running subagents on top in a raised card, then one list of everything the session made, newest first, with filter chips. */
export function Panel({ task, events, info, onConnectors, onPreview, fullContext = false }: PanelProps) {
  const tr = useT();
  const outputs = useMemo(() => collectOutputs(events ?? []).reverse(), [events]);
  // The step list as the server keeps it (Task.plan, server/store.ts syncPlan).
  const steps = task.plan ?? null;
  const linear = useLinear(task.id, events?.length ?? 0);
  const [filter, setFilter] = useState('all');
  const kinds = FILTERS.find((f) => f.id === filter)?.kinds ?? [];
  const list = outputs.filter((o) => kinds.includes(o.kind));
  const [shown, more] = useMore(list, 12);
  return (
    <aside className="panel">
      <ArtifactsPanel task={task} events={events} onPreview={onPreview} />
      <TaskBrief task={task} />
      <RunningCard key={`r${task.id}`} list={task.subagents ?? []} />
      {showPlan(steps) && <StepsPanel plan={steps} live={!!task.busy} />}
      <Movable
        sections={{
          work: <Scheduled task={task} />,
          linear: <LinearRows key={`i${task.id}`} issues={linear} />,
          outputs: outputs.length > 0 && (
            <section>
              <h3>
                {tr('Outputs')} <Count>{outputs.length}</Count>
              </h3>
              {/* Filters only when they can split the list: two or more kinds have something. */}
              {FILTERS.slice(1).filter((f) => outputs.some((o) => f.kinds.includes(o.kind))).length > 1 && <Segmented tabs className="out-filters" label={tr("Filter")} value={filter} onChange={setFilter} options={FILTERS.map((f) => ({ value: f.id, label: tr(f.label), count: outputs.filter((o) => f.kinds.includes(o.kind)).length })).filter((o) => o.count)} />}
              {shown.length > 0 && (
                <div className="out-list">
                  {shown.map((o) => (
                    <OutputRow key={o.key} o={o} />
                  ))}
                </div>
              )}
              {more}
            </section>
          ),
          context: <ContextSection task={task} fullContext={fullContext} />,
          env: <Env task={task} info={info} onConnectors={onConnectors} />,
        }}
      />
    </aside>
  );
}

/** "in 5 min", "in 3h", "tomorrow 09:00": the next run of a scheduled job. */
export function nextRunText(at: number, now = Date.now()) {
  const left = at - now;
  if (left <= 60_000) return t('now');
  if (left < 3600_000) return t('in {n} min', { n: Math.round(left / 60_000) });
  const d = new Date(at);
  const time = d.toLocaleTimeString(uiLocale() ?? [], { hour: '2-digit', minute: '2-digit', hour12: false });
  if (left < 12 * 3600_000) return t('at {time}', { time });
  return `${d.toLocaleDateString(uiLocale() ?? [], { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
}

/** A short name for a job: its prompt up to the first "run." or sentence end. */
export function schedTitle(prompt: string) {
  const t = prompt.trim().split(/\s+run\b|(?<=[.!?])\s/)[0] ?? prompt;
  return t.length > 60 ? `${t.slice(0, 57)}…` : t;
}


/** The scheduled runs of this task's workflow, each with its own delete button (the whole workflow: ⌘K "End this schedule"). */
function Scheduled({ task }: { task: Task }) {
  const tr = useT();
  const jobs = task.workflow?.jobs ?? [];
  const [gone, setGone] = useState<string[]>([]);
  const shown = jobs.filter((j) => !gone.includes(j.id));
  if (!shown.length) return null;
  return (
    <section>
      <h3>
        {tr('Scheduled')} <Count>{shown.length}</Count>
      </h3>
      {shown.map((j) => (
        <div key={j.id} className="sched-row">
          <div className="sched-main">
            <div
              className="sched-prompt"
              onDoubleClick={() => {
                if (!isMine(task)) return;
                const t = window.prompt(tr('Name of this schedule'), j.title || schedTitle(j.prompt));
                if (t !== null) (record(tr('Renamed the schedule “{name}”', { name: j.title || schedTitle(j.prompt) }), () => api.nameJob(task.id, j.id, j.title ?? '')), void api.nameJob(task.id, j.id, t));
              }}
              title={[j.prompt, j.fresh ? tr('Each run is a short chat of its own') : '', j.model ? tr('Model: {model}', { model: j.model }) : '', j.gate ? (j.skips ? tr('Gate: {gate} ({n} skipped)', { gate: j.gate, n: j.skips }) : tr('Gate: {gate}', { gate: j.gate })) : '', j.connectors?.length ? tr('Connectors: {list}', { list: j.connectors.join(', ') }) : '', j.tally ? tr('Since {date}: {checks} checks, {runs} runs, {quiet} quiet', { date: new Date(j.tally.since).toLocaleDateString(uiLocale()), checks: j.tally.checks, runs: j.tally.runs, quiet: j.tally.quiet }) : '', tr('Double-click to rename')].filter(Boolean).join('\n')}
            >
              {j.title || schedTitle(j.prompt)}
            </div>
            <div className="sched-meta">
              <span className="sched-when" data-tip={tr('Cron: {cron}', { cron: j.cron })}>
                <I.repeat />
                {cronText(j.cron)}
              </span>
              <span className={`sched-next ${j.paused ? 'off' : ''}`} data-tip={j.paused ? pausedTip(j) : tr('Next run')}>
                {j.paused ? tr('Paused') : tr('Next {when}', { when: nextRunText(j.nextRunAt) })}
              </span>
              {!j.paused && j.failures ? (
                <Badge tone="warn" tip={tr('Runs in a row that ended with Failed:; at 3 the schedule pauses')}>{tr('{n} failed', { n: j.failures })}</Badge>
              ) : null}
            </div>
            <JobButtons task={task} job={j} />
          </div>
          <IconButton
            size="sm"
            label={tr('Delete this scheduled run')}
            disabled={!isMine(task)}
            onClick={() => {
              setGone((g) => [...g, j.id]);
              api.unscheduleJob(task.id, j.id).catch((e: Error) => {
                setGone((g) => g.filter((x) => x !== j.id));
                window.dispatchEvent(new CustomEvent('taskdesk:flash', { detail: e.message }));
              });
            }}
          >
            <I.close />
          </IconButton>
        </div>
      ))}
    </section>
  );
}

/** Where the task's agent runs; a click opens ⇧P. */
function PlaceLabel({ task }: { task: Task }) {
  const tr = useT();
  const { places } = usePlaces();
  const name = placeName(places, task.place);
  return (
    <Button variant="ghost" size="sm" className="link-btn model-btn" data-tip={`${name} · ${tr('Where the agent runs · ⇧P')}`} onClick={() => window.dispatchEvent(new CustomEvent('taskdesk:cmd', { detail: 'place' }))}>
      <span className="model-text">{name}</span>
    </Button>
  );
}
