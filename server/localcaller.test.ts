// Who calls the API from this machine (localcaller.ts, identity.ts withLocalCaller): the pure rules, the parsers, and
// on Linux the real lookup with child processes that connect to a real HTTP server.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-callers-'));
process.env.TASKDESK_DATA = data;
const lc = await import('./localcaller.ts');
const { until } = await import('./testuntil.ts');
const { ctxOfCaller, checksLocalCaller, withLocalCaller } = await import('./identity.ts');
const { LOCAL_AGENT, LOCAL_CTX, byAgent } = await import('./ctx.ts');
type ProcInfo = import('./localcaller.ts').ProcInfo;
type Rules = import('./localcaller.ts').Rules;

after(() => fs.rmSync(data, { recursive: true, force: true }));

const SELF = 500;
const rules = (o: Partial<Rules> = {}): Rules => ({ self: SELF, personTerminals: new Set(), knownTask: (id) => id === 't1', agentDirs: ['/home/me/.taskdesk', '/home/me/Library/Application Support/Taskdesk/chrome-profile'], ...o });
const procs = (...list: Partial<ProcInfo>[]) => new Map(list.map((p) => [p.pid!, { ppid: 1, task: null, cmd: 'x', ...p } as ProcInfo]));

test('the person: not started by Taskdesk, no task of it, no agent browser (the desktop app, a browser, their own terminal)', () => {
  const t = procs({ pid: 10, ppid: 1, cmd: '/Applications/Taskdesk.app/Contents/MacOS/Taskdesk' }, { pid: 11, ppid: 10, cmd: 'Taskdesk Helper --type=utility --user-data-dir=/home/me/Library/Application Support/Taskdesk' });
  assert.deepEqual(lc.classify([11], t, rules()), { kind: 'person', pid: 11 });
  // Terminal.app → zsh → curl
  const term = procs({ pid: 20, ppid: 1, cmd: '/System/Applications/Utilities/Terminal.app' }, { pid: 21, ppid: 20, cmd: '-zsh' }, { pid: 22, ppid: 21, cmd: 'curl' });
  assert.equal(lc.classify([22], term, rules()).kind, 'person');
});

test('started by Taskdesk: an agent, with the nearest task of this service', () => {
  const t = procs({ pid: SELF, ppid: 1 }, { pid: 30, ppid: SELF, task: 't1', cmd: 'claude --output-format stream-json' }, { pid: 31, ppid: 30, task: 't1', cmd: 'bash' }, { pid: 32, ppid: 31, task: null, cmd: 'curl' });
  assert.deepEqual(lc.classify([32], t, rules()), { kind: 'agent', task: 't1', why: 'started by Taskdesk', pid: 32 });
  // env -u TASKDESK_TASK all the way: still below the service, an agent without a task.
  const bare = procs({ pid: SELF, ppid: 1 }, { pid: 33, ppid: SELF }, { pid: 34, ppid: 33 });
  assert.deepEqual(lc.classify([34], bare, rules()), { kind: 'agent', task: null, why: 'started by Taskdesk', pid: 34 });
  assert.deepEqual(ctxOfCaller(lc.classify([34], bare, rules())), { ...LOCAL_CTX, via: LOCAL_AGENT });
});

test('a daemon that left the tree but kept TASKDESK_TASK of a task here: that task\'s agent', () => {
  const t = procs({ pid: 40, ppid: 1, task: 't1', cmd: 'node server.js' }, { pid: 41, ppid: 40, task: 't1', cmd: 'curl' });
  assert.deepEqual(lc.classify([41], t, rules()), { kind: 'agent', task: 't1', why: 'it carries the TASKDESK_TASK of a task', pid: 41 });
  // A task id this service does not know (an agent of the real service trying a test instance): not this one's agent.
  assert.equal(lc.classify([41], t, rules({ knownTask: () => false })).kind, 'person');
});

