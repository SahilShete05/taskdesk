// The home IP (homeip.ts): set up in the app or by the server's own settings, the recommended list of hardsites.ts on it
// once, the admin's choices kept, "Every site", and the local proxy's login to the upstream (browserproxy.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

// The store (cards) must never touch a real data folder.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-homeip-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
fs.mkdirSync(path.join(process.env.TASKDESK_DATA, 'events'), { recursive: true });

const { browserExits, browserNetworkArgs, loadSiteRoutes, proxyConfig, saveSiteRoute } = await import('./browsernet.ts');
const { openUpstream, shownVia } = await import('./browserproxy.ts');
const { HARD_LIST_VERSION, HARD_SITES, homeIpSet } = await import('./hardsites.ts');
const { homeIpStatus, noteRouteChoice, parseUpstream, removeUpstream, saveUpstream, seedHomeIp, setAlways } = await import('./homeip.ts');

const envOf = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ TASKDESK_DATA: fs.mkdtempSync(path.join(os.tmpdir(), 'td-homeip-')), ...extra });

test('a pasted proxy: a URL with a login, or IPRoyal\'s host:port:user:pass; anything else is refused', () => {
  assert.equal(parseUpstream('http://ann:s3cret@isp.example.com:12323'), 'http://ann:s3cret@isp.example.com:12323');
  assert.equal(parseUpstream(' isp.example.com:12323:ann:p@ss '), 'http://ann:p%40ss@isp.example.com:12323');
  assert.equal(parseUpstream('socks5://ann:x@192.0.2.10:1080'), 'socks5://ann:x@192.0.2.10:1080');
  assert.equal(parseUpstream('isp.example.com:12323'), 'http://isp.example.com:12323');
  assert.equal(parseUpstream('ftp://isp.example.com:21'), null);
  assert.equal(parseUpstream('not a proxy'), null);
});

test('set up in the app: the careful exit with its login, the whole list on it once, never shown with the login', () => {
  const env = envOf();
  assert.equal(homeIpSet(env), false);
  assert.equal(homeIpStatus(true, env).set, false);

  const added = saveUpstream('http://ann:s3cret@isp.example.com:12323', 'ann', env);
  assert.equal(browserExits(env).careful, 'http://ann:s3cret@isp.example.com:12323');
  assert.ok(homeIpSet(env));
  assert.ok(added.includes('facebook.com') && added.includes('challenges.cloudflare.com'));
  const routes = loadSiteRoutes(env);
  for (const s of HARD_SITES) assert.equal(routes[s.site], 'careful', s.site);

  const st = homeIpStatus(true, env);
  assert.equal(st.source, 'app');
  assert.equal(st.host, 'isp.example.com:12323');
  assert.ok(!JSON.stringify(st).includes('s3cret'), 'the login never leaves');
  assert.ok(st.sites.every((s) => s.on));
  assert.equal(st.provider.name, 'IPRoyal');

  // The file only the service reads.
  const mode = fs.statSync(path.join(env.TASKDESK_DATA!, 'browser', 'home-ip.json')).mode & 0o777;
  assert.equal(mode, 0o600);
  // A PAC script cannot carry a login: with the local proxy running, Chrome only sees 127.0.0.1.
  assert.ok(!browserNetworkArgs(env, loadSiteRoutes(env), 4567).join(' ').includes('s3cret'));
  assert.ok(!browserNetworkArgs(env, loadSiteRoutes(env), null).join(' ').includes('s3cret'));
});

test('the admin takes a site off: it stays off when the list goes on again; Every site; Remove', () => {
  const env = envOf();
  saveUpstream('http://ann:x@isp.example.com:1', 'ann', env);
  saveSiteRoute('linkedin.com', null, env);
  noteRouteChoice('linkedin.com', null, env);
  noteRouteChoice('example.com', null, env); // not on the list: nothing to remember
  assert.equal(homeIpStatus(true, env).sites.find((s) => s.site === 'linkedin.com')?.on, false);

  // A new home IP (or a longer list) puts the list on again, without linkedin.com.
  saveUpstream('http://ann:y@isp.example.com:2', 'ann', env);
  assert.equal(loadSiteRoutes(env)['linkedin.com'], undefined);
  assert.equal(loadSiteRoutes(env)['tiktok.com'], 'careful');

  // Turned on again by hand: off no longer holds it.
  saveSiteRoute('linkedin.com', 'careful', env);
  noteRouteChoice('linkedin.com', 'careful', env);
  assert.equal(homeIpStatus(true, env).sites.find((s) => s.site === 'linkedin.com')?.on, true);

  setAlways(true, env);
  assert.equal(proxyConfig(env)?.fallback, 'http://ann:y@isp.example.com:2', 'every site goes through it');
  assert.ok(homeIpStatus(true, env).always);
  setAlways(false, env);
  assert.equal(proxyConfig(env)?.fallback, null);

  removeUpstream(env);
  assert.equal(homeIpSet(env), false);
  assert.throws(() => setAlways(true, env), /Set up a home IP first/);
});

