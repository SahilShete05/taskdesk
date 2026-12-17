// Issues (docs/todos.md): the pure rules shared by the server (server/issues.ts) and the web (Issues.tsx): statuses,
// keys, labels, the board's lanes and the list's order. Tested in server/issues.test.ts.

import type { Issue, IssueFields } from './api.ts';
import { clip } from './imagerefs.ts';
import { matches as searchMatches } from './search.ts';
import { BUCKETS, bucketOf, byDue, cleanGroupName, DAY_TIME, hasTime, type Bucket } from './todos.ts';
export const ISSUE_STATUSES = ['backlog', 'todo', 'progress', 'review', 'done', 'canceled'] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];
// The names stay English here (the server uses them); the web translates them where it shows them.
export const STATUS_NAMES: Record<IssueStatus, string> = { backlog: 'Backlog', todo: 'To do', progress: 'Doing', review: 'To check', done: 'Done', canceled: "Won't do" };
export const PRIORITY_NAMES = ['No priority', 'Urgent', 'High', 'Medium', 'Low'];

/** The To-dos page's filter, ordering, grouping and display events (App.tsx ⌘K -> Issues.tsx). */
export const TODOS_WHO = 'taskdesk:todos-who';
export const TODOS_ORDER = 'taskdesk:todos-order';
export const TODOS_GROUP = 'taskdesk:todos-group';
export const TODOS_DISPLAY = 'taskdesk:todos-display';

/** A label's name: one line, at most 30 characters, never half an emoji (clip). */
export function cleanLabel(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = clip(v.replace(/\s+/g, ' ').trim(), 30);
  return s || null;
}

/** A short key for a group's issues: initials of several words ("Side project" → SP), else the first letters
 *  ("Taskdesk" → TAS), made unique against `taken` with a digit. */
export function groupKeyFor(name: string, taken: string[]): string {
  const words = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean);
  let base = words.length > 1 ? words.map((w) => w[0]).join('').slice(0, 4) : (words[0] ?? 'G').slice(0, 3);
  base = base.toUpperCase();
  if (!/^[A-Z]/.test(base)) base = `G${base}`.slice(0, 4);
  if (base === 'I') base = 'IS';
  let k = base;
  for (let n = 2; taken.includes(k); n++) k = `${base}${n}`;
  return k;
}

export type LaneId = 'backlog' | 'people' | 'agents' | 'done';
// To-dos are things people do (docs/todos.md): there is no agents' lane. Issues an agent does (each task's own issue,
// `issueForTask`) stay in the store for the agents' claim check but never show on the To-dos page (`forPeople`).
export const LANES: { id: LaneId; name: string }[] = [
  { id: 'backlog', name: 'Todo' }, // i18n-ignore: translated where shown
  { id: 'people', name: 'I do it' }, // i18n-ignore: translated where shown
  { id: 'done', name: 'Done' }, // i18n-ignore: translated where shown
];

type Laned = { status: IssueStatus; assignee: string | null };

/** The board's lane of an issue: Done (also canceled), Agents (an agent does it), Backlog (nobody does it yet), else
 *  the people's lane (a person does it). */
export function laneOf(i: Laned): LaneId {
  if (i.status === 'done' || i.status === 'canceled') return 'done';
  if (i.assignee === 'agent') return 'agents';
  if (!i.assignee) return 'backlog';
  return 'people';
}

/** What a drop into a lane changes. `me`: the person who drops it (the people's lane gives it to them unless someone
 *  does it already). */
export function dropInto(lane: LaneId, i: Laned, me: string): { status?: IssueStatus; assignee?: string | null } {
  if (lane === 'done') return { status: 'done' };
  if (lane === 'backlog') return { status: 'backlog', assignee: null };
  return { status: i.status === 'backlog' || i.status === 'done' || i.status === 'canceled' ? 'todo' : i.status, assignee: i.assignee && i.assignee !== 'agent' ? i.assignee : me };
}

/** Whether a to-do shows on the To-dos page at all: never the issues agents do (a task's own issue). */
export const forPeople = (i: { assignee: string | null }) => i.assignee !== 'agent';

