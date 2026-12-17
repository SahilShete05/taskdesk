// `taskdesk login <name>`: logs a local connector in now instead of on first use, then checks it.
// Starts the connector like Claude Code does, makes one harmless call over MCP and, if the server
// answers with a login link (Google), waits until the browser login has finished and calls again.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { loadConnectors, ms365Paths, pinMs365Client, saveConnectors } from './connectors.mjs'
import { ms365Pin } from './msclient.mjs'
import { emailOf, googleAccount, ms365Account, ms365AccountMatch, ms365EmailOf, ms365TokenFile, recordSignin, signinState, tokenFile } from './signin.mjs'
import { BIN, CONFIG_DIR, HOME, NODE, readJson } from './util.mjs'

const PROBES = {
  // recipe → [tool, arguments, what to print from the answer]
  google: ['list_calendars', {}, 'calendars'],
  ms365: ['list-mail-folders', {}, 'mail folders'],
}

/** The connector's own environment, with ${HOME} and ${TASKDESK_KIT_HOME} filled in (as `taskdesk run` does). */
export const envOf = c => Object.fromEntries(
  Object.entries(c.env ?? {}).map(([k, v]) => [k, String(v).replaceAll('${HOME}', HOME).replaceAll('${TASKDESK_KIT_HOME}', CONFIG_DIR)]),
)

/** Microsoft (ms365 recipe): the server's own device-code login, into a staged token cache before verification. */
async function deviceLogin(name, c, { cachePath, selectedPath, onChild } = {}) {
  const env = envOf(c)
  // A new sign-in goes through Taskdesk's own Entra app (lib/msclient.mjs) unless the connector names its own.
  const ms = ms365Pin(c, env, { fresh: true })
  if (ms) env.MS365_MCP_CLIENT_ID = ms
  if (cachePath) env.MS365_MCP_TOKEN_CACHE_PATH = cachePath
  if (selectedPath) env.MS365_MCP_SELECTED_ACCOUNT_PATH = selectedPath
  for (const k of ['MS365_MCP_TOKEN_CACHE_PATH', 'MS365_MCP_SELECTED_ACCOUNT_PATH']) if (env[k]) fs.mkdirSync(path.dirname(env[k]), { recursive: true, mode: 0o700 })
  console.log(`Sign in as ${ms365EmailOf(c) ?? 'your Microsoft account'}: open the link below and enter the code.`)
  const code = await new Promise(resolve => {
    const child = spawn(c.command, [...(c.args ?? []), '--login'], { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, ...env } })
    onChild?.(child)
    child.on('exit', resolve)
    child.on('error', () => resolve(1))
  })
  onChild?.(null)
  if (code !== 0) throw new Error(`${name}: the Microsoft login did not finish (exit ${code}).`)
  return ms
}

const launch = (name, env = process.env) => spawn(NODE, [BIN, 'run', name], { stdio: ['pipe', 'pipe', 'ignore'], env })

export function client(name, spawnChild = () => launch(name)) {
  const child = spawnChild()
  child.stdin?.on('error', () => {})
  let buf = ''
  let id = 0
  let dead = null
  const waiting = new Map()
  const failAll = err => {
    if (dead) return
    dead = err
    for (const entry of waiting.values()) {
      clearTimeout(entry.timer)
      entry.reject(err)
    }
    waiting.clear()
  }
  child.on('error', e => failAll(new Error(`${name}: could not start (${e.message})`)))
  child.on('exit', (code, signal) => failAll(new Error(`${name}: exited early (${signal ?? code ?? 'unknown'})`)))
  child.stdout?.on('data', d => {
    buf += d
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line) continue
      let msg
      try {
        msg = JSON.parse(line)
      } catch {
        continue
      }
      if (msg.id != null && waiting.has(msg.id)) {
        const entry = waiting.get(msg.id)
        waiting.delete(msg.id)
        clearTimeout(entry.timer)
        msg.error ? entry.reject(new Error(msg.error.message)) : entry.resolve(msg.result)
      }
    }
  })
  const send = obj => {
    if (!dead && child.stdin?.writable) child.stdin.write(`${JSON.stringify(obj)}\n`)
  }
  const call = (method, params, ms = 120000) => {
    if (dead) return Promise.reject(dead)
    return new Promise((resolve, reject) => {
      const me = ++id
      const timer = setTimeout(() => {
        waiting.delete(me)
        reject(new Error(`${name}: no answer to ${method}`))
      }, ms)
      waiting.set(me, { resolve, reject, timer })
      send({ jsonrpc: '2.0', id: me, method, params })
    })
  }
  return {
    async start() {
      await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'taskdesk', version: '1' } })
      send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    },
    tool: (tool, args) => call('tools/call', { name: tool, arguments: args }),
    stop: () => child.kill(),
  }
}

