// The relay (deploy/taskdesk-relay.mjs) and the service's end of it (relaychild.ts): a session keeps running while the
// service lets go of it, and the next attach gets exactly what the last one had not read. Real processes, no root.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
// @ts-expect-error plain .mjs without types
import { Spool, Commands } from '../deploy/taskdesk-relay.mjs';
import { RelayChild, RELAY_GONE } from './relaychild.ts';

const RELAY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'deploy', 'taskdesk-relay.mjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-relay-'));
// A child like Claude Code in stream-json: one line out per line in, a stderr line, "bye" and exit 3 when stdin ends.
const FAKE = `const rl=require('readline').createInterface({input:process.stdin});
rl.on('line',(l)=>{process.stdout.write(JSON.stringify({echo:JSON.parse(l)})+'\\n'); if(l.includes('err')) process.stderr.write('oops\\n');});
rl.on('close',()=>{process.stdout.write('{"bye":1}\\n',()=>process.exit(3));});`;

const env = { ...process.env, RELAY_CONNECT_MS: '800' };
// Which relay runs each half: the Node one, or a built Go one (native/go, RELAY_SERVE_BIN / RELAY_ATTACH_BIN), so the
// same tests check both and their mix (a deploy can pair an old Node relay with a new Go attach, and the other way).
const half = (bin: string | undefined) => (args: string[]): [string, string[]] => (bin ? [bin, args] : [process.execPath, [RELAY, ...args]]);
const serveCmd = half(process.env.RELAY_SERVE_BIN);
const attachCmd = half(process.env.RELAY_ATTACH_BIN);
function serve(sock: string, extra: Record<string, string> = {}) {
  const p = spawn(...serveCmd(['serve', sock, '--', process.execPath, '-e', FAKE]), { stdio: 'ignore', env: { ...env, ...extra } });
  return p;
}
function attach(sock: string, from: number, replay?: string[]) {
  const proc = spawn(...attachCmd(['attach', sock, String(from)]), { stdio: ['pipe', 'pipe', 'pipe'], env });
  const errs: string[] = [];
  let stopped = 0;
  const child = new RelayChild(proc, { from, replay, onStderr: (d) => errs.push(d), stopUnit: () => stopped++ });
  return { child, errs, stopped: () => stopped };
}
function lines(child: RelayChild) {
  const got: string[] = [];
  let buf = '';
  child.stdout.on('data', (d: Buffer) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      got.push(buf.slice(0, i));
      buf = buf.slice(i + 1);
    }
  });
  return got;
}
const exited = (c: RelayChild) => new Promise<number | null>((r) => c.once('exit', (code: number | null) => r(code)));

test('Spool: lines with offsets, the oldest go past the limit, only line ends attach', () => {
  const s = new Spool(30);
  assert.deepEqual(s.write(Buffer.from('aaaa\nbb')).map((l: { end: number }) => l.end), [5]);
  assert.deepEqual(s.write(Buffer.from('b\n')).map((l: { end: number }) => l.end), [9]);
  assert.equal(s.after(5)?.length, 1);
  assert.equal(s.after(0)?.length, 2);
  assert.equal(s.after(9)?.length, 0);
  assert.equal(s.after(3), null, 'not a line end');
  assert.equal(s.after(10), null, 'beyond the end');
  s.write(Buffer.from(`${'c'.repeat(25)}\n`));
  assert.equal(s.after(0), null, 'dropped');
  assert.equal(s.base, 5, 'only what is needed to stay under the limit goes');
  assert.equal(s.after(5)?.length, 2);
  s.drop(1000);
  assert.equal(s.lines.length, 1, 'the newest line stays');
});

test('Commands: NUL lines only at a line start, split across chunks', () => {
  const data: string[] = [];
  const cmds: string[] = [];
  const c = new Commands((d: Buffer) => data.push(d.toString()), (x: string) => cmds.push(x));
  c.write(Buffer.from('{"a":1}\n\0k 1'));
  c.write(Buffer.from('2\n{"b":'));
  c.write(Buffer.from('"\0x"}\n\0eof\n'));
  assert.deepEqual(cmds, ['k 12', 'eof']);
  assert.equal(data.join(''), '{"a":1}\n{"b":"\0x"}\n');
});

