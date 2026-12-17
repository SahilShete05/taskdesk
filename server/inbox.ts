// EXPERIMENTAL BETA — NOT READY TO USE:
// The Inbox is an experimental beta feature and is NOT ready for general use. It is hidden by default for new users
// and gated behind an explicit opt-in setting in Settings › App › Advanced (web/features.ts).
//
// The Inbox (docs/inbox.md): every message other people send the person, from every channel they connect, in one list,
// worked with an agent per conversation. Taskdesk reads the channels itself, in code (server/inboxsync.ts with the kit's
// lib/inboxsync.mjs: Gmail and Slack through the person's own connectors, every 2 minutes, no agent, no model call) and
// writes the threads here (`upsertThread`): the whole history as far as it reads it, a state (Needs you, Draft ready,
// Handled, FYI). Each conversation then has its own agent session that researches it and writes the reply draft. The
// person reads a thread in the Inbox page, edits the draft and presses Send; Taskdesk then tells that session to send
// exactly that text (`requestSend`), and it reports back (`markSent`).
//
// Writing style per channel: people write differently in mail and in Slack. When a channel is added (`addSource`),
// the agent is asked to study the person's own sent messages there and to save a style profile (`setStyle`); every
// draft for that channel follows it (inboxThreadNote in prompts.ts). The person can read and edit the profile, and study again.
//
// One file per person: <data>/inbox.json (single-user) or <data>/people/<id>/inbox.json. The pure rules (states,
// order, groups, the profile's sections) are in web/inbox-rules.ts, shared with the page.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DATA_DIR, broadcast } from './store.ts';
import { setAside } from './setaside.ts';
import { AUTO_DEFAULT, cleanLevel, cleanState, keptThreads, lastOther, MAX_MESSAGES, MAX_THREADS, type AutoDraft, type InboxData, type InboxMessage, type InboxSource, type InboxThread, type SourceSync, type ThreadState } from '../web/inbox-rules.ts';
import { searchParticipants } from '../web/inboxsearch.ts';

export type { InboxData, InboxMessage, InboxSource, InboxThread } from '../web/inbox-rules.ts';

const fileOf = (person: string | null) => (person ? path.join(DATA_DIR, 'people', person, 'inbox.json') : path.join(DATA_DIR, 'inbox.json'));
const cache = new Map<string, InboxData>();
const key = (person: string | null) => person ?? '';

/** For tests: forget what was read. */
export function resetInboxCache() {
  cache.clear();
}

export function readInbox(person: string | null): InboxData {
  const k = key(person);
  const hit = cache.get(k);
  if (hit) return hit;
  let data: InboxData = { v: 2, sources: [], threads: [], auto: { ...AUTO_DEFAULT } };
  try {
    const raw = JSON.parse(fs.readFileSync(fileOf(person), 'utf8')) as Partial<InboxData>;
    data = { v: raw.v, agent: typeof raw.agent === 'string' ? raw.agent : undefined, ...(typeof raw.manager === 'string' ? { manager: raw.manager } : {}), ...(Array.isArray(raw.managerBatch) ? { managerBatch: raw.managerBatch.filter((x): x is string => typeof x === 'string') } : {}), ...(typeof raw.rules === 'string' && raw.rules.trim() ? { rules: raw.rules } : {}), sources: Array.isArray(raw.sources) ? raw.sources : [], threads: Array.isArray(raw.threads) ? raw.threads : [], auto: raw.auto && typeof raw.auto === 'object' ? raw.auto : { on: true } };
    // From before the Inbox manager: a conversation that already had its own agent or a draft counts as looked at
    // (its messages so far), so turning the manager on does not work through all of them again. Once.
    if (data.v !== 2) {
      for (const t of data.threads) if (t.sortedId === undefined && (t.task || t.draft)) t.sortedId = lastOther(t)?.id;
      data.v = 2;
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') setAside(fileOf(person), e);
  }
  cache.set(k, data);
  return data;
}

function save(person: string | null, data: InboxData) {
  data.threads = keptThreads(data.threads, MAX_THREADS);
  cache.set(key(person), data);
  const file = fileOf(person);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, file);
  broadcast({ type: 'inbox', person });
}

