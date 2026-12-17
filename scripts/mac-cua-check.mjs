// CI (Desktop app (Mac) Cua Driver): the Mac app's real Cua Driver path (electron/cuadriver.cjs) on a real Mac, like
// scripts/windows-cua-check.mjs on Windows: the newest stable release out for 3 days from GitHub, checked against
// SHA256SUMS and GitHub's digests, its tarball listing checked, `codesign` against MAC_REQUIREMENT, `ditto` into a
// temporary apps folder and into /Applications (the runner's account is an admin), lsregister, the ~/.local/bin link.
// Then: a second check installs nothing, an update from an older version swaps the app, and the refusals (no yes to
// computer use, an unsigned app in place, a link and a file of the person's own) change nothing. Last, a launchd smoke
// of the app's service job (electron/localservice.cjs): no job while a service run by hand answers on the port, the
// job once it is gone. GitHub's macOS runners only; it removes what it made.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const cua = require('../electron/cuadriver.cjs');
const L = require('../electron/localservice.cjs');

if (process.platform !== 'darwin') throw new Error('macOS only');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-mac-cua-')));
const ok = (cond, what) => {
  if (!cond) throw new Error(`FAILED: ${what}`);
  console.log(`ok: ${what}`);
};
const step = (s) => console.log(`\n== ${s}`);
const sh = (bin, args) => execFileSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const signed = (app) => {
  try {
    sh('/usr/bin/codesign', cua.macVerifyArgs(app));
    return true;
  } catch {
    return false;
  }
};
// GitHub's API with the job's token (a shared runner's address hits the anonymous limit); downloads go without it.
const token = process.env.GH_TOKEN;
const fetchImpl = (url, opts = {}) => (token && String(url).startsWith('https://api.github.com/') ? fetch(url, { ...opts, headers: { ...opts.headers, authorization: `Bearer ${token}` } }) : fetch(url, opts));
const keeperFor = ({ apps, home, consent = async () => true, run, read, name = 'state' }) =>
  cua.createKeeper({ platform: 'mac', appsDir: apps, home, stateFile: path.join(root, `${name}.json`), fetchImpl, consent, ...(run ? { run } : {}), ...(read ? { read } : {}), log: (m) => console.log(`  cua: ${m}`) });
const mkdirs = (...p) => {
  const d = path.join(...p);
  fs.mkdirSync(d, { recursive: true });
  return d;
};
const appIn = (apps) => path.join(apps, cua.MAC_APP);
const appBin = (apps) => path.join(appIn(apps), 'Contents', 'MacOS', 'cua-driver');
const linkOf = (home) => path.join(home, '.local', 'bin', 'cua-driver');
const versionOf = (bin) => cua.versionOf(sh(bin, ['--version']));

// 1. No yes to computer use: nothing is installed.
step('no yes to computer use');
{
  const apps = mkdirs(root, 'apps0');
  const home = mkdirs(root, 'home0');
  const r = await keeperFor({ apps, home, consent: async () => false, name: 's0' }).check();
  ok(r.did === 'nothing' && /no yes/.test(r.skipped || ''), `skipped: ${JSON.stringify(r)}`);
  ok(!fs.existsSync(appIn(apps)) && !fs.existsSync(linkOf(home)), 'nothing installed, no link');
}

// 2. A real install into a temporary apps folder (the tour's request: the click is the yes).
step('install into a temporary apps folder');
const apps = mkdirs(root, 'apps');
const home = mkdirs(root, 'home');
let version;
{
  const k = keeperFor({ apps, home, consent: async () => false, name: 's1' });
  const r = await k.check({ request: true });
  console.log(JSON.stringify(r));
  ok(r.did === 'installed' && r.version, `installed ${r.version}`);
  version = r.version;
  ok(signed(appIn(apps)), `${appIn(apps)} meets MAC_REQUIREMENT`);
  ok(fs.lstatSync(linkOf(home)).isSymbolicLink() && fs.readlinkSync(linkOf(home)) === appBin(apps), '~/.local/bin/cua-driver points into the app');
  ok(versionOf(linkOf(home)) === version, `the link answers ${version}`);
  ok(!fs.existsSync(`${appIn(apps)}.taskdesk-old`), 'no backup left');

  // 3. A second check installs nothing.
  step('second check');
  const again = await k.check();
  ok(again.did === 'nothing' && again.version === version, `nothing to do: ${JSON.stringify(again)}`);
}

