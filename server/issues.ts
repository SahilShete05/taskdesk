import { applyDueFields } from './duefields.ts';
// Issues (docs/todos.md): the person's to-dos grown into an issue tracker like Linear, shared with the team.
// One file for the whole server, <data>/issues.json: every issue, the groups and the labels. Before it each person had
// their own to-do file (<data>/todos.json, <data>/people/<id>/todos.json); `migrate` moves them in once and keeps the old
// files. An issue has a status (backlog → done), a priority, labels, a due date with reminders (todos.ts sends them),
// a group and who does it: nobody yet, a person, or an agent (then `agentTask` is its Taskdesk task). Groups are the
// projects: one key each (TD, LIN), shared with everyone of the server or private to one person; a Bot's company is a
// group too (`ensureGroup`). A task a person starts gets its own issue, owned by its agent (`issueForTask`), and the
// issue follows its task: title, Done with report_done or Archive (`syncFromTask`). The old to-do calls (/api/todos,
// the phone apps) read and write the same issues: "my to-dos" are the issues a person does themselves.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DATA_DIR, broadcast, eventsLoaded, getEvents, getTask, listTasks, onChange, patchEvent, type ChatEvent, type Task } from './store.ts';
import { setAside } from './setaside.ts';
import { isMultiplayer, listPeople } from './people.ts';
import { dueZone, personZone } from './cronzone.ts';
import { cleanDue, cleanGroupName, nextColor, pastFires, type Zone } from '../web/todos.ts';
import { cleanLabel, groupKeyFor, ISSUE_STATUSES, type IssueStatus } from '../web/issues.ts';

export type { IssueStatus } from '../web/issues.ts';
/** Who does it: a person's id ('me' on a single-person install), 'agent', or nobody. */
export type Assignee = string | null;
export type Activity = { at: number; by: string; text: string };
export type Issue = {
  id: string;
  /** "TD-12": the group's key and a number; "I-3" without a group. Changes when the issue moves to another group. */
  key: string;
  /** Keys it had before (a move to another group): `find` still knows them. */
  aliases?: string[];
  text: string;
  notes?: string;
  status: IssueStatus;
  /** 0 none, 1 urgent, 2 high, 3 medium, 4 low (Linear's scale). */
  priority: number;
  labels: string[];
  group?: string | null;
  assignee: Assignee;
  /** Who made it (a person id, 'me' on a single-person install). */
  creator: string;
  due?: string | null;
  remind?: number[];
  /** Reminders already sent (or skipped), by `Fire.key` (todos.ts). */
  fired?: string[];
  /** Kept in step with status: done is status done (the to-do calls and the phones read it). */
  done?: boolean;
  doneAt?: number;
  /** The task it came from (the row opens it). */
  taskId?: string | null;
  /** The task an agent does it in. */
  agentTask?: string | null;
  /** Made for a task by Taskdesk: its title follows the task's until someone renames it. */
  auto?: boolean;
  /** Its place in a board column (smaller first); new ones go on top. */
  order: number;
  /** Where it came from outside Taskdesk (the imports, server/issueimport.ts): one id per source, its link, and the
   *  status it had there at the last import (`state`), so a run again follows only what changed there. */
  ext?: IssueExt;
  /** A to-do of a done card (report_done's `open_todos`): its task, the card (event id) and its place on it. Ticking
   *  either side ticks the other (`syncCardTodos`, `pushToCard`). */
  card?: { task: string; event: string; i: number };
  activity?: Activity[];
  at: number;
  updatedAt: number;
};
export type Group = { id: string; name: string; color: string; key: string; /** who made it; a private group only shows to them */ owner: string; shared: boolean };
export type Label = { name: string; color: string };
/** An imported issue's origin: Linear's issue id, GitHub's "owner/repo#12", or a CSV row's id. */
export type IssueExt = { linear?: string; github?: string; csv?: string; url?: string; state?: IssueStatus };
// A tag saved through Manage tags stays in that person's picker even before its first use.
type StoredLabel = Label & { savedFor?: string[] };
const publicLabel = ({ name, color }: StoredLabel): Label => ({ name, color });
type File = { version: 1; issues: Issue[]; groups: Group[]; labels: StoredLabel[]; seq: Record<string, number> };

const FILE = () => path.join(DATA_DIR, 'issues.json');
let cache: File | null = null;

/** A person's id in issues: their id, or 'me' on a single-person install. */
export const meOf = (person: string | null) => person ?? 'me';

/** Whom an issue reminds: the person who does it; one an agent does (or nobody yet) reminds the person who made it. */
export const remindsWhom = (i: Pick<Issue, 'assignee' | 'creator'>): string => (i.assignee && i.assignee !== 'agent' ? i.assignee : i.creator);
/** Its due date is that person's wall-clock time: their zone (Settings `timeZone`), else the server's. */
export const issueZone = (i: Pick<Issue, 'assignee' | 'creator'>): Zone | undefined => dueZone(personZone(remindsWhom(i)));

function load(): File {
  if (cache) return cache;
  let text: string | null = null;
  try {
    text = fs.readFileSync(FILE(), 'utf8');
  } catch (e) {
    // Only a missing file starts from the old to-dos; any other read error must not overwrite the issues: throw, the next call tries again.
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`The issues could not be read: ${(e as Error).message}`);
  }
  if (text === null) {
    cache = { version: 1, issues: [], groups: [], labels: [], seq: {} };
    migrate(cache);
    write(cache);
    return cache;
  }
  let raw: Partial<File>;
  try {
    raw = JSON.parse(text) as Partial<File>;
  } catch (e) {
    // Kept aside; the tracker starts again from the old to-dos.
    setAside(FILE(), e);
    return load();
  }
  cache = { version: 1, issues: Array.isArray(raw.issues) ? raw.issues : [], groups: Array.isArray(raw.groups) ? raw.groups : [], labels: Array.isArray(raw.labels) ? raw.labels : [], seq: raw.seq ?? {} };
  if (adoptSingle(cache)) write(cache);
  return cache;
}

/** A single-person install that became a shared server: its issues and groups ('me') go to the first admin. */
function adoptSingle(f: File): boolean {
  if (!isMultiplayer()) return false;
  const to = (listPeople().find((p) => p.admin) ?? listPeople()[0])?.id;
  if (!to) return false;
  let changed = false;
  for (const i of f.issues) {
    if (i.creator === 'me') (i.creator = to), (changed = true);
    if (i.assignee === 'me') (i.assignee = to), (changed = true);
  }
  for (const g of f.groups) if (g.owner === 'me') (g.owner = to), (changed = true);
  for (const l of f.labels) if (l.savedFor?.includes('me')) {
    l.savedFor = l.savedFor.map((id) => id === 'me' ? to : id);
    changed = true;
  }
  return changed;
}