const str = (v: unknown, max = 400): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
/** A subject or a name: one line. An encoded mail header can carry a line break, and agents read these inside
 *  Taskdesk's own messages (roundLine, inboxThreadNote), where a second line would read as Taskdesk's. */
const line = (v: unknown, max: number) => str(typeof v === 'string' ? v.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ') : v, max);
const num = (v: unknown): number | undefined => {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v; // seconds (Slack, Telegram) or ms
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v);
    if (Number.isFinite(n)) return n < 1e12 ? n * 1000 : n;
    const d = Date.parse(v);
    if (Number.isFinite(d)) return d;
  }
  return undefined;
};

/** The Inbox agent of before (an agent that filled the Inbox, until Taskdesk read the channels itself): its task id,
 *  cleared here, once. */
export function retireAgent(person: string | null): string | null {
  const data = readInbox(person);
  const id = data.agent ?? null;
  if (id) {
    data.agent = undefined;
    save(person, data);
  }
  return id;
}

// ---- Drafts ----

/** The Inbox manager (opt-in for new inboxes; inboxmanager.ts) and the model it runs on. */
export function autoOf(person: string | null): AutoDraft {
  return { ...AUTO_DEFAULT, ...(readInbox(person).auto ?? {}) };
}

export function setAuto(person: string | null, body: Record<string, unknown>): AutoDraft {
  const data = readInbox(person);
  const cur = { ...AUTO_DEFAULT, ...(data.auto ?? {}) };
  if (body.on !== undefined) cur.on = body.on === true;
  // An empty provider or model goes back to the default (the person's provider, its cheaper model).
  if (body.provider !== undefined) cur.provider = str(body.provider, 80);
  if (body.model !== undefined) cur.model = str(body.model, 120);
  if (body.provider !== undefined && body.model === undefined) cur.model = undefined;
  data.auto = cur;
  save(person, data);
  return cur;
}

// ---- Sorting rules ----

/** The person's own rules for sorting their messages (what needs them, what is only to know, what goes to the archive):
 *  one text, given to every conversation's agent (inboxThreadNote). Empty = the agent's own judgement. */
export const RULES_MAX = 20_000;
export function rulesOf(person: string | null): string {
  try {
    return readInbox(person).rules?.trim() ?? '';
  } catch {
    return '';
  }
}

export function setRules(person: string | null, text: unknown): string {
  if (typeof text !== 'string') throw new Error('rules must be text');
  const data = readInbox(person);
  const v = text.replace(/\r\n/g, '\n').trim().slice(0, RULES_MAX);
  data.rules = v || undefined;
  save(person, data);
  return v;
}

// ---- One session per conversation ----

/** The thread whose session this task is (its own conversation), if any. */
export function threadOfTask(person: string | null, taskId: string): InboxThread | undefined {
  try {
    return readInbox(person).threads.find((t) => t.task === taskId);
  } catch {
    return undefined;
  }
}

export function linkThreadTask(person: string | null, id: string, taskId: string) {
  const data = readInbox(person);
  const t = data.threads.find((x) => x.id === id);
  if (!t) throw new Error('No such thread');
  t.task = taskId;
  save(person, data);
}

/** Its session starts researching a new message (shown as "Researching…" until it writes a draft or says it waits). */
export function markResearching(person: string | null, id: string, on: boolean) {
  const data = readInbox(person);
  const t = data.threads.find((x) => x.id === id);
  if (!t) return;
  if (on) {
    t.researching = Date.now();
    t.waits = undefined;
  } else t.researching = undefined;
  save(person, data);
}

// ---- The Inbox manager (server/inboxmanager.ts) ----

