// The Inbox's Slack view (lib/slackview.mjs): one Slack conversation as it looks, read with the person's own token.
// Pure parts, then the read end to end against a fake Slack. HOME / TASKDESK_KIT_HOME are temp.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckslack-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, 'kit')
process.env.XDG_CACHE_HOME = path.join(root, 'cache')
const dir = process.env.TASKDESK_KIT_HOME
fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: { 'slack-acme': { recipe: 'slack', type: 'stdio', env: { SLACK_MCP_XOXP_TOKEN: 'xoxp-test' } }, 'google-x': { recipe: 'google', env: {} } } }))
const v = await import('../lib/slackview.mjs')
const { runSync } = await import('../lib/inboxsync.mjs')

const ok = j => new Response(JSON.stringify(j), { headers: { 'content-type': 'application/json' } })

test('permalink, channelInfo, fileOf, resolveEmoji, emojiNames', () => {
  assert.equal(v.permalink('https://x.slack.com/', 'C1', '1700000000.000100'), 'https://x.slack.com/archives/C1/p1700000000000100')
  assert.equal(v.permalink('https://x.slack.com', 'C1', '1700000001.000200', '1700000000.000100'), 'https://x.slack.com/archives/C1/p1700000001000200?thread_ts=1700000000.000100&cid=C1')
  assert.deepEqual(v.channelInfo({ id: 'D1', is_im: true, user: 'U1' }), { id: 'D1', kind: 'dm', user: 'U1' })
  assert.deepEqual(v.channelInfo({ id: 'G1', is_private: true, name: 'secret' }), { id: 'G1', kind: 'private', name: 'secret' })
  assert.deepEqual(v.channelInfo(undefined, 'C9'), { id: 'C9', kind: 'channel', name: 'C9' })
  // Only Slack's own file host gets the token.
  assert.equal(v.fileOf({ id: 'F1', name: 'a.png', mimetype: 'image/png', thumb_480: 'https://files.slack.com/a.png' }).thumb, 'https://files.slack.com/a.png')
  assert.equal(v.fileOf({ id: 'F2', name: 'a.png', mimetype: 'image/png', thumb_480: 'https://evil.example/a.png' }).thumb, undefined)
  assert.equal(v.fileOf({ id: 'F3', name: 'a.svg', mimetype: 'image/svg+xml', thumb_480: 'https://files.slack.com/a.svg' }).thumb, undefined)
  assert.deepEqual(v.fileOf({ id: 'F4', mode: 'tombstone' }), { id: 'F4', name: 'File', gone: true })
  assert.deepEqual(v.resolveEmoji({ party: 'https://emoji.slack-edge.com/p.gif', yay: 'alias:party', smile2: 'alias:smile', bad: 'http://x' }, ['party', 'yay', 'smile2', 'bad', 'none']), { party: 'https://emoji.slack-edge.com/p.gif', yay: 'https://emoji.slack-edge.com/p.gif' })
  assert.deepEqual([...v.emojiNames({ text: 'hi :wave::skin-tone-2: :party:', reactions: [{ name: '+1::skin-tone-3' }] })].sort(), ['+1', 'party', 'wave'])
})

