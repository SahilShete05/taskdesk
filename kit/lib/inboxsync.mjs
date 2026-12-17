// Taskdesk's Inbox reads Gmail and Slack itself, in code, with no agent and no model call (docs/inbox.md, "Sync").
// `taskdesk inbox-sync --json` reads {sources: [{id, channel, connector, account, cursor}]} on stdin and prints
// {results: [{id, ok, cursor, threads, error?, unsupported?}]}. It runs as the person (their own kit, their own sign-ins):
//   - Gmail (a connector of recipe google): the connector's token file (refresh token + its OAuth client) gives an
//     access token; the Gmail API's history since the cursor (first run: the inbox of the last 3 days) names the
//     threads with new mail, threads.get reads them whole. Promotions and Social stay out; Updates, Forums and
//     automatic senders come as `auto` (the Inbox shows them as FYI and starts no research).
//   - Slack (a connector of recipe slack): the connector's user token; search.messages since the cursor, kept to DMs,
//     group DMs and @mentions of the person from someone else, and replies in conversations the Inbox has;
//     then the DM's recent history or the thread's replies.
// Tokens stay in this process (a cached Google access token in ~/.cache/taskdesk/inbox-sync, mode 600); nothing logs them.
import fs from 'node:fs'
import path from 'node:path'
import { outlookHeadAt, quoteHeadAt } from './quotehead.mjs'
import { getSecret } from './secrets.mjs'
import { emailOf, googleAccount, tokenFile } from './signin.mjs'
import { CACHE_DIR, CONFIG_DIR, fill, readJson, writeJson } from './util.mjs'

const CACHE = path.join(CACHE_DIR, 'inbox-sync')
const DAY = 86_400_000
export const FIRST_DAYS = 3
export const MAX_THREADS = 25
/** A Slack DM reads the sub-thread replies of at most this many of its newest messages. */
export const DM_THREADS = 3
const OVERLAP_S = 300
const MAX_TEXT = 6000

// ---- shared ----

export const connectorsOf = (dir = CONFIG_DIR) => readJson(path.join(dir, 'connectors.json'), { connectors: {} }).connectors ?? {}

async function getJson(fetcher, url, token, init = {}) {
  const r = await fetcher(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(20_000) })
  const text = await r.text()
  let j = null
  try {
    j = JSON.parse(text)
  } catch {}
  if (!r.ok) {
    const e = new Error(`${new URL(url).hostname} ${r.status}${j?.error?.message ? `: ${j.error.message}` : ''}`)
    e.status = r.status
    e.reasons = (j?.error?.errors ?? []).map(x => x?.reason).filter(Boolean)
    if (j?.error?.status) e.reasons.push(j.error.status)
    e.retryAfter = r.headers?.get?.('retry-after') ?? null
    throw e
  }
  return j
}

/** Plain text for the Inbox: entities decoded, at most MAX_TEXT characters. */
const clip = s => String(s ?? '').replace(/\r/g, '').trim().slice(0, MAX_TEXT)

// ---- Gmail ----

/** A text part's body as text, in the charset its Content-Type names: Gmail gives the part's own bytes, so a mail in
 * ISO-8859-1, Windows-1252, Shift_JIS or KOI8-R read as UTF-8 lost its letters ("Grüße" showed two U+FFFD for "üß").
 * No charset, or one the runtime does not know: UTF-8, as before. */
function partText(p) {
  const bytes = Buffer.from(String(p.body.data).replace(/-/g, '+').replace(/_/g, '/'), 'base64')
  const charset = /charset\s*=\s*"?([^";\s]+)/i.exec(header(p, 'Content-Type'))?.[1]
  if (charset) {
    try {
      return new TextDecoder(charset).decode(bytes)
    } catch {
      /* a charset the runtime does not know */
    }
  }
  return bytes.toString('utf8')
}

/** One RFC 2047 encoded-word ("=?charset?B?…?=" / "=?charset?Q?…?=") as its charset and bytes; null when it is
 * malformed. */
function wordBytes(m) {
  const w = m.match(/^=\?([^?]+)\?([bq])\?([^?]*)\?=$/i)
  if (!w) return null
  const bytes =
    w[2].toLowerCase() === 'b'
      ? Buffer.from(w[3].replace(/\s/g, ''), 'base64')
      : Buffer.from(
          w[3].replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_x, hex) => String.fromCharCode(parseInt(hex, 16))),
          'latin1',
        )
  return { charset: w[1].toLowerCase(), bytes }
}

/** Bytes in a charset as text; null for a charset we do not read. */
function textOf(charset, bytes) {
  try {
    return new TextDecoder(charset).decode(bytes)
  } catch {
    return null
  }
}

/** RFC 2047 encoded-words in a header value as text: the Gmail API keeps them verbatim in `format=full`, so a sender
 * named "Jürgen Müller" or a subject with non-ASCII letters would reach the Inbox as `=?UTF-8?…?=` markup without
 * this. Whitespace between two adjacent encoded-words belongs to the encoding, not the text. Adjacent words in the
 * same charset are read as one run of bytes: many mailers split a long subject inside a letter ("Gr=C3" then
 * "=BC=C3=9Fe"), which word by word would read as "Gr��ße". A word that is malformed or in a charset we do not read
 * stays as it came. */
export function decodeWords(v) {
  const s = String(v ?? '')
  if (!s.includes('=?')) return s
  const WORD = /=\?[^?]+\?[bqBQ]\?[^?]*\?=/g
  return s.replace(/=\?[^?]+\?[bqBQ]\?[^?]*\?=(?:\s+=\?[^?]+\?[bqBQ]\?[^?]*\?=)*/g, run => {
    let out = ''
    let group = null // { charset, bytes: Buffer[], raw: string[] } of the words still to read
    const flush = () => {
      if (!group) return
      out += textOf(group.charset, Buffer.concat(group.bytes)) ?? group.raw.join('')
      group = null
    }
    for (const [m] of run.matchAll(WORD)) {
      const w = wordBytes(m)
      if (!w) {
        flush()
        out += m
        continue
      }
      if (group && group.charset !== w.charset) flush()
      if (!group) group = { charset: w.charset, bytes: [], raw: [] }
      group.bytes.push(w.bytes)
      group.raw.push(m)
    }
    flush()
    return out
  })
}

const rawHeader = (p, name) => p?.headers?.find(h => h.name.toLowerCase() === name.toLowerCase())?.value ?? ''
const header = (p, name) => decodeWords(rawHeader(p, name))

/** "Jane Weber <jane@example.com>" → { name: "Jane Weber", email: "jane@example.com" }. */
export function parseAddress(v) {
  const s = String(v ?? '').trim()
  // A quoted name may hold escaped quotes ("Robert \"Bob\" Smith" <bob@x>); anything else reads as before.
  const m = s.match(/^\s*(?:"((?:[^"\\]|\\.)*)"|"?([^"<]*?)"?)\s*<([^>]+)>\s*$/)
  if (m) return { name: (m[1]?.replace(/\\(.)/g, '$1') ?? m[2]).trim() || m[3].trim(), email: m[3].trim().toLowerCase() }
  return { name: s, email: s.toLowerCase() }
}

const NAMED = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", zwnj: '\u200c', zwj: '\u200d', shy: '', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', bdquo: '„', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', sbquo: '‚', euro: '€', copy: '©', reg: '®', trade: '™', middot: '·', bull: '•', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', eacute: 'é', egrave: 'è', agrave: 'à', Eacute: 'É', Egrave: 'È', Agrave: 'À' }
/** Character references (named, decimal, hex) to their characters; an unknown name stays as it is. Names are
 * case-sensitive (&Eacute; is É, &eacute; is é); only an all-caps name (&AMP;, &LT;) reads as its lowercase one. */
export function decodeEntities(t) {
  return String(t).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : m
    }
    return NAMED[e] ?? (e === e.toUpperCase() ? NAMED[e.toLowerCase()] : undefined) ?? m
  })
}

/** Mail text as a person reads it: no invisible filler (preheader padding), no runs of blank lines,
 * no indentation left from the HTML layout. A ZWNJ/ZWJ between two real characters is part of the text
 * (emoji sequences, Persian words); between spaces, filler or the edges it is only padding, so it goes. */
