// Server mode: the server browser. One Chrome per profile (saved in $TASKDESK_DATA/browser/profiles/<name>), always up while
// the service runs, restarted when it crashes. Chrome has no debugging port: it talks over --remote-debugging-pipe to this
// service, which shares that one connection (cdpmux.ts) between
//   - agents: chrome-devtools-mcp attaches through a loopback-only endpoint with a random token in the path
//     (ws://127.0.0.1:<random port>/devtools/browser/<token>; Host checked, no Origin allowed) and a 0600 Unix socket;
//   - the live view in the web UI (WebSocket /browser/<profile> on the service's own port, behind the Host/Origin checks
//     and a one-time ticket from the API), where the person clicks, types, pastes keys and signs in;
//   - "Send login to server": cookies and local storage of one site from the Mac's Taskdesk Chrome profile.
// Optional: the Mac's Taskdesk Chrome profile, when the person shares it over an SSH reverse tunnel to a Unix socket
// (macbrowser.ts starts it on the Mac). Agents reach it as `browser_mac` through the same loopback endpoint.
// Nothing here logs typed text, pasted keys, cookie values or storage values.
import { hide, suggestFor } from './browserhistory.ts';
import { MacTunnelGuard, macAgentFilter } from './macrules.ts';
import { attachBridgeClient, bridgeFill, bridgeTaskSig, bridgeTaskTab, chromeBridgeOnline, onChromeBridgeChange, verifyBridgeTaskSig } from './chromebridge.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { CdpCaller, CdpMux, PipeTransport, SocketTransport, webUrl, type MuxClient } from './cdpmux.ts';
import { blockedSite, cookiesForSite, normSite, siteOf, storageForSite, type Cookie, type StorageEntry } from './sitefilter.ts';
import { isMultiplayer, listPeople, type Person, type PersonId } from './people.ts';
import type { Ctx } from './ctx.ts';
import { LiveVideo, NotCapturable, liveVideoArgs } from './livevideo.ts';
import { ChallengeWatcher, isCloudflareCookie } from './cfsolve.ts';
import { pinBox, pinValue } from '../web/pin.ts';
import { blankTab, tabForUrl } from '../web/tabpick.ts';
import { keepTabs, maxTabs, openerTask, TabActivity, TAB_SWEEP_MS, type TabTaskKind, taskKindOf, watchTabs } from './browsertabs.ts';
import { getTask, onChange, openSignInCards } from './store.ts';
import { openApprovalTaskIds } from './taskapprovals.ts';
import { startDisplay, xvfbBin } from './xdisplay.ts';
import { hostSocket } from './browserhost.ts';
import { RealInput } from './realinput.ts';
import { applyWebRtcPolicy, browserExits, browserNetworkArgs, browserTimeZone, carefulSites, loadSiteRoutes, localProxyPort, proxyConfig, saveSiteRoute, setLocalProxyPort, siteOfUrl } from './browsernet.ts';
import { SiteProxy } from './browserproxy.ts';
import { Pacer, pacedMethod } from './careful.ts';
import { noteRouteChoice, seedHomeIp } from './homeip.ts';
import { hardSiteHint } from './hardsites.ts';
import { blockOfTitle, endTrials, siteBlocked } from './siteblock.ts';
import { type Download, SEND_MAX, watchDownloads } from './browserdownloads.ts';
import { freezeIdleMs, TabFreezer } from './tabfreeze.ts';
import { PasskeyRelay } from './passkeyrelay.ts';
import { UaPersona } from './uapersona.ts';
import { macConnected, macPasskeys, passkeyOnMac } from './macchannel.ts';
import { type FillRequest, type FillResult, fillTab, pickTab } from './loginfill.ts';
import { type CardRequest, type CardResult, fillCardTab } from './cardfill.ts';
import { CARD_COOLDOWN_MS, CARD_HOLD_MS, cardHolds, droppedSites, loadSensitive, planWipe, SiteTrail, saveSensitive, sensitiveSiteOfUrl, storageHostsOnDisk, STORAGE_TYPES, wipeLog, wipeOffline, type WipeReason } from './sensitive.ts';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA_DIR = process.env.TASKDESK_DATA ?? path.join(os.homedir(), '.taskdesk');

// ---------------------------------------------------------------------------------------------------------------
// Chrome

/**
 * Google Chrome stable first, then Chromium, then Playwright's Chromium (arm64 has no Google Chrome for Linux).
 * Chrome on purpose: the server browser is driven over the Chrome DevTools Protocol (cdpmux.ts), which only
 * Chromium-based browsers speak. It is the agents' browser, never what opens a link for the person.
 */
export function findChrome(home = os.homedir()): string | null {
  const env = process.env.TASKDESK_BROWSER_BIN;
  if (env) return fs.existsSync(env) ? env : null;
  for (const p of ['/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/opt/google/chrome/chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (fs.existsSync(p)) return p;
  }
  const pw = [path.join(home, '.cache/ms-playwright'), path.join(home, 'Library/Caches/ms-playwright')];
  for (const base of pw) {
    let dirs: string[] = [];
    try {
      dirs = fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
    } catch {
      continue;
    }
    for (const d of dirs) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-linux-arm64/chrome', 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium']) {
        const p = path.join(base, d, sub);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return null;
}

/** "Google Chrome 142.0.7444.59" → 142. Null when the binary does not answer. */
export function chromeMajor(bin: string): number | null {
  try {
    const out = execFileSync(bin, ['--version'], { encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'ignore'] });
    const m = /(\d+)\.\d+\.\d+\.\d+/.exec(out);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

/** The system the server browser shows itself as: linux (the real one) or mac (TASKDESK_BROWSER_OS=mac, uapersona.ts). */
export const browserOs = (env: NodeJS.ProcessEnv = process.env): 'mac' | 'linux' => (/^(mac|macos|darwin)$/i.test(env.TASKDESK_BROWSER_OS?.trim() ?? '') ? 'mac' : 'linux');

/** The user agent of a normal desktop Chrome (headless Chrome says "HeadlessChrome", which many sign-ins refuse). */
export const desktopUA = (major: number, os: 'mac' | 'linux' = browserOs()) =>
  os === 'mac'
    ? `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`
    : `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;

export type BrowserOpts = {
  name: string;
  dir: string;
  bin: string;
  headless?: boolean;
  /** X display for a Chrome with a window (xdisplay.ts) */
  display?: string;
  sandbox?: boolean;
  extraArgs?: string[];
  onLog?: (line: string) => void;
  /** The browser host's socket (browserhost.ts): Chrome then runs in taskdesk-browser.service and outlives a restart of
   * this service. `xvfb`: the host gives it a window on its own virtual screen. */
  host?: string;
  xvfb?: string | null;
};
export type BrowserState = 'starting' | 'running' | 'stopped' | 'failed';

/** One Chrome with one profile, over the pipe, restarted when it exits. */
export class ServerBrowser {
  mux: CdpMux | null = null;
  proc: ChildProcess | null = null;
  state: BrowserState = 'stopped';
  error: string | null = null;
  startedAt = 0;
  restarts = 0;
  private stopping = false;
  private stderrTail: string[] = [];
  private waiters: ((m: CdpMux | null) => void)[] = [];
  private onMux: ((m: CdpMux) => void)[] = [];
  readonly version: number | null;
  /** The browser host's X display for this Chrome (null: headless or no host). */
  hostDisplay: string | null = null;
  readonly opts: BrowserOpts;

  constructor(opts: BrowserOpts) {
    this.opts = opts;
    this.version = chromeMajor(opts.bin);
  }

  /** Called each time a new Chrome is up (live view and agent endpoints re-attach). */
  onStart(fn: (m: CdpMux) => void) {
    this.onMux.push(fn);
  }

  args(): string[] {
    const o = this.opts;
    return [
      '--remote-debugging-pipe',
      `--user-data-dir=${o.dir}`,
      // A real window (xdisplay.ts): like headless, no scrollbars and no throttled background tabs (agents work in them).
      ...(o.headless === false
        ? ['--hide-scrollbars', '--disable-infobars', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']
        : ['--headless=new']),
      '--window-size=1280,800',
      '--no-first-run',
      '--no-default-browser-check',
      '--password-store=basic',
      '--disable-dev-shm-usage',
      '--disable-background-networking',
      '--disable-sync',
      '--metrics-recording-only',
      '--hide-crash-restore-bubble',
      // A scroll step moves its whole distance at once: with the animation a step that came during it started from
      // where the animation was, so a phone's pan lost a third of its way (and viewers see frames, not the animation).
      '--disable-smooth-scrolling',
      // navigator.webdriver stays false, as in a normal Chrome (bot checks look at it).
      '--disable-blink-features=AutomationControlled',
      // Lets Taskdesk load its live video extension over the pipe (livevideo.ts; Chrome ignores --load-extension).
      // Agents cannot use it: cdpmux.ts refuses Extensions.* from them.
      '--enable-unsafe-extension-debugging',
      // The live view's video: Taskdesk's own extension may capture the viewed tab without a click (livevideo.ts).
      ...liveVideoArgs(),
      ...(this.version ? [`--user-agent=${desktopUA(this.version)}`] : []),
      // Where the browser appears to be: a proxy (VPN exit), language (browsernet.ts).
      ...browserNetworkArgs(),
      ...(o.sandbox === false ? ['--no-sandbox'] : []),
      ...(o.extraArgs ?? []),
      'about:blank',
    ];
  }

  start(): Promise<CdpMux | null> {
    if (this.state === 'running' && this.mux && !this.mux.dead) return Promise.resolve(this.mux);
    const p = new Promise<CdpMux | null>((r) => this.waiters.push(r));
    if (this.state === 'starting') return p;
    this.stopping = false;
    this.state = 'starting';
    // Before Chrome reads the profile (a Chrome the host already runs keeps its own value until it restarts).
    try {
      applyWebRtcPolicy(this.opts.dir);
    } catch (e) {
      console.warn(`[browser] ${this.opts.name}: WebRTC policy not set: ${(e as Error).message}`);
    }
    if (this.opts.host) {
      this.startViaHost(this.opts.host);
      return p;
    }
    fs.mkdirSync(this.opts.dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(this.opts.dir, 0o700);
    // A Chrome that died hard leaves its singleton lock; a second start would refuse the profile.
    for (const f of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) fs.rmSync(path.join(this.opts.dir, f), { force: true });
    const env = this.opts.display ? { ...browserEnv(), DISPLAY: this.opts.display } : browserEnv();
    const proc = spawn(this.opts.bin, this.args(), { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], env });
    this.proc = proc;
    this.startedAt = Date.now();
    this.stderrTail = [];
    proc.stderr?.on('error', () => {});
    proc.stderr?.on('data', (d: Buffer) => {
      for (const line of d.toString('utf8').split('\n')) {
        if (!line.trim()) continue;
        this.stderrTail.push(line.slice(0, 300));
        if (this.stderrTail.length > 20) this.stderrTail.shift();
      }
    });
    const transport = new PipeTransport(proc.stdio[3] as NodeJS.WritableStream, proc.stdio[4] as NodeJS.ReadableStream);
    const mux = new CdpMux(transport);
    mux.stageDir = uploadRoot;
    this.mux = mux;
    mux.on('agentTouch', (targetId: string) => touchedBy(this.opts.name, targetId));
    const settle = (m: CdpMux | null) => {
      for (const w of this.waiters.splice(0)) w(m);
    };
    // Up when the browser answers.
    const probe = setTimeout(() => {
      if (this.state === 'starting') {
        this.error = `Chrome did not answer: ${this.stderrTail.slice(-3).join(' | ') || 'no output'}`;
        try {
          proc.kill('SIGKILL');
        } catch {}
      }
    }, 30_000);
    void mux
      .caller()
      .then(async ({ client, cdp }) => {
        await cdp.call('Browser.getVersion');
        client.close();
        clearTimeout(probe);
        if (this.mux !== mux) return;
        this.state = 'running';
        this.error = null;
        for (const fn of this.onMux) fn(mux);
        settle(mux);
      })
      .catch(() => {});
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      clearTimeout(probe);
      mux.shutdown('the browser exited');
      if (this.proc !== proc) return;
      this.proc = null;
      const quick = Date.now() - this.startedAt < 10_000;
      if (this.stopping) {
        this.state = 'stopped';
        settle(null);
        return;
      }
      this.state = 'failed';
      this.error ??= `Chrome exited (${signal ?? code})${quick ? `: ${this.stderrTail.slice(-3).join(' | ') || 'no output'}` : ''}`;
      this.opts.onLog?.(`[browser ${this.opts.name}] ${this.error}`);
      settle(null);
      // Back after a pause that grows while it keeps failing at once.
      this.restarts++;
      const wait = quick ? Math.min(60_000, 2_000 * 2 ** Math.min(this.restarts, 5)) : 2_000;
      setTimeout(() => {
        if (!this.stopping && this.state === 'failed') {
          this.error = null;
          void this.start();
        }
      }, wait).unref();
    };
    proc.on('exit', onExit);
    // The binary is missing or cannot run (Chrome mid-upgrade): without a listener that 'error' ends the service, and
    // a spawn that failed never emits 'exit', so it is handled as a quick exit (failed, retried later).
    proc.on('error', (e) => {
      this.error ??= `Chrome did not start: ${e.message}`;
      if (proc.pid === undefined) onExit(null, null);
    });
    return p;
  }

  /** True when the last start found a Chrome that was already running (the host kept it through a restart). */
  adopted = false;
  private hostSock: net.Socket | null = null;

  /** Chrome through the browser host: it keeps running when this service restarts (browserhost.ts). */
  private startViaHost(sockPath: string) {
    const o = this.opts;
    const settle = (m: CdpMux | null) => {
      for (const w of this.waiters.splice(0)) w(m);
    };
    const failed = (error: string, quick: boolean) => {
      if (this.stopping) {
        this.state = 'stopped';
        settle(null);
        return;
      }
      this.state = 'failed';
      this.error ??= error;
      this.opts.onLog?.(`[browser ${o.name}] ${this.error}`);
      settle(null);
      this.restarts++;
      const wait = quick ? Math.min(60_000, 2_000 * 2 ** Math.min(this.restarts, 5)) : 2_000;
      setTimeout(() => {
        if (!this.stopping && this.state === 'failed') {
          this.error = null;
          void this.start();
        }
      }, wait).unref();
    };
    const env = browserEnv() as Record<string, string>;
    const sock = net.connect(sockPath);
    this.hostSock = sock;
    this.startedAt = Date.now();
    let head = Buffer.alloc(0);
    let mux: CdpMux | null = null;
    const probe = setTimeout(() => {
      if (this.state === 'starting') {
        this.error = 'Chrome did not answer (browser host)';
        sock.destroy();
      }
    }, 30_000);
    sock.on('error', (e) => {
      this.error ??= `browser host: ${e.message}`;
    });
    sock.on('close', () => {
      clearTimeout(probe);
      if (this.hostSock === sock) this.hostSock = null;
      if (mux) mux.shutdown('the browser exited');
      else if (this.state === 'starting') failed(this.error ?? 'the browser host closed the connection', true);
    });
    const onHead = (d: Buffer) => {
      head = Buffer.concat([head, d]);
      const nl = head.indexOf(10);
      if (nl < 0) return;
      sock.off('data', onHead);
      let r: { ok?: boolean; error?: string; adopted?: boolean; proxyArgs?: string[]; display?: string | null; lastExit?: { code: number | null; signal: string | null; stderr?: string[] } | null };
      try {
        r = JSON.parse(head.subarray(0, nl).toString('utf8'));
      } catch {
        r = { ok: false, error: 'bad answer from the browser host' };
      }
      if (!r.ok) {
        const tail = r.lastExit?.stderr?.slice(-3).join(' | ');
        this.error = `${r.error ?? 'the browser host refused'}${tail ? `: ${tail}` : ''}`;
        sock.destroy();
        return;
      }
      this.adopted = !!r.adopted;
      // A Chrome the host kept from before with other proxy flags (the PAC of an older version, another proxy port)
      // would never see a route change: it starts again once with this version's flags (its tabs come back).
      const want = this.args().filter((a) => a.startsWith('--proxy-'));
      const stale = r.adopted && Array.isArray(r.proxyArgs) && JSON.stringify(r.proxyArgs) !== JSON.stringify(want);
      const transport = new SocketTransport(sock, head.subarray(nl + 1));
      const m = new CdpMux(transport);
      m.stageDir = uploadRoot;
      mux = m;
      this.mux = m;
      m.on('agentTouch', (targetId: string) => touchedBy(o.name, targetId));
      void m
        .caller()
        .then(async ({ client, cdp }) => {
          await cdp.call('Browser.getVersion');
          client.close();
          clearTimeout(probe);
          if (this.mux !== m) return;
          this.state = 'running';
          this.error = null;
          this.hostDisplay = r.display ?? null;
          o.onLog?.(`[browser ${o.name}] ${this.adopted ? 'reconnected to the running Chrome (kept through the restart)' : `Chrome started by the browser host${r.display ? ` on ${r.display}` : ''}`}`);
          for (const fn of this.onMux) fn(m);
          settle(m);
          if (stale) {
            o.onLog?.(`[browser ${o.name}] the running Chrome has old proxy flags: starting it again with the local proxy`);
            void this.restartChrome();
          }
        })
        .catch(() => {});
      // The connection ends: Chrome exited (the host closes it then), or the host went away.
      transport.on('close', () => {
        if (this.mux !== m) return;
        const quick = Date.now() - this.startedAt < 10_000;
        failed(`Chrome exited or the browser host went away${quick ? ' right after the start' : ''}`, quick);
      });
    };
    sock.on('data', onHead);
    sock.on('connect', () => {
      sock.write(JSON.stringify({ op: 'ensure', name: o.name, bin: o.bin, dir: o.dir, args: this.args(), env, xvfb: o.xvfb ?? null }) + '\n');
    });
  }

  async stop() {
    this.stopping = true;
    if (this.opts.host) {
      // Chrome stays in the browser host: only this service's connection ends (its sessions are detached there).
      this.hostSock?.end();
      this.hostSock = null;
      this.state = 'stopped';
      return;
    }
    const proc = this.proc;
    if (!proc) return;
    if (proc.exitCode !== null || proc.signalCode !== null) return;
    const exited = new Promise<void>((r) => proc.once('exit', () => r()));
    // Browser.close shuts Chrome down like quitting it: cookies and local storage are written to the profile first
    // (a sign-in made a second ago must survive a service restart). SIGTERM, then SIGKILL, only if that hangs.
    const mux = this.mux;
    if (mux && !mux.dead) {
      try {
        const c = await mux.caller();
        void c.cdp.call('Browser.close').catch(() => {});
        let t: NodeJS.Timeout | undefined;
        await Promise.race([exited, new Promise((r) => (t = setTimeout(r, 5_000)))]);
        clearTimeout(t);
      } catch {}
    }
    if (proc.exitCode !== null || proc.signalCode !== null) return;
    await new Promise<void>((r) => {
      const t = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {}
        r();
      }, 5_000);
      proc.once('exit', () => {
        clearTimeout(t);
        r();
      });
      try {
        proc.kill('SIGTERM');
      } catch {
        r();
      }
    });
  }

  /** Chrome again with fresh flags (a new route): it stops and starts again; its tabs come back (browsertabs.ts). */
  async restartChrome(): Promise<void> {
    const host = this.opts.host;
    if (host) {
      // The host stops its Chrome; our connection to it closes and start() comes back with the new flags.
      await new Promise<void>((resolve) => {
        const sock = net.connect(host);
        sock.on('connect', () => sock.write(JSON.stringify({ op: 'stop', name: this.opts.name }) + '\n'));
        sock.on('data', () => sock.end());
        sock.on('close', () => resolve());
        sock.on('error', () => resolve());
      });
      return;
    }
    await this.stop();
    this.stopping = false;
    await this.start();
  }

  stderr() {
    return [...this.stderrTail];
  }
}

/** The browser gets a plain environment: no Claude tokens, provider keys or TASKDESK_SECRET_* values. */
/** xdotool is installed (real mouse input, realinput.ts). */
function hasXdotool(): boolean {
  return (process.env.PATH ?? '/usr/bin:/bin').split(':').some((d) => d && fs.existsSync(path.join(d, 'xdotool')));
}

function browserEnv(): NodeJS.ProcessEnv {
  const keep = ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TZ', 'XDG_RUNTIME_DIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'FONTCONFIG_PATH', 'TMPDIR'];
  const env: NodeJS.ProcessEnv = {};
  for (const k of keep) if (process.env[k]) env[k] = process.env[k];
  // The browser's own time zone, to match its proxy's country (browsernet.ts).
  const tz = browserTimeZone();
  if (tz) env.TZ = tz;
  return env;
}

// ---------------------------------------------------------------------------------------------------------------
// Agent endpoint: chrome-devtools-mcp connects here (loopback with a token, or the 0600 Unix socket).

type Endpoint = { port: number; token: string; socket: string; servers: (http.Server | net.Server)[] };

/** Pipes a WebSocket to a mux client (kind agent): one client per connection, closed with it. */
function attachAgent(ws: WebSocket, getMux: () => CdpMux | null) {
  const mux = getMux();
  if (!mux || mux.dead) return ws.close(1013, 'browser not running');
  const early: string[] = [];
  let client: MuxClient | null = null;
  ws.on('message', (d) => (client ? client.send(d.toString()) : early.push(d.toString())));
  ws.on('close', () => client?.close());
  ws.on('error', () => client?.close());
  mux
    .addClient('agent', (m) => ws.readyState === WebSocket.OPEN && ws.send(m))
    .then((c) => {
      client = c;
      c.on('close', () => ws.readyState === WebSocket.OPEN && ws.close(1001, 'browser closed'));
      if (ws.readyState !== WebSocket.OPEN) return c.close();
      for (const t of early.splice(0)) c.send(t);
    })
    .catch(() => ws.close(1011, 'browser not running'));
}

/** Pipes a WebSocket to the Mac's Chrome over the tunnel's Unix socket (a real DevTools endpoint: one connection each). */
/** Agents' plain DevTools pipes to the shared Taskdesk Chrome profile (the tunnel), and whose they are. Nothing on them
 *  is scrubbed, so they end when that person's Chrome extension connects: login fills go through the extension then
 *  (chromebridge.ts), and an older pipe must not see the values. */
const tunnelAgents = new Map<WebSocket, string>();
onChromeBridgeChange((person) => {
  if (!chromeBridgeOnline(person).online) return;
  for (const [ws, who] of tunnelAgents) if (who === (person ?? '')) ws.close(1012, 'Chrome connected with the extension: connect again');
});

async function attachMac(ws: WebSocket, sock: string, person: PersonId | null = null) {
  tunnelAgents.set(ws, person ?? '');
  ws.on('close', () => tunnelAgents.delete(ws));
  // Listen before the first await: a client sends right after connecting, and a message without a listener is lost.
  let up: WebSocket | null = null;
  const early: string[] = [];
  // The agents' rules on the person's Chrome (macrules.ts): no file:, chrome: or extension pages, no local files, no
  // download folder, never its window to the front, and never a session on an extension's worker or page (a password
  // manager's, Taskdesk's own: MacTunnelGuard). A second connection of the tunnel's own (`watch`, target discovery)
  // knows every target's url; an attach waits for its answer, so the messages go in order, each after the one before.
  const guard = new MacTunnelGuard();
  let watch: CdpCaller | null = null;
  let order: Promise<void> = Promise.resolve();
  const toAgent = (t: string) => ws.readyState === WebSocket.OPEN && ws.send(t);
  const send = (t: string) => {
    if (up?.readyState === WebSocket.OPEN) up.send(t);
    else early.push(t);
  };
  let readyOk: () => void = () => {};
  let readyFail: (e: Error) => void = () => {};
  const ready = new Promise<void>((r, j) => ((readyOk = r), (readyFail = j)));
  ready.catch(() => {});
  ws.on('message', (d) => {
    const raw = d.toString();
    order = order
      .then(async () => {
        const f = macAgentFilter(raw);
        if (f.reply) return void toAgent(f.reply);
        if (f.forward === undefined) return;
        const g = guard.fromAgent(f.forward);
        if (g.reply) return void toAgent(g.reply);
        if (g.check === undefined) return send(g.forward!);
        await ready;
        const info = await watch!.call<{ targetInfo: { url: string } }>('Target.getTargetInfo', { targetId: g.check }).catch(() => null);
        if (info) guard.urls.set(g.check, info.targetInfo.url);
        const c = guard.checked(g.forward!, info ? info.targetInfo.url : null);
        if (c.reply) toAgent(c.reply);
        else send(c.forward!);
      })
      .catch(() => ws.close(1011, 'Mac browser check failed'));
  });
  ws.on('error', () => {
    ws.terminate();
    up?.terminate();
  });
  try {
    const info = await macVersion(sock);
    if (ws.readyState !== WebSocket.OPEN) return;
    const u = new URL(info.webSocketDebuggerUrl);
    const open = () => new WebSocket(`ws+unix://${sock}:${u.pathname}`, { headers: { host: '127.0.0.1' }, maxPayload: 256 * 1024 * 1024 });
    // The watcher first: no agent message reaches Chrome before the tunnel knows the targets.
    const w = open();
    const caller = new CdpCaller((t) => w.send(t));
    w.on('message', (d) => {
      const t = d.toString();
      caller.receive(t);
      for (const detach of guard.fromWatch(t)) send(detach);
    });
    await new Promise<void>((r, j) => (w.once('open', r), w.once('error', j)));
    await caller.call('Target.setDiscoverTargets', { discover: true });
    watch = caller;
    readyOk();
    up = open();
    up.on('open', () => {
      for (const d of early.splice(0)) up!.send(d);
    });
    up.on('message', (d) => {
      const t = d.toString();
      const r = guard.fromChrome(t);
      if (r.detach) up!.send(r.detach);
      if (r.pass) toAgent(t);
    });
    const end = () => {
      if (ws.readyState === WebSocket.OPEN) ws.close(1001, 'Mac browser gone');
      for (const s of [up, w]) if (s && (s.readyState === WebSocket.OPEN || s.readyState === WebSocket.CONNECTING)) s.terminate();
    };
    up.on('close', end);
    up.on('error', end);
    w.on('close', end);
    w.on('error', end);
    ws.on('close', end);
  } catch (e) {
    readyFail(e as Error);
    ws.close(1013, 'Mac browser offline');
  }
}

