// One item model for Taskdesk's own lines in the chat: status lines (`status`), errors (`error`) and the messages
// Taskdesk sends the agent in the person's place (`user` with `by: 'system'`, "↻ Continue where you stopped"). Like a
// tool step (web/toolitem.ts) each gets `labelKey` + `labelVars` (+ `labelSubs`: a var that is itself such a line,
// translated first), so every client shows it in the person's language, an `icon` from a fixed set and a `tone`:
// - info: a plain note (a folder chosen, a rewind); folds into "Worked for …" and Hide steps hides it, like a step
// - retry: Taskdesk tries again by itself; folds and hides like info
// - warn: the person should act ("Send it again", a usage limit); never folds, Hide steps keeps it
// - danger: an error; never folds, Hide steps keeps it
// Pure: the server sets these on every such event when it is made (server/store.ts addEvent) and fills them in for old
// stored events when they are read (normalizeEvent), by matching the English text against the keys below. A text no
// key matches keeps no labelKey: the clients show its text as it came (an agent's or a provider's own words).
// Every key has German on the web (web/i18n/de/server.ts), iOS and Android; shared/items/noteitem.test.ts checks all three.
import { templateOf } from '../../web/i18n/server.ts';

export type NoteTone = 'info' | 'retry' | 'warn' | 'danger';
export type NoteIcon = 'info' | 'retry' | 'warn' | 'danger' | 'computer' | 'folder' | 'rewind' | 'lock' | 'clock' | 'fork' | 'plug';
export type NotePart = { key: string; vars?: Record<string, string>; subs?: Record<string, NotePart> };
export type NoteItem = {
  /** The English template the text matched; none: show `text` as it is. */
  labelKey?: string;
  labelVars?: Record<string, string>;
  /** Vars whose value is itself a known line or phrase: translated first, then put in. */
  labelSubs?: Record<string, NotePart>;
  icon: NoteIcon;
  tone: NoteTone;
};
/** What noteItem reads of an event. */
export type NoteLike = { kind: string; text?: string; by?: string };

export const NOTE_TONES: readonly NoteTone[] = ['info', 'retry', 'warn', 'danger'];
export const NOTE_ICONS: readonly NoteIcon[] = ['info', 'retry', 'warn', 'danger', 'computer', 'folder', 'rewind', 'lock', 'clock', 'fork', 'plug'];

type Def = [key: string, tone: NoteTone, icon: NoteIcon, displayKey?: string];

/** Status lines (server/runner.ts, server/routes/tasks.ts, server/streams.ts, server/placement.ts, server/places.ts,
 *  server/macplace.ts). */