export function tidyText(t) {
  const real = c => c !== undefined && !/\s/.test(c) && !/[\u200b-\u200f\u00ad\ufeff\u034f\u2060-\u2064\u180e]/.test(c)
  return String(t)
    .replace(/[\u200b-\u200f\u00ad\ufeff\u034f\u2060-\u2064\u180e]/g, (m, off, s) => ((m === '\u200c' || m === '\u200d') && real(s[off - 1]) && real(s[off + 1]) ? m : ''))
    .replace(/[\u00a0\t ]+/g, ' ')
    .split(/\r?\n/)
    .map(l => l.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// Mail text comes from anyone who can write to the person, and on this computer it is read inside the service: every
// step here takes time in step with the mail's size. A regex like <x[\s\S]*?<\/x> searches the whole rest of the text
// again for each opener that is never closed: a crafted mail of 200 KB kept the service busy 12 s.

/** Each block an opener starts and the first `</name>` after it ends goes, any case, as `<name…>[\s\S]*?<\/name>`
 * with the i flag would take it (`opener(s, from)`: the first opener at or after `from`, as { index, end, name }).
 * With `nested`, a block ends at its matching close instead: tags of the same name inside it count depth, so
 * `<div hidden><div>a</div>b</div>` goes whole; an opener without a matching close falls back to the first close.
 * A block without any close stays. Where each closing tag is (and which opener it matches) comes from one pass over
 * the text, so an opener never searches the rest of it again. */
function dropBlocks(s, opener, nested = false) {
  let closes = null
  let match = null
  const next = new Map()
  let out = ''
  let cur = 0
  for (let from = 0, o; (o = opener(s, from)); ) {
    const name = o.name.toLowerCase()
    from = o.index + 1
    if (!closes) {
      closes = new Map()
      for (const c of s.matchAll(/<\/(\w+)>/g)) {
        const k = c[1].toLowerCase()
        if (!closes.has(k)) closes.set(k, [])
        closes.get(k).push(c.index)
      }
    }
    if (nested && !match) {
      // Each close matches the last open tag of its name still open: one stack per name, one pass.
      match = new Map()
      const open = new Map()
      for (const t of s.matchAll(/<(\/?)(\w+)(>?)/g)) {
        const k = t[2].toLowerCase()
        if (!t[1]) {
          if (!open.has(k)) open.set(k, [])
          open.get(k).push(t.index)
        } else if (t[3] && open.get(k)?.length) match.set(open.get(k).pop(), t.index)
      }
    }
    const paired = match?.get(o.index)
    let close
    if (paired !== undefined && paired >= o.end) close = paired
    else {
      const at = closes.get(name) ?? []
      // Openers come in order, so the first close after this one is never before the one found for the last.
      let i = next.get(name) ?? 0
      while (i < at.length && at[i] < o.end) i++
      next.set(name, i)
      if (i === at.length) continue
      close = at[i]
    }
    out += s.slice(cur, o.index)
    cur = from = close + name.length + 3
  }
  return out + s.slice(cur)
}

const BLOCK = /<(head|style|script|title)/gi
/** The next <head, <style, <script or <title. */
function blockAt(s, from) {
  BLOCK.lastIndex = from
  const m = BLOCK.exec(s)
  return m && { index: m.index, end: BLOCK.lastIndex, name: m[1] }
}

/** The next tag whose attributes say display:none, read as `<(\w+)[^>]*display\s*:\s*none[^>]*>` reads it: the tag
 * ends at the first `>`, and its whole name counts. The tags between two `>` share that `>` and the display:none
 * found before it, so each stretch of the text is searched once. */
function hiddenTags() {
  const tag = /<(?=(\w+))\1/g
  let gt = -1
  let last = -1
  return (s, from) => {
    tag.lastIndex = from
    for (let m; (m = tag.exec(s)); ) {
      const e = tag.lastIndex
      if (gt < e) {
        gt = s.indexOf('>', e)
        if (gt < 0) return null
        last = -1
        for (const d of s.slice(e, gt).matchAll(/display\s*:\s*none/gi)) last = e + d.index
      }
      if (last >= e) return { index: m.index, end: gt + 1, name: m[1] }
    }
    return null
  }
}

/** `re` (global) on `s` only up to the last `end`: a match of `re` ends with `end`, so none starts after it. Without the
 * cut, each opener after the last `end` scans to the end of the text and fails. */
const upToLast = (s, end, re, to) => {
  const i = s.lastIndexOf(end)
  return i < 0 ? s : s.slice(0, i + end.length).replace(re, to) + s.slice(i + end.length)
}

/** The Inbox keeps MAX_TEXT characters of a mail; HTML past the first 2 MB is never read (a cap on the work, too). */
const MAX_HTML_READ = 2_000_000

function htmlToText(h) {
  // Hidden preheaders and tracking text (display:none) are not part of what the person sees.
  const t = upToLast(dropBlocks(dropBlocks(String(h).slice(0, MAX_HTML_READ), blockAt), hiddenTags(), true), '-->', /<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|table|h\d|blockquote)>/gi, '\n')
    .replace(/<\/td>/gi, ' ')
  return decodeEntities(upToLast(t, '>', /<[^>]+>/g, ''))
}

/** The body of a payload in one type (text/plain or text/html): the first part of that type, except in a
 *  multipart/mixed, where the parts of that type that follow it belong to it too. iPhone and Apple Mail put a photo or
 *  a PDF between two text parts of one mail; the text after it is the same mail ("…the two tiles: [photo] Which one?").
 *  skip(p): a part of that type that is not the body (an attachment). */
function bodyPart(p, type, skip) {
  if (!p) return null
  const mime = String(p.mimeType ?? '').toLowerCase()
  if (mime === type) return p.body?.data && !skip(p) ? partText(p) : null
  const kids = p.parts ?? []
  for (let i = 0; i < kids.length; i++) {
    const t = bodyPart(kids[i], type, skip)
    if (!t) continue
    if (mime !== 'multipart/mixed') return t
    // Only parts of the type itself: a forwarded mail or another alternative later in the mail is not this text.
    const more = kids.slice(i + 1).filter((c) => String(c.mimeType ?? '').toLowerCase() === type).map((c) => bodyPart(c, type, skip)).filter(Boolean)
    if (!more.length) return t
    if (type !== 'text/html') return [t, ...more].join('')
    // Each HTML part is a document of its own: the bodies of the later ones go inside the first one's body.
    const rest = more.map((h) => h.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? h).join('')
    const end = t.search(/<\/body>/i)
    return end < 0 ? t + rest : t.slice(0, end) + rest + t.slice(end)
  }
  return null
}

/** The readable body of a Gmail message payload: text/plain first, else text/html as text. */
export function bodyOf(payload) {
  const isAttachment = (p) => Boolean(p.filename) || /^\s*attachment\b/i.test(header(p, 'Content-Disposition'))
  const plain = bodyPart(payload, 'text/plain', isAttachment)
  if (plain && tidyText(plain)) return tidyText(plain)
  const html = bodyPart(payload, 'text/html', isAttachment)
  return html ? tidyText(htmlToText(html)) : ''
}

const QUOTE_HEAD = /^\s*(On .{4,200} wrote:|Am .{4,200} schrieb .{1,200}:)\s*$/

/** Cuts the quoted earlier mail off a reply ("On … wrote:", "Am … schrieb …:", the same header in other languages by its
 * shape, "> " lines, Outlook's "From:" block in any language by its shape). */
export function stripQuoted(text) {
  const lines = String(text).split('\n')
  const out = []
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (QUOTE_HEAD.test(l)) break
    // Gmail wraps its plain text at about 76 characters, so a long "On … Jane Weber <jane@…>" ends on the next line
    // ("wrote:"). Only with an address in it: "On second thought," then "I wrote:" is the person's own text. And not
    // when the next line is itself quoted ("> wrote:"): that line goes, and the one before it stays.
    const next = (lines[i + 1] ?? '').trim()
    const two = `${l.trimEnd()} ${next}`
    if (/^\s*(On|Am)\s/.test(l) && !next.startsWith('>') && /@/.test(two) && QUOTE_HEAD.test(two)) break
    if (/^\s*-{2,}\s*(Original Message|Ursprüngliche Nachricht)\s*-{2,}/i.test(l)) break
    if (outlookHeadAt(lines, i)) {
      // The line of underscores that Outlook puts above the header goes with it.
      while (out.length && !out.at(-1).trim()) out.pop()
      if (/^\s*_{10,}\s*$/.test(out.at(-1) ?? '')) out.pop()
      break
    }
    if (/^\s*(From|Von):\s/.test(l) && /^\s*(Sent|Gesendet|Date|Datum):\s/.test(lines[i + 1] ?? '')) break
    if (/^\s*>/.test(l)) continue
    // Only the header goes here: the "> " lines below it go by themselves, and an answer between them stays.
    const head = quoteHeadAt(lines, i)
    if (head) {
      i += head - 1
      continue
    }
    out.push(l)
  }
  return out.join('\n').trim()
}

const SKIP = ['CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL'] // automatic mail
const AUTO_LABELS = ['CATEGORY_UPDATES', 'CATEGORY_FORUMS']
const AUTO_FROM = /(^|[.+_-])(no[-_]?reply|do[-_]?not[-_]?reply|notifications?|mailer-daemon|bounce|alerts?)([.+_-]|@)/i
// Addresses only machines write from or answer to (GitHub's reply-by-mail and private commit addresses).
const AUTO_DOMAIN = /@(reply\.github\.com|users\.noreply\.github\.com)$/i
/** An address only machines write from (noreply, notifications@, GitHub's own): its mail counts as automatic, and New
 *  mail never suggests it as a recipient (routes/inbox.ts contacts). */
export const isAutoAddress = email => AUTO_FROM.test(String(email ?? '')) || AUTO_DOMAIN.test(String(email ?? '').trim())

/** A Gmail thread's messages without the person's unsent drafts: Gmail lists them too, but a draft is no answer and
 *  nobody to reply to. A thread that is nothing but a draft (a search finds one) keeps it. */
const sentOf = th => {
  const sent = (th?.messages ?? []).filter(m => !(m.labelIds ?? []).includes('DRAFT'))
  return sent.length ? sent : th?.messages ?? []
}

/** One Gmail thread (threads.get, format full) → the Inbox's thread, or null when it is not for the Inbox. */
export function gmailThread(th, me, { any = false } = {}) {
  const msgs = sentOf(th)
  if (!msgs.length) return null
  // `any`: a thread the person opened from a search of the whole mailbox (fetchThread), also when it is not in the inbox.
  if (!any && !msgs.some(m => (m.labelIds ?? []).includes('INBOX'))) return null
  const mine = m => (m.labelIds ?? []).includes('SENT') || parseAddress(header(m.payload, 'From')).email === me
  // The Inbox mirrors the Gmail inbox: also a thread the person wrote last (`mine`: it waits on the others), and the
  // Promotions and Social tabs (automatic mail, sorted like any other).
  const others = [...msgs].reverse().find(m => !mine(m))
  const last = others ?? msgs.at(-1)
  const labels = last.labelIds ?? []
  const from = parseAddress(header(last.payload, 'From'))
  const auto = !!others && (labels.some(l => AUTO_LABELS.includes(l) || SKIP.includes(l)) || isAutoAddress(from.email) || !!header(last.payload, 'List-Unsubscribe'))
  const messages = msgs.map(m => {
    const f = parseAddress(header(m.payload, 'From'))
    return {
      id: m.id,
      from: f.name || f.email,
      // The sender's address: New mail's recipients come from the people the person mailed with.
      ...(f.email.includes('@') ? { addr: f.email.slice(0, 200) } : {}),
      fromMe: mine(m),
      at: Number(m.internalDate) || Date.now(),
      text: clip(stripQuoted(bodyOf(m.payload)) || tidyText(decodeEntities(m.snippet ?? ''))),
      to: header(m.payload, 'To').slice(0, 400) || undefined,
      // Attachment names (the Inbox's search: has:attachment), only when there are some.
      ...(() => {
        const files = mailParts(m.payload).files.map(f => String(f.name).slice(0, 200)).slice(0, 20)
        return files.length ? { files } : {}
      })(),
    }
  })
  const people = [...new Set(msgs.filter(m => !mine(m)).map(m => parseAddress(header(m.payload, 'From')).name))].slice(0, 10)
  return {
    ext: th.id,
    subject: header(msgs[0].payload, 'Subject') || '(no subject)',
    url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(me)}#all/${th.id}`,
    people,
    messages,
    auto,
    ...(others ? {} : { mine: true }),
  }
}

/** Parses a Google token expiry timestamp; naive ISO-8601 values (as written by google-auth) are UTC, not local time. */
export function parseUtcExpiry(s) {
  const v = String(s ?? '').trim()
  if (!v) return NaN
  return Date.parse(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(v) ? `${v}Z` : v)
}

