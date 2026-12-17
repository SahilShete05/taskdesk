// Telegram: the person talks to their Taskdesk agent through a Telegram bot of their own (channels.ts is the chat).
// The person makes a bot with @BotFather and pastes its token in Settings › Messenger apps › Telegram. Taskdesk reads the
// bot's messages by long polling (getUpdates), so nothing needs a public address. Only Telegram users on the person's
// allowlist reach the agent: a new user joins by opening the bot's link with a one-time code (t.me/<bot>?start=TD-…)
// or by sending the code. Every other sender, group or channel is ignored without an answer.
//
// Question cards come with buttons (inline keyboard; a press sends the choice's number), voice notes are transcribed,
// photos and files are attached by path, replies quote the person's message, reactions use Telegram's own.
//
// Data per person: <data>/channels/telegram/<person>/config.json (allowlist, the chat id, the bot's name) and
// secret.json (the bot token), 0600 in a 0700 folder. Routes: routes/channels.ts. Plain fetch, no library.
import path from 'node:path';
import { MEDIA_MAX, readMediaFor } from './routes/media.ts';
import { addChannelApi } from './routes/channels.ts';
import { getPerson, isMultiplayer } from './people.ts';
import { botTaken, claimCode, inOrder, inbound, keyOf, linkCode, ownWords, personOfKey, registerChannel, saveFile, say, store, type Channel } from './channels.ts';
import { serverTextIn } from '../web/i18n/server.ts';

/** The bot's command menu (setMyCommands); German comes from web/i18n/de/server.ts. */
const TG_COMMANDS = [
  { command: 'new', description: 'Start a fresh chat' },
  { command: 'stop', description: 'Stop what the agent does' },
  { command: 'help', description: 'What I can do' },
];

/** `names`: how each allowed account calls itself ("Ada (@ada)"), shown next to its id in Settings. */
type Config = { allow: string[]; names?: Record<string, string>; chatId: string | null; bot: string | null; botId: string | null; offset: number };
type Secret = { token: string };
const files = store<Config, Secret>('telegram', () => ({ allow: [], chatId: null, bot: null, botId: null, offset: 0 }));

export const telegramAvailable = () => process.env.TASKDESK_TELEGRAM !== 'off' && process.env.TASKDESK_DEMO !== '1';
const API = () => process.env.TASKDESK_TELEGRAM_API || 'https://api.telegram.org';

type State = 'off' | 'connecting' | 'connected' | 'error';
type Conn = { state: State; error?: string; stop: boolean; abort?: AbortController };
const conns = new Map<string, Conn>();

/** A bot token as BotFather gives it: "123456789:AA…". */
export const isBotToken = (t: unknown): t is string => typeof t === 'string' && /^\d{5,15}:[A-Za-z0-9_-]{30,60}$/.test(t.trim());

async function call<T>(token: string, method: string, body?: Record<string, unknown> | FormData, signal?: AbortSignal): Promise<T> {
  const r = await fetch(`${API()}/bot${token}/${method}`, {
    method: 'POST',
    ...(body instanceof FormData ? { body } : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }),
    signal,
  });
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string; parameters?: { retry_after?: number } };
  if (!j.ok) {
    const e = new Error(`Telegram ${method}: ${j.description ?? r.status}`) as Error & { status?: number; retry?: number };
    e.status = r.status;
    e.retry = j.parameters?.retry_after;
    throw e;
  }
  return j.result as T;
}

// ---------- text ----------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Markdown as Telegram HTML: bold, italic, strike, code, code blocks, links; everything else escaped. */
export function toTelegram(md: string): string {
  const blocks: string[] = [];
  let s = md.replace(/\r/g, '').replace(/```(?:[^\s`]*[ \t]*\n)?([\s\S]*?)```/g, (_m, code: string) => `\u0000${blocks.push(`<pre>${esc(code.replace(/\n$/, ''))}</pre>`) - 1}\u0000`);
  s = s.replace(/`([^`\n]+)`/g, (_m, code: string) => `\u0000${blocks.push(`<code>${esc(code)}</code>`) - 1}\u0000`);
  s = esc(s)
    .replace(/^#{1,6}\s+(.+)$/gm, '<b>$1</b>')
    .replace(/!\[[^\]]*\]\(([^)]+)\)/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (_m, label: string, url: string) => `<a href="${url.replace(/"/g, '&quot;')}">${label}</a>`)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/__(.+?)__/g, '<b>$1</b>')
    .replace(/~~(.+?)~~/g, '<s>$1</s>')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,:;!?]|$)/g, '$1<b>$2</b>')
    .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,:;!?]|$)/g, '$1<i>$2</i>')
    .replace(/\n{3,}/g, '\n\n');
  return s.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => blocks[Number(i)]).trim();
}


