import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { parseWhen, remindAtOf, suggestWhen, whenText } from './when.ts';

// Friday 20 Nov 2026, 12:08 local time.
const NOW = new Date(2026, 10, 20, 12, 8).getTime();
const d = (y: number, mo: number, day: number, h = 9, m = 0) => new Date(y, mo - 1, day, h, m).getTime();
const H = 3600_000;

test('relative times, also written out (like Superhuman)', () => {
  for (const s of ['2 days', 'in 2 days', '2d', '2 Days', 'two days', '2 tage']) assert.equal(parseWhen(s, NOW), NOW + 48 * H, s);
  assert.equal(parseWhen('3h', NOW), NOW + 3 * H);
  assert.equal(parseWhen('an hour', NOW), NOW + H);
  assert.equal(parseWhen('in 30 min', NOW), NOW + 30 * 60_000);
  assert.equal(parseWhen('1 week', NOW), NOW + 7 * 24 * H);
  assert.equal(parseWhen('2 weeks', NOW), NOW + 14 * 24 * H);
  assert.equal(parseWhen('1 month', NOW), d(2026, 12, 20, 12, 8));
  assert.equal(parseWhen('2 days 9am', NOW), d(2026, 11, 22, 9));
  assert.equal(parseWhen('2 hours 9am', NOW), null);
  // "couple" and "few" with the article people write before them.
  for (const s of ['couple of days', 'a couple of days', 'in a couple of days', 'a couple days']) assert.equal(parseWhen(s, NOW), NOW + 48 * H, s);
  for (const s of ['few hours', 'a few hours', 'in a few hours']) assert.equal(parseWhen(s, NOW), NOW + 3 * H, s);
  assert.equal(parseWhen('a few days 9am', NOW), d(2026, 11, 23, 9));
  assert.equal(suggestWhen('in a few days', NOW)[0]?.at, NOW + 72 * H);
});

test('hours and minutes together, and half hours', () => {
  for (const s of ['1h 30m', 'in 1h30m', '1 hour 30 minutes', '1 hour and 30 minutes', '1 std 30 min', 'an hour and a half', 'in an hour and a half'])
    assert.equal(parseWhen(s, NOW), NOW + 1.5 * H, s);
  assert.equal(parseWhen('2 hours 20 minutes', NOW), NOW + 140 * 60_000);
  for (const s of ['half an hour', 'in half an hour', 'half hour']) assert.equal(parseWhen(s, NOW), NOW + H / 2, s);
  assert.deepEqual(suggestWhen('in half an hour', NOW), [{ label: 'In half an hour', at: NOW + H / 2 }]);
  // Still no time: a clock after hours, and a half that belongs to nothing.
  for (const s of ['2 hours 9am', '1h 30', 'half', 'half a']) assert.equal(parseWhen(s, NOW), null, s);
});

test('a month later: a day the month lacks becomes its last day', () => {
  assert.equal(parseWhen('1 month', d(2027, 1, 31, 10)), d(2027, 2, 28, 10));
  assert.equal(parseWhen('1 month', d(2028, 1, 31, 10)), d(2028, 2, 29, 10));
  assert.equal(parseWhen('in 1 month', d(2027, 3, 31, 10)), d(2027, 4, 30, 10));
  assert.equal(parseWhen('1 month', d(2026, 12, 31, 10)), d(2027, 1, 31, 10));
  assert.equal(parseWhen('3 months', d(2026, 11, 30, 10)), d(2027, 2, 28, 10));
  assert.deepEqual(suggestWhen('1 mo', d(2027, 1, 31, 10)), [{ label: 'In 1 month', at: d(2027, 2, 28, 10) }]);
});

