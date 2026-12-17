// Server mode: the channel to the person's Mac, so server agents can run a command there when it really concerns
// that machine (run_on_mac, or a question card with commands[].where "mac"). Everything else runs on the server.
//
// The Mac opens it itself (macagent.ts): a WebSocket to /macchannel through `tailscale serve`, like "Send login to
// server". Nothing connects into the Mac (no Remote Login, no SSH to it). Who is on the other end:
//   - the Tailscale login (serve's header) is a person of people.json, and the request came over serve's socket;
//   - the device: `tailscale whois` on the address serve forwarded (X-Forwarded-For) is a macOS node of that login,
//     never this server (agents here have the same Tailscale login as the server's owner);
//   - that node is the person's paired Mac: the first connection only asks, the person allows it once in the app
//     (mac.json), and from then on only that node counts as their Mac.
//     A computer that joined the Taskdesk network with a desktop code the person made is paired at once: the code was
//     their OK (mesh.ts joinedWithOwnCode).
// Only the person's own tasks run on their Mac. A command of their agents asks first on a card (Run on my Mac / Always
// run on my Mac / Don't run), unless the person switched on "Run on my Mac without asking" (settings macAuto): then it
// runs at once (file writes and shell syntax too). Every run is logged (mac-log.jsonl: task, command, who approved, exit code, time; never
// the output). A command while the Mac is away waits on its card and runs when the Mac comes back.
import { type ComputerPlatform, cleanLabel, computerLabel, computerName, normPlatform } from '../web/device.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import type http from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Ctx } from './ctx.ts';
import { isMultiplayer, personByLogin } from './people.ts';
import { agentPeer } from './localcaller.ts';
import { viaSocket as viaServe } from './routes/router.ts';
import { DATA_DIR, addEvent, broadcast, getEvents, getTask, listTasks, patchEvent, type Command } from './store.ts';
import { turnMcpTokenOk } from './authz.ts';
import { mcpDispatch } from './mcpdispatch.ts';
import { afterCardCommand } from './asks.ts';
import { type MacAction, OUTPUT_MAX, actionLabel, outputMaxOf } from './macactions.ts';
import type { RelayRequest } from './passkey.ts';
import { type GuardScope, scopeOf } from './macguardsig.ts';
import { type CuaConnector, cuaConnector, spawnAllowed } from './computercua.ts';
import { type ClaudeThere, claudeThereOf } from './claudethere.ts';
import { type AgentsThere, agentsThereOf, computerBins } from './agentready.ts';
import { getSettings, saveSettings, userName } from './settings.ts';
import { computerUseOn } from '../web/features.ts';
import { noteDevice, seenDevices } from './devices.ts';
import { type ComputerFeed, type UpdateAnswer, answerOf, cleanFeed, shownFeed } from './computerupdate.ts';

const FILE = path.join(DATA_DIR, 'mac.json');
const LOG = path.join(DATA_DIR, 'mac-log.jsonl');
/** A command on the Mac ends after this long (the agent can ask for less). */
/** What the Mac's website-logins end (macitemlogins.ts, macagent.ts) sends by itself, handed to itemsonmac.ts. A new
 *  message there must be listed here, or it is dropped (macchannel.test.ts checks the Mac's sends against it). */
export const ITEMS_EVENTS = ['items-hello', 'items-sync', 'items-local', 'items-share', 'items-cannot'];

export const MAX_MS = 10 * 60_000;

/** The person's key in mac.json and the connection map: their id, or "" in single-user mode. */
const keyOf = (person: string | null) => person ?? '';

/** A paired computer. `platform`: from `tailscale whois` and its hello (missing = a Mac: every computer paired before was a Mac). */
/** `hostName`: the name the computer's own hello gives (the network's `name` may carry a "-2"); for matching only.
 *  `label`: its display name (macOS's Computer Name, Linux's pretty hostname), the only name people see
 *  (`computerLabel` in web/device.ts; CLAUDE.md "Rules"). Never used to tell computers apart. */
export type MacNode = { id: string; name: string; platform?: ComputerPlatform; hostName?: string; label?: string };
/** `sameAs`: the paired computer this one is under another name (it joined the Taskdesk network with the person's own
 *  code and was that computer by host name): whichever of the two is online is the default. */
export type PairedMac = MacNode & { pairedAt: number; sameAs?: string };
export type PendingMac = MacNode & { at: number };
type Saved = {
  /** Legacy single paired Mac per person (kept in sync with the primary Mac). */
  macs: Record<string, PairedMac>;
  /** All paired Macs of each person (several Macs can be connected at once). */
  all?: Record<string, PairedMac[]>;
  /** Default Mac node id per person (used when no Mac is specified). */
  primary?: Record<string, string>;
  /** Legacy single pending Mac per person (kept in sync with the newest entry in pendingAll). */
  pending: Record<string, PendingMac>;
  /** All Macs that connected and wait for the person's OK (person → node id → pending). */
  pendingAll?: Record<string, Record<string, PendingMac>>;
  /** The guard as the Mac last said it (display only, for while it is offline; never used to decide anything). */
  lastGuard?: Record<string, LastGuard>;
  /** Refused Macs of each person that do not ask again (node id → name, when). "Forget" in ⇧D clears it. */
  quiet?: Record<string, Record<string, { name: string; at: number; hostName?: string; platform?: ComputerPlatform }>>;
  /** Set once several Macs could be paired: the quiet list from before also held Macs replaced by a newer one, which
   *  may now pair next to it, so it was cleared once (a refused Mac asks one more time). */
  multi?: boolean;
};
/** The Mac guard as the Mac last reported it, kept across disconnects and restarts so the apps can show it while the Mac is offline. */
export type LastGuard = { on: boolean; paired: boolean; phone?: string; mac: string; at: number; window?: number };

const guardKey = (key: string, macId: string) => `${key}:${macId}`;

