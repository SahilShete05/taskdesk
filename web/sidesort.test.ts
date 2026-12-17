import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Sidebar } from './api.ts';
import { DEFAULT_SIDEBAR, NO_FOLDER, addFolder, moveToFolder, removeFolder, sectionize, sidebarEntries, sidebarOf } from './sidesort.ts';
import { PINNED_HEAD } from './pins.ts';

const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
const groups: Record<string, string> = { a: 'Work', b: 'Personal', c: 'Work', d: 'Personal' };
const heads = (r: { t: { id: string }; head: string | null }[]) => r.map((x) => `${x.head ? `[${x.head}] ` : ''}${x.t.id}`);

test('one list by default: no headings, order kept', () => {
  assert.deepEqual(heads(sectionize(list, DEFAULT_SIDEBAR, (t) => groups[t.id], ['Personal', 'Work'])), ['a', 'b', 'c', 'd']);
});

test('groups: sections in the order of the groups, each keeps the list order', () => {
  const r = sectionize(list, { ...DEFAULT_SIDEBAR, sort: 'groups' }, (t) => groups[t.id], ['Personal', 'Work']);
  assert.deepEqual(heads(r), ['[Personal] b', 'd', '[Work] a', 'c']);
});

test('groups with only one group shown: no heading', () => {
  const r = sectionize(list, { ...DEFAULT_SIDEBAR, sort: 'groups' }, () => 'Work', ['Personal', 'Work']);
  assert.deepEqual(heads(r), ['a', 'b', 'c', 'd']);
});

test('folders: own folders first, the rest under No folder', () => {
  let s: Sidebar = { ...DEFAULT_SIDEBAR, sort: 'folders' };
  s = addFolder(addFolder(s, 'Launch'), ' Later ');
  s = moveToFolder(moveToFolder(s, 'c', 'Launch'), 'b', 'Later');
  assert.deepEqual(heads(sectionize(list, s, () => '', [])), ['[Launch] c', '[Later] b', `[${NO_FOLDER}] a`, 'd']);
  s = removeFolder(s, 'Launch');
  assert.deepEqual(s.taskProjects, { b: s.projects[0].id });
  assert.deepEqual(heads(sectionize(list, s, () => '', [])), ['[Later] b', `[${NO_FOLDER}] a`, 'c', 'd']);
});

test('folders: no duplicates, unknown folder ignored, null moves out', () => {
  let s = addFolder(addFolder(DEFAULT_SIDEBAR, 'X'), 'X');
  assert.deepEqual(s.projects.map((p) => p.name), ['X']);
  assert.equal(addFolder(s, NO_FOLDER), s);
  s = moveToFolder(s, 'a', 'Nope');
  assert.deepEqual(s.taskProjects, {});
  s = moveToFolder(moveToFolder(s, 'a', 'X'), 'a', null);
  assert.deepEqual(s.taskProjects, {});
});

test('groups: a task in no group goes last, under No group', () => {
  const r = sectionize(list, { ...DEFAULT_SIDEBAR, sort: 'groups' }, (t) => (t.id === 'a' ? '' : groups[t.id]), ['Personal', 'Work']);
  assert.deepEqual(heads(r), ['[Personal] b', 'd', '[Work] c', '[No group] a']);
});

test('saved folders migrate to ordered projects with stable memberships', () => {
  const old = { sort: 'folders', folders: ['Launch', 'Überblick'], taskFolders: { a: 'Überblick', b: 'Launch', c: 'missing' } };
  const sidebar = sidebarOf(old);
  assert.deepEqual(sidebar.projects.map((p) => p.name), old.folders);
  assert.deepEqual(sidebar.taskProjects, { a: sidebar.projects[1].id, b: sidebar.projects[0].id });
  assert.deepEqual(sidebarOf(old), sidebar);
  assert.deepEqual(sidebarOf(JSON.parse(JSON.stringify(sidebar))), sidebar);
});

test('project headings stay in order and collapsed chats are excluded from the visible rows', () => {
  const projects = [{ id: 'empty', name: 'Empty' }, { id: 'launch', name: 'Launch' }];
  const rows = [{ t: 'pinned', head: PINNED_HEAD }, { t: 'hidden', head: 'Launch' }, { t: 'ungrouped', head: NO_FOLDER }];
  assert.deepEqual(sidebarEntries(rows, projects, new Set(['launch']), true), [
    { head: PINNED_HEAD }, { task: 'pinned' },
    { head: 'Empty', projectId: 'empty' }, { head: 'Launch', projectId: 'launch' },
    { head: NO_FOLDER }, { task: 'ungrouped' },
  ]);
  assert.deepEqual(sidebarEntries(rows, projects, new Set(), false), [
    { head: PINNED_HEAD }, { task: 'pinned' },
    { head: 'Launch', projectId: 'launch' }, { task: 'hidden' },
    { head: NO_FOLDER }, { task: 'ungrouped' },
  ]);
});

test('withGroupProjects: groups become projects, a task without a project sits in its group', async () => {
  const { withGroupProjects } = await import('./sidesort.ts');
  const side = { ...DEFAULT_SIDEBAR, sort: 'folders' as const, projects: [{ id: 'p1', name: 'Work' }], taskProjects: { a: 'p1' } };
  const r = withGroupProjects(side, ['Personal', 'Work'], [{ id: 'a' }, { id: 'b' }, { id: 'c' }], (t) => (t.id === 'b' ? 'Personal' : t.id === 'a' ? 'Personal' : ''));
  assert.deepEqual(r.projects.map((p) => p.name), ['Work', 'Personal']);
  assert.equal(r.taskProjects.a, 'p1');
  assert.equal(r.projects.find((p) => p.id === r.taskProjects.b)?.name, 'Personal');
  assert.equal(r.taskProjects.c, undefined);
});

test('a saved Groups sort reads as Projects', () => {
  assert.equal(sidebarOf({ sort: 'groups' }).sort, 'folders');
});

test('projects deduplicate case-insensitively across sidebarOf, addFolder and withGroupProjects', async () => {
  const { withGroupProjects } = await import('./sidesort.ts');
  const loaded = sidebarOf({ sort: 'folders', projects: [{ id: 'p1', name: 'Work' }, { id: 'p2', name: 'work' }] });
  assert.deepEqual(loaded.projects.map((p) => p.name), ['Work']);
  const afterAdd = addFolder(addFolder(loaded, 'WORK'), 'no project');
  assert.deepEqual(afterAdd.projects.map((p) => p.name), ['Work']);
  const merged = withGroupProjects(loaded, ['work', 'Personal'], [{ id: 't1' }], () => 'WORK');
  assert.deepEqual(merged.projects.map((p) => p.name), ['Work', 'Personal']);
  assert.equal(merged.taskProjects.t1, 'p1');
});
