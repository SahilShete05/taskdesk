// The Inbox's sync in code (lib/inboxsync.mjs): Gmail and Slack read with the person's own sign-ins, no agent. Pure
// parts with fixtures, then runSync end to end against a fake Gmail and a fake Slack. HOME / TASKDESK_KIT_HOME are temp.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckinbox-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, 'kit')
const dir = process.env.TASKDESK_KIT_HOME
fs.mkdirSync(path.join(dir, 'google'), { recursive: true })
const s = await import('../lib/inboxsync.mjs')

const enc = t => Buffer.from(t).toString('base64').replace(/\+/g, '-').replace(/\//g, '_')
const msg = (id, from, text, labels = ['INBOX'], extra = {}) => ({
  id,
  threadId: 't1',
  labelIds: labels,
  internalDate: String(1_700_000_000_000 + Number(id.replace(/\D/g, '') || 0) * 1000),
  payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: from }, { name: 'Subject', value: 'Pilot price' }, { name: 'To', value: 'me@example.com' }, ...(extra.headers ?? [])], body: { data: enc(text) } },
})

test('parseAddress and stripQuoted', () => {
  assert.deepEqual(s.parseAddress('"Jane Weber" <Jane@Example.com>'), { name: 'Jane Weber', email: 'jane@example.com' })
  assert.deepEqual(s.parseAddress('bob@example.com'), { name: 'bob@example.com', email: 'bob@example.com' })
  assert.deepEqual(s.parseAddress(String.raw`"Robert \"Bob\" Smith" <Bob@Example.com>`), { name: 'Robert "Bob" Smith', email: 'bob@example.com' })
  assert.equal(s.stripQuoted('Sounds good.\n\nOn Mon, 1 Dec 2026 at 10:00, Jane <j@example.com> wrote:\n> old'), 'Sounds good.')
  assert.equal(s.stripQuoted('Passt.\nAm 01.12.2026 um 10:00 schrieb Jane <j@example.com>:\nalt'), 'Passt.')
  assert.equal(s.stripQuoted('a\n> quoted\nb'), 'a\nb')
})

test('stripQuoted: a quote line that Gmail wrapped onto two lines goes with the quote', () => {
  assert.equal(s.stripQuoted('Thanks, that works for me.\n\nOn Tue, Nov 18, 2026 at 10:15 AM Jane Weber <jane.weber@example.com>\nwrote:\n\n> Does Thursday work?'), 'Thanks, that works for me.')
  assert.equal(s.stripQuoted('Passt.\n\nAm Di., 18. Nov. 2026 um 10:15 Uhr schrieb Jane Weber <\njane.weber@example.com>:\n\n> Geht Donnerstag?'), 'Passt.')
  assert.equal(s.stripQuoted('On second thought, the draft\nI wrote: needs a day more.'), 'On second thought, the draft\nI wrote: needs a day more.')
  // The next line is a quoted one, so it is not the end of a wrapped attribution
  assert.equal(s.stripQuoted('On Monday I emailed jane@example.com\n> wrote:\nPlease keep this.'), 'On Monday I emailed jane@example.com\nPlease keep this.')
})

test('stripQuoted: a quote header in another language goes by its shape, the person\'s own words stay (#3060)', () => {
  for (const head of [
    'Le lun. 14 déc. 2026 à 10:15, Jane Weber <jane.weber@example.com> a\nécrit :',
    'El lun, 14 dic 2026 a las 10:15, Jane Weber (<jane@example.com>) escribió:',
  ]) assert.equal(s.stripQuoted(`Parfait.\n\n${head}\n> Jeudi ?\nOui.\n> À 10 h ?`), 'Parfait.\n\nOui.', head)
  // No date beside the address, or no quote below: the person's own line
  assert.equal(s.stripQuoted('On se voit à 10 h.\nDemande à Ada <ada@example.com> :\n> Quel jour ?'), 'On se voit à 10 h.\nDemande à Ada <ada@example.com> :')
  assert.equal(s.stripQuoted('Le 14, écris à Ada <ada@example.com> :\nelle a le devis.'), 'Le 14, écris à Ada <ada@example.com> :\nelle a le devis.')
})

test('stripQuoted: Outlook\'s header block goes by its shape in any language, with everything below it', () => {
  for (const [from, sent, date, to, subject] of [
    ['De :', 'Envoyé :', 'lundi 14 décembre 2026 10:15', 'À :', 'Objet :'],
    ['De:', 'Enviado el:', 'lunes, 14 de diciembre de 2026 10:15', 'Para:', 'Asunto:'],
    ['Lähettäjä:', 'Lähetetty:', 'maanantai 14. joulukuuta 2026 10.15', 'Vastaanottaja:', 'Aihe:'],
    ['差出人:', '送信日時:', '2026年12月14日 10:15', '宛先:', '件名:'],
    ['From:', 'Sent:', 'Monday, December 14, 2026 10:15 AM', 'To:', 'Subject:'],
  ]) {
    const block = [`${from} Jane Weber <jane@example.com>`, `${sent} ${date}`, `${to} Max <max@example.com>; Ada <ada@example.com>`, `${subject} Pilot`]
    // Right below the reply, below Outlook's own line, and with the empty lines that a mail in HTML only can have
    assert.equal(s.stripQuoted(`Merci.\n\n${block.join('\n')}\n\nOld mail`), 'Merci.', from)
    assert.equal(s.stripQuoted(`Merci.\n\n________________________________\n${block.join('\n')}\n\nOld mail`), 'Merci.', from)
    assert.equal(s.stripQuoted(`Merci.\n\n${block.join('\n\n')}\n\nOld mail`), 'Merci.', from)
  }
  // A long list of recipients goes on below "To", and Cc comes before the subject
  assert.equal(s.stripQuoted('Ok.\nDe : Jane <jane@example.com>\nEnvoyé : lundi 14 décembre 2026 10:15\nÀ : Max <max@example.com>;\nAda <ada@example.com>\nCc : Bob <bob@example.com>\nObjet : Pilot\n\nOld mail'), 'Ok.')
})

test('stripQuoted: lines with labels that the person typed are not Outlook\'s header', () => {
  for (const own of [
    'Contact : Ada <ada@example.com>\nDate : 14 décembre 2026 10:15\nLieu : Bruxelles\nSujet : le devis', // a place, no recipient
    'Contact : Ada <ada@example.com>\nAdjoint : Max <max@example.com>\nDate : 14 décembre 2026 10:15\nSujet : le devis', // another order
    'De : Ada <ada@example.com>\nDate : 14.12.2026\nPour : Max <max@example.com>\nSujet : le devis', // a day without a time
    'De : Ada <ada@example.com>\nDate : 14 décembre 2026 10:15\nPour : Max <max@example.com>\nÀ demain !', // no fourth field
    'Écris à Ada <ada@example.com>\nRendez-vous : 14 décembre 2026 10:15\nCopie : Max <max@example.com>\nSujet : le devis', // a sentence
  ]) assert.equal(s.stripQuoted(`Bonjour,\n${own}\nMerci`), `Bonjour,\n${own}\nMerci`)
  // A line of underscores that is not above such a header stays
  assert.equal(s.stripQuoted('Un\n________________\nDeux'), 'Un\n________________\nDeux')
})

test('isAutoAddress: the no_reply underscore form is automatic (#2307)', () => {
  assert.equal(s.isAutoAddress('no_reply@example.com'), true)
})