/** /json/version of the Mac's Chrome over the tunnel socket. */
export async function macVersion(sock: string, timeoutMs = 3_000): Promise<{ Browser: string; webSocketDebuggerUrl: string }> {
  const j = await macJson<{ Browser: string; webSocketDebuggerUrl: string }>(sock, '/json/version', timeoutMs);
  if (typeof j?.webSocketDebuggerUrl !== 'string') throw new Error('no endpoint');
  return j;
}

/** One of Chrome's /json pages of the Mac's Chrome over the tunnel socket. */
function macJson<T>(sock: string, page: string, timeoutMs = 3_000): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(sock)) return reject(new Error('no tunnel'));
    const req = http.get({ socketPath: sock, path: page, headers: { host: '127.0.0.1' }, timeout: timeoutMs }, (res) => {
      let s = '';
      res.on('data', (d) => (s += d));
      res.on('end', () => {
        try {
          resolve(JSON.parse(s) as T);
        } catch (e) {
          reject(e as Error);
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

/** Starts the agent endpoint of one profile. Paths: /devtools/browser/<token> (this profile), /mac/<token> (the person's Chrome). */
export async function startEndpoint(name: string, getMux: () => CdpMux | null, dir: string, macSock: string | null, person?: PersonId | null): Promise<Endpoint> {
  const token = crypto.randomBytes(24).toString('hex');
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 * 1024 });
  const handler = (viaSocket: boolean, port: () => number) => (req: http.IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => {
    let u: URL;
    try {
      u = new URL(req.url ?? '/', 'http://x');
    } catch {
      return socket.destroy(); // not a valid request line (`GET //a:b`): new URL throws
    }
    const host = (req.headers.host ?? '').toLowerCase();
    // Loopback only: Host must be this endpoint (DNS rebinding), and no browser page may connect (no Origin).
    const hostOk = viaSocket || host === `127.0.0.1:${port()}` || host === `localhost:${port()}`;
    if (!hostOk || req.headers.origin) return socket.destroy();
    const parts = u.pathname.split('/').filter(Boolean);
    const tokenOk = (t: string | undefined) => viaSocket || (!!t && t.length === token.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(token)));
    if (parts[0] === 'devtools' && parts[1] === 'browser' && tokenOk(parts[2])) {
      wss.handleUpgrade(req, socket, head, (ws) => attachAgent(ws, getMux));
    } else if (parts[0] === 'mac' && (macSock || person !== undefined) && tokenOk(parts[1])) {
      const taskId = u.searchParams.get('task') ?? undefined;
      const label = u.searchParams.get('label') ?? undefined;
      // A task's connection proves its task with the service's signature (macTaskConfigFile): the tabs shared with a
      // task reach only that task, never an agent that names another task.
      if (taskId !== undefined && !verifyBridgeTaskSig(person ?? null, taskId, u.searchParams.get('sig') ?? '')) return socket.destroy();
      wss.handleUpgrade(req, socket, head, (ws) => {
        if (person !== undefined && chromeBridgeOnline(person).online) {
          attachBridgeClient(person, ws, { taskId, label });
        } else if (macSock) {
          void attachMac(ws, macSock, person ?? null);
        } else {
          ws.close(1013, 'Mac browser offline');
        }
      });
    } else socket.destroy();
  };
  const refuse = (_req: http.IncomingMessage, res: http.ServerResponse) => {
    res.writeHead(404).end();
  };
  const tcp = http.createServer(refuse);
  let port = 0;
  tcp.on('upgrade', handler(false, () => port));
  await new Promise<void>((r) => tcp.listen(0, '127.0.0.1', r));
  port = (tcp.address() as net.AddressInfo).port;
  const sockPath = path.join(dir, `${name}.sock`);
  fs.rmSync(sockPath, { force: true });
  const unix = http.createServer(refuse);
  unix.on('upgrade', handler(true, () => port));
  // The socket is a convenience for tools on this machine; a path that is too long (or any error) only drops it.
  const old = process.umask(0o177);
  const listening = await new Promise<boolean>((r) => {
    unix.once('error', (e) => {
      console.error(`[browser ${name}] no agent socket at ${sockPath}: ${e.message}`);
      r(false);
    });
    unix.listen(sockPath, () => r(true));
  }).finally(() => process.umask(old));
  if (listening) fs.chmodSync(sockPath, 0o600);
  return { port, token, socket: listening ? sockPath : '', servers: listening ? [tcp, unix] : [tcp] };
}

// ---------------------------------------------------------------------------------------------------------------
// Live view: CDP screencast to the web UI, input back. One shared view per profile; every viewer sees the same tab.

type Tab = { id: string; url: string; title: string };
type Viewer = {
  ws: WebSocket;
  /** The pointer shape last sent (like Chrome: a hand over links, a text cursor in fields). */
  cursor?: string;
  cursorAt?: number;
  /** Connected but hidden (the app preloads the view, or keeps it after closing): no pictures, no Fit. */
  parked?: boolean;
  fit: { w: number; h: number; dpr: number; mobile: boolean } | null;
  /** The picture area on the viewer's screen (CSS px and pixel ratio), so frames are no larger than shown. */
  size?: { w: number; h: number; dpr: number; zoom?: number } | null;
  /** Video (WebRTC): this viewer's peer connection id, and whether its video plays (then frames carry only the size). */
  vid?: string;
  videoOn?: boolean;
  /** The picture width this viewer has now, and of its waiting frame: its taps are in these units. */
  picW?: number;
  pendingW?: number;
  metaKey?: string;
  /** Files this viewer is sending for the page's file chooser (id → temp file path and bytes so far). */
  uploads?: Map<string, { path: string; bytes: number }>;
  /** The viewer wants to know when a tap focuses a text field ({t:'focus'}): the iPhone app opens its keyboard then. */
  focus?: boolean;
  /** The newest frame not sent yet: a slow link gets the latest picture, never a backlog. */
  pending?: string | null;
  /** The viewer confirms each frame it got ({t:'ack'}); then at most FRAMES_IN_FLIGHT are on their way. */
  acks?: boolean;
  inflight?: number;
};
/** Frames on their way to a viewer that confirms them: the link's buffers (tailscale, TCP) never fill with old pictures. */
const FRAMES_IN_FLIGHT = 2;
/** A viewer gets the next frame only when less than this is still on its way (one frame in flight, little lag). */
const FRAME_BUFFER = 48_000;
const FRAME_QUALITY = 62;
/** What a new tab opens (the person's "+"; also a new task's first tab). */
export const NEW_TAB_URL = 'https://www.google.com/';
type Frame = { t: 'frame'; data: string; w: number; h: number; still?: boolean };
/** Is there a visible password field (a sign-in form), and is it filled? 'none' | 'empty' | 'filled'. */
const SIGNIN_JS = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const pw = [...document.querySelectorAll('input[type=password]')].filter(vis);
  if (!pw.length) return 'none';
  return pw.some((e) => e.value) ? 'filled' : 'empty';
})()`;
/** A picker note that stays on its element (the page's address without its #fragment). */
type Pin = { id: number; task: string; url: string; selector: string; note: string; n: number; rect: { x: number; y: number; w: number; h: number } };
const samePage = (a: string, b: string) => a.split('#')[0] === b.split('#')[0];
/**
 * Draws the pins in the page: a numbered badge and a dashed outline on each element (found by its selector, else at
 * the place it was picked). In a shadow root, deaf to the pointer, hidden from screen readers; follows scroll and
 * layout changes. Called again with the new list on each change (an empty list removes them).
 */
const PINS_JS = `function (pins) {
  let host = document.getElementById('__td_pins');
  if (!pins.length) { if (host) host.remove(); clearInterval(window.__tdPinsTimer); return; }
  if (!host) {
    host = document.createElement('div');
    host.id = '__td_pins';
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;z-index:2147483646;pointer-events:none';
    host.attachShadow({ mode: 'open' });
    document.documentElement.appendChild(host);
  }
  const root = host.shadowRoot;
  const draw = () => {
    root.innerHTML = '';
    for (const p of pins) {
      let r = p.rect;
      try { const e = document.querySelector(p.selector); if (e) { const b = e.getBoundingClientRect(); if (b.width || b.height) r = { x: b.left + scrollX, y: b.top + scrollY, w: b.width, h: b.height }; } } catch {}
      const box = document.createElement('div');
      box.style.cssText = 'position:absolute;box-sizing:border-box;border:2px dashed #7c3aed;border-radius:3px;left:' + (r.x - 2) + 'px;top:' + (r.y - 2) + 'px;width:' + (r.w + 4) + 'px;height:' + (r.h + 4) + 'px';
      const pin = document.createElement('div');
      const value = document.createElement('span');
      value.style.cssText = '${pinValue}';
      value.textContent = p.n;
      pin.append(value);
      pin.style.cssText = '${pinBox};border-bottom-left-radius:2px;background:#7c3aed;left:' + r.x + 'px;top:' + r.y + 'px';
      root.append(box, pin);
    }
  };
  draw();
  clearInterval(window.__tdPinsTimer);
  window.__tdPinsTimer = setInterval(() => { if (!document.getElementById('__td_pins')) document.documentElement.appendChild(host); draw(); }, 1000);
  if (!window.__tdPinsHooked) { window.__tdPinsHooked = true; addEventListener('resize', () => window.__tdPinsDraw && window.__tdPinsDraw()); }
  window.__tdPinsDraw = draw;
}`;
/** One agent step in the replay strip: which task's agent ran which tool, on which page, and how the page looked after. */
type Step = { id: number; task: string; tool: string; at: number; url: string; target: string; thumb?: string };
const STEP_KEEP = 60;
const STEP_THUMB_W = 480;
/**
 * Progressive refinement (as VNC's lossless refresh): while the page moves, small quick frames; once it has been
 * still this long, one sharp picture at the viewer's full resolution (and zoom).
 */
const STILL_AFTER_MS = 350;
const STILL_QUALITY = 82;
/** The largest sharp picture (long side, device pixels). */
const STILL_MAX = 2560;
/** After a sharp capture Chrome repaints (two frames); they are held back this long and dropped if nothing changed. */
const STILL_SETTLE_MS = 700;

/** The longest one live-view step may hold the others back. */
const QUEUE_STEP_MS = 8_000;
/** Input goes to a page that answers in milliseconds; one that does not is dropped, not waited for. */
const INPUT_MS = 4_000;
/** The most a merged scroll step of the live view moves (page px; see wheelWait). */
const WHEEL_STEP = 300;

/**
 * The focused element of the page (through shadow roots and same-origin frames): a text field or not, and which
 * keyboard fits it. A field inside a cross-origin frame is not readable from here: `frame: true`, editable unknown.
 */
/**
 * Element picker (the live view's "Pick"): an outline over the element at a point, and the facts an agent needs to find
 * it (selector, text, HTML, box). Runs in the page; the outline never takes pointer events.
 */
export const PICK_JS = `(() => {
  if (window.__tdPick) return;
  const box = document.createElement('div');
  const tag = document.createElement('div');
  Object.assign(box.style, { position: 'fixed', pointerEvents: 'none', zIndex: '2147483647', border: '2px solid #2f6feb', background: 'rgba(47,111,235,0.10)', borderRadius: '3px', display: 'none', boxSizing: 'border-box' });
  Object.assign(tag.style, { position: 'absolute', left: '-2px', top: '-26px', font: '600 11px/18px -apple-system, system-ui, sans-serif', background: '#2f6feb', color: '#fff', padding: '2px 7px', borderRadius: '6px', whiteSpace: 'nowrap', boxShadow: '0 1px 4px rgba(0,0,0,.25)' });
  box.appendChild(tag);
  const at = (x, y) => { box.style.display = 'none'; const e = document.elementFromPoint(x, y); return e && e !== document.documentElement ? e : null; };
  const name = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + [...e.classList].slice(0, 2).map((c) => '.' + c).join('');
  const css = (v) => (window.CSS && CSS.escape ? CSS.escape(v) : v);
  const selector = (e) => {
    const parts = [];
    for (let n = e; n && n.nodeType === 1 && n !== document.body && parts.length < 8; n = n.parentElement) {
      if (n.id) { parts.unshift('#' + css(n.id)); break; }
      let p = n.tagName.toLowerCase();
      const cls = [...n.classList].filter((c) => !/^(css|sc|jsx)-|\\d{3,}/.test(c)).slice(0, 2);
      if (cls.length) p += cls.map((c) => '.' + css(c)).join('');
      const sib = n.parentElement ? [...n.parentElement.children].filter((c) => c.tagName === n.tagName) : [];
      if (sib.length > 1) p += ':nth-of-type(' + (sib.indexOf(n) + 1) + ')';
      parts.unshift(p);
    }
    return parts.join(' > ');
  };
  document.documentElement.appendChild(box);
  window.__tdPick = {
    show(x, y) {
      const e = at(x, y);
      if (!e) return;
      const r = e.getBoundingClientRect();
      Object.assign(box.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
      tag.textContent = name(e) + '  ' + Math.round(r.width) + '×' + Math.round(r.height);
      tag.style.top = r.top < 28 ? 'calc(100% + 4px)' : '-26px';
    },
    hide() { box.style.display = 'none'; },
    info(x, y) {
      const e = at(x, y);
      if (!e) return null;
      const r = e.getBoundingClientRect();
      const text = (e.innerText || e.getAttribute('aria-label') || e.getAttribute('alt') || e.getAttribute('placeholder') || '').replace(/\\s+/g, ' ').trim();
      return { url: location.href, title: document.title, name: name(e), selector: selector(e), text: text.slice(0, 300), html: e.outerHTML.slice(0, 1500), rect: { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }, viewport: { w: innerWidth, h: innerHeight } };
    },
  };
})()`;

export const FOCUS_JS = `(() => {
  let e = document.activeElement;
  for (let i = 0; i < 12 && e; i++) {
    if (e.shadowRoot && e.shadowRoot.activeElement) { e = e.shadowRoot.activeElement; continue; }
    if (e.tagName === 'IFRAME' || e.tagName === 'FRAME') {
      let d = null;
      try { d = e.contentDocument; } catch (_) {}
      if (!d) return { editable: false, frame: true };
      if (!d.activeElement || d.activeElement === d.body) return { editable: false };
      e = d.activeElement;
      continue;
    }
    break;
  }
  if (!e || e === document.body) return { editable: false };
  let kind = 'text';
  if (e.tagName === 'INPUT') {
    const t = (e.getAttribute('type') || 'text').toLowerCase();
    if (!['text', 'search', 'email', 'url', 'tel', 'password', 'number'].includes(t)) return { editable: false };
    kind = t;
  } else if (e.tagName !== 'TEXTAREA' && !e.isContentEditable) return { editable: false };
  if (e.disabled || e.readOnly) return { editable: false };
  const mode = (e.getAttribute('inputmode') || '').toLowerCase();
  if (mode === 'none') return { editable: false };
  if (mode === 'numeric' || mode === 'decimal') kind = 'number';
  else if (['email', 'url', 'tel', 'search'].includes(mode)) kind = mode;
  return { editable: true, kind };
})()`;

/** A file sent from the phone or the web UI for a page's file chooser: at most this many bytes. */
const UPLOAD_MAX = 50 * 1024 * 1024;
/** Uploaded files stay this long (a form may be sent minutes after the file was chosen). */
const UPLOAD_KEEP_MS = 2 * 60 * 60 * 1000;

/** Before a long-press's right-click: notes whether the page handles the context menu itself (its own menu). */
// The probe touch of touchFactor: recorded and stopped before the page's own listeners (window, capture phase).
const TOUCH_PROBE_JS = `(() => {
  window.__taskdeskT = null;
  window.__taskdeskTOn = true;
  if (window.__taskdeskTSet) return;
  window.__taskdeskTSet = true;
  const stop = (e) => {
    if (!window.__taskdeskTOn) return;
    if (!window.__taskdeskT) {
      const p = e.touches && e.touches[0] ? e.touches[0] : e;
      if (typeof p.clientX === 'number' && (e.type === 'pointerdown' || e.type === 'touchstart')) window.__taskdeskT = [p.clientX, p.clientY];
    }
    e.stopImmediatePropagation();
    if (e.cancelable) e.preventDefault();
  };
  for (const t of ['pointerdown', 'pointerup', 'pointercancel', 'pointerover', 'pointerenter', 'pointerout', 'pointerleave', 'gotpointercapture', 'lostpointercapture', 'touchstart', 'touchend', 'touchcancel']) addEventListener(t, stop, { capture: true, passive: false });
})()`;

const CONTEXT_ARM_JS = `(() => {
  window.__taskdeskCtx = { seen: false, prevented: false };
  addEventListener('contextmenu', (e) => { window.__taskdeskCtx = { seen: true, prevented: e.defaultPrevented }; }, { once: true });
})()`;

/**
 * After it: what is under the finger (link, image, text field, the word or the selected text), for the phone's own
 * menu. \`handled\`: the page showed its own menu (or stopped the event), then the phone shows none.
 */
export const contextInfoJs = (x: number, y: number) => `((x, y) => {
  const c = window.__taskdeskCtx; delete window.__taskdeskCtx;
  const handled = !c || !c.seen || c.prevented;
  let el = document.elementFromPoint(x, y);
  while (el && el.shadowRoot) { const inner = el.shadowRoot.elementFromPoint(x, y); if (!inner || inner === el) break; el = inner; }
  if (!el) return { handled };
  const a = el.closest && el.closest('a[href]');
  const img = el.closest && el.closest('img');
  const field = el.closest && el.closest('input, textarea, [contenteditable=""], [contenteditable="true"]');
  const editable = !!field && !field.disabled && !field.readOnly && (field.tagName !== 'INPUT' || ['text', 'search', 'email', 'url', 'tel', 'password', 'number'].includes((field.getAttribute('type') || 'text').toLowerCase()));
  const sel = getSelection();
  let text = sel ? sel.toString() : '';
  if (!text && !a && !img && !field && document.caretRangeFromPoint) {
    // As on a phone: the word under the finger gets selected.
    const r = document.caretRangeFromPoint(x, y);
    if (r && r.startContainer.nodeType === 3) {
      sel.removeAllRanges(); sel.addRange(r);
      sel.modify('move', 'backward', 'word'); sel.modify('extend', 'forward', 'word');
      text = sel.toString().trim();
      if (!text) sel.removeAllRanges();
    }
  }
  return {
    handled,
    link: a ? a.href : undefined,
    linkText: a ? (a.innerText || '').trim().slice(0, 200) : undefined,
    image: img ? (img.currentSrc || img.src) : undefined,
    editable,
    text: text ? text.slice(0, 20000) : undefined,
  };
})(${x}, ${y})`;

const SPECIAL: Record<string, number> = { Enter: 13, Backspace: 8, Tab: 9, Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46, Home: 36, End: 35, PageUp: 33, PageDown: 34 };

/** Phone Chrome's user agent (Android, reduced form): pages then send their mobile site. */
export const mobileUA = (major: number) => `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Mobile Safari/537.36`;

/** The user agent and its client hints (Sec-CH-UA-*, which Google reads too) for a phone or the desktop. */
export function uaOverride(major: number, mobile: boolean, os: 'mac' | 'linux' = browserOs()) {
  const brands = [
    { brand: 'Google Chrome', version: String(major) },
    { brand: 'Chromium', version: String(major) },
    { brand: 'Not)A;Brand', version: '24' },
  ];
  return mobile
    ? { userAgent: mobileUA(major), platform: 'Linux armv81', userAgentMetadata: { brands, fullVersion: `${major}.0.0.0`, platform: 'Android', platformVersion: '10.0.0', architecture: '', model: 'K', mobile: true } }
    : os === 'mac'
      ? { userAgent: desktopUA(major, 'mac'), platform: 'MacIntel', userAgentMetadata: { brands, fullVersion: `${major}.0.0.0`, platform: 'macOS', platformVersion: '15.5.0', architecture: 'arm', bitness: '64', model: '', mobile: false } }
      : { userAgent: desktopUA(major, 'linux'), platform: 'Linux x86_64', userAgentMetadata: { brands, fullVersion: `${major}.0.0.0`, platform: 'Linux', platformVersion: '', architecture: 'x86', model: '', mobile: false } };
}

/** What the address bar may open: http(s) only (no javascript:, file:, chrome:; webUrl in cdpmux.ts, the rule agents' CDP calls get too). "stripe.com" → https://stripe.com. */
export function navUrl(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  if (s === 'about:blank' || /^https?:\/\//i.test(s)) return webUrl(s);
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[a-z0-9.-]+:\d+/i.test(s)) return null;
  if (/\s/.test(s) || !/^[^/]+\.[^/]+|^(localhost|\[::1\])(:\d+)?(\/|$)/i.test(s)) return null;
  try {
    return new URL(`${/^localhost|^127\.|^\[::1\]/i.test(s) ? 'http' : 'https'}://${s}`).href;
  } catch {
    return null;
  }
}