function fakeSlack() {
  const asked = []
  const fetcher = async (url, init = {}) => {
    const u = new URL(url)
    asked.push(`${u.hostname}${u.pathname}`)
    if (u.hostname === 'files.slack.com') {
      assert.equal(init.headers.Authorization, 'Bearer xoxp-test')
      return new Response(Buffer.from([1, 2, 3]), { headers: { 'content-type': 'image/png' } })
    }
    assert.equal(u.hostname, 'slack.com')
    assert.equal(init.headers.Authorization, 'Bearer xoxp-test')
    const m = u.pathname.slice('/api/'.length)
    if (m === 'auth.test') return ok({ ok: true, user_id: 'ME', team_id: 'T1', team: 'Acme', url: 'https://acme.slack.com/' })
    if (m === 'conversations.info') return ok({ ok: true, channel: { id: 'C1', name: 'general', is_channel: true } })
    if (m === 'conversations.replies')
      return ok({
        ok: true,
        messages: [
          { ts: '1700000000.000100', user: 'U1', text: 'Plan for *Friday* <@ME> :party:', reply_count: 2, files: [{ id: 'F1', name: 'plan.png', mimetype: 'image/png', thumb_480: 'https://files.slack.com/plan.png' }, { id: 'F2', name: 'notes.pdf', title: 'Notes', mimetype: 'application/pdf', pretty_type: 'PDF', size: 2048, permalink: 'https://acme.slack.com/files/F2' }], reactions: [{ name: 'thumbsup', count: 2, users: ['U1', 'ME'] }] },
          { ts: '1700000001.000200', thread_ts: '1700000000.000100', user: 'ME', text: 'ok', edited: { ts: '1' } },
          { ts: '1700000002.000300', thread_ts: '1700000000.000100', subtype: 'bot_message', bot_profile: { name: 'CI', icons: { image_72: 'https://avatars.slack-edge.com/ci.png' } }, text: 'build green', attachments: [{ color: '36a64f', title: 'Run 5', title_link: 'https://ci.example/5', text: 'passed' }] },
        ],
      })
    if (m === 'users.info') return ok({ ok: true, user: { name: u.searchParams.get('user'), profile: { display_name: u.searchParams.get('user') === 'U1' ? 'ana' : 'tim', real_name: u.searchParams.get('user') === 'U1' ? 'Ana Diaz' : 'Tim', image_72: `https://avatars.slack-edge.com/${u.searchParams.get('user')}.png` } } })
    if (m === 'emoji.list') return ok({ ok: true, emoji: { party: 'https://emoji.slack-edge.com/T1/party.gif' } })
    return ok({ ok: false, error: 'unknown_method' })
  }
  return { fetcher, asked }
}

test('slackView read: a channel thread with names, avatars, files, reactions, custom emoji, links', async () => {
  const { fetcher, asked } = fakeSlack()
  const r = await runSync({ slack: { op: 'read', connector: 'slack-acme', ext: 'C1:1700000000.000100' } }, { fetcher, dir })
  assert.equal(r.ok, true, r.error)
  assert.deepEqual(r.channel, { id: 'C1', kind: 'channel', name: 'general' })
  assert.equal(r.me, 'ME')
  assert.deepEqual(r.people.U1, { name: 'ana', full: 'Ana Diaz', avatar: 'https://avatars.slack-edge.com/U1.png' })
  assert.deepEqual(r.emoji, { party: 'https://emoji.slack-edge.com/T1/party.gif' })
  const [root, reply, bot] = r.messages
  assert.equal(root.text, 'Plan for *Friday* <@ME> :party:', 'the raw format: the page renders it')
  assert.equal(root.replies, 2)
  assert.equal(root.url, 'https://acme.slack.com/archives/C1/p1700000000000100')
  assert.equal(root.files[0].image, 'data:image/png;base64,AQID')
  assert.equal(root.files[0].thumb, undefined, 'the token-only address never leaves the kit')
  assert.deepEqual(root.files[1], { id: 'F2', name: 'Notes', mime: 'application/pdf', type: 'PDF', size: 2048, url: 'https://acme.slack.com/files/F2' })
  assert.deepEqual(root.reactions, [{ name: 'thumbsup', count: 2, users: ['U1', 'ME'], mine: true }])
  assert.equal(reply.mine, true)
  assert.equal(reply.edited, true)
  assert.equal(reply.reply, '1700000000.000100')
  assert.equal(reply.url, 'https://acme.slack.com/archives/C1/p1700000001000200?thread_ts=1700000000.000100&cid=C1')
  assert.equal(bot.name, 'CI')
  assert.equal(bot.icon, 'https://avatars.slack-edge.com/ci.png')
  assert.deepEqual(bot.attachments, [{ color: '#36a64f', title: 'Run 5', link: 'https://ci.example/5', text: 'passed' }])
  assert.ok(asked.includes('files.slack.com/plan.png'))
  // The people and the emoji are cached: a second read asks Slack for neither.
  const again = fakeSlack()
  await runSync({ slack: { op: 'read', connector: 'slack-acme', ext: 'C1:1700000000.000100' } }, { fetcher: again.fetcher, dir })
  assert.ok(!again.asked.some(a => a.endsWith('users.info') || a.endsWith('emoji.list')))
})

