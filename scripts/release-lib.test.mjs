// The pure rules of the release channels (scripts/release-lib.mjs).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  androidBuildOf, betaVersion, buildTags, desktopBuildOf, ciState, compareVersions, iosBuildOf, isGreen, newestBeta, newestStable,
  nextBetaNumber, nextPatch, versionAfterStable, parseVersion, pickBuild, playBuildFor, releaseChangelog, setPackageVersion, statusText, unreleasedEntries,
  marketingVersionOf, setMarketingVersion, versionLabel, versionGap, buildsLine, thanksLines, trunkTags,
  betaDownloadNotes, isOff, pickStableBeta, retagAfterStable, reviewedReleaseNotes, reviewOutcome,
} from './release-lib.mjs'
import { readFileSync } from 'node:fs'

test('release notes must be reviewed for the full commit and tag before publication', () => {
  const plan = { sha: 'a'.repeat(40), tag: 'v0.5.0-beta.4' }
  const review = { ...plan, text: '\n## Changes\n\n- Detail\n' }
  assert.equal(reviewedReleaseNotes(plan, review), '## Changes\n\n- Detail')
  assert.throws(() => reviewedReleaseNotes(plan), /Provide the reviewed release notes/)
  assert.throws(() => reviewedReleaseNotes(plan, { ...review, text: ' ' }), /Provide the reviewed release notes/)
  assert.throws(() => reviewedReleaseNotes(plan, { ...review, tag: 'v0.5.0-beta.5' }), /must match/)
  assert.throws(() => reviewedReleaseNotes(plan, { ...review, sha: plan.sha.slice(0, 7) }), /must match/)
  assert.throws(() => reviewedReleaseNotes(plan, { ...review, sha: 'b'.repeat(40) }), /must match/)
  for (const metadata of ['iPhone build: 9000.', 'Android: 8.0.0 (9000).', 'Platforms: server,desktop,ios', '<!-- desktop: desktop-v8.0.0 -->']) {
    assert.throws(() => reviewedReleaseNotes(plan, { ...review, text: metadata }), /workflow adds it/)
  }
})

test('versions: parse and order, a beta before its stable version', () => {
  assert.deepEqual(parseVersion('v0.3.1-beta.2'), { major: 0, minor: 3, patch: 1, beta: 2 })
  assert.equal(parseVersion('v0.4.0-rc1'), null)
  assert.equal(parseVersion('desktop-v0.3.12'), null)
  const sorted = ['v0.3.1', 'v0.3.1-beta.10', 'v0.3.0', 'v0.3.1-beta.2', 'v0.10.0', 'v0.4.0-beta.1'].sort(compareVersions)
  assert.deepEqual(sorted, ['v0.3.0', 'v0.3.1-beta.2', 'v0.3.1-beta.10', 'v0.3.1', 'v0.4.0-beta.1', 'v0.10.0'])
  assert.equal(nextPatch('0.3.9'), '0.3.10')
})

test('after a stable master moves to the next patch, never back', () => {
  assert.equal(versionAfterStable('0.5.0', '0.5.0'), '0.5.1')
  assert.equal(versionAfterStable('0.5.9', '0.5.9'), '0.5.10')
  // A minor set by hand stays (and so does master after a hotfix of an older minor).
  assert.equal(versionAfterStable('0.5.1', '0.6.0'), '0.6.0')
  assert.equal(versionAfterStable('0.4.1', '0.5.2'), '0.5.2')
})

test('newest stable and beta tags ignore other tags', () => {
  const tags = ['v0.2.0', 'v0.3.0', 'v0.3.1-beta.1', 'v0.3.1-beta.2', 'android-v1.0.149', 'desktop-v0.3.20', 'ios-b2052']
  assert.equal(newestStable(tags).tag, 'v0.3.0')
  assert.equal(newestBeta(tags).tag, 'v0.3.1-beta.2')
  assert.equal(newestBeta(tags).version, '0.3.1')
  assert.equal(newestBeta(['v0.3.0']), null)
})

test('the next beta number counts up per version', () => {
  const tags = ['v0.3.1-beta.1', 'v0.3.1-beta.3', 'v0.3.2-beta.1', 'v0.3.0']
  assert.equal(nextBetaNumber(tags, '0.3.1'), 4)
  assert.equal(nextBetaNumber(tags, '0.3.2'), 2)
  assert.equal(nextBetaNumber(tags, '0.4.0'), 1)
})

