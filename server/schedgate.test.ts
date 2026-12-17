// Gates of scheduled runs (schedgate.ts): what skips a run, what starts it, and that a skipped run leaves no trace.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-gate-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
fs.mkdirSync(process.env.TASKDESK_DATA, { recursive: true });

const { gateDecision, runGate, gateFailure, isQuietEnd, workflowEnd, quietNote, doneBackToWorkflows, quietLineToHide } = await import('./schedgate.ts');
const store = await import('./store.ts');
const { tick } = await import('./runner.ts');

const r = (code: number | null, out = '', err = '', timedOut = false) => ({ code, out, err, timedOut });

test('gate skip marker takes precedence over timeout', () => {
  assert.equal(
    gateFailure(r(null, 'TASKDESK_SKIP nothing', '', true)),
    null
  );
  // The run decision agrees with the log: a gate that said skip and then hung starts no run.
  assert.deepEqual(gateDecision(r(null, 'checked\nTASKDESK_SKIP nothing\n', '', true)), { run: false });
  // Without the marker a timeout still starts the run, so a broken gate never hides one.
  assert.equal(gateDecision(r(null, 'checking…', '', true)).run, true);
});

test('exit 1 or a TASKDESK_SKIP line skips; exit 0 runs with the output; other exits run with a note', () => {
  assert.deepEqual(gateDecision(r(1)), { run: false });
  assert.deepEqual(gateDecision(r(0, 'checked\nTASKDESK_SKIP\n')), { run: false });
  assert.deepEqual(gateDecision(r(0)), { run: true, note: '' });
  const ran = gateDecision(r(0, '{"changed": true}\n'));
  assert.ok(ran.run && /gate of this run printed:\]\n\{"changed": true\}/.test(ran.note));
  const broken = gateDecision(r(2, '', 'jq: error: Could not open file'));
  assert.ok(broken.run && /exited with 2, so the run starts anyway/.test(broken.note) && /Could not open file/.test(broken.note));
  // A gate that hangs never hides a run.
  const slow = gateDecision(r(null, '', '', true));
  assert.ok(slow.run && /did not finish/.test(slow.note));
  // The marker only counts at the start of a line.
  assert.equal(gateDecision(r(0, 'no TASKDESK_SKIP here')).run, true);
});

test('a timed-out gate whose shell exited 1 counts as a timeout, as it starts the run', () => {
  assert.equal(gateDecision(r(1, '', '', true)).run, true);
  assert.equal(gateFailure(r(1, '', '', true)), 'gate-timeout');
});

test('runGate runs the command in a shell with its exit code and output', async () => {
  assert.deepEqual(await runGate('echo hi; exit 0', dir, null, 't1'), { code: 0, out: 'hi\n', err: '', timedOut: false });
  assert.equal((await runGate('test -n "$TASKDESK_TASK" && exit 1', dir, null, 't1')).code, 1);
  assert.equal((await runGate('sleep 5', dir, null, 't1', 200)).timedOut, true);
  // A folder that is gone: the gate runs in the home folder.
  assert.equal((await runGate('pwd', path.join(dir, 'gone'), null, 't1')).out.trim(), os.homedir());
});

test('runGate: a TASKDESK_SKIP line survives a log longer than the output limit', async () => {
  const skipped = await runGate(`printf 'TASKDESK_SKIP\\n%300000s' x`, dir, null, 't1');
  assert.deepEqual(gateDecision(skipped), { run: false });
});

test('a due run whose gate says skip starts no turn and shows nothing', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', title: 'Security watch' });
  store.updateTask(t.id, { status: 'input', pending: null, workflow: { jobs: [{ id: 'j', cron: '0 * * * *', prompt: 'check', nextRunAt: Date.now() - 1000, gate: 'exit 1', fresh: true }] } });
  const before = store.getEvents(t.id).length;
  tick();
  for (let i = 0; i < 50 && !store.getTask(t.id)?.workflow?.jobs[0].lastCheckAt; i++) await new Promise((res) => setTimeout(res, 50));
  const job = store.getTask(t.id)?.workflow?.jobs[0];
  assert.equal(job?.skips, 1);
  assert.ok(job?.lastCheckAt);
  assert.ok(!job?.lastRunAt);
  assert.ok(job!.nextRunAt > Date.now());
  assert.equal(store.getEvents(t.id).length, before);
  assert.equal(store.getTask(t.id)?.busy, false);
  assert.equal(store.getTask(t.id)?.freshRun ?? null, null);
});

