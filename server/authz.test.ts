// Multiplayer authorization: the rules of authz.ts, the phone's per-person tokens (mobile.ts), and a real service
// (server/index.ts in a child process) with the unix socket of `tailscale serve`, the admin socket and the TCP port.
import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';
import WebSocket from 'ws';
import { PEOPLE, person, removeServiceDirs, req, startService, tempDir } from './testservice.ts';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-authz-'));
process.env.TASKDESK_DATA = data;
const { can, actorPerson, deniedMessage, visibleTo, mcpTokenFor, mcpTokenOk, mcpAllowed, dropMcpToken, issuedMcpToken, restoreMcpToken, openTurnMcpToken, turnMcpTokenOk, insideHome, canAttachTerminal, trackTerminal } = await import('./authz.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { reloadPeople } = await import('./people.ts');
const { mobileCtxFor, mobileTokenFor, mobileToken, mobileHandler } = await import('./mobile.ts');

function quiet<T>(fn: () => T): T {
  const orig = console.error;
  console.error = () => {};
  try {
    return fn();
  } finally {
    console.error = orig;
  }
}
function setPeople(on: boolean) {
  const file = path.join(data, 'people.json');
  if (on) fs.writeFileSync(file, JSON.stringify(PEOPLE));
  else fs.rmSync(file, { force: true });
  quiet(reloadPeople);
}

const ann = { person: 'ann', actor: { kind: 'person' as const, person: 'ann' } };
const bob = { person: 'bob', actor: { kind: 'person' as const, person: 'bob' } };
const bobsAgent = { person: 'bob', actor: { kind: 'agent' as const, taskId: 't1', person: 'bob' } };
const SHARED = ['read', 'reply', 'answer', 'next', 'todo', 'stop', 'resume', 'brief', 'linear'] as const;
const OWNER_ONLY = ['archive', 'unarchive', 'delete', 'rename', 'remind', 'schedule', 'model', 'place', 'command', 'terminal', 'open-claude'] as const;

describe('authz rules', () => {
  before(() => setPeople(true));
  after(() => setPeople(false));

  test('single-user: everything', () => {
    for (const a of [...SHARED, ...OWNER_ONLY]) assert.equal(can(LOCAL_CTX, { owner: 'bob' }, a), true, a);
    assert.equal(actorPerson(LOCAL_CTX), undefined);
  });

  test('teammate: shared actions only; owner: everything', () => {
    for (const a of SHARED) assert.equal(can(ann, { owner: 'bob' }, a), true, a);
    // The admin has no extra rights on another person's task.
    for (const a of OWNER_ONLY) assert.equal(can(ann, { owner: 'bob' }, a), false, a);
    for (const a of [...SHARED, ...OWNER_ONLY]) assert.equal(can(bob, { owner: 'bob' }, a), true, a);
    // An agent counts as its task's owner.
    assert.equal(can(bobsAgent, { owner: 'ann' }, 'reply'), true);
    assert.equal(can(bobsAgent, { owner: 'ann' }, 'archive'), false);
  });

  test('a task without owner: shared for all, owner-only actions for the admin', () => {
    assert.equal(can(bob, {}, 'reply'), true);
    assert.equal(can(bob, {}, 'archive'), false);
    assert.equal(can(ann, {}, 'archive'), true);
  });

  test('a Bot’s manager and team can send it back to Bots (archive/unarchive), not other owner-only actions', () => {
    const teamBot = { owner: 'ann', bot: { team: ['bob'] } };
    const managedBot = { owner: 'ann', bot: { manager: 'bob' } };
    const otherBot = { owner: 'ann', bot: { team: [] } };
    const channelBot = { owner: 'ann', channel: 'whatsapp', bot: { team: ['bob'], manager: 'bob' } };
    assert.equal(can(bob, teamBot, 'archive'), true);
    assert.equal(can(bob, teamBot, 'unarchive'), true);
    assert.equal(can(bob, teamBot, 'delete'), false);
    assert.equal(can(bob, teamBot, 'schedule'), false);
    assert.equal(can(bob, managedBot, 'archive'), true);
    assert.equal(can(bob, managedBot, 'unarchive'), true);
    assert.equal(can(bob, otherBot, 'archive'), false);
    assert.equal(can(bob, channelBot, 'archive'), false);
  });

  test('actor and messages', () => {
    assert.equal(actorPerson(ann), 'ann');
    assert.equal(actorPerson(bobsAgent), undefined);
    assert.equal(deniedMessage({ owner: 'bob' }, 'archive'), 'Only Bob can archive this chat.');
    assert.equal(deniedMessage({ owner: 'bob' }, 'terminal'), 'Only Bob can open a terminal of this chat.');
    assert.equal(deniedMessage({}, 'delete'), 'Only the admin can delete this chat.');
  });

  test('live messages: ui only to the owner, person-addressed only to that person', () => {
    const owner = (id: string) => (id === 'b1' ? 'bob' : undefined);
    assert.equal(visibleTo(ann, { type: 'event', taskId: 'b1' }, owner), true);
    assert.equal(visibleTo(ann, { type: 'delta', taskId: 'b1', text: 'x' }, owner), true);
    assert.equal(visibleTo(ann, { type: 'ui', taskId: 'b1' }, owner), false);
    assert.equal(visibleTo(bob, { type: 'ui', taskId: 'b1' }, owner), true);
    assert.equal(visibleTo(ann, { type: 'ui', taskId: 'x' }, owner), true); // no owner: the admin
    assert.equal(visibleTo(bob, { type: 'ui', taskId: 'x' }, owner), false);
    assert.equal(visibleTo(ann, { type: 'account', person: 'bob' }, owner), false);
    assert.equal(visibleTo(LOCAL_CTX, { type: 'ui', taskId: 'b1' }, owner), true);
  });

  test('terminals: only their owner attaches', () => {
    trackTerminal('term1', 'bob');
    assert.equal(canAttachTerminal(bob, 'term1'), true);
    assert.equal(canAttachTerminal(ann, 'term1'), false);
    assert.equal(canAttachTerminal(bob, 'unknown'), false);
    assert.equal(canAttachTerminal(LOCAL_CTX, 'unknown'), true);
  });

  test('mcp tokens: per task, constant-time compare, required in multiplayer', () => {
    const t = mcpTokenFor('task1');
    assert.equal(mcpTokenFor('task1'), t);
    assert.notEqual(mcpTokenFor('task2'), t);
    assert.ok(t.length >= 40);
    assert.equal(mcpTokenOk('task1', t), true);
    assert.equal(mcpTokenOk('task2', t), false);
    assert.equal(mcpTokenOk('task1', `${t}x`), false);
    assert.equal(mcpTokenOk('task1', undefined), false);
    assert.equal(mcpAllowed('task1', undefined), false);
    assert.equal(mcpAllowed('task1', t), true);
    dropMcpToken('task1');
    assert.equal(mcpTokenOk('task1', t), false);
  });

  test('mcp tokens: a session that outlived the service keeps its token (relay snapshot)', () => {
    assert.equal(issuedMcpToken('task3'), undefined, 'peeking makes no token');
    assert.equal(issuedMcpToken('task3'), undefined);
    const t = mcpTokenFor('task3');
    assert.equal(issuedMcpToken('task3'), t);
    // The restart: the new service has no token until the snapshot puts the old one back.
    dropMcpToken('task3');
    assert.equal(mcpAllowed('task3', t), false);
    restoreMcpToken('task3', t);
    assert.equal(mcpAllowed('task3', t), true);
    assert.equal(mcpTokenFor('task3'), t, 'a new config gets the same token');
    dropMcpToken('task3');
  });

  test('per-turn mcp tokens: fresh per turn, separate from task token, dropped on close', () => {
    const taskTok = mcpTokenFor('task4');
    const a = openTurnMcpToken('task4');
    const b = openTurnMcpToken('task4');
    assert.ok(a.token.length >= 40);
    assert.notEqual(a.token, taskTok);
    assert.notEqual(a.token, b.token);
    assert.equal(turnMcpTokenOk('task4', a.token), true);
    assert.equal(turnMcpTokenOk('task4', b.token), true);
    assert.equal(turnMcpTokenOk('task4', taskTok), false, 'task token is not a turn token');
    assert.equal(turnMcpTokenOk('other', a.token), false);
    assert.equal(mcpTokenOk('task4', a.token), false, 'turn token never works on hub /mcp');
    assert.equal(mcpAllowed('task4', a.token), false);
    a.close();
    assert.equal(turnMcpTokenOk('task4', a.token), false);
    assert.equal(turnMcpTokenOk('task4', b.token), true, 'closing one turn keeps another open');
    dropMcpToken('task4');
    assert.equal(turnMcpTokenOk('task4', b.token), false);
  });

  test('home folders', () => {
    process.env.TASKDESK_PEOPLE_HOME = '/home';
    assert.equal(insideHome({ linuxUser: 'td-bob' }, '/home/td-bob/Source/x'), true);
    assert.equal(insideHome({ linuxUser: 'td-bob' }, '/home/td-bob'), true);
    assert.equal(insideHome({ linuxUser: 'td-bob' }, '/home/td-bobby/x'), false);
    assert.equal(insideHome({ linuxUser: 'td-bob' }, '/home/td-bob/../td-ann'), false);
    delete process.env.TASKDESK_PEOPLE_HOME;
  });

  test('home folders follow symlinks to their real place', () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-homes-')));
    const data = path.join(root, 'srv-data');
    for (const d of ['td-ann/Source/app', 'td-bob/secret', 'srv-data']) fs.mkdirSync(path.join(root, d), { recursive: true });
    const ann = { linuxUser: 'td-ann' };
    const home = path.join(root, 'td-ann');
    fs.symlinkSync(path.join(root, 'td-bob'), path.join(home, 'bob'));
    fs.symlinkSync(data, path.join(home, 'data'));
    fs.symlinkSync(path.join(home, 'Source', 'app'), path.join(home, 'app'));
    fs.symlinkSync(path.join(root, 'nowhere'), path.join(home, 'dangling'));
    process.env.TASKDESK_PEOPLE_HOME = root;
    try {
      // plain paths, as before
      assert.equal(insideHome(ann, home), true);
      assert.equal(insideHome(ann, path.join(home, 'Source', 'app')), true);
      assert.equal(insideHome(ann, path.join(home, 'Source', 'new', 'deeper')), true, 'a folder not made yet');
      // a symlink out of the home: refused, also below it and for a child that does not exist yet
      assert.equal(insideHome(ann, path.join(home, 'bob')), false);
      assert.equal(insideHome(ann, path.join(home, 'bob', 'secret')), false);
      assert.equal(insideHome(ann, path.join(home, 'data')), false);
      assert.equal(insideHome(ann, path.join(home, 'data', 'not-yet')), false);
      // `..` after a link goes to the link target's parent (as the kernel reads it)
      assert.equal(insideHome(ann, `${home}/bob/../td-bob`), false);
      assert.equal(insideHome(ann, `${home}/app/../app`), true);
      // a link whose target does not exist (could be made later): refused
      assert.equal(insideHome(ann, path.join(home, 'dangling')), false);
      assert.equal(insideHome(ann, path.join(home, 'dangling', 'x')), false);
      // a symlink that stays inside the home: fine
      assert.equal(insideHome(ann, path.join(home, 'app')), true);
      assert.equal(insideHome(ann, path.join(home, 'app', 'src')), true);
      // a home that is itself reached through a link (e.g. /home -> /data/home) still counts as the home
      const linked = path.join(root, 'homes-link');
      fs.symlinkSync(root, linked);
      process.env.TASKDESK_PEOPLE_HOME = linked;
      assert.equal(insideHome(ann, path.join(home, 'Source')), true);
      assert.equal(insideHome(ann, path.join(linked, 'td-ann', 'Source')), true);
      assert.equal(insideHome(ann, path.join(linked, 'td-ann', 'bob')), false);
    } finally {
      delete process.env.TASKDESK_PEOPLE_HOME;
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('phone tokens (mobile.ts)', () => {
  const fakeReq = (token: string | null, ip: string) =>
    ({ headers: token ? { authorization: `Bearer ${token}` } : {}, socket: { remoteAddress: ip } }) as unknown as http.IncomingMessage;
  const noWhois = async () => undefined;

  test('single-user: the shared token, as the local person', async () => {
    setPeople(false);
    const shared = mobileToken();
    assert.deepEqual(await mobileCtxFor(fakeReq(shared, '100.64.0.5'), noWhois), LOCAL_CTX);
    assert.equal(await mobileCtxFor(fakeReq('x'.repeat(43), '100.64.0.5'), noWhois), null);
    assert.equal(await mobileCtxFor(fakeReq(null, '100.64.0.5'), noWhois), null);
  });

  test('single-user: a local caller is classified, a phone elsewhere is not', async () => {
    setPeople(false);
    const shared = mobileToken();
    const agent = { ...LOCAL_CTX, via: 'task-1' };
    let calls = 0;
    const localCtx = async (_req: http.IncomingMessage, _ctx: typeof LOCAL_CTX) => {
      calls++;
      return agent;
    };
    assert.deepEqual(await mobileCtxFor(fakeReq(shared, '127.0.0.1'), noWhois, localCtx), agent);
    assert.equal(calls, 1);
    assert.deepEqual(await mobileCtxFor(fakeReq(shared, '203.0.113.5'), noWhois, localCtx), LOCAL_CTX);
    assert.equal(calls, 1, 'a tailnet phone is not classified as this machine');
    assert.equal(await mobileCtxFor(fakeReq('x'.repeat(43), '127.0.0.1'), noWhois, localCtx), null);
    assert.equal(calls, 1, 'a wrong token never reaches the local lookup');
  });

  test('multiplayer: a token per person, the shared one refused, whois must agree', async () => {
    setPeople(true);
    try {
      const shared = mobileToken();
      const tAnn = mobileTokenFor('ann');
      const tBob = mobileTokenFor('bob');
      assert.equal(mobileTokenFor('ann'), tAnn);
      assert.notEqual(tAnn, tBob);
      assert.equal(fs.statSync(path.join(data, 'mobile-tokens', 'bob')).mode & 0o777, 0o600);
      assert.throws(() => mobileTokenFor('nobody'));
      assert.throws(() => mobileTokenFor('../people.json'));
      assert.equal(await mobileCtxFor(fakeReq(shared, '100.64.0.5'), noWhois), null);
      assert.deepEqual(await mobileCtxFor(fakeReq(tBob, '100.64.0.5'), noWhois), bob);
      // whois knows the phone: it must be the token's person.
      const whois = async (ip: string) => (ip === '100.64.0.5' ? 'BOB@example.com' : ip === '100.64.0.6' ? 'ann@example.com' : null);
      assert.deepEqual(await mobileCtxFor(fakeReq(tBob, '100.64.0.5'), whois), bob);
      assert.equal(await mobileCtxFor(fakeReq(tBob, '100.64.0.6'), whois), null);
      assert.equal(await mobileCtxFor(fakeReq(tBob, '100.64.0.7'), whois), null);
      // From this machine itself there is no login: the token alone.
      assert.deepEqual(await mobileCtxFor(fakeReq(tAnn, '127.0.0.1'), whois), ann);
    } finally {
      setPeople(false);
    }
  });

  test('the listener passes the person to the API', async () => {
    setPeople(true);
    const seen: unknown[] = [];
    const s = http.createServer(
      mobileHandler(
        (ctx, _req, res) => {
          seen.push(ctx);
          res.end('{}');
        },
        (_req, res) => res.end(),
        async () => undefined,
      ),
    );
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    const port = (s.address() as net.AddressInfo).port;
    const call = (token: string) =>
      fetch(`http://127.0.0.1:${port}/api/tasks/x/stop`, { method: 'POST', headers: { authorization: `Bearer ${token}` } }).then((r) => r.status);
    try {
      assert.equal(await call(mobileTokenFor('bob')), 200);
      assert.deepEqual(seen, [bob]);
      assert.equal(await call(mobileToken()), 401);
      // The phone asks who it is and who is on the server; changing people stays off the phone.
      const get = (p: string, method = 'GET') =>
        fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { authorization: `Bearer ${mobileTokenFor('bob')}` } }).then((r) => r.status);
      assert.equal(await get('/api/me'), 200);
      assert.equal(await get('/api/people'), 200);
      assert.equal(await get('/api/people', 'POST'), 404);
      assert.equal(await get('/api/people/ann'), 404);
      // Profile pictures (avatars.ts): with the phone's token; a person without one answers 404.
      const { setUpload } = await import('./avatars.ts');
      setUpload('ann', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, 1)]));
      const pic = await fetch(`http://127.0.0.1:${port}/avatar/ann?v=1`, { headers: { authorization: `Bearer ${mobileTokenFor('bob')}` } });
      assert.equal(pic.status, 200);
      assert.equal(pic.headers.get('content-type'), 'image/png');
      assert.equal(await get('/avatar/bob'), 404);
      assert.equal((await fetch(`http://127.0.0.1:${port}/avatar/ann`)).status, 401, 'never without the token');
      // The usage overview reads the accounts; an account's menu (check, order, …) reaches the API, which decides who may.
      assert.equal(await get('/api/accounts?refresh=1'), 200);
      assert.notEqual(await get('/api/accounts/x/check', 'POST'), 404);
      assert.notEqual(await get('/api/accounts/order', 'POST'), 404); // both as the person (`seen` below)
      assert.equal(await get('/api/accounts/x/check'), 404, 'only as POST');
      assert.equal(await get('/api/accounts/x/relogin-token', 'POST'), 404);
      // Push: the phone's device token is stored for its person (push.ts), not passed to the API.
      const push = (p: string, body: unknown) =>
        fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { authorization: `Bearer ${mobileTokenFor('bob')}` }, body: JSON.stringify(body) });
      const r = await push('/api/push', { token: 'ab'.repeat(32), name: "Bob's iPhone" });
      assert.equal(r.status, 200);
      assert.equal((await r.json()).configured, false);
      const devices = JSON.parse(fs.readFileSync(path.join(data, 'push-devices.json'), 'utf8'));
      assert.deepEqual(devices.map((d: { person: string; env: string }) => [d.person, d.env]), [['bob', 'development']]);
      assert.equal((await push('/api/push', { token: 'nope' })).status, 400);
      assert.equal((await push('/api/push/remove', { token: 'ab'.repeat(32) })).status, 200);
      assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'push-devices.json'), 'utf8')).length, 0);
      assert.equal((await push('/api/push/other', {})).status, 404);
      // Attachments: the upload route, with its own 50 MB limit instead of the 1 MB of other calls.
      const up = (body: Blob) =>
        fetch(`http://127.0.0.1:${port}/api/upload?name=photo.jpg`, { method: 'POST', headers: { authorization: `Bearer ${mobileTokenFor('bob')}` }, body }).then((r) => r.status);
      assert.equal(await up(new Blob([new Uint8Array(2 * 1024 * 1024)])), 200);
      assert.equal(await get('/api/upload'), 404, 'only POST');
      const tooLarge = await new Promise<number>((resolve, reject) => {
        const r = http.request(
          { host: '127.0.0.1', port, method: 'POST', path: '/api/upload?name=big.bin', headers: { authorization: `Bearer ${mobileTokenFor('bob')}`, 'content-length': String(51 * 1024 * 1024) } },
          (res) => (res.resume(), resolve(res.statusCode ?? 0)),
        );
        r.on('error', reject);
        r.end();
      });
      assert.equal(tooLarge, 413);
      // A chat reads like on the web (authz.ts `can`): a teammate's task yes, someone else's WhatsApp chat never,
      // and the task list leaves it out for everyone.
      const { createTask, updateTask } = await import('./store.ts');
      const shared = createTask({ prompt: 'shared work', cwd: data, model: 'm', owner: 'ann' });
      const chat = createTask({ prompt: 'whatsapp', cwd: data, model: 'm', owner: 'ann', channel: 'whatsapp' });
      assert.equal(await get(`/api/tasks/${shared.id}/events`), 200);
      assert.equal(await get(`/api/tasks/${chat.id}/events`), 404);
      const ids = (await (await fetch(`http://127.0.0.1:${port}/api/tasks`, { headers: { authorization: `Bearer ${mobileTokenFor('bob')}` } })).json()).map((t: { id: string }) => t.id);
      assert.ok(ids.includes(shared.id) && !ids.includes(chat.id));
      const annEvents = await fetch(`http://127.0.0.1:${port}/api/tasks/${chat.id}/events`, { headers: { authorization: `Bearer ${mobileTokenFor('ann')}` } });
      assert.equal(annEvents.status, 200);
      // The open chat's poll: an unchanged chat answers 304 without a body (the phone keeps its copy).
      const etag = annEvents.headers.get('etag');
      assert.ok(etag);
      const again = await fetch(`http://127.0.0.1:${port}/api/tasks/${chat.id}/events`, { headers: { authorization: `Bearer ${mobileTokenFor('ann')}`, 'if-none-match': etag } });
      assert.equal(again.status, 304);
      // The phone apps read the chat from /api/bots (the Personal Assistant): in the task list only while it works or
      // needs its owner (server/fixedbots.ts), never someone else's.
      const listIds = async (who: string) => (await (await fetch(`http://127.0.0.1:${port}/api/tasks`, { headers: { authorization: `Bearer ${mobileTokenFor(who)}` } })).json()).map((t: { id: string }) => t.id) as string[];
      updateTask(chat.id, { status: 'input', busy: false, pending: 'reply' });
      const annIds = await listIds('ann');
      assert.ok(annIds.includes(shared.id) && !annIds.includes(chat.id), 'idle with a reply read in WhatsApp');
      updateTask(chat.id, { status: 'working', busy: true, pending: null });
      assert.ok((await listIds('ann')).includes(chat.id), 'at work: in Working');
      assert.ok(!(await listIds('bob')).includes(chat.id), 'never in a teammate\'s list');
      updateTask(chat.id, { status: 'input', busy: false, pending: 'reply' });
      // The approval popup's poll of the protected accounts (vault route, phone listener only): a 304 while unchanged.
      const vault = await fetch(`http://127.0.0.1:${port}/api/vault`, { headers: { authorization: `Bearer ${mobileTokenFor('bob')}` } });
      assert.equal(vault.status, 200);
      const vaultTag = vault.headers.get('etag');
      assert.ok(vaultTag);
      const vaultAgain = await fetch(`http://127.0.0.1:${port}/api/vault`, { headers: { authorization: `Bearer ${mobileTokenFor('bob')}`, 'if-none-match': vaultTag } });
      assert.equal(vaultAgain.status, 304);
      assert.equal(await vaultAgain.text(), '');
      assert.deepEqual(seen, [bob, bob, bob, bob, bob, bob, bob]);
    } finally {
      s.close();
      setPeople(false);
    }
  });
});

