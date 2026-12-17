// Taskdesk desktop app (macOS, Windows, Linux): a window that shows the Taskdesk service.
// Links and sign-ins open in the person's default browser (`openInBrowser`). The Mac and Linux apps carry the Taskdesk
// service and start it themselves when no server is set (localservice.cjs); a server stays the second choice on the
// start page. Windows has no local service and no AppleScript: the app shows a Taskdesk server (its address on the
// start page or `--server=…`).
const { app, autoUpdater, BrowserWindow, Menu, Notification, clipboard, dialog, ipcMain, nativeTheme, net, powerMonitor, protocol, safeStorage, screen, session, shell, systemPreferences } = require('electron');
const updater = require('./updater.cjs');
// Squirrel gives the shortcut hook 15 seconds. Handle it before loading the normal desktop startup modules.
if (process.platform === 'win32' && updater.handleSquirrelEvent(app)) return;
// If that hook was cancelled before the shortcuts were written, create them on this start (#1474).
if (process.platform === 'win32') updater.repairMissingShortcuts(app);

const { execFile, execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const chromeSession = require('./chrome-session.cjs');
const connect = require('./connect.cjs');
const netcheck = require('./netcheck.cjs');
const dictation = require('./dictation.cjs');
const lifecycle = require('./lifecycle.cjs');
const server = require('./server.cjs');
const { mainWindowOptions, showMainWindow, windowBackground } = require('./window.cjs');
const approval = require('./approval.cjs');
const launchd = require('./launchd.cjs');
const perms = require('./permissions.cjs');
const install = require('./install.cjs');
const allowPanel = require('./allowpanel.cjs');
const platform = require('./platform.cjs');
const { externalAllowed } = require('./links.cjs');
// The channel a server this app sets up installs and follows (#1104): the app's own, also on a new install before its
// first update check (asked at the start, nothing written).
const ownChannel = updater.ownChannel({ pointer: updater.releaseSource({ fetch: (u, o) => net.fetch(u, o) }).pointer, current: app.getVersion() });
const { createQuitGuard } = require('./quitguard.cjs');
const computerAgent = require('./computeragent.cjs');
const deviceKey = require('./devicekey.cjs');
const cuaDriver = require('./cuadriver.cjs');
const serverVersion = require('./serverversion.cjs');
const linux = require('./linux.cjs');
const mesh = require('./mesh.cjs');
const watch = require('./watch.cjs');
const chromeRelay = require('./chromerelay.cjs');
const oauthListen = require('./oauthcallback.cjs');
const joinhandover = require('./joinhandover.cjs');
const setupClaim = require('./setupclaim.cjs');
const appPage = require('./apppage.cjs');
const soundGate = require('./soundgate.cjs');
// The app's own page (apppage.cjs): the scheme must be known before the app is ready.
appPage.registerScheme(protocol);
const setupWatch = require('./setupwatch.cjs');
const cloudCreate = require('./cloudcreate.cjs');
const createFlowMod = require('./createflow.cjs');
const createdListMod = require('./createdlist.cjs');
const localService = require('./localservice.cjs');
const cloudSignIn = require('./cloudsignin.cjs');
const cloudPage = require('./cloudpage.cjs');
// L(key, vars): a text of the app's own menus, dialogs and pages in the person's language (i18n.cjs; the page tells it).
const i18n = require('./i18n.cjs');
const L = i18n.t;
// The version a person sees (About, Settings): Taskdesk's X.Y.Z and the build, never the updaters' number (appversion.cjs).
const appVersion = require('./appversion.cjs');

const MAC = process.platform === 'darwin';
const WIN = process.platform === 'win32';
const LINUX = process.platform === 'linux';
// Linux: AppImage, .deb, .rpm or a plain folder (linux.cjs); it decides how the app updates and integrates.
const LINUX_KIND = LINUX ? linux.installKind() : null;
// The AppImage's runtime sets these for the app; they must not reach what the app starts (Chrome, the commands of
// "Run on your computer"): a program started from there would take itself for this AppImage.
const APPIMAGE = LINUX_KIND === 'appimage' ? process.env.APPIMAGE : null;
// Every restart of the app goes through here (a join, a server switch, a new port, the Allow panel's restart). Linux: a
// waiter of its own starts the app (an AppImage from its file, not its mount) once this process is gone, and the app
// quits the normal way (linux.cjs restartApp, #1110). Mac and Windows: Electron's relaunch, then exit.
let restarting = false;
function restart() {
  if (restarting) return;
  restarting = true;
  // Never hand the new process the way this one was started: a `--server=` it has since saved itself, or a
  // taskdesk:// link that is used up by now (a join that ran, a setup it watches) and would open again otherwise.
  const args = platform.restartArgs(process.argv.slice(1));
  if (!LINUX) {
    app.relaunch({ args });
    return void app.exit(0);
  }
  linux.restartApp({ app, plan: linux.restartPlan({ appImage: APPIMAGE, args }), log: (t) => console.log('[restart]', t) });
}
if (LINUX) for (const k of ['APPIMAGE', 'APPDIR', 'ARGV0', 'OWD']) delete process.env[k];

// Notifications and the taskbar button: the installed app claims the id of its Squirrel shortcuts
// (com.squirrel.<name>.<exe>), the zip an id of its own; each window also names its icon and start command
// (updater.windowsIdentity), so the taskbar never shows Windows' generic icon.
const WIN_ID = WIN ? updater.windowsIdentity() : null;
if (WIN_ID) app.setAppUserModelId(WIN_ID.appId);
function taskbarDetails(w) {
  if (!WIN_ID) return;
  try {
    w.setAppDetails(WIN_ID.details);
  } catch (err) {
    console.log('[taskbar]', err?.message || err);
  }
}

app.setName('Taskdesk');
// Keep Chromium's network service off raw LAN DNS on macOS so every lookup goes through mDNSResponder (#1370).
netcheck.disableAsyncDns(app.commandLine);
const SERVER_FILE = path.join(app.getPath('userData'), 'server.json');
// `Taskdesk.exe --server=https://…` (Windows, Linux): save the address once, like install.sh does on the Mac.
const SERVER_ARG = platform.serverArg(process.argv);
if (SERVER_ARG) {
  try {
    server.write(SERVER_FILE, SERVER_ARG);
  } catch (err) {
    console.log('[server]', err.message);
  }
}
const URL = server.resolve({ file: SERVER_FILE });
// The Taskdesk network (mesh.cjs, docs/mesh.md): a server joined with an invite link, reached through the app's own helper
// instead of Tailscale. URL is then the helper's proxy on this computer. TASKDESK_URL (development) wins.
const MESH = process.env.TASKDESK_URL ? null : server.readMesh(SERVER_FILE);
// The Taskdesk service this app carries (macOS, Linux; localservice.cjs, scripts/desktop-service.mjs), null in a build
// without it (Windows, `pnpm app`, install.sh's Mac app). TASKDESK_LOCAL_SERVICE=0 leaves it off.
const BUNDLE = process.env.TASKDESK_LOCAL_SERVICE === '0' ? null : localService.bundleOf(process.resourcesPath);
// No server set (the address is this computer's): the app starts its own service and shows it. The Mac runs it also
// while the app shows a server: it carries the server's link to this Mac (server/macagent.ts).
// A port below 1024 is no service of ours (a person cannot bind it; the checks use 127.0.0.1:9 for "no server").
const SELF_SERVICE = !!BUNDLE && (MAC || LINUX) && !MESH && connect.isLocal(URL) && localService.portOf(URL) >= 1024;
// The saved servers (servers.cjs, File › Server): "This computer" is one of them wherever the app carries its own
// service (Mac, Linux), so one can always go back to it. The first start with the list brings the server of before
// into it (server.migrate), so nobody loses theirs.
const HAS_LOCAL = !!BUNDLE && (MAC || LINUX);
const serversOpts = () => ({ local: HAS_LOCAL, localName: L('This computer') });
try {
  server.migrate(SERVER_FILE, { local: HAS_LOCAL });
} catch (err) {
  console.log('[servers]', err.message);
}
// Without a service of its own (Windows) the first screen is the welcome tour's "Your agents need a computer that never sleeps"
// (web/where.tsx, shipped in resources/web; apppage.cjs) instead of the plain start page, so setting up or joining a
// server looks the same as on a Mac or Linux. A dev run (`pnpm app`) uses the repository's dist/ once it is built.
// The same page is the one wizard for a new server on every computer (File › Set Up a New Server…, the setup agent's
// Create my server, a taskdesk://setup link: `openWizard`); the Mac and Linux apps take it from the service they carry.
const WEB_DIR = [
  app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(__dirname, '..', 'dist'),
  BUNDLE ? path.join(BUNDLE.root, 'dist') : '',
].find((d) => d && fs.existsSync(path.join(d, 'where.html'))) || '';
const START_PAGE = !MAC && !SELF_SERVICE && !!WEB_DIR;
const verifyLocalOwner = () => !LINUX || !SELF_SERVICE || localService.ownsListener(localService.portOf(URL), process.getuid());
let local = null;
// The live network on this computer (mesh.writeLive): the Mac's own service (its computer channel, server/macagent.ts)
// and the kit's commands on every platform (kit/lib/meshlive.mjs) read it.
const MESH_LIVE = path.join(app.getPath('userData'), 'mesh-live.json');
// The Mac's own Taskdesk service while the main window shows a server (null: the app shows it, or not a Mac): it runs in
// the background and carries the Mac's link to the server (server/macagent.ts). Elsewhere the link runs inside the app.
const LOCAL_BESIDE = MAC ? server.localBeside(URL, !!MESH) : null;
// Not on a Taskdesk network (any more): a proxy file left from before (a relaunch ends the helper without its exit
// event) must not make this computer's service or the kit look for a proxy that is gone.
if (!MESH) mesh.removeLive(MESH_LIVE);
// App preferences of this Mac.
const PREFS_FILE = path.join(app.getPath('userData'), 'prefs.json');
function readPrefs() {
  try {
    return JSON.parse(fs.readFileSync(PREFS_FILE, 'utf8')) || {};
  } catch {
    return {};
  }
}
function setPref(key, value) {
  const prefs = { ...readPrefs(), [key]: value };
  try {
    // Through a temp file and a rename, so a crash mid-write never leaves a broken prefs.json.
    const tmp = `${PREFS_FILE}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(prefs, null, 2));
    fs.renameSync(tmp, PREFS_FILE);
  } catch (err) {
    console.log('[prefs] could not save:', err.message);
  }
}
// The menus, dialogs and start pages follow the language the page uses (web/i18n.ts tells it through preload's
// setLanguage); kept in prefs.json so the start page before the server answers speaks it too.
i18n.setLang(readPrefs().lang);
const { installFrontGuard } = require('./frontguard.cjs');
let win = null;
let guardAutoRaise;
let dict = null;

function halves() {
  const { workArea } = screen.getPrimaryDisplay();
  const w = Math.round(workArea.width / 2);
  return {
    left: { x: workArea.x, y: workArea.y, width: w, height: workArea.height },
    right: { x: workArea.x + w, y: workArea.y, width: workArea.width - w, height: workArea.height },
    full: { ...workArea },
  };
}

// Where the window opens: the whole screen.
function startBounds() {
  return halves().full;
}

function osa(script) {
  if (!MAC) return Promise.resolve(null);
  return new Promise((resolve) => execFile('osascript', ['-e', script], (err, out) => resolve(err ? null : out.trim())));
}

function spawnDetached(cmd, args) {
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: false });
    child.on('error', (err) => console.log('[spawn]', cmd, err.message));
    child.unref();
    return true;
  } catch (err) {
    console.log('[spawn]', cmd, err.message);
    return false;
  }
}

/**
 * Every link the app's pages open (target=_blank, window.open, a sign-in page): the person's default browser, on every
 * platform. It once went into Google Chrome by name (`open -na "Google Chrome"`, Chrome's path elsewhere): on a fresh
 * computer without Chrome, or a Chrome that was never started, "Open sign-in page" for Claude and GitHub did nothing.
 * Only http, https and mailto reach the system (`externalAllowed`, links.cjs); any other scheme is dropped.
 */
function openInBrowser(url) {
  if (!externalAllowed(url)) {
    console.log('[link] not opened, scheme not allowed:', String(url).slice(0, 40));
    return;
  }
  shell.openExternal(url).catch((err) => console.log('[link] could not open', url, err.message));
}

// Local browser (artifacts): the page shows claude.ai artifacts in a <webview> with its own persistent session.
// Only claude.ai pages, pages on this computer (localhost, 127.0.0.1), on the tailnet (*.ts.net) and the Taskdesk
// network's share links on the app's own proxy (`http://<id>.share.localhost:<port>`) may load there, without Node and
// without a preload. The same rule as PREVIEW_OK in web/links.ts (web/netlinks.test.ts checks it).
const ARTIFACT_PARTITION = 'persist:claude';
const WEBVIEW_OK =
  /^(https:\/\/((?:[\w-]+\.)*claude\.ai|(?:[\w-]+\.)*claude\.site|[\w-]+\.[\w-]+\.ts\.net)(:\d+)?|https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?|http:\/\/[a-f0-9]{12,32}\.share\.localhost(:\d+)?)(\/|$)/;
// The "Local browser (integrated)" choice for any other site (web/links.ts `openLinkAs` 'app'): a session of its own, apart from
// the claude.ai one, so an outside page never sees the claude.ai sign-in. Any http(s) page may load there, like a tab
// in a browser; still without Node and without a preload.
const WEB_PARTITION = 'persist:web';
const WEB_OK = /^https?:\/\//i;
// Sign-in pages may open as a popup inside the preview session; all other links go to the default browser.
const AUTH_OK = /^https:\/\/((?:[\w-]+\.)*claude\.ai|accounts\.google\.com|appleid\.apple\.com|(?:[\w-]+\.)*anthropic\.com)(\/|$)/;

function setupArtifactSession() {
  // A plain Chrome user agent: Google sign-in refuses browsers that say "Electron".
  const ua = app.userAgentFallback.replace(/\s(Electron|Taskdesk|taskdesk)\/\S+/g, '');
  session.fromPartition(ARTIFACT_PARTITION).setUserAgent(ua);
  // Outside sites get no permissions: no clipboard read, microphone, camera, location, notifications, devices or
  // external protocol handlers (Electron grants every request when no handler is set). Full screen and writing to
  // the clipboard stay, like a browser tab without prompts.
  const web = session.fromPartition(WEB_PARTITION);
  web.setUserAgent(ua);
  const WEB_ALLOWED = new Set(['fullscreen', 'clipboard-sanitized-write']);
  web.setPermissionRequestHandler((_wc, permission, cb) => cb(WEB_ALLOWED.has(permission)));
  web.setPermissionCheckHandler((_wc, permission) => WEB_ALLOWED.has(permission));
  web.setDevicePermissionHandler(() => false);
}

// The page may ask to copy the claude.ai sign-in of a Chrome profile into the preview session.
// Only the Taskdesk page itself may ask, never a webview or another page.
const ORIGIN = new globalThis.URL(URL).origin;
function sameOrigin(url) {
  try {
    return new globalThis.URL(url).origin === ORIGIN;
  } catch {
    return false;
  }
}
function fromTaskdesk(e) {
  return !!win && e.sender === win.webContents && !!e.senderFrame && !e.senderFrame.parent && sameOrigin(e.senderFrame.url);
}
/** The calls of the setup wizard's server screens (web/ServerWizard.tsx): from the server's page, or from the app's own start page (apppage.cjs). */
function fromWizard(e) {
  return fromTaskdesk(e) || (!!WEB_DIR && !!win && e.sender === win.webContents && !!e.senderFrame && !e.senderFrame.parent && appPage.isAppPage(e.senderFrame.url));
}
ipcMain.handle('claude-session:profiles', async (e) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  return chromeSession.listProfiles();
});
ipcMain.handle('claude-session:import', async (e, dir) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  try {
    const count = await chromeSession.importInto(session.fromPartition(ARTIFACT_PARTITION), dir);
    return { ok: true, count };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});

// Whether Taskdesk is the app in front. app.isActive() exists only on macOS (elsewhere it is undefined and calling it
// threw in the main process on Windows); there a focused window of ours means the same.
const appActive = () => (MAC ? app.isActive() : BrowserWindow.getFocusedWindow() != null);

// A click into a window of an inactive Taskdesk (preload.cjs): bring the app forward with it.
ipcMain.on('window:clicked', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w || w.isDestroyed() || appActive()) return;
  app.focus({ steal: true });
  w.focus();
});

// A picture of the window for a bug report (web/BugReport.tsx): JPEG, longest side at most 2000 px. Only the app's own
// windows ask (the page itself, not a frame in it).
ipcMain.handle('window:capture', async (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w || w.isDestroyed() || w !== win || !e.senderFrame || e.senderFrame.parent) return null;
  try {
    let img = await e.sender.capturePage();
    const { width, height } = img.getSize();
    const scale = Math.min(1, 2000 / Math.max(width, height, 1));
    if (scale < 1) img = img.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'good' });
    for (const q of [80, 60, 45]) {
      const jpg = img.toJPEG(q);
      if (jpg.length <= 1_400_000) return `data:image/jpeg;base64,${jpg.toString('base64')}`;
    }
    return null;
  } catch {
    return null;
  }
});

// clipboard_set (server/clipboard.ts, preload.cjs clipboardWrite): only the app's own top window writes, plain text up
// to 32 KB (the server's limit); never reads the clipboard.
ipcMain.handle('clipboard:write', (e, text) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w || w.isDestroyed() || w !== win || !e.senderFrame || e.senderFrame.parent) return false;
  if (typeof text !== 'string' || !text || Buffer.byteLength(text) > 32 * 1024) return false;
  clipboard.writeText(text);
  return true;
});

// Only a new Needs you task with automatic raising enabled can arm the keyboard guard.
ipcMain.handle('window:front', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w || w.isDestroyed() || w !== win || !e.senderFrame || e.senderFrame.parent) return false;
  if (appActive()) return false;
  guardAutoRaise();
  if (w.isMinimized()) w.restore();
  // app.focus({ steal: true }) does nothing on current macOS (apps may no longer take the focus themselves), so the
  // app asks Launch Services, like a click on its Dock icon: `open -a` on its own bundle activates this running app.
  // No w.focus() before it: an inactive app's own activation attempt made the first `open -a` after it fail.
  const front = () => {
    if (w.isDestroyed()) return;
    w.show();
    w.focus();
  };
  // Windows lets an app in the background only flash its taskbar button; a moment on top brings the window forward.
  if (!MAC) {
    if (WIN) {
      w.setAlwaysOnTop(true);
      front();
      w.setAlwaysOnTop(false);
    } else front();
    return true;
  }
  const bundle = app.getPath('exe').replace(/\/Contents\/MacOS\/[^/]+$/, '');
  if (!bundle.endsWith('.app')) {
    app.focus({ steal: true });
    front();
    return true;
  }
  execFile('open', ['-a', bundle], (err) => {
    if (err) app.focus({ steal: true });
    front();
  });
  return true;
});

