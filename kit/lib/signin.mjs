// Google account connectors (recipe google, workspace-mcp) keep their sign-in in a token file on this machine. A
// connector can be signed in for at most N days (`taskdesk max-age <name> <days>`): when that has passed, the kit
// deletes the token file and the connector reports signedIn false, so Taskdesk shows "Sign in again" and tells the
// person. It never calls Google's revoke endpoint: the same OAuth project holds the iPhone's protected sign-ins, and a
// revoke ends those too.
//
// signins.json (next to connectors.json, so `export-to` and recipe updates leave it alone):
//   { "<connector>": { "maxAgeDays": 7, "signedInAt": "<ISO>" } }
// signedInAt is written when `taskdesk login` signed in through the browser; the token file's mtime is no use,
// workspace-mcp rewrites the file on every access-token refresh.
import fs from 'node:fs'
import path from 'node:path'
import { CONFIG_DIR, HOME, readJson, writeJson } from './util.mjs'

const DAY = 24 * 3600_000
const file = dir => path.join(dir, 'signins.json')

export const loadSignins = (dir = CONFIG_DIR) => readJson(file(dir), {})
function update(name, change, dir) {
  const all = loadSignins(dir)
  const next = { ...all[name], ...change }
  for (const [k, v] of Object.entries(next)) if (v === undefined) delete next[k]
  if (Object.keys(next).length) all[name] = next
  else delete all[name]
  writeJson(file(dir), all)
  return all[name] ?? {}
}

/** `taskdesk rename`: the max-age limit and the sign-in time go with the connector. */
export function renameSignin(from, to, dir = CONFIG_DIR) {
  const all = loadSignins(dir)
  if (!all[from]) return
  all[to] = all[from]
  delete all[from]
  writeJson(file(dir), all)
}

export const emailOf = c => c?.email ?? c?.env?.USER_GOOGLE_EMAIL
export const ms365EmailOf = c => c?.email ?? c?.env?.MS365_MCP_EXPECTED_USERNAME

/** A Google account whose sign-in lives in a token file here (not a protected one: that sign-in is on the iPhone). */
export const googleAccount = c => Boolean(c && c.recipe === 'google' && c.type === 'stdio' && !c.protected && emailOf(c) && c.env?.WORKSPACE_MCP_CREDENTIALS_DIR)

/** A Microsoft 365 account whose sign-in lives in a token cache here (not a protected one: that sign-in is on the iPhone). */
export const ms365Account = c => Boolean(c && c.recipe === 'ms365' && c.type === 'stdio' && !c.protected && c.env?.MS365_MCP_TOKEN_CACHE_PATH)

/** The connector's token file (workspace-mcp: <credentials dir>/<email>.json), or null. */
export function tokenFile(c, dir = CONFIG_DIR) {
  if (!googleAccount(c)) return null
  const email = emailOf(c)
  if (/[/\\]|^\.\.?$/.test(email)) return null
  const d = String(c.env.WORKSPACE_MCP_CREDENTIALS_DIR).replaceAll('${HOME}', HOME).replaceAll('${TASKDESK_KIT_HOME}', dir)
  return path.join(d, `${email}.json`)
}

/** The Microsoft 365 connector's token cache file, or null. */
export function ms365TokenFile(c, dir = CONFIG_DIR) {
  if (!ms365Account(c)) return null
  return String(c.env.MS365_MCP_TOKEN_CACHE_PATH).replaceAll('${HOME}', HOME).replaceAll('${TASKDESK_KIT_HOME}', dir)
}

/** Whether an MSAL token cache holds a refresh token for `expected` (when given) or any account. */
export function ms365AccountMatch(cache, expected) {
  if (!cache || typeof cache !== 'object') return null
  const refreshTokens = Object.values(cache.RefreshToken ?? {}).filter(e => e && typeof e === 'object' && e.secret && e.client_id)
  if (!refreshTokens.length) return null
  const accounts = Object.values(cache.Account ?? {}).filter(a => a && typeof a === 'object')
  const named = accounts.filter(a => typeof a.username === 'string' && a.username.trim())
  const want = typeof expected === 'string' ? expected.trim().toLowerCase() : ''
  if (want && named.length) {
    const acct = named.find(a => a.username.trim().toLowerCase() === want)
    if (!acct) return null
    const matched = acct.home_account_id ? refreshTokens.filter(e => !e.home_account_id || e.home_account_id === acct.home_account_id) : refreshTokens
    return matched.length ? { account: acct, refreshTokens: matched } : null
  }
  return { account: named[0] ?? null, refreshTokens }
}

/** The Microsoft 365 connector's sign-in state: { signedIn, signedInAt? }, or null for another connector. */
export function ms365SigninState(name, c, { dir = CONFIG_DIR } = {}) {
  const file = ms365TokenFile(c, dir)
  if (!file) return null
  const cache = readJson(file, null)
  const signedIn = Boolean(ms365AccountMatch(cache, ms365EmailOf(c)))
  const s = loadSignins(dir)[name] ?? {}
  return { signedIn, ...(s.signedInAt ? { signedInAt: s.signedInAt } : {}) }
}

/** `taskdesk max-age <name> <days|off>`; days 1-365. */
export function setMaxAge(name, days, dir = CONFIG_DIR) {
  return update(name, { maxAgeDays: days ?? undefined }, dir)
}

/** Records a browser sign-in (login.mjs), or the given time (`max-age … --signed-in-at`). */
export function recordSignin(name, at = new Date(), dir = CONFIG_DIR) {
  return update(name, { signedInAt: new Date(at).toISOString() }, dir)
}

/**
 * The connector's sign-in: { signedIn, signedInAt?, maxAgeDays?, expiresAt? }, or null for one that is no Google
 * account. Past its maximum age the token file goes (expired: true once). A token file without a recorded sign-in
 * (copied by export-to, or from before this setting) starts its clock now.
 */
export function signinState(name, c, { dir = CONFIG_DIR, now = Date.now() } = {}) {
  const token = tokenFile(c, dir)
  if (!token) return null
  let s = loadSignins(dir)[name] ?? {}
  let signedIn = fs.existsSync(token)
  if (signedIn && s.maxAgeDays && !s.signedInAt) s = recordSignin(name, now, dir)
  const at = Date.parse(s.signedInAt ?? '')
  const expiresAt = s.maxAgeDays && Number.isFinite(at) ? new Date(at + s.maxAgeDays * DAY).toISOString() : undefined
  let expired = false
  if (signedIn && expiresAt && Date.parse(expiresAt) <= now) {
    fs.rmSync(token, { force: true })
    signedIn = false
    expired = true
  }
  return { signedIn, ...(s.signedInAt ? { signedInAt: s.signedInAt } : {}), ...(s.maxAgeDays ? { maxAgeDays: s.maxAgeDays } : {}), ...(expiresAt ? { expiresAt } : {}), ...(expired ? { expired } : {}) }
}
