// Claude accounts, other providers and their models, the default for new tasks.
import { canAttachTerminal, isAdmin, personHome, trackTerminal } from '../authz.ts';
import { openModel, openState, refreshOpenModels } from '../openmodels.ts';
import { AUTO_MODEL, AUTO_PROVIDER, isAuto } from '../modelroute.ts';
import os from 'node:os';
import type { Router } from './router.ts';
import { DEMO, DEMO_CONNECTIONS, DEMO_LOGIN, allowedOrigin, json, readBody, route } from './router.ts';
import { checkProviderAgain, confirmGoogleVerification, googleVerificationAt, noteProviderStatus, providerLimitedUntil, resumeAfterSignIn, resumeLimited, resumeOnServerAccount } from '../runner.ts';
import { GOOGLE_VERIFICATION } from '../antigravity.ts';
import { plainText } from '../../web/termlinks.ts';
import { agentSpec } from '../acpagents.ts';
import { summarizeLimitOffers } from '../../web/limitOffers.ts';
import { type Provider, type ProviderStatus, KINDS, accountsOf, orderedAccountsOf, shownProviders, baseIdOf, accountOf as providerAccount, addProvider, allModels, catalogExisting, clearDuplicateAccountLogin, demoPending, demoSignIn, duplicateAccountByEmail, forgetAccountEmail, getProvider, googleAccountEmail, invalidateProviderStatus, knownAccountEmails, mapLimit, providerCatalog, providerModels, keyCommand, listProviders, providerEmail, providerStatus, refreshSignInModels, removeProvider, updateProvider, takesCap, noteAccountEmail } from '../providers.ts';
import { forgetProbe, openAgent } from '../acpprobe.ts';
import {
  reloginNow,
  Forbidden,
  accountOf,
  accountLoginCommand,
  addAccountCancel,
  addAccountCodeAny,
  addAccountStatus,
  checkAccountAgain,
  setAccountCap,
  confirmEnvRemoved,
  listAccountsFor,
  removeAccountMp,
  setAccountOrder,
  setAccountSharing,
  startAddAccount,
  startAddAccountLocal,
  addAccountStatusLocal,
  addAccountCodeLocal,
  addAccountCancelLocal,
  removeAccountLocal,
  selectedClaude,
  useAccountFirst,
  listAccounts,
  switchAccount,
  activeAccount,
  chromeAccount,
  connections,
  hasKit,
  claudeRoomFor,
  accountReadyFor,
  serverAccountReady,
} from '../accounts.ts';
import { listTasks } from '../store.ts';
import { byAgent, type Ctx } from '../ctx.ts';
import type http from 'node:http';
/** Anthropic's installer for Claude Code (into ~/.local/bin), the command scripts/install.sh names. */
export const CLAUDE_INSTALL = 'curl -fsSL https://claude.ai/install.sh | bash';
import { providerLimit } from '../../web/vendors.ts';
import { inUseFromStatuses, type InUse } from '../../web/inuse.ts';
import { mayUse, normalizeCap } from '../serveraccounts.ts';
import { overWindowCap } from '../fallback.ts';
import { providerShares } from '../providersharing.ts';
import { getPerson, isMultiplayer, listPeople } from '../people.ts';
import { dropModels, setLocalKey, storeKeyFor } from '../providers.ts';
import { openTerminal, terminalOutput, writeTerminal } from '../terminal.ts';
import { PASTE_CODE, providerSignInOf } from '../providersignin.ts';
import { autoStart, autoSwitchOf, defaultProvider, invalidateClaudeLogin, subscriptionOf, subscriptionsFor, subscriptionsShown, switchModes } from '../modelready.ts';
import { asPerson, getSettings, saveSettings } from '../settings.ts';
import { caps, isServer } from '../mode.ts';
import { MAC_PLACE, macAgentProblem } from '../macplace.ts';
import { forwardedHost } from '../identity.ts';
import { exchangeOpenRouterCode, openRouterLogin, takeOpenRouterLogin } from '../openrouterlogin.ts';
import { signinReturnOrigin, startLink } from '../signinreturn.ts';

const mp = () => isServer() && isMultiplayer();
/** The provider list is one file for everyone (providers.json): on a shared server only an admin, as a person (not
 * their agent), adds, edits or removes a provider, since its address and key name decide where every person's prompts
 * and keys go. Keys and sign-ins stay each person's own. */
const editsProviders = (ctx: Ctx) => !isMultiplayer() || (isAdmin(ctx) && ctx.actor.kind === 'person' && !ctx.via);
const PROVIDERS_ADMIN = 'Only an admin can change the providers of a shared server.';
/** A provider of a fixed kind with its own address and key name, the first of its kind (the welcome tour's Connect
 *  for Codex, Antigravity, OpenRouter or a local model): anyone may add it, since it sends nothing anywhere new. */
const addsDefault = (body: Record<string, unknown>) => {
  const kind = String(body.kind ?? '');
  if (!(kind in KINDS) || kind === 'claude' || kind === 'anthropic') return false;
  const info = KINDS[kind as keyof typeof KINDS];
  const url = typeof body.baseUrl === 'string' ? body.baseUrl.trim().replace(/\/+$/, '') : (info.baseUrl ?? '');
  const key = typeof body.key === 'string' ? body.key.trim() : (info.key ?? '');
  // An ACP agent: one of the pinned ones (the person's own sign-in), the first provider of that agent.
  if (kind === 'acp') return !!agentSpec(typeof body.agent === 'string' ? body.agent : undefined) && body.name === undefined && body.models === undefined && !listProviders().some((x) => x.kind === 'acp' && x.agent === body.agent);
  return url === (info.baseUrl ?? '') && key === (info.key ?? '') && body.name === undefined && body.models === undefined && !listProviders().some((x) => x.kind === kind);
};

function saveAccountEmail(id: string, person: string | null | undefined, email: string) {
  const providerEmails = { ...getSettings(person).providerEmails };
  if (email) providerEmails[id] = email;
  else delete providerEmails[id];
  saveSettings({ providerEmails }, person);
}

const RECENT_LOGIN_MS = 10 * 60_000;
const DUPLICATE_NOTICE_MS = 5 * 60_000;
const loginKey = (person: string | null | undefined, id: string) => `${person ?? ''}\0${id}`;
/** When `POST /api/providers/:id/login` started for a multi-account provider, so duplicate tie-breaking blames the new sign-in. */
const recentLogins = new Map<string, number>();
/** Kept briefly after `completedLogin` clears a duplicate OAuth token so status polls still show why sign-in failed. */
const duplicateNotices = new Map<string, { email: string; otherName: string; at: number }>();

const duplicateStatusText = (email: string, otherName: string) =>
  `${email} is already added on ${otherName}. Sign in with a different account, or remove this duplicate.`;

function recentLoginAt(person: string | null | undefined, id: string, now = Date.now()): number {
  const at = recentLogins.get(loginKey(person, id));
  if (!at) return 0;
  if (now - at > RECENT_LOGIN_MS) {
    recentLogins.delete(loginKey(person, id));
    return 0;
  }
  return at;
}

