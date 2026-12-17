// Places: where a task's agent runs. "This Mac" (the default), or another machine reached over SSH (for example an
// always-on Linux box with its own Claude login, so long work does not use up the Mac's account).
// Stored in ~/.taskdesk/places.json: [{ id, name, ssh, home?, claude? }]. No keys here: SSH uses ~/.ssh/config.
// Multiplayer: each person has their own list (<DATA_DIR>/people/<id>/places.json, the person in scope, see
// settings.ts asPerson). The runner does not run tasks on other places in multiplayer yet (SSH would go out as the
// service with its keys), so those lists only matter once it does.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import type { SpawnOptions, SpawnedProcess } from '@anthropic-ai/claude-agent-sdk';
import { DATA_DIR } from './store.ts';
import { setAside } from './setaside.ts';
import { slug as folderSlug } from './folderpick.ts';
import { placeGhToken } from './accounts.ts';
import { hubName, isServer } from './mode.ts';
import { currentPerson, personDir } from './settings.ts';
import { serverLabel } from './servername.ts';
import { writeUnique } from './routes/media.ts';

export type Place = {
  id: string;
  name: string;
  /** Host alias from ~/.ssh/config (or user@host). Missing for "This Mac". */
  ssh?: string;
  /** Home folder on the place; default /home/<user> from the place itself. Folders under the Mac's home map to it. */
  home?: string;
  /** Claude Code on the place; default ~/.local/bin/claude. */
  claude?: string;
  /** The person's own Mac, reached through the Mac channel (macplace.ts), not over SSH. */
  mac?: boolean;
};

export type PlaceStatus = {
  ok: boolean;
  error?: string;
  claude?: string;
  account?: string | null;
  memTotalMb?: number;
  memAvailableMb?: number;
  cpus?: number;
  load?: number;
  /** Busy percent of all cores (remote places: over one second when checked). */
  cpuPct?: number;
  /** Free and total bytes of the home volume. */
  diskFree?: number;
  diskTotal?: number;
  git?: boolean;
  checkedAt: number;
};

/** The machine the service runs on (id 'mac' also in server mode, so stored tasks keep working). Its name is read each
 *  time: "This computer", or on a server "<name>'s server" (servername.ts; GET /api/places gives it in the person's language). */
export const MAC: Place = {
  id: 'mac',
  get name() {
    return serverLabel();
  },
};

/** The machine Taskdesk runs on as the owner inside a sentence: "this computer's" outside server mode, "<host>'s" on a server. */
const hubOwns = () => (isServer() ? `${hubName()}'s` : "this computer's");

/** The places file of the person in scope (multiplayer), else the one of this Taskdesk. */
function placesFile() {
  const person = currentPerson();
  return person ? path.join(personDir(person), 'places.json') : path.join(DATA_DIR, 'places.json');
}

function readFile(file = placesFile()): Place[] {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
    if (!Array.isArray(v)) throw new Error('not a list');
    return v.filter((p): p is Place => !!p && typeof p.id === 'string' && typeof p.ssh === 'string' && p.id !== 'mac');
  } catch (e) {
    // Only a missing file is empty; a file that does not read is kept aside, not saved over.
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') setAside(file, e);
    return [];
  }
}

function writeFile(file: string, places: Place[]) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(places, null, 2));
  fs.renameSync(tmp, file);
}

/** The person's Mac as a place (macplace.ts registers it; server mode only). Without a paired Mac: none. */
export type MacPlaces = { id: string; place: (person: string | null) => Place | null; status: (p: Place, person: string | null) => PlaceStatus; fetch: (person: string | null, files: string[], taskId: string) => Promise<string[]> };
let macPlaces: MacPlaces | null = null;
export function setMacPlaces(m: MacPlaces) {
  macPlaces = m;
}
const myMac = (person: string | null) => macPlaces?.place(person) ?? null;

/** `person`: whose Mac counts (default the person in scope). */
export const listPlaces = (person: string | null = currentPerson()): Place[] => {
  const mac = myMac(person);
  return [MAC, ...(mac ? [mac] : []), ...readFile()];
};

/** The place of this id; unknown or missing = This Mac. */
export function getPlace(id?: string | null, person: string | null = currentPerson()): Place {
  if (id && macPlaces && id === macPlaces.id) return myMac(person) ?? MAC;
  return (id && readFile().find((p) => p.id === id)) || MAC;
}

/** The person's own Mac (through the Mac channel)? */
export const isMacPlace = (p: Place) => !!p.mac;
export const isRemote = (p: Place) => !!p.ssh;

