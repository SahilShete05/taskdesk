import { getEventListeners } from 'node:events';
// kit.ts, the multiplayer connector routes and the person's session connectors, against a fake sudo, a fake run-as
// wrapper and a fake taskdesk (no root, no systemd, no real kit): argv, key values on stdin only, JSON parsing,
// timeouts, the gateway sign-in round trip and that one person never reaches the other's kit.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { Ctx } from './ctx.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-kit-'));
const log = path.join(dir, 'log');
const data = path.join(dir, 'data');
const alice = { id: 'alice', linuxUser: 'td-alice' };

// The fake kit keeps one state file per Linux user, so two people stay apart like on the server.
const FAKE_KIT = `
const fs = require('node:fs');
const [user, ...args] = process.argv.slice(2);
const file = process.env.KIT_DIR + '/' + user + '.json';
const st = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { connectors: { notion: { kind: 'login', state: 'registered' }, slack: { kind: 'local', state: 'registered' } }, secrets: ['TASKDESK_KIT_GATEWAY_TOKEN'], logins: {} };
const save = () => fs.writeFileSync(file, JSON.stringify(st));
const pos = args.filter((a, i) => !a.startsWith('--') && !['--name', '--redirect', '--finish', '--service', '--client-id'].includes(args[i - 1]));
const opt = (f) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
const [cmd, sub, name] = pos;
const out = (o) => process.stdout.write(JSON.stringify(o));
if (cmd === 'list') out({ connectors: Object.entries(st.connectors).map(([n, c]) => ({ name: n, type: 'http', kind: c.kind, state: c.state, waitsFor: c.waitsFor ?? [], describe: n + ' thing' })) });
else if (cmd === 'gateway' && sub === 'status') out({ person: user.slice(3), port: 7391, connectors: Object.entries(st.connectors).map(([n, c]) => ({ name: n, kind: c.kind, ...(c.kind === 'login' ? { signedIn: !!st.logins[n], renews: true } : {}), ...(c.level ? { level: c.level } : {}), ...(c.clear !== undefined ? { clear: c.clear } : {}), ...(c.sealed !== undefined ? { sealed: c.sealed } : {}) })) });
else if (cmd === 'gateway' && sub === 'login' && args.includes('--start')) { st.lastClientId = opt('--client-id') ?? null; save(); out({ connector: name, url: 'https://auth.example.com/authorize?redirect_uri=' + encodeURIComponent(opt('--redirect')) + (opt('--redirect').startsWith('http://127.0.0.1:') || opt('--redirect').startsWith('https://signin.example.com:8444/') ? '&state=s1' : ''), state: 's1', expiresAt: '2030-01-01T00:00:00Z' }); }
else if (cmd === 'gateway' && sub === 'login' && opt('--finish')) {
  const u = new URL(opt('--finish'));
  if (u.searchParams.get('state') !== 's1') { out({ ok: false, connector: name, error: 'Unknown or expired sign-in.' }); process.exit(1); }
  st.logins[name] = true; st.finished = opt('--finish'); save(); out({ connector: name, ok: true });
}
else if (cmd === 'secret' && sub === 'list') out({ backend: 'file', names: st.secrets, items: [...st.secrets.map((n) => ({ service: 'taskdesk', name: n })), ...Object.keys(st.other ?? {}).map((k) => ({ service: k.split('/')[0], name: k.split('/')[1], updatedAt: '2026-01-01T00:00:00.000Z', ...(st.checked?.[k] ? { check: st.checked[k] } : {}) }))] });
else if (cmd === 'secret' && sub === 'set' && opt('--service')) { st.other = { ...st.other, [opt('--service') + '/' + name]: fs.readFileSync(0, 'utf8') }; save(); console.log('Stored.'); }
else if (cmd === 'secret' && sub === 'check') { const k = (opt('--service') ?? 'taskdesk') + '/' + name; const c = { ok: (st.other?.[k] ?? '').startsWith('good'), at: '2026-01-02T00:00:00.000Z', detail: 'Example said so' }; st.checked = { ...st.checked, [k]: c }; save(); out({ service: opt('--service'), name, ...c }); }
else if (cmd === 'gateway' && sub === 'check') { out({ name, ok: false, error: name + ': the login could not be renewed (token endpoint 400 invalid_grant)' }); process.exit(1); }
else if (cmd === 'secret' && sub === 'set') { const v = fs.readFileSync(0, 'utf8'); st.secrets.push(name); st.values = { ...st.values, [name]: v }; save(); console.log('Stored ' + name + '.'); }
else if (cmd === 'secret' && sub === 'rm') { st.secrets = st.secrets.filter((s) => s !== name); save(); console.log('Deleted ' + name); }
else if (cmd === 'apply') { for (const c of Object.values(st.connectors)) if (c.state === 'waiting') c.state = 'registered'; save(); }
else if (cmd === 'search') console.log(['linear                             tested    key    Linear · Issues and projects', 'notion                             anthropic login  Notion', '… 3 more'].join('\\n'));
else if (cmd === 'add') { if (sub === 'nope') { console.error('Error: No connector "nope" (or more than one).'); process.exit(1); } st.connectors[opt('--name') ?? sub] = { kind: 'key', state: 'waiting', waitsFor: ['LINEAR_API_KEY'] }; save(); console.log('+ ' + sub); }
else if (cmd === 'remove') { delete st.connectors[sub]; save(); console.log('- ' + sub); }
else if (cmd === 'hang') setTimeout(() => {}, 60000);
else if (cmd === 'garbage') console.log('not json');
else { console.error('taskdesk: unknown command'); process.exit(1); }
`;

