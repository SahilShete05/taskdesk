const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { expandPath, insideAny } = require('./computeragent.cjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ca-path-'));
after(() => {
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {}
});

test('expandPath rejects NUL bytes', () => {
  assert.throws(() => expandPath('~/ok\0bad', '/home/alice', 'linux'), /Invalid path/);
});

test('insideAny detects symlinked paths into protected directories even for non-existent children', () => {
  const refusedDir = path.join(tmp, 'refused');
  const outsideDir = path.join(tmp, 'outside');
  fs.mkdirSync(refusedDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  const linkPath = path.join(outsideDir, 'to-refused');
  fs.symlinkSync(refusedDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');

  const target = path.join(linkPath, 'nested', 'secret.json');
  assert.equal(insideAny(target, [refusedDir]), true);
  assert.equal(insideAny(path.join(outsideDir, 'normal.txt'), [refusedDir]), false);
});
