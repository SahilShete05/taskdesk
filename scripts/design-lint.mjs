#!/usr/bin/env node
// design-lint: keeps every screen of Taskdesk on the design system (docs/ui.md).
// It reads the web UI (web/**/*.tsx, web/styles.css, web/css/*.css, web/index.html), the phone apps (ios/**/*.swift,
// android/**/*.kt) and the desktop app's own pages (electron/*.cjs, *.html; there only `spinner`) and reports values that bypass the tokens and shared parts:
//
//   color-raw       a hex, rgb() or hsl() color outside the token files (CSS :root blocks, Theme.swift, Theme.kt)
//   font-size-raw   a CSS font-size that is not a var(--fs-*) token
//   radius-raw      a CSS border-radius in px that is not a var(--radius-*) token (0, 50 %, 999px pills are fine)
//   z-index-raw     a CSS z-index of 10 or more instead of a var(--z-*) layer (0-9 order things inside one part)
//   inline-style    a React style={{…}} with a fixed color, size, radius or layer (dynamic values are fine)
//   svg-inline      an <svg> outside web/icons.tsx and the brand logo files
//   dialog-raw      role="dialog" outside the shared parts (web/ui.tsx, web/ui/)
//   menu-raw        role="menu" outside the shared parts: a popover menu of its own instead of <Menu>
//   kbd-raw         a <kbd> outside the shared parts instead of <Kbd> (<Kbd hint> in a control, so the key cap is not
//                   read as part of its name; the control gives the key in aria-keyshortcuts, web/keys.ts ariaKeys)
//   btn-class       a hand-written className="btn …" or "icon-btn" instead of <Button>/<IconButton> (web/ui.tsx)
//   button-raw      a <button> with a class of its own (not btn/icon-btn): a one-off button beside the shared ones
//   part-class      a hand-written class of a shared part that has a component ("count" → <Count>, "badge" → <Badge>, "notice"/"field-error" → <Notice>, "dot" → <Dot>, "progress" → <Progress>, "empty" → <Empty>, "seg" → <Segmented>, "chip-btn" → <Chip>, "menu"/"menu-sep" → <Menu>/<MenuSep>, "side-row" → <SidebarRow>)
//   css-unset       `all: unset` in CSS: a control rebuilt from nothing instead of a shared part
//   selector-dup    a CSS selector given a rule again in another place (outside @media/@supports): one definition each
//   styles-rule     a rule in web/styles.css: new CSS goes into its own file in web/css/ (the count only falls)
//   token-unknown   var(--name) of a custom property no file defines (a typo or a token that never existed)
//   select-in-label a <Select> inside a <label>: a click anywhere on the label's row would open it (a label forwards
//                   clicks to its control); put the text next to it and name it with ariaLabel
//   control-raw     a native <input> (text-like), <textarea>, <select>, <details> or a hand-made scrim outside the
//                   shared parts: use Input, Textarea, Select, Collapsible, Dialog (web/ui.tsx, web/components/ui/)
//   spinner         a turning spinner (a keyframe to rotate(360deg), a `spin` class; on the phones an indeterminate
//                   ProgressView, CircularProgressIndicator or LinearProgressIndicator): waiting is a shimmer
//                   (web: Skeleton, Shimmer, <Button busy> in web/css/motion.css; iPhone: Loading.swift; Android: Loading.kt)
//   loading-static  an un-animated loading state: <Suspense> with fallback={null}/false/empty element, or static
//                   "Loading…" / "Checking…" / "Connecting…" / "Searching…" / "Starting…" text without Shimmer/Skeleton
//                   (on the phones a Text(tr("Loading…")) without ShimmerText / .shimmer())
//   skeleton-legacy a legacy hand-rolled shimmer class (.skeleton-rows, .skeleton-lines, .skeleton-line,
//                   .skeleton-drawer, .skel-line, .skel-bar) instead of <Skeleton> / web/skeletons.tsx
//   selector-slow   a CSS selector the browser must check against every element of a tag (or all of them) and that
//                   marks their parents: a bare tag or `*` next to `+`/`~` (`span + span`, `> * + *`), or :nth-*/:*-of-type
//                   on a compound without a class, id or attribute (`div:nth-child(2)`). Then every row added to a long
//                   chat restyled all the other rows (~10-17 ms per live event); put a class on the element instead
//   prominent-raw   SwiftUI's `.borderedProminent` on the iPhone: its label is always white, and the app's tint
//                   (Palette.ink) is near white in dark mode, so the text vanished; use InkButtonStyle (Theme.swift)
//   toolbar-button  a styled/filled button inside a phone navigation bar (iPhone: `.buttonStyle(…)` inside `.toolbar`
//                   or `ToolbarItem`, where iOS 26 already wraps every item in Liquid Glass chrome and a filled style
//                   draws a button inside a pill; Android: `Button`/`FilledTonalButton`/`ElevatedButton`/`OutlinedButton`
//                   inside `TopAppBar`/`ColumnPage` `actions`, where `TextButton`/`IconButton` belong)
//   toggle-hover    a :hover rule on a toggle (.chip-btn, [aria-pressed]) that does not leave the pressed one out
//                   (:not(.on) / :not([aria-pressed=true])): the hover face must never make an off toggle look on
//
// Today's findings are counted per file and rule in design/lint-baseline.json. The check fails when a count goes
// up (new drift) relative to both the baseline file and the git base commit (`min(baseline, base)`), so counts
// never creep back up even before the baseline file is resynced. Counts going down pass without requiring a baseline
// edit in every PR (which caused merge-queue conflicts on shared counters like `web/styles.css:styles-rule`).
// `--update` writes the baseline; `--strict` also fails when counts go down. A line with `design-lint: allow <reason>`
// (on it or the line above) is skipped.
//
//   node scripts/design-lint.mjs [--base <ref>]   check (CI: pnpm design:check)
//   node scripts/design-lint.mjs --update         write design/lint-baseline.json
//   node scripts/design-lint.mjs --list           print every finding with its line
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const BASELINE = 'design/lint-baseline.json'
const ALLOW = /design-lint:\s*allow\s+\S/i

