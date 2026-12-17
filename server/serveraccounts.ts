// Server mode: several Claude accounts, each a long-lived token from `claude setup-token`, and the choice between them.
// The tokens come from the service's environment (/etc/taskdesk/env, root only; systemd hands them to the service):
//   TASKDESK_ACCOUNT_<LABEL>_TOKEN=...   one per account (LABEL: letters, digits, _; any case, WORK = work)
//   TASKDESK_ACCOUNT_<LABEL>_EMAIL=...   optional, what the app shows (else the label)
//   TASKDESK_ACCOUNT_<LABEL>_PLAN=...    optional (Max, Team, ...)
//   TASKDESK_ACCOUNT_<LABEL>_ORG=...     optional
//   TASKDESK_ACCOUNTS=a,b,c              optional order (else alphabetical by label); commas or spaces, any case
//   TASKDESK_ACCOUNT_AUTOSWITCH=off      turn off the switch at a usage limit (on by default)
// Without any TASKDESK_ACCOUNT_*_TOKEN the single CLAUDE_CODE_OAUTH_TOKEN is the one account (as before).
// New sessions use the active account. When a session reports that the active account hit its usage limit, the
// account is limited until its reset and the next account that is not limited becomes active; running sessions stay
// where they are. Token values never leave this file's callers: not in logs, not in responses, not in the state file.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setAside } from './setaside.ts';

export type ServerAccount = { label: string; id: string; email: string; org: string; plan: string; token: string };
/** What survives a restart (no tokens): the active account, limits until their reset, rejected tokens (account id to SHA-256 hash of the rejected token). */
export type ServerState = { active: string | null; limited: Record<string, number>; rejected: Record<string, string> };

const tokenHash = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');

const TOKEN_KEY = /^TASKDESK_ACCOUNT_([A-Z0-9][A-Z0-9_]*?)_TOKEN$/i;
/** A limit without a reset time: try the account again after this long. */
export const UNKNOWN_RESET_MS = 60 * 60_000;

