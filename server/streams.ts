// Work streams: each task is one work stream of its person. Taskdesk keeps them few and clear without an overview
// session. Two tasks of a person that are really one work stream (both change files on the same feature branch of a
// repository, around the same time) get one "Merge?" card; a task that holds meaningfully different work can propose
// a split ("Split?" card, the `propose_split` tool). Nothing happens without the person's click: Merge hands one
// task's state over to the other and archives it (nothing is lost), Split starts a new task with a brief. "Keep
// separate" / "Keep together" is remembered, so the same card never comes back.
//
// What is no reason to merge: the same file changed on two branches (parallel work in worktrees; git merges it, and
// hub files like App.tsx are in almost every change), and edits on the trunk (main, master, the origin's default
// branch), which many unrelated tasks make. A merge card whose pair no longer meets the rule closes by itself.
import { activity, refOf } from './activity.ts';
import fs from 'node:fs';
import path from 'node:path';
import { EDIT_TOOLS, type GitPlace, gitOf, isTrunk } from './gitplace.ts';
import { type ChatEvent, type Proposal, type Task, DATA_DIR, addEvent, askEvents, eventsRev, getEvents, getTask, isHiddenTask, lastEventAt, listTasks, patchEvent, updateTask } from './store.ts';
import { isMultiplayer, listPeople } from './people.ts';
import { getSettings } from './settings.ts';
import { computerWord } from './macchannel.ts';

