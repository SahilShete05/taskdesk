const test = require('node:test');
const assert = require('node:assert/strict');
const { approvalUrl, openArgs, closeScript, frontScript } = require('./approval.cjs');

const GUARD = 'https://guard.example.ts.net:8443/?r=ab12';

test('approvalUrl: https pages only', () => {
  assert.equal(approvalUrl(GUARD), GUARD);
  assert.equal(approvalUrl('http://guard.example/'), null);
  assert.equal(approvalUrl('javascript:alert(1)'), null);
  assert.equal(approvalUrl('https://localhost/'), null);
  assert.equal(approvalUrl('https://localhost./'), null);
  assert.equal(approvalUrl('https://taskdesk.localhost/'), null);
  assert.equal(approvalUrl('https://127.0.0.1/'), null);
  assert.equal(approvalUrl('https://0.0.0.0/'), null);
  assert.equal(approvalUrl('https://[::1]/'), null);
  assert.equal(approvalUrl('https://[::ffff:127.0.0.1]/'), null);
  assert.equal(approvalUrl('https://[::ffff:0.0.0.0]/'), null);
  assert.equal(approvalUrl('https://localhosting.example/approve'), 'https://localhosting.example/approve');
  assert.equal(approvalUrl('not a url'), null);
});

test('approvalUrl: only IPv4 loopback is refused, not host names that start with 127.', () => {
  assert.equal(approvalUrl('https://example.com'), 'https://example.com/');
  assert.equal(approvalUrl('https://127.0.0.1/'), null);
  assert.equal(approvalUrl('https://127.255.255'), null);
  assert.equal(approvalUrl('https://127.1/'), null);
  assert.equal(approvalUrl('https://2130706433/'), null);
});

test('openArgs: a small Chrome app window on the page, on the screen', () => {
  const a = openArgs(GUARD, { x: 0, y: 0, width: 1200, height: 900 }, { x: 0, y: 0, width: 1440, height: 900 });
  assert.deepEqual(a.slice(0, 4), ['-na', 'Google Chrome', '--args', `--app=${GUARD}`]);
  assert.ok(a.includes('--window-size=460,720'));
  assert.ok(a.includes('--window-position=716,64'));
  const b = openArgs(GUARD, { x: 1300, y: 800, width: 400, height: 300 }, { x: 0, y: 0, width: 1440, height: 900 });
  assert.ok(b.includes('--window-position=980,180'));
});

test('closeScript: closes the windows on that page, quotes cannot break out', () => {
  assert.match(closeScript(GUARD), /starts with "https:\/\/guard\.example\.ts\.net:8443\/"/);
  assert.doesNotMatch(closeScript('https://x.example/a"b\\c'), /a"b/);
  assert.match(closeScript(GUARD, { exact: true }), /starts with "https:\/\/guard\.example\.ts\.net:8443\/\?r=ab12"/);
});

test('frontScript: raises the window of this request and activates Chrome, quotes cannot break out', () => {
  const s = frontScript(GUARD);
  assert.match(s, /starts with "https:\/\/guard\.example\.ts\.net:8443\/\?r=ab12"/);
  assert.match(s, /set index of w to 1/);
  assert.match(s, /activate/);
  assert.doesNotMatch(frontScript('https://x.example/a"b\\c'), /a"b/);
});

test('secureDnsBlocks: Secure DNS in secure mode cannot find a tailnet page', () => {
  const { secureDnsBlocks } = require('./approval.cjs');
  const secure = JSON.stringify({ dns_over_https: { mode: 'secure', templates: 'https://dns.google/dns-query{?dns}' } });
  assert.equal(secureDnsBlocks(secure, GUARD), true);
  assert.equal(secureDnsBlocks(secure, 'https://guard.example.com/'), false, 'a public name resolves');
  assert.equal(secureDnsBlocks(JSON.stringify({ dns_over_https: { mode: 'automatic' } }), GUARD), false);
  assert.equal(secureDnsBlocks('not json', GUARD), false);
});
