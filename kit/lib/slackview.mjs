// The Inbox's Slack view (docs/inbox.md, "Reading Slack"): one Slack conversation as it looks in Slack, read when the
// person opens it, with the person's own Slack connector, run as the person like the sync (kit/lib/inboxsync.mjs).
//
//   {op: 'read', connector, account, ext}   → {ok, channel, messages, people, emoji, me, team}
//
// Nothing of it is stored by the service beyond a short cache. The Slack token stays in this process: images of
// files are fetched here (Slack's file addresses need the token) and handed over as data: addresses; avatars and
// custom emoji are public addresses the service loads through its image proxy (server/mailimg.ts).
import path from 'node:path'
import { adapterOf, connectorsOf, DM_THREADS, SLACK, slackCall, slackToken } from './inboxsync.mjs'
import { CACHE_DIR, CONFIG_DIR, readJson, writeJson } from './util.mjs'
import fs from 'node:fs'

const CACHE = path.join(CACHE_DIR, 'inbox-sync')
const DAY = 86_400_000
/** A thread reads at most this many messages; a DM this many of its newest. */
export const THREAD_MAX = 200
export const DM_MAX = 40
/** Images of files inline: at most this many per conversation, each at most this big. */
export const IMG_MAX_N = 12
export const IMG_MAX_BYTES = 1_500_000
const MAX_TEXT = 40_000
// Slack's named attachment colors: Slack documents only the names, these are the hex values commonly used for them.
const SLACK_COLORS = new Map([['good', '#2eb886'], ['warning', '#daa038'], ['danger', '#a30200']])

/** A message's link in Slack (pure). A reply in a thread links into that thread. */
export function permalink(teamUrl, channel, ts, threadTs) {
  if (!teamUrl || !channel || !ts) return undefined
  const base = `${String(teamUrl).replace(/\/?$/, '/')}archives/${channel}/p${String(ts).replace('.', '')}`
  return threadTs && threadTs !== ts ? `${base}?thread_ts=${threadTs}&cid=${channel}` : base
}

/** The kind of conversation (pure): a DM, a group DM, a public or a private channel, with its name. */
export function channelInfo(c, fallbackId) {
  if (!c) return { id: fallbackId, kind: 'channel', name: fallbackId }
  if (c.is_im) return { id: c.id, kind: 'dm', user: c.user }
  if (c.is_mpim) return { id: c.id, kind: 'group', name: c.purpose?.value || c.name }
  return { id: c.id, kind: c.is_private || c.is_group ? 'private' : 'channel', name: c.name ?? c.id }
}

/** The words an attachment shows: pretext, title and its body, which is `fallback` when it has no `text` (as in viewMessage). */
function attachmentWords(a) {
  return `${a.pretext ?? ''} ${a.title ?? ''} ${a.text || a.fallback || ''}`
}

/** The user ids a message names: its author, mentions in the text and attachments, and who reacted (pure). */
export function userIds(m) {
  const ids = new Set()
  if (m.user) ids.add(m.user)
  for (const x of String(m.text ?? '').matchAll(/<@([UW][A-Z0-9]+)/g)) ids.add(x[1])
  for (const r of m.reactions ?? []) for (const u of r.users ?? []) ids.add(u)
  for (const a of m.attachments ?? []) for (const x of attachmentWords(a).matchAll(/<@([UW][A-Z0-9]+)/g)) ids.add(x[1])
  return ids
}

