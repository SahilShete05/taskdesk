import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChatEvent } from './store.ts';
import { browserStep, checkEvery, checkWatches, commandKey, deriveWatch, parseWatch, resetWatchState, secretsSet, seenConnectors, signInPage, SIGNIN_WORDS, WATCH_MS, watchedCards, type CardWatch, type ConnectorSeen, type WatchDeps } from './cardwatch.ts';

const SIGNIN = 'https://app.example.com/login';

const ask = (over: Partial<Extract<ChatEvent, { kind: 'ask' }>> & { watch?: CardWatch } = {}): ChatEvent => ({
  id: 'a1',
  at: 1_000,
  kind: 'ask',
  question: 'Sign in to Example',
  options: [],
  links: [],
  commands: [],
  watch: { command: 'gh auth status' },
  ...over,
});

test('parseWatch: a non-empty command, not too long', () => {
  assert.equal(parseWatch('  gh auth status '), 'gh auth status');
  assert.equal(typeof parseWatch(''), 'object');
  assert.equal(typeof parseWatch(42), 'object');
  assert.equal(typeof parseWatch('x'.repeat(5000)), 'object');
});

test('watchedCards: open cards with a command or a browser watch, not done, not answered, not too old', () => {
  assert.equal(watchedCards([ask()], 2_000).length, 1);
  assert.equal(watchedCards([ask({ watch: { browser: true }, browser: SIGNIN })], 2_000).length, 1);
  assert.equal(watchedCards([ask({ watch: {} })], 2_000).length, 0);
  assert.equal(watchedCards([ask({ answered: true })], 2_000).length, 0);
  assert.equal(watchedCards([ask({ closed: 'x' })], 2_000).length, 0);
  assert.equal(watchedCards([ask({ deciding: true })], 2_000).length, 0);
  assert.equal(watchedCards([ask({ watch: { command: 'true', done: 5 } })], 2_000).length, 0);
  assert.equal(watchedCards([ask()], 1_000 + WATCH_MS + 1).length, 0);
  assert.equal(watchedCards([{ ...ask(), hidden: 'rewound' } as ChatEvent], 2_000).length, 0);
});

test('checkEvery: 10 s at first, then less often', () => {
  assert.equal(checkEvery(0), 10_000);
  assert.equal(checkEvery(20 * 60_000), 30_000);
  assert.equal(checkEvery(2 * 3_600_000), 60_000);
});

test('signInPage: identity providers, login and consent pages; callbacks and app pages are not', () => {
  for (const u of [
    'https://accounts.google.com/v3/signin/identifier?continue=x',
    'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=1',
    'https://github.com/login',
    'https://github.com/login/oauth/authorize?client_id=1',
    'https://github.com/sessions/two-factor',
    'https://auth.example.com/',
    'https://app.example.com/sign-in',
    'https://app.example.com/users/sign_in',
    'https://dash.example.com/?redirect_uri=https%3A%2F%2Fx',
    'https://api-1234.duosecurity.com/frame/v4/auth',
    'https://app.example.com/signup/complete-profile?next=/x',
  ])
    assert.equal(signInPage(u), true, u);
  for (const u of [
    'https://app.example.com/dashboard',
    'https://github.com/',
    'https://app.example.com/auth/callback?code=abc',
    'https://github.com/login/device/success',
    'https://myaccount.google.com/',
    'http://localhost:8976/oauth/callback?code=1',
    'about:blank',
    'not a url',
  ])
    assert.equal(signInPage(u), false, u);
});

test('browserStep: armed on a sign-in page, through after it stayed off them twice', () => {
  let s = { armed: false, hits: 0 };
  // The card's own page counts only when it is a sign-in page: a settings page shows no redirect to tell it.
  assert.equal(browserStep(s, 'https://app.example.com/settings/keys', 'https://app.example.com/settings/keys').state.armed, false);
  // A tab that never was on a sign-in page proves nothing.
  let r = browserStep(s, SIGNIN, 'https://app.example.com/home');
  assert.deepEqual(r, { state: s, through: false });
  r = browserStep(s, SIGNIN, SIGNIN);
  assert.equal(r.state.armed, true);
  s = r.state;
  r = browserStep(s, SIGNIN, 'https://accounts.google.com/signin/challenge/pwd');
  assert.equal(r.through, false);
  s = r.state;
  r = browserStep(s, SIGNIN, 'https://app.example.com/home');
  assert.equal(r.through, false);
  s = r.state;
  // Back on a sign-in page (a redirect chain): starts over.
  r = browserStep(s, SIGNIN, SIGNIN + '/');
  assert.equal(r.state.hits, 0);
  s = r.state;
  r = browserStep(s, SIGNIN, 'https://app.example.com/home');
  s = r.state;
  r = browserStep(s, SIGNIN, 'https://app.example.com/home');
  assert.equal(r.through, true);
  // No tab: no progress.
  assert.equal(browserStep({ armed: true, hits: 1 }, SIGNIN, null).state.hits, 0);
});

