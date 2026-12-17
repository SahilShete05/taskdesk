// The Telegram adapter against a fake Bot API: connecting a bot, linking an account with a one-time code, the
// allowlist, Disconnect; plus the text rules of the shared chat core (channels.ts) that Telegram leans on.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-tg-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
// Bot tokens are vault secrets (docs/secrets.md): a vault's token file goes here, never to the server's /srv path.
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';

// The fake Bot API: one bot, updates queued by the test, every call recorded.
const TOKEN = '123456789:AAtesttokentesttokentesttokentest01';
const calls: { method: string; body: Record<string, unknown> }[] = [];
let queue: unknown[] = [];
let nextId = 1;
const api = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    const m = /^\/bot([^/]+)\/(\w+)$/.exec(req.url ?? '');
    const send = (j: unknown) => res.end(JSON.stringify(j));
    if (!m || m[1] !== TOKEN) return (res.statusCode = 401), send({ ok: false, description: 'Unauthorized' });
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    calls.push({ method: m[2], body });
    if (m[2] === 'getMe') return send({ ok: true, result: { id: 42, username: 'test_bot' } });
    if (m[2] === 'getUpdates') {
      const ups = queue;
      queue = [];
      // Long polling, shortened: answer at once when something waits, else after a moment.
      return setTimeout(() => send({ ok: true, result: ups }), ups.length ? 0 : 100);
    }
    return send({ ok: true, result: true });
  });
});
await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
process.env.TASKDESK_TELEGRAM_API = `http://127.0.0.1:${(api.address() as { port: number }).port}`;

const tg = await import('./telegram.ts');
const ch = await import('./channels.ts');

after(() => {
  tg.telegramUnlink(null);
  api.close();
});

const msg = (from: number, text: string) => ({ update_id: nextId++, message: { message_id: nextId, chat: { id: from, type: 'private' }, from: { id: from, first_name: 'Ada', username: 'ada' }, text } });

test('a bad token is refused before anything is saved', async () => {
  await assert.rejects(tg.setToken(null, '123:abc'), /BotFather/);
  await assert.rejects(tg.setToken(null, '999999999:AAwrongwrongwrongwrongwrongwrongwrong'), /Unauthorized/);
  assert.equal(tg.telegramStatus(null).bot, null);
});

test('connect, link with a code, then only the linked account is let in', async () => {
  const st = await tg.setToken(null, TOKEN);
  assert.equal(st.state, 'connected');
  assert.equal(st.bot, 'test_bot');
  assert.equal(st.linked, false, 'a bot nobody may write to is not linked yet');
  // The command menu: once for everyone, once with the German texts for a German Telegram app.
  const menus = calls.filter((c) => c.method === 'setMyCommands').map((c) => [c.body.language_code ?? '', (c.body.commands as { description: string }[]).map((m) => m.description)]);
  assert.deepEqual(menus, [
    ['', ['Start a fresh chat', 'Stop what the agent does', 'What I can do']],
    ['de', ['Einen neuen Chat starten', 'Stoppen, was der Agent tut', 'Was ich kann']],
  ]);

  // A stranger, and a stranger with a wrong code: ignored, nothing sent.
  queue.push(msg(7, 'hello'), msg(7, 'TD-00000000'));
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(tg.telegramStatus(null).allow, []);
  assert.equal(calls.filter((c) => c.method === 'sendMessage').length, 0);

  const link = tg.telegramLink(null);
  assert.match(link.code!, /^TD-[0-9A-F]{8}$/);
  assert.equal(link.link, `https://t.me/test_bot?start=${link.code}`);
  // Tapping Start on the link sends "/start <code>".
  queue.push(msg(1001, `/start ${link.code}`));
  await until('telegram user allowed', () => tg.telegramStatus(null).allow.length === 1, 3000);
  const now = tg.telegramStatus(null);
  assert.deepEqual(now.allow, ['1001']);
  assert.equal(now.names['1001'], 'Ada (@ada)');
  assert.equal(now.linked, true);
  await until('linked reply sent', () => calls.some((c) => c.method === 'sendMessage' && /Linked/.test(String(c.body.text))), 3000);

  // The code is used up: another account cannot take it again.
  queue.push(msg(2002, `/start ${link.code}`));
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(tg.telegramStatus(null).allow, ['1001']);
});

test('a file over 20 MB is said so, and its caption still counts', async () => {
  const big = msg(1001, '');
  Object.assign(big.message, { text: undefined, caption: '/new', document: { file_id: 'f', file_name: 'big.bin', file_size: 30_000_000 } });
  queue.push(big);
  const sent = (re: RegExp) => calls.some((c) => c.method === 'sendMessage' && re.test(String(c.body.text)));
  await until('both replies sent', () => sent(/up to 20 MB/) && sent(/fresh chat/), 3000);
});

