// Codex on an SSH place (codexlaunch.ts + codexbroker.ts, codexAwayFor in runner.ts): the SDK starts the launcher,
// the service runs the CLI there through places.ts remoteAgent in the task's folder there, and its Taskdesk tools come
// back as stdio bridges through SSH's reverse forward to the turn's own socket here (mcpforward.ts), never the
// service's port. A fake `ssh` on the PATH runs the script with bash and makes the forward; a fake `codex` there reads
// its config (the SDK's --config arguments), starts the taskdesk bridge like Codex does and answers in exec's JSONL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

// A short folder: the sockets below it must fit a unix socket path (104 bytes on macOS, whose os.tmpdir() is long).
const dir = fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'td-codex-ssh-'));
const data = path.join(dir, 'data');
const log = path.join(dir, 'log');
const work = path.join(dir, 'work');
const bin = path.join(dir, 'bin');
const remoteBin = path.join(dir, '.local', 'bin');
for (const d of [data, log, work, bin, remoteBin]) fs.mkdirSync(d, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
delete process.env.TASKDESK_MODE;

// The service's port: nothing may reach it from the place (the forward goes to the turn's own socket).
const hits: string[] = [];
const port = http.createServer((req, res) => {
  hits.push(req.url ?? '');
  res.writeHead(500).end();
});
await new Promise<void>((r) => port.listen(0, '127.0.0.1', () => r()));
process.env.TASKDESK_PORT = String((port.address() as { port: number }).port);

// The fake ssh: options up to the host, then the script. `-R <socket there>:<socket here>` becomes a unix socket that
// proxies to the one here (like sshd's streamlocal forward). The script runs with bash, stdio passed through.
fs.writeFileSync(
  path.join(bin, 'ssh'),
  `#!${process.execPath}
const net = require('node:net');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const a = process.argv.slice(2);
let i = 0, fwd = null;
while (i < a.length && a[i].startsWith('-')) {
  if (a[i] === '-R') fwd = a[i + 1];
  i += ['-o', '-R'].includes(a[i]) ? 2 : 1;
}
const host = a[i], script = a[i + 1];
fs.appendFileSync(${JSON.stringify(path.join(log, 'ssh'))}, host + ' ' + (fwd ? 'R ' : '') + script.slice(0, 60) + '\\n');
let srv = null;
if (fwd) {
  const m = /^(.*):(\\/.*)$/.exec(fwd);
  if (!m) { console.error('ssh: only a socket-to-socket forward here: ' + fwd); process.exit(255); }
  srv = net.createServer((c) => { const u = net.connect(m[2]); c.pipe(u); u.pipe(c); c.on('error', () => {}); u.on('error', () => {}); });
  srv.listen(m[1]);
}
const go = () => {
  const c = spawn('bash', ['-c', script], { stdio: 'inherit' });
  c.on('exit', (code) => { if (srv) srv.close(); process.exit(code ?? 1); });
};
srv ? srv.on('listening', go) : go();
`,
  { mode: 0o755 },
);
process.env.PATH = `${bin}:${path.dirname(process.execPath)}:${process.env.PATH}`;

// Codex there (`codex` in ~/.local/bin there). `exec`: starts mcp_servers.taskdesk from its --config arguments, lists
// its tools, and answers in exec's JSONL. Anything else (the app server after the turn): answers every request with an
// error and ends with its stdin.
fs.writeFileSync(
  path.join(remoteBin, 'codex'),
  `#!${process.execPath}
const fs = require('node:fs');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const L = ${JSON.stringify(log)};
const a = process.argv.slice(2);
fs.appendFileSync(L + '/codex', JSON.stringify({ argv: a, cwd: process.cwd(), token: process.env.TASKDESK_MCP_TOKEN ? 'set' : null, key: process.env.CODEX_API_KEY ?? null }) + '\\n');
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
if (a[0] !== 'exec') {
  readline.createInterface({ input: process.stdin }).on('line', (line) => { const m = JSON.parse(line); if (m.id !== undefined) out({ id: m.id, error: { code: -1, message: 'fake' } }); });
} else {
  const cfg = {};
  for (let i = 0; i < a.length; i++) if (a[i] === '--config') { const s = a[++i]; const k = s.slice(0, s.indexOf('=')); cfg[k] = JSON.parse(s.slice(s.indexOf('=') + 1)); }
  let prompt = '';
  process.stdin.on('data', (d) => (prompt += d));
  process.stdin.on('end', () => {
    const env = { ...process.env, ...(cfg['mcp_servers.taskdesk.env.TASKDESK_MCP_SOCKET'] ? { TASKDESK_MCP_SOCKET: cfg['mcp_servers.taskdesk.env.TASKDESK_MCP_SOCKET'] } : {}) };
    const b = spawn(cfg['mcp_servers.taskdesk.command'], cfg['mcp_servers.taskdesk.args'], { env, stdio: ['pipe', 'pipe', 'inherit'] });
    b.stdout.once('data', (d) => {
      const tools = JSON.parse(String(d)).result.tools.length;
      b.stdin.end();
      out({ type: 'thread.started', thread_id: 'thread-there' });
      out({ type: 'turn.started' });
      if (prompt.includes('fail there')) { out({ type: 'turn.failed', error: { message: 'Invalid input there.' } }); process.exitCode = 1; return; }
      out({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: 'Codex ran there with ' + tools + ' tools.' } });
      out({ type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } });
    });
    b.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\\n');
  });
}
`,
  { mode: 0o755 },
);

fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Sam' }));
fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify([{ id: 'codex', kind: 'codex', name: 'OpenAI Codex', models: [''] }]));
fs.writeFileSync(path.join(data, 'places.json'), JSON.stringify([{ id: 'box', name: 'Box', ssh: 'box.example.com', home: dir }]));

