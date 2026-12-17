import { test } from 'node:test';
import assert from 'node:assert/strict';
import { briefTitlePrompt, cleanTitle, mayRetitle, parseBriefTitle, promptTitle } from './firsttitle.ts';

test('promptTitle: first line, cut at 80, New task when empty', () => {
  assert.equal(promptTitle('  fix the login\nmore text'), 'fix the login');
  assert.equal(promptTitle('x'.repeat(100)), `${'x'.repeat(77)}…`);
  assert.equal(promptTitle('   \n  '), 'New chat');
});

test('promptTitle: the cut at 80 never splits an emoji (a lone surrogate failed the phones\' task list)', () => {
  assert.equal(promptTitle(`${'a'.repeat(76)}😀 and more`), `${'a'.repeat(76)}…`);
  assert.equal(promptTitle(`${'a'.repeat(75)}😀${'b'.repeat(10)}`), `${'a'.repeat(75)}😀…`);
});

test('promptTitle: strips [image #n] chips and attached-files blocks', () => {
  assert.equal(promptTitle('[image #1] [image #2] Zwei Bugs in Taskdesk'), 'Zwei Bugs in Taskdesk');
  assert.equal(promptTitle('[image #1] [image #2]Please make medium default'), 'Please make medium default');
  assert.equal(promptTitle('[image #1]\n\nFix the title bug\n\nAttached files (open them with the Read tool):\n- /tmp/a.png (image #1)'), 'Fix the title bug');
  assert.equal(promptTitle('Check [image\u00A0#1] for details'), 'Check for details');
  assert.equal(promptTitle('[image #1]\n\nAttached files (open them with the Read tool):\n- /tmp/a.png (image #1)'), 'New chat');
  assert.equal(promptTitle('Attached files (open them with the Read tool):\n- /tmp/a.pdf'), 'New chat');
});

test('parseBriefTitle: reads both lines and cleans the title', () => {
  const r = parseBriefTitle('Title: "Fix login redirect on mobile."\nSummary: Fix the redirect after login on phones.');
  assert.deepEqual(r, { title: 'Fix login redirect on mobile', brief: 'Fix the redirect after login on phones.' });
});

test('parseBriefTitle: markdown bold labels, colon outside bold, lists, German', () => {
  const r = parseBriefTitle('**Title:** Plan trip to Lisbon\n**Summary:** Plan a weekend trip to Lisbon.');
  assert.equal(r.title, 'Plan trip to Lisbon');
  assert.equal(r.brief, 'Plan a weekend trip to Lisbon.');

  const r2 = parseBriefTitle('**Title**: Fix provider modal\n**Summary**: Fix both provider wizard bugs.');
  assert.equal(r2.title, 'Fix provider modal');
  assert.equal(r2.brief, 'Fix both provider wizard bugs.');

  const r3 = parseBriefTitle('- Titel: [image #1] Titel-Bugs beheben\n- Zusammenfassung: Behebt beide Titel-Bugs.');
  assert.equal(r3.title, 'Titel-Bugs beheben');
  assert.equal(r3.brief, 'Behebt beide Titel-Bugs.');
});

test('parseBriefTitle: a bare sentence is a summary only', () => {
  assert.deepEqual(parseBriefTitle('Fix the login.'), { title: '', brief: 'Fix the login.' });
  assert.deepEqual(parseBriefTitle(''), { title: '', brief: '' });
});

test('cleanTitle: refuses empty and too long titles', () => {
  assert.equal(cleanTitle('Title:   '), '');
  assert.equal(cleanTitle('a'.repeat(61)), '');
  assert.equal(cleanTitle('Title: `Explain  task naming`'), 'Explain task naming');
});

test('cleanTitle: keeps _, # and * that belong to the text, Markdown marks still go', () => {
  for (const t of ['Fix user_id lookup', 'Review PR #123', 'Lint *.ts and *.js files']) assert.equal(cleanTitle(`Title: ${t}`), t);
  for (const t of ['**Fix login**', '## Fix login', 'Fix `login`']) assert.equal(cleanTitle(t), 'Fix login', t);
});

test('mayRetitle: only while the title is the automatic one', () => {
  assert.equal(mayRetitle({ title: 'fix the login', prompt: 'fix the login\nplease' }), true);
  assert.equal(mayRetitle({ title: 'Login fix', prompt: 'fix the login\nplease' }), false);
  assert.equal(mayRetitle({ title: 'New chat', prompt: '' }), true);
});

test('briefTitlePrompt names the owner and caps the text', () => {
  const p = briefTitlePrompt('Alice', 'y'.repeat(7000));
  assert.match(p, /Request as Alice wrote it/);
  assert.ok(!p.includes('y'.repeat(6001)));
  assert.match(p, /Title:/);
  assert.match(p, /Summary:/);
});

test('briefTitlePrompt: the task language by default, a fixed one when given', () => {
  assert.match(briefTitlePrompt('Alice', 'Hallo'), /language the request is written in/);
  const en = briefTitlePrompt('Alice', 'Hallo', 'English');
  assert.match(en, /Write it in English\./);
  assert.ok(!/language the request is written in/.test(en));
  assert.ok(!/English sentence/.test(briefTitlePrompt('Alice', 'Hallo')));
});

test('briefTitlePrompt: the task cut at 6000 never ends in half an emoji (strict model APIs refuse a lone surrogate)', () => {
  const p = briefTitlePrompt('Alex', `${'a'.repeat(5999)}😀 and more`);
  assert.ok(p.includes(`${'a'.repeat(5999)}\n`), 'the emoji is left out whole');
  assert.doesNotMatch(p, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
});
