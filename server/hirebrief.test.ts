import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATES } from '../web/bottemplates.ts';
import { builderPrompt } from '../web/botdir.ts';
import { hireBrief } from './hirebrief.ts';

test('every template starts a Bot with the same brief as on the web', () => {
  const id = 'a0123bc4';
  assert.equal(new Set(TEMPLATES.map(t => t.id)).size, TEMPLATES.length);
  for (const t of TEMPLATES) {
    const chosen = { company: 'Company', unit: 'Engineering / QA' };
    const body = { id, want: t.job, template: t.id, companies: ['Other'], units: ['Team'], ...chosen };
    assert.deepEqual(hireBrief(body), { prompt: builderPrompt(id, t.job, ['Other'], t, ['Team'], false, chosen) });
  }
  assert.deepEqual(hireBrief({ id, want: 'Check the release' }), { prompt: builderPrompt(id, 'Check the release', []) });
  for (const data of [{ id }, { id: 'a/b', want: 'Check' }, { id, want: '  ' }, { id, want: 'Check', template: 'unknown' }])
    assert.ok('error' in hireBrief(data));
});