/** The To-dos page's filter, the same words as the task lists: Mine (the default: what I do myself, also my done
 *  cards' to-dos) or Everyone (the whole team's list with what nobody does yet). Shown only with several people. Kept
 *  per device. */
export type Who = 'mine' | 'all';
export const WHO: { id: Who; name: string; tip: string }[] = [
  { id: 'mine', name: 'Mine', tip: 'What I do myself' }, // i18n-ignore: translated where shown
  { id: 'all', name: 'Everyone', tip: 'Everything: mine, the team’s and what nobody does yet' }, // i18n-ignore: translated where shown
];
/** A saved filter read back; anything else is Mine (also the old Agents filter). The old "only mine" switch ("1") was
 *  Mine, its off was Everyone. */
export function cleanWho(v: string | null | undefined, old?: string | null): Who {
  if (v === 'mine' || v === 'all') return v;
  if (!v && old === '0') return 'all';
  return 'mine';
}
/** F on the page: Mine ↔ Everyone. */
export const nextWho = (w: Who): Who => (w === 'mine' ? 'all' : 'mine');
/** Whether the page offers Mine · Everyone: only when more than one person is on this server. */
export const whoShown = (people: unknown[]) => people.length > 1;
/** Whether an issue shows under the filter. `me`: my id ('me' on a single-person install). `team`: several people
 *  (whoShown); alone, everything shows (also what nobody does yet, which only the single person made). Simple mode
 *  (`simple`) counts what nobody does yet as mine, since it has no backlog of its own. */
export function shownFor(i: { assignee: string | null }, who: Who, me: string, team = true, simple = false): boolean {
  if (!forPeople(i)) return false;
  if (!team || who === 'all') return true;
  return i.assignee === me || (simple && !i.assignee);
}
/** The board's columns under the filter: Mine has no backlog. */
export function lanesFor(who: Who): LaneId[] {
  if (who === 'mine') return ['people', 'done'];
  return LANES.map((l) => l.id);
}
/** The board's lanes as shown, on the web and the phones alike (web/issues.cases.json "lanes"): with several people
 *  (`team`, whoShown) Mine has no backlog, since what nobody does yet is never mine; alone, every lane. */
export const boardLaneIds = (who: Who, team: boolean): LaneId[] => lanesFor(team ? who : 'all');
/** The people's lane's name: "We do it" with several people under Everyone (it holds the whole team's), else "I do it". */
export const peopleLaneName = (who: Who, team: boolean): 'We do it' | 'I do it' => (team && who !== 'mine' ? 'We do it' : 'I do it'); // i18n-ignore: translated where shown
/** Where the quick add puts a new to-do: under Mine, or always in simple mode, to me (else it would vanish from the
 *  list), else the backlog. */
export const quickAddHow = (who: Who, how: 'backlog' | 'me', simple = false): 'backlog' | 'me' => (simple || who === 'mine' ? 'me' : how);
/** The sidebar's To-dos count: my open ones (not done, not "won't do"), the done cards' ones included. */
export function myOpenCount(items: { status: string; assignee: string | null }[], me: string): number {
  return items.filter((i) => i.status !== 'done' && i.status !== 'canceled' && i.assignee === me).length;
}

/** The To-dos page's style (the person's `todoStyle` setting, Settings › Behavior › To-dos): simple, the default, is a
 *  plain checklist by due date; advanced is the Linear-like page (board, status, priority, labels, Display). */
export type TodoStyle = 'simple' | 'advanced';
export const TODO_STYLES: unknown[] = ['simple', 'advanced'];
export const todoStyleOf = (v: unknown): TodoStyle => (v === 'advanced' ? 'advanced' : 'simple');

/** Simple mode's sections: open to-dos by due date (Overdue, Today, Next 7 days, Later, No date; soonest first inside),
 *  only the ones with something in them. Done ones go to their own folded section (`doneLast` order). */
export function dueSections<T extends { status: string; due?: string | null; at: number }>(items: T[], now = Date.now()): { bucket: Bucket; items: T[] }[] {
  const open = items.filter((i) => i.status !== 'done' && i.status !== 'canceled');
  return BUCKETS.map((b) => ({ bucket: b, items: open.filter((i) => bucketOf(i.due, now) === b).sort(byDue) })).filter((s) => s.items.length);
}
/** Simple mode shows who does a to-do only when one on screen is someone else's. */
export const othersShown = (items: { assignee: string | null }[], me: string) => items.some((i) => !!i.assignee && i.assignee !== me);