test('a terminal the person opened in the app: their own, even below the service; an agent\'s terminal is not', () => {
  const t = procs({ pid: SELF, ppid: 1 }, { pid: 50, ppid: SELF, cmd: '-zsh' }, { pid: 51, ppid: 50, cmd: 'taskdesk something' });
  assert.equal(lc.classify([51], t, rules({ personTerminals: new Set([50]) })).kind, 'person');
  assert.equal(lc.classify([51], t, rules()).kind, 'agent');
});

test('a browser Taskdesk runs for agents is an agent, also when the page is the app itself; the person\'s Chrome is not', () => {
  const chrome = (dir: string) => procs({ pid: 60, ppid: 1, cmd: `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --user-data-dir=${dir} --remote-debugging-port=0` }, { pid: 61, ppid: 60, cmd: 'Google Chrome Helper --type=utility' });
  assert.equal(lc.classify([61], chrome('/home/me/Library/Application Support/Taskdesk/chrome-profile'), rules()).kind, 'agent');
  assert.equal(lc.classify([61], chrome('/home/me/.taskdesk/relogin-chrome'), rules()).kind, 'agent');
  assert.equal(lc.classify([61], chrome('/home/me/Library/Application Support/Google/Chrome'), rules()).kind, 'person');
  assert.equal(lc.classify([61], chrome('/home/me/Library/Application Support/Taskdesk/chrome-profile2'), rules()).kind, 'person');
  assert.equal(lc.agentBrowser('chrome --user-data-dir=/home/me/.taskdesk', ['/home/me/.taskdesk/']), true);
});

test('Linux: a process in the service\'s own cgroup was started by Taskdesk, even after a double fork without the variable', () => {
  const t = procs({ pid: 70, ppid: 1, cgroup: '/system.slice/taskdesk.service' }, { pid: 71, ppid: 1, cgroup: '/system.slice/taskdesk-browser.service/chrome' }, { pid: 72, ppid: 1, cgroup: '/user.slice/user-1000.slice/session-3.scope' });
  const r = rules({ agentCgroups: ['/system.slice/taskdesk.service', '/system.slice/taskdesk-browser.service'] });
  assert.equal(lc.classify([70], t, r).kind, 'agent');
  assert.equal(lc.classify([71], t, r).kind, 'agent');
  assert.equal(lc.classify([72], t, r).kind, 'person');
  assert.equal(lc.inCgroup('/system.slice/taskdesk.service2', '/system.slice/taskdesk.service'), false);
  // Only the service's own unit counts; a test instance in an agent's unit or a login session uses none.
  assert.equal(lc.serviceCgroup('0::/system.slice/taskdesk.service\n'), '/system.slice/taskdesk.service');
  assert.equal(lc.serviceCgroup('0::/taskdesk.slice/taskdesk-agents.slice/td-task-1.service\n'), null);
  assert.equal(lc.serviceCgroup('0::/user.slice/user-1000.slice/session-3.scope\n'), null);
});

test('fails closed: no process, an unreadable one; several holders: the least trusted wins; the service itself', () => {
  assert.equal(lc.classify([], new Map(), rules()).kind, 'agent');
  assert.equal(lc.classify([99], new Map(), rules()).kind, 'agent');
  const t = procs({ pid: SELF, ppid: 1 }, { pid: 80, ppid: 1 }, { pid: 81, ppid: SELF });
  assert.equal(lc.classify([80, 81], t, rules()).kind, 'agent');
  assert.deepEqual(lc.classify([SELF], t, rules()), { kind: 'self' });
  assert.equal(ctxOfCaller({ kind: 'self' }), LOCAL_CTX);
  // A loop in a broken table ends.
  assert.equal(lc.classify([90], procs({ pid: 90, ppid: 91 }, { pid: 91, ppid: 90 }), rules()).kind, 'person');
});

test('an agent caller gets the api tool\'s Ctx, so every "only the person" rule refuses it', () => {
  const ctx = ctxOfCaller({ kind: 'agent', task: 't1', why: '', pid: 1 });
  assert.deepEqual(ctx, { ...LOCAL_CTX, via: 't1' });
  assert.equal(byAgent(ctx), true);
  assert.equal(byAgent(ctxOfCaller({ kind: 'person', pid: 1 })), false);
});

