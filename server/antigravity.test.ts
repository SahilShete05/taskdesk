// antigravity.ts: the ACP client against a fake `agy acp` (a node script), the update → chat event mapping with the
// message shapes agy 1.5 sends, the permission answer, `agy models` parsing, and the stdio → HTTP bridge for the
// taskdesk MCP server against a fake Taskdesk endpoint.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { until } from './testuntil.ts';
import { Acp, BRIDGE, Updates, agySupportsSteer, isAcpSteerDeclined, allowPermission, guardedPermission, isReadOnlyPermission, permissionCall, readOnlyPermission, rejectPermission, bridgeServer, parseModels, parseUsage, toolEvent, type AcpPromptResult, type ToolEv } from './antigravity.ts';

test('parseModels reads the id and label lines of agy models', () => {
  const out = 'Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\ngemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)\n';
  assert.deepEqual(parseModels(out), [
    { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
    { id: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen (Low)' },
  ]);
  assert.deepEqual(parseModels('Error: Please sign in to view available models.'), []);
});

test('allowPermission picks allow_always, then allow_once, and cancels without options', () => {
  assert.deepEqual(allowPermission({ options: [{ optionId: 'no', kind: 'reject_once' }, { optionId: 'once', kind: 'allow_once' }, { optionId: 'always', kind: 'allow_always' }] }), { outcome: { outcome: 'selected', optionId: 'always' } });
  assert.deepEqual(allowPermission({ options: [{ optionId: 'once', kind: 'allow_once' }] }), { outcome: { outcome: 'selected', optionId: 'once' } });
  assert.deepEqual(allowPermission({}), { outcome: { outcome: 'cancelled' } });
});

test('rejectPermission never allows: reject_once, then reject_always, else cancelled', () => {
  const both = [{ optionId: 'yes', kind: 'allow_always' }, { optionId: 'no-always', kind: 'reject_always' }, { optionId: 'no', kind: 'reject_once' }];
  assert.deepEqual(rejectPermission({ options: both }), { outcome: { outcome: 'selected', optionId: 'no' } });
  assert.deepEqual(rejectPermission({ options: both.slice(0, 2) }), { outcome: { outcome: 'selected', optionId: 'no-always' } });
  assert.deepEqual(rejectPermission({ options: [{ optionId: 'yes', kind: 'allow_once' }] }), { outcome: { outcome: 'cancelled' } });
  assert.deepEqual(rejectPermission({}), { outcome: { outcome: 'cancelled' } });
});

test('readOnlyPermission allows local file reads/searches only when readFiles is true, and rejects writes/commands/MCP', () => {
  const opts = [{ optionId: 'once', kind: 'allow_once' }, { optionId: 'always', kind: 'allow_always' }, { optionId: 'no', kind: 'reject_once' }];
  const readReq = { toolCall: { name: 'read_file', kind: 'read', rawInput: { Path: '/srv/taskdesk/data/uploads/img.png' } }, options: opts };
  const grepReq = { toolCall: { _meta: { 'x.ai/tool': { name: 'grep', namespace: 'grok_build' } }, kind: 'search' }, options: opts };
  const bashReq = { toolCall: { name: 'run_command', kind: 'execute', rawInput: { CommandLine: 'ls' } }, options: opts };
  const writeReq = { toolCall: { name: 'write_file', kind: 'edit', rawInput: { Path: '/tmp/x' } }, options: opts };
  const mcpReq = { toolCall: { name: 'mcp_github_get_me', kind: 'read' }, options: opts };

  assert.equal(isReadOnlyPermission(readReq), true);
  assert.equal(isReadOnlyPermission(grepReq), true);
  assert.equal(isReadOnlyPermission(bashReq), false);
  assert.equal(isReadOnlyPermission(writeReq), false);
  assert.equal(isReadOnlyPermission(mcpReq), false);

  assert.deepEqual(readOnlyPermission(readReq, true), { allowed: true, response: { outcome: { outcome: 'selected', optionId: 'once' } } });
  assert.deepEqual(readOnlyPermission(readReq, false), { allowed: false, response: { outcome: { outcome: 'selected', optionId: 'no' } } });
  assert.deepEqual(readOnlyPermission(bashReq, true), { allowed: false, response: { outcome: { outcome: 'selected', optionId: 'no' } } });
  assert.deepEqual(readOnlyPermission(writeReq, true), { allowed: false, response: { outcome: { outcome: 'selected', optionId: 'no' } } });
  assert.deepEqual(readOnlyPermission(mcpReq, true), { allowed: false, response: { outcome: { outcome: 'selected', optionId: 'no' } } });
});

test('toolEvent maps shell, edits, the plan and MCP tools; the taskdesk tools are skipped', () => {
  const shell = toolEvent({ sessionUpdate: 'tool_call_update', toolCallId: 'a', name: 'run_command', kind: 'execute', status: 'completed', title: 'echo hi', rawInput: { CommandLine: 'echo hi', toolSummary: 'Echo' }, rawOutput: { output: 'hi\n', exit_code: 0 } });
  assert.equal(shell?.name, 'Bash');
  assert.equal(shell?.summary, 'echo hi');
  assert.equal(shell?.result, 'hi\n');
  assert.equal(shell?.isError, false);
  const failed = toolEvent({ name: 'run_command', kind: 'execute', status: 'completed', rawInput: { CommandLine: 'false' }, rawOutput: { output: '', exit_code: 1 } });
  assert.equal(failed?.isError, true);
  const running = toolEvent({ name: 'run_command', kind: 'execute', status: 'in_progress', rawInput: { CommandLine: 'sleep 1' } });
  assert.equal(running?.result, undefined);

  const write = toolEvent({ name: 'write_file', kind: 'edit', status: 'completed', rawInput: { Path: '/w/notes.md', Content: 'x\n' }, content: [{ type: 'diff', path: '/w/notes.md', newText: 'x\n' }] });
  assert.equal(write?.name, 'Write');
  assert.equal(write?.file, '/w/notes.md');
  const edit = toolEvent({ name: 'edit_file', kind: 'edit', status: 'in_progress', locations: [{ path: '/w/a.ts' }], rawInput: { Target: 'x', Replacement: 'y' } });
  assert.equal(edit?.name, 'Edit');
  assert.equal(edit?.file, '/w/a.ts');

  const plan = toolEvent({ name: 'update_steps', kind: 'other', status: 'in_progress', rawInput: { steps: [{ status: 'done', title: 'A' }, { status: 'in_progress', title: 'B' }, { status: 'pending', title: 'C' }] } });
  assert.equal(plan?.name, 'TodoWrite');
  assert.equal(plan?.summary, '1/3 done');
  assert.deepEqual(JSON.parse(plan!.input).todos.map((t: { status: string }) => t.status), ['completed', 'in_progress', 'pending']);

  assert.equal(toolEvent({ name: 'mcp_taskdesk_ask_user', status: 'in_progress', rawInput: { question: '?' } }), null);
  assert.equal(toolEvent({ name: 'mcp_linear_list_issues', status: 'in_progress', rawInput: { query: 'x' } })?.name, 'mcp__linear__list_issues');
});

test('toolEvent: Grok Build todo_write is left to the plan, search_tool is short, use_tool reads the MCP tool', () => {
  const meta = (name: string) => ({ _meta: { 'x.ai/tool': { name, namespace: 'grok_build' } } });
  assert.equal(toolEvent({ ...meta('todo_write'), status: 'completed', rawInput: { todos: [{ id: '1', content: 'A', status: 'pending' }], merge: false } }), null);
  const big = JSON.stringify({ tools: [{ tool_name: 'taskdesk__report_done', description: 'x'.repeat(5000) }, { tool_name: 'linear__list_issues', description: 'y' }] });
  const search = toolEvent({ ...meta('search_tool'), status: 'completed', rawInput: { variant: 'SearchTool', query: 'taskdesk report_done', limit: 3 }, content: [{ type: 'content', content: { type: 'text', text: big } }] });
  assert.equal(search?.name, 'ToolSearch');
  assert.equal(search?.summary, 'taskdesk report_done');
  assert.equal(search?.result, 'taskdesk__report_done\nlinear__list_issues');
  assert.equal(toolEvent({ ...meta('use_tool'), status: 'in_progress', rawInput: { variant: 'UseTool', tool_name: 'taskdesk__report_done', tool_input: { summary: 'x' } } }), null);
  const use = toolEvent({ ...meta('use_tool'), status: 'in_progress', rawInput: { variant: 'UseTool', tool_name: 'linear__list_issues', tool_input: { query: 'grok' } } });
  assert.equal(use?.name, 'mcp__linear__list_issues');
  assert.match(String(use?.input), /"query": "grok"/);
  const read = toolEvent({ ...meta('read_file'), status: 'completed', rawInput: { variant: 'ReadFile', target_file: '/w/a.txt' }, content: [{ type: 'content', content: { type: 'text', text: '1→hello' } }] });
  assert.equal(read?.name, 'Read');
  assert.equal(read?.file, '/w/a.txt');
  assert.equal(toolEvent({ ...meta('grep'), status: 'in_progress', rawInput: { variant: 'Grep', pattern: 'bye', path: '/w' } })?.summary, 'bye');
  // Without Grok's namespace the names keep their old meaning.
  assert.equal(toolEvent({ name: 'todo_write', status: 'completed', rawInput: {} })?.name, 'todo_write');
});

test('Updates: text collects into one message per step, tools and context go to the sink', () => {
  const seen: string[] = [];
  const tools: [string, ToolEv, boolean][] = [];
  const context: [number, number][] = [];
  const u = new Updates({ text: (t) => seen.push(t), tool: (id, ev, done) => tools.push([id, ev, done]), context: (used, capacity) => context.push([used, capacity]) });
  u.on({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Looking ' } });
  u.on({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'now.' } });
  u.on({ sessionUpdate: 'tool_call', toolCallId: 't1', name: 'run_command', kind: 'execute', status: 'in_progress', rawInput: { CommandLine: 'ls' } });
  u.on({ sessionUpdate: 'tool_call_update', toolCallId: 't1', name: 'run_command', kind: 'execute', status: 'completed', rawInput: { CommandLine: 'ls' }, rawOutput: { output: 'a', exit_code: 0 } });
  u.on({ sessionUpdate: 'tool_call', toolCallId: 't2', name: 'mcp_taskdesk_report_done', status: 'in_progress', rawInput: {} });
  u.on({ sessionUpdate: 'usage_update', used: 1234, size: 1048576 });
  u.on({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done.' } });
  u.flush();
  assert.deepEqual(seen, ['Looking now.', 'Done.']);
  assert.equal(u.last, 'Done.');
  assert.deepEqual(tools.map(([id, , done]) => [id, done]), [['t1', false], ['t1', true]]);
  assert.deepEqual(context, [[1234, 1048576]]);
  u.on({ sessionUpdate: 'usage_update', used: 0, size: 1048576 });
  u.on({ sessionUpdate: 'usage_update', used: 10, size: 0 });
  assert.deepEqual(context, [[1234, 1048576], [0, 1048576]]);
});

/** A fake `agy acp`: answers initialize, session/new, session/prompt (with updates and a permission request first). */
const FAKE_AGENT = `
const rl=require('node:readline').createInterface({input:process.stdin});
const out=(o)=>process.stdout.write(JSON.stringify(o)+'\\n');
let promptId=null;
console.log('a log line that is not JSON');
rl.on('line',(l)=>{const m=JSON.parse(l);
  if(m.method==='initialize')out({jsonrpc:'2.0',id:m.id,result:{protocolVersion:1}});
  else if(m.method==='session/new')out({jsonrpc:'2.0',id:m.id,result:{sessionId:'s1',mcp:m.params.mcpServers.length}});
  else if(m.method==='session/prompt'){promptId=m.id;
    out({jsonrpc:'2.0',method:'session/update',params:{sessionId:'s1',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'echo:'+m.params.prompt[0].text}}}});
    out({jsonrpc:'2.0',id:900,method:'session/request_permission',params:{options:[{optionId:'ok',kind:'allow_once'}]}});}
  else if(m.id===900){out({jsonrpc:'2.0',method:'session/update',params:{sessionId:'s1',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:' perm='+m.result.outcome.optionId}}}});
    out({jsonrpc:'2.0',id:promptId,result:{stopReason:'end_turn',usage:{totalTokens:42}}});}
  else if(m.method==='session/cancel'){out({jsonrpc:'2.0',id:promptId,result:{stopReason:'cancelled'}});}
  else if(m.method==='boom')out({jsonrpc:'2.0',id:m.id,error:{code:-32000,message:'no such thing'}});
  else if(m.method==='die')process.exit(3);
});`;

test('Acp: requests, updates, agent requests, errors and the exit of the agent', async () => {
  const child = spawn(process.execPath, ['-e', FAKE_AGENT], { stdio: ['pipe', 'pipe', 'pipe'] });
  let text = '';
  const acp = new Acp(
    child,
    (u) => {
      if (u.sessionUpdate === 'agent_message_chunk') text += (u.content as { text: string }).text;
    },
    (method, params) => (method === 'session/request_permission' ? allowPermission(params) : null),
  );
  assert.deepEqual(await acp.request('initialize', { protocolVersion: 1 }), { protocolVersion: 1 });
  const s = await acp.request<{ sessionId: string; mcp: number }>('session/new', { cwd: '/', mcpServers: [bridgeServer(process.execPath, 'http://127.0.0.1:1/mcp/x', null)] });
  assert.equal(s.sessionId, 's1');
  assert.equal(s.mcp, 1);
  const r = await acp.request<AcpPromptResult>('session/prompt', { sessionId: 's1', prompt: [{ type: 'text', text: 'hi' }] });
  assert.equal(r.stopReason, 'end_turn');
  assert.equal(r.usage?.totalTokens, 42);
  assert.equal(text, 'echo:hi perm=ok');
  await assert.rejects(acp.request('boom', {}), /no such thing/);
  await assert.rejects(acp.request('die', {}), /Antigravity ended \(exit 3\)/);
  await assert.rejects(acp.request('initialize', {}), /Antigravity ended/);
});

test('the bridge forwards MCP lines to the Taskdesk endpoint with the token, and answers errors itself', async () => {
  const seen: { headers: http.IncomingHttpHeaders; body: string }[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ headers: req.headers, body });
      const m = JSON.parse(body);
      if (m.id === undefined) return void res.writeHead(202).end();
      if (m.method === 'fail') return void res.writeHead(403).end('{"error":"Forbidden"}');
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'ask_user' }], echo: m.method } }, null, 2));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  const def = bridgeServer(process.execPath, `http://127.0.0.1:${port}/mcp/task1`, 'tok-1');
  assert.deepEqual(def.env, [{ name: 'TASKDESK_MCP_TOKEN', value: 'tok-1' }]);
  assert.equal(def.args[1], BRIDGE);
  const child = spawn(def.command, def.args, { env: { ...process.env, TASKDESK_MCP_TOKEN: 'tok-1' }, stdio: ['pipe', 'pipe', 'inherit'] });
  const lines: Record<string, unknown>[] = [];
  let buf = '';
  child.stdout!.on('data', (d) => {
    buf += d;
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      lines.push(JSON.parse(buf.slice(0, i)));
      buf = buf.slice(i + 1);
    }
  });
  child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })}\n`);
  child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'fail' })}\n`);
  child.stdin!.end();
  const code = await new Promise((r) => child.on('exit', r));
  server.close();
  assert.equal(code, 0);
  assert.equal(seen.length, 3);
  for (const s of seen) {
    assert.equal(s.headers['x-taskdesk'], '1');
    assert.equal(s.headers['x-taskdesk-token'], 'tok-1');
    assert.equal(s.headers.host, `127.0.0.1:${port}`);
  }
  const byId = Object.fromEntries(lines.map((l) => [String(l.id), l]));
  assert.equal((byId['1'].result as { echo: string }).echo, 'tools/list');
  assert.match((byId['2'].error as { message: string }).message, /Taskdesk: HTTP 403/);
  assert.equal(lines.length, 2);
});