function load(): Saved {
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Partial<Saved>;
    return {
      multi: true,
      macs: d.macs ?? {},
      all: d.all ?? {},
      primary: d.primary ?? {},
      pending: d.pending ?? {},
      pendingAll: d.pendingAll ?? {},
      lastGuard: d.lastGuard ?? {},
      quiet: d.multi ? (d.quiet ?? {}) : {},
    };
  } catch {
    return { macs: {}, all: {}, primary: {}, pending: {}, pendingAll: {}, lastGuard: {}, quiet: {}, multi: true };
  }
}
function save(d: Saved) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${FILE}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(d, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

/** All paired Macs of `key`, migrating a legacy single-Mac entry on read. */
function pairedList(d: Saved, key: string): PairedMac[] {
  const list = d.all?.[key];
  // An empty list is "no Mac" (after Forget); only a file from before several Macs falls back to `macs`.
  if (Array.isArray(list)) return list;
  const legacy = d.macs[key];
  return legacy ? [legacy] : [];
}
/** Whether `person` has a computer paired (online or not). This decides whether
 *  agents hear of the computer at all (run_on_mac, the prompt's Mac line, `where: 'mac'`, the "my-mac" place). */
export const hasPairedMac = (person: string | null | undefined) => pairedList(load(), keyOf(person ?? null)).length > 0;
/** The platform of `person`'s paired computer (`macId`, else the default one); null when none is paired. */
export function computerPlatform(person: string | null | undefined, macId?: string | null): ComputerPlatform | null {
  const d = load();
  const key = keyOf(person ?? null);
  const list = pairedList(d, key);
  if (!list.length) return null;
  const id = macId ?? primaryIdOf(d, key);
  return (list.find((m) => m.id === id) ?? list[0]).platform ?? 'mac';
}
/** "Mac", "PC", "Linux computer" for `person`'s paired computer; "computer" when none is paired. */
export const computerWord = (person: string | null | undefined, macId?: string | null) => computerName(computerPlatform(person, macId));
/** Default Mac id of `key` (the saved primary if still paired, else the first paired Mac). */
function primaryIdOf(d: Saved, key: string): string | null {
  const list = pairedList(d, key);
  if (!list.length) return null;
  const p = d.primary?.[key];
  return p && list.some((m) => m.id === p) ? p : list[0].id;
}
/** Pending Macs of `key`, merging legacy `d.pending[key]` with `d.pendingAll[key]`. */
function pendingMap(d: Saved, key: string): Record<string, PendingMac> {
  const map: Record<string, PendingMac> = { ...(d.pendingAll?.[key] ?? {}) };
  const legacy = d.pending[key];
  if (legacy && !map[legacy.id]) map[legacy.id] = legacy;
  return map;
}
/** How long a pairing request stays without its computer connected: a computer that waits for the OK reconnects within
 *  a minute (its pause grows to 60 s at most), also after a restart of this service; one that went offline is gone after it. */
export const PENDING_GRACE_MS = 2 * 60_000;
/** When this service started, for pairing requests: one saved before it gets its grace from here (pendingConns starts empty). */
let pendingStart = Date.now();
/** When a waiting computer's socket closed (jobKey → ms), in memory: the grace counts from the drop, not from its hello. */
const pendingAway = new Map<string, number>();
/** A pairing request that no longer waits: its computer is not connected now and the grace has passed since the later of
 *  its hello (`p.at`) and when it went away (`awaySince`: its socket's close, else the service's start). Pure. */
export const pendingStale = (p: PendingMac, connected: boolean, now: number, awaySince: number) => !connected && now - Math.max(p.at, awaySince) > PENDING_GRACE_MS;
/** Drops the stale pairing requests of `key` from `d` (another computer that went offline stayed listed until a new pairing).
 *  True when it dropped one. */
function prunePending(d: Saved, key: string, now = Date.now()): boolean {
  const pmap = pendingMap(d, key);
  const live = pendingConns.get(key);
  const stale = Object.values(pmap).filter((p) => pendingStale(p, !!live?.has(p.id), now, pendingAway.get(jobKey(key, p.id)) ?? pendingStart));
  if (!stale.length) return false;
  for (const p of stale) {
    delete pmap[p.id];
    pendingAway.delete(jobKey(key, p.id));
  }
  (d.pendingAll ??= {})[key] = pmap;
  syncLegacy(d, key);
  return true;
}
/** Keeps legacy single-Mac fields (`macs[key]`, `pending[key]`) synced with the multi-Mac maps. */
function syncLegacy(d: Saved, key: string) {
  const list = pairedList(d, key);
  if (list.length) {
    const pid = primaryIdOf(d, key)!;
    (d.all ??= {})[key] = list;
    (d.primary ??= {})[key] = pid;
    d.macs[key] = list.find((m) => m.id === pid) ?? list[0];
  } else {
    delete d.macs[key];
    delete d.all?.[key];
    delete d.primary?.[key];
  }
  const pmap = d.pendingAll?.[key] ?? {};
  const entries = Object.values(pmap).sort((a, b) => b.at - a.at);
  if (entries.length) {
    (d.pendingAll ??= {})[key] = pmap;
    d.pending[key] = entries[0];
  } else {
    delete d.pending[key];
    delete d.pendingAll?.[key];
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The log

export type LogEntry = {
  at: number;
  person: string;
  taskId: string;
  command: string;
  /** Which paired Mac ran it (host/name). */
  mac?: string;
  /** Who approved: a person's name (a click), or "without asking (<name>'s setting)". */
  approvedBy: string;
  exitCode: number | null;
  ms: number;
  secret?: boolean;
  error?: string;
};

export function log(e: LogEntry) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.appendFileSync(LOG, `${JSON.stringify(e)}\n`, { mode: 0o600 });
}

/** The person's last runs, newest first (with the task's title while the task is there). */
export function macLog(person: string | null, limit = 50): (LogEntry & { taskTitle?: string })[] {
  let lines: string[];
  try {
    lines = fs.readFileSync(LOG, 'utf8').trim().split('\n');
  } catch {
    return [];
  }
  const out: (LogEntry & { taskTitle?: string })[] = [];
  for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
    try {
      const e = JSON.parse(lines[i]) as LogEntry;
      if (e.person === keyOf(person)) {
        const title = getTask(e.taskId)?.title;
        out.push(title ? { ...e, taskTitle: title } : e);
      }
    } catch {
      // a torn line
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Who connects

type Whois = (ip: string) => Promise<{ node: MacNode; os: string; login: string } | null>;

/** `tailscale whois` for a tailnet address: the node, its OS and the owner's login. */
const tailscaleWhois: Whois = (ip) =>
  new Promise((resolve) => {
    execFile(process.env.TASKDESK_TAILSCALE_BIN || 'tailscale', ['whois', '--json', ip], { timeout: 5_000 }, (err, out) => {
      if (err) return resolve(null);
      try {
        const d = JSON.parse(out) as { Node?: { StableID?: string; ComputedName?: string; Hostinfo?: { OS?: string } }; UserProfile?: { LoginName?: string } };
        if (!d.Node?.StableID) return resolve(null);
        resolve({ node: { id: d.Node.StableID, name: d.Node.ComputedName ?? d.Node.StableID }, os: d.Node.Hostinfo?.OS ?? '', login: d.UserProfile?.LoginName ?? '' });
      } catch {
        resolve(null);
      }
    });
  });

let whois: Whois = tailscaleWhois;
/** Tests: a fake whois. */
export function setWhois(fn: Whois | null) {
  whois = fn ?? tailscaleWhois;
}

/** The computer kind of a Tailscale node's OS ("macOS", "windows", "linux"), or null (a phone, a TV, …). */
export function computerOs(name: string): 'mac' | 'windows' | 'linux' | null {
  const v = name.trim().toLowerCase();
  return v === 'macos' ? 'mac' : v === 'windows' ? 'windows' : v === 'linux' ? 'linux' : null;
}

/** This machine's own Tailscale node id (`tailscale status`), cached. */
let selfNode: Promise<string | null> | null = null;
const tailscaleSelf = () =>
  (selfNode ??= new Promise((resolve) => {
    execFile(process.env.TASKDESK_TAILSCALE_BIN || 'tailscale', ['status', '--json', '--peers=false'], { timeout: 5_000 }, (err, out) => {
      if (err) return resolve((selfNode = null));
      try {
        resolve((JSON.parse(out) as { Self?: { ID?: string } }).Self?.ID ?? null);
      } catch {
        resolve(null);
      }
    });
  }));
let selfId: () => Promise<string | null> = tailscaleSelf;
/** Tests: this server's own node id. */
export function setSelfNode(fn: (() => Promise<string | null>) | null) {
  selfId = fn ?? tailscaleSelf;
}
/** The connection comes from this machine: one of its own addresses, or its own Tailscale node. */
async function isSelf(ip: string, nodeId: string): Promise<boolean> {
  const own = Object.values(os.networkInterfaces()).flat().map((a) => a?.address);
  if (own.includes(ip)) return true;
  const self = await selfId();
  return !!self && self === nodeId;
}

/** The client address `tailscale serve` put into X-Forwarded-For (the last entry: serve appends the real one). */
export function forwardedFor(req: http.IncomingMessage): string | null {
  const v = req.headers['x-forwarded-for'];
  const s = (Array.isArray(v) ? v.join(',') : (v ?? '')).split(',').map((x) => x.trim()).filter(Boolean).pop();
  return s && /^[0-9a-f.:]+$/i.test(s) ? s : null;
}

/**
 * Which Mac this connection is, or why not. Over serve's socket only (that is where the login header and
 * X-Forwarded-For come from serve). A test instance (TASKDESK_DEMO=1) also takes loopback connections as a Mac
 * named "test-mac", so the flow can be tried without a Mac; a real server never sets that.
 */
export async function identify(req: http.IncomingMessage, ctx: Ctx): Promise<MacNode | string> {
  if (process.env.TASKDESK_DEMO === '1' && !viaServe(req) && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')) {
    return { id: 'test-mac', name: process.env.TASKDESK_DEMO_MAC_NAME || 'test-mac' };
  }
  // Only serve's socket (TASKDESK_SOCKET): there X-Forwarded-For is serve's. Not the TCP port, not the admin socket.
  if (!viaServe(req) || agentPeer(req.socket)) return 'Connect through the server’s private network (the Taskdesk network or its Tailscale address).';
  const ip = forwardedFor(req);
  if (!ip) return 'No client address.';
  const w = await whois(ip);
  if (!w) return 'Unknown device.';
  // A Mac (its own Taskdesk service), or a Windows PC or Linux desktop (the desktop app, electron/computeragent.cjs).
  const kind = computerOs(w.os);
  if (!kind) return 'Only a computer (Mac, Windows, Linux) can connect here.';
  // Never this server itself, nor another server: agents here have the same Tailscale login as the server's owner,
  // and servers are tagged nodes (a person's computer never is).
  if (kind !== 'mac' && (w.login === 'tagged-devices' || (await isSelf(ip, w.node.id)))) return 'This server cannot be its own computer.';
  if (isMultiplayer()) {
    const p = personByLogin(w.login);
    if (!p || p.id !== ctx.person) return 'This computer belongs to another login.';
  }
  return kind === 'mac' ? w.node : { ...w.node, platform: kind };
}

/**
 * Which of the person's paired computers a request of the web UI comes from (its channel ids), or none: the desktop app or
 * a browser on that computer reaches the server over the private network, so `tailscale whois` names its node, the
 * same node the computer's channel connected from (or its other name, `sameAs`). `known`: the caller's device could be
 * told at all (a request over serve's socket); a loopback request of a test instance (TASKDESK_DEMO=1) is "test-mac".
 * Only for what the person sees first (Passwords' one-time switch on that computer), never to allow anything.
 */
export async function callerComputer(req: http.IncomingMessage, person: string | null): Promise<{ known: boolean; ids: string[] }> {
  // The caller's node and the paired entries that are the same computer under another name.
  const same = (id: string) => {
    const list = pairedList(load(), keyOf(person));
    return [...new Set([id, ...list.filter((m) => m.sameAs === id).map((m) => m.id), ...list.filter((m) => m.id === id && m.sameAs).map((m) => m.sameAs!)])];
  };
  // A request made in process (an agent's `api` call) has no socket: no device.
  if (!req.socket) return { known: false, ids: [] };
  if (process.env.TASKDESK_DEMO === '1' && !viaServe(req) && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')) return { known: true, ids: same('test-mac') };
  if (!viaServe(req) || agentPeer(req.socket)) return { known: false, ids: [] };
  const ip = forwardedFor(req);
  const w = ip ? await whois(ip) : null;
  if (!w) return { known: false, ids: [] };
  return { known: true, ids: same(w.node.id) };
}

// ---------------------------------------------------------------------------------------------------------------
// Connections

/**
 * A run_on_mac command or action that waits for its result. It belongs to the person, not to one connection: a Mac
 * that drops the channel (Wi-Fi, sleep, a VPN reconnect) keeps running it and sends the result once it is back
 * (caps "resume"). The Mac's agent instance it went to, so a Mac whose service restarted is never asked twice.
 */
type Job = {
  resolve: (r: MacResult) => void;
  timer: NodeJS.Timeout;
  /** While the Mac is away: how long it may stay away before the job fails. */
  away: NodeJS.Timeout | null;
  msg: Record<string, unknown>;
  started: number;
  timeoutMs: number;
  /** The Mac agent instance (hello's "agent") it was sent to, null while not sent yet. */
  sentTo: string | null;
};
/** Jobs per (person, macId) (`jobKey`). */
const jobs = new Map<string, Map<string, Job>>();
const jobKey = (key: string, macId: string) => `${key}:${macId}`;
const jobsOf = (key: string, macId: string) => {
  const k = jobKey(key, macId);
  let m = jobs.get(k);
  if (!m) jobs.set(k, (m = new Map()));
  return m;
};
/** How long a running command waits for its Mac to come back after the channel dropped. */
export let AWAY_MS = 3 * 60_000;
/** Tests: a shorter wait. */
export function setAwayMs(ms: number) {
  AWAY_MS = ms;
}
/** Server-side heartbeat: checked this often; a Mac silent for SILENT_MS (it pings every 30 s) is gone. */
const BEAT_MS = 25_000;
const SILENT_MS = 75_000;
/** What the Mac told about itself (hello, then every minute): what it can do, its home folder, memory and load. */
export type MacInfo = { caps: string[]; home: string | null; /** When its CPU, memory and disk numbers last came (hello, stats): the apps say how old they are. */ statsAt?: number; /** Its own install's update channel (hello, stats): a Mac's service, or the Windows and Linux desktop app. */ channel?: 'stable' | 'beta' | 'edge'; /** The step of an update of its own install that runs or just ended (computerupdate.ts; hello, stats, update-progress). */ update?: ComputerFeed | null; /** A newer version of its channel is out (true), or it is up to date (false); missing when it cannot say. */ available?: boolean; /** Its service's port and Node (an agent's tool bridges there, cap mcp-relay). */ port?: number; node?: string; guard?: { on: boolean; paired: boolean; phone?: string; mac: string; grants?: string[]; /** minutes one approval there lasts (0: one step) */ window?: number }; memTotalMb?: number; memAvailableMb?: number; cpus?: number; load?: number; cpuPct?: number; diskFree?: number; diskTotal?: number; /** Claude Code there (claudefromcomputer.ts `claudeOfConfig`): installed, signed in
 *  with a Claude account (its config names one; no secret is read), and that account's email. Sent with hello and stats. */ claude?: ClaudeThere; /** The agent commands
 *  installed there (and signed in, where a file tells it), of those the server named in `ready` (agentready.ts). */ agents?: AgentsThere; /** The loopback port of the desktop app's
 *  Chrome relay there on the Taskdesk network (electron/chromerelay.cjs), so the phone app can make a connect code
 *  for that computer's Chrome (chromebridge.ts phoneBridgeUrl). Sent with hello and stats. */ chromePort?: number };
type Conn = { ws: WebSocket; person: string | null; node: MacNode; host: string; label?: string; version: string; agent: string | null; ready: boolean; procs: Map<string, MacProc>; since: number; info: MacInfo };
/** A connection's computer as people see it (its display name, CLAUDE.md "Rules"): results, the command log, texts. */
const shownOf = (c: Conn) => computerLabel({ label: c.label, hostName: c.host, name: c.node.name });
/** Live connections per person (person key → mac node id → Conn). */
const conns = new Map<string, Map<string, Conn>>();
const connsOf = (key: string) => {
  let m = conns.get(key);
  if (!m) conns.set(key, (m = new Map()));
  return m;
};
/** Live ready connection for a specific Mac, else the primary Mac if ready, else the first ready Mac. */
function connFor(person: string | null, macId?: string | null, fallbackAny = false): Conn | undefined {
  const key = keyOf(person);
  const map = conns.get(key);
  if (!map?.size) return undefined;
  if (macId) {
    const exact = map.get(macId);
    return exact?.ready ? exact : undefined;
  }
  const pid = primaryIdOf(load(), key);
  const primary = pid ? map.get(pid) : undefined;
  if (primary?.ready) return primary;
  if (!fallbackAny) return undefined;
  for (const c of map.values()) if (c.ready) return c;
  return undefined;
}
/** Live ready connection matching a Mac guard id (`guard.mac`). */
function connByGuard(person: string | null, guardMac: string): Conn | undefined {
  const map = conns.get(keyOf(person));
  if (!map) return undefined;
  for (const c of map.values()) if (c.ready && c.info.guard?.mac === guardMac) return c;
  return undefined;
}

export type ResolvedMac =
  | { ok: true; id: string; name: string; primary: boolean; online: boolean; conn?: Conn }
  | { ok: false; error: string };

/**
 * Resolves an optional target Mac (node id, place id `my-mac:<id>`, host or name — exact or unambiguous substring)
 * against the person's paired Macs. Omitting `target` (or passing `my-mac`) picks the person's default/primary Mac.
 */
export function resolveMac(person: string | null, target?: string | null): ResolvedMac {
  const d = load();
  const key = keyOf(person);
  const list = pairedList(d, key);
  const pid = primaryIdOf(d, key);
  const map = conns.get(key);
  if (!list.length) return { ok: false, error: 'No computer is paired.' };
  const view = (m: PairedMac) => {
    const c = map?.get(m.id);
    const online = !!c?.ready;
    return { ok: true as const, id: m.id, name: (online ? c?.host : undefined) ?? m.name, primary: m.id === pid, online, conn: online ? c : undefined };
  };
  const raw = target?.trim();
  if (!raw || raw === 'my-mac') {
    const m = list.find((x) => x.id === pid) ?? list[0];
    return view(m);
  }
  const needle = raw.startsWith('my-mac:') ? raw.slice('my-mac:'.length) : raw;
  const byId = list.find((m) => m.id === needle);
  if (byId) return view(byId);
  const low = needle.toLowerCase();
  // Every name a person or agent may use: the host, the network's name and the display name ("Alice's MacBook Pro").
  const names = (m: PairedMac) => [map?.get(m.id)?.host ?? m.name, m.name, computerLabel({ label: map?.get(m.id)?.label ?? m.label, hostName: m.hostName, name: m.name })].map((x) => x.toLowerCase());
  const exact = list.filter((m) => names(m).includes(low));
  if (exact.length === 1) return view(exact[0]);
  const sub = list.filter((m) => names(m).some((x) => x.includes(low)));
  if (sub.length === 1) return view(sub[0]);
  const all = list.map((m) => {
    const v = view(m);
    return `${v.name} (id: ${v.id}, ${v.online ? 'online' : 'offline'}${v.primary ? ', default' : ''})`;
  });
  if (sub.length > 1) return { ok: false, error: `"${target}" matches several computers: ${sub.map((m) => `${view(m).name} (${m.id})`).join(', ')}. Pass a more specific name or id.` };
  return { ok: false, error: `No paired computer matches "${target}". Paired computers: ${all.join(', ')}.` };
}

const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });

export type MacResult = { exitCode: number | null; output: string; ms: number; error?: string; mac?: string; offline?: boolean };

// ---------- Mac guard (macguard.ts on this side, macguardmac.ts on the Mac) ----------

/** The Mac's guard as it said in its hello: on (the Mac's own setting), whether an iPhone is paired, its guard id. */
export const macGuardOf = (person: string | null, macId?: string | null) => connFor(person, macId)?.info.guard ?? null;
/**
 * For display only: the live guard, else what the Mac said last (it is offline). A paired iPhone stays paired while the
 * Mac sleeps, so the apps should say so. Checks and grants use `macGuardOf`, never this.
 */
export function macGuardShown(person: string | null, macId?: string | null): (LastGuard & { live: boolean }) | null {
  const d = load();
  const key = keyOf(person);
  const pid = primaryIdOf(d, key);
  const targetId = macId ?? pid;
  const g = macId ? macGuardOf(person, macId) : macGuardOf(person);
  if (g) return { on: g.on, paired: g.paired, ...(g.phone ? { phone: g.phone } : {}), mac: g.mac, ...(g.window !== undefined ? { window: g.window } : {}), at: Date.now(), live: true };
  const isPrimary = !targetId || targetId === pid;
  const last = isPrimary ? (d.lastGuard?.[key] ?? (targetId ? d.lastGuard?.[guardKey(key, targetId)] : undefined)) : (targetId ? d.lastGuard?.[guardKey(key, targetId)] : undefined);
  return last ? { ...last, live: false } : null;
}
/** Saves the ready Mac's guard when it changed (hello, a guard answer). */
/** The guard ids (`mac`) of the person's paired Macs, as they last said them: a request for any other Mac can never
 *  be answered (the Mac was removed). Only for closing such requests, never to allow anything. */
export function pairedGuardMacs(person: string | null): Set<string> {
  const key = keyOf(person);
  return new Set(Object.entries(load().lastGuard ?? {}).filter(([k]) => k === key || k.startsWith(`${key}:`)).map(([, g]) => g.mac));
}
function rememberGuard(key: string, conn: Conn) {
  const g = conn.ready ? conn.info.guard : undefined;
  if (!g) return;
  const d = load();
  const gk = guardKey(key, conn.node.id);
  const isPrimary = primaryIdOf(d, key) === conn.node.id;
  const old = d.lastGuard?.[gk] ?? (isPrimary ? d.lastGuard?.[key] : undefined);
  if (old && old.on === g.on && old.paired === g.paired && old.phone === g.phone && old.mac === g.mac && old.window === g.window && (!isPrimary || d.lastGuard?.[key])) return;
  const next: LastGuard = { on: g.on, paired: g.paired, ...(g.phone ? { phone: g.phone } : {}), mac: g.mac, ...(g.window !== undefined ? { window: g.window } : {}), at: Date.now() };
  d.lastGuard = { ...d.lastGuard, [gk]: next, ...(isPrimary ? { [key]: next } : {}) };
  save(d);
}
type GuardAnswer = { ok: boolean; error?: string; channel?: string; code?: string; publicKey?: string; host?: string; bound?: boolean; store?: string; presence?: string; loginsKey?: string | null; macNonce?: string; boxes?: Record<string, unknown> };
const guardWaits = new Map<string, (r: GuardAnswer) => void>();
/** Sends a guard message (pair, grant, revoke) to the Mac and waits for its answer. */
export function guardCall(person: string | null, msg: Record<string, unknown>, timeoutMs = 30_000, cap = 'guard', macId?: string | null): Promise<GuardAnswer> {
  const conn = (macId && connByGuard(person, macId)) || connFor(person, macId);
  if (!conn?.ready) return Promise.resolve({ ok: false, error: 'The computer is not connected.' });
  if (!conn.info.caps.includes(cap)) return Promise.resolve({ ok: false, error: `Taskdesk on the computer is too old for this (${cap}): update it there.` });
  const id = randomUUID();
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      guardWaits.delete(id);
      resolve({ ok: false, error: 'The computer did not answer.' });
    }, timeoutMs);
    guardWaits.set(id, (r) => {
      clearTimeout(t);
      resolve(r);
    });
    conn.ws.send(JSON.stringify({ ...msg, id }));
  });
}
/** Gets the grant a task's job needs (macguard.ts sets it; null: no guard on that Mac). */
type GrantProvider = (person: string | null, taskId: string, scope: GuardScope, reason: string, macId?: string) => Promise<string | null>;
let grantProvider: GrantProvider = async () => null;
export const setGrantProvider = (fn: GrantProvider) => void (grantProvider = fn);
/** A guard message to the Mac without an answer (guard-ask, guard-dismiss): only to a Mac that knows it. */
export function guardNotify(person: string | null, msg: Record<string, unknown>, cap = 'guard-ask', macId?: string | null): boolean {
  const conn = reachable(person, cap, macId);
  if (!conn) return false;
  conn.ws.send(JSON.stringify(msg));
  return true;
}
/** Whether `guardNotify` with this cap would reach the computer now (connected, its hello names the cap). */
export const macReachable = (person: string | null, cap: string, macId?: string | null): boolean => !!reachable(person, cap, macId);
function reachable(person: string | null, cap: string, macId?: string | null) {
  const conn = (macId && connByGuard(person, macId)) || connFor(person, macId);
  return conn?.ready && conn.info.caps.includes(cap) && conn.ws.readyState === conn.ws.OPEN ? conn : null;
}
/** What the Mac says by itself about the guard: an answer given there (Touch ID). */
type GuardEvent = (person: string | null, m: Record<string, unknown>, macId?: string) => void;
let guardEvent: GuardEvent = () => {};
export const setGuardEvent = (fn: GuardEvent) => void (guardEvent = fn);
/** An answer to a website-login request given on the Mac with Touch ID (loginsonmac.ts). */
let loginsEvent: GuardEvent = () => {};
export const setLoginsEvent = (fn: GuardEvent) => void (loginsEvent = fn);
/** Website logins one item per approval (itemsonmac.ts): what the Mac sends by itself (sync, Touch ID answers). */
let itemsEvent: GuardEvent = () => {};
export const setItemsEvent = (fn: GuardEvent) => void (itemsEvent = fn);
const itemsWaits = new Map<string, (r: Record<string, unknown>) => void>();
/** Asks the Mac for a live read or a change of an item vault and waits for its answer (`items-result`). */
export function itemsCall(person: string | null, msg: Record<string, unknown>, timeoutMs = 20_000, macId?: string | null): Promise<Record<string, unknown>> {
  const conn = connFor(person, macId);
  if (!conn?.ready || conn.ws.readyState !== conn.ws.OPEN) return Promise.resolve({ ok: false, error: 'The computer is not connected.', offline: true });
  const id = randomUUID();
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      itemsWaits.delete(id);
      // `sent`: the message went out, so the Mac may have acted on it.
      resolve({ ok: false, error: 'The computer did not answer.', offline: true, sent: true });
    }, timeoutMs);
    itemsWaits.set(id, (r) => {
      clearTimeout(t);
      resolve(r);
    });
    conn.ws.send(JSON.stringify({ ...msg, id }));
  });
}
/** Whether the person's Mac is connected and does item vaults. */
export const macDoesItems = (person: string | null, macId?: string | null) => !!connFor(person, macId)?.ready;

