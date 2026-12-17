// Is this computer offline, or only the Taskdesk server? A browser's "online" flag (and Electron's net.isOnline) only
// says that some network interface is up: a Wi-Fi without internet, a hotel sign-in page or a broken DNS all count as
// online. So when the server does not answer, the desktop app looks for itself, the way operating systems do:
//   network  an interface is up (net.isOnline)
//   dns      names resolve: on Windows and Linux a query straight to the configured DNS servers (c-ares, not the OS
//            cache, which answers from memory offline); on macOS through the system resolver (dnsMode, #1307)
//   internet an HTTP request to a connectivity check page returns its empty 204 (a sign-in page answers with something
//            else, which is how macOS, Windows, Android and ChromeOS find captive portals)
//   ping     ICMP to 1.1.1.1 (by IP, so it works without DNS; some networks block it, so it only decides with the rest)
//   server   the Taskdesk server answers, and if not, exactly why: Tailscale off (no tailnet address here), its name
//            does not resolve, no route (timeout), refused, certificate, an HTTP error, the Taskdesk network's helper,
//            or a firewall of this network in the way (a company Wi-Fi's Fortinet that opens TLS: `blocked`)
// It runs only while the server does not answer (web/App.tsx asks through preload's netCheck, main.cjs for its offline
// page), at most every few seconds, and sends nothing but these requests. Tests: netcheck.test.cjs.

const net = require('node:net');
const { t: L } = require('./i18n.cjs');

const CHECK_HOST = 'connectivitycheck.gstatic.com';
const CHECK_URL = `http://${CHECK_HOST}/generate_204`;
const PING_IP = '1.1.1.1';
const TIMEOUT_MS = 3000;

/** The verdict from the results (true / false / null = not run). Pure. */
function verdictOf({ network, dns, internet, ping, server }) {
  if (server === true) return 'ok';
  if (network === false) return 'offline';
  if (internet === 'portal') return 'portal';
  // The HTTP check needs a name, so a DNS failure fails it too: ping by IP tells a dead DNS from a dead line.
  if (dns === false && ping === true) return 'dns';
  if (internet === true || ping === true) return 'server';
  return 'nointernet';
}

const TITLES = {
  ok: 'Live connection lost',
  offline: 'You are offline',
  nointernet: 'No internet',
  dns: 'DNS does not work',
  portal: 'This Wi-Fi wants you to sign in',
};

const HINTS = {
  ok: 'The server answers; the live connection comes back by itself.',
  offline: 'No network is connected.',
  nointernet: 'You are on a network, but it does not reach the internet.',
  dns: 'The internet answers, but names do not resolve. Try another network or DNS server.',
  portal: 'Open a web page in your browser to sign in to this network.',
};

/** Why the server failed while the internet works: one title and hint per reason (probeServer's `reason`). */
const SERVER = {
  tailscale: ['Tailscale is off on this computer', 'The server is on your tailnet. Turn Tailscale on and Taskdesk connects by itself.'],
  name: ['The server’s name does not resolve', 'Check the server address, or that Tailscale (or your VPN) is connected.'],
  // No answer at all can be this network as well as the server: a company or hotel firewall drops what it does not know.
  timeout: ['The server does not answer', 'There is no route to it: this network may block it (a company firewall: turn on your VPN or try a hotspot), Tailscale or the VPN is not connected, or the server is down.'],
  refused: ['The server refuses the connection', 'The machine is up, but Taskdesk is not running on it.'],
  tls: ['Secure connection to the server failed', 'Its certificate is not valid for this address.'],
  http: ['The server has a problem', 'It answered with an error; it is probably restarting after an update.'],
  mesh: ['The Taskdesk network is not running', 'The app’s network helper did not start. Quit and open Taskdesk again.'],
  // The server is on the Taskdesk network (no Tailscale, no VPN): the helper runs, but finds no way to the server.
  meshroute: ['The server does not answer over the Taskdesk network', 'The app’s network helper runs, but finds no way to the server. This network may block it (a company firewall: turn on your VPN or try a hotspot), or the server is down.'],
  // A firewall of this network answers in the server's place: its own certificate instead of the server's (Fortinet,
  // Palo Alto, Zscaler …). The server itself is probably fine.
  blocked: ['This network blocks the server', 'A firewall on this network ({vendor}) stands between you and the server. The server itself is probably fine: turn on your VPN or use another network (a hotspot).'],
  unknown: ['Can’t reach the Taskdesk server', 'Your internet works, but the server does not answer.'],
};