const store = await import('./store.ts');
const { send } = await import('./runner.ts');
const { issuedMcpToken } = await import('./authz.ts');
const { setMcpDispatch } = await import('./mcpdispatch.ts');

const seen: { task: string; connector: string }[] = [];
setMcpDispatch(async (task, connector, body) => {
  seen.push({ task, connector });
  return { jsonrpc: '2.0', id: (body as { id: number }).id, result: { tools: [{ name: 'ask_user' }, { name: 'report_done' }] } };
});
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

test('Codex on an SSH place runs there, in the folder there, with its Taskdesk tools through the forwarded socket', async () => {
  const t = store.createTask({ prompt: 'fix it', cwd: work, model: '', provider: 'codex', place: 'box' });
  await send(t.id, 'hello', 'continue', 'person');
  await until('the turn ended', () => !store.getTask(t.id)?.busy && store.getEvents(t.id).some((e) => e.kind === 'assistant' && e.text.includes('Codex ran there')), 30_000, {
    detail: () => JSON.stringify(store.getEvents(t.id).map((e) => [e.kind, (e as { text?: string }).text?.slice(0, 300)])) + (fs.existsSync(path.join(log, 'ssh')) ? fs.readFileSync(path.join(log, 'ssh'), 'utf8') : ''),
  });
  assert.ok(store.getEvents(t.id).some((e) => e.kind === 'assistant' && e.text.includes('Codex ran there with 2 tools.')));
  assert.equal(store.getTask(t.id)?.sessionId, 'thread-there');
  assert.equal(store.getTask(t.id)?.sessionPlace, 'box');
  // Over SSH with the forward; the CLI ran in the folder there with exec's arguments, its token only in its env.
  assert.match(fs.readFileSync(path.join(log, 'ssh'), 'utf8'), /^box\.example\.com R cd /m);
  const runs = fs.readFileSync(path.join(log, 'codex'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { argv: string[]; cwd: string; token: string | null });
  const exec = runs.find((r) => r.argv[0] === 'exec')!;
  assert.equal(fs.realpathSync(exec.cwd), fs.realpathSync(work));
  assert.equal(exec.token, 'set');
  assert.ok(exec.argv.includes('--experimental-json'));
  assert.ok(exec.argv.includes('--cd') && exec.argv[exec.argv.indexOf('--cd') + 1] === work);
  assert.ok(!exec.argv.some((x) => /hooks/.test(x)), "this service's hooks never go along (their files are here)");
  assert.ok(!exec.argv.join(' ').includes(issuedMcpToken(t.id) ?? '\u0000'), 'no token in argv');
  assert.equal(seen[0]?.task, t.id);
  assert.deepEqual(hits, [], "nothing reached the service's port");
  // The turn's sockets here (forward, broker) close with the turn.
  await until('sockets closed', () => !fs.readdirSync(path.join(data, 'fwd')).length, 5000);
});

test('a Codex turn that fails on an SSH place is not looked up there: its usage cannot be read from here', async () => {
  const runs = () => fs.readFileSync(path.join(log, 'codex'), 'utf8').trim().split('\n').map((l) => (JSON.parse(l) as { argv: string[] }).argv[0]);
  const before = fs.existsSync(path.join(log, 'codex')) ? runs().length : 0;
  const t = store.createTask({ prompt: 'fix it', cwd: work, model: '', provider: 'codex', place: 'box' });
  await send(t.id, 'fail there', 'continue', 'person');
  await until('the turn failed', () => !store.getTask(t.id)?.busy && store.getEvents(t.id).some((e) => /Invalid input there/.test((e as { text?: string }).text ?? '')), 30_000, {
    detail: () => JSON.stringify(store.getEvents(t.id).map((e) => [e.kind, (e as { text?: string }).text?.slice(0, 200)])),
  });
  assert.deepEqual(runs().slice(before), ['exec']);
});

test('a Bot below level 3 keeps Codex here: its level is checked by hooks that run only here', async () => {
  const t = store.createTask({ prompt: 'merge it', cwd: work, model: '', provider: 'codex', place: 'box' });
  store.updateTask(t.id, { bot: { level: 1 } as never });
  const before = fs.existsSync(path.join(log, 'codex')) ? fs.readFileSync(path.join(log, 'codex'), 'utf8').length : 0;
  await send(t.id, 'hello', 'continue', 'person');
  await until('refused', () => !store.getTask(t.id)?.busy && store.getEvents(t.id).some((e) => e.kind === 'error' || /below level 3/.test((e as { text?: string }).text ?? '')), 20_000, {
    detail: () => JSON.stringify(store.getEvents(t.id).map((e) => [e.kind, (e as { text?: string }).text?.slice(0, 200)])),
  });
  assert.ok(store.getEvents(t.id).some((e) => /below level 3/.test((e as { text?: string }).text ?? '')));
  assert.equal(fs.readFileSync(path.join(log, 'codex'), 'utf8').length, before, 'Codex never started there');
});