/** The accounts in the environment, in order. Falls back to CLAUDE_CODE_OAUTH_TOKEN as one account "default". */
export function parseServerAccounts(env: NodeJS.ProcessEnv = process.env): ServerAccount[] {
  // Keys in any case: TASKDESK_ACCOUNT_work_TOKEN is the account WORK.
  const vars = new Map<string, string>();
  for (const [k, v] of Object.entries(env)) {
    const up = k.toUpperCase();
    if (up.startsWith('TASKDESK_ACCOUNT_') && v?.trim() && !vars.has(up)) vars.set(up, v);
  }
  const labels: string[] = [];
  for (const k of vars.keys()) {
    const m = TOKEN_KEY.exec(k);
    if (m && !labels.includes(m[1])) labels.push(m[1]);
  }
  if (labels.length === 0) {
    const t = env.CLAUDE_CODE_OAUTH_TOKEN?.trim();
    return t ? [{ label: 'DEFAULT', id: 'server token', email: 'server token', org: '', plan: '', token: t }] : [];
  }
  const order = (env.TASKDESK_ACCOUNTS ?? '')
    .split(/[\s,]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  const rank = (l: string) => (order.includes(l) ? order.indexOf(l) : order.length);
  labels.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const seen = new Set<string>();
  const out: ServerAccount[] = [];
  for (const label of labels) {
    const get = (f: string) => vars.get(`TASKDESK_ACCOUNT_${label}_${f}`)?.trim() ?? '';
    const email = get('EMAIL');
    let id = (email || label.toLowerCase()).toLowerCase();
    if (seen.has(id)) id = label.toLowerCase();
    seen.add(id);
    out.push({ label, id, email: email || label.toLowerCase(), org: get('ORG'), plan: get('PLAN'), token: get('TOKEN') });
  }
  return out;
}

export const autoSwitchOn = (env: NodeJS.ProcessEnv = process.env) => !/^(0|off|false|no)$/i.test(env.TASKDESK_ACCOUNT_AUTOSWITCH?.trim() ?? '');

const emptyState = (): ServerState => ({ active: null, limited: {}, rejected: {} });

/** Limited now? (A limit whose reset passed is over.) */
export const isLimited = (s: ServerState, id: string, now = Date.now()) => (s.limited[id] ?? 0) > now;
const usable = (s: ServerState, id: string, now: number) => !isLimited(s, id, now) && !s.rejected[id];

/** The active account: the saved one if it still exists, else the first one. */
export function activeOf(accounts: ServerAccount[], s: ServerState): ServerAccount | null {
  return accounts.find((a) => a.id === s.active) ?? accounts[0] ?? null;
}

/** The next usable account after `fromId`, in order and round, or null when every other one is limited or rejected. */
export function nextUsable(accounts: ServerAccount[], s: ServerState, fromId: string, now = Date.now()): ServerAccount | null {
  const i = accounts.findIndex((a) => a.id === fromId);
  for (let k = 1; k <= accounts.length; k++) {
    const a = accounts[(Math.max(i, 0) + k) % accounts.length];
    if (a.id !== fromId && usable(s, a.id, now)) return a;
  }
  return null;
}

/** The account for a new session. With auto-switch, a limited or rejected active account hands over to the next usable one
 * (the state changes; the caller saves it). When none is usable the active one stays. */
export function pickFor(accounts: ServerAccount[], s: ServerState, auto: boolean, now = Date.now()): ServerAccount | null {
  const cur = activeOf(accounts, s);
  if (!cur) return null;
  if (auto && !usable(s, cur.id, now)) {
    const next = nextUsable(accounts, s, cur.id, now);
    if (next) {
      s.active = next.id;
      return next;
    }
  }
  s.active = cur.id;
  return cur;
}

/** An account hit its usage limit (until `resetsAt`, ms). Returns the account new sessions use from now on, when that
 * changed because of this limit (auto-switch on, the limited one was active, another is usable). */
export function markLimited(accounts: ServerAccount[], s: ServerState, id: string, resetsAt: number | null, auto: boolean, now = Date.now()): ServerAccount | null {
  if (!accounts.some((a) => a.id === id)) return null;
  s.limited[id] = Math.max(s.limited[id] ?? 0, resetsAt && resetsAt > now ? resetsAt : now + UNKNOWN_RESET_MS);
  const cur = activeOf(accounts, s);
  if (!auto || cur?.id !== id) return null;
  const next = nextUsable(accounts, s, id, now);
  if (!next) return null;
  s.active = next.id;
  return next;
}

/** Claude rejected the token (expired or revoked): like a limit without an end, until the service restarts with a new one. */
export function markRejected(accounts: ServerAccount[], s: ServerState, id: string, auto: boolean, now = Date.now()): ServerAccount | null {
  const account = accounts.find((a) => a.id === id);
  if (!account) return null;
  s.rejected[id] = tokenHash(account.token);
  const cur = activeOf(accounts, s);
  if (!auto || cur?.id !== id) return null;
  const next = nextUsable(accounts, s, id, now);
  if (next) s.active = next.id;
  return next;
}

/** Drops limits that are over, entries of accounts that are gone, and rejected marks whose token changed. */
export function tidy(accounts: ServerAccount[], s: ServerState, now = Date.now()): ServerState {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const limited = Object.fromEntries(Object.entries(s.limited).filter(([id, t]) => byId.has(id) && t > now));
  const rejected = Object.fromEntries(
    Object.entries(s.rejected).filter(([id, hash]) => {
      const a = byId.get(id);
      return !!a && hash === tokenHash(a.token);
    }),
  );
  return { active: s.active && byId.has(s.active) ? s.active : (accounts[0]?.id ?? null), limited, rejected };
}

// ---- The state file (no tokens) ----

const stateFile = () => path.join(process.env.TASKDESK_DATA ?? path.join(os.homedir(), '.taskdesk'), 'server-accounts.json');

export function loadState(): ServerState {
  try {
    const raw = JSON.parse(fs.readFileSync(stateFile(), 'utf8')) as Partial<ServerState>;
    return { ...emptyState(), ...raw, limited: { ...(raw.limited ?? {}) }, rejected: { ...(raw.rejected ?? {}) } };
  } catch {
    return emptyState();
  }
}

export function saveState(s: ServerState) {
  const file = stateFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(s, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}

/** A token was rejected by Claude: the text Claude Code shows for a bad or expired login. */
export const AUTH_ERROR = /OAuth (token|session) (has )?expired|OAuth token (has been )?revoked|\blogin reached its time limit|invalid (api key|bearer token|x-api-key|authentication)|authentication_error|\b401\b.*(unauthori[sz]ed|auth)|Please run \/login|^Not logged in\b/i;

/** What Claude Code says, as its last words of a failed turn, when the account itself cannot be used. Each only counts
 * as the whole short message Claude Code ends with (see accountProblem), never as text inside the work. */
const ACCOUNT_PROBLEMS: { re: RegExp; auth?: boolean }[] = [
  { re: /organi[sz]ation has disabled Claude subscription access|Claude Code (is )?(not enabled|disabled) for (your|this) organi[sz]ation/i },
  { re: AUTH_ERROR, auth: true },
  { re: /OAuth (token (has been )?revoked|authentication is (currently )?not (allowed|supported))|token (has been )?revoked/i, auth: true },
  { re: /\b40[13]\b.*(permission|forbidden|not allowed|oauth|organi[sz]ation|account)/i },
  { re: /credit balance is too low|\b402\b|payment (required|failed)|billing|subscription (has )?(expired|ended|been cancell?ed|is inactive)/i },
  { re: /(account|organi[sz]ation) (has been |is )?(suspended|disabled|deactivated|banned)|does not have access to Claude( Code)?/i },
];
/** How such a message starts: Claude Code's own error lines, not an agent's reply. */
const ACCOUNT_MESSAGE = /^(API Error|Invalid API key|Not logged in|OAuth|Failed to authenticate|Your (organi[sz]ation|account|subscription|credit balance)|This (organi[sz]ation|account)|Credit balance|Claude Code (is )?(not enabled|disabled))/i;

/**
 * A failed turn's last text or error that says the account cannot be used (not that the task went wrong): the reason
 * to show (Claude Code's message, its first part), and whether the token itself is bad. Null for any other error.
 */
export function accountProblem(texts: (string | null | undefined)[]): { reason: string; auth: boolean } | null {
  for (const raw of texts) {
    const t = raw?.trim();
    if (!t || t.length > 600 || !ACCOUNT_MESSAGE.test(t)) continue;
    const hit = ACCOUNT_PROBLEMS.find((p) => p.re.test(t));
    if (!hit) continue;
    const reason = t.split(/\s+·\s+|\n/)[0].replace(/\s+/g, ' ').slice(0, 200);
    return { reason, auth: !!hit.auth };
  }
  return null;
}

// ---- Multiplayer: the account registry (people.json exists) ----
// <DATA_DIR>/accounts.json lists the Claude accounts with their owner and who else may use them; no tokens (those are
// in tokenstore.ts). There is no global "active" account: each person's tasks take the first usable account of that
// person's order (loginFor in accounts.ts), and a limit only moves them on within the accounts that person may use.
//
// Default owner of an account found in the environment (first import only; the admin changes it in the app later):
//   TASKDESK_ACCOUNT_<LABEL>_OWNER=company|<personId>   company accounts are shared with everyone unless _SHARED says
//   TASKDESK_ACCOUNT_<LABEL>_SHARED=*|<id>,<id>         who else may use it (* = every person)
// Without _OWNER: the person whose id is the label (ALICE → alice), else the first admin, not shared.

/** A person, as far as the registry needs one. */
export type RegPerson = { id: string; admin: boolean };
export type RegWindow = { pct: number; resetsAt: number | null };
/** `at`: when the numbers were last checked; `from`: where they came from (the usage endpoint, a probe request, a turn).
 * `noFiveHour`: Claude reports no 5-hour window for the account, only the weekly one: its rate-limit headers carry a weekly
 * window and nothing about a 5-hour one, also right after real use (seen on a Pro/Max-priced personal account, so not only
 * Ultra), or its plan says so (TASKDESK_ACCOUNT_<LABEL>_PLAN=Ultra). Absent on older data and when it is not known. */
export type RegUsage = {
  fiveHour: RegWindow | null;
  sevenDay: RegWindow | null;
  at: number;
  from?: UsageFrom;
  noFiveHour?: boolean;
  /** Weekly limits of one model (e.g. "Fable"); only the usage endpoint reports them (never setup-token accounts). */
  scoped?: ScopedWindow[];
  /** Extra usage (pay past the plan's limits), as far as known: the usage endpoint says all, a probe only on or off. */
  extra?: ExtraUsage;
};
/** `capPct`: this model may use at most this share of the weekly limit. */
export type ScopedWindow = { label: string; pct: number; resetsAt: number | null; capPct?: number };
/** Money in minor units (cents). Null fields are not known. */
export type ExtraUsage = {
  enabled: boolean;
  reason: string | null;
  usedMinor: number | null;
  limitMinor: number | null;
  currency: string | null;
  canBuy: boolean | null;
  canToggle: boolean | null;
};
export type UsageFrom = 'usage' | 'probe' | 'turn';
export type RegAccount = {
  id: string;
  label: string;
  email: string;
  plan: string;
  org: string;
  /** 'company' or a person id. */
  owner: string;
  /** Person ids that may use it too; '*' = everyone. */
  sharedWith: string[];
  /** Usage limit until (ms). */
  limited?: number | null;
  /** Claude rejected its token (ms); cleared by a new token. */
  rejected?: number | null;
  /** A turn failed because of the account itself (organization turned Claude Code off, token revoked, billing, …):
   * skipped until a turn on it works again or someone checks it again. `reason` is what Claude said. */
  problem?: { reason: string; at: number } | null;
  usage?: RegUsage | null;
  /** Stop using it at this much use (%) of its 5-hour or weekly window, to keep a reserve; set in ⇧A by its owner or an admin. */
  cap?: UsageCap | null;
  /** The token came from TASKDESK_ACCOUNT_<LABEL>_TOKEN; the env line stays a fallback until an admin confirms it is removed. */
  importedFromEnv?: boolean;
  /** The admin confirmed the env line is gone: never import or fall back to it again. */
  envRetired?: boolean;
  /** A full Claude login of its owner (claudelogin.ts): their tasks get their claude.ai connectors. Never shared, since
   *  its token reaches the owner's connectors. */
  full?: boolean;
};
/** `removed`: accounts a person removed in the app whose token line is still in the service env: never imported again. */
export type Registry = { accounts: RegAccount[]; removed?: string[] };

export const COMPANY = 'company';
export const ACCOUNT_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** The registry id of an account label: lower case, _ becomes -. */
export const accountIdOf = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63) || 'account';

/** Who owns a newly found account and who it is shared with. */
export function defaultOwnership(label: string, people: RegPerson[], env: NodeJS.ProcessEnv = process.env): { owner: string; sharedWith: string[] } {
  const get = (f: string) => {
    const want = `TASKDESK_ACCOUNT_${label}_${f}`.toUpperCase();
    for (const [k, v] of Object.entries(env)) if (k.toUpperCase() === want && v?.trim()) return v.trim();
    return '';
  };
  const ids = new Set(people.map((p) => p.id));
  const sharedRaw = get('SHARED');
  const shared = sharedRaw
    ? [...new Set(sharedRaw.split(/[\s,]+/).map((s) => s.trim().toLowerCase()).filter((s) => s === '*' || ids.has(s)))]
    : null;
  const ownerRaw = get('OWNER').toLowerCase();
  let owner: string;
  if (ownerRaw === COMPANY) owner = COMPANY;
  else if (ownerRaw && ids.has(ownerRaw)) owner = ownerRaw;
  else if (!ownerRaw && ids.has(label.toLowerCase())) owner = label.toLowerCase();
  else owner = COMPANY;
  const sharedWith = (shared ?? (owner === COMPANY ? ['*'] : [])).filter((s) => s !== owner);
  return { owner, sharedWith };
}

/** May this person's tasks use the account? */
export const mayUse = (a: Pick<RegAccount, 'owner' | 'sharedWith'>, person: string) => a.owner === person || a.sharedWith.includes('*') || a.sharedWith.includes(person);
/** May this person change its owner or sharing (admins), or remove it / sign it in again (also its owner)? */
export const mayManage = (a: Pick<RegAccount, 'owner'>, person: RegPerson, what: 'sharing' | 'token') => person.admin || (what === 'token' && a.owner === person.id);

/** The name the app shows for an account: its email address once one is known, else its label. */
export const accountName = (a: { label: string; email: string }) => (a.email.includes('@') ? a.email : a.label);

export const regUsable = (a: RegAccount, now = Date.now()) => !((a.limited ?? 0) > now) && !a.rejected && !a.problem && !overCap(a, now);

// ---- Usage caps: an account is not used past a share of its window, so some of it is always left ----
/** Per window: the most (%) Taskdesk uses; null or missing = up to the limit. */
export type UsageCap = { fiveHour?: number | null; sevenDay?: number | null };
const CAP_WINDOWS = ['fiveHour', 'sevenDay'] as const;

/** A cap from the app: whole percents from 1 to 99 per window; empty, 0 or 100 = no cap. Null when no window has one. */
export function normalizeCap(input: unknown): UsageCap | null {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const out: UsageCap = {};
  for (const k of CAP_WINDOWS) {
    const v = src[k];
    if (v === null || v === undefined || v === '') continue;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error('A usage cap is a percent from 1 to 99 (empty: no cap).');
    if (n > 0 && n < 100) out[k] = Math.round(n);
  }
  return out.fiveHour || out.sevenDay ? out : null;
}

/** The window whose use is at or past the account's cap now, with its reset (it is usable again then); null when none.
 * A window whose reset passed is over. A known use without a reset time counts until the next check says otherwise. */
export function overCap(a: Pick<RegAccount, 'cap' | 'usage'>, now = Date.now()): { window: 'fiveHour' | 'sevenDay'; pct: number; cap: number; resetsAt: number | null } | null {
  if (!a.cap || !a.usage) return null;
  let hit: ReturnType<typeof overCap> = null;
  for (const k of CAP_WINDOWS) {
    const cap = a.cap[k];
    const w = a.usage[k];
    if (!cap || !w || w.pct < cap || (w.resetsAt !== null && w.resetsAt <= now)) continue;
    // Both past their caps: the later reset decides when it is usable again.
    if (!hit || (w.resetsAt ?? Infinity) > (hit.resetsAt ?? Infinity)) hit = { window: k, pct: w.pct, cap, resetsAt: w.resetsAt };
  }
  return hit;
}

/** An account by id, label or email (any case). */
export function findAccount(reg: Registry, key: string): RegAccount | undefined {
  const k = key.trim().toLowerCase();
  return reg.accounts.find((a) => a.id === k) ?? reg.accounts.find((a) => a.label.toLowerCase() === k || a.email.toLowerCase() === k || a.id === accountIdOf(k));
}

/** The accounts a person's tasks try, in order: their order first (names they may use), then every other account they
 * may use, their own first. The order only sets the priority; it never leaves out an account. (It did: an order with
 * two limited accounts gave "no Claude account Taskdesk can use" while two more had room, and the ⇧A dialog showed
 * them as 3 and 4.) */
export function orderFor(reg: Registry, person: string, order: string[]): RegAccount[] {
  return orderedAccounts(reg.accounts, person, order, (key) => findAccount(reg, key));
}

/** Explicit preferences first, then other eligible accounts owned or sourced by this person, then shared accounts. */
export function orderedAccounts<T extends Pick<RegAccount, 'owner' | 'sharedWith'> & { source?: string }>(accounts: T[], person: string,
  order: string[], find: (key: string) => T | undefined): T[] {
  const out: T[] = [];
  for (const key of order) {
    const a = find(key);
    if (a && mayUse(a, person) && !out.includes(a)) out.push(a);
  }
  const rest = accounts.filter((a) => mayUse(a, person) && !out.includes(a));
  const isOwn = (a: T) => a.owner === person || a.source === person;
  return [...out, ...rest.filter(isOwn), ...rest.filter((a) => !isOwn(a))];
}

/** The account for a new turn of this person's task: the pin when usable, else the first usable one in the order. */
export function pickForPerson(reg: Registry, person: string, order: string[], pin: string | null | undefined, hasToken: (id: string) => boolean, now = Date.now()): RegAccount | null {
  const ok = (a: RegAccount | undefined): a is RegAccount => !!a && mayUse(a, person) && regUsable(a, now) && hasToken(a.id);
  const pinned = pin ? findAccount(reg, pin) : undefined;
  if (ok(pinned)) return pinned;
  return orderFor(reg, person, order).find(ok) ?? null;
}

export function regMarkLimited(reg: Registry, id: string, resetsAt: number | null, now = Date.now()): RegAccount | null {
  const a = reg.accounts.find((x) => x.id === id);
  if (!a) return null;
  a.limited = Math.max(a.limited ?? 0, resetsAt && resetsAt > now ? resetsAt : now + UNKNOWN_RESET_MS);
  return a;
}

export function regMarkRejected(reg: Registry, id: string, now = Date.now()): RegAccount | null {
  const a = reg.accounts.find((x) => x.id === id);
  if (!a) return null;
  a.rejected = now;
  return a;
}

/** A problem of the account (not of the task): the turn stops at once, and the next account can go on. */
export function regMarkProblem(reg: Registry, id: string, reason: string, now = Date.now()): RegAccount | null {
  const a = reg.accounts.find((x) => x.id === id);
  if (!a) return null;
  a.problem = { reason, at: now };
  return a;
}

/** A turn on the account worked (or someone checks it again): its problem and a rejected token are forgotten.
 * Returns whether something changed. */
export function regClearProblem(reg: Registry, id: string): boolean {
  const a = reg.accounts.find((x) => x.id === id);
  if (!a || (!a.problem && !a.rejected)) return false;
  a.problem = null;
  a.rejected = null;
  return true;
}

// ---- Checking an account: a one-token request that reads the unified rate-limit headers ----
// `claude setup-token` tokens have no profile scope, so the usage endpoint refuses them. Every API response carries
// anthropic-ratelimit-unified-* headers with the 5-hour and 7-day utilization (0..1) and resets (epoch s), and a
// refusal says why (organization, token, billing). A probe costs one output token of the smallest model.

/** The usage in a response's anthropic-ratelimit-unified-* headers; null when it has none. */
export function parseUnified(get: (name: string) => string | null, now = Date.now()): { usage: RegUsage | null; status: string | null; resetsAt: number | null } {
  const h = (k: string) => get(`anthropic-ratelimit-unified-${k}`);
  const num = (v: string | null) => (v !== null && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
  const reset = (v: string | null) => {
    const n = num(v);
    return n === null ? null : n < 1e12 ? n * 1000 : n;
  };
  const win = (k: '5h' | '7d'): RegWindow | null => {
    const u = num(h(`${k}-utilization`));
    if (u === null) return null;
    return { pct: Math.round((u <= 1 ? u * 100 : u) * 10) / 10, resetsAt: reset(h(`${k}-reset`)) };
  };
  const fiveHour = win('5h');
  const sevenDay = win('7d');
  const status = h('status');
  // A weekly window and not a single 5-hour header: Claude reports no 5-hour limit for the account. No number is made up
  // for it (an earlier version showed 0 %); a refusal (the weekly limit hit) says nothing about it.
  const any = (k: '5h' | '7d') => ['utilization', 'reset', 'status'].some((f) => h(`${k}-${f}`) !== null);
  const noFiveHour = !any('5h') && any('7d') && status !== 'rejected';
  // Extra usage: only whether it is on (and why not); the amounts come from the usage endpoint.
  const overage = h('overage-status');
  const extra: ExtraUsage | null = overage
    ? { enabled: /^allowed/.test(overage), reason: h('overage-disabled-reason'), usedMinor: null, limitMinor: null, currency: null, canBuy: null, canToggle: null }
    : null;
  const usage: RegUsage | null =
    fiveHour || sevenDay || status ? { fiveHour, sevenDay, at: now, from: 'probe', ...(noFiveHour ? { noFiveHour } : {}), ...(extra ? { extra } : {}) } : null;
  return { usage, status, resetsAt: reset(h('reset')) };
}

const msOf = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v;
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v);
    if (Number.isFinite(n)) return n < 1e12 ? n * 1000 : n;
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  }
  return null;
};
const numOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const strOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
type Obj = Record<string, unknown>;
const objOf = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null);
/** A row's scope as one key, to match a limit with its share: kind + model id or name. */
const scopeKey = (row: Obj) => {
  const model = objOf(objOf(row.scope)?.model);
  return `${strOf(row.kind) ?? ''}|${strOf(model?.id) ?? strOf(model?.name) ?? strOf(model?.display_name) ?? ''}`;
};

