// EXPERIMENTAL BETA — NOT READY TO USE:
// The Inbox is an experimental beta feature and is NOT ready for general use. It is hidden by default for new users
// and gated behind an explicit opt-in setting in Settings › App › Advanced (web/features.ts).
//
// Send timing in the Inbox (docs/inbox.md "Send timing"): Undo send, Send later and "Remind me if no reply". Every send
// that waits lives here, on the service, never in a browser tab: closing the tab still sends it, and a restart sends it
// when it starts again (it is in the file). One file per person: <data>/inbox-out.json or <data>/people/<id>/inbox-out.json.
//
// Never twice: a send's id is the page's idempotency key (one per send attempt), so a repeated request gets the same
// send. Before the send goes out its state is written as `sending`; a service that stops in the middle finds it there
// at the next start and marks it failed "Not sure it went out" instead of sending it again. Cancel works only while it
// waits (`waiting`), and the move from waiting to sending is one synchronous step, so a send cancelled in time never goes.
//
// The send itself is the Inbox's own send path (routes/inbox.ts `sendNow` and `compose`), given in by startOutbox, so
// tests run it with a fake. The rules (presets, time zones, reminders) are pure in web/sendlater.ts.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DATA_DIR, broadcast } from './store.ts';
import { setAside } from './setaside.ts';
import { findThread, markSent, readInbox, updateThread, type InboxThread } from './inbox.ts';
import { isMultiplayer, listPeople } from './people.ts';
import { cleanRemind, cleanSendAt, cleanZone, dueSends, followUpStep, pruneItems, remindAt, tooLate, undoSecondsOf, type FollowUp, type OutBody, type OutData, type OutItem, type UndoSeconds } from '../web/sendlater.ts';

export type { OutItem, FollowUp } from '../web/sendlater.ts';

/** What one send gave: ok, or the error (`unsure`: it may have gone out). `thread`: the new mail's conversation. */
export type SendResult = { ok: boolean; error?: string; unsure?: boolean; messageId?: string; url?: string; thread?: string };
export type OutboxDeps = {
  /** Sends one held send through the Inbox's own send path. */
  send: (person: string | null, item: OutItem) => Promise<SendResult>;
  /** Mirrors a change of a conversation to the real mailbox (Done → archive, back → inbox). */
  mirror?: (person: string | null, before: Pick<InboxThread, 'state' | 'unread' | 'snoozeUntil'>, after: InboxThread) => Promise<void> | void;
  now?: () => number;
};

let deps: OutboxDeps | null = null;
const clock = () => (deps?.now ?? Date.now)();

const fileOf = (person: string | null) => (person ? path.join(DATA_DIR, 'people', person, 'inbox-out.json') : path.join(DATA_DIR, 'inbox-out.json'));
const cache = new Map<string, OutData>();

/** For tests: forget what was read (a "restart"). */
export function resetOutboxCache() {
  cache.clear();
}

export function readOut(person: string | null): OutData {
  const k = person ?? '';
  const hit = cache.get(k);
  if (hit) return hit;
  let data: OutData = { items: [], followups: [] };
  try {
    const raw = JSON.parse(fs.readFileSync(fileOf(person), 'utf8')) as Partial<OutData>;
    data = { ...(raw.undoSeconds !== undefined ? { undoSeconds: undoSecondsOf(raw.undoSeconds) } : {}), items: Array.isArray(raw.items) ? raw.items : [], followups: Array.isArray(raw.followups) ? raw.followups : [] };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') setAside(fileOf(person), e);
  }
  cache.set(k, data);
  return data;
}

/** Written and flushed before anything goes out: the state on disk is never behind a send. */
function save(person: string | null, data: OutData) {
  data.items = pruneItems(data.items, clock());
  const file = fileOf(person);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeSync(fd, JSON.stringify(data, null, 1));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
  cache.set(person ?? '', data);
  broadcast({ type: 'inbox', person });
}

export const undoSecondsFor = (person: string | null): UndoSeconds => undoSecondsOf(readOut(person).undoSeconds);
export function setUndoSeconds(person: string | null, v: unknown): UndoSeconds {
  const n = Number(v);
  if (![0, 5, 10, 20].includes(n) || v === null || v === '') throw new Error('undoSeconds must be 0, 5, 10 or 20');
  const data = readOut(person);
  data.undoSeconds = n as UndoSeconds;
  save(person, data);
  return data.undoSeconds;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);
