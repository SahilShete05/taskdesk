import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FAV, SHOWN, foldAccounts, foldPicks, forPlace, initialTab, kindTags, rowsFor } from './modelpicker.ts';

const providers = [
  { id: 'claude', name: 'Claude', kind: 'claude' as const, ready: true },
  { id: 'codex', name: 'OpenAI Codex', kind: 'codex' as const, ready: true },
  { id: 'or', name: 'OpenRouter', kind: 'openrouter' as const, ready: false },
];
const m = (provider: string, id: string, label = id) => ({ provider, id, label });
const models = [m('claude', 'opus', 'Opus 5.5'), m('claude', 'sonnet', 'Sonnet 5.5'), m('codex', 'gpt-5.5', 'GPT-5.5'), ...Array.from({ length: 12 }, (_, i) => m('or', `vendor/model-${i}`))];
const base = { models, providers, favs: [], q: '', open: new Set<string>(), auto: false, current: { provider: 'claude', model: 'opus' } };
const ids = (rows: ReturnType<typeof rowsFor>) => rows.map((r) => (r.kind === 'model' ? `${r.provider}/${r.id}` : `more:${r.open}`));

test('first tab: a provider that is not ready, else Favorites when there are any or Automatic is current, else the current provider', () => {
  assert.equal(initialTab({ providers, favs: [], current: { provider: 'or', model: 'x' } }), 'or');
  assert.equal(initialTab({ providers, favs: [{ provider: 'codex', model: 'gpt-5.5' }], current: { provider: 'claude', model: 'opus' } }), FAV);
  assert.equal(initialTab({ providers, favs: [], current: { provider: 'auto', model: 'auto' }, auto: true }), FAV);
  assert.equal(initialTab({ providers, favs: [], current: { provider: 'claude', model: 'opus' }, auto: true }), 'claude');
  assert.equal(initialTab({ providers, favs: [], current: { provider: 'claude', model: 'opus' }, only: 'codex' }), 'codex');
});

test('a provider tab: favourites first, the long tail behind Show more, the current model never folded away', () => {
  assert.deepEqual(ids(rowsFor({ ...base, tab: 'claude', favs: [{ provider: 'claude', model: 'sonnet' }] })), ['claude/sonnet', 'claude/opus']);
  const folded = rowsFor({ ...base, tab: 'or' });
  assert.equal(folded.length, SHOWN + 1);
  assert.equal(ids(folded).at(-1), 'more:false');
  assert.equal(rowsFor({ ...base, tab: 'or', open: new Set(['or']) }).length, 13);
  assert.equal(ids(rowsFor({ ...base, tab: 'or', current: { provider: 'or', model: 'vendor/model-11' } })).at(-1), 'more:true');
});

test('Favorites: Automatic first when offered, then the favourites in provider order; an unlisted favourite keeps its id', () => {
  const favs = [{ provider: 'codex', model: 'gpt-5.5' }, { provider: 'claude', model: 'sonnet' }, { provider: 'or', model: 'gone/model' }];
  assert.deepEqual(ids(rowsFor({ ...base, tab: FAV, favs, auto: true })), ['auto/auto', 'claude/sonnet', 'codex/gpt-5.5', 'or/gone/model']);
});

test('search: across every provider, best match first, a typed id on a provider other than Claude', () => {
  assert.deepEqual(ids(rowsFor({ ...base, tab: 'claude', q: 'sonnet' })), ['claude/sonnet']);
  assert.equal(ids(rowsFor({ ...base, tab: 'claude', q: 'gpt' }))[0], 'codex/gpt-5.5');
  assert.deepEqual(ids(rowsFor({ ...base, tab: 'codex', q: 'my-own-model' })), ['codex/my-own-model']);
  assert.deepEqual(ids(rowsFor({ ...base, tab: 'claude', q: 'my-own-model' })), []);
  assert.deepEqual(ids(rowsFor({ ...base, tab: 'claude', q: 'auto', auto: true })).slice(0, 1), ['auto/auto']);
});

