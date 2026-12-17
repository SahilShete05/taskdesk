// "Run on your computer" for a Windows PC or a Linux desktop: the desktop app's end of the server's computer channel
// (server/macchannel.ts), started by main.cjs while the app shows a Taskdesk server. A Mac does not use this file: its
// local Taskdesk service runs server/macagent.ts, which has the Mac-only extras (Computer guard with Touch ID,
// passkeys, the kit). This computer's device key for the person's vaults is here too (devicekey.cjs, `onDevice`: the
// Mac's logins messages and the phone pairing). The protocol is the same as the Mac's:
//
//   - the app opens a WebSocket to <server>/macchannel (through `tailscale serve`; the server checks the device with
//     `tailscale whois`) and says hello: platform, host name, home folder, what it can do (caps), memory and disk;
//   - a new computer waits ("pending") until the person trusts it in Settings › Your computer (⇧D), then "ready";
//   - jobs: `run` (a command in the person's shell: PowerShell on Windows, the login shell elsewhere), `action`
//     (file.read / file.write; the kit's named actions need the Mac), and on Linux `spawn` (whole task sessions and
//     Taskdesk's own short steps, the same POSIX scripts the Mac runs). Windows spawns one thing only: Cua Driver's
//     MCP server (`cua-driver mcp`, cap `cua`, toolSpawn) for the agents' computer use (`cua_pc`; the desktop app
//     installs and updates the driver, cuadriver.cjs). Results are kept until the server acks them and go out again
//     after a reconnect.
//
// Safety (no Touch ID here): the first job of a task asks on this computer itself, a dialog that names the task and
// the exact command (`confirm`, main.cjs). Allowed, that task's jobs run for GRANT_MS; refused or unanswered, the job
// fails and the agent hears why. Only when the person switched on "Run on my computer without asking" does the server
// mark its jobs `auto`, and then nothing asks here (the server-side card is skipped too: the person's own choice),
// except on a computer that holds a key for the person's vaults (devicekey.cjs): it asks for every task regardless.
// Plain Node (global WebSocket, Node 22+ / Electron), no dependencies: the app ships only electron/. Pure parts are
// exported for electron/computeragent.test.cjs.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile, execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { t: L } = require('./i18n.cjs');
const { DEVICE_CAPS } = require('./devicekey.cjs');
const { createAgentsCheck } = require('./agentsready.cjs');
const { findChrome } = require('./platform.cjs');

const OUTPUT_MAX = 20_000;
const FILE_MAX = 200_000;
const KEEP_MS = 30 * 60_000;
/** One local OK lasts this long for its task (the Mac guard's default is 2 h; a task's working day here). */
const GRANT_MS = 8 * 60 * 60_000;
/** A local question nobody answers ends as "not allowed" after this long. */
const ASK_MS = 3 * 60_000;

/** 'mac' | 'windows' | 'linux' for a Node platform. */
function platformName(p = process.platform) {
  return p === 'darwin' ? 'mac' : p === 'win32' ? 'windows' : 'linux';
}

/** ws(s)://host/macchannel for the server's address. */
const channelUrl = (server) => `${String(server).replace(/^http/, 'ws').replace(/\/+$/, '')}/macchannel`;

/** A program on the PATH (Windows: with .exe), or null. */
function onPath(name, env = process.env, exists = fs.existsSync, platform = process.platform) {
  const win = platform === 'win32';
  const sep = win ? ';' : ':';
  const join = win ? path.win32.join : path.posix.join;
  for (const dir of String(env.PATH || env.Path || '').split(sep).filter(Boolean)) {
    const p = join(dir, win && !/\.exe$/i.test(name) ? `${name}.exe` : name);
    if (exists(p)) return p;
  }
  return null;
}

/**
 * How a command runs in the person's shell. Windows: PowerShell 7 (pwsh) when it is there, else Windows PowerShell,
 * without the profile (a profile can prompt or be slow) and with UTF-8 both ways (else non-ASCII comes back garbled;
 * what is piped into a program gets no byte-order mark, which [Text.Encoding]::UTF8 would add in Windows PowerShell).
 * When the last command fails, its program's exit code comes back (-Command alone turns every failure into 1).
 * Mac and Linux: the login shell, like the Mac's service (`$SHELL -lc`; bash when SHELL is not set).
 */
