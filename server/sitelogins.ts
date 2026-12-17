// Website logins for the server browser, from 1Password (docs/logins.md). The agent never sees a password or a
// one-time code: it asks Taskdesk (`login_fill`, `login_otp`, tools.ts) and Taskdesk types them into the login form
// of the agent's own tab, after checking that the tab's site is the item's site.
//
// Each person has 1Password vaults in two tiers, each read through its own read-only service account (onepass.ts):
// - free: the token is stored on the server (tokenstore.ts, service-only file); filled at once.
// - request: the server stores only the token's ciphertext, sealed to a key in the person's iPhone Secure Enclave
//   (sealed.ts), and once the person added their Mac, a second copy sealed to a key in the Mac's Secure Enclave
//   (native/loginskey.swift). A fill needs an approval on the phone (Face ID) or on the Mac (Touch ID), whichever
//   answers first (loginsonmac.ts). The device opens the token and hands it over for
//   exactly that approval: Taskdesk fetches the approved site's item(s) with it right away and drops the token. For
//   the approval's time (2 h by default) only those items' secrets stay in this process's memory (never on disk, in a
//   log, an event or a response), so the same task can fill the same site again; another site asks again.
// - item (one item per approval, docs/logins.md "One item per approval", itemlogins.ts): no token on the server in
//   the clear. The person's Mac and iPhone each read and write such a vault themselves through the official
//   1Password SDK (vaultops.cjs, the same code on both): the Mac with its token in its Keychain, the iPhone with the
//   same token sealed to its Secure Enclave key (`sealed`; only the phone opens it, after Face ID, and it never comes
//   back). The Mac syncs the item list (no secrets) here. An approval hands over exactly the approved items, read
//   live on the device that approved. Changes (create, edit, delete, move) the agent proposes run on that device after
//   an approval of that exact change.
// Anything not in one of these vaults cannot be reached.
//
// An approval covers one task and the sites in it (registrable domain). Requests of the same task within a short
// window are bundled into one request (one push, one card on the phone). Approve, deny and end exist only on the
// phone listener (mobile.ts), like protected connectors (vault.ts).
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { DATA_DIR } from './store.ts';
import { setAside } from './setaside.ts';
import { registrable } from './loginfill.ts';
import { type CardMeta, type CardSecrets, type ItemMeta, type ItemSecrets, type OpRunner, runOp, slugOf } from './onepass.ts';
import { type ManagerId, ITEM_ID, isManagerId, managerFor, managerOfToken } from './pwmanagers.ts';
import { type Sealed, isMacKeyText, isSealed, keyCode } from './sealed.ts';
import { checkSigned } from './macguardsig.ts';
import { type ItemChange, CHANGE_SIGNED_MS, SIGNED_MS, changeJson, changeLines, changeSecretsOf, changeText, cleanSecrets, releaseText, signedChangeOf } from './itemlogins.ts';
export { isMacKeyText };
import { PAUSE_MS, limited, readableVaultError } from './vaulterrors.ts';
import { readLoginToken, writeLoginToken, deleteLoginToken } from './tokenstore.ts';
import { pairedComputers } from './macchannel.ts';
import { computerLabel } from '../web/device.ts';

export type Tier = 'free' | 'request' | 'item';
export type VaultCfg = {
  /** Our id for the vault (file names, the sealed token's AAD). */
  slug: string;
  /** The vault's name in 1Password, as the service account sees it (kept current: a rename there comes with the next
   *  list read, `byName`, `syncItemVaults`, `setPhoneList`), or the name of a Taskdesk vault (pwstore.ts renameVault). */
  name: string;
  /** The 1Password account (sign-in address), for the person's overview; for other managers their server or file. */
  account: string;
  /** The password manager that reads it (pwmanagers.ts); missing = 1Password. Item vaults are always 1Password. */
  manager?: ManagerId;
  tier: Tier;
  addedAt: number;
  /** request: the token, sealed to the phone's key for the purpose "release"; item and free: the phone's own
   *  read+write token, sealed to it for the purpose "keep" (sealed.ts). */
  sealed?: Sealed;
  /** request: the same token, sealed to each computer's key for "release" (one box per computer, its `kid` says whose;
   *  the phone sealed them right after a pairing, or a setup run since). */
  sealedComputers?: Sealed[];
  /** Before several computers (12.2026): the one computer's box. Read into `sealedComputers` until COMPUTERS_COMPAT_UNTIL. */
  sealedMac?: Sealed;
  /** request: SHA-256 of the token (from the setup), so an approval takes only that vault's own token. */
  tokenHash?: string;
  /** The login items (no secrets): from the setup, refreshed on each use of the token. */
  index?: ItemMeta[];
  /** Credit cards (title, last 4 digits, expiry; no secrets): from the setup or `--reindex` on the Mac. */
  cards?: CardMeta[];
  indexedAt?: number;
  /** Before the SDK rebuild: each item's secrets sealed to the phone (gone; dropped at the next sync). */
  snaps?: Record<string, Sealed>;
};
/** `text` + `signature`: the phone signed {"key":…,"kind":"logins-key","v":1} with its Mac guard key (Face ID), so the
 *  Mac's setup can check the key with the phone key the Mac trusts (mac-guard.json) before it seals anything to it. */
export type PhoneKey = { publicKey: string; text?: string; signature?: string; at: number };
/** The Mac's logins key (native/loginskey.swift: Secure Enclave, Touch ID for every use). The iPhone adds it right
 *  after the pairing whose one code covered it (macguardsig.ts pairCode): it signs {"key":…,"kind":"logins-mac-key",
 *  "v":1} with its Mac guard key and seals the on-request tokens to it itself. The server cannot add a Mac on its own. */
export type MacKey = {
  publicKey: string;
  host: string;
  requestedAt: number;
  at?: number;
  text?: string;
  signature?: string;
  /** `computer`: the computer set itself up (Settings › Passwords and keys › Your devices › Computers, the person's own click): it holds its
   *  own vaults and approves them with Touch ID without a phone. A paired phone signs the same key later (`text`,
   *  `signature`) and seals its own vaults to it too (linking). Missing: added by the phone after the pairing. */
  by?: 'computer';
  /** The key lives in the keychain group of Taskdesk's signed helper (native/loginskey.swift, docs/logins.md "Bound to
   *  the signed helper"): no other program on the computer can use it, so its Touch ID approvals count without the
   *  Computer guard (loginsonmac.ts). Missing: a key in the key file (a helper built on the computer). */
  bound?: true;
  /** A Windows PC or a Linux desktop (the desktop app's key, electron/devicekey.cjs); missing: a Mac. Its approvals count
   *  while its commands need the person's yes there (loginsonmac.ts macTrusted). */
  platform?: 'windows' | 'linux';
  /** Windows and Linux: where the private half is kept (`dpapi` Windows' data protection, `keyring` the desktop's
   *  keyring through the Secret Service, `file` a file only that user can read) and how the person says yes (`hello`
   *  the app's dialog, then Windows Hello; `dialog` the app's dialog alone). */
  store?: ComputerStore;
  presence?: ComputerPresence;
  /** The computer channel's id of this computer (macchannel.ts, the paired computer it is): requests and calls go to
   *  that connection. Missing on a key from before several computers: the person's default computer. */
  node?: string;
};
export type ComputerStore = 'dpapi' | 'keyring' | 'file';
export type ComputerPresence = 'hello' | 'dialog';
/** What a Windows or Linux computer says of its key, kept only when it is one of the known words. */
function computerFacts(input: { platform?: unknown; store?: unknown; presence?: unknown }): Pick<MacKey, 'platform' | 'store' | 'presence'> {
  if (input.platform !== 'windows' && input.platform !== 'linux') return {};
  const store = (['dpapi', 'keyring', 'file'] as const).find((x) => x === input.store);
  const presence = (['hello', 'dialog'] as const).find((x) => x === input.presence);
  return { platform: input.platform, ...(store ? { store } : {}), ...(presence ? { presence } : {}) };
}
/** The vaults the person's Mac holds a read+write token for (macitemlogins.ts reports them by slug: item vaults and
 *  free vaults set up since login_change). Only used to refuse a change the Mac could not make, before anyone is asked. */
export type MacVaults = { slugs: string[]; at: number };
/** The last pairing of the Mac guard (v2): the phone's Mac guard key and the logins key the pairing's code covered. */
export type MacPairing = { phoneKey: string; loginsKey: string | null; host: string; at: number; platform?: 'windows' | 'linux'; node?: string };
/** `paused`: vault slug → until when 1Password limits its reads (a rate limit the iPhone or the Mac hit): no device is
 *  asked to read it before then, the agent is told at once (vaulterrors.ts). */
/** `removed`: 1Password vault slug → when the person removed it (Settings › Passwords and keys). The computer forgets its token
 *  for it (items-forget) and its lists no longer bring the vault back, unless it was set up there again since. */
type PersonCfg = { key?: PhoneKey; computers?: MacKey[]; /** Before several computers (12.2026): read into `computers` until COMPUTERS_COMPAT_UNTIL. */ mac?: MacKey; paired?: MacPairing; vaults: VaultCfg[]; minutes?: number; macVaults?: MacVaults; paused?: Record<string, number>; removed?: Record<string, number> };

export type Fill = { at: number; item: string; site: string; kind: 'login' | 'otp' | 'card'; status: 'ok' | 'refused' | 'error'; detail?: string };
export type LoginGrant = {
  id: string;
  person: string;
  taskId: string;
  taskTitle: string;
  reason: string;
  /** The sites (registrable domains) this approval covers. */
  sites: string[];
  /** The items asked for (an empty list for a site: whatever of its items matches). */
  items: { vault: string; id?: string; title: string; host: string }[];
  /** The vaults whose tokens the phone must open. */
  vaults: string[];
  minutes: number;
  createdAt: number;
  /** approving: the approval is being fetched; nothing joins it any more and deny/end still win. */
  state: 'pending' | 'approving' | 'active' | 'denied' | 'ended' | 'expired';
  /** Goes up with every item that joins; the phone approves the revision it showed. */
  rev: number;
  decidedAt?: number;
  until?: number;
  /** task: the task was archived, deleted or handed to another person while the request was open. replaced: a newer
   *  request of the task took its place (a card fill with the current amount, or too many open requests). */
  /** app: End now in the app (web or desktop app, liveaccess.ts). */
  endedBy?: 'phone' | 'mac' | 'app' | 'time' | 'restart' | 'error' | 'used' | 'task' | 'replaced';
  /** A card request (cardfill.ts): always on request, one fill, then over. A change (itemlogins.ts): one change of
   *  an item, run on the Mac after the approval. */
  kind?: 'card' | 'change' | 'secret';
  change?: ItemChange;
  /** The change for the person: old → new, no secrets. */
  lines?: string[];
  /** What the Mac did: the item it made or changed, or why it failed. */
  result?: { ok: boolean; item?: string; error?: string };
  /** A change approved on the phone: the signed text the Mac checks (kept until the Mac ran it). */
  signed?: { text: string; signature: string };
  /** A change handed to the connected Mac (it may be running): a deny can no longer stop it. */
  sentAt?: number;
  card?: { vault: string; id: string; title: string; last4: string };
  /** When the card item was last changed in 1Password, as read for this approval (ISO; not secret). */
  cardChangedAt?: string;
  /** What the agent says it pays (shown on the approval; not checked against the page). */
  amount?: string;
  /** The card request may press the form's pay button after the fill. */
  submit?: boolean;
  /** Where it was approved or denied: the iPhone (Face ID) or the Mac (Touch ID). */
  by?: 'phone' | 'mac';
  error?: string;
  /** The approval failed on that device (Face ID passed, the read did not): ended, never denied. */
  failedOn?: 'phone' | 'mac';
  /** Whether asking again can help (false after a rate limit or a revoked token). */
  retry?: boolean;
  /** The failed request this one asks again for (the person's "Try again"). */
  retryOf?: string;
  fills: Fill[];
  /** A sealed connector's sign-in (connseal.ts; docs/security-model.md "Connector sign-ins: the device mints the
   *  access token"): the device opens it with its own `keep` box, refreshes it at the provider and hands over only the
   *  access token, never a vault's key. `reveal`: the person's own "Fills at once", the device hands it over whole.
   *  `moveTo`: an earlier seal, sealed again by the device into the vault "Connector sign-ins" under this id. */
  mint?: { vault: string; id: string; title: string; reveal?: true; moveTo?: { vault: string; id: string } };
  /** The device that claimed the mint request (`claimLogin`): only it refreshes, also later in the approval. */
  claimedBy?: string;
};

export const DEFAULT_MINUTES = 120;
/** Requests of one task within this window join the open request (one push, one card). */
export const BUNDLE_MS = 2 * 60_000;
/** A failed approval may be tried again (the person's "Try again") within this time. An open request itself never runs
 *  out: it stays until the person approves or denies it, or its task is archived, deleted or handed over. */
export const RETRY_MS = 30 * 60_000;
/** The task's requests of the last 10 minutes that count against MAX_REQUESTS_10MIN: open, denied, failed or run out.
 *  One the person approved is no spam and never counts: a workflow that asks again on every run (its approvals end
 *  with each run), or a connector whose key request ends at once (`used`), must not lock itself out after the person
 *  said yes each time. */
export function recentAsks(taskId: string, now = Date.now()): number {
  return load().grants.filter((g) => g.taskId === taskId && now - g.createdAt < 10 * 60_000 && !approvedByPerson(g)).length;
}
const approvedByPerson = (g: LoginGrant) => !!g.by && g.state !== 'denied' && !g.failedOn && g.endedBy !== 'error';
/** Why a task may not ask now: what is still open waits for an answer, else when it may ask again. */
function tooManyAsks(taskId: string, recent: number, what: string, now: number): Error {
  const counted = load().grants.filter((g) => g.taskId === taskId && now - g.createdAt < 10 * 60_000 && !approvedByPerson(g));
  const open = counted.some((g) => g.state === 'pending');
  const oldest = Math.min(...counted.map((g) => g.createdAt));
  const mins = Math.max(1, Math.ceil((oldest + 10 * 60_000 - now) / 60_000));
  return new Error(`This chat asked${what} ${recent} times in 10 minutes without an approval. ${open ? 'Wait for the answer on the phone or computer.' : `Ask again in ${mins} minute${mins === 1 ? '' : 's'}.`}`);
}
/** At most this many requests of one task in 10 minutes (no push spam). */
export const MAX_REQUESTS_10MIN = 4;
/** At most this many open requests per task (they never run out): a new one closes the oldest. */
export const MAX_OPEN_PER_TASK = 10;
export const tokenHashOf = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
/** The free vaults' item list is read again after this. */
const INDEX_MS = 10 * 60_000;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

// ---------- sites and hosts (pure) ----------

const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu', 'ne', 'or', 'go']);
const normHost = (h: string) => h.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');

/** The site of a host for an approval: its registrable domain (github.com, example.co.uk, myapp.vercel.app; the
 *  rough rule only when the Public Suffix List knows none). */
