// Claude accounts (saved by taskdesk) with their usage, and the switch between them.
// The live CLI login is the Keychain item "Claude Code-credentials"; taskdesk keeps one saved login per
// account in "taskdesk-accounts". Token values never leave this file: not in logs, not in responses.
// Server mode (TASKDESK_MODE=server): no Keychain and no taskdesk. Long-lived tokens from `claude setup-token`, one per
// account, come in as TASKDESK_ACCOUNT_<LABEL>_TOKEN (or the single CLAUDE_CODE_OAUTH_TOKEN) from the root-only
// /etc/taskdesk/env; each new Claude session gets the active one (serveraccounts.ts picks it and switches at a limit).
// Multiplayer (server mode with people.json): the accounts are in a registry with owners (serveraccounts.ts), their
// tokens in the token store (tokenstore.ts); loginFor(person, task) picks one per turn. See the end of this file.
import { getSettings, saveSettings } from './settings.ts';
import { actingPerson, can } from './authz.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { cleanEnv } from './env.ts';
import { caps, isServer } from './mode.ts';
import { serverLabel } from './servername.ts';
import { type Person, getPerson, isMultiplayer, listPeople } from './people.ts';
import type { Ctx } from './ctx.ts';
import { listTasks } from './store.ts';
import { claudeInstalled } from './claudebin.ts';
import { cancelFullFlow, freshToken, getFullFlow, isFullFlow, scopesOf, startFullLogin, submitFullCode } from './claudelogin.ts';
import { type SetupView, cancelSetupFlow, deleteFullLogin, writeFullLogin, claudeForSetup, deleteToken, getSetupFlow, isClaudeToken, readToken, startSetupToken, submitSetupCode, writeToken } from './tokenstore.ts';
import { keychainDelete, keychainRead, keychainWrite } from '../kit/lib/secrets.mjs';
import { renewSaved } from '../kit/lib/accounts.mjs';
import {
  activeOf,
  autoSwitchOn,
  isLimited,
  UNKNOWN_RESET_MS,
  loadState as loadServerState,
  markLimited,
  markRejected,
  parseServerAccounts,
  pickFor,
  saveState as saveServerState,
  tidy,
  type ServerAccount,
  type ServerState,
  COMPANY,
  type RegAccount,
  type Registry,
  accountIdOf,
  accountName,
  findAccount,
  loadRegistry,
  mayManage,
  mayUse,
  orderFor,
  pickForPerson,
  readPersonOrder,
  applyCheck,
  checkResult,
  parseOAuthUsage,
  type ScopedWindow,
  type ExtraUsage,
  type CheckResult,
  type UsageFrom,
  regMarkLimited,
  regClearProblem,
  regMarkProblem,
  regMarkRejected,
  regTidy,
  regUsable,
  normalizeCap,
  overCap,
  type UsageCap,
  saveRegistry,
  shownUsage,
  syncFromEnv,
  writePersonOrder,
} from './serveraccounts.ts';

const LIVE = 'Claude Code-credentials';
const SAVED = 'taskdesk-accounts';
const INDEX = path.join(os.homedir(), '.config/taskdesk/accounts.json');
/** Last known usage per account, in this instance's data folder (a test instance never shares the real one). */
const usageFile = () => path.join(process.env.TASKDESK_DATA ?? path.join(os.homedir(), '.taskdesk'), 'usage.json');
const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const TOKEN_URL = 'https://platform.claude.com/v1/oauth/token';
const CLIENT_ID = '9d1c250a-e61b-44d9-88ed-5944d1962f5e';
/** Refresh a saved login for its usage at most this often: every refresh rotates its tokens. */
const REFRESH_EVERY = 10 * 60_000;

export type Window = { pct: number; resetsAt: number | null };
/** `noFiveHour`: the account has only a weekly limit (e.g. Claude Ultra), so there is no 5-hour window to show. */
export type Usage = { fiveHour: Window | null; sevenDay: Window | null; at: number; noFiveHour?: boolean; scoped?: ScopedWindow[]; extra?: ExtraUsage };
export type Account = {
  n: number;
  email: string;
  org: string;
  plan: string;
  active: boolean;
  /** The saved login has expired: taskdesk must log in again before a switch. */
  expired: boolean;
  usage: Usage | null;
  /** 'live': fetched now; 'cached': last known (may be old). */
  source: 'live' | 'cached' | 'none';
  /** Server mode: the account hit its usage limit; new sessions skip it until then (ms). */
  limitedUntil?: number | null;
  /** Single computer: an account added with setup-token in the app (Taskdesk's tasks use it; the terminal keeps its own login). */
  token?: boolean;
};

type Creds = { accessToken?: string; refreshToken?: string; expiresAt?: number; refreshTokenExpiresAt?: string | number; subscriptionType?: string };
type Index = { active: string | null; accounts: { email: string; org?: string; plan?: string }[] };

const user = () => process.env.USER ?? os.userInfo().username;

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

/** `security -g` prints the password on stderr, as hex when it has non-ASCII bytes (taskdesk writes hex). */
function decodeG(stderr: string): string | null {
  const hex = stderr.match(/^password: 0x([0-9A-Fa-f]*)/m);
  if (hex) return Buffer.from(hex[1], 'hex').toString('utf8');
  const plain = stderr.match(/^password: "([\s\S]*)"\s*$/m);
  return plain ? plain[1] : null;
}

/** Claude Code on Linux keeps its login (and MCP logins) in this file instead of the Keychain. */
const CRED_FILE = path.join(os.homedir(), '.claude/.credentials.json');

/** A Keychain that asks for a password waits for the person: long enough to type it, then the read gives up. */
const KEYCHAIN_TIMEOUT = 30_000;