test('relay: detach and attach again from the offset; stderr, eof, exit code', async () => {
  const sock = path.join(dir, 'a.sock');
  const relay = serve(sock);
  const a = attach(sock, 0);
  const gotA = lines(a.child);
  a.child.stdin.write('{"n":1,"err":1}\n');
  await until('gotA.length === 1', () => gotA.length === 1, 5000);
  assert.equal(gotA[0], '{"echo":{"n":1,"err":1}}');
  await until('a.errs.join(\'\').includes(\'oops\')', () => a.errs.join('').includes('oops'), 5000);
  const first = a.child.offset;
  assert.equal(first, Buffer.byteLength(`${gotA[0]}\n`));
  // The service stops: hold, the session goes on (its output waits in the relay), let go.
  a.child.hold();
  a.child.stdin.write('{"n":2}\n');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(gotA.length, 1, 'held lines do not reach the SDK');
  a.child.detach();
  a.child.stdin.end(); // the SDK's end after a detach: no eof to the session
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(a.stopped(), 0);
  assert.equal(relay.exitCode, null, 'the relay and its child keep running');
  // The next service attaches from where the old one was.
  const b = attach(sock, first);
  const gotB = lines(b.child);
  await until('gotB.length === 1', () => gotB.length === 1, 5000);
  assert.equal(gotB[0], '{"echo":{"n":2}}');
  const end = exited(b.child);
  b.child.stdin.end(); // "\0eof": the session's stdin ends
  assert.equal(await end, 3);
  assert.deepEqual(gotB, ['{"echo":{"n":2}}', '{"bye":1}']);
  await until('relay.exitCode !== null', () => relay.exitCode !== null, 5000);
});

test('relay: an offset it no longer has, or no relay, is "gone" (exit 75)', async () => {
  const sock = path.join(dir, 'g.sock');
  // A short linger: the Go relay sees the killed attach as gone and waits for a client (RELAY_LINGER_MS), as the spec
  // says; the Node relay kept the dead socket as its client and ended at once.
  const relay = serve(sock, { RELAY_KEEP: '40', RELAY_LINGER_MS: '300' });
  const a = attach(sock, 0);
  const gotA = lines(a.child);
  for (let i = 0; i < 5; i++) a.child.stdin.write(`{"n":${i}}\n`);
  await until('gotA.length === 5', () => gotA.length === 5, 5000);
  a.child.hold();
  a.child.detach();
  const b = attach(sock, 0);
  assert.equal(await exited(b.child), RELAY_GONE);
  assert.equal(b.child.gone, true);
  relay.kill('SIGTERM');
  await until('relay.exitCode !== null || relay.signalCode !== null', () => relay.exitCode !== null || relay.signalCode !== null, 5000);
  const c = attach(path.join(dir, 'none.sock'), 0);
  assert.equal(await exited(c.child), RELAY_GONE);
  assert.equal(c.child.gone, true, 'missing relay marks gone');
});

test('relay: what the session writes to stderr right before it exits arrives before the exit code', async () => {
  // The reason of a failed start is often the last thing on stderr. A long one, so the relay still reads it when the
  // process is gone; a few runs, because it is a race.
  for (let i = 0; i < 5; i++) {
    const sock = path.join(dir, `e${i}.sock`);
    const relay = spawn(...serveCmd(['serve', sock, '--', 'sh', '-c', 'sleep 0.3; printf "%060000d the reason" 1 >&2; exit 3']), { stdio: 'ignore', env });
    const a = attach(sock, 0);
    lines(a.child);
    assert.equal(await exited(a.child), 3);
    assert.ok(a.errs.join('').endsWith('the reason'), `run ${i}: the end of stderr is there`);
    await until('relay.exitCode !== null', () => relay.exitCode !== null, 5000);
  }
});

test('RelayChild: attach exit 75 sets gone, while a relayed child exiting 75 does not', async () => {
  const p1 = fakeProc();
  const c1 = new RelayChild(p1 as never, { from: 42, proto: 'jsonrpc', stopUnit: () => {} });
  const end1 = exited(c1);
  p1.stderr.write('taskdesk-relay: the session is gone\n');
  p1.emit('close', RELAY_GONE, null);
  assert.equal(await end1, RELAY_GONE);
  assert.equal(c1.gone, true);

  const p2 = fakeProc();
  const c2 = new RelayChild(p2 as never, { from: 42, proto: 'jsonrpc', stopUnit: () => {} });
  const end2 = exited(c2);
  p2.stdout.write(`\0x ${RELAY_GONE}\n`);
  p2.emit('close', 0, null);
  assert.equal(await end2, RELAY_GONE);
  assert.equal(c2.gone, false, 'exit 75 from the relayed child itself is not a gone relay');
});

