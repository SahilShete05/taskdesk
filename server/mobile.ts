// The iPhone app's door into Taskdesk: a second listener on this Mac's Tailscale address only (never 0.0.0.0),
// with a bearer token from ~/.taskdesk/mobile-token. It opens a small part of the API: read tasks and chats,
// a push stream of what changed (/api/stream, mobilestream.ts), reply, answer questions, pick a next step or tick a to-do of a done card, start, stop, resume, archive and remind tasks, dictation, and the media files of the chat,
// who the phone acts as (/api/me), the people on a shared server (/api/people), its push token (/api/push, push.ts)
// and the server browser's status and live view (a ticket from /api/browser/ticket, then the WebSocket /browser/<profile>, mobileUpgrade).
// Multiplayer (people.json): one token per person (<DATA_DIR>/mobile-tokens/<person>), so a request acts as that
// person and goes through the same rules as the app (authz.ts). The shared token is not accepted there. When
// `tailscale whois` works, the phone's Tailscale login must also be the token's person.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Duplex } from 'node:stream';
import { slashList } from '../web/slash.ts';
import { shellBlocks } from './phoneterminal.ts';
import { isPlanTool } from '../web/plan.ts';
import { THINK_PHONE_MAX } from './thinking.ts';
import { cut, isThinking, QUIET_TOOLS, toolArgs, toolItem } from '../web/toolitem.ts';
import { DATA_DIR, eventsVersion, getEvents, getTask, isHiddenTask, listTasks, ownerOnlyTask, shownTasks, tasksVersion, type ChatEvent, type Task } from './store.ts';
import { fixedBotShown } from './fixedbots.ts';
import { archiveCounts, archivePage, archiveQuery, listOf, slimTask } from './tasklist.ts';
import { can, isAdmin } from './authz.ts';
import { LOCAL_CTX, byAgent, type Ctx } from './ctx.ts';
import { tcpFromThisMachine } from './identity.ts';
import { mobileCtx } from './localctx.ts';
import { getPerson, isMultiplayer, listPeople, personByLogin } from './people.ts';
import { isLocalBrowserPath, LEGACY_PREVIEW_PREFIX, localBrowserAccess, serveLocalBrowser } from './localbrowser.ts';
import { AVATAR_PATH, serveAvatar } from './avatars.ts';
import { isServer } from './mode.ts';
import { meshConfig } from './mesh.ts';
import { SHARE_PREFIX, servePhoneShare } from './meshshare.ts';
import { failed, jsonCached, jsonCachedBy, jsonVersioned, requestUrl } from './routes/router.ts';
import { toWire } from './publictask.ts';
import { closeStreamsFor, openStream, recheckStreams } from './mobilestream.ts';
import { idempotent, IDEMPOTENT_SERVER_HEADER, tapBody } from './idempotency.ts';
import { notePhoneOpen } from './clipboard.ts';
import { forgetPhoneSeen, notePhoneSeen, notifyTest, previewOf, registerPhone, removeDevice } from './push.ts';
import { quietAway, viewOf } from '../web/view.ts';
import { allAccountsOf, approve, connectorResults, deny, end, fail as failGrant, grantOfLogin, grantsOf, providers, removeAccount, retry as retryGrant } from './vault.ts';
import { readableConnectorError } from './vaulterrors.ts';
import { kitText } from './kit.ts';
import { isSealed } from './sealed.ts';
import { deleteItem, isOwnVault, itemView, phoneVaultsOf, putSealedItem, resealForPhone, restoreItem, setLevel, setKeepMac, macKeepNeeds } from './pwstore.ts';
import { macSignedKey, failLogin, retryLogin, approveLogin, answerRemint, claimLogin, checkFreeToken, checkOneVault, phoneKeyOf, slugOf, vaultsOf, denyLogin, endLogin, macKeyOf, notePairing, phoneView, putVault, removeMacKey, removeVault, setMacKey, setPhoneKey, setPhoneList, setPhoneToken, vaultInfo } from './sitelogins.ts';
import { dismissAllOnMac } from './loginsonmac.ts';
/** The channel id of the person's default computer (the one the phone pairs with), or null. */
const defaultNode = (person: string | null) => {
  const r = resolveMac(person);
  return r.ok ? r.id : null;
};
import { shareToPhone } from './computerkey.ts';
import { approveSms, denySms, smsView } from './smscode.ts';
import { approveOnPhone, forgetOnMac } from './itemsonmac.ts';
import { computerPlatform, macGuardShown, macHasCap, macStatus, resolveMac } from './macchannel.ts';
import { approveMacGrant, denyMacGrant, endMacGrant, macGrantsOf, pairBegin, pairMac, unpairMac, unpairQueued } from './macguard.ts';
import { foldEventsForWire, foldSliceForWire, itemOptsOf, withItems, type WithItemsOptions } from '../shared/items/chatitem.ts';

type Handler = (req: http.IncomingMessage, res: http.ServerResponse, url: URL, ctx: Ctx) => unknown;
type ApiHandler = (ctx: Ctx, req: http.IncomingMessage, res: http.ServerResponse, url: URL) => unknown;

export const MOBILE_PORT = Number(process.env.TASKDESK_MOBILE_PORT ?? 5272);
const TOKEN_FILE = path.join(DATA_DIR, 'mobile-token');
const TOKENS_DIR = path.join(DATA_DIR, 'mobile-tokens');
const PERSON_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const BODY_LIMIT = 1024 * 1024;
/** Dictation sends a WAV (16 kHz mono: about 2 MB per minute); the dictate handler stops at 30 MB itself. */
const AUDIO_LIMIT = 30 * 1024 * 1024;
/** Attachments (photos, files): the upload route's own limit (routes/media.ts). */
const UPLOAD_LIMIT = 50 * 1024 * 1024;
/** A password manager's export file (Settings › Passwords and keys › Import, base64 in JSON): routes/passwords.ts reads up to 45 MB. */
const IMPORT_LIMIT = 45 * 1024 * 1024;
/** The largest request body the listener takes for a path (exported for tests). */
export function bodyLimitOf(pathname: string): number {
  if (pathname === '/api/dictate' || pathname === '/api/voice') return AUDIO_LIMIT;
  if (pathname === '/api/upload') return UPLOAD_LIMIT;
  if (pathname === '/api/passwords/import' || pathname === '/api/passwords/preview') return IMPORT_LIMIT;
  return BODY_LIMIT;
}
const TAILSCALE_V4 = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/;

/** Single-user: the shared pairing token; made when the listener starts (or on first use), only readable by this user. */
export function mobileToken(): string {
  try {
    const t = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
    if (t.length >= 32) {
      fs.chmodSync(TOKEN_FILE, 0o600);
      return t;
    }
  } catch {
    // make one below
  }
  const t = randomBytes(32).toString('base64url');
  fs.writeFileSync(TOKEN_FILE, `${t}\n`, { mode: 0o600 });
  fs.chmodSync(TOKEN_FILE, 0o600);
  return t;
}

/** Multiplayer: the pairing token of one person (<DATA_DIR>/mobile-tokens/<person>, 0600); an existing one is kept.
 *  The service makes one for everyone in people.json when the listener starts (ensureMobileTokens); the pairing
 *  script shows it as a QR code for that person's phone. */