const STATUS: Def[] = [
  // Your computer as the task's place (runner.ts waitForMac, moveToMac, failover, closing)
  ['Your computer is still not connected. This task goes on by itself when it connects, or move it: ⌘K → Run this task on….', 'warn', 'computer', 'Computer offline. Waiting for it to reconnect.'],
  ['Your computer is not connected right now (a restart, sleep or a network drop). This task goes on by itself as soon as it connects again.', 'retry', 'computer', 'Computer disconnected. Waiting to reconnect.'],
  ['Your computer is not connected right now (a restart, sleep or a network drop). This task goes on there as soon as it connects again, or on {place} if it is not back within {s} s.', 'retry', 'computer', 'Computer disconnected. Moving to {place} in {s} s if offline.'],
  ['Your computer went offline and did not come back within {s} s, so this task moved to {place} and goes on there. Files that were not committed and pushed there are not here. Move it back with ⌘K → Run this task on….', 'warn', 'computer', 'Moved to {place} (computer offline).'],
  ['This task runs on your computer {name}: {reason}. It moves back to {hub} by itself when your computer goes offline (work that is not pushed stays there), or with ⌘K › Run this task on….', 'info', 'computer', 'Runs on {name}: {reason}.'],
  ["{name} is closing the computer, but this task's session there did not end, so it stays on the computer. Stop it (X) and move it with ⌘K › Run this task on….", 'warn', 'computer'],
  ['Your computer could not take this task ({why}), so it goes on on {place}.', 'info', 'computer'],
  ['Waiting for room: {reason}. This task starts by itself as soon as the server or your computer has room (on the server after {n} min at the latest), or start it now on the server (Start now in the chat).', 'info', 'clock', 'Waiting for room: {reason}.'],
  ['Waiting for room: {reason}. This chat starts by itself as soon as the server or your computer has room (on the server after {n} min at the latest), or start it now on the server (Start now in the chat).', 'info', 'clock', 'Waiting for room: {reason}.'],
  ['Waiting for room: {reason}. This chat starts automatically when memory pressure drops. You can also choose Start now in the chat.', 'info', 'clock', 'Waiting for room: {reason}.'],
  ['Not run on your computer.', 'info', 'computer'],
  // Folders and places (places.ts prepareFolder, macplace.ts prepareMacFolder, routes/tasks.ts)
  ['Cloning {origin} into {dir} on {place}…', 'info', 'folder'],
  ['Cloning {origin} into {dir} on your computer…', 'info', 'folder'],
  ['Created the empty folder {dir} on {place} ({cwd} is not a git repository with an origin, so nothing was copied).', 'info', 'folder'],
  ['Created the empty folder {dir} on your computer (it was not there).', 'info', 'folder'],
  ['Setup on {place}: {error}', 'warn', 'warn'],
  ['Could not bring {who} Claude setup to {place}: {error}. The session runs with the last copy.', 'warn', 'warn'],
  ['Taskdesk is choosing the folder…', 'info', 'folder'],
  ['Taskdesk is choosing where this task runs…', 'info', 'computer'],
  ['Taskdesk made a new folder {dir}: {reason}.', 'info', 'folder'],
  ['Taskdesk chose the folder {dir}: {reason}.', 'info', 'folder'],
  ['Taskdesk chose {place}: {reason}.', 'info', 'computer'],
  ['Taskdesk restarted before this task started: it starts in the folder it has now.', 'info', 'folder'],
  // The session and the engine (runner.ts)
  ["Private chat: without the server's connectors ({list})", 'info', 'lock'],
  ['Incognito: the agent runs in an empty box. It knows nothing of you, your files or this server.', 'info', 'lock'],
  ['Codex compacted the conversation in its own way: it takes no instructions for what to keep, so the text after /compact was not used. Send it as a message if it still matters.', 'warn', 'warn'],
  ['Stopped after {n} model calls in one turn.', 'warn', 'warn'],
  ['Refused {tool}: {why}', 'warn', 'lock'],
  ['{provider} offered no {model} for this account. Using {replacement}.', 'info', 'info'],
  ['The agent did not get your last message ({why}). Send it again.', 'warn', 'warn'],
  ['The agent did not get your last message. Send it again.', 'warn', 'warn'],
  ['Claude Code could not go on from the rewind point; the next turn goes on from the end of the session.', 'info', 'rewind'],
  // Limits and retries (runner.ts settleTurn)
  ['{text} Switch the account or provider (⇧A) to go on.', 'warn', 'warn'],
  ['{why} Trying again in {s} s ({tries}/{max}).', 'retry', 'retry'],
  ['{provider}: {text} Trying again in {s} s ({tries}/{max}).', 'retry', 'retry'],
  ['{provider} stopped shortly after Taskdesk started. Trying again.', 'retry', 'retry'],
  ['{provider} could not finish the turn: {reason} Taskdesk goes on when another subscription has room.', 'warn', 'warn'],
  // Rewind and fork (runner.ts rewind, routes/tasks.ts fork)
  ['Rewound to before “{text}”; {code}.', 'info', 'rewind'],
  ['Restored the code to before “{text}”: {code}. The conversation stays.', 'info', 'rewind'],
  ['Rewound the Codex conversation.', 'info', 'rewind'],
  ['Rewound the Codex conversation; {code}.', 'info', 'rewind'],
  ['Forked from “{title}” before “{text}”.', 'info', 'fork'],
  // Restarts (runner.ts recover)
  ['Taskdesk restarted before this voice message reached the agent. Send it again.', 'warn', 'warn'],
  ['Taskdesk restarted while the orchestrator looked at this stop, so it waits for you.', 'warn', 'warn'],
  // Work streams and webhooks (streams.ts, routes/tasks.ts)
  ['Nothing to merge: the other task is archived or gone.', 'info', 'info'],
  ['Same work stream as “{title}”? {reason}. Taskdesk asks there whether to merge the two.', 'info', 'fork'],
  ['Started by incoming webhook “{name}”.', 'info', 'plug'],
];

/** Errors (runner.ts settleTurn): always `danger`. */
const ERRORS: Def[] = [
  ['The folder {dir} does not exist any more, so the agent cannot start there. Start a new task in another folder, or make the folder again and reply.', 'danger', 'folder'],
  ['The provider "{provider}" of this task was removed. Pick another model: ⌘⇧M (⌘K → Model…).', 'danger', 'danger'],
  ['The place "{place}" of this task was removed. Pick another one: ⌘K → Run this task on….', 'danger', 'computer'],
];