export type AddTarget =
  | { kind: 'lane'; lane: LaneId }
  | { kind: 'status'; status: IssueStatus }
  | { kind: 'who'; who: string }
  | { kind: 'label'; label: string }
  | { kind: 'priority'; priority: number }
  | { kind: 'all' }
  | { kind: 'fields'; fields: { status?: IssueStatus; assignee?: string | null; priority?: number; labels?: string[]; group?: string } };

/** Initial status, assignee, and whether to start an agent when adding directly into a board column or list section. */
export function addFieldsFor(target: AddTarget, me: string): { status: IssueStatus; assignee: string | null; startAgent?: boolean; labels?: string[]; priority?: number; group?: string } {
  // A label or priority section (Display › Grouping): mine, with that label or priority, so it shows where it was added.
  if (target.kind === 'label') return { status: 'todo', assignee: me, ...(target.label === NO_LABEL ? {} : { labels: [target.label] }) };
  if (target.kind === 'priority') return { status: 'todo', assignee: me, priority: target.priority };
  if (target.kind === 'all') return { status: 'todo', assignee: me };
  // A group section or column (Display › Grouping › Group): mine, in that group.
  if (target.kind === 'fields') return { status: 'todo', assignee: me, ...target.fields };
  if (target.kind === 'lane') {
    if (target.lane === 'backlog') return { status: 'backlog', assignee: null };
    if (target.lane === 'people') return { status: 'todo', assignee: me };
    if (target.lane === 'agents') return { status: 'backlog', assignee: null, startAgent: true };
    return { status: 'done', assignee: me };
  }
  if (target.kind === 'status') {
    return { status: target.status, assignee: target.status === 'backlog' ? null : me };
  }
  if (target.who === 'agent') return { status: 'backlog', assignee: null, startAgent: true };
  if (target.who === 'none') return { status: 'backlog', assignee: null };
  return { status: 'todo', assignee: target.who };
}

/** The order inside a lane: urgent first by priority (none last), then the manual order (smaller first), newest first. */
export function byPriority<T extends { priority: number; order?: number; at: number }>(a: T, b: T): number {
  const p = (x: T) => (x.priority === 0 ? 5 : x.priority);
  return p(a) - p(b) || (a.order ?? 0) - (b.order ?? 0) || b.at - a.at;
}

/** How open to-dos are ordered inside a lane or section, like Linear's Display › Ordering (this device, `issues:orderBy`). Done ones stay last done first. */
export type OrderBy = 'priority' | 'manual' | 'due' | 'created' | 'updated' | 'title';
export const ORDERINGS: { id: OrderBy; name: string; tip: string }[] = [
  { id: 'priority', name: 'Priority', tip: 'Urgent first, no priority last' }, // i18n-ignore: translated where shown
  { id: 'manual', name: 'Manual', tip: 'Your own order: drag and drop' }, // i18n-ignore: translated where shown
  { id: 'due', name: 'Due date', tip: 'Soonest first, no date last' }, // i18n-ignore: translated where shown
  { id: 'created', name: 'Created', tip: 'Newest first' }, // i18n-ignore: translated where shown
  { id: 'updated', name: 'Updated', tip: 'Last changed first' }, // i18n-ignore: translated where shown
  { id: 'title', name: 'Title', tip: 'A to Z' }, // i18n-ignore: translated where shown
];
/** A saved value, or the default: priority. */
export const cleanOrderBy = (v: string | null | undefined): OrderBy => (ORDERINGS.some((o) => o.id === v) ? (v as OrderBy) : 'priority');
/** O on the page: the next ordering. */
export const nextOrderBy = (o: OrderBy): OrderBy => ORDERINGS[(ORDERINGS.findIndex((x) => x.id === o) + 1) % ORDERINGS.length].id;

