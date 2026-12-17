#!/usr/bin/env node
// The tests whose result can depend on TASKDESK_MODE (CI's "Server mode" job runs only these; the core job runs every
// test in the default mode). A test depends on the mode when its runtime imports reach server/mode.ts (or any file
// that reads TASKDESK_MODE directly), it names TASKDESK_MODE or mode.ts itself, or it uses child_process to launch a
// repo script/entrypoint that reaches the mode. Type-only imports (`import type`, `export type`, `import('...').Type`)
// do not exist at runtime and are ignored. The rule follows the graph, so a new test or module needs no list.
//   mode-tests.mjs [--shard=i/n]               print the mode-dependent test files
//   mode-tests.mjs --run [--shard=i/n]         run the mode-dependent test files
//   mode-tests.mjs --run --all [--shard=i/n]   run every test file from package.json's test globs (`pnpm test`)
import { readFileSync, existsSync, statSync, globSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { availableParallelism } from 'node:os'
import { dirname, resolve, join, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// The same test files as `pnpm test`: its globs, read from package.json, so a new test folder needs no second edit.
export const testGlobs = (pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))) =>
  pkg.scripts.test.split(/\s+/).filter((t) => /\.test\.[a-z]+$/.test(t))
const MODE_FILE = join(ROOT, 'server/mode.ts')
const EXT = ['', '.ts', '.tsx', '.mjs', '.cjs', '.js']
const PATH_TOKEN = /[\w@.\/-]+\.(?:ts|tsx|mjs|cjs|js|json|sh|md|ps1|swift|kt)\b/g
const READS_MODE = /\b(?:process\.env|env)\.TASKDESK_MODE\b/

/** Strip JS/TS comments while preserving quoted strings and template literals. */
function stripComments(raw) {
  let out = ''
  const n = raw.length
  for (let i = 0; i < n; ) {
    const c = raw[i]
    const next = raw[i + 1]
    if (c === '/' && next === '/') {
      while (i < n && raw[i] !== '\n') i++
      continue
    }
    if (c === '/' && next === '*') {
      i += 2
      while (i < n && !(raw[i] === '*' && raw[i + 1] === '/')) i++
      i += 2
      out += ' '
      continue
    }
    if (c === "'" || c === '"' || c === '`') {
      const q = c
      out += c
      i++
      while (i < n && raw[i] !== q) {
        if (raw[i] === '\\' && i + 1 < n) { out += raw[i] + raw[i + 1]; i += 2; continue }
        out += raw[i++]
      }
      if (i < n) out += raw[i++]
      continue
    }
    out += c
    i++
  }
  return out
}

/** Local files a source file imports or requires (relative specifiers only). */
export function importsOf(file, read = (f) => readFileSync(f, 'utf8'), exists = (f) => existsSync(f) && statSync(f).isFile()) {
  const out = new Set()
  for (const m of read(file).matchAll(/(?:from|import|require)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
    const base = resolve(dirname(file), m[1])
    const hit = EXT.map((e) => base + e).find(exists)
    if (hit) out.add(hit)
  }
  return out
}

/** Runtime-only local imports/requires of a file: skips `import type`, `export type`, type-only specifiers, and TS `import('...').Type`. */
export function runtimeImportsOf(file, read = (f) => readFileSync(f, 'utf8'), exists = (f) => existsSync(f) && statSync(f).isFile()) {
  const src = stripComments(read(file))
  const out = new Set()
  const add = (spec) => {
    const base = resolve(dirname(file), spec)
    const hit = EXT.map((e) => base + e).find(exists)
    if (hit) out.add(hit)
  }
  for (const m of src.matchAll(/\b(?:import|export)\s+([^;{}]*(?:\{[^}]*\})?[^;]*?)\bfrom\s*['"](\.[^'"]+)['"]/g)) {
    const clause = m[1].trim()
    if (/^type\b/.test(clause)) continue
    const brace = clause.match(/^\{([^}]*)\}$/)
    if (brace) {
      const items = brace[1].split(',').map((s) => s.trim()).filter(Boolean)
      if (items.length > 0 && items.every((s) => /^type\s+/.test(s))) continue
    }
    add(m[2])
  }
  for (const m of src.matchAll(/(?:^|[;\n])\s*import\s+['"](\.[^'"]+)['"]/g)) add(m[1])
  for (const m of src.matchAll(/\b(?:require|import)\s*\(\s*['"](\.[^'"]+)['"]\s*\)(?!\s*\.\s*[A-Z_$])/g)) add(m[1])
  return out
}

