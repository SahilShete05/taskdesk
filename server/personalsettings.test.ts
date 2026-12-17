// Settings › Sessions on the phone apps: GET/POST /api/settings/personal (routes/settings.ts) and the dictation
// choices at GET /api/speech/prefs (routes/speech.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-personalsettings-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
fs.mkdirSync(path.join(dir, 'Source', 'proj'), { recursive: true });

const { getSettings } = await import('./settings.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');

type View = { smartOrder: boolean; bots: boolean; onlyMine: boolean; sameTask: boolean; quietFyi: boolean; fullContext: boolean; agentTodos: string; defaultFolder: string | null; routeMode: string; fallback: { by: string; order: string[] }; useMac: string; macTasks: number | null; captchaOnComputer: boolean; memory: string; features: Record<string, boolean>; gitSeen: boolean; inboxUsed: boolean; clipboard: boolean; doneWindow?: string };

test('GET /api/settings/personal reads the switches with their defaults', async () => {
  const r = await callApi(LOCAL_CTX, 'GET', '/api/settings/personal');
  assert.equal(r.status, 200);
  const { routeMode, fallback, useMac, macTasks, captchaOnComputer, memory, features, gitSeen, inboxUsed, clipboard, ...switches } = r.body as View;
  assert.deepEqual(switches, { smartOrder: false, bots: true, onlyMine: false, sameTask: false, quietFyi: true, fullContext: false, agentTodos: 'ask', defaultFolder: null, todoStyle: 'simple', doneWindow: '14d' });
  assert.deepEqual({ routeMode, useMac, macTasks, captchaOnComputer }, { routeMode: 'balanced', useMac: 'off', macTasks: 3, captchaOnComputer: true });
  assert.ok(fallback && (fallback.by === 'order' || fallback.by === 'room') && Array.isArray(fallback.order));
  assert.deepEqual({ memory, features, gitSeen, inboxUsed, clipboard }, { memory: 'taskdesk', features: {}, gitSeen: false, inboxUsed: false, clipboard: true });
});

test('Agents may use the clipboard: the phone reads it here and changes it only through its own route', async () => {
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { clipboard: false })).status, 400, 'not a /personal switch');
  const off = await callApi(LOCAL_CTX, 'POST', '/api/settings/clipboard', { on: false });
  assert.equal(off.status, 200);
  assert.equal((off.body as { clipboard: boolean }).clipboard, false);
  assert.equal(((await callApi(LOCAL_CTX, 'GET', '/api/settings/personal')).body as View).clipboard, false);
  await callApi(LOCAL_CTX, 'POST', '/api/settings/clipboard', { on: true });
  assert.equal(getSettings(null).clipboard, true);
});

test('POST /api/settings/personal saves one switch at a time and answers the whole view', async () => {
  for (const key of ['smartOrder', 'bots', 'onlyMine', 'sameTask', 'quietFyi', 'fullContext'] as const) {
    const was = ((await callApi(LOCAL_CTX, 'GET', '/api/settings/personal')).body as View)[key];
    const r = await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { [key]: !was });
    assert.equal(r.status, 200, key);
    assert.equal((r.body as View)[key], !was, key);
    assert.equal(getSettings(null)[key], !was, key);
  }
});

test('POST /api/settings/personal refuses anything else', async () => {
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', {})).status, 400);
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { smartOrder: true, bots: true })).status, 400, 'one at a time');
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { smartOrder: 'yes' })).status, 400);
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { name: 'Kim' })).status, 400, 'only the listed settings');
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { onboarded: true })).status, 400);
});

