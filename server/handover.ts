// Hand a task or Bot over on a shared Taskdesk. Two clicks of two people: the owner offers it and only the recipient's
// own click takes it. Then it runs as their Linux user with their accounts, connectors and logins; the old owner's
// approvals end and scheduled jobs pause for review. Never an agent: a text an agent reads must not transfer ownership.
import fs from 'node:fs';
import path from 'node:path';
import type { Ctx } from './ctx.ts';
import { addEvent, getEvents, getTask, listTasks, patchEvent, updateTask, type Task } from './store.ts';
import { getPerson, isMultiplayer } from './people.ts';
import { dropMcpToken, insideHome, isAdmin, personHome } from './authz.ts';
import { listPlaces } from './places.ts';
import { MAC_PLACE } from './macplace.ts';
import { activity, byOf } from './activity.ts';
import { isPlacing, isRunning } from './runner.ts';
import { botTitle } from './bots.ts';
import { notifyPersonTask } from './push.ts';
import { endTaskApprovals } from './taskapprovals.ts';
import { moveCardTodos } from './issues.ts';
import { killTaskTerminals } from './terminal.ts';
import { stopTaskDevServers } from './devservers.ts';
import { stopRunAs, unitForTask } from './runas.ts';
import { TAKEOVER_NO, TAKEOVER_YES } from '../web/takeover.ts';

type Fail = { error: string; status: number };
const fail = (status: number, error: string): Fail => ({ status, error });
/** Only a person's own click (the app, the phone): no agent, also not one acting for the person. */
const byHand = (ctx: Ctx) => ctx.actor.kind === 'person' && !ctx.via;
/** The recipient's own click, or an agent of one of the recipient's own tasks in a turn their own message started (they
 *  asked it to take the offer). Teammates may write in each other's tasks, so a turn a teammate's message, a card of
 *  another task, a reminder or a scheduled run started never takes an offer: else a teammate could offer a task and
 *  then ask the recipient's agent to take it. An offer still needs the owner's own click; and the moved task runs
 *  nothing of the old owner's by itself (jobs pause, a reminder's follow-up ends). */
const byRecipient = (ctx: Ctx, to: string) => ctx.person === to && (byHand(ctx) || recipientsTurn(ctx, to));
function recipientsTurn(ctx: Ctx, to: string): boolean {
  const a = ctx.actor;
  if (a.kind !== 'agent' || a.person !== to) return false;
  const caller = getTask(a.taskId);
  if (!caller || caller.owner !== to || caller.channel) return false;
  // The message that started the caller's current turn: its newest message that is not hidden. Taskdesk's own resume
  // note after a limit, sign-in or provider switch gives no new work: the message before it started that turn.
  const last = getEvents(caller.id).findLast((e) => e.kind === 'user' && !e.hidden && !(e.by === 'system' && e.resume));
  return !!last && last.kind === 'user' && last.by === 'person' && (last.person ?? caller.owner) === to;
}

/** The owner offers the task to `to` (any server person; for a Bot, someone on its team), or takes the offer back. */
export function handoverOffer(ctx: Ctx, task: Task, to: string): { offered: string | null } | Fail {
  if (!isMultiplayer() || !task.owner) return fail(400, 'Only a chat on a shared Taskdesk can be handed over.');
  if (!byHand(ctx)) return fail(403, 'Only a person’s own click can hand a chat over, never an agent.');
  if (ctx.person !== task.owner && !(task.bot && isAdmin(ctx))) return fail(403, 'Only the chat\'s owner can hand it over.');
  if (task.incognito || task.channel) return fail(400, 'This chat cannot be handed over.');
  if (to === task.owner) {
    const was = task.ownerOffer;
    if (was?.taken && !task.bot) return fail(409, 'The recipient accepted this handover; it will move when the current turn ends.');
    if (was) {
      updateTask(task.id, { ownerOffer: null });
      syncOfferCard(task.id);
      activity(task.id, 'schedule', `Handover to ${getPerson(was.to)?.name ?? was.to} taken back`, { by: byOf(ctx, task.id) });
    }
    return { offered: null };
  }
  if (task.ownerOffer?.taken && !task.bot) return fail(409, 'The recipient accepted this handover; it will move when the current turn ends.');
  const p = getPerson(to);
  if (!p) return fail(400, `No person "${to}" on this Taskdesk.`);
  if (task.bot && !task.bot.team?.includes(to)) return fail(400, `Put ${p.name} on its team first: they take the Bot over from there.`);
  if (task.ownerOffer?.to === to) return { offered: to };
  updateTask(task.id, { ownerOffer: { to, from: task.owner, at: Date.now() } });
  const from = getPerson(task.owner)?.name ?? task.owner;
  activity(task.id, 'schedule', `Offered to ${p.name}: it is theirs once they take it over`, { by: byOf(ctx, task.id) });
  syncOfferCard(task.id);
  const subject = task.bot ? botTitle(task.bot) : task.title || 'chat';
  const kind = task.bot ? 'Bot' : 'chat';
  void notifyPersonTask(to, task.id, `Take over ${subject}?`, `${from} hands this ${kind} over to you. Open its chat to take it over or say no.`).catch(() => {});
  return { offered: to };
}

