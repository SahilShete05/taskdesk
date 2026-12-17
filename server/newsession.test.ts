// A new session hears the conversation before it: the task's goal is never cut away, and a task whose first turn never
// ran (no account was free) still gets its first message when it moves to another provider.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-newsession-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_MOBILE = '0';

const store = await import('./store.ts');
const { transcript, unseenConversation } = await import('./runner.ts');

const task = (title: string) => store.createTask({ prompt: title, cwd: dir, model: 'opus', title });

test('a long transcript keeps the newest part and the first message of the person', () => {
  const t = task('Long');
  store.addEvent(t.id, { kind: 'user', text: 'GOAL: fix the merge cards. It makes no sense to merge these two sessions.', by: 'person', mode: 'continue' });
  for (let i = 0; i < 200; i++) store.addEvent(t.id, { kind: 'tool', name: 'Bash', summary: `step ${i} ${'x'.repeat(80)}`, input: '' });
  store.addEvent(t.id, { kind: 'assistant', text: 'NEWEST' });
  const out = transcript(t.id, 4000);
  assert.ok(out.length <= 4100, `short: ${out.length}`);
  assert.ok(out.includes('It makes no sense to merge these two sessions.'), 'the goal stays whole');
  assert.ok(out.endsWith('[agent] NEWEST'));
  assert.match(out, /\n…\n/);
  // Short enough: as it was.
  assert.ok(!transcript(t.id, 1_000_000).includes('…'));
});

test('a long transcript after a compaction keeps the summary, also with a message of the person after it', () => {
  const t = task('Compacted');
  store.addEvent(t.id, { kind: 'user', text: 'GOAL: move the shop to the new payment API.', by: 'person', mode: 'continue' });
  store.addEvent(t.id, { kind: 'compact', before: 160000, after: 9000, trigger: 'auto', summary: 'The goal is the payment API. Never touch the live keys.' });
  store.addEvent(t.id, { kind: 'user', text: 'ok go on', by: 'person', mode: 'continue' });
  for (let i = 0; i < 200; i++) store.addEvent(t.id, { kind: 'tool', name: 'Bash', summary: `step ${i} ${'x'.repeat(80)}`, input: '' });
  store.addEvent(t.id, { kind: 'assistant', text: 'NEWEST' });
  const out = transcript(t.id, 4000);
  assert.ok(out.length <= 4100, `short: ${out.length}`);
  assert.ok(out.startsWith('[Conversation summary before compaction]\nThe goal is the payment API. Never touch the live keys.\n…\n'), out.slice(0, 200));
  assert.ok(out.endsWith('[agent] NEWEST'));
});

test('a first turn that never ran: the next turn on another provider hears the first message', () => {
  const t = task('Never ran');
  const first = store.addEvent(t.id, { kind: 'user', text: 'Please analyze the merge feature.', by: 'person', mode: 'continue' });
  store.addEvent(t.id, { kind: 'status', text: 'No Claude account is usable right now.' });
  const sw = store.addEvent(t.id, { kind: 'user', text: 'Tim moved this task to Antigravity after the usage limit. Continue where you stopped.', by: 'system', mode: 'continue' });
  const before = unseenConversation(t.id, [sw.id], 'Tim moved this task to Antigravity after the usage limit. Continue where you stopped.');
  assert.match(before, /Please analyze the merge feature\./);
  assert.ok(!before.includes('Continue where you stopped'), "the turn's own message is not repeated");
  // A normal first turn: nothing before it.
  const u = task('First');
  const ev = store.addEvent(u.id, { kind: 'user', text: 'Do it.', by: 'person', mode: 'continue' });
  assert.equal(unseenConversation(u.id, [ev.id], 'Do it.'), '');
  // Its text sent without the event id (a reminder's first message): still nothing.
  assert.equal(unseenConversation(u.id, [], 'Do it.'), '');
  // Rewound to the start: the hidden events are gone for the new session too.
  store.patchEvent(t.id, first.id, { hidden: true });
  assert.equal(unseenConversation(t.id, [sw.id], 'Continue'), '');
});