function shellFor(platform, command, env = process.env, exists = fs.existsSync) {
  if (platform === 'windows') {
    const pwsh = onPath('pwsh', env, exists, 'win32');
    const script = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = New-Object System.Text.UTF8Encoding($false); ${command}\nif (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE }; exit 1 }`;
    return { bin: pwsh || 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script] };
  }
  return { bin: env.SHELL || (platform === 'mac' ? '/bin/zsh' : '/bin/bash'), args: ['-lc', command] };
}

/** An absolute path from what the server sent: ~ and ~/… (also ~\… on Windows) are the home folder. */
function expandPath(p, home = os.homedir(), platform = platformName()) {
  const lib = platform === 'windows' ? path.win32 : path.posix;
  const s = String(p);
  if (s.includes('\0')) throw new Error('Invalid path.');
  const full = s === '~' ? home : /^~[\\/]/.test(s) && (platform === 'windows' || s[1] === '/') ? lib.join(home, s.slice(2)) : s;
  if (!lib.isAbsolute(full) || (platform === 'windows' && !/^([a-zA-Z]:[\\/]|\\\\)/.test(full))) throw new Error('Use an absolute path (or ~/…).');
  return lib.resolve(full);
}

/** Resolves symlinks on the deepest existing ancestor so non-existent leaf paths still resolve symlinked parents. */
function realPath(p, platform = platformName()) {
  const lib = platform === 'windows' ? path.win32 : path.posix;
  let cur = lib.resolve(p);
  const tail = [];
  while (true) {
    try {
      const resolved = fs.realpathSync.native(cur);
      return tail.length ? lib.join(resolved, ...tail.reverse()) : resolved;
    } catch {
      const parent = lib.dirname(cur);
      if (parent === cur) return lib.resolve(p);
      tail.push(lib.basename(cur));
      cur = parent;
    }
  }
}

/** The same file (links resolved, also for a file not there yet); case-insensitive on Windows and the Mac. */
function samePath(a, b, platform = platformName()) {
  const x = realPath(a, platform), y = realPath(b, platform);
  return platform === 'linux' ? x === y : x.toLowerCase() === y.toLowerCase();
}

/** Inside one of these folders (or the file itself)? */
function insideAny(file, dirs, platform = platformName()) {
  const lib = platform === 'windows' ? path.win32 : path.posix;
  const norm = (p) => (platform === 'linux' ? p : p.toLowerCase());
  const resolvedFile = realPath(file, platform);
  return dirs.some((d) => {
    const resolvedDir = realPath(d, platform);
    if ((platform === 'linux' ? resolvedFile === resolvedDir : resolvedFile.toLowerCase() === resolvedDir.toLowerCase())) return true;
    const rel = lib.relative(norm(resolvedDir), norm(resolvedFile));
    return !!rel && rel !== '..' && !rel.startsWith(`..${lib.sep}`) && !lib.isAbsolute(rel);
  });
}

/** Memory, CPU and disk for the server's sidebar line (the same fields as the Mac's). */
function machine(home = os.homedir()) {
  const MB = 2 ** 20;
  const out = { memTotalMb: Math.round(os.totalmem() / MB), memAvailableMb: Math.round(os.freemem() / MB), cpus: os.cpus().length, load: Math.round(os.loadavg()[0] * 100) / 100 };
  try {
    const s = fs.statfsSync(home);
    out.diskFree = s.bavail * s.bsize;
    out.diskTotal = s.blocks * s.bsize;
  } catch {
    // no disk numbers
  }
  return out;
}

/** What this computer can do for the server. `spawn` (task sessions, Taskdesk's own steps) only where the server's
 *  POSIX scripts run as they are: Linux. Windows runs commands and file actions. `cua`: Cua Driver is here
 *  (cuadriver.cjs), so the server may start its MCP server (`cua-driver mcp`, and on Windows only that) for computer use. */
// "chrome-extra": chrome-install writes the extension's extra files too (popup, confirm page, icons; server checks it).
// "chrome-store": chrome-store opens the extension's Chrome Web Store page in Chrome here (openChromeStore).
// `device`: this computer holds a key for the person's vaults (devicekey.cjs): it answers what the Mac's logins helper
// answers (set up, link with the phone, give it vaults, approve a release).
const capsFor = (platform, cua = false, device = false, channel = false, update = false) => [...(platform === 'windows' ? ['resume'] : ['spawn', 'resume']), 'chrome-extra', 'chrome-store', ...(cua ? ['cua'] : []), ...(device ? DEVICE_CAPS : []), ...(channel ? ['update-channel'] : []), ...(update ? ['update-now'] : [])];

/** Claude Code's config text → signed in (it names an account) and its email; no secret is read. The same rule as
 *  server/claudethere.ts `claudeOfConfig` (the Mac's service), tested with the same cases. */
function claudeOfConfig(text, cli) {
  let signedIn = false;
  let email = null;
  if (text) {
    try {
      const a = JSON.parse(text)?.oauthAccount;
      if (a && typeof a === 'object' && (typeof a.accountUuid === 'string' || typeof a.emailAddress === 'string')) {
        signedIn = true;
        email = typeof a.emailAddress === 'string' && /^[^\s@]{1,64}@[^\s@]{1,190}$/.test(a.emailAddress) ? a.emailAddress : null;
      }
    } catch {
      // being written: not signed in as far as we know
    }
  }
  return { cli, signedIn: cli && signedIn, email: cli && signedIn ? email : null };
}

let claudeCache = null;
/** Claude Code on this computer for the hello and stats: installed (on the PATH or its own folder ~/.local/bin, where
 *  its installer puts it on every platform) and signed in. The server offers "Use Claude from <computer>" only then. */
function claudeHere(home = os.homedir(), env = process.env, platform = process.platform) {
  const win = platform === 'win32';
  const local = path.join(home, '.local', 'bin', win ? 'claude.exe' : 'claude');
  const dirs = String(env.PATH || env.Path || '').split(win ? ';' : ':').filter(Boolean);
  const names = win ? ['claude.exe', 'claude.cmd'] : ['claude'];
  const cli = fs.existsSync(local) || dirs.some((d) => names.some((n) => fs.existsSync((win ? path.win32 : path.posix).join(d, n))));
  const file = env.CLAUDE_CONFIG_DIR ? path.join(env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(home, '.claude.json');
  let key = String(cli);
  try {
    const st = fs.statSync(file);
    key += `:${st.mtimeMs}:${st.size}`;
  } catch {
    return { cli, signedIn: false, email: null };
  }
  if (claudeCache?.key === key) return claudeCache.v;
  let text = null;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    text = null;
  }
  const v = claudeOfConfig(text, cli);
  claudeCache = { key, v };
  return v;
}

/** The agent CLIs ready here (agentsready.cjs) for the hello and stats, once the server named them. */
const agentsOf = (check) => {
  const a = check?.now();
  return a ? { agents: a } : {};
};

/** The loopback port of this app's Chrome relay on the Taskdesk network (chromerelay.cjs), or nothing: the phone app
 *  makes a connect code for this computer's Chrome with it (server/chromebridge.ts phoneBridgeUrl). */
const chromePortOf = (port) => (Number.isInteger(port) && port >= 1024 && port <= 65535 ? { chromePort: port } : {});

/** This app's update channel now (`channel.get`, the updater's), or null when it cannot say. */
function channelNow(channel) {
  try {
    const c = channel.get();
    return typeof c === 'string' && c ? c : null;
  } catch {
    return null;
  }
}

/**
 * The person picked this computer's update channel on the web or the phone (server/macchannel.ts setChannelOn): the
 * app's own channel file, which its updater follows (`channel.set`, electron/updater.cjs setUpdateChannel). Not a job:
 * no command runs, so no local OK is asked. The answer is the channel the app follows now.
 */
function channelAnswer(channel, wanted) {
  if (!channel) return { ok: false, error: 'This app does not switch its channel from the server.' };
  if (!['stable', 'beta', 'edge'].includes(wanted)) return { ok: false, error: 'channel must be stable, beta or edge' };
  let now = null;
  try {
    now = channel.set(wanted);
  } catch {}
  if (!now) return { ok: false, error: 'The channel could not be written on this computer.' };
  return { ok: true, channel: now };
}

/** This computer's display name, as its own system shows it (CLAUDE.md "Rules": people only see this name): Linux's
 *  pretty hostname; Windows has none besides its hostname (the server makes that readable, web/device.ts). */
function labelHere(platform) {
  if (platform !== 'linux') return undefined;
  try {
    const v = execFileSync('hostnamectl', ['--pretty'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\s+/g, ' ').trim().slice(0, 80);
    return v || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Update now from the person's phone or the web (server/computerupdate.ts, the named action taskdesk.update): what this
 * app's own Update Now answered (electron/main.cjs updateNow), as the action's result. Started (the download runs, or
 * the app restarts into a downloaded version), nothing to do, or the system's package manager updates it (a Linux .deb
 * or .rpm: `package`); else why not.
 */
function updateResult(r, ms = 0) {
  if (r === 'restarting' || r === 'downloading' || r === true) return { exitCode: 0, output: JSON.stringify({ state: 'started' }), ms };
  if (r === 'latest') return { exitCode: 0, output: JSON.stringify({ state: 'latest' }), ms };
  if (r === 'package') return { exitCode: 0, output: JSON.stringify({ state: 'package' }), ms };
  if (r === 'off') return { exitCode: 1, output: '', ms, error: 'This copy of the Taskdesk app does not update itself: install it with TaskdeskSetup.exe, or use the AppImage, .deb or .rpm.' };
  return { exitCode: 1, output: '', ms, error: 'Could not reach GitHub for the newest version. The app checks again by itself within 5 minutes.' };
}

/** The update fields of the hello and the stats: the step of an update that runs (or just ended) and whether a newer
 *  version is out, from `update` (main.cjs: `feed()`, `available()`). */
function updateFields(update) {
  if (!update) return {};
  let feed = null;
  let available = null;
  try {
    feed = update.feed?.() ?? null;
    available = update.available?.() ?? null;
  } catch {}
  return { ...(feed && Date.now() - (Number(feed.at) || 0) < 30 * 60_000 ? { update: feed } : {}), ...(typeof available === 'boolean' ? { available } : {}) };
}

/** The hello: who this computer is and what it can do. */
function helloOf({ platform = platformName(), host = os.hostname(), label = labelHere(platform), version = '', agent, home = os.homedir(), cua = false, device = null, claude, channel = null, chromePort = 0, update = null } = {}) {
  const ch = channel ? channelNow(channel) : null;
  return { t: 'hello', platform, host: String(host).replace(/\.local$/, ''), ...(label ? { label } : {}), version, agent, caps: capsFor(platform, cua, !!device, !!channel, !!update), home, ...(ch ? { channel: ch } : {}), ...(device ? { guard: device.guardInfo() } : {}), ...machine(home), ...(claude ? { claude } : {}), ...chromePortOf(chromePort), ...updateFields(update) };
}

/** The one process a computer without `spawn` (Windows) starts for the server: Cua Driver's MCP server, by the full
 *  path of the installed driver (no shell, no PATH lookup). Exactly argv ["cua-driver", "mcp"], no script; else null. */
function toolSpawn(m, cuaPath) {
  if (!cuaPath || (typeof m.script === 'string' && m.script) || !Array.isArray(m.argv)) return null;
  return m.argv.length === 2 && m.argv[0] === 'cua-driver' && m.argv[1] === 'mcp' ? { bin: cuaPath, args: ['mcp'] } : null;
}

/** A file action from the server, checked: file.read / file.write with a path (and content), else why not. */
function checkFileAction(name, args) {
  if (name !== 'file.read' && name !== 'file.write') return { error: `${name} needs Taskdesk on a Mac (this computer runs commands, file.read and file.write).` };
  const a = args && typeof args === 'object' ? args : {};
  if (typeof a.path !== 'string' || !a.path || a.path.length > 1000) return { error: `${name} needs path` };
  if (name === 'file.write' && typeof a.content !== 'string') return { error: 'file.write needs content' };
  return { name, path: a.path, content: a.content };
}

/** How a job reads in the local question and the log. */
function jobText(m) {
  if (m.t === 'run') return String(m.command || '');
  if (m.t === 'action' && m.name === 'taskdesk.update') return 'Update Taskdesk on this computer';
  if (m.t === 'action') return `${m.name} ${m.args?.path ?? ''}${m.name === 'file.write' ? ` (${Buffer.byteLength(String(m.args?.content ?? ''))} bytes)` : ''}`;
  if (m.t === 'chrome-install') return 'Install or update the Taskdesk Chrome extension (code from the Taskdesk server) in ~/.taskdesk/chrome-extension';
  if (m.t === 'chrome-store') return 'Open the Taskdesk extension in the Chrome Web Store';
  if (m.t === 'spawn') return typeof m.script === 'string' && m.script ? m.script : (Array.isArray(m.argv) ? m.argv : []).join(' ');
  return String(m.t);
}

/** The task a job is for, as the server sent it ({id, title}); older servers send none. */
function taskOf(m) {
  const t = m.task && typeof m.task === 'object' ? m.task : {};
  const env = m.env && typeof m.env === 'object' ? m.env : {};
  const id = typeof t.id === 'string' ? t.id.slice(0, 80) : typeof env.TASKDESK_TASK === 'string' ? env.TASKDESK_TASK.slice(0, 80) : '';
  return { id, title: typeof t.title === 'string' ? t.title.slice(0, 200) : '' };
}

/** Of the app's environment, never these into a session here (like the Mac's macagent.ts). */
const DROP = /^(ANTHROPIC_[A-Z_]+|CLAUDE_CONFIG_DIR|CLAUDECODE|CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CODE_ENTRYPOINT|TASKDESK_[A-Z_]+|npm_[a-z_]+|NODE_OPTIONS|ELECTRON_[A-Z_]+)$/;
/** What the server may set for a process (macagent.ts ENV_OK). */
const ENV_OK = /^(ANTHROPIC_MODEL|ANTHROPIC_API_KEY|CLAUDE_CODE_[A-Z_]+|CLAUDE_AGENT_SDK_VERSION|CLAUDE_AUTOCOMPACT_PCT_OVERRIDE|MAX_THINKING_TOKENS|TASKDESK_SESSION|TASKDESK_TASK|TASKDESK_BOT_LEVEL)$/;

/** kitPath: the folder of the app's own `taskdesk` (the Linux app carries it, like the Mac's service; only the
 *  wrapper's folder, so the person's own node and npm stay the ones commands get): first on the PATH, so the server's
 *  scripts find the command line on every computer that has the app. */
function baseEnv(home, kitPath = []) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !DROP.test(k)) env[k] = v;
  if (process.platform !== 'win32') env.PATH = [...kitPath, path.join(home, '.local', 'bin'), '/usr/local/bin', process.env.PATH || '/usr/bin:/bin'].join(':');
  env.TASKDESK_MAC_CHANNEL_RUN = '1';
  return env;
}

/** Open a folder in the OS file manager (best-effort; handles both sync throws and async spawn 'error' events). */
function openFolder(dir, { platform = process.platform, spawnFn = spawn, onError = () => {} } = {}) {
  const bin = platform === 'win32' ? 'explorer.exe' : platform === 'linux' ? 'xdg-open' : null;
  if (!bin) return null;
  try {
    const child = spawnFn(bin, [dir], { detached: true, stdio: 'ignore' });
    child?.on?.('error', onError);
    child?.unref?.();
    return child;
  } catch (e) {
    onError(e);
    return null;
  }
}

/**
 * The phone app's "Open on my computer" (server macchannel.ts openChromeStoreOnMac): the Taskdesk extension's page in
 * the Chrome Web Store, in Google Chrome here (a running Chrome takes it as a new tab), else in the default browser. The
 * server sends only the extension's id; the address is built here, so nothing but that one store page can open.
 */
function openChromeStore(ext, { platform = process.platform, spawnFn = spawn, find = findChrome, onError = () => {} } = {}) {
  if (typeof ext !== 'string' || !/^[a-p]{32}$/.test(ext)) throw new Error('not a Chrome extension id');
  const url = `https://chromewebstore.google.com/detail/${ext}`;
  const chrome = find(platform);
  if (chrome) {
    try {
      const child = spawnFn(chrome, [url], { detached: true, stdio: 'ignore', windowsHide: true });
      child?.on?.('error', onError);
      child?.unref?.();
      return { url, openedChrome: true, hasChrome: true };
    } catch (e) {
      onError(e);
    }
  }
  return { url, openedChrome: false, hasChrome: !!chrome, openedBrowser: !!openFolder(url, { platform, spawnFn, onError }) };
}