test('a beta is always package.json\'s version, and refused while that version is already a stable release', () => {
  assert.equal(betaVersion('0.3.1', ['v0.3.0']), '0.3.1')
  assert.equal(betaVersion('0.4.0', ['v0.3.0', 'v0.3.1-beta.2']), '0.4.0')
  assert.equal(betaVersion('0.1.0', []), '0.1.0')
  // package.json not raised yet after the stable v0.4.0: no invented next version, a clear reason instead.
  assert.throws(() => betaVersion('0.4.0', ['v0.4.0']), (e) => e.versionGap === true && /already released as the stable v0\.4\.0: merge the version bump first \(the pull request of the branch changelog-v0\.4\.0.*to 0\.4\.1\)/.test(e.message))
  // A hotfix 0.4.1 (release branch) leaves master on 0.5.0: its betas go on.
  assert.equal(betaVersion('0.5.0', ['v0.4.0', 'v0.4.1']), '0.5.0')
  assert.throws(() => betaVersion('0.3.1', ['v0.3.2']), /already released/)
  assert.throws(() => betaVersion('0.3.3-beta.1', []), /no plain version/)
  assert.equal(versionGap('0.3.3', ['v0.3.2', 'v0.3.3-beta.1']), null)
  assert.match(versionGap('0.3.2', ['v0.3.2', 'v0.3.2-beta.2']), /merge the version bump first/)
})

test('the builds line of release notes still reads with the old servers\' rule (server/track.ts before #1008)', () => {
  const OLD_ANDROID = /Android:\s*[\d.]+\s*\((\d+)\)/
  const OLD_IOS = /iPhone build:\s*(\d+)/
  const line = buildsLine({ ios: { build: 2120 }, android: { versionName: '0.3.3', versionCode: 201, tag: 'android-b201' }, desktop: { tag: 'desktop-v0.3.120' } })
  assert.equal(line, 'iPhone build: 2120. Android: 0.3.3 (201). Desktop app: desktop-v0.3.120.')
  assert.equal(OLD_ANDROID.exec(line)?.[1], '201')
  assert.equal(OLD_IOS.exec(line)?.[1], '2120')
  assert.equal(buildsLine({}), 'iPhone build: -. Android: -. Desktop app: -.')
  // Never "?": an Android build without a known version stops the release (before any tag).
  assert.throws(() => buildsLine({ android: { versionName: null, versionCode: 201, tag: 'android-b201' } }), /android-b201 has no known version/)
})

test('build tags: iPhone build numbers and Android versionCodes', () => {
  assert.equal(iosBuildOf('ios-b2052'), 2052)
  assert.equal(iosBuildOf('ios-bx'), null)
  // Since #1008 a build is android-b<versionCode> (its versionName is package.json's, read from the commit); the
  // android-v<versionName> tags before it stay readable.
  assert.deepEqual(androidBuildOf('android-b195'), { versionName: null, versionCode: 195 })
  assert.deepEqual(androidBuildOf('android-v1.0.149'), { versionName: '1.0.149', versionCode: 149 })
  assert.equal(androidBuildOf('android-bx'), null)
  const { ios, android } = buildTags([
    { name: 'ios-b2050', sha: 'a' }, { name: 'ios-b2052', sha: 'c' }, { name: 'android-v1.0.99', sha: 'a' },
    { name: 'android-v1.0.149', sha: 'b' }, { name: 'v0.3.0', sha: 'a' }, { name: 'android-b195', sha: 'd' },
  ])
  assert.deepEqual(ios.map((b) => b.build), [2052, 2050])
  assert.deepEqual(android.map((b) => b.versionCode), [195, 149, 99])
  const { desktop } = buildTags([
    { name: 'desktop-v0.3.9', sha: 'a' }, { name: 'desktop-v0.3.62', sha: 'c' }, { name: 'desktop', sha: 'c' },
    { name: 'desktop-stable', sha: 'a' }, { name: 'desktop-v0.4.1', sha: 'd' },
  ])
  assert.deepEqual(desktop.map((b) => b.version), ['0.4.1', '0.3.62', '0.3.9'])
  assert.deepEqual(desktop[1], { name: 'desktop-v0.3.62', sha: 'c', version: '0.3.62' })
  assert.equal(desktopBuildOf('desktop-beta'), null)
})

