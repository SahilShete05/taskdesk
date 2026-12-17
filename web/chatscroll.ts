// The chat holds still while the person reads. Only a chat scrolled to the very bottom follows what comes in; scrolled
// up even a little, nothing moves: new rows only add below, and rows above that change size (an image loads, the first
// frame's older rows come in) never push the text in view away. A pill counts the messages that came in meanwhile and
// takes the person to the bottom again. The same rules run in the phone apps (iPhone `ChatScroll.swift`, Android
// `ChatScroll.kt`) over `chatscroll.cases.json`: change them together.

/** How far from the bottom still counts as at the bottom: rounding of fractional pixels only, not a real scroll. */
export const BOTTOM_SLACK = 4;

export function atBottom(scrollHeight: number, scrollTop: number, clientHeight: number): boolean {
  return scrollHeight - scrollTop - clientHeight <= BOTTOM_SLACK;
}

/** A scroll event of a chat that follows the bottom, not at the bottom now: does the person leave the bottom? Only when
 *  the chat moved up (`top` below the last one, `prevTop`): the person scrolled towards older messages. Content that
 *  grew below the view (a widget or an image that loads, the chat getting narrower when the side panel opens) moves
 *  nothing, and the event only reported the gap the chat closes at once: it keeps following. Without this a chat opened
 *  together with such growth stayed somewhere in the middle. Web only (the phone apps leave the bottom on a drag).
 *  Within the slack every step up counts: a slow scroll moves 1 px per event or less, and each piece of text the agent
 *  writes brings the chat back to the bottom (`bottom`, the furthest `top`) in between. */
export function leavesBottom(prevTop: number, top: number, bottom: number): boolean {
  return bottom - top > BOTTOM_SLACK ? top < prevTop - 1 : top < prevTop && bottom - top >= 0.5;
}

type Ev = { kind: string; hidden?: unknown; by?: unknown };

/** A row the pill counts as a message: what the agent writes, a card, a done report, an error. Tool calls, status rows
 *  and the person's own messages do not count. */
export function isNewMessage(ev: Ev): boolean {
  if (ev.hidden) return false;
  return ev.kind === "assistant" || ev.kind === "ask" || ev.kind === "done" || ev.kind === "error";
}

/** How many messages came in after the first `seen` events (the count when the person left the bottom). */
export function newSince(events: readonly Ev[], seen: number | null): number {
  if (seen == null) return 0;
  let n = 0;
  for (let i = Math.max(0, seen); i < events.length; i++) if (isNewMessage(events[i])) n++;
  return n;
}

/** `seen` for `newSince`: right after `last`, the newest event when the person left the bottom. Found by id, not kept
 *  as a count: a chat opened with only its end (chattail.ts) gets its older events in above afterwards. */
export function seenUpTo(events: readonly { id: string }[], last: string | null): number | null {
  if (last == null) return null;
  const i = events.findIndex((e) => e.id === last);
  return i < 0 ? events.length : i + 1;
}

export function pillText(n: number): string {
  return n === 1 ? "1 new message" : `${n} new messages`;
}

/** A card that just opened while the chat follows the bottom: where to scroll so it reads from its top. A card taller
 *  than the chat would otherwise show only its end; one that fits shows whole at the bottom (null: keep the bottom). */
export function cardTop(cardOffsetTop: number, cardHeight: number, clientHeight: number, gap = 12): number | null {
  if (cardHeight + gap <= clientHeight) return null;
  return Math.max(0, cardOffsetTop - gap);
}

/** The first index whose bottom is below `top` (n when none), for rows in page order; rows without a box take the
 *  answer of the nearest row before them. Pure; tested in chatscroll.test.ts. */
export function firstBelow(n: number, bottom: (i: number) => number | null, top: number): number {
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    let j = mid;
    let b = bottom(j);
    while (b == null && j > lo) b = bottom(--j);
    if (b != null && b > top) hi = j;
    else lo = mid + 1;
  }
  return lo;
}