/** Never sync: the service has one event loop, and a connector request or a page load must not stop it (#3391). */
async function readItem(service: string, account: string): Promise<Record<string, unknown> | null> {
  if (!caps.keychain) return service === LIVE ? readJson<Record<string, unknown> | null>(CRED_FILE, null) : null;
  const out = await new Promise<string | null>((resolve) => {
    execFile('security', ['find-generic-password', '-s', service, '-a', account, '-g'], { encoding: 'utf8', timeout: KEYCHAIN_TIMEOUT }, (e, _stdout, stderr) => resolve(e ? null : stderr));
  });
  try {
    const raw = out && decodeG(out);
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function writeItem(service: string, account: string, value: Record<string, unknown>) {
  const text = JSON.stringify(value);
  if (!caps.keychain) {
    if (service !== LIVE) throw new Error('No Keychain in server mode.');
    fs.mkdirSync(path.dirname(CRED_FILE), { recursive: true });
    fs.writeFileSync(`${CRED_FILE}.tmp`, text, { mode: 0o600 });
    fs.renameSync(`${CRED_FILE}.tmp`, CRED_FILE);
    return;
  }
  execFileSync('security', ['add-generic-password', '-U', '-s', service, '-a', account, '-X', Buffer.from(text, 'utf8').toString('hex')], { stdio: 'ignore' });
  const back = await readItem(service, account);
  if (JSON.stringify(back) !== text) throw new Error('Keychain write could not be verified.');
}

const loadIndex = (): Index => ({ active: null, accounts: [], ...readJson<Partial<Index>>(INDEX, {}) });
const loadCache = () => readJson<Record<string, Usage>>(usageFile(), {});

function saveUsage(email: string, u: Usage) {
  const all = loadCache();
  all[email] = u;
  fs.mkdirSync(path.dirname(usageFile()), { recursive: true });
  fs.writeFileSync(usageFile(), JSON.stringify(all, null, 2));
}

const toMs = (v: unknown): number | null => {
  if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
  if (typeof v === 'string') {
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  }
  return null;
};

async function fetchUsage(token: string): Promise<Usage | null> {
  try {
    const r = await fetch(USAGE_URL, { headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20' }, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) return null;
    const u = parseOAuthUsage(await r.json());
    if (!u) return null;
    const { from: _, ...usage } = u;
    return usage;
  } catch {
    return null;
  }
}

/** A fresh access token for a saved (not active) login, written back to its slot. Null when it fails. The kit renews
 *  it (renewSaved in kit/lib/accounts.mjs): under the accounts lock, so a switch (`taskdesk use`, also the kit's own on
 *  a limit) or the kit's 15-minute round never uses the same refresh token at the same time (a used one is gone, and
 *  the slot or the live login would keep a dead one), and written only when nothing changed the slot meanwhile. While
 *  the lock is taken this round shows the last usage numbers. */
async function refreshSlot(email: string): Promise<string | null> {
  const creds = (await readItem(SAVED, email))?.claudeAiOauth as Creds | undefined;
  if (!creds?.refreshToken) return null;
  if (creds.accessToken && (creds.expiresAt ?? 0) > Date.now() + 120_000) return creds.accessToken;
  try {
    const [r] = await renewSaved({ force: true, only: email });
    if (!r?.ok) return null;
  } catch {
    return null;
  }
  const c = (await readItem(SAVED, email))?.claudeAiOauth as Creds | undefined;
  return c?.accessToken && (c.expiresAt ?? 0) > Date.now() + 60_000 ? c.accessToken : null;
}

const expiredLogin = (c: Creds | undefined) => {
  const t = toMs(c?.refreshTokenExpiresAt);
  return t !== null && t < Date.now();
};

let inflight: Promise<Account[]> | null = null;

// ---- Server mode: Claude accounts from the environment (serveraccounts.ts) ----

const srvAccounts = () => parseServerAccounts(process.env);
let srvState: ServerState | null = null;
function srv(): { accounts: ServerAccount[]; state: ServerState } {
  const accounts = srvAccounts();
  srvState = tidy(accounts, srvState ?? loadServerState());
  return { accounts, state: srvState };
}
function srvSave() {
  if (!srvState) return;
  try {
    saveServerState(srvState);
  } catch (e) {
    console.error(`taskdesk: could not save the account state (${(e as Error).message})`);
  }
}
const srvName = (a: ServerAccount) => (a.email === a.label.toLowerCase() ? a.label.toLowerCase() : `${a.label.toLowerCase()} (${a.email})`);
const fmtTime = (t: number) => new Date(t).toISOString().replace(/\.\d+Z$/, 'Z');

/** The Claude token a new session on this server gets, or null. Never logged, never sent to the app. */
export const serverToken = () => (isServer() ? (claudeLogin().env.CLAUDE_CODE_OAUTH_TOKEN ?? null) : null);
export const SERVER_SWITCH_MESSAGE =
  'Not available in server mode: this server has one Claude account. Add more as TASKDESK_ACCOUNT_<LABEL>_TOKEN in /etc/taskdesk/env and restart the service.';

/** The Claude login for a new session: the environment it needs and the account it is (to attribute its usage limits).
 * On the Mac the CLI reads the Keychain: no env, account null (the active taskdesk account). */
export function claudeLogin(): { env: Record<string, string>; account: string | null } {
  if (!isServer()) {
    // A setup-token account picked in the app: Taskdesk's sessions get its token, the terminal keeps its own login.
    const t = localActive();
    return t ? { env: { CLAUDE_CODE_OAUTH_TOKEN: t.token }, account: t.email } : { env: {}, account: null };
  }
  // Multiplayer has no account for "anyone": a login is always for a person (loginFor).
  if (mp()) return { env: {}, account: null };
  const { accounts, state } = srv();
  const before = state.active;
  const a = pickFor(accounts, state, autoSwitchOn());
  if (state.active !== before) {
    srvSave();
    if (a && before) console.warn(`taskdesk: account ${before} is limited; new sessions use ${srvName(a)}`);
  }
  return a ? { env: { CLAUDE_CODE_OAUTH_TOKEN: a.token }, account: a.id } : { env: {}, account: null };
}
export const claudeLoginEnv = () => claudeLogin().env;

/** A session on `account` hit its usage limit (`onlyNew`: unless it is limited already). Returns the account new sessions use now when it changed (auto-switch). */
export function serverLimitHit(account: string | null, resetsAt: number | null, onlyNew = false): { email: string } | null {
  if (!isServer()) return null;
  if (mp()) return mpLimitHit(account, resetsAt, onlyNew);
  const { accounts, state } = srv();
  const id = account ?? activeOf(accounts, state)?.id;
  if (!id || state.rejected[id] || (onlyNew && isLimited(state, id))) return null;
  const next = markLimited(accounts, state, id, resetsAt, autoSwitchOn());
  srvSave();
  console.warn(`taskdesk: account ${id} hit its usage limit until ${fmtTime(state.limited[id])}${next ? `; new sessions use ${srvName(next)}` : ''}`);
  return next ? { email: next.email } : null;
}

/** Claude rejected the token of `account` (expired or revoked). Returns the account new sessions use now when it changed. */
export function serverTokenRejected(account: string | null, person: string | null = null): { email: string } | null {
  if (!isServer() || !account) return null;
  if (mp()) return mpTokenRejected(account, person);
  const { accounts, state } = srv();
  if (state.rejected[account]) return null;
  const next = markRejected(accounts, state, account, autoSwitchOn());
  srvSave();
  console.error(`taskdesk: Claude rejected the token of account ${account} (run claude setup-token again)${next ? `; new sessions use ${srvName(next)}` : ''}`);
  return next ? { email: next.email } : null;
}

/** New sessions can use a Claude account now (one that is not limited or rejected). */
export function serverAccountReady(): boolean {
  if (!isServer()) return true;
  if (mp()) return registry().accounts.some((a) => regUsable(a) && !!tokenOf(a));
  const { accounts, state } = srv();
  const a = activeOf(accounts, state);
  return !!a && !isLimited(state, a.id) && !state.rejected[a.id];
}

const SRV_USAGE_EVERY = 5 * 60_000;
/** Accounts whose usage the endpoint refused lately: not asked again for a while. */
const srvUsageFailed = new Map<string, number>();
async function listServerAccounts(refresh = false): Promise<Account[]> {
  const { accounts, state } = srv();
  const active = activeOf(accounts, state);
  const cache = loadCache();
  // The usage endpoint may refuse setup-token tokens (narrow scope): then the usage comes from rate-limit events only.
  // TASKDESK_ACCOUNT_USAGE=off never asks it.
  const ask = (a: ServerAccount) =>
    !/^(0|off|false|no)$/i.test(process.env.TASKDESK_ACCOUNT_USAGE ?? '') &&
    !state.rejected[a.id] &&
    (refresh || (!(cache[a.id] && Date.now() - cache[a.id].at < SRV_USAGE_EVERY) && Date.now() - (srvUsageFailed.get(a.id) ?? 0) > 30 * 60_000));
  const live = await Promise.all(
    accounts.map(async (a) => {
      if (!ask(a)) return null;
      const u = await fetchUsage(a.token);
      if (!u) srvUsageFailed.set(a.id, Date.now());
      return u;
    }),
  );
  // Fresh numbers with room left end a limit noted earlier (the plan was upgraded, or the limit was over sooner).
  let freed = false;
  accounts.forEach((a, i) => {
    if (live[i] && isLimited(state, a.id) && hasRoom(live[i]!)) {
      delete state.limited[a.id];
      freed = true;
    }
  });
  if (freed) srvSave();
  return accounts.map((a, i) => {
    const usage = live[i];
    if (usage) saveUsage(a.id, usage);
    const shown = usage ?? cache[a.id] ?? null;
    return {
      n: i + 1,
      email: a.email,
      org: a.org || (accounts.length > 1 ? a.label.toLowerCase() : serverLabel()),
      plan: a.plan,
      active: a.id === active?.id,
      expired: !!state.rejected[a.id],
      usage: shown ? resetPassed(shown) : null,
      source: usage ? 'live' : shown ? 'cached' : 'none',
      limitedUntil: isLimited(state, a.id) ? state.limited[a.id] : null,
    };
  });
}

/** Switch the account new sessions use, by email or label. Running sessions keep theirs. */
function switchServerAccount(key: string): { ok: boolean; message: string } {
  const { accounts, state } = srv();
  if (accounts.length < 2) return { ok: false, message: SERVER_SWITCH_MESSAGE };
  const k = key.trim().toLowerCase();
  const a = accounts.find((x) => x.id === k || x.email.toLowerCase() === k || x.label.toLowerCase() === k);
  if (!a) return { ok: false, message: 'Unknown account.' };
  state.active = a.id;
  srvSave();
  const note = isLimited(state, a.id) ? ` It is limited until ${fmtTime(state.limited[a.id])}.` : state.rejected[a.id] ? ' Claude rejected its token: run claude setup-token again.' : '';
  return { ok: true, message: `New chats use ${a.email}.${note}` };
}

/** Claude reported usage numbers, all below 100 %. */
const hasRoom = (u: Usage) => !!(u.fiveHour || u.sevenDay) && [u.fiveHour, u.sevenDay].every((w) => !w || w.pct < 100);

/** All saved accounts with their usage (`refresh`: on a server, ask Claude now instead of numbers from the last
 * minutes). One run at a time: two refreshes of one token would break the login. */
export function listAccounts(refresh = false): Promise<Account[]> {
  if (isServer()) {
    inflight ??= (srvAccounts().length ? listServerAccounts(refresh) : Promise.resolve([{ n: 1, email: 'server token', org: serverLabel(), plan: '', active: true, expired: true, usage: null, source: 'none' as const }])).finally(() => {
      inflight = null;
    });
    return inflight;
  }
  inflight ??= load()
    .then(withLocal)
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

async function load(): Promise<Account[]> {
  const idx = loadIndex();
  if (idx.accounts.length === 0) return loadLiveOnly();
  const cache = loadCache();
  const out: Account[] = [];
  for (const [i, a] of idx.accounts.entries()) {
    const active = a.email === idx.active;
    let usage: Usage | null = null;
    let expired = false;
    if (active) {
      const c = (await readItem(LIVE, user()))?.claudeAiOauth as Creds | undefined;
      if (c?.accessToken && (c.expiresAt ?? 0) > Date.now() + 60_000) usage = await fetchUsage(c.accessToken);
    } else {
      const c = (await readItem(SAVED, a.email))?.claudeAiOauth as Creds | undefined;
      expired = expiredLogin(c);
      const old = cache[a.email];
      if (!expired && (!old || Date.now() - old.at > REFRESH_EVERY)) {
        const token = await refreshSlot(a.email);
        if (token) usage = await fetchUsage(token);
      }
    }
    if (usage) saveUsage(a.email, usage);
    const shown = usage ?? cache[a.email] ?? null;
    out.push({
      n: i + 1,
      email: a.email,
      org: a.org ?? '',
      plan: a.plan ?? '',
      active,
      expired,
      usage: shown ? resetPassed(shown) : null,
      source: usage ? 'live' : shown ? 'cached' : 'none',
    });
  }
  return out;
}

/** Without taskdesk: only the login Claude Code uses now, with its usage. */
async function loadLiveOnly(): Promise<Account[]> {
  const me = cliLogin();
  if (!me) return [];
  const c = (await readItem(LIVE, user()))?.claudeAiOauth as Creds | undefined;
  const usage = c?.accessToken && (c.expiresAt ?? 0) > Date.now() + 60_000 ? await fetchUsage(c.accessToken) : null;
  if (usage) saveUsage(me.email, usage);
  const shown = usage ?? loadCache()[me.email] ?? null;
  return [{ n: 1, ...me, active: true, expired: false, usage: shown ? resetPassed(shown) : null, source: usage ? 'live' : shown ? 'cached' : 'none' }];
}

/** A window whose reset time has passed is back at 0%. */
function resetPassed(u: Usage): Usage {
  const fix = (w: Window | null) => (w && w.resetsAt && w.resetsAt < Date.now() ? { pct: 0, resetsAt: null } : w);
  return { ...u, fiveHour: fix(u.fiveHour), sevenDay: fix(u.sevenDay) };
}

export const activeEmail = () => localIndex().active ?? loadIndex().active;

/** The Claude Code login on this Mac, from ~/.claude.json (works without taskdesk). */
function claudeJson(): Record<string, unknown> {
  return readJson<Record<string, unknown>>(path.join(os.homedir(), '.claude.json'), {});
}
export function cliLogin(): { email: string; org: string; plan: string } | null {
  if (isServer()) {
    const { accounts, state } = srv();
    const a = activeOf(accounts, state);
    return a ? { email: a.email, org: a.org || (accounts.length > 1 ? a.label.toLowerCase() : serverLabel()), plan: a.plan } : null;
  }
  const o = claudeJson().oauthAccount as { emailAddress?: string; organizationName?: string; planDisplayName?: string } | undefined;
  return o?.emailAddress ? { email: o.emailAddress, org: o.organizationName ?? '', plan: o.planDisplayName ?? '' } : null;
}

/** The connectors (MCP servers) Claude Code has for every folder on this Mac, by name. */
export function connections(): string[] {
  const servers = claudeJson().mcpServers;
  return servers && typeof servers === 'object' ? Object.keys(servers).sort((a, b) => a.localeCompare(b)) : [];
}

/** taskdesk (saved logins per account) is on this Mac: only then can Taskdesk switch accounts. */
export const hasKit = () => (isServer() ? srvAccounts().length > 1 : localIndex().accounts.length > 0 || (caps.keychain && fs.existsSync(KIT) && loadIndex().accounts.length > 0));

/** The account the CLI uses now (no usage, no Keychain read: cheap enough for every page load). */
export function activeAccount(): { email: string; org: string; plan: string } | null {
  if (isServer()) return cliLogin();
  const t = localActive();
  if (t) return { email: t.email, org: '', plan: t.plan };
  const idx = loadIndex();
  const a = idx.accounts.find((x) => x.email === idx.active);
  if (a) return { email: a.email, org: a.org ?? '', plan: a.plan ?? '' };
  return cliLogin() ?? (idx.active ? { email: idx.active, org: '', plan: '' } : null);
}

// Chrome on purpose: Claude in Chrome is a Chrome extension, and an account switch also switches its login in Chrome's
// profiles (kit/lib/chrome.mjs). Without Chrome there is nothing to switch and these lists are empty.
const CHROME_DIR = path.join(os.homedir(), 'Library/Application Support/Google/Chrome');
const CLAUDE_EXTENSION = 'fcoeoabgfenejglbffodgkkbkcdhcgfn';

/** Chrome profiles on this Mac with their Google account and whether Claude in Chrome is installed there. */
export function chromeProfiles(): { dir: string; name: string; email: string; extension: boolean; last: boolean }[] {
  if (!caps.chromeLocal) return [];
  let state: { profile?: { last_used?: string; info_cache?: Record<string, { name?: string; user_name?: string }> } } = {};
  try {
    state = JSON.parse(fs.readFileSync(path.join(CHROME_DIR, 'Local State'), 'utf8'));
  } catch {
    return [];
  }
  const last = state.profile?.last_used || 'Default';
  return Object.entries(state.profile?.info_cache ?? {}).map(([dir, p]) => ({
    dir,
    name: p.name ?? dir,
    email: p.user_name ?? '',
    extension: fs.existsSync(path.join(CHROME_DIR, dir, 'Extensions', CLAUDE_EXTENSION)),
    last: dir === last,
  }));
}

/** Claude in Chrome has its own login per Chrome profile. Taskdesk shows the one of the profile Chrome used last:
 * the Claude login from taskdesk when it has one, else the Google account of that Chrome profile. */
let chromeCache: { at: number; value: { email: string; profile: string; extension: boolean } | null } | null = null;
export async function chromeAccount(): Promise<{ email: string; profile: string; extension: boolean } | null> {
  if (!caps.chromeLocal) return null;
  if (chromeCache && Date.now() - chromeCache.at < 60_000) return chromeCache.value;
  const profiles = chromeProfiles();
  const lastProfile = profiles.find((p) => p.last) ?? profiles[0];
  let value: { email: string; profile: string; extension: boolean } | null = null;
  if (hasKit()) {
    const r = await kit(['chrome']);
    // Lines look like "  example.com (Profile 2)      name@example.com".
    const rows = r.out
      .split('\n')
      .map((l) => /^[ -] (.+?) \(([^)]+)\)\s+(\S+@\S+)\s*$/.exec(l))
      .filter((m): m is RegExpExecArray => !!m)
      .map((m) => ({ profile: m[1], dir: m[2], email: m[3] }));
    const hit = rows.find((x) => x.dir === lastProfile?.dir) ?? (rows.length === 1 ? rows[0] : undefined);
    if (hit) value = { email: hit.email, profile: hit.profile, extension: profiles.find((p) => p.dir === hit.dir)?.extension ?? true };
  }
  if (!value && lastProfile) value = { email: lastProfile.email, profile: lastProfile.name, extension: lastProfile.extension };
  chromeCache = { at: Date.now(), value };
  return value;
}

/** A refused limit of this type ends the whole account's turns. Opus-only, Sonnet-only and overage (extra usage) limits
 * do not: the account still works on its other models and within its 5-hour and weekly windows. */
export const limitIsAccountWide = (type: string | undefined | null) => !type || type === 'five_hour' || type === 'seven_day' || type === 'seven_day_overage_included';

type LimitInfo = { status?: string; resetsAt?: number; rateLimitType?: string; utilization?: number; overageStatus?: string; isUsingOverage?: boolean };
/** A refused limit that really stops the turns: not when extra usage pays for them. Claude Code goes on by itself then
 * (`isUsingOverage`: status rejected and overage allowed), e.g. a company account whose organization pays for usage
 * past the included allowance; marking it limited stopped tasks on an account that works (weekly window at 1 %). */
export const limitStops = (info: LimitInfo) =>
  info.status === 'rejected' && info.isUsingOverage !== true && info.overageStatus !== 'allowed' && info.overageStatus !== 'allowed_warning';

/** A rate_limit_event from a session: keep it as the account's last known usage (the session's account in server mode,
 * else the active one). In server mode an exhausted account is limited until its reset (and auto-switch moves on). */
export function noteRateLimit(info: LimitInfo, account: string | null = null) {
  if (info.status === 'rejected' && !limitStops(info)) return; // extra usage pays: the account goes on
  if (isServer() && info.status === 'rejected' && !limitIsAccountWide(info.rateLimitType)) console.warn(`taskdesk: ${account ?? 'active account'} was refused for a ${info.rateLimitType} limit only; the account stays usable`);
  if (isServer() && mp()) return mpRateLimit(info, account);
  if (isServer() && info.status === 'rejected' && limitIsAccountWide(info.rateLimitType)) serverLimitHit(account, toMs(info.resetsAt));
  const email = isServer() ? (account ?? (() => {
    const { accounts, state } = srv();
    return activeOf(accounts, state)?.id ?? null;
  })()) : activeEmail();
  if (!email) return;
  const key = info.rateLimitType === 'five_hour' ? 'fiveHour' : info.rateLimitType === 'seven_day' ? 'sevenDay' : null;
  if (!key) return;
  const prev = loadCache()[email] ?? { fiveHour: null, sevenDay: null, at: 0 };
  const pct = info.status === 'rejected' ? 100 : typeof info.utilization === 'number' ? (info.utilization <= 1 ? info.utilization * 100 : info.utilization) : prev[key]?.pct;
  if (pct === undefined) return;
  // `at` stays the last real check: an event carries one window only (often without a number), so it must not make
  // the other window look fresh and put off the next check.
  saveUsage(email, { ...prev, [key]: { pct, resetsAt: toMs(info.resetsAt) ?? prev[key]?.resetsAt ?? null }, at: prev.at });
}

const KIT_LINK = path.join(os.homedir(), '.local/bin/taskdesk');
const KIT = fs.existsSync(KIT_LINK) ? KIT_LINK : 'taskdesk';

function kit(args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(KIT, args, { env: cleanEnv(), timeout: 90_000 }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: `${stdout}${stderr}`.trim() });
    });
  });
}