function deps(evs: ChatEvent[], over: Partial<WatchDeps> = {}) {
  const done: { id: string; note: string }[] = [];
  const d: WatchDeps = {
    tasks: () => [{ id: 't1', asking: true, status: 'input' }],
    events: () => evs,
    run: async () => ({ code: 1, out: '' }),
    tab: async () => null,
    through: (_t, a, note) => {
      done.push({ id: a.id, note });
      (a as { answered?: boolean }).answered = true;
    },
    who: () => 'Alex',
    owner: () => null,
    ...over,
  };
  return { d, done };
}

test('checkWatches: a command that exits 0 answers the card once', async () => {
  resetWatchState();
  let code = 1;
  const runs: string[] = [];
  const evs = [ask()];
  const { d, done } = deps(evs, { run: async (_t, cmd) => (runs.push(cmd), { code, out: 'Logged in to github.com as alex\n' }) });
  await checkWatches(d, 2_000);
  assert.equal(done.length, 0);
  code = 0;
  // Not again before 10 s.
  await checkWatches(d, 5_000);
  assert.equal(done.length, 0);
  await checkWatches(d, 12_000);
  assert.equal(done.length, 1);
  assert.match(done[0].note, /gh auth status/);
  assert.match(done[0].note, /Logged in to github\.com as alex/);
  assert.match(done[0].note, /Alex did the step/);
  await checkWatches(d, 30_000);
  assert.equal(done.length, 1);
  assert.deepEqual(runs, ['gh auth status', 'gh auth status']);
});

test('checkWatches: a server-browser sign-in answers the card once the tab left the sign-in pages', async () => {
  resetWatchState();
  const evs = [ask({ watch: { browser: true }, browser: SIGNIN })];
  const urls = [SIGNIN, 'https://accounts.google.com/o/oauth2/auth?x=1', 'https://app.example.com/projects', 'https://app.example.com/projects'];
  let i = 0;
  const { d, done } = deps(evs, { tab: async () => ({ url: urls[Math.min(i++, urls.length - 1)], title: 'Projects' }) });
  for (let k = 0; k < 3; k++) await checkWatches(d, 2_000 + k * 10_000);
  assert.equal(done.length, 0);
  await checkWatches(d, 40_000);
  assert.equal(done.length, 1);
  assert.match(done[0].note, /app\.example\.com\/projects/);
  assert.match(done[0].note, /"Projects"/);
});

test('checkWatches: skips archived tasks and tasks without an open card', async () => {
  resetWatchState();
  let runs = 0;
  const run = async () => (runs++, { code: 0, out: '' });
  await checkWatches(deps([ask()], { run, tasks: () => [{ id: 't1', asking: false, status: 'input' }] }).d, 2_000);
  await checkWatches(deps([ask()], { run, tasks: () => [{ id: 't1', asking: true, status: 'archived' }] }).d, 2_000);
  assert.equal(runs, 0);
});

test('checkWatches: a card the person answered while the check ran stays as it is', async () => {
  resetWatchState();
  const evs = [ask()];
  const { d, done } = deps(evs, {
    run: async () => {
      (evs[0] as { answered?: boolean }).answered = true;
      return { code: 0, out: '' };
    },
  });
  await checkWatches(d, 2_000);
  assert.equal(done.length, 0);
});