type Sortable = { priority: number; order?: number; at: number; updatedAt: number; due?: string; text: string };
/** A due date as it sorts: a day without a time is due at DAY_TIME (web/todos.ts), so it sorts there, not before 06:00. */
const dueKey = (due: string) => (hasTime(due) ? due : `${due}T${DAY_TIME}`);
const manualOrder = (a: Sortable, b: Sortable) => (a.order ?? 0) - (b.order ?? 0) || b.at - a.at;
/** The compare function of an ordering; ties go by priority, then the manual order. */
export function sorter<T extends Sortable>(o: OrderBy): (a: T, b: T) => number {
  if (o === 'manual') return manualOrder;
  if (o === 'due') return (a, b) => (a.due && b.due ? dueKey(a.due).localeCompare(dueKey(b.due)) : a.due ? -1 : b.due ? 1 : 0) || byPriority(a, b);
  if (o === 'created') return (a, b) => b.at - a.at || manualOrder(a, b);
  if (o === 'updated') return (a, b) => b.updatedAt - a.updatedAt || manualOrder(a, b);
  if (o === 'title') return (a, b) => a.text.localeCompare(b.text, undefined, { sensitivity: 'base', numeric: true }) || byPriority(a, b);
  return byPriority;
}

// Display (like Linear's Display options, docs/todos.md): one Ordering key with a direction toggle, fixed tie-breakers
// inside it ("priority, then due date" is Ordering: Priority), Grouping (the list's sections, the board's columns) and
// which properties a row shows. Kept on this device.
export type OrderField = OrderBy | 'status';
export type OrderDir = 'asc' | 'desc';
export const ORDER_FIELDS: { id: OrderField; name: string; then: string }[] = [
  { id: 'priority', name: 'Priority', then: 'Urgent first, then due date, then last updated' }, // i18n-ignore: translated where shown
  { id: 'due', name: 'Due date', then: 'Soonest first, then priority, then last updated' }, // i18n-ignore: translated where shown
  { id: 'updated', name: 'Last updated', then: 'Newest first, then priority' }, // i18n-ignore: translated where shown
  { id: 'created', name: 'Last created', then: 'Newest first, then priority' }, // i18n-ignore: translated where shown
  { id: 'status', name: 'Status', then: 'Doing first, then priority, then due date' }, // i18n-ignore: translated where shown
  { id: 'title', name: 'Title', then: 'A to Z, then priority' }, // i18n-ignore: translated where shown
  { id: 'manual', name: 'Manual', then: 'Your own order: drag and drop' }, // i18n-ignore: translated where shown
];
/** The saved Ordering (`issues:orderBy`, the Order menu's key before Display) and direction (`issues:orderDir`). */
export const cleanOrderField = (v: string | null | undefined): OrderField => (ORDER_FIELDS.some((o) => o.id === v) ? (v as OrderField) : 'priority');
export const cleanOrderDir = (v: string | null | undefined): OrderDir => (v === 'desc' ? 'desc' : 'asc');
/** Manual has no direction (Linear's rule). */
export const hasDirection = (o: OrderField) => o !== 'manual';
/** The tie-breakers inside each Ordering: the first key flips with the direction, the rest stay as they are. */
export const TIE_BREAKERS: Record<OrderField, OrderField[]> = {
  priority: ['priority', 'due', 'updated'],
  due: ['due', 'priority', 'updated'],
  updated: ['updated', 'priority'],
  created: ['created', 'priority'],
  status: ['status', 'priority', 'due'],
  title: ['title', 'priority'],
  manual: ['manual'],
};

const STATUS_RANK: Record<string, number> = { progress: 0, review: 1, todo: 2, backlog: 3, done: 4, canceled: 5 };
type Ranked = Sortable & { status?: string };
/** One key in its natural order (urgent first, soonest first, newest first, A to Z, doing first, your order); 0 on a tie. */
function fieldCompare(f: OrderField, a: Ranked, b: Ranked): number {
  if (f === 'priority') return a.priority - b.priority;
  if (f === 'due') return dueKey(a.due ?? '').localeCompare(dueKey(b.due ?? ''));
  if (f === 'updated') return b.updatedAt - a.updatedAt;
  if (f === 'created') return b.at - a.at;
  if (f === 'title') return a.text.localeCompare(b.text, undefined, { sensitivity: 'base', numeric: true });
  if (f === 'status') return (STATUS_RANK[a.status ?? ''] ?? 9) - (STATUS_RANK[b.status ?? ''] ?? 9);
  return (a.order ?? 0) - (b.order ?? 0);
}
/** No priority and no date go last, whatever the direction. */
const missing = (f: OrderField, x: Ranked) => (f === 'priority' ? !x.priority : f === 'due' ? !x.due : false);

