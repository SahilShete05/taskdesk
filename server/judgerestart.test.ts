// Restart while the post-turn orchestrator check (`judgeStop`) runs: drain aborts the in-flight judge unit cleanly
// without logging an escalation, keeps `Task.judgingStop` on disk, and recover() in the next service process runs
// that check again. Manual stops, open approvals, and non-judge cuts stay untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-judge-restart-'));
const data = path.join(dir, 'data');
const log = path.join(dir, 'log');
const work = path.join(dir, 'work');
for (const d of [data, log, work]) fs.mkdirSync(d);

fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });

const fake = path.join(dir, 'fake-claude.mjs');
fs.writeFileSync(
  fake,
  `import fs from 'node:fs';
import readline from 'node:readline';
const unit = process.env.FAKE_UNIT, L = process.env.FAKE_LOG;
const judge = unit.startsWith('td-judge-');
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
process.on('SIGTERM', () => { fs.appendFileSync(L + '/' + unit + '.events', 'sigterm\\n'); process.exit(143); });
const sid = 's-' + unit;
const result = (text) => ({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: sid, total_cost_usd: 0, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage: {}, modelUsage: {}, permission_denials: [], uuid: 'r-' + Math.random() });
let started = false;
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request' && m.request?.subtype === 'initialize') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], models: [], account: {}, output_style: 'default', available_output_styles: [] } } });
  } else if (m.type === 'control_request') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
  } else if (m.type === 'user' && !started) {
    started = true;
    fs.appendFileSync(L + '/' + unit + '.events', (judge ? 'judge' : 'turn') + '\\n');
    if (!judge) fs.appendFileSync(L + '/' + unit + '.msgs', JSON.stringify(m.message?.content) + '\\n');
    out({ type: 'system', subtype: 'init', session_id: sid, mcp_servers: [], tools: [], model: 'x', cwd: process.cwd(), permissionMode: 'bypassPermissions', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'i-' + unit });
    if (!judge) {
      out({ ...m, session_id: sid, isReplay: true });
      const turnCount = fs.readFileSync(L + '/' + unit + '.events', 'utf8').trim().split('\\n').filter((l) => l === 'turn').length;
      const reply = turnCount === 1 ? 'Step 1 done. Next I will run the tests.' : 'All tests are green.';
      out({ type: 'assistant', message: { id: 'm-' + turnCount, type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: reply }], stop_reason: null, usage: {} }, parent_tool_use_id: null, session_id: sid, uuid: 'a-' + Math.random() });
      out(result(reply));
      return;
    }
    const mode = fs.readFileSync(L + '/judge-mode', 'utf8').trim();
    if (mode === 'continue-once') {
      const doneFile = L + '/judge-continued';
      const decision = fs.existsSync(doneFile)
        ? { action: 'escalate', message: '', reason: 'Work is finished.' }
        : (fs.writeFileSync(doneFile, '1'), { action: 'continue', message: 'Run the tests now.', reason: 'Agent announced a next step.' });
      setTimeout(() => out(result(JSON.stringify(decision))), 120);
      setTimeout(() => process.exit(0), 250);
    } else if (mode === 'escalate') {
      setTimeout(() => out(result(JSON.stringify({ action: 'escalate', message: '', reason: 'Needs Sam to review.' }))), 120);
      setTimeout(() => process.exit(0), 250);
    }
  }
}).on('close', () => { if (!judge) process.exit(0); });
setInterval(() => {}, 1 << 30);
`,
);

fs.writeFileSync(
  path.join(dir, 'taskdesk-as'),
  `#!/bin/bash
L='${log}'
cmd=$1; shift
if [ "$cmd" = stop ]; then
  echo "$1" >> "$L/stop"
  [ -f "$L/$1.pid" ] && kill -TERM "$(cat "$L/$1.pid")" 2>/dev/null
  exit 0
fi
user=$1 mode=$2 unit=$3; shift 3
n=0
while [ $# -gt 0 ] && [ "$1" != -- ]; do [ "$1" = --secrets ] && n=$2; shift; done
for ((i = 0; i < n; i++)); do IFS= read -r line; done
echo $$ > "$L/$unit.pid"
FAKE_UNIT=$unit FAKE_LOG=$L exec '${process.execPath}' '${fake}'
`,
  { mode: 0o755 },
);

const person = (id: string, name: string) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: true, git: { name, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('sam', 'Sam')] }));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Server' }));

