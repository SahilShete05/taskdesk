// The Inbox's calendar pane (docs/inbox.md "Calendar"): the person's agenda for one day from every Google account the
// Inbox reads, merged and labelled by account. Pure rules shared by the service (server/inboxcalendar.ts) and the page
// (web/InboxCalendar.tsx): the day's bounds in the person's time zone, one event's shape, the join link of a meeting,
// the merge and sort. Tests web/inboxcalendar.test.ts.

/** One event as the kit reads it from the Calendar API (kit/lib/inboxsync.mjs `readAgenda`), trimmed. */
export type RawEvent = {
  id: string;
  summary?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  location?: string;
  hangoutLink?: string;
  /** Video entry points of conferenceData (Meet, Zoom, Teams add-ons). */
  video?: string[];
  /** Web addresses found in the description (at most a few). */
  urls?: string[];
  htmlLink?: string;
  status?: string;
  /** The person's own answer: accepted, declined, tentative, needsAction. */
  self?: string;
};

export type JoinKind = "meet" | "zoom" | "teams" | "webex" | "other";
export type Join = { url: string; kind: JoinKind };

export type CalEvent = {
  id: string;
  /** The Inbox channel (a Gmail source) it came from, and that account's name for the label. */
  source: string;
  account: string;
  title: string;
  /** ms; an all-day event: the first day's local midnight in the person's zone. */
  start: number;
  end: number;
  allDay: boolean;
  location?: string;
  join?: Join;
  url?: string;
  declined?: boolean;
  tentative?: boolean;
};

export type CalAccount = { source: string; account: string; ok: boolean; error?: string };
export type Agenda = { day: string; tz: string; accounts: CalAccount[]; events: CalEvent[] };

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A valid IANA zone, else UTC. */
export function zoneOf(tz: unknown): string {
  if (typeof tz !== "string" || !tz || tz.length > 64) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

/** The zone's offset from UTC at an instant, in ms (Berlin in summer: +2 h). */
export function zoneOffset(at: number, tz: string): number {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(at));
  const n = (k: string) => Number(p.find((x) => x.type === k)?.value ?? 0);
  const local = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour") % 24, n("minute"), n("second"));
  return local - Math.floor(at / 1000) * 1000;
}

/** The instant of a wall-clock midnight in a zone (also on days that switch to or from summer time). */
function midnight(y: number, m: number, d: number, tz: string): number {
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - zoneOffset(guess, tz);
  t = guess - zoneOffset(t, tz);
  // Where the clocks jump at midnight (Chile, Cuba, the Azores) that day has no 00:00: it starts at the jump, so step
  // forward from the hour before to the first instant that shows the day.
  const day = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  for (let i = 0; i < 16 && dayOf(t, tz) < day; i++) t += 15 * 60_000;
  return t;
}

/** "2026-12-11" in the zone at an instant. */
export function dayOf(at: number, tz: string): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(at));
  const v = (k: string) => p.find((x) => x.type === k)?.value ?? "";
  return `${v("year")}-${v("month")}-${v("day")}`;
}

/** A day string, checked; anything else: null. */
export function parseDay(s: unknown): string | null {
  if (typeof s !== "string") return null;
  const m = DAY_RE.exec(s);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? s : null;
}

/** The day before or after (calendar days, no time zone involved). */
export function shiftDay(day: string, by: number): string {
  const m = DAY_RE.exec(day)!;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + by));
  return d.toISOString().slice(0, 10);
}

/** Use the same calendar days as the arrows: 24 hours from now can skip a day or still be today. */
export function relativeDay(day: string, today: string): "Today" | "Tomorrow" | "Yesterday" | null {
  if (day === today) return "Today";
  if (day === shiftDay(today, 1)) return "Tomorrow";
  if (day === shiftDay(today, -1)) return "Yesterday";
  return null;
}

/** The day's bounds in the zone: [its midnight, the next midnight) in ms. 23 or 25 hours on a summer-time switch. */
export function dayRange(day: string, tz: string): [number, number] {
  const m = DAY_RE.exec(day)!;
  const n = DAY_RE.exec(shiftDay(day, 1))!;
  return [midnight(+m[1], +m[2], +m[3], tz), midnight(+n[1], +n[2], +n[3], tz)];
}

const MEET = /^https:\/\/meet\.google\.com\/[a-z0-9-]+/i;
const ZOOM = /^https:\/\/([\w-]+\.)?zoom\.(us|com)\/(j|my|w|s)\/[\w.?=&%-]+/i;
const TEAMS = /^https:\/\/teams\.(microsoft|live)\.com\/(l\/meetup-join|meet)\/\S+/i;
const WEBEX = /^https:\/\/([\w-]+\.)?webex\.com\/\S+/i;

