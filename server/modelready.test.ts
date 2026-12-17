// Taskdesk without a Claude account: which providers count as ready, which one a new task starts on, and how a Claude
// Code provider runs on another place (endpoint in the settings, key as a session secret, a guard against the place's
// own Claude login). Each case runs in its own process (server mode, an empty HOME: no real Claude login is seen).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

function run(env: Record<string, string>, providers: unknown[], code: string): Record<string, any> {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-models-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-models-home-'));
  fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify(providers));
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(TASKDESK_|CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_|OPENAI_API_KEY$)/.test(k)));
  const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], {
    cwd: here,
    // BIN is the Claude Code binary of the case: the engine choice (ownLoop) sees the same one, not this machine's.
    env: { ...clean, HOME: home, TASKDESK_MODE: 'server', TASKDESK_DATA: data, TASKDESK_ACCOUNT_USAGE: 'off', TASKDESK_CLAUDE: env.BIN ?? '/nonexistent/claude', ...env } as NodeJS.ProcessEnv,
    encoding: 'utf8',
  });
  fs.rmSync(data, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop()!);
}

const OR = { id: 'openrouter', kind: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api', key: 'OPENROUTER_API_KEY', models: ['z-ai/glm-5.4'] };
const OLLAMA = { id: 'ollama', kind: 'ollama', name: 'Ollama', baseUrl: 'http://127.0.0.1:11434', models: ['qwen3-coder:30b'] };
const CUSTOM = { id: 'custom', kind: 'anthropic', name: 'Gateway', baseUrl: 'https://llm.example.com', models: ['big-model'] };
// A custom endpoint on the internet gets a key name from its host by itself (issue #874): its key in the tests.
const CUSTOM_KEY = { TASKDESK_SECRET_CUSTOM_LLM_EXAMPLE_COM_API_KEY: 'custom-secret' };
const LOCALPROXY = { id: 'custom-2', kind: 'anthropic', name: 'Local proxy', baseUrl: 'http://127.0.0.1:4000', models: ['m'] };
const CODEX = { id: 'codex', kind: 'codex', name: 'OpenAI Codex', key: 'OPENAI_API_KEY', models: [''] };

const probe = `
const p = await import('./providers.ts');
const m = await import('./modelready.ts');
const a = await import('./accounts.ts');
const get = (id) => p.getProvider(id);
let portable = {};
try { portable = p.portableSession(get('openrouter'), 'z-ai/glm-5.4', null); } catch (e) { portable = { error: e.message }; }
console.log(JSON.stringify({
  claude: a.claudeConfigured(null),
  claudeStatus: (await p.providerStatus(get('claude'), null)).ready,
  def: m.defaultProvider(null),
  small: m.smallAskProvider(null),
  // No network in tests: only providers whose status needs none (Claude, a custom endpoint).
  ready: process.env.READY === '0' ? null : await m.modelsReady(null, process.env.BIN),
  portable: { ...(portable.error ? { error: portable.error } : {}), helper: portable.settings?.apiKeyHelper, url: portable.settings?.env.ANTHROPIC_BASE_URL, model: portable.settings?.env.ANTHROPIC_MODEL, keyInSettings: String(JSON.stringify(portable.settings)).includes('or-secret'), secrets: portable.secrets },
  ollama: get('ollama').id === 'ollama' ? p.portableSession(get('ollama'), 'qwen3-coder:30b', null) : null,
  claudePortable: p.portableSession(get('claude'), 'opus', null),
  elsewhere: Object.fromEntries(['claude', 'openrouter', 'ollama', 'custom', 'custom-2', 'codex'].map((id) => [id, p.elsewhereProblem(get(id), 'Box', 'This server')])),
}));
`;

test('no Claude account, a custom endpoint: it is ready and the default; Claude is not', () => {
  const r = run({ ...CUSTOM_KEY, BIN: process.execPath }, [CUSTOM], probe);
  assert.equal(r.claude, false);
  assert.equal(r.claudeStatus, false);
  assert.deepEqual(r.def, { provider: 'custom' });
  // A question without a task (To-dos tidy, Auto) goes there too.
  assert.deepEqual(r.small, { provider: 'custom' });
  assert.equal(r.ready.ready, true);
  assert.deepEqual(r.ready.which.sort(), ['Gateway']);
});

test('a Claude Code provider on another place: endpoint in the settings, the key only as a secret, a guard helper', () => {
  const r = run({ ...CUSTOM_KEY, TASKDESK_SECRET_OPENROUTER_API_KEY: 'or-secret', BIN: process.execPath, READY: '0' }, [OR, OLLAMA, CUSTOM, LOCALPROXY, CODEX], probe);
  assert.deepEqual(r.portable, { helper: 'printf %s "$ANTHROPIC_API_KEY"', url: 'https://openrouter.ai/api', model: 'z-ai/glm-5.4', keyInSettings: false, secrets: { ANTHROPIC_API_KEY: 'or-secret' } });
  // Keyless (a local server): a dummy key, so Claude Code never falls back to the machine's own Claude login.
  assert.equal(r.ollama.settings.apiKeyHelper, 'echo ollama');
  assert.deepEqual(r.ollama.secrets, {});
  assert.deepEqual(r.claudePortable, { secrets: {} });
  assert.equal(r.elsewhere.claude, null);
  assert.equal(r.elsewhere.openrouter, null);
  assert.equal(r.elsewhere.custom, null);
  assert.match(r.elsewhere.ollama, /127\.0\.0\.1:11434 on this server, which Box cannot reach/);
  assert.match(r.elsewhere['custom-2'], /which Box cannot reach/);
  assert.equal(r.elsewhere.codex, null);
  // No Claude, an OpenRouter key and Codex (its CLI comes with the SDK): the subscription (Codex on a ChatGPT plan) is
  // the default before a pay-per-use key.
  assert.deepEqual(r.def, { provider: 'codex' });
  assert.deepEqual(r.small, { provider: 'codex' });
});

test('with a Claude account nothing changes: Claude is ready and the default', () => {
  const r = run({ ...CUSTOM_KEY, TASKDESK_ACCOUNT_MAIN_TOKEN: `sk-ant-oat01-${'x'.repeat(40)}`, BIN: process.execPath }, [CUSTOM], probe);
  assert.equal(r.claude, true);
  assert.equal(r.claudeStatus, true);
  assert.deepEqual(r.def, { provider: 'claude' });
  // askSmall asks Claude here; the other provider is only the answer for an install without a Claude login.
  assert.deepEqual(r.small, { provider: 'custom' });
  assert.ok(r.ready.which.includes('Claude'));
});

test('nothing set up: not ready, and new tasks stay on Claude (the task then says what is missing)', () => {
  // OpenRouter without its key: not ready (no network call without a key).
  const r = run({ BIN: process.execPath }, [OR], probe);
  assert.deepEqual(r.ready, { ready: false, which: [] });
  assert.match(r.portable.error, /OPENROUTER_API_KEY .* is not set/);
  assert.deepEqual(r.def, { provider: 'claude' });
  // A question without a task has nobody to ask: no answer, as before.
  assert.equal(r.small, null);
});

test('without the Claude Code binary a custom endpoint counts only when it runs on the own agent loop by its setting', () => {
  // It may speak only Anthropic's API: never on the loop by itself, so without Claude Code it cannot run.
  const r = run({ ...CUSTOM_KEY, BIN: '/nonexistent/claude' }, [CUSTOM], probe);
  assert.deepEqual(r.ready, { ready: false, which: [] });
  const on = run({ ...CUSTOM_KEY, BIN: '/nonexistent/claude' }, [{ ...CUSTOM, loop: true }], probe);
  assert.deepEqual(on.ready, { ready: true, which: ['Gateway'] });
});

test('a custom endpoint on the internet without a key name: it gets one, is not ready without the key and never sends a dummy key (#874)', () => {
  const r = run({ BIN: process.execPath }, [CUSTOM, LOCALPROXY], `
    const p = await import('./providers.ts');
    const m = await import('./modelready.ts');
    const custom = p.getProvider('custom');
    const st = await p.providerStatus(custom, null);
    let env = null;
    try { p.claudeEnv(custom, 'big-model', null); } catch (e) { env = e.message; }
    console.log(JSON.stringify({
      key: custom.key, ready: st.ready, status: st.status, looks: m.looksReady(custom, null), needs: p.needsKey(custom), env,
      local: { key: p.getProvider('custom-2').key ?? null, looks: m.looksReady(p.getProvider('custom-2'), null), helper: p.claudeSettings(p.getProvider('custom-2')).apiKeyHelper },
    }));
  `);
  assert.equal(r.key, 'CUSTOM_LLM_EXAMPLE_COM_API_KEY');
  assert.equal(r.ready, false);
  assert.equal(r.status, 'Key missing: CUSTOM_LLM_EXAMPLE_COM_API_KEY');
  assert.equal(r.looks, false);
  // The same rule for the agent loop (loopTarget in runner.ts): a missing key is an error there too.
  assert.equal(r.needs, true);
  assert.match(r.env, /CUSTOM_LLM_EXAMPLE_COM_API_KEY .* is not set/);
  // A keyless proxy on this computer stays as it was: no key name, ready, the dummy key.
  assert.deepEqual(r.local, { key: null, looks: true, helper: 'echo anthropic' });
});

test('custom endpoints saved before: the key name and the address fix only at read time, never saved', () => {
  const saved = [
    { ...CUSTOM, id: 'custom-3', baseUrl: 'https://api.example.com/v1' },
    { ...CUSTOM, id: 'custom-4', name: 'Keyless gateway', keyless: true },
    { ...CUSTOM, id: 'custom-5', baseUrl: 'https://gpu.tail0000.ts.net' },
  ];
  const r = run({ BIN: process.execPath }, saved, `
    const fs = await import('node:fs');
    const path = await import('node:path');
    const p = await import('./providers.ts');
    const m = await import('./modelready.ts');
    const g = (id) => p.getProvider(id);
    p.updateProvider('custom-4', { name: 'Gateway 4' });
    p.addProvider({ kind: 'ollama', models: [] });
    p.removeProvider('ollama');
    const file = JSON.parse(fs.readFileSync(path.join(process.env.TASKDESK_DATA, 'providers.json'), 'utf8'));
    console.log(JSON.stringify({
      v1: [g('custom-3').baseUrl, g('custom-3').key],
      keyless: [g('custom-4').key ?? null, m.looksReady(g('custom-4'), null), p.needsKey(g('custom-4'))],
      tailnet: [g('custom-5').key ?? null, m.looksReady(g('custom-5'), null)],
      file: file.map((x) => [x.id, x.baseUrl, x.key ?? null, x.keyless ?? false]),
    }));
  `);
  assert.deepEqual(r.v1, ['https://api.example.com', 'CUSTOM_API_EXAMPLE_COM_API_KEY']);
  assert.deepEqual(r.keyless, [null, true, false]);
  assert.deepEqual(r.tailnet, [null, true]);
  // Saving (an edit of another provider) writes the list as it was: no default key name, the address untouched.
  assert.deepEqual(r.file, [
    ['custom-3', 'https://api.example.com/v1', null, false],
    ['custom-4', 'https://llm.example.com', null, true],
    ['custom-5', 'https://gpu.tail0000.ts.net', null, false],
  ]);
});

test('adding and editing a custom endpoint: a key name from the host on the internet, none nearby, "No key", /v1 taken off', () => {
  const r = run({ BIN: process.execPath }, [], `
    const fs = await import('node:fs');
    const path = await import('node:path');
    const p = await import('./providers.ts');
    const a = p.addProvider({ kind: 'anthropic', baseUrl: 'https://api.example.com/v1/', models: ['m'] });
    const b = p.addProvider({ kind: 'anthropic', baseUrl: 'http://127.0.0.1:4000', models: ['m'] });
    const c = p.addProvider({ kind: 'anthropic', baseUrl: 'https://llm.example.com', key: 'MY_GATEWAY_KEY', models: ['m'] });
    const d = p.addProvider({ kind: 'anthropic', baseUrl: 'https://open.example.com', key: 'IGNORED_KEY', keyless: true, models: ['m'] });
    const renamed = p.updateProvider(a.id, { key: 'OTHER_KEY' });
    const cleared = p.updateProvider(a.id, { key: '' });
    const moved = p.updateProvider(b.id, { baseUrl: 'https://gw.example.com/v1' });
    const off = p.updateProvider(c.id, { keyless: true });
    const on = p.updateProvider(d.id, { keyless: false });
    const file = JSON.parse(fs.readFileSync(path.join(process.env.TASKDESK_DATA, 'providers.json'), 'utf8'));
    console.log(JSON.stringify({
      a: [a.id, a.baseUrl, a.key], b: [b.id, b.baseUrl, b.key ?? null], c: c.key, d: [d.key ?? null, d.keyless],
      renamed: renamed.key, cleared: cleared.key, moved: [moved.baseUrl, moved.key], off: [off.key ?? null, off.keyless], on: [on.key, on.keyless ?? false],
      file: file.map((x) => x.key ?? null),
    }));
  `);
  assert.deepEqual(r.a, ['custom', 'https://api.example.com', 'CUSTOM_API_EXAMPLE_COM_API_KEY']);
  assert.deepEqual(r.b, ['custom-2', 'http://127.0.0.1:4000', null]);
  assert.equal(r.c, 'MY_GATEWAY_KEY');
  assert.deepEqual(r.d, [null, true]);
  assert.equal(r.renamed, 'OTHER_KEY');
  // An empty key name on the internet falls back to the default one, never to no key.
  assert.equal(r.cleared, 'CUSTOM_API_EXAMPLE_COM_API_KEY');
  // Another host, another key name: a key stored for one host never goes to another.
  assert.deepEqual(r.moved, ['https://gw.example.com', 'CUSTOM_GW_EXAMPLE_COM_API_KEY']);
  assert.deepEqual(r.off, [null, true]);
  assert.deepEqual(r.on, ['CUSTOM_OPEN_EXAMPLE_COM_API_KEY', false]);
  // Only a key name the person typed is saved; the default ones come from the address at read time.
  assert.deepEqual(r.file, [null, null, null, null]);
});

test('Linux desktop reads a provider key through the kit, from the vaults (never the key in the command)', { skip: process.platform !== 'linux' }, () => {
  const result = run({ TASKDESK_MODE: 'mac', TASKDESK_KIT_SECRETS: 'file' }, [OR], `
    const { exec } = await import('node:child_process');
    const http = await import('node:http');
    const p = await import('./providers.ts');
    const kl = await import('./kitlink.ts');
    const mig = await import('./secretmigrate.ts');
    // The service's kit API on loopback, and the kit's link to it (secretmigrate.ts at the start).
    const server = http.createServer((req, res) => void kl.handleKitApi(req, res, new URL(req.url, 'http://x')));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    mig.ensureLocalLink(server.address().port);
    p.setLocalKey('OPENROUTER_API_KEY', 'provider-test-value');
    const helper = p.claudeSettings(p.getProvider('openrouter')).apiKeyHelper;
    const value = await new Promise((ok, no) => exec(helper, { encoding: 'utf8' }, (e, out) => (e ? no(e) : ok(out.trim()))));
    server.close();
    console.log(JSON.stringify({ matches: value === 'provider-test-value', keyInCommand: helper.includes(value) }));
  `);
  assert.deepEqual(result, { matches: true, keyInCommand: false });
});

test('the nightly care task made before any model moves to the provider set up later (no "Claude login expired")', () => {
  const r = run({ TASKDESK_SECRET_OPENROUTER_API_KEY: 'or-secret' }, [OR], `
const store = await import('./store.ts');
const retro = await import('./retro.ts');
const t = store.createTask({ prompt: 'nightly', cwd: process.env.HOME, model: 'opus', title: 'Nightly care' });
const moved = retro.modelFix(store.getTask(t.id), null);
const again = retro.modelFix(store.getTask(t.id), null);
const after = store.getTask(t.id);
console.log(JSON.stringify({ moved, again, provider: after.provider, model: after.model }));
`);
  assert.deepEqual(r, { moved: true, again: false, provider: 'openrouter', model: 'z-ai/glm-5.4' });
});

test('local mode: modelsReady detects Claude from `claude auth status` even without ~/.claude.json oauthAccount, and rejects stale config when loggedIn is false', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fake-claude-'));
  const stateFile = path.join(dir, 'state.json');
  const fakeClaude = path.join(dir, 'claude');
  fs.writeFileSync(
    fakeClaude,
    `#!${process.execPath}\n` +
      `import fs from 'node:fs';\n` +
      `if (process.argv[2] === 'auth' && process.argv[3] === 'status') {\n` +
      `  process.stdout.write(fs.readFileSync(${JSON.stringify(stateFile)}, 'utf8'));\n` +
      `}\n`,
    { mode: 0o755 },
  );
  try {
    // 1. No ~/.claude.json oauthAccount, but `claude auth status` reports loggedIn: true -> ready.
    fs.writeFileSync(stateFile, JSON.stringify({ loggedIn: true }));
    const loggedIn = run({ TASKDESK_MODE: 'mac', BIN: fakeClaude }, [], `
      const m = await import('./modelready.ts');
      console.log(JSON.stringify(await m.modelsReady(null, process.env.BIN)));
    `);
    assert.deepEqual(loggedIn, { ready: true, which: ['Claude'] });

    // 2. Stale ~/.claude.json oauthAccount, but `claude auth status` reports loggedIn: false -> not ready.
    fs.writeFileSync(stateFile, JSON.stringify({ loggedIn: false }));
    const stale = run({ TASKDESK_MODE: 'mac', BIN: fakeClaude }, [], `
      const fs = await import('node:fs');
      const path = await import('node:path');
      fs.writeFileSync(path.join(process.env.HOME, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'old@example.com' } }));
      const m = await import('./modelready.ts');
      console.log(JSON.stringify(await m.modelsReady(null, process.env.BIN)));
    `);
    assert.deepEqual(stale, { ready: false, which: [] });

    // 3. Old CLI (unparseable auth status) falls back to claudeConfigured (~/.claude.json).
    fs.writeFileSync(stateFile, 'not json');
    const fallback = run({ TASKDESK_MODE: 'mac', BIN: fakeClaude }, [], `
      const fs = await import('node:fs');
      const path = await import('node:path');
      fs.writeFileSync(path.join(process.env.HOME, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'ok@example.com' } }));
      const m = await import('./modelready.ts');
      console.log(JSON.stringify(await m.modelsReady(null, process.env.BIN)));
    `);
    assert.deepEqual(fallback, { ready: true, which: ['Claude'] });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('local mode: a Claude login only in the service env (CLAUDE_CODE_OAUTH_TOKEN, which sessions do not get) does not count', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fake-claude-'));
  const fakeClaude = path.join(dir, 'claude');
  // Like the real CLI: "logged in" as soon as it sees a token in its env.
  fs.writeFileSync(
    fakeClaude,
    `#!${process.execPath}\n` +
      `if (process.argv[2] === 'auth' && process.argv[3] === 'status') process.stdout.write(JSON.stringify({ loggedIn: !!process.env.CLAUDE_CODE_OAUTH_TOKEN }));\n`,
    { mode: 0o755 },
  );
  try {
    const r = run({ TASKDESK_MODE: 'mac', BIN: fakeClaude, CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat-parent-session' }, [], `
      const m = await import('./modelready.ts');
      console.log(JSON.stringify(await m.modelsReady(null, process.env.BIN)));
    `);
    assert.deepEqual(r, { ready: false, which: [] });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a local server without a model is not ready; it is once a model is there', () => {
  const r = run({ BIN: '/nonexistent/claude' }, [], `
    const http = await import('node:http');
    const p = await import('./providers.ts');
    const m = await import('./modelready.ts');
    let names = [];
    const srv = http.createServer((q, res) => res.end(JSON.stringify(q.url === '/api/tags' ? { models: names.map((name) => ({ name })) } : { data: names.map((id) => ({ id })) })));
    await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
    const baseUrl = 'http://127.0.0.1:' + srv.address().port;
    const out = {};
    for (const kind of ['ollama', 'lmstudio']) {
      // A favourite the server does not have runs no task either.
      const add = p.addProvider({ kind, baseUrl, models: ['not-there'] });
      const seen = async () => { const s = await p.providerStatus(p.getProvider(add.id), null); return [s.ready, s.status, (await m.modelsReady(null, process.env.BIN)).ready, (await p.providerModels(p.getProvider(add.id))).map((x) => x.id)]; };
      names = [];
      const none = await seen();
      names = ['text-embedding-nomic'];
      const embed = await seen();
      names = ['qwen3:8b'];
      out[kind] = { none, embed, one: await seen() };
      p.removeProvider(add.id);
    }
    srv.close();
    console.log(JSON.stringify(out));
  `);
  assert.deepEqual(r.ollama.none, [false, 'Running, but no model yet: add one in Ollama', false, ['not-there']]);
  assert.deepEqual(r.lmstudio.none, [false, 'Running, but no model yet: add one in LM Studio', false, ['not-there']]);
  assert.deepEqual(r.lmstudio.embed, r.lmstudio.none);
  assert.deepEqual(r.ollama.one, [true, 'Running · 1 model', true, ['not-there', 'qwen3:8b']]);
  assert.deepEqual(r.lmstudio.one, [true, 'Running · 1 model', true, ['not-there', 'qwen3:8b']]);
});

test('one provider per agent: further accounts fold under it in the lists and follow it in the fallback, in the account order', () => {
  const acct = (n: number) => ({ ...CODEX, id: `codex-${n}`, name: `Codex ${n}` });
  const AGY = { id: 'antigravity', kind: 'antigravity', name: 'Google Antigravity', models: [''] };
  const r = run({}, [CODEX, AGY, acct(2), acct(3), OR], `
    const p = await import('./providers.ts');
    const m = await import('./modelready.ts');
    const s = await import('./settings.ts');
    const before = { shown: p.shownProviders().map((x) => x.id), subs: m.subscriptionsShown(null).map((x) => x.id), all: m.subscriptionsFor(null).map((x) => x.id) };
    // An older order that names an account, and an account order: codex-3 first, then the agent's own sign-in.
    s.saveSettings({ fallback: { by: 'order', order: ['codex-2', 'antigravity'] }, providerAccountOrder: { codex: ['codex-3', 'codex'] } });
    console.log(JSON.stringify({
      before,
      base: ['codex-2', 'codex', 'antigravity-2', 'antigravity', 'codex-x', 'openrouter'].map(p.baseIdOf),
      accounts: p.accountsOf('codex').map((x) => x.id),
      ordered: p.orderedAccountsOf('codex', null).map((x) => x.id),
      subs: m.subscriptionsShown(null).map((x) => x.id),
      all: m.subscriptionsFor(null).map((x) => x.id),
      orphan: p.shownProviders([AGY_ORPHAN]).map((x) => x.id),
    }));
  `.replace('[AGY_ORPHAN]', JSON.stringify([{ ...AGY, id: 'antigravity-2' }])));
  // The pickers and lists: one Codex; Antigravity and OpenRouter as before.
  assert.deepEqual(r.before.shown, ['claude', 'codex', 'antigravity', 'openrouter']);
  // Every provider is in the one order (Claude, OpenAI, Google, Grok, the rest); only the subscriptions switch automatically by default.
  assert.deepEqual(r.before.subs.filter((id: string) => id !== 'claude'), ['codex', 'antigravity', 'openrouter']);
  assert.deepEqual(r.before.all.filter((id: string) => id !== 'claude'), ['codex', 'codex-2', 'codex-3', 'antigravity']);
  assert.deepEqual(r.base, ['codex', 'codex', 'antigravity', 'antigravity', 'codex-x', 'openrouter']);
  assert.deepEqual(r.accounts, ['codex', 'codex-2', 'codex-3']);
  assert.deepEqual(r.ordered, ['codex-3', 'codex', 'codex-2']);
  // codex-2 in the saved order puts Codex first; its accounts follow it in the person's account order.
  assert.deepEqual(r.subs.slice(0, 2), ['codex', 'antigravity']);
  assert.deepEqual(r.all.slice(0, 4), ['codex-3', 'codex', 'codex-2', 'antigravity']);
  // An account whose agent is gone shows by itself.
  assert.deepEqual(r.orphan, ['antigravity-2']);
});

test('manual account selection ("Use for new chats"): overrides default/autoStart without altering saved priority or auto/ask modes, and clears on Preferred AI model pick (#3824)', () => {
  const acct = (n: number) => ({ ...CODEX, id: `codex-${n}`, name: `Codex ${n}` });
  const r = run({ TASKDESK_SECRET_OPENROUTER_API_KEY: 'or-secret' }, [CODEX, acct(2), OR], `
    const m = await import('./modelready.ts');
    const s = await import('./settings.ts');
    s.saveSettings({
      fallback: { by: 'order', order: ['claude', 'openrouter', 'codex'], modes: { openrouter: 'ask', codex: 'ask' } },
      providerAccountOrder: { codex: ['codex', 'codex-2'] },
      preferredAccount: { agent: 'codex', account: 'codex-2' },
    });
    const active = {
      first: m.firstSubscription(null)?.id,
      auto: m.autoStart(null),
      def: m.defaultProvider(null),
      order: s.getSettings(null).fallback.order,
      modes: m.switchModes(null),
      acctOrder: s.getSettings(null).providerAccountOrder?.codex,
    };
    // Updating fallback order or modes for later leaves the manual override active until its limit.
    s.saveSettings({ fallback: { by: 'room', order: ['claude', 'codex', 'openrouter'], modes: { openrouter: 'ask', codex: 'auto' } } });
    const afterFallback = s.getSettings(null).preferredAccount;
    // Choosing a Preferred AI model (Automatic or explicit) clears the temporary manual override.
    s.saveSettings({ use: null });
    const afterUse = s.getSettings(null).preferredAccount;
    console.log(JSON.stringify({ active, afterFallback, afterUse }));
  `);
  assert.equal(r.active.first, 'codex-2');
  assert.deepEqual(r.active.auto, { provider: 'codex-2', model: '' });
  assert.deepEqual(r.active.def, { provider: 'codex-2' });
  assert.deepEqual(r.active.order, ['claude', 'openrouter', 'codex']);
  assert.equal(r.active.modes.openrouter, 'ask');
  assert.equal(r.active.modes.codex, 'ask');
  assert.deepEqual(r.active.acctOrder, ['codex', 'codex-2']);
  assert.deepEqual(r.afterFallback, { agent: 'codex', account: 'codex-2' });
  assert.equal(r.afterUse, null);
});

test('removing a numbered account drops its folder and never recycles its number', () => {
  const result = run({}, [CODEX], `
    const p = await import('./providers.ts');
    const fs = await import('node:fs');
    const second = p.addProvider({ kind: 'codex' });
    const home = p.codexAccountEnv(second.id).CODEX_HOME;
    fs.writeFileSync(home + '/auth.json', '{}');
    await p.removeProvider(second.id);
    console.log(JSON.stringify([fs.existsSync(home), p.addProvider({ kind: 'codex' }).id]));
  `);
  assert.deepEqual(result, [false, 'codex-3']);
});