test('the bridge answers an interrupted response once without replaying the tool call', async (t) => {
  const seen: (number | undefined)[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const m = JSON.parse(body);
      seen.push(m.id);
      if (m.method === 'broken') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.write('{"jsonrpc":"2.0","result":', () => setImmediate(() => res.destroy()));
      } else {
        res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { ok: true } }));
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const port = (server.address() as { port: number }).port;
  const def = bridgeServer(process.execPath, `http://127.0.0.1:${port}/mcp/task1`, null);
  const child = spawn(def.command, def.args, { stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => child.kill());
  const exited = new Promise((r) => child.once('exit', r));
  let out = '';
  child.stdout.setEncoding('utf8').on('data', (d) => (out += d));
  child.stdin.write('{"jsonrpc":"2.0","id":0,"method":"broken"}\n');
  await until('an error for the interrupted response', () => out.includes('\n'), 3000);
  assert.deepEqual(JSON.parse(out), { jsonrpc: '2.0', id: 0, error: { code: -32000, message: 'Taskdesk: aborted' } });
  child.stdin.write('{"jsonrpc":"2.0","method":"broken"}\n');
  child.stdin.end('{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n');
  assert.equal(await exited, 0);
  const lines = out.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(lines.length, 2, 'one error, one success, and no notification answer');
  assert.deepEqual(lines[1], { jsonrpc: '2.0', id: 2, result: { ok: true } });
  assert.deepEqual(seen, [0, undefined, 2], 'a partial response must never replay a tool');
});

