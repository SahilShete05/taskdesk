// EXPERIMENTAL BETA — NOT READY TO USE:
// The Inbox is an experimental beta feature and is NOT ready for general use. It is hidden by default for new users
// and gated behind an explicit opt-in setting in Settings › App › Advanced (web/features.ts).
//
// The Inbox (server/inbox.ts, docs/inbox.md). The person's page and the conversations' sessions use the same calls; the
// channels are read in code (server/inboxsync.ts).
//   GET    /api/inbox                          { sources, threads, auto } (each thread without its older messages)
//   GET    /api/inbox/search?q=                the Inbox's search (docs/inbox.md "Search"): { local: ids of known threads that match
//                                              (whole threads), remote: the mailbox's own search per Gmail / Slack channel
//                                              ({source, ext, subject, from, at, snippet, url, known?}), errors } (read only)
//   POST   /api/inbox/open                     { source, ext } a search result: the known thread, else the Gmail thread read
//                                              and added (Archive unless it is in the Gmail inbox; no session starts)
//   GET    /api/inbox/connectors               the person's Gmail and Slack connectors not added yet (one click each)
//   GET    /api/inbox/contacts                 the people of the synced mail, most mailed first (New mail's recipients)
//   GET    /api/inbox/calendar?day=&tz=&fresh= the calendar pane: one day's events of every Gmail channel's Google account,
//                                              merged ({day, tz, accounts, events}; server/inboxcalendar.ts). Read only: the
//                                              person and their own agents read it; nothing here writes to a calendar
//   POST   /api/inbox/compose                  { source, to, cc?, bcc?, subject?, text } the person's New mail, sent as a new Gmail
//                                              thread in code (403 for agents) → { thread?, messageId, url }
//   POST   /api/inbox/sync                     read every channel now
//   POST   /api/inbox/rules                    { rules } the person's sorting rules, given to every conversation's agent (the person or their agents)
//   POST   /api/inbox/auto                     { on?, provider?, model? } the Inbox manager on/off and its model (person only)
//   POST   /api/inbox/sources                  { channel, account, label?, connector?, level? } → a new channel; the Inbox manager studies the style
//   POST   /api/inbox/sources/:id              { label?, level?, style? } (style: the person's own edit of the profile)
//   DELETE /api/inbox/sources/:id              the channel and its threads
//   POST   /api/inbox/sources/:id/study        study the writing style again
//   POST   /api/inbox/sources/:id/style        { style, samples } | { error } (the study's result)
//   POST   /api/inbox/threads                  { source, ext, subject?, url?, people?, summary?, state?, draft?, messages? } → upsert;
//                                              a new message from someone else goes to the Inbox manager's next round (when on)
//   GET    /api/inbox/threads/:id              the whole thread
//   POST   /api/inbox/threads/:id              { state?, draft?, waits?, researching?, unread?, snoozeUntil?, summary? }
//   POST   /api/inbox/threads/:id/gmail        { op: star|unstar|trash|untrash|labels, add?, remove? } the person's own, in Gmail
//   GET    /api/inbox/threads/:id/labels       the channel's Gmail labels (?fresh=1)
//   POST   /api/inbox/threads/:id/slack        { op: react, ts, name, on } the person's own reaction in Slack (403 for agents)
//   GET    /api/inbox/threads/:id/slack-members the Slack workspace's people for @mentions (avatars via the image proxy)
//   GET    /api/inbox/threads/:id/slack        the Slack conversation as it looks (names, avatars via the image proxy, files, reactions, emoji)
//   GET    /api/inbox/threads/:id/mail         the mail as it looks (HTML with proxied images, recipients, files, labels)
//   POST   /api/inbox/threads/:id/send         { text?, mode?, msg?, to?, cc?, files? } → Gmail and Slack: Taskdesk sends it (inboxsync.ts); others: the thread's session
//   POST   /api/inbox/threads/:id/sent         { messageId?, url? } | { error } (the session's report); without a draft
//                                              { text, messageId?, url?, state? }: a message the agent sent itself, shown at once
//   POST   /api/inbox/threads/:id/research     research and draft now (its own chat when it has one, else the Inbox manager)
//   POST   /api/inbox/threads/:id/session      { text? } the thread's session (made when missing; with `text` it starts with
//                                              that message of the person's) → { task }
//   DELETE /api/inbox/threads/:id
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import { composeInCode, composeTooLong, fetchInCode, gmailInCode, gmailLabels, searchInCode, type GmailOp, mirrorActions, mirrorInCode, type MirrorState, readableConnectors, readMailInCode, readSlackInCode, sendInCode, slackMembersInCode, slackReactInCode, sendInput, type SendHow, sendsInCode, startInboxSync, syncPerson, syncSoon } from '../inboxsync.ts';
import { briefThread as brief, threadOfTask, addSource, autoOf, rulesOf, setRules, findThread, linkThreadTask, markResearching, markSent, markStudying, readInbox, recordSent, setAuto, removeSource, removeThread, requestSend, setStyle, updateSource, updateThread, upsertThread, wakeSnoozed, type InboxSource, type InboxThread } from '../inbox.ts';
import { channelName, slackReplyTarget, styleStudyPrompt } from '../../web/inbox-rules.ts';
import { gmailQuery, parseSearch, searchThreads, slackQuery } from '../../web/inboxsearch.ts';
import { contactsOf } from '../../web/mailcompose.ts';
import { isAutoAddress } from '../../kit/lib/inboxsync.mjs';
import { send, stop } from '../runner.ts';
import { askManager, draftModel, homeFor, managerRound, stopManager, toManager } from '../inboxmanager.ts';
import { imageLinks, imagePath } from '../mailimg.ts';
import { slackForView } from '../slackview.ts';
import { userName } from '../settings.ts';
import { getPerson, isMultiplayer, listPeople } from '../people.ts';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createTask, getTask, listTasks, onChange, updateTask, type Task } from '../store.ts';
import { settleFollowUps, startOutbox, type OutItem, type SendResult as OutSendResult } from '../inboxsend.ts';
import { agendaFor } from '../inboxcalendar.ts';
import { dayOf, parseDay, zoneOf } from '../../web/inboxcalendar.ts';
import { clip } from '../../web/imagerefs.ts';

