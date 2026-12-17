import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shellBlock, shellBlocks } from './phoneterminal.ts';

test('phone shell blocks must match a visible agent message and use the same prompt rules as web', () => {
  const agent = { id: 'm', at: 1, kind: 'assistant' as const, text: 'Example\n\n```console\n$ echo ok\nok\n```\n\n```js\nalert()\n```' };
  const block = 'echo ok';
  assert.deepEqual(shellBlocks(agent), [block]);
  assert.equal(shellBlock(agent, block), 'echo ok');
  assert.equal(shellBlock(agent, 'echo ok; pwd'), undefined);
  assert.equal(shellBlock(agent, 'alert()'), undefined);
  assert.equal(shellBlock({ ...agent, hidden: 'rewound' }, block), undefined);
  assert.equal(shellBlock({ ...agent, kind: 'user', by: 'person', mode: 'wait' }, block), undefined);
  assert.equal(shellBlock(undefined, block), undefined);
});