const shellQuote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

/** The interactive command that adds a Claude account (or signs a saved one in again) with taskdesk and makes it the CLI login. */
export function accountLoginCommand(email: string, method: unknown = 'subscription'): string {
  if (isServer()) throw new Error('Sign in on the computer with taskdesk, not on the server.');
  const e = email.trim().toLowerCase();
  if (e && !/^[^\s@'"]+@[^\s@'"]+\.[^\s@'"]{2,}$/.test(e)) throw new Error('Enter the email address of the Claude account.');
  const hint = e ? ` --email ${shellQuote(e)}` : '';
  // Every sign-in runs Claude Code: without it, it could only end in "Login did not finish" (a fresh computer).
  const cli = claudeForSetup();
  if (!cli || !claudeInstalled()) throw new Error('Claude Code is not installed on this computer yet. Install it first (the welcome tour’s AI account step installs it when you pick Claude), then sign in.');
  // The kit's sign-in runs this same Claude Code (TASKDESK_CLAUDE, `claudeCli` in kit/lib/accounts.mjs): also one
  // from nvm, volta, bun or mise that only the PATH lookup found.
  if (method === 'subscription') return `TASKDESK_CLAUDE=${shellQuote(cli)} ${shellQuote(KIT)} account add${hint}`;
  // Console (API billing) and SSO: Claude Code's own sign-in with that flag (`claude auth login --help`), by the
  // installed binary's full path, so it runs also when the terminal's PATH lacks it (just installed by the tour).
  const flag = method === 'console' ? '--console' : method === 'sso' ? '--sso' : null;
  if (!flag) throw new Error('Choose a Claude sign-in method.');
  return `${shellQuote(cli)} auth login ${flag}${hint}`;
}

/** Switches the CLI login (never the desktop app) and, if asked, Claude in Chrome. The person picked the account in the app. */
export async function switchAccount(email: string, chrome: boolean): Promise<{ ok: boolean; message: string }> {
  if (isServer()) return switchServerAccount(email);
  const local = localIndex();
  const e = email.trim().toLowerCase();
  if (local.accounts.some((a) => a.email === e)) {
    if (!readLocalToken(e)) return { ok: false, message: `${e} has no token; add it again.` };
    saveLocalIndex({ ...local, active: e });
    return { ok: true, message: `New chats use ${e}. The terminal keeps its own login.` };
  }
  // Without saved logins of the kit: back to the computer's own Claude login.
  if (local.active && !loadIndex().accounts.length && cliLogin()?.email.toLowerCase() === e) {
    saveLocalIndex({ ...local, active: null });
    return { ok: true, message: `New chats use ${email}.` };
  }
  if (!loadIndex().accounts.some((a) => a.email === email)) return { ok: false, message: 'Unknown account.' };
  const r = await kit(['use', email, '--terminal']);
  if (!r.ok) return { ok: false, message: r.out.split('\n').slice(-3).join(' ') || 'taskdesk use failed.' };
  if (local.active) saveLocalIndex({ ...localIndex(), active: null });
  if (!chrome) return { ok: true, message: `Switched to ${email}.` };
  const c = await kit(['chrome', 'use', email]);
  chromeCache = null;
  return { ok: true, message: c.ok ? `Switched to ${email}, Chrome too.` : `Switched to ${email}. Chrome: ${c.out.split('\n').slice(-2).join(' ')}` };
}

// ---- The Mac's login for another place (places.ts) ----
// Another place runs Claude Code with this Mac's active account: Taskdesk hands it the current access token for
// one session (through stdin, never on disk or in a command line). The refresh token stays in this Keychain.

/** Refresh the live login when less than this is left, so a session on another place does not outlive its token. */
const PLACE_MIN_LEFT = 3 * 3600_000;
let liveRefresh: Promise<string | null> | null = null;

/** The Keychain item of the live login, read and written whole (Claude Code keeps MCP logins in it too). */
export const readLive = () => readItem(LIVE, user());
let liveWrites: Promise<unknown> = Promise.resolve();
/** Read, change and write it, one update after the other: two at once would each write back the other's old copy. */
export function updateLive(change: (item: Record<string, unknown>) => void): Promise<void> {
  const run = liveWrites.then(async () => {
    const item = await readLive();
    if (!item) throw new Error('No Claude Code login on this computer.');
    change(item);
    await writeItem(LIVE, user(), item);
  });
  liveWrites = run.catch(() => {});
  return run;
}