/** The compare of an Ordering and its direction, with its tie-breakers, then the manual order, then newest. */
export function orderSorter<T extends Ranked>(o: OrderField, dir: OrderDir = 'asc'): (a: T, b: T) => number {
  const keys = TIE_BREAKERS[o];
  return (a, b) => {
    for (const [n, k] of keys.entries()) {
      const ma = missing(k, a);
      const mb = missing(k, b);
      if (ma !== mb) return ma ? 1 : -1;
      if (ma) continue;
      const c = fieldCompare(k, a, b);
      if (c) return n === 0 && dir === 'desc' && hasDirection(o) ? -c : c;
    }
    return manualOrder(a, b);
  };
}

// Grouping (Display › Grouping): the list's sections and the board's columns, saved per layout. On the board, "Who does
// it" is its classic lanes (Todo, I do it, Agent does it, Done); there is no "No grouping" there.
export type GroupBy = 'status' | 'who' | 'priority' | 'label' | 'group' | 'none';
export const GROUPINGS: { id: GroupBy; name: string }[] = [
  { id: 'status', name: 'Status' }, // i18n-ignore: translated where shown
  { id: 'who', name: 'Who does it' }, // i18n-ignore: translated where shown
  { id: 'priority', name: 'Priority' }, // i18n-ignore: translated where shown
  { id: 'label', name: 'Label' }, // i18n-ignore: translated where shown
  { id: 'group', name: 'Group' }, // i18n-ignore: translated where shown
  { id: 'none', name: 'No grouping' }, // i18n-ignore: translated where shown
];
export type Layout = 'list' | 'board';
/** The default grouping of each layout: the list by status, the board by who does it (its lanes). */
export const DEFAULT_GROUP: Record<Layout, GroupBy> = { list: 'status', board: 'who' };
/** The groupings a layout offers: the board has no "No grouping". */
export const groupingsFor = (l: Layout) => GROUPINGS.filter((g) => l === 'list' || g.id !== 'none');
/** A saved grouping for a layout, or its default. */
export const cleanGroupBy = (v: string | null | undefined, l: Layout = 'list'): GroupBy => (groupingsFor(l).some((g) => g.id === v) ? (v as GroupBy) : DEFAULT_GROUP[l]);
/** G in Display: the next grouping of the layout. */
export const nextGroupBy = (g: GroupBy, l: Layout = 'list'): GroupBy => {
  const all = groupingsFor(l);
  return all[(all.findIndex((x) => x.id === g) + 1) % all.length].id;
};

export const NO_LABEL = '\u0000none';
type Groupable = { status: IssueStatus; priority: number; labels: string[]; assignee: string | null; group?: string };
/** The context a grouping needs: who I am, the people and groups in their order, the known labels. */
export type GroupCtx = { me: string; people: string[]; groups: string[]; labels: string[] };

/** The keys an item falls under. Label: one per label (case does not matter), `NO_LABEL` without one, like Linear. */
export function groupKeys(i: Groupable, by: GroupBy): string[] {
  if (by === 'status') return [i.status];
  if (by === 'priority') return [String(i.priority || 0)];
  if (by === 'who') return [i.assignee ?? ''];
  if (by === 'group') return [i.group ?? ''];
  if (by === 'label') return i.labels.length ? [...new Set(i.labels.map((l) => l.toLowerCase()))] : [NO_LABEL];
  return ['all'];
}
/** Every key of a grouping in its order; `seen` adds keys that are only on items. */
function keyOrder(by: GroupBy, ctx: GroupCtx, seen: string[]): string[] {
  if (by === 'status') return [...LIST_ORDER];
  if (by === 'priority') return ['1', '2', '3', '4', '0'];
  if (by === 'who') return [...new Set(['agent', ctx.me, ...ctx.people, ...seen.filter((k) => k)]), ''];
  if (by === 'group') return [...new Set([...ctx.groups, ...seen.filter((k) => k)]), ''];
  if (by === 'label') {
    const all = [...new Set([...ctx.labels.map((l) => l.toLowerCase()), ...seen.filter((k) => k !== NO_LABEL)])];
    return [...all.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })), NO_LABEL];
  }
  return ['all'];
}
/** Groupings whose every group always shows on the board, so a card can be dragged into an empty one. */
export const FIXED_KEYS: GroupBy[] = ['status', 'priority'];
/** The groups: each key with its items sorted by `cmp` (done ones last done first under status), in the grouping's
 *  order. Empty groups only with `empty` (none: always the one group). A to-do with several labels is in each of
 *  their groups. */
