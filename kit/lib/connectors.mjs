// Your connectors: kept in ~/.config/taskdesk/connectors.json and registered in Claude Code at user
// scope. Keys are filled in only when Claude Code connects: HTTP servers get their headers from
// `taskdesk headers <name>` (headersHelper), local servers are started by `taskdesk run <name>`.
// So ~/.claude.json never holds a key, and nothing depends on the claude.ai account.
import { mayCall, proxyHeaders, readLive } from './meshlive.mjs'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { directory, dirTrust, recipes, resolve } from './catalog.mjs'
import { LOGIN_TEXT, loginMethod } from './probe.mjs'
import { applyPluginServersQuietly } from './plugins.mjs'
import { deleteSecret, getSecret, hasSecret, keychainRead, keychainWrite, promptSecret } from './secrets.mjs'
import { CONNECTOR_NAME, appConnector, isGithubMcp } from './github.mjs'
import { BIN, CACHE_DIR, CONFIG_DIR, HOME, NODE, UPDATING, fail, fill, has, placeholders, readJson, slug, tryRun, writeJson } from './util.mjs'
import { googleAccount, renameSignin, signinState } from './signin.mjs'
import { ms365Pin } from './msclient.mjs'
import { cloudScopes, launcherArgs } from './googleclient.mjs'

const SOURCE_TEXT = { recipe: 'tested recipe', directory: 'Anthropic directory', registry: 'MCP Registry', url: 'added by URL' }

/** One line on where a connector comes from and how it logs in, e.g. "vendor com.notion · browser login". */
export function describe(c) {
  const who = c.trust === 'vendor' ? `vendor ${c.registryName?.split('/')[0]}` : c.trust === 'community' || c.trust === 'proxy' ? `${c.trust} ${c.registryName?.split('/')[0]}` : c.registryName ? `${SOURCE_TEXT[c.source]} ${c.registryName.split('/')[0]}` : SOURCE_TEXT[c.source] ?? c.source
  const how = recipes()[c.recipe]?.loginText ?? (c.type === 'stdio' ? (secretsOf(c).length ? 'key' : 'local') : secretsOf(c).length ? 'key' : c.login ? LOGIN_TEXT[c.login] : 'OAuth')
  return `${who} · ${how}`
}

const FILE = path.join(CONFIG_DIR, 'connectors.json')

export const loadConnectors = () => readJson(FILE, { connectors: {} }).connectors
export const saveConnectors = connectors => writeJson(FILE, { connectors })
const save = saveConnectors

/** Every ${NAME} a connector needs from the Keychain. */
export function secretsOf(c) {
  const fields = [c.url, ...(c.args ?? []), ...Object.values(c.env ?? {}), ...Object.values(c.headers ?? {})]
  return [...new Set(fields.filter(Boolean).flatMap(placeholders))]
}

const missingSecrets = c => secretsOf(c).filter(n => !hasSecret(n))
/** Keys and tools a connector still waits for. */
// Server mode (`taskdesk use-server`): every connector is reached through the connector gateway on a server
// (lib/gateway.mjs), which owns the keys and logins. ~/.config/taskdesk/server.json: { "url": "http://host:7391" }.
export const GATEWAY_TOKEN = 'TASKDESK_KIT_GATEWAY_TOKEN'
const SERVER_FILE = path.join(CONFIG_DIR, 'server.json')
/** The gateway this machine uses, or null (connectors run here). */
export const serverMode = () => readJson(SERVER_FILE, null)?.url ?? null
export const setServerMode = url => (url ? writeJson(SERVER_FILE, { url, at: new Date().toISOString() }) : fs.rmSync(SERVER_FILE, { force: true }))

const installHint = t => (process.platform === 'darwin' ? `brew install ${t === 'uvx' ? 'uv' : 'node'}` : t === 'uvx' ? 'uv: astral.sh/uv' : 'Node.js 20+')
/** A connector that drives this machine itself (its Chrome, its apps): it never moves to a gateway. */
const THIS_MACHINE = ['chrome-devtools', 'cua-driver']
export const thisMachine = c => Boolean(c && (c.thisMachine ?? recipes()[c.recipe]?.thisMachine ?? THIS_MACHINE.includes(c.recipe)))
const viaGateway = c => Boolean(serverMode()) && !thisMachine(c)

export const blockers = c => c.protected ? [] : viaGateway(c) ? (hasSecret(GATEWAY_TOKEN) ? [] : [GATEWAY_TOKEN]) : [...(c.requires ?? []).filter(t => !has(t)).map(t => `${t} (${installHint(t)})`), ...missingSecrets(c)]