const text = r => (r?.content ?? []).map(c => c.text ?? '').join('\n')

// workspace-mcp saves the primary address returned by Google, even when the login hint was an alias.
// Only inspect this attempt's files. Other accounts may refresh in the shared folder at any time.
function checkGoogleAccount(dir, email) {
  const other = fs.readdirSync(dir).find(f => /^[^@]+@[^@]+\.json$/.test(f) && f !== `${email}.json`)
  if (!other) return
  const actual = other.slice(0, -5)
  const known = Object.values(loadConnectors()).some(c => googleAccount(c) && emailOf(c) === actual)
  const action = known ? 'Check the access settings on the existing connector for that account.' : 'Check the account and use its primary address in Taskdesk.'
  throw new Error(`Google returned ${actual} instead of ${email}. ${action}`)
}

function checkMs365Account(cachePath, selectedPath, expected) {
  const cache = readJson(cachePath, null)
  const want = typeof expected === 'string' ? expected.trim() : ''
  if (!cache || !ms365AccountMatch(cache, null)) {
    throw new Error(`Microsoft did not save a sign-in for ${want || 'this account'}.`)
  }
  if (!want || ms365AccountMatch(cache, want)) return
  const fromCache = Object.values(cache.Account ?? {}).find(a => typeof a?.username === 'string' && a.username.trim())?.username?.trim()
  const sel = selectedPath ? readJson(selectedPath, null) : null
  const actual = fromCache || String(sel?.username ?? sel?.account?.username ?? '').trim()
  if (!actual) throw new Error(`Microsoft did not save a sign-in for ${want}.`)
  const known = Object.values(loadConnectors()).some(o => ms365Account(o) && ms365EmailOf(o)?.trim().toLowerCase() === actual.toLowerCase())
  const action = known ? 'Check the access settings on the existing connector for that account.' : 'Check the account and use its primary address in Taskdesk.'
  throw new Error(`Microsoft returned ${actual} instead of ${want}. ${action}`)
}

