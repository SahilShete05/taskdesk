import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { lintText, compare, definedProps, listFiles, slowSelector, effectiveBaseline, isLintedPath, countAll, countAllAtRef } from './design-lint.mjs'

const rules = (file, text, defined) => lintText(file, text, defined).map(x => x.rule)

test('CSS: raw values outside :root are findings, tokens are not', () => {
  const css = [
    ':root { --ink: #111; --fs-sm: 13px; }',
    '@media (prefers-color-scheme: dark) {',
    '  :root {',
    '    --ink: #eee;',
    '  }',
    '}',
    '.a { color: var(--ink); font-size: var(--fs-sm); border-radius: var(--radius-sm); }',
    '.b { color: #fff; }',
    '.c { font-size: 12px; }',
    '.d { border-radius: 10px; }',
    '.e { z-index: 40; }',
    '.f { border-radius: 999px; z-index: 5; font-size: 0; }',
    '.g { background: rgb(var(--ink-rgb) / .1); }',
    '.h { background: rgba(0,0,0,.5); }',
    '.j { font: 600 12px/1 var(--font-mono); }',
    '.i { color: #fff; } /* design-lint: allow brand */',
  ].join('\n')
  assert.deepEqual(rules('web/x.css', css), ['color-raw', 'font-size-raw', 'radius-raw', 'z-index-raw', 'color-raw', 'font-size-raw'])
})

test('CSS: hex inside comments and url(#id) is not a color', () => {
  assert.deepEqual(rules('web/x.css', '/* #fff */\n.a { mask: url(#m); }'), [])
})

test('TSX: inline svg, dialog, fixed inline styles and hex colors', () => {
  const tsx = [
    'const a = <svg viewBox="0 0 1 1" />',
    'const b = <div role="dialog" />',
    'const c = <span style={{ fontSize: 12 }} />',
    'const d = <span style={{ left: x, background: color(name) }} />',
    'const e = "#ff0000"',
    'const f = <a href="#/settings">x</a>',
    'const g = <button className="btn primary" />',
    'const h = <button className={`icon-btn ${on ? "on" : ""}`} />',
    'const k = <button className="btn-row" />',
    'const m = <button>{tr("Archive")} <kbd>E</kbd></button>',
    'const n = <Kbd hint>E</Kbd>',
  ].join('\n')
  assert.deepEqual(rules('web/X.tsx', tsx), ['svg-inline', 'dialog-raw', 'inline-style', 'color-raw', 'btn-class', 'btn-class', 'button-raw', 'kbd-raw'])
  assert.deepEqual(rules('web/ui/parts.tsx', '<kbd className={className} aria-hidden={hint ? "true" : undefined}>'), [], 'Kbd itself')
  assert.deepEqual(rules('web/components/ui/dropdown-menu.tsx', '<kbd data-slot="dropdown-menu-shortcut" />'), [], 'shared dropdown shortcut')
  assert.deepEqual(rules('web/ui/parts.tsx', 'const g = <button className="btn primary" />'), [])
})

test('Exempt files: icons and the shared parts', () => {
  assert.deepEqual(rules('web/icons.tsx', 'const i = <svg fill="#fff" />'), [])
  assert.deepEqual(rules('web/ui.tsx', '<div role="dialog" />'), [])
})

test('iPhone: no .borderedProminent (white label on the near-white ink tint in dark mode)', () => {
  assert.deepEqual(rules('ios/Taskdesk/X.swift', 'Button("Go") {}.buttonStyle(.borderedProminent)'), ['prominent-raw'])
  assert.deepEqual(rules('ios/Taskdesk/X.swift', 'Button("Go") {}.buttonStyle(InkButtonStyle())'), [])
  assert.deepEqual(rules('ios/Taskdesk/X.swift', '/// instead of `.borderedProminent`'), [], 'comments')
})

