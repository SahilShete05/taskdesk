// Server first, then the person's computer, end to end in one process: a paired computer over the real channel
// (macagent.ts ↔ macchannel.ts, as in macplace.test.ts), the runner's placement before a turn. A busy server sends a
// person's turn to the computer; with the computer offline it waits ("Waiting for room"), takes later messages along,
// and starts when the computer connects; Start now starts it on the server; Off and a server with room change nothing.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-placeflow-'));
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
fs.writeFileSync(
  path.join(data, 'people.json'),
  JSON.stringify({ people: [{ id: 'ann', name: 'Ann', logins: ['ann@example.com'], linuxUser: 'td-ann', admin: true, git: { name: 'ann', email: 'ann@example.com' }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' }] }),
);
// An ACP agent whose command the computer does not have (agentready.ts): it never runs there.
fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify([{ id: 'muse', kind: 'acp', agent: 'muse-code', name: 'Muse Code', models: [''] }]));
// The computer's `claude`: ends at once (the turn there fails; only where it ran matters here).
fs.mkdirSync(path.join(dir, '.local', 'bin'), { recursive: true });
fs.writeFileSync(path.join(dir, '.local', 'bin', 'claude'), '#!/bin/sh\nexit 3\n', { mode: 0o755 });
const sock = path.join(dir, 'serve.sock');
process.env.TASKDESK_MAC_CHANNEL_URL = `ws+unix://${sock}:`;

const mc = await import('./macchannel.ts');
const agent = await import('./macagent.ts');
const macplace = await import('./macplace.ts');
const providers = await import('./providers.ts');
const store = await import('./store.ts');
const runner = await import('./runner.ts');
const placement = await import('./placement.ts');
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

test('the computer says which agent CLIs it has; one it lacks never runs there', async () => {
  await until('agents reported', () => !!mc.macStatus('ann').info?.agents?.['muse']);
  const agents = mc.macStatus('ann').info!.agents!;
  assert.equal(agents.claude?.cli, true, 'the fake claude in ~/.local/bin');
  assert.equal(agents.muse?.cli, false);
  const muse = providers.getProvider('muse');
  const host = mc.macStatus('ann').host!;
  assert.equal(macplace.macAgentProblem(muse, 'ann'), `Muse Code is not installed on ${host}: install it and sign in there.`);
  assert.equal(macplace.macAgentProblem(providers.getProvider('claude'), 'ann'), null);
  assert.equal(runner.fitsPlace(muse, { place: 'my-mac', owner: 'ann' }), false, 'no automatic move onto it there');
  // A task already there: the turn stops with the reason, never a usage limit, and stays (its work may not be pushed).
  const t = store.createTask({ prompt: 'fix it', cwd, model: '', provider: 'muse', place: 'my-mac', owner: 'ann', createdBy: { kind: 'person', person: 'ann' } } as Parameters<typeof store.createTask>[0]);
  await say(t.id, 'hello');
  await until('the turn ended', () => !store.getTask(t.id)?.busy && store.getEvents(t.id).some((e) => e.kind === 'error'));
  const err = store.getEvents(t.id).find((e) => e.kind === 'error');
  assert.match(err && 'text' in err ? String(err.text) : '', /Muse Code is not installed on .*Run this chat on/);
  assert.equal(store.getTask(t.id)?.place, 'my-mac');
  assert.equal(runner.providerLimitedUntil('ann', 'muse'), null);
  store.updateTask(t.id, { status: 'archived' });
});

test('Off (the default): a busy server keeps the task', async () => {
  const t = newTask();
  void say(t.id, t.prompt);
  await until('turn started', () => texts(t.id).length > 1);
  assert.equal(store.getTask(t.id)?.place, undefined);
  assert.equal(store.getTask(t.id)?.placeWait ?? null, null);
  runner.stop(t.id);
});

test('When the server is busy: the turn goes to the computer, with an activity row and a note', async () => {
  asPerson('ann', () => saveSettings({ useMac: 'busy' }));
  const t = newTask();
  void say(t.id, t.prompt);
  await until('moved to the computer', () => store.getTask(t.id)?.place === 'my-mac');
  assert.ok(store.getEvents(t.id).some((e) => e.kind === 'activity' && /Moved to .*CPU was 95 %/.test(e.text)));
  assert.ok(texts(t.id).some((x) => /This chat runs on your computer/.test(x)));
  runner.stop(t.id);
});

test("the person's task limit on the computer (macTasks): full at 1, room again at 2, and no limit (null)", async () => {
  const there = newTask('Already working there');
  store.updateTask(there.id, { place: 'my-mac', busy: true });
  try {
    asPerson('ann', () => saveSettings({ macTasks: 1 }));
    const t = newTask();
    await say(t.id, t.prompt);
    assert.match(store.getTask(t.id)!.placeWait!.reason, /1 of 1 chats already work on your computer/);
    asPerson('ann', () => saveSettings({ macTasks: 2 }));
    await runner.retryPlaceWaits();
    await until('started on the computer', () => store.getTask(t.id)?.place === 'my-mac');
    runner.stop(t.id);
    // Unlimited (null): starts even when tasks are already working there.
    asPerson('ann', () => saveSettings({ macTasks: 1 }));
    const t2 = newTask('Second waiting task');
    await say(t2.id, t2.prompt);
    assert.match(store.getTask(t2.id)!.placeWait!.reason, /\d+ of 1 chats already work on your computer/);
    asPerson('ann', () => saveSettings({ macTasks: null }));
    await runner.retryPlaceWaits();
    await until('started on the computer with no limit', () => store.getTask(t2.id)?.place === 'my-mac');
    runner.stop(t2.id);
  } finally {
    store.updateTask(there.id, { busy: false, status: 'archived' });
    asPerson('ann', () => saveSettings({ macTasks: 3 }));
  }
});

test('two tasks starting together share one Mac slot; stopping the first frees it before its folder check returns', async () => {
  const folder = placement.placementDeps.folder;
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  let checking = false;
  placement.placementDeps.folder = async (person, cwd) => {
    if (!checking) {
      checking = true;
      await blocked;
    }
    return folder(person, cwd);
  };
  asPerson('ann', () => saveSettings({ macTasks: 1 }));
  const a = newTask();
  const b = newTask();
  try {
    const first = say(a.id, a.prompt);
    await until('first folder check', () => checking);
    await say(b.id, b.prompt);
    assert.match(store.getTask(b.id)?.placeWait?.reason ?? '', /1 of 1 chats/);
    assert.equal(store.getTask(b.id)?.place, undefined);
    runner.stop(a.id);
    await runner.retryPlaceWaits();
    assert.equal(store.getTask(b.id)?.place, 'my-mac');
    release();
    await first;
    assert.equal(store.getTask(a.id)?.place, undefined, 'the stopped turn never moves');
  } finally {
    release();
    placement.placementDeps.folder = folder;
    runner.stop(a.id);
    runner.stop(b.id);
    asPerson('ann', () => saveSettings({ macTasks: 3 }));
  }
});

test('a waiting turn reserves the Mac while preparing its folder and frees the slot if that fails', async () => {
  const macFolder = placement.placementDeps.macFolder;
  const a = newTask();
  const b = newTask();
  const full = newTask();
  store.updateTask(full.id, { place: 'my-mac', busy: true });
  asPerson('ann', () => saveSettings({ macTasks: 1 }));
  let fail!: () => void;
  const blocked = new Promise<void>((resolve) => { fail = resolve; });
  let preparing = false;
  placement.placementDeps.macFolder = async (person, id, cwd, log) => {
    if (id !== a.id) return macFolder(person, id, cwd, log);
    preparing = true;
    await blocked;
    throw new Error('clone failed');
  };
  try {
    await say(a.id, a.prompt);
    assert.ok(store.getTask(a.id)?.placeWait);
    store.updateTask(full.id, { busy: false });
    const retry = runner.retryPlaceWaits();
    await until('preparing the waiting task', () => preparing);
    await say(b.id, b.prompt);
    assert.ok(store.getTask(b.id)?.placeWait);
    fail();
    await retry;
    assert.ok(texts(a.id).some((x) => x.includes('clone failed')));
    await runner.retryPlaceWaits();
    assert.equal(store.getTask(b.id)?.place, 'my-mac');
  } finally {
    fail();
    placement.placementDeps.macFolder = macFolder;
    store.updateTask(full.id, { busy: false, status: 'archived' });
    runner.stop(a.id);
    runner.stop(b.id);
    asPerson('ann', () => saveSettings({ macTasks: 3 }));
  }
});

test('a message while the placement is decided goes along with that turn, never a second turn', async () => {
  const folder = placement.placementDeps.folder;
  const waiting: (() => void)[] = [];
  placement.placementDeps.folder = (p, c) => new Promise((r) => waiting.push(() => r(folder(p, c))));
  const t = newTask();
  void say(t.id, t.prompt);
  await new Promise((r) => setTimeout(r, 50));
  void say(t.id, 'and also the lint');
  await new Promise((r) => setTimeout(r, 50));
  for (const go of waiting) go();
  await until('moved to the computer', () => store.getTask(t.id)?.place === 'my-mac');
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(store.getEvents(t.id).filter((e) => e.kind === 'activity' && /^Moved to /.test(e.text)).length, 1, 'one move, one turn');
  placement.placementDeps.folder = folder;
  runner.stop(t.id);
});

test('the computer cannot get the folder (its git login fails): the turn stays on the server with a note', async () => {
  const macFolder = placement.placementDeps.macFolder;
  placement.placementDeps.macFolder = async () => {
    throw new Error('Could not clone https://github.com/acme/app.git on the Mac: remote: Invalid username or token.');
  };
  try {
    const t = newTask();
    void say(t.id, t.prompt);
    await until('the note', () => texts(t.id).some((x) => /could not take this chat .*so it goes on on /.test(x)));
    await until('turn started', () => store.getTask(t.id)?.busy === true || store.getTask(t.id)?.status !== 'working');
    assert.equal(store.getTask(t.id)?.place, undefined, 'still on the server');
    assert.ok(texts(t.id).some((x) => /Invalid username or token/.test(x)), 'the reason is shown');
    assert.equal(store.getEvents(t.id).filter((e) => e.kind === 'activity' && /^Moved to /.test(e.text)).length, 0);
    runner.stop(t.id);
  } finally {
    placement.placementDeps.macFolder = macFolder;
  }
});

test('a server with room keeps it; a task that needs the server stays', async () => {
  busy = false;
  const a = newTask();
  void say(a.id, a.prompt);
  await until('turn started', () => texts(a.id).length > 1);
  assert.equal(store.getTask(a.id)?.place, undefined);
  runner.stop(a.id);
  busy = true;
  const b = newTask('Sign in to the dashboard and download the invoices');
  void say(b.id, b.prompt);
  await until('turn started', () => texts(b.id).length > 1);
  assert.equal(store.getTask(b.id)?.place, undefined);
  runner.stop(b.id);
});

test('computer offline: the task waits, later messages go along, it starts there when the computer connects', async () => {
  agent.stopMacAgent();
  await until('offline', () => !mc.macConnected('ann'));
  const t = newTask();
  await say(t.id, t.prompt);
  const w = store.getTask(t.id)!;
  assert.ok(w.placeWait, 'waiting for room');
  assert.match(w.placeWait!.reason, /busy over the last 5 minutes, and your computer is offline/);
  assert.equal(w.status, 'working');
  assert.equal(w.busy, false, 'no session');
  assert.ok(texts(t.id).some((x) => x.startsWith('Waiting for room:')));
  await say(t.id, 'and also the lint');
  assert.match(store.getTask(t.id)!.placeWait!.text, /Fix the failing unit test\n\nand also the lint/);
  assert.equal(texts(t.id).filter((x) => x.startsWith('Waiting for room:')).length, 1, 'one note');
  assert.equal(runner.neverStarted(store.getTask(t.id)!), false, 'a restart does not start it by itself');
  agent.startMacAgent();
  await until('back', () => mc.macConnected('ann'));
  await runner.retryPlaceWaits();
  await until('started on the computer', () => store.getTask(t.id)?.place === 'my-mac');
  assert.equal(store.getTask(t.id)?.placeWait ?? null, null);
  runner.stop(t.id);
});

test('Start now starts a waiting task on the server; Stop drops the wait', async () => {
  agent.stopMacAgent();
  await until('offline', () => !mc.macConnected('ann'));
  const a = newTask();
  await say(a.id, a.prompt);
  assert.ok(store.getTask(a.id)?.placeWait);
  assert.equal(runner.startHeld(a.id, null, 'Started now on this server.'), true);
  assert.equal(store.getTask(a.id)?.placeWait ?? null, null);
  assert.equal(store.getTask(a.id)?.place, undefined);
  assert.ok(texts(a.id).includes('Started now on this server.'));
  runner.stop(a.id);
  const b = newTask();
  await say(b.id, b.prompt);
  assert.ok(store.getTask(b.id)?.placeWait);
  runner.stop(b.id);
  assert.equal(store.getTask(b.id)?.placeWait ?? null, null);
});

test('waiting too long: it starts on the server', async () => {
  const t = newTask();
  await say(t.id, t.prompt);
  const pw = store.getTask(t.id)!.placeWait!;
  store.updateTask(t.id, { placeWait: { ...pw, since: Date.now() - 31 * 60_000 } });
  await runner.retryPlaceWaits();
  assert.equal(store.getTask(t.id)?.placeWait ?? null, null);
  assert.equal(store.getTask(t.id)?.place, undefined);
  assert.ok(texts(t.id).some((x) => /Starting on this server: waited 31 min/.test(x)));
  runner.stop(t.id);
});

test('a waiting turn whose computer cannot get the folder starts on the server, not in an error', async () => {
  agent.stopMacAgent();
  await until('offline', () => !mc.macConnected('ann'));
  const t = newTask();
  await say(t.id, t.prompt);
  assert.ok(store.getTask(t.id)?.placeWait, 'waiting for room');
  const macFolder = placement.placementDeps.macFolder;
  placement.placementDeps.macFolder = async () => {
    throw new Error('Could not clone https://github.com/acme/app.git on the Mac: remote: Invalid username or token.');
  };
  try {
    agent.startMacAgent();
    await until('back', () => mc.macConnected('ann'));
    await runner.retryPlaceWaits();
    assert.equal(store.getTask(t.id)?.placeWait ?? null, null, 'started');
    assert.equal(store.getTask(t.id)?.place, undefined, 'on the server');
    assert.ok(texts(t.id).some((x) => /could not take this chat .*Invalid username or token/.test(x)));
    runner.stop(t.id);
  } finally {
    placement.placementDeps.macFolder = macFolder;
  }
});

test('a task that must stay says why in the task, once per reason', async () => {
  asPerson('ann', () => saveSettings({ useMac: 'busy' }));
  const folder = placement.placementDeps.folder;
  placement.placementDeps.folder = async () => ({ git: true, origin: false, changed: 0, ahead: 0, upstream: false });
  try {
    const t = newTask();
    void say(t.id, t.prompt);
    await until('turn started', () => texts(t.id).length > 1);
    runner.stop(t.id);
    const stays = () => store.getEvents(t.id).filter((e) => e.kind === 'activity' && /^Stays on .*: its folder is not a git repository/.test(e.text)).length;
    assert.equal(stays(), 1);
    assert.equal(store.getTask(t.id)?.place, undefined);
    // The same reason again: no second row.
    await until('idle', () => !store.getTask(t.id)?.busy);
    void say(t.id, 'and the other test too');
    await until('second turn', () => texts(t.id).some((x) => x === 'and the other test too'));
    runner.stop(t.id);
    assert.equal(stays(), 1);
  } finally {
    placement.placementDeps.folder = folder;
  }
});

test('a turn that waits for room holds the task: Run now and a due scheduled run both wait', async () => {
  busy = true;
  asPerson('ann', () => saveSettings({ useMac: 'busy' }));
  agent.stopMacAgent();
  await until('offline', () => !mc.macConnected('ann'));
  const t = newTask();
  await say(t.id, t.prompt);
  assert.ok(store.getTask(t.id)?.placeWait, 'waiting for room');
  assert.equal(store.getTask(t.id)?.busy, false);
  store.updateTask(t.id, { workflow: { jobs: [
    { id: 'now', cron: '0 * * * *', prompt: 'RUN NOW CHECK', nextRunAt: Date.now() + 3_600_000 },
  ] } } as never);
  assert.equal(runner.runJobNow(t.id, 'now'), 'It is busy now. Try again when this run has ended.');
  store.updateTask(t.id, { workflow: { jobs: [
    { id: 'due', cron: '0 * * * *', prompt: 'DUE CHECK', nextRunAt: Date.now() - 1000 },
  ] } } as never);
  runner.tick();
  await new Promise((r) => setTimeout(r, 500)); // allow: negative check that no scheduled run starts within 500 ms
  assert.equal(texts(t.id).some((x) => x.includes('RUN NOW CHECK') || x.includes('DUE CHECK')), false, 'a scheduled run took the waiting turn\'s place');
  assert.ok(store.getTask(t.id)?.placeWait, 'still waiting for room');
  runner.stop(t.id);
});

test('memory pressure holds local starts including system turns, then releases the oldest per retry', async () => {
  asPerson('ann', () => saveSettings({ useMac: 'off' }));
  const load = placement.placementDeps.load;
  let psi: number | null = 68;
  placement.placementDeps.load = () => ({ ...load(), psiFull60: psi });
  const first = newTask();
  const second = newTask();
  try {
    await say(first.id, 'first message');
    await say(first.id, 'second message');
    await asPerson('ann', () => runner.send(second.id, 'wake up', 'continue', 'system'));
    const held = store.getTask(first.id)!.placeWait!;
    assert.equal(held.reason, placement.MEMORY_WAIT);
    assert.equal(held.text, 'first message\n\nsecond message');
    assert.equal(held.evIds!.length, 2);
    assert.equal(store.getTask(second.id)!.placeWait?.by, 'system');
    // A restart drops the in-memory start. Restore just what the task saved to disk.
    const persisted = JSON.parse(JSON.stringify(held));
    runner.dropHeld(first.id);
    store.updateTask(first.id, { placeWait: { ...persisted, since: Date.now() - 3_600_000 } });
    await say(first.id, 'third message after restart');
    assert.equal(store.getTask(first.id)!.placeWait!.text, 'first message\n\nsecond message\n\nthird message after restart');
    assert.equal(store.getTask(first.id)!.placeWait!.evIds!.length, 3);
    psi = placement.LIMITS.psiFull;
    await runner.retryPlaceWaits();
    assert.equal(store.getTask(first.id)!.busy, false);
    assert.ok(store.getTask(first.id)!.placeWait);
    psi = placement.LIMITS.psiFull - 0.01;
    await runner.retryPlaceWaits();
    assert.equal(store.getTask(first.id)!.placeWait, null);
    assert.ok(store.getTask(second.id)!.placeWait);
    psi = null;
    await runner.retryPlaceWaits();
    assert.equal(store.getTask(second.id)!.placeWait, null);
  } finally {
    runner.stop(first.id);
    runner.stop(second.id);
    placement.placementDeps.load = load;
  }
});

test('a chat that frees the server starts under high memory pressure', async () => {
  const load = placement.placementDeps.load;
  placement.placementDeps.load = () => ({ ...load(), psiFull60: 68 });
  const t = store.createTask({ prompt: 'Free up this server', cwd, model: 'claude-sonnet-4-5', owner: 'ann', systemFix: true, createdBy: { kind: 'person', person: 'ann' } } as Parameters<typeof store.createTask>[0]);
  try {
    await say(t.id, t.prompt);
    assert.equal(store.getTask(t.id)!.placeWait ?? null, null, 'a server fix must not wait for room');
    assert.equal(texts(t.id).some((x) => x.startsWith('Waiting for room')), false);
  } finally {
    runner.stop(t.id);
    placement.placementDeps.load = load;
  }
});

test('Start now overrides high pressure and stopping a waiting turn cancels its retry', async () => {
  const load = placement.placementDeps.load;
  placement.placementDeps.load = () => ({ ...load(), psiFull60: 68 });
  const t = newTask();
  const cancelled = newTask();
  try {
    await say(t.id, t.prompt);
    assert.equal(runner.startHeld(t.id), true);
    assert.equal(store.getTask(t.id)!.busy, true);
    assert.equal(store.getTask(t.id)!.placeWait, null);
    await say(cancelled.id, cancelled.prompt);
    runner.stop(cancelled.id);
    await runner.retryPlaceWaits();
    assert.equal(store.getTask(cancelled.id)!.placeWait, null);
    assert.equal(store.getTask(cancelled.id)!.busy, false);
  } finally {
    runner.stop(t.id);
    placement.placementDeps.load = load;
  }
});

test('priority waiting chats resume ahead of older non-priority waiting chats', async () => {
  const load = placement.placementDeps.load;
  let psi: number | null = 68;
  placement.placementDeps.load = () => ({ ...load(), psiFull60: psi });
  const older = newTask();
  const urgent = newTask();
  try {
    await say(older.id, older.prompt);
    await say(urgent.id, urgent.prompt);
    store.updateTask(urgent.id, { priority: { at: Date.now(), until: null } });
    assert.ok(store.getTask(older.id)!.placeWait);
    assert.ok(store.getTask(urgent.id)!.placeWait);
    psi = placement.LIMITS.psiFull - 0.01;
    await runner.retryPlaceWaits();
    assert.equal(store.getTask(urgent.id)!.placeWait, null, 'priority chat resumes first');
    assert.ok(store.getTask(older.id)!.placeWait, 'older non-priority chat waits for the next slot');
  } finally {
    runner.stop(older.id);
    runner.stop(urgent.id);
    placement.placementDeps.load = load;
  }
});