function duplicateNoticeFor(person: string | null | undefined, id: string, now = Date.now()): { email: string; otherName: string } | null {
  const n = duplicateNotices.get(loginKey(person, id));
  if (!n) return null;
  if (now - n.at > DUPLICATE_NOTICE_MS) {
    duplicateNotices.delete(loginKey(person, id));
    return null;
  }
  return n;
}

function clearProviderTracking(id: string) {
  for (const m of [recentLogins, duplicateNotices]) {
    for (const k of m.keys()) if (k.endsWith(`\0${id}`)) m.delete(k);
  }
}

/** Whether `id` should yield to `otherId` when both report the same email: a newer sign-in yields; otherwise later canonical slot yields. */
function yieldsToOther(kind: 'codex' | 'antigravity', id: string, otherId: string, person: string | null | undefined): boolean {
  const myLogin = recentLoginAt(person, id);
  const otherLogin = recentLoginAt(person, otherId);
  if (myLogin !== otherLogin) return myLogin > otherLogin;
  const canonical = accountsOf(kind);
  return canonical.findIndex((a) => a.id === id) > canonical.findIndex((a) => a.id === otherId);
}

function duplicateOfAccount(st: ProviderStatus, person: string | null | undefined): Provider | null {
  if (!st.ready || !st.email || (st.kind !== 'codex' && st.kind !== 'antigravity')) return null;
  const other = duplicateAccountByEmail(st.kind, st.email, person, st.id, { includeManual: false });
  if (!other) return null;
  return yieldsToOther(st.kind, st.id, other.id, person) ? other : null;
}

/** Finds an existing account of `kind` that already holds `email` (also reading Antigravity's token on cold start). */
async function findExistingEmailAccount(
  kind: 'codex' | 'antigravity',
  email: string,
  person: string | null | undefined,
  excludeId?: string,
  opts: { includeManual?: boolean } = {},
): Promise<Provider | null> {
  const direct = duplicateAccountByEmail(kind, email, person, excludeId, opts);
  if (direct) return direct;
  const target = email.trim().toLowerCase();
  for (const a of accountsOf(kind)) {
    if (a.id === excludeId) continue;
    if (knownAccountEmails(a.id, person, { includeManual: false }).length) continue;
    if (kind === 'antigravity') {
      const found = await googleAccountEmail(person, providerAccount(a)).catch(() => undefined);
      if (found) {
        noteAccountEmail(person, a.id, found);
        if (found.toLowerCase() === target) return a;
      }
    } else if (opts.includeManual === false) {
      const otherSt = await providerStatus(a, person, { cached: true }).catch(() => null);
      if (otherSt?.ready && otherSt.email) {
        noteAccountEmail(person, a.id, otherSt.email);
        if (otherSt.email.toLowerCase() === target) return a;
      }
    }
  }
  return null;
}

function completedLogin(p: Provider, person?: string | null, verifiedThrough = 0) {
  if (verifiedThrough > 0) confirmGoogleVerification(p, person ?? null, verifiedThrough);
  refreshSignInModels(p, person);
  if (p.kind === 'acp' && p.agent) forgetProbe(p.agent);
  void providerStatus(p, person).then(async (st) => {
    if (st.ready && st.email && (p.kind === 'codex' || p.kind === 'antigravity')) {
      const other = await findExistingEmailAccount(p.kind, st.email, person, p.id, { includeManual: false });
      if (other) {
        duplicateNotices.set(loginKey(person, p.id), { email: st.email, otherName: other.name, at: Date.now() });
        forgetAccountEmail(person, p.id);
        if (mp() && person) providerShares.forget(p.id, person);
        await clearDuplicateAccountLogin(p, person, st.email).catch(() => false);
        return;
      }
    }
    if (st.ready) duplicateNotices.delete(loginKey(person, p.id));
    if (st.ready && !st.sharedFrom) asPerson(person, () => resumeAfterSignIn(p, person ?? null, st.usage, verifiedThrough));
  }).catch((e) => console.warn('Provider sign-in status check failed', p.id, (e as Error).message));
}

function antigravityVerifiedOutput(output: string): boolean {
  const body = plainText(output).split('\n').filter((l) => !/^\$ /.test(l)).join('\n');
  return !GOOGLE_VERIFICATION.test(body) && /^Signed in to Antigravity\.\s*$/m.test(body);
}

const withLimit = (st: ProviderStatus, person: string | null | undefined): ProviderStatus => {
  if (st.ready && googleVerificationAt(st, person ?? null)) st = { ...st, ready: false, status: 'Verify your Google account to continue.' };
  const viewer = person && mp() && st.kind !== 'claude' ? getPerson(person) : undefined;
  const dupOther = duplicateOfAccount(st, person);
  if (dupOther && st.email) {
    st = { ...st, ready: false, usage: undefined, status: duplicateStatusText(st.email, dupOther.name) };
    forgetAccountEmail(person, st.id);
    if (viewer && !st.sharedFrom) providerShares.forget(st.id, viewer.id);
  } else if (!st.ready) {
    const notice = duplicateNoticeFor(person, st.id);
    if (notice) st = { ...st, status: duplicateStatusText(notice.email, notice.otherName) };
  } else {
    duplicateNotices.delete(loginKey(person, st.id));
  }
  // A shared credential's limit is stored on its source, so every member who uses it is blocked together.
  const who = st.limitOn ?? person ?? null;
  noteProviderStatus(who, st);
  for (const hit of st.limitHits ?? []) {
    if (hit.person !== who) noteProviderStatus(hit.person, { ...st, ready: true, usage: [{ pct: 100, resetsAt: hit.until }] });
  }
  const limitedUntil = providerLimitedUntil(who, st.id);
  const email = st.email ?? providerEmail(getSettings(person).providerEmails?.[st.id]);
  // Pass only CLI-reported identity email (st.email) to observe(): a fallback manual label must never trigger an identity/sharing reset.
  if (viewer && st.ready && !st.sharedFrom) providerShares.observe(st.id, viewer.id, st.email);
  if (st.ready && email && st.email) noteAccountEmail(person, st.id, email);
  // The person's own computer as a place: why this provider's agent cannot run there now (not installed or signed in
  // there, agentready.ts). The pickers show it for a task on that computer (web/modelpicker.ts forPlace).
  const notThere = isServer() ? macAgentProblem(st, person ?? null) : null;
  const runningTasks = takesCap(st) ? listTasks().filter((t) => t.status === 'working' && t.provider === st.id && (!mp() || t.owner === person)).length : undefined;
  const { limitOn: _limitOn, limitHits: _limitHits, ...pub } = st;
  // Claude can be signed in with every account limited. Only an eligible login can take the next task.
  if (!DEMO && st.kind === 'claude' && isServer() && !(mp() ? person && accountReadyFor(person) : serverAccountReady())) Object.assign(pub, { canTakeNew: false });
  return { ...pub, runningTasks, ...(notThere ? { places: { [MAC_PLACE]: notThere } } : {}), ...(viewer ? { accountGrants: providerShares.list(st.id, viewer, listPeople()), accountOrder: getSettings(viewer.id).providerAccountOrder?.[st.id] ?? [] } : {}), ...(email ? { email, emailReported: !!st.email } : {}), ...(limitedUntil ? { limitedUntil } : {}) };
};