/** The person it was offered to (or the owner) says no: the offer ends. */
export function declineHandover(ctx: Ctx, task: Task): { declined: true } | Fail {
  const o = task.ownerOffer;
  if (!o) return fail(400, 'This chat is not offered to anyone.');
  if (!(byRecipient(ctx, o.to) || (byHand(ctx) && ctx.person === task.owner))) return fail(403, 'Only the recipient can decline the handover; the owner can take it back.');
  updateTask(task.id, { ownerOffer: null });
  syncOfferCard(task.id);
  activity(task.id, 'schedule', `${getPerson(ctx.person!)?.name ?? ctx.person} said no to the handover`, { by: byOf(ctx, task.id) });
  return { declined: true };
}

/** Where the folder goes: the same path in the new owner's home when it is there, else their home. */
export function handoverCwd(cwd: string, from: string, to: string): string {
  const a = getPerson(from);
  const b = getPerson(to);
  if (!b) return cwd;
  const home = personHome(b);
  if (!a || !insideHome(a, cwd)) return home;
  const there = path.join(home, path.relative(personHome(a), cwd));
  try {
    return fs.statSync(there).isDirectory() ? there : home;
  } catch {
    return home;
  }
}

/** The person it was offered to takes it: from now on it is theirs. */
export function takeHandover(ctx: Ctx, task: Task): { owner: string; cwd: string; tasks: number; later: number; waits: boolean } | Fail {
  const o = task.ownerOffer;
  if (!o || !task.owner) return fail(400, 'This chat is not offered to anyone.');
  if (!byRecipient(ctx, o.to)) return fail(403, 'Only the person it was offered to (or their own agent) takes it over.');
  if (o.from !== task.owner) {
    updateTask(task.id, { ownerOffer: null });
    syncOfferCard(task.id);
    return fail(409, 'The offer is out of date: the chat changed owners since.');
  }
  if (task.bot && !task.bot.team?.includes(o.to)) {
    updateTask(task.id, { ownerOffer: null });
    syncOfferCard(task.id);
    return fail(409, 'The offer is out of date: you are no longer on the Bot’s team.');
  }
  // It works now: the click counts, and it moves when its turn ends (afterTurnHandover).
  if (task.busy || isRunning(task.id) || isPlacing(task.id)) {
    updateTask(task.id, { ownerOffer: { ...o, taken: true, ...(task.bot ? { bot: true } : {}) } });
    syncOfferCard(task.id);
    activity(task.id, 'schedule', `${getPerson(o.to)?.name ?? o.to} takes it over: it moves when this turn ends`, { by: byOf(ctx, task.id) });
    return { owner: o.to, cwd: task.cwd, tasks: 0, later: 0, waits: true };
  }
  const moved = task.bot
    ? moveBot(task, task.owner, o.to, ctx)
    : { owner: o.to, cwd: moveWithSides(task, task.owner, o.to, ctx), tasks: 0, later: 0 };
  return { ...moved, waits: false };
}

/** The Bot and the open tasks it started for the old owner go to the new owner. */
function moveBot(task: Task, from: string, to: string, ctx: Ctx | null): { owner: string; cwd: string; tasks: number; later: number } {
  const cwd = moveTask(task, from, to, ctx);
  // Bot side: the new owner leaves its team, the old owner leaves it, a manager of theirs is the new owner.
  const now = getTask(task.id)!;
  const team = (now.bot!.team ?? []).filter((p) => p !== to && p !== from);
  const bot = { ...now.bot!, ...(team.length ? { team } : {}) };
  if (!team.length) {
    delete bot.team;
    delete bot.notify;
  }
  if (bot.manager === to || bot.manager === from || (bot.manager && !team.includes(bot.manager))) delete bot.manager;
  updateTask(task.id, { bot });
  syncOfferCard(task.id);
  // The open tasks the Bot started for the old owner go along, and the tasks those started; one that works now moves when its turn ends.
  const children = new Map<string, Task[]>();
  for (const t of listTasks()) {
    const by = t.createdBy;
    if (!by || by.kind === 'person') continue;
    const list = children.get(by.taskId);
    if (list) list.push(t);
    else children.set(by.taskId, [t]);
  }
  let moved = 0;
  let later = 0;
  const seen = new Set([task.id]);
  const queue = [task.id];
  while (queue.length) {
    const parent = queue.shift()!;
    for (const t of children.get(parent) ?? []) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      if (t.owner !== from) continue;
      queue.push(t.id);
      if (t.status === 'archived') continue;
      if (t.busy || isRunning(t.id)) {
        updateTask(t.id, { ownerOffer: { to, from, at: Date.now(), taken: true } });
        later++;
      } else {
        moveTask(t, from, to, ctx);
        moved++;
      }
    }
  }
  for (const id of seen) if (getTask(id)?.owner === to) moveSides(id, from, to, ctx);
  return { owner: to, cwd, tasks: moved, later };
}