/** The person's send, only its known fields (exactly as typed: no trimming, Undo puts it back as it was). */
function cleanBody(kind: 'reply' | 'compose', b: Record<string, unknown>): OutBody {
  const out: OutBody = {};
  const text = str(b.text, 50_000);
  if (text !== undefined) out.text = text;
  for (const k of ['to', 'cc'] as const) {
    const v = str(b[k], 4000);
    if (v !== undefined) out[k] = v;
  }
  if (kind === 'compose') {
    const bcc = str(b.bcc, 4000);
    if (bcc !== undefined) out.bcc = bcc;
    const subject = str(b.subject, 500);
    if (subject !== undefined) out.subject = subject;
  } else {
    if (b.mode === 'reply' || b.mode === 'all' || b.mode === 'forward') out.mode = b.mode;
    const msg = str(b.msg, 200);
    if (msg) out.msg = msg;
    if (Array.isArray(b.files)) out.files = b.files.filter((n): n is number => Number.isInteger(n) && n >= 0 && n < 100).slice(0, 100);
    if (b.broadcast === true) out.broadcast = true;
  }
  return out;
}

const KEY = /^[\w-]{8,80}$/;

/**
 * The person's Send (with the undo window), or Send later (`sendAt`), optionally with "remind me if no reply". The
 * same key again returns the send it made (a double click, a retry after a lost answer): never a second send.
 * Without a wait (undo window off, no time) it goes out now, in this call.
 */
export async function createSend(person: string | null, input: Record<string, unknown>): Promise<{ item: OutItem; created: boolean }> {
  const now = clock();
  const key = typeof input.key === 'string' && KEY.test(input.key) ? input.key : null;
  if (!key) throw new Error('key is missing: one per send attempt (8–80 letters, digits, - or _)');
  const data = readOut(person);
  const had = data.items.find((i) => i.id === key);
  if (had) return { item: had, created: false };
  const kind = input.kind === 'compose' ? 'compose' : input.kind === 'reply' ? 'reply' : null;
  if (!kind) throw new Error('kind must be reply or compose');
  const body = cleanBody(kind, (input.body && typeof input.body === 'object' ? input.body : {}) as Record<string, unknown>);
  const inbox = readInbox(person);
  let source: string;
  let thread: InboxThread | undefined;
  if (kind === 'reply') {
    thread = typeof input.thread === 'string' ? inbox.threads.find((t) => t.id === input.thread) : undefined;
    if (!thread) throw new Error('No such thread');
    source = thread.source;
    if (body.mode === 'forward') {
      if (!body.to?.includes('@')) throw new Error('Name who to forward it to.');
    } else if (!body.text?.trim()) throw new Error('Nothing to send: write a reply first.');
    // The person took everyone out of To: never back to the sender.
    else if (body.to !== undefined && !body.to.trim()) throw new Error('Name who it goes to.');
  } else {
    const s = inbox.sources.find((x) => x.id === input.source);
    if (!s) throw new Error('No such channel');
    source = s.id;
    if (!body.text?.trim() && !body.subject?.trim()) throw new Error('Nothing to send: write a subject or a text.');
    if (!body.to?.trim()) throw new Error('Name who it goes to.');
  }
  // Send later: the time the person picked (an instant, made in their own zone on their device). Else the undo window.
  let sendAt: number;
  let undo: boolean;
  if (input.sendAt !== undefined && input.sendAt !== null) {
    const at = cleanSendAt(input.sendAt, now);
    if (at === null) throw new Error('sendAt must be a time from now to a year ahead');
    sendAt = at;
    undo = false;
  } else {
    sendAt = now + undoSecondsFor(person) * 1000;
    undo = true;
  }
  const remind = input.remind !== undefined && input.remind !== null ? cleanRemind(input.remind, now) : null;
  if (input.remind && !remind) throw new Error('remind must be {after: 1 hour to 60 days in ms} or {at: a future time}');
  const item: OutItem = {
    id: key,
    kind,
    ...(thread ? { thread: thread.id } : {}),
    source,
    body,
    createdAt: now,
    sendAt,
    undo,
    tz: cleanZone(input.tz),
    state: 'waiting',
    ...(remind ? { remind } : {}),
  };
  if (thread) {
    // The draft leaves the compose while the send waits (no second Send of the same text); a reply also leaves the Inbox
    // right away (Done), as after a send, so Send feels instant like Archive. Cancel or failure puts both back.
    item.before = { state: thread.state, unread: thread.unread, snoozeUntil: thread.snoozeUntil ?? null, draft: thread.draft?.text ?? null };
  }
  // Only publish a waiting send after the write succeeds. The clock reads this same cache.
  save(person, { ...data, items: [...data.items, item] });
  if (thread) holdThread(person, item, thread);
  // Undo window off: start the send now in the background so Send returns at once (the toast tracks it).
  if (sendAt <= now) void fire(person, item.id).catch((e: Error) => console.error(`[inbox-out] ${item.id}: ${e.message}`));
  return { item: readOut(person).items.find((i) => i.id === key) ?? item, created: true };
}

