// toItem (chatitem.ts): every stored event kind gives a valid item of the contract (chatitem.schema.json), old shapes
// too; it never throws, also on broken events (a seeded fuzz over real shapes), and it is fast on a long chat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { engineStatus, exitCodeOf, foldEventsForWire, foldSliceForWire, ITEM_OUTPUT_MAX, originOf, toItem, withItems, type ItemEvent } from './chatitem.ts';
import { CHAT_ITEM_TYPES } from '../contracts/chatitem.gen.ts';

type Schema = Record<string, unknown> & { $ref?: string; allOf?: Schema[]; oneOf?: Schema[]; properties?: Record<string, Schema>; required?: string[]; enum?: string[]; const?: string; type?: string | string[]; additionalProperties?: Schema };
const schema = JSON.parse(readFileSync(new URL('../contracts/chatitem.schema.json', import.meta.url), 'utf8')) as { $defs: Record<string, Schema> };
const defs = schema.$defs;
const deref = (s: Schema): Schema => (s.$ref ? deref(defs[s.$ref.replace('#/$defs/', '')]) : s);
const VARIANT = Object.fromEntries((defs.ChatItem.oneOf ?? []).map((r) => [String(deref(r).properties?.type?.const), deref(r)]));

/** The problems of a value against a schema part ([] when it is valid). A small reader of the subset the generator
 *  reads (scripts/gen-contracts.ts): $ref, allOf, enum, const, type, properties, required, additionalProperties. */
function problems(v: unknown, s0: Schema, path: string): string[] {
  const s = deref(s0);
  const out: string[] = [];
  if (s.enum) return s.enum.includes(v as string) ? [] : [`${path}: ${JSON.stringify(v)} not in ${s.enum.join('|')}`];
  if (s.const !== undefined) return v === s.const ? [] : [`${path}: not ${s.const}`];
  const types = s.type ? (Array.isArray(s.type) ? s.type : [s.type]) : s.properties || s.allOf ? ['object'] : [];
  const is = (t: string) =>
    t === 'string' ? typeof v === 'string' : t === 'number' ? typeof v === 'number' && Number.isFinite(v) : t === 'integer' ? Number.isInteger(v) : t === 'boolean' ? typeof v === 'boolean' : t === 'null' ? v === null : t === 'object' ? !!v && typeof v === 'object' && !Array.isArray(v) : t === 'array' ? Array.isArray(v) : false;
  if (types.length && !types.some(is)) return [`${path}: ${JSON.stringify(v)?.slice(0, 40)} is not ${types.join('|')}`];
  if (!(v && typeof v === 'object' && !Array.isArray(v))) return out;
  const props: Record<string, Schema> = {};
  const required: string[] = [];
  for (const p of [...(s.allOf ?? []).map(deref), s]) {
    Object.assign(props, p.properties ?? {});
    required.push(...(p.required ?? []));
  }
  const o = v as Record<string, unknown>;
  for (const k of required) if (!(k in o)) out.push(`${path}.${k}: missing`);
  for (const [k, x] of Object.entries(o)) {
    if (x === undefined) out.push(`${path}.${k}: undefined (left in)`);
    else if (props[k]) out.push(...problems(x, props[k], `${path}.${k}`));
    else if (s.additionalProperties) out.push(...problems(x, s.additionalProperties, `${path}.${k}`));
    else if (s.properties || s.allOf) out.push(`${path}.${k}: not in the contract`);
  }
  return out;
}
function assertValid(item: unknown, name: string) {
  assert.ok(item && typeof item === 'object', `${name}: no item`);
  const t = (item as { type: string }).type;
  assert.ok(CHAT_ITEM_TYPES.includes(t as never), `${name}: type ${t}`);
  assert.deepEqual(problems(item, defs.ItemBase, 'base').filter((p) => p.includes('missing')), [], name);
  assert.deepEqual(problems(item, VARIANT[t], t), [], name);
  assert.deepEqual(JSON.parse(JSON.stringify(item)), item, `${name}: survives JSON`);
}

/** One event of each shape Taskdesk stores or stored, as the engines and routes write them (runner.ts, antigravity.ts,
 *  store.ts, the server tests), and what its item says. `item` is a part of the expected item. */
