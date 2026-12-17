// "Send now" on one queued message (Claude sessions): the agent's step stops and it reads that message (and the ones
// queued before it) at once; messages queued after it stay queued and are read at the next step, as before.
// Runs against a fake sudo, a fake run-as wrapper and a fake Claude Code that speaks the SDK's stream-json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-sendnow-'));
const data = path.join(dir, 'data');
const log = path.join(dir, 'log');
const work = path.join(dir, 'work');
for (const d of [data, log, work]) fs.mkdirSync(d);
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_PEOPLE_HOME = log;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_ACCOUNT_TEST_TOKEN = 'tok-test-123';
process.env.TASKDESK_ACCOUNT_TEST_EMAIL = 'team@example.com';
process.env.TASKDESK_ACCOUNT_TEST_SHARED = '*';
process.env.TASKDESK_JUDGE_TIMEOUT_MS = '1500';
fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });

// Fake Claude Code: a turn's first message is read at once and starts a Bash call that runs until <unit>.release
// exists. Messages that come meanwhile wait (queued) until the call ends, then are read in order (logged
// "read:<text>"). cancel_async_message takes one back; interrupt ends the turn (the runner then closes the input).
const fake = path.join(dir, 'fake-claude.mjs');
fs.writeFileSync(
  fake,
  `import fs from 'node:fs';
import readline from 'node:readline';
const unit = process.env.FAKE_UNIT, L = process.env.FAKE_LOG;
const ev = (s) => fs.appendFileSync(L + '/' + unit + '.events', s.replace(/\\n/g, ' ') + '\\n');
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const sid = 's-' + unit;
const msg = (role, content) => ({ type: role, message: { id: 'm-' + Math.random(), type: 'message', role, model: 'x', content, stop_reason: null, usage: {} }, parent_tool_use_id: null, session_id: sid, uuid: 'u-' + Math.random() });
const result = (subtype) => out({ type: 'result', subtype, is_error: subtype !== 'success', duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: '', session_id: sid, total_cost_usd: 0, usage: {}, uuid: 'r-' + Math.random() });
// Record the read before acknowledging it. The parent can inspect the log as soon as it sees the replay.
const read = (m) => { ev('read:' + m.message.content); out({ type: 'user', message: m.message, session_id: sid, parent_tool_use_id: null, uuid: m.uuid, isReplay: true }); };
let busy = false, inited = false, timer = null, stepping = false;
const pending = [];
const startTurn = (m) => {
  if (!inited) { inited = true; out({ type: 'system', subtype: 'init', session_id: sid, mcp_servers: [], tools: [], model: 'x', cwd: process.cwd(), permissionMode: 'bypassPermissions', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'i-' + Math.random() }); }
  busy = true;
  read(m);
  // <unit>.hold: the model has not answered yet (no step taken); an interrupt now is lost, like Claude Code's.
  if (fs.existsSync(L + '/' + unit + '.hold')) {
    stepping = true;
    const t = setInterval(() => { if (fs.existsSync(L + '/' + unit + '.hold')) return; clearInterval(t); stepping = false; step(); }, 50);
  } else step();
};
const step = () => {
  // <unit>.bg: the session also runs a background shell, which keeps it open after the turn.
  if (fs.existsSync(L + '/' + unit + '.bg')) out({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'bg-1' }], session_id: sid, uuid: 'b-' + Math.random() });
  out(msg('assistant', [{ type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: 'sleep' } }]));
  ev('tool-start');
  timer = setInterval(() => {
    if (!fs.existsSync(L + '/' + unit + '.release')) return;
    clearInterval(timer);
    out(msg('user', [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'ok' }]));
    ev('tool-done');
    for (const p of pending.splice(0)) read(p);
    out(msg('assistant', [{ type: 'text', text: 'done' }]));
    busy = false;
    result('success');
  }, 50);
};
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request' && m.request?.subtype === 'initialize') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], models: [], account: {}, output_style: 'default', available_output_styles: [] } } });
  } else if (m.type === 'control_request' && m.request?.subtype === 'cancel_async_message' && fs.existsSync(L + '/' + unit + '.compacting')) {
    // A compaction: Claude Code holds the queued messages and answers only when it is over, without giving them back.
    const t = setInterval(() => { if (fs.existsSync(L + '/' + unit + '.compacting')) return; clearInterval(t); out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { cancelled: false } } }); }, 50);
  } else if (m.type === 'control_request' && m.request?.subtype === 'cancel_async_message') {
    const i = pending.findIndex((p) => p.uuid === m.request.message_uuid);
    // Like Claude Code: a message taken back ends with a "cancelled" lifecycle before the answer comes.
    if (i >= 0) { ev('cancel:' + pending[i].message.content); out({ type: 'command_lifecycle', command_uuid: pending[i].uuid, state: 'cancelled', session_id: sid, uuid: 'l-' + Math.random() }); pending.splice(i, 1); }
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { cancelled: i >= 0 } } });
  } else if (m.type === 'control_request' && m.request?.subtype === 'interrupt') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
    if (stepping) { ev('interrupt-lost'); return; }
    clearInterval(timer);
    ev('interrupt');
    busy = false;
    result('error_during_execution');
  } else if (m.type === 'control_request') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
  } else if (m.type === 'user') {
    if (busy) { pending.push(m); ev('queued:' + m.message.content); }
    else startTurn(m);
  }
});
process.stdin.on('end', () => { ev('end'); process.exit(0); });
`,
);
// The wrapper: start runs the fake Claude Code; each session of a unit gets its own number (FAKE_UNIT = unit.N).
fs.writeFileSync(
  path.join(dir, 'taskdesk-as'),
  `#!/bin/bash
L='${log}'
cmd=$1; shift
if [ "$cmd" = stop ]; then exit 0; fi
user=$1 mode=$2 unit=$3; shift 3
# The orchestrator's judge starts as a turn ends, also right before the folder goes away: it must write nothing there.
case "$unit" in td-judge-*) exit 0 ;; esac
n=0
while [ $# -gt 0 ] && [ "$1" != -- ]; do [ "$1" = --secrets ] && n=$2; shift; done
for ((i = 0; i < n; i++)); do IFS= read -r line; done
k=$(ls "$L" | grep -c "^$unit\\.[0-9]*\\.events$")
touch "$L/$unit.$k.events"
FAKE_UNIT=$unit.$k FAKE_LOG=$L exec '${process.execPath}' '${fake}'
`,
  { mode: 0o755 },
);
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
process.env.TASKDESK_CLAUDE = path.join(dir, 'taskdesk-as');

