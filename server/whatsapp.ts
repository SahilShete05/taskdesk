// WhatsApp: a person talks to their Taskdesk agent from WhatsApp, like a personal assistant in a chat.
// The person gives Taskdesk a number of its own (a second SIM, an eSIM, a WhatsApp Business number) and links it to
// Taskdesk as a WhatsApp linked device (Baileys, the WhatsApp Web protocol; QR code or pairing code). Taskdesk then
// reads that number's chats, but only messages from the numbers on the person's allowlist reach an agent; every other
// sender, group, status or channel is ignored without an answer.
//
// One task is the chat: the first message starts a task (`channel: 'whatsapp'`, title "WhatsApp"), later messages go
// to it as replies (voice notes are transcribed like the app's voice messages, photos and files are attached by path).
// What the agent writes in that task goes back to WhatsApp: its text, its question cards (options as numbers; "2"
// picks option 2), its done cards (next steps as numbers), errors. "/new" starts a fresh chat task, "/stop" stops the
// agent. The task is a normal Taskdesk task: the same tools, connectors, browser and schedules (a scheduled run's
// message reaches WhatsApp too).
//
// Data per person: <data>/whatsapp/<person>/config.json (allowlist, the chat task) and auth/ (the linked-device keys,
// 0700). Only the person changes the allowlist and makes invites, never an agent (both are doors to everything their
// agents can do). Routes: routes/whatsapp.ts.
//
// The chat itself (the chat task, cards as numbered choices, commands, the outgoing messages) is shared with the other
// messengers: channels.ts. This file only links the number, receives and sends.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import type { Ctx } from './ctx.ts';
import { DATA_DIR, type ChatEvent } from './store.ts';
import { backfill } from './chatlog.ts';
import { chatTaskId, inbound, inOrder, newChat as newChatCore, outgoingMd, registerChannel, saveFile, say, startChannels, toChatText, type Channel } from './channels.ts';
import { MEDIA_MAX, readMediaFor, uploadsDir } from './routes/media.ts';
import { getPerson } from './people.ts';
import { setAside } from './setaside.ts';

type Baileys = typeof import('baileys');
type Socket = ReturnType<Baileys['makeWASocket']>;
type WAMessage = import('baileys').WAMessage;

export type WaState = 'off' | 'linking' | 'connecting' | 'connected';
export type WaConfig = {
  /** Numbers (digits only, with country code) whose messages reach the agent. */
  allow: string[];
  /** The chat task (null: the next message starts one). */
  taskId?: string | null;
  /** The chat the agent's messages go to (the last allowed sender's jid). */
  replyTo?: string | null;
  /** The linked account whose profile picture Taskdesk already set to its icon. */
  avatar?: string | null;
  /** On the line's owner: other people of this server who write to the same number, by their number. Each of them
   *  talks to their own agent (their own task, their own access), never to the owner's. */
  guests?: Record<string, string>;
  /** On the line's owner: one-time codes that let a person's number join (`invite`), until a time (ms). */
  invites?: Record<string, { person: string; until: number }>;
  /** On a guest: the person whose linked number carries their chat. */
  line?: string | null;
  /** The chat's own folder for the files the agent keeps for it (threads.md, reminders, lists), inside the person's
   *  home: relative to it or "~/…" (default NOTES_DEFAULT). Set it in config.json; see docs/whatsapp.md. */
  notes?: string | null;
};
/** Cheap state for lists and the setup checklist (GET /api/whatsapp): no QR code, the own number masked. */
export type WaSummary = { available: boolean; linked: boolean; state: WaState; number: string | null; allowed: number };
export type WaStatus = { available: boolean; state: WaState; number: string | null; allow: string[]; taskId: string | null; notes: string; line?: string | null; qr?: string; qrText?: string; qrFile?: string; code?: string; error?: string };

const ROOT = path.join(DATA_DIR, 'whatsapp');
/** The chat's folder in the person's home when config.json names none (`notes`). */
export const NOTES_DEFAULT = '.claude/wa';