/** An agent looked at it: the manager takes it again only when someone else writes a newer message. */
function looked(t: InboxThread, now = Date.now()) {
  t.sortedAt = now;
  t.sortedId = lastOther(t)?.id;
}

export function managerTaskId(person: string | null): string | undefined {
  try {
    return readInbox(person).manager;
  } catch {
    return undefined;
  }
}

export function setManagerTask(person: string | null, taskId: string) {
  const data = readInbox(person);
  data.manager = taskId;
  save(person, data);
}

/** A round of the manager starts: its conversations show "Researching" and stay out of the queue until it ends. */
export function startBatch(person: string | null, ids: string[], now = Date.now()) {
  const data = readInbox(person);
  const set = new Set(ids);
  for (const t of data.threads) if (set.has(t.id)) {
    t.researching = now;
    t.waits = undefined;
  }
  data.managerBatch = [...new Set([...(data.managerBatch ?? []), ...ids])];
  save(person, data);
}

/** The manager's turn ended: every conversation of its round counts as looked at (also one it left as it was). */
export function endBatch(person: string | null, now = Date.now()): string[] {
  const data = readInbox(person);
  const ids = data.managerBatch ?? [];
  if (!ids.length) return [];
  const set = new Set(ids);
  for (const t of data.threads) if (set.has(t.id)) {
    t.researching = undefined;
    looked(t, now);
  }
  data.managerBatch = undefined;
  save(person, data);
  return ids;
}

// ---- Channels (sources) ----

export function addSource(person: string | null, body: Record<string, unknown>): { source: InboxSource; created: boolean } {
  const channel = str(body.channel, 40)?.toLowerCase();
  const account = str(body.account, 200);
  if (!channel) throw new Error('channel is missing (e.g. "email", "slack", "telegram")');
  if (!account) throw new Error('account is missing (the address, workspace or number it reads)');
  const data = readInbox(person);
  const same = data.sources.find((s) => s.channel === channel && s.account.toLowerCase() === account.toLowerCase());
  if (same) {
    same.label = str(body.label, 80) ?? same.label;
    same.connector = str(body.connector, 80) ?? same.connector;
    if (body.level !== undefined) same.level = cleanLevel(body.level);
    save(person, data);
    return { source: same, created: false };
  }
  const source: InboxSource = { id: randomUUID().slice(0, 8), channel, account, label: str(body.label, 80), connector: str(body.connector, 80), level: cleanLevel(body.level), addedAt: Date.now(), styleState: 'none' };
  data.sources.push(source);
  save(person, data);
  return { source, created: true };
}

export function updateSource(person: string | null, id: string, body: Record<string, unknown>): InboxSource {
  const data = readInbox(person);
  const s = data.sources.find((x) => x.id === id);
  if (!s) throw new Error('No such channel');
  if (body.label !== undefined) s.label = str(body.label, 80);
  if (body.level !== undefined) s.level = cleanLevel(body.level);
  if (body.style !== undefined) applyStyle(s, body.style, body.samples, 'person');
  save(person, data);
  return s;
}

export function removeSource(person: string | null, id: string) {
  const data = readInbox(person);
  data.sources = data.sources.filter((s) => s.id !== id);
  data.threads = data.threads.filter((t) => t.source !== id);
  save(person, data);
}

function applyStyle(s: InboxSource, text: unknown, samples: unknown, by: 'agent' | 'person') {
  const t = typeof text === 'string' ? text.trim().slice(0, 8000) : '';
  if (!t) throw new Error('style is empty');
  s.style = { text: t, samples: typeof samples === 'number' && samples >= 0 ? Math.round(samples) : s.style?.samples ?? 0, at: Date.now(), by };
  s.styleState = 'ready';
  s.styleError = undefined;
}