/** Which meeting service a link joins, or null when it is no meeting link. */
export function joinKind(url: string): JoinKind | null {
  if (MEET.test(url)) return "meet";
  if (ZOOM.test(url)) return "zoom";
  if (TEAMS.test(url)) return "teams";
  if (WEBEX.test(url)) return "webex";
  return null;
}

/** Web addresses in a text (location, description), https only, trailing punctuation cut. */
export function urlsIn(text: string | undefined): string[] {
  const out: string[] = [];
  for (const m of String(text ?? "").matchAll(/https:\/\/[^\s<>"'()]+/g)) out.push(m[0].replace(/[.,;:!?)\]>]+$/, ""));
  return out;
}

/** The meeting link of an event: Google Meet's own, a conference add-on's video link, then a Meet, Zoom, Teams or
 *  Webex link in the location or the description. Only https; none: undefined. */
export function joinLink(e: Pick<RawEvent, "hangoutLink" | "video" | "location" | "urls">): Join | undefined {
  const ok = (u: unknown): u is string => typeof u === "string" && /^https:\/\//i.test(u) && u.length < 2000;
  if (ok(e.hangoutLink)) return { url: e.hangoutLink, kind: joinKind(e.hangoutLink) ?? "meet" };
  for (const v of e.video ?? []) if (ok(v)) return { url: v, kind: joinKind(v) ?? "other" };
  for (const u of [...urlsIn(e.location), ...(e.urls ?? [])]) if (ok(u) && joinKind(u)) return { url: u, kind: joinKind(u)! };
  return undefined;
}

/** One raw event as the pane shows it; null for a cancelled one or one without a start. */
export function toEvent(r: RawEvent, source: string, account: string, tz: string): CalEvent | null {
  if (!r?.id || r.status === "cancelled") return null;
  const allDay = !r.start?.dateTime && !!parseDay(r.start?.date);
  let start: number;
  let end: number;
  if (allDay) {
    const s = parseDay(r.start?.date)!;
    const e = parseDay(r.end?.date) ?? shiftDay(s, 1);
    start = dayRange(s, tz)[0];
    end = dayRange(e, tz)[0];
  } else {
    start = Date.parse(r.start?.dateTime ?? "");
    end = Date.parse(r.end?.dateTime ?? "");
    if (!Number.isFinite(start)) return null;
    if (!Number.isFinite(end) || end < start) end = start;
  }
  const loc = typeof r.location === "string" ? r.location.replace(/\s+/g, " ").trim().slice(0, 300) : "";
  const join = joinLink(r);
  return {
    id: `${source}:${r.id}`,
    source,
    account,
    title: (typeof r.summary === "string" && r.summary.trim().slice(0, 300)) || "",
    start,
    end,
    allDay,
    // A location that is only the meeting link says nothing more than the Join button.
    ...(loc && !(join && loc === join.url) ? { location: loc } : {}),
    ...(join ? { join } : {}),
    ...(typeof r.htmlLink === "string" && /^https:\/\/(www\.)?google\.com\/calendar\//.test(r.htmlLink) ? { url: r.htmlLink } : {}),
    ...(r.self === "declined" ? { declined: true } : {}),
    ...(r.self === "tentative" ? { tentative: true } : {}),
  };
}

/** Whether an event touches the day [from, to). A zero-length event counts at its start. */
export const onDay = (e: Pick<CalEvent, "start" | "end">, [from, to]: [number, number]) => (e.end > e.start ? e.start < to && e.end > from : e.start >= from && e.start < to);

/** Every account's events of one day, merged: all-day first, then by start, then by end, then by title. The same
 *  meeting in two of the person's calendars (an invite to both accounts) shows once, under the first account. */
export function mergeAgenda(lists: CalEvent[][], range: [number, number]): CalEvent[] {
  const seen = new Set<string>();
  const out: CalEvent[] = [];
  for (const e of lists.flat()) {
    if (!onDay(e, range)) continue;
    const key = `${e.allDay ? "d" : "t"}|${e.start}|${e.end}|${e.title.toLowerCase()}|${e.join?.url ?? ""}`;
    if (e.title && seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start || a.end - b.end || a.title.localeCompare(b.title));
}

/** Where "now" stands in a day's list: the index of the first timed event that has not ended (the line goes above it);
 *  -1 when the day is not today. */
export function nowIndex(events: CalEvent[], range: [number, number], now: number): number {
  if (now < range[0] || now >= range[1]) return -1;
  const i = events.findIndex((e) => !e.allDay && e.end > now);
  return i === -1 ? events.length : i;
}
