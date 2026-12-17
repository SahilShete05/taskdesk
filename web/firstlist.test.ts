import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Test the inline request itself. It must run before the first module, even when the network is down.
const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const script = html.split('<script type="module"')[0].match(/<script>((?:(?!<\/script>)[\s\S])*?taskdeskFirstList(?:(?!<\/script>)[\s\S])*?)<\/script>/)?.[1];

function boot(fetch: typeof globalThis.fetch) {
  assert.ok(script);
  const window = {} as Window;
  runInNewContext(script, { window, fetch, AbortSignal });
  assert.ok(window.taskdeskFirstList);
  return window.taskdeskFirstList;
}

test('the first list and viewer start immediately with the normal API header and skip the archive', async () => {
  const seen: string[] = [];
  const first = boot(async (url, init) => {
    seen.push(String(url));
    assert.equal(new Headers(init?.headers).get('x-taskdesk'), '1');
    return Response.json(String(url) === '/api/me' ? { person: 'a', multiplayer: true } : [{ id: 'a' }]);
  });
  assert.deepEqual(seen, ['/api/me', '/api/tasks?archived=none']);
  assert.deepEqual(await first.me, { person: 'a', multiplayer: true });
  assert.deepEqual(await first.tasks, [{ id: 'a' }]);
});

test('a failed or interrupted deploy leaves the first list and viewer to the regular live sync', async () => {
  for (const res of [
    async () => new Response('building', { status: 503 }),
    async () => new Response('<html>'),
    async () => { throw new Error('offline'); },
  ]) {
    const first = boot(res);
    assert.equal(await first.me, null);
    assert.equal(await first.tasks, null);
  }
});
