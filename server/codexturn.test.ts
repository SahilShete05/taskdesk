// Codex turns on the app-server (codexturn.ts): the recorded turns in fixtures/codex-appserver/ (Codex 0.177, ids and
// paths masked) played by a fake app-server, and the mapping to the SDK's events the runner reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { until } from './testuntil.ts';
import { AppServerMapper, AppServerUnavailable, appServerThread, appServerVersion, codexTransport, isPermanentCodexSteerError, sdkItem, serverRequestAnswer, versionAtLeast, type CodexTurnEvent } from './codexturn.ts';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/codex-appserver');
const FAKE = path.join(FIX, 'fake-app-server.mjs');
const recorded = (name: string) => fs.readFileSync(path.join(FIX, `${name}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

function fake(name: string, env: Record<string, string> = {}) {
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'td-cas-')), 'sent.jsonl');
  const spawned: ReturnType<typeof spawn>[] = [];
  const spawnChild = () => {
    const c = spawn(process.execPath, [FAKE, path.join(FIX, `${name}.jsonl`)], { env: { ...process.env, FAKE_LOG: log, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    spawned.push(c);
    return c;
  };
  const sent = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { spawnChild, sent, spawned };
}

async function collect(events: AsyncGenerator<CodexTurnEvent>, onEvent?: (e: CodexTurnEvent) => void) {
  const out: CodexTurnEvent[] = [];
  let error: unknown = null;
  try {
    for await (const e of events) {
      out.push(e);
      onEvent?.(e);
    }
  } catch (e) {
    error = e;
  }
  return { out, error };
}

const gone = (c: ReturnType<typeof spawn>) => c.exitCode !== null || c.signalCode !== null;
const opts = { cwd: '/work', model: 'gpt-6-luna', config: { web_search: 'live' } };

test('codexTransport: the app-server unless TASKDESK_CODEX_TRANSPORT=sdk', () => {
  assert.equal(codexTransport({}), 'appserver');
  assert.equal(codexTransport({ TASKDESK_CODEX_TRANSPORT: 'sdk' }), 'sdk');
  assert.equal(codexTransport({ TASKDESK_CODEX_TRANSPORT: 'appserver' }), 'appserver');
});

test('appServerVersion: the version in the userAgent; versionAtLeast compares it', () => {
  assert.deepEqual(appServerVersion('taskdesk/0.177.1 (Linux; x86_64)'), [0, 177, 1]);
  assert.deepEqual(appServerVersion('codex_cli_rs/0.174.0-alpha.2 (Mac OS 15.1; arm64)'), [0, 174, 0]);
  assert.equal(appServerVersion('something'), null);
  assert.equal(appServerVersion(undefined), null);
  assert.ok(versionAtLeast([0, 177, 1], [0, 174, 0]));
  assert.ok(versionAtLeast([0, 174, 0], [0, 174, 0]));
  assert.ok(!versionAtLeast([0, 173, 9], [0, 174, 0]));
  assert.ok(versionAtLeast([1, 0, 0], [0, 174, 0]));
});

test('sdkItem: the app-server items in the SDK\'s shape; its own items (the person\'s message) left out', () => {
  assert.equal(sdkItem({ type: 'userMessage', id: 'u' }), null);
  assert.deepEqual(sdkItem({ type: 'agentMessage', id: 'm', text: 'Hi', phase: 'final_answer' }), { id: 'm', type: 'agent_message', text: 'Hi', phase: 'final_answer' });
  assert.deepEqual(sdkItem({ type: 'reasoning', id: 'r', summary: ['**Plan**', 'then go'], content: [] }), { id: 'r', type: 'reasoning', text: '**Plan**\n\nthen go' });
  assert.deepEqual(sdkItem({ type: 'commandExecution', id: 'c', command: 'ls', aggregatedOutput: null, exitCode: null, status: 'inProgress' }), { id: 'c', type: 'command_execution', command: 'ls', aggregated_output: '', status: 'in_progress' });
  assert.deepEqual(sdkItem({ type: 'commandExecution', id: 'c', command: 'false', aggregatedOutput: 'x', exitCode: 1, status: 'failed' }), { id: 'c', type: 'command_execution', command: 'false', aggregated_output: 'x', exit_code: 1, status: 'failed' });
  const edit = sdkItem({ type: 'fileChange', id: 'f', status: 'completed', changes: [{ path: '/work/a.py', kind: { type: 'update', move_path: null }, diff: '@@ -1 +1 @@\n-a\n+b\n' }] }) as { type: string; status: string; changes: { path: string; kind: string }[] };
  assert.equal(edit.type, 'file_change');
  assert.equal(edit.status, 'completed');
  assert.deepEqual(edit.changes.map((c) => [c.path, c.kind]), [['/work/a.py', 'update']]);
  const mcp = sdkItem({ type: 'mcpToolCall', id: 't', server: 'taskdesk', tool: 'report_done', arguments: { summary: 'ok' }, status: 'completed', result: { content: [{ type: 'text', text: 'shown' }], structuredContent: null }, error: null }) as { type: string; server: string; tool: string; status: string; result?: { content: unknown[] } };
  assert.equal(mcp.type, 'mcp_tool_call');
  assert.deepEqual([mcp.server, mcp.tool, mcp.status], ['taskdesk', 'report_done', 'completed']);
  assert.deepEqual(mcp.result?.content, [{ type: 'text', text: 'shown' }]);
  assert.deepEqual(sdkItem({ type: 'webSearch', id: 'w', query: 'codex' }), { id: 'w', type: 'web_search', query: 'codex' });
});

test('AppServerMapper: a recorded turn becomes thread.started, turn.started, its items, text pieces and turn.completed', () => {
  const m = new AppServerMapper();
  const events = recorded('multi').flatMap((x) => m.feed(x));
  assert.equal(m.threadId, 'id-1');
  assert.equal(m.turnId, 'id-2');
  assert.equal(m.ended, 'completed');
  assert.deepEqual(events[0], { type: 'thread.started', thread_id: 'id-1' });
  assert.equal(events[1].type, 'turn.started');
  assert.equal(events.at(-1)!.type, 'turn.completed');
  const done = events.filter((e) => e.type === 'item.completed').map((e) => (e as { item: { type: string } }).item.type);
  assert.deepEqual(done, ['agent_message', 'reasoning', 'reasoning', 'agent_message', 'command_execution', 'command_execution', 'reasoning', 'command_execution', 'agent_message']);
  // The text pieces of each message add up to the message.
  const messages = events.filter((e) => e.type === 'item.completed' && e.item.type === 'agent_message') as { item: { id: string; text: string } }[];
  for (const msg of messages) {
    const pieces = events.filter((e) => e.type === 'agent_message.delta' && e.item_id === msg.item.id).map((e) => (e as { delta: string }).delta).join('');
    assert.equal(pieces, msg.item.text);
  }
});

test('AppServerMapper: other threads and turns are left out; a retry notice shows nothing; the plan is a todo list', () => {
  const m = new AppServerMapper();
  assert.deepEqual(m.feed({ id: 2, result: { thread: { id: 'T' } } }), [{ type: 'thread.started', thread_id: 'T' }]);
  m.feed({ id: 3, result: { turn: { id: 'U' } } });
  assert.deepEqual(m.feed({ method: 'item/agentMessage/delta', params: { threadId: 'sub', turnId: 'x', itemId: 'a', delta: 'no' } }), [], 'a subagent\'s thread');
  assert.deepEqual(m.feed({ method: 'item/agentMessage/delta', params: { threadId: 'T', turnId: 'old', itemId: 'a', delta: 'no' } }), [], 'another turn');
  assert.deepEqual(m.feed({ method: 'item/agentMessage/delta', params: { threadId: 'T', turnId: 'U', itemId: 'a', delta: 'yes' } }), [{ type: 'agent_message.delta', item_id: 'a', delta: 'yes' }]);
  assert.deepEqual(m.feed({ method: 'item/reasoning/summaryTextDelta', params: { threadId: 'T', turnId: 'U', itemId: 'r', delta: 'Plan' } }), [{ type: 'reasoning.delta', item_id: 'r', delta: 'Plan' }]);
  assert.deepEqual(m.feed({ method: 'error', params: { threadId: 'T', turnId: 'U', willRetry: true, error: { message: 'Reconnecting... 1/5' } } }), []);
  const plan = (status: string) => ({ method: 'turn/plan/updated', params: { threadId: 'T', turnId: 'U', plan: [{ step: 'Read', status: 'completed' }, { step: 'Fix', status }] } });
  assert.deepEqual(m.feed(plan('inProgress')), [{ type: 'item.started', item: { id: 'plan-U', type: 'todo_list', items: [{ text: 'Read', completed: true }, { text: 'Fix', completed: false }] } }]);
  assert.equal(m.feed(plan('completed'))[0].type, 'item.updated');
  const end = m.feed({ method: 'turn/completed', params: { threadId: 'T', turn: { id: 'U', status: 'completed' } } });
  assert.deepEqual(end.map((e) => e.type), ['item.completed', 'turn.completed']);
  assert.deepEqual(m.feed({ method: 'item/agentMessage/delta', params: { threadId: 'T', turnId: 'U', itemId: 'a', delta: 'late' } }), [], 'nothing after the end');
});

test('AppServerMapper: signed out, the retries show nothing and the last error fails the turn', () => {
  const m = new AppServerMapper();
  const events = recorded('signedout').flatMap((x) => m.feed(x));
  const errors = events.filter((e) => e.type === 'error') as { message: string }[];
  assert.equal(errors.length, 1, 'only the error Codex gave up on');
  assert.match(errors[0].message, /401 Unauthorized/);
  const failed = events.at(-1) as { type: string; error: { message: string } };
  assert.equal(failed.type, 'turn.failed');
  assert.match(failed.error.message, /401 Unauthorized/);
  assert.equal(m.ended, 'failed');
});

test('serverRequestAnswer: a request from the app-server is refused, never left waiting; anything else needs no answer', () => {
  assert.deepEqual(serverRequestAnswer({ id: 7, method: 'item/commandExecution/requestApproval', params: {} }), { id: 7, error: { code: -32601, message: 'Taskdesk does not answer item/commandExecution/requestApproval here.' } });
  assert.equal(serverRequestAnswer({ method: 'turn/started', params: {} }), null);
  assert.equal(serverRequestAnswer({ id: 7, result: {} }), null);
});

test('appServerThread: a whole recorded turn, with the requests Taskdesk sends; the process ends with the turn', async () => {
  const f = fake('multi');
  const thread = appServerThread(f.spawnChild, opts);
  const { out, error } = await collect((await thread.runStreamed('Fix calc.py')).events);
  assert.equal(error, null);
  assert.equal(out[0].type, 'thread.started');
  assert.equal(out.at(-1)!.type, 'turn.completed');
  assert.ok(thread.started);
  assert.ok(thread.lines > 100, 'the handled output lines are counted (the relay skips them on reattach)');
  const sent = f.sent();
  assert.deepEqual(sent.filter((m) => m.method).map((m) => m.method), ['initialize', 'initialized', 'thread/start', 'turn/start']);
  const init = sent[0].params;
  assert.equal(init.capabilities.experimentalApi, false);
  assert.ok(init.capabilities.optOutNotificationMethods.includes('item/commandExecution/outputDelta'), 'no output pieces of commands');
  const start = sent.find((m) => m.method === 'thread/start').params;
  assert.deepEqual([start.cwd, start.model, start.approvalPolicy, start.sandbox], ['/work', 'gpt-6-luna', 'never', 'danger-full-access']);
  assert.deepEqual(start.config, { web_search: 'live' });
  assert.deepEqual(sent.find((m) => m.method === 'turn/start').params, { threadId: 'id-1', input: [{ type: 'text', text: 'Fix calc.py', text_elements: [] }] });
  await until('the app-server ended with the turn', () => gone(f.spawned[0]), 5000);
});

test('appServerThread: a task\'s session resumes its thread', async () => {
  const f = fake('resume');
  const { out, error } = await collect((await appServerThread(f.spawnChild, { ...opts, threadId: 'id-1' }).runStreamed('And now?')).events);
  assert.equal(error, null);
  const resume = f.sent().find((m) => m.method === 'thread/resume');
  assert.equal(resume.params.threadId, 'id-1');
  assert.equal(resume.params.excludeTurns, true);
  assert.ok(!f.sent().some((m) => m.method === 'thread/start'));
  assert.equal((out.find((e) => e.type === 'item.completed') as { item: { text: string } }).item.text, '5');
});

test('appServerThread: Stop interrupts the turn and ends the process', async () => {
  const f = fake('interrupt');
  const ac = new AbortController();
  const { out, error } = await collect((await appServerThread(f.spawnChild, opts).runStreamed('sleep', { signal: ac.signal })).events, (e) => {
    if (e.type === 'item.started' && e.item.type === 'command_execution') ac.abort();
  });
  assert.match(String((error as Error)?.message), /aborted/);
  assert.ok(out.some((e) => e.type === 'item.started'));
  const interrupt = f.sent().find((m) => m.method === 'turn/interrupt');
  assert.deepEqual(interrupt.params, { threadId: 'id-1', turnId: 'id-2' });
  await until('the app-server ended after the stop', () => gone(f.spawned[0]), 5000);
});

test('appServerThread: Stop before the turn started sends no turn', async () => {
  const f = fake('plain');
  const ac = new AbortController();
  ac.abort();
  const { error } = await collect((await appServerThread(f.spawnChild, opts).runStreamed('hi', { signal: ac.signal })).events);
  assert.match(String((error as Error)?.message), /aborted/);
  assert.ok(!f.sent().some((m) => m.method === 'turn/start'));
});

test('appServerThread: a failed turn ends like exec (exit 1) after its reason came as events', async () => {
  const f = fake('signedout');
  const { out, error } = await collect((await appServerThread(f.spawnChild, opts).runStreamed('Say hi.')).events);
  assert.equal(out.at(-1)!.type, 'turn.failed');
  assert.match(String((error as Error)?.message), /^Codex Exec exited with code 1/);
  assert.ok(!(error instanceof AppServerUnavailable), 'the turn\'s failure, not a reason to run it through exec');
});

test('appServerThread: a process that dies in the turn fails it with its stderr', async () => {
  const f = fake('plain', { FAKE_EXIT: '3' });
  const thread = appServerThread(f.spawnChild, opts);
  const { error } = await collect((await thread.runStreamed('hi')).events);
  assert.ok(thread.started);
  assert.ok(!(error instanceof AppServerUnavailable));
  assert.match(String((error as Error)?.message), /^Codex Exec exited with code 3: fake: the turn broke/);
});

test('appServerThread: a request from the app-server gets a refusal', async () => {
  const f = fake('plain', { FAKE_ASK: 'item/commandExecution/requestApproval' });
  const { error } = await collect((await appServerThread(f.spawnChild, opts).runStreamed('hi')).events);
  assert.equal(error, null);
  const answer = f.sent().find((m) => m.id === 'ask-1');
  assert.equal(answer?.error?.code, -32601);
});

test('appServerThread: no app-server, an old one or one that cannot start is AppServerUnavailable before the turn', async () => {
  const missing = appServerThread(() => spawn('/nonexistent/codex', ['app-server'], { stdio: ['pipe', 'pipe', 'pipe'] }), opts);
  const a = await collect((await missing.runStreamed('hi')).events);
  assert.ok(a.error instanceof AppServerUnavailable, String(a.error));
  assert.ok(!missing.started);

  const f = fake('plain', { FAKE_UA: 'taskdesk/0.120.0 (Linux; x86_64)' });
  const old = appServerThread(f.spawnChild, opts);
  const b = await collect((await old.runStreamed('hi')).events);
  assert.ok(b.error instanceof AppServerUnavailable);
  assert.match((b.error as Error).message, /0\.120\.0 is older than 0\.174\.0/);
  assert.ok(!f.sent().some((m) => m.method === 'thread/start'));

  // exec without app-server: an unknown subcommand ends at once.
  const exits = appServerThread(() => spawn(process.execPath, ['-e', 'process.stderr.write("error: unrecognized subcommand"); process.exit(2)'], { stdio: ['pipe', 'pipe', 'pipe'] }), opts);
  const c = await collect((await exits.runStreamed('hi')).events);
  assert.ok(c.error instanceof AppServerUnavailable);
  assert.match((c.error as Error).message, /unrecognized subcommand/);
});

const HOOKS = { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'node /opt/kit/hooks/engine-guard.mjs --level 2', timeout: 600 }] }] };

test('appServerThread: Taskdesk\'s hooks and the folder\'s are trusted by hash, and the thread must list them as trusted', async () => {
  const f = fake('plain', { FAKE_HOOKS: 'trust' });
  const { error } = await collect((await appServerThread(f.spawnChild, { ...opts, config: { hooks: HOOKS } }).runStreamed('hi')).events);
  assert.equal(error, null);
  const sent = f.sent();
  assert.deepEqual(sent.filter((m) => m.method === 'hooks/list').map((m) => Object.keys(m.params)), [['cwds'], ['threadId']]);
  const state = sent.find((m) => m.method === 'thread/start').params.config.hooks.state;
  assert.deepEqual(state, {
    '/repo/.codex/hooks.json:pre_tool_use:0:0': { trusted_hash: 'sha256:repo' },
    '/<session-flags>/config.toml:pre_tool_use:0:0': { trusted_hash: 'sha256:be07eb43147f357362eb032a28208b95cfd28cdbe3235e44911ddd72c4d71f1a' },
  });

  const g = fake('plain', { FAKE_HOOKS: 'ignore' });
  const untrusted = appServerThread(g.spawnChild, { ...opts, config: { hooks: HOOKS } });
  const r = await collect((await untrusted.runStreamed('hi')).events);
  assert.ok(r.error instanceof AppServerUnavailable, 'a turn without Taskdesk\'s hooks runs through exec instead');
  assert.ok(!g.sent().some((m) => m.method === 'turn/start'));
});

test('isPermanentCodexSteerError distinguishes permanent vs transient steer rejections', () => {
  assert.equal(isPermanentCodexSteerError(-32601, 'Method not found'), true);
  assert.equal(isPermanentCodexSteerError(-32000, 'ActiveTurnNotSteerable: compact turn'), true);
  assert.equal(isPermanentCodexSteerError(-32000, 'NoActiveTurn'), false);
  assert.equal(isPermanentCodexSteerError(-32000, 'ExpectedTurnMismatch'), false);
});

test('appServerThread: turn/steer injects into an active turn and nextTurn reuses the same process', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-cas-steer-'));
  const script = path.join(dir, 'server.mjs');
  const sentLog = path.join(dir, 'sent.jsonl');
  fs.writeFileSync(
    script,
    `import fs from 'node:fs';
import readline from 'node:readline';
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
let turnNum = 0;
let activeTurn = null;
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  fs.appendFileSync(${JSON.stringify(sentLog)}, line + '\\n');
  if (m.method === 'initialize') {
    out({ id: m.id, result: { userAgent: 'codex_cli_rs/0.177.1 (Linux; x86_64)' } });
  } else if (m.method === 'thread/start') {
    out({ id: m.id, result: { thread: { id: 'thr-1' } } });
  } else if (m.method === 'turn/start') {
    turnNum++;
    activeTurn = 'turn-' + turnNum;
    out({ id: m.id, result: { turn: { id: activeTurn } } });
    out({ method: 'turn/started', params: { threadId: 'thr-1', turn: { id: activeTurn } } });
    if (turnNum === 1) {
      // Wait for turn/steer before completing turn 1.
      out({ method: 'item/started', params: { threadId: 'thr-1', turnId: activeTurn, item: { id: 'cmd-1', type: 'commandExecution', command: 'echo hi', status: 'inProgress' } } });
    } else {
      out({ method: 'item/completed', params: { threadId: 'thr-1', turnId: activeTurn, item: { id: 'msg-2', type: 'agentMessage', text: 'Reused turn 2', phase: 'final_answer' } } });
      out({ method: 'turn/completed', params: { threadId: 'thr-1', turn: { id: activeTurn, status: 'completed' } } });
    }
  } else if (m.method === 'turn/steer') {
    if (m.params.expectedTurnId !== activeTurn) {
      out({ id: m.id, error: { code: -32000, message: 'ExpectedTurnMismatch' } });
      return;
    }
    out({ id: m.id, result: { turnId: activeTurn } });
    out({ method: 'item/completed', params: { threadId: 'thr-1', turnId: activeTurn, item: { id: 'cmd-1', type: 'commandExecution', command: 'echo hi', aggregatedOutput: 'hi', exitCode: 0, status: 'completed' } } });
    out({ method: 'item/completed', params: { threadId: 'thr-1', turnId: activeTurn, item: { id: 'msg-1', type: 'agentMessage', text: 'Steered: ' + m.params.input[0].text, phase: 'final_answer' } } });
    out({ method: 'turn/completed', params: { threadId: 'thr-1', turn: { id: activeTurn, status: 'completed' } } });
  }
});
process.stdin.on('end', () => process.exit(0));
`,
  );
  let spawns = 0;
  let followUps = 1;
  let steerRes: unknown = null;
  const thread = appServerThread(
    () => {
      spawns++;
      return spawn(process.execPath, [script], { stdio: ['pipe', 'pipe', 'pipe'] });
    },
    {
      ...opts,
      nextTurn: async () => (followUps-- > 0 ? { input: 'follow-up turn' } : null),
    },
  );
  const { out, error } = await collect((await thread.runStreamed('first turn')).events, (e) => {
    if (e.type === 'item.started' && e.item.type === 'command_execution') {
      void thread.steer('nudge mid-turn', 'ev-steer-1').then((r) => (steerRes = r));
    }
  });
  assert.equal(error, null);
  assert.equal(spawns, 1, 'reused the single app-server process for turn 2');
  assert.deepEqual(steerRes, { ok: true, turnId: 'turn-1' });
  const texts = out.filter((e) => e.type === 'item.completed' && e.item.type === 'agent_message').map((e) => (e as { item: { text: string } }).item.text);
  assert.deepEqual(texts, ['Steered: nudge mid-turn', 'Reused turn 2']);
  const sent = fs.readFileSync(sentLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const steerReq = sent.find((m: { method?: string }) => m.method === 'turn/steer');
  assert.equal(steerReq.params.expectedTurnId, 'turn-1');
  assert.equal(steerReq.params.clientUserMessageId, 'ev-steer-1');
  assert.equal(sent.filter((m: { method?: string }) => m.method === 'turn/start').length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AppServerMapper replays consecutive turns on the same thread cleanly', () => {
  const m = new AppServerMapper();
  m.feed({ id: 1, result: { thread: { id: 't1' } } });
  m.feed({ id: 2, result: { turn: { id: 'u1' } } });
  m.feed({ method: 'turn/started', params: { threadId: 't1', turn: { id: 'u1' } } });
  m.feed({ method: 'turn/completed', params: { threadId: 't1', turn: { id: 'u1', status: 'completed' } } });
  assert.equal(m.ended, 'completed');
  const nextStart = m.feed({ method: 'turn/started', params: { threadId: 't1', turn: { id: 'u2' } } });
  assert.deepEqual(nextStart, [{ type: 'turn.started' }]);
  assert.equal(m.turnId, 'u2');
  assert.equal(m.ended, null);
  const userStart = m.feed({ method: 'item/started', params: { threadId: 't1', turnId: 'u2', item: { id: 'steer-uuid-1', type: 'userMessage' } } });
  assert.deepEqual(userStart, [{ type: 'user_message.started', id: 'steer-uuid-1' }]);
  const done = m.feed({ method: 'turn/completed', params: { threadId: 't1', turn: { id: 'u2', status: 'completed' } } });
  assert.equal(done[0].type, 'turn.completed');
  assert.equal(m.ended, 'completed');
});
