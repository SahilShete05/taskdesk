// "Sign in again" for a Google account (server/googlesignin.ts): what Taskdesk clicks on each of Google's pages, the
// ticket (only that person, 15 min), the job (the kit's sign-in plus the browser; a password page stops it and keeps
// the tab), the way back into the iPhone app or the web app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-gsignin-'));
process.env.TASKDESK_MOBILE = '0';
const G = await import('./googlesignin.ts');
const L = await import('./logins.ts');

const page = (over: Partial<import('./googlesignin.ts').Snapshot>): import('./googlesignin.ts').Snapshot => ({ url: 'https://accounts.google.com/x', host: 'accounts.google.com', path: '/x', text: '', password: false, items: [], ...over });
const item = (i: number, text: string, more: Partial<import('./googlesignin.ts').PageItem> = {}) => ({ i, text, id: '', checkbox: false, checked: false, ...more });
const EMAIL = 'sam@work.example';

test('nextStep: the account chooser picks the connector\'s account, never another', () => {
  const chooser = page({ path: '/o/oauth2/auth/oauthchooseaccount', text: 'Choose an account', items: [item(0, 'Other', { id: 'other@x.example' }), item(1, 'Sam', { id: EMAIL }), item(2, 'Use another account')] });
  assert.deepEqual(G.nextStep(chooser, 'Sam@Work.example'), { act: 'click', what: 'account', i: 1 });
  assert.deepEqual(G.nextStep({ ...chooser, items: [chooser.items[0], chooser.items[2]] }, EMAIL), { act: 'signin' }, 'not in the chooser: needs a sign-in');
});

test('nextStep: unverified app → Advanced → Go to (unsafe); sign in → Continue; scopes → Select all, then Continue', () => {
  const warn = page({ path: '/signin/oauth/warning', text: "Google hasn't verified this app", items: [item(0, 'Advanced'), item(1, 'BACK TO SAFETY')] });
  assert.deepEqual(G.nextStep(warn, EMAIL), { act: 'click', what: 'advanced', i: 0 });
  assert.deepEqual(G.nextStep({ ...warn, items: [...warn.items, item(2, 'Go to taskdesk (unsafe)')] }, EMAIL), { act: 'click', what: 'go to (unsafe)', i: 2 });
  const id = page({ path: '/signin/oauth/id', text: 'Sign in to taskdesk', items: [item(0, 'Cancel'), item(1, 'Continue')] });
  assert.deepEqual(G.nextStep(id, EMAIL), { act: 'click', what: 'continue', i: 1 });
  const scopes = page({ path: '/signin/oauth/v2/consentsummary', items: [item(0, 'Select all', { checkbox: true }), item(1, 'See your mail', { checkbox: true }), item(2, 'Cancel'), item(3, 'Continue')] });
  assert.deepEqual(G.nextStep(scopes, EMAIL), { act: 'click', what: 'select all', i: 0 });
  // As seen on Google's real pages (2026-12-02): "Hide Advanced" once open, and the scopes page also says the app
  // "hasn't been verified" (no Advanced there).
  assert.deepEqual(G.nextStep({ ...warn, items: [item(0, 'Hide Advanced'), item(1, 'BACK TO SAFETY')] }, EMAIL), { act: 'wait' });
  const real = page({ path: '/signin/oauth/v3/consent', text: "taskdesk wants additional access to your Google Account\nsam@work.example\nThis app hasn't been verified by Google.", items: [item(0, 'sam@work.example'), item(4, '', { checkbox: true }), item(6, '', { checkbox: true }), item(26, 'Cancel'), item(27, 'Continue')] });
  assert.deepEqual(G.nextStep(real, EMAIL), { act: 'click', what: 'select all', i: 4 });
  scopes.items[0].checked = true;
  assert.deepEqual(G.nextStep(scopes, EMAIL), { act: 'click', what: 'continue', i: 3 });
});

test('nextStep: a password or passkey page stops; localhost is done; other pages wait', () => {
  assert.deepEqual(G.nextStep(page({ password: true }), EMAIL), { act: 'signin' });
  assert.deepEqual(G.nextStep(page({ path: '/v3/signin/challenge/pk' }), EMAIL), { act: 'signin' });
  assert.deepEqual(G.nextStep(page({ host: 'localhost', path: '/oauth2callback' }), EMAIL), { act: 'done' });
  assert.deepEqual(G.nextStep(page({ host: 'www.google.com' }), EMAIL), { act: 'wait' });
  assert.deepEqual(G.nextStep(page({ text: 'Loading' }), EMAIL), { act: 'wait' });
});

