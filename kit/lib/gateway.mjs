// Connector gateway: one place (the server) owns every connector and its logins; Claude Code anywhere reaches them
// as plain HTTP MCP servers at <gateway>/u/<person>/mcp/<name> with that person's bearer key (TASKDESK_KIT_GATEWAY_TOKEN).
// One Linux user per person (td-<person>, docs/server.md): a gateway per user (systemd taskdesk-gateway@td-<person>),
// serving only that person, from the user's own ~/.config/taskdesk (gateway.json names the person and the port).
// That folder holds connectors.json, secrets.json (keys and the bearer key), gateway-logins.json
// (OAuth logins), google/ (Google logins); a person's key opens only that person's connectors.
// - Local (stdio) connectors run here, one shared process each (`taskdesk run <name>`, keys from this user's store).
//   Every client's initialize is answered from the one upstream initialize; request ids are mapped per client.
// - HTTP connectors with a key (Linear, GitHub) are passed through with their headers filled in here.
// - HTTP connectors with an OAuth login are passed through with this server's login (gateway-logins.json, 600).
//   Only the gateway refreshes those tokens, so no other machine ever holds a refresh token that could go stale.
// It listens on 127.0.0.1 and the Tailscale address only, never on a public interface (on the Taskdesk network the
// computer reaches it through Taskdesk, server/gatewayroute.ts). Zero dependencies.
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { Readable } from 'node:stream'
import { GATEWAY_TOKEN, asksFirst, offForAgents, secretsOf } from './connectors.mjs'
import { BIN, CONFIG_DIR, NODE, fill, readJson, writeJson } from './util.mjs'
import { dropGrantFiles, grantDir, grantEnv, grantOf, isLoopback, readCache, readOnlyTool, writeCache } from './protected.mjs'
import { signinState } from './signin.mjs'
import { defOf, exportCred } from './credseal.mjs'
import { getSecret } from './secrets.mjs'
import { APP_TOKEN_KEY, appTokenAt } from './github.mjs'

export const DEFAULT_PORT = 7391
export const TOKEN_NAME = GATEWAY_TOKEN
/** One Linux user per person: { person, port } of this user's gateway (written by export-to). */
export const GATEWAY_FILE = path.join(CONFIG_DIR, 'gateway.json')
export const gatewayConfig = () => readJson(GATEWAY_FILE, null)
/** The person this Linux user is (gateway.json), else null (no gateway set up for this user). */
export const ownPerson = () => (validPerson(gatewayConfig()?.person) ? gatewayConfig().person : null)
export const validPort = p => Number.isInteger(p) && p >= 1024 && p <= 65535
/** TASKDESK_KIT_GATEWAY_PORT from gateway.env (what the template unit reads), so the CLI sees the same port. */
export function envFilePort(file = path.join(CONFIG_DIR, 'gateway.env')) {
  try {
    return fs.readFileSync(file, 'utf8').match(/^\s*TASKDESK_KIT_GATEWAY_PORT\s*=\s*"?(\d+)"?\s*$/m)?.[1]
  } catch {
    return undefined
  }
}
/** The port: --port, else TASKDESK_KIT_GATEWAY_PORT (environment, else gateway.env), else gateway.json, else 7391. */
export function gatewayPort({ flag, env = process.env.TASKDESK_KIT_GATEWAY_PORT ?? envFilePort(), config = gatewayConfig() } = {}) {
  for (const [from, v] of [['--port', flag], ['TASKDESK_KIT_GATEWAY_PORT', env], ['gateway.json', config?.port]]) {
    if (v === undefined || v === null || v === '') continue
    const n = Number(v)
    if (!validPort(n)) throw new Error(`${from}: not a port (1024-65535): ${v}`)
    return n
  }
  return DEFAULT_PORT
}
/** The gateway's own login store, in a person's folder (the kit's CONFIG_DIR when TASKDESK_KIT_HOME points there). */
export const LOGINS = path.join(CONFIG_DIR, 'gateway-logins.json')
export const validPerson = p => typeof p === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(p)
const PROTOCOL = '2025-06-18'
const IDLE_MS = 30 * 60_000
const CALL_MS = 15 * 60_000

/** The person's store in this folder, read from the files each time (Taskdesk or an import may change them while the gateway runs). */
export function storeAt(dir, name) {
  if (!validPerson(name) || !fs.existsSync(path.join(dir, 'secrets.json'))) return null
  const logins = path.join(dir, 'gateway-logins.json')
  const own = path.resolve(dir) === path.resolve(CONFIG_DIR)
  return {
    name,
    dir,
    connectors: () => readJson(path.join(dir, 'connectors.json'), { connectors: {} }).connectors ?? {},
    // GITHUB_APP_TOKEN: the person's GitHub App token (lib/github.mjs), read fresh each call.
    // The gateway's own folder goes through getSecret (the person's vault when linked); other folders (tests) read their file.
    secret: n => (n === APP_TOKEN_KEY ? appTokenAt(dir) : own ? getSecret(n) : (readJson(path.join(dir, 'secrets.json'), {})['taskdesk']?.[n] ?? null)),
    logins: () => readJson(logins, {}),
    saveLogin(n, entry) {
      const all = readJson(logins, {})
      all[n] = entry
      writeJson(logins, all)
    },
  }
}

// The store of the folder this process runs for (TASKDESK_KIT_HOME): import and `gateway login` use it.
export const loadLogins = () => readJson(LOGINS, {})
export function saveLogin(name, entry) {
  const all = loadLogins()
  all[name] = entry
  writeJson(LOGINS, all)
}

/** The Tailscale addresses to listen on besides loopback: IPv4 in 100.64/10 only, nothing else. */
export function tailnetAddresses(ifaces = os.networkInterfaces()) {
  const out = []
  for (const list of Object.values(ifaces))
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a.address)) out.push(a.address)
    }
  return out
}

const isOAuth = c => (c.type === 'http' || c.type === 'sse') && !secretsOf(c).length
/**
 * An open server (it answered without a sign-in when it was added: Context7, Exa) goes without one, unless the person
 * signed in anyway, or the server has since asked for a sign-in (`needsLogin`, set by passThrough on a 401).
 */
/** Addresses compared the way Taskdesk does elsewhere (lib/export.mjs, server/mcpproxy.ts): without trailing slashes. */
export const sameUrl = (a, b) => (a ?? '').replace(/\/+$/, '') === (b ?? '').replace(/\/+$/, '')

/**
 * Whether the resource a server's metadata names is that server's own: the connector's address or a parent of it on
 * the same origin (DigitalOcean names https://mcp.digitalocean.com for …/mcp). Any other is not asked for (RFC 9728,
 * 3.3): the connector could name another service's API, get the person's token for it and receive it with every call.
 */
