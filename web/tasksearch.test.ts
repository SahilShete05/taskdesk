import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foundInArchive, taskMatches } from './tasksearch.ts';

test('the search box finds a task by every word in any order, as the archive search does', () => {
  const t = { title: 'Fix the deploy script', cwd: '/home/ana/shop', prompt: 'The deploy script fails on main' };
  for (const q of ['deploy script', 'fix deploy', 'deploy fix', 'script main', 'shop deploy', '  FIX   Deploy ']) assert.ok(taskMatches(t, q), q);
  assert.ok(taskMatches({ title: 'İstanbul trip', cwd: '', prompt: 'book hotel' }, 'hotel istanbul'));
  assert.ok(taskMatches(t, 'shop “deploy script”'));
  assert.equal(taskMatches(t, 'shop “script deploy”'), false);
  assert.equal(taskMatches(t, 'deploy staging'), false, 'every word must be there');
});

test('an archived task shows for the search the service found it for, and only for that one', () => {
  const found = { q: 'zebra', ids: new Set(['a1']) };
  assert.equal(foundInArchive({ id: 'a1', status: 'archived' }, 'zebra ', found), true);
  assert.equal(foundInArchive({ id: 'a1', status: 'archived' }, 'payment', found), false);
  assert.equal(foundInArchive({ id: 'a1', status: 'input' }, 'zebra', found), false);
});
