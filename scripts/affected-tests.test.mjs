import { test } from 'node:test'
import assert from 'node:assert/strict'
import { affected } from './affected-tests.mjs'
import { modeTests } from './mode-tests.mjs'

const files = {
  '/r/server/mode.ts': 'export const MODE = 1',
  '/r/server/a.ts': 'export const a = 1',
  '/r/server/b.ts': "import { a } from './a.ts'",
  '/r/server/c.ts': 'export const c = 1',
  '/r/server/entry.ts': "import { MODE } from './mode.ts'; import { c } from './c.ts'; export const e = MODE + c",
  '/r/web/cases.json': '{}',
  '/r/server/a.test.ts': "import './a.ts'",
  '/r/server/b.test.ts': "import './b.ts'",
  '/r/server/c.test.ts': "import './c.ts'",
  '/r/server/cases.test.ts': "readFileSync('web/cases.json')",
  '/r/server/spawn.test.ts': "import { spawn } from 'node:child_process'; spawn('node', ['server/c.ts'])",
  '/r/server/spawn-entry.test.ts': "import { spawn } from 'node:child_process'; spawn('node', ['server/entry.ts'])",
}
const opts = { read: (f) => files[f], exists: (f) => f in files, root: '/r' }
const tests = Object.keys(files).filter((f) => f.endsWith('.test.ts'))
const pick = (...c) => affected(tests, c, opts)

test('a changed file selects the tests that import it, directly or through other files', () => {
  assert.deepEqual(pick('server/a.ts').sort(), ['/r/server/a.test.ts', '/r/server/b.test.ts'])
  assert.deepEqual(pick('server/b.ts'), ['/r/server/b.test.ts'])
})

test('a file named by path (a cases file, a script a test starts) selects that test', () => {
  assert.deepEqual(pick('web/cases.json'), ['/r/server/cases.test.ts'])
  assert.deepEqual(pick('server/c.ts').sort(), ['/r/server/c.test.ts', '/r/server/spawn-entry.test.ts', '/r/server/spawn.test.ts'])
})

test('a change nothing refers to selects nothing; a test file selects itself', () => {
  assert.deepEqual(pick('docs/readme.md'), [])
  assert.deepEqual(pick('server/a.test.ts'), ['/r/server/a.test.ts'])
})

test('files every test depends on select every test', () => {
  for (const f of ['package.json', 'pnpm-lock.yaml', 'server/testenv.ts', '.github/workflows/ci.yml', 'scripts/affected-tests.mjs']) assert.equal(pick(f, 'server/c.ts'), 'ALL')
})

test('server-mode pool intersects mode-dependent tests with affected tests', () => {
  const pool = modeTests(tests, { ...opts, modeFile: '/r/server/mode.ts' })
  // Only spawn-entry.test.ts spawns a file reaching server/mode.ts; spawn.test.ts (pure server/c.ts) is excluded.
  assert.deepEqual(pool, ['/r/server/spawn-entry.test.ts'])
  assert.deepEqual(affected(pool, ['web/cases.json'], opts), [])
  assert.deepEqual(affected(pool, ['server/c.ts'], opts), ['/r/server/spawn-entry.test.ts'])
})