// Approval cards: the passkey page opens as a small Chrome app window (approval.cjs has the why: Electron has no
// passkeys for other sites). Without Chrome it opens in the person's default browser, which has passkeys too; then no
// AppleScript to Chrome runs (a `tell application "Google Chrome"` without Chrome asks "Where is Google Chrome?").
ipcMain.handle('approval:open', async (e, raw) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  const url = approval.approvalUrl(raw);
  if (!url) return false;
  const bounds = win && !win.isDestroyed() ? win.getBounds() : null;
  const area = bounds ? screen.getDisplayMatching(bounds).workArea : null;
  const chrome = platform.findChrome();
  if (!chrome) {
    await shell.openExternal(url);
    return true;
  }
  if (!MAC) {
    if (!spawnDetached(chrome, platform.chromeAppArgs(approval.openArgs(url, bounds, area)))) await shell.openExternal(url);
    return true;
  }
  const script = approval.frontScript(url);
  const stale = approval.closeScript(url, { exact: true });
  if (stale) await osa(stale);
  warnSecureDns(url);
  // Chrome's own program, not `open -na`: a second launch hands the window to the running Chrome; `open -na` while
  // Chrome ran gave a "Something went wrong" window instead of the page on some Macs.
  if (!spawnDetached(chrome, platform.chromeAppArgs(approval.openArgs(url, bounds, area)))) {
    await shell.openExternal(url);
    return true;
  }
  // Chrome opens it behind the Taskdesk window: raise it once it is there (Chrome may take a moment to start).
  for (let i = 0; script && i < 20; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if ((await osa(script)) === 'true') break;
  }
  return true;
});
ipcMain.handle('approval:close', async (e, raw) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  const url = approval.approvalUrl(raw);
  const script = url && approval.closeScript(url);
  // Only Chrome's app window can be closed from here; a tab of the default browser stays for the person to close.
  if (!script || !platform.findChrome()) return false;
  return (await osa(script)) !== null;
});
// A connector's sign-in on a server reached through its Taskdesk network: the browser cannot open the server's name
// there, so this app receives the provider's answer on a one-shot loopback listener (oauthcallback.cjs) and hands it to
// the server over the network. Null without the network: the browser comes back to the server's own name then.
let oauthWait = null;
let oauthSeq = 0;
// The last listener's port: the next sign-in tries it first, so the kit keeps its client for the same redirect.
let oauthPort = 0;
const stopOauthWait = () => (oauthSeq++, oauthWait?.close(), (oauthWait = null));
ipcMain.handle('oauth-callback:start', async (e, raw) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  const connector = String(raw || '');
  if (!MESH || !oauthListen.CONNECTOR_NAME.test(connector)) return null;
  stopOauthWait();
  const seq = oauthSeq;
  const w = await oauthListen.listen({
    connector,
    port: oauthPort,
    finish: async (url) => {
      const r = await fetch(`${URL}/api/logins/finish`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-taskdesk': '1', ...meshHeaders() },
        body: JSON.stringify({ name: connector, url }),
        signal: AbortSignal.timeout(60_000),
      });
      const j = await r.json().catch(() => ({}));
      return r.ok ? { ok: j.ok === true, error: j.error || '' } : { ok: false, error: j.error || `The server answered ${r.status}.` };
    },
    done: (result) => {
      if (oauthWait === w) oauthWait = null;
      if (!win || win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.webContents.send('oauth-callback:done', result);
    },
  });
  // Another start or a cancel came while this one opened: it is not wanted any more.
  if (seq !== oauthSeq) {
    w.close();
    return null;
  }
  oauthWait = w;
  oauthPort = w.port;
  return { redirect: w.redirect };
});
// The server started the sign-in with the listener's address: only the answer with its state counts.
ipcMain.handle('oauth-callback:expect', (e, authorizeUrl) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  const state = oauthListen.stateOf(authorizeUrl);
  if (!oauthWait || !state) return false;
  oauthWait.expect(state);
  return true;
});
ipcMain.handle('oauth-callback:cancel', (e) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  stopOauthWait();
});
// Chrome's Secure DNS in "secure" mode (a public resolver, no fallback) cannot find a tailnet name (*.ts.net is not in
// public DNS): the approval window then stays empty. Say so once per app start, with the setting that fixes it.
let secureDnsWarned = false;
function warnSecureDns(url) {
  if (secureDnsWarned) return;
  const state = path.join(os.homedir(), 'Library', 'Application Support', 'Google', 'Chrome', 'Local State');
  fs.readFile(state, 'utf8', (err, text) => {
    if (err || !approval.secureDnsBlocks(text, url)) return;
    secureDnsWarned = true;
    new Notification({
      title: L('Chrome cannot open this approval page'),
      body: L('Chrome’s Secure DNS uses a public resolver that does not know tailnet names. In Chrome › Settings › Privacy and security › Use secure DNS, pick “OS default”.'),
    }).show();
  });
}

// The drag helper next to System Settings (allowpanel.cjs, native/allowpanel.swift, built into the app as
// taskdesk-allow): it opens the permission's pane and shows a small panel with the app to drag into the list. One at a
// time. Without the helper (a build without swiftc) the buttons work as before: macOS' prompt or the pane alone.
const ALLOW_HELPER = path.join(__dirname, 'taskdesk-allow');
const CUA_APP = '/Applications/CuaDriver.app';
let allowProc = null;
function cuaDriverBin() {
  for (const p of [path.join(os.homedir(), '.local/bin/cua-driver'), '/usr/local/bin/cua-driver', '/opt/homebrew/bin/cua-driver', path.join(CUA_APP, 'Contents/MacOS/cua-driver')]) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}
function startAllowHelper({ kinds, target, name, cua = null }) {
  if (!MAC || !target || !fs.existsSync(ALLOW_HELPER) || !fs.existsSync(target)) return false;
  try {
    allowProc?.kill('SIGTERM');
  } catch {}
  // Kinds this app is in the list for already (it was granted once): the panel then says "Turn on …", no drag.
  const listed = readPrefs().listedPermissions?.[name] || [];
  let child;
  try {
    child = spawn(ALLOW_HELPER, allowPanel.helperArgs({ kinds, target, name, listed, cua }), { stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (err) {
    console.log('[allow]', err?.message || err);
    return false;
  }
  allowProc = child;
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    buf += d;
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const ev = allowPanel.parseEvent(buf.slice(0, i));
      buf = buf.slice(i + 1);
      if (ev) onAllowEvent(ev, { name, cua });
    }
  });
  child.on('error', (err) => console.log('[allow]', err?.message || err));
  child.on('exit', () => {
    if (allowProc === child) allowProc = null;
  });
  return true;
}
function onAllowEvent(ev, { name, cua }) {
  console.log('[allow]', ev.event, ev.kind || '', ev.message || '');
  if (ev.event === 'granted' && ev.kind) {
    const all = readPrefs().listedPermissions || {};
    setPref('listedPermissions', { ...all, [name]: [...new Set([...(all[name] || []), ev.kind])] });
  }
  // Screen Recording counts only for a process started after the switch: "Restart …" in the panel.
  if (ev.event === 'restart') {
    if (cua) execFile(cua, ['stop'], { timeout: 15_000 }, () => {}); // the next session starts Cua Driver again
    else restart();
  }
}

// The first-start screen "Allow Taskdesk on this Mac": the state of Taskdesk's own permissions, and a way to ask for one
// (the macOS prompt where there is one, else the right pane of System Settings).
ipcMain.handle('permissions:status', (e) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  if (process.platform !== 'darwin') return null;
  return perms.describe({
    accessibility: systemPreferences.isTrustedAccessibilityClient(false),
    microphone: systemPreferences.getMediaAccessStatus('microphone'),
    helper: dict ? dict.status().helper : 'missing',
  });
});
ipcMain.handle('permissions:ask', async (e, kind) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  if (process.platform !== 'darwin') return false;
  // Cua Driver's two switches (Accessibility, Screen Recording) belong to CuaDriver.app: the helper with that app to
  // drag. False when Cua Driver is not on this computer: the page then asks the service (cua-driver's own guide).
  if (kind === 'cua') {
    const cua = cuaDriverBin();
    return !!cua && fs.existsSync(CUA_APP) && startAllowHelper({ kinds: allowPanel.CUA_KINDS, target: CUA_APP, name: 'Cua Driver', cua });
  }
  const url = perms.paneUrl(String(kind));
  if (!url) return false;
  if (allowPanel.SELF_KINDS.includes(kind) && startAllowHelper({ kinds: [kind], target: install.bundleOf(process.execPath), name: 'Taskdesk' })) return true;
  if (kind === 'accessibility') systemPreferences.isTrustedAccessibilityClient(true); // macOS' own prompt, once
  if (kind === 'inputMonitoring' && dict) {
    dict.askListen(); // macOS' own prompt through the fn helper, once (it never asks by itself)
    await new Promise((r) => setTimeout(r, 1500));
    if (dict.status().helper === 'ready') return true;
  }
  if (kind === 'microphone' && systemPreferences.getMediaAccessStatus('microphone') === 'not-determined') {
    if (await systemPreferences.askForMediaAccess('microphone')) return true;
  }
  await shell.openExternal(url); // after a denial macOS asks no more: the person flips the switch in the pane
  return true;
});

// Settings › Environments › Connection › Add server… (also File › Server › Add Server…): the start page with Cancel; a server
// it connects to joins the saved ones and becomes the current one.
ipcMain.handle('server:change', (e) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  changeServer();
  return true;
});
// The saved servers (servers.cjs): the list for the page's switcher ({list: [{id, name, host, current}], current}),
// switch to one (the app starts again on it), remove one (after the person's yes), and the current one's own name.
ipcMain.handle('servers:list', (e) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  return withNeeds(server.savedServers(SERVER_FILE, serversOpts()));
});
ipcMain.handle('servers:switch', (e, id) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  return switchServer(String(id || ''));
});
ipcMain.handle('servers:remove', (e, id) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  return removeSavedServer(String(id || ''));
});
ipcMain.handle('servers:name', (e, name) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  try {
    server.nameCurrent(SERVER_FILE, String(name || ''), serversOpts());
    menu();
  } catch (err) {
    console.log('[servers]', err.message);
  }
  return true;
});
// The welcome tour's first screen (web/Onboarding.tsx, "Where should your agents run?"): the person's own paste of a
// invite link, checked here so the tour can say what is wrong; then the same join as the
// start page's field. Typed by the person in the Taskdesk window, like the start page, so no extra yes is asked.
ipcMain.handle('server:join', (e, code) => {
  if (!fromWizard(e)) throw new Error('not allowed');
  const value = String(code || '').trim();
  try {
    if (mesh.looksLikeJoin(value)) {
      mesh.parseJoin(value);
      void joinServer(value);
      return { ok: true };
    }
    if (!/^https:\/\//i.test(value)) throw new Error(L('This is not an invite link. It starts with taskdesk://join.'));
    server.write(SERVER_FILE, value);
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
  restart();
  return { ok: true };
});
// The same tour screen's "Set up a new server" (older pages): the tour's server wizard (openWizard).
ipcMain.handle('server:setup', (e) => {
  if (!fromWizard(e)) throw new Error('not allowed');
  openNewServer();
  return true;
});
// The tour's server wizard (web/ServerWizard.tsx, on the server's page or the app's own where.html): the same token,
// watcher and join for every way of setting a server up, shown in the tour. Start goes on with the setup being watched
// (or the saved one), else makes a token; the model comes back and every change after it as 'setup:state'.
ipcMain.handle('setup:start', async (e) => {
  if (!fromWizard(e)) throw new Error('not allowed');
  if (setupModel?.token) return tourSetupModel();
  const saved = readSetup();
  const token = saved?.token || (await setupClaim.makeToken());
  openSetup(token, { trusted: saved ? saved.trusted !== false : true, fresh: !saved });
  return tourSetupModel();
});
ipcMain.handle('setup:state', (e) => (fromWizard(e) ? tourSetupModel() : null));
// The waiting screen's Join (a setup from a link waits for the person's click; the dialog still names the server).
ipcMain.handle('setup:join', (e) => {
  if (!fromWizard(e)) throw new Error('not allowed');
  const code = setupModel?.view?.join?.code;
  if (code) void setupJoin(code);
  return Boolean(code);
});
// Start over: forget the setup on this computer (the server, if one was made, goes on; delete it at the provider).
ipcMain.handle('setup:forget', (e) => {
  if (!fromWizard(e)) throw new Error('not allowed');
  forgetSetup();
  setupModel = null;
  return true;
});
// The wizard opened with `cancel=1` (openWizard): its Cancel/Back on the first screen goes back to the server the window
// showed. Only from the wizard page itself (where.html of the app or of the server). The setup being watched goes on.
ipcMain.handle('setup:leave', (e) => {
  if (!fromWizard(e) || !wizardPage(e.senderFrame.url)) throw new Error('not allowed');
  leaveWizard();
  return true;
});
// "Create my server" from the page (web/App.tsx, on the server's `create-server` message: the setup agent's
// POST /api/setup/create-server; older tours too): the tour's server wizard at the hosting company list, preset to a
// provider and size when given (createflow.cjs keeps only known values). The token is pasted by the person there.
ipcMain.handle('create:open', (e, preset) => {
  if (!fromWizard(e)) throw new Error('not allowed');
  const p = createFlowMod.presetOf(preset);
  openWizard(createFlow?.creating() ? { at: 'create' } : { at: 'host', ...p });
  return true;
});
// Create my server inside the tour (createflow.cjs; the tour draws its steps): start or go on with it, read it, follow
// it ('create:state'), act on it, hand it the API token, open the provider's pages. The token goes into the flow's
// memory only: never logged, never in an address, a file or a returned view (the view has only `tokenMasked`).
const CREATE_ACTIONS = new Set(['provider', 'next', 'region', 'tier', 'vps', 'key', 'reload', 'create', 'forget', 'unforget', 'back', 'cancel']);
ipcMain.handle('create:start', (e, preset) => {
  if (!fromWizard(e)) throw new Error('not allowed');
  // A Create already running keeps its state (createflow.cjs `start`).
  ensureCreateFlow().start(createFlowMod.presetOf(preset));
  return createFlow.view();
});
ipcMain.handle('create:get', (e) => (fromWizard(e) && createFlow ? createFlow.view() : null));
ipcMain.handle('create:act', async (e, action, params) => {
  if (!fromWizard(e)) throw new Error('not allowed');
  const name = String(action || '');
  if (!CREATE_ACTIONS.has(name)) throw new Error('unknown action');
  const flow = ensureCreateFlow();
  const q = new URLSearchParams();
  if (params && typeof params === 'object') for (const [k, v] of Object.entries(params)) if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') q.set(k, String(v));
  // Create runs for minutes: it goes on here, the page follows it through 'create:state' (`creating` is true at once).
  if (name === 'create') {
    void flow.act('create', q).catch((err) => console.log('[create] failed:', err?.message || err));
    return flow.view();
  }
  const out = await flow.act(name, q);
  if (out === 'leave') {
    flow.leave();
    return 'leave';
  }
  return flow.view();
});
ipcMain.handle('create:token', async (e, token) => {
  if (!fromWizard(e)) throw new Error('not allowed');
  const flow = ensureCreateFlow();
  await flow.act('token', new URLSearchParams(), async () => (typeof token === 'string' ? token : ''));
  return flow.view();
});
ipcMain.handle('create:open-url', (e, arg) => {
  if (!fromWizard(e)) throw new Error('not allowed');
  const v = ensureCreateFlow().view();
  const p = cloudCreate.PROVIDERS[v.provider];
  const which = arg && typeof arg === 'object' ? arg.which : arg;
  // Only the providers' own pages (cloudcreate.cjs PROVIDERS), never an address from the page.
  const url = which === 'token' ? p.tokenUrl : which === 'buy' ? p.buyUrl : which === 'console' ? (v.pending ? v.pending.consoleUrl : p.consoleUrl('')) : '';
  if (!url || !/^https:\/\//.test(url)) return false;
  void shell.openExternal(url);
  return true;
});
// The window lost the server (web/App.tsx's bottom bar): is this computer offline, or only the server? netcheck.cjs.
ipcMain.handle('net:check', (e) => (fromTaskdesk(e) ? netReport(true) : null));
// SSH over the Taskdesk network: the local loopback forward the running mesh helper opened for port 22, or null.
ipcMain.handle('mesh:ssh', (e) => {
  if (!fromTaskdesk(e) || !MESH || !meshNode?.ssh) return null;
  return { addr: meshNode.ssh, host: mesh.serverName(MESH.target), command: mesh.sshCommand(meshNode.ssh) };
});
// The page's language (web/i18n.ts, at start and on every change): the menus and dialogs follow it.
ipcMain.on('app:lang', (e, lang) => {
  if (!fromTaskdesk(e)) return;
  const next = i18n.langOf(lang);
  if (readPrefs().lang !== next) setPref('lang', next);
  if (i18n.setLang(next)) menu();
});
// The person's own keys (web/keymap.ts, at start and on every change): default key text → their key, "" no key.
ipcMain.on('app:keys', (e, map) => {
  if (!fromTaskdesk(e) || !map || typeof map !== 'object') return;
  const next = Object.fromEntries(Object.entries(map).filter(([k, v]) => typeof k === 'string' && k.length <= 40 && typeof v === 'string' && v.length <= 40).slice(0, 400));
  if (JSON.stringify(next) === JSON.stringify(ownKeys)) return;
  ownKeys = next;
  menu();
});
// SERVER = DESKTOP = MOBILE (server/track.ts): the page reads this app's channel and, with the server's, sets both together.
// Read only: the web app asks at every start (the device's version and channel, #1099). Writing a missing channel file
// here made it `stable` before the first update check could set a new Beta install to beta (firstChannel).
ipcMain.handle('update:channel', (e) => (fromTaskdesk(e) ? ownChannel.get() : null));
// Settings shows this app's version next to the server's: { version, build, label } (appversion.cjs).
ipcMain.handle('app:version', (e) => (fromTaskdesk(e) ? appVersion.readShown(app) : null));
ipcMain.handle('update:set-channel', (e, channel) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  return updater.setUpdateChannel(String(channel));
});
ipcMain.handle('update:now', () => new Promise((resolve) => updateNow(resolve)));
// The welcome tour's "About you" step (and the end of the tour): start at login from now on. Only on the Mac does it
// need the page: there macOS shows a notice when the item is added, and the tour says so right before. Windows (at
// start, through Squirrel) and Linux (XDG autostart, linux.cjs) set it up quietly by themselves.
ipcMain.handle('app:start-at-login', () => {
  if (!MAC || !app.getPath('exe').includes('/Applications/')) return false;
  if (!app.getLoginItemSettings().openAtLogin) app.setLoginItemSettings({ openAtLogin: true });
  return true;
});
// The window asks for the update's progress after a reload (the service restarts during an update on a Mac).
ipcMain.handle('update:progress', (e) => (fromTaskdesk(e) ? updProgress : null));
// The app's own update, downloaded in the background (Windows, the Mac app, the Linux AppImage; updater.cjs): the page
// shows that it is ready and is applied when the app restarts (web/App.tsx, #1180), as the File menu's "Restart to
// Update" does. { version } while one waits, else null.
function appUpdateState() {
  if (upd?.state() !== 'ready') return null;
  return { version: upd.shown?.() || upd.version() || null };
}
ipcMain.handle('update:app-state', (e) => (fromTaskdesk(e) ? appUpdateState() : null));

ipcMain.handle('dictation:toggle', (e) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  if (!dict) return false;
  dict.toggle('taskdesk'); // the mic button in the page: the text goes into the page, also when the window was not active
  return true;
});
// The reply box's recording pill (the same one as the mic): ✓ ends the hold, × deletes it.
ipcMain.handle('dictation:stop', (e) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  dict?.stop();
  return true;
});
ipcMain.handle('dictation:cancel', (e) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  dict?.cancel();
  return true;
});

// Settings › Voice › "On this Mac: Apple Speech" (applespeech.cjs): this Mac makes the text of a dictation, also when
// the app shows a server.
ipcMain.handle('speech:apple', async (e) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  return dict ? dict.appleSpeech() : { available: false, why: 'mac-only', locales: [], on: false };
});
ipcMain.handle('speech:apple-set', (e, on) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  dict?.setAppleSpeech(on === true);
  return true;
});

ipcMain.handle('speech:apple-test', (e, wav) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  if (!dict || !(wav instanceof ArrayBuffer) || wav.byteLength > 30 * 1024 * 1024) throw new Error('no recording');
  return dict.appleTest(Buffer.from(wav));
});

ipcMain.handle('speech:apple-live-start', async (e) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  if (!dict?.appleLiveStart) return null;
  const sender = e.sender;
  return dict.appleLiveStart((id, text) => {
    if (!sender.isDestroyed()) sender.send('speech:apple-live-text', { id, text });
  });
});

ipcMain.on('speech:apple-live-chunk', (e, id, pcm) => {
  if (!fromTaskdesk(e) || !dict?.appleLiveChunk || typeof id !== 'number') return;
  if (!(pcm instanceof ArrayBuffer) && !ArrayBuffer.isView(pcm)) return;
  const buf = ArrayBuffer.isView(pcm) ? Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength) : Buffer.from(pcm);
  if (buf.length > 2 * 1024 * 1024) return;
  dict.appleLiveChunk(id, buf);
});

ipcMain.handle('speech:apple-live-stop', async (e, id) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  await dict?.appleLiveStop?.(typeof id === 'number' ? id : undefined);
  return true;
});

// Settings › Voice › Shortcuts (dictation.cjs): the hold-to-talk and hands-free keys of this computer.
ipcMain.handle('dictation:shortcuts', (e) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  return dict ? dict.shortcuts() : null;
});
ipcMain.handle('dictation:set-shortcuts', (e, patch) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  return dict ? dict.setShortcuts(patch && typeof patch === 'object' ? patch : {}) : false;
});
ipcMain.handle('dictation:learn', (e) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  return dict ? dict.learnKey() : null;
});

ipcMain.handle('speech:mics', (e, order) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  dict?.setMics(order);
  return true;
});

// The Needs you sound (web/sound.ts asks first): none on a Mac whose output device is also an input while the
// microphone is not granted, since playing it there makes macOS ask for the microphone (soundgate.cjs, #1374).
ipcMain.handle('sound:allowed', (e) => {
  if (!fromTaskdesk(e)) throw new Error('not allowed');
  return soundGate.allowed({ micStatus: () => (MAC ? systemPreferences.getMediaAccessStatus('microphone') : 'granted') });
});

