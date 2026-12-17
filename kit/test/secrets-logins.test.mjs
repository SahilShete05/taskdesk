// Keys in other services (Keychain style), their metadata and checks (lib/secrets.mjs, lib/secretcheck.mjs), and the
// state of gateway logins with the last renewal error (lib/gateway.mjs). Temp HOME, file store, fake fetch.
// Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'taskdesk')
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cksec-')))
const KIT = path.join(root, '.config', 'taskdesk')
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = KIT
process.env.TASKDESK_KIT_SECRETS = 'file'
const sec = await import('../lib/secrets.mjs')
const chk = await import('../lib/secretcheck.mjs')
const gw = await import('../lib/gateway.mjs')

const env = { ...process.env, HOME: root, TASKDESK_KIT_HOME: KIT, TASKDESK_KIT_SECRETS: 'file' }
const kit = (args, input) => spawnSync(process.execPath, [BIN, ...args], { env, input, encoding: 'utf8' })

test('a key in another service: stored from stdin, listed with its date, read back, deleted', () => {
  const set = kit(['secret', 'set', 'api', '--service', 'example-mail', '--stdin'], 'VALUE-ONE\n')
  assert.equal(set.status, 0, set.stderr)
  assert.doesNotMatch(set.stdout + set.stderr, /VALUE-ONE/, 'never echoed')
  assert.equal(fs.statSync(path.join(KIT, 'secrets.json')).mode & 0o777, 0o600)
  assert.equal(fs.statSync(path.join(KIT, 'secrets-meta.json')).mode & 0o777, 0o600)
  const list = JSON.parse(kit(['secret', 'list', '--json']).stdout)
  const item = list.items.find(i => i.service === 'example-mail' && i.name === 'api')
  assert.ok(item?.updatedAt, 'when it was stored')
  assert.doesNotMatch(JSON.stringify(list), /VALUE-ONE/)
  assert.equal(kit(['secret', 'get', 'api', '--service', 'example-mail']).stdout, 'VALUE-ONE', 'exact value, no newline')
  assert.equal(kit(['secret', 'get', 'nope', '--service', 'example-mail']).status, 1)
  assert.match(kit(['secret', 'rm', 'api', '--service', 'example-mail']).stdout, /Deleted example-mail\/api/)
  assert.equal(JSON.parse(kit(['secret', 'list', '--json']).stdout).items.some(i => i.service === 'example-mail'), false)
})

test("the kit's own services and bad names are refused", () => {
  assert.throws(() => sec.setItem('taskdesk-accounts', 'x', 'v'), /Not a service/)
  assert.throws(() => sec.setItem('has space', 'x', 'v'), /Not a service/)
  assert.throws(() => sec.setItem('example', '../x', 'v'), /Not a key name/)
  assert.notEqual(kit(['secret', 'set', 'x', '--service', 'example']).status, 0, 'another service needs --stdin')
})

