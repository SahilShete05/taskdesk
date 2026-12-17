// Stored rows the chat does not show (pure). The stored events stay as they are: the agent's transcript and the
// Markdown export still have them; only what the server sends to the apps (withItems, the live messages) leaves them
// out, so the web, the desktop app, the iPhone and Android drop them alike, in old chats too.
//
// 1. Codex's warning about the hook-trust flag Taskdesk itself sets (server/codexhooks.ts): `codex exec` prints it
//    twice at the start of every turn. It says nothing to the person.
// 2. The message Taskdesk sends the agent after a usage-limit move ("{from} ran out of quota (…). Taskdesk moved this
//    chat to {to}. Continue where you stopped.", or the automatic fallback's "{to} has room while {from} is at its
//    usage limit. Taskdesk moved this chat to {to}…"), when the activity row of that move ("Moved from {from} to {to}:
//    …") comes right before it: both say the same, so the activity row alone shows.
// 3. Redundant login-expired rows when the chat's login-expired banner already shows (`limitLogin`), and raw
//    "Failed to authenticate…" assistant error echoes right before a login-expired notice or banner.
// 4. Consecutive duplicate Taskdesk system/status notices (e.g. an automation or status row recorded twice in a row).
import { noteItem } from './noteitem.ts';

type Ev = { kind?: unknown; text?: unknown; by?: unknown; act?: unknown; at?: unknown; labelKey?: unknown; labelVars?: unknown } & Record<string, unknown>;
export type HiddenRowOpts = {
  /** Whether the task is currently showing the login-expired limit banner. */
  limitLogin?: boolean;
  /** Whether the task is currently showing any limit banner (`pending === 'limit' && status === 'input'`). */
  limitBanner?: boolean;
};

/** Codex's own words about the flag Taskdesk sets (`--dangerously-bypass-hook-trust`), with or without backticks. */
const HOOK_TRUST = /^`?--dangerously-bypass-hook-trust`? is enabled\b/;

/** A line of the engine that only echoes Taskdesk's own setup. */
export const isOwnFlagNotice = (text: unknown): boolean => typeof text === 'string' && HOOK_TRUST.test(text.trim());

/** A login-expired status row (already shown by the login-expired limit banner when `limitLogin` is active). */
const LOGIN_EXPIRED_STATUS = /\blogin expired\b|rejected the token of this Claude account/i;
/** A status/error row already covered by the active limit banner (`limitNoModel`, `limitSignedOut`, `limitFailed`, `limitRemoved`, usage limit). */
const LIMIT_BANNER_STATUS = /No AI model is connected yet\.|Switch the account or provider \(⇧A\) to go on\.|could not finish the turn:[\s\S]+Taskdesk goes on when another subscription has room\./;
const LIMIT_BANNER_ERROR = /^The provider "[^"]+" of this task was removed\./;
/** A raw authentication error echoed by the engine as an assistant row. */
const AUTH_ERROR_ECHO = /^Failed to authenticate\b/i;

export const isLoginExpiredStatus = (ev: Ev): boolean => ev.kind === 'status' && typeof ev.text === 'string' && LOGIN_EXPIRED_STATUS.test(ev.text);
export const isLimitBannerNotice = (ev: Ev): boolean =>
  (ev.kind === 'status' && typeof ev.text === 'string' && (LOGIN_EXPIRED_STATUS.test(ev.text) || LIMIT_BANNER_STATUS.test(ev.text))) ||
  (ev.kind === 'error' && typeof ev.text === 'string' && LIMIT_BANNER_ERROR.test(ev.text));
export const isAuthErrorEcho = (ev: Ev): boolean => ev.kind === 'assistant' && typeof ev.text === 'string' && AUTH_ERROR_ECHO.test(ev.text.trim());

/** The labels of Taskdesk's message to the agent after a move at a usage limit (shared/items/noteitem.ts SYSTEM). */
const MOVE_KEYS = new Set([
  '{from} ran out of quota ({why}). Taskdesk moved this task to {to}. Continue where you stopped.',
  '{from} is signed out ({why}). Taskdesk moved this task to {to}. Continue where you stopped.',
  '{to} has room while {from} is at its usage limit. Taskdesk moved this task to {to}. Continue where you stopped.',
]);
const MOVE_TEXT = /^(.+?) (?:ran out of quota|is signed out) \([\s\S]+?\)\. Taskdesk moved this (?:task|chat) to /;
const FALLBACK_TEXT = /^.+? has room while (.+?) is at its usage limit\. Taskdesk moved this (?:task|chat) to /;
/** How far apart the activity row and the message may be (runner.ts writes them one after the other). */
const ECHO_MS = 60_000;

