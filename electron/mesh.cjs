// The Taskdesk network in the desktop app (Mac, Windows, Linux; docs/mesh.md, "The client contract"): a computer joins
// a Taskdesk server's own network with an invite link from Settings › Environments › Taskdesk network, without Tailscale.
//
// The app carries the helper `taskdesk-net` (mesh/cmd/taskdesk-net, Go, built per platform next to these files). On
// every start with a mesh server it runs the helper, which starts this computer's node (its keys in a state folder
// under the app's user data, one per server) and a proxy on 127.0.0.1. The window loads the proxy; every request
// carries the helper's per-start secret (a cookie the proxy sets on the first page, and the X-Taskdesk-Net header on
// the app's own calls), so another program on this computer cannot use the person's identity. The proxy's port is
// fixed per server (saved in server.json): the page's own storage (drafts, settings of this device) belongs to its
// address and so stays across starts. The helper ends with the app (its stdin closes).
//
// Pure parts are tested in mesh.test.cjs; scripts/mesh-desktop-check.sh runs the real helper against a real Headscale (CI).
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

/** The header (and cookie) that carries the per-start secret (meshclient.SecretName). */
const HEADER = 'X-Taskdesk-Net';
/** Ports the proxy may take: high, below the usual ephemeral range, never Taskdesk's own 5270–5272. */
const PORT_MIN = 20000;
const PORT_MAX = 39999;

/** The helper's file name for this platform. */
const binName = (platform = process.platform) => (platform === 'win32' ? 'taskdesk-net.exe' : 'taskdesk-net');

/** The helper next to the app's files, or null when this build has none (a build without Go). */
function helperPath(dir, { platform = process.platform, exists = fs.existsSync } = {}) {
  const p = path.join(dir, binName(platform));
  return exists(p) ? p : null;
}

/** An invite link is the link taskdesk://join?control=…&target=…&key=… (server/mesh.ts joinCode). */
const looksLikeJoin = (text) => /^\s*taskdesk:\/\/join\?/i.test(String(text || ''));

/**
 * The parts of an invite link, checked: the control URL (https, an origin), the server's name on the network (host:port)
 * and the one-time key. Throws with a sentence for the person when the code is not one.
 */
function parseJoin(text) {
  const raw = String(text || '').trim();
  if (!looksLikeJoin(raw)) throw new Error('This is not an invite link. It starts with taskdesk://join.');
  let q;
  try {
    q = new URL(raw).searchParams;
  } catch {
    throw new Error('The invite link is cut off. Copy it again from Settings › Environments › Taskdesk network.');
  }
  const control = q.get('control') || '';
  const target = q.get('target') || '';
  const key = q.get('key') || '';
  let c;
  try {
    c = new URL(control);
  } catch {
    c = null;
  }
  // http only for a control on this computer (tests); a real server's network always has https.
  const loop = c && c.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(c.hostname);
  if (!c || !(c.protocol === 'https:' || loop) || c.username || c.password || c.pathname !== '/' || c.search || c.hash) {
    throw new Error('The invite link has no valid server address. Copy it again from Settings › Environments › Taskdesk network.');
  }
  const m = /^([a-z0-9][a-z0-9.-]*):(\d{1,5})$/i.exec(target);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 65535) throw new Error('The invite link names no server. Copy it again from Settings › Environments › Taskdesk network.');
  if (!/^[\w-]{8,200}$/.test(key)) throw new Error('The invite link has no valid key. Copy it again from Settings › Environments › Taskdesk network.');
  return { control: c.origin, target: target.toLowerCase(), key };
}

/** The server's name as the person reads it (the target without the port 80). */
const serverName = (target) => String(target || '').replace(/:80$/, '');

/** The server's SSH target on the mesh (its host on port 22). */
const sshTarget = (target) => `${String(target || '').replace(/:\d+$/, '')}:22`;

