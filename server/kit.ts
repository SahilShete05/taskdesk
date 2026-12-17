// Multiplayer: a person's connectors, keys and connector logins live in their own taskdesk (their Linux user,
// their ~/.config/taskdesk, their gateway). Taskdesk never reads those files; it runs the kit as the person
// through the run-as wrapper (mode `kit`) and reads its JSON. The kit prints names and states only, never a key or
// token. A key value goes in on stdin (`secret set NAME --stdin`), never in argv: command lines are readable by
// every user on the machine.
import { randomUUID } from 'node:crypto';
import type { Person } from './people.ts';
import { runAs, stopRunAs } from './runas.ts';
import { rememberSignin } from './oauthcallback.ts';

export type KitPerson = Pick<Person, 'id' | 'linuxUser'>;

/** The person's home on the server (the wrapper only accepts a cwd inside it). */
export const kitHome = (p: Pick<Person, 'linuxUser'>) => `/home/${p.linuxUser}`;

export class KitError extends Error {
  readonly code: number | null;
  constructor(message: string, code: number | null) {
    super(message);
    this.code = code;
  }
}

const TIMEOUT = 60_000;
/** Searching and adding may reach the network (registry, directory). */
const SLOW_TIMEOUT = 120_000;
const MAX_OUT = 4 * 1024 * 1024;

type RunOpts = { stdin?: string; timeoutMs?: number; onStdout?: (chunk: string) => void; signal?: AbortSignal };

/** Runs `taskdesk <args>` as the person. Resolves with the exit code and output; rejects on a timeout. */
function runKit(person: KitPerson, args: string[], opts: RunOpts = {}): Promise<{ code: number | null; stdout: string; stderr: string }> {
  if (opts.signal?.aborted) return Promise.reject(new KitError('The kit request was cancelled.', null));
  const unit = `td-kit-${person.id}-${randomUUID().slice(0, 8)}`.slice(0, 63);
  return new Promise((resolve, reject) => {
    let child: ReturnType<typeof runAs>;
    try {
      child = runAs(person, 'kit', args, { cwd: kitHome(person), unit });
    } catch (e) {
      reject(new KitError((e as Error).message, null));
      return;
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, opts.timeoutMs ?? TIMEOUT);
    // Stopped from outside: the whole unit ends (the kit's own SIGTERM handler tidies up).
    const stop = () => void stopRunAs(child.unit).catch(() => child.kill('SIGTERM'));
    opts.signal?.addEventListener('abort', stop, { once: true });
    const cleanup = () => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', stop);
    };
    child.stdout!.setEncoding('utf8').on('data', (d: string) => {
      if (stdout.length < MAX_OUT) stdout += d;
      opts.onStdout?.(d);
    });
    child.stderr!.setEncoding('utf8').on('data', (d: string) => {
      if (stderr.length < 64 * 1024) stderr += d;
    });
    child.on('error', (e) => {
      cleanup();
      reject(new KitError(`taskdesk could not start: ${e.message}`, null));
    });
    child.on('close', (code) => {
      cleanup();
      if (timedOut) reject(new KitError(`taskdesk ${args[0] ?? ''} took too long`, null));
      else resolve({ code, stdout, stderr });
    });
    // Whatever goes in: the value of a key, or nothing. Never a newline added: the kit keeps the input as it is.
    child.stdin!.end(opts.stdin ?? '');
  });
}

/** The kit's message for a failed command: its last error line (the kit never prints a key value). */
function failure(args: string[], r: { code: number | null; stdout: string; stderr: string }): KitError {
  const line = (r.stderr || r.stdout).trim().split('\n').filter(Boolean).pop() ?? '';
  const msg = line.replace(/^(Error: |taskdesk: )/, '').slice(0, 300);
  if (r.code === 2 && /refus|not allowed|unknown/i.test(r.stderr)) return new KitError(`The server refused to run taskdesk for this person (${msg})`, r.code);
  return new KitError(msg || `taskdesk ${args[0] ?? ''} failed (exit ${r.code})`, r.code);
}