/** Files whose job is to hold raw values: the token files and brand artwork. Rule → path patterns. */
export const EXEMPT = {
  'color-raw': [/^web\/icons\.tsx$/, /^web\/Logo\.tsx$/, /^web\/pwapps\.tsx$/, /^web\/tokens\.css$/, /\/Theme\.swift$/, /\/Tokens\.swift$/, /\/Theme\.kt$/, /\/Tokens\.kt$/],
  'svg-inline': [/^web\/icons\.tsx$/, /^web\/Logo\.tsx$/, /^web\/pwapps\.tsx$/],
  'dialog-raw': [/^web\/ui\.tsx$/, /^web\/ui\//, /^web\/surface\.tsx$/],
  'menu-raw': [/^web\/ui\.tsx$/, /^web\/ui\//],
  'kbd-raw': [/^web\/ui\/parts\.tsx$/, /^web\/components\/ui\/dropdown-menu\.tsx$/],
  'btn-class': [/^web\/ui\.tsx$/, /^web\/ui\//],
  'button-raw': [/^web\/ui\.tsx$/, /^web\/ui\//, /^web\/surface\.tsx$/],
  'control-raw': [/^web\/ui\.tsx$/, /^web\/ui\//, /^web\/surface\.tsx$/, /^web\/components\/ui\//],
  'part-class': [/^web\/ui\.tsx$/, /^web\/ui\//, /^web\/DesignGallery\.tsx$/],
}

/** Rules that only count (one finding per CSS rule): left out of --list unless --all. */
const QUIET = new Set(['styles-rule'])

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/
const CSS_FN_COLOR = /\b(?:rgba?|hsla?)\(\s*(?!var\()[0-9.]/
const SWIFT_COLOR = /\b(?:Color|UIColor)\(\s*(?:red:|hex:|white:|\.sRGB|"#|0x)/
const KT_COLOR = /\bColor\(\s*0x[0-9A-Fa-f]+/
const INLINE_STYLE = /\b(?:fontSize|zIndex|borderRadius|color|background|backgroundColor|borderColor)\s*:\s*(?:\d|["'`]\s*(?:#|rgb|hsl|\d))/

const exempt = (rule, file) => (EXEMPT[rule] || []).some(re => re.test(file))
const allowed = (lines, i) => ALLOW.test(lines[i]) || (i > 0 && ALLOW.test(lines[i - 1]))

/** Strip comments but keep line numbers (block comments become blank lines of the same count). */
function stripComments(text, kind) {
  let out = text.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
  if (kind !== 'css') out = out.split('\n').map(l => l.replace(/(^|[^:"'`\\])\/\/(?!\s*design-lint).*$/, '$1')).join('\n')
  return out
}

/** CSS: which lines sit inside a `:root { … }` block (also inside @media), where tokens are defined. */
function rootLines(lines) {
  const inside = new Set()
  let depth = 0, rootDepth = -1, sel = ''
  lines.forEach((line, i) => {
    if (rootDepth > 0) inside.add(i)
    for (const ch of line + '\n') {
      if (ch === '{') {
        depth++
        if (rootDepth < 0 && /(^|,)\s*:root\s*$/.test(sel.trim())) { rootDepth = depth; inside.add(i) }
        sel = ''
      } else if (ch === '}') {
        if (depth === rootDepth) rootDepth = -1
        depth--; sel = ''
      } else if (ch === ';') sel = ''
      else sel += ch
    }
    if (rootDepth > 0) inside.add(i)
  })
  return inside
}

/** The CSS rules of a file at the top level (not inside @media, @supports, @keyframes or :root): [{ sel, line }],
 *  one entry per selector of a selector list (`list`: it was part of one), whitespace folded. */
export function topRules(lines) {
  const out = []
  let depth = 0, sel = '', start = -1
  lines.forEach((line, i) => {
    for (const ch of line + '\n') {
      if (ch === '{') {
        const t = sel.trim()
        if (depth === 0 && t && !t.startsWith('@') && !/(^|,)\s*:root\s*$/.test(t))
          for (const one of t.split(',')) out.push({ sel: one.trim().replace(/\s+/g, ' '), line: start < 0 ? i : start, list: t.includes(',') })
        depth++; sel = ''; start = -1
      } else if (ch === '}') { depth = Math.max(0, depth - 1); sel = ''; start = -1 }
      else if (ch === ';') { sel = ''; start = -1 }
      else { if (start < 0 && ch.trim()) start = i; sel += ch }
    }
  })
  return out
}

const POSITIONAL = /:(?:nth-child|nth-last-child|nth-of-type|nth-last-of-type|first-of-type|last-of-type|only-of-type)\b/
/** The compounds of one selector and the combinator before each (' ', '>', '+', '~'), outside parentheses. */
function compounds(sel) {
  const out = []
  let cur = '', comb = '', depth = 0, pending = ''
  const push = () => { if (cur.trim()) { out.push({ comb: pending || comb, text: cur.trim() }); comb = ''; pending = '' } cur = '' }
  for (const ch of sel) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (depth === 0 && /[\s>+~]/.test(ch)) { if (cur.trim()) push(); if (ch !== ' ' && ch !== '\t' && ch !== '\n') pending = ch; else if (!pending) comb = ' '; continue }
    cur += ch
  }
  push()
  return out
}
/** A compound the browser can only look up by tag or not at all: no class, id or attribute (:is/:where count by their
 *  contents; :not, :has and the positional pseudo-classes do not). */
const keyless = (c) => !/[.#[]/.test(c.replace(/:(?:is|where)\(((?:[^()]|\([^()]*\))*)\)/g, ' $1 ').replace(/::?[\w-]+(?:\((?:[^()]|\([^()]*\))*\))?/g, ''))
/** Whether a selector list has a selector-slow part. */
export function slowSelector(list) {
  return list.split(',').some((sel) => {
    const cs = compounds(sel)
    return cs.some((c, i) => ((c.comb === '+' || c.comb === '~') && (keyless(c.text) || keyless(cs[i - 1]?.text ?? '*'))) || (POSITIONAL.test(c.text.replace(/:(?:not|has)\((?:[^()]|\([^()]*\))*\)/g, '')) && keyless(c.text)))
  })
}

/** A plain Text of a phone app that says it waits ("Loading…", "Connecting…"): it must shimmer (ShimmerText). */
const PHONE_WAIT_TEXT = /\bText\(\s*tr\(\s*"(?:Loading|Searching|Checking|Connecting|Starting|Fetching)[^"]*…"/

/** Which lines sit inside a `{ … }` block whose opening matches `startRe` (strings ignored for brace depth). */
function blockLines(lines, startRe) {
  const inside = new Set()
  let depth = 0, blockDepth = -1, pending = false
  lines.forEach((line, i) => {
    const clean = line.replace(/"(?:\\.|[^"\\])*"/g, '""')
    const trigger = blockDepth < 0 && !pending ? clean.search(startRe) : -1
    if (blockDepth > 0) inside.add(i)
    for (let k = 0; k < clean.length; k++) {
      if (k === trigger) pending = true
      const ch = clean[k]
      if (ch === '{') {
        depth++
        if (blockDepth < 0 && pending) { blockDepth = depth; pending = false; inside.add(i) }
      } else if (ch === '}') {
        if (depth === blockDepth) blockDepth = -1
        depth = Math.max(0, depth - 1)
      }
    }
    if (blockDepth > 0) inside.add(i)
  })
  return inside
}

/** Findings of one file: [{ rule, line, text }]. `file` is the repo-relative path with forward slashes. */
export function lintText(file, text, defined = null) {
  const ext = path.extname(file)
  const kind = ext === '.css' ? 'css' : ext === '.swift' ? 'swift' : ext === '.kt' ? 'kt' : ext === '.cjs' || ext === '.html' ? 'page' : 'tsx'
  const raw = text.split('\n')
  const lines = stripComments(text, kind).split('\n')
  const roots = kind === 'css' ? rootLines(lines) : new Set()
  const swiftToolbar = kind === 'swift' ? blockLines(lines, /\.toolbar\s*\{|@ToolbarContentBuilder\b|\bToolbarItem(?:Group)?\b[^{]*\{/) : new Set()
  const ktTopActions = kind === 'kt' ? blockLines(lines, /\bactions\s*=\s*\{/) : new Set()
  const out = []
  let labelOpen = false
  const hit = (rule, i) => { if (!exempt(rule, file) && !allowed(raw, i)) out.push({ rule, line: i + 1, text: raw[i].trim().slice(0, 160) }) }
  lines.forEach((l, i) => {
    if (defined && (kind === 'css' || kind === 'tsx')) {
      for (const m of l.matchAll(/(?:var\(\s*|[\w\]]-\()(--[\w-]+)/g)) if (!m[1].startsWith('--radix-') && !m[1].startsWith('--tw-') && !defined.has(m[1])) { hit('token-unknown', i); break }
    }
    if (kind === 'css') {
      if (roots.has(i)) return
      // url(#id) and data: images are not colors.
      const noUrl = l.replace(/url\([^)]*\)/g, '')
      if (HEX.test(noUrl) || CSS_FN_COLOR.test(noUrl)) hit('color-raw', i)
      const fs = /(?:^|[;{\s])font-size\s*:\s*([^;}]+)/.exec(l)
      if (fs && !/^\s*(var\(--fs-|inherit|1em|100%|unset|initial|0\s*$)/.test(fs[1])) hit('font-size-raw', i)
      const fnt = /(?:^|[;{\s])font\s*:\s*([^;}]+)/.exec(l)
      if (fnt && /\d+px/.test(fnt[1])) hit('font-size-raw', i)
      const rad = /(?:^|[;{\s])border(?:-(?:top|bottom)-(?:left|right))?-radius\s*:\s*([^;}]+)/.exec(l)
      if (rad && /(?<![\w-])(?!0px)[1-9]\d*(?:\.\d+)?px/.test(rad[1]) && !/^\s*(?:999|9999)px\s*$/.test(rad[1])) hit('radius-raw', i)
      const z = /(?:^|[;{\s])z-index\s*:\s*(-?\d+)/.exec(l)
      if (z && Math.abs(Number(z[1])) >= 10) hit('z-index-raw', i)
      if (/(?:^|[;{\s])all\s*:\s*unset/.test(l)) hit('css-unset', i)
      if (/rotate\(\s*(?:360deg|1turn)\s*\)/.test(l)) hit('spinner', i)
      if (/\.(?:skeleton-rows|skeleton-lines|skeleton-line|skeleton-drawer|skel-line|skel-bar)\b/.test(l)) hit('skeleton-legacy', i)
      // Every selector of the rule on this line that hovers a toggle must leave the pressed state out.
      const sel = /^([^{}]*)\{/.exec(l)?.[1]
      if (sel && !/^\s*@/.test(sel) && slowSelector(sel)) hit('selector-slow', i)
      if (sel && sel.split(',').some((x) => /(?:\.chip-btn|\[aria-pressed\])[^\s,>+~]*:hover/.test(x) && !/:not\((?:\.on|\[aria-pressed=["']?true["']?\]|\[data-state=["']?on["']?\])\)/.test(x) && !/(?:\.on|\[aria-pressed=["']?true["']?\]|\[data-state=["']?on["']?\])(?![\w-])/.test(x.replace(/:not\([^)]*\)/g, '')))) hit('toggle-hover', i)
    } else if (kind === 'tsx') {
      // Inside an open <label …> (up to its </label>), a <Select is a dropdown the whole row opens.
      let selectInLabel = false
      for (const m of l.matchAll(/<label(?=[\s>]|$)|<\/label>|<Select(?=[\s>/]|$)/g)) {
        if (m[0].startsWith('</')) labelOpen = false
        else if (m[0].startsWith('<label')) labelOpen = true
        else if (labelOpen) selectInLabel = true
      }
      if (selectInLabel) hit('select-in-label', i)
      if (HEX.test(l.replace(/href=["'][^"']*["']|#\/[\w/-]+|url\(#[^)]*\)/g, '')) || CSS_FN_COLOR.test(l)) hit('color-raw', i)
      if (/style=\{\{/.test(l) && INLINE_STYLE.test(l.slice(l.indexOf('style={{')))) hit('inline-style', i)
      if (/<svg[\s>]/.test(l)) hit('svg-inline', i)
      if (/role=["']dialog["']/.test(l)) hit('dialog-raw', i)
      if (/className=["'`{][^"'`}]*\bspin\b/.test(l) || /<Spinner\b/.test(l)) hit('spinner', i)
      // Every loading state must be animated with a shimmer (docs/ui.md, "Loading and motion").
      if (/<Suspense\b/.test(l) && (/fallback=\{\s*(?:null|false|<\s*><\/\s*>)\s*\}/.test(l) || (/fallback=\{\s*<(?:div|span)\b[^>]*\/>\s*\}/.test(l) && !/td-shimmer/.test(l)))) hit('loading-static', i)
      if (/<(p|li|span|div|small|b)\b[^>]*>\s*\{(?:tr|t)\(\s*["'`](?:Loading|Searching|Checking|Connecting|Starting|Fetching)[^"'`]*…["'`]\s*\)\s*\}\s*<\/\1>/.test(l) && !/td-shimmer/.test(l)) hit('loading-static', i)
      if (/<SetRow\b[^>]*label=\{\s*(?:tr|t)\(\s*["'`]Loading[^"'`]*["'`]\s*\)\s*\}/.test(l)) hit('loading-static', i)
      if (/<Badge\b[^>]*>\s*\{(?:tr|t)\(\s*["'`](?:Checking|Connecting|Loading|Starting)[^"'`]*…["'`]\s*\)\s*\}\s*<\/Badge>/.test(l)) hit('loading-static', i)
      // File pickers, sliders, colour wells and hidden fields have no shadcn part: they may stay native.
      if (/<(?:textarea|select|details)[\s>]/.test(l) || (/<input\b/.test(l) && !/type=["'](?:file|range|color|hidden)["']/.test(l)) || /className=["'`]scrim[\s"'`]/.test(l)) hit('control-raw', i)
      if (/role=["']menu["']/.test(l)) hit('menu-raw', i)
      if (/<kbd[\s>]/.test(l)) hit('kbd-raw', i)
      if (/className=(?:["']|\{\s*`|\{\s*["'])(?:[^"'`]*\s)?(?:btn|icon-btn)(?=[\s"'`$])/.test(l)) hit('btn-class', i)
      if (/<button\b/.test(l)) {
        // The tag may run over several lines: read up to its end (a `>` that is not part of `=>`).
        let tag = l.slice(l.search(/<button\b/))
        for (let k = i + 1; k < Math.min(lines.length, i + 12) && !/(?<!=)>/.test(tag.replace(/<button/, '')); k++) tag += ' ' + lines[k]
        const cls = /className=(\{[^}]*\}|["'][^"']*["'])/.exec(tag)
        if (cls && !/(?:^|[\s"'`{])(?:btn|icon-btn)(?=[\s"'`$}])/.test(cls[1])) hit('button-raw', i)
      }
      if (/className=(?:["']|\{\s*`|\{\s*["'])(?:[^"'`]*\s)?(count|badge|notice|field-error|dot|progress|empty|seg|chip-btn|menu|menu-sep|side-row)(?=[\s"'`$])/.test(l)) hit('part-class', i)
    } else if (kind === 'page') {
      // The desktop app's own pages and web/index.html (their CSS sits in a template string): only the loading rule.
      if (/rotate\(\s*(?:360deg|1turn)\s*\)/.test(l)) hit('spinner', i)
      if (/\.(?:skeleton-rows|skeleton-lines|skeleton-line|skeleton-drawer|skel-line|skel-bar)\b/.test(l)) hit('skeleton-legacy', i)
    } else if (kind === 'swift') {
      if (SWIFT_COLOR.test(l)) hit('color-raw', i)
      if (/\.borderedProminent\b/.test(l)) hit('prominent-raw', i)
      if (swiftToolbar.has(i) && /\.buttonStyle\s*\(/.test(l)) hit('toolbar-button', i)
      // Waiting is a shimmer on the phones too (Loading.swift): no indeterminate ProgressView, no plain "Loading…".
      if (/\bProgressView\b(?!\s*\(\s*value\s*:)/.test(l) && !/\bstruct\s+ProgressView\b/.test(l)) hit('spinner', i)
      if (PHONE_WAIT_TEXT.test(l) && !/shimmer|ShimmerText|\.busy\(/.test(l)) hit('loading-static', i)
    } else if (kind === 'kt') {
      if (KT_COLOR.test(l)) hit('color-raw', i)
      if (ktTopActions.has(i) && /\b(?:Button|FilledTonalButton|ElevatedButton|OutlinedButton)\s*\(/.test(l)) hit('toolbar-button', i)
      // Waiting is a shimmer on the phones too (Loading.kt): no indeterminate progress indicator, no plain "Loading…".
      if (/\b(?:CircularProgressIndicator|LinearProgressIndicator)\s*\(/.test(l) && !/progress\s*=/.test(l)) hit('spinner', i)
      if (PHONE_WAIT_TEXT.test(l) && !/shimmer|ShimmerText|\.busy\(/.test(l)) hit('loading-static', i)
    }
  })
  if (file === 'web/styles.css') {
    const seen = new Set()
    for (const r of topRules(lines)) if (!seen.has(r.line)) { seen.add(r.line); hit('styles-rule', r.line) }
  }
  return out
}

/** selector-dup across the CSS files: every rule of a selector after its first one (files in name order, styles.css
 *  first). Returns [{ file, rule, line, text }]. */
export function duplicateSelectors(texts) {
  const files = Object.keys(texts).filter(f => f.endsWith('.css')).sort((a, b) => (a === 'web/styles.css' ? -1 : b === 'web/styles.css' ? 1 : a.localeCompare(b)))
  const first = new Map(), out = []
  for (const f of files) {
    const raw = texts[f].split('\n')
    const lines = stripComments(texts[f], 'css').split('\n')
    for (const r of topRules(lines)) {
      if (r.list) continue // a shared rule for several selectors (.a, .b { … }) is fine CSS
      if (!first.has(r.sel)) { first.set(r.sel, `${f}:${r.line + 1}`); continue }
      if (allowed(raw, r.line)) continue
      out.push({ file: f, rule: 'selector-dup', line: r.line + 1, text: `${r.sel} (first at ${first.get(r.sel)})` })
    }
  }
  return out
}

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.gradle', 'public'])

/** Whether a repo-relative path (forward slashes) is linted by design-lint. */
export function isLintedPath(rel) {
  if (rel === 'web/index.html') return true
  const parts = rel.split('/')
  if (parts.length < 2) return false
  for (let i = 1; i < parts.length - 1; i++) if (SKIP_DIRS.has(parts[i])) return false
  const top = parts[0], name = parts[parts.length - 1]
  if (top === 'web') return /\.(tsx|css)$/.test(name) && !/\.test\./.test(name)
  if (top === 'ios') return name.endsWith('.swift') && !/Tests?\.swift$/.test(name)
  if (top === 'android') return name.endsWith('.kt') && !/Test\.kt$/.test(name)
  if (top === 'electron') return /\.(cjs|html)$/.test(name) && !/\.test\./.test(name)
  return false
}

/** Every file the lint reads, repo-relative. */
export function listFiles(root = ROOT) {
  const out = []
  const walk = (dir, test) => {
    if (!fs.existsSync(path.join(root, dir))) return
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(rel, test) }
      else if (test(e.name)) out.push(rel)
    }
  }
  walk('web', n => /\.(tsx|css)$/.test(n) && !/\.test\./.test(n))
  walk('ios', n => n.endsWith('.swift') && !/Tests?\.swift$/.test(n))
  walk('android', n => n.endsWith('.kt') && !/Test\.kt$/.test(n))
  walk('electron', n => /\.(cjs|html)$/.test(n) && !/\.test\./.test(n))
  if (fs.existsSync(path.join(root, 'web/index.html'))) out.push('web/index.html')
  return out.sort()
}

/** Custom properties some file defines: `--x:` in CSS or a style object, or a "--x" string set from code. */
export function definedProps(texts) {
  const out = new Set()
  for (const t of texts) {
    for (const m of t.matchAll(/(?:^|[^\w-])(--[\w-]+)\s*:/g)) out.add(m[1])
    for (const m of t.matchAll(/["'`](--[\w-]+)["'`]/g)) out.add(m[1])
  }
  return out
}

/** Counts per file and rule for an in-memory map of linted file texts plus top-level web/*.ts texts. */
export function countTexts(texts, webTs = []) {
  const counts = {}, findings = []
  const files = Object.keys(texts).sort()
  const defined = definedProps([...Object.values(texts), ...webTs])
  const add = (f, x) => { findings.push({ file: f, ...x }); (counts[f] ??= {})[x.rule] = (counts[f][x.rule] ?? 0) + 1 }
  for (const f of files) for (const x of lintText(f, texts[f], defined)) add(f, x)
  for (const x of duplicateSelectors(texts)) add(x.file, { rule: x.rule, line: x.line, text: x.text })
  return { counts, findings }
}

export function countAll(root = ROOT) {
  const files = listFiles(root)
  const texts = Object.fromEntries(files.map(f => [f, fs.readFileSync(path.join(root, f), 'utf8')]))
  const webDir = path.join(root, 'web')
  const webTs = fs.existsSync(webDir)
    ? fs.readdirSync(webDir).filter(n => n.endsWith('.ts')).map(n => fs.readFileSync(path.join(webDir, n), 'utf8'))
    : []
  return countTexts(texts, webTs)
}

/** Read and lint the tree at a git commit without touching the working copy (one `git cat-file --batch` call). */
export function countAllAtRef(ref, root = ROOT) {
  const listed = execFileSync('git', ['-C', root, 'ls-tree', '-r', '--name-only', ref, '--', 'web', 'ios', 'android', 'electron'], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  const allPaths = listed.split('\n').filter(Boolean)
  const lintPaths = allPaths.filter(isLintedPath).sort()
  const webTsPaths = allPaths.filter(p => p.startsWith('web/') && !p.slice(4).includes('/') && p.endsWith('.ts')).sort()
  const wanted = [...lintPaths, ...webTsPaths]
  if (!wanted.length) return { counts: {}, findings: [] }
  const input = wanted.map(p => `${ref}:${p}\n`).join('')
  const raw = execFileSync('git', ['-C', root, 'cat-file', '--batch'], {
    input,
    maxBuffer: 64 * 1024 * 1024,
  })
  const texts = {}
  const webTs = []
  let pos = 0
  for (let i = 0; i < wanted.length; i++) {
    const nl = raw.indexOf(0x0a, pos)
    if (nl < 0) break
    const header = raw.subarray(pos, nl).toString('utf8')
    pos = nl + 1
    if (header.endsWith(' missing')) continue
    const size = Number(header.split(' ').pop())
    const body = raw.subarray(pos, pos + size).toString('utf8')
    pos += size + 1 // trailing newline
    if (i < lintPaths.length) texts[wanted[i]] = body
    else webTs.push(body)
  }
  return countTexts(texts, webTs)
}

/** Tightest ceiling per file and rule: min(baseline, base) when a base commit is available, so lower counts on the
 *  base branch cannot creep back up even while design/lint-baseline.json is not updated in every PR. */
export function effectiveBaseline(baseline, baseCounts) {
  if (!baseCounts) return baseline
  const out = {}
  const files = new Set([...Object.keys(baseline), ...Object.keys(baseCounts)])
  for (const f of files) {
    const rules = new Set([...Object.keys(baseline[f] ?? {}), ...Object.keys(baseCounts[f] ?? {})])
    for (const r of rules) {
      const cap = Math.min(baseline[f]?.[r] ?? 0, baseCounts[f]?.[r] ?? 0)
      if (cap > 0) (out[f] ??= {})[r] = cap
    }
  }
  return out
}

/** Resolve the git base commit for ratcheting: explicit `--base <ref>`, else merge-base with origin/master, else HEAD. */
export function resolveBaseRef(argv, root = ROOT) {
  const git = (...args) => {
    try { return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() }
    catch { return '' }
  }
  const idx = argv.indexOf('--base')
  const eq = argv.find(a => a.startsWith('--base='))
  const explicit = idx >= 0 ? (argv[idx + 1] ?? '') : eq ? eq.slice('--base='.length) : null
  if (explicit !== null) {
    if (!explicit || /^0+$/.test(explicit)) return null
    return git('rev-parse', '--verify', `${explicit}^{commit}`) || null
  }
  return git('merge-base', 'HEAD', 'origin/master') || git('rev-parse', '--verify', 'HEAD^{commit}') || null
}

/** Compare counts with the baseline: what went up (new drift) and what went down (below baseline). */
export function compare(counts, baseline) {
  const up = [], down = []
  const files = new Set([...Object.keys(counts), ...Object.keys(baseline)])
  for (const f of files) {
    const rules = new Set([...Object.keys(counts[f] ?? {}), ...Object.keys(baseline[f] ?? {})])
    for (const r of rules) {
      const now = counts[f]?.[r] ?? 0, was = baseline[f]?.[r] ?? 0
      if (now > was) up.push({ file: f, rule: r, was, now })
      else if (now < was) down.push({ file: f, rule: r, was, now })
    }
  }
  return { up, down }
}

const total = counts => Object.values(counts).reduce((s, r) => s + Object.values(r).reduce((a, b) => a + b, 0), 0)

function main(argv) {
  const { counts, findings } = countAll()
  const bpath = path.join(ROOT, BASELINE)
  if (argv.includes('--list')) {
    const all = argv.includes('--all')
    for (const x of findings) if (all || !QUIET.has(x.rule)) console.log(`${x.file}:${x.line}  ${x.rule}  ${x.text}`)
    console.log(`\n${findings.length} findings`)
    return 0
  }
  if (argv.includes('--update')) {
    fs.mkdirSync(path.dirname(bpath), { recursive: true })
    const sorted = Object.fromEntries(Object.keys(counts).sort().map(f => [f, Object.fromEntries(Object.entries(counts[f]).sort())]))
    fs.writeFileSync(bpath, JSON.stringify(sorted, null, 2) + '\n')
    console.log(`design-lint: baseline written, ${total(counts)} findings in ${Object.keys(counts).length} files.`)
    return 0
  }
  const baseline = fs.existsSync(bpath) ? JSON.parse(fs.readFileSync(bpath, 'utf8')) : {}
  const baseRef = resolveBaseRef(argv)
  let baseCounts = null
  if (baseRef) {
    try { baseCounts = countAllAtRef(baseRef).counts } catch { /* shallow or unreadable base: fall back to baseline file */ }
  }
  const cap = effectiveBaseline(baseline, baseCounts)
  const { up } = compare(counts, cap)
  const { down } = compare(counts, baseline)
  const strict = argv.includes('--strict')
  if (up.length) {
    console.error('design-lint: new design drift. Use the tokens and shared parts (docs/ui.md):\n')
    for (const u of up) {
      console.error(`  ${u.file}  ${u.rule}: ${u.was} → ${u.now}`)
      if (u.rule === 'styles-rule') console.error('      New CSS goes into a file of its own in web/css/ (docs/design-system.md), not into web/styles.css.')
      else for (const x of findings.filter(x => x.file === u.file && x.rule === u.rule)) console.error(`      ${x.line}: ${x.text}`)
    }
    console.error('\nA value that must stay: add `design-lint: allow <reason>` on its line.')
  }
  if (down.length && strict) {
    console.error(`design-lint: ${down.length} count(s) went down. Lock it in: node scripts/design-lint.mjs --update`)
    for (const d of down) console.error(`  ${d.file}  ${d.rule}: ${d.was} → ${d.now}`)
  }
  if (up.length || (strict && down.length)) return 1
  if (down.length) {
    console.log(`design-lint: ok (${total(counts)} known findings; ${down.length} count(s) below ${BASELINE} — no baseline edit needed in PRs).`)
  } else {
    console.log(`design-lint: ok (${total(counts)} known findings left in the baseline).`)
  }
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)))