/** What Claude Code gets in ~/.claude.json for this connector (no secrets in it). */
// Absolute node + script paths: the desktop app may start Claude Code without Homebrew on the PATH.
// A kit with its own config folder (TASKDESK_KIT_HOME, e.g. one person's folder on a server) passes it on to the
// commands Claude Code runs, so they read that folder's keys.
// Every part quoted for the shell Claude Code runs it in: a name or path never becomes a command of its own.
// A plain name (NAME_RULE) needs no quotes, so the helpers already in ~/.claude.json stay as they are.
const shq = s => `'${String(s).replace(/'/g, `'\\''`)}'`
/** A connector's name: what the gateway's path and Claude Code's server list take (`notion`, `notion-work`). */
export const NAME_RULE = /^[a-z0-9][a-z0-9-]{0,79}$/
const helper = name => `${process.env.TASKDESK_KIT_HOME ? `TASKDESK_KIT_HOME=${shq(CONFIG_DIR)} ` : ''}${shq(NODE)} ${shq(BIN)} headers ${NAME_RULE.test(name) ? name : shq(name)}`
function claudeConfig(name, c) {
  const gw = viaGateway(c) && serverMode()
  if (gw) return { type: 'http', url: `${gw.replace(/\/$/, '')}/mcp/${name}`, headersHelper: helper(name) }
  if (c.type === 'stdio') return { type: 'stdio', command: NODE, args: [BIN, 'run', name], ...(process.env.TASKDESK_KIT_HOME ? { env: { TASKDESK_KIT_HOME: CONFIG_DIR } } : {}) }
  const out = { type: c.type, url: c.url }
  if (Object.keys(c.headers ?? {}).length) out.headersHelper = helper(name)
  return out
}

// `claude mcp remove` also deletes the server's OAuth login, so a connector that is already registered
// the same way is left alone, and one that changes keeps its login when its URL stays the same.
// A JSON.stringify key allowlist is not enough here: it applies at every level, so `env`'s keys (not
// top-level names) would serialize as {} and a changed TASKDESK_KIT_HOME would read as "same". Objects
// are canonicalized by sorting keys recursively instead.
const canonical = v => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x))
export const same = (a, b) => canonical(a) === canonical(b)

/** keepLogins: keep the OAuth login in Claude Code's credentials even though the URL changes (switching to or from a gateway). */
export function register(name, c, { keepLogins = false } = {}) {
  const have = readJson(path.join(HOME, '.claude.json'), {}).mcpServers?.[name]
  // A protected connector (lib/protected.mjs) is never in ~/.claude.json: Taskdesk hands it to a task's session
  // itself, and only through an approval on the person's iPhone. One at "Never for agents" is not there either, nor
  // one at "Asks you": Taskdesk hands that to a task's session through its approval endpoint (server/vaultmcp.ts).
  if (c.protected || offForAgents(c) || asksFirst(c)) {
    if (have) tryRun('claude', ['mcp', 'remove', name, '-s', 'user'])
    return false
  }
  const want = claudeConfig(name, c)
  if (have && same({ ...have, type: have.type ?? 'stdio' }, want)) return false
  // Keeping the login means reading and writing Claude Code's Keychain item; Taskdesk's update never
  // touches the Keychain, so such a connector waits for a setup by hand.
  if (UPDATING && have && have.url && have.url === want.url) return 'deferred'
  const logins = have && (have.url === want.url || keepLogins) ? savedLogins(name) : {}
  tryRun('claude', ['mcp', 'remove', name, '-s', 'user'])
  const r = tryRun('claude', ['mcp', 'add-json', name, JSON.stringify(want), '-s', 'user'])
  if (!r.ok) throw new Error(`claude mcp add-json ${name}: ${(r.err || r.out).trim()}`)
  if (Object.keys(logins).length) restoreLogins(logins)
  return true
}

const CREDS = 'Claude Code-credentials'
/** applyAll's reason for a connector Taskdesk's update (TASKDESK_KIT_UPDATE=1) left to a setup by hand. */
export const SETUP_BY_HAND = 'taskdesk setup by hand (keeps its login)'
function savedLogins(name) {
  try {
    const all = JSON.parse(keychainRead(CREDS, process.env.USER) ?? '{}').mcpOAuth ?? {}
    return Object.fromEntries(Object.entries(all).filter(([k, v]) => k.startsWith(`${name}|`) && v.accessToken))
  } catch {
    return {}
  }
}
function restoreLogins(logins) {
  try {
    const blob = JSON.parse(keychainRead(CREDS, process.env.USER) ?? '{}')
    blob.mcpOAuth = { ...blob.mcpOAuth, ...logins }
    keychainWrite(CREDS, process.env.USER, JSON.stringify(blob))
  } catch {}
}

/** Claude Code's saved OAuth logins of these connectors ("name|hash" → login), from the Keychain or ~/.claude/.credentials.json. */
export function loginsOf(names) {
  const want = new Set(names)
  let all = {}
  try {
    all = JSON.parse(keychainRead(CREDS, process.env.USER) ?? '{}').mcpOAuth ?? {}
  } catch {}
  return Object.fromEntries(Object.entries(all).filter(([k, v]) => want.has(k.split('|')[0]) && v?.accessToken))
}

export function unregister(name) {
  return tryRun('claude', ['mcp', 'remove', name, '-s', 'user']).ok
}

/** Asks for every missing key of a connector; false when one stays missing. */
function ensureSecrets(c, help = {}) {
  for (const n of missingSecrets(c)) {
    if (!process.stdin.isTTY) return false
    if (!promptSecret(n, help[n] ? `\n${n}: ${help[n]}` : `\n${n}:`)) return false
  }
  return true
}

/**
 * Adds a connector by recipe id, directory name, or URL (`--name` for a URL).
 * Recipes connect with a key; directory entries and plain URLs log in with OAuth in Claude Code.
 */
export async function addConnector(input, { name: wanted, account, email, clientId, clientSecretKey, level, noPrompt = false, quiet = false } = {}) {
  const log = msg => quiet || console.log(msg)
  if (level !== undefined && !LEVELS.includes(level)) throw new Error(`level: ${LEVELS.join(', ')}`)
  // A second (third, …) login to the same service: its own instance "<service>-<account>",
  // with its own keys (NAME_ACCOUNT) and, for OAuth, its own login in Claude Code.
  const label = account ? slug(account) : null
  // A name with no Latin letter or digit gives no label: it would be saved as the plain service, over that connector.
  if (account != null && !label) throw new Error(`--account ${account}: use a name with a Latin letter or digit (it becomes part of the connector's name, e.g. --account work)`)
  if (wanted !== undefined && !NAME_RULE.test(wanted)) throw new Error(`--name ${wanted}: use lower-case letters, digits and dashes.`)
  const named = base => wanted ?? (label ? `${base}-${label}` : base)
  let name
  let c
  let help = {}
  let note
  let accountEnv
  if (/^https?:\/\//.test(input)) {
    name = named(slug(new URL(input).hostname.replace(/^(mcp|api)\./, '').split('.')[0]))
    c = { source: 'url', type: 'http', url: input }
  } else {
    const found = await resolve(input)
    if (!found) throw new Error(`No connector "${input}" (or more than one). Search with: taskdesk search ${input}`)
    name = named(found.id)
    if (found.kind === 'recipe') {
      c = { source: 'recipe', recipe: found.id, ...structuredClone(found.server) }
      if (found.requires?.length) c.requires = found.requires
      help = Object.fromEntries((found.secrets ?? []).map(s => [s.name, s.help]))
      note = found.note
      if (found.accountEnv) {
        accountEnv = found.accountEnv
        // One login per instance, e.g. Google: USER_GOOGLE_EMAIL pins the instance to that address.
        if (label && !email) throw new Error(`${found.id} --account ${label} also needs --email <the address to log in with>`)
        if (email) c.env = { ...c.env, [found.accountEnv]: email }
      }
      if (found.id === 'ms365') c.env = { ...c.env, ...ms365Paths(name) }
      if (label) {
        const own = (found.secrets ?? []).filter(s => !s.shared).map(s => s.name)
        const rename = v => (typeof v === 'string' ? v.replace(/\$\{([A-Za-z0-9_]+)\}/g, (m, n) => (own.includes(n) ? `\${${n}_${label.toUpperCase().replace(/-/g, '_')}}` : m)) : v)
        const map = o => o && Object.fromEntries(Object.entries(o).map(([k, v]) => [k, rename(v)]))
        if (c.url) c.url = rename(c.url)
        if (c.args) c.args = c.args.map(rename)
        c.env = map(c.env)
        c.headers = map(c.headers)
        for (const n of own) help[`${n}_${label.toUpperCase().replace(/-/g, '_')}`] = help[n]
      }
    } else if (found.package) {
      // A local package from the official registry: run it with npx/uvx, keys from its declared env vars.
      const p = found.package
      const npm = p.registryType === 'npm'
      c = { source: 'registry', registryName: found.registryName, trust: found.trust, title: found.title, type: 'stdio', command: npm ? 'npx' : 'uvx', args: npm ? ['-y', `${p.identifier}@${p.version}`] : [`${p.identifier}@${p.version}`], env: {}, requires: [npm ? 'npx' : 'uvx'] }
      for (const a of p.packageArguments ?? []) if (a.value && !/\{[^}]+\}/.test(a.value)) c.args.push(...(a.type === 'named' ? [a.name, a.value] : [a.value]))
      for (const v of p.environmentVariables ?? []) {
        if (v.isSecret || (v.isRequired && v.default == null)) {
          c.env[v.name] = `\${${v.name}}`
          help[v.name] = v.description ?? ''
        } else if (v.default != null) c.env[v.name] = String(v.default)
      }
      if (label) {
        const sfx = `_${label.toUpperCase().replace(/-/g, '_')}`
        for (const [k, v] of Object.entries(c.env)) {
          if (!/^\$\{[A-Za-z0-9_]+\}$/.test(v)) continue
          const n = v.slice(2, -1)
          c.env[k] = `\${${n}${sfx}}`
          help[`${n}${sfx}`] = help[n]
        }
      }
    } else {
      // A remote server from Anthropic's directory or the official registry.
      c = { source: found.kind === 'registry' ? 'registry' : 'directory', registryName: found.registryName, trust: found.trust, title: found.title, type: found.transport, url: found.url }
      const secretHeaders = found.headers.filter(h => h.secret || /\{[^}]+\}/.test(h.value ?? ''))
      if (secretHeaders.length) {
        c.headers = {}
        // Same shape as the recipes' keys: <SERVICE>_<KEY>[_<ACCOUNT>], e.g. GITHUB_TOKEN_ACME.
        const up = x => x.toUpperCase().replace(/[^A-Z0-9]+/g, '_')
        const base = label && name.endsWith(`-${label}`) ? name.slice(0, -(label.length + 1)) : name
        const key = n => `${up(base)}_${up(n)}${label ? `_${up(label)}` : ''}`
        for (const h of found.headers) {
          // A plain header with a fixed value is not a secret: keep it as it is.
          if (!secretHeaders.includes(h) && !/^authorization$/i.test(h.name)) { c.headers[h.name] = h.value ?? ''; continue }
          const vars = [...(h.value ?? '').matchAll(/\{([^}]+)\}/g)].map(m => m[1])
          // "Authorization" with no template is a bearer token: store just the token.
          if (vars.length) c.headers[h.name] = h.value.replace(/\{([^}]+)\}/g, (_, n) => `\${${key(n)}}`)
          else if (/^authorization$/i.test(h.name)) c.headers[h.name] = `Bearer \${${key('token')}}`
          else c.headers[h.name] = `\${${key(h.name)}}`
          if (h.description) for (const n of placeholders(c.headers[h.name])) help[n] = h.description
        }
      }
    }
  }
  // Recipes and URLs: what login the server asks for, so the hint below is the right one.
  if (c.type !== 'stdio' && !secretsOf(c).length) c.login = await loginMethod(c.url)
  if (label) c.account = label
  if (email) c.email = email
  // An OAuth app of your own (the service does not let apps register): its id here, its secret by key name.
  if (clientId) {
    if (c.type === 'stdio' || secretsOf(c).length) throw new Error('--client-id: only for a connector with a browser login')
    if (clientSecretKey && (!/^[A-Z][A-Z0-9_]*$/.test(clientSecretKey) || ['HOME', 'PATH', 'TASKDESK_KIT_HOME'].includes(clientSecretKey))) throw new Error('--client-secret-key: a key name like ZOOM_OAUTH_CLIENT_SECRET')
    c.oauthClient = { id: clientId, ...(clientSecretKey ? { secret: `\${${clientSecretKey}}` } : {}) }
  }
  for (const k of ['env', 'headers']) if (c[k] && !Object.keys(c[k]).length) delete c[k]
  // A level from the start (`protect move`: "Asks you"), so it is never registered for sessions in between.
  if (level && level !== 'free') c.level = level
  const connectors = loadConnectors()
  if (email) {
    const wantEmail = email.trim().toLowerCase()
    const normUrl = u => (typeof u === 'string' ? u.trim().replace(/\/+$/, '').toLowerCase() : '')
    const sameService = other =>
      (c.recipe && other.recipe === c.recipe) ||
      (c.registryName && other.registryName === c.registryName) ||
      (c.url && other.url && normUrl(c.url) === normUrl(other.url))
    for (const [otherName, other] of Object.entries(connectors)) {
      if (otherName === name || !sameService(other)) continue
      const existingEmail = (other.email || (accountEnv ? other.env?.[accountEnv] : '') || '').trim().toLowerCase()
      if (existingEmail && existingEmail === wantEmail) {
        throw new Error(`${email} is already added as "${otherName}".`)
      }
    }
  }
  connectors[name] = c
  save(connectors)
  dropGatewayLogin(name, c.url)
  if (!noPrompt && !ensureSecrets(c, help)) {
    log(`Saved ${name}; missing key(s): ${missingSecrets(c).join(', ')}. Set them with taskdesk secret set NAME, then taskdesk apply.`)
    return name
  }
  if (blockers(c).length) {
    log(`Saved ${name}; waits for: ${blockers(c).join(', ')}`)
    return name
  }
  register(name, c)
  log(`+ ${name} (${describe(c)})`)
  for (const l of applyPluginServersQuietly()) log(`  ${l}`)
  if (note) log(`  ${note}`)
  if (c.trust === 'community' || c.trust === 'proxy') log(`  Note: published by ${c.registryName?.split('/')[0]}, not by the service itself.`)
  if (c.login === 'login' || c.login === 'unknown') log(`  Log in once: Taskdesk › Connectors → Sign in (or in Claude Code: /mcp → ${name} → Authenticate). The login stays on this machine.`)
  if (c.login === 'own-app' && !c.oauthClient) log(`  This service doesn't let apps register themselves, so the login needs an OAuth app of your own. See docs/connectors.md#own-oauth-app, or use a recipe if there is one (taskdesk search ${name}).`)
  if (c.login === 'cimd' && !c.oauthClient) log(`  This service takes a client metadata document (CIMD) instead of registering apps: publish one that names your sign-in's redirect at a public https address, then add the connector with --client-id <that address>. See docs/connectors.md#client-metadata-document.`)
  return name
}