export class LiveView {
  private cdp: CdpCaller | null = null;
  private client: MuxClient | null = null;
  private session: string | null = null;
  private target: string | null = null;
  private tabs = new Map<string, Tab>();
  /** A tab's address as Chrome last reported it ('' when unknown). */
  urlOf(targetId: string): string {
    return this.tabs.get(targetId)?.url ?? '';
  }
  private viewers = new Set<Viewer>();
  private lastFrame: Frame | null = null;
  private casting = false;
  private manualPause = false;
  /** The task whose agent the person took the tab from (Take over); its agent hears when they hand it back. */
  private takenFrom: string | null = null;
  private moving = false;
  /** The newest pointer move that came while one was being handled: it goes next (the finger's last position). */
  private nextMove: (() => void) | null = null;
  /** A scroll step still waiting in the queue: newer steps add to it instead of queueing behind it. */
  private wheelWait: { v: Viewer; m: { dx: number; dy: number } } | null = null;
  private agentWas = false;
  private timer: NodeJS.Timeout | null = null;
  private busy: Promise<unknown> = Promise.resolve();
  private connecting: Promise<void> | null = null;

  readonly profile: string;
  /** Picker pins: each note the person wrote stays as a numbered pin on its element until they mark it fixed. */
  private pins: Pin[] = [];
  private pinSeq = 0;
  private steps: Step[] = [];
  private stepSeq = 0;
  /** Chrome has a real window (xdisplay.ts): the video follows Fit's size, so viewers keep video on with Fit. */
  videoFit = false;
  private readonly getMux: () => CdpMux | null;

  constructor(profile: string, getMux: () => CdpMux | null) {
    this.profile = profile;
    this.getMux = getMux;
    this.loadKept();
    // A stop within the save delay still writes the last change.
    process.once('exit', () => this.keepTimer && this.writeKept());
  }

  /** Pins and agent steps survive a restart: one file per browser profile (pictures included, so 0600). */
  private keptFile() {
    return path.join(DATA_DIR, 'browser', `view-${this.profile}.json`);
  }
  private loadKept() {
    try {
      const o = JSON.parse(fs.readFileSync(this.keptFile(), 'utf8')) as { pins?: Pin[]; steps?: Step[] };
      if (Array.isArray(o.pins)) this.pins = o.pins.slice(-200);
      if (Array.isArray(o.steps)) this.steps = o.steps.slice(-STEP_KEEP);
      this.pinSeq = Math.max(0, ...this.pins.map((p) => p.id));
      this.stepSeq = Math.max(0, ...this.steps.map((x) => x.id));
    } catch {}
  }
  private keepTimer: NodeJS.Timeout | null = null;
  private saveKept() {
    if (this.keepTimer) return;
    this.keepTimer = setTimeout(() => this.writeKept(), 1_000);
    this.keepTimer.unref();
  }
  private writeKept() {
    if (this.keepTimer) clearTimeout(this.keepTimer);
    this.keepTimer = null;
    try {
      fs.mkdirSync(path.dirname(this.keptFile()), { recursive: true });
      fs.writeFileSync(this.keptFile(), JSON.stringify({ pins: this.pins, steps: this.steps }), { mode: 0o600 });
    } catch {}
  }

  get viewerCount() {
    return this.viewers.size;
  }

  /** Tabs not to close now: the one someone watches. */
  inUse(): string[] {
    return this.viewers.size && this.target ? [this.target] : [];
  }

  /** A new Chrome: the old view is gone. */
  reset() {
    this.video.reset();
    this.cdp = null;
    this.client = null;
    this.session = null;
    this.target = null;
    this.casting = false;
    this.connecting = null;
    this.tabs.clear();
    if (this.viewers.size) void this.ensure().then(() => this.pushState()).catch(() => {});
  }

  private async ensure() {
    if (this.cdp && this.client && !this.client.closed) return;
    this.connecting ??= (async () => {
      const mux = this.getMux();
      if (!mux || mux.dead) throw new Error('The server browser is not running.');
      const { client, cdp } = await mux.caller('view');
      this.client = client;
      this.cdp = cdp;
      client.on('close', () => {
        if (this.client === client) {
          this.client = null;
          this.cdp = null;
          this.session = null;
          this.casting = false;
        }
      });
      cdp.on('event', (method: string, params: any, sessionId?: string) => this.onEvent(method, params, sessionId));
      await cdp.call('Target.setDiscoverTargets', { discover: true });
      const { targetInfos } = await cdp.call<{ targetInfos: { targetId: string; type: string; url: string; title: string }[] }>('Target.getTargets');
      for (const t of targetInfos) if (t.type === 'page') this.tabs.set(t.targetId, { id: t.targetId, url: t.url, title: t.title });
      mux.on('activity', () => this.checkAgent());
      // Agent pointer: an agent's click or typing on the shown tab goes to the viewers (with its task, from tab-tasks).
      mux.on('agentInput', (e: { target: string; kind: string; x?: number; y?: number; text?: string }) => {
        if (e.target !== this.target || !this.viewers.size) return;
        const task = agentActions.get(this.profile)?.task ?? tabTask(this.profile, e.target).task ?? null;
        // Typed text is shown only as a hint, never a secret: password fields are not told apart here, so hide digits-and-symbol runs.
        const text = e.text && !/[\d\W]{6,}/.test(e.text) ? e.text : e.text ? '•••' : undefined;
        this.broadcast({ t: 'agentCursor', kind: e.kind, x: e.x, y: e.y, text, task });
      });
    })().finally(() => {
      this.connecting = null;
    });
    await this.connecting;
  }

  private onEvent(method: string, params: any, sessionId?: string) {
    if (method === 'Page.screencastFrame' && sessionId === this.session) {
      void this.cdp?.call('Page.screencastFrameAck', { sessionId: params.sessionId }, sessionId).catch(() => {});
      const f: Frame = { t: 'frame', data: params.data, w: params.metadata.deviceWidth, h: params.metadata.deviceHeight };
      const sc = params.metadata.pageScaleFactor > 0 ? params.metadata.pageScaleFactor : 1;
      if (f.w !== this.metaW || sc !== this.scale) {
        this.metaW = f.w;
        void this.refreshCss(sessionId);
      }
      this.scale = sc;
      // A sharp capture is running or just ran: its repaint is not a change of the page (see settleStill).
      if (this.stillBusy) {
        this.held = f;
        return;
      }
      this.lastFrame = f;
      this.motionData = f.data;
      this.stillRechecked = false;
      this.broadcast(f, true);
      this.scheduleStill();
      return;
    }
    // A new document in the viewed tab (often after a process swap, e.g. about:blank → google.com): the phone fit
    // set during the swap leaves input scaled wrong (taps landed at a third of the spot). Set it again once loaded.
    if (method === 'Page.loadEventFired' && sessionId === this.session) {
      void this.paintPins();
      void this.checkSignin();
    }
    if ((method === 'Page.loadEventFired' || (method === 'Page.frameNavigated' && !params?.frame?.parentId)) && sessionId === this.session) {
      if (this.fitOf()) void this.queue(() => this.applyFit()).catch(() => {});
      return;
    }
    if (method === 'Page.fileChooserOpened' && sessionId === this.session && typeof params?.backendNodeId === 'number') {
      void this.openChooser(sessionId, params.backendNodeId, params.mode === 'selectMultiple');
      return;
    }
    if (method === 'Target.targetCreated' || method === 'Target.targetInfoChanged') {
      const t = params.targetInfo;
      if (t?.type !== 'page') return;
      this.tabs.set(t.targetId, { id: t.targetId, url: t.url, title: t.title });
      this.pushState();
      // A page opened while nobody looks at any tab becomes the viewed one.
      if (!this.target && this.viewers.size) void this.queue(() => this.view(t.targetId));
      return;
    }
    if (method === 'Target.targetDestroyed') {
      this.tabs.delete(params.targetId);
      forgetTab(this.profile, params.targetId);
      if (params.targetId === this.target) {
        const gone = params.targetId as string;
        this.target = null;
        this.session = null;
        this.casting = false;
        this.lastFrame = null;
        // Chrome on macOS reports a viewed tab as destroyed while it lives on (a process swap): keep showing it then.
        if (this.viewers.size) void this.queue(async () => (this.target ? undefined : (await this.alive(gone)) ? this.view(gone) : this.pickTab()));
      }
      this.pushState();
      return;
    }
    if (method === 'Target.detachedFromTarget' && params.sessionId === this.session) {
      this.session = null;
      this.casting = false;
    }
  }

