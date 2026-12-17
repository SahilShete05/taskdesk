// The person's chat with their Taskdesk agent from the messengers they already use: WhatsApp, Telegram, Slack,
// Discord, email and iMessage. This file is the shared core; each messenger is one adapter (whatsapp.ts,
// telegram.ts, slack.ts, discord.ts, email.ts, imessage.ts) that only connects, receives and sends.
//
// One task per person is the chat (`Task.channel === 'whatsapp'`; the value is historic: it marks the assistant
// chat whatever messenger is linked, and the apps read it so). Every linked messenger talks to the same chat task: a
// message from any of them goes in as a reply, and what the agent writes goes back to the messenger the person wrote
// from last (`via`), or to another linked one when that is down. Question cards become numbered choices (buttons
// where the messenger has them), done cards numbered next steps; "2" picks option 2. "/new" starts a fresh chat
// task, "/stop" stops the agent, "/help" says so.
//
// Who may write: each adapter keeps its own allowlist (numbers, user ids, addresses) per person. A new sender joins
// with a one-time link code the person makes in the app (`linkCode`): they send it to the bot once and are allowed
// from then on. Only the person (never an agent) makes a link code or changes a token.
//
// Data per person: <data>/assistant/<person>.json (the chat task, the messenger it answers on). Each adapter keeps
// its own state under <data>/channels/<channel>/<person>/ (config.json, secret.json, both 0600 in a 0700 folder).
// The chat log (chatlog.ts) stays in <data>/whatsapp/<person>/chat for every messenger.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { Ctx } from './ctx.ts';
import { routeLink, shareLink } from '../web/netlinks.ts';
import { publicHosts } from './mode.ts';
import { meshName } from './routes/router.ts';
import { isMultiplayer, getPerson } from './people.ts';
import { DATA_DIR, getEvents, getTask, listTasks, onChange, type ChatEvent, type Task } from './store.ts';
import { joinVoice, saveVoice, voiceResult } from './voice.ts';
import { agentEntry, appendChat } from './chatlog.ts';
import { MEDIA_MAX, MEDIA_TYPES, mediaProblem, mediaReadableFor, uploadsDir, writeUnique } from './routes/media.ts';
import { safeFileName } from './filenames.ts';
import { DEFAULT_SERVICE, findSecret, oldStoresRead, pw, putSecret, removeSecret, serverSecret } from './secrets.ts';
import { archivedSecretOf } from './pwstore.ts';
import { setAside } from './setaside.ts';
import { getSettings, type Language } from './settings.ts';
import { serverTextIn } from '../web/i18n/server.ts';

export type ChannelId = 'whatsapp' | 'telegram' | 'slack' | 'discord' | 'email' | 'imessage';
export const CHANNEL_IDS: ChannelId[] = ['whatsapp', 'telegram', 'slack', 'discord', 'email', 'imessage'];

/** One message to the person: its text in parts of at most `maxLen` (cut on the markdown, then each part in the
 *  messenger's own format, Channel.format, so no part breaks a mark apart). */
export type OutMsg = {
  parts: string[];
  media: string[];
  /** A card's choices, numbered from 1: a messenger with buttons shows one per choice (a press sends its number). */
  choices?: { label: string }[];
  /** The card the choices belong to (its event id): a button carries it, so an old button cannot pick on a newer card. */
  card?: string;
  /** The person's message this one answers (the adapter's own handle), when it came on this messenger. */
  quote?: unknown;
};

export interface Channel {
  id: ChannelId;
  label: string;
  /** Whether this server runs the adapter at all. */
  available(): boolean;
  /** Whether the person's link is up: their messages arrive and Taskdesk can answer. */
  live(person: string | null): boolean;
  /** Whether the person set this messenger up (also while it reconnects). */
  linked(person: string | null): boolean;
  /** The agent's markdown in this messenger's format. */
  format(md: string): string;
  /** The longest text of one message; longer text is cut at paragraphs. */
  maxLen: number;
  /** The file types it sends (default: MEDIA_TYPES) and the largest file in bytes (default: MEDIA_MAX). */
  mediaTypes?: string[];
  mediaMax?: number;
  /** Whether choices show as buttons. */
  buttons?: boolean;
  send(person: string | null, msg: OutMsg): Promise<void>;
  /** The commands as the person types them here, for help (default: "/new …", "/stop …"; Slack refuses unknown slash commands). */
  commands?: string;
  /** "typing…" while the agent works (called every 8 s). */
  typing?(person: string | null): void;
  /** One emoji on the person's message (`native`: the adapter's handle of it); '' removes it. */
  react?(person: string | null, native: unknown, emoji: string): Promise<void>;
}

const registry = new Map<ChannelId, Channel>();
export function registerChannel(c: Channel) {
  registry.set(c.id, c);
}
export const channel = (id: ChannelId | null | undefined) => (id ? registry.get(id) : undefined);
export const channels = () => [...registry.values()];

export const keyOf = (person: string | null) => (person && /^[a-z0-9_-]+$/i.test(person) ? person : 'local');

// ---------- the person's chat (which task, which messenger) ----------

/** `n`: the number of the person's last message ("[#12]"), kept so numbers go on after a restart. */
type ChatState = { taskId: string | null; via: ChannelId | null; n?: number };
const stateFile = (person: string | null) => path.join(DATA_DIR, 'assistant', `${keyOf(person)}.json`);