/** A refreshed login that could not be written to the Keychain: kept here, so the new token is not lost. */
let unsaved: Creds | null = null;
let unsavedFrom: string | null = null;

/** An access token of this Mac's active Claude login with at least PLACE_MIN_LEFT to go (null: no usable login). */
export async function placeClaudeToken(): Promise<string | null> {
  if (isServer()) return serverToken();
  const t = localActive();
  if (t) return t.token;
  const fresh = (x?: Creds | null) => !!x?.accessToken && (x.expiresAt ?? 0) - Date.now() > PLACE_MIN_LEFT;
  const valid = (x?: Creds | null) => (x?.accessToken && (x.expiresAt ?? Infinity) > Date.now() + 60_000 ? x.accessToken : null);
  const c = (await readLive())?.claudeAiOauth as Creds | undefined;
  if (unsaved && c?.refreshToken === unsavedFrom && fresh(unsaved)) return unsaved.accessToken!;
  if (!c?.accessToken) return null;
  if (fresh(c) || !c.refreshToken) return valid(c);
  liveRefresh ??= (async () => {
    try {
      // Claude Code here may have refreshed it a moment ago: then use that and do not refresh again.
      const again = (await readLive())?.claudeAiOauth as Creds | undefined;
      if (again?.refreshToken !== c.refreshToken) return fresh(again) ? again!.accessToken! : valid(again);
      const r = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: c.refreshToken, client_id: CLIENT_ID }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!r.ok) return valid(c);
      const t = (await r.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
      if (!t.access_token) return valid(c);
      const next: Creds = { accessToken: t.access_token, refreshToken: t.refresh_token ?? c.refreshToken, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000 };
      // The old refresh token is used up now: the new one must reach the Keychain, else Claude Code here signs out.
      for (let i = 0; i < 3; i++) {
        try {
          await updateLive((item) => {
            const now = (item.claudeAiOauth ?? {}) as Creds;
            if (now.refreshToken !== c.refreshToken) return; // another account or another refresh: keep that one
            item.claudeAiOauth = { ...now, ...next };
          });
          unsaved = null;
          return t.access_token;
        } catch (e) {
          if (i === 2) {
            unsaved = next;
            unsavedFrom = c.refreshToken ?? null;
            console.error(`taskdesk: the refreshed Claude login could not be saved to the Keychain (${(e as Error).message}); it is kept in memory`);
            return t.access_token;
          }
          await new Promise((res) => setTimeout(res, 500));
        }
      }
      return t.access_token;
    } catch {
      return valid(c);
    } finally {
      liveRefresh = null;
    }
  })();
  return liveRefresh;
}

let ghCache: { at: number; token: string | null } | null = null;
/** After a GitHub sign-in or sign-out: new sessions read gh's token again instead of a copy from before. */
export const forgetGhToken = () => void (ghCache = null);
/** The GitHub CLI login of this Mac (null without one). */
export function placeGhToken(): string | null {
  if (ghCache && Date.now() - ghCache.at < 10 * 60_000) return ghCache.token;
  let token: string | null = null;
  try {
    token = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', env: cleanEnv(), timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    token = null;
  }
  ghCache = { at: Date.now(), token };
  return token;
}

// ---- Single computer: Claude accounts added in the app with setup-token ----
// On a Mac (or a Windows or Linux computer) without people.json, the app (also the phone) adds a Claude account the way a
// shared server does: `claude setup-token` runs for it (tokenstore.ts), the person opens the link and pastes the code.
// The long-lived token goes into the Keychain (service LOCAL_TOKENS, one item per email; the kit's file store where
// there is no Keychain), never into the terminal's login: the kit's saved logins stay as they are. When the person
// picks such an account (switchAccount), Taskdesk's sessions get its token as CLAUDE_CODE_OAUTH_TOKEN (claudeLogin);
// picking a saved login of the kit again ends that. The list (no tokens) is <data>/claude-tokens.json.

const LOCAL_TOKENS = 'taskdesk-claude-tokens';
type LocalIndex = { active: string | null; accounts: { email: string; plan: string; addedAt: number }[] };
const localFile = () => path.join(process.env.TASKDESK_DATA ?? path.join(os.homedir(), '.taskdesk'), 'claude-tokens.json');
function localIndex(): LocalIndex {
  if (isServer()) return { active: null, accounts: [] };
  const raw = readJson<Partial<LocalIndex>>(localFile(), {});
  const accounts = Array.isArray(raw.accounts) ? raw.accounts.filter((a) => a && typeof a.email === 'string') : [];
  const active = typeof raw.active === 'string' && accounts.some((a) => a.email === raw.active) ? raw.active : null;
  return { active, accounts };
}
function saveLocalIndex(idx: LocalIndex) {
  fs.mkdirSync(path.dirname(localFile()), { recursive: true });
  fs.writeFileSync(`${localFile()}.tmp`, JSON.stringify(idx, null, 2), { mode: 0o600 });
  fs.renameSync(`${localFile()}.tmp`, localFile());
}
function readLocalToken(email: string): string | null {
  try {
    const t = keychainRead(LOCAL_TOKENS, email)?.trim() ?? '';
    return isClaudeToken(t) ? t : null;
  } catch {
    return null;
  }
}
/** The setup-token account Taskdesk's sessions use now (null: the computer's own Claude login). */
function localActive(): { email: string; plan: string; token: string } | null {
  if (isServer()) return null;
  const idx = localIndex();
  const a = idx.accounts.find((x) => x.email === idx.active);
  const token = a ? readLocalToken(a.email) : null;
  return a && token ? { email: a.email, plan: a.plan, token } : null;
}

/** The list with the setup-token accounts after the saved logins (only one of all is active). */
async function withLocal(base: Account[]): Promise<Account[]> {
  const idx = localIndex();
  if (!idx.accounts.length) return base;
  const cache = loadCache();
  const shown = idx.active ? base.map((a) => ({ ...a, active: false })) : base;
  const out: Account[] = [...shown];
  for (const a of idx.accounts) {
    const token = readLocalToken(a.email);
    const old = cache[a.email];
    // A setup-token token may not be allowed to read the usage: then the numbers come from the sessions' rate-limit events.
    const ask = token && !/^(0|off|false|no)$/i.test(process.env.TASKDESK_ACCOUNT_USAGE ?? '') && (!old || Date.now() - old.at > REFRESH_EVERY);
    const usage = ask ? await fetchUsage(token) : null;
    if (usage) saveUsage(a.email, usage);
    const u = usage ?? old ?? null;
    out.push({ n: out.length + 1, email: a.email, org: '', plan: a.plan, active: a.email === idx.active, expired: !token, usage: u ? resetPassed(u) : null, source: usage ? 'live' : u ? 'cached' : 'none', token: true });
  }
  return out;
}

const LOCAL_EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
const LOCAL_STARTER = 'local';

/**
 * Single computer: adds a Claude account with setup-token, or signs one added that way in again (`account`: its email).
 * A new account is the one new tasks use from then on, as after `taskdesk account add` (switchAccount goes back).
 */
export async function startAddAccountLocal(body: { account?: unknown; email?: unknown; plan?: unknown }): Promise<SetupView> {
  if (isServer()) throw new Error('Not on a server.');
  const again = body.account !== undefined;
  const email = String(again ? body.account : (body.email ?? '')).trim().toLowerCase();
  if (!LOCAL_EMAIL.test(email)) throw new Error('Enter the email address of the Claude account.');
  const known = () => localIndex().accounts.some((a) => a.email === email);
  if (again && !known()) throw new Error('No such account.');
  if (!again) {
    if (known()) throw new Error(`${email} is added already. Sign it in again instead.`);
    if (loadIndex().accounts.some((a) => a.email.toLowerCase() === email)) throw new Error(`${email} is signed in on this computer already. Switch to it instead.`);
  }
  const plan = typeof body.plan === 'string' ? body.plan.trim().slice(0, 40) : '';
  return startSetupToken({
    startedBy: LOCAL_STARTER,
    onToken: (token) => {
      const idx = localIndex();
      if (!again && idx.accounts.some((a) => a.email === email)) throw new Error(`${email} is added already.`);
      const clean = token.trim();
      const sameTok = idx.accounts.find((a) => a.email !== email && readLocalToken(a.email)?.trim() === clean);
      if (sameTok) throw new Error(`This token is already used by ${sameTok.email}.`);
      keychainWrite(LOCAL_TOKENS, email, token);
      if (!again) {
        idx.accounts.push({ email, plan, addedAt: Date.now() });
        idx.active = email;
      }
      saveLocalIndex(idx);
      return email;
    },
  });
}

function localFlow(id: string): SetupView {
  const f = getSetupFlow(id);
  if (!f || f.startedBy !== LOCAL_STARTER) throw new Error('No such sign-in.');
  return f;
}
export const addAccountStatusLocal = (id: string) => localFlow(id);
export const addAccountCodeLocal = (id: string, code: string) => (localFlow(id), submitSetupCode(id, code));
export const addAccountCancelLocal = (id: string) => (localFlow(id), cancelSetupFlow(id));

/**
 * Single computer, the move to a server at the join (routes/joinhandover.ts): the Claude accounts added in the app with
 * setup-token. Their tokens are long-lived and never rotate (a shared server keeps the same kind), so this computer and
 * the server can both use one without signing the other out. The computer's own terminal login (Claude Code's OAuth,
 * whose refresh token rotates) is never among them. Never logged.
 */
export function localTokensForMove(): { email: string; plan: string; token: string }[] {
  if (isServer()) return [];
  const out: { email: string; plan: string; token: string }[] = [];
  for (const a of localIndex().accounts) {
    const token = readLocalToken(a.email);
    if (token) out.push({ email: a.email, plan: a.plan, token });
  }
  return out;
}

/** Single computer: forget a setup-token account and its token. Saved logins of the kit are removed with taskdesk. */
export function removeAccountLocal(email: string) {
  const e = email.trim().toLowerCase();
  const idx = localIndex();
  if (!idx.accounts.some((a) => a.email === e)) throw new Error('Only an account added in the app can be removed here; remove a saved login with taskdesk account rm.');
  keychainDelete(LOCAL_TOKENS, e);
  saveLocalIndex({ active: idx.active === e ? null : idx.active, accounts: idx.accounts.filter((a) => a.email !== e) });
}

// ---- Multiplayer: accounts with owners, a login per person (people.json exists, server mode) ----
// The registry (serveraccounts.ts, <DATA_DIR>/accounts.json) says who owns each account and who may use it; the
// tokens are in the token store (tokenstore.ts). On first start the TASKDESK_ACCOUNT_<LABEL>_TOKEN lines are imported
// into the store; the env stays a fallback until an admin confirms the line is gone. No global active account.

