// A message sent after Stop while the stopped engine still shuts down (#2858): it waits (Queued) and starts the next
// turn right after the "Stopped" row. Runs against a fake sudo, a fake run-as wrapper, a fake Claude Code (reads
// messages live) and a fake Codex (reads them only between turns), each taking about 2 s to exit after Stop: Claude
// Code waits for the SDK's SIGTERM (the SDK closes its input, waits 2000 ms, then sends it), Codex exits 2 s after it.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-stopsend-'));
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
process.env.TASKDESK_CODEX_SYSTEM_CHECK = process.execPath;
fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });

// Fake Claude Code (session <unit>.<k>): reads a turn's first message at once (logged "read:<text>") and starts a Bash
// call that runs until <unit>.<k>.release exists; messages that come meanwhile wait (logged "queued:<text>"). The
// first session of a task does not end when its input closes, only on SIGTERM (exit 1 with <unit>.fail-on-stop).
// <unit>.<k>.fail makes session k exit 1 during its step, with the file's text on stderr.
const fakeClaude = path.join(dir, 'fake-claude.mjs');
fs.writeFileSync(
  fakeClaude,
  `import fs from 'node:fs';
import readline from 'node:readline';
const unit = process.env.FAKE_UNIT, L = process.env.FAKE_LOG, first = unit.endsWith('.0'), task = L + '/' + unit.split('.')[0];
const ev = (s) => fs.appendFileSync(L + '/' + unit + '.events', s.replace(/\\n/g, ' ') + '\\n');
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const sid = 's-' + unit;
const msg = (role, content) => ({ type: role, message: { id: 'm-' + Math.random(), type: 'message', role, model: 'x', content, stop_reason: null, usage: {} }, parent_tool_use_id: null, session_id: sid, uuid: 'u-' + Math.random() });
const read = (m) => { out({ type: 'user', message: m.message, session_id: sid, parent_tool_use_id: null, uuid: m.uuid, isReplay: true }); ev('read:' + m.message.content); };
let busy = false, inited = false;
const pending = [];
const startTurn = (m) => {
  if (!inited) { inited = true; out({ type: 'system', subtype: 'init', session_id: sid, mcp_servers: [], tools: [], model: 'x', cwd: process.cwd(), permissionMode: 'bypassPermissions', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'i-' + Math.random() }); }
  busy = true;
  read(m);
  out(msg('assistant', [{ type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: 'sleep' } }]));
  ev('tool-start');
  const timer = setInterval(() => {
    if (fs.existsSync(L + '/' + unit + '.fail')) { process.stderr.write(fs.readFileSync(L + '/' + unit + '.fail', 'utf8') + '\\n'); process.exit(1); }
    if (fs.existsSync(L + '/' + unit + '.limit')) {
      clearInterval(timer);
      out({ ...msg('assistant', [{ type: 'text', text: "You've hit your session limit" }]), error: 'rate_limit' });
      out({ type: 'result', subtype: 'success', is_error: true, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: '', session_id: sid, total_cost_usd: 0, usage: {}, uuid: 'r-' + Math.random() });
      return;
    }
    if (!fs.existsSync(L + '/' + unit + '.release')) return;
    clearInterval(timer);
    out(msg('user', [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'ok' }]));
    for (const p of pending.splice(0)) read(p);
    out(msg('assistant', [{ type: 'text', text: 'done' }]));
    busy = false;
    out({ type: 'result', subtype: 'success', is_error: false, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: '', session_id: sid, total_cost_usd: 0, usage: {}, uuid: 'r-' + Math.random() });
  }, 50);
};
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request' && m.request?.subtype === 'initialize') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], models: [], account: {}, output_style: 'default', available_output_styles: [] } } });
  } else if (m.type === 'control_request' && m.request?.subtype === 'cancel_async_message') {
    const i = pending.findIndex((p) => p.uuid === m.request.message_uuid);
    if (i >= 0) { out({ type: 'command_lifecycle', command_uuid: pending[i].uuid, state: 'cancelled', session_id: sid, uuid: 'l-' + Math.random() }); pending.splice(i, 1); }
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { cancelled: i >= 0 } } });
  } else if (m.type === 'control_request') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
  } else if (m.type === 'user') {
    if (busy) { pending.push(m); ev('queued:' + m.message.content); }
    else startTurn(m);
  }
});
process.stdin.on('end', () => { ev('end'); if (!first) process.exit(0); });
process.on('SIGTERM', () => { ev('sigterm'); process.exit(fs.existsSync(task + '.fail-on-stop') ? 1 : 0); });
`,
);

