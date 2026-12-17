import { dropSeal } from '../connseal.ts';
import { OPENROUTER_CALLBACK } from '../openrouterlogin.ts';
import { openRouterCallback } from './accounts.ts';
// Connectors (MCP servers) per folder, and finishing a connector's OAuth sign-in.
// Multiplayer: everything is the signed-in person's own: their taskdesk (run as their Linux user, kit.ts) for the
// connectors, keys and gateway logins, and their own folder rules.
import { actingPerson } from '../authz.ts';
import type http from 'node:http';
import type { Router } from './router.ts';
import { DEMO, DEMO_SERVERS, json, meshName, readBody, requestHost, route } from './router.ts';
import { byAgent, type Ctx } from '../ctx.ts';
import { finishCallback, gatewayCallback, gatewayRedirect, loopbackRedirect, takeSignin } from '../oauthcallback.ts';
import { fromThisMachine, localRefused } from '../identity.ts';
import { cleanMcp, getSettings, saveSettings } from '../settings.ts';
import { forgetPersonServers, personRules, savePersonRules, userServers } from '../mcp.ts';
import { getPerson, isMultiplayer, type Person } from '../people.ts';
import { publicHosts } from '../mode.ts';
import { APP_RETURN, refreshLogins, takeAppLogin } from '../logins.ts';
import { googleRoute } from '../googlesignin.ts';
import { CATALOG, connectPrompt } from '../../web/connectorCatalog.ts';
import { markWebReturn, signinReturnBase, signinReturnOrigin, signinReturnProblem, startLink } from '../signinreturn.ts';
import { KitError, addConnector, deleteKey, gatewayStatus, keyNames, listConnectors, loginFinish, loginStart, removeConnector, searchConnectors, setKey } from '../kit.ts';

/** The signed-in person (multiplayer, a person and not an agent), or null. */
function me(ctx: Ctx): Person | null {
  if (!isMultiplayer()) return null;
  return actingPerson(ctx) ?? null;
}

/**
 * The public name for a sign-in redirect: the one the request came in on, else the first configured one. Never the
 * server's name on its Taskdesk network (docs/mesh.md): the desktop app reaches it only through its own proxy, while
 * the provider sends the system browser back, which cannot resolve that name.
 */
export function signinHost(requestHost: string, hosts: string[], mesh: string | null): string | null {
  const usable = mesh ? hosts.filter((h) => h !== mesh) : hosts;
  const h = requestHost.toLowerCase();
  return usable.includes(h) ? h : (usable[0] ?? null);
}

export function publicHost(req: http.IncomingMessage): string | null {
  return signinHost(requestHost(req), publicHosts(), meshName());
}

/** Why a sign-in cannot start: no address a browser can come back to (a server without the Taskdesk network's own
 *  sign-in address and without a public name, asked from a browser or the phone app). `problem`: why that address
 *  is missing (signinreturn.ts). */
export function noSigninHost(problem: string | null = signinReturnProblem()): string {
  return `This server has no public address for the sign-in to come back to${problem ? `. ${problem}` : '.'} Until then, sign in from the desktop app (it receives the sign-in on your computer), or give the server a public name (TASKDESK_PUBLIC_HOSTS).`;
}
export const NO_SIGNIN_HOST = noSigninHost(null);

/**
 * Where a connector's sign-in comes back to, first match wins:
 *  1. the server's own sign-in address on its Taskdesk network's public name (`own`, signinreturn.ts), for every
 *     start except the desktop app's that offers its own loopback listener (that way works as before; `own: true`
 *     then: the start link binds it to the browser);
 *  2. https://<public name>/oauth/cb/… when the server has a name a browser can open;
 *  3. the desktop app's own loopback listener, when it offered one (`asked`); `loopback` then says so;
 *  4. else none (`problem` says why the first is missing).
 * An OAuth app of the person's own is registered with these addresses (the own one, and the desktop app's or the
 * public name's); the kit keeps its client per redirect, so a new address registers a new client by itself.
 */
