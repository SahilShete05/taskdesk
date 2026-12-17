// Logins (server/logins.ts): the page's rows from the kit's status and keys (never a value), what counts as broken,
// the notice once per break (also across a restart), the live message only to that person, the iPhone return.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-logins-'));
process.env.TASKDESK_DATA = dir;
process.env.TASKDESK_MOBILE = '0';
const L = await import('./logins.ts');
const { onChange } = await import('./store.ts');

const status = {
  person: 'alice',
  port: 7391,
  connectors: [
    { name: 'notes', kind: 'login', signedIn: true, state: 'ok' as const, expiresAt: '2030-01-01T00:00:00.000Z' },
    { name: 'bank', kind: 'login', signedIn: true, state: 'error' as const, error: 'bank: the login could not be renewed (token endpoint 400 invalid_grant)', errorAt: '2026-01-01T00:00:00.000Z' },
    { name: 'files', kind: 'login', signedIn: false },
    { name: 'tracker', kind: 'key' },
    { name: 'calendar', kind: 'local' },
    { name: 'docs', kind: 'open' },
  ],
};
const secrets = [
  { service: 'taskdesk', name: 'TRACKER_API_KEY', updatedAt: '2026-01-01T00:00:00.000Z' },
  { service: 'example-cdn', name: 'deploy', updatedAt: '2026-01-02T00:00:00.000Z', check: { ok: false, at: '2026-01-03T00:00:00.000Z', detail: 'Example refused it (401)' } },
  { service: 'example-pay', name: 'secret', check: { ok: true, at: '2026-01-03T00:00:00.000Z', detail: 'accepted' } },
  { service: 'example-mail', name: 'api', check: { ok: null, at: '2026-01-03T00:00:00.000Z' } },
];

test('summarize: broken logins first, keys and local connectors are fine, failed key checks are broken', () => {
  const s = L.summarize(status, secrets, new Date('2026-01-04T00:00:00Z'));
  assert.deepEqual(
    s.connectors.map((c) => [c.name, c.state, c.canLogin]),
    [
      ['bank', 'error', true],
      ['files', 'needs-login', true],
      ['calendar', 'ok', false],
      ['docs', 'ok', true],
      ['notes', 'ok', true],
      ['tracker', 'ok', false],
    ],
  );
  assert.deepEqual(
    s.broken.map((b) => [b.id, b.reason]),
    [
      ['connector:bank', 'Sign-in broken: the login could not be renewed (token endpoint 400 invalid_grant)'],
      ['connector:files', 'Not signed in'],
      ['secret:example-cdn/deploy', 'Example refused it (401)'],
    ],
  );
  assert.equal(L.secretLabel({ service: 'taskdesk', name: 'X' }), 'X');
  assert.equal(L.noticeText(s.broken), 'bank: Sign-in broken: the login could not be renewed (token endpoint 400 invalid_grant) (and 2 more)');
});