test('authUrl: only accounts.google.com, in English, trailing punctuation dropped', () => {
  assert.equal(G.authUrl('https://accounts.google.com/o/oauth2/auth?client_id=1&redirect_uri=http%3A%2F%2Flocalhost%3A8000%2Foauth2callback).'), 'https://accounts.google.com/o/oauth2/auth?client_id=1&redirect_uri=http%3A%2F%2Flocalhost%3A8000%2Foauth2callback&hl=en');
  assert.equal(G.authUrl('https://evil.example/o/oauth2/auth'), null);
  assert.equal(G.authUrl('http://accounts.google.com/x'), null);
});

test('a ticket is that person\'s and that connector\'s, for 15 minutes', () => {
  const t = G.googleTicket('alice', 'google-work', EMAIL, 1000);
  assert.ok(G.ticketJob(t, 'alice', 'google-work', 2000));
  assert.equal(G.ticketJob(t, 'bob', 'google-work', 2000), null);
  assert.equal(G.ticketJob(t, 'alice', 'google-home', 2000), null);
  assert.equal(G.ticketJob(t, 'alice', 'google-work', 1000 + 16 * 60_000), null);
  assert.equal(G.ticketJob('nope', 'alice', 'google-work', 2000), null);
});

const alice = { id: 'alice', linuxUser: 'td-alice' };
const URL_LINE = 'If none opened: https://accounts.google.com/o/oauth2/auth?client_id=1&state=s';

test('job: the kit\'s address opens in the browser; done → ok, back to the web app', async () => {
  const opened: string[] = [];
  let refreshed = 0;
  G.setGoogleSigninIo({
    login: async (_p, _name, onLine) => {
      onLine('Log in as sam@work.example in the browser window that just opened.');
      onLine(URL_LINE);
      await new Promise((r) => setTimeout(r, 20));
      onLine('google-work works as sam@work.example (calendars: 3).');
      return { ok: true };
    },
    browser: async () => ({ cdp: {} as never, close: () => {} }),
    drive: async (_c, url) => (opened.push(url), 'done'),
    done: () => void refreshed++,
  });
  const t = G.googleTicket('alice', 'google-work', EMAIL);
  const j = G.ticketJob(t, 'alice', 'google-work')!;
  await G.runJob(alice, j);
  assert.deepEqual(opened, ['https://accounts.google.com/o/oauth2/auth?client_id=1&state=s&hl=en']);
  assert.equal(j.state, 'ok');
  assert.equal(j.to, '/?connectorLogin=google-work&ok=1');
  assert.equal(refreshed, 1);
  await G.runJob(alice, j);
  assert.equal(refreshed, 1, 'once per ticket');
});

test('job: Google wants a password → the kit is stopped, the error says what to do, back into the iPhone app', async () => {
  let stopped = false;
  G.setGoogleSigninIo({
    login: (_p, _name, onLine, signal) =>
      new Promise((resolve) => {
        onLine(URL_LINE);
        signal?.addEventListener('abort', () => ((stopped = true), resolve({ ok: false, error: 'stopped' })));
      }),
    browser: async () => null,
    drive: async () => 'signin',
    done: () => {},
  });
  L.markAppLogin('alice', 'google-work');
  const t = G.googleTicket('alice', 'google-work', EMAIL);
  const j = G.ticketJob(t, 'alice', 'google-work')!;
  await G.runJob(alice, j);
  assert.ok(stopped);
  assert.equal(j.state, 'error');
  assert.match(j.error!, /^Google needs a sign-in in the server browser: open Taskdesk › Browser and sign in to sam@work\.example/);
  assert.match(j.to!, /^taskdesk:\/\/logins\?connectorLogin=google-work&error=Google\+needs/);
});