export function pickRedirect(
  o: { own: { host: string; port: number } | null; host: string | null; asked: unknown; problem: string | null },
  person: string,
  name: string,
): { redirect: string; loopback: boolean; own?: true } | { error: string } {
  const desktop = typeof o.asked === 'string' && !!o.asked && !!loopbackRedirect(o.asked);
  if (o.own && !desktop) {
    const r = gatewayRedirect(o.own.host, person, name, o.own.port);
    return r ? { redirect: r, loopback: false, own: true } : { error: 'No such connector.' };
  }
  if (o.host) {
    const r = gatewayRedirect(o.host, person, name);
    return r ? { redirect: r, loopback: false } : { error: 'No such connector.' };
  }
  if (typeof o.asked === 'string' && o.asked) {
    const r = loopbackRedirect(o.asked);
    return r ? { redirect: r, loopback: true } : { error: 'That is not a sign-in address of the desktop app.' };
  }
  return { error: noSigninHost(o.problem) };
}

export function signinRedirect(req: http.IncomingMessage, person: string, name: string, asked: unknown): { redirect: string; loopback: boolean; own?: true } | { error: string } {
  return pickRedirect({ own: signinReturnBase(), host: publicHost(req), asked, problem: signinReturnProblem() }, person, name);
}

/** The address to open for a sign-in that comes back to the own address: its start link (signinreturn.ts startLink),
 *  which binds it to the browser that opens it. Others: the provider's address as it is. */
export function openAddress(to: { own?: true }, authorizeUrl: string): string | { error: string } {
  if (!to.own) return authorizeUrl;
  let state = '';
  try {
    state = new URL(authorizeUrl).searchParams.get('state') ?? '';
  } catch {
    state = '';
  }
  const link = state ? startLink(`cb:${state}`, authorizeUrl) : null;
  return link ?? { error: "The server's own sign-in address stopped just now. Try again." };
}

/** On the server's own sign-in address the server serves the client metadata document itself: its address is the OAuth
 *  client id (signinreturn.ts, kit/docs/connectors.md "Client metadata document"). */
export function signinClientId(to: { own?: true }, person: string, name: string): string | undefined {
  const origin = to.own ? signinReturnOrigin() : null;
  return origin ? `${origin}/oauth/client-metadata/${encodeURIComponent(person)}/${encodeURIComponent(name)}.json` : undefined;
}

/** A sign-in started on the web app at a public name: its end on the server's own sign-in address goes back there. */
export function noteWebReturn(req: http.IncomingMessage, person: string, name: string, app: boolean): void {
  const h = requestHost(req).toLowerCase();
  if (!app && h && publicHosts().includes(h) && h !== meshName()) markWebReturn(person, name, h);
}

const fail = (res: http.ServerResponse, e: unknown) => json(res, e instanceof KitError && e.code === null ? 400 : 502, { error: e instanceof Error ? e.message : String(e) });

