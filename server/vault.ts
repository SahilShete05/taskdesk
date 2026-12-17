// Connectors at "Asks you": every task needs the person's approval on the phone before it may call one. Every
// connector's sign-in lives on the server (the kit); protection is only the level. The phone-held kind (a Google or
// Microsoft account whose refresh token is in the person's phone, code name protected) is on its way out: nothing adds
// new ones, existing ones keep working until PHONE_ACCOUNTS_UNTIL and move to the server with `movedToServer`.
//
// A task's session gets a phone-held connector through Taskdesk's own endpoint (/vaultmcp/<task>/<connector>,
// vaultmcp.ts). Its tools list freely; the first tool call (or `protected_access`, to ask ahead with a reason) asks
// the person: a push, and the approval sheet as soon as the app opens. Approve on the phone (Face ID) mints a
// short-lived access token at the provider, read only or read and write, and posts it to the phone listener. The
// token stays in this process's memory (never on disk, in an API response, a task event or the agent's context) and
// goes to the person's gateway with each call of that task; it ends after the approved minutes, on End now on the
// phone, or on a restart. Every call is logged for the phone. A request (no token yet) stays open until the person
// approves or denies it, also across a restart, or until its task is archived, deleted or handed over.
//
// Approve, deny and end exist only on the phone listener (mobile.ts, `vaultRoute`), not in the app's API router, so
// neither the web app nor an agent's `api` tool can reach them. Without the phone's refresh token an approval is
// worth nothing anyway.
//
// Kit connectors at "Asks you" (the kit's `level: approval`: every connector the kit signs in) go the same way as
// synthetic accounts (`kind: 'connector'`, id `kit_<name>`, `Saved.asks`): their credential stays in the kit, so the
// phone's approve carries no token and the server makes the grant's own random one, only the key of that task's calls
// to the gateway. Here the approval itself is what counts, so it rests on the phone listener's own sign-in (the
// paired phone's key), as every approval does.
//
// Their sign-in is sealed to the person's devices (connseal.ts): such a request is linked to a key request
// (sitelogins.ts) and approved only when one of the person's devices (phone, computer) opened the credential for it
// with Face ID / Touch ID; the credential then lives in this approval's memory (`tokens`) until it ends.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { DATA_DIR } from './store.ts';
import { readableConnectorError } from './vaulterrors.ts';
import { setAside } from './setaside.ts';
import { googleClient } from '../kit/lib/googleclient.mjs';
import { microsoftClient } from '../kit/lib/msclient.mjs';

export type ProviderId = 'microsoft' | 'google';
export type Mode = 'read' | 'write';

/** The scopes a protected account signs in with on the phone, and asks for again on each approval. */
export const SCOPES: Record<ProviderId, Record<Mode, string[]>> = {
  google: {
    read: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/calendar.readonly',
      'https://www.googleapis.com/auth/documents.readonly',
      'https://www.googleapis.com/auth/spreadsheets.readonly',
      'https://www.googleapis.com/auth/presentations.readonly',
      'https://www.googleapis.com/auth/contacts.readonly',
      'https://www.googleapis.com/auth/tasks.readonly',
    ],
    write: [
      'https://www.googleapis.com/auth/gmail.modify',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.compose',
      'https://www.googleapis.com/auth/drive',
      'https://www.googleapis.com/auth/calendar',
      'https://www.googleapis.com/auth/documents',
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/presentations',
      'https://www.googleapis.com/auth/contacts',
      'https://www.googleapis.com/auth/tasks',
      // Apps Script (read, change and run a project through the API) and Gmail settings (workspace-mcp: filters).
      // Only with writing: the phone apps check a read-only token against their own read list, so new read scopes
      // there would need an app update first.
      'https://www.googleapis.com/auth/script.projects',
      'https://www.googleapis.com/auth/script.deployments',
      'https://www.googleapis.com/auth/script.processes',
      'https://www.googleapis.com/auth/script.metrics',
      'https://www.googleapis.com/auth/script.external_request',
      'https://www.googleapis.com/auth/script.scriptapp',
      'https://www.googleapis.com/auth/gmail.settings.basic',
    ],
  },
  microsoft: {
    read: ['Mail.Read', 'Files.Read', 'Calendars.Read', 'Contacts.Read', 'Tasks.Read', 'Notes.Read', 'User.Read'].map((s) => `https://graph.microsoft.com/${s}`),
    write: ['Mail.ReadWrite', 'Mail.Send', 'Files.ReadWrite', 'Calendars.ReadWrite', 'Contacts.ReadWrite', 'Tasks.ReadWrite', 'Notes.ReadWrite', 'User.Read'].map((s) => `https://graph.microsoft.com/${s}`),
  },
};
const IDENTITY: Record<ProviderId, string> = { google: 'openid email', microsoft: 'openid email offline_access' };

