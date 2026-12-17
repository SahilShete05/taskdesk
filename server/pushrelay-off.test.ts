// TASKDESK_PUSH_RELAY=off: no request to the push relay for phones that registered before it was turned off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

const RELAY = 'https://relay.example.com/api/taskdesk-push/v1';
process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pushrelay-off-'));
process.env.TASKDESK_PUSH_RELAY = RELAY;
for (const k of ['TASKDESK_SECRET_APNS_KEY', 'TASKDESK_APNS_KEY', 'TASKDESK_APNS_KEY_FILE', 'TASKDESK_SECRET_FCM_KEY', 'TASKDESK_FCM_KEY', 'TASKDESK_FCM_KEY_FILE', 'TASKDESK_PUSH_RELAY_BUNDLE', 'TASKDESK_PUSH_RELAY_FCM_PROJECT', 'TASKDESK_MESH_CONTROL']) {
  delete process.env[k];
}

const relayRequests: string[] = [];
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith(RELAY)) throw new Error(`unexpected request to ${url}`);
  relayRequests.push(`${init?.method ?? 'GET'} ${url.slice(RELAY.length) || '/'}`);
  if (!init?.method) return Response.json({ topic: 'com.example.taskdesk', fcm: 'example-taskdesk' });
  if (url.endsWith('/register')) return Response.json({ ok: true, handle: 'handle-1'.padEnd(24, 'x'), secret: 's'.repeat(32) });
  return Response.json({ ok: true });
}) as typeof fetch;

const { canDeliver, notifyTest, pushConfigured, registerPhone, removeDevice } = await import('./push.ts');

test('TASKDESK_PUSH_RELAY=off sends no requests to the relay for previously registered devices', async () => {
  const token = 'f2'.repeat(32);
  const { device } = await registerPhone({ token, env: 'production', name: 'iPhone', bundle: 'com.example.taskdesk', key: randomBytes(32).toString('base64') }, 'ivy');
  assert.ok(device.relay);

  try {
    process.env.TASKDESK_PUSH_RELAY = 'off';
    relayRequests.length = 0;

    assert.equal(canDeliver(device), false);
    assert.equal(pushConfigured(), false);
    assert.deepEqual(await notifyTest('ivy'), { sent: 0, devices: 1, configured: false });
    removeDevice(token);
    assert.deepEqual(relayRequests, []);
  } finally {
    process.env.TASKDESK_PUSH_RELAY = RELAY;
  }
});