// ---- Sessions: a conversation's own chat (only when the person opens one); everything else is the Inbox manager's ----

export { draftModel };

const live = (id: string | undefined): Task | undefined => {
  const t = id ? getTask(id) : undefined;
  return t && t.status !== 'archived' ? t : undefined;
};

/** A conversation's own chat (a task that stays out of the task lists until the person writes in it), started with `text`. */
async function startSession(person: string | null, title: string, text: string): Promise<Task> {
  const m = await draftModel(person);
  const task = createTask({ prompt: text, cwd: homeFor(person), provider: m.provider, model: m.model, channel: 'inbox', title: clip(title, 90), ...(person ? { owner: person } : {}) });
  void send(task.id, text, 'continue', 'system').catch((e: Error) => console.error(`[inbox] ${task.id}: ${e.message}`));
  return task;
}

/** Message the thread's own session, or start it. Only for the person's own asks (A, Shorter, More formal) (and what goes to that chat
 *  once it is there): new messages, drafts and style studies go to the Inbox manager (inboxmanager.ts). */
async function toThread(person: string | null, t: InboxThread, text: string): Promise<string> {
  // A session put away with its conversation (Done) comes back with it: same chat, same history.
  const put = t.task ? getTask(t.task) : undefined;
  if (put && put.status === 'archived') updateTask(put.id, { status: 'input', pending: null });
  const cur = live(t.task);
  if (cur) {
    void send(cur.id, text, 'continue', 'system').catch(() => {});
    return cur.id;
  }
  const task = await startSession(person, t.subject || t.people.join(', ') || 'Conversation', text);
  linkThreadTask(person, t.id, task.id);
  return task.id;
}

/** The person's first message in a conversation's chat (the right side's reply box): the chat starts with it, as their
 *  own message (so it joins their lists); the agent alone reads which conversation it is about. A chat that is there
 *  already (also one put away with its conversation) gets the message as usual. */
async function chatMessage(person: string | null, t: InboxThread, text: string): Promise<string> {
  const put = t.task ? getTask(t.task) : undefined;
  if (put && put.status === 'archived') updateTask(put.id, { status: 'input', pending: null });
  const cur = live(t.task);
  if (cur) {
    void send(cur.id, text, 'continue', 'person').catch(() => {});
    return cur.id;
  }
  const m = await draftModel(person);
  const title = (t.subject || t.people.join(', ') || 'Conversation').slice(0, 90);
  const task = createTask({ prompt: text, cwd: homeFor(person), provider: m.provider, model: m.model, channel: 'inbox', title, ...(person ? { owner: person } : {}) });
  linkThreadTask(person, t.id, task.id);
  const context = `[Taskdesk Inbox: ${userName(person) || 'the person'} writes about thread ${t.id}${t.subject ? ` "${t.subject}"` : ''}. Read it first (GET /api/inbox/threads/${t.id}), then answer their message below.]`;
  void send(task.id, text, 'continue', 'person', undefined, { context }).catch((e: Error) => console.error(`[inbox] ${task.id}: ${e.message}`));
  return task.id;
}

const researchText = (t: InboxThread, s: InboxSource | undefined, name: string) =>
  `[Taskdesk Inbox: ${name} asks for a draft in thread ${t.id}${t.subject ? ` "${t.subject}"` : ''} (${s ? `${channelName(s.channel)} · ${s.account}` : 'channel'}).] Read it, research what the answer needs and write the reply draft, or say with "waits" what you need (your instructions say how). Then one line here.`;

/** What the person (or an agent) did in the Inbox, done in the real mailbox too (inboxsync.ts mirrorActions). */
export async function mirror(person: string | null, before: MirrorState | undefined, t: InboxThread) {
  const s = readInbox(person).sources.find((x) => x.id === t.source);
  if (s) await mirrorInCode(person, t, s, mirrorActions(before, t, s.channel));
}
const stateOf = (t: InboxThread | undefined): MirrorState | undefined => (t ? { state: t.state, unread: t.unread, snoozeUntil: t.snoozeUntil } : undefined);

/** The person put a conversation away (Done): its session goes to the archive too, and stops if it still works.
 *  It comes back with the conversation's next message (toThread). */