/** After a turn: a task or Bot taken over while it worked moves now. */
export function afterTurnHandover(taskId: string): void {
  const t = getTask(taskId);
  const o = t?.ownerOffer;
  // A turn that still waits for its place (a message sent as this one ended) runs first, as the old owner.
  if (!t || !o?.taken || t.busy || isRunning(taskId) || isPlacing(taskId)) return;
  if (t.owner !== o.from) return void updateTask(taskId, { ownerOffer: null });
  // A task that went along with its Bot moves as it is (also when it is a Bot itself); only the Bot taken itself goes on.
  if (!o.bot || !t.bot) return void moveWithSides(t, o.from, o.to, null);
  // A Bot taken over while it worked: still only to someone on its team (the owner may have changed it since).
  if (!t.bot.team?.includes(o.to)) return void updateTask(taskId, { ownerOffer: null });
  moveBot(t, o.from, o.to, null);
}

function moveWithSides(task: Task, from: string, to: string, ctx: Ctx | null): string {
  const cwd = moveTask(task, from, to, ctx);
  moveSides(task.id, from, to, ctx);
  return cwd;
}

/** The old owner's side chats of a moved task go along, closed ones too (they stay closed): the lists show them only
 *  under their main task, and left behind they would go on as the old owner, with their accounts. One that works now
 *  moves when its turn ends. */
function moveSides(mainId: string, from: string, to: string, ctx: Ctx | null) {
  for (const s of listTasks()) {
    if (s.sideOf !== mainId || s.owner !== from) continue;
    if (s.busy || isRunning(s.id) || isPlacing(s.id)) {
      updateTask(s.id, { ownerOffer: { to, from, at: Date.now(), taken: true } });
      syncOfferCard(s.id);
    } else moveTask(s, from, to, ctx);
  }
}

/** Moves one task to another person: their folder, their user's new sessions; what the old owner approved ends. */
function moveTask(task: Task, from: string, to: string, ctx: Ctx | null): string {
  const oldCwd = task.cwd;
  const cwd = handoverCwd(oldCwd, from, to);
  // A task that waits for the old owner's computer (runner.ts waitForMac): the move ends that wait and nothing else would
  // start a turn, so it comes to the new owner's Needs you (below). The step the old owner's message started does not go
  // on as the new owner unseen.
  const waited = !!task.macWait && task.status !== 'archived';
  // Its scheduled jobs pause: a job or gate set up before (or while the offer waited) never runs as the new owner unseen.
  // The new owner resumes them after a look.
  const at = Date.now();
  const jobs = task.workflow?.jobs;
  // A reminder's follow-up is the old owner's instruction to the agent: like a job, it never runs as the new owner
  // unseen. The reminder stays and brings the task back to Needs you. An archived task comes back to Needs you now:
  // the new owner took it to work on it.
  const followUp = !!task.remindThen?.reply;
  const archived = task.status === 'archived' && !task.bot && !task.sideOf;
  // A place is the old owner's (their Mac): the new owner's turns run here on the server.
  const place = task.place && task.place !== MAC_PLACE && listPlaces(to).some((p) => p.id === task.place) ? task.place : undefined;
  updateTask(task.id, {
    owner: to,
    cwd,
    place,
    macWait: null,
    ownerOffer: null,
    ownerFrom: { person: from, cwd: oldCwd },
    // Sessions live in the old owner's home: the next turn and every scheduled run start new ones.
    sessionId: null,
    lastUuid: null,
    resumeAt: null,
    freshRun: null,
    freshCards: null,
    runOn: null,
    accountPin: null,
    // A relay snapshot holds the old sessions' connector token (runner.ts restoreMcpToken): never restored after a move.
    relay: null,
    // A reminder's follow-up was written by or for the old owner: it would start a turn as the new owner unseen. The
    // reminder itself stays (the task only comes back to Needs input).
    remindThen: null,
    ...(jobs?.length ? { workflow: { jobs: jobs.map((j) => (j.paused ? j : { ...j, paused: at })) } } : {}),
    ...(archived ? { status: 'input' as const, pending: 'reply' as const, remindAt: null } : {}),
  });
  // The open to-dos of its done cards go with it to the new owner (a to-do someone else took stays theirs).
  moveCardTodos(task.id, from, to);
  syncOfferCard(task.id);
  // Open cards of a scheduled run point at its session: an answer goes to the task's new session instead.
  for (const e of getEvents(task.id)) if (e.kind === 'ask' && e.freshSession) patchEvent(task.id, e.id, { freshSession: undefined });
  // What the old owner approved for it (logins, cards, protected connectors, SMS codes, the Mac guard) ends now, and
  // their open requests close.
  endTaskApprovals(task.id);
  // The task's connector token (/mcp, /vaultmcp; authz.ts mcpTokenFor) was in the old owner's sessions: a new one is
  // made for the new owner's next turn, so a process of the old owner that kept it can no longer act as the task.
  dropMcpToken(task.id);
  // And what still runs for the task as the old owner ends: a session's unit Claude Code left alive, its rewind unit,
  // the task's terminals and dev servers.
  killTaskTerminals(task.id);
  void stopTaskDevServers(task.id).catch((e) => console.error(String(e)));
  const unit = unitForTask(task.id);
  for (const u of [unit, `${unit}-ctl`]) void stopRunAs(u).catch(() => {});
  const paused = jobs?.some((j) => !j.paused) ? '; its scheduled jobs are paused until they review them' : '';
  const reminder = followUp ? `; ${getPerson(from)?.name ?? from}'s reminder only brings it back to Needs you` : '';
  const agent = ctx?.actor.kind === 'agent' ? ` (asked their agent to)` : '';
  const text = `${getPerson(to)?.name ?? to} took it over from ${getPerson(from)?.name ?? from}${agent}${paused}${reminder}`;
  if (ctx) activity(task.id, 'schedule', text, { by: byOf(ctx, task.id) });
  else activity(task.id, 'schedule', text);
  if (waited) {
    addEvent(task.id, { kind: 'status', text: `This task waited for ${getPerson(from)?.name ?? from}’s computer to connect again, so its last step there stopped. Check where it stopped and continue. Files that were not committed and pushed there are not here.` });
    const now = getTask(task.id);
    if (now?.status === 'working' || (now?.status === 'input' && now.pending === 'error')) updateTask(task.id, { status: 'input', pending: 'stopped' });
  }
  return cwd;
}

