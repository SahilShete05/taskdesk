// A chat in pages and deltas (store.ts eventsPage, eventsSince, eventsVersion): the events route answers a long chat
// in parts, and a client that reconnects gets only what changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-eventspage-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';

const store = await import('./store.ts');
type ChatEvent = ReturnType<typeof store.getEvents>[number];

const card = { kind: 'ask' as const, question: 'Q?', options: [], links: [], commands: [] };
const done = { kind: 'done' as const, summary: 'Done.', links: [] };
const stack = { kind: 'stack' as const, title: 'Decisions', cards: [{ id: 'c1', question: 'Merge?', links: [], options: [{ label: 'Merge' }], rev: 1, state: 'done' as const }] };
const say = (taskId: string, text: string) => store.addEvent(taskId, { kind: 'assistant', text });
const texts = (evs: ChatEvent[]) => evs.map((e) => (e.kind === 'assistant' ? e.text : e.kind));

function chat(n: number) {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  for (let i = 0; i < n; i++) say(t.id, `m${i}`);
  return t.id;
}

test("the chat's end: the last events, and how many are older", () => {
  const id = chat(10);
  const p = store.eventsPage(id, { limit: 3 });
  assert.deepEqual(texts(p.events), ['m7', 'm8', 'm9']);
  assert.equal(p.older, 7);
  assert.equal(p.version, store.eventsVersion(id));
  const all = store.eventsPage(id, { limit: 50 });
  assert.equal(all.events.length, 10);
  assert.equal(all.older, 0);
});

test('the end brings the newest older question and done card along, in chat order', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  store.addEvent(t.id, card);
  store.addEvent(t.id, done);
  store.addEvent(t.id, card);
  for (let i = 0; i < 3; i++) say(t.id, `m${i}`);
  const p = store.eventsPage(t.id, { limit: 2 });
  assert.deepEqual(texts(p.events), ['done', 'ask', 'm1', 'm2']);
  assert.equal(p.older, 2);
  // The next older page starts before the page's own run, not before the cards it brought along.
  assert.equal(p.from, p.events[2].id);
  assert.deepEqual(texts(store.eventsPage(t.id, { limit: 10, before: p.from }).events), ['ask', 'done', 'ask', 'm0']);
  // No older card of a kind the page already has.
  store.addEvent(t.id, card);
  assert.deepEqual(texts(store.eventsPage(t.id, { limit: 2 }).events), ['done', 'm2', 'ask']);
});

test('the end also brings the newest older decision stack along, in chat order', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  store.addEvent(t.id, stack);
  for (let i = 0; i < 4; i++) say(t.id, `m${i}`);
  const p = store.eventsPage(t.id, { limit: 2 });
  assert.deepEqual(texts(p.events), ['stack', 'm2', 'm3']);
  assert.equal(p.older, 2);
});

test('older pages: the events before an event, until the start', () => {
  const id = chat(10);
  const end = store.eventsPage(id, { limit: 4 });
  const prev = store.eventsPage(id, { limit: 4, before: end.events[0].id });
  assert.deepEqual(texts(prev.events), ['m2', 'm3', 'm4', 'm5']);
  assert.equal(prev.older, 2);
  const first = store.eventsPage(id, { limit: 4, before: prev.events[0].id });
  assert.deepEqual(texts(first.events), ['m0', 'm1']);
  assert.equal(first.older, 0);
  assert.deepEqual(store.eventsPage(id, { limit: 4, before: 'nope' }).events, []);
});

test('hidden events are in no page and do not count', () => {
  const id = chat(6);
  const evs = store.getEvents(id);
  store.patchEvent(id, evs[4].id, { hidden: 'rewound' });
  store.patchEvent(id, evs[1].id, { hidden: 'cancelled' });
  const p = store.eventsPage(id, { limit: 3 });
  assert.deepEqual(texts(p.events), ['m2', 'm3', 'm5']);
  assert.equal(p.older, 1);
});

test('the version moves with every new or changed event', () => {
  const id = chat(2);
  const v1 = store.eventsVersion(id);
  const ev = say(id, 'x');
  const v2 = store.eventsVersion(id);
  assert.notEqual(v1, v2);
  store.patchEvent(id, ev.id, { text: 'y' });
  assert.notEqual(store.eventsVersion(id), v2);
});

test('a delta: new events, changed ones and hidden ones since a version', () => {
  const id = chat(5);
  const evs = store.getEvents(id);
  const v = store.eventsVersion(id);
  assert.deepEqual(store.eventsSince(id, v), { events: [], removed: [], version: v });
  store.patchEvent(id, evs[1].id, { text: 'changed' });
  store.patchEvent(id, evs[3].id, { hidden: 'rewound' });
  say(id, 'new');
  const d = store.eventsSince(id, v);
  assert.ok(!('reset' in d));
  assert.deepEqual(texts(d.events), ['changed', 'new']);
  assert.deepEqual(d.removed, [evs[3].id]);
  assert.equal(d.version, store.eventsVersion(id));
  // From the newest version: nothing.
  const again = store.eventsSince(id, d.version);
  assert.ok(!('reset' in again) && !again.events.length && !again.removed.length);
});

test('a delta survives the list leaving memory', () => {
  const id = chat(3);
  const v = store.eventsVersion(id);
  say(id, 'later');
  store.sweepEvents(0);
  const d = store.eventsSince(id, v);
  assert.ok(!('reset' in d));
  assert.deepEqual(texts(d.events), ['later']);
});

test('a version of another process or a bad one asks for a reload', () => {
  const id = chat(2);
  const rev = store.eventsVersion(id).split('.')[1];
  for (const bad of [`zzzzzzzz.${rev}`, 'nonsense', `${store.eventsVersion(id).split('.')[0]}.999999`, `${store.eventsVersion(id).split('.')[0]}.-1`]) {
    assert.ok('reset' in store.eventsSince(id, bad), bad);
  }
});
