// Server mode: the person's own Mac as a place. A task its owner puts there ("Runs on" when they start it, ⌘K → Run
// this task on…, or the card an agent shows with use_place) runs its whole Claude Code session on the Mac, through the
// Mac channel (macchannel.ts ↔ macagent.ts): no SSH and no Remote Login, the Mac connects out to the server.
//
// On the Mac the session is the person's own Claude Code: their ~/.claude (instructions, settings, skills, hooks,
// memory, MCP servers such as the Cua Driver), their Chrome with Claude in Chrome, their files, Keychain and logins.
// From the server it gets the task's Claude account (a token in the spawn message, never on disk there), the
// Taskdesk tools, and its folder: the same path below the home folder as on the server.
//
// Only the task's owner can put it there: an agent's use_place shows them a card first (routes/tasks.ts).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SpawnOptions, SpawnedProcess } from '@anthropic-ai/claude-agent-sdk';
import { DATA_DIR } from './store.ts';
import { getPerson, isMultiplayer } from './people.ts';
import { personHome } from './authz.ts';
import { uploadMayGo, writeUnique } from './routes/media.ts';
import { runAs } from './runas.ts';
import { type Place, type PlaceStatus, httpsOrigin, setMacPlaces, sq } from './places.ts';
import { execOnMac, macCanSpawn, macStatus, sameComputer, spawnOnMac } from './macchannel.ts';
import { uploadCopyName, uploadPaths } from './uploadpaths.ts';
import { taskVoiceFiles } from './voice.ts';
import { type Provider, engineOf } from './providers.ts';
import { notReadyOn } from './agentready.ts';

/** The id of "my Mac" in every person's list of places (each person sees only their own). */
export const MAC_PLACE = 'my-mac';

export function macPlace(person: string | null): Place | null {
  const st = macStatus(person);
  if (!st.paired) return null;
  // A computer that runs commands only (Windows) is no place for task sessions.
  if (st.online && !macCanSpawn(person)) return null;
  return { id: MAC_PLACE, name: st.label, mac: true };
}

/** Why `p`'s agent cannot run on the person's computer now (not installed or signed in there, as the computer said in
 *  its stats, agentready.ts), in one line; null when it can, or the computer is offline or did not say. */
export function macAgentProblem(p: Provider, person: string | null): string | null {
  const st = macStatus(person);
  if (!st.online) return null;
  return notReadyOn(engineOf(p), p.agent, p.name, st.paired ? st.label : 'your computer', st.info);
}

/** The place a device of the Taskdesk network is, when it is the person's own computer that runs tasks (the same machine
 *  under its network name), else null. Clients show such a computer once, as that place (docs/mesh.md "Devices").
 *  The same node first: a computer that pairs over the Taskdesk network is paired under its node id, the id the
 *  network lists it by; its paired name (the computer's own host name) and its network name may differ. */
export function placeOfDevice(person: string | null, deviceName: string, deviceId?: string): string | null {
  const place = macPlace(person);
  if (!place) return null;
  const st = macStatus(person);
  const primary = st.macs.find((m) => m.primary) ?? st.macs[0];
  if (!primary) return null;
  if (deviceId && primary.id === deviceId) return MAC_PLACE;
  return sameComputer({ name: primary.name, hostName: primary.hostName ?? st.host ?? undefined }, { name: deviceName }) ? MAC_PLACE : null;
}

export function macPlaceStatus(p: Place, person: string | null): PlaceStatus {
  const st = macStatus(person);
  const now = Date.now();
  if (!st.online) return { ok: false, error: `${p.name} is offline. Open Taskdesk on it (it connects by itself while the computer is awake).`, checkedAt: now };
  const i = st.info;
  return { ok: true, memTotalMb: i?.memTotalMb, memAvailableMb: i?.memAvailableMb, cpus: i?.cpus, load: i?.load, cpuPct: i?.cpuPct, diskFree: i?.diskFree, diskTotal: i?.diskTotal, git: true, checkedAt: i?.statsAt ?? 0 };
}

/** The server folder's home: the owner's Linux user (multiplayer), else the service's. */
const serverHome = (person: string | null) => {
  const p = person ? getPerson(person) : undefined;
  return p && isMultiplayer() ? personHome(p) : os.homedir();
};

