// Bot settings › Owner (handover.ts): the owner offers a Bot to someone on its team; only their own click takes it.
// Then it runs as their user (folder in their home, a new session), its cards go to them, the old owner leaves it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-bothandover-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_PEOPLE_HOME = path.join(dir, 'home');
const person = (id: string, name: string, admin: boolean) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin, git: { name, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann', false), person('bob', 'Bob', false), person('cid', 'Cid', true)] }));

const store = await import('./store.ts');
const issues = await import('./issues.ts');
const { callApi } = await import('./tools.ts');
const { needsPerson } = await import('../web/view.ts');
const ctx = (p: string) => ({ person: p, actor: { kind: 'person' as const, person: p } });

const agentOf = (p: string, taskId: string) => ({ person: p, actor: { kind: 'agent' as const, taskId, person: p } });
const offer = (c: Parameters<typeof callApi>[0], id: string, owner: string) => callApi(c, 'POST', `/api/tasks/${id}/bot`, { owner });
const offerTask = (c: Parameters<typeof callApi>[0], id: string, to: string) => callApi(c, 'POST', `/api/tasks/${id}/handover`, { to });
const take = (c: Parameters<typeof callApi>[0], id: string, no = false) => callApi(c, 'POST', `/api/tasks/${id}/take-bot`, no ? { no: true } : {});
fs.mkdirSync(path.join(dir, 'home', 'td-bob', 'Source'), { recursive: true });

function bot(cwd = path.join(dir, 'home', 'td-ann', 'Source')) {
  const t = store.createTask({ prompt: 'x', cwd, model: 'opus', owner: 'ann' });
  store.updateTask(t.id, { sessionId: 'old-session', accountPin: 'acc1', bot: { name: 'Credits', face: '💳', job: 'Get credits.', budget: 0, level: 3, dir: '~/.claude/bots/c', since: 1, metric: null, spends: [], team: ['bob'], manager: 'bob' } as never });
  return t;
}

test('the owner offers, the new owner takes it: new owner, folder in their home, new session, old owner out', async () => {
  const t = bot();
  const o = await offer(ctx('ann'), t.id, 'bob');
  assert.equal(o.status, 200, JSON.stringify(o.body));
  assert.equal(store.getTask(t.id)!.owner, 'ann', 'an offer changes nothing yet');
  assert.deepEqual(store.getTask(t.id)!.ownerOffer?.to, 'bob');
  const r = await take(ctx('bob'), t.id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const now = store.getTask(t.id)!;
  assert.equal(now.owner, 'bob');
  assert.equal(now.cwd, path.join(dir, 'home', 'td-bob', 'Source'));
  assert.equal(now.sessionId, null);
  assert.equal(now.accountPin, null);
  assert.equal(now.ownerOffer, null);
  assert.deepEqual(now.ownerFrom, { person: 'ann', cwd: path.join(dir, 'home', 'td-ann', 'Source') });
  assert.equal(now.bot!.team, undefined, 'bob is the owner now, ann is out');
  assert.equal(now.bot!.manager, undefined, 'the manager is the owner');
  assert.equal(needsPerson(now, 'bob'), true);
  assert.equal(needsPerson(now, 'ann'), false);
});

test('a handed-over Bot brings its done-card to-dos to the new owner', async () => {
  const t = bot();
  store.addEvent(t.id, { kind: 'done', summary: 'Done.', links: [], todos: [{ text: 'Sign the form' }] });
  assert.equal(issues.syncCardTodos(t.id), true);
  const todo = issues.myTodos('ann', { cards: true }).find((i) => i.card?.task === t.id);
  assert.ok(todo, 'the to-do starts with the old owner');
  assert.equal((await offer(ctx('ann'), t.id, 'bob')).status, 200);
  assert.equal((await take(ctx('bob'), t.id)).status, 200);
  assert.equal(issues.findIssue('bob', todo.id)?.assignee, 'bob');
  assert.ok(issues.myTodos('bob', { cards: true }).some((i) => i.id === todo.id), 'the new owner has it');
  assert.ok(!issues.myTodos('ann', { cards: true }).some((i) => i.id === todo.id), 'the old owner does not');
});

test('a folder the new owner does not have: their home', async () => {
  const t = bot(path.join(dir, 'home', 'td-ann', 'only-ann'));
  assert.equal((await offer(ctx('ann'), t.id, 'bob')).status, 200);
  assert.equal((await take(ctx('bob'), t.id)).status, 200);
  assert.equal(store.getTask(t.id)!.cwd, path.join(dir, 'home', 'td-bob'));
});

test('no agent offers or takes, only someone on the team gets it, only they take it', async () => {
  const t = bot();
  assert.equal((await offer(agentOf('ann', t.id), t.id, 'bob')).status, 403, 'the Bot itself');
  assert.equal((await offer(agentOf('ann', 'other-task'), t.id, 'bob')).status, 403, 'another agent of the owner');
  assert.equal((await offer({ ...ctx('ann'), via: 'other-task' }, t.id, 'bob')).status, 403, 'an agent acting for the owner');
  assert.equal((await offer(ctx('bob'), t.id, 'bob')).status, 403, 'a team member');
  assert.equal((await offer(ctx('cid'), t.id, 'cid')).status, 400, 'an admin may offer it, but only to someone on its team');
  assert.equal((await offer(ctx('ann'), t.id, 'cid')).status, 400, 'not on the team');
  assert.equal((await offer(ctx('ann'), t.id, 'zed')).status, 400);
  assert.equal(store.getTask(t.id)!.ownerOffer ?? null, null);
  assert.equal((await offer(ctx('ann'), t.id, 'bob')).status, 200);
  assert.equal((await take(agentOf('ann', 'anns-task'), t.id)).status, 403, 'an agent of the old owner');
  assert.equal((await take(agentOf('cid', 'cids-task'), t.id)).status, 403, 'an agent of someone else');
  assert.equal((await take(ctx('ann'), t.id)).status, 403, 'the old owner');
  assert.equal(store.getTask(t.id)!.owner, 'ann');
  assert.equal((await take(ctx('bob'), t.id, true)).status, 200, 'bob says no');
  assert.equal(store.getTask(t.id)!.ownerOffer, null);
  assert.equal((await take(ctx('bob'), t.id)).status, 400, 'nothing to take');
  assert.equal(store.getTask(t.id)!.owner, 'ann');
});

test('the owner takes an offer back', async () => {
  const t = bot();
  assert.equal((await offer(ctx('ann'), t.id, 'bob')).status, 200);
  const back = await offer(ctx('ann'), t.id, 'ann');
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(store.getTask(t.id)!.ownerOffer, null);
  assert.equal((await take(ctx('bob'), t.id)).status, 400);
});

test('the open tasks the Bot started go along; archived ones and other people’s stay', async () => {
  const t = bot();
  const child = (extra: Partial<Parameters<typeof store.updateTask>[1]> = {}) => {
    const c = store.createTask({ prompt: 'child', cwd: path.join(dir, 'home', 'td-ann', 'Source'), model: 'opus', owner: 'ann', createdBy: { kind: 'agent', taskId: t.id } });
    store.updateTask(c.id, { sessionId: 's', ...extra });
    return c;
  };
  const open = child();
  const busy = child({ busy: true });
  const done = child({ status: 'archived' });
  const mine = store.createTask({ prompt: 'ann’s own', cwd: dir, model: 'opus', owner: 'ann' });
  assert.equal((await offer(ctx('ann'), t.id, 'bob')).status, 200);
  const r = await take(ctx('bob'), t.id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((r.body as { tasks: number; later: number }).tasks, 1);
  assert.equal((r.body as { tasks: number; later: number }).later, 1);
  assert.equal(store.getTask(open.id)!.owner, 'bob');
  assert.equal(store.getTask(open.id)!.sessionId, null);
  assert.equal(store.getTask(done.id)!.owner, 'ann');
  assert.equal(store.getTask(mine.id)!.owner, 'ann');
  assert.equal(store.getTask(busy.id)!.owner, 'ann', 'it works: it moves when its turn ends');
  store.updateTask(busy.id, { busy: false });
  const { afterTurnHandover } = await import('./handover.ts');
  afterTurnHandover(busy.id);
  assert.equal(store.getTask(busy.id)!.owner, 'bob');
  assert.equal(store.getTask(busy.id)!.ownerOffer, null);
});

test('the tasks the Bot’s workers started go along too', async () => {
  const t = bot();
  const cwd = path.join(dir, 'home', 'td-ann', 'Source');
  const child = store.createTask({ prompt: 'child', cwd, model: 'opus', owner: 'ann', createdBy: { kind: 'agent', taskId: t.id } });
  const grandchild = store.createTask({ prompt: 'grandchild', cwd, model: 'opus', owner: 'ann', createdBy: { kind: 'agent', taskId: child.id } });
  const deeper = store.createTask({ prompt: 'deeper', cwd, model: 'opus', owner: 'ann', createdBy: { kind: 'workflow', taskId: grandchild.id } });
  const other = store.createTask({ prompt: 'bob child', cwd, model: 'opus', owner: 'bob', createdBy: { kind: 'agent', taskId: grandchild.id } });
  const otherKid = store.createTask({ prompt: 'ann under bob', cwd, model: 'opus', owner: 'ann', createdBy: { kind: 'agent', taskId: other.id } });
  for (const x of [child, grandchild, deeper]) store.updateTask(x.id, { sessionId: 's' });
  assert.equal((await offer(ctx('ann'), t.id, 'bob')).status, 200);
  const r = await take(ctx('bob'), t.id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((r.body as { tasks: number }).tasks, 3);
  for (const x of [child, grandchild, deeper]) {
    assert.equal(store.getTask(x.id)!.owner, 'bob', x.prompt);
    assert.equal(store.getTask(x.id)!.sessionId, null, `${x.prompt}: new session`);
  }
  assert.equal(store.getTask(other.id)!.owner, 'bob', 'another person’s task stays theirs');
  assert.equal(store.getTask(otherKid.id)!.owner, 'ann', 'the old owner’s task under it does not move');
});

test('a Bot taken over while it works moves, with its tasks, when its turn ends', async () => {
  const t = bot();
  const c = store.createTask({ prompt: 'child', cwd: path.join(dir, 'home', 'td-ann', 'Source'), model: 'opus', owner: 'ann', createdBy: { kind: 'agent', taskId: t.id } });
  store.updateTask(t.id, { busy: true });
  assert.equal((await offer(ctx('ann'), t.id, 'bob')).status, 200);
  const r = await take(ctx('bob'), t.id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((r.body as { waits: boolean; later: number }).waits, true);
  assert.equal((r.body as { waits: boolean; later: number }).later, 0);
  assert.equal(store.getTask(t.id)!.owner, 'ann', 'it works: nothing moves yet');
  assert.equal(store.getTask(t.id)!.ownerOffer?.taken, true);
  assert.equal(store.getTask(t.id)!.ownerOffer?.bot, true);
  assert.equal(store.getTask(c.id)!.owner, 'ann');
  const { afterTurnHandover } = await import('./handover.ts');
  afterTurnHandover(t.id);
  assert.equal(store.getTask(t.id)!.owner, 'ann', 'still busy');
  store.updateTask(t.id, { busy: false });
  afterTurnHandover(t.id);
  const now = store.getTask(t.id)!;
  assert.equal(now.owner, 'bob');
  assert.equal(now.ownerOffer, null);
  assert.equal(now.sessionId, null);
  assert.equal(now.bot!.team, undefined);
  assert.equal(now.bot!.manager, undefined);
  assert.equal(store.getTask(c.id)!.owner, 'bob', 'its tasks come along');
});

test('a waiting take-over waits for placement, and ends on undo or team removal', async () => {
  const { afterTurnHandover } = await import('./handover.ts');
  // Waiting for a place: deferred like busy.
  const p = bot();
  store.updateTask(p.id, { placeWait: { place: 'mac', since: 1 } as never });
  assert.equal((await offer(ctx('ann'), p.id, 'bob')).status, 200);
  assert.equal(((await take(ctx('bob'), p.id)).body as { waits: boolean }).waits, true);
  afterTurnHandover(p.id);
  assert.equal(store.getTask(p.id)!.owner, 'ann', 'still waiting for placement');
  store.updateTask(p.id, { placeWait: null });
  afterTurnHandover(p.id);
  assert.equal(store.getTask(p.id)!.owner, 'bob');

  // Person undoes before the turn ends.
  const u = bot();
  store.updateTask(u.id, { busy: true });
  assert.equal((await offer(ctx('ann'), u.id, 'bob')).status, 200);
  assert.equal((await take(ctx('bob'), u.id)).status, 200);
  assert.equal((await take(ctx('bob'), u.id, true)).status, 200);
  assert.equal(store.getTask(u.id)!.ownerOffer, null);
  store.updateTask(u.id, { busy: false });
  afterTurnHandover(u.id);
  assert.equal(store.getTask(u.id)!.owner, 'ann');

  // Owner removes the person from the team via Bot settings: clears the waiting takeover at once.
  const t = bot();
  store.updateTask(t.id, { busy: true });
  assert.equal((await offer(ctx('ann'), t.id, 'bob')).status, 200);
  assert.equal((await take(ctx('bob'), t.id)).status, 200);
  assert.equal((await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/bot`, { team: [], manager: null })).status, 200);
  assert.equal(store.getTask(t.id)!.ownerOffer, null);
  store.updateTask(t.id, { busy: false });
  afterTurnHandover(t.id);
  assert.equal(store.getTask(t.id)!.owner, 'ann');
});

test('routines pause on take-over; an offer ends when its person leaves the team', async () => {
  const t = bot();
  store.updateTask(t.id, { workflow: { jobs: [{ id: 'j1', cron: '0 9 * * 1', prompt: 'x', nextRunAt: 0, gate: 'true' }] } });
  assert.equal((await offer(ctx('ann'), t.id, 'bob')).status, 200);
  assert.equal((await take(ctx('bob'), t.id)).status, 200);
  assert.ok(store.getTask(t.id)!.workflow!.jobs[0].paused, 'paused until bob resumes it');

  const u = bot();
  assert.equal((await offer(ctx('ann'), u.id, 'bob')).status, 200);
  assert.equal((await callApi(ctx('ann'), 'POST', `/api/tasks/${u.id}/bot`, { team: [], manager: null })).status, 200);
  assert.equal(store.getTask(u.id)!.ownerOffer, null);
  assert.equal((await take(ctx('bob'), u.id)).status, 400);
  assert.equal(store.getTask(u.id)!.owner, 'ann');
});

test('an admin has the owner’s rights on every Bot’s settings and routines; a teammate does not', async () => {
  const t = bot();
  store.updateTask(t.id, { workflow: { jobs: [{ id: 'j1', cron: '0 9 * * 1', prompt: 'x', nextRunAt: 0, gate: 'true' }] } });
  const set = (c: Parameters<typeof callApi>[0], body: Record<string, unknown>) => callApi(c, 'POST', `/api/tasks/${t.id}/bot`, body);
  // Bob (on the team, no admin) may not.
  assert.equal((await set(ctx('bob'), { team: ['bob', 'cid'] })).status, 403);
  assert.equal((await callApi(ctx('bob'), 'POST', `/api/tasks/${t.id}/pause-job`, { jobId: 'j1' })).status, 403);
  // Cid (admin): team, manager, name, job, level, budget.
  const r = await set(ctx('cid'), { name: 'Cash', job: 'Other.', level: 2, budget: 50, team: ['bob', 'cid'], manager: 'cid', notify: 'team' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const now = store.getTask(t.id)!;
  assert.deepEqual(now.bot!.team, ['bob', 'cid']);
  assert.equal(now.bot!.manager, 'cid');
  assert.equal(now.bot!.name, 'Cash');
  assert.equal(now.bot!.budget, 50);
  assert.equal(now.owner, 'ann');
  const row = store.getEvents(t.id).findLast((e) => e.kind === 'activity') as { text: string; who?: string };
  assert.match(row.text, /team Bob, Cid/);
  assert.equal(row.who, 'by Cid', 'the row names the admin who changed it');
  // His routines too.
  assert.equal((await callApi(ctx('cid'), 'POST', `/api/tasks/${t.id}/pause-job`, { jobId: 'j1' })).status, 200);
  // His agent may change settings; a higher budget from it stays a proposal, as for the owner's agent.
  assert.equal((await set(agentOf('cid', 'some-task'), { team: ['bob'], manager: null, budget: 500 })).status, 200);
  assert.deepEqual(store.getTask(t.id)!.bot!.team, ['bob']);
  assert.equal(store.getTask(t.id)!.bot!.budget, 50);
  // Handing over: his own click offers it, never his agent; only the person it goes to takes it.
  assert.equal((await set(agentOf('cid', 'some-task'), { owner: 'bob' })).status, 403);
  assert.equal((await set(ctx('cid'), { owner: 'bob' })).status, 200);
  assert.equal(store.getTask(t.id)!.ownerOffer?.to, 'bob');
  assert.equal((await take(ctx('cid'), t.id)).status, 403);
  // Ending it.
  assert.equal((await set(ctx('cid'), { off: true })).status, 200);
  assert.equal(store.getTask(t.id)!.bot, null);
});

// The offer as a card in the Bot's chat (proposal kind "takeover"): only the person it is offered to sees and answers it.
const cards = (id: string) => store.getEvents(id).filter((e) => e.kind === 'ask' && e.proposal?.kind === 'takeover') as Extract<ReturnType<typeof store.getEvents>[number], { kind: 'ask' }>[];
const openCards = (id: string) => cards(id).filter((e) => !e.answered && !e.closed);
const pick = (c: Parameters<typeof callApi>[0], id: string, askId: string, text: string) => callApi(c, 'POST', `/api/tasks/${id}/reply`, { text, mode: 'continue', askId });

test('a regular task can be handed to any person with a recipient-only offer card', async () => {
  const t = store.createTask({ prompt: 'plan the release', cwd: path.join(dir, 'home', 'td-ann', 'Source'), model: 'opus', owner: 'ann' });
  store.updateTask(t.id, {
    title: 'Release plan',
    sessionId: 'old-session',
    accountPin: 'acc1',
    workflow: { jobs: [{ id: 'j1', cron: '0 9 * * 1', prompt: 'review', nextRunAt: 0, gate: 'true' }] },
  });
  assert.equal((await offerTask(agentOf('ann', t.id), t.id, 'bob')).status, 403, 'an agent cannot offer ownership');
  assert.equal((await offerTask(ctx('bob'), t.id, 'cid')).status, 403, 'a teammate cannot offer another owner’s task');
  assert.equal((await offerTask(ctx('cid'), t.id, 'bob')).status, 403, 'an admin cannot hand over a regular task for its owner');
  assert.equal((await offerTask(ctx('ann'), t.id, 'missing')).status, 400, 'the recipient must be on the server');

  assert.equal((await offerTask(ctx('ann'), t.id, 'bob')).status, 200);
  assert.equal(store.getTask(t.id)!.owner, 'ann', 'the offer does not change ownership');
  const card = openCards(t.id)[0];
  assert.equal(card.question, 'Take over Release plan?');
  assert.deepEqual(card.proposal, { kind: 'takeover', to: 'bob', from: 'ann' });
  assert.equal((await pick(ctx('cid'), t.id, card.id, 'takeover-yes')).status, 403, 'only the recipient can accept');

  const accepted = await pick(ctx('bob'), t.id, card.id, 'takeover-yes');
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  const moved = store.getTask(t.id)!;
  assert.equal(moved.owner, 'bob');
  assert.equal(moved.cwd, path.join(dir, 'home', 'td-bob', 'Source'));
  assert.equal(moved.sessionId, null);
  assert.equal(moved.accountPin, null);
  assert.equal(moved.ownerOffer, null);
  assert.deepEqual(moved.ownerFrom, { person: 'ann', cwd: path.join(dir, 'home', 'td-ann', 'Source') });
  assert.ok(moved.workflow!.jobs[0].paused, 'scheduled jobs pause for the new owner to review');
});

test('the side chats of a task go along with it', async () => {
  const cwd = path.join(dir, 'home', 'td-ann', 'Source');
  const main = store.createTask({ prompt: 'plan the release', cwd, model: 'opus', owner: 'ann' });
  const side = (owner: string, extra: Partial<Parameters<typeof store.updateTask>[1]> = {}) => {
    const s = store.createTask({ prompt: 'side', cwd, model: 'opus', owner, sideOf: main.id });
    store.updateTask(s.id, { sessionId: 's', accountPin: 'acc1', status: 'input', ...extra });
    return s.id;
  };
  const open = side('ann');
  const busy = side('ann', { busy: true });
  const archived = side('ann', { status: 'archived' });
  const cids = side('cid');
  assert.equal((await offerTask(ctx('ann'), main.id, 'bob')).status, 200);
  assert.equal((await pick(ctx('bob'), main.id, openCards(main.id)[0].id, 'takeover-yes')).status, 200);
  const now = store.getTask(open)!;
  assert.equal(now.owner, 'bob', 'it would go on with the old owner’s accounts in their folder');
  assert.equal(now.cwd, path.join(dir, 'home', 'td-bob', 'Source'));
  assert.equal(now.sessionId, null);
  assert.equal(now.accountPin, null);
  assert.equal(now.sideOf, main.id);
  assert.equal(store.getTask(archived)!.owner, 'bob');
  assert.equal(store.getTask(archived)!.status, 'archived', 'a closed side chat stays closed');
  assert.equal(store.getTask(cids)!.owner, 'cid', 'another person’s stays theirs');
  assert.equal(store.getTask(busy)!.owner, 'ann', 'it works: it moves when its turn ends');
  store.updateTask(busy, { busy: false });
  const { afterTurnHandover } = await import('./handover.ts');
  afterTurnHandover(busy);
  assert.equal(store.getTask(busy)!.owner, 'bob');
});

test('a Bot’s side chats, and those of the tasks it started, go along', async () => {
  const t = bot();
  const cwd = path.join(dir, 'home', 'td-ann', 'Source');
  const child = store.createTask({ prompt: 'child', cwd, model: 'opus', owner: 'ann', createdBy: { kind: 'agent', taskId: t.id } });
  const sides = [t, child].map((m) => store.createTask({ prompt: 'side', cwd, model: 'opus', owner: 'ann', sideOf: m.id, createdBy: { kind: 'person', person: 'ann' } }));
  assert.equal((await offer(ctx('ann'), t.id, 'bob')).status, 200);
  const r = await take(ctx('bob'), t.id);
  assert.equal((r.body as { tasks: number }).tasks, 1, 'a side chat is no task of its own');
  for (const s of sides) assert.equal(store.getTask(s.id)!.owner, 'bob');
});

test('the owner can revoke a regular-task handover offer', async () => {
  const t = store.createTask({ prompt: 'shared work', cwd: dir, model: 'opus', owner: 'ann' });
  assert.equal((await offerTask(ctx('ann'), t.id, 'bob')).status, 200);
  assert.equal(openCards(t.id).length, 1);
  assert.equal((await offerTask(ctx('ann'), t.id, 'ann')).status, 200);
  assert.equal(store.getTask(t.id)!.ownerOffer, null);
  assert.equal(openCards(t.id).length, 0);
  assert.equal(cards(t.id)[0].closed, 'The offer ended.');
});

test('the recipient can decline a regular-task handover', async () => {
  const t = store.createTask({ prompt: 'shared work', cwd: dir, model: 'opus', owner: 'ann' });
  assert.equal((await offerTask(ctx('ann'), t.id, 'bob')).status, 200);
  const card = openCards(t.id)[0];
  assert.equal((await pick(ctx('bob'), t.id, card.id, 'takeover-no')).status, 200);
  assert.equal(store.getTask(t.id)!.owner, 'ann');
  assert.equal(store.getTask(t.id)!.ownerOffer, null);
  assert.equal(openCards(t.id).length, 0);
});

test('a regular-task handover accepted during a turn waits until that turn ends', async () => {
  const t = store.createTask({ prompt: 'shared work', cwd: dir, model: 'opus', owner: 'ann' });
  store.updateTask(t.id, { busy: true });
  assert.equal((await offerTask(ctx('ann'), t.id, 'bob')).status, 200);
  const r = await pick(ctx('bob'), t.id, openCards(t.id)[0].id, 'takeover-yes');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(store.getTask(t.id)!.owner, 'ann');
  assert.equal(store.getTask(t.id)!.ownerOffer?.taken, true);
  assert.equal(store.getTask(t.id)!.ownerOffer?.bot, undefined);
  assert.equal((await offerTask(ctx('ann'), t.id, 'ann')).status, 409, 'the owner cannot revoke an accepted handover');
  const { afterTurnHandover } = await import('./handover.ts');
  afterTurnHandover(t.id);
  assert.equal(store.getTask(t.id)!.owner, 'ann', 'it stays with the old owner while busy');
  store.updateTask(t.id, { busy: false });
  afterTurnHandover(t.id);
  assert.equal(store.getTask(t.id)!.owner, 'bob');
  assert.equal(store.getTask(t.id)!.ownerOffer, null);
});

test('takeover card: opens with the offer, Take it over on it moves the Bot, the card closes', async () => {
  const t = bot();
  assert.equal((await offer(ctx('ann'), t.id, 'bob')).status, 200);
  const open = openCards(t.id);
  assert.equal(open.length, 1);
  assert.deepEqual(open[0].proposal, { kind: 'takeover', to: 'bob', from: 'ann' });
  assert.deepEqual(open[0].options.map((o) => o.reply), ['takeover-yes', 'takeover-no']);
  assert.equal(store.getTask(t.id)!.asking ?? false, false, 'not in anyone’s Needs you: only bob sees it');
  assert.equal((await offer(ctx('ann'), t.id, 'bob')).status, 200);
  assert.equal(openCards(t.id).length, 1, 'the same offer again: still one card');
  assert.equal((await pick(agentOf('ann', 'anns-task'), t.id, open[0].id, 'takeover-yes')).status, 403, 'an agent of the owner');
  assert.equal((await pick(ctx('ann'), t.id, open[0].id, 'takeover-yes')).status, 403, 'the owner');
  assert.equal(store.getTask(t.id)!.owner, 'ann');
  const r = await pick(ctx('bob'), t.id, open[0].id, 'takeover-yes');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(store.getTask(t.id)!.owner, 'bob');
  assert.equal(openCards(t.id).length, 0);
  assert.equal(cards(t.id)[0].answered, true);
  assert.equal(cards(t.id)[0].closed, undefined, 'answered by its button, not "no longer needed"');
});

test('takeover card: No says no; taking the offer back, leaving the team or ending the Bot closes it', async () => {
  const t = bot();
  assert.equal((await offer(ctx('ann'), t.id, 'bob')).status, 200);
  assert.equal((await pick(ctx('bob'), t.id, openCards(t.id)[0].id, 'takeover-no')).status, 200);
  assert.equal(store.getTask(t.id)!.ownerOffer, null);
  assert.equal(store.getTask(t.id)!.owner, 'ann');
  assert.equal(openCards(t.id).length, 0);

  assert.equal((await offer(ctx('ann'), t.id, 'bob')).status, 200);
  assert.equal(openCards(t.id).length, 1);
  assert.equal((await offer(ctx('ann'), t.id, 'ann')).status, 200, 'taken back');
  assert.equal(openCards(t.id).length, 0);

  assert.equal((await offer(ctx('ann'), t.id, 'bob')).status, 200);
  assert.equal((await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/bot`, { team: [], manager: null })).status, 200, 'bob leaves the team');
  assert.equal(store.getTask(t.id)!.ownerOffer ?? null, null);
  assert.equal(openCards(t.id).length, 0);

  assert.equal((await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/bot`, { team: ['bob'] })).status, 200);
  assert.equal((await offer(ctx('ann'), t.id, 'bob')).status, 200);
  assert.equal((await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/bot`, { off: true })).status, 200, 'End Bot');
  assert.equal(openCards(t.id).length, 0);
});

test('the recipient’s own agent may take an offer for them; the moved task runs nothing of the old owner’s', async () => {
  const t = store.createTask({ prompt: 'check the release', cwd: path.join(dir, 'home', 'td-ann', 'Source'), model: 'opus', owner: 'ann' });
  store.updateTask(t.id, { status: 'archived', remindAt: Date.now() + 60_000, remindThen: { reply: 'Ann wants the release checked' } });
  assert.equal((await offerTask(agentOf('bob', 'bobs-task'), t.id, 'bob')).status, 403, 'an agent still never offers');
  assert.equal((await offerTask(ctx('ann'), t.id, 'bob')).status, 200);
  assert.equal((await take(agentOf('ann', 'anns-task'), t.id)).status, 403, 'not the old owner’s agent');
  const bobs = store.createTask({ prompt: 'take it', cwd: dir, model: 'opus', owner: 'bob' });
  store.addEvent(bobs.id, { kind: 'user', text: 'Ann asks you to take it', by: 'person', person: 'ann', mode: 'continue' });
  assert.equal((await take(agentOf('bob', bobs.id), t.id)).status, 403, 'a turn a teammate’s message started');
  store.addEvent(bobs.id, { kind: 'user', text: 'reminder', by: 'system', mode: 'continue' });
  assert.equal((await take(agentOf('bob', bobs.id), t.id)).status, 403, 'a turn Taskdesk started');
  store.addEvent(bobs.id, { kind: 'user', text: 'Continue where you stopped.', by: 'system', mode: 'continue', resume: true });
  assert.equal((await take(agentOf('bob', bobs.id), t.id)).status, 403, 'a resume note does not hide the reminder that started the turn');
  store.addEvent(bobs.id, { kind: 'user', text: 'take Ann’s task', by: 'person', person: 'bob', mode: 'continue' });
  // A provider switch after a usage limit only resumes bob's turn: his message still started it.
  store.addEvent(bobs.id, { kind: 'user', text: 'Claude ran out of quota. Taskdesk moved this chat to Codex. Continue where you stopped.', by: 'system', mode: 'continue', resume: true });
  const r = await take(agentOf('bob', bobs.id), t.id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const now = store.getTask(t.id)!;
  assert.equal(now.owner, 'bob');
  assert.equal(now.remindThen ?? null, null, 'the old owner’s follow-up never runs as bob');
  assert.equal(now.status, 'input', 'an archived task comes back to Needs you');
  assert.equal(now.remindAt, null);
});

test('the recipient may bring an offered task back from Archive and Reminders; others may not', async () => {
  const t = store.createTask({ prompt: 'later', cwd: dir, model: 'opus', owner: 'ann' });
  store.updateTask(t.id, { status: 'archived' });
  assert.equal((await callApi(ctx('bob'), 'POST', `/api/tasks/${t.id}/unarchive`, {})).status, 403, 'not offered yet');
  assert.equal((await offerTask(ctx('ann'), t.id, 'bob')).status, 200);
  assert.equal((await callApi(ctx('cid'), 'POST', `/api/tasks/${t.id}/unarchive`, {})).status, 403, 'not offered to cid');
  assert.equal((await callApi(ctx('bob'), 'POST', `/api/tasks/${t.id}/unarchive`, {})).status, 200);
  assert.equal(store.getTask(t.id)!.status, 'input');
  store.updateTask(t.id, { remindAt: Date.now() + 60_000 });
  assert.equal((await callApi(ctx('bob'), 'POST', `/api/tasks/${t.id}/unremind`, {})).status, 200);
  assert.equal(store.getTask(t.id)!.remindAt ?? null, null);
  assert.equal((await callApi(ctx('bob'), 'POST', `/api/tasks/${t.id}/archive`, {})).status, 403, 'archiving stays the owner’s');
});

test('a task taken over while it works takes no new messages until it moves', async () => {
  const t = store.createTask({ prompt: 'busy work', cwd: dir, model: 'opus', owner: 'ann' });
  store.updateTask(t.id, { busy: true });
  assert.equal((await offerTask(ctx('ann'), t.id, 'bob')).status, 200);
  assert.equal((await take(ctx('bob'), t.id)).status, 200);
  assert.equal(store.getTask(t.id)!.ownerOffer?.taken, true);
  const sent = await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/reply`, { text: 'one more thing', mode: 'continue' });
  assert.equal(sent.status, 409, JSON.stringify(sent.body));
  assert.equal((await callApi(ctx('bob'), 'POST', `/api/tasks/${t.id}/reply`, { text: 'hi', mode: 'continue' })).status, 409);
  assert.equal((await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/next`, { step: 0 })).status, 409, 'a next step too');
  assert.equal((await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/resume`, {})).status, 409, 'a resume too');
});

test('after a handover the task’s connector token from before is refused; the new owner’s turn gets a new one', async () => {
  const { mcpTokenFor, mcpAllowed } = await import('./authz.ts');
  const t = store.createTask({ prompt: 'x', cwd: path.join(dir, 'home', 'td-ann', 'Source'), model: 'opus', owner: 'ann' });
  const before = mcpTokenFor(t.id);
  assert.equal(mcpAllowed(t.id, before), true);
  store.updateTask(t.id, { relay: { token: before } as never });
  assert.equal((await offerTask(ctx('ann'), t.id, 'bob')).status, 200);
  assert.equal((await pick(ctx('bob'), t.id, openCards(t.id)[0].id, 'takeover-yes')).status, 200);
  assert.equal(store.getTask(t.id)!.owner, 'bob');
  assert.equal(mcpAllowed(t.id, before), false, 'the old owner’s sessions had this token: it no longer opens /mcp');
  assert.equal(store.getTask(t.id)!.relay ?? null, null, 'no relay snapshot can bring the old token back');
  const after = mcpTokenFor(t.id);
  assert.notEqual(after, before);
  assert.equal(mcpAllowed(t.id, after), true);
});

test('a reminder’s follow-up ends with a handover; a follow-up names who set it', async () => {
  const { fireReminders } = await import('./runner.ts');
  const t = store.createTask({ prompt: 'x', cwd: path.join(dir, 'home', 'td-ann', 'Source'), model: 'opus', owner: 'ann' });
  const until = Date.now() + 3_600_000;
  assert.equal((await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/remind`, { until, reply: 'Run the cleanup script' })).status, 200);
  assert.deepEqual(store.getTask(t.id)!.remindThen, { reply: 'Run the cleanup script', by: 'ann' });
  assert.equal((await offerTask(ctx('ann'), t.id, 'bob')).status, 200);
  assert.equal((await pick(ctx('bob'), t.id, openCards(t.id)[0].id, 'takeover-yes')).status, 200);
  const moved = store.getTask(t.id)!;
  assert.equal(moved.owner, 'bob');
  assert.equal(moved.remindThen ?? null, null, 'the old owner’s follow-up does not run as the new owner');
  assert.equal(moved.remindAt, until, 'the reminder itself stays');
  const sent: unknown[][] = [];
  fireReminders(until, (async (...a: unknown[]) => void sent.push(a)) as never);
  assert.equal(sent.length, 0, 'no turn starts: the task only comes back');
  assert.equal(store.getTask(t.id)!.remindAt ?? null, null);

  // A follow-up someone other than the owner set (a teammate in a Bot's thread): named by who set it.
  const u = store.createTask({ prompt: 'x', cwd: path.join(dir, 'home', 'td-ann', 'Source'), model: 'opus', owner: 'ann' });
  store.updateTask(u.id, { remindAt: until, remindThen: { reply: 'Check again', by: 'bob' } });
  fireReminders(until, (async (...a: unknown[]) => void sent.push(a)) as never);
  assert.equal(sent.length, 1);
  assert.match(String(sent[0][1]), /^\[The reminder Bob set on this chat is due\.\]\nCheck again/);
});

test('a task waiting for the old owner’s computer stops for the new owner (#3722)', async () => {
  const t = store.createTask({ prompt: 'Draft a release', cwd: dir, model: 'opus', owner: 'ann' });
  store.updateTask(t.id, { status: 'working', macWait: Date.now(), busy: false });
  assert.equal((await offerTask(ctx('ann'), t.id, 'bob')).status, 200);
  assert.equal((await take(ctx('bob'), t.id)).status, 200);
  const moved = store.getTask(t.id)!;
  assert.deepEqual([moved.owner, moved.macWait, moved.status, moved.pending], ['bob', null, 'input', 'stopped']);
});
