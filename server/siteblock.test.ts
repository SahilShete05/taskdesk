// The blocked-site card (siteblock.ts, answerProposal in routes/tasks.ts) and its report (sitereport.ts): block pages
// by title, one card per task, site and state, only the owner answers (Try and Always only an admin), and the report
// leaves only when the tickbox is ticked, with nothing but the domain, the kind of block and the exit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { ChatEvent } from './store.ts';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-siteblock-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_PEOPLE_HOME = path.join(dir, 'home');
delete process.env.TASKDESK_BROWSER_EXITS;
delete process.env.TASKDESK_BROWSER_PROXY;
const person = (id: string, name: string, admin: boolean) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin, git: { name, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann', true), person('bob', 'Bob', false)] }));

// The team's receiver, here: every report it gets.
const got: Record<string, unknown>[] = [];
const receiver = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    got.push(JSON.parse(b));
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
  });
});
await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', () => r()));
process.env.TASKDESK_SITE_REPORT_URL = `http://127.0.0.1:${(receiver.address() as { port: number }).port}/v1/report`;

const store = await import('./store.ts');
const { callApi } = await import('./tools.ts');
const sb = await import('./siteblock.ts');
const { loadSiteRoutes, loadHomeIp } = await import('./browsernet.ts');
const ctx = (p: string) => ({ person: p, actor: { kind: 'person' as const, person: p } });
const cards = (id: string) => store.getEvents(id).filter((e) => e.kind === 'ask' && e.proposal?.kind === 'site-blocked') as Extract<ChatEvent, { kind: 'ask' }>[];
const settle = () => new Promise((r) => setTimeout(r, 300));

test('block pages by their title; normal pages are none', () => {
  assert.equal(sb.blockOfTitle('Just a moment...'), 'cloudflare');
  assert.equal(sb.blockOfTitle('Attention Required! | Cloudflare'), 'cloudflare');
  assert.equal(sb.blockOfTitle('Access Denied'), 'akamai');
  assert.equal(sb.blockOfTitle('Access to this page has been denied'), 'human');
  assert.equal(sb.blockOfTitle('Robot or human?'), 'human');
  assert.equal(sb.blockOfTitle('Pardon Our Interruption'), 'imperva');
  assert.equal(sb.blockOfTitle('403 Forbidden'), 'denied');
  for (const t of ['', 'LinkedIn Login, Sign in | LinkedIn', 'Access denied to your files? Here is how', 'Just a moment of your time']) assert.equal(sb.blockOfTitle(t), null, t);
});

test('no home IP: one card per task and site, Set up a home IP; the tick sends only domain, kind and exit', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'ann' });
  const said = sb.siteBlocked(t.id, 'https://www.example-shop.com/login?next=/orders/123', 'akamai');
  assert.match(said ?? '', /home IP/);
  assert.equal(sb.siteBlocked(t.id, 'https://example-shop.com/', 'akamai'), null, 'the same site and state again: no second card');
  const [card] = cards(t.id);
  assert.equal(card.proposal?.kind === 'site-blocked' && card.proposal.state, 'setup');
  assert.deepEqual(card.options.map((o) => o.reply), ['block-setup', 'block-no']);
  assert.deepEqual(card.tick, { label: 'Report to Taskdesk', on: true, hint: sb.TICK_HINT });

  // The agent and other people neither answer nor untick it.
  const agent = { person: 'ann', actor: { kind: 'agent' as const, taskId: t.id, person: 'ann' }, via: t.id };
  for (const who of [agent, ctx('bob')]) {
    assert.equal((await callApi(who, 'POST', `/api/tasks/${t.id}/card-tick`, { askId: card.id, on: false })).status, 403);
    assert.equal((await callApi(who, 'POST', `/api/tasks/${t.id}/reply`, { text: 'block-no', askId: card.id })).status, 403);
  }
  const r = await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/reply`, { text: 'block-no', askId: card.id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await until('the report arrives', () => got.length >= 1);
  assert.equal(got.length, 1);
  assert.deepEqual(Object.keys(got[0]).sort(), ['exit', 'how', 'listed', 'schema', 'server', 'site', 'version']);
  assert.equal(got[0].site, 'example-shop.com');
  assert.equal(got[0].how, 'akamai');
  assert.equal(got[0].exit, 'server');
  assert.equal(got[0].listed, false);
  assert.ok(!JSON.stringify(got[0]).includes('orders'), 'no path of the page');
});

test('unticked: nothing leaves', async () => {
  const before = got.length;
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'ann' });
  sb.siteBlocked(t.id, 'https://quiet.example.org/', 'denied');
  const [card] = cards(t.id);
  assert.equal((await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/card-tick`, { askId: card.id, on: false })).status, 200);
  assert.equal((await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/reply`, { text: 'block-no', askId: card.id })).status, 200);
  await settle();
  assert.equal(got.length, before);
  assert.equal((await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/card-tick`, { askId: card.id, on: true })).status, 409, 'an answered card keeps its tick');
});