// Tomorrow is the next calendar day at the time asked for, also on a night the clocks change. Each time zone runs in
// a node of its own (TZ is read at start), on the evening before the change; UTC has none (the plain case). Nuuk's
// clocks jump at 23:00, so the day after a Friday 23:30 has no 23:30; Santiago's jump at midnight, so that day has no 0:00.
const EVES: Record<string, Record<string, [string, string]>> = {
  'Europe/Berlin': { spring: ['2027-03-27', '2027-03-28'], fall: ['2027-10-30', '2027-10-31'] },
  'America/Los_Angeles': { spring: ['2027-03-13', '2027-03-14'], fall: ['2027-11-06', '2027-11-07'] },
  'America/Nuuk': { spring: ['2027-03-26', '2027-03-27'] },
  'America/Santiago': { spring: ['2027-09-04', '2027-09-05'] },
  UTC: { plain: ['2027-03-27', '2027-03-28'] },
};
const IN_ZONE = `
const w = await import('./when.ts');
const p = (n) => String(n).padStart(2, '0');
const local = (ms) => { const d = new Date(ms); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); };
const out = {};
for (const [name, [eve]] of Object.entries(JSON.parse(process.env.EVES))) {
  const [y, m, day] = eve.split('-').map(Number);
  const t = (h, min = 0) => new Date(y, m - 1, day, h, min).getTime();
  const late = t(23, 30);
  const nextName = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][(new Date(late).getDay() + 1) % 7];
  out[name] = {
    passed: local(w.parseWhen('9am', t(10))),
    ahead: local(w.parseWhen('9am', t(8))),
    named: [w.parseWhen('tomorrow 9am', late), w.parseWhen(nextName + ' 9am', late)].map(local),
    evening: ['tomorrow evening at 8', '8pm tomorrow evening'].map(s => local(w.remindAtOf(s, late))),
    card: local(w.cardPresets(late).find((c) => c.label === 'Tomorrow 9:00').at),
    tomorrow: ['tomorrow', 'in 3 days'].map((s) => w.whenText(w.parseWhen(s, late), late).startsWith('tomorrow ')),
    hours: (w.parseWhen('1 day', t(10)) - t(10)) / 3600000,
    // A day count with a time is that calendar day, typed at 23:30 and at 0:30 after midnight.
    withTime: local(w.parseWhen('1 day 9am', late)),
    early: local(w.parseWhen('1 day 9am', t(24, 30))),
    // An agent's "+1d" and "+1w" (remindAtOf) land at 9:00 on that calendar day too.
    plus: [w.remindAtOf('+1d', late), w.remindAtOf('+1w', late)].map(local),
  };
}
console.log(JSON.stringify(out));`;

/** The calendar day `n` days after `ymd` ("2027-03-28" → "2027-03-29"). */
const dayAfter = (ymd: string, n = 1) => {
  const [y, m, day] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day + n)).toISOString().slice(0, 10);
};

test('tomorrow is the next calendar day at that time, also when the clocks change that night', () => {
  for (const [tz, eves] of Object.entries(EVES)) {
    const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', IN_ZONE], { cwd: import.meta.dirname, env: { ...process.env, TZ: tz, EVES: JSON.stringify(eves) }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const got = JSON.parse(r.stdout);
    for (const [name, [today, next]] of Object.entries(eves)) {
      assert.deepEqual(
        got[name],
        // "9am" after 9: tomorrow 9:00, before 9: today; "tomorrow 9am" and the next day's name at 23:30; the card's
        // Tomorrow 9:00; that night the next day reads "tomorrow", three days on does not; "1 day" stays 24 hours;
        // "1 day 9am" is the next day at 9:00, typed at 0:30 the day after that; "+1d" and "+1w" at 23:30 are 9:00 a day
        // and a week on.
        { passed: `${next} 09:00`, ahead: `${today} 09:00`, named: [`${next} 09:00`, `${next} 09:00`], evening: [`${next} 20:00`, `${next} 20:00`], card: `${next} 09:00`, tomorrow: [true, false], hours: 24, withTime: `${next} 09:00`, early: `${dayAfter(next)} 09:00`, plus: [`${next} 09:00`, `${dayAfter(today, 7)} 09:00`] },
        `${tz} ${name}`,
      );
    }
  }
});

