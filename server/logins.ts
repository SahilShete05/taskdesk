// Logins (multiplayer): the state of a person's connector logins and stored keys, from their own taskdesk on the
// server, so they can see what broke and log the server in again from any device (web or iPhone).
//
// - The page: every connector with its state (a login connector: ok, error, expired, needs a login; the kit keeps
//   the last renewal error, e.g. invalid_grant) and every stored key by service and name, when it was stored and its
//   last check. Never a value or token: the kit only prints names and states.
// - Actions: "Sign in again" (the kit's authorize link; the provider comes back to /oauth/cb/…, routes/connectors.ts),
//   "Replace" a key (value on stdin), "Check" a connector (an initialize through the person's gateway) or a key (the
//   kit's one cheap request).
// - Monitor: every LOGINS_CHECK_MS each person's state is read; something newly broken becomes a notice in the app
//   (a live message to that person only) and a push to their phones. The last state is kept for the badge.
import type { KitPerson, GatewayStatus, LoginState, SecretItem } from './kit.ts';
import { KIT_SERVICE, gatewayStatus, secretItems } from './kit.ts';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, broadcast } from './store.ts';
import { isMultiplayer, listPeople } from './people.ts';
import { publicHosts } from './mode.ts';
import { PHONE_ACCOUNTS_UNTIL, accountsOf, settleMoved, syncKitAsks, type Account } from './vault.ts';
import { LOCKED, NO_DEVICE, sealOf, sealWaiting, unsealing } from './connseal.ts';
import { hasDevice } from './pwstore.ts';

export type ConnectorRow = {
  name: string;
  kind: string;
  /** ok for keys and local connectors; for logins what the kit says. */
  state: LoginState;
  error?: string;
  errorAt?: string;
  expiresAt?: string;
  refreshedAt?: string;
  /** A browser login can renew it ("Sign in again"). */
  canLogin: boolean;
  /**
   * How it signs in, the page's groups: `login` a browser login the server renews itself, `key` a stored key
   * (Replace), `account` a Google/Microsoft account whose sign-in the connector keeps on the server, `protected`
   * an account whose sign-in lives on the iPhone (Face ID per task), `server` nothing to sign in.
   */
  group: ConnectorGroup;
  /** The stored keys it uses, as secret ids (`service/name`), so the page can offer "Replace" right on it. */
  keys?: string[];
  /** The account it signs in to. */
  email?: string;
  /** Its sign-in lives on the person's phone: the provider (google, microsoft). */
  provider?: string;
  /** "Sign in again on the server" goes with a code (a Microsoft account; POST /api/logins/device), not a page. */
  codeLogin?: true;
  /** A Google account signed in for at most this many days (then expiresAt is when it ends or ended). */
  maxAgeDays?: number;
  /** Its level, as for passwords and secrets: Fills at once, Asks you, Never for agents (levelOf). */
  level: ConnectorLevel;
  /** The levels it can be set to today (levelOf). */
  levels: ConnectorLevel[];
  /** Why a level is not offered (no device for “Asks you”), when that is the reason. */
  levelWhy?: string;
  /** Its sign-in is sealed to the person's devices (connseal.ts). */
  sealed?: true;
  /** Its unseal to “Fills at once” waits for the person's approval on a device. */
  unsealing?: true;
};
export type ConnectorGroup = 'login' | 'key' | 'account' | 'protected' | 'server';
export type ConnectorLevel = 'free' | 'approval' | 'never';

/**
 * A connector's level and the levels it can have (docs/connectors.md "Levels"). Every connector fills at once by
 * default and can be set to any of the three: "Asks you" (the kit's `level: approval`) hands it to a task only after
 * the person approves on the phone (vaultmcp.ts, the same way as a protected one), with the key or sign-in the kit
 * keeps; "Never for agents" (`level: never`) turns it off for agents. A protected connector (its sign-in on the phone)
 * cannot fill at once, since nothing on the server can sign it in: "Asks you" or "Never for agents". The approval path
 * runs on a shared server only (runner.ts vaultServers): elsewhere "Asks you" is offered only to keep a connector
 * already set to it changeable.
 */