/** What the phone needs to sign in and to mint an access token (public clients with PKCE: no secret anywhere). */
export type ProviderConfig = {
  id: ProviderId;
  name: string;
  clientId: string;
  authorizeUrl: string;
  tokenUrl: string;
  redirectUri: string;
  /** Sign-in scopes: read only, and with writing allowed. */
  signIn: Record<Mode, string>;
  /** Scopes of an approval's access token, per mode (the phone narrows the token where the provider can). */
  access: Record<Mode, string>;
  /** Old apps (before connectors): mail only. */
  signInScope: string;
  accessScope: { read: string };
  authorizeExtra: Record<string, string>;
};

/** An OAuth client ID an admin saved before (vault.json `clients`): still read for the phone-held accounts until
 *  PHONE_ACCOUNTS_UNTIL (their refresh tokens belong to it); nothing saves a new one. */
function savedClient(provider: ProviderId): string {
  return load().clients?.[provider]?.trim() || '';
}

/**
 * The phone-held kind (a Google or Microsoft account whose sign-in an older Taskdesk kept on the phone) goes after
 * this day (CLAUDE.md "Renames keep the old name working"; tested in vaultmove.test.ts): nothing adds one any more,
 * Google and Microsoft sign in on the server (Settings › Connectors) with all three levels. Until then an existing
 * one still works (approve mints its access on the phone with `providers`, TASKDESK_VAULT_GOOGLE_CLIENT_ID /
 * TASKDESK_VAULT_MICROSOFT_CLIENT_ID or the saved client), and its row says "Sign in again on the server", which moves
 * it to the server's own connector at "Asks you" (`movedToServer`). Then remove: `providers`, SCOPES' phone use,
 * `savedClient`, the phones' minting (ApproveActions.connector, vault/Approve.kt), kit/lib/protected.mjs.
 */
export const PHONE_ACCOUNTS_UNTIL = '2027-06-30';

/** The providers the phones mint a phone-held account's access with, until PHONE_ACCOUNTS_UNTIL (env var, a client
 *  an admin saved before, or Taskdesk Cloud's file). */
/** `platform`: the phone that signs in. The Android app has its own redirects (docs/android.md, "Protected"):
 *  Microsoft msauth.<Android package>://auth, Google the reversed id of an iOS-type client (its own, else the iPhone's). */
export function providers(env: NodeJS.ProcessEnv = process.env, platform: 'ios' | 'android' = 'ios'): ProviderConfig[] {
  const android = platform === 'android';
  const list: ProviderConfig[] = [];
  const cfg = (id: ProviderId) => ({
    signIn: { read: `${IDENTITY[id]} ${SCOPES[id].read.join(' ')}`, write: `${IDENTITY[id]} ${[...new Set([...SCOPES[id].read, ...SCOPES[id].write])].join(' ')}` },
    access: { read: SCOPES[id].read.join(' '), write: [...new Set([...SCOPES[id].read, ...SCOPES[id].write])].join(' ') },
    signInScope: `${IDENTITY[id]} ${SCOPES[id].read[0]}`,
    accessScope: { read: SCOPES[id].read[0] },
  });
  // Without an app of its own a Taskdesk Cloud server uses the Cloud's (the operator's
  // /etc/taskdesk/oauth/microsoft.json `phone`, docs/cloud-clients.md; never in the repository); a self-hosted server
  // has none unless an admin sets one. `off` (or TASKDESK_MICROSOFT_CLIENT=off) turns Microsoft off here.
  const ownMs = env.TASKDESK_VAULT_MICROSOFT_CLIENT_ID?.trim();
  const ms = ownMs?.toLowerCase() === 'off' ? '' : ownMs || savedClient('microsoft') || microsoftClient(env)?.phone || '';
  if (ms)
    list.push({
      id: 'microsoft',
      name: 'Microsoft (Outlook, OneDrive, Calendar)',
      clientId: ms,
      // Personal accounts: the consumers authority (refresh tokens from "common" are refused for them).
      authorizeUrl: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize',
      tokenUrl: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token',
      // The app's MSAL redirect: msauth.<bundle id>://auth (the bundle id is the push topic).
      redirectUri: android
        ? env.TASKDESK_VAULT_MICROSOFT_ANDROID_REDIRECT?.trim() || `msauth.${env.TASKDESK_ANDROID_PACKAGE?.trim() || 'dev.taskdesk.mobile'}://auth`
        : env.TASKDESK_VAULT_MICROSOFT_REDIRECT?.trim() || `msauth.${env.TASKDESK_APNS_TOPIC?.trim() || 'dev.taskdesk.mobile'}://auth`,
      ...cfg('microsoft'),
      authorizeExtra: { prompt: 'select_account' },
    });
  // Without a client of its own a Taskdesk Cloud server uses the Cloud's (the operator's
  // /etc/taskdesk/oauth/google.json `phone`, docs/cloud-clients.md; never in the repository, Google's terms);
  // a self-hosted server has none unless an admin sets one. `off` (or TASKDESK_GOOGLE_CLIENT=off) turns Google off here.
  const own = (android && env.TASKDESK_VAULT_GOOGLE_ANDROID_CLIENT_ID?.trim()) || env.TASKDESK_VAULT_GOOGLE_CLIENT_ID?.trim();
  const g = own?.toLowerCase() === 'off' ? '' : own || savedClient('google') || googleClient(env)?.phone || '';
  if (g) {
    // An iOS client: its redirect is the reversed client ID.
    const rev = g.replace(/\.apps\.googleusercontent\.com$/, '');
    list.push({
      id: 'google',
      name: 'Google (Gmail, Drive, Calendar, Docs)',
      clientId: g,
      authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      redirectUri: `com.googleusercontent.apps.${rev}:/oauthredirect`,
      ...cfg('google'),
      authorizeExtra: { access_type: 'offline', prompt: 'consent select_account' },
    });
  }
  return list;
}