/** The person's connectors (multiplayer): list, search, add, remove, keys, gateway sign-in. Not found otherwise. */
async function kitRoutes(p: Person, req: http.IncomingMessage, res: http.ServerResponse, url: URL, parts: string[], method: string): Promise<boolean> {
  try {
    const [, , what, arg] = parts; // api, connectors, what, arg
    if (what === 'list' && method === 'GET') return json(res, 200, { connectors: await listConnectors(p) });
    if (what === 'status' && method === 'GET') return json(res, 200, await gatewayStatus(p));
    if (what === 'search' && method === 'GET') return json(res, 200, { results: await searchConnectors(p, url.searchParams.get('q') ?? '') });
    if (what === 'add' && method === 'POST') {
      const body = await readBody(req);
      const output = await addConnector(p, String(body.input ?? ''), typeof body.name === 'string' && body.name ? { name: body.name } : {});
      forgetPersonServers(p.id);
      return json(res, 200, { ok: true, output: output.trim().slice(-2000), connectors: await listConnectors(p) });
    }
    if (what === 'remove' && method === 'POST') {
      const body = await readBody(req);
      await removeConnector(p, String(body.name ?? ''));
      // Its sealed sign-in goes with it (connseal.ts).
      dropSeal(p.id, String(body.name ?? ''));
      forgetPersonServers(p.id);
      return json(res, 200, { ok: true, connectors: await listConnectors(p) });
    }
    if (what === 'keys' && !arg && method === 'GET') return json(res, 200, await keyNames(p));
    if (what === 'keys' && !arg && method === 'POST') {
      const body = await readBody(req, 128 * 1024);
      await setKey(p, String(body.name ?? ''), typeof body.value === 'string' ? body.value : '');
      forgetPersonServers(p.id);
      return json(res, 200, { ok: true, ...(await keyNames(p)) });
    }
    if (what === 'keys' && arg && method === 'DELETE') {
      await deleteKey(p, decodeURIComponent(arg));
      return json(res, 200, { ok: true, ...(await keyNames(p)) });
    }
    if (what === 'login' && method === 'POST') {
      const body = await readBody(req);
      const name = String(body.name ?? '');
      const r = signinRedirect(req, p.id, name, body.redirect);
      if ('error' in r) return json(res, 400, r);
      noteWebReturn(req, p.id, name, false);
      const started = await loginStart(p, name, r.redirect, signinClientId(r, p.id, name));
      const url = openAddress(r, started.url);
      if (typeof url !== 'string') return json(res, 503, url);
      return json(res, 200, { ...started, url, ...(r.loopback ? { loopback: true } : {}) });
    }
  } catch (e) {
    return fail(res, e);
  }
  return false;
}

/**
 * GET /oauth/cb/<person>/<connector>?code&state: the browser back from a connector's sign-in. Only the signed-in
 * person's own (the identity of the request, not the path, decides). Hands the full address to their kit and sends
 * the browser back to the app: /?connectorLogin=<name>&ok=1, or &error=<message>. Finished in the server browser
 * (which the app refuses): a page that says how it went (signinResultPage).
 */