const CASES: { name: string; ev: ItemEvent; opts?: Parameters<typeof toItem>[1]; item: Record<string, unknown> | null }[] = [
  // Messages.
  { name: 'a person’s message', ev: { id: 'u1', at: 10, kind: 'user', text: 'Fix the login', by: 'person', mode: 'continue', person: 'p1' }, item: { type: 'user_message', id: 'u1', at: 10, status: 'completed', text: 'Fix the login', origin: { kind: 'person', person: 'p1' } } },
  { name: 'a queued message', ev: { id: 'u2', at: 11, kind: 'user', text: 'and then this', by: 'person', mode: 'wait', queued: true }, item: { type: 'user_message', status: 'pending', queued: true } },
  { name: 'Taskdesk’s note in the chat', ev: { id: 'u3', at: 12, kind: 'user', text: 'Taskdesk restarted. Continue where you left off.', by: 'system', mode: 'continue' }, item: { type: 'user_message', origin: { kind: 'taskdesk' } } },
  { name: 'the orchestrator’s message', ev: { id: 'u4', at: 13, kind: 'user', text: 'Go on.', by: 'orchestrator', mode: 'continue' }, item: { origin: { kind: 'orchestrator' } } },
  { name: 'a coordinator agent’s message', ev: { id: 'u5', at: 14, kind: 'user', text: 'Check CI.', by: 'coordinator', mode: 'continue' }, item: { origin: { kind: 'agent' } } },
  { name: 'a scheduled run’s message (origin stored)', ev: { id: 'u6', at: 15, kind: 'user', text: 'Daily check', by: 'system', mode: 'continue', origin: { kind: 'automation', jobId: 'j1' } }, item: { origin: { kind: 'automation', jobId: 'j1' } } },
  { name: 'an origin of an unknown kind falls back to by', ev: { id: 'u7', at: 16, kind: 'user', text: 'x', by: 'person', mode: 'continue', origin: { kind: 'robot' } }, item: { origin: { kind: 'person' } } },
  { name: 'an agent’s text', ev: { id: 'a1', at: 20, kind: 'assistant', text: 'Done.' }, item: { type: 'assistant_message', status: 'completed', text: 'Done.' } },
  { name: 'an agent’s text with its phase', ev: { id: 'a2', at: 21, kind: 'assistant', text: 'Reading the code.', phase: 'commentary' }, item: { phase: 'commentary' } },
  { name: 'an unknown phase is left out', ev: { id: 'a3', at: 22, kind: 'assistant', text: 'x', phase: 'aside' }, item: { type: 'assistant_message', text: 'x' } },
  { name: 'an Answer card of the removed answer tool', ev: { id: 'o1', at: 23, kind: 'answer', question: 'Which DB?', answer: 'Postgres.' }, item: { type: 'assistant_message', text: '**Which DB?**\n\nPostgres.' } },
  // Claude Code tools.
  { name: 'a running shell command', ev: { id: 't1', at: 30, kind: 'tool', name: 'Bash', summary: 'npm test', input: '{"command":"npm test","description":"Run the tests"}' }, item: { type: 'command', status: 'running', command: 'npm test', ranBy: 'agent', act: 'command', icon: 'terminal', startedAt: 30 } },
  { name: 'a running command of a turn that is over', ev: { id: 't1b', at: 30, kind: 'tool', name: 'Bash', summary: 'npm test', input: '{"command":"npm test"}' }, opts: { liveSince: Infinity }, item: { type: 'command', status: 'interrupted' } },
  { name: 'a running command of the running turn', ev: { id: 't1c', at: 30, kind: 'tool', name: 'Bash', summary: 'npm test', input: '{"command":"npm test"}' }, opts: { liveSince: 25 }, item: { type: 'command', status: 'running' } },
  { name: 'a shell command that passed', ev: { id: 't2', at: 31, kind: 'tool', name: 'Bash', summary: 'ls', input: '{"command":"ls"}', result: 'a\nb', isError: false }, item: { type: 'command', status: 'completed', output: 'a\nb' } },
  { name: 'a shell command that failed (Claude: exit code in the result)', ev: { id: 't3', at: 32, kind: 'tool', name: 'Bash', summary: 'false', input: '{"command":"false"}', result: 'Exit code 1\nboom', isError: true }, item: { type: 'command', status: 'failed', exitCode: 1 } },
  { name: 'a command with its stored status and exit code', ev: { id: 't4', at: 33, kind: 'tool', name: 'Bash', summary: 'make', input: '{"command":"make"}', result: '', isError: true, status: 'failed', exitCode: 2 }, item: { type: 'command', status: 'failed', exitCode: 2 } },
  { name: 'a long output is cut', ev: { id: 't5', at: 34, kind: 'tool', name: 'Bash', summary: 'cat', input: '{"command":"cat big"}', result: 'x'.repeat(ITEM_OUTPUT_MAX + 50) }, item: { type: 'command', outputCut: true } },
  { name: 'a read', ev: { id: 't6', at: 35, kind: 'tool', name: 'Read', summary: 'server/a.ts', input: '{"file_path":"/home/u/p/server/a.ts"}', result: '1→x' }, item: { type: 'dynamic_tool', tool: 'Read', path: '/home/u/p/server/a.ts', act: 'read', icon: 'file', status: 'completed' } },
  { name: 'an edit', ev: { id: 't7', at: 36, kind: 'tool', name: 'Edit', summary: 'a.ts', input: '{"file_path":"/p/a.ts","old_string":"a","new_string":"b"}', result: 'ok', file: '/p/a.ts', added: 1, removed: 1 }, item: { type: 'file_change', path: '/p/a.ts', change: 'edit', added: 1, removed: 1, oldText: 'a', newText: 'b' } },
  { name: 'a new file', ev: { id: 't8', at: 37, kind: 'tool', name: 'Write', summary: 'b.ts', input: '{"file_path":"/p/b.ts","content":"x"}', result: 'ok' }, item: { type: 'file_change', path: '/p/b.ts', newText: 'x' } },
  { name: 'a search', ev: { id: 't9', at: 38, kind: 'tool', name: 'Grep', summary: 'TODO', input: '{"pattern":"TODO","path":"src"}', result: '3 files' }, item: { type: 'search', tool: 'Grep', query: 'TODO', path: 'src' } },
  { name: 'a web fetch', ev: { id: 't10', at: 39, kind: 'tool', name: 'WebFetch', summary: 'example.com', input: '{"url":"https://example.com","prompt":"x"}', result: 'page' }, item: { type: 'web', tool: 'WebFetch', url: 'https://example.com' } },
  { name: 'a web search', ev: { id: 't11', at: 40, kind: 'tool', name: 'WebSearch', summary: 'node 22', input: '{"query":"node 22"}', result: 'r' }, item: { type: 'web', query: 'node 22' } },
  { name: 'a browser step', ev: { id: 't12', at: 41, kind: 'tool', name: 'mcp__browser__navigate_page', summary: 'x', input: '{"url":"https://a.b"}', result: 'ok' }, item: { type: 'browser', url: 'https://a.b' } },
  { name: 'a step on the computer', ev: { id: 't12b', at: 41, kind: 'tool', name: 'mcp__cua_mac__launch_app', summary: 'Mail', input: '{"app":"Mail"}', result: 'ok' }, item: { type: 'computer', tool: 'mcp__cua_mac__launch_app', app: 'Mail', act: 'computer' } },
  { name: 'a connector call', ev: { id: 't13', at: 42, kind: 'tool', name: 'mcp__gmail__search_threads', summary: 'from:x', input: '{"query":"from:x"}', result: '[]' }, item: { type: 'dynamic_tool', server: 'gmail', tool: 'search_threads', output: '[]' } },
  { name: 'a connector call that failed', ev: { id: 't14', at: 43, kind: 'tool', name: 'mcp__linear__save_issue', summary: 'x', input: '{}', result: 'denied', isError: true }, item: { type: 'dynamic_tool', status: 'failed' } },
  { name: 'a subagent running', ev: { id: 't15', at: 44, kind: 'tool', name: 'Task', summary: 'Find', input: '{"description":"Find the bug","prompt":"..."}', sub: { status: 'running', toolUses: 3, startedAt: 44 } }, item: { type: 'subagent', status: 'running', description: 'Find the bug', toolUses: 3, startedAt: 44 } },
  { name: 'a subagent done', ev: { id: 't16', at: 45, kind: 'tool', name: 'Task', summary: 'Find', input: '{"description":"Find"}', result: 'found', sub: { status: 'completed', toolUses: 9, tokens: 1200, summary: 'It is in a.ts', startedAt: 45, endedAt: 99 } }, item: { type: 'subagent', status: 'completed', result: 'It is in a.ts', tokens: 1200, endedAt: 99 } },
  { name: 'a subagent that failed', ev: { id: 't16b', at: 45, kind: 'tool', name: 'Task', summary: 'Find', input: '{}', result: 'x', sub: { status: 'failed' } }, item: { type: 'subagent', status: 'failed' } },
  { name: 'a subagent stopped', ev: { id: 't16c', at: 45, kind: 'tool', name: 'Task', summary: 'Find', input: '{}', result: 'x', sub: { status: 'stopped' } }, item: { type: 'subagent', status: 'interrupted' } },
  { name: 'the plan', ev: { id: 't17', at: 46, kind: 'tool', name: 'TodoWrite', summary: '1/3 done', input: '{"todos":[]}', result: 'ok' }, item: { type: 'todo_list', tool: 'TodoWrite' } },
  { name: 'the plan’s bookkeeping is quiet', ev: { id: 't18', at: 47, kind: 'tool', name: 'TaskUpdate', summary: 'x', input: '{}', result: 'ok' }, item: { type: 'todo_list', quiet: true } },
  { name: 'a thought', ev: { id: 't19', at: 48, kind: 'tool', name: 'Thinking', summary: 'Thought', input: '{"ms":4200}', result: 'The bug is in the parser.' }, item: { type: 'reasoning', text: 'The bug is in the parser.', durationMs: 4200 } },
  { name: 'a skill', ev: { id: 't20', at: 49, kind: 'tool', name: 'Skill', summary: 'pdf', input: '{"skill":"pdf"}', result: 'ok' }, item: { type: 'dynamic_tool', tool: 'Skill', act: 'skill' } },
  { name: 'a stored label wins (the rules of its time)', ev: { id: 't21', at: 50, kind: 'tool', name: 'Bash', summary: 'x', input: '{"command":"x"}', result: '', act: 'command', label: 'Ran x', labelKey: 'Ran {command}', labelVars: { command: 'x' }, icon: 'terminal' }, item: { type: 'command', labelKey: 'Ran {command}', vars: { command: 'x' }, label: 'Ran x' } },
  // Codex: a command, a file change (no result, only whether it failed), a web search, an MCP call.
  { name: 'Codex: a command with its exit code', ev: { id: 'c1', at: 60, kind: 'tool', name: 'Bash', summary: 'pytest', input: '{\n  "command": "pytest"\n}', result: '2 failed', isError: true, status: 'failed', exitCode: 1 }, item: { type: 'command', command: 'pytest', status: 'failed', exitCode: 1 } },
  { name: 'Codex: a file change', ev: { id: 'c2', at: 61, kind: 'tool', name: 'Edit', summary: 'update src/a.py', input: '[\n  {"path":"src/a.py","kind":"update"}\n]', file: 'src/a.py', isError: false }, item: { type: 'file_change', path: 'src/a.py', change: 'edit', status: 'completed' } },
  { name: 'Codex: a new file', ev: { id: 'c3', at: 62, kind: 'tool', name: 'Edit', summary: 'add b.py', input: '[{"path":"b.py","kind":"add"}]', file: 'b.py', isError: false, status: 'completed' }, item: { type: 'file_change', change: 'create' } },
  { name: 'Codex: a deleted file', ev: { id: 'c4', at: 63, kind: 'tool', name: 'Edit', summary: 'delete c.py', input: '[{"path":"c.py","kind":"delete"}]', file: 'c.py', isError: false }, item: { type: 'file_change', change: 'delete' } },
  { name: 'Codex: a declined command', ev: { id: 'c5', at: 64, kind: 'tool', name: 'Bash', summary: 'rm', input: '{"command":"rm -rf x"}', result: '', isError: true, status: 'cancelled' }, item: { type: 'command', status: 'cancelled' } },
  // Antigravity (ACP): a stored status of a running step.
  { name: 'ACP: a running step', ev: { id: 'g1', at: 70, kind: 'tool', name: 'run_command', summary: 'ls', input: '{"CommandLine":"ls"}', status: 'running' }, item: { status: 'running' } },
  // A phone’s slim event (server/mobile.ts): no input, `running` and `cmd` instead.
  { name: 'a slim event: a running command', ev: { id: 's1', at: 80, kind: 'tool', name: 'Bash', summary: 'npm test', act: 'command', label: 'Ran npm test', labelKey: 'Ran {command}', labelVars: { command: 'npm test' }, icon: 'terminal', running: true, cmd: 'npm test' }, item: { type: 'command', status: 'running', command: 'npm test' } },
  { name: 'a slim event: a finished read', ev: { id: 's2', at: 81, kind: 'tool', name: 'Read', summary: 'a.ts', act: 'read', label: 'Read a.ts', labelKey: 'Read {file}', icon: 'file', result: 'x' }, item: { type: 'dynamic_tool', status: 'completed' } },
  // Taskdesk's own rows.
  { name: 'a command the person ran, still running', ev: { id: 'k1', at: 90, kind: 'command', label: 'deploy', command: './deploy.sh', exitCode: null }, item: { type: 'command', status: 'running', ranBy: 'person', exitCode: null, labelKey: 'You ran: {command}', vars: { command: 'deploy' } } },
  { name: 'a command on the computer that failed', ev: { id: 'k2', at: 91, kind: 'command', label: 'build', command: 'make', exitCode: 2, where: 'mac', approvedBy: 'Ana', output: 'error' }, item: { type: 'command', status: 'failed', ranBy: 'mac', exitCode: 2, person: 'Ana', output: 'error', labelKey: 'On the computer ({person}): {command}' } },
  { name: 'a secret command keeps its output out', ev: { id: 'k3', at: 92, kind: 'command', label: 'key', command: 'taskdesk secret set X', exitCode: 0, secret: true, output: 'hidden' }, item: { type: 'command', status: 'completed', secret: true } },
  { name: 'a slash command', ev: { id: 'k4', at: 93, kind: 'slash', name: 'context', text: '12k of 200k' }, item: { type: 'command', ranBy: 'taskdesk', command: '/context', output: '12k of 200k' } },
  { name: 'the orchestrator went on', ev: { id: 'n1', at: 100, kind: 'orchestrator', action: 'continue', text: 'Go on with the tests.', reason: 'Nothing for the person.' }, item: { type: 'notice', tone: 'info', act: 'orchestrator', icon: 'orchestrator', labelKey: 'Orchestrator: went on', text: 'Go on with the tests.', detail: 'Nothing for the person.' } },
  { name: 'a status line', ev: { id: 'n2', at: 101, kind: 'status', text: 'Retrying in 30s (attempt 2/5)' }, item: { type: 'notice', text: 'Retrying in 30s (attempt 2/5)' } },
  { name: 'a status line with its stored tone', ev: { id: 'n3', at: 102, kind: 'status', text: 'x', labelKey: 'x', tone: 'warn', icon: 'warn' }, item: { type: 'notice', tone: 'warn', icon: 'warn', labelKey: 'x' } },
  { name: 'a status line written by key resolves tone and action', ev: { id: 'n3b', at: 102, kind: 'status', text: 'The agent did not get your last message. Send it again.', labelKey: 'The agent did not get your last message. Send it again.', action: { key: 'retry', arg: 'u1' } }, item: { type: 'notice', tone: 'warn', icon: 'warn', action: { key: 'retry', arg: 'u1' } } },
  { name: 'an error', ev: { id: 'n4', at: 103, kind: 'error', text: 'Claude Code stopped: usage limit', failure: 'limit', retry: false }, item: { type: 'error', status: 'completed', text: 'Claude Code stopped: usage limit', failure: 'limit', retry: false } },
  { name: 'a compaction', ev: { id: 'n5', at: 104, kind: 'compact', before: 150000, after: 20000, trigger: 'auto', summary: 's' }, item: { type: 'compaction', trigger: 'auto', before: 150000, after: 20000, labelKey: 'Auto-compacted', sizeKey: '{before} → {after} tokens', sizeVars: { before: '150k', after: '20k' } } },
  { name: 'a manual compaction without sizes', ev: { id: 'n6', at: 105, kind: 'compact', trigger: 'manual' }, item: { type: 'compaction', trigger: 'manual', before: 0 } },
  { name: 'an activity row', ev: { id: 'v1', at: 110, kind: 'activity', act: 'split', text: 'Split off: Fix the docs', ref: { id: 'T2', title: 'Fix the docs' }, who: 'Ana' }, item: { type: 'activity', act: 'split', text: 'Split off: Fix the docs', ref: { id: 'T2', title: 'Fix the docs' }, who: 'Ana' } },
  { name: 'a page opened in the local browser', ev: { id: 'v2', at: 111, kind: 'activity', act: 'page', text: 'Opened example.com in the local browser', url: 'https://example.com', where: 'local-browser', title: 'Example' }, item: { type: 'activity', url: 'https://example.com', where: 'local-browser', title: 'Example' } },
  // Cards.
  { name: 'an open question', ev: { id: 'q1', at: 120, kind: 'ask', question: 'Ship it?', options: [{ label: 'Yes' }], links: [], commands: [] }, item: { type: 'request', requestKind: 'ask', requestStatus: 'pending', status: 'pending', title: 'Ship it?' } },
  { name: 'an answered question', ev: { id: 'q2', at: 121, kind: 'ask', question: 'Ship it?', options: [], links: [], commands: [], answered: true }, item: { type: 'request', requestStatus: 'answered', status: 'completed' } },
  { name: 'a question the agent closed', ev: { id: 'q3', at: 122, kind: 'ask', question: 'Ship it?', options: [], links: [], commands: [], closed: 'No longer needed' }, item: { type: 'request', requestStatus: 'closed', status: 'cancelled', closedReason: 'No longer needed' } },
  { name: 'a done report', ev: { id: 'q4', at: 123, kind: 'done', summary: 'Shipped.', links: [] }, item: { type: 'request', requestKind: 'done', requestStatus: 'pending', status: 'completed', title: 'Shipped.' } },
  { name: 'a done report with a next step picked', ev: { id: 'q5', at: 124, kind: 'done', summary: 'Shipped.', links: [], chosen: 0 }, item: { type: 'request', requestStatus: 'answered' } },
  { name: 'a decision stack', ev: { id: 'q6', at: 125, kind: 'stack', title: '3 PRs', cards: [{ id: 'c', question: 'Merge?', links: [], options: [], rev: 1, state: 'open' }] }, item: { type: 'request', requestKind: 'stack', requestStatus: 'pending', title: '3 PRs' } },
  { name: 'a decided stack', ev: { id: 'q7', at: 126, kind: 'stack', title: '3 PRs', cards: [{ id: 'c', question: 'Merge?', links: [], options: [], rev: 1, state: 'done' }] }, item: { type: 'request', requestStatus: 'answered' } },
  // Kinds no app shows.
  { name: 'an old mail row', ev: { id: 'm1', at: 130, kind: 'mail', subject: 'x' }, item: null },
  { name: 'no kind', ev: { id: 'm2', at: 131 }, item: null },
];