/** A protected account = one protected connector of the person (its name in their kit). A connector at "Asks you"
 *  whose key or sign-in the kit keeps is one too, made on the fly (`kind: 'connector'`, kitAccountsOf): the same
 *  requests, approvals and grants, but an approval mints nothing. */
export type Account = {
  id: string;
  provider: ProviderId | 'connector';
  /** connector: a kit connector at "Asks you" (its credential stays in the kit; nothing on the phone). */
  kind?: 'connector';
  email: string;
  addedAt: number;
  /** The kit connector (e.g. google-private); missing for accounts added before connectors. */
  connector?: string;
  /** Writing was allowed at the sign-in on the phone. */
  write?: boolean;
  /** Level "Never for agents" (Settings › Connectors): no task gets the connector; else it is "Asks you". */
  off?: boolean;
};
export type Call = { at: number; tool: string; status: 'ok' | 'error' | 'refused'; detail?: string };
export type Grant = {
  id: string;
  /** The person whose account it is ('' single-user). */
  person: string;
  taskId: string;
  taskTitle: string;
  account: string;
  mode: Mode;
  reason: string;
  minutes: number;
  createdAt: number;
  state: 'pending' | 'active' | 'denied' | 'ended' | 'expired';
  decidedAt?: number;
  /** End of the access (the shorter of the requested minutes and the token's lifetime). */
  until?: number;
  /** task: the task was archived, deleted or handed to another person; replaced: too many open requests of the task. */
  /** app: End now in the app (web or desktop app, liveaccess.ts). */
  endedBy?: 'phone' | 'app' | 'time' | 'restart' | 'error' | 'team' | 'task' | 'replaced' | 'off' | 'level' | 'moved';
  /** The phone could not make the access after Face ID (the provider refused the sign-in, no network): ended, not
   *  denied; the agent may ask again. */
  error?: string;
  /** The failed request this one asks again for (the person's "Try again" on the phone). */
  retryOf?: string;
  /** A sealed connector (connseal.ts): the key request (sitelogins.ts, kind `secret`) whose approval on one of the
   *  person's devices opens its credential; this grant follows it and is never approved on its own. */
  linked?: string;
  calls: Call[];
};

const FILE = path.join(DATA_DIR, 'vault.json');
/** asks: per person, their kit connectors at "Asks you" (names only; logins.ts keeps it in step with the kit). */
type Saved = { accounts: Record<string, Account[]>; grants: Grant[]; clients?: Partial<Record<ProviderId, string>>; asks?: Record<string, string[]> };
let saved: Saved | null = null;
/** The access of active grants: memory only. */
const tokens = new Map<string, { token: string; scope?: string; cred?: Cred }>();
/** A sealed connector's credential for one approval (connseal.ts): the access token the approving device minted (never
 *  the sign-in itself; docs/security-model.md "Connector sign-ins: the device mints the access token") and the values
 *  of its keys at "Asks you". Memory only, like the tokens. */
export type Cred = { v: number; minted?: { accessToken: string; expiresAt: number; scope?: string; account?: string }; keys?: Record<string, string>; /** what the connector was when sealed (kit/lib/credseal.mjs defOf) */ def?: string };
/** connseal.ts: links a new request of a sealed connector to a key request on the person's devices (its id), or null
 *  for a connector whose credential the kit keeps. */