export function groupIssues<T extends Groupable & { doneAt?: number; updatedAt: number }>(items: T[], by: GroupBy, ctx: GroupCtx, cmp: (a: T, b: T) => number, empty = false): { key: string; items: T[] }[] {
  const map = new Map<string, T[]>();
  for (const i of items) for (const k of groupKeys(i, by)) (map.get(k) ?? map.set(k, []).get(k)!).push(i);
  const keys = keyOrder(by, ctx, [...map.keys()]);
  return keys
    .map((k) => ({ key: k, items: (map.get(k) ?? []).sort(by === 'status' && (k === 'done' || k === 'canceled') ? byDone : cmp) }))
    .filter((g) => g.items.length || empty || by === 'none');
}

/** The group of that name (any case), if there is one: making it again would only hand it back (`addGroup`).
 * The name is cleaned the server's way (`cleanGroupName`: whitespace collapsed, 40 characters), so a typed
 * name that only becomes the group's name after cleaning ("Side  project", a name over 40 characters) is
 * recognised here — otherwise the undoable add hands back the existing group and Undo deletes it. */
export function existingGroup<T extends { name: string }>(groups: T[], name: string): T | undefined {
  const key = cleanGroupName(name)?.toLowerCase();
  return key ? groups.find((g) => cleanGroupName(g.name)?.toLowerCase() === key) : undefined;
}

/** What a drop into another board column changes: its status, priority or group, or for labels the label it came from
 *  swapped for the column's (none for "No label": every label goes). `null`: nothing to change. `name`: the column's
 *  label as it is written ("Bug"); `to` is its lower-case key (groupKeys). */
export function dropFields(i: { labels: string[]; status: IssueStatus; group?: string; priority: number }, by: GroupBy, from: string, to: string, name = to): { status?: IssueStatus; priority?: number; group?: string | null; labels?: string[] } | null {
  if (from === to) return null;
  if (by === 'status') return { status: to as IssueStatus };
  if (by === 'priority') return { priority: Number(to) };
  if (by === 'group') return { group: to || null };
  if (by === 'label') {
    if (to === NO_LABEL) return { labels: [] };
    const rest = i.labels.filter((l) => l.toLowerCase() !== from && l.toLowerCase() !== to.toLowerCase());
    return { labels: [...rest, name] };
  }
  return null;
}

/** Done ones show for 14 days by default (older on a click on the board's Done column). */
export const RECENT_DONE_MS = 14 * 86_400_000;
/** How long done ones stay on the board and in the list (`doneWindow` in the person's settings, #1465). */
export type DoneWindow = '1d' | '7d' | '14d' | 'all';
export const DONE_WINDOWS: { id: DoneWindow; ms: number; name: string; hint: string; only: string }[] = [
  { id: '1d', ms: 86_400_000, name: 'Last day', hint: 'last day', only: 'Only the last day' }, // i18n-ignore: translated where shown
  { id: '7d', ms: 7 * 86_400_000, name: 'Last 7 days', hint: 'last 7 days', only: 'Only the last 7 days' }, // i18n-ignore: translated where shown
  { id: '14d', ms: RECENT_DONE_MS, name: 'Last 14 days', hint: 'last 14 days', only: 'Only the last 14 days' }, // i18n-ignore: translated where shown
  { id: 'all', ms: Infinity, name: 'All', hint: 'all', only: 'All' }, // i18n-ignore: translated where shown
];
export const DEFAULT_DONE_WINDOW: DoneWindow = '14d';
/** The saved window; anything unknown is the default (14 days). */
export const doneWindowOf = (v: unknown): DoneWindow => (DONE_WINDOWS.some((w) => w.id === v) ? (v as DoneWindow) : DEFAULT_DONE_WINDOW);
export const doneWindowMs = (w: DoneWindow): number => DONE_WINDOWS.find((x) => x.id === w)!.ms;