export function ownResource(resource, serverUrl) {
  let r, u
  try {
    r = new URL(resource)
    u = new URL(serverUrl)
  } catch {
    return false
  }
  const base = r.pathname.replace(/\/+$/, '')
  // Only a plain address goes out as the resource, written the way the URL parser reads it (no user, query, fragment,
  // dot segments, tabs or other case): the sign-in server must not read another address in it than the one checked here.
  if (resource !== `${r.origin}${base}` && resource !== `${r.origin}${base}/`) return false
  return r.origin === u.origin && (u.pathname === base || u.pathname.startsWith(`${base}/`))
}
/**
 * The connector's sign-in, only when it was made at the connector's address: a sign-in kept under the name from a
 * connector that had another address is none (its token never goes to, or is renewed for, another server).
 */
export const loginOf = (store, name, c) => {
  const l = store.logins()[name]
  return l && (!l.serverUrl || sameUrl(l.serverUrl, c.url)) ? l : undefined
}
export const isOpen = (c, l) => c.login === 'open' && !c.sealed && !l?.accessToken && !l?.needsLogin
const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(typeof body === 'string' ? body : JSON.stringify(body))
}
/** The bearer key of a request against the person's key, in constant time; compared as bytes, so a key with
 * non-ASCII characters is a plain no (403) instead of a timingSafeEqual length error (500). */
export function sameKey(authorization, want) {
  if (!want) return false
  const a = Buffer.from(String(authorization ?? '').replace(/^Bearer\s+/i, ''))
  const b = Buffer.from(want)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}
const rpcError = (id, message, code = -32000) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })

// ---------- OAuth (logins owned by the gateway) ----------

const meta = new Map()
/**
 * Token and registration endpoints of the server's authorization server (RFC 9728 → RFC 8414, OpenID fallback).
 * Kept for the life of the process, but only when every lookup got an answer: one that got none (no network, a
 * timeout, a body cut off, 408, 429, 5xx, a bot check) is asked again next time. While the resource's own lookup got
 * none (which sign-in server it has is unknown), or nothing was found and a lookup got none, it is an error, never a
 * guess: a code or refresh token would go to that guess. A server that answers every lookup with a definite no gets
 * the default paths.
 */
export async function authServer(serverUrl, f = fetch) {
  if (meta.has(serverUrl)) return meta.get(serverUrl)
  const u = new URL(serverUrl)
  let unsure
  const noAnswer = () => new Error(`no answer from the sign-in server of ${u.origin} (${unsure})`)
  /** The metadata document at this address; null when there is none (or no answer, noted in `unsure`). */
  const lookup = async (url) => {
    let r, text
    try {
      r = await f(url, { signal: AbortSignal.timeout(10_000) })
      if (r.ok) text = await r.text()
    } catch (e) {
      unsure ??= e.message
      return null
    }
    if (r.status >= 500 || r.status === 408 || r.status === 429 || botCheck(r)) unsure ??= `a lookup answered ${r.status}`
    if (!r.ok) return null
    try {
      const j = JSON.parse(text)
      return j && typeof j === 'object' ? j : null
    } catch {
      return null
    }
  }
  let issuer = u.origin
  let scopes
  // The resource the tokens are for: the one the server names (RFC 9728) when it is the server's own (`ownResource`),
  // else its URL. DigitalOcean names https://mcp.digitalocean.com for https://mcp.digitalocean.com/mcp and refuses
  // tokens asked for the URL.
  let resource
  for (const p of [`/.well-known/oauth-protected-resource${u.pathname.replace(/\/$/, '')}`, '/.well-known/oauth-protected-resource']) {
    const j = await lookup(new URL(p, u.origin))
    if (!j) continue
    if (j.authorization_servers?.[0]) issuer = j.authorization_servers[0]
    scopes = j.scopes_supported
    if (typeof j.resource === 'string' && ownResource(j.resource, serverUrl)) resource = j.resource
    break
  }
  if (unsure) throw noAnswer()
  const iu = new URL(issuer)
  const tail = iu.pathname.replace(/\/$/, '')
  for (const p of [`/.well-known/oauth-authorization-server${tail}`, `${tail}/.well-known/oauth-authorization-server`, `/.well-known/openid-configuration${tail}`, `${tail}/.well-known/openid-configuration`]) {
    const j = await lookup(new URL(p, iu.origin))
    if (!j?.token_endpoint) continue
    const m = { ...j, scopes: scopes ?? j.scopes_supported, resource: resource ?? serverUrl }
    if (!unsure) meta.set(serverUrl, m)
    return m
  }
  if (unsure) throw noAnswer()
  // Last resort (older servers): the default paths on the server's origin.
  const m = { token_endpoint: `${u.origin}/token`, authorization_endpoint: `${u.origin}/authorize`, registration_endpoint: `${u.origin}/register`, resource: resource ?? serverUrl }
  meta.set(serverUrl, m)
  return m
}

/** A token endpoint a code, refresh token or client secret may go to: https, or http on this machine only. */
export function safeTokenEndpoint(u) {
  try {
    const x = new URL(u)
    return !x.username && !x.password && (x.protocol === 'https:' || (x.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname)))
  } catch {
    return false
  }
}

async function tokenRequest(endpoint, params, entry, f = fetch) {
  if (!safeTokenEndpoint(endpoint)) throw new Error(`the token endpoint is not an https address (${String(endpoint).slice(0, 100)})`)
  const body = new URLSearchParams({ ...params, client_id: entry.clientId })
  const headers = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }
  if (entry.clientSecret) body.set('client_secret', entry.clientSecret)
  const r = await f(endpoint, { method: 'POST', headers, body, signal: AbortSignal.timeout(20_000) })
  const t = await r.json().catch(() => ({}))
  if (!r.ok || !t.access_token) throw new Error(`token endpoint ${r.status}${t.error ? ` ${t.error}` : ''}`)
  return t
}

/** Keeps the last failure on the login (no token in it), so `gateway status` can show it until a login or renewal works. */
export function noteError(store, name, error, now = Date.now()) {
  try {
    const e = store.logins()[name]
    if (e) store.saveLogin(name, { ...e, error: String(error).slice(0, 300), errorAt: now })
  } catch {}
}

/**
 * The state of a login connector for people: ok, error (the last renewal or call failed: sign in again), expired
 * (the token ran out and cannot renew itself), needs-login (none on the server).
 */
export function loginState(l, now = Date.now()) {
  if (!l?.accessToken) return 'needs-login'
  if (l.error) return 'error'
  if (l.expiresAt && l.expiresAt <= now && !(l.refreshToken && l.clientId)) return 'expired'
  return 'ok'
}

/** The secret of the person's own OAuth app (`--client-id`, its secret in the key store), or undefined when the
 *  connector has none: then the login's own client secret (from a registration) is used. */
function ownClientSecret(c, secret) {
  if (!c?.oauthClient?.id || !c.oauthClient.secret) return undefined
  return fill(c.oauthClient.secret, n => secret(n) ?? '') || ''
}

