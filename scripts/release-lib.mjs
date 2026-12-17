// The pure rules of the release channels (docs/RELEASING.md, "Channels and promotion"): versions and their order,
// the next beta number, which phone build belongs to a commit, a commit's CI state, the CHANGELOG move of a stable
// release and the text summary of scripts/release-status.mjs. No git, no network: scripts/release-gh.mjs feeds them.
// Tested in release-lib.test.mjs.

/** The checks a commit on master needs (the required checks of master's branch protection). */
export const REQUIRED_CHECKS = ['CI passed', 'Private data scan']
const LEGACY_REQUIRED_CHECKS = ['Typecheck, test, build', 'Server mode (Linux)', 'Private data scan']

/** "v0.3.1-beta.2" or "0.3.1" → { major, minor, patch, beta } (beta: null for a stable version); null when not a version. */
export function parseVersion(text) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/.exec(String(text).trim())
  if (!m) return null
  return { major: +m[1], minor: +m[2], patch: +m[3], beta: m[4] === undefined ? null : +m[4] }
}

/** Semantic order: < 0 when a is older than b. A beta comes before its own stable version (0.3.1-beta.9 < 0.3.1). */
export function compareVersions(a, b) {
  const x = typeof a === 'string' ? parseVersion(a) : a
  const y = typeof b === 'string' ? parseVersion(b) : b
  if (!x || !y) throw new Error(`Not a version: ${!x ? a : b}`)
  for (const k of ['major', 'minor', 'patch']) if (x[k] !== y[k]) return x[k] - y[k]
  if (x.beta === y.beta) return 0
  if (x.beta === null) return 1
  if (y.beta === null) return -1
  return x.beta - y.beta
}

export const formatVersion = (v) => `${v.major}.${v.minor}.${v.patch}${v.beta === null ? '' : `-beta.${v.beta}`}`
export const nextPatch = (version) => { const v = parseVersion(version); if (!v) throw new Error(`Not a version: ${version}`); return `${v.major}.${v.minor}.${v.patch + 1}` }
/**
 * The version master moves to after the stable `released` (docs/RELEASING.md, "Version names"): every stable is a patch,
 * so after X.Y.Z master is X.Y.(Z+1). Never back: master's `current` version stays when it is already past that (a new
 * minor X.(Y+1).0 set by hand in a pull request, or master after a hotfix from an older release/X.Y branch).
 */
export function versionAfterStable(released, current) {
  const next = nextPatch(released)
  return compareVersions(next, current) > 0 ? next : current
}

