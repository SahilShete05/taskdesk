import { test } from 'node:test';
import assert from 'node:assert/strict';
import xterm from '@xterm/xterm';
import { linksIn, plainText, signInFrom, terminalLinks } from './termlinks.ts';

// The output of `codex login --device-auth` (0.174), colors included.
const CODEX =
  'Welcome to Codex [v\x1b[90m0.174.0\x1b[0m]\r\n\r\nFollow these steps to sign in with ChatGPT using device code authorization:\r\n\r\n' +
  '1. Open this link in your browser and sign in to your account\r\n   \x1b[94mhttps://auth.openai.com/codex/device\x1b[0m\r\n\r\n' +
  '2. Enter this one-time code \x1b[90m(expires in 15 minutes)\x1b[0m\r\n   \x1b[94mAB12-CD34E\x1b[0m\r\n\r\n' +
  '\x1b[90mContinue only if you started this login in Codex. If a website or another person gave you this code, cancel.\x1b[0m\r\n';

test('device code sign-in: the link and the one-time code, colors removed', () => {
  assert.deepEqual(signInFrom(CODEX), { url: 'https://auth.openai.com/codex/device', code: 'AB12-CD34E' });
  assert.doesNotMatch(plainText(CODEX), /\x1b/);
});

test('a link without a code; localhost callbacks and plain output are no sign-in', () => {
  assert.deepEqual(signInFrom('Browser did not open? Visit https://claude.ai/oauth/authorize?x=1&y=2.\r\nPaste code here if prompted >'), { url: 'https://claude.ai/oauth/authorize?x=1&y=2' });
  assert.equal(signInFrom('Listening on http://localhost:1455/auth/callback'), null);
  assert.equal(signInFrom('$ ls\r\nREADME.md\r\n'), null);
});

test('loopback callbacks cannot replace an actual sign-in link', () => {
  const real = 'https://auth.openai.com/codex/device';
  for (const callback of [
    'http://[::1]:1455/auth/callback',
    'http://[0:0:0:0:0:0:0:1]:1455/auth/callback',
    'http://LOCALHOST:1455/auth/callback',
    'http://127.0.0.2:1455/auth/callback',
  ]) {
    assert.equal(signInFrom('Listening on ' + callback), null, callback);
    assert.deepEqual(signInFrom('Open ' + real + '\nListening on ' + callback), { url: real }, callback);
  }
});

test('linksIn preserves IPv6 hosts and strips surrounding punctuation', () => {
  const link = 'https://[2001:db8::1]:8443/login';
  assert.deepEqual(linksIn(`Open (${link}).`), [link]);
  assert.deepEqual(linksIn('[sign in](https://example.com/login)'), ['https://example.com/login']);
  assert.deepEqual(signInFrom('Open ' + link), { url: link });
  assert.deepEqual(signInFrom('Open https://127.example/login'), { url: 'https://127.example/login' });
});

test('the newest link counts; trailing punctuation is not part of a link', () => {
  assert.deepEqual(linksIn('see https://a.example/x, then https://b.example/y.'), ['https://a.example/x', 'https://b.example/y']);
  assert.equal(signInFrom('old https://a.example/1\nnew https://b.example/2')?.url, 'https://b.example/2');
});

test('GitHub CLI device sign-in: the code comes before the link', () => {
  const gh = '! First copy your one-time code: 1A2B-3C4D\r\nPress Enter to open https://github.com/login/device in your browser... ';
  assert.deepEqual(signInFrom(gh), { url: 'https://github.com/login/device', code: '1A2B-3C4D' });
});

test('an installer is never the sign-in page: the echoed command and script links are left out', () => {
  // The app's terminal echoes the command first (server/terminal.ts); an old build offered this link as "Open sign-in page".
  const install = '\x1b[2m$ curl -fsSL https://claude.ai/install.sh | bash\x1b[0m\r\nSetting up Claude Code...\r\n';
  assert.equal(signInFrom(install), null);
  assert.equal(signInFrom('Get it with https://example.com/install.sh now\n'), null);
  // The sign-in link that follows still counts.
  assert.equal(signInFrom(`${install}Visit https://claude.ai/oauth/authorize?code=true\n`)?.url, 'https://claude.ai/oauth/authorize?code=true');
});

async function output(cols: number, data: string) {
  const term = new xterm.Terminal({ cols });
  await new Promise<void>((done) => term.write(data, done));
  return term;
}

test('every row opens the same full URL, including a split scheme and a nested redirect', async () => {
  const text = 'https://example.com/login?next=https://example.com/welcome&flow=1';
  const term = await output(20, 'Previous row\r\nOpen this link: ' + text + '.\r\nNext row');
  const range = { start: { x: 17, y: 2 }, end: { x: 1, y: 6 } };
  for (let y = 2; y <= 6; y++) {
    assert.deepEqual(terminalLinks(term.buffer.active, term.cols, y), [{ text, range }]);
  }
  assert.deepEqual(terminalLinks(term.buffer.active, term.cols, 7), []);
  term.dispose();
});

test('a hard newline or a space on the last column ends the link', async () => {
  const text = 'https://example.com';
  for (const separator of ['\r\n', ' ']) {
    const term = await output(text.length + (separator === ' ' ? 1 : 0), text + separator + 'more');
    assert.deepEqual(terminalLinks(term.buffer.active, term.cols, 1).map((l) => l.text), [text]);
    assert.deepEqual(terminalLinks(term.buffer.active, term.cols, 2), []);
    term.dispose();
  }
});

test('repeated URLs have separate click ranges in terminal cells after wide and combined characters', async () => {
  const text = 'https://example.com';
  const term = await output(32, '界 e\u0301 ' + text + ' ' + text);
  const links = terminalLinks(term.buffer.active, term.cols, 1);
  assert.deepEqual(links, [
    { text, range: { start: { x: 6, y: 1 }, end: { x: 24, y: 1 } } },
    { text, range: { start: { x: 26, y: 1 }, end: { x: 12, y: 2 } } },
  ]);
  assert.deepEqual(terminalLinks(term.buffer.active, term.cols, 2), [links[1]]);
  term.dispose();
});
