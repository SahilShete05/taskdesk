// A cron line in plain words for the schedule pill, the Details panel and the work list (see cronText), and when a
// job runs next (nextRunText).
import { t, uiLocale } from './i18n.ts';

/** A cron line in plain words: "Every day at 8:00", "Every weekday at 9:00", "Every 20 min", "Monthly on the 1st at 9:00".
 *  `brief`: no minute offset for runs more often than daily ("Every hour", not "Hourly at :20"): only a day time shows its time.
 *  Anything it cannot say plainly comes back as the cron line itself. */
export function cronText(cron: string, brief = false) {
  // An hour or day field with a step of 1 (`*/1`) is every value, as `*` is (crontab(5)): "Every hour", not "Every 1
  // hours", and "Monthly", not "Every 1 months". The minute keeps its "Every 1 min".
  const [mi, h, dom, mon, dow] = cron.trim().split(/\s+/).map((f, i) => (i > 0 && f === '*/1' ? '*' : f));
  if (!mi || dow === undefined) return cron;
  const list = (f: string) => {
    if (!/^[\d,-]+$/.test(f)) return null;
    const out: number[] = [];
    for (const part of f.split(',')) {
      const [from, to = from] = part.split('-').map(Number);
      if (!(from <= to)) return null;
      for (let i = from; i <= to; i++) out.push(i);
    }
    return out;
  };
  // A step starts over at the next hour, day or year. */45 gives gaps of 45 and 15 minutes.
  const step = (f: string, cycle: number) => {
    const n = /^\*\/\d+$/.test(f) ? Number(f.slice(2)) : 0;
    return n && cycle % n === 0 ? n : null;
  };
  const clock = (hh: number, mm = 0) => `${hh}:${String(mm).padStart(2, '0')}`;
  const and = (xs: string[]) => (xs.length < 2 ? xs.join('') : xs.length === 2 ? t('{a} and {b}', { a: xs[0], b: xs[1] }) : t('{a} and {b}', { a: xs.slice(0, -1).join(', '), b: xs[xs.length - 1] }));
  const dayName = (d: number, style: 'long' | 'short') => new Intl.DateTimeFormat(uiLocale(), { weekday: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 7 + (d % 7))));
  const ordinal = (n: number) => ((uiLocale() ?? 'en').startsWith('de') ? `${n}.` : `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10 > 3 ? 0 : n % 10]}`);
  const monthDay = (m: number, d: number) => new Intl.DateTimeFormat(uiLocale(), { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, m - 1, d)));
  const wd = dow === '*' ? null : list(dow);
  if (dow !== '*' && !wd) return cron;
  const seven = wd ? [...new Set(wd.map((d) => d % 7))].sort((x, y) => x - y) : null;
  // All seven days ("0-6", "1-7", "0-7", as server/cronzone.ts reads 7 as Sunday) is every day.
  const days = seven && seven.length < 7 ? seven : null;
  const key = days?.join(',');
  // Which days, as a lead ("Every weekday") and as a tail (", weekdays").
  const lead = !days ? t('Every day') : key === '1,2,3,4,5' ? t('Every weekday') : key === '0,6' ? t('Every weekend day') : days.length === 1 ? t('Every {day}', { day: dayName(days[0], 'long') }) : and(days.map((d) => dayName(d, 'short')));
  const tail = !days ? '' : key === '1,2,3,4,5' ? `, ${t('weekdays')}` : key === '0,6' ? `, ${t('weekends')}` : `, ${and(days.map((d) => dayName(d, 'short')))}`;
  const minutes = list(mi);
  const m = minutes && [...new Set(minutes)].sort((a, b) => a - b);
  const everyMin = step(mi, 60);
  const dated = dom !== '*' || mon !== '*';
  if (dated) {
    // Monthly, every few months, yearly: one day of the month, at a fixed time.
    const hs = list(h);
    const dd = list(dom);
    if (dow !== '*' || !m || m.length !== 1 || !hs || h.includes('-') || !dd || dd.length !== 1 || dom.includes('-')) return cron;
    const at = and(hs.map((x) => clock(x, m[0])));
    if (mon === '*') return t('Monthly on the {day} at {times}', { day: ordinal(dd[0]), times: at });
    const every = step(mon, 12);
    if (every && !dom.includes(',')) return t('Every {n} months on the {day} at {times}', { n: every, day: ordinal(dd[0]), times: at });
    const mm = list(mon);
    // A day the month never has (31 April, 30 February) never runs: no date that Date would roll over into the next month.
    if (mm?.length === 1 && !mon.includes('-') && mm[0] >= 1 && mm[0] <= 12 && dd[0] >= 1 && dd[0] <= new Date(Date.UTC(2024, mm[0], 0)).getUTCDate()) return t('Every year on {date} at {times}', { date: monthDay(mm[0], dd[0]), times: at });
    return cron;
  }
  if (h === '*') {
    if (everyMin) return t('Every {n} min', { n: everyMin }) + tail;
    if (!m) return cron;
    if (m.length === 1) return (m[0] === 0 || brief ? t('Every hour') : t('Hourly at :{min}', { min: String(m[0]).padStart(2, '0') })) + tail;
    // Include the gap from the last minute back to the first in the next hour.
    const gap = 60 / m.length;
    if (!m.every((minute, i) => minute === m[0] + i * gap)) return cron;
    return t('Every {n} min', { n: gap }) + tail;
  }
  const hStep = step(h, 24);
  // Like "Hourly at :20", the full words keep the minute: 30 */2 runs at 0:30, 2:30, not on the hour.
  if (hStep && m?.length === 1) return (m[0] === 0 || brief ? t('Every {n} hours', { n: hStep }) : t('Every {n} hours at :{min}', { n: hStep, min: String(m[0]).padStart(2, '0') })) + tail;
  if (/^\d+-\d+$/.test(h)) {
    // The last hour is inclusive, so */15 8-18 runs through 18:45.
    const [from, to] = h.split('-').map(Number);
    if (!(from <= to)) return cron;
    if (everyMin) return `${t('Every {n} min', { n: everyMin })}, ${clock(from)}–${clock(to, 60 - everyMin)}${tail}`;
    return m?.length === 1 ? `${t('Every hour')}, ${clock(from, m[0])}–${clock(to, m[0])}${tail}` : cron;
  }
  const hs = list(h);
  if (m?.length === 1 && hs) {
    const at = and(hs.map((x) => clock(x, m[0])));
    return t('{lead} at {times}', { lead, times: at });
  }
  return cron;
}

/** "now", "in 5 min", "at 14:30", "Tue 3 Feb 09:00": the next run of a scheduled job. Whole minutes left, as the
 *  Scheduled row's own "in 25 min" (App.tsx): 59 min 40 s is "in 59 min", never "in 60 min". */
export function nextRunText(at: number, now = Date.now()) {
  const left = at - now;
  if (left <= 60_000) return t('now');
  if (left < 3600_000) return t('in {n} min', { n: Math.floor(left / 60_000) });
  const d = new Date(at);
  const time = d.toLocaleTimeString(uiLocale() ?? [], { hour: '2-digit', minute: '2-digit', hour12: false });
  if (left < 12 * 3600_000) return t('at {time}', { time });
  return `${d.toLocaleDateString(uiLocale() ?? [], { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
}