export function archiveSession(t: Pick<InboxThread, 'task'>): boolean {
  const task = live(t.task);
  if (!task) return false;
  stop(task.id);
  updateTask(task.id, { status: 'archived', pending: null, remindAt: null });
  return true;
}

/** "Draft it for me" (the person's click): the conversation's own chat when it has one, else the Inbox manager, now
 *  (also while the manager is off). */
export async function research(person: string | null, threadId: string): Promise<string | null> {
  const t = findThread(person, threadId);
  if (!t) return null;
  const s = readInbox(person).sources.find((x) => x.id === t.source);
  const text = researchText(t, s, userName(person) || 'the person');
  // Its own chat (also one put away with it: it comes back, toThread).
  if (t.task && getTask(t.task)) {
    markResearching(person, t.id, true);
    return toThread(person, t, text);
  }
  return toManager(person, t, text);
}

/** Study the person's writing style in one channel: the Inbox manager does it. */
async function study(person: string | null, s: InboxSource): Promise<boolean> {
  markStudying(person, s.id);
  await askManager(person, styleStudyPrompt(s, userName(person) || 'the person'));
  return true;
}

/** What the agent is told when the person presses Send: send exactly this text, then report. */
export function sendNote(t: InboxThread, s: InboxSource, name: string): string {
  const d = t.draft!;
  return [
    `[Taskdesk Inbox: ${name} pressed Send on thread ${t.id} (${channelName(s.channel)} · ${s.account}${s.connector ? `, connector ${s.connector}` : ''}; conversation ${t.ext}${t.subject ? `, "${t.subject}"` : ''}${d.to ? `; to ${d.to}` : ''}).]`,
    s.channel === 'slack'
      ? (() => {
          const r = slackReplyTarget(t);
          return `Send exactly the text between the lines as ${name}, as a thread reply in Slack: channel ${r.channel}${r.threadTs ? `, thread_ts ${r.threadTs}` : ''} (with the slack connector: conversations_add_message with channel_id and thread_ts). Always in the thread, never a new top-level message. Do not change a word.`;
        })()
      : `Send exactly the text between the lines as ${name}, as a reply in that same conversation (in a mail thread a reply to its newest message). Do not change a word.`,
    '-----',
    d.text,
    '-----',
    `Then report it: api POST /api/inbox/threads/${t.id}/sent with {"messageId": "<the sent message's id>", "url": "<its link, if any>"}, or {"error": "<why it failed>"}. No card.`,
  ].join('\n');
}

// ---- Search (docs/inbox.md "Search") ----

export type RemoteHit = { source: string; ext: string; subject: string; from: string; at: number; snippet: string; url: string; count?: number; unread?: boolean; starred?: boolean; inbox?: boolean; known?: string };

/** The Inbox's search: the known threads that match (whole threads: the page itself only has each one's newest
 *  message), and each Gmail and Slack channel's own search of the whole mailbox; a hit the Inbox has names its thread
 *  (`known`), so the page shows it once. Read only. */
export async function search(person: string | null, q: string): Promise<{ q: string; local: string[]; remote: RemoteHit[]; errors: { source: string; error: string }[] }> {
  q = q.trim().slice(0, 500);
  const d = readInbox(person);
  if (!q) return { q, local: [], remote: [], errors: [] };
  const parsed = parseSearch(q);
  const now = Date.now();
  const local = searchThreads(d.threads, parsed, now).slice(0, 200).map((t) => t.id);
  const byExt = new Map(d.threads.map((t) => [`${t.source}|${t.ext}`, t]));
  const errors: { source: string; error: string }[] = [];
  const remote = (
    await Promise.all(
      d.sources
        .filter((s) => sendsInCode(s))
        .map(async (s) => {
          const sq = s.channel === 'slack' ? slackQuery(q) : gmailQuery(q);
          if (!sq) return [];
          const r = await searchInCode(person, s, sq);
          if (!r.ok) {
            errors.push({ source: s.id, error: r.error ?? 'failed' });
            return [];
          }
          const hits: RemoteHit[] = [];
          for (const h of r.hits ?? []) {
            const thread = byExt.get(`${s.id}|${h.ext}`);
            // A connector cannot apply Taskdesk's local snooze state.
            const snoozed = (thread?.snoozeUntil ?? 0) > now;
            if (parsed.in === 'snoozed' && !snoozed) continue;
            if (parsed.excludeLater && snoozed) continue;
            hits.push({ ...h, source: s.id, ...(thread ? { known: thread.id } : {}) });
          }
          return hits;
        }),
    )
  )
    .flat()
    .sort((a, b) => b.at - a.at);
  return { q, local, remote, errors };
}

/** A search result the person opens: the thread the Inbox has, else (Gmail, Slack) the thread read whole and added. It was
 *  found outside the Inbox, so it goes to the Archive unless Gmail has it in the inbox; no session starts for it. */