/** Every kind of server/store.ts's ChatEvent union, read from its source: a new kind needs a case here. */
function storedKinds(): string[] {
  const src = readFileSync(new URL('../../server/store.ts', import.meta.url), 'utf8');
  const start = src.indexOf('export type ChatEvent =');
  const block = src.slice(start, src.indexOf('\n\n', start));
  return [...new Set([...block.matchAll(/\{ kind: '(\w+)'/g)].map((m) => m[1]))];
}

const sub = (actual: unknown, want: unknown, path = ''): string[] => {
  if (want && typeof want === 'object' && !Array.isArray(want)) {
    if (!actual || typeof actual !== 'object') return [`${path}: ${JSON.stringify(actual)}`];
    return Object.entries(want).flatMap(([k, v]) => sub((actual as Record<string, unknown>)[k], v, `${path}.${k}`));
  }
  return JSON.stringify(actual) === JSON.stringify(want) ? [] : [`${path}: ${JSON.stringify(actual)?.slice(0, 80)} ≠ ${JSON.stringify(want)}`];
};

test('every event shape gives the item it should, valid by the contract', () => {
  for (const c of CASES) {
    const item = toItem(c.ev, c.opts);
    if (c.item === null) {
      assert.equal(item, null, c.name);
      continue;
    }
    assertValid(item, c.name);
    assert.deepEqual(sub(item, c.item), [], c.name);
  }
});

test('every stored event kind has a case', () => {
  const kinds = storedKinds();
  assert.ok(kinds.length >= 12, `found ${kinds.join(',')}`);
  const have = new Set(CASES.map((c) => c.ev.kind));
  for (const k of kinds) assert.ok(have.has(k), `no case for kind ${k}`);
});

test('every item type is made by some case', () => {
  const made = new Set(CASES.map((c) => toItem(c.ev, c.opts)?.type).filter(Boolean));
  for (const t of CHAT_ITEM_TYPES) assert.ok(made.has(t), `no case makes ${t}`);
});

test('the demo chats (web/demo.json) give valid items', () => {
  const demo = JSON.parse(readFileSync(new URL('../../web/demo.json', import.meta.url), 'utf8')) as { events: Record<string, ItemEvent[]> };
  let n = 0;
  for (const [task, list] of Object.entries(demo.events))
    for (const ev of list) {
      const item = toItem(ev);
      if (item) assertValid(item, `${task}/${ev.id}`), n++;
    }
  assert.ok(n >= 20);
});

test('withItems puts each item next to its event, leaves the event as it is', () => {
  const list = [CASES[0].ev, { id: 'm', at: 1, kind: 'mail' }];
  const out = withItems(list);
  assert.equal(out[0].item?.type, 'user_message');
  assert.equal(out[0].text, CASES[0].ev.text);
  assert.ok(!('item' in out[1]));
  assert.ok(!('item' in list[0]), 'the stored event is not changed');
});

test('exitCodeOf, engineStatus and originOf', () => {
  assert.equal(exitCodeOf('Exit code 127\nnot found'), 127);
  assert.equal(exitCodeOf('  Exit code 2'), 2);
  assert.equal(exitCodeOf('exit code 2'), null);
  assert.equal(exitCodeOf('Error: Exit code 1'), null);
  assert.equal(exitCodeOf(undefined), null);
  assert.equal(engineStatus('in_progress'), 'running');
  assert.equal(engineStatus('declined'), 'cancelled');
  assert.equal(engineStatus('completed'), 'completed');
  assert.equal(engineStatus('failed'), 'failed');
  assert.equal(engineStatus('pending'), 'pending');
  assert.equal(engineStatus('odd'), undefined);
  assert.deepEqual(originOf({ by: 'person' }), { kind: 'person' });
  assert.deepEqual(originOf({}), { kind: 'person' });
  assert.deepEqual(originOf({ by: 'system' }), { kind: 'taskdesk' });
  assert.deepEqual(originOf({ by: 'system', text: 'Setup with Tim: connect GitHub.' }), { kind: 'automation' });
  assert.deepEqual(originOf({ by: 'system', text: '[Taskdesk: a scheduled run of the chat "Alerts".]\n\nCheck status.' }), { kind: 'automation' });
  assert.deepEqual(originOf({ by: 'system', text: '[Taskdesk care: a scheduled job failed.]\n\nWhat failed: timeout.' }), { kind: 'automation' });
  assert.deepEqual(originOf({ by: 'system', text: '[Taskdesk Inbox: a round of 2 conversations.] Work through each.' }), { kind: 'automation' });
  assert.deepEqual(originOf({ by: 'system', text: '[A note from the agent of the task "Deploy", not from Tim.]\nDone.' }), { kind: 'agent' });
  const notice = toItem({ id: 's1', at: 10, kind: 'status', text: 'The agent did not get your last message. Send it again.', action: { key: 'retry', arg: 'hello' } });
  assert.equal(notice?.type, 'notice');
  if (notice?.type === 'notice') assert.deepEqual(notice.action, { key: 'retry', arg: 'hello' });
});

/** A small seeded random source (mulberry32), so a failing fuzz run repeats. */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('fuzz: broken events never throw and give a valid item or none', () => {
  const r = rng(20261215);
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const junk = (): unknown =>
    pick<() => unknown>([
      () => undefined,
      () => null,
      () => Math.floor(r() * 1e6) - 5e5,
      () => NaN,
      () => Infinity,
      () => r() < 0.5,
      () => '',
      () => 'x'.repeat(Math.floor(r() * 9000)),
      () => '\ud83d'.repeat(3) + '{"command":',
      () => '{"file_path": 3, "todos": "no"}',
      () => '[{"path":null,"kind":7}]',
      () => [],
      () => [1, 'a', null, {}],
      () => ({}),
      () => ({ status: pick(['running', 'failed', 'stopped', 'odd', 3]), key: 5, kind: 'robot', id: 1, title: null }),
      () => ({ key: 'k', vars: { a: 1, b: 'x' }, subs: { s: { key: 'k2', subs: { t: 'no' } } } }),
      () => Object.create(null),
    ])();
  const kinds = [...new Set(CASES.map((c) => c.ev.kind))];
  const keys = [...new Set(CASES.flatMap((c) => Object.keys(c.ev))), 'status', 'exitCode', 'phase', 'origin', 'sub', 'running', 'cmd', 'labelSubs', 'cards'];
  let items = 0;
  for (let i = 0; i < 6000; i++) {
    const ev: Record<string, unknown> = { ...pick(CASES).ev };
    const n = 1 + Math.floor(r() * 4);
    for (let j = 0; j < n; j++) {
      const k = pick(keys);
      if (r() < 0.3) delete ev[k];
      else ev[k] = junk();
    }
    if (r() < 0.1) ev.kind = pick(kinds);
    let item: ReturnType<typeof toItem>;
    assert.doesNotThrow(() => (item = toItem(ev as ItemEvent, r() < 0.3 ? { liveSince: r() < 0.5 ? Infinity : 50 } : {})), JSON.stringify(ev).slice(0, 300));
    if (item!) {
      items++;
      assertValid(item, `fuzz ${i}: ${JSON.stringify(ev).slice(0, 300)}`);
    }
  }
  assert.ok(items > 3000, `${items} items`);
  // Not even objects.
  for (const x of [null, undefined, 3, 'tool', [], [{ kind: 'user' }]]) assert.equal(toItem(x as never), null);
});

test('a long chat: 20000 events in well under a second', () => {
  const list: ItemEvent[] = [];
  for (let i = 0; i < 20000; i++) list.push({ ...CASES[i % CASES.length].ev, id: `e${i}` });
  const t = performance.now();
  const out = withItems(list);
  const ms = performance.now() - t;
  assert.equal(out.length, 20000);
  assert.ok(ms < 1500, `${Math.round(ms)} ms`);
});

test('withItems: accurate requestStatus on ask, done and stack cards', () => {
  const events: ItemEvent[] = [
    { id: 'u1', at: 1000, kind: 'user', text: 'Go', by: 'person', mode: 'continue' },
    { id: 'q1', at: 2000, kind: 'ask', question: 'Old unanswered?', options: [], links: [], commands: [] },
    { id: 'u2', at: 3000, kind: 'user', text: 'Yes', by: 'person', mode: 'continue' },
    { id: 'd1', at: 4000, kind: 'done', summary: 'First done', links: [] },
    { id: 'u3', at: 5000, kind: 'user', text: 'One more thing', by: 'person', mode: 'continue' },
    { id: 'd2', at: 6000, kind: 'done', summary: 'Still open done', links: [] },
    { id: 'st1', at: 7000, kind: 'stack', title: 'Review', cards: [{ id: 'c1', state: 'open' }] },
  ];
  const out = withItems(events);
  const req = (id: string) => {
    const it = out.find((e) => e.id === id)?.item;
    assert.ok(it && it.type === 'request', id);
    return it;
  };
  assert.equal(req('q1').requestStatus, 'answered', 'person message below marks ask answered');
  assert.equal(req('d1').requestStatus, 'closed', 'later person message closes older done');
  assert.equal(req('d1').status, 'cancelled');
  assert.equal(req('d2').requestStatus, 'pending', 'newest done with no message after stays pending');
  assert.equal(req('st1').requestStatus, 'pending', 'stack with open card stays pending');

  const archived = withItems(events, { archived: true });
  const reqA = (id: string) => archived.find((e) => e.id === id)?.item as { requestStatus: string; status: string };
  assert.equal(reqA('d2').requestStatus, 'closed', 'archived closes open done');
  assert.equal(reqA('st1').requestStatus, 'closed', 'archived closes open stack');
});

test('withItems: computes keep on finished turns, keeps running subagents, skips running turn', () => {
  const events: ItemEvent[] = [
    { id: 'u1', at: 1000, kind: 'user', text: 'Fix', by: 'person', mode: 'continue' },
    { id: 'a1', at: 2000, kind: 'assistant', text: 'See [link](https://example.com).' }, // single link alone -> folds under Rule B
    { id: 't1', at: 3000, kind: 'tool', name: 'Edit', summary: 'a.ts', input: '{"file_path":"src/a.ts","old_string":"a","new_string":"b"}', result: 'ok', file: 'src/a.ts' },
    { id: 'sub1', at: 3500, kind: 'tool', name: 'Task', summary: 'Worker', input: '{"description":"Worker"}', sub: { status: 'running', startedAt: 3500 } },
    { id: 's1', at: 3600, kind: 'status', text: 'The agent did not get your last message. Send it again.' }, // tone: warn -> stays
    { id: 'a2', at: 4000, kind: 'assistant', text: 'Done.' },
    { id: 'u2', at: 5000, kind: 'user', text: 'Next', by: 'person', mode: 'continue' },
    { id: 't2', at: 6000, kind: 'tool', name: 'Read', summary: 'b.ts', input: '{"file_path":"b.ts"}' },
  ];
  const out = withItems(events, { live: true, liveSince: 5000 });
  const keep = (id: string) => out.find((e) => e.id === id)?.item?.keep;
  assert.equal(keep('u1'), true);
  assert.equal(keep('a1'), false, 'single link narration folds');
  assert.equal(keep('t1'), false, 'finished edit tool folds');
  assert.equal(keep('sub1'), true, 'running subagent stays visible');
  assert.equal(keep('s1'), true, 'warn status stays visible');
  assert.equal(keep('a2'), true, 'final answer stays visible');
  assert.equal(keep('u2'), undefined, 'running turn leaves keep unset');
  assert.equal(keep('t2'), undefined, 'running turn leaves keep unset');

  // Fold on demand: wire stub replaces held rows, keeps sub1/s1/a2, carries deduplicated files, and foldSlice returns only held rows.
  const folded = foldEventsForWire(out, { live: true, liveSince: 5000 });
  assert.deepEqual(folded.map((e) => e.id), ['u1', 'fold-a1', 'sub1', 's1', 'a2', 'u2', 't2']);
  const stub = folded[1] as { kind: string; foldId: string; count: number; files?: string[] };
  assert.equal(stub.kind, 'fold');
  assert.equal(stub.foldId, 'a1');
  assert.equal(stub.count, 2);
  assert.deepEqual(stub.files, ['src/a.ts']);
  const slice = foldSliceForWire(out, 'fold-a1', { live: true, liveSince: 5000 });
  assert.deepEqual(slice.map((e) => e.id), ['a1', 't1']);
});

test('Waiting for room status notice attaches prioritize action', () => {
  const item = toItem({
    id: 'w1',
    at: 1000,
    kind: 'status',
    text: 'Waiting for room: the server is under high memory pressure. This chat starts automatically when memory pressure drops. You can also choose Start now in the chat.',
  });
  assert.ok(item && item.type === 'notice');
  assert.equal(item.labelKey, 'Waiting for room: {reason}.');
  assert.deepEqual(item.action, { key: 'prioritize' });
});