  /**
   * One step at a time (attach, input, tab switch). A step that hangs (a tab that does not answer, e.g. one still
   * waiting for a debugger) holds the line for at most QUEUE_STEP_MS; the next step runs anyway, so the view never
   * freezes for good.
   */
  private queue<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.busy.then(fn, fn);
    let t: NodeJS.Timeout | undefined;
    const cap = new Promise<void>((r) => (t = setTimeout(r, QUEUE_STEP_MS)));
    this.busy = Promise.race([p.catch(() => {}), cap]).finally(() => clearTimeout(t));
    return p;
  }

  /** The tab still exists in Chrome (Target.getTargets). */
  private async alive(targetId: string): Promise<boolean> {
    if (!this.cdp) return false;
    const { targetInfos } = await this.cdp.call<{ targetInfos: { targetId: string; type: string; url: string; title: string }[] }>('Target.getTargets').catch(() => ({ targetInfos: [] }));
    const t = targetInfos.find((x) => x.targetId === targetId && x.type === 'page');
    if (t) this.tabs.set(t.targetId, { id: t.targetId, url: t.url, title: t.title });
    return !!t;
  }

  /** The newest tab (the one most likely just opened), else a new blank one. */
  private async pickTab() {
    // A real page before the blank tab Chrome opens at its start (the view looked empty after each restart).
    const open = [...this.tabs.values()].filter((t) => !t.url.startsWith('devtools://'));
    const last = open.filter((t) => t.url !== 'about:blank').pop() ?? open.pop();
    if (last) return this.view(last.id);
    const { targetId } = await this.cdp!.call<{ targetId: string }>('Target.createTarget', { url: NEW_TAB_URL });
    return this.view(targetId);
  }

  /**
   * The tab for an address (or for no address: a task's newest tab, else an empty one): an open tab when one fits
   * (tabForUrl), else an empty tab nobody owns gets the address, else a new tab. Opening never piles up empty tabs.
   */
  private async tabFor(url: string | null, task: string | null): Promise<void> {
    const list = [...this.tabs.values()].filter((t) => !t.url.startsWith('devtools://')).map((t) => ({ ...t, ...tabTask(this.profile, t.id) }));
    const pick = tabForUrl(list, task, url, this.target);
    if ('show' in pick) {
      if (pick.claim) claimTab(this.profile, pick.show, task);
      return this.view(pick.show);
    }
    if ('nav' in pick) {
      if (pick.claim) claimTab(this.profile, pick.nav, task);
      await this.view(pick.nav);
      if (url && this.session) await this.cdp!.call('Page.navigate', { url }, this.session);
      return;
    }
    const { targetId } = await this.cdp!.call<{ targetId: string }>('Target.createTarget', { url: url ?? NEW_TAB_URL });
    claimTab(this.profile, targetId, task);
    return this.view(targetId);
  }

  /** Show this tab: attach, start the screencast, send the current picture at once. */
  private async view(targetId: string) {
    if (!this.cdp) return;
    if (this.target === targetId && this.session) return this.startCast();
    if (this.session) {
      const old = this.session;
      this.session = null;
      this.casting = false;
      await this.cdp.call('Page.stopScreencast', {}, old).catch(() => {});
      await this.cdp.call('Target.detachFromTarget', { sessionId: old }).catch(() => {});
    }
    const { sessionId } = await this.cdp.call<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true }, undefined, 5_000);
    this.session = sessionId;
    this.target = targetId;
    this.lastFrame = null;
    this.stillGen++; // a picture of the old tab must not arrive after the new one
    this.scale = 1;
    this.cssW = 0;
    this.metaW = 0;
    this.uaMobile = null;
    this.metricsKey = '';
    this.inputK = null;
    this.touchActive = false;
    this.touchK = null;
    // A tab opened by a link can wait for a debugger (an agent's auto-attach) and then answers nothing: let it run.
    await this.cdp.call('Runtime.runIfWaitingForDebugger', {}, sessionId, 2_000).catch(() => {});
    await this.cdp.call('Page.enable', {}, sessionId, 5_000).catch(() => {});
    // A file input on the page: no dialog in headless Chrome; the viewers pick the file (phone or web UI).
    await this.cdp.call('Page.setInterceptFileChooserDialog', { enabled: true }, sessionId, 5_000).catch(() => {});
    this.chooser = null;
    await this.cdp.call('Target.activateTarget', { targetId }, undefined, 5_000).catch(() => {});
    this.pushState(); // the tab bar follows at once, also when the page is slow to paint
    await this.applyFit();
    await this.startCast();
    void this.paintPins();
    this.pushState();
    void this.updateVideo();
  }

  /** Video viewers see the viewed tab at its full pixel size (the phone's screen in the phone layout). */
  private async updateVideo(force = false) {
    if ((!force && !this.video.active) || !this.cdp || !this.session || !this.target) return;
    const s = this.session;
    const target = this.target;
    const f = this.fitOf();
    let w = 0, h = 0;
    if (f) {
      w = f.w;
      h = f.h;
    } else {
      const r = await this.cdp.call<{ result?: { value?: [number, number] } }>('Runtime.evaluate', { expression: '[innerWidth * devicePixelRatio, innerHeight * devicePixelRatio]', returnByValue: true }, s, INPUT_MS).catch(() => null);
      [w, h] = r?.result?.value ?? [1280, 800];
    }
    if (this.session !== s) return;
    const url = this.tabs.get(target)?.url ?? '';
    await this.video.show(target, url, w, h).catch((e: Error) => {
      // A tab in a browser context of its own (an agent's isolated context): no video of it. Pictures of this same
      // tab instead, never the video of another tab.
      if (e instanceof NotCapturable) return this.endVideo();
      this.notify(`Video: ${e.message}`);
    });
  }

  /**
   * Ends every viewer's video (the shown tab cannot be captured): their peer connections close (older apps then fall
   * back by themselves), `rtc-end` tells the app at once, and the pictures of the shown tab flow again.
   */
  private async endVideo() {
    for (const v of this.viewers) {
      if (!v.vid) continue;
      const vid = v.vid;
      v.vid = undefined;
      v.videoOn = false;
      v.metaKey = undefined;
      await this.video.remove(vid).catch(() => {});
      if (v.ws.readyState !== WebSocket.OPEN) continue;
      v.ws.send(JSON.stringify({ t: 'rtc-end' }));
      if (this.lastFrame) {
        v.picW = this.lastFrame.w;
        v.ws.send(JSON.stringify(this.lastFrame));
      }
    }
    if (!this.lastFrame) void this.snapshot().catch(() => {});
  }

  private fitOf(): Viewer['fit'] {
    for (const v of this.viewers) if (v.fit) return v.fit;
    return null;
  }

  /**
   * The layout for the viewers: "Fit" on a phone is the mobile site (phone size, touch, phone Chrome's user agent),
   * else the desktop site. Returns whether the user agent changed
   * (the page then shows the other site after a reload).
   */
  private async applyFit(): Promise<boolean> {
    if (!this.cdp || !this.session) return false;
    const s = this.session;
    const f = this.fitOf();
    this.inputK = null;
    // A phone's layout is a touch screen too: pages offer their touch controls (swipe, drag) to its touches.
    await this.cdp.call('Emulation.setTouchEmulationEnabled', { enabled: !!f?.mobile, maxTouchPoints: 5 }, s).catch(() => {});
    if (this.video.active) setTimeout(() => void this.updateVideo(), 300);
    const metrics = f ? `${f.w}x${f.h}${f.mobile ? 'm' : ''}` : '';
    // Keep Chrome's deviceScaleFactor at 1: overriding DPR > 1 on a DPR-1 display causes Chromium to clip
    // cross-origin OOPIFs (e.g. reCAPTCHA, Stripe Elements) to 1/dpr width & height in screencasts and screenshots.
    // Sharp Retina stills are still captured via Page.captureScreenshot's clip.scale in sendStill().
    if (f) await this.cdp.call('Emulation.setDeviceMetricsOverride', { width: f.w, height: f.h, deviceScaleFactor: 1, mobile: f.mobile }, s).catch(() => {});
    else await this.cdp.call('Emulation.clearDeviceMetricsOverride', {}, s).catch(() => {});
    // A new pixel ratio stops Chrome's screencast frames: start it again at the new size.
    if (metrics !== this.metricsKey) {
      this.metricsKey = metrics;
      if (this.casting && this.session === s) {
        await this.cdp.call('Page.stopScreencast', {}, s).catch(() => {});
        this.casting = false;
        this.lastFrame = null;
        void this.startCast().catch(() => {});
      }
    }
    const mobile = !!f?.mobile;
    if (mobile === (this.uaMobile ?? false) && this.uaMobile !== null) return false;
    if (!mobile && this.uaMobile === null) return false; // never changed: Chrome's own desktop user agent
    if (!this.chromeMajor) {
      const v = await this.cdp.call<{ product: string }>('Browser.getVersion').catch(() => null);
      this.chromeMajor = Number(/\/(\d+)\./.exec(v?.product ?? '')?.[1] ?? 0) || 140;
    }
    await this.cdp.call('Emulation.setUserAgentOverride', uaOverride(this.chromeMajor, mobile), s).catch(() => {});
    this.uaMobile = mobile;
    return true;
  }

  private async startCast() {
    if (!this.cdp || !this.session) return;
    if (!this.casting) {
      const max = this.castMax();
      this.castSize = max;
      await this.cdp.call('Page.startScreencast', { format: 'jpeg', quality: FRAME_QUALITY, maxWidth: max, maxHeight: max, everyNthFrame: 1 }, this.session, 6_000);
      this.casting = true;
    }
    // The screencast sends frames only when the page changes: a new viewer of a still page would see nothing.
    // Not awaited: on a page still loading it waits for the first paint (seconds) and would hold every click.
    if (!this.lastFrame) void this.snapshot().catch(() => {});
  }

  private async snapshot() {
    if (!this.cdp || !this.session) return;
    const s = this.session;
    const [shot, metrics] = await Promise.all([
      this.cdp.call<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality: FRAME_QUALITY }, s),
      this.cdp.call<{ cssVisualViewport: { clientWidth: number; clientHeight: number; scale?: number } }>('Page.getLayoutMetrics', {}, s),
    ]);
    this.inputK = null; // see sendStill: a screenshot can leave input scaled
    if (this.session !== s) return;
    // The same units as the screencast: screen pixels of the view (a zoomed-out page shows more CSS pixels).
    const sc = metrics.cssVisualViewport.scale && metrics.cssVisualViewport.scale > 0 ? metrics.cssVisualViewport.scale : 1;
    this.scale = sc;
    this.cssW = metrics.cssVisualViewport.clientWidth;
    const f: Frame = { t: 'frame', data: shot.data, w: Math.round(metrics.cssVisualViewport.clientWidth * sc), h: Math.round(metrics.cssVisualViewport.clientHeight * sc) };
    this.metaW = f.w;
    this.cssForW = f.w;
    if (!this.lastFrame) this.motionData = f.data;
    this.lastFrame ??= f;
    this.broadcast(f, true);
    this.scheduleStill();
  }

  private broadcast(msg: object, droppable = false) {
    const s = JSON.stringify(msg);
    const frame = (msg as Frame).t === 'frame' ? (msg as Frame) : null;
    for (const v of this.viewers) {
      if (v.ws.readyState !== WebSocket.OPEN) continue;
      // The video plays: only the page size goes over (taps map onto it), never the pictures.
      if (frame && v.videoOn) {
        const key = `${frame.w}x${frame.h}`;
        if (key !== v.metaKey) {
          v.metaKey = key;
          v.picW = frame.w;
          v.ws.send(JSON.stringify({ t: 'meta', w: frame.w, h: frame.h }));
        }
        continue;
      }
      // Frames: while the last one is still on its way (a slow link), keep only the newest and send it when the
      // link is free. Before, up to 2 MB queued up: seconds of lag on a 200 KB/s connection.
      if (droppable && v.acks) {
        if ((v.inflight ?? 0) >= FRAMES_IN_FLIGHT) {
          v.pending = s; // sent when the viewer confirms one
          v.pendingW = frame?.w;
          continue;
        }
        v.inflight = (v.inflight ?? 0) + 1;
        v.pending = null;
        if (frame) v.picW = frame.w;
        v.ws.send(s);
        continue;
      }
      if (droppable && v.ws.bufferedAmount > FRAME_BUFFER) {
        v.pending = s;
        v.pendingW = frame?.w;
        this.flushSoon();
        continue;
      }
      if (droppable) v.pending = null;
      if (frame) v.picW = frame.w;
      v.ws.send(s);
    }
  }

  private flushTimer: NodeJS.Timeout | null = null;
  /** Sends each viewer's newest waiting frame as soon as its link has room. */
  private flushSoon() {
    if (this.flushTimer) return;
    this.flushTimer = setInterval(() => {
      let waiting = false;
      for (const v of this.viewers) {
        if (!v.pending || v.acks) continue;
        if (v.ws.readyState !== WebSocket.OPEN) {
          v.pending = null;
          continue;
        }
        if (v.ws.bufferedAmount > FRAME_BUFFER) {
          waiting = true;
          continue;
        }
        v.ws.send(v.pending);
        if (v.pendingW) v.picW = v.pendingW;
        v.pending = null;
      }
      if (!waiting && this.flushTimer) {
        clearInterval(this.flushTimer);
        this.flushTimer = null;
      }
    }, 30);
    this.flushTimer.unref();
  }

  /** The largest picture any viewer shows (device pixels, at most 1600): frames are made that big, no bigger. */
  private castMax(): number {
    let max = 0;
    for (const v of this.viewers) {
      if (v.fit) max = Math.max(max, Math.max(v.fit.w, v.fit.h) * v.fit.dpr);
      else if (v.size) max = Math.max(max, Math.max(v.size.w, v.size.h) * Math.min(1.25 * (v.size.zoom ?? 1), v.size.dpr));
    }
    // Moving pictures a bit smaller than the screen (quick also on a slow link: one picture at a time, each acked); the
    // sharp still follows (sendStill).
    return Math.max(400, Math.min(1440, Math.round((max || 1600) * 0.85)));
  }
  private castSize = 0;
  private stillTimer: NodeJS.Timeout | null = null;
  /** A sharp capture is running or settling: screencast frames are held, not sent. */
  private stillBusy = false;
  private held: Frame | null = null;
  /** The last moving frame's picture (a held frame equal to it is only the capture's repaint). */
  private motionData = '';
  private stillGen = 0;
  /** After a capture the held frames differed once already: no second recheck (never a loop of captures). */
  private stillRechecked = false;

  /** The page changed: once it stays still for STILL_AFTER_MS, send one sharp picture. */
  private scheduleStill() {
    this.stillGen++;
    if (this.stillTimer) clearTimeout(this.stillTimer);
    const gen = this.stillGen;
    this.stillTimer = setTimeout(() => void this.sendStill(gen).catch(() => {}), STILL_AFTER_MS);
    this.stillTimer.unref();
  }

  /** The long side the sharpest viewer can show (device pixels, with its zoom), at most STILL_MAX. */
  private stillMax(): number {
    let max = 0;
    for (const v of this.viewers) {
      if (v.videoOn) continue;
      const zoom = v.size?.zoom ?? 1;
      if (v.fit) max = Math.max(max, Math.max(v.fit.w, v.fit.h) * v.fit.dpr * zoom);
      else if (v.size) max = Math.max(max, Math.max(v.size.w, v.size.h) * v.size.dpr * zoom);
    }
    return Math.min(STILL_MAX, Math.round(max));
  }

  private async sendStill(gen: number) {
    const s = this.session;
    const base = this.lastFrame;
    if (!this.cdp || !s || !base || !this.viewers.size || gen !== this.stillGen || this.stillBusy) return;
    // Everyone watches the video (already sharp): no capture, its repaint would show as a jolt in the video.
    if ([...this.viewers].every((v) => v.videoOn)) return;
    // Someone is tapping, dragging or typing: a screenshot now can leave Chrome's input scaled (see inputK); wait until calm.
    const calm = Date.now() - this.lastInputAt;
    if (this.touchActive || calm < STILL_AFTER_MS) {
      setTimeout(() => void this.sendStill(gen).catch(() => {}), this.touchActive ? STILL_AFTER_MS : STILL_AFTER_MS - calm + 50).unref();
      return;
    }
    const want = this.stillMax();
    if (want < 200) return;
    this.stillBusy = true;
    this.held = null;
    // Taps and clicks wait for this capture to end (input): measured before and sent after it, a tap landed scaled.
    let captured!: () => void;
    this.stillRunning = new Promise<void>((r) => (captured = r));
    try {
      const m = await this.cdp.call<{ cssVisualViewport: { pageX: number; pageY: number; clientWidth: number; clientHeight: number } }>('Page.getLayoutMetrics', {}, s, INPUT_MS);
      const vv = m.cssVisualViewport;
      // Emulation.setDeviceMetricsOverride keeps DPR at 1 (see applyFit), so clip.scale renders directly at want pixels.
      const scale = Math.min(4, want / Math.max(vv.clientWidth, vv.clientHeight));
      if (!(scale > 0) || gen !== this.stillGen || this.session !== s) return;
      const shot = await this.cdp.call<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality: STILL_QUALITY, clip: { x: vv.pageX, y: vv.pageY, width: vv.clientWidth, height: vv.clientHeight, scale } }, s, 6_000);
      // Something moved meanwhile (a frame that is not the capture's own repaint): this picture is already old.
      if (gen !== this.stillGen || this.session !== s) return;
      const f: Frame = { t: 'frame', data: shot.data, w: base.w, h: base.h, still: true };
      this.lastFrame = f;
      this.broadcast(f, true);
    } finally {
      // A screenshot changes Chrome's emulation for a moment and can leave input scaled: measure again (inputFactor).
      this.inputK = null;
      this.stillRunning = null;
      captured();
      setTimeout(() => this.settleStill(s), STILL_SETTLE_MS).unref();
    }
  }

  /**
   * After a capture: held frames are never sent over the sharp picture (on some pages the capture's repaint is not
   * byte-equal). When they differ from the last moving frame, the page may have changed during the capture: one more
   * sharp capture shows it; the next real frame starts the cycle again.
   */
  private settleStill(s: string) {
    this.stillBusy = false;
    const h = this.held;
    this.held = null;
    if (!h || this.session !== s || h.data === this.motionData || this.stillRechecked) return;
    this.stillRechecked = true;
    this.motionData = h.data;
    this.scheduleStill();
  }
  /**
   * The viewed page's zoom (a desktop page in the phone layout is zoomed out, e.g. 0.4). Pictures are in screen
   * pixels, input goes to the page in CSS pixels: viewers send picture points, they are divided by this.
   */
  private scale = 1;
  private readonly video = new LiveVideo(() => this.cdp);
  /** The viewed tab presents itself as a phone (true), the desktop (false) or as Chrome started (null). */
  private uaMobile: boolean | null = null;
  /** The layout emulation now applied (a change restarts the screencast). */
  private metricsKey = '';
  private chromeMajor = 0;
  /**
   * The page's visible width in CSS pixels, and the picture width it belongs to: picture points become CSS pixels
   * by this ratio (the screencast's own units change, e.g. while the tab is captured as video).
   */
  private cssW = 0;
  private metaW = 0;

  /** The picture width cssW was read for (a new width or zoom reads it again). */
  private cssForW = 0;

  private async refreshCss(s: string) {
    const forW = this.metaW;
    const m = await this.cdp?.call<{ cssVisualViewport: { clientWidth: number } }>('Page.getLayoutMetrics', {}, s, INPUT_MS).catch(() => null);
    if (m && this.session === s) {
      this.cssW = m.cssVisualViewport.clientWidth;
      this.cssForW = forW;
    }
  }

  /** CSS pixels per picture pixel, for this viewer's picture (the w/h it got last; frames on their way differ). */
  private cssPerPicture(v?: Viewer) {
    const w = v?.picW ?? this.lastFrame?.w ?? this.metaW;
    return this.cssW > 0 && w > 0 ? this.cssW / w : 1 / this.scale;
  }
  /** The file input that asked for files (headless Chrome shows no dialog; Taskdesk asks the viewers instead). */
  private chooser: { session: string; backendNodeId: number; multiple: boolean; accept: string } | null = null;
  /**
   * How Chrome maps input points in the phone layout right now (clientX / x sent). After some tab switches Chrome
   * divides input by the pixel ratio (taps landed at a third of the spot); measured once per layout, then undone.
   */
  private inputK: number | null = null;
  /** True while a touch gesture is active (between touchStart and touchEnd/touchCancel). */
  private touchActive = false;
  /** The input factor measured at touchStart, reused by every touchMove of that gesture so moves never probe mid-drag. */
  private touchK: number | null = null;
  /** When the last tap, key or scroll came in (no sharp screenshot right then). */
  private lastInputAt = 0;
  /** The sharp capture in flight (sendStill); pointer input waits for it. */
  private stillRunning: Promise<void> | null = null;

  private syncPause() {
    const mux = this.getMux();
    if (!mux) return;
    const want = this.manualPause;
    if (mux.paused !== want) mux.setPaused(want);
  }

  private checkAgent() {
    const now = this.getMux()?.agentActive(this.target ?? undefined) ?? false;
    if (now !== this.agentWas) {
      this.agentWas = now;
      this.pushState();
    }
  }

  state() {
    const mux = this.getMux();
    const tab = this.target ? this.tabs.get(this.target) : undefined;
    return {
      t: 'state',
      profile: this.profile,
      running: !!mux && !mux.dead,
      tabs: [...this.tabs.values()].filter((t) => !t.url.startsWith('devtools://')).map((t) => ({ ...t, ...tabTask(this.profile, t.id), signin: this.signin.get(t.id) })),
      active: this.target,
      url: tab?.url ?? '',
      title: tab?.title ?? '',
      agent: !!mux?.agentActive(this.target ?? undefined),
      agentAction: agentAction(this.profile),
      videoFit: this.videoFit,
      agents: mux ? mux.listClients().filter((c) => c.kind === 'agent').length : 0,
      paused: !!mux?.paused,
      manualPause: this.manualPause,
      viewers: this.viewers.size,
      fileChooser: this.chooser ? { multiple: this.chooser.multiple, accept: this.chooser.accept } : null,
    };
  }

  /**
   * The pointer shape at this point of the page, sent to this viewer when it changes (at most every 80 ms): the
   * page's CSS cursor; on "auto" a hand over links and buttons and a text cursor over text fields, as in Chrome.
   */
  private probeCursor(v: Viewer, s: string, x: number, y: number) {
    const now = Date.now();
    if (now - (v.cursorAt ?? 0) < 80) return;
    v.cursorAt = now;
    const expr = `((x, y) => { let e = document.elementFromPoint(x, y); while (e && e.shadowRoot) { const i = e.shadowRoot.elementFromPoint(x, y); if (!i || i === e) break; e = i; } if (!e) return 'default'; let c = getComputedStyle(e).cursor; if (c && c !== 'auto') return c; if (e.closest('a[href], button, [role=button], [role=link], [role=tab], [role=menuitem], summary, select, label[for], input[type=checkbox], input[type=radio], input[type=submit], input[type=button]')) return 'pointer'; if (e.closest('input, textarea, [contenteditable=""], [contenteditable=true]')) return 'text'; return 'default'; })(${x}, ${y})`;
    void this.cdp
      ?.call<{ result?: { value?: string } }>('Runtime.evaluate', { expression: expr, returnByValue: true }, s, 1_000)
      .then((r) => {
        const c = String(r?.result?.value ?? 'default').split(',').pop()!.trim();
        // Only plain keywords (a page's url() cursor would load from the viewer's side).
        const kw = /^[a-z-]+$/.test(c) ? c : 'default';
        if (kw === v.cursor || v.ws.readyState !== WebSocket.OPEN) return;
        v.cursor = kw;
        v.ws.send(JSON.stringify({ t: 'cursor', c: kw }));
      })
      .catch(() => {});
  }

  /** A short line for everyone watching (shown for a few seconds). */
  notify(text: string) {
    this.broadcast({ t: 'notice', text });
  }

  private pushState() {
    if (this.viewers.size) this.broadcast(this.state());
  }

  /** Sign-in status per tab (the lock in the tab): a login form, empty or filled (by login_fill or by hand). */
  private signin = new Map<string, 'empty' | 'filled'>();
  private ticks = 0;

  private async checkSignin() {
    const s = this.session;
    const id = this.target;
    if (!s || !id || !this.cdp || !this.viewers.size) return;
    const r = await this.cdp.call<{ result?: { value?: string } }>('Runtime.evaluate', { expression: SIGNIN_JS, returnByValue: true }, s, 2_000).catch(() => null);
    if (!r || this.target !== id) return;
    const now = r.result?.value === 'empty' || r.result?.value === 'filled' ? r.result.value : undefined;
    if (now === this.signin.get(id)) return;
    if (now) this.signin.set(id, now);
    else this.signin.delete(id);
    this.pushState();
  }


  /** The shown tab gets the pins of its page and task (drawn in the page itself, so they follow scrolling). */
  private async paintPins() {
    const s = this.session;
    const t = this.target ? this.tabs.get(this.target) : undefined;
    if (!s || !this.cdp || !t) return;
    const task = tabTask(this.profile, t.id).task;
    const list = this.pins.filter((p) => samePage(p.url, t.url) && (!task || p.task === task)).map((p) => ({ n: p.n, selector: p.selector, rect: p.rect, note: p.note }));
    await this.cdp.call('Runtime.evaluate', { expression: `(${PINS_JS})(${JSON.stringify(list)})` }, s, 3_000).catch(() => {});
  }

  private pinsChanged() {
    this.saveKept();
    this.broadcast({ t: 'pins', list: this.pins });
    void this.paintPins();
  }

  /** The files pages downloaded (browserdownloads.ts), newest last. */
  private downloads: Download[] = [];
  setDownloads(list: Download[]) {
    this.downloads = list;
    this.broadcast({ t: 'downloads', list });
  }

  /** The agent steps of this browser, newest last (the replay strip; kept in a file, see keptFile). */

  /** An agent call that changed a page ended: keep a small picture of that tab, so the person can see what happened. */
  recordStep(task: string, tool: string, targetId: string) {
    const step: Step = { id: ++this.stepSeq, task, tool, at: Date.now(), url: this.tabs.get(targetId)?.url ?? '', target: targetId };
    void (async () => {
      // Let the page paint the result of the action first.
      await new Promise((r) => setTimeout(r, 350));
      step.thumb = (await this.thumb(targetId).catch(() => null)) ?? undefined;
      step.url = this.tabs.get(targetId)?.url ?? step.url;
      this.steps.push(step);
      if (this.steps.length > STEP_KEEP) this.steps.splice(0, this.steps.length - STEP_KEEP);
      this.saveKept();
      this.broadcast({ t: 'step', step });
    })();
  }

  /** A small JPEG of a tab (any tab, also one nobody views). */
  private async thumb(targetId: string): Promise<string | null> {
    await this.ensure();
    const cdp = this.cdp!;
    const { sessionId } = await cdp.call<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
    try {
      const m = await cdp.call<{ cssVisualViewport: { clientWidth: number; clientHeight: number; pageX: number; pageY: number } }>('Page.getLayoutMetrics', {}, sessionId, 3_000);
      const vv = m.cssVisualViewport;
      const scale = Math.min(1, STEP_THUMB_W / Math.max(1, vv.clientWidth));
      const clip = { x: vv.pageX, y: vv.pageY, width: vv.clientWidth, height: vv.clientHeight, scale };
      const shot = await cdp.call<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality: 55, clip }, sessionId, 5_000);
      return shot.data;
    } finally {
      void cdp.call('Target.detachFromTarget', { sessionId }).catch(() => {});
    }
  }

  /** A tab got another task (tab-tasks): the viewers' tab list shows it. */
  tabsChanged() {
    this.pushState();
  }

  /** A viewer connected (the ticket was checked by the caller). */
  add(ws: WebSocket, initialUrl?: string) {
    const v: Viewer = { ws, fit: null };
    this.viewers.add(v);
    this.timer ??= setInterval(() => {
      this.checkAgent();
      if (++this.ticks % 3 === 0) void this.checkSignin();
    }, 1_000);
    this.timer.unref();
    ws.on('message', (d) => {
      let m: any;
      try {
        m = JSON.parse(d.toString());
      } catch {
        return;
      }
      // A confirmed frame: handled at once, never behind clicks in the queue. The newest waiting frame may go.
      if (m?.t === 'ack') {
        v.inflight = Math.max(0, (v.inflight ?? 0) - 1);
        if (v.pending && ws.readyState === WebSocket.OPEN && v.inflight < FRAMES_IN_FLIGHT) {
          v.inflight++;
          ws.send(v.pending);
          if (v.pendingW) v.picW = v.pendingW;
          v.pending = null;
        }
        return;
      }
      // The address bar: suggestions from the profile's history (answered at once, never behind clicks), and a page
      // removed from them (Shift+Delete).
      if (m?.t === 'suggest') {
        const id = m.id;
        void suggestFor(DATA_DIR, this.profile, path.join(BROWSER_DIR, 'profiles', this.profile), String(m.q ?? '')).then(
          (list) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ t: 'suggest', id, list })),
          () => {},
        );
        return;
      }
      if (m?.t === 'forget') {
        hide(DATA_DIR, this.profile, m.url);
        return;
      }
      if (m?.t === 'size' && m.ack === true) v.acks = true;
      // Pointer moves come many per second (a phone reports up to 120): while one is handled, only the newest waits
      // and goes next, so no backlog builds up behind a slow page and the finger's last position is never lost (it
      // was dropped before: a drag stopped short of where the finger ended).
      const move = (m?.t === 'mouse' && m.type === 'mouseMoved') || (m?.t === 'touch' && m.type === 'touchMove');
      const run = (msg: any, isMove: boolean) =>
        void this.queue(() => {
          if (this.wheelWait?.m === msg) this.wheelWait = null;
          return this.input(v, msg);
        })
          .catch((e: Error) => {
            if (!isMove && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'error', text: e.message.split('\n')[0] }));
          })
          .finally(() => {
            if (!isMove) return;
            this.moving = false;
            const next = this.nextMove;
            this.nextMove = null;
            next?.();
          });
      if (move) {
        if (this.moving) {
          this.nextMove = () => {
            this.moving = true;
            run(m, true);
          };
          return;
        }
        this.moving = true;
        return run(m, true);
      }
      // Anything else keeps its order: a waiting move goes first (a touchEnd never lands before the last move).
      if (this.nextMove) {
        const next = this.nextMove;
        this.nextMove = null;
        next();
      }
      // Scroll steps (a phone's pan when zoomed in): one that still waits takes the new step's distance.
      if (m?.t === 'wheel') {
        const w = this.wheelWait;
        const dx = Number(m.dx) || 0;
        const dy = Number(m.dy) || 0;
        // At most WHEEL_STEP per step: Chrome scrolls one wheel event by a screen height at most (a merged burst
        // stopped short). Beyond it a new step queues: the backlog grows with the distance, not the finger's events.
        if (w && w.v === v && Math.abs(w.m.dx + dx) <= WHEEL_STEP && Math.abs(w.m.dy + dy) <= WHEEL_STEP) {
          w.m.dx += dx;
          w.m.dy += dy;
          return;
        }
        const msg = { ...m, dx: Number(m.dx) || 0, dy: Number(m.dy) || 0 };
        this.wheelWait = { v, m: msg };
        return run(msg, false);
      }
      this.wheelWait = null; // a later scroll step must not jump ahead of this message
      run(m, false);
    });
    ws.on('close', () => void this.queue(() => this.remove(v)));
    // A dropped connection (phone switching networks) emits 'error' before 'close'; never let it throw.
    ws.on('error', () => ws.terminate());
    void this.queue(async () => {
      await this.ensure();
      const url = initialUrl ? navUrl(initialUrl) : null;
      if (url && url !== 'about:blank') await this.tabFor(url, null);
      else if (!this.target || !this.tabs.has(this.target)) await this.pickTab();
      else await this.startCast();
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify(this.state()));
      if (this.pins.length) ws.send(JSON.stringify({ t: 'pins', list: this.pins }));
      if (this.downloads.length) ws.send(JSON.stringify({ t: 'downloads', list: this.downloads }));
      if (this.steps.length) ws.send(JSON.stringify({ t: 'steps', steps: this.steps.slice(-40) }));
      if (this.lastFrame) {
        v.picW = this.lastFrame.w;
        ws.send(JSON.stringify(this.lastFrame));
      }
    }).catch((e: Error) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'error', text: e.message }));
    });
  }

  private async remove(v: Viewer) {
    this.viewers.delete(v);
    if (v.vid) await this.video.remove(v.vid);
    const hadFit = !!v.fit;
    this.syncPause();
    if (this.viewers.size === 0) {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      // Nobody watches: stop the screencast, keep the tab. Agents go on (a pause by the person ends with the view).
      this.manualPause = false;
      this.takenFrom = null;
      this.syncPause();
      if (this.cdp && this.session && this.casting) await this.cdp.call('Page.stopScreencast', {}, this.session).catch(() => {});
      if (this.cdp && this.session) {
        // Nobody watches: the tab is the plain desktop Chrome again (agents see what they always see).
        await this.cdp.call('Emulation.clearDeviceMetricsOverride', {}, this.session).catch(() => {});
        if (hadFit) await this.cdp.call('Emulation.setTouchEmulationEnabled', { enabled: false }, this.session).catch(() => {});
        if (this.uaMobile && this.chromeMajor) await this.cdp.call('Emulation.setUserAgentOverride', uaOverride(this.chromeMajor, false), this.session).catch(() => {});
        this.uaMobile = null;
        this.metricsKey = '';
      }
      this.casting = false;
      this.lastFrame = null;
      this.touchActive = false;
      this.touchK = null;
    } else if (hadFit) {
      await this.applyFit();
    }
    this.pushState();
  }

  /** The page asked for files: remember the input and tell the viewers (with its accept list). */
  private async openChooser(session: string, backendNodeId: number, multiple: boolean) {
    let accept = '';
    if (this.cdp) {
      const node = await this.cdp.call<{ object?: { objectId?: string } }>('DOM.resolveNode', { backendNodeId }, session, INPUT_MS).catch(() => null);
      const id = node?.object?.objectId;
      if (id) {
        const r = await this.cdp.call<{ result?: { value?: string } }>('Runtime.callFunctionOn', { objectId: id, functionDeclaration: 'function () { return this.accept || ""; }', returnByValue: true }, session, INPUT_MS).catch(() => null);
        accept = (r?.result?.value ?? '').slice(0, 300);
      }
    }
    if (this.session !== session) return;
    this.chooser = { session, backendNodeId, multiple, accept };
    this.pushState();
  }

  /** One piece of a file from a viewer (base64, in order); written to a private temp folder, never logged. */
  private uploadChunk(v: Viewer, m: any) {
    if (typeof m.id !== 'string' || !/^[\w-]{1,64}$/.test(m.id) || typeof m.data !== 'string') return;
    v.uploads ??= new Map();
    let u = v.uploads.get(m.id);
    if (!u) {
      const dir = fs.mkdtempSync(path.join(uploadRoot(), 'taskdesk-upload-'));
      fs.chmodSync(dir, 0o700);
      const name = (typeof m.name === 'string' ? path.basename(m.name) : '').replace(/[\u0000-\u001f/\\]/g, '').slice(0, 120) || 'file';
      u = { path: path.join(dir, name), bytes: 0 };
      v.uploads.set(m.id, u);
      const gone = u.path;
      setTimeout(() => fs.rmSync(path.dirname(gone), { recursive: true, force: true }), UPLOAD_KEEP_MS).unref();
    }
    const buf = Buffer.from(m.data, 'base64');
    if (u.bytes + buf.length > UPLOAD_MAX) throw new Error(`Files up to ${UPLOAD_MAX / 1024 / 1024} MB.`);
    fs.appendFileSync(u.path, buf, { mode: 0o600 });
    u.bytes += buf.length;
  }

  /** The viewer's chosen files go into the page's file input (none: the choice was cancelled). */
  private async setFiles(v: Viewer, ids: unknown) {
    const c = this.chooser;
    this.chooser = null;
    this.pushState();
    const list = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
    const files = list.map((id) => v.uploads?.get(id)?.path).filter((x): x is string => !!x && fs.existsSync(x));
    for (const id of list) v.uploads?.delete(id);
    if (!c || !this.cdp || c.session !== this.session || !files.length) return;
    await this.cdp.call('DOM.setFileInputFiles', { files: c.multiple ? files : files.slice(0, 1), backendNodeId: c.backendNodeId }, c.session, INPUT_MS);
  }

  /** Measures `inputK` with one pointer move to the spot about to be used (only in the phone layout). */
  private async inputFactor(s: string, x: number, y: number, touch = false): Promise<number> {
    if (!this.fitOf() || !this.cdp) return 1;
    if (this.inputK !== null) return this.inputK;
    const px = Math.max(x, 50), py = Math.max(y, 50);
    if (touch) return (this.inputK = await this.touchFactor(s, px, py));
    // Two moves: Chrome sends no event for a move to where the pointer already is (the last measure was there).
    await this.cdp.call('Runtime.evaluate', { expression: `window.__taskdeskK = null; if (!window.__taskdeskKOn) { window.__taskdeskKOn = true; addEventListener('mousemove', (e) => { window.__taskdeskK = [e.clientX, e.clientY]; }, { capture: true, passive: true }); }` }, s, INPUT_MS).catch(() => {});
    await this.cdp.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px + 13, y: py + 13, button: 'none', buttons: 0 }, s, INPUT_MS).catch(() => {});
    await this.cdp.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py, button: 'none', buttons: 0 }, s, INPUT_MS).catch(() => {});
    const r = await this.cdp.call<{ result?: { value?: [number, number] | null } }>('Runtime.evaluate', { expression: '(() => { const v = window.__taskdeskK; delete window.__taskdeskK; return v; })()', returnByValue: true }, s, INPUT_MS).catch(() => null);
    const v = r?.result?.value;
    let k = Array.isArray(v) && v[0] > 0 ? v[0] / px : 1;
    if (!(k > 0.15 && k < 1.5) || Math.abs(k - 1) < 0.05) k = 1;
    this.inputK = k;
    return k;
  }

  /**
   * Chrome can scale touches differently from the mouse (in CI taps landed at a third while clicks were right): one
   * probe touch (start + cancel) the page never sees: a capture listener on the window records it and stops it.
   */
  private async touchFactor(s: string, px: number, py: number): Promise<number> {
    const cdp = this.cdp!;
    // Probes until two in a row agree (at most 4): the first touch after a page or layout change can land unscaled
    // while every later touch is scaled (the test caught a probe at the right spot and the real tap at a third of it).
    let k = 1;
    let prev = NaN;
    for (let i = 0; i < 4; i++) {
      // Two painted frames first: a layout change (the phone fit) reaches touch input only after the compositor ran.
      await cdp.call('Runtime.evaluate', { expression: 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))', awaitPromise: true }, s, 1_000).catch(() => {});
      await cdp.call('Runtime.evaluate', { expression: TOUCH_PROBE_JS }, s, INPUT_MS).catch(() => {});
      await cdp.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: px, y: py, id: 0 }] }, s, INPUT_MS).catch(() => {});
      await cdp.call('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }, s, INPUT_MS).catch(() => {});
      const r = await cdp.call<{ result?: { value?: [number, number] | null } }>('Runtime.evaluate', { expression: '(() => { const v = window.__taskdeskT; window.__taskdeskTOn = false; delete window.__taskdeskT; return v; })()', returnByValue: true }, s, INPUT_MS).catch(() => null);
      const v = r?.result?.value;
      k = Array.isArray(v) && v[0] > 0 ? v[0] / px : 1;
      if (!(k > 0.15 && k < 1.5) || Math.abs(k - 1) < 0.05) k = 1;
      if (Math.abs(k - prev) < 0.02) break;
      prev = k;
    }
    return k;
  }

  /**
   * A moment after a tap, tell this viewer whether a text field has the focus now. Outside the input queue:
   * a slow page never holds the next tap. The field's content is never read.
   */
  private reportFocus(v: Viewer) {
    setTimeout(() => {
      const s = this.session;
      if (!this.cdp || !s || v.ws.readyState !== WebSocket.OPEN) return;
      void this.cdp
        .call<{ result?: { value?: { editable?: boolean; kind?: string; frame?: boolean } } }>('Runtime.evaluate', { expression: FOCUS_JS, returnByValue: true }, s, 2_000)
        .then((r) => {
          const f = r?.result?.value;
          if (!f || this.session !== s || v.ws.readyState !== WebSocket.OPEN) return;
          v.ws.send(JSON.stringify({ t: 'focus', editable: !!f.editable, kind: f.editable ? (f.kind ?? 'text') : undefined, frame: !!f.frame }));
        })
        .catch(() => {});
    }, 150).unref();
  }

  private async input(v: Viewer, m: any) {
    await this.ensure();
    if (!this.cdp) return;
    const s = this.session;
    const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
    // A point on the picture → CSS pixels of the page.
    // A tap right after a new page or size: the page's width is read first (else the tap used the raw picture point).
    if (s && ['mouse', 'touch', 'wheel', 'contextmenu'].includes(m?.t) && (this.cssW <= 0 || this.cssForW !== this.metaW)) await this.refreshCss(s);
    const k0 = this.cssPerPicture(v);
    if (['mouse', 'touch', 'wheel', 'contextmenu', 'text', 'key'].includes(m?.t)) this.lastInputAt = Date.now();
    // A capture that started before this input: let it end first. It changes Chrome's input scaling for a moment, so a
    // tap measured during it (inputFactor) and sent after it landed at a third of the spot. No new capture starts now
    // (sendStill waits for calm after lastInputAt).
    if (this.stillRunning && ['mouse', 'touch', 'wheel', 'contextmenu'].includes(m?.t)) await this.stillRunning;
    // A new touch or click in the phone layout measures Chrome's input factor fresh (a screenshot by anyone, an agent
    // too, can change it between two taps); moves of the same touch use it.
    if ((m?.t === 'touch' && m.type === 'touchStart') || (m?.t === 'mouse' && m.type === 'mousePressed') || m?.t === 'contextmenu') this.inputK = null;
    const css = (x: unknown) => num(x) * k0;
    // Positions also undo Chrome's input factor (see inputK); measured at the message's point.
    // Never probe during touchMove: touchFactor dispatches touchStart+touchCancel, which would abort an active drag
    // if a concurrent screenshot cleared inputK between touchStart and touchMove.
    const firstPoint = m?.t === 'touch' && Array.isArray(m.points) && m.points[0] ? m.points[0] : m;
    const k =
      m?.t === 'touch' && m.type === 'touchMove'
        ? (this.touchK ?? this.inputK ?? 1)
        : s && ['mouse', 'touch', 'wheel', 'contextmenu'].includes(m?.t) && (m.t !== 'touch' || m.type === 'touchStart')
          ? await this.inputFactor(s, css(firstPoint?.x), css(firstPoint?.y), m.t === 'touch')
          : 1;
    if (m?.t === 'touch') {
      if (m.type === 'touchStart' && Array.isArray(m.points) && m.points.length > 0) {
        this.touchActive = true;
        this.touchK = k;
      } else if (m.type === 'touchEnd' || m.type === 'touchCancel') {
        this.touchActive = false;
        this.touchK = null;
      }
    }
    const pos = (x: unknown) => css(x) / k;
    switch (m?.t) {
      case 'pin': {
        if (typeof m.task !== 'string' || typeof m.url !== 'string' || typeof m.selector !== 'string') return;
        const n = Math.max(0, ...this.pins.filter((p) => p.task === m.task && samePage(p.url, m.url)).map((p) => p.n)) + 1;
        const r = m.rect ?? {};
        this.pins.push({ id: ++this.pinSeq, task: m.task, url: m.url, selector: m.selector.slice(0, 500), note: String(m.note ?? '').slice(0, 500), n, rect: { x: num(r.x), y: num(r.y), w: num(r.w), h: num(r.h) } });
        if (this.pins.length > 200) this.pins.splice(0, this.pins.length - 200);
        this.pinsChanged();
        return;
      }
      case 'unpin': {
        // One pin (id), or every pin of a task on a page.
        this.pins = this.pins.filter((p) => (typeof m.id === 'number' ? p.id !== m.id : !(p.task === m.task && samePage(p.url, m.url))));
        this.pinsChanged();
        return;
      }
      case 'getdownload': {
        // A finished download, to save on the person's device.
        const d = this.downloads.find((x) => x.id === m.id && x.state === 'done' && x.path);
        if (!d?.path || !fs.existsSync(d.path)) throw new Error('That file is gone.');
        if (fs.statSync(d.path).size > SEND_MAX) throw new Error(`Files up to ${SEND_MAX / 1024 / 1024} MB; this one stays on the server: ${d.path}`);
        if (v.ws.readyState === WebSocket.OPEN) v.ws.send(JSON.stringify({ t: 'file', id: d.id, name: d.name, data: fs.readFileSync(d.path).toString('base64') }));
        return;
      }
      case 'mouse': {
        if (!s) return;
        const type = ['mousePressed', 'mouseReleased', 'mouseMoved'].includes(m.type) ? m.type : null;
        if (!type) return;
        const button = ['left', 'right', 'middle'].includes(m.button) ? m.button : 'left';
        if (type === 'mouseReleased' && v.focus) this.reportFocus(v);
        if (type === 'mouseMoved') this.probeCursor(v, s, css(m.x), css(m.y));
        return this.cdp.call('Input.dispatchMouseEvent', { type, x: pos(m.x), y: pos(m.y), button: type === 'mouseMoved' ? 'none' : button, buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : Math.max(1, Math.min(3, num(m.clickCount) || 1)) }, s, INPUT_MS);
      }
      case 'touch': {
        // A finger on the phone, as a real touch: the page scrolls, swipes, drags sliders and taps as on a phone.
        if (!s) return;
        const type = ['touchStart', 'touchMove', 'touchEnd', 'touchCancel'].includes(m.type) ? m.type : null;
        if (!type) return;
        const pts = Array.isArray(m.points) ? m.points.slice(0, 5).map((p: any, i: number) => ({ x: pos(p?.x), y: pos(p?.y), id: i })) : [];
        if ((type === 'touchStart' || type === 'touchMove') && !pts.length) return;
        if (type === 'touchEnd' && v.focus) this.reportFocus(v);
        return this.cdp.call('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : pts }, s, INPUT_MS);
      }
      case 'contextmenu': {
        // A long-press on the phone: a right-click (the page's own menu opens), and what is under the finger for the
        // phone's menu when the page has none (headless Chrome draws no menu of its own).
        if (!s) return;
        const x = pos(m.x), y = pos(m.y);
        const cx = css(m.x), cy = css(m.y);
        await this.cdp.call('Runtime.evaluate', { expression: CONTEXT_ARM_JS }, s, INPUT_MS).catch(() => {});
        await this.cdp.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 }, s, INPUT_MS);
        await this.cdp.call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'right', buttons: 2, clickCount: 1 }, s, INPUT_MS);
        await this.cdp.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'right', buttons: 0, clickCount: 1 }, s, INPUT_MS);
        const r = await this.cdp.call<{ result?: { value?: Record<string, unknown> } }>('Runtime.evaluate', { expression: contextInfoJs(cx, cy), returnByValue: true }, s, INPUT_MS).catch(() => null);
        const info = r?.result?.value ?? { handled: true };
        if (v.ws.readyState === WebSocket.OPEN) v.ws.send(JSON.stringify({ t: 'context', ...info }));
        return;
      }
      case 'wheel':
        if (!s) return;
        return this.cdp.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: pos(m.x), y: pos(m.y), deltaX: css(m.dx), deltaY: css(m.dy) }, s, INPUT_MS);
      case 'text': // typed text and pasted keys: straight into the focused field, never stored or logged
        if (!s || typeof m.text !== 'string' || !m.text) return;
        return this.cdp.call('Input.insertText', { text: m.text.slice(0, 20_000) }, s, INPUT_MS);
      case 'key': {
        if (!s || typeof m.key !== 'string' || !(m.key in SPECIAL)) return;
        const mods = (m.shift ? 8 : 0) | (m.ctrl ? 2 : 0) | (m.alt ? 1 : 0) | (m.meta ? 4 : 0);
        const base = { key: m.key, code: m.key, windowsVirtualKeyCode: SPECIAL[m.key], modifiers: mods };
        await this.cdp.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base }, s, INPUT_MS);
        if (m.key === 'Enter') await this.cdp.call('Input.dispatchKeyEvent', { type: 'char', ...base, text: '\r' }, s, INPUT_MS);
        return this.cdp.call('Input.dispatchKeyEvent', { type: 'keyUp', ...base }, s, INPUT_MS);
      }
      case 'shortcut': {
        // Select all / undo / redo in the remote page (Ctrl on Linux).
        if (!s || !['a', 'z', 'y'].includes(m.key)) return;
        const code = `Key${m.key.toUpperCase()}`;
        const vk = m.key.toUpperCase().charCodeAt(0);
        await this.cdp.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: m.key, code, windowsVirtualKeyCode: vk, modifiers: 2 | (m.shift ? 8 : 0), commands: m.key === 'a' ? ['selectAll'] : m.key === 'z' ? ['undo'] : ['redo'] }, s);
        return this.cdp.call('Input.dispatchKeyEvent', { type: 'keyUp', key: m.key, code, windowsVirtualKeyCode: vk, modifiers: 2 }, s);
      }
      case 'nav': {
        // Like Chrome: an address opens, anything else is a Google search.
        const raw = typeof m.url === 'string' ? m.url.trim() : '';
        const direct = navUrl(raw);
        // Another scheme (javascript:, file:, chrome:) stays refused; only plain words become a search.
        if (!direct && /^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[a-z0-9.-]+:\d+/i.test(raw)) throw new Error('Type a web address (https://…).');
        // DuckDuckGo: Google answers searches from a server address with a captcha (seen on a server).
        const url = direct ?? (raw ? `https://duckduckgo.com/?q=${encodeURIComponent(raw)}` : null);
        if (!url) return;
        if (!s) return;
        if (this.target) claimTab(this.profile, this.target, typeof m.task === 'string' ? m.task : null);
        return this.cdp.call('Page.navigate', { url }, s);
      }
      case 'back':
      case 'forward': {
        if (!s) return;
        const h = await this.cdp.call<{ currentIndex: number; entries: { id: number }[] }>('Page.getNavigationHistory', {}, s);
        const e = h.entries[h.currentIndex + (m.t === 'back' ? -1 : 1)];
        if (e) return this.cdp.call('Page.navigateToHistoryEntry', { entryId: e.id }, s);
        return;
      }
      case 'reload':
        if (!s) return;
        return this.cdp.call('Page.reload', {}, s);
      case 'shot': {
        // The screenshot button: the area the person marked (page coordinates of the view, like a click's), else
        // what is in view, as a PNG (the stream's frames are JPEGs, smaller and blurred).
        if (!s) return v.ws.send(JSON.stringify({ t: 'shot', data: null }));
        let clip: { x: number; y: number; width: number; height: number; scale: number } | undefined;
        if ([m.x, m.y, m.w, m.h].every((n) => Number.isFinite(Number(n))) && num(m.w) > 0 && num(m.h) > 0) {
          const lm = await this.cdp.call<{ cssVisualViewport: { pageX: number; pageY: number } }>('Page.getLayoutMetrics', {}, s, INPUT_MS).catch(() => null);
          const vv = lm?.cssVisualViewport ?? { pageX: 0, pageY: 0 };
          clip = { x: vv.pageX + css(m.x), y: vv.pageY + css(m.y), width: Math.min(4000, Math.max(1, css(m.w))), height: Math.min(4000, Math.max(1, css(m.h))), scale: 2 };
        }
        const shot = await this.cdp.call<{ data: string }>('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) }, s, 8_000).catch(() => null);
        return v.ws.send(JSON.stringify({ t: 'shot', data: shot?.data ?? null }));
      }
      case 'pick': {
        // The element picker: an outline at the point (hover), off, or the element's facts and picture (click).
        if (!s) return;
        const x = css(m.x);
        const y = css(m.y);
        const ev = (expression: string) => this.cdp!.call<{ result?: { value?: any } }>('Runtime.evaluate', { expression, returnByValue: true }, s, INPUT_MS);
        if (m.what === 'off') return ev(`window.__tdPick && window.__tdPick.hide()`).catch(() => {});
        await ev(PICK_JS);
        if (m.what === 'hover') return ev(`window.__tdPick.show(${x}, ${y})`).catch(() => {});
        const info = (await ev(`window.__tdPick.info(${x}, ${y})`).catch(() => null))?.result?.value ?? null;
        if (!info) return v.ws.send(JSON.stringify({ t: 'picked', info: null }));
        const pad = 8;
        const r = info.rect;
        const clip = { x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: Math.min(Math.max(1, r.w + 2 * pad), 2400), height: Math.min(Math.max(1, r.h + 2 * pad), 2400), scale: 1 };
        const shot = await this.cdp.call<{ data: string }>('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: true }, s, 8_000).catch(() => null);
        return v.ws.send(JSON.stringify({ t: 'picked', info, shot: shot?.data ?? null }));
      }
      case 'tab':
        if (typeof m.id !== 'string' || !this.tabs.has(m.id)) return;
        // claim: the app showed a tab no task owns for the open task (tabForUrl); it becomes that task's.
        if (m.claim === true && typeof m.task === 'string' && !tabTask(this.profile, m.id).task) claimTab(this.profile, m.id, m.task);
        return this.view(m.id);
      case 'newtab': {
        const url = typeof m.url === 'string' && m.url ? navUrl(m.url) : null;
        const task = typeof m.task === 'string' ? m.task : null;
        // open: the app opens an address (or the task's tab) for a task: the tab that fits (tabForUrl). Else "+" or
        // "Open in new tab": a tab of its own, but an empty tab nobody owns is reused (no pile of Google tabs).
        if (m.open !== true) {
          const empty = [...this.tabs.values()].find((t) => blankTab(t.url) && !tabTask(this.profile, t.id).task && t.id !== this.target);
          const targetId = empty?.id ?? (await this.cdp.call<{ targetId: string }>('Target.createTarget', { url: url ?? NEW_TAB_URL })).targetId;
          claimTab(this.profile, targetId, task);
          await this.view(targetId);
          if (empty && url && this.session) await this.cdp.call('Page.navigate', { url }, this.session);
          return;
        }
        return this.tabFor(url, task);
      }
      case 'closetab':
        if (typeof m.id === 'string' && this.tabs.has(m.id)) await this.cdp.call('Target.closeTarget', { targetId: m.id });
        return;
      case 'size': {
        if (m.ack === true) v.acks = true;
        // The picture area on the viewer's screen; a much smaller or larger one restarts the screencast at that size.
        if (m.focus === true) v.focus = true;
        // zoom: the person zoomed into the picture on the phone; frames get sharper (still at most 1600 px).
        v.size = { w: Math.max(200, Math.min(3000, Math.round(num(m.w)))), h: Math.max(200, Math.min(3000, Math.round(num(m.h)))), dpr: Math.max(1, Math.min(3, num(m.dpr) || 1)), zoom: Math.max(1, Math.min(5, num(m.zoom) || 1)) };
        // A new zoom or screen size: the sharp picture follows at the new size.
        if (this.lastFrame) this.scheduleStill();
        const want = this.castMax();
        if (!s || !this.casting || Math.abs(want - this.castSize) < this.castSize * 0.15) return;
        await this.cdp.call('Page.stopScreencast', {}, s).catch(() => {});
        this.casting = false;
        return this.startCast();
      }
      case 'viewport': {
        // "Fit": lay the page out for this screen (the phone's size and pixel ratio, so the picture is sharp).
        if (m.on) v.fit = { w: Math.max(200, Math.min(2000, Math.round(num(m.w)))), h: Math.max(200, Math.min(2000, Math.round(num(m.h)))), dpr: Math.max(1, Math.min(3, num(m.dpr) || 1)), mobile: !!m.mobile };
        else v.fit = null;
        const switched = await this.applyFit();
        // The other site (mobile or desktop): reload, on a switch by the person, or on opening when no agent works in
        // this tab (a reload could lose what an agent is filling in).
        const url = this.target ? this.tabs.get(this.target)?.url ?? '' : '';
        if (switched && s && /^https?:/.test(url) && (m.reload === true || !this.getMux()?.agentActive(this.target ?? undefined))) {
          await this.cdp.call('Page.reload', {}, s).catch(() => {});
        }
        // The keyboard came up or went (the phone's area changed): the field being typed into stays in sight.
        if (s && v.fit) await this.cdp.call('Runtime.evaluate', { expression: `(() => { const r = ${FOCUS_JS}; if (r.editable) { let e = document.activeElement; while (e && e.shadowRoot && e.shadowRoot.activeElement) e = e.shadowRoot.activeElement; e && e.scrollIntoView && e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } })()` }, s, 1_000).catch(() => {});
        if (s && this.casting) {
          await this.cdp.call('Page.stopScreencast', {}, s).catch(() => {});
          this.casting = false;
        }
        this.lastFrame = null;
        return this.startCast();
      }
      case 'rtc-start': {
        // The viewer can play video: a peer connection from the tab's capture to it (offer and candidates follow).
        if (v.vid) await this.video.remove(v.vid);
        v.vid = crypto.randomUUID();
        v.videoOn = false;
        const vid = v.vid;
        await this.updateVideo(true);
        if (v.vid !== vid) return; // the shown tab cannot be captured (endVideo): pictures only
        await this.video.add(vid, (sig) => {
          if (v.ws.readyState === WebSocket.OPEN && v.vid === vid) v.ws.send(JSON.stringify({ t: 'rtc', sdp: sig.sdp, candidate: sig.candidate, state: sig.state }));
        });
        return;
      }
      case 'rtc':
        if (v.vid && (m.sdp || m.candidate)) await this.video.signal(v.vid, { sdp: m.sdp, candidate: m.candidate });
        return;
      case 'rtc-playing': {
        // The video shows (or stopped): pictures only while it does not.
        v.videoOn = !!m.on && !!v.vid; // a late "playing" after endVideo would stop the pictures for good
        v.metaKey = undefined;
        const f = this.lastFrame;
        if (!f || v.ws.readyState !== WebSocket.OPEN) return;
        v.picW = f.w;
        if (v.videoOn) {
          v.metaKey = `${f.w}x${f.h}`;
          v.ws.send(JSON.stringify({ t: 'meta', w: f.w, h: f.h }));
        } else v.ws.send(JSON.stringify(f));
        return;
      }
      case 'rtc-stop':
        if (v.vid) await this.video.remove(v.vid);
        v.vid = undefined;
        v.videoOn = false;
        return;
      case 'upload': // a piece of a file for the page's file chooser
        return this.uploadChunk(v, m);
      case 'files': // the files chosen (or none) for the page's file chooser
        return this.setFiles(v, m.ids);
      case 'park': {
        // The app hides the view but keeps it connected (preloaded): it watches nothing and lays out nothing.
        v.parked = !!m.on;
        if (v.parked) {
          v.fit = null;
          // Like leaving: a pause by the person ends when nobody watches.
          if (![...this.viewers].some((x) => !x.parked)) {
            this.manualPause = false;
            this.takenFrom = null;
          }
          this.syncPause();
          await this.applyFit();
          if (this.casting && this.session && ![...this.viewers].some((x) => !x.parked)) {
            await this.cdp.call('Page.stopScreencast', {}, this.session).catch(() => {});
            this.casting = false;
          }
          return;
        }
        // Shown again: the screencast on, and a fresh picture at once (the page may have changed meanwhile).
        await this.startCast();
        void this.snapshot().catch(() => {});
        return this.pushState();
      }
      case 'pause': {
        // Take over (on) and Hand back (off), the same from every client (web, phone apps). Handing back also tells the
        // agent the tab was taken from to go on: its browser call may have ended while it waited, or its turn with it.
        const on = !!m.on;
        if (on && !this.manualPause) {
          const fallback = typeof m.task === 'string' ? m.task : this.target ? tabTask(this.profile, this.target).task : undefined;
          this.takenFrom = agentAction(this.profile)?.task ?? fallback ?? null;
        }
        const back = !on && this.manualPause ? this.takenFrom : null;
        if (!on) this.takenFrom = null;
        this.manualPause = on;
        this.syncPause();
        if (back) handBackTo(this.profile, back, typeof m.note === 'string' ? m.note : '');
        return this.pushState();
      }
      case 'refresh':
        this.lastFrame = null;
        return this.snapshot();
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// "Send login to server": cookies + local storage of one site into a profile.

export type ImportBody = { site?: unknown; cookies?: unknown; storage?: unknown; check?: unknown };
export type ImportResult = { site: string; cookies: number; dropped: number; storage: number; check: { url: string; finalUrl: string; signedOut: boolean } | null };

async function waitLoad(cdp: CdpCaller, sessionId: string, ms: number) {
  await new Promise<void>((resolve) => {
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      cdp.off('event', on);
      resolve();
    }
    function on(method: string, _p: unknown, sid?: string) {
      if (sid === sessionId && method === 'Page.loadEventFired') done();
    }
    cdp.on('event', on);
  });
}

/** Opens a background tab, runs fn with its session, closes it. */
async function withTab<T>(cdp: CdpCaller, url: string, fn: (sid: string) => Promise<T>): Promise<T> {
  const { targetId } = await cdp.call<{ targetId: string }>('Target.createTarget', { url: 'about:blank', background: true });
  try {
    const { sessionId } = await cdp.call<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
    await cdp.call('Page.enable', {}, sessionId);
    const loaded = waitLoad(cdp, sessionId, 20_000);
    await cdp.call('Page.navigate', { url }, sessionId);
    await loaded;
    return await fn(sessionId);
  } finally {
    await cdp.call('Target.closeTarget', { targetId }).catch(() => {});
  }
}

const SIGNED_OUT = /(^|[/._-])(log-?in|sign-?in|signin|auth|sso|session\/new|account\/login)([/._?-]|$)/i;

export async function importLogin(mux: CdpMux, body: ImportBody): Promise<ImportResult> {
  const site = typeof body.site === 'string' ? normSite(body.site) : null;
  if (!site) throw new Error('Pick a site, for example stripe.com.');
  const no = blockedSite(site);
  if (no) throw new Error(no);
  const raw = Array.isArray(body.cookies) ? (body.cookies as Cookie[]) : [];
  // The Mac filtered already; check again here. Cloudflare's bot cookies stay behind: they are bound to the Mac's
  // browser and IP, and here they only make the site's check loop (the server earns its own, cfsolve.ts).
  const cookies = cookiesForSite(raw, site).filter((c) => !isCloudflareCookie(c.name));
  const storage = storageForSite(Array.isArray(body.storage) ? (body.storage as StorageEntry[]) : [], site);
  if (!cookies.length && !storage.length) throw new Error(`Nothing for ${site} came along: sign in to ${site} first (the Taskdesk Chrome on the Mac, or the Taskdesk app on the phone), then send again.`);
  const { client, cdp } = await mux.caller();
  try {
    if (cookies.length) {
      try {
        await cdp.call('Storage.setCookies', { cookies });
      } catch {
        // Older Chrome builds take partitionKey in another shape: send the unpartitioned cookies only.
        await cdp.call('Storage.setCookies', { cookies: cookies.filter((c) => !c.partitionKey) });
      }
    }
    for (const e of storage) {
      await withTab(cdp, `${e.origin}/`, (sid) =>
        cdp.call('Runtime.evaluate', { expression: `(() => { const items = ${JSON.stringify(e.items)}; for (const [k, v] of items) localStorage.setItem(k, v); return items.length; })()`, returnByValue: true }, sid),
      );
    }
    let check: ImportResult['check'] = null;
    // check: the page that shows whether the login took (default the site's home page; false = no check).
    const want = body.check === false ? null : typeof body.check === 'string' ? navUrl(body.check) : `https://${site}/`;
    if (want && /^https:\/\//.test(want)) {
      const u = new URL(want);
      if (u.hostname === site || u.hostname.endsWith(`.${site}`)) {
        const finalUrl = await withTab(cdp, want, async (sid) => {
          const r = await cdp.call<{ result: { value?: string } }>('Runtime.evaluate', { expression: 'location.href', returnByValue: true }, sid);
          return r.result.value ?? want;
        });
        let signedOut = false;
        try {
          const f = new URL(finalUrl);
          signedOut = SIGNED_OUT.test(f.pathname) || (f.hostname !== u.hostname && SIGNED_OUT.test(f.hostname));
        } catch {}
        check = { url: want, finalUrl, signedOut };
      }
    }
    // Site and counts only: never names with values.
    console.log(`[browser] login for ${site} arrived: ${cookies.length} cookies, ${storage.length} storage origin(s)${check ? `, check ${check.signedOut ? 'looks signed out' : 'ok'}` : ''}`);
    return { site, cookies: cookies.length, dropped: raw.length - cookies.length, storage: storage.length, check };
  } finally {
    client.close();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The service's browsers (server mode). Single-user: the profiles of TASKDESK_BROWSER_PROFILES. Multiplayer
// (people.json): one profile per person, named by the person id; only that person sees its live view, imports logins
// into it, and only that person's agents get it.

// Tabs per task: while an agent's call to its browser runs (mcpproxy runs a browser's calls one at a time), every tab it
// touches belongs to that agent's task; a tab the person opens or navigates in the live view belongs to the task they
// are in. The live view shows a task's last tab when the person opens that task. Kept over a restart (tab-tasks.json).
type TabTask = { task: string; at: number };
const TAB_TASKS_FILE = path.join(DATA_DIR, 'browser', 'tab-tasks.json');
const tabTasks: Map<string, Map<string, TabTask>> = (() => {
  try {
    const o = JSON.parse(fs.readFileSync(TAB_TASKS_FILE, 'utf8')) as Record<string, Record<string, TabTask>>;
    return new Map(Object.entries(o).map(([k, v]) => [k, new Map(Object.entries(v))]));
  } catch {
    return new Map();
  }
})();
let saveTimer: NodeJS.Timeout | null = null;
function saveTabTasks() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const o: Record<string, Record<string, TabTask>> = {};
    for (const [k, v] of tabTasks) o[k] = Object.fromEntries(v);
    fs.promises.writeFile(TAB_TASKS_FILE, JSON.stringify(o), { mode: 0o600 }).catch(() => {});
  }, 2_000);
  saveTimer.unref();
}
/** Who tells a task's agent that the person handed the tab back (runner.ts sets it; browser.ts cannot import it). */
let handBackHook: ((profile: string, task: string, note: string) => void) | null = null;
export function onHandBack(fn: (profile: string, task: string, note: string) => void) {
  handBackHook = fn;
}
function handBackTo(profile: string, task: string, note: string) {
  try {
    handBackHook?.(profile, task, note);
  } catch {
    // a message that cannot go out never breaks the live view
  }
}

