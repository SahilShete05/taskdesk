// Keys live in the macOS Keychain (generic passwords, service "taskdesk"), never in a file.
// On Linux (a server, e.g. a person's user on a Taskdesk server) there is no Keychain: keys go into one file only that user
// can read (~/.config/taskdesk/secrets.json, mode 600, its folder 700), and Claude Code's own login and its
// connector logins (mcpOAuth) live in ~/.claude/.credentials.json, as Claude Code keeps them there.
// TASKDESK_KIT_SECRETS=file uses the file store on macOS too (tests).
//
// Since the move into Taskdesk's vaults (docs/secrets.md): once Taskdesk has linked this kit (TASKDESK_KIT_VAULT in the
// store above), every key is read and written in the person's vaults through the service (vaultlink.mjs), at the
// key's level. The store above then keeps only the kit's own entries (the link, the gateway key) and, read only, the
// copies from before the move; a key is read from there only while Taskdesk does not answer or has not moved it yet,
// and never when the vaults keep it above "Fills at once", with a newer value or deleted (those copies are deleted).
// The service itself uses this file in its own process with setLocalOnly() (it reads its vaults directly).
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { CONFIG_DIR, HOME, readJson, tryRun, writeJson } from './util.mjs'
import { APP_TOKEN_KEY, appTokenAt } from './github.mjs'
import { builtinSecret } from './googleclient.mjs'
import { LINK_NAME, callLink, parseLink } from './vaultlink.mjs'

const SERVICE = 'taskdesk'
let MAC = process.platform === 'darwin' && process.env.TASKDESK_KIT_SECRETS !== 'file'
/** macOS `security` (replaceable in tests: a fake Keychain, _setKeychain). */
let security = (args) => tryRun('security', args)
/** For tests: a fake `security` ({ ok, out, err } like tryRun) and the Keychain backend on any platform; null: back. */
export function _setKeychain(run) {
  MAC = run ? true : process.platform === 'darwin' && process.env.TASKDESK_KIT_SECRETS !== 'file'
  security = run ?? ((args) => tryRun('security', args))
}
/** Where the keys are: "keychain" (macOS) or "file". */
export const secretBackend = () => (MAC ? 'keychain' : 'file')
export const STORE = path.join(CONFIG_DIR, 'secrets.json')
const CLAUDE_CREDS = path.join(HOME, '.claude', '.credentials.json')

// Linux file store: { "<service>": { "<account>": "<value>" } }; Claude Code's login item maps to its own file.
const fileRead = (service, account) =>
  service === 'Claude Code-credentials' ? (readJson(CLAUDE_CREDS, null) ? JSON.stringify(readJson(CLAUDE_CREDS)) : null) : (readJson(STORE, {})[service]?.[account] ?? null)
function saveStore(all) {
  fs.mkdirSync(path.dirname(STORE), { recursive: true, mode: 0o700 })
  fs.chmodSync(path.dirname(STORE), 0o700)
  writeJson(STORE, all)
}
function fileWrite(service, account, value) {
  if (service === 'Claude Code-credentials') return writeJson(CLAUDE_CREDS, JSON.parse(value))
  const all = readJson(STORE, {})
  all[service] = { ...all[service], [account]: value }
  saveStore(all)
  touchMeta(service, account)
}
function fileDelete(service, account) {
  if (service === 'Claude Code-credentials') {
    const had = fs.existsSync(CLAUDE_CREDS)
    fs.rmSync(CLAUDE_CREDS, { force: true })
    return had
  }
  const all = readJson(STORE, {})
  if (all[service]?.[account] === undefined) return false
  delete all[service][account]
  if (!Object.keys(all[service]).length) delete all[service]
  saveStore(all)
  touchMeta(service, account, null)
  return true
}

// ---------- Metadata (no values): when a key was stored, and its last check ----------

/** { "<service>": { "<account>": { updatedAt, check?: { ok, at, detail } } } }, 600 next to the store. */
export const META = path.join(CONFIG_DIR, 'secrets-meta.json')
export const readMeta = () => readJson(META, {})
/** patch null: forget the entry; else merge it in (updatedAt now when the patch has no check). */
export function touchMeta(service, account, patch = {}) {
  const all = readMeta()
  if (patch === null) {
    if (!all[service]?.[account]) return
    delete all[service][account]
    if (!Object.keys(all[service]).length) delete all[service]
  } else {
    all[service] = { ...all[service], [account]: { ...all[service]?.[account], ...(patch.check ? {} : { updatedAt: new Date().toISOString() }), ...patch } }
  }
  fs.mkdirSync(path.dirname(META), { recursive: true, mode: 0o700 })
  writeJson(META, all)
}