/** A fake attach process: the SDK side of RelayChild without any process. */
function fakeProc() {
  const p = new EventEmitter() as EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; kill: (s?: string) => boolean; killedWith?: string };
  p.stdin = new PassThrough();
  p.stdout = new PassThrough();
  p.stderr = new PassThrough();
  p.kill = (s) => {
    p.killedWith = s;
    return true;
  };
  return p;
}

test('RelayChild: open control requests, replay first without moving the offset, kill ends the unit', async () => {
  const p = fakeProc();
  let stops = 0;
  const replayed = '{"type":"control_request","request_id":"r0","request":{"subtype":"mcp_message"}}';
  const c = new RelayChild(p as never, { from: 100, replay: [replayed], stopUnit: () => stops++ });
  const got = lines(c);
  const written: string[] = [];
  p.stdin.on('data', (d: Buffer) => written.push(d.toString()));
  await until('got.length === 1', () => got.length === 1, 5000);
  assert.equal(got[0], replayed);
  assert.equal(c.offset, 100);
  assert.deepEqual(c.openRequests(), [`${replayed}\n`]);
  p.stdout.write('{"type":"control_request","request_id":"r1","request":{}}\n{"type":"assistant"}\n\0e "warn"\n');
  await until('got.length === 3', () => got.length === 3, 5000);
  assert.equal(c.openRequests().length, 2);
  c.stdin.write('{"type":"control_response","response":{"request_id":"r0","subtype":"success"}}\n');
  await until('c.openRequests().length === 1', () => c.openRequests().length === 1, 5000);
  p.stdout.write('{"type":"control_cancel_request","request_id":"r1"}\n');
  await until('c.openRequests().length === 0', () => c.openRequests().length === 0, 5000);
  // The SDK's end of stdin ends the session's stdin through the relay.
  c.stdin.end();
  await until('written.join(\'\').endsWith(\'\0eof\n\')', () => written.join('').endsWith('\0eof\n'), 5000);
  c.kill('SIGTERM');
  assert.equal(stops, 1);
  const end = exited(c);
  p.stdout.write('\0x 7\n');
  p.emit('close', 0, null);
  assert.equal(await end, 7, 'the exit code of Claude Code, not of the attach');
});

test('RelayChild: a delayed Claude SDK kill cannot stop Grok in the same task unit', () => {
  const p = fakeProc();
  let stops = 0;
  const child = new RelayChild(p as never, { from: 0, stopUnit: () => stops++ });
  child.kill('SIGTERM');
  assert.equal(stops, 1);
  p.emit('exit', null, 'SIGTERM');
  p.emit('close', null, 'SIGTERM');
  assert.equal(child.signalCode, 'SIGTERM');
  // The SDK checks only exitCode five seconds later. The fallback already owns the unit.
  if (child.exitCode === null) child.kill('SIGKILL');
  assert.equal(stops, 1);
  assert.equal(p.killedWith, 'SIGTERM');
});

test('RelayChild: a detach neither ends the unit nor sends eof; held lines are not counted', async () => {
  const p = fakeProc();
  let stops = 0;
  const c = new RelayChild(p as never, { from: 0, stopUnit: () => stops++ });
  const written: string[] = [];
  p.stdin.on('data', (d: Buffer) => written.push(d.toString()));
  p.stdout.write('{"a":1}\n');
  await until('c.offset === 8', () => c.offset === 8, 5000);
  c.hold();
  p.stdout.write('{"b":2}\n');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(c.offset, 8);
  c.detach();
  assert.equal(p.killedWith, 'SIGTERM');
  c.kill('SIGTERM');
  c.stdin.end();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(stops, 0);
  assert.ok(!written.join('').includes('\0eof'));
  let exitEvents = 0;
  c.on('exit', () => exitEvents++);
  p.emit('close', 0, null);
  assert.equal(exitEvents, 0, 'the SDK does not see an end');
});