test('bodyOf: text/plain first, html as text', () => {
  assert.equal(s.bodyOf({ mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/html', body: { data: enc('<p>Hi</p>') } }, { mimeType: 'text/plain', body: { data: enc('Hi plain') } }] }), 'Hi plain')
  assert.equal(s.bodyOf({ mimeType: 'text/html', body: { data: enc('<p>Hi &amp; bye</p><br>x') } }).trim(), 'Hi & bye\n\nx')
  // A .txt attachment is not the message: the html body wins over it.
  const mixed = { mimeType: 'multipart/mixed', parts: [{ mimeType: 'text/html', body: { data: enc('<p>Real</p>') } }, { mimeType: 'text/plain', filename: 'notes.txt', body: { data: enc('attached') } }] }
  assert.equal(s.bodyOf(mixed).trim(), 'Real')
})

test('bodyOf and mailParts: an iPhone mail with photos between its paragraphs reads whole', () => {
  // iPhone Mail sends text, photo, text, photo, text: the question after the photos is the point of the mail.
  const text = (t) => ({ mimeType: 'text/plain', body: { data: enc(t) } })
  const photo = (n) => ({ mimeType: 'image/jpeg', filename: n, headers: [{ name: 'Content-Disposition', value: `inline; filename=${n}` }], body: { attachmentId: n, size: 200000 } })
  const iphone = { mimeType: 'multipart/mixed', parts: [text('Here are the two tiles:\n\n'), photo('IMG_1.jpeg'), text('\n\n'), photo('IMG_2.jpeg'), text('\n\nWhich one do you prefer?\n\nSent from my iPhone')] }
  assert.equal(s.bodyOf(iphone), 'Here are the two tiles:\n\nWhich one do you prefer?\n\nSent from my iPhone')
  assert.match(s.mailParts(iphone).text, /tiles:[\s\S]*Which one do you prefer\?/)
  assert.equal(s.mailParts(iphone).files.length, 2)
  // Apple Mail on the Mac: the HTML around a PDF is two HTML parts; the second one's body joins the first one's.
  const html = (t) => ({ mimeType: 'text/html', body: { data: enc(`<html><head></head><body>${t}</body></html>`) } })
  const pdf = { mimeType: 'application/pdf', filename: 'Offer.pdf', body: { attachmentId: 'P', size: 52000 } }
  const apple = { mimeType: 'multipart/alternative', parts: [text('Hi Tom, the offer: Can you sign page 3?'), { mimeType: 'multipart/mixed', parts: [html('<div>Hi Tom, the offer:</div>'), pdf, html('<div>Can you sign page 3?</div>')] }] }
  assert.equal(s.mailParts(apple).html, '<html><head></head><body><div>Hi Tom, the offer:</div><div>Can you sign page 3?</div></body></html>')
  // A forwarded mail attached after the text is not part of the text.
  const fwd = { mimeType: 'multipart/mixed', parts: [text('See below.'), { mimeType: 'message/rfc822', parts: [text('Old mail')] }] }
  assert.equal(s.bodyOf(fwd), 'See below.')
})

test('bodyOf: a text part reads in the charset its Content-Type names', () => {
  // Gmail gives each part's own bytes: a mail from Outlook in Windows-1252, or in Shift_JIS or KOI8-R, is not UTF-8.
  const part = (type, contentType, bytes) => ({ mimeType: type, headers: contentType ? [{ name: 'Content-Type', value: contentType }] : [], body: { data: Buffer.from(bytes).toString('base64url') } })
  assert.equal(s.bodyOf(part('text/plain', 'text/plain; charset="iso-8859-1"', Buffer.from('Viele Grüße aus Köln', 'latin1'))), 'Viele Grüße aus Köln')
  // A charset the runtime does not know: UTF-8, as before.
  assert.equal(s.bodyOf(part('text/plain', 'text/plain; charset=x-unknown', Buffer.from('Grüße'))), 'Grüße')
})

test('decodeWords: RFC 2047 encoded-words in header values read as text', () => {
  assert.equal(s.decodeWords('=?UTF-8?Q?J=C3=BCrgen_M=C3=BCller?= <j@example.com>'), 'Jürgen Müller <j@example.com>')
  assert.equal(s.decodeWords('=?UTF-8?B?5bCP5p6X?= <x@example.com>'), '小林 <x@example.com>')
  assert.equal(s.decodeWords('=?ISO-8859-1?Q?Gr=FC=DFe_aus_K=F6ln?='), 'Grüße aus Köln')
  // Whitespace between two encoded-words belongs to the encoding, not the text.
  assert.equal(s.decodeWords('=?UTF-8?Q?J=C3=BCrgen?= =?UTF-8?Q?_M=C3=BCller?='), 'Jürgen Müller')
  assert.equal(s.decodeWords('=?windows-1252?Q?Andr=E9?='), 'André')
  assert.equal(s.decodeWords('=?Shift_JIS?B?k/qWew==?='), '日本')
  // A letter split across two adjacent words in the same charset reads whole, not as two replacement marks.
  assert.equal(s.decodeWords('=?UTF-8?B?R3LD?= =?UTF-8?B?vMOfZSBhdXMgS8O2bG4=?='), 'Grüße aus Köln')
  assert.equal(s.decodeWords('=?UTF-8?Q?Gr=C3?= =?UTF-8?Q?=BC=C3=9Fe?='), 'Grüße')
  // Words in two charsets next to each other still read each in its own.
  assert.equal(s.decodeWords('=?ISO-8859-1?Q?Andr=E9?= =?UTF-8?Q?_M=C3=BCller?='), 'André Müller')
  // A malformed word between two good ones stays as it came, with the spaces around it.
  assert.equal(s.decodeWords('=?UTF-8?Q?a?= =?UTF-8?X?b?= =?UTF-8?Q?c?='), 'a =?UTF-8?X?b?= c')
  // Plain text, a charset we do not read and a malformed word stay as they came.
  assert.equal(s.decodeWords('Jane <j@example.com>'), 'Jane <j@example.com>')
  assert.equal(s.decodeWords('=?x-unknown?Q?x?='), '=?x-unknown?Q?x?=')
  assert.equal(s.decodeWords('=?UTF-8?X?not-a-word?='), '=?UTF-8?X?not-a-word?=')
})

test('gmailThread: encoded-word senders and subjects read as text', () => {
  const th = {
    id: 't7',
    messages: [
      {
        id: 'm7',
        threadId: 't7',
        labelIds: ['INBOX'],
        internalDate: '1700000000000',
        payload: {
          mimeType: 'text/plain',
          headers: [
            { name: 'From', value: '=?UTF-8?Q?J=C3=BCrgen_M=C3=BCller?= <j@example.com>' },
            { name: 'Subject', value: '=?UTF-8?Q?Gr=C3=BC=C3=9Fe_aus_K=C3=B6ln?=' },
            { name: 'To', value: 'me@example.com' },
          ],
          body: { data: enc('hi') },
        },
      },
    ],
  }
  const t = s.gmailThread(th, 'me@example.com')
  assert.equal(t.subject, 'Grüße aus Köln')
  assert.deepEqual(t.people, ['Jürgen Müller'])
  assert.equal(t.messages[0].from, 'Jürgen Müller')
  assert.equal(t.messages[0].addr, 'j@example.com')
})

test('decodeEntities: lone surrogate references stay as they are', () => {
  assert.equal(s.decodeEntities('&#xD800;'), '&#xD800;')
  assert.equal(s.decodeEntities('&#55296;'), '&#55296;')
})

test('decodeEntities: a capital letter stays capital, an all-caps name still reads', () => {
  assert.equal(s.decodeEntities('&Eacute;cole, &Egrave;re, &Agrave; bient&ocirc;t'), 'École, Ère, À bient&ocirc;t')
  assert.equal(s.decodeEntities('&eacute;t&eacute;'), 'été')
  assert.equal(s.decodeEntities('&AMP; &LT;b&GT;'), '& <b>')
  assert.equal(s.decodeEntities('&EUml;'), '&EUml;', 'a mixed-case name it does not know stays as it is')
})

test('tidyText: a ZWJ/ZWNJ between characters is text, at the edges it is filler (#2315)', () => {
  assert.equal(s.tidyText(s.decodeEntities('👨&zwj;👩 family')), '👨\u200d👩 family')
  assert.equal(s.tidyText('\u200ca\u200d'), 'a')
  // A plain part of only invisible padding is no text at all: the HTML part is the readable one.
  assert.equal(s.tidyText('\u200b\u200d\u200c\u200b'), '')
  assert.equal(s.bodyOf({ mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/plain', body: { data: enc('\u200b\u200d\u200c\u200b') } }, { mimeType: 'text/html', body: { data: enc('<p>Meeting moved to Friday</p>') } }] }), 'Meeting moved to Friday')
})
test('gmailThread: the whole thread, own mail marked, the whole Gmail inbox mirrored (promotions as automatic mail), automatic mail flagged', () => {
  const th = { id: 't1', messages: [msg('m1', 'Jane <jane@example.com>', 'Can we talk price?'), msg('m2', 'Me <me@example.com>', 'Sure', ['SENT']), msg('m3', 'Jane <jane@example.com>', 'Great, Friday?')] }
  const t = s.gmailThread(th, 'me@example.com')
  assert.equal(t.ext, 't1')
  assert.equal(t.subject, 'Pilot price')
  assert.deepEqual(t.people, ['Jane'])
  assert.deepEqual(t.messages.map(m => [m.id, m.fromMe]), [['m1', false], ['m2', true], ['m3', false]])
  assert.equal(t.auto, false)
  assert.match(t.url, /#all\/t1$/)
  assert.equal(s.gmailThread({ id: 't2', messages: [msg('m1', 'Shop <deals@example.com>', 'Sale', ['INBOX', 'CATEGORY_PROMOTIONS'])] }, 'me@example.com').auto, true, 'Promotions: automatic mail')
  assert.equal(s.gmailThread({ id: 't3', messages: [msg('m1', 'Jane <jane@example.com>', 'x', ['UNREAD'])] }, 'me@example.com'), null, 'not in the inbox (archived)')
  const own = s.gmailThread({ id: 't4', messages: [msg('m1', 'Me <me@example.com>', 'x', ['INBOX', 'SENT'])] }, 'me@example.com')
  assert.deepEqual([own.mine, own.auto], [true, false], 'only own mail: it waits on the others')
  assert.equal(s.gmailThread({ id: 't5', messages: [msg('m1', 'GitHub <notifications@github.com>', 'x')] }, 'me@example.com').auto, true)
  assert.equal(s.gmailThread({ id: 't6', messages: [msg('m1', 'News <news@example.com>', 'x', ['INBOX', 'CATEGORY_UPDATES'])] }, 'me@example.com').auto, true)
})

test('slackText, slackHits, slackConversations', () => {
  assert.equal(s.slackPlain('Plan *Friday* _x_ snake_case ~old~ 2*3*4'), 'Plan Friday x snake_case old 2*3*4')
  assert.equal(s.slackText('hi <@U2> see <https://example.com|this> in <#C1|general> &amp; more', { U2: 'Tim' }), 'hi @Tim see this (https://example.com) in #general & more')
  assert.equal(s.slackText('write to <mailto:jane@example.com|jane@example.com> or <mailto:ops@example.com>'), 'write to jane@example.com or ops@example.com')
  { const t = Date.now(); s.slackText('<@A|'.repeat(30_000) + '<https:x'.repeat(30_000)); assert.ok(Date.now() - t < 500, 'slackText stays linear without a closing >') }
  const im = { id: 'D1', is_im: true }
  const ch = { id: 'C1', name: 'eng' }
  const matches = [
    { ts: '10.1', user: 'U1', channel: im, text: 'hey', permalink: 'https://x.slack.com/archives/D1/p101' },
    { ts: '11.1', user: 'ME', channel: im, text: 'mine' },
    { ts: '12.1', user: 'U1', channel: ch, text: 'no mention' },
    { ts: '13.1', user: 'U1', channel: ch, text: 'ping <@ME>', permalink: 'https://x.slack.com/archives/C1/p131?thread_ts=12.5&cid=C1' },
    { ts: '14.1', user: 'U3', channel: ch, text: '<@ME> top level', permalink: 'https://x.slack.com/archives/C1/p141' },
    { ts: '5.1', user: 'U1', channel: im, text: 'old' },
  ]
  const hits = s.slackHits(matches, 'ME', '9.0')
  assert.deepEqual(hits.map(h => h.ts), ['10.1', '13.1', '14.1'])
  // The person's own replies count only in a conversation the Inbox already has (written in Slack itself).
  const mine = [
    { ts: '15.1', user: 'ME', channel: ch, text: 'done', permalink: 'https://x.slack.com/archives/C1/p151?thread_ts=12.5&cid=C1' },
    { ts: '16.1', user: 'ME', channel: ch, text: 'elsewhere', permalink: 'https://x.slack.com/archives/C1/p161?thread_ts=99.5&cid=C1' },
    { ts: '17.1', user: 'ME', channel: im, text: 'dm reply', permalink: 'https://x.slack.com/archives/D1/p171' },
  ]
  assert.deepEqual(s.slackHits(mine, 'ME', '9.0').map(h => h.ts), [])
  assert.deepEqual(s.slackHits(mine, 'ME', '9.0', new Set(['C1:12.5', 'D1'])).map(h => h.ts), ['15.1', '17.1'])
  // An own reply in a DM's sub-thread counts when the DM itself is known.
  const sub = [{ ts: '18.1', user: 'ME', channel: im, text: 'in thread', permalink: 'https://x.slack.com/archives/D1/p181?thread_ts=10.1&cid=D1' }]
  assert.deepEqual(s.slackHits(sub, 'ME', '9.0', new Set(['D1'])).map(h => h.ts), ['18.1'])
  const convs = s.slackConversations(hits)
  assert.deepEqual(convs.map(c => [c.ext, c.thread]), [['D1', null], ['C1:12.5', '12.5'], ['C1:14.1', '14.1']])
  const t = s.slackThread(convs[1], [{ ts: '12.5', user: 'U1', text: 'root' }, { ts: '13.1', user: 'U1', text: 'ping <@ME>' }, { ts: '13.9', user: 'ME', text: 'on it' }], 'ME', { U1: 'Jane', ME: 'Tim' })
  assert.equal(t.subject, '#eng: root')
  assert.deepEqual(t.messages.map(m => [m.id, m.from, m.fromMe, m.reply ?? null]), [['12.5', 'Jane', false, null], ['13.1', 'Jane', false, '12.5'], ['13.9', 'Tim', true, '12.5']])
  assert.equal(t.messages[1].text, 'ping @Tim')
  assert.equal(t.messages[0].at, 12500)
})

test('adapterOf: Gmail through a Google connector, Slack through a Slack connector, nothing else', () => {
  assert.equal(s.adapterOf({ channel: 'email' }, { recipe: 'google' }), 'gmail')
  assert.equal(s.adapterOf({ channel: 'slack' }, { recipe: 'slack' }), 'slack')
  assert.equal(s.adapterOf({ channel: 'email' }, { recipe: 'ms365' }), null)
  assert.equal(s.adapterOf({ channel: 'telegram' }, null), null)
})

/** A fake Gmail + Slack; records the paths it was asked for. */
function fakeApis() {
  const asked = []
  const th1 = { id: 't1', messages: [msg('m1', 'Jane <jane@example.com>', 'Can we talk price?')] }
  const fetcher = async (url, init = {}) => {
    const u = new URL(url)
    asked.push(u.pathname + u.search)
    const ok = j => new Response(JSON.stringify(j), { status: 200 })
    if (u.hostname === 'oauth2.googleapis.com') {
      assert.match(String(init.body), /grant_type=refresh_token/)
      return ok({ access_token: 'ya29.fresh', expires_in: 3600 })
    }
    if (u.hostname === 'gmail.googleapis.com') {
      assert.equal(init.headers.Authorization, 'Bearer ya29.fresh')
      if (u.pathname.endsWith('/profile')) return ok({ emailAddress: 'me@example.com', historyId: '500' })
      if (u.pathname.endsWith('/history')) {
        const from = u.searchParams.get('startHistoryId')
        if (from === 'old') return new Response('{}', { status: 404 })
        // 'burst': more history than one run reads (a page token every time).
        return ok({ historyId: '510', history: [{ messagesAdded: [{ message: { id: 'm1', threadId: 't1' } }] }], ...(from === 'burst' ? { nextPageToken: 'p' } : {}) })
      }
      if (u.pathname.endsWith('/threads')) return ok({ threads: [{ id: 't1' }] })
      if (u.pathname.endsWith('/threads/t1')) return ok(th1)
    }
    if (u.hostname === 'slack.com') {
      assert.equal(init.headers.Authorization, 'Bearer xoxp-test')
      const m = u.pathname.slice('/api/'.length)
      if (m === 'auth.test') return ok({ ok: true, user_id: 'ME', team_id: 'T1', url: 'https://x.slack.com/' })
      if (m === 'search.messages') return ok({ ok: true, messages: { matches: [{ ts: '1796690000.1', user: 'U1', channel: { id: 'D1', is_im: true }, text: 'hey <@ME>', permalink: 'https://x.slack.com/archives/D1/p1' }], paging: { pages: 1 } } })
      if (m === 'conversations.history') return ok({ ok: true, messages: [{ ts: '1796690000.1', user: 'U1', text: 'hey <@ME>', reply_count: 1 }] })
      // The DM message's sub-thread: the person answered there.
      if (m === 'conversations.replies') return ok({ ok: true, messages: [{ ts: '1796690000.1', user: 'U1', text: 'hey <@ME>' }, { ts: '1796690050.1', user: 'ME', text: 'answered in the thread', thread_ts: '1796690000.1' }] })
      if (m === 'users.info') return ok({ ok: true, user: { real_name: u.searchParams.get('user') === 'U1' ? 'Jane Weber' : 'Tim' } })
    }
    return new Response('{}', { status: 404 })
  }
  return { fetcher, asked }
}

test('runSync: the person\'s own answer written in Gmail itself (SENT, not INBOX) brings its conversation in', async () => {
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: { 'google-work': { recipe: 'google', type: 'stdio', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } } } }))
  fs.mkdirSync(path.join(dir, 'google'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'google', 'me@example.com.json'), JSON.stringify({ token: 'ya29.ok', expiry: '2999-01-01T00:00:00Z', refresh_token: 'r', client_id: 'c', token_uri: 'https://oauth2.googleapis.com/token' }))
  // t1: Jane asked (INBOX), the person answered in Gmail (SENT only). t2: a new mail the person sent, not in the inbox.
  const t1 = { id: 't1', messages: [msg('m1', 'Jane <jane@example.com>', 'Can we talk price?'), msg('m2', 'Me <me@example.com>', 'Sure, Friday', ['SENT'])] }
  const t2 = { id: 't2', messages: [msg('m3', 'Me <me@example.com>', 'Lunch?', ['SENT'])] }
  const labels = []
  const fetcher = async url => {
    const u = new URL(url)
    const ok = j => new Response(JSON.stringify(j), { status: 200 })
    if (u.pathname.endsWith('/profile')) return ok({ emailAddress: 'me@example.com', historyId: '600' })
    if (u.pathname.endsWith('/history')) {
      const label = u.searchParams.get('labelId')
      labels.push(label)
      return ok({ historyId: '600', history: label === 'SENT' ? [{ messagesAdded: [{ message: { id: 'm2', threadId: 't1' } }, { message: { id: 'm3', threadId: 't2' } }] }] : [] })
    }
    if (u.pathname.endsWith('/threads/t1')) return ok(t1)
    if (u.pathname.endsWith('/threads/t2')) return ok(t2)
    if (u.pathname.endsWith('/threads')) return ok({ threads: [{ id: 't1' }] }) // the inbox mirror
    return new Response('{}', { status: 404 })
  }
  const r = (await s.runSync({ sources: [{ id: 'g', channel: 'email', connector: 'google-work', account: 'me@example.com', cursor: '590' }] }, { fetcher, dir, now: 1796690100_000 })).results[0]
  assert.equal(r.error, undefined, r.error)
  assert.deepEqual(labels, ['INBOX', 'SENT'])
  assert.deepEqual([r.ok, r.catchup, r.cursor], [true, undefined, '600'])
  assert.deepEqual(r.threads.map(t => t.ext), ['t1'], 'only the conversation in the inbox')
  assert.deepEqual(r.threads[0].messages.map(m => [m.id, m.fromMe]), [['m1', false], ['m2', true]], 'the answer is there: answeredToDone can close it')
})

test('runSync: Gmail and Slack end to end, cursors, an old cursor, an unsupported channel', async () => {
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: {
    'google-work': { recipe: 'google', type: 'stdio', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } },
    'slack-acme': { recipe: 'slack', type: 'stdio', env: { SLACK_MCP_XOXP_TOKEN: 'xoxp-test' } },
    'ms': { recipe: 'ms365', type: 'stdio', env: {} },
  } }))
  fs.writeFileSync(path.join(dir, 'google', 'me@example.com.json'), JSON.stringify({ token: 'ya29.old', expiry: '2000-01-01T00:00:00Z', refresh_token: 'r', client_id: 'c', client_secret: 'x', token_uri: 'https://oauth2.googleapis.com/token' }))
  const { fetcher, asked } = fakeApis()
  const sources = [
    { id: 'g', channel: 'email', connector: 'google-work', account: 'me@example.com' },
    { id: 's', channel: 'slack', connector: 'slack-acme', account: 'Acme' },
    { id: 'o', channel: 'email', connector: 'ms', account: 'me@example.org' },
  ]
  const now = 1796690100_000
  const { results } = await s.runSync({ sources }, { fetcher, dir, now })
  const [g, sl, o] = results
  assert.equal(g.ok, true)
  assert.equal(g.cursor, '500', 'first run: the profile history id')
  assert.equal(g.catchup, true, 'first run: history, no sessions')
  assert.deepEqual(g.threads.map(t => t.ext), ['t1'])
  assert.ok(asked.some(a => a.includes('/threads?') && decodeURIComponent(a).includes('newer_than:3d')))
  assert.equal(sl.ok, true)
  assert.equal(sl.cursor, '1796690000.1')
  assert.equal(sl.catchup, true)
  assert.deepEqual(sl.threads.map(t => [t.ext, t.subject, t.people]), [['D1', 'Jane Weber (DM)', ['Jane Weber']]])
  assert.equal(sl.threads[0].messages[0].text, 'hey @Tim')
  // A DM reads its newest messages' sub-threads: the answer shows under its message, the newest is the person's own.
  assert.deepEqual(sl.threads[0].messages.map(m => [m.id, m.fromMe, m.reply ?? null]), [['1796690000.1', false, null], ['1796690050.1', true, '1796690000.1']])
  assert.deepEqual([o.ok, o.unsupported], [false, true])
  // Next run: Gmail goes by history from its cursor; the access token comes from the cache (no second refresh).
  asked.length = 0
  const r2 = (await s.runSync({ sources: [{ ...sources[0], cursor: '490' }] }, { fetcher, dir, now })).results[0]
  assert.deepEqual([r2.cursor, r2.catchup, r2.threads.length], ['500', undefined, 1], 'the history id from before the read')
  assert.ok(asked.some(a => a.startsWith('/gmail/v1/users/me/history?startHistoryId=490')))
  // More history than one run reads: a catch-up of the recent inbox, never a cursor past unread mail.
  const rb = (await s.runSync({ sources: [{ ...sources[0], cursor: 'burst' }] }, { fetcher, dir, now })).results[0]
  assert.deepEqual([rb.ok, rb.catchup, rb.cursor], [true, true, '500'])
  // Slack's next run looks 5 minutes back (its search index lags) and is not a catch-up.
  asked.length = 0
  const s2 = (await s.runSync({ sources: [{ ...sources[1], cursor: '1796690100.0' }] }, { fetcher, dir, now })).results[0]
  assert.deepEqual([s2.ok, s2.catchup, s2.cursor, s2.threads.length], [true, undefined, '1796690100.0', 1])
  assert.ok(!asked.some(a => a.startsWith('/token')), 'cached access token')
  // A cursor Gmail no longer knows: the recent inbox again, no error.
  const r3 = (await s.runSync({ sources: [{ ...sources[0], cursor: 'old' }] }, { fetcher, dir, now })).results[0]
  assert.deepEqual([r3.ok, r3.threads.length, r3.catchup], [true, 1, true])
  // Signed out (no token file): a clear error for that source only.
  fs.rmSync(path.join(dir, 'google', 'me@example.com.json'))
  const r4 = (await s.runSync({ sources: [sources[0]] }, { fetcher, dir, now })).results[0]
  assert.equal(r4.ok, false)
  assert.match(r4.error, /sign in/)
})