/** A service name for --service (Keychain style: acme-stripe, taskdesk), an account/key name in it. */
export const SERVICE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/
export const ACCOUNT_NAME = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,199}$/
export const DEFAULT_SERVICE = 'taskdesk'
/** Services the kit keeps for itself (accounts, backups, Chrome cookies): never listed, read or written as keys. */
// taskdesk-claude-tokens: the Claude logins the app adds on a computer (server/accounts.ts LOCAL_TOKENS), the app's own.
export const OWN = new Set(['taskdesk-accounts', 'taskdesk-login-backup', 'taskdesk-chrome', 'taskdesk-app', 'taskdesk-test', 'taskdesk-vault', 'taskdesk-claude-tokens'])
export function checkItem(service, name) {
  if (!SERVICE_NAME.test(service) || OWN.has(service)) throw new Error(`Not a service for keys: ${service}`)
  if (!ACCOUNT_NAME.test(name)) throw new Error(`Not a key name: ${name}`)
}
// ---------- The vaults (through the Taskdesk service) ----------

/** The kit's own entries: always in the local store, never in the vaults. */
const INTERNAL = new Set([LINK_NAME, 'TASKDESK_KIT_GATEWAY_TOKEN', APP_TOKEN_KEY])
export const isInternal = (service, name) => service === SERVICE && INTERNAL.has(name)
// No switch to skip the vaults: a key's level must hold for every program of the person (docs/secrets.md).
let localOnly = false
/** The service's own process: its vaults are its own files, never a call to itself. */
export const setLocalOnly = (on = true) => {
  localOnly = on
  resetVaultCache()
}
let linkCache
let callImpl = callLink
const values = new Map()
let listCache = null
const TTL = 30_000
/** Why the last read in the vaults gave nothing (asks the person, never for agents, …), for the command's message. */
let lastWhy = null
export const lastVaultError = () => lastWhy
export function resetVaultCache() {
  linkCache = undefined
  values.clear()
  listCache = null
}
/** For tests: another call function ({ status, body } like callLink). */
export const _setCall = (fn) => {
  callImpl = fn ?? callLink
  resetVaultCache()
}
/** The link Taskdesk wrote, or null (none: the kit works on its own store as before). */
export function vaultLink() {
  if (localOnly) return null
  if (!linkCache) linkCache = parseLink(keychainRead(SERVICE, LINK_NAME))
  return linkCache
}
/** `taskdesk secret link --stdin`: Taskdesk hands over the link (only it knows the key's hash). */
export function setLink(raw) {
  if (!parseLink(raw)) throw new Error('Not a Taskdesk link.')
  keychainWrite(SERVICE, LINK_NAME, raw)
  resetVaultCache()
}
const cacheKey = (service, name) => `${service}/${name}`
const sameLink = (a, b) => a?.url === b?.url && a?.key === b?.key
const call = (path, opts) => {
  const link = vaultLink()
  if (!link) return { status: 0, body: null }
  const r = callImpl(link, path, opts)
  if (r.status === 401 || !fromKitApi(r)) {
    const fresh = parseLink(keychainRead(SERVICE, LINK_NAME))
    if (!sameLink(fresh, link)) resetVaultCache()
    linkCache = fresh
    if (fresh && !sameLink(fresh, link)) return callImpl(fresh, path, opts)
  }
  return r
}
/** An answer of Taskdesk's kit API (server/kitlink.ts marks each one). Anything else (no answer, an older Taskdesk
 *  without it after a rollback, another program on the port) means: not linked right now. */
const fromKitApi = (r) => r?.body?.kitapi === 1

// ---------- What the vaults said about each key (no values), kept while Taskdesk does not answer ----------
//
// A key above "Fills at once", one with a newer value in the vaults, one deleted there, or one whose old copy here
// differs from the vaults' ("conflict"): the old local copy is never read for it, also while Taskdesk does not
// answer, and (except a conflict, which the person settles) it is deleted here. The list's answer brings these
// (`guardsOf`); they are kept in vault-state.json (mode 600) so they hold without an answer.

