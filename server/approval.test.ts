import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChatEvent } from './store.ts';
import { approvedNote, checkApprovals, checkOnce, expiredByTime, httpsUrl, openApproval, parseApproval, parseExpires, renewOption, SLOW_MS, WATCH_MS, watched, type Approval } from './approval.ts';

const GUARD = 'https://guard.example.ts.net:8443/?r=ab12';
const CHECK = 'https://guard.example.ts.net:8443/api/proof/ab12';

const ask = (over: Partial<Extract<ChatEvent, { kind: 'ask' }>> & { approval?: Approval } = {}): ChatEvent => ({
  id: 'a1',
  at: 1_000,
  kind: 'ask',
  question: 'Approve the release',
  options: [],
  links: [],
  commands: [],
  approval: { url: GUARD, label: 'Production release v0.2.7', check: CHECK },
  ...over,
});

test('parseApproval: only https pages, not this machine; check optional', () => {
  assert.deepEqual(parseApproval({ url: GUARD, label: ' Release v1 ', check: CHECK }), { url: GUARD, label: 'Release v1', check: CHECK });
  assert.deepEqual(parseApproval({ url: GUARD }), { url: GUARD });
  assert.equal(typeof parseApproval({ url: 'http://guard.example/' }), 'string');
  assert.equal(typeof parseApproval({ url: 'https://localhost:8443/' }), 'string');
  assert.equal(typeof parseApproval({ url: 'https://localhost./' }), 'string');
  assert.equal(typeof parseApproval({ url: 'https://taskdesk.localhost/' }), 'string');
  assert.equal(typeof parseApproval({ url: 'https://sub.localhost./' }), 'string');
  assert.equal(typeof parseApproval({ url: 'https://127.0.0.1/' }), 'string');
  assert.equal(typeof parseApproval({ url: 'https://[::1]/' }), 'string');
  assert.equal(typeof parseApproval({ url: 'https://[::ffff:127.0.0.1]/' }), 'string');
  assert.equal(typeof parseApproval({ url: 'https://[::ffff:0.0.0.0]/' }), 'string');
  assert.equal(httpsUrl('https://localhosting.example/approve'), 'https://localhosting.example/approve');
  assert.equal(typeof parseApproval({ url: GUARD, check: 'javascript:alert(1)' }), 'string');
  assert.equal(typeof parseApproval(null), 'string');
  assert.equal(httpsUrl('https://'), null);
});

test('httpsUrl: only IPv4 loopback is refused, not host names that start with 127.', () => {
  assert.equal(httpsUrl('https://127.example.com/'), 'https://127.example.com/');
  assert.equal(httpsUrl('https://127.0.0.1/'), null);
  assert.equal(httpsUrl('https://127.255.255.254/'), null);
  assert.equal(httpsUrl('https://127.1/'), null);
  assert.equal(httpsUrl('https://2130706433/'), null);
});

test('watched: open cards with a check, not done, not answered, not too old', () => {
  assert.equal(watched([ask()], 2_000).length, 1);
  assert.equal(watched([ask({ answered: true })], 2_000).length, 0);
  assert.equal(watched([ask({ closed: 'x' })], 2_000).length, 0);
  assert.equal(watched([ask({ deciding: true })], 2_000).length, 0);
  assert.equal(watched([ask({ approval: { url: GUARD } })], 2_000).length, 0);
  assert.equal(watched([ask({ approval: { url: GUARD, check: CHECK, done: 5 } })], 2_000).length, 0);
  // After WATCH_MS: still asked while open, but only every SLOW_MS.
  const late = 1_000 + WATCH_MS + 1;
  assert.equal(watched([ask()], late, new Map()).length, 1);
  assert.equal(watched([ask()], late, new Map([['a1', late - 1_000]])).length, 0);
  assert.equal(watched([ask()], late, new Map([['a1', late - SLOW_MS]])).length, 1);
  // An expired request is not asked any more.
  assert.equal(watched([ask({ approval: { url: GUARD, check: CHECK, expired: 1_500 } })], 2_000).length, 0);
  assert.equal(watched([ask({ approval: { url: GUARD, check: CHECK, expires: 1_500 } })], 2_000).length, 0);
});

test('parseApproval: expires as an ISO time with a zone, or minutes from now', () => {
  const now = Date.parse('2026-12-10T08:00:00Z');
  assert.deepEqual(parseApproval({ url: GUARD, expires: '2026-12-10T09:00:00Z' }, now), { url: GUARD, expires: now + 3_600_000 });
  assert.deepEqual(parseApproval({ url: GUARD, minutes: 60 }, now), { url: GUARD, expires: now + 3_600_000 });
  assert.equal(parseExpires(undefined, undefined, now), undefined);
  assert.equal(typeof parseApproval({ url: GUARD, expires: '2026-12-10T09:00:00' }, now), 'string'); // no zone
  assert.equal(typeof parseApproval({ url: GUARD, expires: '2026-12-10T07:00:00Z' }, now), 'string'); // past
  assert.equal(typeof parseApproval({ url: GUARD, expires: '2027-12-10T07:00:00Z' }, now), 'string'); // a year away
  assert.equal(typeof parseApproval({ url: GUARD, minutes: -5 }, now), 'string');
  assert.equal(typeof parseApproval({ url: GUARD, expires: 'soon' }, now), 'string');
});