const mp = () => isServer() && isMultiplayer();

/** Refused for this person (the route answers 403). */
export class Forbidden extends Error {}

let reg: Registry | null = null;

const envAccounts = () => parseServerAccounts(process.env);

function registry(): Registry {
  if (reg) return regTidy(reg);
  const r = loadRegistry();
  const { changed, imports } = syncFromEnv(r, envAccounts(), listPeople(), (id) => readToken(id) !== null);
  let dirty = changed;
  for (const i of imports) {
    try {
      writeToken(i.id, i.token);
      const a = r.accounts.find((x) => x.id === i.id);
      if (a) a.importedFromEnv = true;
      dirty = true;
      console.warn(`taskdesk: moved the token of Claude account ${i.id} from the environment into the token store`);
    } catch (e) {
      console.error(`taskdesk: could not move the token of Claude account ${i.id} into the token store (${(e as Error).message}); using the environment`);
    }
  }
  reg = r;
  if (dirty) regSave();
  return regTidy(reg);
}

function regSave() {
  if (!reg) return;
  try {
    saveRegistry(reg);
  } catch (e) {
    console.error(`taskdesk: could not save the account registry (${(e as Error).message})`);
  }
}

/** The token of an account: the store, else (until the admin retired it) its env line. Never logged or returned by the API. */
function tokenOf(a: RegAccount): string | null {
  const stored = readToken(a.id);
  if (stored) return stored;
  if (a.envRetired) return null;
  return envAccounts().find((e) => accountIdOf(e.label) === a.id)?.token || null;
}

/** A token that may read an account's plan (fees.ts `detectPlan`): on a shared server the registry account's own, else
 *  Claude Code's current login while it is valid. Stays in the service; never logged or returned. */
export async function planTokenOf(id: string): Promise<string | null> {
  if (isMultiplayer()) {
    const a = loadRegistry().accounts.find((x) => x.id === id);
    return a ? tokenOf(a) : null;
  }
  const c = (await readItem(LIVE, user()))?.claudeAiOauth as Creds | undefined;
  return c?.accessToken && (c.expiresAt ?? 0) > Date.now() + 60_000 ? c.accessToken : null;
}

/** A person's account order: their own (people/<id>/settings.json), else people.json's. */
export const accountOrderOf = (person: string): string[] => readPersonOrder(person) ?? getPerson(person)?.accountOrder ?? [];

/**
 * The Claude login for a turn of a task. Multiplayer: the task's pinned account when it is usable, else the first
 * usable account of the owner's order that the owner may use; null when there is none. Single-user (person null, or no
 * people.json): today's choice (the active account; on the Mac no env, accountId '').
 */
export async function loginFor(person: string | null, task?: { accountPin?: string | null }): Promise<{ accountId: string; secrets: Record<string, string>; env?: Record<string, string> } | null> {
  if (!mp()) {
    const l = claudeLogin();
    return { accountId: l.account ?? '', secrets: l.env };
  }
  if (!person || !getPerson(person)) return null;
  const r = registry();
  const a = pickForPerson(r, person, accountOrderOf(person), task?.accountPin ?? preferredClaude(person), (id) => {
    const x = r.accounts.find((y) => y.id === id);
    return !!x && !!tokenOf(x);
  });
  if (a?.full) return fullLoginFor(a, person);
  const token = a ? tokenOf(a) : null;
  return a && token ? { accountId: a.id, secrets: { CLAUDE_CODE_OAUTH_TOKEN: token } } : null;
}

/**
 * A full login's turn (claudelogin.ts): its access token, renewed first when it ends soon, and for its owner's own
 * tasks the scopes, so Claude Code loads their claude.ai connectors (CLAUDE_CODE_OAUTH_SCOPES is plain env, not a
 * secret). A renewal Claude refuses for good marks the account rejected (the owner signs it in again); the turn then
 * goes on with their next account.
 */
async function fullLoginFor(a: RegAccount, person: string): Promise<{ accountId: string; secrets: Record<string, string>; env?: Record<string, string> } | null> {
  let token: string | null;
  try {
    token = await freshToken(a.id);
  } catch (e) {
    console.error(`taskdesk: could not renew the full login of account ${a.id} (${(e as Error).message})`);
    if ((e as { grant?: boolean }).grant) {
      mpTokenRejected(a.id, person, true);
      const next = accountFor(person);
      return next ? loginFor(person, { accountPin: next.id }) : null;
    }
    token = tokenOf(a);
  }
  if (!token) return null;
  const scopes = a.owner === person ? scopesOf(a.id) : null;
  return { accountId: a.id, secrets: { CLAUDE_CODE_OAUTH_TOKEN: token }, ...(scopes ? { env: { CLAUDE_CODE_OAUTH_SCOPES: scopes } } : {}) };
}

/**
 * The login for Taskdesk's own small calls that belong to no task (a title, a place). Single-user: the login of today.
 * Multiplayer: the first usable account the company owns or shares with everyone; no person's own account.
 */
export function sharedLogin(): { accountId: string; secrets: Record<string, string> } | null {
  if (!mp()) {
    const l = claudeLogin();
    return { accountId: l.account ?? '', secrets: l.env };
  }
  const r = registry();
  const now = Date.now();
  for (const a of r.accounts) {
    if (a.owner !== COMPANY && !a.sharedWith.includes('*')) continue;
    if (!regUsable(a, now)) continue;
    const token = tokenOf(a);
    if (token) return { accountId: a.id, secrets: { CLAUDE_CODE_OAUTH_TOKEN: token } };
  }
  return null;
}

export function selectedClaude(ctx: Ctx, key: string): string {
  const a = accountByKey(key);
  if (!mayUse(a, me(ctx).id)) throw new Forbidden('This account is unavailable.');
  return a.id;
}

function preferredClaude(person: string): string | undefined {
  const pref = getSettings(person).preferredAccount;
  if (pref?.agent !== 'claude') return;
  const r = registry();
  const picked = pickForPerson(r, person, [], pref.account, (id) => {
    const a = r.accounts.find((x) => x.id === id);
    return !!a && !!tokenOf(a);
  });
  if (picked?.id === pref.account) return pref.account;
  saveSettings({ preferredAccount: null }, person);
}

/** The account loginFor would pick now for this person (no token). */
function accountFor(person: string | null): RegAccount | null {
  if (!person) return null;
  const r = registry();
  return pickForPerson(r, person, accountOrderOf(person), preferredClaude(person), (id) => {
    const x = r.accounts.find((y) => y.id === id);
    return !!x && !!tokenOf(x);
  });
}

/**
 * Room left on the Claude account this person's next task would use, in percent (100 minus its fullest window), or
 * null when no numbers are known. For the subscription order "most room left" (fallback.ts).
 */
export async function claudeRoomFor(person: string | null): Promise<number | null> {
  const room = (u: Usage | null | undefined) => {
    const w = [u?.fiveHour, u?.sevenDay].filter((x): x is Window => !!x && !(x.resetsAt && x.resetsAt <= Date.now()));
    return u && (u.fiveHour || u.sevenDay) ? Math.max(0, 100 - Math.max(0, ...w.map((x) => x.pct))) : null;
  };
  if (isMultiplayer()) return room(accountFor(person)?.usage);
  const list = await listAccounts().catch(() => [] as Account[]);
  return room(list.find((a) => a.active)?.usage);
}

/** Can this person's tasks use some Claude account now? */
export const accountReadyFor = (person: string) => !!accountFor(person);

/**
 * Has this person (null: the one person of a Mac or single-user server) a Claude login at all, also one that waits for
 * its usage limit? False on an install without Claude: then new tasks start on another provider (modelready.ts) and
 * the setup check counts the other providers.
 */
export function claudeConfigured(person: string | null): boolean {
  if (process.env.TASKDESK_DEMO === '1') return true;
  if (!isServer()) return !!(cliLogin() ?? activeAccount());
  // A single-user server: its accounts from the env, or Claude Code's own login file.
  if (!mp()) return srv().accounts.length > 0 || !!readJson<{ claudeAiOauth?: { accessToken?: string } } | null>(CRED_FILE, null)?.claudeAiOauth?.accessToken;
  if (!person) return false;
  return registry().accounts.some((a) => mayUse(a, person) && !a.rejected && !!tokenOf(a));
}

/**
 * Like claudeConfigured, for a card watch (cardwatch.ts): from the account list only, never a token read. A shared
 * server: an account the person may use that Claude has not rejected; a single-user server: its env accounts or Claude
 * Code's login file being there.
 */
export function claudeSignedInQuiet(person: string | null): boolean {
  if (process.env.TASKDESK_DEMO === '1') return true;
  // Names only: Claude Code's login entry in ~/.claude.json, or the active account of the account list; never the
  // Keychain token (activeAccount would read it).
  if (!isServer()) return !!cliLogin() || !!activeEmail();
  if (!mp()) return srv().accounts.length > 0 || fs.existsSync(CRED_FILE);
  return !!person && registry().accounts.some((a) => mayUse(a, person) && !a.rejected);
}

/**
 * Has this person any Claude account at all on a shared server (also one that is limited, broken or rejected)? False
 * on a fresh server before anyone added one: a task then says "no model connected", not "hit its usage limit" (#1336).
 */
export function hasClaudeAccount(person: string | null): boolean {
  if (!mp()) return claudeConfigured(person);
  return !!person && registry().accounts.some((a) => mayUse(a, person));
}

function mpLimitHit(account: string | null, resetsAt: number | null, onlyNew: boolean): null {
  if (!account) return null;
  const r = registry();
  const a = r.accounts.find((x) => x.id === account);
  if (!a || a.rejected || (onlyNew && (a.limited ?? 0) > Date.now())) return null;
  regMarkLimited(r, account, resetsAt);
  regSave();
  console.warn(`taskdesk: account ${account} hit its usage limit until ${fmtTime(a.limited!)}; its people's next turns use their next account`);
  return null;
}

/** Called when Claude rejects an account's login (relogin.ts signs it in again by itself). */
/** `person`: whose task hit it (their Mac and mailboxes do the re-login), null when not known. */
type RejectedHook = (account: { id: string; email: string; owner: string }, person: string | null) => void;
const rejectedHooks: RejectedHook[] = [];
export const onAccountRejected = (fn: RejectedHook) => void rejectedHooks.push(fn);
function rejected(a: { id: string; email: string; owner: string }, person: string | null) {
  for (const fn of rejectedHooks) {
    try {
      fn({ id: a.id, email: a.email, owner: a.owner }, person);
    } catch (e) {
      console.error('taskdesk: account rejected hook:', e);
    }
  }
}