let linker: ((g: Grant, again?: boolean) => string | null) | null = null;
export const setLinker = (fn: typeof linker) => (linker = fn);
/** The tokens of approvals that just ended, for two minutes (`tokenOk`). Memory only. */
const endedTokens = new Map<string, { token: string; at: number }>();
const ENDED_MS = 2 * 60_000;
/** Kit approvals a restart ended (load): the gateway still holds their credential until told (vaultmcp.ts). */
const restarted: { id: string; person: string; account: string }[] = [];
const waiters = new Map<string, Set<() => void>>();
const listeners = new Set<(g: Grant) => void>();
const listener = (g: Grant) => {
  for (const fn of listeners) fn(g);
};

/** Called on every change of a grant (push, activity rows, the agent's message). */
export function onGrantChange(fn: (g: Grant) => void) {
  listeners.add(fn);
}

function load(): Saved {
  if (saved) return saved;
  try {
    const v = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Saved;
    const clients = v.clients && typeof v.clients === 'object' ? v.clients : undefined;
    const asks = v.asks && typeof v.asks === 'object' ? v.asks : undefined;
    saved = { accounts: v.accounts ?? {}, grants: Array.isArray(v.grants) ? v.grants : [], ...(clients ? { clients } : {}), ...(asks ? { asks } : {}) };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') setAside(FILE, e);
    saved = { accounts: {}, grants: [] };
  }
  for (const g of saved.grants) {
    // Grants from before connectors: read only.
    if (!g.mode) g.mode = 'read';
    if (!Array.isArray(g.calls)) g.calls = [];
    // Calls from before connectors: a path and an HTTP status number; the phone reads tool + 'ok' | 'error'.
    g.calls = g.calls.map((c) => {
      const old = c as unknown as { path?: string; status?: unknown };
      const status = typeof old.status === 'number' ? (old.status >= 200 && old.status < 300 ? 'ok' : 'error') : (c.status ?? 'ok');
      return { at: c.at, tool: c.tool ?? old.path ?? '?', status, ...(c.detail ? { detail: c.detail } : {}) } as Call;
    });
    // A restart forgets every token: what was approved is over. An open request holds none: it stays for the person.
    if (g.state === 'active') {
      Object.assign(g, { state: 'ended', endedBy: 'restart' });
      if (g.linked) restarted.push({ id: g.id, person: g.person, account: g.account });
    }
  }
  return saved;
}

function save() {
  const s = load();
  // The last 200, every open request (they wait for the person, however old) and every live access (it must end).
  if (s.grants.length > 200) {
    const old = s.grants.slice(0, -200).filter((g) => g.state === 'pending' || g.state === 'active');
    s.grants = [...old, ...s.grants.slice(-200)];
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(s, null, 1), { mode: 0o600 });
  fs.renameSync(FILE + '.tmp', FILE);
}

const id = (p: string) => `${p}_${randomBytes(6).toString('hex')}`;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}$/;
const CONNECTOR = /^[a-z0-9][a-z0-9-]{1,39}$/;

/** The person's protected accounts (their sign-in on the phone). */
export function accountsOf(person: string): Account[] {
  return load().accounts[person] ?? [];
}

/** The id of a kit connector's account: stable, so its grants survive a restart and a level change back. */
export const kitAccountId = (connector: string) => `kit_${connector}`;
const kitAccount = (connector: string): Account => ({ id: kitAccountId(connector), provider: 'connector', kind: 'connector', email: '', addedAt: 0, connector, write: true });

/** The person's kit connectors at "Asks you", as accounts (`kind: 'connector'`). */
export function kitAccountsOf(person: string): Account[] {
  return (load().asks?.[person] ?? []).filter((n) => CONNECTOR.test(n)).map(kitAccount);
}

/** Every connector of the person that asks first: the protected accounts, then the kit connectors at "Asks you". */
export function allAccountsOf(person: string): Account[] {
  const own = accountsOf(person);
  return [...own, ...kitAccountsOf(person).filter((k) => !own.some((a) => a.connector === k.connector))];
}

/** A connector as the person reads it: its name, and the address for a protected account. */
export const accountLabel = (a: Pick<Account, 'connector' | 'email' | 'kind'>) => (a.kind === 'connector' ? (a.connector ?? '') : a.connector ? `${a.connector} (${a.email})` : a.email);

/** A kit connector goes to "Asks you" (on) or leaves it (off: its open requests and accesses end now, `level`). */
export function setKitAsk(person: string, connector: string, on: boolean) {
  const have = load().asks?.[person] ?? [];
  syncKitAsks(person, on ? [...new Set([...have, connector])] : have.filter((n) => n !== connector));
}

/** The kit connectors at "Asks you" are exactly these now (the kit's own list, logins.ts). */
export function syncKitAsks(person: string, names: string[]) {
  const s = load();
  const want = [...new Set(names.filter((n) => CONNECTOR.test(n)))].sort();
  const have = s.asks?.[person] ?? [];
  if (want.join() === [...have].sort().join()) return;
  for (const gone of have.filter((n) => !want.includes(n))) {
    const id = kitAccountId(gone);
    for (const g of s.grants) if (g.person === person && g.account === id && (g.state === 'active' || g.state === 'pending')) finish(g, g.state === 'active' ? 'ended' : 'expired', 'level');
  }
  s.asks ??= {};
  if (want.length) s.asks[person] = want;
  else delete s.asks[person];
  save();
}

