import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { ACT_ICONS, ACT_ICON_NAMES, activityByKey, activityItem, type ActivityItem } from './activityitem.ts';
import { partText } from './noteitem.ts';
import { translate, type Lang } from '../../web/i18n.ts';
import { keyText } from '../../web/keys.ts';
import { DE } from '../../web/i18n/de.ts';
import { DE_SERVER } from '../../web/i18n/de/server.ts';

type Case = { name: string; ev: { act: string; text: string; who?: string }; item: ActivityItem; en: string; de: string; whoEn?: string; whoDe?: string };
const cases = (JSON.parse(readFileSync(new URL('./activityitem.cases.json', import.meta.url), 'utf8')) as { cases: Case[] }).cases;
const t = (lang: Lang) => (k: string, v?: Record<string, string>) => translate(lang, k, v);
const line = (lang: Lang, it: ActivityItem, text: string) => (it.labelKey ? partText({ key: it.labelKey, vars: it.labelVars, subs: it.labelSubs }, t(lang)) : text);

test('activityitem.cases.json: the item of each row, and the line and who in English and German', () => {
  assert.ok(cases.length >= 12);
  for (const c of cases) {
    assert.deepEqual(activityItem(c.ev), c.item, c.name);
    assert.equal(line('en', c.item, c.ev.text), c.en, c.name);
    assert.equal(line('de', c.item, c.ev.text), c.de, c.name);
    if (c.ev.who) {
      assert.equal(c.item.whoKey ? t('en')(c.item.whoKey, c.item.whoVars) : c.ev.who, c.whoEn, c.name);
      assert.equal(c.item.whoKey ? t('de')(c.item.whoKey, c.item.whoVars) : c.ev.who, c.whoDe, c.name);
    }
  }
  // The English line of a known text is the text itself.
  for (const c of cases) assert.equal(c.en, c.ev.text, c.name);
});

test('every server text has German on iOS and Android, the same as the web', () => {
  const phone = (dir: string, prefix: string) => Object.assign({}, ...readdirSync(new URL(`../../${dir}`, import.meta.url)).filter((f) => f.startsWith(prefix) && f.endsWith('.json')).map((f) => JSON.parse(readFileSync(new URL(`../../${dir}/${f}`, import.meta.url), 'utf8')))) as Record<string, string>;
  for (const [where, dict] of [['ios', phone('ios/Taskdesk/i18n', 'i18n-de-')], ['android', phone('android/app/src/main/assets/i18n', 'de-')]] as const)
    for (const [k, v] of Object.entries(DE_SERVER)) assert.equal(dict[k], v, `${where}: ${k}`);
});

test('every act has an icon the clients draw', () => {
  for (const icon of Object.values(ACT_ICONS)) assert.ok(ACT_ICON_NAMES.includes(icon));
  assert.equal(activityItem({ act: 'nothing-like-this', text: 'x' }).icon, 'clock');
});

test('fuzz: never throws, a known icon, keys from the tables, vars are strings, the English line is the text', () => {
  let seed = 11;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
  const keys = Object.keys(DE_SERVER);
  const words = ['Alice', 'a@example.com', 'usage limit', '', ' ', '🙂🙂', '{x}', 'by', ': ', '“q”', 'a, b', '\n', 'x'.repeat(5000)];
  const fill = (k: string) => k.replace(/\{\w+\}/g, () => (rnd(3) ? words[rnd(words.length)] : keys[rnd(keys.length)]));
  const acts = [...Object.keys(ACT_ICONS), 'later', '', '__proto__', 'constructor'];
  for (let run = 0; run < 3000; run++) {
    const text = rnd(4) ? fill(keys[rnd(keys.length)]) : words[rnd(words.length)];
    const who = [undefined, 'by Alice', 'by the agent', fill('by {name}'), 'x'][rnd(5)];
    const ev = { act: acts[rnd(acts.length)], text, who };
    const it = activityItem(ev);
    const at = JSON.stringify(ev).slice(0, 300);
    assert.ok(ACT_ICON_NAMES.includes(it.icon), at);
    if (it.labelKey) {
      assert.ok(it.labelKey in DE_SERVER, it.labelKey);
      for (const v of Object.values(it.labelVars ?? {})) assert.equal(typeof v, 'string');
      assert.equal(keyText(line('en', it, text)), keyText(text), at);
      assert.equal(typeof line('de', it, text), 'string');
    }
    if (it.whoKey) {
      assert.ok(it.whoKey in DE_SERVER || it.whoKey in DE);
      assert.equal(t('en')(it.whoKey, it.whoVars), who);
    }
  }
  // Odd inputs.
  for (const ev of [{}, { act: 'archive' }, { text: 5 as unknown as string }, { who: null as unknown as string }]) assert.doesNotThrow(() => activityItem(ev));
});

test('activityByKey: builds activity directly from keys and vars without English-match regex', () => {
  const a = activityByKey('split', 'Split off: {title}', { title: 'Fix docs' }, { whoKey: 'by {name}', whoVars: { name: 'Ana' } });
  assert.equal(a.act, 'split');
  assert.equal(a.icon, 'split');
  assert.equal(a.text, 'Split off: Fix docs');
  assert.equal(a.labelKey, 'Split off: {title}');
  assert.deepEqual(a.labelVars, { title: 'Fix docs' });
  assert.equal(a.who, 'by Ana');
  assert.equal(a.whoKey, 'by {name}');
  assert.deepEqual(a.whoVars, { name: 'Ana' });
});
