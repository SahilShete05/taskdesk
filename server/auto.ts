// Place "auto": Taskdesk picks where a new task runs. Every place has the same account, connectors and logins,
// so the only questions are: does the task need the person's Mac (screen, browser to sign in or look at, local-only
// files, uncommitted work, Xcode / iPhone / macOS apps), and how much memory does the Mac have left.
import { execFileSync } from 'node:child_process';
import { listTasks } from './store.ts';
import { userName } from './settings.ts';
import { MAC, isRemote, listPlaces, placeStatus, type Place } from './places.ts';
import { askSmall } from './runner.ts';
import { clip } from '../web/imagerefs.ts';
import { hubName, isServer } from './mode.ts';
import { isMultiplayer } from './people.ts';

export const AUTO = 'auto';

function gitState(cwd: string): { origin: boolean; changed: number } {
  const git = (...args: string[]) => {
    try {
      return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      return null;
    }
  };
  return { origin: !!git('remote', 'get-url', 'origin'), changed: (git('status', '--porcelain') ?? '').split('\n').filter(Boolean).length };
}

// Server mode: "mac" is this server itself (no screen, no person's browser), so it is the default place.
const SERVER_RULES = (n: string) => `You decide where a coding agent runs a new chat. The places:
- "mac": this server (${hubName()}), where Taskdesk runs around the clock. No screen and no browser of ${n}'s; headless browsers only. Pick it by default.
- a remote place: another machine with the same Claude account and connectors. Pick it only when this server is low on memory (under a fifth of its memory free, at least 1 GB) or the chat needs that machine.
Reply with JSON only: {"place": "<id>", "reason": "<max 12 words, plain English, no he/she: use the name>"}`;

const RULES = (n: string) => isServer() ? SERVER_RULES(n) : `You decide where a coding agent runs a new chat. The places:
- "mac": ${n}'s Mac. Pick it only when the chat needs the Mac itself: ${n} must sign in, look at or click something in a browser or app while the agent works ("so I can sign in", "show me", "together with me"); a page on localhost of the Mac; files that exist only on the Mac (Downloads, Desktop, iCloud); uncommitted work in the folder that the chat builds on; Xcode, the phone, the Simulator, macOS apps, the Keychain, the Mac's settings; or the chat is about this Mac itself.
- a remote place: a Linux machine with exactly the same Claude account, connectors, skills and GitHub login. All connectors work there the same, also chrome-devtools: it reads and drives ${n}'s Chrome on the Mac from there. Pick it for work the agent can do alone: write and test code, git, PRs, research, reading and writing through connectors, reading web pages, server and cloud work. It saves the Mac's memory and keeps running when the Mac sleeps.
When the Mac has less than about 6 GB free or more than 3 chats working, prefer the remote place unless the chat clearly needs the Mac. Else pick "mac" only for the reasons above.
Reply with JSON only: {"place": "<id>", "reason": "<max 12 words, plain English, no he/she: use the name>"}`;

/** Where a new task runs, and why (one short line for the chat). */
export async function choosePlace(prompt: string, cwd: string): Promise<{ place: Place; reason: string }> {
  // A shared Taskdesk runs every task on this server, as its owner (runner.ts).
  if (isMultiplayer()) return { place: MAC, reason: 'other places are not available on a shared Taskdesk yet' };
  const remotes = listPlaces().filter(isRemote);
  const statuses = await Promise.all(remotes.map(async (p) => ({ p, s: await placeStatus(p) })));
  const ok = statuses.filter((x) => x.s.ok);
  if (!ok.length) return { place: MAC, reason: remotes.length ? 'no other place is reachable' : 'there is no other place' };
  const mac = await placeStatus(MAC);
  const macTasks = listTasks().filter((t) => t.status === 'working' && !t.place).length;
  const g = gitState(cwd);
  const gb = (mb?: number) => ((mb ?? 0) / 1024).toFixed(1);
  const hub = isServer() ? 'this server' : 'the Mac';
  const facts = [
    `Folder: ${cwd} (${g.origin ? 'git repository with an origin' : `NOT a git repository with an origin: only ${hub} has these files`}${g.changed ? `, ${g.changed} uncommitted changes on ${hub}` : ''})`,
    `mac: ${gb(mac.memAvailableMb)} of ${gb(mac.memTotalMb)} GB free, ${macTasks} chats working there`,
    ...ok.map(({ p, s }) => `${p.id} ("${p.name}"): ${gb(s.memAvailableMb)} of ${gb(s.memTotalMb)} GB free, load ${s.load ?? '?'}, ${listTasks().filter((t) => t.status === 'working' && t.place === p.id).length} chats working there`),
  ].join('\n');
  if (!g.origin) return { place: MAC, reason: 'the folder is not a git repository with an origin' };
  try {
    const out = await askSmall(RULES(userName()), `${facts}\n\nThe request as ${userName()} wrote it:\n${clip(prompt, 4000)}`);
    const j = JSON.parse(/\{[\s\S]*\}/.exec(out)?.[0] ?? '{}') as { place?: string; reason?: string };
    const reason = String(j.reason ?? '').trim().replace(/\.$/, '').slice(0, 120) || 'best fit';
    if (j.place === 'mac') return { place: MAC, reason };
    const hit = ok.find((x) => x.p.id === j.place);
    if (hit) return { place: hit.p, reason };
  } catch {
    // no answer: the rule below
  }
  // Without an answer: this machine when it has room, else the remote place with the most free memory.
  const best = ok.sort((a, b) => (b.s.memAvailableMb ?? 0) - (a.s.memAvailableMb ?? 0))[0];
  return (mac.memAvailableMb ?? 0) < 6144 ? { place: best.p, reason: `${hub} is low on memory` } : { place: MAC, reason: `${hub} has room` };
}