/** One line of text (markdown marks and line breaks out), at most `max` characters. */
export function oneLine(text: string | undefined, max = 160): string {
  const line = (text ?? '')
    .split('\n')
    .map((l) => l.replace(/^[#>*\-\s]+/, '').replace(/[*_`]/g, '').trim())
    .find(Boolean) ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

// ---- Where a task works (pure, tested) ----

export { type GitPlace, gitOf } from './gitplace.ts';

/** A file a task changed: its repository, the branch of the checkout it changed it in (`trunk` when that is the
 *  repository's trunk), its path in the repository, and when it last changed it. */
export type Edit = { repo: string; branch: string | null; trunk?: true; file: string; at: number };
export type WorkInfo = { id: string; title: string; edits: Edit[] };
export type Conflict = { a: string; b: string; reason: string; files: string[] };

/** The files a task changed (from its chat), each in its git checkout, so two worktrees of one repository match. The
 *  branch is the one of the edit, not the checkout's current one: a shared checkout switched later is no collision. */
export function workInfo(t: Pick<Task, 'id' | 'title' | 'cwd'>, events: ChatEvent[] = getEvents(t.id), git: (dir: string) => GitPlace | null = gitOf, trunk: (repo: string, branch: string | null) => boolean = isTrunk): WorkInfo {
  const seen = new Map<string, Edit>();
  const edits: Edit[] = [];
  const places = new Map<string, GitPlace | null>();
  for (const e of events.slice(-400)) {
    if (e.kind !== 'tool' || !e.file || !EDIT_TOOLS.has(e.name)) continue;
    const abs = path.resolve(t.cwd, e.file);
    const dir = path.dirname(abs);
    if (!places.has(dir)) places.set(dir, git(dir));
    const g = places.get(dir);
    if (!g) continue;
    const file = path.relative(g.root, abs);
    // The branch the checkout was on at the edit (store.ts stamps it). An edit from before the stamp has no branch: the
    // checkout's branch now may belong to another task that switched a shared checkout, so it matches by file only.
    const branch = e.branch ?? null;
    const key = `${g.repo}\0${branch}\0${file}`;
    const known = seen.get(key);
    if (known) {
      known.at = Math.max(known.at, e.at);
      continue;
    }
    const edit: Edit = { repo: g.repo, branch, file, at: e.at };
    if (trunk(g.repo, branch)) edit.trunk = true;
    seen.set(key, edit);
    edits.push(edit);
  }
  return { id: t.id, title: t.title, edits };
}

/** Two tasks' work on one branch counts as one stream only when their edits there are this close in time (ms): a
 *  branch reused weeks later is new work. */
export const BRANCH_WINDOW = 3 * 86_400_000;

/** Pairs of tasks that are one work stream: both changed files on the same branch of a repository (not its trunk, not
 *  a detached checkout), within BRANCH_WINDOW of each other. The same file on two branches is no collision. */
export function findConflicts(list: WorkInfo[]): Conflict[] {
  const out: Conflict[] = [];
  const onBranch = (w: WorkInfo) => {
    const m = new Map<string, { branch: string; at: number; files: Set<string> }>();
    for (const e of w.edits) {
      if (!e.branch || e.trunk) continue;
      const key = `${e.repo}\0${e.branch}`;
      const b = m.get(key) ?? { branch: e.branch, at: 0, files: new Set<string>() };
      b.at = Math.max(b.at, e.at);
      b.files.add(e.file);
      m.set(key, b);
    }
    return m;
  };
  const branches = list.map(onBranch);
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      for (const [key, a] of branches[i]) {
        const b = branches[j].get(key);
        if (!b || Math.abs(a.at - b.at) > BRANCH_WINDOW) continue;
        const files = [...a.files].filter((f) => b.files.has(f)).sort();
        const reason = `both change files on the branch ${a.branch}${files.length ? ` (${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''})` : ''}`;
        out.push({ a: list[i].id, b: list[j].id, reason, files });
        break;
      }
    }
  }
  return out;
}

/**
 * The conflicts between main tasks. A side chat is a chat of its main task (a tab, in the same folder, on the same
 * branch), so it is one work stream with it: `mainOf` names the main task of each task (a side chat whose main task is
 * not among the person's open tasks stands for itself). A task and its own side chats, or two side chats of one task,
 * are never a pair. One conflict per pair, the first.
 */
export function onMainTasks(conflicts: Conflict[], mainOf: (id: string) => string): Conflict[] {
  const out: Conflict[] = [];
  const seen = new Set<string>();
  for (const c of conflicts) {
    const a = mainOf(c.a);
    const b = mainOf(c.b);
    if (a === b || seen.has(pairKey(a, b))) continue;
    seen.add(pairKey(a, b));
    out.push({ ...c, a, b });
  }
  return out;
}

/** `mainOf` for a person's open tasks: a side chat's main task while that one is open too, else the task itself. */
export function mainsOf(open: Pick<Task, 'id' | 'sideOf'>[]): (id: string) => string {
  const byId = new Map(open.map((t) => [t.id, t]));
  return (id) => {
    const main = byId.get(id)?.sideOf;
    return main && byId.has(main) ? main : id;
  };
}

// ---- What the person decided (data/streams.json) ----

type State = {
  /** Pairs the person keeps separate ("a:b", sorted). */
  kept: string[];
  /** Split parts the person keeps together, per task (lower-case titles). */
  together: Record<string, string[]>;
  /** When a pair last got a merge card. */
  proposed: Record<string, number>;
};

const STATE_FILE = () => path.join(DATA_DIR, 'streams.json');
let state: State | null = null;

function load(): State {
  if (state) return state;
  try {
    const s = JSON.parse(fs.readFileSync(STATE_FILE(), 'utf8')) as Partial<State>;
    state = { kept: s.kept ?? [], together: s.together ?? {}, proposed: s.proposed ?? {} };
  } catch {
    state = { kept: [], together: {}, proposed: {} };
  }
  return state;
}

function save() {
  const tmp = `${STATE_FILE()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(load(), null, 1));
  fs.renameSync(tmp, STATE_FILE());
}

export const pairKey = (a: string, b: string) => [a, b].sort().join(':');

// ---- Merge proposals ----

/** A pair gets a new card at most this often (ms), when the person neither merged nor kept it. */
const PAIR_AGAIN = 24 * 3600_000;
/** At most one new merge card per person in this time (ms): no stream of cards. */
const PERSON_GAP = 10 * 60_000;
const lastCard = new Map<string, number>();

type AskEv = Extract<ChatEvent, { kind: 'ask' }>;
// The task's question cards only (store.ts askEvents): the check runs every minute over every task, and reading each
// task's whole chat for it kept every chat in memory.
const openProposals = (taskId: string) => askEvents(taskId).filter((e): e is AskEv => e.kind === 'ask' && !e.hidden && !e.answered && !!e.proposal);

/** The tasks the check must look at: those that work (only a pair with one of them gets a card), those whose newest
 *  event is late enough for an edit in BRANCH_WINDOW of one of theirs, and both tasks of every open merge card
 *  (whether it still holds). No other pair could get a card or close one (findConflicts looks at pairs one by one),
 *  so the check skips reading those tasks' chats. `info(t, false)` may answer null (not read this time, see
 *  FRESH_PER_CHECK); the working tasks and both tasks of an open card are always read (`must`). In the order of `mine`. */
/** Each task's WorkInfo while its chat did not change (no new event, no patch; same folder and title), at most
 *  INFO_KEEP (store.ts eventsRev): a working task's old edits put most tasks in its window, and reading their chats again every minute
 *  was the check's whole cost (and kept them in memory). After INFO_KEEP it is read again (a checkout's default branch
 *  or worktree may have changed). */
const infoCache = new Map<string, { key: string; at: number; info: WorkInfo }>();
const INFO_KEEP = 3600_000;
/** At most this many other tasks' chats are read in one check (the rest in the next ones): after a start every task's
 *  WorkInfo is new, and reading them all in one go held the service for half a second. A pair seen a minute later only
 *  gets its card a minute later. */
const FRESH_PER_CHECK = 40;
const infoKey = (t: Pick<Task, 'id' | 'title' | 'cwd'>) => `${eventsRev(t.id)}|${t.cwd}|${t.title}`;
export const hasWorkInfo = (t: Pick<Task, 'id' | 'title' | 'cwd'>, now: number) => {
  const have = infoCache.get(t.id);
  return !!have && have.key === infoKey(t) && now - have.at < INFO_KEEP;
};
export function cachedWorkInfo(t: Pick<Task, 'id' | 'title' | 'cwd'>, now: number, make: () => WorkInfo): WorkInfo {
  const key = infoKey(t);
  const have = infoCache.get(t.id);
  if (have && have.key === key && now - have.at < INFO_KEEP) return have.info;
  const info = make();
  infoCache.set(t.id, { key, at: now, info });
  return info;
}

export function candidates(mine: Task[], info: (t: Task, must: boolean) => WorkInfo | null, last: (id: string) => number, proposals: (id: string) => AskEv[]): WorkInfo[] {
  const infos = new Map<string, WorkInfo | null>(mine.filter((t) => t.busy || t.status === 'working').map((t) => [t.id, info(t, true)]));
  let first = Infinity;
  for (const w of infos.values()) for (const e of w?.edits ?? []) if (e.branch && !e.trunk) first = Math.min(first, e.at);
  const ids = new Set(mine.map((t) => t.id));
  const keep = new Set<string>();
  for (const t of mine) {
    for (const p of proposals(t.id)) {
      if (p.proposal?.kind !== 'merge') continue;
      keep.add(t.id);
      if (ids.has(p.proposal.other)) keep.add(p.proposal.other);
    }
  }
  const out: WorkInfo[] = [];
  for (const t of mine) {
    const w = infos.get(t.id) ?? (keep.has(t.id) ? info(t, true) : first < Infinity && last(t.id) >= first - BRANCH_WINDOW ? info(t, false) : null);
    if (w) out.push(w);
  }
  return out;
}

/** The card in the newer task, a short note in the older one. */
export function proposeMerge(newer: Task, older: Task, reason: string, now = Date.now()) {
  const proposal: Proposal = { kind: 'merge', other: older.id };
  addEvent(newer.id, {
    kind: 'ask',
    question: `Merge with “${older.title}”?`,
    context: `This chat and “${older.title}” look like one work stream: ${reason}. **Merge**: this chat hands its state (goal, what is done, what is open, branch) over to “${older.title}” and is archived; nothing is lost. **Keep separate**: Taskdesk does not ask again for these two.`,
    options: [
      { label: 'Merge', reply: 'merge' },
      { label: 'Keep separate', reply: 'keep' },
    ],
    links: [],
    commands: [],
    proposal,
  });
  addEvent(older.id, { kind: 'status', text: `Same work stream as “${newer.title}”? ${reason[0].toUpperCase()}${reason.slice(1)}. Taskdesk asks there whether to merge the two.` });
  const s = load();
  s.proposed[pairKey(newer.id, older.id)] = now;
  save();
}

/** Why a merge card closes by itself when its pair no longer meets the rule. */
export const STALE_MERGE = 'Taskdesk no longer sees these two as one work stream';

/** Collisions among each person's tasks that are not archived, while at least one of the two works. Open merge cards
 *  whose pair is no longer one work stream (an older rule made them, the other task is gone) close. */
export function checkCollisions(now = Date.now()): number {
  const s = load();
  // One check reads each folder's checkout and each repository's default branch once, not once per task and edit.
  const places = new Map<string, GitPlace | null>();
  const git = (dir: string) => {
    if (!places.has(dir)) places.set(dir, gitOf(dir));
    return places.get(dir) ?? null;
  };
  const trunks = new Map<string, boolean>();
  const trunk = (repo: string, branch: string | null) => {
    const key = `${repo}\0${branch}`;
    if (!trunks.has(key)) trunks.set(key, isTrunk(repo, branch));
    return trunks.get(key) ?? false;
  };
  const people: (string | null)[] = isMultiplayer() ? listPeople().map((p) => p.id) : [null];
  let made = 0;
  for (const [id, e] of infoCache) if (now - e.at >= INFO_KEEP) infoCache.delete(id); // deleted or archived tasks too
  for (const person of people) {
    // The WhatsApp chat is never merged: Merge would archive the chat.
    const mine = listTasks().filter((t) => t.status !== 'archived' && !t.incognito && !isHiddenTask(t) && (person ? t.owner === person : true));
    let fresh = FRESH_PER_CHECK;
    const info = (t: Task, must: boolean) => (must || hasWorkInfo(t, now) || fresh-- > 0 ? cachedWorkInfo(t, now, () => workInfo(t, undefined, git, trunk)) : null);
    // A side chat counts for its main task (onMainTasks): never a card for a task and its own side chat.
    const mainOf = mainsOf(mine);
    const conflicts = mine.length < 2 ? [] : onMainTasks(findConflicts(candidates(mine, info, lastEventAt, openProposals)), mainOf);
    const live = new Set(conflicts.map((c) => pairKey(c.a, c.b)));
    for (const t of mine) {
      for (const p of openProposals(t.id)) {
        if (p.proposal?.kind === 'merge' && !live.has(pairKey(t.id, p.proposal.other))) patchEvent(t.id, p.id, { answered: true, closed: STALE_MERGE });
      }
    }
    if (now - (lastCard.get(person ?? '') ?? -Infinity) < PERSON_GAP) continue;
    const byId = new Map(mine.map((t) => [t.id, t]));
    // A task works while it or one of its side chats works.
    const works = (id: string) => mine.some((t) => mainOf(t.id) === id && (t.busy || t.status === 'working'));
    for (const c of conflicts) {
      const a = byId.get(c.a)!;
      const b = byId.get(c.b)!;
      if (!works(a.id) && !works(b.id)) continue;
      const key = pairKey(a.id, b.id);
      if (s.kept.includes(key)) continue;
      if (now - (s.proposed[key] ?? -Infinity) < PAIR_AGAIN) continue;
      if ([a, b].some((t) => openProposals(t.id).some((p) => p.proposal?.kind === 'merge'))) continue;
      const [older, newer] = a.createdAt <= b.createdAt ? [a, b] : [b, a];
      proposeMerge(newer, older, c.reason, now);
      lastCard.set(person ?? '', now);
      made++;
      break;
    }
  }
  return made;
}

/** What the other task needs to take a task over: goal, what is done, what is open, where it works. Concise. */
export function handover(t: Task, events: ChatEvent[] = getEvents(t.id)): string {
  const lines = [`Goal: ${oneLine(t.brief || t.prompt, 400)}`];
  if (t.brief && oneLine(t.prompt, 400) !== oneLine(t.brief, 400)) lines.push(`Asked for: ${oneLine(t.prompt, 400)}`);
  const done = [...events].reverse().find((e): e is Extract<ChatEvent, { kind: 'done' }> => e.kind === 'done');
  if (done) lines.push(`Done: ${oneLine(done.summary, 500)}`);
  const last = [...events].reverse().find((e) => e.kind === 'assistant' && e.text.trim());
  if (last?.kind === 'assistant' && (!done || last.at > done.at)) lines.push(`Last state: ${oneLine(last.text, 400)}`);
  const open = events.filter((e): e is AskEv => e.kind === 'ask' && !e.answered && !e.proposal).map((e) => oneLine(e.question, 200));
  if (open.length) lines.push(`Open questions to the person: ${open.join(' | ')}`);
  const todos = done?.todos?.filter((x) => !x.done).map((x) => x.text) ?? [];
  if (todos.length) lines.push(`Open to-dos of the person: ${todos.join(' | ')}`);
  const g = gitOf(t.cwd);
  lines.push(`Folder: ${t.cwd}${g?.branch ? ` (branch ${g.branch})` : ''}`);
  const edits = workInfo(t, events).edits;
  if (edits.length) {
    const branches = [...new Set(edits.map((e) => e.branch).filter(Boolean))];
    const files = [...new Set(edits.map((e) => e.file))];
    lines.push(`Changed${branches.length ? ` on ${branches.join(', ')}` : ''}: ${files.slice(0, 12).join(', ')}${files.length > 12 ? ` and ${files.length - 12} more` : ''}`);
  }
  const links = done?.links?.slice(0, 6).map((l) => `${l.label} ${l.url}`) ?? [];
  if (links.length) lines.push(`Links: ${links.join(' | ')}`);
  return lines.map((l) => `- ${l}`).join('\n');
}

/** The message the surviving task gets. `unread`: the messages the other task's agent had not read yet. */
export function mergeMessage(gone: Task, survivor: Task, events?: ChatEvent[], unread: string[] = []): string {
  const waiting = unread.length ? `\n\nThese messages were still waiting there; no agent has read them yet:\n\n${unread.join('\n\n')}` : '';
  return `[Taskdesk: the person merged the chat “${gone.title}” (${gone.id}) into this one; that chat is archived. Its state:\n${handover(gone, events)}\nYou own both work streams now. Check the branch and files above before you go on, finish its open work as part of yours, and ask the person if the two goals conflict.]${waiting}`;
}

// ---- Split proposals ----

/** Shows the "Split?" card, or says why not. Returns the text for the agent.
 *  No rate limit: a plan can have several parts, each its own card at once. */
export function proposeSplit(task: Task, p: { title: string; brief: string; reason: string }): { ok: boolean; text: string } {
  const title = p.title.trim();
  const key = title.toLowerCase();
  if (getSettings(task.owner ?? null).sameTask) return { ok: false, text: `Not shown: the person keeps follow-ups in the same chat (their setting). Do “${title}” here.` };
  if ((load().together[task.id] ?? []).includes(key)) return { ok: false, text: `Not shown: the person keeps “${title}” in this chat. Do it here.` };
  if (openProposals(task.id).some((x) => x.proposal?.kind === 'split' && x.proposal.title.toLowerCase() === key)) return { ok: false, text: `Not shown: the card for “${title}” is still open. Wait for the person, do not ask again.` };
  addEvent(task.id, {
    kind: 'ask',
    question: `Split “${title}” into its own chat?`,
    context: `${p.reason.trim()}\n\nThe new chat's brief: ${p.brief.trim()}\n\n**Split**: Taskdesk starts that chat in the same folder; this chat leaves that part to it. **Keep together**: it stays here.`,
    options: [
      { label: 'Split', reply: 'split' },
      { label: 'Keep together', reply: 'together' },
    ],
    links: [],
    commands: [],
    proposal: { kind: 'split', title, brief: p.brief.trim() },
  });
  return { ok: true, text: `Shown to the person. Until they click Split, “${title}” stays your work: go on with the rest and do not start it elsewhere.` };
}

