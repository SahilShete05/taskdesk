// The setup wizard as data (web/setupflow.ts): every path in every context, Back, skipped screens and the doc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DE } from './i18n/de.ts';
import { END, PHONE_WHY_KEYS, PHASES, PHONE, SCREENS, WORDS, allContexts, back, begin, canBack, casesJson, company, decode, encode, flowMarkdown, forward, isShown, jump, menuTourContext, phaseStates, recommendedHost, walk, type Ctx, type ScreenId } from './setupflow.ts';

const desktopMac: Ctx = { app: true, onServer: false, canLocal: true, computer: true, mac: true, bring: true, keys: true };
const windowsStart: Ctx = { app: true, onServer: false, canLocal: false, computer: false, mac: false, bring: false, keys: true };
const browserServer: Ctx = { app: false, onServer: true, canLocal: false, computer: false, mac: false, bring: true, keys: true };

const all = allContexts().flatMap((c) => walk(c).map((w) => ({ c, ...w })));

test('every screen is reachable in some context', () => {
  const seen = new Set(all.flatMap((w) => w.path));
  for (const s of SCREENS) assert.ok(seen.has(s.id), `${s.code} ${s.id} is never reached`);
});

test('every path ends in the setup chat', () => {
  assert.ok(all.length > 100);
  for (const w of all) assert.equal(w.path[w.path.length - 1], END, w.path.join(' → '));
});

test('a path never shows a screen that does not apply, and never one twice', () => {
  for (const w of all) {
    w.path.forEach((at, i) => {
      if (at === END) return;
      const f = w.flows[i];
      assert.ok(isShown(at, w.ctxs[i], f.answers), `${at} shown although it does not apply: ${w.path.join(' → ')}`);
    });
    const screens = w.path.filter((x) => x !== END);
    // S3 may come twice only for Hostinger's API key after its steps; nothing else repeats.
    assert.equal(new Set(screens).size, screens.length, w.path.join(' → '));
  }
});

test('Back returns to exactly the screen shown before, with the answers kept; never behind a commit', () => {
  let checked = 0;
  for (const w of all) {
    for (let i = 1; i < w.flows.length; i++) {
      const f = w.flows[i];
      if (f.at === END) continue;
      const before = w.flows[i - 1];
      const b = back(f);
      if (!canBack(f)) {
        // Only after renting or connecting (or at the very start) is there no way back: the practice, or on a phone
        // (no practice) the name.
        assert.ok(['progress', 'practice'].includes(f.at) || (f.at === 'hello' && !w.ctxs[i].keys), `no Back on ${f.at}: ${w.path.join(' → ')}`);
        continue;
      }
      assert.equal(b.at, before.at, `Back from ${f.at} along ${w.path.join(' → ')}`);
      assert.deepEqual(b.answers, f.answers, 'answers kept');
      assert.deepEqual(b.history, before.history);
      checked++;
    }
  }
  assert.ok(checked > 200);
});

test('skipped screens are skipped both ways: GitHub only for code, the permissions only after a yes', () => {
  const c = { ...desktopMac };
  let f = begin(c);
  assert.equal(f.at, 'where');
  f = forward(f, c, { where: 'local' }).flow;
  assert.equal(f.at, 'practice', '“Use this computer anyway” goes straight to the practice (P0): nothing is installed before the AI account');
  assert.equal(back(f).at, 'where', 'Back on P0 returns to S1');
  f = forward(f, c).flow;
  assert.equal(f.at, 'hello');
  f = forward(f, c, { dev: false }).flow;
  assert.equal(f.at, 'model');
  f = forward(f, c).flow;
  assert.equal(f.at, 'bring', 'no GitHub without code');
  assert.equal(back(f).at, 'model', 'and back past it too');
  f = forward(f, c).flow;
  assert.equal(f.at, 'computer');
  f = forward(f, c, { computerUse: false }).flow;
  assert.equal(f.at, 'intro', 'no permissions after Not now');
  assert.equal(back(f).at, 'computer');
  // Back, a yes this time: the permissions come.
  f = forward(back(f), c, { computerUse: true }).flow;
  assert.equal(f.at, 'access');
});

