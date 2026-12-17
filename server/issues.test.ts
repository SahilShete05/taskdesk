// Issues (server/issues.ts, web/issues.ts, server/issueimport.ts): the old to-do files moved in, shared and private
// groups between two people, keys, the board's lanes, an issue per task that follows its task, and the Linear import.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-issues-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
const person = (id: string, name: string) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false, git: { name, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann'), person('bob', 'Bob')] }));
// Ann's to-do file from before issues: one group, an open to-do, a done one and one an agent does.
fs.mkdirSync(path.join(data, 'people', 'ann'), { recursive: true });
fs.writeFileSync(
  path.join(data, 'people', 'ann', 'todos.json'),
  JSON.stringify({
    groups: [{ id: 'g0000001', name: 'Acme', color: '#2563eb' }],
    todos: [
      { id: 'a0000001', text: 'Sign the contract', group: 'g0000001', due: '2099-01-10', at: 1, updatedAt: 1 },
      { id: 'a0000002', text: 'Old one', done: true, doneAt: 5, at: 2, updatedAt: 5 },
      { id: 'a0000003', text: 'Agent does it', agentTask: 'feedbeef', at: 3, updatedAt: 3 },
    ],
  }),
);

const rules = await import('../web/issues.ts');
const issues = await import('./issues.ts');
const todos = await import('./todos.ts');
const store = await import('./store.ts');
const { fromLinear, statusOf } = await import('./issueimport.ts');

const ann = { person: 'ann' };
const bob = { person: 'bob' };

test('the old to-do files move in once: groups stay private, done stays done, an agent keeps its to-do', () => {
  const l = issues.listIssues('ann');
  const g = l.groups.find((x) => x.name === 'Acme')!;
  assert.equal(g.id, 'g0000001', 'the group keeps its id (card to-dos name it)');
  assert.equal(g.shared, false);
  assert.equal(g.owner, 'ann');
  const sign = l.issues.find((i) => i.id === 'a0000001')!;
  assert.equal(sign.key, `${g.key}-1`);
  assert.equal(sign.status, 'todo');
  assert.equal(sign.assignee, 'ann');
  assert.equal(sign.due, '2099-01-10');
  assert.equal(l.issues.find((i) => i.id === 'a0000002')!.status, 'done');
  const ag = l.issues.find((i) => i.id === 'a0000003')!;
  assert.deepEqual([ag.status, ag.assignee, ag.agentTask], ['progress', 'ann', 'feedbeef'], 'a handed-over to-do stays in the person\'s list');
  assert.equal(issues.listIssues('bob').issues.length, 0, "Bob sees nothing of Ann's private to-dos");
  assert.ok(fs.existsSync(path.join(data, 'people', 'ann', 'todos.json')), 'the old file stays');
  // The to-do calls: Ann's to-dos are the issues she does herself.
  assert.deepEqual(todos.listTodos('ann').todos.map((t) => t.id).sort(), ['a0000001', 'a0000002', 'a0000003']);
});

test('groups: keys, shared with the team or private, a move changes the key and the old one still finds it', () => {
  const td = issues.addGroup('ann', { name: 'Taskdesk' });
  assert.equal(td.key, 'TAS');
  assert.equal(td.shared, true, 'a new group is shared with the team');
  assert.equal(issues.addGroup('bob', { name: 'taskdesk' }).id, td.id, 'Bob sees it: the same group');
  const side = issues.addGroup('ann', { name: 'Side project', shared: false });
  assert.equal(side.key, 'SP');
  assert.ok(!issues.listIssues('bob').groups.some((g) => g.id === side.id));
  assert.throws(() => issues.updateGroup('bob', side.id, { name: 'x' }), /No such group/);

  const i = issues.addIssue(ann, { title: 'Ship the board', group: 'Taskdesk', labels: ['feature', ' Feature ', ''], priority: 2 });
  assert.equal(i.key, 'TAS-1');
  assert.deepEqual(i.labels, ['feature', 'Feature']);
  assert.equal(i.assignee, 'ann', 'a new one is the maker\'s by default');
  assert.equal(i.status, 'todo');
  assert.ok(issues.findIssue('bob', 'tas-1'), 'Bob finds it by key, any case');
  const moved = issues.updateIssue(bob, 'TAS-1', { group: null });
  assert.match(moved.key, /^I-\d+$/);
  assert.equal(issues.findIssue('ann', 'TAS-1')?.id, i.id, 'the old key finds it');
  assert.equal(issues.findIssue('bob', i.id), undefined, 'without a group only its maker and the person who does it see it');
  issues.updateIssue(ann, i.id, { group: td.id, assignee: 'bob' });
  assert.equal(issues.findIssue('bob', i.id)?.assignee, 'bob');
  assert.match(issues.findIssue('bob', i.id)!.activity!.map((a) => a.text).join('|'), /gave it to Bob/);

  // A new key renames the group's issues; their old keys still work.
  issues.updateGroup('ann', td.id, { key: 'td' });
  assert.match(issues.findIssue('ann', i.id)!.key, /^TD-\d+$/);
  assert.throws(() => issues.updateGroup('ann', side.id, { key: 'TD' }), /taken/);
  assert.throws(() => issues.updateGroup('ann', side.id, { key: '1x' }), /capital letters/);
  assert.throws(() => issues.updateGroup('bob', td.id, { shared: false }), /Only the person who made/);
});

test('fields: status keeps done in step, bad values are refused, a backlog issue has nobody', () => {
  const b = issues.addIssue(ann, { title: 'Someday', assignee: null });
  assert.deepEqual([b.status, b.assignee], ['backlog', null]);
  assert.throws(() => issues.addIssue(ann, { title: '   ' }), /needs a title/);
  assert.throws(() => issues.updateIssue(ann, b.id, { status: 'doing' }), /status is one of/);
  assert.throws(() => issues.updateIssue(ann, b.id, { priority: 7 }), /priority is/);
  assert.throws(() => issues.updateIssue(ann, b.id, { assignee: 'carol' }), /No person/);
  assert.throws(() => issues.updateIssue(ann, b.id, { group: 'Nope' }), /No group/);
  const d = issues.updateIssue(ann, b.id, { status: 'done' });
  assert.equal(d.done, true);
  assert.ok(d.doneAt);
  const back = issues.updateIssue(ann, b.id, { done: false });
  assert.equal(back.status, 'todo');
  assert.equal(back.done, undefined);
  const t = issues.updateIssue(ann, b.id, { title: 'Two\nlines' });
  assert.equal(t.text, 'Two lines');
  // Remove and put back (Undo).
  issues.removeIssue('ann', b.id);
  assert.equal(issues.findIssue('ann', b.id), undefined);
  assert.equal(issues.restoreIssue('ann', t).id, b.id);
  assert.throws(() => issues.restoreIssue('ann', t), /no longer/, 'once');
  // Undo puts back only the server's own copy, only for who removed it: a made-up issue is refused.
  issues.removeIssue('ann', b.id);
  assert.throws(() => issues.restoreIssue('bob', b.id), /no longer/);
  assert.throws(() => issues.restoreIssue('ann', 'made-up'), /no longer/);
  const again = issues.restoreIssue('ann', { id: b.id, creator: 'bob', auto: true, agentTask: 'x' } as never);
  assert.deepEqual([again.creator, again.auto, again.agentTask], ['ann', undefined, undefined]);
});

test('labels: made when used, renamed and removed everywhere', () => {
  const i = issues.addIssue(ann, { title: 'Label me', labels: ['bug'] });
  assert.ok(issues.listIssues('ann').labels.some((l) => l.name === 'bug'));
  issues.setLabel('ann', { was: 'bug', name: 'Bug' });
  assert.deepEqual(issues.findIssue('ann', i.id)!.labels, ['Bug']);
  issues.removeLabel('ann', 'bug');
  assert.deepEqual(issues.findIssue('ann', i.id)!.labels, []);
});

test('Manage tags: an unused tag survives reload for its creator alone', () => {
  const name = 'Launch';
  const tag = issues.setLabel('ann', { name, color: '#123456' });
  assert.deepEqual(tag, { name, color: '#123456' });
  const seesTag = (person: string, value: string) => issues.listIssues(person).labels.find((l) => l.name === value);
  issues.resetIssuesCache();
  assert.deepEqual(seesTag('ann', name), tag);
  assert.equal(seesTag('bob', name), undefined);
  assert.ok(!issues.listIssues('ann', { task: 'none' }).labels.length);
  issues.setLabel('bob', { name });
  issues.setLabel('ann', { was: name, name: 'Release', color: '#abcdef' });
  assert.deepEqual(seesTag('ann', 'Release'), { name: 'Release', color: '#abcdef' });
  assert.equal(seesTag('ann', name), undefined);
  assert.deepEqual(seesTag('bob', name), tag);
  assert.equal(seesTag('bob', 'Release'), undefined);
  issues.removeLabel('bob', 'Release');
  assert.ok(seesTag('ann', 'Release'));
  issues.removeLabel('ann', 'Release');
  assert.equal(seesTag('ann', 'Release'), undefined);
  issues.removeLabel('bob', name);
});

test('labels: Bob cannot rename, recolour or remove a label on Ann\'s private issue', () => {
  const a = issues.addIssue(ann, { title: 'Ann alone', labels: ['secret'] });
  const b = issues.addIssue(bob, { title: 'Bob alone', labels: ['secret'] });
  const colour = issues.listIssues('ann').labels.find((l) => l.name === 'secret')!.color;
  issues.setLabel('bob', { was: 'secret', name: 'open' });
  assert.deepEqual(issues.findIssue('ann', a.id)!.labels, ['secret'], 'rename stays on his issues');
  assert.deepEqual(issues.findIssue('bob', b.id)!.labels, ['open']);
  assert.throws(() => issues.setLabel('bob', { name: 'secret', color: '#123456' }), /colour stays/);
  assert.equal(issues.listIssues('ann').labels.find((l) => l.name === 'secret')!.color, colour);
  issues.removeLabel('bob', 'secret');
  assert.deepEqual(issues.findIssue('ann', a.id)!.labels, ['secret'], 'removal too');
  issues.removeLabel('ann', 'secret');
  assert.deepEqual(issues.findIssue('ann', a.id)!.labels, []);
  assert.ok(!issues.listIssues('ann').labels.some((l) => l.name === 'secret'), 'gone once nobody uses it');
});

test('the board: lanes and what a drop changes', () => {
  assert.equal(rules.laneOf({ status: 'backlog', assignee: null }), 'backlog');
  assert.equal(rules.laneOf({ status: 'backlog', assignee: 'ann' }), 'people');
  assert.equal(rules.laneOf({ status: 'todo', assignee: null }), 'backlog');
  assert.equal(rules.laneOf({ status: 'review', assignee: 'agent' }), 'agents');
  assert.equal(rules.laneOf({ status: 'canceled', assignee: 'agent' }), 'done');
  assert.deepEqual(rules.dropInto('people', { status: 'backlog', assignee: null }, 'ann'), { status: 'todo', assignee: 'ann' });
  assert.deepEqual(rules.dropInto('people', { status: 'progress', assignee: 'bob' }, 'ann'), { status: 'progress', assignee: 'bob' }, 'someone on it keeps it');
  assert.deepEqual(rules.dropInto('people', { status: 'progress', assignee: 'agent' }, 'ann'), { status: 'progress', assignee: 'ann' });
  assert.deepEqual(rules.dropInto('backlog', { status: 'todo', assignee: 'ann' }, 'ann'), { status: 'backlog', assignee: null });
  assert.deepEqual(rules.dropInto('done', { status: 'todo', assignee: 'ann' }, 'ann'), { status: 'done' });
  const list = [
    { priority: 0, order: 0, at: 1, n: 'none' },
    { priority: 4, order: 0, at: 1, n: 'low' },
    { priority: 1, order: 5, at: 1, n: 'urgent-late' },
    { priority: 1, order: -5, at: 1, n: 'urgent-early' },
  ];
  assert.deepEqual([...list].sort(rules.byPriority).map((x) => x.n), ['urgent-early', 'urgent-late', 'low', 'none']);
  // Ordering (Linear's Display › Ordering): priority by default, every other one sorts the same lane differently.
  assert.equal(rules.cleanOrderBy(null), 'priority');
  assert.equal(rules.cleanOrderBy('nonsense'), 'priority');
  assert.equal(rules.cleanOrderBy('due'), 'due');
  assert.equal(rules.nextOrderBy('title'), 'priority');
  const lane = [
    { n: 'a', priority: 3, order: 2, at: 10, updatedAt: 50, due: '2026-12-20', text: 'banana' },
    { n: 'b', priority: 1, order: 3, at: 30, updatedAt: 20, text: 'Apple' },
    { n: 'c', priority: 0, order: 1, at: 20, updatedAt: 40, due: '2026-12-12', text: 'cherry' },
  ];
  const by = (o: Parameters<typeof rules.sorter>[0]) => [...lane].sort(rules.sorter(o)).map((x) => x.n).join('');
  assert.equal(by('priority'), 'bac');
  assert.equal(by('manual'), 'cab');
  assert.equal(by('due'), 'cab', 'no date last');
  assert.equal(by('created'), 'bca');
  assert.equal(by('updated'), 'acb');
  assert.equal(by('title'), 'bac', 'A to Z, case does not matter');
  assert.equal(rules.groupKeyFor('Taskdesk', ['TAS']), 'TAS2');
  assert.equal(rules.groupKeyFor('Ünïcode Things', []), 'UT');
  assert.equal(rules.groupKeyFor('42', []), 'G42');
  assert.ok(rules.matches({ key: 'TD-3', text: 'Ship the board', labels: ['ui'] }, 'td-3 board'));
  assert.ok(!rules.matches({ key: 'TD-3', text: 'Ship the board', labels: ['ui'] }, 'board api'));
});

test('a task a person starts gets its issue; it follows the task: title, folder group, report_done, Archive, delete', () => {
  issues.watchTasks();
  const tdGroup = issues.listIssues('ann').groups.find((g) => g.name === 'Taskdesk')!;
  const task = store.createTask({ prompt: 'Fix the login page please', cwd: path.join(dir, 'Source', 'taskdesk'), model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  const i = issues.issueForTask('ann', task)!;
  assert.deepEqual([i.status, i.assignee, i.agentTask, i.auto, i.group], ['progress', 'agent', task.id, true, tdGroup.id]);
  assert.equal(issues.issueForTask('ann', task), null, 'one issue per task');
  assert.equal(issues.findIssue('ann', `task:${task.id}`)?.id, i.id, '/api/issues/self (tools.ts) finds the task\'s own issue');
  assert.equal(issues.findIssue('ann', 'task:nope'), undefined);
  store.updateTask(task.id, { title: 'Login page fix' });
  assert.equal(issues.findIssue('ann', i.id)!.text, 'Login page fix', 'the title follows the task');
  issues.updateIssue(ann, i.id, { title: 'My own title' });
  store.updateTask(task.id, { title: 'Something else' });
  assert.equal(issues.findIssue('ann', i.id)!.text, 'My own title', 'renamed by a person: it keeps its own title');
  issues.issuesDone(task.id);
  assert.equal(issues.findIssue('ann', i.id)!.status, 'done');

  const t2 = store.createTask({ prompt: 'Book a table', cwd: dir, model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  const i2 = issues.issueForTask('ann', t2)!;
  assert.equal(i2.group, undefined);
  store.updateTask(t2.id, { status: 'archived' });
  assert.equal(issues.findIssue('ann', i2.id)!.status, 'done', 'Archive is done');

  const t3 = store.createTask({ prompt: 'Quick question', cwd: dir, model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  const i3 = issues.issueForTask('ann', t3)!;
  store.deleteTask(t3.id);
  assert.equal(issues.findIssue('ann', i3.id), undefined, 'an issue Taskdesk made goes with its task');

  // One handed over from the list goes back, undone, when its task is deleted.
  const h = issues.addIssue(ann, { title: 'Handed over', assignee: null });
  const t4 = store.createTask({ prompt: 'x', cwd: dir, model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  issues.startedByAgent('ann', h.id, t4.id);
  // It stays on the person's list (assigned to them) while the agent does it.
  assert.deepEqual([issues.findIssue('ann', h.id)!.status, issues.findIssue('ann', h.id)!.assignee], ['progress', 'ann']);
  assert.ok(issues.listIssues('ann', { open: 'mine' }).issues.some((i) => i.id === h.id), 'open=mine lists it');
  store.deleteTask(t4.id);
  const back = issues.findIssue('ann', h.id)!;
  assert.deepEqual([back.status, back.assignee, back.agentTask], ['todo', 'ann', undefined]);

  // The WhatsApp chat, Bots and incognito tasks get none; a task that becomes a Bot loses its issue.
  const wa = store.createTask({ prompt: 'hi', cwd: dir, model: 'm', owner: 'ann', channel: 'whatsapp' } as Parameters<typeof store.createTask>[0]);
  assert.equal(issues.issueForTask('ann', wa), null);
  const t5 = store.createTask({ prompt: 'Be a bot', cwd: dir, model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  const i5 = issues.issueForTask('ann', t5)!;
  store.updateTask(t5.id, { bot: { name: 'Scout', company: 'Examplecorp' } as never });
  assert.equal(issues.findIssue('ann', i5.id), undefined);
  assert.ok(issues.listIssues('bob').groups.some((g) => g.name === 'Examplecorp'), "a Bot's company is a shared group");
});

test('done-card to-dos are issues of the task\'s person: once each, ticked both ways, a newer card keeps them, old phones see no doubles', async () => {
  issues.watchTasks();
  const task = store.createTask({ prompt: 'Plan the trip', cwd: dir, model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  const acme = issues.listIssues('ann').groups.find((g) => g.name === 'Acme')!;
  const card = store.addEvent(task.id, { kind: 'done', summary: 'Booked', links: [], todos: [{ text: 'Pay the deposit', due: '2099-03-01', group: acme.id }, { text: 'Pack' }] } as never);
  const ofTask = () => issues.listIssues('ann').issues.filter((i) => i.card?.task === task.id);
  let mine = ofTask();
  assert.equal(mine.length, 2, 'one issue per card to-do');
  const pay = mine.find((i) => i.text === 'Pay the deposit')!;
  assert.deepEqual([pay.status, pay.assignee, pay.taskId, pay.due, pay.group, pay.card], ['todo', 'ann', task.id, '2099-03-01', acme.id, { task: task.id, event: card.id, i: 0 }]);
  assert.equal(issues.listIssues('bob').issues.some((i) => i.id === pay.id), false, 'only the task\'s person sees them');
  // Idempotent: another sync (a restart, a patch) makes no second issue.
  issues.syncCardTodos(task.id);
  issues.syncCardTodos(task.id);
  assert.equal(ofTask().length, 2);

  // Ticked on the issue: the card follows.
  issues.updateIssue(ann, pay.id, { status: 'done' });
  const ev = () => store.getEvents(task.id).find((e) => e.id === card.id) as { todos: { text: string; done?: boolean; due?: string }[] };
  assert.equal(ev().todos[0].done, true);
  assert.equal(store.getTask(task.id)!.openTodos?.length, 1, 'the task\'s open to-dos (old phone apps) follow');
  // Unticked on the card (the `todo` action): the issue opens again.
  store.patchEvent(task.id, card.id, { todos: ev().todos.map((t, k) => (k === 0 ? { ...t, done: false } : t)) });
  assert.equal(issues.findIssue('ann', pay.id)!.status, 'todo');
  // Edits go both ways too.
  issues.updateIssue(ann, pay.id, { due: '2099-04-01' });
  assert.equal(ev().todos[0].due, '2099-04-01');

  // /api/todos leaves them out for the older phone apps (they read openTodos); ?cards=1 has them.
  assert.equal(todos.listTodos('ann').todos.some((t) => t.card), false);
  assert.equal(todos.listTodos('ann', { cards: true }).todos.filter((t) => t.card?.task === task.id).length, 2);

  // A newer card: the same open to-do keeps its issue; one it no longer lists is "won't do"; a new one is new.
  const pack = mine.find((i) => i.text === 'Pack')!;
  const card2 = store.addEvent(task.id, { kind: 'done', summary: 'Again', links: [], todos: [{ text: 'Pay the deposit' }, { text: 'Print the tickets' }] } as never);
  mine = issues.listIssues('ann').issues.filter((i) => i.card?.task === task.id || i.id === pack.id);
  assert.deepEqual(issues.findIssue('ann', pay.id)!.card, { task: task.id, event: card2.id, i: 0 });
  assert.equal(issues.findIssue('ann', pay.id)!.due, '2099-04-01', 'it keeps its due date');
  assert.equal(issueOnCard(task.id, 0) && (issueOnCard(task.id, 0) as { due?: string }).due, '2099-04-01', 'and gives it to the newer card');
  assert.equal(issues.findIssue('ann', pack.id)!.status, 'canceled');
  assert.equal(issues.findIssue('ann', pack.id)!.card, undefined);
  assert.ok(mine.some((i) => i.text === 'Print the tickets' && i.status === 'todo'));

  // Deleted as an issue: ticked on the card, so it does not come back.
  const print = ofTask().find((i) => i.text === 'Print the tickets')!;
  issues.removeIssue('ann', print.id);
  issues.syncCardTodos(task.id);
  assert.equal(ofTask().some((i) => i.text === 'Print the tickets'), false);
  assert.equal(issueOnCard(task.id, 1)?.done, true);

  // "Let an agent do it" from the card: the issue goes to the agent.
  assert.equal(issues.issueOfCard(task.id, 0)?.id, pay.id);

  // The agent's task reports done: the issue is done and its card to-do is ticked, so no later sync opens it again.
  issues.startedByAgent('ann', pay.id, 'agenttask1');
  issues.issuesDone('agenttask1');
  assert.equal(issueOnCard(task.id, 0)?.done, true);
  issues.syncCardTodos(task.id);
  assert.equal(issues.findIssue('ann', pay.id)!.status, 'done', 'a finished hand-over stays done');

  // The owner reopens it: the card follows.
  issues.updateIssue(ann, pay.id, { status: 'todo' });
  assert.equal(issueOnCard(task.id, 0)?.done, undefined);

  // A newer card that drops an issue someone worked on keeps it as a plain issue (not "won't do").
  store.addEvent(task.id, { kind: 'done', summary: 'Third', links: [], todos: [{ text: 'Something else' }] } as never);
  const kept = issues.findIssue('ann', pay.id)!;
  assert.notEqual(kept.status, 'canceled');
  assert.equal(kept.card, undefined);
});

test('an unreadable card history keeps the existing board items', () => {
  issues.watchTasks();
  const task = store.createTask({ prompt: 'Trip', cwd: dir, model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  const card = store.addEvent(task.id, { kind: 'done', summary: 'Trip booked', links: [], todos: [{ text: 'Pack' }, { text: 'Pay deposit' }] });
  const pack = issues.issueOfCard(task.id, 0)!;
  const pay = issues.issueOfCard(task.id, 1)!;
  issues.updateIssue(ann, pay.id, { priority: 1, notes: 'Pay on Friday' });
  const linked = () => issues.listIssues('ann').issues
    .filter((i) => i.card?.task === task.id)
    .map(({ id, status, priority, notes, card }) => ({ id, status, priority, notes, card }));
  const before = structuredClone(linked());
  assert.equal(before.length, 2);

  store.sweepEvents(0);
  assert.equal(store.eventsLoaded(task.id), false);
  const file = path.join(data, 'events', task.id + '.jsonl');
  fs.renameSync(file, file + '.saved');
  fs.mkdirSync(file); // EISDIR, as in storeevents.test.ts
  try {
    issues.syncCardTodos(task.id);
    assert.deepEqual(linked(), before, 'a failed read keeps both card links and the manual edit');
  } finally {
    fs.rmdirSync(file);
    fs.renameSync(file + '.saved', file);
  }
  issues.syncCardTodos(task.id);
  assert.deepEqual(linked(), before, 'a healthy read keeps the original issue IDs');

  store.patchEvent(task.id, card.id, { hidden: true });
  assert.equal(issues.findIssue('ann', pack.id)!.status, 'canceled');
  assert.equal(issues.findIssue('ann', pay.id)!.status, 'todo');
  assert.equal(linked().length, 0, 'rewinding the only card detaches both issues');
});

const issueOnCard = (taskId: string, i: number) => (store.getEvents(taskId).findLast((e) => e.kind === 'done') as { todos?: { done?: boolean }[] } | undefined)?.todos?.[i];

test('the Linear import: statuses, keys, labels, people by email; again only the new ones', () => {
  assert.equal(statusOf({ name: 'In Review', type: 'started' }), 'review');
  assert.equal(statusOf({ name: 'In Progress', type: 'started' }), 'progress');
  assert.equal(statusOf({ name: 'Triage', type: 'triage' }), 'backlog');
  const node = (n: number, o: Partial<Parameters<typeof fromLinear>[0]> = {}) => ({
    id: `lin-${n}`,
    identifier: `LIN-${n}`,
    title: `Issue ${n}`,
    description: 'Some text',
    priority: 2,
    dueDate: null,
    url: `https://linear.app/x/issue/LIN-${n}`,
    createdAt: '2026-11-01T10:00:00Z',
    state: { name: 'Todo', type: 'unstarted' },
    team: { key: 'LIN', name: 'Linedesk' },
    labels: { nodes: [{ name: 'M', parent: { name: 'Size' } }, { name: 'bug' }] },
    assignee: { email: 'bob@example.com', name: 'Bob' },
    ...o,
  });
  const personOf = (e: string) => (e === 'bob@example.com' ? 'bob' : null);
  const a = fromLinear(node(388), personOf);
  assert.deepEqual([a.status, a.assignee, a.labels, a.priority], ['todo', 'bob', ['Size: M', 'bug'], 2]);
  assert.equal(fromLinear(node(1, { assignee: null }), personOf).status, 'backlog', 'not started, nobody: the backlog');
  const r = issues.importIssues('ann', [a, fromLinear(node(5, { assignee: { email: 'x@else.example' } }), personOf)]);
  assert.deepEqual([r.added, r.skipped, r.groups], [2, 0, ['Linedesk']]);
  const imp = issues.findIssue('bob', 'LIN-388')!;
  assert.equal(imp.notes, 'Some text');
  assert.equal(imp.ext?.url, 'https://linear.app/x/issue/LIN-388');
  assert.equal(issues.findIssue('bob', 'LIN-5')!.assignee, null);
  assert.equal(issues.importIssues('ann', [a]).skipped, 1, 'again: skipped');
  const next = issues.addIssue(bob, { title: 'After the import', group: 'Linedesk' });
  assert.equal(next.key, 'LIN-389', 'new ones go on after the highest imported number');
});

test('the API: an agent\'s call is the agent in the activity; ?task= lists a task\'s issues', async () => {
  const { callApi } = await import('./tools.ts');
  const task = store.createTask({ prompt: 'api task', cwd: dir, model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  const i = issues.issueForTask('ann', task)!;
  const ctx = { person: 'ann', actor: { kind: 'agent' as const, taskId: task.id, person: 'ann' }, via: task.id };
  const r = await callApi(ctx, 'POST', `/api/issues/${i.key}`, { labels: ['ops'], status: 'review' });
  assert.equal(r.status, 200);
  const got = issues.findIssue('ann', i.id)!;
  assert.equal(got.status, 'review');
  assert.equal(got.activity!.at(-1)!.by, 'agent');
  const l = await callApi(ctx, 'GET', `/api/issues?task=${task.id}`);
  assert.deepEqual((l.body as { issues: { id: string }[] }).issues.map((x) => x.id), [i.id]);
  const imp = await callApi(ctx, 'POST', '/api/issues/import/linear', {});
  assert.equal(imp.status, 403, 'only the person starts the import');
});

test('the background tidy reads only what exists: a known group, at most two new labels', async () => {
  const { readTidy } = await import('./issuetidy.ts');
  const groups = [{ id: 'g1', name: 'Linedesk' }];
  assert.deepEqual(readTidy('Sure: {"title": "Buy a gift for Mom", "group": "linedesk", "labels": ["Errand", "a", "b", "c"]}', groups, ['errand']), { title: 'Buy a gift for Mom', group: 'g1', labels: ['errand', 'a', 'b'] });
  assert.deepEqual(readTidy('{"title": "x", "group": "Nope", "labels": []}', groups, []), { title: 'x' });
  assert.deepEqual(readTidy('no json', groups, []), {});
});

test('addFieldsFor: direct + in each board lane and list section lands in the right place', () => {
  assert.deepEqual(rules.addFieldsFor({ kind: 'lane', lane: 'backlog' }, 'ann'), { status: 'backlog', assignee: null });
  assert.deepEqual(rules.addFieldsFor({ kind: 'lane', lane: 'people' }, 'ann'), { status: 'todo', assignee: 'ann' });
  assert.deepEqual(rules.addFieldsFor({ kind: 'lane', lane: 'agents' }, 'ann'), { status: 'backlog', assignee: null, startAgent: true });
  assert.deepEqual(rules.addFieldsFor({ kind: 'lane', lane: 'done' }, 'ann'), { status: 'done', assignee: 'ann' });
  assert.equal(rules.laneOf(rules.addFieldsFor({ kind: 'lane', lane: 'backlog' }, 'ann')), 'backlog');
  assert.equal(rules.laneOf(rules.addFieldsFor({ kind: 'lane', lane: 'people' }, 'ann')), 'people');
  assert.equal(rules.laneOf(rules.addFieldsFor({ kind: 'lane', lane: 'done' }, 'ann')), 'done');

  assert.deepEqual(rules.addFieldsFor({ kind: 'status', status: 'backlog' }, 'ann'), { status: 'backlog', assignee: null });
  assert.deepEqual(rules.addFieldsFor({ kind: 'status', status: 'progress' }, 'ann'), { status: 'progress', assignee: 'ann' });
  assert.deepEqual(rules.addFieldsFor({ kind: 'status', status: 'review' }, 'ann'), { status: 'review', assignee: 'ann' });
  assert.deepEqual(rules.addFieldsFor({ kind: 'status', status: 'done' }, 'ann'), { status: 'done', assignee: 'ann' });

  assert.deepEqual(rules.addFieldsFor({ kind: 'who', who: 'agent' }, 'ann'), { status: 'backlog', assignee: null, startAgent: true });
  assert.deepEqual(rules.addFieldsFor({ kind: 'who', who: 'none' }, 'ann'), { status: 'backlog', assignee: null });
  assert.deepEqual(rules.addFieldsFor({ kind: 'who', who: 'bob' }, 'ann'), { status: 'todo', assignee: 'bob' });
});

test('changing only the assignee re-arms a reminder still ahead in their zone', async (t) => {
  const { saveSettings } = await import('./settings.ts');
  const { dueFires } = await import('../web/todos.ts');
  t.mock.method(Date, 'now', () => Date.parse('2026-12-12T09:00Z'));
  saveSettings({ timeZone: 'Asia/Tokyo' }, 'ann');
  saveSettings({ timeZone: 'America/Los_Angeles' }, 'bob');
  const due = '2026-12-12T10:00';
  const issue = issues.addIssue(ann, { title: 'Call', due });
  assert.deepEqual(issue.fired, ['0@' + due]);
  const moved = issues.updateIssue(ann, issue.id, { assignee: 'bob' });
  const { send } = dueFires(due, [], moved.fired ?? [], Date.parse('2026-12-12T18:00Z'), issues.issueZone(moved));
  assert.deepEqual(send.map((f) => f.before), [0]);
});

test('agentTodos: server guard and prompt rules for auto, ask (default) and off', async () => {
  const { agentAppend, todoRule } = await import('./prompts.ts');
  const offFor = (p: string) => p === 'ann';
  // New issue without assignee defaults to the person -> refused when off.
  assert.ok(issues.agentTodoRefusal('ann', undefined, { title: 'Pay bill' }, offFor));
  assert.ok(issues.agentTodoRefusal('ann', undefined, { title: 'Pay bill', assignee: 'me' }, offFor));
  // Backlog (assignee: null) or agent's own issue: allowed even when off.
  assert.equal(issues.agentTodoRefusal('ann', undefined, { title: 'Refactor', assignee: null }, offFor), null);
  assert.equal(issues.agentTodoRefusal('ann', undefined, { title: 'Chat work', assignee: 'agent' }, offFor), null);
  // Editing or deleting Ann's own to-do: refused; editing an agent issue: allowed.
  assert.ok(issues.agentTodoRefusal('ann', { assignee: 'ann' }, { status: 'done' }, offFor));
  assert.ok(issues.agentTodoRefusal('ann', { assignee: 'ann' }, undefined, offFor));
  assert.equal(issues.agentTodoRefusal('ann', { assignee: 'agent' }, { status: 'review' }, offFor), null);
  // Reassigning a backlog issue to Ann: refused; to Bob (not off): allowed.
  assert.ok(issues.agentTodoRefusal('bob', { assignee: null }, { assignee: 'ann' }, offFor));
  assert.equal(issues.agentTodoRefusal('bob', { assignee: null }, { assignee: 'bob' }, offFor), null);

  // Prompt rules for all three modes.
  assert.equal(todoRule('Ann', 'auto'), '');
  assert.match(todoRule('Ann', 'ask'), /only when Ann tells you to/);
  assert.match(todoRule('Ann', 'off'), /turned off agent edits of their to-dos/);
  const offPrompt = agentAppend('Ann', { agentTodos: 'off' });
  assert.doesNotMatch(offPrompt, /tick it yourself/);
  assert.match(offPrompt, /only for the backlog/);
  const askPrompt = agentAppend('Ann', { agentTodos: 'ask' });
  assert.match(askPrompt, /tick it yourself/);
  assert.match(askPrompt, /only when Ann tells you to/);
});
