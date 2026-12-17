// Settings of the person who uses this Taskdesk: their name (the agents and the orchestrator use it) and
// whether they went through the welcome tour. Stored in ~/.taskdesk/settings.json.
//
// Multiplayer (people.json exists): every person has their own file, <DATA_DIR>/people/<id>/settings.json (migrate.ts
// copies the old one to the admin's). Which person's file getSettings() reads comes from the scope a request or a turn
// runs in (asPerson); outside any person's scope it is the server's own settings.json. The name is the person's name
// from people.json.
import { sidebarOf } from '../web/sidesort.ts';
import type { Sidebar } from '../web/api.ts';
import { AGENT_TODOS, agentTodosOf, doneWindowOf, todoStyleOf, type AgentTodos, type DoneWindow, type TodoStyle } from '../web/issues.ts';
export { AGENT_TODOS, agentTodosOf, type AgentTodos };
import { chatStepsOf, type ChatSteps } from '../web/turnfold.ts';
import { featuresOf, type FeatureSettings } from '../web/features.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DATA_DIR, broadcast } from './store.ts';
import { cleanName, getPerson, isMultiplayer, renamePerson } from './people.ts';
import { routeModeOf, type RouteMode } from './modelroute.ts';
import { fallbackOf, type FallbackSettings } from './fallback.ts';
import { botsOn } from './bots.ts';
import { careReportsOf, type CareReports } from './care.ts';
import { loadTour, tourDeveloper } from './onboarding.ts';
import { setAside } from './setaside.ts';

/** A folder (and everything below it) and the connectors (MCP servers) its sessions get. */
export type McpRule = { folder: string; servers: string[] };
/** rules: the longest matching folder wins. default: the connectors for folders without a rule; null = all. */
export type McpSettings = { rules: McpRule[]; default: string[] | null };

/** use: the provider and model new tasks start on (null = Claude, the model the person picks). */
/** keepAwake: the Mac does not sleep (lid closed too) while a task is in Working (server/awake.ts). Below it, on by default:
 *  awakeServer: also while the server runs sessions or commands on this Mac; awakeComputerUse: also while an agent uses
 *  this Mac's tools (Cua Driver, its Chrome), a lease that ends a minute after the last call (awakelease.ts). */
/** place: where new tasks run (places.ts); null = this Mac. */
/** onlyMine (multiplayer): the person sees only their own tasks; no Mine / Everyone switch. Each person's own. */
/** macAuto (server mode): their agents' Mac commands (file writes and shell syntax too) and moves to their Mac run
 *  without a card (macchannel.ts). */
/** defaultFolder: where a new task with the Automatic folder starts when its prompt names no project (folderpick.ts
 *  `defaultFolderOf`); a path in the person's home, `~/…` allowed. null = the projects root (~/Source). Each person's own. */
/** sameTask: follow-ups stay in the task they came from: a next step of kind "new" becomes one of kind "here", and
 *  propose_split shows no card (tools.ts, streams.ts). Each person's own. */
/** quietFyi: a scheduled run (a workflow or a Bot's wake-up) decides itself whether the person must see it: a report of
 *  low impact (routine work, an FYI) that ends with a last line "Quiet: …" stays in the chat and the task goes back to
 *  Workflows instead of Needs you (schedgate.ts isQuietEnd, quietNote). Off: only a run with nothing to say (one "Quiet:"
 *  line) stays quiet. Each person's own, on by default. */
/** workingChip ("Show working chats separately"): working chats get a list of their own (web: ⌘2 / G W; narrow web and Android: a
 *  second segment), not below Needs you in Active. Each person's own, off by default. */
/** fallback: the order of the person's subscriptions (Claude, ChatGPT, Google) for Automatic and when one runs out:
 *  their own order, or the one with the most room left (fallback.ts). Each person's own. */
/** routeMode: how much Automatic leans to Opus: economy, balanced (default) or quality (modelroute.ts). Each person's own. */
/** bringToFront: the Mac app comes to the front and opens the task when one newly lands in Needs you (a question, Done, an error)
 *  while another app is active.
 *  Each person's own, off by default (on only when the person turned it on); only the Mac app acts on it (web/App.tsx, electron/main.cjs 'window:front'). */