// Fake Codex (start <unit>.codex.<k>): saves its prompt (stdin) to <unit>.codex.<k>.prompt and starts a turn. The first
// start of a task works until SIGTERM, then exits 2 s later (1 with <unit>.fail-on-stop). A later start answers once
// <unit>.codex.<k>.release exists, or fails at once with "out of credits" when <unit>.codex-out-of-credits exists. The
// first start's turn fails once <unit>.codex.0.fail exists.
const fakeCodex = path.join(dir, 'fake-codex.mjs');
fs.writeFileSync(
  fakeCodex,
  `import fs from 'node:fs';
const unit = process.env.FAKE_UNIT, L = process.env.FAKE_LOG, first = unit.endsWith('.0'), task = L + '/' + unit.split('.')[0];
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
let prompt = '';
process.stdin.on('data', (d) => (prompt += d));
process.stdin.on('end', () => {
  // Written whole in one rename: the test polls for the file and must never read it half written (empty).
  fs.writeFileSync(L + '/' + unit + '.prompt.tmp', prompt);
  fs.renameSync(L + '/' + unit + '.prompt.tmp', L + '/' + unit + '.prompt');
  out({ type: 'thread.started', thread_id: 'th-' + unit.split('.')[0] });
  out({ type: 'turn.started' });
  if (first) {
    process.on('SIGTERM', () => setTimeout(() => process.exit(fs.existsSync(task + '.fail-on-stop') ? 1 : 0), 2000));
    setInterval(() => {
      if (!fs.existsSync(L + '/' + unit + '.fail')) return;
      out({ type: 'turn.failed', error: { message: 'The model stopped.' } });
      process.exit(1);
    }, 50);
    return;
  }
  if (fs.existsSync(task + '.codex-out-of-credits')) {
    out({ type: 'turn.failed', error: { message: 'Your workspace is out of credits.' } });
    process.stderr.write('Reading prompt from stdin...\\n');
    process.exit(1);
  }
  const t = setInterval(() => {
    if (!fs.existsSync(L + '/' + unit + '.release')) return;
    clearInterval(t);
    out({ type: 'item.completed', item: { type: 'agent_message', id: 'i1', text: 'Done' } });
    out({ type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } });
    process.exit(0);
  }, 50);
});
`,
);

// The run-as wrapper: start runs the fake Claude Code or Codex; each start of a unit gets its own number k.
fs.writeFileSync(
  path.join(dir, 'taskdesk-as'),
  `#!/bin/bash
L='${log}'
cmd=$1; shift
if [ "$cmd" = stop ]; then exit 0; fi
user=$1 mode=$2 unit=$3; shift 3
# The orchestrator's judge starts as a turn ends: it must write nothing.
case "$unit" in td-judge-*) exit 0 ;; esac
if [ "$mode" = codex ]; then
  case "$*" in *"login status") if [ -e "$L/hold-login" ]; then touch "$L/login-started"; while [ -e "$L/hold-login" ]; do sleep 0.05; done; touch "$L/login-done"; fi; echo "Logged in using ChatGPT"; exit 0;; *"mcp list --json") echo '[]'; exit 0;; *app-server*) exit 1;; esac
fi
n=0
while [ $# -gt 0 ] && [ "$1" != -- ]; do [ "$1" = --secrets ] && n=$2; shift; done
for ((i = 0; i < n; i++)); do IFS= read -r line; done
# A script as the person (the code snapshot before a turn, gitsnap.ts): plain bash.
if [ "$mode" = pty ]; then [ "$1" = -- ] && shift; exec bash "$@"; fi
if [ "$mode" = codex ]; then
  k=$(ls "$L" | grep -c "^$unit\\.codex\\.[0-9]*\\.start$")
  touch "$L/$unit.codex.$k.start"
  FAKE_UNIT=$unit.codex.$k FAKE_LOG=$L exec '${process.execPath}' '${fakeCodex}'
fi
k=$(ls "$L" | grep -c "^$unit\\.[0-9]*\\.events$")
touch "$L/$unit.$k.events"
FAKE_UNIT=$unit.$k FAKE_LOG=$L exec '${process.execPath}' '${fakeClaude}'
`,
  { mode: 0o755 },
);
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
process.env.TASKDESK_CLAUDE = path.join(dir, 'taskdesk-as');

