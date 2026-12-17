import { instantOf, wallOf } from './wallclock.ts';

const DAY = 86_400_000;

const WEEKDAYS: [RegExp, number][] = [
  [/^(sun(day)?|so(nntag)?)$/, 0],
  [/^(mon(day)?|mo(ntag)?)$/, 1],
  [/^(tue(s(day)?)?|di(enstag)?)$/, 2],
  [/^(wed(nesday)?|mi(ttwoch)?)$/, 3],
  [/^(thu(rs?(day)?)?|do(nnerstag)?)$/, 4],
  [/^(fri(day)?|fr(eitag)?)$/, 5],
  [/^(sat(urday)?|sa(mstag)?)$/, 6],
];
const MONTHS: [RegExp, number][] = [
  [/^jan(uary|uar)?$/, 0],
  [/^feb(ruary|ruar)?$/, 1],
  [/^(mar(ch)?|mär(z)?|mrz)$/, 2],
  [/^apr(il)?$/, 3],
  [/^(may|mai)$/, 4],
  [/^jun[ei]?$/, 5],
  [/^jul[iy]?$/, 6],
  [/^aug(ust)?$/, 7],
  [/^sep(t(ember)?)?$/, 8],
  [/^(oct(ober)?|okt(ober)?)$/, 9],
  [/^nov(ember)?$/, 10],
  [/^(dec(ember)?|dez(ember)?)$/, 11],
];
export const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, couple: 2, few: 3 };
const PARTS: Record<string, [number, number]> = {
  morning: [9, 0], morgens: [9, 0], noon: [12, 0], mittag: [12, 0], lunch: [12, 0], afternoon: [14, 0], nachmittag: [14, 0],
  evening: [18, 0], eod: [18, 0], abend: [18, 0], abends: [18, 0], tonight: [18, 0], night: [20, 0],
  // Midnight ends the day it names, like "tonight at 12": hour 24 is 0:00 of the next day.
  midnight: [24, 0], mitternacht: [24, 0],
};

const lookup = (table: [RegExp, number][], word: string) => table.find(([re]) => re.test(word))?.[1];

type ClockTime = [number, number];
type Day =
  | { kind: 'offset'; days: number }
  | { kind: 'weekday'; weekday: number }
  | { kind: 'weekend'; next?: boolean }
  | { kind: 'month'; months: number; first?: boolean }
  | { kind: 'date'; month: number; date: number; year?: number }
  | { kind: 'after'; milliseconds: number };

type WallReminder = {
  kind: 'wall';
  day?: Day;
  time?: ClockTime;
  part?: ClockTime;
  anchoredToday?: boolean;
  ambiguousHour?: boolean;
  seconds?: number;
  milliseconds?: number;
};
type Reminder = WallReminder | { kind: 'elapsed'; milliseconds: number } | { kind: 'instant'; at: number };
type NamedDay = { day: Day; rest: string };


