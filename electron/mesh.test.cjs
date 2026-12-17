const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const m = require('./mesh.cjs');

const CODE = 'taskdesk://join?control=https%3A%2F%2Fmesh.example.com&target=taskdesk.mesh.internal%3A80&key=hskey-auth-0123456789abcdef';

test('an invite link: control, target and key, checked', () => {
  assert.equal(m.looksLikeJoin(`  ${CODE}\n`), true);
  assert.equal(m.looksLikeJoin('https://taskdesk.example.com'), false);
  assert.deepEqual(m.parseJoin(` ${CODE} `), { control: 'https://mesh.example.com', target: 'taskdesk.mesh.internal:80', key: 'hskey-auth-0123456789abcdef' });
  assert.throws(() => m.parseJoin('https://x'), /not an invite link/);
  assert.throws(() => m.parseJoin(CODE.replace('https%3A', 'http%3A')), /server address/);
  assert.throws(() => m.parseJoin(CODE.replace('mesh.example.com', 'mesh.example.com%2Fpath')), /server address/);
  assert.throws(() => m.parseJoin(CODE.replace('%3A80', '')), /names no server/);
  assert.throws(() => m.parseJoin(CODE.replace('taskdesk.mesh', 'a%20b.mesh')), /names no server/);
  assert.throws(() => m.parseJoin(CODE.replace(/key=.*/, 'key=x')), /valid key/);
  assert.throws(() => m.parseJoin(CODE.replace(/key=.*/, 'key=abcdefgh%20--state')), /valid key/);
  // http only for a control on this computer (the end-to-end test).
  assert.equal(m.parseJoin(CODE.replace('https%3A%2F%2Fmesh.example.com', 'http%3A%2F%2F127.0.0.1%3A8080')).control, 'http://127.0.0.1:8080');
});

test('names, folders and ports', () => {
  assert.equal(m.serverName('taskdesk.mesh.internal:80'), 'taskdesk.mesh.internal');
  assert.equal(m.serverName('taskdesk.mesh.internal:5272'), 'taskdesk.mesh.internal:5272');
  assert.equal(m.sshTarget('taskdesk.mesh.internal:80'), 'taskdesk.mesh.internal:22');
  assert.equal(m.sshCommand('127.0.0.1:22222'), 'ssh -p 22222 root@127.0.0.1');
  assert.equal(m.sshCommand('0.0.0.0:22222'), '');
  assert.equal(m.stateDir('/u', 'https://Mesh.Example.com:8443'), path.join('/u', 'mesh', 'mesh.example.com_8443'));
  assert.equal(m.deviceName('Janiks-MacBook-Pro.local'), 'janiks-macbook-pro');
  assert.equal(m.deviceName('DESKTOP_42 ÄB'), 'desktop-42-b');
  assert.equal(m.deviceName(''), 'computer');
  assert.equal(m.randomPort(() => 0), m.PORT_MIN);
  assert.equal(m.randomPort(() => 0.9999999), m.PORT_MAX);
  assert.equal(m.binName('win32'), 'taskdesk-net.exe');
  assert.equal(m.binName('linux'), 'taskdesk-net');
  assert.equal(m.helperPath('/app', { platform: 'linux', exists: () => false }), null);
  assert.equal(m.helperPath('/app', { platform: 'linux', exists: () => true }), path.join('/app', 'taskdesk-net'));
});

test('freePort keeps the saved port while it is free, else picks another', async () => {
  assert.equal(await m.freePort(31000, { isFree: async () => true }), 31000);
  const busy = new Set([31000]);
  const p = await m.freePort(31000, { isFree: async (x) => !busy.has(x), random: () => 0.5 });
  assert.notEqual(p, 31000);
  assert.ok(p >= m.PORT_MIN && p <= m.PORT_MAX);
  await assert.rejects(m.freePort(31000, { isFree: async () => false }), /No free port/);
  assert.equal(typeof (await m.portFree(0)), 'boolean');
});

