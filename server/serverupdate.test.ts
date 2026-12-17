// Server updates from the app: the status file is read defensively, requests are checked and written as plain words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-srvupdate-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.TASKDESK_UPDATE_STATUS = path.join(dir, 'status.json');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';

const { channelOf, computerChannel, parseStatus, readRequest, requestUpdate, serverUpdate, setComputerChannel } = await import('./serverupdate.ts');

test('parseStatus: no file = not set up; odd values are dropped', () => {
  assert.deepEqual(parseStatus(null), { installed: false });
  assert.deepEqual(parseStatus('not json'), { installed: true });
  assert.deepEqual(
    parseStatus(JSON.stringify({ running: 'abc1234def5678', channel: 'trunk', auto: true, state: 'current', checkedAt: 1_800_000_000, message: 'ok' })),
    { installed: true, running: 'abc1234def56', channel: 'edge', auto: true, state: 'current', checkedAt: 1_800_000_000_000, message: 'ok' },
    'trunk, the old name, reads as edge',
  );
  assert.equal(parseStatus(JSON.stringify({ channel: 'beta' })).channel, 'beta');
  assert.equal(parseStatus(JSON.stringify({ channel: 'edge' })).channel, 'edge');
  assert.deepEqual(parseStatus(JSON.stringify({ running: '$(rm -rf /)', channel: 'nightly', auto: 'yes', state: 'weird' })), { installed: true });
});

test('parseStatus: while it waits, the working tasks and when it updates anyway', () => {
  const w = parseStatus(JSON.stringify({ state: 'waiting', working: 3, waitUntil: 1_800_000_600 }));
  assert.equal(w.working, 3);
  assert.equal(w.waitUntil, 1_800_000_600_000);
  // Only while it waits, and only sane numbers.
  assert.equal(parseStatus(JSON.stringify({ state: 'current', working: 3, waitUntil: 1_800_000_600 })).working, undefined);
  assert.equal(parseStatus(JSON.stringify({ state: 'waiting', working: -1, waitUntil: 'soon' })).working, undefined);
  assert.equal(parseStatus(JSON.stringify({ state: 'waiting', working: 1.5 })).working, undefined);
});

test('channelOf: stable, beta, edge; trunk is edge', () => {
  assert.equal(channelOf('stable'), 'stable');
  assert.equal(channelOf('beta'), 'beta');
  assert.equal(channelOf('edge'), 'edge');
  assert.equal(channelOf('trunk'), 'edge');
  assert.equal(channelOf('main'), undefined);
  assert.equal(channelOf(1), undefined);
});

test('readRequest: only now, stable|beta|edge (trunk = edge) and a boolean auto', () => {
  assert.deepEqual(readRequest({ now: true }), { now: true });
  assert.deepEqual(readRequest({ channel: 'stable', auto: false }), { channel: 'stable', auto: false });
  assert.deepEqual(readRequest({ channel: 'beta' }), { channel: 'beta' });
  assert.deepEqual(readRequest({ channel: 'trunk' }), { channel: 'edge' });
  assert.equal(typeof readRequest({}), 'string');
  assert.equal(typeof readRequest({ channel: 'main' }), 'string');
  assert.equal(typeof readRequest({ auto: 'off' }), 'string');
  assert.equal(typeof readRequest({ now: 1 }), 'string');
});

test('requestUpdate: writes the words the root script reads, `now` last', () => {
  const req = path.join(dir, 'req');
  requestUpdate({ channel: 'edge', auto: false }, req);
  assert.equal(fs.readFileSync(path.join(req, 'channel'), 'utf8'), 'edge\n');
  assert.equal(fs.readFileSync(path.join(req, 'auto'), 'utf8'), 'off\n');
  assert.equal(fs.readFileSync(path.join(req, 'now'), 'utf8'), 'settings\n');
  requestUpdate({ now: true }, req);
  assert.equal(fs.readFileSync(path.join(req, 'now'), 'utf8'), 'now\n');
  assert.deepEqual(fs.readdirSync(req).sort(), ['auto', 'channel', 'now']);
});

test('serverUpdate reads the live working count while waiting, including a real zero', () => {
  fs.writeFileSync(process.env.TASKDESK_UPDATE_STATUS!, JSON.stringify({ state: 'waiting', working: 42, message: '42 working' }));
  assert.equal(serverUpdate().working, 0);
  assert.equal(serverUpdate().message, undefined);
});

test('serverUpdate: a waiting request shows as pending', () => {
  fs.writeFileSync(process.env.TASKDESK_UPDATE_STATUS!, JSON.stringify({ channel: 'stable', auto: true }));
  assert.equal(serverUpdate().pending, undefined);
  requestUpdate({ now: true });
  assert.equal(serverUpdate().pending, true);
});

test('computer channel: read and written as one word, trunk reads edge, none without the file', () => {
  const file = path.join(dir, 'computer', 'update-channel');
  assert.equal(computerChannel(file), undefined);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'trunk\n');
  assert.equal(computerChannel(file), 'edge');
  setComputerChannel('beta', file);
  assert.equal(fs.readFileSync(file, 'utf8'), 'beta\n');
  assert.equal(computerChannel(file), 'beta');
  fs.writeFileSync(file, 'nightly\n');
  assert.equal(computerChannel(file), undefined);
});
