// The calendar pane's rules (web/inboxcalendar.ts): day bounds in the person's zone (summer-time switches too), the
// meeting link, one event's shape, the merge and sort of several accounts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayOf, dayRange, joinKind, joinLink, mergeAgenda, nowIndex, onDay, parseDay, relativeDay, shiftDay, toEvent, zoneOf, type CalEvent } from './inboxcalendar.ts';

const H = 3_600_000;

test('dayRange: midnight to midnight in the zone, 23 and 25 hours on the summer-time switches', () => {
  const [a, b] = dayRange('2026-12-11', 'Europe/Berlin');
  assert.equal(new Date(a).toISOString(), '2026-12-10T23:00:00.000Z');
  assert.equal(b - a, 24 * H);
  const [c, d] = dayRange('2026-03-29', 'Europe/Berlin');
  assert.equal(new Date(c).toISOString(), '2026-03-28T23:00:00.000Z');
  assert.equal(d - c, 23 * H);
  const [e, f] = dayRange('2026-10-25', 'Europe/Berlin');
  assert.equal(f - e, 25 * H);
  const [g] = dayRange('2026-07-01', 'America/New_York');
  assert.equal(new Date(g).toISOString(), '2026-07-01T04:00:00.000Z');
  assert.deepEqual(dayRange('2026-12-11', 'UTC'), [Date.UTC(2026, 11, 11), Date.UTC(2026, 11, 12)]);
});

test('dayRange: where the clocks jump at midnight the day starts at the jump (Chile, Cuba, the Azores)', () => {
  // On 2026-09-06 Chile goes from 00:00 to 01:00: that day has no midnight and is 23 hours long, the day before 24.
  const [a, b] = dayRange('2026-09-05', 'America/Santiago');
  const [c, d] = dayRange('2026-09-06', 'America/Santiago');
  assert.equal(b, c);
  assert.equal(b - a, 24 * H);
  assert.equal(d - c, 23 * H);
  assert.equal(dayOf(c, 'America/Santiago'), '2026-09-06');
  assert.equal(dayOf(c - 60_000, 'America/Santiago'), '2026-09-05');
});

test('dayOf, shiftDay, parseDay, zoneOf', () => {
  // 23:30 UTC on the 10th is already the 11th in Berlin.
  assert.equal(dayOf(Date.UTC(2026, 11, 10, 23, 30), 'Europe/Berlin'), '2026-12-11');
  assert.equal(dayOf(Date.UTC(2026, 11, 10, 23, 30), 'UTC'), '2026-12-10');
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDay('2026-03-01', -1), '2026-02-28');
  assert.equal(parseDay('2026-02-30'), null);
  assert.equal(parseDay('2026-2-3'), null);
  assert.equal(parseDay('2026-12-11'), '2026-12-11');
  assert.equal(zoneOf('Nowhere/City'), 'UTC');
  assert.equal(zoneOf(undefined), 'UTC');
  assert.equal(zoneOf('Europe/Berlin'), 'Europe/Berlin');
});

test('relativeDay: Tomorrow and Yesterday follow the calendar arrows across a 23-hour day', () => {
  const saturday = dayOf(Date.parse('2026-03-28T23:30:00+01:00'), 'Europe/Zurich');
  const monday = dayOf(Date.parse('2026-03-30T00:30:00+02:00'), 'Europe/Zurich');
  assert.equal(relativeDay('2026-03-29', saturday), 'Tomorrow');
  assert.equal(relativeDay(monday, saturday), null);
  assert.equal(relativeDay('2026-03-29', monday), 'Yesterday');
  assert.equal(relativeDay(saturday, monday), null);
});

test('relativeDay: the days either side of a 25-hour Sunday still get their labels', () => {
  const sunday = dayOf(Date.parse('2026-10-25T00:30:00+02:00'), 'Europe/Zurich');
  assert.equal(relativeDay('2026-10-24', sunday), 'Yesterday');
  assert.equal(relativeDay('2026-10-25', sunday), 'Today');
  assert.equal(relativeDay('2026-10-26', sunday), 'Tomorrow');
});