test('RelayChild: while held, a hook call and the answer to initialize still reach the SDK, in order; other lines wait', async () => {
  // A service restart caught a session that had just started: its initialize answer and the step-list hook call came
  // after hold(). Held, the hook waited through the whole restart, Claude Code gave up after 30 s and dropped the message.
  const p = fakeProc();
  const c = new RelayChild(p as never, { from: 0, stopUnit: () => {} });
  const got = lines(c);
  c.stdin.write('{"type":"control_request","request_id":"i1","request":{"subtype":"initialize"}}\n');
  await new Promise((r) => setTimeout(r, 20));
  c.hold();
  const before = '{"type":"system","subtype":"status"}\n';
  const init = '{"type":"control_response","response":{"subtype":"success","request_id":"i1","response":{"commands":[]}}}\n';
  p.stdout.write(before + init);
  await until('got.length === 2', () => got.length === 2, 5000);
  assert.deepEqual(c.initResponse, { commands: [] }, 'kept for the reattach');
  assert.equal(c.offset, before.length + init.length, 'the lines before it go too, so the offset stays right');
  const msg = '{"type":"assistant","x":1}\n';
  p.stdout.write(msg);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(got.length, 2, 'a plain line waits');
  const hook = '{"type":"control_request","request_id":"h1","request":{"subtype":"hook_callback","callback_id":"hook_0"}}\n';
  p.stdout.write(hook);
  await until('got.length === 4', () => got.length === 4, 5000);
  assert.equal(got[2], msg.trim());
  assert.equal(got[3], hook.trim());
  assert.equal(c.openRequests().length, 1, 'the detach waits for its answer');
  c.stdin.write('{"type":"control_response","response":{"subtype":"success","request_id":"h1","response":{}}}\n');
  await until('c.openRequests().length === 0', () => c.openRequests().length === 0, 5000);
  // After the detach nothing more goes to the SDK: the snapshot already has the offset.
  c.detach();
  const offset = c.offset;
  p.stdout.write('{"type":"control_request","request_id":"h2","request":{}}\n');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(got.length, 4);
  assert.equal(c.offset, offset);
});

test('RelayChild: keeps the answer to initialize; a reattach answers its own initialize with it', async () => {
  // First session: the SDK's initialize goes to Claude Code, its answer is kept.
  const p = fakeProc();
  const c = new RelayChild(p as never, { from: 0, stopUnit: () => {} });
  lines(c);
  const sent: string[] = [];
  p.stdin.on('data', (d: Buffer) => sent.push(d.toString()));
  c.stdin.write('{"type":"control_request","request_id":"i1","request":{"subtype":"initialize","hooks":{}}}\n');
  await until('sent.join(\'\').includes(\'"i1"\')', () => sent.join('').includes('"i1"'), 5000);
  p.stdout.write('{"type":"control_response","response":{"subtype":"success","request_id":"i1","response":{"commands":[1]}}}\n');
  await until('c.initResponse !== undefined', () => c.initResponse !== undefined, 5000);
  assert.deepEqual(c.initResponse, { commands: [1] });

  // Reattach: Claude Code never sees the new initialize (it would deny a hook that waits), the SDK gets the old answer.
  const q = fakeProc();
  const r = new RelayChild(q as never, { from: 50, initResponse: c.initResponse, stopUnit: () => {} });
  const got = lines(r);
  const sent2: string[] = [];
  q.stdin.on('data', (d: Buffer) => sent2.push(d.toString()));
  r.stdin.write('{"type":"control_request","request_id":"i2","request":{"subtype":"initialize"}}\n{"type":"user","x":1}\n');
  await until('got.length === 1 && sent2.length > 0', () => got.length === 1 && sent2.length > 0, 5000);
  assert.deepEqual(JSON.parse(got[0]), { type: 'control_response', response: { subtype: 'success', request_id: 'i2', response: { commands: [1] } } });
  assert.equal(sent2.join(''), '{"type":"user","x":1}\n');
  assert.equal(r.offset, 50, 'the made-up answer is not counted');
  // Only the first one: a later initialize (none expected) goes through.
  r.stdin.write('{"type":"control_request","request_id":"i3","request":{"subtype":"initialize"}}\n');
  await until('sent2.join(\'\').includes(\'"i3"\')', () => sent2.join('').includes('"i3"'), 5000);
  assert.deepEqual(r.initResponse, { commands: [1] });
});