/** A ready-to-copy ssh command for the local TCP forward (127.0.0.1:<port>). */
function sshCommand(addr, user = 'root') {
  const m = /^127\.0\.0\.1:(\d+)$/.exec(String(addr || ''));
  if (!m) return '';
  return `ssh -p ${m[1]} ${user}@127.0.0.1`;
}

/** One state folder per server (its control host): the node's keys stay when the person switches servers and back. */
function stateDir(userData, control) {
  const host = new URL(control).host.toLowerCase().replace(/[^a-z0-9.-]/g, '_');
  return path.join(userData, 'mesh', host);
}

/**
 * Where an invite link's new node comes up: a fresh folder next to the server's own, never the old node's keys. tsnet
 * ignores a join key while its folder holds a node, so a join as another person (File › Server › Add Server…) kept the old
 * node and Headscale got two nodes of one machine key, the new one never online (#1112). Only a join that worked
 * replaces the server's folder (replaceState); a failed one leaves the old node as it was.
 */
const joinDir = (state) => `${state}.join`;

/** Whether a state folder holds a node (tsnet's state file): only then there is something to log out. */
function hasNode(state, { exists = fs.existsSync } = {}) {
  return exists(path.join(state, 'tailscaled.state'));
}

/** Remove a folder, also on Windows where a helper that just ended may hold its files a moment longer. */
function removeDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