test('checkWatches: after a handover the command never runs as the new owner', async () => {
  resetWatchState();
  let runs = 0;
  const evs = [ask({ watch: { command: 'true', owner: 'alice' } })];
  const { d, done } = deps(evs, { run: async () => (runs++, { code: 0, out: '' }), owner: () => 'bob' });
  await checkWatches(d, 2_000);
  assert.equal(runs, 0);
  assert.equal(done.length, 0);
  const ok = deps(evs, { run: async () => (runs++, { code: 0, out: '' }), owner: () => 'alice' });
  resetWatchState();
  await checkWatches(ok.d, 2_000);
  assert.equal(runs, 1);
  assert.equal(ok.done.length, 1);
});

// ---- Derived watches: cards without `watch` that wait for a step Taskdesk can check ----

const card = (over: Partial<Parameters<typeof deriveWatch>[0]> = {}) => ({ question: 'Run this', links: [], commands: [], ...over });

test('secretsSet: only when every command on the card stores keys; --service and its value are no key name', () => {
  assert.deepEqual(secretsSet([{ command: 'taskdesk secret set LINEAR_API_KEY' }]), [{ name: 'LINEAR_API_KEY' }]);
  assert.deepEqual(secretsSet([{ command: '/opt/taskdesk/kit/bin/taskdesk secret set --stdin A_KEY && taskdesk apply' }]), [{ name: 'A_KEY' }]);
  assert.deepEqual(secretsSet([{ command: 'taskdesk secret set --service acme-stripe API_KEY' }]), [{ name: 'API_KEY', service: 'acme-stripe' }]);
  assert.deepEqual(secretsSet([{ command: 'taskdesk secret set --service=taskdesk B_KEY' }]), [{ name: 'B_KEY' }]);
  assert.deepEqual(secretsSet([{ command: 'taskdesk secret get A_KEY' }, { command: 'echo taskdesk secret set' }]), []);
  assert.deepEqual(secretsSet([{ command: 'taskdesk secret set A_KEY', where: 'mac' }]), []);
  // Other commands remain on the card: it waits for more than the key.
  assert.deepEqual(secretsSet([{ command: 'taskdesk secret set A_KEY' }, { command: 'gh auth login' }]), []);
  assert.deepEqual(secretsSet([{ command: 'taskdesk secret set A_KEY && ./deploy.sh' }]), []);
});

test('SIGNIN_WORDS: sign-in phrases, not bare account, token or connect', () => {
  for (const t of ['Sign in to Linear', 'Log in again', 'Please re-authorize', 'Replace the key', 'Store the API key', 'Your API key']) assert.ok(SIGNIN_WORDS.test(t), t);
  for (const t of ['Which account should pay?', 'The token budget is used up', 'Connect the dots', 'Merge the PR']) assert.ok(!SIGNIN_WORDS.test(t), t);
});

test('deriveWatch: a secret command, connector and provider sign-ins, sign-in links', () => {
  assert.deepEqual(deriveWatch(card({ question: 'Paste the Stripe secret', commands: [{ command: 'taskdesk secret set STRIPE_KEY' }] }), { server: false }), { secrets: [{ name: 'STRIPE_KEY' }] });
  assert.deepEqual(deriveWatch(card({ question: 'Log in again', links: [{ label: 'Connectors', url: '#/settings/connector-github' }] }), { server: true })?.connectors, ['github']);
  assert.deepEqual(deriveWatch(card({ question: 'Fix it', links: [{ label: 'Connectors', url: '#/settings/connectors' }] }), { server: true })?.connectors, []);
  assert.deepEqual(deriveWatch(card({ question: 'Sign in to linear again' }), { server: true })?.connectors, []);
  assert.deepEqual(deriveWatch(card({ commands: [{ command: 'taskdesk login linear' }] }), { server: true })?.connectors, ['linear']);
  // Where nothing reads connector states (a computer for one person): no connector watch.
  assert.equal(deriveWatch(card({ commands: [{ command: 'taskdesk login linear' }] }), { server: true, connectors: false }), null);
  // Providers: by a non-Taskdesk command or a link to Settings › AI providers, not by sign-in words alone.
  assert.equal(deriveWatch(card({ commands: [{ command: 'codex login' }] }), { server: false })?.providers, true);
  assert.equal(deriveWatch(card({ question: 'Set it up', links: [{ label: 'AI providers', url: '#/settings/accounts' }] }), { server: false })?.providers, true);
  assert.equal(deriveWatch(card({ question: 'Sign in to OpenAI Codex' }), { server: false, connectors: false }), null);
  assert.equal(deriveWatch(card({ question: 'Approve the login', links: [{ label: 'Open', url: 'https://app.example.com/login' }] }), { server: true })?.page, 'https://app.example.com/login');
  // Not on a computer (no server browser), not for an app page.
  assert.equal(deriveWatch(card({ question: 'Approve', links: [{ label: 'Open', url: 'https://app.example.com/login' }] }), { server: false }), null);
  assert.equal(deriveWatch(card({ question: 'Look at this', links: [{ label: 'Page', url: 'https://app.example.com/dashboard' }] }), { server: true }), null);
});

