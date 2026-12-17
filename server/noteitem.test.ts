// Taskdesk's own lines on the server (web/noteitem.ts): set when an event is made or its text changes, filled in for
// old stored events when they are read, sent to the phones as they are, and a retry that counts up in one row.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-noteitem-'));
process.env.TASKDESK_DATA = dir;
const store = await import('./store.ts');
const { slimEvents } = await import('./mobile.ts');
type ChatEvent = import('./store.ts').ChatEvent;
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

const task = () => store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });

test('addEvent gives a status line, an error and a system message their item', () => {
  const t = task();
  const st = store.addEvent(t.id, { kind: 'status', text: 'The agent did not get your last message. Send it again.' }) as ChatEvent & { tone?: string; labelKey?: string };
  assert.deepEqual([st.labelKey, st.tone], ['The agent did not get your last message. Send it again.', 'warn']);
  const er = store.addEvent(t.id, { kind: 'error', text: 'API Error: 500' }) as ChatEvent & { tone?: string; labelKey?: string };
  assert.deepEqual([er.labelKey, er.tone], [undefined, 'danger']);
  const sys = store.addEvent(t.id, { kind: 'user', text: 'Continue where you stopped.', by: 'system', mode: 'continue' }) as ChatEvent & { tone?: string; labelKey?: string };
  assert.deepEqual([sys.labelKey, sys.tone], ['Continue where you stopped.', 'retry']);
  const mine = store.addEvent(t.id, { kind: 'user', text: 'Continue where you stopped.', by: 'person', mode: 'continue' }) as ChatEvent & { labelKey?: string };
  assert.equal(mine.labelKey, undefined, "the person's own words get no key");
  // An explicit tone where it is made wins over the table's.
  const explicit = store.addEvent(t.id, { kind: 'status', text: 'Taskdesk is choosing the folder…', tone: 'warn' }) as ChatEvent & { tone?: string };
  assert.equal(explicit.tone, 'warn');
});

test('normalizeEvent: an old stored status line gets its key, vars and tone; the stored event stays as it was', () => {
  const old = { id: 'o1', at: 1, kind: 'status', text: 'Codex: Rate limited. Trying again in 20 s (1/3).' } as ChatEvent;
  const n = store.normalizeEvent(old) as ChatEvent & { labelKey?: string; labelVars?: Record<string, string>; tone?: string; icon?: string };
  assert.equal(n.labelKey, '{provider}: {text} Trying again in {s} s ({tries}/{max}).');
  assert.deepEqual(n.labelVars, { provider: 'Codex', text: 'Rate limited.', s: '20', tries: '1', max: '3' });
  assert.deepEqual([n.tone, n.icon], ['retry', 'retry']);
  assert.equal((old as { labelKey?: string }).labelKey, undefined);
  assert.equal(store.normalizeEvent(n), n, 'already current: the same object');
  // A stored key of older rules is not kept.
  const stale = { ...old, labelKey: 'gone', labelVars: { x: '1' } } as ChatEvent;
  assert.equal((store.normalizeEvent(stale) as { labelKey?: string }).labelKey, '{provider}: {text} Trying again in {s} s ({tries}/{max}).');
  const unknown = store.normalizeEvent({ id: 'o2', at: 1, kind: 'status', text: 'Something new' } as ChatEvent) as { labelKey?: string; tone?: string };
  assert.deepEqual([unknown.labelKey, unknown.tone], [undefined, 'info']);
});