// The gateway's sign-in (lib/gateway.mjs) is kept by name. A leftover under the new name is not this connector's.
function renameGatewayLogin(from, to) {
  const file = path.join(CONFIG_DIR, 'gateway-logins.json')
  const all = readJson(file, {})
  if (!all[from] && !all[to]) return false
  const login = all[from]
  delete all[from]
  delete all[to]
  if (login) all[to] = login
  writeJson(file, all)
  return Boolean(login)
}

/**
 * Renames a connector (e.g. notion → notion-acme) without losing its login: the new name is
 * registered first, the OAuth login is carried over (it is keyed by name and URL), then the old
 * name goes. Keys stay where they are.
 */
export function renameConnector(from, to) {
  const all = loadConnectors()
  const c = all[from]
  if (!c) throw new Error(`No connector ${from}. See: taskdesk list`)
  if (all[to]) throw new Error(`${to} exists already.`)
  if (!NAME_RULE.test(to)) throw new Error('Use lower-case letters, digits and dashes.')
  const logins = savedLogins(from)
  const moved = Object.fromEntries(Object.entries(logins).map(([k, v]) => [`${to}|${k.split('|')[1]}`, v]))
  const base = c.recipe ?? from
  all[to] = { ...c, ...(c.env ? { env: { ...c.env } } : {}) }
  // A Microsoft 365 connector keeps its cache in ms365/<name>/; rename moves it so reusing the old name never collides.
  if (c.recipe === 'ms365' && c.env) {
    const oldDir = path.join(CONFIG_DIR, 'ms365', from)
    const newDir = path.join(CONFIG_DIR, 'ms365', to)
    const nextPaths = ms365Paths(to)
    let movedDir = false
    for (const k of ['MS365_MCP_TOKEN_CACHE_PATH', 'MS365_MCP_SELECTED_ACCOUNT_PATH']) {
      if (c.env[k] && path.dirname(expandKitPath(c.env[k])) === oldDir) {
        all[to].env[k] = nextPaths[k]
        movedDir = true
      }
    }
    if (movedDir && fs.existsSync(oldDir) && !fs.existsSync(newDir)) {
      fs.mkdirSync(path.dirname(newDir), { recursive: true, mode: 0o700 })
      fs.renameSync(oldDir, newDir)
    }
  }
  // A sealed sign-in stays sealed: Taskdesk keeps it under the connector's name and moves it to the new one on its
  // next read (server/connseal.ts sealWaiting), found by the names the connector had (`was`, newest last).
  if (c.sealed) all[to].was = [...(c.was ?? []).filter(n => n !== to), from].slice(-5)
  if (!c.account && to.startsWith(`${base}-`)) all[to].account = to.slice(base.length + 1)
  delete all[from]
  save(all)
  const gatewayLogin = renameGatewayLogin(from, to)
  renameSignin(from, to)
  const registered = !blockers(c).length
  if (registered) register(to, all[to])
  if (Object.keys(moved).length) restoreLogins(moved)
  unregister(from)
  // Removing the old name must not take the carried-over login with it.
  if (Object.keys(moved).length && !Object.keys(savedLogins(to)).length) restoreLogins(moved)
  return { registered, login: gatewayLogin || Object.keys(moved).length > 0 }
}