function mpTokenRejected(account: string, person: string | null, confirmed = false): null {
  const r = registry();
  const a = r.accounts.find((x) => x.id === account);
  if (!a || a.rejected) return null;
  if (a.full && !confirmed && !renewInstead(a.id, person)) return null;
  regMarkRejected(r, account);
  regSave();
  rejected(a, person);
  console.error(`taskdesk: Claude rejected the token of account ${account} (sign it in again in the app)`);
  return null;
}

/**
 * Multiplayer: a turn failed because of the account itself (see accountProblem). The account is skipped from now on
 * (with the reason in ⇧A) until a turn on it works or someone checks it again. Returns the names of the account and of
 * the one this person's tasks use next (null when they have none left).
 */
export function accountProblemHit(account: string, problem: { reason: string; auth: boolean }, person: string | null): { from: string; next: string | null } | null {
  if (!mp()) return null;
  const r = registry();
  const was = r.accounts.find((x) => x.id === account);
  const wasRejected = !!was?.rejected;
  // A full login's access token may only have run out (a long session): a renewal settles it without a re-login.
  if (problem.auth && was?.full && !wasRejected && !renewInstead(account, person)) {
    const next = accountFor(person);
    return { from: accountName(was), next: next ? accountName(next) : null };
  }
  const a = regMarkProblem(r, account, problem.reason);
  if (!a) return null;
  if (problem.auth) regMarkRejected(r, account);
  regSave();
  if (problem.auth && !wasRejected) rejected(a, person);
  const next = accountFor(person);
  console.warn(`taskdesk: account ${account} cannot be used (${problem.reason}); ${next ? `its people's next turns use their next account` : 'no other account'}`);
  return { from: accountName(a), next: next ? accountName(next) : null };
}

/**
 * A full login (claudelogin.ts) that Claude refused: its access token may only have run out (a session longer than the
 * token, or a renewal that failed for the network). Renews now in the background: it works, nothing is marked; Claude
 * refuses the refresh token, the account is marked rejected then (with the re-login hook). Returns false when a renewal
 * takes over (the caller marks nothing), true when the account is to be marked now (a renewal of it failed just now).
 */
const renewFailed = new Map<string, number>();
function renewInstead(id: string, person: string | null): boolean {
  if (Date.now() - (renewFailed.get(id) ?? 0) < 60_000) return true;
  void freshToken(id, true).then(
    () => accountWorked(id),
    (e) => {
      renewFailed.set(id, Date.now());
      console.error(`taskdesk: could not renew the full login of account ${id} (${(e as Error).message})`);
      if ((e as { grant?: boolean }).grant) mpTokenRejected(id, person, true);
    },
  );
  return false;
}

/** Multiplayer: a turn on the account worked: a problem noted on it before is over. */
export function accountWorked(account: string | null) {
  if (!mp() || !account) return;
  const r = registry();
  if (!regClearProblem(r, account)) return;
  regSave();
  console.warn(`taskdesk: account ${account} works again`);
}

/** Owner or admin: try an account with a problem again (the next turn that picks it shows whether it works). */
export function checkAccountAgain(ctx: Ctx, key: string) {
  const p = me(ctx);
  const a = accountByKey(key);
  if (!mayManage(a, p, 'token')) throw new Forbidden('Only its owner or an admin can check this account again.');
  regClearProblem(registry(), a.id);
  regSave();
}

function mpRateLimit(info: LimitInfo, account: string | null) {
  if (!account) return;
  if (info.status === 'rejected' && limitIsAccountWide(info.rateLimitType)) mpLimitHit(account, toMs(info.resetsAt), false);
  const a = registry().accounts.find((x) => x.id === account);
  const key = info.rateLimitType === 'five_hour' ? 'fiveHour' : info.rateLimitType === 'seven_day' ? 'sevenDay' : null;
  if (!a || !key) return;
  const prev = a.usage ?? { fiveHour: null, sevenDay: null, at: 0 };
  const pct = info.status === 'rejected' ? 100 : typeof info.utilization === 'number' ? (info.utilization <= 1 ? info.utilization * 100 : info.utilization) : prev[key]?.pct;
  if (pct === undefined) return;
  // A 5-hour event means the account does have a 5-hour limit after all.
  const { noFiveHour, ...rest } = prev;
  const keepNo = noFiveHour && key !== 'fiveHour' ? { noFiveHour } : {};
  // `at` stays the last real check (usage endpoint or probe): the event has one window only, often without a number,
  // so it must not make the account look checked; otherwise the account in use is never checked again and its other
  // window (the weekly one, mostly) stays at an old number.
  a.usage = { ...rest, ...keepNo, [key]: { pct, resetsAt: toMs(info.resetsAt) ?? prev[key]?.resetsAt ?? null }, at: prev.at, from: 'turn' };
  regSave();
}

/** One account as the app sees it: the usual fields plus owner, sharing and the tasks on it. Never a token. */
export type AccountView = Account & {
  id: string;
  label: string;
  /** What the app shows: the email address once known, else the label. */
  name: string;
  owner: string;
  sharedWith: string[];
  /** This person's tasks may use it. */
  mayUse: boolean;
  /** What decides whether tasks use it: ok, limited (until limitedUntil), capped (past its usage cap until cappedUntil),
   * problem, rejected token, no token. */
  state: AccountState;
  /** Its usage cap per window (%), null: none. */
  cap: UsageCap | null;
  /** Past its cap: which window and until when (ms; null: not known); null when not. */
  capped: { window: 'fiveHour' | 'sevenDay'; until: number | null } | null;
  /** When its numbers (or its problem) were last checked (ms), and where the numbers came from. */
  checkedAt: number | null;
  usageFrom: UsageFrom | null;
  /** Why it is skipped (what Claude said, e.g. the organization turned Claude Code off), and since when (ms). */
  problem: string | null;
  problemAt: number | null;
  /** Its place in this person's order (0 = tried first), null when their tasks do not try it. */
  rank: number | null;
  hasToken: boolean;
  importedFromEnv: boolean;
  /** A full login of its owner: their tasks get their claude.ai connectors (claudelogin.ts). */
  connectors: boolean;
  tasks: { id: string; title: string; owner: string | null }[];
};

/** When an account was last checked without an answer (network, 5xx): not again for a while. */
const mpUsageFailed = new Map<string, number>();
/** Checks running now, so two viewers at once do not check twice. */
const mpChecking = new Map<string, Promise<CheckResult>>();
const PROBE_URL = 'https://api.anthropic.com/v1/messages';
const PROBE_MODEL = process.env.TASKDESK_PROBE_MODEL || 'claude-haiku-4-5';

/** One request of one output token with the account's token: its rate-limit headers, or why Claude refuses it. Never logs the token. */
async function probeAccount(token: string): Promise<CheckResult> {
  try {
    const r = await fetch(PROBE_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'anthropic-version': '2023-06-01', 'anthropic-beta': 'oauth-2025-04-20', 'content-type': 'application/json' },
      body: JSON.stringify({ model: PROBE_MODEL, max_tokens: 1, system: "You are Claude Code, Anthropic's official CLI for Claude.", messages: [{ role: 'user', content: 'hi' }] }),
      signal: AbortSignal.timeout(15_000),
    });
    return checkResult(r.status, (k) => r.headers.get(k), await r.text().catch(() => ''));
  } catch {
    return { kind: 'unknown' };
  }
}

/** Is it time to check this account? Fresh numbers are kept for a while; an account with a problem, a failed check or a
 * bad token is checked less often. */
function dueForCheck(a: RegAccount, now: number): boolean {
  if (!tokenOf(a)) return false;
  if (now - (mpUsageFailed.get(a.id) ?? 0) < 30 * 60_000) return false;
  const last = Math.max(a.usage?.at ?? 0, a.problem?.at ?? 0);
  return now - last >= (a.problem || a.rejected ? 30 * 60_000 : SRV_USAGE_EVERY);
}

/** Checks an account now: the usage endpoint first (free; only tokens with the profile scope), else a probe. */
async function checkAccount(a: RegAccount): Promise<CheckResult> {
  const running = mpChecking.get(a.id);
  if (running) return running;
  const p = (async (): Promise<CheckResult> => {
    if (a.full) {
      const ended = await freshToken(a.id).then(() => null, (e: Error & { grant?: boolean }) => (e.grant ? e.message : null));
      if (ended) return { kind: 'problem', auth: true, reason: `The claude.ai login has ended (${ended}). Sign it in again.` };
    }
    const token = tokenOf(a);
    if (!token) return { kind: 'unknown' };
    if (!a.problem && !a.rejected && !((a.limited ?? 0) > Date.now())) {
      const u = await fetchUsage(token);
      if (u) return { kind: 'ok', usage: { ...u, from: 'usage' } };
    }
    return probeAccount(token);
  })().finally(() => mpChecking.delete(a.id));
  mpChecking.set(a.id, p);
  return p;
}

/** Checks the accounts that are due (all of them with `force`) and saves what changed. */
async function checkAccounts(r: Registry, force = false): Promise<Set<string>> {
  const now = Date.now();
  const checked = new Set<string>();
  const snap = [...r.accounts];
  const results = await Promise.all(snap.map((a) => (force ? !!tokenOf(a) : dueForCheck(a, now)) ? checkAccount(a) : null));
  const live = new Set(registry().accounts);
  let changed = false;
  snap.forEach((a, i) => {
    const res = results[i];
    if (!res || !live.has(a)) return;
    if (res.kind === 'unknown') return void mpUsageFailed.set(a.id, now);
    mpUsageFailed.delete(a.id);
    const had = !!a.problem;
    if (applyCheck(a, res, Date.now())) changed = true;
    checked.add(a.id);
    if (res.kind === 'problem' && !had) console.warn(`taskdesk: account ${a.id} cannot be used (${res.reason})`);
    if (res.kind !== 'problem' && had) console.warn(`taskdesk: account ${a.id} works again`);
  });
  if (changed) regSave();
  return checked;
}

/** The state an account is in, for the app: what decides whether tasks use it. */
export type AccountState = 'ok' | 'limited' | 'capped' | 'problem' | 'rejected' | 'no-token';
const stateOf = (a: RegAccount, hasToken: boolean, now = Date.now()): AccountState =>
  !hasToken ? 'no-token' : a.rejected ? 'rejected' : a.problem ? 'problem' : (a.limited ?? 0) > now ? 'limited' : overCap(a, now) ? 'capped' : 'ok';