// ---------- state ----------

export type TelegramStatus = { available: boolean; state: State; bot: string | null; allow: string[]; names: Record<string, string>; linked: boolean; error?: string; code?: string; link?: string; until?: number };

/** Set up and someone may write: the bot has a token and at least one allowed sender. */
const isLinked = (person: string | null) => !!files.secret(person) && files.read(person).allow.length > 0;

export function telegramStatus(person: string | null): TelegramStatus {
  const cfg = files.read(person);
  const c = conns.get(keyOf(person));
  return { available: telegramAvailable(), state: c?.state ?? 'off', bot: cfg.bot, allow: cfg.allow, names: Object.fromEntries(cfg.allow.map((a) => [a, cfg.names?.[a] ?? ''])), linked: isLinked(person), ...(c?.error ? { error: c.error } : {}) };
}

/** Up and able to reach the person: connected, someone may write, and the chat to write to is known. */
const live = (person: string | null) => conns.get(keyOf(person))?.state === 'connected' && isLinked(person) && !!files.read(person).chatId;

/** Saves the bot token (checked with getMe) and connects. The person only. */
export async function setToken(person: string | null, token: unknown): Promise<TelegramStatus> {
  if (!telegramAvailable()) throw new Error('Telegram is off on this server (TASKDESK_TELEGRAM=off).');
  if (!isBotToken(token)) throw new Error('Paste the bot token from @BotFather, like 123456789:AA…');
  const me = await call<{ id: number; username: string }>(token.trim(), 'getMe');
  if (botTaken(files, person, (c) => c.botId === String(me.id))) {
    throw new Error('Someone else on this server connected this Telegram bot already. Make a bot of your own with @BotFather.');
  }
  stop(person);
  files.setSecret(person, { token: token.trim() });
  files.write(person, { bot: me.username, botId: String(me.id), offset: 0 });
  void connect(person);
  await waitUp(person);
  return telegramStatus(person);
}

/** A one-time link: the person opens it on the phone where Telegram is, and that Telegram user may write. */
export function telegramLink(person: string | null): TelegramStatus {
  const cfg = files.read(person);
  if (!cfg.bot || !files.secret(person)) throw new Error('Add the bot token first.');
  const { code, until } = linkCode(person, 'telegram');
  return { ...telegramStatus(person), code, until, link: `https://t.me/${cfg.bot}?start=${code}` };
}

/** Who may write (Telegram user ids); the person only. */
export function setTelegramAllow(person: string | null, ids: unknown): TelegramStatus {
  const list = (Array.isArray(ids) ? ids : [ids]).map((x) => String(x ?? '').trim());
  if (list.some((x) => !/^\d{3,15}$/.test(x))) throw new Error('Telegram user ids are numbers.');
  files.write(person, { allow: [...new Set(list)] });
  return telegramStatus(person);
}

/** Forgets the bot token and stops. */
export function telegramUnlink(person: string | null): TelegramStatus {
  stop(person);
  files.setSecret(person, null);
  files.write(person, { bot: null, botId: null, offset: 0, allow: [], names: {}, chatId: null });
  conns.delete(keyOf(person));
  return telegramStatus(person);
}

function stop(person: string | null) {
  const c = conns.get(keyOf(person));
  if (!c) return;
  c.stop = true;
  c.abort?.abort();
}

async function waitUp(person: string | null) {
  for (let i = 0; i < 40; i++) {
    const s = conns.get(keyOf(person))?.state;
    if (s === 'connected' || s === 'error') return;
    await new Promise((r) => setTimeout(r, 250));
  }
}

// ---------- the poll ----------

type TgUser = { id: number; is_bot?: boolean; first_name?: string; last_name?: string; username?: string };
type TgFile = { file_id: string; file_name?: string; mime_type?: string; file_size?: number };
type TgMsg = {
  message_id: number;
  from?: TgUser;
  chat: { id: number; type: string };
  text?: string;
  caption?: string;
  voice?: TgFile;
  audio?: TgFile;
  photo?: (TgFile & { width: number })[];
  document?: TgFile;
  video?: TgFile;
  reply_to_message?: TgMsg;
};
type TgUpdate = { update_id: number; message?: TgMsg; callback_query?: { id: string; from: TgUser; data?: string; message?: TgMsg } };