/** The task whose agent's browser call runs now, per profile (null between calls). */
const callingTask = new Map<string, string | null>();

/** mcpproxy: an agent of this task starts (task) or ends (null) a call to the browser of this profile. */
export function setCallingTask(profile: string, task: string | null, tool?: string) {
  const was = agentActions.get(profile);
  const touched = lastTouched.get(profile);
  if (!task && callingTask.get(profile) && was && touched && STEP_TOOL(was.tool)) profiles.get(profile)?.view.recordStep(was.task, was.tool, touched);
  lastTouched.delete(profile);
  callingTask.set(profile, task);
  // The live view's activity line: which task's agent does what, and when it last did.
  if (task) {
    agentActions.set(profile, { task, tool: tool ?? 'browser', at: Date.now() });
    profiles.get(profile)?.view.tabsChanged();
  }
}
/** The last browser tool an agent ran, per profile (the live view's activity line). */
const agentActions = new Map<string, { task: string; tool: string; at: number }>();
const agentAction = (profile: string) => {
  const a = agentActions.get(profile);
  return a && Date.now() - a.at < 15_000 ? a : null;
};

/** The tab now belongs to this task (a tab of no task stays without). */
export function claimTab(profile: string, targetId: string, task: string | null) {
  if (!task) return;
  let m = tabTasks.get(profile);
  if (!m) tabTasks.set(profile, (m = new Map()));
  const was = m.get(targetId);
  const now = Date.now();
  // Same task within a few seconds: no new state for the viewers (agents touch a tab many times a second).
  if (was?.task === task && now - was.at < 5_000) return;
  m.set(targetId, { task, at: now });
  saveTabTasks();
  profiles.get(profile)?.view.tabsChanged();
}

