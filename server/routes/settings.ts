import { baseIdOf } from '../providers.ts';
import { addProjectFile, projectFileList, PROJECT_FILE_BYTES, removeProjectFile } from '../projectfiles.ts';
import { sidebarOf } from '../../web/sidesort.ts';
// The person's settings: name, the welcome tour, keep awake.
import { DONE_WINDOWS, TODO_STYLES, doneWindowOf, todoStyleOf } from '../../web/issues.ts';
import { chatStepsMode, chatStepsOf } from '../../web/turnfold.ts';
import { featuresOf } from '../../web/features.ts';
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import { KEYMAP, actionById, changeable, clashes, keysOf, normKeys, withKeys } from '../../web/keymap.ts';
import { AGENT_TODOS, agentTodosOf, NAME_RULE, favoritesOf, getSettings, type Settings, languageOf, memoryModeOf, saveSettings, setOwnName, useMacOf, MAC_TASKS } from '../settings.ts';
import { broadcast } from '../store.ts';
import { fallbackOf } from '../fallback.ts';
import { awakeSettingChanged } from '../awake.ts';
import { ctxPerson, isAdmin, personHome } from '../authz.ts';
import { defaultFolderOf, homeRelative } from '../folderpick.ts';
import os from 'node:os';
import { ROUTE_MODES, type RouteMode } from '../modelroute.ts';
import { actingPerson } from '../authz.ts';
import { isMultiplayer } from '../people.ts';
import { applyMode } from '../memory.ts';
import { replanJobs, zoneOrNull } from '../cronzone.ts';
import { readInbox } from '../inbox.ts';
import { STAR_REPO, isStarred, starRepo } from '../githubstar.ts';
import { AGENT_KEY_ACTIONS } from '../../web/stayput.ts';

/** The default folder of new tasks (folderpick.ts): a folder path in the person's home, or null/'' for none. Kept as `~/…`. */
function saveDefaultFolder(ctx: Parameters<typeof ctxPerson>[0], raw: unknown): { status: number; body: unknown } {
  if (raw === null || raw === '') return { status: 200, body: saveSettings({ defaultFolder: null }) };
  if (typeof raw !== 'string') return { status: 400, body: { error: 'defaultFolder must be a folder path or null' } };
  const p = ctxPerson(ctx);
  const home = p ? personHome(p) : os.homedir();
  const abs = defaultFolderOf(raw, home);
  if (!abs) return { status: 400, body: { error: 'defaultFolder must be an existing folder in your home folder' } };
  return { status: 200, body: saveSettings({ defaultFolder: homeRelative(abs, home) }) };
}

/** Settings › AI providers and Your computer: how Automatic picks (Economy / Balanced / Quality), the order of the
 *  person's subscriptions (Automatic, and which one takes over at a limit), when new turns go to the person's paired
 *  computer and how many at once (placement.ts), and retrying failed server-browser steps there first (prompts.ts).
 *  Each person's own. One key per body; null: not one of these. */
const PLACEMENT_KEYS = ['routeMode', 'fallback', 'useMac', 'macTasks', 'captchaOnComputer'] as const;
function savePlacement(body: Record<string, unknown>, ctx: Parameters<typeof ctxPerson>[0]): { status: number; body: unknown } | null {
  if (typeof body.routeMode === 'string') {
    if (!ROUTE_MODES.includes(body.routeMode as RouteMode)) return { status: 400, body: { error: 'routeMode must be economy, balanced or quality' } };
    return { status: 200, body: saveSettings({ routeMode: body.routeMode as RouteMode }) };
  }
  if (body.fallback && typeof body.fallback === 'object') {
    const by = (body.fallback as { by?: unknown }).by;
    if (by !== undefined && by !== 'order' && by !== 'room') return { status: 400, body: { error: 'fallback.by must be order or room' } };
    const modes = (body.fallback as { modes?: unknown }).modes;
    if (modes !== undefined && (typeof modes !== 'object' || modes === null || Object.values(modes).some((m) => m !== 'auto' && m !== 'ask'))) return { status: 400, body: { error: 'fallback.modes must map a provider to auto or ask' } };
    const next = fallbackOf({ ...getSettings().fallback, ...(body.fallback as object) });
    // One entry per agent: an account named by an older app counts for its agent (providers.ts baseIdOf).
    return { status: 200, body: saveSettings({ fallback: { ...next, order: [...new Set(next.order.map(baseIdOf))] } }) };
  }
  if (typeof body.useMac === 'string') {
    // The person's own click: an agent may move work to the computer only while "without asking" is on, so it may not
    // turn this on for later turns either.
    if (ctx.actor.kind === 'agent' || ctx.via) return { status: 403, body: { error: 'Only the person decides when their computer is used for chats.' } };
    if (!['off', 'busy', 'prefer'].includes(body.useMac)) return { status: 400, body: { error: 'useMac must be off, busy or prefer' } };
    return { status: 200, body: saveSettings({ useMac: useMacOf(body.useMac) }) };
  }
  if (body.macTasks !== undefined) {
    const n = body.macTasks;
    if (n !== null && (typeof n !== 'number' || !Number.isInteger(n) || n < MAC_TASKS.min || n > MAC_TASKS.max)) {
      return { status: 400, body: { error: `macTasks must be a whole number from ${MAC_TASKS.min} to ${MAC_TASKS.max}, or null for no limit` } };
    }
    return { status: 200, body: saveSettings({ macTasks: n }) };
  }
  if (typeof body.captchaOnComputer === 'boolean') return { status: 200, body: saveSettings({ captchaOnComputer: body.captchaOnComputer }) };
  return null;
}

