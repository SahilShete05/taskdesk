// Logins (multiplayer): the person's connector logins and stored keys, from any device (server/logins.ts).
//   GET  /api/logins            the page: connectors, keys (names only), what is broken, `catalog` (Connect a service)
//   GET  /api/logins/summary    { broken } for a badge (the last state; read once if there is none)
//   POST /api/logins/login      { name, app?, redirect? } → { url }: the provider's sign-in; app: it ends in the iPhone app (a
//                               Google account: Taskdesk's own page /oauth/google/<name>, googlesignin.ts); redirect: the
//                               desktop app's loopback listener (http://127.0.0.1:<port>/oauth/cb), used only when the
//                               server has no public name (then the answer has loopback: true)
//   POST /api/logins/finish     { name, url } → { ok, error? }: the desktop app hands over what its listener got
//   POST /api/logins/check      { connector } | { service, name } → the check, and the page again
//   POST /api/logins/secret       { service, name, value } → stores it (value on the kit's stdin), checks it
//   POST /api/logins/device       { name } → { terminalId }: a Microsoft account's sign-in (a device code), run by the
//                               server as the person (`taskdesk login <name>` in a terminal no app needs to show)
//   GET  /api/logins/device/<id>  { code, url, done, ok, error? }: that sign-in's code and Microsoft's page, read from its
//                               output (msdevice.ts); every app shows them and polls until done (the phones too)
//   A Google or Microsoft account whose sign-in an older Taskdesk kept on the phone (until PHONE_ACCOUNTS_UNTIL in
//   vault.ts): its login (Google) or device (Microsoft) first moves it to the server's own connector under the same
//   name and address, at "Asks you" (`moveToServer`), then signs that one in. The person only, never an agent.
//   POST /api/logins/level        { name, level } → a connector's level (free, approval, never; levelOf in logins.ts says
//                               which it can have: every connector all three, one whose sign-in is on the phone not
//                               free); the person only, never an agent: an agent must not turn a connector back on or
//                               lower its level
// Single-user Taskdesk has no per-person kit: { available: false }.
import { actingPerson, personHome, trackTerminal } from '../authz.ts';
import type http from 'node:http';
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import { byAgent, type Ctx } from '../ctx.ts';
import { getPerson, isMultiplayer, type Person } from '../people.ts';
import { KitError, checkConnector, checkSecretItem, kitText, loginFinish, loginStart, setSecretItem } from '../kit.ts';
import { loopbackCallback, takeSignin } from '../oauthcallback.ts';
import { lastLogins, markAppLogin, refreshLogins } from '../logins.ts';
import { forgetPersonServers } from '../mcp.ts';
import { noSigninHost, noteWebReturn, openAddress, publicHost, signinClientId, signinRedirect } from './connectors.ts';
import { signinReturnOrigin, signinReturnStatus, startLink } from '../signinreturn.ts';
import { googleTicket } from '../googlesignin.ts';
import { accountsOf, movedToServer, setAccountLevel, setKitAsk } from '../vault.ts';
import { NO_DEVICE, dropSeal, sealConnector, sealOf, unsealConnector } from '../connseal.ts';
import { hasDevice } from '../pwstore.ts';
import { openTerminal, terminalOutput } from '../terminal.ts';
import { msDeviceOf } from '../msdevice.ts';
import { CATALOG, connectedAs } from '../../web/connectorCatalog.ts';

function me(ctx: Ctx): Person | null {
  if (!isMultiplayer()) return null;
  return actingPerson(ctx) ?? null;
}
const fail = (res: http.ServerResponse, e: unknown) => json(res, e instanceof KitError && e.code === null ? 400 : 502, { error: e instanceof Error ? e.message : String(e) });
/** The most used services of the catalog (web/connectorCatalog.ts), each with the connector that has it: the phone
 *  apps' "Connect a service" (the web shows the whole catalog). Like the web's Connect, `how` says what the phone does:
 *  login and none add `add` at once (POST /api/connectors/add), key, app and account start a task with
 *  GET /api/connectors/prompt. */