/** The tab belongs to no task any more (a done task's kept tab that went blank, browsertabs.ts tabsToBlank). */
function releaseTab(profile: string, targetId: string) {
  if (!tabTasks.get(profile)?.delete(targetId)) return;
  saveTabTasks();
  profiles.get(profile)?.view.tabsChanged();
}

/** The tab the running agent call used last (its step's picture), per profile. */
const lastTouched = new Map<string, string>();
/** Tools that change a page (a step in the replay strip); reading tools are left out. */
const STEP_TOOL = (tool: string) => !/^(list_|get_|take_|performance_|lighthouse|wait_for|select_page)/.test(tool.replace(/^mcp__\w+__/, ''));

function touchedBy(profile: string, targetId: string) {
  tabActivity(profile).touch(targetId);
  if (callingTask.get(profile)) lastTouched.set(profile, targetId);
  claimTab(profile, targetId, callingTask.get(profile) ?? null);
}

/** The task of a tab and when it was last used for it. */
function tabTask(profile: string, targetId: string): { task?: string; at?: number } {
  const t = tabTasks.get(profile)?.get(targetId);
  return t ? { task: t.task, at: t.at } : {};
}

/** The hint card of hardsites.ts for the task of the tab an agent navigates (no home IP yet, a site on the list). */
function hardSiteSeen(profile: string, target: string, url: string) {
  try {
    const task = tabTask(profile, target).task;
    if (!task || !/^https?:/i.test(url)) return;
    const host = new URL(url).hostname.toLowerCase();
    hardSiteHint(task, siteOf(host), host);
  } catch {
    /* a hint is never worth a failed navigation */
  }
}

/** How long a block page must stay before its card goes up: Cloudflare's check often passes by itself or by cfsolve. */
const BLOCK_SETTLE_MS = 20_000;

/**
 * Block pages in a task's tab (siteblock.ts): a page whose title is a bot check's or an access-denied page, still there
 * after BLOCK_SETTLE_MS, puts the blocked-site card up in the tab's task. Only titles (Target events): nothing runs in
 * the page, so bot checks see nothing of it.
 */