/** githubStar: the GitHub star prompt (web/StarPrompt.tsx) is over for this person: they closed it or starred. Each person's own. */
/** appsBoxClosed: the person closed the apps box (web/AppsBox.tsx) for good. Each person's own. */
/** todoStyle: the To-dos page (web/issues.ts, docs/todos.md): simple (the default: a plain checklist by due date) or
 *  advanced (Linear-like: board, status, priority, labels, Display). Each person's own, on every app. */
/** chatSteps: how much of the agent's work the chat shows (web/turnfold.ts): fold finished turns, show all steps or
 *  hide steps; null = by the Developer switch (off: hide, else fold). Each person's own, on every app. */
/** doneWindow: how long done to-dos stay on the To-dos board and list: 1d, 7d, 14d (default) or all (web/issues.ts, #1465).
 *  Each person's own; their agents may change it (POST /api/settings `{ doneWindow }`). */
/** voice: voice input in the apps: the mic and ⌃⌥R (voice messages), hold fn in the Mac app (dictation), the iPhone's mic.
 *  Off for a person who dictates with another tool (e.g. macOS dictation). Each person's own, on by default. */
/** clipboard: agents may put text into the person's clipboard (clipboard_set, clipboard.ts). Each person's own, on by
 *  default; only the person changes it (POST /api/settings/clipboard), never an agent. */
/** agentTodos: what agents may do with the person's own to-dos (issues assigned to them; prompts.ts, tools.ts,
 *  routes/issues.ts, docs/todos.md): `auto` add and edit them on their own (report_done's `open_todos`, POST /api/issues);
 *  `ask` (the default) only when the person tells them to or says yes on a card; `off` never (the server refuses an
 *  agent's write to them). Ticking a to-do the work finished counts as editing. Each person's own. */
/** bugOffers: Taskdesk offers to send a bug report to the Taskdesk team when it hits an error (bugreport.ts). Each person's
 *  own, on by default; the card's "Never ask" and ⌘K turn it off. Manual reports always work. */
/** careRepair: the first failure of a scheduled job starts a repair turn in its task at once (care.ts). Each person's
 *  own, on by default. careReports: failures whose cause is in Taskdesk go upstream as a GitHub issue (`issue`,
 *  default), or off (`off`) (care.ts, docs/care.md). Each person's own. */
export type GithubStar = 'dismissed' | 'starred' | null;
/** timeZone: the person's current time zone ("America/Los_Angeles"), as their app reports it on start (web/App.tsx):
 *  scheduled jobs without a zone of their own run on its wall clock (cronzone.ts, #1170). null: not known yet (the server's). */
/** useMac (server mode, placement.ts): when new turns go to the person's paired computer: never, when the server is
 *  busy, or whenever it has room. */
export type UseMac = 'off' | 'busy' | 'prefer';
export const useMacOf = (v: unknown): UseMac => (v === 'busy' || v === 'prefer' ? v : 'off');
/** macTasks (server mode, placement.ts): how many of the person's tasks may work on their paired computer at once
 *  before new turns stay on the server. 3 by default, 1 to 999, or null for no task-count limit (CPU and memory
 *  checks still apply). */
export const MAC_TASKS = { default: 3, min: 1, max: 999 };
export const macTasksOf = (v: unknown): number | null => (v === null ? null : typeof v === 'number' && Number.isInteger(v) && v >= MAC_TASKS.min && v <= MAC_TASKS.max ? v : MAC_TASKS.default);
/** captchaOnComputer (server mode, prompts.ts): when the server browser hits a captcha, anti-bot check, or anything
 *  else that fails there and the agent suspects it will work on the person's paired computer while it is online,
 *  agents retry it on the computer first before asking the person. Each person's own, on by default. */

/** memory: whose memory the agents use (memory.ts, docs/memory.md): Taskdesk's one store for every engine (default),
 *  each engine its own (native), or none (off). Each person's own. */
export type MemoryMode = 'taskdesk' | 'native' | 'off';
export const memoryModeOf = (v: unknown): MemoryMode => (v === 'native' || v === 'off' ? v : 'taskdesk');

/** namesInAppLanguage: new tasks are named in the app's language (`language`), not in the language the task is written
 *  in (firsttitle.ts, summarize in runner.ts). Each person's own, off by default. */
