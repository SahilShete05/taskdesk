// Who sent a request. Single-user Taskdesk (no people.json): always the local person. Multiplayer: the person whose
// Tailscale login `tailscale serve` put into the Tailscale-User-Login header, else nobody ('forbidden').
// Server mode, single-user or not: a request through serve that started on this machine itself is nobody too
// (localRefused): serve names the node's owner for those, which would let any local Unix user act as that person.
//
// Only `tailscale serve` may set that header, so it is trusted only on requests that came in over the unix socket
// that serve forwards to (0600, owned by the service user: other local users cannot connect and forge it). On any
// other listener (a 127.0.0.1 TCP port is open to every local user) a multiplayer request is refused.
// serve drops client-sent Tailscale-* headers, but it passes `Tailscale_User_Login` (underscore) through; Node keeps
// that as its own header name, and it is never read here. Never map `_` to `-`.
import type http from 'node:http';
import os from 'node:os';
import type { Ctx } from './ctx.ts';
import { LOCAL_AGENT, LOCAL_CTX } from './ctx.ts';
import { type Caller, type Rules, callerOf, agentPeer } from './localcaller.ts';
import { isServer } from './mode.ts';
import { isMultiplayer, personByLogin } from './people.ts';

export const LOGIN_HEADER = 'tailscale-user-login';

/** True when the request reached a server that listens on a unix socket (the one `tailscale serve` forwards to). */
export function viaUnixSocket(req: http.IncomingMessage): boolean {
  const server = (req.socket as { server?: { address?: () => unknown } } | undefined)?.server;
  return typeof server?.address?.() === 'string';
}

/** The value of exactly one Tailscale-User-Login header, or null (missing, sent twice, or empty). */
function loginHeader(req: http.IncomingMessage): string | null {
  let value: string | null = null;
  let count = 0;
  const raw = req.rawHeaders;
  for (let i = 0; i + 1 < raw.length; i += 2) {
    if (raw[i].toLowerCase() !== LOGIN_HEADER) continue;
    count++;
    value = raw[i + 1];
  }
  if (count !== 1 || !value) return null;
  return value.trim() || null;
}

/**
 * Server mode: a request on serve's socket that started on this machine itself acts as nobody. `tailscale serve`
 * names the node's owner as the Tailscale login of such a request, so without this every local Unix user (a service
 * user, a container, an npm postinstall, another person's agents) would be that person, often the admin. The
 * service's own scripts use TASKDESK_ADMIN_SOCKET (0600) instead, agents their task's /mcp token on 127.0.0.1.
 * `allowLocal`: only for /oauth/cb/ (a connector sign-in finished in the server browser; the sign-in's state,
 * checked by the person's kit, is the credential there). The Mac (TASKDESK_MODE unset) is unchanged.
 */
export function localRefused(req: http.IncomingMessage): boolean {
  return isServer() && viaUnixSocket(req) && fromThisMachine(req);
}

export function resolveCtx(req: http.IncomingMessage, opts: { allowLocal?: boolean } = {}): Ctx | 'forbidden' {
  if (!opts.allowLocal && localRefused(req)) return 'forbidden';
  if (!isMultiplayer()) return LOCAL_CTX;
  if (!viaUnixSocket(req)) return 'forbidden';
  const login = loginHeader(req);
  if (!login) return 'forbidden';
  const person = personByLogin(login);
  if (!person) return 'forbidden';
  return { person: person.id, actor: { kind: 'person', person: person.id } };
}

/**
 * Did this request come over Tailscale (a real tailnet, not the Taskdesk network)? `tailscale serve` named a login on
 * serve's socket that is not a Taskdesk network login (`<id>@taskdesk.invalid`, mesh.ts). For the banner of the release
 * before Tailscale goes (TAS-298, GET /api/me `tailscale`); remove with the Tailscale code.
 */
export function viaTailscale(req: http.IncomingMessage): boolean {
  if (!viaUnixSocket(req)) return false;
  const login = loginHeader(req);
  return !!login && !login.toLowerCase().endsWith('@taskdesk.invalid');
}

/** The host the browser used: over the unix socket Host is always `localhost`, so the real one is X-Forwarded-Host
 * (set by `tailscale serve`). On a TCP listener it is the Host header; X-Forwarded-Host is ignored there. */