test('renting cannot be walked back; the company follows the path', () => {
  const c = windowsStart;
  let f = begin(c);
  f = forward(f, c, { where: 'rent' }).flow;
  assert.equal(f.at, 'host');
  f = forward(f, c, { host: 'vultr' }).flow;
  assert.equal(f.at, 'host-key');
  assert.equal(company(f), 'vultr');
  assert.equal(back(f).at, 'host', 'Back on S3 goes to S2, the wizard’s own list');
  f = forward(f, c, { byHand: true }).flow;
  assert.equal(f.at, 'manual');
  assert.equal(company(f), 'vultr');
  f = back(f);
  f = forward(f, c, { byHand: false }).flow;
  assert.equal(f.at, 'host-plan');
  const r = forward(f, c);
  assert.equal(r.flow.at, 'progress');
  assert.ok(r.commit);
  assert.equal(canBack(r.flow), false);
  // Connect leaves the page: the server goes on at P0, the practice.
  const done = forward(r.flow, c);
  assert.ok(done.connect);
  assert.equal(done.flow.at, 'practice');
});

test('another hosting company: its steps, Hostinger’s API key, the coding agent', () => {
  const c = windowsStart;
  let f = forward(forward(begin(c), c, { where: 'rent' }).flow, c, { host: 'other' }).flow;
  assert.equal(f.at, 'host-other');
  const steps = forward(f, c, { other: 'hostinger' }).flow;
  assert.equal(steps.at, 'manual');
  assert.equal(company(steps), 'hostinger');
  const key = forward(steps, c, { useKey: true }).flow;
  assert.equal(key.at, 'host-key');
  assert.equal(company(key), 'hostinger');
  assert.equal(back(key).at, 'manual');
  f = forward(f, c, { other: 'agent' }).flow;
  assert.equal(f.at, 'agent');
  assert.equal(back(f).at, 'host-other');
  // A stale "by hand" from an earlier path never counts: S6's pick decides S7's company.
  const stale = { ...steps, answers: { ...steps.answers, byHand: true, host: 'hetzner' } };
  assert.equal(company(stale), 'hostinger');
});

test('where it starts: a server at P0, the desktop app at S1, a browser on a computer at P0, a screen asked for', () => {
  assert.equal(begin(browserServer).at, 'practice');
  assert.equal(begin({ ...desktopMac, onServer: true }).at, 'practice');
  assert.equal(begin(desktopMac).at, 'where');
  const browserHere = { ...browserServer, onServer: false };
  assert.equal(begin(browserHere).at, 'practice');
  assert.equal(canBack(begin(browserHere)), false, 'no Back on P0 in a browser');
  assert.equal(decode(JSON.stringify({ at: 'install', history: ['where'], answers: {} })), null, 'a saved flow on the gone install screen starts over');
  const host = begin(windowsStart, 'host', {}, ['where']);
  assert.equal(host.at, 'host');
  assert.equal(back(host).at, 'where');
  assert.equal(begin(windowsStart, 'progress').at, 'progress');
  assert.equal(begin(browserServer, 'host').at, 'practice', 'a screen that does not apply is not opened');
  assert.equal(begin(windowsStart, 'nope').at, 'where');
});

test('the phase bar: Server ticked on a server, no server phase in a browser, "This computer" when only here', () => {
  const onServer = { ...desktopMac, onServer: true };
  const st = phaseStates(begin(onServer), onServer);
  assert.deepEqual(st.map((p) => `${p.label}:${p.state}`), ['Server:done', 'You:now', 'AI account:todo', 'Extras:todo', 'Start:todo']);
  assert.deepEqual(phaseStates(begin(browserServer), browserServer).map((p) => p.id), ['you', 'ai', 'extras', 'start']);
  const here = forward(begin(desktopMac), desktopMac, { where: 'local' }).flow;
  assert.deepEqual(phaseStates(here, desktopMac).slice(0, 2).map((p) => `${p.label}:${p.state}`), ['This computer:done', 'You:now']);
  assert.deepEqual(phaseStates(begin({ ...browserServer, onServer: false }), { ...browserServer, onServer: false }).map((p) => p.id), ['you', 'ai', 'extras', 'start']);
  // No Extras screen applies: no Extras phase.
  const bare = { ...browserServer, bring: false };
  assert.deepEqual(phaseStates(begin(bare), bare).map((p) => p.id), ['you', 'ai', 'start']);
});

test('jump (an agent did the screen shown, Start over) and the saved flow', () => {
  const c = desktopMac;
  const f1 = forward(begin(c), c, { where: 'existing' }).flow;
  assert.equal(f1.at, 'own-server');
  const f = forward(f1, c, { ownServer: 'install' }).flow;
  assert.equal(f.at, 'command');
  const j = jump(f, 'progress');
  assert.equal(back(j).at, 'command');
  const over = jump(j, 'where', { commit: true });
  assert.equal(canBack(over), false);
  assert.deepEqual(decode(encode(j)), j);
  assert.deepEqual(decode('access'), { at: 'access', history: [], answers: {} }, 'an older app kept only the screen');
  assert.equal(decode('{"at":"nope"}'), null);
  assert.equal(decode('{'), null);
});