/** The usage endpoint's answer (GET /api/oauth/usage) as usage: the 5-hour and weekly windows, the weekly limits of one
 * model (`limits[]` of kind weekly_scoped, e.g. Fable, with the cap from `weekly_scoped_shares[]` of the same kind and
 * scope) and extra usage (`extra_usage`, `spend`). Null when it has no window at all. */
export function parseOAuthUsage(j: unknown, now = Date.now()): RegUsage | null {
  const o = objOf(j);
  if (!o) return null;
  const win = (w: unknown): RegWindow | null => {
    const x = objOf(w);
    const pct = numOf(x?.utilization);
    return x && pct !== null ? { pct, resetsAt: msOf(x.resets_at) } : null;
  };
  const shares = new Map<string, number>();
  for (const r of Array.isArray(o.weekly_scoped_shares) ? o.weekly_scoped_shares : []) {
    const row = objOf(r);
    const cap = numOf(row?.allowance_percent_of_weekly);
    if (row && cap !== null) shares.set(scopeKey({ kind: row.kind ?? 'weekly_scoped', scope: row.scope }), cap);
  }
  const scoped: ScopedWindow[] = [];
  for (const r of Array.isArray(o.limits) ? o.limits : []) {
    const row = objOf(r);
    if (!row || row.kind !== 'weekly_scoped') continue;
    const model = objOf(objOf(row.scope)?.model);
    const label = strOf(model?.display_name) ?? strOf(model?.name);
    const pct = numOf(row.percent_precise) ?? numOf(row.percent) ?? numOf(row.utilization);
    if (!label || pct === null) continue;
    const cap = shares.get(scopeKey(row));
    scoped.push({ label, pct: Math.round(pct * 10) / 10, resetsAt: msOf(row.resets_at), ...(cap !== undefined ? { capPct: cap } : {}) });
  }
  const ex = objOf(o.extra_usage);
  const spend = objOf(o.spend);
  const extra: ExtraUsage | undefined = ex
    ? {
        enabled: ex.is_enabled === true,
        reason: strOf(ex.disabled_reason),
        usedMinor: numOf(ex.used_credits),
        limitMinor: numOf(ex.monthly_limit),
        currency: strOf(ex.currency) ?? strOf(spend?.currency),
        canBuy: typeof spend?.can_purchase_credits === 'boolean' ? spend.can_purchase_credits : null,
        canToggle: typeof spend?.can_toggle === 'boolean' ? spend.can_toggle : null,
      }
    : undefined;
  const fiveHour = win(o.five_hour);
  const sevenDay = win(o.seven_day);
  if (!fiveHour && !sevenDay && !scoped.length) return null;
  return { fiveHour, sevenDay, at: now, from: 'usage', ...(scoped.length ? { scoped } : {}), ...(extra ? { extra } : {}) };
}