test('parseUsage turns agy /usage into used windows; a window that has not started has no reset time', () => {
  const out = 'Gemini Models\tWeekly Limit Remaining\t99%\t2026-12-11T22:49:16Z\nGemini Models\tFive Hour Limit Remaining\t70%\t2026-12-05T03:49:16Z\nClaude and GPT models\tFive Hour Limit Remaining\t100%\t1970-01-01T00:00:00Z\nsomething else\n';
  assert.deepEqual(parseUsage(out), [
    { group: 'Gemini', window: 'week', pct: 1, resetsAt: Date.parse('2026-12-11T22:49:16Z') },
    { group: 'Gemini', window: '5h', pct: 30, resetsAt: Date.parse('2026-12-05T03:49:16Z') },
    { group: 'Claude and GPT', window: '5h', pct: 0, resetsAt: null },
  ]);
  assert.deepEqual(parseUsage('Please sign in'), []);
});

test('Antigravity shows only Google models and the Gemini limits', async () => {
  const { googleModels, googleUsage, parseModels, parseUsage } = await import('./antigravity.ts');
  const models = googleModels(parseModels('gemini-4-neon-high\tGemini 4 Neon (High)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\ngemini-pro-orchestrator\tOrchestrator (Carbon)\n'));
  assert.deepEqual(models.map((m) => m.id), ['gemini-4-neon-high', 'gemini-pro-orchestrator']);
  const usage = googleUsage(parseUsage('Gemini Models\tFive Hour Limit Remaining\t35%\t2026-12-05T15:50:54Z\nClaude and GPT models\tFive Hour Limit Remaining\t0%\t2026-12-05T15:43:30Z\n'));
  assert.deepEqual(usage.map((u) => [u.group, u.pct]), [['Gemini', 65]]);
});