export const catalogFor = (names: string[]) =>
  CATALOG.filter((e) => e.popular).map((e) => ({ id: e.id, title: e.title, about: e.about, how: e.how, add: e.add, connected: connectedAs(e, names) }));
const page = async (p: Person, ctx: Ctx) => {
  const l = await refreshLogins(p, { notify: false });
  return {
    available: true,
    ...l,
    catalog: catalogFor(l.connectors.map((c) => c.name)),
    // The server's own sign-in address and whether anything outside the server reached it yet (signinreturn.ts).
    signinAddress: signinReturnStatus(),
  };
};

/**
 * A phone-held account to the server's own connector: the kit makes it under the same name and address at "Asks you"
 * (`taskdesk protect move`), the phone account goes and its grants end (vault.ts `movedToServer`), sessions read the
 * connectors again. Returns its row now (an account connector waiting for its sign-in).
 */
const moving = new Map<string, Promise<unknown>>();
async function moveToServer(p: Person, name: string) {
  const key = `${p.id}\n${name}`;
  // Two clicks at once: the second waits for the first move (the kit's move is a no-op once done).
  const run =
    moving.get(key) ??
    (async () => {
      // "Never for agents" stays "Never for agents"; every other one goes to "Asks you".
      const off = accountsOf(p.id).find((a) => a.connector === name)?.off === true;
      await kitText(p, ['protect', 'move', name, ...(off ? ['--never'] : [])]);
      movedToServer(p.id, name);
      forgetPersonServers(p.id);
    })().finally(() => moving.delete(key));
  moving.set(key, run);
  await run;
  return (await refreshLogins(p, { notify: false })).connectors.find((c) => c.name === name);
}

/** The Microsoft sign-ins POST /api/logins/device started: terminal id → whose it is. Only these answer on
 *  GET /api/logins/device/<id>, and only to that person (never another terminal's output). */