// Where a workflow task goes after a scheduled run that ended in plain text: Needs you unless the quiet end.
test('quiet end: one line that starts with "Quiet:", or no text', () => {
  assert.equal(isQuietEnd('Quiet: no new mail since 09:00.'), true);
  assert.equal(isQuietEnd('  quiet: nothing new  '), true);
  assert.equal(isQuietEnd(''), true);
  assert.equal(isQuietEnd('Nothing new: the listings are unchanged.'), false);
  assert.equal(isQuietEnd('Quiet: nothing new.\nBut should I also watch the other repo?'), false);
  assert.equal(isQuietEnd('Alice asked whether Tuesday works. Should I answer yes?'), false);
});

test('a run with something for the person surfaces; only the quiet end stays in Workflows', () => {
  assert.equal(workflowEnd('PR #29 is merged; I checked the profile.', 0), 'reply');
  assert.equal(workflowEnd('Which of the two drafts should I send?', 0, { status: 'input', pending: null }), 'reply');
  assert.equal(workflowEnd('Quiet: still open.', 0, { status: 'input', pending: null }), null);
  // An open card always counts, also after a quiet end.
  assert.equal(workflowEnd('Quiet: still open.', 1), 'ask');
  assert.equal(workflowEnd('Here is the result.', 1), 'ask');
  // A quiet run keeps what still waited for the person before it, unless they had sent the task back (Archive).
  assert.equal(workflowEnd('Quiet: nothing new.', 0, { status: 'input', pending: 'reply' }), 'reply');
  assert.equal(workflowEnd('Quiet: nothing new.', 0, { status: 'input', pending: 'done' }), 'done');
  assert.equal(workflowEnd('Quiet: nothing new.', 0, { status: 'archived', pending: null }), null);
  assert.equal(workflowEnd('A new mail from Google needs your answer.', 0, { status: 'archived', pending: null }), 'reply');
});

// quietFyi (on by default): the run itself decides that its report needs no one; the report stays, the Quiet line ends it.
test('quiet report: a report whose last line starts with "Quiet:" stays in Workflows only with quietFyi', () => {
  const report = 'Merged PR #668 after a review of the diff.\n\nQuiet: #668 merged, nothing else needs Bob.';
  assert.equal(isQuietEnd(report), false);
  assert.equal(isQuietEnd(report, true), true);
  assert.equal(workflowEnd(report, 0, { status: 'archived', pending: null }), 'reply');
  assert.equal(workflowEnd(report, 0, { status: 'archived', pending: null }, true), null);
  // A question after the Quiet line, or no Quiet line at all, still surfaces.
  assert.equal(isQuietEnd('Quiet: nothing new.\nBut should I also watch the other repo?', true), false);
  assert.equal(workflowEnd('PR #29 is merged; should I release it?', 0, undefined, true), 'reply');
  // An open card always counts.
  assert.equal(workflowEnd(report, 1, undefined, true), 'ask');
  // The report stays in the chat: only a bare Quiet line is hidden.
  assert.equal(quietLineToHide([{ id: 'a', kind: 'assistant', text: report }], report), null);
  assert.equal(quietLineToHide([{ id: 'a', kind: 'assistant', text: 'Quiet: nothing.' }], 'Quiet: nothing.'), 'a');
  // The note tells the run that it decides.
  assert.match(quietNote('Bob', true), /you decide whether Bob must see this run/);
  assert.match(quietNote('Bob', true), /"Failed:"/);
  assert.doesNotMatch(quietNote('Bob'), /you decide/);
});

test('every scheduled run tells the agent how to end quietly', () => {
  assert.match(quietNote('Bob'), /starts with "Quiet:"/);
  assert.match(quietNote('Bob'), /Needs you/);
});

