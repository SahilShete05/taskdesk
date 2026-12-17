// Model-switch handover improvements: routine prompt collapsing, full card/stack details,
// non-truncated handover summary block, explicit handover instructions, and the read_history MCP tool.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-handover-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_MOBILE = '0';

const store = await import('./store.ts');
const { transcript, buildHandover, HANDOVER_CHARS } = await import('./runner.ts');
const { taskdeskTools } = await import('./tools.ts');
const { noteToolCall, clearToolCallsCache } = await import('./toolcalls.ts');
const { READ_HISTORY_MAX_CHARS } = await import('./sessionhandover.ts');

const toolText = (r: { content: { type: string; text: string }[] }) => r.content.map((c) => c.text).join('\n');

test('1. routine prompts are mentioned once briefly instead of repeated verbatim', () => {
  const t = store.createTask({ prompt: 'Monitor inbox', cwd: dir, model: 'opus', title: 'Inbox Bot' });
  store.updateTask(t.id, {
    workflow: {
      jobs: [{
        id: 'j-inbox',
        title: 'Check mail',
        about: 'Check new mail and triage into decision cards.',
        cron: '*/15 * * * *',
        prompt: 'VERY LONG ROUTINE PROMPT BODY ' + 'A'.repeat(600),
        nextRunAt: Date.now() + 60_000,
      }],
    },
  });
  const longRoutine = 'VERY LONG ROUTINE PROMPT BODY ' + 'A'.repeat(600);
  store.addEvent(t.id, { kind: 'user', text: longRoutine, by: 'system', mode: 'continue', origin: { kind: 'automation', jobId: 'j-inbox' } });
  store.addEvent(t.id, { kind: 'assistant', text: 'Run 1 checked 2 emails.' });
  store.addEvent(t.id, { kind: 'user', text: longRoutine, by: 'system', mode: 'continue', origin: { kind: 'automation', jobId: 'j-inbox' } });
  store.addEvent(t.id, { kind: 'assistant', text: 'Run 2 found nothing new.' });
  store.addEvent(t.id, { kind: 'user', text: longRoutine, by: 'system', mode: 'continue', origin: { kind: 'automation', jobId: 'j-inbox' } });
  store.addEvent(t.id, { kind: 'assistant', text: 'Run 3 checked 1 email.' });

  const out = transcript(t.id, 10_000);
  assert.ok(!out.includes('A'.repeat(100)), 'full routine boilerplate is not repeated');
  assert.ok(out.includes('[scheduled run "Check mail" (*/15 * * * *)] Check new mail and triage into decision cards.'), 'brief first mention shown');
  const repeats = out.match(/\[scheduled run "Check mail" \(repeat\)\]/g) ?? [];
  assert.equal(repeats.length, 2, 'subsequent runs collapse to short repeat markers');
  assert.ok(out.includes('[agent] Run 1 checked 2 emails.'));
  assert.ok(out.includes('[agent] Run 3 checked 1 email.'));
});

test('2. decision stack and ask cards include full options, descriptions, replies, decisions, notes, and statuses', () => {
  const t = store.createTask({ prompt: 'Review PRs', cwd: dir, model: 'opus', title: 'PR Review' });
  store.addEvent(t.id, {
    kind: 'ask',
    question: 'Deploy to staging?',
    context: 'All unit tests passed.',
    options: [
      { label: 'Deploy now', description: 'Pushes to staging cluster', reply: 'Go ahead and deploy to staging' },
      { label: 'Wait', description: 'Hold until tomorrow' },
    ],
    links: [],
    commands: [],
    answered: true,
  });
  store.addEvent(t.id, {
    kind: 'stack',
    title: 'Open PR decisions',
    cards: [
      {
        id: 'pr-101',
        question: 'Merge PR #101 (cache fix)?',
        context: 'Fixes stale cache invalidation.',
        links: [],
        options: [
          { label: 'Merge', description: 'Add to merge queue', reply: 'Label PR #101 queue' },
          { label: 'Request changes', description: 'Ask for more tests' },
        ],
        rev: 1,
        state: 'done',
        decision: { option: 0, label: 'Merge', reply: 'Label PR #101 queue', note: 'Watch CI closely', at: Date.now(), sent: true },
        note: 'Merged cleanly as abc123',
      },
      {
        id: 'pr-102',
        question: 'Close stale PR #102?',
        links: [],
        options: [{ label: 'Close', reply: 'Close PR #102 with a polite note' }],
        rev: 1,
        state: 'open',
      },
      {
        id: 'pr-103',
        question: 'Rebase PR #103?',
        links: [],
        options: [{ label: 'Rebase' }],
        rev: 1,
        state: 'failed',
        decision: { option: 0, label: 'Rebase', reply: 'Rebase', at: Date.now(), sent: true },
        note: 'Merge conflict in server/runner.ts',
      },
    ],
  });

  const out = transcript(t.id, 20_000);
  // Ask card details
  assert.ok(out.includes('(answered) Deploy to staging?'));
  assert.ok(out.includes('Deploy now — Pushes to staging cluster (reply: Go ahead and deploy to staging)'));
  // Stack card details
  assert.ok(out.includes('[decision stack: Open PR decisions]'));
  assert.ok(out.includes('- [pr-101] (done) Merge PR #101 (cache fix)?'));
  assert.ok(out.includes('Merge — Add to merge queue (reply: Label PR #101 queue)'));
  assert.ok(out.includes('Decision: Merge (reply: Label PR #101 queue) | Person note: Watch CI closely'));
  assert.ok(out.includes('Note: Merged cleanly as abc123'));
  assert.ok(out.includes('- [pr-102] (pending) Close stale PR #102?'));
  assert.ok(out.includes('- [pr-103] (failed) Rebase PR #103?'));
  assert.ok(out.includes('Note: Merge conflict in server/runner.ts'));
});