test('readable: Google accounts and Slack workspaces to add with one click', async () => {
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: {
    'google-work': { recipe: 'google', type: 'stdio', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } },
    'slack-acme': { recipe: 'slack', type: 'stdio', env: { SLACK_MCP_XOXP_TOKEN: 'xoxp-test' } },
    'linear': { recipe: 'linear', type: 'http', url: 'https://example.com/mcp' },
  } }))
  const fetcher = async () => new Response(JSON.stringify({ ok: true, team: 'Acme Inc' }), { status: 200 })
  const { connectors } = await s.runSync({ list: true }, { fetcher, dir })
  assert.deepEqual(connectors, [
    { connector: 'google-work', channel: 'email', account: 'me@example.com', label: 'me@example.com' },
    { connector: 'slack-acme', channel: 'slack', account: 'Acme Inc', label: 'Slack Acme Inc' },
  ])
})

test('slackThread: a thread only apps wrote in is automatic (FYI), one with a person is not', async () => {
  const { slackThread } = await import('../lib/inboxsync.mjs')
  const cv = { ext: 'D1', channel: { id: 'D1', is_im: true } }
  const names = { U1: 'Ann', B1: 'Linear', 'bot:B1': '1' }
  assert.equal(slackThread(cv, [{ ts: '1.0', user: 'B1', text: 'Issue moved' }], 'ME', names).auto, true)
  assert.equal(slackThread(cv, [{ ts: '1.0', bot_id: 'X', text: 'CI failed' }, { ts: '2.0', user: 'ME', text: 'ok' }], 'ME', names).auto, true)
  assert.equal(slackThread(cv, [{ ts: '1.0', user: 'U1', text: 'hi' }], 'ME', names).auto, undefined)
})

test('gmailReply: reply all to the newest message from someone else, never to me, same thread headers, exact text', () => {
  const h = (n, v) => ({ name: n, value: v })
  const th = { messages: [
    { id: 'a', labelIds: ['INBOX'], payload: { headers: [h('From', 'Jane <jane@example.com>'), h('To', 'me@example.com, "Doe, Max" <max@example.com>'), h('Cc', 'team@example.com'), h('Subject', 'Pilot price'), h('Message-ID', '<a@mail>')] } },
    { id: 'b', labelIds: ['SENT'], payload: { headers: [h('From', 'Me <me@example.com>'), h('To', 'jane@example.com'), h('Subject', 'Re: Pilot price'), h('Message-ID', '<b@mail>'), h('References', '<a@mail>')] } },
  ] }
  const r = s.gmailReply(th, 'me@example.com', 'Passt, 20 % sind ok.\nGrüße')
  assert.deepEqual(r.to, ['Jane <jane@example.com>'])
  assert.deepEqual(r.cc, ['"Doe, Max" <max@example.com>', 'team@example.com'])
  const mime = Buffer.from(r.raw, 'base64url').toString('utf8')
  assert.match(mime, /^Subject: Re: Pilot price$/m)
  assert.match(mime, /^In-Reply-To: <a@mail>$/m)
  assert.match(mime, /^References: <a@mail>$/m)
  const body = mime.split('\r\n\r\n')[1]
  assert.equal(Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8'), 'Passt, 20 % sind ok.\r\nGrüße')
  // A recipient the draft names replaces To, no Cc; a header with a line break cannot add a header.
  const own = s.gmailReply(th, 'me@example.com', 'x', 'Boss <boss@example.com>\r\nBcc: evil@example.com')
  assert.deepEqual(own.cc, [])
  assert.doesNotMatch(Buffer.from(own.raw, 'base64url').toString('utf8'), /^Bcc:/m)
  assert.match(Buffer.from(s.gmailReply({ messages: [{ id: 'u', labelIds: ['INBOX'], payload: { headers: [h('From', 'a@example.com'), h('Subject', 'Grüße aus Köln')] } }] }, 'me@example.com', 'x').raw, 'base64url').toString('utf8'), /^Subject: =\?UTF-8\?B\?/m)
})

test('gmailReply: an encoded name with a comma stays one recipient', () => {
  const h = (n, v) => ({ name: n, value: v })
  const enc = '=?UTF-8?Q?M=C3=BCller=2C_Anna?= <anna@example.com>'
  const th = { messages: [{ id: 'a', labelIds: ['INBOX'], payload: { headers: [h('From', enc), h('To', 'me@example.com'), h('Cc', `${enc}, bob@example.com`), h('Subject', 'Hi')] } }] }
  const r = s.gmailReply(th, 'me@example.com', 'x')
  assert.deepEqual(r.to, ['Müller, Anna <anna@example.com>'])
  assert.deepEqual(r.cc, ['bob@example.com'])
  assert.match(Buffer.from(r.raw, 'base64url').toString('utf8'), /^To: =\?UTF-8\?Q\?M=C3=BCller=2C_Anna\?= <anna@example\.com>$/m)
})

test('gmailReply modes: Reply only to the sender, Forward with its block, typed Cc, a picked message', () => {
  const h = (n, v) => ({ name: n, value: v })
  const b = t => Buffer.from(t, 'utf8').toString('base64url')
  const th = { messages: [
    { id: 'a', labelIds: ['INBOX'], payload: { mimeType: 'text/plain', body: { data: b('Erste Mail') }, headers: [h('From', 'Jane <jane@example.com>'), h('To', 'me@example.com, max@example.com'), h('Subject', 'Pilot'), h('Date', 'Mon, 1 Dec 2026 10:00:00 +0100'), h('Message-ID', '<a@mail>')] } },
    { id: 'c', labelIds: ['INBOX'], payload: { mimeType: 'text/plain', body: { data: b('Zweite') }, headers: [h('From', 'Max <max@example.com>'), h('To', 'me@example.com'), h('Cc', 'jane@example.com'), h('Subject', 'Re: Pilot'), h('Message-ID', '<c@mail>')] } },
  ] }
  const dec = r => Buffer.from(r.raw, 'base64url').toString('utf8')
  const body = r => Buffer.from(dec(r).split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString('utf8')
  const one = s.gmailReply(th, 'me@example.com', 'ok', undefined, { mode: 'reply' })
  assert.deepEqual([one.to, one.cc], [['Max <max@example.com>'], []])
  const picked = s.gmailReply(th, 'me@example.com', 'ok', undefined, { mode: 'all', msg: 'a' })
  assert.deepEqual([picked.to, picked.cc], [['Jane <jane@example.com>'], ['max@example.com']])
  assert.match(dec(picked), /^In-Reply-To: <a@mail>$/m)
  const typed = s.gmailReply(th, 'me@example.com', 'ok', 'boss@example.com', { cc: 'x@example.com, me@example.com' })
  assert.deepEqual([typed.to, typed.cc], [['boss@example.com'], ['x@example.com']])
  assert.throws(() => s.gmailReply(th, 'me@example.com', 'fyi', undefined, { mode: 'forward' }), /forward it to/)
  const fwd = s.gmailReply(th, 'me@example.com', 'FYI', 'boss@example.com', { mode: 'forward', msg: 'a' })
  assert.match(dec(fwd), /^Subject: Fwd: Pilot$/m)
  assert.deepEqual(fwd.cc, [])
  assert.match(body(fwd), /^FYI\r\n\r\n---------- Forwarded message ---------\r\nFrom: Jane <jane@example.com>\r\nDate: Mon, 1 Dec 2026/)
  assert.match(body(fwd), /Erste Mail$/)
})

test('mailParts: HTML, plain text, attachments and inline images apart', () => {
  const b = t => Buffer.from(t, 'utf8').toString('base64url')
  const p = s.mailParts({ mimeType: 'multipart/mixed', parts: [
    { mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/plain', body: { data: b('hi') } }, { mimeType: 'text/html', body: { data: b('<p>hi<img src="cid:logo"></p>') } }] },
    { mimeType: 'image/png', filename: 'logo.png', headers: [{ name: 'Content-ID', value: '<logo>' }, { name: 'Content-Disposition', value: 'inline' }], body: { attachmentId: 'A1', size: 900 } },
    { mimeType: 'application/pdf', filename: 'Vertrag.pdf', headers: [{ name: 'Content-Disposition', value: 'attachment' }], body: { attachmentId: 'A2', size: 52000 } },
  ] })
  assert.equal(p.text, 'hi')
  assert.match(p.html, /cid:logo/)
  assert.deepEqual(p.inline.map(x => [x.cid, x.id]), [['logo', 'A1']])
  assert.deepEqual(p.files, [{ name: 'Vertrag.pdf', size: 52000, mime: 'application/pdf', id: 'A2' }])
})

test('sendReply: Gmail into the same thread, Slack always as a thread reply, errors named', async () => {
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: {
    'google-work': { recipe: 'google', type: 'stdio', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } },
    'slack-acme': { recipe: 'slack', type: 'stdio', env: { SLACK_MCP_XOXP_TOKEN: 'xoxp-test' } },
  } }))
  fs.mkdirSync(path.join(dir, 'google'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'google', 'me@example.com.json'), JSON.stringify({ token: 'ya29.ok', expiry: '2999-01-01T00:00:00Z', refresh_token: 'r', client_id: 'c', token_uri: 'https://oauth2.googleapis.com/token' }))
  const posted = []
  const fetcher = async (url, init = {}) => {
    const u = new URL(url)
    const ok = j => new Response(JSON.stringify(j), { status: 200 })
    if (u.pathname.endsWith('/profile')) return ok({ emailAddress: 'me@example.com' })
    if (u.pathname.endsWith('/threads/t9')) return ok({ messages: [{ id: 'a', labelIds: ['INBOX'], payload: { headers: [{ name: 'From', value: 'jane@example.com' }, { name: 'Subject', value: 'Hi' }, { name: 'Message-ID', value: '<a@m>' }] } }] })
    if (u.pathname.endsWith('/messages/send')) { posted.push(['gmail', JSON.parse(init.body)]); return ok({ id: 'sent1', threadId: 't9' }) }
    if (u.pathname.endsWith('/chat.postMessage')) { posted.push(['slack', Object.fromEntries(new URLSearchParams(String(init.body)))]); return ok({ ok: true, ts: '200.1' }) }
    if (u.pathname.endsWith('/chat.getPermalink')) return ok({ ok: true, permalink: 'https://x.slack.com/archives/D1/p2001' })
    return new Response('{}', { status: 404 })
  }
  const g = await s.sendReply({ channel: 'email', connector: 'google-work', ext: 't9', text: 'Danke!' }, { fetcher, dir })
  assert.deepEqual([g.ok, g.messageId], [true, 'sent1'])
  assert.equal(posted[0][1].threadId, 't9')
  const sl = await s.sendReply({ channel: 'slack', connector: 'slack-acme', channelId: 'D1', threadTs: '100.5', text: 'passt' }, { fetcher, dir })
  assert.deepEqual([sl.ok, sl.messageId, sl.url], [true, '200.1', 'https://x.slack.com/archives/D1/p2001'])
  assert.deepEqual([posted[1][1].channel, posted[1][1].thread_ts, posted[1][1].text], ['D1', '100.5', 'passt'])
  assert.match((await s.sendReply({ channel: 'slack', connector: 'slack-acme', channelId: 'D1', threadTs: null, text: 'x' }, { fetcher, dir })).error, /no Slack thread/)
  assert.equal((await s.sendReply({ channel: 'email', connector: 'gone', ext: 't9', text: 'x' }, { fetcher, dir })).ok, false)
  // A clear refusal was not sent; a timeout or a 5xx after the request left may have been: the person checks first.
  const refused = async (url, init) => (new URL(url).pathname.endsWith('/chat.postMessage') ? new Response(JSON.stringify({ ok: false, error: 'not_in_channel' }), { status: 200 }) : fetcher(url, init))
  const r1 = await s.sendReply({ channel: 'slack', connector: 'slack-acme', channelId: 'D1', threadTs: '100.5', text: 'x' }, { fetcher: refused, dir })
  assert.match(r1.error, /not_in_channel/)
  assert.doesNotMatch(r1.error, /Not sure/)
  const down = async (url, init) => (new URL(url).pathname.endsWith('/messages/send') ? new Response('bad gateway', { status: 502 }) : fetcher(url, init))
  assert.match((await s.sendReply({ channel: 'email', connector: 'google-work', ext: 't9', text: 'x' }, { fetcher: down, dir })).error, /^Not sure it went out .*Check the conversation/)
  const hang = async (url, init) => { if (new URL(url).pathname.endsWith('/chat.postMessage')) throw new Error('The operation was aborted due to timeout'); return fetcher(url, init) }
  assert.match((await s.sendReply({ channel: 'slack', connector: 'slack-acme', channelId: 'D1', threadTs: '100.5', text: 'x' }, { fetcher: hang, dir })).error, /^Not sure it went out/)
})