test('days and parts of the day', () => {
  assert.equal(parseWhen('tomorrow', NOW), d(2026, 11, 21));
  assert.equal(parseWhen('tomorrow morning', NOW), d(2026, 11, 21));
  assert.equal(parseWhen('tomorrow evening', NOW), d(2026, 11, 21, 18));
  assert.equal(parseWhen('tonight', NOW), d(2026, 11, 20, 18));
  assert.equal(parseWhen('this evening', NOW), d(2026, 11, 20, 18));
  assert.equal(parseWhen('evening', NOW), d(2026, 11, 20, 18));
  assert.equal(parseWhen('morning', NOW), d(2026, 11, 21, 9));
  assert.equal(parseWhen('in the evening', NOW), d(2026, 11, 20, 18));
  assert.equal(parseWhen('in the morning', NOW), d(2026, 11, 21, 9));
  assert.equal(parseWhen('mon', NOW), d(2026, 11, 23));
  assert.equal(parseWhen('monday 3pm', NOW), d(2026, 11, 23, 15));
  assert.equal(parseWhen('fri 9:30', NOW), d(2026, 11, 27, 9, 30));
  assert.equal(parseWhen('next week', NOW), d(2026, 11, 23));
  assert.equal(parseWhen('weekend', NOW), d(2026, 11, 21));
  assert.equal(parseWhen('next month', NOW), d(2026, 12, 1));
  assert.equal(parseWhen('day after tomorrow', NOW), d(2026, 11, 22));
  assert.equal(parseWhen('übermorgen 10', NOW), d(2026, 11, 22, 10));
  // "end of day" and "end of the day" are "eod": 18:00.
  for (const s of ['eod', 'end of day', 'end of the day', 'at end of day']) assert.equal(parseWhen(s, NOW), d(2026, 11, 20, 18), s);
  for (const s of ['tomorrow eod', 'tomorrow end of day', 'end of the day tomorrow']) assert.equal(parseWhen(s, NOW), d(2026, 11, 21, 18), s);
  // Midnight ends the day it names: tonight's is 0:00 on Saturday, tomorrow's 0:00 on Sunday.
  for (const s of ['midnight', 'at midnight', 'tonight at midnight', 'midnight tonight', 'mitternacht']) assert.equal(parseWhen(s, NOW), d(2026, 11, 21, 0), s);
  for (const s of ['tomorrow midnight', 'tomorrow at midnight', 'midnight tomorrow']) assert.equal(parseWhen(s, NOW), d(2026, 11, 22, 0), s);
  assert.equal(parseWhen('midnight', d(2026, 11, 20, 23, 30)), d(2026, 11, 21, 0));
});

test('a named day, part of day and clock have the same meaning in either order', () => {
  const early = d(2026, 11, 20, 7);
  const cases: [number, string[]][] = [
    [d(2026, 11, 20, 20), ['this evening at 8', '8pm this evening', 'tonight 8', '8pm tonight', 'in the evening at 8']],
    [d(2026, 11, 21, 15), ['tomorrow 3pm', '3pm tomorrow', '3 pm tomorrow', 'tomorrow at 3 p.m.', '3 p.m. tomorrow']],
    [d(2026, 11, 21, 9), ['tomorrow at 9 a.m.', '9 a.m. tomorrow']],
    [d(2026, 11, 21, 12), ['tomorrow noon', 'noon tomorrow']],
    [d(2026, 11, 21, 20), ['tomorrow evening at 8', '8 tomorrow evening', 'tomorrow at 8 in the evening']],
    [d(2026, 11, 21, 8), ['tomorrow evening at 8am', '08:00 tomorrow evening']],
    [d(2026, 11, 27, 15), ['fri 3pm', 'at 3pm on friday', '15 uhr am freitag']],
    [d(2026, 11, 27, 9), ['9am fri', 'fri 9am']],
    [d(2026, 11, 20, 15), ['afternoon 3pm', 'this afternoon at 3']],
    [d(2026, 12, 24, 15), ['dec 24 3pm', '3pm dec 24', '15:00 24.12.']],
  ];
  for (const [expected, phrases] of cases) for (const phrase of phrases) {
    assert.equal(parseWhen(phrase, early), expected, phrase);
    assert.equal(remindAtOf(phrase, early), expected, phrase);
    assert.deepEqual(suggestWhen(phrase, early).map(row => row.at), [expected], phrase);
  }
});

