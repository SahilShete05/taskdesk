import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mpv-data-'));
process.env.TASKDESK_DATA = data;
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-mpv-work-')));
fs.writeFileSync(path.join(work, 'page.html'), '<html><head></head><body><img src="a.png"></body></html>');
fs.writeFileSync(path.join(work, 'a.png'), 'png');
const { localBrowserUrlFor } = await import('./localbrowser.ts');
const { mobileHandler, mobileToken } = await import('./mobile.ts');
const { createTask, updateTask } = await import('./store.ts');
after(() => {
  fs.rmSync(data, { recursive: true, force: true });
  fs.rmSync(work, { recursive: true, force: true });
});

test("the phone's web view opens a task's files without the bearer token; the API still needs it", async () => {
  const url = localBrowserUrlFor({ id: 't', cwd: work }, 'page.html');
  let apiCalls = 0;
  const server = http.createServer(mobileHandler(async () => void apiCalls++, () => {}, async () => undefined));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const page = await fetch(base + url);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy') ?? '', /^sandbox /);
    assert.equal(await (await fetch(base + url.replace('page.html', 'a.png'))).text(), 'png');
    assert.equal((await fetch(`${base}/local-browser/AAAAAAAAAAAAAAAAAAAAAA/page.html`)).status, 404);
    assert.equal((await fetch(`${base}/api/tasks`)).status, 401);
    assert.equal(apiCalls, 0);
  } finally {
    server.close();
  }
});

test('the phone apps up to 0.5.0 still get the pages: as `previews`, all at /preview/ addresses', async () => {
  fs.writeFileSync(path.join(work, 'offer.pdf'), '%PDF-1.4');
  const t = createTask({ prompt: 'x', cwd: work, model: 'opus' });
  updateTask(t.id, { localBrowserPages: [{ url: localBrowserUrlFor({ id: t.id, cwd: work }, 'offer.pdf'), label: 'Offer', at: 1 }] });
  const server = http.createServer(mobileHandler(async () => {}, () => {}, async () => undefined));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const [task] = (await (await fetch(`${base}/api/tasks`, { headers: { authorization: `Bearer ${mobileToken()}` } })).json()) as { previews: { url: string }[] }[];
    assert.match(task.previews[0].url, /^\/preview\//);
    const page = await (await fetch(base + task.previews[0].url, { headers: { 'sec-fetch-dest': 'document' } })).text();
    assert.match(page, /\/preview\/[\w-]+\/_taskdesk\/pdfjs/, "the PDF viewer's own files too");
  } finally {
    server.close();
  }
});