test('the key never goes on the command line', () => {
  const a = m.helperArgs({ control: 'https://mesh.example.com', target: 't:80', state: '/s', hostname: 'pc', port: 31000, key: 'secret-key-123' });
  assert.ok(!a.join(' ').includes('secret-key-123'));
  assert.ok(a.includes('--authkey-stdin'));
  assert.deepEqual(a.slice(-3), ['--listen', '127.0.0.1:31000', '--authkey-stdin']);
  assert.ok(!m.helperArgs({ control: 'c', target: 't:80', state: '/s', hostname: 'pc', port: 1 }).includes('--authkey-stdin'));
  const withSsh = m.helperArgs({ control: 'c', target: 't:80', state: '/s', hostname: 'pc', port: 1, sshListen: '127.0.0.1:0', sshTarget: 't:22' });
  assert.deepEqual(withSsh.slice(-4), ['--ssh-listen', '127.0.0.1:0', '--ssh-target', 't:22']);
});

test('the helper\'s first line and its errors', () => {
  const secret = 'ab'.repeat(32);
  assert.deepEqual(m.parseReady(`{"listen":"127.0.0.1:31000","secret":"${secret}","ip":"100.64.0.5"}\n`), { listen: '127.0.0.1:31000', secret, ip: '100.64.0.5' });
  assert.deepEqual(m.parseReady(`{"listen":"127.0.0.1:31000","secret":"${secret}","ip":"100.64.0.5","ssh":"127.0.0.1:22222"}\n`), { listen: '127.0.0.1:31000', secret, ip: '100.64.0.5', ssh: '127.0.0.1:22222' });
  assert.equal(m.parseReady(`{"listen":"127.0.0.1:31000","secret":"${secret}","ip":"100.64.0.5","ssh":"0.0.0.0:22222"}\n`).ssh, undefined);
  assert.equal(m.parseReady('{"listen":"0.0.0.0:1","secret":"ab"}'), null);
  assert.equal(m.parseReady('hello'), null);
  assert.match(m.errorText('2026/12/07 10:00:00 meshclient: up: invalid key: authkey expired\n', 1), /expired/);
  assert.match(m.errorText('listen tcp 127.0.0.1:31000: bind: address already in use', 1), /port/);
  assert.match(m.errorText('', 2), /exit 2/);
});

/** A fake helper process: records stdin, answers what the test says. */
function fakeSpawn(answer) {
  const calls = [];
  const spawnImpl = (bin, args) => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => child.emit('exit', null);
    const call = { bin, args, stdin: '', ended: false };
    child.stdin.on('data', (d) => (call.stdin += d));
    child.stdin.on('finish', () => (call.ended = true));
    calls.push(call);
    setImmediate(() => answer(child));
    return child;
  };
  return { calls, spawnImpl };
}

test('start: the key on stdin, the first line resolves, stop closes stdin', async () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mesh-'));
  const secret = 'cd'.repeat(32);
  const f = fakeSpawn((c) => c.stdout.write(`{"listen":"127.0.0.1:31000","secret":"${secret}","ip":"100.64.0.9"}\n`));
  const n = await m.start({ bin: '/bin/taskdesk-net', control: 'https://mesh.example.com', target: 't:80', state, hostname: 'pc', port: 31000, key: 'the-join-key', spawnImpl: f.spawnImpl });
  assert.equal(n.secret, secret);
  assert.equal(n.listen, '127.0.0.1:31000');
  assert.equal(f.calls[0].stdin, 'the-join-key\n');
  assert.equal(f.calls[0].ended, false);
  n.stop();
  await new Promise((r) => setImmediate(r));
  assert.equal(f.calls[0].ended, true);
  fs.rmSync(state, { recursive: true, force: true });
});

test('start: an exit before the first line rejects with the helper\'s reason', async () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mesh-'));
  const f = fakeSpawn((c) => {
    c.stderr.write('up: invalid key: authkey not valid\n');
    setImmediate(() => c.emit('exit', 1));
  });
  await assert.rejects(m.start({ bin: '/x', control: 'https://c', target: 't:80', state, port: 1, key: 'k', spawnImpl: f.spawnImpl }), /expired/);
  await assert.rejects(m.start({ bin: null, control: 'https://c', target: 't:80', state, port: 1 }), /no Taskdesk network helper/);
  const slow = fakeSpawn(() => {});
  await assert.rejects(m.start({ bin: '/x', control: 'https://c', target: 't:80', state, port: 1, timeoutMs: 20, spawnImpl: slow.spawnImpl }), /in time/);
  fs.rmSync(state, { recursive: true, force: true });
});

