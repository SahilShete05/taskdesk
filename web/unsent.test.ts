import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChatEvent } from './api.ts';
import { isEcho, isLost, settle, SENT_KEEP_MS, SYNC_GRACE_MS, type PendingMsg } from './unsent.ts';

const user = (id: string, text: string, extra: Record<string, unknown> = {}): ChatEvent => ({ id, at: 1, kind: 'user', text, by: 'person', mode: 'continue', ...extra }) as ChatEvent;
const local = (text: string, state: PendingMsg['state'], at: number, seen: string[] = []): PendingMsg => ({
  ev: { id: `local-${text}`, at, kind: 'user', text, by: 'person', mode: 'continue', local: true },
  seen: new Set(seen),
  state,
  at,
});

test('the service copy of a message ends the local one, also with spaces around it or files attached', () => {
  const m = local('hello ', 'sending', 0, ['a']);
  assert.ok(isEcho(user('b', 'hello'), m));
  assert.ok(isEcho(user('b', 'hello\n\nAttached files:\n/tmp/x.png'), m));
  assert.ok(!isEcho(user('a', 'hello'), m), 'an event that was there before the send is not its copy');
  assert.ok(!isEcho(user('b', 'hello', { by: 'system' }), m));
  assert.ok(!isEcho(user('b', 'hello there'), m));
});

test('a send that failed on the way back but reached the service goes when its event comes (after a restart, a reconnect)', () => {
  const msgs = [local('hi', 'failed', 0), local('later', 'sending', 0)];
  assert.deepEqual(settle(msgs, [user('x', 'hi')], 100, null, true).map((m) => m.ev.text), ['later']);
});

test('one server event cannot settle two identical local sends, even across repeated syncs', () => {
  const first = local('yes', 'sending', 100);
  const second = { ...local('yes', 'failed', 101), ev: { ...first.ev, id: 'local-second' } };
  const echoed = user('server-first', 'yes');

  const remaining = settle([first, second], [echoed], 200, null, true);
  assert.deepEqual(remaining.map((m) => [m.ev.id, m.state]), [['local-second', 'failed']]);
  assert.deepEqual(settle(remaining, [], 201, null, true), remaining, 'a different snapshot does not reset the match');
  assert.deepEqual(settle(remaining, [echoed], 202, null, true), remaining, 'the same event cannot settle it later');
  assert.deepEqual(settle(remaining, [echoed, user('server-second', 'yes')], 203, null, true), []);
  assert.equal(second.seen.size, 0, 'a reconciliation does not mutate its inputs');
});

test('two identical server events settle two local sends in the same sync', () => {
  const first = local('yes', 'sending', 100);
  const second = { ...local('yes', 'failed', 101), ev: { ...first.ev, id: 'local-second' } };
  assert.deepEqual(settle([first, second], [user('a', 'yes'), user('b', 'yes')], 200, null, true), []);
});

test('a sent message whose event does not show goes after a full load of the chat, or after a while online', () => {
  const sent = local('changed by the service', 'sent', 1000);
  assert.equal(settle([sent], [], 1500, null, true).length, 1, 'shown while the event may still come');
  assert.equal(settle([sent], [], 1500, 1000 + SYNC_GRACE_MS, true).length, 0, 'a full load after the OK settles it');
  assert.equal(settle([sent], [], 1500, 1000 + SYNC_GRACE_MS - 1, true).length, 1, 'a load right after the OK may predate the event');
  assert.equal(settle([sent], [], 1000 + SENT_KEEP_MS + 1, null, true).length, 0);
  assert.equal(settle([sent], [], 1000 + SENT_KEEP_MS + 1, null, false).length, 1, 'offline: it waits for the load after the reconnect');
});

test('a message still sending or not sent stays until its event comes', () => {
  const msgs = [local('a', 'sending', 0), local('b', 'failed', 0)];
  assert.equal(settle(msgs, [], 10 * SENT_KEEP_MS, 10 * SENT_KEEP_MS, true).length, 2);
});

