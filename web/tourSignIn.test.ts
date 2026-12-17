import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CLAUDE_CODE_FALLBACK_MS, pasteCodeDelayMs, tourSignIn } from './tourSignIn.ts';

test('Claude: wait for a complete OAuth link and show the code field only if requested', () => {
  const url = 'https://claude.ai/oauth/authorize?state=demo';
  assert.equal(tourSignIn('Opening browser\r\n' + url, 'claude'), null);
  assert.deepEqual(tourSignIn(url + '\r\nPaste code here if prompted > ', 'claude'), { url, pasteCode: true });
});

test('Codex: browser callback and device code both stay out of the terminal', () => {
  const browser = 'https://auth.openai.com/oauth/authorize?state=demo';
  const device = 'https://auth.openai.com/codex/device';
  assert.deepEqual(tourSignIn('Callback http://localhost:1455\n' + browser + '\n', 'codex'), { url: browser, pasteCode: false });
  assert.deepEqual(tourSignIn(device + '\nEnter this one-time code\nAB12-CD34E\n', 'codex'), { url: device, code: 'AB12-CD34E', pasteCode: false });
});

test('Google: show a code field and ignore documentation and untrusted links', () => {
  const url = 'https://accounts.google.com/o/oauth2/auth?state=demo';
  const output = url + '\nhttps://accounts.google.com.example.org/sign-in\nOr, paste the authorization code here and press Enter:\n';
  assert.deepEqual(tourSignIn(output, 'antigravity'), { url, pasteCode: true });
  assert.equal(tourSignIn('https://demo' + '@accounts.google.com/sign-in\n', 'antigravity'), null);
  assert.equal(tourSignIn('http://accounts.google.com/sign-in\n', 'antigravity'), null);
});

test('Google verification: keep the browser verification link and turn off the code prompt', () => {
  const oauth = 'https://accounts.google.com/o/oauth2/auth?state=demo';
  const verify = 'https://accounts.google.com/v3/signin/continue?plt=demo&continue=https://developers.google.com/gemini-code-assist/auth/auth_success_gemini';
  const direct = `Please verify your account in your browser to continue:\n${verify}\n\n[exited with code 1]\n`;
  assert.deepEqual(tourSignIn(direct, 'antigravity'), { url: verify, pasteCode: false, verify: true });
  const afterCode = `${oauth}\nOr, paste the authorization code here and press Enter:\nPlease verify your account in your browser to continue:\n${verify}\n`;
  assert.deepEqual(tourSignIn(afterCode, 'antigravity'), { url: verify, pasteCode: false, verify: true });
});

test('GitHub: recognize the device code and start the prompt without a visible terminal', () => {
  const url = 'https://github.com/login/device';
  const output = '! First copy your one-time code: 1A2B-3C4D\r\nPress Enter to open ' + url + ' in your browser... ';
  assert.deepEqual(tourSignIn(output, 'github'), { url, code: '1A2B-3C4D', pasteCode: false, startDevicePrompt: true });
  assert.equal(tourSignIn('See https://github.com/settings/tokens\n', 'github'), null);
});

test('GitHub without prompts (GH_PROMPT_DISABLED): the code and link show, nothing is typed into the terminal', () => {
  const url = 'https://github.com/login/device';
  const output = '\x1b]11;?\x1b\\\x1b[6n\x1b[0;33m!\x1b[0m Did you know that expiring tokens can be requested with \x1b[0;1;39m--expiring\x1b[0m? Read more at https://gh.io/gh-expiring-tokens\r\n\r\n'
    + '\x1b[0;31m!\x1b[0m Failed to copy one-time code to clipboard\r\n  exit status 1\r\n'
    + '\x1b[0;33m!\x1b[0m First copy your one-time code: \x1b[0;1;39m434E-C9C5\x1b[0m\r\n'
    + '\x1b[0;1;39mOpen this URL\x1b[0m to continue in your web browser: ' + url;
  assert.deepEqual(tourSignIn(output, 'github'), { url, code: '434E-C9C5', pasteCode: false });
  assert.deepEqual(tourSignIn(output + '\r\n', 'github'), { url, code: '434E-C9C5', pasteCode: false });
});

test('GitHub App sign-in (taskdesk github login): the code and the device page, also once the repo choice link follows', () => {
  const url = 'https://github.com/login/device';
  const signIn = `Sign in to GitHub for Taskdesk.\nYour one-time code: BE80-FB21\nType it at ${url} (on any device), then authorize "Taskdesk Agents".\n`;
  assert.deepEqual(tourSignIn(signIn, 'github'), { url, code: 'BE80-FB21', pasteCode: false });
  const later = `${signIn}Signed in as octocat.\n\nNow pick the repositories Taskdesk may work in (all, or only some):\nhttps://github.com/apps/taskdesk-agents/installations/new\n`;
  assert.deepEqual(tourSignIn(later, 'github'), { url, code: 'BE80-FB21', pasteCode: false });
});

test('Claude: only its OAuth page, never another claude.ai page (an installer link)', () => {
  assert.equal(tourSignIn('curl -fsSL https://claude.ai/install.sh | bash\n', 'claude'), null);
  assert.equal(tourSignIn('See https://claude.ai/settings\n', 'claude'), null);
  assert.equal(tourSignIn('Open https://claude.com/cai/oauth/authorize?x=1\n', 'claude')?.url, 'https://claude.com/cai/oauth/authorize?x=1');
});

test('pasteCodeDelayMs: Claude waits before showing the manual code fallback, other providers show it immediately', () => {
  assert.equal(pasteCodeDelayMs('claude', true), CLAUDE_CODE_FALLBACK_MS);
  assert.equal(pasteCodeDelayMs('claude', false), null);
  // The printed link was opened (Taskdesk's tab in a web browser, or "Open sign-in page"): its page ends with a code.
  assert.equal(pasteCodeDelayMs('claude', true, true), 0);
  assert.equal(pasteCodeDelayMs('claude', false, true), null);
  assert.equal(pasteCodeDelayMs('antigravity', true), 0);
  assert.equal(pasteCodeDelayMs('codex', false), null);
  assert.equal(pasteCodeDelayMs('github', false), null);
});

test('TourSignIn: the authorization code form button submits the form', () => {
  const src = fs.readFileSync(new URL('./TourSignIn.tsx', import.meta.url), 'utf8');
  const form = src.match(/<form\b[^>]*onSubmit=\{submit\}[\s\S]*?<\/form>/)?.[0] ?? '';
  assert.ok(form, 'authorization code form exists in TourSignIn.tsx');
  const btn = form.match(/<Button\b[^>]*>/)?.[0] ?? '';
  assert.match(btn, /\btype=["']submit["']/, 'Button defaults to type="button" and needs type="submit" inside a form');
});
