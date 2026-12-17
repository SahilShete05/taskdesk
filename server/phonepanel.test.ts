import assert from 'node:assert/strict';
import { test } from 'node:test';
import { phonePanel } from './phonepanel.ts';

test('panel links use the web PR rule and exclude hidden messages, local previews and file URLs', () => {
  const url = 'https://github.com/example/repo/pull/42';
  const e = { id: 'm', at: 0, kind: 'assistant' as const, text: '[Fix](' + url + '/files) http://localhost:5000 ' + url };
  const panel = phonePanel({contextUsed: 500}, [e, {...e, hidden: 'rewound', text: 'https://example.org'}, {
    at: 1, id: 'd', kind: 'done', summary: 'https://example.com.', links: [{url: 'file:///x', label: 'x'}], nextSteps: [],
  }], true);
  assert.deepEqual(panel.outputs, [{url: 'https://example.com', label: 'https://example.com'}, {url, label: 'Fix'}]);
  assert.deepEqual(panel.context, {used: 500, capacity: 1_000_000});
  assert.equal(phonePanel({provider: 'codex'}, [], false).context, undefined);
  assert.equal(phonePanel({incognito: true}, [], false).context, undefined);
});
