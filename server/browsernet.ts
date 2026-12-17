// Where the server browser appears to be: an optional proxy for its traffic (a VPN exit, e.g. a WireGuard exit through
// wireproxy) and a matching time zone and language. Only the browser: the service, the agents and deploys keep the
// server's own connection. Loopback, the tailnet and .local stay direct (local dev servers, the person's machines).
//   TASKDESK_BROWSER_PROXY=socks5://127.0.0.1:25344   (socks5:// or http://, host:port)
//   TASKDESK_BROWSER_TZ=America/New_York              (IANA zone; set it with the proxy, a zone that does not match
//                                                      the IP is itself a bot signal)
//   TASKDESK_BROWSER_LANG=en-US
//   TASKDESK_BROWSER_PROXY_SITES=openai.com,ipinfo.io (optional: only these sites and their subdomains use the proxy,
//                                                      all others go direct and keep the server's speed)
//   TASKDESK_BROWSER_PROXY_ROUTES=socks5://127.0.0.1:25344=openai.com,ipinfo.io;socks5://127.0.0.1:25346=example.fr
//                                                     (optional: exceptions, each a proxy and its sites; every other
//                                                      site uses TASKDESK_BROWSER_PROXY, e.g. a German exit by default
//                                                      and a US exit for a few US services. Wins over _PROXY_SITES.)
//   TASKDESK_BROWSER_EXITS=careful=http://127.0.0.1:25346;us=socks5://127.0.0.1:25344
//                                                     (optional: named exits that sites can be moved to at run time,
//                                                      `<data>/browser/site-routes.json`, POST /api/browser/routes).
//                                                      "careful" is the careful mode: a residential IP for sites with
//                                                      hard bot checks, and agents act slower there (careful.ts).
// Chrome reaches all of them through one local proxy (browserproxy.ts, run by the browser host): its flags never
// change, so moving a site to another exit needs no Chrome restart.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { siteHost } from './browserproxy.ts';

// A proxy may carry a login (`user:pass@`): the home IP set up in the app (homeip.ts). Only the local proxy
// (browserproxy.ts) can use one; a PAC script cannot, so those routes stay out of it.
const PROXY = /^(socks5|socks5h|http|https):\/\/([A-Za-z0-9._~%-]+:[A-Za-z0-9._~%-]+@)?[A-Za-z0-9.-]+:\d{1,5}$/;
const noLogin = (p: string | null): p is string => !!p && !p.includes('@');
const ZONE = /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){1,2}$|^UTC$/;
const LANG = /^[a-z]{2,3}(-[A-Z]{2})?$/;

/** Loopback, the tailnet and .local never take an exit (Chrome connects to them itself). */
const BYPASS = '--proxy-bypass-list=<-loopback>;localhost;127.0.0.1;[::1];*.ts.net;100.64.0.0/10;*.local';

let localPort: number | null = null;
/** The local proxy's port (browserproxy.ts, in the browser host or this service); null: none runs. */
export function setLocalProxyPort(port: number | null) {
  localPort = port;
}
export function localProxyPort(): number | null {
  return localPort;
}

/**
 * The local proxy's settings (browserproxy.ts): the default exit, the environment's routes, the named exits and the
 * run-time routes file. Null when the browser takes no exit at all (no proxy, no routes, no exits): then Chrome
 * connects directly and no local proxy runs.
 */
export function proxyConfig(env: NodeJS.ProcessEnv = process.env): { fallback: string | null; routes: ProxyRoute[]; exits: Record<string, string>; routesFile: string } | null {
  const proxy = proxyOf(env);
  const exits = browserExits(env);
  const sites = proxySites(env);
  let routes = proxyRoutes(env);
  let fallback = proxy;
  // Only the listed sites use the proxy (TASKDESK_BROWSER_PROXY_SITES), everything else direct.
  if (!routes.length && proxy && sites.length) {
    routes = [{ proxy, sites }];
    fallback = null;
  }
  if (!fallback && !routes.length && !Object.keys(exits).length) return null;
  return { fallback, routes, exits, routesFile: siteRoutesFile(env) };
}