/**
 * One GitHub connector per person, signed in with the GitHub App's token (lib/github.mjs): adds or updates `github`,
 * and removes every other connector to GitHub's MCP server with the keys only they used (a personal access token
 * reaches every repository; the app's token only the picked ones). Runs after `taskdesk github login` and with each
 * refresh, so it is idempotent and quiet. Returns { added, updated, removed: [names], keys: [deleted key names] }.
 */
export function adoptGithubConnector({ load = loadConnectors, store = save, reg = c => register(CONNECTOR_NAME, c), unreg = unregister, delKey = deleteSecret } = {}) {
  const all = load()
  const had = all[CONNECTOR_NAME]
  // Its level (Asks you, Never for agents) is the person's: a refresh keeps it.
  const want = { ...appConnector(), ...(had?.level ? { level: had.level } : {}) }
  const updated = !!had && JSON.stringify(had) !== JSON.stringify(want)
  const removed = Object.keys(all).filter(n => n !== CONNECTOR_NAME && isGithubMcp(all[n]))
  if (had && !updated && !removed.length) return { added: false, updated: false, removed: [], keys: [] }
  const oldKeys = new Set([...removed.flatMap(n => secretsOf(all[n])), ...(updated ? secretsOf(had) : [])])
  for (const n of removed) delete all[n]
  all[CONNECTOR_NAME] = want
  for (const c of Object.values(all)) for (const k of secretsOf(c)) oldKeys.delete(k)
  store(all)
  reg(want)
  for (const n of removed) unreg(n)
  const keys = [...oldKeys].filter(k => delKey(k))
  return { added: !had, updated, removed, keys }
}

