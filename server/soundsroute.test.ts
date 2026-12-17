import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-soundsroute-'));
process.env.TASKDESK_DATA = data;
const { Router } = await import('./routes/router.ts');
const { register } = await import('./routes/sounds.ts');
const { addSound } = await import('./sounds.ts');
import type { Ctx } from './ctx.ts';

/** One GET: its status and whether the body arrived whole, or how the connection ended. */
function get(port: number, p: string): Promise<{ status?: number; body?: string; error?: string }> {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: p }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('latin1') }));
      res.on('error', (e) => resolve({ status: res.statusCode, error: e.message }));
      res.on('aborted', () => resolve({ status: res.statusCode, error: 'aborted' }));
    });
    req.on('error', (e) => resolve({ error: e.message }));
  });
}

test('GET /api/sounds/:id: a sound file that cannot be read ends only that request, the server keeps answering', async () => {
  const wav = Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE'), Buffer.alloc(200)]);
  const badWav = Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE'), Buffer.alloc(200, 1)]);
  const good = addSound(wav, 'good.wav', 'alice', data);
  const bad = addSound(badWav, 'bad.wav', 'alice', data);
  // The stored file turns into a directory: the read stream fails with EISDIR after the headers went out.
  const file = path.join(data, 'sounds', `${bad.id}.bin`);
  fs.rmSync(file);
  fs.mkdirSync(file);

  const router = new Router();
  register(router);
  const server = http.createServer((req, res) => void router.handle({} as Ctx, req, res, new URL(req.url ?? '/', 'http://127.0.0.1')));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  try {
    const failed = await get(port, `/api/sounds/${bad.id}`);
    assert.ok(failed.error || failed.body === '', `the unreadable sound sends no audio (${JSON.stringify(failed)})`);
    const ok = await get(port, `/api/sounds/${good.id}`);
    assert.equal(ok.status, 200);
    assert.equal(ok.body, wav.toString('latin1'));
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(data, { recursive: true, force: true });
  }
});