app.on('web-contents-created', (_e, contents) => {
  // Once a quit began, a page's beforeunload cannot stop it halfway (quitguard.cjs).
  contents.on('will-prevent-unload', (ev) => quitGuard.willPreventUnload(ev));
  contents.on('will-attach-webview', (ev, prefs, params) => {
    delete prefs.preload;
    prefs.nodeIntegration = false;
    prefs.nodeIntegrationInSubFrames = false;
    prefs.contextIsolation = true;
    prefs.sandbox = true;
    const src = params.src || '';
    const ok = (params.partition === ARTIFACT_PARTITION && WEBVIEW_OK.test(src)) || (params.partition === WEB_PARTITION && WEB_OK.test(src));
    if (!ok) ev.preventDefault();
  });
  if (contents.getType() !== 'webview') return;
  // Keys inside the preview's page never reach Taskdesk's page: ⌘[ / ⌘] go back and forward here, like Chrome.
  contents.on('before-input-event', (ev, input) => {
    if (ev.defaultPrevented || input.type !== 'keyDown' || !(input.meta || input.control) || input.alt || input.shift) return;
    const h = contents.navigationHistory;
    if (input.key === '[' && h.canGoBack()) h.goBack();
    else if (input.key === ']' && h.canGoForward()) h.goForward();
    else return;
    ev.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    // An outside site's own popups (a sign-in with Google, a payment) stay in its session, like a browser's.
    if (contents.session === session.fromPartition(WEB_PARTITION) && WEB_OK.test(url)) return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 720, webPreferences: { partition: WEB_PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false } } };
    if (AUTH_OK.test(url)) return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 720, webPreferences: { partition: ARTIFACT_PARTITION } } };
    openInBrowser(url);
    return { action: 'deny' };
  });
});

// The connection to the service. Root cause of the old "Waiting for the Taskdesk service…" hang: the retry chain
// could die (loading the waiting page was aborted by a second, parallel retry loop from did-fail-load, the error
// escaped the catch and nothing scheduled the next try), and the probe had no timeout (a half-up network or
// Tailscale at login kept it open for minutes). Now: one retry loop, a timeout on every step, backoff, and an
// immediate try when the network comes back, the Mac wakes or the person clicks Retry.
let attempt = 0;
let retryTimer = null;
let loading = false;
let showingOffline = false;
// File › Server › Add Server… shows the start page with no retry waiting: its Cancel (and Esc) must still load the server again.
let changingServer = false;
let lastKickstart = 0;
// While the app's own service starts, a quick look every second whether it answers (stopWatchStart, scheduleRetry).
let startWatch = null;
const PROBE_MS = 6000;
const LOAD_MS = 30_000;
// What a start with no internet yet used to leave behind as an empty window, and what does it now (connect.cjs):
//  - the Taskdesk network's helper waits up to a minute for its control server: the window waits 10 s for it, then
//    the start page says why and retries (the helper keeps starting meanwhile; the next try waits on the same start);
//  - the server's page began to load but its files hang: the start page again after 10 s (longer on later tries);
//  - the page loaded but never reached the server (its first calls fail): afterLoad() below shows the start page full
//    screen instead of an empty app, and the retry loads the app again once the server answers.

// The address of the app's own page in the main window (the start page, a data: URL, or the server wizard, openWizard). Only a
// navigation from that page may start the setup actions (taskdesk-setup://…): a server's page cannot.
// (Chromium may write a data: URL back slightly differently, so a data: page shown while the app shows its own page
// counts too; a server's page is http(s), and pages cannot navigate the window to data: themselves.)
let ownPage = '';
const onOwnPage = () => {
  if (!win || !ownPage) return false;
  const here = win.webContents.getURL();
  // The demo page changes its own address as it runs (the app drops ?task=): any page of the app's own copy counts.
  return here === ownPage || (here.startsWith('data:') && showingOffline) || (demoOpen && appPage.isAppPage(here));
};

function showOffline(state) {
  if (!win || setupOpen || demoOpen) return;
  // No server set yet (Windows): the tour's "Where" screen of the app's own (START_PAGE). The plain start page stays for
  // File › Server › Add Server… (it has Cancel) and for an error to show.
  if (START_PAGE && state.kind === 'noservice' && !state.cancel && !state.failed) {
    showingOffline = true;
    if (win.webContents.getURL() === appPage.WHERE_URL) return;
    ownPage = appPage.WHERE_URL;
    win.loadURL(ownPage).catch(() => {});
    return;
  }
  // Taskdesk Cloud (hosted) next to "Set up a new server": only on the edge channel (cloudsignin.cjs available).
  state = { ...state, setupLabel: readSetup() ? L('Back to your server setup') : L('Set up a new server'), cloud: cloudOn(), demo: !!demoUrl() };
  if (showingOffline && win.webContents.getURL().startsWith('data:')) {
    win.webContents.executeJavaScript(`window.tdState && window.tdState(${JSON.stringify(state)})`).catch(() => {});
    return;
  }
  showingOffline = true;
  ownPage = connect.offlinePage(state);
  win.loadURL(ownPage).catch(() => {});
}

function scheduleRetry(reason) {
  clearTimeout(retryTimer);
  if (setupOpen || demoOpen) return; // the server wizard and the demo stay until the person leaves them
  const wait = connect.backoff(attempt);
  attempt += 1;
  showOffline(connect.pageState({ url: URL, reason, nextAt: Date.now() + wait, attempt, mac: MAC, selfService: SELF_SERVICE, mesh: MESH }));
  retryTimer = setTimeout(load, wait);
  // The app's own service on this computer is starting (the first start on a new Mac takes long, #1284): look every
  // second whether it answers, so the window opens as soon as it does, not at the end of a backoff wait (up to 15 s).
  stopWatchStart();
  if (connect.watchesStart(reason)) {
    startWatch = setInterval(async () => {
      const up = verifyLocalOwner() && (await fetch(`${URL}/api/version`, { headers: { 'x-taskdesk': '1' }, cache: 'no-store', signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false));
      if (up && retryTimer) {
        stopWatchStart();
        // Not a fresh start (that is for the person's Retry, network back, wake): the attempts keep counting, so a
        // window whose loads keep failing while the service answers leaves the calm start page and shows Retry (#1422).
        retryNow({ keepAttempts: true });
      }
    }, connect.START_WATCH_MS);
  }
  // The app's own service ran as a child and ended (a crash): start it again (localservice.cjs waits between starts).
  if (reason.kind === 'starting') local?.retry();
  // The local service is not up after a few tries (a login where launchd started it before its files were there):
  // start it, at most once a minute. kickstart without -k only starts it when it is not running.
  if (reason.kind === 'starting' && attempt >= 3 && Date.now() - lastKickstart > 60_000 && process.platform === 'darwin') {
    lastKickstart = Date.now();
    execFile('launchctl', ['kickstart', `gui/${process.getuid()}/${SERVICE_LABEL}`], () => {});
  }
}

function stopWatchStart() {
  clearInterval(startWatch);
  startWatch = null;
}

function withTimeout(promise, ms, onTimeout) {
  let t;
  return Promise.race([
    promise.finally(() => clearTimeout(t)),
    new Promise((_, reject) => {
      t = setTimeout(() => {
        onTimeout?.();
        reject(new Error('timeout'));
      }, ms);
    }),
  ]);
}

// The Taskdesk network's helper (mesh.cjs): started before the first load and again whenever it stopped (the next retry
// starts it). Its secret goes on every request of the app to the proxy (webRequest for the window, meshHeaders() for
// the app's own calls); it ends with the app.
let meshNode = null;
let meshStarting = null;
let meshHooked = false;
// One network check at a time, and its answer for 4 s: the window's bar and the offline page share it.
const meshStuck = mesh.createStuckTracker();
let netLast = null;
let netRun = null;
function netReport(force = false) {
  if (!force && netLast && Date.now() - netLast.at < 4000) return Promise.resolve(netLast);
  netRun ??= netcheck
    .runChecks({
      online: () => net.isOnline(),
      server: () => netcheck.probeServer({ url: URL, headers: meshHeaders(), mesh: !!MESH, control: MESH?.control, ensureMesh }),
      mesh: !!MESH,
    })
    .then((r) => {
      netLast = r;
      if (MESH && meshNode && meshStuck.noteReport(r)) void restartMesh('stuck');
      return r;
    })
    .finally(() => (netRun = null));
  return netRun;
}

function meshHeaders() {
  return meshNode ? { [mesh.HEADER]: meshNode.secret } : {};
}
// The app quits (any quit, an update's quit, app.exit): nothing may start the network helper or the app again now
// (mesh.portPlan has the why). quitguard.cjs ends that state when no quit follows (a failed install, a stuck quit).
const quitGuard = createQuitGuard({ log: (t) => console.log('[quit]', t) });
const quitting = () => quitGuard.quitting();
function ensureMesh() {
  // Never while a join runs: it holds (and may log out and replace) the state folder of this network.
  if (!MESH || meshNode || quitting() || joining) return Promise.resolve();
  meshStarting ??= (async () => {
    try {
      // The saved port is taken by another program: take a free one, save it and start again on it (the page's own
      // storage belongs to its address, so the port changes only then).
      // The helper of the app's last run may still be ending: give it its moment before taking another port.
      const plan = mesh.portPlan({ free: await mesh.waitPortFree(MESH.port), quitting: quitting() });
      if (plan === 'none') return;
      const port = plan === 'start' ? MESH.port : await mesh.freePort(MESH.port);
      if (quitting()) return;
      if (port !== MESH.port) {
        server.writeMesh(SERVER_FILE, { ...MESH, port });
        console.log('[mesh] port taken, starting again on', port);
        restart();
        return;
      }
      const node = await mesh.start({
        bin: mesh.helperPath(__dirname),
        control: MESH.control,
        target: MESH.target,
        state: mesh.stateDir(app.getPath('userData'), MESH.control),
        port,
        sshListen: '127.0.0.1:0',
        log: (l) => console.log('[mesh]', l),
      });
      node.child.on('exit', (code) => {
        console.log('[mesh] helper stopped', code ?? '');
        if (meshNode === node) meshNode = null;
        mesh.removeLive(MESH_LIVE);
      });
      // Up only after the quit began: it ends with the app.
      if (quitting()) return void node.stop();
      meshNode = node;
      console.log(`[mesh] up: ${mesh.serverName(MESH.target)} as ${node.ip || '?'} on ${node.listen}${node.ssh ? ` (ssh ${node.ssh})` : ''}`);
      writeMeshLive();
      void ensureChromeRelay();
      void fetchHostKeys();
      if (!meshHooked) {
        meshHooked = true;
        session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['http://127.0.0.1/*', 'ws://127.0.0.1/*'] }, (d, cb) =>
          cb({ requestHeaders: chromeRelay.withRelay(mesh.withSecret(d.requestHeaders, d.url, ORIGIN, meshNode?.secret), d.url, ORIGIN, relayPort) }),
        );
        // The preview's webview shows share links at their own origin on the proxy (`<id>.share.localhost:<port>`): the
        // secret goes only to those, never to Taskdesk's own origin, so a shared page cannot reach the API.
        session.fromPartition(ARTIFACT_PARTITION).webRequest.onBeforeSendHeaders((d, cb) =>
          cb({ requestHeaders: mesh.withShareSecret(d.requestHeaders, d.url, URL, meshNode?.secret) }),
        );
      }
      computer?.retryNow();
      // Up after the window stopped waiting for it (connect.MESH_WAIT_MS): load the server now, not at the next try.
      retryNow();
    } finally {
      meshStarting = null;
    }
  })();
  return meshStarting;
}
// The server's SSH host keys (GET /api/mesh/hostkeys over the network), for the kit to pin (kit/lib/meshlive.mjs).
let hostKeys = [];
async function fetchHostKeys() {
  if (!meshNode) return;
  try {
    const r = await fetch(`${URL}/api/mesh/hostkeys`, { headers: { 'x-taskdesk': '1', ...meshHeaders() }, signal: AbortSignal.timeout(15_000) });
    const j = r.ok ? await r.json() : null;
    if (Array.isArray(j?.keys)) {
      hostKeys = j.keys.filter((k) => typeof k === 'string' && /^[a-z0-9-]+ [A-Za-z0-9+/]+={0,3}$/.test(k)).slice(0, 5);
      writeMeshLive();
    }
  } catch (err) {
    console.log('[mesh] host keys', err.message);
  }
}
function writeMeshLive() {
  if (!MESH || !meshNode) return;
  try {
    mesh.writeLive(MESH_LIVE, { url: URL, secret: meshNode.secret, ssh: meshNode.ssh || '', name: mesh.serverName(MESH.target), chromePort: relayPort, hostKeys });
  } catch (err) {
    console.log('[mesh] live file', err.message);
  }
}

// The Chrome extension's way in over the Taskdesk network (chromerelay.cjs): only the bridge, on a loopback port of
// its own that stays the same per server (server.json `chromePort`, the extension keeps its address). Every platform.
let relay = null;
let relayPort = 0;
async function ensureChromeRelay() {
  if (!MESH || relay || quitting()) return;
  relay = chromeRelay.createRelay({ upstream: () => (meshNode ? { port: MESH.port, secret: meshNode.secret } : null), log: (l) => console.log('[chrome relay]', l) });
  try {
    const want = MESH.chromePort || 0;
    const port = await mesh.freePort(want);
    relayPort = await relay.listen(port);
    if (relayPort !== MESH.chromePort) {
      // A new port: the extension connected before must be connected again (Settings › Agent browser › Your Chrome).
      if (MESH.chromePort) console.log('[chrome relay] port', MESH.chromePort, 'taken, now', relayPort);
      MESH.chromePort = relayPort;
      server.writeMesh(SERVER_FILE, { ...MESH, chromePort: relayPort });
    }
    writeMeshLive();
    computer?.refresh(); // the computer channel tells the server the relay's port at once (phone app: Your Chrome)
  } catch (err) {
    console.log('[chrome relay]', err.message);
    relay = null;
    relayPort = 0;
  }
}

/**
 * Restart a stuck Taskdesk network helper: its stale connections end with it, so the window, the computer channel and
 * the Mac's local service connect again at once instead of waiting on heartbeats or tsnet's 120 s watchdog.
 */
let meshRestarting = null;
function restartMesh(why, expectNode = meshNode) {
  if (!MESH || !expectNode || meshNode !== expectNode || meshRestarting || quitting() || joining) return meshRestarting;
  meshRestarting = (async () => {
    try {
      if (meshNode !== expectNode || quitting() || joining) return;
      meshStuck.noteRestart();
      console.log(`[mesh] no way to the server (${why}): starting the helper again`);
      await stopMeshAndWait();
      await ensureMesh();
    } catch (err) {
      console.log(`[mesh] restart (${why})`, err?.message || err);
    } finally {
      meshRestarting = null;
    }
  })();
  return meshRestarting;
}

/**
 * Back from sleep or a network change with a server on the Taskdesk network: when the helper no longer reaches the
 * server, start it again (`afterWake` in mesh.cjs has the why).
 */
let wakeCheck = null;
function recoverMesh(why = 'wake') {
  if (!MESH || !meshNode || wakeCheck || meshRestarting) return wakeCheck || meshRestarting;
  const node = meshNode;
  wakeCheck = (async () => {
    try {
      const verdict = await mesh.afterWake({
        online: () => net.isOnline(),
        probe: async () => {
          const r = await fetch(`${URL}/`, { headers: { 'x-taskdesk': '1', ...meshHeaders() }, cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(4000) });
          return mesh.probeAnswered(r);
        },
      });
      if (verdict !== 'restart' || meshNode !== node || quitting() || joining) return;
      await restartMesh(why, node);
    } catch (err) {
      console.log(`[mesh] recover (${why})`, err?.message || err);
    } finally {
      wakeCheck = null;
    }
  })();
  return wakeCheck;
}

function stopMesh() {
  meshNode?.stop();
  meshNode = null;
  if (MESH) mesh.removeLive(MESH_LIVE);
}
/** stopMesh, and wait (up to 5 s) until the helper is gone and lets go of its state folder. */
async function stopMeshAndWait() {
  const child = meshNode?.child;
  const ended = child && child.exitCode === null && child.signalCode === null ? new Promise((r) => child.once('exit', r)) : null;
  stopMesh();
  if (ended) await Promise.race([ended, new Promise((r) => setTimeout(r, 5000))]);
}

/**
 * An invite link (pasted on the start page, or a taskdesk://join link): this computer joins the server's Taskdesk network
 * once with its one-time key, the app saves the server and starts again on it. The key is used here only, never saved.
 */
let joining = false;
async function joinServer(code) {
  if (!win || joining) return;
  demoOpen = false; // an invite link opened during the demo: joining shows its own pages
  let j;
  // The app had a server to go back to (File › Server › Add Server…, or an invite link while the server's page was open): the
  // page that says why a join failed keeps Cancel (and Esc), which loads that server again (#1112).
  const back = changingServer || !showingOffline;
  const fail = (err, value = '') => {
    joining = false;
    if (process.env.TASKDESK_SMOKE === '1') {
      // The CI check (scripts/mesh-desktop-check.sh) asks whether the connection of before is still up.
      const kept = MESH ? `; the connection of before ${meshNode && meshNode.child.exitCode === null ? 'is still up' : 'is down'}` : '';
      console.log(`[smoke] join failed: ${err?.message || err}${kept}`);
      return void app.exit(1);
    }
    changingServer = back;
    showOffline({ ...connect.pageState({ url: URL, reason: { kind: 'noservice' }, mac: MAC, selfService: SELF_SERVICE, ask: true, changing: back }), body: String(err?.message || err), server: value, failed: true });
  };
  try {
    j = mesh.parseJoin(code);
  } catch (err) {
    return fail(err);
  }
  joining = true;
  clearTimeout(retryTimer);
  retryTimer = null;
  stopWatchStart();
  // A background node of that network (watch.cjs) holds its folder: it ends before the join replaces it.
  try {
    await stopWatcher(`net:${new globalThis.URL(j.control).host.toLowerCase()}`);
  } catch {}
  showingOffline = false;
  showOffline({ ...connect.pageState({ url: URL, reason: { kind: 'joining' }, mac: MAC }), host: mesh.serverName(j.target) });
  let node = null;
  let state = null;
  try {
    const same = !!MESH && MESH.control === j.control;
    // A start of the same network's helper still under way (the app's first load, a retry) ends first, so the stop
    // below finds it and it cannot take the port and folder in the middle of the join.
    if (same) await meshStarting?.catch(() => {});
    const prev = same ? MESH.port : null;
    // The join's own helper takes a port of its own: the running helper of this network keeps its port and stays up
    // until the join worked. A used or expired code, no network: the person's connection goes on as it was (#1112;
    // ending it before the join left the app without a connection until it started again).
    const port = await mesh.freePort(prev || mesh.randomPort());
    // An invite link always makes a new node, in a fresh folder: the old node's keys there would make the helper ignore
    // the key and stay the old node, as the person it joined as before (#1112). The old folder stays until it worked.
    state = mesh.stateDir(app.getPath('userData'), j.control);
    const fresh = mesh.freshJoinDir(state);
    node = await mesh.start({ bin: mesh.helperPath(__dirname), control: j.control, target: j.target, key: j.key, state: fresh, port, log: (l) => console.log('[mesh]', l) });
    // The app showed its own service until now (the welcome tour, the setup chat): hand what the person set up here
    // to the server while the join helper is up, so the server goes on where this computer stopped instead of
    // starting its tour from zero (joinhandover.cjs). Never blocks the join: a failure only leaves the server's own
    // tour and "Import from your computer". Only the outcome is logged, never the bundle.
    if (joinhandover.movesSetup({ url: URL, mesh: MESH })) {
      let localKey = '';
      try {
        localKey = joinhandover.armHandover();
      } catch (err) {
        console.log(`[move] no one-time key for this computer's service: ${err?.code || err?.message || err}`);
      }
      const moved = await joinhandover.moveSetup({
        local: joinhandover.localBase(URL),
        server: `http://127.0.0.1:${port}`,
        serverHeaders: { [mesh.HEADER]: node.secret },
        localKey,
        serverName: mesh.serverName(j.target),
        log: (l) => console.log('[move]', l),
      });
      joinhandover.disarmHandover();
      console.log(`[move] ${moved.state}${moved.why ? `: ${moved.why}` : ''}${moved.moved?.length ? `: ${moved.moved.join(', ')}` : ''}`);
    }
    const ended = new Promise((r) => node.child.once('exit', () => r(true)));
    node.stop();
    // It must be gone before the app starts again on its state and port; a helper that does not end gets killed.
    if (!(await Promise.race([ended, new Promise((r) => setTimeout(() => r(false), 5000))]))) {
      console.log('[mesh] the join helper did not end: killing it');
      try {
        node.child.kill('SIGKILL');
      } catch {}
      await Promise.race([ended, new Promise((r) => setTimeout(r, 2000))]);
    }
    // The join worked: now the running helper of the same network ends (its logout below needs its folder).
    if (same) await stopMeshAndWait();
    // The node this computer had on that network (an earlier join, maybe as another person) leaves it, and the new
    // node's folder takes its place. A failed logout does not stop the join: the server then lists the old node.
    if (mesh.hasNode(state)) {
      const out = await mesh.logout({ bin: mesh.helperPath(__dirname), control: j.control, state });
      console.log(`[mesh] old node ${out.ok ? 'logged out' : `not logged out: ${out.why}`}`);
    }
    mesh.replaceState(state);
    state = null;
    // A server this app created (Create my server): keep where it is (provider, id; never a token) for "Delete this server".
    const cloud = readSetup()?.cloud;
    // The same network keeps its proxy port (the page's own storage belongs to its address; free again now).
    server.writeMesh(SERVER_FILE, { control: j.control, target: j.target, port: prev || port, cloud });
    // Joined and kept in server.json: only now it leaves the list of created servers that wait for a join.
    const kept = server.readCloud(SERVER_FILE);
    if (cloud && kept && kept.provider === cloud.provider && String(kept.id) === String(cloud.id)) createdServers.remove(cloud.provider, cloud.id);
    console.log(`[mesh] joined ${mesh.serverName(j.target)}`);
    forgetSetup(); // a server set up without SSH: done once this computer is in
  } catch (err) {
    node?.stop();
    // A join that did not work leaves the old node's folder as it was; its own fresh folder goes (once the helper ended).
    if (state) setTimeout(() => {
      try {
        mesh.removeDir(mesh.joinDir(state));
      } catch {}
    }, 4000).unref?.();
    return fail(err);
  }
  // The smoke test (CI) checks the join on its own and starts the app again itself.
  if (process.env.TASKDESK_SMOKE === '1') {
    console.log(`[smoke] joined ${mesh.serverName(j.target)}`);
    return void app.exit(0);
  }
  restart();
}