/** "In use" for the person (web/inuse.ts): the one account the next new task takes. */
export async function inUseFor(providers: ProviderStatus[], person: string | null | undefined): Promise<InUse | null> {
  const who = person ?? null;
  const s = getSettings(who);
  const claudeRoom = s.fallback.by === 'room' ? await Promise.race([claudeRoomFor(who).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 5000))]) : null;
  const modes = { ...switchModes(who), ...(s.fallback.modes ?? {}) };
  return inUseFromStatuses(providers, s.use, subscriptionsShown(who).map((p) => p.id), s.fallback.by, claudeRoom, Date.now(), getSettings(who).preferredAccount, modes);
}

/**
 * One provider per agent (providers.ts shownProviders): a provider with further accounts carries them as `accounts`
 * (itself first, then in the person's order) and `accountIds`. It reads as ready while one account is, as limited only
 * while every account is, and shows the usage of the account a new task would take.
 */
export function foldAccounts(all: ProviderStatus[], person: string | null | undefined): ProviderStatus[] {
  const byId = new Map(all.map((st) => [st.id, st]));
  return shownProviders().flatMap((p) => {
    const st = byId.get(p.id);
    if (!st) return [];
    const rawAccounts = orderedAccountsOf(p.id, person).map((a) => byId.get(a.id)).filter((a): a is ProviderStatus => !!a);
    if (rawAccounts.length < 2) return [st];
    const accounts = (p.kind === 'codex' || p.kind === 'antigravity') ? (() => {
      const winners = new Map<string, ProviderStatus>();
      for (const a of rawAccounts) {
        if (!a.ready || !a.email || !a.emailReported) continue;
        const k = a.email.toLowerCase();
        const prev = winners.get(k);
        if (!prev || yieldsToOther(p.kind, prev.id, a.id, person)) winners.set(k, a);
      }
      return rawAccounts.map((a) => {
        if (!a.ready || !a.email || !a.emailReported) return a;
        const winner = winners.get(a.email.toLowerCase());
        if (!winner || winner.id === a.id) return a;
        forgetAccountEmail(person, a.id);
        return { ...a, ready: false, usage: undefined, status: duplicateStatusText(a.email, winner.name) };
      });
    })() : rawAccounts;
    const usable = accounts.filter((a) => a.ready && !a.limitedUntil && !overWindowCap(a.usage, a.cap));
    const next = usable[0] ?? accounts.find((a) => a.ready) ?? accounts[0] ?? st;
    const limits = accounts.map((a) => a.limitedUntil ?? null);
    const limitedUntil = limits.every((l) => !!l) ? Math.min(...(limits as number[])) : null;
    const { limitedUntil: _own, ...rest } = st;
    return [{
      ...rest,
      ready: accounts.some((a) => a.ready),
      status: next.status,
      ...(next.usage ? { usage: next.usage } : { usage: undefined }),
      ...(limitedUntil ? { limitedUntil } : {}),
      accountOrder: getSettings(person).providerAccountOrder?.[p.id] ?? [],
      accountIds: accounts.map((a) => a.id),
      accounts,
    }];
  });
}

/** Multiplayer account routes (people.json): owners, sharing, a person's order, adding an account with setup-token.
 * Never a token in a response. */
async function multiplayer(ctx: Ctx, req: http.IncomingMessage, res: http.ServerResponse, parts: string[], method: string, url: URL): Promise<boolean> {
  try {
    if (parts[1] === 'account' && method === 'GET') return json(res, 200, { code: accountOf(ctx), chrome: null, connections: connections(), kit: false });
    if (parts[1] !== 'accounts') return false;
    // ?refresh=1 checks every account now (pull to refresh); otherwise only those whose numbers are old.
    if (parts.length === 2 && method === 'GET') return json(res, 200, await listAccountsFor(ctx, { refresh: url.searchParams.get('refresh') === '1' }));
    if (method !== 'POST') return false;
    const body = await readBody(req);
    if (parts[2] === 'switch' && parts.length === 3) {
      const r = useAccountFirst(ctx, String(body.email ?? body.account ?? ''));
      const resumed = resumeLimited({ provider: 'claude', model: 'opus' });
      return json(res, 200, { ...r, resumed });
    }
    if (parts[2] === 'order' && parts.length === 3) return json(res, 200, { ok: true, order: setAccountOrder(ctx, body.order) });
    if (parts[2] === 'add' && parts.length === 3) return json(res, 200, await startAddAccount(ctx, body));
    if (parts[2] === 'add' && parts[3] && parts.length === 4) return json(res, 200, addAccountStatus(ctx, parts[3]));
    if (parts[2] === 'add' && parts[3] && parts[4] === 'code') return json(res, 200, await addAccountCodeAny(ctx, parts[3], String(body.code ?? '')));
    if (parts[2] === 'add' && parts[3] && parts[4] === 'cancel') return json(res, 200, addAccountCancel(ctx, parts[3]) ?? { ok: true });
    if (parts[2] && parts[3] === 'sharing') return json(res, 200, { ok: true, sharedWith: setAccountSharing(ctx, parts[2], body) });
    if (parts[2] && parts[3] === 'env-removed') {
      confirmEnvRemoved(ctx, parts[2]);
      return json(res, 200, { ok: true });
    }
    if (parts[2] && parts[3] === 'cap') {
      // A higher cap (or none) can make the account usable again: tasks that wait for one go on.
      const cap = setAccountCap(ctx, parts[2], body);
      return json(res, 200, { ok: true, cap, resumed: resumeOnServerAccount() });
    }
    if (parts[2] && parts[3] === 'check') {
      // The account is tried again: tasks that wait for an account go on (the next turn shows whether it works).
      checkAccountAgain(ctx, parts[2]);
      return json(res, 200, { ok: true, resumed: resumeOnServerAccount() });
    }
    if (parts[2] && parts[3] === 'relogin') {
      // Sign the account in again by itself (relogin.ts), now: the same run Taskdesk starts when Claude rejects a login.
      return json(res, 200, { ok: true, taskId: reloginNow(ctx, parts[2]) });
    }
    if (parts[2] && parts[3] === 'delete') {
      removeAccountMp(ctx, parts[2]);
      return json(res, 200, { ok: true });
    }
    return false;
  } catch (e) {
    return json(res, e instanceof Forbidden ? 403 : 400, { error: (e as Error).message });
  }
}

/** The model to use on a provider: the one given, else its first model. Null when a provider has no model to run (pick one first). */
/** The default for new tasks as the apps see it: Automatic when none is saved. */
export const shownUse = (use: { provider: string; model: string } | null) => (use ? { ...use, provider: baseIdOf(use.provider) } : { provider: AUTO_PROVIDER, model: AUTO_MODEL });