export function levelOf(c: { name?: string; protected?: string; level?: string }, shared = isMultiplayer(), device = true): { level: ConnectorLevel; levels: ConnectorLevel[]; levelWhy?: string } {
  const off = c.level === 'never';
  if (c.protected) return { level: off ? 'never' : 'approval', levels: ['approval', 'never'] };
  const level: ConnectorLevel = off ? 'never' : c.level === 'approval' ? 'approval' : 'free';
  // The approval path names a connector as vault.ts does (lowercase, digits, dashes, 2 to 40): another name cannot ask.
  const asks = shared && (c.name === undefined || /^[a-z0-9][a-z0-9-]{1,39}$/.test(c.name));
  // "Asks you" seals the sign-in to the person's devices (connseal.ts): without one it is not offered.
  if (asks && !device && level !== 'approval') return { level, levels: ['free', 'never'], levelWhy: NO_DEVICE };
  return { level, levels: asks || level === 'approval' ? ['free', 'approval', 'never'] : ['free', 'never'] };
}
export type SecretRow = SecretItem;
export type Broken = { kind: 'connector' | 'secret'; id: string; name: string; reason: string };
export type Logins = { connectors: ConnectorRow[]; secrets: SecretRow[]; broken: Broken[]; at: string };

/** The start of a sealed connector's row error when its last "Sign in again" failed (noteSignin). */
export const SIGNIN_FAILED = 'Sign in again failed: ';

/** Why a phone-held account needs the person (its row's line and "Needs you"). */
export const PHONE_HELD = `Sign in again on the server: its sign-in on your phone works until ${PHONE_ACCOUNTS_UNTIL}`;

export function groupOf(c: { kind: string; keys?: string[]; email?: string; protected?: string; loginable?: boolean; codeLogin?: boolean }): ConnectorGroup {
  if (c.protected) return 'protected';
  if (c.kind === 'login') return 'login';
  if (c.email || c.loginable || c.codeLogin) return 'account';
  if (c.kind === 'key' || c.keys?.length) return 'key';
  return 'server';
}

/** The page's rows from the kit's status and keys (pure, tested). */
export function summarize(status: GatewayStatus, secrets: SecretItem[], now = new Date(), device = true): Logins {
  const connectors: ConnectorRow[] = status.connectors
    .map((c) => {
      const login = c.kind === 'login';
      // A Google or Microsoft account whose sign-in the kit keeps here (kit/lib/signin.mjs): not signed in (never, or
      // past its maximum age, when the kit deleted the token) is broken too; Google signs in via googlesignin.ts and
      // Microsoft with a device code (`codeLogin`, POST /api/logins/device).
      const google = c.loginable === true && !c.protected;
      const msCode = c.codeLogin === true && !c.protected;
      const account = google || msCode;
      // A phone-held account (until PHONE_ACCOUNTS_UNTIL in vault.ts): it still works, but the person signs it in
      // again on the server (`protect move` keeps its name and "Asks you"). Google signs in on its page ("Sign in
      // again"), Microsoft with a code the server gets (`codeLogin`, POST /api/logins/device); both in every app.
      const phone = !!c.protected;
      const code = msCode || (phone && c.protected === 'microsoft');
      // Sealed to devices of which none is linked now (connseal.ts): nothing opens it, a new sign-in is the way.
      const locked = !!c.locked;
      // Its "Sign in again" failed (googlesignin.ts): the old seal still answers, but the person must see that the new
      // sign-in did not happen, until one succeeds (withSeal).
      const failed = c.signinFailed;
      const state: LoginState = phone || locked || failed ? 'needs-login' : login ? (c.state ?? (c.signedIn ? 'ok' : 'needs-login')) : account && c.signedIn === false ? 'needs-login' : 'ok';
      return {
        name: c.name,
        kind: c.kind,
        state,
        ...(phone ? { error: PHONE_HELD } : locked ? { error: LOCKED } : failed ? { error: `${SIGNIN_FAILED}${failed.error}` } : c.error ? { error: c.error } : {}),
        ...(failed ? { errorAt: failed.at } : c.errorAt && !phone ? { errorAt: c.errorAt } : {}),
        ...(c.expiresAt ? { expiresAt: c.expiresAt } : {}),
        ...(c.refreshedAt ? { refreshedAt: c.refreshedAt } : {}),
        ...(google && c.maxAgeDays ? { maxAgeDays: c.maxAgeDays } : {}),
        // An open server (no sign-in needed) can still be signed in, e.g. for a higher rate limit: optional, never broken.
        canLogin: login || google || c.kind === 'open' || (locked && !code) || (phone && c.protected === 'google'),
        group: groupOf(c),
        ...(c.keys?.length ? { keys: c.keys.map((k) => `${KIT_SERVICE}/${k}`) } : {}),
        ...(c.email ? { email: c.email } : {}),
        ...(c.protected && c.protected !== 'yes' ? { provider: c.protected } : {}),
        ...(code ? { codeLogin: true as const } : {}),
        ...(c.sealed && !locked ? { sealed: true as const } : {}),
        ...(c.unsealing ? { unsealing: true as const } : {}),
        ...levelOf(c, isMultiplayer(), device),
      };
    })
    .sort((a, b) => Number(a.state === 'ok') - Number(b.state === 'ok') || a.name.localeCompare(b.name));
  // A key connector whose key is not stored at all cannot start: that is broken too (Replace stores it).
  const stored = new Set(secrets.map((s) => `${s.service}/${s.name}`));
  // A connector off for agents (Never for agents) needs nobody: no notice, no push for it.
  const used = connectors.filter((c) => c.level !== 'never');
  const missing = used.filter((c) => c.group === 'key' && c.keys?.some((k) => !stored.has(k)));
  const broken: Broken[] = [
    ...missing.map((c) => ({ kind: 'connector' as const, id: `connector:${c.name}`, name: c.name, reason: `Key missing: ${c.keys!.filter((k) => !stored.has(k)).map((k) => k.replace(/^taskdesk\//, '')).join(', ')}` })),
    ...used.filter((c) => c.state !== 'ok').map((c) => ({ kind: 'connector' as const, id: `connector:${c.name}`, name: c.name, reason: reasonOf(c, now.getTime()) })),
    ...secrets.filter((s) => s.check?.ok === false).map((s) => ({ kind: 'secret' as const, id: `secret:${s.service}/${s.name}`, name: secretLabel(s), reason: s.check?.detail || 'The last check failed' })),
  ];
  return { connectors, secrets, broken, at: now.toISOString() };
}

