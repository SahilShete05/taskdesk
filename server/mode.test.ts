// Server mode (TASKDESK_MODE=server) and the Mac default. Each case runs in its own node process, because the mode
// is read once when the modules load.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serviceNodeDir } from './env.ts';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Runs `code` (an ES module body that prints JSON) with this env, in a fresh process (started through `wrap`, if given). */
function inMode(env: Record<string, string>, code: string, wrap: string[] = []): unknown {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mode-'));
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(TASKDESK_|CLAUDE_CODE_OAUTH_TOKEN)/.test(k)));
  const argv = [process.execPath, '--no-warnings', '--input-type=module', '-e', code];
  const [file, ...args] = [...wrap, ...argv];
  const r = spawnSync(file, args, {
    cwd: here,
    // No usage calls to Anthropic with the fake tokens of these tests.
    env: { ...clean, TASKDESK_DATA: data, TASKDESK_ACCOUNT_USAGE: 'off', ...env } as NodeJS.ProcessEnv,
    encoding: 'utf8',
  });
  fs.rmSync(data, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

const probe = `
const m = await import('./mode.ts');
const e = await import('./env.ts');
const a = await import('./accounts.ts');
const p = await import('./providers.ts');
const env = e.cleanEnv();
console.log(JSON.stringify({
  mode: m.MODE, hub: m.hubName(), hosts: m.publicHosts(), caps: m.caps,
  leaked: Object.keys(env).filter((k) => k.startsWith('TASKDESK_SECRET_') || k.startsWith('TASKDESK_ACCOUNT_') || k === 'CLAUDE_CODE_OAUTH_TOKEN'),
  path: env.PATH.split(':').slice(0, 4),
  login: a.claudeLoginEnv(),
  // Only in server mode: on a Mac these would read the real Keychain and taskdesk accounts.
  ...(m.isServer()
    ? { accounts: await a.listAccounts(), cli: a.cliLogin(), sw: await a.switchAccount('x@example.com', false), key: p.readKey('OPENROUTER_API_KEY'), keyCmd: p.keyCommand('OPENROUTER_API_KEY') }
    : {}),
}));
`;

test('the Mac is the default and ignores the server variables', () => {
  const r = inMode({ TASKDESK_PUBLIC_HOSTS: 'td.example.ts.net' }, probe) as Record<string, unknown>;
  assert.equal(r.mode, 'mac');
  assert.equal(r.hub, 'This computer');
  assert.deepEqual(r.hosts, []);
  assert.deepEqual(r.caps, { keychain: true, electron: true, awake: true, dictation: true, chromeLocal: true });
  assert.deepEqual(r.login, {});
  assert.equal((r.path as string[])[1], '/opt/homebrew/bin');
});

test('server mode: one token from the environment, no Keychain, no secrets in the session env', () => {
  const r = inMode(
    {
      TASKDESK_MODE: 'server',
      TASKDESK_PUBLIC_HOSTS: 'td.example.ts.net, https://Other.Example:443/, bad host!',
      CLAUDE_CODE_OAUTH_TOKEN: 'sk-test-token',
      TASKDESK_SECRET_OPENROUTER_API_KEY: 'or-test-key',
    },
    probe,
  ) as Record<string, any>;
  assert.equal(r.mode, 'server');
  assert.equal(r.hub, os.hostname());
  assert.deepEqual(r.hosts, ['td.example.ts.net', 'other.example']);
  assert.deepEqual(r.caps, { keychain: false, electron: false, awake: false, dictation: true, chromeLocal: false });
  assert.deepEqual(r.leaked, []);
  // The Node that runs the service comes right after ~/.local/bin unless it is a system one (#3429).
  assert.equal(r.path[1], serviceNodeDir()[0] ?? '/usr/local/bin');
  assert.deepEqual(r.login, { CLAUDE_CODE_OAUTH_TOKEN: 'sk-test-token' });
  assert.equal(r.accounts.length, 1);
  assert.equal(r.accounts[0].email, 'server token');
  assert.equal(r.accounts[0].active, true);
  assert.equal(r.accounts[0].expired, false);
  assert.equal(r.cli.email, 'server token');
  assert.equal(r.sw.ok, false);
  assert.match(r.sw.message, /not available in server mode/i);
  assert.equal(r.key, 'or-test-key');
  // A key is stored in the vaults now (Settings › Passwords and keys › Keys or the kit); the env file's copy is read until the move.
  assert.match(r.keyCmd, /secret set OPENROUTER_API_KEY/);
});

test("server mode: Taskdesk's `#!/usr/bin/env node` launchers run on the service's own Node (#3429)", { skip: serviceNodeDir().length === 0 && 'the service runs a system Node: the PATH is unchanged' }, () => {
  // codexas.ts and codexlocal.ts start through `env node`. With /usr/bin ahead of the service's Node, a /usr/bin/node
  // that is older or has no TypeScript support ran them, and every Codex turn failed with ERR_UNKNOWN_FILE_EXTENSION.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mode-home-'));
  try {
    const probeNode = `
const { spawnSync } = await import('node:child_process');
const e = await import('./env.ts');
const r = spawnSync('/usr/bin/env', ['node', '-p', 'process.execPath'], { env: e.cleanEnv(), encoding: 'utf8' });
console.log(JSON.stringify(r.stdout.trim()));
`;
    assert.equal(inMode({ TASKDESK_MODE: 'server', HOME: home }, probeNode), process.execPath);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('server mode without a token shows the account as expired', () => {
  const r = inMode({ TASKDESK_MODE: 'server' }, probe) as Record<string, any>;
  assert.deepEqual(r.login, {});
  assert.equal(r.accounts[0].expired, true);
  assert.equal(r.cli, null);
});

test('server mode: local speech to text on by default, off with TASKDESK_DICTATION=0', () => {
  const probeDictation = `const m = await import('./mode.ts'); console.log(JSON.stringify(m.caps.dictation));`;
  assert.equal(inMode({ TASKDESK_MODE: 'server' }, probeDictation), true);
  assert.equal(inMode({ TASKDESK_MODE: 'server', TASKDESK_DICTATION: '1' }, probeDictation), true);
  assert.equal(inMode({ TASKDESK_MODE: 'server', TASKDESK_DICTATION: '0' }, probeDictation), false);
});

const multi = `
const fs = await import('node:fs');
const path = await import('node:path');
const a = await import('./accounts.ts');
const e = await import('./env.ts');
const out = {};
out.leaked = Object.keys(e.cleanEnv()).filter((k) => k.startsWith('TASKDESK_ACCOUNT_') || k === 'CLAUDE_CODE_OAUTH_TOKEN');
out.kit = a.hasKit();
out.first = a.claudeLogin();
out.list1 = (await a.listAccounts()).map((x) => [x.email, x.org, x.plan, x.active, x.limitedUntil]);
// A session on the first account reports that its 5-hour window is used up.
const reset = Date.now() + 3 * 3600_000;
a.noteRateLimit({ status: 'rejected', rateLimitType: 'five_hour', resetsAt: Math.floor(reset / 1000) }, out.first.account);
out.second = a.claudeLogin();
out.cli = a.cliLogin();
out.list2 = (await a.listAccounts()).map((x) => [x.email, x.active, x.limitedUntil !== null, x.usage?.fiveHour?.pct ?? null]);
// A late limit of a session that started on the first account does not move the active one again.
a.noteRateLimit({ status: 'rejected', rateLimitType: 'five_hour' }, out.first.account);
out.third = a.claudeLogin().account;
out.ready = a.serverAccountReady();
out.sw = await a.switchAccount('walt', true);
out.afterSwitch = a.claudeLogin().account;
out.bad = await a.switchAccount('nobody', false);
out.rejected = a.serverTokenRejected('walt');
out.afterReject = a.claudeLogin().account;
const stateText = fs.readFileSync(path.join(process.env.TASKDESK_DATA, 'server-accounts.json'), 'utf8');
out.stateHasToken = /t-(im|alice|walt)/.test(stateText);
out.state = JSON.parse(stateText);
console.log(JSON.stringify(out));
`;

test('server mode: several accounts, auto-switch at a usage limit, manual switch, no tokens on disk', () => {
  const r = inMode(
    {
      TASKDESK_MODE: 'server',
      TASKDESK_ACCOUNT_ACME_TOKEN: 't-im',
      TASKDESK_ACCOUNT_ACME_EMAIL: 'claude@example.com',
      TASKDESK_ACCOUNT_ACME_PLAN: 'Team',
      TASKDESK_ACCOUNT_ALICE_TOKEN: 't-alice',
      TASKDESK_ACCOUNT_WALT_TOKEN: 't-walt',
      CLAUDE_CODE_OAUTH_TOKEN: 't-old',
    },
    multi,
  ) as Record<string, any>;
  assert.deepEqual(r.leaked, []);
  assert.equal(r.kit, true);
  assert.deepEqual(r.first, { env: { CLAUDE_CODE_OAUTH_TOKEN: 't-im' }, account: 'claude@example.com' });
  assert.deepEqual(r.list1, [
    ['claude@example.com', 'acme', 'Team', true, null],
    ['alice', 'alice', '', false, null],
    ['walt', 'walt', '', false, null],
  ]);
  assert.deepEqual(r.second, { env: { CLAUDE_CODE_OAUTH_TOKEN: 't-alice' }, account: 'alice' });
  assert.equal(r.cli.email, 'alice');
  assert.deepEqual(r.list2, [
    ['claude@example.com', false, true, 100],
    ['alice', true, false, null],
    ['walt', false, false, null],
  ]);
  assert.equal(r.third, 'alice');
  assert.equal(r.ready, true);
  assert.equal(r.sw.ok, true);
  assert.equal(r.afterSwitch, 'walt');
  assert.equal(r.bad.ok, false);
  assert.deepEqual(r.rejected, { email: 'alice' });
  assert.equal(r.afterReject, 'alice');
  assert.equal(r.stateHasToken, false);
  assert.equal(r.state.active, 'alice');
  assert.ok(r.state.limited['claude@example.com'] > Date.now());
});

test('server mode: a rejected token stays rejected over a restart until the env has a new one', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-rejected-'));
  // One run of the service with this token for WORK; `code` runs before the look at the accounts.
  const start = (token: string, code = '') =>
    inMode(
      { TASKDESK_MODE: 'server', TASKDESK_DATA: data, TASKDESK_ACCOUNT_USAGE: 'off', TASKDESK_ACCOUNTS: 'work,home', TASKDESK_ACCOUNT_WORK_TOKEN: token, TASKDESK_ACCOUNT_HOME_TOKEN: 't-home' },
      `const a = await import('./accounts.ts');
       ${code}
       console.log(JSON.stringify({ uses: a.claudeLogin().account, expired: (await a.listAccounts()).filter((x) => x.expired).map((x) => x.email) }));`,
    );
  try {
    assert.deepEqual(start('t-old', `a.serverTokenRejected('work');`), { uses: 'home', expired: ['work'] });
    assert.deepEqual(start('t-old'), { uses: 'home', expired: ['work'] }, 'the same token: still rejected');
    assert.deepEqual(start('t-new', `await a.switchAccount('work', false);`), { uses: 'work', expired: [] }, 'a new token: usable again');
    assert.doesNotMatch(fs.readFileSync(path.join(data, 'server-accounts.json'), 'utf8'), /t-(old|new|home)/);
  } finally {
    fs.rmSync(data, { recursive: true, force: true });
  }
});

test('server mode: with auto-switch off a limit keeps the account', () => {
  const r = inMode(
    { TASKDESK_MODE: 'server', TASKDESK_ACCOUNT_AUTOSWITCH: 'off', TASKDESK_ACCOUNT_A_TOKEN: 't-a', TASKDESK_ACCOUNT_B_TOKEN: 't-b' },
    `const a = await import('./accounts.ts');
     a.noteRateLimit({ status: 'rejected', rateLimitType: 'seven_day' }, 'a');
     console.log(JSON.stringify({ now: a.claudeLogin().account, ready: a.serverAccountReady() }));`,
  ) as Record<string, any>;
  assert.deepEqual(r, { now: 'a', ready: false });
});

test('server mode: an Opus-only or extra-usage limit does not limit the whole account', () => {
  const r = inMode(
    { TASKDESK_MODE: 'server', TASKDESK_ACCOUNT_A_TOKEN: 't-a', TASKDESK_ACCOUNT_B_TOKEN: 't-b' },
    `const a = await import('./accounts.ts');
     a.noteRateLimit({ status: 'rejected', rateLimitType: 'seven_day_opus' }, 'a');
     a.noteRateLimit({ status: 'rejected', rateLimitType: 'overage' }, 'a');
     console.log(JSON.stringify({ now: a.claudeLogin().account, ready: a.serverAccountReady(), wide: [a.limitIsAccountWide('five_hour'), a.limitIsAccountWide('seven_day_opus'), a.limitIsAccountWide(undefined)] }));`,
  ) as Record<string, any>;
  assert.deepEqual(r, { now: 'a', ready: true, wide: [true, false, true] });
});

test('server mode: a weekly limit that extra usage pays for keeps the account usable (company accounts)', () => {
  const r = inMode(
    { TASKDESK_MODE: 'server', TASKDESK_ACCOUNT_A_TOKEN: 't-a', TASKDESK_ACCOUNT_B_TOKEN: 't-b' },
    `const a = await import('./accounts.ts');
     a.noteRateLimit({ status: 'rejected', rateLimitType: 'seven_day_overage_included', overageStatus: 'allowed', isUsingOverage: true }, 'a');
     a.noteRateLimit({ status: 'rejected', rateLimitType: 'seven_day', overageStatus: 'allowed_warning' }, 'a');
     console.log(JSON.stringify({ now: a.claudeLogin().account, ready: a.serverAccountReady(),
       stops: [a.limitStops({ status: 'rejected' }), a.limitStops({ status: 'rejected', overageStatus: 'rejected' }), a.limitStops({ status: 'rejected', isUsingOverage: true }), a.limitStops({ status: 'allowed' })] }));`,
  ) as Record<string, any>;
  assert.deepEqual(r, { now: 'a', ready: true, stops: [true, true, false, false] });
});

test('server mode: terminals get the active account so claude works there; on the Mac they do not', () => {
  const code = `const t = await import('./terminal.ts'); const env = t.shellEnv(); console.log(JSON.stringify({ tok: env.CLAUDE_CODE_OAUTH_TOKEN ?? null, leaked: Object.keys(env).filter((k) => k.startsWith('TASKDESK_ACCOUNT_')) }));`;
  const srv = inMode({ TASKDESK_MODE: 'server', TASKDESK_ACCOUNT_A_TOKEN: 't-a', TASKDESK_ACCOUNT_B_TOKEN: 't-b' }, code) as Record<string, any>;
  assert.deepEqual(srv, { tok: 't-a', leaked: [] });
  const mac = inMode({ CLAUDE_CODE_OAUTH_TOKEN: 'from-parent' }, code) as Record<string, any>;
  assert.equal(mac.tok, null);
});

test('the local place reads MemAvailable on Linux', () => {
  const r = inMode({}, `const p = await import('./places.ts'); console.log(JSON.stringify(p.availableMb('MemTotal: 16000000 kB\\nMemAvailable:    8388608 kB\\n')));`);
  assert.equal(r, 8192);
});

test('multiplayer is off without people.json, on the Mac and on a server', () => {
  const code = `const m = await import('./mode.ts'); console.log(JSON.stringify(m.isMultiplayer()));`;
  assert.equal(inMode({}, code), false);
  assert.equal(inMode({ TASKDESK_MODE: 'server' }, code), false);
});

test('multiplayer is on when people.json exists in the data directory', () => {
  const code = `
const fs = await import('node:fs');
const path = await import('node:path');
const m = await import('./mode.ts');
const p = await import('./people.ts');
fs.writeFileSync(path.join(process.env.TASKDESK_DATA, 'people.json'), JSON.stringify({ people: [] }));
console.error = () => {};
p.reloadPeople();
console.log(JSON.stringify(m.isMultiplayer()));`;
  assert.equal(inMode({ TASKDESK_MODE: 'server' }, code), true);
});

// ---- sudo on a server: the "no new privileges" flag (systemd NoNewPrivileges) ----

/** Starts a child with the flag set, as deploy/taskdesk.service runs the service (Linux with setpriv only). */
const setpriv = ['/usr/bin/setpriv', '/bin/setpriv'].find((p) => fs.existsSync(p));
const flagged = setpriv ? [setpriv, '--no-new-privs'] : [];
const flagHere = (() => {
  try {
    return /^NoNewPrivs:\s*1\s*$/m.test(fs.readFileSync('/proc/self/status', 'utf8'));
  } catch {
    return false;
  }
})();

test('noNewPrivs reads the NoNewPrivs line of /proc/self/status', async () => {
  const { noNewPrivs } = await import('./mode.ts');
  assert.equal(noNewPrivs('Name:\tnode\nNoNewPrivs:\t1\nSeccomp:\t2\n'), true);
  assert.equal(noNewPrivs('Name:\tnode\nNoNewPrivs:\t0\n'), false);
  assert.equal(noNewPrivs('Name:\tnode\n'), false, 'an older kernel without the line');
});

test('sudoBlocked: never on the Mac; on a server only with the flag, also with several people', { skip: !setpriv && 'no setpriv here' }, () => {
  const code = `const m = await import('./mode.ts'); console.log(JSON.stringify(m.sudoBlocked()));`;
  assert.equal(inMode({}, code, flagged), false, 'the Mac never says so');
  assert.equal(inMode({ TASKDESK_MODE: 'server' }, code, flagged), true);
  if (!flagHere) assert.equal(inMode({ TASKDESK_MODE: 'server' }, code), false, 'a server without the flag (no systemd) can sudo');
  const multi = `
const fs = await import('node:fs');
const path = await import('node:path');
const m = await import('./mode.ts');
const p = await import('./people.ts');
fs.writeFileSync(path.join(process.env.TASKDESK_DATA, 'people.json'), JSON.stringify({ people: [] }));
console.error = () => {};
p.reloadPeople();
console.log(JSON.stringify([p.isMultiplayer(), m.sudoBlocked()]));`;
  if (!flagHere) assert.deepEqual(inMode({ TASKDESK_MODE: 'server' }, multi), [true, false], 'several people, service without the flag (NoNewPrivileges=no): sudo cards stay');
  assert.deepEqual(inMode({ TASKDESK_MODE: 'server' }, multi, flagged), [true, true], 'several people, but the flag is set: refused');
});

test('ask_user on a server with the flag: a sudo command for the terminal is refused without a card; a Mac command still gets one', { skip: !setpriv && 'no setpriv here' }, () => {
  const code = `
const fs = await import('node:fs');
const path = await import('node:path');
fs.mkdirSync(path.join(process.env.TASKDESK_DATA, 'events'), { recursive: true });
const store = await import('./store.ts');
const { taskdeskTools } = await import('./tools.ts');
const t = store.createTask({ prompt: 'x', cwd: process.env.TASKDESK_DATA, model: 'opus' });
store.updateTask(t.id, { lastMode: 'wait', status: 'input', pending: 'ask' });
const ask = taskdeskTools(t.id, () => ({ ask: null, done: null })).find((x) => x.name === 'ask_user');
const cards = () => store.getEvents(t.id).filter((e) => e.kind === 'ask').length;
const r = await ask.handler({ question: 'Start the gateway', commands: [{ label: 'Start', command: 'sudo systemctl enable --now example-gateway' }] });
const before = cards();
const mac = await ask.handler({ question: 'On the Mac', commands: [{ label: 'Mac', command: 'sudo true', where: 'mac' }] });
console.log(JSON.stringify({ isError: r.isError, text: r.content[0].text, before, macError: !!mac.isError, after: cards() }));
process.exit(0);`;
  const r = inMode({ TASKDESK_MODE: 'server', TASKDESK_MOBILE: '0', TASKDESK_CLAUDE: '/nonexistent/claude' }, code, flagged) as Record<string, unknown>;
  assert.equal(r.isError, true);
  assert.match(r.text as string, /sudo does not work in this server's terminal/);
  assert.match(r.text as string, /sudo systemctl enable --now example-gateway/);
  assert.equal(r.before, 0, 'no card that can only fail');
  assert.equal(r.macError, false);
  assert.equal(r.after, 1);
});

// ---- Multiplayer accounts: registry with owners, token store, loginFor per person ----

const PEOPLE_JSON = JSON.stringify({
  people: [
    { id: 'alice', name: 'Alice', logins: ['alice@example.com'], linuxUser: 'td-alice', admin: true, git: { name: 'Alice', email: 'alice@example.com' }, gateway: { port: 7001 }, accountOrder: ['personal', 'acme'], allowAgentWake: 'yes' },
    { id: 'walt', name: 'Walt', logins: ['walt@example.com'], linuxUser: 'td-walt', admin: false, git: { name: 'Walt', email: 'walt@example.com' }, gateway: { port: 7002 }, accountOrder: [], allowAgentWake: 'yes' },
  ],
});
const T = (s: string) => `sk-ant-oat01-${s.padEnd(30, 'x')}`;

const mpProbe = `
const fs = await import('node:fs');
const path = await import('node:path');
const { Readable } = await import('node:stream');
const D = process.env.TASKDESK_DATA;
fs.writeFileSync(path.join(D, 'people.json'), process.env.PEOPLE_JSON);
delete process.env.PEOPLE_JSON;
const a = await import('./accounts.ts');
const ts = await import('./tokenstore.ts');
const { Router } = await import('./routes/router.ts');
const routes = await import('./routes/accounts.ts');
const S = process.env.TASKDESK_SECRETS_DIR;
const ctx = (p) => ({ person: p, actor: { kind: 'person', person: p } });
const out = {};
const outputs = [];
const r = new Router();
routes.register(r);
async function call(p, method, pathname, body) {
  const req = Readable.from(body ? [JSON.stringify(body)] : []);
  req.method = method; req.headers = {};
  let status = 0, text = '';
  const res = { writeHead: (s) => { status = s; }, end: (t) => { text = t ?? ''; } };
  await r.handle(ctx(p), req, res, new URL('http://x' + pathname));
  outputs.push(text);
  return { status, body: JSON.parse(text) };
}
out.alice1 = await a.loginFor('alice');
out.walt1 = await a.loginFor('walt');
out.waltPinPersonal = (await a.loginFor('walt', { accountPin: 'personal' }))?.accountId;
out.nobody = await a.loginFor('ghost');
out.global = a.claudeLogin();
// Taskdesk's own small calls without a task: the company's account, never a person's own one.
out.shared1 = a.sharedLogin()?.accountId;
out.files = fs.readdirSync(path.join(S, 'claude')).sort();
out.modes = out.files.map((f) => (fs.statSync(path.join(S, 'claude', f)).mode & 0o777).toString(8));
const regText = fs.readFileSync(path.join(D, 'accounts.json'), 'utf8');
out.regHasToken = regText.includes('sk-ant');
out.reg = JSON.parse(regText).accounts.map((x) => [x.id, x.owner, x.sharedWith, !!x.importedFromEnv]);
// A turn's rate-limit event: its window's number, but not a check (the account in use must still be checked again).
const regNow = () => JSON.parse(fs.readFileSync(path.join(D, 'accounts.json'), 'utf8')).accounts.find((x) => x.id === 'personal').usage;
a.noteRateLimit({ status: 'allowed', rateLimitType: 'five_hour', utilization: 0.4 }, 'personal');
out.turnUsage = [regNow().fiveHour.pct, regNow().at, regNow().from];
// Walt's account hits its limit: Walt moves to the shared company account, Alice stays on his.
a.noteRateLimit({ status: 'rejected', rateLimitType: 'five_hour', resetsAt: Math.floor(Date.now() / 1000) + 3600 }, 'walt');
out.walt2 = (await a.loginFor('walt', { accountPin: 'walt' }))?.accountId;
out.alice2 = (await a.loginFor('alice'))?.accountId;
a.serverTokenRejected('acme');
out.shared2 = a.sharedLogin();
out.walt3 = await a.loginFor('walt');
out.ready = [a.accountReadyFor('walt'), a.accountReadyFor('alice'), a.serverAccountReady()];
// API: list, forbidden changes, sharing, order.
const list = await call('walt', 'GET', '/api/accounts');
out.list = list.body.map((x) => [x.id, x.owner, x.mayUse, x.hasToken, x.active, x.expired, x.limitedUntil !== null, x.importedFromEnv]);
out.ranks = list.body.map((x) => x.rank);
out.aliceRanks = (await call('alice', 'GET', '/api/accounts')).body.map((x) => x.rank);
out.account = (await call('alice', 'GET', '/api/account')).body.code;
out.waltOrder = await call('walt', 'POST', '/api/accounts/order', { order: ['personal'] });
out.waltShare = (await call('walt', 'POST', '/api/accounts/personal/sharing', { sharedWith: ['walt'] })).status;
out.share = (await call('alice', 'POST', '/api/accounts/personal/sharing', { sharedWith: ['walt'] })).body;
out.walt4 = (await a.loginFor('walt'))?.accountId;
out.sw = (await call('alice', 'POST', '/api/accounts/switch', { email: 'acme' })).body.ok;
out.aliceOrder = JSON.parse(fs.readFileSync(path.join(D, 'people/alice/settings.json'), 'utf8')).accountOrder;
out.agent = await (async () => { try { a.setAccountOrder({ person: 'walt', actor: { kind: 'agent', taskId: 'x', person: 'walt' } }, []); return 'allowed'; } catch (e) { return e.constructor.name; } })();
out.otherAgent = await (async () => { try { a.setAccountOrder({ person: 'walt', actor: { kind: 'agent', taskId: 'x', person: 'kim' } }, []); return 'allowed'; } catch (e) { return e.constructor.name; } })();
out.system = await (async () => { try { a.setAccountOrder({ person: 'walt', actor: { kind: 'system' } }, []); return 'allowed'; } catch (e) { return e.constructor.name; } })();
out.waltRemove = (await call('walt', 'POST', '/api/accounts/acme/delete')).status;
out.envRemovedByWalt = (await call('walt', 'POST', '/api/accounts/walt/env-removed')).status;
out.envRemoved = (await call('alice', 'POST', '/api/accounts/walt/env-removed')).status;
ts.deleteToken('walt');
out.afterRetire = (await call('walt', 'GET', '/api/accounts')).body.find((x) => x.id === 'walt').hasToken;
out.addNoEmail = (await call('walt', 'POST', '/api/accounts/add', {})).status;
out.addForOther = (await call('walt', 'POST', '/api/accounts/add', { email: 'side@example.com', owner: 'alice' })).status;
out.addBadEmail = (await call('alice', 'POST', '/api/accounts/add', { email: 'Work' })).status;
const dup = await call('alice', 'POST', '/api/accounts/add', { email: 'Claude@Example.com' });
out.addDuplicate = [dup.status, dup.body.error];
// Provider keys per person, set through the API, never returned.
fs.writeFileSync(path.join(D, 'providers.json'), JSON.stringify([{ id: 'openrouter', kind: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api', key: 'OPENROUTER_API_KEY', models: [] }]));
const p = await import('./providers.ts');
const or = p.getProvider('openrouter');
out.keySet = (await call('walt', 'POST', '/api/providers/openrouter/key', { value: 'or-walt-secret' })).status;
out.keys = [p.readKeyFor('OPENROUTER_API_KEY', 'walt'), p.readKeyFor('OPENROUTER_API_KEY', 'alice'), p.readKeyFor('OPENROUTER_API_KEY', null)];
out.secrets = [p.providerSecrets(or, 'walt'), p.providerSecrets(or, 'alice')];
out.settings = p.claudeSettings(or, 'walt') ?? null;
const own = p.ownerSession(or, 'qwen/qwen3-coder', 'walt');
out.own = { url: own.settings?.env.ANTHROPIC_BASE_URL, model: own.settings?.env.ANTHROPIC_MODEL, helper: own.settings?.apiKeyHelper ?? null, keyInSettings: JSON.stringify(own.settings).includes('or-walt-secret'), secrets: own.secrets };
out.ownAlice = await (async () => { try { p.ownerSession(or, 'qwen/qwen3-coder', 'alice'); return 'ok'; } catch (e) { return /not set/.test(e.message) ? 'no key' : e.message; } })();
out.ownClaude = p.ownerSession(p.getProvider('claude'), 'opus', 'walt');
out.leak = outputs.filter((t) => /sk-ant-|or-walt-secret/.test(t)).length;
console.log(JSON.stringify(out));
`;

test('multiplayer: tokens move into the store, owners from the env, loginFor per person, limits stay within what a person may use', () => {
  const secrets = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mp-secrets-'));
  const r = inMode(
    {
      TASKDESK_MODE: 'server',
      TASKDESK_SECRETS_DIR: secrets,
      PEOPLE_JSON,
      TASKDESK_ACCOUNT_ACME_TOKEN: T('im'),
      TASKDESK_ACCOUNT_ACME_OWNER: 'company',
      TASKDESK_ACCOUNT_ACME_EMAIL: 'claude@example.com',
      TASKDESK_CLAUDE: '/usr/bin/false',
      TASKDESK_ACCOUNT_PERSONAL_TOKEN: T('personal'),
      TASKDESK_ACCOUNT_PERSONAL_OWNER: 'alice',
      TASKDESK_ACCOUNT_WALT_TOKEN: T('walt'),
    },
    mpProbe,
  ) as Record<string, any>;
  fs.rmSync(secrets, { recursive: true, force: true });
  assert.deepEqual(r.alice1, { accountId: 'personal', secrets: { CLAUDE_CODE_OAUTH_TOKEN: T('personal') } });
  assert.deepEqual(r.walt1, { accountId: 'walt', secrets: { CLAUDE_CODE_OAUTH_TOKEN: T('walt') } });
  assert.equal(r.waltPinPersonal, 'walt');
  assert.equal(r.nobody, null);
  assert.deepEqual(r.global, { env: {}, account: null });
  assert.equal(r.shared1, 'acme');
  assert.equal(r.shared2, null);
  assert.deepEqual(r.files, ['acme.token', 'personal.token', 'walt.token']);
  assert.deepEqual(r.own, { url: 'https://openrouter.ai/api', model: 'qwen/qwen3-coder', helper: null, keyInSettings: false, secrets: { ANTHROPIC_API_KEY: 'or-walt-secret' } });
  assert.equal(r.ownAlice, 'no key');
  assert.deepEqual(r.ownClaude, { secrets: {} });
  assert.deepEqual(r.modes, ['600', '600', '600']);
  assert.equal(r.regHasToken, false);
  assert.deepEqual(r.reg, [
    ['acme', 'company', ['*'], true],
    ['personal', 'alice', [], true],
    ['walt', 'walt', [], true],
  ]);
  assert.deepEqual(r.turnUsage, [40, 0, 'turn']);
  assert.equal(r.walt2, 'acme');
  assert.equal(r.alice2, 'personal');
  assert.equal(r.walt3, null);
  assert.deepEqual(r.ready, [false, true, true]);
  assert.deepEqual(r.list, [
    ['acme', 'company', true, true, false, true, false, true],
    ['personal', 'alice', false, true, false, false, false, true],
    ['walt', 'walt', true, true, false, false, true, true],
  ]);
  // Walt has no order of his own: his accounts first, then the shared ones. Alice's order: personal, acme.
  assert.deepEqual(r.ranks, [1, null, 0]);
  assert.deepEqual(r.aliceRanks, [1, 0, null]);
  assert.equal(r.account.email, 'personal');
  assert.equal(r.waltOrder.status, 403);
  assert.equal(r.waltShare, 403);
  assert.deepEqual(r.share, { ok: true, sharedWith: ['walt'] });
  assert.equal(r.walt4, 'personal');
  assert.equal(r.sw, true);
  assert.deepEqual(r.aliceOrder, ['acme', 'personal']);
  // The agent of Walt's own task acts for Walt (every app action without a click); nobody else's agent, not the system.
  assert.equal(r.agent, 'allowed');
  assert.equal(r.otherAgent, 'Forbidden');
  assert.equal(r.system, 'Forbidden');
  assert.equal(r.waltRemove, 403);
  assert.equal(r.envRemovedByWalt, 403);
  assert.equal(r.envRemoved, 200);
  assert.equal(r.afterRetire, false);
  assert.equal(r.addNoEmail, 400);
  assert.equal(r.addForOther, 403);
  assert.equal(r.addBadEmail, 400);
  assert.deepEqual(r.addDuplicate, [400, 'claude@example.com is added already. Sign it in again instead.']);
  assert.equal(r.keySet, 200);
  assert.deepEqual(r.keys, ['or-walt-secret', null, null]);
  assert.deepEqual(r.secrets, [{ ANTHROPIC_API_KEY: 'or-walt-secret' }, {}]);
  assert.equal(r.settings, null);
  assert.equal(r.leak, 0);
});

test('loginFor without people.json is the login of today: the Mac has none, a single-user server the active account', () => {
  const code = `const a = await import('./accounts.ts'); console.log(JSON.stringify({ l: await a.loginFor(null), p: await a.loginFor('walt', { accountPin: 'b' }), s: a.sharedLogin() }));`;
  assert.deepEqual(inMode({}, code), { l: { accountId: '', secrets: {} }, p: { accountId: '', secrets: {} }, s: { accountId: '', secrets: {} } });
  const srv = inMode({ TASKDESK_MODE: 'server', TASKDESK_ACCOUNT_A_TOKEN: 't-a', TASKDESK_ACCOUNT_B_TOKEN: 't-b' }, code) as Record<string, any>;
  assert.deepEqual(srv.l, { accountId: 'a', secrets: { CLAUDE_CODE_OAUTH_TOKEN: 't-a' } });
  assert.deepEqual(srv.p, srv.l);
  assert.deepEqual(srv.s, srv.l);
});

test('a people.json on the Mac changes nothing about accounts', () => {
  const code = `
const fs = await import('node:fs'); const path = await import('node:path');
fs.writeFileSync(path.join(process.env.TASKDESK_DATA, 'people.json'), process.env.PEOPLE_JSON);
const a = await import('./accounts.ts');
console.log(JSON.stringify({ l: await a.loginFor('alice'), g: a.claudeLogin() }));`;
  assert.deepEqual(inMode({ PEOPLE_JSON }, code), { l: { accountId: '', secrets: {} }, g: { env: {}, account: null } });
});

test('multiplayer: adoptMovedAccount refuses a duplicate Claude token already stored under another email', () => {
  const code = `
const fs = await import('node:fs'); const path = await import('node:path');
process.env.TASKDESK_SECRETS_DIR = path.join(process.env.TASKDESK_DATA, 'secrets');
fs.writeFileSync(path.join(process.env.TASKDESK_DATA, 'people.json'), process.env.PEOPLE_JSON);
const a = await import('./accounts.ts');
const tok = 'sk-ant-oat01-' + 'a'.repeat(80);
globalThis.fetch = async () => new Response('{}', { status: 404 });
const first = await a.adoptMovedAccount('alice', { email: 'one@example.com', token: tok });
const second = await a.adoptMovedAccount('alice', { email: 'two@example.com', token: tok });
const list = (await a.listAccountsFor({ person: 'alice', actor: { kind: 'person', person: 'alice', admin: true } })).map((x) => x.email);
console.log(JSON.stringify({ first, second, list }));`;
  assert.deepEqual(inMode({ TASKDESK_MODE: 'server', PEOPLE_JSON }, code), { first: 'added', second: 'known', list: ['one@example.com'] });
});