const deviceLogins = new Map<string, string>();

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[0] !== 'api' || parts[1] !== 'logins' || parts.length > 4 || (parts.length === 4 && parts[2] !== 'device')) return false;
    if (!isMultiplayer()) return json(res, 200, { available: false, connectors: [], secrets: [], broken: [] });
    const p = me(ctx);
    if (!p) return json(res, 403, { error: 'Forbidden' });
    const what = parts[2];
    try {
      if (!what && method === 'GET') return json(res, 200, await page(p, ctx));
      if (what === 'summary' && method === 'GET') {
        const l = lastLogins(p.id) ?? (await refreshLogins(p, { notify: false }));
        return json(res, 200, { broken: l.broken.length, at: l.at });
      }
      // GET /api/logins/redirect?name=: where a sign-in of this connector comes back to (an OAuth app of the person's
      // own must name it). The same choice the sign-in itself makes (signinRedirect), so both always match.
      if (what === 'redirect' && method === 'GET') {
        const r = signinRedirect(req, p.id, url.searchParams.get('name') ?? '', null);
        if ('error' in r) return json(res, 400, { error: r.error === 'No such connector.' ? 'No such connector name.' : r.error });
        return json(res, 200, { redirect: r.redirect });
      }
      if (what === 'login' && method === 'POST') {
        const body = await readBody(req);
        const name = String(body.name ?? '');
        let row = (lastLogins(p.id) ?? (await refreshLogins(p, { notify: false }))).connectors.find((c) => c.name === name);
        // A phone-held account: "Sign in again on the server" (from any device) moves it first. Microsoft signs in with
        // a code instead (POST /api/logins/device), which every app shows.
        if (row?.group === 'protected') {
          if (ctx.actor.kind === 'agent' || ctx.via) return json(res, 403, { error: 'Only the person signs an account in again on the server, in Settings › Connectors.' });
          if (row.provider === 'microsoft') return json(res, 409, { error: 'A Microsoft account signs in on the server with a code: “Sign in again on the server” in its row in Settings › Connectors.' });
          // Nothing changes before the server can sign it in: its own address or a public name (below).
          if (!signinReturnOrigin() && !publicHost(req)) return json(res, 400, { error: noSigninHost() });
          row = await moveToServer(p, name);
        }
        // A Google account the kit keeps (googlesignin.ts): the server signs in itself in the person's browser; the
        // sign-in's own redirect (localhost) is out of reach for a phone.
        if (row?.group === 'account' && row.canLogin && row.email) {
          // The server's own sign-in address first (every device opens it), through its start link (bound to the
          // browser); else the public name, where the person's identity binds it.
          const own = signinReturnOrigin();
          const host = own ? null : publicHost(req);
          if (!own && !host) return json(res, 400, { error: noSigninHost() });
          const t = googleTicket(p.id, name, row.email);
          const pagePath = `/oauth/google/${encodeURIComponent(name)}?t=${t}`;
          const url = own ? startLink(`g:${t}`, pagePath) : `https://${host}${pagePath}`;
          if (!url) return json(res, 503, { error: "The server's own sign-in address stopped just now. Try again." });
          if (body.app === true) markAppLogin(p.id, name);
          noteWebReturn(req, p.id, name, body.app === true);
          return json(res, 200, { url, ...(body.app === true ? { callbackScheme: 'taskdesk' } : {}) });
        }
        const to = signinRedirect(req, p.id, name, body.redirect);
        if ('error' in to) return json(res, 400, to);
        const r = await loginStart(p, name, to.redirect, signinClientId(to, p.id, name));
        const open = openAddress(to, r.url);
        if (typeof open !== 'string') return json(res, 503, open);
        if (body.app === true) markAppLogin(p.id, name);
        noteWebReturn(req, p.id, name, body.app === true);
        return json(res, 200, { ...r, url: open, ...(to.loopback ? { loopback: true } : {}), ...(body.app === true ? { callbackScheme: 'taskdesk' } : {}) });
      }
      // The desktop app's loopback listener got the provider's answer: only for a sign-in started for this person and
      // connector (takeSignin, single use, 15 min); the kit then checks the state and its PKCE verifier again.
      if (what === 'finish' && method === 'POST') {
        const body = await readBody(req);
        const name = String(body.name ?? '');
        const cb = loopbackCallback(String(body.url ?? ''));
        if (!cb || !takeSignin(cb, p.id, name)) return json(res, 403, { error: 'This sign-in is not yours or has expired. Start it again in Taskdesk.' });
        const r = await loginFinish(p, name, cb);
        forgetPersonServers(p.id);
        void refreshLogins(p, { notify: false }).catch(() => {});
        return json(res, 200, { ok: r.ok, ...(r.error ? { error: r.error } : {}) });
      }
      if (what === 'check' && method === 'POST') {
        const body = await readBody(req);
        if (typeof body.connector === 'string') {
          const r = await checkConnector(p, body.connector);
          return json(res, 200, { result: r, ...(await page(p, ctx)) });
        }
        const r = await checkSecretItem(p, String(body.service ?? ''), String(body.name ?? ''));
        return json(res, 200, { result: r, ...(await page(p, ctx)) });
      }
      if (what === 'secret' && method === 'POST') {
        const body = await readBody(req, 128 * 1024);
        const service = String(body.service ?? '');
        const name = String(body.name ?? '');
        await setSecretItem(p, service, name, typeof body.value === 'string' ? body.value : '');
        forgetPersonServers(p.id);
        // A check right away when one is known (no value in the answer either way).
        const r = await checkSecretItem(p, service, name).catch(() => null);
        return json(res, 200, { ok: true, ...(r ? { result: r } : {}), ...(await page(p, ctx)) });
      }
      if (what === 'level' && method === 'POST') {
        if (ctx.actor.kind === 'agent' || ctx.via) return json(res, 403, { error: "Only the person sets a connector's level, in Settings › Connectors." });
        const body = await readBody(req);
        const name = String(body.name ?? '');
        const level = String(body.level ?? '');
        const row = (await refreshLogins(p, { notify: false })).connectors.find((c) => c.name === name);
        if (!row) return json(res, 404, { error: 'No such connector.' });
        // "Asks you" seals the sign-in to the person's devices (connseal.ts): not without one.
        if (level === 'approval' && row.group !== 'protected' && row.level !== 'approval' && !hasDevice(p.id)) return json(res, 400, { error: NO_DEVICE, devices: true });
        if (!(row.levels as string[]).includes(level)) return json(res, 400, { error: row.group === 'protected' ? 'Its sign-in stays on your phone: “Asks you” or “Never for agents”.' : level === 'approval' ? '“Asks you” needs Taskdesk on a shared server and a connector name of lowercase letters, digits and dashes (2 to 40).' : 'A level is free, approval or never.' });
        if (row.group === 'protected') setAccountLevel(p.id, name, level as 'approval' | 'never');
        else if (level === 'free' && sealOf(p.id, name) === 'sealed') {
          // Its sign-in is sealed to the person's devices: only one of them opens it again (Face ID / Touch ID); the
          // level changes once they approved (connseal.ts finishUnseal).
          unsealConnector(p, name);
          return json(res, 202, { ok: true, pending: true, ...(await page(p, ctx)) });
        } else {
          await kitText(p, ['level', name, level]);
          // "Asks you": tasks get it through Taskdesk's approval endpoint from their next turn (vaultmcp.ts); another
          // level ends its open requests and accesses now.
          setKitAsk(p.id, name, level === 'approval');
          // Sealed to no linked device and back to "Fills at once": that seal is gone for good (Sign in again).
          if (level === 'free') dropSeal(p.id, name);
          // "Asks you": its sign-in is sealed to the person's devices now (the page's read would do it too).
          if (level === 'approval') await sealConnector(p, name).catch((e) => console.log(`[connseal] ${p.id}: ${name} not sealed: ${(e as Error).message}`));
        }
        forgetPersonServers(p.id);
        return json(res, 200, { ok: true, ...(await page(p, ctx)) });
      }
      // A Microsoft account's sign-in on the server: its code and Microsoft's page, while it waits, then done.
      if (what === 'device' && parts.length === 4) {
        if (method !== 'GET') return false;
        if (ctx.actor.kind === 'agent' || ctx.via) return json(res, 403, { error: 'The sign-in is the person’s own.' });
        const out = deviceLogins.get(parts[3]) === p.id ? terminalOutput(parts[3]) : null;
        if (!out) return json(res, 404, { error: 'No such sign-in.' });
        res.setHeader('cache-control', 'no-store');
        return json(res, 200, msDeviceOf(out.output, out.exitCode));
      }
      // A Microsoft account's sign-in on the server: a device code, as the person; the apps read it with the GET above.
      if (what === 'device' && method === 'POST') {
        if (ctx.actor.kind === 'agent' || ctx.via) return json(res, 403, { error: 'The sign-in is the person’s own: put `taskdesk login <name>` on a card instead.' });
        const body = await readBody(req);
        const name = String(body.name ?? '');
        let row = (await refreshLogins(p, { notify: false })).connectors.find((c) => c.name === name);
        if (row?.group === 'protected') {
          // Google signs in again through the server browser (POST /api/logins/login), not with a code.
          if (row.provider !== 'microsoft') return json(res, 400, { error: 'A Google account signs in again with “Sign in again on the server” in its row.' });
          row = await moveToServer(p, name);
        }
        if (!row || row.group !== 'account' || !/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(name)) return json(res, 404, { error: 'No such account connector.' });
        const id = openTerminal({ cwd: personHome(p), command: `taskdesk login ${name}`, person: !byAgent(ctx), onExit: () => void refreshLogins(p, { notify: false }).catch(() => {}) });
        trackTerminal(id, ctx.person);
        deviceLogins.set(id, p.id);
        // Long past any sign-in (Microsoft's code lasts 15 minutes); the terminal itself goes by itself (terminal.ts).
        setTimeout(() => deviceLogins.delete(id), 2 * 60 * 60_000).unref();
        return json(res, 200, { terminalId: id });
      }
    } catch (e) {
      return fail(res, e);
    }
    return false;
  });
}
