// Loading a task's chat (#1322): what a failed load reports, and which chats load again after a reconnect.

/** The line for the client error log (web/errors.ts) when a chat did not load. */
export function chatLoadError(taskId: string, message: string): string {
  return `Chat ${taskId} did not load: ${message}`;
}

/**
 * The chats to load again when the connection is back: the loaded ones (events may have come while offline), the
 * open one and the ones whose load failed (they have no events yet, so they are not among the loaded). Each once.
 * Tasks still being created (`pending`) stay out so a reconnect never fires a 404 before POST /api/tasks finishes.
 */
export function reloadOnReconnect(loaded: string[], open: string | null | undefined, failed: string[], pending?: ReadonlySet<string>): string[] {
  const all = [...new Set([...(open ? [open] : []), ...loaded, ...failed])];
  return pending?.size ? all.filter((id) => !pending.has(id)) : all;
}

/**
 * The open task's chat to load (App.tsx: ahead, and again at a connect), only while the task list has the task and it
 * is not still being created (`pending`). The open task is saved for the next start, and it can be gone by then
 * (deleted on another device): its load only answers "No such task", six tries each time and again on later changes of
 * the task list, with a false "did not load" line in the error log and in the bug reports. A task the list does not
 * have shows no chat anyway.
 */
export function openChatToLoad(open: string | null | undefined, inList: (id: string) => boolean, pending?: ReadonlySet<string>): string | null {
  return open && !pending?.has(open) && inList(open) ? open : null;
}

/** Whether chat version `a` (store.ts eventsVersion: `<process>.<rev>`) is newer than `b`. Versions of another process
 *  (the service restarted) are never compared: the newer one is the one that came last, `a`. */
export function newerVersion(a: string | undefined, b: string | undefined): boolean {
  if (!a) return false;
  if (!b) return true;
  const [pa, ra] = a.split(".");
  const [pb, rb] = b.split(".");
  return pa !== pb || Number(ra) > Number(rb);
}

type Ev = { id: string; at?: number; kind?: string };

/**
 * A chat with a delta (eventsSince) applied: changed events in place, new ones at the end, hidden ones out. Events that
 * did not change stay the same objects, and an empty delta gives back the same list, so the chat's row cache keeps
 * every row it can (web/chatrows.ts).
 */
export function applyDelta<E extends Ev>(list: E[], delta: { events: E[]; removed: string[] }, start?: number): E[] {
  if (!delta.events.length && !delta.removed.length) return list;
  const gone = new Set(delta.removed);
  const byId = new Map(delta.events.map((e) => [e.id, e]));
  const out: E[] = [];
  for (const e of list) {
    if (gone.has(e.id)) continue;
    const next = byId.get(e.id);
    if (next) byId.delete(e.id);
    out.push(next ?? e);
  }
  // A chat loaded only from `start` on (a page, chatload's `start`): a change to an event before it is not in the list
  // and must not land at its end.
  for (const e of delta.events) if (byId.has(e.id) && !(start !== undefined && (e.at ?? Infinity) < start)) out.push(e);
  return out;
}

/** Where a chat loaded only in part starts: the time of `from` (the oldest event of its own run, eventsPage), the
 *  bound for applyDelta and for live changes of events it does not have. */
export function startOf(list: readonly Ev[], from: string | undefined): number | undefined {
  if (!from) return undefined;
  return list.find((e) => e.id === from)?.at;
}

/** A chat with an older page put in front (`from`: where the chat's own run started). The open cards a page brought
 *  along before its run stay in front when the new page does not have them (they are older still). */
export function prependPage<E extends Ev>(list: E[], from: string | undefined, page: readonly E[], atRequest: readonly E[] = list): E[] {
  if (!page.length) return list;
  const at = from ? list.findIndex((e) => e.id === from) : 0;
  const cut = at < 0 ? 0 : at;
  const rows = new Map(page.map((e) => [e.id, e]));
  if (atRequest !== list) {
    // Keep the page's order, but use any edits or removals received while it was loading.
    const before = new Map(atRequest.map((e) => [e.id, e]));
    for (const event of list) {
      if (rows.has(event.id) && before.get(event.id) !== event) rows.set(event.id, event);
      before.delete(event.id);
    }
    for (const removed of before.keys()) rows.delete(removed);
  }
  return [...list.slice(0, cut).filter((e) => !rows.has(e.id)), ...rows.values(), ...list.slice(cut).filter((e) => !rows.has(e.id))];
}

/** A chat cut back to its last `keep` events and its newest question and done card (like the server's eventsPage), for
 *  a chat nobody looks at; `from` is where its own run starts now, null when nothing was cut. */
export function trimChat<E extends Ev>(list: E[], keep: number): { events: E[]; from: string } | null {
  if (list.length <= keep) return null;
  const cut = list.length - keep;
  const tail = list.slice(cut);
  const head: E[] = [];
  for (const kind of ["done", "ask"]) {
    if (tail.some((e) => e.kind === kind)) continue;
    for (let i = cut - 1; i >= 0; i--) if (list[i].kind === kind) { head.push(list[i]); break; }
  }
  head.sort((a, b) => list.indexOf(a) - list.indexOf(b));
  return { events: [...head, ...tail], from: tail[0].id };
}

/** Which loaded chats to cut back (trimChat) so the chats in memory hold at most `cap` events: the ones looked at
 *  longest ago first, never a chat that is shown (`keep`) or already as short as a cut one. */
export function chatsToTrim(chats: { id: string; size: number; seen: number }[], keep: ReadonlySet<string>, cap: number, tail: number): string[] {
  let total = chats.reduce((n, c) => n + c.size, 0);
  const out: string[] = [];
  for (const c of [...chats].sort((a, b) => a.seen - b.seen)) {
    if (total <= cap) break;
    if (keep.has(c.id) || c.size <= tail) continue;
    out.push(c.id);
    total -= c.size - tail;
  }
  return out;
}