/** "release/0.4" → { major: 0, minor: 4, prefix: "0.4" }; null for any other branch name. */
export function parseReleaseBranch(branch) {
  const m = /^release\/(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(String(branch ?? '').trim())
  return m ? { major: +m[1], minor: +m[2], prefix: `${m[1]}.${m[2]}` } : null
}

/** The release tags among `tags` (names), newest first: { tag, version, beta }. */
export function releaseTags(tags) {
  return tags.map((tag) => ({ tag, v: /^v/.test(tag) ? parseVersion(tag) : null })).filter((t) => t.v)
    .sort((a, b) => compareVersions(b.v, a.v)).map(({ tag, v }) => ({ tag, version: formatVersion({ ...v, beta: null }), beta: v.beta }))
}
export const newestStable = (tags) => releaseTags(tags).find((t) => t.beta === null) ?? null
export const newestBeta = (tags) => releaseTags(tags).find((t) => t.beta !== null) ?? null

/**
 * The release tags of the trunk whose package.json says `version`: a beta or stable of an older minor (0.4.1-beta.1
 * once master is on 0.5.0) was made on its release/X.Y hotfix branch and is not on the trunk, so it is never the
 * trunk's last beta (planBeta's "older than the last beta" check). Other tags pass unchanged.
 */
export function trunkTags(tags, version) {
  const cur = parseVersion(version)
  if (!cur) return tags
  return tags.filter((t) => {
    const v = /^v/.test(t) ? parseVersion(t) : null
    return !v || v.major > cur.major || (v.major === cur.major && v.minor >= cur.minor)
  })
}

/**
 * Why package.json's version may not get a beta, or null when it may: it must be newer than the newest stable release
 * (a beta sorts after the stable the installs have, and every build of the commit shows package.json's version, so the
 * tag can never name another one). After a stable vX.Y.Z, package.json moves on only with the version bump pull request
 * (promote.mjs changelog, branch changelog-vX.Y.Z); until it is merged no beta can be made.
 */
export function versionGap(pkgVersion, tags, { releaseBranch } = {}) {
  const v = parseVersion(pkgVersion ?? '')
  if (!v || v.beta !== null) return `package.json has no plain version: ${pkgVersion}.`
  const rb = releaseBranch ? parseReleaseBranch(releaseBranch) : null
  if (releaseBranch && !rb) return `Not a release branch: ${releaseBranch} (expected release/X.Y).`
  if (rb && (v.major !== rb.major || v.minor !== rb.minor)) {
    return `package.json is ${pkgVersion}, which does not match ${releaseBranch} (expected ${rb.prefix}.Z).`
  }
  const stable = newestStable(tags)
  if (!stable || compareVersions(pkgVersion, stable.version) > 0) return null
  if (rb) {
    const sv = parseVersion(stable.version)
    if (sv.major === rb.major && sv.minor === rb.minor) {
      return `package.json is ${pkgVersion}, which is already released as the stable ${stable.tag}: raise package.json, ios/project.yml and android/VERSION on ${releaseBranch} to ${nextPatch(stable.version)}, then make the beta.`
    }
    return `package.json is ${pkgVersion}, which is not newer than the stable ${stable.tag}: ${releaseBranch} is older than the current stable release.`
  }
  return `package.json is ${pkgVersion}, which is already released as the stable ${stable.tag}: merge the version bump first (the pull request of the branch changelog-${stable.tag}, which raises package.json, ios/project.yml and android/VERSION to ${nextPatch(stable.version)}), then make the beta.`
}

/**
 * The version a new beta gets: always package.json's at the beta's commit, the version every build of that commit
 * shows. Throws (versionGap) when that version is already released as a stable.
 */
export function betaVersion(pkgVersion, tags, opts) {
  const gap = versionGap(pkgVersion, tags, opts)
  if (gap) throw Object.assign(new Error(gap), { versionGap: true })
  return formatVersion({ ...parseVersion(pkgVersion), beta: null })
}

/** N of the next `v<version>-beta.N`: one more than the highest so far for that version, else 1. */
export function nextBetaNumber(tags, version) {
  let n = 0
  for (const t of tags) {
    const v = parseVersion(t)
    if (/^v/.test(t) && v && v.beta !== null && formatVersion({ ...v, beta: null }) === version) n = Math.max(n, v.beta)
  }
  return n + 1
}

/** "ios-b2052" → 2052; null for other tags. */
export const iosBuildOf = (tag) => { const m = /^ios-b(\d+)$/.exec(tag); return m ? +m[1] : null }

/**
 * An Android build's tag → { versionName, versionCode }; null for other tags. android-release.yml tags every upload
 * `android-b<versionCode>` (versionName is package.json's version at that commit, the same for many builds, so it
 * is not in the tag: versionName null, release-gh.mjs reads it from the commit). Builds before it were tagged
 * `android-v<versionName>` with versionName android/VERSION (major.minor) + "." + versionCode ("android-v1.0.149"):
 * still read, for the history.
 */
export function androidBuildOf(tag) {
  const b = /^android-b(\d+)$/.exec(tag)
  if (b) return { versionName: null, versionCode: +b[1] }
  const m = /^android-v((?:\d+\.)*(\d+))$/.exec(tag)
  return m ? { versionName: m[1], versionCode: +m[2] } : null
}

/** "desktop-v0.3.62" → { version: "0.3.62", n: [0, 3, 62] }: a build of desktop-release.yml. null for other tags. */
export function desktopBuildOf(tag) {
  const m = /^desktop-v(\d+)\.(\d+)\.(\d+)$/.exec(tag)
  return m ? { version: `${m[1]}.${m[2]}.${m[3]}`, n: [+m[1], +m[2], +m[3]] } : null
}

const byNumbers = (a, b) => b.n[0] - a.n[0] || b.n[1] - a.n[1] || b.n[2] - a.n[2]

/**
 * Why a desktop build may not go on a channel for the commit `sha`, or null when it may. A channel must get the app of
 * that very commit: the build's tag must be on `sha` itself (the app carries the service, so nearly every merge changes
 * it; an older build is an older app, which is how v0.3.1 went out with the app from before its last fixes), and the
 * build must have its macOS files (a cancelled macOS job leaves a release without the dmg). `older` allows an older build
 * on purpose (a change after it that did not touch the app, e.g. docs).
 */
export function desktopProblem({ build, sha, assets = [], older = false, stable = false }) {
  if (!build) return null
  if (!assets.some((a) => /\.dmg$/.test(a))) return `The desktop build ${build.tag} has no macOS files (its macOS job did not finish): promote the commit of a complete desktop build instead.`
  if (build.sha !== sha && !older && stable) return `The beta on ${sha.slice(0, 8)} has an older desktop build (${build.tag} from ${build.sha.slice(0, 8)}): make a new beta from the commit of a desktop build, or run with older_desktop=true when nothing after ${build.tag} changed the app.`
  if (build.sha !== sha && !older) return `The desktop build of ${sha.slice(0, 8)} is not out: the newest one on or before it, ${build.tag}, is from ${build.sha.slice(0, 8)}, an older app. Wait for desktop-release.yml on this commit, or promote the commit of a desktop build (git rev-list -n1 ${build.tag}); older_desktop allows it when nothing after it changed the app.`
  return null
}

/** The build tags among `tags` ({ name, sha }): iPhone, Android and the desktop app, newest build first. */
export function buildTags(tags) {
  const ios = tags.filter((t) => iosBuildOf(t.name) !== null).map((t) => ({ ...t, build: iosBuildOf(t.name) })).sort((a, b) => b.build - a.build)
  const android = tags.filter((t) => androidBuildOf(t.name)).map((t) => ({ ...t, ...androidBuildOf(t.name) })).sort((a, b) => b.versionCode - a.versionCode)
  const desktop = tags.filter((t) => desktopBuildOf(t.name)).map((t) => ({ ...t, ...desktopBuildOf(t.name) })).sort(byNumbers).map(({ n, ...t }) => t)
  return { ios, android, desktop }
}

/**
 * The newest build (of a list sorted newest first) whose commit is on or before the commit: `contains(sha)` says
 * whether the commit has that sha in its history (itself included). It may be async. null when none is.
 */
export async function pickBuild(builds, contains) {
  for (const b of builds) if (await contains(b.sha)) return b
  return null
}

/**
 * A commit's CI state from its own check runs ({ name, status, conclusion }) and, when those did not finish (master's
 * runs are often cancelled by the next merge), from the check runs of the pull request it was merged from:
 * 'green' (its own required checks passed), 'red' (one of them failed), 'green-pr' (the pull request's checks passed;
 * branch protection let it merge), 'pending' (still running, nothing else to go by) or 'unknown'.
 */
export function ciState(own, pr = null, required = REQUIRED_CHECKS) {
  // Older commits before the aggregate `CI passed` job used the individual CI job names.
  let checks = required
  if (required === REQUIRED_CHECKS) {
    const hasAggregate = [...(own ?? []), ...(pr ?? [])].some((r) => r.name === 'CI passed' && r.conclusion !== 'skipped')
    const hasLegacy = [...(own ?? []), ...(pr ?? [])].some((r) => r.name === 'Typecheck, test, build' || r.name === 'Server mode (Linux)')
    if (!hasAggregate && hasLegacy) checks = LEGACY_REQUIRED_CHECKS
  }
  // A check can have several runs (re-runs): the newest one counts.
  const pick = (runs) => {
    const m = new Map()
    for (const r of runs ?? []) {
      if (!checks.includes(r.name) || r.conclusion === 'skipped') continue
      const had = m.get(r.name)
      if (!had || (r.started_at ?? '') > (had.started_at ?? '')) m.set(r.name, r)
    }
    return m
  }
  const mine = pick(own)
  const bad = ['failure', 'timed_out', 'action_required', 'startup_failure']
  if ([...mine.values()].some((r) => bad.includes(r.conclusion))) return 'red'
  if (checks.every((n) => mine.get(n)?.conclusion === 'success')) return 'green'
  if (pr) {
    const theirs = pick(pr)
    if (checks.every((n) => theirs.get(n)?.conclusion === 'success')) return 'green-pr'
    if ([...theirs.values()].some((r) => bad.includes(r.conclusion))) return 'red'
  }
  if ([...mine.values()].some((r) => r.status !== 'completed')) return 'pending'
  return 'unknown'
}
export const isGreen = (state) => state === 'green' || state === 'green-pr'

/** The entries ("- " lines and their continuation lines) of a CHANGELOG section matching `heading`. */
function sectionEntries(md, heading) {
  const lines = md.split('\n')
  const start = lines.findIndex((l) => heading.test(l))
  if (start < 0) return []
  const entries = []
  for (let i = start + 1; i < lines.length && !/^## /.test(lines[i]); i++) {
    if (/^- /.test(lines[i])) entries.push(lines[i])
    else if (/^\s+\S/.test(lines[i]) && entries.length) entries[entries.length - 1] += `\n${lines[i]}`
  }
  return entries
}

/** The entries ("- " lines and their continuation lines) of the "## Unreleased" section of a CHANGELOG. */
export const unreleasedEntries = (md) => sectionEntries(md, /^## Unreleased\s*$/)

/** The entries of a release's own "## X.Y.Z (...)" section (e.g. written on a release/X.Y hotfix branch). */
export function changelogSection(md, version) {
  const v = String(version ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return sectionEntries(md, new RegExp(`^## ${v}(?:\\s|$)`))
}

/**
 * master's CHANGELOG after the stable release `version`: the entries that were in "Unreleased" at the released commit
 * (`released`) move into a new section "## <version> (<date>)" right below "Unreleased"; entries merged after that
 * commit stay under "Unreleased".
 */
export function releaseChangelog(md, released, version, date) {
  const lines = md.split('\n')
  const start = lines.findIndex((l) => /^## Unreleased\s*$/.test(l))
  if (start < 0) throw new Error('CHANGELOG.md has no "## Unreleased" section.')
  let end = start + 1
  while (end < lines.length && !/^## /.test(lines[end])) end++
  const keep = unreleasedEntries(md).filter((e) => !released.includes(e))
  const section = released.length ? released : ['- Small fixes.']
  const out = [...lines.slice(0, start), '## Unreleased', '', ...keep, ...(keep.length ? [''] : []),
    `## ${version} (${date})`, '', ...section, '', ...lines.slice(end)]
  return out.join('\n').replace(/\n{3,}/g, '\n\n')
}

/**
 * How every app shows its version to a person: the Taskdesk version (package.json, the same on the server, the
 * desktop app, the iPhone and Android) and the build that counts up per platform: "0.3.3 (build 195)". Without a
 * build only the version. The phone apps word it the same way (tr "{version} (build {build})").
 */
export const versionLabel = (version, build) => (build === null || build === undefined || build === '' ? String(version) : `${version} (build ${build})`)

/**
 * The copies of package.json's version the phone builds start from (docs/RELEASING.md, "Version names"): ios/project.yml
 * MARKETING_VERSION and android/VERSION. They must say the same as package.json (release-lib.test.mjs checks it); a
 * version change touches ios/ and android/, so it starts a new iPhone and Android build of that version.
 */
export function setMarketingVersion(yml, version) {
  if (!/^(\s*)MARKETING_VERSION:\s*"[^"]*"/m.test(yml)) throw new Error('ios/project.yml has no MARKETING_VERSION.')
  return yml.replace(/^(\s*)MARKETING_VERSION:\s*"[^"]*"/m, `$1MARKETING_VERSION: "${version}"`)
}
export const marketingVersionOf = (yml) => /^\s*MARKETING_VERSION:\s*"([^"]*)"/m.exec(yml)?.[1] ?? null

/** package.json's text with another "version", nothing else touched. */
export function setPackageVersion(text, version) {
  if (!/"version":\s*"[^"]*"/.test(text)) throw new Error('package.json has no "version".')
  return text.replace(/"version":\s*"[^"]*"/, `"version": "${version}"`)
}

const PLATFORM_CHOICES = {
  'server,desktop': [],
  ios: ['ios'],
  android: ['android'],
  all: ['ios', 'android'],
}

export function mobilePlatforms(choice = 'server,desktop') {
  if (!Object.hasOwn(PLATFORM_CHOICES, choice)) throw new Error(`Unknown platform selection: ${choice}.`)
  return PLATFORM_CHOICES[choice]
}

/** Older releases have build notes but no record of an explicit mobile opt-in. */
export function platformLine(choice) {
  return `Platforms: ${['server', 'desktop', ...mobilePlatforms(choice)].join(',')}`
}

export function releasePlatformChoice(notes = '') {
  const line = [...notes.matchAll(/^Platforms: [^\r\n]+\r?$/gm)].at(-1)?.[0].trim()
  return Object.keys(PLATFORM_CHOICES).find((choice) => platformLine(choice) === line) ?? 'server,desktop'
}

export function phoneBuildsFromNotes(notes = '') {
  const match = [...notes.matchAll(/iPhone build: (\d+|-)\. Android: (?:(\d+\.\d+\.\d+) \((\d+)\)|-)\./g)].at(-1)
  if (!match) return {}
  const [, ios, androidVersion, androidCode] = match
  const build = Number(ios)
  return {
    ios: build ? { build } : null,
    android: androidCode ? { versionName: androidVersion, versionCode: Number(androidCode) } : null,
  }
}

export function releaseBuildLine(plan) {
  return buildsLine({ ...(plan.channelPhones ?? plan), desktop: plan.desktop })
}

/**
 * The line at the end of a release's notes that names its phone and desktop builds. server/track.ts reads the phone
 * builds back out of it on every server, also on servers older than this code, whose rule is
 * /Android:\s*[\d.]+\s*\((\d+)\)/: so the machine-read part stays exactly "iPhone build: <n>" and
 * "Android: <X.Y.Z> (<versionCode>)" (release-lib.test.mjs checks it with that old rule). The versionName must be known
 * (package.json at the build's commit); the "(build N)" wording for people is in the plan, not here.
 */
export function buildsLine(b) {
  if (b.android && !parseVersion(b.android.versionName ?? '')) throw new Error(`The Android build ${b.android.tag ?? b.android.versionCode} has no known version (package.json at its commit).`)
  return `iPhone build: ${b.ios?.build ?? '-'}. Android: ${b.android ? `${b.android.versionName} (${b.android.versionCode})` : '-'}. Desktop app: ${b.desktop?.tag ?? '-'}.`
}

/** Release notes from commit subjects: "- subject" lines, the PR number kept as a link GitHub renders. */
export const notesFromCommits = (subjects) => subjects.length ? subjects.map((s) => `- ${s}`).join('\n') : '- No changes since the last beta.'
/** The closing lines of release notes: thanks to everyone whose commits are in the release (GitHub logins of the
 *  squash-merged PRs' authors, bots left out, each once, A-Z) and the star sentence. Nothing that rewards a star. */
export const thanksLines = (logins) => {
  const people = [...new Set(logins.filter((l) => l && !/\[bot\]$|-bot$/i.test(l)))].sort((a, b) => a.localeCompare(b))
  const thanks = people.length ? `Thanks to everyone who contributed to this release: ${people.map((l) => `@${l}`).join(', ')}.` : ''
  return [thanks, 'If this release helped you, [star Taskdesk on GitHub](https://github.com/taskdeskdev/taskdesk) so others can find it.'].filter(Boolean).join('\n\n')
}

/** Bind the approved text to the exact candidate and keep its machine-read metadata in the publisher. */
export function reviewedReleaseNotes(plan, review) {
  const text = review?.text?.trim()
  if (!text) throw new Error('Provide the reviewed release notes from the approved dry run.')
  if (review.tag !== plan.tag || review.sha !== plan.sha) {
    throw new Error(`The reviewed release must match ${plan.tag} on ${plan.sha}. Run a new dry run and review its notes.`)
  }
  if (/iPhone build:|Android:\s*[\d.]+\s*\(\d+\)|^Platforms:|<!--\s*desktop:/im.test(text)) {
    throw new Error('Remove the build and platform metadata from the reviewed notes. The workflow adds it.')
  }
  return text
}

export const hoursSince = (iso, now = Date.now()) => iso ? Math.round((now - Date.parse(iso)) / 36e5) : null

/** The short text of scripts/release-status.mjs for the promotion agent. */
export function statusText(s) {
  const out = []
  const ch = (name, c) => {
    if (!c) { out.push(`${name}: none yet`); return }
    const ios = c.ios ? `iPhone ${c.ios.build}` : 'iPhone -'
    const android = c.android ? `Android ${versionLabel(c.android.versionName ?? '?', c.android.versionCode)}` : 'Android -'
    const desktop = c.desktop ? `desktop ${c.desktop.version}` : 'desktop -'
    out.push(`${name}: ${c.tag ?? c.sha.slice(0, 8)} ${c.sha.slice(0, 8)} ${c.date?.slice(0, 16).replace('T', ' ') ?? ''}${c.hours !== null && c.hours !== undefined ? ` (${c.hours} h ago)` : ''} · ${ios} · ${android} · ${desktop}`)
  }
  ch('edge', s.edge)
  ch('beta', s.beta)
  ch('stable', s.stable)
  const list = (title, commits) => {
    out.push(`${title}: ${commits.length} commit(s)`)
    for (const c of commits.slice(0, 30)) out.push(`  - ${c.subject}`)
    if (commits.length > 30) out.push(`  … and ${commits.length - 30} more`)
  }
  list('edge → beta', s.edgeToBeta ?? [])
  list('beta → stable', s.betaToStable ?? [])
  if (s.candidate) out.push(`beta candidate: ${s.candidate.sha.slice(0, 8)} CI ${s.candidate.ci}${s.candidate.hoursOnMaster !== null ? `, on master for ${s.candidate.hoursOnMaster} h` : ''}${s.candidate.note ? ` (${s.candidate.note})` : ''}`)
  else out.push('beta candidate: none (no commit with green checks found)')
  if (s.stableCandidate) out.push(s.stableCandidate.tag ? `stable candidate: ${s.stableCandidate.tag} (${s.stableCandidate.hours} h on beta)` : `stable candidate: none (${s.stableCandidate.reason})`)
  out.push(`open bugs since the last beta: ${s.bugs?.length ?? 0}`)
  for (const b of s.bugs ?? []) out.push(`  - #${b.number} ${b.title}`)
  if (s.versionBump) out.push(`version bump missing: ${s.versionBump.reason}${s.versionBump.pr ? ` Open pull request: #${s.versionBump.pr.number} ${s.versionBump.pr.url}` : ' No pull request is open for it yet.'}`)
  out.push(`open regressions (block the train): ${s.regressions?.length ?? 0}`)
  for (const b of s.regressions ?? []) out.push(`  - #${b.number} ${b.title}`)
  return out.join('\n')
}

/**
 * Which Android build a promotion puts on a Play track (scripts/play-promote.mjs). Play keeps an uploaded build only
 * while a track holds it: android-release.yml uploads every build to internal, so a newer build replaces an older one
 * there and Play then answers 404 for the older versionCode. `tracks` is the edit's track list
 * ([{ track, releases: [{ status, versionCodes }] }]), `code` the planned versionCode.
 * Returns { code, release (the build's release on another track, for its name and notes), already (it is the target
 * track's release), fallback (the planned build is gone, this is the newest older one a track still holds) };
 * null when Play holds neither the planned build nor an older one.
 */
export function playBuildFor(tracks, track, code) {
  const want = Number(code)
  const releases = (tracks ?? []).flatMap((t) => (t.releases ?? []).map((r) => ({ ...r, track: t.track })))
  const holds = (c) => releases.filter((r) => (r.versionCodes ?? []).map(Number).includes(c))
  const isTarget = (c) => holds(c).some((r) => r.track === track && r.status === 'completed')
  const pick = (c, fallback) => ({ code: c, release: holds(c).find((r) => r.track !== track) ?? holds(c)[0] ?? null, already: isTarget(c), fallback })
  if (holds(want).length) return pick(want, false)
  const older = [...new Set(releases.flatMap((r) => (r.versionCodes ?? []).map(Number)))].filter((c) => c < want).sort((a, b) => b - a)
  return older.length ? pick(older[0], true) : null
}

/** Whether a repository variable that holds a release (STABLE_PROMOTE, PLAY_PROMOTE) is set: off, false, 0 or no, in any case. */
export const isOff = (value) => ['off', 'false', '0', 'no'].includes(String(value ?? '').trim().toLowerCase())

/**
 * The beta a stable release takes (Monday and Thursday train, docs/RELEASING.md): the newest beta that is at least
 * `minHours` old, newer than the stable release, and no open `regression` issue at all. `betas`
 * newest first ({ tag, version, date }), `regressions` the open ones ({ number, createdAt }). → { beta } or { reason }.
 */
export function pickStableBeta({ betas, stable = null, regressions = [], now = Date.now(), minHours = 24 }) {
  // Any open regression blocks the train (also one labelled long after it was opened): nobody knows which betas carry it.
  if (regressions.length) return { reason: `An open regression blocks the stable release: ${regressions.map((r) => `#${r.number}`).join(', ')}.` }
  const newer = (betas ?? []).filter((b) => !stable || compareVersions(b.version, stable.version) > 0)
  if (!newer.length) return { reason: 'There is no beta newer than the stable release.' }
  const old = newer.filter((b) => b.date && hoursSince(b.date, now) >= minHours)
  if (!old.length) return { reason: `No beta is ${minHours} h old yet (the newest, ${newer[0].tag}, is ${hoursSince(newer[0].date, now)} h old).` }
  return { beta: old[0] }
}

/**
 * After a stable vX.Y.Z made from an older beta of the same version (betas X.Y.Z-beta.N+1… came later),
 * the beta channel would install the stable, older code (a release sorts after all its betas). The promotion may tag
 * the newest beta's commit again as the first beta of the next version, X.Y.(Z+1)-beta.1, right after the stable, but
 * only when that commit's package.json says X.Y.(Z+1): a tag never names another version than the builds of its commit
 * show. A beta of X.Y.Z sits on a commit whose package.json is X.Y.Z, so in practice there is no retag: `blocked` says
 * why, and the beta channel gets the newest code again with the next beta after the version bump is merged.
 * `betas` are releaseTags with their sha, newest first; `names` every tag name; `versionAt(sha)` package.json's version
 * at a commit. → { tag, sha, from }, { blocked, from } or null when the stable is the newest beta.
 */
export function retagAfterStable({ betas, version, sha, names, versionAt = () => null }) {
  const newest = (betas ?? []).find((b) => b.beta !== null)
  if (!newest || newest.sha === sha || compareVersions(newest.version, version) !== 0) return null
  const next = nextPatch(version)
  const at = versionAt(newest.sha)
  if (at !== next) return { blocked: `${newest.tag}'s commit ${newest.sha.slice(0, 8)} carries version ${at ?? 'unknown'}, not ${next}, so it is not tagged again as a beta of ${next}: until the version bump is merged and the next beta is made, beta installs get the stable ${version}.`, from: newest.tag }
  return { tag: `v${next}-beta.${nextBetaNumber(names, next)}`, sha: newest.sha, from: newest.tag }
}

/**
 * What Apple's answer to a beta review submission means (scripts/testflight-public.mjs): Apple reviews one build of an
 * app at a time, so ANOTHER_BUILD_IN_REVIEW is 'waiting' (a warning: the build stays in the group and the next
 * promotion submits it again); another 409/422 is 'done' (submitted or approved already); anything else 'error'.
 */
export function reviewOutcome(status, body = '') {
  if (status !== 409 && status !== 422) return 'error'
  if (/ANOTHER_BUILD_IN_REVIEW/i.test(body)) return 'waiting'
  return 'done'
}

/** The lines at the end of a beta's release notes: the Stable and Beta downloads, and how to get edge. */
export function betaDownloadNotes(repo, site = 'https://taskdesk.dev') {
  return [
    '**Downloads**',
    `- Beta (this build): desktop app ${site}/download.html?channel=beta (the files are attached to this release, with the Chrome extension); iPhone: https://testflight.apple.com/join/5MjGPRa6 (TestFlight); Android: https://play.google.com/apps/testing/dev.taskdesk.mobile (open testing).`,
    `- Stable: ${site}/download.html; iPhone: the App Store; Android: Google Play.`,
    '- Edge (every merge): no download; switch an install in Settings › Maintenance › Channel.',
  ].join('\n')
}

/**
 * The Chrome extension (chrome-extension/extension, docs/RELEASING.md "The Chrome extension") rides on the release
 * train and carries Taskdesk's version: people see it as is (version_name "0.5.1-beta.2"), the store gets four numbers
 * that only grow (chromeStoreVersion). Two store items: "Taskdesk" (stable, CHROME_STORE_ID in server/chromestore.ts)
 * and "Taskdesk Beta" (unlisted, CHROME_BETA_ID). A promotion sends a new package to an item only when the extension's
 * files changed since the one it has (the tag chrome-<item>-v<store version> on the commit it came from).
 */
export function chromeStoreVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/.exec(v ?? '')
  if (!m) throw new Error(`Taskdesk version ${v}: X.Y.Z or X.Y.Z-beta.N`)
  if (m[4] !== undefined && (Number(m[4]) < 1 || Number(m[4]) > 998)) throw new Error(`Taskdesk version ${v}: beta 1 to 998`)
  return `${m[1]}.${m[2]}.${m[3]}.${m[4] ?? 999}`
}

const fourParts = (v) => v.split('.').map(Number)
const compareFour = (a, b) => { const x = fourParts(a); const y = fourParts(b); for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0 }

/** The store item and version of a tag chrome-<item>-v<W.X.Y.Z>, or null. */
export function chromeTagOf(name) {
  const m = /^chrome-(stable|beta)-v(\d+\.\d+\.\d+\.\d+)$/.exec(name)
  return m ? { item: m[1], version: m[2] } : null
}

/** The newest chrome-<item>-v<version> tag of an item among `tags` ({ name, sha }), or null. */
export function newestChromeTag(tags, item) {
  return tags.map((t) => ({ ...t, ...chromeTagOf(t.name) })).filter((t) => t.item === item)
    .sort((a, b) => compareFour(b.version, a.version))[0] ?? null
}

/**
 * The items a promotion sends the extension to: [{ item, version, since }]. A beta promotion goes to the beta item; a
 * stable one to the stable item and the beta item (so beta people are never below stable). An item gets it only when
 * it exists (`betaItem`: CHROME_BETA_ID is set), the extension changed since its last tag (`changedSince(sha)`) and
 * the new store version is higher than that tag's.
 */
export function chromeItems({ to, taskdeskVersion, tags, changedSince, betaItem = true }) {
  const version = chromeStoreVersion(taskdeskVersion)
  const items = to === 'stable' ? ['stable', 'beta'] : ['beta']
  return items.filter((item) => item === 'stable' || betaItem).flatMap((item) => {
    const last = newestChromeTag(tags, item)
    if (last && (compareFour(version, last.version) <= 0 || !changedSince(last.sha))) return []
    return [{ item, version, since: last?.name ?? null }]
  })
}

/**
 * What the Chrome Web Store job does for one item (scripts/chrome-store.mjs), from its state (fetchStatus):
 * nothing when the version is live or in review already (a re-run), publish a version the store approved and staged,
 * else upload and submit it (it goes live once approved; a running older review is cancelled first).
 * `status`: { published: version|null, submitted: { version, state }|null }.
 */
export function chromeStoreSteps({ item, version, status }) {
  const sub = status.submitted
  const subActive = sub && ['PENDING_REVIEW', 'STAGED'].includes(sub.state)
  const name = item === 'beta' ? 'Taskdesk Beta' : 'Taskdesk'
  if (status.published === version) return { steps: [], note: `${name}: ${version} is live already.` }
  if (sub?.version === version && sub.state === 'REJECTED') throw new Error(`The Chrome Web Store rejected ${version} of ${name}: see its Status in the developer dashboard, fix it and make a new release.`)
  if (sub?.version === version && sub.state === 'STAGED') return { steps: ['publish:DEFAULT_PUBLISH'], note: `${name}: ${version} was approved: it goes live now.` }
  if (sub?.version === version && sub.state === 'PENDING_REVIEW') return { steps: [], note: `${name}: ${version} is in review already.` }
  return { steps: [...(subActive ? ['cancel'] : []), 'upload', 'publish:DEFAULT_PUBLISH'], note: `${name}: ${version} goes to review and goes live once approved.` }
}