process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const baseEnv = {
  ...process.env,
  TASKDESK_DATA: data,
  HOME: dir,
  TASKDESK_PEOPLE_HOME: log,
  TASKDESK_MODE: 'server',
  TASKDESK_ACCOUNT_USAGE: 'off',
  TASKDESK_ACCOUNT_TEST_TOKEN: 'tok-test-123',
  TASKDESK_ACCOUNT_TEST_EMAIL: 'team@example.com',
  TASKDESK_ACCOUNT_TEST_SHARED: '*',
  TASKDESK_JUDGE_TIMEOUT_MS: '5000',
  TASKDESK_RUNAS_SUDO: path.join(dir, 'sudo'),
  TASKDESK_RUNAS_WRAPPER: path.join(dir, 'taskdesk-as'),
  TASKDESK_CLAUDE: path.join(dir, 'taskdesk-as'),
  TASKDESK_SOCKET: '',
  TASKDESK_ADMIN_SOCKET: '',
};
delete (baseEnv as Record<string, string | undefined>).TASKDESK_SOCKET;
delete (baseEnv as Record<string, string | undefined>).TASKDESK_ADMIN_SOCKET;

function runChild(code: string) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: process.cwd(),
    env: baseEnv,
    encoding: 'utf8',
    timeout: 25_000,
  });
  assert.equal(r.status, 0, `child failed (status=${r.status}, signal=${r.signal}):\nSTDOUT:\n${r.stdout}\nSTDERR:\n${r.stderr}`);
  return r.stdout.trim().split('\n').at(-1) ?? '';
}

function resetData() {
  for (const f of fs.readdirSync(log)) fs.rmSync(path.join(log, f), { recursive: true, force: true });
  for (const f of ['tasks.json', 'task-commands.json', 'events']) fs.rmSync(path.join(data, f), { recursive: true, force: true });
  fs.mkdirSync(path.join(data, 'events'), { recursive: true });
}

test('restart during stop-check repeats the judge and continues mid-work automatically without restart warning', () => {
  resetData();
  fs.writeFileSync(path.join(log, 'judge-mode'), 'hang');

  // Process 1: turn ends, judge starts and hangs, then service drains for an update.
  const taskId = runChild(`
    import fs from 'node:fs';
    import path from 'node:path';
    import { until } from './server/testuntil.ts';
    import * as store from './server/store.ts';
    import { send, drain } from './server/runner.ts';

    const L = ${JSON.stringify(log)};
    const judgeUnits = () => fs.readdirSync(L).filter((f) => f.startsWith('td-judge-') && f.endsWith('.events')).map((f) => f.slice(0, -'.events'.length));
    const stops = () => (fs.existsSync(path.join(L, 'stop')) ? fs.readFileSync(path.join(L, 'stop'), 'utf8').trim().split('\\n') : []);

    const task = store.createTask({ prompt: 'p', cwd: ${JSON.stringify(work)}, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
    void send(task.id, 'do step 1 and run tests', 'continue', 'person', undefined, { person: 'sam' });
    await until('first judge starts', () => judgeUnits().length === 1, 8000);
    const firstJudge = judgeUnits()[0];

    await drain(2000);
    await until('first judge unit stopped during drain', () => stops().includes(firstJudge), 5000);
    const saved = store.getTask(task.id);
    if (saved.status !== 'working' || saved.busy !== false || typeof saved.judgingStop !== 'number') {
      throw new Error('unexpected saved state after drain: ' + JSON.stringify(saved));
    }
    const orch = store.getEvents(task.id).filter((e) => e.kind === 'orchestrator');
    if (orch.length !== 0) throw new Error('drain must not log an escalation: ' + JSON.stringify(orch));
    store.flushTasks();
    console.log(task.id);
    process.exit(0);
  `);

  // Process 2: fresh start after restart; judge now decides "continue" once, then "escalate".
  fs.writeFileSync(path.join(log, 'judge-mode'), 'continue-once');
  runChild(`
    import fs from 'node:fs';
    import path from 'node:path';
    import assert from 'node:assert/strict';
    import { until } from './server/testuntil.ts';
    import * as store from './server/store.ts';
    import { recover, isRunning } from './server/runner.ts';
    import { unitForTask } from './server/runas.ts';

    const L = ${JSON.stringify(log)};
    const taskId = ${JSON.stringify(taskId)};
    const turns = () => {
      const f = path.join(L, unitForTask(taskId) + '.events');
      return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\\n').filter((l) => l === 'turn').length : 0;
    };

    recover();
    await until('second turn ran and settled', () => turns() === 2 && store.getTask(taskId)?.status === 'input' && !isRunning(taskId), 12_000);
    const t = store.getTask(taskId);
    assert.equal(t.pending, 'reply');
    assert.equal(t.judgingStop, undefined, 'judgingStop cleared once settled');
    const evs = store.getEvents(taskId);
    assert.ok(!evs.some((e) => e.kind === 'status' && e.text.includes('while the orchestrator looked')), 'no restart-wait warning');
    assert.ok(evs.some((e) => e.kind === 'user' && e.by === 'orchestrator' && e.text === 'Run the tests now.'), 'orchestrator continued the chat');
    assert.ok(evs.some((e) => e.kind === 'assistant' && e.text === 'All tests are green.'), 'agent finished after restart');
    process.exit(0);
  `);
});