test('deriveWatch: never for a card that asks for a choice or values', () => {
  const cmd = { commands: [{ command: 'taskdesk secret set X' }] };
  for (const extra of [{ options: [{ label: 'Done' }] }, { fields: [{}] }, { more: [{}] }, { input: {} }, { offer: true }, { multi: true }, { approval: { url: 'https://g.example.com' } }])
    assert.equal(deriveWatch(card({ ...cmd, ...extra }), { server: true }), null, JSON.stringify(extra));
  assert.equal(deriveWatch(card({ question: 'Which plan?' }), { server: true }), null);
});

test('commandKey: binary and first argument, without paths, env and sudo', () => {
  assert.equal(commandKey('"/usr/local/bin/codex" login --device-auth'), 'codex login');
  assert.equal(commandKey('codex login'), 'codex login');
  assert.equal(commandKey('HOME=/home/x sudo -u td-alice /usr/bin/agy auth login'), 'agy auth');
  assert.equal(commandKey(''), '');
});

test('seenConnectors: states as Connectors shows them, keys of service taskdesk by name', () => {
  assert.deepEqual(seenConnectors([{ name: 'stripe', state: 'ok', keys: ['taskdesk/STRIPE_KEY', 'other/X'] }, { name: 'gh', state: 'needs-login' }, { name: 'odd', state: 'weird' }]), [
    { name: 'stripe', state: 'ok', keys: ['STRIPE_KEY'] },
    { name: 'gh', state: 'needs-login' },
    { name: 'odd', state: 'error' },
  ]);
});

const dask = (derived: NonNullable<CardWatch['derived']>, over: Partial<Extract<ChatEvent, { kind: 'ask' }>> = {}) => ask({ watch: { derived, owner: null }, ...over });

test('watchedCards: a card with only a derived watch is watched', () => {
  assert.equal(watchedCards([dask({ secrets: [{ name: 'X' }] })], 2_000).length, 1);
  assert.equal(watchedCards([dask({})], 2_000).length, 0);
});

test('checkWatches: a secret command card closes once the key is stored after the card came up (never reads the value)', async () => {
  resetWatchState();
  let storedAt = 0;
  const asked: string[] = [];
  const evs = [dask({ secrets: [{ name: 'LINEAR_API_KEY' }, { name: 'API_KEY', service: 'acme' }] })];
  const { d, done } = deps(evs, { secretSince: (_t, name, since, service) => (asked.push(`${service ?? 'taskdesk'}/${name}`), storedAt >= since) });
  await checkWatches(d, 2_000);
  assert.equal(done.length, 0);
  storedAt = 500; // an older copy from before the card: not the step
  await checkWatches(d, 13_000);
  assert.equal(done.length, 0);
  storedAt = 20_000;
  await checkWatches(d, 24_000);
  assert.equal(done.length, 1);
  assert.match(done[0].note, /LINEAR_API_KEY/);
  assert.match(done[0].note, /acme\/API_KEY/);
  assert.match(done[0].note, /did not read the value/);
  assert.deepEqual([...new Set(asked)].sort(), ['acme/API_KEY', 'taskdesk/LINEAR_API_KEY']);
});

test('checkWatches: a derived watch never runs for a new owner after a handover', async () => {
  resetWatchState();
  const evs = [ask({ watch: { derived: { secrets: [{ name: 'X' }] }, owner: 'alice' } })];
  const { d, done } = deps(evs, { owner: () => 'bob', secretSince: () => true });
  await checkWatches(d, 2_000);
  assert.equal(done.length, 0);
});