/** The agent's study of the person's writing in one channel: the profile, or why it could not make one. */
export function setStyle(person: string | null, id: string, body: Record<string, unknown>): InboxSource {
  const data = readInbox(person);
  const s = data.sources.find((x) => x.id === id);
  if (!s) throw new Error('No such channel');
  if (str(body.error)) {
    s.styleState = 'failed';
    s.styleError = str(body.error);
  } else applyStyle(s, body.style, body.samples, 'agent');
  save(person, data);
  return s;
}

export function markStudying(person: string | null, id: string): InboxSource {
  const data = readInbox(person);
  const s = data.sources.find((x) => x.id === id);
  if (!s) throw new Error('No such channel');
  s.styleState = 'studying';
  s.styleError = undefined;
  save(person, data);
  return s;
}

/** The sync's state of one channel (server/inboxsync.ts): its cursor, when it last read, and what went wrong. */
export function setSourceSync(person: string | null, id: string, sync: SourceSync) {
  const data = readInbox(person);
  const s = data.sources.find((x) => x.id === id);
  if (!s) return;
  s.sync = sync;
  save(person, data);
}

// ---- Threads ----

function cleanMessage(m: Record<string, unknown>, i: number): InboxMessage | null {
  const text = typeof m.text === 'string' ? m.text.slice(0, 20000) : '';
  const at = num(m.at) ?? Date.now();
  if (!text.trim() && !Array.isArray(m.files)) return null;
  return {
    id: str(m.id, 200) ?? `m${at}-${i}`,
    from: line(m.from, 200) ?? 'Unknown',
    fromMe: m.fromMe === true,
    at,
    text,
    to: str(m.to, 400),
    addr: typeof m.addr === 'string' && m.addr.includes('@') ? str(m.addr, 200) : undefined,
    reply: str(m.reply, 200),
    url: str(m.url, 1000),
    files: Array.isArray(m.files) ? m.files.filter((f): f is string => typeof f === 'string').slice(0, 20) : undefined,
  };
}

const plain = (x: string) => x.toLowerCase().replace(/&amp;/g, '&').replace(/[^\p{L}\p{N}]+/gu, '');
/** A message Taskdesk recorded when it was sent (`sent-…` id, /sent) that the sync now reads with its real id. Pure. */
export function isSentCopy(local: InboxMessage, read: InboxMessage): boolean {
  return !!local.fromMe && local.id.startsWith('sent-') && Math.abs(read.at - local.at) < 15 * 60_000 && !!plain(read.text) && plain(local.text) === plain(read.text);
}

/**
 * The agent writes what it knows about one conversation: new messages merge with the ones kept (by message id, oldest
 * first), so a sync never loses history. `ext` is the channel's own id of the conversation (mail thread id, Slack
 * channel + thread ts, Telegram chat id).
 */