/** Whether this server runs the WhatsApp chat at all (TASKDESK_WHATSAPP=off, or a demo instance: no). */
export const whatsappAvailable = () => process.env.TASKDESK_WHATSAPP !== 'off' && process.env.TASKDESK_DEMO !== '1';
const keyOf = (person: string | null) => (person && /^[a-z0-9_-]+$/i.test(person) ? person : 'local');
const dirOf = (person: string | null) => path.join(ROOT, keyOf(person));
const authDir = (person: string | null) => path.join(dirOf(person), 'auth');
const configFile = (person: string | null) => path.join(dirOf(person), 'config.json');

// ---------- pure helpers (tested in whatsapp.test.ts) ----------

/** A phone number as WhatsApp keys it: digits with the country code ("+1 555 …" and "001555…" → "1555…"). */
export function normalizeNumber(raw: unknown): string | null {
  let d = String(raw ?? '').trim();
  // "+49 (0) 170": the zero in brackets is dialled inside the country only.
  if (/^(\+|00)/.test(d)) d = d.replace(/\(\s*0\s*\)/, '');
  d = d.replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  d = d.replace(/\D/g, '');
  return /^[1-9]\d{6,14}$/.test(d) ? d : null;
}

/** The phone number of a personal jid ("1555…@s.whatsapp.net", also with a device ":3"), else null (a group, a LID). */
export function numberOfJid(jid: string | null | undefined): string | null {
  const m = /^(\d+)(?::\d+)?@s\.whatsapp\.net$/.exec(jid ?? '');
  return m ? m[1] : null;
}

/** Whether a message is a 1:1 chat message from someone else (not a group, status, channel, broadcast or our own). */
export function isDirect(key: { remoteJid?: string | null; fromMe?: boolean | null }): boolean {
  const j = key.remoteJid ?? '';
  return !key.fromMe && (j.endsWith('@s.whatsapp.net') || j.endsWith('@lid'));
}

/** The sender's number of a 1:1 message: the jid itself or its phone-number twin (WhatsApp may key chats by LID). */
export async function senderNumber(key: { remoteJid?: string | null; remoteJidAlt?: string | null; senderPn?: string | null }, lidToPn?: (lid: string) => string | null | Promise<string | null>): Promise<string | null> {
  for (const j of [key.remoteJid, key.remoteJidAlt, key.senderPn]) {
    const n = numberOfJid(j);
    if (n) return n;
  }
  const lid = [key.remoteJid, key.remoteJidAlt].find((j) => j?.endsWith('@lid'));
  // Baileys 7 answers the LID lookup with a promise: wait for it, else every LID sender looks unknown.
  return lid && lidToPn ? numberOfJid(await lidToPn(lid)) : null;
}

/** Markdown as WhatsApp shows it: **bold** → *bold*, headings bold, [label](url) → label (url), no html. */
export const toWhatsApp = toChatText;

/** What an event of the chat task sends to WhatsApp (null: nothing). */
export function outgoing(ev: ChatEvent): { text: string; media: string[] } | null {
  const o = outgoingMd(ev);
  return o ? { text: toWhatsApp(o.text), media: o.media } : null;
}

// The shared chat core, here too for the callers and tests from before channels.ts.
export { picks, routeReply, openAsk, openDone, replyRef, react, sendText, notifyChat as notifyWhatsApp } from './channels.ts';

/** A number shown without giving it away: country code start and the last 3 digits ("+15 ••• 100"). */
export function maskNumber(n: string | null | undefined): string | null {
  const d = normalizeNumber(n);
  return d ? `+${d.slice(0, 2)} ••• ${d.slice(-3)}` : null;
}

/** The chat's folder (`notes` in config.json) as an absolute path inside `home`. Anything that leaves the home ("..",
 *  another absolute path) falls back to the default: the service reads threads.md from there into the agent's context. */
export function notesDir(notes: string | null | undefined, home: string): string {
  const fallback = path.join(home, NOTES_DEFAULT);
  if (!notes || typeof notes !== 'string') return fallback;
  const rel = notes.startsWith('~/') ? notes.slice(2) : notes === '~' ? '' : notes;
  const abs = path.resolve(home, rel);
  return abs === home || abs.startsWith(home.endsWith('/') ? home : `${home}/`) ? abs : fallback;
}

/** The chat's folder of a person, for the session start (runner.ts). */
export const chatNotesDir = (person: string | null, home: string) => notesDir(readConfig(person).notes, home);
/** The same folder as the agent's prompt names it: "~/…" (its home on any place). */
export const chatNotesShown = (person: string | null, home: string) => `~/${path.relative(home, chatNotesDir(person, home)) || '.'}`.replace(/\/\.$/, '');