export const VAULT_STATE = path.join(CONFIG_DIR, 'vault-state.json')
const readState = () => readJson(VAULT_STATE, {})
/** `service/name` → why the old copy is not used: 'approval' | 'never' | 'replaced' | 'conflict' | 'archived'. */
const guardOf = (service, name) => readState().guards?.[cacheKey(service, name)] ?? null
export function guardsOf(items, archived = []) {
  const g = {}
  for (const i of items) {
    const k = cacheKey(i.service, i.name)
    if (i.level === 'approval' || i.level === 'never') g[k] = i.level
    else if (i.replaced) g[k] = 'replaced'
    else if (i.conflict) g[k] = 'conflict'
  }
  for (const k of archived) if (typeof k === 'string' && !g[k]) g[k] = 'archived'
  return g
}
function saveGuards(guards) {
  fs.mkdirSync(path.dirname(VAULT_STATE), { recursive: true, mode: 0o700 })
  writeJson(VAULT_STATE, { at: new Date().toISOString(), guards })
}
/** Deletes the old local copies the guards name (a conflict's stays: the person settles it). Returns how many. */
function tidyLocal(guards) {
  const drop = new Set(Object.entries(guards).filter(([, why]) => why !== 'conflict').map(([k]) => k))
  if (!drop.size) return 0
  let n = 0
  for (const i of listLocalItems()) {
    if (isInternal(i.service, i.name) || !drop.has(cacheKey(i.service, i.name))) continue
    if (keychainDelete(i.service, i.name)) {
      n++
      if (MAC) touchMeta(i.service, i.name, null)
    }
  }
  return n
}
/** Taskdesk changed a key (another level, a new value, deleted): its old copy here goes and is never read again.
 *  The service calls it on a computer (the same user); on a shared server the person's kit runs `secret tidy`. */
export function dropLocalCopy(service, name, why = 'replaced') {
  const state = readState()
  saveGuards({ ...state.guards, [cacheKey(service, name)]: why })
  const had = keychainDelete(service, name)
  if (had && MAC) touchMeta(service, name, null)
  return had
}
const guardMessage = (name, why) =>
  why === 'archived'
    ? `No key ${name} (deleted in Settings › Passwords and keys › Keys).`
    : why === 'conflict'
      ? `${name} has another value in your vaults than the old copy on this computer, and Taskdesk does not answer: start Taskdesk, then pick the right value in Settings › Passwords and keys › Keys.`
      : `${name} is in your vaults${why === 'never' ? ' at "Never for agents"' : why === 'approval' ? ' at "Asks you"' : ' with a newer value'}, and Taskdesk does not answer: start Taskdesk, then run the command again.`

/** A read in the vaults: { value } | { local } (not there, or Taskdesk does not answer: the old copy) | { error }. */
function vaultGet(service, name) {
  if (!vaultLink()) return { local: true }
  const k = cacheKey(service, name)
  const hit = values.get(k)
  if (hit && Date.now() - hit.at < TTL) return { value: hit.value }
  const task = process.env.TASKDESK_TASK
  // The task's own key (server/authz.ts mcpTokenFor, in the session's env): an "Asks you" approval holds for the
  // task whose session has it, not for anyone who knows the task's id. On a shared server it arrives as
  // TASKDESK_MCP_TOKEN, the name the run-as wrapper takes as a secret (server/runas.ts splitEnv).
  const taskKey = process.env.TASKDESK_TASK_KEY || process.env.TASKDESK_MCP_TOKEN
  const r = call('/kitapi/secret/get', { body: { name, service, ...(task ? { task } : {}), ...(task && taskKey ? { taskKey } : {}), by: 'kit' }, timeoutMs: 50_000 })
  if (!fromKitApi(r)) return { local: true }
  if (r.status === 200 && typeof r.body?.value === 'string') {
    values.set(k, { value: r.body.value, at: Date.now() })
    return { value: r.body.value }
  }
  // Deleted in the vaults after the move: the old copy must not come back.
  if (r.status === 404 && r.body?.migrated) return { error: guardMessage(name, 'archived') }
  if (r.status === 404 || r.status === 401) return { local: true }
  return { error: r.body?.error ?? `Taskdesk answered ${r.status} for ${name}.` }
}

/** The vaults' list (names, levels, checks; never a value), cached for a moment; null when not linked or no answer.
 *  Each fresh answer updates the guards and, when they changed, deletes the old copies they name. */
