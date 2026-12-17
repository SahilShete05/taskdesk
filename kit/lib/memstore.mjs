// Taskdesk memory: one memory per person that every engine shares (Claude Code, Codex, Antigravity, local models).
// docs/memory.md is the spec. The store is a plain folder in the person's home, by default ~/.taskdesk/memory:
//   - one fact per file (<name>.md) with frontmatter: name, description, metadata.type (user | feedback | project |
//     reference), metadata.updated, metadata.source, optional metadata.project (a folder the note is only for);
//   - MEMORY.md, the index: one line per note, `- [Title](name.md) — hook`.
// That is exactly the format of Claude Code's own auto memory, so Claude Code uses the store natively (Taskdesk points
// its autoMemoryDirectory here) and the other engines use it through the taskdesk `memory_*` tools (server/memory.ts).
// A note that goes is moved to .trash/ (undo) and gets a tombstone in .tombstones.json, so memsync deletes it on the
// other side too and an import does not bring it back.
// Only node: built-ins; the server runs it as the person through `taskdesk memory … --json` (kit/bin/taskdesk).
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spellLetters } from './letters.mjs'

export const INDEX = 'MEMORY.md'
export const TYPES = ['user', 'feedback', 'project', 'reference']
/** The store as Claude Code's settings name it (autoMemoryDirectory). */
export const STORE_SETTING = '~/.taskdesk/memory'
/** Limits a save checks (the curator keeps the store under them). */
export const LIMITS = { notes: 300, description: 200, body: 4000, index: 4000 }
/** Folders Claude Code keeps memory in by itself, besides autoMemoryDirectory (imported, never written). */
const LEGACY = '~/.claude/memory'
/** A restored note is at least this much newer than its tombstone (above memsync's TOLERANCE_MS). */
export const RESTORE_MARGIN_MS = 5000

const NOTE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex')
/** The calendar day (YYYY-MM-DD) at `now` where the person is: `tz`, their Settings time zone, else this computer's own
 *  day. Never the UTC day: the Memory page shows the day as written, and the UTC day is tomorrow every evening west of
 *  UTC and yesterday after midnight east of it. */
function today(now = Date.now(), tz = null) {
  const d = new Date(now)
  if (tz) {
    try {
      const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d)
      const v = (k) => p.find((x) => x.type === k)?.value
      return `${v('year')}-${v('month')}-${v('day')}`
    } catch {
      // A zone this computer does not know: its own day.
    }
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export const expand = (d, home = os.homedir()) => d.replace(/^~(?=\/|$)/, home)
/** The store of a person: TASKDESK_MEMORY_DIR, else ~/.taskdesk/memory. */
export const storeDir = (home = os.homedir(), env = process.env) => expand(env.TASKDESK_MEMORY_DIR || STORE_SETTING, home)

/** A note's name from free text: lower-case kebab, at most 60 characters. */
export const slugOf = (s) =>
  spellLetters(String(s ?? ''))
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '')

/** A letter of a script other than Latin (Bengali, Japanese, Cyrillic, …): the slug drops it. */
const OTHER_SCRIPT = /(?!\p{Script=Latin})\p{L}/u

/** A note's name. Text in Latin letters and digits is its slug. Text with letters of another script loses them in
 *  the slug, so two different notes could get one name ("会議は毎週10時から" and "締め切りは毎月10日" are both
 *  `10`) and the second would replace the first. It gets what is left of the slug, or `note`, and a short hash of
 *  the text with case, Unicode form and spaces folded, so the same text keeps its note. */
const noteName = (s) => {
  const t = String(s ?? '').trim()
  const slug = slugOf(t)
  if (!t || (slug && !OTHER_SCRIPT.test(t))) return slug
  const hash = crypto.createHash('sha1').update(t.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')).digest('hex').slice(0, 8)
  return `${slug.slice(0, 51).replace(/-+$/, '') || 'note'}-${hash}`
}

// ---------- one note ----------

/** Frontmatter + body → { meta, body }. Reads Claude Code's notes too (type at the top or under metadata). */
export function parseNote(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
  if (!m) return { meta: {}, body: text.trim() }
  const meta = {}
  let block = null
  for (const line of m[1].split(/\r?\n/)) {
    const top = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line)
    const sub = /^\s+([A-Za-z_][\w-]*):\s*(.*)$/.exec(line)
    if (top) {
      const v = unquote(top[2])
      if (v === '') {
        block = top[1]
        meta[block] = meta[block] ?? {}
      } else {
        block = null
        meta[top[1]] = v
      }
    } else if (sub && block) meta[block][sub[1]] = unquote(sub[2])
  }
  const md = typeof meta.metadata === 'object' ? meta.metadata : {}
  return {
    meta: {
      name: meta.name ?? null,
      description: meta.description ?? '',
      type: md.type ?? meta.type ?? null,
      updated: md.updated ?? meta.updated ?? null,
      source: md.source ?? meta.source ?? null,
      project: md.project ?? meta.project ?? null,
    },
    body: m[2].trim(),
  }
}

const unquote = (v) => {
  v = v.trim()
  // renderNote writes a quoted value with JSON.stringify (YAML's double quotes escape the same way): read it back so,
  // or every save of what was read doubles its backslashes. What JSON cannot read (hand-written YAML) goes on below.
  if (v.startsWith('"') && v.endsWith('"')) {
    try {
      return JSON.parse(v)
    } catch {}
  }
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) return v.slice(1, -1).replace(/\\"/g, '"')
  return v
}
const yamlValue = (v) => (/^[\w./@~ -]*$/.test(v) && !/^\s|\s$/.test(v) && v !== '' ? v : JSON.stringify(v))

