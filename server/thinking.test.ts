import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChatEvent } from './store.ts';
import { THINK_MAX, capThought, liveThought, runningThought, thinkingEvent } from './thinking.ts';
import { THINKING_TOOL, toolArgs, toolItem } from '../web/toolitem.ts';

const store = await import('./store.ts');
const runner = await import('./runner.ts');
const { Updates } = await import('./antigravity.ts');
const { thoughtText } = await import('./agentloop.ts');
const { trailOf } = await import('./bugreport.ts');
const { slimEvents } = await import('./mobile.ts');

test('a thought that still runs is not a chat row; a finished one is', () => {
  assert.equal(liveThought(runningThought()), true);
  assert.equal(liveThought({ ...runningThought(), item: { type: 'reasoning', status: 'running' }, result: 'partial' }), true);
  assert.equal(liveThought({ kind: 'tool', name: 'Thinking', act: 'think', running: true }), true, 'the phone says running while there is no result');
  const done = thinkingEvent('Looked it up.', 3000)!;
  assert.equal(liveThought(done), false);
  assert.equal(liveThought(thinkingEvent('Ok.')!), false, 'a short finished thought stays');
  assert.equal(liveThought({ ...runningThought(), status: 'interrupted' }), false);
  assert.equal(liveThought({ kind: 'tool', name: 'Read', act: 'read', running: true }), false);
});

test('a thought is a step: "Thought for 3s" or "Thought", its text only opened, cut at the cap', () => {
  const ev = thinkingEvent('  Check the tests first.\n', 3200)!;
  assert.equal(ev.name, THINKING_TOOL);
  assert.equal(ev.result, 'Check the tests first.');
  assert.deepEqual(JSON.parse(ev.input), { ms: 3200 });
  const item = toolItem(ev);
  assert.deepEqual([item.act, item.label, item.labelKey, item.labelVars], ['think', 'Thought for 3s', 'Thought for {time}', { time: '3s' }]);
  assert.equal(toolItem(thinkingEvent('x')!).label, 'Thought', 'no time: just "Thought"');
  assert.equal(toolItem(thinkingEvent('x', 200)!).label, 'Thought', 'under half a second reads as no time');
  assert.equal(toolItem(thinkingEvent('x', NaN)!).label, 'Thought');
  assert.deepEqual(toolArgs(ev).args, [], 'no arguments when opened');
  assert.ok(!item.label.includes('Check'), 'never the text on the closed line');
  for (const empty of ['', '   ', null, undefined, 3]) assert.equal(thinkingEvent(empty), null);
  const long = capThought('word '.repeat(10_000));
  assert.ok(long.length <= THINK_MAX + 2 && long.endsWith('\n…'));
  assert.equal(capThought('a\r\nb'), 'a\nb');
});

test('fuzz: capThought never passes the cap, never splits a surrogate pair', () => {
  let seed = 5;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const parts = ['a', ' ', '\n', '😀', 'ü', '\r\n', 'xyz '];
  for (let i = 0; i < 400; i++) {
    const t = Array.from({ length: Math.floor(rnd() * 400) }, () => parts[Math.floor(rnd() * parts.length)]).join('');
    const max = 1 + Math.floor(rnd() * 300);
    const c = capThought(t, max);
    assert.ok(c.length <= max + 2, `${c.length} > ${max}`);
    assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(c), 'no lone high surrogate');
  }
});

test("Claude Code: a thinking block becomes a step before the text, timed by its stream; an empty one shows nothing", () => {
  const t = store.createTask({ prompt: 'x', cwd: '/tmp', model: 'm' });
  const run = { outcome: {} } as Parameters<typeof runner.handleMessage>[2];
  const msg = (content: unknown[]) => ({ type: 'assistant', parent_tool_use_id: null, message: { content } }) as never;
  const stream = (event: unknown) => ({ type: 'stream_event', parent_tool_use_id: null, event }) as never;
  runner.handleMessage(t.id, stream({ type: 'content_block_start', index: 0, content_block: { type: 'thinking' } }), run, new Map());
  run.thinking!.from -= 4000;
  runner.handleMessage(t.id, stream({ type: 'content_block_stop', index: 0 }), run, new Map());
  runner.handleMessage(t.id, msg([{ type: 'thinking', thinking: 'The user wants X.', signature: 's' }, { type: 'text', text: 'Done.' }]), run, new Map());
  runner.handleMessage(t.id, msg([{ type: 'thinking', thinking: '', signature: 's' }, { type: 'redacted_thinking', data: 'zz' }]), run, new Map());
  const evs = store.getEvents(t.id);
  assert.deepEqual(evs.map((e) => e.kind), ['tool', 'assistant']);
  const step = evs[0] as Extract<ChatEvent, { kind: 'tool' }>;
  assert.equal(step.result, 'The user wants X.');
  assert.equal(step.label, 'Thought for 4s');
  assert.equal(run.thinking, undefined);
});