function readClock(s: string) {
  const m = s.match(/^(?:(?:at|um) )?(\d{1,2})(?:[:.](\d{2}))?(?: ?(a\.m\.?|p\.m\.?|am|pm|a|p|uhr|h))?(?= |$)/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (h > 23 || min > 59 || (m[3] && /^[ap]/.test(m[3]) && (h < 1 || h > 12))) return null;
  const ap = m[3]?.[0];
  if (ap === 'p' && h < 12) h += 12;
  if (ap === 'a' && h === 12) h = 0;
  return {
    hour: h,
    minute: min,
    inferHalfDay: !m[3] && !m[1].startsWith('0'),
    bare: !m[2] && !m[3],
    rest: s.slice(m[0].length).trimStart(),
  };
}

const NEXT_WORDS = new Set(['next', 'nächste', 'nächsten', 'nächstes', 'nächster']);
const THIS_WORDS = new Set(['this', 'diese', 'diesen', 'dieses']);

function parseDay(s: string): NamedDay | null {
  const words = s.split(' ');
  const take = (n: number) => words.slice(n).join(' ');
  const [w0, w1 = '', w2 = ''] = words;
  if (w0 === 'today' || w0 === 'heute') return { day: { kind: 'offset', days: 0 }, rest: take(1) };
  if (/^(tomorrow|tmrw|tmr|tom|morgen)$/.test(w0)) return { day: { kind: 'offset', days: 1 }, rest: take(1) };
  if (w0 === 'übermorgen' || (w0 === 'day' && w1 === 'after' && w2 === 'tomorrow')) return { day: { kind: 'offset', days: 2 }, rest: take(w0 === 'day' ? 3 : 1) };
  // German "next" and "this" change with the noun: nächste Woche, nächsten Montag, nächstes Wochenende, nächster Monat;
  // diese Woche, diesen Montag, dieses Wochenende.
  const isThis = THIS_WORDS.has(w0);
  const isNext = isThis || NEXT_WORDS.has(w0);
  const word = isNext ? w1 : w0;
  const used = isNext ? 2 : 1;
  if (word === 'week' || word === 'woche') return isNext ? { day: { kind: 'weekday', weekday: 1 }, rest: take(used) } : null;
  if (word === 'weekend' || word === 'wochenende' || (word === 'the' && w1 === 'weekend'))
    return { day: { kind: 'weekend', ...(isNext && !isThis ? { next: true } : {}) }, rest: take(word === 'the' ? 2 : used) };
  if (word === 'month' || word === 'monat') {
    if (!isNext) return null;
    return { day: { kind: 'month', months: 1, first: true }, rest: take(used) };
  }
  const wd = lookup(WEEKDAYS, word);
  if (wd !== undefined) return { day: { kind: 'weekday', weekday: wd }, rest: take(used) };
  // "dec 24", "december 24th 3pm", "24 dec", "24. dezember"
  const mA = lookup(MONTHS, w0);
  const dA = w1.match(/^(\d{1,2})(st|nd|rd|th|\.)?$/);
  if (mA !== undefined && dA) return dateRest(mA, Number(dA[1]), words.slice(2));
  const dB = w0.match(/^(\d{1,2})(st|nd|rd|th|\.)?$/);
  const mB = lookup(MONTHS, w1);
  if (dB && mB !== undefined) return dateRest(mB, Number(dB[1]), words.slice(2));
  // "24.12.", "24.12.26", "24.12.2026", "2026-12-24"
  const de = w0.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})?$/);
  if (de) {
    const y = de[3] ? Number(de[3].length === 2 ? `20${de[3]}` : de[3]) : undefined;
    return dateRest(Number(de[2]) - 1, Number(de[1]), words.slice(1), y);
  }
  const iso = w0.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) return dateRest(Number(iso[2]) - 1, Number(iso[3]), words.slice(1), Number(iso[1]));
  return null;
}

function dateRest(month: number, date: number, rest: string[], year?: number): NamedDay | null {
  let y = year;
  // "2026 9": a year after the day
  if (y === undefined && /^\d{4}$/.test(rest[0] ?? '')) y = Number(rest.shift());
  if (month < 0 || month > 11 || date < 1 || date > 31) return null;
  // A leap year admits Feb 29 when the year was omitted. The resolver finds its next occurrence.
  if (new Date(Date.UTC(y ?? 2000, month, date)).getUTCMonth() !== month) return null;
  return { day: { kind: 'date', month, date, year: y }, rest: rest.join(' ') };
}

export const REL_UNITS = [
  { one: 'hour', many: 'hours', aliases: ['h', 'hr', 'hrs', 'hour', 'hours', 'std', 'stunde', 'stunden'] },
  { one: 'day', many: 'days', aliases: ['d', 'day', 'days', 'tag', 'tagen', 'tage'] },
  { one: 'week', many: 'weeks', aliases: ['w', 'wk', 'wks', 'week', 'weeks', 'woche', 'wochen'] },
  { one: 'month', many: 'months', aliases: ['mo', 'mos', 'month', 'months', 'monat', 'monate', 'monaten'] },
  { one: 'minute', many: 'minutes', aliases: ['m', 'min', 'mins', 'minute', 'minutes', 'minuten'] },
] as const;


