import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChatEvent, KitConnector, Task } from './api.ts';
import { answeredBy, authorOf, canDo, connectorState, filterTasks, isMine, nextWho, moveInOrder, onlyText, personColor, setMe, sortByRank, teammateNote } from './team.ts';

const people = [
  { id: 'ana', name: 'Ana', admin: true, color: '#3b82f6' },
  { id: 'ben', name: 'Ben', admin: false },
];
const asAna = () => setMe({ person: 'ana', name: 'Ana', admin: true, multiplayer: true, people });
const asBen = () => setMe({ person: 'ben', name: 'Ben', admin: false, multiplayer: true, people });
const single = () => setMe({ person: null, multiplayer: false });

const task = (id: string, owner?: string) => ({ id, owner, title: `Task ${id}` }) as Task;
const ev = (e: Partial<ChatEvent> & { kind: ChatEvent['kind'] }, id: string): ChatEvent => ({ id, at: 0, ...e }) as ChatEvent;

test('single-user: everything is mine and allowed, the filter shows all', () => {
  single();
  const list = [task('a', 'ana'), task('b', 'ben'), task('c')];
  assert.equal(isMine(task('a', 'ben')), true);
  assert.equal(canDo(task('a', 'ben'), 'archive'), true);
  assert.deepEqual(filterTasks(list, 'mine'), list);
  // Nothing to tell: no teammates.
  assert.equal(teammateNote(ev({ kind: 'user', by: 'person', person: 'ben', text: 'hi', mode: 'continue' }, '1'), task('a', 'ana')), null);
});

test('multiplayer: owner-only actions on a teammate’s task are refused with who may do them', () => {
  asBen();
  assert.equal(canDo(task('a', 'ben'), 'archive'), true);
  assert.equal(canDo(task('a', 'ana'), 'terminal'), false);
  assert.equal(onlyText(task('a', 'ana'), 'archive'), 'Only Ana can archive this chat.');
  // A task without an owner (from before multiplayer) is the admin's.
  assert.equal(isMine(task('old')), false);
  assert.equal(onlyText(task('old'), 'rename'), 'Only the admin can rename this chat.');
  asAna();
  assert.equal(isMine(task('old')), true);
});

test('multiplayer: a Bot’s manager and team can archive/unarchive (Back to Bots), not other owner-only actions', () => {
  asBen();
  const teamBot = { ...task('b1', 'ana'), bot: { team: ['ben'] } };
  const managedBot = { ...task('b2', 'ana'), bot: { manager: 'ben' } };
  const otherBot = { ...task('b3', 'ana'), bot: { team: [] } };
  const channelBot = { ...task('b4', 'ana'), channel: 'whatsapp' as const, bot: { team: ['ben'], manager: 'ben' } };
  assert.equal(canDo(teamBot, 'archive'), true);
  assert.equal(canDo(teamBot, 'unarchive'), true);
  assert.equal(canDo(teamBot, 'schedule'), false);
  assert.equal(canDo(teamBot, 'delete'), false);
  assert.equal(canDo(managedBot, 'archive'), true);
  assert.equal(canDo(managedBot, 'unarchive'), true);
  assert.equal(canDo(otherBot, 'archive'), false);
  assert.equal(canDo(channelBot, 'archive'), false);
});

test('the Mine filter keeps my tasks; Everyone keeps all', () => {
  asBen();
  const list = [task('a', 'ana'), task('b', 'ben'), task('c', 'ben')];
  assert.deepEqual(filterTasks(list, 'mine').map((t) => t.id), ['b', 'c']);
  assert.deepEqual(filterTasks(list, 'all').map((t) => t.id), ['a', 'b', 'c']);
  // A task a Bot of Ana started, managed by Ben: Ben follows it, but it is not in his Mine (only in Everyone).
  const followed = { ...task('d', 'ana'), followers: ['ben'] } as Task;
  assert.deepEqual(filterTasks([...list, followed], 'mine').map((t) => t.id), ['b', 'c']);
  assert.deepEqual(filterTasks([...list, followed], 'all').map((t) => t.id), ['a', 'b', 'c', 'd']);
  const asks = { ...followed, status: 'input', busy: false, pending: 'ask', asking: true } as unknown as Task;
  assert.deepEqual(filterTasks([...list, asks], 'mine').map((t) => t.id), ['b', 'c'], 'also when it asks: a teammate\'s task stays out of Mine');
  assert.equal(isMine(followed), false, 'following gives no owner rights');
});

