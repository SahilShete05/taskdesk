// taskdesk add <service> --account <name> (lib/connectors.mjs): an account never replaces another connector.
// HOME / TASKDESK_KIT_HOME are temp folders, keys in a file.
// Run: node --test test/connector-accounts.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckacct-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')
process.env.TASKDESK_KIT_SECRETS = 'file'
const { addConnector, annotate, loadConnectors, saveConnectors } = await import('../lib/connectors.mjs')

test('an --account name with no Latin letter or digit is refused, and the existing connector stays as it was', async () => {
  const linear = { source: 'recipe', recipe: 'linear', type: 'http', url: 'https://mcp.linear.app/mcp', headers: { Authorization: 'Bearer ${LINEAR_API_KEY}' }, email: 'first@example.com' }
  saveConnectors({ linear })
  await assert.rejects(addConnector('linear', { account: 'Работа', noPrompt: true, quiet: true }), /--account Работа: .*Latin letter or digit/)
  assert.deepEqual(loadConnectors(), { linear })
})

test('annotate: a level set while it waits for the network stays (#2737)', async () => {
  saveConnectors({ docs: { source: 'url', type: 'http', url: 'https://docs.example.com/mcp' } })
  const realFetch = globalThis.fetch
  let open
  const gate = new Promise(r => (open = r))
  globalThis.fetch = async () => {
    await gate
    throw new Error('offline')
  }
  try {
    const running = annotate()
    saveConnectors({ docs: { ...loadConnectors().docs, level: 'never' } })
    open()
    await running
  } finally {
    globalThis.fetch = realFetch
  }
  assert.equal(loadConnectors().docs.level, 'never')
  assert.equal(loadConnectors().docs.login, 'unknown', 'annotate still fills in the login method')
})

test('adding a second connector for the same service with an already-used email is rejected', async () => {
  const first = { source: 'recipe', recipe: 'linear', type: 'http', url: 'https://mcp.linear.app/mcp', headers: { Authorization: 'Bearer ${LINEAR_API_KEY}' }, email: 'same@example.com' }
  saveConnectors({ linear: first })
  await assert.rejects(
    addConnector('linear', { account: 'dup', email: 'SAME@example.com', noPrompt: true, quiet: true }),
    /SAME@example\.com is already added as "linear"/,
  )
  assert.equal(loadConnectors()['linear-dup'], undefined)
  await addConnector('linear', { account: 'second', email: 'other@example.com', noPrompt: true, quiet: true })
  assert.equal(loadConnectors()['linear-second']?.email, 'other@example.com')
})