/** Taskdesk's messages to the agent in the person's place (runner.ts, routes/tasks.ts: `send(…, 'system')`).
 *  The 4th element is the concise human-facing labelKey shown in the chat while the agent still hears the full prompt. */
const SYSTEM: Def[] = [
  ['Continue where you stopped.', 'retry', 'retry'],
  ['The Taskdesk service restarted while you were working. Check where you stopped and continue.', 'retry', 'retry', 'Service restarted.'],
  ['Taskdesk can go on with a Claude account again (another account, or the limit is over). Continue where you stopped.', 'info', 'retry', 'Back on Claude.'],
  ['A Claude account has room again, so this task is back on Claude. Continue where you stopped.', 'info', 'retry', 'Back on Claude.'],
  ['The {engine} process stopped unexpectedly. Check where you stopped and continue.', 'retry', 'retry', '{engine} restarted.'],
  ['{provider} stopped shortly after Taskdesk started. Check where you stopped and continue.', 'retry', 'retry', '{provider} restarted.'],
  ['The {provider} request failed for a short time (in-flight credits). Continue where you stopped.', 'retry', 'retry', 'Retried {provider}.'],
  ['The Claude account was switched after a problem with the account. Continue where you stopped.', 'info', 'retry', 'Switched account.'],
  ['The Claude account was switched after the usage limit. Continue where you stopped.', 'info', 'retry', 'Switched account.'],
  ['The Claude account was switched. Continue where you stopped.', 'info', 'retry', 'Switched account.'],
  ['The provider was switched after the usage limit. Continue where you stopped.', 'info', 'retry', 'Switched provider.'],
  ['{from} ran out of quota ({why}). This chat is back on {to}. Continue where you stopped.', 'info', 'retry', 'Back on {to}.'],
  ['{from} ran out of quota ({why}). Taskdesk moved this task to {to}. Continue where you stopped.', 'info', 'retry', 'Moved to {to}.'],
  ['{from} is signed out ({why}). Taskdesk moved this task to {to}. Continue where you stopped.', 'info', 'retry', 'Moved to {to}.'],
  ['{name} moved this task to {model} after the usage limit. Continue where you stopped.', 'info', 'retry', 'Moved to {model}.'],
  ['{name} moved this task to {model}. Continue where you stopped.', 'info', 'retry', 'Moved to {model}.'],
  ['{to} has room while {from} is at its usage limit. Taskdesk moved this task to {to}. Continue where you stopped.', 'info', 'retry', 'Moved to {to}.'],
  ['{to} is connected now. Taskdesk moved this task to {to}. Continue where you stopped.', 'info', 'retry', 'Moved to {to}.'],
  ['{to} is ready. Continue where you stopped and check which actions already completed.', 'info', 'retry', '{to} ready.'],
  ['{name} has room again, so this task is back on it. Continue where you stopped.', 'info', 'retry', 'Back on {name}.'],
  ['Your computer went offline, so this task moved to {place}. Files that were not committed and pushed there are not here. Check where you stopped and continue.', 'info', 'computer', 'Moved to {place} (computer offline).'],
  ['Your computer was not connected for a moment (a restart, sleep or a network drop), so the session there stopped. Check where you stopped and continue.', 'retry', 'computer', 'Reconnected to your computer.'],
  ['You are now on {place}. Continue the task where you stopped.', 'info', 'computer', 'Now on {place}.'],
  ['{name} archived this task by mistake and took it back; that stopped you. Check where you stopped and continue.', 'info', 'retry', 'Reopened by {name}.'],
];

/** Phrases that fill a var of a line above (a wait's reason, a limit's text): translated as a part of it. */
export const NOTE_PARTS = ['the server is busy', 'the server is under high memory pressure', 'the server has room', 'you prefer your computer and it has room', 'usage limit', 'the code stays as it is', 'no file changed since then'] as const;
/** Templates that fill a var of a line above (what a rewind did to the code). */
const PART_DEFS: Def[] = [
  ['restored {n} files (+{added} −{removed})', 'info', 'rewind'],
  ['restored 1 file (+{added} −{removed})', 'info', 'rewind'],
  ['The {engine} session of this task is gone; Taskdesk starts a new one with the conversation so far.', 'retry', 'retry'],
];

const ALL_DEFS: readonly Def[] = [...STATUS, ...ERRORS, ...SYSTEM, ...PART_DEFS];

