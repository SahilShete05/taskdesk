// The orchestrator sees the taskdesk tools the agent called: the chat hides them, so without the list it sent the
// agent back to "call set_title" after it had (a live Claude engine test, 06.12.2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-toolcalls-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { taskdeskTools } = await import('./tools.ts');
const { transcript } = await import('./runner.ts');
const { argsLine, noteToolCall, toolCallsOf, forgetToolCalls, clearToolCallsCache } = await import('./toolcalls.ts');

test('argsLine: one short line', () => {
  assert.equal(argsLine({ title: 'Hi' }), '{"title":"Hi"}');
  const long = argsLine({ text: 'x'.repeat(500) });
  assert.equal(long.length, 160);
  assert.ok(long.endsWith('…'));
  assert.equal(argsLine(undefined), '{}');
});

test('ask_user and report_done are not kept (their own events show them); the list is capped', () => {
  noteToolCall('t1', 'ask_user', {}, false);
  noteToolCall('t1', 'report_done', {}, false);
  assert.equal(toolCallsOf('t1').length, 0);
  for (let i = 0; i < 40; i++) noteToolCall('t1', 'set_title', { title: String(i) }, false, i);
  const all = toolCallsOf('t1');
  assert.equal(all.length, 30);
  assert.equal(all[0].args, '{"title":"10"}');
  assert.equal(toolCallsOf('t1', 35).length, 5);
  forgetToolCalls('t1');
  assert.equal(toolCallsOf('t1').length, 0);
});

test('a set_title call shows in the orchestrator transcript, in its place by time', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  store.addEvent(t.id, { kind: 'user', text: 'Set the title, then report done.', by: 'person', mode: 'continue' } as never);
  const setTitle = taskdeskTools(t.id, () => ({ ask: null, done: null })).find((d) => d.name === 'set_title')!;
  const r = await setTitle.handler({ title: 'Engine test' });
  assert.ok(!r.isError);
  await new Promise((ok) => setTimeout(ok, 5));
  store.addEvent(t.id, { kind: 'done', summary: 'Done.', links: [], media: [] } as never);
  const lines = transcript(t.id).split('\n');
  const at = lines.findIndex((l) => l.startsWith('[agent tool] taskdesk set_title {"title":"Engine test"}'));
  assert.ok(at > 0, lines.join('\n'));
  assert.ok(lines[at + 1].startsWith('[agent reports done]'), 'before the done report');
});

test('tool calls persist durably across a service restart and scrub secrets', async () => {
  const t = store.createTask({ prompt: 'restart test', cwd: dir, model: 'opus' });
  const now = Date.now();
  store.addEvent(t.id, { kind: 'user', text: 'Run checks', by: 'person', mode: 'continue' } as never);
  noteToolCall(t.id, 'schedule', { cron: '0 9 * * *', token: 'super-secret-value', note: 'Bearer abcdef1234567890' }, false, now + 1);
  // Simulate service restart: drop in-memory cache without touching disk.
  clearToolCallsCache();
  const restored = toolCallsOf(t.id);
  assert.equal(restored.length, 1);
  assert.equal(restored[0].name, 'schedule');
  assert.ok(!restored[0].args.includes('super-secret-value'), 'secret key scrubbed');
  assert.ok(!restored[0].args.includes('abcdef1234567890'), 'bearer token scrubbed');
  assert.ok(restored[0].args.includes('[hidden]'), 'redaction marker shown');
  const tr = transcript(t.id);
  assert.ok(tr.includes('[agent tool] taskdesk schedule'), 'restored tool call appears in transcript');
  // Deleting the task cleans up the persisted toolcalls file too.
  const file = path.join(dir, 'data', 'toolcalls', `${t.id}.jsonl`);
  assert.ok(fs.existsSync(file), 'toolcalls file written to disk');
  store.deleteTask(t.id);
  assert.ok(!fs.existsSync(file), 'toolcalls file removed on deleteTask');
});