test('retryNote: the tries of one series count up in one row, a new series starts a new row', () => {
  const t = task();
  store.retryNote(t.id, 1, 'API Error: 529. Trying again in 30 s (1/3).');
  store.addEvent(t.id, { kind: 'user', text: 'The Claude Code process stopped unexpectedly. Check where you stopped and continue.', by: 'system', mode: 'continue' });
  store.retryNote(t.id, 2, 'API Error: 529. Trying again in 60 s (2/3).');
  let rows = store.getEvents(t.id).filter((e) => e.kind === 'status') as (ChatEvent & { text: string; labelVars?: Record<string, string> })[];
  assert.equal(rows.length, 1);
  assert.equal(rows[0].text, 'API Error: 529. Trying again in 60 s (2/3).');
  assert.deepEqual([rows[0].labelVars?.s, rows[0].labelVars?.tries], ['60', '2'], 'the key and vars follow the new text');
  store.retryNote(t.id, 1, 'API Error: 529. Trying again in 30 s (1/3).');
  rows = store.getEvents(t.id).filter((e) => e.kind === 'status') as typeof rows;
  assert.equal(rows.length, 2, 'a new series: a new row');
  // The stored file has the patch: read again from disk, still one row per series.
  const lines = fs.readFileSync(path.join(dir, 'events', `${t.id}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(lines.some((l) => l.patch && l.fields.text === 'API Error: 529. Trying again in 60 s (2/3).'));
});

test('the phones get the item of status lines, errors and system messages', () => {
  const t = task();
  store.addEvent(t.id, { kind: 'status', text: 'Taskdesk is choosing the folder…' });
  store.addEvent(t.id, { kind: 'error', text: 'The provider "x" of this task was removed. Pick another model: ⌘⇧M (⌘K → Model…).' });
  const slim = slimEvents(store.getEvents(t.id)) as (ChatEvent & { labelKey?: string; tone?: string; icon?: string })[];
  assert.deepEqual(slim.map((e) => [e.kind, e.tone, e.icon]), [['status', 'info', 'folder'], ['error', 'danger', 'danger']]);
  assert.ok(slim.every((e) => e.labelKey));
});

test('orchestrator notes, commands and compactions get their item (web/stepnote.ts): made, patched and read', () => {
  const t = task();
  type It = ChatEvent & { labelKey?: string; labelVars?: Record<string, string>; act?: string; sizeKey?: string; sizeVars?: Record<string, string> };
  const o = store.addEvent(t.id, { kind: 'orchestrator', action: 'answer', text: 'Yes.' }) as It;
  assert.deepEqual([o.labelKey, o.act], ['Orchestrator answered for you', 'orchestrator']);
  const c = store.addEvent(t.id, { kind: 'command', label: 'Run the tests', command: 'pnpm test', exitCode: null, where: 'mac', approvedBy: 'Alice' }) as It;
  assert.deepEqual([c.labelKey, c.labelVars], ['On the computer ({person}): {command}', { person: 'Alice', command: 'Run the tests' }]);
  const k = store.addEvent(t.id, { kind: 'compact', before: 150_000, trigger: 'auto' }) as It;
  assert.deepEqual([k.labelKey, k.sizeKey, k.sizeVars], ['Auto-compacted', '{n} tokens', { n: '150k' }]);
  store.patchEvent(t.id, k.id, { after: 20_000, summary: 'Kept: the plan.' });
  const k2 = store.getEvents(t.id).find((e) => e.id === k.id) as It;
  assert.deepEqual([k2.sizeKey, k2.sizeVars], ['{before} → {after} tokens', { before: '150k', after: '20k' }], 'the size after the compaction comes later');
  // An event stored before the item model gets it when read; one that has it stays the same object.
  const old = { id: 'x', at: 1, kind: 'compact', before: 80_000, after: 9_000, trigger: 'manual' } as ChatEvent;
  const n = store.normalizeEvent(old) as It;
  assert.deepEqual([n.labelKey, n.sizeVars], ['Compacted', { before: '80k', after: '9k' }]);
  assert.equal(store.normalizeEvent(n), n);
  // The phones get it as it is.
  const slim = slimEvents(store.getEvents(t.id)) as It[];
  assert.deepEqual(slim.filter((e) => e.kind !== 'status').map((e) => e.labelKey), ['Orchestrator answered for you', 'On the computer ({person}): {command}', 'Auto-compacted']);
});

test('activity rows get their item (web/activityitem.ts): made, patched, read and sent to the phones', () => {
  const t = task();
  type It = ChatEvent & { icon?: string; labelKey?: string; labelVars?: Record<string, string>; labelSubs?: Record<string, unknown>; whoKey?: string; whoVars?: Record<string, string> };
  const a = store.addEvent(t.id, { kind: 'activity', act: 'archive', text: 'Archived', who: 'by Alice' }) as It;
  assert.deepEqual([a.icon, a.labelKey, a.whoKey, a.whoVars], ['archive', 'Archived', 'by {name}', { name: 'Alice' }]);
  // A new text gets its new item; a key that no longer fits goes away.
  store.patchEvent(t.id, a.id, { text: 'Something new happened' });
  const a2 = store.getEvents(t.id).find((e) => e.id === a.id) as It;
  assert.deepEqual([a2.icon, a2.labelKey, a2.whoKey], ['archive', undefined, 'by {name}']);
  // An event stored before the item model gets it when read; one that has it stays the same object.
  const old = { id: 'x', at: 1, kind: 'activity', act: 'account', text: 'Account switched from a@example.com to b@example.com: usage limit' } as ChatEvent;
  const n = store.normalizeEvent(old) as It;
  assert.deepEqual([n.icon, n.labelKey, n.labelSubs], ['account', 'Account switched from {from} to {to}: {reason}', { reason: { key: 'usage limit' } }]);
  assert.equal(store.normalizeEvent(n), n);
  assert.equal((old as It).labelKey, undefined, 'the stored event stays as it was');
  const slim = slimEvents(store.getEvents(t.id)) as It[];
  assert.deepEqual(slim.filter((e) => e.kind === 'activity').map((e) => [e.icon, e.whoKey]), [['archive', 'by {name}']]);
});

test('slimEvents strips object action on status notes while keeping item.action and string action on orchestrator', () => {
  const t = task();
  store.addEvent(t.id, { kind: 'status', text: 'Out of credits. Switch the account or provider (⇧A) to go on.', action: { key: 'switchAccount' } });
  store.addEvent(t.id, { kind: 'orchestrator', action: 'continue', text: 'Go on.' });
  const slim = slimEvents(store.getEvents(t.id)) as (Record<string, unknown> & { kind: string; item?: { action?: { key?: string } } })[];
  const status = slim.find((e) => e.kind === 'status');
  const orch = slim.find((e) => e.kind === 'orchestrator');
  assert.ok(status);
  assert.equal('action' in status, false, 'top-level object action is stripped so older phone builds do not fail decoding');
  assert.deepEqual(status.item?.action, { key: 'switchAccount' }, 'structured action stays on item');
  assert.equal(orch?.action, 'continue', 'orchestrator string action is preserved');
});