export function siteOf(host: string): string {
  const h = normHost(host);
  const r = registrable(h);
  if (r) return r;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || !h.includes('.')) return h;
  const l = h.split('.');
  const n = l.length >= 3 && l[l.length - 1].length === 2 && SECOND_LEVEL.has(l[l.length - 2]) ? 3 : 2;
  return l.slice(-n).join('.');
}

/** How well an item's host fits the tab's host: 3 the same host, 2 the tab is on a subdomain of it, 1 both on the same
 *  registrable domain by the Public Suffix List with its private part (dashboard.stripe.com and connect.stripe.com;
 *  never evil.vercel.app and good.vercel.app, never github.com.evil.io), 0 not at all. The best match wins, so a
 *  login for staging.example.com beats one for app.example.com on the staging tab. Never localhost or an IP address. */
export function hostMatch(itemHost: string, tabHost: string): number {
  const i = itemHost.toLowerCase().replace(/\.$/, '');
  const t = tabHost.toLowerCase().replace(/\.$/, '');
  if (!i || !t || isLocal(i) || isLocal(t)) return 0;
  // An item saved for a public suffix itself (vercel.app, github.io, co.uk) fits no tab: it would cover every tenant.
  if (!registrable(i)) return 0;
  // www.example.com and example.com are the same site; www. is never a parent of the other subdomains.
  if (i === t || i.replace(/^www\./, '') === t.replace(/^www\./, '')) return 3;
  if (!i.startsWith('www.') && t.endsWith(`.${i}`)) return 2;
  const site = registrable(t);
  if (site && site === registrable(i)) return 1;
  // "Sign in with Google / Microsoft / Apple": on the provider's own sign-in page, its account login fits even when it
  // is saved for another of the provider's domains (an outlook.com login on login.live.com, an icloud.com one on
  // appleid.apple.com).
  return idpOf(t)?.domains.includes(registrable(i) ?? '') ? 1 : 0;
}

/** The identity providers behind "Sign in with …" buttons: their sign-in hosts (exact) and the registrable domains
 *  their account logins are saved for in a password manager. Fixed list, never from a page. */
export const IDPS: { id: 'google' | 'microsoft' | 'apple'; name: string; hosts: string[]; domains: string[] }[] = [
  { id: 'google', name: 'Google', hosts: ['accounts.google.com'], domains: ['google.com', 'gmail.com'] },
  { id: 'microsoft', name: 'Microsoft', hosts: ['login.microsoftonline.com', 'login.live.com', 'login.microsoft.com', 'account.live.com'], domains: ['microsoft.com', 'microsoftonline.com', 'live.com', 'outlook.com', 'hotmail.com', 'office.com', 'microsoft365.com'] },
  { id: 'apple', name: 'Apple', hosts: ['appleid.apple.com', 'idmsa.apple.com', 'account.apple.com'], domains: ['apple.com', 'icloud.com', 'me.com'] },
];

/** The identity provider whose sign-in page this host is, or null. */
export const idpOf = (host: string) => {
  const h = host.toLowerCase().replace(/\.$/, '');
  return IDPS.find((p) => p.hosts.includes(h)) ?? null;
};

/** localhost and IP addresses: never filled (any local user can listen on a port of the shared server). */
const isLocal = (h: string) => h === 'localhost' || h.endsWith('.localhost') || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':');

/** The items for a tab's host, best match first (only items with a matching host). */
export function matchItems<T extends { hosts: string[] }>(items: T[], tabHost: string): T[] {
  const scored = items.map((it) => ({ it, s: Math.max(0, ...it.hosts.map((h) => hostMatch(h, tabHost) * 1000 + Math.min(h.length, 999))) })).filter((x) => x.s >= 1000);
  const best = Math.max(0, ...scored.map((x) => Math.floor(x.s / 1000)));
  // Most specific first: exact hosts before parents, longer hosts before shorter.
  return scored.filter((x) => Math.floor(x.s / 1000) === best).sort((a, b) => b.s - a.s).map((x) => x.it);
}

/** May a page at this URL get a login for these hosts? https only, and a host match. */
export function fillAllowed(url: string, hosts: string[]): { ok: true; host: string } | { ok: false; why: string } {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { ok: false, why: 'The tab has no web address.' };
  }
  if (u.protocol !== 'https:') return { ok: false, why: `The tab is not on https (${u.protocol}//${u.hostname}): no login is filled there.` };
  if (!hosts.some((h) => hostMatch(h, u.hostname) > 0)) return { ok: false, why: `The tab is on ${u.hostname}, which is not the item's site (${hosts.join(', ')}). Nothing was filled.` };
  return { ok: true, host: u.hostname.toLowerCase() };
}

// ---------- the people's vaults (sitelogins.json, 0600) ----------

const FILE = path.join(DATA_DIR, 'site-logins.json');
type Saved = { people: Record<string, PersonCfg>; grants: LoginGrant[]; fills?: (Fill & { person: string; taskId: string; taskTitle: string; tier: Tier; vault: string })[] };
let saved: Saved | null = null;

function load(): Saved {
  if (saved) return saved;
  try {
    const v = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Saved;
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
    saved = { people: v.people ?? {}, grants: Array.isArray(v.grants) ? v.grants : [], ...(Array.isArray(v.fills) ? { fills: v.fills } : {}) };
  } catch (e) {
    // Only a missing file is a first start; a file that does not read is kept aside, not saved over.
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') setAside(FILE, e);
    saved = { people: {}, grants: [] };
  }
  // "Add this Mac" waited for the iPhone until 28.11.2026; the pairing does it now, so a waiting key is gone.
  for (const c of Object.values(saved.people)) delete (c as { macPending?: unknown }).macPending;
  for (const c of Object.values(saved.people)) migrateComputers(c);
  // A restart forgets every secret: what was approved is over. An open request holds none (task, reason, sites and
  // item titles only), so it stays open until the person decides; one whose approval was being fetched (the opened
  // tokens were in memory only) is open again and needs a new approval.
  for (const g of saved.grants) {
    g.rev ??= 1;
    // An approved change waits for the Mac across a restart, and an open one for the person: both keep the new
    // password or one-time-code secret the agent proposed (this file is the service's own, 0600), never a vault's.
    if (g.kind === 'change' && (g.state === 'approving' || g.state === 'pending')) continue;
    if (g.state === 'approving') {
      g.state = 'pending';
      g.rev++;
      delete g.by;
    }
    if (g.state === 'active') Object.assign(g, { state: 'ended', endedBy: 'restart' });
    // Files from before 02.12.2026 kept them after the decision too.
    dropChangeSecrets(g);
  }
  return saved;
}

/** A decided change keeps no password and no one-time-code secret: they were only for the Mac to make it. What it
 *  changed stays readable in `lines` ("Password: …", "One-time code: set"). */
export function dropChangeSecrets(g: LoginGrant): boolean {
  const f = g.kind === 'change' && g.change && 'fields' in g.change ? (g.change.fields as { password?: string; otp?: string }) : null;
  if (!f || (f.password === undefined && f.otp === undefined)) return false;
  delete f.password;
  delete f.otp;
  return true;
}
/** Several computers per person since 12.2026: the one computer (`mac`, each vault's `sealedMac`) of files from before is
 *  read into the lists once (a key or box already there is not added again). Old field names are read until this day;
 *  then this goes (rename rule, CLAUDE.md). */
export const COMPUTERS_COMPAT_UNTIL = Date.parse('2027-06-30T00:00:00Z');
export function migrateComputers(c: PersonCfg, now = Date.now()): boolean {
  let changed = false;
  if (c.mac) {
    if (now < COMPUTERS_COMPAT_UNTIL && !(c.computers ?? []).some((x) => x.publicKey === c.mac!.publicKey)) (c.computers ??= []).push(c.mac);
    delete c.mac;
    changed = true;
  }
  for (const v of c.vaults ?? []) {
    if (!v.sealedMac) continue;
    const box = v.sealedMac as Sealed;
    if (now < COMPUTERS_COMPAT_UNTIL && typeof box.kid === 'string' && !(v.sealedComputers ?? []).some((x) => x.kid === box.kid)) (v.sealedComputers ??= []).push(box);
    delete v.sealedMac;
    changed = true;
  }
  return changed;
}

/** A computer's box among a vault's boxes (`sealedComputers`), only while it is sealed to that key. */
export const boxFor = (list: Sealed[] | undefined, publicKey: string): Sealed | undefined => list?.find((b) => isSealed(b, publicKey));
/** The list with `box` in place of that computer's box before. */
export const withBox = (list: Sealed[] | undefined, box: Sealed): Sealed[] => [...(list ?? []).filter((b) => b.kid !== box.kid), box];
/** The list without the boxes of this key. */
export const withoutBox = (list: Sealed[] | undefined, publicKey: string): Sealed[] | undefined => {
  const kid = keyCode(publicKey);
  const out = (list ?? []).filter((b) => b.kid !== kid);
  return out.length ? out : undefined;
};
function setBoxes(v: VaultCfg, list: Sealed[] | undefined) {
  if (list?.length) v.sealedComputers = list;
  else delete v.sealedComputers;
}

function save() {
  const s = load();
  if (s.grants.length > 200) {
    const open = (g: LoginGrant) => g.state === 'pending' || g.state === 'approving' || g.state === 'active';
    const drop = s.grants.slice(0, s.grants.length - 200).filter((g) => !open(g));
    for (const g of drop) (secrets.delete(g.id), keyValues.delete(g.id));
    s.grants = s.grants.filter((g) => !drop.includes(g));
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(s, null, 1), { mode: 0o600 });
  fs.renameSync(FILE + '.tmp', FILE);
}
const cfgOf = (person: string): PersonCfg => (load().people[person] ??= { vaults: [] });

export const vaultsOf = (person: string): VaultCfg[] => load().people[person]?.vaults ?? [];
export const hasVaults = (person: string) => vaultsOf(person).length > 0;
export const phoneKeyOf = (person: string): PhoneKey | undefined => load().people[person]?.key;
export const minutesOf = (person: string) => load().people[person]?.minutes ?? DEFAULT_MINUTES;
/** Every computer set up for the person's vaults (a Mac, a Windows PC, a Linux desktop; any number, mixed). */
export const computersOf = (person: string): MacKey[] => (load().people[person]?.computers ?? []).filter((m) => !!m.at);
/** One computer: by its key, or by the computer channel's id (`node`); a key from before several computers has no
 *  node and stands for the default computer (`fallback`). */
export const computerByKey = (person: string, publicKey: string): MacKey | undefined => computersOf(person).find((m) => m.publicKey === publicKey);
export function computerByNode(person: string, node: string | null | undefined, fallback = true): MacKey | undefined {
  const list = computersOf(person);
  if (node) {
    const m = list.find((x) => x.node === node);
    if (m) return m;
  }
  return fallback ? list.find((x) => !x.node) : undefined;
}
/** The computer the phone's last pairing covered, else the first one set up (callers of before: one computer). */
export function macKeyOf(person: string): MacKey | undefined {
  const c = load().people[person];
  const list = computersOf(person);
  return (c?.paired?.loginsKey ? list.find((m) => m.publicKey === c.paired!.loginsKey) : undefined) ?? list[0];
}

/** The bound key that replaced this computer key on the same computer (the one-time switch to the bound key,
 *  docs/logins.md): that computer no longer holds the old key's private half, so the old key's boxes open nothing
 *  there. Undefined while the key is the computer's current one. */
export function keyAfterSwitch(person: string, m: MacKey): MacKey | undefined {
  if (m.bound) return undefined;
  // requestedAt: when each key was made (`at` also moves when a pairing touches an old entry).
  return computersOf(person).find((x) => x !== m && x.bound === true && x.host === m.host && (x.platform ?? 'mac') === (m.platform ?? 'mac') && x.requestedAt > m.requestedAt);
}

/** What the iPhone signs to add a Mac (the same JSON the phone makes: sorted keys). */
export const macKeyText = (publicKey: string) => JSON.stringify({ key: publicKey, kind: 'logins-mac-key', v: 1 });
export const pairingOf = (person: string): MacPairing | undefined => load().people[person]?.paired;

/** The Mac confirmed a pairing (mobile.ts, after the phone's pair call): which logins key its code covered. A Mac key
 *  the new pairing does not name goes with its sealed copies (it is not bound to this pairing). */
export function notePairing(person: string, p: { phoneKey: string; loginsKey: string | null; host: string; platform?: unknown; node?: string | null }, now = Date.now()) {
  const c = cfgOf(person);
  // A Windows PC or a Linux desktop (the computer's hello says it): its key, added by the phone without the computer's
  // own setup, still counts as that platform's (macTrusted, Your devices).
  c.paired = { phoneKey: p.phoneKey, loginsKey: p.loginsKey, host: String(p.host || 'Mac').slice(0, 80), at: now, ...computerFacts({ platform: p.platform }), ...(p.node ? { node: p.node } : {}) };
  // The other computers stay. Only a key of the same computer (its channel id) that the new pairing does not name goes,
  // with its boxes: that computer has another key now.
  for (const m of [...(c.computers ?? [])]) if (m.publicKey !== p.loginsKey && ((p.node && m.node === p.node) || (!m.node && !p.node))) dropComputer(person, c, m.publicKey);
  save();
}

/**
 * The iPhone adds the Mac's logins key (phone listener only): only the key the last pairing covered, signed by the
 * phone key of that pairing, with the on-request tokens the phone sealed to it itself (it opened its own copies with
 * Face ID). A vault without a copy gets none.
 */
export function setMacKey(person: string, input: { publicKey: unknown; text: unknown; signature: unknown; sealed: unknown }, now = Date.now()): MacKey {
  const c = load().people[person];
  const p = c?.paired;
  if (!c || !p?.loginsKey) throw new Error('Pair this phone with your computer first (Settings › Your computer): the pairing tells the phone which key is the computer\'s.');
  if (input.publicKey !== p.loginsKey) throw new Error('This is not the logins key of the paired Mac.');
  if (!isMacKeyText(input.text, p.loginsKey)) throw new Error('The signed text does not name this Mac key.');
  if (typeof input.signature !== 'string' || input.signature.length < 40 || input.signature.length > 400 || !checkSigned(p.phoneKey, input.text, input.signature)) throw new Error('Not signed by the paired phone.');
  const given = (input.sealed && typeof input.sealed === 'object' ? input.sealed : {}) as Record<string, unknown>;
  const next = new Map<VaultCfg, Sealed | undefined>();
  for (const v of c.vaults.filter((x) => x.tier === 'request')) {
    const s = given[v.slug];
    // No copy from the phone: a copy the computer holds already for this key stays (a vault made on the computer, which
    // the phone has no copy of to give).
    if (s === undefined || s === null) next.set(v, boxFor(v.sealedComputers, p.loginsKey));
    else if (!isSealed(s, p.loginsKey)) throw new Error(`The token of ${v.name} is not sealed to this Mac key.`);
    else next.set(v, s as Sealed);
  }
  for (const [v, s] of next) setBoxes(v, s ? withBox(v.sealedComputers, s) : withoutBox(v.sealedComputers, p.loginsKey!));
  const list = (c.computers ??= []);
  const same = list.find((m) => m.publicKey === p.loginsKey);
  const node = same?.node ?? p.node;
  const m: MacKey = { publicKey: p.loginsKey, host: same?.by ? same.host : p.host, requestedAt: p.at, at: now, text: input.text, signature: input.signature, ...(same?.by ? { by: same.by } : {}), ...(same?.bound ? { bound: true as const } : {}), ...(same ? computerFacts(same) : computerFacts({ platform: p.platform })), ...(node ? { node } : {}) };
  c.computers = [...list.filter((x) => x.publicKey !== p.loginsKey), m];
  save();
  return m;
}

