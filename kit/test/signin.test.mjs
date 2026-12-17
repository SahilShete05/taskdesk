// A Google account connector signed in for at most N days (lib/signin.mjs): the state `gateway status` reports, the
// token file deleted past the maximum age (never a revoke), the clock for a token without a recorded sign-in, and
// `taskdesk max-age`. HOME / TASKDESK_KIT_HOME are temp folders.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cksignin-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, 'kit')
const dir = process.env.TASKDESK_KIT_HOME
const fakeBin = path.join(root, 'bin')
fs.mkdirSync(fakeBin, { recursive: true })
fs.writeFileSync(path.join(fakeBin, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
process.env.PATH = `${fakeBin}:${process.env.PATH}`
fs.mkdirSync(path.join(dir, 'google'), { recursive: true })
const { googleAccount, loadSignins, recordSignin, setMaxAge, signinState, tokenFile } = await import('../lib/signin.mjs')

const google = (email, extra = {}) => ({ recipe: 'google', type: 'stdio', command: 'uvx', email, env: { USER_GOOGLE_EMAIL: email, WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' }, ...extra })
const DAY = 24 * 3600e3

test('only Google accounts with a token file here count, never a protected one', () => {
  assert.equal(googleAccount(google('a@example.com')), true)
  assert.equal(googleAccount(google('a@example.com', { protected: { provider: 'google' } })), false)
  assert.equal(googleAccount({ recipe: 'google', type: 'stdio', email: 'a@example.com', env: {} }), false)
  assert.equal(googleAccount({ type: 'http', url: 'https://x' }), false)
  assert.equal(tokenFile(google('a@example.com')), path.join(dir, 'google', 'a@example.com.json'))
  assert.equal(tokenFile(google('../evil')), null)
})

test('signed in while the token file is there; no maximum age: no end', () => {
  const c = google('free@example.com')
  assert.deepEqual(signinState('free', c), { signedIn: false })
  fs.writeFileSync(tokenFile(c), '{}')
  assert.deepEqual(signinState('free', c), { signedIn: true })
})

test('past its maximum age the token file goes and it reports signed out', () => {
  const c = google('week@example.com')
  const file = tokenFile(c)
  fs.writeFileSync(file, '{}')
  const at = Date.parse('2026-12-02T00:56:00Z')
  setMaxAge('week', 7)
  recordSignin('week', at)
  const s = signinState('week', c, { now: at + 6 * DAY })
  assert.deepEqual(s, { signedIn: true, signedInAt: '2026-12-02T00:56:00.000Z', maxAgeDays: 7, expiresAt: '2026-12-09T00:56:00.000Z' })
  assert.ok(fs.existsSync(file))
  const late = signinState('week', c, { now: at + 7 * DAY + 1 })
  assert.equal(late.signedIn, false)
  assert.equal(late.expired, true)
  assert.equal(late.expiresAt, '2026-12-09T00:56:00.000Z')
  assert.equal(fs.existsSync(file), false)
  // Told once: the next read is plain signed out.
  assert.equal(signinState('week', c, { now: at + 8 * DAY }).expired, undefined)
})

test('a token without a recorded sign-in starts its clock now', () => {
  const c = google('copied@example.com')
  fs.writeFileSync(tokenFile(c), '{}')
  setMaxAge('copied', 3)
  const now = Date.parse('2026-12-05T10:00:00Z')
  const s = signinState('copied', c, { now })
  assert.equal(s.signedInAt, '2026-12-05T10:00:00.000Z')
  assert.equal(s.expiresAt, '2026-12-08T10:00:00.000Z')
  assert.equal(loadSignins().copied.signedInAt, '2026-12-05T10:00:00.000Z')
  setMaxAge('copied', null)
  assert.equal(loadSignins().copied.maxAgeDays, undefined)
})

test('taskdesk max-age sets it and reports the end; gateway status shows it', () => {
  const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'taskdesk')
  const c = google('cli@example.com')
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: { 'google-cli': c } }))
  fs.writeFileSync(tokenFile(c), '{}')
  const env = { ...process.env, HOME: root, TASKDESK_KIT_HOME: dir }
  const out = execFileSync(process.execPath, [bin, 'max-age', 'google-cli', '7', '--signed-in-at', '2099-01-01T00:00:00Z'], { env, encoding: 'utf8' })
  assert.match(out, /at most 7 day\(s\), signed in 2099-01-01T00:00:00.000Z, ends 2099-01-08T00:00:00.000Z/)
  const status = JSON.parse(execFileSync(process.execPath, [bin, 'gateway', 'status', '--json'], { env, encoding: 'utf8' }))
  const row = status.connectors.find((r) => r.name === 'google-cli')
  assert.equal(row.loginable, true)
  assert.equal(row.signedIn, true)
  assert.equal(row.expiresAt, '2099-01-08T00:00:00.000Z')
  // Long past: the status read itself forgets the sign-in.
  execFileSync(process.execPath, [bin, 'max-age', 'google-cli', '7', '--signed-in-at', '2020-01-01T00:00:00Z'], { env, encoding: 'utf8' })
  const after = JSON.parse(execFileSync(process.execPath, [bin, 'gateway', 'status', '--json'], { env, encoding: 'utf8' })).connectors.find((r) => r.name === 'google-cli')
  assert.equal(after.signedIn, false)
  assert.equal(fs.existsSync(tokenFile(c)), false)
  assert.throws(() => execFileSync(process.execPath, [bin, 'max-age', 'google-cli', '0'], { env, stdio: 'pipe' }))
})

function fakeWorkspace() {
  // A stand-in for workspace-mcp: without its token file it answers with Google's address and, as Google's consent
  // would, the token file appears a moment later.
  const fake = path.join(root, 'fake-workspace.mjs')
  fs.writeFileSync(fake, `import fs from 'node:fs'
import readline from 'node:readline'
const f = process.env.WORKSPACE_MCP_CREDENTIALS_DIR + '/' + (process.env.RETURNED_EMAIL || process.env.USER_GOOGLE_EMAIL) + '.json'
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.method === 'initialize') return out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } })
  if (m.method !== 'tools/call') return
  if (fs.existsSync(f) && process.env.FAIL_PROBE) return out({ jsonrpc: '2.0', id: m.id, result: { isError: true, content: [{ type: 'text', text: 'Calendar denied' }] } })
  if (fs.existsSync(f)) return out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'calendars:\\n- Work' }] } })
  setTimeout(() => fs.writeFileSync(f, JSON.stringify({ token: 'at', refresh_token: 'rt', client_id: 'cid', client_secret: 'cs', token_uri: 'https://oauth2.googleapis.com/token', scopes: ['a'] })), 200)
  out({ jsonrpc: '2.0', id: m.id, result: { isError: true, content: [{ type: 'text', text: 'Authorization required: https://accounts.google.com/o/oauth2/auth?client_id=cid' }] } })
})
`)
  return fake
}

test('a fresh sign-in checks the returned account and the Calendar probe before replacing any credentials', () => {
  const bin = fileURLToPath(new URL('../bin/taskdesk', import.meta.url))
  const fake = fakeWorkspace()
  const requested = google('alias@example.com', { command: process.execPath, args: [fake], level: 'approval' })
  const other = google('primary@example.com')
  const config = { connectors: { requested, other } }
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify(config))
  fs.writeFileSync(tokenFile(requested), 'old')
  fs.writeFileSync(tokenFile(other), 'unrelated')
  const run = extra => spawnSync(process.execPath, [bin, 'login', 'requested', '--fresh'], {
    env: { ...process.env, TASKDESK_KIT_SECRETS: 'file', TASKDESK_RUN_EXEC: '0', ...extra },
    encoding: 'utf8', timeout: 15_000,
  })
  const clean = () => {
    assert.equal(fs.readFileSync(tokenFile(other), 'utf8'), 'unrelated')
    assert.deepEqual(fs.readdirSync(path.join(dir, 'google')).filter(f => f.startsWith('.login-')), [])
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'connectors.json'))), config)
  }
  const reuse = spawnSync(process.execPath, [bin, 'login', 'requested'], {
    env: { ...process.env, TASKDESK_KIT_SECRETS: 'file', TASKDESK_RUN_EXEC: '0' }, encoding: 'utf8', timeout: 15_000,
  })
  assert.equal(reuse.status, 0, reuse.stderr)
  assert.doesNotMatch(reuse.stdout, /Log in as/)
  assert.equal(loadSignins().requested, undefined, 'a successful probe alone does not extend the sign-in')
  const mismatch = run({ RETURNED_EMAIL: other.email })
  assert.equal(mismatch.status, 1, mismatch.stderr)
  assert.match(mismatch.stderr, /Google returned primary@example\.com instead of alias@example\.com\. Check the access settings on the existing connector/)
  assert.equal(fs.readFileSync(tokenFile(requested), 'utf8'), 'old')
  assert.equal(loadSignins().requested, undefined)
  clean()
  const denied = run({ FAIL_PROBE: '1' })
  assert.equal(denied.status, 1, denied.stderr)
  assert.match(denied.stderr, /Calendar denied/)
  assert.equal(fs.readFileSync(tokenFile(requested), 'utf8'), 'old')
  assert.equal(loadSignins().requested, undefined)
  clean()
  const success = run({})
  assert.equal(success.status, 0, success.stderr)
  assert.equal(JSON.parse(fs.readFileSync(tokenFile(requested))).token, 'at')
  assert.ok(loadSignins().requested.signedInAt)
  clean()
})