test('job on a sealed connector: a failure shows on its row (needs-login with the error) until a sign-in succeeds', async () => {
  // The kit's row of a sealed Google account (signed in while its seal opens), with what withSeal adds from the job.
  const row = (signedInAt = '2026-12-12T00:00:00Z') => {
    const failed = L.signinFailedOf('alice', 'google-sealed', signedInAt);
    const c = { name: 'google-sealed', kind: 'local', email: EMAIL, loginable: true, signedIn: true, level: 'approval' as const, sealed: true, signedInAt, ...(failed ? { signinFailed: failed } : {}) };
    return L.summarize({ person: 'alice', port: 1, connectors: [c] }, []).connectors[0];
  };
  // An earlier test's failure of another connector does not count here.
  assert.ok(L.signinFailedOf('alice', 'google-work'));
  assert.equal(row().state, 'ok');
  G.setGoogleSigninIo({ login: async (_p, _n, onLine) => (onLine(URL_LINE), { ok: false, error: 'login: google-sealed: exited early (1)' }), browser: async () => null, drive: async () => 'stuck', done: () => {} });
  const j = G.ticketJob(G.googleTicket('alice', 'google-sealed', EMAIL), 'alice', 'google-sealed')!;
  await G.runJob(alice, j);
  assert.equal(j.state, 'error');
  const bad = row();
  assert.equal(bad.state, 'needs-login');
  assert.equal(bad.error, `${L.SIGNIN_FAILED}${j.error}`);
  assert.ok(bad.errorAt);
  assert.equal(bad.canLogin, true);
  assert.equal(L.reasonOf(bad), bad.error, 'Needs you, the notice and the push say why');
  // A sign-in the kit recorded after the failure (`taskdesk login` in a terminal) ends it; so does a job that succeeds.
  assert.equal(row(new Date(Date.now() + 1000).toISOString()).state, 'ok');
  G.setGoogleSigninIo({ login: async (_p, _n, onLine) => (onLine(URL_LINE), { ok: true }), drive: async () => 'done' });
  const ok = G.ticketJob(G.googleTicket('alice', 'google-sealed', EMAIL), 'alice', 'google-sealed')!;
  await G.runJob(alice, ok);
  assert.equal(ok.state, 'ok');
  assert.equal(L.signinFailedOf('alice', 'google-sealed'), null);
  assert.equal(row().state, 'ok');
});

test('a mismatched account ends the wait and explains a signed-out connector until the next successful sign-in', async () => {
  const name = 'google-alias';
  const error = 'Google returned sam@work.example instead of sam@old.example. Check the access settings on the existing connector for that account.';
  G.setGoogleSigninIo({ login: async () => ({ ok: false, error }), done: () => {} });
  const job = G.ticketJob(G.googleTicket(alice.id, name, 'sam@old.example'), alice.id, name)!;
  await G.runJob(alice, job);
  assert.deepEqual(G.ownAddressEnd(job), { message: error });
  const row = (signedIn: boolean) => {
    const status = L.withSeal({ person: alice.id, port: 1, connectors: [{ name, kind: 'local', loginable: true, signedIn }] }, alice.id);
    return L.summarize(status, []).connectors[0];
  };
  assert.equal(row(false).error, L.SIGNIN_FAILED + error);
  assert.equal(row(true).state, 'ok', 'a working unsealed connector stays usable');
  L.noteSignin(alice.id, name, null);
  assert.equal(row(false).error, undefined);
});

test('the route: status only with the ticket, the page escapes the address', async () => {
  const res = () => {
    const r = { status: 0, headers: {} as Record<string, string>, body: '', writeHead(s: number, h: Record<string, string>) { r.status = s; r.headers = h; return r; }, end(b: string) { r.body = b; } };
    return r;
  };
  const a = res();
  G.googleRoute(alice, a as never, new URL('https://td.example/oauth/google/google-work/status?t=nope'));
  assert.equal(a.status, 403);
  const t = G.googleTicket('alice', 'google-work', EMAIL);
  const j = G.ticketJob(t, 'alice', 'google-work')!;
  j.state = 'ok';
  j.to = '/?connectorLogin=google-work&ok=1';
  const b = res();
  G.googleRoute(alice, b as never, new URL(`https://td.example/oauth/google/google-work/status?t=${t}`));
  assert.deepEqual(JSON.parse(b.body), { state: 'ok', to: '/?connectorLogin=google-work&ok=1' });
  const c = res();
  G.googleRoute({ id: 'bob', linuxUser: 'td-bob' }, c as never, new URL(`https://td.example/oauth/google/google-work/status?t=${t}`));
  assert.equal(c.status, 403, 'not bob\'s');
  const bad = res();
  G.googleRoute(alice, bad as never, new URL('https://td.example/oauth/google/%E0%A4%A/status?t=nope'));
  assert.equal(bad.status, 403, 'malformed percent encoding returns 403 instead of throwing URIError');
  assert.doesNotMatch(G.waitPage('<b>@x', '/s'), /<b>@x/);
});