function holdThread(person: string | null, item: OutItem, t: InboxThread) {
  const fields: Record<string, unknown> = {};
  // A forward does not use the draft and does not archive the conversation.
  if (item.body.mode !== 'forward') {
    if (t.draft && t.draft.state !== 'sending') fields.draft = null;
    Object.assign(fields, { state: 'done', unread: false, snoozeUntil: null });
  }
  if (!Object.keys(fields).length) return;
  const before = { state: t.state, unread: t.unread, snoozeUntil: t.snoozeUntil };
  try {
    const after = updateThread(person, t.id, fields, 'person');
    // Send later archives in the real mailbox right away (in the background); an undo-window send mirrors once it goes out.
    if (!item.undo) void Promise.resolve(deps?.mirror?.(person, before, after)).catch(() => {});
  } catch (e) {
    console.error(`[inbox-out] hold ${item.id}: ${(e as Error).message}`);
  }
}

/** The text of a send back in its conversation's compose (as the person's own draft), and the conversation back
 *  where it was (a reply send or send later had put it in Done). */
async function giveBack(person: string | null, item: OutItem, error?: string) {
  if (item.kind !== 'reply' || !item.thread) return;
  const t = findThread(person, item.thread);
  if (!t) return;
  const fields: Record<string, unknown> = {};
  const wasSending = item.body.mode !== 'forward' && t.draft?.state === 'sending';
  // A newer draft stays on failure or cancellation. Restore checks it before requeueing the old text.
  const newer = t.draft?.state === 'ready' && t.draft.text !== item.body.text;
  if (item.body.mode !== 'forward' && item.body.text?.trim() && t.draft?.state !== 'sending' && !newer) fields.draft = item.body.text;
  if (item.body.mode !== 'forward' && t.state === 'done' && !error) {
    fields.state = item.before?.state && item.before.state !== 'done' ? item.before.state : 'needs';
    const until = item.before?.snoozeUntil;
    if (!t.snoozeUntil && until && until > clock()) fields.snoozeUntil = until;
  }
  if (error) Object.assign(fields, { state: 'needs', unread: true, snoozeUntil: null });
  if (!Object.keys(fields).length) return;
  const before = { state: t.state, unread: t.unread, snoozeUntil: t.snoozeUntil };
  try {
    let after = updateThread(person, t.id, fields, 'person');
    // A send that failed shows as the conversation's failed draft ("Not sent: …"), as after a Send that failed.
    // A send interrupted by a restart still has its draft in "sending": mark that failed with the outbox's error.
    if (error && (fields.draft !== undefined || wasSending)) after = markSent(person, t.id, { error });
    if ((!item.undo || error) && before.state === 'done' && after.state !== 'done') void Promise.resolve(deps?.mirror?.(person, before, after)).catch(() => {});
  } catch (e) {
    console.error(`[inbox-out] give back ${item.id}: ${(e as Error).message}`);
  }
}

/** Cancel (Undo, Cancel, Edit): only while it waits. Its text goes back into the compose. */
export async function cancelSend(person: string | null, id: string): Promise<OutItem> {
  const data = readOut(person);
  const item = data.items.find((i) => i.id === id);
  if (!item) throw new Error('No such send');
  if (item.state === 'cancelled') return item;
  if (item.state !== 'waiting') throw new Error(item.state === 'sending' ? 'It is going out right now.' : 'It went out already.');
  // Keep the cached waiting item intact if persisting the cancellation fails, and update it atomically before the clock can fire.
  const cancelled: OutItem = { ...item, state: 'cancelled', cancelledAt: clock() };
  save(person, { ...data, items: data.items.map((i) => (i === item ? cancelled : i)) });
  await giveBack(person, cancelled);
  return cancelled;
}