test('3 & 4. fixed non-truncated handover summary and explicit instructions survive past 40k transcript budget', () => {
  const t = store.createTask({ prompt: 'Ship the billing migration', cwd: dir, model: 'opus', title: 'Billing Migration' });
  store.updateTask(t.id, {
    brief: 'Migrate invoicing to v2 API.',
    bot: { name: 'Billing Bot', job: 'Handle billing tasks', dir: '~/.claude/bots/billing-bot', level: 1, budget: 50, face: '🤖', since: Date.now() },
    plan: [
      { id: '1', content: 'Audit webhook handlers', status: 'completed' },
      { id: '2', content: 'Update invoice serializer', status: 'in_progress' },
      { id: '3', content: 'Run full test suite', status: 'pending' },
    ],
    subagents: [
      { id: 'sub-1', description: 'Check Stripe webhook schema', type: 'research', status: 'running', startedAt: Date.now(), lastTool: 'Read' },
      { id: 'sub-2', description: 'Old completed subagent', status: 'completed', startedAt: Date.now() - 10_000, endedAt: Date.now() - 5_000 },
    ],
  });

  // Add 6 person messages (only last 5 should appear in the verbatim block, plus first as Goal)
  for (let i = 1; i <= 6; i++) {
    store.addEvent(t.id, { kind: 'user', text: `User message #${i}: specific instruction ${i}`, by: 'person', mode: 'continue' });
  }
  // Add a changed file tool event
  store.addEvent(t.id, { kind: 'tool', name: 'Edit', summary: 'Edited server/billing.ts', input: '', file: 'server/billing.ts', added: 18, removed: 4 });
  // Add a decision stack
  store.addEvent(t.id, {
    kind: 'stack',
    title: 'Billing decisions',
    cards: [{ id: 'inv-1', question: 'Enable auto-retry?', links: [], options: [{ label: 'Yes', description: 'Retry 3 times' }], rev: 1, state: 'running' }],
  });
  // Add 4 assistant messages (last 3 should appear verbatim)
  for (let i = 1; i <= 4; i++) {
    store.addEvent(t.id, { kind: 'assistant', text: `Assistant reply #${i}: detailed status ${i}` });
  }
  // Flood with > 50,000 chars of tool noise to blow past HANDOVER_CHARS (40,000)
  for (let i = 0; i < 300; i++) {
    store.addEvent(t.id, { kind: 'tool', name: 'Bash', summary: `noise-${i} ${'z'.repeat(180)}`, input: '' });
  }
  store.updateTask(t.id, {
    plan: [
      { id: '1', content: 'Audit webhook handlers', status: 'completed' },
      { id: '2', content: 'Update invoice serializer', status: 'in_progress' },
      { id: '3', content: 'Run full test suite', status: 'pending' },
    ],
  });

  const handover = buildHandover(t.id, 'this chat moved to Codex (gpt-5.4). This is a new session.', 'Continue where you stopped.', { maxChars: HANDOVER_CHARS });

  // Fixed non-truncated summary block checks
  assert.ok(handover.includes('--- Handover summary (always complete, never truncated) ---'));
  assert.ok(handover.includes('Title: Billing Migration'));
  assert.ok(handover.includes('Goal: User message #1: specific instruction 1'));
  assert.ok(handover.includes('Bot: Billing Bot | Folder: ~/.claude/bots/billing-bot'));
  assert.ok(handover.includes('2. [in_progress] Update invoice serializer'));
  assert.ok(handover.includes('Check Stripe webhook schema (research) — last tool: Read'));
  assert.ok(!handover.includes('Old completed subagent'), 'only running subagents listed');
  assert.ok(handover.includes('- server/billing.ts (+18/-4)'));
  assert.ok(handover.includes('- [inv-1] (running) Enable auto-retry?'));
  // Last 5 user messages verbatim (2..6)
  for (let i = 2; i <= 6; i++) {
    assert.ok(handover.includes(`User message #${i}: specific instruction ${i}`), `user message ${i} preserved verbatim`);
  }
  // Last 3 assistant texts verbatim (2..4)
  for (let i = 2; i <= 4; i++) {
    assert.ok(handover.includes(`Assistant reply #${i}: detailed status ${i}`), `assistant reply ${i} preserved verbatim`);
  }
  // Explicit handover instructions
  assert.ok(handover.includes('Re-read the decision stack and card statuses'));
  assert.ok(handover.includes('Re-read your bot folder files in ~/.claude/bots/billing-bot'));
  assert.ok(handover.includes('read_history'));
  // Keeps compatibility phrasing for existing tests
  assert.ok(handover.includes('The conversation so far (oldest first, long parts cut):'));
});

