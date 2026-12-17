import { test } from 'node:test';
import assert from 'node:assert/strict';
import data from './demo.json' with { type: 'json' };
import { dayIn, finishWork, handle, nextFinish, seed } from './demo.ts';
import { DEMO_LEAVE_URL, DEMO_OPEN_URL, demoHere, leaveKey, tryKey } from './demolink.ts';

const NOW = Date.UTC(2026, 11, 15, 12, 0, 0);
const RELATIVE = ['ago', 'remindInDays', 'pinnedAgo', 'dueInDays', 'dueTime', 'doneAgo', 'folder'];
const get = (s: ReturnType<typeof seed>, path: string, now = NOW) => handle(s, 'GET', path, null, now).body as never;
const post = (s: ReturnType<typeof seed>, path: string, body: unknown, now = NOW) => handle(s, 'POST', path, body, now);

test('the demo starts with exactly the sample tasks, to-dos and issues of web/demo.json', () => {
  const s = seed(NOW);
  assert.deepEqual(
    s.tasks.map((t) => [t.id, t.title]),
    data.tasks.map((t) => [t.id, t.title]),
  );
  assert.deepEqual(
    s.todos.map((t) => t.id),
    data.todos.map((t) => t.id),
  );
  assert.deepEqual(
    s.issues.map((i) => i.key),
    data.issues.map((i) => i.key),
  );
  for (const id of Object.keys(data.events)) assert.ok(data.tasks.some((t) => t.id === id), `events of a task that is not there: ${id}`);
});

test('a sample chat’s messages get real times: recent, in the file’s order, the last one at the task’s own time', () => {
  const s = seed(NOW);
  for (const [id, raw] of Object.entries(data.events as Record<string, { id: string; at: number }[]>)) {
    const task = s.tasks.find((t) => t.id === id)!;
    const list = get(s, `/api/tasks/${id}/events`) as { id: string; at: number }[];
    assert.deepEqual(list.map((e) => e.id), raw.map((e) => e.id), id);
    assert.equal(list.at(-1)!.at, task.updatedAt, id);
    list.forEach((e, i) => {
      // Never the file's own number (1, 2, 5), which reads as a time in 1970.
      assert.ok(e.at > NOW - 7 * 86_400_000 && e.at <= task.updatedAt, `${id} ${e.id}: ${e.at}`);
      if (i > 0) assert.equal(Math.sign(e.at - list[i - 1].at), Math.sign(raw[i].at - raw[i - 1].at), `${id} ${e.id}`);
    });
  }
  // The file itself stays as it is: the phone apps read the same one.
  assert.equal(data.events.t1[0].at, 1);
});

test('relative times become absolute, and none of the file’s own keys reach an answer', () => {
  const s = seed(NOW);
  const answers = JSON.stringify([get(s, '/api/tasks'), get(s, '/api/todos'), get(s, '/api/issues')]);
  for (const k of RELATIVE) assert.ok(!answers.includes(`"${k}"`), k);
  const t1 = s.tasks.find((t) => t.id === 't1')!;
  assert.equal(t1.updatedAt, NOW - 120_000);
  assert.equal(t1.cwd, '/home/alice/Source/api');
  // Later until 08:00 UTC the next day; pinned since a day ago.
  assert.equal(s.tasks.find((t) => t.id === 't7')!.remindAt, Date.UTC(2026, 11, 16, 8));
  assert.deepEqual(s.tasks.find((t) => t.id === 't6')!.pins, { '': NOW - 86_400_000 });
  assert.equal(s.todos.find((t) => t.id === 'o1')!.due, `${dayIn(NOW, 0)}T17:00`);
  assert.equal(s.todos.find((t) => t.id === 'o3')!.due, dayIn(NOW, 2));
  assert.equal(s.todos.find((t) => t.id === 'o4')!.doneAt, NOW - 86_400_000);
  assert.equal(s.issues.find((i) => i.key === 'CO-8')!.doneAt, NOW - 3_600_000);
  // A routine knows its next run (the app shows it).
  const job = s.tasks.find((t) => t.id === 't6')!.workflow.jobs[0];
  assert.ok(job.nextRunAt > NOW && job.nextRunAt <= NOW + 86_400_000);
});