/** The texts for a verdict, with the server's reason when only the server fails, in the person's language. Pure. */
function textOf(verdict, server) {
  if (verdict !== 'server') return { title: L(TITLES[verdict]), hint: L(HINTS[verdict]) };
  const [title, hint] = SERVER[server?.reason] || SERVER.unknown;
  const status = server?.reason === 'http' && server.status ? ` (HTTP ${server.status})` : '';
  return { title: L(title) + status, hint: L(hint).replace('{vendor}', server?.firewall || 'Firewall') };
}

/** What the person reads: title, hint and one row per check. `results.server`: true, false or probeServer's answer. Pure. */
function reportOf(results, at = Date.now()) {
  const srv = results.server && typeof results.server === 'object' ? results.server : null;
  const flat = { ...results, server: srv ? srv.ok : results.server };
  const verdict = verdictOf(flat);
  const mark = (v) => (v === true ? 'ok' : v === false || v === 'portal' ? 'fail' : 'skip');
  return {
    verdict,
    reason: verdict === 'server' ? srv?.reason || 'unknown' : null,
    ...textOf(verdict, srv),
    at,
    checks: [
      { id: 'network', label: L('Network'), state: mark(flat.network) },
      { id: 'dns', label: 'DNS', state: mark(flat.dns) },
      { id: 'internet', label: 'Internet', state: mark(flat.internet) },
      { id: 'ping', label: 'Ping', state: mark(flat.ping) },
      ...(srv && srv.tailscale != null ? [{ id: 'tailscale', label: 'Tailscale', state: mark(srv.tailscale) }] : []),
      { id: 'server', label: 'Server', state: mark(flat.server) },
    ],
  };
}

/** A tailnet address: a *.ts.net name or 100.64.0.0/10. Pure. */
function onTailnet(host) {
  if (/\.ts\.net$/i.test(host)) return true;
  const m = /^100\.(\d+)\./.exec(host);
  return !!m && +m[1] >= 64 && +m[1] <= 127;
}

/** Whether this computer has a Tailscale address (an interface in 100.64.0.0/10). Pure given the interfaces. */
function hasTailnetAddress(ifaces = require('node:os').networkInterfaces()) {
  return Object.values(ifaces).some((list) => (list || []).some((a) => a.family === 'IPv4' && onTailnet(a.address)));
}

/** Sort a failed request into a reason by its error code (undici puts it on `cause`). Pure. */
function reasonOfError(err) {
  const code = String(err?.cause?.code || err?.code || '');
  const name = String(err?.name || err?.cause?.name || '');
  if (/ENOTFOUND|EAI_AGAIN|EAI_NONAME|EAI_FAIL/.test(code)) return 'name';
  if (/ECONNREFUSED/.test(code)) return 'refused';
  if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS/.test(code)) return 'tls';
  if (/TimeoutError|AbortError/.test(name) || /TIMEOUT|EHOSTUNREACH|ENETUNREACH|EHOSTDOWN|ECONNRESET/.test(code)) return 'timeout';
  return 'unknown';
}

// Who issues the certificates of the firewalls that open TLS on company networks (their default CA names).
const FIREWALLS = [
  [/forti/i, 'Fortinet'],
  [/palo ?alto/i, 'Palo Alto'],
  [/zscaler/i, 'Zscaler'],
  [/sophos/i, 'Sophos'],
  [/check ?point/i, 'Check Point'],
  [/watchguard/i, 'WatchGuard'],
  [/barracuda/i, 'Barracuda'],
  [/netskope/i, 'Netskope'],
  [/cisco|umbrella/i, 'Cisco'],
  [/sonicwall/i, 'SonicWall'],
  [/cloudflare gateway|cloudflare for teams/i, 'Cloudflare Gateway'],
];

/** The firewall that made a certificate, from its issuer (and subject), or null. Pure. */
function firewallOf(cert) {
  if (!cert) return null;
  const text = ['issuer', 'subject'].flatMap((k) => Object.values(cert[k] || {})).join(' ');
  for (const [re, name] of FIREWALLS) if (re.test(text)) return name;
  return null;
}

