import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { NOTE_ICONS, NOTE_KEYS, NOTE_PARTS, NOTE_TEMPLATES, NOTE_TONES, noteByKey, noteDef, noteItem, noteStays, noteText, type NoteItem } from './noteitem.ts';
import { translate } from '../../web/i18n.ts';
import { keyText } from '../../web/keys.ts';
import { DE } from '../../web/i18n/de.ts';

type Case = { name: string; ev: { kind: string; text: string; by?: string }; item: NoteItem; en: string; de: string };
const cases = (JSON.parse(readFileSync(new URL('./noteitem.cases.json', import.meta.url), 'utf8')) as { cases: Case[] }).cases;
const en = (k: string, v?: Record<string, string>) => translate('en', k, v);
const de = (k: string, v?: Record<string, string>) => translate('de', k, v);

test('noteitem.cases.json: the item of each line, and the line in English and German', () => {
  assert.ok(cases.length >= 12);
  for (const c of cases) {
    assert.deepEqual(noteItem(c.ev), c.item, c.name);
    // translate rewrites Mac key hints for this computer (⇧A → Shift+A on Linux).
    assert.equal(noteText({ ...c.item, text: c.ev.text }, en), keyText(c.en), c.name);
    assert.equal(noteText({ ...c.item, text: c.ev.text }, de), keyText(c.de), c.name);
  }
});

test('every note key and part has German on the web, iOS and Android, with the same placeholders', () => {
  const marks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
  const phone = (dir: string, prefix: string) => Object.assign({}, ...readdirSync(new URL(`../../${dir}`, import.meta.url)).filter((f) => f.startsWith(prefix)).map((f) => JSON.parse(readFileSync(new URL(`../../${dir}/${f}`, import.meta.url), 'utf8')))) as Record<string, string>;
  const dicts: [string, Record<string, string>][] = [['web', DE], ['ios', phone('ios/Taskdesk/i18n', 'i18n-de-')], ['android', phone('android/app/src/main/assets/i18n', 'de-')]];
  for (const [where, dict] of dicts)
    for (const k of [...NOTE_KEYS, ...NOTE_PARTS]) {
      assert.ok(k in dict, `${where}: ${k}`);
      assert.equal(marks(dict[k]), marks(k), `${where}: ${k}`);
      assert.equal(dict[k], DE[k], `${where}: the web's German for ${k}`);
    }
  assert.equal(new Set(NOTE_KEYS).size, NOTE_KEYS.length, 'no key twice');
});

test('each key read back: a line made from a key with any values gives its display key and those values', () => {
  const words = ['Codex', 'x', '~/Source/a b', '12', 'OpenRouter (team)', '“quoted”', 'a: b', 'ünïcødé 🙂'];
  for (const { prompt, display } of NOTE_TEMPLATES) {
    const names = [...prompt.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    words.forEach((w, i) => {
      const vars = Object.fromEntries(names.map((n, j) => [n, `${w}${j ? i + j : ''}`]));
      const text = prompt.replace(/\{(\w+)\}/g, (_, n: string) => vars[n]);
      const want = display.replace(/\{(\w+)\}/g, (_, n: string) => vars[n]);
      for (const kind of ['status', 'error', 'user']) {
        const it = noteItem({ kind, text, by: 'system' });
        if (!it.labelKey) continue; // a key of another kind's table (a system message read as a status line)
        assert.equal(noteText({ ...it, text }, en), keyText(want), `${kind}: ${prompt} with ${w}`);
      }
    });
  }
});

test('fuzz: never throws, a known tone and icon, vars are strings, a key is a known key', () => {
  let seed = 11;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
  const bits = [...NOTE_KEYS, ...NOTE_PARTS, '{', '}', '“', '”', ' Trying again in ', ' s (', '/', ').', '\n', '🙂', '\ud83d', 'x'.repeat(50), '', ': ', '. ', 'Send it again.'];
  for (let run = 0; run < 3000; run++) {
    const text = Array.from({ length: rnd(5) }, () => bits[rnd(bits.length)]).join(rnd(2) ? '' : ' ');
    for (const kind of ['status', 'error', 'user', 'other']) {
      const it = noteItem({ kind, text, by: rnd(2) ? 'system' : undefined });
      assert.ok(NOTE_TONES.includes(it.tone) && NOTE_ICONS.includes(it.icon), text);
      if (kind === 'error') assert.equal(it.tone, 'danger');
      if (it.labelKey) assert.ok(NOTE_KEYS.includes(it.labelKey), it.labelKey);
      for (const v of Object.values(it.labelVars ?? {})) assert.equal(typeof v, 'string');
      assert.equal(typeof noteText({ ...it, text }, de), 'string');
    }
  }
  assert.deepEqual(noteItem({ kind: 'status' }), { icon: 'info', tone: 'info' });
  assert.deepEqual(noteItem({ kind: 'status', text: 'x'.repeat(5000) }), { icon: 'info', tone: 'info' }, 'a huge text is not matched');
  assert.equal(noteText({ text: 'as it came' }, de), 'as it came');
});

test('tones: warnings and errors stay in sight, notes and retries fold', () => {
  assert.equal(noteStays('warn'), true);
  assert.equal(noteStays('danger'), true);
  assert.equal(noteStays('info'), false);
  assert.equal(noteStays('retry'), false);
  assert.equal(noteStays(undefined), false);
  assert.equal(noteItem({ kind: 'status', text: 'The agent did not get your last message. Send it again.' }).tone, 'warn');
  assert.equal(noteItem({ kind: 'status', text: 'Codex stopped shortly after Taskdesk started. Trying again.' }).tone, 'retry');
  assert.equal(noteItem({ kind: 'status', text: 'Taskdesk is choosing the folder…' }).tone, 'info');
  // A system message is never a status line: its own table.
  assert.equal(noteItem({ kind: 'user', by: 'system', text: 'Taskdesk is choosing the folder…' }).labelKey, undefined);
});

test('noteDef and noteByKey: direct key lookup without English-match regex', () => {
  assert.deepEqual(noteDef('The agent did not get your last message. Send it again.'), { tone: 'warn', icon: 'warn' });
  assert.deepEqual(noteDef('{provider} stopped shortly after Taskdesk started. Trying again.'), { tone: 'retry', icon: 'retry' });
  assert.equal(noteDef('not a known key'), null);

  const n = noteByKey('{provider}: {text} Trying again in {s} s ({tries}/{max}).', { provider: 'Codex', text: 'Busy.', s: '15', tries: '1', max: '3' });
  assert.equal(n.tone, 'retry');
  assert.equal(n.icon, 'retry');
  assert.equal(n.text, 'Codex: Busy. Trying again in 15 s (1/3).');
  assert.equal(n.labelKey, '{provider}: {text} Trying again in {s} s ({tries}/{max}).');

  const err = noteByKey('Refused {tool}: {why}', { tool: 'Bash', why: 'blocked' }, { kind: 'error' });
  assert.equal(err.tone, 'danger');
  assert.equal(err.icon, 'lock');
});