test('sendReply forward: the original attachments go along (the kept ones), through the upload address', async () => {
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: { 'google-work': { recipe: 'google', type: 'stdio', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } } } }))
  fs.mkdirSync(path.join(dir, 'google'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'google', 'me@example.com.json'), JSON.stringify({ token: 'ya29.ok', expiry: '2999-01-01T00:00:00Z', refresh_token: 'r', client_id: 'c', token_uri: 'https://oauth2.googleapis.com/token' }))
  const b = t => Buffer.from(t, 'utf8').toString('base64url')
  const h = (n, v) => ({ name: n, value: v })
  const big = s.MAX_FORWARD + 1
  const msg = { id: 'm1', labelIds: ['INBOX'], payload: { mimeType: 'multipart/mixed', headers: [h('From', 'Jane <jane@example.com>'), h('Subject', 'Vertrag'), h('Message-ID', '<m1@x>')], parts: [
    { mimeType: 'text/plain', body: { data: b('Anbei') } },
    { mimeType: 'application/pdf', filename: 'Vertrag.pdf', headers: [h('Content-Disposition', 'attachment')], body: { attachmentId: 'A1', size: 9 } },
    { mimeType: 'image/png', filename: 'Grüße.png', headers: [h('Content-Disposition', 'attachment')], body: { attachmentId: 'A2', size: 4 } },
    { mimeType: 'video/mp4', filename: 'huge.mp4', headers: [h('Content-Disposition', 'attachment')], body: { attachmentId: 'A3', size: big } },
  ] } }
  const sent = []
  const fetched = []
  const fetcher = async (url, init = {}) => {
    const u = new URL(url)
    const ok = j => new Response(JSON.stringify(j), { status: 200 })
    if (u.pathname.endsWith('/profile')) return ok({ emailAddress: 'me@example.com' })
    if (u.pathname.endsWith('/threads/t1')) return ok({ messages: [msg] })
    const att = u.pathname.match(/attachments\/(A\d)$/)
    if (att) { fetched.push(att[1]); return ok({ data: b(att[1] === 'A1' ? '%PDF-1.4' : 'PNG!') }) }
    if (u.pathname.endsWith('/messages/send')) { sent.push([u.pathname, u.search, init.headers['content-type'], String(init.body)]); return ok({ id: 's1', threadId: 't1' }) }
    return new Response('{}', { status: 404 })
  }
  const r = await s.sendReply({ channel: 'email', connector: 'google-work', ext: 't1', text: 'FYI', mode: 'forward', to: 'boss@example.com' }, { fetcher, dir })
  assert.deepEqual([r.ok, r.files, r.skipped], [true, 2, ['huge.mp4']])
  assert.deepEqual(fetched, ['A1', 'A2'])
  const [p, q, type, body] = sent[0]
  assert.match(p, /^\/upload\/gmail\/v1\/users\/me\/messages\/send$/)
  assert.equal(q, '?uploadType=multipart')
  assert.match(type, /^multipart\/related/)
  assert.match(body, /\{"threadId":"t1"\}/)
  assert.match(body, /Content-Type: multipart\/mixed; boundary="td-/)
  assert.match(body, /Content-Disposition: attachment; filename="Vertrag.pdf"/)
  assert.match(body, /filename\*=UTF-8''Gr%C3%BC%C3%9Fe\.png/)
  assert.ok(body.includes(Buffer.from('%PDF-1.4').toString('base64')))
  // Only the kept ones: the person took the PDF out.
  fetched.length = 0
  sent.length = 0
  const kept = await s.sendReply({ channel: 'email', connector: 'google-work', ext: 't1', text: '', mode: 'forward', to: 'boss@example.com', files: [1] }, { fetcher, dir })
  assert.deepEqual([kept.files, kept.skipped, fetched], [1, undefined, ['A2']])
  // None kept: a plain message again, no upload.
  sent.length = 0
  await s.sendReply({ channel: 'email', connector: 'google-work', ext: 't1', text: 'x', mode: 'forward', to: 'boss@example.com', files: [] }, { fetcher, dir })
  assert.equal(sent[0][0], '/gmail/v1/users/me/messages/send')
})

test('gmailReply never addresses the person: on their own newest message it goes to its recipients', () => {
  const hd = (o) => ({ payload: { headers: Object.entries(o).map(([name, value]) => ({ name, value })) } })
  const th = { messages: [{ labelIds: ['SENT'], ...hd({ From: 'Me <me@example.com>', To: 'Jane <jane@example.com>', Cc: 'me@example.com', Subject: 'Plan' }) }] }
  const r = s.gmailReply(th, 'me@example.com', 'Ping')
  assert.deepEqual([r.to, r.cc], [['Jane <jane@example.com>'], []])
  const viaReplyTo = { messages: [hd({ From: 'jane@example.com', 'Reply-To': 'me@example.com', To: 'me@example.com, bob@example.com', Subject: 'x' })] }
  assert.deepEqual(s.gmailReply(viaReplyTo, 'me@example.com', 'y').to, ['bob@example.com'])
})

test('bodyOf: HTML mail as text without the hidden preheader, entities or layout filler', () => {
  const enc = t => Buffer.from(t).toString('base64url')
  const html = '<html><head><title>96</title></head><body><div style="display:none">pre &zwnj;&zwnj;</div><table><tr><td>  Hallo &#x1F44B;  Tim</td></tr></table>\n\n\n\n<p>Zweite&nbsp;Zeile &amp; mehr</p></body></html>'
  assert.equal(s.bodyOf({ mimeType: 'text/html', body: { data: enc(html) } }), 'Hallo 👋 Tim\n\nZweite Zeile & mehr')
  assert.equal(s.bodyOf({ mimeType: 'text/html', body: { data: enc('<div style="display:none"><div>hidden1</div>hidden2</div><p>visible</p>') } }), 'visible')
  assert.equal(s.bodyOf({ mimeType: 'text/plain', body: { data: enc('Hallo \n  ‌ ‌\n\n\n\nEnde') } }), 'Hallo\n\nEnde')
})

test('bodyOf: a hidden tag ends at its own close; unclosed blocks and any case as before', () => {
  const body = html => s.bodyOf({ mimeType: 'text/html', body: { data: Buffer.from(html).toString('base64url') } })
  // A hidden tracking image has no </img>: it once ran to the next </i>, and the text between was gone.
  assert.equal(body('<p>Hi Anna,</p><img src="https://t.example.com/o.gif" style="display:none"><p>The invoice is <i>attached</i>.</p>'), 'Hi Anna,\nThe invoice is attached.')
  assert.equal(body('<p>Hi</p><div style="display:none">pre</p><p>Body</p>'), 'Hi\npre\nBody')
  assert.equal(body('<div title="a<b" style="display:none">pre</div><p>Body</p>'), 'Body')
  assert.equal(body('<TITLE>T</title><DIV style="DISPLAY: none">x</Div><p>Body</p>'), 'Body')
  assert.equal(body('<title>T<p>Body</p>'), 'TBody')
})

test('bodyOf: a crafted HTML mail takes time in step with its size', () => {
  // Anyone can mail the person, and on this computer the sync reads the mail inside the service: each of these kept
  // it busy 5 to 13 s before (an opener that is never closed searched the whole rest of the mail again).
  const crafted = {
    'bare <': '<'.repeat(200_000),
    '<a': '<a'.repeat(100_000),
    'long tag name': `<${'a'.repeat(200_000)} style="display:none">`,
    'unclosed <title>': '<title>'.repeat(80_000),
    'unclosed <!--': '<!--'.repeat(80_000),
    'unclosed hidden span': '<span style="display:none">x'.repeat(20_000),
    'nested unclosed hidden divs': '<div style="display:none"><div>'.repeat(20_000) + '</div>',
  }
  for (const [name, rest] of Object.entries(crafted)) {
    const started = performance.now()
    const text = s.bodyOf({ mimeType: 'text/html', body: { data: Buffer.from(`<p>Hello</p>${rest}`).toString('base64url') } })
    const ms = performance.now() - started
    assert.ok(ms < 1500, `${name}: ${Math.round(ms)} ms`)
    assert.ok(text.startsWith('Hello'), name)
  }
  // HTML past the first 2 MB is not read at all.
  const long = s.bodyOf({ mimeType: 'text/html', body: { data: Buffer.from(`<p>Hello</p>${'x'.repeat(2_000_000)}<p>Tail</p>`).toString('base64url') } })
  assert.ok(long.startsWith('Hello') && !long.includes('Tail'))
})