/** The card of a takeover offer in the task's chat (proposal kind "takeover", only the person it is offered to sees it,
 *  web/takeover.ts): one open card while the offer stands, closed once it ends (taken, declined, taken back, the
 *  recipient left the Bot's team, the Bot ended, or its owner changed). Its buttons are answered by `answerTakeover`.
 *  Call it after every change of `ownerOffer`. */
export function syncOfferCard(taskId: string): void {
  const t = getTask(taskId);
  const o = t?.ownerOffer && !t.ownerOffer.taken ? t.ownerOffer : null;
  let open = false;
  for (const e of getEvents(taskId)) {
    if (e.kind !== 'ask' || e.proposal?.kind !== 'takeover' || e.answered || e.closed) continue;
    if (o && e.proposal.to === o.to && e.proposal.from === o.from && !open) open = true;
    else patchEvent(taskId, e.id, { answered: true, closed: o ? 'The offer changed.' : t?.owner === (e.proposal as { to: string }).to ? 'Taken over.' : 'The offer ended.' });
  }
  if (!o || open || !t) return;
  const from = getPerson(o.from)?.name ?? o.from;
  const subject = t.bot ? botTitle(t.bot) : t.title || 'task';
  const context = t.bot
    ? `It then runs as you, with your accounts and logins; its cards, approvals and to-dos come to you, and ${from} leaves it. Follow-ups of its reminders end, and its routines pause until you resume them.`
    : `It keeps this conversation, but its next turn runs as you, with your accounts and logins. Its prior approvals and the follow-ups of its reminders end, and scheduled jobs pause until you review them.`;
  addEvent(taskId, {
    kind: 'ask',
    question: `Take over ${subject}?`,
    context,
    options: [
      { label: 'Take it over', reply: TAKEOVER_YES },
      { label: 'No', reply: TAKEOVER_NO },
    ],
    links: [],
    commands: [],
    proposal: { kind: 'takeover', to: o.to, from: o.from },
  });
}

/** The person's click on the takeover card: Take it over or No (their own click, never an agent). */
export function answerTakeover(ctx: Ctx, task: Task, cardId: string, choice: string): { status: number; body: unknown } {
  // Answered by the button (not "no longer needed"): marked first, so syncOfferCard leaves it as it is.
  patchEvent(task.id, cardId, { answered: true });
  const r = choice === TAKEOVER_YES ? takeHandover(ctx, task) : declineHandover(ctx, task);
  if ('error' in r) {
    if (getTask(task.id)?.ownerOffer) patchEvent(task.id, cardId, { answered: false });
    return { status: r.status, body: { error: r.error } };
  }
  return { status: 200, body: { ok: true, ...r } };
}