/**
 * Settings › Maintenance › Update settings (the web, the phone apps): the update channel of a paired computer's own
 * install, set by the person. The computer writes it itself (a Mac's service: its ~/.taskdesk/update-channel, which
 * update-mac.sh follows; the Windows and Linux desktop app: the same file, its updater's channel) and answers with the
 * channel it now follows. Not a job: nothing runs there, so no grant of the computer guard is asked.
 */
export async function setChannelOn(person: string | null, macId: string | null | undefined, channel: 'stable' | 'beta' | 'edge'): Promise<{ ok: true; channel: string } | { ok: false; error: string; status: number }> {
  const conn = connFor(person, macId);
  if (!conn?.ready) return { ok: false, error: 'The computer is not connected: open Taskdesk there and try again.', status: 409 };
  if (!conn.info.caps.includes('update-channel')) return { ok: false, error: 'Taskdesk on that computer is too old to switch its channel from here: update it there first.', status: 409 };
  const r = await guardCall(person, { t: 'update-channel', channel }, 15_000, 'update-channel', conn.node.id);
  if (!r.ok) return { ok: false, error: r.error ?? 'The computer did not switch its channel.', status: 400 };
  const now = r.channel === 'stable' || r.channel === 'beta' || r.channel === 'edge' ? r.channel : channel;
  conn.info = { ...conn.info, channel: now };
  if ((conn.node.platform ?? 'mac') === 'mac') {
    const was = seenDevices(person).find((d) => d.kind === 'computer' && d.id === conn.node.id);
    noteDevice(person, { ...was, kind: 'computer', id: conn.node.id, name: computerLabel({ label: conn.label, hostName: conn.host, name: conn.node.name }), version: conn.version || was?.version, channel: now });
  }
  return { ok: true, channel: now };
}

/** Whether the person's connected Mac knows this (e.g. "guard-pair2": the one pairing that also binds its logins key). */
export const macHasCap = (person: string | null, cap: string, macId?: string | null) => {
  const conn = connFor(person, macId);
  return !!conn?.ready && conn.info.caps.includes(cap);
};

/** The Mac's hello lists the grants it still has (macguard.ts ends the others). */
type GrantSync = (person: string | null, mac: string, live: string[]) => void;
/** The Mac refused a grant the server holds as live: it ends here (macguard.ts). */
let grantRefused: (person: string | null, id: string, macId?: string) => void = () => {};
export const setGrantRefused = (fn: typeof grantRefused) => void (grantRefused = fn);
let grantSync: GrantSync = () => {};
export const setGrantSync = (fn: GrantSync) => void (grantSync = fn);
/** The Mac is connected (again): macguard.ts hands over an unpair the iPhone signed while it was away. */
type GuardHello = (person: string | null, macId?: string) => void;
let guardHello: GuardHello = () => {};
export const setGuardHello = (fn: GuardHello) => void (guardHello = fn);

/** The upgrade to /macchannel (index.ts). */
export async function handleMacUpgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer, ctx: Ctx) {
  // identify() takes a moment (tailscale whois): a computer that gave up meanwhile has closed the socket, and a write
  // to it then fails with EPIPE. Without a listener that error ended the whole service.
  socket.on('error', () => {});
  const who = await identify(req, ctx).catch((e) => (e as Error).message);
  if (socket.destroyed || !socket.writable) {
    socket.destroy();
    return;
  }
  if (typeof who === 'string') {
    console.log(`[mac] refused a connection: ${who}`);
    socket.end('HTTP/1.1 403 Forbidden\r\nconnection: close\r\ncontent-length: 0\r\n\r\n');
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => attach(ws, ctx.person, who));
}

/** Whether a mesh node joined with the person's own desktop code (mesh.ts). Tests swap it. */
const meshOwnJoin = (person: string | null, nodeId: string): Promise<boolean> => import('./mesh.ts').then((m) => m.joinedWithOwnCode(person, nodeId));
let ownJoin = meshOwnJoin;
export const setOwnJoinForTest = (fn: typeof ownJoin | null) => void (ownJoin = fn ?? meshOwnJoin);

/** A new computer waits for the person's OK: a push to their phones (a tap opens Your computer there). Tests swap it. */
const pushPairing = (person: string | null, node: MacNode) => {
  const name = computerLabel(node);
  void import('./push.ts')
    .then((p) => p.notifyVault(person, `${name} wants to connect`, 'Allow it to run your chats, or refuse it.', `pair-${node.id}`, 'mac'))
    .catch(() => {});
};
let pairingAsked = pushPairing;
export const setPairingAskedForTest = (fn: typeof pairingAsked | null) => void (pairingAsked = fn ?? pushPairing);

/** One computer under two names: the same host name, apart from case, ".local", the "-2" a network adds to a
 *  second device of the same name (a computer that moved from Tailscale to the Taskdesk network) and dots versus
 *  dashes (the network's name for "host.example.box" is "host-example-box"). */
export function sameComputer(a: { name: string; hostName?: string }, b: { name: string; hostName?: string }): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/\.local$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').replace(/-\d+$/, '');
  const na = new Set([a.name, a.hostName].filter((x): x is string => !!x).map(norm));
  return [b.name, b.hostName].filter((x): x is string => !!x).some((x) => na.has(norm(x)));
}

/** Adds (or renews) a paired computer; the first one becomes the default. */
function addPaired(d: Saved, key: string, node: MacNode) {
  const list = pairedList(d, key);
  if (d.quiet?.[key]) delete d.quiet[key][node.id];
  const entry: PairedMac = { id: node.id, name: node.name, pairedAt: Date.now(), ...(node.hostName ? { hostName: node.hostName } : {}), ...(node.label ? { label: node.label } : {}), ...(node.platform ? { platform: node.platform } : {}) };
  const existing = list.findIndex((m) => m.id === node.id);
  if (existing >= 0) list[existing] = { ...entry, ...(list[existing].sameAs ? { sameAs: list[existing].sameAs } : {}) };
  else list.push(entry);
  (d.all ??= {})[key] = list;
  if (!d.primary?.[key]) (d.primary ??= {})[key] = node.id;
  delete d.lastGuard?.[guardKey(key, node.id)];
  if (d.primary[key] === node.id) delete d.lastGuard?.[key];
}

/** A paired computer's connection is ready: it replaces this computer's older connection, and when the default
 *  computer is away and is this same computer under its other name (`sameAs`), this one becomes the default. */
function markReady(conn: Conn) {
  const { person, node } = conn;
  const key = keyOf(person);
  const map = connsOf(key);
  const old = map.get(node.id);
  if (old && old !== conn) old.ws.close(4000, 'replaced');
  conn.ready = true;
  map.set(node.id, conn);
  const d = load();
  const pid = primaryIdOf(d, key);
  const list = pairedList(d, key);
  const prim = list.find((m) => m.id === pid);
  const me = list.find((m) => m.id === node.id);
  if (prim && me && prim.id !== me.id && !map.get(prim.id)?.ready && (me.sameAs === prim.id || prim.sameAs === me.id)) {
    (d.primary ??= {})[key] = me.id;
    syncLegacy(d, key);
    save(d);
    console.log(`[mac] ${conn.host} is the default computer now (the same computer as ${prim.name})`);
  }
  const g = conn.info.guard;
  rememberGuard(key, conn);
  if (g?.on && g.grants) grantSync(person, g.mac, g.grants);
  // `agents`: the commands a task's engine may start there; the computer says in its stats which it has (agentready.ts).
  conn.ws.send(JSON.stringify({ t: 'ready', person, agents: computerBins() }));
  guardHello(person, node.id);
  console.log(`[mac] ${conn.host} is connected${person ? ` (${person})` : ''}`);
  macReady(person, node.id);
  changed(person);
  resumeJobs(conn);
  void runQueued(person, node.id);
}

