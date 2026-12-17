import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SLASH_OUT, bar, resetIn, slashOutput, tok, type SlashData } from './slashout.ts';

const now = 1_800_000_000_000;
const base: SlashData = { title: 'Fix the login redirect', provider: 'claude', model: 'opus', place: 'This server', folder: '/home/td-alice/app', window: 400_000, contextUsed: 168_000 };

test('bar and tokens', () => {
  assert.equal(bar(50, 10), '█████░░░░░');
  assert.equal(bar(150, 4), '████');
  assert.equal(tok(168_000), '168k');
  assert.equal(tok(1_000_000), '1M');
  assert.equal(tok(1_500_000), '1.5M');
  assert.equal(tok(999_499), '999k');
  assert.equal(tok(999_600), '1M');
  assert.equal(resetIn(now + 125 * 60_000, now), 'resets in 2 h 5 min');
  assert.equal(resetIn(null, now), null);
});

test('aliases point at the command they stand for', () => {
  assert.equal(SLASH_OUT.cost, 'usage');
  assert.equal(SLASH_OUT.stats, 'usage');
  assert.equal(SLASH_OUT.model, undefined);
});

test('/context: share, window and last compaction', () => {
  const t = slashOutput('context', { ...base, compactions: [{ at: now - 3 * 3_600_000, before: 400_000, after: 30_000 }] }, now);
  assert.match(t, /42%/);
  assert.match(t, /Compacts at: +400k/);
  assert.match(t, /Free: +232k tokens/);
  assert.match(t, /Compacted 1× · last 3 h ago \(400k → 30k\)/);
  assert.match(t, /Compact at: Settings › AI providers › Advanced ·/);
});

test('/status: branch and session', () => {
  const t = slashOutput('status', { ...base, branch: { name: 'fix/login', changed: 2, ahead: 0 }, sessionId: 'abc' }, now);
  assert.match(t, /Branch: +fix\/login · 2 changed/);
  assert.match(t, /Session: +abc/);
  assert.match(t, /Context: +168k of 400k \(42%\)/);
});

test('/usage: limits and this task', () => {
  const t = slashOutput('usage', { ...base, limits: { email: 'alice@example.com', plan: 'Max', fiveHour: { pct: 30, resetsAt: now + 60 * 60_000 }, sevenDay: { pct: 70, resetsAt: null } }, spend: { cost: 1.234, input: 1000, output: 2000, cacheRead: 50_000, cacheWrite: 3000, calls: 4 } }, now);
  assert.match(t, /alice@example.com · Max/);
  assert.match(t, /30% used\nresets in 1 h/);
  assert.match(t, /Current week\n.*70% used/);
  assert.match(t, /Cost: +\$1\.23 at list price/);
  assert.doesNotMatch(slashOutput('usage', { ...base, limits: { email: 'a@example.com', fiveHour: { pct: 1, resetsAt: null }, sevenDay: null, noFiveHour: true } }, now), /Current session/);
});

test('/todos and /agents, also empty', () => {
  assert.match(slashOutput('todos', { ...base, steps: [{ content: 'Read', status: 'completed' }, { content: 'Fix', status: 'in_progress' }, { content: 'Test', status: 'pending' }] }, now), /☒ Read\n▶ Fix\n☐ Test/);
  assert.match(slashOutput('todos', base, now), /No step list/);
  assert.match(slashOutput('agents', { ...base, subagents: [{ description: 'Search the code', type: 'Explore', status: 'running', startedAt: now - 120_000, toolUses: 5 }] }, now), /● Search the code \(Explore\)\n {2}running 2 min · 5 tools/);
  assert.match(slashOutput('agents', base, now), /No subagents/);
});