/** Settings › Sessions: the person's own switches the phone apps read and write through one lean route
 *  (GET/POST /api/settings/personal, mobile.ts allows it); the web saves the same keys through POST /api/settings. */
const PERSONAL_SWITCHES = ['smartOrder', 'bots', 'onlyMine', 'sameTask', 'quietFyi', 'fullContext'] as const;
function personalView(person: string | null) {
  const s = getSettings();
  return { smartOrder: s.smartOrder, bots: s.bots, onlyMine: s.onlyMine, sameTask: s.sameTask, quietFyi: s.quietFyi, fullContext: s.fullContext, agentTodos: s.agentTodos, defaultFolder: s.defaultFolder,
    // Settings › Behavior › To-dos: simple checklist or advanced (web/issues.ts `todoStyle`).
    todoStyle: s.todoStyle,
    // Settings › To-dos › Show done ones (web/issues.ts `doneWindow`).
    doneWindow: s.doneWindow,
    // Settings › AI providers and Your computer on the phone (savePlacement).
    routeMode: s.routeMode, fallback: s.fallback, useMac: s.useMac, macTasks: s.macTasks, captchaOnComputer: s.captchaOnComputer,
    // Settings › Memory (how agents remember) and the feature switches on the phone: the person's own switches
    // (a missing feature is automatic), and what turns Developer and the Inbox on by themselves (web/features.ts; the
    // phone reads the assistant's and the passwords' use from /api/chat, /api/whatsapp and /api/passwords, like the web).
    memory: s.memory, features: s.features, gitSeen: s.gitSeen, inboxUsed: inboxUsed(person),
    // Settings › App › Agents may use the clipboard: read here, changed only through POST /api/settings/clipboard
    // (routes/clipboard.ts), which refuses agents.
    clipboard: s.clipboard };
}