test('mirrorAction: Gmail labels for archive, inbox, read and unread; Slack marks read; other cases skip', async () => {
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: {
    'google-work': { recipe: 'google', type: 'stdio', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } },
    'slack-acme': { recipe: 'slack', type: 'stdio', env: { SLACK_MCP_XOXP_TOKEN: 'xoxp-test' } },
  } }))
  fs.mkdirSync(path.join(dir, 'google'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'google', 'me@example.com.json'), JSON.stringify({ token: 'ya29.ok', expiry: '2999-01-01T00:00:00Z', refresh_token: 'r', client_id: 'c', token_uri: 'https://oauth2.googleapis.com/token' }))
  const calls = []
  const fetcher = async (url, init = {}) => {
    const u = new URL(url)
    const body = String(init.body ?? '')
    calls.push([u.pathname, body.startsWith('{') ? JSON.parse(body) : Object.fromEntries(new URLSearchParams(body))])
    return new Response(u.hostname === 'slack.com' ? '{"ok":true}' : '{}', { status: 200 })
  }
  const g = a => s.mirrorAction({ channel: 'email', connector: 'google-work', ext: 't9', action: a }, { fetcher, dir })
  assert.deepEqual(await g('archive'), { ok: true })
  await g('inbox')
  await g('read')
  await g('unread')
  assert.deepEqual(calls.map(c => [c[0], c[1]]), [
    ['/gmail/v1/users/me/threads/t9/modify', { removeLabelIds: ['INBOX'] }],
    ['/gmail/v1/users/me/threads/t9/modify', { addLabelIds: ['INBOX'] }],
    ['/gmail/v1/users/me/threads/t9/modify', { removeLabelIds: ['UNREAD'] }],
    ['/gmail/v1/users/me/threads/t9/modify', { addLabelIds: ['UNREAD'] }],
  ])
  assert.deepEqual(await s.mirrorAction({ channel: 'slack', connector: 'slack-acme', ext: 'D1', action: 'read', ts: '200.1' }, { fetcher, dir }), { ok: true })
  assert.deepEqual(calls.at(-1), ['/api/conversations.mark', { channel: 'D1', ts: '200.1' }])
  assert.equal((await s.mirrorAction({ channel: 'slack', connector: 'slack-acme', ext: 'C1:100.5', action: 'read', ts: '200.1' }, { fetcher, dir })).skipped, true, 'a channel thread: never the whole channel')
  assert.equal((await s.mirrorAction({ channel: 'slack', connector: 'slack-acme', ext: 'D1', action: 'archive' }, { fetcher, dir })).skipped, true)
  const refused = async () => new Response('{"error":"forbidden"}', { status: 403 })
  assert.equal((await s.mirrorAction({ channel: 'email', connector: 'google-work', ext: 't9', action: 'archive' }, { fetcher: refused, dir })).ok, false)
})

test('Gmail quota: which errors wait, Retry-After, the pacer spaces requests and keeps to its budget', async () => {
  assert.equal(s.isQuotaError({ status: 429 }), true)
  assert.equal(s.isQuotaError({ status: 403, reasons: ['rateLimitExceeded'] }), true)
  assert.equal(s.isQuotaError({ status: 403, message: "gmail.googleapis.com 403: Quota exceeded for quota metric 'Queries' … Total Query Cost" }), true)
  assert.equal(s.isQuotaError({ status: 403, reasons: ['forbidden'], message: 'forbidden' }), false, 'a refusal is not waited on')
  assert.equal(s.isQuotaError({ status: 404 }), false)
  assert.equal(s.retryAfterMs('7'), 7000)
  assert.equal(s.retryAfterMs(new Date(1_000_000 + 5000).toUTCString(), 1_000_000), 5000)
  assert.equal(s.retryAfterMs(null), null)
  let t = 0
  const slept = []
  const p = s.gmailPacer({ perMinute: 600, burst: 20, budget: 50, clock: () => t, sleep: async ms => { slept.push(ms); t += ms } })
  await p.take(10)
  await p.take(10)
  assert.deepEqual(slept, [], 'the burst goes at once')
  await p.take(10)
  assert.deepEqual(slept, [1000], '600 units a minute: 10 more units after 1 s')
  await p.take(10)
  await p.take(10)
  await assert.rejects(p.take(10), e => e.limited && /budget/.test(e.message), 'never more than the run budget')
  const late = s.gmailPacer({ perMinute: 60, burst: 0, clock: () => 0, deadline: 500, sleep: async () => {} })
  await assert.rejects(late.take(10), e => e.limited, 'no wait past the deadline')
})

/** A fake Gmail with scripted quota answers: `limit(path)` returns a Response to answer instead, or null. `inbox`: the
 *  whole inbox (the mirror's list); `recent`: the first run's 3-day list. */
function quotaGmail({ recent = [], inbox = recent, limit = () => null } = {}) {
  const asked = []
  const fetcher = async url => {
    const u = new URL(url)
    const ok = j => new Response(JSON.stringify(j), { status: 200 })
    if (u.hostname === 'oauth2.googleapis.com') return ok({ access_token: 'ya29.fresh', expires_in: 3600 })
    asked.push(u.pathname.replace('/gmail/v1/users/me', '') + u.search)
    const l = limit(u.pathname)
    if (l) return l
    if (u.pathname.endsWith('/profile')) return ok({ emailAddress: 'me@example.com', historyId: '900' })
    if (u.pathname.endsWith('/history')) return ok({ history: [] })
    if (u.pathname.endsWith('/threads')) return ok({ threads: (u.searchParams.get('q').includes('newer_than') ? recent : inbox).map(id => ({ id })) })
    const m = u.pathname.match(/\/threads\/([^/]+)$/)
    if (m) return ok({ id: m[1], messages: [{ ...msg(`${m[1]}m`, 'Jane <jane@example.com>', 'Hi'), threadId: m[1] }] })
    return new Response('{}', { status: 404 })
  }
  return { fetcher, asked }
}
const quota403 = () => new Response(JSON.stringify({ error: { code: 403, message: "Quota exceeded for quota metric 'Queries' and limit 'Queries per minute per user'", errors: [{ reason: 'rateLimitExceeded' }] } }), { status: 403 })

function gmailSetup() {
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: {
    'google-work': { recipe: 'google', type: 'stdio', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } },
  } }))
  fs.mkdirSync(path.join(dir, 'google'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'google', 'me@example.com.json'), JSON.stringify({ token: 'ya29.ok', expiry: '2999-01-01T00:00:00Z', refresh_token: 'r', client_id: 'c', token_uri: 'https://oauth2.googleapis.com/token' }))
  return { id: 'g', channel: 'email', connector: 'google-work', account: 'me@example.com' }
}

/** A fake clock: sleep moves it on and is recorded. */
function fakeTime() {
  const tm = { t: 0, slept: [] }
  tm.clock = () => tm.t
  tm.sleep = async ms => {
    tm.slept.push(ms)
    tm.t += ms
  }
  return tm
}

test('Gmail quota mid-run: waits and retries, then stops, keeps what it read, moves the cursor, and the next run goes on', async () => {
  const src = gmailSetup()
  const ids = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']
  const tm = fakeTime()
  // From the third thread on, every threads.get is over quota.
  const { fetcher, asked } = quotaGmail({ recent: ids, limit: p => (/\/threads\/a[3-6]$/.test(p) ? quota403() : null) })
  const r = (await s.runSync({ sources: [src] }, { fetcher, dir, now: 1796690100_000, clock: tm.clock, sleep: tm.sleep })).results[0]
  assert.deepEqual([r.ok, r.limited, r.cursor, r.catchup], [true, true, '900', true], 'not an error: the cursor moves on')
  assert.deepEqual(r.threads.map(x => [x.ext, x.history]), [['a1', true], ['a2', true]], 'the threads read are kept')
  assert.deepEqual(r.pending, ['a3', 'a4', 'a5', 'a6'].map(id => ({ id, history: true })), 'the rest waits, still history')
  assert.equal(r.inbox, undefined, 'no mirror in a limited run')
  assert.deepEqual(tm.slept.filter(ms => ms >= 2000), [2000, 4000, 8000, 16000], 'exponential backoff, QUOTA_RETRIES times')
  assert.equal(asked.filter(a => a === '/threads/a3?format=full').length, s.QUOTA_RETRIES + 1)
  assert.ok(!asked.some(a => a.startsWith('/threads/a4')), 'stops at once, does not hammer the rest')

  // The next run: the quota is back. The waiting threads come first, the cursor goes on by history.
  const ok = quotaGmail({ recent: ids })
  const r2 = (await s.runSync({ sources: [{ ...src, cursor: r.cursor, pending: r.pending, known: ['a1', 'a2'] }] }, { fetcher: ok.fetcher, dir, clock: tm.clock, sleep: tm.sleep })).results[0]
  assert.deepEqual([r2.ok, r2.limited, r2.cursor, r2.pending, r2.catchup], [true, undefined, '900', undefined, undefined])
  assert.deepEqual(r2.threads.map(x => [x.ext, x.history]), ['a3', 'a4', 'a5', 'a6'].map(id => [id, true]), 'no session for old catch-up mail')
  assert.ok(ok.asked.some(a => a.startsWith('/history?startHistoryId=900')))
  assert.ok(ok.asked.indexOf('/threads/a3?format=full') < ok.asked.findIndex(a => a.startsWith('/threads?')), 'the waiting threads before the mirror')
  assert.deepEqual(r2.inbox, ids, 'the mirror again')
})

test('Gmail quota: Retry-After is waited for exactly, a limit before anything was read keeps the cursor, a run ends in time', async () => {
  const src = gmailSetup()
  const tm = fakeTime()
  let once = true
  const { fetcher } = quotaGmail({ limit: p => {
    if (p.endsWith('/history')) return new Response(JSON.stringify({ history: [{ messagesAdded: [{ message: { id: 'x', threadId: 'b1' } }] }] }), { status: 200 })
    if (p.endsWith('/threads/b1') && once) {
      once = false
      return new Response(JSON.stringify({ error: { code: 429, message: 'Too many requests' } }), { status: 429, headers: { 'retry-after': '7' } })
    }
    return null
  } })
  const r = (await s.runSync({ sources: [{ ...src, cursor: '800' }] }, { fetcher, dir, clock: tm.clock, sleep: tm.sleep })).results[0]
  assert.ok(tm.slept.includes(7000), 'Retry-After: 7 s')
  assert.ok(!tm.slept.includes(2000), 'not the backoff')
  assert.deepEqual([r.ok, r.limited, r.catchup, r.threads.map(x => [x.ext, x.history])], [true, undefined, undefined, [['b1', undefined]]], 'new mail, not history: it gets its session')

  // Over quota from the first request: nothing read, the cursor and the waiting threads stay as they were.
  const down = quotaGmail({ limit: () => quota403() })
  const waiting = [{ id: 'w1' }]
  const r2 = (await s.runSync({ sources: [{ ...src, cursor: '800', pending: waiting }] }, { fetcher: down.fetcher, dir, clock: tm.clock, sleep: tm.sleep })).results[0]
  assert.deepEqual([r2.ok, r2.limited, r2.cursor, r2.pending, r2.threads], [true, true, '800', waiting, []])

  // A long Retry-After: the run ends instead of waiting past its time.
  const slow = quotaGmail({ limit: () => new Response('{"error":{"code":429}}', { status: 429, headers: { 'retry-after': '120' } }) })
  const t0 = tm.t
  const r3 = (await s.runSync({ sources: [{ ...src, cursor: '800' }] }, { fetcher: slow.fetcher, dir, clock: tm.clock, sleep: tm.sleep })).results[0]
  assert.equal(r3.limited, true)
  assert.ok(tm.t - t0 <= s.RUN_MS, 'within the run time')
})

/** A history answer that adds these thread ids since the cursor (a non-catch-up read). */
const historyOf = ids => new Response(JSON.stringify({ history: [{ messagesAdded: ids.map(id => ({ message: { id, threadId: id } })) }] }), { status: 200 })

test('Gmail quota with a queue past PENDING_MAX: the cursor defers, so no id is lost even beyond the pending cap', async () => {
  const src = gmailSetup()
  const tm = fakeTime()
  const waiting = Array.from({ length: 190 }, (_, i) => ({ id: `w${i + 1}` }))
  const fresh = Array.from({ length: 20 }, (_, i) => `n${i + 1}`)
  // 190 waiting + 20 new is past PENDING_MAX (200), and the quota hits the very first thread read.
  const limit = p => {
    if (p.endsWith('/history')) return historyOf(fresh)
    if (p.includes('/threads/')) return quota403()
    return null
  }
  const { fetcher } = quotaGmail({ limit })
  const r = (await s.runSync({ sources: [{ ...src, cursor: '800', pending: waiting }] }, { fetcher, dir, clock: tm.clock, sleep: tm.sleep })).results[0]
  assert.equal(r.limited, true)
  assert.equal(r.cursor, '800', 'the queue did not drain: the cursor stays at the pre-run value')
  assert.equal(r.pending.length, s.PENDING_MAX)
  assert.ok(!r.pending.some(x => x.id === 'n20'), 'pending alone cannot hold every id')
  // Nothing is lost: the next run reads from the same cursor and the new ids come again.
  const ok = quotaGmail({ limit: p => (p.endsWith('/history') ? historyOf(fresh) : null) })
  const r2 = (await s.runSync({ sources: [{ ...src, cursor: r.cursor, pending: r.pending }] }, { fetcher: ok.fetcher, dir, clock: tm.clock, sleep: tm.sleep })).results[0]
  assert.equal(r2.limited, undefined)
  const seen = new Set([...r2.threads.map(t => t.ext), ...(r2.pending ?? []).map(x => x.id)])
  for (const id of fresh) assert.ok(seen.has(id), `${id} survives the capped pending`)
})