type Unit = typeof REL_UNITS[number]['one'];
type Quantity = { amount: number; unit: Unit };
const unitNames = new Map<string, Unit>();
for (const unit of REL_UNITS) for (const alias of unit.aliases) unitNames.set(alias, unit.one);
const aliases = [...unitNames.keys()].sort((a, b) => b.length - a.length).join('|');
const decimalComma = new RegExp(String.raw`(\d),(\d+)(?=\s*(?:${aliases})\b)`, 'g');
const quantity = new RegExp(String.raw`^(?:in )?(?:a (?=couple |few ))?(\d+(?:\.\d+)?|${Object.keys(NUMBERS).join('|')})(?: of)? ?(${aliases})(?= |$)`);
const unitAliases = (one: Unit) => REL_UNITS.find((u) => u.one === one)!.aliases.join('|');
// "1h 30m", "2 hours and 20 minutes", "an hour and a half"
const hoursAndMinutes = new RegExp(String.raw`^(\d+|an|one) ?(?:${unitAliases('hour')})(?: and a (half)|(?: and)? ?(\d+) ?(?:${unitAliases('minute')}))$`);
const unitMs = { minute: 60_000, hour: 3_600_000, day: DAY, week: 7 * DAY };

function relativeReminder({ amount, unit }: Quantity, time?: ClockTime): Reminder | null {
  if (!Number.isFinite(amount)) return null;
  if (unit === 'month') return { kind: 'wall', day: { kind: 'month', months: Math.round(amount) }, time };
  const milliseconds = amount * unitMs[unit];
  if (!time) return { kind: 'elapsed', milliseconds };
  if (unit === 'minute' || unit === 'hour') return null;
  const day: Day = Number.isInteger(amount)
    ? { kind: 'offset', days: amount * (unit === 'week' ? 7 : 1) }
    : { kind: 'after', milliseconds };
  return { kind: 'wall', day, time };
}