/** Runs `taskdesk <args> --json` as the person and returns the parsed JSON. A JSON {ok:false,error} is an error. */
export async function kitJson(person: KitPerson, args: string[], opts: RunOpts = {}): Promise<unknown> {
  const full = [...args, '--json'];
  const r = await runKit(person, full, opts);
  let parsed: unknown;
  try {
    parsed = JSON.parse(r.stdout);
  } catch {
    if (r.code !== 0) throw failure(full, r);
    throw new KitError(`taskdesk ${args[0] ?? ''} did not print JSON (is the kit on the server up to date?)`, r.code);
  }
  if (r.code !== 0) {
    const err = parsed && typeof parsed === 'object' && 'error' in parsed ? String((parsed as { error: unknown }).error).slice(0, 300) : null;
    throw err ? new KitError(err, r.code) : failure(full, r);
  }
  return parsed;
}

/** Runs a kit command without JSON output (add, remove, search, secret set/rm, apply); returns stdout. */
export async function kitText(person: KitPerson, args: string[], opts: RunOpts = {}): Promise<string> {
  const r = await runKit(person, args, opts);
  if (r.code !== 0) throw failure(args, r);
  return r.stdout;
}

// --- What Taskdesk asks of a person's kit -------------------------------------------------------------------

export type KitConnector = {
  name: string;
  type?: string;
  kind: 'local' | 'key' | 'login' | 'open';
  state: 'registered' | 'not registered' | 'waiting';
  waitsFor: string[];
  describe?: string;
  email?: string;
  protected?: boolean;
  /** Level "Never for agents": turned off for agents (kit/lib/connectors.mjs setLevel). */
  off?: boolean;
  /** Level "Asks you": a task gets it only after the person approves (server/vaultmcp.ts), not from ~/.claude.json. */
  asks?: boolean;
  // from `gateway status` (login connectors)
  signedIn?: boolean;
  expiresAt?: string;
  renews?: boolean;
  refreshedAt?: string;
};
/** A login connector's state from the kit: ok, error (the last renewal or call failed), expired, needs-login. */
export type LoginState = 'ok' | 'error' | 'expired' | 'needs-login';
export type GatewayStatus = {
  person: string;
  port: number;
  connectors: {
    name: string;
    kind: string;
    signedIn?: boolean;
    state?: LoginState;
    error?: string;
    errorAt?: string;
    expiresAt?: string;
    renews?: boolean;
    refreshedAt?: string;
    /** Names of the stored keys it uses (kit service `taskdesk`). */
    keys?: string[];
    /** The Google/Microsoft account it signs in to. */
    email?: string;
    /** Its sign-in lives on the person's iPhone (the provider, e.g. google). */
    protected?: string;
    /** "Never for agents" (turned off for agents) or "Asks you" (kit/lib/connectors.mjs setLevel). */
    level?: 'never' | 'approval';
    /** A Google account whose sign-in the kit keeps here: Taskdesk can sign it in again (googlesignin.ts). */
    loginable?: boolean;
    /** A Microsoft account whose sign-in the kit keeps here: Taskdesk signs it in with a device code (msdevice.ts). */
    codeLogin?: boolean;
    /** When it was last signed in through the browser, and for how many days at most (kit/lib/signin.mjs). */
    signedInAt?: string;
    maxAgeDays?: number;
    /** Its sign-in is sealed to the person's devices (connseal.ts), none in the clear here. */
    sealed?: boolean;
    /** A sign-in in the clear at "Asks you": Taskdesk seals it next (connseal.ts sealWaiting). */
    clear?: boolean;
    /** Its names before a rename while sealed, newest last: Taskdesk moves the seal to this name (connseal.ts). */
    was?: string[];
    /** Set by Taskdesk (logins.ts withSeal): sealed to devices of which none is linked now. */
    locked?: boolean;
    /** Set by Taskdesk (logins.ts withSeal): its unseal to "Fills at once" waits for an approval on a device. */
    unsealing?: boolean;
    /** Set by Taskdesk (logins.ts withSeal): its last "Sign in again" failed while its old seal still works. */
    signinFailed?: { error: string; at: string };
  }[];
};
/** A stored key (never its value): its service (Keychain style; `taskdesk` for connector keys), when it was stored, its last check. */
export type SecretItem = { service: string; name: string; level?: 'free' | 'approval' | 'never'; updatedAt?: string; checkable?: boolean; check?: { ok: boolean | null; at: string; detail?: string } };
export type SearchHit = { id: string; trust: string; how: string; title: string; description: string };