test('a picked option makes the task work, and a few seconds later it comes back with the done card', () => {
  const s = seed(NOW);
  assert.equal(post(s, '/api/tasks/t1/reply', { text: 'US', askId: 'a3', mode: 'continue' }).status, 200);
  const t1 = () => s.tasks.find((t) => t.id === 't1')!;
  assert.equal(t1().busy, true);
  assert.equal(t1().now.text, data.workingNow);
  const events = () => (get(s, '/api/tasks/t1/events') as { id: string; answered?: boolean; kind: string; text?: string }[]);
  assert.equal(events().find((e) => e.id === 'a3')?.answered, true);
  assert.equal(events().at(-1)?.text, 'US');
  assert.equal(nextFinish(s), Math.min(NOW + 20_000, NOW + data.workMs));
  // Not yet: still working.
  assert.deepEqual(finishWork(s, NOW + data.workMs - 1), []);
  get(s, '/api/tasks', NOW + data.workMs);
  assert.equal(t1().busy, false);
  assert.equal(t1().pending, 'done');
  const done = events().at(-1) as unknown as { kind: string; summary: string; nextSteps: { label: string }[] };
  assert.equal(done.kind, 'done');
  assert.equal(done.summary, data.done.summary);
  // A next step works again.
  post(s, '/api/tasks/t1/next', { index: 0 }, NOW + data.workMs + 1);
  assert.equal(t1().busy, true);
  assert.equal(events().at(-1)?.text, data.done.nextSteps[0].label);
});

test('new tasks, archive, later, to-dos and issues change the demo; unknown calls say so', () => {
  const s = seed(NOW);
  const made = post(s, '/api/tasks', { prompt: 'Write the changelog\nmore', cwd: '/home/alice/Source/docs' }).body as { id: string; title: string; busy: boolean };
  assert.equal(made.title, 'Write the changelog');
  assert.equal(made.busy, true);
  post(s, `/api/tasks/${made.id}/archive`, {});
  assert.ok(!(get(s, '/api/tasks?archived=none', NOW + 2 * 86_400_000) as { id: string }[]).some((t) => t.id === made.id));
  assert.equal((get(s, '/api/tasks/archive') as { tasks: { id: string }[] }).tasks[0].id, made.id);
  post(s, '/api/tasks/t3/remind', { until: NOW + 3_600_000 });
  assert.equal(s.tasks.find((t) => t.id === 't3')!.remindAt, NOW + 3_600_000);
  post(s, '/api/todos', { text: 'Call the bank' });
  assert.ok(s.todos.some((t) => t.text === 'Call the bank'));
  post(s, '/api/issues/API-11', { status: 'done' });
  assert.equal(s.issues.find((i) => i.key === 'API-11')!.doneAt, NOW);
  assert.ok(s.issues.every((i) => i.assignee !== 'agent' && !i.agentTask));
  assert.equal(handle(s, 'GET', '/api/terminals', null, NOW).status, 404);
  assert.equal(post(s, '/api/tasks/nope/reply', { text: 'x' }).status, 404);
});

test('the demo’s ways in and out: D, ⇧⌘L (Ctrl on Windows and Linux), and only the app’s own pages', () => {
  assert.equal(DEMO_OPEN_URL, 'taskdesk-demo://open');
  assert.equal(DEMO_LEAVE_URL, 'taskdesk-demo://leave');
  assert.ok(tryKey({ key: 'd' }) && tryKey({ key: 'D' }));
  assert.ok(!tryKey({ key: 'd', metaKey: true }) && !tryKey({ key: 'd', shiftKey: true }));
  assert.ok(leaveKey({ key: 'L', shiftKey: true, metaKey: true }) && leaveKey({ key: 'l', shiftKey: true, ctrlKey: true }));
  assert.ok(!leaveKey({ key: 'l', metaKey: true }) && !leaveKey({ key: 'l', shiftKey: true }));
  assert.ok(demoHere('taskdesk-app:'));
  assert.ok(!demoHere('https:') && !demoHere('http:'));
});