const vars = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {});

/** The `from` of Taskdesk's move message, or null when `ev` is not one. */
function moveFrom(ev: Ev): string | null {
  if (ev.kind !== 'user' || ev.by !== 'system') return null;
  if (typeof ev.text === 'string') {
    const m = MOVE_TEXT.exec(ev.text.trim()) ?? FALLBACK_TEXT.exec(ev.text.trim());
    if (m) return m[1];
  }
  let key = typeof ev.labelKey === 'string' ? ev.labelKey : undefined;
  let v = vars(ev.labelVars);
  if (!key && typeof ev.text === 'string') {
    const n = noteItem({ kind: 'user', text: ev.text, by: 'system' });
    key = n.labelKey;
    v = vars(n.labelVars);
  }
  return key && MOVE_KEYS.has(key) && typeof v.from === 'string' ? v.from : null;
}

/** The `from` of a "Moved from {from} to {to}…" activity row, or null. */
function movedFrom(ev: Ev): string | null {
  if (ev.kind !== 'activity' || ev.act !== 'provider') return null;
  const v = vars(ev.labelVars);
  if (typeof v.from === 'string') return v.from;
  const m = typeof ev.text === 'string' ? /^Moved from (.+?) to /.exec(ev.text) : null;
  return m ? m[1] : null;
}

/** Canonical comparison key for consecutive duplicate Taskdesk notes (status or system user rows). */
function noteDupKey(ev: Ev): string | null {
  const isSys = ev.kind === 'user' && ev.by === 'system';
  if (ev.kind !== 'status' && !isSys) return null;
  const text = typeof ev.text === 'string' ? ev.text.replace(/\s+/g, ' ').trim() : '';
  if (!text) return null;
  return `${String(ev.kind)}:${isSys ? 'system' : ''}:${text}`;
}

/** Whether the row `ev`, with `prev` the event stored right before it (and optional `next`), is one the chat leaves out. */
export function hiddenRow(ev: Ev, prev?: Ev | null, opts: HiddenRowOpts = {}, next?: Ev | null): boolean {
  if ((ev.kind === 'status' || ev.kind === 'error') && isOwnFlagNotice(ev.text)) return true;
  if (opts.limitLogin && isLoginExpiredStatus(ev)) return true;
  if (opts.limitBanner && isLimitBannerNotice(ev)) return true;
  if (isAuthErrorEcho(ev) && (opts.limitLogin || opts.limitBanner || (next ? isLoginExpiredStatus(next) : false))) return true;
  if (prev) {
    const k = noteDupKey(ev);
    if (k && k === noteDupKey(prev)) return true;
  }
  const from = moveFrom(ev);
  if (!from || !prev) return false;
  const near = typeof ev.at === 'number' && typeof prev.at === 'number' ? Math.abs(ev.at - prev.at) <= ECHO_MS : true;
  return near && movedFrom(prev) === from;
}

/** The list without the rows the chat leaves out (the same list when it has none). */
export function shownRows<E extends object>(list: E[], opts: HiddenRowOpts = {}): E[] {
  let out: E[] | null = null;
  let lastShown: Ev | null = null;
  for (let i = 0; i < list.length; i++) {
    const ev = list[i] as Ev;
    const prev = i > 0 ? (list[i - 1] as Ev) : null;
    const next = i + 1 < list.length ? (list[i + 1] as Ev) : null;
    // Compare against both immediate stored prev (for activity+move pairs) and lastShown (for chains of duplicate notes).
    const hide = hiddenRow(ev, prev, opts, next) || (lastShown !== prev && hiddenRow(ev, lastShown, opts, next));
    if (hide) {
      out ??= list.slice(0, i);
    } else {
      if (out) out.push(list[i]);
      lastShown = ev;
    }
  }
  return out ?? list;
}