test('viewMessage: an attachment color named good, warning or danger shows like in Slack; a hex color stays', () => {
  const color = c => v.viewMessage({ ts: '1700000000.000100', text: '', attachments: [{ color: c, text: 'x' }] }, 'U1').attachments[0].color
  assert.equal(color('good'), '#2eb886')
  assert.equal(color('warning'), '#daa038')
  assert.equal(color('danger'), '#a30200')
  assert.equal(color('36a64f'), '#36a64f')
  assert.equal(color('#36a64f'), '#36a64f')
  assert.equal(color('purple'), undefined)
  assert.equal(color('constructor'), undefined)
})

test('slackView: not a Slack connector, a bad conversation id, a Slack error', async () => {
  const { fetcher } = fakeSlack()
  assert.deepEqual(await runSync({ slack: { op: 'read', connector: 'google-x', ext: 'C1' } }, { fetcher, dir }), { ok: false, unsupported: true })
  assert.deepEqual(await runSync({ slack: { op: 'read', connector: 'slack-acme', ext: '../x' } }, { fetcher, dir }), { ok: false, error: 'no Slack conversation' })
  const r = await runSync({ slack: { op: 'read', connector: 'slack-acme', ext: 'C1' } }, { fetcher: async () => ok({ ok: false, error: 'invalid_auth' }), dir })
  assert.deepEqual(r, { ok: false, error: 'Slack auth.test: invalid_auth' })
})

test('slackView react: reactions.add / remove as a form POST; already there counts as done; bad input never reaches Slack', async () => {
  const sent = []
  const fetcher = async (url, init = {}) => {
    const u = new URL(url)
    assert.equal(u.hostname, 'slack.com')
    assert.equal(init.method, 'POST')
    assert.equal(init.headers.Authorization, 'Bearer xoxp-test')
    const b = Object.fromEntries(init.body)
    sent.push([u.pathname, b])
    return ok(b.name === 'eyes' ? { ok: false, error: u.pathname.endsWith('add') ? 'already_reacted' : 'no_reaction' } : b.name === 'nope' ? { ok: false, error: 'invalid_name' } : { ok: true })
  }
  const r = (x) => runSync({ slack: { op: 'react', connector: 'slack-acme', ext: 'C1:1700000000.000100', ...x } }, { fetcher, dir })
  assert.deepEqual(await r({ ts: '1700000001.000200', name: ':tada:', on: true }), { ok: true })
  assert.deepEqual(sent.at(-1), ['/api/reactions.add', { channel: 'C1', timestamp: '1700000001.000200', name: 'tada' }])
  assert.deepEqual(await r({ ts: '1700000001.000200', name: '+1::skin-tone-3', on: false }), { ok: true })
  assert.equal(sent.at(-1)[0], '/api/reactions.remove')
  assert.deepEqual(await r({ ts: '1700000001.000200', name: 'eyes', on: true }), { ok: true })
  assert.deepEqual(await r({ ts: '1700000001.000200', name: 'eyes', on: false }), { ok: true })
  assert.deepEqual(await r({ ts: '1700000001.000200', name: 'nope', on: true }), { ok: false, error: 'Slack reactions.add: invalid_name' })
  const n = sent.length
  assert.equal((await r({ ts: 'x', name: 'tada', on: true })).ok, false)
  assert.equal((await r({ ts: '1700000001.000200', name: 'a b', on: true })).ok, false)
  assert.equal(sent.length, n)
})

