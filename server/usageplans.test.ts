import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plansLoading } from './routes/usage.ts';

test('a vendor without a lookup is never listed as loading', () => {
  assert.deepEqual(plansLoading({ busy: new Set(['google', 'claude']) }), ['claude', 'google']);
});

test('each vendor finishes separately, even on a refresh of a recent snapshot', () => {
  const snapshot = { busy: new Set<'claude' | 'google'>(['claude', 'google']) };
  snapshot.busy.delete('claude');
  assert.deepEqual(plansLoading(snapshot), ['google']);
  snapshot.busy.delete('google');
  assert.deepEqual(plansLoading(snapshot), []);
  snapshot.busy.add('google');
  assert.deepEqual(plansLoading(snapshot), ['google']);
});