test('with a home IP: Try puts the site on it for 2 hours, Always for good, only for an admin; blocked there too says so', async () => {
  process.env.TASKDESK_BROWSER_EXITS = 'careful=http://127.0.0.1:9';
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'ann' });
  sb.siteBlocked(t.id, 'https://tickets.example.net/', 'cloudflare');
  const [card] = cards(t.id);
  assert.equal(card.proposal?.kind === 'site-blocked' && card.proposal.state, 'try');
  assert.deepEqual(card.options.map((o) => o.reply), ['block-try', 'block-always', 'block-no']);
  assert.equal((await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/reply`, { text: 'block-try', askId: card.id })).status, 200);
  assert.equal(loadSiteRoutes()['example.net'], 'careful');
  assert.equal(loadSiteRoutes()['challenges.cloudflare.com'], 'careful');
  const until = loadHomeIp().trials?.['example.net'] ?? 0;
  assert.ok(until > Date.now() + sb.TRIAL_MS - 60_000);
  assert.deepEqual(sb.endTrials(process.env, Date.now()), [], 'not over yet');
  assert.deepEqual(sb.endTrials(process.env, until + 1), ['example.net']);
  assert.equal(loadSiteRoutes()['example.net'], undefined, 'back to its old exit');

  // Blocked again, this time through the home IP: a new card that only says so.
  sb.startTrial('example.net');
  sb.siteBlocked(t.id, 'https://tickets.example.net/', 'cloudflare');
  const home = cards(t.id).find((c) => c.proposal?.kind === 'site-blocked' && c.proposal.state === 'home')!;
  assert.deepEqual(home.options.map((o) => o.reply), ['block-no']);
  assert.equal(home.proposal?.kind === 'site-blocked' && home.proposal.exit, 'home');

  // A person who is not an admin: no route options, and a forged Always is refused.
  const b = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' });
  sb.siteBlocked(b.id, 'https://other.example.com/', 'human');
  const [bc] = cards(b.id);
  assert.deepEqual(bc.options.map((o) => o.reply), ['block-no']);

  // Always keeps it, also past a trial's end.
  const a = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'ann' });
  sb.siteBlocked(a.id, 'https://shop.example.com/', 'human');
  const [ac] = cards(a.id);
  assert.equal((await callApi(ctx('ann'), 'POST', `/api/tasks/${a.id}/reply`, { text: 'block-always', askId: ac.id })).status, 200);
  assert.equal(loadSiteRoutes()['example.com'], 'careful');
  assert.deepEqual(sb.endTrials(process.env, Date.now() + 10 * sb.TRIAL_MS), ['example.net']);
  assert.equal(loadSiteRoutes()['example.com'], 'careful');
  delete process.env.TASKDESK_BROWSER_EXITS;
});

test('a trial ends back on the named exit the site had before, not on the server address', async () => {
  const { saveSiteRoute } = await import('./browsernet.ts');
  process.env.TASKDESK_BROWSER_EXITS = 'careful=http://127.0.0.1:9,vpn=http://127.0.0.1:10';
  saveSiteRoute('example.org', 'vpn');
  sb.startTrial('example.org');
  assert.equal(loadSiteRoutes()['example.org'], 'careful');
  const end = loadHomeIp().trials?.['example.org'] ?? 0;
  assert.deepEqual(sb.endTrials(process.env, end + 1), ['example.org']);
  assert.equal(loadSiteRoutes()['example.org'], 'vpn', 'back to its old exit');
  assert.equal(loadHomeIp().trialFrom?.['example.org'], undefined);

  // The old exit is gone by the trial's end: the default one.
  sb.startTrial('example.org');
  process.env.TASKDESK_BROWSER_EXITS = 'careful=http://127.0.0.1:9';
  assert.deepEqual(sb.endTrials(process.env, Date.now() + 10 * sb.TRIAL_MS), ['example.org']);
  assert.equal(loadSiteRoutes()['example.org'], undefined);

  // Always during a trial: stays on the home IP, nothing to go back to.
  process.env.TASKDESK_BROWSER_EXITS = 'careful=http://127.0.0.1:9,vpn=http://127.0.0.1:10';
  saveSiteRoute('example.org', 'vpn');
  sb.startTrial('example.org');
  sb.keepOnHomeIp('example.org');
  assert.equal(loadHomeIp().trialFrom?.['example.org'], undefined);
  assert.deepEqual(sb.endTrials(process.env, Date.now() + 10 * sb.TRIAL_MS), []);
  assert.equal(loadSiteRoutes()['example.org'], 'careful');
  saveSiteRoute('example.org', null);
  delete process.env.TASKDESK_BROWSER_EXITS;
});

test('reports: once a day per site, kind and exit; the server id differs per site', async () => {
  const { queueSiteReport, serverIdFor } = await import('./sitereport.ts');
  assert.equal(queueSiteReport({ site: 'once.example', how: 'denied', exit: 'server' }), true);
  assert.equal(queueSiteReport({ site: 'once.example', how: 'denied', exit: 'server' }), false);
  assert.equal(queueSiteReport({ site: 'once.example', how: 'denied', exit: 'home' }), true);
  assert.notEqual(serverIdFor('k'.repeat(64), 'a.example'), serverIdFor('k'.repeat(64), 'b.example'));
  process.env.TASKDESK_SITE_REPORT_URL = 'off';
  assert.equal(queueSiteReport({ site: 'off.example', how: 'denied', exit: 'server' }), false);
  receiver.close();
});
