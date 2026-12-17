// A message Claude Code drops: its UserPromptSubmit hook did not answer in time (Taskdesk's own step-list hook while the
// service restarted, 2026-12-09) or a hook blocked it. Claude Code then sends system/informational with
// prompt_kept false, a result without a turn and command_lifecycle "completed", and never replays the message. Before,
// it stayed unread, the session never closed and the task showed Working for hours with nothing running. Now a message
// whose hook did not answer goes in once more; one a hook blocked is left out with a note, and the turn ends.
// Runs against a fake sudo, a fake run-as wrapper and a fake Claude Code speaking the SDK's stream-json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until as pollUntil } from './testuntil.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pdrop-'));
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
fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });

// Fake Claude Code: drops the first message of a session the way the real one does when the hook does not answer
// (or, for a text with BLOCK, when a hook blocks it); the same text a second time gets a normal turn.
const fake = path.join(dir, 'fake-claude.mjs');
fs.writeFileSync(
  fake,
  `import fs from 'node:fs';
import readline from 'node:readline';
const unit = process.env.FAKE_UNIT, L = process.env.FAKE_LOG;
const judge = unit.startsWith('td-judge-') || unit.startsWith('td-small-');
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const sid = '7d1f3c2a-1b2c-4d3e-8f40-' + String(Date.now()).slice(-12).padStart(12, '0');
let n = 0, inited = false;
const rl = readline.createInterface({ input: process.stdin });
rl.on('close', () => process.exit(0));
rl.on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
    return;
  }
  if (m.type !== 'user') return;
  if (judge) return process.exit(0);
  n++;
  const text = typeof m.message.content === 'string' ? m.message.content : JSON.stringify(m.message.content);
  fs.appendFileSync(L + '/' + unit + '.input', JSON.stringify(text) + '\\n');
  if (!inited) out({ type: 'system', subtype: 'init', session_id: sid, mcp_servers: [], tools: [], model: 'x', cwd: process.cwd(), permissionMode: 'bypassPermissions', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'i-' + unit });
  inited = true;
  const life = (state) => out({ type: 'command_lifecycle', command_uuid: m.uuid, state, uuid: 'l-' + state + n, session_id: sid });
  life('queued');
  life('started');
  const block = text.includes('BLOCK');
  if (n === 1 || block) {
    out({ type: 'system', subtype: 'informational', content: block ? 'UserPromptSubmit operation blocked by hook:\\nNot on Fridays' : 'UserPromptSubmit operation blocked by hook:\\nUserPromptSubmit hook callback timed out after 30000ms', level: 'warning', prevent_continuation: true, prompt_submit_outcome: block ? { kind: 'blocked', prompt_kept: false } : { kind: 'no_verdict', prompt_kept: false, no_verdict_kind: 'callback_timed_out' }, uuid: 'b' + n, session_id: sid });
    out({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: sid, total_cost_usd: 0, duration_ms: 1, duration_api_ms: 0, num_turns: 0, usage: {}, modelUsage: {}, permission_denials: [], uuid: 'r' + n });
    life('completed');
    return;
  }
  out({ ...m, session_id: sid, isReplay: true });
  out({ type: 'assistant', message: { id: 'm' + n, type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: 'On it.' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } }, parent_tool_use_id: null, session_id: sid, uuid: 'a' + n });
  out({ type: 'result', subtype: 'success', is_error: false, result: 'On it.', session_id: sid, total_cost_usd: 0, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage: {}, modelUsage: {}, permission_denials: [], uuid: 'r' + n });
  life('completed');
});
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
[ "$1" = -- ] && shift
# The real wrapper sets HOME for the child (systemd-run -E HOME=…); sudo's environment has none.
export HOME='${dir}'
# A read the runner does as the person (the compaction summary from the session file): a plain shell command.
if [ "$1" = -c ] || [ "$1" = bash ]; then exec /bin/bash "$@"; fi
echo $$ > "$L/$unit.pid"
FAKE_UNIT=$unit FAKE_LOG=$L exec '${process.execPath}' '${fake}'
`,
  { mode: 0o755 },
);
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
process.env.TASKDESK_CLAUDE = path.join(dir, 'taskdesk-as');

const person = { id: 'sam', name: 'Sam', logins: ['sam@example.com'], linuxUser: 'td-sam', admin: true, git: { name: 'sam', email: 'sam@example.com' }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' };
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person] }));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Server' }));

const store = await import('./store.ts');
const { send, isRunning, promptBlock, commandEnded, promptDropped, Inbox, PROMPT_HOOK_TIMEOUT_S } = await import('./runner.ts');
process.on('exit', () => {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
});

const until = (what: string, ok: () => boolean, ms = 10_000) =>
  pollUntil(what, ok, ms, {
    poll: 50,
    detail: () => JSON.stringify(store.listTasks().map((t) => [t.id, t.status, t.busy, store.getEvents(t.id).map((e) => e.kind)])),
  });