export function upsertThread(person: string | null, body: Record<string, unknown>): InboxThread & { incoming?: boolean } {
  const data = readInbox(person);
  const sourceId = str(body.source, 40);
  const source = data.sources.find((s) => s.id === sourceId);
  if (!source) throw new Error('source is missing or unknown: add the channel first (POST /api/inbox/sources)');
  const ext = str(body.ext, 400);
  if (!ext) throw new Error('ext is missing (the channel\'s own id of the conversation)');
  let t = data.threads.find((x) => x.source === source.id && x.ext === ext);
  checkDraft(t, body.draft);
  const now = Date.now();
  if (!t) {
    t = { id: randomUUID().slice(0, 10), source: source.id, ext, people: [], messages: [], state: 'needs', updatedAt: now, unread: true };
    data.threads.push(t);
  }
  if (body.subject !== undefined) t.subject = line(body.subject, 300);
  if (body.title !== undefined) t.subject = line(body.title, 300);
  if (body.url !== undefined) t.url = str(body.url, 1000);
  if (body.summary !== undefined) t.summary = str(body.summary, 300);
  if (Array.isArray(body.people)) t.people = body.people.map((p) => line(p, 200)).filter((p): p is string => !!p).slice(0, 30);
  const known = new Set(t.messages.map((m) => m.id));
  if (Array.isArray(body.messages)) {
    const byId = new Map(t.messages.map((m) => [m.id, m]));
    body.messages.forEach((raw, i) => {
      const m = raw && typeof raw === 'object' ? cleanMessage(raw as Record<string, unknown>, i) : null;
      if (!m) return;
      // The channel's own copy of a message recorded at send time without its id (/sent): it replaces that copy.
      if (m.fromMe && !byId.has(m.id)) for (const [id, x] of byId) if (isSentCopy(x, m)) byId.delete(id);
      byId.set(m.id, m);
    });
    t.messages = [...byId.values()].sort((a, b) => a.at - b.at).slice(-MAX_MESSAGES);
  }
  // New by id, not by count: a thread at MAX_MESSAGES keeps its length when a message comes in.
  const newOthers = t.messages.some((m) => !known.has(m.id) && !m.fromMe);
  if (newOthers) t.unread = true;
  if (body.state !== undefined) t.state = cleanState(body.state);
  else if (newOthers && (t.state === 'done' || t.state === 'handled')) t.state = 'needs'; // a new message opens it again
  if (body.draft !== undefined) {
    setDraftOn(t, body.draft, 'agent');
    t.researching = undefined;
  }
  if (!t.people.length) t.people = [...new Set(t.messages.filter((m) => !m.fromMe).map((m) => m.from))].slice(0, 10);
  t.updatedAt = Math.max(now, t.updatedAt);
  t.lastAt = t.messages.at(-1)?.at ?? t.lastAt ?? now;
  save(person, data);
  // `incoming`: someone else wrote something new and no draft answers it yet (routes/inbox.ts starts the research).
  const newest = t.messages.at(-1);
  return { ...t, incoming: newOthers && !!newest && !newest.fromMe && !(t.draft && t.draft.at >= now) };
}

/** A send runs at most a few minutes; a draft left in "sending" longer (a restart in the middle) is treated as failed. */
export const SENDING_MAX_MS = 5 * 60_000;
const sendingNow = (d: NonNullable<InboxThread['draft']>, now = Date.now()) => d.state === 'sending' && now - (d.sendingAt ?? d.at) < SENDING_MAX_MS;
function settleStaleSend(t: InboxThread, now = Date.now()) {
  if (t.draft?.state === 'sending' && !sendingNow(t.draft, now)) {
    t.draft.state = 'failed';
    t.draft.error = 'Not sure it went out (stopped in the middle). Check the conversation before you send again.';
  }
}

/** Throws when `draft` may not be set on `t`. Called before a write changes anything, so a refused write leaves the
 *  thread as it was. A draft being sent is never changed (the send records the text it sent). */
function checkDraft(t: InboxThread | undefined, draft: unknown) {
  if (draft === undefined) return;
  const sending = !!t?.draft && sendingNow(t.draft);
  if (draft === null || draft === '') {
    if (sending) throw new Error('It is being sent right now');
    return;
  }
  const d = typeof draft === 'string' ? { text: draft } : (draft as Record<string, unknown>);
  if (typeof d?.text !== 'string' || !d.text.slice(0, 20000).trim()) throw new Error('draft text is empty');
  if (sending) throw new Error('It is being sent right now');
}

function setDraftOn(t: InboxThread, draft: unknown, by: 'agent' | 'person') {
  checkDraft(t, draft);
  settleStaleSend(t);
  if (draft === null || draft === '') {
    t.draft = undefined;
    if (t.state === 'draft') t.state = 'needs';
    return;
  }
  const d = typeof draft === 'string' ? { text: draft } : (draft as Record<string, unknown>);
  const text = (d.text as string).slice(0, 20000);
  // A draft the person edited is never overwritten by the agent's next sync, unless the agent says `replace`.
  if (by === 'agent' && t.draft?.by === 'person' && t.draft.state === 'ready' && d.replace !== true) return;
  t.draft = { text, at: Date.now(), by, state: 'ready', note: str(d.note, 300), to: str(d.to, 400) ?? t.draft?.to };
  if (t.state === 'needs' || t.state === 'done') t.state = 'draft';
}

