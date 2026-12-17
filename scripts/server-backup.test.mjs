// Server backups (scripts/server/taskdesk-backup): default BACKUP_PATHS must include the server secrets folder
// (/srv/taskdesk/secrets, or TASKDESK_SECRETS_DIR) when it exists, so restoring a backup does not lose free vault
// decryption keys or server-managed tokens, while skipping it on fresh servers where it has not been created yet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./server/taskdesk-backup', import.meta.url));

function runBackup({ secretsExists, customPaths, stateDirs = [] }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-backup-test-'));
  try {
    const bin = path.join(tmp, 'bin');
    fs.mkdirSync(bin);
    const log = path.join(tmp, 'restic.log');
    // Stub id (pretend root) and restic (record exact argv for every call).
    fs.writeFileSync(path.join(bin, 'id'), '#!/usr/bin/env bash\necho 0\n', { mode: 0o755 });
    fs.writeFileSync(
      path.join(bin, 'restic'),
      `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> ${JSON.stringify(log)}\nexit 0\n`,
      { mode: 0o755 },
    );
    const secretsDir = path.join(tmp, 'secrets');
    if (secretsExists) fs.mkdirSync(secretsDir, { mode: 0o700 });
    const stateRoot = path.join(tmp, 'root');
    for (const dir of stateDirs) fs.mkdirSync(path.join(stateRoot, dir), { recursive: true });
    const envFile = path.join(tmp, 'backup.env');
    fs.writeFileSync(
      envFile,
      [
        'RESTIC_REPOSITORY=/tmp/fake-repo',
        customPaths ? `BACKUP_PATHS=${JSON.stringify(customPaths)}` : '',
      ].filter(Boolean).join('\n') + '\n',
    );
    const lastOk = path.join(tmp, 'last-ok');
    execFileSync('bash', [SCRIPT, 'run'], {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH ?? '/usr/bin:/bin'}`,
        TASKDESK_BACKUP_ENV: envFile,
        TASKDESK_SECRETS_DIR: secretsDir,
        TASKDESK_STATE_ROOT: stateRoot,
        BACKUP_LAST_OK: lastOk,
      },
      encoding: 'utf8',
    });
    const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
    const backupLine = calls.find((l) => l.startsWith('backup ')) ?? '';
    return { backupLine, secretsDir, stateRoot, lastOkExists: fs.existsSync(lastOk) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('taskdesk-backup: default BACKUP_PATHS includes secrets dir when present and skips when absent', () => {
  const withSecrets = runBackup({ secretsExists: true });
  assert.ok(withSecrets.lastOkExists);
  assert.ok(withSecrets.backupLine.includes('/srv/taskdesk/data'), withSecrets.backupLine);
  assert.ok(withSecrets.backupLine.includes('/etc/taskdesk'), withSecrets.backupLine);
  assert.ok(withSecrets.backupLine.includes('/home'), withSecrets.backupLine);
  assert.ok(withSecrets.backupLine.includes(withSecrets.secretsDir), `expected secrets dir in: ${withSecrets.backupLine}`);

  const withoutSecrets = runBackup({ secretsExists: false });
  assert.ok(withoutSecrets.lastOkExists);
  assert.ok(!withoutSecrets.backupLine.includes(withoutSecrets.secretsDir), `should omit missing secrets dir: ${withoutSecrets.backupLine}`);
});

test('taskdesk-backup: explicit BACKUP_PATHS overrides the default list verbatim', () => {
  const custom = runBackup({ secretsExists: true, customPaths: '/srv/custom-a /srv/custom-b' });
  assert.ok(custom.backupLine.endsWith('/srv/custom-a /srv/custom-b'), custom.backupLine);
  assert.ok(!custom.backupLine.includes(custom.secretsDir), custom.backupLine);
});

// Without Headscale's database and keys a restored server is a new network: every computer and phone has to join again.
test('taskdesk-backup: default BACKUP_PATHS includes the state kept under /var/lib when present', () => {
  const dirs = ['/var/lib/headscale', '/var/lib/taskdesk-mesh', '/var/lib/taskdesk-accounts'];
  const all = runBackup({ secretsExists: false, stateDirs: dirs });
  const paths = all.backupLine.split(' ');
  for (const dir of dirs) assert.ok(paths.includes(all.stateRoot + dir), `expected ${dir} in: ${all.backupLine}`);

  const none = runBackup({ secretsExists: false });
  assert.ok(!none.backupLine.includes(none.stateRoot), `should omit missing state folders: ${none.backupLine}`);

  const custom = runBackup({ secretsExists: false, stateDirs: dirs, customPaths: '/srv/custom-a' });
  assert.ok(!custom.backupLine.includes(custom.stateRoot), custom.backupLine);
});

// `restic backup` ends with `code` and writes `stderr`; every other restic call works. `first`: bash restic runs before
// that. What the run did.
function runWithBackupResult(code, stderr, first = '') {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-backup-test-'));
  try {
    const bin = path.join(tmp, 'bin');
    fs.mkdirSync(bin);
    const log = path.join(tmp, 'restic.log');
    const errs = path.join(tmp, 'backup.err');
    fs.writeFileSync(errs, stderr);
    fs.writeFileSync(path.join(bin, 'id'), '#!/usr/bin/env bash\necho 0\n', { mode: 0o755 });
    fs.writeFileSync(
      path.join(bin, 'restic'),
      `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> ${JSON.stringify(log)}\n${first}\n` +
        `if [ "$1" = backup ]; then echo 'snapshot 1a2b3c4d saved'; cat ${JSON.stringify(errs)} >&2; exit ${code}; fi\nexit 0\n`,
      { mode: 0o755 },
    );
    const envFile = path.join(tmp, 'backup.env');
    fs.writeFileSync(envFile, `RESTIC_REPOSITORY=/tmp/fake-repo\nBACKUP_PATHS=${tmp}\n`);
    const lastOk = path.join(tmp, 'last-ok');
    const r = spawnSync('bash', [SCRIPT, 'run'], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? '/usr/bin:/bin'}`, TASKDESK_BACKUP_ENV: envFile, BACKUP_LAST_OK: lastOk },
      encoding: 'utf8',
    });
    const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
    return { status: r.status, stderr: r.stderr, lastOk: fs.existsSync(lastOk), forgot: calls.some((l) => l.startsWith('forget ')) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('taskdesk-backup: files deleted while restic ran do not fail the backup, other unreadable files do', () => {
  // restic 0.16 (Ubuntu 24.04) ends with 3 for a file that was gone when it read it; the snapshot is saved.
  const gone = 'error: lstat /home/td-alice/.claude/todos/a1.json: no such file or directory\nerror: open /srv/taskdesk/data/tasks.json.tmp: no such file or directory\nWarning: at least one source file could not be read\n';
  const ok = runWithBackupResult(3, gone);
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(ok.lastOk, 'the backup counts as done (doctor-server.sh)');
  assert.ok(ok.forgot, 'old snapshots are still forgotten');
  assert.match(ok.stderr, /no such file or directory/); // restic's lines stay in the journal
  assert.match(ok.stderr, /files deleted while the backup ran were left out/);

  // A file restic could not read is missing from the snapshot: the run fails as before.
  for (const stderr of [`${gone}error: open /home/td-alice/notes.md: permission denied\n`, 'error: read /home/td-alice/big.iso: input/output error\n', 'Warning: at least one source file could not be read\n']) {
    const bad = runWithBackupResult(3, stderr);
    assert.equal(bad.status, 3, stderr);
    assert.ok(!bad.lastOk && !bad.forgot, stderr);
  }
  // No snapshot (restic's fatal error) still fails at once.
  const fatal = runWithBackupResult(1, 'Fatal: unable to open repository\n');
  assert.equal(fatal.status, 1);
  assert.ok(!fatal.lastOk && !fatal.forgot);
});

// A run cut off in `forget` or `prune` leaves its exclusive lock in the repository. `restic unlock` removes it only when
// its process is gone.
test('taskdesk-backup: a lock left by a cut-off run is cleared, a live one is named', () => {
  const locked = (unlock) => `if [ "$1" = unlock ]; then ${unlock}; exit 0; fi
case " $* " in *" --no-lock "*) exit 0 ;; esac
[ -e "$0.unlocked" ] || { echo 'unable to create lock in backend: repository is already locked exclusively by PID 42' >&2; exit 1; }`;
  const dead = runWithBackupResult(0, '', locked('touch "$0.unlocked"'));
  assert.equal(dead.status, 0, dead.stderr);
  assert.ok(dead.lastOk && dead.forgot);

  const live = runWithBackupResult(0, '', locked(':'));
  assert.equal(live.status, 1);
  assert.ok(!live.lastOk);
  assert.match(live.stderr, /already locked/);
  assert.doesNotMatch(live.stderr, /No repository yet/);
});

// restic restores files with the old server's numeric ids. A restore to / gives each restored tree the ids its owner
// has on this server (scripts/server/taskdesk-backup, owners_here). Stubs: `id` knows this server's users, `stat`
// tells the restored folders' owners (the old server's ids), `chown` only records.
function runRestore(target, { here, old }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-restore-test-'));
  try {
    const bin = path.join(tmp, 'bin');
    const root = path.join(tmp, 'root');
    const log = path.join(tmp, 'chown.log');
    fs.mkdirSync(bin);
    for (const dir of Object.keys(old)) fs.mkdirSync(path.join(root, dir), { recursive: true });
    const stub = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
    const users = Object.entries(here).map(([u, [uid, gid]]) => `${u}) [ "$1" = -g ] && echo ${gid} || echo ${uid} ;;`).join('\n');
    stub('id', `[ $# -le 1 ] && { echo 0; exit 0; }\ncase "$2" in\n${users}\n*) exit 1 ;;\nesac`);
    const owners = Object.entries(old).map(([dir, [uid, gid]]) => `${JSON.stringify(path.join(root, dir))}) [ "$2" = %g ] && echo ${gid} || echo ${uid} ;;`).join('\n');
    stub('stat', `case "\${!#}" in\n${owners}\n*) echo 0 ;;\nesac`);
    stub('chown', `printf '%s\\n' "$*" >> ${JSON.stringify(log)}`);
    stub('restic', 'exit 0');
    const envFile = path.join(tmp, 'backup.env');
    fs.writeFileSync(envFile, 'RESTIC_REPOSITORY=/tmp/fake-repo\n');
    const where = target === '/' ? '/' : path.join(tmp, target);
    const res = spawnSync('bash', [SCRIPT, 'restore', 'latest', where], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TASKDESK_BACKUP_ENV: envFile, TASKDESK_STATE_ROOT: root, TASKDESK_SECRETS_DIR: '/srv/taskdesk/secrets' },
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, res.stderr);
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => l.replaceAll(root, '')) : [];
    const modes = Object.fromEntries(Object.keys(old).map((dir) => [dir, fs.statSync(path.join(root, dir)).mode & 0o777]));
    const targetMode = target === '/' ? null : fs.statSync(where).mode & 0o777;
    return { calls, modes, targetMode, stderr: res.stderr };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('taskdesk-backup: a restore to / gives each home and the service folders the ids of this server', () => {
  // Old server: alice 1002, bob 1003, taskdesk 1001, carol 1004. Here: alice and bob swapped, taskdesk 1005, no carol.
  const here = { 'td-alice': [1003, 1003], 'td-bob': [1002, 1002], taskdesk: [1005, 1005], ubuntu: [1000, 1000] };
  const old = {
    'home/td-alice': [1002, 1002],
    'home/td-bob': [1003, 1003],
    'home/td-carol': [1004, 1004],
    'home/ubuntu': [1000, 1000],
    'home/lost+found': [0, 0],
    'var/lib/taskdesk-accounts/alice': [1002, 1002],
    'srv/taskdesk': [1001, 1001],
    'srv/taskdesk/data': [1001, 1001],
    'srv/taskdesk/secrets': [1001, 1001],
  };
  const { calls, modes, stderr } = runRestore('/', { here, old });
  assert.deepEqual(calls, [
    '-R -h -P --from=1002 1003 /home/td-alice',
    '-R -h -P --from=:1002 :1003 /home/td-alice',
    '-R -h -P --from=1002 1003 /var/lib/taskdesk-accounts/alice',
    '-R -h -P --from=:1002 :1003 /var/lib/taskdesk-accounts/alice',
    '-R -h -P --from=1003 1002 /home/td-bob',
    '-R -h -P --from=:1003 :1002 /home/td-bob',
    '-h root:root /home/td-carol',
    '-h -P --from=1001 1005 /srv/taskdesk',
    '-h -P --from=:1001 :1005 /srv/taskdesk',
    '-R -h -P --from=1001 1005 /srv/taskdesk/data',
    '-R -h -P --from=:1001 :1005 /srv/taskdesk/data',
    '-R -h -P --from=1001 1005 /srv/taskdesk/secrets',
    '-R -h -P --from=:1001 :1005 /srv/taskdesk/secrets',
  ]);
  // carol is not on this server: her home is root's only until she is added and the restore runs again.
  assert.equal(modes['home/td-carol'], 0o700);
  assert.match(stderr, /no user td-carol here/);
});

test('taskdesk-backup: a restore elsewhere changes no owners and the new target folder is root only', () => {
  const { calls, targetMode } = runRestore('elsewhere', { here: { 'td-alice': [1003, 1003] }, old: { 'home/td-alice': [1002, 1002] } });
  assert.deepEqual(calls, []);
  assert.equal(targetMode, 0o700);
});

// Headscale writes its SQLite database while the backup runs: restic gets a consistent `sqlite3 .backup` dump in
// /var/backups/taskdesk/headscale, never the live file. Here a writer commits rows the whole time.
async function runNetworkBackup({ brokenSqlite = false } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-backup-hs-'));
  const root = path.join(tmp, 'root');
  const hs = path.join(root, 'var/lib/headscale');
  fs.mkdirSync(hs, { recursive: true });
  const db = path.join(hs, 'db.sqlite');
  // A Python of its own, started here and not forked: on macOS a child of os.fork() can crash in sqlite3.connect
  // (#3635), which left the table empty with no error. It says "ready" after its first commit, and its exit is checked.
  const writer = spawn('python3', ['-I', '-c', `
import sqlite3, sys, time
c = sqlite3.connect(sys.argv[1]); c.execute('pragma journal_mode=wal'); c.execute('create table n (id integer primary key, k blob)'); c.commit()
end = time.time() + 1.5
c.execute('insert into n (k) values (randomblob(4096))'); c.commit()
print('ready', flush=True)
while time.time() < end:
    c.execute('insert into n (k) values (randomblob(4096))'); c.commit()
`, db], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  writer.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
  const exited = once(writer, 'close');
  await new Promise((resolve, reject) => {
    writer.stdout.setEncoding('utf8').on('data', (d) => { out += d; if (out.includes('ready')) resolve(); });
    exited.then(([code]) => reject(new Error(`the writer ended before its first commit (${code}): ${err}`)), reject);
  });
  try {
    const bin = path.join(tmp, 'bin');
    fs.mkdirSync(bin);
    const log = path.join(tmp, 'restic.log');
    fs.writeFileSync(path.join(bin, 'id'), '#!/usr/bin/env bash\necho 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(bin, 'restic'), `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> ${JSON.stringify(log)}\nexit 0\n`, { mode: 0o755 });
    if (brokenSqlite) fs.writeFileSync(path.join(bin, 'sqlite3'), '#!/usr/bin/env bash\necho "database is locked" >&2; exit 5\n', { mode: 0o755 });
    const envFile = path.join(tmp, 'backup.env');
    fs.writeFileSync(envFile, 'RESTIC_REPOSITORY=/tmp/fake-repo\n');
    const lastOk = path.join(tmp, 'last-ok');
    const r = spawnSync('bash', [SCRIPT, 'run'], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TASKDESK_BACKUP_ENV: envFile, TASKDESK_SECRETS_DIR: path.join(tmp, 'none'), TASKDESK_STATE_ROOT: root, BACKUP_LAST_OK: lastOk },
      encoding: 'utf8',
    });
    const backupLine = fs.readFileSync(log, 'utf8').split('\n').find((l) => l.startsWith('backup ')) ?? '';
    const dump = path.join(root, 'var/backups/taskdesk/headscale/db.sqlite');
    const check = fs.existsSync(dump) ? execFileSync('sqlite3', [dump, 'pragma quick_check; select count(*) > 0 from n;'], { encoding: 'utf8' }).trim() : '';
    const [code] = await exited;
    assert.equal(code, 0, `the writer failed: ${err}`);
    return { status: r.status, stderr: r.stderr, backupLine, root, check, lastOk: fs.existsSync(lastOk) };
  } finally {
    writer.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('taskdesk-backup: Headscale\'s live database goes into the backup as a consistent dump', async () => {
  const r = await runNetworkBackup();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.check, 'ok\n1');
  const args = r.backupLine.split(' ');
  assert.ok(args.includes(`${r.root}/var/backups/taskdesk/headscale`), r.backupLine);
  for (const f of ['db.sqlite', 'db.sqlite-wal', 'db.sqlite-shm']) assert.ok(r.backupLine.includes(`--exclude ${r.root}/var/lib/headscale/${f}`), r.backupLine);

  // No dump: everything else is still backed up, and the run fails with a message.
  const bad = await runNetworkBackup({ brokenSqlite: true });
  assert.equal(bad.status, 1);
  assert.ok(bad.lastOk && bad.backupLine.includes(`${bad.root}/var/lib/headscale`), bad.backupLine);
  assert.ok(!bad.backupLine.includes('/var/backups/taskdesk/headscale'), bad.backupLine);
  assert.match(bad.stderr, /not the Taskdesk network's database/);
});

test('taskdesk-backup: a restore to / puts the dump back as Headscale\'s database', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-restore-hs-'));
  try {
    const root = path.join(tmp, 'root');
    const hs = path.join(root, 'var/lib/headscale');
    const dumpDir = path.join(root, 'var/backups/taskdesk/headscale');
    fs.mkdirSync(hs, { recursive: true });
    fs.mkdirSync(dumpDir, { recursive: true });
    fs.writeFileSync(path.join(dumpDir, 'db.sqlite'), 'dump');
    fs.writeFileSync(path.join(hs, 'db.sqlite-wal'), 'stale');
    const bin = path.join(tmp, 'bin');
    fs.mkdirSync(bin);
    const me = [process.getuid(), process.getgid()];
    fs.writeFileSync(path.join(bin, 'id'), `#!/usr/bin/env bash\ncase "$*" in "-u headscale") echo ${me[0]} ;; "-g headscale") echo ${me[1]} ;; -u|"") echo 0 ;; *) exit 1 ;; esac\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(bin, 'restic'), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
    const envFile = path.join(tmp, 'backup.env');
    fs.writeFileSync(envFile, 'RESTIC_REPOSITORY=/tmp/fake-repo\n');
    const r = spawnSync('bash', [SCRIPT, 'restore', 'latest', '/'], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TASKDESK_BACKUP_ENV: envFile, TASKDESK_STATE_ROOT: root, TASKDESK_SECRETS_DIR: '/srv/taskdesk/secrets' },
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(path.join(hs, 'db.sqlite'), 'utf8'), 'dump');
    assert.equal(fs.statSync(path.join(hs, 'db.sqlite')).mode & 0o777, 0o600);
    assert.ok(!fs.existsSync(path.join(hs, 'db.sqlite-wal')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