test('the allowlist takes numeric ids only', () => {
  assert.throws(() => tg.setTelegramAllow(null, ['@ada']), /numbers/);
  assert.deepEqual(tg.setTelegramAllow(null, ['1001', '3003', '3003']).allow, ['1001', '3003']);
});

test('Disconnect forgets the token and who may write', () => {
  const st = tg.telegramUnlink(null);
  assert.equal(st.bot, null);
  assert.deepEqual(st.allow, []);
  assert.equal(st.linked, false);
  assert.throws(() => tg.telegramLink(null), /token first/);
});

test('a second person on the same server cannot connect the same Telegram bot', async () => {
  await tg.setToken('alice', TOKEN);
  await assert.rejects(tg.setToken('bob', TOKEN), /connected this Telegram bot already/);
  assert.equal(tg.telegramStatus('bob').bot, null);
  tg.telegramUnlink('alice');
});

test('Telegram HTML: formatting kept, everything else escaped', () => {
  assert.equal(tg.toTelegram('**bold** and `a<b>` & [site](https://example.com)'), '<b>bold</b> and <code>a&lt;b&gt;</code> &amp; <a href="https://example.com">site</a>');
  assert.equal(tg.toTelegram('```js\nif (a < b) {}\n```'), '<pre>if (a &lt; b) {}</pre>');
});

test('Telegram HTML: a command keeps its first word, on a card and in a one-line ``` span', () => {
  for (const command of ['sudo systemctl restart nginx', 'reboot', 'cd app\nnpm test']) {
    const card = ch.cardAsk({ id: 'a', at: 1, kind: 'ask', question: 'Run it?', options: [], links: [], commands: [{ label: 'Run', command }] } as never);
    assert.ok(tg.toTelegram(card).includes(`<pre>${command}</pre>`), command);
  }
  assert.equal(tg.toTelegram('```npm run build```'), '<pre>npm run build</pre>');
  assert.equal(tg.toTelegram('```c++\nint x;\n```'), '<pre>int x;</pre>');
});

test('chunks: a code block cut in two stays a code block in both parts', () => {
  const nums = Array.from({ length: 1300 }, (_, i) => i + 1).join(' ');
  const parts = ch.chunks(`Here:\n\`\`\`sh\n${nums}\n\`\`\`\nDone.`, 3800);
  assert.equal(parts.length, 2);
  assert.ok(parts[0].endsWith('\n```'));
  assert.ok(parts[1].startsWith('```sh\n'));
  // Nothing lost: the numbers in order, once each.
  assert.equal(parts.join('\n').replace(/```(sh)?/g, '').match(/\d+/g)!.length, 1300);
});

test('chunks: a long unspaced code fence info string terminates without looping', () => {
  const a = ch.chunks('```' + 'a'.repeat(3500) + '\nhello', 3500);
  assert.equal(a.length, 2);
  assert.ok(a[0].endsWith('\n```'));
  assert.ok(a[1].startsWith('```\n'));
  assert.ok(a[1].includes('hello'));

  const b = ch.chunks('```' + 'a'.repeat(2000) + '\n' + 'b'.repeat(2000), 3500);
  assert.equal(b.length, 2);
  assert.ok(b[0].endsWith('\n```'));
  assert.ok(b[1].startsWith('```\n' + 'b'.repeat(10)));
});

test('chunks: a cut with no space or line end near it never splits an emoji in two', () => {
  // Japanese has no spaces: the cut falls at the limit, here right inside the 😀.
  const text = 'あ'.repeat(3799) + '😀' + 'い'.repeat(100);
  const parts = ch.chunks(text, 3800);
  assert.equal(parts.length, 2);
  assert.ok(parts.every((p) => !/[\uD800-\uDBFF]$|^[\uDC00-\uDFFF]/.test(p)));
  assert.equal(parts.join(''), text);
  assert.equal(ch.clip('1. Ship it 🚀', 12), '1. Ship it ');
  assert.equal(ch.clip('1. Ship it 🚀', 13), '1. Ship it 🚀');
});

test('a question with markdown of its own is not wrapped in bold', () => {
  const ask = (question: string) => ch.cardAsk({ id: 'a', at: 1, kind: 'ask', question, options: [{ label: 'Yes' }] } as Parameters<typeof ch.cardAsk>[0], true);
  assert.match(ask('Go on?'), /^❓ \*\*Go on\?\*\*/);
  assert.match(ask('Use **this** one?'), /^❓ Use \*\*this\*\* one\?/);
  assert.match(ask('Go on?'), /Tap a choice/);
});