async function load() {
  // A join shows its own pages; the connection of before stays up meanwhile but is not loaded over them.
  if (!win || loading || joining) return;
  loading = true;
  changingServer = false;
  clearTimeout(retryTimer);
  retryTimer = null;
  stopWatchStart();
  let status = null;
  let answered = false;
  try {
    await withTimeout(ensureMesh(), connect.MESH_WAIT_MS);
    if (!verifyLocalOwner()) throw new Error('Local service is not ready');
    const res = await fetch(`${URL}/`, { method: 'GET', headers: meshHeaders(), cache: 'no-store', signal: AbortSignal.timeout(PROBE_MS) });
    if (!res.ok) {
      status = res.status;
      throw new Error(String(res.status));
    }
    if (!win) return;
    if (!verifyLocalOwner()) throw new Error('Local service is not ready');
    answered = true;
    ownPage = ''; // the server's pages are never the app's own (onOwnPage), also not a wizard URL on its origin
    const openTask = takeOpen();
    await withTimeout(win.loadURL(watch.withTask(meshNode ? mesh.firstPage(URL, meshNode.secret) : URL, openTask)), connect.loadTimeout(attempt), () => win?.webContents.stop());
    attempt = 0;
    showingOffline = false;
    void checkServiceVersion();
  } catch (err) {
    // The service answered the app but the window's own load failed: after a service swap (#1422) Chromium kept a dead
    // connection to it and every load hung. Drop the window's connections, so the next try opens fresh ones.
    if (answered) {
      console.log(`[window] the service answers but the page did not load (${err?.message || err}): new connections`);
      await session.defaultSession.closeAllConnections().catch(() => {});
    }
    const reason = connect.reasonOf({ url: URL, online: net.isOnline(), status, mesh: !!MESH });
    // A server elsewhere: look whether the internet itself is gone (netcheck.cjs), so the page says which.
    if (connect.wantsNetCheck(reason, !!MESH)) reason.net = await netReport().catch(() => null);
    if (win) scheduleRetry(reason);
  } finally {
    loading = false;
  }
}

/**
 * A service older than this app (no GET /api/version, electron/serverversion.cjs): say so once a day, with the way to
 * update it. A newer service shows its own notice in the sidebar when it falls behind.
 */
const VERSION_SEEN_FILE = path.join(app.getPath('userData'), 'old-server-seen.json');
async function checkServiceVersion() {
  let status = 0;
  let body = null;
  try {
    const res = await fetch(`${URL}/api/version`, { headers: { 'x-taskdesk': '1', ...meshHeaders() }, cache: 'no-store', signal: AbortSignal.timeout(PROBE_MS) });
    status = res.status;
    body = await res.json().catch(() => null);
  } catch {
    return;
  }
  const n = serverVersion.oldServiceNotice(URL, status, body);
  if (!n || !win || !serverVersion.dueOnce(VERSION_SEEN_FILE, URL)) return;
  console.log('[version] the service is older than this app');
  const buttons = n.command ? [L('Copy the command'), L('OK')] : [L('OK')];
  const { response } = await dialog.showMessageBox(win, { type: 'info', message: n.message, detail: n.detail, buttons, defaultId: buttons.length - 1, noLink: true });
  if (n.command && response === 0) clipboard.writeText(n.command);
}

/** Try now (Retry button, network back, wake): only while the app waits for the service. */
function retryNow({ keepAttempts = false } = {}) {
  if (!win || !connect.mayRetry({ loading, waiting: !!retryTimer, changing: changingServer })) return;
  if (!keepAttempts) attempt = Math.min(attempt, 1);
  void load();
}

// Network back or changed: the offline page's own `online` event covers the page; this covers a changed network (Wi-Fi
// switch, hotspot, VPN toggle, slow Wi-Fi after wake) where the page or netmon saw no event.
function watchNetwork() {
  let wasOnline = net.isOnline();
  let lastNet = mesh.networkKey();
  setInterval(() => {
    const online = net.isOnline();
    const netKey = mesh.networkKey();
    const changed = online && (!wasOnline || (netKey && netKey !== lastNet));
    wasOnline = online;
    if (netKey) lastNet = netKey;
    if (changed) {
      retryNow();
      computer?.retryNow();
      for (const slot of watchers.values()) slot.watcher?.poke();
      void recoverMesh('network');
      void recoverWatchers('network');
    }
  }, 2000);
}

// The start page's "Connect" (Windows, Linux): save the address and start the app again on it.
function setServer(url) {
  demoOpen = false;
  let value = '';
  try {
    value = (new globalThis.URL(url).searchParams.get('url') || '').trim();
    if (mesh.looksLikeJoin(value)) return void joinServer(value);
    if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
    server.write(SERVER_FILE, value);
  } catch (err) {
    const state = connect.pageState({ url: URL, reason: { kind: 'noservice' }, mac: MAC, selfService: SELF_SERVICE, ask: true });
    showOffline({ ...state, body: String(err?.message || err), server: value, failed: true });
    return;
  }
  restart();
}

// Taskdesk is a normal app with a Dock icon and the menu bar. Should anything turn it into a UIElement (Electron does
// that for setVisibleOnAllWorkspaces with visibleOnFullScreen unless told to skip it, dictation.cjs), its windows stay
// on screen but the app is never in front: no Dock dot, the other app's menu bar, clicks that do not activate it.
// The Dock icon comes back at start and whenever a window of ours is shown or focused.
function keepDockIcon() {
  const dock = MAC ? app.dock : null;
  if (!dock) return;
  const fix = () => {
    if (!dock.isVisible()) dock.show().catch(() => {});
  };
  fix();
  app.on('browser-window-focus', fix);
  app.on('browser-window-created', (_e, w) => w.on('show', fix));
  setInterval(fix, 30_000).unref?.();
}

let mainOpened = false; // the main window was opened in this run (lifecycle.afterAllClosed)
function createWindow() {
  mainOpened = true;
  win = new BrowserWindow(mainWindowOptions(startBounds(), path.join(__dirname, 'preload.cjs'), undefined, undefined, nativeTheme.shouldUseDarkColors));
  guardAutoRaise = installFrontGuard(win);
  taskbarDetails(win);
  win.once('ready-to-show', () => {
    showMainWindow(win, startBounds());
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    const shareId = URL ? mesh.parseShareUrl(url, URL) : null;
    if (shareId) { openShareWindow(shareId); return { action: 'deny' }; }
    openInBrowser(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    // The start page's buttons (connect.cjs): Retry, "Set up a new server" (the tour's server wizard), Connect (a server
    // address or join code the person typed) and "Change server" (the same as File › Server › Add Server…). All but Retry only from the app's own page (connect.pageAction): a server's page
    // cannot switch the app to another server or network.
    const action = connect.pageAction(url, onOwnPage());
    if (action) {
      e.preventDefault();
      if (action === 'retry') retryNow();
      else if (action === 'setup') openNewServer();
      else if (action === 'server') setServer(url);
      else if (action === 'change') changeServer();
      else if (action === 'demo') openDemo();
      else if (action === 'leave-demo') leaveDemo();
      else console.log('[setup] ignored a start page action from a page that is not the app’s own');
      return;
    }
    // Taskdesk Cloud (cloudpage.cjs): the start page's entry and the cloud page's buttons. Only from the app's own page.
    if (url.startsWith(cloudPage.ACTION_URL)) {
      e.preventDefault();
      if (onOwnPage()) cloudAction(cloudPage.actionOf(url));
      else console.log('[cloud] ignored a cloud action from a page that is not the app’s own');
      return;
    }
    if (!sameOrigin(url) && !url.startsWith('data:')) {
      e.preventDefault();
      openInBrowser(url);
    }
  });
  // The service restarted: reconnect instead of showing an error page.
  win.webContents.on('did-fail-load', (_e, code, _desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || loading || retryTimer || String(url).startsWith('data:')) return;
    scheduleRetry(connect.reasonOf({ url: URL, online: net.isOnline(), mesh: !!MESH }));
  });
  // White window guards. The page process crashed or was killed (memory pressure, GPU): load again.
  win.webContents.on('render-process-gone', (_e, details) => {
    console.log('[window] page process gone:', details.reason);
    if (details.reason !== 'clean-exit') setTimeout(() => win && load(), 1000);
  });
  // The page hangs: give it 20 seconds, then load again.
  let hung = null;
  win.on('unresponsive', () => {
    hung ??= setTimeout(() => {
      hung = null;
      console.log('[window] page unresponsive, loading again');
      if (win) win.webContents.forcefullyCrashRenderer(); // render-process-gone loads it again
    }, 20_000);
  });
  win.on('responsive', () => {
    clearTimeout(hung);
    hung = null;
  });
  // The page loaded but drew nothing (a script that failed, a stuck start): check a while after each load.
  // Also when it drew its frame but never reached the server (no internet at start): watchPage.
  win.webContents.on('did-finish-load', watchPage);
  // Back from sleep or from a hidden window, Chromium sometimes keeps a blank surface: paint again.
  win.on('show', () => win?.webContents.invalidate());
  win.on('restore', () => win?.webContents.invalidate());
  win.on('closed', () => {
    win = null;
    createFlow?.leave(); // the provider token lives only as long as the window
    setupOpen = false; // a new window starts on the server again (the setup being watched goes on)
    // Taskdesk Cloud: no polling without its page; a sign-in that waits for the browser stays (its link opens it again).
    cloudOpen = false;
    cloudFlow?.pause();
    // Windows and Linux: no tray, no Dock, and the hidden dictation overlay holds back window-all-closed, so the app
    // would run on invisibly (#1164). Closing the window quits it there (lifecycle.cjs); the Mac keeps its Dock.
    if (lifecycle.afterMainClosed({ platform: process.platform, quitting: quitting() }) === 'quit') app.quit();
  });
  // Show "Connecting…" at once (the window would stay hidden while a slow first try runs), then connect.
  showOffline(connect.pageState({ url: URL, reason: { kind: 'connecting' }, mac: MAC, selfService: SELF_SERVICE, mesh: MESH }));
  load();
  // A link that came while there was no window (before the first one, or after it closed on the Mac): open it now.
  if (pendingLink) {
    const l = pendingLink;
    pendingLink = null;
    setTimeout(() => void openProtocol(l), 1500);
  }
}

// After each load of the server's page: did it draw, and did it reach the server? (connect.afterLoad decides.)
// web/App.tsx marks <html data-live> once its live connection opened.
const PAGE_STATE_JS = `({ drawn: document.getElementById('root')?.childElementCount || 0, live: document.documentElement.dataset.live === '1' })`;
let pageWatch = null;
function stopPageWatch() {
  clearInterval(pageWatch);
  pageWatch = null;
}
function watchPage() {
  stopPageWatch();
  // The server wizard (where.html of the server) is no app page that has to reach the tasks.
  if (!win || setupOpen || demoOpen || !sameOrigin(win.webContents.getURL())) return;
  const since = Date.now();
  let asking = false;
  pageWatch = setInterval(async () => {
    if (!win || !sameOrigin(win.webContents.getURL())) return stopPageWatch();
    if (asking) return; // a page that hangs answers nothing: the unresponsive guard handles it
    asking = true;
    const state = await win.webContents.executeJavaScript(PAGE_STATE_JS).catch(() => null);
    asking = false;
    if (!pageWatch || !win) return;
    const plan = connect.afterLoad({ ...(state || {}), elapsed: Date.now() - since });
    if (plan === 'wait') return;
    stopPageWatch();
    if (plan === 'reload') {
      console.log('[window] page drew nothing, loading again');
      void load();
    } else if (plan === 'offline') void startFailed();
  }, 1000);
}
// The page loaded but never reached the server: the start page full screen (it says why and retries; the retry loads
// the app again). Not when the server answers and only the live connection fails: then the app's own bar says so.
async function startFailed() {
  if (!win || loading || retryTimer) return;
  const reason = connect.reasonOf({ url: URL, online: net.isOnline(), mesh: !!MESH });
  if (connect.wantsNetCheck(reason, !!MESH)) {
    reason.net = await netReport(true).catch(() => null);
    if (reason.net?.verdict === 'ok') return;
  }
  if (!win || loading || retryTimer || !sameOrigin(win.webContents.getURL())) return;
  console.log(`[window] the page never reached the server (${reason.net?.verdict || reason.kind}): start page`);
  scheduleRetry(reason);
}

// Update Now, step by step (web/updateprogress.ts shows it): from the click until the new version runs, the window
// gets every step. On the Mac update-mac.sh writes its steps into a file (read here twice a second), on Windows the
// updater reports Squirrel's download (updater.cjs).
let updProgress = null;
let updManual = false;
const UPDATE_PHASES = ['starting', 'downloading', 'installing', 'building', 'restarting', 'app', 'finishing', 'ready', 'latest', 'failed'];
const UPDATE_ENDS = ['ready', 'latest', 'failed'];
function sendUpdate(p) {
  updProgress = { ...p, at: Date.now() };
  if (UPDATE_ENDS.includes(p.phase)) updManual = false;
  win?.webContents.send('update:progress', updProgress);
  // The server hears each step too, so the person's phone and the web follow an update of this computer
  // (server/computerupdate.ts): on Windows and Linux through this app's end of the computer channel, on the Mac app
  // that carries the service through the progress file its service reads (server/macagent.ts progressHere).
  computer?.updateProgress?.(updProgress);
  if (MAC && BUNDLE) writeProgressFile(updProgress);
}
const PROGRESS_FILE = path.join(os.homedir(), '.taskdesk', 'update-progress.json');
function writeProgressFile(p) {
  try {
    const keep = Object.fromEntries(['where', 'phase', 'percent', 'received', 'total', 'version', 'message'].filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
    fs.mkdirSync(path.dirname(PROGRESS_FILE), { recursive: true });
    fs.writeFileSync(`${PROGRESS_FILE}.tmp`, JSON.stringify({ ...keep, at: Math.round(p.at / 1000) }));
    fs.renameSync(`${PROGRESS_FILE}.tmp`, PROGRESS_FILE);
  } catch {}
}
// Update now asked from the person's phone or the web (server/computerupdate.ts). The Mac app that carries the service:
// its service leaves a request file (server/macagent.ts updateHere), taken here every 2 s.
const REQUEST_FILE = path.join(os.homedir(), '.taskdesk', 'update-request.json');
function watchUpdateRequests() {
  // Started again after an update's restart: that update is done (its last step said "restarting").
  try {
    const last = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf8'));
    if (last?.phase === 'restarting' && Date.now() / 1000 - Number(last.at) < 30 * 60) writeProgressFile({ where: last.where, phase: 'ready', version: app.getVersion(), at: Date.now() });
  } catch {}
  setInterval(() => {
    let at = 0;
    try {
      at = Number(JSON.parse(fs.readFileSync(REQUEST_FILE, 'utf8'))?.at) || 0;
      fs.rmSync(REQUEST_FILE, { force: true });
    } catch {
      return;
    }
    if (Date.now() - at < 60_000) {
      console.log('[update] Update now, asked from another device');
      remoteUpdate().then((r) => console.log('[update] answered', r));
    }
  }, 2_000).unref?.();
}
/**
 * The same update as Update Now here, for a request from another device: without opening a page on this computer. A
 * Linux .deb or .rpm belongs to the system's package manager (`package`). A downloaded version restarts the app at once,
 * so the answer goes out first and the restart follows.
 */
function remoteUpdate() {
  if (LINUX && LINUX_KIND !== 'appimage') return Promise.resolve(upd ? 'package' : 'off');
  if (!upd) return Promise.resolve('off');
  if (upd.state() === 'ready') {
    setTimeout(() => updateNow(), 1500);
    return Promise.resolve('restarting');
  }
  return new Promise((resolve) => updateNow(resolve));
}
/** Whether a newer version is out, as the updater knows it (null: it cannot say yet). */
function updateAvailable() {
  const s = upd?.state();
  return s === 'ready' || s === 'available' || s === 'downloading' ? true : s === 'latest' ? false : null;
}
/** update-mac.sh's progress file as a step, else null (an odd file, or one older than `since`, ms). */
function readMacProgress(since) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf8'));
  } catch {
    return null;
  }
  if (!raw || !UPDATE_PHASES.includes(raw.phase) || !(Number(raw.at) * 1000 >= since)) return null;
  const p = { where: 'mac', phase: raw.phase };
  if (typeof raw.percent === 'number') p.percent = raw.percent;
  if (typeof raw.message === 'string' && raw.message) p.message = raw.message.slice(0, 300);
  return p;
}
let progressTimer = null;
function watchMacUpdate(since) {
  if (progressTimer) clearInterval(progressTimer);
  const until = Date.now() + 30 * 60_000;
  progressTimer = setInterval(() => {
    const p = readMacProgress(since);
    if (p && (p.phase !== updProgress?.phase || p.percent !== updProgress?.percent || p.message !== updProgress?.message)) sendUpdate(p);
    if ((p && UPDATE_ENDS.includes(p.phase)) || Date.now() > until) {
      clearInterval(progressTimer);
      progressTimer = null;
    }
  }, 500);
}
// The Windows updater's state while the person waits for Update Now.
function windowsUpdateState(s, version) {
  if (!updManual) return;
  if (s === 'checking') sendUpdate({ where: 'windows', phase: 'starting' });
  else if (s === 'downloading') sendUpdate({ where: 'windows', phase: 'downloading', version, received: updProgress?.received || 0, total: updProgress?.total || 0 });
  else if (s === 'ready') sendUpdate({ where: 'windows', phase: 'restarting', version });
  else if (s === 'latest') sendUpdate({ where: 'windows', phase: 'latest' });
  else if (s === 'error') sendUpdate({ where: 'windows', phase: 'failed', message: L('The download stopped. It tries again by itself within 5 minutes.') });
}

// Taskdesk › Update Now: brings ~/.taskdesk/app to the newest trunk at once (scripts/update-mac.sh, without --auto: it
// does not wait for running sessions). `--now` runs it as a one-shot launchd job of its own: a restart of the service
// must not end it, and the update may swap this app. The open window then shows "New version ready".
function updateNow(done = () => {}) {
  // Windows and the Linux AppImage: the app updates itself from GitHub Releases (updater.cjs); its steps go to the
  // window as `where: 'windows'` (the same steps: check, download, restart). A Linux .deb/.rpm only opens the download.
  if (LINUX && LINUX_KIND !== 'appimage') {
    if (!upd) return done('off');
    // No download here, but the page waits for the panel's answer: up to date, or the check failed.
    const tell = (r) => {
      if (r === 'latest') sendUpdate({ where: 'windows', phase: 'latest' });
      else if (r === 'error') sendUpdate({ where: 'windows', phase: 'failed', message: L('Could not reach GitHub. It checks again by itself within 5 minutes.') });
      done(r);
    };
    void upd.now().then(tell, () => tell('error'));
    return;
  }
  // The Mac app that carries its service updates like Windows (Squirrel.Mac, updater.cjs), not with update-mac.sh.
  if (WIN || LINUX || (MAC && BUNDLE)) {
    if (!upd) return done('off');
    updManual = true;
    sendUpdate({ where: 'windows', phase: upd.state() === 'downloading' ? 'downloading' : 'starting', version: upd.shown?.() || upd.version() || undefined });
    void upd.now().then(
      (r) => {
        if (r === 'restarting') sendUpdate({ where: 'windows', phase: 'restarting', version: upd.shown?.() || upd.version() || undefined });
        else if (r === 'latest') sendUpdate({ where: 'windows', phase: 'latest' });
        else if (r === 'error') sendUpdate({ where: 'windows', phase: 'failed', message: L('Could not reach GitHub for the newest version.') });
        done(r);
      },
      () => {
        sendUpdate({ where: 'windows', phase: 'failed' });
        done('error');
      },
    );
    return;
  }
  const script = path.join(os.homedir(), '.taskdesk', 'app', 'scripts', 'update-mac.sh');
  if (!fs.existsSync(script)) return done(false);
  const since = Date.now() - 3000;
  sendUpdate({ where: 'mac', phase: 'starting' });
  execFile('/bin/bash', [script, '--now'], (err) => {
    console.log('[update]', err ? `could not start: ${err.message}` : 'started');
    if (err) sendUpdate({ where: 'mac', phase: 'failed', message: L('Could not start the update.') });
    else watchMacUpdate(since);
    done(!err);
  });
}

