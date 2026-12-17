// Removing a provider (routes/accounts.ts) puts everyone who had it as default back on Automatic, not only the admin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-removeddefault-'));
process.env.HOME = dir;
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.TASKDESK_MODE = 'server';
fs.mkdirSync(process.env.TASKDESK_DATA, { recursive: true });
const person = (id: string, admin: boolean, port: number) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin, git: { name: id, email: `${id}@example.com` }, gateway: { port }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(process.env.TASKDESK_DATA, 'people.json'), JSON.stringify({ people: [person('ann', true, 7400), person('bob', false, 7401), person('cal', false, 7402)] }));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const { callApi } = await import('./tools.ts');
const as = (id: string) => ({ person: id, actor: { kind: 'person' as const, person: id } });
const useOf = async (id: string) => ((await callApi(as(id), 'GET', '/api/providers?fast=1')).body as { use: { provider: string; model: string } }).use;

test('a provider an admin removes is nobody’s default any more', async () => {
  assert.equal((await callApi(as('ann'), 'POST', '/api/providers', { kind: 'openrouter' })).status, 200);
  for (const id of ['ann', 'bob']) assert.equal((await callApi(as(id), 'POST', '/api/use', { provider: 'openrouter', model: 'z-ai/glm-5' })).status, 200);
  assert.equal((await callApi(as('cal'), 'POST', '/api/use', { provider: 'claude', model: 'sonnet' })).status, 200);
  assert.equal((await callApi(as('ann'), 'POST', '/api/providers/openrouter/delete')).status, 200);
  assert.equal((await useOf('ann')).provider, 'auto');
  assert.equal((await useOf('bob')).provider, 'auto');
  assert.deepEqual(await useOf('cal'), { provider: 'claude', model: 'sonnet' });
});