const refreshing = new Map()
/** A valid access token for this connector, refreshed here when it is (nearly) expired or `force`. */
export function accessToken(store, name, c, { force = false, failedToken = null, f = fetch } = {}) {
  const e = loginOf(store, name, c)
  if (!e?.accessToken) return Promise.reject(new Error(`${name} has no login on the server: taskdesk gateway login ${name} --person ${store.name}`))
  if (!force && (!e.expiresAt || e.expiresAt - Date.now() > 60_000)) return Promise.resolve(e.accessToken)
  if (failedToken && e.accessToken !== failedToken && (!e.expiresAt || e.expiresAt - Date.now() > 60_000)) return Promise.resolve(e.accessToken)
  if (!e.refreshToken || !e.clientId) return Promise.reject(new Error(`${name}: the login expired: taskdesk gateway login ${name} --person ${store.name}`))
  const key = store.refreshKey ? store.refreshKey(name) : `${store.dir}|${name}`
  if (refreshing.has(key)) return refreshing.get(key)
  const p = (async () => {
    try {
      // Read again: another refresh may have just finished.
      const now = loginOf(store, name, c)
      if (!now?.accessToken) throw new Error('the login was removed')
      const stillFresh = !now.expiresAt || now.expiresAt - Date.now() > 60_000
      const renewed = failedToken ? now.accessToken !== failedToken : now.refreshToken !== e.refreshToken || now.accessToken !== e.accessToken
      if (stillFresh && renewed) return now.accessToken
      if (!now.refreshToken || !now.clientId) throw new Error('no refresh token')
      // The token endpoint the sign-in used (pinned at finishLogin): a refresh token never follows changed metadata.
      // Older logins have none and look it up, held to https by tokenRequest.
      // A resource kept by an older sign-in counts only when it is the connector's own (`ownResource`), else its address.
      const at = now.serverUrl ?? c.url
      const m = now.tokenEndpoint ? { token_endpoint: now.tokenEndpoint, resource: now.resource && ownResource(now.resource, at) ? now.resource : at } : await authServer(at, f)
      // An own OAuth app's secret is read from the key store each time (a rotated one counts), never from a copy.
      const own = ownClientSecret(c, store.secret)
      const t = await tokenRequest(m.token_endpoint, { grant_type: 'refresh_token', refresh_token: now.refreshToken, resource: m.resource }, own === undefined ? now : { ...now, clientSecret: own }, f)
      const { error: _e, errorAt: _a, ...clean } = now
      // A copy an older sign-in kept of the own app's secret goes.
      if (own !== undefined) delete clean.clientSecret
      store.saveLogin(name, { ...clean, accessToken: t.access_token, refreshToken: t.refresh_token ?? now.refreshToken, expiresAt: t.expires_in ? Date.now() + t.expires_in * 1000 : undefined, refreshedAt: Date.now() })
      return t.access_token
    } catch (err) {
      noteError(store, name, `the login could not be renewed (${err.message})`)
      throw new Error(`${name}: the login could not be renewed (${err.message}): taskdesk gateway login ${name} --person ${store.name}`)
    } finally {
      refreshing.delete(key)
    }
  })()
  refreshing.set(key, p)
  return p
}

// ---------- Logins: taskdesk gateway login ----------

/** The default redirect: a localhost page (the interactive login listens there or takes the pasted address). */
export const LOCAL_REDIRECT = 'http://localhost:53682/callback'
/** Logins started with --start and not finished yet (PKCE verifier, client, token endpoint), by state; 600, gone after 15 minutes. */
export const PENDING = path.join(CONFIG_DIR, 'gateway-pending.json')
const PENDING_MS = 15 * 60_000

/** A bot check in front of the service (Vercel's firewall, Cloudflare) refused the request: a browser challenge,
 * not an answer of the service itself. Datacenter addresses get these; a retry does not help. */
export function botCheck(r) {
  if (r.ok) return false
  const h = (k) => r.headers?.get?.(k) ?? ''
  return h('x-vercel-mitigated') === 'challenge' || h('cf-mitigated') === 'challenge'
}

/** A redirect URI the gateway accepts: https anywhere, http only on this machine. */
export function validRedirect(u) {
  try {
    const x = new URL(u)
    return !x.hash && !x.username && (x.protocol === 'https:' || (x.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname)))
  } catch {
    return false
  }
}

/**
 * Starts a browser login for an OAuth connector: registers a client for this redirect when needed, and keeps the
 * PKCE verifier here. Returns what the browser needs (no secret): the authorize URL, the redirect URI and the state.
 */
export async function startLogin(name, { redirect = LOCAL_REDIRECT, clientId: hostedClientId, f = fetch, now = Date.now() } = {}) {
  const c = readJson(path.join(CONFIG_DIR, 'connectors.json'), { connectors: {} }).connectors?.[name]
  if (!c) throw new Error(`No connector ${name}`)
  if (!isOAuth(c)) throw new Error(`${name} uses a key, not a login`)
  if (!validRedirect(redirect)) throw new Error(`--redirect: an https address (or http on localhost): ${redirect}`)
  const m = await authServer(c.url, f)
  const have = loadLogins()[name]
  let { clientId, clientSecret } = have?.redirectUri === redirect ? have : {}
  // An OAuth app of the person's own (`taskdesk add … --client-id`), for services that do not let apps register
  // themselves: its id is in the connector, its secret (when it has one) in the key store under the name given.
  // Read every time, so a secret rotated in the key store counts at the next sign-in.
  if (c.oauthClient?.id) {
    clientId = c.oauthClient.id
    clientSecret = c.oauthClient.secret ? fill(c.oauthClient.secret, n => getSecret(n) ?? '') || undefined : undefined
    if (c.oauthClient.secret && !clientSecret) throw new Error(`${name}: the OAuth app's secret is not stored: taskdesk secret set ${c.oauthClient.secret.replace(/^\$\{|\}$/g, '')}`)
  } else if (hostedClientId && m.client_id_metadata_document_supported === true) {
    // The Taskdesk server hosts the client metadata document at its own address and passes it at the start of the
    // sign-in: the client id is that address, so no registration (signinreturn.ts, docs/connectors.md).
    if (!/^https:\/\/\S+$/.test(hostedClientId)) throw new Error(`--client-id: an https address: ${hostedClientId}`)
    clientId = hostedClientId
    clientSecret = undefined
  }
  if (!clientId) {
    // CIMD (OAuth Client ID Metadata Documents, MCP's recommended way): the client id is the https address of a JSON
    // document that names the redirect. The service fetches it, so it must be public: a tailnet name is not.
    if (!m.registration_endpoint && m.client_id_metadata_document_supported === true)
      throw new Error(`${name}: the service takes a client metadata document (CIMD) instead of a registration: publish one that names ${redirect} at a public https address, then add the connector with --client-id <that address> (docs/connectors.md#client-metadata-document)`)
    if (!m.registration_endpoint) throw new Error(`${name}: the service does not let apps register; no login possible this way`)
    const r = await f(m.registration_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Taskdesk', redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }),
    })
    if (botCheck(r)) throw new Error(`${name}: the service's bot protection blocks this server's address (${r.status}), so no sign-in from here`)
    const j = await r.json().catch(() => ({}))
    // Say the service's own reason (Dropbox: only pre-registered partners; Vercel, Intercom, Square: this return
    // address is not on their list), not just the status.
    const why = typeof j.error_description === 'string' ? j.error_description.slice(0, 200) : typeof j.error === 'string' ? j.error : ''
    if (!r.ok || !j.client_id) throw new Error(`${name}: client registration failed (${r.status}${why ? `: ${why}` : ''})`)
    clientId = j.client_id
    clientSecret = j.client_secret
  }
  const verifier = crypto.randomBytes(32).toString('base64url')
  const state = crypto.randomBytes(16).toString('base64url')
  const u = new URL(m.authorization_endpoint)
  u.search = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirect, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state, resource: m.resource, ...(m.scopes?.length ? { scope: m.scopes.join(' ') } : {}) }).toString()
  const pending = Object.fromEntries(Object.entries(readJson(PENDING, {})).filter(([, p]) => p.expiresAt > now && p.connector !== name))
  pending[state] = { connector: name, serverUrl: c.url, redirectUri: redirect, verifier, clientId, ...(clientSecret ? { clientSecret } : {}), ...(c.oauthClient?.id && c.oauthClient.secret ? { ownSecret: true } : {}), tokenEndpoint: m.token_endpoint, resource: m.resource, expiresAt: now + PENDING_MS }
  writeJson(PENDING, pending)
  return { connector: name, url: u.toString(), redirectUri: redirect, state, expiresAt: new Date(now + PENDING_MS).toISOString() }
}

