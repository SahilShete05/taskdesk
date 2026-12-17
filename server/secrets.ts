// Secrets (docs/secrets.md): the keys programs and agents use (API keys, tokens, OAuth client ids and secrets, model
// provider keys, bot tokens), kept as items of kind `secret` in the person's own vaults (pwstore.ts). This module is
// the one place that reads, writes and lists them, for everything:
//
//   - the kit (`taskdesk secret get|set|rm|list|check`, headers, run, the gateway) through /kitapi (kitapi.ts),
//   - the service's own uses (model provider keys, voice keys, messenger bot tokens): `serverSecret`,
//   - Settings › Passwords and keys › Keys (routes/secrets.ts).
//
// A secret has the level of its vault, the same three as passwords: "Fills at once" (free: an agent's read gets the
// value), "Asks you" (approval: an agent's read in a task asks for Face ID / Touch ID, sitelogins.ts requestSecret),
// "Never for agents" (never: no agent and no program gets it; only the person's devices hold its key).
//
// Older stores (the kit's Keychain / secrets.json, the server's provider key files, the messengers' secret.json) are
// read only as a fallback while the move into the vaults (secretmigrate.ts) has not run; Taskdesk never writes them
// again. They go with OLD_STORES_UNTIL.
import { getTask } from './store.ts';
import { isMultiplayer } from './people.ts';
import { caps } from './mode.ts';
import { type Level, type StoredItem, type StoredVault, CRED_SERVICE, DEFAULT_SERVICE, KIT_OWN, LEVELS, OWN_SERVICES, SECRET_NAME, SECRET_SERVICE, archivedSecretOf, reservedSecret, createVault, deleteItem, hasDevice, moveItem, noteSecret, openSecretValue, putItem, secretItemsOf, storedVaults } from './pwstore.ts';
import { activeSecretValue, requestSecret, waitForLogin, getLoginGrant } from './sitelogins.ts';
import { readProviderKey } from './tokenstore.ts';
import { keychainRead, setLocalOnly } from '../kit/lib/secrets.mjs';
import { mcpTokenOk } from './authz.ts';
import { checkFor, headersFor, unreachable, verdict } from '../kit/lib/secretcheck.mjs';

// This process is the service: it reads its vaults itself; the kit's functions it imports must never call it back.
setLocalOnly(true);

/** The older stores are read (never written) until this date; then the fallback and the old files go (a later
 *  release removes them, per the rename rule in CLAUDE.md). */
export const OLD_STORES_UNTIL = '2027-06-30';
export const oldStoresRead = (now = Date.now()) => now < Date.parse(`${OLD_STORES_UNTIL}T00:00:00Z`);

// The service of the kit's keys, the kit's own entries, Taskdesk's own services and the connector sign-ins' service
// live in pwstore.ts (its putItem refuses them too); exported here as before.
export { CRED_SERVICE, DEFAULT_SERVICE, KIT_OWN, OWN_SERVICES };
/** The name a new secrets vault gets per level (the person may rename it; found again by its secrets). */
const VAULT_NAMES: Record<Level, string> = { free: 'Keys', approval: 'Keys (asks you)', never: 'Keys (never for agents)' };

export type Found = { vault: StoredVault; item: StoredItem };
const meta = (f: Found) => f.item.secret!;

/** A person's key in pwstore (single-user: ''). */
export const pw = (person: string | null | undefined) => (isMultiplayer() ? (person ?? '') : '');

export function checkName(name: unknown, service: unknown = DEFAULT_SERVICE, own = false): { name: string; service: string } {
  const n = typeof name === 'string' ? name.trim() : '';
  const s = typeof service === 'string' && service.trim() ? service.trim() : DEFAULT_SERVICE;
  if (!SECRET_NAME.test(n)) throw new Error('A secret name has letters, digits and . _ @ - only (like LINEAR_API_KEY).');
  if (!SECRET_SERVICE.test(s)) throw new Error('Not a service name.');
  const reserved = reservedSecret(n, s, own);
  if (reserved) throw new Error(reserved);
  return { name: n, service: s };
}

/** The live secret with this name and service: in the most protected vault first, when two hold the same name. */
export function findSecret(person: string, name: string, service = DEFAULT_SERVICE): Found | null {
  const rank: Record<Level, number> = { never: 0, approval: 1, free: 2 };
  const all = secretItemsOf(person).filter(({ item }) => item.secret!.name === name && item.secret!.service === service);
  all.sort((a, b) => rank[a.vault.level] - rank[b.vault.level]);
  return all[0] ?? null;
}
export const allSecrets = (person: string): Found[] => secretItemsOf(person).filter(({ item }) => item.secret!.service !== CRED_SERVICE);

/** The vault new secrets of this level go into: one that holds secrets already, else the one named for it, else a
 *  new one (an "Asks you" or "Never" vault needs one of the person's devices, like every protected vault). */