test('checkWatches: a connector card closes only after the connector was seen signed out and then works', async () => {
  resetWatchState();
  let rows: ConnectorSeen[] = [{ name: 'linear', state: 'ok' }, { name: 'github', state: 'needs-login' }];
  const evs = [dask({ connectors: [] }, { question: 'Log in again to github' })];
  const { d, done } = deps(evs, { connectors: async () => rows });
  await checkWatches(d, 2_000);
  assert.equal(done.length, 0);
  rows = [{ name: 'linear', state: 'ok' }, { name: 'github', state: 'ok' }];
  await checkWatches(d, 13_000);
  assert.equal(done.length, 1);
  assert.match(done[0].note, /`github` works now/);
});

test('checkWatches: a connector that already worked when the card came up never closes it (negative)', async () => {
  resetWatchState();
  const evs = [dask({ connectors: ['github'] }, { question: 'Check github' })];
  const { d, done } = deps(evs, { connectors: async () => [{ name: 'github', state: 'ok' }] });
  for (let k = 0; k < 3; k++) await checkWatches(d, 2_000 + k * 11_000);
  assert.equal(done.length, 0);
  // Cannot tell here (a computer, a failed read): nothing either.
  resetWatchState();
  const c = deps([dask({ connectors: ['github'] })], { connectors: async () => null });
  await checkWatches(c.d, 2_000);
  assert.equal(c.done.length, 0);
});

test('checkWatches: one error read is a hiccup, not a sign-in (flapping); two in a row arm the watch', async () => {
  resetWatchState();
  const seq: (ConnectorSeen['state'] | null)[] = ['error', 'ok', null, 'error', 'ok'];
  let i = 0;
  const evs = [dask({ connectors: ['github'] })];
  const { d, done } = deps(evs, { connectors: async () => { const s = seq[Math.min(i++, seq.length - 1)]; return s ? [{ name: 'github', state: s }] : null; } });
  for (let k = 0; k < seq.length; k++) await checkWatches(d, 2_000 + k * 11_000);
  assert.equal(done.length, 0);
  resetWatchState();
  const seq2: ConnectorSeen['state'][] = ['error', 'error', 'ok'];
  let j = 0;
  const b = deps([dask({ connectors: ['github'] })], { connectors: async () => [{ name: 'github', state: seq2[Math.min(j++, seq2.length - 1)] }] });
  for (let k = 0; k < seq2.length; k++) await checkWatches(b.d, 2_000 + k * 11_000);
  assert.equal(b.done.length, 1);
});

test('checkWatches: a missing connector (taskdesk add) closes once it is there and works', async () => {
  resetWatchState();
  let rows: ConnectorSeen[] = [];
  const { d, done } = deps([dask({ connectors: ['linear'] })], { connectors: async () => rows });
  await checkWatches(d, 2_000);
  rows = [{ name: 'linear', state: 'ok' }];
  await checkWatches(d, 13_000);
  assert.equal(done.length, 1);
});

test('checkWatches: a key connector closes once its key was stored again', async () => {
  resetWatchState();
  const evs = [dask({ connectors: ['stripe'] }, { question: 'Replace the key' })];
  let since = false;
  const { d, done } = deps(evs, { connectors: async () => [{ name: 'stripe', state: 'ok', keys: ['STRIPE_API_KEY'] }], secretSince: (_t, n) => since && n === 'STRIPE_API_KEY' });
  await checkWatches(d, 2_000);
  assert.equal(done.length, 0);
  since = true;
  await checkWatches(d, 13_000);
  assert.equal(done.length, 1);
  assert.match(done[0].note, /STRIPE_API_KEY/);
});

test('checkWatches: `taskdesk add` of a key connector closes once its keys are stored, not when the kit saved it', async () => {
  // #3726. The key store as watchDeps.secretSince reads it: name → when it was stored (a list read, never a value).
  const keyStore = new Map<string, number>();
  const secretSince = (_t: string, n: string, since: number) => (keyStore.get(n) ?? -1) >= since;
  resetWatchState();
  let rows: ConnectorSeen[] = [];
  const { d, done } = deps([dask({ connectors: ['linear'] }, { question: 'Add the Linear connector' })], { connectors: async () => rows, secretSince });
  await checkWatches(d, 2_000);
  // The kit saved it and waits at the key prompt: Connectors shows a key connector `ok`, with "Key missing".
  rows = [{ name: 'linear', state: 'ok', keys: ['LINEAR_API_KEY'] }];
  await checkWatches(d, 13_000);
  assert.equal(done.length, 0);
  keyStore.set('LINEAR_API_KEY', 20_000);
  await checkWatches(d, 24_000);
  assert.equal(done.length, 1);
  assert.match(done[0].note, /stored a new key for the connector `linear`/);
  // Two keys: the first one stored is not the step yet.
  resetWatchState();
  keyStore.clear();
  rows = [];
  const b = deps([dask({ connectors: ['acme'] })], { connectors: async () => rows, secretSince });
  await checkWatches(b.d, 2_000);
  rows = [{ name: 'acme', state: 'ok', keys: ['ACME_ID', 'ACME_SECRET'] }];
  keyStore.set('ACME_ID', 10_000);
  await checkWatches(b.d, 13_000);
  assert.equal(b.done.length, 0);
  keyStore.set('ACME_SECRET', 20_000);
  await checkWatches(b.d, 24_000);
  assert.equal(b.done.length, 1);
});