// ---- Move to the person's Mac ----

/** An agent asked to move its task to the person's Mac (use_place): a card with Move / Stay; only the owner answers. */
export function proposeMacMove(task: Task, macName: string): { ok: boolean; text: string } {
  if (openProposals(task.id).some((x) => x.proposal?.kind === 'move')) return { ok: false, text: 'Not shown: a card to move this chat to the Mac is still open. Wait for the person, do not ask again.' };
  const cw = computerWord(task.owner ?? null);
  addEvent(task.id, {
    kind: 'ask',
    question: `Move this chat to your ${cw} ${macName}?`,
    context: `The agent wants to go on on ${macName}: its session then runs there, with that ${cw}'s files, apps, Chrome and your Claude setup. Uncommitted work on the server stays behind.\n\n**Move**: from the next step on it runs on your ${cw} (while Taskdesk there is connected). **Stay here**: it goes on on the server.`,
    options: [
      { label: `Move to my ${cw}`, reply: 'move' },
      { label: `Always run on my ${cw}`, reply: 'move-always', description: `Move it, and from now on your agents' commands for your ${cw} and moves to it run without asking (⇧D to switch off)` },
      { label: 'Stay here', reply: 'stay' },
    ],
    links: [],
    commands: [],
    proposal: { kind: 'move', place: 'my-mac' },
  });
  return { ok: true, text: `Asked the person on a card whether this chat may move to ${macName}. End your turn now without ask_user or report_done: when they allow it, Taskdesk goes on there with this chat. Commit and push what the next session needs first.` };
}