/** { name, description, type, updated, source, project }, body → the file's text. */
export function renderNote(meta, body) {
  const lines = ['---', `name: ${yamlValue(meta.name)}`, `description: ${yamlValue(oneLine(meta.description))}`, 'metadata:']
  lines.push(`  type: ${meta.type ?? 'reference'}`)
  if (meta.updated) lines.push(`  updated: ${meta.updated}`)
  if (meta.source) lines.push(`  source: ${yamlValue(String(meta.source))}`)
  if (meta.project) lines.push(`  project: ${yamlValue(String(meta.project))}`)
  lines.push('---', '', body.trim(), '')
  return lines.join('\n')
}
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()

// ---------- secrets ----------

/** Text that looks like a secret (keys, tokens, private keys, a password written out). null: none found. */
export function secretIn(text) {
  const checks = [
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
    [/\b(?:sk|rk|pk)-(?:live|test|proj|ant|or)?-?[A-Za-z0-9_-]{20,}/, 'an API key'],
    // Stripe writes its secret and restricted keys with underscores (sk_live_…, rk_test_…), not dashes.
    [/\b[sr]k_(?:live|test)_[A-Za-z0-9]{20,}/, 'a Stripe key'],
    // Fine-grained tokens (github_pat_…) are GitHub's default now; the classic ones start with ghp_, gho_ and kin.
    [/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/, 'a GitHub token'],
    [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, 'a Slack token'],
    [/\bAKIA[0-9A-Z]{16}\b/, 'an AWS key'],
    [/\bAIza[0-9A-Za-z_-]{30,}/, 'a Google API key'],
    [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'a token (JWT)'],
    [/\b(?:password|passwort|passwd|pwd|secret|api[_ -]?key|token)\s*[:=]\s*\S{6,}/i, 'a password or key written out'],
    // A connection string with its password in it (postgres://app:…@db, mongodb+srv://…, redis://:…@host).
    // Placeholders (<password>, ${DB_PASS}, $PASS, {{pass}}, ***, the word password) and a password equal to
    // the user name (postgres:postgres@localhost, a local default) are not secrets.
    [/\b[a-z][a-z0-9+.-]*:\/\/([^\s:/@]*):(?![<${[*]|(?:password|passwort|passwd|pass|pwd|secret|x+)@|\1@)[^\s/@]{3,}@[^\s/@]/i, 'a password in a connection string'],
  ]
  for (const [re, what] of checks) if (re.test(text)) return what
  return null
}

// ---------- similarity ----------

const STOP = new Set('the a an and or of to in on for with is are be it this that as at by from not no use when what how into only'.split(' '))
const words = (s, min = 3) => new Set(String(s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length >= min && !STOP.has(w)))
/** Word overlap of two texts, 0..1 (Jaccard). */
export function similarity(a, b) {
  const A = words(a)
  const B = words(b)
  if (!A.size || !B.size) return 0
  let both = 0
  for (const w of A) if (B.has(w)) both++
  return both / (A.size + B.size - both)
}
/** Two notes that say the same: similar description, or a similar whole text. */
const sameFact = (a, b) => Math.max(similarity(a.description, b.description), similarity(`${a.description} ${a.body}`, `${b.description} ${b.body}`))
export const DUPLICATE = 0.55
/** Lint shows pairs from this score on: candidates the curator reads and judges (a save refuses only from DUPLICATE). */
export const LIKELY_DUPLICATE = 0.45

// ---------- the store ----------

const readJson = (p, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'))
  } catch {
    return fallback
  }
}
function writeAtomic(p, text, mtimeMs = null) {
  // A link (a settings file kept in a dotfiles repo) stays a link: the new text goes to the file it points at.
  try {
    if (fs.lstatSync(p).isSymbolicLink()) p = fs.realpathSync(p)
  } catch {}
  fs.mkdirSync(path.dirname(p), { recursive: true })
  const tmp = path.join(path.dirname(p), `.${path.basename(p)}.${process.pid}.${Date.now()}.tmp`)
  fs.writeFileSync(tmp, text, { mode: 0o600 })
  if (mtimeMs) fs.utimesSync(tmp, new Date(mtimeMs), new Date(mtimeMs))
  fs.renameSync(tmp, p)
}

export class Store {
  constructor(dir, home = os.homedir()) {
    this.dir = dir
    this.home = home
  }

  file(name) {
    const f = name.endsWith('.md') ? name : `${name}.md`
    // Also in lower case: on a case-insensitive disk (macOS's default) memory.md is the index.
    if (!NOTE_FILE.test(f) || f.toLowerCase() === INDEX.toLowerCase()) throw new Error(`Not a note name: ${name}`)
    return path.join(this.dir, f)
  }

  /** Every note: { name, file, description, type, updated, source, project, body, mtimeMs, bytes }. */
  notes() {
    if (!fs.existsSync(this.dir)) return []
    const out = []
    for (const f of fs.readdirSync(this.dir).sort()) {
      if (!NOTE_FILE.test(f) || f === INDEX) continue
      const p = path.join(this.dir, f)
      let st
      try {
        st = fs.lstatSync(p)
      } catch {
        continue
      }
      if (!st.isFile()) continue
      const text = fs.readFileSync(p, 'utf8')
      const { meta, body } = parseNote(text)
      out.push({ ...meta, name: f.slice(0, -3), file: f, body, mtimeMs: Math.floor(st.mtimeMs), bytes: Buffer.byteLength(text) })
    }
    return out
  }

  get(name) {
    const p = this.file(name)
    if (!fs.existsSync(p)) return null
    const text = fs.readFileSync(p, 'utf8')
    const { meta, body } = parseNote(text)
    const f = path.basename(p)
    return { ...meta, name: f.slice(0, -3), file: f, body, text, mtimeMs: Math.floor(fs.statSync(p).mtimeMs), bytes: Buffer.byteLength(text) }
  }

  indexText() {
    try {
      return fs.readFileSync(path.join(this.dir, INDEX), 'utf8')
    } catch {
      return ''
    }
  }

  tombstones() {
    return readJson(path.join(this.dir, '.tombstones.json'), {})
  }

  /** The index lines by file (the first line that links it). */
  indexLines() {
    const by = new Map()
    for (const l of this.indexText().split('\n')) {
      const f = /\]\(([^)\s]+\.md)\)/.exec(l)?.[1]
      if (f && !by.has(f)) by.set(f, l)
    }
    return by
  }

  /**
   * MEMORY.md again from the notes: the lines it has, in its order (a title the person or an agent wrote stays), a line
   * for every note it lacks, none for a note that is gone. Text lines that link nothing stay.
   */
  reindex() {
    const notes = new Map(this.notes().map((n) => [n.file, n]))
    const out = []
    const seen = new Set()
    for (const l of this.indexText().split('\n')) {
      const f = /\]\(([^)\s]+\.md)\)/.exec(l)?.[1]
      if (f) {
        if (!notes.has(f) || seen.has(f)) continue
        seen.add(f)
        out.push(l)
      } else if (l.trim()) out.push(l)
    }
    for (const [f, n] of notes) if (!seen.has(f)) out.push(indexLine(n))
    const text = out.length ? `${out.join('\n')}\n` : ''
    if (text !== this.indexText()) writeAtomic(path.join(this.dir, INDEX), text)
    return text
  }

  /**
   * Save one note. Same name: an update. Another note that says nearly the same: refused with its name (update that one,
   * or pass `new: true`). Checks type, sizes, secrets, the Why line of feedback and project notes, and the note count.
   * Returns { name, created, updated }.
   */
  save(input, { now = Date.now(), tz = null } = {}) {
    const description = oneLine(input.description)
    const body = String(input.body ?? '').trim()
    const type = input.type
    if (!TYPES.includes(type)) throw new Error(`type must be one of ${TYPES.join(', ')}`)
    if (!description) throw new Error('description is required: one line that says when this note matters')
    if (description.length > LIMITS.description) throw new Error(`description is longer than ${LIMITS.description} characters`)
    if (!body) throw new Error('body is required: the fact itself')
    let text = body
    if ((type === 'feedback' || type === 'project') && !/\*\*why:\*\*|^why:/im.test(body)) {
      if (!input.why) throw new Error(`a ${type} note needs a why: the reason, so later agents can judge edge cases`)
      text = `${body}\n\n**Why:** ${oneLine(input.why)}${input.how ? `\n**How to apply:** ${oneLine(input.how)}` : ''}`
    }
    if (Buffer.byteLength(text) > LIMITS.body) throw new Error(`the note is longer than ${LIMITS.body} bytes: keep one fact per note`)
    const secret = secretIn(`${description}\n${text}`)
    if (secret) throw new Error(`the note seems to hold ${secret}. Secrets never go into memory: keep them in the password manager or the key store and note only where they are`)
    const from = input.name || description
    const all = this.notes()
    // A note that exists keeps its own file name: Claude Code writes names like `feedback_testing.md` into the store,
    // the import renames a clash to `<name>--<project>`, and the slug of such a name is another note (a second copy,
    // or a near-duplicate refusal that names the note it cannot reach). Only a new note's name is made from the text.
    const given = typeof input.name === 'string' ? input.name.trim().replace(/\.md$/, '') : ''
    const name = given && all.some((n) => n.name === given) ? given : noteName(from)
    if (!name) throw new Error('name is required')
    const existing = this.get(name)
    if (!existing) {
      if (!input.new) {
        const twin = all.map((n) => ({ n, s: sameFact(n, { description, body: text }) })).filter((x) => x.s >= DUPLICATE).sort((a, b) => b.s - a.s)[0]
        if (twin) throw new Error(`a note says nearly the same: "${twin.n.name}" (${twin.n.description}). Update that one (save with name "${twin.n.name}"), or pass new: true when it is really another fact`)
      }
      if (all.length >= LIMITS.notes) throw new Error(`the memory has ${all.length} notes, the most it keeps: merge or forget old ones first`)
    }
    const meta = {
      name,
      description,
      type,
      updated: today(now, tz),
      source: input.source ?? existing?.source ?? null,
      project: input.project === undefined ? (existing?.project ?? null) : input.project || null,
    }
    writeAtomic(this.file(name), renderNote(meta, text))
    // The index: the note's line (a title given now wins, else the line it had).
    const lines = this.indexLines()
    const f = `${name}.md`
    if (input.title || !lines.has(f)) {
      // A hashed name says little: the index line keeps the words it came from.
      const line = indexLine({ ...meta, file: f, title: input.title || (name === given || name === slugOf(from) ? undefined : [...oneLine(from)].slice(0, 80).join('')) })
      const idx = this.indexText()
      const next = lines.has(f) ? idx.replace(lines.get(f), () => line) : `${idx.replace(/\n*$/, idx ? '\n' : '')}${line}\n`
      writeAtomic(path.join(this.dir, INDEX), next)
    }
    const stones = this.tombstones()
    if (stones[f]) {
      delete stones[f]
      writeAtomic(path.join(this.dir, '.tombstones.json'), JSON.stringify(stones, null, 2))
    }
    return { name, created: !existing, updated: !!existing }
  }

  /** Move a note to .trash (undo with restore), drop its index line, leave a tombstone. */
  forget(name, { now = Date.now() } = {}) {
    const p = this.file(name)
    if (!fs.existsSync(p)) throw new Error(`No note named ${name}`)
    const f = path.basename(p)
    const trash = path.join(this.dir, '.trash')
    fs.mkdirSync(trash, { recursive: true })
    fs.renameSync(p, path.join(trash, `${now}-${f}`))
    const stones = this.tombstones()
    stones[f] = now
    writeAtomic(path.join(this.dir, '.tombstones.json'), JSON.stringify(stones, null, 2))
    this.reindex()
    pruneTrash(trash, now)
    return { name: f.slice(0, -3), forgotten: true }
  }

  /** The newest copy of a note from .trash back. */
  restore(name) {
    const f = name.endsWith('.md') ? name : `${name}.md`
    const trash = path.join(this.dir, '.trash')
    const hit = (fs.existsSync(trash) ? fs.readdirSync(trash) : []).filter((x) => x.replace(/^\d+-/, '') === f).sort().pop()
    if (!hit) throw new Error(`${name} is not in the trash`)
    if (fs.existsSync(this.file(f))) throw new Error(`A note named ${name} exists again`)
    fs.renameSync(path.join(trash, hit), this.file(f))
    // Newer than every tombstone (here and on the other side of the sync, which is never newer than ours, plus the
    // sync's clock tolerance), so the next sync keeps it and passes it on.
    const stones = this.tombstones()
    const at = new Date(Math.max(Date.now(), (stones[f] ?? 0) + RESTORE_MARGIN_MS))
    fs.utimesSync(this.file(f), at, at)
    delete stones[f]
    writeAtomic(path.join(this.dir, '.tombstones.json'), JSON.stringify(stones, null, 2))
    this.reindex()
    return { name: f.slice(0, -3), restored: true }
  }

  /** The notes in the trash, newest first: { name, at }. */
  trash() {
    const dir = path.join(this.dir, '.trash')
    if (!fs.existsSync(dir)) return []
    return fs
      .readdirSync(dir)
      .map((x) => /^(\d+)-(.+)\.md$/.exec(x))
      .filter(Boolean)
      .map((m) => ({ name: m[2], at: Number(m[1]) }))
      .sort((a, b) => b.at - a.at)
  }

  /** Notes that match the words of `query` (all words count, more is better), best first. Two-letter words count too ("AI", "Go", "db"), but only as the exact word. */
  search(query, { limit = 10, project = null } = {}) {
    const q = [...words(query, 2)]
    if (!q.length) return []
    const hits = []
    for (const n of this.notes()) {
      if (!fits(n, project, this.home)) continue
      const head = words(`${n.name} ${n.description}`, 2)
      const all = words(`${n.name} ${n.description} ${n.body}`, 2)
      let score = 0
      // Prefix matches only between words of 3+ letters: "go" must not hit "google" or "good".
      for (const w of q) score += head.has(w) ? 3 : all.has(w) ? 1 : w.length > 2 && [...all].some((x) => x.length > 2 && (x.startsWith(w) || w.startsWith(x))) ? 0.5 : 0
      if (score > 0) hits.push({ name: n.name, description: n.description, type: n.type, updated: n.updated, project: n.project, score, excerpt: excerpt(n.body, q) })
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, Math.max(1, Math.min(50, limit)))
  }

  /**
   * The index an agent gets at the start (engines without Claude Code's own memory): the notes for this folder and the
   * person, as index lines, cut at `budget` characters: notes of this folder first, then feedback and user notes, then
   * the newest. The cut says how many more there are.
   */
  brief({ project = null, budget = LIMITS.index } = {}) {
    const notes = this.notes().filter((n) => fits(n, project, this.home))
    const lines = this.indexLines()
    const rank = (n) => (n.project && project ? 0 : n.type === 'feedback' ? 1 : n.type === 'user' ? 2 : 3)
    const sorted = [...notes].sort((a, b) => rank(a) - rank(b) || String(b.updated ?? '').localeCompare(String(a.updated ?? '')) || b.mtimeMs - a.mtimeMs)
    const out = []
    let size = 0
    let more = 0
    for (const n of sorted) {
      const l = lines.get(n.file) ?? indexLine(n)
      if (size + l.length + 1 > budget) {
        more++
        continue
      }
      out.push(l)
      size += l.length + 1
    }
    return { text: out.join('\n'), shown: out.length, more, total: notes.length }
  }

  /** What the curator looks at: duplicates, notes over the limits, missing types or index lines, paths that are gone. */
  lint({ home = os.homedir() } = {}) {
    const notes = this.notes()
    const lines = this.indexLines()
    const duplicates = []
    for (let i = 0; i < notes.length; i++)
      for (let j = i + 1; j < notes.length; j++) {
        const s = sameFact(notes[i], notes[j])
        if (s >= LIKELY_DUPLICATE) duplicates.push({ a: notes[i].name, b: notes[j].name, score: Math.round(s * 100) / 100 })
      }
    const gonePaths = []
    for (const n of notes) {
      // A note of a project that is not on this machine (its folder is on the other one) is checked there.
      if (n.project && !fs.existsSync(expand(n.project, home))) continue
      for (const m of n.body.matchAll(/`((?:~|\/(?:home|Users|opt|srv|etc|var))\/[^`\s*?]+)`/g)) {
        const from = n.body.lastIndexOf('\n\n', m.index)
        const to = n.body.indexOf('\n\n', m.index)
        if (pathGone(m[1], n.body.slice(from < 0 ? 0 : from, to < 0 ? undefined : to), home)) gonePaths.push({ name: n.name, path: m[1] })
      }
    }
    const indexBytes = Buffer.byteLength(this.indexText())
    return {
      notes: notes.length,
      bytes: notes.reduce((s, n) => s + n.bytes, 0),
      indexBytes,
      indexOver: indexBytes > LIMITS.index,
      duplicates,
      noType: notes.filter((n) => !TYPES.includes(n.type)).map((n) => n.name),
      noDescription: notes.filter((n) => !n.description).map((n) => n.name),
      tooLong: notes.filter((n) => Buffer.byteLength(n.body) > LIMITS.body).map((n) => n.name),
      notInIndex: notes.filter((n) => !lines.has(n.file)).map((n) => n.name),
      indexWithoutNote: [...lines.keys()].filter((f) => !notes.some((n) => n.file === f)),
      oldest: [...notes].sort((a, b) => a.mtimeMs - b.mtimeMs).slice(0, 10).map((n) => ({ name: n.name, updated: n.updated ?? today(n.mtimeMs) })),
      gonePaths,
      secrets: notes.filter((n) => secretIn(`${n.description}\n${n.body}`)).map((n) => n.name),
    }
  }
}

/**
 * A path a note names is gone only when it surely belongs to this machine and is missing here. The memory is shared
 * between the person's computer and the server, so a path of the other machine is not gone: another OS's home
 * (`/Users/…` on Linux, `/home/…` or `~/Library` checks the other way), a paragraph that says it is on the Mac (checked on
 * Linux), or a home path whose top folder does not exist here at all. A path this user may not look at (a root-only
 * file, EACCES) is not gone either.
 */
export const pathGone = (raw, text = '', home = os.homedir(), platform = process.platform) => {
  const mac = platform === 'darwin'
  if (!mac && (/^\/Users\//.test(raw) || /^~\/Library\//.test(raw))) return false
  if (mac && /^\/home\//.test(raw)) return false
  if (!mac && /\b(Mac|MacBook|macOS)\b/.test(text)) return false
  const p = expand(raw, home)
  if (raw.startsWith('~/')) {
    const top = raw.slice(2).split('/')[0]
    if (top && !fs.existsSync(path.join(home, top))) return false
  }
  try {
    fs.statSync(p)
    return false
  } catch (e) {
    return e.code === 'ENOENT' || e.code === 'ENOTDIR'
  }
}

/** A note fits a folder when it has no project, or the folder is that project or inside it. */
const fits = (n, project, home = os.homedir()) => {
  if (!n.project) return true
  if (!project) return false
  const want = expand(project, home)
  const p = expand(n.project, home).replace(/\/$/, '')
  return want === p || want.startsWith(`${p}/`)
}

const excerpt = (body, q) => {
  const flat = body.replace(/\s+/g, ' ')
  const i = q.map((w) => flat.toLowerCase().indexOf(w)).filter((x) => x >= 0).sort((a, b) => a - b)[0] ?? 0
  const from = Math.max(0, i - 60)
  return `${from ? '…' : ''}${flat.slice(from, from + 220)}${from + 220 < flat.length ? '…' : ''}`
}

export const indexLine = (n) => {
  const title = oneLine(n.title || titleOf(n.name))
  return `- [${title}](${n.file ?? `${n.name}.md`}) — ${[...oneLine(n.description)].slice(0, 150).join('')}`
}
const titleOf = (name) => {
  const t = String(name).replace(/[-_]+/g, ' ').trim()
  return t.charAt(0).toUpperCase() + t.slice(1)
}

/** Keeps the last 200 notes in the trash (and none older than 180 days). */
function pruneTrash(dir, now = Date.now()) {
  const items = fs.readdirSync(dir).filter((x) => /^\d+-/.test(x)).sort()
  const old = now - 180 * 24 * 3600_000
  items.forEach((x, i) => {
    if (i < items.length - 200 || Number(x.split('-')[0]) < old) fs.rmSync(path.join(dir, x), { force: true })
  })
}

// ---------- Claude Code: import and adopt ----------

/** Claude Code's own memory folders of this home: autoMemoryDirectory, ~/.claude/memory, every project's memory. */
export function claudeFolders(home = os.homedir(), store = storeDir(home)) {
  const out = []
  const add = (d) => {
    const p = path.resolve(expand(d, home))
    if (p !== path.resolve(store) && fs.existsSync(p) && !out.includes(p)) out.push(p)
  }
  const settings = readJson(path.join(home, '.claude', 'settings.json'), {})
  if (typeof settings.autoMemoryDirectory === 'string') add(settings.autoMemoryDirectory)
  add(LEGACY)
  const projects = path.join(home, '.claude', 'projects')
  if (fs.existsSync(projects)) for (const p of fs.readdirSync(projects).sort()) add(path.join(projects, p, 'memory'))
  return out
}

/**
 * Brings Claude Code's memory into the store: every note there that is new or changed since the last import. A note the
 * store has with the same name: the newer one wins (the older goes to .trash). A note the store forgot after it last
 * changed stays forgotten. The index line Claude Code wrote comes along. State: .imported.json (path → sha1).
 * Returns { imported, updated, skipped, from }.
 */
export function importClaude({ home = os.homedir(), store = new Store(storeDir(home), home), folders = claudeFolders(home, store.dir), now = Date.now(), tz = null } = {}) {
  fs.mkdirSync(store.dir, { recursive: true, mode: 0o700 })
  const stateFile = path.join(store.dir, '.imported.json')
  const state = readJson(stateFile, {})
  const stones = store.tombstones()
  // Which source file each imported note came from (dest file → source path), so two projects' notes of one name do not
  // replace each other.
  const owners = state['\u0000owners'] ?? {}
  const taken = new Set(Object.values(owners))
  const res = { imported: [], updated: [], skipped: 0, secrets: [], renamed: [], from: folders }
  const lines = store.indexLines()
  let index = store.indexText()
  for (const dir of folders) {
    const theirLines = new Map()
    try {
      for (const l of fs.readFileSync(path.join(dir, INDEX), 'utf8').split('\n')) {
        const f = /\]\(([^)\s]+\.md)\)/.exec(l)?.[1]
        if (f && !theirLines.has(f)) theirLines.set(f, l)
      }
    } catch {}
    for (const f of fs.readdirSync(dir).sort()) {
      if (!NOTE_FILE.test(f) || f === INDEX) continue
      const src = path.join(dir, f)
      let st
      try {
        st = fs.lstatSync(src)
      } catch {
        continue
      }
      if (!st.isFile()) continue
      const text = fs.readFileSync(src, 'utf8')
      const sha = sha1(text)
      if (state[src] === sha) {
        res.skipped++
        continue
      }
      state[src] = sha
      const mtime = Math.floor(st.mtimeMs)
      // A secret never comes in: the store goes to every model, Claude Code's own folder only to Anthropic.
      if (secretIn(text)) {
        res.secrets.push(`${src}`)
        continue
      }
      const projectDir = dir.includes(`${path.sep}.claude${path.sep}projects${path.sep}`) ? path.basename(path.dirname(dir)) : null
      // The same name from another folder than the one it came from first: its own name, with the project.
      let fname = f
      if (owners[fname] && owners[fname] !== src) fname = `${f.slice(0, -3)}--${slugOf(projectDir ?? path.basename(dir)) || 'other'}.md`
      if (fname !== f) res.renamed.push(`${f.slice(0, -3)} → ${fname.slice(0, -3)}`)
      if (stones[fname] && stones[fname] >= mtime) {
        res.skipped++
        continue
      }
      const dest = path.join(store.dir, fname)
      const have = fs.existsSync(dest) ? { text: fs.readFileSync(dest, 'utf8'), mtime: Math.floor(fs.statSync(dest).mtimeMs) } : null
      if (have && (sha1(have.text) === sha || have.mtime >= mtime)) {
        res.skipped++
        continue
      }
      if (have) {
        const trash = path.join(store.dir, '.trash')
        fs.mkdirSync(trash, { recursive: true })
        fs.copyFileSync(dest, path.join(trash, `${now}-${fname}`))
      }
      // Claude Code's notes lack the source; a note from a project's folder says which project it came from and only
      // matters there (its folder, when the encoded name still leads to one).
      const { meta, body } = parseNote(text)
      const project = meta.project ?? (projectDir ? projectPath(projectDir, home) : null)
      const out = renderNote({ name: fname.slice(0, -3), description: meta.description || firstLine(body), type: TYPES.includes(meta.type) ? meta.type : 'reference', updated: meta.updated ?? today(mtime, tz), source: meta.source ?? `claude-code${projectDir ? `:${projectDir}` : ''}`, project }, body)
      writeAtomic(dest, out, mtime)
      owners[fname] = src
      taken.add(src)
      if (stones[fname]) delete stones[fname]
      ;(have ? res.updated : res.imported).push(fname.slice(0, -3))
      if (!lines.has(fname)) {
        const theirs = fname === f ? theirLines.get(f) : null
        const line = theirs ?? indexLine({ name: fname.slice(0, -3), file: fname, description: meta.description || firstLine(body) })
        index = `${index.replace(/\n*$/, index ? '\n' : '')}${line}\n`
        lines.set(fname, line)
      }
    }
  }
  if (index !== store.indexText()) writeAtomic(path.join(store.dir, INDEX), index)
  state['\u0000owners'] = owners
  writeAtomic(stateFile, JSON.stringify(state, null, 2))
  writeAtomic(path.join(store.dir, '.tombstones.json'), JSON.stringify(stones, null, 2))
  store.reindex()
  return res
}
// ---------- Codex and Antigravity: import ----------
// Their own memories come into the same store as Claude Code's, so the three are treated alike. Neither keeps notes in
// the store's format: each item is turned into one note here. Both formats are read defensively (Codex documents the
// folders, not the files; Antigravity documents neither), and an item that does not parse is skipped, never an error.

/** Codex's memory folders (CODEX_HOME, else ~/.codex): memories_v2 for a fresh home, memories when that already exists. */
export function codexFolders(home = os.homedir(), env = process.env) {
  const base = env.CODEX_HOME ? expand(env.CODEX_HOME, home) : path.join(home, '.codex')
  return ['memories_v2', 'memories'].map((d) => path.join(base, d)).filter((d) => fs.existsSync(path.join(d, INDEX)) || fs.existsSync(path.join(d, 'memory_summary.md')))
}

/** Antigravity's Knowledge Items folders (the IDE's, and the CLI's when it gets one). */
export function antigravityFolders(home = os.homedir()) {
  return [path.join(home, '.gemini', 'antigravity', 'knowledge'), path.join(home, '.gemini', 'antigravity-cli', 'knowledge')].filter((d) => fs.existsSync(d))
}

const clip = (body) => (body.length > LIMITS.body ? `${body.slice(0, LIMITS.body - 20).trimEnd()}\n\n(shortened)` : body)
const sectionOf = (text, heading) => {
  const m = new RegExp(`^## ${heading}\\s*$([\\s\\S]*?)(?=^#{1,2} |(?![\\s\\S]))`, 'mi').exec(text)
  return m ? m[1].trim() : ''
}

/** Codex: one note per "# Task Group" of MEMORY.md, and the profile and preferences of memory_summary.md / MEMORY.md.
 * A group's folder (applies_to: cwd=…) is kept as ~/… under the home, as Claude Code's project notes are, so the note
 * fits the same project on another computer or the server after memory sync. */
export function codexItems(dir, home = os.homedir()) {
  const items = []
  const read = (f) => {
    try {
      const p = path.join(dir, f)
      return { text: fs.readFileSync(p, 'utf8'), mtime: Math.floor(fs.statSync(p).mtimeMs), src: p }
    } catch {
      return null
    }
  }
  const mem = read(INDEX)
  const sum = read('memory_summary.md')
  if (mem) {
    for (const block of mem.text.split(/^(?=# Task Group:)/m)) {
      const title = /^# Task Group:\s*(.+)$/m.exec(block)?.[1]?.trim()
      if (!title) continue
      const scope = /^scope:\s*(.+)$/m.exec(block)?.[1]?.trim()
      const cwd = /^applies_to:.*?cwd=([^;\s]+)/m.exec(block)?.[1]
      const body = block.replace(/^# Task Group:.*\n?/, '').replace(/^### rollout_summary_files[\s\S]*?(?=^#{1,3} |(?![\s\S]))/gm, '').trim()
      const sub = noteName(title)
      if (!sub) continue
      items.push({ key: `${mem.src}#${title}`, name: `codex-${sub}`, ...(sub === slugOf(title) ? {} : { title }), type: 'project', description: scope || title, body, mtime: mem.mtime, project: cwd && path.isAbsolute(cwd) ? homeRelative(cwd, home) : null })
    }
  }
  const profile = [sum && sectionOf(sum.text, 'User Profile'), mem && sectionOf(mem.text, 'User Profile')].filter(Boolean).join('\n')
  if (profile) items.push({ key: `${dir}#profile`, name: 'codex-user-profile', type: 'user', description: 'Who the user is, as Codex learned it', body: profile, mtime: Math.max(sum?.mtime ?? 0, mem?.mtime ?? 0), project: null })
  const prefs = [sum && sectionOf(sum.text, 'User preferences'), mem && sectionOf(mem.text, 'User preferences')].filter(Boolean).join('\n')
  if (prefs) items.push({ key: `${dir}#preferences`, name: 'codex-user-preferences', type: 'feedback', description: 'How the user wants agents to work, as Codex learned it', body: prefs, mtime: Math.max(sum?.mtime ?? 0, mem?.mtime ?? 0), project: null })
  return items
}

/** Antigravity: one note per Knowledge Item folder (metadata.json + artifacts/*.md). */
export function antigravityItems(dir) {
  const items = []
  for (const id of fs.readdirSync(dir).sort()) {
    const ki = path.join(dir, id)
    try {
      if (!fs.lstatSync(ki).isDirectory()) continue
    } catch {
      continue
    }
    const meta = readJson(path.join(ki, 'metadata.json'), {})
    const art = path.join(ki, 'artifacts')
    const files = fs.existsSync(art) ? fs.readdirSync(art).filter((f) => f.endsWith('.md')).sort() : []
    let mtime = 0
    const parts = []
    for (const f of files) {
      const p = path.join(art, f)
      try {
        if (!fs.lstatSync(p).isFile()) continue
        parts.push(fs.readFileSync(p, 'utf8').trim())
        mtime = Math.max(mtime, Math.floor(fs.statSync(p).mtimeMs))
      } catch {}
    }
    const body = parts.filter(Boolean).join('\n\n')
    const str = (...k) => k.map((x) => meta[x]).find((v) => typeof v === 'string' && v.trim())?.trim()
    const title = str('title', 'name') ?? id
    if (!body && !str('summary', 'description')) continue
    try {
      mtime = Math.max(mtime, Math.floor(fs.statSync(path.join(ki, 'metadata.json')).mtimeMs))
    } catch {}
    const sub = noteName(title) || noteName(id)
    if (!sub) continue
    items.push({ key: ki, name: `antigravity-${sub}`, ...(sub === slugOf(title) ? {} : { title }), type: 'reference', description: str('summary', 'description') ?? title, body: body || str('summary', 'description'), mtime: mtime || Date.now(), project: null })
  }
  return items
}

/**
 * Brings Codex's and Antigravity's own memories into the store, like importClaude: a new or changed item becomes or
 * updates its note, a note forgotten after the item last changed stays forgotten, a secret never comes in, and a note the
 * store has with a newer change wins. State in .imported.json under each item's key.
 */
export function importOthers({ home = os.homedir(), store = new Store(storeDir(home), home), env = process.env, now = Date.now(), tz = null } = {}) {
  const sources = [
    ...codexFolders(home, env).map((d) => ({ from: d, source: 'codex', items: () => codexItems(d, home) })),
    ...antigravityFolders(home).map((d) => ({ from: d, source: 'antigravity', items: () => antigravityItems(d) })),
  ]
  const res = { imported: [], updated: [], skipped: 0, secrets: [], renamed: [], from: sources.map((s) => s.from) }
  if (!sources.length) return res
  fs.mkdirSync(store.dir, { recursive: true, mode: 0o700 })
  const stateFile = path.join(store.dir, '.imported.json')
  const state = readJson(stateFile, {})
  const stones = store.tombstones()
  const lines = store.indexLines()
  let index = store.indexText()
  for (const s of sources) {
    let items = []
    try {
      items = s.items()
    } catch {
      continue
    }
    for (const it of items) {
      if (!it.name || !NOTE_FILE.test(`${it.name}.md`)) continue
      const text = `${it.description}\n${it.body}`
      const sha = sha1(`${it.name}\n${text}`)
      const key = `${s.source}:${it.key}`
      if (state[key] === sha) {
        res.skipped++
        continue
      }
      state[key] = sha
      if (secretIn(text)) {
        res.secrets.push(it.key)
        continue
      }
      const fname = `${it.name}.md`
      if (stones[fname] && stones[fname] >= it.mtime) {
        res.skipped++
        continue
      }
      const dest = path.join(store.dir, fname)
      const have = fs.existsSync(dest) ? { text: fs.readFileSync(dest, 'utf8'), mtime: Math.floor(fs.statSync(dest).mtimeMs) } : null
      if (have && have.mtime >= it.mtime) {
        res.skipped++
        continue
      }
      if (have) {
        const trash = path.join(store.dir, '.trash')
        fs.mkdirSync(trash, { recursive: true })
        fs.copyFileSync(dest, path.join(trash, `${now}-${fname}`))
      }
      const description = oneLine(it.description).slice(0, LIMITS.description)
      writeAtomic(dest, renderNote({ name: it.name, description, type: it.type, updated: today(it.mtime, tz), source: s.source, project: it.project }, clip(it.body.trim())), it.mtime)
      if (stones[fname]) delete stones[fname]
      ;(have ? res.updated : res.imported).push(it.name)
      if (!lines.has(fname)) {
        const title = it.title ? [...oneLine(it.title)].slice(0, 80).join('') : undefined
        const line = indexLine({ name: it.name, file: fname, title, description })
        index = `${index.replace(/\n*$/, index ? '\n' : '')}${line}\n`
        lines.set(fname, line)
      }
    }
  }
  if (index !== store.indexText()) writeAtomic(path.join(store.dir, INDEX), index)
  writeAtomic(stateFile, JSON.stringify(state, null, 2))
  writeAtomic(path.join(store.dir, '.tombstones.json'), JSON.stringify(stones, null, 2))
  store.reindex()
  return res
}

/** Every model's own memory into the store: Claude Code's, Codex's and Antigravity's (results added up). */
export function importAll({ home = os.homedir(), store = new Store(storeDir(home), home), env = process.env, now = Date.now(), tz = null } = {}) {
  const a = importClaude({ home, store, now, tz })
  const b = importOthers({ home, store, env, now, tz })
  return { imported: [...a.imported, ...b.imported], updated: [...a.updated, ...b.updated], skipped: a.skipped + b.skipped, secrets: [...a.secrets, ...b.secrets], renamed: [...a.renamed, ...b.renamed], from: [...a.from, ...b.from] }
}

/**
 * The folder of a Claude Code project from its folder name in ~/.claude/projects (the path with every character but
 * letters and digits made "-"): walks the disk from / and takes the parts that exist. null when no folder fits (then the note stays for all).
 */
export function projectPath(encoded, home = os.homedir()) {
  if (!/^-/.test(encoded)) return null
  const parts = encoded.slice(1).split('-')
  const walk = (dir, i) => {
    if (i === parts.length) return dir
    // Claude Code writes every character but letters and digits as "-" (a space, "_", "@"): the folders here that read so.
    let here = []
    try {
      here = fs.readdirSync(dir)
    } catch {}
    for (let j = parts.length; j > i; j--) {
      const seg = parts.slice(i, j)
      // A part with "-" or "." inside (a hidden folder "-.x" shows as "--x"): try both joins.
      const same = here.filter((x) => x.replace(/[^A-Za-z0-9]/g, '-') === seg.join('-'))
      for (const name of new Set([seg.join('-'), seg.join('.'), seg[0] === '' ? `.${seg.slice(1).join('-')}` : null, ...same].filter(Boolean))) {
        const next = path.join(dir, name)
        try {
          if (fs.statSync(next).isDirectory()) {
            const r = walk(next, j)
            if (r) return r
          }
        } catch {}
      }
    }
    return null
  }
  const found = walk('/', 0)
  return found ? homeRelative(found, home) : null
}
/** A folder under the home as ~/…; others as they are. */
const homeRelative = (p, home) => (p === home || p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p)
const firstLine = (body) => oneLine(body.split('\n').find((l) => l.trim()) ?? '').replace(/^[#>*-]+\s*/, '').slice(0, 150)

/**
 * Claude Code outside Taskdesk (a terminal on this computer) uses the store too: ~/.claude/settings.json's
 * autoMemoryDirectory points at it. Only when it is unset or one of Claude Code's own folders (never another folder the
 * person chose). The settings file before goes to settings.json.before-taskdesk-memory once.
 * Returns { changed, from }.
 */
export function adoptClaude({ home = os.homedir(), store = STORE_SETTING } = {}) {
  const file = path.join(home, '.claude', 'settings.json')
  const settings = readJson(file, null)
  if (settings === null && fs.existsSync(file)) return { changed: false, from: null, why: 'settings.json is not valid JSON' }
  const s = settings ?? {}
  const from = typeof s.autoMemoryDirectory === 'string' ? s.autoMemoryDirectory : null
  if (from === store || (from && path.resolve(expand(from, home)) === path.resolve(expand(store, home)))) return { changed: false, from }
  const own = !from || from === LEGACY || path.resolve(expand(from, home)) === path.resolve(home, '.claude', 'memory')
  if (!own) return { changed: false, from, why: 'autoMemoryDirectory points at a folder of your own; Taskdesk leaves it' }
  const backup = `${file}.before-taskdesk-memory`
  if (fs.existsSync(file) && !fs.existsSync(backup)) fs.copyFileSync(file, backup)
  writeAtomic(file, `${JSON.stringify({ ...s, autoMemoryDirectory: store }, null, 2)}\n`)
  return { changed: true, from }
}

/** The store as Claude Code's setting names it: TASKDESK_MEMORY_DIR when set, else ~/.taskdesk/memory. */
export const storeSetting = (env = process.env) => env.TASKDESK_MEMORY_DIR || STORE_SETTING

/**
 * Undoes adoptClaude (the person picked "each model its own" or "off"): autoMemoryDirectory goes back to what it was
 * before (the backup's value), or away. Only when it still points at the store. Returns { changed, to }.
 */
export function unadoptClaude({ home = os.homedir(), store = STORE_SETTING } = {}) {
  const file = path.join(home, '.claude', 'settings.json')
  const s = readJson(file, null)
  if (!s || typeof s.autoMemoryDirectory !== 'string') return { changed: false, to: null }
  if (path.resolve(expand(s.autoMemoryDirectory, home)) !== path.resolve(expand(store, home))) return { changed: false, to: s.autoMemoryDirectory }
  const before = readJson(`${file}.before-taskdesk-memory`, {})
  const next = { ...s }
  if (typeof before.autoMemoryDirectory === 'string') next.autoMemoryDirectory = before.autoMemoryDirectory
  else delete next.autoMemoryDirectory
  writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`)
  return { changed: true, to: next.autoMemoryDirectory ?? null }
}

// ---------- the command line (`taskdesk memory <op> --json`, input as JSON on stdin) ----------

/** One operation for the server (server/memory.ts). Every answer is JSON-safe. */
export function runOp(op, input = {}, { home = os.homedir(), dir = null } = {}) {
  const store = new Store(dir ? expand(dir, home) : storeDir(home), home)
  switch (op) {
    case 'list':
      return { dir: store.dir, notes: store.notes().map(({ body, ...n }) => n), lint: store.lint({ home }), trash: store.trash().slice(0, 50) }
    case 'get':
      return store.get(input.name)
    case 'search':
      return store.search(input.query ?? '', { limit: input.limit, project: input.project ?? null })
    case 'brief':
      return store.brief({ project: input.project ?? null, budget: input.budget })
    case 'save':
      return store.save(input, { tz: input.tz ?? null })
    case 'forget':
      return store.forget(input.name)
    case 'restore':
      return store.restore(input.name)
    case 'reindex':
      return { index: store.reindex() }
    case 'lint':
      return store.lint({ home })
    case 'import': {
      const res = importAll({ home, store, tz: input.tz ?? null })
      if (input.adopt) res.adopt = adoptClaude({ home, store: storeSetting() })
      return res
    }
    case 'adopt':
      return adoptClaude({ home, store: storeSetting() })
    case 'unadopt':
      return unadoptClaude({ home, store: storeSetting() })
    default:
      throw new Error(`unknown memory operation: ${op}`)
  }
}
