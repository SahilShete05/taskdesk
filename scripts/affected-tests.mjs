#!/usr/bin/env node
// The tests a change can affect (CI runs these on a pull request; the merge queue and master run every test).
// A test is affected when a changed file is one of its own imports (followed through every file it imports) or
// is named in it or in a file it imports by its path (a cases file, a script it starts, a doc it reads). Files that
// every test depends on (package.json, the lockfile, the test setup, this script, the CI file) select every test.
// A new test or module needs no list: the graph is read from the code.
//   affected-tests.mjs [--mode] [--shard=i/n] <base>          print the affected test files, or ALL
//   affected-tests.mjs [--mode] [--shard=i/n] --run <base>    run them (--mode limits to server-mode-dependent tests)
import { readFileSync, existsSync, statSync, globSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, resolve, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { importsOf, modeTests, runTestFiles, shardArg, shardTestFiles, testGlobs } from './mode-tests.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const GLOBAL = /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.nvmrc|tsconfig[^/]*\.json|server\/testenv\.ts|scripts\/(affected|mode)-tests\.mjs|\.github\/workflows\/ci\.yml)$/
const TOKEN = /[\w@.\/-]+\.(?:ts|tsx|mjs|cjs|js|json|sh|md|ps1|swift|kt)\b/g

/** Files a file refers to: its imports and the paths it writes out that exist. A test names any file (a script it
 * starts, a doc it reads); a source file only the data files it reads (a comment naming a doc must not link them). */
export function refsOf(file, { read, exists, root }) {
  const out = new Set(importsOf(file, read, exists))
  const isTest = /\.test\.[a-z]+$/.test(file)
  for (const t of read(file).match(TOKEN) || []) {
    if (!isTest && !/\.(json|sh|ps1)$/.test(t)) continue
    for (const base of [dirname(file), root]) {
      const f = resolve(base, t.replace(/^\.?\//, ''))
      if (f !== file && f.startsWith(root + '/') && exists(f)) out.add(f)
    }
  }
  return out
}

/** @returns {'ALL' | string[]} the tests (absolute paths) a change of `changed` (repo-relative) can affect. */
export function affected(tests, changed, { read = (f) => readFileSync(f, 'utf8'), exists = (f) => existsSync(f) && statSync(f).isFile(), root = ROOT } = {}) {
  if (changed.some((c) => GLOBAL.test(c))) return 'ALL'
  // The reference graph once (a file's references are read once), then walked backwards from the changed files.
  const back = new Map() // file -> the files that refer to it
  const seen = new Set(tests)
  const queue = [...tests]
  while (queue.length) {
    const f = queue.pop()
    let refs = []
    try { refs = [...refsOf(f, { read, exists, root })] } catch { /* unreadable: no edge */ }
    for (const r of refs) {
      if (!back.has(r)) back.set(r, [])
      back.get(r).push(f)
      if (!seen.has(r)) { seen.add(r); queue.push(r) }
    }
  }
  const reached = new Set()
  const walk = changed.map((c) => join(root, c))
  while (walk.length) {
    const f = walk.pop()
    if (reached.has(f)) continue
    reached.add(f)
    walk.push(...(back.get(f) || []))
  }
  return tests.filter((t) => reached.has(t))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const mode = args.includes('--mode')
  const run = args.includes('--run')
  const shard = shardArg(args)
  const base = args.find((a) => !a.startsWith('--'))
  const diff = spawnSync('git', ['diff', '--name-only', '--no-renames', base, 'HEAD'], { cwd: ROOT, encoding: 'utf8' })
  // A base commit that cannot be read (not fetched) must never skip tests: the whole suite runs.
  const changed = diff.status === 0 ? diff.stdout.split('\n').filter(Boolean) : ['package.json']
  if (diff.status !== 0) console.error(`git diff against ${base} failed (${diff.stderr.trim()}): running every test`)
  const all = testGlobs().flatMap((g) => globSync(g, { cwd: ROOT })).map((f) => join(ROOT, f)).sort()
  const pool = mode ? modeTests(all) : all
  const label = mode ? 'server-mode test files' : 'test files'
  const sel = affected(pool, changed)
  const relPool = pool.map((f) => relative(ROOT, f))
  const files = sel === 'ALL' ? 'ALL' : sel.map((f) => relative(ROOT, f))
  if (!run) {
    if (files === 'ALL' && !shard) { console.log('ALL'); process.exit(0) }
    const list = files === 'ALL' ? relPool : files
    const out = shard ? shardTestFiles(list, shard.index, shard.total) : list
    console.log(out.join('\n'))
    process.exit(0)
  }
  const shardNote = (list, slice) => (shard ? ` (shard ${shard.index}/${shard.total}: ${slice.length} of ${list.length})` : '')
  if (files === 'ALL') {
    const slice = shard ? shardTestFiles(relPool, shard.index, shard.total) : relPool
    console.error(`${changed.length} changed files include one every test depends on: running all ${pool.length} ${label}${shardNote(relPool, slice)}`)
    process.exit(runTestFiles(slice))
  }
  const slice = shard ? shardTestFiles(files, shard.index, shard.total) : files
  console.error(`${files.length} of ${pool.length} ${label} can be affected by ${changed.length} changed files${shardNote(files, slice)}`)
  if (!slice.length) process.exit(0)
  process.exit(runTestFiles(slice))
}