/** Undo of a Cancel (a send later only): it waits again, at its time (a time that passed: now). */
export async function restoreSend(person: string | null, id: string): Promise<OutItem> {
  const data = readOut(person);
  const item = data.items.find((i) => i.id === id);
  if (!item) throw new Error('No such send');
  if (item.state === 'waiting') return item;
  if (item.state !== 'cancelled' || item.undo) throw new Error('Only a cancelled send later comes back.');
  // The text went back into the compose at the cancel: when the person changed it since, the old text must not go out.
  const t0 = item.thread ? findThread(person, item.thread) : undefined;
  if (t0 && item.body.mode !== 'forward' && t0.draft && t0.draft.state !== 'sending' && t0.draft.text !== item.body.text) throw new Error('You changed the text since: send it again from the compose.');
  const now = clock();
  // Keep the cached cancellation intact if restoring it fails.
  const restored: OutItem = { ...item, state: 'waiting', cancelledAt: undefined, sendAt: Math.max(item.sendAt, now) };
  save(person, { ...data, items: data.items.map((i) => (i === item ? restored : i)) });
  if (t0) holdThread(person, restored, t0);
  return restored;
}

const firing = new Set<string>();

/** How long one send may take before it counts as "Not sure it went out" (a hung connection must not hold it forever). */
export const SEND_TIMEOUT = 60_000;
let sendTimeout = SEND_TIMEOUT;

/** The send through the Inbox's path, at most `sendTimeout`: after that it is unsure (it may still finish; it is never
 *  sent again either way). */
async function sendOnce(person: string | null, item: OutItem): Promise<SendResult> {
  if (!deps) return { ok: false, error: 'The Inbox is not ready to send.' };
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<SendResult>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, unsure: true, error: `Not sure it went out (no answer within ${Math.round(sendTimeout / 1000)} s). Check the conversation before you send again.` }), sendTimeout);
  });
  try {
    return await Promise.race([deps.send(person, item), late]);
  } catch (e) {
    return { ok: false, unsure: true, error: `Not sure it went out (${(e as Error).message}). Check the conversation before you send again.` };
  } finally {
    clearTimeout(timer);
  }
}

/** Sends one waiting send now: written as `sending` first, then sent once. */
export async function fire(person: string | null, id: string): Promise<OutItem | null> {
  const k = `${person ?? ''}|${id}`;
  if (firing.has(k)) return null;
  const data = readOut(person);
  const item = data.items.find((i) => i.id === id);
  if (!item || item.state !== 'waiting') return item ?? null;
  const now = clock();
  if (tooLate(item, now)) {
    item.state = 'failed';
    item.error = 'Not sent: Taskdesk was off at that time. Send it again if it still fits.';
    item.sentAt = now;
    save(person, data);
    await giveBack(person, item, item.error);
    return item;
  }
  // Replies share the thread's draft. Leave the next one waiting for a later tick while that draft is in use.
  if (item.thread && item.body.mode !== 'forward' && data.items.some((i) => i.state === 'sending' && i.thread === item.thread && i.body.mode !== 'forward')) return item;
  firing.add(k);
  let it: OutItem;
  let r: SendResult;
  try {
    item.state = 'sending';
    try {
      save(person, data);
    } catch (e) {
      // Not on disk as sending: it does not go out (a restart could not know it went). It waits for the next tick.
      item.state = 'waiting';
      throw e;
    }
    r = await sendOnce(person, item);
    const cur = readOut(person);
    it = cur.items.find((i) => i.id === id) ?? item;
    const at = clock();
    it.sentAt = at;
    if (r.ok) {
      it.state = 'sent';
      it.result = { ...(r.messageId ? { messageId: r.messageId } : {}), ...(r.url ? { url: r.url } : {}) };
      if (r.thread && !it.thread) it.thread = r.thread;
      const due = remindAt(it.remind, at);
      if (due && it.thread) cur.followups = [...cur.followups.filter((f) => f.thread !== it.thread), { id: randomUUID().slice(0, 10), thread: it.thread, source: it.source, since: at, at: due, state: 'waiting', createdAt: at }];
      else if (due) console.error(`[inbox-out] ${id}: sent, but the new mail's conversation is not known: no reminder`);
    } else {
      it.state = 'failed';
      it.error = r.error ?? 'Could not send';
      if (r.unsure || /^Not sure it went out/.test(it.error)) it.unsure = true;
    }
    save(person, cur);
  } finally {
    firing.delete(k);
  }
  if (!r.ok) await giveBack(person, it, it.error);
  return it;
}

/** The person cancels a reminder before it comes due. */
export function cancelFollowUp(person: string | null, id: string): FollowUp {
  const data = readOut(person);
  const f = data.followups.find((x) => x.id === id);
  if (!f) throw new Error('No such reminder');
  data.followups = data.followups.filter((x) => x !== f);
  save(person, data);
  return f;
}

