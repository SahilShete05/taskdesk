import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isBrowserTest, modeTests, orderTestFiles, parseShard, planTestBatches, runtimeImportsOf, shardTestFiles, splitBrowserTests, testConcurrency, testGlobs } from './mode-tests.mjs'

const files = {
  '/r/server/mode.ts': 'export const MODE = 1',
  '/r/server/a.ts': "import { MODE } from './mode.ts'",
  '/r/server/b.ts': "import './a.ts'",
  '/r/server/envreader.ts': "export const srv = process.env.TASKDESK_MODE === 'server'",
  '/r/server/typeonly.ts': "import type { MODE } from './mode.ts'; export type X = import('./a.ts').Y; export const ok = 1",
  '/r/server/namedtypeonly.ts': "import { type MODE } from './mode.ts'; export const y = 2",
  '/r/server/pure.ts': 'export const x = 1',
  '/r/server/cycle1.ts': "import './cycle2.ts'",
  '/r/server/cycle2.ts': "import './cycle1.ts'; import './pure.ts'",
  '/r/server/direct.test.ts': "import './a.ts'",
  '/r/server/deep.test.ts': "import './b.ts'",
  '/r/server/envreader.test.ts': "import './envreader.ts'",
  '/r/server/typeonly.test.ts': "import './typeonly.ts'; import './namedtypeonly.ts'",
  '/r/server/pure.test.ts': "import './pure.ts'",
  '/r/server/cycle.test.ts': "import './cycle1.ts'",
  '/r/server/env.test.ts': "process.env.TASKDESK_MODE = 'server'",
  '/r/server/spawn-mode.test.ts': "import { spawn } from 'node:child_process'; spawn('node', ['server/b.ts'])",
  '/r/server/spawn-pure.test.ts': "import { spawn } from 'node:child_process'; spawn('git', ['status']); spawn('node', ['server/pure.ts'])",
}
const opts = { read: (f) => files[f], exists: (f) => f in files, modeFile: '/r/server/mode.ts', root: '/r' }

test('a test depends on the mode when its runtime imports or spawned scripts reach mode.ts/TASKDESK_MODE (ignoring type-only imports and unrelated child_process)', () => {
  const tests = Object.keys(files).filter((f) => f.endsWith('.test.ts'))
  assert.deepEqual(
    modeTests(tests, opts).sort(),
    ['/r/server/deep.test.ts', '/r/server/direct.test.ts', '/r/server/env.test.ts', '/r/server/envreader.test.ts', '/r/server/spawn-mode.test.ts'],
  )
  assert.deepEqual([...runtimeImportsOf('/r/server/typeonly.ts', opts.read, opts.exists)], [])
  assert.deepEqual([...runtimeImportsOf('/r/server/namedtypeonly.ts', opts.read, opts.exists)], [])
  assert.deepEqual([...runtimeImportsOf('/r/server/a.ts', opts.read, opts.exists)], ['/r/server/mode.ts'])
})

test('the test globs are the ones of `pnpm test`', () => {
  const globs = testGlobs({ scripts: { test: 'X=1 node --test --test-force-exit server/*.test.ts web/ui/*.test.ts site-reports/*.test.mjs' } })
  assert.deepEqual(globs, ['server/*.test.ts', 'web/ui/*.test.ts', 'site-reports/*.test.mjs'])
  assert.ok(testGlobs().length > 5)
})

test('real-Chrome and Xvfb tests are detected without misclassifying mode-tests.test.mjs itself', () => {
  const fake = {
    '/r/server/pure.test.ts': "import './pure.ts'",
    '/r/electron/platform.test.cjs': "p.findChrome('win32', env, () => false)",
    '/r/scripts/mode-tests.test.mjs': 'const BIN = findChrome(); new ServerBrowser({})',
    '/r/server/browser.test.ts': 'const BIN = findChrome(); new ServerBrowser({})',
    '/r/server/realinput.test.ts': "spawn('Xvfb', ['-displayfd', '3'])",
  }
  const read = (f) => fake[f]
  assert.equal(isBrowserTest('/r/server/pure.test.ts', read), false)
  assert.equal(isBrowserTest('/r/electron/platform.test.cjs', read), false)
  assert.equal(isBrowserTest('/r/scripts/mode-tests.test.mjs', read), false)
  assert.equal(isBrowserTest('/r/server/browser.test.ts', read), true)
  assert.equal(isBrowserTest('/r/server/realinput.test.ts', read), true)
  assert.deepEqual(
    splitBrowserTests(['server/pure.test.ts', 'electron/platform.test.cjs', 'scripts/mode-tests.test.mjs', 'server/browser.test.ts', 'server/realinput.test.ts'], { read, root: '/r' }),
    { main: ['server/pure.test.ts', 'electron/platform.test.cjs', 'scripts/mode-tests.test.mjs'], browser: ['server/browser.test.ts', 'server/realinput.test.ts'] },
  )
})

