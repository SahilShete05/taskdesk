// Settings › Passwords and keys › Keys › Show and Copy on the phone apps: the phone listener lets the reveal through to
// the same route as the web (routes/secrets.ts), so the same rules hold: only a key that fills at once, never for an
// agent, and the answer is not kept for a repeat (idempotency.ts). The apps ask for face, fingerprint or the device
// code before they call it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createECDH } from 'node:crypto';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mobilesecrets-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
process.env.TASKDESK_MODE = 'server';
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { mobileHandler, mobileToken } = await import('./mobile.ts');
const { callApi } = await import('./tools.ts');
const { keptBytes } = await import('./idempotency.ts');
const { putSecret } = await import('./secrets.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { setPhoneKey } = await import('./sitelogins.ts');
type Ctx = import('./ctx.ts').Ctx;
type LocalCtx = (req: http.IncomingMessage, ctx: Ctx) => Promise<Ctx>;

/** The phone listener in front of the real routes (callApi runs them in process, as the phone's person). */
async function phone(localCtx?: LocalCtx) {
  const api = async (ctx: Ctx, req: http.IncomingMessage, res: http.ServerResponse, url: URL) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>) : undefined;
    const r = await callApi(ctx, (req.method ?? 'GET') as 'GET' | 'POST', url.pathname, body);
    res.writeHead(r.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(r.body));
  };
  const server = http.createServer(mobileHandler(api, () => {}, async () => undefined, localCtx));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = async (p: string, body: unknown, key?: string) => {
    const r = await fetch(base + p, { method: 'POST', body: JSON.stringify(body), headers: { authorization: `Bearer ${mobileToken()}`, 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) } });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  return { post, close: () => server.close() };
}

test('the phone shows a key that fills at once, like the web, and nothing of it is kept for a repeat', async () => {
  putSecret('', { name: 'EXAMPLE_API_KEY', value: 'example-value-123' });
  const p = await phone();
  try {
    const r = await p.post('/api/secrets/reveal', { name: 'EXAMPLE_API_KEY' }, 'reveal:example-1');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.value, 'example-value-123');
    assert.equal(keptBytes(), 0);
    // A key that does not exist: the route's own answer.
    assert.equal((await p.post('/api/secrets/reveal', { name: 'NO_SUCH_KEY' })).status, 404);
    // A key at "Asks you" opens only on a device that holds its vault, never through the server: refused here too.
    const key = createECDH('prime256v1');
    key.generateKeys();
    setPhoneKey('', key.getPublicKey().toString('base64'), undefined);
    putSecret('', { name: 'EXAMPLE_ASKS_KEY', value: 'asks-value-456', level: 'approval' });
    const asks = await p.post('/api/secrets/reveal', { name: 'EXAMPLE_ASKS_KEY' });
    assert.equal(asks.status, 403);
    assert.equal(JSON.stringify(asks.body).includes('asks-value-456'), false);
  } finally {
    p.close();
  }
});

test('an agent never reveals a key, on any way in', async () => {
  const r = await callApi({ ...LOCAL_CTX, via: 'task-1' }, 'POST', '/api/secrets/reveal', { name: 'EXAMPLE_API_KEY' });
  assert.equal(r.status, 403);
});

test('a local agent using the shared phone token is not the person: reveal is refused', async () => {
  putSecret('', { name: 'EXAMPLE_AGENT_KEY', value: 'agent-value-789' });
  let looked = 0;
  const p = await phone(async (_req, ctx) => {
    looked++;
    return { ...ctx, via: 'task-1' };
  });
  try {
    const r = await p.post('/api/secrets/reveal', { name: 'EXAMPLE_AGENT_KEY' });
    assert.equal(looked, 1, 'the local lookup ran for the loopback request');
    assert.equal(r.status, 403);
    assert.equal(JSON.stringify(r.body).includes('agent-value-789'), false);
  } finally {
    p.close();
  }
});