/**
 * The computer sets itself up as a device of its own (the person's click in the app, never an agent: the route is the
 * person's only; the computer's helper made the key in its Secure Enclave). From now on new vaults that need an
 * approval are sealed to it too, and a computer without a phone can hold such vaults alone. A paired phone adds the
 * same key's signature and its own vaults later (`setMacKey`). Another key than the one set up only with `replace`
 * (its copies go: they open only with the old key).
 */
export function registerComputerKey(person: string, input: { publicKey: unknown; host: unknown; bound?: unknown; platform?: unknown; store?: unknown; presence?: unknown; node?: unknown }, replace = false, now = Date.now()): MacKey {
  const publicKey = input.publicKey;
  if (typeof publicKey !== 'string') throw new Error('No key.');
  const raw = Buffer.from(publicKey, 'base64');
  if (raw.length !== 65 || raw[0] !== 4) throw new Error('Not a P-256 public key.');
  keyCode(publicKey);
  const c = cfgOf(person);
  const host = String(input.host ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 80) || 'Computer';
  // Bound to the signed helper is the Mac's alone (its keychain group); a Windows or Linux key never says so.
  const isMac = !computerFacts(input).platform;
  const bound = input.bound === true && isMac ? { bound: true as const } : {};
  const node = typeof input.node === 'string' && input.node ? input.node.slice(0, 120) : undefined;
  const list = (c.computers ??= []);
  const same = list.find((m) => m.publicKey === publicKey);
  if (same) {
    if (!same.at) same.at = now;
    same.host = host;
    // The helper says it again on each setup: a key is bound or not for its whole life (the same public key).
    if (input.bound === true && isMac) same.bound = true;
    Object.assign(same, computerFacts(input));
    if (node) same.node = node;
    save();
    return same;
  }
  // Each computer is a device of its own (any number). The same computer with another key (its channel id; a key from
  // before several computers has none and stands for the default computer) only with `replace`: its copies go.
  // A key without a node is the one computer of before several computers: "Set up again" there (replace) swaps it.
  const before = list.find((m) => (node && m.node === node) || (!m.node && (input.node === undefined || replace)));
  if (before && !replace) throw new Error(`${vaultComputerLabel(person, before)} is set up for passwords already with another key. Remove it first (Settings › Passwords and keys), then set up this computer.`);
  if (before) dropComputer(person, c, before.publicKey);
  const m: MacKey = { publicKey, host, requestedAt: now, at: now, by: 'computer', ...bound, ...computerFacts(input), ...(node ? { node } : {}) };
  c.computers = [...(c.computers ?? []), m];
  save();
  return m;
}

/** The computer key the phone has signed (the phone apps compare it with the key their pairing covered, and seal their
 *  vaults to it when it differs): a key the computer set up alone counts as not signed yet. */
export const macSignedKey = (person: string): string | null => {
  const m = macKeyOf(person);
  return m?.at && m.signature ? m.publicKey : null;
};

/** The phone's release copy of a Taskdesk vault the computer made (linking: the computer sealed it to the phone key). */
export function setPhoneRelease(person: string, slug: string, box: Sealed) {
  const c = load().people[person];
  const v = c?.vaults.find((x) => x.slug === slug && x.manager === 'taskdesk' && x.tier === 'request');
  if (!c?.key || !v) return;
  if (!isSealed(box, c.key.publicKey)) throw new Error(`The approval copy of ${v.name} is not sealed to the phone key.`);
  v.sealed = box;
  save();
}

/** The computer key once a phone signed it (the pairing's code covered it): both devices trust each other's key. */
export const macLinked = (person: string, publicKey?: string): boolean => {
  const m = publicKey ? computerByKey(person, publicKey) : macKeyOf(person);
  // A phone signed it: that phone's pairing with that computer covered the key (each computer links on its own).
  return !!m?.at && !!m.signature && !!phoneKeyOf(person);
};

/** Removes the Mac (phone, the person in the app, or unpairing with `pairing`): its sealed copies go; approvals stay
 *  on the iPhone. */
function dropComputer(person: string, c: PersonCfg, publicKey: string) {
  c.computers = (c.computers ?? []).filter((m) => m.publicKey !== publicKey);
  if (!c.computers.length) delete c.computers;
  for (const v of c.vaults) setBoxes(v, withoutBox(v.sealedComputers, publicKey));
  for (const fn of removedHooks) fn(person, publicKey);
}
const removedHooks: ((person: string, publicKey: string) => void)[] = [];
/** A computer was removed (or replaced by a new key of the same computer): its copies elsewhere go too (pwstore.ts). */
export const onComputerRemoved = (fn: (person: string, publicKey: string) => void) => void removedHooks.push(fn);

/** Removes one computer (`which`: its key or channel id; none: the one `macKeyOf` names, as before several computers;
 *  the phone, the person in the app, or unpairing with `pairing`): its sealed copies go, the other devices keep theirs
 *  and keep approving. Returns the removed key, or null. */
export function removeMacKey(person: string, opts: { pairing?: boolean; publicKey?: string; node?: string | null } = {}): string | null {
  const c = load().people[person];
  if (!c) return null;
  const m = opts.publicKey ? computerByKey(person, opts.publicKey) : opts.node !== undefined ? computerByNode(person, opts.node) : macKeyOf(person);
  const pairedThis = !!c.paired && (!m || c.paired.loginsKey === m.publicKey || (!!opts.node && c.paired.node === opts.node));
  // Removed on purpose: adding it back takes a new pairing (the phone does not ask again by itself).
  if (pairedThis && opts.pairing) delete c.paired;
  else if (pairedThis && c.paired && m) c.paired.loginsKey = null;
  if (m) dropComputer(person, c, m.publicKey);
  save();
  return m?.publicKey ?? null;
}

/** The phone published its key (Settings › Passwords and keys › Your devices › Website logins). A new key makes the sealed tokens useless:
 *  only with `replace`, and those vaults then need the setup again. */
export function setPhoneKey(person: string, publicKey: unknown, signed: { text?: unknown; signature?: unknown } | undefined, replace = false): PhoneKey {
  if (typeof publicKey !== 'string') throw new Error('No key.');
  keyCode(publicKey);
  const raw = Buffer.from(publicKey, 'base64');
  if (raw.length !== 65 || raw[0] !== 4) throw new Error('Not a P-256 public key.');
  const c = cfgOf(person);
  if (c.key && c.key.publicKey !== publicKey && !replace) throw new Error('This phone has another key than the one the vaults are sealed to. Replace it only if the old phone is gone: the on-request vaults then need the setup again.');
  const text = signed?.text;
  const signature = signed?.signature;
  const ok = typeof text === 'string' && text.length < 400 && typeof signature === 'string' && signature.length < 400;
  c.key = { publicKey, ...(ok ? { text, signature } : {}), at: Date.now() };
  save();
  return c.key;
}

export { slugOf };

/** Adds or replaces a vault (the setup on the Mac, POST /api/site-logins/vault). Free: the token goes into the
 *  service-only store. Request: only the sealed token, to the phone key the server has now. */
export function putVault(person: string, input: { /** Taskdesk's own vaults (pwstore.ts): their slug, which stays after a rename */ slug?: string; name: unknown; account: unknown; tier: unknown; manager?: unknown; token?: unknown; sealed?: unknown; sealedMac?: unknown; tokenHash?: unknown; index?: unknown; cards?: unknown }): VaultCfg {
  const name = String(input.name ?? '').trim();
  if (!name || name.length > 100) throw new Error('A vault name is needed.');
  const account = String(input.account ?? '').trim().slice(0, 200);
  if (input.tier !== 'free' && input.tier !== 'request') throw new Error('tier must be "free" or "request" (item vaults come from the Mac).');
  const tier = input.tier as Tier;
  const slug = input.slug !== undefined && input.manager === 'taskdesk' ? input.slug : slugOf(name);
  if (!SLUG.test(slug)) throw new Error('Bad vault name.');
  const c = cfgOf(person);
  const had = c.vaults.find((x) => x.slug === slug);
  // Another vault whose name gives the same id (every name in Cyrillic, Japanese, … gives "vault"): never replace it.
  if (had && had.manager !== 'taskdesk' && input.manager !== 'taskdesk' && had.name.toLowerCase() !== name.toLowerCase()) throw new Error(`"${had.name}" is set up already with the same id as "${name}" (${slug}). Rename one of them in your password manager, or remove "${had.name}" first (POST /api/site-logins/remove).`);
  // Set up again by the person: no longer removed.
  if (c.removed?.[slug] !== undefined) delete c.removed[slug];
  if (had && had.tier !== tier) throw new Error(`${had.name} is ${had.tier === 'free' ? 'free' : 'on request'} now. To change its tier, remove it first (POST /api/site-logins/remove), then set it up again.`);
  if (input.manager !== undefined && !isManagerId(input.manager)) throw new Error('Unknown password manager.');
  let manager: ManagerId = (input.manager as ManagerId | undefined) ?? 'onepassword';
  if (tier === 'free') {
    if (typeof input.token !== 'string') throw new Error('A free vault needs its token.');
    const of = managerOfToken(input.token);
    if (!of) throw new Error('That is not a token of a password manager Taskdesk reads.');
    if (input.manager !== undefined && of !== manager) throw new Error('The token belongs to another password manager.');
    manager = of;
  }
  // A vault of Taskdesk's own password manager keeps its slug: another manager's vault of that name never replaces it.
  if (had && (had.manager === 'taskdesk') !== (manager === 'taskdesk')) throw new Error(`A vault named "${had.name}" is already set up from ${had.manager === 'taskdesk' ? "Taskdesk's own password manager" : 'another password manager'}; give this one another name.`);
  const v: VaultCfg = { slug, name, account, tier, addedAt: Date.now(), ...(manager !== 'onepassword' ? { manager } : {}) };
  if (tier === 'free') {
    writeLoginToken(person, slug, input.token as string);
  } else {
    if (input.token !== undefined) throw new Error('An on-request token is never sent in the clear.');
    const toPhone = input.sealed !== undefined && input.sealed !== null;
    const toMac = input.sealedMac !== undefined && input.sealedMac !== null;
    // Each device holds its own copy: the phone's, the computer's, or both. A vault needs at least one of them.
    if (!toPhone && !toMac) throw new Error(c.key || c.computers?.length ? 'An on-request vault needs its token sealed to your phone or your computer.' : 'No phone or computer key yet: set up the phone app (Settings › Passwords and keys › Your devices › Website logins) or this computer (Settings › Passwords and keys › Your devices › Computers).');
    if (toPhone) {
      if (!c.key) throw new Error('No phone key yet: on the phone, Settings › Passwords and keys › Your devices › Website logins › Set up.');
      if (!isSealed(input.sealed, c.key.publicKey)) throw new Error('The sealed token does not fit the phone key the server has.');
      v.sealed = input.sealed as Sealed;
    }
    // The computer's copy of the same token (the setup checked the computer key itself).
    if (toMac) {
      // One box per computer: a list, or one box (a computer's own 1Password setup) sealed to one of the computer keys.
      const given = (Array.isArray(input.sealedMac) ? input.sealedMac : [input.sealedMac]) as unknown[];
      if (!computersOf(person).length) throw new Error('No computer is set up for website logins: the token cannot be sealed to one.');
      for (const b of given) {
        if (!computersOf(person).some((m) => isSealed(b, m.publicKey))) throw new Error('The computer copy of the token does not fit a computer key the server has.');
        v.sealedComputers = withBox(v.sealedComputers, b as Sealed);
      }
    }
    if (typeof input.tokenHash !== 'string' || !/^[a-f0-9]{64}$/.test(input.tokenHash)) throw new Error('An on-request vault needs the hash of its token (tokenHash).');
    v.tokenHash = input.tokenHash;
    deleteLoginToken(person, slug);
  }
  if (Array.isArray(input.index)) v.index = cleanIndex(input.index, tier);
  if (Array.isArray(input.cards)) v.cards = cleanCards(input.cards);
  else if (had?.cards) v.cards = had.cards;
  if (v.index) v.indexedAt = Date.now();
  c.vaults = [...c.vaults.filter((x) => x.slug !== slug), v];
  save();
  return v;
}

/** A vault's new name (the slug stays its id): Taskdesk's own vaults after a rename, or a connected vault renamed in
 *  its password manager (the next list read says so). */
export function renameVault(person: string, slug: string, name: string): VaultCfg | null {
  const n = nameOf(name);
  const v = load().people[person]?.vaults.find((x) => x.slug === slug);
  if (!v || !n || v.name === n) return v ?? null;
  v.name = n;
  save();
  return v;
}
const nameOf = (s: unknown) => (typeof s === 'string' ? s.trim().replace(/\s+/g, ' ').slice(0, 100) : '');

function cleanCards(list: unknown[]): CardMeta[] {
  const out: CardMeta[] = [];
  for (const raw of list.slice(0, 200)) {
    const c = raw as CardMeta;
    if (!c || typeof c.id !== 'string' || !ITEM_ID.test(c.id) || typeof c.last4 !== 'string' || !/^\d{4}$/.test(c.last4)) continue;
    out.push({ id: c.id, title: String(c.title ?? '').slice(0, 120), last4: c.last4, ...(typeof c.exp === 'string' && /^\d{2}\/\d{4}$/.test(c.exp) ? { exp: c.exp } : typeof c.expHint === 'string' && /^[^\d]*(9[^\d]*)*$/.test(c.expHint) ? { expHint: c.expHint.slice(0, 200) } : {}) });
  }
  return out;
}

/** A new item list for a vault without a new token (`logins-setup.ts --reindex` on the Mac: the person's own
 *  1Password reads titles, URLs and the cards' last 4 digits and expiry; nothing secret is sent). */
export function setIndex(person: string, input: { slug?: string; name: unknown; index?: unknown; cards?: unknown }): VaultCfg {
  const slug = input.slug ?? slugOf(String(input.name ?? ''));
  const v = vaultsOf(person).find((x) => x.slug === slug);
  if (!v) throw new Error('No such vault: set it up first.');
  if (Array.isArray(input.index)) {
    v.index = cleanIndex(input.index, v.tier);
    v.indexedAt = Date.now();
  }
  if (Array.isArray(input.cards)) v.cards = cleanCards(input.cards);
  save();
  return v;
}