export function mobileTokenFor(personId: string): string {
  if (!PERSON_ID.test(personId) || !getPerson(personId)) throw new Error(`No person "${personId}" in people.json.`);
  const file = path.join(TOKENS_DIR, personId);
  const have = readToken(file);
  if (have) {
    fs.chmodSync(file, 0o600);
    return have;
  }
  fs.mkdirSync(TOKENS_DIR, { recursive: true, mode: 0o700 });
  const t = randomBytes(32).toString('base64url');
  fs.writeFileSync(file, `${t}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return t;
}

/** A person removed from the server (removeperson.ts): their phone token goes, and the streams it let in end now. */
export function dropMobileToken(personId: string): void {
  if (!PERSON_ID.test(personId)) return;
  fs.rmSync(path.join(TOKENS_DIR, personId), { force: true });
  closeStreamsFor(personId);
}

/** Multiplayer: a token for every person in people.json (existing ones stay as they are). Never logs a token. */
export function ensureMobileTokens(): void {
  if (!isMultiplayer()) return;
  for (const p of listPeople()) {
    try {
      mobileTokenFor(p.id);
    } catch (e) {
      console.error(`Mobile token for ${p.id} failed: ${(e as Error).message}`);
    }
  }
  try {
    if (fs.existsSync(TOKENS_DIR)) fs.chmodSync(TOKENS_DIR, 0o700);
  } catch {
    // not ours to change
  }
}

/** Watches the phone tokens' files while push streams are open (mobilestream.ts): a token deleted, rotated or
 *  rewritten ends the streams it no longer lets in at once (the heartbeat's own check stays as the backstop). The
 *  pairing script and an admin change these files on disk; no route here does. */
let tokenWatch = false;
function watchTokens() {
  if (tokenWatch) return;
  tokenWatch = true;
  let due: NodeJS.Timeout | null = null;
  const changed = (person?: string) => {
    // A person's token file is gone: their streams end now (no check needed).
    if (person && !readToken(path.join(TOKENS_DIR, person))) closeStreamsFor(person);
    if (due) return;
    due = setTimeout(() => {
      due = null;
      recheckStreams();
    }, 50);
    due.unref();
  };
  const watch = (dir: string, pick: (f: string | null) => void) => {
    try {
      fs.watch(dir, { persistent: false }, (_e, f) => pick(f == null ? null : String(f))).on('error', () => {});
    } catch {
      // The folder cannot be watched: the heartbeat still checks.
    }
  };
  if (isMultiplayer()) {
    fs.mkdirSync(TOKENS_DIR, { recursive: true, mode: 0o700 });
    watch(TOKENS_DIR, (f) => changed(f !== null && PERSON_ID.test(f) ? f : undefined));
  } else {
    // Single-user: the one token file in the data folder (only its name counts; the folder changes all the time).
    watch(DATA_DIR, (f) => {
      if (f === null || f === path.basename(TOKEN_FILE)) changed();
    });
  }
}

function readToken(file: string): string | null {
  try {
    const t = fs.readFileSync(file, 'utf8').trim();
    return t.length >= 32 ? t : null;
  } catch {
    return null;
  }
}

// TASKDESK_TAILSCALE_BIN first: on a server with the Taskdesk network, scripts/server/mesh.sh points it at its shim
// (taskdesk-tailscale), which asks both the Taskdesk network's node and the system Tailscale.
const TAILSCALE_BINS = [...(process.env.TASKDESK_TAILSCALE_BIN ? [process.env.TASKDESK_TAILSCALE_BIN] : []), '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/bin/tailscale', '/usr/sbin/tailscale'];

/** The Tailscale login of a peer address, or null when whois does not know it; undefined when whois cannot be asked
 *  (no tailscale binary here). */
export type Whois = (ip: string) => Promise<string | null | undefined>;

const whoisCache = new Map<string, { login: string | null; until: number }>();
export const tailscaleWhois: Whois = async (ip) => {
  const bin = TAILSCALE_BINS.find((b) => fs.existsSync(b));
  if (!bin) return undefined;
  const hit = whoisCache.get(ip);
  if (hit && hit.until > Date.now()) return hit.login;
  const login = await new Promise<string | null>((resolve) => {
    execFile(bin, ['whois', '--json', ip], { timeout: 5000 }, (err, out) => {
      if (err) return resolve(null);
      try {
        const v = (JSON.parse(String(out)) as { UserProfile?: { LoginName?: unknown } }).UserProfile?.LoginName;
        resolve(typeof v === 'string' && v ? v : null);
      } catch {
        resolve(null);
      }
    });
  });
  // A known peer for 5 minutes; an unknown one is asked again after 30 s.
  whoisCache.set(ip, { login, until: Date.now() + (login ? 300_000 : 30_000) });
  return login;
};

const sameToken = (given: string, want: string) => {
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * Who a phone request acts as, or null (401). Single-user: the shared token; a request from this machine is judged by
 * the local-caller rule (the person's own process, else an agent), while a phone on the tailnet is the local person.
 * Multiplayer: the person whose own token it carries; when whois knows the peer, its login must be that person too.
 * A request from this machine itself has no Tailscale login: the token identifies the person (whois is skipped).
 */
export async function mobileCtxFor(req: http.IncomingMessage, whois: Whois = tailscaleWhois, localCtx = mobileCtx): Promise<Ctx | null> {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
  if (!m) return null;
  if (!isMultiplayer()) {
    if (!sameToken(m[1], mobileToken())) return null;
    // A local process using the shared token (the desktop app, or an agent that read mobile-token) is judged like any
    // local caller (localcaller.ts), never automatically the person; a phone on the tailnet is not from this machine.
    return tcpFromThisMachine(req) ? localCtx(req, LOCAL_CTX) : LOCAL_CTX;
  }
  const person = listPeople().find((p) => {
    const t = readToken(path.join(TOKENS_DIR, p.id));
    return t !== null && sameToken(m[1], t);
  });
  if (!person) return null;
  const ip = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
  if (ip !== '127.0.0.1' && ip !== '::1') {
    const login = await whois(ip);
    // whois answered: the phone's login must be this person's. No whois here (undefined): the token alone.
    if (login !== undefined && (login === null || personByLogin(login)?.id !== person.id)) return null;
  }
  return { person: person.id, actor: { kind: 'person', person: person.id } };
}

/** This Mac's Tailscale IPv4 address (100.64.0.0/10), or null when Tailscale is not running. */
export function tailscaleIp(): string | null {
  const forced = process.env.TASKDESK_MOBILE_HOST;
  if (forced) return TAILSCALE_V4.test(forced) ? forced : null;
  for (const bin of TAILSCALE_BINS) {
    if (!fs.existsSync(bin)) continue;
    try {
      const ip = execFileSync(bin, ['ip', '-4'], { encoding: 'utf8', timeout: 5000 }).trim().split('\n')[0];
      if (TAILSCALE_V4.test(ip)) return ip;
    } catch {
      // try the next binary
    }
  }
  return null;
}

/** The person's own phone-listener token for a web UI request: their own (multiplayer) or the shared one (single-user).
 *  Refused in multiplayer for anything that is not the person; a task's call (`via`) never. Never logged. */
export function phoneToken(ctx: Ctx): { ok: true; token: string } | { ok: false; status: number; error: string } {
  if (process.env.TASKDESK_MOBILE === '0') return { ok: false, status: 409, error: 'The phone listener is off on this server (TASKDESK_MOBILE=0).' };
  if (isMultiplayer()) {
    if (!ctx.person || ctx.actor.kind !== 'person' || ctx.actor.person !== ctx.person || !getPerson(ctx.person)) return { ok: false, status: 403, error: 'Forbidden' };
    return { ok: true, token: mobileTokenFor(ctx.person) };
  }
  if (ctx.person !== null || ctx.via) return { ok: false, status: 403, error: 'Forbidden' };
  return { ok: true, token: mobileToken() };
}

/** A phone that joined the Taskdesk network with a computer's join code (a new server's setup code, Add a computer)
 *  reaches the web UI as the person (identity.ts, the network's login) but has no phone-listener token yet: it asks for
 *  it here (POST /api/mobile/token, routes/mobile.ts) and then talks to `target`, the phone listener on the network
 *  (issue TAS-291: the phone sets up a new server on its own). Pure but for the token; tests mobiletoken.test.ts. */
export function phoneTokenReply(ctx: Ctx, mobileTarget: string | null): { status: number; body: Record<string, unknown> } {
  if (ctx.actor.kind === 'agent' || ctx.via) return { status: 403, body: { error: 'Only the person\'s own phone asks for its token.' } };
  const r = phoneToken(ctx);
  if (!r.ok) return { status: r.status, body: { error: r.error } };
  if (!mobileTarget) return { status: 409, body: { error: 'This server is not on the Taskdesk network: pair with the QR code of Settings › Environments › Taskdesk network › Add a phone (⇧I) instead.' } };
  return { status: 200, body: { token: r.token, target: mobileTarget } };
}

/** The pairing link for the person of a web UI or phone request (GET /api/mobile/pair, routes/mobile.ts): their own
 *  token (multiplayer) or the shared one (single-user), with this machine's Tailscale address. Refused for an agent and
 *  for a request that is not a person in multiplayer (nobody). The phone listener allows it too (`allowed`): a paired
 *  phone shows the same QR code to pair another phone of the same person while the Taskdesk network is off; its
 *  bearer token is that person's, so the link never carries anyone else's. Never logs the token. */
export type PairResult = { ok: true; url: string; host: string; port: number } | { ok: false; status: number; error: string };
export function pairLink(ctx: Ctx, host: string | null = tailscaleIp()): PairResult {
  // Never for an agent (also in single-user mode, where its actor is 'system' with `via`): only the person's own click.
  if (byAgent(ctx)) return { ok: false, status: 403, error: 'Forbidden' };
  const own = phoneToken(ctx);
  if (!own.ok) return own;
  const token = own.token;
  if (!host || !TAILSCALE_V4.test(host)) return { ok: false, status: 503, error: 'Tailscale is not running on this machine, so the phone cannot reach it.' };
  return { ok: true, url: `taskdesk://pair?host=${host}&port=${MOBILE_PORT}&token=${token}`, host, port: MOBILE_PORT };
}

/** What GET /api/mobile/pair answers (pure). A server on the Taskdesk network (docs/mesh.md) pairs a phone with the
 *  phone invite link instead (⇧I makes it with POST /api/mesh/join, the person's own click), so a missing Tailscale is
 *  no error there: `mesh: true`, plus the Tailscale link when Tailscale runs too (offered as the other way). Refusals
 *  (an agent, another person, the listener off) stay refusals. */
export function pairReply(r: PairResult, mesh: boolean): { status: number; body: Record<string, unknown> } {
  if (r.ok) return { status: 200, body: { url: r.url, host: r.host, port: r.port, mesh } };
  if (mesh && r.status === 503) return { status: 200, body: { mesh: true } };
  return { status: r.status, body: { error: r.error } };
}

/** Only Tailscale peers (and this Mac) may talk to the listener, also if a packet for the address arrives on another interface. */
function fromTailnet(req: http.IncomingMessage): boolean {
  const a = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
  return TAILSCALE_V4.test(a) || a.startsWith('fd7a:115c:a1e0:') || a === '127.0.0.1' || a === '::1';
}

/** The address is still on one of this Mac's interfaces. */
function isLocal(ip: string): boolean {
  return Object.values(os.networkInterfaces()).some((list) => list?.some((i) => i.address === ip));
}

function json(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(toWire(body));
}

/** Chat events for the phone: tool calls without their (large) input and output. Each keeps the item model (act,
 *  label, icon, source; web/toolitem.ts) and, for the opened step, its arguments as short `kv` lines ({k, v, d, label}: nested values indented, a step list's steps as labels), its command
 *  (`cmd`) and the start of its output (`result`); `running` while it has no result yet; `quiet` for the plan's
 *  bookkeeping and tool loading, which no app shows as a step. The phone apps show the step list from Task.plan; the
 *  step list's tools still keep their input (small) as `args` for older phone apps, which build the steps themselves
 *  (web/plan.ts; until 2027-06-30, then `args` goes). */
export function slimEvents(list: ChatEvent[], opts: WithItemsOptions = {}) {
  // Rewound events (`hidden`) are gone from the conversation: the web hides them too.
  const visible = list.filter((e) => !(e as { hidden?: boolean }).hidden);
  // The typed item (shared/items/chatitem.ts) next to the older fields, made from the whole event with `requestStatus`
  // and `keep` computed across the list; outputs as short as the phone's result.
  const enriched = withItems(visible, { ...opts, outputMax: RESULT_MAX });
  return enriched.map((e) => {
    const slim = slimEvent(e);
    return e.item ? { ...slim, item: e.item } : slim;
  });
}
/** What a phone gets of one event: a tool's step without its whole input and output. */
function slimEvent(e: ChatEvent) {
  if (e.kind === 'assistant') {
    const blocks = shellBlocks(e);
    return blocks.length ? { ...e, shellBlocks: blocks } : e;
  }
  // A visual (the agent's widget, up to 200 KB of HTML): the phone apps show its card and open its page in the
  // preview (`url`, web/linkcard.ts), so the HTML stays on the server.
  if (e.kind === 'activity' && e.act === 'widget' && 'html' in e) {
    const { html: _html, ...rest } = e as typeof e & { html?: string };
    return rest;
  }
  if (e.kind !== 'tool') {
    // Status notes carry a structured `action: { key, arg? }` (phones read it from `item.action`), while orchestrator
    // notes use top-level `action` as a string. Older iOS/Android builds decode top-level `ChatEvent.action` strictly
    // as a string and fail the whole chat on an object.
    if ('action' in e && e.action !== undefined && typeof e.action !== 'string') {
      const { action: _action, ...rest } = e as typeof e & { action?: unknown };
      return rest;
    }
    return e;
  }
  const item = e.labelKey ? e : { ...e, ...toolItem(e) };
  const slim = {
    id: e.id, at: e.at, kind: e.kind, name: e.name, summary: e.summary, isError: e.isError,
    act: item.act, label: item.label, labelKey: item.labelKey, labelVars: item.labelVars, labelSub: item.labelSub, icon: item.icon, source: item.source,
    ...(item.quiet || QUIET_TOOLS.has(e.name) ? { quiet: true } : {}),
    ...(e.added ? { added: e.added } : {}), ...(e.removed ? { removed: e.removed } : {}),
    ...(e.result === undefined || e.sub?.status === 'running' ? { running: true } : {}),
    // A subagent's step: its progress (web/stepsub.ts), the summary already cut.
    ...(e.sub ? { sub: e.sub } : {}),
  };
  if (isPlanTool(e.name)) return { ...slim, args: e.input.slice(0, 4000), ...(typeof e.result === 'string' ? { result: e.result.slice(0, 300) } : {}) };
  const a = toolArgs(e);
  return {
    ...slim,
    kv: a.args.slice(0, KV_MAX).map((r) => ({ ...r, v: cut(r.v, KV_VALUE_MAX) })),
    ...(a.command ? { cmd: cut(a.command, 1000) } : {}),
    ...(typeof e.result === 'string' ? { result: cut(e.result, isThinking(e) ? THINK_PHONE_MAX : RESULT_MAX) } : {}),
  };
}
/** What a phone gets of an opened step: at most this many arguments, each cut, and the start of the output. */
const KV_MAX = 30;
const KV_VALUE_MAX = 240;
const RESULT_MAX = 1500;

const TASK_ACTIONS = new Set(['reply', 'react', 'send-now', 'cancel-queued', 'explain', 'next', 'todo', 'archive', 'unarchive', 'stop', 'resume', 'start-now', 'compact', 'clear', 'remind', 'unremind', 'place', 'card-command', 'stack-pick', 'stack-undo', 'stack-close', 'stack-ask',
  // One chat only. routes/tasks.ts checks its normal write right per action and handover.ts checks the owner.
  'delete', 'rewind-preview', 'rewind', 'fork', 'side', 'context', 'slash', 'handover',
  // A Bot from the phone (docs/bots.md): its settings and End Bot, work list and routines.
  // The task route checks 'reply' for work, 'schedule' for the routines, just as on the web.
  'bot', 'rename', 'pause-job', 'resume-job', 'run-job', 'work', 'schedule-title', 'unschedule',
  // Edit only the time (name-job can also set shell gates). Terminal sessions are bound to this task and person.
  'schedule-time', 'brief', 'phone-terminal', 'phone-terminal-read', 'phone-terminal-input',
  // Take a Bot over that its owner offered to the person, or say no (handover.ts checks it is their own click; the
  // phone's bearer token is the person's, never an agent's).
  'take-bot',
  // The model of a task (the phone apps' model picker; the route checks the provider, as on the web), and its options
  // (reasoning, speed, …; the route checks them with parseTraits).
  'model', 'traits', 'route-mode',
  // Priority on or off (pinned at the top, a pop-up and a time-sensitive push for its cards).
  'priority',
  // Pinned on or off (a Pinned group on top of the lists).
  'pin',
  // Mark a task read or unread (bold title in the list).
  'seen',
  // A card's tickbox (a blocked-site card's Report to Taskdesk, siteblock.ts): the person's own click.
  'card-tick',
  // A voice bubble: Cancel while it transcribes, Transcribe again once it failed or heard nothing (#1254, as on the web).
  'voice-cancel', 'voice-retry']);

/** Keys › Show and Copy: a key's value (routes/secrets.ts reveal). */
export const REVEAL_PATH = '/api/secrets/reveal';

/** Whether a request goes to the reveal. Compared in parts, as the routes read the path, so a trailing or doubled slash
 * ("/api/secrets/reveal/") is the reveal too and cannot slip into the kept answers. */
export function isRevealPath(parts: string[]): boolean {
  return parts.join('/') === REVEAL_PATH.slice(1);
}

/** Which API calls the phone may make. Unrestricted terminal attachment, commands and place setup stay on the computer. */
export function allowed(method: string, parts: string[]): boolean {
  if (parts[0] !== 'api') return false;
  // The Inbox on the person's own phone. The normal inbox and outbox routes select the store by
  // ctx.person. Sends go through the keyed outbox, including New mail. No ingestion, agent reports,
  // immediate send endpoints or thread deletion.
  if (parts[1] === 'inbox') {
    const [, , section, id, action] = parts;
    if (parts.length === 2) return method === 'GET';
    if (parts.length === 3) {
      if (method === 'GET') return ['search', 'calendar', 'connectors', 'outbox'].includes(section);
      return method === 'POST' && ['open', 'rules', 'auto', 'sync', 'sources', 'outbox'].includes(section);
    }
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) return false;
    if (parts.length === 4) {
      if (section === 'threads') return method === 'GET' || method === 'POST';
      if (section === 'sources') return method === 'POST' || method === 'DELETE';
      return section === 'outbox' && id === 'settings' && method === 'POST';
    }
    if (parts.length !== 5) return false;
    if (section === 'sources') return method === 'POST' && action === 'study';
    if (section === 'outbox') return method === 'POST' && action === 'cancel';
    if (section === 'threads') {
      if (method === 'GET') return ['mail', 'labels', 'slack'].includes(action);
      return method === 'POST' && ['session', 'research', 'gmail', 'slack'].includes(action);
    }
    return false;
  }
  if (parts[1] === 'folders' && (parts.length === 2 || (parts.length === 3 && parts[2] === 'sub'))) return method === 'GET';
  // Chat details: use the same per-task permissions as the web. Files and changes require terminal rights.
  if (parts[1] === 'tasks' && parts.length === 4 && ['info', 'files', 'changes', 'linear', 'published', 'panel'].includes(parts[3])) return method === 'GET';
  // A task's chat as a Markdown file (Export as Markdown; the route checks that the person may read the task).
  if (parts[1] === 'tasks' && parts.length === 4 && parts[3] === 'export.md') return method === 'GET';
  // One tool step's raw JSON input for "Copy the input as JSON" (slimEvents leaves large inputs out of the chat poll).
  if (parts[1] === 'tasks' && parts.length === 6 && parts[3] === 'events' && parts[5] === 'input') return method === 'GET';
  // Linear issues the chat names, with their live status (read only; the route checks that the person may read the task).
  if (parts[1] === 'tasks' && parts.length === 4 && parts[3] === 'linear') return method === 'GET';
  // Who the phone acts as and the people on a shared server (owners and authors in the list and chat).
  if ((parts[1] === 'me' || parts[1] === 'people') && parts.length === 2) return method === 'GET';
  // The Bots section and a Bot's stat tiles (hiring stays on the web; a Bot's settings are task actions below).
  if (parts[1] === 'bots' && parts.length === 3) return (method === 'GET' && parts[2] === 'templates') || (method === 'POST' && parts[2] === 'brief');
  if (parts[1] === 'bots' && parts.length === 2) return method === 'GET';
  // Places: the list (for the new task, a move and Settings › Environments), and as on the web adding an SSH
  // place, removing one and the default (routes/places.ts lets only an admin change them).
  if (parts[1] === 'places') return parts.length === 2 ? method === 'GET' || method === 'POST' : method === 'POST' && ((parts.length === 3 && parts[2] === 'default') || (parts.length === 4 && parts[3] === 'remove'));
  // The Taskdesk network (routes/mesh.ts): the person's devices, a one-time invite link for a new one, and removing one.
  // The phone is the person's own (its bearer token), never an agent: mesh.ts refuses agents for both.
  // Shares: a link to the server's own page on another port opens by sharing that port first (web/netlinks.ts `port`).
  // Settings › Environments › Shared links: the list (GET /api/mesh/shares) and Stop (DELETE /api/mesh/shares/<id>).
  // Settings › Environments › Taskdesk network while it is off: pair another phone of the person with their own
  // Tailscale pairing link (routes/mobile.ts, pairLink: the token of the person this phone's bearer token names, never
  // another's; agents never reach this listener and pairLink refuses them anyway). Only GET; POST /api/mobile/token stays off.
  if (parts[1] === 'mobile' && parts.length === 3 && parts[2] === 'pair') return method === 'GET';
  // Settings › Environments › Load: the last 1 to 30 days of this server's (or the person's paired computer's)
  // one-minute samples, read only (routes/system.ts). The rest of /api/system (fixes, folders) stays on the computer.
  if (parts[1] === 'system' && parts.length === 3 && parts[2] === 'history') return method === 'GET';
  if (parts[1] === 'mesh') return (parts.length === 2 && method === 'GET') || (parts.length === 3 && parts[2] === 'shares' && method === 'GET') || (parts.length === 3 && (parts[2] === 'join' || parts[2] === 'shares') && method === 'POST') || (parts.length === 4 && (parts[2] === 'devices' || parts[2] === 'shares') && method === 'DELETE');
  // Settings › AI providers › Preferred AI model: the model new tasks start on, or Automatic (routes/accounts.ts).
  if (parts[1] === 'use' && parts.length === 2) return method === 'POST';
  // Settings › Passwords and keys: the person's own vaults as the web lists them (no secrets: those stay sealed), a
  // new vault, an import from an export file (its preview first), copying a connected vault in (and stopping that
  // sync), and a vault's Rename and Delete vault (routes/passwords.ts acts only on the person's own vaults). Revealing a
  // password or a code stays off this list: the phone opens its own sealed copy (/api/vault/passwords), and an item's
  // archive, restore and delete for good go through that copy's own calls (/api/vault/passwords/delete|restore).
  // "Move to a protected vault…" (a free vault's suggested items into a protected one, routes/passwords.ts move-many)
  // reads the suggestions only, never the item list.
  if (parts[1] === 'passwords') return (parts.length === 2 && method === 'GET') || (parts.length === 4 && method === 'GET' && parts[3] === 'suggestions') || (parts.length === 3 && method === 'POST' && ['vault', 'preview', 'import', 'copy', 'stop-sync', 'rename', 'delete-vault', 'move-many'].includes(parts[2]));
  // Settings › Passwords and keys, the website-logins calls the web makes (routes/sitelogins.ts): connecting a Bitwarden
  // or KeePassXC vault that fills at once (its credential goes straight to the server, checked and kept there), and Your
  // devices: setting a connected computer up (it makes its own key), giving the phone a computer's vaults (the computer
  // approves) and removing a computer (its copies go).
  if (parts[1] === 'site-logins') return method === 'POST' && ((parts.length === 3 && (parts[2] === 'vault' || parts[2] === 'computer')) || (parts.length === 4 && ((parts[2] === 'mac' && parts[3] === 'remove') || (parts[2] === 'computer' && parts[3] === 'share'))));
  // Settings › Agent browser › Your Chrome: whether the Chrome extension is connected, Reload and Disconnect, a connect
  // code for the computer's Chrome, and Developer install / Update & reload, which the person's own paired computer runs
  // (routes/browser.ts: the person only, never an agent; the computer is the person's own, macchannel.ts connFor).
  // The tabs and the extension's .zip stay off: the tabs are an agent's call, the file is for the computer itself.
  if (parts[1] === 'chromebridge') return (parts.length === 2 && method === 'GET') || (parts.length === 3 && ['reload', 'rotate', 'code', 'install', 'open-store'].includes(parts[2]) && method === 'POST');
  // Settings › Agent browser › Taskdesk Chrome (a Chrome profile of its own on the person's Mac, server/macbrowser.ts):
  // its state, its sites and a site's cookie names (never values), open it, Send login to server, Share with the
  // server's agents. On a server each call runs on the person's own paired Mac (macchannel.ts macBrowserOnMac; the
  // route refuses agents); on a single Mac on that Mac itself. The server and SSH addresses (settings) stay on the computer.
  if (parts[1] === 'macbrowser') return (method === 'GET' && (parts.length === 2 || (parts.length === 3 && (parts[2] === 'sites' || parts[2] === 'preview')))) || (method === 'POST' && parts.length === 3 && ['open', 'send', 'share'].includes(parts[2]));
  // Settings › Your computer › Import from your computer: what the computer has (connectors, keys, memory, rules, git),
  // a fresh scan and the import of the parts the person picked (routes/computerimport.ts).
  if (parts[1] === 'import-computer') return (parts.length === 2 && method === 'GET') || (parts.length === 3 && (parts[2] === 'scan' || parts[2] === 'run') && method === 'POST');
  // The Claude accounts and other providers with their usage limits (read only; never a token or key): the usage overview.
  if (parts[1] === 'accounts' && parts.length === 2) return method === 'GET';
  // POST: add a provider from the phone (below).
  if (parts[1] === 'providers' && parts.length === 2) return method === 'GET' || method === 'POST';
  // Settings › AI cost: what you pay, by provider, per day, person and task (read only; the route scopes it: admins
  // see everyone, others their own tasks), and By provider › Pick plan of a Claude account (POST /api/usage/plan; the
  // route lets only admins, or the single person outside a shared server, set it).
  if (parts[1] === 'usage' && parts.length === 2) return method === 'GET';
  if (parts[1] === 'usage' && parts.length === 3 && parts[2] === 'plan') return method === 'POST';
  // The models of every provider (ids and labels only): the model picker of a new task and of a task.
  if (parts[1] === 'models' && parts.length === 2) return method === 'GET';
  // The limit row of a task (pending 'limit'): put an account first ("Switch account") and, for a login Claude
  // rejected, start the automatic re-login (relogin.ts). The routes check who may use or manage the account.
  if (parts[1] === 'accounts' && parts.length === 3 && parts[2] === 'switch') return method === 'POST';
  if (parts[1] === 'accounts' && parts.length === 4 && parts[3] === 'relogin') return method === 'POST' && parts[2] !== 'add';
  // Settings › AI providers, a Claude account's menu as on the web (ModelsPage.tsx): Check again, Usage cap, Sharing,
  // Remove, and the person's own order (Move up / Move down). The routes check who may (its owner or an admin; sharing
  // only a signed-in admin, accounts.ts `mayManage`); the phone is always the person itself, never an agent.
  if (parts[1] === 'accounts' && parts.length === 3 && parts[2] === 'order') return method === 'POST';
  if (parts[1] === 'accounts' && parts.length === 4 && parts[2] !== 'add' && ['check', 'cap', 'sharing', 'delete'].includes(parts[3])) return method === 'POST';
  // A provider's account sharing on a shared server (Codex or Antigravity accounts of its people): a signed-in admin only.
  if (parts[1] === 'providers' && parts.length === 4 && parts[3] === 'sharing') return method === 'POST';
  // Settings › AI providers, a provider's menu and Add provider as on the web (ModelsPage.tsx, ProviderWizard.tsx): the
  // add list (GET /api/providers/catalog), one provider's live status, Edit (POST /api/providers/<id>) and Remove (an
  // admin only on a shared server, routes/accounts.ts `editsProviders`), the person's account email, which shared
  // account their tasks use first, and the sign-in of Codex or Antigravity without a terminal: start it, follow its page
  // and one-time code, and send the code Google shows (providersignin.ts; only the person who started it).
  if (parts[1] === 'providers' && parts.length === 3) return parts[2] === 'catalog' ? method === 'GET' : method === 'POST';
  if (parts[1] === 'providers' && parts.length === 4 && parts[3] === 'status') return method === 'GET';
  if (parts[1] === 'providers' && parts.length === 4 && ['delete', 'email', 'login', 'account-order', 'cap', 'check'].includes(parts[3])) return method === 'POST';
  if (parts[1] === 'providers' && parts.length === 5 && parts[3] === 'login') return method === 'GET';
  if (parts[1] === 'providers' && parts.length === 6 && parts[3] === 'login' && parts[5] === 'code') return method === 'POST';
  // Adding a Claude account (or signing one in again) from the phone, as on the web's Team page: start the sign-in,
  // ask for its state, send the code Claude's page shows, cancel. On a shared server and on a single computer
  // (accounts.ts startAddAccount, startAddAccountLocal); the routes check who may add or manage.
  if (parts[1] === 'accounts' && parts[2] === 'add') return method === 'POST' && (parts.length === 3 || parts.length === 4 || (parts.length === 5 && (parts[4] === 'code' || parts[4] === 'cancel')));
  // Providers from the phone: add one of a fixed kind with its own address and key name (the route lets only an admin
  // add anything else), and on a shared server the person's own key for it (kept in the token store, never sent back).
  // A single computer takes the key the same way (its Keychain, providers.ts setLocalKey); a single-user server only in
  // its env file, so there the call stays off the phone.
  if (parts[1] === 'providers' && parts.length === 4 && parts[3] === 'key') return method === 'POST' && (!isServer() || isMultiplayer());
  // Dictation: the same whisper.cpp transcription and AI clean-up as on the Mac.
  // Voice messages: the recording, transcribed after it was sent (voice.ts); its text for the reply box (dictation).
  if (parts[1] === 'voice') return (method === 'POST' && parts.length === 2) || (method === 'GET' && parts.length === 4 && parts[3] === 'text');
  // GET: the person's dictation status with their languages (Apple Speech on the phone needs one).
  if (parts[1] === 'dictate') return (method === 'POST' || (method === 'GET' && parts.length === 2)) && (parts.length === 2 || (parts.length === 3 && parts[2] === 'cleanup'));
  // GET: only a project's chats (`?project=`, the list itself is answered above); POST: a new task (in a project too).
  if (parts[1] === 'tasks' && parts.length === 2) return method === 'POST' || method === 'GET';
  // Projects (web/projects.ts): the person's projects and which chat is in which, read only (changing them stays on the
  // computer's app).
  if (parts[1] === 'projects' && parts.length === 2) return method === 'GET';
  // The list's filter menu: one list or by projects (only the sort, never the projects).
  if (parts[1] === 'settings' && parts.length === 3 && parts[2] === 'sidebar-sort') return method === 'POST';
  // The phone can write specific personal settings through their dedicated routes.
  if (parts[1] === 'settings' && parts.length === 3 && (parts[2] === 'working-chip' || parts[2] === 'chat-steps' || parts[2] === 'voice' || parts[2] === 'bug-offers' || parts[2] === 'language' || parts[2] === 'time-zone' || parts[2] === 'name' || parts[2] === 'names-in-app-language')) return method === 'POST';
  // Settings › Sessions: the person's own switches and default folder (routes/settings.ts), one lean route.
  if (parts[1] === 'settings' && parts.length === 3 && parts[2] === 'personal') return method === 'GET' || method === 'POST';
  // Settings › Voice (routes/speech.ts), as on the web: the status (engines, models, cloud services, clean-up models),
  // the person's choices (languages, dictionary, snippets, engine, Advanced), using a local model (the route lets only
  // an admin download one on a shared server), the person's own cloud key (the route refuses agents; the phone never
  // keeps it) and a test recording. The machine's hardware, other model actions and learned words stay off the phone.
  if (parts[1] === 'speech' && parts.length === 2) return method === 'GET';
  if (parts[1] === 'speech' && parts.length === 3 && parts[2] === 'prefs') return method === 'GET' || method === 'POST';
  if (parts[1] === 'speech' && parts.length === 3 && (parts[2] === 'key' || parts[2] === 'test')) return method === 'POST';
  if (parts[1] === 'speech' && parts.length === 5 && parts[2] === 'models' && parts[4] === 'use') return method === 'POST';
  // Settings › Profile › Profile picture (shared server only: the route answers 404 elsewhere).
  if (parts[1] === 'profile-picture' && parts.length === 2) return method === 'GET' || method === 'POST';
  // The favourite models of the model picker (the same list on every device): read and save the whole list.
  if (parts[1] === 'settings' && parts.length === 3 && parts[2] === 'favorites') return method === 'GET' || method === 'POST';
  // clipboard_set (clipboard.ts): the phone takes the newest clip while it is open, or the one a notification's Copy names.
  if (parts[1] === 'clipboard') return (parts.length === 2 && method === 'GET') || (parts.length === 3 && method === 'GET') || (parts.length === 4 && parts[3] === 'copied' && method === 'POST');
  if (parts[1] === 'settings' && parts.length === 3 && parts[2] === 'clipboard') return method === 'POST';
  // Settings › Maintenance (routes/care.ts, docs/care.md): the status and the person's own care settings.
  if (parts[1] === 'care') return (parts.length === 2 && method === 'GET') || (parts.length === 3 && parts[2] === 'settings' && method === 'POST');
  // Bug reports to the Taskdesk team (routes/reports.ts): the list, a preview, sending, an offered report.
  if (parts[1] === 'bug-reports') return (parts.length === 2 && (method === 'GET' || method === 'POST')) || (parts.length === 3 && (parts[2] === 'preview' || parts[2] === 'github' ? method === 'POST' : parts[2] !== 'offer' && method === 'GET'));
  // The Mac channel: the paired computers, the log, "Run on my computer without asking" and "I'm closing my computer".
  // The phone is the person's own (its bearer token, never an agent): it may also allow or refuse a computer that waits,
  // undo a refusal, make a computer the default, forget one (after the phone's own Face ID or biometrics), and ask the
  // computer to switch Approve commands first or to forget the paired phone. Those two only ask: the computer decides
  // with its own Touch ID (routes/mac.ts, macguard.ts setMacGuard, forgetMacPhone). The phone's own signed way to turn
  // the guard off is /api/vault/mac/unpair (vaultRoute).
  // Settings › Maintenance › Update settings: the update channel of a paired computer (the route refuses agents).
  // Settings › Maintenance › Your computers › Update now (POST /api/mac/update; the route refuses agents).
  if (parts[1] === 'mac') return (parts.length === 2 && method === 'GET') || (parts.length === 3 && ['auto', 'closing', 'pairing', 'primary', 'unpair', 'guard', 'update-channel', 'update'].includes(parts[2]) && method === 'POST') || (parts.length === 4 && ((parts[2] === 'refused' && parts[3] === 'forget') || (parts[2] === 'guard' && parts[3] === 'forget')) && method === 'POST');
  // The brief of a task that connects one service of the catalog (Settings › Connectors › Connect a service).
  // Connectors: the brief of a Connect, the person's connectors and a search of every catalog (read), add one (a
  // catalog name or a URL) and remove one, and the connectors per folder (read, save). The route refuses agents for
  // every change (server/routes/connectors.ts).
  if (parts[1] === 'connectors' && parts.length === 2) return method === 'GET' || method === 'POST';
  if (parts[1] === 'connectors' && parts.length === 3) return ['prompt', 'list', 'search'].includes(parts[2]) ? method === 'GET' : ['add', 'remove'].includes(parts[2]) && method === 'POST';
  // Logins: the person's connector logins and keys (names only), log in again, replace or check a key, a connector's
  // level (the route refuses agents; the phone asks for Face ID before loosening it), and a Microsoft
  // account's sign-in with a code (start it, read its code; the route refuses agents and answers only its person).
  if (parts[1] === 'logins') {
    if (parts.length === 4) return parts[2] === 'device' && method === 'GET';
    return (parts.length === 2 && method === 'GET') || (parts.length === 3 && (parts[2] === 'summary' ? method === 'GET' : ['login', 'check', 'secret', 'device', 'level'].includes(parts[2]) && method === 'POST'));
  }
  // Attachments for a new task or a reply (photos, files): saved like the Mac's, the message names their paths.
  if (parts[1] === 'upload' && parts.length === 2) return method === 'POST';
  if (parts[1] === 'tasks' && parts.length === 4 && method === 'POST') return TASK_ACTIONS.has(parts[3]);
  // The Previews list's dev servers (routes/devservers.ts, docs/devservers.md): the list with their state, and Start,
  // Restart and Stop. The route lets only the task's owner run them (`can(…, 'terminal')`); the full logs call
  // stays off the phone (a failed start still answers with its last lines, to the owner only).
  if (parts[1] === 'tasks' && parts[3] === 'devservers') return (parts.length === 4 && method === 'GET') || (parts.length === 6 && method === 'POST' && ['start', 'restart', 'stop'].includes(parts[5]));
  // The to-do list: the person's own to-dos and groups (todos.ts), all of it, as on the web.
  if (parts[1] === 'todos') return parts.length <= 4 && (method === 'GET' ? parts.length === 2 : ['POST', 'DELETE'].includes(method));
  // Issues (routes/issues.ts): the list, one issue, a new one and changes to one. Settings › To-dos: the groups (a new
  // one, a change, delete) and the import (the state of each source, Linear's teams and GitHub's repositories, a run,
  // a CSV file's preview and run; the route refuses agents). The same access checks apply to deletion, restore and tags.
  if (parts[1] === 'issues' && parts[2] === 'restore') return parts.length === 3 && method === 'POST';
  if (parts[1] === 'issues' && parts[2] === 'labels') return (parts.length === 3 && method === 'POST') || (parts.length === 4 && method === 'DELETE');
  if (parts[1] === 'issues' && parts[2] === 'groups') return (parts.length === 3 && method === 'POST') || (parts.length === 4 && (method === 'POST' || method === 'DELETE'));
  if (parts[1] === 'issues' && parts[2] === 'import') return (parts.length === 3 && method === 'GET') || (parts.length === 4 && ['linear', 'github', 'csv'].includes(parts[3]) && (method === 'POST' || (method === 'GET' && parts[3] !== 'csv')));
  if (parts[1] === 'issues') return parts.length === 2 ? method === 'GET' || method === 'POST' : parts.length === 3 && (method === 'GET' || method === 'POST' || method === 'DELETE');
  // Settings › Maintenance on the phone: the version this server runs and how far it is behind (both modes), and on a
  // server its updates: the state, Update now (everyone of the server), channel and automatic updates (the route lets
  // only an admin change those two; routes/update.ts).
  if ((parts[1] === 'version' || parts[1] === 'track') && parts.length === 2) return method === 'GET';
  // Update settings › Versions: each device's version and channel (routes/update.ts, devices.ts); read only.
  if (parts[1] === 'devices' && parts.length === 2) return method === 'GET';
  if (parts[1] === 'server-update' && parts.length === 2) return method === 'GET' || method === 'POST';
  // The setup from the phone, equal to the computer (TAS-291): the welcome tour (its steps, register the phone's
  // screens, finish), the setup checklist (read, an item's mark, start the setup session) and the GitHub sign-in by
  // device code (start it, read its code; the route refuses agents). What only a computer can do stays there: the
  // checklist marks those items `phone: companion` (setupitems.ts) and the phone offers the desktop app's join code.
  if (parts[1] === 'onboarding' && parts.length === 2) return method === 'GET' || method === 'POST';
  if (parts[1] === 'setup-items') return (parts.length === 2 && method === 'GET') || (parts.length === 3 && method === 'POST');
  if (parts[1] === 'github' && parts[2] === 'login') return (parts.length === 3 && method === 'POST') || (parts.length === 4 && method === 'GET');
  // Settings › GitHub on the phone (the web's connector-github page): which GitHub App the sign-in goes through (read,
  // the person's own app or back to Taskdesk Agents) and Sign out. Both changes refuse agents in routes/setup.ts.
  if (parts[1] === 'github' && parts[2] === 'app' && parts.length === 3) return method === 'GET' || method === 'POST';
  if (parts[1] === 'github' && parts[2] === 'logout' && parts.length === 3) return method === 'POST';
  // Settings › Memory (routes/memory.ts): the notes and the trash, one note, saving one (new or edited), forgetting one
  // (to the trash) and bringing it back, and the import of Claude Code's own memory. The mode goes through
  // /api/settings/personal. The route lets only the person (or their own agents) at their memory.
  if (parts[1] === 'memory') {
    if (parts.length === 2) return method === 'GET';
    if (parts[2] === 'import') return parts.length === 3 && method === 'POST';
    if (parts[2] !== 'notes') return false;
    if (parts.length === 3) return method === 'POST';
    if (parts.length === 4) return method === 'GET' || method === 'DELETE';
    return parts.length === 5 && parts[4] === 'restore' && method === 'POST';
  }
  // Settings › Messenger apps: which messengers this server offers and which are linked (read only; sending, reacting and a
  // new chat stay with the agent's routines).
  if (parts[1] === 'chat' && parts.length === 2) return method === 'GET';
  // Settings › Messenger apps › WhatsApp (routes/whatsapp.ts): the state, linking a number (QR code or pairing code),
  // unlinking, who may write and a code for another person of the server. The route refuses agents for the allowlist
  // and the invite; the phone's bearer token is the person's own.
  if (parts[1] === 'whatsapp') return (method === 'GET' && (parts.length === 2 || (parts.length === 3 && parts[2] === 'status'))) || (method === 'POST' && parts.length === 3 && ['link', 'unlink', 'allow', 'invite'].includes(parts[2]));
  // Settings › Messenger apps › Telegram, Slack, Discord, Email (routes/channels.ts): the state, connecting the bot (its
  // key goes to the server, never back), a link code, who may write, Disconnect. Person only in the route.
  if (parts[1] === 'channels') return (parts.length === 3 && method === 'GET') || (parts.length === 4 && method === 'POST' && ['setup', 'link', 'allow', 'unlink'].includes(parts[3]));
  // Settings › Passwords and keys › Keys (routes/secrets.ts): the keys with their state (names, levels, checks), a new
  // key or a new value (set), delete, its level, a check, its title, and Show/Copy (reveal) like the web. The route
  // decides who and what: only the person's own keys, only "Fills at once" ones, never for agents; the phone apps ask
  // for face, fingerprint or the device code right before they call it. Its answer is never kept for a repeat (below).
  if (parts[1] === 'secrets') return (method === 'GET' && (parts.length === 2 || (parts.length === 3 && parts[2] === 'needs'))) || (method === 'POST' && parts.length === 3 && ['set', 'delete', 'level', 'check', 'title', 'reveal'].includes(parts[2]));
  // Settings › Webhooks (routes/webhooks.ts): the list, a new one (its URL shown once, as on the web), replies on or
  // off, revoke. The route refuses agents.
  if (parts[1] === 'webhooks') return parts.length === 2 ? method === 'GET' || method === 'POST' : parts.length === 3 && (method === 'PATCH' || method === 'DELETE');
  // Settings › Agent browser (server mode): the home IP, network exit per site and the sites signed out after each task
  // (the route checks admin for writes; reads are for everyone).
  if (parts[1] === 'browser' && parts.length === 3 && (parts[2] === 'routes' || parts[2] === 'sensitive' || parts[2] === 'home-ip')) return method === 'GET' || method === 'POST';
  // Settings › Team (routes/peopleadmin.ts): the people of a shared server, adding one, a person's role (POST /:id) and
  // removing one (DELETE /:id). Admins only, their own click (the route refuses others and agents).
  if (parts[1] === 'people-admin' && parts.length === 2) return method === 'GET' || method === 'POST';
  if (parts[1] === 'people-admin' && parts.length === 3) return method === 'POST' || method === 'DELETE';
  if (parts[1] === 'people-admin' && parts.length === 4 && parts[3] === 'invite') return method === 'POST';
  // The server browser: its status (is there one, which profiles) and a live view ticket. The route itself allows only
  // the person's own profile (ownedProfile), like on the web.
  if (parts[1] === 'browser') return (parts.length === 2 && method === 'GET') || (parts.length === 3 && parts[2] === 'ticket' && method === 'POST');
  return false;
}

