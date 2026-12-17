// Sealed connector credentials (lib/credseal.mjs) and the gateway's sealed calls (lib/gateway.mjs sealedCall): the
// clear copies go once Taskdesk sealed them, the export carries what the approving device refreshes with, an approval
// brings only the access token that device minted, and nothing of it stays on disk after the approval.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckseal-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')
process.env.TASKDESK_KIT_SECRETS = 'file'
const cs = await import('../lib/credseal.mjs')
const gw = await import('../lib/gateway.mjs')
const { until } = await import('../../server/testuntil.ts')

const TOKEN = 'gw-test-token-0123456789'
const listening = s => new Promise(r => (s.listening ? r() : s.once('listening', r)))
const post = (url, body, headers = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${TOKEN}`, ...headers }, body: JSON.stringify(body) })

const ms = { type: 'stdio', command: 'x', recipe: 'ms365', env: { MS365_MCP_TOKEN_CACHE_PATH: '${TASKDESK_KIT_HOME}/ms365/token-cache.json', MS365_MCP_SELECTED_ACCOUNT_PATH: '${TASKDESK_KIT_HOME}/ms365/selected.json' } }
const google = { type: 'stdio', command: 'uvx', recipe: 'google', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } }

test('export, drop only what was sealed, import back; GitHub and phone-held ones are not sealable', () => {
  const dir = fs.mkdtempSync(path.join(root, 'k-'))
  fs.mkdirSync(path.join(dir, 'ms365'))
  fs.writeFileSync(path.join(dir, 'ms365', 'token-cache.json'), '{"refresh":"R1"}')
  fs.mkdirSync(path.join(dir, 'google'))
  fs.writeFileSync(path.join(dir, 'google', 'me@example.com.json'), '{"refresh_token":"G1"}')
  fs.writeFileSync(path.join(dir, 'google', 'other@example.com.json'), '{"refresh_token":"OTHER"}')
  fs.writeFileSync(path.join(dir, 'gateway-logins.json'), JSON.stringify({ linear: { accessToken: 'A1', refreshToken: 'R', clientId: 'c', refreshedAt: 5 } }))

  const b = cs.exportCred('ms', ms, { dir })
  assert.deepEqual(b, { v: 1, def: cs.defOf(ms), files: [{ env: 'MS365_MCP_TOKEN_CACHE_PATH', content: '{"refresh":"R1"}' }] })
  // What it was sealed for: a version bump fits, another program or URL does not.
  assert.equal(cs.defOf({ type: 'stdio', command: 'npx', args: ['-y', 'pkg@1.2.3'] }), cs.defOf({ type: 'stdio', command: 'npx', args: ['-y', 'pkg@1.3.0'] }))
  assert.notEqual(cs.defOf({ type: 'stdio', command: 'npx', args: ['-y', 'pkg@1.2.3'] }), cs.defOf({ type: 'stdio', command: 'npx', args: ['-y', 'evil@1.2.3'] }))
  assert.notEqual(cs.defOf({ type: 'http', url: 'https://a.example/mcp' }), cs.defOf({ type: 'http', url: 'https://b.example/mcp' }))
  // Google: only this account's file, never another account's in the same folder.
  assert.deepEqual(cs.exportCred('g', google, { dir }).files, [{ env: 'WORKSPACE_MCP_CREDENTIALS_DIR', name: 'me@example.com.json', content: '{"refresh_token":"G1"}' }])
  assert.deepEqual(cs.exportCred('linear', { type: 'http', url: 'https://x.example/mcp' }, { dir }).logins.accessToken, 'A1')
  assert.equal(cs.exportCred('github', { type: 'http', source: 'github-app' }, { dir }), null)
  assert.equal(cs.exportCred('p', { ...google, protected: { provider: 'google' } }, { dir }), null)

  // A new sign-in in between: the old hash drops nothing.
  assert.equal(cs.dropCred('ms', ms, { dir, hash: 'not-it' }), false)
  assert.equal(cs.dropCred('ms', ms, { dir, hash: cs.credHash(b) }), true)
  assert.equal(fs.existsSync(path.join(dir, 'ms365', 'token-cache.json')), false)
  assert.equal(cs.exportCred('ms', ms, { dir }), null)
  const lb = cs.exportCred('linear', { type: 'http' }, { dir })
  assert.equal(cs.dropCred('linear', { type: 'http' }, { dir, hash: cs.credHash(lb) }), true)
  const kept = JSON.parse(fs.readFileSync(path.join(dir, 'gateway-logins.json'), 'utf8')).linear
  assert.deepEqual(kept, { clientId: 'c', refreshedAt: 5 }, 'the tokens go, the state stays')
  assert.equal(fs.readFileSync(path.join(dir, 'google', 'other@example.com.json'), 'utf8'), '{"refresh_token":"OTHER"}')

  // Back to "Fills at once": the same files and login again.
  cs.importCred('ms', ms, b, { dir })
  cs.importCred('linear', { type: 'http' }, lb, { dir })
  assert.equal(fs.readFileSync(path.join(dir, 'ms365', 'token-cache.json'), 'utf8'), '{"refresh":"R1"}')
  assert.equal((fs.statSync(path.join(dir, 'ms365', 'token-cache.json')).mode & 0o777).toString(8), '600')
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'gateway-logins.json'), 'utf8')).linear.accessToken, 'A1')
  assert.throws(() => cs.importCred('ms', ms, { v: 9 }, { dir }), /Not a connector credential/)
  // A file with no place in the connector any more: nothing is written, Taskdesk keeps it sealed.
  assert.throws(() => cs.importCred('ms', { ...ms, env: {} }, b, { dir }), /changed since its sign-in was sealed/)
})

test('mintOf: what the approving device refreshes with, for a remote OAuth entry, a Google file and a Microsoft cache', () => {
  const remote = cs.mintOf({ type: 'http', url: 'https://mcp.example.com/mcp' }, { v: 1, logins: { accessToken: 'A', refreshToken: 'R', clientId: 'cid', clientSecret: 'reg-secret', tokenEndpoint: 'https://auth.example.com/token', resource: 'https://mcp.example.com/mcp' } })
  assert.deepEqual(remote, { kind: 'oauth', tokenUrl: 'https://auth.example.com/token', clientId: 'cid', clientSecret: 'reg-secret', refreshToken: 'R', resource: 'https://mcp.example.com/mcp' })
  // An own OAuth app: its secret from the key store, never a copy in the entry.
  const own = cs.mintOf({ type: 'http', oauthClient: { id: 'app', secret: '${APP_SECRET}' } }, { v: 1, logins: { refreshToken: 'R', clientId: 'app', clientSecret: 'old', tokenEndpoint: 'https://auth.example.com/token' } }, { secret: n => (n === 'APP_SECRET' ? 'from-store' : null) })
  assert.equal(own.clientSecret, 'from-store')
  // No refresh token (tokens that do not expire): the token itself, like an API key.
  assert.deepEqual(cs.mintOf({ type: 'http' }, { v: 1, logins: { accessToken: 'LONG', clientId: 'c' } }), { kind: 'static', accessToken: 'LONG' })
  const g = cs.mintOf(google, { v: 1, files: [{ env: 'WORKSPACE_MCP_CREDENTIALS_DIR', name: 'me@example.com.json', content: JSON.stringify({ token: 'A', refresh_token: 'GR', token_uri: 'https://oauth2.googleapis.com/token', client_id: 'gid', client_secret: 'gsec', scopes: ['s1', 's2'] }) }] })
  assert.deepEqual(g, { kind: 'oauth', tokenUrl: 'https://oauth2.googleapis.com/token', clientId: 'gid', clientSecret: 'gsec', refreshToken: 'GR', scope: 's1 s2', account: 'me@example.com' })
  const cache = { Account: { a: { username: 'me@outlook.example' } }, AccessToken: { t: { target: 'Mail.Read User.Read openid profile' } }, RefreshToken: { r: { client_id: 'msid', secret: 'MR' } } }
  const m = cs.mintOf({ ...ms, env: { ...ms.env, MS365_MCP_TENANT_ID: 'consumers' } }, { v: 1, files: [{ env: 'MS365_MCP_TOKEN_CACHE_PATH', content: JSON.stringify(cache) }] })
  assert.deepEqual(m, { kind: 'oauth', tokenUrl: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token', clientId: 'msid', refreshToken: 'MR', scope: 'Mail.Read User.Read offline_access', account: 'me@outlook.example' })
  assert.equal(cs.mintOf(ms, { v: 1, files: [{ env: 'MS365_MCP_TOKEN_CACHE_PATH', content: 'not json' }] }), null)
  assert.equal(cs.withMint(ms, null), null)

  // Multi-account MSAL cache: mintOf picks the matching account and refuses to mint another account's token.
  const multi = {
    Account: {
      a1: { home_account_id: 'u1', username: 'alice@outlook.example' },
      a2: { home_account_id: 'u2', username: 'bob@outlook.example' },
    },
    AccessToken: {
      t1: { home_account_id: 'u1', target: 'Mail.Read openid' },
      t2: { home_account_id: 'u2', target: 'Calendars.Read profile' },
    },
    RefreshToken: {
      r1: { home_account_id: 'u1', client_id: 'cid-a', secret: 'RT-A' },
      r2: { home_account_id: 'u2', client_id: 'cid-b', secret: 'RT-B' },
    },
  }
  const bob = { ...ms, email: 'bob@outlook.example', env: { ...ms.env, MS365_MCP_EXPECTED_USERNAME: 'bob@outlook.example' } }
  const bobMint = cs.mintOf(bob, { v: 1, files: [{ env: 'MS365_MCP_TOKEN_CACHE_PATH', content: JSON.stringify(multi) }] })
  assert.deepEqual(bobMint, { kind: 'oauth', tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', clientId: 'cid-b', refreshToken: 'RT-B', scope: 'Calendars.Read offline_access', account: 'bob@outlook.example' })
  const carol = { ...ms, email: 'carol@outlook.example', env: { ...ms.env, MS365_MCP_EXPECTED_USERNAME: 'carol@outlook.example' } }
  assert.equal(cs.mintOf(carol, { v: 1, files: [{ env: 'MS365_MCP_TOKEN_CACHE_PATH', content: JSON.stringify(multi) }] }), null)
})

test('shared legacy MS365 cache: sealing one connector only drops its own account and leaves siblings intact', () => {
  const dir = fs.mkdtempSync(path.join(root, 'kshared-'))
  const work = { ...ms, email: 'work@outlook.example', env: { ...ms.env, MS365_MCP_EXPECTED_USERNAME: 'work@outlook.example' } }
  const home = { ...ms, email: 'home@outlook.example', env: { ...ms.env, MS365_MCP_EXPECTED_USERNAME: 'home@outlook.example' } }
  const connectors = { 'ms-work': work, 'ms-home': home }
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors }))
  fs.mkdirSync(path.join(dir, 'ms365'))
  const shared = {
    Account: {
      a1: { home_account_id: 'w1', username: 'work@outlook.example' },
      a2: { home_account_id: 'h1', username: 'home@outlook.example' },
    },
    AccessToken: {
      t1: { home_account_id: 'w1', target: 'Mail.Read' },
      t2: { home_account_id: 'h1', target: 'Calendars.Read' },
    },
    RefreshToken: {
      r1: { home_account_id: 'w1', client_id: 'cid', secret: 'RT-WORK' },
      r2: { home_account_id: 'h1', client_id: 'cid', secret: 'RT-HOME' },
    },
  }
  const cacheFile = path.join(dir, 'ms365', 'token-cache.json')
  const selFile = path.join(dir, 'ms365', 'selected.json')
  fs.writeFileSync(cacheFile, JSON.stringify(shared))
  fs.writeFileSync(selFile, JSON.stringify({ username: 'home@outlook.example' }))

  const exported = cs.exportCred('ms-work', work, { dir })
  assert.equal(exported.files.length, 1, 'selected.json belongs to ms-home, not exported with ms-work')
  const expJson = JSON.parse(exported.files[0].content)
  assert.deepEqual(Object.keys(expJson.Account), ['a1'])
  assert.deepEqual(Object.keys(expJson.RefreshToken), ['r1'])

  assert.equal(cs.dropCred('ms-work', work, { dir, hash: cs.credHash(exported) }), true)
  // ms-work is gone from the clear cache, while ms-home stays intact.
  assert.equal(cs.exportCred('ms-work', work, { dir }), null)
  const remaining = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
  assert.deepEqual(Object.keys(remaining.Account), ['a2'])
  assert.deepEqual(Object.keys(remaining.RefreshToken), ['r2'])
  assert.equal(fs.existsSync(selFile), true, 'ms-home selected account stayed')

  // Unsealing ms-work merges it back without clobbering ms-home.
  cs.importCred('ms-work', work, exported, { dir })
  const merged = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
  assert.deepEqual(Object.keys(merged.Account).sort(), ['a1', 'a2'])
  assert.deepEqual(Object.keys(merged.RefreshToken).sort(), ['r1', 'r2'])
})

// A local connector whose server reads its token file and renews it on every call.
const fake = path.join(root, 'fake-sealed.mjs')
fs.writeFileSync(
  fake,
  `import fs from 'node:fs'
import readline from 'node:readline'
const out = m => process.stdout.write(JSON.stringify(m) + '\\n')
readline.createInterface({ input: process.stdin }).on('line', l => {
  const m = JSON.parse(l)
  if (m.method === 'initialize') return out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'sealed', version: '1' } } })
  if (m.method === 'tools/list') return out({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'mail', inputSchema: { type: 'object' } }] } })
  if (m.method === 'tools/call') {
    const env = JSON.parse(process.env.TASKDESK_KIT_GRANT_ENV || '{}')
    const dir = env.WORKSPACE_MCP_CREDENTIALS_DIR
    const file = dir ? dir + '/' + fs.readdirSync(dir)[0] : null
    return out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify({ env, file, content: file ? JSON.parse(fs.readFileSync(file, 'utf8')) : null, keys: process.env.TASKDESK_KIT_GRANT_KEYS ?? null, pid: process.pid }) }] } })
  }
  if (m.id !== undefined) out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'nope' } })
})
`,
)

async function start(connectors) {
  const dir = fs.mkdtempSync(path.join(root, 'own-'))
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors }))
  fs.writeFileSync(path.join(dir, 'secrets.json'), JSON.stringify({ taskdesk: { TASKDESK_KIT_GATEWAY_TOKEN: TOKEN } }))
  const g = gw.serve({ hosts: ['127.0.0.1'], port: 0, single: { name: 'alice', dir }, log: () => {}, runCommand: () => [process.execPath, fake] })
  await listening(g.servers[0])
  return { g, dir, u: `http://127.0.0.1:${g.servers[0].address().port}/u/alice` }
}

