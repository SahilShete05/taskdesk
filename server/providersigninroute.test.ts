// The phone apps follow a provider's sign-in (routes/accounts.ts, providersignin.ts): only a sign-in POST …/login started
// answers, only to whoever started it, never to an agent; a code for any other id types nothing anywhere and starts
// no new sign-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-provsignin-'));
process.env.HOME = dir;
delete process.env.TASKDESK_AGY_HOME;
process.env.TASKDESK_DATA = path.join(dir, 'data');
fs.mkdirSync(process.env.TASKDESK_DATA, { recursive: true });

const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { runningTerminals } = await import('./terminal.ts');

test('an agent never reads or answers a sign-in', async () => {
  const agent = { ...LOCAL_CTX, via: 't1' };
  assert.equal((await callApi(agent, 'GET', '/api/providers/codex/login/abc')).status, 403);
  assert.equal((await callApi(agent, 'POST', '/api/providers/codex/login/abc/code', { code: 'x' })).status, 403);
});

test('a sign-in this route did not start is not found, and a code for it starts nothing', async () => {
  const before = runningTerminals().length;
  const read = await callApi(LOCAL_CTX, 'GET', '/api/providers/codex/login/abc');
  assert.equal(read.status, 404);
  assert.deepEqual(read.body, { error: 'No such sign-in.' });
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/providers/codex/login/abc/code', { code: 'x' })).status, 404);
  assert.equal(runningTerminals().length, before);
});

test('adding a subscription stores its email separately and ignores custom display names', async () => {
  const post = (email: string) => callApi(LOCAL_CTX, 'POST', '/api/providers', { kind: 'antigravity', name: 'Nickname', email });
  assert.equal((await post('bad')).status, 400);
  const added = await post('one@example.org');
  assert.equal(added.status, 200);
  const account = added.body as { id: string; email: string; name: string };
  assert.equal(account.email, 'one@example.org');
  assert.notEqual(account.name, 'Nickname');
  const second = await post('two@example.org');
  assert.equal(second.status, 200);
  assert.notEqual((second.body as typeof account).id, account.id);
  const first = await callApi(LOCAL_CTX, 'GET', '/api/providers/' + account.id + '/status');
  assert.equal((first.body as typeof account).email, account.email);

  // Duplicate Antigravity email on add, email change, and edit is rejected with 409.
  const dupAdd = await post('ONE@example.org');
  assert.equal(dupAdd.status, 409);
  assert.match((dupAdd.body as { error: string }).error, /added already/i);

  const dupEmail = await callApi(LOCAL_CTX, 'POST', `/api/providers/${(second.body as typeof account).id}/email`, { email: 'one@example.org' });
  assert.equal(dupEmail.status, 409);
  assert.match((dupEmail.body as { error: string }).error, /another account/i);

  const dupEdit = await callApi(LOCAL_CTX, 'POST', `/api/providers/${(second.body as typeof account).id}`, { email: 'ONE@example.org' });
  assert.equal(dupEdit.status, 409);
  assert.match((dupEdit.body as { error: string }).error, /another account/i);

  // Removing the account frees its email so it can be added again cleanly.
  assert.equal((await callApi(LOCAL_CTX, 'POST', `/api/providers/${(second.body as typeof account).id}/delete`)).status, 200);
  assert.equal((await post('two@example.org')).status, 200);
});

test('non-account providers reject duplicate agent, URL, or endpoint+key configurations', async () => {
  const add = (body: Record<string, unknown>) => callApi(LOCAL_CTX, 'POST', '/api/providers', body);
  // ACP agent
  assert.equal((await add({ kind: 'acp', agent: 'kiro' })).status, 200);
  assert.equal((await add({ kind: 'acp', agent: 'kiro' })).status, 400);
  // Ollama URL (normalized trailing slash & case)
  assert.equal((await add({ kind: 'ollama', baseUrl: 'http://127.0.0.1:11434' })).status, 200);
  assert.equal((await add({ kind: 'ollama', baseUrl: 'HTTP://127.0.0.1:11434/' })).status, 400);
  assert.equal((await add({ kind: 'ollama', baseUrl: 'http://127.0.0.1:11435' })).status, 200);
  // OpenRouter key
  assert.equal((await add({ kind: 'openrouter', key: 'OPENROUTER_API_KEY' })).status, 200);
  assert.equal((await add({ kind: 'openrouter', key: 'OPENROUTER_API_KEY' })).status, 400);
  assert.equal((await add({ kind: 'openrouter', key: 'OPENROUTER_TEAM_KEY' })).status, 200);
  // Custom Anthropic endpoint: same URL + key is rejected; same URL + different key is allowed
  assert.equal((await add({ kind: 'anthropic', baseUrl: 'https://llm.example.com/v1', key: 'CUSTOM_A' })).status, 200);
  assert.equal((await add({ kind: 'anthropic', baseUrl: 'https://LLM.EXAMPLE.COM/', key: 'CUSTOM_A' })).status, 400);
  assert.equal((await add({ kind: 'anthropic', baseUrl: 'https://llm.example.com', key: 'CUSTOM_B' })).status, 200);
});

test('clearDuplicateAccountLogin only removes an Antigravity token when its email matches', async () => {
  const { clearDuplicateAccountLogin, getProvider } = await import('./providers.ts');
  const tokDir = path.join(dir, '.gemini', 'antigravity-cli');
  const tokFile = path.join(tokDir, 'antigravity-oauth-token');
  fs.mkdirSync(tokDir, { recursive: true });
  fs.writeFileSync(tokFile, JSON.stringify({ id_token_email: 'dup@example.org', access_token: 'fake' }));
  const agy = getProvider('antigravity');
  assert.equal(await clearDuplicateAccountLogin(agy, null, 'other@example.org'), false);
  assert.equal(fs.existsSync(tokFile), true);
  assert.equal(await clearDuplicateAccountLogin(agy, null, 'DUP@example.org'), true);
  assert.equal(fs.existsSync(tokFile), false);
});
