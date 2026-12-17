// An agent may hand the server browser only a file every local user may read (cdpmux.ts publicFile). Chrome runs as
// the service's user, so DOM.setFileInputFiles with any local path would put a file only the service can read (its
// tokens, a teammate's task folder) into a file input of a site the agent chose, and the next submit uploads it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

// A folder every local user may search, as publicFile requires of every folder above the file. os.tmpdir() is not
// one on a Mac: it is the per-user $TMPDIR (/var/folders/…/T, mode 0700), so a file meant as public would be refused.
const publicTmp = () => fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'cdpfile-'));

class FakeChrome {
  sent: { method: string; params?: Record<string, unknown> }[] = [];
  private listeners: ((s: string) => void)[] = [];
  on(ev: string, fn: (s: string) => void) {
    if (ev === 'message') this.listeners.push(fn);
    return this;
  }
  send(s: string) {
    const m = JSON.parse(s) as { id: number; method: string; params?: Record<string, unknown>; sessionId?: string };
    this.sent.push({ method: m.method, params: m.params });
    const result = m.method === 'Target.attachToBrowserTarget' ? { sessionId: 'browser-1' } : {};
    setImmediate(() => this.listeners.forEach((fn) => fn(JSON.stringify({ id: m.id, result, ...(m.sessionId ? { sessionId: m.sessionId } : {}) }))));
  }
}

test('an agent cannot put a private local file into a page\'s file input; Taskdesk itself still can', async () => {
  const { CdpMux } = await import('./cdpmux.ts');
  const chrome = new FakeChrome();
  const mux = new CdpMux(chrome as unknown as ConstructorParameters<typeof CdpMux>[0]);
  const answers: { id: number; error?: { message: string } }[] = [];
  const agent = await mux.addClient('agent', (t) => answers.push(JSON.parse(t)));
  const own = await mux.addClient('internal', () => {});
  agent.sessions.add('s-1');
  mux.targets.set('s-1', 'tab-1');
  own.sessions.add('s-2');
  const params = { files: ['/srv/taskdesk/data/secret-token'], backendNodeId: 7 };
  mux.fromClient(agent, JSON.stringify({ id: 1, method: 'DOM.setFileInputFiles', params, sessionId: 's-1' }));
  mux.fromClient(own, JSON.stringify({ id: 2, method: 'DOM.setFileInputFiles', params, sessionId: 's-2' }));
  await until('both calls answered or forwarded', () => answers.some((a) => a.id === 1) && chrome.sent.some((s) => s.method === 'DOM.setFileInputFiles'));
  const reached = chrome.sent.filter((s) => s.method === 'DOM.setFileInputFiles');
  assert.equal(reached.length, 1, `the agent's local file reached Chrome (${reached.length} calls forwarded)`);
  assert.ok(answers.find((a) => a.id === 1)?.error, 'the agent gets an error answer');
});