test('only a lost connection makes a message "Not sent" with Retry; a refusal of the service does not', () => {
  assert.ok(isLost(new TypeError('Failed to fetch')));
  const timeout = new Error('signal timed out');
  timeout.name = 'TimeoutError';
  assert.ok(isLost(timeout));
  assert.ok(isLost(new Error('HTTP 502')));
  assert.ok(isLost(new Error('HTTP 503')));
  assert.ok(!isLost(new Error('Empty reply')));
  assert.ok(!isLost(new Error('HTTP 403')));
  assert.ok(!isLost('nope'));
});

test('dictated text sent before it was ready: a plain message with the finished text ends it (Apple Speech)', () => {
  const m: PendingMsg = { ...local('', 'sent', 0, ['a']), ev: { ...local('', 'sent', 0).ev, voice: { id: 'local', seconds: 0, state: 'pending', asText: true } } };
  assert.ok(isEcho(user('b', 'Hallo, das ist ein Test.'), m));
  assert.ok(!isEcho(user('b', 'x', { by: 'system' }), m));
  assert.ok(!isEcho(user('a', 'old'), m));
  const voiceNote: PendingMsg = { ...m, ev: { ...m.ev, voice: { id: 'local', seconds: 0, state: 'pending' } } };
  assert.ok(!isEcho(user('b', 'typed'), voiceNote), 'a real voice message still waits for its voice event');
});

test("in a team task another person's message is not the echo of mine", () => {
  const mine: PendingMsg = { ...local('', 'sending', 0, ['a']), ev: { ...local('', 'sending', 0).ev, person: 'me', voice: { id: 'local', seconds: 2, state: 'pending' } } };
  assert.ok(isEcho(user('b', '', { person: 'me', voice: { id: 'mine', seconds: 2, state: 'done' } }), mine));
  assert.ok(!isEcho(user('b', '', { person: 'bob', voice: { id: 'bobs', seconds: 4, state: 'done' } }), mine), "a teammate's voice message is not mine");
  const text: PendingMsg = { ...local('hello', 'sending', 0, ['a']), ev: { ...local('hello', 'sending', 0).ev, person: 'me' } };
  assert.ok(isEcho(user('b', 'hello', { person: 'me' }), text));
  assert.ok(!isEcho(user('b', 'hello', { person: 'bob' }), text), "a teammate's identical text is not mine");
  const dictated: PendingMsg = { ...mine, ev: { ...mine.ev, voice: { id: 'local', seconds: 0, state: 'pending', asText: true } } };
  assert.ok(isEcho(user('b', 'finished text', { person: 'me' }), dictated));
  assert.ok(!isEcho(user('b', 'finished text', { person: 'bob' }), dictated), "a teammate's text is not my dictated message");
  assert.ok(!isEcho(user('b', '', { person: 'bob', voice: { id: 'bobs', seconds: 4, state: 'done' } }), dictated), "a teammate's voice message is not my dictated message");
});

test('an older page of the chat (scrolling up, ⌘F, a quote) does not settle a message sent after it', () => {
  // Loaded when the messages were sent: two of the agent's steps. The older page brings earlier messages of mine that
  // were never in `seen`: the same text, and a voice message.
  const step = (id: string, at: number): ChatEvent => ({ id, at, kind: 'assistant', text: 'step' });
  const loaded = [step('a', 100), step('b', 200)];
  const older = [user('old', 'continue', { at: 50 }), user('old-voice', 'check the logs', { at: 60, voice: { id: 'v-old', seconds: 4, state: 'done' } })];
  const text = local('continue', 'failed', 300, ['a', 'b']);
  const voice: PendingMsg = { ...text, ev: { ...text.ev, id: 'local-voice', text: '', voice: { id: 'v-new', seconds: 12, state: 'pending' } } };
  assert.equal(settle([text, voice], loaded, 400, null, true).length, 2, 'not sent with only the newest page');
  assert.deepEqual(settle([text, voice], [...older, ...loaded], 400, null, true).map((m) => m.ev.id), [text.ev.id, voice.ev.id], 'both stay "Not sent" with Retry after the older page');
  // The service's copies, added after the send, still settle them, also when the service's clock is behind this device's.
  const copies = [user('new', 'continue', { at: 250 }), user('new-voice', 'please check', { at: 260, voice: { id: 'v-new', seconds: 12, state: 'done' } })];
  assert.deepEqual(settle([text, voice], [...older, ...loaded, ...copies], 400, null, true), []);
});