// ---------- config ----------

export function readConfig(person: string | null): WaConfig {
  const file = configFile(person);
  try {
    const c = JSON.parse(fs.readFileSync(file, 'utf8')) as WaConfig;
    if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Error('not an object');
    return { allow: Array.isArray(c.allow) ? c.allow.map(normalizeNumber).filter((x): x is string => !!x) : [], taskId: c.taskId ?? null, replyTo: c.replyTo ?? null, avatar: c.avatar ?? null, guests: c.guests ?? {}, invites: c.invites ?? {}, line: c.line ?? null, notes: typeof c.notes === 'string' ? c.notes : null };
  } catch (e) {
    // Only a missing file is a first start; a file that does not read is kept aside, not saved over.
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') setAside(file, e);
    return { allow: [] };
  }
}

function writeConfig(person: string | null, patch: Partial<WaConfig>) {
  const next = { ...readConfig(person), ...patch };
  fs.mkdirSync(dirOf(person), { recursive: true, mode: 0o700 });
  const tmp = `${configFile(person)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, configFile(person));
  return next;
}

/** The person sets who may write to their agent (the route refuses agents). */
export function setAllow(ctx: Ctx, numbers: unknown): WaConfig {
  if (ctx.actor.kind === 'agent' || ctx.via) throw new Error('Only the person changes who may write to their agent.');
  const list = (Array.isArray(numbers) ? numbers : [numbers]).map(normalizeNumber);
  if (list.some((x) => !x)) throw new Error('Write each number with its country code, e.g. +1 555 0100.');
  // The linked number cannot write to itself: a person who adds it has linked their own WhatsApp by mistake.
  const own = ownNumber(ctx.person, conns.get(keyOf(ctx.person))?.sock);
  if (own && list.includes(own)) throw new Error(OWN_NUMBER_ALLOW);
  return writeConfig(ctx.person, { allow: [...new Set(list as string[])] });
}

/** A one-time code (24 h) that lets another person of this server join the owner's WhatsApp number: they send it from
 *  their own WhatsApp, and from then on their messages go to their own agent. Only the line's owner, never an agent:
 *  a code lets a number into another person's agent, so it is a door like the allowlist. */
export function invite(ctx: Ctx, guest: unknown, valid = 24 * 3600_000): { code: string; until: number } {
  if (ctx.actor.kind === 'agent' || ctx.via) throw new Error('Only the person invites someone to their WhatsApp number.');
  if (typeof guest !== 'string' || !/^[a-z0-9_-]+$/i.test(guest) || guest === ctx.person) throw new Error('Name the person to invite.');
  const code = `TD-${randomBytes(4).toString('hex').toUpperCase()}`;
  const until = Date.now() + valid;
  const cfg = readConfig(ctx.person);
  const live = Object.fromEntries(Object.entries(cfg.invites ?? {}).filter(([, v]) => v.until > Date.now()));
  writeConfig(ctx.person, { invites: { ...live, [code]: { person: guest, until } } });
  return { code, until };
}

/** Who a message on the owner's line is for: the owner, a guest (their own agent), a guest joining with a code, or nobody. */
export function whoWrites(cfg: WaConfig, owner: string | null, from: string, text: string, now = Date.now()): { person: string | null; joined?: boolean } | null {
  if (cfg.allow.includes(from)) return { person: owner };
  const guest = cfg.guests?.[from];
  if (guest) return { person: guest };
  const code = /\bTD-[0-9A-F]{8}\b/i.exec(text)?.[0]?.toUpperCase();
  const inv = code ? cfg.invites?.[code] : undefined;
  return inv && inv.until > now ? { person: inv.person, joined: true } : null;
}

// ---------- the connection ----------

type Conn = { sock: Socket | null; state: WaState; /** A new link (from link()) until it first opens, also across the restart after the scan. */ fresh?: boolean; qr?: string; qrFile?: string; code?: string; error?: string; retry?: NodeJS.Timeout; tries: number; stopped?: boolean };
const conns = new Map<string, Conn>();
/** The link QR's file goes when the link ends (status() makes it while linking). */
function dropQrFile(c: Conn) {
  if (c.qrFile) fs.rmSync(c.qrFile, { force: true });
  c.qrFile = undefined;
}
const sent = new Map<string, unknown>(); // message id → content, for WhatsApp's retry requests
let lib: Baileys | null = null;
const load = async () => (lib ??= await import('baileys'));
export function setBaileysForTest(mock: Baileys | null): void {
  lib = mock;
}

const quiet = {
  level: 'silent',
  child() {
    return quiet;
  },
  trace() {},
  debug() {},
  info() {},
  warn() {},
  error(obj: unknown, msg?: string) {
    if (process.env.TASKDESK_WA_DEBUG) console.error('[whatsapp]', msg ?? '', obj);
  },
};

const linked = (person: string | null) => fs.existsSync(path.join(authDir(person), 'creds.json'));

/** The number Taskdesk is linked as (from the saved keys). */
function ownNumber(person: string | null, sock?: Socket | null): string | null {
  const id = sock?.user?.id;
  if (id) return numberOfJid(id.replace(/:\d+@/, '@'));
  try {
    const creds = JSON.parse(fs.readFileSync(path.join(authDir(person), 'creds.json'), 'utf8')) as { me?: { id?: string } };
    return creds.me?.id ? numberOfJid(creds.me.id.replace(/:\d+@/, '@')) : null;
  } catch {
    return null;
  }
}

/** Whether the person's WhatsApp link is up (their chat's messages reach them there). */
export const whatsappLive = (person: string | null) => conns.get(keyOf(readConfig(person).line ?? person))?.state === 'connected';

export async function status(person: string | null): Promise<WaStatus> {
  const c = conns.get(keyOf(person));
  const cfg = readConfig(person);
  const notes = cfg.notes ? (cfg.notes.startsWith('~') || cfg.notes.startsWith('/') ? cfg.notes : `~/${cfg.notes}`) : `~/${NOTES_DEFAULT}`;
  const out: WaStatus = { available: whatsappAvailable(), state: c?.state ?? 'off', number: ownNumber(person, c?.sock), allow: cfg.allow, taskId: chatTaskId(person), notes, ...(cfg.line ? { line: cfg.line } : {}) };
  if (c?.error) out.error = c.error;
  if (c?.state === 'linking' && c.qr) {
    // `qrText`: what the code holds, so the web app draws it itself (web/QrCode.tsx: sharp, full screen); `qr` stays for
    // older apps. Error correction L and the standard quiet zone of 4 modules: fewer, bigger modules, it is on a screen.
    out.qrText = c.qr;
    out.qr = await QRCode.toDataURL(c.qr, { errorCorrectionLevel: 'L', margin: 4, width: 360 });
    // A file too, so an agent can show it on a card (media under <data>/uploads is servable).
    const dir = path.join(uploadsDir(person), 'whatsapp');
    fs.mkdirSync(dir, { recursive: true });
    // An unguessable name, one per link: the link QR is a sign-in to this WhatsApp account. Each call overwrites it (temp file + rename), so a card's
    // path stays valid; the link's end removes it (dropQrFile).
    if (!c.qrFile) {
      const own = `link-${keyOf(person)}-`;
      const stale = (f: string) => f === `link-${keyOf(person)}.png` || (f.startsWith(own) && /^[0-9a-f]{24}\.png$/.test(f.slice(own.length)));
      for (const f of fs.readdirSync(dir)) if (stale(f)) fs.rmSync(path.join(dir, f), { force: true });
      c.qrFile = path.join(dir, `${own}${randomBytes(12).toString('hex')}.png`);
    }
    const target = c.qrFile;
    const tmp = `${target}.${randomBytes(4).toString('hex')}.tmp`;
    await QRCode.toFile(tmp, c.qr, { errorCorrectionLevel: 'L', margin: 4, width: 480, type: 'png' });
    // The link may have ended while it was written: then the file must not come back.
    if (c.qrFile === target) {
      fs.renameSync(tmp, target);
      out.qrFile = target;
    } else fs.rmSync(tmp, { force: true });
  }
  if (c?.state === 'linking' && c.code) out.code = c.code;
  return out;
}

/** The cheap state (GET /api/whatsapp): no QR code, nothing written, the own number masked. A guest on someone's
 *  line counts as linked while that line is. */
export function summary(person: string | null): WaSummary {
  if (!whatsappAvailable()) return { available: false, linked: false, state: 'off', number: null, allowed: 0 };
  const cfg = readConfig(person);
  const line = cfg.line ?? person;
  const c = conns.get(keyOf(line));
  return { available: true, linked: linked(line), state: c?.state ?? 'off', number: maskNumber(ownNumber(line, c?.sock)), allowed: cfg.allow.length };
}

/** Why the own WhatsApp cannot be the linked one: the person writes from it, and a WhatsApp account cannot chat with
 *  itself. Taskdesk needs an account of its own with a second number (e.g. WhatsApp Business as a second app). */
export const OWN_NUMBER_LINK = "That is your own WhatsApp number. Taskdesk needs a WhatsApp account of its own with a second number: you write to it from your own WhatsApp. Install WhatsApp Business as a second app, register it with a second number and link that account instead.";
export const OWN_NUMBER_ALLOW = 'That is the number Taskdesk is linked to. Add the number you write from, your own WhatsApp.';
/** The linked number is one the person writes from (their own WhatsApp): refuse it before or right after the link. */
export const isOwnNumber = (cfg: WaConfig, n: string | null | undefined) => !!n && cfg.allow.includes(n);

/** Starts the link (shows a QR code; with `phone` also an 8-character pairing code for that number). */
export async function link(person: string | null, phone?: unknown): Promise<WaStatus> {
  if (!whatsappAvailable()) throw new Error('WhatsApp is off on this server (TASKDESK_WHATSAPP=off).');
  const key = keyOf(person);
  const old = conns.get(key);
  if (old?.state === 'connected') return status(person);
  const pair = phone === undefined || phone === '' ? null : normalizeNumber(phone);
  if (phone !== undefined && phone !== '' && !pair) throw new Error('Write the agent number with its country code, e.g. +1 555 0100.');
  if (isOwnNumber(readConfig(person), pair)) throw new Error(OWN_NUMBER_LINK);
  if (old?.sock && old.state === 'linking' && !pair) return status(person);
  // A device that is linked and only reconnects keeps its keys.
  if (old?.state === 'connecting' && old.tries < 3) return status(person);
  // Otherwise this is a new link: keys left from a link that was never finished (a code that ran out) would make
  // WhatsApp refuse the connection, so the link starts clean.
  if (old) {
    old.stopped = true;
    dropQrFile(old);
    clearTimeout(old.retry);
    old.sock?.end(undefined);
    conns.delete(keyOf(person));
  }
  fs.rmSync(authDir(person), { recursive: true, force: true });
  await connect(person, { pair, fresh: true });
  // Wait a moment for the QR code (or the pairing code) to arrive.
  for (let i = 0; i < 40; i++) {
    const c = conns.get(key);
    if (!c || c.state === 'connected' || c.error || (pair ? c.code : c.qr)) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  return status(person);
}

/** Logs the linked device out and forgets its keys. */
export async function unlink(person: string | null): Promise<WaStatus> {
  const key = keyOf(person);
  const c = conns.get(key);
  if (c) {
    c.stopped = true;
    dropQrFile(c);
    clearTimeout(c.retry);
    await c.sock?.logout().catch(() => {});
    c.sock?.end(undefined);
  }
  conns.delete(key);
  fs.rmSync(authDir(person), { recursive: true, force: true });
  return status(person);
}

/** Forgets the chat task: the next message starts a fresh one. */
export const newChat = newChatCore;

async function connect(person: string | null, opts: { pair?: string | null; fresh?: boolean } = {}) {
  const key = keyOf(person);
  const B = await load();
  const prev = conns.get(key);
  if (prev) {
    prev.stopped = true;
    dropQrFile(prev);
    clearTimeout(prev.retry);
    prev.sock?.end(undefined);
  }
  const conn: Conn = { sock: null, state: linked(person) ? 'connecting' : 'linking', tries: prev?.tries ?? 0, fresh: opts.fresh ?? prev?.fresh };
  conns.set(key, conn);
  fs.mkdirSync(authDir(person), { recursive: true, mode: 0o700 });
  const { state, saveCreds } = await B.useMultiFileAuthState(authDir(person));
  if (conn.stopped) return;
  let version: [number, number, number] | undefined;
  try {
    version = (await B.fetchLatestWaWebVersion({})).version as [number, number, number];
  } catch {
    // the library's own version
  }
  if (conn.stopped) return;
  const sock = B.makeWASocket({
    auth: { creds: state.creds, keys: B.makeCacheableSignalKeyStore(state.keys, quiet as never) },
    logger: quiet as never,
    browser: B.Browsers.ubuntu('Taskdesk'),
    markOnlineOnConnect: false,
    // A link waits up to 5 min for the scan or the pairing code (the default QR rounds end after about a minute).
    qrTimeout: 300_000,
    syncFullHistory: false,
    ...(version ? { version } : {}),
    getMessage: async (k) => sent.get(k.id ?? '') as never,
  });
  conn.sock = sock;
  sock.ev.on('creds.update', () => {
    if (!conn.stopped) void saveCreds();
  });
  let asked = false;
  sock.ev.on('connection.update', (u) => {
    if (conn.stopped) return;
    if (u.qr) {
      conn.qr = u.qr;
      conn.state = 'linking';
      if (opts.pair && !asked) {
        asked = true;
        sock.requestPairingCode(opts.pair).then(
          (code) => (conn.code = code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code),
          (e) => (conn.error = `No pairing code: ${(e as Error).message}`),
        );
      }
    }
    if (u.connection === 'open') {
      // Linked with the person's own WhatsApp (a QR code scanned with it): log out again at once, nothing is read.
      if (conn.fresh && isOwnNumber(readConfig(person), ownNumber(person, sock))) {
        console.log(`[whatsapp] ${key}: linked with the person's own number; logged out again`);
        conn.stopped = true;
        conn.state = 'off';
        conn.qr = undefined;
        conn.code = undefined;
        conn.error = OWN_NUMBER_LINK;
        dropQrFile(conn);
        void sock
          .logout()
          .catch(() => {})
          .finally(() => {
            sock.end(undefined);
            fs.rmSync(authDir(person), { recursive: true, force: true });
          });
        return;
      }
      conn.fresh = false;
      conn.state = 'connected';
      conn.qr = undefined;
      dropQrFile(conn);
      conn.code = undefined;
      conn.error = undefined;
      conn.tries = 0;
      console.log(`[whatsapp] ${key}: connected as ${ownNumber(person, sock) ?? '?'}`);
      void setAvatar(person, sock);
    }
    if (u.connection === 'close') {
      const code = (u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
      if (code === B.DisconnectReason.loggedOut) {
        console.log(`[whatsapp] ${key}: logged out on the phone; forgetting the link`);
        conn.state = 'off';
        conn.stopped = true;
        dropQrFile(conn);
        fs.rmSync(authDir(person), { recursive: true, force: true });
        return;
      }
      // Linking ended without a scan (the QR codes ran out): stop until the person starts it again.
      if (!linked(person) && conn.state === 'linking' && code !== B.DisconnectReason.restartRequired) {
        conn.state = 'off';
        dropQrFile(conn);
        conn.error = 'The QR code ran out. Start the link again.';
        return;
      }
      conn.state = 'connecting';
      conn.tries++;
      const wait = code === B.DisconnectReason.restartRequired ? 500 : Math.min(60_000, 2000 * 2 ** Math.min(conn.tries, 5));
      conn.retry = setTimeout(() => void connect(person).catch((e) => console.error(`[whatsapp] ${key}: ${(e as Error).message}`)), wait);
      conn.retry.unref();
    }
  });
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (conn.stopped || type !== 'notify') return;
    for (const m of messages) void inOrder(key, () => incoming(person, sock, m)).catch((e) => console.error(`[whatsapp] ${key}: ${(e as Error).message}`));
  });
}

