// Outdated question cards: the agent closes the ones that no longer fit (close_question), a done report closes the
// rest, and a Mac command that ran without its card closes the card that waited for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-close-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { taskdeskTools, matchAsks } = await import('./tools.ts');
const { openAsks } = await import('./runner.ts');

type Ask = Extract<ReturnType<typeof store.getEvents>[number], { kind: 'ask' }>;
const newTask = () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  // "wait": the orchestrator stays out of report_done.
  store.updateTask(t.id, { lastMode: 'wait', status: 'input', pending: 'ask' });
  return t;
};
const ask = (taskId: string, question: string, commands: Ask['commands'] = []) =>
  store.addEvent(taskId, { kind: 'ask', question, options: [], links: [], commands }) as Ask;
const tools = (taskId: string) => {
  const outcome = { ask: null, done: null } as { ask: Ask | null; done: unknown };
  const all = taskdeskTools(taskId, () => outcome as never);
  return { outcome, tool: (name: string) => all.find((t) => t.name === name)! };
};
// Also hidden cards (a card replaced in its own turn leaves the chat: asks.ts replacedUnseen).
const card = (taskId: string, id: string) => store.askEvents(taskId).find((e) => e.id === id) as Ask & { closed?: string; hidden?: string };

test('matchAsks: exact question, or the start of one (also cut with …)', () => {
  const open = [{ question: 'Run on your Mac: End-to-end test of Run on Mac' }, { question: 'Your Mac is waiting for your OK. Press **⇧D**' }];
  assert.equal(matchAsks(open, 'run on your mac: end-to-end test of run on mac').length, 1);
  assert.equal(matchAsks(open, 'Your Mac is waiting for your OK…')[0], open[1]);
  assert.equal(matchAsks(open, 'Your Mac is waiting for your OK. Press ⇧D').length, 1, 'markdown is ignored');
  assert.equal(matchAsks(open, 'Something else').length, 0);
});