/** A connector name as the kit makes them (slugs, `notion-work`). Kept loose for connectors named before
 *  NEW_CONNECTOR_NAME; a new one is held to that. */
export const CONNECTOR_NAME = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
/** The name of a new connector: what the kit takes (kit/lib/connectors.mjs NAME_RULE) and the gateway's path serves. */
export const NEW_CONNECTOR_NAME = /^[a-z0-9][a-z0-9-]{0,79}$/;
/** A key name: upper case, digits, underscore. */
export const KEY_NAME = /^[A-Z][A-Z0-9_]{0,99}$/;
/** The person's gateway key: their Mac and their agents use it; Taskdesk never changes or deletes it. */
export const GATEWAY_KEY = 'TASKDESK_KIT_GATEWAY_TOKEN';

const objects = (v: unknown, key: string): Record<string, unknown>[] => {
  const list = v && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined;
  return Array.isArray(list) ? list.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : [];
};
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

export async function gatewayStatus(person: KitPerson): Promise<GatewayStatus> {
  const j = await kitJson(person, ['gateway', 'status']);
  const o = (j && typeof j === 'object' ? j : {}) as Record<string, unknown>;
  return {
    person: str(o.person) ?? person.id,
    port: typeof o.port === 'number' ? o.port : 0,
    connectors: objects(j, 'connectors').map((c) => ({
      name: String(c.name),
      kind: String(c.kind ?? ''),
      ...(typeof c.signedIn === 'boolean' ? { signedIn: c.signedIn } : {}),
      ...(c.state === 'ok' || c.state === 'error' || c.state === 'expired' || c.state === 'needs-login' ? { state: c.state } : {}),
      ...(str(c.error) ? { error: str(c.error)!.slice(0, 300) } : {}),
      ...(str(c.errorAt) ? { errorAt: str(c.errorAt) } : {}),
      ...(str(c.expiresAt) ? { expiresAt: str(c.expiresAt) } : {}),
      ...(typeof c.renews === 'boolean' ? { renews: c.renews } : {}),
      ...(str(c.refreshedAt) ? { refreshedAt: str(c.refreshedAt) } : {}),
      ...(Array.isArray(c.keys) ? { keys: c.keys.filter((k): k is string => typeof k === 'string' && KEY_NAME.test(k)) } : {}),
      ...(str(c.email) ? { email: str(c.email)!.slice(0, 200) } : {}),
      ...(c.protected ? { protected: typeof c.protected === 'string' ? c.protected : 'yes' } : {}),
      ...(c.level === 'never' || c.level === 'approval' ? { level: c.level as 'never' | 'approval' } : {}),
      ...(c.loginable === true ? { loginable: true } : {}),
      ...(str(c.signedInAt) ? { signedInAt: str(c.signedInAt) } : {}),
      ...(typeof c.maxAgeDays === 'number' && c.maxAgeDays > 0 ? { maxAgeDays: c.maxAgeDays } : {}),
      ...(c.sealed === true ? { sealed: true } : {}),
      ...(c.clear === true ? { clear: true } : {}),
      ...(Array.isArray(c.was) ? { was: c.was.filter((n): n is string => typeof n === 'string' && CONNECTOR_NAME.test(n)).slice(-5) } : {}),
    })),
  };
}

/** What a connector waits for: the kit's list, plus the keys the gateway names that are not stored (none when the
 *  stored keys are unknown, or for a protected connector). */
export function waitsForOf(listed: string[], status: { keys?: string[]; protected?: string } | undefined, have: Set<string> | null): string[] {
  if (!have || status?.protected) return listed;
  return [...listed, ...(status?.keys ?? []).filter((k) => !have.has(k) && !listed.includes(k))];
}