/** The Taskdesk icon as the agent number's profile picture, once per link (`avatar` in the config). */
const ICON = path.join(path.dirname(fileURLToPath(import.meta.url)), '../ios/Taskdesk/Assets.xcassets/AppIcon.appiconset/icon.png');
async function setAvatar(person: string | null, sock: Socket) {
  const me = sock.user?.id;
  if (!me || readConfig(person).avatar === me || !fs.existsSync(ICON)) return;
  try {
    await sock.updateProfilePicture(me.replace(/:\d+@/, '@'), fs.readFileSync(ICON));
    writeConfig(person, { avatar: me });
  } catch (e) {
    console.error(`[whatsapp] ${keyOf(person)}: profile picture: ${(e as Error).message}`);
  }
}

// ---------- incoming ----------

/** The message inside WhatsApp's wrappers (disappearing, view once, a document with caption, an edit). */
function inner(m: WAMessage['message']): NonNullable<WAMessage['message']> | null {
  let x = m ?? null;
  for (let i = 0; i < 5 && x; i++) {
    const next = x.ephemeralMessage?.message ?? x.viewOnceMessage?.message ?? x.viewOnceMessageV2?.message ?? x.documentWithCaptionMessage?.message ?? x.editedMessage?.message;
    if (!next) break;
    x = next;
  }
  return x;
}