/**
 * Chrome flags for the browser's network and language (empty when nothing is set or a value is not valid). With the
 * local proxy (`port`) Chrome has one fixed proxy and the proxy picks the exit per site, so a route change needs no
 * restart; without it (it could not start) the routes go into a PAC script fixed at launch, as before.
 */
export function browserNetworkArgs(env: NodeJS.ProcessEnv = process.env, siteRoutes: SiteRoutes = loadSiteRoutes(env), port: number | null = localPort): string[] {
  const out: string[] = [];
  const proxy = proxyOf(env);
  const sites = proxySites(env);
  const routes = allRoutes(env, siteRoutes);
  if (port && proxyConfig(env)) {
    out.push(`--proxy-server=http://127.0.0.1:${port}`, BYPASS);
  } else if (routes.some((r) => noLogin(r.proxy))) {
    // A default exit (or direct) plus per-site exceptions, picked per host by a PAC script.
    const pac = routedPac(noLogin(proxy) ? proxy : null, routes.filter((r) => noLogin(r.proxy)));
    out.push(`--proxy-pac-url=data:application/x-ns-proxy-autoconfig;base64,${Buffer.from(pac).toString('base64')}`);
  } else if (noLogin(proxy) && sites.length) {
    // Only the listed sites: a PAC script picks the proxy per host (tested 2026-11-21 with Chrome 158).
    out.push(`--proxy-pac-url=data:application/x-ns-proxy-autoconfig;base64,${Buffer.from(proxyPac(proxy, sites)).toString('base64')}`);
  } else if (noLogin(proxy)) {
    // Chrome resolves host names through a SOCKS5 proxy itself: DNS goes the proxy's way too.
    out.push(`--proxy-server=${proxy.replace(/^socks5h:/, 'socks5:')}`);
    out.push(BYPASS);
  }
  const lang = env.TASKDESK_BROWSER_LANG?.trim();
  if (lang && LANG.test(lang)) out.push(`--lang=${lang}`, `--accept-lang=${lang},${lang.split('-')[0]}`);
  return out;
}

/** The browser's time zone (TZ for Chrome), or null to keep the server's. */
export function browserTimeZone(env: NodeJS.ProcessEnv = process.env): string | null {
  const tz = env.TASKDESK_BROWSER_TZ?.trim();
  return tz && ZONE.test(tz) ? tz : null;
}

/** The sites that use the proxy (lower case, valid host names only); empty means every site. */
export function proxySites(env: NodeJS.ProcessEnv = process.env): string[] {
  const list = (env.TASKDESK_BROWSER_PROXY_SITES ?? '').split(/[\s,]+/).map((x) => x.trim().toLowerCase().replace(/^\*?\./, ''));
  return [...new Set(list.map(siteHost).filter((x): x is string => !!x))];
}

/** A PAC script: the listed sites and their subdomains go through the proxy, everything else direct. */
export function proxyPac(proxy: string, sites: string[]): string {
  const m = /^(\w+):\/\/(.+)$/.exec(proxy);
  const target = m && m[1].startsWith('socks') ? `SOCKS5 ${m[2]}` : `PROXY ${m?.[2] ?? ''}`;
  return [
    'function FindProxyForURL(url, host) {',
    `  var sites = ${JSON.stringify(sites)};`,
    '  host = host.toLowerCase();',
    '  for (var i = 0; i < sites.length; i++) {',
    `    if (host === sites[i] || dnsDomainIs(host, "." + sites[i])) return ${JSON.stringify(target)};`,
    '  }',
    '  return "DIRECT";',
    '}',
  ].join('\n');
}

export type ProxyRoute = { proxy: string; sites: string[] };