test("the link to Taskdesk and the gateway's key are not handed out by secret get", () => {
  sec.setSecrets({ TASKDESK_KIT_VAULT: 'LINK-VALUE-not-json', TASKDESK_KIT_GATEWAY_TOKEN: 'GATEWAY-KEY-VALUE' })
  for (const name of ['TASKDESK_KIT_VAULT', 'TASKDESK_KIT_GATEWAY_TOKEN']) {
    const r = kit(['secret', 'get', name])
    assert.notEqual(r.status, 0, name)
    assert.equal(r.stdout, '', `${name} was printed`)
    assert.match(r.stderr, /kit's own key/)
  }
})

test('checks: by prefix or by secret-checks.json; result recorded without the value', async () => {
  sec.setItem('example-pay', 'secret', 'sk_test_abc')
  sec.setItem('example-cdn', 'token', 'plain-token')
  sec.setItem('example-misc', 'thing', 'no-known-prefix')
  fs.writeFileSync(chk.CHECKS, JSON.stringify({ 'example-cdn/token': { url: 'https://api.example.com/verify', auth: 'header:x-api-key' }, 'example-misc/thing': { url: 'http://insecure.example.com' } }))
  const seen = []
  const f = async (url, init) => {
    seen.push({ url, headers: init.headers })
    return new Response(JSON.stringify({}), { status: url.includes('example.com') ? 401 : 200 })
  }
  const pay = await chk.checkSecret('example-pay', 'secret', { f })
  assert.equal(pay.ok, true)
  assert.equal(seen[0].url, 'https://api.stripe.com/v1/balance')
  assert.equal(seen[0].headers.authorization, 'Bearer sk_test_abc')
  const cdn = await chk.checkSecret('example-cdn', 'token', { f })
  assert.equal(cdn.ok, false)
  assert.equal(cdn.status, 401)
  assert.equal(seen[1].headers['x-api-key'], 'plain-token')
  assert.doesNotMatch(JSON.stringify(cdn), /plain-token/)
  sec.setItem('example-pay', 'restricted', 'rk_live_abc')
  assert.equal((await chk.checkSecret('example-pay', 'restricted', { f: async () => new Response('{}', { status: 403 }) })).ok, true, 'a restricted Stripe key without balance access still works')
  const misc = await chk.checkSecret('example-misc', 'thing', { f })
  assert.equal(misc.ok, null, 'an http check URL is not used')
  assert.equal(seen.length, 2)
  const down = await chk.checkSecret('example-pay', 'secret', { f: async () => { throw new Error('offline') } })
  assert.equal(down.ok, null, 'unreachable is unknown, not broken')
  // A rate limit or an outage says nothing about the key: unknown, and the last check's failure is not made up.
  const busy = await chk.checkSecret('example-pay', 'secret', { f: async () => new Response(JSON.stringify({ error: { message: 'Too many requests' } }), { status: 429 }) })
  assert.deepEqual([busy.ok, busy.status, busy.detail], [null, 429, 'Stripe could not check it now (429: Too many requests); try again later'])
  assert.equal((await chk.checkSecret('example-pay', 'secret', { f: async () => new Response('<html>Bad gateway</html>', { status: 502 }) })).ok, null)
  const items = sec.listItems()
  assert.equal(items.find(i => i.service === 'example-cdn').check.ok, false)
  assert.ok(items.find(i => i.service === 'example-cdn').updatedAt, 'a check keeps the stored date')
  assert.doesNotMatch(fs.readFileSync(sec.META, 'utf8'), /plain-token|sk_test_abc/)
})

test('checks: the built-in ones by prefix, and hasCheck says whether a Check can do anything', () => {
  const what = v => chk.checkFor('x', 'y', v, {})?.what ?? null
  assert.equal(what('sk-or-v1-0123456789abcdef'), 'OpenRouter')
  assert.equal(what('sk-proj-0123456789abcdefghijKLMN'), 'OpenAI')
  assert.equal(what('sk-ant-api03-0123456789abcdefghij'), 'Anthropic', 'an Anthropic key goes to Anthropic, never to OpenAI')
  assert.equal(what('sk-ant-oat01-0123456789abcdefghij'), null, "a Claude subscription's sign-in token is no API key")
  assert.equal(what('gsk_0123456789abcdefghijKLMNOPqrst'), 'Groq')
  assert.equal(what('xai-0123456789abcdefghijKLMNOPqrst'), 'xAI')
  assert.equal(what('hf_0123456789abcdefghijKLMNOPqrst'), 'Hugging Face')
  // Anthropic takes the key in x-api-key with its API version, never as a bearer token.
  const ant = chk.checkFor('x', 'y', 'sk-ant-api03-abc', {})
  assert.deepEqual(chk.headersFor(ant, 'sk-ant-api03-abc'), { accept: 'application/json', 'user-agent': 'taskdesk-secret-check', 'anthropic-version': '2023-06-01', 'x-api-key': 'sk-ant-api03-abc' })
  assert.equal(what('pat-eu1-0123-4567'), 'HubSpot')
  assert.equal(what('cal_live_0123abcd'), 'Cal.com')
  assert.equal(what('KEY0123456789ABCDEF0123456789_abc'), 'Telnyx')
  assert.equal(what('pk_live_abc'), null, 'a publishable Stripe key has no check')
  sec.setItem('example-h', 'token', 'pat-na1-abc')
  sec.setItem('example-h', 'other', 'nothing-known')
  assert.equal(chk.hasCheck('example-h', 'token'), true)
  assert.equal(chk.hasCheck('example-h', 'other'), false)
  assert.equal(chk.hasCheck('example-h', 'missing'), false)
})

test('verdict: what an answer says about a key, the same for the kit and the server', () => {
  const stripe = chk.checkFor('x', 'y', 'sk_test_abc', {})
  const resend = chk.checkFor('x', 'y', 're_abc', {})
  const slack = chk.checkFor('x', 'y', 'xoxb-abc', {})
  const v = (c, status, j = null) => chk.verdict(c, status, j)
  assert.deepEqual(v(stripe, 200), { ok: true, detail: 'Stripe accepted it' })
  assert.deepEqual(v(stripe, 401, { error: { message: 'Invalid API Key provided' } }), { ok: false, detail: 'Stripe refused it (401: Invalid API Key provided)' })
  assert.equal(v(stripe, 403).ok, true, 'a restricted Stripe key')
  assert.equal(v(resend, 401, { name: 'restricted_api_key', message: 'This API key is restricted to only send emails' }).ok, true)
  assert.equal(v(resend, 401, { message: 'API key is invalid' }).ok, false)
  assert.equal(v(slack, 200, { ok: false, error: 'invalid_auth' }).detail, 'Slack refused it (200: invalid_auth)')
  assert.equal(v(slack, 200, { ok: true }).ok, true)
  for (const status of [429, 500, 502, 503, 529]) assert.equal(v(stripe, status).ok, null, `${status} is unknown`)
  assert.equal(v(stripe, 404).ok, false)
  assert.deepEqual(chk.unreachable(stripe, Object.assign(new Error('t'), { name: 'TimeoutError' })), { ok: null, detail: 'Stripe not reachable (timeout)' })
})

test('login state: a failed renewal is kept on the login and shown until it works again', async () => {
  const dir = fs.mkdtempSync(path.join(root, 'p-'))
  fs.writeFileSync(path.join(dir, 'secrets.json'), JSON.stringify({ 'taskdesk': {} }))
  const store = gw.storeAt(dir, 'kim')
  const url = 'https://mcp.example.com/mcp'
  store.saveLogin('svc', { serverUrl: url, clientId: 'cid', accessToken: 'AT', refreshToken: 'RT', expiresAt: Date.now() - 1000 })
  assert.equal(gw.loginState(store.logins().svc), 'ok', 'expired but renews itself')
  const f = async u => (String(u).includes('/token') ? new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }) : new Response('{}', { status: 404 }))
  await assert.rejects(gw.accessToken(store, 'svc', { url }, { f }), /could not be renewed \(token endpoint 400 invalid_grant\)/)
  const l = store.logins().svc
  assert.match(l.error, /invalid_grant/)
  assert.equal(gw.loginState(l), 'error')
  assert.equal(gw.loginState({ accessToken: 'a', expiresAt: 1 }), 'expired')
  assert.equal(gw.loginState(undefined), 'needs-login')
  const ok = async u => (String(u).includes('/token') ? new Response(JSON.stringify({ access_token: 'AT2', expires_in: 3600 }), { status: 200 }) : new Response('{}', { status: 404 }))
  assert.equal(await gw.accessToken(store, 'svc', { url }, { f: ok }), 'AT2')
  assert.equal(store.logins().svc.error, undefined, 'a working renewal clears it')
})