test('4 & 5. read_history MCP tool searches, paginates, scrubs secrets, and includes persisted tool calls', async () => {
  const t = store.createTask({ prompt: 'History test', cwd: dir, model: 'opus', title: 'History Test' });
  const base = Date.now() - 10_000;
  store.addEvent(t.id, { kind: 'user', text: 'First alpha message with sk-ant-api03-secretvalue1234567890', by: 'person', mode: 'continue' });
  store.addEvent(t.id, { kind: 'assistant', text: 'Second beta response with Bearer tok_9876543210abcdef' });
  store.addEvent(t.id, { kind: 'command', label: 'Store key', command: 'taskdesk secret set API_KEY', exitCode: 0, secret: true, output: 'TOP_SECRET_OUTPUT_999' });
  store.addEvent(t.id, {
    kind: 'stack',
    title: 'Stack alpha',
    cards: [{ id: 'c1', question: 'Ship alpha?', links: [], options: [{ label: 'Ship' }], rev: 1, state: 'open' }],
  });
  noteToolCall(t.id, 'set_title', { title: 'History Test' }, false, base + 5000);
  // Simulate restart for tool calls
  clearToolCallsCache();

  const readHistoryTool = taskdeskTools(t.id, () => ({ ask: null, done: null })).find((d) => d.name === 'read_history')!;
  assert.ok(readHistoryTool, 'read_history tool is registered');

  // 1. Search by query
  const searchRes = await readHistoryTool.handler({ query: 'alpha' });
  assert.ok(!searchRes.isError);
  const searchText = toolText(searchRes);
  assert.ok(searchText.includes('First alpha message'));
  assert.ok(searchText.includes('[decision stack: Stack alpha]'));
  assert.ok(!searchText.includes('Second beta response'), 'non-matching entry excluded');
  assert.ok(!searchText.includes('sk-ant-api03-secretvalue1234567890'), 'API key scrubbed');
  assert.ok(searchText.includes('[hidden]'), 'scrub marker present');

  // 2. Filter by kinds + secret command hiding
  const cmdRes = await readHistoryTool.handler({ kinds: ['command'] });
  const cmdText = toolText(cmdRes);
  assert.ok(cmdText.includes('[secret command output hidden]'));
  assert.ok(!cmdText.includes('TOP_SECRET_OUTPUT_999'), 'secret command output never exposed');

  // 3. Persisted tool call appears after simulated restart
  const toolRes = await readHistoryTool.handler({ kinds: ['tool'] });
  const tText = toolText(toolRes);
  assert.ok(tText.includes('taskdesk set_title'), 'persisted tool call appears in read_history');

  // 4. Pagination & ordering
  const page1 = toolText(await readHistoryTool.handler({ order: 'oldest', offset: 0, limit: 2 }));
  assert.ok(page1.includes('showing 1-2 of'));
  assert.ok(page1.includes('nextOffset: 2'));
  const page2 = toolText(await readHistoryTool.handler({ order: 'oldest', offset: 2, limit: 2 }));
  assert.ok(page2.includes('showing 3-4 of'));

  // 5. Bounded output on huge history
  const big = store.createTask({ prompt: 'Big', cwd: dir, model: 'opus', title: 'Big History' });
  for (let i = 0; i < 40; i++) {
    store.addEvent(big.id, { kind: 'assistant', text: `Entry ${i}: ${'w'.repeat(1500)}` });
  }
  const bigTool = taskdeskTools(big.id, () => ({ ask: null, done: null })).find((d) => d.name === 'read_history')!;
  const bounded = toolText(await bigTool.handler({ limit: 100 }));
  assert.ok(bounded.length <= READ_HISTORY_MAX_CHARS + 500, `bounded output: ${bounded.length}`);
  assert.ok(bounded.includes('nextOffset:'), 'reports nextOffset when truncated by char budget');
});
