// The event lists in memory (store.ts): a list nobody used for a while is dropped and read again from its file, and
// the checks that run over every task (open cards, the merge check) work from small indexes without reading it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-storeevents-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';

const store = await import('./store.ts');

const card = { kind: 'ask' as const, question: 'Q?', options: [], links: [], commands: [] };

test('an idle list is dropped and comes back the same from its file, patches included', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  store.addEvent(t.id, { kind: 'assistant', text: 'hello' });
  const tool = store.addEvent(t.id, { kind: 'tool', name: 'Bash', summary: 'ls', input: '{}' });
  store.patchEvent(t.id, tool.id, { result: 'a b c' });
  const before = store.getEvents(t.id);
  assert.equal(store.eventsLoaded(t.id), true);
  assert.equal(store.sweepEvents(60_000), 0, 'just used: kept');
  assert.ok(store.sweepEvents(0) >= 1);
  assert.equal(store.eventsLoaded(t.id), false);
  assert.deepEqual(store.getEvents(t.id), before);
  // A patch to a dropped list reads it first and lands on the event.
  store.sweepEvents(0);
  store.patchEvent(t.id, tool.id, { isError: true });
  assert.equal((store.getEvents(t.id).find((e) => e.id === tool.id) as { isError?: boolean }).isError, true);
});

test('the first event after a partial last line survives a reload', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  const file = path.join(dir, 'data', 'events', `${t.id}.jsonl`);
  fs.writeFileSync(file, '{"id":');
  const next = store.addEvent(t.id, { kind: 'assistant', text: 'after restart' });
  store.sweepEvents(0);
  assert.deepEqual(store.getEvents(t.id), [next]);
});

test('a disk-full append can be retried without losing either event on reload', (ctx) => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  const first = store.addEvent(t.id, { kind: 'assistant', text: 'first' });
  ctx.mock.method(fs, 'appendFileSync', (file: fs.PathOrFileDescriptor, line: string) => {
    fs.writeFileSync(file, line.slice(0, 6), { flag: 'a' });
    throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
  }, { times: 1 });
  const second = store.addEvent(t.id, { kind: 'assistant', text: 'second' });
  assert.equal(store.writeProblem(), 'disk full');
  assert.equal(store.flushTasks(), true);
  store.sweepEvents(0);
  assert.equal(store.eventsLoaded(t.id), false);
  assert.deepEqual(store.getEvents(t.id), [first, second]);
});

test('a complete last event without a newline can still be patched', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  const ask = store.addEvent(t.id, card);
  const file = path.join(dir, 'data', 'events', `${t.id}.jsonl`);
  fs.truncateSync(file, fs.statSync(file).size - 1);
  store.sweepEvents(0);
  store.patchEvent(t.id, ask.id, { answered: true });
  store.sweepEvents(0);
  assert.deepEqual(store.getEvents(t.id), [{ ...ask, answered: true }]);
});

test('a working task keeps its list in memory', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  store.addEvent(t.id, { kind: 'assistant', text: 'working' });
  store.updateTask(t.id, { busy: true });
  store.sweepEvents(0);
  assert.equal(store.eventsLoaded(t.id), true);
  store.updateTask(t.id, { busy: false });
  store.sweepEvents(0);
  assert.equal(store.eventsLoaded(t.id), false);
});

test('open cards and the newest event time are known without reading a dropped list', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  const ask = store.addEvent(t.id, card);
  const at = store.lastEventAt(t.id);
  assert.equal(at, ask.at);
  store.sweepEvents(0);
  assert.equal(store.hasOpenCard(t.id), true);
  assert.equal(store.askEvents(t.id).length, 1);
  assert.equal(store.lastEventAt(t.id), at);
  assert.equal(store.eventsLoaded(t.id), false, 'answered from the indexes');
  // Answered after the list was dropped: the index follows the list read again for the patch.
  store.patchEvent(t.id, ask.id, { answered: true });
  assert.equal(store.hasOpenCard(t.id), false);
  store.sweepEvents(0);
  assert.equal(store.hasOpenCard(t.id), false);
  // A new card on a list read again.
  store.addEvent(t.id, card);
  assert.equal(store.hasOpenCard(t.id), true);
  assert.equal(store.askEvents(t.id).length, 2);
});

test('a list with lines not written yet is never dropped', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  store.addEvent(t.id, { kind: 'assistant', text: 'first' });
  // The events folder goes away: the next append fails and stays in memory.
  const events = path.join(dir, 'data', 'events');
  const aside = `${events}.aside`;
  fs.renameSync(events, aside);
  try {
    store.addEvent(t.id, { kind: 'assistant', text: 'not on disk yet' });
    store.sweepEvents(0);
    assert.equal(store.eventsLoaded(t.id), true);
    assert.equal(store.getEvents(t.id).length, 2);
  } finally {
    fs.renameSync(aside, events);
  }
});