test('parsers: /proc/net/tcp, stat, environ, cgroup, lsof, ps -E', () => {
  assert.equal(lc.tcpHex('127.0.0.1', 5270), '0100007F:1496');
  assert.equal(lc.tcpHex('::ffff:127.0.0.1', 1), '0100007F:0001');
  assert.equal(lc.tcpHex('::1', 1), null);
  const table = [
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
    '   0: 0100007F:1496 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 111 1 0000000000000000 100 0 0 10 0',
    '   1: 0100007F:CB20 0100007F:1496 01 00000000:00000000 00:00000000 00000000  1001        0 222 1 0000000000000000 20 4 30 10 -1',
    '   2: 0100007F:1496 0100007F:CB20 01 00000000:00000000 00:00000000 00000000  1000        0 333 1 0000000000000000 20 4 30 10 -1',
  ].join('\n');
  assert.deepEqual(lc.findTcp(table, '0100007F:CB20', '0100007F:1496'), { uid: 1001, inode: 222 });
  assert.equal(lc.findTcp(table, '0100007F:CB21', '0100007F:1496'), null);
  assert.equal(lc.ppidOfStat('123 (a (b) c) S 45 123 123 0'), 45);
  assert.equal(lc.taskOfEnviron('A=1\0TASKDESK_TASK=abc\0B=2\0'), 'abc');
  assert.equal(lc.taskOfEnviron('A=1\0'), null);
  assert.equal(lc.cgroupOf('0::/system.slice/taskdesk.service\n'), '/system.slice/taskdesk.service');
  const lsof = ['p300', 'f12', 'n127.0.0.1:5270->127.0.0.1:52000', 'n127.0.0.1:5270->127.0.0.1:52001', 'p400', 'f5', 'n127.0.0.1:52000->127.0.0.1:5270', 'p401', 'f7', 'n127.0.0.1:52001->127.0.0.1:5270', 'f8', 'n127.0.0.1:52002->127.0.0.1:9999'].join('\n');
  assert.deepEqual([...lc.parseLsof(lsof, 5270)], [[52000, [400]], [52001, [401]]]);
  const ps = lc.parsePsAll('  400     1 /usr/bin/curl -s http://x PATH=/bin TASKDESK_TASK=t1 HOME=/h\n  401   400 bash\n');
  assert.deepEqual(ps.get(400), { pid: 400, ppid: 1, task: 't1', cmd: '/usr/bin/curl -s http://x PATH=/bin TASKDESK_TASK=t1 HOME=/h' });
  assert.equal(ps.get(401)?.task, null);
});

test('who checks: only single-user TCP callers, and TASKDESK_LOCAL_CALLERS=off turns it off', () => {
  const req = { socket: { server: { address: () => ({ port: 1 }) } } } as unknown as http.IncomingMessage;
  assert.equal(checksLocalCaller(req, {}), true);
  assert.equal(checksLocalCaller(req, { TASKDESK_LOCAL_CALLERS: 'off' }), false);
  const viaSocket = { socket: { server: { address: () => '/run/x.sock' } } } as unknown as http.IncomingMessage;
  assert.equal(checksLocalCaller(viaSocket, {}), false);
});

// --- per connection: one lookup, fail-safe for the person -----------------------------------------------------------

const fakeSock = () => ({ remoteAddress: '127.0.0.1', remotePort: 50000, localAddress: '127.0.0.1', localPort: 5270 }) as unknown as net.Socket;
const personFound = { peers: [11], procs: procs({ pid: 10, ppid: 1, cmd: 'Taskdesk' }, { pid: 11, ppid: 10, cmd: 'Taskdesk Helper --type=utility' }) };

test('one lookup per connection: keep-alive requests reuse the answer', async () => {
  let n = 0;
  const sock = fakeSock();
  const o = { platform: 'darwin' as const, lookup: async () => (n++, personFound) };
  assert.equal((await lc.callerOf(sock, () => rules(), o)).kind, 'person');
  assert.equal((await lc.callerOf(sock, () => rules(), o)).kind, 'person');
  assert.equal(n, 1);
  // Another connection looks again.
  await lc.callerOf(fakeSock(), () => rules(), o);
  assert.equal(n, 2);
});