/** Finishes a login from the address the browser ended on (code and state in its query). Saves it for the gateway. */
export async function finishLogin(callbackUrl, { name, f = fetch, now = Date.now() } = {}) {
  let q
  try {
    q = new URL(callbackUrl).searchParams
  } catch {
    throw new Error('Not an address.')
  }
  const all = readJson(PENDING, {})
  const p = all[q.get('state') ?? '']
  if (!p || p.expiresAt <= now) throw new Error('No login waits for this address (unknown or expired state): start it again.')
  if (name && p.connector !== name) throw new Error(`That address belongs to the login of ${p.connector}, not ${name}.`)
  // Read the file again: other sign-ins may have started or finished while the token request ran.
  const done = () => {
    const cur = readJson(PENDING, {})
    delete cur[q.get('state')]
    writeJson(PENDING, cur)
  }
  if (q.get('error')) {
    done()
    throw new Error(`${p.connector}: the service said ${q.get('error')}${q.get('error_description') ? ` (${q.get('error_description')})` : ''}`)
  }
  if (!q.get('code')) throw new Error('No code in the address.')
  // The code goes to the token endpoint of the server the sign-in started with (older waiting logins: look it up).
  const m = p.tokenEndpoint ? { token_endpoint: p.tokenEndpoint, resource: p.resource } : await authServer(p.serverUrl, f)
  const t = await tokenRequest(m.token_endpoint, { grant_type: 'authorization_code', code: q.get('code'), redirect_uri: p.redirectUri, code_verifier: p.verifier, resource: m.resource }, p, f)
  // The token endpoint is kept with the login, for its refreshes. An own app's secret stays in the key store only.
  saveLogin(p.connector, { serverUrl: p.serverUrl, clientId: p.clientId, ...(p.clientSecret && !p.ownSecret ? { clientSecret: p.clientSecret } : {}), tokenEndpoint: m.token_endpoint, ...(m.resource ? { resource: m.resource } : {}), redirectUri: p.redirectUri, accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: t.expires_in ? Date.now() + t.expires_in * 1000 : undefined, at: Date.now() })
  done()
  return { connector: p.connector, ok: true }
}

/** `taskdesk gateway login <name>`: interactive; the localhost page, or the address pasted here. */
export async function login(name, { out = console.log, ask } = {}) {
  const s = await startLogin(name)
  out(`Open this link, sign in, and approve:\n\n${s.url}\n`)
  out('The browser then ends on a localhost page. If it does not load (another device), copy that address and paste it here.')
  const address = await new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const a = new URL(req.url, s.redirectUri)
      if (a.searchParams.get('state') !== s.state) return send(res, 400, '"wrong state"')
      res.writeHead(200, { 'content-type': 'text/plain' }).end('Signed in. You can close this tab.')
      srv.close()
      resolve(a.toString())
    })
    srv.on('error', () => {})
    srv.listen(53682, '127.0.0.1')
    ;(ask ?? (q => new Promise(r => readline.createInterface({ input: process.stdin, output: process.stderr }).question(q, r))))('Address: ').then(a => {
      try {
        if (new URL(a.trim()).searchParams.get('state') !== s.state) return reject(new Error('That address belongs to another login (state differs).'))
      } catch {
        return reject(new Error('Not an address.'))
      }
      srv.close()
      resolve(a.trim())
    })
  })
  await finishLogin(address, { name })
  out(`Signed in: ${name} (kept on this server only).`)
}

// ---------- HTTP connectors: pass through ----------