// 4. An update: the installed app reports an older version once, the check is due: the app is swapped.
step('update from an older version');
{
  fs.writeFileSync(path.join(root, 's2.json'), JSON.stringify({ checked: 0, version: '0.0.1' }));
  const inode = fs.statSync(appIn(apps)).ino;
  let faked = false;
  // The Mac reads the installed version from Info.plist (#1425), so the fake older version comes through `read`.
  const plist = path.join(appIn(apps), 'Contents', 'Info.plist');
  const read = (f) => {
    let t;
    try {
      t = fs.readFileSync(f, 'utf8');
    } catch {
      return null;
    }
    return f === plist && !faked ? ((faked = true), t.replace(/(<key>CFBundleShortVersionString<\/key>\s*<string>)[^<]*/, (_, k) => `${k}0.0.1`)) : t;
  };
  const r = await keeperFor({ apps, home, consent: async () => false, read, name: 's2' }).check();
  console.log(JSON.stringify(r));
  ok(r.did === 'updated' && r.version === version, `updated 0.0.1 → ${r.version}`);
  ok(fs.statSync(appIn(apps)).ino !== inode, 'the app was replaced');
  ok(signed(appIn(apps)) && !fs.existsSync(`${appIn(apps)}.taskdesk-old`), 'signed in place, backup gone');
}

// 5. A cut-off update: the app is gone, its backup is there: the next check puts it back.
step('cut-off update');
{
  fs.renameSync(appIn(apps), `${appIn(apps)}.taskdesk-old`);
  const r = await keeperFor({ apps, home, consent: async () => false, name: 's1' }).check();
  ok(r.did === 'nothing' && r.version === version, `restored, nothing installed: ${JSON.stringify(r)}`);
  ok(fs.existsSync(appIn(apps)) && !fs.existsSync(`${appIn(apps)}.taskdesk-old`), 'the old app is back');
}