test('model search uses folded terms across fields and favourites break ties between equally good matches', () => {
  const models = [
    m('claude', 'first', 'Opus 5.5'),
    m('claude', 'fav', 'Opus 5.5'),
    m('claude', 'exact', 'Opus'),
  ];
  const favs = [{ provider: 'claude', model: 'fav' }];
  assert.deepEqual(ids(rowsFor({ ...base, tab: 'claude', models, favs, q: 'ÓPUS' })), ['claude/exact', 'claude/fav', 'claude/first']);
  assert.deepEqual(ids(rowsFor({ ...base, tab: 'claude', models, favs, q: '5.5 CLAUDE opus' })), ['claude/fav', 'claude/first']);
});

test('kindTags: only providers that share a kind get a number', () => {
  const t = kindTags([{ id: 'claude', kind: 'claude' }, { id: 'or1', kind: 'openrouter' }, { id: 'or2', kind: 'openrouter' }]);
  assert.equal(t.get('claude'), undefined);
  assert.deepEqual([t.get('or1'), t.get('or2')], ['1', '2']);
  // ACP agents: only the same agent twice.
  const a = kindTags([{ id: 'kiro', kind: 'acp', agent: 'kiro' }, { id: 'cursor', kind: 'acp', agent: 'cursor' }, { id: 'kiro-2', kind: 'acp', agent: 'kiro' }]);
  assert.deepEqual([a.get('kiro'), a.get('cursor'), a.get('kiro-2')], ['1', undefined, '2']);
});

test('show the named default once and keep it first on its provider tab', () => {
  const providerModels = [
    m('codex', '', 'GPT-5.5'),
    m('codex', 'gpt-5.5-mini', 'GPT-5.5 mini'),
    { ...m('codex', 'gpt-5.5', 'GPT-5.5'), isDefault: true },
  ];
  const rows = rowsFor({ ...base, models: providerModels, tab: 'codex', favs: [{ provider: 'codex', model: 'gpt-5.5-mini' }] });
  assert.deepEqual(ids(rows), ['codex/gpt-5.5', 'codex/gpt-5.5-mini']);
  assert.deepEqual(rows[0], { kind: 'model', provider: 'codex', id: 'gpt-5.5', label: 'GPT-5.5', isDefault: true });
});

test('Antigravity only offers model ids reported by the active account', () => {
  const stale = { provider: 'antigravity', model: 'gemini-4-neon-medium' };
  const input = {
    ...base,
    providers: [{ id: stale.provider, name: 'Antigravity', kind: 'antigravity' as const }],
    models: [m(stale.provider, 'gemini-4-neon')],
    favs: [stale],
    current: stale,
  };
  assert.deepEqual(rowsFor({ ...input, tab: FAV }), []);
  assert.deepEqual(rowsFor({ ...input, tab: stale.provider, q: stale.model }), []);
});

test('Favorites: then per ready provider its last used model and its recommended one, never twice', () => {
  const withDefaults = [{ ...m('claude', 'opus', 'Opus 5.5'), isDefault: true }, m('claude', 'sonnet', 'Sonnet 5.5'), { ...m('codex', 'gpt-5.5', 'GPT-5.5'), isDefault: true }, m('codex', 'gpt-5.5-mini'), { ...m('or', 'vendor/x'), isDefault: true }];
  const recents = [{ provider: 'codex', model: 'gpt-5.5-mini' }, { provider: 'claude', model: 'opus' }, { provider: 'codex', model: 'gpt-5.5' }];
  const rows = rowsFor({ ...base, models: withDefaults, tab: FAV, favs: [{ provider: 'claude', model: 'sonnet' }], recents, auto: true });
  // OpenRouter is not ready: nothing from it.
  assert.deepEqual(ids(rows), ['auto/auto', 'claude/sonnet', 'claude/opus', 'codex/gpt-5.5-mini', 'codex/gpt-5.5']);
  assert.deepEqual(rows.map((r) => (r.kind === 'model' ? [!!r.recent, !!r.isDefault] : null)), [[false, false], [false, false], [true, true], [true, false], [false, true]]);
  // No recents: only the recommended ones.
  assert.deepEqual(ids(rowsFor({ ...base, models: withDefaults, tab: FAV })), ['claude/opus', 'codex/gpt-5.5']);
});