/** A fresh access token for a Google connector: the cached one, the token file's own, or a refresh. */
async function googleToken(c, fetcher, dir) {
  const file = tokenFile(c, dir)
  if (!file) throw new Error('not a Google account connector')
  const t = readJson(file, null)
  if (!t?.refresh_token) throw new Error('signed out: sign in to the connector again')
  const cacheFile = path.join(CACHE, `google-${path.basename(file)}`)
  const cached = readJson(cacheFile, null)
  const now = Date.now()
  if (cached?.token && cached.exp - now > 120_000) return cached.token
  const own = parseUtcExpiry(t.expiry)
  if (t.token && Number.isFinite(own) && own - now > 120_000) return t.token
  const r = await fetcher(t.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: t.client_id, client_secret: t.client_secret ?? '', refresh_token: t.refresh_token, grant_type: 'refresh_token' }),
    signal: AbortSignal.timeout(15_000),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || !j.access_token) throw new Error(`Google sign-in could not be renewed (${j.error ?? r.status}): sign in to the connector again`)
  fs.mkdirSync(CACHE, { recursive: true, mode: 0o700 })
  writeJson(cacheFile, { token: j.access_token, exp: now + (Number(j.expires_in) || 3600) * 1000 })
  return j.access_token
}

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'

// ---- Gmail quota ----
// Gmail counts "quota units" per user and minute (Google's table: getProfile 1, history.list 2, threads.list 10,
// threads.get 10, threads.modify 10). A new Google Cloud project gets 6,000 units per minute per user, and it cannot be
// raised, so a first sync used to hit 403 "Quota exceeded" and start over every run. The sync now paces its requests
// below GMAIL_UNITS_PER_MIN, spends at most RUN_UNITS per run (runs every 2 minutes, more after a send), waits and
// retries on 403 quota / 429 (Retry-After, else backoff), and when it is still limited it stops the run and keeps what
// it read: the cursor moves on and the threads not read yet wait in `pending` for the next run.
export const GMAIL_COST = { profile: 1, history: 2, list: 10, thread: 10, modify: 10 }
export const GMAIL_UNITS_PER_MIN = 4000
/** Units one run may spend; the pacer lets this many go at once before it spaces requests out. */
export const RUN_UNITS = 1500
const BURST_UNITS = 300
/** One sync run ends by then (the server gives the kit 110 s). */
export const RUN_MS = 80_000
export const QUOTA_RETRIES = 4
const BACKOFF_MS = 2000
const MAX_WAIT_MS = 60_000
/** Threads waiting for a later run, at most. */
export const PENDING_MAX = 200

const QUOTA_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded', 'RESOURCE_EXHAUSTED'])
/** Whether a Gmail error is a quota or rate limit (waiting helps), not a refusal. */
export const isQuotaError = e => e?.status === 429 || (e?.status === 403 && ((e.reasons ?? []).some(r => QUOTA_REASONS.has(r)) || /quota exceeded|rate limit/i.test(String(e.message ?? ''))))

/** Retry-After (seconds or an HTTP date) in ms, or null. */
export function retryAfterMs(v, now = Date.now()) {
  if (v == null || v === '') return null
  const n = Number(v)
  if (Number.isFinite(n)) return Math.max(0, n * 1000)
  const t = Date.parse(String(v))
  return Number.isFinite(t) ? Math.max(0, t - now) : null
}

const limitedError = why => Object.assign(new Error(`Gmail quota: ${why}`), { limited: true })

/** Paces one run's Gmail requests: a token bucket of `perMinute` units (BURST_UNITS at once), at most `budget` units in
 *  all, nothing that would end after `deadline`. `sleep` and `clock` are injectable for tests. */
export function gmailPacer({ perMinute = GMAIL_UNITS_PER_MIN, burst = BURST_UNITS, budget = RUN_UNITS, deadline = Infinity, clock = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const rate = perMinute / 60_000
  let tokens = burst
  let at = clock()
  let spent = 0
  const refill = () => {
    const t = clock()
    tokens = Math.min(burst, tokens + (t - at) * rate)
    at = t
  }
  return {
    clock,
    sleep,
    deadline,
    get spent() {
      return spent
    },
    async take(cost) {
      if (spent + cost > budget) throw limitedError(`this run's budget of ${budget} units is used`)
      refill()
      if (tokens < cost) {
        const wait = Math.ceil((cost - tokens) / rate)
        if (clock() + wait > deadline) throw limitedError('no time left in this run')
        await sleep(wait)
        refill()
      }
      tokens -= cost
      spent += cost
    },
    /** After a quota answer: the bucket is empty, so the next requests come slower. */
    drain() {
      tokens = Math.min(tokens, 0)
      at = clock()
    },
  }
}

/** One Gmail request through the pacer: on a quota answer it waits (Retry-After, else 2, 4, 8, 16 s) and asks again,
 *  QUOTA_RETRIES times; still limited, or no time left, it throws an error with `limited`. */
export async function gmailCall(fetcher, token, pacer, p, cost, init) {
  for (let attempt = 0; ; attempt++) {
    await pacer.take(cost)
    try {
      return await getJson(fetcher, `${GMAIL}${p}`, token, init)
    } catch (e) {
      if (!isQuotaError(e)) throw e
      pacer.drain()
      const wait = Math.min(MAX_WAIT_MS, retryAfterMs(e.retryAfter, pacer.clock()) ?? BACKOFF_MS * 2 ** attempt)
      if (attempt >= QUOTA_RETRIES) throw limitedError(`still limited after ${attempt + 1} tries (${e.message})`)
      if (pacer.clock() + wait > pacer.deadline) throw limitedError(`no time left to wait (${e.message})`)
      await pacer.sleep(wait)
    }
  }
}

/** `pending` from the input: [{id, history?}], deduplicated, at most PENDING_MAX. */
const pendingOf = v => {
  const seen = new Set()
  const out = []
  for (const x of Array.isArray(v) ? v : []) {
    const id = typeof x === 'string' ? x : x?.id
    if (typeof id !== 'string' || !id || seen.has(id)) continue
    seen.add(id)
    out.push({ id, ...(x?.history ? { history: true } : {}) })
  }
  return out.slice(0, PENDING_MAX)
}

export async function syncGmail(src, c, { fetcher = fetch, dir = CONFIG_DIR, now = Date.now(), clock = Date.now, sleep, deadline, budget, perMinute } = {}) {
  const token = await googleToken(c, fetcher, dir)
  const pacer = gmailPacer({ clock, sleep, budget, perMinute, deadline: deadline ?? clock() + RUN_MS })
  const get = (p, cost) => gmailCall(fetcher, token, pacer, p, cost)
  const waiting = pendingOf(src.pending)
  // Limited before anything new was read: the cursor and the waiting threads stay as they were.
  const nothingYet = e => ({ cursor: src.cursor, threads: [], pending: waiting, limited: true, note: e.message })
  let profile
  try {
    profile = await get('/profile', GMAIL_COST.profile)
  } catch (e) {
    if (e.limited) return nothingYet(e)
    throw e
  }
  const me = String(profile.emailAddress ?? src.account ?? '').toLowerCase()
  let ids = null
  // The mailbox's history id before reading: what is added while this run reads comes in the next run.
  const cursor = String(profile.historyId ?? '')
  if (src.cursor) {
    try {
      ids = new Set()
      let done = true
      // Gmail's labels are per message: the person's own answer, written in Gmail itself (the phone's Gmail app), is
      // SENT and never INBOX, so the INBOX history alone missed it, and the conversation stayed in Needs you though
      // it was answered (answeredToDone in server/inbox.ts). SENT brings its thread in too; one not in the inbox
      // reads as nothing (gmailThread). One label per history request, so two walks from the same cursor.
      for (const label of ['INBOX', 'SENT']) {
        let page = ''
        let walked = false
        for (let i = 0; i < 5; i++) {
          const h = await get(`/history?startHistoryId=${encodeURIComponent(src.cursor)}&historyTypes=messageAdded&labelId=${label}&maxResults=500${page ? `&pageToken=${page}` : ''}`, GMAIL_COST.history)
          for (const e of h.history ?? []) for (const a of e.messagesAdded ?? []) if (a.message?.threadId) ids.add(a.message.threadId)
          if (!h.nextPageToken) {
            walked = true
            break
          }
          page = h.nextPageToken
        }
        if (!walked) done = false
      }
      // More than one run can read (a long outage, a mail burst): a catch-up of the newest threads instead.
      if (!done || ids.size > MAX_THREADS) ids = null
    } catch (e) {
      if (e.limited) return nothingYet(e)
      if (e.status !== 404) throw e
      ids = null // the cursor is too old: read the recent inbox again
    }
  }
  // First run, an expired cursor or a catch-up: the recent inbox, as history (no sessions start for it).
  const catchup = !ids
  if (!ids) {
    const days = Math.max(1, Math.ceil((now - (src.since ?? now - FIRST_DAYS * DAY)) / DAY))
    const q = `in:inbox newer_than:${days}d`
    try {
      const l = await get(`/threads?maxResults=${MAX_THREADS}&q=${encodeURIComponent(q)}`, GMAIL_COST.list)
      ids = new Set((l.threads ?? []).map(t => t.id))
    } catch (e) {
      if (e.limited) return nothingYet(e)
      throw e
    }
  }
  // What waits from an earlier run first, then what is new; the rest waits for the next run.
  const queue = [...waiting]
  const queued = new Set(queue.map(x => x.id))
  for (const id of ids) if (!queued.has(id)) queue.push({ id, ...(catchup ? { history: true } : {}) })
  const threads = []
  let limited = null
  let i = 0
  for (; i < queue.length && threads.length < MAX_THREADS; i++) {
    const { id, history } = queue[i]
    try {
      const t = gmailThread(await get(`/threads/${id}?format=full`, GMAIL_COST.thread), me)
      if (t) threads.push(history ? { ...t, history: true } : t)
    } catch (e) {
      if (e.limited) {
        limited = e
        break
      }
      if (e.status !== 404) throw e
    }
  }
  const pending = queue.slice(i).slice(0, PENDING_MAX)
  // A catch-up's own threads are history; one read from an earlier run's new mail is not, so the result says catch-up
  // only when every thread it read is history (applyResults starts no session for `catchup` or `history`).
  const isCatchup = catchup && threads.every(t => t.history)
  const base = { cursor, threads, ...(pending.length ? { pending } : {}), ...(isCatchup ? { catchup: true } : {}) }
  // Quota hit before the queue drained: the cursor stays where the last full run left it, so the threads it did not
  // read come again (a first run has nothing to defer to and keeps the history id it read).
  if (limited) return { ...base, ...(src.cursor ? { cursor: src.cursor } : {}), pending, limited: true, note: limited.message }
  // The mirror: which threads are in the Gmail inbox now, which of them unread, and the ones in it the Inbox does not
  // know yet (`src.known`: the conversations it has), read as history (no sessions). `inboxComplete`: the whole inbox
  // was listed, so a known thread missing from it was archived in Gmail. Limited here, the run ends without the mirror
  // (the next run lists again).
  const list = async q => {
    const out = []
    let page = ''
    for (let n = 0; n < MIRROR_PAGES; n++) {
      const l = await get(`/threads?maxResults=100&q=${encodeURIComponent(q)}${page ? `&pageToken=${page}` : ''}`, GMAIL_COST.list)
      out.push(...(l.threads ?? []).map(t => t.id))
      if (!l.nextPageToken) return { ids: out, complete: true }
      page = l.nextPageToken
    }
    return { ids: out, complete: false }
  }
  let inbox, unread
  try {
    inbox = await list('in:inbox')
    unread = await list('in:inbox is:unread')
  } catch (e) {
    if (e.limited) return { ...base, limited: true, note: e.message }
    throw e
  }
  const known = new Set([...(src.known ?? []), ...threads.map(t => t.ext), ...pending.map(x => x.id)])
  const history = []
  // The first run reads fewer of them: it already read the recent inbox.
  const fetchMax = src.cursor ? MIRROR_FETCH : MIRROR_FETCH_FIRST
  for (const id of inbox.ids.filter(x => !known.has(x)).slice(0, fetchMax)) {
    try {
      const t = gmailThread(await get(`/threads/${id}?format=full`, GMAIL_COST.thread), me)
      if (t) history.push({ ...t, history: true })
    } catch (e) {
      // Limited: the rest are still unknown, so a later run reads them.
      if (e.limited) {
        limited = e
        break
      }
      if (e.status !== 404) throw e
    }
  }
  return { ...base, threads: [...threads, ...history], inbox: inbox.ids, unread: unread.ids, inboxComplete: inbox.complete, unreadComplete: unread.complete, ...(limited ? { limited: true, note: limited.message } : {}) }
}

/** The mirror reads at most this many pages of 100 inbox threads, and adds at most MIRROR_FETCH unknown ones per run
 *  (MIRROR_FETCH_FIRST on the first run). */
export const MIRROR_PAGES = 5
export const MIRROR_FETCH = 30
export const MIRROR_FETCH_FIRST = 10

// ---- Slack ----

export const SLACK = 'https://slack.com/api/'

export async function slackCall(fetcher, token, method, params = {}) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)]))
  const j = await getJson(fetcher, `${SLACK}${method}?${qs}`, token)
  if (!j?.ok) throw new Error(`Slack ${method}: ${j?.error ?? 'failed'}`)
  return j
}