test('reject incomplete or conflicting phrases and preserve intentional picker choices', () => {
  const late = d(2026, 11, 20, 21);
  for (const phrase of ['8pm this evening', 'tonight at 8', '3 tom', '8pm tomorrow oops',
    '8pm 9pm tomorrow', 'tomorrow friday 8pm', 'tomorrow morning evening', 'tomorrow 25:00',
    '8pm tonight tomorrow', 'tomorrow this evening at 8', '2 days this evening at 8']) {
    assert.equal(remindAtOf(phrase, late), null, phrase);
    assert.deepEqual(suggestWhen(phrase, late), [], phrase);
  }
  assert.deepEqual(suggestWhen('fri 8', late).map(row => row.at), [d(2026, 11, 27, 8), d(2026, 11, 27, 20)]);
  assert.deepEqual(suggestWhen('tom eve 8', late), [{ label: 'Tomorrow evening 8 PM', at: d(2026, 11, 21, 20) }]);
});

test('"weekend" means the weekend that is under way, not next week\'s (issue 1783)', () => {
  // Saturday 8:00: the 9:00 that same Saturday; Saturday 10:00: Sunday's 9:00; Sunday 8:00: that Sunday's 9:00.
  assert.equal(parseWhen('this weekend', new Date(2026, 10, 21, 8).getTime()), d(2026, 11, 21));
  assert.equal(parseWhen('this weekend', new Date(2026, 10, 21, 10).getTime()), d(2026, 11, 22));
  assert.equal(parseWhen('the weekend', new Date(2026, 10, 22, 8).getTime()), d(2026, 11, 22));
  // Sunday past its time (or the weekend behind): next week's Saturday.
  assert.equal(parseWhen('weekend', new Date(2026, 10, 22, 20).getTime()), d(2026, 11, 28));
  // Weekdays still mean the coming Saturday.
  assert.equal(parseWhen('weekend', new Date(2026, 10, 19).getTime()), d(2026, 11, 21));
  // An explicit time picks the day whose slot is still ahead: Saturday 19:00, "this weekend afternoon".
  assert.equal(parseWhen('this weekend afternoon', new Date(2026, 10, 21, 19).getTime()), d(2026, 11, 22, 14));
});

test('explicit times override the default for this part of the day', () => {
  for (const [query, time] of [
    ['this evening at 8pm', d(2026, 11, 20, 20)],
    ['this afternoon at 3:30pm', d(2026, 11, 20, 15, 30)],
  ] as const) {
    assert.equal(parseWhen(query, NOW), time);
    assert.equal(suggestWhen(query, NOW)[0]?.at, time);
  }
  assert.equal(parseWhen('this evening at 25:00', NOW), null);
  assert.deepEqual(suggestWhen('this evening at 25:00', NOW), []);
});

test('a bare hour after tonight or this afternoon or evening is in that part of the day', () => {
  // At 8:00 "tonight 9" was 9:00 that morning, and later in the day it was not read at all.
  const MORNING = d(2026, 11, 20, 8);
  for (const now of [MORNING, NOW]) {
    for (const [query, time] of [
      ['tonight 9', d(2026, 11, 20, 21)],
      ['tonight at 9', d(2026, 11, 20, 21)],
      ['tonight 9:30', d(2026, 11, 20, 21, 30)],
      ['this evening 8', d(2026, 11, 20, 20)],
      ['this evening at 8', d(2026, 11, 20, 20)],
      ['this afternoon at 3', d(2026, 11, 20, 15)],
    ] as const) {
      assert.equal(parseWhen(query, now), time, query);
      assert.equal(suggestWhen(query, now)[0]?.at, time, query);
    }
  }
  // Written out, the time stays as written.
  assert.equal(parseWhen('tonight 9pm', MORNING), d(2026, 11, 20, 21));
  assert.equal(parseWhen('tonight 21:00', MORNING), d(2026, 11, 20, 21));
  assert.equal(parseWhen('this afternoon 12:30', MORNING), d(2026, 11, 20, 12, 30));
  assert.equal(parseWhen('this morning 10', MORNING), d(2026, 11, 20, 10));
  // A day without a part keeps today's rule: "fri 9" is 9:00.
  assert.equal(parseWhen('fri 9', NOW), d(2026, 11, 27, 9));
  // Tonight offers no morning hour.
  assert.deepEqual(suggestWhen('tonight 9', MORNING).map((s) => s.label), ['Tonight 9 PM']);
});