/** The list leaves out all but the newest message of each thread (a thread opens with GET /api/inbox/threads/:id). */
export const briefThread = (t: InboxThread) => ({
  ...t,
  messages: t.messages.slice(-1),
  count: t.messages.length,
  searchParticipants: t.messages.length > 1 ? searchParticipants(t.messages) : undefined,
});

export function findThread(person: string | null, id: string): InboxThread | undefined {
  return readInbox(person).threads.find((t) => t.id === id);
}

export function updateThread(person: string | null, id: string, body: Record<string, unknown>, by: 'agent' | 'person'): InboxThread {
  const data = readInbox(person);
  const t = data.threads.find((x) => x.id === id);
  if (!t) throw new Error('No such thread');
  checkDraft(t, body.draft);
  const wasDone = t.state === 'done';
  if (body.state !== undefined) t.state = cleanState(body.state);
  if (by === 'person' && wasDone && t.state !== 'done') t.backAt = Date.now();
  if (body.summary !== undefined) t.summary = str(body.summary, 300);
  if (body.unread !== undefined) t.unread = body.unread === true;
  if (body.snoozeUntil !== undefined) t.snoozeUntil = num(body.snoozeUntil) ?? undefined;
  if (body.draft !== undefined) setDraftOn(t, body.draft, by);
  // The session's result: a draft, or what it needs from the person (it cannot answer alone).
  if (body.waits !== undefined) {
    t.waits = str(body.waits, 1500);
    if (t.waits && t.state !== 'done') t.state = 'needs';
  }
  if (by === 'agent' && (body.draft !== undefined || body.waits !== undefined || body.researching === false)) t.researching = undefined;
  // An agent that sorted or drafted it has looked at it: the Inbox manager takes it again only with a newer message.
  if (by === 'agent' && (body.state !== undefined || body.draft !== undefined || body.waits !== undefined || body.researching === false)) looked(t);
  if (by === 'agent' && body.draft) t.waits = undefined;
  t.updatedAt = Date.now();
  save(person, data);
  return t;
}

/** The person pressed Send: the draft waits for the agent, who sends exactly this text (`sendNote`). */
export function requestSend(person: string | null, id: string, text?: unknown): { thread: InboxThread; source: InboxSource } {
  const data = readInbox(person);
  const t = data.threads.find((x) => x.id === id);
  if (!t) throw new Error('No such thread');
  const source = data.sources.find((s) => s.id === t.source);
  if (!source) throw new Error('The channel of this thread was removed');
  // Checked before the text is taken: a second Send (double click, another device) never sends twice.
  settleStaleSend(t);
  if (t.draft && sendingNow(t.draft)) throw new Error('It is being sent already');
  const wasDone = t.state === 'done';
  if (typeof text === 'string' && text.trim()) setDraftOn(t, text, 'person');
  if (wasDone) t.state = 'done';
  if (!t.draft?.text.trim()) throw new Error('There is no draft to send');
  t.draft.state = 'sending';
  t.draft.sendingAt = Date.now();
  t.draft.error = undefined;
  t.updatedAt = Date.now();
  save(person, data);
  return { thread: t, source };
}