test('a careful exit from the server\'s own settings (Taskdesk Cloud) counts as set up and gets the list once', () => {
  const env = envOf({ TASKDESK_BROWSER_EXITS: 'careful=http://127.0.0.1:25346' });
  saveSiteRoute('example.org', 'careful', env);
  assert.ok(homeIpSet(env));
  const added = seedHomeIp(env);
  assert.equal(added.length, HARD_SITES.length + 1);
  assert.deepEqual(seedHomeIp(env), [], 'once per list version');
  const st = homeIpStatus(false, env);
  assert.equal(st.source, 'server');
  assert.equal(st.host, '127.0.0.1:25346');
  assert.equal(st.canEdit, false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(env.TASKDESK_DATA!, 'browser', 'home-ip.json'), 'utf8')).seeded, HARD_LIST_VERSION);
  // A site the admin routed elsewhere keeps its exit.
  const env2 = envOf({ TASKDESK_BROWSER_EXITS: 'careful=http://127.0.0.1:25346;us=socks5://127.0.0.1:25344' });
  saveSiteRoute('reddit.com', 'us', env2);
  seedHomeIp(env2);
  assert.equal(loadSiteRoutes(env2)['reddit.com'], 'us');
});

test('the local proxy logs in to an HTTP upstream (Proxy-Authorization) and a SOCKS5 one (RFC 1929)', async () => {
  // A plain echo target.
  const echo = net.createServer((s) => s.pipe(s)).listen(0, '127.0.0.1');
  await new Promise((r) => echo.once('listening', r));
  const ePort = (echo.address() as net.AddressInfo).port;

  // An HTTP proxy that wants ann:p@ss.
  let seen = '';
  const httpProxy = net.createServer((c) => {
    c.once('data', (d) => {
      seen = d.toString();
      if (!seen.includes(`Proxy-Authorization: Basic ${Buffer.from('ann:p@ss').toString('base64')}`)) return void c.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
      const up = net.connect(ePort, '127.0.0.1', () => {
        c.write('HTTP/1.1 200 OK\r\n\r\n');
        c.pipe(up).pipe(c);
      });
    });
  }).listen(0, '127.0.0.1');
  await new Promise((r) => httpProxy.once('listening', r));
  const hp = (httpProxy.address() as net.AddressInfo).port;

  const ok = await openUpstream(`http://ann:p%40ss@127.0.0.1:${hp}`, '127.0.0.1', ePort);
  ok.resume();
  ok.write('ping');
  assert.equal((await new Promise<Buffer>((r) => ok.once('data', r))).toString(), 'ping');
  ok.destroy();
  await assert.rejects(openUpstream(`http://ann:wrong@127.0.0.1:${hp}`, '127.0.0.1', ePort), /407/);
  await assert.rejects(openUpstream(`http://127.0.0.1:${hp}`, '127.0.0.1', ePort), /407/);

  // A SOCKS5 proxy that only takes user/password.
  const socks = net.createServer((c) => {
    let step = 0;
    c.on('data', (d: Buffer) => {
      if (step === 0) {
        step = 1;
        return void c.write(Buffer.from([5, d.includes(2) ? 2 : 0xff]));
      }
      if (step === 1) {
        step = 2;
        const u = d.subarray(2, 2 + d[1]).toString();
        const p = d.subarray(3 + d[1], 3 + d[1] + d[2 + d[1]]).toString();
        return void c.write(Buffer.from([1, u === 'ann' && p === 'pw' ? 0 : 1]));
      }
      if (step === 2) {
        step = 3;
        const port = d.readUInt16BE(d.length - 2);
        const up = net.connect(port, '127.0.0.1', () => {
          c.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
          c.removeAllListeners('data');
          c.pipe(up).pipe(c);
        });
      }
    });
  }).listen(0, '127.0.0.1');
  await new Promise((r) => socks.once('listening', r));
  const sp = (socks.address() as net.AddressInfo).port;
  const s5 = await openUpstream(`socks5://ann:pw@127.0.0.1:${sp}`, '127.0.0.1', ePort);
  s5.resume();
  s5.write('pong');
  assert.equal((await new Promise<Buffer>((r) => s5.once('data', r))).toString(), 'pong');
  s5.destroy();
  await assert.rejects(openUpstream(`socks5://ann:bad@127.0.0.1:${sp}`, '127.0.0.1', ePort), /refused the login/);

  assert.equal(shownVia(`http://ann:p%40ss@127.0.0.1:${hp}`), `http://127.0.0.1:${hp}`);
  echo.close();
  httpProxy.close();
  socks.close();
});

test("Remove: the Chrome that runs goes out the server's own way at once", async () => {
  const { applyBrowserNetwork } = await import('./browser.ts');
  const { localProxyPort } = await import('./browsernet.ts');
  const asked: string[] = [];
  const homeIp = net.createServer((c) => c.once('data', (d) => (asked.push(d.toString().split(' ')[1]), c.end('HTTP/1.1 200 OK\r\n\r\n')))).listen(0, '127.0.0.1');
  await new Promise((r) => homeIp.once('listening', r));
  saveUpstream(`http://127.0.0.1:${(homeIp.address() as net.AddressInfo).port}`, 'ann');
  saveSiteRoute('shop.invalid', 'careful');
  await applyBrowserNetwork();
  const port = localProxyPort()!; // in the running Chrome's flags, so it never changes
  const visit = () => new Promise((r) => net.connect(port, '127.0.0.1', function (this: net.Socket) { this.write('CONNECT shop.invalid:443 HTTP/1.1\r\n\r\n'); }).once('data', r));
  await visit();
  removeUpstream();
  await applyBrowserNetwork();
  await visit();
  assert.deepEqual(asked, ['shop.invalid:443'], 'only before Remove');
  homeIp.close();
});