/** The exceptions: proxy=site,site;proxy=site (invalid proxies or sites are left out). */
export function proxyRoutes(env: NodeJS.ProcessEnv = process.env): ProxyRoute[] {
  const out: ProxyRoute[] = [];
  for (const part of (env.TASKDESK_BROWSER_PROXY_ROUTES ?? '').split(';')) {
    const i = part.lastIndexOf('=');
    if (i < 0) continue;
    const proxy = part.slice(0, i).trim();
    const sites = proxySites({ TASKDESK_BROWSER_PROXY_SITES: part.slice(i + 1) });
    if (PROXY.test(proxy) && sites.length) out.push({ proxy, sites });
  }
  return out;
}

/** The named exits sites can be moved to (TASKDESK_BROWSER_EXITS=name=proxy;name=proxy), invalid ones left out. */
export function browserExits(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (env.TASKDESK_BROWSER_EXITS ?? '').split(/[;,]/)) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const name = part.slice(0, i).trim().toLowerCase();
    const proxy = part.slice(i + 1).trim();
    if (/^[a-z][a-z0-9-]{0,30}$/.test(name) && PROXY.test(proxy)) out[name] = proxy;
  }
  // The home IP set up in the app is the careful exit, unless the server's own settings name one (Taskdesk Cloud does).
  if (!out.careful) {
    const up = loadHomeIp(env).upstream;
    if (up && PROXY.test(up)) out.careful = up;
  }
  return out;
}

/**
 * The home IP's settings, `<data>/browser/home-ip.json` (service only, 600): its proxy with the login when it was set
 * up in the app (homeip.ts), whether every site goes through it (`always`), the recommended sites an admin turned off
 * (`off`) and which version of the recommended list was put on it (`seeded`). Read only for the service's own
 * environment or one that names its data folder (tests), never a home folder's by accident.
 */
export type HomeIpFile = { upstream?: string; always?: boolean; off?: string[]; seeded?: number; setAt?: string; setBy?: string; /** sites tried through the home IP from a blocked-site card, until when (siteblock.ts) */ trials?: Record<string, number>; /** the exit a trial's site had before it (a named exit such as a VPN), which it goes back to when the trial ends */ trialFrom?: Record<string, string> };

export function homeIpFile(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(env.TASKDESK_DATA ?? path.join(os.homedir(), '.taskdesk'), 'browser', 'home-ip.json');
}

let homeIpCache: { file: string; mtime: number; value: HomeIpFile } | null = null;

export function loadHomeIp(env: NodeJS.ProcessEnv = process.env): HomeIpFile {
  if (env !== process.env && !env.TASKDESK_DATA) return {};
  const file = homeIpFile(env);
  try {
    const mtime = fs.statSync(file).mtimeMs;
    if (homeIpCache && homeIpCache.file === file && homeIpCache.mtime === mtime) return homeIpCache.value;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as HomeIpFile;
    const value: HomeIpFile = {
      upstream: typeof raw.upstream === 'string' && PROXY.test(raw.upstream) ? raw.upstream : undefined,
      always: raw.always === true,
      off: Array.isArray(raw.off) ? raw.off.map((x) => normalSite(String(x))).filter((x): x is string => !!x) : [],
      seeded: Number(raw.seeded) || 0,
      setAt: typeof raw.setAt === 'string' ? raw.setAt : undefined,
      setBy: typeof raw.setBy === 'string' ? raw.setBy : undefined,
      trials: raw.trials && typeof raw.trials === 'object' ? Object.fromEntries(Object.entries(raw.trials as Record<string, unknown>).filter(([k, v]) => normalSite(k) === k && typeof v === 'number')) as Record<string, number> : {},
      trialFrom: raw.trialFrom && typeof raw.trialFrom === 'object' ? Object.fromEntries(Object.entries(raw.trialFrom as Record<string, unknown>).filter(([k, v]) => normalSite(k) === k && typeof v === 'string' && /^[a-z][a-z0-9-]{0,30}$/.test(v))) as Record<string, string> : {},
    };
    homeIpCache = { file, mtime, value };
    return value;
  } catch {
    return {};
  }
}