/** The person's connectors with their state, and for login connectors whether the gateway is signed in. */
export async function listConnectors(person: KitPerson, withStatus = true): Promise<KitConnector[]> {
  const [list, status, stored] = await Promise.all([
    kitJson(person, ['list']),
    withStatus ? gatewayStatus(person).catch(() => null) : null,
    withStatus ? keyNames(person).catch(() => null) : null,
  ]);
  const logins = new Map((status?.connectors ?? []).map((c) => [c.name, c]));
  // The kit's own list does not name a key the gateway still needs (it only knows the gateway key there): the
  // gateway's key names that are not stored yet are what the connector waits for (the Connect button asks for them).
  const have = stored ? new Set(stored.names) : null;
  return objects(list, 'connectors')
    .filter((c) => typeof c.name === 'string')
    .map((c) => {
      const s = logins.get(c.name as string);
      // open: a server that answers without a sign-in (the gateway's status says so): nothing to sign in to.
      const kind = c.kind === 'local' || c.kind === 'key' ? c.kind : s?.kind === 'open' ? 'open' : 'login';
      const listed = Array.isArray(c.waitsFor) ? c.waitsFor.filter((x): x is string => typeof x === 'string') : [];
      const waitsFor = waitsForOf(listed, s, have);
      const state = waitsFor.length || c.state === 'waiting' ? 'waiting' : c.state === 'registered' ? 'registered' : 'not registered';
      return {
        name: c.name as string,
        ...(str(c.type) ? { type: str(c.type) } : {}),
        kind,
        state,
        waitsFor,
        ...(str(c.describe) ? { describe: str(c.describe) } : {}),
        ...(str(c.email) ? { email: str(c.email) } : {}),
        // A protected connector is never registered in ~/.claude.json (its sign-in lives on the iPhone): not "Not set up".
        ...(s?.protected ? { protected: true } : {}),
        ...(c.state === 'off' || c.level === 'never' ? { off: true } : {}),
        ...(c.state === 'asks' || c.level === 'approval' ? { asks: true } : {}),
        ...(s && kind === 'login'
          ? { signedIn: !!s.signedIn, ...(s.expiresAt ? { expiresAt: s.expiresAt } : {}), ...(s.renews !== undefined ? { renews: s.renews } : {}), ...(s.refreshedAt ? { refreshedAt: s.refreshedAt } : {}) }
          : {}),
      } satisfies KitConnector;
    });
}

/**
 * `taskdesk search` has no JSON yet: its lines are "<id padded to 34> <trust padded to 9> <how padded to 6> <title> · <description>".
 * Words starting with "-" are dropped, so a search can never pass a flag.
 */
export async function searchConnectors(person: KitPerson, query: string): Promise<SearchHit[]> {
  const words = query
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w && !w.startsWith('-') && !/[\0\r\n]/.test(w))
    .slice(0, 8);
  if (!words.length) return [];
  const out = await kitText(person, ['search', ...words], { timeoutMs: SLOW_TIMEOUT });
  return parseSearch(out);
}

export function parseSearch(out: string): SearchHit[] {
  const hits: SearchHit[] = [];
  for (const line of out.split('\n')) {
    const m = /^(\S+)\s+(tested|anthropic|vendor|community|proxy)\s+(recipe|local|key|login)\s+(.*)$/.exec(line.trimEnd());
    if (!m) continue;
    const [title, ...rest] = m[4].split(' · ');
    hits.push({ id: m[1], trust: m[2], how: m[3], title: title.trim(), description: rest.join(' · ').trim() });
  }
  return hits;
}

/** What `add` accepts: a connector id from the search, or an https URL of an MCP server. */
export function addInput(input: string): string | null {
  const s = input.trim();
  if (CONNECTOR_NAME.test(s) || /^[a-z0-9][a-z0-9._/-]{0,199}$/i.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' && !u.username && !u.password && s.length <= 500) return u.toString();
  } catch {
    // not a URL
  }
  return null;
}