/** An empty folder for a new join (a cut-off join of before is thrown away). */
function freshJoinDir(state) {
  const dir = joinDir(state);
  removeDir(dir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/** After a join that worked: its folder becomes the server's folder, the old node's keys are gone. */
function replaceState(state) {
  removeDir(state);
  fs.renameSync(joinDir(state), state);
}

/** The helper's arguments to take the node in `state` off the network. */
const logoutArgs = ({ control, state, hostname }) => ['--control', control, '--state', state, '--hostname', hostname, '--logout'];

/**
 * The node kept in `state` leaves the server's network (taskdesk-net --logout: Headscale expires it), before a new
 * join replaces it. Best effort: resolves {ok, why}, never rejects; a computer without network still joins anew (the
 * server then lists the old node until someone removes it).
 */
function logout({ bin, control, state, hostname = deviceName(), timeoutMs = 25_000, spawnImpl = spawn }) {
  return new Promise((resolve) => {
    if (!bin) return resolve({ ok: false, why: 'no helper' });
    let err = '';
    let done = false;
    let child;
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(r);
    };
    const timer = setTimeout(() => {
      finish({ ok: false, why: 'timed out' });
      try {
        child?.kill();
      } catch {}
    }, timeoutMs);
    try {
      child = spawnImpl(bin, logoutArgs({ control, state, hostname }), { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      return finish({ ok: false, why: e.message });
    }
    child.on('error', (e) => finish({ ok: false, why: e.message }));
    child.stderr?.on('data', (d) => (err = (err + d).slice(-2000)));
    child.on('exit', (code) => finish(code === 0 ? { ok: true, why: '' } : { ok: false, why: errorText(err, code) }));
  });
}

/** This computer's name on the network: its host name, lower case, letters, digits and dashes. */
function deviceName(host = os.hostname()) {
  const n = String(host || '')
    .toLowerCase()
    .replace(/\.(local|lan|home)$/, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
  return n || 'computer';
}

/** A port for the proxy, picked once per server. */
const randomPort = (random = Math.random) => PORT_MIN + Math.floor(random() * (PORT_MAX - PORT_MIN + 1));

/** Whether a port on 127.0.0.1 is free right now. */
function portFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}

/**
 * Wait until `port` is free, up to `ms`: true when it is. A helper of the app's last run can still hold it for a few
 * seconds while it ends; taking another port at once would start the app again for nothing (its page's storage
 * belongs to its address).
 */
async function waitPortFree(port, ms = 10_000, { isFree = portFree, sleep = (t) => new Promise((r) => setTimeout(r, t)), now = Date.now } = {}) {
  const until = now() + ms;
  for (;;) {
    if (await isFree(port)) return true;
    if (now() >= until) return false;
    await sleep(250);
  }
}

/** How long a wake waits for a network at all, how many probes of the server it makes, and the time between them. */
const WAKE_ONLINE_MS = 15_000;
const WAKE_PROBES = 2;
const WAKE_PROBE_GAP_MS = 1000;

/**
 * Back from sleep or a network change: does the helper still reach the server, or must it start again? Its node does
 * not notice a sleep shorter than 10 minutes (tailscale's netmon counts only those as a major change) and can also stay
 * on a dead path after a Wi-Fi switch or VPN change: the long poll to the control server ends only after its 120 s
 * watchdog, and that clock does not run while the computer sleeps, so the server stayed out of reach for up to two
 * minutes. A new helper is through within seconds. It starts again only when the network is up (else the next wake,
 * network change or stuck check decides) and every probe through the proxy failed. 'ok', 'offline' (no network within
 * WAKE_ONLINE_MS) or 'restart'.
 */
async function afterWake({ online, probe, sleep = (t) => new Promise((r) => setTimeout(r, t)), now = Date.now, onlineMs = WAKE_ONLINE_MS, probes = WAKE_PROBES, gapMs = WAKE_PROBE_GAP_MS } = {}) {
  const until = now() + onlineMs;
  while (!online()) {
    if (now() >= until) return 'offline';
    await sleep(500);
  }
  for (let i = 0; i < probes; i++) {
    if (i) await sleep(gapMs);
    if (await probe().catch(() => false)) return 'ok';
  }
  return 'restart';
}

/**
 * Whether a response from the helper's proxy shows that the helper itself reached the server. The proxy sets
 * `X-Taskdesk-Net-Error` on its own 502 answers (no path to the server or broken upstream); any other HTTP status
 * (including a server's own 5xx) came from the server, so the helper is not stuck. Pure.
 */
function probeAnswered(res) {
  if (!res || typeof res.status !== 'number') return false;
  return !(res.status === 502 && res.headers?.get?.('x-taskdesk-net-error'));
}

/**
 * A fingerprint of this computer's active non-internal network addresses (excluding link-local churn), so the desktop app
 * notices a Wi-Fi switch, hotspot, Ethernet change or VPN toggle even when `net.isOnline()` never went false. Pure.
 */
function networkKey(ifaces = os.networkInterfaces()) {
  const addrs = [];
  for (const [name, list] of Object.entries(ifaces || {})) {
    for (const a of list || []) {
      if (!a || a.internal || !a.address) continue;
      if (/^(169\.254\.|fe80:)/i.test(a.address)) continue;
      addrs.push(`${name}:${a.address}`);
    }
  }
  return addrs.sort().join(',');
}

/** How long the helper must fail with `meshroute` while the internet works before it restarts, and the cooldown between restarts. */
const STUCK_MS = 20_000;
const RESTART_COOLDOWN_MS = 60_000;

/**
 * General stuck-helper recovery (matching the phone apps' rule in docs/mesh.md): when the internet works (`verdict` is
 * `'server'`) and the helper keeps answering `meshroute` for STUCK_MS, restart the helper once per RESTART_COOLDOWN_MS.
 * Offline, firewalls (`blocked`) and real server errors (`http`) reset the timer instead of restarting. Pure.
 */
function createStuckTracker({ stuckMs = STUCK_MS, cooldownMs = RESTART_COOLDOWN_MS, now = Date.now } = {}) {
  let stuckSince = 0;
  let lastRestart = -Infinity;
  return {
    noteReport(report, t = now()) {
      if (report?.verdict === 'server' && report?.reason === 'meshroute') {
        if (!stuckSince) {
          stuckSince = t;
          return false;
        }
        if (t - stuckSince >= stuckMs && t - lastRestart >= cooldownMs) {
          lastRestart = t;
          stuckSince = 0;
          return true;
        }
        return false;
      }
      stuckSince = 0;
      return false;
    },
    noteRestart(t = now()) {
      lastRestart = t;
      stuckSince = 0;
    },
  };
}

/**
 * What the app does with the saved proxy port once it waited for it (waitPortFree): 'start' the helper there, 'move'
 * to another port (save it and start the app again on it), or 'none' while the app quits. Never 'move' while it
 * quits: the helper the quit just ended still holds the port for a few seconds, and a restart then would start the app
 * again in the middle of the quit: during an update Squirrel.Mac's ShipIt then gives up ("App Still Running", #926) or
 * macOS opens a half-replaced app ("damaged"), and the new port strands the computer's channel (#919). Pure.
 */
function portPlan({ free, quitting = false }) {
  if (quitting) return 'none';
  return free ? 'start' : 'move';
}

/** A free port for the proxy: `preferred` when free, else a random one of the range (a few tries). */
async function freePort(preferred, { random = Math.random, isFree = portFree } = {}) {
  if (preferred && (await isFree(preferred))) return preferred;
  for (let i = 0; i < 20; i++) {
    const p = randomPort(random);
    if (await isFree(p)) return p;
  }
  throw new Error('No free port on this computer for the Taskdesk network.');
}

/** The helper's arguments (the key never: it goes on stdin, `ps` shows the command line). */
function helperArgs({ control, target, state, hostname, port, sshListen, sshTarget: sshT, key }) {
  const a = ['--control', control, '--state', state, '--target', target, '--hostname', hostname, '--listen', `127.0.0.1:${port}`];
  if (sshListen) {
    a.push('--ssh-listen', sshListen);
    if (sshT) a.push('--ssh-target', sshT);
  }
  if (key) a.push('--authkey-stdin');
  return a;
}

/** The helper's first line: {listen, secret, ip, ssh?}, checked; null when it is not that. */
function parseReady(line) {
  try {
    const j = JSON.parse(String(line).trim());
    if (!/^127\.0\.0\.1:\d+$/.test(j.listen) || !/^[0-9a-f]{32,128}$/i.test(j.secret)) return null;
    const out = { listen: j.listen, secret: j.secret, ip: typeof j.ip === 'string' ? j.ip : '' };
    if (typeof j.ssh === 'string' && /^127\.0\.0\.1:\d+$/.test(j.ssh)) out.ssh = j.ssh;
    return out;
  } catch {
    return null;
  }
}

/** The helper's last error line, as a sentence for the start page. */
function errorText(stderr, code) {
  const lines = String(stderr || '')
    .split('\n')
    .map((l) => l.replace(/^\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d /, '').trim())
    .filter(Boolean);
  const last = lines.pop() || `The Taskdesk network stopped (exit ${code}).`;
  if (/invalid key|authkey|auth key|expired|not valid|key.*(used|unknown)/i.test(last)) return 'The invite link is used up or expired (they hold 30 minutes). Make a new one in Settings › Environments › Taskdesk network.';
  if (/address already in use|bind/i.test(last)) return 'The port of the Taskdesk network is taken on this computer.';
  return last.length > 300 ? `${last.slice(0, 300)}…` : last;
}

/**
 * Start the helper and wait for its first line. Resolves {listen, secret, ip, child, stop}; rejects with a sentence
 * when it exits or says nothing for `timeoutMs` (the first join can take a while on a slow network).
 * The key (first start only) goes as the first line of stdin; stdin stays open: closing it ends the helper.
 */
function start({ bin, control, target, state, hostname = deviceName(), port, sshListen = '', sshTarget: sshT = '', key = '', timeoutMs = 90_000, spawnImpl = spawn, log = () => {} }) {
  return new Promise((resolve, reject) => {
    if (!bin) return reject(new Error('This build of the app has no Taskdesk network helper. Install the newest Taskdesk app.'));
    fs.mkdirSync(state, { recursive: true, mode: 0o700 });
    const child = spawnImpl(bin, helperArgs({ control, target, state, hostname, port, sshListen, sshTarget: sshT, key }), { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    let done = false;
    const timer = setTimeout(() => finish(new Error('The Taskdesk network did not come up in time. Check this computer’s network.')), timeoutMs);
    const stop = () => {
      try {
        child.stdin.end();
      } catch {}
      // stdin closing ends it; a helper that hangs gets a signal after a moment.
      const t = setTimeout(() => {
        try {
          child.kill();
        } catch {}
      }, 3000);
      t.unref?.();
    };
    function finish(e, ready) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (e) {
        stop();
        reject(e);
      } else resolve({ ...ready, child, stop });
    }
    child.on('error', (e) => finish(new Error(`The Taskdesk network helper did not start: ${e.message}`)));
    child.stderr.on('data', (d) => {
      err = (err + d).slice(-8000);
      for (const l of String(d).split('\n')) if (l.trim()) log(l.trim());
    });
    child.stdout.on('data', (d) => {
      out += d;
      const nl = out.indexOf('\n');
      if (nl < 0 || done) return;
      const ready = parseReady(out.slice(0, nl));
      if (ready) finish(null, ready);
      else finish(new Error('The Taskdesk network helper answered something unexpected.'));
    });
    child.on('exit', (code) => finish(new Error(errorText(err, code))));
    child.stdin.on('error', () => {});
    if (key) child.stdin.write(`${key}\n`);
  });
}

/**
 * The live network on this computer, for this person only (0600), gone when the app quits: the proxy's address and
 * secret (the Mac's own Taskdesk service reaches the computer channel through it, server/macagent.ts), and for the
 * kit's commands (kit/lib/meshlive.mjs: export-to, use-server, the gateway's headers, memory sync) the loopback SSH
 * forward, the server's name on the network, its SSH host keys (GET /api/mesh/hostkeys, pinned by the kit) and the
 * Chrome relay's port (chromerelay.cjs). Every platform. Any program of this OS user can read it (as everything in the
 * user's folder); other users cannot.
 */
function writeLive(file, { url, secret, ssh = '', name = '', chromePort = 0, hostKeys = [] }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  const extra = { ...(ssh ? { ssh } : {}), ...(name ? { name } : {}), ...(chromePort ? { chromePort } : {}), ...(hostKeys.length ? { hostKeys } : {}) };
  fs.writeFileSync(tmp, `${JSON.stringify({ url, secret, ...extra, pid: process.pid })}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}
function removeLive(file) {
  try {
    fs.rmSync(file, { force: true });
  } catch {}
}

/** The first page the window loads: the proxy sets its cookie and sends the page on to `/` without the secret. */
const firstPage = (url, secret) => `${url}/?taskdesk-net=${encodeURIComponent(secret)}`;

/** For session.webRequest.onBeforeSendHeaders: the secret on every request of the app to the proxy, nothing else. */
function withSecret(requestHeaders, reqUrl, origin, secret) {
  if (!secret) return requestHeaders;
  try {
    const u = new URL(reqUrl);
    const o = `${u.protocol.replace(/^ws/, 'http')}//${u.host}`;
    if (o !== origin) return requestHeaders;
  } catch {
    return requestHeaders;
  }
  return { ...requestHeaders, [HEADER]: secret };
}

/** Per-share isolated origin (`http://<id>.share.localhost:<port>`) when the server is reached over loopback/proxy. */
function shareOrigin(baseUrl, shareId) {
  if (!/^[a-f0-9]{12,32}$/i.test(String(shareId || ''))) return null;
  try {
    const u = new URL(baseUrl);
    if (u.protocol !== 'http:') return null;
    if (!['127.0.0.1', 'localhost', 'taskdesk.localhost'].includes(u.hostname.toLowerCase())) return null;
    return `http://${shareId.toLowerCase()}.share.localhost${u.port ? `:${u.port}` : ''}`;
  } catch {
    return null;
  }
}

/** Whether a share link's window may go to `rawUrl` itself: the share's own origin (`shareOrigin`), or, where there is
 *  none, the server's `/s/<id>/`; also the site the window already shows (`currentUrl`, where the share redirected,
 *  such as a share's tailnet address), unless that is the server's own origin. Any other address opens in the default
 *  browser, so a shared page cannot turn the window into a page of another site. */
function staysInShare(rawUrl, baseUrl, shareId, currentUrl = '') {
  try {
    const u = new URL(String(rawUrl || ''));
    const base = new URL(baseUrl);
    const own = shareOrigin(baseUrl, shareId);
    if (own ? u.origin === own : u.origin === base.origin && (u.pathname === `/s/${shareId}` || u.pathname.startsWith(`/s/${shareId}/`))) return true;
    let here = null;
    try {
      here = new URL(String(currentUrl || '')).origin;
    } catch {}
    return /^https?:$/.test(u.protocol) && u.origin === here && here !== base.origin;
  } catch {
    return false;
  }
}

/** A redirect of a share window to the share's tailnet address: another port of the server's own *.ts.net name. */
function shareTailnetHop(rawUrl, baseUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    const base = new URL(baseUrl);
    return u.protocol === 'https:' && u.hostname === base.hostname && base.hostname.endsWith('.ts.net') && u.origin !== base.origin;
  } catch {
    return false;
  }
}

/** For the preview's session: the secret only on requests to a share's own origin on this app's proxy
 *  (`http://<id>.share.localhost:<port of baseUrl>`, also its WebSocket), nothing else. */
function withShareSecret(requestHeaders, reqUrl, baseUrl, secret) {
  if (!secret) return requestHeaders;
  try {
    const u = new URL(reqUrl);
    const base = new URL(baseUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'ws:') return requestHeaders;
    if (!/^[a-f0-9]{12,32}\.share\.localhost$/i.test(u.hostname) || !base.port || u.port !== base.port) return requestHeaders;
    if (!['127.0.0.1', 'localhost'].includes(base.hostname)) return requestHeaders;
  } catch {
    return requestHeaders;
  }
  return { ...requestHeaders, [HEADER]: secret };
}

/** Extracts a share id from `taskdesk://netshare/<id>` (or the older `taskdesk://share/<id>`),
 *  `<id>.share.localhost:<port>/...`, or `<baseUrl>/s/<id>/...`. */
function parseShareUrl(rawUrl, baseUrl) {
  const s = String(rawUrl || '').trim();
  const deep = /^taskdesk:\/\/(?:netshare|share)\/([a-f0-9]{12,32})\/?$/i.exec(s);
  if (deep) return deep[1].toLowerCase();
  try {
    const u = new URL(s);
    const base = new URL(baseUrl);
    const m = /^([a-f0-9]{12,32})\.share\.localhost$/i.exec(u.hostname);
    if (m && u.protocol === 'http:' && u.port === base.port) return m[1].toLowerCase();
    if (u.origin === base.origin) {
      const pm = /^\/s\/([a-f0-9]{12,32})(?:\/|$)/i.exec(u.pathname);
      if (pm) return pm[1].toLowerCase();
    }
  } catch {}
  return null;
}

module.exports = {
  HEADER,
  portPlan,
  PORT_MIN,
  PORT_MAX,
  binName,
  helperPath,
  looksLikeJoin,
  parseJoin,
  serverName,
  sshTarget,
  sshCommand,
  stateDir,
  joinDir,
  hasNode,
  freshJoinDir,
  replaceState,
  removeDir,
  logoutArgs,
  logout,
  deviceName,
  randomPort,
  portFree,
  waitPortFree,
  afterWake,
  probeAnswered,
  networkKey,
  createStuckTracker,
  freePort,
  helperArgs,
  parseReady,
  errorText,
  start,
  writeLive,
  removeLive,
  firstPage,
  withSecret,
  shareOrigin,
  staysInShare,
  shareTailnetHop,
  parseShareUrl,
  withShareSecret,
};
