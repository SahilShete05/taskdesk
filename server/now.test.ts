// The Now line (now.ts) and Your to-dos: what a working task does right now, and the open to-dos of its newest done
// card, kept on the task by the store; plus "option + note" (asks.ts withNote).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-now-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { nowOf, applyPlan, openTodosOf } = await import('./now.ts');
const { withNote } = await import('./asks.ts');

const tool = (name: string, input: unknown, result?: string) => ({ id: 'x', at: 0, kind: 'tool' as const, name, summary: '', input: JSON.stringify(input), result });

test('the plan item in progress is the Now line, with its step', () => {
  const plan = applyPlan(null, tool('TodoWrite', { todos: [{ content: 'Read', status: 'completed' }, { content: 'Build', activeForm: 'Building the dock', status: 'in_progress' }, { content: 'Test', status: 'pending' }] }));
  assert.deepEqual(nowOf(plan, null), { text: 'Building the dock', step: 2, of: 3 });
});

test('TaskCreate and TaskUpdate build the plan like the web PlanCard', () => {
  let plan = applyPlan(null, tool('TaskCreate', { subject: 'One' }, 'Task #1 created'));
  plan = applyPlan(plan, tool('TaskCreate', { subject: 'Two', activeForm: 'Doing two' }, 'Task #2 created'));
  plan = applyPlan(plan, tool('TaskUpdate', { taskId: '2', status: 'in_progress' }));
  assert.deepEqual(nowOf(plan, null), { text: 'Doing two', step: 2, of: 2 });
});

test('without a plan the last step says what happens, in present tense, with its key for the apps', () => {
  assert.deepEqual(nowOf(null, tool('Bash', { command: 'cd /w && pnpm test', description: 'Run the tests' })), { text: 'Running a command', key: 'Running a command' });
  assert.deepEqual(nowOf(null, tool('Edit', { file_path: '/a/web/Chat.tsx', old_string: 'a', new_string: 'b' })), { text: 'Editing Chat.tsx', key: 'Editing {file}', vars: { file: 'Chat.tsx' } });
  assert.equal(nowOf(null, tool('mcp__linear__create_issue', { title: 'x' }))?.key, 'Using {server}: {what}');
  // A key without a present tense keeps its own words.
  assert.deepEqual(nowOf(null, tool('mcp__taskdesk__memory_save', {})), { text: 'Saved a memory', key: 'Saved a memory' });
  assert.equal(nowOf(null, null), null);
  // With a plan whose step is not taken up: the last step, and where the plan is.
  const plan = applyPlan(null, tool('TodoWrite', { todos: [{ content: 'A', status: 'completed' }, { content: 'B', status: 'pending' }] }));
  assert.deepEqual(nowOf(plan, tool('Read', { file_path: '/x/notes.md' })), { text: 'Reading notes.md', key: 'Reading {file}', vars: { file: 'notes.md' }, step: 2, of: 2 });
});

test('a connector tool names its connector as the chat does, also a claude.ai connector or a plugin', () => {
  // The Now line comes from the step's item (web/toolitem.ts nowItem): a browser tool reads as what it does.
  assert.equal(nowOf(null, tool('mcp__browser-mac__navigate', {}))?.text, 'Opening a page');
  assert.equal(nowOf(null, tool('mcp__claude_ai_Gmail__search_threads', {}))?.text, 'Using Gmail: search threads');
  assert.equal(nowOf(null, tool('mcp__plugin_vercel-plugin_vercel__authenticate', {}))?.text, 'Using Vercel: authenticate');
});

test('the store keeps Task.now while the agent works and drops it when it stops', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  store.updateTask(t.id, { busy: true });
  store.addEvent(t.id, { kind: 'tool', name: 'TodoWrite', summary: '', input: JSON.stringify({ todos: [{ content: 'A', activeForm: 'Doing A', status: 'in_progress' }, { content: 'B', status: 'pending' }] }) });
  assert.deepEqual(store.getTask(t.id)!.now, { text: 'Doing A', step: 1, of: 2 });
  store.addEvent(t.id, { kind: 'tool', name: 'Read', summary: '', input: JSON.stringify({ file_path: '/x/y/z.ts' }) });
  assert.equal(store.getTask(t.id)!.now?.text, 'Doing A', 'the plan item wins over the last step');
  store.updateTask(t.id, { busy: false });
  assert.equal(store.getTask(t.id)!.now, null);
});

test('open to-dos of the newest done card stay on the task, also after Archive, until ticked', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  const done = store.addEvent(t.id, { kind: 'done', summary: 's', links: [], todos: [{ text: 'Approve DNS' }, { text: 'Pay invoice' }] });
  assert.deepEqual(store.getTask(t.id)!.openTodos, [{ i: 0, text: 'Approve DNS' }, { i: 1, text: 'Pay invoice' }]);
  store.updateTask(t.id, { status: 'archived' });
  store.patchEvent(t.id, done.id, { todos: [{ text: 'Approve DNS', done: true }, { text: 'Pay invoice' }] });
  assert.deepEqual(store.getTask(t.id)!.openTodos, [{ i: 1, text: 'Pay invoice' }]);
  assert.deepEqual(store.getTask(t.id)!.doneTodos, [{ i: 0, text: 'Approve DNS', at: 0 }], 'a ticked one stays under Done (undo a misclick)');
  store.patchEvent(t.id, done.id, { todos: [{ text: 'Approve DNS' }, { text: 'Pay invoice' }] });
  assert.equal(store.getTask(t.id)!.doneTodos, undefined, 'unticked: back in the open list');
  assert.equal(store.getTask(t.id)!.openTodos?.length, 2);
  store.addEvent(t.id, { kind: 'done', summary: 'again', links: [] });
  assert.equal(store.getTask(t.id)!.openTodos, undefined, 'a newer done card without to-dos replaces them');
  assert.deepEqual(openTodosOf([]), []);
});

test('option + note: the reply first, the note on its own paragraph', () => {
  assert.equal(withNote('EU', ''), 'EU');
  assert.equal(withNote('EU', ' but keep backups in the US '), 'EU\n\nbut keep backups in the US');
});
