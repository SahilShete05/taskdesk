import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, TOKENS, CSS_OUT, SWIFT, KOTLIN, renderCss, readSwift, readKotlin, parity } from './tokens.mjs'

const tokens = JSON.parse(fs.readFileSync(path.join(ROOT, TOKENS), 'utf8'))

test('web/tokens.css is generated from design/tokens.json', () => {
  assert.equal(fs.readFileSync(path.join(ROOT, CSS_OUT), 'utf8'), renderCss(tokens))
})

test('renderCss: light and static in :root, dark under data-theme="dark"', () => {
  const css = renderCss({ theme: { ink: { light: '#000', dark: '#fff' } }, static: { 'fs-sm': '13px' }, mobile: {} })
  assert.match(css, /:root \{\n {2}--ink: #000;\n {2}--fs-sm: 13px;/)
  assert.match(css, /:root:where\(\[data-theme="dark"\]\) \{\n {2}--ink: #fff;/)
})

test('readSwift and readKotlin read the phone palettes', () => {
  assert.deepEqual(readSwift('static let ink = Color(hex: 0x1C1917, dark: 0xECE9E4)'), { ink: { light: '#1c1917', dark: '#ece9e4' } })
  const kt = 'private val Light = Palette(\n    ink = Color(0xFF1C1917),\n)\nprivate val Dark = Palette(\n    ink = Color(0xFFECE9E4),\n)'
  assert.deepEqual(readKotlin(kt), { ink: { light: '#1c1917', dark: '#ece9e4' } })
})

test('parity: a phone value must match the web or be named with a why', () => {
  const t = { theme: { ink: { light: '#000000', dark: '#ffffff' } }, static: {}, mobile: { ink: { ios: 'ink', android: 'ink' } } }
  const same = { ink: { light: '#000000', dark: '#ffffff' } }
  assert.deepEqual(parity(t, same, same), [])
  const off = { ink: { light: '#111111', dark: '#ffffff' } }
  assert.equal(parity(t, off, same).length, 1)
  t.mobile.ink = { ios: 'ink', android: 'ink', light: '#111111', dark: '#ffffff' }
  assert.deepEqual(parity(t, off, off), ['tokens.json: mobile.ink differs from the web without a "why"'])
  t.mobile.ink.why = 'reason'
  assert.deepEqual(parity(t, off, off), [])
})

test('the real phone palettes match design/tokens.json', () => {
  const swift = readSwift(fs.readFileSync(path.join(ROOT, SWIFT), 'utf8'))
  const kotlin = readKotlin(fs.readFileSync(path.join(ROOT, KOTLIN), 'utf8'))
  assert.ok(Object.keys(swift).length > 10 && Object.keys(kotlin).length > 10)
  assert.deepEqual(parity(tokens, swift, kotlin), [])
})
