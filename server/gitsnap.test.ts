import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KEEP_SNAPSHOTS, changeStatsScript, parseRestore, parseSnapshot, pruneScript, restoreScript, snapshotRefs, snapshotScript } from './gitsnap.ts';
import { codexChangeStats } from './editstats.ts';

const sh = (script: string, cwd = os.tmpdir()) => execFileSync('bash', ['-c', script], { cwd, encoding: 'utf8' });
const git = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' } }).trim();

function repo() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-snap-')));
  git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'secret.env\nbuild/\n');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n');
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'b.ts'), 'export const b = 1;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

test('a snapshot keeps tracked and untracked files, never touches HEAD, the index or the files', () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\nTWO\n'); // changed, not staged
  fs.writeFileSync(path.join(dir, 'new.md'), 'draft\n'); // untracked
  fs.writeFileSync(path.join(dir, 'secret.env'), 'KEY=1\n'); // ignored
  git(dir, 'add', 'a.txt');
  const headBefore = git(dir, 'rev-parse', 'HEAD');
  const statusBefore = git(dir, 'status', '--porcelain');
  const snap = parseSnapshot(sh(snapshotScript(path.join(dir, 'src'), 'task1', 1000)));
  assert.ok(snap);
  assert.equal(snap.top, dir);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), headBefore);
  assert.equal(git(dir, 'status', '--porcelain'), statusBefore, 'index and files as they were');
  assert.equal(git(dir, 'rev-parse', `${snapshotRefs('task1')}/1000`), snap.commit);
  const files = git(dir, 'ls-tree', '-r', '--name-only', snap.commit).split('\n');
  assert.deepEqual(files.sort(), ['.gitignore', 'a.txt', 'new.md', 'src/b.ts']);
  assert.equal(git(dir, 'show', `${snap.commit}:a.txt`), 'one\nTWO');
});

test('restore: changed and deleted files come back, new files go, ignored files and HEAD stay', () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'keep-untracked.md'), 'mine\n');
  const snap = parseSnapshot(sh(snapshotScript(dir, 't2', 1)))!;
  // The agent works: edits, deletes, adds, and builds into an ignored folder.
  fs.writeFileSync(path.join(dir, 'a.txt'), 'changed\n');
  fs.rmSync(path.join(dir, 'src', 'b.ts'));
  fs.rmSync(path.join(dir, 'keep-untracked.md'));
  fs.writeFileSync(path.join(dir, 'added.ts'), 'x\n');
  fs.mkdirSync(path.join(dir, 'build'));
  fs.writeFileSync(path.join(dir, 'build', 'out.js'), 'bundle\n');
  fs.writeFileSync(path.join(dir, 'with space.txt'), 'y\n');
  git(dir, 'add', 'added.ts');
  git(dir, 'commit', '-q', '-m', 'agent commit');
  const head = git(dir, 'rev-parse', 'HEAD');

  const preview = parseRestore(sh(restoreScript(snap.top, snap.commit, true)));
  assert.equal(preview.canRewind, true);
  assert.deepEqual(preview.filesChanged!.sort(), ['a.txt', 'added.ts', 'keep-untracked.md', 'src/b.ts', 'with space.txt']);
  assert.ok(preview.insertions! > 0 && preview.deletions! > 0);
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'changed\n', 'a dry run changes nothing');

  const done = parseRestore(sh(restoreScript(snap.top, snap.commit, false)));
  assert.equal(done.canRewind, true);
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'one\ntwo\n');
  assert.equal(fs.readFileSync(path.join(dir, 'src', 'b.ts'), 'utf8'), 'export const b = 1;\n');
  assert.equal(fs.readFileSync(path.join(dir, 'keep-untracked.md'), 'utf8'), 'mine\n');
  assert.equal(fs.existsSync(path.join(dir, 'added.ts')), false);
  assert.equal(fs.existsSync(path.join(dir, 'with space.txt')), false);
  assert.equal(fs.readFileSync(path.join(dir, 'build', 'out.js'), 'utf8'), 'bundle\n', 'ignored files are never touched');
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head, 'HEAD stays');
  // Nothing differs any more.
  assert.deepEqual(parseRestore(sh(restoreScript(snap.top, snap.commit, true))).filesChanged, []);
});