/** The folder on the Mac for a task folder on the server: the same path below the home folder (else the Mac's home). */
export function macCwd(person: string | null, serverCwd: string): string {
  const home = macStatus(person).info?.home;
  if (!home) throw new Error('The computer is not connected.');
  const rel = path.relative(serverHome(person), serverCwd);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return home;
  return path.posix.join(home, rel.split(path.sep).join('/'));
}

/** origin of the server folder, read as its owner (their home is not the service's to read). */
function serverOrigin(person: string | null, cwd: string): Promise<string> {
  const p = person ? getPerson(person) : undefined;
  return new Promise((resolve) => {
    if (p && isMultiplayer()) {
      let out = '';
      try {
        const child = runAs(p, 'git', ['remote', 'get-url', 'origin'], { cwd });
        child.stdout?.setEncoding('utf8').on('data', (d: string) => (out += d));
        child.stderr?.resume();
        child.once('error', () => resolve(''));
        child.once('close', (code) => resolve(code === 0 ? out.trim() : ''));
      } catch {
        resolve('');
      }
      return;
    }
    execFile('git', ['-C', cwd, 'remote', 'get-url', 'origin'], { timeout: 5000 }, (e, o) => resolve(e ? '' : String(o).trim()));
  });
}

/**
 * The clone on the Mac: with its own git login first. When that fails (a stale token in the Keychain is common) and the
 * GitHub CLI there is signed in, once more with the CLI's login for github.com only (the Mac's git config stays as it is).
 */
export function macCloneScript(origin: string, dir: string): string {
  const clone = `GIT_TERMINAL_PROMPT=0 git clone -q -- ${sq(origin)} ${sq(dir)}`;
  const viaGh = `GIT_TERMINAL_PROMPT=0 git -c credential.https://github.com.helper= -c 'credential.https://github.com.helper=!gh auth git-credential' clone -q -- ${sq(origin)} ${sq(dir)}`;
  const retry = origin.startsWith('https://github.com/') ? ` || { command -v gh >/dev/null 2>&1 && gh auth token >/dev/null 2>&1 && ${viaGh}; }` : '';
  return `mkdir -p ${sq(path.posix.dirname(dir))} && { ${clone}${retry}; }`;
}

/**
 * Makes sure the task's folder is on the Mac. Missing: a git folder is cloned from its origin there with the Mac's
 * own git login, anything else starts as an empty folder. Returns the folder on the Mac.
 */
export async function prepareMacFolder(person: string | null, taskId: string, serverCwd: string, log: (text: string) => void): Promise<string> {
  const dir = macCwd(person, serverCwd);
  const has = await execOnMac(person, { script: `test -d ${sq(dir)} && echo yes || echo no`, cwd: '~', taskId, label: `check ${dir}` });
  if (has.code === null) throw new Error(`Could not reach the Mac: ${has.err.trim() || 'no answer'}`);
  if (has.out.toString().trim() === 'yes') return dir;
  const origin = httpsOrigin(await serverOrigin(person, serverCwd));
  if (!origin) {
    const r = await execOnMac(person, { script: `mkdir -p ${sq(dir)}`, cwd: '~', taskId, label: `mkdir ${dir}` });
    if (r.code !== 0) throw new Error(`Could not create ${dir} on your computer: ${r.err.trim()}`);
    log(`Created the empty folder ${dir} on your computer (it was not there).`);
    return dir;
  }
  log(`Cloning ${origin} into ${dir} on your computer…`);
  const r = await execOnMac(person, { script: macCloneScript(origin, dir), cwd: '~', taskId, label: `git clone ${origin}`, timeoutMs: 300_000 });
  if (r.code !== 0) throw new Error(`Could not clone ${origin} on your computer: ${r.err.trim().slice(0, 300)}${/authentication|token|password/i.test(r.err) ? ' (sign in again to git on that computer: run `gh auth login` there, or remove the old github.com entry from its git credential store)' : ''}`);
  return dir;
}

/** Of the SDK's environment for the session, only what Claude Code needs (never the server's PATH, HOME or keys). */
const FORWARD = /^(ANTHROPIC_MODEL|CLAUDE_CODE_(?!OAUTH_TOKEN$)[A-Z_]+|CLAUDE_AGENT_SDK_VERSION|CLAUDE_AUTOCOMPACT_PCT_OVERRIDE|MAX_THINKING_TOKENS|TASKDESK_SESSION|TASKDESK_TASK|TASKDESK_BOT_LEVEL)$/;