test('Mine keeps only what I own or a Bot that asks me; Everyone keeps all', () => {
  asBen();
  const bot = (id: string, owner: string, team: string[]) => ({ ...task(id, owner), status: 'working', bot: { name: id, team } }) as unknown as Task;
  const list = [{ ...task('a', 'ana'), status: 'working' } as Task, { ...task('b', 'ben'), status: 'working' } as Task, bot('x', 'ana', ['ben']), bot('y', 'ana', []), bot('z', 'ben', [])];
  assert.deepEqual(filterTasks(list, 'mine').map((t) => t.id), ['b', 'z']);
  assert.deepEqual(filterTasks(list, 'all').map((t) => t.id), ['a', 'b', 'x', 'y', 'z']);
  assert.equal(nextWho('mine'), 'all');
  assert.equal(nextWho('all'), 'mine');
});

test('Mine also keeps a teammate’s task offered to me, until I take it', () => {
  asBen();
  const offered = { ...task('o', 'ana'), status: 'input', ownerOffer: { to: 'ben', from: 'ana', at: 1 } } as unknown as Task;
  const toAna = { ...task('p', 'ana'), status: 'input', ownerOffer: { to: 'ana', from: 'ana', at: 1 } } as unknown as Task;
  const taken = { ...task('q', 'ana'), status: 'working', ownerOffer: { to: 'ben', from: 'ana', at: 1, taken: true } } as unknown as Task;
  const offeredBot = { ...task('r', 'ana'), status: 'working', bot: { name: 'r', team: ['ben'] }, ownerOffer: { to: 'ben', from: 'ana', at: 1 } } as unknown as Task;
  const list = [task('b', 'ben'), offered, toAna, taken, offeredBot];
  assert.deepEqual(filterTasks(list, 'mine').map((t) => t.id), ['b', 'o', 'r']);
  asAna();
  assert.deepEqual(filterTasks(list, 'mine').map((t) => t.id), ['o', 'p', 'q', 'r'], 'the owner still sees it in Mine');
});

test('answered by: the first person message after the answered card', () => {
  asAna();
  const evs = [
    ev({ kind: 'ask', question: 'Which?', options: [], links: [], commands: [], answered: true }, 'q1'),
    ev({ kind: 'assistant', text: 'thinking' }, 'x'),
    ev({ kind: 'user', by: 'orchestrator', text: 'go', mode: 'continue' }, 'o'),
    ev({ kind: 'user', by: 'person', person: 'ben', text: 'B', mode: 'continue' }, 'u1'),
    ev({ kind: 'ask', question: 'Open?', options: [], links: [], commands: [] }, 'q2'),
    ev({ kind: 'ask', question: 'Old', options: [], links: [], commands: [], answered: true }, 'q3'),
    ev({ kind: 'user', by: 'person', text: 'no person', mode: 'continue' }, 'u2'),
  ];
  assert.equal(answeredBy(evs, 'q1', task('t', 'ana')), 'ben');
  assert.equal(answeredBy(evs, 'q2', task('t', 'ana')), undefined);
  // A message without `person` (single-user) counts as the owner's.
  assert.equal(answeredBy(evs, 'q3', task('t', 'ana')), 'ana');
});

test('a teammate’s reply on my task is announced; my own and replies on other tasks are not', () => {
  asAna();
  const msg = (person?: string, by: 'person' | 'system' = 'person') => ev({ kind: 'user', by, person, text: 'x', mode: 'continue' }, 'm');
  assert.equal(teammateNote(msg('ben'), task('a', 'ana')), 'Ben replied on “Task a”');
  assert.equal(teammateNote(msg('ben'), task('a', 'ana'), true), 'Ben answered “Task a”');
  assert.equal(teammateNote(msg('ana'), task('a', 'ana')), null);
  assert.equal(teammateNote(msg('ana'), task('b', 'ben')), null);
  assert.equal(teammateNote(msg('ben', 'system'), task('a', 'ana')), null);
  assert.equal(teammateNote(ev({ kind: 'assistant', text: 'x' }, 'z'), task('a', 'ana')), null);
  assert.equal(teammateNote(msg('ben'), undefined), null);
});