/** Every key a note can display (each needs German on the web, iOS and Android). */
export const NOTE_KEYS: readonly string[] = [...new Set(ALL_DEFS.map((d) => d[3] ?? d[0]))];
/** Every matched prompt template and its concise display key (for tests). */
export const NOTE_TEMPLATES: readonly { prompt: string; display: string }[] = ALL_DEFS.map((d) => ({ prompt: d[0], display: d[3] ?? d[0] }));

const DEF_BY_KEY = new Map<string, Def>();
for (const d of ALL_DEFS) {
  DEF_BY_KEY.set(d[0], d);
  if (d[3] && !DEF_BY_KEY.has(d[3])) DEF_BY_KEY.set(d[3], [d[3], d[1], d[2]]);
}

/** Placeholders referenced in a template key. */
function keyPlaceholders(key: string): Set<string> {
  return new Set([...key.matchAll(/\{(\w+)\}/g)].map((m) => m[1]));
}

/** Keep only vars/subs referenced by `key`. */
export function pickNoteVars<T>(key: string, map: Record<string, T> | undefined): Record<string, T> | undefined {
  if (!map) return undefined;
  const need = keyPlaceholders(key);
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(map)) if (need.has(k)) out[k] = v;
  return Object.keys(out).length ? out : undefined;
}

/** Direct tone, icon and optional concise display key lookup for a known note key (no English-match regex). Null for an unknown key. */
export function noteDef(labelKey: string): { tone: NoteTone; icon: NoteIcon; displayKey?: string } | null {
  const d = DEF_BY_KEY.get(labelKey);
  if (!d) return null;
  return d[3] && d[3] !== labelKey ? { tone: d[1], icon: d[2], displayKey: d[3] } : { tone: d[1], icon: d[2] };
}

/** Render an English template with `{name}` placeholders (used when building a note directly from a key). */
function fillEnglish(key: string, vars?: Record<string, string>, subs?: Record<string, NotePart>): string {
  const all: Record<string, string> = { ...(vars ?? {}) };
  for (const [k, sub] of Object.entries(subs ?? {})) all[k] = fillEnglish(sub.key, sub.vars, sub.subs);
  return key.replace(/\{(\w+)\}/g, (m, k: string) => (Object.hasOwn(all, k) ? all[k] : m));
}

/** Build a status, error or system note directly from its key and vars (no English-match backfill needed). */
export function noteByKey(
  labelKey: string,
  labelVars?: Record<string, string>,
  opts: { kind?: 'status' | 'error' | 'user'; labelSubs?: Record<string, NotePart>; tone?: NoteTone; icon?: NoteIcon } = {},
): { text: string; labelKey: string; labelVars?: Record<string, string>; labelSubs?: Record<string, NotePart>; tone: NoteTone; icon: NoteIcon } {
  const def = noteDef(labelKey);
  const isErr = opts.kind === 'error';
  const tone: NoteTone = opts.tone ?? (isErr ? 'danger' : def?.tone ?? 'info');
  const rawIcon: NoteIcon = opts.icon ?? def?.icon ?? (isErr ? 'danger' : opts.kind === 'user' ? 'retry' : 'info');
  const icon: NoteIcon = isErr && rawIcon === 'warn' ? 'danger' : rawIcon;
  const text = fillEnglish(labelKey, labelVars, opts.labelSubs);
  const shownKey = def?.displayKey ?? labelKey;
  const shownVars = def?.displayKey ? pickNoteVars(shownKey, labelVars) : labelVars;
  const shownSubs = def?.displayKey ? pickNoteVars(shownKey, opts.labelSubs) : opts.labelSubs;
  return {
    text,
    labelKey: shownKey,
    ...(shownVars && Object.keys(shownVars).length ? { labelVars: shownVars } : {}),
    ...(shownSubs && Object.keys(shownSubs).length ? { labelSubs: shownSubs } : {}),
    tone,
    icon,
  };
}

/** The vars whose value may itself be a line or phrase of this table. */
const DEEP = new Set(['reason', 'why', 'text', 'error', 'code']);
/** Longest text matched (a status line is at most a few hundred characters; an error can be long, its start is kept). */
const MAX_TEXT = 4000;

type Compiled = { def: Def; re: RegExp; names: string[] };
const flexTask = (src: string) =>
  src.replace(/\btasks\b/g, '(?:tasks|chats)').replace(/\btask\b/g, '(?:task|chat)').replace(/\bTask\b/g, '(?:Task|Chat)');