test('RelayChild: knows which user messages the SDK really wrote to Claude Code (a detach puts the rest back in the queue)', async () => {
  const p = fakeProc();
  const c = new RelayChild(p as never, { from: 0, stopUnit: () => {} });
  lines(c);
  const sent: string[] = [];
  p.stdin.on('data', (d: Buffer) => sent.push(d.toString()));
  c.stdin.write('{"type":"control_request","request_id":"i1","request":{"subtype":"initialize"}}\n');
  c.stdin.write('{"type":"user","message":{"role":"user","content":"first"},"parent_tool_use_id":null,"uuid":"u-1"}\n');
  await until('both lines reached Claude Code', () => sent.join('').includes('u-1'), 5000);
  assert.equal(c.gaveUser('u-1'), true);
  // Taken from the inbox by the SDK but held (Claude Code has not answered initialize): never written, so not given.
  assert.equal(c.gaveUser('u-2'), false);
  // A tool result or a control line with "user" in its text is not a user message of the person.
  c.stdin.write('{"type":"control_request","request_id":"r2","request":{"subtype":"x","note":"user"},"uuid":"u-3"}\n');
  await until('the control line went out', () => sent.join('').includes('r2'), 5000);
  assert.equal(c.gaveUser('u-3'), false);
  // Codex and agy under the relay: nothing is known, so nothing is sent twice after a restart.
  assert.equal(new RelayChild(fakeProc() as never, { proto: 'jsonrpc', from: 0, stopUnit: () => {} }).gaveUser('u-9'), true);
});

test('RelayChild jsonrpc (agy): requests of the agent stay open until the client answers them; no Claude init handling', async () => {
  const p = fakeProc();
  const c = new RelayChild(p as never, { from: 0, proto: 'jsonrpc', initResponse: { x: 1 }, stopUnit: () => {} });
  const got = lines(c);
  const sent: string[] = [];
  p.stdin.on('data', (d: Buffer) => sent.push(d.toString()));
  p.stdout.write('{"jsonrpc":"2.0","id":7,"method":"session/request_permission","params":{}}\n');
  p.stdout.write('{"jsonrpc":"2.0","method":"session/update","params":{}}\n{"jsonrpc":"2.0","id":3,"result":{}}\n');
  await until('got.length === 3', () => got.length === 3, 5000);
  assert.equal(c.openRequests().length, 1, 'a notification and a response to the client are not open');
  // A client request with the same id is not an answer.
  c.stdin.write('{"jsonrpc":"2.0","id":7,"method":"session/prompt","params":{}}\n');
  await until('sent.length === 1', () => sent.length === 1, 5000);
  assert.equal(c.openRequests().length, 1);
  c.stdin.write('{"jsonrpc":"2.0","id":7,"result":{"outcome":{}}}\n');
  await until('c.openRequests().length === 0', () => c.openRequests().length === 0, 5000);
  // An "initialize" goes through: only Claude Code's is answered locally.
  c.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n');
  await until('sent.join(\'\').includes(\'"initialize"\')', () => sent.join('').includes('"initialize"'), 5000);
});

test('RelayChild lines (Codex): no acks, so a later attach can read again from 0', async () => {
  const p = fakeProc();
  const c = new RelayChild(p as never, { from: 0, proto: 'lines', stopUnit: () => {} });
  const got = lines(c);
  const sent: string[] = [];
  p.stdin.on('data', (d: Buffer) => sent.push(d.toString()));
  const big = `{"type":"item.completed","x":"${'a'.repeat(1 << 20)}"}\n`;
  p.stdout.write(big);
  p.stdout.write(big);
  await until('got.length === 2', () => got.length === 2, 5000);
  assert.ok(!sent.join('').includes('\0k'), 'no ack');
  const q = fakeProc();
  const d = new RelayChild(q as never, { from: 0, stopUnit: () => {} });
  const sent2: string[] = [];
  q.stdin.on('data', (b: Buffer) => sent2.push(b.toString()));
  lines(d);
  q.stdout.write(big);
  q.stdout.write(big);
  await until('sent2.join(\'\').includes(\'\0k\')', () => sent2.join('').includes('\0k'), 5000);
});

test('relay with plain lines: a Codex-like child reads its prompt to eof; a new attach from 0 replays all and the exit', async () => {
  const sock = path.join(dir, 'c.sock');
  // Like codex exec --experimental-json: reads stdin to its end, then writes events and exits 0.
  const CODEX = `let b='';process.stdin.on('data',(d)=>b+=d);process.stdin.on('end',()=>{let i=0;const t=setInterval(()=>{process.stdout.write(JSON.stringify({type:'item',n:i,p:b.trim()})+'\\n');if(++i===4){clearInterval(t);process.stdout.write('{"type":"turn.completed"}\\n',()=>process.exit(0));}},80);});`;
  const relay = spawn(...serveCmd(['serve', sock, '--', process.execPath, '-e', CODEX]), { stdio: 'ignore', env });
  const proc = spawn(...attachCmd(['attach', sock, '0']), { stdio: ['pipe', 'pipe', 'pipe'], env });
  const a = new RelayChild(proc, { from: 0, proto: 'lines', stopUnit: () => {} });
  const gotA = lines(a);
  a.stdin.end('the prompt\n');
  await until('gotA.length >= 1', () => gotA.length >= 1, 5000);
  a.hold();
  a.detach();
  const proc2 = spawn(...attachCmd(['attach', sock, '0']), { stdio: ['pipe', 'pipe', 'pipe'], env });
  const b = new RelayChild(proc2, { from: 0, proto: 'lines', stopUnit: () => {} });
  const gotB = lines(b);
  assert.equal(await exited(b), 0);
  assert.equal(gotB.length, 5, 'everything from the start');
  assert.deepEqual(JSON.parse(gotB[0]), { type: 'item', n: 0, p: 'the prompt' });
  assert.equal(gotB[4], '{"type":"turn.completed"}');
  await until('relay.exitCode !== null', () => relay.exitCode !== null, 5000);
});