test('an unwritable event file does not hold up another task’s appends or retries', () => {
  const a = store.createTask({ prompt: 'a', cwd: dir, model: 'm' });
  const b = store.createTask({ prompt: 'b', cwd: dir, model: 'm' });
  const fileA = path.join(dir, 'data', 'events', `${a.id}.jsonl`);
  const fileB = path.join(dir, 'data', 'events', `${b.id}.jsonl`);
  const savedTexts = (file: string) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line).text);
  store.getEvents(a.id);
  store.getEvents(b.id);
  fs.mkdirSync(fileA); // Appending to a directory fails even when the tests run as root.
  try {
    store.addEvent(a.id, { kind: 'assistant', text: 'first A' });
    fs.mkdirSync(fileB);
    try {
      store.addEvent(b.id, { kind: 'assistant', text: 'first B' });
    } finally {
      fs.rmdirSync(fileB);
    }
    assert.equal(store.flushTasks(), false, 'A is still blocked');
    assert.ok(store.writeProblem());
    assert.deepEqual(savedTexts(fileB), ['first B']);
    store.addEvent(b.id, { kind: 'assistant', text: 'second B' });
    assert.deepEqual(savedTexts(fileB), ['first B', 'second B']);
    store.addEvent(a.id, { kind: 'assistant', text: 'second A' });
  } finally {
    fs.rmdirSync(fileA);
  }
  assert.equal(store.flushTasks(), true);
  assert.equal(store.writeProblem(), null);
  assert.deepEqual(savedTexts(fileA), ['first A', 'second A']);
});

test('over the budget the least recently used lists go first; a working task’s stays', () => {
  const ids = Array.from({ length: 4 }, (_, i) => {
    const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
    store.addEvent(t.id, { kind: 'assistant', text: `${i} ${'x'.repeat(1000)}` });
    return t.id;
  });
  store.updateTask(ids[0], { busy: true });
  store.getEvents(ids[1]);
  // Room for about two of them: 0 works, 1 was read last; 2 and 3 go.
  store.trimEventsTo(2500);
  assert.deepEqual(ids.map((id) => store.eventsLoaded(id)), [true, true, false, false]);
  assert.equal(store.getEvents(ids[3]).length, 1, 'read again when needed');
  store.updateTask(ids[0], { busy: false });
  store.trimEventsTo(0);
  assert.deepEqual(ids.map((id) => store.eventsLoaded(id)), [false, false, false, false]);
});

test('getTask finds new tasks and forgets deleted ones', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  assert.equal(store.getTask(t.id), t);
  store.deleteTask(t.id);
  assert.equal(store.getTask(t.id), undefined);
  assert.equal(store.listTasks().some((x) => x.id === t.id), false);
});

test('tasksVersion grows with every change the apps hear of', () => {
  const v = store.tasksVersion();
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  assert.ok(store.tasksVersion() > v);
  const w = store.tasksVersion();
  store.broadcast({ type: 'delta', taskId: t.id, text: 'x' });
  assert.equal(store.tasksVersion(), w, 'streamed text changes no task');
  store.updateTask(t.id, { title: 'new' });
  assert.ok(store.tasksVersion() > w);
});

test('a field patched to undefined stays gone after the list is read again', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  const ask = store.addEvent(t.id, { ...card, freshSession: 'old' } as never);
  store.patchEvent(t.id, ask.id, { freshSession: undefined });
  assert.equal('freshSession' in (store.getEvents(t.id).find((e) => e.id === ask.id) as object), false);
  store.sweepEvents(0);
  assert.equal(store.eventsLoaded(t.id), false);
  assert.equal('freshSession' in (store.getEvents(t.id).find((e) => e.id === ask.id) as object), false);
});

test('a read error is not taken for an empty chat', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  store.addEvent(t.id, { ...card } as never);
  store.sweepEvents(0);
  const file = path.join(dir, 'data', 'events', `${t.id}.jsonl`);
  const keep = fs.readFileSync(file);
  fs.rmSync(file);
  fs.mkdirSync(file); // reading a folder fails with EISDIR, not ENOENT
  assert.deepEqual(store.getEvents(t.id), [], 'nothing this time');
  assert.equal(store.hasOpenCard(t.id), true, 'the card index stays');
  assert.equal(store.eventsLoaded(t.id), false, 'nothing cached');
  fs.rmdirSync(file);
  fs.writeFileSync(file, keep);
  assert.equal(store.getEvents(t.id).length, 1);
});