async function watchBlocks(profile: string, mux: CdpMux) {
  const { client, cdp } = await mux.caller('internal');
  const waiting = new Set<string>();
  const titleOf = async (id: string) => {
    const { targetInfos } = await cdp.call<{ targetInfos: { targetId: string; title: string; url: string }[] }>('Target.getTargets');
    return targetInfos.find((x) => x.targetId === id);
  };
  cdp.on('event', (method: string, params: any) => {
    if (method !== 'Target.targetCreated' && method !== 'Target.targetInfoChanged') return;
    const t = params?.targetInfo;
    if (t?.type !== 'page' || !/^https?:\/\//.test(t.url ?? '') || waiting.has(t.targetId) || !blockOfTitle(t.title ?? '')) return;
    if (!tabTask(profile, t.targetId).task) return;
    waiting.add(t.targetId);
    setTimeout(() => {
      void titleOf(t.targetId)
        .then((now) => {
          const how = now && blockOfTitle(now.title);
          const task = tabTask(profile, t.targetId).task;
          if (how && task) siteBlocked(task, now.url, how);
        })
        .catch(() => {})
        .finally(() => waiting.delete(t.targetId));
    }, BLOCK_SETTLE_MS).unref();
  });
  mux.once('dead', () => client.close());
  await cdp.call('Target.setDiscoverTargets', { discover: true });
}

/** A tab opened again after a restart (browsertabs.ts) gets the task and time it had before. */
function restoreTabTask(profile: string, targetId: string, task: string | undefined, at: number | undefined) {
  if (!task) return;
  let m = tabTasks.get(profile);
  if (!m) tabTasks.set(profile, (m = new Map()));
  m.set(targetId, { task, at: at ?? Date.now() });
  saveTabTasks();
  profiles.get(profile)?.view.tabsChanged();
}

/** A tab that is gone has no task any more. */
function forgetTab(profile: string, targetId: string) {
  if (tabTasks.get(profile)?.delete(targetId)) saveTabTasks();
}

/** When each tab was last used, per profile (closing unused tabs, browsertabs.ts). */
const activities = new Map<string, TabActivity>();
function tabActivity(profile: string): TabActivity {
  let a = activities.get(profile);
  if (!a) activities.set(profile, (a = new TabActivity(path.join(DATA_DIR, 'browser', `tab-activity-${profile}.json`))));
  return a;
}
/** Closes the tabs nobody needs any more, per profile (set while its Chrome runs). */
const sweepers = new Map<string, () => Promise<number>>();
/** A task's tabs close when it is archived or deleted (the idle times are in browsertabs.ts). */
const taskDone = (task: string) => {
  const t = getTask(task);
  return !t || t.status === 'archived';
};
/** The tasks with an open approval, read at most every 10 s (one sweep asks for every tab). */
let approvals = { at: 0, ids: new Set<string>() };
/** What a tab's task does (browsertabs.ts): busy (working, an open card or approval: 24 h, never by the cap), scheduled
 *  (a Bot, a running workflow, a reminder: 6 h), else idle (finished or nothing open: 1 h, and the cap). */
const taskKind = (task: string): TabTaskKind => {
  if (Date.now() - approvals.at > 10_000) approvals = { at: Date.now(), ids: openApprovalTaskIds() };
  return taskKindOf(getTask(task), approvals.ids.has(task));
};
let sweepSoon: NodeJS.Timeout | null = null;
function sweepAllSoon(ms = 3_000) {
  if (sweepSoon) return;
  sweepSoon = setTimeout(() => {
    sweepSoon = null;
    for (const [name, sweep] of sweepers) void sweep().catch((e) => console.error(`[browser ${name}] closing tabs: ${(e as Error).message}`));
  }, ms);
  sweepSoon.unref();
}

/** Frames (a tab's main frame id is the tab's id) with a download running, per profile: their tabs are never frozen. */
const downloading = new Map<string, string[]>();
/** The idle-tab freezer per profile (tabfreeze.ts). */
const freezers = new Map<string, TabFreezer>();
/** Tabs never to freeze now: the one someone watches, the one a running agent call uses, a download's tab. */
function freezeKeep(profile: string, view: LiveView): string[] {
  const keep = [...view.inUse(), ...(downloading.get(profile) ?? [])];
  const touched = lastTouched.get(profile);
  if (callingTask.get(profile) && touched) keep.push(touched);
  return keep;
}

type Profile = { name: string; browser: ServerBrowser; view: LiveView; endpoint: Endpoint | null };
const profiles = new Map<string, Profile>();
let missing: string | null = null;
const tickets = new Map<string, { profile: string; person: PersonId | null; until: number; url?: string }>();

export const BROWSER_DIR = path.join(DATA_DIR, 'browser');
/** Where the Mac's tunnel puts its socket (/srv/taskdesk/run/mac-chrome.sock next to the data folder). */
export const MAC_SOCKET = process.env.TASKDESK_MAC_BROWSER_SOCKET ?? path.join(path.dirname(DATA_DIR), 'run', 'mac-chrome.sock');

/** Profile names from TASKDESK_BROWSER_PROFILES (comma or space list), default "default". */
export function profileNames(env: NodeJS.ProcessEnv = process.env): string[] {
  const list = (env.TASKDESK_BROWSER_PROFILES ?? 'default')
    .split(/[\s,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[a-z0-9][a-z0-9_-]{0,31}$/.test(s));
  return list.length ? [...new Set(list)] : ['default'];
}

/** Multiplayer: one profile per person (the person id), the first admin first (it holds the Mac's shared Chrome). */
export function personProfiles(people: Person[]): string[] {
  const admin = people.find((p) => p.admin);
  return [...(admin ? [admin.id] : []), ...people.filter((p) => p !== admin).map((p) => p.id)];
}

/** The profiles this service runs: per person in multiplayer, else TASKDESK_BROWSER_PROFILES. */
export function activeProfileNames(): string[] {
  return isMultiplayer() ? personProfiles(listPeople()) : profileNames();
}

/**
 * First multiplayer start: the single-user "default" profile (its sign-ins) becomes the first admin's profile. It is
 * copied, not moved: "default" stays as it was (a backup, and what single-user mode uses again without people.json).
 * Runs only while the admin has no profile yet. Returns true when it copied.
 */
export function migrateDefaultProfile(profilesDir: string, adminId: string): boolean {
  const from = path.join(profilesDir, 'default');
  const to = path.join(profilesDir, adminId);
  if (adminId === 'default' || !fs.existsSync(from) || fs.existsSync(to)) return false;
  const tmp = `${to}.migrating-${process.pid}`;
  fs.rmSync(tmp, { recursive: true, force: true });
  // Chrome's singleton lock files point at the old process; a socket cannot be copied anyway.
  fs.cpSync(from, tmp, { recursive: true, filter: (src) => !/^Singleton(Lock|Socket|Cookie)$/.test(path.basename(src)) });
  fs.chmodSync(tmp, 0o700);
  fs.renameSync(tmp, to);
  return true;
}

export const browserOff = (env: NodeJS.ProcessEnv = process.env) => /^(0|off|false|no)$/i.test(env.TASKDESK_BROWSER?.trim() ?? '');

/** Starts every profile's Chrome and its agent endpoint (server mode, at service start). */
export async function startBrowsers() {
  if (browserOff()) return;
  const bin = findChrome();
  if (!bin) {
    missing = 'No Chrome on this server: run install-server.sh again (it installs Google Chrome, or Playwright Chromium on arm64).';
    console.error(`[browser] ${missing}`);
    return;
  }
  // When the service ends, Chrome ends too: on SIGTERM/SIGINT closed properly (Browser.close, so fresh sign-ins are
  // saved), at most 8 s; on any other exit SIGTERM. systemd would kill it anyway. In server mode index.ts has its own
  // SIGTERM/SIGINT handler (drain first), which calls stopBrowsers itself; the handler here is for other entry points.
  const killAll = () => {
    for (const p of profiles.values()) {
      try {
        if (!p.browser.opts.host) p.browser.proc?.kill('SIGTERM');
      } catch {}
    }
  };
  process.once('exit', killAll);
  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    if (process.listenerCount(sig) === 0)
      process.once(sig, () => {
        void Promise.race([stopBrowsers(), new Promise((r) => setTimeout(r, 8_000))]).finally(() => {
          killAll();
          process.exit(sig === 'SIGTERM' ? 143 : 130);
        });
      });
  }
  fs.mkdirSync(path.join(BROWSER_DIR, 'profiles'), { recursive: true, mode: 0o700 });
  fs.chmodSync(BROWSER_DIR, 0o700);
  // Closing tabs nobody needs any more: every few minutes, and soon after a task is archived or deleted.
  setInterval(() => sweepAllSoon(0), TAB_SWEEP_MS).unref();
  onChange((msg) => {
    const e = msg as { type?: string; task?: { status?: string } };
    if ((e.type === 'task' && e.task?.status === 'archived') || e.type === 'task-deleted') sweepAllSoon();
  });
  const sandbox = !/^(0|off|false|no)$/i.test(process.env.TASKDESK_BROWSER_SANDBOX?.trim() ?? '');
  const names = activeProfileNames();
  if (isMultiplayer()) {
    const admin = listPeople().find((p) => p.admin);
    try {
      if (admin && migrateDefaultProfile(path.join(BROWSER_DIR, 'profiles'), admin.id)) console.log(`[browser] the default profile was copied to ${admin.id}'s profile (default kept)`);
    } catch (e) {
      console.error(`[browser] could not copy the default profile to ${admin?.id}: ${(e as Error).message}`);
    }
  }
  // The browser host (taskdesk-browser.service, browserhost.ts) keeps Chrome running through a restart of this
  // service (every deploy). Without it (a Mac, a test instance, an older install) the service starts Chrome itself.
  const host = (await hostUp()) ? hostSocket() : null;
  if (host) console.log(`[browser] using the browser host (${host}): Chrome keeps running through service restarts`);
  // The local proxy (browserproxy.ts) before the first Chrome: its flags point at it.
  localProxyHost = host;
  await applyProxyConfig().catch((e) => console.error(`[browser] local proxy: ${(e as Error).message}; the routes go into a PAC script (a route change then needs a browser restart)`));
  // A home IP (homeip.ts) gets the recommended sites of hardsites.ts once per list version.
  try {
    if (seedHomeIp().length) await applyBrowserNetwork();
  } catch (e) {
    console.error(`[browser] home IP list: ${(e as Error).message}`);
  }
  for (const name of names) {
    if (profiles.has(name)) continue;
    // A real window on a virtual screen when Xvfb is there: the panel's video then follows its size (xdisplay.ts).
    const xvfb = xvfbBin();
    const display = !host && xvfb ? await startDisplay(xvfb, (l) => console.error(l)) : null;
    const windowed = host ? !!xvfb : !!display;
    const browser = new ServerBrowser({ name, bin, dir: path.join(BROWSER_DIR, 'profiles', name), sandbox, headless: !windowed, display: display ?? undefined, onLog: (l) => console.error(l), host: host ?? undefined, xvfb: host ? xvfb : null });
    const p: Profile = { name, browser, view: new LiveView(name, () => browser.mux), endpoint: null };
    p.view.videoFit = windowed;
    profiles.set(name, p);
    // A Mac persona sets the platform and client hints on every page too, not only the user agent (uapersona.ts).
    const personaOf = () => (browserOs() === 'mac' && browser.version ? uaOverride(browser.version, false, 'mac') : null);
    // Passkeys go to the person's Mac (passkey.ts). The profile's person: its name in multiplayer, else the single user.
    const owner = isMultiplayer() ? name : null;
    const passkeys = /^(0|off|false|no)$/i.test(process.env.TASKDESK_BROWSER_PASSKEYS?.trim() ?? '')
      ? null
      : new PasskeyRelay({
          profile: name,
          ready: () => macConnected(owner) && macPasskeys(owner),
          relay: (req, ms) => passkeyOnMac(owner, req, ms),
          say: (text) => p.view.notify(text),
          onLog: (l) => console.log(`[browser ${name}] ${l}`),
          persona: personaOf,
        });
    // With the passkey relay the persona rides on its pages (one watcher that is known to reach every tab); else its own.
    const persona = passkeys ? null : new UaPersona(personaOf);
    const checks = new ChallengeWatcher({ profile: name, bin, userAgent: browser.version ? desktopUA(browser.version) : null, sandbox, env: browserEnv(), extraArgs: () => browserNetworkArgs(),
      persona: personaOf,
      toCareful: async (site, target) => {
        // A task's tab gets the blocked-site card instead (siteblock.ts): the person tries the home IP or keeps it.
        if (target && tabTask(name, target).task) return false;
        if (!browserExits().careful || careful.sites().includes(site)) return false;
        saveSiteRoute(site, 'careful');
        // The check itself runs on challenges.cloudflare.com: it must use the same IP as the site.
        if (!careful.sites().includes(CHALLENGE_SITE)) saveSiteRoute(CHALLENGE_SITE, 'careful');
        careful.cache = null;
        // The local proxy takes the route at once; the watcher reloads the tab (no browser restart).
        await applyProxyConfig().catch(() => {});
        p.view.notify(`${site} showed a Cloudflare check: it now goes through careful mode (the tab reloads through it).`);
        return true;
      },
    });
    const pacer = new Pacer();
    const realInput = windowed && process.env.TASKDESK_BROWSER_REALINPUT !== '0' && hasXdotool() ? new RealInput(() => display ?? browser.hostDisplay, () => browser.mux) : null;
    browser.onStart((m) => {
      p.view.reset();
      // Clicks as real X11 input on the window's screen (bot checks reject DevTools clicks). TASKDESK_BROWSER_REALINPUT=0 turns it off.
      if (realInput) m.realInput = realInput.handle;
      // Careful mode (careful.ts): agents act like a person on the careful sites (the "careful" exit, browsernet.ts).
      m.pace = (target, method, params) => {
        // An agent opens a site that bans or blocks servers while there is no home IP: one hint card per task.
        if (method === 'Page.navigate' && typeof params.url === 'string') hardSiteSeen(name, target, params.url);
        if (!pacedMethod(method)) return 0;
        const url = method === 'Page.navigate' && typeof params.url === 'string' ? params.url : p.view.urlOf(target);
        const site = siteOfUrl(url, careful.sites());
        return site ? pacer.delay(site, method, params) : 0;
      };
      // The tabs open before a restart come back (browsertabs.ts).
      void m
        .caller()
        .then(({ cdp }) =>
          keepTabs({
            cdp,
            file: path.join(BROWSER_DIR, `open-tabs-${name}.json`),
            taskOf: (id) => ({ ...tabTask(name, id), active: tabActivity(name).get(id) }),
            claim: (id, k) => {
              restoreTabTask(name, id, k.task, k.at);
              if (k.active) tabActivity(name).touch(id, k.active);
            },
            frozen: () => shuttingDown,
            ignore: (url) => url === NEW_TAB_URL,
            onLog: (l) => console.log(`[browser ${name}] ${l}`),
          }),
        )
        .catch((e) => console.error(`[browser ${name}] keeping tabs: ${(e as Error).message}`));
      // Tabs nobody needs any more close by themselves (browsertabs.ts): a done task's at once, unused ones after 1 to 24 h by what their task does, the oldest idle ones over the cap.
      sweepers.delete(name);
      // A new Chrome: the tabs of the one before are gone without a close event, so their trail goes too.
      trails.set(name, new SiteTrail());
      void m
        .caller()
        .then(({ cdp }) =>
          watchTabs({
            cdp,
            activity: tabActivity(name),
            taskOf: (id) => tabTask(name, id).task,
            // A tab a task's page opened (a sign-in popup) belongs to that task; one opened without an opener while
            // a task's agent is in a browser call (a target=_blank click) belongs to that task.
            onOpened: (id, opener) => {
              if (tabTask(name, id).task) return;
              const task = opener ? openerTask(id, (x) => (x === id ? opener : undefined), (x) => tabTask(name, x).task) : (callingTask.get(name) ?? undefined);
              if (task) claimTab(name, id, task);
            },
            onUrl: (id, url) => siteTrail(name).visit(id, url, sensitiveSites()),
            onClosed: (id) => siteTrail(name).close(id),
            onBlanked: (id) => releaseTab(name, id),
            taskDone,
            taskKind,
            max: maxTabs(),
            // The watched tab, and the tab a running agent call uses.
            keep: () => {
              const touched = callingTask.get(name) ? lastTouched.get(name) : undefined;
              return touched ? [...p.view.inUse(), touched] : p.view.inUse();
            },
            onLog: (l) => console.log(`[browser ${name}] ${l}`),
          }),
        )
        .then(({ sweep }) => {
          if (browser.mux !== m) return;
          sweepers.set(name, sweep);
          sweepAllSoon(60_000);
        })
        .catch((e) => console.error(`[browser ${name}] watching tabs: ${(e as Error).message}`));
      void m
        .caller()
        .then(({ cdp }) =>
          watchDownloads({
            cdp,
            dir: path.join(BROWSER_DIR, 'downloads', name),
            taskOf: (id) => tabTask(name, id).task ?? callingTask.get(name) ?? undefined,
            onChange: (list, busyFrames) => {
              downloading.set(name, busyFrames);
              p.view.setDownloads(list);
            },
          }),
        )
        .catch((e) => console.error(`[browser ${name}] downloads: ${(e as Error).message}`));
      // Idle tabs are frozen (tabfreeze.ts): no CPU for pages nobody uses; any message for one makes it active first.
      freezers.get(name)?.stop();
      freezers.delete(name);
      const idle = freezeIdleMs();
      if (idle > 0) {
        const freezer = new TabFreezer({ mux: m, idleMs: idle, keep: () => freezeKeep(name, p.view), busyFrames: () => downloading.get(name) ?? [], onLog: (l) => console.log(`[browser ${name}] ${l}`) });
        freezers.set(name, freezer);
        void freezer.start().catch((e) => console.error(`[browser ${name}] freezing idle tabs: ${(e as Error).message}`));
      }
      // Sensitive sites (sensitive.ts): wiped once after Chrome is up, after its tabs came back (browsertabs.ts).
      setTimeout(() => {
        if (browser.mux === m) void wipeSensitive(name, 'start');
      }, START_WIPE_DELAY_MS).unref();
      void checks.watch(m).catch((e) => console.error(`[browser ${name}] Cloudflare watch: ${(e as Error).message}`));
      void watchBlocks(name, m).catch((e) => console.error(`[browser ${name}] block watch: ${(e as Error).message}`));
      if (persona) void persona.watch(m).catch((e) => console.error(`[browser ${name}] persona: ${(e as Error).message}`));
      if (passkeys) void passkeys.watch(m).catch((e) => console.error(`[browser ${name}] passkeys: ${(e as Error).message}`));
    });
    p.endpoint = await startEndpoint(name, () => browser.mux, BROWSER_DIR, name === names[0] ? MAC_SOCKET : null, isMultiplayer() ? name : null);
    writeMcpConfig(p, name === names[0]);
    void browser.start().then((m) => console.log(m ? `[browser ${name}] Chrome ${browser.version ?? '?'} up (${path.basename(bin)}, sandbox ${sandbox ? 'on' : 'off'}, ${host ? `browser host, ${windowed ? 'window' : 'headless'}${browser.adopted ? ', kept from before' : ''}` : display ? `window on ${display}` : 'headless'})` : `[browser ${name}] did not start: ${browser.error}`));
  }
  // Sensitive sites: profiles on disk whose Chrome does not run here (e.g. "default" after the move to multiplayer)
  // are wiped once on disk; running ones are checked every few minutes (wiped after 30 minutes without a tab).
  try {
    for (const d of fs.readdirSync(path.join(BROWSER_DIR, 'profiles'))) {
      if (!profiles.has(d) && /^[a-z0-9][a-z0-9_-]{0,31}$/.test(d)) void wipeSensitive(d, 'start');
    }
  } catch {}
  setInterval(() => {
    for (const name of profiles.keys()) void wipeSensitive(name, 'timer');
  }, SENSITIVE_TICK_MS).unref();
  // "Try it through the home IP" (siteblock.ts) ends after 2 hours: the site goes back to its old exit.
  setInterval(() => {
    try {
      if (endTrials().length) void applyBrowserNetwork();
    } catch (e) {
      console.error(`[browser] home IP trials: ${(e as Error).message}`);
    }
  }, 60_000).unref();
}

/** Where uploads wait for Chrome: in the browser directory (a Chrome in the browser host has its own /tmp). */
function uploadRoot(): string {
  const d = path.join(BROWSER_DIR, 'uploads');
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  return d;
}

/** Whether the browser host answers on its socket (TASKDESK_BROWSER_HOST=0 turns it off). */
export function hostUp(sock = hostSocket(), timeoutMs = 2_000): Promise<boolean> {
  if (/^(0|off|false|no)$/i.test(process.env.TASKDESK_BROWSER_HOST?.trim() ?? '') || !fs.existsSync(sock)) return Promise.resolve(false);
  return new Promise((resolve) => {
    const c = net.connect(sock);
    let buf = '';
    const done = (v: boolean) => {
      clearTimeout(t);
      c.destroy();
      resolve(v);
    };
    const t = setTimeout(() => done(false), timeoutMs);
    c.on('connect', () => c.write('{"op":"status"}\n'));
    c.on('data', (d) => {
      buf += d.toString();
      if (buf.includes('\n')) {
        try {
          done(JSON.parse(buf.slice(0, buf.indexOf('\n'))).ok === true);
        } catch {
          done(false);
        }
      }
    });
    c.on('error', () => done(false));
  });
}

/** The service is shutting its browsers down: the tabs closing now are not "closed by the person" (browsertabs.ts). */
let shuttingDown = false;

export async function stopBrowsers() {
  shuttingDown = true;
  await Promise.all([...profiles.values()].map((p) => p.browser.stop()));
}

/** Writes per-profile MCP configs (0600, tokens stay off ps). Every profile gets its own mcp-mac-<name>.json for the Chrome bridge; the first also writes mcp-mac.json. */
function writeMcpConfig(p: Profile, mac: boolean) {
  if (!p.endpoint) return;
  // The endpoint's token goes into a 0600 file, not onto the command line (other users could read that in ps).
  const cfg = { wsEndpoint: `ws://127.0.0.1:${p.endpoint.port}/devtools/browser/${p.endpoint.token}`, usageStatistics: false, performanceCrux: false };
  writePrivate(path.join(BROWSER_DIR, `mcp-${p.name}.json`), JSON.stringify(cfg));
  const macCfg = { wsEndpoint: `ws://127.0.0.1:${p.endpoint.port}/mac/${p.endpoint.token}`, usageStatistics: false, performanceCrux: false };
  writePrivate(path.join(BROWSER_DIR, `mcp-mac-${p.name}.json`), JSON.stringify(macCfg));
  if (mac) writePrivate(path.join(BROWSER_DIR, 'mcp-mac.json'), JSON.stringify(macCfg));
}

function macTaskConfigFile(p: Profile, task: { id: string; label?: string }): string {
  const safeId = task.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'task';
  const file = `mcp-mac-t-${safeId}.json`;
  // The endpoint's person (multiplayer: the profile's name), as startEndpoint has it, signs the task.
  const qs = new URLSearchParams({ task: task.id, sig: bridgeTaskSig(isMultiplayer() ? p.name : null, task.id), ...(task.label ? { label: task.label.slice(0, 80) } : {}) }).toString();
  const macCfg = { wsEndpoint: `ws://127.0.0.1:${p.endpoint!.port}/mac/${p.endpoint!.token}?${qs}`, usageStatistics: false, performanceCrux: false };
  writePrivate(path.join(BROWSER_DIR, file), JSON.stringify(macCfg));
  return file;
}

function writePrivate(file: string, text: string) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** chrome-devtools-mcp from this checkout (a dependency), started with node. */
export function devtoolsMcpBin(): string | null {
  const dir = path.join(ROOT, 'node_modules', 'chrome-devtools-mcp');
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { bin?: string | Record<string, string> };
    const rel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.['chrome-devtools-mcp'];
    const p = rel ? path.join(dir, rel) : null;
    return p && fs.existsSync(p) ? p : null;
  } catch {
    return null;
  }
}

export type BrowserMcp = { type: 'stdio'; command: string; args: string[] };

/** The profile a person uses: their own in multiplayer (null when it is not running), the first one in single-user. */
export function profileFor(person: PersonId | null): string | null {
  if (isMultiplayer()) return person && profiles.has(person) ? person : null;
  const first = profileNames()[0];
  return profiles.has(first) ? first : null;
}

/**
 * The browser MCP servers for a new session of this person (task owner): `browser` = their profile, `browser_mac`
 * while the Mac shares its Chrome and the profile holds that tunnel (the first admin's). Single-user (person null and
 * no people.json): every profile, as `browser` and `browser_<profile>`. Multiplayer without a person: none.
 * The configs are 0600 files of this service: the MCP servers run in the service (mcpproxy), never as the person.
 * Proxy them under a per-person key (the names repeat between people).
 */
export function browserFor(person: PersonId | null, macIsOnline: boolean, task?: { id: string; label?: string }): Record<string, BrowserMcp> {
  const bin = devtoolsMcpBin();
  if (!bin || !profiles.size) return {};
  const cfg = (file: string): BrowserMcp => ({ type: 'stdio', command: process.execPath, args: [bin, '--config', path.join(BROWSER_DIR, file)] });
  const out: Record<string, BrowserMcp> = {};
  const first = activeProfileNames()[0];
  if (isMultiplayer()) {
    const own = person ? profiles.get(person) : undefined;
    if (!own?.endpoint) return {};
    out.browser = cfg(`mcp-${own.name}.json`);
    if (macIsOnline) out.browser_mac = cfg(task ? macTaskConfigFile(own, task) : `mcp-mac-${own.name}.json`);
    return out;
  }
  for (const p of profiles.values()) {
    if (!p.endpoint) continue;
    out[p.name === first ? 'browser' : `browser_${p.name}`] = cfg(`mcp-${p.name}.json`);
  }
  const firstProfile = profiles.get(first);
  if (macIsOnline && firstProfile?.endpoint) out.browser_mac = cfg(task ? macTaskConfigFile(firstProfile, task) : 'mcp-mac.json');
  return out;
}

/** Is the person's server browser up (it has a DevTools endpoint)? Right after a service restart it is not yet: the
 *  browser host hands its Chrome over a few seconds later. */
export function browserUp(person: PersonId | null): boolean {
  if (!devtoolsMcpBin() || !profiles.size) return false;
  if (isMultiplayer()) return !!(person && profiles.get(person)?.endpoint);
  return [...profiles.values()].some((p) => !!p.endpoint);
}

/** The service starts its server browser (set at startup, before the sessions resume; cleared when the start fails). */
let planned = false;
export const planBrowsers = (on = true) => { planned = on; };
/** Should a new session wait for the server browser: the service starts one, it is on, and the DevTools MCP is installed? */
export const browserExpected = () => planned && !browserOff() && !!devtoolsMcpBin();

/** Waits until the person's server browser is up, at most `ms` (a session that starts right after a restart would
 *  otherwise run its whole turn without the browser tools). True when it is up. */
export async function browserReady(person: PersonId | null, ms = 20_000, up = browserUp): Promise<boolean> {
  const until = Date.now() + ms;
  while (!up(person)) {
    if (Date.now() >= until) return false;
    await new Promise((r) => setTimeout(r, 250));
  }
  return true;
}

/** The MCP servers for a new session in server mode (single-user; multiplayer: browserFor with the task owner). */
export function agentBrowserServers(macOnline: boolean, person: PersonId | null = null): Record<string, BrowserMcp> {
  return browserFor(person, macOnline);
}

let macCache = { at: 0, online: false, version: '' };
/** Is `person`'s Chrome reachable via the Chrome extension bridge (preferred) or the legacy SSH tunnel? */
export async function macOnline(person: PersonId | null = null): Promise<{ online: boolean; version: string }> {
  const bridge = chromeBridgeOnline(person);
  if (bridge.online) return bridge;
  if (isMultiplayer() && person && person !== activeProfileNames()[0]) return { online: false, version: '' };
  if (Date.now() - macCache.at < 5_000) return macCache;
  try {
    const v = await macVersion(MAC_SOCKET, 2_000);
    macCache = { at: Date.now(), online: true, version: v.Browser };
  } catch (e) {
    macCache = { at: Date.now(), online: false, version: '' };
    // A socket nobody listens on is left over from an ended tunnel; sshd will not bind over it, so the next "Share"
    // would fail. Remove it (only a socket, never anything else at that path).
    if ((e as NodeJS.ErrnoException).code === 'ECONNREFUSED') {
      try {
        if (fs.lstatSync(MAC_SOCKET).isSocket()) fs.unlinkSync(MAC_SOCKET);
      } catch {
        /* gone already */
      }
    }
  }
  return macCache;
}

/** Status for this caller. Multiplayer: only the caller's own profile (and the Mac only for the profile that holds it). */
/** The careful sites, read once and again after a change (agents' pacing asks on every input). */
/** Cloudflare's challenge host (Turnstile and the full-page check load from it). */
const CHALLENGE_SITE = 'challenges.cloudflare.com';

const careful = {
  cache: null as string[] | null,
  sites(): string[] {
    return (this.cache ??= carefulSites());
  },
};

