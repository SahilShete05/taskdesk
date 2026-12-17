// The decision stack in a task: Needs you while cards wait (also while the agent works), picks reach the agent after
// the grace time, a restart sends waiting picks, report_done's check, the push text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-stackflow-'));
const store = await import('./store.ts');
const flow = await import('./stackflow.ts');
const { viewOf, message } = await import('./push.ts');
const { until } = await import('./testuntil.ts');
const { GRACE_MS } = await import('./stack.ts');

const sent: { taskId: string; text: string }[] = [];
const toSent = (taskId: string, text: string) => void sent.push({ taskId, text });
flow.setStackSender(toSent);
flow.setStackNames((p) => (p === 'tim' ? 'Tim' : 'Janik'));

const cards = [
  { id: 'pr-1', question: 'Merge #1?', options: [{ label: 'Merge' }, { label: 'Later' }], explain: 'Plain words' },
  { id: 'pr-2', question: 'Merge #2?', options: [{ label: 'Merge' }, { label: 'Decline' }] },
];

test('a stack with waiting cards puts the task under Needs you, also while its agent works', () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm' });
  store.updateTask(t.id, { status: 'working', busy: true });
  assert.equal(viewOf(store.getTask(t.id)!), 'working');
  const r = flow.changeStack(t.id, { title: 'PR round 2', add: cards });
  assert.ok(!r.error, r.text);
  assert.equal(store.getTask(t.id)!.asking, true);
  assert.equal(viewOf(store.getTask(t.id)!), 'input');
  assert.equal(message(store.getTask(t.id)!).body, '2 decisions wait: PR round 2');
  // both decided: back to Working
  const ev = flow.currentStack(t.id)!;
  assert.ok(flow.pickCard(t.id, ev.id, { card: 'pr-1', option: 0, rev: 1 }).ok);
  assert.ok(flow.pickCard(t.id, ev.id, { card: 'pr-2', option: 1, rev: 1 }).ok);
  assert.equal(store.getTask(t.id)!.asking, false);
  assert.equal(viewOf(store.getTask(t.id)!), 'working');
});

test('picks reach the agent bundled after the grace time; undo before that sends nothing', async () => {
  sent.length = 0;
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm' });
  flow.changeStack(t.id, { title: 'Round', add: cards });
  const ev = flow.currentStack(t.id)!;
  const now = Date.now();
  flow.pickCard(t.id, ev.id, { card: 'pr-1', option: 0, rev: 1, note: 'go' }, now);
  flow.pickCard(t.id, ev.id, { card: 'pr-2', option: 1, rev: 1 }, now);
  assert.ok(store.getTask(t.id)!.stackDue);
  await flow.undoCard(t.id, ev.id, 'pr-2', 'Janik');
  assert.equal(sent.length, 0);
  await flow.flushStacks(t.id, now + 10_000);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /^Decisions: pr-1 Merge\n\[Decision stack "Round"\] Janik decided a card:/);
  assert.match(sent[0].text, /Janik's note: go/);
  assert.equal(store.getTask(t.id)!.stackDue, undefined);
  const after = flow.currentStack(t.id)!;
  assert.equal(after.cards[0].decision?.sent, true);
  assert.equal(after.cards[1].state, 'open');
  // taken back after it was sent: the agent hears it, the card waits again
  await flow.undoCard(t.id, ev.id, 'pr-1', 'Janik');
  assert.equal(sent.length, 2);
  assert.match(sent[1].text, /took back the decision on \[pr-1\]/);
  assert.equal(flow.currentStack(t.id)!.cards[0].state, 'open');
});