test('restore keeps ignored files after the agent removes the ignore rules', () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'secret.env'), 'only copy');
  fs.writeFileSync(path.join(dir, 'src', '.gitignore'), '*.local\n');
  fs.writeFileSync(path.join(dir, 'src', 'dev.local'), 'mine');
  const snap = parseSnapshot(sh(snapshotScript(dir, 't-ign', 1)))!;
  for (const file of ['.gitignore', 'src/.gitignore']) fs.rmSync(path.join(dir, file));
  fs.writeFileSync(path.join(dir, 'made.ts'), 'x');
  const preview = parseRestore(sh(restoreScript(snap.top, snap.commit, true)));
  assert.deepEqual(preview.filesChanged!.sort(), ['.gitignore', 'made.ts', 'src/.gitignore']);
  assert.equal(parseRestore(sh(restoreScript(snap.top, snap.commit, false))).canRewind, true);
  assert.equal(fs.readFileSync(path.join(dir, 'secret.env'), 'utf8'), 'only copy');
  assert.equal(fs.readFileSync(path.join(dir, 'src', 'dev.local'), 'utf8'), 'mine');
  assert.equal(fs.existsSync(path.join(dir, 'made.ts')), false);
});

test('no git checkout, a gone snapshot, and pruning', () => {
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'td-nogit-'));
  assert.equal(parseSnapshot(sh(snapshotScript(plain, 't3'))), null);
  const dir = repo();
  assert.equal(parseRestore(sh(restoreScript(dir, 'a'.repeat(40), true))).canRewind, false);
  assert.match(parseRestore(sh(restoreScript(dir, 'a'.repeat(40), true))).error!, /gone/);
  assert.throws(() => restoreScript(dir, 'HEAD; rm -rf /', false));
  for (let i = 1; i <= KEEP_SNAPSHOTS + 3; i++) sh(snapshotScript(dir, 't3', i));
  const refs = () => git(dir, 'for-each-ref', '--format=%(refname)', `${snapshotRefs('t3')}/`).split('\n').filter(Boolean);
  assert.equal(refs().length, KEEP_SNAPSHOTS, 'only the newest stay');
  assert.ok(!refs().includes(`${snapshotRefs('t3')}/1`) && refs().includes(`${snapshotRefs('t3')}/${KEEP_SNAPSHOTS + 3}`));
  sh(pruneScript(dir, 't3'));
  assert.deepEqual(refs(), []);
  // A login shell's own lines around the answer are skipped.
  assert.deepEqual(parseSnapshot(`Welcome!\r\nTDSNAP ok ${'b'.repeat(40)} /x y\r\n`), { commit: 'b'.repeat(40), top: '/x y' });
  assert.deepEqual(parseRestore('TDSNAP n a.txt\r\nTDSNAP stat 1 2\r\nTDSNAP done\r\n'), { canRewind: true, filesChanged: ['a.txt'], insertions: 1, deletions: 2 });
});

test("Codex's file changes: each counted against the tree the one before left, from the turn's snapshot", () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\nthree\n'); // a change before the turn: not this turn's
  const snap = parseSnapshot(sh(snapshotScript(dir, 'task2', 1)));
  assert.ok(snap);
  // 1: an update in a subfolder (absolute path) and a new file (relative to the task's folder).
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n2\nthree\nfour\n');
  fs.writeFileSync(path.join(dir, 'src', 'c.ts'), 'x\ny\n');
  const first = codexChangeStats(sh(changeStatsScript(path.join(dir, 'src'), snap.commit, [path.join(dir, 'a.txt'), 'c.ts'])));
  assert.deepEqual([first?.added, first?.removed], [4, 1]);
  assert.match(first?.tree ?? '', /^[0-9a-f]{40}$/);
  // 2: the same file again counts only this change; a deleted file counts its lines.
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n2\nthree\nfour\nfive\n');
  fs.rmSync(path.join(dir, 'src', 'b.ts'));
  const second = codexChangeStats(sh(changeStatsScript(dir, first!.tree!, ['a.txt', 'src/b.ts'])));
  assert.deepEqual([second?.added, second?.removed], [1, 1]);
  // A path git never saw that is gone, next to one it knows: the known one still counts.
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
  const third = codexChangeStats(sh(changeStatsScript(dir, second!.tree!, ['gone.txt', 'a.txt'])));
  assert.deepEqual([third?.added, third?.removed], [0, 4]);
  // An ignored file and a base that is not there: counts from HEAD, never fails.
  fs.writeFileSync(path.join(dir, 'secret.env'), 'K=1\n');
  assert.ok(codexChangeStats(sh(changeStatsScript(dir, 'f'.repeat(40), ['secret.env']))));
  assert.equal(git(dir, 'diff', '--cached', '--name-only'), '', 'the index stays as it was');
  // No git: nothing.
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'td-nogit-'));
  assert.equal(codexChangeStats(sh(changeStatsScript(plain, 'HEAD', ['x']))), null);
  assert.throws(() => changeStatsScript(dir, 'HEAD', []));
  // A quote in a path stays one word.
  fs.writeFileSync(path.join(dir, "it's.md"), 'a\n');
  assert.deepEqual(codexChangeStats(sh(changeStatsScript(dir, 'HEAD', ["it's.md"])))?.added, 1);
});