function cleanIndex(list: unknown[], tier: Tier): ItemMeta[] {
  const out: ItemMeta[] = [];
  for (const raw of list.slice(0, 2000)) {
    const it = raw as ItemMeta;
    if (!it || typeof it.id !== 'string' || !ITEM_ID.test(it.id) || !Array.isArray(it.hosts)) continue;
    const hosts = it.hosts.filter((h) => typeof h === 'string' && /^[a-z0-9.-]{1,253}$/.test(h)).slice(0, 10);
    if (!hosts.length && tier !== 'item') continue;
    // Usernames of on-request vaults stay off the server.
    out.push({ id: it.id, title: String(it.title ?? '').slice(0, 120), hosts, ...(tier !== 'request' && typeof it.user === 'string' ? { user: it.user.slice(0, 200) } : {}), ...(it.fill === false ? { fill: false as const } : {}) });
  }
  return out;
}

/** The Mac's sync of its item vaults (itemsonmac.ts, over the Mac channel): per vault the list (no secrets). `full`:
 *  the list is the whole vault. A vault the Mac no longer syncs stays until it is removed. Secrets never come here. */
/** A Taskdesk vault of that name (pwstore.ts keeps it in <data>/passwords/<person>/<slug>.json); read here by its file,
 *  since pwstore imports this module. */
const ownVaultFile = (person: string, slug: string) => fs.existsSync(path.join(DATA_DIR, 'passwords', person || '_single', `${slug}.json`));

export function syncItemVaults(person: string, input: unknown): { vaults: number } {
  const c = cfgOf(person);
  const list = Array.isArray(input) ? input.slice(0, 20) : [];
  for (const raw of list) {
    // `name`: the vault as the Mac set it up (its id, the slug); `title`: its name in 1Password now (renamed there).
    const r = raw as { name?: unknown; title?: unknown; account?: unknown; addedAt?: unknown; index?: unknown; cards?: unknown };
    const name = String(r.name ?? '').trim();
    const slug = slugOf(name);
    if (!name || name.length > 100 || !SLUG.test(slug)) continue;
    let v = c.vaults.find((x) => x.slug === slug);
    // Removed by the person: the computer's list does not bring it back (it forgets the token, items-forget).
    if (!v && stillRemoved(c, slug, r.addedAt)) continue;
    if (v && v.tier !== 'item') continue; // a free or token vault of the same name stays as it is
    if (!v && ownVaultFile(person, slug)) continue; // a Taskdesk vault (pwstore.ts) has that name: it stays the one agents change
    if (!v) {
      v = { slug, name, account: String(r.account ?? '').slice(0, 200), tier: 'item', addedAt: Date.now() };
      c.vaults.push(v);
    }
    if (Array.isArray(r.index)) {
      v.index = cleanIndex(r.index, 'item');
      v.indexedAt = Date.now();
    }
    if (Array.isArray(r.cards)) v.cards = cleanCards(r.cards);
    if (nameOf(r.title)) v.name = nameOf(r.title);
    // The copies of before the SDK rebuild go.
    delete v.snaps;
  }
  save();
  return { vaults: list.length };
}

/** The iPhone's copy of a vault's read+write token: sealed to the phone's key for the purpose "keep" (sealed.ts), so
 *  only the phone opens it, and only to use it itself. It comes from the setup on the Mac (POST /api/site-logins/phone-token), from the paired Mac by itself
 *  (items-share: companion mode, the Mac seals its own tokens to the phone key the iPhone signed) or from the iPhone's
 *  own setup (no Mac). With it the iPhone reads, changes and lists the vault itself, also while the Mac is offline.
 *  An item vault is made if nobody listed it yet; a free vault must exist (its read-only token is the server's). */
export function setPhoneToken(person: string, input: { name: unknown; account: unknown; sealed: unknown; addedAt?: unknown }, fromComputer = false): VaultCfg {
  const c = cfgOf(person);
  const name = String(input.name ?? '').trim();
  const slug = slugOf(name);
  if (!name || name.length > 100 || !SLUG.test(slug)) throw new Error('A vault name is needed.');
  // The computer's own share (items-share) of a vault the person removed: refused. A setup (the person) adds it again.
  if (fromComputer && !c.vaults.some((x) => x.slug === slug) && stillRemoved(c, slug, input.addedAt)) throw new Error(`${name} was removed in Settings › Passwords and keys.`);
  if (!fromComputer && c.removed?.[slug] !== undefined) delete c.removed[slug];
  if (!c.key) throw new Error('No phone key yet: on the phone, Settings › Passwords and keys › Your devices › Website logins › Set up.');
  if (!isSealed(input.sealed, c.key.publicKey)) throw new Error('The sealed token does not fit the phone key the server has.');
  let v = c.vaults.find((x) => x.slug === slug);
  if (v && v.tier === 'request') throw new Error(`${v.name} is on request here: remove it first.`);
  if (!v) {
    v = { slug, name, account: String(input.account ?? '').slice(0, 200), tier: 'item', addedAt: Date.now() };
    c.vaults.push(v);
  }
  v.sealed = input.sealed as Sealed;
  save();
  return v;
}

/** The iPhone's own list of a vault it holds a token for (companion mode while the Mac is offline, or no Mac at all):
 *  the same list the Mac sends (vaultops.cjs listing; no secrets). Only item vaults: a free vault's list is the
 *  server's own read. */
export function setPhoneList(person: string, input: { vault: unknown; title?: unknown; index?: unknown; cards?: unknown }): VaultCfg {
  const c = load().people[person];
  const v = c?.vaults.find((x) => x.slug === input.vault);
  if (!c || !v) throw new Error('No such vault.');
  if (v.tier !== 'item') throw new Error(`${v.name} is ${v.tier === 'free' ? 'free (the server reads its list itself)' : 'on request'}.`);
  if (!c.key || !isSealed(v.sealed, c.key.publicKey)) throw new Error(`This phone holds no token for ${v.name}.`);
  if (!Array.isArray(input.index)) throw new Error('No list.');
  v.index = cleanIndex(input.index, 'item');
  v.indexedAt = Date.now();
  if (Array.isArray(input.cards)) v.cards = cleanCards(input.cards);
  if (nameOf(input.title)) v.name = nameOf(input.title);
  save();
  return v;
}

/** The vaults (item and free) without a token copy for the iPhone key the server has now: the paired Mac seals its
 *  own tokens of these to that key (companion mode, items-config). */
export function phoneNeeds(person: string): string[] {
  const c = load().people[person];
  if (!c?.key) return [];
  return c.vaults.filter((v) => (v.tier === 'item' || v.tier === 'free') && !isSealed(v.sealed, c.key!.publicKey)).map((v) => v.slug);
}

/** Removes a vault. A 1Password vault (item or free) is also marked removed, so the computer forgets its token there
 *  and its next list does not add it back (itemsonmac.ts sends items-forget). `keepOnComputer`: the setup script
 *  replaces a vault of the same name and keeps the computer's token. */
export function removeVault(person: string, slug: unknown, opts: { keepOnComputer?: boolean; now?: number } = {}): boolean {
  const c = load().people[person];
  if (!c || typeof slug !== 'string') return false;
  const v = c.vaults.find((x) => x.slug === slug);
  c.vaults = c.vaults.filter((x) => x.slug !== slug);
  if (v && !opts.keepOnComputer && (v.tier === 'item' || v.tier === 'free') && (v.manager ?? 'onepassword') === 'onepassword') {
    c.removed = { ...c.removed, [slug]: opts.now ?? Date.now() };
  }
  deleteLoginToken(person, slug);
  save();
  return !!v;
}

/** The 1Password vaults the person removed, by slug, with when: the computer forgets its tokens for these. */
export const removedVaults = (person: string): Record<string, number> => ({ ...load().people[person]?.removed });

/** Whether a computer's vault was removed by the person after it was set up there (`addedAt`, the computer's own
 *  time; missing on computers from before: then it is older). A newer setup ends the mark. */
function stillRemoved(c: PersonCfg, slug: string, addedAt: unknown): boolean {
  const at = c.removed?.[slug];
  if (at === undefined) return false;
  if (typeof addedAt === 'number' && addedAt > at) {
    delete c.removed![slug];
    return false;
  }
  return true;
}

// ---------- grants ----------

/** The secrets of an approved card, per grant: memory only, until its one fill. */
const cardSecrets = new Map<string, { meta: CardMeta; s: CardSecrets }>();
/** The values of approved keys (kind `secret`), per grant: memory only, until the approval ends. */
const keyValues = new Map<string, Map<string, { name: string; value: string }>>();
/** The secrets of approved items, per grant: memory only. */
const secrets = new Map<string, Map<string, { meta: ItemMeta; vault: string; s: ItemSecrets }>>();
/** Every secret value this process holds right now (approved logins, OTP seeds, cards): clipboard.ts refuses to copy
 *  any of them, so an agent cannot move a vault secret to the person's clipboard. */
export function heldSecrets(): string[] {
  const out: string[] = [];
  for (const items of secrets.values()) for (const { s } of items.values()) for (const v of [s.password, s.otp]) if (v) out.push(v);
  for (const { s } of cardSecrets.values()) for (const v of [s.number, s.cvc]) if (v) out.push(v);
  return out;
}
const waiters = new Map<string, Set<() => void>>();
type GrantListener = (g: LoginGrant, change: 'requested' | 'added' | 'decided' | 'fill') => void;
const listeners = new Set<GrantListener>();
/** Every change of a request (tools.ts: activity rows and pushes; loginsonmac.ts: the Mac's dialog). */
export const onLoginGrantChange = (fn: GrantListener) => void listeners.add(fn);
const tell: GrantListener = (g, change) => {
  for (const fn of listeners) {
    try {
      fn(g, change);
    } catch (e) {
      console.log(`[logins] listener: ${(e as Error).message}`);
    }
  }
};
const gid = () => `login_${randomBytes(6).toString('hex')}`;

export function loginGrantsOf(person: string): LoginGrant[] {
  sweep();
  const mine = load().grants.filter((g) => g.person === person);
  const open = (g: LoginGrant) => g.state === 'pending' || g.state === 'approving' || g.state === 'active';
  const ended = new Set(mine.filter((g) => !open(g)).slice(-20));
  return mine.filter((g) => open(g) || ended.has(g)).reverse();
}
export const getLoginGrant = (id: string) => load().grants.find((g) => g.id === id);
/** The tasks with an open request or a live approval (for the check at start, taskapprovals.ts). */
export const openLoginTaskIds = () => [...new Set(load().grants.filter((g) => g.state === 'pending' || g.state === 'approving' || g.state === 'active').map((g) => g.taskId))];
/** The person's open requests (waiting for an approval), oldest first. */
export const openLoginGrants = (person: string) => load().grants.filter((g) => g.person === person && g.state === 'pending');

function finish(g: LoginGrant, state: LoginGrant['state'], by?: LoginGrant['endedBy']) {
  g.state = state;
  if (by) g.endedBy = by;
  g.decidedAt ??= Date.now();
  dropChangeSecrets(g);
  secrets.delete(g.id);
  cardSecrets.delete(g.id);
  keyValues.delete(g.id);
  wake(g.id);
  tell(g, 'decided');
}

/** Room for one more open request of the task: beyond MAX_OPEN_PER_TASK the oldest open ones close. */
function capOpen(taskId: string) {
  const open = load().grants.filter((g) => g.taskId === taskId && g.state === 'pending');
  for (const g of open.slice(0, Math.max(0, open.length - MAX_OPEN_PER_TASK + 1))) finish(g, 'expired', 'replaced');
}

export function sweep(now = Date.now()) {
  let changed = false;
  for (const g of load().grants) {
    if (g.kind === 'change' && g.state === 'approving') {
      if (now - (g.decidedAt ?? g.createdAt) > CHANGE_WAIT_MS) (finish(g, 'expired'), (changed = true));
    } else if (g.state === 'active' && (g.until ?? 0) <= now) (finish(g, 'ended', 'time'), (changed = true));
  }
  if (changed) save();
}
// Secrets go at their end even when nothing else happens.
setInterval(() => sweep(), 30_000).unref();

/** The task's active approval for this site that holds this item's secrets (or any item of the site). */
export function activeFor(taskId: string, site: string, key?: string): LoginGrant | undefined {
  sweep();
  return load()
    .grants.filter((g) => g.taskId === taskId && g.state === 'active' && g.sites.includes(site))
    .reverse()
    .find((g) => {
      const m = secrets.get(g.id);
      return !!m && (key ? m.has(key) : m.size > 0);
    });
}

/** The approved items of a task for a site (no secrets): what an approval fetched. */
export function approvedItems(taskId: string, site: string): { key: string; vault: string; meta: ItemMeta; grant: string }[] {
  sweep();
  const out: { key: string; vault: string; meta: ItemMeta; grant: string }[] = [];
  for (const g of load().grants) {
    if (g.taskId !== taskId || g.state !== 'active' || !g.sites.includes(site)) continue;
    for (const [key, v] of secrets.get(g.id) ?? []) out.push({ key, vault: v.vault, meta: v.meta, grant: g.id });
  }
  return out;
}

/** The secrets of an approved item (only inside this process: the fill). */
export function secretsOf(grantId: string, key: string): ItemSecrets | null {
  const g = getLoginGrant(grantId);
  if (!g || g.state !== 'active' || (g.until ?? 0) <= Date.now()) return null;
  return secrets.get(grantId)?.get(key)?.s ?? null;
}

/** Asks the phone for an on-request item (or a site without a known item): joins the task's open request from the
 *  last BUNDLE_MS, else a new one. */