test('picks by two people in one bundle name each person with their own pick and note', async () => {
  sent.length = 0;
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm' });
  flow.changeStack(t.id, { title: 'Round', add: cards });
  const ev = flow.currentStack(t.id)!;
  const now = Date.now();
  assert.ok(flow.pickCard(t.id, ev.id, { card: 'pr-1', option: 0, rev: 1, by: 'tim', note: 'ship it' }, now).ok);
  assert.ok(flow.pickCard(t.id, ev.id, { card: 'pr-2', option: 1, rev: 1, by: 'janik', note: 'later' }, now).ok);
  await flow.flushStacks(t.id, now + 20_000);
  assert.equal(sent.length, 1);
  const [, ...sections] = sent[0].text.split('\n[Decision stack ');
  const tim = sections.find((x) => x.includes('Tim decided'))!;
  const janik = sections.find((x) => x.includes('Janik decided'))!;
  assert.match(tim, /\[pr-1\][\s\S]*Tim's note: ship it/);
  assert.doesNotMatch(tim, /pr-2|later/);
  assert.match(janik, /\[pr-2\][\s\S]*Janik's note: later/);
  assert.doesNotMatch(janik, /pr-1|ship it/);
});

test('a pick made while the agent works on the last bundle goes out after the grace time, not a turn later (#2817)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  t.after(() => flow.setStackSender(toSent));
  sent.length = 0;
  let endTurn = () => {};
  // The first bundle starts the agent's turn: runner.ts `send` returns when that turn ends.
  flow.setStackSender((taskId, text) => {
    toSent(taskId, text);
    if (sent.length === 1) return new Promise<void>((done) => (endTurn = done));
  });
  const t1 = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm' });
  flow.changeStack(t1.id, { title: 'Round', add: cards });
  const ev = flow.currentStack(t1.id)!;
  flow.pickCard(t1.id, ev.id, { card: 'pr-1', option: 0, rev: 1 }, Date.now() - 10_000);
  const turn = flow.flushStacks(t1.id);
  assert.equal(sent.length, 1);
  t.mock.timers.tick(60_000); // the agent works on pr-1 for a minute
  assert.ok(flow.pickCard(t1.id, ev.id, { card: 'pr-2', option: 0, rev: 1 }).ok);
  t.mock.timers.tick(1_000);
  endTurn();
  await turn;
  t.mock.timers.tick(GRACE_MS - 1_000);
  assert.equal(sent.length, 2, 'pr-2 went out 5 s after its pick');
  assert.match(sent[1].text, /^Decisions: pr-2 Merge/);
  assert.equal(store.getTask(t1.id)!.stackDue, undefined);
  t.mock.timers.runAll(); // the store's save timer runs here, not frozen by the mock for the tests after this one
});

test('a second person gets a 409 with who decided first; a stale card a 409 too', () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm' });
  flow.changeStack(t.id, { title: 'Round', add: cards });
  const ev = flow.currentStack(t.id)!;
  assert.ok(flow.pickCard(t.id, ev.id, { card: 'pr-1', option: 0, rev: 1, by: 'tim' }).ok);
  const r = flow.pickCard(t.id, ev.id, { card: 'pr-1', option: 1, rev: 1, by: 'janik' });
  assert.ok(!r.ok && r.status === 409 && /by Tim: Merge/.test(r.error));
  flow.changeStack(t.id, { update: [{ id: 'pr-2', options: [{ label: 'Build' }] }] });
  const s = flow.pickCard(t.id, ev.id, { card: 'pr-2', option: 0, rev: 1 });
  assert.ok(!s.ok && s.status === 409 && s.card?.rev === 2);
});

test('a restart sends picks whose time passed', async () => {
  sent.length = 0;
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm' });
  flow.changeStack(t.id, { title: 'Round', add: cards });
  const ev = flow.currentStack(t.id)!;
  flow.pickCard(t.id, ev.id, { card: 'pr-1', option: 0, rev: 1 }, Date.now() - 60_000);
  flow.resumeStackFlushes();
  await until('the waiting pick went out', () => sent.some((s) => s.taskId === t.id), 2000);
  assert.equal(sent.filter((s) => s.taskId === t.id).length, 1);
});

test('stackUnfinished lists what keeps the agent from done; the tool without cards explains how to start', () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm' });
  assert.deepEqual(flow.stackUnfinished(t.id), []);
  assert.match(flow.changeStack(t.id, { withdraw: [{ id: 'x', why: 'y' }] }).text, /No open stack/);
  flow.changeStack(t.id, { title: 'Round', add: cards });
  assert.equal(flow.stackUnfinished(t.id).length, 2);
  flow.closeStacks(t.id, 'Done');
  assert.deepEqual(flow.stackUnfinished(t.id), []);
  assert.equal(store.getTask(t.id)!.asking, false);
});