/** fullContext: the person's tasks keep Claude's whole 1M context window (compact only near it) instead of compacting
 *  at 400k (Settings › AI providers › Advanced). A task's own window (⇧K, Task.contextWindow) wins. */
/** language: the web and desktop UI language (web/i18n.ts). Each person's own; default English. */
export type Language = 'en' | 'de';
export const languageOf = (v: unknown): Language => (v === 'de' ? 'de' : 'en');

/** features: the side products the person turned on or off by hand (web/features.ts); a missing one is automatic.
 *  gitSeen: a task of the person ran in a git folder once, which turns Developer on by itself (`noteGitFolder`). */

/** A model the person starred in the model picker (provider id + model id), in their order. */
export type Favorite = { provider: string; model: string };
/** The person's own keys (Settings › Keybindings, web/keymap.ts): action id → key text, "" for no key. Keeps
 *  well-formed entries only: at most 400, ids like "task.archive", keys of at most 40 characters. */
export function keybindingsOf(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [saved, keys] of Object.entries(v as Record<string, unknown>).slice(0, 400)) {
    // Preview became Local browser (#3658): a key saved under the old id moves along. Goes after 2027-06-30.
    const id = saved.replace(/^task\.preview(?=$|-)/, 'task.local-browser');
    if (id !== saved && Object.hasOwn(v, id)) continue;
    if (/^[a-z][a-z0-9-]*\.[a-z0-9-]+$/.test(id) && id.length <= 60 && typeof keys === 'string' && keys.length <= 40) out[id] = keys;
  }
  return out;
}

/** Keeps well-formed favorites: at most 50, ids of at most 200 characters, no duplicates. */
export function favoritesOf(v: unknown): Favorite[] {
  const out: Favorite[] = [];
  for (const f of Array.isArray(v) ? v : []) {
    const o = f as { provider?: unknown; model?: unknown };
    if (!o || typeof o.provider !== 'string' || typeof o.model !== 'string') continue;
    const provider = o.provider.trim();
    const model = o.model.trim();
    if (!provider || provider.length > 200 || model.length > 200) continue;
    if (out.some((x) => x.provider === provider && x.model === model)) continue;
    out.push({ provider, model });
    if (out.length === 50) break;
  }
  return out;
}

export type Settings = { preferredAccount?: import('../web/inuse.ts').InUse | null; providerCaps?: Record<string, import('./fallback.ts').WindowCap>; providerAccountOrder?: Record<string, string[]>; providerEmails?: Record<string, string>; name: string; onboardedAt: number | null; use: { provider: string; model: string } | null; mcp: McpSettings; keepAwake: boolean; awakeServer: boolean; awakeComputerUse: boolean; place: string | null; onlyMine: boolean; macAuto: boolean; defaultFolder: string | null; sameTask: boolean; quietFyi: boolean; workingChip: boolean; bringToFront: boolean; routeMode: RouteMode; bots: boolean; githubStar: GithubStar; appsBoxClosed: boolean; voice: boolean; clipboard: boolean; bugOffers: boolean; agentTodos: AgentTodos; useMac: UseMac; macTasks: number | null; captchaOnComputer: boolean; memory: MemoryMode; careRepair: boolean; careReports: CareReports; language: Language; namesInAppLanguage: boolean; fullContext: boolean; sidebar: Sidebar; features: FeatureSettings; gitSeen: boolean; smartOrder: boolean; fallback: FallbackSettings; favorites: Favorite[]; timeZone: string | null; doneWindow: DoneWindow; todoStyle: TodoStyle; chatSteps: ChatSteps | null; keybindings: Record<string, string> };
const FILE = path.join(DATA_DIR, 'settings.json');

/** A first name to start with: git's user.name, else the macOS full name, else the login name. */
function guessName(): string {
  const tries = [
    () => execFileSync('git', ['config', '--global', 'user.name'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }),
    () => execFileSync('id', ['-F'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }),
  ];
  for (const t of tries) {
    try {
      const first = t().trim().split(/\s+/)[0];
      if (first) return first;
    } catch {
      // try the next source
    }
  }
  const u = os.userInfo().username;
  return u.charAt(0).toUpperCase() + u.slice(1);
}

const names = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()))] : []);