/** What a check of an account found. */
export type CheckResult =
  | { kind: 'ok'; usage: RegUsage | null }
  | { kind: 'limited'; usage: RegUsage | null; resetsAt: number | null }
  | { kind: 'problem'; reason: string; auth: boolean }
  /** Nothing to learn (network, 5xx, overloaded): the account keeps its state. */
  | { kind: 'unknown' };

/** A check's response as a result: status code, the headers and the body text (an API error's message). */
export function checkResult(status: number, get: (name: string) => string | null, body: string, now = Date.now()): CheckResult {
  const u = parseUnified(get, now);
  let message = '';
  try {
    const j = JSON.parse(body) as { error?: { message?: unknown } };
    if (typeof j.error?.message === 'string') message = j.error.message;
  } catch {
    // not JSON
  }
  message = message.replace(/\s+/g, ' ').trim().slice(0, 200);
  // A refused limit that extra usage pays for (overage allowed) is no limit: Claude Code goes on with it.
  const extraPays = /^allowed/.test(get('anthropic-ratelimit-unified-overage-status') ?? '');
  if (status >= 200 && status < 300) return u.status === 'rejected' && !extraPays ? { kind: 'limited', usage: u.usage, resetsAt: u.resetsAt } : { kind: 'ok', usage: u.usage };
  if (status === 429) return u.status === 'rejected' ? { kind: 'limited', usage: u.usage, resetsAt: u.resetsAt } : { kind: 'unknown' };
  if (status === 401) return { kind: 'problem', reason: message || 'Claude rejected the token (401).', auth: true };
  if (status === 403) return { kind: 'problem', reason: message || 'Claude refused this account (403).', auth: /oauth|token/i.test(message) && !/organi[sz]ation/i.test(message) };
  if (status === 402) return { kind: 'problem', reason: message || 'Payment required (402).', auth: false };
  if (status === 400 && /credit balance|billing/i.test(message)) return { kind: 'problem', reason: message, auth: false };
  return { kind: 'unknown' };
}