export async function openResult(person: string | null, body: Record<string, unknown>): Promise<{ thread: InboxThread } | { status: number; error: string }> {
  const sourceId = typeof body.source === 'string' ? body.source : '';
  const ext = typeof body.ext === 'string' ? body.ext.slice(0, 400) : '';
  const d = readInbox(person);
  const s = d.sources.find((x) => x.id === sourceId);
  if (!s || !ext) return { status: 404, error: 'No such channel or conversation' };
  const have = d.threads.find((t) => t.source === s.id && t.ext === ext);
  if (have) return { thread: have };
  if (!sendsInCode(s)) return { status: 400, error: 'Only Gmail and Slack read through a connector open here; open it in the channel itself.' };
  const r = await fetchInCode(person, s, ext);
  if (!r.ok || !r.thread) return { status: 400, error: r.error ?? 'Could not read the mail thread' };
  const t = r.thread;
  const { incoming: _incoming, ...up } = upsertThread(person, { source: s.id, ext: t.ext, subject: t.subject, url: t.url, people: t.people, messages: t.messages, state: t.inbox ? (t.auto ? 'fyi' : t.mine ? 'handled' : 'needs') : 'done' });
  const thread = t.unread ? up : updateThread(person, up.id, { unread: false }, 'person');
  return { thread };
}

/** The person's New mail: sent in code through the channel's Gmail connector, then the new thread is read in (to the
 *  Archive: it is not in the Gmail inbox; a reply brings it back), so it shows at once. Agents never get here. */
// One send per draft attempt (`key`, made by the page per attempt): a second request with the same key (a double click,
// a retry after a lost answer) gets the first one's answer and never sends again. Kept 10 minutes.
const composing = new Map<string, { at: number; p: Promise<{ status: number; body: Record<string, unknown> }> }>();
export async function compose(person: string | null, body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
  const key = typeof body.key === 'string' && /^[\w-]{8,80}$/.test(body.key) ? `${person ?? ''}|${body.key}` : null;
  const now = Date.now();
  for (const [k, v] of composing) if (now - v.at > 10 * 60_000) composing.delete(k);
  const had = key ? composing.get(key) : undefined;
  if (had) return had.p;
  const p = composeOnce(person, body);
  if (key) composing.set(key, { at: now, p });
  return p;
}
async function composeOnce(person: string | null, body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
  const long = composeTooLong(body);
  if (long) return { status: 400, body: { error: long } };
  const s = readInbox(person).sources.find((x) => x.id === body.source);
  if (!s) return { status: 404, body: { error: 'No such channel' } };
  if (s.channel !== 'email' || !sendsInCode(s)) return { status: 400, body: { error: 'New mail goes out through a Gmail connector.' } };
  const r = await composeInCode(person, s, body);
  // A send that may have left: 502 with `unsure`, so the page asks before a second send.
  if (!r.ok) return /^Not sure it went out/.test(r.error ?? '') ? { status: 502, body: { error: r.error, unsure: true } } : { status: 400, body: { error: r.error ?? 'Could not send' } };
  let thread: InboxThread | undefined;
  if (r.threadId) {
    const o = await openResult(person, { source: s.id, ext: r.threadId }).catch(() => null);
    if (o && 'thread' in o) thread = o.thread;
  }
  return { status: 200, body: { ok: true, messageId: r.messageId, url: r.url, to: r.to, ...(thread ? { thread: brief(thread) } : {}) } };
}

/** One Send of the person in a conversation, now: Reply, Reply all, Forward (mail), a thread reply (Slack), or handed
 *  to the conversation's agent (other channels). The route's Send and a send that waited (server/inboxsend.ts: the
 *  undo window, Send later) both go through here. Never an agent's (the callers check). */
// What one Send may hold, checked before anything changes: longer is refused (the draft stays), never cut. The text
// is the draft's own size (`setDraftOn`), below Slack's 40,000 characters per message and Gmail's 25 MB per mail; a
// recipient field is what `sendInput` keeps of it (a cut address could be another real one).
const SEND_MAX = { text: 20_000, line: 2000 };
export function sendTooLong(body: Record<string, unknown>): string | null {
  const len = (v: unknown) => (typeof v === 'string' ? v.length : 0);
  if (len(body.to) > SEND_MAX.line || len(body.cc) > SEND_MAX.line) return 'Too many recipients in one field.';
  if (len(body.text) > SEND_MAX.text) return `The text is too long for one message (at most ${SEND_MAX.text.toLocaleString('en-US')} characters).`;
  return null;
}
export async function sendNow(person: string | null, id: string, body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
  const long = sendTooLong(body);
  if (long) return { status: 400, body: { error: long } };
  const was = stateOf(findThread(person, id));
  // The person's own compose: Reply (sender only), Reply all, Forward, and recipients they typed (mail only).
  const how: SendHow = { mode: body.mode as SendHow['mode'], msg: body.msg as string, to: body.to as string, cc: body.cc as string, files: body.files, broadcast: body.broadcast };
  if (how.mode === 'forward') {
    const cur = findThread(person, id);
    const src = cur && readInbox(person).sources.find((s) => s.id === cur.source);
    if (!cur || !src) return { status: 404, body: { error: 'No such thread' } };
    if (src.channel !== 'email' || !sendsInCode(src)) return { status: 400, body: { error: 'Forward works for mail read through a Gmail connector.' } };
    if (typeof how.to !== 'string' || !how.to.includes('@')) return { status: 400, body: { error: 'Name who to forward it to.' } };
    const text = typeof body.text === 'string' ? body.text : '';
    const r = await sendInCode(person, sendInput(cur, src, text, how));
    if (!r.ok) return { status: 400, body: { error: r.error ?? 'Could not forward' } };
    const sent = recordSent(person, id, { messageId: r.messageId, url: r.url, text: `Fwd → ${how.to}${r.files ? ` (${r.files === 1 ? '1 attachment' : `${r.files} attachments`})` : ''}${text.trim() ? `\n\n${text}` : ''}`, to: how.to });
    // Attachments too big to go along: the app names them.
    return { status: 200, body: (r.skipped?.length ? { ...sent, skipped: r.skipped } : sent) as unknown as Record<string, unknown> };
  }
  // As createSend refuses it, for a send that already waited: never back to the sender the person took out of To.
  if (typeof how.to === 'string' && !how.to.trim()) return { status: 400, body: { error: 'Name who it goes to.' } };
  const { thread, source } = requestSend(person, id, body.text);
  if (sendsInCode(source)) {
    // Gmail and Slack: Taskdesk sends the exact text itself (Slack always as a thread reply), then records it.
    const text = thread.draft!.text;
    const r = await sendInCode(person, sendInput(thread, source, text, how));
    const after = markSent(person, id, r.ok ? { messageId: r.messageId, url: r.url } : { error: r.error ?? 'Could not send' }, text);
    await mirror(person, was, after);
    return { status: 200, body: after as unknown as Record<string, unknown> };
  }
  // Another channel: its own chat sends it when it has one, else the Inbox manager.
  const note = sendNote(thread, source, userName(person) || 'the person');
  if (thread.task && getTask(thread.task)) await toThread(person, thread, note);
  else await toManager(person, thread, note, false);
  return { status: 200, body: (findThread(person, id) ?? thread) as unknown as Record<string, unknown> };
}