function vaultList({ tidy = false } = {}) {
  if (!vaultLink()) return null
  if (listCache && Date.now() - listCache.at < TTL && !tidy) return listCache.items
  const r = call('/kitapi/secret/list', { method: 'GET' })
  if (r.status !== 200 || !fromKitApi(r) || !Array.isArray(r.body?.items)) return null
  const archived = Array.isArray(r.body.archived) ? r.body.archived : []
  listCache = { items: r.body.items, archived: new Set(archived), at: Date.now() }
  const guards = guardsOf(r.body.items, archived)
  const before = readState().guards
  const changed = JSON.stringify(before ?? null) !== JSON.stringify(guards)
  if (changed) saveGuards(guards)
  listCache.dropped = changed || tidy ? tidyLocal(guards) : 0
  return listCache.items
}
const inVault = (service, name) => (vaultList() ?? []).some((i) => i.service === service && i.name === name)
const archivedInVault = (service, name) => !!listCache?.archived?.has(cacheKey(service, name))

/** `taskdesk secret tidy`: asks the vaults' list now and deletes the old copies it names. Throws when Taskdesk does
 *  not answer. Returns how many copies went. */
export function tidyNow() {
  if (!vaultLink()) return 0
  listCache = null
  if (vaultList({ tidy: true }) === null) throw new Error('Taskdesk does not answer.')
  return listCache.dropped ?? 0
}

/** A key's value: the vaults first (at its level), else the old local copy, unless the vaults said it must not be
 *  used (guards). null with lastVaultError() set when the vaults refused (asks the person, never for agents). */
export function readValue(service, name) {
  lastWhy = null
  if (isInternal(service, name) || OWN.has(service)) return keychainRead(service, name)
  const r = vaultGet(service, name)
  if ('value' in r) return r.value
  if (r.error) {
    lastWhy = r.error
    return null
  }
  const why = guardOf(service, name)
  if (why) {
    lastWhy = guardMessage(name, why)
    return null
  }
  return keychainRead(service, name)
}
/** Like readValue, but a refusal is an error with the reason (for `taskdesk secret get`). */
export function readValueOrThrow(service, name) {
  const v = readValue(service, name)
  if (v === null && lastWhy) throw new Error(lastWhy)
  return v
}
/** Whether a key is there, without reading it (no approval is asked for this). */
export function exists(service, name) {
  if (isInternal(service, name) || !vaultLink()) return service === SERVICE && MAC ? security(['find-generic-password', '-s', SERVICE, '-a', name]).ok : keychainRead(service, name) !== null
  if (vaultList() === null) {
    const why = guardOf(service, name)
    return why ? why !== 'archived' : keychainRead(service, name) !== null
  }
  return inVault(service, name) || (!archivedInVault(service, name) && keychainRead(service, name) !== null)
}
/** Why a store in the vaults failed, for the person. */
function setError(r) {
  const url = vaultLink()?.url ?? 'its address'
  if (r.status === 0) return `Taskdesk does not answer at ${url}, so the key was not stored: keys are kept in your vaults now (Settings › Passwords and keys › Keys). Start Taskdesk (or wait until it is back), then run the command again.`
  if (!fromKitApi(r) || r.status === 401) return `Taskdesk at ${url} does not know this kit's link (an older version, or another Taskdesk), so the key was not stored. Taskdesk renews the link when it starts; run the command again then.`
  return r.body?.error ?? `Taskdesk answered ${r.status}.`
}
/** Stores a value: in the vaults when linked (an error when Taskdesk does not answer), else locally. A stored value
 *  replaces the old local copy: that one goes. */
function writeValue(service, name, value) {
  if (isInternal(service, name) || !vaultLink()) {
    keychainWrite(service, name, value)
    if (MAC) touchMeta(service, name)
    return
  }
  const r = call('/kitapi/secret/set', { body: { name, service, value } })
  if (r.status !== 200 || !fromKitApi(r)) throw new Error(setError(r))
  resetVaultCache()
  dropLocalCopy(service, name, 'replaced')
}
/** Deletes a key's old local copy. In the vaults deleting is the person's click (Settings › Passwords and keys › Keys): `inVault`
 *  says whether it is still there. */
export function removeKey(service, name) {
  const linked = !isInternal(service, name) && vaultLink()
  const vault = linked ? inVault(service, name) : false
  const local = keychainDelete(service, name)
  if (local && MAC) touchMeta(service, name, null)
  return { local, inVault: vault }
}
const removeValue = (service, name) => removeKey(service, name).local

export const getItem = (service, name) => (checkItem(service, name), readValue(service, name))
export function setItem(service, name, value) {
  checkItem(service, name)
  writeValue(service, name, value)
}
export function deleteItem(service, name) {
  checkItem(service, name)
  return removeValue(service, name)
}