/**
 * A connector's level, as for passwords and secrets (docs/connectors.md "Levels"): "Fills at once" (free, the default),
 * "Asks you" (`level: 'approval'`: not in ~/.claude.json and not in the gateway's list; a task gets it only through
 * Taskdesk's approval endpoint, and the gateway runs a call only with approval headers (set by Taskdesk; it checks they are there); its key or sign-in stays
 * where it is) or "Never for agents" (`level: 'never'`: turned off for agents; the gateway refuses every call).
 * A protected connector (its sign-in on the phone) keeps its level in Taskdesk (server/vault.ts).
 */
export const LEVELS = ['free', 'approval', 'never']
export const offForAgents = c => c?.level === 'never'
/** "Asks you" for a connector whose key or sign-in the kit keeps (a protected one asks by its nature). */
export const asksFirst = c => c?.level === 'approval' && !c.protected

/** Sets a connector's level and registers it again (or takes it out of Claude Code). Returns the new level. */
export function setLevel(name, level, { load = loadConnectors, store = save, reg = register, unreg = unregister } = {}) {
  if (!LEVELS.includes(level)) throw new Error(`level: ${LEVELS.join(', ')}`)
  const all = load()
  const c = all[name]
  if (!c) throw new Error(`No connector ${name}`)
  if (c.protected) throw new Error(`${name} keeps its sign-in on your phone: its level is set in Taskdesk › Connectors`)
  if (level === 'free') {
    delete c.level
    // At "Fills at once" nothing is sealed (lib/credseal.mjs): its sign-in is here in the clear, or it needs a new one.
    delete c.sealed
    delete c.was
  } else c.level = level
  store(all)
  if (level !== 'free') unreg(name)
  else if (!blockers(c).length) reg(name, c)
  return level
}

/**
 * The gateway keeps a connector's sign-in by name (lib/gateway.mjs, gateway-logins.json), but it was made at one
 * address: it goes with the connector, and when the name gets another address (`url`: the one it may stay for).
 * Else the gateway would send that token to whatever is added under the name next.
 */
function dropGatewayLogin(name, url) {
  const file = path.join(CONFIG_DIR, 'gateway-logins.json')
  const all = readJson(file, {})
  if (!all[name] || (url && (all[name].serverUrl ?? '').replace(/\/+$/, '') === url.replace(/\/+$/, ''))) return
  delete all[name]
  writeJson(file, all)
}

export function removeConnector(name) {
  const connectors = loadConnectors()
  const prev = connectors[name]
  const existed = name in connectors
  delete connectors[name]
  save(connectors)
  dropGatewayLogin(name)
  if (prev?.recipe === 'ms365' && prev.env?.MS365_MCP_TOKEN_CACHE_PATH) {
    const ownDir = path.join(CONFIG_DIR, 'ms365', name)
    const cacheDir = path.dirname(expandKitPath(prev.env.MS365_MCP_TOKEN_CACHE_PATH))
    const shared = Object.values(connectors).some(o => o.env?.MS365_MCP_TOKEN_CACHE_PATH && path.dirname(expandKitPath(o.env.MS365_MCP_TOKEN_CACHE_PATH)) === ownDir)
    if (cacheDir === ownDir && !shared) fs.rmSync(ownDir, { recursive: true, force: true })
  }
  const gone = unregister(name) || existed
  for (const l of applyPluginServersQuietly()) console.log(l)
  return gone
}

