#!/usr/bin/env node
// Design tokens: design/tokens.json is the one source of Taskdesk's colors, sizes, radii, type, layers and motion.
//
//   node scripts/tokens.mjs           write web/tokens.css from design/tokens.json
//   node scripts/tokens.mjs --check   CI (pnpm design:check): web/tokens.css is up to date, and the phone apps'
//                                     palettes (ios/Taskdesk/Theme.swift, android/…/ui/Theme.kt) have the same
//                                     values as the web, or a difference the JSON names with its reason
//   node scripts/tokens.mjs --accept-mobile   record today's phone values as named differences (then write why)
//
// tokens.json: `theme` (a light and a dark value), `static` (one value), `mobile` (web token → the phone palettes'
// names, and `light`/`dark`/`why` where the phones knowingly differ).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const TOKENS = 'design/tokens.json'
export const CSS_OUT = 'web/tokens.css'
export const SWIFT = 'ios/Taskdesk/Theme.swift'
export const KOTLIN = 'android/app/src/main/java/dev/taskdesk/mobile/ui/Theme.kt'

const line = (vars, indent) => {
  // Group by the name's first part, one line per group, like the hand-written block was.
  const groups = []
  for (const [k, v] of vars) {
    const g = k.split('-')[0]
    const last = groups[groups.length - 1]
    if (last && last.g === g) last.items.push([k, v])
    else groups.push({ g, items: [[k, v]] })
  }
  return groups.map(({ items }) => indent + items.map(([k, v]) => `--${k}: ${v};`).join(' ')).join('\n')
}

/** web/tokens.css from the tokens. */
export function renderCss(t) {
  const light = [...Object.entries(t.theme).map(([k, v]) => [k, v.light]), ...Object.entries(t.static)]
  const dark = Object.entries(t.theme).map(([k, v]) => [k, v.dark])
  return [
    '/* Generated from design/tokens.json by scripts/tokens.mjs: do not edit here (CI checks it). */',
    ':root {',
    line(light, '  '),
    '  color-scheme: light;',
    '}',
    '/* Dark: <html data-theme="dark"> (web/theme.ts: the Appearance choice or the system). :where keeps the weight of :root. */',
    ':root:where([data-theme="dark"]) {',
    line(dark, '  '),
    '  color-scheme: dark;',
    '}',
    '',
  ].join('\n')
}

const hex = n => '#' + n.toLowerCase().padStart(6, '0').slice(-6)

/** Theme.swift: `static let name = Color(hex: 0xRRGGBB, dark: 0xRRGGBB)` in `enum Palette`. */
export function readSwift(text) {
  const out = {}
  for (const m of text.matchAll(/static let (\w+) = Color\(hex: 0x([0-9A-Fa-f]{6}), dark: 0x([0-9A-Fa-f]{6})\)/g)) out[m[1]] = { light: hex(m[2]), dark: hex(m[3]) }
  return out
}

/** Theme.kt: `private val Light = Palette(name = Color(0xAARRGGBB), …)` and the same for Dark. */
export function readKotlin(text) {
  const out = {}
  for (const mode of ['Light', 'Dark']) {
    const block = new RegExp(`val ${mode} = Palette\\(([\\s\\S]*?)\\n\\)`).exec(text)?.[1] ?? ''
    for (const m of block.matchAll(/(\w+) = Color\(0x[0-9A-Fa-f]{2}([0-9A-Fa-f]{6})\)/g)) (out[m[1]] ??= {})[mode.toLowerCase()] = hex(m[2])
  }
  return out
}

/** Differences between the phones and the web that the JSON does not name (or names wrongly). */
export function parity(t, swift, kotlin) {
  const issues = []
  for (const [token, m] of Object.entries(t.mobile)) {
    const web = t.theme[token] ?? { light: t.static[token], dark: t.static[token] }
    const want = { light: (m.light ?? web.light)?.toLowerCase(), dark: (m.dark ?? web.dark)?.toLowerCase() }
    for (const [app, name, pal] of [['ios', m.ios, swift], ['android', m.android, kotlin]]) {
      if (!name) continue
      const got = pal[name]
      if (!got) { issues.push(`${app}: ${name} (token ${token}) is missing from its palette`); continue }
      for (const mode of ['light', 'dark']) {
        if (got[mode] !== want[mode]) issues.push(`${app}: ${name} ${mode} is ${got[mode]}, the token ${token} says ${want[mode]}${m[mode] ? ' (named phone value)' : ''}`)
      }
    }
    if ((m.light || m.dark) && !m.why) issues.push(`tokens.json: mobile.${token} differs from the web without a "why"`)
  }
  return issues
}

const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8')

function main(argv) {
  const t = JSON.parse(read(TOKENS))
  const css = renderCss(t)
  if (argv.includes('--accept-mobile')) {
    const swift = readSwift(read(SWIFT)), kotlin = readKotlin(read(KOTLIN))
    for (const [token, m] of Object.entries(t.mobile)) {
      const web = t.theme[token]
      const got = (m.ios && swift[m.ios]) || (m.android && kotlin[m.android])
      if (!got || !web) continue
      if (got.light !== web.light.toLowerCase() || got.dark !== web.dark.toLowerCase()) Object.assign(m, { light: got.light, dark: got.dark, why: m.why ?? 'TODO: why' })
    }
    fs.writeFileSync(path.join(ROOT, TOKENS), JSON.stringify(t, null, 2) + '\n')
    console.log('tokens: phone values recorded in design/tokens.json; write each "why".')
    return 0
  }
  if (argv.includes('--check')) {
    const problems = []
    if (!fs.existsSync(path.join(ROOT, CSS_OUT)) || read(CSS_OUT) !== css) problems.push(`${CSS_OUT} is not up to date: run node scripts/tokens.mjs`)
    problems.push(...parity(t, readSwift(read(SWIFT)), readKotlin(read(KOTLIN))))
    if (problems.length) {
      console.error('tokens: the platforms differ from design/tokens.json:\n' + problems.map(p => '  ' + p).join('\n'))
      return 1
    }
    const named = Object.values(t.mobile).filter(m => m.light || m.dark).length
    console.log(`tokens: ok (web, iOS and Android match design/tokens.json; ${named} named phone difference(s)).`)
    return 0
  }
  fs.writeFileSync(path.join(ROOT, CSS_OUT), css)
  console.log(`tokens: wrote ${CSS_OUT}`)
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)))