test('restore: only the task\'s own folder; another task\'s files and the person\'s own stay', () => {
  const dir = repo();
  fs.mkdirSync(path.join(dir, 'pkg-a'));
  fs.mkdirSync(path.join(dir, 'pkg-b'));
  fs.writeFileSync(path.join(dir, 'pkg-a', 'a.txt'), 'a1\n');
  fs.writeFileSync(path.join(dir, 'pkg-b', 'b.txt'), 'b1\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'packages');
  // Task A takes its snapshot, then task B and the person work in the same checkout, and A edits its own file.
  const snap = parseSnapshot(sh(snapshotScript(path.join(dir, 'pkg-a'), 'task-a', 1)))!;
  fs.writeFileSync(path.join(dir, 'pkg-b', 'b.txt'), 'b2\n');
  fs.writeFileSync(path.join(dir, 'pkg-b', 'new-feature.txt'), 'b feature\n');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'mine\n');
  fs.writeFileSync(path.join(dir, 'pkg-a', 'a.txt'), 'a2\n');
  fs.writeFileSync(path.join(dir, 'pkg-a', 'made-by-a.txt'), 'x\n');

  const preview = parseRestore(sh(restoreScript(snap.top, snap.commit, true, path.join(dir, 'pkg-a'))));
  assert.deepEqual(preview.filesChanged!.sort(), ['pkg-a/a.txt', 'pkg-a/made-by-a.txt']);
  assert.equal(parseRestore(sh(restoreScript(snap.top, snap.commit, false, path.join(dir, 'pkg-a')))).canRewind, true);
  assert.equal(fs.readFileSync(path.join(dir, 'pkg-a', 'a.txt'), 'utf8'), 'a1\n');
  assert.equal(fs.existsSync(path.join(dir, 'pkg-a', 'made-by-a.txt')), false);
  assert.equal(fs.readFileSync(path.join(dir, 'pkg-b', 'b.txt'), 'utf8'), 'b2\n', 'task B\'s edit stays');
  assert.equal(fs.readFileSync(path.join(dir, 'pkg-b', 'new-feature.txt'), 'utf8'), 'b feature\n', 'task B\'s new file stays');
  assert.equal(fs.readFileSync(path.join(dir, 'notes.txt'), 'utf8'), 'mine\n', 'a file of the person stays');
});

test('restore detects a same-size edit made within the index timestamp', () => {
  const dir = repo();
  const file = path.join(dir, 'a.txt');
  const timestamp = new Date('2026-01-01T12:00:00Z');
  // Model a working tree whose mtime cannot distinguish two writes and whose ctime is not trusted.
  git(dir, 'config', 'core.trustctime', 'false');
  fs.utimesSync(file, timestamp, timestamp);
  git(dir, 'add', 'a.txt');
  fs.utimesSync(path.join(dir, '.git', 'index'), timestamp, timestamp);

  const snap = parseSnapshot(sh(snapshotScript(dir, 'same-size', 1)))!;
  fs.writeFileSync(file, 'one\nTWO\n');
  fs.utimesSync(file, timestamp, timestamp);

  const restore = parseRestore(sh(restoreScript(snap.top, snap.commit, false)));
  assert.equal(restore.canRewind, true);
  assert.deepEqual(restore.filesChanged, ['a.txt']);
  assert.equal(fs.readFileSync(file, 'utf8'), 'one\ntwo\n');
});