/** Where the server browser's sites go: the default exit, the named exits and the sites moved to them. */
export function browserRoutes(_ctx?: Ctx) {
  const exits = browserExits();
  return {
    defaultExit: process.env.TASKDESK_BROWSER_PROXY ? 'the default proxy (TASKDESK_BROWSER_PROXY)' : 'direct (the server\'s own IP)',
    exits: Object.keys(exits),
    sites: loadSiteRoutes(),
    careful: careful.sites(),
  };
}

/**
 * Moves a site to a named exit (e.g. "careful"), or back to the default with exit null, for every profile. The local
 * proxy (browserproxy.ts) takes it at once and closes the site's open connections; no browser restarts.
 */
export async function setBrowserRoute(ctx: Ctx | undefined, site: string, exit: string | null) {
  const routes = saveSiteRoute(site, exit);
  // A recommended site taken off the home IP stays off when the list is put on again (homeip.ts).
  noteRouteChoice(site, exit);
  careful.cache = null;
  let closed = 0;
  let live = false;
  try {
    const r = await applyProxyConfig();
    live = r !== null;
    closed = r?.closed ?? 0;
  } catch (e) {
    console.error(`[browser] local proxy: ${(e as Error).message}`);
  }
  const note = live
    ? `The route applies now, without a browser restart${closed ? ` (${closed} open connection(s) of the moved site were closed)` : ''}. Pages of ${site} that are already open still show what they loaded the old way: reload that tab, then go on.`
    : `The route is saved, but this browser has no local proxy: it applies at the browser's next start.`;
  return { ...browserRoutes(ctx), sites: routes, applied: live, note };
}

// ---------------------------------------------------------------------------------------------------------------
// The local proxy (browserproxy.ts): Chrome's one fixed proxy, which picks the exit per site. It runs in the browser
// host (it lives as long as the Chromes) or, without a host (a Mac, a test instance), here in the service.

let localProxyHost: string | null = null;
let ownProxy: SiteProxy | null = null;

/** After the home IP changed (homeip.ts): the careful sites again and the local proxy's new settings. */
export async function applyBrowserNetwork(): Promise<boolean> {
  careful.cache = null;
  const before = localProxyPort();
  try {
    const r = await applyProxyConfig();
    // The first exit of this server (a home IP set up on a server without any): the running Chromes started without
    // the local proxy, so they start again once with it (their tabs come back, browsertabs.ts).
    if (r && before === null) for (const p of profiles.values()) void p.browser.restartChrome();
    return r !== null;
  } catch (e) {
    console.error(`[browser] local proxy: ${(e as Error).message}`);
    return false;
  }
}

/** Sends the current settings to the local proxy (starts it the first time). Null: no exits configured, no proxy. */
async function applyProxyConfig(): Promise<{ port: number; closed: number } | null> {
  const config = proxyConfig();
  if (!config) {
    const running = localProxyPort() !== null;
    setLocalProxyPort(null);
    // The last exit went (Home IP › Remove): the running Chromes keep the local proxy they started with, so it goes direct.
    const direct = { fallback: null, routes: [], exits: {} };
    if (running) await (localProxyHost ? hostCall(localProxyHost, { op: 'proxy', config: direct }) : ownProxy?.configure(direct));
    return null;
  }
  if (localProxyHost) {
    const r = await hostCall(localProxyHost, { op: 'proxy', config });
    if (!r.ok || typeof r.port !== 'number') throw new Error(String(r.error ?? 'the browser host has no local proxy'));
    setLocalProxyPort(r.port);
    return { port: r.port, closed: Number(r.closed) || 0 };
  }
  ownProxy ??= new SiteProxy((l) => console.log(`[browser proxy] ${l}`));
  const port = await ownProxy.listen();
  const closed = ownProxy.configure(config);
  setLocalProxyPort(port);
  return { port, closed };
}

/** One request to the browser host and its one-line answer. */
function hostCall(sockPath: string, req: Record<string, unknown>, timeoutMs = 5_000): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const c = net.connect(sockPath);
    let buf = '';
    const t = setTimeout(() => {
      c.destroy();
      reject(new Error('the browser host did not answer'));
    }, timeoutMs);
    c.on('connect', () => c.write(JSON.stringify(req) + '\n'));
    c.on('data', (d) => {
      buf += d.toString();
      const i = buf.indexOf('\n');
      if (i < 0) return;
      clearTimeout(t);
      c.destroy();
      try {
        resolve(JSON.parse(buf.slice(0, i)));
      } catch {
        reject(new Error('bad answer from the browser host'));
      }
    });
    c.on('error', (e) => {
      clearTimeout(t);
      reject(e);
    });
  });
}

export async function browserStatus(ctx?: Ctx) {
  const multi = isMultiplayer();
  const own = (p: Profile) => !multi || (!!ctx?.person && p.name === ctx.person);
  const mine = multi && ctx?.person ? ctx.person : null;
  const mac = await macOnline(mine);
  return {
    enabled: !browserOff(),
    error: missing,
    agentsTool: !!devtoolsMcpBin(),
    profiles: [...profiles.values()].filter(own).map((p) => ({
      name: p.name,
      state: p.browser.state,
      error: p.browser.error,
      version: p.browser.version,
      sandbox: p.browser.opts.sandbox !== false,
      restarts: p.browser.restarts,
      viewers: p.view.viewerCount,
      agents: p.browser.mux?.listClients().filter((c) => c.kind === 'agent').length ?? 0,
      paused: !!p.browser.mux?.paused,
      socket: p.endpoint?.socket || null,
    })),
    mac: { online: mac.online, version: mac.version },
  };
}

/**
 * Which profile this caller may use, for a requested name (the web UI and the Mac ask for "default"). Single-user:
 * the name itself. Multiplayer: only the caller's own profile; "default" means it. Null = not allowed.
 */
export function ownedProfile(ctx: Ctx, requested: string): string | null {
  if (!isMultiplayer()) return requested;
  if (!ctx.person) return null;
  return requested === 'default' || requested === ctx.person ? ctx.person : null;
}

/** A one-time ticket for the live view WebSocket (60 s). Only the API (Host + x-taskdesk checks) hands them out. */
export function issueTicket(profile: string, url?: string, person: PersonId | null = null): string {
  if (!profiles.has(profile)) throw new Error(`No browser profile "${profile}".`);
  const now = Date.now();
  for (const [k, t] of tickets) if (t.until < now) tickets.delete(k);
  const id = crypto.randomBytes(24).toString('hex');
  tickets.set(id, { profile, person, until: now + 60_000, ...(url ? { url } : {}) });
  return id;
}

/**
 * WebSocket /browser/<profile>?ticket=… (the caller checked Host and Origin). The ticket was issued to the profile's
 * owner only; with a ctx (multiplayer) the connecting person must be that owner too.
 */
export function handleLiveView(ws: WebSocket, url: URL, ctx?: Ctx) {
  ws.on('error', () => {}); // until LiveView.add takes over (a bad frame must not end the service)
  let profile = '';
  try {
    profile = decodeURIComponent(url.pathname.split('/')[2] ?? '');
  } catch {
    return ws.close(4401, 'ticket');
  }
  const ticket = url.searchParams.get('ticket') ?? '';
  const t = tickets.get(ticket);
  tickets.delete(ticket);
  const p = profiles.get(profile);
  if (!t || t.until < Date.now() || t.profile !== profile || !p) return ws.close(4401, 'ticket');
  if (isMultiplayer() && (!t.person || t.person !== profile || (ctx && ctx.person !== t.person))) return ws.close(4403, 'not yours');
  p.view.add(ws, t.url);
}

export async function importInto(profile: string, body: ImportBody): Promise<ImportResult> {
  const p = profiles.get(profile);
  if (!p) throw new Error(`No browser profile "${profile}".`);
  const mux = await p.browser.start();
  if (!mux) throw new Error(`The server browser is not running: ${p.browser.error ?? 'unknown error'}`);
  return importLogin(mux, body);
}

/** Taskdesk's own connection to a person's server browser (googlesignin.ts drives Google's sign-in pages in it);
 *  null when the person has no profile. Starts the browser when it is not running. */
export async function personCaller(person: PersonId | null): Promise<{ cdp: CdpCaller; close: () => void } | null> {
  const name = profileFor(person);
  const p = name ? profiles.get(name) : undefined;
  if (!p) return null;
  const mux = await p.browser.start();
  if (!mux || mux.dead) return null;
  const { client, cdp } = await mux.caller();
  return { cdp, close: () => client.close() };
}

export const hasProfile = (name: string) => profiles.has(name);

// ---------------------------------------------------------------------------------------------------------------
// Sensitive sites (sensitive.ts): production dashboards never stay signed in. Their cookies and storage go at the end
// of a turn, after 30 minutes without a tab (checked every 5 minutes) and once at startup; never while a tab on the
// site is open. Always on, for every profile. Logs site, profile and reason only.

const START_WIPE_DELAY_MS = 20_000;
const SENSITIVE_TICK_MS = 5 * 60_000;
/** Per profile, per site: since when it had cookies and no open tab (the timer's 30 minutes). */
const noTabSince = new Map<string, Map<string, number>>();
/** One wipe at a time per profile. */
const wipes = new Map<string, Promise<void>>();
/** The list for the tab events (every navigation), read from disk at most every 10 s. */
let sitesCache: { at: number; sites: string[] } | null = null;
function sensitiveSites(): string[] {
  if (!sitesCache || Date.now() - sitesCache.at > 10_000) sitesCache = { at: Date.now(), sites: loadSensitive().sites };
  return sitesCache.sites;
}
/** Per profile: the sensitive site each tab was on last, so a sign-in that visits its identity provider keeps it. */
const trails = new Map<string, SiteTrail>();
function siteTrail(name: string): SiteTrail {
  let t = trails.get(name);
  if (!t) trails.set(name, (t = new SiteTrail()));
  return t;
}
/** The sites a sign-in in progress holds in one profile: a tab that just left the site (SiteTrail) or the person's open
 *  sign-in card (ask_user `browser`). They are left alone like a site with an open tab. */
function heldSites(name: string, sites: string[]): string[] {
  const person = isMultiplayer() ? name : null;
  return [...new Set([...siteTrail(name).held(), ...cardHolds(openSignInCards(person, CARD_HOLD_MS + CARD_COOLDOWN_MS), sites)])];
}

/** Wipes the sensitive sites of one profile that have no open tab (serialized per profile; never throws). */
export function wipeSensitive(name: string, reason: WipeReason): Promise<void> {
  const next = (wipes.get(name) ?? Promise.resolve()).then(() => wipeNow(name, reason)).catch((e) => console.error(`[browser ${name}] sensitive sites (${reason}): ${(e as Error).message}`));
  wipes.set(name, next);
  return next;
}

/** A task's turn ended: wipe the profiles its agent used (multiplayer: the owner's; single-user: every profile). */
export function sensitiveAfterTurn(person: PersonId | null) {
  const names = isMultiplayer() ? (person && profiles.has(person) ? [person] : []) : [...profiles.keys()];
  for (const n of names) void wipeSensitive(n, 'turn');
}

type PageInfo = { targetId: string; type: string; url: string };
const pageUrls = async (cdp: CdpCaller) =>
  ((await cdp.call<{ targetInfos: PageInfo[] }>('Target.getTargets')).targetInfos ?? []).filter((t) => t.type === 'page');

async function wipeNow(name: string, reason: WipeReason) {
  const conf = loadSensitive();
  const dir = path.join(BROWSER_DIR, 'profiles', name);
  const p = profiles.get(name);
  if (!p) {
    // A profile no Chrome of this service runs: on disk (startup only).
    if (reason !== 'start') return;
    const done = await wipeOffline(dir, conf.sites);
    if (!done) return console.log(`[browser ${name}] sensitive sites: a Chrome holds this profile, nothing wiped (start)`);
    if (!done.length) return console.log(`[browser ${name}] sensitive sites: nothing stored, nothing to wipe (start, on disk)`);
    for (const r of done) console.log(wipeLog(name, reason, r.site, r.cookies, r.folders, `on disk${r.leftStorage ? `, local storage left for ${r.leftStorage} origin(s) until this profile's next start` : ''}`));
    return;
  }
  const mux = p.browser.mux;
  if (!mux || mux.dead) return;
  const { client, cdp } = await mux.caller();
  try {
    const { cookies } = await cdp.call<{ cookies: Cookie[] }>('Storage.getCookies');
    const pages = await pageUrls(cdp);
    let since = noTabSince.get(name);
    if (!since) noTabSince.set(name, (since = new Map()));
    // Storage found on disk counts at startup; turns and the timer go by cookies (a sign-in).
    const hosts = reason === 'start' ? storageHostsOnDisk(dir) : [];
    const plan = planWipe({ cookies, tabs: pages.map((t) => t.url), held: heldSites(name, conf.sites), hosts, sites: conf.sites, reason, now: Date.now(), noTabSince: since });
    if (reason === 'start') {
      if (plan.open.length) console.log(`[browser ${name}] sensitive sites left alone, a tab is open: ${plan.open.join(', ')} (${reason})`);
      if (!plan.wipe.length) console.log(`[browser ${name}] sensitive sites: nothing to wipe (${reason})`);
    }
    if (!plan.wipe.length) return;
    // Network.deleteCookies and Storage.clearDataForOrigin work only in a page's session: borrow one (attached
    // without enabling anything), or open a blank background tab when there is none.
    let targetId = pages[0]?.targetId;
    const made = !targetId;
    if (made) targetId = (await cdp.call<{ targetId: string }>('Target.createTarget', { url: 'about:blank', background: true })).targetId;
    const { sessionId } = await cdp.call<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
    try {
      for (const w of plan.wipe) {
        // A tab on the site may have opened since, or a sign-in started: then leave it (the person may be signing in right now).
        const open = (await pageUrls(cdp)).some((t) => sensitiveSiteOfUrl(t.url, conf.sites) === w.site) || heldSites(name, conf.sites).includes(w.site);
        if (open) {
          console.log(`[browser ${name}] sensitive site ${w.site} left alone, a tab just opened (${reason})`);
          continue;
        }
        let n = 0;
        for (const c of w.cookies) {
          try {
            await cdp.call('Network.deleteCookies', { name: c.name, domain: c.domain, path: c.path || '/', ...(c.partitionKey ? { partitionKey: c.partitionKey } : {}) }, sessionId);
            n++;
          } catch {}
        }
        let o = 0;
        for (const origin of w.origins) {
          try {
            await cdp.call('Storage.clearDataForOrigin', { origin, storageTypes: STORAGE_TYPES }, sessionId);
            o++;
          } catch {}
        }
        console.log(wipeLog(name, reason, w.site, n, o));
      }
    } finally {
      await cdp.call('Target.detachFromTarget', { sessionId }).catch(() => {});
      if (made) await cdp.call('Target.closeTarget', { targetId }).catch(() => {});
    }
  } finally {
    client.close();
  }
}

/** The list (GET /api/browser/sensitive). Always on for every profile. */
export function sensitiveStatus(ctx: Ctx | undefined) {
  return { sites: loadSensitive().sites, canEditSites: !isMultiplayer() || !!listPeople().find((x) => x.id === ctx?.person)?.admin };
}

/** Changes the list (admins only in multiplayer). */
export function setSensitive(ctx: Ctx | undefined, change: { sites?: unknown }) {
  if (!sensitiveStatus(ctx).canEditSites) throw new Error('Only an admin can change the list of sensitive sites.');
  if (!Array.isArray(change.sites)) throw new Error('sites: a list of sites, e.g. ["stripe.com"].');
  // An agent may add sites, never take one off: the wipe protects production sign-ins from the agents themselves.
  if (ctx && (ctx.actor.kind === 'agent' || ctx.via) && droppedSites(loadSensitive().sites, change.sites.map(String)).length) throw new Error('Only a person can take a site off the list of sensitive sites.');
  saveSensitive({ sites: change.sites.map(String) });
  return sensitiveStatus(ctx);
}

// ---------------------------------------------------------------------------------------------------------------
// Website logins (sitelogins.ts): the agent's own tab, and Taskdesk typing a login into it (loginfill.ts).

/** `where`: the server browser (default) or the person's own Chrome on their computer (the extension bridge; then
 *  `profile` is the bridge's person and `taskId` the task whose browser_mac connection holds the tab). `at`: when the
 *  task's agent last used it. */
export type TaskTab = { profile: string; targetId: string; url: string; title: string; where?: 'server' | 'computer'; taskId?: string; at?: number };

/** The task's tab: the one its agent used last in the person's profile, or the newest of its tabs whose address
 *  contains `hint`. Null when the task has no open tab there. */
export async function taskTab(person: PersonId | null, taskId: string, hint?: string): Promise<TaskTab | null> {
  const name = profileFor(person);
  const p = name ? profiles.get(name) : undefined;
  const mux = p?.browser.mux;
  if (!name || !p || !mux || mux.dead) return null;
  const mine = [...(tabTasks.get(name) ?? new Map<string, TabTask>()).entries()].filter(([, t]) => t.task === taskId).sort((a, b) => b[1].at - a[1].at);
  if (!mine.length) return null;
  const { client, cdp } = await mux.caller();
  try {
    const { targetInfos } = await cdp.call<{ targetInfos: { targetId: string; type: string; url: string; title: string; openerId?: string }[] }>('Target.getTargets');
    const pages = new Map(targetInfos.filter((t) => t.type === 'page').map((t) => [t.targetId, t]));
    const h = hint?.trim().toLowerCase();
    for (const [id, tt] of mine) {
      const t = pages.get(id);
      if (t && (!h || t.url.toLowerCase().includes(h))) return { profile: name, targetId: id, url: t.url, title: t.title, where: 'server', at: tt.at };
    }
    // A tab one of its pages opened and nobody claimed yet (a popup from before a restart of the service): the task's
    // too, through the opener chain. It becomes the task's from now on.
    for (const t of [...pages.values()].reverse()) {
      if (tabTask(name, t.targetId).task) continue;
      if (openerTask(t.targetId, (x) => pages.get(x)?.openerId, (x) => tabTask(name, x).task) !== taskId) continue;
      if (h && !t.url.toLowerCase().includes(h)) continue;
      claimTab(name, t.targetId, taskId);
      return { profile: name, targetId: t.targetId, url: t.url, title: t.title, where: 'server', at: Date.now() };
    }
    return null;
  } finally {
    client.close();
  }
}

const CARD_REDACT_MS = 6 * 3600_000;

/** Fills a card into a tab's payment form (cardfill.ts; every frame checks its own address and the top page's). */
export async function fillCardIn(profile: string, targetId: string, req: CardRequest): Promise<CardResult> {
  const mux = profiles.get(profile)?.browser.mux;
  if (!mux || mux.dead) throw new Error('The server browser is not running.');
  // The number and the code never reach an agent through this browser (reading the field, the sent form, the
  // network): for 6 hours, longer than a payment page stays open.
  const n = req.values.number;
  mux.redact([n], CARD_REDACT_MS);
  mux.redactDigits(n, CARD_REDACT_MS);
  mux.redactShort([req.values.cvc], CARD_REDACT_MS);
  tabActivity(profile).touch(targetId);
  const { client, cdp } = await mux.caller();
  try {
    return await fillCardTab(cdp, targetId, req);
  } finally {
    client.close();
  }
}

/** Why Taskdesk does not fill into the Taskdesk Chrome profile shared over the SSH tunnel (macbrowser.ts): an agent's
 *  browser_mac there is a plain DevTools connection to that Chrome, with no scrub and no tabs per task. */
export const TUNNEL_NO_FILL =
  "Taskdesk fills logins on the computer only in Chrome connected with the Taskdesk extension (Settings › Agent browser › Your Chrome). The Chrome profile shared over the tunnel cannot keep the password from agents, so nothing is filled there. Connect Chrome with the extension, or sign in in the server browser.";

/**
 * The task's tab for login_fill / login_otp / card_fill: `where` "server" (the server browser), "computer" (the
 * person's own Chrome through the extension bridge: only a tab of this task's browser_mac connection), or neither:
 * the tab the agent used last of the two. Throws with the reason when the computer was asked for and cannot be used.
 */
export async function loginTab(person: PersonId | null, taskId: string, hint?: string, where?: 'server' | 'computer'): Promise<TaskTab | null> {
  const server = where === 'computer' ? null : await taskTab(person, taskId, hint);
  if (where === 'server') return server;
  const key = isMultiplayer() ? person : null;
  let computer: TaskTab | null = null;
  if (chromeBridgeOnline(key).online) {
    const t = await bridgeTaskTab(key, taskId, hint).catch(() => null);
    if (t) computer = { profile: key ?? '', targetId: t.targetId, url: t.url, title: t.title, where: 'computer', taskId, at: t.at };
  } else if (where === 'computer' || !server) {
    // The shared Taskdesk profile: refused (TUNNEL_NO_FILL). Asked for the computer with nothing connected: say so.
    if ((await macOnline(key)).online) throw new Error(TUNNEL_NO_FILL);
    if (where === 'computer') throw new Error('Chrome on the computer is not connected (Settings › Agent browser › Your Chrome).');
  }
  return pickTab(server, computer, where);
}

/** Fills a login into the tab `loginTab` gave: the server browser's, or the person's own Chrome (chromebridge.ts). */
export async function loginFillIn(profile: string, targetId: string, req: FillRequest, tab?: TaskTab): Promise<FillResult> {
  if (tab?.where !== 'computer') return fillIn(profile, targetId, req);
  if (!tab.taskId) throw new Error('No chat for this tab.');
  return bridgeFill(isMultiplayer() ? profile || null : null, tab.taskId, targetId, req);
}

/** Fills a login into a tab (the page checks its own address again). */
export async function fillIn(profile: string, targetId: string, req: FillRequest): Promise<FillResult> {
  const mux = profiles.get(profile)?.browser.mux;
  if (!mux || mux.dead) throw new Error('The server browser is not running.');
  // The password never reaches an agent through this browser (reading the field, the sent form): 30 min.
  mux.redact([req.password], 30 * 60_000);
  // A one-time code (login_otp, sms_code) is short: scrubbed where it stands as a whole value (the field's value in a
  // snapshot, an evaluate result), and sent form bodies are left out, for 10 min.
  mux.redactShort([req.otp], 10 * 60_000);
  tabActivity(profile).touch(targetId);
  const { client, cdp } = await mux.caller();
  try {
    return await fillTab(cdp, targetId, req);
  } finally {
    client.close();
  }
}