/** Recognize the words without consulting today's date, the system clock or a time zone. */
export function readReminder(text: string): Reminder | null {
  let s = text.trim();
  if (!s) return null;
  if (s.startsWith('+')) {
    const plus = s.match(/^\+\s*(\d+(?:\.\d+)?)\s*(m|min|h|d|w)$/i);
    if (!plus) return null;
    const amount = Number(plus[1]);
    const unit = unitNames.get(plus[2].toLowerCase())!;
    if (!Number.isFinite(amount) || amount <= 0 || unit === 'month') return null;
    if (Number.isInteger(amount) && (unit === 'day' || unit === 'week')) return relativeReminder({ amount, unit }, [9, 0]);
    return { kind: 'elapsed', milliseconds: Math.round(amount * unitMs[unit]) };
  }
  if (/^\d{4}-\d{2}-\d{2}T/i.test(s)) {
    const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:?\d{2})?$/i);
    if (!iso) return null;
    const date = dateRest(Number(iso[2]) - 1, Number(iso[3]), [], Number(iso[1]));
    const time: ClockTime = [Number(iso[4]), Number(iso[5])];
    const seconds = Number(iso[6] ?? 0);
    const milliseconds = Number((iso[7] ?? '').padEnd(3, '0').slice(0, 3));
    if (!date || time[0] > 24 || time[1] > 59 || seconds > 59) return null;
    if (time[0] === 24 && (time[1] || seconds || milliseconds)) return null;
    if (iso[8]) return { kind: 'instant', at: Date.parse(s) };
    return { kind: 'wall', day: date.day, time, seconds, milliseconds };
  }
  s = s.toLowerCase().replace(decimalComma, '$1.$2').replace(/[,\s]+/g, ' ').trim()
    .replace(/(^| )end of (?:the )?day(?= |$)/g, '$1eod')
    .replace(/(^| )(?:tonight (?:at )?midnight|midnight tonight)(?= |$)/g, '$1midnight').replace(/^(?:at|um|on|am|in(?! the )) /, '');
  if (!s) return null;
  if (/^half (an )?hour$/.test(s)) return relativeReminder({ amount: 30, unit: 'minute' });
  const hm = s.match(hoursAndMinutes);
  if (hm) return relativeReminder({ amount: (NUMBERS[hm[1]] ?? Number(hm[1])) * 60 + (hm[2] ? 30 : Number(hm[3])), unit: 'minute' });
  let day: Day | undefined;
  let relative: Quantity | undefined;
  let clock: ReturnType<typeof readClock> = null;
  let part: ClockTime | undefined;
  let anchoredToday = false;
  let leadingBareHour = false;
  while (s) {
    if (!day && !relative) {
      const named = parseDay(s.replace(/^(?:on|am) /, ''));
      if (named) {
        day = named.day;
        s = named.rest;
        continue;
      }
      const q = s.match(quantity);
      if (q) {
        relative = { amount: NUMBERS[q[1]] ?? Number(q[1]), unit: unitNames.get(q[2])! };
        s = s.slice(q[0].length).trimStart();
        continue;
      }
    }
    const partText = !part && s.match(/^(?:(this|in the|at|um) )?(\S+)(?: |$)/);
    if (partText && Object.hasOwn(PARTS, partText[2])) {
      part = PARTS[partText[2]];
      anchoredToday = partText[1] === 'this' || partText[2] === 'tonight';
      s = s.slice(partText[0].length);
      continue;
    }
    if (clock) return null;
    clock = readClock(s);
    if (!clock) return null;
    leadingBareHour = !day && !relative && !part && clock.bare;
    s = clock.rest;
  }
  if (leadingBareHour && (day || relative) && !part) return null;
  const time: ClockTime | undefined = clock ? [clock.hour, clock.minute] : part;
  if (time && clock?.inferHalfDay && part && part[0] > 12 && time[0] < 12) time[0] += 12;
  // Midnight after an evening ends that evening: "tonight at 12", "tonight 12am" and "tomorrow night 0:30" are the 0:00
  // or 0:30 that follows, not noon or the small hours before. Hour 24 is 0:00 of the next day, as in ISO times.
  if (time && clock && part && part[0] >= 18 && (time[0] === 0 || (time[0] === 12 && clock.inferHalfDay))) time[0] = 24;
  // A bare hour that still falls before the evening (18:00) is the small hours after that night's midnight: "tonight 1"
  // is 1:00 after tonight (hour 25), not 13:00; "tomorrow night 7" stays 19:00. An explicit am/pm or a leading 0
  // ("tonight 01:00") keeps its meaning.
  if (time && clock?.inferHalfDay && part && part[0] >= 18 && time[0] < 18) time[0] += 12;
  const intent: Reminder | null = relative ? relativeReminder(relative, time) : { kind: 'wall', day, time: time ?? [9, 0] };
  if (intent?.kind === 'wall') {
    if (anchoredToday && intent.day?.kind === 'offset' && intent.day.days !== 0) return null;
    intent.anchoredToday = anchoredToday;
    intent.part = part;
    intent.ambiguousHour = !!clock && clock.bare && clock.inferHalfDay && clock.hour <= 12 && !part;
  }
  return intent;
}

export type ReminderContext = { timeZone?: string | null; clickedAt?: number };