/** A send that waited (undo window, Send later; server/inboxsend.ts) goes out through the same paths as a Send now. A
 *  draft written in the conversation while it waited (the agent's, or the person's next one) stays. */
export async function sendHeld(person: string | null, item: OutItem): Promise<OutSendResult> {
  if (item.kind === 'compose') {
    const r = await compose(person, { ...item.body, source: item.source, key: item.id });
    const b = r.body as { error?: string; unsure?: boolean; messageId?: string; url?: string; thread?: { id?: string } };
    return r.status === 200 ? { ok: true, messageId: b.messageId, url: b.url, thread: b.thread?.id } : { ok: false, error: b.error ?? 'Could not send', unsure: !!b.unsure };
  }
  const t = findThread(person, item.thread ?? '');
  if (!t) return { ok: false, error: 'The conversation is gone.' };
  const forward = item.body.mode === 'forward';
  const other = !forward && t.draft && t.draft.state === 'ready' && t.draft.text !== item.body.text ? t.draft : null;
  // The other draft goes back after the send, also after one that failed (the failed text stays in the outbox's
  // failed list; giveBack then keeps this draft).
  const putBack = () => {
    if (!other) return;
    try {
      updateThread(person, t.id, { draft: other.text }, other.by);
    } catch {}
  };
  let r: Awaited<ReturnType<typeof sendNow>>;
  try {
    r = await sendNow(person, t.id, { ...item.body });
  } catch (e) {
    // Refused before anything left (e.g. a Send of the same conversation runs right now).
    putBack();
    return { ok: false, error: (e as Error).message };
  }
  const b = r.body as { error?: string; draft?: { state?: string; error?: string }; messages?: { id: string; url?: string; fromMe?: boolean }[] };
  // Read the answer before the draft goes back (the answer may be the thread itself).
  const failed: OutSendResult | null =
    r.status !== 200 ? { ok: false, error: b.error ?? 'Could not send' } : b.draft?.state === 'failed' ? { ok: false, error: b.draft.error ?? 'Could not send', unsure: /^Not sure it went out/.test(b.draft.error ?? '') } : null;
  putBack();
  if (failed) return failed;
  // An undo-window reply put the conversation in Done locally at Send without touching Gmail yet; mirror it now that it sent.
  if (!forward && item.undo && item.before) {
    const after = findThread(person, t.id);
    if (after) void mirror(person, { state: item.before.state as InboxThread['state'], unread: item.before.unread, snoozeUntil: item.before.snoozeUntil ?? undefined }, after).catch(() => {});
  }
  const mine = b.messages?.filter((m) => m.fromMe).at(-1);
  return { ok: true, messageId: mine?.id, url: mine?.url };
}

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[0] !== 'api' || parts[1] !== 'inbox') return false;
    const person = ctx.person;
    const by = ctx.actor.kind === 'agent' || ctx.via ? 'agent' : 'person';
    try {
      if (parts.length === 2 && method === 'GET') {
        const d = readInbox(person);
        return json(res, 200, { sources: d.sources, threads: d.threads.map(brief), rules: d.rules ?? '', auto: { ...autoOf(person), resolved: await draftModel(person).catch(() => null) } });
      }
      if (parts[2] === 'auto' && parts.length === 3 && method === 'POST') {
        if (by === 'agent') return json(res, 403, { error: 'Only the person changes how drafts are made.' });
        const was = autoOf(person).on;
        const a = setAuto(person, await readBody(req));
        // On: the Inbox manager (made now) starts its first round. Off: a round that runs stops.
        if (a.on && !was) void managerRound(person).catch((e: Error) => console.error(`[inbox-manager] ${e.message}`));
        if (!a.on && was) stopManager(person);
        return json(res, 200, { ...a, resolved: await draftModel(person, a).catch(() => null) });
      }
      if (parts[2] === 'rules' && parts.length === 3 && method === 'POST') {
        // The person or any of their agents (the person's choice: agents do everything a person can).
        return json(res, 200, { rules: setRules(person, (await readBody(req)).rules) });
      }
      if (parts[2] === 'search' && parts.length === 3 && method === 'GET') return json(res, 200, await search(person, url.searchParams.get('q') ?? ''));
      if (parts[2] === 'open' && parts.length === 3 && method === 'POST') {
        const r = await openResult(person, await readBody(req));
        return 'error' in r ? json(res, r.status, { error: r.error }) : json(res, 200, brief(r.thread));
      }
      if (parts[2] === 'connectors' && parts.length === 3 && method === 'GET') return json(res, 200, { connectors: await readableConnectors(person) });
      if (parts[2] === 'calendar' && parts.length === 3 && method === 'GET') {
        const tz = zoneOf(url.searchParams.get('tz'));
        const asked = url.searchParams.get('day');
        const day = asked ? parseDay(asked) : dayOf(Date.now(), tz);
        if (!day) return json(res, 400, { error: 'day: YYYY-MM-DD' });
        return json(res, 200, await agendaFor(person, day, tz, { fresh: url.searchParams.get('fresh') === '1' }));
      }
      if (parts[2] === 'contacts' && parts.length === 3 && method === 'GET') {
        const d = readInbox(person);
        const mail = new Set(d.sources.filter((x) => x.channel === 'email').map((x) => x.id));
        return json(res, 200, { contacts: contactsOf(d.threads.filter((t) => mail.has(t.source)), d.sources.map((x) => x.account), 500, isAutoAddress) });
      }
      if (parts[2] === 'compose' && parts.length === 3 && method === 'POST') {
        if (by === 'agent') return json(res, 403, { error: 'Only the person sends a new mail (their own Send in New mail).' });
        const r = await compose(person, await readBody(req));
        return json(res, r.status, r.body);
      }
      if (parts[2] === 'sync' && parts.length === 3 && method === 'POST') {
        if (by === 'agent') return json(res, 403, { error: 'Only the person starts a sync; Taskdesk reads every 2 minutes by itself.' });
        await syncPerson(person);
        return json(res, 200, { sources: readInbox(person).sources.map((s) => ({ id: s.id, sync: s.sync })) });
      }
      if (parts[2] === 'sources') {
        if (parts.length === 3 && method === 'POST') {
          const { source, created } = addSource(person, await readBody(req));
          const studying = created && autoOf(person).on && (await study(person, source));
          // Its first messages come in at once when the person added it (an agent's channel waits for the next run).
          if (created && by !== 'agent') void syncPerson(person);
          return json(res, 200, { source: readInbox(person).sources.find((s) => s.id === source.id) ?? source, created, studying });
        }
        const id = parts[3];
        if (parts.length === 4 && method === 'POST') return json(res, 200, updateSource(person, id, await readBody(req)));
        if (parts.length === 4 && method === 'DELETE') {
          removeSource(person, id);
          return json(res, 200, { ok: true });
        }
        if (parts[4] === 'study' && method === 'POST') {
          const s = readInbox(person).sources.find((x) => x.id === id);
          if (!s) return json(res, 404, { error: 'No such channel' });
          await study(person, s);
          return json(res, 200, { ok: true });
        }
        if (parts[4] === 'style' && method === 'POST') return json(res, 200, setStyle(person, id, await readBody(req)));
      }
      if (parts[2] === 'threads') {
        if (parts.length === 3 && method === 'POST') {
          const body = await readBody(req);
          const prev = stateOf(typeof body.source === 'string' && typeof body.ext === 'string' ? readInbox(person).threads.find((x) => x.source === body.source && x.ext === body.ext) : undefined);
          const { incoming, ...t } = upsertThread(person, body);
          await mirror(person, prev, t as InboxThread);
          // A new message from someone else: the Inbox manager's next round (when it is on and idle).
          if (incoming) void managerRound(person).catch((e: Error) => console.error(`[inbox-manager] ${e.message}`));
          // A reply from someone else ends a "remind me if no reply" (server/inboxsend.ts).
          if (incoming) await settleFollowUps(person).catch(() => 0);
          return json(res, 200, brief(findThread(person, t.id) ?? t));
        }
        const id = parts[3];
        if (parts.length === 4 && method === 'GET') {
          const t = findThread(person, id);
          return t ? json(res, 200, t) : json(res, 404, { error: 'No such thread' });
        }
        // The mail as it looks (HTML, recipients, attachments), read from Gmail when the person opens the thread.
        if (parts[4] === 'mail' && parts.length === 5 && method === 'GET') {
          const t = findThread(person, id);
          const src = t && readInbox(person).sources.find((s) => s.id === t.source);
          if (!t || !src) return json(res, 404, { error: 'No such thread' });
          const mail = await readMailInCode(person, t, src);
          // Remote images load through Taskdesk (mailimg.ts): each address of the mail signed for this person.
          return json(res, 200, mail.ok && mail.messages ? { ...mail, messages: mail.messages.map((m) => (m.html ? { ...m, images: imageLinks(person, m.html) } : m)) } : mail);
        }
        // The Slack conversation as it looks, read from Slack when the person opens the thread.
        if (parts[4] === 'slack' && parts.length === 5 && method === 'GET') {
          const t = findThread(person, id);
          const src = t && readInbox(person).sources.find((s) => s.id === t.source);
          if (!t || !src) return json(res, 404, { error: 'No such thread' });
          // Avatars and custom emoji are public addresses: they load through the image proxy, signed for this person.
          return json(res, 200, slackForView(await readSlackInCode(person, t, src, url.searchParams.get('fresh') === '1'), (a) => imagePath(person, a)));
        }
        if (parts[4] === 'slack-members' && parts.length === 5 && method === 'GET') {
          const t = findThread(person, id);
          const src = t && readInbox(person).sources.find((s) => s.id === t.source);
          if (!t || !src) return json(res, 404, { error: 'No such thread' });
          return json(res, 200, slackForView(await slackMembersInCode(person, src), (a) => imagePath(person, a)));
        }
        // A reaction in Slack itself (the person's own click; never an agent's), on a message of this conversation.
        if (parts[4] === 'slack' && parts.length === 5 && method === 'POST') {
          const t = findThread(person, id);
          const src = t && readInbox(person).sources.find((s) => s.id === t.source);
          if (!t || !src) return json(res, 404, { error: 'No such thread' });
          if (by === 'agent') return json(res, 403, { error: 'Only the person reacts in Slack.' });
          const body = await readBody(req);
          if (body.op !== 'react' || typeof body.ts !== 'string' || typeof body.name !== 'string') return json(res, 400, { error: 'Unknown action' });
          if (!t.messages.some((m) => m.id === body.ts)) return json(res, 400, { error: 'Not a message of this conversation' });
          const r = await slackReactInCode(person, t, src, body.ts, body.name, body.on !== false);
          return r.ok ? json(res, 200, { ok: true }) : json(res, 400, { error: r.error ?? 'Slack did not take it' });
        }
        // Star, trash and labels in Gmail itself (the person's own click; never an agent's).
        if ((parts[4] === 'gmail' && method === 'POST') || (parts[4] === 'labels' && method === 'GET')) {
          const t = findThread(person, id);
          const src = t && readInbox(person).sources.find((s) => s.id === t.source);
          if (!t || !src) return json(res, 404, { error: 'No such thread' });
          if (parts[4] === 'labels') return json(res, 200, await gmailLabels(person, src, url.searchParams.get('fresh') === '1'));
          if (by === 'agent') return json(res, 403, { error: 'Only the person stars, trashes or labels a mail.' });
          const body = await readBody(req);
          const op = body.op as GmailOp;
          if (!['star', 'unstar', 'trash', 'untrash', 'labels'].includes(op)) return json(res, 400, { error: 'Unknown action' });
          const r = await gmailInCode(person, t, src, op, body.add, body.remove);
          return r.ok ? json(res, 200, { ok: true }) : json(res, 400, { error: r.error ?? 'Gmail did not take it' });
        }
        if (parts.length === 4 && method === 'POST') {
          const body = await readBody(req);
          const was = stateOf(findThread(person, id));
          const t = updateThread(person, id, body, by);
          // Mirror to Gmail/Slack in the background so Archive, Later and Read/Unread return at once.
          void mirror(person, was, t).catch(() => {});
          // Also when the thread was Done already (the sync puts a conversation the person answered last there): the click counts.
          if (by === 'person' && body.state === 'done') archiveSession(t);
          // Back from Done (or its undo): the session comes back too.
          if (by === 'person' && was?.state === 'done' && t.state !== 'done') {
            const put = t.task ? getTask(t.task) : undefined;
            if (put && put.status === 'archived') updateTask(put.id, { status: 'input', pending: null });
          }
          // Snooze and its session's reminder are one: the session hides until the same time, or comes back with it.
          if (by === 'person' && body.snoozeUntil !== undefined) snoozeSession(t);
          // An agent that sorts a conversation has often just written in it: its message shows without waiting 2 minutes.
          if (by === 'agent') syncSoon(person);
          return json(res, 200, t);
        }
        if (parts.length === 4 && method === 'DELETE') {
          removeThread(person, id);
          return json(res, 200, { ok: true });
        }
        if (parts[4] === 'send' && method === 'POST') {
          if (by === 'agent') return json(res, 403, { error: 'Only the person sends a draft (their Send). Send it yourself with the connector, then report it with /sent.' });
          const r = await sendNow(person, id, await readBody(req));
          return json(res, r.status, r.body);
        }
        if (parts[4] === 'sent' && method === 'POST') {
          const was = stateOf(findThread(person, id));
          const t = markSent(person, id, await readBody(req));
          await mirror(person, was, t);
          syncSoon(person); // the channel's own copy (its id and link) replaces the one recorded here
          return json(res, 200, t);
        }
        // "Draft it for me", or research again: its own chat or the Inbox manager works on it now (also while the manager is off).
        if (parts[4] === 'research' && method === 'POST') {
          if (!findThread(person, id)) return json(res, 404, { error: 'No such thread' });
          const task = await research(person, id);
          return json(res, 200, { task, thread: findThread(person, id) });
        }
        // Open the thread's own chat (to ask about it): the only way a conversation gets a session of its own.
        if (parts[4] === 'session' && method === 'POST') {
          const t = findThread(person, id);
          if (!t) return json(res, 404, { error: 'No such thread' });
          const body = await readBody(req).catch(() => ({}) as Record<string, unknown>);
          const text = typeof body.text === 'string' ? body.text.trim() : '';
          if (text) return json(res, 200, { task: await chatMessage(person, t, text) });
          const cur = live(t.task);
          if (cur) return json(res, 200, { task: cur.id });
          const task = await toThread(person, t, `[Taskdesk Inbox: ${userName(person) || 'the person'} opened thread ${t.id} to talk about it.] Read the thread (GET /api/inbox/threads/${t.id}) and wait for their message; say in one line that you are ready.`);
          return json(res, 200, { task });
        }
      }
    } catch (e) {
      return json(res, 400, { error: (e as Error).message });
    }
    return json(res, 404, { error: 'Not found' });
  });
}