// --- a real service ------------------------------------------------------------------------------------------------

describe('service: multiplayer', () => {
  let svc: Awaited<ReturnType<typeof startService>>;
  before(async () => {
    // The iPhone listener on, with a Tailscale address that is not on this machine (so it never binds): the pairing
    // route can answer.
    svc = await startService('mp', true, { TASKDESK_MOBILE: '1', TASKDESK_MOBILE_HOST: '100.64.0.79', TASKDESK_MOBILE_PORT: '5999' });
  });
  after(() => void svc?.child.kill('SIGKILL'));

  const viaServe = (login: string | null, extra: Record<string, string> = {}) => ({
    'x-forwarded-host': 'localhost',
    'x-taskdesk': '1',
    ...(login ? { 'Tailscale-User-Login': login } : {}),
    ...extra,
  });
  const as = (login: string | null, method: string, p: string, body?: unknown, extra?: Record<string, string>) => req({ socketPath: svc.sock }, method, p, viaServe(login, extra), body);

  test('TCP is refused for people, also with a forged login header', async () => {
    const h = { host: '127.0.0.1', 'x-taskdesk': '1', 'Tailscale-User-Login': 'ann@example.com' };
    assert.equal((await req({ port: svc.port }, 'GET', '/api/tasks', h)).status, 403);
    assert.equal((await req({ port: svc.port }, 'GET', '/', h)).status, 403);
    assert.equal((await req({ port: svc.port }, 'GET', '/media?path=/x.png', h)).status, 403);
  });

  test('an upload is saved under the data directory with a safe name (the turn copies it to the owner)', async () => {
    const r = await as('ann@example.com', 'POST', '/api/upload?name=../My%20photo%20(1).jpg', 'jpeg bytes');
    assert.equal(r.status, 200);
    const u = r.json() as { path: string; name: string; size: number };
    assert.ok(u.path.startsWith(path.join(svc.td, 'uploads') + path.sep), u.path);
    assert.match(path.basename(u.path), /-My photo _1_\.jpg$/);
    assert.equal(fs.readFileSync(u.path, 'utf8'), '"jpeg bytes"');
    assert.equal((await as(null, 'POST', '/api/upload?name=x.txt', 'x')).status, 403, 'not without a person');
  });

  test('Mac mode: a request over the socket without X-Forwarded-For is the login, as before', async () => {
    const r = await as('ann@example.com', 'GET', '/api/me', undefined, { 'X-Forwarded-For': '127.0.0.1' });
    assert.equal(r.status, 200);
    assert.equal(r.json().person, 'ann');
  });

  test('the serve socket: the Tailscale login decides; other headers do not', async () => {
    assert.equal((await as(null, 'GET', '/api/tasks')).status, 403);
    assert.equal((await as('eve@example.com', 'GET', '/api/tasks')).status, 403);
    assert.equal((await as('ann_example.com', 'GET', '/api/tasks')).status, 403);
    assert.equal((await as(null, 'GET', '/api/tasks', undefined, { 'X-Taskdesk-Person': 'ann', Tailscale_User_Login: 'ann@example.com' })).status, 403);
    const list = await as('ann@example.com', 'GET', '/api/tasks');
    assert.equal(list.status, 200);
    assert.deepEqual(list.json().map((t: { id: string }) => t.id).sort(), ['annt', 'bobt', 'incb', 'oldt']);
  });

  test('an Inbox conversation is its owner\'s alone, also once it is listed', async () => {
    assert.ok((await as('bob@example.com', 'GET', '/api/tasks')).json().some((t: { id: string }) => t.id === 'bobi'));
    assert.ok(!(await as('ann@example.com', 'GET', '/api/tasks')).json().some((t: { id: string }) => t.id === 'bobi'));
    assert.equal((await as('ann@example.com', 'GET', '/api/tasks/bobi')).status, 404);
  });

  test('/api/me', async () => {
    // incognito: whether this server can run incognito tasks (the test wrapper has no box).
    const { people, caps: annCaps, ...ann } = (await as('ann@example.com', 'GET', '/api/me')).json();
    // `tailscale`: a real Tailscale login over serve's socket gets the banner of the release before it goes (TAS-298).
    assert.deepEqual(ann, { tailscale: true, person: 'ann', name: 'Ann', admin: true, multiplayer: true, addsAccounts: true, incognito: false, workingChip: false, voice: true, language: 'en', namesInAppLanguage: false, chatSteps: 'fold', chatStepsSet: null });
    // What is set up here (caps.ts), per person: the admin flag is theirs.
    assert.equal(annCaps.multiplayer, true);
    assert.equal(annCaps.admin, true);
    // The people for owner names and colours: nothing else of people.json (no logins, Linux users, git, ports).
    assert.deepEqual(people.map((p: Record<string, unknown>) => Object.keys(p).filter((k) => k !== 'color').sort()), [['admin', 'id', 'name'], ['admin', 'id', 'name']]);
    assert.deepEqual(people.map((p: { id: string }) => p.id).sort(), ['ann', 'bob']);
    const { people: _p, caps: bobCaps, ...bob } = (await as('BOB@example.com', 'GET', '/api/me')).json();
    assert.deepEqual(bob, { tailscale: true, person: 'bob', name: 'Bob', admin: false, multiplayer: true, addsAccounts: true, incognito: false, workingChip: false, voice: true, language: 'en', namesInAppLanguage: false, chatSteps: 'fold', chatStepsSet: null });
    assert.equal(bobCaps.admin, false);
  });

  test('to-dos, issues and Bots: an ETag, and 304 while unchanged (the phones read them with every list poll)', async () => {
    for (const p of ['/api/todos', '/api/issues', '/api/bots']) {
      const first = await as('ann@example.com', 'GET', p);
      assert.equal(first.status, 200, p);
      const etag = String(first.headers?.etag ?? '');
      assert.ok(etag, p);
      const again = await as('ann@example.com', 'GET', p, undefined, { 'if-none-match': etag });
      assert.equal(again.status, 304, p);
      assert.equal(again.body, '', p);
    }
    // A change gives a new body (and a new ETag) at once.
    const before = await as('ann@example.com', 'GET', '/api/todos');
    assert.equal((await as('ann@example.com', 'POST', '/api/todos', { text: 'Buy milk' })).status, 200);
    const after = await as('ann@example.com', 'GET', '/api/todos', undefined, { 'if-none-match': String(before.headers?.etag) });
    assert.equal(after.status, 200);
    assert.ok(after.json().todos.some((t: { text: string }) => t.text === 'Buy milk'));
  });

  test('/api/people: names (and colors) of everyone, no logins or Linux users', async () => {
    assert.deepEqual((await as('BOB@example.com', 'GET', '/api/people')).json(), [
      { id: 'ann', name: 'Ann' },
      { id: 'bob', name: 'Bob' },
    ]);
  });

  test('/api/mobile/pair: the person\'s own pairing link, only with a login, never over TCP, never logged', async () => {
    const tokenOf = (id: string) => fs.readFileSync(path.join(svc.td, 'mobile-tokens', id), 'utf8').trim();
    const ann = await as('ann@example.com', 'GET', '/api/mobile/pair');
    assert.equal(ann.status, 200);
    assert.deepEqual(ann.json(), { url: `taskdesk://pair?host=100.64.0.79&port=5999&token=${tokenOf('ann')}`, host: '100.64.0.79', port: 5999, mesh: false });
    assert.equal(new URL((await as('bob@example.com', 'GET', '/api/mobile/pair')).json().url).searchParams.get('token'), tokenOf('bob'));
    assert.equal((await as(null, 'GET', '/api/mobile/pair')).status, 403);
    assert.equal((await as('eve@example.com', 'GET', '/api/mobile/pair')).status, 403);
    assert.equal((await req({ port: svc.port }, 'GET', '/api/mobile/pair', { host: '127.0.0.1', 'x-taskdesk': '1', 'Tailscale-User-Login': 'ann@example.com' })).status, 403);
    for (const id of ['ann', 'bob']) assert.ok(!svc.log().includes(tokenOf(id)), 'a token in the service log');
  });

  test('the admin socket: X-Taskdesk-Person or the Tailscale login', async () => {
    const h = { host: 'localhost', 'x-taskdesk': '1' };
    assert.equal((await req({ socketPath: svc.admin }, 'GET', '/api/me', h)).status, 403);
    assert.equal((await req({ socketPath: svc.admin }, 'GET', '/api/me', { ...h, 'Tailscale-User-Login': 'eve@example.com' })).status, 403);
    assert.equal((await req({ socketPath: svc.admin }, 'GET', '/api/me', { ...h, 'Tailscale-User-Login': 'ann@example.com' })).json().person, 'ann');
    assert.equal((await req({ socketPath: svc.admin }, 'GET', '/api/me', { ...h, 'X-Taskdesk-Person': 'nobody' })).status, 403);
    assert.equal((await req({ socketPath: svc.admin }, 'GET', '/api/me', { ...h, 'X-Taskdesk-Person': 'bob' })).json().person, 'bob');
    assert.equal(fs.statSync(svc.admin).mode & 0o777, 0o600);
  });

  test('owner-only actions', async () => {
    const r = await as('ann@example.com', 'POST', '/api/tasks/bobt/rename', { title: 'Hijacked' });
    assert.equal(r.status, 403);
    assert.equal(r.json().error, 'Only Bob can rename this chat.');
    for (const a of ['archive', 'delete', 'remind', 'unschedule', 'model', 'place', 'restore']) assert.equal((await as('ann@example.com', 'POST', `/api/tasks/bobt/${a}`, {})).status, 403, a);
    assert.equal((await as('ann@example.com', 'POST', '/api/tasks/bobt/terminal', {})).status, 403);
    // Dev servers (also reachable from the phone apps): only the task's owner lists, starts or stops them.
    assert.equal((await as('ann@example.com', 'GET', '/api/tasks/bobt/devservers')).status, 403);
    for (const a of ['start', 'restart', 'stop']) assert.equal((await as('ann@example.com', 'POST', `/api/tasks/bobt/devservers/web/${a}`, {})).status, 403, a);
    assert.equal((await as('bob@example.com', 'POST', '/api/tasks/bobt/rename', { title: 'Mine' })).status, 200);
    // Terminals run as the person through the run-as wrapper: the task's for its owner, a plain one in their home.
    assert.equal((await as('bob@example.com', 'POST', '/api/tasks/bobt/terminal', {})).status, 200);
    assert.equal((await as('bob@example.com', 'POST', '/api/terminal', {})).status, 200);
    assert.equal((await as('bob@example.com', 'POST', '/api/terminal', { cwd: path.join(svc.peopleHome, 'td-ann') })).status, 400);
    const bobHome = path.join(svc.peopleHome, 'td-bob');
    const runas = () => (fs.existsSync(svc.runasLog) ? fs.readFileSync(svc.runasLog, 'utf8') : '');
    for (let i = 0; i < 100 && (runas().match(/ pty td-term-/g) ?? []).length < 2; i++) await new Promise((r) => setTimeout(r, 50));
    const starts = runas().split('\n').filter((l) => / pty td-term-/.test(l));
    assert.equal(starts.length, 2, runas());
    for (const l of starts) assert.ok(l.startsWith(`start td-bob pty td-term-`) && l.includes(`--cwd ${bobHome}`), l);
    // A task from before multiplayer: owner-only actions are the admin's.
    assert.equal((await as('bob@example.com', 'POST', '/api/tasks/oldt/rename', { title: 'x' })).status, 403);
    assert.equal((await as('ann@example.com', 'POST', '/api/tasks/oldt/rename', { title: 'Old' })).status, 200);
    // Reading is shared.
    assert.equal((await as('ann@example.com', 'GET', '/api/tasks/bobt/events')).status, 200);
  });

  test('a teammate replies: the message records who wrote it', async () => {
    assert.equal((await as('ann@example.com', 'POST', '/api/tasks/bobt/reply', { text: 'Looks good', mode: 'wait' })).status, 200);
    const events = (await as('bob@example.com', 'GET', '/api/tasks/bobt/events')).json();
    const msg = events.find((e: { kind: string; text?: string }) => e.kind === 'user' && e.text === 'Looks good');
    assert.equal(msg.by, 'person');
    assert.equal(msg.person, 'ann');
    // Served with its typed item next to the older fields (shared/items/chatitem.ts), in every form of the route.
    assert.deepEqual([msg.item?.type, msg.item?.origin], ['user_message', { kind: 'person', person: 'ann' }]);
    const page = (await as('bob@example.com', 'GET', '/api/tasks/bobt/events?limit=50')).json() as { events: { id: string; item?: { id: string } }[] };
    assert.ok(page.events.length && page.events.every((e) => e.item?.id === e.id));
  });

  test('only who may change a task runs a command like /compact in it; a path is no command', async () => {
    // An incognito task gets a teammate's text as it is: Ann may not run a command there.
    const r = await as('ann@example.com', 'POST', '/api/tasks/incb/reply', { text: '/compact', mode: 'wait' });
    assert.equal(r.status, 403, r.body);
    assert.match(r.json().error, /can run \/compact in this chat/);
    assert.equal((await as('ann@example.com', 'POST', '/api/tasks/incb/reply', { text: '\n  /some-skill now', mode: 'wait' })).status, 403);
    assert.equal((await as('ann@example.com', 'POST', '/api/tasks/incb/reply', { text: '/tmp/x.log is broken', mode: 'wait' })).status, 200);
    const events = (await as('bob@example.com', 'GET', '/api/tasks/incb/events')).json() as { kind: string; text?: string }[];
    assert.ok(!events.some((e) => e.kind === 'user' && e.text === '/compact'), 'the refused command is not in the chat');
    // In an owned task a teammate's message goes in behind "[Ann wrote this, not Bob …]": text, so it passes.
    assert.equal((await as('ann@example.com', 'POST', '/api/tasks/bobt/reply', { text: '/help me with this', mode: 'wait' })).status, 200);
  });

  test('media: a person gets their own files and what the owner showed in a task they may read, never by naming a path', async () => {
    const media = (login: string, p: string) => as(login, 'GET', `/media?path=${encodeURIComponent(p)}`);
    // A walkthrough in Bob's home: his alone.
    const shots = path.join(svc.peopleHome, 'td-bob', 'ui-walkthroughs');
    fs.mkdirSync(shots, { recursive: true });
    const shot = path.join(shots, 'secret.png');
    fs.writeFileSync(shot, 'png');
    assert.equal((await media('bob@example.com', shot)).status, 200);
    assert.equal((await media('ann@example.com', shot)).status, 404);
    // Ann writes its path into a task she may read (her own, and Bob's): that unlocks nothing.
    assert.equal((await as('ann@example.com', 'POST', '/api/tasks/annt/reply', { text: `see ${shot}`, mode: 'wait' })).status, 200);
    assert.equal((await as('ann@example.com', 'POST', '/api/tasks/bobt/reply', { text: `see ${shot}`, mode: 'wait' })).status, 200);
    assert.equal((await media('ann@example.com', shot)).status, 404);
    // An upload goes into the person's own folder: Ann gets hers, Bob does not.
    const up = (await as('ann@example.com', 'POST', '/api/upload?name=photo.png', 'png')).json() as { path: string };
    assert.ok(up.path.startsWith(path.join(svc.td, 'uploads', 'people', 'ann') + path.sep), up.path);
    assert.equal((await media('ann@example.com', up.path)).status, 200);
    assert.equal((await media('bob@example.com', up.path)).status, 404);
    // Bob's home folder as a link to the uploads: Ann's files do not become his.
    const bobUploads = path.join(svc.peopleHome, 'td-bob', '.taskdesk', 'uploads');
    fs.mkdirSync(path.dirname(bobUploads), { recursive: true });
    fs.symlinkSync(path.join(svc.td, 'uploads'), bobUploads);
    assert.equal((await media('bob@example.com', up.path)).status, 404);
    assert.equal((await media('bob@example.com', path.join(bobUploads, path.relative(path.join(svc.td, 'uploads'), up.path)))).status, 404);
    // Ann sends her upload in Bob's task (a Bot's thread): Bob sees it there. Bob shows his walkthrough: Ann sees it.
    assert.equal((await as('ann@example.com', 'POST', '/api/tasks/bobt/reply', { text: `Look:\n- ${up.path} (image #1)`, mode: 'wait' })).status, 200);
    assert.equal((await media('bob@example.com', up.path)).status, 200);
    assert.equal((await as('bob@example.com', 'POST', '/api/tasks/bobt/reply', { text: `Look:\n- ${shot}`, mode: 'wait' })).status, 200);
    assert.equal((await media('ann@example.com', shot)).status, 200);
  });

  test('a new task belongs to the person who started it, in their home', async () => {
    const out = await as('bob@example.com', 'POST', '/api/tasks', { prompt: 'Do it', cwd: path.join(svc.peopleHome, 'td-ann/Source') });
    assert.equal(out.status, 400);
    const r = await as('bob@example.com', 'POST', '/api/tasks', { prompt: 'Do it', cwd: path.join(svc.peopleHome, 'td-bob/Source') });
    assert.equal(r.status, 200, r.body);
    assert.equal(r.json().owner, 'bob');
    assert.deepEqual(r.json().createdBy, { kind: 'person', person: 'bob' });
    const events = (await as('bob@example.com', 'GET', `/api/tasks/${r.json().id}/events`)).json();
    assert.equal(events[0].person, 'bob');
  });

  test('server settings and places are the admin\'s', async () => {
    // The name is each person's own (people.json), not a server setting: Bob renames only himself.
    const named = await as('bob@example.com', 'POST', '/api/settings', { name: 'Bobby' });
    assert.equal(named.status, 200, named.body);
    assert.equal((await as('bob@example.com', 'GET', '/api/me')).json().name, 'Bobby');
    assert.notEqual((await as('ann@example.com', 'GET', '/api/me')).json().name, 'Bobby');
    // Another person's name: only an admin changes it.
    assert.equal((await as('bob@example.com', 'POST', '/api/people/ann', { name: 'Not Ann' })).status, 403);
    const renamed = await as('ann@example.com', 'POST', '/api/people/bob', { name: 'Robert' });
    assert.equal(renamed.status, 200, renamed.body);
    assert.equal((await as('bob@example.com', 'GET', '/api/me')).json().name, 'Robert');
    assert.equal((await as('ann@example.com', 'POST', '/api/people/nobody', { name: 'X' })).status, 400);
    const tour = await as('bob@example.com', 'POST', '/api/settings', { onboarded: true });
    assert.equal(tour.status, 200);
    // The tour is Bob's own: done for him, not for Ann.
    assert.equal(typeof tour.json().onboardedAt, 'number');
    assert.equal(typeof (await as('bob@example.com', 'GET', '/api/settings')).json().onboardedAt, 'number');
    // The tour's end sends the name too (web/Onboarding.tsx): the end still counts.
    await as('bob@example.com', 'POST', '/api/settings', { onboarded: false });
    const end = await as('bob@example.com', 'POST', '/api/settings', { name: 'Bob', onboarded: true });
    assert.equal(end.status, 200);
    assert.equal(typeof end.json().onboardedAt, 'number');
    assert.equal((await as('bob@example.com', 'POST', '/api/places', { name: 'x', ssh: 'x' })).status, 403);
  });

  test('a request line that is no valid URL gets 400 and the service lives on', async () => {
    const raw = await new Promise<string>((resolve, reject) => {
      const c = net.connect(svc.port, '127.0.0.1', () => c.end('GET //a:b HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n'));
      let b = '';
      c.on('data', (d) => (b += d));
      c.on('end', () => resolve(b));
      c.on('error', reject);
    });
    assert.match(raw, /^HTTP\/1\.1 400/);
    assert.equal((await as('ann@example.com', 'GET', '/api/tasks')).status, 200);
  });

  test('git of a folder runs as its person (the folder\'s for the picker, the owner\'s for a task)', async () => {
    const lines = () => fs.readFileSync(svc.runasLog, 'utf8').split('\n').filter((l) => / git td-run-/.test(l));
    const before = fs.existsSync(svc.runasLog) ? lines().length : 0;
    const r = await as('bob@example.com', 'GET', `/api/folder-info?cwd=${encodeURIComponent('~/Source')}`);
    assert.deepEqual(r.json(), { exists: true, instructions: false, branch: 'main', changed: 2, ahead: 2 });
    const info = await as('ann@example.com', 'GET', '/api/tasks/bobt/info');
    assert.deepEqual(info.json(), { branch: 'main', changed: 2, ahead: 2 });
    const runs = lines().slice(before);
    assert.equal(runs.length, 2, runs.join('\n'));
    assert.ok(runs[0].startsWith('start td-bob git ') && runs[0].includes(`--cwd ${path.join(svc.peopleHome, 'td-bob', 'Source')} `), runs[0]);
    assert.ok(runs[1].startsWith('start td-bob git '), 'the task owner\'s git, also when a teammate looks');
    assert.ok(runs.every((l) => l.endsWith('-- status --porcelain=v2 --branch')), runs.join('\n'));
  });

  test('/api/use: the default model of the caller, not of the server', async () => {
    const before = fs.readFileSync(path.join(svc.td, 'settings.json'), 'utf8');
    const r = await as('bob@example.com', 'POST', '/api/use', { provider: 'claude' });
    assert.equal(r.status, 200, r.body);
    assert.ok(fs.existsSync(path.join(svc.td, 'people', 'bob', 'settings.json')), 'Bob\'s own settings');
    assert.equal(fs.readFileSync(path.join(svc.td, 'settings.json'), 'utf8'), before, 'the server\'s settings stay');
  });

  test('/oauth/cb: a browser redirect, no x-taskdesk header, but a person', async () => {
    assert.equal((await req({ port: svc.port }, 'GET', '/oauth/cb/x?code=1', { host: '127.0.0.1', 'Tailscale-User-Login': 'ann@example.com' })).status, 403);
    assert.equal((await req({ socketPath: svc.sock }, 'GET', '/oauth/cb/x?code=1', { 'x-forwarded-host': 'localhost' })).status, 403);
    assert.equal((await req({ socketPath: svc.sock }, 'GET', '/oauth/cb/x?code=1', { 'x-forwarded-host': 'evil.example.com', 'Tailscale-User-Login': 'ann@example.com' })).status, 403);
    // Reaches the connectors route, which refuses a callback it never started (its own answer, not the guard's).
    const r = await req({ socketPath: svc.sock }, 'GET', '/oauth/cb/x?code=1', { 'x-forwarded-host': 'localhost', 'Tailscale-User-Login': 'ann@example.com' });
    assert.equal(r.status, 403);
    assert.match(r.body, /not yours or has expired/);
    // From this machine (the server browser): a sign-in Taskdesk never started stays refused, with or without a login.
    for (const login of [{}, { 'Tailscale-User-Login': 'ann@example.com' }] as Record<string, string>[]) {
      const l = await req({ socketPath: svc.sock }, 'GET', '/oauth/cb/bob/notion?code=1&state=never', { 'x-forwarded-host': 'localhost', ...login });
      assert.equal(l.status, 403);
      assert.match(l.body, /not yours or has expired/);
    }
  });

  test('/mcp: 127.0.0.1 with the task token only', async () => {
    const h = { host: '127.0.0.1', 'x-taskdesk': '1' };
    const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} };
    assert.equal((await req({ port: svc.port }, 'POST', '/mcp/bobt', h, init)).status, 403);
    assert.equal((await req({ port: svc.port }, 'POST', '/mcp/bobt', { ...h, 'x-taskdesk-token': 'x'.repeat(43) }, init)).status, 403);
    assert.equal((await req({ socketPath: svc.sock }, 'POST', '/mcp/bobt', { ...viaServe('bob@example.com') }, init)).status, 403);
    assert.equal((await req({ socketPath: svc.admin }, 'POST', '/mcp/bobt', { ...h, 'X-Taskdesk-Person': 'bob' }, init)).status, 403);
  });

  test('WebSockets: refused over TCP and without a login', async () => {
    const upgrade = (target: { socketPath: string } | { port: number }, headers: Record<string, string>) =>
      new Promise<number>((resolve) => {
        const r = http.request({ ...('socketPath' in target ? { socketPath: target.socketPath } : { host: '127.0.0.1', port: target.port }), path: '/ws', headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': Buffer.from('the sample nonce').toString('base64'), ...headers } });
        r.on('upgrade', (res, s) => {
          s.destroy();
          resolve(res.statusCode ?? 0);
        });
        r.on('response', (res) => resolve(res.statusCode ?? 0));
        r.on('error', () => resolve(0));
        r.end();
      });
    assert.equal(await upgrade({ port: svc.port }, { host: '127.0.0.1', 'Tailscale-User-Login': 'ann@example.com' }), 403);
    assert.equal(await upgrade({ socketPath: svc.sock }, { 'x-forwarded-host': 'localhost' }), 403);
    assert.equal(await upgrade({ socketPath: svc.sock }, { 'x-forwarded-host': 'localhost', 'Tailscale-User-Login': 'ann@example.com' }), 101);
  });
});