function attach(ws: WebSocket, person: string | null, node: MacNode) {
  const key = keyOf(person);
  const jk = jobKey(key, node.id);
  const conn: Conn = { ws, person, node, host: node.name, version: '', agent: null, ready: false, procs: new Map(), since: Date.now(), info: { caps: [], home: null } };
  const send = (m: unknown) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));
  // Heartbeat: a Mac that went to sleep or lost its network leaves this socket open with nobody behind it (no close
  // ever comes). The Mac pings every 30 s (macagent.ts) and sends stats every minute; nothing from it for SILENT_MS
  // ends the connection, so a dead channel never swallows a command. (The server's own WebSocket pings get no pong
  // back through `tailscale serve`, so they cannot be the signal; the app-level ping keeps the path warm.)
  let seen = Date.now();
  const heard = () => (seen = Date.now());
  ws.on('ping', heard);
  ws.on('pong', heard);
  const ping = setInterval(() => {
    if (Date.now() - seen > SILENT_MS) return ws.terminate();
    send({ t: 'ping' });
  }, BEAT_MS);
  ws.on('message', (raw) => {
    heard();
    let m: { t?: string; host?: string; label?: unknown; version?: string; commit?: string; channel?: string; agent?: string; id?: string; exitCode?: number | null; output?: string; ms?: number; error?: string; d?: string; code?: number | null; signal?: string | null; platform?: unknown } & Partial<Record<keyof MacInfo, unknown>>;
    try {
      m = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!m) return; // the JSON `null`: reading a field of it here would end the service
    if (m.t === 'hello' || m.t === 'stats') {
      const before = conn.info.caps?.join(',');
      conn.info = { ...conn.info, ...macInfo(m), ...(typeof (m as { memTotalMb?: unknown }).memTotalMb === 'number' ? { statsAt: Date.now() } : {}) };
      if (m.t === 'stats') rememberGuard(key, conn);
      // New caps on a live channel (a helper replaced without a service restart, macagent.ts capsHere): the apps read
      // the computer again, and what waits for a cap it now has is asked again (`onMacCaps`; not the ready hooks, which
      // also end "I'm closing my computer" and resume tasks).
      if (m.t === 'stats' && conn.ready && before !== undefined && conn.info.caps?.join(',') !== before) {
        changed(conn.person);
        for (const fn of capsHooks) {
          try {
            fn(conn.person, node.id);
          } catch {}
        }
      }
    }
    if (m.t === 'stats' || m.t === 'pong') return;
    // A step of an update of the computer's own install (computerupdate.ts): the apps follow it in GET /api/mac.
    if (m.t === 'update-progress') {
      if (!conn.ready) return;
      conn.info = { ...conn.info, update: cleanFeed(m.update), ...(typeof m.available === 'boolean' ? { available: m.available } : {}) };
      changed(conn.person);
      return;
    }
    if (m.t === 'out' || m.t === 'err' || m.t === 'exit') {
      const p = typeof m.id === 'string' ? conn.procs.get(m.id) : undefined;
      if (!p) return;
      if (m.t === 'exit') {
        conn.procs.delete(p.id);
        // The Mac refused it for want of a grant the server thought it had: those grants are over here too.
        if (typeof m.guard === 'string') grantRefused(conn.person, '*', conn.node.id);
        p.finish(typeof m.code === 'number' ? m.code : null, typeof m.signal === 'string' ? (m.signal as NodeJS.Signals) : null, typeof m.error === 'string' ? m.error : undefined);
      } else if (typeof m.d === 'string') (m.t === 'out' ? p.stdout : p.stderr).write(Buffer.from(m.d, 'base64'));
      return;
    }
    if (m.t === 'hello') {
      conn.host = typeof m.host === 'string' ? m.host.slice(0, 80) : node.name;
      conn.label = cleanLabel(m.label);
      conn.version = typeof m.version === 'string' ? m.version.slice(0, 40) : '';
      conn.agent = typeof m.agent === 'string' ? m.agent.slice(0, 80) : null;
      const platform = normPlatform(m.platform);
      if (platform) conn.node = node = { ...node, platform };
      const d = load();
      const mine = pairedList(d, key).find((x) => x.id === node.id);
      if (mine && platform && (mine.platform ?? 'mac') !== platform) {
        mine.platform = platform;
        syncLegacy(d, key);
        save(d);
      }
      if (mine) {
        // Settings › Maintenance › Versions (devices.ts): a Mac's own service says its version and channel. Windows and
        // Linux computers are the desktop app, which reports itself from its page.
        if ((node.platform ?? 'mac') === 'mac') noteDevice(person, { kind: 'computer', id: node.id, name: computerLabel({ label: conn.label, hostName: conn.host, name: node.name }), version: conn.version, commit: m.commit, channel: m.channel });
        if ((conn.host && mine.hostName !== conn.host) || (conn.label && mine.label !== conn.label)) {
          if (conn.host) mine.hostName = conn.host;
          if (conn.label) mine.label = conn.label;
          syncLegacy(d, key);
          save(d);
        }
        markReady(conn);
      } else if (d.quiet?.[key]?.[node.id]) {
        // Refused earlier: no new question; the connection ends (the Mac retries slowly). ⇧D lists it with "Allow".
        conn.ws.close(4403, 'not allowed');
      } else {
        void (async () => {
          // Joined the Taskdesk network with a desktop code the person made: that code was their OK (mesh.ts).
          const own = await ownJoin(person, node.id).catch(() => false);
          if (ws.readyState !== ws.OPEN) return;
          const d2 = load();
          if (own) {
            addPaired(d2, key, { ...node, hostName: conn.host, ...(conn.label ? { label: conn.label } : {}) });
            // The computer it was before the move (Tailscale): linked, so the default follows whichever is online.
            const prev = pairedList(d2, key).find((m) => m.id !== node.id && sameComputer(m, { name: node.name, hostName: conn.host }));
            const me = pairedList(d2, key).find((m) => m.id === node.id);
            if (prev && me) me.sameAs = prev.id;
            const pm = pendingMap(d2, key);
            delete pm[node.id];
            (d2.pendingAll ??= {})[key] = pm;
            syncLegacy(d2, key);
            save(d2);
            console.log(`[mac] ${conn.host} joined with its person's own code: paired${person ? ` (${person})` : ''}`);
            markReady(conn);
            return;
          }
          const pmap = pendingMap(d2, key);
          const fresh = !pmap[node.id];
          pmap[node.id] = { ...node, hostName: conn.host, ...(conn.label ? { label: conn.label } : {}), at: Date.now() };
          (d2.pendingAll ??= {})[key] = pmap;
          syncLegacy(d2, key);
          save(d2);
          pendingConnsOf(key).set(node.id, conn);
          pendingAway.delete(jobKey(key, node.id));
          send({ t: 'pending' });
          console.log(`[mac] ${node.name} asks to be paired${person ? ` (${person})` : ''}`);
          changed(person);
          if (fresh) pairingAsked(person, { ...node, hostName: conn.host, ...(conn.label ? { label: conn.label } : {}) });
        })();
      }
      return;
    }
    // An agent of a task that runs on this computer (runner.ts acpTurn, the "my computer" place) calls its Taskdesk
    // tools: only for a task of this connection's person, with that turn's own token (authz.ts openTurnMcpToken).
    if (m.t === 'mcp' && typeof m.id === 'string' && conn.ready) {
      const r = m as { id: string; task?: unknown; connector?: unknown; token?: unknown; body?: unknown };
      const task = typeof r.task === 'string' ? getTask(r.task) : undefined;
      const channelMcp = mcpDispatch();
      // Only while the task runs on this computer with this turn's token: an old token found there later is no key.
      if (!task || (task.owner ?? null) !== conn.person || task.place !== 'my-mac' || !task.busy || !channelMcp || !turnMcpTokenOk(task.id, r.token)) {
        send({ t: 'answer', id: r.id, error: 'Forbidden: not a running chat of this person on this computer, or a wrong token.', forbidden: true });
        return;
      }
      const id = r.body && typeof r.body === 'object' && !Array.isArray(r.body) ? (r.body as { id?: unknown }).id : undefined;
      void channelMcp(task.id, typeof r.connector === 'string' ? r.connector : '', r.body)
        .then((body) => {
          // A message over the channel's limit (4 MB) would close the channel and end every session there: this one
          // call gets an error instead.
          const out = JSON.stringify({ t: 'answer', id: r.id, body });
          if (out.length <= MCP_ANSWER_MAX) return conn.ws.send(out);
          send({ t: 'answer', id: r.id, body: { jsonrpc: '2.0', id: id ?? null, error: { code: -32000, message: `Taskdesk: the tool's answer (${Math.round(out.length / 2 ** 20)} MB) is too large for the connection to this computer. Ask for less at once.` } } });
        })
        .catch((e) => send({ t: 'answer', id: r.id, error: (e as Error).message }));
      return;
    }
    if (m.t === 'guard-local' && conn.ready) {
      guardEvent(conn.person, m as Record<string, unknown>, conn.node.id);
      return;
    }
    // Website logins and item vaults answer only from the default Mac: its guard and logins key are the ones the
    // server uses; another paired Mac (maybe without a guard) must not approve them.
    const isDefault = () => primaryIdOf(load(), key) === node.id;
    if (typeof m.t === 'string' && ITEMS_EVENTS.includes(m.t) && conn.ready) {
      if (!isDefault()) return;
      itemsEvent(conn.person, m as Record<string, unknown>, conn.node.id);
      return;
    }
    if (m.t === 'items-result' && typeof m.id === 'string') {
      const w = itemsWaits.get(m.id);
      itemsWaits.delete(m.id);
      w?.(m as Record<string, unknown>);
      return;
    }
    // logins-claim, logins-minted, logins-mint-failed: a sealed connector's mint request (loginsonmac.ts).
    if ((m.t === 'logins-local' || m.t === 'logins-claim' || m.t === 'logins-minted' || m.t === 'logins-mint-failed') && conn.ready) {
      if (!isDefault()) return;
      loginsEvent(conn.person, m as Record<string, unknown>, conn.node.id);
      return;
    }
    if (m.t === 'guard-result' && typeof m.id === 'string') {
      const w = guardWaits.get(m.id);
      guardWaits.delete(m.id);
      const r = m as { ok?: unknown; error?: unknown; code?: unknown; guard?: unknown; publicKey?: unknown; loginsKey?: unknown; macNonce?: unknown };
      if (r.guard) {
        conn.info = { ...conn.info, ...macInfo({ guard: r.guard }) };
        rememberGuard(key, conn);
      }
      w?.({ ok: r.ok === true, ...(typeof r.error === 'string' ? { error: r.error.slice(0, 300) } : {}), ...(typeof r.code === 'string' ? { code: r.code.slice(0, 20) } : {}), ...(typeof r.publicKey === 'string' && r.publicKey.length < 200 ? { publicKey: r.publicKey, host: conn.host } : {}),
        // The computer's key (loginsmac.ts registerHere, devicekey.cjs register): bound to the Mac's signed helper, and on
        // Windows and Linux where it is kept and how the person says yes there.
        ...((m as { bound?: unknown }).bound === true ? { bound: true } : {}),
        ...(typeof (m as { store?: unknown }).store === 'string' ? { store: String((m as { store: string }).store).slice(0, 20) } : {}),
        ...(typeof (m as { presence?: unknown }).presence === 'string' ? { presence: String((m as { presence: string }).presence).slice(0, 20) } : {}),
        // Pairing (v2): the Mac's logins key and its nonce (macguardmac.ts pairBegin); without them the pairing cannot start.
        ...(typeof r.loginsKey === 'string' && r.loginsKey.length < 200 ? { loginsKey: r.loginsKey } : r.loginsKey === null ? { loginsKey: null } : {}),
        ...(typeof r.macNonce === 'string' && r.macNonce.length < 100 ? { macNonce: r.macNonce } : {}),
        // Linking (loginsmac.ts shareHere): the vaults this computer sealed to the phone (checked again where they land).
        ...((m as { boxes?: unknown }).boxes && typeof (m as { boxes?: unknown }).boxes === 'object' ? { boxes: (m as { boxes: Record<string, unknown> }).boxes } : {}),
      });
      changed(person);
      return;
    }
    if (m.t === 'result' && typeof m.id === 'string') {
      // The Mac keeps a result until it hears this (it sends it again after a reconnect).
      send({ t: 'ack', id: m.id });
      const job = jobs.get(jk)?.get(m.id);
      if (!job) return;
      jobs.get(jk)!.delete(m.id);
      clearTimeout(job.timer);
      if (job.away) clearTimeout(job.away);
      job.resolve({ exitCode: typeof m.exitCode === 'number' ? m.exitCode : null, output: String(m.output ?? '').slice(-(job.msg.t === 'action' ? outputMaxOf(job.msg.name) : OUTPUT_MAX)), ms: Number(m.ms) || 0, mac: shownOf(conn), ...(m.error ? { error: String(m.error).slice(0, 500) } : {}) });
    }
  });
  ws.on('close', () => {
    clearInterval(ping);
    if (conn.ready) macAway(key, conn);
    for (const p of conn.procs.values()) p.finish(null, null, 'The computer went offline while it ran.');
    conn.procs.clear();
    const map = conns.get(key);
    if (map?.get(node.id) === conn) {
      map.delete(node.id);
      if (!map.size) conns.delete(key);
      awaySince.set(jk, Date.now());
      console.log(`[mac] ${conn.host} disconnected`);
      changed(person);
    }
    const pm = pendingConns.get(key);
    if (pm?.get(node.id) === conn) {
      pm.delete(node.id);
      if (!pm.size) pendingConns.delete(key);
      pendingAway.set(jk, Date.now());
      // Its request goes once the grace is over without it coming back (prunePending): the apps read the list again then.
      setTimeout(() => changed(person), PENDING_GRACE_MS + 1000).unref();
    }
  });
  ws.on('error', () => {});
}

const offline = (j: Job, error: string): MacResult => ({ exitCode: null, output: '', ms: Date.now() - j.started, error });

/** Does this command restart the Taskdesk service on the Mac (the service that carries the channel)? */
export function restartsMacService(msg: Record<string, unknown>): boolean {
  if (msg.t !== 'run' || typeof msg.command !== 'string') return false;
  return /\bscripts\/(install|update-mac)\.sh\b|\bpnpm\s+(run\s+)?restart\b|scripts\/restart(-service)?\.sh\b|dev\.taskdesk\.service/.test(msg.command);
}
/** Why the result of a command that restarted the Mac's service is lost (a Mac that does not wait for the result yet). */
const RESTARTED =
  'The command restarted the Taskdesk service on the computer, which carries this channel, so its result is lost (the command itself may have finished). ' +
  'A Mac on a current Taskdesk restarts only after the result is sent: pull its checkout once.';

function endJob(jk: string, id: string, r: MacResult) {
  const j = jobs.get(jk)?.get(id);
  if (!j) return;
  jobs.get(jk)!.delete(id);
  clearTimeout(j.timer);
  if (j.away) clearTimeout(j.away);
  j.resolve(r);
}

/**
 * The channel of a ready Mac closed. A Mac that can resume keeps running what it got and sends the results when it is
 * back: its jobs wait AWAY_MS for that.
 */
function macAway(key: string, conn: Conn) {
  const cur = conns.get(key)?.get(conn.node.id);
  if (cur && cur !== conn && cur.ready) return; // replaced by a newer connection: that one resumes
  const jk = jobKey(key, conn.node.id);
  for (const [id, j] of jobs.get(jk) ?? []) {
    if (j.sentTo !== null && j.sentTo !== conn.agent) continue;
    const min = Math.round(AWAY_MS / 60_000);
    j.away ??= setTimeout(
      () =>
        endJob(
          jk,
          id,
          offline(
            j,
            restartsMacService(j.msg)
              ? `${RESTARTED} The computer was not back within ${min} min: the service may not have come up again (see ~/.taskdesk/service.log and ~/.taskdesk/restart.log there; scripts/install.sh in a terminal on the computer loads it).`
              : `The computer went offline while it ran and was not back within ${min} min (asleep with the lid closed, or no network). It may still finish there.`,
          ),
        ),
      AWAY_MS,
    );
    j.away.unref?.();
  }
}

/**
 * A Mac (re)connected and is ready: the jobs that wait go to it. The same agent instance knows which of them it got
 * (it ignores those, or sends the kept result again); one never sent runs now. A job sent to an earlier instance
 * (the Mac's service restarted) fails: it may have run, and is never run twice.
 */