test('Gmail quota after some threads were read: the cursor defers, what was read stays read', async () => {
  const src = gmailSetup()
  const tm = fakeTime()
  const { fetcher } = quotaGmail({
    limit: p => {
      if (p.endsWith('/history')) return historyOf(['h1', 'h2', 'h3', 'h4', 'h5'])
      if (/\/threads\/h[3-5]$/.test(p)) return quota403()
      return null
    },
  })
  const r = (await s.runSync({ sources: [{ ...src, cursor: '800' }] }, { fetcher, dir, clock: tm.clock, sleep: tm.sleep })).results[0]
  assert.deepEqual([r.ok, r.limited, r.cursor], [true, true, '800'], 'the cursor defers to the pre-run value')
  assert.deepEqual(r.threads.map(x => x.ext), ['h1', 'h2'], 'only the cursor goes back, not what was read')
  assert.deepEqual(r.pending, ['h3', 'h4', 'h5'].map(id => ({ id })))
})

test('Gmail drain after a deferred cursor: the backlog drains and the cursor advances past it', async () => {
  const src = gmailSetup()
  const tm = fakeTime()
  const limit = p => {
    if (p.endsWith('/history')) return historyOf(['h1', 'h2', 'h3', 'h4', 'h5'])
    if (/\/threads\/h[2-5]$/.test(p)) return quota403()
    return null
  }
  const { fetcher } = quotaGmail({ limit })
  const r = (await s.runSync({ sources: [{ ...src, cursor: '800' }] }, { fetcher, dir, clock: tm.clock, sleep: tm.sleep })).results[0]
  assert.deepEqual([r.limited, r.cursor, r.pending.map(x => x.id)], [true, '800', ['h2', 'h3', 'h4', 'h5']])
  // The quota is back: the waiting threads go first, then the run catches up, and the cursor moves on.
  const ok = quotaGmail({ limit: p => (p.endsWith('/history') ? historyOf(['h1', 'h2', 'h3', 'h4', 'h5']) : null) })
  const r2 = (await s.runSync({ sources: [{ ...src, cursor: r.cursor, pending: r.pending }] }, { fetcher: ok.fetcher, dir, clock: tm.clock, sleep: tm.sleep })).results[0]
  assert.deepEqual([r2.limited, r2.cursor, r2.pending], [undefined, '900', undefined], 'drained: the cursor advances, nothing waits')
  assert.deepEqual(r2.threads.map(x => x.ext), ['h2', 'h3', 'h4', 'h5', 'h1'])
})

test('Gmail re-delivery after a deferred cursor: the same threads come again, the kit does not double-apply them', async () => {
  const src = gmailSetup()
  const tm = fakeTime()
  const limit = p => {
    if (p.endsWith('/history')) return historyOf(['h1', 'h2', 'h3'])
    if (/\/threads\/h[2-3]$/.test(p)) return quota403()
    return null
  }
  const { fetcher } = quotaGmail({ limit })
  const r = (await s.runSync({ sources: [{ ...src, cursor: '800' }] }, { fetcher, dir, clock: tm.clock, sleep: tm.sleep })).results[0]
  assert.deepEqual(r.threads.map(x => x.ext), ['h1'])
  // The restored cursor re-delivers h1, which the last run already brought. The kit's job is faithful re-delivery
  // under the same ext id; the server applies a conversation once (applyResults — proven in the server's own
  // inboxsync tests, validation run R-002), so the same thread arriving twice is not applied twice.
  const ok = quotaGmail({ limit: p => (p.endsWith('/history') ? historyOf(['h1', 'h2', 'h3']) : null) })
  const r2 = (await s.runSync({ sources: [{ ...src, cursor: r.cursor, pending: r.pending }] }, { fetcher: ok.fetcher, dir, clock: tm.clock, sleep: tm.sleep })).results[0]
  assert.deepEqual(r2.threads.map(x => x.ext), ['h2', 'h3', 'h1'], 'h1 again, same ext id')
  assert.equal(r2.threads[2].subject, r.threads[0].subject, 'the same conversation, not a copy')
})

test('Gmail drain under a quota cap below MAX_THREADS: pending shrinks run over run, no starvation', async () => {
  // The quota answers after the first 10 thread reads of a run, so each run's capacity (10) is below
  // MAX_THREADS (25). Even then every run drains part of the waiting queue: 45 → 35 → 25 → 0. Production
  // capacity is far above this boundary (148 reads per run, validation run R-002).
  const src = gmailSetup()
  const tm = fakeTime()
  const waiting = Array.from({ length: 45 }, (_, i) => ({ id: `w${i + 1}` }))
  const capped = () => {
    let reads = 0
    return quotaGmail({ limit: p => (/\/threads\/w\d+$/.test(p) && ++reads > 10 ? quota403() : null) })
  }
  const first = capped()
  const r1 = (await s.runSync({ sources: [{ ...src, cursor: '800', pending: waiting }] }, { fetcher: first.fetcher, dir, clock: tm.clock, sleep: tm.sleep })).results[0]
  assert.deepEqual([r1.limited, r1.cursor, r1.threads.length, r1.pending.length], [true, '800', 10, 35])
  const second = capped()
  const r2 = (await s.runSync({ sources: [{ ...src, cursor: r1.cursor, pending: r1.pending }] }, { fetcher: second.fetcher, dir, clock: tm.clock, sleep: tm.sleep })).results[0]
  assert.deepEqual([r2.limited, r2.cursor, r2.threads.length, r2.pending.length], [true, '800', 10, 25])
  const third = quotaGmail()
  const r3 = (await s.runSync({ sources: [{ ...src, cursor: r2.cursor, pending: r2.pending }] }, { fetcher: third.fetcher, dir, clock: tm.clock, sleep: tm.sleep })).results[0]
  assert.deepEqual([r3.limited, r3.cursor, r3.threads.length, r3.pending], [undefined, '900', 25, undefined], 'the rest drains in one run')
})

test('Gmail first run interrupted by quota: no prior cursor, so the history id it read stands (no deferral)', async () => {
  const src = gmailSetup()
  const tm = fakeTime()
  const { fetcher } = quotaGmail({ recent: ['a1', 'a2', 'a3', 'a4'], limit: p => (/\/threads\/a[3-4]$/.test(p) ? quota403() : null) })
  const r = (await s.runSync({ sources: [src] }, { fetcher, dir, now: 1796690100_000, clock: tm.clock, sleep: tm.sleep })).results[0]
  assert.deepEqual([r.ok, r.limited, r.catchup], [true, true, true])
  assert.equal(r.cursor, '900', 'a first run has nothing to defer to: the cursor it read is kept')
  assert.deepEqual(r.pending, ['a3', 'a4'].map(id => ({ id, history: true })))
})

test('Gmail first run: only MIRROR_FETCH_FIRST unknown inbox threads; mirror label changes wait on a quota answer', async () => {
  const src = gmailSetup()
  const tm = fakeTime()
  const inbox = Array.from({ length: 40 }, (_, i) => `m${i}`)
  const { fetcher } = quotaGmail({ recent: [], inbox })
  const r = (await s.runSync({ sources: [src] }, { fetcher, dir, clock: tm.clock, sleep: tm.sleep })).results[0]
  assert.equal(r.threads.length, s.MIRROR_FETCH_FIRST)
  assert.ok(r.threads.every(x => x.history))
  let n = 0
  const flaky = async (url, init) => (++n === 1 ? quota403() : new Response('{}', { status: 200 }))
  assert.deepEqual(await s.mirrorAction({ channel: 'email', connector: 'google-work', ext: 't9', action: 'archive' }, { fetcher: flaky, dir, clock: tm.clock, sleep: tm.sleep }), { ok: true })
  assert.equal(n, 2)
})

test('gmailChange / gmailAction: star, trash and labels on the thread; only the person\'s own labels', async () => {
  assert.deepEqual(s.gmailChange({ op: 'star' }), { addLabelIds: ['STARRED'] })
  assert.deepEqual(s.gmailChange({ op: 'unstar' }), { removeLabelIds: ['STARRED'] })
  assert.deepEqual(s.gmailChange({ op: 'labels', add: ['Label_1', 'INBOX', 'TRASH', 'x y'], remove: ['Label_2', 'Label_1', 'SPAM'] }), { addLabelIds: ['Label_1'], removeLabelIds: ['Label_2'] })
  assert.equal(s.gmailChange({ op: 'labels', add: ['INBOX'] }), null)
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: { 'google-work': { recipe: 'google', type: 'stdio', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } } } }))
  fs.mkdirSync(path.join(dir, 'google'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'google', 'me@example.com.json'), JSON.stringify({ token: 'ya29.ok', expiry: '2999-01-01T00:00:00Z', refresh_token: 'r', client_id: 'c', token_uri: 'https://oauth2.googleapis.com/token' }))
  const calls = []
  const fetcher = async (url, init = {}) => {
    const u = new URL(url)
    calls.push([init.method ?? 'GET', u.pathname, init.body ? JSON.parse(init.body) : null])
    if (u.pathname.endsWith('/labels')) return new Response(JSON.stringify({ labels: [{ id: 'INBOX', name: 'INBOX', type: 'system' }, { id: 'Label_9', name: 'Zoo', type: 'user' }, { id: 'Label_3', name: 'Kunden', type: 'user', color: { backgroundColor: '#16a765' } }] }), { status: 200 })
    return new Response('{}', { status: 200 })
  }
  const base = { connector: 'google-work', account: 'me@example.com' }
  assert.deepEqual(await s.gmailAction({ ...base, op: 'list' }, { fetcher, dir }), { ok: true, labels: [{ id: 'Label_3', name: 'Kunden', color: '#16a765' }, { id: 'Label_9', name: 'Zoo' }] })
  assert.deepEqual(await s.gmailAction({ ...base, ext: 't1', op: 'star' }, { fetcher, dir }), { ok: true })
  assert.deepEqual(calls.at(-1), ['POST', '/gmail/v1/users/me/threads/t1/modify', { addLabelIds: ['STARRED'] }])
  await s.gmailAction({ ...base, ext: 't1', op: 'trash' }, { fetcher, dir })
  assert.deepEqual(calls.at(-1).slice(0, 2), ['POST', '/gmail/v1/users/me/threads/t1/trash'])
  await s.gmailAction({ ...base, ext: 't1', op: 'untrash' }, { fetcher, dir })
  assert.deepEqual(calls.at(-1).slice(0, 2), ['POST', '/gmail/v1/users/me/threads/t1/untrash'])
  assert.equal((await s.gmailAction({ ...base, ext: 't1', op: 'labels', add: ['INBOX'] }, { fetcher, dir })).ok, false)
  assert.equal((await s.gmailAction({ connector: 'gone', ext: 't1', op: 'star' }, { fetcher, dir })).unsupported, true)
})