const person = (id: string, name: string) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: true, git: { name, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('sam', 'Sam'), person('tess', 'Tess')] }));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Server' }));

const store = await import('./store.ts');
const { send, sendNow, stop } = await import('./runner.ts');
const { unitForTask } = await import('./runas.ts');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const events0 = (unit: string) => (fs.existsSync(path.join(log, `${unit}.events`)) ? fs.readFileSync(path.join(log, `${unit}.events`), 'utf8').trim().split('\n') : []);
const events = (unit: string, k: number) => events0(`${unit}.${k}`);
const newTask = () => store.createTask({ prompt: 'p', cwd: work, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
const userEv = (taskId: string, text: string) => store.getEvents(taskId).find((e) => e.kind === 'user' && e.text === text) as { id: string; queued?: boolean; sendingNow?: boolean };
const dropNotes = (taskId: string) => store.getEvents(taskId).filter((e) => e.kind === 'status' && /did not get your last message/.test(e.text));
const reads = (unit: string, k: number) => events(unit, k).filter((l) => l.startsWith('read:'));

async function queueThree(t: { id: string }, unit: string) {
  void send(t.id, 'start', 'continue', 'person', undefined, { person: 'sam' });
  await until('first step runs', () => events(unit, 0).includes('tool-start'));
  for (const m of ['A', 'B', 'C']) await send(t.id, m, 'continue', 'person', undefined, { person: 'sam' });
  await until('all three queued in the session', () => ['A', 'B', 'C'].every((m) => events(unit, 0).includes(`queued:${m}`)));
  for (const m of ['A', 'B', 'C']) assert.equal(userEv(t.id, m).queued, true, `${m} shows Queued`);
}

test('send now on the first queued message sends only that one; the others stay queued', async () => {
  const t = newTask();
  const unit = unitForTask(t.id);
  await queueThree(t, unit);

  await sendNow(t.id, userEv(t.id, 'A').id);
  assert.equal(userEv(t.id, 'A').sendingNow, true, 'A shows Sending now…');
  assert.ok(!userEv(t.id, 'B').sendingNow && !userEv(t.id, 'C').sendingNow, 'B and C do not show Sending now…');
  await until('next session reads A', () => reads(unit, 1).length > 0);
  await until('B and C queued in the next session', () => events(unit, 1).includes('queued:B') && events(unit, 1).includes('queued:C'));
  assert.equal(reads(unit, 1).length, 1);
  assert.match(reads(unit, 1)[0], /stopped your current step to send this now.* A$/);
  assert.ok(!reads(unit, 1)[0].includes('B') && !reads(unit, 1)[0].includes('C'), 'B and C were not sent with A');
  await until('A read', () => userEv(t.id, 'A').queued === false);
  assert.equal(userEv(t.id, 'B').queued, true, 'B still shows Queued');
  assert.equal(userEv(t.id, 'C').queued, true, 'C still shows Queued');
  assert.ok(!userEv(t.id, 'B').sendingNow && !userEv(t.id, 'C').sendingNow);

  // The step ends: B and C are read, in order, at the next step.
  fs.writeFileSync(path.join(log, `${unit}.1.release`), '');
  await until('B and C read', () => userEv(t.id, 'B').queued === false && userEv(t.id, 'C').queued === false);
  assert.deepEqual(reads(unit, 1).slice(1), ['read:B', 'read:C']);
  assert.ok(!dropNotes(t.id).length, 'taking B and C back is no drop: no "did not get your last message"');
  stop(t.id);
});

test('send now on a middle message sends it with the ones before it; later ones stay queued', async () => {
  const t = newTask();
  const unit = unitForTask(t.id);
  await queueThree(t, unit);

  await sendNow(t.id, userEv(t.id, 'B').id);
  await until('next session reads A and B', () => reads(unit, 1).length > 0);
  await until('C queued in the next session', () => events(unit, 1).includes('queued:C'));
  assert.match(reads(unit, 1)[0], / A\s+B$/, 'A and B go now, in order');
  assert.equal(userEv(t.id, 'C').queued, true, 'C still shows Queued');

  // Send now on C too: the second step stops and C goes now.
  await sendNow(t.id, userEv(t.id, 'C').id);
  await until('third session reads C', () => reads(unit, 2).length > 0);
  assert.match(reads(unit, 2)[0], / C$/);
  stop(t.id);
});

test('send now on a message Claude Code holds (a compaction): answers at once, Send now goes away, no error', async () => {
  const t = newTask();
  const unit = unitForTask(t.id);
  await queueThree(t, unit);
  fs.writeFileSync(path.join(log, `${unit}.0.compacting`), '');
  const t0 = Date.now();
  await sendNow(t.id, userEv(t.id, 'A').id);
  assert.ok(Date.now() - t0 < 6000, `answered in ${Date.now() - t0} ms`);
  const a = userEv(t.id, 'A');
  assert.equal(a.queued, false, 'A no longer shows Send now');
  assert.ok(!a.sendingNow);
  // Pressed again (a stale button on another device): no error.
  await sendNow(t.id, a.id);
  fs.rmSync(path.join(log, `${unit}.0.compacting`));
  fs.writeFileSync(path.join(log, `${unit}.0.release`), '');
  await until('A read in the same session', () => reads(unit, 0).includes('read:A'));
  assert.ok(!events0(`${unit}.0`).includes('interrupt'), 'no step was stopped');
  stop(t.id);
});

test('cancel a message held behind a send now', async () => {
  const t = newTask();
  const unit = unitForTask(t.id);
  await queueThree(t, unit);
  await sendNow(t.id, userEv(t.id, 'A').id);
  await until('C queued in the next session', () => events(unit, 1).includes('queued:C'));
  const { cancelQueued } = await import('./runner.ts');
  await cancelQueued(t.id, userEv(t.id, 'C').id);
  fs.writeFileSync(path.join(log, `${unit}.1.release`), '');
  await until('B read', () => userEv(t.id, 'B').queued === false);
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(reads(unit, 1).slice(1), ['read:B'], 'C was taken back');
  assert.ok(!dropNotes(t.id).length, 'no "did not get your last message" for messages Taskdesk took back');
  stop(t.id);
});

test('send now right after a turn started waits for its first step, then stops it', async () => {
  const t = newTask();
  const unit = unitForTask(t.id);
  await queueThree(t, unit);
  // The next session starts but its model has not answered yet.
  fs.writeFileSync(path.join(log, `${unit}.1.hold`), '');
  await sendNow(t.id, userEv(t.id, 'A').id);
  await until('next session reads A', () => reads(unit, 1).length > 0);
  await until('B queued in the next session', () => events(unit, 1).includes('queued:B'));
  // Two presses at once: one stop, B and C go together.
  await Promise.all([sendNow(t.id, userEv(t.id, 'B').id), sendNow(t.id, userEv(t.id, 'C').id)]);
  assert.equal(userEv(t.id, 'B').sendingNow, true);
  await wait(300);
  assert.ok(!events(unit, 1).includes('interrupt') && !events(unit, 1).includes('interrupt-lost'), 'no interrupt before the first step');
  assert.equal(store.getEvents(t.id).filter((e) => e.kind === 'activity' && /Sent now/.test((e as { text: string }).text)).length, 2, 'one row per stopped step');
  fs.rmSync(path.join(log, `${unit}.1.hold`));
  await until('third session reads B and C', () => reads(unit, 2).length > 0);
  assert.match(reads(unit, 2)[0], / B\s+C$/);
  await until('B and C read', () => userEv(t.id, 'B').queued === false && userEv(t.id, 'C').queued === false);
  stop(t.id);
});

test('send now while background work keeps the session open: the message goes in at once, same session', async () => {
  const t = newTask();
  const unit = unitForTask(t.id);
  fs.writeFileSync(path.join(log, `${unit}.0.bg`), '');
  await queueThree(t, unit);
  const at = Date.now();
  await sendNow(t.id, userEv(t.id, 'A').id);
  await until('the same session reads A', () => reads(unit, 0).length > 1, 5_000);
  assert.ok(Date.now() - at < 5_000, 'no wait for the session to end');
  assert.match(reads(unit, 0)[1], /stopped your current step to send this now.* A$/);
  assert.equal(events(unit, 1).length, 0, 'no new session');
  stop(t.id);
});

test("a teammate's message queued in the owner's running turn names the teammate from the start", async () => {
  const t = newTask();
  const unit = unitForTask(t.id);
  try {
    void send(t.id, 'start', 'continue', 'person', undefined, { person: 'sam' });
    await until('first step runs', () => events(unit, 0).includes('tool-start'));
    await send(t.id, 'from tess', 'continue', 'person', undefined, { person: 'tess' });
    // The agent reads it with a note of who wrote it ("[Tess wrote this, not Sam: …]").
    await until('queued in the session', () => events(unit, 0).some((l) => l.startsWith('queued:[Tess wrote this') && l.endsWith('from tess')));
    const queued = userEv(t.id, 'from tess') as { queued?: boolean; person?: string };
    assert.equal(queued.queued, true, 'shows Queued');
    assert.equal(queued.person, 'tess', 'the queued row names its writer, not the owner');
    fs.writeFileSync(path.join(log, `${unit}.0.release`), '');
    await until('read', () => userEv(t.id, 'from tess').queued === false);
    assert.equal((userEv(t.id, 'from tess') as { person?: string }).person, 'tess', 'still the writer once read');
  } finally {
    stop(t.id);
  }
});

test("a teammate's slash command in the owner's idle task goes in as their text, never as the owner's command", async () => {
  const t = newTask();
  const unit = unitForTask(t.id);
  try {
    fs.writeFileSync(path.join(log, `${unit}.0.release`), '');
    await send(t.id, '/compact', 'continue', 'person', undefined, { person: 'tess' });
    await until('the session reads it', () => reads(unit, 0).length > 0);
    // Claude Code runs a message as a command only when it is the command alone: the note in front keeps it text.
    assert.match(reads(unit, 0)[0], /^read:\[Tess wrote this, not Sam[^\]]*\] \/compact$/);
  } finally {
    stop(t.id);
  }
});

test('send now on an orphaned queued row while a turn is running delivers it immediately instead of failing', async () => {
  const t = newTask();
  const unit = unitForTask(t.id);
  try {
    void send(t.id, 'start', 'continue', 'person', undefined, { person: 'sam' });
    await until('first step runs', () => events(unit, 0).includes('tool-start'));
    // Simulate a stale/orphaned `queued: true` user event that is not in run.inbox or Task.unread.
    const orphan = store.addEvent(t.id, { kind: 'user', text: 'orphaned follow-up', by: 'person', mode: 'continue', person: 'sam', queued: true });
    await sendNow(t.id, orphan.id);
    await until('next session reads orphaned message', () => reads(unit, 1).length > 0);
    assert.match(reads(unit, 1)[0], /stopped your current step to send this now.* orphaned follow-up$/);
    await until('orphaned message loses queued mark', () => userEv(t.id, 'orphaned follow-up').queued === false);
  } finally {
    stop(t.id);
  }
});