/** The connector name for a new protected account: provider + a short word from the address (google-private …). */
function connectorName(provider: ProviderId, email: string, label?: unknown, taken: string[] = []): string {
  const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24);
  const fromLabel = typeof label === 'string' ? clean(label) : '';
  const [local, domain = ''] = email.split('@');
  const common = /^(gmail|googlemail|outlook|hotmail|live|msn|web|gmx|icloud|me|yahoo)\./.test(domain);
  const word = fromLabel || clean(common ? local : (domain.split('.')[0] ?? '')) || 'private';
  let name = `${provider}-${word}`.slice(0, 40).replace(/-$/, '');
  for (let n = 2; taken.includes(name); n++) name = `${provider}-${word}-${n}`.slice(0, 40);
  return name;
}

/** Tests only: a phone-held account as an older Taskdesk added it after the sign-in on the phone (nothing adds one
 *  any more; PHONE_ACCOUNTS_UNTIL). `taken`: connector names the person has already. */
export function _addAccount(person: string, provider: unknown, email: unknown, opts: { write?: unknown; label?: unknown; taken?: string[] } = {}): Account {
  if (provider !== 'microsoft' && provider !== 'google') throw new Error('Unknown provider.');
  const mail = String(email ?? '').trim().toLowerCase();
  if (!EMAIL.test(mail)) throw new Error('No valid email address.');
  const s = load();
  const list = (s.accounts[person] ??= []);
  const write = opts.write === true;
  const taken = [...(opts.taken ?? []), ...list.map((a) => a.connector ?? '')];
  const have = list.find((a) => a.email === mail && a.provider === provider);
  if (have) {
    // Signed in again: writing as chosen now, and a connector when it had none.
    have.write = write;
    have.connector ??= connectorName(provider, mail, opts.label, taken);
    save();
    return have;
  }
  const a: Account = { id: id('acc'), provider, email: mail, addedAt: Date.now(), write, connector: connectorName(provider, mail, opts.label, taken) };
  list.push(a);
  save();
  return a;
}

export function removeAccount(person: string, accountId: unknown): Account | undefined {
  const s = load();
  const list = s.accounts[person] ?? [];
  const a = list.find((x) => x.id === accountId);
  if (!a) return undefined;
  s.accounts[person] = list.filter((x) => x !== a);
  for (const g of s.grants) if (g.person === person && g.account === a.id && (g.state === 'active' || g.state === 'pending')) finish(g, g.state === 'active' ? 'ended' : 'denied', 'phone');
  save();
  return a;
}

/**
 * "Sign in again on the server": the phone-held account `connector` is now the kit's own account connector under the
 * same name, at "Asks you" (kit `protect move`; one at "Never for agents" stays there, `--never`). Its phone account
 * goes (open requests and accesses end, `moved`), and the connector asks through the kit's way from now on
 * (`setKitAsk`), so the person keeps the protection they had.
 */
export function movedToServer(person: string, connector: string): Account | undefined {
  const s = load();
  const list = s.accounts[person] ?? [];
  const a = list.find((x) => x.connector === connector);
  if (a) {
    s.accounts[person] = list.filter((x) => x !== a);
    for (const g of s.grants) if (g.person === person && g.account === a.id && (g.state === 'active' || g.state === 'pending')) finish(g, g.state === 'active' ? 'ended' : 'expired', 'moved');
    save();
  }
  setKitAsk(person, connector, a?.off !== true);
  return a;
}

/** The kit's connectors now (`gateway status`): a phone-held account whose kit connector is no longer phone-held (the
 *  move went through in the kit, but Taskdesk stopped before it noted it) is moved here too, so it never shadows the
 *  server's own connector. */
export function settleMoved(person: string, kit: { name: string; protected?: unknown }[]): number {
  let n = 0;
  for (const a of accountsOf(person)) {
    const k = a.connector ? kit.find((c) => c.name === a.connector) : undefined;
    if (k && !k.protected && movedToServer(person, a.connector!)) n++;
  }
  return n;
}

/**
 * A protected connector's level: "Asks you" (each task asks on the phone) or "Never for agents" (`off`: no task gets
 * it, and its open requests and accesses end now). "Fills at once" cannot be: its sign-in lives only on the phone.
 */