test('restart during stop-check repeats the judge and escalates cleanly when the person is needed', () => {
  resetData();
  fs.writeFileSync(path.join(log, 'judge-mode'), 'hang');

  const taskId = runChild(`
    import fs from 'node:fs';
    import { until } from './server/testuntil.ts';
    import * as store from './server/store.ts';
    import { send, drain } from './server/runner.ts';

    const L = ${JSON.stringify(log)};
    const judgeUnits = () => fs.readdirSync(L).filter((f) => f.startsWith('td-judge-') && f.endsWith('.events'));
    const task = store.createTask({ prompt: 'p', cwd: ${JSON.stringify(work)}, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
    void send(task.id, 'check it', 'continue', 'person', undefined, { person: 'sam' });
    await until('first judge starts', () => judgeUnits().length === 1, 8000);
    await drain(2000);
    store.flushTasks();
    console.log(task.id);
    process.exit(0);
  `);

  fs.writeFileSync(path.join(log, 'judge-mode'), 'escalate');
  runChild(`
    import fs from 'node:fs';
    import path from 'node:path';
    import assert from 'node:assert/strict';
    import { until } from './server/testuntil.ts';
    import * as store from './server/store.ts';
    import { recover, isRunning } from './server/runner.ts';
    import { unitForTask } from './server/runas.ts';

    const L = ${JSON.stringify(log)};
    const taskId = ${JSON.stringify(taskId)};
    const turns = () => {
      const f = path.join(L, unitForTask(taskId) + '.events');
      return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\\n').filter((l) => l === 'turn').length : 0;
    };

    recover();
    await until('task escalated to Needs you', () => store.getTask(taskId)?.status === 'input' && !isRunning(taskId), 10_000);
    const t = store.getTask(taskId);
    assert.equal(t.pending, 'reply');
    assert.equal(t.judgingStop, undefined);
    assert.equal(turns(), 1, 'no extra agent turn started');
    const evs = store.getEvents(taskId);
    assert.ok(!evs.some((e) => e.kind === 'status' && e.text.includes('while the orchestrator looked')));
    assert.ok(evs.some((e) => e.kind === 'orchestrator' && e.action === 'escalate' && e.reason === 'Needs Sam to review.'));
    process.exit(0);
  `);
});