export async function listAccountsFor(ctx: Ctx, opts: { refresh?: boolean } = {}): Promise<AccountView[]> {
  const r = registry();
  const person = ctx.person;
  const askUsage = !/^(0|off|false|no)$/i.test(process.env.TASKDESK_ACCOUNT_USAGE ?? '');
  const checked = askUsage ? await checkAccounts(r, opts.refresh) : new Set<string>();
  const active = accountFor(person);
  // Only the tasks the asker may read: someone else's Inbox conversation or WhatsApp chat is its owner's alone, and its
  // title (a mail's subject) must not show here either (`can` in authz.ts, as `tasksFor` does for the list).
  const working = listTasks().filter((t) => t.status === 'working' && t.account && can(ctx, t, 'read'));
  const order = person ? orderFor(r, person, accountOrderOf(person)).map((a) => a.id) : [];
  const hasTok = r.accounts.map((a) => !!tokenOf(a));
  return r.accounts.map((a, i) => {
    const shown = a.usage ?? null;
    return {
      n: i + 1,
      id: a.id,
      label: a.label,
      name: accountName(a),
      email: a.email,
      org: a.org,
      plan: a.plan,
      active: a.id === active?.id,
      expired: !!a.rejected,
      usage: shown ? shownUsage(resetPassed(shown), a.plan) : null,
      source: checked.has(a.id) ? 'live' : shown ? 'cached' : 'none',
      usageFrom: shown?.from ?? null,
      checkedAt: Math.max(shown?.at ?? 0, a.problem?.at ?? 0) || null,
      state: stateOf(a, hasTok[i]),
      limitedUntil: (a.limited ?? 0) > Date.now() ? a.limited! : null,
      cap: a.cap ?? null,
      capped: (() => {
        const o = overCap(a);
        return o ? { window: o.window, until: o.resetsAt } : null;
      })(),
      owner: a.owner,
      sharedWith: [...a.sharedWith],
      mayUse: !!person && mayUse(a, person),
      problem: a.problem?.reason ?? null,
      problemAt: a.problem?.at ?? null,
      rank: order.includes(a.id) ? order.indexOf(a.id) : null,
      hasToken: hasTok[i],
      importedFromEnv: !!a.importedFromEnv,
      connectors: !!a.full,
      tasks: working.filter((t) => t.account === a.id).map((t) => ({ id: t.id, title: t.title, owner: t.owner ?? null })),
    };
  });
}

/** The account this person's new tasks use now (for the footer). */
export function accountOf(ctx: Ctx): { email: string; org: string; plan: string } | null {
  const a = accountFor(ctx.person);
  return a ? { email: a.email, org: a.org || a.label.toLowerCase(), plan: a.plan } : null;
}

/** The person behind a request that changes accounts: the person, or their own task's agent (not the system). */
function me(ctx: Ctx): Person {
  const p = actingPerson(ctx);
  if (!p) throw new Forbidden('Only a signed-in person can change Claude accounts.');
  return p;
}

function accountByKey(key: string): RegAccount {
  const a = findAccount(registry(), key);
  if (!a) throw new Error('Unknown account.');
  return a;
}

const validOwner = (o: string) => o === COMPANY || !!getPerson(o);

/** Admin: who owns an account and who else may use it ('*' = everyone). */
export function setAccountSharing(ctx: Ctx, key: string, change: { owner?: unknown; sharedWith?: unknown }): AccountView['sharedWith'] {
  const p = me(ctx);
  const a = accountByKey(key);
  if (!mayManage(a, p, 'sharing')) throw new Forbidden('Only an admin can change who owns or shares an account.');
  if (a.full) throw new Error('This account brings its owner\'s claude.ai connectors, so it stays theirs alone. Add the account without connectors to share it.');
  if (change.owner !== undefined) {
    const o = String(change.owner).toLowerCase();
    if (!validOwner(o)) throw new Error(`No person "${o}".`);
    a.owner = o;
    if (o === COMPANY && change.sharedWith === undefined && a.sharedWith.length === 0) a.sharedWith = ['*'];
  }
  if (change.sharedWith !== undefined) {
    if (!Array.isArray(change.sharedWith)) throw new Error('sharedWith is a list of person ids (or "*").');
    const list = [...new Set(change.sharedWith.map((s) => String(s).toLowerCase()))];
    const bad = list.find((s) => s !== '*' && !getPerson(s));
    if (bad) throw new Error(`No person "${bad}".`);
    a.sharedWith = list;
  }
  a.sharedWith = a.sharedWith.filter((s) => s !== a.owner);
  regSave();
  return a.sharedWith;
}

/** Owner or admin: the account's usage cap per window (%; empty = none). Tasks stop using it there and move on to the
 * next account; with every account past its cap they wait until a window resets. Returns the cap saved. */
export function setAccountCap(ctx: Ctx, key: string, change: unknown): UsageCap | null {
  const p = me(ctx);
  const a = accountByKey(key);
  if (!mayManage(a, p, 'token')) throw new Forbidden('Only its owner or an admin can set the usage cap of this account.');
  a.cap = normalizeCap(change);
  regSave();
  const o = overCap(a);
  console.warn(`taskdesk: usage cap of account ${a.id}: ${a.cap ? `5 h ${a.cap.fiveHour ?? '-'} %, week ${a.cap.sevenDay ?? '-'} %` : 'none'}${o ? ' (past it now)' : ''}`);
  return a.cap;
}

/** Multiplayer: keeps the usage of accounts with a cap fresh (the check that is due, at most every few minutes), so
 * tasks leave an account near its cap and come back after its reset without anyone opening ⇧A. Never waits. */
export function checkCappedAccounts() {
  if (!mp() || /^(0|off|false|no)$/i.test(process.env.TASKDESK_ACCOUNT_USAGE ?? '')) return;
  const r = registry();
  if (!r.accounts.some((a) => a.cap)) return;
  void checkAccounts({ ...r, accounts: r.accounts.filter((a) => a.cap) }).catch((e) => console.error('taskdesk: usage check of capped accounts:', e));
}

/** A person's own order of the accounts their tasks use (only accounts they may use). */
export function setAccountOrder(ctx: Ctx, order: unknown): string[] {
  const p = me(ctx);
  if (!Array.isArray(order)) throw new Error('order is a list of accounts.');
  const ids: string[] = [];
  for (const k of order) {
    const a = accountByKey(String(k));
    if (!mayUse(a, p.id)) throw new Forbidden(`You may not use ${accountName(a)}.`);
    if (!ids.includes(a.id)) ids.push(a.id);
  }
  writePersonOrder(p.id, ids);
  return ids;
}

/** "Switch" in multiplayer: this account goes first in the person's order (other people are not affected). */
export function useAccountFirst(ctx: Ctx, key: string): { ok: boolean; message: string } {
  const p = me(ctx);
  const a = accountByKey(key);
  if (!mayUse(a, p.id)) throw new Forbidden(`You may not use ${accountName(a)}.`);
  const rest = orderFor(registry(), p.id, accountOrderOf(p.id)).map((x) => x.id).filter((id) => id !== a.id);
  writePersonOrder(p.id, [a.id, ...rest]);
  const note =
    (a.limited ?? 0) > Date.now() ? ` It is limited until ${fmtTime(a.limited!)}.` : a.rejected ? ' Claude rejected its token: sign it in again.' : a.problem ? ` It is skipped: ${a.problem.reason}` : '';
  return { ok: true, message: `Your new chats use ${a.email}.${note}` };
}

/** Admin: the env line of an imported token is removed; the store alone holds it from now on. */
export function confirmEnvRemoved(ctx: Ctx, key: string) {
  const p = me(ctx);
  const a = accountByKey(key);
  if (!p.admin) throw new Forbidden('Only an admin can do this.');
  if (!readToken(a.id)) throw new Error('The token store has no token for this account yet; keep the env line.');
  a.importedFromEnv = false;
  a.envRetired = true;
  regSave();
}