const person = (id: string, name: string) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: true, git: { name, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('sam', 'Sam'), person('tess', 'Tess')] }));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Server' }));
fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify([{ id: 'codex-test', kind: 'codex', name: 'OpenAI Codex', key: 'OPENAI_API_KEY', models: [''] }]));
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
const { writeProviderKey } = await import('./tokenstore.ts');
writeProviderKey('sam', 'OPENAI_API_KEY', 'oa-sam-secret');

const store = await import('./store.ts');
const accounts = await import('./accounts.ts');
const { send, stop, cancelQueued, sendNow, isRunning, runJobNow } = await import('./runner.ts');
const { unitForTask } = await import('./runas.ts');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

type Engine = 'claude' | 'codex';
const ENGINES: Engine[] = ['claude', 'codex'];
const SAM = { person: 'sam' };

/** What session k of the task read: each message (Claude Code), or its one prompt (Codex). */
function reads(engine: Engine, unit: string, k: number): string[] {
  if (engine === 'codex') {
    const f = path.join(log, `${unit}.codex.${k}.prompt`);
    // Without the step list's rule Taskdesk puts in front of a message for engines without a prompt hook (runner.ts).
    return fs.existsSync(f) ? [fs.readFileSync(f, 'utf8').replace(/^\[Taskdesk: Step list:[\s\S]*?\]\n\n/, '')] : [];
  }
  const f = path.join(log, `${unit}.${k}.events`);
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').trim().split('\n').filter((l) => l.startsWith('read:')).map((l) => l.slice('read:'.length));
}
/** Every message the task's sessions read, in order. */
const allReads = (engine: Engine, unit: string) => [0, 1, 2, 3].flatMap((k) => reads(engine, unit, k));
const sessions = (engine: Engine, unit: string) => fs.readdirSync(log).filter((f) => new RegExp(`^${unit}\\.${engine === 'codex' ? 'codex\\.' : ''}\\d+\\.${engine === 'codex' ? 'start' : 'events'}$`).test(f)).length;
const stoppedRows = (id: string) => store.getEvents(id).filter((e) => e.kind === 'activity' && e.text === 'Stopped').length;
const userEv = (id: string, text: string) => store.getEvents(id).find((e) => e.kind === 'user' && e.text === text) as { id: string; queued?: boolean } | undefined;
const taskState = (id: string) => ({ status: store.getTask(id)?.status, pending: store.getTask(id)?.pending });