test('cost rules: failed ends, the pause after three, the gate rule, connectors', async () => {
  const sg = await import('./schedgate.ts');
  const { nextCron, countFailure } = await import('./runner.ts');
  assert.equal(sg.isFailedEnd('Failed: the production guard blocks the read command.'), true);
  assert.equal(sg.isFailedEnd('Failed: x\nmore'), false);
  assert.equal(sg.isFailedEnd('Quiet: nothing'), false);
  // A failed end is quiet (no Needs you) until the pause.
  assert.equal(sg.workflowEnd('Failed: no access.', 0, { status: 'input', pending: null }), null);
  assert.deepEqual(sg.afterRun(undefined, true), { failures: 1, pause: false });
  assert.deepEqual(sg.afterRun(2, true), { failures: 3, pause: true });
  assert.deepEqual(sg.afterRun(2, false), { failures: 0, pause: false });
  // More than once an hour needs a gate; hourly or daily does not.
  assert.ok(sg.minGap('*/10 * * * *', nextCron)! < sg.GATE_MIN_GAP);
  assert.ok(sg.minGap('7,27,47 * * * *', nextCron)! < sg.GATE_MIN_GAP);
  assert.equal(sg.minGap('0 * * * *', nextCron)! < sg.GATE_MIN_GAP, false);
  assert.equal(sg.minGap('0 8,13,18 * * *', nextCron)! < sg.GATE_MIN_GAP, false);
  assert.equal(sg.minGap('bad', nextCron), null);
  assert.equal(sg.jobConnectors(undefined), null);
  assert.deepEqual(sg.jobConnectors([' slack-acme ', 'browser', 'bad name', 'browser']), ['slack-acme', 'browser']);
  assert.deepEqual(Object.keys(sg.limitServers({ a: 1, b: 2, taskdesk: 3 }, ['b'])), ['b', 'taskdesk']);
  assert.deepEqual(Object.keys(sg.limitServers({ a: 1 }, null)), ['a']);
  assert.match(sg.quietNote('Bob'), /"Failed:"/);

  // Three failed runs in a row pause the job with one card; tick skips a paused job.
  const t = store.createTask({ prompt: 'watch', cwd: dir, model: 'sonnet' });
  store.updateTask(t.id, { status: 'input', pending: null, workflow: { jobs: [{ id: 'f', cron: '0 * * * *', prompt: 'check', nextRunAt: Date.now() + 3_600_000, fresh: true }] } });
  assert.equal(countFailure(t.id, 'f', 'Failed: no access.'), false);
  assert.equal(countFailure(t.id, 'f', 'Quiet: ok'), false);
  assert.equal(store.getTask(t.id)?.workflow?.jobs[0].failures, 0);
  countFailure(t.id, 'f', 'Failed: no access.');
  countFailure(t.id, 'f', 'Failed: no access.');
  assert.equal(countFailure(t.id, 'f', 'Failed: no access.'), true);
  const job = store.getTask(t.id)?.workflow?.jobs[0];
  assert.ok(job?.paused && job.failures === 3);
  const cards = store.getEvents(t.id).filter((e) => e.kind === 'ask');
  assert.equal(cards.length, 1);
  assert.match((cards[0] as { question: string }).question, /failed 3 times in a row/);
  // Care (care.ts): every failed run is in the failure log; the first one of the day queued one repair, the good run
  // in between marked the first failure fixed, the pause is logged too.
  const { loadCare } = await import('./care.ts');
  const log = loadCare(null).failures.filter((f) => f.task === t.id);
  assert.equal(log.filter((f) => f.repair?.state === 'queued').length, 1, 'one repair a day per job');
  assert.ok(log.some((f) => f.kind === 'paused'));
  assert.ok(log.some((f) => f.kind === 'run-failed' && f.fixedAt), 'the good run fixed the first one');
  assert.ok(log.some((f) => f.kind === 'run-failed' && !f.fixedAt && f.count === 3));
  // Paused: no more cards, and a due run does not start. (Repairs off here: the queued one is dropped, no turn starts.)
  process.env.TASKDESK_CARE_REPAIR = 'off';
  assert.equal(countFailure(t.id, 'f', 'Failed: no access.'), false);
  store.updateTask(t.id, { workflow: { jobs: [{ ...job!, nextRunAt: Date.now() - 1000 }] } });
  tick();
  assert.equal(loadCare(null).failures.find((f) => f.task === t.id && f.repair)?.repair?.state, 'dropped');
  delete process.env.TASKDESK_CARE_REPAIR;
  assert.equal(store.getTask(t.id)?.busy ?? false, false);
  assert.equal(store.getTask(t.id)?.workflow?.jobs[0].nextRunAt! < Date.now(), true);
});

test('the start of a fresh run is the same every run: no gate output, no time in it', async () => {
  const { freshRunNote } = await import('./prompts.ts');
  const a = freshRunNote('Watch', '~/.claude/workflow-state/x-y.md', 'Bob', ['slack-acme']);
  assert.equal(a, freshRunNote('Watch', '~/.claude/workflow-state/x-y.md', 'Bob', ['slack-acme']));
  assert.match(a, /run_input/);
  assert.match(a, /under 2 KB/);
  assert.match(a, /Connectors in this run: slack-acme/);
  assert.doesNotMatch(freshRunNote('Watch', 's', 'Bob'), /Connectors in this run/);
});

test('sessions compact at 400k by default; TASKDESK_COMPACT_WINDOW changes or turns it off', async () => {
  const { compactWindow, compactEnv } = await import('./env.ts');
  assert.equal(compactWindow(undefined), 400_000);
  assert.equal(compactWindow('250000'), 250_000);
  assert.equal(compactWindow('off'), null);
  assert.equal(compactWindow('12'), 400_000);
  assert.deepEqual(compactEnv(''), { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '400000' });
  assert.deepEqual(compactEnv('0'), {});
});