/** "Keep together": the card is answered and the part is remembered for this task. */
export function keepTogether(task: Task, ask: AskEv) {
  if (ask.proposal?.kind !== 'split') return;
  const s = load();
  const list = (s.together[task.id] ??= []);
  const key = ask.proposal.title.toLowerCase();
  if (!list.includes(key)) list.push(key);
  save();
  patchEvent(task.id, ask.id, { answered: true });
  activity(task.id, 'kept', `Kept “${ask.proposal.title}” in this chat (no split)`);
}

/** "Keep separate": the card is answered and the pair never gets a merge card again. */
export function keepSeparate(task: Task, ask: AskEv) {
  if (ask.proposal?.kind !== 'merge') return;
  const s = load();
  const key = pairKey(task.id, ask.proposal.other);
  if (!s.kept.includes(key)) s.kept.push(key);
  save();
  patchEvent(task.id, ask.id, { answered: true });
  activity(task.id, 'kept', 'Kept separate from', { ref: refOf(ask.proposal.other) });
}

let started = false;
/** Startup: the collision check every minute. */
export function startStreams() {
  if (started) return;
  started = true;
  setInterval(() => {
    try {
      checkCollisions();
    } catch (err) {
      console.error('[streams] collision check failed:', err);
    }
  }, 60_000).unref();
}

/** For tests: forget what is in memory (the file stays). */
export function resetStreams() {
  state = null;
  lastCard.clear();
  infoCache.clear();
}