const compile = (defs: Def[]): Compiled[] =>
  defs
    .map((def) => {
      const t = templateOf(def[0]);
      const src = t ? t.re.source : `^${def[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;
      return { def, re: new RegExp(flexTask(src)), names: t ? t.names : [] };
    })
    // The most fixed text first: "{provider}: {text} Trying again…" before "{why} Trying again…".
    .sort((a, b) => b.def[0].replace(/\{\w+\}/g, '').length - a.def[0].replace(/\{\w+\}/g, '').length);
let tables: { status: Compiled[]; error: Compiled[]; system: Compiled[]; all: Compiled[] } | null = null;
function compiled() {
  if (!tables) tables = { status: compile([...STATUS, ...ERRORS]), error: compile([...ERRORS, ...STATUS]), system: compile(SYSTEM), all: compile([...STATUS, ...ERRORS, ...SYSTEM, ...PART_DEFS]) };
  return tables;
}
const PARTS = new Set<string>(NOTE_PARTS);

/** A text as a part: an exact phrase, else a line of the table, else null. */
function partOf(text: string, list: Compiled[], depth: number): NotePart | null {
  if (PARTS.has(text)) return { key: text };
  const m = match(text, list, depth);
  return m ? { key: m.def[0], ...(m.vars ? { vars: m.vars } : {}), ...(m.subs ? { subs: m.subs } : {}) } : null;
}

function match(text: string, list: Compiled[], depth: number): { def: Def; vars?: Record<string, string>; subs?: Record<string, NotePart> } | null {
  for (const c of list) {
    const m = c.re.exec(text);
    if (!m) continue;
    if (!c.names.length) return { def: c.def };
    const vars: Record<string, string> = {};
    let subs: Record<string, NotePart> | undefined;
    c.names.forEach((n, i) => {
      const v = m[i + 1];
      vars[n] = v;
      // A quoted part ("Rewound to before “{text}”") is the person's own words: never translated.
      if (depth < 2 && DEEP.has(n) && !c.def[0].includes(`“{${n}}”`)) {
        // A sentence inside a sentence keeps its own end: "… is gone; Taskdesk starts a new one…." then " Trying again".
        const p = partOf(v, compiled().all, depth + 1);
        if (p) (subs ??= {})[n] = p;
      }
    });
    return { def: c.def, vars, ...(subs ? { subs } : {}) };
  }
  return null;
}

/** The item of a status line, an error or a message Taskdesk sent in the person's place. Never throws. */
export function noteItem(ev: NoteLike): NoteItem {
  const kind = ev.kind === 'error' ? 'error' : ev.kind === 'user' ? 'system' : 'status';
  const base: NoteItem = kind === 'error' ? { icon: 'danger', tone: 'danger' } : kind === 'system' ? { icon: 'retry', tone: 'info' } : { icon: 'info', tone: 'info' };
  // A message in the person's place shows its first line only (the rest is for the agent: cards still open, …).
  const whole = typeof ev.text === 'string' ? ev.text.trim() : '';
  const text = kind === 'system' ? whole.split('\n')[0].trim() : whole;
  if (!text || text.length > MAX_TEXT) return base;
  let m: ReturnType<typeof match> = null;
  try {
    m = match(text, compiled()[kind], 0);
  } catch {
    m = null;
  }
  if (!m) return base;
  const labelKey = m.def[3] ?? m.def[0];
  const labelVars = m.def[3] ? pickNoteVars(labelKey, m.vars) : m.vars;
  const labelSubs = m.def[3] ? pickNoteVars(labelKey, m.subs) : m.subs;
  return {
    labelKey,
    ...(labelVars ? { labelVars } : {}),
    ...(labelSubs ? { labelSubs } : {}),
    icon: kind === 'error' && m.def[2] === 'warn' ? 'danger' : m.def[2],
    tone: kind === 'error' ? 'danger' : m.def[1],
  };
}

/** Whether a note must stay in sight (a warning or an error), also where quiet lines and steps fold or hide. */
export const noteStays = (tone: string | undefined | null) => tone === 'warn' || tone === 'danger';

type Tr = (key: string, vars?: Record<string, string>) => string;

/** A part in the person's language: its subs first, then its key with all vars. */
export function partText(p: NotePart, tr: Tr): string {
  const vars: Record<string, string> = { ...(p.vars ?? {}) };
  for (const [k, sub] of Object.entries(p.subs ?? {})) vars[k] = partText(sub, tr);
  return tr(p.key, vars);
}

/** The line a client shows: the key in the person's language, else the text as it came. */
export function noteText(ev: Partial<NoteItem> & { text?: string }, tr: Tr): string {
  if (!ev.labelKey) return ev.text ?? '';
  return partText({ key: ev.labelKey, vars: ev.labelVars, subs: ev.labelSubs }, tr);
}