function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > 16 * 1024) return reject(new Error('Too large'));
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const v = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
        resolve(v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
      } catch {
        reject(new Error('Bad JSON'));
      }
    });
    req.on('error', reject);
  });
}

/** Push notifications (push.ts): register this phone's device token, forget it (unpair), send a test. */
async function pushRoute(ctx: Ctx, req: http.IncomingMessage, res: http.ServerResponse, action: string | undefined) {
  const body = await readJson(req);
  if (action === undefined) {
    try {
      const r = await registerPhone(body, ctx.person);
      return json(res, 200, { ok: true, configured: r.configured, ...(r.device.relay ? { relay: true } : {}), ...(r.problem ? { problem: r.problem } : {}) });
    } catch (e) {
      return json(res, 400, { error: (e as Error).message });
    }
  }
  if (action === 'remove') {
    if (typeof body.token === 'string') removeDevice(body.token);
    forgetPhoneSeen(ctx.person);
    return json(res, 200, { ok: true });
  }
  if (action === 'test') return json(res, 200, await notifyTest(ctx.person));
  return json(res, 404, { error: 'Not found' });
}

/**
 * Protected accounts (vault.ts), only here on the phone's listener: not in the app's API router, so the web app and
 * an agent's `api` tool cannot approve anything. GET /api/vault (the providers a phone-held account mints its access
 * with, the accounts, the requests and accesses with their call log; never a token), POST /api/vault/accounts (gone:
 * 410, accounts are added on the server), /api/vault/accounts/remove, /api/vault/grants/<id>/approve (a phone-held
 * account: the access token the phone minted after Face ID; a connector on the server: nothing), /deny, /end.
 */
