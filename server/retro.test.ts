// The nightly retro for every person (retro.ts): one task with the nightly job, made once, adopted when the person
// made one by hand, off for good once its workflow ends; GET /api/retro/episodes reads the own tasks. No Claude Code runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-retro-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });

const store = await import('./store.ts');
const { ensureRetro, retroEpisodes, retroHome, isRetroJob, RETRO_CRON, nightWork, sonnetFix, NIGHTLY_MAX_GAP } = await import('./retro.ts');
const retroTasks = () => store.listTasks().filter((t) => t.workflow?.jobs?.some((j) => isRetroJob(j.prompt)));

test('one retro task with the nightly job, made once', () => {
  const made = ensureRetro();
  assert.equal(made.length, 1);
  const t = store.getTask(made[0])!;
  assert.equal(t.title, 'Nightly care');
  assert.equal(t.workflow?.jobs?.[0].cron, RETRO_CRON);
  assert.ok(t.workflow!.jobs![0].nextRunAt > Date.now());
  assert.ok(store.getEvents(t.id).some((e) => e.kind === 'done'), 'the intro shows as a card');
  assert.equal(t.quiet, true, 'its idle row stays out of the task lists');
  assert.deepEqual(ensureRetro(), []);
  assert.equal(retroTasks().length, 1);
});

test('the nightly care job is no forgotten monitor; a monitor next to it still is', async () => {
  const { activeNonBotJobs, nonBotScheduleNote } = await import('./straycron.ts');
  ensureRetro();
  const [t] = retroTasks();
  assert.ok(t, 'the nightly care task');
  // No note in the agent's instructions, no ask_user reminder, no turned-back report_done for it (#1572).
  assert.deepEqual(activeNonBotJobs(t), []);
  assert.equal(nonBotScheduleNote(t, 'Alice'), '');
  const watch = { id: 'w1', cron: '*/10 * * * *', prompt: 'Check master CI.', nextRunAt: Date.now() + 60_000, gate: 'exit 1' };
  assert.deepEqual(activeNonBotJobs({ ...t, workflow: { jobs: [...t.workflow!.jobs, watch] } }).map((j) => j.id), ['w1']);
  // Only on the nightly care task: the same job on another task still counts.
  assert.equal(activeNonBotJobs({ ...t, quiet: undefined }).length, 1);
});

test('a retro task from before the quiet flag gets it', () => {
  const [t] = retroTasks();
  store.updateTask(t.id, { quiet: undefined });
  assert.equal(store.getTask(t.id)!.quiet, undefined);
  ensureRetro();
  assert.equal(store.getTask(t.id)!.quiet, true);
});

test('archived: the retro goes on', () => {
  const [t] = retroTasks();
  store.updateTask(t.id, { status: 'archived' });
  assert.deepEqual(ensureRetro(), []);
  const state = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'retro.json'), 'utf8'));
  assert.notEqual(state._.off, true);
});

test('workflow ended by the person: off for good', () => {
  const [t] = retroTasks();
  store.updateTask(t.id, { workflow: null });
  assert.deepEqual(ensureRetro(), []);
  assert.deepEqual(ensureRetro(), []);
  const state = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'retro.json'), 'utf8'));
  assert.equal(state._.off, true);
});

test('a retro scheduled by hand is taken over, not doubled', () => {
  fs.rmSync(path.join(dir, 'data', 'retro.json'));
  const own = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', title: 'My retro' });
  store.updateTask(own.id, { status: 'input', pending: 'done', workflow: { jobs: [{ id: 'j', cron: '0 4 * * *', prompt: 'Follow /opt/taskdesk/kit/retro/NIGHTLY.md', nextRunAt: Date.now() + 1e6 }] } });
  assert.deepEqual(ensureRetro(), []);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'data', 'retro.json'), 'utf8'))._.taskId, own.id);
});

test('episodes: a card and the answer', () => {
  const t = store.createTask({ prompt: 'Fix it', cwd: dir, model: 'opus', title: 'Fix it' });
  store.addEvent(t.id, { kind: 'user', text: 'Fix it', by: 'person', mode: 'continue' });
  store.addEvent(t.id, { kind: 'ask', question: 'Merge PR #1?', options: [{ label: 'Merge' }], links: [], commands: [] });
  store.addEvent(t.id, { kind: 'user', text: 'Merge it.', by: 'person', mode: 'continue' });
  const r = retroEpisodes(null, Date.now() - 60_000);
  const ep = r.episodes.find((e) => e.task === t.id);
  assert.equal(ep?.type, 'ask');
  assert.equal(ep?.reply, 'Merge it.');
  assert.ok((r.metrics.asks as number) >= 1);
});