test("Codex: a reasoning item is a thinking step, timed from its start", () => {
  const t = store.createTask({ prompt: 'x', cwd: '/tmp', model: 'm' });
  const ev = (type: string, item: unknown) => ({ type, item }) as never;
  const steps = new Map<string, string>();
  runner.handleCodexEvent(t.id, { id: 'codex' } as never, ev('item.started', { id: 'r1', type: 'reasoning', text: '' }), {} as never, steps);
  runner.handleCodexEvent(t.id, { id: 'codex' } as never, ev('item.completed', { id: 'r1', type: 'reasoning', text: '**Planning**\n\nRead the config.' }), {} as never, steps);
  runner.handleCodexEvent(t.id, { id: 'codex' } as never, ev('item.completed', { id: 'r1', type: 'reasoning', text: 'again' }), {} as never, steps);
  runner.handleCodexEvent(t.id, { id: 'codex' } as never, ev('item.completed', { id: 'r2', type: 'reasoning', text: '  ' }), {} as never, steps);
  const evs = store.getEvents(t.id).filter((e) => e.kind === 'tool') as Extract<ChatEvent, { kind: 'tool' }>[];
  assert.equal(evs.length, 1, 'once per item; an empty one shows nothing');
  assert.equal(evs[0].result, '**Planning**\n\nRead the config.');
  assert.equal(evs[0].act, 'think');
});

test('Codex: a file change step runs until its item completes, then completes or fails', () => {
  const t = store.createTask({ prompt: 'x', cwd: '/tmp', model: 'm' });
  const ev = (type: string, item: unknown) => ({ type, item }) as never;
  const row = (id: string) => (store.getEvents(t.id).find((e) => e.id === id) as Extract<ChatEvent, { kind: 'tool' }> | undefined)!;
  const steps = new Map<string, string>();
  const change = (id: string, status: string) => ({ id, type: 'file_change', status, changes: [{ path: 'a.ts', kind: 'update' }] });
  // The app-server mapper gives a started fileChange the SDK's "completed" status; item.started is still running.
  runner.handleCodexEvent(t.id, { id: 'codex' } as never, ev('item.started', change('fc1', 'completed')), {} as never, steps);
  const first = store.getEvents(t.id).find((e) => e.kind === 'tool')!;
  assert.deepEqual([row(first.id).status, row(first.id).isError], ['running', false]);
  runner.handleCodexEvent(t.id, { id: 'codex' } as never, ev('item.completed', change('fc1', 'failed')), {} as never, steps);
  assert.deepEqual([row(first.id).status, row(first.id).isError], ['failed', true]);
  runner.handleCodexEvent(t.id, { id: 'codex' } as never, ev('item.started', change('fc2', 'completed')), {} as never, steps);
  const second = store.getEvents(t.id).find((e) => e.kind === 'tool' && e.id !== first.id)!;
  assert.equal(row(second.id).status, 'running');
  runner.handleCodexEvent(t.id, { id: 'codex' } as never, ev('item.completed', change('fc2', 'completed')), {} as never, steps);
  assert.deepEqual([row(second.id).status, row(second.id).isError], ['completed', false]);
});

test('ACP: thought chunks become one step before the text or step that follows', () => {
  const out: string[] = [];
  const u = new Updates({ text: (t) => out.push(`text ${t}`), tool: (_id, ev) => out.push(`tool ${ev.name}`), context: () => {}, thought: (t) => out.push(`thought ${t}`) });
  const chunk = (kind: string, text: string) => u.on({ sessionUpdate: kind, content: { type: 'text', text } });
  chunk('agent_thought_chunk', 'Look at ');
  chunk('agent_thought_chunk', 'the tests.');
  chunk('agent_message_chunk', 'I will run them.');
  chunk('agent_thought_chunk', 'They pass.');
  u.on({ sessionUpdate: 'tool_call', toolCallId: 'c1', name: 'run_command', kind: 'execute', status: 'in_progress', rawInput: { CommandLine: 'npm test' } });
  chunk('agent_thought_chunk', 'Last thought.');
  u.flush();
  assert.deepEqual(out, ['thought Look at the tests.', 'text I will run them.', 'thought They pass.', 'tool Bash', 'thought Last thought.']);
});

test("the loop: a model's readable reasoning, plain or in reasoning_details; encrypted ones have none", () => {
  assert.equal(thoughtText({ reasoning: ' plan it ', reasoningDetails: [{ type: 'reasoning.text', text: 'other' }] }), 'plan it');
  assert.equal(thoughtText({ reasoning: '', reasoningDetails: [{ type: 'reasoning.summary', summary: 'A' }, { type: 'reasoning.encrypted', data: 'xx' }, { type: 'reasoning.text', text: 'B' }] }), 'A\n\nB');
  assert.equal(thoughtText({ reasoningDetails: [null, 3, { type: 'reasoning.encrypted', data: 'x' }] }), '');
});

test('thinking stays out of bug reports; the phones get it cut', () => {
  const t = store.createTask({ prompt: 'x', cwd: '/tmp', model: 'm' });
  store.addEvent(t.id, thinkingEvent('secret plan '.repeat(2000), 1000)!);
  store.addEvent(t.id, { kind: 'tool', name: 'Bash', summary: 'ls', input: '{"command":"ls"}', result: '' });
  const trail = trailOf(store.getEvents(t.id)).join('\n');
  assert.ok(!/Thinking|secret plan/.test(trail), trail);
  assert.match(trail, /tool Bash/);
  const slim = slimEvents(store.getEvents(t.id))[0] as { result?: string; act?: string; kv?: unknown[] };
  assert.equal(slim.act, 'think');
  assert.ok(slim.result!.length <= 8001);
  assert.deepEqual(slim.kv, []);
});