test('publicFile: only files every local user may read', async () => {
  const { publicFile } = await import('./cdpmux.ts');
  const dir = publicTmp();
  fs.chmodSync(dir, 0o755);
  const open = path.join(dir, 'logo.png');
  const closed = path.join(dir, 'token');
  fs.writeFileSync(open, 'x');
  fs.chmodSync(open, 0o644);
  fs.writeFileSync(closed, 'x');
  fs.chmodSync(closed, 0o600);
  const hidden = path.join(dir, 'private');
  fs.mkdirSync(hidden, { mode: 0o700 });
  const inHidden = path.join(hidden, 'a.png');
  fs.writeFileSync(inHidden, 'x');
  fs.chmodSync(inHidden, 0o644);
  const link = path.join(dir, 'link.png');
  fs.symlinkSync(closed, link);
  try {
    assert.equal(publicFile(open), true);
    assert.equal(publicFile(closed), false, 'a 0600 file');
    assert.equal(publicFile(inHidden), false, 'a readable file in a 0700 folder');
    assert.equal(publicFile(link), false, 'a link to a private file');
    assert.equal(publicFile('logo.png'), false, 'a relative path');
    assert.equal(publicFile(dir), false, 'a folder');
    assert.equal(publicFile(path.join(dir, 'missing')), false);
    assert.equal(publicFile(42), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an agent may upload a file every local user may read', async () => {
  const { CdpMux } = await import('./cdpmux.ts');
  const chrome = new FakeChrome();
  const mux = new CdpMux(chrome as unknown as ConstructorParameters<typeof CdpMux>[0]);
  const answers: { id: number; error?: { message: string } }[] = [];
  const agent = await mux.addClient('agent', (t) => answers.push(JSON.parse(t)));
  agent.sessions.add('s-1');
  mux.targets.set('s-1', 'tab-1');
  const dir = publicTmp();
  fs.chmodSync(dir, 0o755);
  const file = path.join(dir, 'logo.png');
  fs.writeFileSync(file, 'x');
  fs.chmodSync(file, 0o644);
  try {
    mux.fromClient(agent, JSON.stringify({ id: 1, method: 'DOM.setFileInputFiles', params: { files: [file], backendNodeId: 7 }, sessionId: 's-1' }));
    await until('the call reached Chrome', () => chrome.sent.some((s) => s.method === 'DOM.setFileInputFiles'));
    assert.equal(answers.find((a) => a.id === 1)?.error, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the page gets a copy: a path swapped after the check still uploads what was checked', async () => {
  const { CdpMux } = await import('./cdpmux.ts');
  const chrome = new FakeChrome();
  const mux = new CdpMux(chrome as unknown as ConstructorParameters<typeof CdpMux>[0]);
  const answers: { id: number; error?: { message: string } }[] = [];
  const agent = await mux.addClient('agent', (t) => answers.push(JSON.parse(t)));
  agent.sessions.add('s-1');
  mux.targets.set('s-1', 'tab-1');
  const dir = publicTmp();
  fs.chmodSync(dir, 0o755);
  const file = path.join(dir, 'logo.png');
  const secret = path.join(dir, 'secret');
  fs.writeFileSync(file, 'public');
  fs.chmodSync(file, 0o644);
  fs.writeFileSync(secret, 'secret', { mode: 0o600 });
  try {
    mux.fromClient(agent, JSON.stringify({ id: 1, method: 'DOM.setFileInputFiles', params: { files: [file], backendNodeId: 7 }, sessionId: 's-1' }));
    mux.fromClient(agent, JSON.stringify({ id: 2, method: 'Input.dispatchDragEvent', params: { type: 'drop', x: 1, y: 1, data: { items: [], files: [secret], dragOperationsMask: 1 } }, sessionId: 's-1' }));
    await until('answered', () => chrome.sent.some((s) => s.method === 'DOM.setFileInputFiles') && answers.some((a) => a.id === 2));
    const sent = (chrome.sent.find((s) => s.method === 'DOM.setFileInputFiles')!.params!.files as string[])[0];
    assert.notEqual(sent, file, 'Chrome got the agent\'s own path');
    fs.rmSync(file);
    fs.symlinkSync(secret, file);
    assert.equal(fs.readFileSync(sent, 'utf8'), 'public');
    assert.equal(path.basename(sent), 'logo.png');
    assert.ok(answers.find((a) => a.id === 2)?.error, 'a drop of a private file is refused');
    assert.ok(!chrome.sent.some((s) => s.method === 'Input.dispatchDragEvent'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an agent cannot set where downloads are saved: the call is answered and never reaches Chrome; Taskdesk itself still can', async () => {
  const { CdpMux } = await import('./cdpmux.ts');
  const chrome = new FakeChrome();
  const mux = new CdpMux(chrome as unknown as ConstructorParameters<typeof CdpMux>[0]);
  const answers: { id: number; result?: unknown; error?: { message: string } }[] = [];
  const agent = await mux.addClient('agent', (t) => answers.push(JSON.parse(t)));
  const own = await mux.addClient('internal', () => {});
  agent.sessions.add('s-1');
  mux.targets.set('s-1', 'tab-1');
  const params = { behavior: 'allow', downloadPath: '/home/someone/.ssh' };
  mux.fromClient(agent, JSON.stringify({ id: 1, method: 'Browser.setDownloadBehavior', params }));
  mux.fromClient(agent, JSON.stringify({ id: 2, method: 'Page.setDownloadBehavior', params, sessionId: 's-1' }));
  mux.fromClient(own, JSON.stringify({ id: 3, method: 'Browser.setDownloadBehavior', params: { behavior: 'allowAndName', downloadPath: '/srv/downloads' } }));
  await until('answered and forwarded', () => answers.length === 2 && chrome.sent.some((s) => s.method === 'Browser.setDownloadBehavior'));
  const reached = chrome.sent.filter((s) => /DownloadBehavior$/.test(s.method));
  assert.equal(reached.length, 1, `the agent's folder reached Chrome (${reached.length} calls forwarded)`);
  assert.equal(reached[0].params?.downloadPath, '/srv/downloads');
  assert.ok(answers.every((a) => a.result && !a.error), 'a client that sets it while it connects keeps working');
});
