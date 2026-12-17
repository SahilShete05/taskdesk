// Login grants: an open request stays in the person's list however many newer ones ended (only ended ones are capped).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-logingrants-'));
process.env.TASKDESK_KIT_SECRETS = 'file';
const sl = await import('./sitelogins.ts');

test('an open login request survives 25 newer ended ones; ended ones keep the last 20', () => {
  const ask = (taskId: string, site: string) => sl.requestLogin({ person: 'alice', taskId, taskTitle: taskId, reason: 'sign in', site, host: site, vaults: ['v1'] }, Date.now()).grant;
  const open = ask('t-old', 'example.com');
  for (let i = 0; i < 25; i++) sl.denyLogin('alice', ask(`t-${i}`, `s${i}.example`).id, 'phone');
  const grants = sl.loginGrantsOf('alice');
  assert.ok(grants.some((g) => g.id === open.id));
  assert.equal(grants.length, 21);
});
