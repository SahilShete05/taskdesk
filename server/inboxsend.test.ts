// Send timing in the Inbox (server/inboxsend.ts, routes/inboxsend.ts, docs/inbox.md "Send timing"): Undo send, Send
// later and "Remind me if no reply", against a fake Gmail and a fake clock. A send is held on the service, goes out once,
// a restart sends it or fails it clearly, a reply ends a reminder, and only the person's own click sends (agents 403).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-inboxsend-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_KIT_HOME = path.join(dir, 'kit');
process.env.XDG_CACHE_HOME = path.join(dir, 'cache');
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_INBOX_SYNC = 'off';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
fs.mkdirSync(path.join(dir, 'kit', 'google'), { recursive: true });
fs.writeFileSync(path.join(dir, 'kit', 'connectors.json'), JSON.stringify({ connectors: { 'google-demo': { recipe: 'google', type: 'stdio', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } } } }));
fs.writeFileSync(path.join(dir, 'kit', 'google', 'me@example.com.json'), JSON.stringify({ token: 'ya29.fake', expiry: '2999-01-01T00:00:00Z', refresh_token: 'r', client_id: 'c', token_uri: 'https://oauth2.googleapis.com/token' }));

const enc = (t: string) => Buffer.from(t).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
const sent: { raw: string; threadId?: string }[] = [];
let n = 0;
let hang: (() => void) | null = null;
let hangThread = '';
let failThread = '';
const real = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const u = new URL(String(input instanceof Request ? input.url : input));
  if (u.hostname !== 'gmail.googleapis.com') return real(input, init);
  const ok = (j: unknown) => new Response(JSON.stringify(j), { status: 200 });
  if (u.pathname.endsWith('/profile')) return ok({ emailAddress: 'me@example.com', historyId: '1' });
  if (u.pathname.endsWith('/messages/send')) {
    const b = JSON.parse(String(init?.body));
    if (hang && b.threadId === hangThread) await new Promise<void>((r) => (hang = r));
    if (b.threadId === failThread) return new Response(JSON.stringify({ error: { message: 'Gmail says no' } }), { status: 400 });
    sent.push(b);
    n++;
    return ok({ id: `m-sent-${n}`, threadId: b.threadId ?? `t-new-${n}` });
  }
  if (u.pathname.endsWith('/modify')) return ok({});
  const th = u.pathname.match(/\/threads\/([^/]+)$/)?.[1];
  if (th) {
    const head = (from: string, subject: string) => [{ name: 'From', value: from }, { name: 'To', value: 'me@example.com' }, { name: 'Subject', value: subject }, { name: 'Message-ID', value: `<${th}@example.com>` }];
    return ok({ id: th, messages: [{ id: `${th}-a`, threadId: th, labelIds: th.startsWith('t-new') ? ['SENT'] : ['INBOX'], internalDate: '1000', payload: { mimeType: 'text/plain', headers: th.startsWith('t-new') ? [{ name: 'From', value: 'Me <me@example.com>' }, { name: 'To', value: 'jane@example.com' }, { name: 'Subject', value: 'Lunch' }] : head('Ann <ann@example.com>', 'Pricing'), body: { data: enc('hello') } } }] });
  }
  return new Response('{}', { status: 404 });
}) as typeof fetch;

const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const out = await import('./inboxsend.ts');
const inbox = await import('./inbox.ts');
const { sendHeld, mirror } = await import('./routes/inbox.ts');
const { applyResults } = await import('./inboxsync.ts');

let now = Date.UTC(2026, 11, 9, 10, 0);
out.startOutbox({ send: sendHeld, mirror: (p, b, a) => mirror(p, b, a), now: () => now }, { timer: false });