test('archiving a workflow task closes its waiting stack', () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm' });
  store.updateTask(t.id, { workflow: { jobs: [{ id: 'j', cron: '0 8 * * *', prompt: 'p', nextRunAt: Date.now() + 3600_000 }] } as never, status: 'input', pending: 'reply' });
  flow.changeStack(t.id, { title: 'Round', add: cards });
  store.updateTask(t.id, { status: 'archived', pending: null });
  assert.equal(flow.currentStack(t.id), undefined);
  assert.equal(store.getTask(t.id)!.asking, false);
});

test('status for a card of an older open stack reaches that stack after a fresh one', () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm' });
  flow.changeStack(t.id, { title: 'Round 1', add: cards });
  const first = flow.currentStack(t.id)!;
  flow.changeStack(t.id, { title: 'Round 2', fresh: true, add: [{ id: 'pr-9', question: 'Merge #9?', options: [{ label: 'Merge' }] }] });
  assert.ok(flow.pickCard(t.id, first.id, { card: 'pr-1', option: 0, rev: 1 }).ok);
  const r = flow.changeStack(t.id, { status: [{ id: 'pr-1', state: 'running' }] });
  assert.ok(!r.error, r.text);
  assert.equal(flow.stacksOf(t.id)[0].cards.find((c) => c.id === 'pr-1')!.state, 'running');
});

test('closeStack closes a stack without deciding the rest, clears asking, and can reopen on Undo', () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm' });
  flow.changeStack(t.id, { title: 'Round', add: cards });
  const st = flow.currentStack(t.id)!;
  assert.equal(store.getTask(t.id)!.asking, true);
  assert.equal(flow.stackWaitsIn(t.id), true);

  const closed = flow.closeStack(t.id, st.id, 'Tim');
  assert.deepEqual(closed, { ok: true });
  assert.equal(flow.stackWaitsIn(t.id), false);
  assert.deepEqual(flow.stackUnfinished(t.id), []);
  assert.equal(store.getTask(t.id)!.asking, false);
  assert.equal(flow.stacksOf(t.id)[0].closed, 'Closed by Tim');

  // Idempotent close
  assert.deepEqual(flow.closeStack(t.id, st.id, 'Tim'), { ok: true, already: true });

  // Undo reopens it
  const reopened = flow.closeStack(t.id, st.id, 'Tim', true);
  assert.deepEqual(reopened, { ok: true, reopened: true });
  assert.equal(flow.stackWaitsIn(t.id), true);
  assert.equal(store.getTask(t.id)!.asking, true);
  assert.equal(flow.stacksOf(t.id)[0].closed, undefined);

  // Unknown stack returns 404
  assert.equal(flow.closeStack(t.id, 'missing', 'Tim').ok, false);
});

test('adding new cards after every card of the previous stack finished starts a new stack event', () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm' });
  flow.changeStack(t.id, { title: 'Round 1', add: [cards[0]] });
  const first = flow.currentStack(t.id)!;
  assert.ok(flow.pickCard(t.id, first.id, { card: 'pr-1', option: 0, rev: 1 }).ok);
  assert.ok(!flow.changeStack(t.id, { status: [{ id: 'pr-1', state: 'done', note: 'Merged' }] }).error);

  // Adding new cards now leaves Round 1 intact in history and creates a new stack at the current position.
  const r2 = flow.changeStack(t.id, { title: 'Round 2', add: [cards[1]] });
  assert.ok(!r2.error, r2.text);
  const all = flow.stacksOf(t.id);
  assert.equal(all.length, 2);
  assert.equal(all[0].title, 'Round 1');
  assert.deepEqual(all[0].cards.map((c) => c.id), ['pr-1']);
  assert.equal(all[1].title, 'Round 2');
  assert.deepEqual(all[1].cards.map((c) => c.id), ['pr-2']);

  // While Round 2 still has an open card, adding another card updates Round 2 instead of starting a third stack.
  const r3 = flow.changeStack(t.id, { add: [{ id: 'pr-3', question: 'Merge #3?', options: [{ label: 'Merge' }] }] });
  assert.ok(!r3.error, r3.text);
  assert.equal(flow.stacksOf(t.id).length, 2);
  assert.deepEqual(flow.stacksOf(t.id)[1].cards.map((c) => c.id), ['pr-2', 'pr-3']);
});