/** A new place's id from its name: the folder slug (lowercase letters, digits and dashes; "Büro" → "buro"), cut to 30.
 *  A name with none of those (Cyrillic, Greek, Japanese, …) gets "place-" and a short hash of the name: two such
 *  places get two ids, the same name the same one (so it still counts as taken). */
const slug = (s: string) => folderSlug(s).slice(0, 30).replace(/-+$/, '') || `place-${createHash('sha1').update(s).digest('hex').slice(0, 8)}`;

export function savePlace(input: { id?: string; name: string; ssh: string; home?: string; claude?: string }): Place {
  const name = input.name.trim().slice(0, 40);
  const ssh = input.ssh.trim();
  if (!name || !ssh || /\s/.test(ssh) || ssh.startsWith('-')) throw new Error('A place needs a name and an SSH host (an alias from ~/.ssh/config or user@host).');
  const file = placesFile();
  const list = readFile(file);
  const id = input.id && input.id !== 'mac' && input.id !== 'my-mac' ? input.id : slug(name);
  if (!input.id && (id === 'mac' || id === 'my-mac' || list.some((x) => x.id === id))) throw new Error(`A place with the name "${name}" is already there. Pick another name.`);
  const home = input.home?.trim() || '';
  if (list.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) throw new Error(`A place with the name "${name}" is already there. Pick another name.`);
  const sameHost = list.find((x) => x.id !== id && x.ssh?.toLowerCase() === ssh.toLowerCase() && (x.home ?? '') === home);
  if (sameHost) throw new Error(`${ssh} is already added as "${sameHost.name}".`);
  const p: Place = { id, name, ssh, ...(home ? { home } : {}), ...(input.claude?.trim() ? { claude: input.claude.trim() } : {}) };
  const next = [...list.filter((x) => x.id !== id), p];
  writeFile(file, next);
  statusCache.delete(id);
  homes.delete(id);
  return p;
}

export function removePlace(id: string) {
  const file = placesFile();
  const list = readFile(file);
  const next = list.filter((p) => p.id !== id);
  if (next.length !== list.length) writeFile(file, next);
  statusCache.delete(id);
  homes.delete(id);
}

/** Single quotes for a POSIX shell. */
export const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

const SSH_OPTS = ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4'];

/** Runs a shell command on the place. `input` goes to its stdin (secrets: never in the command line). */
export function sshRun(p: Place, script: string, timeoutMs = 20_000, input?: string): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = spawn('ssh', [...SSH_OPTS, p.ssh!, script], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (d: string) => (out.length < 4 << 20 ? (out += d) : undefined));
    child.stderr.setEncoding('utf8').on('data', (d: string) => (err.length < 1 << 20 ? (err += d) : undefined));
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: 255, out, err: err || e.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 255, out, err });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}

const homes = new Map<string, string>();
export async function remoteHome(p: Place): Promise<string> {
  if (p.home) return p.home;
  const known = homes.get(p.id);
  if (known) return known;
  const r = await sshRun(p, 'printf %s "$HOME"');
  if (r.code !== 0 || !r.out.startsWith('/')) throw new Error(`${p.name} is not reachable over SSH (${p.ssh}): ${r.err.trim().slice(0, 200) || `exit ${r.code}`}`);
  homes.set(p.id, r.out);
  return r.out;
}

/** The folder on the place for a folder on this Mac: the same path below the home folder. */
export async function remoteCwd(p: Place, localCwd: string): Promise<string> {
  const home = await remoteHome(p);
  const rel = path.relative(os.homedir(), localCwd);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return localCwd;
  return rel ? path.posix.join(home, rel.split(path.sep).join('/')) : home;
}

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve) => execFile('git', ['-C', cwd, ...args], { timeout: 5000 }, (e, out) => resolve(e ? '' : String(out).trim())));
}