test('every title, main button and phase has German', () => {
  const keys = [...SCREENS.flatMap((s) => [s.title, s.primary]), ...PHASES.map((p) => p.label), 'This computer'];
  const missing = keys.filter((k) => !(k in DE));
  assert.deepEqual(missing, []);
});

test('docs/setup-flow.md is made from this data (node scripts/setup-flow-doc.mjs)', () => {
  const doc = fs.readFileSync(new URL('../docs/setup-flow.md', import.meta.url), 'utf8');
  assert.equal(doc, flowMarkdown(), 'stale: run node scripts/setup-flow-doc.mjs');
});

test('web/setupflow.cases.json (the phone apps\' cases) is made from this data (node scripts/setup-flow-doc.mjs)', () => {
  const file = fs.readFileSync(new URL('./setupflow.cases.json', import.meta.url), 'utf8');
  assert.equal(file, casesJson(), 'stale: run node scripts/setup-flow-doc.mjs');
});

test('the phones: same wizard without the keys; every screen they leave out says why', () => {
  const after = { ...PHONE, onServer: true };
  assert.equal(begin(PHONE).at, 'where');
  assert.equal(begin(after).at, 'hello', 'no practice on a phone: the name first');
  const shown = new Set([PHONE, after].flatMap((c) => walk(c).flatMap((w) => w.path)));
  for (const s of SCREENS) if (!shown.has(s.id)) assert.ok(PHONE_WHY_KEYS.includes(s.id), `${s.id} is not on the phones and has no why`);
  // The GitHub step only for code, as on the desktop.
  for (const w of walk(after)) assert.equal(w.path.includes('github'), !!w.flows.at(-1)!.answers.dev);
});

test('onboarding layout cannot push cards off-screen and every server screen is handled', () => {
  const styles = fs.readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
  assert.match(styles, /\.tour-body\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/, '.tour-body must bound its grid track');
  assert.match(styles, /\.tour-card\s*\{[^}]*min-width:\s*0/, '.tour-card must allow shrinking below min-content');
  const wizard = fs.readFileSync(new URL('./ServerWizard.tsx', import.meta.url), 'utf8');
  for (const s of SCREENS.filter((x) => x.phase === 'server')) {
    assert.ok(wizard.includes(`at === '${s.id}'`), `ServerWizard.tsx must handle server screen "${s.id}"`);
  }
});

test('every word of the wizard is the web\'s own (tr) and has German', () => {
  const src = ['Onboarding.tsx', 'ServerWizard.tsx', 'TourModel.tsx', 'TourGithub.tsx', 'SetupShell.tsx', 'TourChoice.tsx'].map((f) => fs.readFileSync(new URL(`./${f}`, import.meta.url), 'utf8')).join('\n');
  for (const w of Object.values(WORDS).flat()) {
    assert.ok(src.includes(`tr('${w}'`) || src.includes(`'${w}'`), `"${w}" is not in the web's wizard`);
    assert.ok(['Claude', 'ChatGPT', 'Google Gemini'].includes(w) || w in DE, `"${w}" has no German`);
  }
});

// Unused import guard: every screen id is a ScreenId.
const _ids: ScreenId[] = SCREENS.map((s) => s.id);
void _ids;

test('S2 recommends Hetzner in Europe and DigitalOcean elsewhere', () => {
  assert.equal(recommendedHost('Europe/Berlin'), 'hetzner');
  assert.equal(recommendedHost('Atlantic/Canary'), 'hetzner');
  assert.equal(recommendedHost('America/New_York'), 'digitalocean');
  assert.equal(recommendedHost('Asia/Singapore'), 'digitalocean');
  assert.equal(recommendedHost(''), 'digitalocean');
  assert.equal(recommendedHost(undefined), 'digitalocean');
});

test('Welcome tour from the menu asks for Mac permissions only on a local Mac service', () => {
  for (const onServer of [true, false]) {
    const ctx = menuTourContext(true, onServer);
    const question = begin(ctx, 'computer');
    assert.equal(forward(question, ctx, { computerUse: true }).flow.at, onServer ? 'intro' : 'access');
    assert.equal(forward(question, ctx, { computerUse: false }).flow.at, 'intro');
  }
});