test('the secret goes only to the proxy, also for its WebSocket', () => {
  const origin = 'http://127.0.0.1:31000';
  assert.deepEqual(m.withSecret({ A: '1' }, 'http://127.0.0.1:31000/api/tasks', origin, 's'), { A: '1', 'X-Taskdesk-Net': 's' });
  assert.deepEqual(m.withSecret({}, 'ws://127.0.0.1:31000/ws', origin, 's'), { 'X-Taskdesk-Net': 's' });
  assert.deepEqual(m.withSecret({}, 'http://127.0.0.1:5270/', origin, 's'), {});
  assert.deepEqual(m.withSecret({}, 'https://example.com/', origin, 's'), {});
  assert.deepEqual(m.withSecret({}, 'http://127.0.0.1:31000/', origin, ''), {});
  assert.equal(m.firstPage(origin, 'ab'), 'http://127.0.0.1:31000/?taskdesk-net=ab');
});

test('the live file for the Mac\'s own service: this person only, gone at quit', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mesh-'));
  const f = path.join(dir, 'mesh-live.json');
  m.writeLive(f, { url: 'http://127.0.0.1:31000', secret: 'ab' });
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).secret, 'ab');
  // For the kit (kit/lib/meshlive.mjs): the SSH forward, the server's name and the Chrome relay, when there.
  m.writeLive(f, { url: 'http://127.0.0.1:31000', secret: 'ab', ssh: '127.0.0.1:31022', name: 'taskdesk.mesh.internal', chromePort: 41000, hostKeys: ['ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample'] });
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.equal(j.ssh, '127.0.0.1:31022');
  assert.equal(j.name, 'taskdesk.mesh.internal');
  assert.equal(j.chromePort, 41000);
  assert.deepEqual(j.hostKeys, ['ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample']);
  assert.equal(j.pid, process.pid, 'the kit checks the app still runs');
  if (process.platform !== 'win32') assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  m.removeLive(f);
  assert.equal(fs.existsSync(f), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('waitPortFree waits for the last run\'s helper to let go of its port, then gives up', async () => {
  let t = 0;
  const clock = { now: () => t, sleep: async (ms) => void (t += ms) };
  let freeAt = 1000;
  assert.equal(await m.waitPortFree(30000, 10_000, { ...clock, isFree: async () => t >= freeAt }), true);
  t = 0;
  freeAt = Infinity;
  assert.equal(await m.waitPortFree(30000, 2000, { ...clock, isFree: async () => t >= freeAt }), false);
  assert.ok(t >= 2000);
});

test('afterWake: the helper starts again only when the network is up and every probe of the server failed', async () => {
  let t = 0;
  const clock = { now: () => t, sleep: async (ms) => void (t += ms) };
  // The server answers through the helper: nothing to do.
  assert.equal(await m.afterWake({ ...clock, online: () => true, probe: async () => true }), 'ok');
  // The first probe fails (the network still settles), the second gets through: no restart.
  let n = 0;
  assert.equal(await m.afterWake({ ...clock, online: () => true, probe: async () => ++n > 1 }), 'ok');
  // Every probe fails or throws (a timeout, the proxy's 502): start the helper again, after WAKE_PROBES tries.
  n = 0;
  assert.equal(
    await m.afterWake({
      ...clock,
      online: () => true,
      probe: async () => {
        n++;
        throw new Error('timeout');
      },
    }),
    'restart',
  );
  assert.equal(n, 2);
  // No network yet: wait for it, then probe.
  t = 0;
  assert.equal(await m.afterWake({ ...clock, online: () => t >= 3000, probe: async () => true }), 'ok');
  assert.ok(t >= 3000);
  // No network at all: no restart (a new helper would not get through either), the next wake or retry decides.
  t = 0;
  n = 0;
  assert.equal(await m.afterWake({ ...clock, online: () => false, probe: async () => (n++, false) }), 'offline');
  assert.equal(n, 0);
  assert.ok(t >= 15_000);
});

test('probeAnswered: proxy 502 with X-Taskdesk-Net-Error means stuck; any real server HTTP response means reachable', () => {
  const hdrs = (v) => ({ get: (k) => (k.toLowerCase() === 'x-taskdesk-net-error' ? v : null) });
  assert.equal(m.probeAnswered({ status: 200, headers: hdrs(null) }), true);
  assert.equal(m.probeAnswered({ status: 302, headers: hdrs(null) }), true);
  // A server's own 500/502/503 without X-Taskdesk-Net-Error came from the server, so the helper is not stuck.
  assert.equal(m.probeAnswered({ status: 500, headers: hdrs(null) }), true);
  assert.equal(m.probeAnswered({ status: 502, headers: hdrs(null) }), true);
  assert.equal(m.probeAnswered({ status: 503, headers: hdrs(null) }), true);
  // The helper's own 502 sets X-Taskdesk-Net-Error ("unreachable" or "broken").
  assert.equal(m.probeAnswered({ status: 502, headers: hdrs('unreachable') }), false);
  assert.equal(m.probeAnswered({ status: 502, headers: hdrs('broken') }), false);
  assert.equal(m.probeAnswered(null), false);
});

test('networkKey: fingerprints non-internal, non-link-local addresses deterministically', () => {
  const k1 = m.networkKey({
    lo0: [{ address: '127.0.0.1', internal: true }],
    en0: [
      { address: 'fe80::1', internal: false },
      { address: '169.254.1.2', internal: false },
      { address: '192.168.1.10', internal: false },
    ],
    utun3: [{ address: '10.0.0.2', internal: false }],
  });
  assert.equal(k1, 'en0:192.168.1.10,utun3:10.0.0.2');
  const k2 = m.networkKey({
    en0: [{ address: '172.20.10.4', internal: false }],
  });
  assert.notEqual(k1, k2);
  assert.equal(m.networkKey({ lo0: [{ address: '127.0.0.1', internal: true }] }), '');
});

test('createStuckTracker: restarts after STUCK_MS of meshroute while online, rate-limited by cooldown, reset on ok/offline/http', () => {
  let t = 1000;
  const tracker = m.createStuckTracker({ stuckMs: 20_000, cooldownMs: 60_000, now: () => t });
  const stuck = { verdict: 'server', reason: 'meshroute' };
  // First meshroute starts the timer, does not restart immediately.
  assert.equal(tracker.noteReport(stuck), false);
  t += 19_000;
  assert.equal(tracker.noteReport(stuck), false);
  t += 1_000;
  assert.equal(tracker.noteReport(stuck), true);
  // During cooldown, even after another 20 s of meshroute, no second restart yet.
  t += 5_000;
  assert.equal(tracker.noteReport(stuck), false);
  t += 25_000;
  assert.equal(tracker.noteReport(stuck), false);
  // Once cooldown (60 s from last restart) passes, the next meshroute triggers again.
  t += 30_000;
  assert.equal(tracker.noteReport(stuck), true);
  // Offline, ok, real server http 5xx, or firewall blocked reset the stuck timer.
  t += 70_000;
  assert.equal(tracker.noteReport(stuck), false);
  t += 15_000;
  assert.equal(tracker.noteReport({ verdict: 'offline', reason: null }), false);
  t += 10_000;
  assert.equal(tracker.noteReport(stuck), false); // restarted clock, only 0 s elapsed
  t += 15_000;
  assert.equal(tracker.noteReport({ verdict: 'server', reason: 'http' }), false);
  t += 10_000;
  assert.equal(tracker.noteReport(stuck), false);
  // External restart (e.g. wake/network recovery) also resets the timer and starts cooldown.
  t += 20_000;
  tracker.noteRestart();
  assert.equal(tracker.noteReport(stuck), false);
  t += 25_000;
  assert.equal(tracker.noteReport(stuck), false);
  t += 35_000;
  assert.equal(tracker.noteReport(stuck), true);
});

test('portPlan: never another port (and so no restart of the app) while the app quits (#926, #919)', () => {
  assert.equal(m.portPlan({ free: true }), 'start');
  assert.equal(m.portPlan({ free: false }), 'move');
  // The quit's own helper still holds the port: moving now would start the app again in the middle of an update.
  assert.equal(m.portPlan({ free: false, quitting: true }), 'none');
  assert.equal(m.portPlan({ free: true, quitting: true }), 'none');
});

test('a join comes up in a fresh folder; only a join that worked replaces the old node\'s folder (#1112)', () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mesh-'));
  const state = m.stateDir(userData, 'https://mesh.example.com');
  assert.equal(m.joinDir(state), `${state}.join`);
  // The admin's node of before.
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(path.join(state, 'tailscaled.state'), 'admin');
  assert.equal(m.hasNode(state), true);
  // A cut-off join of before is thrown away: the new node starts on no keys at all.
  fs.mkdirSync(m.joinDir(state), { recursive: true });
  fs.writeFileSync(path.join(m.joinDir(state), 'tailscaled.state'), 'half');
  const fresh = m.freshJoinDir(state);
  assert.equal(fresh, m.joinDir(state));
  assert.deepEqual(fs.readdirSync(fresh), []);
  assert.equal(m.hasNode(fresh), false);
  // A join that failed: the old node is untouched (the app goes back to it).
  assert.equal(fs.readFileSync(path.join(state, 'tailscaled.state'), 'utf8'), 'admin');
  // A join that worked: its folder is the server's folder now, the old keys are gone.
  fs.writeFileSync(path.join(fresh, 'tailscaled.state'), 'second person');
  m.replaceState(state);
  assert.equal(fs.readFileSync(path.join(state, 'tailscaled.state'), 'utf8'), 'second person');
  assert.equal(fs.existsSync(m.joinDir(state)), false);
  // The first join of this server: no old folder to replace.
  const other = m.stateDir(userData, 'https://other.example.com');
  m.freshJoinDir(other);
  assert.equal(m.hasNode(other), false);
  m.replaceState(other);
  assert.equal(fs.existsSync(other), true);
  fs.rmSync(userData, { recursive: true, force: true });
});