/** A GitHub SSH URL as HTTPS, so the place can clone and push with the Mac's GitHub login (GH_TOKEN). */
export const httpsOrigin = (u: string) =>
  u
    .replace(/^(https?:\/\/)[^@/]+@/, '$1')
    .replace(/^git@github\.com:/, 'https://github.com/')
    .replace(/^ssh:\/\/git@github\.com\//, 'https://github.com/');

/** Git on the place uses GH_TOKEN (the Mac's GitHub login, given per session) for github.com. */
const GIT_GH = `git -c credential.https://github.com.helper= -c 'credential.https://github.com.helper=!gh auth git-credential'`;
/** The same for every git a session starts, only in that session (the place's own git config stays as it is). */
const GIT_GH_ENV = `GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=credential.https://github.com.helper GIT_CONFIG_VALUE_0= GIT_CONFIG_KEY_1=credential.https://github.com.helper 'GIT_CONFIG_VALUE_1=!gh auth git-credential'`;

/**
 * Makes sure the task's folder exists on the place. A git repository that is not there yet is cloned from its
 * origin (on the branch this Mac has, when origin has it), with this Mac's GitHub login. Returns the folder on the place.
 */
export async function prepareFolder(p: Place, localCwd: string, log: (text: string) => void): Promise<string> {
  const dir = await remoteCwd(p, localCwd);
  const has = await sshRun(p, `test -d ${sq(dir)} && echo yes || echo no`);
  if (has.out.trim() === 'yes') return dir;
  // Never send a user or token from the Mac's URL (logs, the card, `ps` there). The token goes through stdin.
  const origin = httpsOrigin(await git(localCwd, ['remote', 'get-url', 'origin']));
  if (!origin) {
    const r = await sshRun(p, `mkdir -p ${sq(dir)}`);
    if (r.code !== 0) throw new Error(`Could not create ${dir} on ${p.name}: ${r.err.trim()}`);
    log(`Created the empty folder ${dir} on ${p.name} (${localCwd} is not a git repository with an origin, so nothing was copied).`);
    return dir;
  }
  const branch = await git(localCwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  log(`Cloning ${origin} into ${dir} on ${p.name}…`);
  const r = await sshRun(
    p,
    `IFS= read -r GH_TOKEN; [ -n "$GH_TOKEN" ] && export GH_TOKEN || unset GH_TOKEN; ` +
      `mkdir -p ${sq(path.posix.dirname(dir))} && GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=/bin/false GIT_SSH_COMMAND='ssh -o BatchMode=yes' ${GIT_GH} clone -q -- ${sq(origin)} ${sq(dir)}` +
      (branch && branch !== 'HEAD' ? ` && (git -C ${sq(dir)} checkout -q ${sq(branch)} 2>/dev/null || true)` : ''),
    300_000,
    `${placeGhToken() ?? ''}\n`,
  );
  if (r.code !== 0) {
    throw new Error(`Could not clone ${origin} on ${p.name}: ${r.err.trim().slice(0, 300)}\nCheck that ${hubOwns()} GitHub login (\`gh auth status\`) can read it, or move this chat back to ${serverLabel()}.`);
  }
  return dir;
}

// Environment of a Claude Code process on the place: only what the SDK and Taskdesk set, never the Mac's own
// environment (paths, keys). The Claude and GitHub logins of this Mac come through stdin (see remoteSpawner).
const FORWARD = /^(CLAUDE_CODE_ENTRYPOINT|CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING|CLAUDE_AGENT_SDK_VERSION|CLAUDE_AUTOCOMPACT_PCT_OVERRIDE|CLAUDE_CODE_AUTO_COMPACT_WINDOW|CLAUDE_CODE_ENABLE_TODO_TOOLS|CLAUDE_CODE_SDK_READS_SESSION_STATE|CLAUDE_CODE_MAX_OUTPUT_TOKENS|MAX_THINKING_TOKENS|TASKDESK_SESSION|TASKDESK_BOT_LEVEL|TZ)$/;

/** Claude Code on the place reads this config folder: a copy of this Mac's ~/.claude (syncMirror), so it works the same. */
export const MIRROR = '.taskdesk-mirror/claude';

/** `api`: the key of another provider (OpenRouter, …) for a Claude Code session on it (providers.ts portableSession). */
export type PlaceSecrets = { claude: string | null; gh: string | null; api?: string | null };

/**
 * Starts `cmd` (shell words, already quoted) in the background as the leader of a new session, reading the SSH session's
 * stdin, and keeps its pid in `c`: the watcher ends its whole process group with `kill -- -$c`. Linux has `setsid`;
 * macOS has none, so a Mac place gets the same from perl (part of macOS), which calls setsid() and execs in the same
 * process. Either way `$c` is the agent itself, and the group its pid.
 */
const inNewSession = (cmd: string) =>
  `exec 3<&0; if command -v setsid >/dev/null 2>&1; then setsid ${cmd} <&3 & ` +
  `else perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV or die "$ARGV[0]: $!\\n"' ${cmd} <&3 & fi; c=$!; exec 3<&-; `;

/**
 * spawnClaudeCodeProcess for the SDK: runs Claude Code on the place over SSH; its stdin/stdout carry the session.
 * The first three lines on stdin are this Mac's Claude access token, GitHub token and another provider's key: the remote
 * shell reads them into the environment of Claude Code only, so they are never on disk, in a command line or in `ps` there.
 */
export function remoteSpawner(p: Place, cwd: string, secrets: PlaceSecrets, onStderr?: (d: string) => void) {
  return (o: SpawnOptions): SpawnedProcess => {
    const env = Object.entries(o.env)
      .filter(([k, v]) => v != null && FORWARD.test(k))
      .map(([k, v]) => `${k}=${sq(String(v))}`)
      .join(' ');
    const bin = p.claude ? sq(p.claude) : '"$HOME/.local/bin/claude"';
    // Without a tty the place does not end Claude Code (and the commands it started) when SSH closes, for example on Stop.
    // So it runs in its own process group, and a watcher ends that group once the SSH session (the shell's parent) is gone.
    const cmd = `env ${env} CLAUDE_CONFIG_DIR="$HOME/${MIRROR}" ${bin} ${o.args.map(sq).join(' ')}`;
    const script =
      `cd ${sq(cwd)} || exit 1; IFS= read -r CLAUDE_CODE_OAUTH_TOKEN; IFS= read -r GH_TOKEN; IFS= read -r ANTHROPIC_API_KEY; ` +
      `if [ -n "$CLAUDE_CODE_OAUTH_TOKEN" ]; then export CLAUDE_CODE_OAUTH_TOKEN; else unset CLAUDE_CODE_OAUTH_TOKEN; fi; ` +
      `if [ -n "$ANTHROPIC_API_KEY" ]; then export ANTHROPIC_API_KEY; else unset ANTHROPIC_API_KEY; fi; ` +
      `if [ -n "$GH_TOKEN" ]; then export GH_TOKEN ${GIT_GH_ENV}; else unset GH_TOKEN; fi; ` +
      inNewSession(cmd) +
      `( while kill -0 $PPID 2>/dev/null; do sleep 2; done; kill -TERM -- -$c 2>/dev/null; sleep 5; kill -KILL -- -$c 2>/dev/null ) </dev/null >/dev/null 2>&1 & ` +
      `wait $c`;
    const child = spawn('ssh', [...SSH_OPTS, p.ssh!, script], { stdio: ['pipe', 'pipe', 'pipe'], signal: o.signal });
    // Before the SDK writes anything: the same pipe, so these lines come first.
    child.stdin?.on('error', () => {}); // EPIPE when it exited first: never crash the service
    child.stdin.write(`${(secrets.claude ?? '').replace(/\n/g, '')}\n${(secrets.gh ?? '').replace(/\n/g, '')}\n${(secrets.api ?? '').replace(/\n/g, '')}\n`);
    child.stderr.on('data', (d: Buffer) => onStderr?.(d.toString()));
    return child as unknown as SpawnedProcess;
  };
}

/** Names of environment variables that may go to an agent on a place (its own API key, its fixed settings). */
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;

// Runs on the SSH place next to the agent (process group `c`): ends that group when either the SSH session (`ppid`)
// exits or the reverse-forwarded hub socket (`sock`) stops answering `GET /ping` (a silent network drop that sshd
// would otherwise notice only at TCP keepalive, ~2 h). Exits by itself as soon as the agent exits.
const REMOTE_WATCHER = [
  'const h=require("node:http");',
  'const [c,pp,s,iv,to,mx]=process.argv.slice(1).map((x,i)=>i===2?x:Number(x));',
  'const alive=(p)=>{try{process.kill(p,0);return true}catch(e){return e&&e.code!=="ESRCH"}};',
  'let dying=false,miss=0;',
  'const die=()=>{if(dying)return;dying=true;try{process.kill(-c,"SIGTERM")}catch{}setTimeout(()=>{try{process.kill(-c,"SIGKILL")}catch{}process.exit(0)},5000)};',
  'setInterval(()=>{if(!alive(c))process.exit(0);if(!alive(pp))die()},Math.min(2000,iv));',
  'const ping=()=>{if(dying)return;if(!alive(c))return process.exit(0);let done=false;',
  'const fail=()=>{if(done)return;done=true;if(++miss>=mx)die()};',
  'const ok=()=>{if(done)return;done=true;miss=0};',
  'const r=h.request({socketPath:s,path:"/ping",method:"GET",timeout:to},(res)=>{res.resume();res.statusCode===204?ok():fail()});',
  'r.on("timeout",()=>{r.destroy();fail()});r.on("error",fail);r.end()};',
  'setInterval(ping,iv);',
].join('');

/**
 * An ACP agent (Antigravity, Kiro, OpenCode, …) on the place over SSH: `bin args` in the task's folder there, its
 * stdin/stdout carry ACP. Its Taskdesk tools come back through SSH: the place's unix socket `sock` is forwarded to the
 * turn's own socket here (`local`, mcpforward.ts), which serves only this task's MCP endpoints and requires this turn's
 * token, never the service's port. Only the person's own user on the place can open `sock` (SSH makes it 0600). `env`:
 * the agent's key and settings, sent on stdin (never in a command line or in `ps` there). The agent runs in its own
 * process group, and a watcher ends that group both when SSH closes and when the hub stops answering `/ping` over the
 * forward (a silent network drop).
 */
export function remoteAgent(
  p: Place,
  o: {
    cwd: string;
    bin: string;
    args: string[];
    env?: Record<string, string>;
    sock: string;
    local: string;
    heartbeat?: { intervalMs?: number; timeoutMs?: number; maxMisses?: number };
  },
) {
  const env = Object.entries(o.env ?? {}).filter(([k]) => ENV_NAME.test(k));
  const reads = env.map(([k]) => `IFS= read -r ${k}; export ${k}; `).join('');
  const iv = Math.max(50, Math.floor(o.heartbeat?.intervalMs ?? 15_000));
  const to = Math.max(50, Math.floor(o.heartbeat?.timeoutMs ?? 10_000));
  const mx = Math.max(1, Math.floor(o.heartbeat?.maxMisses ?? 4));
  const script =
    `cd ${sq(o.cwd)} || exit 1; ${reads}PATH="$HOME/.local/bin:$HOME/.npm-global/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"; export PATH; ` +
    `command -v ${sq(o.bin)} >/dev/null 2>&1 || { echo ${sq(`${o.bin} is not installed on ${p.name}.`)} >&2; exit 127; }; ` +
    `command -v node >/dev/null 2>&1 || { echo ${sq(`Node.js is not installed on ${p.name}; the agent's Taskdesk tools need it there.`)} >&2; exit 127; }; ` +
    inNewSession(`${sq(o.bin)} ${o.args.map(sq).join(' ')}`) +
    `node -e ${sq(REMOTE_WATCHER)} "$c" "$PPID" ${sq(o.sock)} ${iv} ${to} ${mx} </dev/null >/dev/null 2>&1 & w=$!; ` +
    `wait $c; s=$?; kill "$w" 2>/dev/null; rm -f ${sq(o.sock)}; exit $s`;
  const fwd = ['-o', 'ExitOnForwardFailure=yes', '-R', `${o.sock}:${o.local}`];
  const child = spawn('ssh', [...SSH_OPTS, ...fwd, p.ssh!, script], { stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.on('error', () => {}); // EPIPE when it exited first: never crash the service
  for (const [, v] of env) child.stdin.write(`${v.replace(/\n/g, '')}\n`);
  return child;
}

/** The socket on the place for one task's forward (below its home, in the mirror folder Taskdesk keeps there). */
export async function agentSocket(p: Place, taskId: string): Promise<string> {
  const dir = path.posix.join(await remoteHome(p), '.taskdesk-mirror', 'sock');
  const file = path.posix.join(dir, `mcp-${taskId.replace(/[^A-Za-z0-9_-]/g, '')}.sock`);
  // A socket an earlier turn left (SSH ended hard) would stop the forward: gone first.
  const r = await sshRun(p, `mkdir -p ${sq(dir)} && chmod 700 ${sq(dir)} && rm -f ${sq(file)}`);
  if (r.code !== 0) throw new Error(`Could not prepare ${dir} on ${p.name}: ${r.err.trim().slice(0, 200)}`);
  return file;
}

const statusCache = new Map<string, PlaceStatus>();

/** What apps can still get on the machine the service runs on. Linux: MemAvailable from /proc/meminfo.
 * macOS keeps free memory low on purpose: free + inactive + speculative + purgeable pages is what apps can get. */
export function availableMb(meminfo?: string): number {
  if (process.platform === 'linux' || meminfo !== undefined) {
    try {
      const kb = Number(/MemAvailable:\s+(\d+)/.exec(meminfo ?? fs.readFileSync('/proc/meminfo', 'utf8'))?.[1]);
      if (kb) return Math.round(kb / 1024);
    } catch {
      // falls back below
    }
    return Math.round(os.freemem() / 2 ** 20);
  }
  try {
    const out = execFileSync('vm_stat', { encoding: 'utf8', timeout: 2000 });
    const size = Number(/page size of (\d+)/.exec(out)?.[1] ?? 16384);
    const pages = (k: string) => Number(new RegExp(`Pages ${k}:\\s+(\\d+)`).exec(out)?.[1] ?? 0);
    return Math.round(((pages('free') + pages('inactive') + pages('speculative') + pages('purgeable')) * size) / 2 ** 20);
  } catch {
    return Math.round(os.freemem() / 2 ** 20);
  }
}

/** CPU busy percent from two "cpu ..." lines of /proc/stat (idle + iowait count as idle). */
function cpuFromStat(lines: string[]): number | undefined {
  if (lines.length < 2) return undefined;
  const nums = (l: string) => l.trim().split(/\s+/).slice(1).map(Number);
  const [a, b] = [nums(lines[0]), nums(lines[1])];
  const all = b.reduce((x, y) => x + y, 0) - a.reduce((x, y) => x + y, 0);
  const idle = (b[3] ?? 0) + (b[4] ?? 0) - (a[3] ?? 0) - (a[4] ?? 0);
  return all > 0 ? Math.max(0, Math.min(100, Math.round(100 * (1 - idle / all)))) : undefined;
}

/** "free total" in KB from df -Pk. */
function disk(line?: string): { diskFree?: number; diskTotal?: number } {
  const [free, total] = (line ?? '').trim().split(/\s+/).map(Number);
  return free && total ? { diskFree: free * 1024, diskTotal: total * 1024 } : {};
}

/** Is the place reachable, which Claude login does it use, and how much memory is free. Cached for a minute. */
export async function placeStatus(p: Place, fresh = false): Promise<PlaceStatus> {
  if (p.mac && macPlaces) return macPlaces.status(p, currentPerson());
  if (!isRemote(p)) {
    return { ok: true, memTotalMb: Math.round(os.totalmem() / 2 ** 20), memAvailableMb: availableMb(), cpus: os.availableParallelism(), load: os.loadavg()[0], git: true, checkedAt: Date.now() };
  }
  const cached = statusCache.get(p.id);
  if (!fresh && cached && Date.now() - cached.checkedAt < 60_000) return cached;
  const bin = p.claude ? sq(p.claude) : '"$HOME/.local/bin/claude"';
  const r = await sshRun(
    p,
    `echo "V:$(${bin} --version 2>/dev/null | head -1)"; echo "A:$(${bin} auth status 2>/dev/null | tr -d '\\n')"; ` +
      `awk '/MemTotal|MemAvailable/{print "M:"$1$2}' /proc/meminfo; echo "C:$(nproc)"; echo "L:$(cut -d' ' -f1 /proc/loadavg)"; ` +
      `a=$(head -1 /proc/stat); sleep 1; b=$(head -1 /proc/stat); echo "S:$a"; echo "S:$b"; ` +
      `echo "D:$(df -Pk "$HOME" 2>/dev/null | awk 'NR==2{print $4" "$2}')"; ` +
      `command -v gh >/dev/null && gh auth status >/dev/null 2>&1 && echo G:1 || echo G:0`,
  );
  let st: PlaceStatus;
  if (r.code !== 0 && !r.out) st = { ok: false, error: r.err.trim().slice(0, 300) || `ssh exit ${r.code}`, checkedAt: Date.now() };
  else {
    const line = (k: string) => r.out.split('\n').filter((l) => l.startsWith(k)).map((l) => l.slice(k.length));
    const mem = (k: string) => Number(line('M:').find((l) => l.startsWith(k))?.replace(/\D/g, '') ?? 0) / 1024;
    let account: string | null = null;
    let loggedIn = false;
    try {
      const a = JSON.parse(line('A:')[0] || '{}') as { loggedIn?: boolean; email?: string };
      loggedIn = !!a.loggedIn;
      account = a.email ?? null;
    } catch {
      // older Claude Code: no JSON
    }
    const claude = line('V:')[0]?.trim() || undefined;
    st = {
      ok: !!claude && loggedIn,
      ...(!claude ? { error: `Claude Code is not installed on ${p.name}.` } : !loggedIn ? { error: `Claude Code on ${p.name} is not signed in: run \`claude\` there and /login.` } : {}),
      claude,
      account,
      memTotalMb: Math.round(mem('MemTotal')),
      memAvailableMb: Math.round(mem('MemAvailable')),
      cpus: Number(line('C:')[0]) || undefined,
      load: Number(line('L:')[0]) || 0,
      cpuPct: cpuFromStat(line('S:')),
      ...disk(line('D:')[0]),
      git: line('G:')[0] === '1',
      checkedAt: Date.now(),
    };
  }
  statusCache.set(p.id, st);
  return st;
}

/**
 * Files the agent named on the place (media of a card): copied to this Mac so the app can show them.
 * Returns the local paths (a file that cannot be copied keeps its path).
 */
export async function fetchFiles(p: Place, files: string[], taskId: string, person: string | null = currentPerson()): Promise<string[]> {
  if (p.mac && macPlaces && files.length) return macPlaces.fetch(person, files, taskId);
  if (!isRemote(p) || !files.length) return files;
  const dir = path.join(DATA_DIR, 'uploads', 'places', taskId);
  fs.mkdirSync(dir, { recursive: true });
  return Promise.all(
    files.map(
      (f) =>
        new Promise<string>((resolve) => {
          if (fs.existsSync(f)) return resolve(f);
          // The name is taken before the copy starts: files of one name are copied at the same time.
          let to: string;
          try {
            to = writeUnique(dir, `${Date.now().toString(36)}-${path.basename(f)}`, Buffer.alloc(0));
          } catch {
            return resolve(f); // A name too long or a full disk: this file keeps its path, the others still come.
          }
          execFile('scp', ['-q', '-o', 'BatchMode=yes', `${p.ssh}:${f}`, to], { timeout: 120_000 }, (e) => {
            if (e) fs.rmSync(to, { force: true });
            resolve(e ? f : to);
          });
        }),
    ),
  );
}

// ---- The same setup as this Mac ----
// Claude Code on the place reads ~/.taskdesk-mirror/claude (CLAUDE_CONFIG_DIR): a copy of this Mac's instructions,
// settings, hooks, skills, agents, commands, output styles and plugins, with this Mac's paths changed to the place's.
// The place's own ~/.claude stays as it is. Memory of a folder is synced both ways around each turn.

const CLAUDE_DIR = path.join(os.homedir(), '.claude');
const MIRROR_FILES = ['CLAUDE.md', 'settings.json', 'settings.local.json'];
const MIRROR_DIRS = ['skills', 'agents', 'commands', 'hooks', 'output-styles', 'plugins'];
const TEXT = /\.(md|json|sh|py|mjs|cjs|js|ts|txt|ya?ml|toml)$/i;
const SYNC_EVERY = 2 * 60_000;

/** Claude Code's folder name for a working folder (projects/<slug>). */
export const projectSlug = (dir: string) => dir.replace(/[^a-zA-Z0-9]/g, '-');

function run(cmd: string, args: string[], timeoutMs = 300_000): Promise<{ code: number; err: string }> {
  return new Promise((resolve) =>
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 8 << 20 }, (e, _out, err) =>
      resolve({ code: e ? (typeof (e as { code?: unknown }).code === 'number' ? (e as { code: number }).code : 1) : 0, err: String(err || (e ? e.message : '')) }),
    ),
  );
}

/** This Mac's paths in a text file, as they are on the place. */
function rewrite(text: string, home: string): string {
  const mine = os.homedir().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const end = `(?=[/"'\\s\`):;,]|$)`; // a whole path part: not /Users/ann inside /Users/anna
  return text
    .replace(new RegExp(`${mine}/\\.claude${end}`, 'gm'), `${home}/${MIRROR}`)
    .replace(/(~|\$HOME|\$\{HOME\})\/\.claude(?=[/"'\s`)]|$)/gm, `$1/${MIRROR}`)
    .replace(new RegExp(`${mine}${end}`, 'gm'), home);
}

/** settings.json for the place: hooks that only make sense on a Mac go, node is the place's own. */
function placeSettings(text: string, home: string): string {
  let j: { hooks?: Record<string, { hooks?: { command?: string }[] }[]> };
  try {
    j = JSON.parse(text) as typeof j;
  } catch {
    return rewrite(text, home);
  }
  for (const [ev, groups] of Object.entries(j.hooks ?? {})) {
    const kept = groups
      .map((g) => ({
        ...g,
        hooks: (g.hooks ?? [])
          .filter((h) => !/lid-awake|caffeinate|osascript|pmset/.test(h.command ?? ''))
          .map((h) => (h.command ? { ...h, command: h.command.replace(/'?\/[^\s']*\/bin\/node'?(?=\s|$)/g, 'node') } : h)),
      }))
      .filter((g) => g.hooks.length);
    if (kept.length) j.hooks![ev] = kept;
    else delete j.hooks![ev];
  }
  return rewrite(JSON.stringify(j, null, 2), home);
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out);
    else if (e.isFile()) out.push(f);
  }
  return out;
}

const syncs = new Map<string, { at: number; running: Promise<void> | null }>();

/**
 * Brings this Mac's Claude setup to the place (at most every 2 minutes; `force` always). Also keeps taskdesk there
 * current and makes git use the GitHub login a session gets. A failure is logged and the turn still runs.
 */
export function syncMirror(p: Place, log: (text: string) => void, force = false): Promise<void> {
  const s = syncs.get(p.id) ?? { at: 0, running: null };
  syncs.set(p.id, s);
  if (s.running) return s.running;
  if (!force && Date.now() - s.at < SYNC_EVERY) return Promise.resolve();
  s.running = (async () => {
    try {
      const home = await remoteHome(p);
      const stage = path.join(DATA_DIR, 'mirror', p.id, 'claude');
      fs.mkdirSync(stage, { recursive: true });
      const filters = [...MIRROR_FILES.map((f) => `--include=/${f}`), ...MIRROR_DIRS.flatMap((d) => [`--include=/${d}/`, `--include=/${d}/**`]), '--exclude=*'];
      // 1. A copy here (links followed), with the paths changed. A changed file keeps the time of its original,
      //    so the next copy here and the copy to the place only move files that really changed.
      const a = await run('rsync', ['-aL', '--delete', '--exclude=node_modules', '--exclude=.trash', '--exclude=.git', '--exclude=.env*', ...filters, `${CLAUDE_DIR}/`, `${stage}/`]);
      if (a.code !== 0 && a.code !== 23 && a.code !== 24) throw new Error(`copy of ~/.claude failed: ${a.err.trim().slice(0, 200)}`);
      for (const f of walk(stage)) {
        if (!TEXT.test(f)) continue;
        const st = fs.statSync(f);
        if (st.size > 2 << 20) continue;
        const text = fs.readFileSync(f, 'utf8');
        const rel = path.relative(stage, f);
        const next = rel === 'settings.json' || rel === 'settings.local.json' ? placeSettings(text, home) : rewrite(text, home);
        if (next === text) continue;
        fs.writeFileSync(f, next);
        fs.utimesSync(f, st.atime, st.mtime);
      }
      // 2. To the place. Only these items: its sessions, memory and login state in the same folder stay.
      const mk = await sshRun(p, `mkdir -p "$HOME/${MIRROR}"`);
      if (mk.code !== 0) throw new Error(mk.err.trim().slice(0, 200));
      const b = await run('rsync', ['-a', '--delete', '-e', `ssh ${SSH_OPTS.filter((o) => o !== '-T').join(' ')}`, '--exclude=node_modules', ...filters, `${stage}/`, `${p.ssh}:${MIRROR}/`]);
      if (b.code !== 0 && b.code !== 23 && b.code !== 24) throw new Error(`copy to ${p.name} failed: ${b.err.trim().slice(0, 200)}`);
      // 3. On the place: taskdesk current (the hooks are there), git with the session's GitHub login, skill packages.
      const name = (await git(os.homedir(), ['config', '--global', 'user.name'])) || '';
      const email = (await git(os.homedir(), ['config', '--global', 'user.email'])) || '';
      const c = await sshRun(
        p,
        `IFS= read -r GH_TOKEN; [ -n "$GH_TOKEN" ] && export GH_TOKEN || unset GH_TOKEN; ` +
          (name ? `git config --global user.name >/dev/null || git config --global user.name ${sq(name)}; ` : '') +
          (email ? `git config --global user.email >/dev/null || git config --global user.email ${sq(email)}; ` : '') +
          `for d in "$HOME/${MIRROR}"/skills/*/; do [ -f "$d/package.json" ] && [ ! -d "$d/node_modules" ] && (cd "$d" && env -u GH_TOKEN npm install --ignore-scripts --silent --no-audit --no-fund >/dev/null 2>&1); done; true`,
        600_000,
        `${placeGhToken() ?? ''}\n`,
      );
      if (c.code !== 0) log(`Setup on ${p.name}: ${c.err.trim().slice(0, 200)}`);
      s.at = Date.now();
    } catch (e) {
      log(`Could not bring ${hubOwns()} Claude setup to ${p.name}: ${(e as Error).message}. The session runs with the last copy.`);
    } finally {
      s.running = null;
    }
  })();
  return s.running;
}

/**
 * The memory of a folder (projects/<slug>/memory), synced between this Mac and the place: "up" before a turn,
 * "down" after it. The newer copy of a file wins; nothing is deleted.
 */
export async function syncMemory(p: Place, localCwd: string, remoteDir: string, way: 'up' | 'down'): Promise<void> {
  const local = path.join(CLAUDE_DIR, 'projects', projectSlug(localCwd), 'memory');
  const remote = `${MIRROR}/projects/${projectSlug(remoteDir)}/memory`;
  const e = ['-e', `ssh ${SSH_OPTS.filter((o) => o !== '-T').join(' ')}`];
  if (way === 'up') {
    if (!fs.existsSync(local)) return;
    await sshRun(p, `mkdir -p "$HOME/"${sq(remote)}`);
    await run('rsync', ['-au', ...e, `${local}/`, `${p.ssh}:${remote}/`], 60_000);
  } else {
    const has = await sshRun(p, `test -d "$HOME/"${sq(remote)} && echo yes`);
    if (has.out.trim() !== 'yes') return;
    fs.mkdirSync(local, { recursive: true });
    await run('rsync', ['-au', ...e, `${p.ssh}:${remote}/`, `${local}/`], 60_000);
  }
}