test('a sealed connector (no token file here) signs in again with login --fresh: a clear sign-in Taskdesk seals, with a mint part', () => {
  const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'taskdesk')
  const fake = fakeWorkspace()
  const c = { ...google('sealed@example.com'), command: process.execPath, args: [fake], level: 'approval', sealed: { at: '2026-12-14T16:50:27.210Z' } }
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: { 'google-sealed': c } }))
  const env = { ...process.env, HOME: root, TASKDESK_KIT_HOME: dir, TASKDESK_KIT_SECRETS: 'file', TASKDESK_RUN_EXEC: '0' }
  const status = () => JSON.parse(execFileSync(process.execPath, [bin, 'gateway', 'status', '--json'], { env, encoding: 'utf8' })).connectors.find((r) => r.name === 'google-sealed')
  const before = status()
  assert.equal(before.sealed, true)
  assert.equal(before.signedIn, true, 'a healthy seal reports signed in')
  assert.equal(fs.existsSync(tokenFile(c)), false)
  const out = execFileSync(process.execPath, [bin, 'login', 'google-sealed', '--fresh'], { env, encoding: 'utf8', timeout: 30_000 })
  assert.match(out, /https:\/\/accounts\.google\.com\//, 'Google\'s address for Taskdesk to open')
  assert.match(out, /google-sealed works as sealed@example\.com/)
  assert.ok(fs.existsSync(tokenFile(c)), 'the new sign-in is in the clear, where the kit looks for it')
  assert.ok(Date.parse(loadSignins()['google-sealed'].signedInAt) > Date.now() - 60_000, 'recorded')
  const after = status()
  assert.equal(after.clear, true, 'Taskdesk seals it next (connseal.ts sealWaiting)')
  assert.equal(after.sealed, undefined)
  const exported = JSON.parse(execFileSync(process.execPath, [bin, 'cred', 'export', 'google-sealed'], { env, encoding: 'utf8' }))
  assert.equal(exported.bundle.mint.kind, 'oauth')
  assert.equal(exported.bundle.mint.account, 'sealed@example.com')
})