// Server mode: `tailscale serve` names the node's owner as the login of a request that starts on this machine, so
// such a request (no X-Forwarded-For, or one of this machine's addresses last in it) must act as nobody (identity.ts
// localRefused). A request from another tailnet device works as before; the admin socket and /mcp are not affected.
describe('service: server mode refuses requests from this machine', () => {
  let svc: Awaited<ReturnType<typeof startService>>;
  let su: Awaited<ReturnType<typeof startService>>;
  before(async () => {
    svc = await startService('srv', true, { TASKDESK_MODE: 'server', TASKDESK_PUBLIC_HOSTS: 'td.example.com', TASKDESK_BROWSER: 'off' });
    su = await startService('srvsu', false, { TASKDESK_MODE: 'server', TASKDESK_PUBLIC_HOSTS: 'td.example.com', TASKDESK_BROWSER: 'off' });
  });
  after(() => {
    svc?.child.kill('SIGKILL');
    su?.child.kill('SIGKILL');
  });

  const REMOTE = '100.64.0.79';
  const own = Object.values(os.networkInterfaces()).flatMap((l) => l ?? []).find((i) => !i.internal && i.family === 'IPv4')?.address;
  const serve = (xff: string | null, extra: Record<string, string> = {}) => ({
    'x-forwarded-host': 'td.example.com',
    'x-taskdesk': '1',
    'Tailscale-User-Login': 'ann@example.com',
    ...(xff === null ? {} : { 'X-Forwarded-For': xff }),
    ...extra,
  });
  const upgrade = (sock: string, headers: Record<string, string>) =>
    new Promise<number>((resolve) => {
      const r = http.request({ socketPath: sock, path: '/ws', headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': Buffer.from('the sample nonce').toString('base64'), ...headers } });
      r.on('upgrade', (res, s) => {
        s.destroy();
        resolve(res.statusCode ?? 0);
      });
      r.on('response', (res) => resolve(res.statusCode ?? 0));
      r.on('error', () => resolve(0));
      r.end();
    });

  test('provider sharing: shared by default, admins can restrict, members can order and select only granted accounts', async (t) => {
    const as = (login: string, method: string, url: string, body?: unknown) => req({ socketPath: svc.sock }, method, url, serve(REMOTE, { 'Tailscale-User-Login': login }), body);
    t.after(() => fs.writeFileSync(path.join(svc.td, 'providers.json'), '[]'));
    fs.writeFileSync(path.join(svc.td, 'providers.json'), JSON.stringify([{ id: 'vendor-test', kind: 'ollama', name: 'Local test', models: [] }]));
    const endpoint = '/api/providers/vendor-test';
    const action = (who: string, method: string, body: unknown) => as(who + '@example.com', 'POST', endpoint + '/' + method, body);
    const list = async (who: string) => {
      const r = await as(who + '@example.com', 'GET', '/api/providers');
      assert.equal(r.status, 200, r.body);
      return r.json().providers.find((p: { id: string }) => p.id === 'vendor-test').accountGrants as { id: string; source: string; owner: string; sharedWith: string[] }[];
    };
    const [company] = await list('ann');
    const bobGrants = await list('bob');
    const own = bobGrants.find((g) => g.source === 'bob')!;
    assert.equal(company.source, 'ann');
    assert.equal(company.owner, 'company');
    assert.deepEqual(company.sharedWith, ['*']);
    assert.equal(bobGrants.length, 2);
    // Restricting ann's grant hides it from bob and blocks ordering/selection.
    assert.equal((await action('bob', 'sharing', { accountId: company.id, sharedWith: [] })).status, 403);
    assert.equal((await action('ann', 'sharing', { accountId: company.id, owner: 'ann', sharedWith: [] })).status, 200);
    assert.equal((await action('bob', 'account-order', { order: [company.id] })).status, 400);
    assert.equal((await action('bob', 'select-account', { pin: company.id })).json().account.id, own.id);
    assert.equal((await action('ann', 'sharing', { accountId: company.id, owner: 'company', sharedWith: ['bob'] })).status, 200);
    assert.equal((await list('bob')).length, 2);
    assert.equal((await action('bob', 'account-order', { order: [company.id, own.id] })).status, 200);
    const selected = (await action('bob', 'select-account', {})).json().account;
    assert.equal(selected.id, company.id);
    assert.deepEqual(Object.keys(selected).sort(), ['id','owner','sharedWith','source']);
    assert.equal((await action('ann', 'sharing', { accountId: company.id, sharedWith: [] })).status, 200);
    assert.equal((await action('bob', 'select-account', { pin: company.id })).json().account.id, own.id);
    assert.equal((await list('bob')).length, 1);
  });

  test('a request from another tailnet device acts as its login', async () => {
    const r = await req({ socketPath: svc.sock }, 'GET', '/api/me', serve(REMOTE));
    assert.equal(r.status, 200, r.body);
    assert.equal(r.json().person, 'ann');
    // serve appends the real client last: whatever the client put before it does not count.
    assert.equal((await req({ socketPath: svc.sock }, 'GET', '/api/me', serve(`127.0.0.1, ${REMOTE}`))).status, 200);
    assert.equal(await upgrade(svc.sock, serve(REMOTE)), 101);
  });

  test('a request from this machine is refused, with the node owner\'s login and all', async () => {
    const locals = [null, '127.0.0.1', '::1', '::ffff:127.0.0.1', `${REMOTE}, 127.0.0.1`, ...(own ? [own] : [])];
    for (const xff of locals) {
      for (const p of ['/api/settings', '/api/tasks', '/api/me', '/media?path=/x.png']) {
        const r = await req({ socketPath: svc.sock }, 'GET', p, serve(xff));
        assert.equal(r.status, 403, `${p} with X-Forwarded-For ${xff}`);
      }
      const ui = await req({ socketPath: svc.sock }, 'GET', '/', serve(xff));
      assert.equal(ui.status, 403);
      assert.match(ui.body, /not from the server itself/);
      assert.equal((await req({ socketPath: svc.sock }, 'POST', '/api/tasks/annt/reply', serve(xff), { text: 'x', mode: 'wait' })).status, 403);
      assert.equal(await upgrade(svc.sock, serve(xff)), 403, `/ws with X-Forwarded-For ${xff}`);
    }
    assert.match((await req({ socketPath: svc.sock }, 'GET', '/api/settings', serve(null))).json().error, /start on this server/);
  });

  test('single-user server mode: the same', async () => {
    assert.equal((await req({ socketPath: su.sock }, 'GET', '/api/settings', serve(null))).status, 403);
    assert.equal((await req({ socketPath: su.sock }, 'GET', '/api/settings', serve('127.0.0.1'))).status, 403);
    assert.equal((await req({ socketPath: su.sock }, 'GET', '/api/settings', serve(REMOTE))).status, 200);
  });

  test('the admin socket and the task tokens on /mcp keep working', async () => {
    const h = { host: 'localhost', 'x-taskdesk': '1' };
    assert.equal((await req({ socketPath: svc.admin }, 'GET', '/api/me', { ...h, 'X-Taskdesk-Person': 'bob' })).json().person, 'bob');
    const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
    // Multiplayer: /mcp checks the task token itself (a wrong one: its own answer, not the local guard's).
    const wrong = await req({ port: svc.port }, 'POST', '/mcp/bobt', { host: '127.0.0.1', 'x-taskdesk': '1', 'x-taskdesk-token': 'x'.repeat(43) }, ping);
    assert.equal(wrong.status, 403);
    assert.match(wrong.json().error, /task token/);
    // Both server configurations require a task token.
    const missing = await req({ port: su.port }, 'POST', '/mcp/bobt', h, ping);
    assert.equal(missing.status, 403);
    assert.match(missing.json().error, /task token/);
  });

  test('/oauth/cb: a sign-in finished in the server browser still reaches the connectors route', async () => {
    // The route hands it to the person's kit (none here: it sends the browser back with an error); the kit checks
    // the sign-in's state, which only the person's own sign-in has.
    // That browser runs on this machine, so the app (/?connectorLogin=…) would refuse it: the answer is a page that
    // says how it went, not a redirect that ends on "Forbidden: open Taskdesk from your own device".
    const r = await req({ socketPath: svc.sock }, 'GET', '/oauth/cb/ann/x?code=1&state=s', serve(null));
    assert.equal(r.status, 400, r.body);
    assert.equal(r.headers?.location, undefined);
    assert.match(r.body, /<title>Sign-in to x failed<\/title>/);
    assert.doesNotMatch(r.body, /Forbidden/);
    // From the person's own device the app opens as before.
    const own = await req({ socketPath: svc.sock }, 'GET', '/oauth/cb/ann/x?code=1&state=s', serve(REMOTE));
    assert.equal(own.status, 302, own.body);
    assert.match(String(own.headers?.location ?? ''), /connectorLogin=x&error=/);
  });
});

describe('service: single-user stays as before', () => {
  let svc: Awaited<ReturnType<typeof startService>>;
  before(async () => {
    svc = await startService('su', false);
  });
  after(() => void svc?.child.kill('SIGKILL'));

  test('TCP works, /api/me says single-user, every action allowed', async () => {
    const h = { host: '127.0.0.1', 'x-taskdesk': '1' };
    const { caps, name, ...me } = (await req({ port: svc.port }, 'GET', '/api/me', h)).json();
    assert.deepEqual(me, { person: null, multiplayer: false, addsAccounts: true, workingChip: false, voice: true, language: 'en', namesInAppLanguage: false, chatSteps: 'fold', chatStepsSet: null });
    assert.equal(typeof name, 'string', 'the sidebar names the single person too');
    assert.equal(caps.admin, true);
    assert.equal(caps.multiplayer, false);
    assert.deepEqual((await req({ port: svc.port }, 'GET', '/api/people', h)).json(), []);
    assert.equal((await req({ port: svc.port }, 'POST', '/api/tasks/bobt/rename', h, { title: 'Fine' })).status, 200);
    assert.equal((await req({ port: svc.port }, 'POST', '/api/settings', h, { name: 'Alex' })).status, 200);
    // /mcp without a token on 127.0.0.1, as before (an unknown method answers, it is not refused).
    assert.notEqual((await req({ port: svc.port }, 'POST', '/mcp/bobt', h, { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 403);
    // A reply records no person.
    await req({ port: svc.port }, 'POST', '/api/tasks/annt/reply', h, { text: 'Hi', mode: 'wait' });
    const ev = (await req({ port: svc.port }, 'GET', '/api/tasks/annt/events', h)).json().find((e: { text?: string }) => e.text === 'Hi');
    assert.equal(ev.person, undefined);
  });
});

describe('service: Settings › Team changes people (role, remove)', () => {
  let svc: Awaited<ReturnType<typeof startService>>;
  let stateDir: string;
  before(async () => {
    stateDir = tempDir('td-az-team-state-');
    // The root side counts as set up: the status folder and <data>/people exist, so a removal leaves its request.
    svc = await startService('team', true, { TASKDESK_PEOPLE_STATUS: path.join(stateDir, 'status.json') });
    fs.mkdirSync(path.join(svc.td, 'people'), { recursive: true });
  });
  after(() => void svc?.child.kill('SIGKILL'));
  const as = (login: string, method: string, p: string, body?: unknown) =>
    req({ socketPath: svc.sock }, method, p, { 'x-forwarded-host': 'localhost', 'x-taskdesk': '1', 'Tailscale-User-Login': login }, body);
  const onFile = () => (JSON.parse(fs.readFileSync(path.join(svc.td, 'people.json'), 'utf8')) as { people: { id: string; admin: boolean }[] }).people;

  test('only an admin, never their own role, never the last admin', async () => {
    assert.equal((await as('bob@example.com', 'POST', '/api/people-admin/ann', { admin: false })).status, 403, 'a member changes nobody');
    assert.equal((await as('bob@example.com', 'DELETE', '/api/people-admin/ann')).status, 403);
    assert.equal((await as('ann@example.com', 'POST', '/api/people-admin/ann', { admin: false })).status, 409, 'not your own role');
    assert.equal((await as('ann@example.com', 'DELETE', '/api/people-admin/ann')).status, 409, 'not yourself');
    assert.equal((await as('ann@example.com', 'POST', '/api/people-admin/bob', { admin: 'yes' })).status, 400);
    assert.equal((await as('ann@example.com', 'POST', '/api/people-admin/nobody', { admin: true })).status, 404);
    assert.deepEqual(onFile().map((p) => [p.id, p.admin]), [['ann', true], ['bob', false]], 'nothing changed');
  });

  test('a role change is written to people.json and counts at once', async () => {
    const r = await as('ann@example.com', 'POST', '/api/people-admin/bob', { admin: true });
    assert.equal(r.status, 200, r.body);
    assert.deepEqual(r.json(), { id: 'bob', admin: true });
    assert.deepEqual(onFile().map((p) => [p.id, p.admin]), [['ann', true], ['bob', true]]);
    // Bob is an admin now: he sees the page and may make Ann a member (he stays the one admin).
    assert.equal((await as('bob@example.com', 'GET', '/api/people-admin')).status, 200);
    assert.equal((await as('bob@example.com', 'POST', '/api/people-admin/ann', { admin: false })).status, 200);
    assert.equal((await as('ann@example.com', 'GET', '/api/people-admin')).status, 403, 'Ann is a member now');
    assert.equal((await as('ann@example.com', 'POST', '/api/people-admin/bob', { admin: false })).status, 403);
  });

  test("a role change tells that person's open app at once (a `me` message), nobody else's", async () => {
    const open = (login: string) =>
      new Promise<{ got: { type?: string; person?: string }[]; ws: WebSocket }>((resolve, reject) => {
        const ws = new WebSocket(`ws+unix://${svc.sock}:/ws`, { headers: { 'x-forwarded-host': 'localhost', 'Tailscale-User-Login': login } });
        const got: { type?: string; person?: string }[] = [];
        ws.on('message', (d) => got.push(...[JSON.parse(String(d))].flat()));
        ws.on('open', () => resolve({ got, ws }));
        ws.on('error', reject);
      });
    const ann = await open('ann@example.com');
    const bob = await open('bob@example.com');
    try {
      // Bob made Ann an admin in the test before; now he makes her a member again.
      assert.equal((await as('bob@example.com', 'POST', '/api/people-admin/ann', { admin: true })).status, 200);
      await until("Ann's app hears of it", async () => ann.got.some((m) => m.type === 'me'));
      assert.equal(bob.got.filter((m) => m.type === 'me').length, 0, "Bob's role did not change");
      assert.equal((await as('ann@example.com', 'GET', '/api/me')).json().admin, true, 'what her app reads then');
      assert.equal((await as('ann@example.com', 'POST', '/api/people-admin/bob', { admin: false })).status, 200);
      await until("Bob's app hears of it", async () => bob.got.some((m) => m.type === 'me'));
      assert.equal((await as('bob@example.com', 'GET', '/api/me')).json().admin, false, 'a member now: the Team page goes');
      // Back as the tests after this one expect: Bob the one admin.
      assert.equal((await as('ann@example.com', 'POST', '/api/people-admin/bob', { admin: true })).status, 200);
      assert.equal((await as('bob@example.com', 'POST', '/api/people-admin/ann', { admin: false })).status, 200);
    } finally {
      ann.ws.close();
      bob.ws.close();
    }
  });

  test('remove: out of people.json at once, tasks kept, root gets the rest as a request', async () => {
    const r = await as('bob@example.com', 'DELETE', '/api/people-admin/ann');
    assert.equal(r.status, 200, r.body);
    const out = r.json();
    assert.equal(out.id, 'ann');
    assert.match(out.rid, /^[0-9a-f]{16}$/);
    assert.deepEqual(onFile().map((p) => p.id), ['bob']);
    const request = JSON.parse(fs.readFileSync(path.join(svc.td, 'people', 'request.json'), 'utf8'));
    assert.deepEqual(request, { kind: 'remove', rid: out.rid, id: 'ann', name: 'Ann' });
    // Ann signs in as nobody now; her task stays (admins can still open it).
    assert.notEqual((await as('ann@example.com', 'GET', '/api/me')).status, 200);
    assert.equal((await as('bob@example.com', 'GET', '/api/tasks/annt')).status, 200);
    // The one admin left is never removed (also not by himself).
    assert.equal((await as('bob@example.com', 'DELETE', '/api/people-admin/bob')).status, 409);
    assert.deepEqual(onFile().map((p) => p.id), ['bob']);
  });
});

describe('service: Settings › Team adds a person in seconds, no restart, with invite links', () => {
  let svc: Awaited<ReturnType<typeof startService>>;
  let stateDir: string;
  let nodes: string;
  before(async () => {
    stateDir = tempDir('td-az-add-state-');
    // A Headscale stand-in: no users yet, one key per call, the network's devices from a file the test writes.
    nodes = path.join(stateDir, 'nodes.json');
    fs.writeFileSync(nodes, '[]');
    const hs = path.join(stateDir, 'headscale');
    fs.writeFileSync(
      hs,
      `#!/bin/bash\ncase "$1 $2" in\n  "users list") echo '[]' ;;\n  "users create") echo '{"id":7,"name":"'"$3"'"}' ;;\n  "preauthkeys create") echo '{"key":"k-new","id":5}' ;;\n  "nodes list") cat '${nodes}' ;;\n  *) echo null ;;\nesac\n`,
      { mode: 0o755 },
    );
    svc = await startService('add', true, {
      TASKDESK_PEOPLE_STATUS: path.join(stateDir, 'status.json'),
      TASKDESK_MESH_CONTROL: 'https://hs.example.com',
      TASKDESK_MESH_NAME: 'srv',
      TASKDESK_HEADSCALE_BIN: hs,
    });
    fs.mkdirSync(path.join(svc.td, 'people'), { recursive: true });
  });
  after(() => void svc?.child.kill('SIGKILL'));
  const as = (login: string, method: string, p: string, body?: unknown) =>
    req({ socketPath: svc.sock }, method, p, { 'x-forwarded-host': 'localhost', 'x-taskdesk': '1', 'Tailscale-User-Login': login }, body);
  type Row = { id: string; name: string; admin: boolean; invited?: boolean; setup?: string; invite?: { code: string; expires: number } };
  const rows = async () => ((await as('ann@example.com', 'GET', '/api/people-admin')).json() as { people: Row[] }).people;
  const row = async (id: string) => (await rows()).find((p) => p.id === id);
  // What root writes (scripts/server/people-request.sh).
  const status = (s: Record<string, unknown>) => {
    const tmp = path.join(stateDir, 'status.tmp');
    fs.writeFileSync(tmp, JSON.stringify({ kind: 'add', at: Date.now(), ...s }));
    fs.renameSync(tmp, path.join(stateDir, 'status.json'));
  };
  const ROOT_CODE = 'taskdesk://join?control=https%3A%2F%2Fhs.example.com&target=srv%3A80&key=k-root';
  let rid = '';

  test('only an admin adds, and the person shows at once with the step root is at', async () => {
    assert.equal((await as('bob@example.com', 'POST', '/api/people-admin', { name: 'Cara' })).status, 403);
    const r = await as('ann@example.com', 'POST', '/api/people-admin', { name: 'Cara' });
    assert.equal(r.status, 200, r.body);
    rid = r.json().rid;
    assert.equal(r.json().id, 'cara');
    const request = JSON.parse(fs.readFileSync(path.join(svc.td, 'people', 'request.json'), 'utf8'));
    assert.equal(request.login, 'cara@taskdesk.invalid');
    assert.deepEqual(await row('cara'), { id: 'cara', name: 'Cara', admin: false, login: '', invited: true, setup: 'account' });
    // The same name again while Cara is set up: refused, never a second request.
    fs.rmSync(path.join(svc.td, 'people', 'request.json'));
    assert.equal((await as('ann@example.com', 'POST', '/api/people-admin', { name: 'Cara' })).status, 400);
    status({ rid, state: 'running', step: 'gateway', id: 'cara', name: 'Cara' });
    assert.equal((await row('cara'))?.setup, 'gateway');
  });

  test('root done: people.json is read again by itself (no restart), the row carries root\'s invite link', async () => {
    assert.notEqual((await as('cara@taskdesk.invalid', 'GET', '/api/me')).status, 200, 'not a person yet');
    const file = path.join(svc.td, 'people.json');
    const all = JSON.parse(fs.readFileSync(file, 'utf8'));
    all.people.push(person('cara', 'Cara', false));
    fs.writeFileSync(file, JSON.stringify(all));
    const pid = svc.child.pid;
    status({ rid, state: 'done', id: 'cara', name: 'Cara', code: ROOT_CODE });
    // The watch on root's status folder reads people.json: Cara signs in without anyone opening the Team page.
    await until('Cara becomes a person of the server', async () => (await as('cara@taskdesk.invalid', 'GET', '/api/me')).status === 200);
    assert.equal(svc.child.pid, pid);
    assert.equal(svc.child.exitCode, null, 'the service did not restart');
    const cara = await row('cara');
    assert.equal(cara?.setup, undefined);
    assert.equal(cara?.invited, true);
    assert.equal(cara?.invite?.code, ROOT_CODE);
    assert.ok(Math.abs(cara!.invite!.expires - (Date.now() + 30 * 60_000)) < 10_000, 'valid 30 minutes');
  });

  test('New invite link: an admin\'s own click, only for someone who has not joined', async () => {
    assert.equal((await as('bob@example.com', 'POST', '/api/people-admin/cara/invite')).status, 403, 'a member makes none');
    assert.equal((await as('ann@example.com', 'POST', '/api/people-admin/nobody/invite')).status, 404);
    assert.equal((await as('ann@example.com', 'POST', '/api/people-admin/bob/invite')).status, 409, 'Bob joined long ago');
    assert.equal((await as('ann@example.com', 'GET', '/api/people-admin/cara/invite')).status, 404, 'GET is no route');
    const r = await as('ann@example.com', 'POST', '/api/people-admin/cara/invite');
    assert.equal(r.status, 200, r.body);
    assert.match(r.json().code, /^taskdesk:\/\/join\?control=https%3A%2F%2Fhs\.example\.com&target=srv%3A80&key=k-new$/);
    assert.equal((await row('cara'))?.invite?.code, r.json().code);
  });

  test('a device of theirs on the network: joined, no more invite links', async () => {
    fs.writeFileSync(nodes, JSON.stringify([{ id: 3, name: 'caras-laptop', user: { name: 'cara@taskdesk.invalid' } }]));
    const cara = await row('cara');
    assert.equal(cara?.invited, undefined);
    assert.equal(cara?.invite, undefined);
    assert.equal((await as('ann@example.com', 'POST', '/api/people-admin/cara/invite')).status, 409);
  });

  test('a failed add takes the row away again', async () => {
    const r = await as('ann@example.com', 'POST', '/api/people-admin', { name: 'Dan' });
    assert.equal(r.status, 200, r.body);
    fs.rmSync(path.join(svc.td, 'people', 'request.json'));
    assert.equal((await row('dan'))?.setup, 'account');
    status({ rid: r.json().rid, state: 'failed', id: 'dan', name: 'Dan', message: 'add-person.sh failed' });
    assert.equal(await row('dan'), undefined);
  });
});

after(() => {
  removeServiceDirs();
  fs.rmSync(data, { recursive: true, force: true });
});