test('searchMail: Gmail threads.list with the query as typed plus a metadata read per thread; Slack search.messages; fetchThread reads a thread outside the inbox', async () => {
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: {
    'google-work': { recipe: 'google', type: 'stdio', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } },
    'slack-acme': { recipe: 'slack', type: 'stdio', env: { SLACK_MCP_XOXP_TOKEN: 'xoxp-test' } },
  } }))
  fs.writeFileSync(path.join(dir, 'google', 'me@example.com.json'), JSON.stringify({ token: 'ya29.ok', expiry: '2999-01-01T00:00:00Z', refresh_token: 'r', client_id: 'c', token_uri: 'https://oauth2.googleapis.com/token' }))
  const asked = []
  const meta = (id, from, labels, snippet) => ({ id, labelIds: labels, internalDate: '1700000000000', snippet, payload: { headers: [{ name: 'From', value: from }, { name: 'Subject', value: 'Old contract' }] } })
  const fetcher = async (url, init = {}) => {
    const u = new URL(url)
    asked.push(u.pathname + u.search)
    const ok = j => new Response(JSON.stringify(j), { status: 200 })
    if (u.hostname === 'gmail.googleapis.com') {
      if (u.pathname.endsWith('/profile')) return ok({ emailAddress: 'me@example.com', historyId: '1' })
      if (u.pathname.endsWith('/threads')) return ok({ threads: [{ id: 'a1' }, { id: 'gone' }] })
      if (u.pathname.endsWith('/threads/a1') && u.searchParams.get('format') === 'metadata') return ok({ id: 'a1', messages: [meta('x1', 'Jane Weber <jane@example.com>', ['UNREAD', 'STARRED'], 'the &amp; contract'), meta('x2', 'Me <me@example.com>', ['SENT'], 'signed')] })
      if (u.pathname.endsWith('/threads/a1')) return ok({ id: 'a1', messages: [{ ...msg('x1', 'Jane Weber <jane@example.com>', 'Here is the contract', ['UNREAD']), payload: { mimeType: 'multipart/mixed', headers: [{ name: 'From', value: 'Jane Weber <jane@example.com>' }, { name: 'Subject', value: 'Old contract' }], parts: [{ mimeType: 'text/plain', body: { data: enc('Here is the contract') } }, { mimeType: 'application/pdf', filename: 'contract.pdf', body: { size: 10, attachmentId: 'att' } }] } }] })
      return new Response('{}', { status: 404 })
    }
    if (u.hostname === 'slack.com') {
      const m = u.pathname.slice('/api/'.length)
      if (m === 'search.messages') {
        assert.equal(u.searchParams.get('query'), 'contract')
        return ok({ ok: true, messages: { matches: [
          { ts: '1796690000.1', user: 'U1', username: 'jane', channel: { id: 'C1', name: 'deals' }, text: 'the <https://example.com|contract>', permalink: 'https://x.slack.com/archives/C1/p1' },
          { ts: '1796680000.1', user: 'U1', username: 'jane', channel: { id: 'D1', is_im: true }, text: 'contract?', permalink: 'https://x.slack.com/archives/D1/p2' },
          { ts: '1796670000.1', user: 'U1', username: 'jane', channel: { id: 'D1', is_im: true }, text: 'older contract', permalink: 'https://x.slack.com/archives/D1/p3' },
        ] } })
      }
    }
    return new Response('{}', { status: 404 })
  }
  const g = await s.runSync({ search: { channel: 'email', connector: 'google-work', account: 'me@example.com', q: 'from:jane "old contract"' } }, { fetcher, dir })
  assert.equal(g.ok, true, g.error)
  assert.ok(asked.some(a => a.includes('/threads?') && decodeURIComponent(a).includes('q=from:jane "old contract"')), 'the query goes to Gmail as typed')
  assert.ok(asked.some(a => a.includes('/threads/a1?format=metadata') && a.includes('metadataHeaders=Subject')), 'a light read per thread')
  assert.equal(g.hits.length, 1, 'a thread that is gone is left out')
  assert.deepEqual([g.hits[0].ext, g.hits[0].subject, g.hits[0].from, g.hits[0].snippet, g.hits[0].unread, g.hits[0].starred, g.hits[0].inbox, g.hits[0].count], ['a1', 'Old contract', 'Jane Weber', 'signed', true, true, undefined, 2])
  const sl = await s.searchMail({ channel: 'slack', connector: 'slack-acme', account: 'Acme', q: 'contract' }, { fetcher, dir })
  assert.equal(sl.ok, true)
  assert.deepEqual(sl.hits.map(h => [h.ext, h.subject, h.snippet, h.url]), [['C1:1796690000.1', '#deals', 'the contract (https://example.com)', 'https://x.slack.com/archives/C1/p1'], ['D1', 'jane (DM)', 'contract?', 'https://x.slack.com/archives/D1/p2']], 'one hit per conversation, the newest')
  assert.deepEqual(await s.searchMail({ channel: 'email', connector: 'google-work', q: '  ' }, { fetcher, dir }), { ok: true, hits: [] })
  assert.equal((await s.searchMail({ channel: 'email', connector: 'nope', q: 'x' }, { fetcher, dir })).unsupported, true)
  // Opening a result: the whole thread, also when it is not in the inbox, with its attachment names.
  const f = await s.runSync({ fetch: { channel: 'email', connector: 'google-work', account: 'me@example.com', ext: 'a1' } }, { fetcher, dir })
  assert.equal(f.ok, true)
  assert.deepEqual([f.thread.ext, f.thread.inbox, f.thread.unread, f.thread.messages[0].files], ['a1', false, true, ['contract.pdf']])
  assert.equal(s.gmailThread({ id: 'a1', messages: [msg('x', 'Jane <jane@example.com>', 'x', [])] }, 'me@example.com'), null, 'the sync still reads only the inbox')
})

test('fetchThread opens a Slack search hit as a conversation: a channel thread by channel:ts, a DM by its channel', async () => {
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: { 'slack-acme': { recipe: 'slack', type: 'stdio', env: { SLACK_MCP_XOXP_TOKEN: 'xoxp-test' } } } }))
  assert.deepEqual(s.slackExt('C1:1796690000.000100'), { channel: 'C1', ts: '1796690000.000100' })
  assert.deepEqual(s.slackExt('D1'), { channel: 'D1', ts: null })
  for (const bad of ['', 'C1:abc', 'x1', 'C1:1.2;rm', '../C1']) assert.equal(s.slackExt(bad), null, bad)
  const asked = []
  const fetcher = async url => {
    const u = new URL(url)
    const m = u.pathname.slice('/api/'.length)
    asked.push(m)
    const ok = j => new Response(JSON.stringify({ ok: true, ...j }), { status: 200 })
    if (m === 'auth.test') return ok({ user_id: 'UME', team_id: 'T9', url: 'https://x.slack.com/' })
    if (m === 'conversations.info') return ok({ channel: u.searchParams.get('channel') === 'D1' ? { id: 'D1', is_im: true, user: 'U1' } : { id: 'C1', name: 'deals' } })
    if (m === 'conversations.replies') return ok({ messages: [{ ts: '1796690000.000100', user: 'U1', text: 'the *old* contract', reply_count: 1 }, { ts: '1796690100.000100', user: 'UME', text: 'found it', thread_ts: '1796690000.000100' }] })
    if (m === 'conversations.history') return ok({ messages: [{ ts: '1796680000.000100', user: 'U1', text: 'contract?' }] })
    if (m === 'users.info') return ok({ user: { id: u.searchParams.get('user'), profile: { real_name: u.searchParams.get('user') === 'U1' ? 'Jane Weber' : 'Me' } } })
    return new Response('{}', { status: 404 })
  }
  const t = await s.runSync({ fetch: { channel: 'slack', connector: 'slack-acme', ext: 'C1:1796690000.000100' } }, { fetcher, dir })
  assert.equal(t.ok, true, t.error)
  assert.deepEqual([t.thread.ext, t.thread.subject, t.thread.inbox, t.thread.unread, t.thread.messages.length, t.thread.messages[1].fromMe, t.thread.url], ['C1:1796690000.000100', '#deals: the old contract', false, false, 2, true, 'https://x.slack.com/archives/C1'])
  const d = await s.runSync({ fetch: { channel: 'slack', connector: 'slack-acme', ext: 'D1' } }, { fetcher, dir })
  assert.deepEqual([d.ok, d.thread.subject, d.thread.messages[0].text], [true, 'Jane Weber (DM)', 'contract?'])
  assert.ok(asked.includes('conversations.history'), 'a DM reads its history')
  assert.equal((await s.runSync({ fetch: { channel: 'slack', connector: 'slack-acme', ext: 'C1' } }, { fetcher, dir })).ok, false, 'a channel needs its message')
  assert.equal((await s.runSync({ fetch: { channel: 'slack', connector: 'slack-acme', ext: 'nope' } }, { fetcher, dir })).ok, false)
})

test('gmailNew: a new mail with To, Cc and Bcc, no address twice, names quoted or encoded, the exact text', () => {
  const m = s.gmailNew({ to: 'Jane Doe <Jane@Example.com>, bob@example.com', cc: 'jane@example.com, "Weber, Max" <max@example.com>', bcc: 'Jörg <joerg@example.com>', subject: 'Plan\r\nBcc: evil@example.com', text: 'Hallo,\nbis morgen' })
  assert.deepEqual(m.to, ['Jane Doe <jane@example.com>', 'bob@example.com'])
  assert.deepEqual(m.cc, ['"Weber, Max" <max@example.com>'], 'jane once only')
  assert.equal(m.bcc.length, 1)
  assert.match(m.bcc[0], /^=\?UTF-8\?B\?.+\?= <joerg@example\.com>$/)
  const head = m.mime.split('\r\n\r\n')[0]
  assert.match(head, /^To: Jane Doe <jane@example\.com>, bob@example\.com\r\n/)
  assert.match(head, /\r\nSubject: Plan Bcc: evil@example\.com\r\n/, 'a line break in the subject never makes a header')
  assert.equal(head.split('\r\n').filter((l) => l.startsWith('Bcc:')).length, 1)
  assert.doesNotMatch(head, /In-Reply-To|References/)
  const body = Buffer.from(m.mime.split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString('utf8')
  assert.equal(body, 'Hallo,\r\nbis morgen')
  assert.equal(Buffer.from(m.raw, 'base64url').toString('utf8'), m.mime)
  assert.throws(() => s.gmailNew({ to: '', text: 'x' }), /name who it goes to/)
  assert.throws(() => s.gmailNew({ to: 'jane', text: 'x' }), /not a mail address/)
  assert.throws(() => s.gmailNew({ to: 'a@example.com\r\nBcc: b@example.com', text: 'x' }), /not a mail address/)
  assert.throws(() => s.gmailNew({ to: Array.from({ length: 101 }, (_, i) => `p${i}@example.com`).join(','), text: 'x' }), /at most 100/)
})

test('gmailNew and gmailReply: a list with semicolons, as Outlook copies it, goes to each person (#3037)', () => {
  const m = s.gmailNew({ to: 'Jane Doe <jane@example.com>; bob@example.com;', cc: '"Weber; Max" <max@example.com>; carla@example.com', bcc: 'dan@example.com; jane@example.com', text: 'x' })
  assert.deepEqual(m.to, ['Jane Doe <jane@example.com>', 'bob@example.com'], 'the trailing semicolon adds no one')
  assert.deepEqual(m.cc, ['"Weber; Max" <max@example.com>', 'carla@example.com'], 'a semicolon inside quotes stays in the name')
  assert.deepEqual(m.bcc, ['dan@example.com'], 'jane once only')
  assert.match(m.mime, /^To: Jane Doe <jane@example\.com>, bob@example\.com\r\n/)
  assert.throws(() => s.gmailNew({ to: 'a@example.com; jane', text: 'x' }), /not a mail address: jane/)
  const h = (n, v) => ({ name: n, value: v })
  const th = { messages: [{ id: 'a', labelIds: ['INBOX'], payload: { headers: [h('From', 'Jane <jane@example.com>'), h('To', 'me@example.com'), h('Subject', 'Pilot'), h('Message-ID', '<a@mail>')] } }] }
  const r = s.gmailReply(th, 'me@example.com', 'ok', 'boss@example.com; Jane <jane@example.com>', { cc: 'x@example.com; me@example.com' })
  assert.deepEqual([r.to, r.cc], [['boss@example.com', 'Jane <jane@example.com>'], ['x@example.com']])
  // A semicolon also ends an address group (RFC 5322): Reply all goes to its members, never to the label, and a mail
  // sent only in Bcc ("undisclosed-recipients:;") adds no one.
  const all = to => s.gmailReply({ messages: [{ id: 'a', labelIds: ['INBOX'], payload: { headers: [h('From', 'Jane <jane@example.com>'), h('To', to), h('Subject', 'Hi')] } }] }, 'me@example.com', 'x')
  assert.deepEqual(all('undisclosed-recipients:;').cc, [])
  assert.deepEqual(all('Team: a@example.com, "Doe: Max" <max@example.com>;, me@example.com').cc, ['a@example.com', '"Doe: Max" <max@example.com>'])
  assert.deepEqual(s.splitAddresses('Team: a@example.com, b@example.com; c@example.com'), ['a@example.com', 'b@example.com', 'c@example.com'])
})

test('composeMail: sends a new Gmail thread (no threadId), errors named, a lost answer is "not sure"', async () => {
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: {
    'google-work': { recipe: 'google', type: 'stdio', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } },
    'slack-acme': { recipe: 'slack', type: 'stdio', env: { SLACK_MCP_XOXP_TOKEN: 'xoxp-test' } },
  } }))
  fs.writeFileSync(path.join(dir, 'google', 'me@example.com.json'), JSON.stringify({ token: 'ya29.ok', expiry: '2999-01-01T00:00:00Z', refresh_token: 'r', client_id: 'c', token_uri: 'https://oauth2.googleapis.com/token' }))
  const posted = []
  const fetcher = async (url, init = {}) => {
    const u = new URL(url)
    const ok = j => new Response(JSON.stringify(j), { status: 200 })
    if (u.pathname.endsWith('/profile')) return ok({ emailAddress: 'me@example.com' })
    if (u.pathname.endsWith('/messages/send')) { posted.push(JSON.parse(init.body)); return ok({ id: 'new1', threadId: 'nt1' }) }
    return new Response('{}', { status: 404 })
  }
  const r = await s.composeMail({ connector: 'google-work', to: 'jane@example.com', bcc: 'boss@example.com', subject: 'Hi', text: 'Hallo' }, { fetcher, dir })
  assert.deepEqual([r.ok, r.messageId, r.threadId, r.to], [true, 'new1', 'nt1', ['jane@example.com', 'boss@example.com']])
  assert.match(r.url, /#all\/nt1$/)
  assert.equal(posted.length, 1)
  assert.equal(posted[0].threadId, undefined, 'a new thread')
  assert.match(Buffer.from(posted[0].raw, 'base64url').toString('utf8'), /^To: jane@example\.com\r\nBcc: boss@example\.com\r\nSubject: Hi\r\n/)
  // Through runSync too (the kit command a shared server runs as the person).
  assert.equal((await s.runSync({ compose: { connector: 'google-work', to: 'jane@example.com', text: 'x' } }, { fetcher, dir })).ok, true)
  // Errors: nothing to send, a bad address (nothing posted), Slack, a missing connector.
  const before = posted.length
  assert.match((await s.composeMail({ connector: 'google-work', to: 'jane@example.com', text: ' ' }, { fetcher, dir })).error, /nothing to send/)
  assert.match((await s.composeMail({ connector: 'google-work', to: 'jane', text: 'x' }, { fetcher, dir })).error, /not a mail address/)
  assert.equal(posted.length, before)
  assert.equal((await s.composeMail({ connector: 'slack-acme', to: 'jane@example.com', text: 'x' }, { fetcher, dir })).unsupported, true)
  assert.equal((await s.composeMail({ connector: 'gone', to: 'jane@example.com', text: 'x' }, { fetcher, dir })).ok, false)
  const refused = async (url) => (new URL(url).pathname.endsWith('/profile') ? new Response(JSON.stringify({ emailAddress: 'me@example.com' })) : new Response(JSON.stringify({ error: { message: 'Invalid To header' } }), { status: 400 }))
  assert.doesNotMatch((await s.composeMail({ connector: 'google-work', to: 'jane@example.com', text: 'x' }, { fetcher: refused, dir })).error, /Not sure/)
  const down = async (url) => (new URL(url).pathname.endsWith('/profile') ? new Response(JSON.stringify({ emailAddress: 'me@example.com' })) : new Response('oops', { status: 502 }))
  assert.match((await s.composeMail({ connector: 'google-work', to: 'jane@example.com', text: 'x' }, { fetcher: down, dir })).error, /^Not sure it went out/)
})