/** Whether a conversation is marked "No reply yet" (the sync then leaves it in the Inbox). */
export function isNudged(person: string | null, threadId: string): boolean {
  try {
    return readOut(person).followups.some((f) => f.thread === threadId && f.state === 'due');
  } catch {
    return false;
  }
}

/**
 * The reminders, one step each: answered (someone else wrote since the send) or dealt with → gone; due → the
 * conversation comes back to the top of the Inbox, unread, marked "No reply yet". Run after every sync (a reply that came
 * in cancels it) and by the clock.
 */
export async function settleFollowUps(person: string | null, now = clock()): Promise<number> {
  const data = readOut(person);
  if (!data.followups.length) return 0;
  let changed = 0;
  const keep: FollowUp[] = [];
  const woke: FollowUp[] = [];
  for (const f of data.followups) {
    const t = findThread(person, f.thread) ?? null;
    const step = followUpStep(f, t, now);
    if (step === 'drop') {
      changed++;
      continue;
    }
    if (step === 'due') {
      keep.push({ ...f, state: 'due', dueAt: now });
      woke.push(f);
      changed++;
      continue;
    }
    keep.push(f);
  }
  if (!changed) return 0;
  data.followups = keep;
  save(person, data);
  for (const f of woke) {
    const t = findThread(person, f.thread);
    if (!t) continue;
    const before = { state: t.state, unread: t.unread, snoozeUntil: t.snoozeUntil };
    try {
      const after = updateThread(person, t.id, { state: t.state === 'done' || t.state === 'fyi' || t.state === 'handled' ? 'needs' : t.state, unread: true, snoozeUntil: null }, 'person');
      await deps?.mirror?.(person, before, after);
    } catch (e) {
      console.error(`[inbox-out] remind ${f.thread}: ${(e as Error).message}`);
    }
  }
  return changed;
}

/** One clock step for one person: due sends go out (oldest first), reminders settle. */
export async function tickOut(person: string | null, now = clock()): Promise<void> {
  let data: OutData;
  try {
    data = readOut(person);
  } catch {
    return;
  }
  // Each due send on its own: one that hangs does not hold up the others (or the reminders).
  const sends = dueSends(data.items, now).map((i) => fire(person, i.id).catch((e: Error) => console.error(`[inbox-out] ${i.id}: ${e.message}`)));
  await settleFollowUps(person, now);
  await Promise.all(sends);
}

/** At start: a send left in `sending` (the service stopped in the middle) may have gone out: failed, never again. */
export function settleInterrupted(person: string | null): number {
  const data = readOut(person);
  let n = 0;
  for (const i of data.items)
    if (i.state === 'sending') {
      i.state = 'failed';
      i.unsure = true;
      i.error = 'Not sure it went out (Taskdesk restarted while it was sending). Check the conversation before you send again.';
      i.sentAt = clock();
      n++;
    }
  if (n) save(person, data);
  return n;
}

const people = () => (isMultiplayer() ? listPeople().map((p) => p.id) : [null]);

/** Starts the clock (every second: an undo window is short). Called once at startup with the Inbox's send path. */
export function startOutbox(d: OutboxDeps, opts: { timer?: boolean; sendTimeout?: number } = {}): void {
  deps = d;
  sendTimeout = opts.sendTimeout ?? SEND_TIMEOUT;
  for (const p of people()) {
    try {
      const data = readOut(p);
      const stuck = data.items.filter((i) => i.state === 'sending');
      settleInterrupted(p);
      for (const i of stuck) void giveBack(p, { ...i, state: 'failed' }, i.error ?? 'Not sure it went out');
    } catch (e) {
      console.error(`[inbox-out] ${p ?? 'this computer'}: ${(e as Error).message}`);
    }
  }
  if (opts.timer === false) return;
  // Every second, per person: the due sends start at once (each on its own, `firing` keeps one from starting twice);
  // the reminders' step runs one at a time per person.
  const busy = new Set<string>();
  setInterval(() => {
    for (const p of people()) {
      let data: OutData;
      try {
        data = readOut(p);
      } catch {
        continue;
      }
      for (const i of dueSends(data.items, clock())) void fire(p, i.id).catch((e: Error) => console.error(`[inbox-out] ${i.id}: ${e.message}`));
      const k = p ?? '';
      if (busy.has(k) || !data.followups.length) continue;
      busy.add(k);
      void settleFollowUps(p)
        .catch((e: Error) => console.error(`[inbox-out] ${e.message}`))
        .finally(() => busy.delete(k));
    }
  }, 1000).unref();
}