test('refresh: a break is told once (a live message to that person and a push), not again after a restart', async () => {
  const msgs: unknown[] = [];
  const off = onChange((m) => msgs.push(m));
  const pushes: string[] = [];
  let current = L.summarize(status, secrets);
  L.setLoginsIo({ read: async () => current, push: async (person, _t, body) => void pushes.push(`${person}: ${body}`) });
  const alice = { id: 'alice', linuxUser: 'td-alice' };
  await L.refreshLogins(alice);
  assert.equal(pushes.length, 1);
  assert.match(pushes[0], /^alice: bank: Sign-in broken/);
  const live = msgs.at(-1) as { type: string; person: string; broken: number; notice?: string };
  assert.equal(live.type, 'logins');
  assert.equal(live.person, 'alice', 'only her app windows get it');
  assert.equal(live.broken, 3);
  assert.ok(live.notice);
  // Same state again, and after a "restart" (the in-memory state gone): no second notice.
  await L.refreshLogins(alice);
  L.resetLogins();
  L.setLoginsIo({ read: async () => current, push: async (person, _t, body) => void pushes.push(`${person}: ${body}`) });
  await L.refreshLogins(alice);
  assert.equal(pushes.length, 1);
  assert.equal((msgs.at(-1) as { notice?: string }).notice, undefined);
  assert.equal(L.lastLogins('alice')?.broken.length, 3);
  // Fixed, then broken again: told again.
  current = L.summarize({ ...status, connectors: status.connectors.filter((c) => c.name === 'notes') }, []);
  await L.refreshLogins(alice);
  current = L.summarize(status, []);
  await L.refreshLogins(alice);
  assert.equal(pushes.length, 2);
  // A read the person asked for (the page) never pushes.
  current = L.summarize({ ...status, connectors: [...status.connectors, { name: 'new', kind: 'login', signedIn: false }] }, []);
  await L.refreshLogins(alice, { notify: false });
  assert.equal(pushes.length, 2);
  assert.doesNotMatch(JSON.stringify(msgs), /value|token-/i);
  off();
  L.resetLogins();
});

test('a sign-in started in the iPhone app returns to the app once, within 15 minutes', () => {
  L.markAppLogin('alice', 'bank', 1000);
  assert.equal(L.takeAppLogin('bob', 'bank', 1001), false, 'only that person');
  assert.equal(L.takeAppLogin('alice', 'bank', 1001), true);
  assert.equal(L.takeAppLogin('alice', 'bank', 1002), false, 'used up');
  L.markAppLogin('alice', 'bank', 0);
  assert.equal(L.takeAppLogin('alice', 'bank', 16 * 60_000), false, 'expired');
  assert.equal(L.APP_RETURN, 'taskdesk://logins');
});

test('summarize: groups by how a connector signs in, its keys as secret ids, a missing key is broken', () => {
  const s = L.summarize(
    {
      person: 'alice',
      port: 7391,
      connectors: [
        { name: 'pay', kind: 'login', signedIn: true, state: 'ok' as const },
        { name: 'code', kind: 'key', keys: ['CODE_TOKEN'] },
        { name: 'chat', kind: 'local', keys: ['CHAT_TOKEN'] },
        { name: 'work-mail', kind: 'local', keys: ['G_CLIENT'], email: 'me@work.example' },
        { name: 'home-mail', kind: 'local', email: 'me@home.example', protected: 'google' },
        { name: 'tool', kind: 'local' },
      ],
    },
    [{ service: 'taskdesk', name: 'CODE_TOKEN' }, { service: 'taskdesk', name: 'G_CLIENT' }],
  );
  const by = Object.fromEntries(s.connectors.map((c) => [c.name, c]));
  assert.deepEqual(
    ['pay', 'code', 'chat', 'work-mail', 'home-mail', 'tool'].map((n) => by[n].group),
    ['login', 'key', 'key', 'account', 'protected', 'server'],
  );
  assert.deepEqual(by.code.keys, ['taskdesk/CODE_TOKEN']);
  assert.equal(by['home-mail'].email, 'me@home.example');
  // A phone-held account (until 2027-06-30) waits for its sign-in again on the server.
  assert.deepEqual(s.broken.map((b) => [b.id, b.reason]), [['connector:chat', 'Key missing: CHAT_TOKEN'], ['connector:home-mail', 'Sign in again on the server']]);
});