export function requestLogin(input: { person: string; taskId: string; taskTitle: string; reason: string; site: string; host: string; vaults: string[]; item?: { vault: string; id: string; title: string } }, now = Date.now()): { grant: LoginGrant; joined: boolean } {
  sweep(now);
  const reason = input.reason.trim().slice(0, 300);
  if (reason.length < 3) throw new Error('Say what you need the login for (reason).');
  // Item vaults hand over only named items: a site without a named item asks for its matching items there.
  const itemVaults = input.item ? [] : vaultsOf(input.person).filter((v) => v.tier === 'item' && input.vaults.includes(v.slug));
  const found = itemVaults.flatMap((v) => matchItems((v.index ?? []).filter((m) => m.fill !== false), input.host).slice(0, 5).map((m) => ({ vault: v.slug, id: m.id, title: m.title, host: input.host })));
  const tokenVaults = input.vaults.filter((s) => !itemVaults.some((v) => v.slug === s));
  if (!input.item && !found.length && !tokenVaults.length) throw new Error(`No login for ${input.site} in the vaults on request.`);
  const wants: LoginGrant['items'] = input.item ? [{ vault: input.item.vault, id: input.item.id, title: input.item.title, host: input.host }] : [...found, ...(tokenVaults.length ? [{ vault: tokenVaults[0], title: `Any login for ${input.site}`, host: input.host }] : [])];
  const vaults = input.item ? [input.item.vault] : [...new Set([...found.map((f) => f.vault), ...tokenVaults])];
  // Joins the task's open request from the last BUNDLE_MS, or its open request for this site however old (requests
  // never run out, so asking again must not pile up new ones). Anything new is a new revision: the phone and the Mac
  // show it again, and an approval of what they showed before is refused.
  const mine = (g: LoginGrant) => g.person === input.person && g.taskId === input.taskId && g.state === 'pending' && !g.kind;
  const open = load().grants.find((g) => mine(g) && now - g.createdAt <= BUNDLE_MS) ?? load().grants.find((g) => mine(g) && g.sites.includes(input.site));
  if (open) {
    const add = wants.filter((w) => !open.items.some((i) => i.vault === w.vault && i.id === w.id && i.host === w.host));
    const newSite = !open.sites.includes(input.site);
    const newVaults = vaults.filter((v) => !open.vaults.includes(v));
    open.items.push(...add);
    if (newSite) open.sites.push(input.site);
    open.vaults.push(...newVaults);
    // Only what the approval releases (items, sites, vaults) is a new revision. Another wording of the reason is not:
    // it is added while there is room (the start the person saw first stays), and asks nothing again.
    const more = `${open.reason} · ${reason}`;
    if (!open.reason.includes(reason) && more.length <= 600) open.reason = more;
    const changed = add.length > 0 || newSite || newVaults.length > 0;
    if (changed) open.rev++;
    save();
    if (changed) tell(open, 'added');
    return { grant: open, joined: true };
  }
  const recent = recentAsks(input.taskId, now);
  if (recent >= MAX_REQUESTS_10MIN) throw tooManyAsks(input.taskId, recent, ' for logins', now);
  capOpen(input.taskId);
  const g: LoginGrant = {
    id: gid(),
    person: input.person,
    taskId: input.taskId,
    taskTitle: input.taskTitle.slice(0, 90),
    reason,
    sites: [input.site],
    items: wants,
    vaults: [...vaults],
    minutes: minutesOf(input.person),
    createdAt: now,
    state: 'pending',
    rev: 1,
    fills: [],
  };
  load().grants.push(g);
  save();
  tell(g, 'requested');
  return { grant: g, joined: false };
}

// ---------- keys (Settings › Passwords and keys › Keys, server/secrets.ts) ----------

/** The label a key's request shows where a login shows its site (phones, the computer's dialog). */
export const keySite = (name: string) => `${name} (key)`;

/** Asks for a key of an "Asks you" vault for one task (`taskdesk secret get` in that task): the same approval as a
 *  login (Face ID / Touch ID opens the vault's release copy), bundled with the task's open request for the same key. */
export function requestSecret(input: { person: string; taskId: string; taskTitle: string; reason: string; item?: { vault: string; id: string; name: string }; more?: { vault: string; id: string; name: string }[]; mint?: LoginGrant['mint']; site?: string; minutes?: number; /** the person's own "Try again": no limit on the agent's requests stops it */ again?: boolean }, now = Date.now()): LoginGrant {
  sweep(now);
  const all = [...(input.item ? [input.item] : []), ...(input.more ?? [])];
  if (!all.length && !input.mint) throw new Error('Nothing to approve.');
  const label = input.mint?.title ?? all[0].name;
  const reason = input.reason.trim().slice(0, 300) || `uses ${label}`;
  // A sealed connector (connseal.ts) asks for its credential and its keys at once, under its own label.
  const site = input.site ?? keySite(label);
  const open = load().grants.find((g) => g.kind === 'secret' && g.person === input.person && g.taskId === input.taskId && (g.state === 'pending' || g.state === 'approving') && g.sites.includes(site));
  if (open) return open;
  const recent = recentAsks(input.taskId, now);
  if (recent >= MAX_REQUESTS_10MIN && !input.again) throw tooManyAsks(input.taskId, recent, '', now);
  capOpen(input.taskId);
  const g: LoginGrant = {
    id: gid(),
    person: input.person,
    taskId: input.taskId,
    taskTitle: input.taskTitle.slice(0, 90),
    reason,
    sites: [site],
    items: [...(input.mint ? [{ vault: input.mint.vault, id: input.mint.id, title: input.mint.title, host: '' }] : []), ...all.map((i) => ({ vault: i.vault, id: i.id, title: i.name, host: '' }))],
    // Only the vaults whose key a device releases (API keys): never the sign-in's.
    vaults: [...new Set(all.map((i) => i.vault))],
    minutes: input.minutes ?? minutesOf(input.person),
    createdAt: now,
    state: 'pending',
    rev: 1,
    fills: [],
    kind: 'secret',
    ...(input.mint ? { mint: { ...input.mint } } : {}),
  };
  load().grants.push(g);
  save();
  tell(g, 'requested');
  return g;
}

// ---------- sealed connectors: the device mints (connseal.ts) ----------

/** The boxes a device needs for a mint request: its `keep` box of the sign-in's vault (and of `moveTo`'s), the sealed
 *  sign-in. connseal.ts sets it (pwstore.ts cannot be imported here). `device`: a computer's public key, or 'phone'. */
type MintBoxes = (g: LoginGrant, device: string) => { box: Sealed; keep: Sealed; moveKeep?: Sealed } | null;
let mintBoxes: MintBoxes = () => null;
export const setMintBoxes = (fn: MintBoxes) => void (mintBoxes = fn);

/** The `mint` part of a request for one device, or null when that device cannot open it (no box of its own). */
export function mintAskOf(g: LoginGrant, device: string): Record<string, unknown> | null {
  if (!g.mint) return null;
  const b = mintBoxes(g, device);
  if (!b || (g.mint.moveTo && !b.moveKeep)) return null;
  return {
    vault: g.mint.vault,
    item: g.mint.id,
    name: g.mint.title,
    box: b.box,
    keep: b.keep,
    ...(g.mint.moveTo ? { moveTo: { vault: g.mint.moveTo.vault, item: g.mint.moveTo.id, keep: b.moveKeep } } : {}),
    ...(g.mint.reveal ? { reveal: true } : {}),
  };
}

/**
 * A device moved a connector's sign-in into "Connector sign-ins" (connseal.ts writeResealed): every other request and
 * approval still open for it points there now, without a move of its own. Otherwise the next one found no sign-in at
 * its old place, the device got no boxes and its approval failed ("This phone has no token for these logins yet").
 * `except`: the request that made the move (connseal.ts sets its own). Returns how many it changed.
 */
export function retargetMint(person: string, from: { vault: string; id: string }, to: { vault: string; id: string }, except?: string): number {
  let n = 0;
  for (const g of load().grants) {
    if (g.person !== person || g.id === except || !g.mint || g.mint.vault !== from.vault || g.mint.id !== from.id) continue;
    if (g.state !== 'pending' && g.state !== 'approving' && g.state !== 'active') continue;
    g.mint = { vault: to.vault, id: to.id, title: g.mint.title, ...(g.mint.reveal ? { reveal: true as const } : {}) };
    n++;
  }
  if (n) save();
  return n;
}

/** What happens to a mint request besides its decision: claimed (the other devices close their dialog), remint (the
 *  approving device refreshes again), forget (the approval is over: the device drops what it holds). */
type MintListener = (g: LoginGrant, change: 'claimed' | 'remint' | 'forget') => void;
const mintListeners = new Set<MintListener>();
export const onMintEvent = (fn: MintListener) => void mintListeners.add(fn);
const tellMint: MintListener = (g, change) => {
  for (const fn of mintListeners) {
    try {
      fn(g, change);
    } catch (e) {
      console.log(`[logins] mint listener: ${(e as Error).message}`);
    }
  }
};

/**
 * A device claims a mint request after the person's check, before it refreshes: only the first one gets it, so two
 * devices never refresh with the same refresh token (a provider that detects reuse ends the sign-in). `who`: the
 * device ('phone', or `computer:<public key>`).
 */
export function claimLogin(person: string, grantId: string, rev: unknown, by: 'phone' | 'mac', who: string): LoginGrant {
  const g = getLoginGrant(grantId);
  if (!g || g.person !== person) throw new Error('No such request.');
  if (!g.mint) throw new Error('This request has nothing to claim.');
  if (g.state === 'approving' && g.claimedBy === who) return g;
  if (g.state !== 'pending') throw new Error(g.state === 'approving' ? 'Approved on another device.' : `This request is ${g.state} already.`);
  if (rev !== g.rev) throw new Error('The request changed since it was shown. Look at it again.');
  g.state = 'approving';
  g.by = by;
  g.claimedBy = who;
  save();
  tellMint(g, 'claimed');
  return g;
}

/** What the device answered for a mint request, by request: memory only, taken once (connseal.ts). */
export type Minted = { minted?: { accessToken: string; expiresAt: number; scope?: string; account?: string }; resealed?: Sealed; def?: string; revealed?: string };
const mintAnswers = new Map<string, Minted>();
export const takeMinted = (grantId: string): Minted | null => {
  const m = mintAnswers.get(grantId) ?? null;
  mintAnswers.delete(grantId);
  return m;
};

/** A device's mint answer, checked: the access token and its end, the scopes, the account, a resealed sign-in. */
export function readMinted(body: unknown, now = Date.now()): Minted {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const out: Minted = {};
  if (typeof b.revealed === 'string' && b.revealed.length < 600_000) out.revealed = b.revealed;
  const m = b.minted as Record<string, unknown> | undefined;
  if (m && typeof m === 'object') {
    const exp = Number(m.expiresAt);
    if (typeof m.accessToken !== 'string' || !m.accessToken || m.accessToken.length > 16_000) throw new Error('The device sent no access token.');
    if (!Number.isFinite(exp) || exp <= now || exp > now + 25 * 3600_000) throw new Error('The access token has no sensible end.');
    out.minted = { accessToken: m.accessToken, expiresAt: exp, ...(typeof m.scope === 'string' && m.scope.length < 4000 ? { scope: m.scope } : {}), ...(typeof m.account === 'string' && m.account.length < 200 ? { account: m.account } : {}) };
  }
  if (b.resealed !== undefined) {
    const r = b.resealed as Sealed;
    if (!r || r.v !== 2 || typeof r.epk !== 'string' || typeof r.box !== 'string' || typeof r.kid !== 'string' || r.box.length > 400_000) throw new Error('The resealed sign-in is not a sealed box.');
    out.resealed = { v: 2, epk: r.epk, box: r.box, kid: r.kid };
  }
  if (typeof b.def === 'string' && /^[a-f0-9]{8,64}$/.test(b.def)) out.def = b.def;
  if (!out.minted && !out.revealed) throw new Error('The device sent nothing.');
  return out;
}

/** Why an answer without a mint is refused (an app from before the device minted). */
export const UPDATE_TO_MINT = 'Update the Taskdesk app on this device to approve this connector: the device now refreshes its sign-in itself and hands over only a short-lived access token. The request stays open for a device that can.';

const remints = new Map<string, { resolve: (m: Minted | null) => void; timer: NodeJS.Timeout }>();
/** How long a refresh later in the approval waits for the approving device. */
export const REMINT_MS = 45_000;

/**
 * Later in an approval (its access token ends): the device that approved it refreshes again without asking the person
 * (it holds the opened sign-in until the approval's end). Resolves with its answer, or null when it did not answer in
 * time (a phone the system suspended, a computer asleep).
 */
export function askRemint(grantId: string, ms = REMINT_MS): Promise<Minted | null> {
  const g = getLoginGrant(grantId);
  if (!g?.mint || !g.claimedBy || g.mint.reveal) return Promise.resolve(null);
  const had = remints.get(grantId);
  if (had) return new Promise((resolve) => {
    const prev = had.resolve;
    had.resolve = (m) => (prev(m), resolve(m));
  });
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      remints.delete(grantId);
      resolve(null);
    }, ms);
    timer.unref?.();
    remints.set(grantId, { resolve, timer });
    tellMint(g, 'remint');
  });
}
/** Whether a refresh waits for this device's answer (the phone's view shows it). */
export const remintWaiting = (grantId: string) => remints.has(grantId);

/** The approving device's answer to `askRemint`: only from that device. */
export function answerRemint(person: string, grantId: string, who: string, body: unknown): boolean {
  const g = getLoginGrant(grantId);
  const w = remints.get(grantId);
  if (!g || g.person !== person || !w || g.claimedBy !== who) return false;
  let m: Minted | null = null;
  try {
    m = readMinted(body);
  } catch {
    m = null;
  }
  clearTimeout(w.timer);
  remints.delete(grantId);
  w.resolve(m?.minted ? m : null);
  return true;
}

/** The approval that a mint request opened is over: the approving device drops what it holds. */
export function forgetMint(grantId: string) {
  const g = getLoginGrant(grantId);
  if (!g?.mint || !g.claimedBy) return;
  const w = remints.get(grantId);
  if (w) {
    clearTimeout(w.timer);
    remints.delete(grantId);
    w.resolve(null);
  }
  tellMint(g, 'forget');
}

/** A sealed connector's approval took its values (connseal.ts): they leave this approval, which is over (`used`), so
 *  no `taskdesk secret get` of the task reads them. */
export function takeSecretValues(grantId: string): Map<string, { name: string; value: string }> | null {
  const g = getLoginGrant(grantId);
  const vals = keyValues.get(grantId);
  if (!g || g.kind !== 'secret' || g.state !== 'active' || !vals) return null;
  const out = new Map(vals);
  finish(g, 'ended', 'used');
  save();
  return out;
}

/** The task's approved value of this key (vault/item), while its approval lasts. */
export function activeSecretValue(taskId: string, vault: string, id: string): string | null {
  sweep();
  for (const g of load().grants) {
    if (g.kind !== 'secret' || g.taskId !== taskId || g.state !== 'active' || (g.until ?? 0) <= Date.now() || !g.vaults.includes(vault)) continue;
    const v = keyValues.get(g.id)?.get(id);
    if (v) return v.value;
  }
  return null;
}

/** How long an approved card waits for its one fill. */
export const CARD_MINUTES = 10;

/** Asks for one card fill (always on request, never bundled): the site, the card, the reason, the amount. */
export function requestCard(input: { person: string; taskId: string; taskTitle: string; reason: string; site: string; host: string; card: { vault: string; id: string; title: string; last4: string }; amount?: string; submit: boolean }, now = Date.now()): LoginGrant {
  sweep(now);
  const reason = input.reason.trim().slice(0, 300);
  if (reason.length < 3) throw new Error('Say what you pay for (reason).');
  const amount = input.amount?.trim().slice(0, 40);
  const openHere = load().grants.filter((g) => g.kind === 'card' && g.taskId === input.taskId && (g.state === 'pending' || g.state === 'approving') && g.sites.includes(input.site));
  // The same payment asked again (same card, amount and submit) waits for the request already shown.
  const same = openHere.find((g) => g.card?.id === input.card.id && (g.submit === true) === input.submit && (g.amount ?? '') === (amount ?? ''));
  if (same) return same;
  const recent = recentAsks(input.taskId, now);
  if (recent >= MAX_REQUESTS_10MIN) throw tooManyAsks(input.taskId, recent, '', now);
  // Another payment on this site replaces the task's open card request: a late approval must never pay an amount (or
  // press a pay button) the person did not see.
  for (const old of openHere.filter((g) => g.state === 'pending')) finish(old, 'expired', 'replaced');
  capOpen(input.taskId);
  const g: LoginGrant = {
    id: gid(),
    person: input.person,
    taskId: input.taskId,
    taskTitle: input.taskTitle.slice(0, 90),
    reason,
    sites: [input.site],
    items: [{ vault: input.card.vault, id: input.card.id, title: `${input.card.title} •••• ${input.card.last4}`, host: input.host }],
    vaults: [input.card.vault],
    minutes: CARD_MINUTES,
    createdAt: now,
    state: 'pending',
    rev: 1,
    fills: [],
    kind: 'card',
    card: { ...input.card },
    ...(amount ? { amount } : {}),
    submit: input.submit,
  };
  load().grants.push(g);
  save();
  tell(g, 'requested');
  return g;
}

