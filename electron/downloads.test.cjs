const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const { safeName, freePath, attach } = require('./downloads.cjs');

test('a download name stays a plain file name', () => {
  assert.equal(safeName('taskdesk-oss-manager.md'), 'taskdesk-oss-manager.md');
  assert.equal(safeName('../../etc/passwd'), 'passwd');
  assert.equal(safeName('C:\\Users\\x\\evil.exe'), 'evil.exe');
  assert.equal(safeName('.bashrc'), 'bashrc');
  assert.equal(safeName('a\u0000b?.txt'), 'a_b_.txt');
  assert.equal(safeName(''), 'download');
  assert.equal(safeName('..'), 'download');
});

test('a long name is cut before its extension, to what the file system takes, never through a letter', () => {
  const long = safeName(`${'a'.repeat(250)}.pdf`);
  assert.equal(long, `${'a'.repeat(196)}.pdf`);
  // 3 bytes a letter: 200 letters would be 600 bytes, more than a folder entry may have (255).
  const cjk = safeName(`${'报告'.repeat(90)}.pdf`);
  assert.ok(cjk.endsWith('报告.pdf') || cjk.endsWith('报.pdf'), cjk);
  assert.ok(Buffer.byteLength(cjk) <= 200, String(Buffer.byteLength(cjk)));
  const emoji = safeName(`${'x'.repeat(195)}😀😀.txt`);
  assert.equal(emoji, `${'x'.repeat(195)}.txt`);
  // No extension: the name's start, as before.
  assert.equal(safeName('b'.repeat(300)), 'b'.repeat(200));
  assert.equal(safeName(`${'c'.repeat(250)}.tar.gz`), `${'c'.repeat(197)}.gz`);
});

test('a name already in the folder gets a number', () => {
  const taken = new Set([path.join('/d', 'chat.md'), path.join('/d', 'chat (2).md')]);
  assert.equal(freePath('/d', 'chat.md', (p) => taken.has(p)), path.join('/d', 'chat (3).md'));
  assert.equal(freePath('/d', 'notes', () => false), path.join('/d', 'notes'));
});

function fakeItem(name) {
  const item = new EventEmitter();
  item.getFilename = () => name;
  item.setSavePath = (p) => (item.saved = p);
  return item;
}

test('every download is saved into the folder without a dialog, and the page is told', () => {
  const ses = new EventEmitter();
  const told = [];
  attach(ses, { dir: () => '/home/x/Downloads', tell: (c, info) => told.push([c, info]), exists: () => false });
  const a = fakeItem('chat.md');
  const b = fakeItem('chat.md');
  ses.emit('will-download', {}, a, 'page');
  // A second one of the same name while the first still runs does not write into the same file.
  ses.emit('will-download', {}, b, 'page');
  assert.equal(a.saved, path.join('/home/x/Downloads', 'chat.md'));
  assert.equal(b.saved, path.join('/home/x/Downloads', 'chat (2).md'));
  a.emit('done', {}, 'completed');
  assert.deepEqual(told, [['page', { state: 'completed', name: 'chat.md', folder: 'Downloads' }]]);
});