export function secretsVault(person: string, level: Level = 'free'): StoredVault {
  const vaults = storedVaults(person).filter((v) => v.level === level);
  const holding = vaults.find((v) => v.items.some((i) => i.kind === 'secret' && !i.archivedAt));
  if (holding) return holding;
  const named = vaults.find((v) => v.name === VAULT_NAMES[level]);
  if (named) return named;
  let name = VAULT_NAMES[level];
  for (let i = 2; storedVaults(person).some((v) => v.name.toLowerCase() === name.toLowerCase()); i++) name = `${VAULT_NAMES[level]} ${i}`;
  return createVault(person, { name, level });
}

/** Stores a value: a new value for the secret with that name (the old one goes into its history), else a new secret
 *  in the person's vault for `level` (default: Fills at once). */
export function putSecret(person: string, input: { name: unknown; service?: unknown; value: unknown; title?: unknown; level?: Level; from?: string; own?: boolean }): Found & { created: boolean } {
  const { name, service } = checkName(input.name, input.service, input.own);
  if (typeof input.value !== 'string' || !input.value.trim()) throw new Error('The value is empty.');
  if (input.value.length > (input.own ? 256 : 64) * 1024 || input.value.includes('\0')) throw new Error('That is not a key.');
  const had = findSecret(person, name, service);
  if (had) {
    putItem(person, had.vault.slug, { id: had.item.id, value: input.value, ...(typeof input.title === 'string' && input.title.trim() ? { title: input.title } : {}) });
    // A new value: an old copy on the kit's computer is stale from now on, and a conflict of the move is settled.
    noteSecret(person, had.vault.slug, had.item.id, { replaced: Date.now(), conflict: null });
    oldCopyChanged(person, service, name, 'replaced');
    const item = findSecret(person, name, service)!.item;
    return { vault: had.vault, item, created: false };
  }
  const vault = secretsVault(person, input.level ?? 'free');
  const item = putItem(person, vault.slug, { kind: 'secret', title: typeof input.title === 'string' && input.title.trim() ? input.title : name, value: input.value, secret: { name, service, ...(input.from ? { from: input.from } : {}) } });
  return { vault, item, created: true };
}

/** Deletes a secret into its vault's archive (restorable in Settings › Passwords and keys › Keys). */
export function removeSecret(person: string, name: string, service = DEFAULT_SERVICE): boolean {
  const f = findSecret(person, name, service);
  if (!f) return false;
  const ok = deleteItem(person, f.vault.slug, f.item.id, true);
  if (ok) oldCopyChanged(person, service, name, 'archived');
  return ok;
}

/**
 * A key changed in the vaults (another level, a new value, deleted): its old copy in the kit's store must not be read
 * again and goes (docs/secrets.md "Old copies"). On a computer or a one-person server the kit's store is this user's:
 * done here. On a shared server the person's kit does it (`taskdesk secret tidy`). Only a service that linked the kit
 * touches its store (secretmigrate.ts forgetOldCopy), never a test instance.
 */
function oldCopyChanged(person: string, service: string, name: string, why: string) {
  void import('./secretmigrate.ts').then((m) => m.forgetOldCopy(person, service, name, why)).catch(() => {});
}

/** Another level: the secret moves into the person's vault of that level. Out of a free vault only (the server can
 *  read nothing else); a lower level is the phone's (Settings › Passwords and keys on the phone, like every vault). */
export function setSecretLevel(person: string, name: string, service: string, level: unknown): Found {
  if (!LEVELS.includes(level as Level)) throw new Error('level must be "free", "approval" or "never".');
  const f = findSecret(person, name, service);
  if (!f) throw new Error('No such secret.');
  if (f.vault.level === level) return f;
  if (f.vault.level !== 'free') throw new Error(`${name} is in ${f.vault.name}, which only your phone or computer opens: change its level there, or replace the value at the new level.`);
  if (level !== 'free' && !hasDevice(person)) throw new Error('A key that asks you, or never goes to agents, opens on your devices: set up the phone app or this computer first (Settings › Passwords and keys › Your devices).');
  const to = secretsVault(person, level as Level);
  const item = moveItem(person, f.vault.slug, f.item.id, to.slug);
  if (level !== 'free') oldCopyChanged(person, service, name, level as string);
  return { vault: to, item };
}

export type ReadResult =
  | { ok: true; value: string; level: Level }
  | { ok: false; why: 'missing' | 'never' | 'asks' | 'denied' | 'no-task' | 'error'; message: string; migrated?: boolean; grant?: string };

/**
 * A read by a program or an agent (the kit's `taskdesk secret get`, headers, run, the gateway): by the level of the
 * secret's vault. `task`: the task the program runs in (TASKDESK_TASK) and `taskKey` its session's key
 * (TASKDESK_TASK_KEY); an "Asks you" key needs both, and its approval holds for that task. `wait`: how long to wait
 * for that approval (ms).
 */