// Menu items run the same commands as ⌘K: the page listens for 'taskdesk:cmd'.
function cmd(id) {
  if (!win) return;
  win.show();
  win.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent('taskdesk:cmd',{detail:${JSON.stringify(id)}}))`).catch(() => {});
}
// A single key (H, E, …) is handled by the page, so the menu only names it in the label. A real accelerator
// would fire on macOS also while the person types in the reply box (registerAccelerator: false works only on Linux and Windows).
// The person's own keys (Settings › Keybindings, web/keymap.ts) replace the defaults here too: a key they moved
// elsewhere is no accelerator any more (the page would block it anyway), their new key is (a sequence only in the label).
let ownKeys = {};
const item = (en, id, accelerator, local = false) => {
  const label = L(en);
  const own = platform.personalKey(accelerator, ownKeys);
  if (own !== accelerator) {
    const spec = platform.keysToSpec(own);
    if (local || !spec) return { label: own ? `${label} (${platform.keyLabel(spec ?? own)})` : label, click: () => cmd(id) };
    return { label, accelerator: platform.accel(spec), click: () => cmd(id) };
  }
  return local ? { label: `${label} (${platform.keyLabel(accelerator)})`, click: () => cmd(id) } : { label, accelerator: platform.accel(accelerator), click: () => cmd(id) };
};
// A role item (Quit, Reload, …): English keeps Electron's own label (and its submenu); other languages name it.
const role = (r, en, extra = {}) => (i18n.getLang() === 'en' ? { role: r, ...extra } : { role: r, label: L(en), ...extra });

// "Run on your computer" on Windows and Linux (computeragent.cjs): this app is the computer's end of the server's
// channel while it shows a server. The Mac's local service does this on a Mac (server/macagent.ts).
let computer = null;
function computerLabel() {
  const s = computer?.status().state;
  const word = s === 'connected' ? L('connected') : s === 'waiting-for-ok' ? L('waiting for your OK in Settings › Your computer') : s === 'connecting' ? L('connecting…') : L('offline');
  return L('This computer: {state}', { state: word });
}
/** The local OK (no Touch ID here): a short dialog, what it is for, the task and the start of the command; "Show the
 *  command" shows all of it and asks again; unanswered = not allowed. */
async function confirmOnComputer({ task, command, kind, purpose, timeoutMs }) {
  const { message, detail, full } = computerAgent.confirmText({ task, command, kind, purpose });
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  const parent = win && !win.isDestroyed() ? win : null;
  const box = (opts) => (parent ? dialog.showMessageBox(parent, { ...opts, signal: ac.signal }) : dialog.showMessageBox({ ...opts, signal: ac.signal }));
  try {
    if (parent) {
      if (parent.isMinimized()) parent.restore();
      parent.flashFrame(true);
    }
    if (Notification.isSupported()) new Notification({ title: L('Taskdesk asks'), body: message }).show();
    const buttons = [L('Allow for this chat'), L('Don’t allow'), ...(full ? [L('Show the command')] : [])];
    for (;;) {
      const r = await box({ type: 'question', title: L('Run on this computer?'), message, detail, buttons, defaultId: 1, cancelId: 1, noLink: true });
      if (ac.signal.aborted) return false;
      if (r.response !== 2) return r.response === 0;
      await box({ type: 'info', title: L('The command'), message, detail: full, buttons: [L('Back')], defaultId: 0, cancelId: 0, noLink: true });
      if (ac.signal.aborted) return false;
    }
  } catch (err) {
    console.log('[computer]', err?.message || err);
    return false;
  } finally {
    clearTimeout(t);
    if (parent && !parent.isDestroyed()) parent.flashFrame(false);
  }
}
/** The device key's question (devicekey.cjs): what opens, Approve or Deny; `signal` closes it (answered on the phone,
 *  denied, ran out). On Windows with Windows Hello, devicekey.cjs asks Hello after a yes here. */
/** The app's window to the front (shown, restored, focused; on Windows also above others for a moment, since Windows
 *  keeps a background app from taking the focus) for a question of the device key. Its native handle, for Windows Hello's
 *  prompt to be owned by it (devicekey.cjs runHello), or null. */
function deviceFront() {
  const w = win && !win.isDestroyed() ? win : null;
  if (!w) return null;
  try {
    if (w.isMinimized()) w.restore();
    w.show();
    if (process.platform === 'win32') {
      w.setAlwaysOnTop(true);
      w.setAlwaysOnTop(false);
    }
    app.focus({ steal: true });
    w.focus();
    const h = w.getNativeWindowHandle();
    return h.length >= 8 ? h.readBigUInt64LE(0).toString() : String(h.readUInt32LE(0));
  } catch {
    return null;
  }
}
async function confirmDevice({ title, info, button, signal }) {
  const parent = win && !win.isDestroyed() ? win : null;
  try {
    if (parent) {
      // Modal to the window, which comes forward first: the question is never hidden behind other windows.
      deviceFront();
      parent.flashFrame(true);
    }
    if (Notification.isSupported()) new Notification({ title: L('Taskdesk asks'), body: title }).show();
    const opts = { type: 'question', title: L('Taskdesk asks'), message: title, detail: info, buttons: [button, L('Deny')], defaultId: 1, cancelId: 1, noLink: true, signal };
    const r = await (parent ? dialog.showMessageBox(parent, opts) : dialog.showMessageBox(opts));
    return !signal?.aborted && r.response === 0;
  } catch (err) {
    console.log('[device]', err?.message || err);
    return false;
  } finally {
    if (parent && !parent.isDestroyed()) parent.flashFrame(false);
  }
}
let device = null;
/** This computer's key for the person's vaults (devicekey.cjs), on Windows and Linux; the Mac's service has its own. */
function deviceOf(where) {
  if (device || (where !== 'windows' && where !== 'linux')) return device;
  const dir = app.getPath('userData');
  device = deviceKey.createDevice({
    platform: where,
    host: os.hostname(),
    keyStore: deviceKey.createKeyStore({ platform: where, file: path.join(dir, 'device-key.json'), safeStorage }),
    presence: deviceKey.createPresence({ platform: where, dialog: confirmDevice, front: deviceFront }),
    pairFile: path.join(dir, 'device-pairing.json'),
    log: (...a) => console.log('[device]', ...a),
  });
  return device;
}
// Cua Driver for the agents' computer use on this PC (cuadriver.cjs): on Windows installed after the person's yes to
// computer use and kept current, found on Linux when the person installed it. Quiet; its steps go to the app's log.
let cua = null;
// The Mac app from the download (it carries the service, BUNDLE) keeps Cua Driver too, with or without a server: the
// Mac's own tasks and the server's `cua_mac` both use it. It installs a missing one only after the person's yes to
// computer use (the welcome tour, Settings › Your computer › Computer use: this Mac's service or the server says `computerUse: true`),
// keeps an installed one current, and serves the welcome tour's install (server/installer.ts asks through a file). A
// Mac whose service is not the app's (install.sh's checkout, a service run by hand) keeps it with
// scripts/cua-maintain.sh instead; the smoke test installs nothing.
const LOCAL_URL = SELF_SERVICE ? URL : server.DEFAULT_URL;
async function settingsAt(base, headers = {}) {
  try {
    const res = await fetch(`${base}/api/settings`, { headers: { 'x-taskdesk': '1', ...headers }, signal: AbortSignal.timeout(3000), redirect: 'error' });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}
function startCuaOnMac() {
  if (!MAC || !BUNDLE || cua || !local || local.mode === 'install.sh' || process.env.TASKDESK_SMOKE === '1') return;
  const kit = path.join(BUNDLE.bin, 'taskdesk');
  cua = cuaDriver.createKeeper({
    platform: 'mac',
    stateFile: path.join(app.getPath('userData'), 'cua-driver.json'),
    requestDir: path.join(os.homedir(), '.taskdesk'),
    log: (...a) => console.log('[cua]', ...a),
    consent: async () => cuaDriver.consented(await settingsAt(LOCAL_URL)) || (!SELF_SERVICE && cuaDriver.consented(await settingsAt(URL, meshHeaders()))),
    // A service here that is not the app's (a checkout, a service run by hand) has its own installer.
    skip: async () => {
      try {
        const res = await fetch(`${LOCAL_URL}/api/version`, { headers: { 'x-taskdesk': '1' }, signal: AbortSignal.timeout(3000), redirect: 'error' });
        const v = res.ok ? await res.json() : null;
        return v && !v.desktop ? 'the service on this Mac is not the app\'s (its install keeps Cua Driver)' : null;
      } catch {
        return null;
      }
    },
    // A first install also adds its connector (the setup item counts it), as the welcome tour's install does.
    onChange: (r) => {
      if (r?.did !== 'installed') return;
      execFile(kit, ['add', 'cua-driver'], { env: { ...process.env, PATH: [path.dirname(BUNDLE.node), BUNDLE.bin, process.env.PATH].join(':') }, timeout: 120_000 }, (err) => console.log('[cua]', err ? `connector not added: ${err.message}` : 'connector added'));
    },
  });
  cua.start();
}
function startComputer() {
  if (!computerAgent.shouldRun({ url: URL, mesh: !!MESH })) return;
  const where = computerAgent.platformName();
  cua = cuaDriver.createKeeper({
    platform: where,
    stateFile: path.join(app.getPath('userData'), 'cua-driver.json'),
    log: (...a) => console.log('[cua]', ...a),
    // Like the Mac: a missing Cua Driver is installed only after the person's yes to computer use (the server's tour,
    // Settings › Your computer › Computer use), never unasked; an installed one is kept current.
    consent: async () => cuaDriver.consented(await settingsAt(URL, meshHeaders())),
    onChange: () => computer?.refresh(),
  });
  cua.start();
  computer = computerAgent.createAgent({
    cua: () => cua?.path() ?? null,
    // The app's own command line (Linux; Windows carries none): the import and the kit's steps find it. Only its bin
    // folder: the wrapper there starts the app's Node by its path, and the person's own node/npm stay first.
    kitPath: BUNDLE ? [BUNDLE.bin] : [],
    server: URL,
    version: app.getVersion(),
    confirm: confirmOnComputer,
    device: deviceOf(where),
    // The app's own files (its server address, its window state, the device key and its pairing) are not for agents.
    refused: [app.getPath('userData')],
    headers: meshHeaders,
    // Settings › Maintenance › Update settings on the web or the phone: this app's own channel, picked by the person.
    channel: { get: () => ownChannel.now(), set: (c) => updater.setUpdateChannel(c) },
    // Settings › Maintenance › Your computers › Update now on the web or the phone: this app's own update.
    update: { now: remoteUpdate, feed: () => updProgress, available: updateAvailable },
    // The Chrome relay's port on the Taskdesk network: the phone app makes a connect code for this Chrome with it.
    chromePort: () => relayPort,
    log: (...a) => console.log('[computer]', ...a),
    onStatus: (s) => (console.log(`[computer] ${s.state}${s.error ? `: ${s.error}` : ''}`), menu()),
  });
  computer.start();
}

// The Windows and Linux app's update item: what Update Now does right now.
let upd = null;
function updateLabel() {
  const s = upd?.state();
  // The name a person reads ("0.3.3 (build 195)", updater.cjs shownOf), not the updaters' number.
  const v = upd?.shown?.() || upd?.version();
  const key = platform.keyLabel('Shift+U');
  if (s === 'ready') return v ? L('Restart to Update to {version} ({key})', { version: v, key }) : L('Restart to Update ({key})', { key });
  if (s === 'checking') return L('Checking for Updates…');
  if (s === 'downloading') return v ? L('Downloading {version}…', { version: v }) : L('Downloading…');
  if (s === 'available') return v ? L('Download Taskdesk {version}… ({key})', { version: v, key }) : L('Download Taskdesk… ({key})', { key });
  return L('Update Now ({key})', { key });
}

function menu() {
  // Windows, Linux: no app menu; its items go into File and Help (Exit, About), as Windows apps have them.
  const appItems = [
    item('Settings…', 'settings', 'Cmd+,'),
    item('AI Providers…', 'account', 'Shift+A', true),
    item('Connectors…', 'connectors', 'Shift+M', true),
    // The computer's own page and "I'm closing my computer" (server/closing.ts) only while the window shows a server:
    // a Mac's own local service has no server to run on or tasks elsewhere to move. The page's keys are ⇧D and ⇧D, then C.
    ...(MAC && !LOCAL_BESIDE ? [] : [item('Your Computer…', 'mac', 'Shift+D', true), item("I'm Closing My Computer…", 'closing-computer', 'Shift+D, C', true)]),
  ];
  const template = [
    ...(MAC ? [] : [{
      label: L('File'),
      submenu: [
        item('New Chat', 'new', 'Cmd+N'),
        item('Command Palette…', 'palette', 'Cmd+K'),
        { type: 'separator' },
        ...appItems,
        { type: 'separator' },
        serverMenu(),
        { label: L('Set Up a New Server…'), click: () => openNewServer() },
        ...taskdeskCloudItems(),
        ...cloudItems(),
        ...(computer ? [{ label: computerLabel(), enabled: false }, ...(computer.grants().size ? [{ label: L('Ask Again for Every Chat'), click: () => (computer.forgetGrants(), menu()) }] : [])] : []),
        ...(upd && upd.state() !== 'off' ? [{ type: 'separator' }, { label: updateLabel(), click: () => updateNow() }] : []),
        { type: 'separator' },
        { role: 'quit', label: WIN ? L('Exit') : L('Quit') },
      ],
    }]),
    ...(!MAC ? [] : [{
      label: 'Taskdesk',
      submenu: [
        role('about', 'About Taskdesk'),
        { label: L('Update Now ({key})', { key: platform.keyLabel('Shift+U') }), click: () => updateNow() },
        { type: 'separator' },
        ...appItems,
        { type: 'separator' },
        role('hide', 'Hide Taskdesk'),
        role('hideOthers', 'Hide Others'),
        { type: 'separator' },
        role('quit', 'Quit Taskdesk'),
      ],
    },
    {
      label: L('File'),
      submenu: [
        item('New Chat', 'new', 'Cmd+N'),
        item('Command Palette…', 'palette', 'Cmd+K'),
        { type: 'separator' },
        serverMenu(),
        { label: L('Set Up a New Server…'), click: () => openNewServer() },
        ...taskdeskCloudItems(),
        ...cloudItems(),
      ],
    }]),
    i18n.getLang() === 'en'
      ? { role: 'editMenu' }
      : {
          label: L('Edit'),
          submenu: [
            role('undo', 'Undo'),
            role('redo', 'Redo'),
            { type: 'separator' },
            role('cut', 'Cut'),
            role('copy', 'Copy'),
            role('paste', 'Paste'),
            ...(MAC ? [role('pasteAndMatchStyle', 'Paste and Match Style')] : []),
            role('delete', 'Delete'),
            role('selectAll', 'Select All'),
          ],
        },
    {
      label: L('Chat'),
      submenu: [
        // The same names and keys as ⌘K (commands in web/App.tsx).
        item('Write a Reply', 'reply', 'Enter', true),
        item('Ask a Question', 'ask-side', 'Q', true),
        item('Remind Me…', 'remind', 'H', true),
        item('Remove Reminder', 'unremind'),
        item('Archive / Unarchive', 'archive', 'E', true),
        item('Undo', 'undo', 'Z', true),
        { type: 'separator' },
        item('Stop Agent', 'stop', 'X', true),
        item('Rewind…', 'rewind', 'Shift+R', true),
        item('End Schedule', 'unschedule'),
        { type: 'separator' },
        item('Model…', 'model'),
        item('Run On…', 'place', 'Shift+P', true),
        { type: 'separator' },
        item('Open a Link…', 'links', 'L', true),
        item('Terminal in Chat Folder', 'terminal', 'T', true),
        item('Rename…', 'rename'),
      ],
    },
    {
      label: L('Go'),
      submenu: [
        // Same names and order as the tabs of the web app (TABS in web/App.tsx), so ⌘1 to ⌘5 open the same view.
        item('Needs You', 'tab-input', 'Cmd+1'),
        item('Working', 'tab-working', 'Cmd+2'),
        item('Archived', 'tab-archived', 'Cmd+3'),
        item('Later', 'tab-reminders', 'Cmd+4'),
        item('Scheduled', 'tab-workflows', 'Cmd+5'),
        { type: 'separator' },
        item('Next Chat', 'next', 'J', true),
        item('Previous Chat', 'prev', 'K', true),
        item('Search Chats', 'search', '/', true),
        { type: 'separator' },
        item('To-dos', 'todos', 'G T', true),
      ],
    },
    {
      label: L('View'),
      submenu: [
        item('Details Panel', 'panel', 'Cmd+\\'),
        item('Local Browser', 'artifact', 'V', true),
        { label: L('Dictation'), submenu: dict ? dict.menu() : [] },
        { type: 'separator' },
        role('reload', 'Reload'),
        role('toggleDevTools', 'Toggle Developer Tools'),
        { type: 'separator' },
        role('resetZoom', 'Actual Size'),
        role('zoomIn', 'Zoom In'),
        role('zoomOut', 'Zoom Out'),
      ],
    },
    {
      label: L('Window'),
      // role 'window' makes it the Mac's Window menu: macOS adds its own entries (Move & Resize, Fill, Center) and the
      // window list. Zoom and Bring All to Front exist only on the Mac.
      ...(MAC ? { role: 'window' } : {}),
      submenu: [
        role('minimize', 'Minimize'),
        ...(MAC ? [role('zoom', 'Zoom')] : []),
        role('close', 'Close Window'),
        ...(MAC ? [{ type: 'separator' }, role('front', 'Bring All to Front')] : []),
      ],
    },
    // Report a Bug (⇧Q, ⌘K): the page's report dialog (web/BugReport.tsx), with a picture of the window (window:capture).
    MAC
      ? { label: L('Help'), role: 'help', submenu: [item('Report a Bug…', 'report-bug', 'Shift+Q', true), item('Keyboard Shortcuts', 'help', '?', true)] }
      : { label: L('Help'), submenu: [item('Report a Bug…', 'report-bug', 'Shift+Q', true), item('Keyboard Shortcuts', 'help', '?', true), { type: 'separator' }, role('about', 'About Taskdesk')] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

if (!app.requestSingleInstanceLock()) app.quit();
// Linux: Electron picks a keyring by the desktop's name only, so on Hyprland, Sway, i3, an unset desktop and others it
// would keep the device key without one. Before the app is ready (the switch is read once), the app asks D-Bus which
// keyring answers and names it (devicekey.cjs pickPasswordStore; none: the key goes into a file only this user reads).
if (process.platform === 'linux') {
  try {
    const store = deviceKey.pickPasswordStore({ names: deviceKey.busNames() });
    if (store) app.commandLine.appendSwitch('password-store', store);
  } catch (err) {
    console.log('[device] keyring:', err?.message || err);
  }
}
// A second start always shows a window: the one there, or a new one when it was closed (the Mac keeps running without
// one; #1164 had a Windows app that ran on with none and could not be brought back).
function reopen() {
  const act = lifecycle.onReopen({ ready: app.isReady(), hasWindow: !!win, minimized: !!win?.isMinimized(), blocked: !!installWin, quitting: quitting() });
  if (act === 'create') createWindow();
  else if (act === 'restore' || act === 'show') {
    if (act === 'restore') win.restore();
    win.show();
    win.focus();
  } else if (installWin) installWin.focus();
}
app.on('second-instance', (_e, argv) => {
  reopen();
  // Windows and Linux hand a taskdesk:// link to the running app as an argument; the Mac through open-url.
  if (!MAC) openProtocol(linux.protocolUrl(argv));
  // TaskdeskSetup.exe run again while Taskdesk is installed starts it with --update-now instead of installing it anew
  // (scripts/windows-setup/TaskdeskSetup.cs): look for a newer version at once, its steps in the update panel.
  if (updater.wantsUpdateNow(argv)) updateNow();
});
app.on('open-url', (e, url) => {
  e.preventDefault();
  openProtocol(url);
});

// A taskdesk:// link opened with the app (Linux: the .desktop entry's handler; Windows: the protocol in the registry;
// Mac: the app's Info.plist). An invite link asks once, then joins (joinServer); any other
// link brings Taskdesk forward. A link that comes before the window waits for it.
let pendingLink = null;
const hookedSharePartitions = new Set();
function openShareWindow(shareId) {
  if (!URL) return;
  const partition = `share:${shareId}`;
  hookDownloads(session.fromPartition(partition));
  const shareUrl = mesh.shareOrigin(URL, shareId);
  const shareWin = new BrowserWindow({
    width: 1120,
    height: 780,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, partition },
  });
  // On the Taskdesk network, attach X-Taskdesk-Net ONLY for this share's own origin (`<id>.share.localhost:<port>`),
  // never for Taskdesk's main origin (`ORIGIN`), so the share page cannot reach Taskdesk's API or WebSocket.
  if (MESH && shareUrl && !hookedSharePartitions.has(partition)) {
    hookedSharePartitions.add(partition);
    shareWin.webContents.session.webRequest.onBeforeSendHeaders((d, cb) =>
      cb({ requestHeaders: mesh.withSecret(d.requestHeaders, d.url, shareUrl, meshNode?.secret) }),
    );
  }
  // The shared page stays on its share: a new window (target=_blank, window.open) and a link elsewhere open in the
  // default browser, like the main window's links, never as another app window without an address bar.
  shareWin.webContents.setWindowOpenHandler(({ url }) => {
    openInBrowser(url);
    return { action: 'deny' };
  });
  shareWin.webContents.on('will-navigate', (e, url) => {
    if (mesh.staysInShare(url, URL, shareId, shareWin.webContents.getURL())) return;
    e.preventDefault();
    openInBrowser(url);
  });
  // A redirect does not fire will-navigate: the shared app's 30x to another site would show it here without an address
  // bar. The share's own redirect to its tailnet address (meshshare.ts shareTailnetRedirect) stays.
  shareWin.webContents.on('will-redirect', (e) => {
    if (!e.isMainFrame || mesh.staysInShare(e.url, URL, shareId, shareWin.webContents.getURL()) || mesh.shareTailnetHop(e.url, URL)) return;
    e.preventDefault();
    openInBrowser(e.url);
  });
  void shareWin.loadURL(shareUrl ? `${shareUrl}/` : `${URL.replace(/\/$/, '')}/s/${shareId}/`);
}

async function openProtocol(url) {
  if (!url) return;
  console.log('[link]', url.split('?')[0]);
  if (!win) {
    pendingLink = url;
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  // taskdesk://setup?c=tdc1_…: watch that server's setup. Watching is harmless; a token that did not come from this
  // app or the person's own paste joins only on their click (the wizard's Join), never by itself.
  if (setupClaim.looksLikeSetup(url)) {
    let token;
    try {
      token = setupClaim.parseToken(url).token;
    } catch (err) {
      void dialog.showMessageBox(win, { type: 'error', message: L('This setup link does not work'), detail: String(err?.message || err) });
      return void openNewServer();
    }
    openSetup(token, { trusted: false });
    return void openWizard({ at: 'progress' });
  }
  // A network-only share link: open it in its own isolated origin and session partition (#1240).
  // taskdesk://netshare/<id> (the older taskdesk://share/<id> too; the iPhone share extension's taskdesk://share?id=…
  // has no id in its path and never matches).
  const shareMatch = /^taskdesk:\/\/(?:netshare|share)\/([a-f0-9]{12,32})\/?$/i.exec(url.trim());
  if (shareMatch && URL) {
    openShareWindow(shareMatch[1].toLowerCase());
    return;
  }
  // taskdesk://cloud-signin?code&state: the browser hands Taskdesk Cloud's sign-in back. Used only while this app waits
  // for exactly that sign-in (cloudsignin.cjs checks the state, one use, 10 min); any other such link changes nothing.
  if (cloudSignIn.isSignInLink(url)) {
    if (!cloudFlow?.waiting()) return void console.log('[cloud] ignored a sign-in link: no sign-in is waiting');
    if (!cloudOpen) openCloud();
    void cloudFlow.onLink(url);
    return;
  }
  if (!mesh.looksLikeJoin(url)) return;
  // A link can come from anywhere (a web page, a mail): switching the app's server needs the person's own yes.
  if (await confirmJoin(url)) void joinServer(url);
}

/**
 * The person's yes before joining with a code that did not come from their own typing: an invite link, and the invite link
 * of a server setup. It names the server by its address (the code's control host), the one thing the person can check
 * against what they expect (`expect`: the setup's IP and its network host); every server's network name is the same.
 * A code that does not even parse returns true: joinServer then shows why on the start page.
 */
async function confirmJoin(code, { expect = '' } = {}) {
  let host = '';
  try {
    host = new globalThis.URL(mesh.parseJoin(code).control).host;
  } catch {
    return true;
  }
  const current = MESH ? new globalThis.URL(MESH.control || 'https://x').host : server.read(SERVER_FILE) ? new globalThis.URL(URL).host : '';
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    // A short question and button; the server's address stays in the detail, so a strange invite link still shows.
    message: L('Join your Taskdesk network?'),
    detail: `${L('Server: {host}', { host })}\n\n${expect ? `${expect}\n\n` : ''}${current && current !== host ? L("This computer connects to that server's Taskdesk network, and Taskdesk opens on it instead of {current}.", { current }) : L("This computer connects to that server's Taskdesk network, and Taskdesk opens on it.")} ${L('Only connect to a server you set up yourself, with an invite link you made in Settings › Environments › Taskdesk network or a setup you started.')}`,
    buttons: [L('Join Taskdesk Network'), L('Cancel')],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  return response === 0;
}

// The local service (launchd dev.taskdesk.service) also runs the Mac agent: the link that lets a Taskdesk server use
// this Mac. When it is not loaded (unloaded by hand or by a script that stopped halfway), load it again, also
// while the app shows a server. Checked at start and every minute.
const SERVICE_LABEL = 'dev.taskdesk.service';
const SERVICE_PLIST = path.join(os.homedir(), 'Library', 'LaunchAgents', `${SERVICE_LABEL}.plist`);
// Loaded is not enough: launchd may leave a loaded job stopped (launchd.cjs has the why), so a stopped service and an
// update job that stopped running get a kickstart too.
const UPDATE_LABEL = 'dev.taskdesk.update';
const UPDATE_PLIST = path.join(os.homedir(), 'Library', 'LaunchAgents', `${UPDATE_LABEL}.plist`);
let updateSeen = null;
function keepServiceLoaded() {
  local?.retry();
  if (process.platform !== 'darwin' || !fs.existsSync(SERVICE_PLIST)) return;
  if (BUNDLE && !local) {
    try {
      if (fs.readFileSync(SERVICE_PLIST, 'utf8').includes('<key>TASKDESK_DESKTOP</key>')) return;
    } catch { return; }
  }
  const domain = `gui/${process.getuid()}`;
  execFile('launchctl', ['print', `${domain}/${SERVICE_LABEL}`], (missing, out) => {
    // The app swaps the job right now (localservice.cjs): a second bootstrap meanwhile fails with EIO (#1422).
    if (missing && local?.busy?.()) return;
    if (missing) {
      execFile('launchctl', ['bootstrap', domain, SERVICE_PLIST], (err) => {
        console.log('[service]', err ? `could not load: ${err.message}` : 'loaded again');
        // Loaded is not started on every Mac (launchd.cjs): start it now, not a minute later.
        if (!err) execFile('launchctl', ['kickstart', `${domain}/${SERVICE_LABEL}`], () => {});
      });
      return;
    }
    if (launchd.serviceNeedsStart(launchd.parsePrint(out))) {
      execFile('launchctl', ['kickstart', `${domain}/${SERVICE_LABEL}`], (err) => console.log('[service]', err ? `could not start: ${err.message}` : 'was stopped: started again'));
    }
  });
  if (!fs.existsSync(UPDATE_PLIST)) return;
  execFile('launchctl', ['print', `${domain}/${UPDATE_LABEL}`], (missing, out) => {
    const r = launchd.updateCheck(missing ? null : launchd.parsePrint(out), updateSeen, Date.now());
    updateSeen = r.seen;
    if (r.start) execFile('launchctl', ['kickstart', `${domain}/${UPDATE_LABEL}`], (err) => console.log('[update]', err ? `could not start: ${err.message}` : 'did not run for 15 min: started'));
  });
}

// File › Server › Add Server… (every computer, also Settings › Environments › Connection and the welcome tour's "Join your server"): the start
// page with the invite link field, the current address filled in, and a Cancel back to it.
function changeServer() {
  if (!win) return;
  demoOpen = false;
  closeCloudPage();
  clearTimeout(retryTimer);
  retryTimer = null;
  stopWatchStart();
  changingServer = true;
  showingOffline = false;
  showOffline({
    ...connect.pageState({ url: URL, reason: { kind: 'starting' }, mac: MAC, selfService: SELF_SERVICE, changing: true }),
    body: L('Paste the invite link of your Taskdesk server (taskdesk://join?…): the one its setup gave you, or a new one from Settings › Environments › Taskdesk network. Taskdesk starts again on it.'),
  });
}

// File › Server (every computer, one code path): one item per saved server (⌘⌥1 to ⌘⌥9, Ctrl+Alt elsewhere; the
// checked one is current), Add Server… (the start page with Cancel) and Remove This Server…. The page has the same
// list (Settings › Environments › Connection, ⌘K, the sidebar's switcher; web/serverswitch.ts).
function serverMenu() {
  let saved = { list: [], current: null };
  try {
    saved = server.savedServers(SERVER_FILE, serversOpts());
  } catch (err) {
    console.log('[servers]', err.message);
  }
  const cur = saved.list.find((s) => s.current);
  return {
    label: L('Server'),
    submenu: [
      ...withNeeds(saved).list.map((s, i) => ({
        label: `${s.host && s.host !== s.name ? `${s.name} (${s.host})` : s.name}${s.needs ? ` · ${L('{n} need you', { n: s.needs })}` : ''}`,
        type: 'radio',
        checked: s.current,
        ...(i < 9 ? { accelerator: platform.accel(`Cmd+Alt+${i + 1}`) } : {}),
        click: () => void switchServer(s.id),
      })),
      ...(saved.list.length ? [{ type: 'separator' }] : []),
      { label: L('Add Server…'), click: () => changeServer() },
      { label: L('Remove This Server…'), enabled: !!cur && cur.id !== 'local', click: () => cur && void removeSavedServer(cur.id) },
    ],
  };
}

/** Switch to the saved server `id`: it becomes the current one in server.json and the app starts again on it. */
function switchServer(id) {
  const saved = server.savedServers(SERVER_FILE, serversOpts());
  const to = saved.list.find((s) => s.id === id);
  if (!to) return false;
  if (to.current) return true;
  // A join under way holds its own pages and folders: never switch in the middle of it.
  if (joining) return false;
  if (!server.switchSaved(SERVER_FILE, id, serversOpts())) return false;
  console.log('[servers] switch to', to.host || id);
  // A server on the Taskdesk network keeps its node folder per control host (mesh.stateDir): switching back needs no
  // new join code, and nothing logs the node we leave out of its network. The background nodes of the watchers end
  // first (the target's own one holds the folder and port the restarted app takes).
  leaving = true;
  void stopAllWatchers().then(() => restart());
  return true;
}

/**
 * Forget a saved server after the person's yes (servers.ts removeServer rule: the current one hands over to the next,
 * the last one leaves the start page). A server on the Taskdesk network: this computer's node leaves that network and
 * its folder goes (best effort). This computer's own entry stays (the app carries that service).
 */
async function removeSavedServer(id) {
  const saved = server.savedServers(SERVER_FILE, serversOpts());
  const s = saved.list.find((x) => x.id === id);
  if (!s || id === 'local' || joining) return false;
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    message: L('Remove {name} from this app?', { name: s.name }),
    detail: s.current
      ? L('Taskdesk forgets this server and opens the next one. Nothing on the server is deleted; you can add it again with a new invite link or its address.')
      : L('Taskdesk forgets this server. Nothing on the server is deleted; you can add it again with a new invite link or its address.'),
    buttons: [L('Remove'), L('Cancel')],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (response !== 0) return false;
  await stopWatcher(id);
  if (s.current && MESH) await stopMeshAndWait();
  const r = server.removeSaved(SERVER_FILE, id, serversOpts());
  const control = r.entry?.mesh?.control;
  if (control) {
    const state = mesh.stateDir(app.getPath('userData'), control);
    if (mesh.hasNode(state)) {
      const out = await mesh.logout({ bin: mesh.helperPath(__dirname), control, state });
      console.log(`[servers] node of ${new globalThis.URL(control).host} ${out.ok ? 'logged out' : `not logged out: ${out.why}`}`);
    }
    try {
      mesh.removeDir(state);
    } catch {}
  }
  if (r.switched) {
    leaving = true;
    await stopAllWatchers();
    restart();
    return true;
  }
  menu();
  win?.webContents.send('servers:changed');
  void syncWatchers();
  return true;
}

// Notifications from the other saved servers (watch.cjs; phase 2 of several servers). One light watcher per saved
// server that is not the current one: its task list every minute (an ETag makes most reads a 304), a system
// notification when a task newly needs the person there, and the count for File › Server and the page's switcher. A
// click on one switches to that server and opens the task (open-after-switch.json, read by load()). A server on the
// Taskdesk network is reached through a node of its own in the background: its folder per control host (the same node
// as when it is current, no new join code), the server's saved proxy port when free; it ends with the app, before a
// join to that network and before the server is removed. This computer's own service only where it runs beside a
// server (the Mac). Not in the CI
// smoke test, and not with TASKDESK_URL (development: the shown server is not the one in server.json).
const OPEN_FILE = path.join(app.getPath('userData'), 'open-after-switch.json');
const watchers = new Map();
const needsCount = new Map();
function withNeeds(saved) {
  return { ...saved, list: saved.list.map((s) => (s.current || !needsCount.get(s.id) ? s : { ...s, needs: needsCount.get(s.id) })) };
}
// The app is about to start again on another server: no new watcher (or background node) from now on.
let leaving = false;
function watchersOff() {
  return leaving || process.env.TASKDESK_SMOKE === '1' || !!process.env.TASKDESK_URL || quitting();
}
let syncing = null;
function syncWatchers() {
  syncing ??= (async () => {
    try {
      if (watchersOff()) return;
      const { list, current } = server.savedEntries(SERVER_FILE, serversOpts());
      const plan = watch.watchPlan(list, current, { localRuns: !!LOCAL_BESIDE });
      const want = new Set(plan.map((e) => e.id));
      for (const id of [...watchers.keys()]) if (!want.has(id)) await stopWatcher(id);
      for (const e of plan) if (!watchers.has(e.id)) await startWatcher(e);
    } catch (err) {
      console.log('[watch]', err?.message || err);
    } finally {
      syncing = null;
    }
  })();
  return syncing;
}
async function startWatcher(e) {
  const slot = { id: e.id, watcher: null, node: null, stopped: false };
  watchers.set(e.id, slot);
  let base = e.id === 'local' ? server.DEFAULT_URL : e.url;
  let headers = {};
  if (e.mesh) {
    const state = mesh.stateDir(app.getPath('userData'), e.mesh.control);
    const bin = mesh.helperPath(__dirname);
    // No node there (never joined from this app, or removed by hand): nothing to watch without a new join code.
    if (!bin || !mesh.hasNode(state) || joining) return;
    try {
      const saved = Number(e.mesh.port);
      const port = saved && saved !== MESH?.port && (await mesh.waitPortFree(saved, 1000)) ? saved : await mesh.freePort(0);
      slot.starting = mesh.start({ bin, control: e.mesh.control, target: e.mesh.target, state, port, log: (l) => console.log(`[watch ${e.id}]`, l) });
      const node = await slot.starting;
      // Kept on the slot first: a stopWatcher waiting for this start ends it (and waits for its exit).
      slot.node = node;
      if (slot.stopped) return;
      if (watchersOff()) return void stopWatcher(e.id);
      base = `http://127.0.0.1:${port}`;
      headers = { [mesh.HEADER]: node.secret };
      slot.base = base;
      slot.headers = headers;
      node.child.on('exit', () => {
        if (slot.stopped) return;
        // The background node ended by itself: try again at the next sync.
        slot.watcher?.stop();
        watchers.delete(e.id);
      });
    } catch (err) {
      console.log(`[watch ${e.id}] no node: ${err?.message || err}`);
      // Tried again at the next sync (every few minutes).
      setTimeout(() => watchers.get(e.id) === slot && watchers.delete(e.id), 10 * 60_000).unref?.();
      return;
    }
  }
  slot.watcher = watch.createWatcher({
    base,
    headers,
    fetchImpl: (u, o) => net.fetch(u, o),
    log: (l) => console.log('[watch]', l),
    onRead: ({ count, fresh }) => {
      if ((needsCount.get(e.id) || 0) !== count) {
        needsCount.set(e.id, count);
        menu();
        win?.webContents.send('servers:changed');
      }
      if (fresh.length) notifyFromServer(e.id, fresh);
    },
  });
  slot.watcher.start(e.mesh ? 2000 : 0);
}
async function stopWatcher(id) {
  const slot = watchers.get(id);
  if (!slot) return;
  watchers.delete(id);
  needsCount.delete(id);
  slot.stopped = true;
  slot.watcher?.stop();
  // A node still starting: wait for it, then end it like a running one.
  if (slot.starting) await slot.starting.catch(() => {});
  const child = slot.node?.child;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const ended = new Promise((r) => child.once('exit', () => r(true)));
  slot.node.stop();
  // It must be gone before anything else uses its folder (a join, a switch to that server): a helper that does not end
  // in 5 s gets SIGKILL.
  if (await Promise.race([ended, new Promise((r) => setTimeout(() => r(false), 5000))])) return;
  try {
    child.kill('SIGKILL');
  } catch {}
  await Promise.race([ended, new Promise((r) => setTimeout(r, 2000))]);
}
/** Every watcher stopped and its background node gone (before a switch restarts the app). */
async function stopAllWatchers() {
  await Promise.all([...watchers.keys()].map((id) => stopWatcher(id).catch(() => {})));
}
/** Back from sleep or a network change: restart any background mesh helper that no longer reaches its server. */
function recoverWatchers(why = 'wake') {
  for (const slot of watchers.values()) {
    if (!slot.node || !slot.base || slot.stopped || slot.wakeCheck) continue;
    const node = slot.node;
    slot.wakeCheck = (async () => {
      try {
        const verdict = await mesh.afterWake({
          online: () => net.isOnline(),
          probe: async () => {
            const r = await fetch(`${slot.base}/`, { headers: { 'x-taskdesk': '1', ...(slot.headers || {}) }, cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(4000) });
            return mesh.probeAnswered(r);
          },
        });
        if (verdict !== 'restart' || slot.stopped || slot.node !== node || watchers.get(slot.id) !== slot || quitting() || joining) return;
        console.log(`[watch ${slot.id}] no way to the server (${why}): starting its helper again`);
        await stopWatcher(slot.id);
        void syncWatchers();
      } catch (err) {
        console.log(`[watch ${slot.id}] recover (${why})`, err?.message || err);
      } finally {
        slot.wakeCheck = null;
      }
    })();
  }
}
function killWatchers() {
  for (const slot of watchers.values()) {
    slot.stopped = true;
    slot.watcher?.stop();
    try {
      slot.node?.child.kill('SIGTERM');
    } catch {}
  }
}
function notifyFromServer(id, fresh) {
  if (!Notification.isSupported()) return;
  const item = server.savedServers(SERVER_FILE, serversOpts()).list.find((s) => s.id === id);
  if (!item) return;
  const n = new Notification(watch.notifyText(item.name, fresh, L));
  n.on('click', () => openOnServer(id, fresh[0].id));
  n.show();
}
/** A click on another server's notification: switch to it, and open the task once its page loads. */
function openOnServer(id, task) {
  try {
    server.writeJson(OPEN_FILE, { server: id, task, at: Date.now() });
  } catch (err) {
    console.log('[watch]', err.message);
  }
  if (!switchServer(id)) reopen();
}
/** The task a notification click asked to open on this server (once, within 2 minutes), else null. */
function takeOpen() {
  const saved = server.readSmall(OPEN_FILE);
  if (!saved) return null;
  fs.rmSync(OPEN_FILE, { force: true });
  return watch.pendingOpen(saved, server.savedServers(SERVER_FILE, serversOpts()).current);
}
// Downloads go straight into the Downloads folder, never through the system's Save dialog (downloads.cjs): the main
// window, the preview's webview and every share window. The page that started one (a webview's: its
// host page; a share window: the main window) gets `download:done` and shows the file's name in a toast.
const downloads = require('./downloads.cjs');
const downloadSessions = new WeakSet();
function hookDownloads(ses) {
  if (!ses || downloadSessions.has(ses)) return;
  downloadSessions.add(ses);
  downloads.attach(ses, {
    dir: () => app.getPath('downloads'),
    tell: (contents, info) => {
      const host = contents && !contents.isDestroyed() ? contents.hostWebContents || contents : null;
      const w = host ? BrowserWindow.fromWebContents(host) : null;
      const page = w && w === win ? host : win?.webContents;
      if (page && !page.isDestroyed()) page.send('download:done', info);
    },
  });
}
app.whenReady().then(() => {
  hookDownloads(session.defaultSession);
  hookDownloads(session.fromPartition(ARTIFACT_PARTITION));
});