test('logout: the old node leaves the network, best effort (#1112)', async () => {
  assert.deepEqual(m.logoutArgs({ control: 'https://c', state: '/s', hostname: 'pc' }), ['--control', 'https://c', '--state', '/s', '--hostname', 'pc', '--logout']);
  const ok = fakeSpawn((c) => c.emit('exit', 0));
  assert.deepEqual(await m.logout({ bin: '/x', control: 'https://c', state: '/s', hostname: 'pc', spawnImpl: ok.spawnImpl }), { ok: true, why: '' });
  assert.ok(ok.calls[0].args.includes('--logout'));
  const bad = fakeSpawn((c) => {
    c.stderr.write('meshclient: logging the old node out: connection refused\n');
    setImmediate(() => c.emit('exit', 1));
  });
  const r = await m.logout({ bin: '/x', control: 'https://c', state: '/s', spawnImpl: bad.spawnImpl });
  assert.equal(r.ok, false);
  assert.match(r.why, /connection refused/);
  const slow = fakeSpawn(() => {});
  assert.deepEqual(await m.logout({ bin: '/x', control: 'https://c', state: '/s', timeoutMs: 20, spawnImpl: slow.spawnImpl }), { ok: false, why: 'timed out' });
  assert.equal((await m.logout({ bin: null, control: 'https://c', state: '/s' })).ok, false);
});