export function saveHomeIp(value: HomeIpFile, env: NodeJS.ProcessEnv = process.env) {
  const file = homeIpFile(env);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const clean = Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined));
  fs.writeFileSync(file + '.tmp', JSON.stringify(clean, null, 2), { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
  homeIpCache = null;
}

/** Sites moved to a named exit at run time: site → exit name. */
export type SiteRoutes = Record<string, string>;

/** Where the run-time site routes live. */
export function siteRoutesFile(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(env.TASKDESK_DATA ?? path.join(os.homedir(), '.taskdesk'), 'browser', 'site-routes.json');
}

/** The run-time site routes (valid sites only; an exit that is not configured is kept, it simply has no effect). */
export function loadSiteRoutes(env: NodeJS.ProcessEnv = process.env): SiteRoutes {
  try {
    const raw = JSON.parse(fs.readFileSync(siteRoutesFile(env), 'utf8')) as Record<string, unknown>;
    const out: SiteRoutes = {};
    for (const [k, v] of Object.entries(raw)) {
      const site = normalSite(k);
      if (site && typeof v === 'string' && v) out[site] = v.toLowerCase();
    }
    return out;
  } catch {
    return {};
  }
}

/** Moves a site to a named exit (null: back to the default) and saves the file. Returns the new routes. */
export function saveSiteRoute(site: string, exit: string | null, env: NodeJS.ProcessEnv = process.env): SiteRoutes {
  const s = normalSite(site);
  if (!s) throw new Error(`Not a site: ${site}`);
  if (exit !== null && !browserExits(env)[exit]) throw new Error(`No exit named "${exit}" on this server (exits: ${Object.keys(browserExits(env)).join(', ') || 'none'}).`);
  const routes = loadSiteRoutes(env);
  if (exit === null) delete routes[s];
  else routes[s] = exit;
  const file = siteRoutesFile(env);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file + '.tmp', JSON.stringify(routes, null, 2), { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
  return routes;
}

/** A host name or URL as a site (lower case, no scheme, path, port or leading www./dot), or null. */
export function normalSite(input: string): string | null {
  let h = String(input ?? '').trim().toLowerCase();
  if (!h) return null;
  try {
    if (/^[a-z]+:\/\//.test(h)) h = new URL(h).hostname;
  } catch {
    return null;
  }
  return siteHost(h.replace(/[/:?#].*$/, '').replace(/^\*?\./, '').replace(/^www\./, ''));
}

/** The routes from the environment plus the run-time site routes, one route per proxy. */
export function allRoutes(env: NodeJS.ProcessEnv = process.env, siteRoutes: SiteRoutes = {}): ProxyRoute[] {
  const exits = browserExits(env);
  const byProxy = new Map<string, string[]>();
  for (const r of proxyRoutes(env)) byProxy.set(r.proxy, [...(byProxy.get(r.proxy) ?? []), ...r.sites]);
  for (const [site, exit] of Object.entries(siteRoutes)) {
    const proxy = exits[exit];
    if (proxy) byProxy.set(proxy, [...(byProxy.get(proxy) ?? []), site]);
  }
  // A site moved at run time wins over the same site in the environment's routes.
  const moved = new Set(Object.keys(siteRoutes).filter((s) => exits[siteRoutes[s]]));
  const out: ProxyRoute[] = [];
  for (const [proxy, sites] of byProxy) {
    const own = new Set(Object.keys(siteRoutes).filter((s) => exits[siteRoutes[s]] === proxy));
    const list = [...new Set(sites.filter((s) => own.has(s) || !moved.has(s)))];
    if (list.length) out.push({ proxy, sites: list });
  }
  return out;
}

/** The careful sites: those whose exit is the "careful" one (env routes through the same proxy count too). */
export function carefulSites(env: NodeJS.ProcessEnv = process.env, siteRoutes: SiteRoutes = loadSiteRoutes(env)): string[] {
  const proxy = browserExits(env).careful;
  if (!proxy) return [];
  return allRoutes(env, siteRoutes).find((r) => r.proxy === proxy)?.sites ?? [];
}

/** The site of `sites` a URL belongs to (the host or a parent domain), or null. */
export function siteOfUrl(url: string, sites: string[]): string | null {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  for (const s of sites) if (host === s || host.endsWith('.' + s)) return s;
  return null;
}

/** The PAC target for a proxy URL. */
function pacTarget(proxy: string): string {
  const m = /^(\w+):\/\/(.+)$/.exec(proxy);
  return m && m[1].startsWith('socks') ? `SOCKS5 ${m[2]}` : `PROXY ${m?.[2] ?? ''}`;
}

/** A PAC script with exceptions: the listed sites use their proxy, local addresses stay direct, the rest the default. */
export function routedPac(fallback: string | null, routes: ProxyRoute[]): string {
  const table = routes.map((r) => ({ t: pacTarget(r.proxy), s: r.sites }));
  return [
    'function FindProxyForURL(url, host) {',
    '  host = host.toLowerCase();',
    '  if (host === "localhost" || dnsDomainIs(host, ".ts.net") || dnsDomainIs(host, ".local") || /^(127\\.|10\\.|192\\.168\\.|100\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\.)/.test(host) || host === "[::1]") return "DIRECT";',
    `  var routes = ${JSON.stringify(table)};`,
    '  for (var r = 0; r < routes.length; r++) {',
    '    for (var i = 0; i < routes[r].s.length; i++) {',
    '      var site = routes[r].s[i];',
    '      if (host === site || dnsDomainIs(host, "." + site)) return routes[r].t;',
    '    }',
    '  }',
    `  return ${JSON.stringify(fallback ? pacTarget(fallback) : 'DIRECT')};`,
    '}',
  ].join('\n');
}

/** The proxy, when one is set and valid. */
function proxyOf(env: NodeJS.ProcessEnv): string | null {
  // "Every site through the home IP": the careful exit is the default for every site.
  if (loadHomeIp(env).always) {
    const careful = browserExits(env).careful;
    if (careful) return careful;
  }
  const proxy = env.TASKDESK_BROWSER_PROXY?.trim();
  return proxy && PROXY.test(proxy) ? proxy : null;
}

/**
 * With a proxy, a route or a named exit (a site can move to one at any time, without a Chrome restart), WebRTC must
 * not use UDP outside it: else a STUN request shows the server's real IP next to the proxy's (also with
 * TASKDESK_BROWSER_PROXY_SITES: tested, no candidates on listed or direct sites). The live view's video needs such
 * UDP too: it then stays on pictures. Chrome 158 ignores the old --force-webrtc-ip-handling-policy flag, so this sets
 * the profile preference webrtc.ip_handling_policy before Chrome starts (tested 2026-11-21: no ICE candidates with it,
 * the real IPv4 and IPv6 without). When the browser takes no exit at all it removes the value again. Returns true
 * when the file changed.
 */
export function applyWebRtcPolicy(profileDir: string, env: NodeJS.ProcessEnv = process.env): boolean {
  // Any exit at all (also only the careful one for some sites): a STUN request must not show the server's own IP.
  const want = proxyConfig(env) ? 'disable_non_proxied_udp' : null;
  const file = path.join(profileDir, 'Default', 'Preferences');
  let prefs: Record<string, unknown> = {};
  try {
    prefs = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch {
    if (!want) return false;
  }
  const webrtc = (prefs.webrtc && typeof prefs.webrtc === 'object' ? prefs.webrtc : {}) as Record<string, unknown>;
  if ((webrtc.ip_handling_policy ?? null) === want) return false;
  if (want) webrtc.ip_handling_policy = want;
  else delete webrtc.ip_handling_policy;
  prefs.webrtc = webrtc;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(prefs), { mode: 0o600 });
  return true;
}