test('levels: a phone sign-in asks you (or is off), every other connector fills at once (or is off); off needs nobody', () => {
  // Every connector fills at once by default and can be set to any level on a shared server.
  assert.deepEqual(L.levelOf({}, true), { level: 'free', levels: ['free', 'approval', 'never'] });
  assert.deepEqual(L.levelOf({ level: 'never' }, true), { level: 'never', levels: ['free', 'approval', 'never'] });
  assert.deepEqual(L.levelOf({ level: 'approval' }, true), { level: 'approval', levels: ['free', 'approval', 'never'] });
  // Without a shared server there is no approval path: "Asks you" only to change a connector already at it.
  assert.deepEqual(L.levelOf({}, false), { level: 'free', levels: ['free', 'never'] });
  assert.deepEqual(L.levelOf({ level: 'approval' }, false), { level: 'approval', levels: ['free', 'approval', 'never'] });
  assert.deepEqual(L.levelOf({ name: 'My.Server_1' }, true), { level: 'free', levels: ['free', 'never'] });
  assert.deepEqual(L.levelOf({ name: 'linear' }, true), { level: 'free', levels: ['free', 'approval', 'never'] });
  assert.deepEqual(L.levelOf({ protected: 'google' }), { level: 'approval', levels: ['approval', 'never'] });
  assert.deepEqual(L.levelOf({ protected: 'google', level: 'never' }), { level: 'never', levels: ['approval', 'never'] });
  const st = L.withVaultLevels(
    {
      person: 'alice',
      port: 7391,
      connectors: [
        { name: 'google-home', kind: 'local', email: 'me@home.example', protected: 'google' },
        { name: 'microsoft-home', kind: 'local', email: 'me@home.example', protected: 'microsoft', level: 'never' as const },
        { name: 'bank', kind: 'login', signedIn: true, state: 'error' as const, level: 'never' as const },
        { name: 'code', kind: 'key', keys: ['CODE_TOKEN'], level: 'never' as const },
      ],
    },
    // The phone's accounts hold the level of their connectors; the kit's word for them does not count.
    [{ connector: 'google-home', off: true }, { connector: 'microsoft-home' }],
  );
  const s = L.summarize(st, []);
  const by = Object.fromEntries(s.connectors.map((c) => [c.name, c.level]));
  assert.deepEqual(by, { 'google-home': 'never', 'microsoft-home': 'approval', bank: 'never', code: 'never' });
  // Off needs nobody; the phone-held one still in use waits for its sign-in again on the server.
  assert.deepEqual(s.broken.map((b) => [b.id, b.reason]), [['connector:microsoft-home', 'Sign in again on the server']]);
  // Microsoft signs in again with a code (every app shows it), Google on its page.
  const how = Object.fromEntries(s.connectors.map((c) => [c.name, [c.canLogin, c.codeLogin ?? false]]));
  assert.deepEqual(how, { 'google-home': [true, false], 'microsoft-home': [false, true], bank: [true, false], code: [false, false] });
});

test('summarize: a Google account the kit keeps is broken when signed out, with "Sign in again" and its end', () => {
  const g = {
    person: 'alice',
    port: 7391,
    connectors: [
      { name: 'google-work', kind: 'local', email: 'a@work.example', loginable: true, signedIn: false, signedInAt: '2026-12-02T00:56:00.000Z', maxAgeDays: 7, expiresAt: '2026-12-09T00:56:00.000Z' },
      { name: 'google-home', kind: 'local', email: 'a@home.example', loginable: true, signedIn: true, signedInAt: '2026-12-02T00:56:00.000Z', maxAgeDays: 7, expiresAt: '2026-12-09T00:56:00.000Z' },
      { name: 'google-new', kind: 'local', email: 'a@new.example', loginable: true, signedIn: false },
      { name: 'google-phone', kind: 'local', email: 'a@work.example', protected: 'google' },
    ],
  };
  const s = L.summarize(g, [], new Date('2026-12-09T08:00:00Z'));
  assert.deepEqual(
    s.connectors.map((c) => [c.name, c.state, c.canLogin, c.group, c.expiresAt ?? null]),
    [
      ['google-new', 'needs-login', true, 'account', null],
      ['google-phone', 'needs-login', true, 'protected', null],
      ['google-work', 'needs-login', true, 'account', '2026-12-09T00:56:00.000Z'],
      ['google-home', 'ok', true, 'account', '2026-12-09T00:56:00.000Z'],
    ],
  );
  assert.deepEqual(
    s.broken.map((b) => [b.id, b.reason]),
    [
      ['connector:google-new', 'Not signed in'],
      ['connector:google-phone', 'Sign in again on the server'],
      ['connector:google-work', 'Sign-in ended (7 days)'],
    ],
  );
});