export function setAccountLevel(person: string, connector: string, level: 'approval' | 'never'): Account {
  const a = accountOfConnector(person, connector);
  if (!a) throw new Error('No such connector.');
  if (level !== 'approval' && level !== 'never') throw new Error('Its sign-in stays on your phone: "Asks you" or "Never for agents".');
  if (level === 'never') {
    a.off = true;
    for (const g of load().grants) if (g.person === person && g.account === a.id && (g.state === 'active' || g.state === 'pending')) finish(g, g.state === 'active' ? 'ended' : 'expired', 'off');
  } else delete a.off;
  save();
  return a;
}

/** The person's grants for the phone: every open and live one and the last 20 others, newest first; never a token. */
export function grantsOf(person: string): Grant[] {
  sweep();
  const mine = load().grants.filter((g) => g.person === person);
  const over = new Set(mine.filter((g) => g.state !== 'pending' && g.state !== 'active').slice(-20));
  return mine.filter((g) => g.state === 'pending' || g.state === 'active' || over.has(g)).reverse();
}

/** The newest connector request that waited for this key request. */
export const grantOfLogin = (person: string, loginId: string) => load().grants.findLast((g) => g.person === person && g.linked === loginId);

/** Snapshot after the synchronous key handoff. A consumed key alone says nothing about connector access. */
export function connectorResults(person: string, loginId: string) {
  sweep();
  return load().grants
    .filter((g) => g.person === person && g.linked === loginId)
    .map((g) => ({ name: g.account.replace(/^kit_/, ''), mode: g.mode, state: g.state }));
}

export function getGrant(grantId: string): Grant | undefined {
  return load().grants.find((g) => g.id === grantId);
}

/** Resolves an account by id, connector name or email for a person. */
export function findAccount(person: string, ref: string): Account | undefined {
  const r = ref.trim().toLowerCase();
  return allAccountsOf(person).find((a) => a.id === ref || (a.email && a.email === r) || a.connector === r);
}

export function accountOfConnector(person: string, connector: string): Account | undefined {
  return CONNECTOR.test(connector) ? allAccountsOf(person).find((a) => a.connector === connector) : undefined;
}

/** The task's active grant for this person's account that covers the mode (write covers read). */
export function activeGrant(taskId: string, accountId: string, mode: Mode, person: string): Grant | undefined {
  sweep();
  return load().grants.find((g) => g.person === person && g.taskId === taskId && g.account === accountId && g.state === 'active' && (mode === 'read' || g.mode === 'write') && tokens.has(g.id));
}

/** The task's open request for this person's account that covers the mode, if any. */
export function pendingGrant(taskId: string, accountId: string, mode: Mode, person: string): Grant | undefined {
  sweep();
  return load().grants.find((g) => g.person === person && g.taskId === taskId && g.account === accountId && g.state === 'pending' && (mode === 'read' || g.mode === 'write'));
}

export function request(input: { person: string; taskId: string; taskTitle: string; account: Account; mode?: Mode; reason: string; minutes?: number; /** the person's own "Try again" (`retry`) */ again?: boolean }): Grant {
  const reason = input.reason.trim().slice(0, 300);
  if (reason.length < 3) throw new Error('Say what you need the access for (reason).');
  const mode: Mode = input.mode === 'write' ? 'write' : 'read';
  if (mode === 'write' && !input.account.write) throw new Error(`${accountLabel(input.account)} may only be read: writing was not allowed when it was added on the phone. The person can add it again on the phone with writing on.`);
  const minutes = Math.max(5, Math.min(60, Math.round(input.minutes ?? 30)));
  // Open requests never run out: at most MAX_OPEN_PER_TASK per task, a new one closes the oldest.
  const open = load().grants.filter((x) => x.taskId === input.taskId && x.state === 'pending');
  for (const x of open.slice(0, Math.max(0, open.length - MAX_OPEN_PER_TASK + 1))) finish(x, 'expired', 'replaced');
  const g: Grant = {
    id: id('grant'),
    person: input.person,
    taskId: input.taskId,
    taskTitle: input.taskTitle.slice(0, 90),
    account: input.account.id,
    mode,
    reason,
    minutes,
    createdAt: Date.now(),
    state: 'pending',
    calls: [],
  };
  // A sealed connector: its key request first (it may refuse: too many requests of the task).
  if (input.account.kind === 'connector' && linker) {
    const to = linker(g, input.again);
    if (to) g.linked = to;
  }
  load().grants.push(g);
  save();
  listener(g);
  return g;
}

/** At most this many open requests per task. */
export const MAX_OPEN_PER_TASK = 10;
/** The tasks with an open request or a live access (for the check at start, taskapprovals.ts). */
export const openGrantTaskIds = () => [...new Set(load().grants.filter((g) => g.state === 'pending' || g.state === 'active').map((g) => g.taskId))];

/** A failed approval may be tried again (the phone's "Try again") within this time. An open request never runs out. */
const RETRY_MS = 30 * 60_000;

