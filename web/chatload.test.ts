import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyDelta, chatLoadError, chatsToTrim, newerVersion, openChatToLoad, prependPage, reloadOnReconnect, startOf, trimChat } from './chatload.ts';

test('a failed chat load names the task and the reason', () => {
  assert.equal(chatLoadError('t1', 'The operation timed out.'), 'Chat t1 did not load: The operation timed out.');
});

test('after a reconnect the open chat and failed chats load again, not only loaded ones (#1322)', () => {
  // The open chat never loaded (its first load failed): it is not among the loaded ones but must load again.
  assert.deepEqual(reloadOnReconnect(['a', 'b'], 'c', ['c', 'd']), ['c', 'a', 'b', 'd']);
  assert.deepEqual(reloadOnReconnect(['a'], 'a', []), ['a']);
  assert.deepEqual(reloadOnReconnect([], null, []), []);
  // Tasks still being created on the server stay out until POST /api/tasks finishes.
  assert.deepEqual(reloadOnReconnect(['a', 'new1'], 'new1', ['new1', 'd'], new Set(['new1'])), ['a', 'd']);
});

test('the open chat loads ahead only while the task list has its task', () => {
  const inList = (id: string) => ['a', 'b', 'new1'].includes(id);
  assert.equal(openChatToLoad('a', inList), 'a');
  assert.equal(openChatToLoad('new1', inList, new Set(['new1'])), null);
  assert.equal(openChatToLoad('a', inList, new Set(['new1'])), 'a');
  // Saved as the open task at the last start, deleted on another device since: "No such task", so no load.
  assert.equal(openChatToLoad('gone', inList), null);
  assert.equal(openChatToLoad(null, inList), null);
  assert.equal(openChatToLoad(undefined, inList), null);
});

test('versions: a higher rev of the same process is newer, another process always', () => {
  assert.equal(newerVersion('a1.5', 'a1.4'), true);
  assert.equal(newerVersion('a1.4', 'a1.5'), false);
  assert.equal(newerVersion('a1.10', 'a1.9'), true);
  assert.equal(newerVersion('b2.1', 'a1.9'), true);
  assert.equal(newerVersion('a1.1', undefined), true);
  assert.equal(newerVersion(undefined, 'a1.1'), false);
});

test('a delta changes events in place, adds new ones at the end and drops hidden ones', () => {
  const a = { id: 'a', t: 1 };
  const b = { id: 'b', t: 1 };
  const c = { id: 'c', t: 1 };
  const list = [a, b, c];
  const b2 = { id: 'b', t: 2 };
  const d = { id: 'd', t: 1 };
  const out = applyDelta(list, { events: [b2, d], removed: ['c'] });
  assert.deepEqual(out, [a, b2, d]);
  assert.equal(out[0], a, 'unchanged events stay the same objects');
  assert.equal(applyDelta(list, { events: [], removed: [] }), list, 'an empty delta keeps the list');
});

const ev = (id: string, at: number, kind = 'assistant') => ({ id, at, kind });

test('a partial chat ignores changes of events before its start, takes new ones', () => {
  const list = [ev('c', 30), ev('d', 40)];
  const start = startOf(list, 'c');
  assert.equal(start, 30);
  const out = applyDelta(list, { events: [ev('a', 10), ev('d', 40), ev('e', 50)], removed: [] }, start);
  assert.deepEqual(out.map((e) => e.id), ['c', 'd', 'e']);
  assert.deepEqual(applyDelta(list, { events: [ev('a', 10)], removed: [] }).map((e) => e.id), ['c', 'd', 'a']);
});

test('an older page goes in front of the run, cards it brought along stay first', () => {
  const list = [ev('q', 5, 'ask'), ev('m5', 50), ev('m6', 60)];
  assert.deepEqual(prependPage(list, 'm5', [ev('m3', 30), ev('m4', 40)]).map((e) => e.id), ['q', 'm3', 'm4', 'm5', 'm6']);
  // The page has the card: it shows once, in its place.
  assert.deepEqual(prependPage(list, 'm5', [ev('q', 5, 'ask'), ev('m4', 40)]).map((e) => e.id), ['q', 'm4', 'm5', 'm6']);
  assert.equal(prependPage(list, 'm5', []), list);
});

test('a delayed older page keeps a live card answer in its place and leaves a hidden card out', () => {
  const ask = ev('question', 20, 'ask');
  const done = ev('done', 30, 'done');
  const tail = ev('tail', 50);
  const atRequest = [ask, done, tail];
  const first = ev('first', 10);
  const page = [first, { ...ask }, { ...done }];

  const answered = { ...ask, answered: true };
  const live = applyDelta(atRequest, { events: [answered], removed: [done.id] });
  const merged = prependPage(live, tail.id, page, atRequest);
  assert.deepEqual(merged, [first, answered, tail]);
  assert.equal(merged[1], answered);
});

test('a chat cut back keeps its end and its newest question and done card', () => {
  const list = [ev('d1', 1, 'done'), ev('q1', 2, 'ask'), ev('m1', 3), ev('q2', 4, 'ask'), ev('m2', 5), ev('m3', 6), ev('m4', 7)];
  assert.equal(trimChat(list, 10), null);
  const t = trimChat(list, 2)!;
  assert.deepEqual(t.events.map((e) => e.id), ['d1', 'q2', 'm3', 'm4']);
  assert.equal(t.from, 'm3');
});

test('chats looked at longest ago are cut first, shown ones never', () => {
  const chats = [{ id: 'a', size: 5000, seen: 3 }, { id: 'b', size: 8000, seen: 1 }, { id: 'c', size: 9000, seen: 2 }, { id: 'd', size: 50, seen: 0 }];
  assert.deepEqual(chatsToTrim(chats, new Set(['c']), 10000, 60), ['b', 'a']);
  assert.deepEqual(chatsToTrim(chats, new Set(), 100000, 60), []);
});
