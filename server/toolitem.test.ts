// The item model of tool events on the server (web/toolitem.ts): set when an event is made or its call changes, filled
// in for old stored events when they are read, and sent slim to the phones (mobile.ts slimEvents).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-toolitem-'));
process.env.TASKDESK_DATA = dir;
const store = await import('./store.ts');
const { slimEvents } = await import('./mobile.ts');
type ChatEvent = import('./store.ts').ChatEvent;
type ToolEv = Extract<ChatEvent, { kind: 'tool' }>;

test('addEvent sets act, label and icon for every engine shape', () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  const bash = store.addEvent(t.id, { kind: 'tool', name: 'Bash', summary: 'npm test', input: JSON.stringify({ command: "bash -lc 'cd /w && npm test'" }) }) as ToolEv;
  assert.deepEqual([bash.act, bash.label, bash.icon, bash.labelKey, bash.labelVars], ['command', 'Ran a command', 'terminal', 'Ran a command', undefined]);
  const cua = store.addEvent(t.id, { kind: 'tool', name: 'mcp__cua_mac__run_steps', summary: '', input: JSON.stringify({ steps: [{ tool: 'click', args: { element_token: 's1:2', label: 'Bisheriges Finanzamt' } }] }) }) as ToolEv;
  assert.equal(cua.label, 'Clicked “Bisheriges Finanzamt”');
  assert.deepEqual(cua.source, { name: 'Computer' });
  const mcp = store.addEvent(t.id, { kind: 'tool', name: 'mcp__linear__create_issue', summary: '', input: '{}' }) as ToolEv;
  assert.deepEqual([mcp.act, mcp.icon, mcp.source], ['tool', 'plug', { name: 'Linear' }]);
});

test('patchEvent: a new input gives a new label, a result keeps it', () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  const ev = store.addEvent(t.id, { kind: 'tool', name: 'Edit', summary: '', input: '{}' }) as ToolEv;
  assert.equal(ev.label, 'Edited a file');
  store.patchEvent(t.id, ev.id, { input: JSON.stringify([{ path: '/w/a.ts', kind: 'add' }]) });
  let now = store.getEvents(t.id).find((e) => e.id === ev.id) as ToolEv;
  assert.equal(now.label, 'Created a.ts');
  store.patchEvent(t.id, ev.id, { result: 'ok', isError: true });
  now = store.getEvents(t.id).find((e) => e.id === ev.id) as ToolEv;
  assert.equal(now.label, 'Created a.ts');
  assert.equal(now.isError, true);
});

test('old stored events without a label get one when read (backfill), unchanged on disk', () => {
  const old = { id: 'o1', at: 1, kind: 'tool', name: 'mcp__chrome-devtools__click', summary: '{"uid":"3_12"}', input: '{\n  "uid": "3_12"\n}' } as unknown as ChatEvent;
  const read = store.normalizeEvent(old) as ToolEv;
  assert.equal(read.label, 'Clicked in the page', 'a uid alone is no name: it shows only in the opened step');
  assert.equal(read.act, 'browser');
  assert.equal((old as ToolEv).label, undefined, 'the stored event stays as it was');
  const current = { ...old, ...read } as ChatEvent;
  assert.equal(store.normalizeEvent(current), current, 'an event whose model is current is passed as it is');
  assert.equal(store.normalizeEvent(current), current, 'twice: the same (the item is worked out once per event)');
  const stale = { ...old, act: 'tool', labelKey: '{what}', labelVars: { what: 'Click' }, label: 'Click', icon: 'wrench' } as unknown as ChatEvent;
  const fresh = store.normalizeEvent(stale) as ToolEv;
  assert.deepEqual([fresh.label, fresh.labelKey, fresh.labelVars, fresh.act], ['Clicked in the page', 'Clicked in the page', undefined, 'browser'], 'a label from older rules is made again, stale vars dropped');
  assert.equal((stale as ToolEv).label, 'Click', 'the stored event stays as it was');
});

test('slimEvents: the phone gets the model, short args, the command and the output, not the input', () => {
  const evs = [
    { id: 'a', at: 1, kind: 'tool', name: 'Bash', summary: 'ls', input: JSON.stringify({ command: 'ls -la', description: 'List', blob: 'x'.repeat(5000) }), result: 'y'.repeat(5000), isError: false },
    { id: 'b', at: 2, kind: 'tool', name: 'Edit', summary: 'a.ts', input: JSON.stringify({ file_path: '/w/a.ts', old_string: 'a', new_string: 'b' }), added: 3, removed: 1 },
    { id: 'c', at: 3, kind: 'tool', name: 'TaskCreate', summary: '', input: JSON.stringify({ subject: 'A' }), result: 'Task #1 created' },
  ] as unknown as ChatEvent[];
  const [a, b, c] = slimEvents(evs) as Record<string, unknown>[];
  assert.equal(a.input, undefined);
  assert.equal(a.label, 'Ran a command');
  assert.equal(a.cmd, 'ls -la');
  assert.ok((a.kv as { v: string }[]).every((r) => r.v.length <= 240));
  assert.deepEqual((a.kv as unknown[])[0], { k: 'description', v: 'List' });
  assert.ok((a.result as string).length <= 1500);
  assert.equal(a.running, undefined);
  assert.equal(b.running, true, 'no result yet: still running');
  assert.deepEqual([b.added, b.removed, b.label, b.icon], [3, 1, 'Edited a.ts', 'pencil']);
  assert.equal(c.args, JSON.stringify({ subject: 'A' }), 'the step list keeps its input');
  assert.equal(c.kv, undefined);
});

test('slimEvents: a visual comes without its HTML (the phones open its page), a page card whole', () => {
  const evs = [
    { id: 'w', at: 1, kind: 'activity', act: 'widget', text: 'Made a visual: Plan', title: 'Plan', html: '<p>x</p>'.repeat(5000), url: '/preview/t/w' },
    { id: 'p', at: 2, kind: 'activity', act: 'page', text: 'Opened a page', url: 'https://example.com', label: 'Docs' },
  ] as unknown as ChatEvent[];
  const [w, p] = slimEvents(evs) as Record<string, unknown>[];
  assert.equal(w.html, undefined);
  assert.deepEqual([w.title, w.url, w.act], ['Plan', '/preview/t/w', 'widget']);
  // The typed item goes next to the older fields (shared/items/chatitem.ts); the rest is the event as it is.
  const { item, ...rest } = p as { item?: { type: string; url?: string } };
  assert.deepEqual(rest, evs[1]);
  assert.deepEqual([item?.type, item?.url], ['activity', 'https://example.com']);
  assert.equal((w.item as { type?: string }).type, 'activity');
});

test('slimEvents: every event gets its item, a step’s output as short as the phone’s result', () => {
  const evs = [
    { id: 'b', at: 1, kind: 'tool', name: 'Bash', summary: 'cat', input: '{"command":"cat big"}', result: 'x'.repeat(3000), isError: true, status: 'failed', exitCode: 2 },
    { id: 'm', at: 2, kind: 'mail', subject: 'old' },
  ] as unknown as ChatEvent[];
  const [b, m] = slimEvents(evs) as Record<string, unknown>[];
  const item = b.item as { type: string; status: string; exitCode: number; output: string; outputCut: boolean; command: string };
  assert.deepEqual([item.type, item.status, item.exitCode, item.command, item.outputCut], ['command', 'failed', 2, 'cat big', true]);
  assert.ok(item.output.length <= 1500);
  assert.equal(m.item, undefined, 'a kind no app shows has no item');
});
