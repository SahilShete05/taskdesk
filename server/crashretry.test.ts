// Stop during a crash-retry countdown cancels the pending retry and leaves Working (#1146).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-crashretry-'));
const data = path.join(dir, 'data');
const log = path.join(dir, 'log');
const work = path.join(dir, 'work');
for (const d of [data, log, work]) fs.mkdirSync(d);

process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_PEOPLE_HOME = log;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_CRASH_RETRIES = '1';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_ACCOUNT_TEST_TOKEN = 'tok-test-123';
process.env.TASKDESK_ACCOUNT_TEST_EMAIL = 'team@example.com';
process.env.TASKDESK_ACCOUNT_TEST_SHARED = '*';

fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });
fs.writeFileSync(
  path.join(dir, 'taskdesk-as'),
  `#!/bin/bash
L='${log}'
cmd=$1; shift
if [ "$cmd" = stop ]; then exit 0; fi
user=$1 mode=$2 unit=$3; shift 3
if [ "$mode" = codex ]; then
  case "$*" in *"login status") echo "Logged in using ChatGPT"; exit 0;; esac
  if [ -f "$L/$unit.events" ]; then cat > /dev/null; cat "$L/$unit.events"; exit 0; fi
fi
echo "$unit" >> "$L/runs"
[ -f "$L/$unit.fail-text" ] && cat "$L/$unit.fail-text" >&2
exit 1
`,
  { mode: 0o755 },
);
process.env.PATH = `${dir}:${process.env.PATH}`;
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
process.env.TASKDESK_CLAUDE = path.join(dir, 'taskdesk-as');

fs.writeFileSync(
  path.join(data, 'people.json'),
  JSON.stringify({
    people: [{ id: 'sam', name: 'Sam', logins: ['sam@example.com'], linuxUser: 'td-sam', admin: false, git: { name: 'Sam', email: 'sam@example.com' }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' }],
  }),
);

const store = await import('./store.ts');
const { send, stop, returnFromLimit } = await import('./runner.ts');
const { unitForTask } = await import('./runas.ts');

process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

test('stop during a crash-retry countdown cancels the retry and sets status to input/stopped', async () => {
  const task = store.createTask({ prompt: 'p', cwd: work, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
  await send(task.id, 'hello', 'continue', 'person', undefined, { person: 'sam' });

  const waiting = store.getTask(task.id)!;
  assert.equal(waiting.status, 'working', 'task stays working during the crash-retry countdown');
  assert.ok(store.getEvents(task.id).some((e) => e.kind === 'status' && /Trying again in \d+ s \(1\/1\)/.test(e.text)));
  assert.equal(fs.readFileSync(path.join(log, 'runs'), 'utf8').trim().split('\n').length, 1);

  stop(task.id);

  const stopped = store.getTask(task.id)!;
  assert.equal(stopped.status, 'input');
  assert.equal(stopped.pending, 'stopped');
  assert.ok(store.getEvents(task.id).some((e) => e.kind === 'activity' && e.text === 'Stopped'));
});


/** Sam's Codex subscription is ready (no key: billed to the ChatGPT plan). */
function codexReady(t: TestContext) {
  const file = path.join(data, 'providers.json');
  fs.writeFileSync(file, JSON.stringify([{ id: 'codex-fb', kind: 'codex', name: 'OpenAI Codex', key: 'OPENAI_API_KEY', models: [''] }]));
  t.after(() => fs.rmSync(file, { force: true }));
  const oldSecrets = process.env.TASKDESK_SECRETS_DIR;
  process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'empty-secrets');
  t.after(() => {
    if (oldSecrets === undefined) delete process.env.TASKDESK_SECRETS_DIR;
    else process.env.TASKDESK_SECRETS_DIR = oldSecrets;
  });
  const oldCheck = process.env.TASKDESK_CODEX_SYSTEM_CHECK;
  process.env.TASKDESK_CODEX_SYSTEM_CHECK = process.execPath;
  t.after(() => {
    if (oldCheck === undefined) delete process.env.TASKDESK_CODEX_SYSTEM_CHECK;
    else process.env.TASKDESK_CODEX_SYSTEM_CHECK = oldCheck;
  });
}

test('after a move off a failed turn the task goes back only when Taskdesk would retry the error (#2867)', async (t) => {
  // Given
  codexReady(t);
  const rows = [
    { name: 'an error that cannot pass', failText: 'no claude here', back: 0, provider: 'codex-fb', limitFrom: null },
    { name: 'an error that can pass', failText: 'API Error: 529 Overloaded', back: 1, provider: undefined },
  ];
  for (const row of rows) {
    const task = store.createTask({ prompt: 'p', cwd: work, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
    t.after(() => store.deleteTask(task.id));
    const prefix = path.join(log, unitForTask(task.id));
    fs.writeFileSync(prefix + '.fail-text', row.failText + '\n');
    fs.writeFileSync(prefix + '.events', [
      { type: 'thread.started', thread_id: `th-${task.id}` },
      { type: 'turn.started' },
      { type: 'item.completed', item: { type: 'agent_message', id: 'i1', text: 'Done' } },
      { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } },
    ].map((e) => JSON.stringify(e)).join('\n') + '\n');
    // When: Claude fails, the task moves to Codex and its turn works; five minutes pass.
    await send(task.id, 'hello', 'continue', 'person', undefined, { person: 'sam' });
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    t.mock.timers.tick(5 * 60_000 + 1);
    const back = returnFromLimit();
    t.mock.timers.reset();
    // Then
    const cur = store.getTask(task.id)!;
    assert.equal(back, row.back, row.name);
    assert.equal(cur.provider, row.provider, row.name);
    if ('limitFrom' in row) assert.equal(cur.limitFrom, row.limitFrom, row.name);
  }
});

test('a failed /compact shows its error: no move to another subscription, no retry (#3386)', async (t) => {
  // Given
  codexReady(t);
  const task = store.createTask({ prompt: 'p', cwd: work, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
  t.after(() => store.deleteTask(task.id));
  fs.writeFileSync(path.join(log, `${unitForTask(task.id)}.fail-text`), 'API Error: 529 Overloaded\n');
  // When
  await send(task.id, '/compact', 'continue', 'person', undefined, { person: 'sam' });
  // Then
  const { provider, status, pending } = store.getTask(task.id)!;
  assert.deepEqual({ provider, status, pending }, { provider: undefined, status: 'input', pending: 'error' });
});

// Codex sends its retry notes as `error` events ("Reconnecting... 1/5"), then goes on and completes the turn.
test('a Codex turn that completed after a dropped connection is no failed turn', async (t) => {
  codexReady(t);
  const task = store.createTask({ prompt: 'p', cwd: work, model: '', provider: 'codex-fb', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
  t.after(() => { stop(task.id); store.deleteTask(task.id); });
  fs.writeFileSync(path.join(log, `${unitForTask(task.id)}.events`), [
    { type: 'thread.started', thread_id: `th-${task.id}` },
    { type: 'turn.started' },
    { type: 'error', message: 'Reconnecting... 1/5 (stream disconnected before completion: Transport error)' },
    { type: 'item.completed', item: { type: 'agent_message', id: 'i1', text: 'All done' } },
    { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } },
  ].map((e) => JSON.stringify(e)).join('\n') + '\n');
  await send(task.id, 'hello', 'wait', 'person', undefined, { person: 'sam' });
  const cur = store.getTask(task.id)!;
  assert.deepEqual([cur.provider, cur.pending], ['codex-fb', 'reply'], JSON.stringify(store.getEvents(task.id)));
});