test('expiredByTime: open, waiting cards whose request time passed', () => {
  const a = { url: GUARD, expires: 5_000 };
  assert.equal(expiredByTime([ask({ approval: a })], 4_999).length, 0);
  assert.equal(expiredByTime([ask({ approval: a })], 5_000).length, 1);
  assert.equal(expiredByTime([ask({ approval: { ...a, expired: 5_000 } })], 6_000).length, 0);
  assert.equal(expiredByTime([ask({ approval: { ...a, done: 4_000 } })], 6_000).length, 0);
  assert.equal(expiredByTime([ask({ approval: a, answered: true })], 6_000).length, 0);
});

test('renewOption asks the agent for a new request', () => {
  assert.equal(renewOption('Alex').label, 'New request');
  assert.match(renewOption('Alex').reply, /Make a new request/);
});

test('openApproval: the label of the open approval card for the lists', () => {
  assert.equal(openApproval([ask()]), 'Production release v0.2.7');
  assert.equal(openApproval([ask({ approval: { url: GUARD } })]), 'Approve the release');
  assert.equal(openApproval([ask({ answered: true })]), null);
  assert.equal(openApproval([ask({ approval: undefined })]), null);
});

test('checkOnce: 2xx is a yes; 404, redirects and errors are no', async () => {
  const f = (status: number) => (async () => new Response(null, { status })) as unknown as typeof fetch;
  assert.equal(await checkOnce(CHECK, f(200)), 'yes');
  assert.equal(await checkOnce(CHECK, f(404)), 'no');
  assert.equal(await checkOnce(CHECK, f(302)), 'no');
  assert.equal(await checkOnce(CHECK, f(410)), 'gone');
  assert.equal(await checkOnce(CHECK, (async () => { throw new Error('down'); }) as unknown as typeof fetch), 'no');
});

test('checkApprovals: a yes answers the card once; a no leaves it', async () => {
  let events: ChatEvent[] = [ask()];
  let status = 404;
  const calls: string[] = [];
  const done: string[] = [];
  const deps = {
    tasks: () => [{ id: 't1', asking: true, status: 'input' }],
    events: () => events,
    approved: (taskId: string, a: { id: string }) => {
      done.push(`${taskId}:${a.id}`);
      events = events.map((e) => (e.id === a.id ? ({ ...e, answered: true } as ChatEvent) : e));
    },
    expired: () => assert.fail('not expired'),
    fetcher: (async (url: string) => {
      calls.push(url);
      return new Response(null, { status });
    }) as unknown as typeof fetch,
  };
  await checkApprovals(deps, 2_000);
  assert.deepEqual(done, []);
  status = 200;
  await checkApprovals(deps, 2_000);
  await checkApprovals(deps, 2_000);
  assert.deepEqual(done, ['t1:a1']);
  assert.deepEqual(calls, [CHECK, CHECK]);
});

test('checkApprovals: a 410 or a passed time marks the card expired once, without asking again', async () => {
  let events: ChatEvent[] = [ask(), ask({ id: 'a2', approval: { url: GUARD, label: 'Shell', expires: 1_500 } })];
  const gone: string[] = [];
  let calls = 0;
  const deps = {
    tasks: () => [{ id: 't1', asking: true, status: 'input' }],
    events: () => events,
    approved: () => assert.fail('not approved'),
    expired: (_t: string, a: { id: string; approval: Approval }) => {
      gone.push(a.id);
      events = events.map((e) => (e.id === a.id ? ({ ...e, approval: { ...a.approval, expired: 2_000 } } as ChatEvent) : e));
    },
    fetcher: (async () => {
      calls++;
      return new Response(null, { status: 410 });
    }) as unknown as typeof fetch,
  };
  const last = new Map<string, number>();
  await checkApprovals(deps, 2_000, last);
  await checkApprovals(deps, 2_000 + SLOW_MS, last);
  assert.deepEqual(gone.sort(), ['a1', 'a2']);
  assert.equal(calls, 1);
});

test('approvedNote names what was approved and says to continue', () => {
  const a = ask() as Extract<ChatEvent, { kind: 'ask' }> & { approval: Approval };
  assert.match(approvedNote(a, 'Alex'), /Alex approved "Production release v0.2.7".*Continue\./);
});