function resumeJobs(conn: Conn) {
  const jk = jobKey(keyOf(conn.person), conn.node.id);
  for (const [id, j] of jobs.get(jk) ?? []) {
    if (j.sentTo !== null && j.sentTo !== conn.agent) {
      endJob(jk, id, offline(j, restartsMacService(j.msg) ? RESTARTED : 'The Taskdesk service on the computer restarted while it ran; its result is lost.'));
      continue;
    }
    if (j.away) clearTimeout(j.away);
    j.away = null;
    const left = Math.max(j.timeoutMs - (Date.now() - j.started), 1_000);
    j.sentTo = conn.agent;
    conn.ws.send(JSON.stringify({ ...j.msg, timeoutMs: left, resume: true }));
  }
}

/** Connections of Macs that wait for the person's OK (their Allow makes them ready at once): person → macId → Conn. */
const pendingConns = new Map<string, Map<string, Conn>>();
const pendingConnsOf = (key: string) => {
  let m = pendingConns.get(key);
  if (!m) pendingConns.set(key, (m = new Map()));
  return m;
};

function changed(person: string | null) {
  broadcast({ type: 'mac', ...(person ? { person } : {}) });
}

/** Called whenever a person's Mac is connected and ready (again): tasks that waited for it go on (runner.ts). */
const readyHooks = new Set<(person: string | null, macId?: string) => void>();
const capsHooks = new Set<(person: string | null, macId: string) => void>();
/** A connected computer's caps changed without a new hello (its stats say so). */
export function onMacCaps(fn: (person: string | null, macId: string) => void) {
  capsHooks.add(fn);
  return () => void capsHooks.delete(fn);
}
export function onMacReady(fn: (person: string | null, macId?: string) => void) {
  readyHooks.add(fn);
  return () => void readyHooks.delete(fn);
}
function macReady(person: string | null, macId?: string) {
  for (const fn of readyHooks) {
    try {
      fn(person, macId);
    } catch (e) {
      console.error(`[mac] ready hook: ${String(e)}`);
    }
  }
}

/** Is the person's Mac connected (a specific one, else the default Mac, where tasks on "my-mac" run)? `macStatus().online`: any of them. */
export const macConnected = (person: string | null, macId?: string | null) => !!connFor(person, macId, false)?.ready;

/** When each paired Mac last went away (`key:macId`); before its first connection the service's start counts (after a
 *  restart the Mac gets the same time to come back as after a drop). */
const awaySince = new Map<string, number>();
const startedAt = Date.now();
/** How long the person's Mac has not been connected, in ms (0 while it is). runner.ts moves a task on it to the
 *  server after a grace (`macFailover`). */
export function macAwayFor(person: string | null, macId?: string | null): number {
  const key = keyOf(person);
  const id = macId ?? primaryIdOf(load(), key);
  if (!id) return macConnected(person) ? 0 : Date.now() - startedAt;
  if (macConnected(person, id)) return 0;
  return Date.now() - (awaySince.get(jobKey(key, id)) ?? startedAt);
}

/** How long work for the person's computer waits for it to come back before Taskdesk acts on its absence: a task on it
 *  moves to the server (`macFailover` in runner.ts), a run_on_mac job puts up its "Waits for your computer" card
 *  (tools.ts). A service restart or a network blip is back well within it (TASKDESK_MAC_GRACE_MS overrides). */
export const macGraceMs = () => Number(process.env.TASKDESK_MAC_GRACE_MS || 90_000);

/** What is left of the grace for one computer: the full grace while it is connected, 0 once it has been away longer. */
export const macGraceLeft = (person: string | null, macId?: string | null) => Math.max(0, macGraceMs() - macAwayFor(person, macId));

/**
 * Waits quietly for the person's computer (`macId`, else the default one) to be connected and ready, at most `ms`.
 * true at once when it is connected already; false when it is still away after `ms`.
 */
export function untilComputerBack(person: string | null, macId: string | null | undefined, ms: number): Promise<boolean> {
  if (macConnected(person, macId)) return Promise.resolve(true);
  if (ms <= 0) return Promise.resolve(false);
  const key = keyOf(person);
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      clearTimeout(timer);
      off();
      resolve(ok);
    };
    const timer = setTimeout(() => done(macConnected(person, macId)), ms);
    const off = onMacReady((p, id) => {
      if (keyOf(p) === key && (!macId || !id || id === macId) && macConnected(person, macId)) done(true);
    });
  });
}

export type PairedMacStatus = Omit<PairedMac, 'label'> & {
  primary: boolean;
  online: boolean;
  host: string | null;
  /** The display name (`computerLabel`): the only name the apps show. */
  label: string;
  since: number | null;
  info: MacInfo | null;
};

/** Every paired computer of `person` with what Settings › Passwords and keys › Your devices needs: its name, platform, whether it
 *  is connected and its caps (which can make a logins key, which can bind it). */
export function pairedComputers(person: string | null): { id: string; name: string; label: string; platform: ComputerPlatform; online: boolean; primary: boolean; caps: string[] }[] {
  const d = load();
  const key = keyOf(person);
  const pid = primaryIdOf(d, key);
  return pairedList(d, key).map((m) => {
    const c = conns.get(key)?.get(m.id);
    const online = !!c?.ready;
    return { id: m.id, name: (online ? c?.host : null) ?? m.name, label: computerLabel({ label: (online ? c?.label : null) ?? m.label, hostName: (online ? c?.host : null) ?? m.hostName, name: m.name }), platform: m.platform ?? 'mac', online, primary: m.id === pid, caps: online ? [...c!.info.caps] : [] };
  });
}

/** Status for one specific paired Mac (default: the person's primary Mac). */
export function macStatusOf(person: string | null, macId?: string | null) {
  const d = load();
  const key = keyOf(person);
  const list = pairedList(d, key);
  const pid = primaryIdOf(d, key);
  const target = macId ? list.find((m) => m.id === macId) : list.find((m) => m.id === pid) ?? list[0];
  if (!target) return { paired: null, online: false, host: null, since: null, info: null };
  const c = conns.get(key)?.get(target.id);
  const online = !!c?.ready;
  return {
    paired: target,
    online,
    host: online ? c!.host : null,
    label: computerLabel({ label: (online ? c!.label : null) ?? target.label, hostName: (online ? c!.host : null) ?? target.hostName, name: target.name }),
    since: online ? c!.since : null,
    info: online ? c!.info : null,
  };
}

/** A computer's info as the apps get it: an update step that ended a while ago is left out (computerupdate.ts shownFeed). */
const shownInfo = (info: MacInfo): MacInfo => (info.update && !shownFeed(info.update) ? { ...info, update: null } : info);

/** Status for the app: all paired Macs, the primary/default Mac (legacy fields), whether online, and pending Macs. */
export function macStatus(person: string | null) {
  const d = load();
  const key = keyOf(person);
  if (prunePending(d, key)) save(d);
  const list = pairedList(d, key);
  const pid = primaryIdOf(d, key);
  const map = conns.get(key);
  const macs: PairedMacStatus[] = list
    .map((m) => {
      const c = map?.get(m.id);
      const online = !!c?.ready;
      return {
        ...m,
        primary: m.id === pid,
        online,
        host: online ? c!.host : null,
        label: computerLabel({ label: (online ? c!.label : null) ?? m.label, hostName: (online ? c!.host : null) ?? m.hostName, name: m.name }),
        since: online ? c!.since : null,
        info: online ? shownInfo(c!.info) : null,
      };
    })
    .sort((a, b) => (a.primary === b.primary ? a.pairedAt - b.pairedAt : a.primary ? -1 : 1));
  const primary = macs[0] ?? null;
  const active = (primary?.online ? primary : macs.find((m) => m.online)) ?? primary;
  const pendingList = Object.values(pendingMap(d, key)).sort((a, b) => b.at - a.at);
  return {
    paired: primary ? { id: primary.id, name: primary.name, label: primary.label, pairedAt: primary.pairedAt } : null,
    online: macs.some((m) => m.online),
    host: active?.host ?? null,
    label: active?.label ?? null,
    since: active?.since ?? null,
    pending: pendingList[0] ?? null,
    info: active?.info ?? null,
    primaryId: pid,
    macs,
    pendingList,
    /** Computers the person refused: they do not ask again; Allow pairs them after all, Forget lets them ask again. */
    refused: Object.entries(d.quiet?.[key] ?? {})
      .map(([id, q]) => ({ id, ...q }))
      .sort((a, b) => b.at - a.at),
  };
}

/** The person allows (or refuses) a Mac that waits. Allow pairs it alongside any existing Macs and makes it ready right away. */
export function answerPairing(person: string | null, allow: boolean, macId?: string) {
  const d = load();
  const key = keyOf(person);
  // Never an offline computer's old request by default (Allow without an id answers the newest live one).
  prunePending(d, key);
  const pmap = pendingMap(d, key);
  const entries = Object.values(pmap).sort((a, b) => b.at - a.at);
  const quiet = (d.quiet ??= {})[key] ?? {};
  // A computer refused earlier: Allow in ⇧D's "Refused" list pairs it after all (it connects again within a minute).
  const refused = macId && !pmap[macId] && quiet[macId] ? { id: macId, name: quiet[macId].name, ...(quiet[macId].hostName ? { hostName: quiet[macId].hostName } : {}), ...(quiet[macId].platform ? { platform: quiet[macId].platform } : {}), at: quiet[macId].at } : null;
  const p: PendingMac | null = (macId ? pmap[macId] : entries[0]) ?? refused;
  const who = person ?? 'the person';
  if (!p) {
    // A click that found nothing to answer (for example after a restart before the Mac asked again): visible in the log.
    console.log(`[mac] ${who} clicked ${allow ? 'Allow' : 'Refuse'}, but no Mac waits for an OK`);
    throw new Error('No Mac waits for an OK.');
  }
  delete pmap[p.id];
  pendingAway.delete(jobKey(key, p.id));
  (d.pendingAll ??= {})[key] = pmap;
  if (allow) addPaired(d, key, p);
  else d.quiet[key] = { ...quiet, [p.id]: { name: p.name, at: Date.now(), ...(p.hostName ? { hostName: p.hostName } : {}), ...(p.platform ? { platform: p.platform } : {}) } };
  syncLegacy(d, key);
  save(d);
  const conn = pendingConns.get(key)?.get(p.id);
  pendingConns.get(key)?.delete(p.id);
  if (pendingConns.get(key)?.size === 0) pendingConns.delete(key);
  const waiting = !conn ? 'no connection waiting (it pairs at its next connect)' : conn.node.id === p.id ? 'its connection was waiting' : `another device's connection was waiting (${conn.node.name})`;
  console.log(`[mac] ${who} ${allow ? 'allowed' : 'refused'} ${p.name} (${p.id}): ${waiting}`);
  if (conn && allow && conn.node.id === p.id) markReady(conn);
  else if (conn && !allow) conn.ws.close(4403, 'not allowed');
  changed(person);
}

/** Forgets a refused computer without pairing it: it may ask again (⇧D's "Refused" list). */
export function forgetRefused(person: string | null, macId: string) {
  const d = load();
  const key = keyOf(person);
  if (!d.quiet?.[key]?.[macId]) throw new Error('No such refused computer.');
  delete d.quiet[key][macId];
  save(d);
  changed(person);
}

/** Sets which paired Mac is the person's default Mac. */
export function setPrimaryMac(person: string | null, macId: string) {
  const d = load();
  const key = keyOf(person);
  const list = pairedList(d, key);
  if (!list.some((m) => m.id === macId)) throw new Error('That Mac is not paired.');
  (d.primary ??= {})[key] = macId;
  const g = d.lastGuard?.[guardKey(key, macId)];
  if (g) (d.lastGuard ??= {})[key] = g;
  else delete d.lastGuard?.[key];
  syncLegacy(d, key);
  save(d);
  changed(person);
}

/** Give a paired computer a name of the person's own (the list shows it; a live connection still shows its host name). */
export function renameMac(person: string | null, macId: string, name: string) {
  const clean = name.trim().slice(0, 80);
  if (!clean) throw new Error('The name is empty.');
  const d = load();
  const key = keyOf(person);
  const m = pairedList(d, key).find((x) => x.id === macId);
  if (!m) throw new Error('That computer is not paired.');
  m.name = clean;
  syncLegacy(d, key);
  save(d);
  changed(person);
}

/** Forget one paired Mac (when `macId` is given) or all paired Macs of the person (its connection closes; it may ask again). */
export function unpair(person: string | null, macId?: string) {
  const d = load();
  const key = keyOf(person);
  if (macId) {
    const next = pairedList(d, key).filter((m) => m.id !== macId);
    (d.all ??= {})[key] = next;
    const pmap = pendingMap(d, key);
    delete pmap[macId];
    (d.pendingAll ??= {})[key] = pmap;
    delete d.lastGuard?.[guardKey(key, macId)];
    if (d.quiet?.[key]) delete d.quiet[key][macId];
    if (d.primary?.[key] === macId) {
      delete d.primary[key];
      delete d.lastGuard?.[key];
      const newPrimary = next[0]?.id;
      if (newPrimary) {
        d.primary[key] = newPrimary;
        const ng = d.lastGuard?.[guardKey(key, newPrimary)];
        if (ng) (d.lastGuard ??= {})[key] = ng;
      }
    }
    syncLegacy(d, key);
    save(d);
    const map = conns.get(key);
    map?.get(macId)?.ws.close(4403, 'unpaired');
    map?.delete(macId);
    if (map?.size === 0) conns.delete(key);
    pendingConns.get(key)?.get(macId)?.ws.close(4403, 'unpaired');
    pendingConns.get(key)?.delete(macId);
    if (pendingConns.get(key)?.size === 0) pendingConns.delete(key);
    changed(person);
    return;
  }
  const existing = pairedList(d, key);
  delete d.macs[key];
  delete d.all?.[key];
  delete d.primary?.[key];
  delete d.pending[key];
  delete d.pendingAll?.[key];
  delete d.lastGuard?.[key];
  for (const m of existing) delete d.lastGuard?.[guardKey(key, m.id)];
  delete d.quiet?.[key];
  save(d);
  for (const c of conns.get(key)?.values() ?? []) c.ws.close(4403, 'unpaired');
  conns.delete(key);
  for (const c of pendingConns.get(key)?.values() ?? []) c.ws.close(4403, 'unpaired');
  pendingConns.delete(key);
  changed(person);
}

// ---------------------------------------------------------------------------------------------------------------
// "Run on my Mac without asking": the person's own setting (settings.ts), never an agent's.

/** How the log and the chat name a run without a click. */
export const autoBy = (person: string | null) => `without asking (${userName(person)}’s setting)`;