/** spawnClaudeCodeProcess for the SDK: the session runs on the Mac, its stdin/stdout come over the channel. */
export function macSpawner(person: string | null, taskId: string, cwd: string, token: string | null, apiKey: string | null = null, onStderr?: (d: string) => void) {
  return (o: SpawnOptions): SpawnedProcess => {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(o.env)) if (v != null && FORWARD.test(k)) env[k] = String(v);
    if (token) env.CLAUDE_CODE_OAUTH_TOKEN = token;
    // Another provider's key (OpenRouter, …; providers.ts portableSession): like the Claude token, only for this session.
    if (apiKey) env.ANTHROPIC_API_KEY = apiKey;
    const p = spawnOnMac(person, { argv: ['claude', ...o.args], cwd, env, taskId, label: 'Claude Code session' });
    // The SDK reads stdout only: stderr must be read too (else it piles up here).
    p.stderr.on('data', (d: Buffer) => {
      const t = d.toString();
      // The SDK keeps no stderr of a process it did not spawn: the turn adds it to a bare exit (stderrtail.ts).
      onStderr?.(t);
      if (/error/i.test(t)) console.error(`[${taskId}@my-mac] ${t.trim().slice(0, 500)}`);
    });
    if (o.signal) {
      if (o.signal.aborted) p.kill('SIGTERM');
      else o.signal.addEventListener('abort', () => p.kill('SIGTERM'), { once: true });
    }
    return p as unknown as SpawnedProcess;
  };
}

/** Files the agent named for a card, copied from the Mac so the app can show them. A file that fails keeps its path. */
export async function fetchMacFiles(person: string | null, files: string[], taskId: string): Promise<string[]> {
  const dir = path.join(DATA_DIR, 'uploads', 'places', taskId);
  fs.mkdirSync(dir, { recursive: true });
  return Promise.all(
    files.map(async (f) => {
      if (!f.startsWith('/')) return f;
      const r = await execOnMac(person, { script: `cat -- ${sq(f)}`, cwd: '~', taskId, label: `copy ${f} for a card`, timeoutMs: 120_000, maxBytes: 300 << 20 });
      if (r.code !== 0) return f;
      return writeUnique(dir, `${Date.now().toString(36)}-${path.basename(f)}`, r.out);
    }),
  );
}

/**
 * Files dropped into a message for a task on the Mac: the session there cannot read the server's uploads folder, so
 * each one the message names is copied to the Mac's ~/tmp/taskdesk-uploads and the message points there. A file that
 * cannot be copied keeps its path (the agent then says it cannot read it).
 */
export async function sendUploadsToMac(person: string | null, taskId: string, message: string, writers: readonly (string | null | undefined)[] = [person]): Promise<string> {
  const root = path.join(DATA_DIR, 'uploads') + path.sep;
  const isFile = (p: string) => path.resolve(p).startsWith(root) && !!fs.statSync(p, { throwIfNoEntry: false })?.isFile() && uploadMayGo(p, writers);
  const files = [...uploadPaths(message, root, isFile), ...taskVoiceFiles(message, taskId)];
  const home = macStatus(person).info?.home;
  if (!files.length || !home) return message;
  let out = message;
  for (const from of files) {
    const name = uploadCopyName(path.resolve(from));
    const to = path.posix.join(home, 'tmp', 'taskdesk-uploads', name);
    if (await copyToMac(person, taskId, from, to)) out = out.split(from).join(to);
    else console.error(`[${taskId}@my-mac] could not copy an upload to the Mac`);
  }
  return out;
}

/** One file from the server to a path on the Mac (its folder made, only the person can read it). */
function copyToMac(person: string | null, taskId: string, from: string, to: string): Promise<boolean> {
  return new Promise((resolve) => {
    const p = spawnOnMac(person, { argv: [], script: `umask 077; mkdir -p ${sq(path.posix.dirname(to))} && cat > ${sq(to)}`, cwd: '~', taskId, label: `copy ${path.posix.basename(to)} to the Mac` });
    p.stdout.resume();
    p.stderr.resume();
    p.on('error', () => {});
    const timer = setTimeout(() => p.kill('SIGKILL'), 120_000);
    p.once('exit', (code: number | null) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
    fs.createReadStream(from).on('error', () => p.kill('SIGKILL')).pipe(p.stdin);
  });
}

setMacPlaces({ id: MAC_PLACE, place: macPlace, status: macPlaceStatus, fetch: fetchMacFiles });
