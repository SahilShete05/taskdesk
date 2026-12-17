// Fork from a message (the message actions of the loop engine): the forked session holds the conversation
// before that message. A message sent twice is cut at the second one, and the first message forks empty.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-forkloop-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_OWN_LOOP = '1';

const store = await import('./store.ts');
const providers = await import('./providers.ts');
const { forkAt } = await import('./runner.ts');

const p = providers.addProvider({ kind: 'ollama', name: 'Loop', baseUrl: 'http://127.0.0.1:1', models: ['mock'] });
assert.equal(providers.engineOf(providers.getProvider(p.id)), 'loop');

const task = store.createTask({ prompt: 'p', cwd: dir, model: 'mock', provider: p.id });
const sessionId = 'loop-fork-test';
const messages = [
  { role: 'user', content: 'first' },
  { role: 'assistant', content: 'a1' },
  { role: 'user', content: 'same' },
  { role: 'assistant', content: 'a2' },
  { role: 'user', content: 'same' },
  { role: 'assistant', content: 'a3' },
  { role: 'user', content: 'after' },
  { role: 'assistant', content: 'a4' },
];
const file = path.join(dir, 'data', 'loop', `${sessionId}.json`);
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify({ id: sessionId, messages, updatedAt: 1 }));
store.updateTask(task.id, { sessionId, sessionProvider: p.id });

const first = store.addEvent(task.id, { kind: 'user', text: 'first', by: 'person', mode: 'continue' });
store.addEvent(task.id, { kind: 'user', text: 'same', by: 'person', mode: 'continue' });
const second = store.addEvent(task.id, { kind: 'user', text: 'same', by: 'person', mode: 'continue' });
const after = store.addEvent(task.id, { kind: 'user', text: 'after', by: 'person', mode: 'continue' });

async function keptAt(eventId: string) {
  const r = await forkAt(task.id, eventId);
  assert.ok(r.sessionId, 'a session was made');
  const data = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'loop', `${r.sessionId}.json`), 'utf8')) as { messages: { role: string; content: string }[] };
  return data.messages.map((m) => `${m.role}:${m.content}`);
}

test('fork from the second message with the same text keeps the conversation before it', async () => {
  assert.deepEqual(await keptAt(second.id), ['user:first', 'assistant:a1', 'user:same', 'assistant:a2']);
});

test('fork from a later message keeps everything before it', async () => {
  assert.deepEqual(await keptAt(after.id), ['user:first', 'assistant:a1', 'user:same', 'assistant:a2', 'user:same', 'assistant:a3']);
});

test('fork from the first message starts an empty session', async () => {
  assert.deepEqual(await keptAt(first.id), []);
});

test('fork from before a compaction makes no session, so the history is handed over', async () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'mock', provider: p.id });
  const sid = 'loop-fork-compacted';
  const messages = [
    { role: 'user', content: '[Taskdesk: the earlier part of this conversation was compacted. Its summary:\ns\n]' },
    { role: 'assistant', content: 'Understood.' },
    { role: 'user', content: 'three' },
    { role: 'assistant', content: 'a3' },
  ];
  fs.writeFileSync(path.join(dir, 'data', 'loop', `${sid}.json`), JSON.stringify({ id: sid, messages, updatedAt: 1 }));
  store.updateTask(t.id, { sessionId: sid, sessionProvider: p.id });
  store.addEvent(t.id, { kind: 'user', text: 'one', by: 'person', mode: 'continue' });
  const two = store.addEvent(t.id, { kind: 'user', text: 'two', by: 'person', mode: 'continue' });
  store.addEvent(t.id, { kind: 'user', text: 'three', by: 'person', mode: 'continue' });
  const files = fs.readdirSync(path.join(dir, 'data', 'loop')).length;
  assert.deepEqual(await forkAt(t.id, two.id), { sessionId: null, lastUuid: null });
  assert.equal(fs.readdirSync(path.join(dir, 'data', 'loop')).length, files, 'no session file is written');
});

test('a forked done card brings its open to-dos to the new task', () => {
  const src = store.createTask({ prompt: 's', cwd: dir, model: 'mock', provider: p.id });
  store.addEvent(src.id, { kind: 'done', summary: 'Done.', links: [], todos: [{ text: 'ship the fix' }] });
  const later = store.addEvent(src.id, { kind: 'user', text: 'later please', by: 'person', mode: 'continue' });
  const dst = store.createTask({ prompt: 'd', cwd: dir, model: 'mock', provider: p.id });
  store.copyEvents(src.id, dst.id, later.id);
  assert.deepEqual(store.getTask(dst.id)?.openTodos, [{ i: 0, text: 'ship the fix' }]);
});