test('person colours: people.json first, else a stable one from the palette', () => {
  asAna();
  assert.equal(personColor('ana'), '#3b82f6');
  assert.equal(personColor('ben'), personColor('ben'));
  assert.match(personColor('ben'), /^#[0-9a-f]{6}$/);
});

test('connector state in words', () => {
  const now = Date.parse('2026-11-19T12:00:00Z');
  const c = (x: Partial<KitConnector>): KitConnector => ({ name: 'n', kind: 'key', state: 'registered', waitsFor: [], ...x });
  assert.deepEqual(connectorState(c({}), [], now), { ok: true, text: 'Ready' });
  assert.deepEqual(connectorState(c({ state: 'waiting', waitsFor: ['A_KEY', 'B_KEY'] }), ['A_KEY'], now), { ok: false, text: 'Waits for B_KEY' });
  assert.deepEqual(connectorState(c({ state: 'not registered' }), [], now), { ok: false, text: 'Not set up' });
  assert.deepEqual(connectorState(c({ state: 'not registered', off: true }), [], now), { ok: true, text: 'Never for agents' });
  assert.deepEqual(connectorState(c({ state: 'not registered', protected: true }), [], now), { ok: true, text: 'Asks you · sign-in on your phone' });
  assert.deepEqual(connectorState(c({ state: 'not registered', asks: true }), [], now), { ok: true, text: 'Asks you · on your phone' });
  assert.deepEqual(connectorState(c({ kind: 'login' }), [], now), { ok: false, text: 'Not signed in' });
  assert.deepEqual(connectorState(c({ kind: 'login', signedIn: true, expiresAt: '2026-11-22T12:00:00Z' }), [], now), { ok: true, text: 'Signed in · renews in 3 days' });
  assert.deepEqual(connectorState(c({ kind: 'login', signedIn: true, expiresAt: '2026-11-19T15:00:00Z', renews: false }), [], now), { ok: true, text: 'Signed in · ends in 3h' });
  assert.deepEqual(connectorState(c({ kind: 'login', signedIn: true, expiresAt: '2026-11-18T12:00:00Z' }), [], now), { ok: false, text: 'Sign-in expired' });
});

test('my account order: move up and down, sort by rank', () => {
  assert.deepEqual(moveInOrder(['a', 'b', 'c'], 'b', -1), ['b', 'a', 'c']);
  assert.deepEqual(moveInOrder(['a', 'b', 'c'], 'c', 1), ['a', 'b', 'c']);
  assert.deepEqual(moveInOrder(['a', 'b'], 'x', 1), ['a', 'b']);
  const list = [
    { id: 'a', rank: null },
    { id: 'b', rank: 1 },
    { id: 'c', rank: 0 },
    { id: 'd', rank: null },
  ];
  assert.deepEqual(sortByRank(list).map((x) => x.id), ['c', 'b', 'a', 'd']);
});

test("a teammate's message that is not on the service yet (or still queued) names its writer, never the owner", async () => {
  const { localMessage } = await import('./optimistic.ts');
  asBen();
  const task = { owner: 'ana' };
  // The row the web shows at once carries me as its author.
  const local = localMessage('local-1', 'hi', 'continue', undefined, 'ben');
  assert.equal(local.person, 'ben');
  assert.equal(authorOf(local, task), 'ben');
  // A local row without `person` is still mine, not the owner's.
  const { person: _, ...bare } = local;
  assert.equal(authorOf(bare as typeof local, task), 'ben');
  // The service's queued copy names its writer.
  const queued = { id: 'e1', at: 1, kind: 'user', text: 'hi', by: 'person', mode: 'continue', person: 'ben', queued: true } as Extract<ChatEvent, { kind: 'user' }>;
  assert.equal(authorOf(queued, task), 'ben');
  // Events from before multiplayer (no person): the owner's, as before.
  assert.equal(authorOf({ ...queued, person: undefined, queued: false }, task), 'ana');
  single();
  assert.equal(localMessage('local-2', 'hi', 'continue', undefined, null).person, undefined);
});

test('main and side chats check permissions without flashing a warning during render (React #301)', () => {
  const app = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8');
  const controls = app.match(/on(?:OpenChanges|MoveTask)=\{[^?\n]+\?/g) ?? [];
  assert.ok(controls.length >= 4);
  for (const control of controls) {
    assert.doesNotMatch(control, /\bdenied\(/);
    assert.match(control, control.startsWith('onMoveTask') ? /canDo\(\w+, "place"\)/ : /canDo\(\w+, "terminal"\)/);
  }
});