test('pickBuild: the newest build on or before the commit', async () => {
  // History a ← b ← c ← d; the commit is c.
  const history = ['a', 'b', 'c']
  const contains = async (sha) => history.includes(sha)
  const builds = [{ build: 4, sha: 'd' }, { build: 3, sha: 'c' }, { build: 2, sha: 'a' }]
  assert.equal((await pickBuild(builds, contains)).build, 3)
  assert.equal((await pickBuild([{ build: 4, sha: 'd' }], contains)), null)
})

const run = (name, conclusion, status = 'completed', started_at = '2026-12-08T01:00:00Z') => ({ name, status, conclusion, started_at })
const all = (conclusion) => ['Typecheck, test, build', 'Server mode (Linux)', 'Private data scan'].map((n) => run(n, conclusion))

test('CI state: own checks first, then the pull request it was merged from', () => {
  assert.equal(ciState(all('success')), 'green')
  assert.equal(ciState([...all('success').slice(1), run('Typecheck, test, build', 'failure')]), 'red')
  // master's run was cancelled by the next merge: the pull request's checks count.
  assert.equal(ciState(all('cancelled'), all('success')), 'green-pr')
  assert.equal(ciState([], all('success')), 'green-pr')
  assert.equal(ciState([run('Typecheck, test, build', null, 'in_progress')], null), 'pending')
  assert.equal(ciState(all('cancelled'), null), 'unknown')
  // A re-run that passed replaces the failed run.
  assert.equal(ciState([...all('success'), run('Server mode (Linux)', 'failure', 'completed', '2026-12-08T00:00:00Z')]), 'green')
  // A skipped push run on master (after merge_group already passed on the same SHA) never hides the passing check run.
  assert.equal(ciState([...all('success'), ...all('skipped').map((r) => ({ ...r, started_at: '2026-12-08T02:00:00Z' }))]), 'green')
  // Current required checks use the aggregate `CI passed` job plus `Private data scan`.
  const agg = (conclusion) => ['CI passed', 'Private data scan'].map((n) => run(n, conclusion))
  assert.equal(ciState(agg('success')), 'green')
  assert.equal(ciState([run('CI passed', 'failure'), run('Private data scan', 'success')]), 'red')
  assert.equal(ciState([], agg('success')), 'green-pr')
  assert.equal(ciState([run('CI passed', null, 'in_progress')], null), 'pending')
  assert.ok(isGreen('green') && isGreen('green-pr') && !isGreen('pending'))
})

const CHANGELOG = `# Changelog

Intro.

## Unreleased

- Sidebar: a task without a group stands in "No group".
- Phone apps: switching networks
  keeps the connection.
- Care: newer entry after the beta.

## 0.3.0 (2026-12-07)

- Server first.
`