/** A check's result on the account: usage, a limit (or its end), a problem (or its end). Returns whether it changed. */
export function applyCheck(a: RegAccount, r: CheckResult, now = Date.now()): boolean {
  if (r.kind === 'unknown') return false;
  if (r.kind === 'problem') {
    a.problem = { reason: r.reason, at: a.problem?.reason === r.reason ? a.problem.at : now };
    if (r.auth) a.rejected = a.rejected ?? now;
    return true;
  }
  if (r.usage) a.usage = mergeUsage(a.usage, r.usage);
  else if (a.usage) a.usage = { ...a.usage, at: now };
  else a.usage = { fiveHour: null, sevenDay: null, at: now, from: 'probe' };
  a.problem = null;
  a.rejected = null;
  if (r.kind === 'limited') a.limited = Math.max(a.limited ?? 0, r.resetsAt && r.resetsAt > now ? r.resetsAt : now + UNKNOWN_RESET_MS);
  else a.limited = null;
  return true;
}

/** New numbers over old ones; a window the new numbers lack keeps its old value while its reset has not passed.
 * "No 5-hour window reported" stays known until numbers with a 5-hour window come (numbers that do not say keep it);
 * a 0 % 5-hour window made up by an earlier version (resetsAt null) is dropped with it. */
export function mergeUsage(prev: RegUsage | null | undefined, next: RegUsage, now = next.at): RegUsage {
  const keep = (w: RegWindow | null | undefined) => (w && (w.resetsAt === null || w.resetsAt > now) ? w : null);
  const noFiveHour = !next.fiveHour && !!(next.noFiveHour ?? prev?.noFiveHour);
  const { noFiveHour: _, ...rest } = next;
  const out: RegUsage = { ...rest, fiveHour: noFiveHour ? null : (next.fiveHour ?? keep(prev?.fiveHour)), sevenDay: next.sevenDay ?? keep(prev?.sevenDay) };
  // Model limits only come from the usage endpoint: a probe keeps the last ones until their reset.
  const scoped = next.scoped ?? prev?.scoped?.filter((w) => keep(w));
  if (scoped?.length) out.scoped = scoped;
  else delete out.scoped;
  // A probe knows only on/off: the amounts stay from the last usage answer.
  if (next.extra || prev?.extra) {
    const p = prev?.extra;
    const n = next.extra;
    out.extra = n
      ? { ...n, usedMinor: n.usedMinor ?? p?.usedMinor ?? null, limitMinor: n.limitMinor ?? p?.limitMinor ?? null, currency: n.currency ?? p?.currency ?? null, canBuy: n.canBuy ?? p?.canBuy ?? null, canToggle: n.canToggle ?? p?.canToggle ?? null }
      : p;
  }
  return noFiveHour ? { ...out, noFiveHour } : out;
}