function fakeMs365() {
  const fake = path.join(root, 'fake-ms365.mjs')
  fs.writeFileSync(fake, `import fs from 'node:fs'
import readline from 'node:readline'
const cachePath = process.env.MS365_MCP_TOKEN_CACHE_PATH
const selPath = process.env.MS365_MCP_SELECTED_ACCOUNT_PATH
if (process.argv.includes('--login')) {
  if (process.env.LOGIN_FAIL) process.exit(1)
  const who = process.env.RETURNED_MS_EMAIL || process.env.MS365_MCP_EXPECTED_USERNAME || 'ms@example.com'
  const cache = {
    Account: { ['uid1-env-realm']: { home_account_id: 'uid1', username: who } },
    RefreshToken: { ['uid1-rt']: { home_account_id: 'uid1', client_id: process.env.MS365_MCP_CLIENT_ID || 'pkg-cid', secret: 'rt-new' } },
    AccessToken: { ['uid1-at']: { home_account_id: 'uid1', target: 'Mail.Read User.Read' } },
  }
  fs.writeFileSync(cachePath, JSON.stringify(cache))
  if (selPath) fs.writeFileSync(selPath, JSON.stringify({ homeAccountId: 'uid1', username: who }))
  console.log('To sign in, use a web browser to open the page https://microsoft.com/devicelogin and enter the code ABCD1234 to authenticate.')
  process.exit(0)
}
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.method === 'initialize') return out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake-ms', version: '1' } } })
  if (m.method !== 'tools/call') return
  if (m.params?.arguments && 'user_google_email' in m.params.arguments) return out({ jsonrpc: '2.0', id: m.id, result: { isError: true, content: [{ type: 'text', text: 'unexpected user_google_email argument' }] } })
  if (process.env.FAIL_PROBE) return out({ jsonrpc: '2.0', id: m.id, result: { isError: true, content: [{ type: 'text', text: 'Mail denied' }] } })
  if (!fs.existsSync(cachePath)) return out({ jsonrpc: '2.0', id: m.id, result: { isError: true, content: [{ type: 'text', text: 'No token cache' }] } })
  out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'folders:\\n- Inbox' }] } })
})
`)
  return fake
}