/** The agent's report after a send: sent (the thread is done, the text becomes the newest message) or failed. */
export function markSent(person: string | null, id: string, body: Record<string, unknown>, sentText?: string): InboxThread {
  const data = readInbox(person);
  const t = data.threads.find((x) => x.id === id);
  if (!t) throw new Error('No such thread');
  if (!t.draft) {
    // A message the thread's agent sent itself (the person told it to, or the channel's level lets it): it shows at once;
    // the sync later reads the channel's own copy and keeps one of them (isSentCopy, or the same id).
    const text = typeof body.text === 'string' ? body.text.slice(0, 20000) : '';
    if (!text.trim()) throw new Error('This thread has no draft: give the sent message as "text"');
    const at = Date.now();
    const id = str(body.messageId, 200) ?? `sent-${at}`;
    if (!t.messages.some((m) => m.id === id)) t.messages = [...t.messages, { id, from: 'Me', fromMe: true, at, text, url: str(body.url, 1000) }].slice(-MAX_MESSAGES);
    t.state = body.state !== undefined ? cleanState(body.state) : 'handled';
    t.waits = undefined;
    t.lastAt = at;
    t.updatedAt = at;
    save(person, data);
    return t;
  }
  const error = str(body.error, 500);
  if (error) {
    t.draft.state = 'failed';
    t.draft.error = error;
  } else {
    const at = Date.now();
    const text = sentText || t.draft.text;
    t.messages = [...t.messages, { id: str(body.messageId, 200) ?? `sent-${at}`, from: 'Me', fromMe: true, at, text, url: str(body.url, 1000) }].slice(-MAX_MESSAGES);
    t.draft = undefined;
    t.state = 'done';
    t.lastAt = at;
  }
  t.updatedAt = Date.now();
  save(person, data);
  return t;
}

/** A message the person sent outside the draft (a forward): it shows at once; the draft and the state stay. */
export function recordSent(person: string | null, id: string, body: { messageId?: string; url?: string; text: string; to?: string }): InboxThread {
  const data = readInbox(person);
  const t = data.threads.find((x) => x.id === id);
  if (!t) throw new Error('No such thread');
  const at = Date.now();
  const mid = str(body.messageId, 200) ?? `sent-${at}`;
  if (!t.messages.some((m) => m.id === mid)) t.messages = [...t.messages, { id: mid, from: 'Me', fromMe: true, at, text: body.text.slice(0, 20000), to: str(body.to, 400), url: str(body.url, 1000) }].slice(-MAX_MESSAGES);
  t.lastAt = at;
  t.updatedAt = at;
  save(person, data);
  return t;
}

export function removeThread(person: string | null, id: string) {
  const data = readInbox(person);
  data.threads = data.threads.filter((t) => t.id !== id);
  save(person, data);
}

/** Threads whose snooze ended come back (Needs you, unread). Run by the timer in routes/inbox.ts; returns them. */
export function wakeSnoozed(person: string | null, now = Date.now()): InboxThread[] {
  const data = readInbox(person);
  const woke: InboxThread[] = [];
  for (const t of data.threads) {
    if (t.snoozeUntil && t.snoozeUntil <= now) {
      t.snoozeUntil = undefined;
      t.backAt = now;
      t.unread = true;
      if (t.state === 'done' || t.state === 'handled' || t.state === 'fyi') t.state = 'needs';
      woke.push(t);
    }
  }
  if (woke.length) save(person, data);
  return woke;
}

/**
 * Every message from someone else has a later message of the person in the same line: the main line, or the Slack
 * thread it is a reply in (a reply in a thread also answers that thread's root). A reply in one Slack thread of a DM
 * never answers the DM's other messages. A ready draft written after the person's last message means a reply is still
 * due. Email threads have no `reply`, so there it is "the newest message is mine". Pure, tested.
 */
export function isAnswered(t: Pick<InboxThread, 'messages' | 'draft'>): boolean {
  const msgs = t.messages;
  const mine = msgs.filter((m) => m.fromMe);
  if (!mine.length) return false;
  const ids = new Set(msgs.map((m) => m.id));
  const line = (m: InboxMessage) => (m.reply && m.reply !== m.id && ids.has(m.reply) ? m.reply : '');
  const lastMine = Math.max(...mine.map((m) => m.at));
  if (t.draft?.state === 'ready' && t.draft.at > lastMine) return false;
  return msgs.every((o) => o.fromMe || mine.some((m) => m.at > o.at && (line(m) === line(o) || m.reply === o.id)));
}