/** Plans with only a weekly limit (Claude Ultra): the app shows no 5-hour bar for them. */
export const planHasNoFiveHour = (plan: string | null | undefined) => /\bultra\b/i.test(plan ?? '');

/** Usage as the app shows it: no 5-hour bar when Claude reports none or the plan has none. */
export function shownUsage<U extends RegUsage>(u: U, plan: string | null | undefined): U {
  return (planHasNoFiveHour(plan) ? { ...u, fiveHour: null, noFiveHour: true } : u) as U;
}

/** Drops limits that are over. */
export function regTidy(reg: Registry, now = Date.now()): Registry {
  for (const a of reg.accounts) if (a.limited && a.limited <= now) a.limited = null;
  return reg;
}

/**
 * Adds the accounts of the environment that the registry does not know yet (owner by defaultOwnership), and takes an
 * account's TASKDESK_ACCOUNT_<LABEL>_EMAIL when the registry has no email address for it yet. Returns the
 * env accounts whose token should be imported into the token store (the store has none, the env line is not retired).
 */
export function syncFromEnv(reg: Registry, envAccounts: ServerAccount[], people: RegPerson[], hasToken: (id: string) => boolean, env: NodeJS.ProcessEnv = process.env): { changed: boolean; imports: { id: string; token: string }[] } {
  let changed = false;
  const imports: { id: string; token: string }[] = [];
  for (const e of envAccounts) {
    const id = accountIdOf(e.label);
    if (reg.removed?.includes(id)) continue;
    let a = reg.accounts.find((x) => x.id === id);
    if (!a) {
      a = { id, label: e.label, email: e.email, plan: e.plan, org: e.org, ...defaultOwnership(e.label, people, env) };
      reg.accounts.push(a);
      changed = true;
    } else {
      if (!a.email.includes('@') && e.email.includes('@')) {
        // TASKDESK_ACCOUNT_<LABEL>_EMAIL added after the first import: the app shows it from now on.
        a.email = e.email;
        changed = true;
      }
      if (!a.plan && e.plan) {
        // TASKDESK_ACCOUNT_<LABEL>_PLAN (e.g. Ultra) added later: the app labels the account with it.
        a.plan = e.plan;
        changed = true;
      }
    }
    if (!a.envRetired && !hasToken(id) && e.token) imports.push({ id, token: e.token });
  }
  return { changed, imports };
}