test('job: browser or drive rejection aborts login without unhandledRejection', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (e: unknown) => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  try {
    let stopped = false;
    G.setGoogleSigninIo({
      login: (_p, _name, onLine, signal) =>
        new Promise((resolve) => {
          onLine(URL_LINE);
          signal?.addEventListener('abort', () => ((stopped = true), resolve({ ok: false, error: 'stopped' })));
        }),
      browser: async () => {
        throw new Error('CDP closed');
      },
      drive: async () => 'done',
      done: () => {},
    });
    const t1 = G.googleTicket('alice', 'google-work', EMAIL);
    const j1 = G.ticketJob(t1, 'alice', 'google-work')!;
    await G.runJob(alice, j1);
    assert.equal(stopped, true);
    assert.equal(j1.state, 'error');
    assert.equal(j1.error, 'CDP closed');

    assert.deepEqual(unhandled, []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('drive: tries scripted click first in background tab, and activates tab before mouse events only if stuck', async () => {
  const calls: string[] = [];
  const pages: import('./googlesignin.ts').Snapshot[] = [
    page({ path: '/signin/oauth/id', text: 'Sign in to taskdesk', items: [item(0, 'Continue')] }),
    page({ host: 'localhost', path: '/oauth2callback' }),
  ];
  let idx = 0;
  const cdp = {
    async call(method: string, params?: Record<string, unknown>) {
      calls.push(method);
      if (method === 'Target.createTarget') return { targetId: 't1' };
      if (method === 'Target.attachToTarget') return { sessionId: 's1' };
      if (method === 'Runtime.evaluate') {
        const expr = String(params?.expression ?? '');
        if (expr.includes('data-td-i="0"') && expr.includes('.click()')) {
          idx++;
          return { result: { value: true } };
        }
        return { result: { value: pages[Math.min(idx, pages.length - 1)] } };
      }
      return {};
    },
  };
  let closed = false;
  const res = await G.drive({ cdp: cdp as never, close: () => (closed = true) }, 'https://accounts.google.com/o/oauth2/auth', EMAIL, new AbortController().signal, () => {}, { pollMs: 1, afterClickMs: 1 });
  assert.equal(res, 'done');
  assert.equal(closed, true);
  assert.equal(calls.includes('Input.dispatchMouseEvent'), false, 'fast path never dispatches mouse events to a background tab');
  assert.equal(calls.includes('Target.activateTarget'), false, 'fast path stays in the background');

  // If scripted click does not advance the page, the retry activates the tab and sends mouse events.
  const retryCalls: string[] = [];
  let advanced = false;
  const retryCdp = {
    async call(method: string, params?: Record<string, unknown>) {
      retryCalls.push(method);
      if (method === 'Target.createTarget') return { targetId: 't2' };
      if (method === 'Target.attachToTarget') return { sessionId: 's2' };
      if (method === 'Input.dispatchMouseEvent' && params?.type === 'mouseReleased') {
        advanced = true;
        return {};
      }
      if (method === 'Runtime.evaluate') {
        const expr = String(params?.expression ?? '');
        if (expr.includes('getBoundingClientRect') && expr.includes('scrollIntoView')) return { result: { value: { x: 100, y: 200 } } };
        if (expr.includes('.click()')) return { result: { value: true } };
        return { result: { value: advanced ? pages[1] : pages[0] } };
      }
      return {};
    },
  };
  const retryRes = await G.drive({ cdp: retryCdp as never, close: () => {} }, 'https://accounts.google.com/o/oauth2/auth', EMAIL, new AbortController().signal, () => {}, { pollMs: 1, afterClickMs: 1 });
  assert.equal(retryRes, 'done');
  assert.ok(retryCalls.includes('Target.activateTarget'), 'activates tab before dispatching mouse events');
  assert.equal(retryCalls.filter((m) => m === 'Input.dispatchMouseEvent').length, 3);
});
