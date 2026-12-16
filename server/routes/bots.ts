// GET /api/bots: the person's Bots (bots.ts, docs/bots.md) with their stats: spent this week, shipped, last and next
// wake-up, needs you, stuck. Multiplayer: everyone's Bots for an admin, else the person's own.
import { TEMPLATES } from '../../web/bottemplates.ts';
import { hireBrief } from '../hirebrief.ts';
import type { Router } from './router.ts';
import { json, jsonCachedBy, readBody, route } from './router.ts';
import { isAdmin } from '../authz.ts';
import { getEvents, getTask, listTasks, tasksVersion } from '../store.ts';
import { readConfig, summary } from '../whatsapp.ts';
import { chatTaskId, linkedLabels } from '../channels.ts';
import { readChat } from '../chatlog.ts';
import { inBotTeam } from '../../web/view.ts';
import { loadRows } from '../usagelog.ts';
import { botsShown } from '../settings.ts';
import { autoOf, readInbox } from '../inbox.ts';
import { managerStats } from '../inboxmanager.ts';
import { assistantStats, familyOf, spentOf, statsOf, weekStart, type BotStats } from '../bots.ts';
import { personZone } from '../cronzone.ts';
import type { UsageRow } from '../usagelog.ts';

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    // Hire a Bot on a phone. Preparing the first message has no side effects. As on the web,
    // the client starts the chat through POST /api/tasks with its own idempotency key.
    if (parts[1] === 'bots' && parts.length === 3 && parts[2] === 'templates' && method === 'GET')
      return json(res, 200, botsShown(ctx.person) ? TEMPLATES : []);
    if (parts[1] === 'bots' && parts.length === 3 && parts[2] === 'brief' && method === 'POST') {
      if (!botsShown(ctx.person)) return json(res, 403, { error: 'Bots are off.' });
      const result = hireBrief(await readBody(req));
      return json(res, 'error' in result ? 400 : 200, result);
    }
    if (parts[1] !== 'bots' || parts.length !== 2 || method !== 'GET') return false;
    // Behind the feature flag (botsOn): without it, no Bots.
    if (!botsShown(ctx.person)) return json(res, 200, []);
    const everyone = isAdmin(ctx) && url.searchParams.get('all') === '1';
    // Built again only when a task changed (store.ts tasksVersion) or after CACHED_BODY_MS (15 s: the spend, chat and
    // inbox numbers that change without a task change), with an ETag: the phones read it with every 4-second list poll
    // and mostly get a 304, and the usage files are read once for all of them, not on every call.
    return jsonCachedBy(req, res, `bots|${ctx.person ?? ''}|${everyone ? 'all' : ''}`, tasksVersion(), () => botsFor(ctx.person, everyone));
  });
}

/** The Bots of GET /api/bots, with their stats (`everyone`: an admin's ?all=1). */
function botsFor(person: string | null, everyone: boolean): BotStats[] {
  const all = listTasks();
  // An archived Bot whose wake-ups go on is still at work (Archive only clears it from Needs you): it stays here.
  const mine = all.filter((t) => t.bot && (t.status !== 'archived' || !!t.workflow?.jobs?.length) && (person === null || inBotTeam(t, person) || everyone));
  const now = Date.now();
  const pa = assistantOf(person);
  const im = managerOf(person);
  // Each Bot's week starts on Monday 00:00 where its owner is: the rows are read from the earliest of those Mondays.
  // (Two days before the server's Monday were not enough: on a Sunday evening in Los Angeles a UTC server is already
  // in its Monday, and the owner's week began six days before that.)
  const owners = new Set([...mine.map((t) => t.owner), ...(pa ? [getTask(pa.task.id)?.owner] : []), ...(im ? [getTask(im.task.id)?.owner] : [])]);
  const rows = owners.size ? loadRows(Math.min(...[...owners].map((o) => weekStart(now, personZone(o)))), now) : [];
  const weekOf = (owner: string | null | undefined): UsageRow[] => {
    const since = weekStart(now, personZone(owner));
    return rows.filter((r) => r.t >= since);
  };
  const bots = mine.map((t) => statsOf(t, getEvents(t.id), spentOf(familyOf(t.id, all), weekOf(t.owner)), now, personZone(t.owner)));
  bots.sort((a, b) => Number(b.needsYou) - Number(a.needsYou) || a.bot.name.localeCompare(b.bot.name));
  // The personal assistant (the WhatsApp chat, hidden in the task lists) comes last, as its own kind of Bot.
  if (pa) bots.push(pa(spentOf(familyOf(pa.task.id, all), weekOf(getTask(pa.task.id)?.owner)), now));
  // The Inbox manager (inboxmanager.ts) after it, while it is on.
  if (im) bots.push(im(spentOf(familyOf(im.task.id, all), weekOf(getTask(im.task.id)?.owner)), now));
  return bots;
}

/** The person's WhatsApp chat task, if they have one: its stats for the Bots views (read only; nothing changes in
 *  how the chat works). */
function assistantOf(person: string | null): ((aiCost: number, now: number) => BotStats) & { task: { id: string } } | null {
  const cfg = readConfig(person);
  const id = chatTaskId(person);
  const t = id ? getTask(id) : undefined;
  if (!t || t.channel !== 'whatsapp' || t.status === 'archived' || (person !== null && t.owner !== person)) return null;
  const s = summary(person);
  const chat = readChat(person, Date.now() - 8 * 86_400_000);
  const fn = (aiCost: number, now: number) =>
    assistantStats(t, chat, { linked: linkedLabels(person).length > 0, via: linkedLabels(person), state: s.state, number: s.number, allowed: s.allowed, guests: Object.keys(cfg.guests ?? {}).length }, aiCost, now, personZone(t.owner));
  return Object.assign(fn, { task: { id: t.id } });
}

/** The person's Inbox manager, while it is on (Inbox › Channels and style): its stats for the Bots views (read only). */
function managerOf(person: string | null): ((aiCost: number, now: number) => BotStats) & { task: { id: string } } | null {
  let d: ReturnType<typeof readInbox>;
  try {
    d = readInbox(person);
  } catch {
    return null;
  }
  const t = d.manager ? getTask(d.manager) : undefined;
  const on = autoOf(person).on;
  if (!t || !on || t.status === 'archived' || (person !== null && t.owner !== person)) return null;
  const fn = (aiCost: number, now: number) => managerStats(t, d, on, aiCost, now);
  return Object.assign(fn, { task: { id: t.id } });
}
