// unsentLoopMessage: a restart before a loop turn wrote its session file left the model without the person's message;
// only then does the restart hand that message over instead of the restart note (resumeAfterRestart).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-unsentloop-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'loop'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { unsentLoopMessage, notRead } = await import('./runner.ts');

const task = (text: string, sessionId: string) => {
  const t = store.createTask({ prompt: text, cwd: dir, model: 'm' });
  store.addEvent(t.id, { kind: 'user', by: 'person', mode: 'continue', text });
  return { id: t.id, sessionId };
};

test('only a loop session without its file leaves the person\'s message unsent', () => {
  const cut = task('Count the files', 'loop-a');
  assert.equal(unsentLoopMessage(cut)?.text, 'Count the files');

  // The session file is there: the model had the message, the restart note goes as before.
  const had = task('List the folder', 'loop-b');
  fs.writeFileSync(path.join(data, 'loop', 'loop-b.json'), '{}');
  assert.equal(unsentLoopMessage(had), null);

  // Not the own loop, or incognito: unchanged.
  assert.equal(unsentLoopMessage(task('x', 'claude-session')), null);
  assert.equal(unsentLoopMessage({ ...task('x', 'loop-c'), incognito: true }), null);

  // The agent already answered: nothing is unsent.
  const answered = task('Hi', 'loop-d');
  store.addEvent(answered.id, { kind: 'assistant', text: 'Hello' });
  assert.equal(unsentLoopMessage(answered), null);
});

test('a restart recovers only queued rows that no other list holds (#3719)', () => {
  const { id } = task('Run the tests', 'claude-session');
  const row = (text: string) => store.addEvent(id, { kind: 'user', by: 'person', mode: 'continue', text, queued: true });
  const lost = row('Keep the API');
  const kept = row('Run lint');
  store.updateTask(id, { unread: [{ text: 'Run lint', evIds: [kept.id] }] });
  assert.deepEqual(notRead(store.getTask(id)!, []), [{ text: 'Keep the API', evIds: [lost.id] }]);
});