function finish(g: Grant, state: Grant['state'], by?: Grant['endedBy']) {
  g.state = state;
  if (by) g.endedBy = by;
  if (!g.decidedAt) g.decidedAt = Date.now();
  const t = tokens.get(g.id);
  if (t?.cred) endedTokens.set(g.id, { token: t.token, at: Date.now() });
  for (const [id, e] of endedTokens) if (Date.now() - e.at > ENDED_MS) endedTokens.delete(id);
  tokens.delete(g.id);
  wake(g.id);
  listener(g);
}

/** Ends what ran out: active grants at their end (open requests wait for the person). */
export function sweep(now = Date.now()) {
  let changed = false;
  for (const g of load().grants) {
    if (g.state === 'active' && (g.until ?? 0) <= now) {
      finish(g, 'ended', 'time');
      changed = true;
    }
  }
  if (changed) save();
}

/** The phone approved (after Face ID) and sends the access token it minted. A kit connector's approval (`kind:
 *  'connector'`) carries none: its key or sign-in stays in the kit, and the approval's own random token is only the
 *  key of this grant's calls to the gateway. */
export function approve(person: string, grantId: string, accessToken: unknown, expiresIn: unknown, scope?: unknown, cred?: Cred, linkedOk = false): Grant {
  const g = getGrant(grantId);
  if (!g || g.person !== person) throw new Error('No such request.');
  if (g.state !== 'pending') throw new Error(`This request is ${g.state} already.`);
  // A linked connector opens only through its key request on one of the person's devices (connseal.ts), never here.
  if (g.linked && !cred && !linkedOk) throw new Error('This connector is sealed to your devices: approve its request with Face ID or Touch ID (Passwords › Requests).');
  if (g.account.startsWith('kit_')) {
    if (!kitAccountsOf(person).some((a) => a.id === g.account)) throw new Error('This connector no longer asks you: its level changed.');
    accessToken = randomBytes(24).toString('hex');
    expiresIn = 24 * 3600;
    scope = undefined;
  }
  if (typeof accessToken !== 'string' || accessToken.length < 20 || accessToken.length > 16_000) throw new Error('No access token.');
  const life = Math.max(60, Math.min(Number(expiresIn) || 3600, 24 * 3600)) * 1000;
  const now = Date.now();
  g.state = 'active';
  g.decidedAt = now;
  // A minute of margin before the provider's own end.
  g.until = now + Math.min(g.minutes * 60_000, life - 60_000);
  tokens.set(g.id, { token: accessToken, ...(typeof scope === 'string' && scope.length < 4000 ? { scope } : {}), ...(cred ? { cred } : {}) });
  save();
  wake(g.id);
  listener(g);
  return g;
}

export function deny(person: string, grantId: string): Grant {
  const g = getGrant(grantId);
  if (!g || g.person !== person) throw new Error('No such request.');
  if (g.state === 'pending') {
    finish(g, 'denied', 'phone');
    save();
  }
  return g;
}

/** Ends a task's open requests and accesses whose account it may no longer use (a person left a Bot's team, the Bot
 *  ended): `keep` says which (person, account) pairs stay. */
export function endForTask(taskId: string, keep: (person: string, accountId: string) => boolean): number {
  let n = 0;
  for (const g of load().grants) {
    if (g.taskId !== taskId || (g.state !== 'active' && g.state !== 'pending') || keep(g.person, g.account)) continue;
    finish(g, g.state === 'active' ? 'ended' : 'expired', 'team');
    n++;
  }
  if (n) save();
  return n;
}

export function end(person: string, grantId: string, by: 'phone' | 'app' = 'phone'): Grant {
  const g = getGrant(grantId);
  if (!g || g.person !== person) throw new Error('No such access.');
  if (g.state === 'active') {
    finish(g, 'ended', by);
    save();
  } else if (g.state === 'pending') {
    finish(g, 'denied', 'phone');
    save();
  }
  return g;
}

/** The phone could not make the access after Face ID: the request ends with why, it is not denied. */
export function fail(person: string, grantId: string, error: unknown): Grant {
  const g = getGrant(grantId);
  if (!g || g.person !== person) throw new Error('No such request.');
  if (g.state === 'pending') {
    g.error = readableConnectorError(error).text.slice(0, 300);
    finish(g, 'ended', 'error');
    save();
  }
  return g;
}