/** The amount as a card request keeps it (what the approval showed). */
export const cardAmount = (amount?: string) => amount?.trim().slice(0, 40) || '';

/** The task's approved, unused card for this site, this card and exactly the payment approved: the same amount and
 *  the same submit (a fill for another amount, or one that presses pay when the approval did not, asks again). */
export function activeCard(taskId: string, site: string, cardId: string, submit: boolean, amount?: string): LoginGrant | undefined {
  sweep();
  return load().grants.find((g) => g.kind === 'card' && g.taskId === taskId && g.state === 'active' && g.sites.includes(site) && g.card?.id === cardId && (g.submit === true) === submit && (g.amount ?? '') === cardAmount(amount) && cardSecrets.has(g.id));
}

/** The card's secrets for its fill (only inside this process). */
export function cardSecretsOf(grantId: string): CardSecrets | null {
  const g = getLoginGrant(grantId);
  if (!g || g.kind !== 'card' || g.state !== 'active' || (g.until ?? 0) <= Date.now()) return null;
  return cardSecrets.get(grantId)?.s ?? null;
}

/** The one fill happened: the approval is used up, its secrets are gone. */
export function useCard(grantId: string) {
  const g = getLoginGrant(grantId);
  if (!g || g.kind !== 'card' || g.state !== 'active') return;
  finish(g, 'ended', 'used');
  save();
}

// ---------- changes of items (itemlogins.ts; run on the Mac) ----------

/** How long an approved change waits for the Mac (asleep, offline) before it is dropped. */
export const CHANGE_WAIT_MS = CHANGE_SIGNED_MS;

/** Asks for one change of an item vault (create, edit, delete, move): always its own request, never bundled. */
export function requestChange(input: { person: string; taskId: string; taskTitle: string; reason: string; change: ItemChange }, now = Date.now()): LoginGrant {
  sweep(now);
  const reason = input.reason.trim().slice(0, 300);
  if (reason.length < 3) throw new Error('Say why (reason).');
  const vaults = vaultsOf(input.person);
  const v = vaults.find((x) => x.slug === input.change.vault);
  if (!v) throw new Error(`${input.change.vault} is not a vault of yours in Taskdesk (vault slugs from login_list).`);
  if (v.tier === 'request') throw new Error(`${v.name} is an on-request vault: the Mac cannot change it (only vaults set up with --item or --free on the Mac).`);
  const to = input.change.op === 'move' ? vaults.find((x) => x.slug === (input.change as { to: string }).to) : undefined;
  if (input.change.op === 'move' && (!to || to.tier === 'request' || to.account !== v.account)) throw new Error('Moves go only between vaults of the same 1Password account that the Mac can change.');
  // The Mac said which vaults it holds a token for: one it lacks (a free vault set up before login_change) fails there
  // anyway, so say it now, with what to do, instead of asking the person for nothing.
  const mv = load().people[input.person]?.macVaults;
  const phoneHas = (x: VaultCfg) => { const k = load().people[input.person]?.key; return !!k && isSealed(x.sealed, k.publicKey); };
  // The iPhone holds a token for every vault of the change: it makes the change itself (the Mac may be offline or
  // missing). Else the Mac makes it and must hold them all (a move needs one device with both vaults).
  const onPhone = [v, ...(to ? [to] : [])].every(phoneHas);
  for (const x of onPhone ? [] : [v, ...(to ? [to] : [])]) {
    if (mv && !mv.slugs.includes(x.slug)) throw new Error(`Your Mac has no read+write token for ${x.name} yet, so it cannot make this change. ${x.tier === 'free' ? `Run the logins setup on the Mac again for it (node ~/.taskdesk/app/scripts/logins-setup.ts --free "${x.account}:${x.name}", docs/logins.md): since login_change it also keeps a token for changes there.` : `Run the logins setup on the Mac again with --item "${x.account}:${x.name}".`} Then ask again.`);
  }
  const before = 'item' in input.change ? v.index?.find((m) => m.id === (input.change as { item: string }).item) : undefined;
  if ('item' in input.change && !before) throw new Error('No such item in that vault (item_id from login_list).');
  const recent = recentAsks(input.taskId, now);
  if (recent >= MAX_REQUESTS_10MIN * 2) throw tooManyAsks(input.taskId, recent, '', now);
  capOpen(input.taskId);
  const name = (s: string) => vaults.find((x) => x.slug === s)?.name ?? s;
  const host = before?.hosts[0] ?? ('fields' in input.change && input.change.fields.url ? new URL(input.change.fields.url).hostname : '');
  const g: LoginGrant = {
    id: gid(),
    person: input.person,
    taskId: input.taskId,
    taskTitle: input.taskTitle.slice(0, 90),
    reason,
    sites: host ? [siteOf(host)] : [],
    items: [{ vault: v.slug, ...(before ? { id: before.id } : {}), title: before?.title ?? ('fields' in input.change ? input.change.fields.title || input.change.fields.url || 'New login' : 'New login'), host }],
    vaults: [v.slug],
    minutes: 0,
    createdAt: now,
    state: 'pending',
    rev: 1,
    fills: [],
    kind: 'change',
    change: input.change,
    lines: changeLines(input.change, before ? { title: before.title, url: before.hosts[0], username: before.user } : undefined, name),
  };
  load().grants.push(g);
  save();
  tell(g, 'requested');
  return g;
}

/** The text the phone signs for this request (a release of its items, or its change), valid for SIGNED_MS. It holds
 *  everything the phone shows for it (task, reason, sites, vaults with their accounts, items, the change with the
 *  item as it was), so the phone draws the request from the text it signs and nothing else (docs/logins.md). */
export function signTextOf(g: LoginGrant, now = Date.now()): string | null {
  if (g.state !== 'pending') return null;
  const notAfter = now + SIGNED_MS;
  const vs = vaultsOf(g.person);
  const label = (slug: string) => {
    const v = vs.find((x) => x.slug === slug);
    return v ? { name: v.name, account: v.account } : null;
  };
  const labels = (slugs: string[]) => {
    const out: Record<string, { name: string; account: string }> = {};
    for (const s of slugs) {
      const l = label(s);
      if (!l) return null;
      out[s] = l;
    }
    return out;
  };
  const common = { id: g.id, rev: g.rev, person: g.person, task: g.taskTitle, reason: g.reason };
  if (g.kind === 'change' && g.change) {
    const vaults = labels([g.change.vault, ...(g.change.op === 'move' ? [g.change.to] : [])]);
    if (!vaults) return null;
    const m = 'item' in g.change ? vs.find((v) => v.slug === g.change!.vault)?.index?.find((x) => x.id === (g.change as { item: string }).item) : undefined;
    if ('item' in g.change && !m) return null;
    const before = m ? { title: m.title, ...(m.hosts[0] ? { url: m.hosts[0] } : {}), ...(m.user ? { username: m.user } : {}) } : null;
    return changeText({ ...common, change: changeJson(signedChangeOf(g.change)), before, vaults, notAfter: now + CHANGE_SIGNED_MS });
  }
  // Each login with its own host that matched (the phone and the Mac check it exactly against the item).
  const ownHost = (slug: string, id: string, tab: string) => {
    const hosts = vs.find((v) => v.slug === slug)?.index?.find((m) => m.id === id)?.hosts ?? [];
    return hosts.find((h) => hostMatch(h, tab) > 0) ?? hosts[0];
  };
  const items = g.kind === 'card' && g.card ? [{ vault: g.card.vault, id: g.card.id, title: g.card.title, host: g.items[0]?.host ?? '', last4: g.card.last4 }] : g.items.filter((i) => i.id && vs.find((v) => v.slug === i.vault)?.tier === 'item').flatMap((i) => {
    const itemHost = ownHost(i.vault, i.id!, i.host);
    return itemHost ? [{ vault: i.vault, id: i.id!, title: i.title, host: i.host, itemHost }] : [];
  });
  if (!items.length || !items.every((i) => vs.find((v) => v.slug === i.vault)?.tier === 'item')) return null;
  const vaults = labels([...new Set(items.map((i) => i.vault))]);
  if (!vaults) return null;
  return releaseText({ ...common, minutes: g.minutes, sites: [...g.sites], vaults, items, notAfter, ...(g.kind === 'card' ? { card: { amount: g.amount ?? '', submit: g.submit === true } } : {}) });
}

/** A change was approved (phone: with its signed text; Mac: Touch ID there) and goes to the Mac now. */
export function approvingChange(person: string, grantId: string, rev: unknown, by: 'phone' | 'mac', signed?: { text: string; signature: string }): LoginGrant {
  const g = getLoginGrant(grantId);
  if (!g || g.person !== person || g.kind !== 'change') throw new Error('No such change.');
  if (g.state !== 'pending') throw new Error(`This change is ${g.state} already.`);
  if (rev !== g.rev) throw new Error('The change changed since it was shown. Look at it again.');
  g.state = 'approving';
  g.by = by;
  g.decidedAt = Date.now();
  if (signed) g.signed = signed;
  save();
  tell(g, 'decided');
  return g;
}

/** A change that cannot be made at all (its item is gone): ends while still pending, with the reason. */
export function failChange(person: string, grantId: string, error: string): LoginGrant | null {
  const g = getLoginGrant(grantId);
  if (!g || g.person !== person || g.kind !== 'change' || g.state !== 'pending') return null;
  g.result = { ok: false, error: error.slice(0, 300) };
  g.error = g.result.error;
  finish(g, 'ended', 'error');
  save();
  return g;
}

/** The change went to the connected Mac: from now on a deny cannot stop it. */
export function markSent(grantId: string) {
  const g = getLoginGrant(grantId);
  if (g?.kind === 'change' && g.state === 'approving' && !g.sentAt) ((g.sentAt = Date.now()), save());
}

export function unmarkSent(grantId: string) {
  const g = getLoginGrant(grantId);
  if (g?.sentAt) (delete g.sentAt, save());
}

/** The Mac ran the change (or could not). */
export function changeDone(person: string, grantId: string, result: { ok: boolean; item?: string; error?: string }): LoginGrant | null {
  const g = getLoginGrant(grantId);
  if (!g || g.person !== person || g.kind !== 'change' || g.state !== 'approving') return null;
  g.result = { ok: result.ok === true, ...(typeof result.item === 'string' ? { item: result.item.slice(0, 40) } : {}), ...(typeof result.error === 'string' ? { error: result.error.slice(0, 300) } : {}) };
  delete g.signed;
  finish(g, 'ended', result.ok ? 'used' : 'error');
  if (!result.ok) g.error = g.result.error ?? 'The change failed on the Mac.';
  // A free vault's list is the server's own (freeItems): read it again, so the new or moved item shows in login_list.
  if (result.ok && g.change) {
    const changed = [g.change.vault, ...(g.change.op === 'move' ? [g.change.to] : [])];
    for (const v of vaultsOf(person)) if (v.tier === 'free' && changed.includes(v.slug)) v.indexedAt = 0;
  }
  save();
  return g;
}

/** The Mac's list of the vaults it holds a token for (items-hello, items-sync). Names a Mac sends are only slugs. */
export function setMacVaults(person: string, list: unknown, now = Date.now()) {
  if (!Array.isArray(list)) return;
  const slugs = [...new Set(list.filter((x): x is string => typeof x === 'string' && SLUG.test(x)))].slice(0, 50);
  const c = cfgOf(person);
  const had = c.macVaults?.slugs.join('\n');
  c.macVaults = { slugs, at: now };
  if (had !== slugs.join('\n')) save();
}

/** Approved changes the Mac has not run yet (it runs them when it is back). */
export const changesWaiting = (person: string) => load().grants.filter((g) => g.person === person && g.kind === 'change' && g.state === 'approving');

/** The phone approved (after Face ID) and sends the opened tokens, one per vault of the request. Taskdesk fetches
 *  the request's items with them now and forgets the tokens; only the items' secrets stay, for the approval's time. */
/** `items`: for item vaults, the approved items' secrets by "<vault>/<id>" (the phone opened their snapshots, or the
 *  Mac read them live, itemsonmac.ts); only items of the request are taken. */