/**
 * Fills in where older connectors come from and how they log in (matched by URL against the recipes
 * and Anthropic's directory), so `doctor` and `list` can show it. Changes nothing Claude Code sees.
 */
export async function annotate() {
  const connectors = loadConnectors()
  let dir = []
  try {
    dir = await directory()
  } catch {}
  const recipeUrls = Object.fromEntries(Object.entries(recipes()).filter(([, r]) => r.server?.url).map(([id, r]) => [r.server.url, id]))
  let changed = false
  await Promise.all(
    Object.values(connectors).map(async c => {
      if (c.source === 'url' && c.url && recipeUrls[c.url]) Object.assign(c, { source: 'recipe', recipe: recipeUrls[c.url] }), (changed = true)
      if (!c.registryName && c.url && c.source !== 'recipe') {
        const e = dir.find(d => d.url === c.url || d.url.replace(/\/$/, '') === c.url.replace(/\/$/, ''))
        if (e) Object.assign(c, { source: 'directory', registryName: e.registryName, title: e.title }), (changed = true)
      }
      if (!c.trust) {
        c.trust = c.source === 'recipe' ? 'tested' : c.registryName ? dirTrust({ registryName: c.registryName, title: c.title ?? '', url: c.url }) : undefined
        if (c.trust) changed = true
      }
      if (c.type !== 'stdio' && !secretsOf(c).length && !c.login) (c.login = await loginMethod(c.url)), (changed = true)
    }),
  )
  if (!changed) return connectors
  // The waits above take seconds: read the file again and add only what was filled in, so a level, a removal or an
  // add another process made meanwhile (Settings › Connectors) stays (#2737).
  const fresh = loadConnectors()
  for (const [name, c] of Object.entries(fresh)) {
    const a = connectors[name]
    if (a?.url === c.url) for (const k of ANNOTATED) if (a[k] !== undefined) c[k] = a[k]
  }
  save(fresh)
  return fresh
}
const ANNOTATED = ['source', 'recipe', 'registryName', 'title', 'trust', 'login']

/**
 * Brings connectors made from a recipe up to date with recipes.json: command, arguments (the pinned
 * package version) and plain settings in env. Key placeholders (${…}) stay as they are, so account
 * suffixes survive. Returns the names that changed.
 */