test('12 after tonight is the midnight that ends it, not noon', () => {
  for (const now of [d(2026, 11, 20, 8), d(2026, 11, 20, 21)]) assert.equal(parseWhen('tonight at 12', now), d(2026, 11, 21, 0));
  assert.deepEqual(suggestWhen('tonight 12', d(2026, 11, 20, 8)).map((s) => s.label), ['Tonight 12 AM']);
  assert.equal(parseWhen('tonight 12pm', d(2026, 11, 20, 8)), d(2026, 11, 20, 12));
});

test('a bare hour before a night starts is the small hours after it, not the afternoon', () => {
  for (const now of [d(2026, 11, 20, 9), d(2026, 11, 20, 21)]) {
    assert.equal(parseWhen('tonight 1', now), d(2026, 11, 21, 1));
    assert.equal(parseWhen('tonight at 2', now), d(2026, 11, 21, 2));
    assert.equal(parseWhen('this evening 1:30', now), d(2026, 11, 21, 1, 30));
    assert.equal(parseWhen('tomorrow night 1', now), d(2026, 11, 22, 1));
    assert.equal(parseWhen('tomorrow night 7', now), d(2026, 11, 21, 19));
  }
  assert.deepEqual(suggestWhen('tonight 1', d(2026, 11, 20, 9)).map((s) => s.label), ['Tonight 1 AM']);
  assert.equal(parseWhen('tonight 1pm', d(2026, 11, 20, 9)), d(2026, 11, 20, 13));
  assert.equal(parseWhen('tomorrow evening at 8am', d(2026, 11, 20, 9)), d(2026, 11, 21, 8));
});

test('midnight at the end of a named evening falls on the next day even without a year', () => {
  assert.equal(parseWhen('Dec 20 night at 12', d(2026, 12, 13, 18)), d(2026, 12, 21, 0));
  assert.equal(parseWhen('Dec 13 night at 12', d(2026, 12, 13, 18)), d(2026, 12, 14, 0));
});

test('a yearless February 29 reminder uses the next leap day', () => {
  assert.equal(parseWhen('Feb 29', d(2027, 3, 1)), d(2028, 2, 29));
  assert.equal(parseWhen('29.2. 10:30', d(2028, 2, 29, 10)), d(2028, 2, 29, 10, 30));
  assert.equal(suggestWhen('Feb 29', d(2028, 2, 29, 9))[0]?.at, d(2032, 2, 29));
  assert.equal(parseWhen('Feb 29', d(2096, 3, 1)), d(2104, 2, 29));
  assert.equal(parseWhen('2027-02-29', NOW), null);
  assert.equal(parseWhen('Feb 30', NOW), null);
});