/** Dates here carry civil fields in UTC slots. Only instantOf maps those fields to a real instant. */
function calendarDate(day: Day | undefined, today: Date, nowMs: number, zone: string | undefined): Date {
  const d = new Date(today);
  if (!day) return d;
  switch (day.kind) {
    case 'offset':
      d.setUTCDate(d.getUTCDate() + day.days);
      break;
    case 'weekday':
      d.setUTCDate(d.getUTCDate() + ((day.weekday - d.getUTCDay() + 7) % 7 || 7));
      break;
    case 'month': {
      const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + day.months + 1, 0)).getUTCDate();
      d.setUTCMonth(d.getUTCMonth() + day.months, day.first ? 1 : Math.min(d.getUTCDate(), last));
      break;
    }
    case 'date':
      d.setUTCFullYear(day.year ?? d.getUTCFullYear(), day.month, day.date);
      break;
    case 'after':
      return new Date(wallOf(nowMs + day.milliseconds, zone));
  }
  return d;
}

export function resolveReminder(intent: Reminder | null, nowMs: number, context: ReminderContext = {}): number | null {
  if (!intent || !Number.isFinite(nowMs)) return null;
  const future = (ms: number) => Number.isFinite(new Date(ms).getTime()) && ms > nowMs ? ms : null;
  if (intent.kind === 'instant') return future(intent.at);
  if (intent.kind === 'elapsed') return future(Math.trunc(nowMs + intent.milliseconds));
  if (context.clickedAt !== undefined && Number.isFinite(context.clickedAt)) return future(context.clickedAt);

  const zone = context.timeZone ?? undefined;
  const today = new Date(wallOf(nowMs, zone));
  today.setUTCMilliseconds(new Date(nowMs).getUTCMilliseconds());
  const { day, time, anchoredToday } = intent;
  if (day?.kind === 'weekend') {
    // The weekend the person is in when its time is still ahead ("this weekend" on a Saturday or Sunday, #1783):
    // its Saturday, else its Sunday; weekdays mean the coming Saturday; a weekend fully behind, the one after.
    // "Next weekend" on a Saturday or Sunday skips the one under way.
    const sat = new Date(today);
    const g = today.getUTCDay();
    sat.setUTCDate(sat.getUTCDate() + (g === 0 ? -1 : 6 - g));
    for (const add of day.next && (g === 6 || g === 0) ? [7] : [0, 1, 7]) {
      const d = new Date(sat);
      d.setUTCDate(sat.getUTCDate() + add);
      d.setUTCHours(...(time ?? [9, 0]), 0, 0);
      const hit = instantOf(d.getTime(), nowMs, zone);
      if (hit !== null) return hit;
    }
    return null;
  }
  const date = calendarDate(day, today, nowMs, zone);
  if (anchoredToday && day && (today.getUTCFullYear() !== date.getUTCFullYear() ||
    today.getUTCMonth() !== date.getUTCMonth() || today.getUTCDate() !== date.getUTCDate())) return null;
  if (time) date.setUTCHours(...time, intent.seconds ?? 0, intent.milliseconds ?? 0);
  if (!Number.isFinite(date.getTime())) return null;
  // A yearless date can skip a non-leap year. Never silently turn Feb 29 into March 1.
  // Last year stays a candidate: the midnight after its December 31 is in this year.
  if (day?.kind === 'date' && day.year === undefined && !anchoredToday) {
    for (let year = today.getUTCFullYear() - 1; year <= today.getUTCFullYear() + 8; year++) {
      date.setUTCFullYear(year, day.month, day.date);
      if (date.getUTCMonth() !== day.month) continue;
      if (time) date.setUTCHours(...time); // Hour 24 rolls the newly set date into the next day.
      const hit = instantOf(date.getTime(), nowMs, zone);
      if (hit !== null) return hit;
    }
    return null;
  }
  const hit = instantOf(date.getTime(), nowMs, zone);
  if (hit !== null || day || anchoredToday) return hit;
  date.setUTCDate(date.getUTCDate() + 1);
  return instantOf(date.getTime(), nowMs, zone);
}