/** The conversation's snooze, set on its session as the same reminder (or removed with it). */
export function snoozeSession(t: Pick<InboxThread, 'task' | 'snoozeUntil' | 'state'>) {
  const task = t.task ? getTask(t.task) : undefined;
  if (!task) return;
  const until = t.snoozeUntil && t.snoozeUntil > Date.now() ? t.snoozeUntil : null;
  if ((task.remindAt ?? null) === until) return;
  if (until) updateTask(task.id, { remindAt: until, status: task.status === 'archived' ? 'input' : task.status });
  else if (task.remindAt) updateTask(task.id, { remindAt: null });
}

/**
 * A conversation and its session always go together, also when the person acts on the session (its Archive, Later,
 * Unarchive, a reminder that fires; the task list, the iPhone, an agent): the conversation follows, in the Inbox and in
 * the real mailbox (`mirror`). The other way round is in the thread route above (Done, snooze). Only changes count
 * (`seen`), so a thread the sync put in Done on its own leaves its session as it is.
 */
type Seen = { archived: boolean; remindAt: number | null };
const seen = new Map<string, Seen>();
const seenOf = (task: Task): Seen => ({ archived: task.status === 'archived', remindAt: task.remindAt && task.remindAt > Date.now() ? task.remindAt : null });

export function followSession(task: Task, was: Seen | undefined, now = Date.now()): Parameters<typeof updateThread>[2] | null {
  const person = task.owner ?? null;
  const t = threadOfTask(person, task.id);
  if (!t || !was) return null;
  const is = seenOf(task);
  const snoozed = !!t.snoozeUntil && t.snoozeUntil > now;
  if (is.archived && !was.archived) return t.state === 'done' && !t.snoozeUntil ? null : { state: 'done', unread: false, snoozeUntil: null };
  if (!is.archived && was.archived && t.state === 'done' && !snoozed) return { state: t.draft ? 'draft' : 'needs', ...(t.snoozeUntil ? { snoozeUntil: null } : {}) };
  if (is.remindAt && is.remindAt !== was.remindAt && is.remindAt !== t.snoozeUntil) return { snoozeUntil: is.remindAt };
  if (!is.remindAt && was.remindAt && snoozed && !is.archived) return { snoozeUntil: null, unread: true, ...(t.state === 'done' ? { state: t.draft ? 'draft' : 'needs' } : {}) };
  return null;
}