test('shareOrigin, parseShareUrl and per-share withSecret scoping (#1240)', () => {
  const id = '0123456789abcdef';
  const shareUrl = m.shareOrigin('http://127.0.0.1:23456', id);
  assert.equal(shareUrl, `http://${id}.share.localhost:23456`);
  assert.equal(m.shareOrigin('https://box.tailxxxx.ts.net', id), null);
  assert.equal(m.shareOrigin('http://127.0.0.1:23456', 'bad!id'), null);

  assert.equal(m.parseShareUrl(`taskdesk://share/${id}`, 'http://127.0.0.1:23456'), id);
  assert.equal(m.parseShareUrl(`http://${id}.share.localhost:23456/app`, 'http://127.0.0.1:23456'), id);
  assert.equal(m.parseShareUrl(`http://127.0.0.1:23456/s/${id}/`, 'http://127.0.0.1:23456'), id);
  assert.equal(m.parseShareUrl(`http://${id}.share.localhost:9999/`, 'http://127.0.0.1:23456'), null);

  // Share window's webRequest hook sends X-Taskdesk-Net ONLY to the share's own origin, never to Taskdesk's main origin.
  const secret = 's'.repeat(64);
  assert.equal(m.withSecret({}, `${shareUrl}/index.html`, shareUrl, secret)[m.HEADER], secret);
  assert.equal(m.withSecret({}, 'http://127.0.0.1:23456/api/tasks', shareUrl, secret)[m.HEADER], undefined);
  assert.equal(m.withSecret({}, 'ws://127.0.0.1:23456/ws', shareUrl, secret)[m.HEADER], undefined);
});