export async function approveLogin(person: string, grantId: string, tokens: unknown, rev: unknown, run: OpRunner = runOp, by: 'phone' | 'mac' = 'phone', items?: unknown, mintBody?: unknown, who?: string): Promise<LoginGrant> {
  const g = getLoginGrant(grantId);
  if (!g || g.person !== person) throw new Error('No such request.');
  if (g.mint) {
    // A sealed connector's sign-in: only the device that claimed it answers, with the access token it minted (or, for
    // the person's own "Fills at once", the sign-in itself). An app that offers a vault's key instead is refused: the
    // request stays open for a device that can.
    if (mintBody === undefined) throw new Error(UPDATE_TO_MINT);
    if (g.state === 'pending') throw new Error('Claim the request first.');
    if (g.state !== 'approving' || !who || g.claimedBy !== who) throw new Error(g.state === 'approving' ? 'Approved on another device.' : `This request is ${g.state} already.`);
    let m: Minted;
    try {
      m = readMinted(mintBody);
      if (g.mint.reveal ? !m.revealed : !m.minted) throw new Error('The device sent nothing.');
    } catch (e) {
      g.error = (e as Error).message.slice(0, 300);
      g.failedOn = by;
      finish(g, 'ended', 'error');
      save();
      return g;
    }
    mintAnswers.set(g.id, m);
  } else {
    if (g.state !== 'pending') throw new Error(`This request is ${g.state} already.`);
    // The phone approves what it showed: an item that joined since then needs a new look.
    if (rev !== g.rev) throw new Error('The request changed since it was shown. Look at it again.');
    // From now on nothing joins it; deny and end still win (checked again after the fetch).
    g.state = 'approving';
    g.by = by;
    save();
  }
  /** The sign-in item of a mint request is never read here, also when its vault's key comes for the API keys. */
  const notMint = (i: { vault: string; id?: string }) => !(g.mint && i.vault === g.mint.vault && i.id === g.mint.id);
  const given = (tokens && typeof tokens === 'object' ? tokens : {}) as Record<string, unknown>;
  const got = new Map<string, { meta: ItemMeta; vault: string; s: ItemSecrets }>();
  let cardGot: { meta: CardMeta; s: CardSecrets } | null = null;
  const keyGot = new Map<string, Map<string, { name: string; value: string }>>();
  const errors: string[] = [];
  const gave = (items && typeof items === 'object' ? items : {}) as Record<string, unknown>;
  for (const slug of g.vaults) {
    const v = vaultsOf(person).find((x) => x.slug === slug);
    const token = given[slug];
    if (v?.tier === 'item' && g.kind === 'card') {
      const c = g.card!;
      const raw = (gave[`${slug}/${c.id}`] ?? null) as Partial<CardSecrets> | null;
      const meta = v.cards?.find((x) => x.id === c.id);
      if (!raw || typeof raw.number !== 'string' || !meta) errors.push(`${v.name}: the card was not handed over`);
      else if (raw.number.replace(/\D/g, '').slice(-4) !== c.last4) errors.push(`${v.name}: the card's number changed since the request`);
      else {
        const pick = (k: keyof CardSecrets) => (typeof raw[k] === 'string' ? { [k]: String(raw[k]).slice(0, 200) } : {});
        cardGot = { meta, s: { number: raw.number.replace(/\s/g, ''), ...pick('name'), ...pick('expMonth'), ...pick('expYear'), ...pick('cvc'), ...pick('zip'), ...pick('address'), ...pick('city'), ...pick('country'), ...pick('changedAt') } as CardSecrets };
      }
      continue;
    }
    if (v?.tier === 'item' && g.kind !== 'card') {
      for (const want of g.items.filter((i) => i.vault === slug && i.id)) {
        const key = `${slug}/${want.id}`;
        const s = cleanSecrets(gave[key]);
        const meta = v.index?.find((m) => m.id === want.id);
        if (!s || !meta) {
          // The device read the item, but it holds nothing to type (a passkey-only or SSO entry): say so, so the agent
          // takes the site's passkey or its "Sign in with …" button instead of asking for the same item again.
          const empty = meta && gave[key] && typeof gave[key] === 'object' && !s;
          errors.push(empty ? `${v.name}: ${want.title} has no username, password or one-time code in 1Password (a passkey or "Sign in with …" only?)` : `${v.name}: ${want.title} was not handed over`);
          continue;
        }
        // The item must be one of the request's sites (its URLs as the Mac synced them).
        if (!g.items.some((i) => meta.hosts.some((h) => hostMatch(h, i.host) > 0))) continue;
        got.set(key, { meta: { id: meta.id, title: meta.title, hosts: meta.hosts }, vault: slug, s });
      }
      continue;
    }
    if (!v || v.tier !== 'request') {
      errors.push(`${slug}: no such vault`);
      continue;
    }
    if (typeof token !== 'string' || token.length < 20 || token.length > 8000) {
      errors.push(`${v.name}: no token`);
      continue;
    }
    if (!v.tokenHash || tokenHashOf(token) !== v.tokenHash) {
      errors.push(`${v.name}: not the token of its setup`);
      continue;
    }
    if (g.kind === 'secret') {
      try {
        const ids = g.items.filter((i) => i.vault === slug && i.id && notMint(i)).map((i) => i.id!);
        if (!ids.length) {
          // Gate-only approval (unsealable connector at "Asks you"): the verified vault token above proves device presence.
          keyGot.set(slug, new Map());
        } else {
          const m = await managerFor(v.manager, run);
          const vals = m.getSecrets ? await m.getSecrets(token, ids) : new Map();
          if (!vals.size) errors.push(`${v.name}: the key is not in the vault`);
          else keyGot.set(slug, vals);
        }
      } catch (e) {
        errors.push(`${v.name}: ${(e as Error).message}`);
      }
      continue;
    }
    if (g.kind === 'card') {
      try {
        const c = g.card!;
        const m = await managerFor(v.manager, run);
        const { meta, secrets: s } = await byName(person, v, token, run, (name) => m.getCard(token, name, c.id));
        if (!meta || !s || meta.id !== c.id) errors.push(`${v.name}: the card is not in the vault`);
        else if (meta.last4 !== c.last4) errors.push(`${v.name}: the card's number changed since the request`);
        else cardGot = { meta, s };
      } catch (e) {
        errors.push(`${v.name}: ${(e as Error).message}`);
      }
      continue;
    }
    try {
      const want = g.items.filter((i) => i.vault === slug || (!i.id && g.vaults.includes(slug)));
      const ids = new Set(want.filter((i) => i.id).map((i) => i.id!));
      // A site without a known item: the vault's list (titles and URLs only) says which items are the site's.
      if (want.some((i) => !i.id)) {
        const m = await managerFor(v.manager, run);
        const list = await byName(person, v, token, run, (name) => m.listItems(token, name));
        v.index = list.map(({ user: _u, ...m }) => m);
        v.indexedAt = Date.now();
        for (const i of want.filter((x) => !x.id)) for (const m of matchItems(list, i.host).slice(0, 5)) ids.add(m.id);
      }
      for (const id of ids) {
        const m = await managerFor(v.manager, run);
        const { meta, secrets: s } = await byName(person, v, token, run, (name) => m.getItem(token, name, id));
        if (!meta) continue;
        // The item must be one of the request's sites (its URL, not only what the index said).
        if (!g.items.some((i) => meta.hosts.some((h) => hostMatch(h, i.host) > 0))) continue;
        got.set(`${slug}/${meta.id}`, { meta: { id: meta.id, title: meta.title, hosts: meta.hosts }, vault: slug, s });
      }
    } catch (e) {
      errors.push(`${v.name}: ${(e as Error).message}`);
    }
    // The token goes out of scope here; it was never stored.
  }
  const now = Date.now();
  // Denied or ended on the phone while it fetched: nothing stays.
  if (g.state !== 'approving') {
    got.clear();
    keyGot.clear();
    cardGot = null;
    mintAnswers.delete(g.id);
    return g;
  }
  g.decidedAt = now;
  if (g.kind === 'secret') {
    const all = new Map([...keyGot.values()].flatMap((m) => [...m]));
    const wantsValues = g.items.some((i) => !!i.id && notMint(i));
    if (g.mint && !g.vaults.length ? false : wantsValues ? !all.size : !keyGot.size) {
      g.error = errors.join('; ').slice(0, 300) || 'The key could not be read.';
      finish(g, 'ended', 'error');
      save();
      return g;
    }
    g.state = 'active';
    g.until = now + g.minutes * 60_000;
    keyValues.set(g.id, all);
    save();
    wake(g.id);
    tell(g, 'decided');
    return g;
  }
  if (g.kind === 'card') {
    if (!cardGot) {
      g.error = errors.join('; ').slice(0, 300) || 'The card could not be read.';
      finish(g, 'ended', 'error');
      save();
      return g;
    }
    g.state = 'active';
    g.until = now + g.minutes * 60_000;
    // When the card item was last changed in 1Password (not secret): shown when a fill lacks a value.
    if (cardGot.s.changedAt) g.cardChangedAt = cardGot.s.changedAt;
    cardSecrets.set(g.id, cardGot);
    save();
    wake(g.id);
    tell(g, 'decided');
    return g;
  }
  if (!got.size) {
    g.error = errors.join('; ').slice(0, 300) || 'No matching login in the vault.';
    finish(g, 'ended', 'error');
    save();
    return g;
  }
  g.state = 'active';
  g.until = now + g.minutes * 60_000;
  if (errors.length) g.error = errors.join('; ').slice(0, 300);
  secrets.set(g.id, got);
  save();
  wake(g.id);
  tell(g, 'decided');
  return g;
}

/** Deny wins: also over an approval of the other device that is still fetching. */
export function denyLogin(person: string, grantId: string, by: 'phone' | 'mac' = 'phone'): LoginGrant {
  const g = getLoginGrant(grantId);
  if (!g || g.person !== person) throw new Error('No such request.');
  // A change the Mac already got may be running there: it can no longer be stopped (first decision wins).
  if (g.kind === 'change' && g.state === 'approving' && g.sentAt) return g;
  if (g.state === 'pending' || g.state === 'approving') ((g.by = by), finish(g, 'denied', by), save());
  return g;
}
/** The task is archived, deleted or handed over to another person (Bot settings › Owner): its open requests close and
 *  its approved logins, cards and changes end. A change the Mac already got may be running there: it stays. */
export function endTaskLogins(taskId: string): number {
  const open = load().grants.filter((g) => g.taskId === taskId && (g.state === 'active' || g.state === 'pending' || (g.state === 'approving' && !g.sentAt)));
  for (const g of open) finish(g, g.state === 'active' ? 'ended' : 'expired', 'task');
  if (open.length) save();
  return open.length;
}
export function endLogin(person: string, grantId: string, by: 'phone' | 'mac' | 'app' = 'phone'): LoginGrant {
  const g = getLoginGrant(grantId);
  if (!g || g.person !== person) throw new Error('No such access.');
  if (g.state === 'active') (finish(g, 'ended', by), save());
  else if (g.kind === 'change' && g.state === 'approving' && g.sentAt) return g;
  else if (g.state === 'pending' || g.state === 'approving') (by !== 'app' && (g.by = by), finish(g, 'denied', by), save());
  return g;
}

// ---------- failed approvals, rate limits ----------

/** Until when 1Password limits reads of this vault (0: not limited). */
export function pausedUntil(person: string, slug: string, now = Date.now()): number {
  const t = load().people[person]?.paused?.[slug] ?? 0;
  return t > now ? t : 0;
}
/** A rate limit on these vaults: nobody reads them for PAUSE_MS (like the Mac's own pause, macitemlogins.ts). */
export function pauseVaults(person: string, slugs: string[], now = Date.now()): number {
  const c = cfgOf(person);
  const until = now + PAUSE_MS;
  c.paused = Object.fromEntries(Object.entries(c.paused ?? {}).filter(([, t]) => t > now));
  for (const s of slugs) c.paused[s] = Math.max(c.paused[s] ?? 0, until);
  save();
  return until;
}
/** Why a request for these vaults would fail now (a vault 1Password limits), or null. */
export function pausedNote(person: string, slugs: string[], now = Date.now()): string | null {
  for (const s of slugs) {
    const until = pausedUntil(person, s, now);
    if (until) return readableVaultError('rate limit', { vault: vaultsOf(person).find((v) => v.slug === s)?.name ?? s, until }).text.replace(/ \(rate limit\)$/, '');
  }
  return null;
}

/** The device could not do what the person approved (Face ID passed; 1Password, the network or the app failed): the
 *  request ends with the reason, it is not denied, and the agent may ask again. A rate limit pauses its vaults. */
export function failLogin(person: string, grantId: string, error: unknown, by: 'phone' | 'mac' = 'phone', now = Date.now()): LoginGrant {
  const g = getLoginGrant(grantId);
  if (!g || g.person !== person) throw new Error('No such request.');
  // A mint request fails after its claim (the device's refresh failed).
  if (g.state !== 'pending' && !(g.mint && g.state === 'approving')) return g;
  const slugs = g.kind === 'change' && g.change ? [g.change.vault] : g.vaults;
  const raw = String(error ?? '').slice(0, 400);
  const vault = slugs.length === 1 ? (vaultsOf(person).find((v) => v.slug === slugs[0])?.name ?? slugs[0]) : undefined;
  const until = limited(raw) ? pauseVaults(person, slugs, now) : undefined;
  const r = readableVaultError(raw, { ...(vault ? { vault } : {}), ...(until ? { until } : {}) });
  g.failedOn = by;
  g.retry = r.retry;
  console.log(`[logins] ${g.id}: the approval failed on the ${by === 'phone' ? 'iPhone' : 'Mac'} (${raw.slice(0, 160)})`);
  if (g.kind === 'change') return failChange(person, grantId, r.text) ?? g;
  g.error = r.text.slice(0, 300);
  finish(g, 'ended', 'error');
  save();
  return g;
}

/** The person's "Try again" after a failed approval: the same request once more (same task, items, reason), as a
 *  new one the phone and the Mac show. Not for changes (their secrets are gone with the decision: the agent asks
 *  again) and not while a vault of it is paused. */
export function retryLogin(person: string, grantId: string, now = Date.now()): LoginGrant {
  sweep(now);
  const g = getLoginGrant(grantId);
  if (!g || g.person !== person) throw new Error('No such request.');
  if (g.kind === 'change') throw new Error('A change is asked for again by the agent: it was told that it failed.');
  if (g.state !== 'ended' || g.endedBy !== 'error' || now - (g.decidedAt ?? g.createdAt) > RETRY_MS) throw new Error('This request cannot be tried again: the agent asks again if it still needs it.');
  const paused = pausedNote(person, g.vaults, now);
  if (paused) throw new Error(paused);
  const open = load().grants.find((x) => x.retryOf === g.id && (x.state === 'pending' || x.state === 'approving'));
  if (open) return open;
  const copy: LoginGrant = {
    id: gid(),
    person,
    taskId: g.taskId,
    taskTitle: g.taskTitle,
    reason: g.reason,
    sites: [...g.sites],
    items: g.items.map((i) => ({ ...i })),
    vaults: [...g.vaults],
    minutes: g.minutes,
    createdAt: now,
    state: 'pending',
    rev: 1,
    retryOf: g.id,
    fills: [],
    ...(g.kind === 'card' && g.card ? { kind: 'card' as const, card: { ...g.card }, submit: g.submit === true, ...(g.amount ? { amount: g.amount } : {}) } : {}),
    ...(g.kind === 'secret' ? { kind: 'secret' as const } : {}),
    ...(g.mint ? { mint: { ...g.mint } } : {}),
  };
  load().grants.push(copy);
  save();
  tell(copy, 'requested');
  return copy;
}

/** What the Mac needs to ask (loginsonmac.ts): the request as the phone shows it, with the Mac's sealed copies.
 *  null when the Mac cannot open every vault of the request (then only the iPhone can approve it). */
export function macAskOf(g: LoginGrant, publicKey?: string): { id: string; rev: number; person: string; taskTitle: string; reason: string; sites: string[]; items: { title: string; host: string; vault: string }[]; minutes: number; sealed: Record<string, Sealed>; vaultNames: Record<string, string>; managers: Record<string, string>; kind?: 'card' | 'secret'; amount?: string; submit?: boolean; mint?: Record<string, unknown> } | null {
  const c = load().people[g.person];
  // A change opens no token: the Mac shows it in its own dialog (itemsonmac.ts items-ask), never as a login release.
  const m = publicKey ? computerByKey(g.person, publicKey) : macKeyOf(g.person);
  if (!c || !m || g.state !== 'pending' || g.kind === 'change') return null;
  const sealed: Record<string, Sealed> = {};
  for (const slug of g.vaults) {
    const box = boxFor(c.vaults.find((x) => x.slug === slug)?.sealedComputers, m.publicKey);
    if (!box) return null;
    sealed[slug] = box;
  }
  // A sealed connector's sign-in: this computer's own boxes (it refreshes the sign-in itself).
  const mint = g.mint ? mintAskOf(g, m.publicKey) : null;
  if (g.mint && !mint) return null;
  const name = (slug: string) => c.vaults.find((x) => x.slug === slug)?.name ?? slug;
  return { id: g.id, rev: g.rev, person: g.person, taskTitle: g.taskTitle, reason: g.reason, sites: [...g.sites], items: g.items.map((i) => ({ title: i.id || g.kind === 'secret' ? i.title : `Any login for ${i.host}`, host: i.host, vault: name(i.vault) })), minutes: g.minutes, sealed, vaultNames: Object.fromEntries(Object.keys(sealed).map((s) => [s, name(s)])), managers: Object.fromEntries(Object.keys(sealed).map((s) => [s, c.vaults.find((x) => x.slug === s)?.manager ?? 'onepassword'])), ...(g.kind === 'card' ? { kind: 'card' as const, submit: g.submit === true, ...(g.amount ? { amount: g.amount } : {}) } : {}), ...(mint ? { kind: 'secret' as const, mint } : {}) };
}