// The watchers start a little after the app (the current server and its node first) and follow the list every 5 min.
app.whenReady().then(() => {
  setTimeout(() => void syncWatchers(), 20_000).unref?.();
  setInterval(() => void syncWatchers(), 5 * 60_000).unref?.();
});

// Set up a new server without SSH (docs/deploy.md, "Without SSH"; setupclaim.cjs, setupwatch.cjs): a setup token made
// here (or from a taskdesk://setup link), the user data or the one line to paste at the provider, then the server's
// install live from the setup relay, a firewall check from this computer, and the join (joinServer) once the code is
// there. All of it shows in the welcome tour's server wizard (web/ServerWizard.tsx: on the server's page, or the app's own
// where.html, openWizard) over IPC ('setup:state'). The token being watched is kept in setup.json (0600) until the
// join, so a restart of the app goes on watching.
const SETUP_FILE = path.join(app.getPath('userData'), 'setup.json');
/** The window shows the server wizard (openWizard): load() and the start page leave it alone until it is left. */
let setupOpen = false;
let setupModel = null;
let watcher = null;

function readSetup() {
  try {
    const j = JSON.parse(fs.readFileSync(SETUP_FILE, 'utf8'));
    setupClaim.parseToken(j.token);
    if (Date.now() - (j.at || 0) > setupClaim.CLAIM_HOURS * 3600_000) return null;
    return j;
  } catch {
    return null;
  }
}
function saveSetup(token, trusted, cloud) {
  const was = readSetup();
  fs.mkdirSync(path.dirname(SETUP_FILE), { recursive: true });
  // cloud: the server "Create my server" made ({provider, id, name, ip, consoleUrl}; never the provider's token).
  const keep = cloud || (was?.token === token ? was.cloud : undefined);
  fs.writeFileSync(SETUP_FILE, `${JSON.stringify({ token, trusted, at: was?.token === token ? was.at : Date.now(), ...(keep ? { cloud: keep } : {}) })}\n`, { mode: 0o600 });
}
function forgetSetup() {
  watcher?.stop();
  watcher = null;
  fs.rmSync(SETUP_FILE, { force: true });
}

