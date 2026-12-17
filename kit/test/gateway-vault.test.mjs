// Gateway keys through the vaults (lib/gateway.mjs storeAt, lib/secrets.mjs vaultLink): keys only in the vaults reach
// the gateway (including own OAuth app renewals), also when Taskdesk writes or renews the link while the gateway runs.
// Temp HOME / TASKDESK_KIT_HOME, file store, fake calls (no network).
// Run: node --test test/gateway-vault.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gwvault-')))
after(() => fs.rmSync(root, { recursive: true, force: true }))
const KIT = path.join(root, '.config', 'taskdesk')
fs.mkdirSync(KIT, { recursive: true })
Object.assign(process.env, { HOME: root, TASKDESK_KIT_HOME: KIT, TASKDESK_KIT_SECRETS: 'file' })
const STORE = path.join(KIT, 'secrets.json')
const link = key => JSON.stringify({ v: 1, url: 'http://127.0.0.1:5270', key })
// Another process writes the link: straight into the file, not through setLink.
const writeLink = key => fs.writeFileSync(STORE, JSON.stringify({ taskdesk: { TASKDESK_KIT_GATEWAY_TOKEN: 'gw', ...(key ? { TASKDESK_KIT_VAULT: link(key) } : {}) } }), { mode: 0o600 })
writeLink(null)
const sec = await import('../lib/secrets.mjs')
const gw = await import('../lib/gateway.mjs')

test('a key only in the vaults reaches the gateway, also after a first or a renewed link', () => {
  let good = 'tdk_one'
  const vault = { A_KEY: 'a', B_KEY: 'b', C_KEY: 'c' }
  sec._setCall((l, _p, o) => (l.key === good ? { status: 200, body: { kitapi: 1, value: vault[o.body.name] } } : { status: 401, body: { kitapi: 1 } }))
  const store = gw.storeAt(KIT, 'alice')
  assert.equal(store.secret('A_KEY'), null, 'no link yet')
  writeLink('tdk_one')
  assert.equal(store.secret('B_KEY'), 'b', 'the first link, made while the gateway runs')
  good = 'tdk_two'
  writeLink('tdk_two')
  assert.equal(store.secret('C_KEY'), 'c', 'a renewed link')
})

test('own OAuth app sign-in renews when its client secret is only in the vaults', async () => {
  let good = 'tdk_oauth_one'
  sec._setCall((l, _p, o) => (l.key === good && o.body.name === 'OWN_OAUTH_SECRET' ? { status: 200, body: { kitapi: 1, value: 'vault-client-secret' } } : { status: 401, body: { kitapi: 1 } }))
  writeLink('tdk_oauth_one')
  const store = gw.storeAt(KIT, 'alice')
  const c = { type: 'http', url: 'https://mcp.svc.example.com/mcp', oauthClient: { id: 'own-cid', secret: '${OWN_OAUTH_SECRET}' } }
  store.saveLogin('svc', {
    accessToken: 'at-1',
    refreshToken: 'rt-1',
    expiresAt: Date.now() - 1000,
    clientId: 'own-cid',
    tokenEndpoint: 'https://auth.svc.example.com/token',
    serverUrl: c.url,
  })
  const sent = []
  const f = async (_url, init) => {
    const p = Object.fromEntries(new URLSearchParams(init.body.toString()))
    sent.push(p)
    if (p.client_secret !== 'vault-client-secret') return new Response(JSON.stringify({ error: 'invalid_client' }), { status: 401, headers: { 'content-type': 'application/json' } })
    return new Response(JSON.stringify({ access_token: 'at-2', refresh_token: 'rt-2', expires_in: 3600 }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  good = 'tdk_oauth_two'
  writeLink('tdk_oauth_two')
  assert.equal(await gw.accessToken(store, 'svc', c, { force: true, f }), 'at-2')
  assert.equal(sent.at(-1).client_secret, 'vault-client-secret')
})