const PASS_REQ = ['content-type', 'accept', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id']
const PASS_RES = ['content-type', 'mcp-session-id', 'cache-control']

async function passThrough(store, name, c, req, res, body, f = fetch, onText = null) {
  const headers = {}
  for (const h of PASS_REQ) if (req.headers[h]) headers[h] = req.headers[h]
  for (const [k, v] of Object.entries(c.headers ?? {})) headers[k] = fill(v, n => store.secret(n) ?? '')
  const open = isOAuth(c) && isOpen(c, loginOf(store, name, c))
  const oauth = isOAuth(c) && !open
  let sentToken = null
  const go = async (force, failedToken = null) => {
    if (oauth) {
      sentToken = await accessToken(store, name, c, { force, failedToken, f })
      headers.authorization = `Bearer ${sentToken}`
    }
    return f(c.url, { method: req.method, headers, body: ['GET', 'HEAD', 'DELETE'].includes(req.method) ? undefined : body, signal: AbortSignal.timeout(CALL_MS) })
  }
  let r
  try {
    r = await go(false)
    if (r.status === 401 && oauth) {
      await r.body?.cancel()
      r = await go(true, sentToken)
    }
  } catch (e) {
    return send(res, 502, rpcError(idOf(body), e.message))
  }
  // Never hand a 401 to the client: Claude Code would start an OAuth login against the gateway.
  if (r.status === 401) {
    if (oauth) noteError(store, name, "the service refused the server's login (401)")
    // An open server that now wants a sign-in: from here on it is a login connector that is not signed in, so
    // Connectors shows it under Needs you with Sign in (and the next call does not go out without one).
    if (open) {
      store.saveLogin(name, { ...store.logins()[name], needsLogin: true, error: 'the server now asks for a sign-in', errorAt: Date.now() })
      return send(res, 502, rpcError(idOf(body), `${name}: the server now asks for a sign-in: Taskdesk › Connectors › Sign in`))
    }
    return send(res, 502, rpcError(idOf(body), `${name}: the service refused the server's login: taskdesk gateway login ${name} --person ${store.name}`))
  }
  if (oauth && r.ok && store.logins()[name]?.error) {
    const { error: _e, errorAt: _a, ...clean } = store.logins()[name]
    store.saveLogin(name, clean)
  }
  const out = {}
  for (const h of PASS_RES) if (r.headers.get(h)) out[h] = r.headers.get(h)
  // A small free answer of a connector at "Asks you" (initialize, tools/list): read whole, so it can be kept.
  if (onText && r.ok) {
    const text = await r.text()
    onText(text)
    res.writeHead(r.status, out)
    return res.end(text)
  }
  res.writeHead(r.status, out)
  if (!r.body) return res.end()
  // The client gone (or the answer done): stop reading upstream. The request's own 'close' has fired long before
  // (its body was read above), and the web stream is locked by fromWeb, so destroying the Node stream is what cancels it.
  const upstream = Readable.fromWeb(r.body).on('error', () => res.destroy())
  upstream.pipe(res)
  res.on('close', () => upstream.destroy())
}

function idOf(body) {
  try {
    const j = JSON.parse(body?.toString() || 'null')
    return Array.isArray(j) ? null : j?.id
  } catch {
    return null
  }
}

// ---------- Local (stdio) connectors: one shared process ----------

class Local {
  constructor(name, command, env, idleMs = IDLE_MS) {
    this.name = name
    this.command = command
    this.env = env
    this.idleMs = idleMs
    this.proc = null
    this.ready = null
    this.pending = new Map()
    this.seq = 0
    this.timer = null
    this.busy = 0
  }
  start() {
    if (this.ready) return this.ready
    const [cmd, ...args] = this.command
    const p = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'ignore'], cwd: os.homedir(), env: this.env })
    this.proc = p
    // A replaced child can still talk or exit while its successor starts: only the current one acts on this connector.
    readline.createInterface({ input: p.stdout }).on('line', line => {
      if (this.proc === p) this.onLine(line)
    })
    const ended = err => {
      if (this.proc !== p) return
      this.proc = null
      this.ready = null
      for (const { reject } of this.pending.values()) reject(err)
      this.pending.clear()
    }
    p.on('exit', () => ended(new Error(`${this.name} stopped`)))
    // A command that does not start (ENOENT, EACCES) emits 'error' and never 'exit': fail its calls at once.
    p.on('error', err => ended(new Error(`${this.name} did not start: ${err.message}`)))
    // A server that exits before it reads its input: the next write gets EPIPE. Unhandled, that ends the gateway.
    p.stdin.on('error', () => {})
    this.ready = (async () => {
      const init = await this.call('initialize', { protocolVersion: PROTOCOL, capabilities: { roots: { listChanged: false } }, clientInfo: { name: 'taskdesk-gateway', version: '1' } }, 120_000)
      if (this.proc === p) this.write({ jsonrpc: '2.0', method: 'notifications/initialized' })
      return init
    })()
    this.ready.catch(() => {
      if (this.proc === p) this.stop()
    })
    return this.ready
  }
  stop() {
    clearTimeout(this.timer)
    this.timer = null
    this.proc?.kill('SIGTERM')
    this.proc = null
    this.ready = null
    // Its exit handler will no longer act, so settle its calls now.
    for (const { reject } of this.pending.values()) reject(new Error(`${this.name} stopped`))
    this.pending.clear()
    this.onStop?.()
  }
  touch() {
    clearTimeout(this.timer)
    this.timer = null
    if (this.busy > 0) return
    this.timer = setTimeout(() => this.stop(), this.idleMs)
    this.timer.unref?.()
  }
  write(m) {
    const stdin = this.proc?.stdin
    if (stdin && !stdin.destroyed && stdin.writable) stdin.write(`${JSON.stringify(m)}\n`)
  }
  call(method, params, ms = CALL_MS) {
    const id = `g${++this.seq}`
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => (this.pending.delete(id), reject(new Error(`${this.name}: ${method} timed out`))), ms)
      this.pending.set(id, { resolve: v => (clearTimeout(t), resolve(v)), reject: e => (clearTimeout(t), reject(e)) })
      this.write({ jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) })
    })
  }
  onLine(line) {
    let m
    try {
      m = JSON.parse(line)
    } catch {
      return
    }
    if (m.id !== undefined && !m.method) {
      const p = this.pending.get(m.id)
      if (!p) return
      this.pending.delete(m.id)
      return m.error ? p.resolve({ error: m.error }) : p.resolve({ result: m.result })
    }
    // Requests from the server to its client (roots, ping, sampling): answered here, nobody else is listening.
    if (m.id !== undefined && m.method) {
      const result = m.method === 'roots/list' ? { roots: [] } : m.method === 'ping' ? {} : null
      this.write(result ? { jsonrpc: '2.0', id: m.id, result } : rpcError(m.id, 'not supported by the gateway', -32601))
    }
  }
  /** One JSON-RPC message from a client; the answer (or null for a notification). */
  async handle(msg) {
    if (msg.id === undefined) return null
    this.busy++
    clearTimeout(this.timer)
    this.timer = null
    try {
      const init = await this.start()
      if (msg.method === 'initialize') {
        if (init.error) return { jsonrpc: '2.0', id: msg.id, error: init.error }
        const r = init.result ?? {}
        return { jsonrpc: '2.0', id: msg.id, result: { ...r, protocolVersion: r.protocolVersion ?? msg.params?.protocolVersion ?? PROTOCOL } }
      }
      if (init.error) return { jsonrpc: '2.0', id: msg.id, error: init.error }
      if (msg.method === 'ping') return { jsonrpc: '2.0', id: msg.id, result: {} }
      const r = await this.call(msg.method, msg.params)
      return { jsonrpc: '2.0', id: msg.id, ...r }
    } catch (e) {
      return rpcError(msg.id, e.message)
    } finally {
      this.busy--
      if (this.proc) this.touch()
    }
  }
}

async function local(l, req, res, body) {
  if (req.method === 'GET') return send(res, 405, '', { allow: 'POST' })
  if (req.method === 'DELETE') return send(res, 200, '{}')
  let j
  try {
    j = JSON.parse(body.toString())
  } catch {
    return send(res, 400, rpcError(null, 'Parse error', -32700))
  }
  const list = Array.isArray(j) ? j : [j]
  const answers = (await Promise.all(list.map(m => l.handle(m)))).filter(Boolean)
  if (!answers.length) return send(res, 202, '')
  send(res, 200, Array.isArray(j) ? answers : answers[0])
}

// ---------- Protected connectors (lib/protected.mjs) ----------

const FREE = new Set(['initialize', 'ping', 'tools/list'])
const GRANT_IDLE_MS = 5 * 60_000

/**
 * A call to a protected connector. Without approval headers only initialize, ping and tools/list answer (from the
 * list saved at the last approval; the first time from the server itself, started without any access). With them:
 * the approval's own server process, started with its access token, which goes when the approval ends.
 */