/**
 * What the welcome tour shows of the setup (web/ServerWizard.tsx): the user data, the one line for a server the person
 * already has (`line`), the providers with their steps and the prompt for an agent, the watcher's view, the server
 * Create my server made (`made`) and the create's own state (`create`, createflow.cjs view, or null). No token apart
 * from the one inside the user data and the line, which the person pastes.
 */
function tourSetupModel() {
  const create = createFlow ? createFlow.view() : null;
  if (!setupModel) return { active: false, saved: !!readSetup(), create };
  const { token, cloud, bash, watchUrl, view, joining, trusted, made } = setupModel;
  const channel = ownChannel.now();
  const providers = setupClaim.CREATE.map((p) => {
    const data = setupClaim.pasteFor(token, p.id, channel);
    // In the person's language (i18n.cjs): the steps, where it runs and "Other provider". The prompt stays English: an agent reads it.
    return { ...p, name: i18n.t(p.name), where: i18n.t(p.where), steps: setupClaim.createSteps(p.id, i18n.t), userData: data, prompt: setupClaim.agentPrompt(p.id, data) };
  });
  // The tour's first choice: one prompt for any coding agent, for a server the person has or a new one (English: an agent reads it).
  const prompt = setupClaim.anyPrompt(token, channel);
  const line = setupClaim.oneLine(token, channel);
  return { active: true, saved: true, cloud, bash, line, watchUrl, view, joining, trusted, made, providers, prompt, create };
}

function renderSetup() {
  if (!win || !setupModel) return;
  win.webContents.send('setup:state', tourSetupModel());
}

/** Watch the setup of `token` (or the saved one); the tour's wizard shows it. */
function openSetup(token, { trusted = true, fresh = false, server: made = null, onReport = null } = {}) {
  const saved = readSetup();
  if (!token && saved) ({ token, trusted } = saved);
  if (!token) return;
  // A server this app created (Create my server): where it is, shown in the tour; the user data is already in it.
  made ??= saved && saved.token === token ? saved.cloud || null : null;
  watcher?.stop();
  saveSetup(token, trusted);
  const madeView = made && cloudCreate.PROVIDERS[made.provider] ? { provider: made.provider, providerName: cloudCreate.PROVIDERS[made.provider].name, name: made.name || '', ip: made.ip || '', price: made.price || '' } : null;
  setupModel = { token, trusted, fresh, cloud: setupClaim.userData(token, 'cloud', ownChannel.now()), bash: setupClaim.userData(token, 'bash', ownChannel.now()), watchUrl: setupClaim.watchUrl(token), view: setupClaim.viewOf(null), joining: false, made: madeView };
  renderSetup();
  let reported = false;
  watcher = setupWatch.createWatcher({
    token,
    // Create my server knows the server's IPv4 from the provider: pinned before the first report.
    expect: { ip: made?.ip || '' },
    onView: (view) => {
      if (!setupModel || setupModel.token !== token) return;
      setupModel = { ...setupModel, view };
      renderSetup();
      // Hostinger: the post-install script holds the setup token; once the server reported, it is no longer needed.
      if (!reported && onReport && view.phase !== 'waiting') {
        reported = true;
        Promise.resolve().then(onReport).catch(() => console.log('[create] could not remove the post-install script'));
      }
    },
    // A token made or pasted here asks to join at once (the dialog names the server); a linked one waits for a click.
    onJoin: (code) => {
      console.log('[setup] the invite link is there');
      // The install takes a while: someone who went to another window hears that the server is ready.
      if (win && !win.isFocused() && Notification.isSupported()) {
        const n = new Notification({ title: L('Your Taskdesk server is ready'), body: trusted ? L('Taskdesk asks once, then connects to it.') : L('Open Taskdesk to connect to it.') });
        n.on('click', () => win?.show());
        n.show();
      }
      if (trusted) void setupJoin(code);
    },
    // Joined, expired, deleted after a report, or a report that named another server: stop and forget the token here.
    onEnd: (ended) => {
      console.log('[setup] ended:', ended);
      watcher = null;
      fs.rmSync(SETUP_FILE, { force: true });
    },
  }).start();
}

async function setupJoin(code) {
  if (!setupModel || setupModel.joining) return;
  const v = setupModel.view || {};
  // Only the code the watcher accepted (control host = the server this setup named first), and only with a yes.
  if (!v.join || v.join.code !== code) return;
  setupModel = { ...setupModel, joining: true };
  renderSetup();
  const srv = v.server || {};
  const made = setupModel.made;
  const reported = [srv.ip, srv.meshHost].filter(Boolean).join(' · ');
  const expect = made
    ? L('You created this server at {provider}, and it reported {reported}.', { provider: made.ip ? `${made.providerName} (${made.ip})` : made.providerName, reported })
    : L('Your setup reported this server: {reported}.', { reported });
  if (!(await confirmJoin(code, { expect }))) {
    if (setupModel) setupModel = { ...setupModel, joining: false };
    return renderSetup();
  }
  if (!setupModel) return;
  // The watcher went on while the dialog was open: the server hands out a fresh code before the last one runs out, so
  // the yes may come for a code that is no longer the current one. The current code is for the same server (viewOf
  // only accepts codes of the pinned network host, the one the dialog named): join with it. Without a code (it ran
  // out), go back to the Join button instead of staying on "Joining…" for good.
  const now = setupModel.view?.join;
  if (!now) {
    setupModel = { ...setupModel, joining: false };
    return renderSetup();
  }
  code = now.code;
  watcher?.stop();
  watcher = null;
  // joinServer shows its own pages (joining, or why it failed: the start page offers the setup again).
  setupOpen = false;
  void joinServer(code);
}

// The one wizard for a new server: the welcome tour's "Where" screens (web/ServerWizard.tsx in web/where.tsx), loaded
// from the app's own copy (taskdesk-app://local/where.html, apppage.cjs) or, without one (the Mac app install.sh
// builds), from the server or service the window shows. The query tells the page where to start:
//   at=host      the hosting company list ("Taskdesk creates it for you" and "With steps"),
//   at=progress  the setup being watched (setup:state), at=create  the Create my server under way (create:get),
//   provider=<id>, size=<small|rec|team>  a preset for Create my server (createflow.cjs presetOf),
//   cancel=1     a Cancel/Back on its first screen calls leaveSetup() (setup:leave): back to what the window showed.
function wizardUrl({ at = 'host', provider = '', size = '', cancel = true } = {}) {
  const q = new URLSearchParams({ at });
  if (provider) q.set('provider', provider);
  if (size) q.set('size', size);
  if (cancel) q.set('cancel', '1');
  return `${WEB_DIR ? appPage.WHERE_URL : `${URL.replace(/\/$/, '')}/where.html`}?${q}`;
}
/** A where.html of the app or of the server opened with cancel=1: setup:leave is allowed only from it. */
function wizardPage(url) {
  try {
    const u = new globalThis.URL(url);
    return u.pathname === '/where.html' && u.searchParams.get('cancel') === '1' && (appPage.isAppPage(url) || sameOrigin(url));
  } catch {
    return false;
  }
}
function openWizard(opts) {
  if (!win) return;
  demoOpen = false;
  closeCloudPage();
  clearTimeout(retryTimer);
  retryTimer = null;
  stopWatchStart();
  stopPageWatch();
  setupOpen = true;
  showingOffline = false;
  ownPage = wizardUrl(opts);
  win.loadURL(ownPage).catch(() => {});
}
/** File › Set Up a New Server…, the start page's button, the setup agent's call: where the setup stands. */
function openNewServer() {
  closeCloudPage();
  if (createFlow?.creating()) return openWizard({ at: 'create' });
  if (setupModel?.token || readSetup()) {
    if (!setupModel) openSetup(null);
    return openWizard({ at: 'progress' });
  }
  openWizard({ at: 'host' });
}
// The demo (web/demo.html): the app with the sample tasks of web/demo.json, answered in the page, so Taskdesk can be
// tried before there is a server; nothing leaves this computer. The start page's and the welcome tour's first
// screen's "Try the demo" (D) open it from the app's own copy of the web UI; its "Leave the demo" (⇧⌘L) comes back
// here. Without that copy (the Mac app install.sh builds, which always have the service) the start page offers none.
let demoOpen = false;
function demoUrl() {
  return WEB_DIR && fs.existsSync(path.join(WEB_DIR, 'demo.html')) ? `${appPage.ORIGIN}/demo.html?app=1` : '';
}
function openDemo() {
  const url = demoUrl();
  if (!win || !url) return;
  closeCloudPage();
  clearTimeout(retryTimer);
  retryTimer = null;
  stopWatchStart();
  stopPageWatch();
  setupOpen = false;
  demoOpen = true;
  showingOffline = false;
  ownPage = url;
  win.loadURL(url).catch(() => {});
}
/** "Leave the demo": back to what the window showed before (the start page, or the server once there is one). */
function leaveDemo() {
  if (!demoOpen) return;
  demoOpen = false;
  showingOffline = false;
  attempt = 0;
  void load();
}
/** The wizard's Cancel (setup:leave): back to the server (or the start page). The setup being watched goes on. */
function leaveWizard() {
  if (createFlow && !createFlow.creating()) createFlow.leave(); // the provider token lives only as long as the wizard
  setupOpen = false;
  showingOffline = false;
  attempt = 0;
  void load();
}

// Taskdesk Cloud, the hosted version (cloudsignin.cjs, cloudpage.cjs): "Sign in to Taskdesk" in the browser, then the
// server Taskdesk runs for the person is joined with the invite link the cloud returns, through confirmJoin and
// joinServer like any invite link. Two gates: only on the edge channel (cloudSignIn.available), and only on the hosted
// path: the start page's and the wizard's "Taskdesk Cloud (hosted)" and File › Taskdesk Cloud (Hosted)… lead to it; a
// person who runs their own server never meets it. The device token is sealed with safeStorage (cloud-token.bin).
let cloudFlow = null;
let cloudOpen = false;
const cloudOn = () => cloudSignIn.available(ownChannel.now());
const cloudStore = cloudSignIn.tokenStore({ file: path.join(app.getPath('userData'), 'cloud-token.bin'), safeStorage });
let cloudSignedIn = null;
function renderCloud(view) {
  // File › Sign Out of Taskdesk Cloud shows while signed in.
  if (cloudSignedIn !== view.signedIn) {
    cloudSignedIn = view.signedIn;
    menu();
  }
  if (!win || !cloudOpen) return;
  // The page updates itself without a reload (Electron runs this once a page that still loads has loaded).
  const state = cloudPage.pageState(view);
  win.webContents.executeJavaScript(`window.tdCloud && window.tdCloud(${JSON.stringify(state)})`).catch(() => {});
}
function cloudFlowOf() {
  cloudFlow ??= cloudSignIn.cloudFlow({
    base: cloudSignIn.cloudBase(),
    emit: (view) => renderCloud(view),
    openExternal: (url) => void shell.openExternal(url),
    store: cloudStore,
    // Polls only while its page shows: a closed window or another page (the wizard, Add Server…) asks nothing.
    active: () => !!win && cloudOpen,
    name: os.hostname().replace(/\.local$/, ''),
    // The invite link the cloud returned: the person's yes in the same dialog as any invite link, then the join.
    join: async (code) => {
      if (!(await confirmJoin(code))) return false;
      cloudOpen = false;
      setupOpen = false;
      cloudFlow?.leave();
      void joinServer(code);
      return true;
    },
  });
  return cloudFlow;
}
/** The cloud page: File › Taskdesk Cloud (Hosted)…, the start page's and the wizard's entry. Edge only. */
/** Another page takes the window (the wizard, Add Server…): the cloud page's polling and pending sign-in end. */
function closeCloudPage() {
  if (!cloudOpen) return;
  cloudFlow?.leave();
  cloudOpen = false;
}
function openCloud() {
  if (!win || !cloudOn()) return;
  // From the wizard: a provider API token pasted there goes now, as when the wizard is left.
  if (createFlow && !createFlow.creating()) createFlow.leave();
  clearTimeout(retryTimer);
  retryTimer = null;
  stopWatchStart();
  stopPageWatch();
  setupOpen = true;
  showingOffline = false;
  cloudOpen = true;
  ownPage = cloudPage.cloudPage(cloudPage.pageState({ step: 'start' }));
  win.loadURL(ownPage).catch(() => {});
  cloudFlowOf().start();
}
function leaveCloud() {
  cloudFlow?.leave();
  cloudOpen = false;
  setupOpen = false;
  showingOffline = false;
  attempt = 0;
  void load();
}
function cloudAction(action) {
  if (!cloudOn()) return;
  if (action === 'open') return openCloud();
  if (!cloudOpen) return;
  const f = cloudFlowOf();
  if (action === 'signin') return f.signIn();
  if (action === 'reopen') return f.reopen();
  if (action === 'retry') return void f.retry();
  if (action === 'account') return f.openAccount();
  if (action === 'signout') return void f.signOut();
  if (action === 'back') return leaveCloud();
}
/** File › Taskdesk Cloud (Hosted)… and, while signed in, its Sign Out. Edge only. */
function taskdeskCloudItems() {
  if (!cloudOn()) return [];
  return [
    { label: L('Taskdesk Cloud (Hosted)…'), click: () => openCloud() },
    ...(cloudStore.has() ? [{ label: L('Sign Out of Taskdesk Cloud'), click: () => void cloudFlowOf().signOut() }] : []),
  ];
}
ipcMain.handle('cloud:available', (e) => (fromWizard(e) ? cloudOn() : false));
ipcMain.handle('cloud:open', (e) => {
  if (!fromWizard(e)) throw new Error('not allowed');
  openCloud();
  return cloudOpen;
});

// Create my server (docs/deploy.md, "Create it from the desktop app"; cloudcreate.cjs, createflow.cjs): in the tour's
// wizard the person picks a provider and pastes an API token; the app reads regions, sizes and prices, creates the
// machine with a setup token made here in its user data, and goes on with the setup watch above (openSetup), which
// joins by itself. The provider token stays in this process's memory (createflow.cjs) and goes only to the provider's
// own API. Every model of the flow goes to the page as 'create:state' (preload onCreateServer).
let createFlow = null;
// Servers this app created and this computer has not joined (createdlist.cjs): never lost by Esc, a watcher that ends
// or a crash. The menu lists each (cloudItems) and the app says so at start (createdNotice).
const CREATE_PENDING_FILE = path.join(app.getPath('userData'), 'create-pending.json');
const createdServers = (() => {
  const list = createdListMod.createdList(path.join(app.getPath('userData'), 'created-servers.json'));
  const after = (fn) => (...a) => {
    const r = fn(...a);
    setImmediate(() => menu());
    return r;
  };
  return { read: list.read, add: after(list.add), update: list.update, remove: after(list.remove) };
})();

function publicKeys() {
  const dir = path.join(os.homedir(), '.ssh');
  try {
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.pub'))
      .slice(0, 20)
      .map((name) => ({ name, text: fs.readFileSync(path.join(dir, name), 'utf8').slice(0, 16_384) }));
  } catch {
    return [];
  }
}

function ensureCreateFlow() {
  createFlow ??= createFlowMod.createFlow({
    emit: (model) => win?.webContents.send('create:state', model),
    makeToken: () => setupClaim.makeToken(),
    // The new server installs and follows this app's update channel (a beta app makes a beta server, #1104).
    userData: async (claim, kind) => setupClaim.userData(claim, kind, await ownChannel.get()),
    publicKeys,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    // One Create at a time, kept across a restart: the request id that finds the server of an unfinished try.
    store: createFlowMod.fileStore(CREATE_PENDING_FILE),
    created: createdServers,
    // The window stays on the tour's page: its setup model ('setup:state') now shows this server's install.
    onCreated: ({ claim, server: made, dropScript }) => {
      console.log(`[create] created a server at ${made.provider}`);
      const cloud = { provider: made.provider, id: made.id, name: made.name, ip: made.ip, consoleUrl: made.consoleUrl };
      saveSetup(claim, true, cloud);
      openSetup(claim, { trusted: true, fresh: false, server: made, onReport: dropScript });
    },
  });
  return createFlow;
}

/** Create my server in the wizard, preset to a provider (createdNotice, the File menu's unfinished creation). */
function openCreate(preset = {}) {
  const p = createFlowMod.presetOf(preset);
  openWizard(createFlow?.creating() ? { at: 'create' } : { at: 'host', ...p });
}

/** A server this app created and this computer did not join: open its console, or the person says it is deleted. */
async function askCreated(e) {
  const name = cloudCreate.PROVIDERS[e.provider]?.name || e.provider;
  const script = e.scriptId && !e.scriptDropped ? ` ${L('Its setup script “Taskdesk setup …” (it holds a setup token) may still be in your Hostinger account: delete it under VPS › Settings › Post-install scripts.')}` : '';
  const r = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: [L('Open {provider}', { provider: name }), L('I deleted it'), L('Cancel')],
    defaultId: 0,
    cancelId: 2,
    message: L('A server Taskdesk created at {provider} is not connected yet: {server}', { provider: name, server: e.name || e.id }),
    detail: L('Created {time}, id {id}. {provider} bills it until you delete it. Connect to it from File › Set Up a New Server…, or delete it in {provider}’s console.', { time: new Date(e.at || Date.now()).toLocaleString(), id: e.id, provider: name }) + script,
  });
  if (r.response === 0 && e.consoleUrl) void shell.openExternal(e.consoleUrl);
  if (r.response === 1) {
    const sure = await dialog.showMessageBox(win, { type: 'question', buttons: [L('Yes, it is deleted'), L('Cancel')], defaultId: 1, cancelId: 1, message: L('Forget the server {server} at {provider}?', { server: e.name || e.id, provider: name }), detail: L('Only when you deleted it in the console: Taskdesk then stops reminding you of it.') });
    if (sure.response === 0) createdServers.remove(e.provider, e.id);
  }
}