/** The chat task and the messenger it answers on. Before this file existed the WhatsApp config held the task. */
export function chatState(person: string | null): ChatState {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(person), 'utf8')) as Partial<ChatState>;
    return { taskId: s.taskId ?? null, via: s.via && CHANNEL_IDS.includes(s.via) ? s.via : null, ...(typeof s.n === 'number' ? { n: s.n } : {}) };
  } catch {
    try {
      const wa = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'whatsapp', keyOf(person), 'config.json'), 'utf8')) as { taskId?: string | null };
      return { taskId: wa.taskId ?? null, via: wa.taskId ? 'whatsapp' : null };
    } catch {
      return { taskId: null, via: null };
    }
  }
}

function writeChatState(person: string | null, patch: Partial<ChatState>) {
  const next = { ...chatState(person), ...patch };
  writeJson(stateFile(person), next);
  return next;
}

/** Forgets the chat task: the next message starts a fresh one. */
export const newChat = (person: string | null) => void writeChatState(person, { taskId: null });
export const chatTaskId = (person: string | null) => chatState(person).taskId;

/** Whether the task is the person's chat task. */
export const isChatTask = (task: Task | undefined): task is Task => !!task && task.channel === 'whatsapp' && chatState(task.owner ?? null).taskId === task.id;

/** The messenger the chat answers on now: the one the person wrote from last when it is up, else any linked one. */
export function replyChannel(person: string | null): Channel | undefined {
  const via = channel(chatState(person).via);
  if (via?.available() && via.live(person)) return via;
  return channels().find((c) => c.available() && c.live(person));
}

/** Whether any messenger of the person is up (then the chat reaches them there: no push for it). */
export const chatLive = (person: string | null) => !!replyChannel(person);

/** The labels of the messengers the person linked, for the agent's prompt ("WhatsApp and Telegram"). */
export function linkedLabels(person: string | null): string[] {
  return channels()
    .filter((c) => c.available() && c.linked(person))
    .map((c) => c.label);
}

// ---------- files of the adapters ----------

export const channelDir = (id: ChannelId, person: string | null) => path.join(DATA_DIR, 'channels', id, keyOf(person));

export function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch (e) {
    if (e instanceof SyntaxError) setAside(file, e); // never written over: the allowlist, the chat and the names stay
    return fallback;
  }
}

/** The plain keys of a messenger: kept as secrets in the person's vaults (Settings › Passwords and keys › Keys, secrets.ts), under
 *  these names; secret.json keeps only the rest (an email account's servers). */
export const MESSENGER_KEYS: Partial<Record<ChannelId, Record<string, string>>> = {
  telegram: { token: 'MESSENGER_TELEGRAM_TOKEN' },
  discord: { token: 'MESSENGER_DISCORD_TOKEN' },
  slack: { bot: 'MESSENGER_SLACK_BOT_TOKEN', app: 'MESSENGER_SLACK_APP_TOKEN' },
  email: { password: 'MESSENGER_EMAIL_PASSWORD' },
};

/** A messenger's secret: secret.json with its keys from the vaults. A key still only in secret.json (from before the
 *  vaults) moves there at this read; the file's copy is read until OLD_STORES_UNTIL, unless the vaults have that key
 *  (at a level Taskdesk itself cannot open: then the messenger waits) or it was deleted there. Pure but for the
 *  stores; tested in secrets.test.ts. */
export function withKeys<S extends object>(id: ChannelId, p: string | null, file: S | null): S | null {
  const map = MESSENGER_KEYS[id];
  if (!map) return file;
  const out = { ...(file ?? {}) } as Record<string, unknown>;
  let any = !!file;
  const who = pw(p);
  for (const [field, name] of Object.entries(map)) {
    const v = serverSecret(p, name);
    const old = file && typeof (file as Record<string, unknown>)[field] === 'string' ? ((file as Record<string, unknown>)[field] as string) : '';
    if (v) {
      out[field] = v;
      any = true;
      continue;
    }
    delete out[field];
    if (!old || findSecret(who, name) || archivedSecretOf(who, DEFAULT_SERVICE, name)) continue;
    try {
      putSecret(who, { name, value: old, from: 'messenger' });
    } catch {
      // not moved now: the next read tries again
    }
    if (oldStoresRead()) out[field] = old;
  }
  return any ? (out as S) : null;
}

/** An adapter's per-person files: config.json (allowlist and state, never a secret) and secret.json (the rest of its
 *  secret; its keys are in the person's vaults, MESSENGER_KEYS). */
export function store<C extends { allow: string[] }, S extends object>(id: ChannelId, empty: () => C) {
  const cfgFile = (p: string | null) => path.join(channelDir(id, p), 'config.json');
  const secFile = (p: string | null) => path.join(channelDir(id, p), 'secret.json');
  return {
    read: (p: string | null): C => {
      const c = readJson<Partial<C>>(cfgFile(p), {});
      return { ...empty(), ...c, allow: Array.isArray(c.allow) ? c.allow.map(String) : [] };
    },
    write(p: string | null, patch: Partial<C>): C {
      const next = { ...this.read(p), ...patch };
      writeJson(cfgFile(p), next);
      return next;
    },
    secret: (p: string | null): S | null => withKeys(id, p, readJson<S | null>(secFile(p), null)),
    setSecret: (p: string | null, s: S | null) => {
      const map = MESSENGER_KEYS[id] ?? {};
      if (!s) {
        for (const name of Object.values(map)) removeSecret(pw(p), name);
        fs.rmSync(secFile(p), { force: true });
        return;
      }
      const rest = { ...s } as Record<string, unknown>;
      for (const [field, name] of Object.entries(map)) {
        if (typeof rest[field] === 'string' && rest[field]) putSecret(pw(p), { name, value: rest[field] as string, from: 'messenger' });
        delete rest[field];
      }
      // The file stays (it says the messenger is set up, `people` below), without the keys.
      writeJson(secFile(p), rest);
    },
    /** Everyone with a saved secret (the links to start after a restart). */
    people: (): string[] => {
      try {
        return fs.readdirSync(path.join(DATA_DIR, 'channels', id)).filter((k) => fs.existsSync(path.join(DATA_DIR, 'channels', id, k, 'secret.json')));
      } catch {
        return [];
      }
    },
  };
}