/** Where a firewall would stand: the host and port the app's own traffic goes to (the network's control, else the server, https only). Pure. */
function tlsTarget(url, control) {
  try {
    const u = new URL(control || url);
    if (u.protocol !== 'https:') return null;
    return { host: u.hostname, port: +u.port || 443 };
  } catch {
    return null;
  }
}

/**
 * Open TLS to the server (or the network's control) and look at the certificate that comes back: a firewall that
 * opens TLS (Fortinet's deep inspection and the like) answers with one of its own. Answers the firewall's name or
 * null (nothing came back, or the real certificate). Sends nothing but the handshake.
 */
function checkFirewall(target, tls = require('node:tls')) {
  if (!target) return Promise.resolve(null);
  return timeout(
    new Promise((resolve) => {
      let sock;
      try {
        const opts = { host: target.host, port: target.port, rejectUnauthorized: false };
        if (!net.isIP(target.host)) opts.servername = target.host;
        sock = tls.connect(opts, () => {
          const cert = sock.getPeerCertificate();
          resolve(sock.authorized ? null : firewallOf(cert));
          sock.destroy();
        });
        sock.on('error', () => resolve(null));
        sock.setTimeout(TIMEOUT_MS, () => (sock.destroy(), resolve(null)));
      } catch {
        resolve(null);
      }
    }),
    TIMEOUT_MS + 200,
    null,
  );
}

/**
 * Ask the server, and when it fails say exactly why. `mesh`: the server is on the Taskdesk network (the app's own
 * helper; Tailscale does not matter then), `control` its control URL (where the helper's traffic goes). When the server
 * does not answer, a firewall of this network that answers in its place is named (`blocked`, `firewall`).
 * Answers {ok, reason?, status?, tailscale?, firewall?}.
 */
async function probeServer({ url, headers = {}, mesh = false, control = '', ensureMesh = async () => {}, fetchFn = fetch, firewallCheck = checkFirewall, ifaces } = {}) {
  // Both at once, so the whole check stays within runChecks' time: the handshake is only looked at when the server failed.
  const fw = Promise.resolve()
    .then(() => firewallCheck(tlsTarget(url, mesh ? control : '')))
    .catch(() => null);
  const res = await probeOnly({ url, headers, mesh, ensureMesh, fetchFn, ifaces });
  if (res.ok || !['timeout', 'meshroute', 'tls', 'unknown', 'name'].includes(res.reason)) return res;
  const firewall = await fw;
  return firewall ? { ...res, reason: 'blocked', firewall } : res;
}