/** Slack's markup as plain text: mentions and channels by name, links as "label (url)", email links as the address, entities decoded. */
export function slackText(text, names = {}) {
  return String(text ?? '')
    // [^<>]: without a closing '>' a match cannot run past the next '<', so a long text of '<@A' stays linear.
    .replace(/<@([A-Z0-9]+)(\|[^<>]*)?>/g, (_, id) => `@${names[id] ?? id}`)
    .replace(/<#[A-Z0-9]+\|([^<>]*)>/g, '#$1')
    .replace(/<!(here|channel|everyone)>/g, '@$1')
    // A typed email address comes as <mailto:jane@example.com|jane@example.com>: the address alone.
    .replace(/<mailto:([^|<>]+)\|([^<>]+)>/g, '$2')
    .replace(/<mailto:([^|<>]+)>/g, '$1')
    .replace(/<(https?:[^|<>]+)\|([^<>]+)>/g, '$2 ($1)')
    .replace(/<(https?:[^<>]+)>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/** Slack's *bold*, _italic_ and ~strike~ markers taken out (for a subject line; pure). */
export function slackPlain(text) {
  return String(text ?? '').replace(/(?<![\p{L}\p{N}*_~])([*_~])(?!\s)([^*_~\n]*?[^\s*_~])\1(?![\p{L}\p{N}*_~])/gu, '$2')
}

/** The thread a search hit belongs to: thread_ts from its permalink, else none. */
export const threadTsOf = hit => {
  try {
    return new URL(hit.permalink).searchParams.get('thread_ts') || null
  } catch {
    return null
  }
}

/** DMs, group DMs and @mentions start conversations. In a known thread, replies from either side count
 *  without another mention: an answer can close the thread and the next incoming message can reopen it. */
export function slackHits(matches, me, cursor, known = new Set()) {
  return (matches ?? []).filter(m => {
    if (!m?.ts || !m.channel?.id) return false
    if (cursor && Number(m.ts) <= Number(cursor)) return false
    if (!m.user) return false
    if (known.has(slackKey(m))) return true
    if (m.user === me) return Boolean(m.channel.is_im || m.channel.is_mpim) && known.has(m.channel.id)
    return Boolean(m.channel.is_im || m.channel.is_mpim || String(m.text ?? '').includes(`<@${me}>`))
  })
}

/** A hit's conversation key (the thread's `ext`): a thread (channel:thread_ts), a DM (channel), or a channel message (channel:ts). */
export function slackKey(h) {
  const thread = threadTsOf(h)
  return thread ? `${h.channel.id}:${thread}` : h.channel.is_im || h.channel.is_mpim ? h.channel.id : `${h.channel.id}:${h.ts}`
}

/** Groups hits into conversations: a thread (channel:thread_ts), a DM (channel), or a channel mention (channel:ts). */
export function slackConversations(hits) {
  const out = new Map()
  for (const h of hits) {
    const thread = threadTsOf(h)
    const dm = h.channel.is_im || h.channel.is_mpim
    const key = slackKey(h)
    const c = out.get(key) ?? { ext: key, channel: h.channel, thread: thread ?? (dm ? null : h.ts), permalink: h.permalink, latest: h.ts }
    if (Number(h.ts) >= Number(c.latest)) {
      c.latest = h.ts
      c.permalink = h.permalink
    }
    out.set(key, c)
  }
  return [...out.values()]
}

async function slackNames(fetcher, token, team, ids) {
  const file = path.join(CACHE, `slack-users2-${team}.json`) // names, and `bot:<id>` for apps
  const cache = readJson(file, {})
  let changed = false
  for (const id of ids) {
    if (cache[id]) continue
    try {
      const u = (await slackCall(fetcher, token, 'users.info', { user: id })).user
      cache[id] = u?.profile?.real_name || u?.real_name || u?.profile?.display_name || u?.name || id
      if (u?.is_bot || u?.is_app_user) cache[`bot:${id}`] = '1'
      changed = true
    } catch {
      cache[id] = id
    }
  }
  if (changed) {
    fs.mkdirSync(CACHE, { recursive: true, mode: 0o700 })
    writeJson(file, cache)
  }
  return cache
}

export const slackToken = c => {
  const v = c.env?.SLACK_MCP_XOXP_TOKEN ?? c.env?.SLACK_USER_TOKEN ?? ''
  const t = fill(String(v), n => getSecret(n) ?? '')
  if (!t) throw new Error('the Slack key is not stored: Settings › Connectors › Replace key')
  return t
}

export async function syncSlack(src, c, { fetcher = fetch, now = Date.now() } = {}) {
  const token = slackToken(c)
  const auth = await slackCall(fetcher, token, 'auth.test')
  const me = auth.user_id
  const since = src.cursor ?? String((now - FIRST_DAYS * DAY) / 1000)
  // Slack's search index lags a little: every run looks 5 minutes back too (messages merge by id, nothing doubles).
  const from = String(Number(since) - (src.cursor ? OVERLAP_S : 0))
  // search's after: is by day and exclusive; a day earlier, then the exact cut by ts.
  const day = new Date(Number(from) * 1000 - DAY).toISOString().slice(0, 10)
  const matches = []
  let complete = false
  for (let page = 1; page <= 3; page++) {
    const r = await slackCall(fetcher, token, 'search.messages', { query: `after:${day}`, sort: 'timestamp', sort_dir: 'desc', count: 100, page })
    const got = r.messages?.matches ?? []
    matches.push(...got)
    // Newest first: done once a page reaches back past the cut, or there is no next page.
    if (page >= (r.messages?.paging?.pages ?? 1) || got.some(m => Number(m.ts) <= Number(from))) {
      complete = true
      break
    }
  }
  const known = new Set(src.known ?? [])
  const hits = slackHits(matches, me, from, known)
  // The person's own reply in a DM's sub-thread also refreshes the DM itself (it reads its sub-threads, below), so the
  // DM shows the answer and counts as answered.
  for (const h of [...hits]) if (h.user === me && (h.channel.is_im || h.channel.is_mpim) && known.has(h.channel.id) && slackKey(h) !== h.channel.id) hits.push({ ...h, permalink: undefined })
  let cursor = since
  for (const h of hits) if (Number(h.ts) > Number(cursor)) cursor = h.ts
  const all = slackConversations(hits).sort((a, b) => Number(b.latest) - Number(a.latest))
  // More than one run can read: the newest conversations as a catch-up (no sessions start for them).
  const catchup = !src.cursor || !complete || all.length > MAX_THREADS
  const convs = all.slice(0, MAX_THREADS)
  const raw = []
  for (const cv of convs) raw.push({ cv, msgs: await slackMessages(fetcher, token, cv) })
  return { cursor, threads: await slackThreads(fetcher, token, auth, raw), ...(catchup ? { catchup: true } : {}) }
}

/** One conversation's messages as the sync reads them: a thread's replies, or a DM's newest messages with the
 *  sub-thread replies of its newest messages (Slack's history leaves them out), so an answer given in a thread shows
 *  under its message and the DM counts as answered. */
async function slackMessages(fetcher, token, cv) {
  const r = cv.thread
    ? await slackCall(fetcher, token, 'conversations.replies', { channel: cv.channel.id, ts: cv.thread, limit: 50 })
    : await slackCall(fetcher, token, 'conversations.history', { channel: cv.channel.id, limit: 20 })
  const msgs = (r.messages ?? []).filter(m => m.ts && (m.text || m.files || m.attachments?.length))
  if (!cv.thread)
    for (const root of msgs.filter(m => Number(m.reply_count) > 0).sort((a, b) => Number(b.ts) - Number(a.ts)).slice(0, DM_THREADS)) {
      const rr = await slackCall(fetcher, token, 'conversations.replies', { channel: cv.channel.id, ts: root.ts, limit: 50 })
      for (const m of rr.messages ?? []) if (m.ts && m.ts !== root.ts && (m.text || m.files || m.attachments?.length) && !msgs.some(x => x.ts === m.ts)) msgs.push(m)
    }
  return msgs
}

/** Read conversations → the Inbox's threads (the names of everyone in them read once). */
async function slackThreads(fetcher, token, auth, raw) {
  const me = auth.user_id
  const ids = new Set([me])
  for (const { cv, msgs } of raw) {
    for (const m of msgs) {
      if (m.user) ids.add(m.user)
      for (const x of String(m.text ?? '').matchAll(/<@([A-Z0-9]+)/g)) ids.add(x[1])
    }
    if (cv.channel.is_im && cv.channel.user) ids.add(cv.channel.user)
  }
  const names = await slackNames(fetcher, token, auth.team_id ?? 'team', [...ids])
  return raw.map(({ cv, msgs }) => slackThread(cv, msgs, me, names, auth.url))
}

/** A Slack conversation key (a search hit's `ext`: channel:ts or a DM's channel) → its channel and thread, or null.
 *  Pure. */
export function slackExt(ext) {
  const m = /^([CDG][A-Z0-9]{1,30})(?::(\d{6,12}\.\d{1,8}))?$/.exec(String(ext ?? ''))
  return m ? { channel: m[1], ts: m[2] ?? null } : null
}

/** One Slack conversation read whole by its key, also when the Inbox does not have it (a search result the person
 *  opens): the Inbox's thread, read like the sync. */
async function fetchSlack(a, c, fetcher) {
  const k = slackExt(a.ext)
  if (!k) return { ok: false, error: 'not a Slack conversation' }
  const token = slackToken(c)
  const auth = await slackCall(fetcher, token, 'auth.test')
  const channel = (await slackCall(fetcher, token, 'conversations.info', { channel: k.channel })).channel ?? { id: k.channel }
  const dm = Boolean(channel.is_im || channel.is_mpim)
  // A DM's own key is its channel; a message in a DM's sub-thread or a channel opens its thread.
  if (!k.ts && !dm) return { ok: false, error: 'not a Slack conversation' }
  const cv = { ext: a.ext, channel, thread: k.ts, permalink: '' }
  const msgs = await slackMessages(fetcher, token, cv)
  if (!msgs.length) return { ok: false, error: 'This Slack conversation is empty.' }
  const [t] = await slackThreads(fetcher, token, auth, [{ cv, msgs }])
  return { ok: true, thread: { ...t, inbox: false, unread: false } }
}

/** One Slack conversation → the Inbox's thread. Thread replies carry `reply` = the thread's root ts. */
export function slackThread(cv, msgs, me, names, teamUrl = '') {
  const messages = msgs.map(m => ({
    id: m.ts,
    from: m.user ? names[m.user] ?? m.user : m.username || m.bot_profile?.name || 'Bot',
    fromMe: m.user === me,
    at: Math.round(Number(m.ts) * 1000),
    text: clip(slackText(m.text, names)) || clip((m.attachments ?? []).map(a => slackText([a.pretext, a.title, a.text || a.fallback].filter(Boolean).join('\n'), names)).join('\n\n')) || (m.files?.length ? `[${m.files.length} file${m.files.length > 1 ? 's' : ''}]` : ''),
    ...(cv.thread && m.ts !== cv.thread ? { reply: cv.thread } : !cv.thread && m.thread_ts && m.thread_ts !== m.ts ? { reply: m.thread_ts } : {}),
  }))
  const people = [...new Set(messages.filter(m => !m.fromMe).map(m => m.from))].slice(0, 10)
  const ch = cv.channel
  const root = cv.thread ? msgs.find(m => m.ts === cv.thread) : null
  const where = ch.is_im ? `${people[0] ?? 'DM'} (DM)` : ch.is_mpim ? 'Group DM' : `#${ch.name ?? ch.id}`
  const subject = root ? `${where}: ${slackPlain(slackText(root.text, names).split('\n')[0]).slice(0, 80)}` : where
  // Only apps wrote (Linear, Sentry, a CI bot): FYI, no session, like automatic mail.
  const others = msgs.filter(m => m.user !== me)
  const auto = others.length > 0 && others.every(m => (m.user ? names[`bot:${m.user}`] : m.bot_id || m.subtype === 'bot_message')) // a person's message sent through an app has bot_id too
  return { ext: cv.ext, subject, url: cv.permalink || `${teamUrl}archives/${ch.id}`, people, messages, ...(auto ? { auto: true } : {}) }
}

// ---- the command ----

/** Which adapter reads a source: gmail, slack, or null (none in code). */
export function adapterOf(src, c) {
  if (!c) return null
  if (src.channel === 'email' && c.recipe === 'google') return 'gmail'
  if (src.channel === 'slack' && c.recipe === 'slack') return 'slack'
  return null
}

/** The connectors the Inbox can read in code, as channels to add with one click: Google accounts (Gmail) and Slack
 *  workspaces (the workspace's name from Slack itself; a key that does not work still lists, named by the connector). */
export async function readable({ fetcher = fetch, dir = CONFIG_DIR } = {}) {
  const out = []
  for (const [name, c] of Object.entries(connectorsOf(dir))) {
    if (adapterOf({ channel: 'email' }, c) && googleAccount(c)) out.push({ connector: name, channel: 'email', account: emailOf(c), label: emailOf(c) })
    else if (adapterOf({ channel: 'slack' }, c)) {
      let team = name.replace(/^slack-?/i, '').replace(/^./, x => x.toUpperCase()) || 'Slack'
      try {
        team = (await slackCall(fetcher, slackToken(c), 'auth.test')).team || team
      } catch {}
      out.push({ connector: name, channel: 'slack', account: team, label: `Slack ${team}` })
    }
  }
  return { connectors: out }
}

// ---- sending (the person's Send: exactly the approved text, in the same conversation) ----

/** "A <a@x>, \"B, C\" <b@x>" → its addresses, commas inside quotes kept. A semicolon separates too, as Outlook copies
 *  a list ("a@x; b@x"), so what New mail accepts (web/mailview.ts splitAddressList) is also what it sends. A group
 *  (RFC 5322: "Team: a@x, b@x;", and "undisclosed-recipients:;" of a mail sent only in Bcc) gives its members: the
 *  label before the colon is no address, and the semicolon ends the group. */
export function splitAddresses(v) {
  const out = []
  let cur = ''
  let quoted = false
  for (const ch of String(v ?? '')) {
    if (ch === '"') quoted = !quoted
    if (ch === ':' && !quoted && !/[@<]/.test(cur)) cur = ''
    else if ((ch === ',' || ch === ';') && !quoted) {
      if (cur.trim()) out.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

/** A header value that is not plain ASCII as an RFC 2047 word. */
const mimeWord = s => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`)
const noBreaks = s => String(s ?? '').replace(/[\r\n]+/g, ' ').trim()

/** Gmail's plain-text "Forwarded message" block of one message (headers + body), as Gmail writes it. Pure. */
export function forwardBlock(m) {
  const h = n => noBreaks(header(m?.payload, n))
  const lines = ['---------- Forwarded message ---------', `From: ${h('From')}`, `Date: ${h('Date')}`, `Subject: ${h('Subject')}`, `To: ${h('To')}`]
  if (h('Cc')) lines.push(`Cc: ${h('Cc')}`)
  return `${lines.join('\n')}\n\n${bodyOf(m?.payload) || tidyText(decodeEntities(m?.snippet ?? ''))}`
}

/**
 * The reply to a Gmail thread. `mode` "all" (default, like "Reply all"): to the newest message from someone else (its
 * Reply-To, else From), the others it went to in Cc (never the person). "reply": only its sender. "forward": to `to`
 * (required), "Fwd: " subject, the text with the message's forwarded block below it. `msg` picks the message (default
 * the newest from someone else). "Re: " subject, In-Reply-To and References keep it in the same thread for everyone.
 * `to` / `cc` (recipients the person typed) replace the ones worked out. Pure, tested.
 */
/** The message a reply or forward is about: `msg` when it is in the thread, else the newest from someone else. Pure. */
export function pickMessage(th, me, msg) {
  const msgs = sentOf(th)
  const mine = m => (m.labelIds ?? []).includes('SENT') || parseAddress(header(m.payload, 'From')).email === me
  return (msg && msgs.find(m => m.id === msg)) || [...msgs].reverse().find(m => !mine(m)) || msgs.at(-1)
}

/** One attachment as a MIME part (base64 in lines of 76). The name as an RFC 2231 parameter when it is not plain ASCII. */
function filePart(f) {
  const name = noBreaks(f.name).replace(/["\\]/g, '_') || 'attachment'
  const ascii = /^[\x20-\x7e]*$/.test(name)
  const param = ascii ? `name="${name}"` : `name="${mimeWord(name)}"`
  const disp = ascii ? `filename="${name}"` : `filename*=UTF-8''${encodeURIComponent(name)}`
  const mime = /^[\w.+-]+\/[\w.+-]+$/.test(String(f.mime ?? '')) ? f.mime : 'application/octet-stream'
  // Gmail gives base64url, often without padding: standard base64 with padding for mail readers.
  const data = Buffer.from(String(f.data ?? '').replace(/\s+/g, ''), 'base64url').toString('base64')
  return [`Content-Type: ${mime}; ${param}`, `Content-Disposition: attachment; ${disp}`, 'Content-Transfer-Encoding: base64', '', data.replace(/.{76}/g, '$&\r\n')].join('\r\n')
}

export function gmailReply(th, me, text, to, opts = {}) {
  const msgs = th?.messages ?? []
  if (!msgs.length) throw new Error('the mail thread is empty or gone')
  const mode = opts.mode === 'reply' || opts.mode === 'forward' ? opts.mode : 'all'
  const last = pickMessage(th, me, opts.msg)
  const h = n => noBreaks(header(last.payload, n))
  // Address headers split while still encoded: a name like =?UTF-8?Q?M=C3=BCller=2C_Anna?= holds a comma once decoded.
  const addrs = n => splitAddresses(noBreaks(rawHeader(last.payload, n)))
  const key = a => parseAddress(decodeWords(a)).email
  const typedCc = opts.cc ? splitAddresses(noBreaks(opts.cc)).filter(a => key(a) && key(a).includes('@')) : null
  // Reply to all, never to the person themselves (their own newest message: its recipients again, as Gmail does).
  let primary = (to ? splitAddresses(noBreaks(to)) : mode === 'forward' ? [] : (addrs('Reply-To').length ? addrs('Reply-To') : addrs('From'))).filter(a => key(a) && key(a) !== me)
  if (!primary.length && !to && mode !== 'forward') primary = addrs('To').filter(a => key(a) && key(a) !== me)
  const seen = new Set([me, ...primary.map(key)])
  const cc = []
  for (const a of typedCc ?? (to || mode !== 'all' ? [] : [...addrs('To'), ...addrs('Cc')])) {
    const k = key(a)
    if (!k || seen.has(k)) continue
    seen.add(k)
    cc.push(a)
  }
  if (!primary.length) throw new Error(mode === 'forward' ? 'name who to forward it to' : 'no one to reply to in this mail thread')
  const subject0 = noBreaks(header(msgs[0].payload, 'Subject'))
  const bare = subject0.replace(/^((re|aw|fwd?|wg)\s*:\s*)+/i, '')
  const subject = mode === 'forward' ? `Fwd: ${bare}` : /^(re|aw)\s*:/i.test(subject0) ? subject0 : `Re: ${subject0}`
  const mid = h('Message-ID') || h('Message-Id')
  const refs = [h('References'), mid].filter(Boolean).join(' ').trim()
  const body = mode === 'forward' ? `${String(text).trimEnd()}\n\n${forwardBlock(last)}` : String(text)
  const textPart = ['Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', Buffer.from(body.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n')]
  const files = mode === 'forward' ? (opts.files ?? []) : []
  // With attachments (a forward's original files): multipart/mixed, the text first.
  const boundary = `td-${Buffer.from(String(Math.random())).toString('hex').slice(0, 24)}`
  const content = files.length
    ? [`Content-Type: multipart/mixed; boundary="${boundary}"`, '', `--${boundary}`, ...textPart, ...files.flatMap(f => [`--${boundary}`, filePart(f)]), `--${boundary}--`, '']
    : textPart
  const lines = [
    `To: ${primary.join(', ')}`,
    ...(cc.length ? [`Cc: ${cc.join(', ')}`] : []),
    `Subject: ${mimeWord(subject)}`,
    ...(mid ? [`In-Reply-To: ${mid}`] : []),
    ...(refs ? [`References: ${refs}`] : []),
    'MIME-Version: 1.0',
    ...content,
  ]
  const mime = lines.join('\r\n')
  return { raw: Buffer.from(mime, 'utf8').toString('base64url'), mime, to: primary.map(decodeWords), cc: cc.map(decodeWords) }
}

export const UNSURE = 'Not sure it went out'
/** The send request itself: a clear refusal (4xx, not 429) was not sent; a timeout, a network error or a 5xx after the
 * request left may have gone out, so the person checks the thread before sending again (never a blind second send). */
async function posted(fn) {
  try {
    return await fn()
  } catch (e) {
    const s = e?.status
    if (s && s >= 400 && s < 500 && s !== 429) throw e
    throw new Error(`${UNSURE} (${e?.message ?? 'no answer'}). Check the conversation before you send again.`)
  }
}

/** Gmail takes 25 MB per message; base64 makes the files a third bigger. */
export const MAX_FORWARD = 18 * 1024 * 1024
const GMAIL_UPLOAD = 'https://gmail.googleapis.com/upload/gmail/v1/users/me'
/** messages.send's multipart upload: the thread in the metadata, the whole message as message/rfc822. */
export const uploadBody = (threadId, mime) => ['--td-upload', 'Content-Type: application/json; charset=UTF-8', '', JSON.stringify({ threadId }), '--td-upload', 'Content-Type: message/rfc822', '', mime, '--td-upload--', ''].join('\r\n')

async function sendGmail(s, c, { fetcher, dir }) {
  const token = await googleToken(c, fetcher, dir)
  const get = p => getJson(fetcher, `${GMAIL}${p}`, token)
  const me = String((await get('/profile')).emailAddress ?? s.account ?? '').toLowerCase()
  const meta = ['From', 'To', 'Cc', 'Reply-To', 'Subject', 'Message-ID', 'Message-Id', 'References'].map(n => `metadataHeaders=${n}`).join('&')
  // A forward carries the message's text: the whole thread then (format full).
  const th = await get(`/threads/${encodeURIComponent(s.ext)}?${s.mode === 'forward' ? 'format=full' : `format=metadata&${meta}`}`)
  // A forward takes the message's attachments along (all, or the ones the person kept: `files`, their numbers), up to
  // MAX_FORWARD bytes together, as Gmail does; the rest is named in `skipped`.
  const files = []
  const skipped = []
  if (s.mode === 'forward') {
    const keep = Array.isArray(s.files) ? new Set(s.files) : null
    const m = pickMessage(th, me, s.msg)
    let total = 0
    for (const [i, f] of mailParts(m?.payload).files.entries()) {
      if (keep && !keep.has(i)) continue
      if (!f.id || total + f.size > MAX_FORWARD) {
        skipped.push(f.name)
        continue
      }
      const att = await get(`/messages/${encodeURIComponent(m.id)}/attachments/${encodeURIComponent(f.id)}`)
      total += f.size
      files.push({ name: f.name, mime: f.mime, data: att.data })
    }
  }
  const reply = gmailReply(th, me, s.text, s.to, { mode: s.mode, msg: s.msg, cc: s.cc, files })
  // Big messages go through the upload address (the plain one takes a few MB at most).
  const sent = await posted(() =>
    files.length
      ? getJson(fetcher, `${GMAIL_UPLOAD}/messages/send?uploadType=multipart`, token, { method: 'POST', headers: { 'content-type': 'multipart/related; boundary="td-upload"' }, body: uploadBody(s.ext, reply.mime) })
      : getJson(fetcher, `${GMAIL}/messages/send`, token, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ raw: reply.raw, threadId: s.ext }) }),
  )
  return { messageId: sent.id, url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(me)}#all/${sent.threadId ?? s.ext}`, to: [...reply.to, ...reply.cc], ...(files.length ? { files: files.length } : {}), ...(skipped.length ? { skipped } : {}) }
}

async function sendSlack(s, c, { fetcher }) {
  if (!s.channelId || !s.threadTs) throw new Error('no Slack thread to reply in')
  const token = slackToken(c)
  // A form POST: Slack's write methods take their arguments in the body. Always in the thread, never top level.
  const j = await posted(async () => {
    const r = await fetcher(`${SLACK}chat.postMessage`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' },
      // "Also send to the channel": the person's own pick in the compose (a thread reply shown in the channel too).
      body: new URLSearchParams({ channel: s.channelId, thread_ts: s.threadTs, text: s.text, unfurl_links: 'false', ...(s.broadcast ? { reply_broadcast: 'true' } : {}) }),
      signal: AbortSignal.timeout(20_000),
    })
    const j = await r.json().catch(() => null)
    if (j && !j.ok) {
      const e = new Error(`Slack chat.postMessage: ${j.error ?? r.status}`)
      e.status = 400
      throw e
    }
    if (!j) {
      const e = new Error(`Slack chat.postMessage: ${r.status}`)
      e.status = r.status
      throw e
    }
    return j
  })
  let url
  try {
    url = (await slackCall(fetcher, token, 'chat.getPermalink', { channel: s.channelId, message_ts: j.ts })).permalink
  } catch {}
  return { messageId: j.ts, url }
}

// ---- a new mail (the Inbox's New mail, C): outside any thread, through the same Gmail send ----

/** At most this many recipients in To, Cc and Bcc together. */
export const MAX_RECIPIENTS = 100
const EMAIL = /^[^\s@<>",;()\\[\]]+@[^\s@<>",;()\\[\]]+\.[^\s@<>",;()\\[\]]+$/

/** The recipients the person typed in one field: each a plain address or "Name <address>", never the same address
 *  twice across the fields (`seen`). Throws on one that is not an address. Pure. */
function recipients(v, seen) {
  const out = []
  for (const a of splitAddresses(noBreaks(v))) {
    const { name, email: e } = parseAddress(a)
    if (!EMAIL.test(e)) throw new Error(`not a mail address: ${a.slice(0, 80)}`)
    if (seen.has(e)) continue
    seen.add(e)
    // The name as typed, quoted when it has specials, as an RFC 2047 word when it is not plain ASCII.
    const n = /</.test(a) && name && name.toLowerCase() !== e ? name.replace(/["\\]/g, '').slice(0, 200) : ''
    out.push(!n ? e : /^[\x20-\x7e]*$/.test(n) ? `${/[(),.:;<>@[\]]/.test(n) ? `"${n}"` : n} <${e}>` : `${mimeWord(n)} <${e}>`)
  }
  return out
}

/** A new mail as Gmail's raw message: To, Cc, Bcc (Gmail delivers to Bcc and leaves the header out of what the others
 *  get), the subject, the exact text. Gmail adds From (the account), Date and Message-ID. Pure, tested. */
export function gmailNew(m) {
  const seen = new Set()
  const to = recipients(m?.to, seen)
  const cc = recipients(m?.cc, seen)
  const bcc = recipients(m?.bcc, seen)
  if (!to.length) throw new Error('name who it goes to')
  if (to.length + cc.length + bcc.length > MAX_RECIPIENTS) throw new Error(`at most ${MAX_RECIPIENTS} recipients`)
  const subject = noBreaks(m?.subject).slice(0, 500)
  const body = String(m?.text ?? '')
  const lines = [
    `To: ${to.join(', ')}`,
    ...(cc.length ? [`Cc: ${cc.join(', ')}`] : []),
    ...(bcc.length ? [`Bcc: ${bcc.join(', ')}`] : []),
    `Subject: ${mimeWord(subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(body.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n'),
  ]
  const mime = lines.join('\r\n')
  return { raw: Buffer.from(mime, 'utf8').toString('base64url'), mime, to, cc, bcc }
}

/** The person's New mail: {connector, account, to, cc?, bcc?, subject?, text}, sent as a new Gmail thread. */
export async function composeMail(s, { fetcher = fetch, dir = CONFIG_DIR } = {}) {
  if (!String(s?.text ?? '').trim() && !String(s?.subject ?? '').trim()) return { ok: false, error: 'nothing to send' }
  const c = s?.connector ? connectorsOf(dir)[s.connector] : null
  if (adapterOf({ channel: 'email', ...s }, c) !== 'gmail') return { ok: false, unsupported: true, error: c ? `cannot send through ${c.recipe ?? s.connector}` : `no connector ${s?.connector ?? ''}` }
  let mail
  try {
    mail = gmailNew(s)
  } catch (e) {
    return { ok: false, error: e.message }
  }
  try {
    const token = await googleToken(c, fetcher, dir)
    const me = String((await getJson(fetcher, `${GMAIL}/profile`, token)).emailAddress ?? s.account ?? '').toLowerCase()
    const sent = await posted(() => getJson(fetcher, `${GMAIL}/messages/send`, token, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ raw: mail.raw }) }))
    return { ok: true, messageId: sent.id, threadId: sent.threadId, url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(me)}#all/${sent.threadId ?? sent.id}`, to: [...mail.to, ...mail.cc, ...mail.bcc] }
  } catch (e) {
    return { ok: false, error: e.message }
  }
}

/** One Send: {channel, connector, account, text, ext (Gmail thread) | channelId + threadTs (Slack), to?}. */
export async function sendReply(s, { fetcher = fetch, dir = CONFIG_DIR } = {}) {
  // A forward may go without a note of its own.
  if (!String(s?.text ?? '').trim() && s?.mode !== 'forward') return { ok: false, error: 'nothing to send' }
  const c = s.connector ? connectorsOf(dir)[s.connector] : null
  const kind = adapterOf(s, c)
  if (!kind) return { ok: false, unsupported: true, error: c ? `cannot send through ${c.recipe ?? s.connector}` : `no connector ${s.connector ?? ''}` }
  try {
    return { ok: true, ...(kind === 'gmail' ? await sendGmail(s, c, { fetcher, dir }) : await sendSlack(s, c, { fetcher })) }
  } catch (e) {
    return { ok: false, error: e.message }
  }
}

/** What the person does in the Inbox, done in the real mailbox too (Gmail: labels; Slack: read). Actions: `archive` (out of
 *  the inbox), `inbox` (back in it), `read`, `unread`. Slack has no inbox: only `read` of a direct message (conversations.mark up to `ts`).
 *  {channel, connector, account, ext, action, ts?} */
const GMAIL_LABELS = { archive: { removeLabelIds: ['INBOX'] }, inbox: { addLabelIds: ['INBOX'] }, read: { removeLabelIds: ['UNREAD'] }, unread: { addLabelIds: ['UNREAD'] } }
export async function mirrorAction(a, { fetcher = fetch, dir = CONFIG_DIR, clock = Date.now, sleep } = {}) {
  const c = a?.connector ? connectorsOf(dir)[a.connector] : null
  const kind = adapterOf(a ?? {}, c)
  try {
    if (kind === 'gmail' && a.ext && GMAIL_LABELS[a.action]) {
      const token = await googleToken(c, fetcher, dir)
      // A label change is safe to repeat: on a quota answer it waits and tries again, for at most 30 s.
      const pacer = gmailPacer({ clock, sleep, deadline: clock() + 30_000 })
      await gmailCall(fetcher, token, pacer, `/threads/${encodeURIComponent(a.ext)}/modify`, GMAIL_COST.modify, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(GMAIL_LABELS[a.action]) })
      return { ok: true }
    }
    // Only a direct message (ext = the channel alone): in a channel or a sub-thread, conversations.mark would mark the
    // whole channel read up to that time, also messages the person has not seen.
    if (kind === 'slack' && a.action === 'read' && a.ext && a.ts && !String(a.ext).includes(':')) {
      const channel = String(a.ext)
      const r = await fetcher(`${SLACK}conversations.mark`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${slackToken(c)}`, 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' },
        body: new URLSearchParams({ channel, ts: String(a.ts) }),
        signal: AbortSignal.timeout(15_000),
      })
      const j = await r.json().catch(() => null)
      return j?.ok ? { ok: true } : { ok: false, error: `Slack conversations.mark: ${j?.error ?? r.status}` }
    }
    return { ok: true, skipped: true }
  } catch (e) {
    return { ok: false, error: String(e.message ?? e).slice(0, 300) }
  }
}

// ---- the person's own Gmail actions from the thread view: star, trash, labels ----

const LABEL_ID = /^[\w-]{1,120}$/
/** Gmail's label changes for one action (pure, tested). `labels`: `add` / `remove` are label ids; system labels other
 *  than STARRED and IMPORTANT are not the person's to set here (INBOX, UNREAD, TRASH have their own actions). */
export function gmailChange(a) {
  if (a.op === 'star') return { addLabelIds: ['STARRED'] }
  if (a.op === 'unstar') return { removeLabelIds: ['STARRED'] }
  if (a.op !== 'labels') return null
  const ok = l => typeof l === 'string' && LABEL_ID.test(l) && (l.startsWith('Label_') || l === 'STARRED' || l === 'IMPORTANT')
  const add = (a.add ?? []).filter(ok).slice(0, 20)
  const remove = (a.remove ?? []).filter(ok).filter(l => !add.includes(l)).slice(0, 20)
  if (!add.length && !remove.length) return null
  return { ...(add.length ? { addLabelIds: add } : {}), ...(remove.length ? { removeLabelIds: remove } : {}) }
}

/** {connector, account, ext, op: star | unstar | trash | untrash | labels, add?, remove?} on one Gmail thread;
 *  op `list` (no ext): the person's own labels. */
export async function gmailAction(a, { fetcher = fetch, dir = CONFIG_DIR } = {}) {
  const c = a?.connector ? connectorsOf(dir)[a.connector] : null
  if (adapterOf({ channel: 'email', ...a }, c) !== 'gmail') return { ok: false, unsupported: true }
  try {
    const token = await googleToken(c, fetcher, dir)
    if (a.op === 'list') {
      const j = await getJson(fetcher, `${GMAIL}/labels`, token)
      const labels = (j.labels ?? []).filter(l => l.type === 'user' && LABEL_ID.test(String(l.id))).map(l => ({ id: l.id, name: String(l.name ?? '').slice(0, 200), ...(l.color?.backgroundColor ? { color: l.color.backgroundColor } : {}) }))
      return { ok: true, labels: labels.sort((x, y) => x.name.localeCompare(y.name)) }
    }
    if (!a.ext) return { ok: false, error: 'no mail thread' }
    const thread = `${GMAIL}/threads/${encodeURIComponent(a.ext)}`
    if (a.op === 'trash' || a.op === 'untrash') {
      await getJson(fetcher, `${thread}/${a.op}`, token, { method: 'POST' })
      return { ok: true }
    }
    const change = gmailChange(a)
    if (!change) return { ok: false, error: 'nothing to change' }
    await getJson(fetcher, `${thread}/modify`, token, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(change) })
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e.message ?? e).slice(0, 300) }
  }
}

// ---- reading one mail thread as it looks (the Inbox's thread view) ----

const MAX_HTML = 600_000
const MAX_INLINE = 400_000
const MAX_INLINE_N = 8
/** Characters of data: addresses one thread may hold in all. Each mention of a cid: address becomes a whole copy of the
 *  image, so a small mail that names one image a thousand times would grow to hundreds of MB; the input limits above
 *  only cover what is fetched. 8 images of MAX_INLINE, each named once, fit. */
export const MAX_INLINE_TOTAL = 8_000_000
const mentions = (html, needle) => html.split(needle).length - 1

/** The parts of a Gmail payload: the HTML body, the plain body, attachments and inline images (by Content-ID). Pure. */
export function mailParts(payload) {
  const out = { html: null, text: null, files: [], inline: [] }
  const walk = p => {
    if (!p) return
    const type = String(p.mimeType ?? '').toLowerCase()
    const cid = header(p, 'Content-ID').replace(/^<|>$/g, '')
    const disp = header(p, 'Content-Disposition').toLowerCase()
    if (p.filename) {
      const f = { name: p.filename, size: p.body?.size ?? 0, mime: type, id: p.body?.attachmentId }
      if (cid && type.startsWith('image/') && !disp.startsWith('attachment')) out.inline.push({ ...f, cid })
      else out.files.push(f)
    }
    for (const c of p.parts ?? []) walk(c)
  }
  walk(payload)
  out.html = bodyPart(payload, 'text/html', (p) => Boolean(p.filename))
  out.text = bodyPart(payload, 'text/plain', (p) => Boolean(p.filename))
  return out
}

/** One Gmail thread for the thread view: per message its HTML (inline images as data: addresses), plain text,
 *  recipients and attachment names. {channel, connector, account, ext} */
export async function readMail(a, { fetcher = fetch, dir = CONFIG_DIR } = {}) {
  const c = a.connector ? connectorsOf(dir)[a.connector] : null
  if (adapterOf(a, c) !== 'gmail') return { ok: false, unsupported: true }
  try {
    const token = await googleToken(c, fetcher, dir)
    const get = p => getJson(fetcher, `${GMAIL}${p}`, token)
    const th = await get(`/threads/${encodeURIComponent(a.ext)}?format=full`)
    // The thread's labels (Gmail shows a thread starred when one of its messages is).
    const labels = [...new Set((th.messages ?? []).flatMap(m => m.labelIds ?? []))].filter(l => typeof l === 'string' && LABEL_ID.test(l))
    let budget = MAX_INLINE_N
    let room = MAX_INLINE_TOTAL
    const messages = []
    for (const m of th.messages ?? []) {
      const parts = mailParts(m.payload)
      let html = parts.html && parts.html.length <= MAX_HTML ? parts.html : null
      if (html) {
        for (const img of parts.inline) {
          const ref = `cid:${img.cid}`
          const n = mentions(html, ref)
          // An image that would not fit stays a cid: address and is not fetched (Gmail's size is the decoded size).
          if (!n || !img.id || img.size > MAX_INLINE || budget <= 0 || n * Math.ceil((img.size * 4) / 3) > room) continue
          budget--
          try {
            const att = await get(`/messages/${encodeURIComponent(m.id)}/attachments/${encodeURIComponent(img.id)}`)
            const data = String(att.data ?? '').replace(/-/g, '+').replace(/_/g, '/')
            const address = `data:${img.mime};base64,${data}`
            if (data.length > Math.ceil((MAX_INLINE * 4) / 3) + 4 || n * address.length > room) continue
            room -= n * address.length
            html = html.split(ref).join(address)
          } catch {}
        }
      }
      messages.push({
        id: m.id,
        html: html ?? undefined,
        text: html ? undefined : clip(tidyText(parts.text ?? '')) || undefined,
        from: header(m.payload, 'From').slice(0, 400),
        // Where a reply goes (gmailReply answers Reply-To before From): the compose shows it in To.
        replyTo: header(m.payload, 'Reply-To').slice(0, 400) || undefined,
        to: header(m.payload, 'To').slice(0, 2000) || undefined,
        cc: header(m.payload, 'Cc').slice(0, 2000) || undefined,
        files: parts.files.slice(0, 30).map(f => ({ name: f.name, size: f.size, mime: f.mime })),
      })
    }
    return { ok: true, messages, labels }
  } catch (e) {
    return { ok: false, error: String(e.message ?? e).slice(0, 300) }
  }
}

// ---- the calendar pane (docs/inbox.md "Calendar"): one day's events of the account's primary calendar, read only ----

const CALENDAR = 'https://www.googleapis.com/calendar/v3/calendars/primary/events'
/** Events one read returns at most (a day rarely has more). */
export const AGENDA_MAX = 100
const urlsOf = t => [...String(t ?? '').matchAll(/https:\/\/[^\s<>"'()]+/g)].map(m => m[0]).slice(0, 8)

/** The events of a Google account's primary calendar between two instants, trimmed to what the pane shows (no
 *  description, no attendees: only the web addresses of the description, for its meeting link). Read only.
 *  {connector, account, from, to} (ISO times) → {ok, events} */
export async function readAgenda(a, { fetcher = fetch, dir = CONFIG_DIR } = {}) {
  const c = a.connector ? connectorsOf(dir)[a.connector] : null
  if (adapterOf({ channel: 'email' }, c) !== 'gmail') return { ok: false, unsupported: true }
  const from = Date.parse(a.from)
  const to = Date.parse(a.to)
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 8 * DAY) return { ok: false, error: 'bad time range' }
  try {
    const token = await googleToken(c, fetcher, dir)
    const q = new URLSearchParams({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: String(AGENDA_MAX), fields: 'items(id,status,summary,start,end,location,hangoutLink,htmlLink,description,conferenceData/entryPoints,attendees(self,responseStatus))' })
    const j = await getJson(fetcher, `${CALENDAR}?${q}`, token)
    const events = (j?.items ?? []).filter(e => e && typeof e.id === 'string').map(e => ({
      id: e.id,
      status: e.status,
      summary: typeof e.summary === 'string' ? e.summary.slice(0, 300) : undefined,
      start: e.start ? { dateTime: e.start.dateTime, date: e.start.date } : undefined,
      end: e.end ? { dateTime: e.end.dateTime, date: e.end.date } : undefined,
      location: typeof e.location === 'string' ? e.location.slice(0, 500) : undefined,
      hangoutLink: typeof e.hangoutLink === 'string' ? e.hangoutLink : undefined,
      video: (e.conferenceData?.entryPoints ?? []).filter(p => p?.entryPointType === 'video' && typeof p.uri === 'string').map(p => p.uri).slice(0, 3),
      urls: urlsOf(e.description),
      htmlLink: typeof e.htmlLink === 'string' ? e.htmlLink : undefined,
      self: (e.attendees ?? []).find(x => x?.self)?.responseStatus,
    }))
    return { ok: true, events }
  } catch (e) {
    const msg = String(e.message ?? e)
    // A sign-in from before the calendar was part of the connector's scopes.
    if (e.status === 403 && /insufficient|scope/i.test(msg + (e.reasons ?? []).join(' '))) return { ok: false, error: 'no calendar access: sign in to the connector again' }
    return { ok: false, error: msg.slice(0, 300) }
  }
}

// ---- search: the whole mailbox (the Inbox's search, docs/inbox.md "Search") ----

/** Results one search gives per channel, at most. */
export const SEARCH_MAX = 20
/** Gmail units one search may spend: threads.list (10) + a metadata read per thread (10 each). */
const SEARCH_UNITS = 10 + SEARCH_MAX * 10

/** Runs `fn` over `items`, `n` at a time, in order. */
async function inBatches(items, n, fn) {
  const out = []
  for (let i = 0; i < items.length; i += n) out.push(...(await Promise.all(items.slice(i, i + n).map(fn))))
  return out
}

/** One Gmail thread read as metadata (format=metadata) → a search result. Pure. */
export function gmailHit(th, me) {
  const msgs = sentOf(th)
  if (!msgs.length) return null
  const last = msgs.at(-1)
  const labels = new Set(msgs.flatMap(m => m.labelIds ?? []))
  const people = [...new Set(msgs.map(m => parseAddress(header(m.payload, 'From'))).filter(f => f.email !== me).map(f => f.name || f.email))].slice(0, 5)
  const from = parseAddress(header(last.payload, 'From'))
  return {
    ext: th.id,
    subject: header(msgs[0].payload, 'Subject') || '(no subject)',
    from: people.join(', ') || from.name || from.email || '',
    at: Number(last.internalDate) || 0,
    snippet: tidyText(decodeEntities(last.snippet ?? '')).slice(0, 300),
    url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(me)}#all/${th.id}`,
    count: msgs.length,
    ...(labels.has('UNREAD') ? { unread: true } : {}),
    ...(labels.has('STARRED') ? { starred: true } : {}),
    ...(labels.has('INBOX') ? { inbox: true } : {}),
  }
}

/** One Slack search hit → a search result (its conversation key, where, who, the text, the permalink). Pure. */
export function slackHit(m) {
  const ch = m.channel ?? {}
  const who = m.username || m.user || ''
  const where = ch.is_im ? `${who} (DM)` : ch.is_mpim ? 'Group DM' : `#${ch.name ?? ch.id}`
  return { ext: slackKey(m), subject: where, from: who, at: Math.round(Number(m.ts) * 1000), snippet: slackPlain(slackText(m.text)).replace(/\s+/g, ' ').trim().slice(0, 300), url: m.permalink || '' }
}

/** The whole mailbox, searched with the channel's own search: Gmail's threads.list with the query as typed (Gmail's
 *  operators work) and a light metadata read of each thread; Slack's search.messages. Read only.
 *  {channel, connector, account, q} → {ok, hits: [{ext, subject, from, at, snippet, url, count?, unread?, starred?, inbox?}]} */
export async function searchMail(a, { fetcher = fetch, dir = CONFIG_DIR, clock = Date.now, sleep } = {}) {
  const c = a?.connector ? connectorsOf(dir)[a.connector] : null
  const kind = adapterOf(a ?? {}, c)
  const q = String(a?.q ?? '').trim().slice(0, 500)
  if (!kind) return { ok: false, unsupported: true }
  if (!q) return { ok: true, hits: [] }
  try {
    if (kind === 'gmail') {
      const token = await googleToken(c, fetcher, dir)
      // The same pacing as the sync (Gmail's quota per minute): one search spends at most SEARCH_UNITS, within 20 s.
      const pacer = gmailPacer({ clock, sleep, budget: SEARCH_UNITS + GMAIL_COST.profile, deadline: clock() + 20_000 })
      const get = (p, cost) => gmailCall(fetcher, token, pacer, p, cost)
      const me = String(a.account ?? '').toLowerCase()
      const l = await get(`/threads?maxResults=${SEARCH_MAX}&q=${encodeURIComponent(q)}`, GMAIL_COST.list)
      const ids = (l.threads ?? []).map(t => t.id).filter(Boolean).slice(0, SEARCH_MAX)
      const meta = '&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date'
      const hits = await inBatches(ids, 5, async id => {
        try {
          return gmailHit(await get(`/threads/${encodeURIComponent(id)}?format=metadata${meta}`, GMAIL_COST.thread), me)
        } catch (e) {
          if (e.status === 404 || e.limited) return null
          throw e
        }
      })
      return { ok: true, hits: hits.filter(Boolean) }
    }
    const token = slackToken(c)
    const r = await slackCall(fetcher, token, 'search.messages', { query: q, sort: 'timestamp', sort_dir: 'desc', count: SEARCH_MAX })
    const seen = new Map()
    for (const m of r.messages?.matches ?? []) {
      if (!m?.ts || !m.channel?.id) continue
      const h = slackHit(m)
      if (!seen.has(h.ext)) seen.set(h.ext, h)
    }
    return { ok: true, hits: [...seen.values()] }
  } catch (e) {
    return { ok: false, error: String(e.message ?? e).slice(0, 300) }
  }
}

/** One Gmail thread or Slack conversation read whole, also when it is not in the inbox (a search result the person
 *  opens): the Inbox's thread plus `inbox` / `unread` (Gmail: from its labels; Slack: neither). {channel, connector,
 *  account, ext} */
export async function fetchThread(a, { fetcher = fetch, dir = CONFIG_DIR } = {}) {
  const c = a?.connector ? connectorsOf(dir)[a.connector] : null
  const kind = adapterOf(a ?? {}, c)
  if (!kind) return { ok: false, unsupported: true }
  if (!a.ext) return { ok: false, error: 'no mail thread' }
  try {
    if (kind === 'slack') return await fetchSlack(a, c, fetcher)
    const token = await googleToken(c, fetcher, dir)
    const profile = await getJson(fetcher, `${GMAIL}/profile`, token)
    const me = String(profile.emailAddress ?? a.account ?? '').toLowerCase()
    const th = await getJson(fetcher, `${GMAIL}/threads/${encodeURIComponent(a.ext)}?format=full`, token)
    const t = gmailThread(th, me, { any: true })
    if (!t) return { ok: false, error: 'This mail thread is empty.' }
    const labels = new Set((th.messages ?? []).flatMap(m => m.labelIds ?? []))
    return { ok: true, thread: { ...t, inbox: labels.has('INBOX'), unread: labels.has('UNREAD') } }
  } catch (e) {
    return { ok: false, error: String(e.message ?? e).slice(0, 300) }
  }
}

export async function runSync(input, { fetcher = fetch, dir = CONFIG_DIR, now = Date.now(), clock = Date.now, sleep } = {}) {
  if (input?.list) return readable({ fetcher, dir })
  if (input?.send) return sendReply(input.send, { fetcher, dir })
  if (input?.compose) return composeMail(input.compose, { fetcher, dir })
  if (input?.mirror) return mirrorAction(input.mirror, { fetcher, dir })
  if (input?.mail) return readMail(input.mail, { fetcher, dir })
  if (input?.gmail) return gmailAction(input.gmail, { fetcher, dir })
  // The Slack thread view and the person's own Slack actions (kit/lib/slackview.mjs).
  if (input?.slack) return (await import('./slackview.mjs')).slackView(input.slack, { fetcher, dir })
  if (input?.search) return searchMail(input.search, { fetcher, dir, clock, sleep })
  if (input?.fetch) return fetchThread(input.fetch, { fetcher, dir })
  if (input?.agenda) return readAgenda(input.agenda, { fetcher, dir })
  const conns = connectorsOf(dir)
  const results = []
  // One deadline for the whole run, so several Gmail accounts together stay within the server's time for the kit.
  const deadline = clock() + RUN_MS
  for (const src of input?.sources ?? []) {
    const c = src.connector ? conns[src.connector] : null
    const kind = adapterOf(src, c)
    if (!kind) {
      // No adapter for this connector: not asked again until it changes. A missing connector is an error (it may come back).
      results.push(c ? { id: src.id, ok: false, unsupported: true, error: `no code adapter for ${src.channel} through ${c.recipe ?? src.connector}` } : { id: src.id, ok: false, error: `no connector ${src.connector ?? ''}: add it again under Connectors`.trim() })
      continue
    }
    try {
      const r = kind === 'gmail' ? await syncGmail(src, c, { fetcher, dir, now, clock, sleep, deadline }) : await syncSlack(src, c, { fetcher, now })
      results.push({ id: src.id, ok: true, ...r })
    } catch (e) {
      results.push({ id: src.id, ok: false, error: String(e.message ?? e).slice(0, 300) })
    }
  }
  return { results }
}

export async function inboxSyncCommand() {
  let text = ''
  for await (const chunk of process.stdin) text += chunk
  const input = text.trim() ? JSON.parse(text) : { sources: [] }
  console.log(JSON.stringify(await runSync(input)))
}