/** Ends a process and what it started: its group elsewhere, its tree on Windows. */
function killTree(p, signal = 'SIGTERM') {
  if (!p || !p.pid) return;
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true }, () => {});
    return;
  }
  try {
    process.kill(-p.pid, signal);
  } catch {
    try {
      p.kill(signal);
    } catch {
      // gone
    }
  }
}

/**
 * The agent. `confirm({task, command, kind})` asks the person on this computer and resolves true (allowed for the
 * task) or false; `refused` are files file.read/file.write never touch (the app's own data).
 */
function createAgent({ server, platform = platformName(), host = os.hostname(), version = '', home = os.homedir(), confirm = async () => false, refused = [], log = () => {}, WebSocketImpl = globalThis.WebSocket, onStatus = () => {}, headers = () => ({}), cua = () => null, device = null, kitPath = [], channel = null, chromePort = () => 0, agents = createAgentsCheck({ home }), update = null } = {}) {
  const AGENT = randomUUID();
  const status = { state: 'off', server: server || null, error: null, since: null, runs: 0 };
  const jobs = new Map();
  const procs = new Map();
  const grants = new Map(); // task id → until
  const asking = new Map(); // task id → Promise<boolean>
  let ws = null;
  let stopped = true;
  let retry = 2_000;
  let timer = null;

  const setState = (s) => {
    status.state = s;
    onStatus({ ...status });
  };
  const sendOn = (sock, m) => {
    try {
      if (sock && sock.readyState === 1) sock.send(JSON.stringify(m));
    } catch {
      // closed meanwhile
    }
  };
  const sendNow = (m) => sendOn(ws, m);

  /** The local OK for this job's task: a live grant, the server's `auto`, or the person's answer here. */
  async function allowedHere(m) {
    // chrome-install too goes through the person's OK here: this app has no own copy of the extension, and its code
    // drives every tab of the person's Chrome, so the server must not write it unasked.
    // A computer that holds a key for the person's vaults (devicekey.cjs) asks here for every task whatever the server
    // says: `auto` is the server's word only, and a command that runs unasked could read that key as this user. So the
    // rule that makes its approvals count is kept here, not on the server (docs/logins.md "Windows and Linux").
    if (m.auto === true && m.t !== 'chrome-install' && !device?.hasKey?.()) return { ok: true };
    // Update now runs no command of the server: only this app's own updater, which takes the newest signed release of
    // its channel from GitHub (as it does by itself every 5 minutes). The person asked for it on their phone or the web.
    if (m.t === 'action' && m.name === 'taskdesk.update') return { ok: true };
    // chrome-store runs nothing and reads nothing: it opens the one Web Store page built here (openChromeStore), where
    // Chrome itself asks before it adds the extension. The person's own click on the phone started it.
    if (m.t === 'chrome-store') return { ok: true };
    const task = taskOf(m);
    const key = task.id || '?';
    if (task.id && (grants.get(key) ?? 0) > Date.now()) return { ok: true };
    let q = asking.get(key);
    if (!q) {
      q = Promise.resolve()
        .then(() => confirm({ task, command: jobText(m), kind: m.t, purpose: m.purpose, timeoutMs: ASK_MS }))
        .catch(() => false)
        .finally(() => asking.delete(key));
      asking.set(key, q);
    }
    const yes = await q;
    // A job without a task (an older server) is allowed once, never for later jobs.
    if (yes && task.id) grants.set(key, Date.now() + GRANT_MS);
    return yes ? { ok: true } : { ok: false, error: 'The person did not allow this on their computer (the desktop app asked). Accept it; do not try another way.' };
  }

  function onJob(m) {
    const id = m.id;
    const known = jobs.get(id);
    if (known) {
      if (known.state === 'done') sendNow({ t: 'result', id, ...known.result });
      return;
    }
    jobs.set(id, { state: 'running' });
    status.runs++;
    void (async () => {
      const ok = await allowedHere(m);
      const r = ok.ok ? await execute(m) : { exitCode: null, output: '', ms: 0, error: ok.error };
      jobs.set(id, { state: 'done', result: r, at: Date.now() });
      log(`${m.t} ${ok.ok ? `exit ${r.exitCode}` : 'not allowed here'}`);
      sendNow({ t: 'result', id, ...r });
    })();
  }

  /** One job: a command or a file action. */
  async function execute(m) {
    const started = Date.now();
    const timeoutMs = Math.min(Math.max(Number(m.timeoutMs) || 600_000, 1_000), 600_000);
    try {
      if (m.t === 'chrome-store') {
        const r = openChromeStore(m.ext, { onError: (e) => log(`open Chrome Web Store failed: ${e?.message || e}`) });
        return { exitCode: 0, output: JSON.stringify(r), ms: Date.now() - started };
      }
      if (m.t === 'chrome-install') {
        const allow = ['manifest.json', 'background.js', 'config.js'];
        const files = m.files && typeof m.files === 'object' ? m.files : null;
        if (!files || Object.keys(files).length !== allow.length || !allow.every((k) => typeof files[k] === 'string' && files[k].length <= 200_000)) {
          return { exitCode: 1, output: '', ms: Date.now() - started, error: 'invalid extension bundle' };
        }
        const server = /server:\s*"(wss:\/\/[A-Za-z0-9.:\-\[\]]+\/chromebridge|ws:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\/chromebridge)"/.exec(files['config.js'])?.[1];
        const token = /token:\s*"([A-Za-z0-9_-]{32,128})"/.exec(files['config.js'])?.[1];
        if (!server || !token) {
          return { exitCode: 1, output: '', ms: Date.now() - started, error: 'config.js must point to /chromebridge and hold a valid token' };
        }
        const out = { ...files, 'config.js': `export const CONFIG = {\n  server: ${JSON.stringify(server)},\n  token: ${JSON.stringify(token)},\n};\n` };
        const dir = path.join(home, '.taskdesk', 'chrome-extension');
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        try {
          fs.chmodSync(dir, 0o700);
        } catch {}
        // The popup, confirm page and icons come base64 in `extra` (this app has no own copy): only these names.
        const extra = m.extra && typeof m.extra === 'object' ? m.extra : {};
        const EXTRA_NAME = /^([a-z][a-z0-9-]*\.(js|html|css)|icons\/icon(16|32|48|128)\.png)$/;
        for (const [name, b64] of Object.entries(extra)) {
          if (!EXTRA_NAME.test(name) || name === 'config.js' || typeof b64 !== 'string' || b64.length > 400_000) continue;
          const target = path.join(dir, name);
          fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
          fs.writeFileSync(target, Buffer.from(b64, 'base64'), { mode: 0o644 });
        }
        for (const k of allow) {
          const mode = k === 'config.js' ? 0o600 : 0o644;
          const target = path.join(dir, k);
          fs.writeFileSync(target, out[k], { mode });
          // writeFileSync sets the mode only on a new file: an older config.js (the token) must not stay readable.
          try {
            fs.chmodSync(target, mode);
          } catch {}
        }
        if (m.openChrome === true) {
          openFolder(dir, { onError: (e) => log(`open folder failed: ${e?.message || e}`) });
        }
        return { exitCode: 0, output: JSON.stringify({ dir, openedChrome: false, hasChrome: false }), ms: Date.now() - started };
      }
      if (m.t === 'action' && m.name === 'taskdesk.update') {
        if (!update) return { exitCode: 1, output: '', ms: 0, error: 'This app does not update itself from the server.' };
        return updateResult(await Promise.resolve().then(() => update.now()).catch(() => 'error'), Date.now() - started);
      }
      if (m.t === 'run') {
        if (typeof m.command !== 'string' || !m.command.trim()) return { exitCode: null, output: '', ms: 0, error: 'empty command' };
        const sh = shellFor(platform, m.command);
        return await run(sh.bin, sh.args, cwdOf(m.cwd), timeoutMs, started);
      }
      const a = checkFileAction(m.name, m.args);
      if (a.error) return { exitCode: null, output: '', ms: 0, error: a.error };
      const file = expandPath(a.path, home, platform);
      if (insideAny(file, refused, platform)) return { exitCode: 1, output: '', ms: Date.now() - started, error: 'The desktop app’s own files stay on this computer.' };
      if (a.name === 'file.read') {
        const st = fs.statSync(file);
        if (!st.isFile()) return { exitCode: 1, output: '', ms: Date.now() - started, error: 'not a file' };
        const fd = fs.openSync(file, 'r');
        const buf = Buffer.alloc(Math.min(st.size, FILE_MAX));
        fs.readSync(fd, buf, 0, buf.length, 0);
        fs.closeSync(fd);
        return { exitCode: 0, output: buf.toString('utf8') + (st.size > FILE_MAX ? `\n… (${st.size - FILE_MAX} more bytes)` : ''), ms: Date.now() - started };
      }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, a.content);
      return { exitCode: 0, output: `Wrote ${Buffer.byteLength(a.content)} bytes to ${file}`, ms: Date.now() - started };
    } catch (e) {
      return { exitCode: 1, output: '', ms: Date.now() - started, error: e.message };
    }
  }

  function cwdOf(cwd) {
    try {
      const d = cwd ? expandPath(cwd, home, platform) : home;
      return fs.statSync(d).isDirectory() ? d : home;
    } catch {
      return home;
    }
  }

  function run(bin, args, cwd, timeoutMs, started) {
    return new Promise((resolve) => {
      const win = process.platform === 'win32';
      // Its own process group (a timeout stops all of it); on Windows no console window of its own.
      const p = spawn(bin, args, { cwd, env: baseEnv(home, kitPath), stdio: ['ignore', 'pipe', 'pipe'], detached: !win, windowsHide: true });
      let out = '';
      let late = false;
      const add = (d) => {
        out = (out + d).slice(-OUTPUT_MAX * 2);
      };
      p.stdout.setEncoding('utf8').on('data', add);
      p.stderr.setEncoding('utf8').on('data', add);
      const t = setTimeout(() => {
        late = true;
        killTree(p, 'SIGTERM');
      }, timeoutMs);
      p.on('error', (e) => {
        clearTimeout(t);
        resolve({ exitCode: null, output: out.slice(-OUTPUT_MAX), ms: Date.now() - started, error: e.message });
      });
      p.on('close', (code, signal) => {
        clearTimeout(t);
        const cut = signal || late;
        resolve({ exitCode: code ?? null, output: out.slice(-OUTPUT_MAX), ms: Date.now() - started, ...(cut ? { error: `stopped${signal ? ` (${signal})` : ''}${late ? ' after the time limit' : ''}` } : {}) });
      });
    });
  }

  /** spawn / stdin / stdin-end / kill (Linux: sessions and Taskdesk's own steps, like the Mac). */
  function onProc(id, m, send) {
    if (m.t === 'spawn') {
      if (procs.has(id)) return;
      const general = capsFor(platform).includes('spawn');
      // Windows: only Cua Driver's MCP server, and only while the driver is here.
      const tool = general ? null : toolSpawn(m, cua());
      if (!general && !tool) return send({ t: 'exit', id, code: null, error: 'This computer runs commands only, not chat sessions.' });
      const argv = Array.isArray(m.argv) ? m.argv.filter((a) => typeof a === 'string') : [];
      const script = typeof m.script === 'string' ? m.script : null;
      if (!script && !argv.length) return send({ t: 'exit', id, code: null, error: 'nothing to run' });
      // Held until the local OK: stdin from the server waits in the meantime.
      const held = [];
      const entry = { p: null, held, ended: false };
      procs.set(id, entry);
      void allowedHere(m).then((ok) => {
        if (entry.ended) return;
        if (!ok.ok) {
          procs.delete(id);
          return send({ t: 'exit', id, code: null, error: ok.error });
        }
        const env = baseEnv(home, kitPath);
        if (m.env && typeof m.env === 'object') for (const [k, v] of Object.entries(m.env)) if (typeof v === 'string' && ENV_OK.test(k)) env[k] = v;
        // Cua Driver sends no telemetry from Taskdesk's runs.
        if (argv[0] === 'cua-driver' && !script) Object.assign(env, { CUA_DRIVER_RS_TELEMETRY_ENABLED: '0', DO_NOT_TRACK: '1' });
        const shell = process.env.SHELL || '/bin/bash';
        const args = script ? ['-lc', script] : ['-lc', 'c=$(command -v "$1" 2>/dev/null) || c="$HOME/.local/bin/$1"; shift; exec "$c" "$@"', 'taskdesk', ...argv];
        let p;
        try {
          p = tool
            ? spawn(tool.bin, tool.args, { cwd: cwdOf(m.cwd), env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
            : spawn(shell, args, { cwd: cwdOf(m.cwd), env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
        } catch (e) {
          procs.delete(id);
          return send({ t: 'exit', id, code: null, error: e.message });
        }
        entry.p = p;
        p.stdout.on('data', (d) => send({ t: 'out', id, d: d.toString('base64') }));
        p.stderr.on('data', (d) => send({ t: 'err', id, d: d.toString('base64') }));
        p.stdin.on('error', () => {});
        for (const h of held) h();
        held.length = 0;
        let failed = null;
        p.on('error', (e) => (failed = e.message));
        p.on('close', (code, signal) => {
          procs.delete(id);
          send({ t: 'exit', id, code, signal, ...(failed ? { error: failed } : {}) });
        });
      });
      return;
    }
    const e = procs.get(id);
    if (!e) return;
    const act = () => {
      if (m.t === 'stdin' && typeof m.d === 'string') e.p.stdin.write(Buffer.from(m.d, 'base64'));
      else if (m.t === 'stdin-end') e.p.stdin.end();
      else if (m.t === 'kill') killTree(e.p, m.signal === 'SIGKILL' || m.signal === 'SIGINT' ? m.signal : 'SIGTERM');
    };
    if (e.p) act();
    else if (m.t === 'kill') {
      e.ended = true;
      procs.delete(id);
      send({ t: 'exit', id, code: null, signal: 'SIGTERM' });
    } else e.held.push(act);
  }

  function endProcs() {
    for (const [id, e] of procs) {
      if (!e.p) {
        e.ended = true;
        procs.delete(id);
        continue;
      }
      killTree(e.p, 'SIGTERM');
      setTimeout(() => killTree(e.p, 'SIGKILL'), 5_000).unref?.();
    }
  }

  const statsOf = () => {
    const ch = channel ? channelNow(channel) : null;
    return { t: 'stats', caps: capsFor(platform, !!cua(), !!device, !!channel, !!update), ...(ch ? { channel: ch } : {}), ...(device ? { guard: device.guardInfo() } : {}), ...machine(home), claude: claudeHere(home), ...agentsOf(agents), ...chromePortOf(chromePort()), ...updateFields(update) };
  };

  /**
   * This computer as a device for the person's vaults (devicekey.cjs): the Mac's messages (server/macagent.ts), the
   * same answers. true when the message was one of them.
   */
  function onDevice(m, send) {
    const id = typeof m.id === 'string' ? m.id : null;
    const result = (r) => send({ t: 'guard-result', id, ...r });
    const later = (p) => void Promise.resolve(p).then(result, (e) => result({ ok: false, error: String(e?.message || e) }));
    if (m.t === 'logins-key' && id) return (later(device.register()), true);
    if (m.t === 'logins-share' && id) return (later(device.share(m)), true);
    if (m.t === 'guard-pair-begin' && id) return (result(device.pairBegin(m.commit)), true);
    if (m.t === 'guard-pair' && id) return (later(device.pair(m.publicKey, m.nonce).then((r) => ({ ...r, guard: device.guardInfo() }))), true);
    if (m.t === 'guard-unpair' && id) return (result({ ...device.unpair(m.text, m.signature), guard: device.guardInfo() }), true);
    // The answer goes at once and nowhere else (no log): the opened tokens of an approval.
    if (m.t === 'logins-ask') return (device.ask(m, (a) => sendNow({ t: 'logins-local', ...a }), sendNow), true);
    if (device.mintMessage(m, sendNow)) return true;
    if (m.t === 'logins-dismiss') return (device.dismiss(m.id), true);
    return false;
  }

  function connect() {
    if (!WebSocketImpl) {
      status.error = 'This app has no WebSocket: update the desktop app.';
      return setState('offline');
    }
    setState('connecting');
    let sock;
    try {
      // Node's WebSocket sends no Origin (the server refuses the channel with one) and takes headers.
      // On the Taskdesk network the channel goes through the app's proxy, with its secret (headers(), mesh.cjs).
      sock = new WebSocketImpl(channelUrl(server), { headers: { 'x-taskdesk': '1', ...headers() } });
    } catch (e) {
      status.error = e.message;
      return scheduleRetry();
    }
    ws = sock;
    const send = (m) => sendOn(sock, m);
    let stats = null;
    let beat = null;
    // Anything from the server within a minute counts as alive (it sends `ping` every 25 s); else reconnect.
    let heard = Date.now();
    sock.addEventListener('open', () => {
      retry = 2_000;
      status.error = null;
      send({ ...helloOf({ platform, host, version, agent: AGENT, home, cua: !!cua(), device, claude: claudeHere(home), channel, chromePort: chromePort(), update }), ...agentsOf(agents) });
      // The caps go along: Cua Driver may come (or go) while the app runs.
      stats = setInterval(() => send(statsOf()), 60_000);
      beat = setInterval(() => {
        if (Date.now() - heard > 60_000) sock.close();
      }, 30_000);
    });
    sock.addEventListener('message', (ev) => {
      heard = Date.now();
      let m;
      try {
        m = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString());
      } catch {
        return;
      }
      if (!m || typeof m !== 'object') return;
      if (m.t === 'ping') return send({ t: 'pong' });
      if (m.t === 'pending') return setState('waiting-for-ok');
      if (m.t === 'ready') {
        status.since = Date.now();
        setState('connected');
        log(`connected to ${server}`);
        for (const [id, j] of jobs) if (j.state === 'done' && Date.now() - j.at > KEEP_MS) jobs.delete(id);
        for (const [id, j] of jobs) if (j.state === 'done') send({ t: 'result', id, ...j.result });
        // The agent commands the server may start here: checked now, the answer goes with the stats at once.
        if (Array.isArray(m.agents)) void agents.setBins(m.agents).then(() => status.state === 'connected' && sendOn(sock, statsOf()), () => {});
        return;
      }
      if ((m.t === 'run' || m.t === 'action' || m.t === 'chrome-install' || m.t === 'chrome-store') && typeof m.id === 'string') return onJob(m);
      if (m.t === 'ack' && typeof m.id === 'string') {
        if (jobs.get(m.id)?.state === 'done') jobs.delete(m.id);
        return;
      }
      if (status.state === 'connected' && m.t === 'update-channel' && typeof m.id === 'string') {
        const r = channelAnswer(channel, m.channel === 'trunk' ? 'edge' : m.channel);
        if (r.ok) log(`update channel: ${r.channel}`);
        return send({ t: 'guard-result', id: m.id, ...r });
      }
      if (status.state === 'connected' && device && onDevice(m, send)) return;
      // The Mac's other extras (Computer guard, passkeys, items) are not asked of a computer without those caps.
      if (status.state === 'connected' && typeof m.id === 'string' && ['spawn', 'stdin', 'stdin-end', 'kill'].includes(m.t)) onProc(m.id, m, send);
    });
    sock.addEventListener('error', (e) => {
      status.error ??= e?.message || 'connection failed';
    });
    sock.addEventListener('close', (ev) => {
      clearInterval(stats);
      clearInterval(beat);
      endProcs();
      if (ws !== sock) return;
      ws = null;
      status.since = null;
      if (ev?.code === 4403) status.error = 'The server did not allow this computer.';
      setState(stopped ? 'off' : 'offline');
      if (!stopped) scheduleRetry();
    });
  }

  function scheduleRetry() {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(connect, retry);
    timer.unref?.();
    retry = Math.min(retry * 2, 60_000);
  }

  return {
    /** A step of this app's update (main.cjs sendUpdate): to the server at once, so the phone and the web follow it. */
    updateProgress(p) {
      if (!update || status.state !== 'connected' || !p || typeof p !== 'object') return;
      const { available } = updateFields({ available: update.available });
      sendNow({ t: 'update-progress', update: { ...p, at: Number(p.at) || Date.now() }, ...(typeof available === 'boolean' ? { available } : {}) });
    },
    start() {
      if (!server || !stopped) return;
      stopped = false;
      connect();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      try {
        ws?.close();
      } catch {
        // closed
      }
      ws = null;
      setState('off');
    },
    /** Reconnect now (back from sleep, network back). */
    retryNow() {
      if (stopped || ws) return;
      retry = 2_000;
      clearTimeout(timer);
      connect();
    },
    status: () => ({ ...status }),
    /** Tell the server now what this computer can do (after Cua Driver was installed). */
    refresh() {
      if (status.state === 'connected') sendNow(statsOf());
    },
    /** The local OKs that are live (task id → until), for the menu. */
    grants: () => new Map([...grants].filter(([, until]) => until > Date.now())),
    forgetGrants: () => grants.clear(),
    _jobs: jobs,
    _execute: execute,
    _onProc: onProc,
  };
}

/** Whether the desktop app runs the agent: outside macOS, with a server (not the local service, also one on the Taskdesk network), not in the smoke test. */
function shouldRun({ platform = process.platform, url, env = process.env, mesh = false } = {}) {
  if (platform === 'darwin' || env.TASKDESK_COMPUTER_CHANNEL === 'off') return false;
  // A server on the Taskdesk network: its address is the app's proxy on 127.0.0.1, but it is a server.
  if (mesh && env.TASKDESK_SMOKE !== '1') return true;
  // `on`: also with a local test instance (TASKDESK_DEMO=1 takes loopback connections as a computer).
  if (env.TASKDESK_COMPUTER_CHANNEL === 'on') return true;
  if (env.TASKDESK_SMOKE === '1') return false;
  try {
    const host = new URL(url).hostname;
    return !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host);
  } catch {
    return false;
  }
}

/** The local question's text (main.cjs shows it in a dialog). */
/** Taskdesk's own steps the server names (server/macchannel.ts `MacPurpose`): the question says what they are for in
 *  plain words. A fixed list, so a server can never put its own text into the question. */
const PURPOSES = {
  'import-scan': 'Taskdesk wants to see what is on this computer for “Import from your computer”: only names and counts, nothing is copied yet.',
  'import-copy': 'Taskdesk wants to copy what you ticked in “Import from your computer” to your server.',
  'claude-key': 'Taskdesk wants to make a key for your server with Claude Code here (claude setup-token). Your browser opens Claude’s page: click Authorize there. Claude Code stays signed in here.',
  'signin-chatgpt': 'Taskdesk wants to open ChatGPT’s sign-in page in your browser here, for your server. Enter the code your server shows. Nothing on this computer changes.',
  'signin-google': 'Taskdesk wants to open Google’s sign-in page in your browser here, for your server. Nothing on this computer changes.',
  'signin-openrouter': 'Taskdesk wants to open OpenRouter’s sign-in page in your browser here, for your server. Nothing on this computer changes.',
};
const PREVIEW_CHARS = 140;

/** The command, short: its first line (cut at PREVIEW_CHARS) and how many lines follow. `cut`: there is more to show. */
function commandPreview(command) {
  const lines = String(command || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const first = lines[0] || '';
  const head = first.length > PREVIEW_CHARS ? `${first.slice(0, PREVIEW_CHARS)}…` : first;
  const more = lines.length - 1;
  return { text: more > 0 ? `${head}\n${L(more === 1 ? '(1 more line)' : '({n} more lines)', { n: more })}` : head, cut: more > 0 || first.length > PREVIEW_CHARS };
}

/** The local question, kept short: what it is for (a sentence a person understands), the task, the start of the
 *  command (the whole one behind "Show the command", `full`), and how long a yes counts. */
function confirmText({ task, command, kind, purpose }) {
  const own = typeof purpose === 'string' && Object.hasOwn(PURPOSES, purpose) ? L(PURPOSES[purpose]) : null;
  const message = own ?? (kind === 'spawn'
    ? (/^claude\b/.test(command) ? L('A Taskdesk agent wants to start an agent chat on this computer.') : command === 'cua-driver mcp' ? L('A Taskdesk agent wants to use the apps on this computer in the background (Cua Driver) on this computer.') : L('A Taskdesk agent wants to run a step on this computer.'))
    : kind === 'action' ? L('A Taskdesk agent wants to use a file on this computer.') : L('A Taskdesk agent wants to run a command on this computer.'));
  const p = commandPreview(command);
  const who = own ? L('You started this in Taskdesk.') : L('Chat: {title}', { title: task.title || task.id || L('unknown') });
  return {
    message,
    detail: `${who}\n\n${p.text}\n\n${L('A yes counts for this chat for {hours} hours.', { hours: GRANT_MS / 3_600_000 })}`,
    full: p.cut ? (command.length > 20_000 ? `${command.slice(0, 20_000)}…` : command) : null,
  };
}

module.exports = { updateResult, updateFields, baseEnv, claudeOfConfig, claudeHere, commandPreview, PURPOSES, platformName, channelUrl, onPath, shellFor, expandPath, samePath, insideAny, machine, capsFor, helloOf, channelAnswer, toolSpawn, checkFileAction, jobText, taskOf, openFolder, openChromeStore, createAgent, shouldRun, confirmText, GRANT_MS, ASK_MS };