export async function vaultRoute(ctx: Ctx, req: http.IncomingMessage, res: http.ServerResponse, method: string, parts: string[]) {
  const person = ctx.person ?? '';
  try {
    if (parts.length === 2 && method === 'GET') {
      // Live from the Mac, else what it said last (offline): a paired iPhone stays paired while the Mac sleeps. Display only.
      const g = macGuardShown(ctx.person);
      const queued = unpairQueued(ctx.person);
      const platform = new URL(req.url ?? '/', 'http://x').searchParams.get('platform') === 'android' ? 'android' : 'ios';
      // With an ETag (router.ts jsonCached): the approval popup polls it while the app is open, mostly unchanged (a 304).
      return jsonCached(req, res, { providers: providers(process.env, platform), accounts: allAccountsOf(person), grants: grantsOf(person).filter((x) => !(x.linked && x.state === 'pending')), logins: isServer() ? { ...phoneView(person), macKeep: macKeepNeeds(person) } : null, sms: isServer() ? smsView(person) : [], mac: { connected: macStatus(ctx.person).online, paired: (g?.paired ?? false) && !(queued && !g?.live), on: g?.on ?? false, phone: g?.phone ?? null, unpairQueued: queued, setOnMac: macHasCap(ctx.person, 'guard-set'), id: g?.mac ?? null, grants: macGrantsOf(ctx.person), pair2: macHasCap(ctx.person, 'guard-pair2'), loginsMac: isServer() ? macSignedKey(person) : null, platform: computerPlatform(ctx.person) ?? 'mac' } });
    }
    // Taskdesk's own vaults (pwstore.ts): the phone reads them itself (its keep copy of each vault's key, Face ID).
    if (parts.length === 3 && parts[2] === 'passwords' && method === 'GET') return json(res, 200, { person, vaults: phoneVaultsOf(person) });
    if (method !== 'POST') return json(res, 404, { error: 'Not found' });
    const body = await readJson(req);
    // Changes from the phone: the secret fields come sealed to the vault's key; a lower level needs the vault's key,
    // which only the phone can open (its keep copy), handed over for this one change.
    if (parts[2] === 'passwords' && parts.length === 4) {
      if (parts[3] === 'item') return json(res, 200, { item: itemView(putSealedItem(person, body.vault, body)) });
      if (parts[3] === 'delete') return json(res, 200, { ok: deleteItem(person, body.vault, body.id, body.archive !== false) });
      if (parts[3] === 'restore') return json(res, 200, { ok: restoreItem(person, body.vault, body.id) });
      if (parts[3] === 'level') {
        const v = setLevel(person, body.vault, body.level, typeof body.token === 'string' ? body.token : undefined);
        return json(res, 200, { vault: { slug: v.slug, level: v.level } });
      }
      return json(res, 404, { error: 'Not found' });
    }
    // Mac guard (macguard.ts): pairing (confirmed on the Mac itself) and the grants the phone signed.
    if (parts[2] === 'mac' && parts[3] === 'pair') console.log(`[mac guard] ${person || 'single'}: the phone sent ${parts[4] === 'begin' ? 'pairing step 1' : 'pairing step 2'}`);
    if (parts[2] === 'mac') {
      // Begin (the phone's commitment; the Mac's logins key and nonce back), then pair: one code covers both keys
      // (macguardsig.ts pairCode).
      if (parts.length === 5 && parts[3] === 'pair' && parts[4] === 'begin') return json(res, 200, await pairBegin(ctx.person, body.commit));
      if (parts.length === 4 && parts[3] === 'pair') {
        const r = await pairMac(ctx.person, body.publicKey, body.nonce);
        // Which logins key the Mac's code covered (the phone adds it next, with its signature): only for a v2 pairing.
        if (r.ok && isServer()) {
          // The pairing is with the default computer: its channel id goes with the key (several computers per person).
          const node = defaultNode(ctx.person);
          notePairing(person, { phoneKey: body.publicKey as string, loginsKey: typeof r.loginsKey === 'string' ? r.loginsKey : null, host: macStatus(ctx.person).label ?? 'Mac', platform: computerPlatform(ctx.person), node });
          dismissAllOnMac(person, node);
        }
        return json(res, 200, r);
      }
      if (parts.length === 4 && parts[3] === 'unpair') {
        // queue: the phone's "Unpair this iPhone" works also while the Mac is away (it goes over at its next connection).
        const r = await unpairMac(ctx.person, body.text, body.signature, body.queue === true);
        // Unpaired (or waiting for the Mac): the server's copy of the iPhone's pairing goes now, the Mac's logins key
        // and its sealed copies with it (the iPhone forgot that key too).
        if (r.ok && isServer()) {
          // Only that computer (the default one, which the phone paired with); the other computers stay devices.
          const node = defaultNode(ctx.person);
          removeMacKey(person, { pairing: true, node });
          dismissAllOnMac(person, node);
        }
        return json(res, 200, r);
      }
      if (parts.length === 5 && parts[4] === 'approve') return json(res, 200, { grant: await approveMacGrant(ctx.person, parts[3], body.text, body.signature) });
      if (parts.length === 5 && parts[4] === 'deny') return json(res, 200, { grant: denyMacGrant(ctx.person, parts[3]) });
      if (parts.length === 5 && parts[4] === 'end') return json(res, 200, { grant: await endMacGrant(ctx.person, parts[3], body.text, body.signature) });
      return json(res, 404, { error: 'Not found' });
    }
    // SMS codes (smscode.ts): the person approved with Face ID on the phone and sends the code of the SMS (from the
    // Shortcuts automation, or picked from iOS's suggestion above the keyboard); only here, never in the app's API.
    if (parts[2] === 'sms' && parts.length === 5) {
      if (parts[4] === 'approve') return json(res, 200, { request: approveSms(person, parts[3], { code: body.code, sender: body.sender, via: body.via }) });
      if (parts[4] === 'deny') return json(res, 200, { request: denySms(person, parts[3]) });
      return json(res, 404, { error: 'Not found' });
    }
    // Website logins (sitelogins.ts): the phone's key for the sealed tokens, and the decisions on login requests (the
    // approval carries the tokens the phone opened after Face ID; they are used for that request's items only).
    if (parts[2] === 'logins') {
      if (parts.length === 4 && parts[3] === 'key') {
        const key = setPhoneKey(person, body.publicKey, { text: body.text, signature: body.signature }, body.replace === true);
        // The free Taskdesk vaults' keep copies follow the new key (the others need the old phone's copy).
        resealForPhone(person);
        return json(res, 200, { key });
      }
      // The paired Mac's logins key (right after the pairing): the phone signed it (Face ID) and sealed the on-request
      // tokens to it itself.
      if (parts.length === 5 && parts[3] === 'mac' && parts[4] === 'approve') {
        const mac = setMacKey(person, { publicKey: body.publicKey, text: body.text, signature: body.signature, sealed: body.sealed });
        // Linking: the phone's own vault copies, sealed to the computer key on the phone (newer phone apps), and the
        // computer's vaults the phone has no copy of yet (one Touch ID on the computer).
        const kept = setKeepMac(person, body.keep);
        void shareToPhone(person, true, mac.node ?? null);
        return json(res, 200, { mac, kept });
      }
      if (parts.length === 5 && parts[3] === 'mac' && parts[4] === 'remove') {
        // `publicKey`: which computer (several per person); none: the one of the phone's pairing (phone apps of before).
        const gone = removeMacKey(person, typeof body.publicKey === 'string' ? { publicKey: body.publicKey } : {});
        dismissAllOnMac(person, null, gone);
        return json(res, 200, { ok: !!gone });
      }
      // The iPhone's own list of a vault it holds a token for (it read it with the SDK; no secrets).
      if (parts.length === 4 && parts[3] === 'list') return json(res, 200, { vault: vaultInfo(setPhoneList(person, { vault: body.vault, title: body.title, index: body.index, cards: body.cards })) });
      // A vault set up on the iPhone itself (no Mac): its read+write token sealed to this phone's key; for a free vault
      // also the token in the clear, which the server keeps to fill at once (it checks that it reads the vault).
      if (parts.length === 4 && parts[3] === 'vault') {
        if (body.tier !== 'free' && body.tier !== 'item') throw new Error('tier must be "free" or "item".');
        // An add, never a replacement: a vault of that name goes first (swipe to remove).
        if (vaultsOf(person).some((v) => v.slug === slugOf(String(body.name ?? '')))) throw new Error(`${String(body.name)} is set up already: remove it first.`);
        if (isOwnVault(person, slugOf(String(body.name ?? '').trim()))) return json(res, 409, { error: 'A Taskdesk vault already has that name. Pick another name.' });
        // The phone's copy first (it must fit this phone's key), so a refused copy leaves nothing behind.
        const k = phoneKeyOf(person);
        if (!k || !isSealed(body.sealed, k.publicKey)) throw new Error('The sealed token does not fit this phone\'s key.');
        if (body.tier === 'free') {
          // Fills at once: the server keeps this token in the clear, so it must only read, and only this vault
          // (the iPhone's copy for changes is another token, `sealed`, that the server cannot open).
          if (typeof body.token !== 'string') throw new Error('A vault that fills at once needs a read-only token for the server.');
          await checkOneVault(body.token.trim());
          const index = JSON.parse(JSON.stringify(await checkFreeToken(body.token.trim(), String(body.name ?? '')))) as unknown[];
          putVault(person, { name: body.name, account: body.account, tier: 'free', token: body.token.trim(), index });
        }
        return json(res, 200, { vault: vaultInfo(setPhoneToken(person, { name: body.name, account: body.account, sealed: body.sealed })) });
      }
      // A Taskdesk vault goes with the vault itself (Settings › Passwords and keys), never as a website-logins entry.
      if (parts.length === 4 && parts[3] === 'remove') {
        if (isOwnVault(person, body.vault)) return json(res, 400, { error: 'Delete this vault in Settings › Passwords and keys.' });
        const ok = removeVault(person, body.vault);
        // The computer forgets its token for it too (now, or when it connects next).
        if (ok && typeof body.vault === 'string') forgetOnMac(person, [body.vault]);
        return json(res, 200, { ok });
      }
      if (parts.length === 5 && parts[4] === 'approve') {
        const grant = await approveOnPhone(person, parts[3], body as Record<string, unknown>);
        return json(res, 200, { grant, connectors: grant.kind === 'secret' ? connectorResults(person, grant.id) : [] });
      }
      if (parts.length === 5 && parts[4] === 'deny') return json(res, 200, { grant: denyLogin(person, parts[3]) });
      // A sealed connector's sign-in (docs/security-model.md "Connector sign-ins: the device mints the access token"):
      // the claim after Face ID, before the phone refreshes; later in the approval a refresh the server asked for.
      if (parts.length === 5 && parts[4] === 'claim') {
        const g = claimLogin(person, parts[3], body.rev, 'phone', 'phone');
        return json(res, 200, { grant: { id: g.id, state: g.state } });
      }
      if (parts.length === 5 && parts[4] === 'minted') return json(res, 200, { ok: answerRemint(person, parts[3], 'phone', body) });
      // Face ID passed but the phone could not do it (1Password, the network, the app): ended with why, never denied.
      if (parts.length === 5 && parts[4] === 'fail') {
        const g = failLogin(person, parts[3], body.error, 'phone');
        return json(res, 200, { grant: { id: g.id, state: g.state, error: g.error ?? g.result?.error ?? null }, retry: g.retry !== false && g.kind !== 'change' });
      }
      // The person's "Try again" after a failure: the same request once more (a new id the phone then shows).
      if (parts.length === 5 && parts[4] === 'retry') {
        // A sealed connector's key request: its access is asked for again with it.
        const access = grantOfLogin(person, parts[3]);
        return json(res, 200, { grant: { id: access ? retryGrant(person, access.id).linked : retryLogin(person, parts[3]).id } });
      }
      if (parts.length === 5 && parts[4] === 'end') return json(res, 200, { grant: endLogin(person, parts[3]) });
      return json(res, 404, { error: 'Not found' });
    }
    // No new account on the phone (vault.ts PHONE_ACCOUNTS_UNTIL): Google and Microsoft sign in on the server, in
    // Settings › Connectors. An older app that still offers "Add" gets the way there.
    if (parts.length === 3 && parts[2] === 'accounts') return json(res, 410, { error: 'Google and Microsoft accounts are added in Settings › Connectors now: their sign-in stays on the server, and "Asks you" still asks here first.' });
    if (parts.length === 4 && parts[2] === 'accounts' && parts[3] === 'remove') {
      // A kit connector at "Asks you" is not the phone's to remove: its level is set in Settings › Connectors.
      if (typeof body.id === 'string' && body.id.startsWith('kit_')) return json(res, 400, { error: 'This connector is not on this phone: change its level in Settings › Connectors.' });
      const a = removeAccount(person, body.id);
      const p = getPerson(person);
      if (a?.connector && p) await kitText(p, ['remove', a.connector]).catch(() => '');
      return json(res, 200, { ok: true });
    }
    if (parts.length === 5 && parts[2] === 'grants') {
      const id = parts[3];
      if (parts[4] === 'approve') return json(res, 200, { grant: approve(person, id, body.accessToken, body.expiresIn, body.scope) });
      if (parts[4] === 'deny') return json(res, 200, { grant: deny(person, id) });
      if (parts[4] === 'fail') {
        const g = failGrant(person, id, body.error);
        return json(res, 200, { grant: { id: g.id, state: g.state, error: g.error ?? null }, retry: readableConnectorError(body.error).retry });
      }
      if (parts[4] === 'retry') return json(res, 200, { grant: { id: retryGrant(person, id).id } });
      if (parts[4] === 'end') return json(res, 200, { grant: end(person, id) });
    }
    return json(res, 404, { error: 'Not found' });
  } catch (e) {
    return json(res, 400, { error: (e as Error).message });
  }
}