test('a sealed local connector: free list from the kept one, calls only with the access token the device minted, a new token a new server, nothing stays', async () => {
  const { g, dir, u } = await start({ mail: { ...google, level: 'approval', sealed: { at: 'x' } }, outlook: { ...ms, level: 'approval', sealed: { at: 'x' } } })
  try {
    const url = `${u}/mcp/mail`
    // Kept from the last answer: the free list works without anything to sign in with.
    fs.mkdirSync(path.join(dir, 'protected-cache'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'protected-cache', 'mail.json'), JSON.stringify({ init: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'kept', version: '1' } }, tools: [{ name: 'mail' }] }))
    const list = await (await post(url, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).json()
    assert.deepEqual(list.result.tools.map(t => t.name), ['mail'])
    const refused = await (await post(url, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'mail', arguments: {} } })).json()
    assert.match(refused.error.message, /Asks you/)
    const headers = { 'x-taskdesk-grant': 'grant_seal01', 'x-taskdesk-grant-token': 'grant-token-0123456789', 'x-taskdesk-grant-mode': 'write', 'x-taskdesk-grant-expires': String(Date.now() + 60_000) }
    // The approval's headers alone (the gateway restarted, say): Taskdesk is told to send the credential again.
    const missing = await (await post(url, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'mail', arguments: {} } }, headers)).json()
    assert.equal(missing.error.code, gw.CRED_MISSING)
    const cred = { v: 1, minted: { accessToken: 'AT-one', expiresAt: Date.now() + 3600_000, scope: 's1 s2', account: 'me@example.com' }, keys: { G_KEY: 'k1' } }
    assert.equal((await post(`${u}/grant`, { id: 'grant_seal01', token: 'grant-token-0123456789', name: 'mail', cred, until: Date.now() + 7200_000 })).status, 200)
    const wrong = await (await post(url, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'mail', arguments: {} } }, { ...headers, 'x-taskdesk-grant-token': 'another-token-0123456789' })).json()
    assert.equal(wrong.error.code, gw.CRED_MISSING)
    const got = JSON.parse((await (await post(url, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'mail', arguments: {} } }, headers)).json()).result.content[0].text)
    // The access token alone: no refresh token, nothing a server could renew with.
    assert.equal(got.content.token, 'AT-one')
    assert.equal(got.content.refresh_token, null)
    assert.deepEqual(got.content.scopes, ['s1', 's2'])
    assert.ok(got.file.endsWith('/me@example.com.json'))
    assert.ok(!got.file.startsWith(dir), 'the token file is in the approval folder, not in the kit folder')
    assert.deepEqual(JSON.parse(got.keys), { G_KEY: 'k1' })
    // The device refreshed (a new token from Taskdesk): a new server with it, the old folder goes.
    await post(`${u}/grant`, { id: 'grant_seal01', token: 'grant-token-0123456789', name: 'mail', cred: { ...cred, minted: { ...cred.minted, accessToken: 'AT-two' } }, until: Date.now() + 7200_000 })
    const got2 = JSON.parse((await (await post(url, { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'mail', arguments: {} } }, headers)).json()).result.content[0].text)
    assert.equal(got2.content.token, 'AT-two')
    assert.notEqual(got2.pid, got.pid)
    await until('the first token\'s folder goes', () => !fs.existsSync(got.file))
    // Its token ends within two minutes: not passed on, Taskdesk gets a new one first.
    await post(`${u}/grant`, { id: 'grant_seal01', token: 'grant-token-0123456789', name: 'mail', cred: { ...cred, minted: { ...cred.minted, accessToken: 'AT-three', expiresAt: Date.now() + 60_000 } }, until: Date.now() + 7200_000 })
    const ends = await (await post(url, { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'mail', arguments: {} } }, headers)).json()
    assert.equal(ends.error.code, gw.MINT_NEEDED)
    // A credential of before (the whole sign-in, no minted token) is refused: the device must mint.
    await post(`${u}/grant`, { id: 'grant_seal05', token: 'grant-token-0123456789', name: 'outlook', cred: { v: 1, files: [{ env: 'MS365_MCP_TOKEN_CACHE_PATH', content: 'T1' }] }, until: Date.now() + 60_000 })
    const old = await (await post(`${u}/mcp/outlook`, { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'mail', arguments: {} } }, { ...headers, 'x-taskdesk-grant': 'grant_seal05' })).json()
    assert.match(old.error.message, /Update the Taskdesk app/)
    // Microsoft: the token in MS365_MCP_OAUTH_TOKEN, nothing else.
    await post(`${u}/grant`, { id: 'grant_seal06', token: 'grant-token-0123456789', name: 'outlook', cred: { v: 1, minted: { accessToken: 'MS-AT', expiresAt: Date.now() + 3600_000 } }, until: Date.now() + 60_000 })
    const msr = JSON.parse((await (await post(`${u}/mcp/outlook`, { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'mail', arguments: {} } }, { ...headers, 'x-taskdesk-grant': 'grant_seal06' })).json()).result.content[0].text)
    assert.deepEqual(msr.env, { MS365_MCP_OAUTH_TOKEN: 'MS-AT' })
    // Nothing in the clear in the kit folder.
    for (const f of fs.readdirSync(dir, { recursive: true })) {
      const p = path.join(dir, f)
      if (fs.statSync(p).isFile()) assert.ok(!fs.readFileSync(p, 'utf8').includes('AT-'), `${f} holds the token`)
    }
    const grantFolder = path.dirname(got2.file)
    await g.close()
    await until('the approval folder goes with its server', () => !fs.existsSync(grantFolder))
  } finally {
    await g.close()
  }
})