/** The Inbox is in use (Settings › App › Advanced shows it on by itself): a conversation or a connected channel. */
function inboxUsed(person: string | null): boolean {
  try {
    const ib = readInbox(person);
    return ib.threads.length > 0 || ib.sources.length > 0;
  } catch {
    return false;
  }
}

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    // The person's projects and which chat is in which (web/projects.ts): what the phone apps group their list by.
    if (parts[1] === 'projects' && parts.length === 2 && method === 'GET') return json(res, 200, getSettings(ctx.person).sidebar);
    // How the list sorts (one list or by projects), alone: the phone apps' filter menu changes only this, never the
    // projects themselves. Answers the projects as GET does.
    if (parts[1] === 'settings' && parts[2] === 'sidebar-sort' && parts.length === 3 && method === 'POST') {
      const body = await readBody(req);
      if (body.sort !== 'list' && body.sort !== 'folders') return json(res, 400, { error: 'sort must be list or folders' });
      const sidebar = getSettings(ctx.person).sidebar;
      return json(res, 200, saveSettings({ sidebar: sidebarOf({ ...sidebar, sort: body.sort }) }, ctx.person).sidebar);
    }
    if (parts[1] === 'projects' && parts[3] === 'files' && parts.length === 4) {
      const id = parts[2];
      const exists = () => getSettings(ctx.person).sidebar.projects.some((p) => p.id === id);
      if (!exists()) return json(res, 404, { error: 'This project no longer exists.' });
      if (method === 'GET') return json(res, 200, projectFileList(ctx.person, id));
      if (method === 'POST') {
        const body = await readBody(req);
        if (!exists()) return json(res, 404, { error: 'This project no longer exists.' });
        if (typeof body.remove === 'string') {
          removeProjectFile(ctx.person, id, body.remove);
        } else {
          // Only a label (the files live by hash in project-files/, never under this name): its last part, no folders.
          const name = typeof body.name === 'string' ? (body.name.split(/[\\/]/).pop() ?? '').trim().slice(0, 120) : '';
          if (!name || /[\x00-\x1f\x7f]/.test(name) || typeof body.text !== 'string' || !body.text.trim()
            || body.text.includes('\0') || Buffer.byteLength(body.text) > PROJECT_FILE_BYTES) {
            return json(res, 400, { error: 'Choose a non-empty text file under 24 KB.' });
          }
          const added = addProjectFile(ctx.person, id, name, body.text);
          if (added === 'duplicate') return json(res, 409, { error: `A file named "${name}" is already in this project.` });
          if (added === 'limit') return json(res, 400, { error: 'A project can hold up to 10 text files.' });
        }
        broadcast(ctx.person ? { type: 'settings', person: ctx.person } : { type: 'settings' });
        return json(res, 200, projectFileList(ctx.person, id));
      }
    }
    // "Steps in the chat" (web/turnfold.ts) from the phones (mobile.ts allows it): each person's own; null = the default.
    if (parts[1] === 'settings' && parts[2] === 'chat-steps' && parts.length === 3 && method === 'POST') {
      const body = await readBody(req);
      if (body.mode !== null && !chatStepsOf(body.mode)) return json(res, 400, { error: 'mode must be fold, all, hide or null' });
      const s = saveSettings({ chatSteps: chatStepsOf(body.mode) });
      broadcast(ctx.person ? { type: 'settings', person: ctx.person } : { type: 'settings' });
      return json(res, 200, { mode: s.chatSteps, effective: chatStepsMode(s.chatSteps, s.features.developer) });
    }
    // The phone's switch for "Working as its own chip" (mobile.ts allows it): each person's own.
    if (parts[1] === 'settings' && parts[2] === 'working-chip' && parts.length === 3 && method === 'POST') {
      const body = await readBody(req);
      if (typeof body.on !== 'boolean') return json(res, 400, { error: 'on must be true or false' });
      return json(res, 200, { on: saveSettings({ workingChip: body.on }).workingChip });
    }
    // The phone's switch for voice input (mobile.ts allows it): each person's own.
    if (parts[1] === 'settings' && parts[2] === 'voice' && parts.length === 3 && method === 'POST') {
      const body = await readBody(req);
      if (typeof body.on !== 'boolean') return json(res, 400, { error: 'on must be true or false' });
      return json(res, 200, { on: saveSettings({ voice: body.on }).voice });
    }
    // The UI language from the phone apps (mobile.ts allows it): each person's own, the same one the web uses.
    if (parts[1] === 'settings' && parts[2] === 'language' && parts.length === 3 && method === 'POST') {
      const body = await readBody(req);
      if (body.language !== 'en' && body.language !== 'de') return json(res, 400, { error: 'language must be en or de' });
      return json(res, 200, { language: saveSettings({ language: languageOf(body.language) }).language });
    }
    // Settings › Profile on the phone apps (mobile.ts allows it): the person's own name. Only the person, never an agent
    // (as in POST /api/settings): on a shared server a name is how people see each other.
    if (parts[1] === 'settings' && parts[2] === 'name' && parts.length === 3 && method === 'POST') {
      if (ctx.actor.kind === 'agent' || ctx.via) return json(res, 403, { error: 'Only the person changes their name.' });
      if (isMultiplayer() && !actingPerson(ctx)) return json(res, 403, { error: 'You are not a person of this server.' });
      const body = await readBody(req);
      if (typeof body.name !== 'string' || !setOwnName(body.name)) return json(res, 400, { error: NAME_RULE });
      broadcast({ type: 'me', ...(ctx.person ? { person: ctx.person } : {}) });
      return json(res, 200, { name: getSettings().name });
    }
    // Settings › Sessions › "Task names in the app's language" on the phone apps (mobile.ts allows it): each person's own.
    if (parts[1] === 'settings' && parts[2] === 'names-in-app-language' && parts.length === 3 && method === 'POST') {
      const body = await readBody(req);
      if (typeof body.on !== 'boolean') return json(res, 400, { error: 'on must be true or false' });
      return json(res, 200, { on: saveSettings({ namesInAppLanguage: body.on }).namesInAppLanguage });
    }
    // The person's favorite models (the model picker's stars): the whole list in their order. The person and their own
    // agents may set it.
    // GET: the list alone, for the phone apps' model picker (mobile.ts allows GET and POST, not the whole settings).
    if (parts[1] === 'settings' && parts[2] === 'favorites' && parts.length === 3 && method === 'GET') return json(res, 200, { favorites: getSettings().favorites });
    if (parts[1] === 'settings' && parts[2] === 'favorites' && parts.length === 3 && method === 'POST') {
      const body = await readBody(req);
      if (!Array.isArray(body.favorites) || body.favorites.length > 50) return json(res, 400, { error: 'favorites: a list of at most 50 {provider, model}' });
      return json(res, 200, { favorites: saveSettings({ favorites: favoritesOf(body.favorites) }).favorites });
    }
    // The person's own keys (Settings › Keybindings, web/keymap.ts): each person's own; their agents may change them
    // (an agent asked "put the palette on ⌘J" does it here), but only for view and navigation actions (AGENT_KEY_ACTIONS):
    // a key on a person-only action would let the person's own keypress run it for the agent. GET: every action with its default and its keys now.
    // POST {id, keys}: keys a key text ("⇧⌘J", "G X"), "" for no key, null for the default again; {reset: true}: all defaults.
    if (parts[1] === 'keybindings' && parts.length === 2 && (method === 'GET' || method === 'POST')) {
      if (method === 'POST') {
        const body = await readBody(req);
        let map = getSettings().keybindings;
        if (body.reset === true) map = {};
        else {
          const a = typeof body.id === 'string' ? actionById(body.id) : undefined;
          if (!a) return json(res, 400, { error: 'id: one of the ids GET /api/keybindings lists' });
          if ((ctx.actor.kind === 'agent' || ctx.via) && !AGENT_KEY_ACTIONS.has(a.id)) return json(res, 403, { error: `Only the person binds keys for ${a.id}, in Settings › Keybindings` });
          if (!changeable(a)) return json(res, 400, { error: `${a.id} cannot get other keys (${a.fixed ?? 'no key'})` });
          if (body.keys !== null && typeof body.keys !== 'string') return json(res, 400, { error: 'keys: a key text like "⇧⌘J" or "G X", "" for no key, or null for the default' });
          if (typeof body.keys === 'string' && body.keys !== '' && !normKeys(body.keys)) return json(res, 400, { error: `keys: "${body.keys}" is no key. Write it the Mac's way: ⌃ ⌥ ⇧ ⌘ then one key (A–Z, 0–9, a symbol, ↵ esc Tab ⌫ ↑ ↓ ← → Space); two steps with a space ("G X")` });
          map = withKeys(a, body.keys as string | null, map);
        }
        saveSettings({ keybindings: map });
      }
      const map = getSettings().keybindings;
      return json(res, 200, {
        keybindings: map,
        actions: KEYMAP.map((a) => ({ id: a.id, group: a.group, label: a.label, ...(a.note ? { note: a.note } : {}), default: a.keys, keys: keysOf(a, map), changed: Object.prototype.hasOwnProperty.call(map, a.id), ...(changeable(a) ? {} : { fixed: a.fixed ?? 'no key' }), clashes: keysOf(a, map).flatMap((k) => clashes(a, k, map).map((b) => b.id)) })),
      });
    }
    // The GitHub star prompt (web/StarPrompt.tsx). Only the person's own click: an agent never stars or dismisses.
    if (parts[1] === 'github-star' && parts.length === 2) {
      if (ctx.actor.kind === 'agent' || ctx.via) return json(res, 403, { error: 'Only the person can do this.' });
      const me = actingPerson(ctx);
      if (isMultiplayer() && !me) return json(res, 403, { error: 'Only the person can do this.' });
      if (method === 'GET') {
        const done = getSettings().githubStar;
        if (done) return json(res, 200, { repo: STAR_REPO, done, starred: done === 'starred' });
        const starred = await isStarred(me);
        if (starred) saveSettings({ githubStar: 'starred' });
        return json(res, 200, { repo: STAR_REPO, done: starred ? 'starred' : null, starred });
      }
      if (method === 'POST') {
        const body = await readBody(req);
        if (body.action === 'dismiss') {
          if (!getSettings().githubStar) saveSettings({ githubStar: 'dismissed' });
          return json(res, 200, { ok: true });
        }
        if (body.action === 'star') {
          const ok = await starRepo(me);
          if (ok) saveSettings({ githubStar: 'starred' });
          return json(res, 200, { ok, repo: STAR_REPO });
        }
        return json(res, 400, { error: 'action must be star or dismiss' });
      }
    }
    // Settings › Sessions on the phone apps (mobile.ts allows it): read them, change one at a time.
    if (parts[1] === 'settings' && parts[2] === 'personal' && parts.length === 3) {
      if (method === 'GET') return json(res, 200, personalView(ctx.person));
      if (method === 'POST') {
        const body = await readBody(req);
        const keys = Object.keys(body);
        if (keys.length !== 1) return json(res, 400, { error: 'Send one setting at a time.' });
        const key = keys[0];
        if (key === 'defaultFolder') {
          const r = saveDefaultFolder(ctx, body.defaultFolder);
          return json(res, r.status, r.status === 200 ? personalView(ctx.person) : r.body);
        }
        if ((PLACEMENT_KEYS as readonly string[]).includes(key)) {
          const r = savePlacement(body, ctx);
          if (!r) return json(res, 400, { error: `${key} has the wrong type` });
          return json(res, r.status, r.status === 200 ? personalView(ctx.person) : r.body);
        }
        // Settings › Memory: the same check and follow-up as POST /api/settings {memory}.
        if (key === 'memory') {
          if (typeof body.memory !== 'string' || !['taskdesk', 'native', 'off'].includes(body.memory)) return json(res, 400, { error: 'memory must be taskdesk, native or off' });
          saveSettings({ memory: memoryModeOf(body.memory) });
          void applyMode(isMultiplayer() ? (actingPerson(ctx)?.id ?? null) : null);
          return json(res, 200, personalView(ctx.person));
        }
        // the feature switches: one or more of the person's own switches, merged like POST /api/settings {features}.
        if (key === 'features') {
          if (!body.features || typeof body.features !== 'object' || Array.isArray(body.features)) return json(res, 400, { error: 'features must be an object like {"inbox": true}' });
          saveSettings({ features: featuresOf({ ...getSettings().features, ...(body.features as object) }) });
          return json(res, 200, personalView(ctx.person));
        }
        if (key === 'todoStyle') {
          if (!TODO_STYLES.includes(body.todoStyle)) return json(res, 400, { error: 'todoStyle must be simple or advanced' });
          saveSettings({ todoStyle: todoStyleOf(body.todoStyle) });
          return json(res, 200, personalView(ctx.person));
        }
        if (key === 'doneWindow') {
          if (!DONE_WINDOWS.some((w) => w.id === body.doneWindow)) return json(res, 400, { error: 'doneWindow must be 1d, 7d, 14d or all' });
          saveSettings({ doneWindow: doneWindowOf(body.doneWindow) });
          return json(res, 200, personalView(ctx.person));
        }
        if (key === 'agentTodos') {
          if (ctx.actor.kind === 'agent') return json(res, 403, { error: 'Only the person changes what agents may do with their to-dos.' });
          if (!AGENT_TODOS.includes(body.agentTodos as never)) return json(res, 400, { error: 'agentTodos must be auto, ask or off' });
          saveSettings({ agentTodos: agentTodosOf(body.agentTodos) });
          return json(res, 200, personalView(ctx.person));
        }
        if (!(PERSONAL_SWITCHES as readonly string[]).includes(key)) return json(res, 400, { error: `${key} is not a setting the phone changes.` });
        if (typeof body[key] !== 'boolean') return json(res, 400, { error: `${key} must be true or false` });
        saveSettings({ [key]: body[key] } as Partial<Settings>);
        return json(res, 200, personalView(ctx.person));
      }
    }
    if (parts[1] === 'settings') {
      const timeZoneReport = parts.length === 3 && parts[2] === 'time-zone';
      if (parts.length > 2 && !timeZoneReport) return false;
      if (timeZoneReport && method !== 'POST') return false;
      if (method === 'GET') return json(res, 200, getSettings());
      if (method === 'POST') {
        const body = await readBody(req);
        // The phone listener allows only the dedicated route. Older web clients report through /api/settings.
        if (timeZoneReport || (body.timeZone !== undefined && Object.keys(body).length === 1)) {
          if (ctx.actor.kind === 'agent' || ctx.via) return json(res, 403, { error: 'Only the person\'s app sets their time zone.' });
          const tz = zoneOrNull(body?.timeZone);
          if (!tz) return json(res, 400, { error: 'timeZone must be a time zone name like America/Los_Angeles' });
          if (Object.keys(body).length !== 1) return json(res, 400, { error: 'Send only timeZone' });
          let saved = getSettings();
          if (saved.timeZone !== tz) {
            saved = saveSettings({ timeZone: tz });
            replanJobs(ctx.person);
          }
          return json(res, 200, timeZoneReport ? { timeZone: tz } : saved);
        }
        // Multiplayer: name and keep awake stay the admin's. The end of the welcome tour is each person's own (their
        // settings file, the request runs in their scope), so it does not come back on every load.
        // The tour's end sends the name together with `onboarded`: the name is then ignored, so the end still counts.
        // "Only my tasks" is each person's own too.
        if (typeof body.onlyMine === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ onlyMine: body.onlyMine }));
        // The default folder of new tasks (folderpick.ts): each person's own; their agents may change it. Kept as `~/…`.
        if (body.defaultFolder !== undefined && Object.keys(body).length === 1) {
          const r = saveDefaultFolder(ctx, body.defaultFolder);
          return json(res, r.status, r.body);
        }
        // "Follow-ups in the same task" is each person's own too.
        if (typeof body.sameTask === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ sameTask: body.sameTask }));
        // "Runs decide what needs you" (quietFyi) is each person's own too.
        if (typeof body.quietFyi === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ quietFyi: body.quietFyi }));
        // What agents may do with the person's to-dos (agentTodos: auto, ask (default), off) is each person's own; only
        // the person changes it, never an agent (an agent could otherwise give itself the right).
        if (body.agentTodos !== undefined && Object.keys(body).length === 1) {
          if (ctx.actor.kind === 'agent') return json(res, 403, { error: 'Only the person changes what agents may do with their to-dos.' });
          if (!AGENT_TODOS.includes(body.agentTodos as never)) return json(res, 400, { error: 'agentTodos must be auto, ask or off' });
          return json(res, 200, saveSettings({ agentTodos: agentTodosOf(body.agentTodos) }));
        }
        // Smart order of Needs you (rank.ts) is each person's own too.
        if (typeof body.smartOrder === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ smartOrder: body.smartOrder }));
        // "Bring the Mac app to the front" is each person's own too.
        if (typeof body.bringToFront === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ bringToFront: body.bringToFront }));
        // How Automatic picks, the order of the subscriptions, when tasks go to the person's computer, how many at once
        // and the browser retry there: each person's own (savePlacement, the phone saves them through /personal too).
        if (Object.keys(body).length === 1) {
          const r = savePlacement(body, ctx);
          if (r) return json(res, r.status, r.body);
        }
        // Which memory the agents use (memory.ts) is each person's own too; their agents may change it.
        if (typeof body.memory === 'string' && Object.keys(body).length === 1) {
          if (!['taskdesk', 'native', 'off'].includes(body.memory)) return json(res, 400, { error: 'memory must be taskdesk, native or off' });
          const saved = saveSettings({ memory: memoryModeOf(body.memory) });
          // Claude Code outside Taskdesk follows at once (adopt or its own folder back).
          void applyMode(isMultiplayer() ? (actingPerson(ctx)?.id ?? null) : null);
          return json(res, 200, saved);
        }
        // "Show Bots" is each person's own too (off hides Bots for them; their Bots keep waking up).
        if (typeof body.bots === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ bots: body.bots }));
        // How long done to-dos stay on the To-dos board (Display › Done) is each person's own too; their agents may change it.
        if (typeof body.doneWindow === 'string' && Object.keys(body).length === 1) {
          if (!DONE_WINDOWS.some((w) => w.id === body.doneWindow)) return json(res, 400, { error: 'doneWindow must be 1d, 7d, 14d or all' });
          return json(res, 200, saveSettings({ doneWindow: doneWindowOf(body.doneWindow) }));
        }
        // The To-dos page's style (simple checklist or advanced) is each person's own too; their agents may change it.
        if (typeof body.todoStyle === 'string' && Object.keys(body).length === 1) {
          if (!TODO_STYLES.includes(body.todoStyle)) return json(res, 400, { error: 'todoStyle must be simple or advanced' });
          return json(res, 200, saveSettings({ todoStyle: todoStyleOf(body.todoStyle) }));
        }
        // "Steps in the chat" (web/turnfold.ts) is each person's own too; null goes back to the default.
        if ('chatSteps' in body && Object.keys(body).length === 1) {
          if (body.chatSteps !== null && !chatStepsOf(body.chatSteps)) return json(res, 400, { error: 'chatSteps must be fold, all, hide or null' });
          return json(res, 200, saveSettings({ chatSteps: chatStepsOf(body.chatSteps) }));
        }
        // Closing the apps box is each person's own too.
        if (typeof body.appsBoxClosed === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ appsBoxClosed: body.appsBoxClosed }));
        // Voice input (mic, ⌃⌥R, hold fn, the iPhone's mic) is each person's own too.
        if (typeof body.voice === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ voice: body.voice }));
        // Task names in the app's language (firsttitle.ts): each person's own.
        if (typeof body.namesInAppLanguage === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ namesInAppLanguage: body.namesInAppLanguage }));
        // UI language (web/i18n.ts) is each person's own too.
        if (typeof body.language === 'string' && Object.keys(body).length === 1) {
          if (body.language !== 'en' && body.language !== 'de') return json(res, 400, { error: 'language must be en or de' });
          return json(res, 200, saveSettings({ language: languageOf(body.language) }));
        }
        // Compact at 400k or 1M (fullContext): each person's own default for their tasks.
        if (typeof body.fullContext === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ fullContext: body.fullContext }));
        // How the sidebar lists tasks (one list, groups, own folders): each person's own.
        // Projects and which chat is in which (web/sidesort.ts). Agents may change it like every button of the app: the
        // sibling tools only ever reach chats of the same owner (server/projectcontext.ts), so it widens nothing.
        if (body.sidebar && typeof body.sidebar === 'object' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ sidebar: sidebarOf(body.sidebar) }));
        // Which side products show (web/features.ts): each person's own.
        if (body.features && typeof body.features === 'object' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ features: featuresOf({ ...getSettings().features, ...(body.features as object) }) }));
        if (typeof body.workingChip === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ workingChip: body.workingChip }));
        // Multiplayer: the name is each person's own (people.json, `setOwnName`), also with the tour's `onboarded`.
        // On a shared server a name is how people see each other: never an agent's (also not the person's own agent).
        if (isMultiplayer() && typeof body.name === 'string' && (ctx.actor.kind === 'agent' || ctx.via)) return json(res, 403, { error: 'Only the person changes their name.' });
        if (isMultiplayer() && typeof body.name === 'string') {
          if (!actingPerson(ctx)) return json(res, 403, { error: 'You are not a person of this server.' });
          if (body.name.trim() && !setOwnName(body.name)) return json(res, 400, { error: NAME_RULE });
          delete body.name;
          broadcast({ type: 'me', ...(ctx.person ? { person: ctx.person } : {}) });
          if (!Object.keys(body).length) return json(res, 200, getSettings());
        }
        if (!isAdmin(ctx)) {
          if (typeof body.onboarded === 'boolean') return json(res, 200, saveSettings({ onboardedAt: body.onboarded ? Date.now() : null }));
          if (Object.keys(body).length) return json(res, 403, { error: 'Only an admin can change the settings.' });
          return json(res, 200, getSettings());
        }
        const patch: Partial<ReturnType<typeof getSettings>> = {};
        if (typeof body.name === 'string') patch.name = body.name;
        if (body.onboarded === true) patch.onboardedAt = Date.now();
        if (body.onboarded === false) patch.onboardedAt = null;
        if (typeof body.keepAwake === 'boolean') patch.keepAwake = body.keepAwake;
        if (typeof body.awakeServer === 'boolean') patch.awakeServer = body.awakeServer;
        if (typeof body.awakeComputerUse === 'boolean') patch.awakeComputerUse = body.awakeComputerUse;
        const saved = saveSettings(patch);
        if (patch.name !== undefined) broadcast({ type: 'me' });
        if (patch.keepAwake !== undefined || patch.awakeServer !== undefined || patch.awakeComputerUse !== undefined) awakeSettingChanged();
        return json(res, 200, saved);
      }
    }
    return false;
  });
}