async function connect(person: string | null) {
  const key = keyOf(person);
  const sec = files.secret(person);
  if (!sec) return;
  const conn: Conn = { state: 'connecting', stop: false };
  conns.set(key, conn);
  let tries = 0;
  while (!conn.stop) {
    conn.abort = new AbortController();
    try {
      const cfg = files.read(person);
      if (conn.state !== 'connected') {
        // Long polling and a webhook exclude each other: a webhook left from elsewhere would block getUpdates.
        await call(sec.token, 'deleteWebhook', {});
        await call(sec.token, 'setMyCommands', { commands: TG_COMMANDS }).catch(() => {});
        // Telegram shows the menu in the language of the person's Telegram app: German gets its own.
        await call(sec.token, 'setMyCommands', { commands: TG_COMMANDS.map((c) => ({ ...c, description: serverTextIn('de', c.description) })), language_code: 'de' }).catch(() => {});
        conn.state = 'connected';
        conn.error = undefined;
        console.log(`[telegram] ${key}: connected as @${cfg.bot}`);
      }
      const ups = await call<TgUpdate[]>(sec.token, 'getUpdates', { offset: cfg.offset, timeout: 50, allowed_updates: ['message', 'callback_query'] }, AbortSignal.any([conn.abort.signal, AbortSignal.timeout(65_000)]));
      tries = 0;
      for (const u of ups) {
        files.write(person, { offset: u.update_id + 1 });
        void inOrder(`telegram:${key}`, () => update(person, sec.token, u)).catch((e) => console.error(`[telegram] ${key}: ${(e as Error).message}`));
      }
    } catch (e) {
      if (conn.stop) break;
      const err = e as Error & { status?: number; retry?: number };
      if (err.status === 401 || err.status === 404) {
        conn.state = 'error';
        conn.error = 'Telegram refused the bot token. Add it again.';
        console.error(`[telegram] ${key}: token refused`);
        return;
      }
      // 409: another program polls the same bot. Say so and keep trying.
      if (err.status === 409) conn.error = 'Another program reads this bot (a webhook or a second Taskdesk). Stop it, or make a new bot.';
      if (err.name !== 'TimeoutError' && err.name !== 'AbortError') {
        conn.state = 'connecting';
        tries++;
        await new Promise((r) => setTimeout(r, err.retry ? err.retry * 1000 : Math.min(60_000, 1000 * 2 ** Math.min(tries, 6))));
      }
    }
  }
  conn.state = 'off';
}