/** The :shortcodes: a message uses, in its text and its reactions (pure; skin tones dropped). */
export function emojiNames(m) {
  const out = new Set()
  const text = [m.text, ...(m.attachments ?? []).map(attachmentWords)].join(' ')
  for (const x of String(text).matchAll(/:([a-z0-9_+'-]{1,100}):/gi)) out.add(x[1].toLowerCase())
  for (const r of m.reactions ?? []) out.add(String(r.name).split('::')[0])
  for (const n of [...out]) if (n.startsWith('skin-tone-')) out.delete(n)
  return out
}

/** One Slack file as the view shows it (pure): name, type, size, its link in Slack, and whether it is an image whose
 *  thumbnail can show inline (`thumb`: the address to fetch with the token; only Slack's own file host). */
export function fileOf(f) {
  if (!f || f.mode === 'tombstone' || f.mode === 'hidden_by_limit') return f?.id ? { id: f.id, name: f.name || 'File', gone: true } : null
  const thumb = String(f.mimetype ?? '').startsWith('image/') && !/svg/i.test(f.mimetype) ? f.thumb_720 || f.thumb_480 || f.thumb_360 : undefined
  return {
    id: f.id,
    name: String(f.title || f.name || 'File').slice(0, 300),
    mime: f.mimetype ? String(f.mimetype).slice(0, 100) : undefined,
    type: f.pretty_type ? String(f.pretty_type).slice(0, 60) : undefined,
    size: Number(f.size) || undefined,
    url: typeof f.permalink === 'string' && /^https:\/\//.test(f.permalink) ? f.permalink : undefined,
    ...(thumb && slackFileHost(thumb) ? { thumb, w: Number(f.thumb_720_w || f.thumb_480_w || f.thumb_360_w) || undefined, h: Number(f.thumb_720_h || f.thumb_480_h || f.thumb_360_h) || undefined } : {}),
  }
}

/** Only Slack's own file host gets the token (never an address a message could name). */
export function slackFileHost(u) {
  try {
    const x = new URL(u)
    return x.protocol === 'https:' && x.hostname === 'files.slack.com'
  } catch {
    return false
  }
}

/** One message for the view (pure). */
export function viewMessage(m, me, teamUrl, channel) {
  const reply = m.thread_ts && m.thread_ts !== m.ts ? m.thread_ts : undefined
  return {
    id: m.ts,
    user: m.user || undefined,
    name: m.user ? undefined : m.username || m.bot_profile?.name || 'App',
    ...(m.bot_profile?.icons?.image_72 ? { icon: m.bot_profile.icons.image_72 } : {}),
    mine: m.user === me,
    at: Math.round(Number(m.ts) * 1000),
    text: String(m.text ?? '').slice(0, MAX_TEXT),
    ...(m.edited ? { edited: true } : {}),
    ...(m.subtype && m.subtype !== 'bot_message' && m.subtype !== 'thread_broadcast' ? { subtype: String(m.subtype) } : {}),
    ...(m.subtype === 'thread_broadcast' ? { broadcast: true } : {}),
    ...(reply ? { reply } : {}),
    ...(Number(m.reply_count) > 0 ? { replies: Number(m.reply_count) } : {}),
    files: (m.files ?? []).map(fileOf).filter(Boolean).slice(0, 20),
    attachments: (m.attachments ?? [])
      .slice(0, 5)
      .map(a => ({
        ...(a.color ? { color: SLACK_COLORS.get(a.color) ?? (/^#?[0-9a-f]{3,8}$/i.test(a.color) ? `#${String(a.color).replace(/^#/, '')}` : undefined) } : {}),
        ...(a.author_name ? { author: String(a.author_name).slice(0, 200) } : {}),
        ...(a.pretext ? { pretext: String(a.pretext).slice(0, 2000) } : {}),
        ...(a.title ? { title: String(a.title).slice(0, 500) } : {}),
        ...(a.title_link && /^https?:/i.test(a.title_link) ? { link: a.title_link } : {}),
        ...(a.text || a.fallback ? { text: String(a.text || a.fallback).slice(0, 4000) } : {}),
        ...(a.footer ? { footer: String(a.footer).slice(0, 300) } : {}),
      })),
    reactions: (m.reactions ?? []).slice(0, 50).map(r => ({ name: String(r.name), count: Number(r.count) || (r.users ?? []).length, users: (r.users ?? []).slice(0, 50), mine: (r.users ?? []).includes(me) })),
    url: permalink(teamUrl, channel, m.ts, reply),
  }
}

/** The workspace's people the view names: name, avatar (public address), bot. Cached a day per workspace. */
async function people(fetcher, token, team, ids, now = Date.now()) {
  const file = path.join(CACHE, `slack-people-${String(team).replace(/[^\w-]/g, '')}.json`)
  const cache = readJson(file, {})
  let changed = false
  for (const id of ids) {
    if (cache[id] && now - (cache[id].at ?? 0) < DAY) continue
    try {
      const u = (await slackCall(fetcher, token, 'users.info', { user: id })).user
      cache[id] = { name: u?.profile?.display_name || u?.profile?.real_name || u?.real_name || u?.name || id, full: u?.profile?.real_name || u?.real_name || undefined, avatar: u?.profile?.image_72 || u?.profile?.image_48 || undefined, ...(u?.is_bot || u?.is_app_user ? { bot: true } : {}), at: now }
    } catch {
      cache[id] = { name: cache[id]?.name ?? id, at: now }
    }
    changed = true
  }
  if (changed) {
    fs.mkdirSync(CACHE, { recursive: true, mode: 0o700 })
    writeJson(file, cache)
  }
  const out = {}
  for (const id of ids) if (cache[id]) out[id] = { name: cache[id].name, ...(cache[id].full && cache[id].full !== cache[id].name ? { full: cache[id].full } : {}), ...(cache[id].avatar ? { avatar: cache[id].avatar } : {}), ...(cache[id].bot ? { bot: true } : {}) }
  return out
}

/** The workspace's custom emoji (name → image address; aliases followed), cached a day. Only the ones used are returned. */
async function customEmoji(fetcher, token, team, names, now = Date.now()) {
  if (!names.size) return {}
  const file = path.join(CACHE, `slack-emoji-${String(team).replace(/[^\w-]/g, '')}.json`)
  let cache = readJson(file, null)
  if (!cache || now - (cache.at ?? 0) > DAY) {
    try {
      cache = { at: now, emoji: (await slackCall(fetcher, token, 'emoji.list')).emoji ?? {} }
      fs.mkdirSync(CACHE, { recursive: true, mode: 0o700 })
      writeJson(file, cache)
    } catch {
      cache = cache ?? { at: now, emoji: {} }
    }
  }
  return resolveEmoji(cache.emoji, names)
}

/** Custom emoji names → https image addresses, following `alias:` (pure). A standard emoji an alias names stays out. */
export function resolveEmoji(list, names) {
  const out = {}
  for (const n of names) {
    let v = list?.[n]
    for (let i = 0; i < 5 && typeof v === 'string' && v.startsWith('alias:'); i++) v = list[v.slice(6)]
    if (typeof v === 'string' && /^https:\/\//.test(v)) out[n] = v
  }
  return out
}

/** A file's thumbnail as a data: address, fetched with the token from Slack's file host only. */
async function thumbData(fetcher, token, u) {
  if (!slackFileHost(u)) return undefined
  try {
    const r = await fetcher(u, { headers: { Authorization: `Bearer ${token}` }, redirect: 'manual', signal: AbortSignal.timeout(15_000) })
    const type = String(r.headers?.get?.('content-type') ?? '').split(';')[0].trim().toLowerCase()
    if (!r.ok || !/^image\/(png|jpe?g|gif|webp)$/.test(type)) return undefined
    const buf = Buffer.from(await r.arrayBuffer())
    return buf.length <= IMG_MAX_BYTES ? `data:${type};base64,${buf.toString('base64')}` : undefined
  } catch {
    return undefined
  }
}

/** One conversation as it looks in Slack: the thread (ext channel:ts) or the DM's newest messages with their sub-threads. */
export async function readSlack(a, c, { fetcher = fetch, now = Date.now() } = {}) {
  const token = slackToken(c)
  const [channelId, threadTs] = String(a.ext ?? '').split(':')
  if (!/^[A-Z0-9]+$/.test(channelId ?? '')) return { ok: false, error: 'no Slack conversation' }
  const auth = await slackCall(fetcher, token, 'auth.test')
  const me = auth.user_id
  let info
  try {
    info = (await slackCall(fetcher, token, 'conversations.info', { channel: channelId })).channel
  } catch {}
  const raw = []
  if (threadTs) {
    let cursor
    do {
      const r = await slackCall(fetcher, token, 'conversations.replies', { channel: channelId, ts: threadTs, limit: 100, cursor })
      raw.push(...(r.messages ?? []))
      cursor = r.response_metadata?.next_cursor || undefined
    } while (cursor && raw.length < THREAD_MAX)
  } else {
    const r = await slackCall(fetcher, token, 'conversations.history', { channel: channelId, limit: DM_MAX })
    raw.push(...(r.messages ?? []))
    // Slack's history leaves sub-thread replies out: the newest threads of the DM are read too, like the sync.
    for (const root of raw.filter(m => Number(m.reply_count) > 0).sort((x, y) => Number(y.ts) - Number(x.ts)).slice(0, DM_THREADS)) {
      const rr = await slackCall(fetcher, token, 'conversations.replies', { channel: channelId, ts: root.ts, limit: 100 })
      for (const m of rr.messages ?? []) if (m.ts !== root.ts && !raw.some(x => x.ts === m.ts)) raw.push(m)
    }
  }
  const msgs = raw.filter(m => m?.ts).sort((x, y) => Number(x.ts) - Number(y.ts)).slice(-THREAD_MAX)
  const ids = new Set([me])
  const emo = new Set()
  for (const m of msgs) {
    for (const id of userIds(m)) ids.add(id)
    for (const n of emojiNames(m)) emo.add(n)
  }
  if (info?.is_im && info.user) ids.add(info.user)
  const team = auth.team_id ?? 'team'
  const names = await people(fetcher, token, team, [...ids].slice(0, 300), now)
  const emoji = await customEmoji(fetcher, token, team, emo, now)
  const messages = msgs.map(m => viewMessage(m, me, auth.url, channelId))
  // Images of files: the newest first, within the limits.
  let n = IMG_MAX_N
  for (const m of [...messages].reverse())
    for (const f of m.files) {
      if (!f.thumb) continue
      const u = f.thumb
      delete f.thumb
      if (n <= 0) continue
      n--
      const data = await thumbData(fetcher, token, u)
      if (data) f.image = data
    }
  for (const m of messages) for (const f of m.files) delete f.thumb
  return { ok: true, me, team: { id: team, name: auth.team, url: auth.url }, channel: channelInfo(info, channelId), messages, people: names, emoji }
}

/** A reaction's name as Slack takes it: a shortcode, optionally with a skin tone (pure). */
export const REACTION = /^[a-z0-9_+'-]{1,100}(::skin-tone-[2-6])?$/
export const TS = /^\d{6,12}\.\d{1,8}$/

/** Slack's write methods take a form body; an error of Slack's own is the answer, not a throw. */
async function post(fetcher, token, method, params) {
  const r = await fetcher(`${SLACK}${method}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(15_000),
  })
  const j = await r.json().catch(() => null)
  if (!j) throw new Error(`Slack ${method}: ${r.status}`)
  return j
}

/** The person's own reaction on one message: {ext, ts, name, on}. Adding one that is there (or taking away one that
 *  is not) counts as done. */
export async function react(a, c, { fetcher = fetch } = {}) {
  const channel = String(a.ext ?? '').split(':')[0]
  const name = String(a.name ?? '').toLowerCase().replace(/^:|:$/g, '')
  if (!/^[A-Z0-9]+$/.test(channel) || !TS.test(String(a.ts ?? '')) || !REACTION.test(name)) return { ok: false, error: 'not a reaction Slack takes' }
  const j = await post(fetcher, slackToken(c), a.on ? 'reactions.add' : 'reactions.remove', { channel, timestamp: String(a.ts), name })
  if (j.ok || j.error === (a.on ? 'already_reacted' : 'no_reaction')) return { ok: true }
  return { ok: false, error: `Slack ${a.on ? 'reactions.add' : 'reactions.remove'}: ${j.error ?? 'failed'}` }
}

/** The workspace's people for @mentions in the reply box: everyone active and not an app, cached a day. */
export const MEMBERS_MAX = 3000
export async function members(c, { fetcher = fetch, now = Date.now() } = {}) {
  const token = slackToken(c)
  const auth = await slackCall(fetcher, token, 'auth.test')
  const team = String(auth.team_id ?? 'team').replace(/[^\w-]/g, '')
  const file = path.join(CACHE, `slack-members-${team}.json`)
  const hit = readJson(file, null)
  if (hit && now - (hit.at ?? 0) < DAY && Array.isArray(hit.members)) return { ok: true, me: auth.user_id, members: hit.members }
  const out = []
  let cursor
  do {
    const r = await slackCall(fetcher, token, 'users.list', { limit: 200, cursor })
    for (const u of r.members ?? []) {
      if (!u?.id || u.deleted || u.is_bot || u.is_app_user || u.id === 'USLACKBOT') continue
      const name = u.profile?.display_name || u.profile?.real_name || u.real_name || u.name
      if (!name) continue
      const full = u.profile?.real_name || u.real_name
      out.push({ id: u.id, name: String(name).slice(0, 80), ...(full && full !== name ? { full: String(full).slice(0, 120) } : {}), ...(u.profile?.image_48 || u.profile?.image_72 ? { avatar: u.profile.image_48 || u.profile.image_72 } : {}) })
    }
    cursor = r.response_metadata?.next_cursor || undefined
  } while (cursor && out.length < MEMBERS_MAX)
  fs.mkdirSync(CACHE, { recursive: true, mode: 0o700 })
  writeJson(file, { at: now, members: out })
  return { ok: true, me: auth.user_id, members: out }
}

/** The Slack view's entry: {op, connector, account, ...}. */
export async function slackView(a, { fetcher = fetch, dir = CONFIG_DIR, now = Date.now() } = {}) {
  const c = a?.connector ? connectorsOf(dir)[a.connector] : null
  if (adapterOf({ channel: 'slack' }, c) !== 'slack') return { ok: false, unsupported: true }
  try {
    if (a.op === 'read') return await readSlack(a, c, { fetcher, now })
    if (a.op === 'react') return await react(a, c, { fetcher })
    if (a.op === 'members') return await members(c, { fetcher, now })
    return { ok: false, error: 'unknown Slack action' }
  } catch (e) {
    return { ok: false, error: String(e.message ?? e).slice(0, 300) }
  }
}