test('Phone apps: no custom/filled button styles inside navigation toolbars (toolbar-button)', () => {
  const badSwift = [
    '.toolbar {',
    '  ToolbarItem(placement: .primaryAction) {',
    '    Button("Add") {}',
    '      .buttonStyle(InkButtonStyle(small: true))',
    '  }',
    '}',
  ].join('\n')
  const goodSwift = [
    '.toolbar {',
    '  ToolbarItem(placement: .primaryAction) { Button("Add") {} }',
    '}',
    'Button("Add") {}.buttonStyle(InkButtonStyle())',
  ].join('\n')
  const badBuilder = [
    '@ToolbarContentBuilder private var bar: some ToolbarContent {',
    '  ToolbarItem(placement: .topBarTrailing) { Button("Add") {}.buttonStyle(.bordered) }',
    '}',
  ].join('\n')
  assert.deepEqual(rules('ios/Taskdesk/X.swift', badSwift), ['toolbar-button'])
  assert.deepEqual(rules('ios/Taskdesk/X.swift', goodSwift), [])
  assert.deepEqual(rules('ios/Taskdesk/X.swift', badBuilder), ['toolbar-button'])

  const badKt = [
    'ColumnPage("Team", onBack, actions = {',
    '  Button(onClick = {}) { Text("Add person") }',
    '}) {',
    '  Button(onClick = {}) { Text("Body button") }',
    '}',
  ].join('\n')
  const goodKt = [
    'ColumnPage("Team", onBack, actions = {',
    '  TextButton(onClick = {}) { Text("Add person") }',
    '  IconButton(onClick = {}) { Icon(Icons.Filled.Add, "Add") }',
    '}) {',
    '  Button(onClick = {}) { Text("Body button") }',
    '}',
  ].join('\n')
  assert.deepEqual(rules('android/app/X.kt', badKt), ['toolbar-button'])
  assert.deepEqual(rules('android/app/X.kt', goodKt), [])
})

test('Phone apps: colors only in the theme files', () => {
  assert.deepEqual(rules('ios/Taskdesk/Todos.swift', 'let c = Color(hex: 0xff0000)'), ['color-raw'])
  assert.deepEqual(rules('ios/Taskdesk/Theme.swift', 'let c = Color(hex: 0xff0000)'), [])
  assert.deepEqual(rules('android/app/X.kt', 'val c = Color(0xFF8B5CF6)'), ['color-raw'])
  assert.deepEqual(rules('android/app/ui/Theme.kt', 'val c = Color(0xFF8B5CF6)'), [])
})

test('Unknown tokens: var() of a property nobody defines', () => {
  const defined = definedProps([':root { --ink: #000; }', 'el.style.setProperty("--k", v)'])
  assert.deepEqual(rules('web/x.css', '.a { color: var(--ink); --k: 1; }\n.b { color: var(--muted, #f00); }\n.c { color: var(--k); }', defined), ['token-unknown', 'color-raw'])
})

test('Ratchet: up is drift, down is allowed without touching the baseline file, and effectiveBaseline enforces min(baseline, base)', () => {
  const { up, down } = compare({ a: { r: 3 }, b: { r: 1 } }, { a: { r: 2 }, c: { r: 4 } })
  assert.deepEqual(up.map(u => `${u.file}:${u.was}>${u.now}`).sort(), ['a:2>3', 'b:0>1'])
  assert.deepEqual(down.map(d => `${d.file}:${d.was}>${d.now}`), ['c:4>0'])

  // Stale baseline says 10, base commit already dropped to 6: cap is 6, so 7 is caught as drift while 5 passes.
  const cap = effectiveBaseline(
    { 'web/styles.css': { 'styles-rule': 10 }, 'web/Old.tsx': { 'button-raw': 2 } },
    { 'web/styles.css': { 'styles-rule': 6 } },
  )
  assert.deepEqual(cap, { 'web/styles.css': { 'styles-rule': 6 } })
  assert.equal(compare({ 'web/styles.css': { 'styles-rule': 7 } }, cap).up.length, 1)
  assert.equal(compare({ 'web/styles.css': { 'styles-rule': 5 } }, cap).up.length, 0)
  // Recreating a deleted file (missing in base, stale in baseline) with findings is caught as drift.
  assert.equal(compare({ 'web/Old.tsx': { 'button-raw': 1 } }, cap).up.length, 1)
  // Without base counts, falls back to the baseline file as-is.
  assert.deepEqual(effectiveBaseline({ a: { r: 2 } }, null), { a: { r: 2 } })
})