/** Keeps only well-formed rules (a folder and a list of names). */
export function cleanMcp(v: unknown): McpSettings {
  const o = (v && typeof v === 'object' ? v : {}) as { rules?: unknown; default?: unknown };
  const rules = (Array.isArray(o.rules) ? o.rules : [])
    .filter((r): r is { folder: string; servers: unknown } => !!r && typeof (r as McpRule).folder === 'string')
    .map((r) => ({ folder: r.folder.trim(), servers: names(r.servers) }));
  return { rules, default: o.default == null ? null : names(o.default) };
}

const scope = new AsyncLocalStorage<{ person: string | null }>();

/** Runs fn (and everything it starts, also later async work) as this person: their settings, places and terminals. */
export function asPerson<T>(person: string | null | undefined, fn: () => T): T {
  return scope.run({ person: person ?? null }, fn);
}

/** The person whose scope this code runs in (multiplayer only; null in single-user mode or outside any scope). */
export function currentPerson(): string | null {
  return isMultiplayer() ? (scope.getStore()?.person ?? null) : null;
}

/** The folder of a person's own files in multiplayer (settings, places). Throws for someone not in people.json. */
export function personDir(person: string): string {
  if (!getPerson(person)) throw new Error(`Unknown person ${JSON.stringify(person)}`);
  return path.join(DATA_DIR, 'people', person);
}

const fileOf = (person: string | null) => (person ? path.join(personDir(person), 'settings.json') : FILE);
const cache = new Map<string, Settings>();

export function getSettings(person: string | null = currentPerson()): Settings {
  const key = person ?? '';
  const hit = cache.get(key);
  if (hit) return hit;
  const file = fileOf(person);
  let saved: Partial<Settings> = {};
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<Settings>;
  } catch {
    // first start
  }
  const name = (person && getPerson(person)?.name) || saved.name?.trim() || guessName();
  // The welcome tour's "How will you use Taskdesk?" is the Developer switch. Its step saves the switch here too
  // (routes/setup.ts); a person whose answer is only in onboarding.json (an older server, a move from the computer)
  // gets it from there, and the next save keeps it in this file.
  const features = featuresOf(saved.features);
  if (typeof features.developer !== 'boolean') {
    const dev = tourDeveloper(loadTour(person));
    if (dev !== undefined) features.developer = dev;
  }
  const s: Settings = { preferredAccount: saved.preferredAccount, providerCaps: saved.providerCaps, providerAccountOrder: saved.providerAccountOrder, providerEmails: saved.providerEmails, name, onboardedAt: saved.onboardedAt ?? null, use: saved.use ?? null, mcp: cleanMcp(saved.mcp), keepAwake: saved.keepAwake !== false, awakeServer: saved.awakeServer !== false, awakeComputerUse: saved.awakeComputerUse !== false, place: typeof saved.place === 'string' && saved.place !== 'mac' ? saved.place : null, onlyMine: saved.onlyMine === true, macAuto: saved.macAuto === true, defaultFolder: typeof saved.defaultFolder === 'string' && saved.defaultFolder.trim() ? saved.defaultFolder.trim() : null, sameTask: saved.sameTask === true, quietFyi: saved.quietFyi !== false, workingChip: saved.workingChip === true, bringToFront: saved.bringToFront === true, routeMode: routeModeOf(saved.routeMode), bots: saved.bots !== false, githubStar: saved.githubStar === 'dismissed' || saved.githubStar === 'starred' ? saved.githubStar : null, appsBoxClosed: saved.appsBoxClosed === true, voice: saved.voice !== false, clipboard: saved.clipboard !== false, bugOffers: saved.bugOffers !== false, agentTodos: agentTodosOf(saved.agentTodos), useMac: useMacOf(saved.useMac), macTasks: macTasksOf(saved.macTasks), captchaOnComputer: saved.captchaOnComputer !== false, memory: memoryModeOf(saved.memory), careRepair: saved.careRepair !== false, careReports: careReportsOf(saved.careReports), language: languageOf(saved.language), namesInAppLanguage: saved.namesInAppLanguage === true, fullContext: saved.fullContext === true, sidebar: sidebarOf(saved.sidebar), features, gitSeen: saved.gitSeen === true, smartOrder: saved.smartOrder === true, fallback: fallbackOf(saved.fallback), favorites: favoritesOf(saved.favorites), timeZone: typeof saved.timeZone === 'string' && saved.timeZone ? saved.timeZone : null, doneWindow: doneWindowOf(saved.doneWindow), todoStyle: todoStyleOf(saved.todoStyle), chatSteps: chatStepsOf(saved.chatSteps), keybindings: keybindingsOf(saved.keybindings) };
  cache.set(key, s);
  return s;
}