test('deleting a task removes its chat from disk', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  store.addEvent(t.id, { kind: 'assistant', text: 'secret' });
  const file = path.join(dir, 'data', 'events', `${t.id}.jsonl`);
  store.deleteTask(t.id);
  assert.equal(fs.existsSync(file), false);
});

test('a turn that goes on after Delete writes no chat again (an incognito task leaves nothing on disk)', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm', incognito: true });
  const tool = store.addEvent(t.id, { kind: 'tool', name: 'Bash', summary: 'ls', input: '{}' });
  const file = path.join(dir, 'data', 'events', `${t.id}.jsonl`);
  store.deleteTask(t.id);
  // The stopped engine's last stream lines still arrive.
  store.addEvent(t.id, { kind: 'assistant', text: 'late secret' });
  store.patchEvent(t.id, tool.id, { result: 'late result' });
  store.flushTasks();
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(store.getEvents(t.id), []);
});

test('a retried append whose first try wrote part of it shows each event once (#2894)', (ctx) => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  let calls = 0;
  ctx.mock.method(fs, 'appendFileSync', (file: fs.PathOrFileDescriptor, data: string) => {
    // The first append fails before writing; the second writes the first line and half of the next, then fails.
    if (++calls === 2) fs.writeFileSync(file, data.slice(0, data.indexOf('\n', data.indexOf('{')) + 7), { flag: 'a' });
    throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
  }, { times: 2 });
  const first = store.addEvent(t.id, { kind: 'assistant', text: 'first' });
  const second = store.addEvent(t.id, { kind: 'assistant', text: 'second' });
  assert.equal(store.flushTasks(), true);
  store.sweepEvents(0);
  assert.deepEqual(store.getEvents(t.id), [first, second]);
});

test('Task.plan: the step list follows the plan tools, a done card closes it, a rewind takes a step back, and an old task gets it on its first read', async () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  const create = (subject: string, n: number) => {
    const ev = store.addEvent(t.id, { kind: 'tool', name: 'TaskCreate', summary: subject, input: JSON.stringify({ subject, activeForm: `Doing ${subject}` }) });
    store.patchEvent(t.id, ev.id, { result: `Task #${n} created successfully: ${subject}` });
    return ev;
  };
  const update = (taskId: string, status: string) => store.addEvent(t.id, { kind: 'tool', name: 'TaskUpdate', summary: 'u', input: JSON.stringify({ taskId, status }) });
  assert.equal(store.getTask(t.id)?.plan, undefined);
  create('A', 1);
  create('B', 2);
  update('1', 'in_progress');
  const plan = () => store.getTask(t.id)?.plan?.map((p) => `${p.content}:${p.status}`);
  assert.deepEqual(plan(), ['A:in_progress', 'B:pending']);
  assert.deepEqual(store.getTask(t.id)?.now, { text: 'Doing A', step: 1, of: 2 });
  // The plan's own steps are quiet: no step in the chat on any app.
  assert.equal((store.getEvents(t.id)[0] as { quiet?: boolean }).quiet, true);
  // A step on the way: the Now line in present tense, with its key for the apps.
  store.addEvent(t.id, { kind: 'tool', name: 'Read', summary: 'r', input: JSON.stringify({ file_path: '/w/a.ts' }) });
  const done = update('1', 'completed');
  assert.deepEqual(plan(), ['A:completed', 'B:pending']);
  // A rewind of that update takes the step back.
  store.patchEvent(t.id, done.id, { hidden: 'rewound' });
  assert.deepEqual(plan(), ['A:in_progress', 'B:pending']);
  store.addEvent(t.id, { kind: 'done', summary: 'ok' } as never);
  assert.deepEqual(plan(), ['A:completed', 'B:completed']);
  // A task from before Task.plan: filled in once its events are read.
  const task = store.getTask(t.id)!;
  delete task.plan;
  store.sweepEvents(0);
  store.getEvents(t.id);
  await new Promise((r) => queueMicrotask(() => r(null))); // allow: the backfill runs in a microtask after the read
  assert.deepEqual(plan(), ['A:completed', 'B:completed']);
});

test('the Now line of a step is in present tense with its key, so each app translates it', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  store.addEvent(t.id, { kind: 'tool', name: 'Bash', summary: 'b', input: JSON.stringify({ command: 'cd /w && pnpm test' }) });
  assert.deepEqual(store.getTask(t.id)?.now, { text: 'Running a command', key: 'Running a command' });
  assert.equal(store.getTask(t.id)?.plan ?? null, null);
});