async function download(token: string, f: TgFile): Promise<Buffer> {
  if ((f.file_size ?? 0) > 20_000_000) throw new Error('file too big for a bot (20 MB)');
  const info = await call<{ file_path: string }>(token, 'getFile', { file_id: f.file_id });
  const r = await fetch(`${API()}/file/bot${token}/${info.file_path}`);
  if (!r.ok) throw new Error(`Telegram file: ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

/** The person this Telegram user writes as: on the allowlist, or joining now with a code. */
function allowed(person: string | null, from: TgUser | undefined, text: string): 'yes' | 'joined' | 'no' {
  if (!from || from.is_bot) return 'no';
  const cfg = files.read(person);
  const id = String(from.id);
  const name = [from.first_name, from.last_name].filter(Boolean).join(' ') + (from.username ? ` (@${from.username})` : '');
  const named = (cfg.names?.[id] ?? '') === name ? {} : { names: { ...cfg.names, [id]: name } };
  if (cfg.allow.includes(id)) {
    if ('names' in named) files.write(person, named);
    return 'yes';
  }
  if (claimCode('telegram', person, text)) {
    files.write(person, { allow: [...cfg.allow, id], ...named });
    return 'joined';
  }
  return 'no';
}

async function update(person: string | null, token: string, u: TgUpdate) {
  const key = keyOf(person);
  if (u.callback_query) {
    const q = u.callback_query;
    await call(token, 'answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
    // "<card id>:<n>" (a button made before the card ids: only "<n>").
    const pick = /^(?:([\w-]{1,40}):)?(\d{1,2})$/.exec(q.data ?? '');
    if (allowed(person, q.from, '') !== 'yes' || !q.message || q.message.chat.type !== 'private' || !pick) return;
    // The buttons go once a choice is taken.
    await call(token, 'editMessageReplyMarkup', { chat_id: q.message.chat.id, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
    return inbound(person, 'telegram', { text: pick[2], pick: true, ...(pick[1] ? { card: pick[1] } : {}) });
  }
  const m = u.message;
  if (!m || m.chat.type !== 'private') return;
  const text = (m.text ?? m.caption ?? '').trim();
  const who = allowed(person, m.from, text);
  if (who === 'no') {
    console.log(`[telegram] ${key}: ignored a message from a user not on the allowlist`);
    return;
  }
  files.write(person, { chatId: String(m.chat.id) });
  if (who === 'joined') return say(person, ownWords(person, 'Linked. This chat is your Taskdesk agent now. Write or send a voice note to start. /help shows the commands.'), [], { via: telegramChannel });
  let audio: Buffer | undefined;
  const got: string[] = [];
  // A file that cannot be loaded (over 20 MB) never takes the message and its caption with it.
  let lost = false;
  const load = (file: TgFile) =>
    download(token, file).catch((e) => {
      console.error(`[telegram] ${key}: ${(e as Error).message}`);
      lost = true;
      return undefined;
    });
  const voice = m.voice ?? m.audio;
  if (voice) audio = await load(voice);
  const photo = m.photo?.length ? m.photo[m.photo.length - 1] : undefined;
  for (const [f, name] of [
    [photo, `telegram-${m.message_id}.jpg`],
    [m.document, m.document?.file_name ?? 'telegram-file'],
    [m.video, `telegram-${m.message_id}.mp4`],
  ] as const) {
    const data = f && (await load(f));
    if (data) got.push(saveFile(data, name, 'tg', person));
  }
  if (lost) void say(person, ownWords(person, '⚠️ Taskdesk could not load a file from your message (a bot gets files up to 20 MB).'), [], { via: telegramChannel });
  const quoted = m.reply_to_message ? (m.reply_to_message.text ?? m.reply_to_message.caption ?? '') : undefined;
  await inbound(person, 'telegram', { text: text.replace(/^\/start(@\w+)?\s*$/i, '/help'), audio, files: got, quoted, native: { chat: m.chat.id, id: m.message_id } });
}

// ---------- the adapter ----------

const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.webp']);

export const telegramChannel: Channel = {
  id: 'telegram',
  label: 'Telegram',
  available: telegramAvailable,
  live,
  linked: isLinked,
  format: toTelegram,
  maxLen: 3800,
  buttons: true,
  async send(person, msg) {
    const sec = files.secret(person);
    const chat = files.read(person).chatId;
    if (!sec || !chat) return;
    const list = msg.parts;
    for (const [i, part] of list.entries()) {
      const last = i === list.length - 1;
      const body: Record<string, unknown> = { chat_id: chat, text: part, parse_mode: 'HTML', link_preview_options: { is_disabled: true } };
      const q = msg.quote as { chat: number; id: number } | undefined;
      if (i === 0 && q && String(q.chat) === chat) body.reply_parameters = { message_id: q.id, allow_sending_without_reply: true };
      if (last && msg.choices?.length) body.reply_markup = { inline_keyboard: msg.choices.map((c, n) => [{ text: `${n + 1}. ${c.label}`.slice(0, 60), callback_data: msg.card ? `${msg.card}:${n + 1}` : String(n + 1) }]) };
      try {
        await call(sec.token, 'sendMessage', body);
      } catch (e) {
        // HTML the parser refuses: the same text without formatting.
        if (!/can't parse entities/i.test((e as Error).message)) throw e;
        await call(sec.token, 'sendMessage', { ...body, text: part.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'), parse_mode: undefined });
      }
    }
    for (const f of msg.media) {
      const data = readMediaFor(person, f, MEDIA_MAX);
      if (!data) continue;
      const ext = path.extname(f).toLowerCase();
      const kind = IMAGE.has(ext) ? 'photo' : ext === '.mp4' ? 'video' : 'document';
      const form = new FormData();
      form.set('chat_id', chat);
      form.set(kind, new Blob([data]), path.basename(f));
      await call(sec.token, kind === 'photo' ? 'sendPhoto' : kind === 'video' ? 'sendVideo' : 'sendDocument', form);
    }
  },
  typing(person) {
    const sec = files.secret(person);
    const chat = files.read(person).chatId;
    if (sec && chat) void call(sec.token, 'sendChatAction', { chat_id: chat, action: 'typing' }).catch(() => {});
  },
  async react(person, native, emoji) {
    const sec = files.secret(person);
    const n = native as { chat: number; id: number } | undefined;
    if (!sec || !n) throw new Error('Telegram is not connected');
    // Telegram allows only its own set of reaction emoji; another one is refused, which is no reason to fail.
    await call(sec.token, 'setMessageReaction', { chat_id: n.chat, message_id: n.id, reaction: emoji ? [{ type: 'emoji', emoji }] : [] }).catch((e) => {
      if (!/REACTION_INVALID/i.test((e as Error).message)) throw e;
    });
  },
};
registerChannel(telegramChannel);

/** Connects every saved bot (after a restart). */
export function startTelegram() {
  if (!telegramAvailable()) return;
  // On a shared server only the people it still has (a person taken off keeps their files, not their bot).
  for (const k of files.people()) {
    const p = personOfKey(k);
    if (p === null || !isMultiplayer() || getPerson(p)) void connect(p);
  }
}

addChannelApi('telegram', {
  available: telegramAvailable,
  status: telegramStatus,
  setup: (person, body) => setToken(person, body.token),
  link: telegramLink,
  allow: setTelegramAllow,
  unlink: telegramUnlink,
});