export async function modelFor(p: Provider, given: unknown): Promise<string | null> {
  if (typeof given === 'string' && given.trim()) return given.trim();
  if (p.kind === 'claude') return 'opus';
  // OpenRouter: the best open coding model of the router's current list (openmodels.ts), not a fixed old id.
  if (p.kind === 'openrouter') return openModel('best');
  if (p.kind === 'codex' || p.kind === 'antigravity' || p.kind === 'acp') return p.models[0] ?? '';
  return p.models.find(Boolean) ?? (await providerModels(p))[0]?.id ?? null;
}

function openRouterResult(res: http.ServerResponse, status: number, message: string): true {
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
  });
  res.end(message);
  return true;
}

/** Each provider that points to this key must start private after the key is replaced or cleared. */
function forgetGrantsForKey(key: string, person: string) {
  for (const p of listProviders()) if (p.key === key) providerShares.forget(p.id, person);
}

export async function openRouterCallback(ctx: Ctx, req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<true> {
  const code = url.searchParams.get('code');
  const host = forwardedHost(req);
  if (req.method !== 'GET' || ctx.via || (mp() && ctx.actor.kind !== 'person') || !host || !code || code.length > 4096) {
    return openRouterResult(res, 400, 'OpenRouter sign-in did not finish. Return to Taskdesk to try again.');
  }
  const flow = takeOpenRouterLogin(ctx.person, host.toLowerCase(), url.searchParams.get('state'));
  if (!flow) return openRouterResult(res, 403, 'This sign-in has expired or belongs to another device or account. Start again in Taskdesk.');
  const [status, message] = await finishOpenRouter(mp() ? ctx.person : null, flow, code);
  return openRouterResult(res, status, message);
}

/** Exchanges the code of a matched OpenRouter flow and stores the key: the person's own (multiplayer), else this
 *  computer's. Also used by the server's own sign-in address (signinreturn.ts). The status and line for the page. */
export async function finishOpenRouter(person: string | null, flow: { provider: string; verifier: string }, code: string): Promise<[number, string]> {
  const provider = listProviders().find((p) => p.id === flow.provider);
  if (!provider?.key || provider.kind !== 'openrouter') return [404, 'OpenRouter is no longer configured in Taskdesk.'];
  try {
    const key = await exchangeOpenRouterCode(code, flow.verifier);
    if (mp() && person) {
      forgetGrantsForKey(provider.key, person);
      storeKeyFor(person, provider.key, key);
    } else setLocalKey(provider.key, key);
    completedLogin(provider, person);
    return [200, 'OpenRouter is connected. You can close this tab and return to Taskdesk.'];
  } catch {
    return [400, 'Taskdesk could not connect OpenRouter. Return to Taskdesk to try again or use an API key.'];
  }
}

/** The provider sign-ins POST /api/providers/<id>/login started: terminal id → whose and which provider. Only these
 *  answer on GET /api/providers/<id>/login/<terminal> (the phone apps follow them there), and only to that person. */
const providerLogins = new Map<string, { person: string | null; provider: string; kind: string }>();

/** Register the requester before returning the id so their terminal socket can attach. */
export function openAccountTerminal(ctx: Ctx, options: Parameters<typeof openTerminal>[0]): string {
  const id = openTerminal({ ...options, person: !byAgent(ctx) });
  trackTerminal(id, ctx.person);
  return id;
}

/** OpenRouter's browser sign-in (PKCE, openrouterlogin.ts): the link to open, or why not. Also "Sign in on <computer>"
 *  (signinoncomputer.ts, routes/computerimport.ts), which opens the same link in the paired computer's browser. */
export function openRouterAuthorize(ctx: Ctx, req: http.IncomingMessage, providerId: string): { url: string; own: string | null } | { status: number; error: string } {
  if (DEMO || ctx.via || (mp() && ctx.actor.kind !== 'person') || (!mp() && !caps.keychain)) {
    return { status: 403, error: 'Browser sign-in is unavailable here. Use an OpenRouter API key.' };
  }
  // The server's own sign-in address (signinreturn.ts) works from every device, whatever page asked.
  // Through its start link, which binds it to the browser that opens it (the callback there knows no person).
  const own = signinReturnOrigin();
  if (own) {
    const authorize = openRouterLogin(ctx.person, providerId, own);
    const state = new URL(new URL(authorize).searchParams.get('callback_url') ?? own).searchParams.get('state') ?? '';
    const link = startLink(`or:${state}`, authorize, own);
    return link ? { url: link, own } : { status: 503, error: "The server's own sign-in address stopped just now. Try again." };
  }
  const origin = req.headers.origin;
  const host = forwardedHost(req)?.toLowerCase();
  if (!origin || !host || !allowedOrigin(origin) || new URL(origin).host !== host
    || (isServer() && !origin.startsWith('https://'))) {
    return { status: 400, error: 'OpenRouter needs a browser address that can receive the sign-in. Use an API key from this connection.' };
  }
  return { url: openRouterLogin(ctx.person, providerId, origin), own: null };
}

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (mp() && !DEMO && (parts[1] === 'account' || parts[1] === 'accounts') && (await multiplayer(ctx, req, res, parts, method, url))) return true;
    if (parts[1] === 'account' && method === 'GET' && DEMO)
      return json(res, 200, { code: DEMO_LOGIN, chrome: caps.chromeLocal ? { email: 'alex@example.com', profile: 'Work', extension: true } : null, connections: DEMO_CONNECTIONS, kit: false });
    if (parts[1] === 'account' && method === 'GET')
      return json(res, 200, { code: activeAccount(), chrome: await chromeAccount(), connections: connections(), kit: hasKit() });
    if (parts[1] === 'accounts' && parts.length === 2 && method === 'GET' && DEMO) {
      const w = (pct: number, h: number) => ({ pct, resetsAt: Date.now() + h * 3600_000 });
      await new Promise((r) => setTimeout(r, 1500)); // like a real usage check, so the loading state shows
      return json(res, 200, [
        { n: 1, email: 'alex@example.com', org: 'Example Inc.', plan: 'Max', active: true, expired: false, usage: { fiveHour: w(97, 2), sevenDay: w(71, 60), at: Date.now() }, source: 'live' },
        { n: 2, email: 'alex.private@example.com', org: 'Personal', plan: 'Pro', active: false, expired: false, usage: { fiveHour: w(12, 4), sevenDay: w(40, 90), at: Date.now() - 6 * 60_000 }, source: 'cached' },
        { n: 3, email: 'alex.studio@example.com', org: 'Studio', plan: 'Ultra', active: false, expired: false, usage: { fiveHour: null, sevenDay: w(25, 100), at: Date.now(), noFiveHour: true }, source: 'live' },
        { n: 4, email: 'alex.side@example.com', org: 'Side project', plan: 'Max', active: false, expired: false, usage: { fiveHour: null, sevenDay: w(100, 30), at: Date.now() }, source: 'live', state: 'limited', limitedUntil: Date.now() + 30 * 3600_000 },
        { n: 5, email: 'alex.client@example.com', org: 'Client', plan: 'Team', active: false, expired: false, usage: null, source: 'none', state: 'problem', problem: 'Your organization has disabled Claude subscription access for Claude Code', checkedAt: Date.now() - 20 * 60_000 },
      ]);
    }
    if (parts[1] === 'accounts' && parts.length === 2 && method === 'GET') return json(res, 200, await listAccounts(url.searchParams.get('refresh') === '1'));
    // Single computer: add a Claude account with setup-token through the API (the phone, the app), as on a shared server.
    if (parts[1] === 'accounts' && method === 'POST' && !isServer() && (parts[2] === 'add' || parts[3] === 'delete')) {
      if (DEMO) return json(res, 400, { error: 'Adding accounts is not available in demo mode.' });
      try {
        const body = await readBody(req);
        if (parts[2] === 'add' && parts.length === 3) return json(res, 200, await startAddAccountLocal(body));
        if (parts[2] === 'add' && parts[3] && parts.length === 4) return json(res, 200, addAccountStatusLocal(parts[3]));
        if (parts[2] === 'add' && parts[3] && parts[4] === 'code' && parts.length === 5) return json(res, 200, addAccountCodeLocal(parts[3], String(body.code ?? '')));
        if (parts[2] === 'add' && parts[3] && parts[4] === 'cancel' && parts.length === 5) return json(res, 200, addAccountCancelLocal(parts[3]) ?? { ok: true });
        if (parts[2] !== 'add' && parts[3] === 'delete' && parts.length === 4) {
          removeAccountLocal(decodeURIComponent(parts[2]));
          return json(res, 200, { ok: true });
        }
        return json(res, 404, { error: 'Not found' });
      } catch (e) {
        return json(res, 400, { error: (e as Error).message });
      }
    }
    // The welcome tour's "Install Claude Code" (computer, not a server): Anthropic's own installer in a terminal of the
    // app, into the person's ~/.local/bin, as scripts/install.sh tells; the desktop app's service has that on its PATH.
    if (parts[1] === 'accounts' && parts[2] === 'install-claude' && method === 'POST') {
      if (DEMO || isServer()) return json(res, 400, { error: 'Claude Code is installed on the server by its admin.' });
      return json(res, 200, { terminalId: openAccountTerminal(ctx, { cwd: os.homedir(), command: CLAUDE_INSTALL }) });
    }
    if (parts[1] === 'accounts' && parts[2] === 'login' && method === 'POST') {
      if (DEMO) return json(res, 400, { error: 'Account sign-in is not available in demo mode.' });
      const body = await readBody(req);
      try {
        return json(res, 200, { terminalId: openAccountTerminal(ctx, {
          cwd: os.homedir(),
          command: accountLoginCommand(String(body.email ?? ''), body.method),
          onExit: (code) => { if (code === 0) { invalidateClaudeLogin(); completedLogin(getProvider('claude'), ctx.person); } },
        }) });
      } catch (e) {
        return json(res, 400, { error: (e as Error).message });
      }
    }
    if (parts[1] === 'accounts' && parts[2] === 'switch' && method === 'POST') {
      const body = await readBody(req);
      const r = await switchAccount(String(body.email ?? ''), body.chrome !== false);
      if (!r.ok) return json(res, 400, { error: r.message });
      // A Claude account switch only changes the Claude account: the default provider stays (an agent that switches the
      // account near a limit must not move new tasks off OpenRouter & co.). Only tasks on Claude go on.
      const resumed = resumeLimited({ provider: 'claude', model: 'opus' });
      const use = getSettings().use;
      const message = use && use.provider !== 'claude' ? `${r.message} New chats still run on ${getProvider(use.provider).name}; pick Claude in ⇧A to change that.` : r.message;
      return json(res, 200, { ok: true, message, resumed });
    }
    if (parts[1] === 'models') return json(res, 200, await allModels(ctx.person));
    if (parts[1] === 'providers' && parts.length === 2) {
      // `subscriptions`: the person's subscriptions in their order (Automatic and the fallback at a limit, fallback.ts);
      // `fallback`: their order and whether the one with the most room left goes first.
      if (method === 'GET') {
        // ?fast=1 returns the configured provider list and settings synchronously (no live CLI/network checks), so the
        // Models page can lay out every section with skeleton cards at once and fill each vendor in as its status lands.
        if (url.searchParams.get('fast') === '1')
          return json(res, 200, {
            providers: catalogExisting(shownProviders()).map((p) => {
              const ids = accountsOf(p.id).map((a) => a.id);
              return ids.length > 1 ? { ...p, accountIds: ids } : p;
            }),
            use: shownUse(getSettings().use),
            routeMode: getSettings().routeMode ?? 'balanced',
            subscriptions: subscriptionsShown(ctx.person).map((p) => p.id),
            fallback: getSettings(ctx.person).fallback,
            switchModes: switchModes(ctx.person),
            preferredAccount: getSettings(ctx.person).preferredAccount,
          });
        const refresh = url.searchParams.get('refresh') === '1';
        const providers = foldAccounts(await mapLimit(listProviders(), 4, (p) => providerStatus(p, ctx.person, { cached: !refresh, refresh }).then((st) => withLimit(st, ctx.person))), ctx.person);
        const subscriptions = subscriptionsShown(ctx.person).map((p) => p.id);
        // Same order, exhaustion, remote-place, account and credit rules as the web limit banner.
        const current = url.searchParams.get('offersFor');
        if (current) {
          return json(res, 200, { offers: summarizeLimitOffers(providers, current, subscriptions, Date.now(), url.searchParams.get('away') === '1') });
        }
        return json(res, 200, {
          providers,
          // The one account across every agent that the next new task takes (web/inuse.ts): every screen shows only this.
          inUse: await inUseFor(providers, ctx.person),
          use: shownUse(getSettings().use),
          subscriptions,
          fallback: getSettings(ctx.person).fallback,
          switchModes: switchModes(ctx.person),
          preferredAccount: getSettings(ctx.person).preferredAccount,
        });
      }
      if (method === 'POST') {
        const body = await readBody(req);
        if (!editsProviders(ctx) && !addsDefault(body)) return json(res, 403, { error: PROVIDERS_ADMIN });
        try {
          const kind = String(body.kind ?? '');
          const email = body.email === undefined ? '' : providerEmail(body.email);
          if (email === undefined) return json(res, 400, { error: 'Enter a valid email address.' });
          if (email && mp() && ctx.actor.kind !== 'person') return json(res, 403, { error: 'Only a signed-in person can set an account email.' });
          if (email && (kind === 'codex' || kind === 'antigravity')) {
            const dup = await findExistingEmailAccount(kind, email, ctx.person);
            if (dup) return json(res, 409, { error: `${email} is added already. Sign it in again instead.` });
          }
          const p = addProvider({
            kind,
            baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : undefined,
            key: typeof body.key === 'string' ? body.key : undefined,
            keyless: body.keyless === true,
            models: Array.isArray(body.models) ? body.models.map(String) : undefined,
            agent: typeof body.agent === 'string' ? body.agent : undefined,
          }, ctx.person);
          if (email || getSettings(ctx.person).providerEmails?.[p.id]) saveAccountEmail(p.id, ctx.person, email);
          if (p.kind === 'acp' && p.agent) openAgent(p.agent, ctx.person);
          return json(res, 200, withLimit(await providerStatus(p, ctx.person), ctx.person));
        } catch (e) {
          return json(res, 400, { error: (e as Error).message });
        }
      }
    }
    // The open-model list now (openmodels.ts; it also runs weekly by itself). It changes the shared favourites: admins only.
    if (parts[1] === 'providers' && parts[3] === 'refresh' && method === 'POST' && getProvider(parts[2]).kind === 'openrouter' && getProvider(parts[2]).id === parts[2]) {
      if (!isAdmin(ctx)) return json(res, 403, { error: 'Only an admin can do this.' });
      return json(res, 200, await refreshOpenModels());
    }
    if (parts[1] === 'providers' && parts[3] === 'open-models' && method === 'GET') return json(res, 200, openState());
    if (parts[1] === 'providers' && parts[3] === 'status' && parts.length === 4 && method === 'GET') {
      const p = listProviders().find((x) => x.id === parts[2]);
      if (!p) return json(res, 404, { error: 'No such provider' });
      const refresh = url.searchParams.get('refresh') === '1';
      return json(res, 200, withLimit(await providerStatus(p, ctx.person, { cached: !refresh, refresh }), ctx.person));
    }
    // A one-off priority takes precedence over Automatic until that account runs out. Keep both saved orders intact.
    if (parts[1] === 'providers' && parts[2] === 'in-use' && parts.length === 3 && method === 'POST') {
      if (isMultiplayer() && !ctx.person) return json(res, 403, { error: 'Only a signed-in person can change this.' });
      const body = await readBody(req);
      const agent = baseIdOf(String(body.agent ?? ''));
      if (!listProviders().some((x) => x.id === agent)) return json(res, 400, { error: `No provider "${agent}".` });
      const person = ctx.person ?? null;
      const id = String(body.account ?? agent);
      const account = agent === 'claude' && mp() ? selectedClaude(ctx, id) : agent === 'claude' ? agent : id;
      const p = accountsOf(agent).find((a) => a.id === (agent === 'claude' ? agent : account));
      if (!p) return json(res, 400, { error: 'Unknown account.' });
      const sub = subscriptionOf(p, person) || autoSwitchOf(p, person);
      const model = sub ? (agent === 'claude' ? 'opus' : '') : await modelFor(p, undefined);
      if (model === null) return json(res, 400, { error: `Pick a model for ${p.name} first.` });
      const start = { provider: p.id, model };
      saveSettings({ use: sub ? null : start, preferredAccount: { agent, account } }, person);
      return json(res, 200, { ok: true, use: shownUse(getSettings(person).use), resumed: asPerson(ctx.person, () => resumeLimited(start, body.move !== false)) });
    }
    // The add-provider wizard's list: every kind and ACP agent, whether its CLI is here, and for an admin the exact
    // install command (the pinned scripts; the app never installs as root itself). `canEdit`: may add any provider.
    if (parts[1] === 'providers' && parts[2] === 'catalog' && parts.length === 3 && method === 'GET') {
      const admin = isAdmin(ctx);
      return json(res, 200, {
        entries: providerCatalog().map((e) => (admin ? e : { ...e, install: undefined })),
        // The providers already added, as ?fast=1 lists them: step 1 shows its Added badges without the live checks.
        existing: catalogExisting(),
        admin,
        canEdit: editsProviders(ctx),
        server: isServer(),
        shared: mp(),
      });
    }
    // A provider's sign-in for an app without a terminal view (the phone apps): its page, Codex's one-time code and
    // whether Antigravity waits for the code Google shows (providersignin.ts), and that code typed in. Only the person
    // whose sign-in it is, never an agent.
    if (parts[1] === 'providers' && parts[3] === 'login' && (parts.length === 5 || (parts.length === 6 && parts[5] === 'code'))) {
      if (ctx.actor.kind === 'agent' || ctx.via) return json(res, 403, { error: 'The sign-in is the person’s own.' });
      const started = providerLogins.get(parts[4]);
      if (!started || started.provider !== parts[2] || started.person !== (ctx.person ?? null) || !canAttachTerminal(ctx, parts[4])) return json(res, 404, { error: 'No such sign-in.' });
      res.setHeader('cache-control', 'no-store');
      if (parts.length === 5 && method === 'GET') {
        const out = terminalOutput(parts[4]);
        if (!out) return json(res, 404, { error: 'No such sign-in.' });
        return json(res, 200, providerSignInOf(started.kind, out.output, out.exitCode));
      }
      if (parts.length === 6 && method === 'POST') {
        const code = String((await readBody(req)).code ?? '').trim();
        if (!PASTE_CODE.test(code)) return json(res, 400, { error: 'Paste the code from the sign-in page.' });
        if (!writeTerminal(parts[4], `${code}\r`)) return json(res, 409, { error: 'The sign-in has ended. Start it again.' });
        return json(res, 200, { ok: true });
      }
      return false;
    }
    if (parts[1] === 'providers' && parts[2] && method === 'POST') {
      const p = listProviders().find((x) => x.id === parts[2]);
      if (!p || p.id === 'claude') return json(res, 404, { error: 'No such provider' });
      if (parts.length === 4 && parts[3] === 'account-order') {
        // The order of the agent's accounts (Codex, Antigravity): account ids, and on a shared server the ids of the
        // grants the person may use, across all of the agent's accounts. Saved under the agent's own id.
        const viewer = mp() && ctx.person && ctx.actor.kind !== 'system' && ctx.actor.person === ctx.person ? getPerson(ctx.person) : undefined;
        if (mp() ? !viewer : ctx.actor.kind === 'agent' || !!ctx.via) return json(res, 403, { error: 'A shared server member is required.' });
        const body = await readBody(req);
        const base = baseIdOf(p.id);
        const accounts = accountsOf(base);
        const ids = new Set([...accounts.map((a) => a.id), ...(viewer ? accounts.flatMap((a) => providerShares.list(a.id, viewer, listPeople()).filter((g) => mayUse(g, viewer.id)).map((g) => g.id)) : [])]);
        if (!Array.isArray(body.order) || !body.order.every((id) => typeof id === 'string' && ids.has(id)))
          return json(res, 400, { error: 'Order must contain accessible account ids.' });
        const who = viewer?.id ?? ctx.person ?? undefined;
        const orders = getSettings(who).providerAccountOrder ?? {};
        saveSettings({ providerAccountOrder: { ...orders, [base]: [...new Set(body.order as string[])] } }, who);
        for (const a of accounts) refreshSignInModels(a, viewer?.id ?? null);
        return json(res, 200, { ok: true });
      }
      if (parts.length === 4 && parts[3] === 'select-account') {
        const viewer = mp() && ctx.person && ctx.actor.kind !== 'system' && ctx.actor.person === ctx.person ? getPerson(ctx.person) : undefined;
        if (!viewer) return json(res, 403, { error: 'A shared server member is required.' });
        const body = await readBody(req);
        const orders = getSettings(viewer.id).providerAccountOrder ?? {};
        const selected = await providerShares.select(p.id, viewer, listPeople, orders[p.id] ?? [], typeof body.pin === 'string' ? body.pin : null, async (account) => {
          const st = await providerStatus(p, account.source);
          const limited = providerLimitedUntil(account.source, p.id);
          const email = st.email ?? providerEmail(getSettings(account.source).providerEmails?.[p.id]);
          return st.ready && !providerLimit({ usage: st.usage, limitedUntil: limited }) && account.email === email;
        });
        return json(res, 200, { account: selected });
      }
      if (parts[3] === 'sharing' && parts.length === 4) {
        if (!mp() || !ctx.person || ctx.via || ctx.actor.kind !== 'person' || ctx.actor.person !== ctx.person || !isAdmin(ctx))
          return json(res, 403, { error: 'Only a signed-in admin can change account sharing.' });
        const body = await readBody(req);
        const editor = getPerson(ctx.person)!;
        try {
          providerShares.change(p.id, String(body.accountId ?? ''), editor, listPeople(), body);
          dropModels(p.id);
          invalidateProviderStatus(p.id);
          return json(res, 200, { ok: true });
        } catch (e) {
          return json(res, 400, { error: (e as Error).message });
        }
      }
      if (parts[3] === 'email' && parts.length === 4) {
        if (mp() && ctx.actor.kind !== 'person') return json(res, 403, { error: 'Only a signed-in person can set an account email.' });
        const body = await readBody(req);
        const email = typeof body.email === 'string' ? body.email.trim() : null;
        if (email !== '' && !providerEmail(email)) return json(res, 400, { error: 'Enter a valid email address.' });
        if (email && (p.kind === 'codex' || p.kind === 'antigravity')) {
          const dup = await findExistingEmailAccount(p.kind, email, ctx.person, p.id);
          if (dup) return json(res, 409, { error: `${email} is added already on another account.` });
        }
        saveAccountEmail(p.id, ctx.person, email ?? '');
        invalidateProviderStatus(p.id);
        return json(res, 200, { ok: true });
      }
      if (parts[3] === 'authorize' && parts.length === 4 && p.kind === 'openrouter') {
        const r = openRouterAuthorize(ctx, req, p.id);
        return 'url' in r ? json(res, 200, { url: r.url }) : json(res, r.status, { error: r.error });
      }
      // Multiplayer: each person's own key, typed in the app and kept in the token store; never sent back.
      if (parts[3] === 'key' && mp()) {
        if (!p.key) return json(res, 400, { error: 'This provider has no key name.' });
        if (ctx.actor.kind !== 'person' || !ctx.person) return json(res, 403, { error: 'Only a signed-in person can set a key.' });
        const body = await readBody(req);
        const value = typeof body.value === 'string' ? body.value : '';
        try {
          // A replacement may belong to a different account. Its access must be granted again.
          forgetGrantsForKey(p.key, ctx.person);
          storeKeyFor(ctx.person, p.key, value);
          if (p.kind === 'acp' && p.agent) forgetProbe(p.agent);
          if (value) completedLogin(p, ctx.person);
          else refreshSignInModels(p, ctx.person);
        } catch (e) {
          return json(res, 400, { error: (e as Error).message });
        }
        return json(res, 200, withLimit(await providerStatus(p, ctx.person), ctx.person));
      }
      // A subscription account's usage cap and Check again (Codex, Antigravity, Grok Build), like a Claude account's (fallback.ts overWindowCap).
      // The cap: an admin (any person on a computer) or the person who owns a share of the account.
      if (parts[3] === 'cap' && parts.length === 4 && takesCap(p)) {
        if (ctx.actor.kind === 'agent' || ctx.via || (mp() && ctx.actor.kind !== 'person')) return json(res, 403, { error: 'Only a person can set an account cap.' });
        try {
          const cap = normalizeCap(await readBody(req));
          const status = await providerStatus(p, ctx.person);
          if (status.sharedFrom && !isAdmin(ctx)) return json(res, 403, { error: 'Only an admin or the account owner can set its usage cap.' });
          const owner = status.sharedFrom ?? ctx.person;
          const providerCaps = { ...getSettings(owner).providerCaps };
          if (cap) providerCaps[p.id] = cap;
          else delete providerCaps[p.id];
          saveSettings({ providerCaps }, owner);
          invalidateProviderStatus(p.id);
          checkProviderAgain(ctx.person, p.id);
          return json(res, 200, { ok: true, cap });
        } catch (e) {
          return json(res, 400, { error: (e as Error).message });
        }
      }
      if (parts[3] === 'check' && parts.length === 4 && takesCap(p)) {
        if (ctx.actor.kind === 'agent' || ctx.via) return json(res, 403, { error: 'Only a person can check an account again.' });
        if (p.kind === 'acp' && p.agent) forgetProbe(p.agent, ctx.person);
        invalidateProviderStatus(p.id);
        checkProviderAgain(ctx.person, p.id);
        return json(res, 200, withLimit(await providerStatus(p, ctx.person, { refresh: true }), ctx.person));
      }
      // The demo (providers.ts demoPending): a sign-in or a key only marks the provider signed in; nothing runs or is kept.
      if (demoPending(p.id) && (parts[3] === 'login' || parts[3] === 'key')) {
        demoSignIn(p.id);
        if (parts[3] === 'key') return json(res, 200, await providerStatus(p, ctx.person));
        return json(res, 200, { terminalId: openAccountTerminal(ctx, { cwd: os.homedir(), command: "echo 'Demo: signed in. Nothing was sent anywhere.'" }) });
      }
      const st = await providerStatus(p, ctx.person);
      try {
        if (parts[3] === 'delete') {
          if (!editsProviders(ctx)) return json(res, 403, { error: PROVIDERS_ADMIN });
          await removeProvider(p.id);
          clearProviderTracking(p.id);
          if (getSettings(ctx.person).providerEmails?.[p.id]) saveAccountEmail(p.id, ctx.person, '');
          for (const who of isMultiplayer() ? listPeople().map((x) => x.id) : [null]) if (getSettings(who).use?.provider === p.id) saveSettings({ use: null }, who);
          return json(res, 200, { ok: true });
        }
        // Keys and sign-in: a terminal where the person types the key (hidden) or signs in. Never through this API.
        // Multiplayer: not in a terminal (keys go to the token store above; a sign-in would be the service's).
        // A provider with a sign-in of its own (Codex: ~/.codex, Antigravity: ~/.gemini) signs in as the person: its
        // terminal runs as them, so it works here too.
        if ((parts[3] === 'key' || (parts[3] === 'login' && !KINDS[p.kind].signIn && p.kind !== 'acp')) && isMultiplayer()) return json(res, 501, { error: 'Not available on a shared server.' });
        if (parts[3] === 'key') {
          if (!p.key) return json(res, 400, { error: 'This provider has no key name.' });
          // Single computer: the key typed in the app (the phone) goes straight into the Keychain (the kit's store
          // elsewhere), never back out. Without a value: a terminal where the person types it, as before.
          const body = await readBody(req);
          if (typeof body.value === 'string' && !isServer()) {
            setLocalKey(p.key, body.value);
            if (body.value) completedLogin(p, ctx.person);
            if (p.kind === 'acp' && p.agent) forgetProbe(p.agent);
            return json(res, 200, withLimit(await providerStatus(p, ctx.person), ctx.person));
          }
          if (typeof body.value === 'string') return json(res, 501, { error: 'On this server keys go into /etc/taskdesk/env.' });
          return json(res, 200, { terminalId: openAccountTerminal(ctx, { cwd: os.homedir(), command: keyCommand(p.key) }) });
        }
        if (parts[3] === 'login') {
          // `method`: one of the provider's loginMethods (the wizard's pick); without one, the first sign-in command.
          const body = await readBody(req);
          const picked = typeof body.method === 'string' ? st.loginMethods.find((m) => m.id === body.method && m.command && m.kind !== 'key') : undefined;
          if (typeof body.method === 'string' && !picked) return json(res, 400, { error: 'Unknown sign-in method.' });
          const command = picked?.command ?? st.loginCommand;
          if (!command) return json(res, 400, { error: 'This provider has no sign-in.' });
          // An ACP agent: this person uses it, so their status checks start it from now on (acpprobe.ts mayProbe).
          if (p.kind === 'acp' && p.agent) (openAgent(p.agent, ctx.person), forgetProbe(p.agent));
          // Multiplayer: the terminal runs as the person, in their home.
          const who = isMultiplayer() && ctx.person ? getPerson(ctx.person) : undefined;
          // Another Codex or Antigravity account (accountOf): the wrapper gives the terminal that account's folder.
          const account = who ? providerAccount(p) : undefined;
          if (who) providerShares.forget(p.id, who.id);
          if (p.kind === 'codex' || p.kind === 'antigravity') {
            duplicateNotices.delete(loginKey(ctx.person, p.id));
            recentLogins.set(loginKey(ctx.person, p.id), Date.now());
          }
          const terminalId = openAccountTerminal(ctx, {
            cwd: who ? personHome(who) : os.homedir(),
            command,
            ...(account ? { account } : {}),
            onExit: (code, output) => {
              if (code === 0) completedLogin(p, ctx.person, p.kind === 'antigravity' && antigravityVerifiedOutput(output) ? Date.now() : 0);
            },
          });
          // The phone apps follow it on GET …/login/<terminalId>; long past any sign-in, it is forgotten.
          providerLogins.set(terminalId, { person: ctx.person ?? null, provider: p.id, kind: p.kind });
          setTimeout(() => providerLogins.delete(terminalId), 2 * 60 * 60_000).unref();
          return json(res, 200, { terminalId });
        }
        if (parts[3] !== undefined) return json(res, 404, { error: 'Not found' });
        if (!editsProviders(ctx)) return json(res, 403, { error: PROVIDERS_ADMIN });
        const body = await readBody(req);
        if (body.email !== undefined && mp() && ctx.actor.kind !== 'person') return json(res, 403, { error: 'Only a signed-in person can set an account email.' });
        if (body.email !== undefined && !providerEmail(body.email)) return json(res, 400, { error: 'Enter a valid email address.' });
        const nextEmail = typeof body.email === 'string' ? providerEmail(body.email) : undefined;
        if (nextEmail && (p.kind === 'codex' || p.kind === 'antigravity')) {
          const dup = await findExistingEmailAccount(p.kind, nextEmail, ctx.person, p.id);
          if (dup) return json(res, 409, { error: `${nextEmail} is added already on another account.` });
        }
        const next = updateProvider(p.id, {
          ...(typeof body.baseUrl === 'string' ? { baseUrl: body.baseUrl } : {}),
          ...(typeof body.key === 'string' ? { key: body.key } : {}),
          ...(typeof body.keyless === 'boolean' ? { keyless: body.keyless } : {}),
          ...(Array.isArray(body.models) ? { models: body.models.map(String) } : {}),
          ...(typeof body.loop === 'boolean' ? { loop: body.loop } : {}),
        }, ctx.person);
        if (typeof body.email === 'string') saveAccountEmail(p.id, ctx.person, body.email);
        return json(res, 200, withLimit(await providerStatus(next, ctx.person), ctx.person));
      } catch (e) {
        return json(res, 400, { error: (e as Error).message });
      }
    }
    if (parts[1] === 'use' && method === 'POST') {
      // The default for new tasks; tasks stopped by a usage limit move to it.
      const body = await readBody(req);
      if (isMultiplayer() && !ctx.person) return json(res, 403, { error: 'Only a signed-in person can change this.' });
      // Automatic (modelroute.ts): the saved default is empty again; limited tasks go on on the first ready subscription.
      if (isAuto(body)) {
        saveSettings({ use: null }, ctx.person);
        // No ready subscription (only OpenRouter, a local model, an endpoint): the provider a new task starts on, not Claude.
        const start = autoStart(ctx.person) ?? (await (async () => {
          const d = getProvider(defaultProvider(ctx.person ?? null).provider);
          return { provider: d.id, model: (await modelFor(d, undefined)) ?? '' };
        })());
        return json(res, 200, { ok: true, use: shownUse(null), resumed: asPerson(ctx.person, () => resumeLimited(start, body.move !== false)) });
      }
      // The agent, not one of its accounts: each new task takes the account with room (runner.ts pickAccount).
      const named = String(body.provider ?? 'claude');
      const want = listProviders().some((x) => x.id === baseIdOf(named)) ? baseIdOf(named) : named;
      if (!listProviders().some((x) => x.id === want)) return json(res, 400, { error: `No provider "${want}".` });
      const p = getProvider(want);
      const model = await modelFor(p, body.model);
      if (model === null) return json(res, 400, { error: `Pick a model for ${p.name} first.` });
      // Multiplayer: the caller's own default (their settings), never the server's.
      if (isMultiplayer() && !ctx.person) return json(res, 403, { error: 'Only a signed-in person can change this.' });
      // A Claude model picked here is kept as such (an empty default means Automatic).
      saveSettings({ use: { provider: p.id, model } }, ctx.person);
      // The person picked it in ⇧A: limited tasks of other providers move to it too. Agents (use_provider) send move: false.
      return json(res, 200, { ok: true, use: shownUse(getSettings(ctx.person).use), resumed: asPerson(ctx.person, () => resumeLimited({ provider: p.id, model }, body.move !== false)) });
    }
    return false;
  });
}