/** Every key with its service, when it was stored and its last check (never a value): the vaults' and the local
 *  ones not moved there. */
export function listItems() {
  const vault = vaultList()
  // The kit's own entries are listed as before (they stay in its store); only the link itself never shows.
  const local = listLocalItems().filter((i) => !(i.service === SERVICE && i.name === LINK_NAME))
  if (!vault) return local.filter((i) => guardOf(i.service, i.name) !== 'archived')
  const seen = new Set(vault.map((i) => cacheKey(i.service, i.name)))
  const rows = [...vault.map((i) => ({ service: i.service, name: i.name, level: i.level, vault: i.vault, ...(typeof i.checkable === 'boolean' ? { checkable: i.checkable } : {}), ...(i.updatedAt ? { updatedAt: i.updatedAt } : {}), ...(i.check ? { check: i.check } : {}) })), ...local.filter((i) => !seen.has(cacheKey(i.service, i.name)) && !archivedInVault(i.service, i.name))]
  return rows.sort((a, b) => (a.service === b.service ? a.name.localeCompare(b.name) : a.service === DEFAULT_SERVICE ? -1 : b.service === DEFAULT_SERVICE ? 1 : a.service.localeCompare(b.service)))
}

/** The local store's keys (the kit's own and, read only, those from before the move), with their values: for the move. */
export function localValues() {
  return listLocalItems()
    .filter((i) => !isInternal(i.service, i.name))
    .map((i) => ({ service: i.service, name: i.name, value: keychainRead(i.service, i.name) }))
    .filter((i) => typeof i.value === 'string' && i.value !== '')
}

/** The local store's keys (names only). On a Mac: the kit's service and every other service it stored keys under
 *  (`--service`, recorded in secrets-meta.json), never the kit's own services (OWN) or other programs' items. */
export function listLocalItems() {
  const meta = readMeta()
  const rows = MAC ? keychainItems(new Set([DEFAULT_SERVICE, ...Object.keys(meta)].filter((s) => !OWN.has(s) && SERVICE_NAME.test(s)))) : Object.entries(readJson(STORE, {})).flatMap(([s, accts]) => (OWN.has(s) || !SERVICE_NAME.test(s) || !accts || typeof accts !== 'object' ? [] : Object.keys(accts).map(a => [s, a])))
  return rows
    .map(([service, name]) => ({ service, name, ...(meta[service]?.[name]?.updatedAt ? { updatedAt: meta[service][name].updatedAt } : {}), ...(meta[service]?.[name]?.check ? { check: meta[service][name].check } : {}) }))
    .sort((a, b) => (a.service === b.service ? a.name.localeCompare(b.name) : a.service === DEFAULT_SERVICE ? -1 : b.service === DEFAULT_SERVICE ? 1 : a.service.localeCompare(b.service)))
}

/** The generic passwords of `security dump-keychain` (names only, no values): [{ service, account }]. */
export function parseKeychainDump(dump) {
  const out = []
  let cur = null
  const flush = () => {
    if (cur?.cls === 'genp' && cur.service && cur.account) out.push({ service: cur.service, account: cur.account })
  }
  for (const line of String(dump).split('\n')) {
    if (line.startsWith('keychain: ')) {
      flush()
      cur = {}
      continue
    }
    if (!cur) continue
    const cls = line.match(/^class: "?([a-z]+)"?/)
    if (cls) cur.cls = cls[1]
    const a = line.match(/"acct"<blob>="(.*)"$/)
    if (a) cur.account = a[1]
    const sv = line.match(/"svce"<blob>="(.*)"$/)
    if (sv) cur.service = sv[1]
  }
  flush()
  return out
}
/** [service, account] of the Keychain's generic passwords of these services (one dump, names only). */
function keychainItems(services) {
  const seen = new Set()
  const rows = []
  for (const { service, account } of parseKeychainDump(security(['dump-keychain']).out)) {
    const k = `${service}/${account}`
    if (!services.has(service) || !ACCOUNT_NAME.test(account) || seen.has(k)) continue
    seen.add(k)
    rows.push([service, account])
  }
  return rows
}