export const secretLabel = (s: Pick<SecretItem, 'service' | 'name'>) => (s.service === 'taskdesk' ? s.name : `${s.service}/${s.name}`);

export function reasonOf(c: Pick<ConnectorRow, 'state' | 'error' | 'expiresAt' | 'maxAgeDays'>, now = Date.now()): string {
  if (c.state === 'needs-login' && c.maxAgeDays && c.expiresAt && Date.parse(c.expiresAt) <= now) return `Sign-in ended (${c.maxAgeDays} days)`;
  if (c.state === 'error') return c.error ? `Sign-in broken: ${c.error.replace(/^[^:]*: /, '')}` : 'Sign-in broken';
  if (c.state === 'expired') return 'Sign-in expired';
  if (c.state === 'needs-login' && c.error?.startsWith(SIGNIN_FAILED)) return c.error;
  if (c.state === 'needs-login') return c.error === PHONE_HELD ? 'Sign in again on the server' : c.error === LOCKED ? 'Sign in again: no linked device opens its sign-in' : 'Not signed in';
  return 'OK';
}

/** What is broken now and was not before (by id): these become a notice. */
export function newlyBroken(before: Broken[] | undefined, now: Broken[]): Broken[] {
  if (!before) return now;
  const had = new Set(before.map((b) => b.id));
  return now.filter((b) => !had.has(b.id));
}

/** The notice for the person: one short line. */
export function noticeText(list: Broken[]): string {
  if (!list.length) return '';
  const first = `${list[0].name}: ${list[0].reason}`;
  return list.length === 1 ? first : `${first} (and ${list.length - 1} more)`;
}

/** The WhatsApp line: what broke and where to fix it (the app's public address when the server has one). A tailnet or
 *  Taskdesk network name is no address for a messenger: a phone with only the Taskdesk network cannot open it. */
export function chatText(list: Broken[], host?: string): string {
  if (host && /(^|\.)(ts\.net|internal|invalid|localhost)$/i.test(host)) host = undefined;
  const where = host ? `https://${host}/` : 'Connectors';
  return `🔑 ${noticeText(list)}. Sign in again in Settings › Connectors${host ? `: ${where}` : '.'}`;
}