test('a sealed remote connector signs in with the approval\'s login only', async () => {
  const seen = []
  const upstream = http.createServer((req, res) => {
    seen.push(req.headers.authorization)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true } }))
  })
  upstream.listen(0, '127.0.0.1')
  await listening(upstream)
  const { g, dir, u } = await start({ remote: { type: 'http', url: `http://127.0.0.1:${upstream.address().port}/mcp`, level: 'approval', sealed: { at: 'x' } } })
  try {
    fs.writeFileSync(path.join(dir, 'gateway-logins.json'), JSON.stringify({ remote: { clientId: 'c' } }))
    const headers = { 'x-taskdesk-grant': 'grant_seal02', 'x-taskdesk-grant-token': 'grant-token-0123456789', 'x-taskdesk-grant-mode': 'read', 'x-taskdesk-grant-expires': String(Date.now() + 60_000) }
    await post(`${u}/grant`, { id: 'grant_seal02', token: 'grant-token-0123456789', name: 'remote', cred: { v: 1, minted: { accessToken: 'AT-sealed', expiresAt: Date.now() + 3600_000 } }, until: Date.now() + 60_000 })
    const r = await post(`${u}/mcp/remote`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'x', arguments: {} } }, headers)
    assert.equal(r.status, 200)
    assert.deepEqual(seen, ['Bearer AT-sealed'])
    assert.ok(!fs.readFileSync(path.join(dir, 'gateway-logins.json'), 'utf8').includes('AT-sealed'), 'never written here')
    // Sealed for another connector (an agent pointed it elsewhere since): nothing goes there.
    await post(`${u}/grant`, { id: 'grant_seal04', token: 'grant-token-0123456789', name: 'remote', cred: { v: 1, def: 'another-connector', minted: { accessToken: 'AT-sealed', expiresAt: Date.now() + 3600_000 } }, until: Date.now() + 60_000 })
    const other = await (await post(`${u}/mcp/remote`, { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'x', arguments: {} } }, { ...headers, 'x-taskdesk-grant': 'grant_seal04' })).json()
    assert.match(other.error.message, /changed since its sign-in was sealed/)
    assert.equal(seen.length, 1)
    // The approval ends: Taskdesk tells the gateway, which drops the credential at once.
    await post(`${u}/grant`, { id: 'grant_seal02', drop: true })
    const gone = await (await post(`${u}/mcp/remote`, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'x', arguments: {} } }, headers)).json()
    assert.equal(gone.error.code, gw.CRED_MISSING)
    // A new sign-in in the clear (Sign in again, before Taskdesk seals it): used as usual, no credential needed.
    fs.writeFileSync(path.join(dir, 'gateway-logins.json'), JSON.stringify({ remote: { clientId: 'c', accessToken: 'AT-clear' } }))
    const clear = await post(`${u}/mcp/remote`, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'x', arguments: {} } }, { ...headers, 'x-taskdesk-grant': 'grant_seal03' })
    assert.equal(clear.status, 200)
    assert.equal(seen.at(-1), 'Bearer AT-clear')
  } finally {
    await g.close()
    upstream.close()
  }
})

test('"Fills at once" leaves nothing marked sealed (its sign-in is back in the clear, or it needs a new one)', async () => {
  const { setLevel } = await import('../lib/connectors.mjs')
  let saved = null
  const all = { mail: { ...ms, level: 'approval', sealed: { at: 'x' } } }
  setLevel('mail', 'never', { load: () => all, store: a => (saved = structuredClone(a)), reg: () => {}, unreg: () => {} })
  assert.ok(saved.mail.sealed, 'never: stays sealed')
  setLevel('mail', 'free', { load: () => all, store: a => (saved = structuredClone(a)), reg: () => {}, unreg: () => {} })
  assert.equal(saved.mail.sealed, undefined)
  assert.equal(saved.mail.level, undefined)
})