export function macAuto(person: string | null): { on: boolean } {
  return { on: getSettings(person).macAuto };
}

/** Does this command of the person's agents run without a card? (Every kind: commands, shell syntax, file writes.) */
export function macAutoRuns(person: string | null, _cmd?: { command: string; action?: MacAction }): boolean {
  return macAuto(person).on;
}

/**
 * The person switches "Run on my Mac without asking". Switched on, the Mac commands that wait on their open cards run
 * at once (or queue while the Mac is away).
 */
/** `waiting`: also run the person's run_on_mac cards that wait now. Only the person's own click on a card's "Always
 *  run on my computer" does that; the switch in Settings only covers the next commands, so a switch flipped any other
 *  way never runs a command the person has not seen. */
export function setMacAuto(person: string | null, on: boolean, waiting = false): { on: boolean } {
  saveSettings({ macAuto: on }, person);
  changed(person);
  if (on && waiting) {
    for (const t of listTasks()) {
      if ((t.owner ?? null) !== person || t.status === 'archived') continue;
      for (const e of getEvents(t.id)) {
        if (e.kind !== 'ask' || e.answered || e.proposal?.kind !== 'mac' || (e as { mac?: MacState }).mac?.[0]) continue;
        if (e.commands[0]) approveCardCommand(t.id, e.id, 0, autoBy(person));
      }
    }
  }
  return macAuto(person);
}

/** The card for a Mac command that asks first: Run on my computer / Always run on my computer / Don't run (routes/tasks.ts). */
export function askMacCard(taskId: string, why: string, cmd: Command, offline: boolean): AskEv {
  const owner = getTask(taskId)?.owner ?? null;
  const pinned = cmd.mac && macStatus(owner).macs.length > 1 ? resolveMac(owner, cmd.mac) : null;
  const which = pinned?.ok ? ` (${pinned.name})` : '';
  const cw = computerWord(owner, pinned?.ok ? pinned.id : null);
  return addEvent(taskId, {
    kind: 'ask',
    question: `Run this on your ${cw}${which}? ${why.trim()}`,
    context: `${offline ? `Your ${cw} is offline now: approved, it runs when the ${cw} is back. ` : ''}**Always run on my ${cw}** runs it and lets your agents' commands for your ${cw} run without asking from now on. Switch it off in ⇧D.`,
    options: [
      { label: `Run on my ${cw}`, reply: 'mac-run' },
      { label: `Always run on my ${cw}`, reply: 'mac-always' },
      { label: 'Don’t run', reply: 'mac-no' },
    ],
    links: [],
    commands: [cmd],
    media: [],
    proposal: { kind: 'mac' },
  }) as AskEv;
}

// ---------------------------------------------------------------------------------------------------------------
// Running

/** What Taskdesk's own step is for, so the computer's question names it in plain words instead of only the script
 *  (electron/computeragent.cjs `confirmText`: a fixed list, the server sends no free text). */
export type MacPurpose = 'import-scan' | 'import-copy' | 'claude-key' | 'signin-chatgpt' | 'signin-google' | 'signin-openrouter';
export type MacCommand = { command: string; cwd?: string; action?: MacAction; secret?: boolean; timeoutMs?: number; mac?: string; purpose?: MacPurpose };

/** Runs one command (or action) on the person's Mac (a specific one via `cmd.mac`, else the default Mac) and logs it. Never throws: errors come back in the result. */
export async function runOnMac(person: string | null, taskId: string, cmd: MacCommand, approvedBy: string): Promise<MacResult> {
  const started = Date.now();
  const shown = cmd.action ? actionLabel(cmd.action) : cmd.command;
  const resolved = cmd.mac ? resolveMac(person, cmd.mac) : null;
  const conn = resolved ? (resolved.ok ? resolved.conn : undefined) : connFor(person, null, false);
  let r: MacResult;
  if (resolved && !resolved.ok) {
    r = { exitCode: null, output: '', ms: 0, error: resolved.error };
  } else if (!conn?.ready) {
    r = { exitCode: null, output: '', ms: 0, error: 'The computer is not connected.', offline: true, ...(resolved?.ok ? { mac: resolved.name } : {}) };
  } else {
    const id = randomUUID();
    const timeoutMs = Math.min(Math.max(cmd.timeoutMs ?? MAX_MS, 1_000), MAX_MS);
    const key = keyOf(person);
    const macId = conn.node.id;
    const base = cmd.action
      ? { t: 'action', id, name: cmd.action.name, args: cmd.action.args ?? {} }
      : { t: 'run', id, command: cmd.command, ...(cmd.cwd ? { cwd: cmd.cwd } : {}) };
    if (cmd.purpose) Object.assign(base, { purpose: cmd.purpose });
    const context = jobContext(person, taskId);
    // Mac guard: the grant of this task for this Mac (asked on the Mac / iPhone when there is none).
    const scope = scopeOf(base);
    let grant: string | null = null;
    let refused: string | null = null;
    if (scope) {
      try {
        grant = await grantProvider(person, taskId, scope, `run_on_mac: ${shown}`.slice(0, 1200), macId);
      } catch (e) {
        refused = (e as Error).message;
      }
    }
    // A retry gets a new job id: the Mac keeps each id's first result (a resend of the same id gets that answer).
    const send = (grant: string | null, id = base.id) => new Promise<MacResult>((resolve) => {
      const msg = { ...base, ...context, id, ...(grant ? { grant } : {}) };
      // The Mac stops the command at timeoutMs; a little longer here for the result to arrive (and for a Mac that was
      // away a moment). Past that, the job ends here.
      const timer = setTimeout(() => {
        jobsOf(key, macId).delete(id);
        const j = job;
        if (j.away) clearTimeout(j.away);
        resolve({ exitCode: null, output: '', ms: Date.now() - started, mac: shownOf(conn), error: `No result after ${Math.round(timeoutMs / 1000)} s${j.away ? ' (the computer was offline)' : ''}.` });
      }, timeoutMs + 15_000);
      const job: Job = { resolve, timer, away: null, msg, started, timeoutMs, sentTo: conn.agent };
      jobsOf(key, macId).set(id, job);
      conn.ws.send(JSON.stringify({ ...msg, timeoutMs }));
    });
    r = refused ? { exitCode: null, output: '', ms: 0, mac: shownOf(conn), error: refused } : await send(grant);
    // The Mac does not know the grant the server sent (it dropped its grants: a new pairing, a restart before it kept
    // them): that grant is over here too, and the person is asked again (push, the Mac's dialog), once.
    if (grant && scope && !refused && r.exitCode === null && /needs an approval for/.test(r.error ?? '')) {
      grantRefused(person, grant, macId);
      try {
        const again = await grantProvider(person, taskId, scope, `run_on_mac: ${shown}`.slice(0, 1200), macId);
        jobsOf(key, macId).delete(id);
        r = await send(again, randomUUID());
      } catch (e) {
        r = { exitCode: null, output: '', ms: 0, mac: shownOf(conn), error: (e as Error).message };
      }
    }
  }
  const macName = r.mac ?? (conn ? shownOf(conn) : undefined) ?? (resolved?.ok ? resolved.name : undefined);
  log({ at: started, person: keyOf(person), taskId, command: shown, ...(macName ? { mac: macName } : {}), approvedBy, exitCode: r.exitCode, ms: r.ms || Date.now() - started, ...(cmd.secret ? { secret: true } : {}), ...(r.error ? { error: r.error } : {}) });
  if (cmd.secret) r = { ...r, output: '' };
  return r;
}

/** The Mac can confirm passkeys for the server browser (its agent says so). */
export const macPasskeys = (person: string | null, macId?: string | null) => !!connFor(person, macId)?.ready;

/**
 * A passkey request of the server browser (passkeyrelay.ts), confirmed on the person's Mac in its Taskdesk Chrome.
 * The answer is JSON (passkey.ts parseAnswer). Logged with the site only, never the request or the answer.
 */
export async function passkeyOnMac(person: string | null, req: RelayRequest, timeoutMs: number, macId?: string | null): Promise<MacResult> {
  const conn = connFor(person, macId);
  const started = Date.now();
  let r: MacResult;
  if (!conn?.ready) r = { exitCode: null, output: '', ms: 0, error: 'The computer is not connected.', offline: true };
  else {
    const id = randomUUID();
    const key = keyOf(person);
    const cid = conn.node.id;
    const msg = { t: 'passkey', id, origin: req.origin, op: req.op, publicKey: req.publicKey };
    r = await new Promise<MacResult>((resolve) => {
      const timer = setTimeout(() => {
        jobsOf(key, cid).delete(id);
        resolve({ exitCode: null, output: '', ms: Date.now() - started, mac: shownOf(conn), error: `No answer from the computer after ${Math.round(timeoutMs / 1000)} s.` });
      }, timeoutMs + 10_000);
      const job: Job = { resolve, timer, away: null, msg, started, timeoutMs, sentTo: conn.agent };
      jobsOf(key, cid).set(id, job);
      conn.ws.send(JSON.stringify({ ...msg, timeoutMs }));
    });
  }
  log({ at: started, person: keyOf(person), taskId: 'browser', command: `passkey ${req.op === 'create' ? 'creation' : 'sign-in'} for ${req.origin} (server browser)`, ...(conn?.host ? { mac: shownOf(conn) } : {}), approvedBy: 'the person, on the computer', exitCode: r.exitCode, ms: r.ms || Date.now() - started, ...(r.error ? { error: r.error } : {}) });
  return r;
}

/**
 * Whether a computer can take the whole extension. A Mac writes its own copy (macagent.ts, every file of it); the desktop
 * app on Windows and Linux writes what the server sends, and only one that says "chrome-extra" writes more than the
 * three files of the extension before 1.0 (an older one would leave the extension without its shared.js and pages).
 */
export function chromeExtraOk(platform: ComputerPlatform | undefined, caps: string[]): boolean {
  return (platform ?? 'mac') === 'mac' || caps.includes('chrome-extra');
}

/**
 * Installs or updates the Taskdesk Chrome Bridge extension on `person`'s paired computer (~/.taskdesk/chrome-extension).
 * Only called from the person's own click in Settings › Your computer (routes/browser.ts refuses agents).
 */
export async function installChromeOnMac(
  person: string | null,
  files: Record<'manifest.json' | 'background.js' | 'config.js', string>,
  openChrome: boolean,
  macId?: string | null,
  timeoutMs = 20_000,
  extra: Record<string, string> = {},
): Promise<MacResult> {
  const conn = connFor(person, macId);
  const started = Date.now();
  let r: MacResult;
  if (!conn?.ready) r = { exitCode: null, output: '', ms: 0, error: 'Your computer is not connected.', offline: true };
  else if (!chromeExtraOk(conn.node.platform, conn.info.caps)) {
    r = { exitCode: null, output: '', ms: 0, mac: shownOf(conn), error: 'Update the Taskdesk desktop app on your computer, then try again: this version writes only part of the Chrome extension. Or use Download extension (.zip, developer install).' };
  } else {
    const id = randomUUID();
    const key = keyOf(person);
    const cid = conn.node.id;
    // `extra`: the popup, confirm page and icons (base64), for computers without their own copy (Windows, Linux).
    const msg = { t: 'chrome-install', id, files, extra, openChrome };
    r = await new Promise<MacResult>((resolve) => {
      const timer = setTimeout(() => {
        jobsOf(key, cid).delete(id);
        resolve({ exitCode: null, output: '', ms: Date.now() - started, mac: shownOf(conn), error: `No answer from the computer after ${Math.round(timeoutMs / 1000)} s.` });
      }, timeoutMs);
      const job: Job = { resolve, timer, away: null, msg, started, timeoutMs, sentTo: conn.agent };
      jobsOf(key, cid).set(id, job);
      conn.ws.send(JSON.stringify({ ...msg, timeoutMs }));
    });
  }
  log({
    at: started,
    person: keyOf(person),
    taskId: 'browser',
    command: openChrome ? 'install Taskdesk Chrome extension (~/.taskdesk/chrome-extension)' : 'update Taskdesk Chrome extension (~/.taskdesk/chrome-extension)',
    ...(conn?.host ? { mac: shownOf(conn) } : {}),
    approvedBy: 'the person, in Settings',
    exitCode: r.exitCode,
    ms: r.ms || Date.now() - started,
    ...(r.error ? { error: r.error } : {}),
  });
  return r;
}

/**
 * Update now on a paired computer (Settings › Maintenance › Your computers on the web and the phone apps; the person's
 * click only, routes/mac.ts refuses agents): the named action taskdesk.update, which the computer does itself (its own
 * update script or updater, computerupdate.ts). With the Computer guard on it needs an approval like a command
 * (scopeOf: an action that is not free); the Windows and Linux desktop app asks nothing on its side, since no command
 * of the server runs there, only its own updater. Answers once the update started (or why not); its steps come in
 * `info.update`.
 */