test('a lookup that fails is tried once more, so one hiccup does not refuse the person', async () => {
  let n = 0;
  const o = { platform: 'darwin' as const, lookup: async () => { if (n++ === 0) throw new Error('lsof busy'); return personFound; } };
  assert.equal((await lc.callerOf(fakeSock(), () => rules(), o)).kind, 'person');
  assert.equal(n, 2);
});

test('a lookup that keeps failing: an agent for this request only, never kept; the next request looks again', async () => {
  let fail = true;
  let n = 0;
  const sock = fakeSock();
  const o = { platform: 'darwin' as const, lookup: async () => { n++; if (fail) throw new Error('lsof missing'); return personFound; } };
  const c = await lc.callerOf(sock, () => rules(), o);
  assert.equal(c.kind, 'agent');
  assert.equal(c.kind === 'agent' && c.failed, true);
  assert.deepEqual(ctxOfCaller(c), { ...LOCAL_CTX, via: LOCAL_AGENT });
  fail = false;
  assert.equal((await lc.callerOf(sock, () => rules(), o)).kind, 'person', 'the same connection is the person once a lookup works');
  assert.equal(n, 3);
});

test('a slow lookup does not hold the request: after the time limit it goes on as an agent, and is not kept', async () => {
  const sock = fakeSock();
  let slow = true;
  const o = { platform: 'darwin' as const, ms: 50, lookup: () => (slow ? new Promise<typeof personFound>((r) => setTimeout(() => r(personFound), 300)) : Promise.resolve(personFound)) };
  const t0 = Date.now();
  const c = await lc.callerOf(sock, () => rules(), o);
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(c.kind === 'agent' && c.failed, true);
  slow = false;
  assert.equal((await lc.callerOf(sock, () => rules(), o)).kind, 'person');
});

test('no process holds the connection (another user, gone): an agent, not kept', async () => {
  let peers: number[] = [];
  const sock = fakeSock();
  const o = { platform: 'linux' as const, lookup: async () => ({ peers, procs: personFound.procs }) };
  assert.equal((await lc.callerOf(sock, () => rules(), o)).kind, 'agent');
  peers = [11];
  assert.equal((await lc.callerOf(sock, () => rules(), o)).kind, 'person');
});

test('trustRoot: only when asked and only for root (the network node on a single-user server)', async () => {
  const none = (owner: number) => async () => ({ peers: [] as number[], procs: new Map<number, ProcInfo>(), owner });
  const o = (owner: number, trustRoot?: boolean) => ({ platform: 'linux' as const, lookup: none(owner), trustRoot });
  assert.equal((await lc.callerOf(fakeSock(), () => rules(), o(0, true))).kind, 'person');
  assert.equal((await lc.callerOf(fakeSock(), () => rules(), o(0))).kind, 'agent');
  assert.equal((await lc.callerOf(fakeSock(), () => rules(), o(1234, true))).kind, 'agent');
});

test('WSL: a connection through the localhost relay (socket of root) stays an agent and the log says why (#2148)', async () => {
  // Windows' browser and a Windows program an agent starts through interop both come in as root: never trusted.
  let owner: number | undefined = 0;
  let n = 0;
  const sock = fakeSock();
  const o = { platform: 'linux' as const, lookup: async () => (n++, { peers: [], procs: new Map<number, ProcInfo>(), owner }) };
  const c = await lc.callerOf(sock, () => rules(), o);
  assert.equal(c.kind, 'agent');
  assert.equal(c.kind === 'agent' && c.failed, true);
  assert.match(c.kind === 'agent' ? c.why : '', /belongs to root.*WSL.*docs\/windows-wsl\.md/);
  assert.equal(ctxOfCaller(c).via, LOCAL_AGENT);
  // Not kept: the next request looks again.
  owner = 1234;
  const d = await lc.callerOf(sock, () => rules(), o);
  assert.match(d.kind === 'agent' ? d.why : '', /another user \(uid 1234\)/);
  assert.equal(n, 4);
});