async function protectedCall(store, name, c, req, res, body, { locals, runCommand }) {
  if (req.method === 'GET') return send(res, 405, '', { allow: 'POST' })
  if (req.method === 'DELETE') return send(res, 200, '{}')
  if (c.type !== 'stdio') return send(res, 200, rpcError(null, `${name}: protected connectors run local servers only for now`))
  let j
  try {
    j = JSON.parse(body.toString())
  } catch {
    return send(res, 400, rpcError(null, 'Parse error', -32700))
  }
  const list = Array.isArray(j) ? j : [j]
  const grant = isLoopback(req) ? grantOf(req) : null
  const cache = readCache(store, name)
  const answer = async m => {
    if (m.id === undefined) return null
    if (!grant) {
      if (!FREE.has(m.method)) return rpcError(m.id, `${name} asks you first (level "Asks you"): it runs only after its owner approves it on their phone (Taskdesk asks when a chat calls it).`)
      if (m.method === 'ping') return { jsonrpc: '2.0', id: m.id, result: {} }
      if (cache?.[m.method === 'initialize' ? 'init' : 'tools']) {
        if (m.method === 'initialize') return { jsonrpc: '2.0', id: m.id, result: { ...cache.init, protocolVersion: m.params?.protocolVersion ?? cache.init.protocolVersion ?? PROTOCOL } }
        return { jsonrpc: '2.0', id: m.id, result: { tools: cache.tools } }
      }
    }
    if (grant && grant.mode !== 'write' && m.method === 'tools/call' && !readOnlyTool(cache, m.params?.name)) {
      return rpcError(m.id, `${m.params?.name} changes data; this approval is read only. Ask again with write access.`)
    }
    // The approval's own server (or, without one, a server with no access at all, only to read the tool list).
    const id = `${store.name}/${name}#${grant?.id ?? 'list'}`
    let slot = locals.get(id)
    if (!slot) {
      const dir = grant ? grantDir(store.name, grant.id) : null
      const extra = grant ? grantEnv(c, grant.token, { dir, expiresAt: grant.expiresAt, scopes: grant.scopes }) : { env: {} }
      const l = new Local(name, [...runCommand(), name], { ...process.env, TASKDESK_KIT_HOME: store.dir, TASKDESK_KIT_GRANT_ENV: JSON.stringify(extra.env) }, grant ? GRANT_IDLE_MS : 60_000)
      l.onStop = () => {
        dropGrantFiles(extra.dir)
        locals.delete(id)
      }
      slot = { l, key: 'protected' }
      locals.set(id, slot)
      // The approval's end stops its server, whatever happens in between.
      if (grant?.expiresAt) setTimeout(() => slot.l.stop(), Math.max(1000, grant.expiresAt - Date.now())).unref?.()
    }
    const r = await slot.l.handle(m)
    if (m.method === 'initialize' && r?.result) writeCache(store, name, { ...(readCache(store, name) ?? {}), init: r.result })
    if (m.method === 'tools/list' && r?.result?.tools && !m.params?.cursor) writeCache(store, name, { ...(readCache(store, name) ?? {}), tools: r.result.tools, at: Date.now() })
    return r
  }
  const answers = (await Promise.all(list.map(answer))).filter(Boolean)
  if (!answers.length) return send(res, 202, '')
  send(res, 200, Array.isArray(j) ? answers : answers[0])
}

// ---------- Sealed connectors (lib/credseal.mjs) ----------

/** An approval's opened credential, by `<person>/<grant>`: memory only, gone at its end or a restart. Taskdesk hands it
 *  over once per approval (POST /u/<person>/grant); the calls then carry only the approval's headers. */
const creds = new Map()
/** A call of a sealed connector whose credential this gateway has not got (it restarted): Taskdesk sends it again. */
export const CRED_MISSING = -32050

function credOf(store, name, grant) {
  const e = creds.get(`${store.name}/${grant.id}`)
  if (!e) return null
  if (e.until <= Date.now()) {
    creds.delete(`${store.name}/${grant.id}`)
    return null
  }
  return e.token === grant.token && e.name === name ? e : null
}

/** Takes an approval's credential (Taskdesk, right before its first call). */
export function takeCred(person, body) {
  const { id, token, name, cred, until } = body ?? {}
  if (typeof id !== 'string' || !/^[a-z0-9_-]{6,80}$/i.test(id) || typeof token !== 'string' || token.length < 10 || typeof name !== 'string' || !cred || typeof cred !== 'object') throw new Error('bad grant')
  const end = Math.min(Number(until) || 0, Date.now() + 24 * 3600_000)
  if (end <= Date.now()) throw new Error('the approval has ended')
  creds.set(`${person}/${id}`, { token, name, cred, until: end })
  const t = setTimeout(() => creds.delete(`${person}/${id}`), end - Date.now())
  t.unref?.()
}

/** A call whose access token ends within this margin is not passed on: Taskdesk gets a new one first. */
const MINT_MARGIN_MS = 2 * 60_000
/** A call of a sealed connector whose access token ends now: Taskdesk asks the approving device for a new one (it
 *  refreshes again without asking the person while the approval lasts) and hands it over, then calls again. */
export const MINT_NEEDED = -32051

/**
 * A call of a sealed connector with an approval: only with the access token the approving device minted
 * (docs/security-model.md "Connector sign-ins: the device mints the access token"). Nothing here can refresh it: a
 * remote connector's entry has no refresh token, a local one gets the token alone (lib/protected.mjs grantEnv).
 */
async function sealedCall(store, name, c, req, res, body, grant, e, { locals, runCommand, f }) {
  // Only for the connector it was sealed for: another URL or program since gets nothing.
  if (e.cred.def && e.cred.def !== defOf(c)) return send(res, 200, rpcError(idOf(body), `${name}: taskdesk: the connector changed since its sign-in was sealed: sign it in again (Taskdesk › Connectors)`))
  const m = e.cred.minted
  const keysOnly = !m && !e.cred.logins && !e.cred.files
  if (!keysOnly && (typeof m?.accessToken !== 'string' || !m.accessToken)) return send(res, 200, rpcError(idOf(body), `${name}: taskdesk: this approval carries no access token. Update the Taskdesk app on the device that approved it and approve again.`))
  if (m && !(Number(m.expiresAt) - Date.now() > MINT_MARGIN_MS)) return send(res, 200, rpcError(idOf(body), `${name}: taskdesk: the access token ends; Taskdesk asks the approving device for a new one`, MINT_NEEDED))
  if (c.type !== 'stdio') {
    // A remote connector: the access token and keys from the approval, in memory; never refreshed or kept here.
    const overlay = {
      ...store,
      refreshKey: n => `${store.dir}|${n}#${grant.id}`,
      logins: () => (m ? { ...store.logins(), [name]: { serverUrl: c.url, accessToken: m.accessToken, expiresAt: Number(m.expiresAt) } } : store.logins()),
      saveLogin: (n, entry) => (n === name ? undefined : store.saveLogin(n, entry)),
      secret: n => e.cred.keys?.[n] ?? store.secret(n),
    }
    return passThrough(overlay, name, c, req, res, body, f)
  }
  // A local one: the approval's own server with that access token; a new token (the device refreshed) starts a new one.
  const id = `${store.name}/${name}#${grant.id}`
  const tokenKey = m ? crypto.createHash('sha256').update(m.accessToken).digest('hex').slice(0, 16) : 'keys'
  let slot = locals.get(id)
  if (slot && slot.token !== tokenKey) {
    slot.l.stop()
    slot = null
  }
  if (!slot) {
    const dir = path.join(grantDir(store.name, grant.id), tokenKey)
    const extra = m ? grantEnv(c, m.accessToken, { dir, expiresAt: Number(m.expiresAt), scopes: typeof m.scope === 'string' ? m.scope.split(/\s+/).filter(Boolean) : undefined, account: m.account }) : { env: {} }
    const l = new Local(name, [...runCommand(), name], { ...process.env, TASKDESK_KIT_HOME: store.dir, TASKDESK_KIT_GRANT_ENV: JSON.stringify(extra.env), TASKDESK_KIT_GRANT_KEYS: JSON.stringify(e.cred.keys ?? {}) }, GRANT_IDLE_MS)
    const mine = { l, key: 'sealed', token: tokenKey }
    l.onStop = () => {
      dropGrantFiles(extra.dir)
      if (locals.get(id) === mine) locals.delete(id)
    }
    slot = mine
    locals.set(id, slot)
    setTimeout(() => mine.l.stop(), Math.max(1000, Math.min(e.until, m ? Number(m.expiresAt) : e.until) - Date.now())).unref?.()
  }
  return local(slot.l, req, res, body)
}