test('the deep link taskdesk://netshare/<id>; the preview session sends the secret only to share origins on the proxy', () => {
  const id = '0123456789abcdef';
  const base = 'http://127.0.0.1:23456';
  assert.equal(m.parseShareUrl(`taskdesk://netshare/${id}`, base), id);
  assert.equal(m.parseShareUrl('taskdesk://share?id=7D9F3A2E-1C4B-4E8A-9F00-123456789ABC', base), null);
  const secret = 's'.repeat(64);
  const h = { Accept: '*/*' };
  assert.equal(m.withShareSecret(h, `http://${id}.share.localhost:23456/app`, base, secret)[m.HEADER], secret);
  assert.equal(m.withShareSecret(h, `ws://${id}.share.localhost:23456/hmr`, base, secret)[m.HEADER], secret);
  assert.equal(m.withShareSecret(h, `${base}/api/tasks`, base, secret)[m.HEADER], undefined, 'never Taskdesk itself');
  assert.equal(m.withShareSecret(h, `http://${id}.share.localhost:9999/`, base, secret)[m.HEADER], undefined, 'another port');
  assert.equal(m.withShareSecret(h, 'https://claude.ai/', base, secret)[m.HEADER], undefined);
  assert.equal(m.withShareSecret(h, `http://${id}.share.localhost:23456/`, 'https://box.tailxxxx.ts.net', secret)[m.HEADER], undefined, 'not on the proxy');
  assert.equal(m.withShareSecret(h, `http://${id}.share.localhost:23456/`, base, undefined), h);
});

test('a share window stays on its share: its own origin or /s/<id>/, every other address goes to the browser', () => {
  const id = 'abcdef0123456789';
  const local = 'http://127.0.0.1:23456';
  assert.equal(m.staysInShare(`http://${id}.share.localhost:23456/`, local, id), true);
  assert.equal(m.staysInShare(`http://${id}.share.localhost:23456/page?x=1#y`, local, id), true);
  assert.equal(m.staysInShare(`http://ffffff0123456789.share.localhost:23456/`, local, id), false);
  assert.equal(m.staysInShare(`http://${id}.share.localhost:9999/`, local, id), false);
  assert.equal(m.staysInShare('https://login.example/', local, id), false);
  assert.equal(m.staysInShare(`${local}/`, local, id), false);
  // Without a share origin (a server reached over https): the server's /s/<id>/ only.
  const remote = 'https://box.tailxxxx.ts.net';
  assert.equal(m.staysInShare(`${remote}/s/${id}/`, remote, id), true);
  assert.equal(m.staysInShare(`${remote}/s/${id}/sub/page`, remote, id), true);
  assert.equal(m.staysInShare(`${remote}/s/ffffff0123456789/`, remote, id), false);
  assert.equal(m.staysInShare(`${remote}/api/tasks`, remote, id), false);
  assert.equal(m.staysInShare(`${remote}/s/${id}x/`, remote, id), false);
  assert.equal(m.staysInShare('javascript:alert(1)', remote, id), false);
  assert.equal(m.staysInShare('not a url', remote, id), false);
  // Where the share redirected (its tailnet address): links on that site stay; the server's own origin never counts.
  const tailnet = 'https://box.tailxxxx.ts.net:3000';
  assert.equal(m.staysInShare(`${tailnet}/other`, remote, id, `${tailnet}/`), true);
  assert.equal(m.staysInShare('https://login.example/', remote, id, `${tailnet}/`), false);
  assert.equal(m.staysInShare(`${remote}/api/tasks`, remote, id, `${remote}/s/${id}/`), false);
});

test("a share's redirect may go only to the same server's tailnet address", () => {
  const base = 'https://srv.tailXXXX.ts.net';
  assert.equal(m.shareTailnetHop('https://srv.tailXXXX.ts.net:8443/x', base), true);
  assert.equal(m.shareTailnetHop('https://srv.tailXXXX.ts.net/x', base), false, 'the same origin is no hop');
  assert.equal(m.shareTailnetHop('http://srv.tailXXXX.ts.net:8443/', base), false, 'only https');
  assert.equal(m.shareTailnetHop('https://evil.example.com/', base), false);
  assert.equal(m.shareTailnetHop('https://srv.example.com:8443/', 'https://srv.example.com'), false, 'only a ts.net server');
  assert.equal(m.shareTailnetHop('not a url', base), false);
});