/** The person's "Try again" after a failed approval: the same request once more, as a new one. */
export function retry(person: string, grantId: string, now = Date.now()): Grant {
  const g = getGrant(grantId);
  if (!g || g.person !== person) throw new Error('No such request.');
  if (g.state !== 'ended' || g.endedBy !== 'error' || now - (g.decidedAt ?? g.createdAt) > RETRY_MS) throw new Error('This request cannot be tried again: the agent asks again if it still needs it.');
  // Also the agent's own next request, when it asked again first.
  const open = load().grants.find((x) => x.state === 'pending' && x.person === person && x.taskId === g.taskId && x.account === g.account && x.mode === g.mode);
  if (open) return open;
  const account = allAccountsOf(person).find((a) => a.id === g.account);
  if (!account) throw new Error('This account is no longer set up.');
  const copy = request({ person, taskId: g.taskId, taskTitle: g.taskTitle, account, mode: g.mode, reason: g.reason, minutes: g.minutes, again: true });
  copy.retryOf = g.id;
  save();
  return copy;
}

function wake(grantId: string) {
  for (const fn of waiters.get(grantId) ?? []) fn();
  waiters.delete(grantId);
}

/** Requests a tool call waits for right now (a tool call of the connector, `protected_access`): their decision comes
 *  back as that call's result, so the agent gets no message about it (tools.ts). How many calls wait, per request. */
const waiting = new Map<string, number>();
export const grantWaited = (grantId: string) => waiting.has(grantId);

/** Waits until the request is decided or `ms` passed; returns the grant as it is then. */
export function waitFor(grantId: string, ms: number): Promise<Grant | undefined> {
  const g = getGrant(grantId);
  if (!g || g.state !== 'pending') return Promise.resolve(g);
  waiting.set(grantId, (waiting.get(grantId) ?? 0) + 1);
  // Counted until after the decision's listener ran (it runs right after `wake`, before this settles).
  const unwait = () => {
    const n = (waiting.get(grantId) ?? 1) - 1;
    if (n > 0) waiting.set(grantId, n);
    else waiting.delete(grantId);
  };
  return new Promise<Grant | undefined>((resolve) => {
    const done = () => {
      clearTimeout(t);
      waiters.get(grantId)?.delete(done);
      resolve(getGrant(grantId));
    };
    const t = setTimeout(done, ms);
    t.unref?.();
    if (!waiters.has(grantId)) waiters.set(grantId, new Set());
    waiters.get(grantId)!.add(done);
  }).finally(unwait);
}

/** The access of an active grant, for the gateway call (never logged, never returned to anyone else). */
export function accessOf(grantId: string): { token: string; scope?: string; cred?: Cred; until: number } | null {
  const g = getGrant(grantId);
  const t = tokens.get(grantId);
  if (!g || g.state !== 'active' || !t) return null;
  return { ...t, until: g.until ?? Date.now() };
}

/** Whether this is the approval's own token: while it runs, or for two minutes after it ended. */
export function tokenOk(grantId: string, token: string): boolean {
  const t = tokens.get(grantId)?.token ?? (Date.now() - (endedTokens.get(grantId)?.at ?? 0) <= ENDED_MS ? endedTokens.get(grantId)?.token : undefined);
  return !!t && t.length === token.length && timingSafeEqual(Buffer.from(t), Buffer.from(token));
}

/** Sealed connectors' approvals a restart ended, once (their gateway drops what it still holds, vaultmcp.ts). */
export const takeRestarted = () => {
  load();
  return restarted.splice(0);
};

/** The approving device refreshed a sealed connector's access token during the approval (connseal.ts remintFor): the
 *  approval goes on with the new one. */
export function renewMinted(grantId: string, minted: NonNullable<Cred['minted']>): boolean {
  const g = getGrant(grantId);
  const t = tokens.get(grantId);
  if (!g || g.state !== 'active' || !t?.cred) return false;
  t.cred = { ...t.cred, minted };
  return true;
}

/** Logs one tool call of a grant for the phone. */
export function logCall(grantId: string, call: Omit<Call, 'at'>) {
  const g = getGrant(grantId);
  if (!g) return;
  g.calls.push({ at: Date.now(), ...call, ...(call.detail ? { detail: call.detail.slice(0, 200) } : {}) });
  if (g.calls.length > 500) g.calls.splice(0, g.calls.length - 500);
  save();
  listener(g);
}

/** The task is archived, deleted or handed over to another person: its open requests close, its accesses end. */
export function endTaskGrants(taskId: string): number {
  const open = load().grants.filter((g) => g.taskId === taskId && (g.state === 'active' || g.state === 'pending'));
  for (const g of open) finish(g, g.state === 'active' ? 'ended' : 'expired', 'task');
  if (open.length) save();
  return open.length;
}

/** The provider refused the token: the grant is over. */
export function revokeGrant(grantId: string) {
  const g = getGrant(grantId);
  if (g?.state === 'active') {
    finish(g, 'ended', 'time');
    save();
  }
}

/** For tests. */
export function _reset() {
  saved = { accounts: {}, grants: [] };
  tokens.clear();
  endedTokens.clear();
  waiters.clear();
}
export const _file = FILE;