export async function updateComputerNow(person: string | null, macId?: string | null, timeoutMs = 90_000): Promise<{ ok: true; state: UpdateAnswer; mac: string } | { ok: false; error: string; status: number }> {
  const conn = connFor(person, macId);
  if (!conn?.ready) return { ok: false, error: 'The computer is not connected: open Taskdesk there and try again.', status: 409 };
  if (!conn.info.caps?.includes('update-now')) {
    return { ok: false, error: (conn.node.platform ?? 'mac') === 'mac' ? 'Taskdesk on that computer cannot update from here: it runs a checkout by hand, or a version too old for it (update it there once).' : 'The Taskdesk app on that computer is too old to update from here: update it there once.', status: 409 };
  }
  const started = Date.now();
  const id = randomUUID();
  const key = keyOf(person);
  const cid = conn.node.id;
  const msg = { t: 'action', id, name: 'taskdesk.update', args: {}, task: { id: 'update', title: 'Update Taskdesk' } };
  const label = actionLabel({ name: 'taskdesk.update' });
  const scope = macGuardOf(person, cid)?.on ? scopeOf(msg) : null;
  let grant: string | null = null;
  let r: MacResult;
  try {
    if (scope) grant = await grantProvider(person, 'update', scope, `Settings: ${label}`, cid);
    if (!conn.ready || conn.ws.readyState !== conn.ws.OPEN) r = { exitCode: null, output: '', ms: Date.now() - started, mac: conn.host, error: 'The computer went offline.', offline: true };
    else {
      const sent = { ...msg, ...(grant ? { grant } : {}) };
      // The update's first step shows at once, before the computer's own report.
      conn.info = { ...conn.info, update: { where: (conn.node.platform ?? 'mac') === 'mac' ? 'mac' : 'windows', phase: 'starting', at: Date.now() } };
      changed(person);
      r = await new Promise<MacResult>((resolve) => {
        const timer = setTimeout(() => {
          jobsOf(key, cid).delete(id);
          resolve({ exitCode: null, output: '', ms: Date.now() - started, mac: conn.host, error: `No answer from the computer after ${Math.round(timeoutMs / 1000)} s.` });
        }, timeoutMs);
        const job: Job = { resolve, timer, away: null, msg: sent, started, timeoutMs, sentTo: conn.agent };
        jobsOf(key, cid).set(id, job);
        conn.ws.send(JSON.stringify({ ...sent, timeoutMs }));
      });
    }
  } catch (e) {
    r = { exitCode: null, output: '', ms: Date.now() - started, mac: conn.host, error: (e as Error).message };
  }
  log({ at: started, person: key, taskId: 'update', command: label, mac: conn.host, approvedBy: 'the person, in Settings', exitCode: r.exitCode, ms: r.ms || Date.now() - started, ...(r.error ? { error: r.error } : {}) });
  if (r.exitCode !== 0) {
    const error = r.error ?? 'The update did not start on the computer.';
    conn.info = { ...conn.info, update: { where: conn.info.update?.where ?? 'mac', phase: 'failed', message: error.slice(0, 300), at: Date.now() } };
    changed(person);
    return { ok: false, error, status: r.offline ? 409 : 400 };
  }
  const state = answerOf(r.output);
  // Nothing to do, or the system's package manager does it: the step says so (the computer may not report one).
  if (state === 'latest') conn.info = { ...conn.info, update: { where: conn.info.update?.where ?? 'windows', phase: 'latest', at: Date.now() }, available: false };
  if (state === 'package') conn.info = { ...conn.info, update: null };
  if (state !== 'started') changed(person);
  return { ok: true, state, mac: conn.host };
}

/**
 * Opens the Taskdesk extension's Chrome Web Store page in Chrome on `person`'s paired computer, for the phone app's
 * "Open on my computer" (Settings › Agent browser › Your Chrome; the web's Add to Chrome opens the same page where it
 * runs). Only the extension's id goes over the channel, never an address: the computer checks it (32 letters a-p) and
 * builds the one Web Store address itself (macagent.ts and electron/computeragent.cjs `openChromeStore`), so a server
 * cannot make it open anything else. Nothing is installed by it: Chrome's own Add to Chrome there does that. Only a
 * computer that says it can (cap `chrome-store`). The person's click only: routes/browser.ts refuses agents.
 */
export async function openChromeStoreOnMac(person: string | null, ext: string, macId?: string | null, timeoutMs = 20_000): Promise<MacResult> {
  const conn = connFor(person, macId);
  const started = Date.now();
  let r: MacResult;
  if (!/^[a-p]{32}$/.test(ext)) r = { exitCode: null, output: '', ms: 0, error: 'This server names no Chrome Web Store item for the extension.' };
  else if (!conn?.ready) r = { exitCode: null, output: '', ms: 0, error: 'Your computer is not connected.', offline: true };
  else if (!conn.info.caps?.includes('chrome-store')) r = { exitCode: null, output: '', ms: 0, mac: conn.host, error: `Update Taskdesk on your ${computerName(conn.node.platform ?? 'mac')}, then try again: this version cannot open the Chrome Web Store page from the phone yet.` };
  else {
    const id = randomUUID();
    const key = keyOf(person);
    const cid = conn.node.id;
    const msg = { t: 'chrome-store', id, ext };
    r = await new Promise<MacResult>((resolve) => {
      const timer = setTimeout(() => {
        jobsOf(key, cid).delete(id);
        resolve({ exitCode: null, output: '', ms: Date.now() - started, mac: conn.host, error: `No answer from the computer after ${Math.round(timeoutMs / 1000)} s.` });
      }, timeoutMs);
      const job: Job = { resolve, timer, away: null, msg, started, timeoutMs, sentTo: conn.agent };
      jobsOf(key, cid).set(id, job);
      conn.ws.send(JSON.stringify({ ...msg, timeoutMs }));
    });
  }
  log({
    at: started,
    person: keyOf(person),
    taskId: 'browser',
    command: 'open the Taskdesk extension in the Chrome Web Store',
    ...(conn?.host ? { mac: conn.host } : {}),
    approvedBy: 'the person, in the phone app',
    exitCode: r.exitCode,
    ms: r.ms || Date.now() - started,
    ...(r.error ? { error: r.error } : {}),
  });
  return r;
}

/** The calls of the Taskdesk Chrome the phone app makes on the person's Mac (macagent.ts macBrowserOp). */
export const MAC_BROWSER_OPS = ['status', 'sites', 'preview', 'open', 'send', 'share'] as const;
export type MacBrowserOp = (typeof MAC_BROWSER_OPS)[number];
const MAC_BROWSER_WORDS: Record<MacBrowserOp, string> = { status: 'read', sites: 'list the sites of', preview: 'read the cookie names of a site in', open: 'open', send: 'send a login from', share: 'share' };

/**
 * One call of the Taskdesk Chrome (a Chrome profile of its own on the person's Mac, server/macbrowser.ts) from the phone
 * app, run on the person's own paired Mac over this channel: its state, its sites, open it, Send login to server, Share
 * with the server's agents. Only a computer whose own Taskdesk service says it can (cap `macbrowser`). Sending a login and starting to share
 * need the Computer guard's approval when it is on (scopeOf), as a command does; the rest runs at once. The person's
 * click only: routes/browser.ts refuses agents. Resolves the Mac's answer (JSON) or an error.
 */
export async function macBrowserOnMac(person: string | null, op: MacBrowserOp, args: { site?: string; on?: boolean } = {}, macId?: string | null, timeoutMs = 60_000): Promise<MacResult> {
  const conn = connFor(person, macId);
  const started = Date.now();
  let r: MacResult;
  const site = typeof args.site === 'string' ? args.site.slice(0, 300) : undefined;
  const label = `${op === 'share' && args.on === false ? 'stop sharing' : MAC_BROWSER_WORDS[op]} the Taskdesk Chrome${site && (op === 'send' || op === 'preview') ? ` (${site})` : ''}`;
  if (!conn?.ready) r = { exitCode: null, output: '', ms: 0, error: 'Your computer is not connected.', offline: true };
  // Cap `macbrowser`: the computer's own Taskdesk service says it can (macagent.ts); the desktop app on Windows and
  // Linux has no Taskdesk Chrome, and an older service cannot do it yet.
  else if (!conn.info.caps?.includes('macbrowser')) r = { exitCode: null, output: '', ms: 0, mac: shownOf(conn), error: (conn.node.platform ?? 'mac') === 'mac' ? 'Update Taskdesk on your Mac, then try again: this version cannot do it from the phone yet.' : 'The Taskdesk Chrome is on a Mac only.' };
  else {
    const id = randomUUID();
    const key = keyOf(person);
    const cid = conn.node.id;
    const msg = { t: 'macbrowser', id, op, ...(site !== undefined ? { site } : {}), ...(op === 'share' ? { on: args.on === true } : {}) };
    const scope = macGuardOf(person, cid)?.on ? scopeOf(msg) : null;
    let grant: string | null = null;
    let refused: string | null = null;
    if (scope) {
      try {
        grant = await grantProvider(person, 'browser', scope, `Settings: ${label}`, cid);
      } catch (e) {
        refused = (e as Error).message;
      }
    }
    if (refused) r = { exitCode: null, output: '', ms: Date.now() - started, mac: shownOf(conn), error: refused };
    else if (!conn.ready || conn.ws.readyState !== conn.ws.OPEN) r = { exitCode: null, output: '', ms: Date.now() - started, mac: shownOf(conn), error: 'Your computer went offline.', offline: true };
    else {
      const sent = { ...msg, ...(grant ? { grant } : {}) };
      r = await new Promise<MacResult>((resolve) => {
        const timer = setTimeout(() => {
          jobsOf(key, cid).delete(id);
          resolve({ exitCode: null, output: '', ms: Date.now() - started, mac: shownOf(conn), error: `No answer from the computer after ${Math.round(timeoutMs / 1000)} s.` });
        }, timeoutMs);
        const job: Job = { resolve, timer, away: null, msg: sent, started, timeoutMs, sentTo: conn.agent };
        jobsOf(key, cid).set(id, job);
        conn.ws.send(JSON.stringify({ ...sent, timeoutMs }));
      });
    }
  }
  // Reads are not logged (the page asks for the state each time it opens); what changes something is.
  if (op === 'open' || op === 'send' || op === 'share') {
    log({
      at: started,
      person: keyOf(person),
      taskId: 'browser',
      command: label,
      ...(conn?.host ? { mac: shownOf(conn) } : {}),
      approvedBy: 'the person, in the phone app',
      exitCode: r.exitCode,
      ms: r.ms || Date.now() - started,
      ...(r.error ? { error: r.error } : {}),
    });
  }
  return r;
}

// ---------------------------------------------------------------------------------------------------------------
// Cards: a command with where "mac" on a question card

type AskEv = Extract<ReturnType<typeof getEvents>[number], { kind: 'ask' }>;
export type MacState = Record<number, { state: 'queued' | 'running'; by: string }>;

/** A card whose command waits for the person's computer (approved, queued until it is back, or running there): it stays
 *  open next to a newer card, since closing it would drop the job that run_on_mac promised to run (runQueued). */
export function waitsForComputer(e: { kind: string; commands?: { where?: string }[] }): boolean {
  if (e.kind !== 'ask') return false;
  const state = (e as { mac?: MacState }).mac ?? {};
  return Object.entries(state).some(([i, s]) => (s.state === 'queued' || s.state === 'running') && e.commands?.[Number(i)]?.where === 'mac');
}

function findAsk(taskId: string, askId: string): AskEv | undefined {
  return getEvents(taskId).find((e): e is AskEv => e.kind === 'ask' && e.id === askId);
}

function setState(taskId: string, ask: AskEv, index: number, v: MacState[number] | null) {
  const cur = { ...((ask as { mac?: MacState }).mac ?? {}) };
  if (v) cur[index] = v;
  else delete cur[index];
  patchEvent(taskId, ask.id, { mac: cur });
}

/** What the card hears back: the runner's message hook (set by routes/tasks.ts, so no import cycle). */
type Notify = (taskId: string, text: string, mode: 'wait' | 'continue', askId?: string) => void;
let notify: Notify = () => {};
export function setMacNotify(fn: Notify) {
  notify = fn;
}

/**
 * A Mac command of a card runs: the person clicked "Run on Mac", or an agent's run_on_mac while the Mac is away.
 * Online: it runs now. Offline: it waits on the card and runs when the Mac connects.
 */
export function approveCardCommand(taskId: string, askId: string, index: number, approver: string): 'running' | 'queued' {
  const task = getTask(taskId);
  const ask = findAsk(taskId, askId);
  const cmd = ask?.commands[index];
  if (!task || !ask || !cmd || cmd.where !== 'mac') throw new Error('This command is not on the card.');
  if (ask.answered) throw new Error('The card is answered already.');
  // A second click while it waits or runs changes nothing.
  const now = (ask as { mac?: MacState }).mac?.[index];
  if (now) return now.state;
  const person = task.owner ?? null;
  const target = resolveMac(person, cmd.mac);
  const ready = target.ok ? target.online : false;
  if (!ready) {
    setState(taskId, ask, index, { state: 'queued', by: approver });
    return 'queued';
  }
  void runCard(taskId, askId, index, approver);
  return 'running';
}

async function runCard(taskId: string, askId: string, index: number, approver: string) {
  const ask0 = findAsk(taskId, askId);
  const cmd = ask0?.commands[index];
  const task = getTask(taskId);
  if (!ask0 || !cmd || !task) return;
  setState(taskId, ask0, index, { state: 'running', by: approver });
  const r = await runOnMac(task.owner ?? null, taskId, cmd, approver);
  const ask = findAsk(taskId, askId);
  const isOffline = r.exitCode === null && (r.offline || r.error === 'The computer is not connected.');
  if (ask) setState(taskId, ask, index, isOffline ? { state: 'queued', by: approver } : null);
  if (isOffline) return;
  cardDone(taskId, cmd, r, { askId, index }, approver);
}