const messageText = (msg: NonNullable<WAMessage['message']> | null) =>
  (msg?.conversation ?? msg?.extendedTextMessage?.text ?? msg?.imageMessage?.caption ?? msg?.videoMessage?.caption ?? msg?.documentMessage?.caption ?? '').trim();

/** The text of the message a WhatsApp reply quotes: text replies and replies sent as a voice note, photo, video, file or sticker. */
export function quotedText(raw: WAMessage['message']): string | undefined {
  const msg = inner(raw);
  if (!msg) return undefined;
  const quoted =
    msg.extendedTextMessage?.contextInfo?.quotedMessage ??
    msg.audioMessage?.contextInfo?.quotedMessage ??
    msg.imageMessage?.contextInfo?.quotedMessage ??
    msg.videoMessage?.contextInfo?.quotedMessage ??
    msg.documentMessage?.contextInfo?.quotedMessage ??
    msg.stickerMessage?.contextInfo?.quotedMessage;
  const q = quoted ? inner(quoted) : null;
  return messageText(q) || undefined;
}

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'application/pdf': 'pdf' };

async function incoming(person: string | null, sock: Socket, m: WAMessage) {
  const B = await load();
  const k = m.key as WAMessage['key'] & { remoteJidAlt?: string; senderPn?: string };
  if (!isDirect(k) || !m.message) return;
  const lidToPn = async (lid: string) => {
    const map = (sock as unknown as { signalRepository?: { lidMapping?: { getPNForLID?: (l: string) => string | null | Promise<string | null> } } }).signalRepository?.lidMapping;
    try {
      const r = await map?.getPNForLID?.(lid);
      return typeof r === 'string' ? r : null;
    } catch {
      return null;
    }
  };
  const from = await senderNumber(k, lidToPn);
  const line = person;
  const lineCfg = readConfig(line);
  const msg = inner(m.message);
  const plain = (msg?.conversation ?? msg?.extendedTextMessage?.text ?? '').trim();
  const who = from ? whoWrites(lineCfg, line, from, plain) : null;
  if (!who || (who.person !== line && !getPerson(who.person ?? ''))) {
    console.log(`[whatsapp] ${keyOf(line)}: ignored a message from a number not on the allowlist`);
    return;
  }
  if (!msg || msg.protocolMessage || msg.reactionMessage) return;
  void sock.readMessages([m.key]).catch(() => {});
  const jid = k.remoteJid!;
  if (who.joined) {
    const code = /\bTD-[0-9A-F]{8}\b/i.exec(plain)![0].toUpperCase();
    const { [code]: _used, ...rest } = lineCfg.invites ?? {};
    writeConfig(line, { invites: rest, guests: { ...lineCfg.guests, [from!]: who.person! } });
    // Added to the guest's own list, never in place of it.
    writeConfig(who.person, { line, replyTo: jid, allow: [...new Set([...(readConfig(who.person).allow ?? []), from!])] });
    console.log(`[whatsapp] ${keyOf(line)}: ${who.person} joined with a code`);
    return say(who.person, `Welcome${getPerson(who.person ?? '')?.name ? `, ${getPerson(who.person ?? '')!.name}` : ''}! This chat is your own Taskdesk agent now: it works with your access, as in your Taskdesk app. Write or send a voice note to start. /help shows the commands.`, [], { via: whatsappChannel });
  }
  person = who.person;
  const cfg = readConfig(person);
  if (cfg.replyTo !== jid || (person !== line && cfg.line !== line)) writeConfig(person, { replyTo: jid, ...(person !== line ? { line } : {}) });

  const text = messageText(msg);
  const quoted = quotedText(m.message);
  let audio: Buffer | undefined;
  const files: string[] = [];
  const media = msg.audioMessage ?? msg.imageMessage ?? msg.videoMessage ?? msg.documentMessage ?? msg.stickerMessage;
  if (media) {
    const buf = (await B.downloadMediaMessage({ ...m, message: msg } as WAMessage, 'buffer', {}, { logger: quiet as never, reuploadRequest: sock.updateMediaMessage })) as Buffer;
    if (msg.audioMessage) audio = buf;
    else {
      const mime = (media as { mimetype?: string | null }).mimetype ?? '';
      const name = msg.documentMessage?.fileName ?? `whatsapp.${EXT[mime.split(';')[0]] ?? 'bin'}`;
      files.push(saveFile(buf, name, 'wa', person));
    }
  }
  await inbound(person, 'whatsapp', { text, audio, files, quoted, native: m });
}