export function pairSessions() {
  for (const task of listTasks()) if (task.channel === 'inbox') seen.set(task.id, seenOf(task));
  onChange((msg) => {
    const m = msg as { type?: string; task?: Task };
    if (m.type !== 'task' || m.task?.channel !== 'inbox') return;
    const task = m.task;
    const was = seen.get(task.id);
    seen.set(task.id, seenOf(task));
    try {
      const fields = followSession(task, was);
      if (!fields) return;
      const person = task.owner ?? null;
      const t = threadOfTask(person, task.id)!;
      const before = stateOf(t);
      const after = updateThread(person, t.id, fields, 'person');
      void mirror(person, before, after).catch(() => {});
    } catch (e) {
      console.error(`[inbox] pair ${task.id}: ${(e as Error).message}`);
    }
  });
}

/** Snoozed threads come back when their time is up (every minute, for every person); the channels are read every 2 minutes. */
export function startInboxTimer() {
  const tick = () => {
    const people = isMultiplayer() ? listPeople().map((p) => p.id) : [null];
    for (const p of people) {
      try {
        // A snooze that ends: the mail is back in the real inbox too, unread.
        for (const t of wakeSnoozed(p)) void mirror(p, { state: 'done', unread: false, snoozeUntil: 1 }, t);
      } catch {
        /* a file that does not read stays as it is */
      }
    }
  };
  setInterval(tick, 60_000).unref();
  pairSessions();
  // Undo send, Send later, "Remind me if no reply": held on the service, sent through sendNow and compose.
  startOutbox({ send: sendHeld, mirror });
  startInboxSync();
}
