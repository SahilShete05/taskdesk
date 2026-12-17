// "Copy for my agent" in the tour (web/setupprompt.ts) and in its old copy
// (electron/setupprompt.cjs): the same prompt for the same setup, so the two can't drift apart (#1333).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { failurePrompt, fixPrompt, helpPrompt, setupAgentPrompt, troubleshootProgressPrompt } from './setupprompt.ts';
import type { SetupModel, SetupView } from './setupapp.ts';

const require = createRequire(import.meta.url);
const app = require('../electron/setupprompt.cjs');
const { viewOf } = require('../electron/setupclaim.cjs');

const server = { ip: '192.0.2.10', meshHost: '192-0-2-10.sslip.io', provider: 'hetzner' };
const LOG = ['Reading package lists...', 'E: Unable to locate package libfoo1', 'install.sh: step 3 failed (exit 100)'];
const views: Record<string, SetupView> = {
  'a failed step with its log': viewOf({ steps: [{ id: 'start', status: 'done' }, { id: 'code', status: 'done' }, { id: 'install', status: 'failed', text: 'apt-get exited with 100' }], server, log: LOG }),
  'a failed step without a log': viewOf({ steps: [{ id: 'install', status: 'failed', text: 'apt-get exited with 100' }], server, log: [] }),
  'a port closed from outside': viewOf({ steps: [{ id: 'start', status: 'done' }, { id: 'network', status: 'running' }], server, log: ['Waiting for the certificate'] }, { checks: { tcp: 'fail', udp: 'ok' } }),
  'an error of the watch, nothing reported yet': viewOf(null, { error: 'The setup relay did not answer.' }),
  'another provider, no address yet': viewOf({ steps: [{ id: 'start', status: 'failed', text: '' }], server: { provider: 'other' }, log: ['curl: (6) Could not resolve host'] }),
  'running fine': viewOf({ steps: [{ id: 'start', status: 'done' }, { id: 'code', status: 'running' }], server, log: [] }),
  'joined, with an old error': { ...viewOf({ joined: true, steps: [], server, log: LOG }), error: 'The setup relay did not answer.' },
};

for (const [name, v] of Object.entries(views)) {
  test(`the setup window builds the tour's prompt: ${name}`, () => {
    assert.equal(app.failurePrompt(v), failurePrompt(v));
    assert.equal(app.fixPrompt(v), fixPrompt(v));
    assert.equal(app.helpPrompt(v), helpPrompt(v));
  });
}

test('a failed step: its cause, the log and that install.sh goes on where it stopped', () => {
  const p = app.agentPrompt(views['a failed step with its log']);
  assert.match(p, /^My new Taskdesk server's setup stopped at "Install \(10 to 15 minutes\)": apt-get exited with 100/);
  assert.match(p, /The server: 192\.0\.2\.10 · 192-0-2-10\.sslip\.io · Hetzner \(Ubuntu 24\.04\)\./);
  assert.match(p, /running it again on the server goes on where it stopped/);
  assert.ok(p.includes(['```', ...LOG, '```'].join('\n')));
});

test('a closed port: what to open at the provider, never an API token in the chat', () => {
  const p = app.agentPrompt(views['a port closed from outside']);
  assert.match(p, /Checked from my computer: 443\/tcp closed, 3478\/udp open\./);
  assert.match(p, /The app's hint for Hetzner: open 443\/tcp, 8444\/tcp, 3478\/udp and 41642\/udp\./);
  assert.match(p, /Never ask me to paste an API token into the chat/);
});

test('nothing to copy while all goes well or once the watch is over', () => {
  assert.equal(app.agentPrompt(views['running fine']), '');
  assert.equal(app.agentPrompt(views['joined, with an old error']), '');
  assert.equal(app.agentPrompt(undefined), '');
  assert.notEqual(helpPrompt(views['joined, with an old error']), '', 'only the phase hides it, as in the tour');
});

test('setupAgentPrompt on S1 (where) does not infer server choice from radio selection', () => {
  const model: SetupModel = {
    active: true,
    saved: true,
    line: 'curl -fsSL https://taskdesk.dev/install.sh | TASKDESK_CLAIM=tok123 bash',
    cloud: '#cloud-config\nruncmd:\n  - curl -fsSL https://taskdesk.dev/install.sh | TASKDESK_CLAIM=tok123 bash',
    providers: [{ id: 'hetzner', name: 'Hetzner', kind: 'cloud', where: '', url: '', plan: '', steps: [], userData: '', prompt: 'HETZNER_PROMPT' }],
  };
  const pRent = setupAgentPrompt(model, { screen: 'where', where: 'rent', ownChoice: 'install', host: 'hetzner', other: 'lightsail' });
  const pExisting = setupAgentPrompt(model, { screen: 'where', where: 'existing', ownChoice: 'install', host: 'hetzner', other: 'lightsail' });
  assert.equal(pRent, pExisting, 'S1 prompt must be identical regardless of radio selection');
  assert.match(pRent, /Do you already have a Linux server you want to use, or should I set up a new one for you\?/);
  assert.match(pRent, /TASKDESK_CLAIM=tok123/);
  assert.match(pRent, /#cloud-config/);
  assert.match(pRent, /sudo taskdesk-join/);
  assert.equal(setupAgentPrompt(model, { screen: 'host', where: 'rent', ownChoice: 'install', host: 'hetzner', other: 'lightsail' }), 'HETZNER_PROMPT');
  assert.match(setupAgentPrompt(model, { screen: 'own-server', where: 'existing', ownChoice: 'install', host: 'hetzner', other: 'lightsail' }), /check whether Taskdesk is already installed/);
  assert.match(setupAgentPrompt(model, { screen: 'invite', where: 'existing', ownChoice: 'invite', host: 'hetzner', other: 'lightsail' }), /sudo taskdesk-join/);
});

test('troubleshootProgressPrompt includes status, questions, diagnostic steps, and real token', () => {
  const model: SetupModel = {
    active: true,
    saved: true,
    line: 'curl -fsSL https://taskdesk.dev/install.sh | TASKDESK_CLAIM=tok999 bash',
    cloud: '#cloud-config\nruncmd:\n  - echo tok999',
  };
  const pWait = troubleshootProgressPrompt(model, undefined, null);
  assert.match(pWait, /waiting for the first signal/i);
  assert.match(pWait, /First, ask me anything you need to know/);
  assert.match(pWait, /TASKDESK_CLAIM=tok999/);
  assert.match(pWait, /sudo taskdesk-join/);
  const pFail = troubleshootProgressPrompt(model, views['a failed step with its log'], null);
  assert.match(pFail, /setup failed at "Install \(10 to 15 minutes\)"/);
  assert.match(pFail, /E: Unable to locate package libfoo1/);
});