const newTask = () => store.createTask({ prompt: 'p', cwd: work, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
// What the fake Claude Code was given, every message of every session.
const inputs = () =>
  fs
    .readdirSync(log)
    .filter((f) => f.endsWith('.input'))
    .flatMap((f) => fs.readFileSync(path.join(log, f), 'utf8').trim().split('\n'))
    .map((l) => JSON.parse(l) as string);

test('reads Claude Code\'s drop signals', () => {
  assert.deepEqual(promptBlock({ type: 'system', subtype: 'informational', content: 'x', prompt_submit_outcome: { kind: 'no_verdict', prompt_kept: false } }), { kept: false, noVerdict: true, reason: 'x' });
  assert.equal(promptBlock({ type: 'system', subtype: 'informational', content: 'just a note' }), null);
  // A service restart: Claude Code blocks the prompt itself; Taskdesk sends it again like a hook that did not answer.
  const reconnect = 'The SDK host reconnected before its prompt hook answered, so this prompt was not submitted. Send it again.';
  assert.equal(promptBlock({ type: 'system', subtype: 'informational', content: reconnect, prompt_submit_outcome: { kind: 'blocked', prompt_kept: false } })?.noVerdict, true);
  assert.equal(commandEnded({ type: 'command_lifecycle', command_uuid: 'u1', state: 'completed' }), 'u1');
  assert.equal(commandEnded({ type: 'command_lifecycle', command_uuid: 'u1', state: 'started' }), null);
  assert.ok(PROMPT_HOOK_TIMEOUT_S >= 120, 'longer than a service restart');
});

test('a message whose hook did not answer goes in once more, and the task does not stay Working', async () => {
  const task = newTask();
  await send(task.id, 'do it and then give me the link', 'continue', 'person', undefined, { person: 'sam' });
  await until('the turn ended', () => !isRunning(task.id) && store.getEvents(task.id).some((e) => e.kind === 'assistant'));
  assert.deepEqual(
    inputs().filter((t) => t.includes('give me the link')).length,
    2,
    'dropped once, then sent again',
  );
  const t = store.getTask(task.id)!;
  assert.equal(t.busy, false);
  assert.notEqual(t.status, 'working');
  const msg = store.getEvents(task.id).find((e) => e.kind === 'user');
  assert.ok(msg?.kind === 'user' && msg.queued === false && msg.sessionId, `the message shows as read: ${JSON.stringify(msg)}`);
});

test('a message a hook blocked is left out with a note, and the turn ends', async () => {
  const task = newTask();
  await send(task.id, 'BLOCK deploy now', 'continue', 'person', undefined, { person: 'sam' });
  await until('the turn ended', () => !isRunning(task.id) && store.getTask(task.id)?.busy === false);
  assert.equal(inputs().filter((t) => t.includes('BLOCK deploy now')).length, 1, 'not sent again');
  assert.notEqual(store.getTask(task.id)?.status, 'working');
  const note = store.getEvents(task.id).find((e) => e.kind === 'status' && /did not get your last message/.test(e.text));
  assert.ok(note && note.kind === 'status' && note.text.includes('Not on Fridays'), JSON.stringify(store.getEvents(task.id)));
  const msg = store.getEvents(task.id).find((e) => e.kind === 'user');
  assert.ok(msg?.kind === 'user' && !msg.queued);
});

test('a message the interrupt of a Send now cancelled goes first in the next turn, without a note', () => {
  const task = newTask();
  const first = store.addEvent(task.id, { kind: 'user', text: 'look at what Tim wrote', by: 'person', mode: 'continue' });
  const inbox = new Inbox(task.id);
  // The session is still starting: it has the first message but has not read it. Send now on the second one
  // moved it to `late` with the note, then the interrupt made Claude Code cancel the first one.
  const uuid = inbox.push('look at what Tim wrote', [first.id], false)!;
  inbox.close();
  const note = '[Taskdesk: Sam stopped your current step to send this now. A command that was running was ended; start it again only if it is still needed. Answer this message first, then go on.]\n\n';
  inbox.late.push({ text: note + 'on Slack', evIds: ['e2'] });
  const run = { inbox, promptBlocked: null, sendNow: true } as unknown as Parameters<typeof promptDropped>[1];
  assert.equal(promptDropped(task.id, run, uuid), true);
  assert.deepEqual(inbox.late.map((p) => p.text), [note + 'look at what Tim wrote', 'on Slack'], 'oldest first, the note in front');
  assert.ok(!store.getEvents(task.id).some((e) => e.kind === 'status' && /did not get your last message/.test(e.text)), 'no "send it again" note');
  const ev = store.getEvents(task.id).find((e) => e.id === first.id);
  assert.ok(ev?.kind === 'user' && ev.queued && (ev as { sendingNow?: boolean }).sendingNow, 'shows Sending now');
});