test('isLintedPath and countAllAtRef(HEAD) match listFiles() and countAll()', () => {
  const files = listFiles()
  for (const f of files) assert.equal(isLintedPath(f), true, f)
  assert.equal(isLintedPath('web/App.test.tsx'), false)
  assert.equal(isLintedPath('web/dist/app.css'), false)
  assert.equal(isLintedPath('web/index.html'), true)
  const disk = countAll().counts
  const atHead = countAllAtRef('HEAD').counts
  // Only check when working tree has no unstaged edits to linted files (always true in CI).
  const dirty = execFileSync('git', ['status', '--porcelain', '--', 'web', 'ios', 'android', 'electron'], { encoding: 'utf8' }).trim()
  if (!dirty) assert.deepEqual(compare(disk, atHead), { up: [], down: [] })
})

test('CLI: countAllAtRef catches drift against a git base commit even when baseline is stale', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-design-lint-'))
  try {
    const git = (...args) => execFileSync('git', ['-C', dir, ...args], { stdio: 'ignore' })
    git('init', '-b', 'master')
    git('config', 'user.email', 'test@example.com')
    git('config', 'user.name', 'Test')
    fs.mkdirSync(path.join(dir, 'web'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'design'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'web/styles.css'), ':root { --ink: #111; }\n.a { color: var(--ink); }\n.b { color: var(--ink); }\n')
    fs.writeFileSync(path.join(dir, 'design/lint-baseline.json'), JSON.stringify({ 'web/styles.css': { 'styles-rule': 5 } }, null, 2) + '\n')
    git('add', '.')
    git('commit', '-m', 'base')
    const baseCounts = countAllAtRef('HEAD', dir).counts
    assert.deepEqual(baseCounts, { 'web/styles.css': { 'styles-rule': 2 } })
    // Adding a 3rd rule is still below stale baseline (5) but exceeds base (2) → caught!
    fs.writeFileSync(path.join(dir, 'web/styles.css'), ':root { --ink: #111; }\n.a { color: var(--ink); }\n.b { color: var(--ink); }\n.c { color: var(--ink); }\n')
    const nowCounts = countAll(dir).counts
    const cap = effectiveBaseline({ 'web/styles.css': { 'styles-rule': 5 } }, baseCounts)
    assert.equal(compare(nowCounts, cap).up.length, 1)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Reads web, iOS and Android files', () => {
  const files = listFiles()
  assert.ok(files.includes('web/styles.css'))
  assert.ok(files.some(f => f.startsWith('ios/') && f.endsWith('.swift')))
  assert.ok(files.some(f => f.startsWith('android/') && f.endsWith('.kt')))
  assert.ok(!files.some(f => /\.test\./.test(f)))
})

test('TSX: a <button> with a class of its own is button-raw (also over several lines); btn and icon-btn are not', () => {
  const tsx = [
    'const a = <button type="button" className="apps-act" onClick={go}>x</button>',
    'const b = <button',
    '  type="button"',
    '  className={on ? "on" : ""}',
    '  onClick={() => pick(1)}',
    '>x</button>',
    'const c = <button type="button" onClick={go}>plain</button>',
    'const d = <button type="button" className="btn sm" onClick={go}>x</button>',
    'const e = <span className="badge ok">Live</span>',
    'const f = <div className="mrow field-error">{error}</div>',
    'const g = <p className="notice danger">x</p>',
    'const h = <p className="field-errors-list">x</p>',
    'const j = <div className="side-row sel">x</div>',
  ].join('\n')
  assert.deepEqual(rules('web/x.tsx', tsx), ['button-raw', 'button-raw', 'btn-class', 'part-class', 'part-class', 'part-class', 'part-class'])
  assert.deepEqual(rules('web/ui/parts.tsx', tsx), [])
  assert.deepEqual(rules('web/x.tsx', '<span className="count strong">{n}</span>'), ['part-class'])
  assert.deepEqual(rules('web/x.tsx', '<Count n={n} tone="strong" />'), [])
})

test('CSS: all: unset, and every rule of web/styles.css counts as a styles-rule', () => {
  assert.deepEqual(rules('web/css/x.css', '.a { all: unset; cursor: pointer; }'), ['css-unset'])
  assert.deepEqual(rules('web/styles.css', '.a { color: var(--ink); }\n@media (x) { .a { color: var(--ink); } }\n.b, .c { color: var(--ink); }'), ['styles-rule', 'styles-rule'])
})