test('Acp.adopt: a reattach waits for the answer to the prompt an earlier client sent; new ids come after it', async () => {
  const { PassThrough } = await import('node:stream');
  const { EventEmitter } = await import('node:events');
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: null });
  const sent: string[] = [];
  child.stdin.on('data', (d: Buffer) => sent.push(d.toString()));
  const acp = new Acp(child, () => {});
  const prompt = acp.adopt<AcpPromptResult>(5, 6);
  void acp.request('session/cancel', {}).catch(() => {});
  assert.equal(JSON.parse(sent[0]).id, 7);
  child.emit('stderr', 'warn from the relay');
  assert.match(acp.stderr, /warn from the relay/);
  child.stdout.write('{"jsonrpc":"2.0","id":5,"result":{"stopReason":"end_turn","usage":{"totalTokens":42}}}\n');
  assert.deepEqual(await prompt, { stopReason: 'end_turn', usage: { totalTokens: 42 } });
  const u = new Updates({ text: () => {}, tool: () => {}, context: () => {} });
  u.on({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'world' } });
  u.restore('hello ');
  assert.equal(u.held, 'hello world');
});

test('the bridge waits for Taskdesk while it restarts: a refused connection and a 503 are tried again', async () => {
  // A free port with nothing on it yet.
  const probe = http.createServer();
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', () => r()));
  const port = (probe.address() as { port: number }).port;
  await new Promise((r) => probe.close(r));
  const def = bridgeServer(process.execPath, `http://127.0.0.1:${port}/mcp/task1`, null);
  const child = spawn(def.command, def.args, { stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '';
  child.stdout!.on('data', (d) => (out += d));
  child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })}\n`);
  child.stdin!.end();
  // Taskdesk comes back after 1.5 s, answers 503 once, then the call.
  await new Promise((r) => setTimeout(r, 1500));
  let calls = 0;
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (++calls === 1) return void res.writeHead(503).end();
      res.writeHead(200).end('{"jsonrpc":"2.0","id":1,"result":{"ok":true}}');
    });
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', () => r()));
  const code = await new Promise((r) => child.on('exit', r));
  server.close();
  assert.equal(code, 0);
  assert.equal(calls, 2);
  assert.deepEqual(JSON.parse(out), { jsonrpc: '2.0', id: 1, result: { ok: true } });
});

test('Grok Build: a command moved to the background keeps its Bash row (empty input and new _meta do not wipe it)', () => {
  const tools: [string, ToolEv, boolean][] = [];
  const u = new Updates({ text: () => {}, tool: (id, ev, done) => tools.push([id, ev, done]), context: () => {} });
  const meta = (name: string) => ({ 'x.ai/tool': { version: 1, name, kind: 'execute', namespace: 'grok_build' } });
  u.on({ sessionUpdate: 'tool_call', toolCallId: 'b1', title: 'run_terminal_command', rawInput: { command: 'sleep 75; date', description: 'Sleep' }, _meta: meta('run_terminal_command') });
  u.on({ sessionUpdate: 'tool_call_update', toolCallId: 'b1', kind: 'execute', title: 'Execute `sleep 75; date`', rawInput: { variant: 'Bash', command: 'sleep 75; date' } });
  u.on({ sessionUpdate: 'tool_call_update', toolCallId: 'b1', kind: 'other', title: '[bg] sleep 75; date (call-f92)', rawInput: {}, _meta: { 'x.ai/background': true }, status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'moved to the background' } }] });
  const [, ev] = tools.filter((t) => t[0] === 'b1').at(-1)!;
  assert.equal(ev.name, 'Bash');
  assert.equal(ev.summary, 'sleep 75; date');
  assert.match(ev.result ?? '', /background/);
});

test('Grok Build: partial tool updates keep the name and input of the row (a real sequence)', () => {
  const tools: [string, ToolEv, boolean][] = [];
  const u = new Updates({ text: () => {}, tool: (id, ev, done) => tools.push([id, ev, done]), context: () => {} });
  const meta = (name: string) => ({ 'x.ai/tool': { version: 1, name, kind: 'execute', namespace: 'grok_build' } });
  u.on({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'run_terminal_command', rawInput: { command: 'cat a.txt', description: 'Print a.txt' }, _meta: meta('run_terminal_command') });
  u.on({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', kind: 'execute', title: 'Execute `cat a.txt`', rawInput: { variant: 'Bash', command: 'cat a.txt' } });
  u.on({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'in_progress', content: [{ type: 'content', content: { type: 'text', text: 'hello\n' } }], rawOutput: { type: 'Bash', output: [104, 105], exit_code: 0 } });
  u.on({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'hello\n' } }], rawOutput: { type: 'Bash', output: [104, 105], exit_code: 0 } });
  // An edit: the file only in rawInput.file_path and locations.
  u.on({ sessionUpdate: 'tool_call', toolCallId: 'c2', title: 'search_replace', rawInput: { file_path: '/w/a.txt', old_string: 'hello', new_string: 'bye' }, _meta: meta('search_replace') });
  u.on({ sessionUpdate: 'tool_call_update', toolCallId: 'c2', kind: 'edit', title: 'Edit `/w/a.txt`', locations: [{ path: '/w/a.txt' }] });
  u.on({ sessionUpdate: 'tool_call_update', toolCallId: 'c2', status: 'completed' });
  const last = (id: string) => tools.filter((t) => t[0] === id).at(-1)!;
  const [, bash, done] = last('c1');
  assert.equal(done, true);
  assert.equal(bash.name, 'Bash');
  assert.equal(bash.summary, 'cat a.txt');
  assert.match(bash.result ?? '', /hello/);
  assert.equal(bash.isError, false);
  // No update of the call ever showed as a bare "tool" row.
  assert.ok(tools.every(([, ev]) => ev.name !== 'tool'), JSON.stringify(tools.map(([, ev]) => ev.name)));
  const [, edit] = last('c2');
  assert.equal(edit.name, 'Edit');
  assert.equal(edit.file, '/w/a.txt');
});

test('permissionCall names the call as Claude Code would; guardedPermission rejects what the guard refuses', async () => {
  const opts = [{ optionId: 'no', kind: 'reject_once' }, { optionId: 'yes', kind: 'allow_once' }];
  const bash = { toolCall: { toolCallId: 't1', kind: 'execute', title: 'Run', rawInput: { CommandLine: 'gh pr merge 4' } }, options: opts };
  assert.deepEqual(permissionCall(bash), { tool: 'Bash', input: { command: 'gh pr merge 4' } });
  assert.deepEqual(permissionCall({ toolCall: { kind: 'edit', locations: [{ path: '/r/a.ts' }], rawInput: {} } }), { tool: 'Edit', input: { file_path: '/r/a.ts' } });
  assert.equal(permissionCall({ toolCall: { name: 'mcp_taskdesk_ask_user', rawInput: {} } }), null);
  const blocked: string[] = [];
  const guard = async (tool: string, input: Record<string, unknown>) => (tool === 'Bash' && /merge/.test(String(input.command)) ? { block: 'level 1' } : null);
  assert.deepEqual(await guardedPermission(bash, guard, [], (t, why) => blocked.push(`${t}: ${why}`)), { outcome: { outcome: 'selected', optionId: 'no' } });
  assert.deepEqual(blocked, ['Bash: level 1']);
  const ls = { toolCall: { kind: 'execute', rawInput: { command: 'ls' } }, options: opts };
  assert.deepEqual(await guardedPermission(ls, guard), { outcome: { outcome: 'selected', optionId: 'yes' } });
  // A guard that fails lets the call run (as a failing hook does in Claude Code).
  assert.deepEqual(await guardedPermission(bash, async () => { throw new Error('x'); }), { outcome: { outcome: 'selected', optionId: 'yes' } });
});

test('Updates ignores pi-acp extension notifications tagged with _meta.piAcp.notify', () => {
  const texts: string[] = [];
  const u = new Updates({ text: (t) => texts.push(t), tool: () => {}, context: () => {} });
  u.on({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Extension toast' }, _meta: { piAcp: { notify: { level: 'info' } } } });
  u.on({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Extension error' }, _meta: { piAcp: { notify: { level: 'error' } } } });
  u.on({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Real reply.' } });
  u.on({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ' Still real.' }, _meta: { other: true } });
  u.flush();
  assert.deepEqual(texts, ['Real reply. Still real.']);
  assert.equal(u.last, 'Real reply. Still real.');
});

test('guardedPermission allows a checked call once, so the next one is asked (and checked) again', async () => {
  const opts = [{ optionId: 'always', kind: 'allow_always' }, { optionId: 'once', kind: 'allow_once' }, { optionId: 'no', kind: 'reject_once' }];
  const bash = { options: opts, toolCall: { kind: 'execute', title: 'gh pr view 1', rawInput: { CommandLine: 'gh pr view 1' } } };
  assert.deepEqual(await guardedPermission(bash, async () => null), { outcome: { outcome: 'selected', optionId: 'once' } });
  // Only "always" offered: it is taken, the call is allowed.
  assert.deepEqual(await guardedPermission({ ...bash, options: [{ optionId: 'always', kind: 'allow_always' }] }, async () => null), { outcome: { outcome: 'selected', optionId: 'always' } });
});

test('edits carry their lines added and removed: from the diffs, else from the text they send', () => {
  const write = toolEvent({ name: 'write_file', kind: 'edit', status: 'completed', rawInput: { Path: '/w/notes.md', Content: 'x\n' }, content: [{ type: 'diff', path: '/w/notes.md', newText: 'x\ny\n' }] });
  assert.deepEqual([write?.added, write?.removed], [2, 0], 'the diff wins over Content');
  const whole = toolEvent({ kind: 'edit', status: 'completed', locations: [{ path: '/w/a.ts' }], content: [{ type: 'diff', path: '/w/a.ts', oldText: 'a\nb\nc\nd\n', newText: 'A\nb\nc\nD\n' }] });
  assert.deepEqual([whole?.added, whole?.removed], [2, 2], 'a whole file with two changed lines');
  const agy = toolEvent({ name: 'edit_file', kind: 'edit', status: 'in_progress', locations: [{ path: '/w/a.ts' }], rawInput: { Target: 'x', Replacement: 'y\nz' } });
  assert.deepEqual([agy?.added, agy?.removed], [2, 1]);
  const grok = toolEvent({ kind: 'edit', status: 'completed', rawInput: { file_path: '/w/a.txt', old_string: 'hello', new_string: 'bye' } });
  assert.deepEqual([grok?.added, grok?.removed], [1, 1]);
  const none = toolEvent({ kind: 'edit', status: 'completed', locations: [{ path: '/w/a.txt' }] });
  assert.deepEqual([none?.added, none?.removed], [undefined, undefined], 'nothing known: no counts');
});

test("agy's subagent is an Agent step, and its state comes after the step", () => {
  const order: string[] = [];
  const u = new Updates({ text: () => {}, tool: (id, ev) => order.push(`tool ${id} ${ev.name}`), context: () => {}, subagent: (id, info) => order.push(`sub ${id} ${info.status}`) });
  u.on({ sessionUpdate: 'tool_call', toolCallId: 's1', name: 'invoke_subagent', status: 'in_progress', rawInput: { Role: 'Check the docs', Prompt: 'Read docs/', TypeName: 'research' } });
  u.on({ sessionUpdate: 'tool_call_update', toolCallId: 's1', status: 'completed', rawOutput: { output: 'Found 3 pages' } });
  assert.deepEqual(order, ['tool s1 Agent', 'sub s1 running', 'tool s1 Agent', 'sub s1 completed']);
  const ev = toolEvent({ name: 'invoke_subagent', status: 'completed', rawInput: { Role: 'Check the docs', Prompt: 'Read docs/', TypeName: 'research' }, rawOutput: { output: 'ok' } });
  assert.deepEqual(JSON.parse(ev!.input), { description: 'Check the docs', prompt: 'Read docs/', subagent_type: 'research' });
  assert.equal(ev?.result, 'ok');
});

test('agySupportsSteer detects Antigravity 1.5.0+ from initialize agentInfo', () => {
  assert.equal(agySupportsSteer({ agentInfo: { name: 'Antigravity ACP Server', version: '1.5.0' } }), true);
  assert.equal(agySupportsSteer({ agentInfo: { name: 'Antigravity ACP Server', version: '1.5.21' } }), true);
  assert.equal(agySupportsSteer({ agentInfo: { name: 'Antigravity ACP Server', version: '2.0.0' } }), true);
  assert.equal(agySupportsSteer({ agentInfo: { name: 'Antigravity ACP Server', version: '1.4.12' } }), false);
  assert.equal(agySupportsSteer({ agentInfo: { name: 'Antigravity ACP Server' } }), false);
  assert.equal(agySupportsSteer(null), false);
});

test('isAcpSteerDeclined separates steer-busy rejections from auth, quota, and process errors', () => {
  assert.equal(isAcpSteerDeclined(Object.assign(new Error('Method not found'), { code: -32601 })), true);
  assert.equal(isAcpSteerDeclined(new Error('Session is busy: active prompt in progress')), true);
  assert.equal(isAcpSteerDeclined(new Error('Concurrent session/prompt not supported')), true);
  assert.equal(isAcpSteerDeclined(new Error('Not logged in: authentication required')), false);
  assert.equal(isAcpSteerDeclined(new Error('RESOURCE_EXHAUSTED: quota exceeded')), false);
  assert.equal(isAcpSteerDeclined(new Error('Antigravity ended (exit 1)')), false);
});

test('Updates tracks active tools and fires onStepBoundary when the last tool finishes', () => {
  let boundaries = 0;
  const u = new Updates({ text: () => {}, tool: () => {}, context: () => {} });
  u.onStepBoundary = () => boundaries++;
  assert.equal(u.busy, false);
  u.on({ sessionUpdate: 'tool_call', toolCallId: 't1', name: 'run_command', status: 'in_progress', rawInput: { CommandLine: 'ls' } });
  u.on({ sessionUpdate: 'tool_call', toolCallId: 't2', name: 'run_command', status: 'in_progress', rawInput: { CommandLine: 'pwd' } });
  assert.equal(u.busy, true);
  u.on({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed' });
  assert.equal(u.busy, true);
  assert.equal(boundaries, 0);
  u.on({ sessionUpdate: 'tool_call_update', toolCallId: 't2', status: 'completed' });
  assert.equal(u.busy, false);
  assert.equal(boundaries, 1);
});