export async function addConnector(person: KitPerson, input: string, opts: { name?: string } = {}): Promise<string> {
  const what = addInput(input);
  if (!what) throw new KitError('Pick a connector from the search, or give an https address of an MCP server.', null);
  if (opts.name !== undefined && !NEW_CONNECTOR_NAME.test(opts.name)) throw new KitError('A name has lower-case letters, digits and dashes only.', null);
  // No terminal: the kit does not ask for keys; the connector waits for them (set them in Keys, it is applied then).
  return kitText(person, ['add', what, ...(opts.name ? ['--name', opts.name] : [])], { timeoutMs: SLOW_TIMEOUT });
}

export async function removeConnector(person: KitPerson, name: string): Promise<string> {
  if (!CONNECTOR_NAME.test(name)) throw new KitError('No such connector.', null);
  return kitText(person, ['remove', name]);
}

/** Names of the person's keys (never values). */
export async function keyNames(person: KitPerson): Promise<{ backend: string; names: string[] }> {
  const j = (await kitJson(person, ['secret', 'list'])) as { backend?: unknown; names?: unknown };
  return { backend: str(j?.backend) ?? 'file', names: Array.isArray(j?.names) ? j.names.filter((n): n is string => typeof n === 'string') : [] };
}

/** Stores a key (value on stdin), then registers the connectors that waited for it. */
export async function setKey(person: KitPerson, name: string, value: string): Promise<void> {
  if (!KEY_NAME.test(name)) throw new KitError('A key name has upper-case letters, digits and underscores only.', null);
  if (name === GATEWAY_KEY) throw new KitError(`${GATEWAY_KEY} is your gateway key; change it with taskdesk export-to from your Mac.`, null);
  if (typeof value !== 'string' || !value.trim()) throw new KitError('The key is empty.', null);
  if (value.length > 64 * 1024 || value.includes('\0')) throw new KitError('That is not a key.', null);
  await kitText(person, ['secret', 'set', name, '--stdin'], { stdin: value });
  await kitText(person, ['apply']).catch(() => '');
}

export async function deleteKey(person: KitPerson, name: string): Promise<void> {
  if (!KEY_NAME.test(name)) throw new KitError('No such key.', null);
  if (name === GATEWAY_KEY) throw new KitError(`${GATEWAY_KEY} is your gateway key; without it no agent reaches your connectors.`, null);
  await kitText(person, ['secret', 'rm', name]);
}