test('slackView members: active people only, paged, cached a day; a send can go to the channel too', async () => {
  let asked = 0
  const fetcher = async (url, init = {}) => {
    const u = new URL(url)
    const m = u.pathname.slice('/api/'.length)
    if (m === 'auth.test') return ok({ ok: true, user_id: 'ME', team_id: 'T9', url: 'https://acme.slack.com/' })
    if (m === 'users.list') {
      asked++
      return u.searchParams.get('cursor')
        ? ok({ ok: true, members: [{ id: 'U3', name: 'cy', profile: { real_name: 'Cy Park' } }], response_metadata: { next_cursor: '' } })
        : ok({ ok: true, members: [{ id: 'U1', name: 'ana', profile: { display_name: 'Ana', real_name: 'Ana Diaz', image_48: 'https://avatars.slack-edge.com/a.png' } }, { id: 'U2', deleted: true, name: 'gone' }, { id: 'B1', is_bot: true, name: 'ci' }, { id: 'USLACKBOT', name: 'slackbot' }], response_metadata: { next_cursor: 'n2' } })
    }
    if (m === 'chat.postMessage') return ok({ ok: true, ts: '1700000009.000100', sent: Object.fromEntries(init.body) })
    if (m === 'chat.getPermalink') return ok({ ok: true, permalink: 'https://acme.slack.com/x' })
    return ok({ ok: false })
  }
  const r = await runSync({ slack: { op: 'members', connector: 'slack-acme' } }, { fetcher, dir })
  assert.deepEqual(r, { ok: true, me: 'ME', members: [{ id: 'U1', name: 'Ana', full: 'Ana Diaz', avatar: 'https://avatars.slack-edge.com/a.png' }, { id: 'U3', name: 'Cy Park' }] })
  await runSync({ slack: { op: 'members', connector: 'slack-acme' } }, { fetcher, dir })
  assert.equal(asked, 2, 'the second read comes from the cache')
  const posted = []
  const spy = async (url, init) => (new URL(url).pathname.endsWith('postMessage') && posted.push(Object.fromEntries(init.body)), fetcher(url, init))
  await runSync({ send: { channel: 'slack', connector: 'slack-acme', text: 'hi <@U1>', channelId: 'C1', threadTs: '1700000000.000100', broadcast: true } }, { fetcher: spy, dir })
  await runSync({ send: { channel: 'slack', connector: 'slack-acme', text: 'hi', channelId: 'C1', threadTs: '1700000000.000100' } }, { fetcher: spy, dir })
  assert.equal(posted[0].reply_broadcast, 'true')
  assert.equal(posted[0].text, 'hi <@U1>')
  assert.equal(posted[1].reply_broadcast, undefined)
})

test('userIds: author, mentions, reactions and attachments, once each', () => {
  const m = { user: 'U111', text: 'hi <@U222> and <@W333> again <@U222>', reactions: [{ users: ['U444', 'U111'] }], attachments: [{ text: 'cc <@U555>' }] }
  assert.deepEqual([...v.userIds(m)].sort(), ['U111', 'U222', 'U444', 'U555', 'W333'])
  assert.deepEqual([...v.userIds({})], [])
  assert.deepEqual([...v.userIds({ user: 'U999', text: 'plain' })], ['U999'])
})

test('userIds: mentions in attachment pretexts and titles count too', () => {
  const m = { user: 'U111', attachments: [{ pretext: 'cc <@U999>', title: 'see <@U888>', text: 'body <@U777>' }] }
  assert.deepEqual([...v.userIds(m)].sort(), ['U111', 'U777', 'U888', 'U999'])
})

test('an attachment with only a fallback: its mentions and emoji are looked up, as the view shows that text', () => {
  const m = { attachments: [{ fallback: 'Please ask <@U777> :shipit:' }] }
  assert.deepEqual([...v.userIds(m)], ['U777'])
  assert.deepEqual([...v.emojiNames(m)], ['shipit'])
  assert.equal(v.viewMessage(m, 'U1', '', 'C1').attachments[0].text, 'Please ask <@U777> :shipit:')
  // With a text, the fallback is not shown, so it adds nothing
  const both = { attachments: [{ text: 'Done', fallback: 'Done by <@U888> :tada:' }] }
  assert.deepEqual([...v.userIds(both)], [])
  assert.deepEqual([...v.emojiNames(both)], [])
})