/** When Taskdesk last changed this thread in the real mailbox (the sync leaves it alone for a moment, `MIRROR_QUIET`). */
export const MIRROR_QUIET = 3 * 60_000;
/** Answered: a conversation whose newest message is the person's own leaves the Inbox (Done; archived in Gmail by the
 *  caller), like Superhuman; a new message from someone else brings it back. Returns the threads it closed. */
export function answeredToDone(person: string | null, now = Date.now(), keep: (t: InboxThread) => boolean = () => false): InboxThread[] {
  const data = readInbox(person);
  const out: InboxThread[] = [];
  for (const t of data.threads) {
    // `keep`: a conversation marked "No reply yet" (server/inboxsend.ts) stays, though the newest message is the person's.
    if (keep(t)) continue;
    if (t.state === 'done' || (t.snoozeUntil && t.snoozeUntil > now) || t.draft?.state === 'sending') continue;
    if (!isAnswered(t)) continue;
    if (t.backAt && !t.messages.some((m) => m.fromMe && m.at > t.backAt!)) continue;
    t.state = 'done';
    t.waits = undefined;
    t.unread = false;
    t.updatedAt = now;
    out.push(t);
  }
  if (out.length) save(person, data);
  return out;
}

export function markMirrored(person: string | null, id: string, now = Date.now()) {
  const data = readInbox(person);
  const t = data.threads.find((x) => x.id === id);
  if (!t) return;
  t.mirroredAt = now || undefined;
  save(person, data);
}

/**
 * The Gmail inbox, mirrored: a conversation archived in Gmail is Done here, one moved back into the Gmail inbox opens
 * here again (a snooze ends with it), and read / unread follow Gmail. Not for a thread Taskdesk changed in Gmail a moment
 * ago (`MIRROR_QUIET`: the list may be older than that change). `complete`: the whole inbox was listed (else nothing is
 * taken as archived). Returns how many threads changed, the threads archived in Gmail just now (`done`: their sessions go to the
 * archive too, like after the person's Done here) and those moved back into the Gmail inbox (`back`: their sessions come
 * back with them; inboxsync.ts).
 */
export function applyMirror(person: string | null, sourceId: string, m: { inbox: string[]; unread: string[]; complete: boolean; unreadComplete?: boolean }, now = Date.now()): { changed: number; done: InboxThread[]; back: InboxThread[] } {
  const data = readInbox(person);
  const inbox = new Set(m.inbox);
  const unread = new Set(m.unread);
  let n = 0;
  const done: InboxThread[] = [];
  const back: InboxThread[] = [];
  for (const t of data.threads) {
    if (t.source !== sourceId) continue;
    if (t.mirroredAt && now - t.mirroredAt < MIRROR_QUIET) continue;
    if (t.draft?.state === 'sending') continue;
    const before = JSON.stringify([t.state, t.unread, t.snoozeUntil]);
    if (inbox.has(t.ext)) {
      if (t.state === 'done' || t.snoozeUntil) {
        t.snoozeUntil = undefined;
        if (t.state === 'done') {
          t.state = t.draft ? 'draft' : 'needs';
          t.backAt = now;
          back.push(t);
        }
      }
      // Read state only from a whole list of the unread ones (a cut list would mark the rest read).
      if (m.unreadComplete ?? m.complete) t.unread = unread.has(t.ext);
    } else if (m.complete && t.state !== 'done' && !t.snoozeUntil) {
      t.state = 'done';
      t.unread = false;
      done.push(t);
    }
    if (JSON.stringify([t.state, t.unread, t.snoozeUntil]) !== before) n++;
  }
  if (n) save(person, data);
  return { changed: n, done, back };
}

export type { ThreadState };
