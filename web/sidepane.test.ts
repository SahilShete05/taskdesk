import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeTab, crumbs, humanSize, openTab, splitDiff, statusWord, toggleTab, tabLabel, parentOf, withLineEnds } from './sidepane.ts';

test('tabs: open focuses an open tab, adds a new one after the active one', () => {
  let p = openTab(null, { kind: 'changes' });
  p = openTab(p, { kind: 'files' });
  assert.equal(p.active, 1);
  p = openTab(p, { kind: 'changes' });
  assert.equal(p.active, 0);
  p = openTab(p, { kind: 'file', path: 'a/b.md' });
  assert.deepEqual(p.tabs.map(tabLabel), ['Changes', 'b.md', 'Files']);
  assert.equal(p.active, 1);
});

test('tabs: close picks the neighbour; the last one closes the pane', () => {
  const p = { tabs: [{ kind: 'changes' as const }, { kind: 'files' as const }, { kind: 'file' as const, path: 'x' }], active: 1 };
  assert.equal(closeTab(p, 1)?.active, 0);
  assert.equal(closeTab(p, 0)?.active, 0);
  assert.equal(closeTab(p, 2)?.active, 1);
  assert.equal(closeTab({ tabs: [{ kind: 'files' }], active: 0 }, 0), null);
});

test('toggle: the key of the active tab closes the pane', () => {
  const p = openTab(null, { kind: 'files' });
  assert.equal(toggleTab(p, { kind: 'files' }), null);
  assert.equal(toggleTab(p, { kind: 'changes' })?.tabs.length, 2);
});

test('paths', () => {
  assert.deepEqual(crumbs('docs/a.md'), [{ name: 'docs', path: 'docs' }, { name: 'a.md', path: 'docs/a.md' }]);
  assert.equal(parentOf('docs/a.md'), 'docs');
  assert.equal(parentOf('a.md'), '');
});

test('splitDiff: per file with counts', () => {
  const d = `diff --git a/a.ts b/a.ts
index 1..2 100644
--- a/a.ts
+++ b/a.ts
@@ -1,2 +1,2 @@
 keep
-old
+new
diff --git a/img.png b/img.png
Binary files a/img.png and b/img.png differ
diff --git a/n.md b/n.md
new file mode 100644
--- /dev/null
+++ b/n.md
@@ -0,0 +1 @@
+hi
\\ No newline at end of file
`;
  const f = splitDiff(d);
  assert.deepEqual(f.map((x) => [x.path, x.adds, x.dels]), [['a.ts', 1, 1], ['img.png', 0, 0], ['n.md', 1, 0]]);
  assert.deepEqual(f[0].lines.map((l) => l.kind), ['hunk', 'ctx', 'del', 'add']);
  assert.equal(f[1].lines[0].kind, 'meta');
});

test('splitDiff uses the same paths as git status for quoted names', () => {
  const diff = String.raw`diff --git "a/caf\303\251.txt" "b/caf\303\251.txt"
--- "a/caf\303\251.txt"
+++ "b/caf\303\251.txt"
@@ -1 +1 @@
-before
+++ b/not-a-path.txt
diff --git "a/logo \303\251.png" "b/logo \303\251.png"
Binary files "a/logo \303\251.png" and "b/logo \303\251.png" differ
diff --git a/old.txt "b/a\t\"b\\c.txt"
similarity index 100%
rename from old.txt
rename to "a\t\"b\\c.txt"
`;
  assert.deepEqual(splitDiff(diff).map((f) => [f.path, f.adds, f.dels]), [
    ['café.txt', 1, 1],
    ['logo é.png', 0, 0],
    ['a\t"b\\c.txt', 0, 0],
  ]);
  assert.deepEqual(splitDiff(diff)[0].lines.at(-1), { kind: 'add', text: '++ b/not-a-path.txt' });
});

test('statusWord', () => {
  assert.equal(statusWord('??'), 'New');
  assert.equal(statusWord('M'), 'Changed');
  assert.equal(statusWord('D'), 'Deleted');
});

test('unmerged paths show Conflict, including both-added and both-deleted paths', () => {
  for (const status of ['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']) {
    assert.equal(statusWord(status), 'Conflict', status);
  }
  assert.equal(statusWord('AM'), 'Added');
  assert.equal(statusWord('MD'), 'Deleted');
});

test('withLineEnds: a CRLF file stays CRLF after an edit in a textarea', () => {
  assert.equal(withLineEnds('a\nb\n', 'x\r\ny\r\n'), 'a\r\nb\r\n');
  assert.equal(withLineEnds('a\nb', 'x\ny\n'), 'a\nb');
});

test('humanSize: a size just under 1 MB reads 1.0 MB, not 1024 KB', () => {
  assert.equal(humanSize(512), '512 B');
  assert.equal(humanSize(1024), '1 KB');
  assert.equal(humanSize(1023 * 1024), '1023 KB');
  assert.equal(humanSize(1024 * 1024 - 1), '1.0 MB');
  assert.equal(humanSize(1023.5 * 1024), '1.0 MB');
  assert.equal(humanSize(1.5 * 1024 * 1024), '1.5 MB');
});