/** The free messages of a sealed connector without an approval (initialize, ping, tools/list) from the list kept at
 *  the last answer, or null when one is not kept (or another message is in the body). */
function freeFromCache(store, name, body) {
  let j
  try {
    j = JSON.parse(body.toString())
  } catch {
    return null
  }
  const cache = readCache(store, name)
  const list = Array.isArray(j) ? j : [j]
  const answers = []
  for (const m of list) {
    if (m?.id === undefined) continue
    if (m.method === 'ping') answers.push({ jsonrpc: '2.0', id: m.id, result: {} })
    else if (m.method === 'initialize' && cache?.init) answers.push({ jsonrpc: '2.0', id: m.id, result: { ...cache.init, protocolVersion: m.params?.protocolVersion ?? cache.init.protocolVersion ?? PROTOCOL } })
    else if (m.method === 'tools/list' && cache?.tools && !m.params?.cursor) answers.push({ jsonrpc: '2.0', id: m.id, result: { tools: cache.tools } })
    else return null
  }
  return Array.isArray(j) ? answers : (answers[0] ?? null)
}

/** Keeps a connector's free answers (initialize, tools/list) for the time its credential is sealed. */
function keepFree(store, name, body, text) {
  let msg
  try {
    msg = JSON.parse(body.toString())
  } catch {
    return
  }
  if (Array.isArray(msg) || (msg?.method !== 'initialize' && msg?.method !== 'tools/list') || msg.params?.cursor) return
  let ans = null
  const t = text.trim()
  try {
    ans = t.startsWith('{') ? JSON.parse(t) : JSON.parse(t.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).find(Boolean) ?? 'null')
  } catch {}
  if (!ans?.result) return
  const cache = readCache(store, name) ?? {}
  if (msg.method === 'initialize') writeCache(store, name, { ...cache, init: ans.result })
  else if (Array.isArray(ans.result.tools)) writeCache(store, name, { ...cache, tools: ans.result.tools, at: Date.now() })
}

/** For a connector at "Asks you" without an approval: the refusal of every message that is not initialize, ping,
 *  tools/list or a notification, or null when all of them may pass. */
export function asksRefusal(name, body) {
  let j
  const text = `${name} asks you first (level "Asks you"): it runs only after its owner approves it on their phone (Taskdesk asks when a chat calls it).`
  try {
    j = JSON.parse(body.toString())
  } catch {
    // No JSON-RPC message (a GET for a stream, a DELETE, a broken body): nothing passes without an approval.
    return rpcError(null, text)
  }
  const list = Array.isArray(j) ? j : [j]
  if (list.every(m => m?.id === undefined || FREE.has(m?.method))) return null
  const answers = list.filter(m => m?.id !== undefined).map(m => rpcError(m.id, text))
  return Array.isArray(j) ? answers : answers[0]
}

// ---------- Server ----------

/**
 * Starts the gateway: /u/<person>/mcp/<name> and /u/<person>/connectors with that person's key.
 * single: { name, dir }: the one person it serves, from that folder (this user's own, one Linux user per person).
 * Options for tests: hosts, port, runCommand, fetch.
 */