test('"next weekend" on a Saturday or Sunday skips the weekend under way', () => {
  assert.equal(parseWhen('next weekend', new Date(2026, 10, 21, 8).getTime()), d(2026, 11, 28));
  assert.equal(parseWhen('next weekend', new Date(2026, 10, 22, 8).getTime()), d(2026, 11, 28));
  // German: "next" and "this" change with the noun (nächstes Wochenende, dieses Wochenende, nächster Freitag).
  assert.equal(parseWhen('nächstes wochenende', new Date(2026, 10, 21, 8).getTime()), d(2026, 11, 28));
  assert.equal(parseWhen('dieses wochenende', new Date(2026, 10, 21, 8).getTime()), parseWhen('this weekend', new Date(2026, 10, 21, 8).getTime()));
  assert.equal(parseWhen('nächster freitag', NOW), parseWhen('next friday', NOW));
  assert.equal(parseWhen('nächster monat', NOW), parseWhen('next month', NOW));
  assert.equal(parseWhen('diesen freitag', NOW), parseWhen('this friday', NOW));
  assert.equal(parseWhen('diese woche', NOW), parseWhen('this week', NOW));
  assert.notEqual(parseWhen('nächstes wochenende', NOW), null);
  assert.notEqual(suggestWhen('nächstes wochenende', NOW).length, 0);
});

test('times and dates', () => {
  assert.equal(parseWhen('14:00', NOW), d(2026, 11, 20, 14));
  assert.equal(parseWhen('3pm', NOW), d(2026, 11, 20, 15));
  assert.equal(parseWhen('10', NOW), d(2026, 11, 21, 10));
  assert.equal(parseWhen('24.12.', NOW), d(2026, 12, 24));
  assert.equal(parseWhen('24.12. 15', NOW), d(2026, 12, 24, 15));
  assert.equal(parseWhen('1.1.', NOW), d(2027, 1, 1));
  assert.equal(parseWhen('dec 24', NOW), d(2026, 12, 24));
  assert.equal(parseWhen('24 dec 3pm', NOW), d(2026, 12, 24, 15));
  assert.equal(parseWhen('jan 5th', NOW), d(2027, 1, 5));
  assert.equal(parseWhen('2026-12-24 9', NOW), d(2026, 12, 24));
  assert.equal(parseWhen('31.2.', NOW), null);
  assert.equal(parseWhen('banana', NOW), null);
  assert.equal(parseWhen('', NOW), null);
});

test('a duration, a calendar date with a clock, and a selected hour keep their meaning', () => {
  const beforeSpring = Date.parse('2027-03-27T22:30:00Z'); // 23:30 in Berlin
  const berlin = { timeZone: 'Europe/Berlin' };
  const nine = Date.parse('2027-03-28T07:00:00Z');
  for (const phrase of ['tomorrow 9am', '9am in one day', 'in one day at 9am', '+1d']) {
    assert.equal(remindAtOf(phrase, beforeSpring, berlin), nine, phrase);
  }
  assert.equal(remindAtOf('1 day', beforeSpring, berlin), beforeSpring + 24 * H);
  assert.equal(remindAtOf('+1.5d', beforeSpring, berlin), beforeSpring + 36 * H);
  for (const phrase of ['1,5 Stunden', '1.5 hours']) {
    assert.equal(remindAtOf(phrase, NOW), NOW + 1.5 * H);
    assert.deepEqual(suggestWhen(phrase, NOW).map(row => row.at), [NOW + 1.5 * H]);
  }
  assert.deepEqual(suggestWhen('tomorrow 03', NOW).map(row => row.at), [d(2026, 11, 21, 3)]);
  assert.deepEqual(suggestWhen('fri 3', NOW).map(row => row.at), [d(2026, 11, 27, 15), d(2026, 11, 27, 3)]);
  assert.equal(remindAtOf('fri 3', NOW), d(2026, 11, 27, 3));
  assert.deepEqual(suggestWhen('fri at 3', NOW).map(row => row.at), [d(2026, 11, 27, 15), d(2026, 11, 27, 3)]);
  assert.equal(remindAtOf('3pm in 2 hours', NOW), null);
  assert.equal(remindAtOf('9am in two days oops', NOW), null);
  assert.equal(remindAtOf('tomorrow tonight', NOW, { clickedAt: NOW + H }), null);
  assert.equal(remindAtOf('2026-12-24T24:00Z', NOW), Date.UTC(2026, 11, 25));
  assert.equal(remindAtOf('tomorrow 14pm', NOW), null);
});