/** A well-formed registry from whatever the file holds. */
export function cleanRegistry(raw: unknown): Registry {
  const list = raw && typeof raw === 'object' && Array.isArray((raw as Registry).accounts) ? (raw as Registry).accounts : [];
  const seen = new Set<string>();
  const accounts: RegAccount[] = [];
  for (const a of list) {
    if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !ACCOUNT_ID.test(a.id) || seen.has(a.id)) continue;
    seen.add(a.id);
    const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
    accounts.push({
      ...a,
      label: str(a.label, a.id.toUpperCase()),
      email: str(a.email, a.id),
      plan: str(a.plan),
      org: str(a.org),
      owner: str(a.owner, COMPANY),
      sharedWith: Array.isArray(a.sharedWith) ? a.sharedWith.filter((s): s is string => typeof s === 'string') : [],
    });
  }
  const removed = raw && typeof raw === 'object' && Array.isArray((raw as Registry).removed) ? (raw as Registry).removed!.filter((x): x is string => typeof x === 'string' && ACCOUNT_ID.test(x)) : [];
  return removed.length ? { accounts, removed } : { accounts };
}

const dataDir = () => process.env.TASKDESK_DATA ?? path.join(os.homedir(), '.taskdesk');
const registryFile = () => path.join(dataDir(), 'accounts.json');