test("a task's own context window (⇧K) beats the default; none falls back to it", async () => {
  const { taskCompactEnv, FULL_WINDOW } = await import('./env.ts');
  assert.deepEqual(taskCompactEnv(FULL_WINDOW, ''), { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '1000000' });
  assert.deepEqual(taskCompactEnv(undefined, ''), { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '400000' });
  assert.deepEqual(taskCompactEnv(FULL_WINDOW, 'off'), { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '1000000' });
  assert.deepEqual(taskCompactEnv(10, 'off'), {});
});

test('two jobs due at the same time both run: the second waits for the next free tick', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', title: 'Two jobs' });
  const due = Date.now() - 1000;
  store.updateTask(t.id, { status: 'input', pending: null, workflow: { jobs: [{ id: 'a', cron: '0 9 * * *', prompt: 'daily', nextRunAt: due, gate: 'exit 1', fresh: true }, { id: 'b', cron: '0 9 * * 1', prompt: 'weekly', nextRunAt: due, gate: 'exit 1', fresh: true }] } });
  const job = (id: string) => store.getTask(t.id)!.workflow!.jobs.find((j) => j.id === id)!;
  tick();
  assert.ok(job('a').nextRunAt > Date.now(), 'the first ran and moved on');
  assert.equal(job('b').nextRunAt, due, 'the second still waits');
  // Tick again before yielding to the gate's child process, as when a gate takes longer than 30 s.
  tick();
  assert.equal(job('b').nextRunAt, due, 'the second stays due while the first gate is pending');
  await until('first gate finished', () => job('a').lastCheckAt);
  tick();
  await until('second gate finished', () => job('b').lastCheckAt);
  assert.ok(job('b').nextRunAt > Date.now(), 'then the second ran');
  assert.equal(job('a').tally?.checks, 1, 'the first gate was checked once');
  assert.equal(job('b').tally?.checks, 1, 'the second gate was checked once');
  assert.equal(job('a').tally?.runs ?? 0, 0, 'a skipped check is no run');
});

test('a workflow done card with nothing to decide goes back to Workflows by itself', () => {
  assert.equal(doneBackToWorkflows(1, {}), true);
  assert.equal(doneBackToWorkflows(2, { nextSteps: [], todos: [] }), true);
  assert.equal(doneBackToWorkflows(1, { nextSteps: [{ label: 'Send it' }] }), false);
  assert.equal(doneBackToWorkflows(1, { todos: [{ text: 'Sign the form' }] }), false);
  assert.equal(doneBackToWorkflows(0, {}), false);
});

test('a quiet scheduled end hides its own chat line, and nothing else', () => {
  const evs = [
    { id: 'a', kind: 'assistant', text: 'Quiet: nothing new.' },
    { id: 'b', kind: 'assistant', text: 'Found a new mail.' },
    { id: 'c', kind: 'assistant', text: 'Quiet: nothing new.' },
  ];
  assert.equal(quietLineToHide(evs, 'Quiet: nothing new.'), 'c');
  assert.equal(quietLineToHide(evs, 'Found a new mail.'), null);
  assert.equal(quietLineToHide(evs, ''), null);
});

test('runGate: a timed-out pipeline ends as a whole and does not keep the caller waiting', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-pipe-'));
  const t0 = Date.now();
  const r = await runGate('sleep 30 | cat', dir, null, 't1', 300);
  assert.equal(r.timedOut, true);
  assert.ok(Date.now() - t0 < 5_000);
});

test('a pending gate cannot start a paused, deleted or reconfigured routine', async () => {
  const { gated } = await import('./runner.ts');
  const job = { id: 'one', cron: '0 9 * * *', prompt: 'check', gate: 'true', nextRunAt: 1 };
  for (const edit of [null, { paused: 1 }, { prompt: 'changed' }, { gate: 'false' }, { cron: '0 10 * * *' }, { title: 'renamed' }, {}]) {
    const task = store.createTask({ prompt: 'synthetic', cwd: dir, model: 'm' });
    store.updateTask(task.id, { busy: false, pending: null, workflow: { jobs: [job] } });
    let finish!: (result: ReturnType<typeof r>) => void;
    const result = new Promise<ReturnType<typeof r>>((resolve) => { finish = resolve; });
    const launches: (typeof job & { title?: string })[] = [];
    const checking = gated(task, job, () => result, (_, current) => { launches.push(current as typeof job); });
    store.updateTask(task.id, { workflow: { jobs: edit ? [{ ...job, ...edit }] : [] } });
    finish(r(0));
    await checking;
    const shouldLaunch = edit !== null && Object.keys(edit).every((key) => key === 'title');
    assert.equal(launches.length, shouldLaunch ? 1 : 0, JSON.stringify(edit));
    if (shouldLaunch) assert.equal(launches[0].title, edit?.title);
    store.deleteTask(task.id);
  }
});