/** At start: a created server not joined yet, or a Create that did not finish (it may have made one). Once per start. */
function createdNotice() {
  const list = createdServers.read();
  const pending = createFlowMod.fileStore(CREATE_PENDING_FILE).read();
  if (!win || (!list.length && !pending)) return;
  if (list.length) return void askCreated(list[0]);
  const name = cloudCreate.PROVIDERS[pending.provider].name;
  void dialog
    .showMessageBox(win, {
      type: 'warning',
      buttons: [L('Open Create my server'), L('Later')],
      defaultId: 0,
      cancelId: 1,
      message: L('A server creation at {provider} did not finish', { provider: name }),
      detail: L('It may have made a server that {provider} bills. Create my server checks for it first with a {provider} token and never makes a second one; or check {provider}’s console.', { provider: name }),
    })
    .then((r) => r.response === 0 && openCreate({ provider: pending.provider }));
}

/** File › Delete This Server at <provider>…: a server this app created; opens the provider's console (no API delete). */
function cloudItems() {
  const waiting = createdServers.read().map((e) => ({ label: L('Server at {provider} Not Joined ({server})…', { provider: cloudCreate.PROVIDERS[e.provider]?.name || e.provider, server: e.name || e.id }), click: () => void askCreated(e) }));
  const pending = createFlowMod.fileStore(CREATE_PENDING_FILE).read();
  if (pending && !createFlow?.creating()) waiting.push({ label: L('Unfinished Server Creation at {provider}…', { provider: cloudCreate.PROVIDERS[pending.provider].name }), click: () => openCreate({ provider: pending.provider }) });
  const c = server.readCloud(SERVER_FILE);
  if (!c || !cloudCreate.PROVIDERS[c.provider]) return waiting;
  const name = cloudCreate.PROVIDERS[c.provider].name;
  return [
    ...waiting,
    {
      label: L('Delete This Server at {provider}…', { provider: name }),
      click: async () => {
        const r = await dialog.showMessageBox(win, {
          type: 'warning',
          buttons: [L('Open {provider}', { provider: name }), L('Cancel')],
          defaultId: 1,
          cancelId: 1,
          message: L('Delete this server at {provider}?', { provider: name }),
          detail: L('Taskdesk does not delete it for you. This opens the server “{server}” in {provider}’s console, where you delete it. Everything on it (chats, files, sign-ins) goes with it, and {provider} stops billing it.', { server: c.name || c.id, provider: name }),
        });
        if (r.response === 0) void shell.openExternal(cloudCreate.PROVIDERS[c.provider].consoleUrl(c.id));
      },
    },
  ];
}

// TASKDESK_SMOKE=1 (CI, scripts/build-desktop.mjs): start, draw the first page, quit. Exit code 0 when the window drew.
if (process.env.TASKDESK_SMOKE === '1') {
  app.whenReady().then(() => {
    const fail = setTimeout(() => {
      console.log('[smoke] no page after 60 s');
      // The app's own service's log (localservice.cjs), so a service that ends at start shows why in CI.
      try {
        const tail = fs.readFileSync(path.join(app.getPath('home'), '.taskdesk', 'service.log'), 'utf8').split('\n').slice(-60).join('\n');
        console.log(`[smoke] service.log (end):\n${tail}`);
      } catch {}
      app.exit(1);
    }, 60_000);
    // TASKDESK_SMOKE_SERVICE=1: wait for the service's own page, not the start page (the Taskdesk network check in CI).
    const wantService = process.env.TASKDESK_SMOKE_SERVICE === '1';
    // With TASKDESK_JOIN the join ends the smoke test itself (joinServer).
    const joinSmoke = !!process.env.TASKDESK_JOIN;
    const check = setInterval(async () => {
      if (!win || win.webContents.isLoading() || joinSmoke) return;
      const onStart = win.webContents.getURL().startsWith('data:');
      if (wantService && onStart) return;
      const drawn = await win.webContents.executeJavaScript('document.body ? document.body.innerText.length : 0').catch(() => 0);
      if (!drawn) return;
      clearInterval(check);
      clearTimeout(fail);
      const title = await win.webContents.executeJavaScript('document.title').catch(() => '');
      const shown = appVersion.readShown(app);
      const pageVersion = onStart
        ? ''
        : await win.webContents
            .executeJavaScript('window.taskdeskApp && window.taskdeskApp.appVersion ? window.taskdeskApp.appVersion().then((v) => (v && v.label) || "") : ""')
            .catch(() => '');
      if (wantService && pageVersion && pageVersion !== shown.label) {
        console.log(`[smoke] version mismatch: page "${pageVersion}", app "${shown.label}"`);
        app.exit(1);
        return;
      }
      console.log(`[smoke] ok: ${process.platform}, ${app.getVersion()}, page drawn (${drawn} chars, ${onStart ? 'start page' : `service${MESH ? ' over the Taskdesk network' : ''}`}, "${title}")${pageVersion ? `, version "${pageVersion}"` : ''}`);
      app.exit(0);
    }, 500);
  });
}

// TASKDESK_UPDATE_TEST=1 (CI, scripts/linux-install-check.sh): the AppImage checks the releases list at
// TASKDESK_UPDATE_API once, downloads and swaps in the new AppImage like its 5-minute check does, and quits: exit 0
// when the new version is in place.
if (LINUX && process.env.TASKDESK_UPDATE_TEST === '1') {
  app.whenReady().then(async () => {
    const u = updater.setupLinux({ app, net, shell, kind: LINUX_KIND, appImage: APPIMAGE, api: process.env.TASKDESK_UPDATE_API || undefined, every: 0, log: (...a) => console.log('[update]', ...a) });
    await u.check();
    console.log(`[update-test] ${u.state()} ${u.version() || ''}`);
    app.exit(u.state() === 'ready' || u.state() === 'available' ? 0 : 1);
  });
}

/**
 * The Mac app from the disk image, Downloads or translocated by Gatekeeper: the "Install Taskdesk" window first
 * (install.cjs). Gatekeeper runs a downloaded app from a random folder until it is moved, and the service's launchd job
 * needs a lasting path. Resolves false when the app goes on from where it is (not offered, or "Not now"); while it
 * installs, Electron relaunches the app from /Applications and this one quits (the promise never resolves).
 */
let installWin = null;
function offerInstall() {
  const here = install.bundleOf(process.execPath);
  const later = install.laterKey({ bundle: here, version: app.getVersion() });
  const offer = install.shouldOffer({
    mac: MAC,
    bundle: BUNDLE,
    packaged: app.isPackaged,
    smoke: process.env.TASKDESK_SMOKE === '1',
    inApplications: MAC && app.isInApplicationsFolder(),
    declined: !!later && readPrefs().installLater === later,
  });
  if (!offer) return Promise.resolve(false);
  return new Promise((resolve) => {
    installWin = new BrowserWindow({
      ...install.WINDOW,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      titleBarStyle: 'hiddenInset',
      title: L('Install Taskdesk'),
      show: false,
      backgroundColor: windowBackground(nativeTheme.shouldUseDarkColors),
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    // Closing the window quits (nothing else is open yet): the person did not want Taskdesk now.
    installWin.on('closed', () => (installWin = null));
    installWin.once('ready-to-show', () => installWin?.show());
    const show = (s) => installWin?.webContents.executeJavaScript(`window.tdState(${JSON.stringify(s)})`).catch(() => {});
    installWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    installWin.webContents.on('will-navigate', (e, url) => {
      e.preventDefault();
      if (url === install.LATER_URL) {
        // "Not now": go on from here, and do not ask again for this copy and version (on a disk image or translocated:
        // only this launch, as a newer version comes to the same path). The main window opens before this one
        // closes, so the app does not quit with its last window.
        if (later) setPref('installLater', later);
        resolve(false);
        setTimeout(() => installWin?.destroy(), 0);
        return;
      }
      if (url !== install.INSTALL_URL) return;
      show(install.installState({ phase: 'installing' }));
      // The disk image it came from, found now while it is mounted; the app in /Applications ejects it after the
      // relaunch (ejectInstallImage).
      let images = [];
      try {
        images = install.parseHdiutilInfo(execFileSync('hdiutil', ['info'], { encoding: 'utf8', timeout: 10_000 }));
      } catch {}
      const vol = install.volumeToEject({ bundle: here, images, hasApp: (m) => fs.existsSync(path.join(m, 'Taskdesk.app')) });
      setPref('ejectAfterInstall', vol);
      // Let the page show "Installing…" before the copy blocks this process.
      setTimeout(() => {
        let declined = false;
        let error = '';
        let moved = false;
        try {
          moved = app.moveToApplicationsFolder({
            conflictHandler: (type) => {
              const q = install.conflictQuestion(type);
              if (q === true) return true;
              const yes = dialog.showMessageBoxSync(installWin, { type: 'question', message: q.message, detail: q.detail, buttons: q.buttons, defaultId: 0, cancelId: 1 }) === 0;
              declined = !yes;
              return yes;
            },
          });
        } catch (err) {
          console.log('[install]', err?.message || err);
          error = 'macOS did not allow the move.';
        }
        if (moved) return; // Electron starts the app from /Applications and quits this one
        setPref('ejectAfterInstall', null);
        show(declined ? install.installState() : install.installState({ phase: 'failed', error }));
      }, 150);
    });
    installWin.loadURL(install.installPage(install.installState()));
  });
}

/** The first start from /Applications after "Install and open": eject the disk image the app was installed from. */
function ejectInstallImage() {
  if (!MAC) return;
  const vol = install.safeVolume(readPrefs().ejectAfterInstall);
  if (readPrefs().ejectAfterInstall !== undefined) setPref('ejectAfterInstall', null);
  if (!vol || !app.isInApplicationsFolder()) return;
  let tries = 0;
  // The app that ran from the image may still be quitting: try again a few times while the volume is there.
  const detach = () =>
    execFile('hdiutil', ['detach', vol], { timeout: 30_000 }, (err) => {
      if (err && ++tries < 6 && fs.existsSync(vol)) return setTimeout(detach, 1500);
      console.log('[install]', err ? `could not eject ${vol}: ${err.message}` : `ejected ${vol}`);
    });
  setTimeout(detach, 1000);
}

/**
 * The app's own service (localservice.cjs): launchd on the Mac, a child of the app on Linux (and from a disk image).
 * Started at app start, also on a Mac that shows a server (`shouldStart`): in the background, no window opens, so the
 * Mac's link to the server is up.
 */
function startLocalService() {
  if (local || !localService.shouldStart({ bundle: BUNDLE, selfService: SELF_SERVICE, beside: LOCAL_BESIDE, smoke: process.env.TASKDESK_SMOKE === '1' })) return;
  const serviceUrl = SELF_SERVICE ? URL : server.DEFAULT_URL;
  local = localService.start({
    bundle: BUNDLE,
    url: serviceUrl,
    version: app.getVersion(),
    home: os.homedir(),
    appPath: MAC ? path.resolve(process.execPath, '..', '..', '..') : null,
    uid: process.getuid?.(),
    deps: {
      spawn,
      execFile,
      log: (...a) => console.log('[service]', ...a),
      // Something already answers on that port (a Taskdesk of install.sh, a test instance): use it, start none (a
      // second one could not bind the port anyway).
      fetchOk: async (u) => {
        if (!verifyLocalOwner()) return false;
        const res = await fetch(`${u}/api/version`, { headers: { 'x-taskdesk': '1' }, signal: AbortSignal.timeout(1500), redirect: 'error' });
        const version = res.ok ? await res.json() : null;
        return version?.mode === 'mac' || version?.mode === 'server';
      },
      canReplace: async (u) => {
        try {
          const res = await fetch(`${u}/api/tasks?archived=none`, { headers: { 'x-taskdesk': '1' }, signal: AbortSignal.timeout(1500), redirect: 'error' });
          const tasks = res.ok ? await res.json() : null;
          return Array.isArray(tasks) && !tasks.some((t) => t.busy || t.status === 'working');
        } catch (err) {
          return err.cause?.code === 'ECONNREFUSED';
        }
      },
    },
  });
  console.log(`[service] the app's own service: ${local.mode}`);
}

app.whenReady().then(async () => {
  if (WEB_DIR) appPage.serve(protocol, WEB_DIR);
  // About Taskdesk: "Version 0.3.3 (build 195)", the version every platform shows (docs/RELEASING.md, "Version names").
  app.setAboutPanelOptions(appVersion.aboutOptions(appVersion.readShown(app)));
  void ownChannel.get();
  if (process.env.TASKDESK_UPDATE_TEST === '1') return;
  if (await offerInstall()) return;
  ejectInstallImage();
  startLocalService();
  startCuaOnMac();
  watchNetwork();
  keepServiceLoaded();
  setInterval(keepServiceLoaded, 60_000);
  setupArtifactSession();
  if (LINUX && SELF_SERVICE) session.defaultSession.webRequest.onBeforeRequest({ urls: [`${URL}/*`] }, (details, done) => done({ cancel: details.resourceType === 'mainFrame' && !verifyLocalOwner() }));
  menu();
  createWindow();
  keepDockIcon();
  setTimeout(createdNotice, 4000);
  // taskdesk:// links (invite links) open with this app on every platform (the Mac also needs its Info.plist entry,
  // install.sh; Linux the .desktop entry, linux.cjs). Windows: the registry entry names this executable, so it is set
  // again on every start (an update moves the app to a new folder).
  if ((MAC || WIN) && app.isPackaged && process.env.TASKDESK_SMOKE !== '1') {
    try {
      app.setAsDefaultProtocolClient('taskdesk');
    } catch (err) {
      console.log('[link]', err?.message || err);
    }
  }
  if (WIN) void openProtocol(linux.protocolUrl(process.argv));
  // TASKDESK_JOIN=<invite link> (a scripted install, the CI check): join at start without asking. In the environment,
  // never on the command line (ps shows that), and not passed on to what the app starts.
  const joinCode = process.env.TASKDESK_JOIN;
  delete process.env.TASKDESK_JOIN;
  if (joinCode) setTimeout(() => void joinServer(joinCode), 500);
  try {
    startComputer();
  } catch (err) {
    console.log('[computer]', err?.stack || err);
  }
  dict = dictation.setup({
    serviceUrl: URL,
    serviceHeaders: meshHeaders,
    getMainWindow: () => win,
    helperPath: path.join(__dirname, 'taskdesk-fn'),
    log: (...a) => {
      console.log('[dictation]', ...a);
      try {
        fs.appendFileSync(path.join(os.homedir(), '.taskdesk', 'dictation.log'), `${new Date().toISOString()} ${a.map(String).join(' ')}\n`);
      } catch {}
    },
    onChange: () => menu(),
  });
  menu();
  // An Update Now that rebuilt this app (it quit and opened again on the way): show the rest of its steps.
  if (MAC) {
    try {
      const age = Date.now() - fs.statSync(PROGRESS_FILE).mtimeMs;
      const p = age < 5 * 60_000 ? readMacProgress(0) : null;
      if (p && !UPDATE_ENDS.includes(p.phase)) {
        updProgress = { ...p, at: Date.now() };
        watchMacUpdate(Date.now() - age - 1000);
      }
    } catch {}
  }
  // Mac: the app starts at login once the welcome tour said so (startAtLogin below): adding the login item makes macOS
  // show "Login Item Added" / "App Background Activity" at once, and the tour explains it on the screen before. An app
  // that already has the item keeps it; nothing to do here.
  // Windows: the installed app starts at sign-in, like the Mac app from /Applications. Through Update.exe, whose path
  // stays when an update moves the app to a new app-<version> folder; a portable copy (the zip) starts itself. Written
  // only when it is missing or out of date, and an entry the person turned off in Task Manager stays off (startupItem).
  if (WIN && app.isPackaged && process.env.TASKDESK_SMOKE !== '1') {
    const viaSquirrel = fs.existsSync(updater.updateExe());
    const item = viaSquirrel ? updater.loginItem(true) : { openAtLogin: true };
    const now = app.getLoginItemSettings(viaSquirrel ? { path: item.path, args: item.args } : {});
    const set = updater.startupItem(item, now, WIN_ID.appId);
    if (set) app.setLoginItemSettings(set);
  }
  if ((WIN || (MAC && BUNDLE)) && process.env.TASKDESK_SMOKE !== '1') {
    upd = updater.setup({
      app,
      autoUpdater,
      net,
      mac: MAC,
      beforeInstall: () => quitGuard.begin('install the update'),
      installFailed: () => quitGuard.cancel('the install failed'),
      log: (...a) => console.log('[update]', ...a),
      onChange: (s, v) => {
        menu();
        windowsUpdateState(s, v);
        win?.webContents.send('update:app-state', appUpdateState());
      },
      onProgress: ({ received, total }) => {
        if (updManual) sendUpdate({ where: 'windows', phase: 'downloading', version: upd?.shown?.() || upd?.version() || undefined, received, total });
      },
    });
    menu();
    if (MAC && BUNDLE) watchUpdateRequests();
    // Started by TaskdeskSetup.exe over an installed Taskdesk (see second-instance above).
    if (updater.wantsUpdateNow(process.argv)) updateNow();
  }
  // Linux: start at sign-in and (AppImage) the menu entry with the taskdesk:// handler; the AppImage updates itself,
  // a .deb/.rpm hears of a new version (updater.setupLinux).
  if (LINUX && process.env.TASKDESK_SMOKE !== '1') {
    linux.integrate({ kind: LINUX_KIND, env: { ...process.env, APPIMAGE }, icon: path.join(__dirname, '..', 'assets', 'Taskdesk.png'), log: (...a) => console.log('[desktop]', ...a) });
    upd = updater.setupLinux({
      app,
      net,
      shell,
      kind: LINUX_KIND,
      appImage: APPIMAGE,
      restart: () => restart(), // Update Now: the waiter starts the new AppImage (linux.cjs restartApp)
      log: (...a) => console.log('[update]', ...a),
      onChange: (s, v) => {
        menu();
        windowsUpdateState(s, v);
        win?.webContents.send('update:app-state', appUpdateState());
      },
      onProgress: ({ received, total }) => {
        if (updManual) sendUpdate({ where: 'windows', phase: 'downloading', version: upd?.shown?.() || upd?.version() || undefined, received, total });
      },
      notify: (version, page) => {
        if (!Notification.isSupported()) return;
        // The package carries our repository (scripts/desktop-linux.mjs): the system's updates bring the new version.
        const cmd = LINUX_KIND === 'rpm' ? 'sudo dnf upgrade' : 'sudo apt update && sudo apt upgrade';
        const n = new Notification({ title: L('Taskdesk {version} is out', { version }), body: L("Your system's updates install it ({command}). Click for the release notes.", { command: cmd }) });
        n.on('click', () => void shell.openExternal(page));
        n.show();
      },
    });
    menu();
    openProtocol(linux.protocolUrl(process.argv));
  }
});
app.on('before-quit', () => (quitGuard.begin('quit'), stopOauthWait(), dict?.quit(), cua?.stop(), computer?.stop(), stopMesh(), killWatchers(), local?.stop(), allowProc?.kill('SIGTERM')));
// app.exit() (a restart on the Mac and Windows: a join, a server switch, a new port; Linux's fallback) skips before-quit: the helper gets its SIGTERM here, so
// it never outlives the app holding its port and node (the app that starts again needs both).
process.on('exit', () => {
  quitGuard.begin('exit');
  try {
    meshNode?.child.kill('SIGTERM');
  } catch {}
  killWatchers(); // the other servers' background nodes (watch.cjs) too
  local?.stop(); // a child service ends with the app (launchd's job keeps running)
  try {
    allowProc?.kill('SIGTERM'); // the drag helper's panel goes with the app, also on app.exit() (restart, join)
  } catch {}
});
// The GPU process restarted (sleep, display change): the window repaints, else it can stay white.
app.on('child-process-gone', (_e, details) => {
  if (details.type === 'GPU') setTimeout(() => win?.webContents.invalidate(), 500);
});
app.whenReady().then(() =>
  powerMonitor.on('resume', () =>
    setTimeout(() => {
      win?.webContents.invalidate();
      retryNow(); // back from sleep while waiting: try at once, not after the backoff
      computer?.retryNow();
      for (const slot of watchers.values()) slot.watcher?.poke();
      void recoverMesh('wake');
      void recoverWatchers('wake');
    }, 1000),
  ),
);
app.on('activate', () => {
  if (lifecycle.onReopen({ ready: app.isReady(), hasWindow: !!win, blocked: !!installWin, quitting: quitting() }) === 'create') createWindow();
});
// Every window closed (with the dictation overlay this only comes after it closed too): the same rule as the main
// window's close; the Mac's "Install Taskdesk" window closed before any main window still quits, as before. Without
// this listener Electron would quit on the Mac as well, against its Dock behaviour.
app.on('window-all-closed', () => {
  if (lifecycle.afterAllClosed({ platform: process.platform, quitting: quitting(), hadMain: mainOpened }) === 'quit') app.quit();
});