export function forwardedHost(req: http.IncomingMessage): string | undefined {
  if (viaUnixSocket(req)) {
    const xfh = req.headers['x-forwarded-host'];
    const v = Array.isArray(xfh) ? xfh[0] : xfh;
    return v?.split(',')[0].trim() || undefined;
  }
  return req.headers.host;
}

/**
 * Did a request start on this machine itself? `tailscale serve` names the node's owner as the login for a request
 * that comes from this node, so on a shared server any local user (every person's agents) would count as that person.
 * serve puts the client's address last into X-Forwarded-For; a request without one, or from one of this machine's own
 * addresses, is treated as local, and so is one whose connection an agent opened. Only for the person-only routes that
 * must never come from an agent.
 */
export function fromThisMachine(req: http.IncomingMessage, addrs = localAddrs()): boolean {
  if (!viaUnixSocket(req)) return false;
  // An agent connected to the socket itself (on a single-user server agents run as the service's own user): it did not
  // come through serve or the Taskdesk network, so its X-Forwarded-For is its own words (localcaller.ts unixCallerOf).
  if (agentPeer(req.socket)) return true;
  const raw = req.headers['x-forwarded-for'];
  // The last entry is the one serve added (a client's own X-Forwarded-For comes before it).
  const list = (Array.isArray(raw) ? raw.join(',') : (raw ?? '')).split(',').map((x) => x.trim()).filter(Boolean);
  const last = list[list.length - 1]?.replace(/^::ffff:/, '');
  if (!last) return true;
  return last === '127.0.0.1' || last === '::1' || addrs.has(last);
}
const localAddrs = () => new Set(Object.values(os.networkInterfaces()).flatMap((l) => (l ?? []).map((i) => i.address.replace(/%.*$/, ''))));

/** Did a TCP request to a local listener come from this machine itself (loopback or one of its addresses)? */
export function tcpFromThisMachine(req: http.IncomingMessage, addrs = localAddrs()): boolean {
  const a = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '').replace(/%.*$/, '');
  return a === '127.0.0.1' || a === '::1' || addrs.has(a);
}

/**
 * Single-user (a computer, a one-person server): the API's 127.0.0.1 port is open to every process of this machine,
 * the agents' own `curl` included. A request there is the person only when its process is the person's own
 * (localcaller.ts: the desktop app, a browser, their own terminal); one started by Taskdesk or carrying a task's
 * TASKDESK_TASK acts as an agent, like the `api` tool (`via` = its task, else LOCAL_AGENT), so every "only the person"
 * rule holds for it too. Multiplayer is unchanged (only the serve socket names a person there), unix sockets too
 * (serve, the admin socket). TASKDESK_LOCAL_CALLERS=off: the old rule, for an emergency. docs/local-callers.md.
 */
export function checksLocalCaller(req: http.IncomingMessage, env = process.env): boolean {
  return !isMultiplayer() && !viaUnixSocket(req) && env.TASKDESK_LOCAL_CALLERS !== 'off';
}

/** The Ctx of a caller: the person (and this service itself) are LOCAL_CTX, an agent the `api` tool's single-user Ctx. */
export const ctxOfCaller = (c: Caller): Ctx => (c.kind === 'agent' ? { ...LOCAL_CTX, via: c.task ?? LOCAL_AGENT } : LOCAL_CTX);

const logged = new WeakSet<object>();
/** `ctx` (resolveCtx's answer) made exact for a local caller. */
export async function withLocalCaller(req: http.IncomingMessage, ctx: Ctx, rules: () => Rules, o: { trustRoot?: boolean } = {}): Promise<Ctx> {
  if (ctx !== LOCAL_CTX || !checksLocalCaller(req)) return ctx;
  const c = await callerOf(req.socket, rules, o);
  if (c.kind === 'agent' && (c.failed || !logged.has(req.socket))) {
    logged.add(req.socket);
    console.log(`[callers] a local call from pid ${c.pid ?? '?'} acts as an agent${c.task ? ` (task ${c.task})` : ''}: ${c.why}`);
  }
  return ctxOfCaller(c);
}