export async function readSecretFor(person: string, name: string, service: string, who: { by: string; task?: string; taskKey?: string; reason?: string; wait?: number }): Promise<ReadResult> {
  if (service === CRED_SERVICE) return { ok: false, why: 'never', message: `${service} holds connector sign-ins: no program or agent reads them.` };
  const f = findSecret(person, name, service);
  if (!f) return { ok: false, why: 'missing', message: `No secret ${name}.`, ...(archivedSecretOf(person, service, name) ? { migrated: true } : {}) };
  const v = f.vault;
  if (v.level === 'never') return { ok: false, why: 'never', message: `${name} is never given to agents or programs (${v.name}). The person can change its level in Settings › Passwords and keys › Keys.` };
  const task = who.task ? getTask(who.task) : undefined;
  // The task must be the person's, and the call must come from its session: the task's own key (TASKDESK_TASK_KEY in
  // its env, authz.ts mcpTokenFor), not just its id, which other tasks and programs can see.
  const taskOk = !!task && (!isMultiplayer() || task.owner === person) && mcpTokenOk(task.id, who.taskKey);
  if (v.level === 'free') {
    try {
      const value = openSecretValue(person, v.slug, f.item.id);
      if (!value) return { ok: false, why: 'missing', message: `${name} has no value yet.` };
      use(person, f, who.by, taskOk ? task : undefined);
      return { ok: true, value, level: v.level };
    } catch (e) {
      return { ok: false, why: 'error', message: (e as Error).message };
    }
  }
  // Asks you: per task, like a login of a protected vault.
  if (!taskOk || !task) return { ok: false, why: 'no-task', message: `${name} asks you before each use (${v.name}): it works only inside a chat, where the person approves it on their phone or computer.` };
  const got = activeSecretValue(task.id, v.slug, f.item.id);
  if (got) {
    use(person, f, who.by, task);
    return { ok: true, value: got, level: v.level };
  }
  let g;
  try {
    g = requestSecret({ person, taskId: task.id, taskTitle: task.title ?? task.id, reason: who.reason ?? `uses ${name}`, item: { vault: v.slug, id: f.item.id, name } });
  } catch (e) {
    return { ok: false, why: 'error', message: (e as Error).message };
  }
  if (who.wait) await waitForLogin(g.id, who.wait);
  const now = getLoginGrant(g.id);
  if (now?.state === 'active') {
    const value = activeSecretValue(task.id, v.slug, f.item.id);
    if (value) {
      use(person, f, who.by, task);
      return { ok: true, value, level: v.level };
    }
  }
  if (now?.state === 'denied') return { ok: false, why: 'denied', message: `The person said no to ${name} for this chat.`, grant: g.id };
  if (now?.state === 'ended' || now?.state === 'expired') return { ok: false, why: 'error', message: now.error ?? `The approval for ${name} ended.`, grant: g.id };
  return { ok: false, why: 'asks', message: `${name} asks the person first: Taskdesk sent the request to their phone and computer. Run the same command again once they approved.`, grant: g.id };
}

/** Notes a use (metadata only), at most once a minute per secret. */
function use(person: string, f: Found, by: string, task?: { id: string; title?: string }) {
  const last = meta(f).lastUse;
  const now = Date.now();
  if (last && now - last.at < 60_000 && last.task === task?.id) return;
  noteSecret(person, f.vault.slug, f.item.id, { lastUse: { at: now, by: by.slice(0, 40), ...(task ? { task: task.id, ...(task.title ? { taskTitle: task.title.slice(0, 90) } : {}) } : {}) } });
}

/**
 * The service's own use of a key (a model provider's key for its status and models, a voice key, a messenger's bot
 * token): the value from a free vault, else, while OLD_STORES_UNTIL, from where it was kept before. An "Asks you" or
 * "Never" key is not for Taskdesk itself either: null (the page says why).
 */
export function serverSecret(person: string | null | undefined, name: string | undefined, service = DEFAULT_SERVICE): string | null {
  if (!name) return null;
  const p = pw(person);
  const f = SECRET_NAME.test(name) ? findSecret(p, name, service) : null;
  if (f) {
    if (f.vault.level !== 'free') return null;
    try {
      return openSecretValue(p, f.vault.slug, f.item.id);
    } catch {
      return null;
    }
  }
  if (!oldStoresRead() || (SECRET_NAME.test(name) && archivedSecretOf(p, service, name))) return null;
  return oldSecret(p, name, service);
}

/** Where a key was kept before the vaults (read only): the server's provider key files on a shared server, the kit's
 *  own store (the Keychain on a Mac, secrets.json elsewhere) on a computer or a one-person server. */