/** The sidebar as saved before projects (folder names), once: none when it is kept already or was never there. */
export function legacySidebar(raw: Record<string, unknown>): unknown {
  const old = raw.sidebar as Record<string, unknown> | undefined;
  if (raw.sidebarFolders !== undefined || !old || typeof old !== 'object' || Array.isArray(old.projects)) return undefined;
  return Array.isArray(old.folders) && old.folders.length ? old : undefined;
}

export function saveSettings(patch: Partial<Settings>, person: string | null = currentPerson()): Settings {
  const next = { ...getSettings(person), ...patch };
  // Choosing Preferred AI model (Automatic or a specific model) ends any temporary manual account override; changing
  // fallback order or auto/ask modes for later leaves the active override intact until its limit.
  if (patch.preferredAccount === undefined && patch.use !== undefined) next.preferredAccount = null;
  next.name = (person && getPerson(person)?.name) || String(next.name ?? '').trim().slice(0, 40) || guessName();
  const file = fileOf(person);
  // Keep what other modules keep in the same file (serveraccounts.ts: a person's accountOrder).
  let raw: Record<string, unknown> = {};
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch (e) {
    // Only a missing file is a first save; a file that does not read is kept aside, not saved over.
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') setAside(file, e);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Sidebar folders became projects (web/sidesort.ts `sidebarOf` reads the old shape the same way every time). The first
  // save in the new shape keeps the old one next to it, so nothing of the person's sidebar is lost and it can go back.
  const legacy = legacySidebar(raw);
  if (legacy) raw.sidebarFolders = legacy;
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ ...raw, ...next }, null, 2));
  fs.renameSync(`${file}.tmp`, file);
  cache.set(person ?? '', next);
  // The person's open windows read their settings again at once (web/App.tsx, `settings`), also when an agent or another window changed one.
  broadcast(person ? { type: 'settings', person } : { type: 'settings' });
  return next;
}

/**
 * The person changes their own name (the welcome tour, Settings › Profile, the move from their computer). On a shared
 * server the name lives in people.json (people.ts `renamePerson`), else in settings.json. Null: not a usable name.
 * (It used to save into settings.json on a shared server too, where people.json's name always won: the change was lost.)
 */
export const NAME_RULE = 'name: one line of text, not the name of another person here, and not admin, taskdesk or system';
export function setOwnName(name: string, person: string | null = currentPerson()): Settings | null {
  const n = cleanName(name);
  if (!n) return null;
  if (person && isMultiplayer()) {
    if (!renamePerson(person, n)) return null;
    cache.delete(person);
    return saveSettings({}, person);
  }
  return saveSettings({ name: n }, person);
}

/** Saves settings that came from elsewhere (the move from the person's computer, joinhandover.ts) as they are, then
 *  reads them again through the same checks as a settings file from disk (each field cleaned in getSettings). */
export function adoptSettings(patch: Record<string, unknown>, person: string | null = currentPerson()): Settings {
  saveSettings(patch as Partial<Settings>, person);
  cache.delete(person ?? '');
  return getSettings(person);
}

/** The name the agents and the orchestrator use for the person (in multiplayer: the person in scope, or the one given). */
export const userName = (person: string | null = currentPerson()) => getSettings(person).name;

/** Bots for this person: the server's flag (`TASKDESK_BOTS`, botsOn) and their own "Show Bots" setting (on by default). */
export const botsShown = (person: string | null): boolean => botsOn(person) && getSettings(person).bots !== false;

/** A task of the person runs in a git folder: Developer shows by itself from now on (web/features.ts). Saved once. */
export function noteGitFolder(person: string | null | undefined): void {
  const who = person ?? null;
  if (getSettings(who).gitSeen) return;
  saveSettings({ gitSeen: true }, who);
}
