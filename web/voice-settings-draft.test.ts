import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveDraft } from './voice-settings-draft.ts';

test('a failed dictionary save preserves the entered term', async () => {
  let term = '  Dreamshift  ';
  await saveDraft(async () => false, () => {
    term = '';
  });
  assert.equal(term, '  Dreamshift  ');
});

test('a successful dictionary save clears the term', async () => {
  let term = 'Dreamshift';
  await saveDraft(async () => true, () => {
    term = '';
  });
  assert.equal(term, '');
});

test('a failed snippet save preserves both entered fields', async () => {
  let cue = 'my calendar';
  let text = 'https://example.com/calendar';
  await saveDraft(async () => false, () => {
    cue = '';
    text = '';
  });
  assert.deepEqual({ cue, text }, { cue: 'my calendar', text: 'https://example.com/calendar' });
});

test('a successful snippet save clears both fields', async () => {
  let cue = 'my calendar';
  let text = 'https://example.com/calendar';
  await saveDraft(async () => true, () => {
    cue = '';
    text = '';
  });
  assert.deepEqual({ cue, text }, { cue: '', text: '' });
});