test('ms365: addConnector isolates paths per connector; login stages, verifies account and probe, and migrates shared legacy caches', async () => {
  const bin = fileURLToPath(new URL('../bin/taskdesk', import.meta.url))
  const { addConnector, loadConnectors, renameConnector, removeConnector } = await import('../lib/connectors.mjs')
  const { ms365TokenFile } = await import('../lib/signin.mjs')
  const fake = fakeMs365()

  // New ms365 connectors always get isolated per-connector paths.
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: {} }))
  await addConnector('ms365', { account: 'work', email: 'work@outlook.example', noPrompt: true, quiet: true })
  await addConnector('ms365', { account: 'home', email: 'home@outlook.example', noPrompt: true, quiet: true })
  const added = loadConnectors()
  assert.equal(added['ms365-work'].env.MS365_MCP_TOKEN_CACHE_PATH, '${TASKDESK_KIT_HOME}/ms365/ms365-work/token-cache.json')
  assert.equal(added['ms365-home'].env.MS365_MCP_TOKEN_CACHE_PATH, '${TASKDESK_KIT_HOME}/ms365/ms365-home/token-cache.json')
  // Rename moves the isolated folder so reusing the old name never collides.
  fs.mkdirSync(path.join(dir, 'ms365', 'ms365-work'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'ms365', 'ms365-work', 'token-cache.json'), '{"old":1}')
  renameConnector('ms365-work', 'ms365-biz')
  assert.equal(loadConnectors()['ms365-biz'].env.MS365_MCP_TOKEN_CACHE_PATH, '${TASKDESK_KIT_HOME}/ms365/ms365-biz/token-cache.json')
  assert.equal(fs.existsSync(path.join(dir, 'ms365', 'ms365-biz', 'token-cache.json')), true)
  assert.equal(fs.existsSync(path.join(dir, 'ms365', 'ms365-work')), false)
  removeConnector('ms365-biz')
  assert.equal(fs.existsSync(path.join(dir, 'ms365', 'ms365-biz')), false)

  // Staged login with account mismatch, probe failure, and legacy shared-cache migration.
  const sharedCache = path.join(dir, 'ms365', 'token-cache.json')
  const sharedSel = path.join(dir, 'ms365', 'selected-account.json')
  const mkMs = (email, cache = '${TASKDESK_KIT_HOME}/ms365/token-cache.json', sel = '${TASKDESK_KIT_HOME}/ms365/selected-account.json') => ({
    recipe: 'ms365', type: 'stdio', command: process.execPath, args: [fake], email,
    env: { MS365_MCP_TENANT_ID: 'consumers', MS365_MCP_EXPECTED_USERNAME: email, MS365_MCP_TOKEN_CACHE_PATH: cache, MS365_MCP_SELECTED_ACCOUNT_PATH: sel },
  })
  const siblingCache = JSON.stringify({ Account: { s: { home_account_id: 'sib', username: 'sib@outlook.example' } }, RefreshToken: { r: { home_account_id: 'sib', client_id: 'cid', secret: 'sib-rt' } } })
  fs.mkdirSync(path.dirname(sharedCache), { recursive: true })
  fs.writeFileSync(sharedCache, siblingCache)
  fs.writeFileSync(sharedSel, JSON.stringify({ homeAccountId: 'sib', username: 'sib@outlook.example' }))
  const cfg = { connectors: { 'ms-req': mkMs('req@outlook.example'), 'ms-sib': mkMs('sib@outlook.example') } }
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify(cfg))
  const run = extra => spawnSync(process.execPath, [bin, 'login', 'ms-req'], {
    env: { ...process.env, HOME: root, TASKDESK_KIT_HOME: dir, TASKDESK_KIT_SECRETS: 'file', TASKDESK_RUN_EXEC: '0', ...extra },
    encoding: 'utf8', timeout: 15_000,
  })
  // Before login: gateway status sees ms-req signed out and ms-sib signed in.
  const beforeStatus = JSON.parse(execFileSync(process.execPath, [bin, 'gateway', 'status', '--json'], { env: { ...process.env, HOME: root, TASKDESK_KIT_HOME: dir }, encoding: 'utf8' }))
  assert.equal(beforeStatus.connectors.find(r => r.name === 'ms-req').codeLogin, true)
  assert.equal(beforeStatus.connectors.find(r => r.name === 'ms-req').signedIn, false)
  assert.equal(beforeStatus.connectors.find(r => r.name === 'ms-sib').signedIn, true)

  // Wrong account returned by Microsoft: rejected, sibling cache and connectors.json untouched, stage cleaned.
  const wrong = run({ RETURNED_MS_EMAIL: 'sib@outlook.example' })
  assert.equal(wrong.status, 1, wrong.stderr)
  assert.match(wrong.stderr, /Microsoft returned sib@outlook\.example instead of req@outlook\.example\. Check the access settings on the existing connector/)
  assert.equal(fs.readFileSync(sharedCache, 'utf8'), siblingCache)
  assert.deepEqual(fs.readdirSync(path.join(dir, 'ms365')).filter(f => f.startsWith('.login-')), [])

  // Probe failure: rejected, sibling cache untouched.
  const denied = run({ FAIL_PROBE: '1' })
  assert.equal(denied.status, 1, denied.stderr)
  assert.match(denied.stderr, /Mail denied/)
  assert.equal(fs.readFileSync(sharedCache, 'utf8'), siblingCache)
  assert.deepEqual(fs.readdirSync(path.join(dir, 'ms365')).filter(f => f.startsWith('.login-')), [])

  // Matching account + passing probe: migrates ms-req into its own folder, leaves ms-sib's shared cache intact.
  const ok = run({})
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(ok.stdout, /ms-req works as req@outlook\.example/)
  assert.equal(fs.readFileSync(sharedCache, 'utf8'), siblingCache, 'sibling cache stays untouched')
  const updated = loadConnectors()
  assert.equal(updated['ms-req'].env.MS365_MCP_TOKEN_CACHE_PATH, '${TASKDESK_KIT_HOME}/ms365/ms-req/token-cache.json')
  assert.ok(fs.existsSync(ms365TokenFile(updated['ms-req'])))
  assert.ok(loadSignins()['ms-req']?.signedInAt)
  const afterStatus = JSON.parse(execFileSync(process.execPath, [bin, 'gateway', 'status', '--json'], { env: { ...process.env, HOME: root, TASKDESK_KIT_HOME: dir }, encoding: 'utf8' }))
  assert.equal(afterStatus.connectors.find(r => r.name === 'ms-req').signedIn, true)
  assert.equal(afterStatus.connectors.find(r => r.name === 'ms-sib').signedIn, true)
})