test('AI providers and Your computer: Automatic, the subscriptions order and where tasks run, one at a time', async () => {
  const post = (body: Record<string, unknown>) => callApi(LOCAL_CTX, 'POST', '/api/settings/personal', body);
  assert.equal(((await post({ routeMode: 'quality' })).body as View).routeMode, 'quality');
  assert.equal(getSettings(null).routeMode, 'quality');
  assert.equal((await post({ routeMode: 'fast' })).status, 400);
  const fb = (await post({ fallback: { by: 'room', order: ['codex', 'claude'] } })).body as View;
  assert.equal(fb.fallback.by, 'room');
  assert.equal((await post({ fallback: { by: 'sometimes' } })).status, 400);
  assert.equal((await post({ fallback: 'room' })).status, 400);
  assert.equal(((await post({ useMac: 'prefer' })).body as View).useMac, 'prefer');
  assert.equal((await post({ useMac: 'always' })).status, 400);
  assert.equal(((await post({ macTasks: 5 })).body as View).macTasks, 5);
  assert.equal(((await post({ macTasks: null })).body as View).macTasks, null);
  assert.equal((await post({ macTasks: 0 })).status, 400);
  assert.equal((await post({ macTasks: 2.5 })).status, 400);
  assert.equal(((await post({ captchaOnComputer: false })).body as View).captchaOnComputer, false);
  assert.equal((await post({ captchaOnComputer: 'no' })).status, 400);
  // The web's own route keeps saving them as before.
  const web = await callApi(LOCAL_CTX, 'POST', '/api/settings', { useMac: 'busy' });
  assert.equal(web.status, 200);
  assert.equal(getSettings(null).useMac, 'busy');
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings', { routeMode: 'nope' })).status, 400);
});

test('the default folder is a folder in the home folder, or none', async () => {
  const set = await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { defaultFolder: path.join(dir, 'Source', 'proj') });
  assert.equal(set.status, 200);
  assert.equal((set.body as View).defaultFolder, '~/Source/proj');
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { defaultFolder: '/nonexistent/folder' })).status, 400);
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { defaultFolder: 7 })).status, 400);
  const none = await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { defaultFolder: null });
  assert.equal((none.body as View).defaultFolder, null);
});

test('GET /api/speech/prefs answers the dictation choices and the app language', async () => {
  const r = await callApi(LOCAL_CTX, 'GET', '/api/speech/prefs');
  assert.equal(r.status, 200);
  const b = r.body as { prefs: { languages: string[]; words: unknown[]; snippets: unknown[] }; appLanguage: string };
  assert.deepEqual(b.prefs.languages, []);
  assert.ok(Array.isArray(b.prefs.words) && Array.isArray(b.prefs.snippets));
  assert.ok(b.appLanguage === 'en' || b.appLanguage === 'de');
  const saved = await callApi(LOCAL_CTX, 'POST', '/api/speech/prefs', { languages: ['de', 'en'] });
  assert.deepEqual((saved.body as { prefs: { languages: string[] } }).prefs.languages, ['de', 'en']);
});

test('Memory and Optional features from the phone: the mode, and the feature switches merged', async () => {
  const post = (body: Record<string, unknown>) => callApi(LOCAL_CTX, 'POST', '/api/settings/personal', body);
  assert.equal(((await post({ memory: 'off' })).body as View).memory, 'off');
  assert.equal(getSettings(null).memory, 'off');
  assert.equal((await post({ memory: 'everything' })).status, 400);
  assert.equal(((await post({ memory: 'taskdesk' })).body as View).memory, 'taskdesk');
  assert.deepEqual(((await post({ features: { inbox: true } })).body as View).features, { inbox: true });
  // Merged with what is set; unknown names and non-booleans drop.
  assert.deepEqual(((await post({ features: { developer: false, nope: true, passwords: 'yes' } })).body as View).features, { developer: false, inbox: true });
  assert.deepEqual(getSettings(null).features, { developer: false, inbox: true });
  assert.equal((await post({ features: true })).status, 400);
  assert.equal((await post({ features: ['inbox'] })).status, 400);
});

test('the phone saves Show done ones (doneWindow) through /personal', async () => {
  const r = await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { doneWindow: '7d' });
  assert.equal(r.status, 200);
  assert.equal((r.body as View).doneWindow, '7d');
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { doneWindow: '3d' })).status, 400);
  await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { doneWindow: '14d' });
});