export async function oauthCallback(ctx: Ctx, req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
  if (!url.pathname.startsWith('/oauth/cb/')) return false;
  const host = requestHost(req).toLowerCase();
  const cb = publicHosts().includes(host) && req.method === 'GET' ? gatewayCallback(host, url.pathname, url.search) : null;
  let p = me(ctx);
  // Finished in the server browser: the request comes from this machine, and serve names the node's owner, not the
  // person. It counts for the person only as the answer to a sign-in Taskdesk started for them (takeSignin).
  if (cb && (!p || cb.person !== p.id) && fromThisMachine(req) && takeSignin(cb.url, cb.person, cb.connector)) p = getPerson(cb.person) ?? null;
  if (!p || !cb || cb.person !== p.id) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end('This sign-in is not yours or has expired. Start it again in Taskdesk.');
    return true;
  }
  const r = await loginFinish(p, cb.connector, cb.url);
  forgetPersonServers(p.id);
  // The Logins page and badge see the new state at once (no notice: the person just did it).
  void refreshLogins(p, { notify: false }).catch(() => {});
  const back = new URLSearchParams({ connectorLogin: cb.connector, ...(r.ok ? { ok: '1' } : { error: (r.error ?? 'The sign-in did not finish.').slice(0, 200) }) });
  // Started in the iPhone app: back into the app (its in-app browser waits for this address), else the web app.
  const app = takeAppLogin(p.id, cb.connector);
  // Finished in the server browser: the web app refuses that browser (identity.ts localRefused), so a redirect to it
  // would end on "Forbidden" and the agent could not tell whether the sign-in worked. Say it on this page instead.
  if (!app && localRefused(req)) {
    res.writeHead(r.ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
    res.end(signinResultPage(cb.connector, r.ok, r.error));
    return true;
  }
  const to = app ? `${APP_RETURN}?${back}` : `/?${back}`;
  // no-referrer: the address with the code never travels on to the app's page.
  res.writeHead(302, { location: to, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  res.end();
  return true;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The answer to a connector sign-in finished in the server browser: a plain page that says how it went (its title
 *  too, so an agent reading the tab sees it), instead of the web app that browser cannot open. */
export function signinResultPage(connector: string, ok: boolean, error?: string): string {
  const name = escapeHtml(connector);
  const title = ok ? `Signed in to ${name}` : `Sign-in to ${name} failed`;
  const detail = ok
    ? 'The connector is signed in. You can close this page and go back to Taskdesk. Sessions that start from now on have its tools.'
    : escapeHtml((error ?? 'The sign-in did not finish.').slice(0, 200)) + ' Start the sign-in again in Taskdesk.';
  return `<!doctype html><meta charset="utf-8"><title>${title}</title>
<body style="font:14px -apple-system,sans-serif;margin:2rem"><h1 style="font-size:18px">${title}</h1><p>${detail}</p></body>`;
}

/** GET /oauth/google/<connector>[/status]?t=: a Google account's sign-in run by the server (googlesignin.ts). Same
 *  identity check as oauthCallback: the signed-in person on a public name; the ticket must be theirs. */
export async function googleSignin(ctx: Ctx, req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
  const p = me(ctx);
  const host = requestHost(req).toLowerCase();
  if (!p || !publicHosts().includes(host) || req.method !== 'GET') {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end('This sign-in is not yours or has expired. Start it again in Taskdesk.');
    return true;
  }
  googleRoute(p, res, url);
  return true;
}

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (url.pathname === OPENROUTER_CALLBACK) return openRouterCallback(ctx, req, res, url);
    if (parts[0] === 'oauth' && parts[1] === 'cb') return oauthCallback(ctx, req, res, url);
    if (parts[0] === 'oauth' && parts[1] === 'google') return googleSignin(ctx, req, res, url);
    // GET /api/connectors/prompt?id=<catalog id>&failed=<why>: the brief of the task that connects one service of the
    // catalog (web/connectorCatalog.ts). The phone apps' Connect a service starts a task with it (POST /api/tasks), the
    // same brief the web's Connect uses. Read only: it holds nothing of the person.
    if (parts[1] === 'connectors' && parts[2] === 'prompt' && parts.length === 3 && method === 'GET') {
      const e = CATALOG.find((x) => x.id === url.searchParams.get('id'));
      if (!e) return json(res, 404, { error: 'No such service.' });
      const failed = url.searchParams.get('failed')?.slice(0, 500) || undefined;
      return json(res, 200, { prompt: connectPrompt(e, { shared: isMultiplayer(), failed }) });
    }
    if (parts[1] === 'connectors') {
      const p = me(ctx);
      if (isMultiplayer()) {
        if (!p) return json(res, 403, { error: 'Forbidden' });
        // Adding, removing, keys, sign-ins and folder rules are the person's (removing drops a connector's level and
        // sealed sign-in): an agent reads here and works with `taskdesk` in its own shell.
        if (method !== 'GET' && byAgent(ctx)) return json(res, 403, { error: 'Only the person changes connectors, keys and folder rules here, in Settings › Connectors.' });
        if (parts.length > 2) return kitRoutes(p, req, res, url, parts, method);
        // The person's folder rules; servers = their registered connectors.
        const servers = async () =>
          (await listConnectors(p, false).catch(() => [])).filter((c) => c.state === 'registered').map((c) => ({ name: c.name, local: c.kind === 'local' }));
        if (method === 'GET') return json(res, 200, { ...personRules(p.id), servers: await servers() });
        if (method === 'POST') {
          const body = await readBody(req);
          return json(res, 200, { ...savePersonRules(p.id, body), servers: await servers() });
        }
        return false;
      }
      // Connectors per folder: which MCP servers the sessions in a folder get.
      const servers = DEMO ? DEMO_SERVERS : userServers();
      if (method === 'GET') return json(res, 200, { ...getSettings().mcp, servers });
      if (method === 'POST') {
        const body = await readBody(req);
        return json(res, 200, { ...saveSettings({ mcp: cleanMcp(body) }).mcp, servers });
      }
    }
    if (parts[1] === 'oauth-callback' && method === 'POST') {
      // The person pastes the address their browser ended on; an agent on this machine opens its own.
      if (byAgent(ctx)) return json(res, 403, { error: 'Only the person finishes a sign-in here.' });
      const body = await readBody(req);
      return json(res, 200, await finishCallback(String(body.url ?? ''), { person: ctx.person }));
    }
    return false;
  });
}