test('an explicit zone determines today and selects a future occurrence of a repeated hour', () => {
  const la = { timeZone: 'America/Los_Angeles' };
  const now = Date.parse('2026-12-11T21:30:00Z');
  assert.equal(remindAtOf('today 20:00', now, la), Date.parse('2026-12-12T04:00:00Z'));
  assert.equal(remindAtOf('today 20:00', now, { timeZone: 'Europe/Berlin' }), null);
  assert.equal(remindAtOf('today 01:30', Date.parse('2027-11-07T08:45:00Z'), la), Date.parse('2027-11-07T09:30:00Z'));
  assert.equal(remindAtOf('tomorrow 02:30', Date.parse('2027-03-13T20:00:00Z'), la), Date.parse('2027-03-14T10:30:00Z'));
});

test('autocomplete: short forms complete, unclear input lists every reading', () => {
  const labels = (q: string) => suggestWhen(q, NOW).map((s) => s.label);
  assert.deepEqual(suggestWhen('2d', NOW), [{ label: 'In 2 days', at: NOW + 48 * H }]);
  assert.deepEqual(labels('2 da'), ['In 2 days']);
  assert.deepEqual(labels('2'), ['In 2 hours', 'In 2 days', 'In 2 weeks', 'In 2 months', 'In 2 minutes', '2 PM', '2 AM']);
  assert.deepEqual(labels('2 m'), ['In 2 minutes', 'In 2 months']);
  assert.deepEqual(labels('a w'), ['In a week']);
  assert.deepEqual(labels('tom'), ['Tomorrow morning', 'Tomorrow afternoon', 'Tomorrow evening']);
  assert.deepEqual(labels('tom eve'), ['Tomorrow evening']);
  assert.deepEqual(labels('fri 3'), ['Friday 3 PM', 'Friday 3 AM']);
  assert.deepEqual(suggestWhen('fri 3', NOW)[0].at, d(2026, 11, 27, 15));
  assert.deepEqual(labels('next'), ['Next week', 'Next month']);
  assert.deepEqual(labels('next fr'), ['Next Friday']);
  assert.deepEqual(labels('3pm'), ['3 PM']);
  assert.deepEqual(labels('dec 24'), ['Dec 24']);
  assert.deepEqual(labels('banana'), []);
});

test('every suggestion label names the time it sets', () => {
  // "this week" listed "This weekend" twice: the fuzzy row on Saturday, then the exact reading on Monday, whose label
  // was borrowed from the phrase "This weekend" although that phrase means another day.
  const rows = suggestWhen('this week', NOW);
  assert.deepEqual(rows.map((s) => s.label), ['This weekend', 'This week']);
  assert.deepEqual(rows.map((s) => s.at), [d(2026, 11, 21), d(2026, 11, 23)]);
  // A label that parseWhen cannot read back as the same time is a label that lies about the row.
  for (const q of ['this week', 'this we', 'next week', 'tomorrow', 'tom eve', 'fri 3', 'dec 24', '2', 'tonight', 'tonight 9', 'next fr', 'in 2 hours', '3pm']) {
    for (const s of suggestWhen(q, NOW)) assert.equal(parseWhen(s.label, NOW), s.at, `${q} → ${s.label}`);
  }
});

test('whenText: a past day names its date, not just the weekday', () => {
  // The weekday-only form means "this coming Monday"; a day weeks behind read the same, so
  // "since your message Mon 9:00 AM" looked like an upcoming Monday.
  const now = d(2026, 6, 15, 12); // Monday
  assert.equal(whenText(d(2026, 5, 25, 9), now, undefined, 'en-US'), 'Mon, May 25, 9:00 AM');
  assert.equal(whenText(d(2026, 6, 14, 9), now, undefined, 'en-US'), 'Sun, Jun 14, 9:00 AM');
  assert.equal(whenText(d(2026, 6, 18, 9), now, undefined, 'en-US'), 'Thu 9:00 AM');
  assert.equal(whenText(d(2026, 6, 15, 9), now, undefined, 'en-US'), 'today 9:00 AM');
});