/** Admin or owner: forget an account and its token. */
export function removeAccountMp(ctx: Ctx, key: string) {
  const p = me(ctx);
  const a = accountByKey(key);
  if (!mayManage(a, p, 'token')) throw new Forbidden('Only its owner or an admin can remove an account.');
  deleteToken(a.id);
  deleteFullLogin(a.id);
  const r = registry();
  r.accounts = r.accounts.filter((x) => x.id !== a.id);
  // Its token line may still be in the service env: it is never imported again (adding the account again undoes this).
  if (envAccounts().some((e) => accountIdOf(e.label) === a.id)) r.removed = [...new Set([...(r.removed ?? []), a.id])];
  regSave();
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Adds a Claude account, or signs an existing one in again (`account`): runs `claude setup-token` for the app (the
 * person opens the link and pastes the code), the token goes straight into the store. Accounts have no name: the app
 * shows the email address, and the id and env label are derived from it. A new account belongs to the company and
 * everyone may use it (an admin may give it to someone and share it differently).
 */
/** `own` (Taskdesk's own callers only, never from a request body): the account becomes the person's own, shared with
 *  nobody (the sign-in after the move from their computer: their private subscription, movedsignin.ts). */
export async function startAddAccount(ctx: Ctx, body: { account?: unknown; email?: unknown; plan?: unknown; owner?: unknown; sharedWith?: unknown; connectors?: unknown }, opts: { own?: boolean } = {}): Promise<SetupView> {
  const p = me(ctx);
  if (!mp()) throw new Error('Adding accounts here works on a shared server only.');
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  if (body.connectors === true || (body.account !== undefined && accountByKey(String(body.account)).full)) return startConnectorsLogin(p, body);
  if (body.account !== undefined) {
    const a = accountByKey(String(body.account));
    if (!mayManage(a, p, 'token')) throw new Forbidden('Only its owner or an admin can sign this account in again.');
    const id = a.id;
    return startSetupToken({
      startedBy: p.id,
      onToken: (token) => {
        const clean = token.trim();
        const sameTok = registry().accounts.find((y) => y.id !== id && tokenOf(y)?.trim() === clean);
        if (sameTok) throw new Error(`This token is already used by ${sameTok.email}.`);
        writeToken(id, token);
        const x = registry().accounts.find((y) => y.id === id);
        if (x) {
          x.rejected = null;
          x.problem = null;
          x.limited = null;
        }
        regSave();
        return id;
      },
    });
  }
  const email = str(body.email).toLowerCase();
  if (!EMAIL.test(email)) throw new Error('Enter the email address of the Claude account.');
  const id = accountIdOf(email);
  const label = id.toUpperCase().replace(/-/g, '_');
  const known = (r: ReturnType<typeof registry>) => r.accounts.find((a) => a.id === id || a.email.toLowerCase() === email);
  if (known(registry())) throw new Error(`${email} is added already. Sign it in again instead.`);
  let owner = COMPANY;
  let sharedWith: string[] = ['*'];
  if (opts.own) {
    owner = p.id;
    sharedWith = [];
  } else if (body.owner !== undefined || body.sharedWith !== undefined) {
    if (!p.admin) throw new Forbidden('Only an admin can add an account for someone else or share it.');
    const o = str(body.owner).toLowerCase() || COMPANY;
    if (!validOwner(o)) throw new Error(`No person "${o}".`);
    owner = o;
    sharedWith = Array.isArray(body.sharedWith) ? [...new Set(body.sharedWith.map((s) => String(s).toLowerCase()))] : owner === COMPANY ? ['*'] : [];
    const bad = sharedWith.find((s) => s !== '*' && !getPerson(s));
    if (bad) throw new Error(`No person "${bad}".`);
  }
  const plan = str(body.plan);
  return startSetupToken({
    startedBy: p.id,
    onToken: (token) => {
      const r = registry();
      if (known(r)) throw new Error(`${email} is added already.`);
      const clean = token.trim();
      const sameTok = r.accounts.find((a) => tokenOf(a)?.trim() === clean);
      if (sameTok) throw new Error(`This token is already used by ${sameTok.email}.`);
      writeToken(id, token);
      r.accounts.push({ id, label, email, plan, org: '', owner, sharedWith: sharedWith.filter((s) => s !== owner) });
      if (r.removed?.includes(id)) r.removed = r.removed.filter((x) => x !== id);
      regSave();
      return id;
    },
  });
}

/**
 * "Use my claude.ai connectors": a full Claude login (claudelogin.ts) of the person's own account, theirs alone. Their
 * account that is here already as their own and shared with nobody becomes the full login; an account of the company
 * or a shared one stays as it is and the full login is an account of its own next to it (`<id>-connectors`), so the
 * others keep theirs. Either way it goes first in the person's order. Signing a full account in again runs it too.
 */
function startConnectorsLogin(p: Person, body: { account?: unknown; email?: unknown; plan?: unknown }): SetupView {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  let id: string;
  let email: string;
  let make: RegAccount | null = null;
  if (body.account !== undefined) {
    const a = accountByKey(String(body.account));
    if (a.owner !== p.id) throw new Forbidden('Only its owner can sign this account in: it brings their claude.ai connectors.');
    if (!a.full && a.sharedWith.length) throw new Error('This account is shared, so it cannot bring your claude.ai connectors. Add it again with "Bring my claude.ai connectors" on: that makes an account for you alone next to it.');
    id = a.id;
    email = a.email.toLowerCase();
    if (!EMAIL.test(email)) throw new Error('This account has no email address here. Add it again with its email.');
  } else {
    email = str(body.email).toLowerCase();
    if (!EMAIL.test(email)) throw new Error('Enter the email address of your Claude account.');
    const base = accountIdOf(email);
    const r = registry();
    const mine = r.accounts.find((a) => a.email.toLowerCase() === email && a.owner === p.id && (a.full || !a.sharedWith.length));
    if (mine?.full) throw new Error(`${email} brings your connectors already. Sign it in again instead.`);
    if (mine) id = mine.id;
    else {
      id = r.accounts.some((a) => a.id === base) ? `${base}-connectors`.slice(0, 63) : base;
      if (r.accounts.some((a) => a.id === id)) throw new Error(`${email} is added already. Sign it in again instead.`);
      make = { id, label: id.toUpperCase().replace(/-/g, '_'), email, plan: str(body.plan), org: '', owner: p.id, sharedWith: [], full: true };
    }
  }
  return startFullLogin({
    startedBy: p.id,
    email,
    onLogin: (access, login) => {
      const r = registry();
      let a = r.accounts.find((x) => x.id === id);
      // Things may have changed during the sign-in: never take over an account that is no longer this person's own.
      if (make && a) throw new Error(`${email} was added meanwhile. Start again.`);
      if (a && !(a.owner === p.id && (a.full || !a.sharedWith.length))) throw new Error('This account is no longer yours alone. Start again.');
      if (!a) {
        if (!make) throw new Error('The account is gone. Start again.');
        r.accounts.push(make);
        a = make;
      }
      if (r.removed?.includes(id)) r.removed = r.removed.filter((x) => x !== id);
      writeFullLogin(id, access, login);
      a.full = true;
      a.owner = p.id;
      a.sharedWith = [];
      a.rejected = null;
      a.problem = null;
      a.limited = null;
      regSave();
      writePersonOrder(p.id, [id, ...accountOrderOf(p.id).filter((x) => x !== id)]);
      return id;
    },
  });
}

/**
 * The move from the person's computer (routes/joinhandover.ts): a setup-token account the computer had becomes the
 * person's own account here (owner the person, shared with nobody; they can share it in ⇧A). An account this server
 * has already stays as it is. Returns what happened; never the token.
 */
let profileFetch: typeof fetch = (...a) => fetch(...a);
/** For tests: no request to Anthropic. */
export const _setProfileFetch = (f: typeof fetch | null) => void (profileFetch = f ?? ((...a) => fetch(...a)));

/** The account email Anthropic names for `token` (its OAuth profile); null when the token may not read it (setup-tokens
 *  usually may not) or Anthropic does not answer. Never logs the token. */
async function tokenEmail(token: string): Promise<string | null> {
  try {
    const r = await profileFetch('https://api.anthropic.com/api/oauth/profile', { headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20' }, signal: AbortSignal.timeout(5_000) });
    if (!r.ok) return null;
    const e = ((await r.json()) as { account?: { email?: unknown } })?.account?.email;
    return typeof e === 'string' && e ? e.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * A setup-token account the person had on their computer (the move, routes/joinhandover.ts): the person's own here,
 * shared with nobody. The email comes from the computer; when Anthropic names the token's account (its profile), it
 * must be that one ('mismatch' otherwise). An account the registry has already is never replaced ('known').
 */
export async function adoptMovedAccount(personId: string, a: { email: string; plan?: string; token: string }): Promise<'added' | 'known' | 'invalid' | 'mismatch'> {
  if (!mp() || !getPerson(personId)) return 'invalid';
  const email = String(a.email ?? '').trim().toLowerCase();
  if (!EMAIL.test(email) || !isClaudeToken(String(a.token ?? '').trim())) return 'invalid';
  const id = accountIdOf(email);
  if (registry().accounts.some((x) => x.id === id || x.email.toLowerCase() === email)) return 'known';
  const named = await tokenEmail(a.token.trim());
  if (named && named !== email) return 'mismatch';
  const r = registry();
  if (r.accounts.some((x) => x.id === id || x.email.toLowerCase() === email || tokenOf(x)?.trim() === a.token.trim())) return 'known';
  writeToken(id, a.token.trim());
  r.accounts.push({ id, label: id.toUpperCase().replace(/-/g, '_'), email, plan: String(a.plan ?? '').slice(0, 40), org: '', owner: personId, sharedWith: [] });
  if (r.removed?.includes(id)) r.removed = r.removed.filter((x) => x !== id);
  regSave();
  return 'added';
}

/**
 * "Use Claude from <computer>" (claudefromcomputer.ts): the long-lived setup-token token the person's computer made for
 * this server becomes their own account here, as a moved one does (`adoptMovedAccount`). Their own account that is here
 * already gets the new token (signed in again). An account of someone else or of the company stays as it is: then
 * this fails with why. Returns the account's email; never the token.
 */
export async function adoptComputerAccount(personId: string, a: { email: string | null; token: string }): Promise<string> {
  if (!mp() || !getPerson(personId)) throw new Error('This works on a shared server only.');
  const token = String(a.token ?? '').trim();
  if (!isClaudeToken(token)) throw new Error('That is not a Claude key.');
  const email = String(a.email ?? '').trim().toLowerCase() || (await tokenEmail(token)) || '';
  if (!EMAIL.test(email)) throw new Error('Could not tell which Claude account this is. Sign in with Claude here instead.');
  const id = accountIdOf(email);
  const had = registry().accounts.find((x) => x.id === id || x.email.toLowerCase() === email);
  if (had) {
    if (had.owner !== personId) throw new Error(`${email} is on this server already as someone else's or the company's account. Ask an admin to share it with you.`);
    // A setup-token replaces a full login (claudelogin.ts): the claude.ai connectors go with it.
    if (had.full) {
      deleteFullLogin(had.id);
      had.full = false;
    }
    writeToken(had.id, token);
    had.rejected = null;
    had.problem = null;
    had.limited = null;
    regSave();
    return email;
  }
  const r = await adoptMovedAccount(personId, { email, token });
  if (r === 'mismatch') throw new Error(`The key is for another Claude account than ${email}. Authorize with ${email} in the browser on your computer.`);
  if (r !== 'added' && r !== 'known') throw new Error('This server could not keep the key.');
  return email;
}

function myFlow(ctx: Ctx, id: string): SetupView {
  const p = me(ctx);
  const f = getSetupFlow(id) ?? getFullFlow(id);
  // A full login's flow is its owner's alone (it ends in their connectors); an admin may follow setup-token flows.
  if (!f || (f.startedBy !== p.id && (!p.admin || isFullFlow(id)))) throw new Error('No such sign-in.');
  return f;
}
export const addAccountStatus = (ctx: Ctx, id: string) => myFlow(ctx, id);
export const addAccountCode = (ctx: Ctx, id: string, code: string) => (myFlow(ctx, id), submitSetupCode(id, code));
/** The code of either sign-in: setup-token's (answers at once) or a full login's (answers once the code is checked). */
export const addAccountCodeAny = async (ctx: Ctx, id: string, code: string) => (myFlow(ctx, id), isFullFlow(id) ? await submitFullCode(id, code) : submitSetupCode(id, code));
export const addAccountCancel = (ctx: Ctx, id: string) => (myFlow(ctx, id), isFullFlow(id) ? cancelFullFlow(id) : cancelSetupFlow(id));

/** For tests: forget the registry read from disk. */
export const _resetRegistry = () => void (reg = null);

/** An account of the registry by id, label or email (multiplayer), for relogin.ts. */
export function accountByKeyMp(key: string): RegAccount | null {
  return mp() ? (findAccount(registry(), key) ?? null) : null;
}

/** Owner or admin: sign an account in again by itself now (relogin.ts), also when a run started a short while ago. */
export function reloginNow(ctx: Ctx, key: string): string {
  const p = me(ctx);
  const a = accountByKey(key);
  if (!mayManage(a, p, 'token')) throw new Forbidden('Only its owner or an admin can sign this account in again.');
  const id = reloginStarter?.({ id: a.id, email: a.email, owner: a.owner }, p.id, true) ?? null;
  if (!id) throw new Error('Automatic re-login is off here (TASKDESK_RELOGIN=off, or not a shared server).');
  return id;
}
let reloginStarter: ((a: { id: string; email: string; owner: string }, person: string | null, force: boolean) => string | null) | null = null;
/** index.ts: how to start a re-login run (relogin.ts), kept out of this module's imports. */
export const setReloginStarter = (fn: typeof reloginStarter) => void (reloginStarter = fn);