/** A task of sam on the engine, working on its first message. */
async function working(engine: Engine) {
  const t = store.createTask({ prompt: 'p', cwd: work, model: engine === 'codex' ? '' : 'opus', ...(engine === 'codex' ? { provider: 'codex-test' } : {}), owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
  const unit = unitForTask(t.id);
  void send(t.id, 'start the long job', 'continue', 'person', undefined, SAM);
  await until('the engine read the first message', () => reads(engine, unit, 0).some((r) => r.includes('start the long job')));
  // Codex: Stop only after the runner saved the thread, or the next turn has nothing to resume and starts a new one.
  if (engine === 'codex') await until('the runner saved the Codex thread', () => store.getTask(t.id)?.sessionId === `th-${unit}`);
  return { id: t.id, unit };
}

/** Lets the next session finish its turn, and waits until no turn runs. */
async function finish(engine: Engine, id: string, unit: string) {
  for (let k = 1; k <= 3; k++) fs.writeFileSync(path.join(log, engine === 'codex' ? `${unit}.codex.${k}.release` : `${unit}.${k}.release`), '');
  await until('no turn runs', () => !isRunning(id));
}

// Each case has its own task and files, and most of its time is the 2 s shutdown: they run side by side.
describe('a message after Stop', { concurrency: true }, () => {
  for (const engine of ENGINES) {
    test(`${engine}: a message sent while the stopped turn shuts down runs after the Stopped row`, async () => {
      // Given: the task works on its first message.
      const { id, unit } = await working(engine);
      // When: Stop, then at once a message, while the stopped engine still shuts down.
      stop(id);
      await send(id, 'do X instead', 'continue', 'person', undefined, SAM);
      assert.equal(isRunning(id), true, 'the stopped turn still shuts down');
      // Then: the next session reads the message, after the Stopped row, and the task works again.
      await until('the agent read "do X instead"', () => reads(engine, unit, 1).length > 0);
      assert.deepEqual({ read: reads(engine, unit, 1), stopped: stoppedRows(id), status: store.getTask(id)?.status }, { read: ['do X instead'], stopped: 1, status: 'working' });
      await finish(engine, id, unit);
    });

    test(`${engine}: the message stays Queued until the next turn reads it`, async () => {
      // Given: the task works on its first message; the queued mark of "do X instead" is read when the Stopped row comes.
      const { id, unit } = await working(engine);
      let atStopped: boolean | undefined;
      const off = store.onChange((m) => {
        const ev = (m as { type?: string; taskId?: string; event?: { kind?: string; text?: string } }).event;
        if ((m as { taskId?: string }).taskId === id && ev?.kind === 'activity' && ev.text === 'Stopped') atStopped = userEv(id, 'do X instead')?.queued;
      });
      // When
      stop(id);
      await send(id, 'do X instead', 'continue', 'person', undefined, SAM);
      await until('the Stopped row', () => stoppedRows(id) === 1);
      off();
      await until('the agent read "do X instead"', () => reads(engine, unit, 1).length > 0);
      await until('the read message is no longer queued', () => userEv(id, 'do X instead')?.queued === false);
      // Then
      assert.equal(atStopped, true);
      await finish(engine, id, unit);
    });

    test(`${engine}: Delete on the waiting message: it never runs and the task stays Stopped`, async () => {
      // Given: Stop, then a message during the shutdown.
      const { id, unit } = await working(engine);
      stop(id);
      await send(id, 'do X instead', 'continue', 'person', undefined, SAM);
      // When
      await cancelQueued(id, userEv(id, 'do X instead')!.id);
      assert.equal(isRunning(id), true, 'deleted while the stopped turn still shuts down');
      await until('the stopped turn ended', () => !isRunning(id));
      await new Promise((r) => setTimeout(r, 500)); // allow: nothing may start
      // Then
      assert.deepEqual(
        { read: allReads(engine, unit).filter((r) => r.includes('do X instead')), inChat: !!userEv(id, 'do X instead'), state: taskState(id), stopped: stoppedRows(id) },
        { read: [], inChat: false, state: { status: 'input', pending: 'stopped' }, stopped: 1 },
      );
    });

    test(`${engine}: the stopped engine exits with an error: Stopped row, then the message runs`, async () => {
      // Given: the engine exits 1 after Stop.
      const { id, unit } = await working(engine);
      fs.writeFileSync(path.join(log, `${unit}.fail-on-stop`), '');
      // When
      stop(id);
      await send(id, 'do X instead', 'continue', 'person', undefined, SAM);
      // Then
      await until('the agent read "do X instead"', () => reads(engine, unit, 1).length > 0);
      assert.deepEqual(
        { read: reads(engine, unit, 1), stopped: stoppedRows(id), errors: store.getEvents(id).filter((e) => e.kind === 'error').length },
        { read: ['do X instead'], stopped: 1, errors: 0 },
      );
      await finish(engine, id, unit);
    });

    test(`${engine}: a message queued before Stop stays Queued and reaches the agent with the next message (#3032)`, async () => {
      // Given: a message queued while the task works.
      const { id, unit } = await working(engine);
      await send(id, 'queued before', 'continue', 'person', undefined, SAM);
      if (engine === 'claude') await until('the session holds it queued', () => fs.readFileSync(path.join(log, `${unit}.0.events`), 'utf8').includes('queued:queued before'));
      // When: Stop, then (once stopped) the next message.
      stop(id);
      await until('the stopped turn ended', () => !isRunning(id));
      await new Promise((r) => setTimeout(r, 500)); // allow: nothing may start
      const stopped = { queued: userEv(id, 'queued before')?.queued, read: allReads(engine, unit).filter((r) => r.includes('queued before')), state: taskState(id) };
      void send(id, 'and the next one', 'continue', 'person', undefined, SAM);
      await until('the agent read the next message', () => reads(engine, unit, 1).length > 0);
      // Then: still Queued after Stop; the next turn reads it first, once, with the next message.
      const next = reads(engine, unit, 1).join('\n');
      assert.deepEqual(
        { stopped, before: next.indexOf('queued before') < next.indexOf('and the next one'), once: next.split('queued before').length - 1 },
        { stopped: { queued: true, read: [], state: { status: 'input', pending: 'stopped' } }, before: true, once: 1 },
      );
      await until('the read message is no longer queued', () => userEv(id, 'queued before')?.queued === false);
      await finish(engine, id, unit);
    });

    // #3365. The command starts a new session here, so this also checks that the conversation so far leaves the message out.
    test(`${engine}: a message queued before Stop waits through a slash command; the next turn reads it, once`, async () => {
      const { id, unit } = await working(engine);
      await send(id, 'queued before', 'continue', 'person', undefined, SAM);
      stop(id);
      await until('the stopped turn ended', () => !isRunning(id));
      store.updateTask(id, { commands: [{ name: 'review', description: 'Review the code' }], sessionId: null, lostSession: true });
      for (const [i, text] of ['/review', 'and the next one'].entries()) {
        void send(id, text, 'continue', 'person', undefined, SAM);
        await until(`the agent read ${text}`, () => reads(engine, unit, i + 1).length > 0);
        await finish(engine, id, unit);
      }
      assert.deepEqual([1, 2].map((k) => reads(engine, unit, k).join('\n').split('queued before').length - 1), [0, 1]);
    });

    test(`${engine}: no message after Stop: the task stays Stopped`, async () => {
      // Given
      const { id, unit } = await working(engine);
      // When
      stop(id);
      await until('the stopped turn ended', () => !isRunning(id));
      await new Promise((r) => setTimeout(r, 500)); // allow: nothing may start
      // Then
      assert.deepEqual({ state: taskState(id), stopped: stoppedRows(id), sessions: sessions(engine, unit) }, { state: { status: 'input', pending: 'stopped' }, stopped: 1, sessions: 1 });
    });

    test(`${engine}: a second Stop keeps the message sent after the first`, async () => {
      // Given: Stop, then a message during the shutdown.
      const { id, unit } = await working(engine);
      stop(id);
      await send(id, 'do X instead', 'continue', 'person', undefined, SAM);
      // When: Stop again while the stopped turn still shuts down.
      assert.equal(isRunning(id), true);
      stop(id);
      // Then
      await until('the agent read "do X instead"', () => reads(engine, unit, 1).length > 0);
      assert.deepEqual({ read: reads(engine, unit, 1), stopped: stoppedRows(id) }, { read: ['do X instead'], stopped: 1 });
      await finish(engine, id, unit);
    });

    test(`${engine}: Send now on the waiting message: no Sent now row, the message runs once`, async () => {
      // Given: Stop, then a message during the shutdown.
      const { id, unit } = await working(engine);
      stop(id);
      await send(id, 'do X instead', 'continue', 'person', undefined, SAM);
      // When
      await sendNow(id, userEv(id, 'do X instead')!.id);
      assert.equal(isRunning(id), true, 'sent now while the stopped turn still shuts down');
      // Then
      await until('the agent read "do X instead"', () => allReads(engine, unit).some((r) => r.includes('do X instead')));
      await finish(engine, id, unit);
      assert.deepEqual(
        { read: allReads(engine, unit).filter((r) => r.includes('do X instead')), sentNow: store.getEvents(id).filter((e) => e.kind === 'activity' && /^Sent now/.test(e.text)).length, stopped: stoppedRows(id) },
        { read: ['do X instead'], sentNow: 0, stopped: 1 },
      );
    });

    test(`${engine}: a slash command sent after Stop goes alone into the next turn`, async () => {
      // Given: the task works; the session has a /review command and Taskdesk kept a note for the next turn.
      const { id, unit } = await working(engine);
      store.updateTask(id, { commands: [{ name: 'review', description: 'Review the code' }], notes: ['[Taskdesk: a kept note]'] });
      // When
      stop(id);
      await send(id, '/review', 'continue', 'person', undefined, SAM);
      assert.equal(isRunning(id), true);
      // Then
      await until('the agent read the next message', () => reads(engine, unit, 1).length > 0);
      assert.deepEqual(reads(engine, unit, 1), ['/review']);
      await finish(engine, id, unit);
    });
  }

  test('codex: answering a card after Stop keeps the Stopped row and runs the answer once', async () => {
    // Given: Stop while a card of the agent is open.
    const { id, unit } = await working('codex');
    const card = store.addEvent(id, { kind: 'ask', question: 'Keep it or archive it?', options: [{ label: 'Keep' }, { label: 'Archive' }], links: [], commands: [] });
    stop(id);
    // When: the person answers the card while the stopped turn still shuts down.
    await send(id, 'Keep', 'continue', 'person', card.id, SAM);
    assert.equal(isRunning(id), true);
    // Then
    await until('the agent read the answer', () => reads('codex', unit, 1).length > 0);
    await finish('codex', id, unit);
    assert.deepEqual(
      { startsWithKeep: reads('codex', unit, 1)[0].startsWith('Keep'), sentNow: store.getEvents(id).filter((e) => e.kind === 'activity' && /^Sent now/.test(e.text)).length, stopped: stoppedRows(id), sessions: sessions('codex', unit) },
      { startsWithKeep: true, sentNow: 0, stopped: 1, sessions: 2 },
    );
  });
});

// #3033: a message counts as delivered only when the engine read it. One queued when the session fails waits and the
// next turn reads it first, once; the turn's first message, which the engine had read, is not sent again.
describe('a message queued when the session fails', { concurrency: true }, () => {
  const after = (read: string) => read.slice(read.lastIndexOf(']') + 1).trim();
  const times = (read: string, s: string) => read.split(s).length - 1;

  test('claude: the crash retry reads the queued message first, once; the read first message is not resent', async () => {
    // Given: the session read its first message; "and check the logs" waits queued in it.
    const { id, unit } = await working('claude');
    await send(id, 'and check the logs', 'continue', 'person', undefined, SAM);
    await until('the session holds it queued', () => fs.readFileSync(path.join(log, `${unit}.0.events`), 'utf8').includes('queued:and check the logs'));
    // When: the session fails (it is gone: the retry starts a new one with the conversation so far).
    fs.writeFileSync(path.join(log, `${unit}.0.fail`), 'No conversation found with session ID: s-x');
    await until('the message waits Queued', () => store.getTask(id)?.unread?.length === 1);
    const queued = userEv(id, 'and check the logs')?.queued;
    await until('the retry read a message', () => reads('claude', unit, 1).length > 0);
    // Then
    const read = reads('claude', unit, 1)[0];
    assert.deepEqual(
      { queued, reads: reads('claude', unit, 1).length, after: after(read), held: times(read, 'and check the logs'), firstInHandover: times(read, 'start the long job') >= 1, firstResent: times(after(read), 'start the long job') },
      { queued: true, reads: 1, after: 'and check the logs  Continue where you stopped.', held: 1, firstInHandover: true, firstResent: 0 },
    );
    await finish('claude', id, unit);
  });

  test('codex: a message queued when the turn fails reaches Claude first, once, after the move', async () => {
    // Given
    const { id, unit } = await working('codex');
    void send(id, 'and check the logs', 'continue', 'person', undefined, SAM);
    await until('the message waits in the turn', () => userEv(id, 'and check the logs')?.queued === true);
    // When
    fs.writeFileSync(path.join(log, `${unit}.codex.0.fail`), '');
    await until('Claude read a message', () => reads('claude', unit, 0).length > 0);
    // Then
    const read = reads('claude', unit, 0)[0];
    assert.deepEqual(
      { after: after(read), held: times(read, 'and check the logs'), firstInHandover: times(read, 'start the long job') >= 1, firstResent: times(after(read), 'start the long job') },
      { after: 'and check the logs  OpenAI Codex could not finish the turn. Continue where you stopped and check which actions already completed.', held: 1, firstInHandover: true, firstResent: 0 },
    );
    stop(id);
    await until('no turn runs', () => !isRunning(id));
  });
});

// Last: the account limit stays for the rest of the file.
describe('no usable account after Stop', () => {
  test('claude: Delete on one waiting message leaves the others (#3371)', async () => {
    // Given: two messages start one turn after Stop, then a scheduled prompt; no account is usable, so all three wait.
    const { id } = await working('claude');
    stop(id);
    accounts.serverTokenRejected('test');
    for (const text of ['A', 'B']) await send(id, text, 'continue', 'person', undefined, SAM);
    await until('A and B wait again', () => !isRunning(id) && store.getTask(id)?.unread?.length);
    await send(id, 'nightly check', 'continue', 'system');
    accounts.accountWorked('test');
    // When
    await cancelQueued(id, userEv(id, 'B')!.id);
    // Then
    assert.deepEqual(store.getTask(id)?.unread?.map((u) => u.text), ['A', 'nightly check']);
  });

  for (const engine of ENGINES) {
    test(`${engine}: the next turn finds no usable account: the task waits at the limit`, async () => {
      // Given: the task works on its first message; no Claude account can be used once it is stopped, and Codex is out of credits.
      const { id, unit } = await working(engine);
      if (engine === 'codex') fs.writeFileSync(path.join(log, `${unit}.codex-out-of-credits`), '');
      // When
      stop(id);
      accounts.serverLimitHit('test', Date.now() + 60_000);
      await send(id, 'do X instead', 'continue', 'person', undefined, SAM);
      // Then
      await until('the task waits at the limit', () => store.getTask(id)?.pending === 'limit');
      assert.equal(stoppedRows(id), 1);
      if (engine === 'claude') assert.ok((store.getTask(id)?.unread ?? []).some((u) => u.text.includes('do X instead')), 'the message waits for the turn after the limit');
      await until('no turn runs', () => !isRunning(id));
    });
  }
});

test('codex: the answer to an older card waits for the scheduled run at work, also when that run has to start again', async () => {
  const { id } = store.createTask({ prompt: 'p', cwd: work, model: '', provider: 'codex-test', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
  const unit = unitForTask(id);
  accounts.serverLimitHit('test', Date.now() + 60_000); // the run that fails stays on Codex
  const card = store.addEvent(id, { kind: 'ask', question: 'Keep it or archive it?', options: [{ label: 'Keep' }, { label: 'Archive' }], links: [], commands: [] });
  store.patchEvent(id, card.id, { at: 1 });
  store.updateTask(id, { status: 'input', pending: 'ask', workflow: { jobs: [{ id: 'a', cron: '0 7 * * *', prompt: 'check the deploy', nextRunAt: Date.now() + 86_400_000, fresh: true }] } });
  assert.equal(runJobNow(id, 'a'), null);
  await until('the run works', () => reads('codex', unit, 0).length > 0);
  await send(id, 'Archive, please', 'continue', 'person', card.id, SAM);
  assert.equal(userEv(id, 'Archive, please')?.queued, true, 'the run goes on');
  // The run fails, and Taskdesk starts it again (its own retry says this after 30 s).
  fs.writeFileSync(path.join(log, `${unit}.codex.0.fail`), '');
  await until('the run failed', () => !isRunning(id));
  void send(id, 'Continue where you stopped.', 'continue', 'system');
  fs.writeFileSync(path.join(log, `${unit}.codex.1.release`), '');
  await until('the turn after the run reads the answer', () => reads('codex', unit, 2).some((r) => r.includes('Archive, please')));
  await finish('codex', id, unit);
});

test('Codex keeps replies sent during Send now shutdown behind the selected message', async () => {
  const { id, unit } = await working('codex');
  try {
    await send(id, 'urgent correction', 'continue', 'person', undefined, SAM);
    await sendNow(id, userEv(id, 'urgent correction')!.id);
    await send(id, 'later detail', 'continue', 'person', undefined, SAM);
    await until('Codex read the correction', () => reads('codex', unit, 1).length > 0);
    assert.match(reads('codex', unit, 1)[0], /urgent correction/);
    assert.doesNotMatch(reads('codex', unit, 1)[0], /later detail/);
    assert.equal(userEv(id, 'later detail')?.queued, true);
    fs.writeFileSync(path.join(log, unit + '.codex.1.release'), '');
    await until('Codex read the later detail', () => reads('codex', unit, 2).length > 0);
    assert.deepEqual(reads('codex', unit, 2), ['later detail']);
  } finally {
    await finish('codex', id, unit);
  }
});

// #3911: Stop while Taskdesk looks for another subscription after a failed turn or usage limit.
describe('Stop while Taskdesk looks for another subscription', () => {
  for (const [name, file, text] of [['a failed turn', 'fail', 'some engine failure'], ['a usage limit', 'limit', '']] as const)
    test(`after ${name}: the task stays Stopped, no turn starts`, async () => {
      const prevSecrets = process.env.TASKDESK_SECRETS_DIR;
      const prevProviders = fs.readFileSync(path.join(data, 'providers.json'), 'utf8');
      fs.rmSync(path.join(data, 'accounts.json'), { force: true });
      accounts._resetRegistry();
      // No API key: Codex is treated as a subscription, so fallback checks its login status.
      process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'empty-secrets');
      fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify([{ id: 'codex-plan', kind: 'codex', name: 'OpenAI Codex', key: 'OPENAI_API_KEY', models: [''] }]));
      const hold = path.join(log, 'hold-login'), started = path.join(log, 'login-started'), done = path.join(log, 'login-done');
      for (const f of [started, done]) fs.rmSync(f, { force: true });
      fs.writeFileSync(hold, '');
      try {
        const { id, unit } = await working('claude');
        fs.writeFileSync(path.join(log, `${unit}.0.${file}`), text);
        await until('the search started', () => !isRunning(id) && fs.existsSync(started));
        assert.equal(taskState(id).status, 'working');
        stop(id);
        fs.rmSync(hold, { force: true });
        await until('the search finished', () => fs.existsSync(done));
        await new Promise((r) => setTimeout(r, 500)); // allow: nothing may start
        const got = { ...taskState(id), stopped: stoppedRows(id), codex: sessions('codex', unit) };
        stop(id);
        await until('no turn runs', () => !isRunning(id));
        assert.deepEqual(got, { status: 'input', pending: 'stopped', stopped: 1, codex: 0 });
      } finally {
        fs.rmSync(hold, { force: true });
        process.env.TASKDESK_SECRETS_DIR = prevSecrets;
        fs.writeFileSync(path.join(data, 'providers.json'), prevProviders);
      }
    });
});