function write(f: File) {
  const file = FILE();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(f, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function save(f: File) {
  write(f);
  // Every person's list may have changed (shared groups): the apps load theirs again.
  broadcast({ type: 'todos', person: null });
}

/** For tests: forget what was read. */
export function resetIssuesCache() {
  cache = null;
}

// ---------- the old to-do files, moved in once ----------

type OldTodo = { id: string; text: string; notes?: string; group?: string | null; due?: string | null; remind?: number[]; fired?: string[]; done?: boolean; doneAt?: number; taskId?: string | null; agentTask?: string | null; at: number; updatedAt: number };
type OldGroup = { id: string; name: string; color: string };

function migrate(f: File) {
  const files: [string | null, string][] = [[null, path.join(DATA_DIR, 'todos.json')]];
  const peopleDir = path.join(DATA_DIR, 'people');
  try {
    for (const p of fs.readdirSync(peopleDir)) files.push([p, path.join(peopleDir, p, 'todos.json')]);
  } catch {
    // no people
  }
  for (const [person, file] of files) {
    let raw: { todos?: OldTodo[]; groups?: OldGroup[] };
    try {
      raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    const me = meOf(person);
    const groupIds = new Map<string, string>();
    for (const g of raw.groups ?? []) {
      // Old groups were one person's own: they stay private to them (the person shares a group with one click).
      const same = f.groups.find((x) => x.owner === me && x.name.toLowerCase() === g.name.toLowerCase());
      const ng = same ?? addGroupTo(f, me, g.name, { color: g.color, shared: false, id: f.groups.some((x) => x.id === g.id) ? undefined : g.id });
      groupIds.set(g.id, ng.id);
    }
    for (const t of raw.todos ?? []) {
      if (f.issues.some((x) => x.id === t.id)) continue;
      const group = t.group ? (groupIds.get(t.group) ?? null) : null;
      const issue: Issue = {
        id: t.id,
        key: nextKey(f, group),
        text: t.text,
        status: t.done ? 'done' : t.agentTask ? 'progress' : 'todo',
        priority: 0,
        labels: [],
        // An old to-do handed to an agent stays the person's (their list, the phone apps); `agentTask` links its task.
        assignee: me,
        creator: me,
        order: -t.at,
        at: t.at,
        updatedAt: t.updatedAt ?? t.at,
      };
      for (const k of ['notes', 'due', 'remind', 'fired', 'doneAt', 'taskId', 'agentTask'] as const) if (t[k] != null) (issue as Record<string, unknown>)[k] = t[k];
      if (group) issue.group = group;
      if (t.done) issue.done = true;
      f.issues.push(issue);
    }
  }
}

// ---------- keys, groups, labels ----------

function nextKey(f: File, groupId: string | null | undefined): string {
  const g = groupId ? f.groups.find((x) => x.id === groupId) : undefined;
  const k = g?.key ?? 'I';
  f.seq[k] = (f.seq[k] ?? 0) + 1;
  return `${k}-${f.seq[k]}`;
}

function addGroupTo(f: File, owner: string, name: string, o: { color?: string; shared?: boolean; key?: string; id?: string } = {}): Group {
  const taken = f.groups.map((g) => g.key);
  const key = o.key && /^[A-Z][A-Z0-9]{0,5}$/.test(o.key) && !taken.includes(o.key) ? o.key : groupKeyFor(name, taken);
  const g: Group = { id: o.id ?? randomUUID().slice(0, 8), name, color: o.color && /^#[0-9a-f]{6}$/i.test(o.color) ? o.color.toLowerCase() : nextColor(f.groups.map((x) => x.color)), key, owner, shared: o.shared ?? true };
  f.groups.push(g);
  return g;
}

/** Who sees a group: everyone when it is shared, else its owner. Single-person installs see all. */
const seesGroup = (me: string, g: Group) => !isMultiplayer() || g.shared || g.owner === me;

/** Who sees an issue: its group's people; without a group its creator and the person who does it. */
function sees(f: File, me: string, i: Issue): boolean {
  if (!isMultiplayer()) return true;
  const g = i.group ? f.groups.find((x) => x.id === i.group) : undefined;
  if (g) return seesGroup(me, g);
  return i.creator === me || i.assignee === me;
}

function groupOf(f: File, me: string, v: unknown): { id: string | null } | { error: string } {
  if (v === null || v === '') return { id: null };
  const s = String(v).trim().toLowerCase();
  const mine = f.groups.filter((g) => seesGroup(me, g));
  const g = mine.find((x) => x.id === v) ?? mine.find((x) => x.name.toLowerCase() === s) ?? mine.find((x) => x.key.toLowerCase() === s);
  if (!g) return { error: `No group "${String(v)}". Groups: ${mine.map((x) => x.name).join(', ') || 'none yet'}.` };
  return { id: g.id };
}

/** Adds the labels not known yet; `colors` (by name, "#rrggbb") gives a new label the color it had where it came from. */
function ensureLabels(f: File, names: string[], colors: Record<string, string> = {}) {
  for (const n of names) {
    if (f.labels.some((l) => l.name.toLowerCase() === n.toLowerCase())) continue;
    const c = cleanColor(colors[n]);
    f.labels.push({ name: n, color: c ?? nextColor(f.labels.map((l) => l.color)) });
  }
}

/** "#d73a4a" or "d73a4a" (GitHub) as "#d73a4a"; anything else null. */
export const cleanColor = (c: unknown): string | null => {
  const m = typeof c === 'string' ? /^#?([0-9a-f]{6})$/i.exec(c.trim()) : null;
  return m ? `#${m[1].toLowerCase()}` : null;
};

// ---------- reading ----------

export type IssueList = { issues: Issue[]; groups: Group[]; labels: Label[]; people: { id: string; name: string }[]; me: string };

export function listIssues(person: string | null, opts: { task?: string; open?: 'mine' } = {}): IssueList {
  const f = load();
  const me = meOf(person);
  let issues = f.issues.filter((i) => sees(f, me, i));
  if (opts.task) issues = issues.filter((i) => i.agentTask === opts.task || i.taskId === opts.task);
  // `open=mine`: the person's own open to-dos (what an agent checks before it ticks one it finished).
  if (opts.open === 'mine') issues = issues.filter((i) => i.assignee === me && !closed(i.status));
  const people = isMultiplayer() ? listPeople().map((p) => ({ id: p.id, name: p.name })) : [{ id: 'me', name: 'You' }];
  const used = new Set(issues.flatMap((i) => i.labels));
  const all = !opts.task && !opts.open;
  const labels = f.labels.filter((l) => used.has(l.name) || (all && l.savedFor?.includes(me))).map(publicLabel);
  return { issues, groups: f.groups.filter((g) => seesGroup(me, g)), labels, people, me };
}

/** An issue by id or key (also an old key), if the person sees it. */
export function findIssue(person: string | null, ref: string): Issue | undefined {
  const f = load();
  const me = meOf(person);
  const up = ref.toUpperCase();
  // `task:<id>`: the issue of that task (`/api/issues/self` from an agent, tools.ts): the one it does, else the one it came from.
  const task = /^task:(.+)$/.exec(ref)?.[1];
  if (task) {
    const i = f.issues.find((x) => x.agentTask === task) ?? f.issues.find((x) => x.taskId === task);
    return i && sees(f, me, i) ? i : undefined;
  }
  const i = f.issues.find((x) => x.id === ref) ?? f.issues.find((x) => x.key === up) ?? f.issues.find((x) => x.aliases?.includes(up));
  return i && sees(f, me, i) ? i : undefined;
}

/** The issues of a task (`agentTask` or `taskId`), any person's. */
export const issuesOfTask = (taskId: string) => load().issues.filter((i) => i.agentTask === taskId || i.taskId === taskId);

// ---------- writing ----------

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\r/g, '').trim().slice(0, max) : '');
const isTaskId = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{8}$/.test(v);

/** The fields an issue can get from a request; only the ones given. `title` is the same as `text`. */
function fieldsOf(f: File, me: string, body: Record<string, unknown>): { error?: string; set: Partial<Issue> } {
  const set: Partial<Issue> = {};
  if ('title' in body && !('text' in body)) body = { ...body, text: body.title };
  if ('text' in body) {
    const t = text(body.text, 500).replace(/\n+/g, ' ');
    if (!t) return { error: 'An issue needs a title.', set };
    set.text = t;
  }
  if ('notes' in body) set.notes = text(body.notes, 20_000) || undefined;
  if ('status' in body) {
    if (!ISSUE_STATUSES.includes(body.status as IssueStatus)) return { error: `status is one of ${ISSUE_STATUSES.join(', ')}.`, set };
    set.status = body.status as IssueStatus;
  }
  if ('priority' in body) {
    const p = Number(body.priority);
    if (!Number.isInteger(p) || p < 0 || p > 4) return { error: 'priority is 0 (none), 1 (urgent), 2 (high), 3 (medium) or 4 (low).', set };
    set.priority = p;
  }
  if ('labels' in body) {
    if (!Array.isArray(body.labels)) return { error: 'labels is a list of names.', set };
    set.labels = [...new Set(body.labels.map(cleanLabel).filter((x): x is string => !!x))].slice(0, 12);
  }
  if ('group' in body) {
    const g = groupOf(f, me, body.group);
    if ('error' in g) return { error: g.error, set };
    set.group = g.id;
  }
  if ('assignee' in body) {
    const a = body.assignee;
    if (a === null || a === '') set.assignee = null;
    else if (a === 'agent') set.assignee = 'agent';
    else if (a === 'me' || a === 'self') set.assignee = me;
    else {
      const people = isMultiplayer() ? listPeople() : [];
      const p = people.find((x) => x.id === a) ?? people.find((x) => x.name.toLowerCase() === String(a).trim().toLowerCase());
      if (!p) return { error: `No person "${String(a)}". Use "me", "agent", null${people.length ? ` or one of ${people.map((x) => x.id).join(', ')}` : ''}.`, set };
      set.assignee = p.id;
    }
  }
  const error = applyDueFields(body, set);
  if (error) return { error, set };
  if ('taskId' in body) set.taskId = isTaskId(body.taskId) ? (body.taskId as string) : null;
  if ('agentTask' in body) set.agentTask = isTaskId(body.agentTask) ? (body.agentTask as string) : null;
  if ('order' in body && Number.isFinite(Number(body.order))) set.order = Number(body.order);
  // The to-do calls: done true/false is status done, or back to what it was before.
  if ('done' in body && !('status' in body)) set.status = body.done === true ? 'done' : 'todo';
  return { set };
}

const STATUS_NAME: Record<IssueStatus, string> = { backlog: 'Backlog', todo: 'To do', progress: 'Doing', review: 'To check', done: 'Done', canceled: "Won't do" };

function log(i: Issue, by: string, t: string) {
  const a = [...(i.activity ?? []), { at: Date.now(), by, text: t }];
  i.activity = a.slice(-30);
}

/** Applies the fields; records what changed in the activity. */
function apply(f: File, i: Issue, set: Partial<Issue>, by: string) {
  const now = Date.now();
  // A person who changes a task's own issue makes it theirs: it no longer goes with its task (taskGone) nor takes its title.
  if (by !== 'taskdesk' && by !== 'agent' && Object.keys(set).length) delete i.auto;
  if ('group' in set && (set.group ?? null) !== (i.group ?? null)) {
    // A move to another group takes that group's key; the old one still finds it.
    i.aliases = [...new Set([...(i.aliases ?? []), i.key])].slice(-5);
    i.group = set.group ?? null;
    if (!i.group) delete i.group;
    i.key = nextKey(f, i.group);
    const g = f.groups.find((x) => x.id === i.group);
    log(i, by, g ? `moved it to ${g.name}` : 'took it out of its group');
  }
  if (set.text !== undefined && set.text !== i.text) {
    i.text = set.text;
    if (by !== 'taskdesk') delete i.auto;
  }
  if ('status' in set && set.status && set.status !== i.status) {
    log(i, by, `set the status to ${STATUS_NAME[set.status]}`);
    i.status = set.status;
    if (set.status === 'done') Object.assign(i, { done: true, doneAt: now });
    else delete i.done, delete i.doneAt;
  }
  const previousRecipient = remindsWhom(i);
  if ('assignee' in set && (set.assignee ?? null) !== i.assignee) {
    i.assignee = set.assignee ?? null;
    log(i, by, i.assignee === 'agent' ? 'gave it to an agent' : i.assignee ? `gave it to ${personName(i.assignee)}` : 'took it off everyone');
  }
  if (set.priority !== undefined && set.priority !== i.priority) {
    i.priority = set.priority;
    log(i, by, `set the priority to ${['None', 'Urgent', 'High', 'Medium', 'Low'][set.priority]}`);
  }
  if (set.labels) {
    ensureLabels(f, set.labels);
    if (set.labels.join('\n') !== i.labels.join('\n')) log(i, by, set.labels.length ? `tagged it ${set.labels.join(', ')}` : 'removed the tags');
    i.labels = set.labels;
  }
  const timing = ('due' in set && set.due !== i.due) || ('remind' in set && JSON.stringify(set.remind ?? []) !== JSON.stringify(i.remind ?? []));
  for (const k of ['notes', 'due', 'remind', 'taskId', 'agentTask', 'order'] as const) {
    if (!(k in set)) continue;
    const v = set[k];
    if (v == null || (Array.isArray(v) && !v.length)) delete (i as Record<string, unknown>)[k];
    else (i as Record<string, unknown>)[k] = v;
  }
  if (timing || previousRecipient !== remindsWhom(i)) i.fired = i.due ? pastFires(i.due, i.remind ?? [], now, issueZone(i)) : [];
  i.updatedAt = now;
}

function personName(id: string): string {
  if (id === 'me') return 'you';
  return listPeople().find((p) => p.id === id)?.name ?? id;
}

/** The person behind an issue's assignee: a person's id, 'me' (a single-person install), or null for 'agent' and nobody. */
export function todoOwnerOf(assignee: string | null | undefined, me: string): string | null {
  if (!assignee || assignee === 'agent') return null;
  return assignee === 'self' ? me : assignee;
}

/** Why an agent's write to the to-dos is refused (settings.ts `agentTodos` = off for the person whose to-do it is or would
 *  be), or null. `before`: the issue it changes or removes (none for a new one); `body`: the fields it sends. A new one
 *  without an assignee goes to the person (addIssue), so it counts as theirs. `offFor` reads a person's setting. */
export function agentTodoRefusal(me: string, before: Pick<Issue, 'assignee'> | undefined, body: Record<string, unknown> | undefined, offFor: (person: string) => boolean): string | null {
  const owners = new Set<string>();
  const was = before ? todoOwnerOf(before.assignee, me) : null;
  if (was) owners.add(was);
  const to = body && 'assignee' in body ? body.assignee : before ? undefined : me;
  if (typeof to === 'string') {
    const o = todoOwnerOf(to === 'me' ? me : to, me);
    if (o) owners.add(o);
  }
  for (const o of owners) if (offFor(o)) return 'This person turned off agent edits of their to-dos (Settings › To-dos › AI agents). Tell them in your message instead.';
  return null;
}

/** Who acts, for the activity: the person, or 'agent' when an agent's call. */
export type Actor = { person: string | null; agent?: boolean };
const byOf = (a: Actor) => (a.agent ? 'agent' : meOf(a.person));

export function addIssue(actor: Actor, body: Record<string, unknown>): Issue {
  const f = load();
  const me = meOf(actor.person);
  const { error, set } = fieldsOf(f, me, { ...body, text: body.text ?? body.title ?? '' });
  if (error) throw new Error(error);
  const now = Date.now();
  // Where a new one goes: a status if given; else to the person (a to-do), the backlog, or in progress for an agent.
  const assignee = 'assignee' in set ? (set.assignee ?? null) : 'assignee' in body ? null : me;
  const status: IssueStatus = set.status ?? (assignee === 'agent' && set.agentTask ? 'progress' : assignee === null ? 'backlog' : 'todo');
  const top = Math.min(0, ...f.issues.map((x) => x.order ?? 0));
  const i: Issue = { id: randomUUID().slice(0, 8), key: '', text: set.text!, status, priority: set.priority ?? 0, labels: [], assignee, creator: me, order: top - 1, at: now, updatedAt: now };
  i.key = nextKey(f, set.group);
  if (set.group) i.group = set.group;
  delete set.status, delete set.assignee, delete set.group, delete set.text;
  apply(f, i, set, byOf(actor));
  if (status === 'done') Object.assign(i, { done: true, doneAt: now });
  i.activity = [{ at: now, by: byOf(actor), text: 'made it' }, ...(i.activity ?? [])];
  f.issues.push(i);
  save(f);
  return i;
}

export function updateIssue(actor: Actor, ref: string, body: Record<string, unknown>): Issue {
  const f = load();
  const i = findIssue(actor.person, ref);
  if (!i) throw new Error('No such issue.');
  const { error, set } = fieldsOf(f, meOf(actor.person), body);
  if (error) throw new Error(error);
  apply(f, i, set, byOf(actor));
  save(f);
  pushToCard(i, actor.person);
  return i;
}

/** Removed issues, kept for Undo: only the server's own copy comes back, only for the person who removed it. */
const removed = new Map<string, { issue: Issue; by: string; at: number }>();
const UNDO_MS = 30 * 60_000;

export function removeIssue(person: string | null, ref: string) {
  const f = load();
  const i = findIssue(person, ref);
  if (!i) throw new Error('No such issue.');
  f.issues.splice(f.issues.indexOf(i), 1);
  const now = Date.now();
  for (const [id, r] of removed) if (now - r.at > UNDO_MS) removed.delete(id);
  removed.set(i.id, { issue: structuredClone(i), by: meOf(person), at: now });
  save(f);
  // A done card's to-do that is deleted is no longer open on its card either (else the card would bring it back).
  if (i.card) pushToCard({ ...i, status: 'canceled' }, person);
}

/** Puts a removed issue back (Undo): `ref` is its id (or the issue the client still has, by its id). */
export function restoreIssue(person: string | null, ref: string | { id?: unknown }): Issue {
  const f = load();
  const id = typeof ref === 'string' ? ref : String(ref?.id ?? '');
  const me = meOf(person);
  const kept = removed.get(id);
  if (!kept || kept.by !== me || Date.now() - kept.at > UNDO_MS) throw new Error('This issue can no longer be put back.');
  if (f.issues.some((x) => x.id === id)) throw new Error('This issue is there already.');
  removed.delete(id);
  const issue = kept.issue;
  const g = issue.group ? f.groups.find((x) => x.id === issue.group) : undefined;
  const back: Issue = { ...issue, group: g && seesGroup(me, g) ? g.id : null, updatedAt: Date.now() };
  if (!back.group) delete back.group;
  if (f.issues.some((x) => x.key === back.key)) back.key = nextKey(f, back.group);
  f.issues.push(back);
  save(f);
  pushToCard(back, person);
  return back;
}

// ---------- groups and labels ----------

export function addGroup(person: string | null, body: Record<string, unknown>): Group {
  const f = load();
  const me = meOf(person);
  const n = cleanGroupName(body.name);
  if (!n) throw new Error('A group needs a name.');
  const same = f.groups.find((g) => seesGroup(me, g) && g.name.toLowerCase() === n.toLowerCase());
  if (same) return same;
  if (f.groups.length >= 60) throw new Error('At most 60 groups.');
  const g = addGroupTo(f, me, n, { color: typeof body.color === 'string' ? body.color : undefined, shared: isMultiplayer() ? body.shared !== false : true, key: typeof body.key === 'string' ? body.key.toUpperCase() : undefined });
  save(f);
  return g;
}

/** A group of this name the person sees, made when there is none (a Bot's company, the Linear import). */
export function ensureGroup(person: string | null, name: string, o: { shared?: boolean; key?: string } = {}): Group | null {
  const n = cleanGroupName(name);
  if (!n) return null;
  const f = load();
  const me = meOf(person);
  const same = f.groups.find((g) => seesGroup(me, g) && g.name.toLowerCase() === n.toLowerCase());
  if (same) {
    if (o.shared && !same.shared && same.owner === me) {
      same.shared = true;
      save(f);
    }
    return same;
  }
  const g = addGroupTo(f, me, n, { shared: o.shared ?? true, key: o.key });
  save(f);
  return g;
}

export function updateGroup(person: string | null, id: string, body: Record<string, unknown>): Group {
  const f = load();
  const me = meOf(person);
  const g = f.groups.find((x) => x.id === id && seesGroup(me, x));
  if (!g) throw new Error('No such group.');
  if ('name' in body) {
    const n = cleanGroupName(body.name);
    if (!n) throw new Error('A group needs a name.');
    if (f.groups.some((x) => x.id !== id && seesGroup(me, x) && x.name.toLowerCase() === n.toLowerCase())) throw new Error(`There is a group "${n}" already.`);
    g.name = n;
  }
  if (typeof body.color === 'string' && /^#[0-9a-f]{6}$/i.test(body.color)) g.color = body.color.toLowerCase();
  if ('shared' in body) {
    if (g.owner !== me && body.shared === false) throw new Error('Only the person who made this group can make it private.');
    g.shared = body.shared !== false;
  }
  if (typeof body.key === 'string' && body.key.toUpperCase() !== g.key) {
    const k = body.key.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9]{0,5}$/.test(k)) throw new Error('A key is 1 to 6 capital letters or digits, starting with a letter (e.g. TD).');
    if (f.groups.some((x) => x.key === k) || f.issues.some((x) => x.key.startsWith(`${k}-`) || x.aliases?.some((a) => a.startsWith(`${k}-`)))) throw new Error(`The key ${k} is taken.`);
    // The group's issues get the new key; their old keys still find them.
    for (const i of f.issues.filter((x) => x.group === g.id)) {
      i.aliases = [...new Set([...(i.aliases ?? []), i.key])].slice(-5);
      i.key = `${k}-${i.key.split('-').pop()}`;
    }
    f.seq[k] = Math.max(f.seq[k] ?? 0, f.seq[g.key] ?? 0);
    g.key = k;
  }
  save(f);
  return g;
}

/** Removes a group; its issues stay, without a group (their keys stay as they are). */
export function removeGroup(person: string | null, id: string) {
  const f = load();
  const me = meOf(person);
  const g = f.groups.find((x) => x.id === id && seesGroup(me, x));
  if (!g) throw new Error('No such group.');
  if (isMultiplayer() && g.owner !== me && g.shared) {
    const others = f.issues.some((i) => i.group === id && i.creator !== me);
    if (others) throw new Error('Others have issues in this group: only the person who made it can remove it.');
  }
  f.groups.splice(f.groups.indexOf(g), 1);
  for (const i of f.issues) if (i.group === id) delete i.group;
  save(f);
}

/** Labels are one list for the whole server, but a person changes them only on the issues they see: a rename or a
 *  removal leaves the label on everyone else's issues, and a label someone else's issue still carries keeps its colour. */
const hiddenUse = (f: File, me: string, label: StoredLabel) =>
  label.savedFor?.some((id) => id !== me) || f.issues.some((i) => !sees(f, me, i) && i.labels.includes(label.name));

export function setLabel(person: string | null, body: Record<string, unknown>): Label {
  const f = load();
  const me = meOf(person);
  const n = cleanLabel(body.name);
  if (!n) throw new Error('A label needs a name.');
  const was = typeof body.was === 'string' ? f.labels.find((l) => l.name.toLowerCase() === String(body.was).toLowerCase()) : undefined;
  const color = typeof body.color === 'string' && /^#[0-9a-f]{6}$/i.test(body.color) ? body.color.toLowerCase() : undefined;
  // `was` itself becomes the label only when nobody else's issue keeps its old name (also a change of case only).
  const free = was && !hiddenUse(f, me, was);
  const same = f.labels.find((x) => x.name.toLowerCase() === n.toLowerCase());
  let l = same && (same !== was || free || was.name === n) ? same : free ? was : undefined;
  if (l && color && color !== l.color && hiddenUse(f, me, l)) {
    throw new Error(`"${l.name}" is also in use by someone else, so its colour stays.`);
  }
  if (was && was.name !== n) {
    was.savedFor = was.savedFor?.filter((id) => id !== me);
    for (const i of f.issues) if (sees(f, me, i)) i.labels = i.labels.map((x) => (x === was.name ? n : x));
    if (l === was) was.name = n;
    else if (!hiddenUse(f, me, was)) f.labels.splice(f.labels.indexOf(was), 1);
  }
  if (!l) {
    l = { name: n, color: was?.color ?? nextColor(f.labels.map((x) => x.color)) };
    f.labels.push(l);
  }
  if (color) l.color = color;
  if (!l.savedFor?.includes(me)) (l.savedFor ??= []).push(me);
  save(f);
  return publicLabel(l);
}

export function removeLabel(person: string | null, name: string) {
  const f = load();
  const me = meOf(person);
  const l = f.labels.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (!l) throw new Error('No such label.');
  l.savedFor = l.savedFor?.filter((id) => id !== me);
  for (const i of f.issues) if (sees(f, me, i)) i.labels = i.labels.filter((x) => x !== l.name);
  if (!hiddenUse(f, me, l)) f.labels.splice(f.labels.indexOf(l), 1);
  save(f);
}

// ---------- issues and tasks ----------

/** Tasks that get no issue of their own: the WhatsApp chat, incognito, Bots, workflows and system tasks. */
const issueless = (t: Task) => !!(t.channel || t.incognito || t.bot || t.systemFix || t.workflow?.jobs?.length);

/** The group a task's folder names (~/Source/taskdesk → "Taskdesk"), if the person has one. */
function groupForFolder(f: File, me: string, cwd: string): string | undefined {
  const parts = cwd.toLowerCase().split(/[/\\]/).filter(Boolean).reverse();
  for (const p of parts.slice(0, 3)) {
    const g = f.groups.find((x) => seesGroup(me, x) && (x.name.toLowerCase() === p || x.name.toLowerCase().replace(/\s+/g, '-') === p || p.startsWith(`${x.name.toLowerCase()}-`)));
    if (g) return g.id;
  }
  return undefined;
}

/** A new task a person started gets its issue: its agent does it, in progress. */
export function issueForTask(person: string | null, task: Task): Issue | null {
  if (issueless(task) || issuesOfTask(task.id).length) return null;
  const f = load();
  const me = meOf(person);
  const now = Date.now();
  const title = (task.title || task.prompt).replace(/\s+/g, ' ').trim().slice(0, 120) || 'New chat';
  const i: Issue = { id: randomUUID().slice(0, 8), key: '', text: title, status: 'progress', priority: 0, labels: [], assignee: 'agent', creator: me, agentTask: task.id, auto: true, order: Math.min(0, ...f.issues.map((x) => x.order ?? 0)) - 1, at: now, updatedAt: now };
  const g = groupForFolder(f, me, task.cwd);
  if (g) i.group = g;
  i.key = nextKey(f, i.group);
  i.activity = [{ at: now, by: 'taskdesk', text: 'made it for a new chat' }];
  f.issues.push(i);
  save(f);
  return i;
}

/** An agent takes an issue (Start with an agent): its task, in progress. */
export function startedByAgent(person: string | null, ref: string, taskId: string) {
  const f = load();
  const i = findIssue(person, ref);
  if (!i) return;
  // The to-do stays the person's (on their list, with the agent's state): the agent does it and ticks it.
  apply(f, i, { agentTask: taskId, assignee: i.assignee && i.assignee !== 'agent' ? i.assignee : meOf(person), status: 'progress' }, meOf(person));
  save(f);
  pushToCard(i);
}

const closed = (s: IssueStatus) => s === 'done' || s === 'canceled';

/** The agent reported its task done: its issues are done. */
export function issuesDone(taskId: string) {
  const f = load();
  const done: Issue[] = [];
  for (const i of f.issues) {
    if (i.agentTask !== taskId || closed(i.status)) continue;
    apply(f, i, { status: 'done' }, 'agent');
    done.push(i);
  }
  if (!done.length) return;
  save(f);
  // A done card's to-do follows, else the card's open to-do would open the issue again (syncCardTodos).
  for (const i of done) pushToCard(i);
}

/** Keeps the issues in step with their task: the title of an issue Taskdesk made, Done on Archive, the folder's group,
 *  and what happens when the task goes away. */
export function syncFromTask(task: Task) {
  const f = load();
  let changed = false;
  const pushed: Issue[] = [];
  for (const i of f.issues) {
    if (i.agentTask !== task.id) continue;
    if (i.auto && task.bot) {
      // It became a Bot: Bots are not issues.
      f.issues.splice(f.issues.indexOf(i), 1);
      changed = true;
      break;
    }
    if (i.auto && task.title && task.title !== i.text && !task.title.startsWith('🎤')) {
      i.text = task.title.slice(0, 500);
      i.updatedAt = Date.now();
      changed = true;
    }
    if (i.auto && !i.group) {
      const g = groupForFolder(f, i.creator, task.cwd);
      if (g) {
        i.group = g;
        i.aliases = [i.key];
        i.key = nextKey(f, g);
        changed = true;
      }
    }
    if (task.status === 'archived' && !closed(i.status)) {
      apply(f, i, { status: 'done' }, 'taskdesk');
      pushed.push(i);
      changed = true;
    }
  }
  if (changed) save(f);
  for (const i of pushed) pushToCard(i);
}

/** The task is gone: an issue Taskdesk made for it goes too; one handed to it goes back to the list, undone. */
export function taskGone(taskId: string) {
  const f = load();
  let changed = false;
  const pushed: Issue[] = [];
  for (const i of [...f.issues]) {
    if (i.agentTask !== taskId) {
      if (i.taskId === taskId) delete i.taskId, (changed = true);
      if (i.card?.task === taskId) delete i.card, (changed = true);
      continue;
    }
    changed = true;
    if (i.auto && !closed(i.status)) f.issues.splice(f.issues.indexOf(i), 1);
    else {
      delete i.agentTask;
      // An agent's issue goes back to the backlog; a person's own (an old to-do they handed over) stays theirs.
      if (!closed(i.status)) apply(f, i, i.assignee === 'agent' || !i.assignee ? { status: 'backlog', assignee: null } : i.status === 'progress' ? { status: 'todo' } : {}, 'taskdesk');
      // Its card forgets the gone task too, else the next sync writes it back.
      if (i.card) pushed.push(i);
    }
  }
  if (changed) save(f);
  for (const i of pushed) pushToCard(i);
}

/** Bots' companies are groups (one list for both): made once at start, and when a Bot gets a new company. */
export function groupsFromBots() {
  for (const t of listTasks()) {
    const c = t.bot?.company?.trim();
    if (c && !/^personal$/i.test(c)) ensureGroup(t.owner ?? null, c);
  }
}

let watching = false;
/** Follows the tasks (store.ts `onChange`). */
export function watchTasks() {
  if (watching) return;
  watching = true;
  load();
  try {
    groupsFromBots();
  } catch (e) {
    console.error(`[issues] ${(e as Error).message}`);
  }
  // An agent's issue whose task is gone (deleted while the service was down, or an old to-do's task): as on a delete.
  try {
    const tasks = listTasks();
    if (tasks.length) {
      const ids = new Set(tasks.map((t) => t.id));
      for (const id of new Set(load().issues.map((i) => i.agentTask).filter((x): x is string => !!x && !ids.has(x)))) taskGone(id);
    }
  } catch (e) {
    console.error(`[issues] ${(e as Error).message}`);
  }
  // The to-dos of done cards from before: each becomes an issue once (idempotent: `card` links it).
  try {
    for (const t of listTasks()) if (t.openTodos?.length) syncCardTodos(t.id);
  } catch (e) {
    console.error(`[issues] ${(e as Error).message}`);
  }
  const seen = new Map<string, string>();
  onChange((msg) => {
    const m = msg as { type?: string; task?: Task; id?: string; taskId?: string; event?: ChatEvent };
    try {
      // A new done card, a ticked or edited to-do on one, or a rewind that hides or shows one.
      if (m.type === 'event' && m.taskId && m.event?.kind === 'done') return void syncCardTodos(m.taskId);
      if (m.type === 'task' && m.task) {
        const t = m.task;
        // Only what matters here: title, status, folder, Bot, company.
        const sig = `${t.title}|${t.status}|${t.cwd}|${t.bot ? 1 : 0}|${t.bot?.company ?? ''}`;
        if (seen.get(t.id) === sig) return;
        const before = seen.get(t.id);
        seen.set(t.id, sig);
        if (before === undefined && !issuesOfTask(t.id).length && !t.bot?.company) return;
        if (t.bot?.company && !/^personal$/i.test(t.bot.company)) ensureGroup(t.owner ?? null, t.bot.company);
        syncFromTask(t);
      } else if (m.type === 'task-deleted' && m.id) {
        seen.delete(m.id);
        taskGone(m.id);
      }
    } catch (e) {
      console.error(`[issues] ${(e as Error).message}`);
    }
  });
}

// ---------- done-card to-dos (report_done's open_todos) ----------

type DoneEv = Extract<ChatEvent, { kind: 'done' }>;
const newestDone = (taskId: string): DoneEv | undefined => getEvents(taskId).findLast((e): e is DoneEv => e.kind === 'done' && !(e as { hidden?: boolean }).hidden);
const cardText = (v: string) => text(v, 500).replace(/\n+/g, ' ');

/** The issue of a done card's to-do (its task's newest card, `index` on it), if there is one. */
export function issueOfCard(taskId: string, index: number): Issue | undefined {
  const card = newestDone(taskId);
  return card ? load().issues.find((i) => i.card?.task === taskId && i.card.event === card.id && i.card.i === index) : undefined;
}

/** A task moved to another person (handover): its open card to-dos assigned to the old owner go with it. */
export function moveCardTodos(taskId: string, from: string, to: string): number {
  if (!from || !to || from === to) return 0;
  const f = load();
  let moved = 0;
  for (const i of f.issues) {
    if (i.card?.task !== taskId || i.assignee !== from || closed(i.status)) continue;
    apply(f, i, { assignee: to }, 'taskdesk');
    moved++;
  }
  if (moved) save(f);
  return moved;
}

/** Makes the open to-dos of a task's newest done card issues of the task's person (assigned to them, `taskId` links
 *  the task) and keeps them in step with the card: ticked, text, due date, reminders, group. Idempotent: one issue per
 *  card to-do. A newer card that lists the same open to-do (same text) keeps its issue; an open one it no longer lists
 *  is closed as "won't do" (it left the to-do list before, too), unless an agent or another person took it. */
export function syncCardTodos(taskId: string): boolean {
  const task = getTask(taskId);
  if (!task || task.incognito) return false;
  const card = newestDone(taskId);
  if (!eventsLoaded(taskId)) return false; // A failed history read leaves the existing card links alone.
  const f = load();
  const todos = card?.todos ?? [];
  const mine = f.issues.filter((i) => i.card?.task === taskId);
  if (!todos.length && !mine.length) return false;
  const owner = meOf(task.owner ?? null);
  const used = new Set<Issue>();
  const relinked: Issue[] = [];
  let changed = false;
  todos.forEach((t, idx) => {
    if (!card) return;
    const title = cardText(t.text);
    if (!title) return;
    const i =
      mine.find((x) => !used.has(x) && x.card!.event === card.id && x.card!.i === idx) ??
      mine.find((x) => !used.has(x) && x.card!.event !== card.id && !closed(x.status) && x.text === title);
    const group = t.group && f.groups.some((g) => g.id === t.group) ? t.group : undefined;
    if (!i) {
      // A to-do ticked before it was ever seen open (an old card): nothing to keep.
      if (t.done) return;
      const now = Date.now();
      const n: Issue = { id: randomUUID().slice(0, 8), key: '', text: title, status: t.agentTask ? 'progress' : 'todo', priority: 0, labels: [], assignee: owner, creator: owner, taskId, card: { task: taskId, event: card.id, i: idx }, order: Math.min(0, ...f.issues.map((x) => x.order ?? 0)) - 1, at: card.at ?? now, updatedAt: now };
      if (group) n.group = group;
      n.key = nextKey(f, n.group);
      if (t.due) {
        n.due = t.due;
        n.fired = t.fired ?? pastFires(t.due, t.remind ?? [], now, issueZone(n));
      }
      if (t.remind?.length) n.remind = t.remind;
      if (t.agentTask) n.agentTask = t.agentTask;
      n.activity = [{ at: now, by: 'taskdesk', text: 'made it from a done card' }];
      f.issues.push(n);
      used.add(n);
      changed = true;
      return;
    }
    used.add(i);
    if (i.card!.event !== card.id) {
      // The same to-do on a newer card: the issue keeps its due date, reminders and group, and gives them to the card.
      i.card = { task: taskId, event: card.id, i: idx };
      relinked.push(i);
      changed = true;
      return;
    }
    if (i.card!.i !== idx) {
      i.card = { task: taskId, event: card.id, i: idx };
      changed = true;
    }
    const set: Partial<Issue> = {};
    if (title !== i.text) set.text = title;
    if ((t.due ?? null) !== (i.due ?? null)) set.due = t.due ?? null;
    if (JSON.stringify(t.remind ?? []) !== JSON.stringify(i.remind ?? [])) set.remind = t.remind ?? [];
    if ((group ?? null) !== (i.group ?? null)) set.group = group ?? null;
    if (t.agentTask && t.agentTask !== i.agentTask) set.agentTask = t.agentTask;
    if (t.done && !closed(i.status)) set.status = 'done';
    else if (!t.done && closed(i.status)) set.status = i.agentTask || set.agentTask ? 'progress' : 'todo';
    if (Object.keys(set).length) {
      apply(f, i, set, 'taskdesk');
      changed = true;
    }
  });
  for (const i of mine) {
    if (used.has(i)) continue;
    // The newer card no longer lists it: won't do, but only while nobody worked on it (still To do, no edit by a
    // person); else it stays as a plain issue, without its card.
    const untouched = i.status === 'todo' && (i.activity ?? []).every((a) => a.by === 'taskdesk');
    if (untouched && i.assignee === owner && !i.agentTask) apply(f, i, { status: 'canceled' }, 'taskdesk');
    delete i.card;
    changed = true;
  }
  if (changed) save(f);
  for (const i of relinked) pushToCard(i);
  return changed;
}

/** An issue of a done card changed here: its to-do on the card follows (ticked when the issue is done or won't do). */
function pushToCard(i: Issue, person?: string | null) {
  const c = i.card;
  if (!c) return;
  // Only the card task's own person (or Taskdesk itself) changes its card: a teammate who sees the issue in a shared
  // group must not rewrite another person's chat.
  const owner = getTask(c.task)?.owner;
  if (person && owner && owner !== person) return;
  const ev = getEvents(c.task).find((e): e is DoneEv => e.id === c.event && e.kind === 'done');
  const t = ev?.todos?.[c.i];
  if (!ev || !t) return;
  const done = closed(i.status);
  const next = { ...t, text: i.text };
  if (done && !t.done) Object.assign(next, { done: true, doneAt: i.doneAt ?? Date.now() });
  if (!done && t.done) delete next.done, delete next.doneAt;
  for (const k of ['due', 'group', 'agentTask'] as const) {
    const v = i[k];
    if (v) next[k] = v;
    else delete next[k];
  }
  if (i.remind?.length) next.remind = i.remind;
  else delete next.remind;
  if (JSON.stringify(next) === JSON.stringify(t)) return;
  patchEvent(c.task, ev.id, { todos: ev.todos!.map((x, k) => (k === c.i ? next : x)) });
}

// ---------- the to-do calls (todos.ts, /api/todos, the phone apps) ----------

/** "My to-dos": what the person does themselves, open or done. `cards`: also the done cards' to-dos (older phone apps
 *  read those from their task's `openTodos`, so by default they are left out here and show only once). */
export function myTodos(person: string | null, o: { cards?: boolean } = {}): Issue[] {
  const me = meOf(person);
  return listIssues(person).issues.filter((i) => i.assignee === me && i.status !== 'canceled' && (o.cards || !i.card));
}

/** Every issue of everyone (the reminder timer). */
export const allIssues = () => load().issues;
export const allGroups = () => load().groups;
/** After the reminder timer marked reminders as fired. */
export function saveFired() {
  write(load());
}

// ---------- imports (issueimport.ts) ----------

export type ImportedIssue = {
  ext: Omit<IssueExt, 'state'>;
  /** Its key there ("LIN-12", "TASKDESK-12" for a GitHub issue, a Jira key from a CSV file); '' when it has none. */
  key: string;
  /** The number to keep in our key when free (a GitHub issue's number); else the number at the end of `key`. */
  num?: number;
  text: string;
  notes?: string;
  status: IssueStatus;
  priority: number;
  labels: string[];
  /** The labels' colors there, by name. */
  labelColors?: Record<string, string>;
  group: { name: string; key: string };
  assignee: string | null;
  due?: string;
  at: number;
};

/** One key per outside issue, whatever the source. */
export const extKey = (e: IssueExt | undefined): string | null => (e?.linear ? `linear:${e.linear}` : e?.github ? `github:${e.github}` : e?.csv ? `csv:${e.csv}` : null);
const sourceName = (e: IssueExt) => (e.linear ? 'Linear' : e.github ? 'GitHub' : 'a CSV file');

/** Should a run again move an imported issue to the status it has outside now? Only when it changed there since the
 *  last run (`seen`), so a change made here stays; an issue from before `seen` was kept follows only a close there. */
export function followsOutside(seen: IssueStatus | undefined, outside: IssueStatus, here: IssueStatus): boolean {
  if (outside === here) return false;
  return seen === undefined ? closed(outside) && !closed(here) : outside !== seen;
}

/** Adds issues from outside (the Linear, GitHub and CSV imports) with their own keys, in shared groups (a Linear
 *  team, a GitHub repository, the CSV file's project). One already imported (the same outside id) is not added again:
 *  its status follows the outside one when that changed there (`followsOutside`). One closed outside and not here
 *  yet is not added. */
export function importIssues(person: string | null, list: ImportedIssue[]): { added: number; updated: number; skipped: number; groups: string[] } {
  const me = meOf(person);
  let added = 0;
  let updated = 0;
  let skipped = 0;
  const groups = new Set<string>();
  const f = load();
  // Looked up, not searched: thousands at once must not hold up the service.
  const here = new Map<string, Issue>();
  for (const i of f.issues) {
    const k = extKey(i.ext);
    if (k) here.set(k, i);
  }
  const keys = new Set(f.issues.map((i) => i.key));
  const now = Date.now();
  for (const x of list) {
    const k = extKey(x.ext);
    if (!k) continue;
    const old = here.get(k);
    if (old) {
      const follow = sees(f, me, old) && followsOutside(old.ext?.state, x.status, old.status);
      if (follow) {
        log(old, me, `set the status to ${STATUS_NAME[x.status]} (as in ${sourceName(x.ext)})`);
        old.status = x.status;
        if (x.status === 'done') Object.assign(old, { done: true, doneAt: now });
        else delete old.done, delete old.doneAt;
        old.updatedAt = now;
        updated++;
      } else skipped++;
      old.ext = { ...old.ext, state: x.status };
      continue;
    }
    if (closed(x.status)) {
      skipped++;
      continue;
    }
    const g = ensureGroupWithKey(f, me, x.group.name, x.group.key);
    groups.add(g.name);
    const num = x.num ?? Number(x.key.split('-').pop());
    // Its own number when the group has that key and the number is free; else the group's next one.
    let key = `${g.key}-${num}`;
    if (!Number.isInteger(num) || num <= 0 || keys.has(key)) key = nextKey(f, g.id);
    else f.seq[g.key] = Math.max(f.seq[g.key] ?? 0, num);
    ensureLabels(f, x.labels, x.labelColors);
    const from = x.key ? `${sourceName(x.ext)} (${x.key})` : sourceName(x.ext);
    const i: Issue = { id: randomUUID().slice(0, 8), key, text: x.text.slice(0, 500), status: x.status, priority: x.priority, labels: x.labels, group: g.id, assignee: x.assignee, creator: me, order: 0, ext: { ...x.ext, state: x.status }, at: x.at, updatedAt: now, activity: [{ at: now, by: me, text: `imported it from ${from}` }] };
    // Its key there still finds it (LIN-12 in a group with another key); a GitHub "owner/repo#12" is no key.
    if (/^[A-Z][A-Z0-9]*-\d+$/.test(x.key) && x.key !== key) i.aliases = [x.key];
    if (x.notes) i.notes = x.notes.slice(0, 20_000);
    if (x.due && cleanDue(x.due)) {
      i.due = x.due;
      // Already past: no late "due now" push for every imported issue.
      i.fired = pastFires(x.due, [], now, issueZone(i));
    }
    f.issues.push(i);
    here.set(k, i);
    keys.add(key);
    added++;
  }
  save(f);
  return { added, updated, skipped, groups: [...groups] };
}

/** The outside ids of a source's issues this person sees that are still open here (a run again asks for their state). */
export function openImported(person: string | null, source: 'linear' | 'github' | 'csv'): IssueExt[] {
  const f = load();
  const me = meOf(person);
  return f.issues.filter((i) => i.ext?.[source] && !closed(i.status) && sees(f, me, i)).map((i) => i.ext!);
}

/** How many to-dos from a source this person sees here, and how many of them are open (Settings › To-dos › Import). */
export function importedCount(person: string | null, source: 'linear' | 'github' | 'csv'): { all: number; open: number } {
  const f = load();
  const me = meOf(person);
  const mine = f.issues.filter((i) => i.ext?.[source] && sees(f, me, i));
  return { all: mine.length, open: mine.filter((i) => !closed(i.status)).length };
}

/** The person's group of this name, shared (the team's), with this key when it is free. */
function ensureGroupWithKey(f: File, me: string, name: string, key: string): Group {
  const same = f.groups.find((g) => seesGroup(me, g) && (g.name.toLowerCase() === name.toLowerCase() || g.key === key));
  if (same) {
    if (!same.shared && same.owner === me) same.shared = true;
    if (same.key !== key && !f.groups.some((g) => g.key === key) && !f.issues.some((i) => i.group === same.id)) same.key = key;
    return same;
  }
  return addGroupTo(f, me, name, { shared: true, key });
}