const agentCtx = { ...LOCAL_CTX, via: 'agent-task' };
const api = async (method: 'GET' | 'POST', p: string, body?: Record<string, unknown>, ctx: typeof LOCAL_CTX = LOCAL_CTX) => (await callApi(ctx, method, p, body)) as { status: number; body: any };
let src: { id: string };
const thread = async (ext: string) => (await api('POST', '/api/inbox/threads', { source: src.id, ext, subject: 'Pricing', messages: [{ id: `${ext}-a`, from: 'Ann', at: now - 60_000, text: 'What does it cost?' }] })).body.id as string;

test('setup: a Gmail channel, drafts by hand', async () => {
  await api('POST', '/api/inbox/auto', { on: false });
  src = (await api('POST', '/api/inbox/sources', { channel: 'email', account: 'me@example.com', connector: 'google-demo' })).body.source;
  assert.equal((await api('GET', '/api/inbox/outbox')).body.undoSeconds, 10, 'the undo window is 10 s by default');
});

test('undo send: held 10 s on the service; leaves Inbox at once; Undo puts it and the exact text back; nothing goes out', async () => {
  const id = await thread('t1');
  await api('POST', `/api/inbox/threads/${id}`, { draft: 'Draft by me' });
  const r = await api('POST', '/api/inbox/outbox', { key: 'undo-0001', kind: 'reply', thread: id, body: { text: 'It costs 10 €.\n\nTim', mode: 'reply' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.item.state, 'waiting');
  assert.equal(r.body.item.sendAt, now + 10_000);
  assert.equal(inbox.findThread(null, id)!.draft, undefined, 'the draft leaves the compose while it waits');
  assert.equal(inbox.findThread(null, id)!.state, 'done', 'the conversation leaves the Inbox right away, like Archive');
  // The same key again (a double click): the same send, never a second one.
  const again = await api('POST', '/api/inbox/outbox', { key: 'undo-0001', kind: 'reply', thread: id, body: { text: 'other' } });
  assert.equal(again.body.item.body.text, 'It costs 10 €.\n\nTim');
  assert.equal(out.readOut(null).items.filter((i) => i.id === 'undo-0001').length, 1);
  now += 5000;
  await out.tickOut(null, now);
  assert.equal(sent.length, 0, 'not before the window ends');
  const c = await api('POST', '/api/inbox/outbox/undo-0001/cancel');
  assert.equal(c.status, 200);
  assert.equal(c.body.item.state, 'cancelled');
  assert.equal(c.body.item.body.mode, 'reply', 'the compose comes back as it was');
  assert.equal(inbox.findThread(null, id)!.state, 'draft', 'Undo puts the conversation back in the Inbox');
  assert.equal(inbox.findThread(null, id)!.draft?.text, 'It costs 10 €.\n\nTim');
  assert.equal(inbox.findThread(null, id)!.draft?.by, 'person');
  now += 60_000;
  await out.tickOut(null, now);
  assert.equal(sent.length, 0, 'a cancelled send never goes');
});

test('a reply with To emptied is refused, it does not go to the sender the person took out', async () => {
  const id = await thread('t-to');
  const body = { text: 'Only for you, Max', mode: 'all', to: '', cc: 'max@example.com' };
  const held = await api('POST', '/api/inbox/outbox', { key: 'empty-to-1', kind: 'reply', thread: id, body });
  assert.deepEqual([held.status, held.body.error], [400, 'Name who it goes to.']);
  // The way out of the outbox too: a Send later can wait there since before this rule.
  const now = await api('POST', `/api/inbox/threads/${id}/send`, body);
  assert.deepEqual([now.status, now.body.error], [400, 'Name who it goes to.']);
});

test('undo send: after the window it goes out once through the Inbox send path; Cancel then says it went', async () => {
  const id = await thread('t2');
  await api('POST', '/api/inbox/outbox', { key: 'send-0002', kind: 'reply', thread: id, body: { text: 'Sure.', mode: 'all' } });
  now += 10_000;
  await Promise.all([out.tickOut(null, now), out.tickOut(null, now)]);
  assert.equal(sent.length, 1, 'two clock steps at once still send once');
  assert.equal(sent[0].threadId, 't2');
  const it = out.readOut(null).items.find((i) => i.id === 'send-0002')!;
  assert.equal(it.state, 'sent');
  const t = inbox.findThread(null, id)!;
  assert.equal(t.state, 'done');
  assert.equal(t.messages.at(-1)!.text, 'Sure.');
  const c = await api('POST', '/api/inbox/outbox/send-0002/cancel');
  assert.equal(c.status, 409);
  await out.tickOut(null, now + 60_000);
  assert.equal(sent.length, 1);
});

test('a restart: a waiting send goes out after it; one in the middle of sending is failed "Not sure", never sent again', async () => {
  const id = await thread('t3');
  await api('POST', '/api/inbox/outbox', { key: 'restart-03', kind: 'reply', thread: id, body: { text: 'After the restart.' } });
  // The middle of a send: written as sending, then the service stops (the fake Gmail never answers).
  const id4 = await thread('t4');
  await api('POST', '/api/inbox/outbox', { key: 'restart-04', kind: 'reply', thread: id4, body: { text: 'Was sending.' } });
  const d = out.readOut(null);
  d.items.find((i) => i.id === 'restart-04')!.state = 'sending';
  fs.writeFileSync(path.join(dir, 'data', 'inbox-out.json'), JSON.stringify(d));
  // "Restart": both caches gone, the file is all there is.
  out.resetOutboxCache();
  inbox.resetInboxCache();
  out.startOutbox({ send: sendHeld, mirror: (p, b, a) => mirror(p, b, a), now: () => now }, { timer: false });
  const before = sent.length;
  now += 11_000;
  await out.tickOut(null, now);
  assert.equal(sent.length, before + 1, 'only the waiting one goes');
  const mime = Buffer.from(sent.at(-1)!.raw, 'base64url').toString();
  assert.equal(Buffer.from(mime.split('\r\n\r\n')[1], 'base64').toString(), 'After the restart.');
  const failed = out.readOut(null).items.find((i) => i.id === 'restart-04')!;
  assert.equal(failed.state, 'failed');
  assert.equal(failed.unsure, true);
  const t4 = inbox.findThread(null, id4)!;
  assert.equal(t4.draft?.state, 'failed', 'the conversation shows it as not sent, with its text');
  assert.equal(t4.draft?.text, 'Was sending.');
});

test('cancel preserves a newer draft and restore refuses the superseded reply', async () => {
  const id = await thread('new-draft');
  const key = 'cancel-new-draft';
  await out.createSend(null, { key, kind: 'reply', thread: id, body: { text: 'Earlier reply' }, sendAt: now + 60_000 });
  inbox.updateThread(null, id, { draft: 'Newer reply' }, 'person');
  const cancelled = await out.cancelSend(null, key);
  assert.equal(cancelled.body.text, 'Earlier reply');
  assert.equal(inbox.findThread(null, id)?.draft?.text, 'Newer reply');
  await assert.rejects(out.restoreSend(null, key), /changed the text/);
});

test('cancel puts back a pending snooze without overwriting a newer one', async () => {
  for (const changed of [false, true]) {
    const id = await thread(`snooze-${changed}`);
    const key = `cancel-snooze-${changed}`;
    const until = now + 3600_000;
    inbox.updateThread(null, id, { snoozeUntil: until }, 'person');
    await out.createSend(null, { key, kind: 'reply', thread: id, body: { text: 'Later' }, sendAt: now + 60_000 });
    assert.equal(inbox.findThread(null, id)?.snoozeUntil, undefined);
    if (changed) inbox.updateThread(null, id, { snoozeUntil: until + 1000 }, 'person');
    await out.cancelSend(null, key);
    assert.equal(inbox.findThread(null, id)?.snoozeUntil, changed ? until + 1000 : until);
  }
});

test('send later: persisted, the thread goes to Done with "Scheduled", out at its time; cancel is undone by restore', async () => {
  const id = await thread('t5');
  const at = Date.UTC(2026, 11, 10, 7, 0); // tomorrow 8:00 in Berlin
  const r = await api('POST', '/api/inbox/outbox', { key: 'later-005', kind: 'reply', thread: id, sendAt: at, tz: 'Europe/Berlin', body: { text: 'Good morning.' } });
  assert.equal(r.body.item.undo, false);
  assert.equal(r.body.item.tz, 'Europe/Berlin');
  assert.equal(inbox.findThread(null, id)!.state, 'done');
  const c = await api('POST', '/api/inbox/outbox/later-005/cancel');
  assert.equal(c.body.item.state, 'cancelled');
  assert.equal(inbox.findThread(null, id)!.state, 'draft', 'back in the Inbox, its text a draft again');
  assert.equal(inbox.findThread(null, id)!.draft?.text, 'Good morning.');
  const back = await api('POST', '/api/inbox/outbox/later-005/restore');
  assert.equal(back.body.item.state, 'waiting');
  assert.equal(inbox.findThread(null, id)!.draft, undefined);
  const before = sent.length;
  now = at - 1000;
  await out.tickOut(null, now);
  assert.equal(sent.length, before);
  now = at;
  await out.tickOut(null, now);
  assert.equal(sent.length, before + 1);
  assert.equal(out.readOut(null).items.find((i) => i.id === 'later-005')!.state, 'sent');
});

test('a send later due long before the service started again fails clearly and gives the text back', async () => {
  const id = await thread('t6');
  await api('POST', '/api/inbox/outbox', { key: 'late-0006', kind: 'reply', thread: id, sendAt: now + 60_000, body: { text: 'Too late.' } });
  const before = sent.length;
  now += 3 * 24 * 3600_000;
  await out.tickOut(null, now);
  assert.equal(sent.length, before);
  const it = out.readOut(null).items.find((i) => i.id === 'late-0006')!;
  assert.equal(it.state, 'failed');
  assert.equal(inbox.findThread(null, id)!.state, 'draft', 'back in the Inbox');
  assert.deepEqual([inbox.findThread(null, id)!.draft?.text, inbox.findThread(null, id)!.draft?.state], ['Too late.', 'failed']);
});

test('remind me if no reply: due after the time, back on top unread; the sync keeps it; a reply ends another one', async () => {
  const id = await thread('t7');
  await api('POST', '/api/inbox/outbox', { key: 'remind-07', kind: 'reply', thread: id, remind: { after: 24 * 3600_000 }, body: { text: 'Any news?' } });
  now += 10_000;
  await out.tickOut(null, now);
  const f = out.readOut(null).followups.find((x) => x.thread === id)!;
  assert.equal(f.state, 'waiting');
  assert.equal(f.at, now + 24 * 3600_000, 'counted from the real send');
  assert.equal(inbox.findThread(null, id)!.state, 'done');
  now += 24 * 3600_000;
  await out.tickOut(null, now);
  assert.equal(out.readOut(null).followups.find((x) => x.thread === id)!.state, 'due');
  const t = inbox.findThread(null, id)!;
  assert.deepEqual([t.state, t.unread], ['needs', true]);
  // The sync's "answered by the person → Done" leaves it in the Inbox.
  assert.equal(inbox.answeredToDone(null, now, (x) => out.isNudged(null, x.id)).some((x) => x.id === id), false);
  // Archive: the mark goes.
  await api('POST', `/api/inbox/threads/${id}`, { state: 'done' });
  await out.tickOut(null, now);
  assert.equal(out.readOut(null).followups.some((x) => x.thread === id), false);

  // Another one, answered by the sync before its time: cancelled.
  const id8 = await thread('t8');
  await api('POST', '/api/inbox/outbox', { key: 'remind-08', kind: 'reply', thread: id8, remind: { after: 3 * 24 * 3600_000 }, body: { text: 'Ping?' } });
  now += 10_000;
  await out.tickOut(null, now);
  assert.ok(out.readOut(null).followups.some((x) => x.thread === id8));
  applyResults(null, [{ id: src.id, ok: true, threads: [{ ext: 't8', subject: 'Pricing', url: '', people: ['Ann'], messages: [{ id: 't8-b', from: 'Ann', at: now + 1000, text: 'Yes, here.' }] }] } as never], now + 2000);
  await out.settleFollowUps(null, now + 2000);
  assert.equal(out.readOut(null).followups.some((x) => x.thread === id8), false, 'the reply ended it');
});

test('new mail with the undo window goes out as a new thread; the same key never sends twice', async () => {
  const before = sent.length;
  const body = { to: 'jane@example.com', subject: 'Lunch', text: 'Friday?' };
  const r = await api('POST', '/api/inbox/outbox', { key: 'compose-01', kind: 'compose', source: src.id, body, remind: { after: 7 * 24 * 3600_000 } });
  assert.equal(r.body.item.state, 'waiting');
  now += 10_000;
  await out.tickOut(null, now);
  assert.equal(sent.length, before + 1);
  const it = out.readOut(null).items.find((i) => i.id === 'compose-01')!;
  assert.equal(it.state, 'sent');
  assert.ok(it.thread, 'the new conversation is known');
  assert.ok(out.readOut(null).followups.some((x) => x.thread === it.thread), 'its reminder waits');
  // The compose route's own key dedupe: the held send used the same key.
  assert.equal((await api('POST', '/api/inbox/compose', { key: 'compose-01', source: src.id, ...body })).status, 200);
  assert.equal(sent.length, before + 1);
});

test('undo window off: Send returns at once and sends in the background; only the person changes the window (agents 403)', async () => {
  assert.equal((await api('POST', '/api/inbox/outbox/settings', { undoSeconds: 7 })).status, 400);
  const byAgent = await api('POST', '/api/inbox/outbox/settings', { undoSeconds: 0 }, agentCtx);
  assert.equal(byAgent.status, 403, 'an agent cannot take the undo window away');
  assert.equal((await api('GET', '/api/inbox/outbox')).body.undoSeconds, 10);
  assert.equal((await api('POST', '/api/inbox/outbox/settings', { undoSeconds: 0 })).body.undoSeconds, 0);
  const id = await thread('t9');
  const before = sent.length;
  try {
    const r = await api('POST', '/api/inbox/outbox', { key: 'now-00009', kind: 'reply', thread: id, body: { text: 'Right away.' } });
    assert.equal(r.body.item.state, 'sending', 'returns immediately while sending in the background');
    assert.equal(inbox.findThread(null, id)!.state, 'done', 'leaves the Inbox immediately');
    await until('the background send finished', () => out.readOut(null).items.find((x) => x.id === 'now-00009')?.state !== 'sending', 2000, { poll: 5 });
    assert.equal(out.readOut(null).items.find((x) => x.id === 'now-00009')!.state, 'sent');
    assert.equal(sent.length, before + 1);
  } finally {
    await api('POST', '/api/inbox/outbox/settings', { undoSeconds: 10 });
  }
});

test('agents: 403 on send, cancel, restore and reminders; reading is fine; nothing goes out', async () => {
  const id = await thread('t10');
  const before = sent.length;
  assert.equal((await api('POST', '/api/inbox/outbox', { key: 'agent-010', kind: 'reply', thread: id, sendAt: now + 3600_000, body: { text: 'x' } }, agentCtx)).status, 403);
  await api('POST', '/api/inbox/outbox', { key: 'mine-0010', kind: 'reply', thread: id, sendAt: now + 3600_000, body: { text: 'Mine.' } });
  assert.equal((await api('POST', '/api/inbox/outbox/mine-0010/cancel', {}, agentCtx)).status, 403);
  assert.equal((await api('POST', '/api/inbox/outbox/mine-0010/restore', {}, agentCtx)).status, 403);
  const f = out.readOut(null).followups[0];
  if (f) assert.equal((await api('POST', `/api/inbox/outbox/followups/${f.id}/cancel`, {}, agentCtx)).status, 403);
  const list = await api('GET', '/api/inbox/outbox', undefined, agentCtx);
  assert.equal(list.status, 200);
  assert.ok(list.body.items.some((i: { id: string }) => i.id === 'mine-0010'));
  assert.equal(out.readOut(null).items.find((i) => i.id === 'mine-0010')!.state, 'waiting');
  assert.equal(sent.length, before);
  // Bad input is refused before anything is held.
  assert.equal((await api('POST', '/api/inbox/outbox', { kind: 'reply', thread: id, body: { text: 'x' } })).status, 400, 'no key');
  assert.equal((await api('POST', '/api/inbox/outbox', { key: 'past-00011', kind: 'reply', thread: id, sendAt: now - 3600_000, body: { text: 'x' } })).status, 400);
  assert.equal((await api('POST', '/api/inbox/outbox', { key: 'none-00012', kind: 'reply', thread: 'nope', body: { text: 'x' } })).status, 404);
});

test('restore after the text was changed: refused, the old text never goes out and the new draft stays', async () => {
  const id = await thread('t11');
  await api('POST', '/api/inbox/outbox', { key: 'later-011', kind: 'reply', thread: id, sendAt: now + 3600_000, body: { text: 'Old text.' } });
  await api('POST', '/api/inbox/outbox/later-011/cancel');
  await api('POST', `/api/inbox/threads/${id}`, { draft: 'New text.' });
  const r = await api('POST', '/api/inbox/outbox/later-011/restore');
  assert.equal(r.status, 409);
  assert.equal(out.readOut(null).items.find((i) => i.id === 'later-011')!.state, 'cancelled');
  assert.equal(inbox.findThread(null, id)!.draft?.text, 'New text.');
});

test('a send that fails keeps the draft written while it waited', async () => {
  const id = await thread('tfail');
  failThread = 'tfail';
  await api('POST', '/api/inbox/outbox', { key: 'fail-0012', kind: 'reply', thread: id, body: { text: 'Mine, held.' } });
  await api('POST', `/api/inbox/threads/${id}`, { draft: 'Written while it waited.' });
  now += 10_000;
  await out.tickOut(null, now);
  failThread = '';
  const it = out.readOut(null).items.find((i) => i.id === 'fail-0012')!;
  assert.equal(it.state, 'failed');
  assert.equal(it.body.text, 'Mine, held.', 'the failed text stays in the outbox');
  const t = inbox.findThread(null, id)!;
  assert.equal(t.draft?.text, 'Written while it waited.');
  assert.equal(t.state, 'needs');
});

test('after a restart, two due replies to one thread go out in order on successive ticks', async () => {
  const id = await thread('catchup');
  const other = await thread('unrelated');
  const schedule = (thread: string, key: string, minutes: number) =>
    out.createSend(null, { key, kind: 'reply', thread, sendAt: now + minutes * 60_000, body: { text: key } });
  await schedule(id, 'later-reply', 10);
  await schedule(id, 'first-reply', 5);
  await schedule(other, 'other-reply', 10);
  out.resetOutboxCache();
  inbox.resetInboxCache();
  const before = sent.length;
  now += 11 * 60_000;
  await out.tickOut(null, now);
  const state = (key: string) => out.readOut(null).items.find((i) => i.id === key)?.state;
  assert.equal(state('first-reply'), 'sent');
  assert.equal(state('later-reply'), 'waiting');
  assert.equal(state('other-reply'), 'sent');
  await out.tickOut(null, now);
  assert.equal(state('later-reply'), 'sent');
  assert.equal(sent.length, before + 3);
});

test('a send that hangs: unsure after the timeout, never sent again, and the other sends go out meanwhile', async () => {
  out.startOutbox({ send: sendHeld, mirror: (p, b, a) => mirror(p, b, a), now: () => now }, { timer: false, sendTimeout: 200 });
  const slow = await thread('thang');
  const fast = await thread('tfast');
  hangThread = 'thang';
  hang = () => {};
  await api('POST', '/api/inbox/outbox', { key: 'hang-0013', kind: 'reply', thread: slow, body: { text: 'Slow.' } });
  await api('POST', '/api/inbox/outbox', { key: 'fast-0014', kind: 'reply', thread: fast, body: { text: 'Fast.' } });
  const before = sent.length;
  now += 10_000;
  const started = Date.now();
  await out.tickOut(null, now);
  assert.ok(Date.now() - started < 5000, 'the tick does not wait for the hung send');
  assert.equal(sent.length, before + 1, 'the other send went out');
  assert.equal(out.readOut(null).items.find((i) => i.id === 'fast-0014')!.state, 'sent');
  const h = out.readOut(null).items.find((i) => i.id === 'hang-0013')!;
  assert.equal(h.state, 'failed');
  assert.equal(h.unsure, true);
  await out.tickOut(null, now + 60_000);
  assert.equal(out.readOut(null).items.find((i) => i.id === 'hang-0013')!.state, 'failed', 'never fired again');
  const release = hang;
  hang = null;
  hangThread = '';
  release?.();
});

test('a rejected send cannot go out when the outbox becomes writable again', async () => {
  const key = 'write-failure';
  const input = { key, kind: 'reply', thread: await thread('write-failure'), body: { text: 'Wait for my retry.' }, sendAt: now + 60_000 };
  const before = sent.length;
  // Block the atomic write without changing permissions (also works when running as root).
  const tmp = path.join(dir, 'data', `inbox-out.json.${process.pid}.tmp`);
  fs.mkdirSync(tmp);
  try {
    assert.equal((await api('POST', '/api/inbox/outbox', input)).status, 400);
  } finally {
    fs.rmdirSync(tmp);
  }
  // Another successful write must not persist the rejected send either.
  out.setUndoSeconds(null, 10);
  now += 60_000;
  await out.tickOut(null);
  assert.equal(sent.length, before);
  out.resetOutboxCache();
  assert.ok(!out.readOut(null).items.some((i) => i.id === key));
  const retry = await out.createSend(null, { ...input, sendAt: now + 60_000 });
  assert.equal(retry.created, true);
  now += 60_000;
  await out.tickOut(null);
  assert.equal(sent.length, before + 1);
});

test('a failed restore leaves a cancelled send cancelled', async () => {
  const key = 'restore-failure';
  await out.createSend(null, { key, kind: 'reply', thread: await thread('restore-failure'), body: { text: 'Stay cancelled.' }, sendAt: now + 60_000 });
  await out.cancelSend(null, key);
  const tmp = path.join(dir, 'data', `inbox-out.json.${process.pid}.tmp`);
  fs.mkdirSync(tmp);
  try {
    await assert.rejects(out.restoreSend(null, key), { code: 'EISDIR' });
  } finally {
    fs.rmdirSync(tmp);
  }
  const before = sent.length;
  now += 60_000;
  await out.tickOut(null);
  assert.equal(sent.length, before);
  assert.equal(out.readOut(null).items.find((i) => i.id === key)?.state, 'cancelled');
});

test('a failed cancel leaves the send waiting, so the retry saves the cancellation (#2446)', async () => {
  const key = 'cancel-retry-failure';
  const id = await thread('cancel-retry');
  await out.createSend(null, { key, kind: 'reply', thread: id, body: { text: 'Cancel me on retry.' }, sendAt: now + 60_000 });
  const tmp = path.join(dir, 'data', `inbox-out.json.${process.pid}.tmp`);
  fs.mkdirSync(tmp); // the save cannot write
  try {
    assert.equal((await api('POST', `/api/inbox/outbox/${key}/cancel`)).status, 400);
  } finally {
    fs.rmdirSync(tmp);
  }
  assert.equal((await api('POST', `/api/inbox/outbox/${key}/cancel`)).status, 200);
  out.resetOutboxCache();
  assert.equal(out.readOut(null).items.find((i) => i.id === key)?.state, 'cancelled');
});
