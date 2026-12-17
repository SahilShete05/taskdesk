import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DE, DE_CORE } from './i18n/de.ts';
import { PARTS } from './i18n/de/index.ts';
import { langOf, serverText, translate } from './i18n.ts';
// @ts-ignore: plain .mjs script
import { scanWeb, keysUsed } from '../scripts/i18n-scan.mjs';

test('German keeps every placeholder of its English key', () => {
  const marks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
  for (const [en, de] of Object.entries(DE)) assert.equal(marks(de), marks(en), en);
});

test('the same key has the same German in every area', () => {
  const seen = new Map<string, [string, string]>();
  const clash: string[] = [];
  for (const [area, dict] of [['core', DE_CORE] as const, ...Object.entries(PARTS)]) {
    for (const [en, de] of Object.entries(dict)) {
      const was = seen.get(en);
      if (was && was[1] !== de) clash.push(`${en}: ${was[0]} "${was[1]}" vs ${area} "${de}"`);
      else seen.set(en, [area, de]);
    }
  }
  assert.deepEqual(clash, []);
});

test('translate: German text, English fallback, placeholders filled', () => {
  assert.equal(translate('de', 'Settings'), 'Einstellungen');
  assert.equal(translate('de', 'Not in the list'), 'Not in the list');
  assert.equal(translate('en', 'Settings'), 'Settings');
  assert.equal(translate('de', 'No chat here matches “{q}”.', { q: 'x' }), 'Kein Chat hier passt zu „x“.');
  assert.equal(translate('en', 'No chat here matches “{q}”.', { q: 'x' }), 'No chat here matches “x”.');
});

test('translate: key hints inside a text read Ctrl, Alt and Shift outside the Mac; values in vars stay as they are', () => {
  assert.equal(translate('en', 'New mail: ⌘↵ sends, Esc closes and keeps the draft'), 'New mail: Ctrl+↵ sends, Esc closes and keeps the draft');
  assert.equal(translate('en', 'Connectors · ⇧M'), 'Connectors · Shift+M');
  assert.equal(
    translate('en', 'Saved texts for your replies and new mail. Insert one with ⌘; or by typing ;name in any compose.'),
    'Saved texts for your replies and new mail. Insert one with Ctrl+; or by typing ;name in any compose.',
  );
  assert.equal(translate('en', '“{title}” needs you', { title: 'Notes ⌘K' }), '“Notes ⌘K” needs you');
});

test('serverText: key hints in server messages read Ctrl, Alt and Shift outside the Mac too', () => {
  assert.equal(
    serverText('Claude Code cannot run the model mock: Mock Loop does not have it. Download it (ollama pull mock) or pick another model: ⌘⇧M (⌘K → Model…).'),
    'Claude Code cannot run the model mock: Mock Loop does not have it. Download it (ollama pull mock) or pick another model: Ctrl+Shift+M (Ctrl+K → Model…).',
  );
  assert.equal(serverText('No place "x". Add it in ⌘K → Places first.'), 'No place "x". Add it in Ctrl+K → Places first.');
});

test('a context after ## picks the German but shows the plain English', () => {
  assert.equal(translate('en', 'Archive##verb'), 'Archive');
  assert.equal(translate('de', 'Archive##verb'), 'Archivieren');
  assert.equal(translate('de', 'Archive'), 'Archiv');
  assert.equal(translate('de', 'Unknown##ctx'), 'Unknown');
});

test('langOf: only en and de', () => {
  assert.equal(langOf('de'), 'de');
  assert.equal(langOf('fr'), 'en');
  assert.equal(langOf(undefined), 'en');
});

test('every UI text in web/ goes through t() (node scripts/i18n-scan.mjs lists the rest)', () => {
  const hits = scanWeb() as { file: string; line: number; text: string }[];
  assert.deepEqual(hits.map((h) => `${h.file}:${h.line} ${h.text}`), []);
});

test('every key passed to t() has German', () => {
  const missing = (keysUsed() as { file: string; key: string }[]).filter((k) => !(k.key in DE)).map((k) => `${k.file}: ${k.key}`);
  assert.deepEqual(missing, []);
});