// ---- State per person ----

const TOLD = () => path.join(DATA_DIR, 'logins-told.json');
function loadTold(): Record<string, string[]> {
  try {
    const j = JSON.parse(fs.readFileSync(TOLD(), 'utf8'));
    return j && typeof j === 'object' ? j : {};
  } catch {
    return {};
  }
}
function saveTold(v: Record<string, string[]>) {
  try {
    fs.writeFileSync(TOLD(), `${JSON.stringify(v)}\n`, { mode: 0o600 });
  } catch {
    // not kept: told again next time
  }
}

const last = new Map<string, Logins>();
/** The last state read for a person (the badge), or undefined before the first read. */
export const lastLogins = (person: string) => last.get(person);

type Reader = (p: KitPerson) => Promise<Logins>;
const readKit: Reader = async (p) => {
  let [status, secrets] = await Promise.all([gatewayStatus(p), secretItems(p).catch(() => [] as SecretItem[])]);
  // The connectors at "Asks you" whose key or sign-in the kit keeps: Taskdesk hands them to tasks (vault.ts kitAsks),
  // also when the level was set in a terminal (`taskdesk level <name> approval`).
  settleMoved(p.id, status.connectors);
  syncKitAsks(p.id, status.connectors.filter((c) => !c.protected && c.level === 'approval').map((c) => c.name));
  // A sign-in in the clear at "Asks you" (new, or from before sealing) is sealed to the person's devices now.
  if (await sealWaiting(p, status.connectors)) [status, secrets] = await Promise.all([gatewayStatus(p), secretItems(p).catch(() => secrets)]);
  return summarize(withSeal(withVaultLevels(status, accountsOf(p.id)), p.id), secrets, new Date(), hasDevice(p.id));
};

// A sealed connector reports signed in while its seal opens on a device, so a "Sign in again" that failed (Google's
// pages, the server browser, the kit) would change nothing the person sees. Its error is kept here (by person and
// connector, across restarts) until a sign-in succeeds: the job's own, or any newer one the kit records (signedInAt).
const FAILED = () => path.join(DATA_DIR, 'signin-failed.json');
type Failed = Record<string, Record<string, { error: string; at: string }>>;
function loadFailed(): Failed {
  try {
    const j = JSON.parse(fs.readFileSync(FAILED(), 'utf8'));
    return j && typeof j === 'object' ? j : {};
  } catch {
    return {};
  }
}
/** The end of a "Sign in again" job (googlesignin.ts): an error is kept for the row, a success forgets it. */
export function noteSignin(person: string, name: string, error: string | null, now = new Date()): void {
  const all = loadFailed();
  const mine = { ...all[person] };
  if (error) mine[name] = { error: error.slice(0, 300), at: now.toISOString() };
  else if (!mine[name]) return;
  else delete mine[name];
  if (Object.keys(mine).length) all[person] = mine;
  else delete all[person];
  try {
    fs.writeFileSync(FAILED(), `${JSON.stringify(all)}\n`, { mode: 0o600 });
  } catch {
    // not kept: the row is honest again at the next failed try
  }
}
/** The failed "Sign in again" of this connector, unless a sign-in recorded after it succeeded. */
export function signinFailedOf(person: string, name: string, signedInAt?: string): { error: string; at: string } | null {
  const f = loadFailed()[person]?.[name];
  if (!f) return null;
  return signedInAt && Date.parse(signedInAt) > Date.parse(f.at) ? null : f;
}

/** Taskdesk's own side of the seal (connseal.ts): sealed to no linked device (locked), an unseal waiting. */
export function withSeal(status: GatewayStatus, person: string): GatewayStatus {
  return {
    ...status,
    connectors: status.connectors.map((c) => {
      if (c.protected) return c;
      const seal = sealOf(person, c.name);
      const locked = seal !== 'sealed' && !!c.sealed;
      const failed = !locked && (c.sealed || (c.loginable && !c.signedIn)) ? signinFailedOf(person, c.name, c.signedInAt) : null;
      return { ...c, ...(locked ? { locked: true } : {}), ...(failed ? { signinFailed: failed } : {}), ...(unsealing(person, c.name) ? { unsealing: true } : {}) };
    }),
  };
}