/** fresh: sign in through the browser even while the old token works. Only replace it after the probe succeeds. */
export async function login(name, { fresh = false } = {}) {
  const c = loadConnectors()[name]
  if (!c) throw new Error(`No connector ${name}. See: taskdesk list`)
  if (c.type !== 'stdio') {
    console.log(`${name} logs in inside Claude Code: run /mcp → ${name} → Authenticate.`)
    return
  }
  const probe = PROBES[c.recipe]
  if (!probe) throw new Error(`${name} needs no login (it runs on its key).`)
  const [tool, args, what] = probe
  const isGoogle = googleAccount(c)
  const isMs365 = c.recipe === 'ms365'
  const email = isGoogle ? emailOf(c) : ms365EmailOf(c)
  const dest = tokenFile(c)
  let msDest = isMs365 ? ms365TokenFile(c) : null
  let msSelectedDest = isMs365 ? envOf(c).MS365_MCP_SELECTED_ACCOUNT_PATH || null : null
  let stage
  let msStage
  if (dest) {
    fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 })
    stage = fs.mkdtempSync(path.join(path.dirname(dest), '.login-'))
  }
  if (msDest) {
    fs.mkdirSync(path.dirname(msDest), { recursive: true, mode: 0o700 })
    msStage = fs.mkdtempSync(path.join(path.dirname(msDest), '.login-'))
    fs.chmodSync(msStage, 0o700)
  }
  const credFile = stage && path.join(stage, path.basename(dest))
  const msStageCache = msStage ? path.join(msStage, 'token-cache.json') : msDest
  const msStageSelected = msStage && msSelectedDest ? path.join(msStage, 'selected-account.json') : msSelectedDest
  let loginChild = null
  let mcp = null
  const cleanup = () => {
    if (stage) fs.rmSync(stage, { recursive: true, force: true })
    if (msStage) fs.rmSync(msStage, { recursive: true, force: true })
  }
  const onStop = signal => {
    loginChild?.kill(signal)
    mcp?.stop()
    cleanup()
    process.exit(signal === 'SIGINT' ? 130 : 143)
  }
  process.once('SIGINT', onStop)
  process.once('SIGTERM', onStop)
  try {
    let msClientId = null
    if (isMs365) {
      msClientId = await deviceLogin(name, c, { cachePath: msStageCache, selectedPath: msStageSelected, onChild: ch => (loginChild = ch) })
      if (msStageCache) checkMs365Account(msStageCache, msStageSelected, email)
    }
    const env = stage
      ? { ...process.env, TASKDESK_GOOGLE_LOGIN_DIR: path.basename(stage) }
      : msStage
        ? { ...process.env, TASKDESK_MS365_LOGIN_DIR: path.basename(msStage) }
        : process.env
    mcp = client(name, () => launch(name, env))
    // A regular CLI login can reuse its current sign-in. If it needs consent after all, the callback
    // must still write only into this attempt's folder.
    if (stage && !fresh && signinState(name, c)?.signedIn) fs.copyFileSync(dest, credFile)
    const before = credFile && fs.statSync(credFile, { throwIfNoEntry: false })?.mtimeMs
    await mcp.start()
    let r = await mcp.tool(tool, isGoogle && email ? { ...args, user_google_email: email } : args)
    const consent = stage && r.isError && /auth/i.test(text(r))
    if (consent) {
      const url = text(r).match(/https:\/\/accounts\.google\.com\/\S+/)?.[0]
      console.log(`Log in as ${email ?? 'your account'} in the browser window that just opened.`)
      if (url) console.log(`If none opened: ${url}`)
      console.log('Google may warn that the app is not verified: Advanced → Go to taskdesk.')
      const until = Date.now() + 5 * 60 * 1000
      for (;;) {
        checkGoogleAccount(stage, email)
        const saved = fs.statSync(credFile, { throwIfNoEntry: false })
        if (saved && saved.mtimeMs !== before) break
        if (Date.now() >= until) throw new Error('Google did not finish the sign-in in time.')
        await new Promise(res => setTimeout(res, 1500))
      }
      r = await mcp.tool(tool, { ...args, user_google_email: email })
    }
    if (stage) checkGoogleAccount(stage, email)
    if (r.isError) throw new Error(`${name}: ${text(r).split('\n')[0]}`)
    if (stage && (before === undefined || consent)) {
      if (!fs.existsSync(credFile)) throw new Error('Google did not save a sign-in for this account.')
      fs.renameSync(credFile, dest)
      recordSignin(name)
    }
    if (msStage) {
      // A legacy ms365 connector sharing one root cache with a sibling moves into its own folder on sign-in, leaving the sibling's cache intact.
      const all = loadConnectors()
      const shared = Object.entries(all).some(([otherName, other]) => otherName !== name && ms365TokenFile(other) === msDest)
      if (shared && all[name]) {
        all[name].env = { ...all[name].env, ...ms365Paths(name) }
        saveConnectors(all)
        const isolated = envOf(all[name])
        msDest = isolated.MS365_MCP_TOKEN_CACHE_PATH
        msSelectedDest = isolated.MS365_MCP_SELECTED_ACCOUNT_PATH || null
      }
      fs.mkdirSync(path.dirname(msDest), { recursive: true, mode: 0o700 })
      fs.chmodSync(msStageCache, 0o600)
      fs.renameSync(msStageCache, msDest)
      if (msSelectedDest) {
        if (msStageSelected && fs.existsSync(msStageSelected)) {
          fs.mkdirSync(path.dirname(msSelectedDest), { recursive: true, mode: 0o700 })
          fs.chmodSync(msStageSelected, 0o600)
          fs.renameSync(msStageSelected, msSelectedDest)
        } else fs.rmSync(msSelectedDest, { force: true })
      }
      if (msClientId) pinMs365Client(name, msClientId)
      recordSignin(name)
    }
    const lines = text(r).split('\n').filter(l => l.trim())
    console.log(`${name} works${email ? ` as ${email}` : ''} (${what}: ${Math.max(0, lines.length - 1)}).`)
  } finally {
    mcp?.stop()
    process.off('SIGINT', onStop)
    process.off('SIGTERM', onStop)
    cleanup()
  }
}
