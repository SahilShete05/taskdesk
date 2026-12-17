// A send interrupted by a service stop: the outbox item becomes failed/unsure and the conversation's draft that was
// left in "sending" is marked failed with the same "Not sure it went out" error instead of blocking Send.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-crash-sending-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_INBOX_SYNC = 'off';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_KIT_SECRETS = 'file';

const inbox = await import('./inbox.ts');
const out = await import('./inboxsend.ts');

test('a restart during a send fails the stuck thread draft with the outbox error', async () => {
  const src = inbox.addSource(null, { channel: 'email', account: 'me@example.com', connector: 'google-crash' }).source;
  const t = inbox.upsertThread(null, { source: src.id, ext: 'crash1', people: ['Ann'], messages: [{ id: 'c1', from: 'Ann', at: 1000, text: 'Hi' }] });
  const key = 'crash-probe-1';
  await out.createSend(null, { key, kind: 'reply', thread: t.id, body: { text: 'Was sending when it crashed.' } });
  // The send had started: requestSend saved the draft as sending, and fire saved the outbox item as sending.
  inbox.requestSend(null, t.id, 'Was sending when it crashed.');
  const d = out.readOut(null);
  d.items.find((i) => i.id === key)!.state = 'sending';
  fs.writeFileSync(path.join(dir, 'data', 'inbox-out.json'), JSON.stringify(d));
  // Restart: caches empty, startOutbox settles the interrupted send.
  out.resetOutboxCache();
  inbox.resetInboxCache();
  out.startOutbox({ send: async () => ({ ok: false, error: 'should not run' }) }, { timer: false });
  await new Promise((r) => setImmediate(r));

  const failed = out.readOut(null).items.find((i) => i.id === key)!;
  const after = inbox.findThread(null, t.id)!;
  assert.equal(after.draft?.state, 'failed', 'the draft is no longer stuck in sending');
  assert.equal(after.draft?.error, failed.error);
});
