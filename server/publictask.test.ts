// Internal task fields (publictask.ts) never leave the service: not in GET /api/tasks/<id>, the list, the archive,
// an agent's `api` result, a live message or the phone listener's task. A guard fails when Task gets a new token-like
// field that is not listed as internal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-publictask-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_PEOPLE_HOME = path.join(dir, 'home');
const person = (id: string, name: string) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false, git: { name, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann'), person('bob', 'Bob')] }));

const store = await import('./store.ts');
const { callApi } = await import('./tools.ts');
const { INTERNAL_TASK_FIELDS, publicTask, toWire } = await import('./publictask.ts');
const { slimTask } = await import('./tasklist.ts');

const SECRET = 'S3CRET_mcp_token_0123456789abcdefghijklmnopqrstuv';
const ctx = (p: string) => ({ person: p, actor: { kind: 'person' as const, person: p } });
const agent = (p: string, taskId: string) => ({ person: p, actor: { kind: 'agent' as const, taskId, person: p } });

function relayed(owner = 'bob') {
  const t = store.createTask({ prompt: 'x', cwd: path.join(dir, 'home', `td-${owner}`), model: 'opus', owner });
  store.updateTask(t.id, { relay: { unit: 'u', offset: 1, pending: [], at: 1, run: {}, engine: { kind: 'codex' }, token: SECRET }, judgingStop: 123456 });
  assert.equal(store.getTask(t.id)!.relay?.token, SECRET, 'the runner still has it');
  return store.getTask(t.id)!;
}
const clean = (body: unknown, what: string) => {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  assert.ok(!text.includes(SECRET), `${what} carries the token`);
  assert.ok(!text.includes('"relay"'), `${what} carries relay`);
  assert.ok(!text.includes('"judgingStop"'), `${what} carries judgingStop`);
};

test('GET /api/tasks/<id> leaves the internal fields out, for the owner, another person and an agent', async () => {
  const t = relayed();
  for (const c of [ctx('bob'), ctx('ann'), agent('ann', 'other')]) {
    const r = await callApi(c, 'GET', `/api/tasks/${t.id}`);
    if (r.status === 404) continue; // not readable for this person on this setup: nothing to leak either
    assert.equal(r.status, 200);
    assert.equal((r.body as { id: string }).id, t.id);
    clean(r.body, `GET /api/tasks/<id> as ${c.person}`);
  }
});

test('the list and the archive pages leave them out', async () => {
  const t = relayed();
  for (const q of ['', '?archived=none']) {
    const r = await callApi(ctx('bob'), 'GET', `/api/tasks${q}`);
    assert.equal(r.status, 200);
    assert.ok((r.body as { id: string }[]).some((x) => x.id === t.id));
    clean(r.body, `GET /api/tasks${q}`);
  }
  store.updateTask(t.id, { status: 'archived', archivedAt: Date.now() });
  const page = await callApi(ctx('bob'), 'GET', '/api/tasks/archive');
  assert.equal(page.status, 200);
  assert.ok((page.body as { total: number }).total >= 1);
  const counts = await callApi(ctx('bob'), 'GET', '/api/tasks/archive?counts=1&limit=1');
  assert.equal(counts.status, 200);
  assert.ok((counts.body as { mine: number }).mine >= 1);
  assert.equal('tasks' in (counts.body as object), false);
  store.updateTask(t.id, { status: 'working' });
  const next = await callApi(ctx('bob'), 'GET', '/api/tasks/archive?counts=1');
  assert.equal((next.body as { mine: number }).mine, (counts.body as { mine: number }).mine - 1);
  clean(page.body, 'the archive page');
});

test('a live message of the task leaves them out (what the WebSocket sends)', () => {
  const sent: unknown[] = [];
  const off = store.onChange((m) => sent.push(m));
  try {
    relayed();
  } finally {
    off?.();
  }
  const withTask = sent.filter((m) => (m as { type?: string }).type === 'task');
  assert.ok(withTask.length > 0);
  assert.ok(withTask.some((m) => JSON.stringify(m).includes(SECRET)), 'the store emits the whole task');
  for (const m of withTask) clean(toWire(m), 'the live message');
  clean(toWire(withTask), 'a batch of live messages');
});

test("the phone listener's task (slim row, also a copy with extra fields) leaves them out", () => {
  const t = relayed();
  clean(toWire(slimTask(t)), 'the slim row');
  clean(toWire({ ...t, preview: { url: 'x' } }), 'a copy of the whole task');
  clean(toWire({ tasks: [t], next: null }), 'a page of tasks');
});

test('publicTask keeps everything else and does not touch objects that are not tasks', () => {
  const t = relayed();
  const p = publicTask(t) as Record<string, unknown>;
  for (const k of Object.keys(t)) if (!(INTERNAL_TASK_FIELDS as readonly string[]).includes(k)) assert.deepEqual(p[k], (t as unknown as Record<string, unknown>)[k], k);
  assert.ok(store.getTask(t.id)!.relay, 'the stored task is unchanged');
  const notTask = { relay: { token: 'x' }, id: 'a' };
  assert.equal(publicTask(notTask), notTask);
});

test('half an emoji in a saved text goes out as U+FFFD, the rest unchanged', async () => {
  const saved = '😀 \\ud83d \ud83d';
  const sent = '😀 \\ud83d \ufffd';
  const live: unknown[] = [];
  const off = store.onChange((m) => live.push(m));
  const t = store.createTask({ prompt: saved, title: saved, cwd: path.join(dir, 'home', 'td-bob'), model: 'opus', owner: 'bob' });
  off?.();
  store.addEvent(t.id, { kind: 'user', text: saved, by: 'person', mode: 'continue' });
  const get = async (url: string) => (await callApi(ctx('bob'), 'GET', url)).body;
  const texts = (list: unknown) => (list as { id: string; title: string; prompt: string }[]).filter((x) => x.id === t.id).map((x) => [x.title, x.prompt]);

  assert.deepEqual(texts(await get('/api/tasks?archived=none')), [[sent, sent]], 'the list');
  assert.deepEqual(((await get(`/api/tasks/${t.id}/events`)) as { text: string }[]).map((e) => e.text), [sent], 'the chat');
  assert.deepEqual(texts(live.map((m) => (JSON.parse(toWire(m)) as { task: unknown }).task)), [[sent, sent]], 'the live message');
  store.updateTask(t.id, { status: 'archived', archivedAt: Date.now() });
  assert.deepEqual(texts(((await get('/api/tasks/archive')) as { tasks: unknown }).tasks), [[sent, sent]], 'the archive page');
  assert.equal(store.getTask(t.id)!.title, saved, 'the saved text stays');
});

test('guard: every Task field whose type names a token, secret, password or key is internal', () => {
  const src = fs.readFileSync(new URL('./store.ts', import.meta.url), 'utf8');
  const start = src.indexOf('export type Task = {');
  assert.ok(start >= 0, 'Task type found');
  // The type's body up to its closing brace at depth 0, without comments.
  let depth = 0;
  let end = start;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) {
      end = i;
      break;
    }
  }
  const body = src
    .slice(src.indexOf('{', start) + 1, end)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  // Top-level fields: `name?: type;` at depth 0 of the body.
  const fields: { name: string; decl: string }[] = [];
  depth = 0;
  let cur = '';
  for (const ch of body) {
    if (ch === '{' || ch === '(' || ch === '[' || ch === '<') depth++;
    if (ch === '}' || ch === ')' || ch === ']' || ch === '>') depth--;
    if (ch === ';' && depth === 0) {
      const m = cur.trim().match(/^([A-Za-z_$][\w$]*)\??\s*:/);
      if (m) fields.push({ name: m[1], decl: cur.trim() });
      cur = '';
    } else cur += ch;
  }
  assert.ok(fields.length > 50, `parsed ${fields.length} fields`);
  const secretish = /token|secret|password|passwd|bearer|api_?key|credential|private_?key/i;
  // contextUsed etc. count tokens in comments only; comments are gone, so a hit is a real field or type member.
  const leaking = fields.filter((f) => secretish.test(f.decl) && !(INTERNAL_TASK_FIELDS as readonly string[]).includes(f.name)).map((f) => f.name);
  assert.deepEqual(leaking, [], 'add the field to INTERNAL_TASK_FIELDS in publictask.ts (or rename it if it holds no secret)');
  assert.ok(fields.some((f) => f.name === 'relay'), 'relay is still a Task field');
});