test('selector-dup: a selector ruled again elsewhere; @media, selector lists and allow lines are fine', async () => {
  const { duplicateSelectors } = await import('./design-lint.mjs')
  const texts = {
    'web/styles.css': '.a { color: red; }\n.b, .a { margin: 0; }\n@media (max-width: 9px) { .a { color: blue; } }\n',
    'web/css/x.css': '.a { padding: 0; }\n.c { padding: 0; }\n/* design-lint: allow reason */\n.c { margin: 0; }\n',
  }
  assert.deepEqual(duplicateSelectors(texts).map(x => `${x.file}:${x.line}`), ['web/css/x.css:1'])
})

test('TSX: a <Select> inside a <label> is a finding; next to its text it is not', () => {
  const tsx = [
    '<label className="row">',
    '  <span>Day</span>',
    '  <Select value={v} options={o} onChange={set} ariaLabel="Day" />',
    '</label>',
    '<div className="row">',
    '  <span>Day</span>',
    '  <Select value={v} options={o} onChange={set} ariaLabel="Day" />',
    '</div>',
    '<label>Name</label> <Select value={v} options={o} onChange={set} ariaLabel="Name" />',
    '<Select value={v} options={o} onChange={set} ariaLabel="Name" /> <label>Name</label>',
    '<label>Day <Select value={v} options={o} onChange={set} ariaLabel="Day" /></label>',
    '<label>A</label> <label>B <Select value={v} options={o} onChange={set} ariaLabel="B" /></label>',
    '<label>',
    '  <span>Day</span>',
    '</label> <Select value={v} options={o} onChange={set} ariaLabel="Day" />',
    '<label',
    '  className="row"',
    '>',
    '  <Select',
    '    value={v}',
    '  />',
    '</label>',
  ].join('\n')
  assert.deepEqual(
    lintText('web/x.tsx', tsx).map(x => `${x.rule}:${x.line}`),
    ['select-in-label:3', 'select-in-label:11', 'select-in-label:12', 'select-in-label:19'],
  )
})

test('CSS: a hover face on a toggle must leave the pressed one out', () => {
  const css = [
    '.chip-btn:hover { background: var(--surface-hover); }',
    '.chip-btn:hover:not(.on) { background: var(--surface-hover); }',
    '.x [aria-pressed]:hover:not([aria-pressed=true]) { color: var(--ink); }',
    '.chip-btn.on:hover { background: var(--line-soft); }',
    '.y [aria-pressed]:hover { color: var(--ink); }',
  ].join('\n')
  assert.deepEqual(rules('web/css/x.css', css), ['toggle-hover', 'toggle-hover'])
})

test('token-unknown skips the variables Radix and Tailwind set at run time', () => {
  const defined = new Set(['--ink'])
  assert.deepEqual(rules('web/x.tsx', '<div className="max-h-(--radix-select-content-available-height) text-(--ink)" />', defined), [])
  assert.deepEqual(rules('web/x.tsx', '<div className="text-(--nope)" />', defined), ['token-unknown'])
  assert.deepEqual(rules('web/x.tsx', 'if (--count <= 0) stop()', defined), [])
})

test('control-raw: native fields, dropdowns, details and hand-made scrims outside the parts', () => {
  const tsx = [
    '<input value={v} onChange={set} />',
    '<input type="file" onChange={pick} />',
    '<input type="range" min={0} max={9} />',
    '<textarea value={v} />',
    '<select value={v}>',
    '<details open>',
    '<div className="scrim" onMouseDown={close}>',
    '<Input value={v} onChange={set} />',
  ].join('\n')
  assert.deepEqual(rules('web/x.tsx', tsx), ['control-raw', 'control-raw', 'control-raw', 'control-raw', 'control-raw'])
  assert.deepEqual(rules('web/components/ui/input.tsx', '<input data-slot="input" />'), [])
})

test('spinner: no turning spinners, in CSS or in a class', () => {
  assert.deepEqual(rules('web/css/x.css', '@keyframes rot { to { transform: rotate(360deg); } }'), ['spinner'])
  assert.deepEqual(rules('web/x.tsx', '<span className="spin sm" />\n<Shimmer>Checking…</Shimmer>'), ['spinner'])
})