export function refreshFromRecipes() {
  const connectors = loadConnectors()
  const all = recipes()
  const changed = []
  for (const [name, c] of Object.entries(connectors)) {
    const srv = all[c.recipe]?.server
    if (!srv || srv.type !== c.type) continue
    const before = JSON.stringify(c)
    if (srv.type === 'stdio') {
      if (srv.command) c.command = srv.command
      if (srv.args) c.args = [...srv.args]
      if (srv.launchArgs) c.launchArgs = JSON.parse(JSON.stringify(srv.launchArgs))
      for (const [k, v] of Object.entries(srv.env ?? {})) if (!/\$\{/.test(String(v))) (c.env ??= {})[k] = v
    } else if (srv.url) c.url = srv.url
    if (JSON.stringify(c) !== before) changed.push(name)
  }
  if (changed.length) save(connectors)
  return changed
}

/** Registers every saved connector whose keys are present; returns [registered, skipped]. */
export function applyAll() {
  const done = []
  const skipped = []
  for (const [name, c] of Object.entries(loadConnectors())) {
    const missing = blockers(c)
    if (missing.length) {
      skipped.push([name, missing])
      continue
    }
    const r = register(name, c)
    if (r === 'deferred') skipped.push([name, [SETUP_BY_HAND]])
    else if (r) done.push(name)
  }
  // Plugin connectors these connectors cover (lib/plugins.mjs): third, so callers that take two still work.
  return [done, skipped, applyPluginServersQuietly()]
}

/**
 * The headers for the gateway: its key, and on the Taskdesk network (the gateway is the desktop app's proxy,
 * lib/meshlive.mjs) the proxy's secret, read at every call (Claude Code runs the helper at each connect; the secret
 * changes with every start of the app).
 */
export function gatewayHeaders(token, { url = serverMode(), live = readLive() } = {}) {
  // The app's proxy address with no running app behind it: whatever listens there now must not get the key.
  if (!mayCall(url, live)) throw new Error('taskdesk: the gateway is the desktop app\'s Taskdesk network; open the desktop app')
  return { Authorization: `Bearer ${token}`, ...proxyHeaders(url, live) }
}

/**
 * headersHelper: prints the connector's headers as JSON. `gateway`: the headers for this person's own gateway
 * (`taskdesk headers <name> --gateway`), whatever the connector is here: a Taskdesk server points a session at the
 * gateway also for connectors this kit runs itself (a fresh scheduled run, a folder rule), and the gateway only
 * takes its bearer key.
 */
export function printHeaders(name, { gateway = false } = {}) {
  if (gateway || viaGateway(loadConnectors()[name] ?? {})) {
    const token = getSecret(GATEWAY_TOKEN) ?? fail(`taskdesk: key ${GATEWAY_TOKEN} missing`, 3)
    let headers
    try {
      headers = gatewayHeaders(token)
    } catch (e) {
      fail(e.message, 3)
    }
    return process.stdout.write(JSON.stringify(headers))
  }
  const c = loadConnectors()[name] ?? fail(`taskdesk: no connector ${name}`, 2)
  const headers = {}
  for (const [k, v] of Object.entries(c.headers ?? {})) headers[k] = fill(v, n => getSecret(n) ?? fail(`taskdesk: key ${n} missing`, 3))
  process.stdout.write(JSON.stringify(headers))
}

/** Per-connector file paths for Microsoft 365, so sibling accounts never share or overwrite one cache. */
export function ms365Paths(name) {
  return {
    MS365_MCP_TOKEN_CACHE_PATH: `\${TASKDESK_KIT_HOME}/ms365/${name}/token-cache.json`,
    MS365_MCP_SELECTED_ACCOUNT_PATH: `\${TASKDESK_KIT_HOME}/ms365/${name}/selected-account.json`,
  }
}

const expandKitPath = v => String(v ?? '').replaceAll('${HOME}', HOME).replaceAll('${TASKDESK_KIT_HOME}', CONFIG_DIR)

/** Saves `id` as the Microsoft app of ms365 connector `name` (its sign-in is bound to it from now on); returns it. */
export function pinMs365Client(name, id) {
  const all = loadConnectors()
  if (all[name]) {
    ;(all[name].env ??= {}).MS365_MCP_CLIENT_ID = id
    save(all)
  }
  return id
}

/** Starts a local (stdio) connector with its keys in the environment. */
export function runServer(name) {
  const c = loadConnectors()[name] ?? fail(`taskdesk: no connector ${name}`, 2)
  if (c.type !== 'stdio') fail(`taskdesk: ${name} is not a local server`, 2)
  // A Google account past its maximum age starts without its sign-in (signin.mjs deletes the token file).
  signinState(name, c)
  // A protected connector runs only inside an approval: the gateway passes that approval's access in
  // TASKDESK_KIT_GRANT_ENV (lib/protected.mjs), it needs no key from the store.
  // A sealed connector's approval (lib/credseal.mjs, the gateway's sealedCall) brings its keys along: they are at
  // "Asks you" in the vaults, which open only with that approval.
  let grantKeys = {}
  try {
    grantKeys = c.sealed ? JSON.parse(process.env.TASKDESK_KIT_GRANT_KEYS || '{}') : {}
  } catch {}
  const lookup = n => (typeof grantKeys[n] === 'string' ? grantKeys[n] : null) ?? getSecret(n) ?? (c.protected ? '' : fail(`taskdesk: key ${n} missing (taskdesk secret set ${n})`, 3))
  const env = { ...process.env }
  delete env.TASKDESK_KIT_GRANT_ENV
  delete env.TASKDESK_KIT_GRANT_KEYS
  delete env.TASKDESK_GOOGLE_LOGIN_DIR
  delete env.TASKDESK_MS365_LOGIN_DIR
  // The desktop app may start this without the shell's PATH; make Homebrew, ~/.local/bin and node findable.
  env.PATH = [path.dirname(NODE), '/opt/homebrew/bin', '/usr/local/bin', path.join(process.env.HOME ?? '', '.local', 'bin'), env.PATH].filter(Boolean).join(':')
  for (const [k, v] of Object.entries(c.env ?? {})) env[k] = fill(v, lookup)
  // A browser login gets a private subdirectory. A different Google account must never replace a sibling's token.
  const loginDir = process.env.TASKDESK_GOOGLE_LOGIN_DIR
  if (loginDir && googleAccount(c)) {
    if (!/^\.login-[a-zA-Z0-9]{6}$/.test(loginDir)) fail('taskdesk: invalid Google sign-in folder', 2)
    env.WORKSPACE_MCP_CREDENTIALS_DIR = path.join(env.WORKSPACE_MCP_CREDENTIALS_DIR, loginDir)
  }
  const msLoginDir = process.env.TASKDESK_MS365_LOGIN_DIR
  if (msLoginDir && c.recipe === 'ms365' && !c.protected && env.MS365_MCP_TOKEN_CACHE_PATH) {
    if (!/^\.login-[a-zA-Z0-9]{6}$/.test(msLoginDir)) fail('taskdesk: invalid Microsoft sign-in folder', 2)
    const stageDir = path.join(path.dirname(env.MS365_MCP_TOKEN_CACHE_PATH), msLoginDir)
    env.MS365_MCP_TOKEN_CACHE_PATH = path.join(stageDir, 'token-cache.json')
    if (env.MS365_MCP_SELECTED_ACCOUNT_PATH) env.MS365_MCP_SELECTED_ACCOUNT_PATH = path.join(stageDir, 'selected-account.json')
  }
  // An open Microsoft connector not signed in yet signs in through Taskdesk's own Entra app (lib/msclient.mjs).
  const ms = ms365Pin(c, env, { fresh: Boolean(msLoginDir) })
  if (ms) env.MS365_MCP_CLIENT_ID = msLoginDir ? ms : pinMs365Client(name, ms)
  if (c.protected || c.sealed) {
    let grant = {}
    try {
      grant = JSON.parse(process.env.TASKDESK_KIT_GRANT_ENV || '{}')
    } catch {}
    for (const [k, v] of Object.entries(grant)) if (typeof v === 'string') env[k] = v
  }
  let args = [...(c.args ?? []), ...launchArgs(name, c, env)].map(a => fill(a, lookup))
  // Google with Taskdesk Cloud's own client: ask Google for exactly the scopes that app is verified for, and offer
  // only the tools they run (lib/google-scopes.py, docs/cloud-clients.md).
  const gscopes = cloudScopes(c, env)
  const scoped = gscopes && c.command === 'uvx' ? launcherArgs(args, gscopes) : null
  if (scoped) {
    args = scoped
    env.TASKDESK_GOOGLE_SCOPES = gscopes.join(' ')
  }
  // `npx -y pkg@1.2.3` keeps an npm process (~40-150 MB) alive next to the server; start the installed bin instead.
  const direct = c.command === 'npx' ? npxBin(args) : null
  // With the exec helper (Linux, a server: scripts/install-server.sh) this process becomes the server: no Node process
  // of ~55 MB stays in front of each connector. The helper first undoes what Node leaves (non-blocking stdio, ignored
  // signals; native/go/cmd/taskdesk-exec). Without it, this process stays the parent as before.
  const run = direct ?? { command: c.command, args }
  const helper = execHelper(process.env) // never from a connector's own env
  if (helper) process.execve(helper, [helper, run.command, ...run.args], env)
  const child = direct ? spawn(direct.command, direct.args, { env, stdio: 'inherit' }) : spawn(c.command, args, { env, stdio: 'inherit' })
  // A command that is not there (npx, uvx not installed): one clear line instead of a crash with a stack trace.
  child.on('error', e => fail(`taskdesk: ${name}: could not start ${direct?.command ?? c.command} (${e.code ?? e.message})`, 127))
  child.on('exit', code => process.exit(code ?? 1))
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig))
}