test('joinLink: Meet, a conference add-on, then a Zoom, Teams or Webex link in the location or description', () => {
  assert.deepEqual(joinLink({ hangoutLink: 'https://meet.google.com/abc-defg-hij' }), { url: 'https://meet.google.com/abc-defg-hij', kind: 'meet' });
  assert.deepEqual(joinLink({ video: ['https://us02web.zoom.us/j/123456?pwd=x'] }), { url: 'https://us02web.zoom.us/j/123456?pwd=x', kind: 'zoom' });
  assert.deepEqual(joinLink({ location: 'Room 4 / https://teams.microsoft.com/l/meetup-join/19%3ameeting_x.' }), { url: 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_x', kind: 'teams' });
  assert.deepEqual(joinLink({ urls: ['https://example.com/agenda', 'https://acme.webex.com/meet/jane'] }), { url: 'https://acme.webex.com/meet/jane', kind: 'webex' });
  // Plain web pages and http links are no meeting.
  assert.equal(joinLink({ location: 'https://example.com/office', urls: ['http://zoom.us/j/1'] }), undefined);
  assert.equal(joinLink({ hangoutLink: 'javascript:alert(1)' }), undefined);
  assert.equal(joinKind('https://zoom.us/my/jane'), 'zoom');
  assert.equal(joinKind('https://teams.live.com/meet/9876'), 'teams');
  assert.equal(joinKind('https://example.com'), null);
});

test('toEvent: timed and all-day events, cancelled left out, a location that is only the link dropped', () => {
  const tz = 'Europe/Berlin';
  const t = toEvent({ id: 'e1', summary: 'Standup', start: { dateTime: '2026-12-11T09:00:00+01:00' }, end: { dateTime: '2026-12-11T09:15:00+01:00' }, location: 'https://meet.google.com/abc-defg-hij', hangoutLink: 'https://meet.google.com/abc-defg-hij', htmlLink: 'https://www.google.com/calendar/event?eid=x', self: 'tentative' }, 's1', 'me@example.com', tz)!;
  assert.equal(t.id, 's1:e1');
  assert.equal(t.start, Date.UTC(2026, 11, 11, 8));
  assert.equal(t.end - t.start, 15 * 60_000);
  assert.equal(t.location, undefined);
  assert.equal(t.join?.kind, 'meet');
  assert.equal(t.url, 'https://www.google.com/calendar/event?eid=x');
  assert.equal(t.tentative, true);
  const d = toEvent({ id: 'e2', summary: 'Holiday', start: { date: '2026-12-11' }, end: { date: '2026-12-12' } }, 's1', 'me', tz)!;
  assert.equal(d.allDay, true);
  assert.deepEqual([d.start, d.end], dayRange('2026-12-11', tz));
  assert.equal(toEvent({ id: 'e3', status: 'cancelled', start: { dateTime: '2026-12-11T09:00:00Z' } }, 's1', 'me', tz), null);
  assert.equal(toEvent({ id: 'e4', start: {} }, 's1', 'me', tz), null);
  // A link that is not Google Calendar's own is not kept as the event's page.
  assert.equal(toEvent({ id: 'e5', start: { dateTime: '2026-12-11T09:00:00Z' }, htmlLink: 'https://evil.example/x' }, 's1', 'me', tz)!.url, undefined);
  assert.equal(toEvent({ id: 'e6', start: { dateTime: '2026-12-11T09:00:00Z' }, self: 'declined' }, 's1', 'me', tz)!.declined, true);
});

const ev = (id: string, start: number, end: number, more: Partial<CalEvent> = {}): CalEvent => ({ id, source: 's', account: 'a', title: id, start, end, allDay: false, ...more });

test('mergeAgenda: the day only, all-day first, then by start; the same meeting in two accounts once', () => {
  const day = dayRange('2026-12-11', 'UTC');
  const at = (h: number) => day[0] + h * H;
  const work = [ev('Lunch', at(12), at(13)), ev('Review', at(9), at(10), { title: 'Review', join: { url: 'https://meet.google.com/x', kind: 'meet' } }), ev('Yesterday', at(-3), at(-2))];
  const home = [ev('Holiday', day[0], day[1], { allDay: true, source: 'h', account: 'b' }), ev('Review2', at(9), at(10), { title: 'Review', source: 'h', account: 'b', join: { url: 'https://meet.google.com/x', kind: 'meet' } }), ev('Late', at(23.5), at(25))];
  const out = mergeAgenda([work, home], day);
  assert.deepEqual(out.map((e) => e.id), ['Holiday', 'Review', 'Lunch', 'Late']);
  // Spanning midnight counts on both days; a zero-length event at its start only.
  assert.equal(onDay(ev('x', at(23), at(26)), dayRange('2026-12-12', 'UTC')), true);
  assert.equal(onDay(ev('y', day[1], day[1]), day), false);
  assert.equal(onDay(ev('z', day[0], day[0]), day), true);
});

test('nowIndex: the line above the first timed event that has not ended; -1 on another day', () => {
  const day = dayRange('2026-12-11', 'UTC');
  const at = (h: number) => day[0] + h * H;
  const list = [ev('a', at(9), at(10)), ev('b', at(11), at(12))];
  assert.equal(nowIndex(list, day, at(8)), 0);
  assert.equal(nowIndex(list, day, at(10.5)), 1);
  assert.equal(nowIndex(list, day, at(11.5)), 1);
  assert.equal(nowIndex(list, day, at(13)), 2);
  assert.equal(nowIndex(list, day, at(30)), -1);
});