/** The person id of a folder name (`keyOf`): 'local' is the single person of a Mac or a one-person server. */
export const personOfKey = (k: string): string | null => (k === 'local' ? null : k);

// ---------- link codes ----------

const codes = new Map<string, { person: string | null; channel: ChannelId; until: number }>();

/** A one-time code (30 min) the person sends to their bot once; that sender is allowed from then on. The person only. */
export function linkCode(person: string | null, id: ChannelId, valid = 30 * 60_000): { code: string; until: number } {
  for (const [k, v] of codes) if (v.until < Date.now() || (v.person === person && v.channel === id)) codes.delete(k);
  const code = `TD-${randomBytes(4).toString('hex').toUpperCase()}`;
  const until = Date.now() + valid;
  codes.set(code, { person, channel: id, until });
  return { code, until };
}

/** Forgets the person's open codes for this messenger (Disconnect: an old code must not link the next bot). */
export function dropCodes(person: string | null, id: ChannelId) {
  for (const [k, v] of codes) if (v.person === person && v.channel === id) codes.delete(k);
}

/** Whether another person of this server already uses this bot (two connections to one bot split its messages). */
export function botTaken<C>(st: { people(): string[]; read(p: string | null): C }, person: string | null, same: (c: C) => boolean): boolean {
  return st.people().some((k) => k !== keyOf(person) && same(st.read(personOfKey(k))));
}

/** The person a code in this text links on this messenger (and forgets the code), else null. */
export function claimCode(id: ChannelId, owner: string | null, text: string, now = Date.now()): boolean {
  const code = /\bTD-[0-9A-F]{8}\b/i.exec(text)?.[0]?.toUpperCase();
  const c = code ? codes.get(code) : undefined;
  if (!c || c.channel !== id || c.until < now || c.person !== owner) return false;
  codes.delete(code!);
  return true;
}

// ---------- text ----------

