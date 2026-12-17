// "I'm closing my computer" end to end in one process: a paired computer over the real channel (macagent.ts ↔
// macchannel.ts), tasks on it, closeComputer in the runner. An idle task moves with its unpushed work pushed from the
// folder on the computer; a working agent gets the closing note, is stopped when it does not end in time, and goes on
// on the server; no new turns go to the computer until it connects again.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-closeflow-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_PEOPLE_HOME = path.join(dir, 'homes');
process.env.TASKDESK_MAC_FAILOVER = '0';
process.env.SHELL = '/bin/sh';
process.env.TASKDESK_CLOSE_WAIT_MS = '1500';
process.env.TASKDESK_ACCOUNT_TEST_TOKEN = 'tok-test-123';
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
fs.writeFileSync(
  path.join(data, 'people.json'),
  JSON.stringify({ people: [{ id: 'ann', name: 'Ann', logins: ['ann@example.com'], linuxUser: 'td-ann', admin: true, git: { name: 'ann', email: 'ann@example.com' }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' }] }),
);
// The computer's `claude`: an agent that works on and on (it never ends its step by itself).
fs.mkdirSync(path.join(dir, '.local', 'bin'), { recursive: true });
fs.writeFileSync(path.join(dir, '.local', 'bin', 'claude'), '#!/bin/sh\nexec sleep 60\n', { mode: 0o755 });
const sock = path.join(dir, 'serve.sock');
process.env.TASKDESK_MAC_CHANNEL_URL = `ws+unix://${sock}:`;

const mc = await import('./macchannel.ts');
const agent = await import('./macagent.ts');
await import('./macplace.ts');
const store = await import('./store.ts');
const runner = await import('./runner.ts');
const placement = await import('./placement.ts');
const closing = await import('./closing.ts');
const { callApi } = await import('./tools.ts');
const { asPerson, saveSettings } = await import('./settings.ts');

mc.setWhois(async () => ({ node: { id: 'nMac', name: 'anns-mac' }, os: 'macOS', login: 'ann@example.com' }));
const { markSocketConn } = await import('./routes/router.ts');
const server = http.createServer((_q, r) => r.end());
server.on('connection', markSocketConn);
server.on('upgrade', (req, socket, head) => {
  req.headers['x-forwarded-for'] = '100.64.0.201';
  void mc.handleMacUpgrade(req, socket, head, { person: 'ann', actor: { kind: 'person', person: 'ann' } });
});
await new Promise<void>((r) => server.listen(sock, r));
after(() => {
  agent.stopMacAgent();
  server.close();
});

// The server's load and the folder, as the runner reads them.
let busy = true;
placement.placementDeps.load = () => ({ cpus: 8, cpuPct5: busy ? 95 : 10, memAvailableMb: 16_000, memTotalMb: 32_000, psiFull60: 0 });
placement.placementDeps.folder = async () => ({ git: true, origin: true, changed: 0, ahead: 0, upstream: true });
placement.LIMITS.macMemMb = 0; // the test machine's load must not decide
placement.LIMITS.macMemPct = 101;
placement.LIMITS.macCpuPct = 101;
const cwd = path.join(dir, 'homes', 'td-ann', 'repo');
fs.mkdirSync(cwd, { recursive: true });
const newTask = (prompt = 'Fix the failing unit test') => store.createTask({ prompt, cwd, model: 'claude-sonnet-4-5', owner: 'ann', createdBy: { kind: 'person', person: 'ann' } } as Parameters<typeof store.createTask>[0]);
const say = (id: string, text: string) => asPerson('ann', () => runner.send(id, text, 'continue', 'person', undefined, { person: 'ann' }));
const texts = (id: string) => store.getEvents(id).map((e) => ('text' in e ? String(e.text) : ''));

test('pair the computer', async () => {
  agent.startMacAgent();
  await until('pending', () => agent.macAgentStatus().state === 'waiting-for-ok');
  mc.answerPairing('ann', true);
  await until('connected with spawn', () => mc.macCanSpawn('ann'));
});

// The task's folder on the computer: the computer's home is this test's HOME, so homes/td-ann/repo is <dir>/repo there.
const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
const git = (where: string, ...a: string[]) => execFileSync('git', a, { cwd: where, env: gitEnv, encoding: 'utf8' }).trim();
const origin = path.join(dir, 'origin.git');
const onMac = path.join(dir, 'repo');

test('an idle task: its work left on the computer is pushed, it moves to the server and starts nothing', async () => {
  git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
  git(dir, 'clone', '-q', origin, onMac);
  git(onMac, 'checkout', '-q', '-b', 'main');
  fs.writeFileSync(path.join(onMac, 'a.txt'), 'start\n');
  git(onMac, 'add', '-A');
  git(onMac, 'commit', '-q', '-m', 'start');
  git(onMac, 'push', '-q', '-u', 'origin', 'main');
  git(onMac, 'checkout', '-q', '-b', 'feat');
  fs.writeFileSync(path.join(onMac, 'a.txt'), 'half done\n');
  fs.writeFileSync(path.join(onMac, 'notes.txt'), 'not tracked\n');
  const t = newTask();
  store.updateTask(t.id, { place: 'my-mac', sessionId: 's1', sessionPlace: 'my-mac', status: 'input', pending: 'reply' });
  const res = await runner.closeComputer('ann');
  assert.equal(res.length, 1);
  assert.equal(res[0].wip.length, 1, 'one checkout');
  const w = res[0].wip[0].result;
  assert.equal(w.kind, 'pushed');
  assert.match(w.branch!, new RegExp(`^taskdesk/wip-${t.id}-\\d{8}-\\d{6}$`));
  assert.equal(w.untracked, 1);
  assert.equal(git(origin, 'show', `${w.branch}:a.txt`), 'half done');
  assert.equal(git(onMac, 'status', '--porcelain'), 'M a.txt\n?? notes.txt', 'the checkout is as it was (unstaged change, untracked file)');
  const now = store.getTask(t.id)!;
  assert.equal(now.place, undefined);
  assert.equal(now.status, 'input', 'an idle task stays idle');
  assert.ok(store.getEvents(t.id).some((e) => e.kind === 'activity' && /Moved to .*closing the computer/.test(e.text)));
  assert.ok(texts(t.id).some((x) => x.includes(`to the branch \`${w.branch}\``) && /1 new file that git does not track yet stays there/.test(x)));
  // Closing again later (the task went back to the computer): a branch of its own, no clash with the first.
  store.updateTask(t.id, { place: 'my-mac', sessionPlace: 'my-mac' });
  fs.writeFileSync(path.join(onMac, 'a.txt'), 'more\n');
  await new Promise((r) => setTimeout(r, 1100));
  const again = await runner.closeComputer('ann');
  assert.equal(again[0].wip[0].result.kind, 'pushed');
  assert.notEqual(again[0].wip[0].result.branch, w.branch);
});

test('two tasks in one folder each push only their own files; a worktree a task made next to it is pushed too', async () => {
  const origin2 = path.join(dir, 'origin2.git');
  const shared = path.join(dir, 'shared');
  git(dir, 'init', '-q', '--bare', '-b', 'main', origin2);
  git(dir, 'clone', '-q', origin2, shared);
  git(shared, 'checkout', '-q', '-b', 'main');
  for (const f of ['a.txt', 'b.txt']) fs.writeFileSync(path.join(shared, f), 'start\n');
  git(shared, 'add', '-A');
  git(shared, 'commit', '-q', '-m', 'start');
  git(shared, 'push', '-q', '-u', 'origin', 'main');
  const wt = path.join(dir, 'shared-slug');
  git(shared, 'worktree', 'add', '-q', '-b', 'slug', wt);
  fs.writeFileSync(path.join(shared, 'a.txt'), 'by A\n');
  fs.writeFileSync(path.join(shared, 'b.txt'), 'by B\n');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'A in its worktree\n');
  const sharedCwd = path.join(dir, 'homes', 'td-ann', 'shared');
  fs.mkdirSync(sharedCwd, { recursive: true });
  const mk = (prompt: string) => store.createTask({ prompt, cwd: sharedCwd, model: 'claude-sonnet-4-5', owner: 'ann', createdBy: { kind: 'person', person: 'ann' } } as Parameters<typeof store.createTask>[0]);
  const a = mk('Task A');
  const b = mk('Task B');
  for (const [t, s] of [[a, 'sa'], [b, 'sb']] as const) store.updateTask(t.id, { place: 'my-mac', sessionId: s, sessionPlace: 'my-mac', status: 'input', pending: 'reply' });
  const edit = (id: string, file: string) => store.addEvent(id, { kind: 'tool', name: 'Edit', summary: file, input: '{}', file });
  edit(a.id, path.join(shared, 'a.txt'));
  store.addEvent(a.id, { kind: 'tool', name: 'Bash', summary: 'worktree', input: JSON.stringify({ command: `cd ${shared} && git worktree add ../shared-slug -b slug` }) });
  edit(a.id, path.join(wt, 'a.txt'));
  edit(b.id, path.join(shared, 'b.txt'));
  const res = await runner.closeComputer('ann');
  const of = (id: string) => res.find((r) => r.taskId === id)!.wip;
  const ra = of(a.id);
  assert.deepEqual(ra.map((w) => w.dir), [fs.realpathSync(shared), fs.realpathSync(wt)]);
  assert.ok(ra.every((w) => w.result.kind === 'pushed'));
  assert.equal(git(origin2, 'show', `${ra[0].result.branch}:a.txt`), 'by A');
  assert.equal(git(origin2, 'show', `${ra[0].result.branch}:b.txt`), 'start', "B's change is not in A's push");
  assert.equal(ra[0].result.others, 1);
  assert.equal(git(origin2, 'show', `${ra[1].result.branch}:a.txt`), 'A in its worktree');
  const rb = of(b.id);
  assert.equal(rb.length, 1);
  assert.equal(git(origin2, 'show', `${rb[0].result.branch}:b.txt`), 'by B');
  assert.equal(git(origin2, 'show', `${rb[0].result.branch}:a.txt`), 'start', "A's change is not in B's push");
  assert.ok(texts(a.id).some((x) => /Another chat works in this folder too/.test(x) && x.includes(`\`${ra[1].result.branch}\``)), 'the chat names both pushes and the shared folder');
  assert.equal(git(shared, 'status', '--porcelain'), 'M a.txt\n M b.txt', 'the checkout is as it was (git() trims)');
});

test('only the person closes the computer, never an agent', async () => {
  const { register } = await import('./routes/mac.ts');
  let handler: ((ctx: never, req: never, res: never, url: URL) => Promise<unknown>) | null = null;
  register({ add: (h: never) => (handler = h) } as never);
  const call = async (ctx: Record<string, unknown>) => {
    const req = Object.assign(new (await import('node:stream')).PassThrough(), { method: 'POST', url: '/api/mac/closing', headers: { 'content-type': 'application/json' } });
    req.end('{}');
    let status = 0;
    const res = { writeHead: (s: number) => ((status = s), res), setHeader: () => {}, end: () => {}, statusCode: 0 };
    await handler!({ person: 'ann', ...ctx } as never, req as never, res as never, new URL('http://x/api/mac/closing'));
    return status || res.statusCode;
  };
  const t = newTask();
  store.updateTask(t.id, { place: 'my-mac', status: 'input', pending: 'reply' });
  assert.equal(await call({ actor: { kind: 'agent', person: 'ann', taskId: t.id } }), 403);
  assert.equal(await call({ actor: { kind: 'person', person: 'ann' }, via: t.id }), 403, 'a person call an agent made for them');
  assert.equal(store.getTask(t.id)?.place, 'my-mac', 'nothing moved');
  assert.equal(await call({ actor: { kind: 'person', person: 'ann' } }), 200);
  await until('moved by the person', () => store.getTask(t.id)?.place === undefined);
});

test('a message during the move waits and starts on the server; two close requests run once', async () => {
  // The push takes a moment (a pre-push hook on the computer): the message comes while the task is moving.
  fs.writeFileSync(path.join(onMac, '.git', 'hooks', 'pre-push'), '#!/bin/sh\nsleep 2\n', { mode: 0o755 });
  fs.writeFileSync(path.join(onMac, 'a.txt'), 'during\n');
  const t = newTask();
  store.updateTask(t.id, { place: 'my-mac', sessionId: 's2', sessionPlace: 'my-mac', status: 'input', pending: 'reply' });
  const p1 = runner.closeComputer('ann');
  const p2 = runner.closeComputer('ann');
  assert.equal(p1, p2, 'the second request joins the first');
  await new Promise((r) => setTimeout(r, 500));
  await say(t.id, 'also fix the docs');
  assert.equal(runner.isRunning(t.id), false, 'no turn on the computer');
  assert.equal(store.getTask(t.id)?.place, 'my-mac', 'still moving');
  let placeAtStart: string | undefined = 'not started';
  const watch = setInterval(() => {
    if (runner.isRunning(t.id) && placeAtStart === 'not started') placeAtStart = store.getTask(t.id)?.place;
  }, 10);
  const res = await p1;
  assert.equal(res.filter((r) => r.taskId === t.id).length, 1);
  await until('the held turn started', () => placeAtStart !== 'not started' || store.getEvents(t.id).some((e) => e.kind === 'error' || (e.kind === 'status' && /account|Claude/.test(e.text) && e.at > Date.now() - 5000)));
  clearInterval(watch);
  assert.ok(placeAtStart === undefined || placeAtStart === 'not started', 'it started on the server');
  assert.equal(store.getTask(t.id)?.place, undefined);
  assert.equal(texts(t.id).filter((x) => /is closing the computer now/.test(x)).length, 0, 'an idle task gets no closing note');
  assert.equal(texts(t.id).filter((x) => /It goes on here now/.test(x)).length, 1);
  fs.rmSync(path.join(onMac, '.git', 'hooks', 'pre-push'));
  runner.stop(t.id);
});

test('while closing, no new turn goes to the computer', async () => {
  asPerson('ann', () => saveSettings({ useMac: 'prefer' }));
  const t = newTask();
  const d = await runner.placeDecision(store.getTask(t.id)!, t.prompt);
  assert.notEqual(d?.where, 'mac');
  assert.match(d!.reason, /closing your computer/);
});

test('a working agent hears it, is stopped when it does not end in time, and goes on on the server', async () => {
  // The computer connects again: it takes turns again (onMacReady), so this one starts there.
  agent.stopMacAgent();
  await until('offline', () => !mc.macConnected('ann'));
  agent.startMacAgent();
  await until('back', () => mc.macCanSpawn('ann'));
  await until('closing mark cleared on connect', () => !closingFlag());
  const t = newTask('Refactor the parser');
  store.updateTask(t.id, { place: 'my-mac' });
  void say(t.id, t.prompt);
  await until('working on the computer', () => runner.isRunning(t.id)).catch((e) => {
    console.log(JSON.stringify(store.getEvents(t.id).map((x) => ('text' in x ? `${x.kind}: ${String(x.text).slice(0, 300)}` : x.kind))));
    throw e;
  });
  const started = Date.now();
  const res = await runner.closeComputer('ann');
  const mine = res.find((r) => r.taskId === t.id)!;
  assert.equal(mine.working, true);
  assert.equal(mine.stopped, true);
  assert.ok(Date.now() - started >= 1500, 'it got its time');
  const evs = store.getEvents(t.id);
  assert.ok(evs.some((e) => e.kind === 'user' && e.by === 'system' && /is closing the computer now.*Commit all your work in progress/.test(e.text)), 'the closing note');
  assert.ok(texts(t.id).some((x) => /moved to .*did not end within a minute and was stopped.*goes on here now/.test(x)));
  assert.ok(!evs.some((e) => e.kind === 'activity' && e.text === 'Stopped'), 'no plain "Stopped" row');
  await until('the continue note', () => store.getEvents(t.id).some((e) => e.kind === 'user' && e.by === 'system' && /closed the computer, so this chat moved to/.test(e.text)));
  assert.equal(store.getTask(t.id)?.place, undefined, 'goes on on the server');
  runner.stop(t.id);
});

test('a chat that waits for the computer goes on at once when the person moves it to the server', async () => {
  agent.stopMacAgent();
  await until('offline', () => !mc.macConnected('ann'));
  const t = newTask();
  store.updateTask(t.id, { place: 'my-mac', sessionId: 's3', sessionPlace: 'my-mac' });
  await say(t.id, 'Go on');
  assert.ok(store.getTask(t.id)!.macWait, 'waits for the computer');
  await callApi({ person: 'ann', actor: { kind: 'person', person: 'ann' } }, 'POST', `/api/tasks/${t.id}/place`, { place: 'mac' });
  assert.equal(store.getEvents(t.id).filter((e) => e.kind === 'user' && e.by === 'system' && /Check where you stopped and continue\.$/.test(e.text)).length, 1);
  runner.stop(t.id);
});

const closingFlag = () => closing.closingNow('ann');