test('a sign-in made at another address under the same name is none: never sent, never renewed there, shown as needs-login', async () => {
  const dir = fs.mkdtempSync(path.join(root, 'p-'))
  fs.writeFileSync(path.join(dir, 'secrets.json'), JSON.stringify({ 'taskdesk': {} }))
  const store = gw.storeAt(dir, 'kim')
  store.saveLogin('svc', { serverUrl: 'https://mcp.example.com/mcp', clientId: 'cid', accessToken: 'AT', refreshToken: 'RT', expiresAt: Date.now() - 1000 })
  const calls = []
  const f = async u => (calls.push(String(u)), new Response(JSON.stringify({ access_token: 'AT2', expires_in: 3600 }), { status: 200 }))
  const other = { url: 'https://other.example.net/mcp' }
  assert.equal(gw.loginOf(store, 'svc', other), undefined)
  await assert.rejects(gw.accessToken(store, 'svc', other, { f }), /has no login on the server/)
  await assert.rejects(gw.accessToken(store, 'svc', other, { force: true, f }), /has no login on the server/)
  assert.deepEqual(calls, [], 'nothing went to either service')
  assert.equal(store.logins().svc.accessToken, 'AT', 'the old sign-in is left as it is')
  // The same address (a trailing slash aside) and a sign-in from before serverUrl was kept still count.
  assert.equal(gw.loginOf(store, 'svc', { url: 'https://mcp.example.com/mcp/' })?.accessToken, 'AT')
  store.saveLogin('old', { accessToken: 'OLD' })
  assert.equal(gw.loginOf(store, 'old', other)?.accessToken, 'OLD')
  assert.equal(gw.isOpen({ login: 'open', url: other.url }, gw.loginOf(store, 'svc', other)), true, 'an open server under the name stays open')
})