test('close_question closes the named card with its reason; the task leaves "Question" when none is left', async () => {
  const t = newTask();
  const a = ask(t.id, 'Run on your Mac: End-to-end test');
  const b = ask(t.id, 'Your Mac is waiting for your OK');
  const { tool } = tools(t.id);
  const r1 = await tool('close_question').handler({ questions: ['Run on your Mac'], reason: 'Ran without a click after the update.' });
  assert.match(r1.content[0].text, /Still open: "Your Mac is waiting/);
  assert.equal(card(t.id, a.id).answered, true);
  assert.equal(card(t.id, a.id).closed, 'Ran without a click after the update.');
  assert.equal(card(t.id, b.id).answered, undefined);
  assert.equal(store.getTask(t.id)?.pending, 'ask');
  const miss = await tool('close_question').handler({ questions: ['nope'], reason: 'x' });
  assert.equal(miss.isError, true);
  await tool('close_question').handler({ questions: ['all'], reason: 'The Mac is paired now.' });
  assert.equal(openAsks(t.id).length, 0);
  assert.equal(store.getTask(t.id)?.pending, 'reply');
});

test('report_done closes the cards that are still open and says so', async () => {
  const t = newTask();
  const a = ask(t.id, 'Allow the Mac in ⇧D');
  const { tool, outcome } = tools(t.id);
  const r = await tool('report_done').handler({ summary: 'Works end to end.' });
  assert.match(r.content[0].text, /Closed 1 open question card/);
  assert.equal(card(t.id, a.id).closed, 'Closed with the done report.');
  assert.equal(outcome.ask, null);
  assert.equal(store.getTask(t.id)?.pending, 'done');
});

test('ask_user: a new card replaces the earlier open card and keeps the replaced card folded in the chat', async () => {
  const t = newTask();
  const a = ask(t.id, 'Which region?');
  const { tool } = tools(t.id);
  const r = await tool('ask_user').handler({ question: 'Which region and which owner?' });
  assert.match(r.content[0].text, /replaced your earlier open card:\n- Which region\?/);
  assert.equal(card(t.id, a.id).closed, 'Replaced by a newer card.');
  assert.equal(card(t.id, a.id).hidden, undefined, 'replaced cards stay folded in the chat instead of disappearing');
  const open = openAsks(t.id);
  assert.deepEqual(open.map((x) => x.question), ['Which region and which owner?']);
  const again = await tool('ask_user').handler({ question: 'Only the owner?' });
  assert.match(again.content[0].text, /replaced your earlier open card/);
  assert.equal(openAsks(t.id).length, 1);
});

test('ask_user: a card the person wrote after stays in the chat, folded, when a newer card replaces it', async () => {
  const t = newTask();
  const a = ask(t.id, 'Which region?');
  store.addEvent(t.id, { kind: 'user', text: 'What do you mean by region?', by: 'person', mode: 'wait' });
  const { tool } = tools(t.id);
  await tool('ask_user').handler({ question: 'Which data region: EU or US?' });
  assert.equal(card(t.id, a.id).closed, 'Replaced by a newer card.');
  assert.equal(card(t.id, a.id).hidden, undefined);
  assert.ok(store.getEvents(t.id).some((e) => e.id === a.id));
});

test('ask_user keeps a card whose command waits for the computer; its queued job is not dropped', async () => {
  const t = newTask();
  const waiting = ask(t.id, 'Waits for your Mac (offline now): build', [{ label: 'Command', command: 'make', where: 'mac' }]);
  store.patchEvent(t.id, waiting.id, { mac: { 0: { state: 'queued', by: 'without asking' } } } as never);
  const plain = ask(t.id, 'Which region?');
  const { tool } = tools(t.id);
  const r = await tool('ask_user').handler({ question: 'Which owner?' });
  assert.match(r.content[0].text, /replaced your earlier open card:\n- Which region\?/);
  assert.doesNotMatch(r.content[0].text, /Waits for your Mac/);
  assert.equal(card(t.id, plain.id).closed, 'Replaced by a newer card.');
  assert.equal(card(t.id, waiting.id).closed, undefined);
  assert.deepEqual(card(t.id, waiting.id).mac, { 0: { state: 'queued', by: 'without asking' } });
  assert.deepEqual(openAsks(t.id).map((x) => x.question), ['Waits for your Mac (offline now): build', 'Which owner?']);
});

test('close_question: a card that stays closable (a Mac proposal) still counts as open after the close', async () => {
  const t = newTask();
  store.addEvent(t.id, { kind: 'ask', question: 'Allow this Mac?', options: [], links: [], commands: [], proposal: { kind: 'mac' } });
  ask(t.id, 'Which region?');
  const { tool } = tools(t.id);
  const r = await tool('close_question').handler({ questions: ['Which region?'], reason: 'Answered in the chat.' });
  assert.match(r.content[0].text, /Still open: "Allow this Mac\?"/);
  assert.equal(store.getTask(t.id)?.pending, 'ask');
});

test('report_done: open to-dos take a group by name and a due date; an unknown group is refused with the list', async () => {
  const todos = await import('./todos.ts');
  const g = todos.addGroup(null, 'Examplecorp');
  const t = newTask();
  const { tool } = tools(t.id);
  assert.match(String((tool('report_done').shape.open_todos as { description?: string }).description), /groups: Examplecorp/);
  assert.match(String((tool('report_done').shape.open_todos as { description?: string }).description), /whether now or in the future .*Set `due` to today .*use a "remind" next step if you should check or act on it later/);
  const nextStepsDesc = String((tool('report_done').shape.next_steps as { unwrap?: () => { element: { shape: { kind: { description?: string } } } } }).unwrap?.().element.shape.kind.description ?? '');
  assert.match(nextStepsDesc, /"remind": something you \(the agent\) can do or check once the time is right/);
  assert.match(nextStepsDesc, /Never use "remind" for something only .* can do\./);
  let r = await tool('report_done').handler({ summary: 'Done.', open_todos: [{ text: 'Pay', group: 'Nope' }] });
  assert.match(r.content[0].text, /No group "Nope"\. Groups: Examplecorp/);
  r = await tool('report_done').handler({ summary: 'Done.', open_todos: ['Sign', { text: 'Pay', group: 'examplecorp', due: '2026-12-24' }] });
  assert.match(r.content[0].text, /Reported/);
  assert.deepEqual(store.getTask(t.id)!.openTodos, [{ i: 0, text: 'Sign' }, { i: 1, text: 'Pay', due: '2026-12-24', group: g.id }]);
  // With agentTodos = 'off', report_done refuses open_todos on the server.
  const { saveSettings } = await import('./settings.ts');
  saveSettings({ agentTodos: 'off' });
  try {
    const refused = await tools(newTask().id).tool('report_done').handler({ summary: 'Done.', open_todos: ['Pay'] });
    assert.match(refused.content[0].text, /turned off agent edits of their to-dos/);
  } finally {
    saveSettings({ agentTodos: 'ask' });
  }
});

test('ask_user: the same question again while its card is open keeps that card (no copy, no replace)', async () => {
  const t = newTask();
  const { tool } = tools(t.id);
  const opts = [{ label: 'Research a question' }, { label: 'Draft a document' }];
  await tool('ask_user').handler({ question: 'What would you like help with first?', options: opts });
  const first = openAsks(t.id)[0];
  const again = await tool('ask_user').handler({ question: 'What would you like help with first? ', options: opts });
  assert.match(again.content[0].text, /already shown/);
  assert.deepEqual(openAsks(t.id).map((x) => x.id), [first.id]);
  assert.equal(store.getEvents(t.id).filter((e) => e.kind === 'ask').length, 1);
  // Other options make it a new card that replaces the first.
  await tool('ask_user').handler({ question: 'What would you like help with first?', options: [{ label: 'Work on code' }] });
  assert.equal(card(t.id, first.id).closed, 'Replaced by a newer card.');
});