async function probeOnly({ url, headers, mesh, ensureMesh, fetchFn, ifaces }) {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {}
  const tailnet = !mesh && onTailnet(host);
  const tailscale = tailnet ? hasTailnetAddress(ifaces) : null;
  if (mesh) {
    try {
      await ensureMesh();
    } catch {
      return { ok: false, reason: 'mesh' };
    }
  }
  try {
    const res = await fetchFn(`${url}/`, { headers, cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
    // The helper's proxy answers 502 with X-Taskdesk-Net-Error when it found no way to the server (docs/mesh.md).
    if (mesh && res.status === 502 && res.headers?.get?.('x-taskdesk-net-error')) return { ok: false, reason: 'meshroute', tailscale };
    if (res.status >= 500) return { ok: false, reason: 'http', status: res.status, tailscale };
    return { ok: true, tailscale };
  } catch (err) {
    let reason = reasonOfError(err);
    // On a tailnet, a name that does not resolve or a dead route both mean Tailscale is off when this computer has
    // no tailnet address at all.
    if (tailscale === false && ['name', 'timeout', 'unknown'].includes(reason)) reason = 'tailscale';
    // On the Taskdesk network Tailscale and VPNs do not matter: no answer means the helper found no way to the server.
    if (mesh && ['name', 'timeout', 'unknown'].includes(reason)) reason = 'meshroute';
    return { ok: false, reason, tailscale };
  }
}

function timeout(promise, ms, value) {
  let t;
  return Promise.race([promise, new Promise((r) => (t = setTimeout(() => r(value), ms)))]).finally(() => clearTimeout(t));
}

/**
 * How the DNS check asks (#1307). On macOS a query straight to the DNS server is local network traffic whenever that
 * server sits on the local network (the router, a link-local IPv6 address, which is the rule at home): macOS then shows
 * its "find devices on local networks" alert for Taskdesk, right when the server does not answer (after a join, while
 * the Taskdesk network still comes up). Only the system resolver (getaddrinfo → mDNSResponder) is exempt, so there the
 * check asks it ('system'): a cached answer can pass while offline, but the 204 check and ping still tell offline
 * apart, and it is the same path every other request of the app takes. Elsewhere nothing asks, so the check keeps
 * asking the servers themselves ('direct'). Pure.
 */
function dnsMode(platform = process.platform) {
  return platform === 'darwin' ? 'system' : 'direct';
}

/**
 * Turn off Chromium's built-in DNS client on macOS (#1370, follow-up of #1307) so Chromium's network service
 * (e.g. update checks via `net.fetch`) resolves through the system resolver (mDNSResponder) instead of sending
 * raw DNS queries straight to the local network's DNS server. Must run before `app.whenReady()`. Merges with
 * any existing `--disable-features` switch. Pure.
 */
function disableAsyncDns(commandLine, platform = process.platform) {
  if (dnsMode(platform) !== 'system' || !commandLine) return false;
  const existing = String(commandLine.getSwitchValue?.('disable-features') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (existing.includes('AsyncDns')) return false;
  commandLine.appendSwitch('disable-features', [...existing, 'AsyncDns'].join(','));
  return true;
}

async function checkDns(dns = require('node:dns'), platform = process.platform) {
  try {
    if (dnsMode(platform) === 'system') {
      const a = await timeout(dns.promises.lookup(CHECK_HOST, { family: 4, all: true }), TIMEOUT_MS, null);
      return Array.isArray(a) && a.length > 0;
    }
    const resolver = new dns.promises.Resolver({ timeout: TIMEOUT_MS - 500, tries: 1 });
    const a = await timeout(resolver.resolve4(CHECK_HOST), TIMEOUT_MS, null);
    return Array.isArray(a) && a.length > 0;
  } catch {
    return false;
  }
}

/** true: the 204 came; 'portal': something else answered (a sign-in page); false: nothing. */
async function checkInternet(fetchFn = fetch) {
  try {
    const res = await fetchFn(CHECK_URL, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
    return res.status === 204 ? true : 'portal';
  } catch {
    return false;
  }
}

/** The ping command for this platform (macOS -t and Linux -W are seconds, Windows -w milliseconds). Pure. */
function pingArgs(platform = process.platform) {
  if (platform === 'win32') return ['ping', ['-n', '1', '-w', '2000', PING_IP]];
  if (platform === 'darwin') return ['/sbin/ping', ['-c', '1', '-t', '2', PING_IP]];
  return ['ping', ['-c', '1', '-W', '2', PING_IP]];
}

function checkPing(execFile = require('node:child_process').execFile, platform = process.platform) {
  const [cmd, args] = pingArgs(platform);
  return timeout(
    new Promise((resolve) => {
      try {
        execFile(cmd, args, { timeout: TIMEOUT_MS, windowsHide: true }, (err) => resolve(!err));
      } catch {
        resolve(null);
      }
    }),
    TIMEOUT_MS + 500,
    false,
  );
}

/**
 * Run every check at once (about 3 s at most). `server`: a function that resolves true when the server answers.
 * `mesh`: the server is on the Taskdesk network. A server check that runs out of time (on that network the helper's
 * start counts too) is then `meshroute`, never `timeout`, whose text blames Tailscale or a VPN.
 */
async function runChecks({ online, server, mesh = false, dnsCheck = checkDns, internetCheck = checkInternet, pingCheck = checkPing } = {}) {
  const network = typeof online === 'function' ? online() : online;
  if (network === false) return reportOf({ network: false, dns: null, internet: null, ping: null, server: false });
  const [dns, internet, ping, srv] = await Promise.all([
    dnsCheck(),
    internetCheck(),
    pingCheck(),
    server ? timeout(Promise.resolve().then(server).catch(() => false), TIMEOUT_MS + 500, { ok: false, reason: mesh ? 'meshroute' : 'timeout' }) : null,
  ]);
  return reportOf({ network: true, dns, internet, ping, server: srv });
}

module.exports = { CHECK_URL, PING_IP, verdictOf, reportOf, textOf, onTailnet, hasTailnetAddress, reasonOfError, probeServer, firewallOf, tlsTarget, checkFirewall, pingArgs, dnsMode, disableAsyncDns, checkDns, checkInternet, checkPing, runChecks };