let server: http.Server;
let base = '';
let mcp: typeof import('./mcp.ts');
let kit: typeof import('./kit.ts');

before(async () => {
  fs.mkdirSync(log);
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(dir, 'kit.cjs'), FAKE_KIT);
  fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });
  // The wrapper: records argv (what every user could see in ps) and runs the fake kit as that "user".
  fs.writeFileSync(
    path.join(dir, 'taskdesk-as'),
    `#!/bin/bash
cmd=$1; shift
if [ "$cmd" = stop ]; then echo "$*" >> '${log}/stop'; pkill -f "fake-unit=$1" ; exit 0; fi
user=$1 mode=$2 unit=$3; shift 3
[ "$mode" = kit ] || exit 2
echo "$user $unit $*" >> '${log}/argv'
while [ $# -gt 0 ] && [ "$1" != -- ]; do shift 2; done
shift
KIT_DIR='${dir}' exec '${process.execPath}' '${dir}/kit.cjs' "$user" "$@" "fake-unit=$unit"
`,
    { mode: 0o755 },
  );
  process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
  process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
  process.env.TASKDESK_DATA = data;
  process.env.TASKDESK_MODE = 'server';
  process.env.TASKDESK_PUBLIC_HOSTS = 'td.example.com';
  const person = (id: string, port: number) => ({
    id,
    name: id,
    logins: [`${id}@example.com`],
    linuxUser: `td-${id}`,
    admin: id === 'alice',
    git: { name: id, email: `${id}@example.com` },
    gateway: { port },
    accountOrder: [],
    allowAgentWake: 'no',
  });
  fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('alice', 7391), person('bob', 7392)] }));
  kit = await import('./kit.ts');
  mcp = await import('./mcp.ts');
  const { Router } = await import('./routes/router.ts');
  const connectors = await import('./routes/connectors.ts');
  const loginsRoutes = await import('./routes/logins.ts');
  const router = new Router();
  connectors.register(router);
  loginsRoutes.register(router);
  // Identity as T2.1 resolves it; here from a test header.
  server = http.createServer((req, res) => {
    const who = req.headers['x-test-person'] as string | undefined;
    const ctx: Ctx = who ? { person: who, actor: { kind: 'person', person: who } } : { person: null, actor: { kind: 'system' } };
    void router.handle(ctx, req, res, new URL(req.url ?? '/', 'http://localhost'));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => {
  server?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const argvLog = () => (fs.existsSync(path.join(log, 'argv')) ? fs.readFileSync(path.join(log, 'argv'), 'utf8') : '');
const stopLog = () => (fs.existsSync(path.join(log, 'stop')) ? fs.readFileSync(path.join(log, 'stop'), 'utf8') : '');
const state = (user: string) => JSON.parse(fs.readFileSync(path.join(dir, `${user}.json`), 'utf8'));
async function call(person: string | null, method: string, p: string, body?: unknown, host = 'td.example.com') {
  // http.request, not fetch: fetch does not let a caller set Host.
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const r = await new Promise<{ status: number; text: string; location: string | null }>((resolve, reject) => {
    const req = http.request(
      `${base}${p}`,
      { method, headers: { host, 'content-type': 'application/json', ...(person ? { 'x-test-person': person } : {}) } },
      (res) => {
        let text = '';
        res.on('data', (d) => (text += d));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text, location: (res.headers.location as string | undefined) ?? null }));
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
  let j: unknown = null;
  try {
    j = JSON.parse(r.text);
  } catch {
    // not JSON
  }
  return { ...r, json: j as Record<string, unknown> };
}

test('kitJson runs taskdesk as the person with --json in their home and parses it', async () => {
  const j = (await kit.kitJson(alice, ['list'])) as { connectors: { name: string }[] };
  assert.deepEqual(j.connectors.map((c) => c.name), ['notion', 'slack']);
  assert.match(argvLog(), /^td-alice td-kit-alice-[0-9a-f]{8} --cwd \/home\/td-alice -- list --json$/m);
});

test('kitJson: no JSON, a JSON error and a timeout are errors with the kit message', async () => {
  await assert.rejects(kit.kitJson(alice, ['garbage']), /did not print JSON/);
  await assert.rejects(kit.kitText(alice, ['add', 'nope']), /No connector "nope"/);
  const t0 = Date.now();
  await assert.rejects(kit.kitText(alice, ['hang'], { timeoutMs: 300 }), /took too long/);
  assert.ok(Date.now() - t0 < 5000);
  // The wrapper's `echo … >> stop` creates the file before it writes the line: wait for the line, not the file.
  for (let i = 0; i < 100 && !/td-kit-alice-/.test(stopLog()); i++) await new Promise((r) => setTimeout(r, 30));
  assert.match(stopLog(), /td-kit-alice-/);
});

test('setKey: the value goes on stdin, never into argv; the gateway key is off limits', async () => {
  const value = 'lin_api_SUPERSECRET_123';
  await kit.setKey(alice, 'LINEAR_API_KEY', value);
  assert.equal(state('td-alice').values.LINEAR_API_KEY, value);
  assert.doesNotMatch(argvLog(), /SUPERSECRET/);
  assert.match(argvLog(), /-- secret set LINEAR_API_KEY --stdin$/m);
  assert.match(argvLog(), /-- apply$/m);
  await assert.rejects(kit.setKey(alice, 'TASKDESK_KIT_GATEWAY_TOKEN', 'x'), /gateway key/);
  await assert.rejects(kit.deleteKey(alice, 'TASKDESK_KIT_GATEWAY_TOKEN'), /gateway key/);
  await assert.rejects(kit.setKey(alice, 'bad name', 'x'), /upper-case/);
  await assert.rejects(kit.setKey(alice, 'EMPTY', '  '), /empty/);
});

test('search parses the kit lines and never passes a flag', async () => {
  const hits = await kit.searchConnectors(alice, 'linear --all -x');
  assert.deepEqual(hits[0], { id: 'linear', trust: 'tested', how: 'key', title: 'Linear', description: 'Issues and projects' });
  assert.equal(hits[1].how, 'login');
  assert.equal(hits.length, 2);
  assert.match(argvLog(), /-- search linear$/m);
  assert.deepEqual(await kit.searchConnectors(alice, '--all'), []);
});

test('add accepts ids and https addresses only', () => {
  assert.equal(kit.addInput('linear'), 'linear');
  assert.equal(kit.addInput('io.github.vendor/server'), 'io.github.vendor/server');
  assert.equal(kit.addInput('https://mcp.example.com/mcp'), 'https://mcp.example.com/mcp');
  for (const bad of ['--name', 'http://mcp.example.com', 'https://u:p@example.com/mcp', 'a b', '']) assert.equal(kit.addInput(bad), null, bad);
});

test('routes: list, add, keys, remove for the signed-in person only', async () => {
  assert.equal((await call(null, 'GET', '/api/connectors/list')).status, 403);
  const list = await call('bob', 'GET', '/api/connectors/list');
  assert.equal(list.status, 200);
  assert.deepEqual(
    (list.json.connectors as { name: string; signedIn?: boolean }[]).map((c) => [c.name, c.signedIn]),
    [
      ['notion', false],
      ['slack', undefined],
    ],
  );
  const added = await call('bob', 'POST', '/api/connectors/add', { input: 'linear' });
  assert.equal(added.status, 200);
  assert.deepEqual((added.json.connectors as { name: string; state: string }[]).find((c) => c.name === 'linear')?.state, 'waiting');
  assert.equal((await call('bob', 'POST', '/api/connectors/add', { input: '--evil' })).status, 400);
  assert.equal((await call('bob', 'POST', '/api/connectors/add', { input: 'nope' })).status, 502);
  const key = await call('bob', 'POST', '/api/connectors/keys', { name: 'LINEAR_API_KEY', value: 'bob-secret' });
  assert.equal(key.status, 200);
  assert.ok((key.json.names as string[]).includes('LINEAR_API_KEY'));
  assert.doesNotMatch(key.text, /bob-secret/);
  assert.equal(state('td-bob').connectors.linear.state, 'registered');
  assert.equal(state('td-bob').values.LINEAR_API_KEY, 'bob-secret');
  const del = await call('bob', 'DELETE', '/api/connectors/keys/LINEAR_API_KEY');
  assert.ok(!(del.json.names as string[]).includes('LINEAR_API_KEY'));
  const removed = await call('bob', 'POST', '/api/connectors/remove', { name: 'linear' });
  assert.ok(!(removed.json.connectors as { name: string }[]).some((c) => c.name === 'linear'));
  assert.ok(!argvLog().split('\n').some((l) => l.startsWith('td-alice') && /linear --name|add linear|bob/.test(l)));
});

test('gateway sign-in: start returns the link, the callback finishes it for its own person only', async () => {
  const start = await call('alice', 'POST', '/api/connectors/login', { name: 'notion' });
  assert.equal(start.status, 200);
  assert.match(String(start.json.url), /^https:\/\/auth\.example\.com\/authorize\?redirect_uri=https%3A%2F%2Ftd\.example\.com%2Foauth%2Fcb%2Falice%2Fnotion$/);
  assert.doesNotMatch(argvLog().split('\n').filter(l => l.includes('gateway login notion --start')).at(-1) ?? '', /--client-id/);
  // Bob cannot finish Alice's sign-in, nor can a request without a person or on an unknown host.
  assert.equal((await call('bob', 'GET', '/oauth/cb/alice/notion?code=c&state=s1')).status, 403);
  assert.equal((await call(null, 'GET', '/oauth/cb/alice/notion?code=c&state=s1')).status, 403);
  assert.equal((await call('alice', 'GET', '/oauth/cb/alice/notion?code=c&state=s1', undefined, 'evil.example.com')).status, 403);
  const bad = await call('alice', 'GET', '/oauth/cb/alice/notion?code=c&state=other');
  assert.equal(bad.status, 302);
  assert.match(String(bad.location), /^\/\?connectorLogin=notion&error=Unknown/);
  const ok = await call('alice', 'GET', '/oauth/cb/alice/notion?code=c&state=s1');
  assert.equal(ok.status, 302);
  assert.equal(ok.location, '/?connectorLogin=notion&ok=1');
  assert.equal(state('td-alice').finished, 'https://td.example.com/oauth/cb/alice/notion?code=c&state=s1');
  const list = await call('alice', 'GET', '/api/connectors/list');
  assert.equal((list.json.connectors as { name: string; signedIn?: boolean }[]).find((c) => c.name === 'notion')?.signedIn, true);
});

test('logins: the page, a key of another service on stdin, checks, and a sign-in that returns to the iPhone app', async () => {
  assert.equal((await call(null, 'GET', '/api/logins')).status, 403);
  const page = await call('bob', 'GET', '/api/logins');
  assert.equal(page.status, 200);
  assert.equal(page.json.available, true);
  assert.deepEqual((page.json.connectors as { name: string; state: string }[]).map((c) => [c.name, c.state]), [
    ['notion', 'needs-login'],
    ['slack', 'ok'],
  ]);
  const value = 'bad-SECRET-VALUE-42';
  const set = await call('bob', 'POST', '/api/logins/secret', { service: 'example-cdn', name: 'deploy', value });
  assert.equal(set.status, 200);
  assert.doesNotMatch(set.text, /SECRET-VALUE/);
  assert.doesNotMatch(argvLog(), /SECRET-VALUE/);
  assert.match(argvLog(), /-- secret set deploy --service example-cdn --stdin$/m);
  assert.equal(state('td-bob').other['example-cdn/deploy'], value);
  assert.equal((set.json.result as { ok: boolean }).ok, false, 'checked right after it was stored');
  const broken = set.json.broken as { id: string }[];
  assert.ok(broken.some((b) => b.id === 'secret:example-cdn/deploy'));
  assert.equal((await call('bob', 'POST', '/api/logins/secret', { service: '../x', name: 'deploy', value: 'v' })).status, 400);
  assert.equal((await call('bob', 'POST', '/api/logins/secret', { service: 'example-cdn', name: 'deploy', value: ' ' })).status, 400);
  await call('bob', 'POST', '/api/logins/secret', { service: 'example-cdn', name: 'deploy', value: 'good-one' });
  const checked = await call('bob', 'POST', '/api/logins/check', { service: 'example-cdn', name: 'deploy' });
  assert.equal((checked.json.result as { ok: boolean }).ok, true);
  assert.ok(!(checked.json.broken as { id: string }[]).some((b) => b.id === 'secret:example-cdn/deploy'));
  const conn = await call('bob', 'POST', '/api/logins/check', { connector: 'notion' });
  assert.equal(conn.status, 200);
  assert.match(String((conn.json.result as { error: string }).error), /invalid_grant/);
  assert.deepEqual((await call('bob', 'GET', '/api/logins/summary')).json.broken, 1);
  // From the iPhone app: the same link, and the callback goes back into the app.
  const start = await call('alice', 'POST', '/api/logins/login', { name: 'notion', app: true });
  assert.equal(start.status, 200);
  assert.equal(start.json.callbackScheme, 'taskdesk');
  assert.match(String(start.json.url), /redirect_uri=https%3A%2F%2Ftd\.example\.com%2Foauth%2Fcb%2Falice%2Fnotion$/);
  const back = await call('alice', 'GET', '/oauth/cb/alice/notion?code=c&state=s1');
  assert.equal(back.location, 'taskdesk://logins?connectorLogin=notion&ok=1');
  const again = await call('alice', 'GET', '/oauth/cb/alice/notion?code=c&state=s1');
  assert.equal(again.location, '/?connectorLogin=notion&ok=1', 'the app return is used once');
});

test('a desktop app on the Taskdesk network signs in through its own loopback listener', async () => {
  // A mesh-only server (the install script's default): no name a browser can come back to.
  const hosts = process.env.TASKDESK_PUBLIC_HOSTS;
  process.env.TASKDESK_PUBLIC_HOSTS = '';
  try {
    const none = await call('alice', 'POST', '/api/logins/login', { name: 'notion' });
    assert.equal(none.status, 400);
    assert.match(String(none.json.error), /sign in from the desktop app/i);
    // Only http://127.0.0.1:<port>/oauth/cb, never Taskdesk's own ports or another host.
    for (const redirect of ['https://evil.example.com/oauth/cb', 'http://127.0.0.1:5270/oauth/cb', 'http://localhost:43210/oauth/cb', 'http://127.0.0.1:43210/x'])
      assert.equal((await call('alice', 'POST', '/api/logins/login', { name: 'notion', redirect })).status, 400, redirect);
    const redirect = 'http://127.0.0.1:43210/oauth/cb';
    const start = await call('alice', 'POST', '/api/logins/login', { name: 'notion', redirect });
    assert.equal(start.status, 200);
    assert.match(String(start.json.url), /redirect_uri=http%3A%2F%2F127\.0\.0\.1%3A43210%2Foauth%2Fcb&state=s1$/);
    assert.equal(start.json.loopback, true, 'the app waits for the answer only when it is told so');
    const cb = `${redirect}?code=c&state=s1`;
    // Nobody else finishes it, nor an address that is not the listener's.
    assert.equal((await call(null, 'POST', '/api/logins/finish', { name: 'notion', url: cb })).status, 403);
    assert.equal((await call('alice', 'POST', '/api/logins/finish', { name: 'notion', url: 'https://evil.example.com/oauth/cb?code=c&state=s1' })).status, 403);
    assert.equal((await call('bob', 'POST', '/api/logins/finish', { name: 'notion', url: cb })).status, 403);
    // Bob's try used the state up (single use): start again, then Alice finishes it.
    assert.equal((await call('alice', 'POST', '/api/connectors/login', { name: 'notion', redirect })).status, 200);
    const ok = await call('alice', 'POST', '/api/logins/finish', { name: 'notion', url: cb });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.ok, true);
    assert.equal(state('td-alice').finished, cb);
    assert.equal((await call('alice', 'POST', '/api/logins/finish', { name: 'notion', url: cb })).status, 403, 'single use');
  } finally {
    process.env.TASKDESK_PUBLIC_HOSTS = hosts;
  }
});

test('a server with a public name keeps it for the sign-in, also when the desktop app offers its listener', async () => {
  // An OAuth app of the person's own is registered with the public address, and the kit keeps its client per redirect:
  // a loopback address would break both. The page then closes its listener (no loopback in the answer).
  for (const path of ['/api/logins/login', '/api/connectors/login']) {
    const r = await call('alice', 'POST', path, { name: 'notion', redirect: 'http://127.0.0.1:43210/oauth/cb' });
    assert.equal(r.status, 200, path);
    assert.match(String(r.json.url), /redirect_uri=https%3A%2F%2Ftd\.example\.com%2Foauth%2Fcb%2Falice%2Fnotion$/, path);
    assert.equal(r.json.loopback, undefined, path);
  }
  // A loopback address is not a public sign-in's callback either.
  assert.equal((await call('alice', 'POST', '/api/logins/finish', { name: 'notion', url: 'https://td.example.com/oauth/cb/alice/notion?code=c&state=s1' })).status, 403);
});

test('both /api/connectors/login and /api/logins/login pass the hosted CIMD client ID on the own sign-in address', async () => {
  const S = await import('./signinreturn.ts');
  const fake = { tick: async () => {}, stop: async () => {}, port: () => 8444, problem: () => null };
  S.setSigninReturn({ cfg: { host: 'signin.example.com', port: 8444, addr: '127.0.0.1', cert: 'x' }, l: fake });
  try {
    for (const routePath of ['/api/connectors/login', '/api/logins/login']) {
      const r = await call('alice', 'POST', routePath, { name: 'notion' });
      assert.equal(r.status, 200, routePath);
      assert.match(String(r.json.url), /^https:\/\/signin\.example\.com:8444\/oauth\/start\//, routePath);
      assert.equal(state('td-alice').lastClientId, 'https://signin.example.com:8444/oauth/client-metadata/alice/notion.json', routePath);
    }
  } finally {
    S.setSigninReturn(null);
  }
});

test('folder rules are per person; a session gets its own gateway only under a limit', async () => {
  const saved = await call('alice', 'POST', '/api/connectors', { rules: [{ folder: '~/Source/site', servers: ['notion', 'missing'] }], default: null });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json.servers, [
    { name: 'notion', local: false },
    { name: 'slack', local: true },
  ]);
  assert.deepEqual((await call('bob', 'GET', '/api/connectors')).json.rules, []);
  const { getPerson } = await import('./people.ts');
  const a = getPerson('alice')!;
  const free = await mcp.personSessionMcp(a, '/home/td-alice/Source/other');
  assert.deepEqual(free, { pick: { rule: null, servers: null }, servers: {}, strict: false });
  const limited = await mcp.personSessionMcp(a, '/home/td-alice/Source/site/web');
  assert.equal(limited.strict, true);
  assert.equal(limited.pick.rule, '~/Source/site');
  assert.deepEqual(limited.servers, {
    notion: { type: 'http', url: 'http://127.0.0.1:7391/u/alice/mcp/notion', headersHelper: '/home/td-alice/.local/bin/taskdesk headers notion --gateway' },
  });
  // The service's own connectors never reach a session in multiplayer.
  assert.deepEqual(mcp.pickServers('/home/td-alice/Source/site'), { rule: null, servers: {} });
  assert.deepEqual(mcp.allServers('/home/td-alice'), {});
  assert.deepEqual(mcp.userServers(), []);
});

test('waitsForOf: a key the gateway names but the store lacks is what the connector waits for', async () => {
  const { waitsForOf } = await import('./kit.ts');
  const have = new Set(['GITHUB_TOKEN']);
  assert.deepEqual(waitsForOf([], { keys: ['MONDAY_COM_TOKEN'] }, have), ['MONDAY_COM_TOKEN']);
  assert.deepEqual(waitsForOf([], { keys: ['GITHUB_TOKEN'] }, have), []);
  assert.deepEqual(waitsForOf(['MONDAY_COM_TOKEN'], { keys: ['MONDAY_COM_TOKEN'] }, have), ['MONDAY_COM_TOKEN']);
  assert.deepEqual(waitsForOf([], { keys: ['X_KEY'], protected: 'google' }, have), []);
  assert.deepEqual(waitsForOf([], { keys: ['X_KEY'] }, null), []);
  assert.deepEqual(waitsForOf([], undefined, have), []);
});

test('a cancelled kit request never starts the wrapper', async () => {
  const before = argvLog();
  await assert.rejects(kit.kitJson(alice, ['list'], { signal: AbortSignal.abort() }), /cancelled/);
  assert.equal(argvLog(), before);
});

test('completed kit calls release their abort listeners on success and failure', async () => {
  const { signal } = new AbortController();
  await kit.kitJson(alice, ['list'], { signal });
  assert.equal(getEventListeners(signal, 'abort').length, 0);
  await assert.rejects(kit.kitJson(alice, ['garbage'], { signal }), /did not print JSON/);
  assert.equal(getEventListeners(signal, 'abort').length, 0);
});

test('gatewayStatus preserves sealed and clear flags for connseal', async () => {
  const file = path.join(dir, 'td-alice.json');
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  st.connectors['google-clear'] = { kind: 'local', state: 'registered', level: 'approval', clear: true, sealed: false };
  st.connectors['google-sealed'] = { kind: 'local', state: 'registered', level: 'approval', clear: false, sealed: true };
  fs.writeFileSync(file, JSON.stringify(st));
  try {
    const status = await kit.gatewayStatus(alice);
    const clearRow = status.connectors.find((c) => c.name === 'google-clear');
    const sealedRow = status.connectors.find((c) => c.name === 'google-sealed');
    assert.equal(clearRow?.level, 'approval');
    assert.equal(clearRow?.clear, true);
    assert.equal(clearRow?.sealed, undefined);
    assert.equal(sealedRow?.level, 'approval');
    assert.equal(sealedRow?.sealed, true);
    assert.equal(sealedRow?.clear, undefined);
  } finally {
    delete st.connectors['google-clear'];
    delete st.connectors['google-sealed'];
    fs.writeFileSync(file, JSON.stringify(st));
  }
});

test("the phones' Connect a service says how each service connects and what to add (as the web's Connect)", async () => {
  const { catalogFor } = await import('./routes/logins.ts');
  const list = catalogFor(['notion']);
  const notion = list.find((e) => e.id === 'notion');
  assert.deepEqual({ how: notion?.how, add: notion?.add, connected: notion?.connected }, { how: 'login', add: 'com.notion/mcp', connected: 'notion' });
  const slack = list.find((e) => e.id === 'slack');
  assert.equal(slack?.how, 'key');
  assert.equal(slack?.connected, null);
});

test('gateway sign-in on the own address: the kit gets the client metadata document as --client-id', async () => {
  const S = await import('./signinreturn.ts');
  const fake = { tick: async () => {}, stop: async () => {}, port: () => 8444, problem: () => null };
  S.setSigninReturn({ cfg: { host: 'signin.example.com', port: 8444, addr: '127.0.0.1', cert: 'x' }, l: fake });
  try {
    const r = await call('alice', 'POST', '/api/connectors/login', { name: 'notion' });
    assert.equal(r.status, 200);
    // On the own address the browser gets the bound start link, not the provider's address.
    assert.match(String(r.json.url), /^https:\/\/signin\.example\.com:8444\/oauth\/start\/[A-Za-z0-9_-]+$/);
    assert.match(
      argvLog(),
      /-- gateway login notion --start --redirect https:\/\/signin\.example\.com:8444\/oauth\/cb\/alice\/notion --client-id https:\/\/signin\.example\.com:8444\/oauth\/client-metadata\/alice\/notion\.json --json/,
    );
  } finally {
    S.setSigninReturn(null);
  }
});