test('summarize: an open Microsoft 365 connector uses codeLogin and reports needs-login when signed out', () => {
  const s = L.summarize(
    {
      person: 'alice',
      port: 7391,
      connectors: [
        { name: 'ms365-new', kind: 'local', email: 'a@outlook.example', codeLogin: true, signedIn: false },
        { name: 'ms365-ok', kind: 'local', email: 'b@outlook.example', codeLogin: true, signedIn: true },
        { name: 'ms365-locked', kind: 'local', email: 'c@outlook.example', codeLogin: true, signedIn: true, locked: true },
        { name: 'ms365-noemail', kind: 'local', codeLogin: true, signedIn: false },
      ],
    },
    [],
  );
  const by = Object.fromEntries(s.connectors.map((c) => [c.name, c]));
  assert.equal(by['ms365-new'].state, 'needs-login');
  assert.equal(by['ms365-new'].codeLogin, true);
  assert.equal(by['ms365-new'].canLogin, false);
  assert.equal(by['ms365-new'].group, 'account');
  assert.equal(by['ms365-ok'].state, 'ok');
  assert.equal(by['ms365-ok'].codeLogin, true);
  assert.equal(by['ms365-ok'].canLogin, false);
  assert.equal(by['ms365-locked'].state, 'needs-login');
  assert.equal(by['ms365-locked'].codeLogin, true);
  assert.equal(by['ms365-locked'].canLogin, false, 'locked ms365 still signs in with a device code, never the Google flow');
  assert.equal(by['ms365-noemail'].group, 'account');
  assert.deepEqual(
    s.broken.map((b) => [b.id, b.reason]),
    [
      ['connector:ms365-locked', 'Sign in again: no linked device opens its sign-in'],
      ['connector:ms365-new', 'Not signed in'],
      ['connector:ms365-noemail', 'Not signed in'],
    ],
  );
});

test('a newly broken login also goes to WhatsApp once, with where to fix it', async () => {
  const lines: string[] = [];
  const g = { person: 'carol', port: 7391, connectors: [{ name: 'google-work', kind: 'local', email: 'c@work.example', loginable: true, signedIn: false, maxAgeDays: 7, expiresAt: '2026-01-01T00:00:00.000Z' }] };
  L.setLoginsIo({ read: async () => L.summarize(g, []), push: async () => {}, chat: async (person, text) => void lines.push(`${person}: ${text}`) });
  const carol = { id: 'carol', linuxUser: 'td-carol' };
  await L.refreshLogins(carol);
  await L.refreshLogins(carol);
  assert.deepEqual(lines, ['carol: 🔑 google-work: Sign-in ended (7 days). Sign in again in Settings › Connectors.']);
  // A tailnet or Taskdesk network name is left out (a phone on the other network cannot open it); a public one stays.
  assert.equal(L.chatText([{ kind: 'connector', id: 'x', name: 'x', reason: 'Not signed in' }], 'td.example.ts.net'), '🔑 x: Not signed in. Sign in again in Settings › Connectors.');
  assert.equal(L.chatText([{ kind: 'connector', id: 'x', name: 'x', reason: 'Not signed in' }], 'taskdesk.mesh.internal'), '🔑 x: Not signed in. Sign in again in Settings › Connectors.');
  assert.equal(L.chatText([{ kind: 'connector', id: 'x', name: 'x', reason: 'Not signed in' }], 'td.example.com'), '🔑 x: Not signed in. Sign in again in Settings › Connectors: https://td.example.com/');
  L.resetLogins();
});