test('loading-static: empty Suspense fallbacks and static loading text are findings; Shimmer and Skeleton are not', () => {
  const bad = [
    '<Suspense fallback={null}><Page /></Suspense>',
    '<Suspense fallback={<div className="lazy-page" aria-busy="true" />}><Page /></Suspense>',
    '<p className="muted">{tr("Loading…")}</p>',
    '<li className="fv-wait">{tr("Searching…")}</li>',
    '<SetRow label={tr("Loading…")} />',
    '<Badge>{tr("Checking…")}</Badge>',
  ].join('\n')
  assert.deepEqual(rules('web/x.tsx', bad), ['loading-static', 'loading-static', 'loading-static', 'loading-static', 'loading-static', 'loading-static'])
  const good = [
    '<Suspense fallback={<PageSkeleton />}><Page /></Suspense>',
    '<p className="muted"><Shimmer>{tr("Loading…")}</Shimmer></p>',
    '<span className="td-shimmer-text">{tr("Loading…")}</span>',
    '<Badge><Shimmer>{tr("Checking…")}</Shimmer></Badge>',
    '<SkeletonRows rows={3} label={tr("Loading…")} />',
  ].join('\n')
  assert.deepEqual(rules('web/x.tsx', good), [])
})

test('CSS: selector-slow flags tags and * next to sibling combinators and positional pseudo-classes without a class', () => {
  for (const bad of ['.ib-stack > * + *', '.a span + span', '.mgroup > div + div > .mrow:first-child', '.x h2 + .hint', '.a > .b ~ section', '.skeleton-lines div:nth-child(2)', '.a > :nth-child(2)', '.list li:last-of-type', '.a, .b i:nth-child(3n + 1)'])
    assert.equal(slowSelector(bad), true, bad)
  for (const ok of ['.ib-stack > .ib-item + .ib-item', '.a > span:not(:first-child)', '.mrow + .mrow', '.skeleton-line.w80', '.vbar:nth-child(3n)', '.a > :is(.b, .c) + .d', '.x:not(:first-child)', 'li[data-x]:nth-child(2)', '.a > :first-child', '.tp-row:hover + .tp-row'])
    assert.equal(slowSelector(ok), false, ok)
  assert.deepEqual(rules('web/css/x.css', '.a span + span { color: inherit; }'), ['selector-slow'])
  assert.deepEqual(rules('web/css/x.css', '.a > span:not(:first-child) { color: inherit; }'), [])
})

test('spinner and loading-static on the phones and the desktop app pages: one shimmer everywhere', () => {
  // iPhone: an indeterminate ProgressView is a spinner; a determinate one (value:) is progress.
  assert.deepEqual(rules('ios/Taskdesk/X.swift', 'ProgressView()\nProgressView().controlSize(.small)\nProgressView(value: 0.4)\nProgressView(tr("Loading…"))'), ['spinner', 'spinner', 'spinner'])
  assert.deepEqual(rules('ios/Taskdesk/X.swift', 'Text(tr("Loading…")).foregroundStyle(.secondary)\nShimmerText(tr("Loading…"))\nText(tr("Connecting…")).shimmer()'), ['loading-static'])
  // Android: indeterminate indicators are spinners; with progress = they show a real value.
  assert.deepEqual(rules('android/app/X.kt', 'CircularProgressIndicator(Modifier.size(20.dp))\nLinearProgressIndicator(progress = { p })\nLinearProgressIndicator()'), ['spinner', 'spinner'])
  assert.deepEqual(rules('android/app/X.kt', 'Text(tr("Loading…"), color = p.inkMuted)\nShimmerText(tr("Loading…"))'), ['loading-static'])
  // The desktop app's own pages and the boot page: only a turning spinner counts.
  assert.deepEqual(rules('electron/x.cjs', "const css = `.spin { animation: spin .8s } @keyframes spin { to { transform:rotate(360deg) } }`"), ['spinner'])
  assert.deepEqual(rules('electron/x.cjs', "const css = `.shim { animation: shim 1.6s linear infinite }`; button.className = 'btn'"), [])
})