/** Starts a connector sign-in for the gateway. Returns the address to send the browser to. */
export async function loginStart(person: KitPerson, name: string, redirect: string, clientId?: string): Promise<{ url: string; expiresAt?: string }> {
  if (!CONNECTOR_NAME.test(name)) throw new KitError('No such connector.', null);
  const args = ['gateway', 'login', name, '--start', '--redirect', redirect];
  // The server's own client metadata document (CIMD), when it serves one at this address (signinreturn.ts).
  if (clientId) args.push('--client-id', clientId);
  const j = (await kitJson(person, args)) as { url?: unknown; expiresAt?: unknown };
  const url = str(j?.url);
  if (!url || !/^https:\/\//.test(url)) throw new KitError('taskdesk did not return a sign-in address.', null);
  rememberSignin(url, person.id, name);
  return { url, ...(str(j.expiresAt) ? { expiresAt: str(j.expiresAt) } : {}) };
}

/** Finishes it with the full address the browser came back to (the code is single-use and needs the kit's PKCE verifier). */
export async function loginFinish(person: KitPerson, name: string, callback: string): Promise<{ ok: boolean; error?: string }> {
  if (!CONNECTOR_NAME.test(name)) return { ok: false, error: 'No such connector.' };
  try {
    const j = (await kitJson(person, ['gateway', 'login', name, '--finish', callback])) as { ok?: unknown; error?: unknown };
    return j?.ok === true ? { ok: true } : { ok: false, error: str(j?.error) ?? 'The sign-in did not finish.' };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/**
 * `taskdesk login <name> --fresh` for a Google account (googlesignin.ts): it prints Google's sign-in address, waits
 * up to 5 min for the browser to come back to its localhost page, then calls the connector and prints "<name> works".
 * onLine gets each line of its output as it comes.
 */
export async function googleLogin(person: KitPerson, name: string, onLine: (line: string) => void, signal?: AbortSignal): Promise<{ ok: boolean; error?: string }> {
  if (!CONNECTOR_NAME.test(name)) return { ok: false, error: 'No such connector.' };
  let buf = '';
  const r = await runKit(person, ['login', name, '--fresh'], {
    timeoutMs: 7 * 60_000,
    signal,
    onStdout: (chunk) => {
      buf += chunk;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        onLine(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    },
  });
  if (buf) onLine(buf);
  if (r.code === 0 && /\bworks\b/.test(r.stdout)) return { ok: true };
  return { ok: false, error: failure(['login'], r).message };
}

// --- Logins page: keys of every service, checks ---------------------------------------------------------------

/** A key's service (Keychain style) and name, as the kit accepts them. */
export const SERVICE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
export const ITEM_NAME = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,199}$/;
export const KIT_SERVICE = 'taskdesk';

/** Every stored key with its service, date and last check (names only). */
export async function secretItems(person: KitPerson): Promise<SecretItem[]> {
  const j = await kitJson(person, ['secret', 'list']);
  return objects(j, 'items')
    .filter((i) => typeof i.service === 'string' && typeof i.name === 'string')
    .map((i) => {
      const c = i.check && typeof i.check === 'object' ? (i.check as Record<string, unknown>) : null;
      return {
        service: i.service as string,
        name: i.name as string,
        ...(i.level === 'free' || i.level === 'approval' || i.level === 'never' ? { level: i.level } : {}),
        ...(str(i.updatedAt) ? { updatedAt: str(i.updatedAt) } : {}),
        ...(typeof i.checkable === 'boolean' ? { checkable: i.checkable } : {}),
        ...(c && str(c.at) ? { check: { ok: c.ok === true ? true : c.ok === false ? false : null, at: str(c.at)!, ...(str(c.detail) ? { detail: str(c.detail)!.slice(0, 200) } : {}) } } : {}),
      };
    });
}

/** Stores a key of any service from its value (stdin). The kit's own connector keys go through setKey (rules, apply). */
export async function setSecretItem(person: KitPerson, service: string, name: string, value: string): Promise<void> {
  if (service === KIT_SERVICE) return setKey(person, name, value);
  if (!SERVICE_NAME.test(service) || !ITEM_NAME.test(name)) throw new KitError('No such key.', null);
  if (typeof value !== 'string' || !value.trim()) throw new KitError('The key is empty.', null);
  if (value.length > 64 * 1024 || value.includes('\0')) throw new KitError('That is not a key.', null);
  await kitText(person, ['secret', 'set', name, '--service', service, '--stdin'], { stdin: value });
}

/** One cheap request with the key (the kit knows how); ok null: no check known or the service was not reachable. */
export async function checkSecretItem(person: KitPerson, service: string, name: string): Promise<{ ok: boolean | null; detail: string; at: string }> {
  if (!SERVICE_NAME.test(service) || !ITEM_NAME.test(name)) throw new KitError('No such key.', null);
  const j = (await kitJson(person, ['secret', 'check', name, '--service', service], { timeoutMs: SLOW_TIMEOUT })) as Record<string, unknown>;
  return { ok: j?.ok === true ? true : j?.ok === false ? false : null, detail: str(j?.detail) ?? '', at: str(j?.at) ?? new Date().toISOString() };
}

/** An MCP initialize through the person's own gateway (a renewal happens there if due). */
export async function checkConnector(person: KitPerson, name: string): Promise<{ ok: boolean; error?: string }> {
  if (!CONNECTOR_NAME.test(name)) throw new KitError('No such connector.', null);
  try {
    const j = (await kitJson(person, ['gateway', 'check', name], { timeoutMs: SLOW_TIMEOUT })) as Record<string, unknown>;
    return j?.ok === true ? { ok: true } : { ok: false, error: str(j?.error) ?? 'The check failed.' };
  } catch (e) {
    if (e instanceof KitError && e.code !== null) return { ok: false, error: e.message };
    throw e;
  }
}