/** Reads a generic password; null when there is none. Non-ASCII values come back as hex from `-w`. */
export function keychainRead(service, account) {
  if (!MAC) return fileRead(service, account)
  const r = security(['find-generic-password', '-s', service, '-a', account, '-g'])
  if (!r.ok) return null
  const hex = r.err.match(/^password: 0x([0-9A-Fa-f]*)/m)
  if (hex) return Buffer.from(hex[1], 'hex').toString('utf8')
  const w = security(['find-generic-password', '-s', service, '-a', account, '-w'])
  return w.ok ? w.out.replace(/\n$/, '') : null
}

/**
 * Writes a generic password (as hex, the way Claude Code writes its own). Not through `security -i`:
 * that cuts lines at about 4 KB and would silently store a truncated value.
 */
export function keychainWrite(service, account, value) {
  if (!MAC) return fileWrite(service, account, value)
  const r = security(['add-generic-password', '-U', '-s', service, '-a', account, '-X', Buffer.from(value, 'utf8').toString('hex')])
  if (!r.ok || keychainRead(service, account) !== value) throw new Error(`Keychain write failed for ${service}/${account}`)
}

export const keychainDelete = (service, account) => (!MAC ? fileDelete(service, account) : security(['delete-generic-password', '-s', service, '-a', account]).ok)

// GITHUB_APP_TOKEN is not stored: it is the GitHub App's current token (lib/github.mjs), renewed every 30 minutes.
/** A stored key, else a built-in one (Taskdesk's own Google client, lib/googleclient.mjs), else null. */
export const getSecret = name =>
  name === APP_TOKEN_KEY ? appTokenAt(CONFIG_DIR) : (readValue(SERVICE, name) ?? builtinSecret(name, n => (exists(SERVICE, n) ? '' : null)))
/** Whether the person stored this key themselves (not a built-in default). */
export const ownSecret = name => (name === APP_TOKEN_KEY ? appTokenAt(CONFIG_DIR) !== null : exists(SERVICE, name))

/** Whether a key is there (stored, or built in). Never reads a vault value, so it never asks the person. */
export const hasSecret = name => (name === APP_TOKEN_KEY ? appTokenAt(CONFIG_DIR) !== null : exists(SERVICE, name) || builtinSecret(name, n => (exists(SERVICE, n) ? '' : null)) !== null)

/** Whether a key is stored, without reading its value (Keychain: attributes only). */
export const secretExists = name => (name === APP_TOKEN_KEY ? hasSecret(name) : exists(SERVICE, name))

/** What the hidden prompt says after Enter: the length only, never the value. */
export const secretReceived = value => (value ? `${value.length} character${value.length === 1 ? '' : 's'} received.` : 'Nothing received.')

/** Asks for the value on the terminal with hidden input and stores it. */
export function promptSecret(name, hint) {
  if (hint) console.error(hint)
  const r = spawnSync('/bin/bash', ['-c', 'read -r -s -p "$1" v </dev/tty; echo >&2; printf %s "$v"', '_', `${name} (input hidden): `], {
    stdio: ['inherit', 'pipe', 'inherit'],
    encoding: 'utf8',
  })
  const value = r.stdout ?? ''
  // The input is hidden: say how much arrived, so a paste that did not land (#1827) does not go unnoticed.
  console.error(secretReceived(value))
  if (!value) return false
  setSecret(name, value)
  return true
}

export function setSecret(name, value) {
  writeValue(SERVICE, name, value)
}

/** Stores several keys at once ({ NAME: value }); on Linux in one write. Returns the names stored. */
export function setSecrets(values) {
  const names = Object.keys(values).filter(n => typeof values[n] === 'string' && values[n] !== '')
  for (const n of names) if (!/^[A-Za-z0-9_]+$/.test(n)) throw new Error(`Not a key name: ${n}`)
  if (MAC || vaultLink()) {
    for (const n of names) setSecret(n, values[n])
    return names
  }
  const all = readJson(STORE, {})
  all[SERVICE] = { ...all[SERVICE], ...Object.fromEntries(names.map(n => [n, values[n]])) }
  saveStore(all)
  for (const n of names) touchMeta(SERVICE, n)
  return names
}
export const deleteSecret = name => removeValue(SERVICE, name)

/** Names of the keys of a service: the vaults' and the local ones not moved there. */
export function listSecrets(service = SERVICE) {
  return [...new Set(listItems().filter((i) => i.service === service).map((i) => i.name))].sort()
}

export function listLocalSecrets(service = SERVICE) {
  if (!MAC) return Object.keys(readJson(STORE, {})[service] ?? {}).sort()
  return keychainItems(new Set([service])).map(([, name]) => name).sort()
}