/** A connector whose sign-in is on the phone keeps its level with its account (vault.ts `off`), not in the kit. */
export function withVaultLevels(status: GatewayStatus, accounts: Pick<Account, 'connector' | 'off'>[]): GatewayStatus {
  const off = new Set(accounts.filter((a) => a.off && a.connector).map((a) => a.connector));
  return {
    ...status,
    connectors: status.connectors.map((c) => {
      if (!c.protected) return c;
      const { level: _kit, ...rest } = c;
      return off.has(c.name) ? { ...rest, level: 'never' as const } : rest;
    }),
  };
}
let reader: Reader = readKit;
type Notifier = (person: string, title: string, body: string) => Promise<unknown>;
let pushNotify: Notifier | null = null;
/** One line to the person's WhatsApp chat (whatsapp.ts notifyWhatsApp; nothing when it is not live). */
type ChatNotifier = (person: string, text: string) => Promise<unknown>;
let chatNotify: ChatNotifier | null = null;
/** Read the state, send pushes and WhatsApp lines (index.ts; tests use fakes). */
export function setLoginsIo(io: { read?: Reader; push?: Notifier | null; chat?: ChatNotifier | null }) {
  if (io.read) reader = io.read;
  if (io.push !== undefined) pushNotify = io.push;
  if (io.chat !== undefined) chatNotify = io.chat;
}
export function resetLogins() {
  last.clear();
  reader = readKit;
  pushNotify = null;
  chatNotify = null;
  appLogins.clear();
}

/**
 * Reads the person's state, remembers it and tells them what newly broke: a live message (their app windows only)
 * and, from the monitor, a push. `notify: false` for a read the person asked for (the page shows it anyway).
 */
export async function refreshLogins(p: KitPerson, { notify = true }: { notify?: boolean } = {}): Promise<Logins> {
  const now = await reader(p);
  last.set(p.id, now);
  // What was told survives a restart (told.json): a login that stays broken is told once, not after every restart.
  const told = loadTold();
  const fresh = newlyBroken(told[p.id]?.map((id) => ({ id }) as Broken), now.broken);
  if (notify || fresh.length === 0) saveTold({ ...told, [p.id]: now.broken.map((b) => b.id) });
  broadcast({ type: 'logins', person: p.id, broken: now.broken.length, ...(notify && fresh.length ? { notice: noticeText(fresh) } : {}) });
  if (notify && fresh.length && pushNotify) await pushNotify(p.id, 'A login needs you', `${noticeText(fresh)}. Open Connectors to fix it.`).catch(() => {});
  if (notify && fresh.length && chatNotify) await chatNotify(p.id, chatText(fresh, publicHosts()[0])).catch(() => {});
  return now;
}

/** Monitor: every person's state now and then (multiplayer only). */
export const LOGINS_CHECK_MS = Number(process.env.TASKDESK_LOGINS_CHECK_MS ?? 10 * 60_000);
let started = false;
export function startLogins(people: () => KitPerson[] = () => listPeople()) {
  if (started || !isMultiplayer() || process.env.TASKDESK_LOGINS === '0') return;
  started = true;
  const tick = async () => {
    for (const p of people()) await refreshLogins(p).catch(() => {});
  };
  setTimeout(() => void tick(), 60_000).unref();
  setInterval(() => void tick(), LOGINS_CHECK_MS).unref();
}

// ---- A login started from the iPhone app: the callback sends the browser back into the app ----

/** The app's own address an in-app sign-in (ASWebAuthenticationSession) ends on. */
export const APP_RETURN = 'taskdesk://logins';
const APP_MS = 15 * 60_000;
const appLogins = new Map<string, number>();
const appKey = (person: string, connector: string) => `${person}/${connector}`;
export function markAppLogin(person: string, connector: string, now = Date.now()) {
  appLogins.set(appKey(person, connector), now + APP_MS);
}
/** Whether this sign-in came from the app (used once). */
export function takeAppLogin(person: string, connector: string, now = Date.now()): boolean {
  const k = appKey(person, connector);
  const until = appLogins.get(k);
  appLogins.delete(k);
  return until !== undefined && until > now;
}