test('every case of modelpicker.cases.json (the iPhone and Android apps run the same cases)', async () => {
  const { readFileSync } = await import('node:fs');
  const d = JSON.parse(readFileSync(new URL('./modelpicker.cases.json', import.meta.url), 'utf8'));
  for (const c of d.rows) assert.deepEqual(rowsFor({ ...c.input, open: new Set(c.input.open) }), c.rows, c.name);
  for (const c of d.initialTab) assert.equal(initialTab(c.input), c.tab, c.name);
  assert.deepEqual(Object.fromEntries(kindTags(d.kindTags.input)), d.kindTags.tags);
});

test('foldAccounts: several Codex accounts show as one provider, OpenRouter keys and endpoints stay apart', () => {
  const ps = [
    { id: 'claude', kind: 'claude', name: 'Claude' },
    { id: 'codex', kind: 'codex', name: 'OpenAI Codex', ready: true },
    { id: 'codex-2', kind: 'codex', name: 'Codex gpt-2', ready: true },
    { id: 'codex-3', kind: 'codex', name: 'Codex gpt-3', ready: false },
    { id: 'or1', kind: 'openrouter', name: 'OpenRouter' },
    { id: 'or2', kind: 'openrouter', name: 'OpenRouter 2' },
    { id: 'kiro', kind: 'acp', agent: 'kiro', name: 'Kiro' },
    { id: 'cursor', kind: 'acp', agent: 'cursor', name: 'Cursor' },
  ];
  const f = foldAccounts(ps);
  assert.deepEqual(f.shown.map((p) => p.id), ['claude', 'codex', 'or1', 'or2', 'kiro', 'cursor']);
  assert.equal(f.count.get('codex'), 3);
  assert.equal(f.repOf.get('codex-3'), 'codex');
  // The current account stands for the service, under the service's first name.
  const g = foldAccounts(ps, 'codex-2');
  const codex = g.shown.find((p) => p.kind === 'codex')!;
  assert.equal(codex.id, 'codex-2');
  assert.equal(codex.name, 'OpenAI Codex');
  // Not ready first account: the first ready one stands for it.
  const h = foldAccounts([{ id: 'a', kind: 'codex', ready: false }, { id: 'b', kind: 'codex', ready: true }]);
  assert.equal(h.shown[0]!.id, 'b');
});

test('foldPicks: favourites of other accounts move onto the shown one, no doubles', () => {
  const repOf = new Map([['codex', 'codex'], ['codex-2', 'codex']]);
  assert.deepEqual(foldPicks([{ provider: 'codex-2', model: 'gpt-6.2' }, { provider: 'codex', model: 'gpt-6.2' }, { provider: 'claude', model: 'opus' }], repOf), [
    { provider: 'codex', model: 'gpt-6.2' },
    { provider: 'claude', model: 'opus' },
  ]);
});

test('forPlace: a provider whose agent is not on the task\'s computer shows as not ready there, with the reason', () => {
  const ps = [
    { id: 'claude', ready: true, status: 'Ready' },
    { id: 'agy', ready: true, status: 'Signed in', places: { 'my-mac': 'Google Antigravity is not installed on anns-laptop: install it and sign in there.' } },
  ];
  assert.equal(forPlace(ps, undefined), ps);
  assert.deepEqual(forPlace(ps, 'mac'), ps);
  const there = forPlace(ps, 'my-mac');
  assert.equal(there[0], ps[0]);
  assert.deepEqual(there[1], { ...ps[1], ready: false, status: 'Google Antigravity is not installed on anns-laptop: install it and sign in there.' });
});
