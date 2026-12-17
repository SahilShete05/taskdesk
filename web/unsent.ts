// A message I send shows in the chat at once (optimistic.ts `send`) and goes to the service in the background. These
// rules settle it with what the service has, also across a restart of the service or a reconnect of the app: a send
// whose answer was lost while the service got the message shows as sent; a send that really did not get through shows
// "Not sent" with Retry. Pure, tested in unsent.test.ts.
import type { ChatEvent } from "./api.ts";

/** `sending`: the call runs. `sent`: the service answered OK, its copy of the event is not here yet. `failed`: the call
 *  did not get through (network, timeout, the service restarting): the bubble shows Retry. */
export type SendState = "sending" | "sent" | "failed";

export type PendingMsg = {
  ev: Extract<ChatEvent, { kind: "user" }>;
  /** the task's event ids when it was sent: the service's copy is a new one */
  seen: Set<string>;
  state: SendState;
  /** when the state last changed */
  at: number;
};

/** A sent message the service answered for but whose event did not come stays at most this long (a full load of the
 *  chat settles it sooner). */
export const SENT_KEEP_MS = 15_000;
/** A full load of the chat that finished this long after the service's OK is the truth: the event is in it, or the
 *  service shows it under another text (a note, files). */
export const SYNC_GRACE_MS = 2_000;
/** The longest the reply call may run before it counts as not sent (api.ts `reply`): the service answers at once. */
export const SEND_TIMEOUT_MS = 30_000;

const same = (a: string, b: string) => a.trim() === b.trim();

/** The service's copy of a local message: a new event (not there when it was sent) from the person with the same text. */
export function isEcho(e: ChatEvent, l: Pick<PendingMsg, "ev" | "seen"> & { state?: SendState }): boolean {
  if (l.seen.has(e.id) || e.kind !== "user" || e.by !== "person") return false;
  // In a team task the service's copy names its author: another person's text or voice message is never the copy
  // of mine, also not of a dictated message sent as text before its transcript was ready.
  if (l.ev.person !== undefined && e.person !== l.ev.person) return false;
  // A voice message: the first new voice event (its text changes once the transcript is ready). Dictated text sent
  // before it was ready (`asText`): with Apple Speech the app sends the finished text as a plain message, so the
  // first new message of the person counts too (its text was not known when the bubble showed).
  if (l.ev.voice) {
    // After an upload failed, an unrelated later message must not discard the only copy of the recording.
    if (l.state === "failed") return !!e.voice && e.voice.id === l.ev.voice.id;
    return !!e.voice || !!l.ev.voice.asText;
  }
  const t = l.ev.text.trim();
  return same(e.text, t) || e.text.startsWith(`${t}\n\nAttached files`) || e.text.startsWith(`${t}\n\nElements picked in the local browser`) || e.text.startsWith(`${t}\n\nElements picked in the preview`);
}

/**
 * The call failed in a way that says nothing about the message itself: the network, a timeout, the service restarting
 * (a proxy's 502/503/504). Such a message may still be sent again (Retry). Anything else is the service's refusal
 * ("Empty reply", a command not allowed): sending it again would fail the same way.
 */
export function isLost(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  if (e.name === "TypeError" || e.name === "AbortError" || e.name === "TimeoutError" || e.name === "NetworkError") return true;
  return /^HTTP (0|502|503|504)$/.test(e.message);
}

/** The time of the newest event the chat had when a message was sent: the service adds its copy later (event times are
 *  the service's clock, store.ts addEvent). An older page of the chat (scrolling up, Show earlier items, ⌘F, a quote)
 *  brings events that were never in `seen`, all older than that: an earlier message of mine with the same text, or any
 *  earlier voice message, is not the copy. */
function sentAfter(evs: ChatEvent[], seen: Set<string>): number {
  let at = -Infinity;
  for (const e of evs) if (seen.has(e.id) && e.at > at) at = e.at;
  return at;
}

/**
 * The local messages that still show, given the service's events of the task. `synced`: when the last full load of
 * the chat finished (null: none since). Each service echo settles at most one local send, in send order. An echoed
 * message goes in any state; a `sent` one also goes after a full load that came later than its OK, or after
 * SENT_KEEP_MS while online.
 */
export function settle(msgs: PendingMsg[], evs: ChatEvent[], now: number, synced: number | null, online: boolean): PendingMsg[] {
  const consumed = new Set<string>();
  const remaining = msgs.filter((m) => {
    const after = sentAfter(evs, m.seen);
    const echo = evs.find((e) => !consumed.has(e.id) && e.at >= after && isEcho(e, m));
    if (echo) {
      consumed.add(echo.id);
      return false;
    }
    if (m.state !== "sent") return true;
    if (synced !== null && synced - m.at >= SYNC_GRACE_MS) return false;
    return !(online && now - m.at > SENT_KEEP_MS);
  });
  // Once the matched bubble is gone, a reconnect may still show its echo to the remaining sends.
  return consumed.size ? remaining.map((m) => ({ ...m, seen: new Set([...m.seen, ...consumed]) })) : remaining;
}