export function loadRegistry(): Registry {
  try {
    return cleanRegistry(JSON.parse(fs.readFileSync(registryFile(), 'utf8')));
  } catch (e) {
    // Only a missing file starts empty; a file that does not read is kept aside, not saved over.
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') setAside(registryFile(), e);
    return { accounts: [] };
  }
}

export function saveRegistry(reg: Registry) {
  const file = registryFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(reg, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}

// ---- A person's own account order: <DATA_DIR>/people/<id>/settings.json { accountOrder } ----
// people.json is the admin's; a person's own reorder goes here and wins over people.json's accountOrder.

const personSettingsFile = (person: string) => {
  if (!ACCOUNT_ID.test(person)) throw new Error('Bad person id.');
  return path.join(dataDir(), 'people', person, 'settings.json');
};

export function readPersonOrder(person: string): string[] | null {
  try {
    const s = JSON.parse(fs.readFileSync(personSettingsFile(person), 'utf8')) as { accountOrder?: unknown };
    return Array.isArray(s.accountOrder) ? s.accountOrder.filter((x): x is string => typeof x === 'string') : null;
  } catch {
    return null;
  }
}

/** Saves the order, keeping every other setting in the file. */
export function writePersonOrder(person: string, order: string[]) {
  const file = personSettingsFile(person);
  let s: Record<string, unknown> = {};
  try {
    s = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch (e) {
    // Only a missing file is the first setting of this person; a file that does not read is kept aside.
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') setAside(file, e);
  }
  s.accountOrder = order;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(s, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}