const PROVIDERS = [
  { id: 'claude', names: ['Claude'], commands: ['claude setup-token'] },
  { id: 'or', names: ['OpenRouter'], commands: [] },
];

test('checkWatches: a provider sign-in card closes when the provider of its command turns signed in', async () => {
  resetWatchState();
  let ready = false;
  const asked: string[] = [];
  const evs = [dask({ providers: true }, { question: 'Run this', commands: [{ label: 'Sign in', command: '"/usr/local/bin/claude" setup-token' }] })];
  const { d, done } = deps(evs, { providers: () => PROVIDERS, provider: async (_t, id) => (asked.push(id), ready) });
  await checkWatches(d, 2_000);
  assert.equal(done.length, 0);
  ready = true;
  await checkWatches(d, 13_000);
  assert.equal(done.length, 1);
  assert.match(done[0].note, /Claude/);
  // Only the matched provider was asked, never every provider.
  assert.deepEqual([...new Set(asked)], ['claude']);
});

test('checkWatches: by name only with a link to Settings › AI providers; ready all along or unknown never closes', async () => {
  resetWatchState();
  let ready: boolean | null = false;
  const evs = [dask({ providers: true }, { question: 'Add the OpenRouter key', links: [{ label: 'AI providers', url: '#/settings/accounts' }] })];
  const { d, done } = deps(evs, { providers: () => PROVIDERS, provider: async (_t, id) => (id === 'or' ? ready : true) });
  await checkWatches(d, 2_000);
  ready = true;
  await checkWatches(d, 13_000);
  assert.equal(done.length, 1);
  // Without the link the name alone matches nothing.
  resetWatchState();
  let asks = 0;
  const b = deps([dask({ providers: true }, { question: 'Add the OpenRouter key', commands: [{ label: 'x', command: 'echo hi' }] })], { providers: () => PROVIDERS, provider: async () => (asks++, false) });
  await checkWatches(b.d, 2_000);
  assert.equal(asks, 0);
  // Ready all along, or cannot tell: never.
  resetWatchState();
  for (const r of [true, null]) {
    resetWatchState();
    const c = deps([dask({ providers: true }, { question: 'x', commands: [{ label: 'x', command: 'claude setup-token' }] })], { providers: () => PROVIDERS, provider: async () => r });
    for (let k = 0; k < 3; k++) await checkWatches(c.d, 2_000 + k * 11_000);
    assert.equal(c.done.length, 0);
  }
});

test('checkWatches: a sign-in link arms only on its own site, then closes like a browser card', async () => {
  resetWatchState();
  const evs = [dask({ page: SIGNIN })];
  // A sign-in page on another site in the task's tab proves nothing.
  let urls = ['https://accounts.google.com/signin', 'https://other.example.org/home', 'https://other.example.org/home'];
  let i = 0;
  const a = deps(evs, { tab: async () => ({ url: urls[Math.min(i++, urls.length - 1)] }) });
  for (let k = 0; k < 3; k++) await checkWatches(a.d, 2_000 + k * 11_000);
  assert.equal(a.done.length, 0);
  resetWatchState();
  urls = [SIGNIN, 'https://app.example.com/projects', 'https://app.example.com/projects'];
  i = 0;
  const b = deps(evs, { tab: async () => ({ url: urls[Math.min(i++, urls.length - 1)] }) });
  for (let k = 0; k < 3; k++) await checkWatches(b.d, 2_000 + k * 11_000);
  assert.equal(b.done.length, 1);
});