export function modeTests(
  tests,
  { read = (f) => readFileSync(f, 'utf8'), exists = (f) => existsSync(f) && statSync(f).isFile(), modeFile = MODE_FILE, root } = {},
) {
  const baseRoot = root ?? (modeFile === MODE_FILE ? ROOT : resolve(dirname(modeFile), '..'))
  const textCache = new Map()
  const readCached = (f) => {
    if (!textCache.has(f)) textCache.set(f, read(f))
    return textCache.get(f)
  }
  const existsCache = new Map()
  const existsCached = (f) => {
    if (!existsCache.has(f)) existsCache.set(f, Boolean(exists(f)))
    return existsCache.get(f)
  }

  // Linear-time reverse BFS from mode-reading files through runtime imports (and spawned repo files for child_process tests).
  const rev = new Map()
  const seen = new Set(tests)
  const queue = [...tests]
  const roots = new Set()

  while (queue.length) {
    const f = queue.pop()
    let txt = ''
    try { txt = readCached(f) } catch { continue }
    if (f === modeFile || READS_MODE.test(txt)) roots.add(f)
    const imps = new Set(runtimeImportsOf(f, readCached, existsCached))
    if (/\.test\.[a-z]+$/.test(f) && /child_process/.test(txt)) {
      if (/dist\/server/.test(txt)) roots.add(f)
      for (const tok of txt.match(PATH_TOKEN) || []) {
        for (const base of [dirname(f), baseRoot]) {
          const target = resolve(base, tok.replace(/^\.?\//, ''))
          if (target !== f && target.startsWith(baseRoot + '/') && existsCached(target)) imps.add(target)
        }
      }
    }
    for (const imp of imps) {
      if (!rev.has(imp)) rev.set(imp, [])
      rev.get(imp).push(f)
      if (!seen.has(imp)) { seen.add(imp); queue.push(imp) }
    }
  }

  const reached = new Set(roots)
  const bfs = [...roots]
  for (let i = 0; i < bfs.length; i++) {
    for (const parent of rev.get(bfs[i]) || []) {
      if (!reached.has(parent)) { reached.add(parent); bfs.push(parent) }
    }
  }

  return tests.filter((t) => reached.has(t) || /\bTASKDESK_MODE\b|\bmode\.ts\b/.test(readCached(t)))
}

/** Tests that launch a real Chrome/Chromium or Xvfb display: spaced apart in large suites (so at most 1-2 run at once
 *  without a sequential end-of-suite barrier) and capped at concurrency 2 when run in a small browser-heavy batch. */
export const isBrowserTest = (file, read = (f) => readFileSync(f, 'utf8')) =>
  !/(?:^|[/\\])mode-tests\.test\.mjs$/.test(file) &&
  /\bServerBrowser\b|\bfindChrome\s*\(\s*\)|\bspawn\s*\(\s*['"]Xvfb['"]/.test(read(file))

export function splitBrowserTests(files, { read = (f) => readFileSync(f, 'utf8'), root = ROOT } = {}) {
  const main = []
  const browser = []
  for (const f of files) {
    const abs = isAbsolute(f) ? f : join(root, f)
    let heavy = false
    try { heavy = isBrowserTest(abs, read) } catch { /* unreadable: keep in main */ }
    ;(heavy ? browser : main).push(f)
  }
  return { main, browser }
}

/** Space browser tests evenly across the first ~75% of a single run, with the first (heaviest) browser test at index 0
 *  so it never trails at the end and consecutive Chrome/Xvfb tests do not launch back-to-back. */
export function orderTestFiles(main, browser) {
  if (!browser.length) return [...main]
  if (!main.length) return [...browser]
  const stride = Math.max(1, Math.floor((main.length * 0.75) / browser.length))
  const out = []
  let mi = 0
  for (let bi = 0; bi < browser.length; bi++) {
    out.push(browser[bi])
    const end = Math.min(main.length, mi + stride)
    while (mi < end) out.push(main[mi++])
  }
  while (mi < main.length) out.push(main[mi++])
  return out
}

export function testConcurrency(cpus = availableParallelism(), env = process.env) {
  const forced = Number(env.TASKDESK_TEST_CONCURRENCY)
  if (Number.isInteger(forced) && forced >= 1) return forced
  return Math.min(7, Math.max(4, cpus - 1))
}

/** Parse `--shard=i/n` (1-based index and total count). Returns null when omitted; throws on invalid values. */
export function parseShard(spec) {
  if (spec == null || spec === '') return null
  const m = /^(\d+)\/(\d+)$/.exec(String(spec).trim())
  if (!m) throw new Error(`Invalid --shard value "${spec}" (expected i/n, e.g. 1/4)`)
  const index = Number(m[1])
  const total = Number(m[2])
  if (!Number.isInteger(index) || !Number.isInteger(total) || total < 1 || index < 1 || index > total) {
    throw new Error(`Invalid --shard value "${spec}" (expected 1 <= i <= n)`)
  }
  return { index, total }
}

function fileSizeOf(abs, { read, size } = {}) {
  if (size) {
    try { return size(abs) } catch { return 0 }
  }
  if (read) {
    try { return read(abs).length } catch { return 0 }
  }
  try { return statSync(abs).size } catch { return 0 }
}

/** Deterministic, browser-aware LPT sharding: spreads Chrome/Xvfb tests evenly across shards first, then balances
 *  non-browser files by size (largest first) so heavy files never bunch up on one runner. */
export function shardTestFiles(files, index, total, { read, root = ROOT, size } = {}) {
  if (total <= 1) return [...files]
  const readFn = read ?? ((f) => readFileSync(f, 'utf8'))
  const buckets = Array.from({ length: total }, () => ({ load: 0, browsers: 0, files: [] }))
  const items = files.map((f) => {
    const abs = isAbsolute(f) ? f : join(root, f)
    let br = false
    try { br = isBrowserTest(abs, readFn) } catch { /* unreadable */ }
    const sz = fileSizeOf(abs, { read, size })
    // Real-Chrome/Xvfb startup overhead is roughly equivalent to ~40 KB of regular test code.
    const weight = br ? sz * 2 + 40_000 : sz + 2_000
    return { f, br, weight }
  })
  const brItems = items.filter((it) => it.br).sort((a, b) => (b.weight - a.weight) || a.f.localeCompare(b.f))
  const mainItems = items.filter((it) => !it.br).sort((a, b) => (b.weight - a.weight) || a.f.localeCompare(b.f))
  for (const it of brItems) {
    let best = buckets[0]
    for (let i = 1; i < total; i++) {
      if (buckets[i].browsers < best.browsers || (buckets[i].browsers === best.browsers && buckets[i].load < best.load)) {
        best = buckets[i]
      }
    }
    best.files.push(it.f)
    best.load += it.weight
    best.browsers++
  }
  for (const it of mainItems) {
    let best = buckets[0]
    for (let i = 1; i < total; i++) {
      if (buckets[i].load < best.load) best = buckets[i]
    }
    best.files.push(it.f)
    best.load += it.weight
  }
  return buckets[index - 1].files
}

function sortBySizeDesc(files, { read, root = ROOT, size } = {}) {
  if (files.length <= 1) return files
  return files
    .map((f, idx) => ({ f, idx, sz: fileSizeOf(isAbsolute(f) ? f : join(root, f), { read, size }) }))
    .sort((a, b) => (b.sz - a.sz) || (a.idx - b.idx))
    .map((x) => x.f)
}

/** Plan test batches: order heavy files first so they never trail at the end, interleave browser tests into one pass
 *  when enough non-browser files separate them in time, and cap browser concurrency at 2 on small browser-heavy PRs. */
export function planTestBatches(files, { read, root = ROOT, cpus, env, size } = {}) {
  if (!files.length) return []
  const mainConc = testConcurrency(cpus, env)
  const browserConc = Math.min(2, mainConc)
  const split = splitBrowserTests(files, { ...(read ? { read } : {}), root })
  const main = sortBySizeDesc(split.main, { read, root, size })
  const browser = sortBySizeDesc(split.browser, { read, root, size })
  if (!browser.length) return [{ files: main, concurrency: mainConc }]
  if (!main.length) return [{ files: browser, concurrency: browserConc }]
  if (browser.length === 1 || main.length >= browser.length * 16) {
    return [{ files: orderTestFiles(main, browser), concurrency: mainConc }]
  }
  return [
    { files: main, concurrency: mainConc },
    { files: browser, concurrency: browserConc },
  ]
}

export function runTestFiles(files, { root = ROOT } = {}) {
  if (!files.length) return 0
  const started = Date.now()
  for (const batch of planTestBatches(files, { root })) {
    const r = spawnSync(
      process.execPath,
      ['--import', './server/testenv.ts', '--test', `--test-concurrency=${batch.concurrency}`, '--test-timeout=120000', '--test-force-exit', ...batch.files],
      { cwd: root, stdio: 'inherit', env: { ...process.env, TASKDESK_KIT_SECRETS: 'file' } },
    )
    if ((r.status ?? 1) !== 0) return r.status ?? 1
  }
  console.error(`Finished ${files.length} test files in ${((Date.now() - started) / 1000).toFixed(1)}s`)
  return 0
}

export function shardArg(args) {
  const hit = args.find((a) => a.startsWith('--shard='))
  return hit ? parseShard(hit.slice('--shard='.length)) : null
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const runAll = args.includes('--all')
  const run = args.includes('--run')
  const shard = shardArg(args)
  const all = testGlobs().flatMap((g) => globSync(g, { cwd: ROOT })).map((f) => join(ROOT, f)).sort()
  const selected = (runAll ? all : modeTests(all)).map((f) => f.slice(ROOT.length + 1))
  const files = shard ? shardTestFiles(selected, shard.index, shard.total) : selected
  if (!run) {
    console.log(files.join('\n'))
    process.exit(0)
  }
  const shardNote = shard ? ` (shard ${shard.index}/${shard.total}: ${files.length} files)` : ''
  if (!runAll) console.error(`${selected.length} of ${all.length} test files depend on the mode${shardNote}`)
  else if (shard) console.error(`Running shard ${shard.index}/${shard.total}: ${files.length} of ${selected.length} test files`)
  process.exit(runTestFiles(files))
}