export function oldSecret(person: string, name: string, service = DEFAULT_SERVICE): string | null {
  if (isMultiplayer()) return service === DEFAULT_SERVICE ? readProviderKey(person, name) : null;
  // A one-person server: its env file (TASKDESK_SECRET_<NAME>, never the kit's store, as before the vaults).
  if (!caps.keychain) return envSecret(service, name);
  // A computer: the kit's store, this user's own (the Keychain on a Mac, secrets.json elsewhere).
  try {
    const v = keychainRead(service, name);
    if (v) return v;
  } catch {
    // not readable: none
  }
  return null;
}
const envSecret = (service: string, name: string) => (service === DEFAULT_SERVICE && /^[A-Z][A-Z0-9_]{1,63}$/.test(name) && process.env[`TASKDESK_SECRET_${name}`]?.trim()) || null;

/** A one-person server's keys in its env file (`TASKDESK_SECRET_<NAME>`), for the move. */
export function envSecrets(env: NodeJS.ProcessEnv = process.env): { service: string; name: string; value: string }[] {
  return Object.entries(env)
    .filter(([k]) => k.startsWith('TASKDESK_SECRET_'))
    .map(([k, v]) => ({ service: DEFAULT_SERVICE, name: k.slice('TASKDESK_SECRET_'.length), value: (v ?? '').trim() }))
    .filter((x) => /^[A-Z][A-Z0-9_]{1,63}$/.test(x.name) && x.value);
}

/** Whether the service could use this key itself (Fills at once, or an older copy). */
export const serverHasSecret = (person: string | null | undefined, name: string | undefined) => !!serverSecret(person, name);

/** Whether a check is known for this secret (its value's prefix, kit/lib/secretcheck.mjs); only a free vault's. */
export function checkableSecret(person: string, vault: StoredVault, item: StoredItem): boolean {
  if (vault.level !== 'free' || !item.secret) return false;
  try {
    const value = openSecretValue(person, vault.slug, item.id);
    return !!value && !!checkFor(item.secret.service, item.secret.name, value, {});
  } catch {
    return false;
  }
}

/** One cheap read-only request with the key (Settings › Passwords and keys › Keys › Check): only a free vault's key, which the
 *  service can open; the result is kept on the secret. `f` for tests. */
export async function checkSecretNow(person: string, name: string, service = DEFAULT_SERVICE, f: typeof fetch = fetch): Promise<{ ok: boolean | null; detail: string; at: number }> {
  const found = findSecret(person, name, service);
  if (!found) throw new Error(`No secret ${name}.`);
  if (found.vault.level !== 'free') throw new Error(`${name} opens only on your devices; its check runs when an agent uses it (taskdesk secret check).`);
  const value = openSecretValue(person, found.vault.slug, found.item.id);
  const at = Date.now();
  const c = value ? checkFor(service, name, value, {}) : null;
  let check: { ok: boolean | null; detail: string; at: number };
  if (!value || !c) check = { ok: null, detail: 'No check known for this key', at };
  else {
    // The same verdict as the kit's `taskdesk secret check` (kit/lib/secretcheck.mjs).
    try {
      const r = await f(c.url, { method: c.method ?? 'GET', headers: headersFor(c, value), ...(c.body ? { body: c.body } : {}), redirect: 'manual', signal: AbortSignal.timeout(15_000) });
      check = { ...verdict(c, r.status, await r.json().catch(() => null)), at };
    } catch (e) {
      check = { ...unreachable(c, e), at };
    }
  }
  noteSecret(person, found.vault.slug, found.item.id, { check });
  return check;
}

/** A check another part ran with the key (a model provider's readiness): kept as the key's check, so Settings › Passwords and keys › Keys
 *  and the page that ran it say the same. Nothing when the key is not in the vaults. */
export function noteSecretCheck(person: string, name: string, service: string, check: { ok: boolean | null; detail: string; at?: number }): void {
  const found = findSecret(person, name, service);
  if (found) noteSecret(person, found.vault.slug, found.item.id, { check: { ok: check.ok, detail: check.detail.slice(0, 200), at: check.at ?? Date.now() } });
}

/** The last check of this key: true, false, or null when it has not been checked. */
export function secretCheckState(person: string | null | undefined, name: string | undefined): boolean | null {
  if (!name || !SECRET_NAME.test(name)) return null;
  const ok = findSecret(pw(person), name)?.item.secret?.check?.ok;
  return ok === true || ok === false ? ok : null;
}

/** Whether the person has this key at all (any level, or an older copy): a program may ask for it (an "Asks you" key
 *  through the kit, in a task). */
export function secretKnown(person: string | null | undefined, name: string | undefined): boolean {
  if (!name) return false;
  const p = pw(person);
  return (SECRET_NAME.test(name) && !!findSecret(p, name)) || !!serverSecret(person, name);
}