test('the log names who owns a socket no process of this user holds', () => {
  assert.equal(lc.noPeerWhy(undefined, 1000), 'no process of this user holds the connection');
  assert.equal(lc.noPeerWhy(1000, 1000), 'no process of this user holds the connection');
  assert.match(lc.noPeerWhy(0, 1000), /belongs to root/);
  assert.equal(lc.noPeerWhy(1001, 1000), 'the connection belongs to another user (uid 1001)');
});

test('an agent found once stays an agent for the connection (its answer is kept)', async () => {
  let n = 0;
  const sock = fakeSock();
  const t = procs({ pid: SELF, ppid: 1 }, { pid: 30, ppid: SELF, task: 't1' });
  const o = { platform: 'linux' as const, lookup: async () => (n++, { peers: [30], procs: t }) };
  assert.deepEqual(ctxOfCaller(await lc.callerOf(sock, () => rules(), o)), { ...LOCAL_CTX, via: 't1' });
  await lc.callerOf(sock, () => rules(), o);
  assert.equal(n, 1);
});

test('macOS: a burst of connections shares snapshots: at most two lsof + ps runs, each newer than the connection', async () => {
  lc._resetMac();
  let runs = 0;
  const gates: Array<() => void> = [];
  const take = () => {
    runs++;
    const at = Date.now();
    return new Promise<{ at: number; ports: Map<number, number[]>; procs: Map<number, ProcInfo> }>((r) => gates.push(() => r({ at, ports: new Map(), procs: new Map() })));
  };
  const t0 = Date.now();
  const first = lc.macSnapshot(t0, take);
  // Five connections open while the first runs: they are newer than it, so they wait for one shared next run.
  const later = [1, 2, 3, 4, 5].map(() => lc.macSnapshot(t0 + 1000, take));
  assert.equal(runs, 1);
  gates.shift()!();
  await first;
  await until('the shared next run starts', () => runs === 2, 2000);
  gates.shift()!();
  const snaps = await Promise.all(later);
  assert.ok(snaps.every((s) => s === snaps[0]));
  // A connection older than the newest snapshot just uses it.
  assert.equal(await lc.macSnapshot(0, take), snaps[0]);
  assert.equal(runs, 2);
  lc._resetMac();
});

// --- Linux: real processes ----------------------------------------------------------------------------------------

const linux = process.platform === 'linux';

/** A server whose handler reports the Ctx withLocalCaller gives the request. The request stays open until it answers. */
async function server(r: () => Rules) {
  const s = http.createServer((req, res) => {
    void withLocalCaller(req, LOCAL_CTX, r).then((ctx) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(ctx));
    });
  });
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve));
  return { s, port: (s.address() as net.AddressInfo).port };
}

/** A child node process that calls the server and prints the answer. */
function call(port: number, env: NodeJS.ProcessEnv, viaShell = false): { child: ChildProcess; out: Promise<string> } {
  const js = `require('http').get('http://127.0.0.1:${port}/', (r) => { let d=''; r.on('data', (c) => d += c); r.on('end', () => { process.stdout.write(d); }); })`;
  const child = viaShell
    ? spawn('/bin/sh', ['-c', `exec "${process.execPath}" -e "$JS"`], { env: { ...env, JS: js }, stdio: ['ignore', 'pipe', 'inherit'] })
    : spawn(process.execPath, ['-e', js], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  const out = new Promise<string>((resolve, reject) => {
    let d = '';
    child.stdout!.on('data', (c) => (d += c));
    child.on('exit', () => resolve(d));
    child.on('error', reject);
  });
  return { child, out };
}

const baseEnv = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: os.homedir() };

test('Linux: a child of the service (its own pid as `self`) is an agent of the task in its TASKDESK_TASK', { skip: !linux }, async () => {
  const { s, port } = await server(() => rules({ self: process.pid, knownTask: (id) => id === 'task-a' }));
  try {
    const ctx = JSON.parse(await call(port, { ...baseEnv, TASKDESK_TASK: 'task-a' }).out);
    assert.deepEqual(ctx, { ...LOCAL_CTX, via: 'task-a' });
    // Without the variable: still started by "Taskdesk" (this test process), an agent of no known task.
    assert.deepEqual(JSON.parse(await call(port, baseEnv).out), { ...LOCAL_CTX, via: LOCAL_AGENT });
  } finally {
    s.close();
  }
});