test('CHANGELOG: entries at the released commit move into the release, later ones stay', () => {
  const atCommit = unreleasedEntries(CHANGELOG).slice(0, 2)
  assert.deepEqual(atCommit, ['- Sidebar: a task without a group stands in "No group".', '- Phone apps: switching networks\n  keeps the connection.'])
  const out = releaseChangelog(CHANGELOG, atCommit, '0.3.1', '2026-12-12')
  assert.equal(out, `# Changelog

Intro.

## Unreleased

- Care: newer entry after the beta.

## 0.3.1 (2026-12-12)

- Sidebar: a task without a group stands in "No group".
- Phone apps: switching networks
  keeps the connection.

## 0.3.0 (2026-12-07)

- Server first.
`)
  const empty = releaseChangelog(CHANGELOG, unreleasedEntries(CHANGELOG), '0.3.1', '2026-12-12')
  assert.match(empty, /## Unreleased\n\n## 0\.3\.1 \(2026-12-12\)\n\n- Sidebar/)
})

test('package.json: only the version changes', () => {
  const text = '{\n  "name": "taskdesk",\n  "version": "0.3.0",\n  "x": 1\n}\n'
  assert.equal(setPackageVersion(text, '0.3.2'), '{\n  "name": "taskdesk",\n  "version": "0.3.2",\n  "x": 1\n}\n')
})

test('version names: X.Y.Z (build N) everywhere, and the phone builds\' copies say package.json\'s version', () => {
  assert.equal(versionLabel('0.3.3', 195), '0.3.3 (build 195)')
  assert.equal(versionLabel('0.3.3', null), '0.3.3')
  const yml = 'settings:\n  base:\n    MARKETING_VERSION: "0.3.0"\n    CURRENT_PROJECT_VERSION: "1"\n'
  assert.equal(setMarketingVersion(yml, '0.3.4'), 'settings:\n  base:\n    MARKETING_VERSION: "0.3.4"\n    CURRENT_PROJECT_VERSION: "1"\n')
  assert.equal(marketingVersionOf(yml), '0.3.0')
  // The repository itself: one version on every platform (docs/RELEASING.md, "Version names").
  const root = new URL('..', import.meta.url)
  const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')).version
  assert.equal(marketingVersionOf(readFileSync(new URL('ios/project.yml', root), 'utf8')), pkg, 'ios/project.yml MARKETING_VERSION must be package.json\'s version')
  assert.equal(readFileSync(new URL('android/VERSION', root), 'utf8').trim(), pkg, 'android/VERSION must be package.json\'s version')
})

test('status text names each channel, the commits between them and the candidate', () => {
  const text = statusText({
    edge: { sha: 'c'.repeat(40), date: '2026-12-08T10:00:00Z', hours: 1, ios: { build: 2053 }, android: { versionName: '1.0.150', versionCode: 150 } },
    beta: { tag: 'v0.3.1-beta.1', sha: 'b'.repeat(40), date: '2026-12-06T10:00:00Z', hours: 49, ios: { build: 2050 }, android: null },
    stable: null,
    edgeToBeta: [{ sha: 'c', subject: 'Sidebar: filter menu (#499)' }],
    betaToStable: [],
    candidate: { sha: 'c'.repeat(40), ci: 'green-pr', hoursOnMaster: 1, note: '' },
    bugs: [{ number: 12, title: 'Crash on pairing' }],
  })
  assert.match(text, /^edge: cccccccc cccccccc 2026-12-08 10:00 \(1 h ago\) · iPhone 2053 · Android 1\.0\.150 \(build 150\)/)
  assert.match(text, /beta: v0\.3\.1-beta\.1 .* · iPhone 2050 · Android -/)
  assert.match(text, /stable: none yet/)
  assert.match(text, /edge → beta: 1 commit\(s\)\n {2}- Sidebar: filter menu \(#499\)/)
  assert.match(text, /beta candidate: cccccccc CI green-pr, on master for 1 h/)
  assert.match(text, /open bugs since the last beta: 1\n {2}- #12 Crash on pairing/)
})

test('Android: the planned build while a Play track holds it, else the newest older one (#525)', () => {
  const tracks = [
    { track: 'internal', releases: [{ status: 'completed', versionCodes: ['155'], name: '1.0.155' }] },
    { track: 'beta', releases: [{ status: 'completed', versionCodes: ['149'], name: '1.0.149' }] },
    { track: 'production', releases: [{ status: 'completed', versionCodes: ['141'] }] },
  ]
  // 151 was uploaded to internal, then replaced by 155: Play no longer has it.
  const gone = playBuildFor(tracks, 'beta', 151)
  assert.equal(gone.code, 149)
  assert.equal(gone.fallback, true)
  assert.equal(gone.already, true)
  const prod = playBuildFor(tracks, 'production', 151)
  assert.deepEqual([prod.code, prod.fallback, prod.already, prod.release.track], [149, true, false, 'beta'])
  const fresh = playBuildFor(tracks, 'beta', 155)
  assert.deepEqual([fresh.code, fresh.fallback, fresh.already, fresh.release.name], [155, false, false, '1.0.155'])
  assert.equal(playBuildFor(tracks, 'beta', 140), null)
  assert.equal(playBuildFor([], 'beta', 151), null)
})

test('desktop build: only the app of the promoted commit itself, with its macOS files', async () => {
  const { desktopProblem } = await import('./release-lib.mjs')
  const build = { tag: 'desktop-v0.3.60', sha: 'aaaaaaaa1111' }
  const full = ['Taskdesk.dmg', 'TaskdeskSetup.exe']
  assert.equal(desktopProblem({ build, sha: 'aaaaaaaa1111', assets: full }), null)
  // v0.3.1: tagged while the build of its own commit was still running, so the newest build was an older app.
  assert.match(desktopProblem({ build, sha: 'bbbbbbbb2222', assets: full }), /not out.*desktop-v0\.3\.60/)
  assert.equal(desktopProblem({ build, sha: 'bbbbbbbb2222', assets: full, older: true }), null)
  assert.match(desktopProblem({ build, sha: 'bbbbbbbb2222', assets: full, stable: true }), /new beta.*older_desktop=true/)
  // A cancelled macOS job: no dmg, never on a channel, also not with older.
  assert.match(desktopProblem({ build, sha: 'aaaaaaaa1111', assets: ['TaskdeskSetup.exe'], older: true }), /no macOS files/)
  assert.equal(desktopProblem({ build: null, sha: 'aaaaaaaa1111' }), null)
})

test('release notes: thanks every contributor once, A-Z, no bots; then the star sentence', () => {
  const star = 'If this release helped you, [star Taskdesk on GitHub](https://github.com/taskdeskdev/taskdesk) so others can find it.'
  assert.equal(thanksLines(['zoe', 'dependabot[bot]', 'Alice', 'zoe', '', 'renovate-bot']),
    `Thanks to everyone who contributed to this release: @Alice, @zoe.\n\n${star}`)
  assert.equal(thanksLines([]), star)
})

test('release metadata records each opt-in and keeps the previous phone builds readable', async () => {
  const { mobilePlatforms, platformLine, releaseBuildLine, releasePlatformChoice, phoneBuildsFromNotes } = await import('./release-lib.mjs')
  for (const choice of ['server,desktop', 'ios', 'android', 'all']) {
    assert.equal(releasePlatformChoice(platformLine(choice)), choice)
  }
  assert.deepEqual(mobilePlatforms('ios'), ['ios'])
  assert.deepEqual(mobilePlatforms('android'), ['android'])
  assert.deepEqual(mobilePlatforms('all'), ['ios', 'android'])
  assert.deepEqual(mobilePlatforms(), [])
  assert.throws(() => mobilePlatforms('desktop'), /Unknown platform selection/)
  const previous = 'Stable from v0.4.0-beta.2. iPhone build: 2163. Android: 0.4.0 (223). Desktop app: desktop-v0.3.74.'
  assert.equal(releasePlatformChoice(previous), 'server,desktop')
  const channelPhones = phoneBuildsFromNotes(previous)
  const line = releaseBuildLine({ channelPhones, desktop: { tag: 'desktop-v0.3.90' } })
  assert.equal(line, 'iPhone build: 2163. Android: 0.4.0 (223). Desktop app: desktop-v0.3.90.')
  assert.deepEqual(phoneBuildsFromNotes(line), channelPhones)
})

test('hotfix release branches: parseReleaseBranch, versionGap and changelogSection', async () => {
  const { betaVersion, changelogSection, parseReleaseBranch, versionGap } = await import('./release-lib.mjs')
  assert.deepEqual(parseReleaseBranch('release/0.4'), { major: 0, minor: 4, prefix: '0.4' })
  assert.deepEqual(parseReleaseBranch('release/1.12'), { major: 1, minor: 12, prefix: '1.12' })
  for (const bad of ['master', 'release/0.4.1', 'release/foo', 'release/01.2', '']) assert.equal(parseReleaseBranch(bad), null)

  const tags = ['v0.4.0', 'v0.5.0-beta.1', 'v0.5.0-beta.2']
  // Patch 0.4.1 on release/0.4 is allowed even while master already has 0.5.0 betas.
  assert.equal(versionGap('0.4.1', tags, { releaseBranch: 'release/0.4' }), null)
  assert.equal(betaVersion('0.4.1', tags, { releaseBranch: 'release/0.4' }), '0.4.1')
  // Already-released 0.4.0 tells the maintainer to raise release/0.4 to 0.4.1 (not changelog-v0.4.0 on master).
  assert.match(versionGap('0.4.0', tags, { releaseBranch: 'release/0.4' }), /raise package\.json.*on release\/0\.4 to 0\.4\.1/)
  // Wrong minor for the branch is refused.
  assert.match(versionGap('0.5.0', tags, { releaseBranch: 'release/0.4' }), /does not match release\/0\.4/)
  // Once 0.5.0 is stable, a 0.4.1 hotfix cannot replace the newer minor stable.
  assert.match(versionGap('0.4.1', ['v0.4.0', 'v0.5.0'], { releaseBranch: 'release/0.4' }), /not newer than the stable v0\.5\.0/)

  const md = '# Changelog\n\n## Unreleased\n\n## 0.4.1 (2026-12-10)\n\n- Fix crash on mesh sign-in.\n  More detail.\n- Second fix.\n\n## 0.4.0 (2026-12-08)\n\n- Earlier.\n'
  assert.deepEqual(changelogSection(md, '0.4.1'), ['- Fix crash on mesh sign-in.\n  More detail.', '- Second fix.'])
  assert.deepEqual(changelogSection(md, '0.4.2'), [])
})

test('Chrome extension: store versions from Taskdesk versions, and which items a promotion sends it to', async () => {
  const { chromeStoreVersion: v, chromeTagOf, newestChromeTag, chromeItems } = await import('./release-lib.mjs')
  assert.equal(v('0.5.1-beta.2'), '0.5.1.2')
  assert.equal(v('v0.5.1'), '0.5.1.999')
  assert.throws(() => v('0.5.1-beta.0'), /beta 1 to 998/)
  assert.throws(() => v('1.2'), /X.Y.Z/)
  assert.deepEqual(chromeTagOf('chrome-beta-v0.5.1.2'), { item: 'beta', version: '0.5.1.2' })
  assert.equal(chromeTagOf('chrome-v1.2.0'), null, 'the first item\'s tags count no more')
  const tags = [{ name: 'chrome-stable-v0.5.0.999', sha: 's1' }, { name: 'chrome-beta-v0.5.1.2', sha: 'b2' }, { name: 'chrome-beta-v0.5.1.10', sha: 'b10' }, { name: 'chrome-v1.2.0', sha: 'old' }]
  assert.equal(newestChromeTag(tags, 'beta').name, 'chrome-beta-v0.5.1.10')
  assert.equal(newestChromeTag([], 'stable'), null)
  const changed = () => true
  const same = () => false
  // A beta: only the beta item, and only while it exists.
  assert.deepEqual(chromeItems({ to: 'beta', taskdeskVersion: 'v0.5.1-beta.11', tags, changedSince: changed }), [{ item: 'beta', version: '0.5.1.11', since: 'chrome-beta-v0.5.1.10' }])
  assert.deepEqual(chromeItems({ to: 'beta', taskdeskVersion: 'v0.5.1-beta.11', tags, changedSince: changed, betaItem: false }), [])
  assert.deepEqual(chromeItems({ to: 'beta', taskdeskVersion: 'v0.5.1-beta.11', tags, changedSince: same }), [], 'unchanged: no package')
  // A stable: both items, each when the extension changed since its own last package.
  assert.deepEqual(chromeItems({ to: 'stable', taskdeskVersion: '0.5.1', tags, changedSince: (sha) => sha === 's1' }).map((i) => i.item), ['stable'])
  assert.deepEqual(chromeItems({ to: 'stable', taskdeskVersion: '0.5.1', tags: [], changedSince: same }).map((i) => [i.item, i.version]), [['stable', '0.5.1.999'], ['beta', '0.5.1.999']])
  // Never a store version at or below the item's last one (a hotfix of an older minor).
  assert.deepEqual(chromeItems({ to: 'stable', taskdeskVersion: '0.5.0', tags, changedSince: changed, betaItem: false }), [])
})

test('Chrome extension: the store steps of one item', async () => {
  const { chromeStoreSteps: s } = await import('./release-lib.mjs')
  const st = (published, submitted) => ({ published, submitted })
  assert.deepEqual(s({ item: 'stable', version: '0.5.1.999', status: st('0.5.0.999', null) }).steps, ['upload', 'publish:DEFAULT_PUBLISH'])
  assert.deepEqual(s({ item: 'beta', version: '0.5.1.3', status: st('0.5.1.1', { version: '0.5.1.2', state: 'PENDING_REVIEW' }) }).steps, ['cancel', 'upload', 'publish:DEFAULT_PUBLISH'])
  // A re-run: in review or live already leaves it alone; approved and staged goes live.
  assert.deepEqual(s({ item: 'stable', version: '0.5.1.999', status: st('0.5.0.999', { version: '0.5.1.999', state: 'PENDING_REVIEW' }) }).steps, [])
  assert.deepEqual(s({ item: 'stable', version: '0.5.1.999', status: st('0.5.1.999', null) }).steps, [])
  assert.deepEqual(s({ item: 'stable', version: '0.5.1.999', status: st('0.5.0.999', { version: '0.5.1.999', state: 'STAGED' }) }).steps, ['publish:DEFAULT_PUBLISH'])
  assert.deepEqual(s({ item: 'stable', version: '0.5.1.999', status: st('0.5.0.999', { version: '0.5.1.999', state: 'CANCELLED' }) }).steps, ['upload', 'publish:DEFAULT_PUBLISH'])
  assert.throws(() => s({ item: 'beta', version: '0.5.1.3', status: st(null, { version: '0.5.1.3', state: 'REJECTED' }) }), /rejected 0.5.1.3 of Taskdesk Beta/)
})

test('Chrome extension: the store state as the steps read it', async () => {
  const { storeState } = await import('./chrome-store.mjs')
  const s = storeState({
    publishedItemRevisionStatus: { state: 'PUBLISHED', distributionChannels: [{ crxVersion: '1.1.1', deployPercentage: 100 }] },
    submittedItemRevisionStatus: { state: 'STAGED', distributionChannels: [{ crxVersion: '1.2.0' }] },
  })
  assert.equal(s.published, '1.1.1')
  assert.deepEqual(s.submitted, { version: '1.2.0', state: 'STAGED' })
  assert.equal(storeState({ publishedItemRevisionStatus: { state: 'PUBLISHED_TO_TESTERS', distributionChannels: [{ crxVersion: '1.0.0' }] } }).published, null)
  assert.equal(storeState({}).submitted, null)
})

test('trunkTags: a hotfix tag of an older minor is not the trunk\'s; same or newer minors and other tags stay', () => {
  const tags = ['v0.4.0', 'v0.4.1-beta.1', 'v0.4.1', 'v0.5.0-beta.1', 'v1.0.0-beta.1', 'desktop-v0.4.130', 'ios-b2100']
  assert.deepEqual(trunkTags(tags, '0.5.0'), ['v0.5.0-beta.1', 'v1.0.0-beta.1', 'desktop-v0.4.130', 'ios-b2100'])
  assert.equal(newestBeta(trunkTags(tags, '0.5.0')).tag, 'v1.0.0-beta.1')
  assert.deepEqual(trunkTags(tags, '0.4.0'), tags)
  assert.deepEqual(trunkTags(tags, undefined), tags)
})

test('a release hold (STABLE_PROMOTE, PLAY_PROMOTE) is on with off, false, 0 or no in any case', () => {
  for (const v of ['off', 'OFF', ' Off ', 'false', 'False', '0', 'no']) assert.equal(isOff(v), true, v)
  for (const v of ['', undefined, null, 'on', 'true', '1']) assert.equal(isOff(v), false, String(v))
})

test('stable: the newest beta at least 24 h old, none while a regression is open', () => {
  const now = Date.parse('2026-12-14T09:30:00Z')
  const betas = [ // newest first
    { tag: 'v0.3.3-beta.4', version: '0.3.3', date: '2026-12-14T03:00:00Z' },
    { tag: 'v0.3.3-beta.3', version: '0.3.3', date: '2026-12-12T03:00:00Z' },
    { tag: 'v0.3.3-beta.2', version: '0.3.3', date: '2026-12-11T03:00:00Z' },
    { tag: 'v0.3.3-beta.1', version: '0.3.3', date: '2026-12-10T03:00:00Z' },
  ]
  const stable = { tag: 'v0.3.2', version: '0.3.2' }
  assert.equal(pickStableBeta({ betas, stable, now }).beta.tag, 'v0.3.3-beta.3')
  // Any open regression blocks, also one opened before every beta and labelled later.
  assert.match(pickStableBeta({ betas, stable, now, regressions: [{ number: 5, createdAt: '2026-12-11T20:00:00Z' }] }).reason, /regression.*#5/)
  assert.match(pickStableBeta({ betas, stable, now, regressions: [{ number: 6, createdAt: '2026-11-01T00:00:00Z' }] }).reason, /#6/)
  assert.match(pickStableBeta({ betas: betas.slice(0, 1), stable, now }).reason, /24 h old/)
  assert.match(pickStableBeta({ betas, stable: { tag: 'v0.3.3', version: '0.3.3' }, now }).reason, /no beta newer/i)
  assert.equal(pickStableBeta({ betas, now }).beta.tag, 'v0.3.3-beta.3')
})

test("TestFlight: another build in Apple's review is a warning, not a failure", () => {
  assert.equal(reviewOutcome(409, '{"errors":[{"code":"STATE_ERROR.ANOTHER_BUILD_IN_REVIEW"}]}'), 'waiting')
  assert.equal(reviewOutcome(422, '{"errors":[{"code":"ENTITY_UNPROCESSABLE.ANOTHER_BUILD_IN_REVIEW"}]}'), 'waiting')
  assert.equal(reviewOutcome(422, '{"errors":[{"code":"ENTITY_UNPROCESSABLE.INVALID_QC_STATE"}]}'), 'done')
  assert.equal(reviewOutcome(500, 'ANOTHER_BUILD_IN_REVIEW'), 'error')
})

test('beta notes name the Beta and Stable downloads and the edge switch', () => {
  const t = betaDownloadNotes('owner/repo')
  assert.match(t, /Beta \(this build\).*attached to this release/)
  assert.match(t, /Stable: https:\/\/taskdesk\.dev\/download\.html/)
  assert.match(t, /Settings › Maintenance › Channel/)
})

test('the status text names the stable candidate, or why there is none', () => {
  const base = { edge: null, beta: null, stable: null, edgeToBeta: [], betaToStable: [] }
  assert.match(statusText({ ...base, stableCandidate: { tag: 'v0.3.3-beta.2', hours: 78 } }), /stable candidate: v0\.3\.3-beta\.2 \(78 h on beta\)/)
  assert.match(statusText({ ...base, stableCandidate: { tag: null, reason: 'No beta is 24 h old yet.' } }), /stable candidate: none \(No beta is 24 h old yet\.\)/)
  // After a stable the version bump pull request still open: the status says so, with the pull request.
  const reason = 'package.json is 0.3.2, which is already released as the stable v0.3.2: merge the version bump first.'
  assert.match(statusText({ ...base, versionBump: { version: '0.3.2', stable: 'v0.3.2', reason, pr: { number: 1012, url: 'https://github.com/o/r/pull/1012' } } }), /version bump missing: package\.json is 0\.3\.2.*Open pull request: #1012/)
  assert.match(statusText({ ...base, versionBump: { version: '0.3.2', stable: 'v0.3.2', reason, pr: null } }), /version bump missing: .*No pull request is open for it yet\./)
  assert.doesNotMatch(statusText(base), /version bump/)
})

test('after a stable from an older beta, the newest beta is tagged again as the next patch only when its commit carries that version', () => {
  const betas = [
    { tag: 'v0.4.0-beta.7', version: '0.4.0', beta: 7, sha: 'c'.repeat(40) },
    { tag: 'v0.4.0-beta.4', version: '0.4.0', beta: 4, sha: 'a'.repeat(40) },
  ]
  const names = ['v0.3.2', 'v0.4.0-beta.4', 'v0.4.0-beta.7']
  // The newest beta's commit says 0.4.0 (as every beta of 0.4.0 does): no tag of 0.4.1 on it, the reason instead.
  const blocked = retagAfterStable({ betas, version: '0.4.0', sha: 'a'.repeat(40), names, versionAt: () => '0.4.0' })
  assert.equal(blocked.tag, undefined)
  assert.equal(blocked.from, 'v0.4.0-beta.7')
  assert.match(blocked.blocked, /carries version 0\.4\.0, not 0\.4\.1.*beta installs get the stable 0\.4\.0/)
  assert.ok(retagAfterStable({ betas, version: '0.4.0', sha: 'a'.repeat(40), names }).blocked, 'an unknown version never gets a tag')
  // Its commit says 0.4.1: tagged again as 0.4.1-beta.1.
  assert.deepEqual(retagAfterStable({ betas, version: '0.4.0', sha: 'a'.repeat(40), names, versionAt: () => '0.4.1' }), { tag: 'v0.4.1-beta.1', sha: 'c'.repeat(40), from: 'v0.4.0-beta.7' })
  assert.deepEqual(retagAfterStable({ betas, version: '0.4.0', sha: 'a'.repeat(40), names: [...names, 'v0.4.1-beta.1'], versionAt: () => '0.4.1' }).tag, 'v0.4.1-beta.2')
  assert.equal(retagAfterStable({ betas, version: '0.4.0', sha: 'c'.repeat(40), names }), null)
  // A newer version's beta sorts after the stable already: nothing to do.
  assert.equal(retagAfterStable({ betas: [{ tag: 'v0.5.0-beta.1', version: '0.5.0', beta: 1, sha: 'd'.repeat(40) }, ...betas], version: '0.4.0', sha: 'a'.repeat(40), names }), null)
})
