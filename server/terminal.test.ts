// Terminals do not outlive their pane or their task: no client attached for the grace period, or the task archived
// or deleted, kills the shell (single-user here; multiplayer adds stopping its unit, see runner.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-terminal-'));
process.env.TASKDESK_DATA = dir;
process.env.SHELL = '/bin/bash';
const { openTerminal, attachTerminal, plainTail, killTerminal, runningTerminals, setTerminalGrace, clampResize, terminalOutput, writeTerminal, MAX_COLS, MAX_ROWS } = await import('./terminal.ts');
const store = await import('./store.ts');

/** A stand-in for the pane's WebSocket. */
class FakeSocket extends EventEmitter {
  send() {}
  close() {
    this.emit('close');
  }
}
const ws = () => new FakeSocket() as unknown as import('ws').WebSocket & FakeSocket;

/** Opens `sleep` in a terminal; resolves when it exits. */
function sleeper(taskId?: string) {
  let id = '';
  const exited = new Promise<number>((resolve) => {
    id = openTerminal({ cwd: dir, taskId, command: 'sleep 30', onExit: (code) => resolve(code) });
  });
  return { id, exited };
}
const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`still running after ${ms} ms`)), ms))]);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('plainTail: link and title codes go, the output between them stays', () => {
  const link = (url: string, text: string) => `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\`;
  assert.equal(plainTail(`see ${link('https://example.com/a', 'report.txt')} and ${link('https://example.com/b', 'log.txt')}\r\n`), 'see report.txt and log.txt\n');
  assert.equal(plainTail('\x1b]0;build\x1b\\\x1b[31merror: no space\x1b[0m\n\x1b]0;shell\x1b\\$ '), 'error: no space\n$ ');
  // The other end of such a code, BEL, also mixed with ESC \.
  assert.equal(plainTail('\x1b]0;a\x07one\x1b]0;b\x1b\\two\x1b]0;c\x07three'), 'onetwothree');
});

test('a terminal no pane attaches to is killed after the grace period', async () => {
  setTerminalGrace(200);
  const t = sleeper();
  assert.ok(runningTerminals().includes(t.id));
  await within(t.exited, 10_000);
  assert.ok(!runningTerminals().includes(t.id));
});

test('closing the pane kills the terminal after the grace period; reattaching in time keeps it', async () => {
  setTerminalGrace(400);
  const t = sleeper();
  const a = ws();
  attachTerminal(t.id, a);
  await wait(600); // attached: the grace period does not run
  assert.ok(runningTerminals().includes(t.id));
  a.close();
  await wait(150);
  const b = ws();
  attachTerminal(t.id, b); // reattached within the grace period (app reload)
  await wait(600);
  assert.ok(runningTerminals().includes(t.id), 'a reattached terminal keeps running');
  b.close();
  await within(t.exited, 10_000);
});

test('archiving or deleting a task kills its terminals, not those of other tasks', async () => {
  setTerminalGrace(60_000);
  const mk = () => store.createTask({ prompt: 'p', cwd: dir, model: 'm', createdBy: { kind: 'person', person: 'x' } } as Parameters<typeof store.createTask>[0]);
  const archived = mk();
  const deleted = mk();
  const other = mk();
  const a = sleeper(archived.id);
  const d = sleeper(deleted.id);
  const o = sleeper(other.id);
  store.updateTask(archived.id, { status: 'input' }); // any other change leaves it running
  await wait(200);
  assert.ok(runningTerminals(archived.id).includes(a.id));
  store.updateTask(archived.id, { status: 'archived', pending: null });
  store.deleteTask(deleted.id);
  await within(Promise.all([a.exited, d.exited]), 10_000);
  assert.deepEqual(runningTerminals(other.id), [o.id]);
  killTerminal(o.id);
  await within(o.exited, 10_000);
});

test('the requester can attach to an account sign-in terminal', async () => {
  const { openAccountTerminal } = await import('./routes/accounts.ts');
  const { canAttachTerminal } = await import('./authz.ts');
  const requester = { person: 'alice', actor: { kind: 'person' as const, person: 'alice' } };
  const id = openAccountTerminal(requester, { cwd: dir, command: 'true' });
  assert.equal(canAttachTerminal(requester, id), true);
  assert.equal(canAttachTerminal({ person: 'bob', actor: { kind: 'person', person: 'bob' } }, id), false);
});

test('writeTerminal types into a running terminal (a sign-in code from the phone), not into one that ended', async () => {
  const { until } = await import('./testuntil.ts');
  setTerminalGrace(60_000);
  let id = '';
  const exited = new Promise<number>((resolve) => {
    id = openTerminal({ cwd: dir, command: 'echo ready; read -r x; echo "got:$x"', onExit: (code) => resolve(code) });
  });
  await until('terminal ready', () => /ready/.test(terminalOutput(id)?.output ?? ''), 5_000);
  assert.equal(writeTerminal(id, '4/0AbCd\r'), true);
  await within(exited, 10_000);
  assert.match(terminalOutput(id)?.output ?? '', /got:4\/0AbCd/);
  assert.equal(writeTerminal(id, 'more\r'), false);
  assert.equal(writeTerminal('nope', 'x'), false);
});

test('clampResize: validates finite positive integers and clamps to safe PTY bounds', () => {
  assert.deepEqual(clampResize(120, 40), { cols: 120, rows: 40 });
  assert.deepEqual(clampResize(80.9, 24.7), { cols: 80, rows: 24 });
  assert.deepEqual(clampResize(10_000, 9_999), { cols: MAX_COLS, rows: MAX_ROWS });
  assert.equal(clampResize(0, 24), null);
  assert.equal(clampResize(-5, 24), null);
  assert.equal(clampResize(0.5, 24), null);
  assert.equal(clampResize(Number.NaN, 24), null);
  assert.equal(clampResize(Number.POSITIVE_INFINITY, 24), null);
  assert.equal(clampResize('80', 24), null);
  assert.equal(clampResize(80, null), null);
});

test('phone terminal input requires the task, person and session key; a secret echo never enters scrollback', async () => {
  const { phoneSession, phoneIO } = await import('./terminal.ts');
  setTerminalGrace(5000);
  let id = '';
  const ended = new Promise<string>(resolve => {
    id = openTerminal({ cwd: dir, taskId: 'phone', person: true, command: 'read -r value; echo "$value"', onExit: (_, output) => resolve(output) });
  });
  const { token } = phoneSession(id, true);
  assert.equal(phoneIO('other', 'phone', token), null);
  assert.equal(phoneIO(null, 'other', token), null);
  assert.equal(phoneIO(null, 'phone', id), null);
  assert.throws(() => phoneSession(id, false));
  assert.equal(terminalOutput(id), null);
  assert.equal(writeTerminal(id, 'other'), false);
  const other = ws();
  let closed = false;
  other.on('close', () => { closed = true });
  attachTerminal(id, other);
  assert.ok(closed);
  assert.deepEqual(phoneIO(null, 'phone', token, 'private-test-input\r'), {ok: true});
  assert.doesNotMatch(await within(ended, 6000), /private-test-input/);
  assert.equal(phoneIO(null, 'phone', token)?.exitCode, 0);
  assert.equal(phoneIO(null, 'phone', token, 'extra\r'), null);
});