/** What AI agents may do with the person's own to-dos (`agentTodos` in settings, Settings › To-dos › AI agents). */
export type AgentTodos = 'auto' | 'ask' | 'off';
export const AGENT_TODOS: AgentTodos[] = ['auto', 'ask', 'off'];
export const AGENT_TODO_MODES: { id: AgentTodos; name: string; tip: string }[] = [
  { id: 'auto', name: 'Automatically', tip: 'AI agents add and edit to-dos you need to do on their own' }, // i18n-ignore: translated where shown
  { id: 'ask', name: 'Only when I ask', tip: 'AI agents add or edit your to-dos only when you tell them to or approve it' }, // i18n-ignore: translated where shown
  { id: 'off', name: 'Never', tip: "AI agents can't add, edit or tick your to-dos" }, // i18n-ignore: translated where shown
];
export const DEFAULT_AGENT_TODOS: AgentTodos = 'ask';
export const agentTodosOf = (v: unknown): AgentTodos => (AGENT_TODOS.includes(v as AgentTodos) ? (v as AgentTodos) : DEFAULT_AGENT_TODOS);
export const recentEnough = (i: { status: string; doneAt?: number; updatedAt: number }, now: number, windowMs: number = RECENT_DONE_MS) => (i.status !== 'done' && i.status !== 'canceled') || now - (i.doneAt ?? i.updatedAt) < windowMs;

/** Groups with a matching row in Mine, including Done only while it is visible. */
export function visibleGroupIds(items: (Parameters<typeof recentEnough>[0] & { group?: string })[], now: number, windowMs: number): Set<string> {
  const ids = new Set<string>();
  for (const i of items) if (recentEnough(i, now, windowMs)) ids.add(i.group || 'none');
  return ids;
}
/** The group chips under the filter (web/issues.cases.json "mineGroups", also run by the phone apps): with several
 *  people Mine offers only the groups with a visible row of mine, so a group only someone else's to-dos use never
 *  shows; Everyone, or alone, every group (null). */
export function mineGroupIds(items: (Parameters<typeof recentEnough>[0] & { group?: string; assignee: string | null })[], who: Who, me: string, team: boolean, simple: boolean, now: number, windowMs: number): Set<string> | null {
  return team && who === 'mine' ? visibleGroupIds(items.filter((i) => shownFor(i, who, me, team, simple)), now, windowMs) : null;
}

/** Display properties: what a row or card shows besides its title (Linear's chips). All on by default. */
export type Prop = 'priority' | 'status' | 'labels' | 'due' | 'group' | 'assignee' | 'task';
export const PROPS: { id: Prop; name: string }[] = [
  { id: 'priority', name: 'Priority' }, // i18n-ignore: translated where shown
  { id: 'status', name: 'Status' }, // i18n-ignore: translated where shown
  { id: 'labels', name: 'Labels' }, // i18n-ignore: translated where shown
  { id: 'due', name: 'Due date' }, // i18n-ignore: translated where shown
  { id: 'group', name: 'Group' }, // i18n-ignore: translated where shown
  { id: 'assignee', name: 'Who does it' }, // i18n-ignore: translated where shown
  { id: 'task', name: 'Chat' }, // i18n-ignore: translated where shown
];
/** The hidden properties as saved (comma list, `issues:hide`); unknown names are dropped. */
export const cleanHidden = (v: string | null | undefined): Prop[] => (v ?? '').split(',').filter((x): x is Prop => PROPS.some((p) => p.id === x));
/** Whether Display differs from the defaults (the Display button is then marked, Reset shows). */
export function displayChanged(d: { order: OrderField; dir: OrderDir; listBy: GroupBy; boardBy: GroupBy; hidden: Prop[] }): boolean {
  return d.order !== 'priority' || d.dir !== 'asc' || d.listBy !== DEFAULT_GROUP.list || d.boardBy !== DEFAULT_GROUP.board || d.hidden.length > 0;
}
/** Inside a group: open ones by `cmp`, done and "won't do" after them, last done first (Linear keeps completed last). */
export function doneLast<T extends { status: string; doneAt?: number; updatedAt: number }>(cmp: (a: T, b: T) => number): (a: T, b: T) => number {
  const closed = (x: T) => x.status === 'done' || x.status === 'canceled';
  return (a, b) => (closed(a) !== closed(b) ? (closed(a) ? 1 : -1) : closed(a) ? byDone(a, b) : cmp(a, b));
}
/** J/K's walk over grouped rows: a to-do in two label groups is visited once, at its first place. */
export const uniqueOrder = (ids: string[]): string[] => [...new Set(ids)];