export function serve({ hosts, port = gatewayPort(), single, runCommand = () => [NODE, BIN, 'run'], f = fetch, log = console.error, idleMs = IDLE_MS } = {}) {
  if (!validPerson(single?.name) || !single.dir) throw new Error('gateway: no person to serve (gateway.json)')
  const locals = new Map()
  const handler = async (req, res) => {
    const url = new URL(req.url, 'http://gateway')
    if (url.pathname === '/health') return send(res, 200, { ok: true })
    const m = url.pathname.match(/^\/u\/([^/]+)\/(connectors|grant|mcp\/([a-z0-9][a-z0-9-]*))\/?$/)
    const store = m && m[1] === single.name ? storeAt(single.dir, single.name) : null
    // One answer for a wrong key, an unknown person and a wrong path: nothing tells who is on this server.
    const want = store?.secret(TOKEN_NAME)
    if (!sameKey(req.headers.authorization, want)) return send(res, 403, { error: 'forbidden' })
    // A connector at "Never for agents" (connectors.mjs offForAgents) is not listed and refuses every call; one at "Asks
    // you" (asksFirst) is not listed either: Taskdesk hands it to a task through its approval endpoint.
    if (m[2] === 'connectors') return send(res, 200, { connectors: Object.entries(store.connectors()).filter(([, c]) => !offForAgents(c) && !asksFirst(c)).map(([n]) => n).sort() })
    // A sealed connector's credential for one approval (Taskdesk, server/vaultmcp.ts), loopback only.
    if (m[2] === 'grant') {
      if (req.method !== 'POST' || !isLoopback(req)) return send(res, 403, { error: 'forbidden' })
      const chunks = []
      for await (const ch of req) chunks.push(ch)
      try {
        const j = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        // The approval ended: its credential and its own server go now.
        if (j?.drop === true && typeof j.id === 'string') {
          creds.delete(`${store.name}/${j.id}`)
          for (const [k, slot] of locals) if (k.startsWith(`${store.name}/`) && k.endsWith(`#${j.id}`)) slot.l.stop()
          return send(res, 200, { ok: true })
        }
        takeCred(store.name, j)
        return send(res, 200, { ok: true })
      } catch (e) {
        return send(res, 400, { error: e.message })
      }
    }
    const name = m[3]
    const c = store.connectors()[name]
    if (!c) return send(res, 404, rpcError(null, `no connector ${name} on the server`))
    if (offForAgents(c)) return send(res, 200, rpcError(null, `${name} is turned off for agents (level "Never for agents"). Only the person can change that, in Taskdesk › Connectors.`))
    const chunks = []
    for await (const ch of req) chunks.push(ch)
    const body = Buffer.concat(chunks)
    if (c.protected) return protectedCall(store, name, c, req, res, body, { locals, runCommand })
    // "Asks you" (asksFirst): without an approval's headers (loopback only, from Taskdesk) only initialize, ping and
    // tools/list (the tool names, no data); with them the call runs as usual, with the key or sign-in the kit keeps.
    const grant = asksFirst(c) && isLoopback(req) ? grantOf(req) : null
    // Sealed: its sign-in is in the person's vault that asks, none here. A new sign-in since (Sign in again) is in the
    // clear here until Taskdesk seals it: that one is used as usual.
    const sealed = !!c.sealed && !exportCred(name, c, { dir: store.dir })
    if (asksFirst(c) && !grant) {
      const refused = asksRefusal(name, body)
      if (refused) return send(res, 200, refused)
      // Its credential is sealed (lib/credseal.mjs): nothing here can sign in, so the free answers come from the list
      // kept at the last one.
      if (sealed) {
        const cached = freeFromCache(store, name, body)
        if (cached) return send(res, 200, cached)
      }
    }
    // Sealed: a server still running from before (it had the clear sign-in) stops.
    if (sealed && locals.has(`${store.name}/${name}`)) {
      locals.get(`${store.name}/${name}`).l.stop()
      locals.delete(`${store.name}/${name}`)
    }
    // Sealed and approved: the credential comes only with the approval.
    if (grant && sealed) {
      const e = credOf(store, name, grant)
      if (!e) return send(res, 200, rpcError(idOf(body), `${name}: taskdesk: this approval's credential is not here (the gateway restarted)`, CRED_MISSING))
      return sealedCall(store, name, c, req, res, body, grant, e, { locals, runCommand, f })
    }
    // A free answer of a connector at "Asks you" is kept for the time its credential is sealed.
    const keep = asksFirst(c) && !grant ? (text => keepFree(store, name, body, text)) : null
    if (c.type === 'stdio') {
      const id = `${store.name}/${name}`
      // A Google account past its maximum age (signin.mjs): its token file goes now, and the running server with
      // it (it may hold the token in memory); a new sign-in starts a fresh one too.
      const g = signinState(name, c, { dir: store.dir })
      const key = `${JSON.stringify(c)}${g ? `|${g.signedIn}` : ''}`
      if (locals.get(id)?.key !== key) {
        locals.get(id)?.l.stop()
        // `taskdesk run` with this person's folder: their connectors.json and keys, nobody else's.
        locals.set(id, { key, l: new Local(name, [...runCommand(), name], { ...process.env, TASKDESK_KIT_HOME: store.dir }, idleMs) })
      }
      if (keep) {
        let one = null
        try {
          one = JSON.parse(body.toString())
        } catch {}
        if (one && !Array.isArray(one) && (one.method === 'initialize' || one.method === 'tools/list') && one.id !== undefined) {
          const r = await locals.get(id).l.handle(one)
          keep(JSON.stringify(r))
          return send(res, 200, r)
        }
      }
      return local(locals.get(id).l, req, res, body)
    }
    return passThrough(store, name, c, req, res, body, f, keep)
  }
  const list = hosts ?? ['127.0.0.1', ...tailnetAddresses()]
  const servers = list.map(h =>
    http
      .createServer((req, res) =>
        handler(req, res).catch(e => {
          log(`gateway: ${e.message}`)
          if (!res.headersSent) send(res, 500, rpcError(null, e.message))
          else res.destroy()
        }),
      )
      .listen(port, h),
  )
  log(`taskdesk gateway on ${list.map(h => `${h}:${port}`).join(', ')}`)
  return {
    servers,
    close: () => {
      for (const { l } of locals.values()) l.stop()
      return Promise.all(servers.map(s => new Promise(r => s.close(r))))
    },
  }
}

/** Whether this machine has Tailscale at all (its command in a system folder). A server only on the Taskdesk network
 * has none: its people reach the gateway through Taskdesk (server/gatewayroute.ts), on loopback. */
export function hasTailscale(exists = fs.existsSync) {
  return ['/usr/bin/tailscale', '/usr/sbin/tailscale', '/usr/local/bin/tailscale'].some(f => exists(f))
}

/** For the systemd unit: waits for the Tailscale address (tailscaled may come up later), then serves. Without Tailscale
 * (a server only on the Taskdesk network) at once on loopback. */
export async function serveWhenReady({ port = gatewayPort(), tailscale = hasTailscale() } = {}) {
  if (tailscale) {
    if (!tailnetAddresses().length) console.error('gateway: waiting up to 5 minutes for a Tailscale address')
    for (let i = 0; !tailnetAddresses().length && i < 60; i++) await new Promise(r => setTimeout(r, 5000))
    if (!tailnetAddresses().length) console.error('gateway: no Tailscale address; serving on 127.0.0.1 only')
  }
  const me = ownPerson()
  if (!me) throw new Error(`gateway: no person in ${GATEWAY_FILE} (export-to --user td-<person> writes it)`)
  const g = serve({ port, single: { name: me, dir: CONFIG_DIR } })
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => g.close().then(() => process.exit(0)))
}

/**
 * This person's gateway key. A server set up without a Mac (connectors added in Taskdesk, no export-to) has none,
 * and then the gateway answers every call with 403 and `gateway check` cannot ask it. So the server makes one here
 * (only where this user has its own gateway); a later export-to from the Mac replaces it with the Mac's own.
 */
export function ensureToken({ get, set, person = ownPerson() }) {
  const have = get()
  if (have || !person) return have ?? null
  set(crypto.randomBytes(32).toString('base64url'))
  // What is stored now: when `gateway serve` and `gateway check` make one at the same moment, the last write wins.
  return get() ?? null
}

/**
 * `gateway check <name>`: one MCP initialize through this user's own gateway, so a renewal (if due) happens in the
 * one process that owns the login, never next to it. { name, ok, error? }; never a token.
 */
export async function checkConnector(name, { port = gatewayPort(), person: p = ownPerson(), token, f = fetch } = {}) {
  if (!p) throw new Error('gateway check runs as a person with their own gateway (gateway.json)')
  if (!token) throw new Error(`no ${TOKEN_NAME} here`)
  try {
    const r = await f(`http://127.0.0.1:${port}/u/${p}/mcp/${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'taskdesk-check', version: '1' } } }),
      signal: AbortSignal.timeout(60_000),
    })
    const text = await r.text().catch(() => '')
    let msg = null
    try {
      const line = text.split('\n').find(l => l.startsWith('data:'))
      const j = JSON.parse(line ? line.slice(5) : text)
      msg = j?.error?.message ?? null
    } catch {}
    if (r.ok && !msg) return { name, ok: true }
    return { name, ok: false, error: (msg ?? `the gateway answered ${r.status}`).replace(/: taskdesk gateway login .*$/, '').slice(0, 300) }
  } catch (e) {
    return { name, ok: false, error: `gateway not reachable (${e.message})` }
  }
}