test('Linux: the lookup finds the real calling process; not below the service and no task: the person', { skip: !linux }, async () => {
  let seen: number[] = [];
  const { s, port } = await server(() => rules({ self: -1, knownTask: (id) => id === 'task-b' }));
  const s2 = http.createServer((req, res) => {
    const { remoteAddress, remotePort, localAddress, localPort } = req.socket;
    void lc.lookupLinux(remoteAddress!, remotePort!, localAddress!, localPort!).then((f) => {
      seen = f.peers;
      res.end('{}');
    });
  });
  await new Promise<void>((resolve) => s2.listen(0, '127.0.0.1', resolve));
  try {
    const c = call((s2.address() as net.AddressInfo).port, baseEnv, true);
    await c.out;
    assert.deepEqual(seen, [c.child.pid], 'the peer is the child itself (exec from sh keeps the pid)');
    assert.deepEqual(JSON.parse(await call(port, baseEnv).out), LOCAL_CTX);
    assert.deepEqual(JSON.parse(await call(port, { ...baseEnv, TASKDESK_TASK: 'task-b' }).out), { ...LOCAL_CTX, via: 'task-b' });
    // A task id this service does not know: not its agent.
    assert.deepEqual(JSON.parse(await call(port, { ...baseEnv, TASKDESK_TASK: 'elsewhere' }).out), LOCAL_CTX);
  } finally {
    s.close();
    s2.close();
  }
});

test('Linux: a caller below a terminal the person opened is the person', { skip: !linux }, async () => {
  let shell = 0;
  const { s, port } = await server(() => rules({ self: process.pid, personTerminals: new Set([shell]) }));
  try {
    // sh (the "terminal") runs node as its child (no exec: `; true` keeps sh as the parent).
    const js = `require('http').get('http://127.0.0.1:${port}/', (r) => { let d=''; r.on('data', (c) => d += c); r.on('end', () => process.stdout.write(d)); })`;
    const sh = spawn('/bin/sh', ['-c', `"${process.execPath}" -e "$JS"; true`], { env: { ...baseEnv, JS: js }, stdio: ['ignore', 'pipe', 'inherit'] });
    shell = sh.pid!;
    let d = '';
    sh.stdout!.on('data', (c) => (d += c));
    await new Promise((resolve) => sh.on('exit', resolve));
    assert.deepEqual(JSON.parse(d), LOCAL_CTX);
  } finally {
    s.close();
  }
});

test('unixCallerOf: another user is no agent, a failed lookup is one, off Linux there is no lookup', async () => {
  const { unixCallerOf, agentPeer } = await import('./localcaller.ts');
  const net = await import('node:net');
  const rules = () => ({ self: process.pid, personTerminals: new Set<number>(), knownTask: () => true, agentDirs: [] });
  const root = new net.Socket();
  assert.deepEqual(await unixCallerOf(root, rules, { platform: 'linux', uid: 1000, cred: async () => ({ pid: 1, uid: 0 }) }), { kind: 'other-user', uid: 0 });
  assert.equal(agentPeer(root), false);
  const broken = new net.Socket();
  const c = await unixCallerOf(broken, rules, { platform: 'linux', uid: 1000, cred: async () => Promise.reject(new Error('no perl')) });
  assert.equal(c?.kind, 'agent');
  assert.equal(agentPeer(broken), true);
  // The next request of that connection looks again.
  assert.deepEqual(await unixCallerOf(broken, rules, { platform: 'linux', uid: 1000, cred: async () => ({ pid: 1, uid: 0 }) }), { kind: 'other-user', uid: 0 });
  assert.equal(agentPeer(broken), false);
  assert.equal(unixCallerOf(new net.Socket(), rules, { platform: 'darwin' }), null);
});