// ---------- outgoing ----------

/** The connection a person's messages go out on (a guest's: the line's owner's) and the chat they go to. */
function target(person: string | null): { sock: Socket; to: string } | null {
  const cfg = readConfig(person);
  const c = conns.get(keyOf(cfg.line ?? person));
  const to = cfg.replyTo ?? (cfg.allow[0] ? `${cfg.allow[0]}@s.whatsapp.net` : null);
  return c?.sock && c.state === 'connected' && to ? { sock: c.sock, to } : null;
}

function remember(id: string, message: unknown) {
  sent.set(id, message);
  if (sent.size > 500) sent.delete(sent.keys().next().value!);
}

const MEDIA_TYPES = ['.png', '.jpg', '.jpeg', '.webp', '.mp4'];

/** The WhatsApp adapter of the shared chat (channels.ts). */
export const whatsappChannel: Channel = {
  id: 'whatsapp',
  label: 'WhatsApp',
  available: whatsappAvailable,
  live: (person) => whatsappLive(person),
  linked: (person) => linked(readConfig(person).line ?? person),
  format: toWhatsApp,
  maxLen: 3500,
  mediaTypes: MEDIA_TYPES,
  async send(person, msg) {
    const t = target(person);
    if (!t) return;
    for (const [i, part] of msg.parts.entries()) {
      const r = await t.sock.sendMessage(t.to, { text: part }, i === 0 && msg.quote ? { quoted: msg.quote as WAMessage } : {});
      if (r?.key.id) remember(r.key.id, r.message);
    }
    for (const f of msg.media) {
      const ext = path.extname(f).toLowerCase();
      if (!MEDIA_TYPES.includes(ext)) continue;
      const data = readMediaFor(person, f, MEDIA_MAX);
      if (!data) continue;
      const content = ext === '.mp4' ? { video: data } : { image: data };
      const r = await t.sock.sendMessage(t.to, content);
      if (r?.key.id) remember(r.key.id, r.message);
    }
  },
  typing(person) {
    const t = target(person);
    if (t) void t.sock.sendPresenceUpdate('composing', t.to).catch(() => {});
  },
  async react(person, native, emoji) {
    const t = target(person);
    const key = (native as WAMessage | undefined)?.key;
    if (!t) throw new Error('WhatsApp is not connected');
    if (!key?.remoteJid) throw new Error('no message to react to');
    await t.sock.sendMessage(key.remoteJid, { react: { text: emoji, key } });
  },
};
registerChannel(whatsappChannel);

/** Starts the links saved before (after a restart) and the shared chat (channels.ts). */
export function startWhatsApp(people: (string | null)[]) {
  for (const p of people) {
    try {
      const n = backfill(p, outgoing);
      if (n) console.log(`[whatsapp] ${keyOf(p)}: chat log filled with ${n} earlier messages`);
    } catch (e) {
      console.error(`[whatsapp] ${keyOf(p)}: chat log backfill failed: ${(e as Error).message}`);
    }
    if (linked(p)) void connect(p).catch((e) => console.error(`[whatsapp] ${keyOf(p)}: ${(e as Error).message}`));
  }
  startChannels();
}