/** The order of done issues: last done first. */
export const byDone = <T extends { doneAt?: number; updatedAt: number }>(a: T, b: T) => (b.doneAt ?? b.updatedAt) - (a.doneAt ?? a.updatedAt);

/** The list view's sections by status: active work first. */
export const LIST_ORDER: IssueStatus[] = ['progress', 'review', 'todo', 'backlog', 'done', 'canceled'];

/** Search (web/search.ts, docs/search.md): every term in the title, the key, the notes or a label, in any order;
 *  case and accents do not count. The list keeps its own order. */
export const issueFields = (i: { key: string; text: string; notes?: string; labels: string[] }) => [i.text, i.key, i.notes, ...i.labels];
export const matches = (i: { key: string; text: string; notes?: string; labels: string[] }, q: string): boolean => searchMatches(issueFields(i), q);

/** The fields that put an issue back as it was before `f` changed it (undo.ts). */
export function issueBack(i: Issue, f: IssueFields): IssueFields {
  const b: IssueFields = {};
  if (f.title !== undefined) b.title = i.text;
  if (f.notes !== undefined) b.notes = i.notes ?? '';
  if (f.status !== undefined) b.status = i.status;
  if (f.priority !== undefined) b.priority = i.priority;
  if (f.labels !== undefined) b.labels = i.labels;
  if (f.group !== undefined) b.group = i.group ?? null;
  if (f.assignee !== undefined) b.assignee = i.assignee;
  if (f.due !== undefined) b.due = i.due ?? null;
  if (f.remind !== undefined) b.remind = i.remind ?? [];
  if (f.order !== undefined) b.order = i.order;
  if (f.taskId !== undefined) b.taskId = i.taskId ?? null;
  return b;
}

/** Translates a text for the web (web/i18n.ts useT); the default gives the English text. */
export type Tr = (key: string, vars?: Record<string, string | number>) => string;
const plain: Tr = (k, v) => (v ? k.replace(/\{(\w+)\}/g, (m, x: string) => (x in v ? String(v[x]) : m)) : k);

/** What a change did, for the toast: "Moved “Buy milk” to Done". */
export function issueChangeText(i: Issue, f: IssueFields, tr: Tr = plain): string {
  const q = `“${i.text.length > 40 ? `${i.text.slice(0, 39)}…` : i.text}”`;
  if (f.status !== undefined && f.status !== i.status) return tr('Moved {q} to {status}', { q, status: tr(STATUS_NAMES[f.status]) });
  if (f.assignee !== undefined && f.assignee !== i.assignee) return tr('Changed who does {q}', { q });
  if (f.title !== undefined) return tr('Renamed {q}', { q });
  if (f.notes !== undefined) return tr('Changed the notes of {q}', { q });
  if (f.priority !== undefined) return tr('Changed the priority of {q}', { q });
  if (f.labels !== undefined) return tr('Changed the labels of {q}', { q });
  if (f.group !== undefined) return tr('Moved {q} to another group', { q });
  if (f.due !== undefined) return tr('Changed the due date of {q}', { q });
  if (f.remind !== undefined) return tr('Changed the reminders of {q}', { q });
  if (f.order !== undefined) return tr('Moved {q}', { q });
  return tr('Changed {q}', { q });
}