test('planTestBatches interleaves browser tests into one pass on large suites and caps concurrency on small ones', () => {
  const browserFiles = ['server/b1.test.ts', 'server/b2.test.ts', 'server/b3.test.ts']
  const manyMain = Array.from({ length: 60 }, (_, i) => `server/m${i}.test.ts`)
  const read = (f) => (f.includes('/b') ? 'new ServerBrowser({})' : 'export const x = 1')

  // Large suite: one single batch with browser tests spaced apart starting at index 0 (no trailing barrier).
  const largePlan = planTestBatches([...manyMain, ...browserFiles], { read, root: '/r', cpus: 4, env: {} })
  assert.equal(largePlan.length, 1)
  assert.equal(largePlan[0].concurrency, 4)
  assert.equal(largePlan[0].files.length, 63)
  assert.equal(largePlan[0].files[0], 'server/b1.test.ts')
  const positions = browserFiles.map((b) => largePlan[0].files.indexOf(b))
  assert.ok(positions[1] - positions[0] >= 15, `expected spaced browser tests, got ${positions}`)
  assert.ok(positions[2] - positions[1] >= 15, `expected spaced browser tests, got ${positions}`)
  assert.ok(positions[2] < 50, `last browser test should not sit at the tail, got ${positions[2]}`)

  // Small browser-heavy batch: two batches so Chrome tests stay capped at concurrency 2.
  const smallPlan = planTestBatches(['server/m0.test.ts', 'server/m1.test.ts', ...browserFiles], { read, root: '/r', cpus: 4, env: {} })
  assert.equal(smallPlan.length, 2)
  assert.deepEqual(smallPlan[0], { files: ['server/m0.test.ts', 'server/m1.test.ts'], concurrency: 4 })
  assert.deepEqual(smallPlan[1], { files: browserFiles, concurrency: 2 })

  // Single browser test: no Chrome-vs-Chrome contention possible, runs in one batch with browser test first.
  const oneBrowser = planTestBatches(['server/m0.test.ts', 'server/b1.test.ts'], { read, root: '/r', cpus: 4, env: {} })
  assert.deepEqual(oneBrowser, [{ files: ['server/b1.test.ts', 'server/m0.test.ts'], concurrency: 4 }])

  assert.deepEqual(orderTestFiles(['m1', 'm2'], []), ['m1', 'm2'])
  assert.deepEqual(orderTestFiles([], ['b1', 'b2']), ['b1', 'b2'])
})

test('test concurrency scales up on 8-CPU runners while keeping 4-CPU runners at 4', () => {
  assert.equal(testConcurrency(2, {}), 4)
  assert.equal(testConcurrency(4, {}), 4)
  assert.equal(testConcurrency(8, {}), 7)
  assert.equal(testConcurrency(16, {}), 7)
  assert.equal(testConcurrency(8, { TASKDESK_TEST_CONCURRENCY: '5' }), 5)
})

test('parseShard validates 1-based i/n specs and shardTestFiles partitions files evenly with browser tests spread out', () => {
  assert.equal(parseShard(null), null)
  assert.equal(parseShard(''), null)
  assert.deepEqual(parseShard('2/4'), { index: 2, total: 4 })
  for (const bad of ['0/4', '5/4', '1/0', 'abc', '1/2/3']) {
    assert.throws(() => parseShard(bad), /Invalid --shard/)
  }

  const fake = {
    '/r/server/b1.test.ts': 'new ServerBrowser({}); ' + 'x'.repeat(50000),
    '/r/server/b2.test.ts': 'new ServerBrowser({}); ' + 'x'.repeat(20000),
    '/r/server/b3.test.ts': 'findChrome(); ' + 'x'.repeat(10000),
    '/r/server/heavy1.test.ts': 'a'.repeat(80000),
    '/r/server/heavy2.test.ts': 'b'.repeat(60000),
    '/r/server/heavy3.test.ts': 'c'.repeat(40000),
    '/r/server/small1.test.ts': 'd'.repeat(1000),
    '/r/server/small2.test.ts': 'e'.repeat(1000),
    '/r/server/small3.test.ts': 'f'.repeat(1000),
  }
  const rel = Object.keys(fake).map((f) => f.slice(3))
  const read = (f) => fake[f]
  const shards = [1, 2, 3].map((i) => shardTestFiles(rel, i, 3, { read, root: '/r' }))

  // Complete disjoint partition
  assert.deepEqual(shards.flat().sort(), [...rel].sort())
  // Each of the 3 shards gets exactly 1 browser test
  for (const s of shards) {
    assert.equal(s.filter((f) => isBrowserTest('/r/' + f, read)).length, 1)
  }
  // Heaviest browser test (b1) and heaviest main test (heavy1) do not land on the same shard
  const shardOf = (name) => shards.findIndex((s) => s.includes(name))
  assert.notEqual(shardOf('server/b1.test.ts'), shardOf('server/heavy1.test.ts'))
})