test('gateway status --json: state and error per login connector, never a token', () => {
  fs.writeFileSync(path.join(KIT, 'connectors.json'), JSON.stringify({ connectors: { svc: { type: 'http', url: 'https://mcp.example.com/mcp' }, gone: { type: 'http', url: 'https://other.example.com/mcp' } } }))
  fs.writeFileSync(path.join(KIT, 'gateway.json'), JSON.stringify({ person: 'kim', port: 7391 }))
  fs.writeFileSync(path.join(KIT, 'gateway-logins.json'), JSON.stringify({ svc: { accessToken: 'TOKEN-XYZ', refreshToken: 'R', clientId: 'c', error: 'the login could not be renewed (token endpoint 400 invalid_grant)', errorAt: 1 }, gone: { serverUrl: 'https://mcp.example.com/mcp', accessToken: 'TOKEN-OLD' } }))
  const r = kit(['gateway', 'status', '--json'])
  assert.equal(r.status, 0, r.stderr)
  const j = JSON.parse(r.stdout)
  const svc = j.connectors.find(c => c.name === 'svc')
  assert.equal(svc.state, 'error')
  assert.match(svc.error, /invalid_grant/)
  assert.equal(j.connectors.find(c => c.name === 'gone').state, 'needs-login', 'a sign-in made at another address does not count')
  assert.doesNotMatch(r.stdout, /TOKEN-XYZ|TOKEN-OLD/)
})

test('gateway status --json: the keys a connector uses, its account and whether it is protected (names only)', () => {
  fs.writeFileSync(path.join(KIT, 'connectors.json'), JSON.stringify({ connectors: {
    gh: { type: 'http', url: 'https://api.example.com/mcp', headers: { Authorization: 'Bearer ${GH_TOKEN}' } },
    mail: { type: 'stdio', command: 'uvx', args: ['workspace-mcp'], env: { CLIENT: '${G_CLIENT}' }, email: 'me@example.com' },
    priv: { type: 'stdio', command: 'uvx', args: ['workspace-mcp'], email: 'me@private.example', protected: { provider: 'google', email: 'me@private.example' } },
  } }))
  fs.writeFileSync(path.join(KIT, 'gateway.json'), JSON.stringify({ person: 'kim', port: 7391 }))
  const r = kit(['gateway', 'status', '--json'])
  assert.equal(r.status, 0, r.stderr)
  const by = Object.fromEntries(JSON.parse(r.stdout).connectors.map(c => [c.name, c]))
  assert.deepEqual(by.gh.keys, ['GH_TOKEN'])
  assert.equal(by.gh.kind, 'key')
  assert.equal(by.mail.email, 'me@example.com')
  assert.equal(by.mail.protected, undefined)
  assert.equal(by.priv.protected, 'google')
})