/** Who opens this /local-browser/ (or legacy /preview/) address on the phone listener (the person whose task's files these are, or a person who
 *  may read that task, like the web: `can(ctx, task, 'read')` in index.ts).
 *  - With the bearer token (the app's own requests: its web view's scheme handler on iOS, `shouldInterceptRequest` on
 *    Android, also over the Taskdesk network's proxy): that person, the same check as the API.
 *  - Without it (a web view that loads the tailnet address straight): single-user the local person; multiplayer the
 *    person whois names. No whois here (no Tailscale): `'token'`, the page's own token alone, as before.
 *  null: refused (a wrong bearer token, a login that is no person of this server). */
export async function localBrowserCtx(req: http.IncomingMessage, whois: Whois): Promise<Ctx | 'token' | null> {
  if (req.headers.authorization) return mobileCtxFor(req, whois);
  if (!isMultiplayer()) return LOCAL_CTX;
  const ip = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
  if (ip === '127.0.0.1' || ip === '::1') return 'token';
  const login = await whois(ip);
  if (login === undefined) return 'token';
  const person = login ? personByLogin(login) : undefined;
  return person ? { person: person.id, actor: { kind: 'person', person: person.id } } : null;
}

/** The listener's request handler (exported for tests). */
export function mobileHandler(api: ApiHandler, media: Handler, whois: Whois = tailscaleWhois, localCtx = mobileCtx): http.RequestListener {
  return (req, res) => {
    if (!fromTailnet(req)) return void req.socket.destroy();
    // Before anything awaits: the body's hash, so a repeated send with another body is told apart (idempotency.ts).
    if (req.headers['idempotency-key']) tapBody(req);
    const url = requestUrl(req);
    if (!url) return void res.writeHead(400).end();
    // A task's files in the phone's web view (localbrowser.ts): a web view cannot send the bearer token with a page's
    // pictures and scripts, so the page's own token is the key here, as on the web. On a shared server the phone's
    // Tailscale login must be a person of this server, when whois knows it.
    if (isLocalBrowserPath(url.pathname)) {
      void localBrowserCtx(req, whois).then((ctx) => {
        if (!ctx) return json(res, 404, { error: 'Not found' });
        // Another person's task (or their WhatsApp chat) answers like a missing token: nothing to probe.
        // No login known (loopback, no whois): the token alone shows only what the agent opened, never the folder.
        serveLocalBrowser(req, res, url, (root) => (ctx === 'token' ? 'opened' : ctx.person === null ? true : localBrowserAccess(ctx, root)));
      });
      return;
    }
    mobileCtxFor(req, whois, localCtx)
      .then((ctx) => {
        if (!ctx) return json(res, 401, { error: 'Unauthorized' });
        // Tells the phone this server dedups repeated sends (idempotency.ts), so it may send a lost one again.
        res.setHeader(IDEMPOTENT_SERVER_HEADER, '1');
        if (!(url.pathname.startsWith('/api/push/remove'))) notePhoneSeen(ctx.person);
        // The phone app is open right now: clipboard_set sends its text there (clipboard.ts).
        notePhoneOpen(ctx.person);
        if (Number(req.headers['content-length'] ?? 0) > bodyLimitOf(url.pathname)) return json(res, 413, { error: 'Too large' });
        const method = req.method ?? 'GET';
        const parts = url.pathname.split('/').filter(Boolean);
        // A network-only share link in the phone app's preview (meshshare.ts `servePhoneShare`): only with the bearer
        // token, which the app's own loader adds, so the page shows on an origin of the app's own, never here.
        if (url.pathname.startsWith(SHARE_PREFIX)) return void servePhoneShare(req, res, url, ctx.person, isMultiplayer());
        if (url.pathname === '/media' && method === 'GET') return void media(req, res, url, ctx);
        // A person's profile picture (avatars.ts): with the phone's bearer token, for the people of a shared server.
        if (url.pathname.startsWith(AVATAR_PATH) && method === 'GET') {
          if (!isMultiplayer()) return json(res, 404, { error: 'Not found' });
          return void serveAvatar(res, url.pathname);
        }
        // The list (tasklist.ts): slim, gzipped, with an ETag (an unchanged list is a 304 without a body);
        // `?archived=none` without the archive, which comes in pages from /api/tasks/archive.
        const listed = (t: Task) => {
          const s = slimTask(t);
          const preview = previewOf(t);
          // The apps up to 0.5.0 read these pages as `previews` and open only /preview/ addresses. Goes after 2027-06-30.
          const previews = s.localBrowserPages?.map((p) => ({ ...p, url: p.url.replace(/^\/local-browser\//, LEGACY_PREVIEW_PREFIX) }));
          return { ...s, ...(preview ? { preview } : {}), ...(previews ? { previews } : {}) };
        };
        // Built once per change of a task (store.ts tasksVersion) for all phones: they poll every 4 s each. The
        // previews follow the task's changes too (push.ts previewOf, cached by updatedAt).
        // A project's chats (`?project=`, Projects): the web's route below, scoped to the person's own chats there.
        // An Inbox conversation the person wrote into is shown, but only to its owner (ownerOnlyTask): hence one list per person.
        // A fixed Bot (the assistant, the Inbox manager) joins while it works or needs the person (fixedbots.ts), its owner's only.
        const phoneTasks = () => [...shownTasks(), ...listTasks().filter((t) => isHiddenTask(t) && fixedBotShown(t))].filter((t) => !ownerOnlyTask(t) || ctx.person === null || t.owner === ctx.person);
        if (url.pathname === '/api/tasks' && method === 'GET' && !url.searchParams.has('project')) return void jsonCachedBy(req, res, `phone|${ctx.person ?? ''}|${url.searchParams.get('archived') ?? ''}`, tasksVersion(), () => listOf(phoneTasks().filter((t) => !quietAway(t, viewOf(t))), url).map(listed));
        if (url.pathname === '/api/tasks/archive' && method === 'GET') {
          const list = phoneTasks();
          if (url.searchParams.get('counts') === '1') return void jsonCached(req, res, archiveCounts(list, ctx.person, isAdmin(ctx)));
          const page = archivePage(list, archiveQuery(url));
          return void jsonCached(req, res, { tasks: page.tasks.map(listed), next: page.next, total: page.total });
        }
        // One task (a push or a link to a task the list has not loaded, e.g. an archived one).
        if (parts[0] === 'api' && parts[1] === 'tasks' && parts.length === 3 && method === 'GET') {
          const task = getTask(parts[2]);
          if (!task || !can(ctx, task, 'read')) return json(res, 404, { error: 'No such chat' });
          // Requested only by the open composer's slash menu. Keep the session's commands out of every list poll.
          if (url.searchParams.get('slash') === '1') {
            if (!can(ctx, task, 'model')) return json(res, 403, { error: 'Only the owner can list session commands.' });
            return json(res, 200, slashList(task.commands));
          }
          return json(res, 200, listed(task));
        }
        if (parts[0] === 'api' && parts[1] === 'tasks' && parts[3] === 'events' && parts.length === 4 && method === 'GET') {
          const task = getTask(parts[2]);
          // Same rule as the web's events route: the WhatsApp chat is its owner's alone (authz.ts `can`).
          if (!task || !can(ctx, task, 'read')) return json(res, 404, { error: 'No such chat' });
          const opts = itemOptsOf(task);
          const fold = url.searchParams.get('fold');
          const folded = url.searchParams.get('folded') === '1';
          const stateTag = `${task.busy ? 1 : 0}.${task.status}`;
          const tag = `mev.${eventsVersion(task.id)}.${task.owner ?? ''}.${stateTag}.${folded ? 'f' : ''}.${fold ?? ''}`;
          // gzipped with an ETag of the chat's version: the open chat polls every 2.5 s and mostly gets a 304, which
          // costs nothing (the body is built only when the chat changed).
          if (fold) return void jsonVersioned(req, res, tag, () => foldSliceForWire(slimEvents(getEvents(task.id), opts), fold, opts));
          return void jsonVersioned(req, res, tag, () => {
            const slim = slimEvents(getEvents(task.id), opts);
            return folded ? foldEventsForWire(slim, opts) : slim;
          });
        }
        // The push stream (mobilestream.ts): Server-Sent Events that say when the list or a chat changed, so the app
        // loads them then instead of polling; only about tasks this person may read.
        if (url.pathname === '/api/stream' && method === 'GET') {
          // At every heartbeat the token is checked again like a new request: a revoked one or a removed person ends it.
          watchTokens();
          return void openStream(ctx, req, res, url, async () => (await mobileCtxFor(req, whois, localCtx))?.person === ctx.person);
        }
        // A send the app repeats after it lost the answer (same Idempotency-Key) gets the first answer again instead of
        // running twice (idempotency.ts; docs/mesh.md "Requests and the connection").
        // A key's value (Keys › Show/Copy) is a read with nothing to repeat: it skips the kept answers, so the value is
        // never held in memory for a repeat.
        // Terminal snapshots are reads with the session key in the body. Never retain their output for a retry.
        if (isRevealPath(parts) || (parts[1] === 'tasks' && parts[3] === 'phone-terminal-read')) return allowed(method, parts) ? api(ctx, req, res, url) : json(res, 404, { error: 'Not found' });
        return idempotent(ctx.person ?? '', req, res, () => {
          if (parts[0] === 'api' && parts[1] === 'push' && parts.length <= 3 && method === 'POST') return pushRoute(ctx, req, res, parts[2]);
          if (parts[0] === 'api' && parts[1] === 'vault' && parts.length <= 5) return vaultRoute(ctx, req, res, method, parts);
          if (!allowed(method, parts)) return json(res, 404, { error: 'Not found' });
          return api(ctx, req, res, url);
        });
      })
      .catch((err) => failed(res, err));
  };
}

/** Hands an upgrade for /browser/<profile> on to the live view (index.ts: browserWss + handleLiveView with the ticket). */
export type LiveViewUpgrade = (req: http.IncomingMessage, socket: Duplex, head: Buffer, url: URL, ctx: Ctx) => void;

const refuse = (socket: Duplex, status: string) => socket.end(`HTTP/1.1 ${status}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);

/**
 * The listener's WebSocket upgrades (exported for tests): only the server browser's live view, /browser/<profile>?ticket=…
 * Same rules as the web: the phone's bearer token (its person), in multiplayer only the person's own profile, and the
 * one-time ticket from /api/browser/ticket (checked by handleLiveView). A browser page cannot set the Authorization
 * header on a WebSocket; one with an Origin is refused anyway. Everything else (the app's /ws, terminals) stays off.
 */
export function mobileUpgrade(liveView: LiveViewUpgrade, whois: Whois = tailscaleWhois, localCtx = mobileCtx) {
  return (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
    // A phone that drops while whois runs: without a listener that error ends the whole service.
    socket.on('error', () => {});
    if (!fromTailnet(req)) return void socket.destroy();
    const url = requestUrl(req);
    if (!url) return void socket.destroy();
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'browser' || parts.length !== 2 || req.headers.origin || !isServer()) return void refuse(socket, '404 Not Found');
    mobileCtxFor(req, whois, localCtx)
      .then((ctx) => {
        if (!ctx) return refuse(socket, '401 Unauthorized');
        let profile = '';
        try {
          profile = decodeURIComponent(parts[1]);
        } catch {
          return refuse(socket, '400 Bad Request');
        }
        if (ctx.person !== null && profile !== ctx.person) return refuse(socket, '403 Forbidden');
        liveView(req, socket, head, url, ctx);
      })
      .catch(() => socket.destroy());
  };
}

/** The Tailscale address the iPhone listener is bound to now (null: off, no Tailscale, or failed). */
let bound: string | null = null;
/** The Tailscale listener is up: the pairing QR code (`pairLink`) needs its address. A server only on the Taskdesk
 *  network pairs phones with the network's phone invite link instead (Settings › Environments › Taskdesk network › Add a phone, ⇧I;
 *  caps.ts `has('iphone')`, `phoneItemFor`). */
export const mobileListening = () => bound !== null;

/** Whether this instance opens the phone listener. A second instance (a test or a branch, `TASKDESK_PORT` other than
 *  5270) must not: on a server it would take the tailnet phone port before the real service gets it back after a
 *  restart, and the phones would talk to the test instance (2026-12-14: a test instance held it for 14 hours).
 *  `TASKDESK_MOBILE_PORT` set, or the desktop app's own service (which may move off 5270), still opens it. Pure. */
export function phoneListenerWanted(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.TASKDESK_MOBILE === '0') return false;
  if (env.TASKDESK_MOBILE === '1' || env.TASKDESK_MOBILE_PORT || env.TASKDESK_DESKTOP) return true;
  return !env.TASKDESK_PORT || Number(env.TASKDESK_PORT) === 5270;
}

export function startMobile(api: ApiHandler, media: Handler, liveView?: LiveViewUpgrade) {
  if (!phoneListenerWanted()) {
    if (process.env.TASKDESK_MOBILE !== '0') console.log(`No phone listener: a second instance (TASKDESK_PORT=${process.env.TASKDESK_PORT}); set TASKDESK_MOBILE_PORT for one`);
    return;
  }
  // Make the tokens now, the pairing script reads them. Single-user: the shared one. Multiplayer: one per person
  // (people.json is read once at startup, so a new person gets theirs on the next restart).
  if (isMultiplayer()) ensureMobileTokens();
  else mobileToken();
  const server = http.createServer(mobileHandler(api, media));
  if (liveView) server.on('upgrade', mobileUpgrade(liveView));

  // One 'listening' and one 'error' handler for every try: a callback per listen() would pile up while the port is
  // taken (a retry every minute), and the same error is logged once, not every minute.
  let trying: string | null = null;
  let lastError = '';
  server.on('listening', () => {
    bound = trying;
    lastError = '';
    console.log(`Taskdesk for the phone app (iPhone, Android) on http://${bound}:${MOBILE_PORT} (Tailscale only)`);
  });
  server.on('error', (err) => {
    if (err.message !== lastError) console.error(`Mobile listener on port ${MOBILE_PORT} failed: ${err.message} (tried again every minute)`);
    lastError = err.message;
    bound = null;
  });
  const bind = () => {
    const ip = tailscaleIp();
    if (!ip || ip === bound || !isLocal(ip)) return;
    if (bound) {
      server.close();
      server.closeAllConnections();
    }
    trying = ip;
    server.listen(MOBILE_PORT, ip);
  };
  bind();
  // Tailscale may start after the service, or the address may change: check again every minute.
  setInterval(bind, 60_000).unref();
  // The Taskdesk network (mesh.ts): its node is userspace (no address on this machine), and `tailscale serve` there
  // forwards the phone port to 127.0.0.1. A loopback request needs the person's token, as before.
  if (meshConfig()) {
    const loop = http.createServer(mobileHandler(api, media));
    if (liveView) loop.on('upgrade', mobileUpgrade(liveView));
    loop.on('error', (err) => console.error(`Mobile listener on 127.0.0.1:${MOBILE_PORT} failed: ${err.message}`));
    loop.listen(MOBILE_PORT, '127.0.0.1', () => console.log(`Taskdesk for the phone app on the Taskdesk network (127.0.0.1:${MOBILE_PORT} behind its node)`));
  }
}