function wake(id: string) {
  for (const fn of waiters.get(id) ?? []) fn();
  waiters.delete(id);
}
/** Requests a call is waiting on right now: the decision is that call's result, so tools.ts sends no message. */
const waited = new Map<string, number>();
export const loginWaited = (id: string) => waited.has(id);
export function waitForLogin(id: string, ms: number): Promise<LoginGrant | undefined> {
  const g = getLoginGrant(id);
  if (!g || (g.state !== 'pending' && g.state !== 'approving')) return Promise.resolve(g);
  waited.set(id, (waited.get(id) ?? 0) + 1);
  return new Promise<LoginGrant | undefined>((resolve) => {
    const done = () => {
      clearTimeout(t);
      waiters.get(id)?.delete(done);
      resolve(getLoginGrant(id));
    };
    const t = setTimeout(done, ms);
    t.unref?.();
    if (!waiters.has(id)) waiters.set(id, new Set());
    waiters.get(id)!.add(done);
  }).finally(() => {
    // After the change's listeners ran (wake comes before tell), so they still see the call waiting.
    const n = (waited.get(id) ?? 1) - 1;
    if (n) waited.set(id, n);
    else waited.delete(id);
  });
}

/** Logs one fill (site, item title, kind; never a value) on the grant, for the phone. */
export function logFill(grantId: string, f: Omit<Fill, 'at'>) {
  const g = getLoginGrant(grantId);
  if (!g) return;
  g.fills.push({ at: Date.now(), ...f, ...(f.detail ? { detail: f.detail.slice(0, 200) } : {}) });
  if (g.fills.length > 200) g.fills.splice(0, g.fills.length - 200);
  save();
  tell(g, 'fill');
}

// ---------- the free tier ----------

/** Logs a fill from a free vault (no grant): the person's list on the phone. */
export function logFreeFill(person: string, taskId: string, taskTitle: string, vault: string, f: Omit<Fill, 'at'>) {
  const s = load();
  (s.fills ??= []).push({ at: Date.now(), person, taskId, taskTitle: taskTitle.slice(0, 90), tier: 'free', vault, ...f });
  s.fills = s.fills.slice(-300);
  save();
}
export const freeFillsOf = (person: string) => (load().fills ?? []).filter((f) => f.person === person).slice(-30).reverse();

/** Runs a read of a connected vault by its name; when 1Password no longer knows that name (renamed there) and the token
 *  reads exactly one vault, that vault's name now becomes the vault's name here and the read runs again. */
export async function byName<T>(person: string, v: VaultCfg, token: string, run: OpRunner = runOp, fn: (name: string) => Promise<T>): Promise<T> {
  try {
    return await fn(v.name);
  } catch (e) {
    if ((v.manager ?? 'onepassword') !== 'onepassword') throw e;
    let title = '';
    try {
      const list = JSON.parse(await run(token, ['vault', 'list', '--format', 'json'])) as { name?: unknown }[];
      title = Array.isArray(list) && list.length === 1 ? nameOf(list[0]?.name) : '';
    } catch {
      throw e;
    }
    if (!title || title === v.name) throw e;
    console.log(`[logins] ${person || 'single'}: ${v.slug} is "${title}" in 1Password now (was "${v.name}")`);
    v.name = title;
    save();
    return await fn(title);
  }
}

/** The person's free vaults' items (index refreshed after INDEX_MS). */
export async function freeItems(person: string, run: OpRunner = runOp): Promise<{ vault: VaultCfg; items: ItemMeta[]; error?: string }[]> {
  const out: { vault: VaultCfg; items: ItemMeta[]; error?: string }[] = [];
  for (const v of vaultsOf(person).filter((x) => x.tier === 'free')) {
    if (!v.index || Date.now() - (v.indexedAt ?? 0) > INDEX_MS) {
      const token = readLoginToken(person, v.slug);
      if (!token) {
        out.push({ vault: v, items: v.index ?? [], error: 'its token is missing on the server' });
        continue;
      }
      try {
        const m = await managerFor(v.manager, run);
        v.index = await byName(person, v, token, run, (name) => m.listItems(token, name));
        v.indexedAt = Date.now();
        save();
      } catch (e) {
        out.push({ vault: v, items: v.index ?? [], error: (e as Error).message });
        continue;
      }
    }
    out.push({ vault: v, items: v.index ?? [] });
  }
  return out;
}

/** One free item with its secrets (fetched per fill, not kept). */
export async function freeSecrets(person: string, slug: string, id: string, run: OpRunner = runOp): Promise<{ meta: ItemMeta; s: ItemSecrets }> {
  const v = vaultsOf(person).find((x) => x.slug === slug && x.tier === 'free');
  if (!v) throw new Error('No such free vault.');
  const token = readLoginToken(person, slug);
  if (!token) throw new Error(`The token of ${v.name} is missing on the server: run the setup again.`);
  const m = await managerFor(v.manager, run);
  const { meta, secrets: s } = await byName(person, v, token, run, (name) => m.getItem(token, name, id));
  if (!meta) throw new Error('No such item.');
  return { meta, s };
}

/** A token set up on the iPhone must read exactly one vault: the server keeps a free one in the clear, and one token
 *  per vault keeps a token for one vault from reaching another. */
export async function checkOneVault(token: string, run: OpRunner = runOp): Promise<void> {
  // Other managers read one scope by design (pwmanagers.ts: the scope is Taskdesk's filter); this check is 1Password's.
  const m = managerOfToken(token);
  if (m && m !== 'onepassword') return;
  const list = JSON.parse(await run(token, ['vault', 'list', '--format', 'json'])) as unknown[];
  if (!Array.isArray(list) || list.length !== 1) throw new Error(`This token reads ${Array.isArray(list) ? list.length : 'no'} vaults: make one service account per vault (1Password › Developer › Service accounts, access to that vault only).`);
}

/** Checks a free token at the setup: it reads the vault (returns its items, no secrets). */
export async function checkFreeToken(token: string, vault: string, run: OpRunner = runOp): Promise<ItemMeta[]> {
  const m = managerOfToken(token);
  if (!m) throw new Error('That is not a token of a password manager Taskdesk reads (1Password, Bitwarden, KeePassXC).');
  return (await managerFor(m, run)).listItems(token, vault);
}

// ---------- views ----------

// Keep the hostname used by older key records separate from the current display name.
function vaultComputerLabel(person: string, m: { host: string; node?: string }) {
  const paired = pairedComputers(person || null).find((x) => m.node ? x.id === m.node : x.primary);
  return paired?.label ?? computerLabel({ host: m.host });
}

/** The computer the phone should link again after the security switch: its key is bound, no phone signed it yet, and
 *  the phone holds the vaults' key (without one there is nothing to link). `mac`: its computer channel id, if known. */
export function relinkOf(person: string): { host: string; label: string; mac: string | null } | null {
  if (!phoneKeyOf(person)) return null;
  const m = computersOf(person).find((x) => x.bound === true && !x.signature);
  return m ? { host: m.host, label: vaultComputerLabel(person, m), mac: m.node ?? null } : null;
}

/** For the person (web, setup script): vaults without tokens, the phone key's code. */
export function overview(person: string) {
  const c = load().people[person];
  return {
    minutes: minutesOf(person),
    key: c?.key ? { publicKey: c.key.publicKey, text: c.key.text ?? null, signature: c.key.signature ?? null, code: keyCode(c.key.publicKey), at: c.key.at } : null,
    // `mac`: the computer of the phone's last pairing (phone apps of before several computers read only this one; kept
    // until COMPUTERS_COMPAT_UNTIL). `computers`: every computer, with its platform and how it asks.
    mac: macKeyOf(person) ? computerView(person, macKeyOf(person)!) : null,
    computers: computersOf(person).map((m) => computerView(person, m)),
    // The pairing covered a logins key the phone has not signed yet (it does so right after the pairing, Face ID): also
    // when the computer set up that key itself before (the phone then seals its own vaults to it).
    macToAdd: c?.paired?.loginsKey && !computersOf(person).some((m) => m.publicKey === c.paired!.loginsKey && m.signature) ? { host: c.paired.host, label: vaultComputerLabel(person, c.paired) } : null,
    // A computer whose key is new and bound to the signed helper (the one-time security switch, web/bindswitch.ts) and
    // not linked with the phone yet: the phone apps ask on their own to link it again (one tap: the pairing, then Face ID).
    relink: relinkOf(person),
    vaults: (c?.vaults ?? []).map((v) => ({ slug: v.slug, name: v.name, account: v.account, tier: v.tier, items: v.index?.length ?? null, indexedAt: v.indexedAt ?? null, sealed: !!v.sealed, sealedTo: v.sealed?.kid ?? null, sealedMac: !!v.sealedComputers?.length, cards: v.cards?.length ?? 0, addedAt: v.addedAt, manager: v.manager ?? 'onepassword' })),
  };
}

/** One computer for the phone and the web: its name, platform and how it says yes (`touchid` a Mac, `hello` Windows
 *  Hello after the app's dialog, `dialog` the app's dialog alone). */
function computerView(person: string, m: MacKey) {
  const platform = m.platform ?? 'mac';
  return { publicKey: m.publicKey, host: m.host, label: vaultComputerLabel(person, m), text: m.text ?? null, signature: m.signature ?? null, code: keyCode(m.publicKey), at: m.at ?? null, by: m.by ?? 'phone', linked: macLinked(person, m.publicKey), platform, presence: platform === 'mac' ? 'touchid' : (m.presence ?? 'dialog') };
}

/** One vault for an answer (no token). */
export const vaultInfo = (v: VaultCfg) => ({ slug: v.slug, name: v.name, account: v.account, tier: v.tier, manager: v.manager ?? 'onepassword', items: v.index?.length ?? null, indexedAt: v.indexedAt ?? null });

/** For the phone: the same, the requests with what the phone needs to open their tokens (the sealed boxes). */
export function phoneView(person: string) {
  const o = overview(person);
  const vaults = vaultsOf(person);
  return {
    ...o,
    person,
    // For adding the paired Mac's logins key: the phone's own sealed copies, which it opens and seals to that key.
    macSeal: Object.fromEntries(vaults.filter((v) => v.tier === 'request').map((v) => [v.slug, current(v.sealed)])),
    // The phone's own token copies of item vaults (sealed to its key): it reads their lists itself with them (while
    // the Mac is offline, or without a Mac) and sends them (POST /api/vault/logins/list).
    listTokens: Object.fromEntries(vaults.filter((v) => v.tier === 'item' && v.sealed && phoneKeyOf(person) && isSealed(v.sealed, phoneKeyOf(person)!.publicKey)).map((v) => [v.slug, v.sealed])),
    // Free vaults with a phone copy can be changed on the phone too.
    // A Mac is paired (companion mode): the Mac sets the vaults up and hands the iPhone its copies.
    paired: !!load().people[person]?.paired,
    phoneVaults: vaults.filter((v) => (v.tier === 'item' || v.tier === 'free') && v.sealed && phoneKeyOf(person) && isSealed(v.sealed, phoneKeyOf(person)!.publicKey)).map((v) => v.slug),
    fills: freeFillsOf(person),
    grants: loginGrantsOf(person).map((g) => ({
      ...g,
      // A change opens no vault token on the phone (it signs the change): iPhone builds before login_change opened a
      // token for every vault listed here and failed on a free vault with "not set up for this iPhone".
      ...(g.kind === 'change' ? { vaults: [] } : {}),
      vaultNames: Object.fromEntries([...g.vaults, ...(g.change?.op === 'move' ? [g.change.to] : [])].map((s) => [s, vaults.find((v) => v.slug === s)?.name ?? s])),
      ...(g.state === 'pending' ? { sealed: Object.fromEntries(g.vaults.filter((s) => vaults.find((v) => v.slug === s)?.tier === 'request').map((s) => [s, current(vaults.find((v) => v.slug === s)?.sealed)])) } : {}),
      // One item per approval: the phone's sealed tokens of exactly this request's item vaults (it reads the items
      // itself with them), the text it shows and signs, and for a change the values it sets (a given password).
      ...(g.state === 'pending' ? { itemTokens: itemTokensOf(g), signText: signTextOf(g), ...(g.kind === 'change' && g.change ? { changeSecrets: changeSecretsOf(g.change) } : {}) } : {}),
      // A sealed connector's sign-in: the phone's own boxes (it refreshes the sign-in itself), and later in the
      // approval whether its approving phone should refresh again (`remint`). Never the stored `mint` itself (vault,
      // id, title): the phone apps read `mint` as these boxes, and one entry they cannot read drops the whole list,
      // so a single ended request hid every open one (Approve then did nothing).
      mint: g.state === 'pending' && g.mint ? mintAskOf(g, 'phone') : undefined,
      ...(g.mint && g.claimedBy === 'phone' && remintWaiting(g.id) ? { remint: true } : {}),
      signed: undefined,
    })),
  };
}

/** A stored box the phones can still open (a box of before the purpose-bound AAD, v 1, counts as missing: the phone
 *  then says the vault needs its setup again). */
const current = (s: Sealed | undefined): Sealed | null => (s && isSealed(s) ? s : null);

/** The phone's sealed tokens of a pending request's item vaults (a change: its vault and a move's target), by slug. */
function itemTokensOf(g: LoginGrant): Record<string, Sealed> {
  const vs = vaultsOf(g.person);
  const slugs = g.kind === 'change' && g.change ? [g.change.vault, ...(g.change.op === 'move' ? [g.change.to] : [])] : g.kind === 'card' && g.card ? [g.card.vault] : g.vaults;
  const out: Record<string, Sealed> = {};
  for (const slug of slugs) {
    // Free vaults too: their phone copy can write (the server's own token only reads).
    const v = vs.find((x) => x.slug === slug && (x.tier === 'item' || (x.tier === 'free' && g.kind === 'change')));
    if (v?.sealed && isSealed(v.sealed)) out[slug] = v.sealed;
  }
  return out;
}

/** For tests. */
export function _reset() {
  saved = { people: {}, grants: [] };
  secrets.clear();
  cardSecrets.clear();
  waiters.clear();
}
/** For tests: what a restart does (memory gone, the file read again). */
export function _restart() {
  saved = null;
  secrets.clear();
  cardSecrets.clear();
  waiters.clear();
}
export const _file = FILE;