/** The command event and what the agent hears, as for a terminal command of a card. */
function cardDone(taskId: string, cmd: Command, r: MacResult, card: { askId: string; index: number }, approver: string) {
  const code = r.exitCode ?? -1;
  const ask0 = findAsk(taskId, card.askId);
  // run_on_mac's card that waited for the computer: the result is what the agent waits for, so the run answers it
  // (also with a failing exit code) and the card closes by itself.
  const isAsk = ask0?.proposal?.kind === 'mac' || (!!ask0?.macJob && !ask0.answered);
  // A message answered the card while its command waited for the Mac: the command still ran, the agent hears it.
  const lateRun = !isAsk && !!ask0?.answered;
  addEvent(taskId, {
    kind: 'command',
    label: cmd.label,
    command: cmd.command,
    exitCode: r.exitCode,
    where: 'mac',
    ...(cmd.secret ? { secret: true } : { output: tailOf(r) }),
    ...card,
  });
  const t = getTask(taskId);
  if (!t || t.status === 'archived') return;
  // A run_on_mac that asked first: the run answers the card, the agent gets the result either way.
  // (The runner never answers a proposal card itself, so it is marked here.)
  if (isAsk) patchEvent(taskId, card.askId, { answered: true });
  if (isAsk) return notify(taskId, `${resultText(cmd, r, `approved: ${approver}`)}\nContinue.`, 'continue', card.askId);
  if (lateRun) return notify(taskId, `${resultText(cmd, r, `approved: ${approver}`)}\n(It waited for the computer and ran when the computer came back.)`, 'continue');
  // Who ran it is the owner's Mac; `approver` can be "without asking (…’s setting)", which is no name.
  const next = afterCardCommand(getEvents(taskId), card.askId, code, `${userName(t.owner ?? null)}’s Mac`);
  if (next.action === 'answer') notify(taskId, next.text, 'continue', card.askId);
  else if (next.action === 'inform') notify(taskId, next.text, 'wait');
  else if (code !== 0) notify(taskId, `The command \`${cmd.command}\` failed on the computer (exit code ${r.exitCode ?? 'none'}${r.error ? `: ${r.error}` : ''}).${cmd.secret ? '' : `\nOutput (last lines):\n\`\`\`\n${tailOf(r)}\n\`\`\``}\nThe card stays open; fix the cause or ask again.`, 'wait');
}

const tailOf = (r: MacResult) => (r.error ? `${r.output ? `${r.output.slice(-1500)}\n` : ''}${r.error}` : r.output.slice(-1500));

/** After one of the person's Macs connects: run the commands approved for it while it was away (oldest first). */
async function runQueued(person: string | null, macId?: string) {
  for (const t of listTasks()) {
    if ((t.owner ?? null) !== person || t.status === 'archived') continue;
    for (const e of getEvents(t.id)) {
      // An approved command runs also when a message answered its card meanwhile; only a card the agent closed is off.
      if (e.kind !== 'ask' || (e as { closed?: string }).closed) continue;
      const state = (e as { mac?: MacState }).mac ?? {};
      for (const [i, s] of Object.entries(state)) {
        const idx = Number(i);
        const cmd = e.commands[idx];
        if (macId && cmd) {
          const target = resolveMac(person, cmd.mac);
          if (target.ok && target.id !== macId) continue;
        }
        // Read again right before: a second runQueued (the Mac reconnected meanwhile) may have run it already.
        const now = (findAsk(t.id, e.id) as { mac?: MacState } | undefined)?.mac?.[idx];
        if (s.state === 'queued' && now?.state === 'queued') await runCard(t.id, e.id, idx, s.by);
      }
    }
  }
}

/** For the agent's tool result and the log: the output (or error) of a run, cut to the end. */
export function resultText(cmd: { command: string; secret?: boolean; mac?: string }, r: MacResult, why: string): string {
  const on = cmd.mac && r.mac ? r.mac : 'the computer';
  if (r.exitCode === null) return `It did not run on ${on}: ${r.error ?? 'unknown error'}.`;
  const out = cmd.secret ? '(Output not shown: secret.)' : `Output:\n\`\`\`\n${(r.output || '').slice(-8000)}\n\`\`\``;
  return `Ran on ${on} (${why}), exit code ${r.exitCode}.\n${out}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Processes on the Mac: a whole Claude Code session of a task that runs on the Mac (macplace.ts), with its stdin and
// stdout streamed over the channel. Only Taskdesk itself starts them, for a task its owner put on their Mac.

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
function macInfo(m: Partial<Record<keyof MacInfo, unknown>>): Partial<MacInfo> {
  const out: Partial<MacInfo> = {};
  if (Array.isArray(m.caps)) out.caps = m.caps.filter((c): c is string => typeof c === 'string' && c.length <= 40).slice(0, 64);
  // A Mac or Linux home (/…), or a Windows one (C:\\Users\\…).
  if (typeof m.home === 'string' && /^(\/|[A-Za-z]:\\)/.test(m.home) && m.home.length < 300) out.home = m.home;
  const g = m.guard as { on?: unknown; paired?: unknown; phone?: unknown; mac?: unknown; grants?: unknown; window?: unknown } | undefined;
  if (g && typeof g === 'object' && typeof g.mac === 'string' && /^[a-f0-9]{16,64}$/.test(g.mac)) {
    out.guard = { on: g.on === true, paired: g.paired === true, mac: g.mac };
    if (typeof g.phone === 'string' && /^[A-Za-z0-9+/=]{80,100}$/.test(g.phone)) out.guard.phone = g.phone;
    if (typeof g.window === 'number' && [0, 15, 60, 120, 240, 480, 1440].includes(g.window)) out.guard.window = g.window;
    if (Array.isArray(g.grants)) out.guard.grants = g.grants.filter((x): x is string => typeof x === 'string').slice(0, 200);
  }
  const ch = m.channel === 'trunk' ? 'edge' : m.channel;
  if (ch === 'stable' || ch === 'beta' || ch === 'edge') out.channel = ch;
  if ('update' in m) out.update = cleanFeed(m.update);
  if (typeof m.available === 'boolean') out.available = m.available;
  if (Number.isInteger(m.port) && (m.port as number) > 0 && (m.port as number) < 65536) out.port = m.port as number;
  if (typeof m.node === 'string' && /^(\/|[A-Za-z]:\\)/.test(m.node) && m.node.length < 300 && !/[\n\r]/.test(m.node)) out.node = m.node;
  for (const k of ['memTotalMb', 'memAvailableMb', 'cpus', 'load', 'cpuPct', 'diskFree', 'diskTotal'] as const) if (num(m[k]) !== undefined) out[k] = num(m[k]);
  const cl = claudeThereOf(m.claude);
  if (cl) out.claude = cl;
  const ag = agentsThereOf(m.agents);
  if (ag) out.agents = ag;
  if (Number.isInteger(m.chromePort) && (m.chromePort as number) >= 1024 && (m.chromePort as number) <= 65535) out.chromePort = m.chromePort as number;
  return out;
}

/** The Chrome relay port the person's computer (`macId`, else the default one) said, or null: offline, no relay
 *  (not on the Taskdesk network) or an app too old to say. */
export const computerChromePort = (person: string | null, macId?: string | null): number | null => {
  const c = connFor(person, macId ?? undefined);
  return c?.ready ? (c.info.chromePort ?? null) : null;
};

/** What Claude Code is on a connected computer (its hello and stats), or null: offline, or an app too old to say. */
export const computerClaude = (person: string | null, macId: string): ClaudeThere | null => {
  const c = connFor(person, macId, false);
  return c?.ready ? (c.info.claude ?? null) : null;
};

/** Can the person's Mac (a specific one, or any paired Mac) run processes for a task (connected)? */
/** What the connected default computer is ('mac', 'windows', 'linux'), null while none is connected. */
export const liveComputerPlatform = (person: string | null, macId?: string | null) => {
  const c = connFor(person, macId, false);
  return c?.ready ? (c.node.platform ?? 'mac') : null;
};
export const macCanSpawn = (person: string | null, macId?: string | null) => canSpawn(connFor(person, macId, false));
/** The Cua Driver connector `person`'s tasks get on their default computer (computercua.ts), or null. */
export function computerCua(person: string | null): CuaConnector | null {
  const c = connFor(person, null, false);
  const online = !!c?.ready;
  return cuaConnector({
    platform: online ? (c!.node.platform ?? 'mac') : computerPlatform(person),
    present: canSpawn(c) || hasPairedMac(person) || (online && spawnAllowed(c!.info.caps, { argv: ['cua-driver', 'mcp'] })),
    online,
    caps: online ? c!.info.caps : [],
    auto: macAuto(person).on,
    allowed: computerUseOn(getSettings(person).features),
  });
}
/** Ready, and it runs processes for the server (a Mac, a Linux desktop; a Windows PC runs commands only). */
const canSpawn = (c: Conn | undefined): boolean => !!c?.ready && c.info.caps.includes('spawn');
/** What a computer that asks on its own screen (the desktop app on Windows, Linux) needs to know: the task, and
 *  whether the person lets their agents run without asking (then it does not ask). The Mac ignores both. */
function jobContext(person: string | null, taskId: string) {
  return { task: { id: taskId, title: (getTask(taskId)?.title ?? '').slice(0, 200) }, ...(macAutoRuns(person) ? { auto: true } : {}) };
}

/** stdin goes out in pieces well below the channel's 4 MB message limit. */
const CHUNK = 512 * 1024;

/** A process on the Mac, shaped like a child process for the Agent SDK (SpawnedProcess). */
export class MacProc extends EventEmitter {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly stdin: Writable;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  killed = false;
  private done = false;
  readonly id: string;
  private readonly ws: WebSocket | null;
  constructor(id: string, ws: WebSocket | null) {
    super();
    this.id = id;
    this.ws = ws;
    this.stdin = new Writable({
      write: (chunk: Buffer, _enc, cb) => {
        if (this.done || !chunk.length) return cb();
        for (let i = 0; i < chunk.length; i += CHUNK) {
          const last = i + CHUNK >= chunk.length;
          this.send({ t: 'stdin', id, d: chunk.subarray(i, i + CHUNK).toString('base64') }, last ? () => cb() : undefined);
        }
      },
      final: (cb) => this.send({ t: 'stdin-end', id }, () => cb()),
    });
    this.stdin.on('error', () => {});
  }
  /** While the process waits for its start (the Mac guard's grant), stdin and kill wait too, in order. */
  private queue: [unknown, (() => void) | undefined][] | null = null;
  hold() {
    this.queue ??= [];
  }
  release() {
    const q = this.queue ?? [];
    this.queue = null;
    for (const [m, cb] of q) this.send(m, cb);
  }
  private send(m: unknown, cb?: () => void) {
    if (this.queue) return void this.queue.push([m, cb]);
    if (!this.ws || this.ws.readyState !== this.ws.OPEN) return cb?.();
    this.ws.send(JSON.stringify(m), () => cb?.());
  }
  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    if (this.done) return false;
    this.killed = true;
    this.send({ t: 'kill', id: this.id, signal });
    return true;
  }
  /** The end: exit code (or signal), or an error when it could not run or the Mac went away. */
  finish(code: number | null, signal: NodeJS.Signals | null, error?: string) {
    if (this.done) return;
    this.done = true;
    this.exitCode = code ?? (error ? 1 : null);
    this.signalCode = signal;
    if (error) this.stderr.write(`${error}\n`);
    this.stdout.end();
    this.stderr.end();
    if (error && code === null && !signal && this.listenerCount('error')) this.emit('error', new Error(error));
    this.emit('exit', this.exitCode, signal);
    this.emit('close', this.exitCode, signal);
  }
}

export type MacSpawn = {
  /** argv, run through the person's login shell (so `claude` is found on the Mac's PATH). */
  argv: string[];
  /** Or a shell script for that login shell. */
  script?: string;
  cwd: string;
  /** Environment for the process (secrets too: they travel in this one message over the channel, never logged). */
  env?: Record<string, string>;
  taskId: string;
  /** For the log: what runs ("Claude Code session", "git clone …"). */
  label: string;
  /** Which paired Mac node id to run on (default: the person's default Mac). */
  mac?: string;
  /** 'tool': an MCP server (Cua Driver, …): keeps the Mac awake only while used (awakelease.ts). 'agent': another
   *  agent's session (Antigravity, an ACP agent), which gets its own key and settings (macagent.ts agentEnvOk). */
  kind?: 'session' | 'tool' | 'agent';
  /** Taskdesk's own step: the computer's question says what it is for (MacPurpose). */
  purpose?: MacPurpose;
};

/** Starts a process on the person's Mac. Never throws: when it cannot start, the process ends with an error. */
/** The largest tool answer sent to a computer at once (its socket takes 4 MB per message). */
const MCP_ANSWER_MAX = 3.5 * 2 ** 20;

export function spawnOnMac(person: string | null, o: MacSpawn): MacProc {
  const conn = o.mac ? connFor(person, o.mac, false) : connFor(person, null, false);
  const id = randomUUID();
  // A Windows PC starts only Cua Driver's MCP server (cap `cua`); a Mac or a Linux desktop anything (`spawn`).
  if (!conn || !conn.ready || !spawnAllowed(conn.info.caps, o)) {
    const p = new MacProc(id, null);
    const why = conn?.ready ? 'This computer runs commands only (run_on_mac), not chat sessions or tools.' : 'The computer is not connected.';
    // After the caller's listeners are on (like a child process that fails to start).
    setImmediate(() => p.finish(null, null, why));
    return p;
  }
  const macId = conn.node.id;
  const p = new MacProc(id, conn.ws);
  conn.procs.set(id, p);
  const started = Date.now();
  p.once('exit', (code: number | null) => log({ at: started, person: keyOf(person), taskId: o.taskId, command: o.label, mac: shownOf(conn), approvedBy: 'task on the computer', exitCode: code, ms: Date.now() - started }));
  const msg = { t: 'spawn', id, argv: o.argv, ...(o.kind ? { kind: o.kind } : {}), ...(o.script ? { script: o.script } : {}), ...(o.purpose ? { purpose: o.purpose } : {}), cwd: o.cwd, env: o.env ?? {}, ...jobContext(person, o.taskId) };
  // Mac guard: the grant of this task for this Mac first (asked on the Mac / iPhone when there is none); stdin waits in the meantime.
  // Without a guard on that Mac it starts at once, as before.
  const scope = macGuardOf(person, macId)?.on ? scopeOf(msg) : null;
  if (!scope) {
    conn.ws.send(JSON.stringify(msg));
    return p;
  }
  p.hold();
  void (async () => {
    let grant: string | null = null;
    if (scope) {
      try {
        grant = await grantProvider(person, o.taskId, scope, o.label, macId);
      } catch (e) {
        conn.procs.delete(id);
        return p.finish(null, null, (e as Error).message);
      }
    }
    if (conn.ws.readyState !== conn.ws.OPEN) return p.finish(null, null, 'The computer went offline.');
    conn.ws.send(JSON.stringify({ ...msg, ...(grant ? { grant } : {}) }));
    p.release();
  })();
  return p;
}

/** Runs a short script on the Mac and collects its output (for Taskdesk's own steps: a folder, a file for a card). */
export function execOnMac(person: string | null, o: Omit<MacSpawn, 'argv'> & { script: string; timeoutMs?: number; maxBytes?: number }): Promise<{ code: number | null; out: Buffer; err: string }> {
  return new Promise((resolve) => {
    const p = spawnOnMac(person, { ...o, argv: [] });
    const out: Buffer[] = [];
    let size = 0;
    let err = '';
    const max = o.maxBytes ?? 4 << 20;
    p.stdout.on('data', (d: Buffer) => {
      size += d.length;
      if (size <= max) out.push(d);
      else p.kill('SIGKILL');
    });
    p.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-4000)));
    const timer = setTimeout(() => p.kill('SIGKILL'), o.timeoutMs ?? 30_000);
    p.on('error', () => {});
    p.once('exit', (code: number | null) => {
      clearTimeout(timer);
      resolve({ code: size > max ? null : code, out: Buffer.concat(out), err: size > max ? `more than ${max} bytes` : err });
    });
  });
}

export const _test = {
  conns,
  pendingConns,
  load,
  pendingAway,
  /** Moves the service's start time (a request saved before it gets its grace from here). */
  setStartedAt: (ms: number) => void (pendingStart = ms),
};