/** Markdown as plain chat text (WhatsApp style): **bold** → *bold*, headings bold, [label](url) → label (url). */
export function toChatText(md: string): string {
  return md
    .replace(/\r/g, '')
    .replace(/^#{1,6}\s+(.+)$/gm, '*$1*')
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/__(.+?)__/g, '*$1*')
    .replace(/~~(.+?)~~/g, '~$1~')
    .replace(/!\[[^\]]*\]\(([^)]+)\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, url: string) => (label === url ? url : `${label} (${url})`))
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Markdown without any marks, for messengers that show none (iMessage, an email's plain part). */
export function toPlainText(md: string): string {
  return toChatText(md)
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,:;!?]|$)/g, '$1$2')
    .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,:;!?]|$)/g, '$1$2')
    .replace(/```[a-z]*\n?/g, '')
    .replace(/`([^`\n]+)`/g, '$1');
}

/** The language of a code block still open at the end of the text ('' for a plain ```), or null when none is. */
function openFence(text: string): string | null {
  let open: string | null = null;
  for (const m of text.matchAll(/^```(\S*)/gm)) open = open === null ? m[1] : null;
  return open;
}

/** `at`, or one less when a cut there would split an emoji (a surrogate pair) in two. */
export function pairSafe(text: string, at: number): number {
  const c = text.charCodeAt(at - 1);
  return at > 0 && at < text.length && c >= 0xd800 && c <= 0xdbff ? at - 1 : at;
}

/** The first `max` characters of `text`, without half an emoji at the end. */
export const clip = (text: string, max: number) => text.slice(0, pairSafe(text, max));

/** Long text in parts, cut at paragraph or line ends; a code block cut in two stays a code block in both. */
export function chunks(text: string, max = 3500): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const prevLen = rest.length;
    let cut = rest.lastIndexOf('\n\n', max);
    if (cut < max / 2) cut = rest.lastIndexOf('\n', max);
    if (cut < max / 2) cut = rest.lastIndexOf(' ', max);
    if (cut < max / 2) cut = pairSafe(rest, max);
    if (cut < 1) cut = rest.length;
    let part = rest.slice(0, cut).trim();
    rest = rest.slice(cut).trim();
    // A cut inside a code block: close it here and open it again in the next part, so both render as code.
    const fence = openFence(part);
    if (fence !== null && rest) {
      const tag = fence.length <= 32 ? fence : '';
      const reopened = '```' + tag + '\n' + rest;
      if (reopened.length < prevLen) {
        part += '\n```';
        rest = reopened;
      }
    }
    out.push(part);
  }
  if (rest.trim()) out.push(rest.trim());
  return out;
}

// ---------- cards ----------

type AskEv = Extract<ChatEvent, { kind: 'ask' }>;
type DoneEv = Extract<ChatEvent, { kind: 'done' }>;

/** Numbers the person typed as a pick: "2", "1, 3", "1 und 3" → [1, 3] (1-based), within 1..n; else null. */
export function picks(text: string, n: number): number[] | null {
  const t = text.trim();
  if (!/^\d{1,2}(\s*(,|\+|&|and|und|\s)\s*\d{1,2})*\.?$/i.test(t)) return null;
  const nums = [...new Set((t.match(/\d+/g) ?? []).map(Number))];
  return nums.length && nums.every((x) => x >= 1 && x <= n) ? nums : null;
}

/** An agent's issue text (bugreport.ts `offerDraft`): its options are GitHub (`report-send`), Email (`report-email`, while
 *  sending is on) and Not now. */
export const isDraftCard = (ev: AskEv) => !!ev.report && !ev.proposal && ev.options.some((o) => o.reply === 'report-send');

/** The person's app language (Settings › App › Language) for the cards' own texts; English if the settings do not read. */
export function langOf(person: string | null): Language {
  try {
    return getSettings(person).language;
  } catch {
    return 'en';
  }
}

/** Taskdesk's own words to the person's chat (a command's answer, a notice), in their app language: German from
 *  web/i18n/de/server.ts. Never the agent's text, which goes out as it is. */
export const ownWords = (person: string | null, text: string): string => serverTextIn(langOf(person), text);

/** A question card as one message (markdown). With `buttons` the hint says to tap. Taskdesk's own words (the hints,
 *  "Reply with one line each") follow `lang` (German from web/i18n/de/server.ts); the agent's words stay as they are.
 *  `repeat`: the agent's text right before already asked it (`repeatsAsk`), so only the hint and what waits elsewhere
 *  go out, and the person does not read the same question twice. */
export function cardAsk(ev: AskEv, buttons = false, lang: Language = 'en', repeat = false): string {
  const tr = (s: string) => serverTextIn(lang, s);
  // Bold only a plain question: markdown inside it would break the outer ** ("**a **b** c**").
  const lines = repeat ? [] : [`❓ ${/[*_`]/.test(ev.question) ? ev.question : `**${ev.question}**`}`];
  // A callout's marker ("> [!WARNING]", web/cardparts.ts) reads as a sign here.
  const signs: Record<string, string> = { NOTE: 'ℹ️', TIP: '💡', IMPORTANT: '❗', WARNING: '⚠️', CAUTION: '⛔' };
  if (ev.context && !repeat) lines.push('', ev.context.replace(/\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/gi, (_, k: string) => signs[k.toUpperCase()]));
  if (ev.fields?.length) lines.push('', `✏️ ${tr('Reply with one line each:')}`, ...ev.fields.map((f) => `${f.label}: ${f.value ?? (f.placeholder ? tr(`(e.g. ${f.placeholder})`) : '…')}`));
  const opts = ev.options.filter((o) => o.kind !== 'remind');
  if (opts.length) {
    if (!repeat) lines.push('', ...opts.map((o, i) => `${i + 1}. ${o.label}${o.description ? ` – ${o.description}` : ''}`));
    const how = buttons ? 'Tap a choice' : 'Answer with a number';
    // A GitHub card is approved right here: the person's pick is the Send.
    const viaEmail = ev.options.some((o) => o.reply === 'report-email');
    const hint = isDraftCard(ev) ? (buttons ? 'Tap how to report it or Not now, or write what to change.' : viaEmail ? 'Answer 1 for GitHub, 2 for email, 3 to drop it, or write what to change.' : 'Answer 1 to send it, 2 to drop it, or write what to change.') : ev.input ? `${how} or answer in your own words.` : ev.multi ? (buttons ? 'Tap one, or write several numbers (e.g. 1, 3).' : 'Answer with one or more numbers (e.g. 1, 3), or write.') : `${how}, or write.`;
    lines.push('', `_${tr(hint)}_`);
  }
  for (const c of ev.commands ?? []) lines.push('', `▶ ${c.label}:`, '```\n' + c.command + '\n```');
  if (ev.commands?.length) lines.push(`_${tr('Commands run from the Taskdesk app.')}_`);
  if (ev.approval) lines.push('', `🔑 ${ev.approval.label ? tr(`${ev.approval.label} waits in the Taskdesk app.`) : tr('A passkey approval waits in the Taskdesk app.')}`);
  if (ev.browser) lines.push('', `🔐 ${tr('A sign-in waits in the Taskdesk live view:')} ${ev.browser}`);
  for (const l of ev.links ?? []) lines.push(linkLine(l, tr));
  return lines.join('\n').trim();
}

/**
 * A card's link as a messenger may send it (docs/mesh.md, "Pages and links"): a share link becomes the app's deep link
 * (`taskdesk://netshare/<id>`, it opens in the phone app); a page of the server itself, its tailnet or Taskdesk
 * network name, or localhost is left out (no phone opens it from a messenger); public links stay.
 */
export function messengerLink(url: string, hosts: string[] = [...publicHosts(), meshName() ?? '']): string | null {
  const r = routeLink(url, { mesh: true, hosts: hosts.filter(Boolean) });
  if (r.kind === 'share') return shareLink(r.id);
  if (r.kind !== 'web') return null;
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:' && u.protocol !== 'mailto:') return null;
  if (/(^|\.)localhost$|^127\.|^\[::1\]$/i.test(u.hostname)) return null;
  return u.href;
}

const linkLine = (l: { label: string; url: string }, tr: (s: string) => string) => {
  const url = messengerLink(l.url);
  return url ? `🔗 ${l.label}: ${url}` : `🔗 ${l.label} ${tr('(open it in the Taskdesk app)')}`;
};

/** A done card as one message (markdown), its own words in `lang` like cardAsk. */
export function cardDone(ev: DoneEv, buttons = false, lang: Language = 'en'): string {
  const tr = (s: string) => serverTextIn(lang, s);
  const lines = [`✅ ${ev.summary}`];
  const steps = (ev.nextSteps ?? []).filter((s) => s.kind !== 'remind');
  if (steps.length) {
    lines.push('', `**${tr('Next:')}**`);
    steps.forEach((s, i) => lines.push(`${i + 1}. ${s.label}${s.description ? ` – ${s.description}` : ''}`));
    lines.push('', `_${tr(buttons ? 'Tap a step to go on.' : 'Reply with a number (or several) to go on.')}_`);
  }
  for (const l of ev.links ?? []) lines.push(linkLine(l, tr));
  return lines.join('\n');
}

/** What an event of the chat task sends (markdown, media, a card's choices), or null. */
/** `before`: the agent's text right before the event (`textBefore`); a card that only repeats it leaves its question out. */
export function outgoingMd(ev: ChatEvent, buttons = false, lang: Language = 'en', before: string | null = null): { text: string; media: string[]; choices?: { label: string }[]; card?: string } | null {
  if (ev.hidden) return null;
  if (ev.kind === 'assistant') return ev.text.trim() ? { text: ev.text, media: [] } : null;
  if (ev.kind === 'ask') {
    if (ev.deciding || ev.proposal) return null;
    const opts = ev.options.filter((o) => o.kind !== 'remind');
    return { text: cardAsk(ev, buttons, lang, !!before && repeatsAsk(ev, before)), media: ev.media ?? [], ...(opts.length ? { choices: opts.map((o) => ({ label: o.label })), card: ev.id } : {}) };
  }
  if (ev.kind === 'done') {
    const steps = (ev.nextSteps ?? []).filter((s) => s.kind !== 'remind');
    return { text: cardDone(ev, buttons, lang), media: ev.media ?? [], ...(steps.length ? { choices: steps.map((s) => ({ label: s.label })), card: ev.id } : {}) };
  }
  if (ev.kind === 'error') return { text: `⚠️ ${ev.text}`, media: [] };
  return null;
}

/** The event right before `id`, past the orchestrator's and Taskdesk's own rows. */
function eventBefore(events: ChatEvent[], id: string): ChatEvent | null {
  const i = events.findIndex((e) => e.id === id);
  for (let j = (i < 0 ? events.length : i) - 1; j >= 0; j--) {
    const e = events[j];
    if (e.kind === 'orchestrator' || e.kind === 'activity' || e.hidden) continue;
    return e;
  }
  return null;
}

/** Whether the event comes right after the open question card (only the orchestrator's and Taskdesk's own rows between). */
export function afterOpenAsk(events: ChatEvent[], id: string): boolean {
  const e = eventBefore(events, id);
  return e?.kind === 'ask' && openAsk([e])?.id === e.id;
}

/** The agent's text right before the event (only the orchestrator's and Taskdesk's own rows between), if any. */
export function textBefore(events: ChatEvent[], id: string): string | null {
  const e = eventBefore(events, id);
  return e?.kind === 'assistant' ? e.text : null;
}

/** Text compared loosely: lower case, no markdown marks or punctuation, single spaces. */
const loose = (s: string) => s.toLowerCase().replace(/[*_`~#>\[\]()"'„“”‘’.,:;!?¿¡-]/g, ' ').replace(/\s+/g, ' ').trim();

/** Whether the agent's text already asks the card's question: it holds the question itself, or every choice of it
 *  (the agent wrote the question in its text and put it up with ask_user as well; both would reach the messenger). */
export function repeatsAsk(ev: AskEv, text: string): boolean {
  const t = loose(text);
  const q = loose(ev.question);
  if (q.length >= 8 && t.includes(q)) return true;
  const opts = ev.options.filter((o) => o.kind !== 'remind').map((o) => loose(o.label));
  return opts.length >= 2 && opts.every((o) => o.length >= 3 && t.includes(o));
}

/** Whether a card of the person's chat (its event id) still takes a pick: the open question or the open done card. */
export function cardOpen(person: string | null, card: string): boolean {
  const id = chatTaskId(person);
  if (!id) return false;
  const evs = getEvents(id);
  return openAsk(evs)?.id === card || openDone(evs)?.id === card;
}

/** The open question card of the task (not answered, closed or still being decided), if any. */
export function openAsk(events: ChatEvent[]): AskEv | undefined {
  const ev = [...events].reverse().find((e): e is AskEv => e.kind === 'ask' && !e.hidden);
  return ev && !ev.answered && !ev.closed && !ev.deciding && !ev.proposal ? ev : undefined;
}

/** The newest done card while its next steps are still open, if any. */
export function openDone(events: ChatEvent[]): DoneEv | undefined {
  const last = [...events].reverse().find((e) => (e.kind === 'done' || e.kind === 'user' || e.kind === 'ask') && !e.hidden);
  return last?.kind === 'done' && last.chosen === undefined && last.nextSteps?.some((s) => s.kind !== 'remind') ? last : undefined;
}

/** How a message goes into the chat task: an API call (path below /api/tasks/<id>/) and its body. */
export function routeReply(events: ChatEvent[], text: string, voice?: string): { action: 'reply' | 'next'; body: Record<string, unknown> } {
  const ask = openAsk(events);
  if (ask) {
    const opts = ask.options.filter((o) => o.kind !== 'remind');
    const nums = !voice ? picks(text, opts.length) : null;
    if (nums && (ask.multi || nums.length === 1)) {
      const chosen = nums.map((i) => opts[i - 1].reply ?? opts[i - 1].label);
      return { action: 'reply', body: { text: chosen.join('\n'), askId: ask.id } };
    }
    return { action: 'reply', body: { text, askId: ask.id, ...(voice ? { voice } : {}) } };
  }
  const done = openDone(events);
  if (done && !voice) {
    const steps = (done.nextSteps ?? []).map((s, i) => ({ s, i })).filter((x) => x.s.kind !== 'remind');
    const nums = picks(text, steps.length);
    if (nums) return { action: 'next', body: { indices: nums.map((n) => steps[n - 1].i) } };
  }
  return { action: 'reply', body: { text, ...(voice ? { voice } : {}) } };
}

/** An agent's text that starts with "[re #12]": the number of the message it answers, and the text without it. */
export function replyRef(text: string): { ref: number | null; text: string } {
  const m = /^\s*\[re #(\d+)\]\s*/i.exec(text);
  return m ? { ref: Number(m[1]), text: text.slice(m[0].length) } : { ref: null, text };
}

// ---------- the person's messages by number ----------

/** Per person: their recent messages by a short number ("[#12]" in the task), for reactions and quoted replies. */
const inbox = new Map<string, { n: number; msgs: Map<number, { channel: ChannelId; native: unknown }> }>();
function fileRef(person: string | null, ch: ChannelId, native: unknown): number {
  const box = inbox.get(keyOf(person)) ?? { n: chatState(person).n ?? 0, msgs: new Map() };
  inbox.set(keyOf(person), box);
  box.msgs.set(++box.n, { channel: ch, native });
  writeChatState(person, { n: box.n });
  if (box.msgs.size > 200) box.msgs.delete(box.msgs.keys().next().value!);
  return box.n;
}
const refMsg = (person: string | null, n?: number) => {
  const box = inbox.get(keyOf(person));
  return box?.msgs.get(n ?? box.n);
};

// ---------- incoming ----------

/** Incoming messages of one line, one after the other: a text written after a voice note or a photo (whose download
 *  takes a while) reaches the agent after it. A hung one holds the rest for 2 min at most. */
const inQueues = new Map<string, Promise<unknown>>();
export function inOrder<T>(key: string, run: () => Promise<T>, waitMs = 120_000): Promise<T> {
  const prev = inQueues.get(key);
  const next = (async () => {
    if (prev) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([prev.then(() => undefined, () => undefined), new Promise<void>((ok) => (timer = setTimeout(ok, waitMs)))]);
      clearTimeout(timer);
    }
    return run();
  })();
  inQueues.set(key, next);
  void next.then(
    () => inQueues.get(key) === next && inQueues.delete(key),
    () => inQueues.get(key) === next && inQueues.delete(key),
  );
  return next;
}

/** Any audio as the 16 kHz mono WAV the transcription takes (ffmpeg). */
export function wavOf(audio: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-ar', '16000', '-ac', '1', '-f', 'wav', 'pipe:1']);
    const out: Buffer[] = [];
    let err = '';
    p.stdout.on('data', (d: Buffer) => out.push(d));
    p.stderr.on('data', (d: Buffer) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(err.trim() || `ffmpeg ${code}`))));
    p.stdin?.on('error', () => {}); // EPIPE when it exited first: never crash the service
    p.stdin.end(audio);
  });
}

/** A file the person sent, under their uploads folder (the agent reads it by path; /media knows whose it is). */
export function saveFile(buf: Buffer, name: string, tag: string, person: string | null): string {
  const safe = safeFileName(name, 'file');
  const dir = path.join(uploadsDir(person), new Date().toISOString().slice(0, 10));
  fs.mkdirSync(dir, { recursive: true });
  return writeUnique(dir, `${Date.now().toString(36)}-${tag}-${safe}`, buf);
}

/** One message of the person from a messenger. The adapter checked the sender already. */
export type InMsg = {
  text: string;
  /** A voice note (any audio format). */
  audio?: Buffer;
  /** Files the person sent, saved already (saveFile). */
  files?: string[];
  /** The text of the message it replies to. */
  quoted?: string;
  /** The adapter's handle of this message (reactions, quoted answers). */
  native?: unknown;
  /** A button press: its text is the choice's number. */
  pick?: boolean;
  /** With `pick`: the card the button belonged to; a closed or replaced card's button picks nothing. */
  card?: string;
};

/** A person's message into the chat (logged, then into the chat task). */
export async function inbound(person: string | null, ch: ChannelId, m: InMsg): Promise<void> {
  // A person taken off a shared server: their messenger may still deliver, their agent must not run.
  if (person !== null && isMultiplayer() && !getPerson(person)) return;
  if (m.pick && m.card && !cardOpen(person, m.card)) return void say(person, ownWords(person, 'That question is closed already.'), [], { log: false, via: channel(ch) });
  if (chatState(person).via !== ch) writeChatState(person, { via: ch });
  // The person's own words: commands and picks are read from these, without the quote.
  const own = m.text.trim();
  let text = own;
  if (m.quoted?.trim()) {
    const qt = m.quoted.trim();
    text = `(Replying to: "${qt.length > 300 ? `${qt.slice(0, 299)}…` : qt}")\n${text}`;
  }
  if (m.files?.length) text = `${text}\n\nAttached files (open them with the Read tool):\n${m.files.map((f) => `- ${f}`).join('\n')}`.trim();
  const voice = m.audio ? saveVoice(await wavOf(m.audio), person).id : undefined;
  if (!text && !voice) return;
  const ref = m.pick ? undefined : fileRef(person, ch, m.native);
  const at = Date.now();
  if (voice) void voiceResult(voice).then((r) => appendChat(person, { at, from: 'person', ref, text: joinVoice(text, r.text) || '(voice message, not transcribed)', voice: true }), () => {});
  else appendChat(person, { at, from: 'person', ref, text });
  await deliver(person, text, voice, ref, ch, m.files?.length ? text : own);
}

/** Commands the person can write instead of a message. */
const COMMANDS: Record<string, string> = { '/new': 'new', '/neu': 'new', '/stop': 'stop', '/help': 'help', '/start': 'help' };

/** Chats whose messenger message is being delivered now: their person message is not mirrored back. */
const inboundNow = new Set<string>();
/** People whose messenger message is starting a new chat task right now (its first message is not sent back either). */
const startingFor = new Set<string>();

/** The person's message into the chat task (starting it when there is none). */
export async function deliver(person: string | null, text: string, voice?: string, ref?: number, ch?: ChannelId, own = text) {
  const ctx: Ctx = person ? { person, actor: { kind: 'person', person } } : { person: null, actor: { kind: 'system' } };
  const st = chatState(person);
  const live = (t: Task | undefined): t is Task => !!t && (person === null || t.owner === person);
  const task = st.taskId ? getTask(st.taskId) : undefined;
  // The whole message is the command ("/new", Telegram's "/new@my_bot"); "/new idea: …" is a message.
  const cmd = !voice ? COMMANDS[own.trim().toLowerCase().replace(/@\w+$/, '')] : undefined;
  if (cmd === 'help') return say(person, `${ownWords(person, 'Write or speak to me like in any chat. Numbers answer my questions and pick next steps.')}\n${ownWords(person, channel(ch)?.commands ?? '/new: start a fresh chat\n/stop: stop what I am doing')}`);
  if (cmd === 'new') {
    newChat(person);
    return say(person, ownWords(person, 'OK, the next message starts a fresh chat.'));
  }
  // After help and new, which do not call the API: the first load of tools.ts is slow (a test that sends /new should not wait for it).
  const { callApi } = await import('./tools.ts');
  if (cmd === 'stop') {
    if (live(task)) await callApi(ctx, 'POST', `/api/tasks/${task.id}/stop`);
    return say(person, ownWords(person, 'Stopped.'));
  }
  if (live(task)) {
    inboundNow.add(task.id);
    try {
      const r = routeReply(getEvents(task.id), own, voice);
      // An ordinary message (not a pick) goes with its quote and number.
      if (r.action === 'reply' && r.body.text === own) r.body.text = ref ? `[#${ref}] ${text}`.trim() : text;
      const res = await callApi(ctx, 'POST', `/api/tasks/${task.id}/${r.action}`, { ...r.body, mode: 'continue' });
      if (res.status < 400) return;
      // A next step that cannot be picked any more: send it as a plain message.
      if (r.action === 'next') {
        const again = await callApi(ctx, 'POST', `/api/tasks/${task.id}/reply`, { text, mode: 'continue' });
        if (again.status < 400) return;
      }
      console.error(`[chat] reply failed: ${JSON.stringify(res.body)}`);
      return say(person, ownWords(person, `⚠️ Taskdesk could not take this message (${(res.body as { error?: string })?.error ?? res.status}).`));
    } finally {
      inboundNow.delete(task.id);
    }
  }
  const title = ch === 'whatsapp' ? 'WhatsApp' : 'Personal Assistant';
  startingFor.add(keyOf(person));
  const res = await callApi(ctx, 'POST', '/api/tasks', { prompt: ref ? `[#${ref}] ${text}`.trim() : text, cwd: '~', channel: 'whatsapp', title, ...(voice ? { voice } : {}) }).finally(() => startingFor.delete(keyOf(person)));
  const id = (res.body as { id?: string })?.id;
  if (res.status >= 400 || !id) {
    console.error(`[chat] new chat failed: ${JSON.stringify(res.body)}`);
    return say(person, ownWords(person, `⚠️ Taskdesk could not start the chat (${(res.body as { error?: string })?.error ?? res.status}).`));
  }
  writeChatState(person, { taskId: id });
}

// ---------- outgoing ----------

const queues = new Map<string, Promise<void>>();

/** Fails when `c` would leave one of these files out: the same rule its `send` reads them by. */
function checkMedia(person: string | null, c: Channel, media: string[]) {
  const types = c.mediaTypes ?? MEDIA_TYPES;
  const max = c.mediaMax ?? MEDIA_MAX;
  const bad = media.filter((f) => !types.includes(path.extname(f).toLowerCase()) || !mediaReadableFor(person, f, max));
  if (!bad.length) return;
  const names = (files: string[]) => files.map((f) => `"${f}"`).join(', ');
  const locked = bad.filter((f) => mediaProblem(f) === 'unreadable');
  throw new Error(
    `Nothing was sent: ${c.label} cannot send ${names(bad)}. media takes absolute paths of existing ${types.join('/')} files the person may see, at most ${max / 1_000_000} MB each, under ~/ui-walkthroughs or ~/.taskdesk/uploads. ${locked.length ? `Taskdesk may not read ${names(locked)}: run chmod g+r on it. ` : ''}Copy or convert the file, or send the text without it.`,
  );
}

/** Sends markdown (and media, and a card's choices) to the person's chat, in order, on the messenger they use. */
/** `strict`: the returned promise fails when this message did not go out (the queue goes on either way), and a file the
 *  messenger cannot send stops the whole message. */
export function say(person: string | null, md: string, media: string[] = [], o: { log?: boolean; choices?: { label: string }[]; card?: string; via?: Channel; strict?: boolean } = {}): Promise<void> {
  const key = keyOf(person);
  const job = (queues.get(key) ?? Promise.resolve()).then(async () => {
    const c = o.via ?? replyChannel(person);
    if (!c) {
      if (o.strict) throw new Error('No messenger is connected');
      return;
    }
    if (o.strict) checkMedia(person, c, media);
    if (o.log !== false) appendChat(person, { ...agentEntry(Date.now(), md), ...(media.length ? { text: [md, ...media.map((f) => `[sent ${path.basename(f)}]`)].join('\n') } : {}) });
    const re = replyRef(md);
    const q = re.ref ? refMsg(person, re.ref) : undefined;
    const parts = chunks(re.text, c.maxLen).map((p) => c.format(p)).filter((p) => p.trim());
    await c.send(person, { parts, media, ...(o.choices?.length ? { choices: o.choices, ...(o.card ? { card: o.card } : {}) } : {}), ...(q && q.channel === c.id ? { quote: q.native } : {}) });
  });
  const safe = job.catch((e) => console.error(`[chat] ${key}: send failed: ${(e as Error).message}`));
  queues.set(key, safe);
  return o.strict ? job : safe;
}

/** One line from Taskdesk itself to the person's chat while a messenger is up (logins.ts: a connector that broke);
 *  nothing otherwise. It goes past the chat task: the agent does not see it. */
export async function notifyChat(person: string | null, text: string): Promise<void> {
  if (!chatLive(person)) return;
  await say(person, ownWords(person, text));
}

/** One emoji (or '' to remove it) as a reaction on a message of the person (its number `to`, else their last one). */
export async function react(person: string | null, emoji: unknown, to?: unknown): Promise<{ ok: true }> {
  if (typeof emoji !== 'string' || emoji.length > 16 || /[\p{L}\p{N}\s]/u.test(emoji.replace(/[\u{1F1E6}-\u{1F1FF}]/gu, ''))) throw new Error('emoji: one emoji, or "" to remove the reaction');
  const msg = refMsg(person, to == null ? undefined : Number(to));
  if (!msg) throw new Error(to == null ? 'no message to react to yet' : `no message #${to}`);
  const c = channel(msg.channel);
  if (!c?.live(person)) throw new Error(`${c?.label ?? msg.channel} is not connected`);
  if (!c.react) return { ok: true }; // a messenger without reactions (email): nothing to do
  await c.react(person, msg.native, emoji);
  return { ok: true };
}

/** A message to the person's chat on purpose (a scheduled run's alert or summary). "[re #12]" quotes. */
export async function sendText(person: string | null, text: unknown, files: unknown = []): Promise<{ ok: true }> {
  if (typeof text !== 'string' || !text.trim() || text.length > 20_000) throw new Error('text: the message (1 to 20000 characters)');
  if (!Array.isArray(files) || !files.every((f): f is string => typeof f === 'string')) throw new Error('media: a list of absolute paths');
  if (!chatLive(person)) throw new Error('No messenger is connected');
  // A message the messenger refused is an error for the caller (a scheduled run's alert), never "sent".
  await say(person, text, files, { strict: true });
  return { ok: true };
}

let typing: NodeJS.Timeout | null = null;
/** Events already sent (by id). */
const sentEvents = new Set<string>();
let started = false;

/** Sends the chat tasks' messages to the messengers (once, at startup). */
export function startChannels() {
  if (started) return;
  started = true;
  onChange((msg) => {
    const m = msg as { type?: string; taskId?: string; event?: ChatEvent; patch?: boolean };
    if (m.type !== 'event' || !m.taskId || !m.event) return;
    // Only new events go out, and a question card when it opens: ask_user makes it "deciding" (the orchestrator may
    // answer it) and opens it with an update. Other updates (a card answered or closed) never go out again, also
    // after a restart, when the list of sent events is empty.
    if (m.patch && !(m.event.kind === 'ask' && openAsk([m.event])?.id === m.event.id)) return;
    const task = getTask(m.taskId);
    if (!isChatTask(task)) return;
    // An event goes out once (a second emit of the same event, e.g. from a resumed turn).
    if (sentEvents.has(m.event.id)) return;
    const person = task.owner ?? null;
    // The person wrote in the app (the chat opens like a Bot there): into the chat log, and to the messenger so the
    // chat there stays whole. A message that came from a messenger is not sent back.
    if (m.event.kind === 'user') {
      if (m.event.by !== 'person') return;
      const fromMessenger = inboundNow.has(task.id) || startingFor.has(keyOf(person));
      remember(m.event.id);
      if (fromMessenger) return;
      const text = m.event.text.trim();
      if (!text) return;
      appendChat(person, { at: m.event.at, from: 'person', text });
      void say(person, `💻 In Taskdesk: ${text}`, [], { log: false });
      return;
    }
    // A scheduled run's own text stays in the task: a run reaches the chat only on purpose (POST /api/chat/send).
    if (m.event.kind === 'assistant' && task.freshRun) return;
    // Text right after an open question in the same turn ("Waiting for your pick.", or the question once more in
    // other words): the question is the message (whatsappNote: no text after ask_user).
    if (m.event.kind === 'assistant' && afterOpenAsk(getEvents(task.id), m.event.id)) return;
    const c = replyChannel(person);
    // The card's question already went out as the agent's text just before: only the hint (and buttons) follow.
    const before = m.event.kind === 'ask' ? textBefore(getEvents(task.id), m.event.id) : null;
    const out = outgoingMd(m.event, !!c?.buttons, langOf(person), before);
    if (!out) return;
    remember(m.event.id);
    // The same messenger the text was made for (buttons or numbers), even if `via` changes meanwhile.
    void say(person, out.text, out.media, { choices: out.choices, card: out.card, ...(c ? { via: c } : {}) });
  });
  typing ??= setInterval(() => {
    for (const t of listTasks()) {
      if (!t.busy || !isChatTask(t)) continue;
      try {
        replyChannel(t.owner ?? null)?.typing?.(t.owner ?? null);
      } catch {
        // typing is only a hint
      }
    }
  }, 8000);
  typing.unref();
}

function remember(id: string) {
  sentEvents.add(id);
  if (sentEvents.size > 2000) sentEvents.delete(sentEvents.values().next().value!);
}

/** The state of every messenger for the person (GET /api/chat). */
export function chatSummary(person: string | null) {
  const st = chatState(person);
  return {
    taskId: st.taskId,
    via: replyChannel(person)?.id ?? null,
    channels: channels()
      .filter((c) => c.available())
      .map((c) => ({ id: c.id, label: c.label, linked: c.linked(person), live: c.live(person) })),
  };
}