test('relay: a last line without a newline keeps the frames after it: the exit code and late stderr still arrive', async () => {
  // A CLI killed in the middle of a line, or one whose last words have no newline. The frame after it must start a line
  // of its own, else the client takes it for output and reports the attach's exit code 0 instead of the session's.
  const run = async (name: string, script: string) => {
    const sock = path.join(dir, name);
    const relay = spawn(...serveCmd(['serve', sock, '--', process.execPath, '-e', script]), { stdio: 'ignore', env });
    const a = attach(sock, 0);
    const got = lines(a.child);
    const code = await exited(a.child);
    await until('relay.exitCode !== null', () => relay.exitCode !== null, 5000);
    return { got, code, errs: a.errs.join('') };
  };
  const killed = await run('k.sock', `process.stdout.write('{"a":1}\\n{"type":"resu',()=>process.kill(process.pid,'SIGKILL'));`);
  assert.equal(killed.code, 137, 'the kill is seen, not exit 0');
  assert.deepEqual(killed.got, ['{"a":1}', '{"type":"resu']);
  // stdout ends first, stderr and the exit come later.
  const late = await run('l.sock', `process.stdout.write('not signed in',()=>{require('fs').closeSync(1);setTimeout(()=>{process.stderr.write('oops\\n',()=>setTimeout(()=>process.exit(3),200));},200);});`);
  assert.equal(late.code, 3);
  assert.deepEqual(late.got, ['not signed in']);
  assert.ok(late.errs.includes('oops'), 'stderr after the last line');
});

test('RelayChild: waits for close so stdout and frames arriving after exit are not dropped', async () => {
  // Real child_process emits 'exit' before stdout finishes draining ('close').
  const p = fakeProc();
  const errs: string[] = [];
  const c = new RelayChild(p as never, { from: 0, proto: 'jsonrpc', onStderr: (d) => errs.push(d), stopUnit: () => {} });
  const got = lines(c);
  const end = exited(c);
  p.stdout.write('{"id":1,"res');
  p.emit('exit', 0, null);
  p.stdout.write('ult":{"ok":true}}\n\0e "late err"\n\0x 3\n');
  p.emit('close', 0, null);
  assert.equal(await end, 3);
  assert.deepEqual(got, ['{"id":1,"result":{"ok":true}}']);
  assert.deepEqual(errs, ['late err']);
  assert.equal(c.offset, Buffer.byteLength('{"id":1,"result":{"ok":true}}\n'));

});

for (const exitedFirst of [false, true]) test(`relay: an explicit stop skips detached replay wait (child already exited: ${exitedFirst})`, async () => {
  const sock = path.join(dir, `stop-${exitedFirst}.sock`);
  const marker = sock + '.ready';
  const script = `require('fs').writeFileSync(${JSON.stringify(marker)}, String(process.pid));${exitedFirst ? '' : 'setInterval(() => {}, 1000);'}`;
  const relay = spawn(...serveCmd(['serve', sock, '--', process.execPath, '-e', script]), { stdio: 'ignore', env });
  try {
    await until('detached session ready', () => fs.existsSync(sock) && fs.existsSync(marker) && Number(fs.readFileSync(marker, 'utf8')));
    const pid = Number(fs.readFileSync(marker, 'utf8'));
    if (exitedFirst) await until('child reaped', () => {
      try { process.kill(pid, 0); return false; } catch { return true; }
    });
    assert.equal(relay.kill('SIGTERM'), true);
    await until('relay stopped without waiting for reattach', () => relay.exitCode !== null, 3000);
    assert.equal(relay.exitCode, 0);
    assert.equal(fs.existsSync(sock), false);
  } finally {
    if (relay.exitCode === null) relay.kill('SIGKILL');
  }
});