test('a retro from single-user days, owned by a person now, moves into their home (the wrapper refuses any other folder)', () => {
  const alice = { linuxUser: 'td-alice' };
  const home = path.join(process.env.TASKDESK_PEOPLE_HOME ?? '/home', 'td-alice');
  assert.equal(retroHome({ cwd: '/home/taskdesk' }, alice), home);
  assert.equal(retroHome({ cwd: '/home/td-alicex' }, alice), home);
  assert.equal(retroHome({ cwd: home }, alice), null);
  assert.equal(retroHome({ cwd: path.join(home, 'Source') }, alice), null);
  assert.equal(retroHome({ cwd: '/home/taskdesk' }, undefined), null, 'single-user: the service home is right');
});

test('nightly care: Settings › Maintenance pauses and resumes only the own nightly job; an old "Nightly retro" gets the new name', async () => {
  const { setNightly, nightlyStatus } = await import('./retro.ts');
  fs.rmSync(path.join(dir, 'data', 'retro.json'));
  // Only this one has a retro job now, so it is the one taken over.
  for (const o of retroTasks()) store.updateTask(o.id, { workflow: null });
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', title: 'Nightly retro' });
  store.updateTask(t.id, { workflow: { jobs: [
    { id: 'mine', cron: '30 3 * * *', prompt: 'Nightly retro run. Follow /opt/taskdesk/kit/retro/NIGHTLY.md', nextRunAt: Date.now() + 1e6 },
    { id: 'other', cron: '50 3 * * *', prompt: 'Nightly retro run for person id "bob". Follow /opt/taskdesk/kit/retro/NIGHTLY.md', nextRunAt: Date.now() + 1e6 },
  ] } });
  assert.deepEqual(ensureRetro(), [], 'taken over, not doubled');
  assert.equal(store.getTask(t.id)!.title, 'Nightly care');
  assert.equal(nightlyStatus(null).on, true);
  assert.equal(setNightly(null, false).on, false);
  const jobs = store.getTask(t.id)!.workflow!.jobs;
  assert.ok(jobs.find((j) => j.id === 'mine')!.paused, 'own job paused');
  assert.ok(!jobs.find((j) => j.id === 'other')!.paused, "a colleague's retro job stays");
  assert.equal(setNightly(null, true).on, true);
  assert.ok(!store.getTask(t.id)!.workflow!.jobs.find((j) => j.id === 'mine')!.paused);
  assert.equal(retroTasks().length, 1, 'no second task');
  // A stale off flag in retro.json does not hide an active job, and setNightly(true) clears it (and unpauses).
  fs.writeFileSync(path.join(dir, 'data', 'retro.json'), JSON.stringify({ _: { taskId: t.id, off: true } }));
  assert.equal(nightlyStatus(null).on, true);
  assert.equal(setNightly(null, false).on, false);
  assert.equal(setNightly(null, true).on, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'data', 'retro.json'), 'utf8'))._.off, undefined);
});

test('a quiet night costs no model call; anything new, a failure, an update problem or a week without a run does', () => {
  const now = Date.now();
  const quiet = { episodes: 0, messages: 0, openFailures: 0, updateProblem: false, lastRunAt: now - 864e5 };
  assert.equal(nightWork(quiet, now), null);
  assert.ok(nightWork({ ...quiet, episodes: 2 }, now));
  assert.ok(nightWork({ ...quiet, messages: 1 }, now));
  assert.ok(nightWork({ ...quiet, openFailures: 1 }, now));
  assert.ok(nightWork({ ...quiet, updateProblem: true }, now));
  assert.ok(nightWork({ ...quiet, lastRunAt: now - NIGHTLY_MAX_GAP }, now), 'once a week anyway');
  assert.ok(nightWork({ ...quiet, lastRunAt: undefined }, now), 'never ran');
});

test('nightly care runs on Sonnet; a task on Opus moves once', () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', provider: 'claude', title: 'Old nightly' });
  assert.equal(sonnetFix(store.getTask(t.id)), true);
  assert.equal(store.getTask(t.id)!.model, 'sonnet');
  assert.equal(sonnetFix(store.getTask(t.id)), false);
});