// 6. Refusals.
step('a link of the person\'s own');
{
  const h = mkdirs(root, 'home-link');
  mkdirs(h, '.local', 'bin');
  fs.symlinkSync('/usr/bin/true', linkOf(h));
  const r = await keeperFor({ apps, home: h, consent: async () => false, name: 's1' }).check();
  ok(r.did === 'nothing', `nothing installed: ${JSON.stringify(r)}`);
  ok(fs.readlinkSync(linkOf(h)) === '/usr/bin/true', 'their link stays');
}
step('a file of the person\'s own');
{
  const h = mkdirs(root, 'home-file');
  mkdirs(h, '.local', 'bin');
  fs.writeFileSync(linkOf(h), '#!/bin/sh\necho "cua-driver 0.0.1"\n', { mode: 0o755 });
  const k = keeperFor({ apps, home: h, consent: async () => false, name: 's3' });
  for (let i = 0; i < 2; i++) {
    const r = await k.check();
    ok(r.did === 'nothing' && r.version === version, `run ${i + 1}: the app's version counts, no reinstall: ${JSON.stringify(r)}`);
  }
  ok(fs.readFileSync(linkOf(h), 'utf8').includes('0.0.1') && !fs.lstatSync(linkOf(h)).isSymbolicLink(), 'their file stays');
}
step('an unsigned app in place');
{
  const a = mkdirs(root, 'apps-own');
  const bin = path.join(mkdirs(appIn(a), 'Contents', 'MacOS'), 'cua-driver');
  fs.writeFileSync(bin, '#!/bin/sh\necho "cua-driver 0.0.1"\n', { mode: 0o755 });
  // The Mac reads the installed version from Info.plist (#1425): give the unsigned app a readable older version so the check reaches codesign.
  fs.writeFileSync(path.join(appIn(a), 'Contents', 'Info.plist'), '<plist><dict><key>CFBundleShortVersionString</key><string>0.0.1</string></dict></plist>\n');
  const before = fs.readFileSync(bin, 'utf8');
  const r = await keeperFor({ apps: a, home: mkdirs(root, 'home-own'), consent: async () => true, name: 's4' }).check();
  ok(r.did === 'failed' && /not Cua AI's signed release/.test(r.error || ''), `refused: ${JSON.stringify(r)}`);
  ok(fs.readFileSync(bin, 'utf8') === before && !fs.existsSync(`${appIn(a)}.taskdesk-old`), 'their app stays as it is');
}

// 7. /Applications, as on a person's Mac (the runner's account is an admin: no prompt).
step('install into /Applications');
const sys = appIn('/Applications');
const hadApp = fs.existsSync(sys);
if (hadApp) {
  console.log(`  ${sys} is already there: the check only updates or keeps it`);
}
{
  fs.accessSync('/Applications', fs.constants.W_OK);
  const h = mkdirs(root, 'home-sys');
  const r = await keeperFor({ apps: '/Applications', home: h, consent: async () => true, name: 's5' }).check({ request: true });
  console.log(JSON.stringify(r));
  ok(['installed', 'updated', 'nothing'].includes(r.did) && r.version === version, `in /Applications: ${version}`);
  ok(signed(sys), `${sys} meets MAC_REQUIREMENT`);
  ok(fs.readlinkSync(linkOf(h)) === appBin('/Applications') && versionOf(linkOf(h)) === version, 'the link answers');
  const plistId = sh('/usr/bin/defaults', ['read', path.join(sys, 'Contents', 'Info.plist'), 'CFBundleIdentifier']).trim();
  ok(plistId === 'com.trycua.driver', `bundle id ${plistId}`);
  if (!hadApp) fs.rmSync(sys, { recursive: true, force: true });
}

// 8. launchd: the app's service job (electron/localservice.cjs) on port 5270.
step('launchd job of the app\'s service');
{
  ok(L.shouldStart({ bundle: {}, selfService: false, platform: 'darwin', beside: 'http://127.0.0.1:5270' }), 'shouldStart: a Mac with a server');
  ok(!L.shouldStart({ bundle: {}, selfService: false, platform: 'darwin', beside: 'http://127.0.0.1:5270', smoke: true }), 'shouldStart: not in the smoke test');
  const url = `http://127.0.0.1:${L.DEFAULT_PORT}`;
  const home = mkdirs(root, 'home-launchd');
  const svc = mkdirs(root, 'service');
  const index = path.join(svc, 'index.mjs');
  fs.writeFileSync(index, "import http from 'node:http';\nhttp.createServer((q, s) => { s.setHeader('content-type', 'application/json'); s.end(JSON.stringify({ mode: 'mac', desktop: !!process.env.TASKDESK_DESKTOP, launchd: true })); }).listen(5270, '127.0.0.1');\n");
  const bundle = { root: svc, node: process.execPath, index, bin: mkdirs(svc, 'bin') };
  const uid = process.getuid();
  const fetchOk = async (u) => {
    try {
      const res = await fetch(`${u}/api/version`, { headers: { 'x-taskdesk': '1' }, signal: AbortSignal.timeout(1500) });
      const v = res.ok ? await res.json() : null;
      return v?.mode === 'mac';
    } catch {
      return false;
    }
  };
  const plist = path.join(home, 'Library', 'LaunchAgents', `${L.LABEL}.plist`);
  const execFile = (cmd, args, cb) => {
    try {
      if (cmd !== 'launchctl') throw new Error(`unexpected ${cmd}`);
      const out = sh('/bin/launchctl', args);
      cb?.(null, out, '');
    } catch (e) {
      cb?.(e, '', String(e.stderr || ''));
    }
  };
  // A service run by hand on the port.
  const hand = http.createServer((q, s) => s.end(JSON.stringify({ mode: 'mac' })));
  await new Promise((res) => hand.listen(L.DEFAULT_PORT, '127.0.0.1', res));
  try {
    const r = L.start({ bundle, url, version: '9.9.9', home, platform: 'darwin', appPath: '/Applications/Taskdesk.app', env: process.env, uid, deps: { spawn: () => { throw new Error('no child'); }, execFile, log: (m) => console.log(`  service: ${m}`), fs, fetchOk, canReplace: async () => true } });
    ok(r.mode === 'launchd', 'launchd mode');
    await new Promise((res) => setTimeout(res, 500));
    ok(!fs.existsSync(plist), 'no job while a service run by hand answers');
    hand.closeAllConnections();
    await new Promise((res) => hand.close(res));
    await r.retry();
    ok(fs.existsSync(plist), 'the job is written once it is gone');
    let v = null;
    for (let i = 0; i < 40 && !v?.launchd; i++) {
      await new Promise((res) => setTimeout(res, 500));
      v = await fetch(`${url}/api/version`, { signal: AbortSignal.timeout(1000) }).then((x) => x.json()).catch(() => null);
    }
    ok(v?.launchd && v.desktop, `launchd runs the app's service: ${JSON.stringify(v)}`);
    // A second start with the same plist and the job loaded: nothing changes.
    const again = L.start({ bundle, url, version: '9.9.9', home, platform: 'darwin', appPath: '/Applications/Taskdesk.app', env: process.env, uid, deps: { spawn: () => { throw new Error('no child'); }, execFile, log: (m) => console.log(`  service: ${m}`), fs, fetchOk, canReplace: async () => true } });
    ok(again.mode === 'launchd', 'second start: launchd, same job');
  } finally {
    if (hand.listening) {
      hand.closeAllConnections();
      hand.close();
    }
    try {
      sh('/bin/launchctl', ['bootout', `gui/${uid}/${L.LABEL}`]);
    } catch {
      // not loaded
    }
  }
}

fs.rmSync(root, { recursive: true, force: true });
console.log(`\nall Mac checks passed (Cua Driver ${version})`);