test('an unsent Gmail draft is no answer, nobody to reply to and no search hit; a draft on its own still opens', () => {
  const draft = msg('d1', 'Me <sales@example.com>', 'Hi Jane, I will', ['DRAFT'])
  const th = { id: 't1', messages: [msg('m1', 'Jane <jane@example.com>', 'Can you send it?'), draft] }
  assert.deepEqual(s.gmailThread(th, 'me@example.com').messages.map(m => m.id), ['m1'])
  assert.deepEqual(s.gmailReply(th, 'me@example.com', 'Here it is').to, ['Jane <jane@example.com>'])
  assert.equal(s.gmailHit(th, 'me@example.com').count, 1)
  assert.equal(s.gmailThread({ id: 't2', messages: [draft] }, 'me@example.com', { any: true }).messages.length, 1)
})

test('gmailThread: each message keeps its sender\'s address (New mail\'s recipients)', () => {
  const t = s.gmailThread({ id: 't1', messages: [msg('m1', 'Jane <Jane@example.com>', 'x'), msg('m2', 'nobody', 'y')] }, 'me@example.com')
  assert.deepEqual(t.messages.map((m) => m.addr ?? null), ['jane@example.com', null])
})

test('readAgenda: one day of the primary calendar, trimmed (no description, only its links), read only', async () => {
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: {
    'google-work': { recipe: 'google', type: 'stdio', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } },
    'slack-acme': { recipe: 'slack', type: 'stdio', env: { SLACK_MCP_XOXP_TOKEN: 'xoxp-test' } },
  } }))
  fs.writeFileSync(path.join(dir, 'google', 'me@example.com.json'), JSON.stringify({ token: 'ya29.ok', expiry: '2999-01-01T00:00:00Z', refresh_token: 'r', client_id: 'c', token_uri: 'https://oauth2.googleapis.com/token' }))
  const calls = []
  const fetcher = async (url, init = {}) => {
    const u = new URL(url)
    calls.push({ method: init.method ?? 'GET', path: u.pathname, q: Object.fromEntries(u.searchParams), auth: init.headers?.Authorization })
    return new Response(JSON.stringify({ items: [
      { id: 'e1', summary: 'Review', start: { dateTime: '2026-12-11T09:00:00+01:00' }, end: { dateTime: '2026-12-11T10:00:00+01:00' }, description: 'Agenda: https://example.com/doc\nJoin https://us02web.zoom.us/j/123?pwd=x', attendees: [{ email: 'a@example.com' }, { email: 'me@example.com', self: true, responseStatus: 'declined' }], conferenceData: { entryPoints: [{ entryPointType: 'phone', uri: 'tel:+1' }, { entryPointType: 'video', uri: 'https://meet.google.com/abc' }] } },
      { summary: 'no id' },
    ] }), { status: 200 })
  }
  const r = await s.readAgenda({ connector: 'google-work', from: '2026-12-10T23:00:00.000Z', to: '2026-12-11T23:00:00.000Z' }, { fetcher, dir })
  assert.equal(r.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].method, 'GET')
  assert.equal(calls[0].path, '/calendar/v3/calendars/primary/events')
  assert.equal(calls[0].q.singleEvents, 'true')
  assert.equal(calls[0].q.timeMin, '2026-12-10T23:00:00.000Z')
  assert.match(calls[0].auth, /^Bearer ya29\./)
  assert.equal(r.events.length, 1)
  const e = r.events[0]
  assert.equal(e.description, undefined)
  assert.deepEqual(e.urls, ['https://example.com/doc', 'https://us02web.zoom.us/j/123?pwd=x'])
  assert.deepEqual(e.video, ['https://meet.google.com/abc'])
  assert.equal(e.self, 'declined')
  assert.equal(JSON.stringify(e).includes('a@example.com'), false)
  // Not a Google account, a bad range: nothing asked.
  assert.equal((await s.readAgenda({ connector: 'slack-acme', from: '2026-12-10T23:00:00Z', to: '2026-12-11T23:00:00Z' }, { fetcher, dir })).unsupported, true)
  assert.equal((await s.readAgenda({ connector: 'google-work', from: '2026-12-11T23:00:00Z', to: '2026-12-10T23:00:00Z' }, { fetcher, dir })).ok, false)
  assert.equal(calls.length, 1)
  // Through the command's entry, like the service calls it.
  assert.equal((await s.runSync({ agenda: { connector: 'google-work', from: '2026-12-10T23:00:00Z', to: '2026-12-11T23:00:00Z' } }, { fetcher, dir })).ok, true)
})

test('parseUtcExpiry and googleToken: naive UTC expiry from google-auth refreshes in non-UTC timezones', () => {
  assert.equal(s.parseUtcExpiry('2026-12-13T10:00:00'), Date.parse('2026-12-13T10:00:00Z'))
  assert.equal(s.parseUtcExpiry('2026-12-13T10:00:00.123456'), Date.parse('2026-12-13T10:00:00.123456Z'))
  assert.equal(s.parseUtcExpiry('2026-12-13T10:00:00Z'), Date.parse('2026-12-13T10:00:00Z'))
  assert.equal(s.parseUtcExpiry('2026-12-13T10:00:00+02:00'), Date.parse('2026-12-13T08:00:00Z'))
  assert.ok(Number.isNaN(s.parseUtcExpiry('')))
  assert.ok(Number.isNaN(s.parseUtcExpiry(null)))

  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckinbox-tz-')))
  const kitDir = path.join(tmp, 'kit')
  fs.mkdirSync(path.join(kitDir, 'google'), { recursive: true })
  const expiredNaiveUtc = new Date(Date.now() - 60_000).toISOString().replace('Z', '')
  fs.writeFileSync(path.join(kitDir, 'connectors.json'), JSON.stringify({
    connectors: {
      'google-work': { recipe: 'google', type: 'stdio', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } },
    },
  }))
  fs.writeFileSync(path.join(kitDir, 'google', 'me@example.com.json'), JSON.stringify({
    token: 'ya29.expired',
    expiry: expiredNaiveUtc,
    refresh_token: 'r',
    client_id: 'c',
    client_secret: 'x',
    token_uri: 'https://oauth2.googleapis.com/token',
  }))
  const modUrl = pathToFileURL(path.resolve(import.meta.dirname, '../lib/inboxsync.mjs')).href
  const script = `
    import assert from 'node:assert/strict'
    const { parseUtcExpiry, syncGmail } = await import(${JSON.stringify(modUrl)})
    assert.equal(parseUtcExpiry(${JSON.stringify(expiredNaiveUtc)}), Date.parse(${JSON.stringify(`${expiredNaiveUtc}Z`)}))
    let refreshed = 0
    const auths = []
    const fetcher = async (url, init = {}) => {
      const u = new URL(url)
      const ok = j => new Response(JSON.stringify(j), { status: 200 })
      if (u.hostname === 'oauth2.googleapis.com') {
        refreshed++
        return ok({ access_token: 'ya29.refreshed', expires_in: 3600 })
      }
      if (u.hostname === 'gmail.googleapis.com') {
        auths.push(init.headers?.Authorization)
        if (u.pathname.endsWith('/profile')) return ok({ emailAddress: 'me@example.com', historyId: '500' })
        if (u.pathname.endsWith('/threads')) return ok({ threads: [] })
      }
      return new Response('{}', { status: 404 })
    }
    const c = { recipe: 'google', type: 'stdio', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '\${TASKDESK_KIT_HOME}/google' } }
    await syncGmail({ id: 'g', channel: 'email', connector: 'google-work', account: 'me@example.com' }, c, { fetcher, dir: process.env.TASKDESK_KIT_HOME })
    assert.equal(refreshed, 1, 'expired naive UTC token must trigger a refresh in America/New_York')
    assert.ok(auths.length > 0 && auths.every(a => a === 'Bearer ya29.refreshed'), 'Gmail requests must use the refreshed token')
  `
  try {
    execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, TZ: 'America/New_York', HOME: tmp, TASKDESK_KIT_HOME: kitDir },
      stdio: 'pipe',
    })
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('readMail: a message gives its Reply-To, where a reply goes (the compose shows it in To)', async () => {
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: { 'google-work': { recipe: 'google', type: 'stdio', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } } } }))
  fs.mkdirSync(path.join(dir, 'google'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'google', 'me@example.com.json'), JSON.stringify({ token: 'ya29.ok', expiry: '2999-01-01T00:00:00Z', refresh_token: 'r', client_id: 'c', token_uri: 'https://oauth2.googleapis.com/token' }))
  const body = { mimeType: 'text/plain', body: { data: Buffer.from('hi').toString('base64url') } }
  const thread = { messages: [
    { id: 'm1', payload: { ...body, headers: [{ name: 'From', value: 'GitHub <notifications@github.com>' }, { name: 'Reply-To', value: 'acme/app <reply+abc@reply.github.com>' }, { name: 'To', value: 'me@example.com' }] } },
    { id: 'm2', payload: { ...body, headers: [{ name: 'From', value: 'jane@example.com' }] } },
  ] }
  const r = await s.readMail({ channel: 'email', connector: 'google-work', account: 'me@example.com', ext: 't1' }, { fetcher: async () => new Response(JSON.stringify(thread), { status: 200 }), dir })
  assert.equal(r.ok, true)
  assert.equal(r.messages[0].replyTo, 'acme/app <reply+abc@reply.github.com>')
  assert.equal(r.messages[1].replyTo, undefined)
})

test('readMail: an image named many times stays a cid: address (no copy per mention); a normal newsletter still inlines', async () => {
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: { 'google-work': { recipe: 'google', type: 'stdio', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } } } }))
  fs.mkdirSync(path.join(dir, 'google'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'google', 'me@example.com.json'), JSON.stringify({ token: 'ya29.ok', expiry: '2999-01-01T00:00:00Z', refresh_token: 'r', client_id: 'c', token_uri: 'https://oauth2.googleapis.com/token' }))
  const b64 = s => Buffer.from(s).toString('base64url')
  const img = (n, size) => ({ filename: `i${n}.png`, mimeType: 'image/png', headers: [{ name: 'Content-ID', value: `<c${n}>` }], body: { size, attachmentId: `a${n}` } })
  const data = 'A'.repeat(Math.ceil((399_000 * 4) / 3))
  const mail = (id, html, n) => ({ id, payload: { mimeType: 'multipart/related', parts: [{ mimeType: 'text/html', body: { data: b64(html) } }, ...Array.from({ length: n }, (_, k) => img(k, 399_000))] } })
  const thread = { messages: [
    mail('evil', '<img src="cid:c0">'.repeat(1000), 1),
    mail('news', Array.from({ length: 7 }, (_, k) => `<img src="cid:c${k}">`).join(''), 7),
  ] }
  const fetched = []
  const fetcher = async url => {
    const u = new URL(url)
    if (u.pathname.includes('/attachments/')) return fetched.push(u.pathname), new Response(JSON.stringify({ data }), { status: 200 })
    return new Response(JSON.stringify(thread), { status: 200 })
  }
  const r = await s.readMail({ channel: 'email', connector: 'google-work', account: 'me@example.com', ext: 't1' }, { fetcher, dir })
  assert.equal(r.ok, true)
  const [evil, news] = r.messages
  assert.ok(evil.html.length < 100_000, `crafted mail grew to ${evil.html.length}`)
  assert.ok(evil.html.includes('cid:c0'))
  assert.ok(!fetched.some(p => p.includes('/evil/')), 'the image that does not fit is not fetched')
  assert.ok(!news.html.includes('cid:') && news.html.split('data:image/png;base64,').length === 8)
})