/** The exec helper to hand over to, or null: Linux only, Node with process.execve, the helper installed (an executable
 *  file: a failed execve aborts Node instead of throwing), and not turned off with TASKDESK_RUN_EXEC=0. */
export function execHelper(env, { platform = process.platform, can = typeof process.execve === 'function', paths = [env.TASKDESK_EXEC_HELPER, '/usr/local/libexec/taskdesk-exec'] } = {}) {
  if (platform !== 'linux' || !can || env.TASKDESK_RUN_EXEC === '0') return null
  for (const f of paths) {
    if (!f || !path.isAbsolute(f)) continue
    try {
      fs.accessSync(f, fs.constants.X_OK)
      if (fs.statSync(f).isFile()) return f
    } catch {}
  }
  return null
}

/**
 * `launchArgs: { check, args }`: args that only a newly launched shared daemon accepts (cua-driver's
 * `--grant`). `command …check` exits 0 while the daemon runs; then they are left out. When none runs,
 * the first session (a lock in the cache dir) passes them; sessions that start at the same moment wait
 * up to `waitMs` for that daemon, so they do not pass them too and fail.
 * `launchArgs.start` (argv): how the first session starts the daemon itself, for flags the MCP command cannot
 * pass on (cua-driver's `serve --no-overlay`). Once it runs, nothing is added; if it does not come up within
 * `waitMs`, the args are passed as before and the MCP command starts the daemon.
 */
export function launchArgs(name, c, env, { lockDir = path.join(CACHE_DIR, `${name}.launch`), waitMs = 15000, staleMs = 30000 } = {}) {
  const l = c.launchArgs
  if (!l?.args?.length) return []
  const running = () => spawnSync(c.command, l.check ?? [], { env, stdio: 'ignore', timeout: 5000 }).status === 0
  if (running()) return []
  try {
    fs.mkdirSync(path.dirname(lockDir), { recursive: true })
    // A stale lock is renamed first, so two sessions cannot both remove it and both win.
    if (Date.now() - (fs.statSync(lockDir, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > staleMs) {
      const old = `${lockDir}.${process.pid}`
      fs.renameSync(lockDir, old)
      fs.rmSync(old, { recursive: true, force: true })
    }
    fs.mkdirSync(lockDir)
  } catch {
    return waitFor(running, waitMs) ? [] : l.args
  }
  if (Array.isArray(l.start) && l.start.length) {
    const r = spawnSync(l.start[0], l.start.slice(1), { env, stdio: 'ignore', timeout: 10000 })
    if (r.status === 0 && waitFor(running, waitMs)) return []
  }
  return l.args
}

/** Waits up to `ms` for `ok()`; true once it holds. Blocks: this runs before the server starts. */
function waitFor(ok, ms) {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250)
    if (ok()) return true
  }
  return false
}

/**
 * The bin npx already installed for `npx [-y] pkg@version args…`, so it can start without npm.
 * Only an exact version that npx installed before (~/.npm/_npx); else null and npx runs as usual.
 */
export function npxBin(args, root = path.join(HOME, '.npm', '_npx')) {
  let i = 0
  while (args[i] === '-y' || args[i] === '--yes') i++
  const spec = args[i]
  const m = spec && /^(@?[^@\s]+)@(\d+\.\d+\.\d+[^\s]*)$/.exec(spec)
  if (!m || args.slice(i + 1).some(a => a === '-p' || a === '--package' || a.startsWith('--package='))) return null
  const [, name, version] = m
  let dirs = []
  try {
    dirs = fs.readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name)
  } catch {
    return null
  }
  for (const d of dirs) {
    const dir = path.join(root, d)
    // npm 9 names the spec in `_npx.packages`; npm 10 only writes `dependencies: { name: "^1.2.3" }`. The installed
    // version below must still be exactly the pinned one.
    const meta = readJson(path.join(dir, 'package.json'), {})
    const dep = meta.dependencies?.[name]
    if (!meta._npx?.packages?.includes(spec) && !['', '^', '~', '='].some(p => dep === `${p}${version}`)) continue
    const pkg = readJson(path.join(dir, 'node_modules', name, 'package.json'), null)
    if (pkg?.version !== version) continue
    const bins = typeof pkg.bin === 'string' ? { [name.split('/').pop()]: pkg.bin } : pkg.bin ?? {}
    const keys = Object.keys(bins)
    const bin = keys.length === 1 ? keys[0] : keys.find(k => k === name.split('/').pop())
    const file = bin && path.join(dir, 'node_modules', '.bin', bin)
    if (file && fs.existsSync(file)) return { command: file, args: args.slice(i + 1) }
  }
  return null
}