test('manual stops (before and during drain), open approvals, and non-judge cuts stay untouched after restart', () => {
  resetData();
  fs.writeFileSync(path.join(log, 'judge-mode'), 'hang');

  // Process 1: set up 5 scenarios before restart.
  const idsJson = runChild(`
    import fs from 'node:fs';
    import assert from 'node:assert/strict';
    import { until } from './server/testuntil.ts';
    import * as store from './server/store.ts';
    import { send, stop, drain } from './server/runner.ts';

    const L = ${JSON.stringify(log)};
    const judgeUnits = () => fs.readdirSync(L).filter((f) => f.startsWith('td-judge-') && f.endsWith('.events'));
    const mk = () => store.createTask({ prompt: 'p', cwd: ${JSON.stringify(work)}, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });

    // 1. Manually stopped while judge ran (before drain).
    const stoppedBefore = mk();
    void send(stoppedBefore.id, 'work 1', 'continue', 'person', undefined, { person: 'sam' });
    await until('judge 1 starts', () => judgeUnits().length === 1, 8000);
    stop(stoppedBefore.id);
    await until('stoppedBefore settled', () => store.getTask(stoppedBefore.id)?.pending === 'stopped', 5000);
    assert.equal(store.getTask(stoppedBefore.id)?.judgingStop, undefined);

    // 2. Manually stopped during drain while judge was interrupted.
    const stoppedDuring = mk();
    void send(stoppedDuring.id, 'work 2', 'continue', 'person', undefined, { person: 'sam' });
    await until('judge 2 starts', () => judgeUnits().length === 2, 8000);

    // 3. Open approval card waiting normally in Needs you.
    const openApproval = mk();
    store.updateTask(openApproval.id, { sessionId: 's-app', status: 'input', busy: false, pending: 'ask' });
    store.addEvent(openApproval.id, {
      kind: 'ask',
      question: 'Approve release?',
      options: [{ label: 'Approve' }],
      links: [],
      commands: [],
      approval: { url: 'https://example.com/approve', label: 'Release' },
    });

    // 4. Open approval card even if judgingStop was somehow set while Working.
    const workingApproval = mk();
    store.updateTask(workingApproval.id, { sessionId: 's-wapp', status: 'working', busy: false, pending: null, judgingStop: Date.now() });
    store.addEvent(workingApproval.id, {
      kind: 'ask',
      question: 'Approve payment?',
      options: [{ label: 'Approve' }],
      links: [],
      commands: [],
      approval: { url: 'https://example.com/pay', label: 'Payment' },
    });

    // 5. Cut between turns WITHOUT judgingStop (not an interrupted stop-check).
    const nonJudgeCut = mk();
    store.updateTask(nonJudgeCut.id, { sessionId: 's-cut', status: 'working', busy: false, pending: null });
    store.addEvent(nonJudgeCut.id, { kind: 'assistant', text: 'Done.' });

    await drain(2000);
    stop(stoppedDuring.id);
    assert.equal(store.getTask(stoppedDuring.id)?.status, 'input');
    assert.equal(store.getTask(stoppedDuring.id)?.pending, 'stopped');
    assert.equal(store.getTask(stoppedDuring.id)?.judgingStop, undefined);
    assert.equal(store.getEvents(stoppedDuring.id).filter((e) => e.kind === 'activity' && e.act === 'stop').length, 1);

    store.flushTasks();
    console.log(JSON.stringify({
      stoppedBefore: stoppedBefore.id,
      stoppedDuring: stoppedDuring.id,
      openApproval: openApproval.id,
      workingApproval: workingApproval.id,
      nonJudgeCut: nonJudgeCut.id,
    }));
    process.exit(0);
  `);

  const ids = JSON.parse(idsJson) as Record<string, string>;
  // Process 2: fresh start with judge-mode = continue-once; NONE of the 5 tasks may trigger a judge!
  fs.writeFileSync(path.join(log, 'judge-mode'), 'continue-once');
  runChild(`
    import fs from 'node:fs';
    import assert from 'node:assert/strict';
    import * as store from './server/store.ts';
    import { recover } from './server/runner.ts';

    const L = ${JSON.stringify(log)};
    const ids = ${JSON.stringify(ids)};
    const judgesBefore = fs.readdirSync(L).filter((f) => f.startsWith('td-judge-') && f.endsWith('.events')).length;

    recover();
    // allow: negative check that recover() starts no judge for stopped, approval, or non-judge tasks
    await new Promise((r) => setTimeout(r, 600));

    const judgesAfter = fs.readdirSync(L).filter((f) => f.startsWith('td-judge-') && f.endsWith('.events')).length;
    assert.equal(judgesAfter, judgesBefore, 'none of the 5 tasks should start a judge');

    for (const key of ['stoppedBefore', 'stoppedDuring']) {
      const t = store.getTask(ids[key]);
      assert.equal(t.status, 'input', key + ' stays in input');
      assert.equal(t.pending, 'stopped', key + ' stays stopped');
      assert.equal(store.getEvents(ids[key]).filter((e) => e.kind === 'activity' && e.act === 'stop').length, 1, key + ' has one Stopped row');
    }

    for (const key of ['openApproval', 'workingApproval']) {
      const t = store.getTask(ids[key]);
      assert.equal(t.status, 'input', key + ' waits in input');
      assert.equal(t.pending, 'ask', key + ' keeps pending ask');
      const card = store.getEvents(ids[key]).find((e) => e.kind === 'ask');
      assert.ok(card && !card.answered, key + ' approval card stays open');
    }

    const cut = store.getTask(ids.nonJudgeCut);
    assert.equal(cut.status, 'input', 'non-judge cut waits for the person');
    assert.equal(cut.pending, 'reply');
    process.exit(0);
  `);
});
