import { metrics } from '../goaltypes.ts';
import { changeMetric, trackingJob } from '../botgoal.ts';
// Tasks: the list, a new task, and everything done to one task (reply, cards, model, place, archive, terminals, …).
import { closeStack, pickCard, undoCard } from '../stackflow.ts';
import path from 'node:path';
import { claudeOptions, parseTraits, triggerDetail, type OptionDescriptor, type Traits } from '../../web/modeloptions.ts';
import { projectChats } from '../projectcontext.ts';
import { pinsAfter } from '../../web/pins.ts';
import { tailParam } from '../../web/chattail.ts';
import { promptTitle } from '../firsttitle.ts';
import { isAuto, ROUTE_MODES, ROUTE_START, type RouteMode } from '../modelroute.ts';
import { dropStaleGrants } from '../vaultmcp.ts';
import { cardTodoFields, getTodo } from '../todos.ts';
import { issueForTask, issueOfCard, startedByAgent } from '../issues.ts';
import { sideChatNote, todoTaskPrompt } from '../prompts.ts';
import fs from 'node:fs';
import { answerOffer, buildReport, getStored, mask, previewOf, reportRepo, reportUrl, saveStored, sendReport, SUPPORT_EMAIL, type BuildInput, type ClientInfo, type Report } from '../bugreport.ts';
import { githubReportPrompt } from '../prompts.ts';
import type { Router } from './router.ts';
import { expandHome, json, jsonCached, jsonCachedBy, jsonVersioned, readBody, route } from './router.ts';
import { archiveCounts, archivePage, archiveQuery, listOf, slimTask } from '../tasklist.ts';
import { modelFor } from './accounts.ts';
import { listAccounts } from '../accounts.ts';
import { folders, gitInfoAs } from './system.ts';
import { FileError, allFiles, changesOf, grepFiles, readPath, writePath } from '../taskfiles.ts';
import { jobZone, personZone, timeLabel, zoneOrNull } from '../cronzone.ts';
import { askSmall, nextCron, stateFileOf, cancelQueued, runJobNow, sendNow, setTaskRouteMode, forkAt, handoverNote, laterTitle, renameForLater, rewind, rewindPreview, retryVoiceMessage, cancelVoiceMessage, goOnAfterMove, send, startHeld, stop, takeUnread, isRunning, summarize, transcript, HANDOVER_CHARS, backOf } from '../runner.ts';
import { ownerName } from '../tools.ts';
import { baseIdOf, elsewhereProblem, engineOf, getProvider, runsElsewhere, inferProvider, listProviders, providerModels, providerStatus, label as modelLabel } from '../providers.ts';
import { hubName, isServer } from '../mode.ts';
import { can as engineCan, unsupported } from '../engines.ts';
import { autoStart, defaultProvider, looksReady, subscriptionOf } from '../modelready.ts';
import { afterCardCommand, explainText, withNote } from '../asks.ts';
import { askOnCard } from '../cardqaflow.ts';
import { approveCardCommand, autoBy, log as logMac, macAuto, setMacAuto, setMacNotify } from '../macchannel.ts';
import { addEvent, copyEvents, createTask, eventsPage, eventsSince, eventsVersion, getEvents, getTask, listTasks, tasksFor, tasksVersion, patchEvent, updateTask, deleteTask, type ChatEvent, type Command, type CreatedBy, type Task } from '../store.ts';
import { isEmoji, toggleReaction, reactTarget } from '../../web/reactions.ts';
import { issueKeys, linearIssues } from '../linear.ts';
import { phonePanel } from '../phonepanel.ts';
import { shellBlock } from '../phoneterminal.ts';
import { openTerminal, phoneSession, phoneIO, plainTail } from '../terminal.ts';
import { botsShown, currentPerson, getSettings, noteGitFolder, saveSettings, userName } from '../settings.ts';
import { getPlace, isRemote, listPlaces } from '../places.ts';
import { AUTO, choosePlace } from '../auto.ts';
import { byAgent, type Ctx } from '../ctx.ts';
import { actorPerson, can, ctxPerson, deniedMessage, dropMcpToken, insideHome, isAdmin, personHome, trackTerminal, type Action } from '../authz.ts';
import { getPerson, isMultiplayer, type Person } from '../people.ts';
import { eventsToMarkdown, exportDisposition } from '../../web/exportmd.ts';
import type { ChatEvent as WebChatEvent } from '../../web/api.ts';
import { purgeBox, purgeTaskTmp, runAs, stopRunAs, tmpKeyForTask, unitForTask, wrapperHasTaskTmp } from '../runas.ts';
import { boxFor, incognitoAvailable, incognitoEngineProblem, INCOGNITO_ONLY_HERE } from '../incognito.ts';
import { keepSeparate, keepTogether, mergeMessage, proposeMacMove } from '../streams.ts';
import { MAC_PLACE, macAgentProblem } from '../macplace.ts';
import { AUTO_FOLDER, aboutFolder, defaultFolderOf, facts, makeRepo, mergeFolderCandidates, projectsRoot, promptFolders, readChoice, rules, within, type Candidate, type FolderChoice } from '../folderpick.ts';
import os from 'node:os';
import { CHAT_WINDOW, FULL_WINDOW, compactWindow } from '../env.ts';
import { SLASH_OUT, slashOutput, type SlashData, type SlashOutName } from '../slashout.ts';
import { costOf, flushUsage, loadRows } from '../usagelog.ts';
import { planOf } from '../../web/plan.ts';
import { activity, byOf, refOf } from '../activity.ts';
import { addJob, checkCron, normalizeCron } from '../addjob.ts';
import { botDirOf } from '../../web/botdir.ts';
import { botFrom, botTitle, LEVELS, raisesBudget, type Bot } from '../bots.ts';
import { applyWork, sortWork } from '../worklist.ts';
import { answerTakeover, declineHandover, handoverOffer, syncOfferCard, takeHandover } from '../handover.ts';
import { remindAtOf } from '../../web/when.ts';
import { priorityFor, priorityLeft } from '../../web/priority.ts';
import { claimVoice, joinVoice, voiceOf, voiceResult, voiceTask, type VoiceRef } from '../voice.ts';
import { claudeCodeReply } from '../movedsignin.ts';
import { clip } from '../../web/imagerefs.ts';
import { foldEventsForWire, foldSliceForWire, itemOptsOf, withItems } from '../../shared/items/chatitem.ts';

/** What a request to /api/tasks/<id>/<action> does, for authz.ts. */
/** A reminder time for an activity row: "Mon 21 Nov, 09:00", in the time zone of the app that set it (`tz`), else
 *  the server's. */
export const remindLabel = (at: number, tz?: unknown): string => timeLabel(at, tz);

/**
 * When a reminder fires and what it does then, from a request: `until` (ms), or `at` (text, remindAtOf), with an
 * optional `reply` for the agent; or a "remind" step of the latest done card (`step`), or a "remind" option of a
 * question card (`askId` + `option`), whose `at` counts from now and whose `reply` goes to the agent when it is due.
 */
export function resolveRemind(task: Task, body: Record<string, unknown>, now = Date.now()): { until: number; then: Task['remindThen']; title?: string } | { error: string } {
  const events = () => getEvents(task.id);
  let at: unknown = body.until ?? body.at;
  let reply = typeof body.reply === 'string' ? body.reply.trim() : '';
  let title = typeof body.title === 'string' ? body.title.trim() : '';
  let askId: string | undefined;
  if (body.step !== undefined) {
    const done = [...events()].reverse().find((e): e is Extract<ChatEvent, { kind: 'done' }> => e.kind === 'done');
    const step = done?.nextSteps?.[Number(body.step)];
    if (!step || step.kind !== 'remind') return { error: 'No such reminder on the done card.' };
    at = step.at;
    reply = step.reply?.trim() ?? '';
    title = step.title?.trim() ?? '';
  } else if (typeof body.askId === 'string' && body.option !== undefined) {
    const ask = events().find((e): e is AskEv => e.kind === 'ask' && e.id === body.askId);
    const opt = ask?.options[Number(body.option)];
    if (!ask || !opt || opt.kind !== 'remind') return { error: 'No such reminder on this card.' };
    if (ask.answered) return { error: 'This card was already answered.' };
    at = opt.at;
    reply = opt.reply?.trim() ?? '';
    title = opt.title?.trim() ?? '';
    askId = ask.id;
  }
  // Words ("tomorrow 9:00", "mon 9am") are a wall-clock time of the person who clicks: the app reads them in its own
  // time zone and sends that `until`, so keep it; else they are read in the click's zone or the person's saved zone.
  // Relative and ISO times mean the same everywhere and count from the click, so the server reads those itself.
  // The iPhone sends `until: 0` for words it cannot read itself (RemindTime.of): that is a click without one too.
  const clicked = Number(body.until);
  const until = typeof at === 'string' && !/^\d+$/.test(at.trim())
    ? remindAtOf(at, now, {
        timeZone: zoneOrNull(body.tz) ?? personZone(task.owner),
        clickedAt: body.until !== undefined && Number.isFinite(clicked) && clicked > 0 ? clicked : undefined,
      })
    : Number(at);
  if (until === null || !Number.isFinite(until) || until <= now) return { error: 'Pick a time in the future.' };
  return { until, then: reply ? { reply, ...(askId ? { askId } : {}) } : null, ...(title ? { title: clip(title, 90) } : {}) };
}

/**
 * Hides the task until `until` (Reminders), then it comes back; `then`: the agent goes on with its reply. The title
 * becomes why the task waits (the reminder's `title`, else laterTitle writes one), so Later reads as a list of reasons.
 * A workflow task stays clean: a reminder with follow-up work goes into a task of its own (splitReminder).
 */
async function remindTask(ctx: Ctx, task: Task, until: number, then: Task['remindThen'], title?: string, tz?: unknown): Promise<{ newTaskId?: string; error?: string }> {
  tz = zoneOrNull(tz) ?? personZone(task.owner);
  if (task.workflow?.jobs?.length && then?.reply) return splitReminder(ctx, task, until, then, title, tz);
  // Who set a follow-up: fireReminders names them (a teammate in a Bot's thread, or the person before a handover).
  updateTask(task.id, { remindAt: until, remindThen: then ? { ...then, ...(ctx.person ? { by: ctx.person } : {}) } : null, status: task.status === 'archived' ? 'input' : task.status });
  activity(task.id, 'remind', `Reminder set for ${remindLabel(until, tz)}${then ? ', then the agent goes on' : ''}`, { by: byOf(ctx, task.id) });
  if (title) renameForLater(task.id, title);
  else void laterTitle(task.id, then?.reply);
  return {};
}

/** The provider and model for a task started from `task` (a split, a reminder, a side chat): the same as far as it
 *  still exists. A part of an automatic task is automatic too: the router picks for it. */
async function sameModel(task: Task): Promise<{ want: string; routed: boolean; model: string } | { error: string }> {
  const want = listProviders().some((x) => x.id === (task.provider ?? 'claude')) ? (task.provider ?? 'claude') : defaultProvider(task.owner ?? currentPerson()).provider;
  const routed = !!task.route && subscriptionOf(getProvider(want), task.owner ?? currentPerson());
  const model = routed ? (getProvider(want).kind === 'claude' ? ROUTE_START : '') : await modelFor(getProvider(want), want === (task.provider ?? 'claude') ? task.model : undefined);
  if (model === null) return { error: `Pick a model for ${getProvider(want).name} first.` };
  return { want, routed, model };
}

/**
 * A side chat (web/sidechats.ts): a session of its own in the same folder that shows as a tab of the main task, not
 * as a row of its own in the lists. A side chat of a side chat belongs to the same main task. With a `brief` its agent
 * starts on it at once; without one (the person's "+") it waits for the first message.
 */
export async function openSideChat(ctx: Ctx, task: Task, p: { title?: string; brief?: string }): Promise<{ newTaskId: string } | { error: string }> {
  const main = (task.sideOf && getTask(task.sideOf)) || task;
  if (main.channel || main.incognito) return { error: 'Only a normal chat has side chats (not an incognito chat or a chat of the Inbox or WhatsApp).' };
  if (!fs.existsSync(main.cwd)) return { error: 'The folder of this chat does not exist any more.' };
  const m = await sameModel(main);
  if ('error' in m) return m;
  const brief = p.brief?.trim() ?? '';
  const count = listTasks().filter((t) => t.sideOf === main.id).length;
  const title = p.title?.trim().slice(0, 90) || (brief ? '' : `Side chat ${count + 1}`);
  const next = createTask({ prompt: brief, cwd: main.cwd, provider: m.want, model: m.model, title, place: main.place, sideOf: main.id, ...(m.routed ? { route: { pick: 'pending' } as const } : {}), ...origin(ctx, main.owner) });
  // The agent hears what it is with its first message, also when the person writes that one.
  // It starts empty on screen, but its agent gets the main chat's conversation so far (as a task moved to a new session).
  updateTask(next.id, { notes: [sideChatNote(main, transcript(main.id, HANDOVER_CHARS))] });
  if (brief) {
    void sendAs(ctx, next.id, brief, 'continue');
    void summarize(next.id);
  } else updateTask(next.id, { status: 'input', pending: null });
  activity(main.id, 'split', 'Side chat opened', { ref: refOf(next.id) });
  return { newTaskId: next.id };
}

/**
 * An empty side chat's first message is its text, like a new task's (firsttitle.ts): the placeholder "Side chat N"
 * becomes the start of the message, then `summarize` names it. A title given at opening stays.
 */
function sideFirstMessage(task: Task, typed: string, voiceId?: string) {
  if (!task.sideOf || task.prompt || task.title === VOICE_TITLE) return;
  const placeholder = /^Side chat \d+$/.test(task.title);
  updateTask(task.id, { prompt: typed, ...(placeholder ? { title: typed ? promptTitle(typed) : VOICE_TITLE } : {}) });
  void (voiceId ? voicePrompt(task.id, typed, voiceId) : Promise.resolve()).then(() => summarize(task.id));
}

/** Archive and Merge put a task's open side chats away with it. Bringing them back is `updateTask`'s: it does it
 *  whenever the main task leaves Archive. */
export function archiveSideChats(main: Task) {
  for (const s of listTasks()) {
    if (s.sideOf !== main.id || s.status === 'archived') continue;
    stop(s.id);
    updateTask(s.id, { status: 'archived', pending: null, remindAt: null });
  }
}

/** The first message of a task split off for a reminder: the follow-up, where it comes from, and its due time. */
export function reminderPrompt(from: Pick<Task, 'id' | 'title' | 'brief'>, reply: string, until: number, tz?: unknown): string {
  return `${reply}

(A reminder for ${remindLabel(until, tz)}, split off from the Taskdesk scheduled chat “${from.title}” (${from.id}) so that the scheduled chat keeps only its recurring runs.${from.brief ? ` That chat's goal: ${from.brief}` : ''} Its chat has the background: read it with the Taskdesk API (api GET /api/tasks/${from.id}/events) when this message is not enough.)`;
}

/**
 * A reminder with follow-up work on a workflow task: the work goes into a task of its own, in the same folder for the
 * same person, that waits in Later until `until` and then starts with the follow-up as its first message. The
 * workflow task goes on with its runs and is not hidden; a remind option of one of its cards counts as answered.
 */
async function splitReminder(ctx: Ctx, task: Task, until: number, then: NonNullable<Task['remindThen']>, title?: string, tz?: unknown): Promise<{ newTaskId?: string; error?: string }> {
  if (!fs.existsSync(task.cwd)) return { error: 'The folder of this chat does not exist any more.' };
  const m = await sameModel(task);
  if ('error' in m) return m;
  const { want, routed, model } = m;
  const prompt = reminderPrompt(task, then.reply, until, tz);
  // The same reminder (same follow-up, same time) that still waits is the one the person asked for: no second task.
  const twin = listTasks().find((t) => t.parentTaskId === task.id && t.status === 'input' && t.remindAt === until && t.remindThen?.reply === prompt);
  if (twin) {
    if (then.askId) patchEvent(task.id, then.askId, { answered: true });
    return { newTaskId: twin.id };
  }
  const next = createTask({ prompt, cwd: task.cwd, provider: want, model, title: title || then.reply.split('\n')[0].slice(0, 80), place: task.place, parentTaskId: task.id, ...(routed ? { route: { pick: 'pending' } as const } : {}), ...origin(ctx, task.owner) });
  // No turn now: it waits in Later, and when it is due its first message starts the session (fireReminders).
  updateTask(next.id, { status: 'input', pending: null, remindAt: until, remindThen: { reply: prompt, ...(ctx.person ? { by: ctx.person } : {}) } });
  if (then.askId) patchEvent(task.id, then.askId, { answered: true });
  activity(next.id, 'remind', `Reminder set for ${remindLabel(until, tz)}, then the agent starts`, { by: byOf(ctx, task.id) });
  activity(task.id, 'split', `Reminder for ${remindLabel(until, tz)} split off`, { ref: refOf(next.id) });
  activity(next.id, 'split', 'Split off from', { ref: refOf(task.id) });
  if (!title) void laterTitle(next.id, then.reply);
  return { newTaskId: next.id };
}

/** What a slash command's result needs to know of a task (slashout.ts). */
async function slashData(task: Task, name: SlashOutName): Promise<SlashData> {
  const provided = getProvider(task.provider);
  const reported = task.reportedContext?.provider === provided.id ? task.reportedContext : undefined;
  const nativeClaude = engineOf(provided) === 'claude';
  const window = task.contextWindow ?? (task.channel === 'whatsapp' ? CHAT_WINDOW : getSettings(task.owner ?? currentPerson()).fullContext ? FULL_WINDOW : (compactWindow() ?? 400_000));
  const evs = getEvents(task.id);
  const d: SlashData = {
    title: task.title,
    provider: task.provider ?? 'claude',
    model: task.model || 'default',
    place: getPlace(task.place, task.owner ?? currentPerson()).name,
    folder: task.cwd,
    sessionId: task.sessionId ?? null,
    account: task.account ?? null,
    contextUsed: reported?.used ?? (nativeClaude ? task.contextUsed : undefined),
    window: reported?.capacity ?? (nativeClaude ? window : 0),
    reportedWindow: !nativeClaude,
    compactions: evs.filter((e) => e.kind === 'compact' && !e.hidden).map((e) => ({ at: e.at, before: (e as { before: number }).before, after: (e as { after?: number }).after })),
  };
  if (name === 'status' && !task.incognito) {
    const g = await gitInfoAs(task.owner ? getPerson(task.owner) : undefined, task.cwd).catch(() => null);
    if (g?.branch) d.branch = { name: g.branch, changed: g.changed, ahead: g.ahead };
  }
  if (name === 'usage') {
    if ((task.provider ?? 'claude') === 'claude') {
      const list = await listAccounts().catch(() => []);
      const a = list.find((x) => task.account && (x.email === task.account || String(x.n) === task.account)) ?? list.find((x) => x.active) ?? null;
      d.limits = a ? { email: a.email, plan: a.plan || undefined, fiveHour: a.usage?.fiveHour ?? null, sevenDay: a.usage?.sevenDay ?? null, noFiveHour: a.usage?.noFiveHour } : null;
    } else {
      const st = await providerStatus(provided, task.owner ?? currentPerson()).catch(() => null);
      if (st?.usage?.length) {
        const w5 = st.usage.find((u) => u.window === '5h') ?? st.usage.find((u) => u.window === 'day') ?? null;
        const w7 = st.usage.find((u) => u.window === 'week') ?? st.usage.find((u) => u.window === 'month') ?? null;
        d.limits = {
          email: st.email || provided.name,
          plan: provided.name,
          fiveHour: w5 ? { pct: w5.pct, resetsAt: w5.resetsAt } : null,
          sevenDay: w7 ? { pct: w7.pct, resetsAt: w7.resetsAt } : null,
          noFiveHour: !w5,
        };
      }
    }
    flushUsage(false);
    const mine = loadRows(task.createdAt).filter((r) => r.task === task.id);
    d.spend = mine.reduce((s, r) => ({ cost: s.cost + costOf(r), input: s.input + r.i, output: s.output + r.o, cacheRead: s.cacheRead + r.cr, cacheWrite: s.cacheWrite + r.cw, calls: s.calls + 1 }), { cost: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0 });
  }
  if (name === 'todos') d.steps = planOf(evs as never) ?? null;
  if (name === 'agents') d.subagents = task.subagents ?? [];
  return d;
}

/** Requests that start or feed a turn of the task (a message, an answer, a next step, a resume): refused while a task
 *  taken over waits to move, since they would run in the old owner's session. Stop and the takeover itself pass. */
const TURN_ACTIONS = new Set(['reply', 'next', 'explain', 'stack-ask', 'stack-pick', 'slash', 'compact', 'send-now', 'resume', 'start-now', 'voice-retry', 'voice-cancel', 'side', 'work', 'run-job']);

function actionOf(method: string, action: string | undefined, body: Record<string, unknown>): Action | null {
  // A slash command's result in the chat (/context, /status, …): it adds a row to the chat, like a message.
  if (action === 'slash') return 'reply';
  // "Transcribe again" on a failed voice message: like a reply (the agent gets its text).
  if (action === 'voice-retry' && method === 'POST') return 'reply';
  // Cancel on a voice message still transcribing: like a reply too (the agent gets the audio's path).
  if (action === 'voice-cancel' && method === 'POST') return 'reply';
  // The folder's files and changes (side pane): they live in the owner's home, so the owner's alone, like the terminal.
  if (action === 'files' || action === 'changes' || action === 'file') return 'terminal';
  if (method === 'GET') return action === 'events' || action === 'export.md' || action === 'panel' || action === 'info' || action === 'bot' || action === 'work' ? 'read' : action === 'linear' ? 'linear' : null;
  switch (action) {
    case 'phone-terminal':
    case 'phone-terminal-input':
    case 'phone-terminal-read':
      return 'terminal';
    case 'card-command':
      return 'command';
    case 'reply':
      return typeof body.askId === 'string' ? 'answer' : 'reply';
    case 'next':
    case 'todo':
    case 'model':
    case 'place':
    case 'brief':
    case 'archive':
    case 'unarchive':
    case 'remind':
    case 'stop':
    case 'resume':
      return action;
    case 'start-now': // a task that waits for room starts on this server: like resume
      return 'resume';
    case 'retitle': // a new name for the task: what Rename may do
      return 'rename';
    case 'rename':
    case 'delete':
    case 'command':
    case 'terminal':
    case 'open-claude':
      return action;
    case 'pin': // pinned in the sidebar: each person's own view, so everyone who may read the task may pin it
    case 'seen': // read or unread for the person who asks: their own view too
      return 'read';
    case 'side': // a side chat: a new session in the task, like a message into it
      return 'reply';
    case 'priority': // how the task reaches its person (pinned, pop-up, push): like a reminder
      return 'remind';
    case 'traits': // the model's options (reasoning, speed, …): like a model change
    case 'route-mode': // Automatic's mode for this task (Economy, Balanced, Quality): like a model change
    case 'context': // the task's context window: like a model change
    case 'compact': // compacting the session: a message into it
    case 'clear': // a new conversation (/clear): like a model change
      return 'model';
    case 'restore': // undo: puts back status and reminder, like unarchive
      return 'unarchive';
    case 'unremind':
      return 'remind';
    case 'rewind':
    case 'rewind-preview':
    case 'fork':
      return 'rewind';
    case 'react': // an emoji on a message: whoever may write in the thread
    case 'cancel-queued':
    case 'send-now':
    case 'explain':
    case 'stack-ask': // a question on a stack card (cardqa.ts): like a question on a card's option
      return 'reply';
    case 'stack-pick': // a decision on a card of a decision stack (stackflow.ts): like answering a card
    case 'stack-undo':
    case 'stack-close':
      return 'answer';
    case 'unschedule':
    case 'resume-job':
    case 'pause-job':
    case 'run-job':
    case 'schedule-title':
    case 'schedule-time':
    case 'name-job':
    case 'move-job':
    case 'bot': // a Bot's settings: like its schedule
      return 'schedule';
    case 'work': // a Bot's work list: whoever may write in its thread (owner, team, its own agent)
      return 'reply';
    case 'take-bot': // the person a task or Bot is offered to takes it over (or says no): checked in the handler
    case 'handover': // a task's owner offers it to someone; handover.ts checks the person's own click
      return 'reply';
    default:
      return null;
  }
}

/**
 * A person's message to a task. Multiplayer: the event records who wrote it (`by: 'person'`, `person`), so the chat
 * can say "answered by …"; a message from an agent or the system counts as the task owner's, as before.
 */
export function sendAs(ctx: Ctx, taskId: string, text: string, mode: 'wait' | 'continue', askId?: string, explain?: string, voice?: VoiceRef, hold?: Promise<unknown>) {
  return send(taskId, text, mode, 'person', askId, { person: actorPerson(ctx) ?? null, explain, ...(voice ? { voice } : {}), ...(hold ? { hold } : {}) });
}

/** `voiceText`: dictated text sent before it was ready (the reply box's Send while transcribing); shown as a plain
 *  message, no audio. */
const asText = (v: VoiceRef | null, on: boolean): VoiceRef | null => (v && on ? { ...v, asText: true } : v);

const found0 = (taskId: string, askId: string) => getEvents(taskId).find((e): e is AskEv => e.id === askId && e.kind === 'ask');

/** Multiplayer: who a new task belongs to and who started it (a person, or the agent of a task). Single-user:
 *  nothing (the task stays as before). */
export function origin(ctx: Ctx, owner = ctx.person ?? undefined): { owner?: string; createdBy?: CreatedBy } {
  if (!owner) return {};
  const person = actorPerson(ctx);
  if (person) return { owner, createdBy: { kind: 'person', person } };
  if (ctx.actor.kind === 'agent') return { owner, createdBy: { kind: 'agent', taskId: ctx.actor.taskId } };
  return { owner };
}

/** Check the selected people and keep the owner implicit in the Bot's access settings. */
function normalizeBotPeople(bot: Bot, owner?: string): string | undefined {
  const stranger = [...(bot.team ?? []), ...(bot.manager ? [bot.manager] : [])].find((id) => !getPerson(id));
  if (stranger) return `No person "${stranger}" on this Taskdesk.`;
  if (bot.manager && bot.manager !== owner && !bot.team?.includes(bot.manager)) return 'The manager is the owner or someone on the team.';
  if (bot.team?.length) bot.team = bot.team.filter((id) => id !== owner);
  if (bot.manager === owner) delete bot.manager;
  if (!bot.team?.length) {
    delete bot.team;
    delete bot.notify;
  }
}

/** A terminal for this person (or, single-user, for anyone). */
function track(ctx: Ctx, id: string) {
  trackTerminal(id, ctx.person);
  return id;
}

/** Multiplayer: tasks run on this server only (another place would run with the service's SSH login, not the person's). */
const LOCAL_ONLY = 'On a shared server chats run on this server only.';

/** Move a task to another provider and/or model. The next turn starts a new session on it (with a handover). `back`:
 *  the name of the subscription it goes back to once that has room (a move at a usage limit). */
function setTaskModel(ctx: Ctx, task: Task, provider: string, model: string, back?: string) {
  const p = getProvider(provider);
  // A model picked by hand (or by the task's agent) wins: Automatic routing ends for this task.
  updateTask(task.id, {
    provider: p.id === 'claude' ? undefined : p.id,
    model,
    route: null,
    ...(!isRunning(task.id) ? { liveMessages: engineCan(engineOf(p), 'liveMessages') } : {}),
  });
  activity(task.id, 'provider', `Model: ${modelLabel(p, model)}${back ? `; back to ${back} when it has room` : ''}`, { by: byOf(ctx, task.id) });
}

/** Run a command in the embedded terminal. `card`: the question card it belongs to; the card stays open until all its commands ran. */
function runCommand(ctx: Ctx, taskId: string, cmd: Command, card?: { askId: string; index: number }): string {
  const task = getTask(taskId);
  if (!task) throw new Error('No such chat');
  // Multiplayer: the terminal runs as the task's owner, so ~ is their home and the folder must be in it.
  const owner = task.owner ? getPerson(task.owner) : undefined;
  const want = expandHome(cmd.cwd || task.cwd, owner ? personHome(owner) : undefined);
  return openTerminal({
    cwd: owner && !insideHome(owner, want) ? task.cwd : want,
    taskId,
    command: cmd.command,
    person: !byAgent(ctx),
    onExit: (code, output) => {
      const tail = cmd.secret ? undefined : plainTail(output, 1500);
      addEvent(taskId, { kind: 'command', label: cmd.label, command: cmd.command, exitCode: code, secret: cmd.secret, output: tail, ...card });
      const t = getTask(taskId);
      if (!t || t.status === 'archived') return;
      if (card) {
        const next = afterCardCommand(getEvents(taskId), card.askId, code, userName(task.owner ?? currentPerson()));
        if (next.action === 'answer') void send(taskId, next.text, 'continue', 'system', card.askId);
        // The card still waits for an option: the agent gets the results, but the person's choice decides how it goes on.
        else if (next.action === 'inform') void send(taskId, next.text, 'wait', 'system');
        return;
      }
      if (code !== 0) return;
      const out = cmd.secret ? '(Output not shown: the command takes a secret.)' : `Output (last lines):\n\`\`\`\n${tail?.trim() ?? ''}\n\`\`\``;
      void send(taskId, `${userName(task.owner ?? currentPerson())} ran \`${cmd.command}\` in the terminal. It exited with code 0.\n${out}\nContinue.`, 'continue', 'system');
    },
  });
}


const VOICE_TITLE = 'Voice message';

/** A task started with a voice message: its text (and title) once the transcript is ready. */
async function voicePrompt(taskId: string, typed: string, voiceId: string): Promise<void> {
  const r = await voiceResult(voiceId);
  const t = getTask(taskId);
  if (!t) return;
  const prompt = joinVoice(typed, r.text);
  if (!prompt) return;
  updateTask(taskId, { prompt, ...(t.title === VOICE_TITLE ? { title: promptTitle(prompt) } : {}) });
}

/** Folder "auto": the folder this task is about, or a new project folder (made as the owner). Falls back to the projects root. */
/** The longest the folder or place choice may take: after it the task starts with the fallback, never stays in
 *  "choosing…" (a hung login or model call would leave it in Working without a session). */
const CHOOSE_MS = 60_000;

async function chooseFolder(ctx: Ctx, task: Task, me: Person | undefined): Promise<FolderChoice> {
  const home = me ? personHome(me) : os.homedir();
  const root = projectsRoot(home);
  // The person's default folder (Settings): where a task that names no project goes; else the projects root.
  const fallback = defaultFolderOf(getSettings(task.owner ?? null).defaultFolder, home) ?? root;
  // Only what each folder is about, no titles of earlier tasks there: a folder is picked when the prompt names it,
  // never because earlier tasks there were on a similar topic.
  const discovered = folders(ctx).filter((f) => f.path !== home);
  const candidates: Candidate[] = mergeFolderCandidates(discovered, promptFolders(task.prompt, home))
    .map((f) => ({ path: f.path, recent: f.recent, about: aboutFolder(f.path) }));
  const name = userName(task.owner ?? currentPerson());
  let choice: FolderChoice | null = null;
  try {
    const out = await askSmall(rules(name, root, fallback), `${facts(candidates, root, fallback)}\n\nThe request as ${name} wrote it:\n${clip(task.prompt, 4000)}`, task);
    choice = readChoice(out, candidates, root, undefined, fallback);
  } catch {
    // no answer: the default folder below
  }
  if (!choice) return { cwd: fallback, reason: fallback === root ? 'no folder clearly fits' : 'your default folder' };
  if (choice.create) {
    const asPerson = me
      ? (argv: string[]) =>
          new Promise<boolean>((resolve) => {
            try {
              const child = runAs(me, 'git', argv, { cwd: home });
              child.stdout?.resume();
              child.stderr?.resume();
              child.once('error', () => resolve(false));
              child.once('close', (code) => resolve(code === 0));
            } catch {
              resolve(false);
            }
          })
      : undefined;
    if (!(await makeRepo(choice.cwd, asPerson))) return { cwd: root, reason: `could not make ${choice.cwd}` };
  }
  return choice;
}

type AskEv = Extract<ChatEvent, { kind: 'ask' }>;

/** A Bot's folder exists from the start (docs/bots.md): its agent writes bot.md there in its first turn. Made here only
 *  when the task runs on this machine (as the owner in multiplayer: it is in their home); on another place the agent
 *  makes it itself (the wake-up note says so). Never fails the save. */
export function makeBotDir(task: Pick<Task, 'owner' | 'place'>, dir: string, seedBotMd?: string): void {
  if (task.place && task.place !== 'mac') return;
  const owner = isMultiplayer() && task.owner ? getPerson(task.owner) : null;
  try {
    if (owner) {
      const home = personHome(owner);
      const abs = expandHome(dir, home);
      if (!insideHome(owner, abs)) return;
      const script = seedBotMd
        ? 'mkdir -p -- "$1" && [ -f "$1/bot.md" ] || cat > "$1/bot.md"'
        : 'mkdir -p -- "$1"';
      const child = runAs(owner, 'pty', ['-c', script, 'taskdesk-bot-dir', abs], { cwd: home });
      child.stdout?.resume();
      child.stderr?.resume();
      // A failed spawn (no sudo) must not end the service; a refused or failed mkdir only goes to the log.
      child.once('error', (e) => console.error(`[bot] folder ${dir}: ${e.message}`));
      child.once('exit', (code) => code && console.error(`[bot] folder ${dir}: mkdir exited ${code}`));
      child.stdin?.end(seedBotMd ?? undefined);
    } else {
      const abs = expandHome(dir);
      fs.mkdirSync(abs, { recursive: true });
      if (seedBotMd) {
        const mdPath = path.join(abs, 'bot.md');
        if (!fs.existsSync(mdPath)) fs.writeFileSync(mdPath, seedBotMd, 'utf8');
      }
    }
  } catch (e) {
    console.error(`[bot] folder ${dir}: ${(e as Error).message}`);
  }
}

/** The person's click on a merge or split card. Merge and Split change tasks, so they need the owner's rights. */
/** A Bot's agent asks for a higher budget: one card for the person (Approve / Keep); the budget changes only on Approve. */
function proposeBudget(task: Task, bot: { name: string; face: string; budget: number }, usd: number, why: string): string {
  const open = getEvents(task.id).some((e) => e.kind === 'ask' && !e.answered && !e.closed && e.proposal?.kind === 'budget');
  if (open) return 'Not asked again: a card about the budget is still open. Wait for the person.';
  addEvent(task.id, {
    kind: 'ask',
    question: `Raise the budget of ${botTitle(bot)} to $${usd}/month?`,
    context: `Now $${bot.budget}/month of company spend.${why ? ` The Bot says: ${why}` : ''}`,
    options: [
      { label: `Approve $${usd}/month`, reply: 'budget-yes' },
      { label: `Keep $${bot.budget}/month`, reply: 'budget-no' },
    ],
    links: [],
    commands: [],
    proposal: { kind: 'budget', usd, from: bot.budget },
  });
  return `The budget stays $${bot.budget}/month for now: ${ownerName(task)} got a card to approve $${usd}/month. Do not ask again; Taskdesk tells you the answer.`;
}

/**
 * The person's pick on an agent's GitHub card (`offerDraft`): Send starts the task that posts exactly the approved text
 * (with the person's note), Not now drops it. Only the task's owner decides, never an agent: Send posts in public in
 * their name. The agent learns it from a note on its next turn (the pick itself reaches it as the card's answer).
 */
const posting = new Set<string>();

export async function answerDraft(ctx: Ctx, task: Task, card: AskEv, post: 'github' | 'email' | false, note: string): Promise<{ status: number; body: unknown }> {
  if (ctx.actor.kind === 'agent' || ctx.via || (isMultiplayer() && (task.owner ?? null) !== ctx.person)) return { status: 403, body: { error: 'Only the owner of this chat approves what goes to the Taskdesk team.' } };
  const s = getStored(card.report!);
  const notes = getTask(task.id)?.notes ?? [];
  if (!post) {
    if (s && s.status === 'offered') saveStored({ ...s, status: 'declined' });
    updateTask(task.id, { notes: [...notes, `${ownerName(task)} chose Not now on your GitHub card: nothing was posted. Do not put it up again unless they ask.`] });
    return { status: 200, body: { ok: true } };
  }
  if (!s?.draft) return { status: 410, body: { error: 'This text is gone (older than 7 days). Ask the agent to put it up again.' } };
  if (s.status !== 'offered') return { status: 409, body: { error: 'This text was already sent.' } };
  if (post === 'email') {
    // Report it (via Email): exactly the approved text (and the person's note) to the team's receiver, which mails it
    // to support; kept and tried again hourly when the receiver does not answer.
    if (!reportUrl()) return { status: 409, body: { error: 'Sending by email is off on this server (TASKDESK_REPORT_URL=off).' } };
    const text = [`${s.draft.title}\n\n${s.draft.body}`, mask(note.trim())].filter(Boolean).join('\n\n');
    const sent = await sendReport({ person: s.person, offerId: s.id, kind: s.report.kind, text, task: null, include: { system: true, errors: false, steps: false, screenshot: false } });
    activity(task.id, 'report', sent.status === 'sent' ? `Sent to ${SUPPORT_EMAIL}` : `Kept: Taskdesk sends it to ${SUPPORT_EMAIL} when the team's server answers`);
    updateTask(task.id, { notes: [...notes, `${ownerName(task)} sent your card's text by email to ${SUPPORT_EMAIL} (${sent.status === 'sent' ? 'sent' : 'kept, Taskdesk retries hourly'}). Nothing goes to GitHub; do not post it yourself.`] });
    return { status: 200, body: { ok: true, report: { id: sent.id, status: sent.status } } };
  }
  // The note is the person's own text, but it goes into a public issue: masked like the draft.
  const g = await startGithubReport(ctx, s.report, task, s.id, mask(note));
  if ('error' in g) return { status: g.status, body: { error: g.error } };
  activity(task.id, 'report', 'Taken to GitHub', { ref: refOf(g.task) });
  updateTask(task.id, { notes: [...(getTask(task.id)?.notes ?? notes), `${ownerName(task)} approved your GitHub card with Send. Taskdesk started the chat ${g.task} that posts exactly that text${note ? ' with their note' : ''} on GitHub; do not post it yourself.`] });
  return { status: 200, body: { ok: true, newTaskId: g.task } };
}

/** A request an agent made (its own task's or another's, `via` also in single-user mode): clicks that approve
 *  something for the person (their computer, people on a Bot) are refused for it. */
const personOnly = (ctx: Ctx) => ctx.actor.kind === 'agent' || !!ctx.via;

async function answerProposal(ctx: Ctx, task: Task, card: AskEv, choice: string, reportNote = '', client?: unknown): Promise<{ status: number; body: unknown }> {
  const p = card.proposal!;
  // A task or Bot offered to the person (handover.ts): their own click takes it over or says no; the card closes with the offer.
  if (p.kind === 'takeover') return answerTakeover(ctx, task, card.id, choice);
  const owner = task.owner ?? null;
  const notOwner = isMultiplayer() && owner !== ctx.person;
  if (p.kind === 'bug') {
    // A bug report leaves the machine: only the task's owner sends it, never an agent.
    if (ctx.actor.kind === 'agent' || ctx.via || notOwner) return { status: 403, body: { error: 'Only the owner of this chat sends its bug report.' } };
    if (choice === 'bug-github') {
      const s = getStored(p.report);
      if (!s) return { status: 410, body: { error: 'This report is gone (older than 7 days).' } };
      const g = await startGithubReport(ctx, { ...s.report, text: reportNote.trim().slice(0, 5000) || s.report.text }, task, s.id);
      if ('error' in g) return { status: g.status, body: { error: g.error } };
      patchEvent(task.id, card.id, { answered: true });
      activity(task.id, 'report', 'Taken to GitHub', { ref: refOf(g.task) });
      return { status: 200, body: { ok: true, newTaskId: g.task } };
    }
    const r = await answerOffer(task.id, p.report, choice, reportNote, client && typeof client === 'object' ? (client as ClientInfo) : undefined);
    if (r.close) {
      patchEvent(task.id, card.id, { answered: true });
      const sent = (r.body.report as { status?: string } | undefined)?.status;
      if (choice === 'bug-send') activity(task.id, 'report', sent === 'sent' ? 'Bug report sent to the Taskdesk team' : 'Bug report kept: Taskdesk sends it when the team\'s server answers');
      if (choice === 'bug-never') activity(task.id, 'report', 'No more bug report offers (⌘K turns them on again)');
    }
    return { status: r.status, body: r.body };
  }
  if (p.kind === 'security') {
    // Closing or opening SSH on the server: only the person (an admin), never an agent.
    if (ctx.actor.kind === 'agent' || ctx.via || !isAdmin(ctx)) return { status: 403, body: { error: 'Only an admin of this server decides this, by their own click.' } };
    if (choice !== 'security-yes') {
      patchEvent(task.id, card.id, { answered: true });
      void send(task.id, `${userName()} said not now to: ${card.question} Do not ask again unless they bring it up.`, 'continue', 'system');
      return { status: 200, body: { ok: true } };
    }
    const { requestSecurity, serverSecurity } = await import('../serversecurity.ts');
    // Without the root side nothing would run: the card stays open (409), so the admin can say yes after the update.
    if (!serverSecurity().installed) return { status: 409, body: { error: 'The security hardening is not set up on this server yet.' } };
    requestSecurity(p.action);
    patchEvent(task.id, card.id, { answered: true });
    void send(task.id, `${userName()} approved: ${card.question} It runs now (\`${p.action}\`); wait for \`GET /api/server-security\` to say done and report it in one line.`, 'continue', 'system');
    return { status: 200, body: { ok: true } };
  }
  if (p.kind === 'risky-login' || p.kind === 'hard-site') {
    // A site that may lock the account or block the server (hardsites.ts): only the owner goes on, by their own click.
    if (personOnly(ctx) || notOwner) return { status: 403, body: { error: 'Only the owner of this chat decides this, by their own click.' } };
    const setup = choice === 'risky-setup' || choice === 'hard-setup';
    const ok = choice === 'risky-yes';
    patchEvent(task.id, card.id, { answered: true, proposal: { ...p, ok, setup } });
    if (setup) {
      // homeip.ts messages this task again once a home IP is set up (homeIpReady).
      void send(task.id, p.kind === 'risky-login'
        ? `[Taskdesk: ${userName()} chose to set up a home IP before signing in to ${p.host}. Do not sign in there now; Taskdesk messages you once the home IP is ready. End your turn with one short line.]`
        : `[Taskdesk: ${userName()} is setting up a home IP for sites like ${p.host}. Go on with your work; Taskdesk messages you once it is ready.]`, 'continue', 'system');
    } else if (p.kind === 'risky-login') {
      void send(task.id, ok
        ? `[Taskdesk: ${userName()} chose Sign in anyway for ${p.host} after the warning. Call login_fill again now.]`
        : `[Taskdesk: ${userName()} chose not to sign in to ${p.host} from the server browser. Do not sign in there from the server browser in any other way. If you still need the site, use browser_mac when you have it, or ask ${userName()} with ask_user to do that step in their own browser.]`, 'continue', 'system');
    }
    return { status: 200, body: { ok: true, setup } };
  }
  if (p.kind === 'site-blocked') {
    // A site refused the server browser (siteblock.ts): only the owner answers, by their own click. Routes are the
    // server's, so Try and Always need an admin. The tick sends the report (sitereport.ts), only on this click.
    if (personOnly(ctx) || notOwner) return { status: 403, body: { error: 'Only the owner of this task decides this, by their own click.' } };
    const pick = choice.replace(/^block-/, '');
    if ((pick === 'try' || pick === 'always') && !isAdmin(ctx)) return { status: 403, body: { error: 'Only an admin of this server changes where the server browser goes out.' } };
    const sb = await import('../siteblock.ts');
    const { applyBrowserNetwork } = await import('../browser.ts');
    if (pick === 'try') sb.startTrial(p.site);
    if (pick === 'always') sb.keepOnHomeIp(p.site);
    if (pick === 'try' || pick === 'always') {
      const { noteRouteChoice } = await import('../homeip.ts');
      if (pick === 'always') noteRouteChoice(p.site, 'careful');
      await applyBrowserNetwork();
    }
    patchEvent(task.id, card.id, { answered: true, proposal: { ...p, choice: pick, setup: pick === 'setup' } });
    if (sb.reportTicked(card)) {
      const { queueSiteReport } = await import('../sitereport.ts');
      queueSiteReport({ site: p.site, how: p.how, exit: p.exit });
      activity(task.id, 'report', `Reported to Taskdesk: ${p.site} blocks the server browser`);
    }
    const name = userName();
    const say = {
      setup: `[Taskdesk: ${name} is setting up a home IP for ${p.host}. Go on with other steps; Taskdesk messages you once it is ready.]`,
      try: `[Taskdesk: ${name} chose to try ${p.host} through the home IP: ${p.site} goes through it for the next 2 hours. Reload the page now and go on.]`,
      always: `[Taskdesk: ${name} put ${p.site} on the home IP for good. Reload the page now and go on.]`,
      no: `[Taskdesk: ${name} chose not now for ${p.host}. Do not try to get past its check another way; use browser_mac when you have it, or ask ${name} with ask_user to do that step in their own browser.]`,
    }[pick];
    if (say) void send(task.id, say, 'continue', 'system');
    return { status: 200, body: { ok: true } };
  }
  if (p.kind === 'dictation') {
    // Installing local speech to text as root: an admin's own click, never an agent.
    if (ctx.actor.kind === 'agent' || ctx.via || !isAdmin(ctx)) return { status: 403, body: { error: 'Only an admin of this server decides this, by their own click.' } };
    if (choice !== 'dictation-yes') {
      patchEvent(task.id, card.id, { answered: true });
      void send(task.id, `${userName()} said not now to: ${card.question} Do not ask again unless they bring it up.`, 'continue', 'system');
      return { status: 200, body: { ok: true } };
    }
    const { requestDictation, serverDictation } = await import('../serverdictation.ts');
    // Without the root side nothing would run: the card stays open (409), so the admin can say yes after the update.
    if (!serverDictation().installed) return { status: 409, body: { error: 'Installing speech to text from the app is not set up on this server yet. It comes with the next update.' } };
    requestDictation();
    patchEvent(task.id, card.id, { answered: true });
    void send(task.id, `${userName()} approved: ${card.question} It runs now; wait for \`GET /api/server-dictation\` to say done (or failed) and report it in one line.`, 'continue', 'system');
    return { status: 200, body: { ok: true } };
  }
  if (p.kind === 'budget') {
    // Only a person approves money: never an agent, also not the Bot's own (it proposed it).
    if (ctx.actor.kind === 'agent' || ctx.via || (isMultiplayer() && !can(ctx, task, 'reply'))) return { status: 403, body: { error: 'Only a person approves a Bot\'s budget.' } };
    // Approving raises the Bot's spend: the same right as its settings (POST /bot: 'schedule', or an admin on a Bot).
    // Anyone who may answer the card can still keep the budget as it is; the card stays open on a refusal.
    const mayRaise = can(ctx, task, 'schedule') || (!!task.bot && !task.channel && isAdmin(ctx));
    if (choice === 'budget-yes' && !mayRaise) {
      const who = task.owner ? (getPerson(task.owner)?.name ?? task.owner) : 'the admin';
      return { status: 403, body: { error: `Only ${who} or an admin of this server approves this Bot's budget.` } };
    }
    patchEvent(task.id, card.id, { answered: true });
    const now = getTask(task.id);
    if (choice !== 'budget-yes' || !now?.bot) {
      activity(task.id, 'schedule', `Budget stays $${now?.bot?.budget ?? p.from}/month`, { by: byOf(ctx, task.id) });
      void send(task.id, `${userName()} keeps your budget at $${now?.bot?.budget ?? p.from}/month (not $${p.usd}). Go on within it.`, 'continue', 'system');
      return { status: 200, body: { ok: true } };
    }
    // A card can have waited while the person raised the budget by hand: approving it never lowers the budget.
    const current = now.bot.budget;
    if (p.usd <= current) {
      activity(task.id, 'schedule', `Budget stays $${current}/month (the card asked for $${p.usd}/month)`, { by: byOf(ctx, task.id) });
      void send(task.id, `${userName()} approved the old budget card, but your budget is already $${current}/month (it asked for $${p.usd}/month), so it stays $${current}/month. Go on within it.`, 'continue', 'system');
      return { status: 200, body: { ok: true } };
    }
    updateTask(task.id, { bot: { ...now.bot, budget: p.usd } });
    activity(task.id, 'schedule', `Bot changed: budget $${p.usd}/month (approved)`, { by: byOf(ctx, task.id) });
    void send(task.id, `${userName()} approved your budget: now $${p.usd}/month.`, 'continue', 'system');
    return { status: 200, body: { ok: true } };
  }
  if (p.kind === 'mac') {
    // A run_on_mac that asks first (macchannel.ts): only the owner approves what runs on their Mac, by their own click,
    // never an agent (its own `api` call would approve its own command, and Always would let the next ones run unasked).
    if (ctx.actor.kind === 'agent' || ctx.via) return { status: 403, body: { error: 'Only the owner of the chat approves commands for their computer, by their own click.' } };
    if (notOwner) return { status: 403, body: { error: 'Only the owner of the chat approves commands for their computer.' } };
    if (choice === 'mac-no') {
      patchEvent(task.id, card.id, { answered: true });
      addEvent(task.id, { kind: 'status', text: 'Not run on your computer.' });
      void sendAs(ctx, task.id, `${userName()} did not let this run on their Mac: \`${card.commands[0]?.command ?? ''}\`. Do not run it on the Mac; go on without it, or ask them why if you need it.`, 'continue', card.id);
      return { status: 200, body: { ok: true } };
    }
    try {
      // The click approves this one (logged with their name); Always then lets the next ones run without asking.
      const state = approveCardCommand(task.id, card.id, 0, userName(owner ?? currentPerson()));
      if (choice === 'mac-always') setMacAuto(owner, true, true);
      return { status: 200, body: { mac: state } };
    } catch (e) {
      return { status: 400, body: { error: (e as Error).message } };
    }
  }
  if (p.kind === 'move') {
    // Only the owner puts a task on their Mac (it runs code there as them), by their own click: never an agent
    // (it asked for the move; Always would also let it run on the Mac without asking).
    if (ctx.actor.kind === 'agent' || ctx.via) return { status: 403, body: { error: 'Only the owner of this chat can move it to their computer, by their own click.' } };
    if (notOwner) return { status: 403, body: { error: 'Only the owner of this chat can move it to their computer.' } };
    patchEvent(task.id, card.id, { answered: true });
    if (choice === 'move-always') setMacAuto(owner, true);
    if (choice !== 'move' && choice !== 'move-always') {
      activity(task.id, 'place', 'Stays here, not on the Mac');
      void send(task.id, `${userName()} keeps this chat here (not on the Mac). Go on here; use run_on_mac for single steps on the Mac.`, 'continue', 'system');
      return { status: 200, body: { ok: true } };
    }
    const mac = listPlaces(task.owner ?? null).find((x) => x.id === p.place);
    if (!mac) return { status: 400, body: { error: 'No computer is paired any more.' } };
    const prov = getProvider(task.provider);
    const no = elsewhereProblem(prov, mac.name, hubName(), false) ?? macAgentProblem(prov, task.owner ?? null);
    if (no) {
      activity(task.id, 'place', `Stays on ${hubName()}: ${no}`);
      if (!isRunning(task.id)) void send(task.id, `${userName()} allowed the move, but it cannot run there: ${no} Go on here; use run_on_mac for single steps on that computer.`, 'continue', 'system');
      return { status: 200, body: { ok: true, stayed: no } };
    }
    updateTask(task.id, { place: mac.id });
    activity(task.id, 'place', `Moved to ${mac.name}`);
    if (!isRunning(task.id)) void send(task.id, `You are now on ${mac.name}. Continue the task where you stopped.`, 'continue', 'system');
    return { status: 200, body: { ok: true, place: mac.id } };
  }
  if (p.kind === 'merge') {
    if (choice !== 'merge') {
      keepSeparate(task, card);
      return { status: 200, body: { ok: true } };
    }
    const into = getTask(p.other);
    if (!into || into.status === 'archived') {
      patchEvent(task.id, card.id, { answered: true });
      addEvent(task.id, { kind: 'status', text: 'Nothing to merge: the other chat is archived or gone.' });
      return { status: 200, body: { ok: true } };
    }
    if (!can(ctx, task, 'archive') || !can(ctx, into, 'reply')) return { status: 403, body: { error: deniedMessage(task, 'archive') } };
    // updateTask mutates the source in place. Keep its jobs before archiving it, including the
    // original state file for a routine that has already been through a merge.
    const jobs = task.workflow?.jobs ?? [];
    const existing = into.workflow?.jobs ?? [];
    if (jobs.length && !can(ctx, into, 'schedule')) return { status: 403, body: { error: deniedMessage(into, 'schedule') } };
    for (const job of jobs) {
      if (existing.some((j) => j.id === job.id)) return { status: 409, body: { error: 'These chats have a schedule with the same ID. Keep them separate.' } };
      if (existing.some((j) => j.cron === job.cron)) return { status: 409, body: { error: `Both chats have a schedule at ${job.cron}. Change one of the times first.` } };
    }
    patchEvent(task.id, card.id, { answered: true });
    // This task hands over and is archived with its chat and side chats; the other one goes on with both.
    // Stop first: what its agent had not read yet waits in the task then, and goes along.
    stop(task.id);
    const message = mergeMessage(task, into, undefined, takeUnread(task.id));
    activity(task.id, 'merge', 'Merged into', { ref: refOf(into.id) });
    updateTask(task.id, { status: 'archived', pending: null, remindAt: null, workflow: null });
    archiveSideChats(task);
    activity(into.id, 'merge', 'Merged in', { ref: refOf(task.id) });
    // Archive no longer stops a workflow: its schedule goes with the chat into the other task.
    if (jobs.length) {
      const moved = jobs.map((j) => ({ ...j, stateTaskId: j.stateTaskId ?? task.id }));
      updateTask(into.id, { workflow: { jobs: [...existing, ...moved] } });
    }
    if (into.remindAt) updateTask(into.id, { remindAt: null });
    // The person's act, like a message of theirs: the agent works on (never 'wait', a question only), and the done card
    // the other task showed closes (`handover`, web/dock.ts movesOn); a new one comes when the agent is done again.
    void send(into.id, message, 'continue', 'system', undefined, { handover: true });
    return { status: 200, body: { ok: true, mergedInto: into.id } };
  }
  if (choice !== 'split') {
    keepTogether(task, card);
    return { status: 200, body: { ok: true } };
  }
  if (!can(ctx, task, 'archive')) return { status: 403, body: { error: deniedMessage(task, 'archive') } };
  if (!fs.existsSync(task.cwd)) return { status: 400, body: { error: 'The folder of this chat does not exist any more.' } };
  patchEvent(task.id, card.id, { answered: true });
  const m = await sameModel(task);
  if ('error' in m) return { status: 400, body: { error: m.error } };
  const { want, routed, model } = m;
  const prompt = `${p.brief}

(Split off from the Taskdesk chat “${task.title}” (${task.id}), which keeps the rest.)`;
  // Same folder, same person: the person's click started it.
  const next = createTask({ prompt, cwd: task.cwd, provider: want, model, title: p.title, place: task.place, parentTaskId: task.id, ...(routed ? { route: { pick: 'pending' } as const } : {}), ...origin(ctx, task.owner) });
  void sendAs(ctx, next.id, prompt, 'continue');
  void summarize(next.id);
  activity(task.id, 'split', 'Split off', { ref: refOf(next.id) });
  activity(next.id, 'split', 'Split off from', { ref: refOf(task.id) });
  // The agent hears it at once while it works, else with the next message.
  const note = `[Taskdesk: the person split “${p.title}” off into its own chat (${next.id}). Leave that part to it; go on with the rest.]`;
  if (isRunning(task.id)) void send(task.id, note, 'continue', 'system');
  else updateTask(task.id, { notes: [...(task.notes ?? []), note] });
  return { status: 200, body: { ok: true, newTaskId: next.id } };
}

type TodoSource = { todo: { text: string; notes?: string; due?: string; key?: string }; tick: { path: string; body: string }; from?: Task; link: (taskId: string) => void };

/** The to-do a new task does (`todo` on `POST /api/tasks`): an own one (`{ id }`) or one of a done card
 *  (`{ task, index }`, the task's newest done card). `link` marks it with the task that does it. */
function todoSource(ctx: Ctx, raw: unknown): TodoSource | { error: string } {
  const t = (raw ?? {}) as Record<string, unknown>;
  if (typeof t.id === 'string') {
    const own = getTodo(ctx.person, t.id);
    if (!own) return { error: 'No such to-do.' };
    if (own.done || own.status === 'canceled') return { error: 'This issue is closed already.' };
    const from = own.taskId ? getTask(own.taskId) : undefined;
    return {
      todo: { text: own.text, notes: own.notes, due: own.due ?? undefined, key: own.key },
      tick: { path: `/api/issues/${own.key}`, body: '{"status": "done"}' },
      from: from && can(ctx, from, 'read') ? from : undefined,
      link: (taskId) => startedByAgent(ctx.person, own.id, taskId),
    };
  }
  const from = typeof t.task === 'string' ? getTask(t.task) : undefined;
  const index = Number(t.index);
  if (!from || !can(ctx, from, 'todo')) return { error: 'No such to-do.' };
  // A done card's to-do is an issue too (issues.ts `syncCardTodos`): the issue goes to the agent, its card follows.
  const issue = issueOfCard(from.id, index);
  if (issue && getTodo(ctx.person, issue.id)) return todoSource(ctx, { id: issue.id });
  const done = [...getEvents(from.id)].reverse().find((e): e is Extract<ChatEvent, { kind: 'done' }> => e.kind === 'done' && !e.hidden);
  const td = done?.todos?.[index];
  if (!done || !td) return { error: 'No such to-do.' };
  if (td.done) return { error: 'This to-do is already done.' };
  return {
    todo: { text: td.text, due: td.due },
    tick: { path: `/api/tasks/${from.id}/todo`, body: `{"index": ${index}, "done": true}` },
    from,
    link: (taskId) => patchEvent(from.id, done.id, { todos: done.todos!.map((x, i) => (i === index ? { ...x, agentTask: taskId } : x)) }),
  };
}

/** The `repeat` of a new task: `{cron, about?}`; the cron meets the rules of every job without a gate (addjob.ts). */
function repeatOf(v: unknown): { cron: string; about?: string } | { error: string } {
  const r = v as { cron?: unknown; about?: unknown };
  if (!r || typeof r !== 'object' || typeof r.cron !== 'string') return { error: 'Repeat needs a cron.' };
  const c = checkCron(r.cron);
  if (!c.ok) return { error: c.why === 'invalid' ? 'Invalid cron. Use 5 fields: minute hour day-of-month month day-of-week.' : c.why === 'one-date' ? 'This cron fires on one date only. Set a reminder instead.' : 'A chat can repeat at most once an hour.' };
  const about = typeof r.about === 'string' && r.about.trim() ? r.about.replace(/\s+/g, ' ').trim().slice(0, 200) : undefined;
  return { cron: c.cron, ...(about ? { about } : {}) };
}

/** The tasks a request may list: an agent's those it may read, a person's their own and their team's. */
const listFor = (ctx: Ctx) => (ctx.actor.kind === 'agent' ? listTasks().filter((t) => can(ctx, t, 'read')) : tasksFor(ctx.person));

/** Two sets of picks are the same (key order aside); missing = {}. */
const sameTraits = (a: Traits | undefined, b: Traits | undefined) => {
  const x = Object.entries(a ?? {});
  return x.length === Object.keys(b ?? {}).length && x.every(([k, v]) => b?.[k] === v);
};

/** The options of the task's model (web/modeloptions.ts): Claude's table for the Claude provider, else what the
 *  provider lists (Codex's `model/list`); [] when none. */
async function taskOptions(task: Task): Promise<OptionDescriptor[]> {
  const p = getProvider(task.provider);
  if (p.kind === 'claude') return claudeOptions(task.model);
  return (await providerModels(p, task.owner).catch(() => [])).find((m) => m.id === task.model)?.options ?? [];
}

const nextInFlight = new Set<string>();

export function register(router: Router) {
  // What the agent hears when a Mac command of a card finished (as for a terminal command).
  setMacNotify((taskId, text, mode, askId) => void send(taskId, text, mode, 'system', askId));
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[1] === 'tasks' && parts.length === 2) {
      // The list (tasklist.ts): slim, gzipped, with an ETag; `?archived=none` without the archive, which the apps
      // load in pages (below).
      if (method === 'GET') {
        const projectId = url.searchParams.get('project');
        if (projectId !== null) {
          const sidebar = getSettings(ctx.person).sidebar;
          if (!sidebar.projects.some((p) => p.id === projectId)) return json(res, 404, { error: 'This project no longer exists.' });
          return jsonCached(req, res, projectChats(sidebar, projectId, ctx.person, listFor(ctx)).map(slimTask));
        }
        // An agent's list depends on what it may read: built each time. A person's is the same for all their windows
        // until a task changes (store.ts tasksVersion).
        if (ctx.actor.kind === 'agent') return jsonCached(req, res, listOf(listFor(ctx), url).map(slimTask));
        return jsonCachedBy(req, res, `web|${ctx.person ?? ''}|${url.searchParams.get('archived') ?? ''}`, tasksVersion(), () => listOf(listFor(ctx), url).map(slimTask));
      }
      if (method === 'POST') {
        const body = await readBody(req);
        const me = ctxPerson(ctx);
        if (ctx.person !== null && !me) return json(res, 403, { error: 'You are not a person of this server.' });
        // A to-do handed to an agent (the to-do list's "Let an agent do it"): the prompt says what and how to tick it,
        // the person's text (body.prompt) is a note; the folder is the one of the task it came from, else Auto.
        const fromTodo = body.todo ? todoSource(ctx, body.todo) : null;
        if (fromTodo && 'error' in fromTodo) return json(res, 400, { error: fromTodo.error });
        if (fromTodo) {
          if (body.incognito === true || body.voice !== undefined) return json(res, 400, { error: 'A to-do goes to a normal chat.' });
          body.prompt = todoTaskPrompt(userName(), fromTodo.todo, fromTodo.tick, fromTodo.from, String(body.prompt ?? '').trim() || undefined);
          if (!body.cwd) body.cwd = fromTodo.from && fs.existsSync(fromTodo.from.cwd) ? fromTodo.from.cwd : AUTO_FOLDER;
        }
        const prompt = String(body.prompt ?? '').trim();
        const mayChooseProject = !body.incognito && !body.channel && !fromTodo;
        const project = mayChooseProject && typeof body.projectId === 'string'
          ? getSettings(ctx.person).sidebar.projects.find((p) => p.id === body.projectId)
          : undefined;
        if (mayChooseProject && body.projectId !== undefined && !project) return json(res, 400, { error: 'This project no longer exists.' });
        // An explicit composer folder wins. A project folder replaces Automatic; otherwise Taskdesk picks as usual.
        const requestedFolder = String(body.cwd ?? '').trim();
        const folder = (!requestedFolder || requestedFolder === AUTO_FOLDER) && project?.cwd ? project.cwd : requestedFolder;
        const autoFolder = folder === AUTO_FOLDER;
        const cwd = autoFolder ? (me ? personHome(me) : os.homedir()) : expandHome(folder, me ? personHome(me) : undefined);
        // A voice message as the task (voice.ts): the task starts now, its text comes with the transcript.
        const voice = body.voice === undefined ? null : asText(voiceOf(body.voice, ctx.person), body.voiceText === true);
        if (body.voice !== undefined && !voice) return json(res, 400, { error: 'This recording is not here (record it again).' });
        if (voice) {
          const sent = voiceTask(voice.id);
          const was = sent ? getTask(sent) : undefined;
          if (was) return json(res, 200, was);
        }
        if (!prompt && !voice) return json(res, 400, { error: 'Write what this chat should do.' });
        // The model's options picked on New task (web/modeloptions.ts), the same check as the `traits` action.
        const traits = body.traits === undefined || body.traits === null ? undefined : parseTraits(body.traits);
        if (traits === null) return json(res, 400, { error: 'traits: an object of at most 16 picks, each a string (at most 40 characters) or true/false' });
        // Repeat (New task screen, web/repeat.ts): the task starts now and Taskdesk adds a scheduled job for it in code
        // (addjob.ts, the same rules as the agent's `schedule` tool); no gate, so at most once an hour.
        const repeat = body.repeat === undefined || body.repeat === null ? null : repeatOf(body.repeat);
        if (repeat && 'error' in repeat) return json(res, 400, { error: repeat.error });
        if (repeat && (voice || body.incognito === true || body.channel || fromTodo)) return json(res, 400, { error: 'Repeat needs a written message (no voice message, incognito chat or to-do).' });
        // Incognito (incognito.ts): no folder or place to pick. The agent runs in a box of its own: Claude Code, or a
        // provider whose engine has an incognito box (engines.ts) when the server's wrapper has it.
        if (body.incognito === true) {
          if (!me || !incognitoAvailable()) return json(res, 400, { error: 'Incognito chats need a shared Taskdesk server with the incognito box.' });
          const picked = typeof body.provider === 'string' && body.provider && body.provider !== 'claude' && body.provider !== 'auto' && !isAuto(body) ? body.provider : null;
          // Automatic (or no pick) without a working Claude: the first set-up provider whose engine has a box, in the
          // normal order, instead of a Claude that cannot run.
          const wantsAuto = !picked && (body.provider === 'auto' || isAuto(body) || !body.model);
          const boxed = wantsAuto && !looksReady(getProvider('claude'), me.id) ? listProviders().find((x) => x.kind !== 'claude' && looksReady(x, me.id) && !unsupported(engineOf(x), 'incognito', x.name) && !incognitoEngineProblem(engineOf(x), x.name)) : undefined;
          const other = picked ?? boxed?.id ?? null;
          if (other) {
            if (!listProviders().some((x) => x.id === other)) return json(res, 400, { error: `No provider "${other}".` });
            const p = getProvider(other);
            const no = unsupported(engineOf(p), 'incognito', p.name) ?? incognitoEngineProblem(engineOf(p), p.name);
            if (no) return json(res, 400, { error: no });
            const model = await modelFor(p, !boxed && typeof body.model === 'string' ? body.model : undefined);
            if (model === null) return json(res, 400, { error: `Pick a model for ${p.name} first.` });
            const asked = typeof body.id === 'string' ? body.id : undefined;
            const again = asked ? getTask(asked) : undefined;
            if (again) return again.prompt === prompt && again.owner === origin(ctx).owner ? json(res, 200, again) : json(res, 409, { error: 'This chat id is taken.' });
            const task = createTask({ id: asked, prompt, cwd: personHome(me), provider: p.id, model, traits, incognito: true, ...(voice && !prompt ? { title: VOICE_TITLE } : {}), ...origin(ctx) });
            // Antigravity signs in with the person's Google account: the box gets a copy of that sign-in (incognito.ts).
            const google = engineOf(p) === 'antigravity' ? ` Only your Google sign-in for ${p.name} goes in with it, so it can work.` : '';
            addEvent(task.id, { kind: 'status', text: `Incognito: the agent runs in an empty box. It knows nothing of you, your files or this server.${google}` });
            if (voice) claimVoice(voice.id, task.id);
            void sendAs(ctx, task.id, prompt, 'continue', undefined, undefined, voice ?? undefined);
            void (voice ? voicePrompt(task.id, prompt, voice.id) : Promise.resolve()).then(() => summarize(task.id));
            return json(res, 200, task);
          }
          const claude = getProvider('claude');
          const autoIncognito = isAuto(body) || (!body.model && !getSettings().use);
          const model = autoIncognito ? ROUTE_START : await modelFor(claude, typeof body.model === 'string' && body.model && inferProvider(body.model, 'claude') === 'claude' ? body.model : getSettings().use?.provider === 'claude' ? getSettings().use?.model : undefined);
          if (model === null) return json(res, 400, { error: 'Pick a Claude model first.' });
          const asked = typeof body.id === 'string' ? body.id : undefined;
          const again = asked ? getTask(asked) : undefined;
          if (again) return again.prompt === prompt && again.owner === origin(ctx).owner ? json(res, 200, again) : json(res, 409, { error: 'This chat id is taken.' });
          const task = createTask({ id: asked, prompt, cwd: personHome(me), provider: 'claude', model, traits, incognito: true, ...(autoIncognito ? { route: { pick: 'pending' } as const } : {}), ...(voice && !prompt ? { title: VOICE_TITLE } : {}), ...origin(ctx) });
          addEvent(task.id, { kind: 'status', text: 'Incognito: the agent runs in an empty box. It knows nothing of you, your files or this server.' });
          if (voice) claimVoice(voice.id, task.id);
          void sendAs(ctx, task.id, prompt, 'continue', undefined, undefined, voice ?? undefined);
          void (voice ? voicePrompt(task.id, prompt, voice.id) : Promise.resolve()).then(() => summarize(task.id));
          return json(res, 200, task);
        }
        if (me && cwd && !insideHome(me, cwd)) return json(res, 400, { error: 'Pick a folder in your home folder.' });
        if (!cwd || !fs.existsSync(cwd)) return json(res, 400, { error: 'This folder does not exist.' });
        const use = getSettings().use;
        const def = defaultProvider(currentPerson());
        // Automatic (modelroute.ts): asked for, or the default (no saved default, no model or provider given). It starts
        // on the person's first ready subscription; the router then picks the subscription and its strong or fast model.
        const start = autoStart(currentPerson());
        const auto = !!start && (isAuto(body) || (!use && !body.provider && !(typeof body.model === 'string' && body.model)));
        const given = isAuto(body) ? '' : String(body.provider || '');
        const fallback = String(given || use?.provider || def.provider);
        const want = auto ? start!.provider : given ? fallback : inferProvider(isAuto(body) ? undefined : body.model, fallback);
        if (!listProviders().some((p) => p.id === want)) return json(res, 400, { error: `No provider "${want}". Add it in ⇧A first.` });
        const provider = want;
        const model = auto ? start!.model : await modelFor(getProvider(provider), typeof body.model === 'string' && body.model && !isAuto(body) ? body.model : provider === use?.provider ? use.model : undefined);
        if (model === null) return json(res, 400, { error: `Pick a model for ${getProvider(provider).name} first.` });
        // Multiplayer: this server, or the person's own Mac (macplace.ts).
        const asked0 = me ? (body.place === MAC_PLACE ? MAC_PLACE : 'mac') : String(body.place || getSettings().place || 'mac');
        // Its agent is not installed (or signed in) on the person's computer: the task starts here, and says why.
        const notThere = asked0 === MAC_PLACE ? macAgentProblem(getProvider(provider), origin(ctx).owner ?? ctx.person ?? null) : null;
        const place = notThere ? 'mac' : asked0;
        if (me && body.place && body.place !== 'mac' && body.place !== MAC_PLACE && body.place !== AUTO) return json(res, 400, { error: LOCAL_ONLY });
        if (place !== AUTO && !listPlaces().some((x) => x.id === place)) return json(res, 400, { error: `No place "${place}". Add it in ⌘K → Places first.` });
        // "Auto" may pick another place only for a provider that runs there (not Codex, not a local server): else it stays here.
        const autoPlace = place === AUTO && runsElsewhere(getProvider(provider));
        // The app picks the id to show the task at once (web/NewSession.tsx); the same id again is the same request.
        const asked = typeof body.id === 'string' ? body.id : undefined;
        const again = asked ? getTask(asked) : undefined;
        if (again) return again.prompt === prompt && again.owner === origin(ctx).owner ? json(res, 200, again) : json(res, 409, { error: 'This chat id is taken.' });
        // The WhatsApp chat (whatsapp.ts) starts its task here too: it is marked, so the agent knows where it writes.
        const channel = body.channel === 'whatsapp' ? ({ channel: 'whatsapp', title: typeof body.title === 'string' && body.title.trim() ? clip(body.title.trim(), 60) : 'WhatsApp' } as const) : {};
        const botSpec = body.bot && typeof body.bot === 'object' ? (body.bot as Record<string, unknown>) : null;
        let initialBot: Bot | undefined;
        const taskOrigin = origin(ctx);
        if (botSpec && 'channel' in channel) return json(res, 400, { error: 'The WhatsApp chat cannot be a Bot.' });
        if (botSpec) {
          if (!botsShown(ctx.person)) return json(res, 403, { error: 'Bots are turned off for you (Settings › Chats › Show Bots, or TASKDESK_BOTS on the server).' });
          const agentRequest = ctx.actor.kind === 'agent' || !!ctx.via;
          const existingFaces = listFor(ctx).flatMap((t) => (t.bot && t.status !== 'archived' ? [t.bot.face] : []));
          const bot = botFrom({ ...botSpec, level: botSpec.level ?? (agentRequest ? 1 : 3) }, undefined, asked ?? 'newbot', Date.now(), existingFaces);
          if ('error' in bot) return json(res, 400, { error: bot.error });
          const peopleError = normalizeBotPeople(bot, taskOrigin.owner);
          if (peopleError) return json(res, 400, { error: peopleError });
          if (agentRequest && (bot.level > 1 || bot.budget > 0 || bot.team?.length || bot.manager)) {
            return json(res, 403, { error: 'Only the person can set a higher autonomy level, approve a budget, or add people when creating a Bot.' });
          }
          initialBot = bot;
        }
        const task = createTask({ id: asked, prompt, cwd, provider, model, traits, ...(auto ? { route: { pick: 'pending' as const, ...(ROUTE_MODES.includes(body.routeMode as RouteMode) ? { mode: body.routeMode as RouteMode } : {}) } } : {}), ...(place === AUTO ? {} : { place }), ...(voice && !prompt ? { title: VOICE_TITLE } : {}), ...(fromTodo ? { title: clip(fromTodo.todo.text, 90) } : {}), ...(initialBot ? { title: botTitle(initialBot) } : {}), ...channel, ...taskOrigin });
        if (initialBot) {
          const bot = { ...initialBot, dir: botDirOf(initialBot.name, task.id) };
          const person = userName(task.owner ?? currentPerson());
          const starterMd = [
            `# ${bot.name}`,
            '',
            '## Job',
            bot.job,
            '',
            '## Startup instructions',
            `1. Greet ${person} warmly in one short sentence.`,
            '2. Look around to see what is connected (repos, folders under ~/Source, connectors, accounts, memory).',
            '3. Post one clean ask_user card proposing:',
            '   - Concrete steps you can execute right away',
            '   - What you need to execute them (accounts, repos, missing connectors, or approvals)',
            '   - Whether to track and optimize a measurable KPI/outcome (suggest a concrete metric if one fits)',
            '4. Once approved, update this bot.md with your routines, rules, and style, schedule your wake-ups, and start working.',
            '',
          ].join('\n');
          const startupNote = `[Taskdesk: You were just created as the Bot "${bot.name}" (folder: ${bot.dir}, level ${bot.level}: ${LEVELS[bot.level]}, monthly budget $${bot.budget}). Read ${bot.dir}/bot.md and follow its Startup instructions on this first turn. Keep your opening message short and friendly (1 sentence) followed by one clean ask_user card.]`;
          updateTask(task.id, { bot, title: botTitle(bot), notes: [startupNote] });
          makeBotDir(task, bot.dir, starterMd);
          Object.assign(task, { bot, title: botTitle(bot) });
        }
        if (project) {
          const sidebar = getSettings(ctx.person).sidebar;
          try {
            saveSettings({ sidebar: { ...sidebar, taskProjects: { ...sidebar.taskProjects, [task.id]: project.id } } }, ctx.person);
          } catch (e) {
            deleteTask(task.id);
            console.error('[projects] could not save chat membership:', e instanceof Error ? e.message : e);
            return json(res, 500, { error: 'Could not save the chat in this project.' });
          }
        }
        // A task that runs in a git folder turns Developer on for its person (web/features.ts); off the request's path.
        if (!body.channel) void gitInfoAs(task.owner ? getPerson(task.owner) : undefined, task.cwd).then((g) => g.branch && noteGitFolder(task.owner ?? null), () => {});
        if (fromTodo) {
          fromTodo.link(task.id);
          if (fromTodo.from) activity(task.id, 'split', 'To-do handed over from', { ref: refOf(fromTodo.from.id) });
        }
        // A task a person starts is an issue too (issues.ts): its agent does it; not the WhatsApp chat, not a task an agent starts.
        else if (body.channel !== 'whatsapp' && ctx.actor.kind !== 'agent' && !ctx.via) {
          try {
            issueForTask(ctx.person, task);
          } catch (e) {
            console.error(`[issues] ${(e as Error).message}`);
          }
        }
        if (repeat) {
          // The app sends its time zone (`tz`), like a reminder (#949): "Every day 9:00" is 9:00 where the person is (#1170).
          const { tz } = addJob(task.id, { cron: repeat.cron, prompt, fresh: true, connectors: null, about: repeat.about, by: byOf(ctx, task.id), tz: body.tz, ranNow: true });
          updateTask(task.id, { notes: [`[Taskdesk: ${userName(task.owner ?? currentPerson())} set this chat to repeat (cron "${repeat.cron}", ${tz ? `time zone ${tz}` : 'the server\'s time zone'}). This first run is now; later runs start by themselves as fresh sessions with the same message. Do not call schedule for it again.]`] });
        }
        if (notThere) activity(task.id, 'place', `Stays on ${hubName()}: ${notThere}`);
        if (voice) claimVoice(voice.id, task.id);
        // With a voice message the summary, the folder and the place wait for its transcript (the task's text).
        const told = voice ? voicePrompt(task.id, prompt, voice.id) : Promise.resolve();
        if (!autoFolder && !autoPlace) {
          void sendAs(ctx, task.id, prompt, 'continue', undefined, undefined, voice ?? undefined);
          if (!botSpec) void told.then(() => summarize(task.id));
          return json(res, 200, task);
        }
        if (autoFolder) addEvent(task.id, { kind: 'status', text: 'Taskdesk is choosing the folder…' });
        else addEvent(task.id, { kind: 'status', text: 'Taskdesk is choosing where this chat runs…' });
        const chosen = (async () => {
          let dir = cwd;
          await told;
          if (autoFolder) {
            const f = await within(chooseFolder(ctx, getTask(task.id) ?? task, me), CHOOSE_MS, { cwd, reason: 'the choice took too long', create: false }).catch(() => ({ cwd, reason: 'the choice failed', create: false }));
            if (!getTask(task.id)) return;
            dir = f.cwd;
            updateTask(task.id, { cwd: dir });
            addEvent(task.id, { kind: 'status', text: `${f.create ? 'Taskdesk made a new folder' : 'Taskdesk chose the folder'} ${dir.replace(cwd, '~')}: ${f.reason}.` });
            if (autoPlace) addEvent(task.id, { kind: 'status', text: 'Taskdesk is choosing where this chat runs…' });
          }
          if (autoPlace) {
            const c = await within(choosePlace(getTask(task.id)?.prompt || prompt, dir), CHOOSE_MS, { place: getPlace('mac'), reason: 'the choice took too long' }).catch(() => ({ place: getPlace('mac'), reason: 'the choice failed' }));
            if (!getTask(task.id)) return;
            updateTask(task.id, { place: c.place.id === 'mac' ? undefined : c.place.id });
            addEvent(task.id, { kind: 'status', text: `Taskdesk chose ${c.place.name}: ${c.reason}.` });
          }
        })();
        // The first message shows now and is the first thing the agent reads, after the choice: a message sent
        // meanwhile (typed, a voice message, files) shows below it and waits for it (runner.ts send, `hold`).
        void sendAs(ctx, task.id, prompt, 'continue', undefined, undefined, voice ?? undefined, chosen);
        void told.then(() => summarize(task.id));
        return json(res, 200, task);
      }
    }
    // One page of the archive, newest first (tasklist.ts archivePage): `before` (the last page's `next`), `limit`, `q`.
    if (parts[1] === 'tasks' && parts[2] === 'archive' && parts.length === 3 && method === 'GET') {
      const list = listFor(ctx);
      if (url.searchParams.get('counts') === '1') return jsonCached(req, res, archiveCounts(list, ctx.person, isAdmin(ctx)));
      const page = archivePage(list, archiveQuery(url));
      return jsonCached(req, res, { tasks: page.tasks.map(slimTask), next: page.next, total: page.total });
    }
    if (parts[1] === 'tasks' && parts[2]) {
      const task = getTask(parts[2]);
      if (!task) return json(res, 404, { error: 'No such chat' });
      const action = parts[3];
      // A file save may be big: its larger body limit only after the owner check (others get the default limit and a 403).
      const bigBody = action === 'file' && method === 'POST' && can(ctx, task, 'terminal');
      const body = method === 'POST' ? await readBody(req, bigBody ? 3 * 1024 * 1024 : undefined) : {};
      const act = actionOf(method, action, body);
      // An admin has the owner's rights on every Bot's settings and routines (Bot settings, its jobs); docs/bots.md.
      const adminBot = act === 'schedule' && !!task.bot && !task.channel && isAdmin(ctx);
      // The person a task is offered to (handover.ts) may bring it back from Archive or Reminders to take it over.
      const offeredHere = (action === 'unarchive' || action === 'unremind') && method === 'POST' && !!ctx.person && task.ownerOffer?.to === ctx.person && !task.ownerOffer.taken;
      if (act && !adminBot && !offeredHere && !can(ctx, task, act)) return json(res, 403, { error: deniedMessage(task, act) });
      // A stale notification must never answer a new question, archive a running task or put it off.
      if (body.taskVersion !== undefined && ['reply', 'archive', 'remind'].includes(action)) {
        const latest = getTask(task.id);
        if (!latest || latest.status !== 'input' || body.taskVersion !== latest.updatedAt + '/' + eventsVersion(task.id))
          return json(res, 409, { error: 'This notification is out of date.' });
      }
      // Taken over while it works (handover.ts): it moves when this turn ends. A message now would still run in the
      // old owner's session, as them; it waits for the move instead.
      if (method === 'POST' && task.ownerOffer?.taken && !task.bot && TURN_ACTIONS.has(action ?? '')) {
        const to = getPerson(task.ownerOffer.to)?.name ?? task.ownerOffer.to;
        return json(res, 409, { error: `This chat moves to ${to} when its current step ends. Send your message after that.` });
      }
      // Incognito (incognito.ts): the task stays in its box. No other place, no terminal or command in a folder of
      // the server, no fork (the session lives in the box).
      if (task.incognito && method !== 'GET' && ['place', 'fork', 'command', 'terminal', 'open-claude'].includes(action)) return json(res, 400, { error: action === 'place' ? INCOGNITO_ONLY_HERE : 'Not for an incognito chat: it has no folder on this server.' });
      // The whole task (the list leaves out its session details, tasklist.ts): the open task's chat and panel.
      if (method === 'GET' && action === undefined && parts.length === 3) return can(ctx, task, 'read') ? json(res, 200, task) : json(res, 404, { error: 'No such chat' });
      if (method === 'GET' && action === 'events') {
        // One tool step's raw JSON input for "Copy the input as JSON" on the phones (mobile.ts slimEvents omits `input`).
        if (parts.length === 6 && parts[5] === 'input') {
          const ev = getEvents(task.id).find((e) => e.id === parts[4]);
          if (!ev || ev.kind !== 'tool' || ev.hidden) return json(res, 404, { error: 'No such step' });
          return json(res, 200, { input: ev.input });
        }
        if (parts.length !== 4) return json(res, 404, { error: 'Not found' });
        // `?since=<version>`: only what changed after that version (a reconnect, web/chatload.ts). `?limit=N`
        // (`tail` is its older name) with `before=<event id>`: a page, the chat's end without `before` (loading a chat
        // ahead, older pages as the person scrolls up). `?v=1`: the whole chat with its version. None: the whole chat
        // as a plain list (older apps). The ETag is the chat's version: an unchanged chat answers 304 before anything
        // is built.
        const q = url.searchParams;
        const since = q.get('since');
        const opts = itemOptsOf(task);
        // Every event goes out with its typed `item` (shared/items/chatitem.ts) next to its older fields; the stored
        // events stay as they are.
        if (since) {
          const r = eventsSince(task.id, since);
          return json(res, 200, 'events' in r ? { ...r, events: withItems(r.events, opts) } : r);
        }
        const fold = q.get('fold');
        const folded = q.get('folded') === '1';
        const limit = tailParam(q.get('limit') ?? q.get('tail'));
        const before = q.get('before') ?? undefined;
        const stateTag = `${task.busy ? 1 : 0}.${task.status}`;
        const tag = `ev.${eventsVersion(task.id)}.${task.owner ?? ''}.${stateTag}.${limit ?? ''}.${before ?? ''}.${q.get('v') ?? ''}.${folded ? 'f' : ''}.${fold ?? ''}`;
        if (fold) return jsonVersioned(req, res, tag, () => foldSliceForWire(withItems(getEvents(task.id), opts), fold, opts));
        if (limit) return jsonVersioned(req, res, tag, () => {
          if (folded) {
            const all = foldEventsForWire(withItems(getEvents(task.id), opts), opts);
            let end = all.length;
            if (before) {
              end = all.findIndex((e) => e.id === before);
              if (end < 0) return { events: [], older: 0, version: eventsVersion(task.id) };
            }
            const start = Math.max(0, end - limit);
            const slice = all.slice(start, end);
            const from = slice.length ? slice[0].id : undefined;
            let older = start;
            if (!before && start > 0) {
              const extra: number[] = [];
              for (const kind of ['ask', 'done', 'stack'] as const) {
                if (slice.some((e) => e.kind === kind)) continue;
                for (let j = start - 1; j >= 0; j--) {
                  if (all[j].kind !== kind) continue;
                  extra.push(j);
                  older--;
                  break;
                }
              }
              if (extra.length) {
                extra.sort((a, b) => a - b);
                slice.unshift(...extra.map((j) => all[j]));
              }
            }
            return { events: slice, older, version: eventsVersion(task.id), ...(from ? { from } : {}) };
          }
          const page = eventsPage(task.id, { limit, before });
          return { ...page, events: withItems(page.events, opts) };
        });
        if (q.get('v')) return jsonVersioned(req, res, tag, () => {
          const items = withItems(getEvents(task.id), opts);
          return { events: folded ? foldEventsForWire(items, opts) : items, older: 0, version: eventsVersion(task.id) };
        });
        return jsonVersioned(req, res, tag, () => {
          const items = withItems(getEvents(task.id), opts);
          return folded ? foldEventsForWire(items, opts) : items;
        });
      }
      // The chat as a Markdown file (web/exportmd.ts): what the chat shows, for the web, the desktop app and the phone apps alike.
      if (method === 'GET' && action === 'export.md' && parts.length === 4) {
        const md = eventsToMarkdown(task, getEvents(task.id) as unknown as WebChatEvent[], { personName: (id) => getPerson(id)?.name ?? id });
        res.writeHead(200, {
          'content-type': 'text/markdown; charset=utf-8',
          'content-disposition': exportDisposition(task.title),
          'cache-control': 'no-store',
        });
        res.end(md);
        return true;
      }
      if (method === 'GET' && action === 'panel' && parts.length === 4) {
        res.setHeader('Cache-Control', 'no-store');
        return json(res, 200, phonePanel(task, getEvents(task.id), getSettings().fullContext));
      }
      if (method === 'GET' && action === 'info') {
        const g = await gitInfoAs(task.owner ? getPerson(task.owner) : undefined, task.cwd);
        // A task in a git folder turns Developer on for its owner (web/features.ts).
        if (g.branch && !task.incognito) noteGitFolder(task.owner ?? null);
        return json(res, 200, g);
      }
      // The side pane's Files and Changes (taskfiles.ts): the task's folder on this server, read and saved as its owner.
      if (action === 'files' || action === 'changes' || action === 'file') {
        res.setHeader('Cache-Control', 'no-store');
        if (task.incognito) return json(res, 400, { error: 'Not for an incognito chat: it has no folder on this server.' });
        if (task.place && task.place !== 'mac') return json(res, 409, { error: 'This chat runs on another computer: its files are there.' });
        const owner = task.owner && isMultiplayer() ? getPerson(task.owner) : undefined;
        // Several people: always as the owner, never with the service's own rights (a task without an owner has none).
        if (isMultiplayer() && !owner) return json(res, 403, { error: 'This chat has no owner on this server.' });
        try {
          if (method === 'GET' && action === 'files' && url.searchParams.has('grep')) return json(res, 200, await grepFiles(owner, task.cwd, url.searchParams.get('grep')));
          if (method === 'GET' && action === 'files' && url.searchParams.get('all') === '1') return json(res, 200, await allFiles(owner, task.cwd));
          if (method === 'GET' && action === 'files') return json(res, 200, await readPath(owner, task.cwd, url.searchParams.get('path') ?? ''));
          if (method === 'GET' && action === 'changes') return json(res, 200, await changesOf(owner, task.cwd));
          if (method === 'POST' && action === 'file') return json(res, 200, await writePath(owner, task.cwd, body.path, body.text, body.since));
        } catch (e) {
          if (e instanceof FileError) return json(res, e.code, { error: e.message });
          throw e;
        }
        return json(res, 405, { error: 'Not allowed.' });
      }
      if (method === 'GET' && action === 'linear') return json(res, 200, await linearIssues(issueKeys(getEvents(task.id))));
      // A Bot's settings with its folder (`dir`), for its agent (`api` GET /api/tasks/self/bot); null when it is no Bot.
      if (method === 'GET' && action === 'bot') return json(res, 200, { bot: task.bot ?? null });
      // A Bot's work list (worklist.ts): its one-off items in the order they show, and its routines.
      if (method === 'GET' && action === 'work') return json(res, 200, { work: sortWork(task.work ?? []), routines: (task.workflow?.jobs ?? []).map((j) => ({ id: j.id, title: j.title ?? null, about: j.about ?? null, cron: j.cron, nextRunAt: j.paused ? null : j.nextRunAt, lastRunAt: j.lastRunAt ?? null, last: j.last ?? null, paused: !!j.paused })) });
      if (method === 'POST') {
        // A voice message whose transcription failed: transcribe the saved recording again (runner.ts). The person, or
        // this task's own agent; never another task's agent.
        if (action === 'voice-retry') {
          if (byOf(ctx, task.id).foreign) return json(res, 403, { error: 'Only the person or this chat\'s agent transcribes its voice messages again.' });
          const err = retryVoiceMessage(task.id, String(body.event ?? ''));
          return err ? json(res, 409, { error: err }) : json(res, 200, { ok: true });
        }
        // Cancel on a voice message that is still transcribing (runner.ts cancelVoiceMessage): the same people.
        if (action === 'voice-cancel') {
          if (byOf(ctx, task.id).foreign) return json(res, 403, { error: 'Only the person or this chat\'s agent cancels its voice messages.' });
          const err = cancelVoiceMessage(task.id, String(body.event ?? ''));
          return err ? json(res, 409, { error: err }) : json(res, 200, { ok: true });
        }
        if (action === 'reply') {
          const picked = String(body.text ?? '').trim();
          const mode = body.mode === 'wait' ? 'wait' : 'continue';
          // "Option + note": an option picked with the person's own text along ("EU, but keep the backups in the US").
          const note = typeof body.note === 'string' ? body.note.trim() : '';
          // A voice message (voice.ts): sent now, the agent reads it with its transcript.
          const voice = body.voice === undefined ? null : asText(voiceOf(body.voice, ctx.person), body.voiceText === true);
          if (body.voice !== undefined && !voice) return json(res, 400, { error: 'This recording is not here (record it again).' });
          if (voice) {
            if (byOf(ctx, task.id).foreign) return json(res, 400, { error: 'Only the person sends voice messages.' });
            if (commandRefused(ctx, task, picked)) return json(res, 403, { error: commandRefused(ctx, task, picked) });
            if (!claimVoice(voice.id, task.id)) return json(res, 200, { ok: true });
            if (task.status === 'archived' || task.remindAt) updateTask(task.id, { status: task.status === 'archived' ? 'input' : task.status, remindAt: null });
            sideFirstMessage(task, picked, voice.id);
            void sendAs(ctx, task.id, picked, mode, typeof body.askId === 'string' && !found0(task.id, body.askId)?.proposal ? body.askId : undefined, undefined, voice);
            return json(res, 200, { ok: true });
          }
          if (!picked) return json(res, 400, { error: 'Empty reply' });
          // The code from claude.ai for the moved session's sign-in card (movedsignin.ts): it goes to the sign-in, never
          // to an agent.
          const signIn = claudeCodeReply(ctx, task.id, typeof body.askId === 'string' ? body.askId : undefined, picked);
          if (signIn) return json(res, signIn.status, signIn.body);
          // A merge or split card (streams.ts): Taskdesk answers it, not the agent. Only its buttons answer it; other
          // text (the iPhone sends the newest open card's id with a typed message) goes to the agent as a message.
          const found = typeof body.askId === 'string' ? getEvents(task.id).find((e): e is AskEv => e.id === body.askId && e.kind === 'ask') : undefined;
          // An agent's issue text for GitHub (bugreport.ts offerDraft): the person's Send is the approval and Taskdesk
          // starts the task that posts it; then the pick goes to the agent like any answer to its card.
          let draftAnswer: unknown;
          if (found?.report && !found.proposal && /^report-(send|email|no)$/.test(picked.split('\n\n')[0])) {
            // A second click (another device, a double tap) or a card already closed: nothing goes to the agent.
            if (found.answered) return json(res, 409, { error: found.closed ? 'This card is closed.' : 'This card was already answered.' });
            const r = await answerDraft(ctx, task, found, ({ 'report-send': 'github', 'report-email': 'email' } as const)[picked.split('\n\n')[0]] ?? false, [picked.split('\n\n').slice(1).join('\n\n'), note].filter(Boolean).join('\n\n'));
            if (r.status >= 400) return json(res, r.status, r.body);
            draftAnswer = r.body;
          }
          const card = found?.proposal ? found : undefined;
          if (card && card.options.some((o) => (o.reply ?? o.label) === picked)) {
            if (card.answered) return json(res, 409, { error: 'This card was already answered.' });
            if (note && commandRefused(ctx, task, note)) return json(res, 403, { error: commandRefused(ctx, task, note) });
            const r = await answerProposal(ctx, task, card, picked, note, body.client);
            // A bug report's note goes into the report (answerProposal), not to the agent.
            if (note && r.status < 400 && card.proposal?.kind !== 'bug') void sendAs(ctx, task.id, note, mode);
            return json(res, r.status, r.body);
          }
          const text = withNote(picked, note);
          const by = byOf(ctx, task.id);
          if (by.foreign && task.incognito) return json(res, 400, { error: 'An incognito chat reads only what its person writes.' });
          // A message that starts with a command ("/compact", a skill) runs it in the session: only who may change the
          // task's model may do that (its owner), not a teammate who only writes in a Bot's thread.
          if (!by.foreign && commandRefused(ctx, task, text)) return json(res, 403, { error: commandRefused(ctx, task, text) });
          // A reply that is refused above reopens nothing: the task and its side chats stay in Archive.
          if (task.status === 'archived' || task.remindAt) updateTask(task.id, { status: task.status === 'archived' ? 'input' : task.status, remindAt: null });
          if (by.foreign) {
            // Another task's agent: a note, not the person's answer. It answers none of the person's cards (their run
            // buttons and options stay) and does not count as the person's message.
            activity(task.id, 'reply', 'Message from the agent of', { ref: by.ref });
            void send(task.id, `[A note from the agent of the chat "${by.ref?.title ?? 'another chat'}", not from ${ownerName(task)}.]\n${text}`, mode, 'system', undefined, { origin: { kind: 'agent', ...(by.ref?.id ? { taskId: by.ref.id } : {}) } });
            return json(res, 200, { ok: true });
          }
          sideFirstMessage(task, text);
          void sendAs(ctx, task.id, text, mode, typeof body.askId === 'string' && !found?.proposal ? body.askId : undefined);
          return json(res, 200, draftAnswer ?? { ok: true });
        }
        if (action === 'stack-pick' || action === 'stack-undo' || action === 'stack-close') {
          // A decision stack's card (docs/cards.md "Decision stack"): the person's own decision, never an agent's.
          if (ctx.actor.kind === 'agent') return json(res, 403, { error: 'Only a person decides the cards of a decision stack.' });
          const stackId = String(body.stack ?? '');
          const cardId = String(body.card ?? '');
          const person = actorPerson(ctx) ?? task.owner ?? undefined;
          const who = userName(person ?? currentPerson());
          if (action === 'stack-close') {
            const r = closeStack(task.id, stackId, who, !!body.reopen);
            return r.ok ? json(res, 200, r) : json(res, r.status, r);
          }
          if (action === 'stack-undo') {
            const r = await undoCard(task.id, stackId, cardId, who);
            return r.ok ? json(res, 200, r) : json(res, r.status, r);
          }
          const skip = Array.isArray(body.skip) ? (body.skip as unknown[]).map(Number) : undefined;
          const r = pickCard(task.id, stackId, { card: cardId, option: Number(body.option), rev: Number(body.rev), note: typeof body.note === 'string' ? body.note : undefined, skip, ...(person ? { by: person } : {}) });
          if (r.ok && (task.status === 'archived' || task.remindAt)) updateTask(task.id, { status: task.status === 'archived' ? 'input' : task.status, remindAt: null });
          return r.ok ? json(res, 200, r) : json(res, r.status, r);
        }
        if (action === 'explain' || action === 'stack-ask') {
          // A question on a card (cardqa.ts; docs/cards.md "Questions on a card"): "?" under an option or a next step
          // (no text: the default "Explain …"), or the person's own question on an option or the whole card. It is
          // stored on the card, the agent answers into it (card_answer); nothing is picked and every card keeps its
          // buttons (send with `explain`).
          const person = actorPerson(ctx) ?? task.owner ?? undefined;
          const who = userName(person ?? currentPerson());
          const index = body.index === undefined || body.index === null || body.index === '' ? undefined : Number(body.index);
          const text = typeof body.text === 'string' ? body.text.slice(0, 2000) : undefined;
          const target = action === 'stack-ask' ? { stack: String(body.stack ?? ''), card: String(body.card ?? ''), index } : { cardId: String(body.cardId ?? ''), index };
          const asked = task.incognito ? null : askOnCard(task.id, target, text, who, person);
          if (!asked) {
            // Incognito (no taskdesk tools) and old cards: the plain Explain message, answered in the chat.
            const ex = action === 'explain' && index !== undefined ? explainText(getEvents(task.id), String(body.cardId ?? ''), index, who) : null;
            if (!ex) return json(res, 400, { error: 'No such card or option.' });
            if (task.status === 'archived' || task.remindAt) updateTask(task.id, { status: task.status === 'archived' ? 'input' : task.status, remindAt: null });
            void sendAs(ctx, task.id, ex.text, 'wait', undefined, ex.note);
            return json(res, 200, { ok: true });
          }
          if (task.status === 'archived' || task.remindAt) updateTask(task.id, { status: task.status === 'archived' ? 'input' : task.status, remindAt: null });
          void send(task.id, asked.chat, 'wait', 'person', undefined, { person: actorPerson(ctx) ?? null, explain: asked.note, cardQ: asked.ref });
          return json(res, 200, { ok: true, question: asked.question });
        }
        if (action === 'next') {
          // A next-step button on the done card: go on here, or start a new task in the same folder. A new task never
          // archives this one: the person may still want to go on here; Archive stays its own click.
          const done = [...getEvents(task.id)].reverse().find((e): e is Extract<ChatEvent, { kind: 'done' }> => e.kind === 'done');
          // The note picked along. From another task's agent it is labelled as that agent's note (like `reply`), never
          // the person's own words; and a note that starts with a command runs only for who may run one (commandRefused).
          const by = byOf(ctx, task.id);
          const rawNote = typeof body.note === 'string' ? body.note.trim() : '';
          if (rawNote && !by.foreign && commandRefused(ctx, task, rawNote)) return json(res, 403, { error: commandRefused(ctx, task, rawNote) });
          const stepNote = rawNote && by.foreign ? `[A note from the agent of the chat "${by.ref?.title ?? 'another chat'}", not from ${ownerName(task)}.]\n${rawNote}` : rawNote;
          if (Array.isArray(body.indices)) {
            // Several steps at once: the "here" ones go to this task as one message; each "new" one starts its own
            // task. This task stays where it is.
            const indices = [...new Set((body.indices as unknown[]).map(Number))].filter((i) => Number.isInteger(i) && done?.nextSteps?.[i] && done.nextSteps[i].kind !== 'remind');
            if (!done || !indices.length) return json(res, 400, { error: 'No such next step.' });
            if (done.chosen !== undefined || nextInFlight.has(done.id)) return json(res, 409, { error: 'A next step of this card was already chosen.' });
            const steps = indices.map((i) => done.nextSteps![i]);
            const here = steps.filter((st) => st.kind === 'here');
            const fresh = steps.filter((st) => st.kind === 'new');
            if (fresh.length && !fs.existsSync(task.cwd)) return json(res, 400, { error: 'The folder of this chat does not exist any more.' });
            const newTaskIds: string[] = [];
            nextInFlight.add(done.id);
            try {
              if (fresh.length) {
                const want = listProviders().some((x) => x.id === (task.provider ?? 'claude')) ? (task.provider ?? 'claude') : defaultProvider(task.owner ?? currentPerson()).provider;
                const model = await modelFor(getProvider(want), want === (task.provider ?? 'claude') ? task.model : undefined);
                if (model === null) return json(res, 400, { error: `Pick a model for ${getProvider(want).name} first.` });
                // Only new tasks picked: the person's note goes to each of them (with a "here" step it goes to this task).
                const freshNote = !here.length ? stepNote : '';
                for (const st of fresh) {
                  const prompt = `${withNote(st.prompt ?? '', freshNote)}\n\n(Follow-up from the Taskdesk chat "${task.title}".)`;
                  const next = createTask({ prompt, cwd: task.cwd, provider: want, model, title: st.label, place: task.place, ...origin(ctx, task.owner) });
                  void sendAs(ctx, next.id, prompt, 'continue');
                  void summarize(next.id);
                  newTaskIds.push(next.id);
                }
              }
              patchEvent(task.id, done.id, { chosen: indices[0], chosenMany: indices, ...(newTaskIds.length ? { newTaskIds, newTaskId: newTaskIds[0] } : {}) });
            } finally {
              nextInFlight.delete(done.id);
            }
            if (here.length) {
              if (task.status === 'archived' || task.remindAt) updateTask(task.id, { status: 'input', remindAt: null });
              const replies = here.map((st) => st.reply?.trim() || st.label);
              const nextNote = stepNote;
              const started = fresh.length ? `\n\n(Started as their own chats: ${fresh.map((st) => st.label).join(', ')}.)` : '';
              const text = withNote(replies.length === 1 ? replies[0] + started : `${userName(task.owner ?? currentPerson())} picked several next steps at once. Do all of them:\n${replies.map((r, i) => `${i + 1}. ${r}`).join('\n')}${started}`, nextNote);
              void sendAs(ctx, task.id, text, 'continue');
              return json(res, 200, { ok: true, newTaskIds, archived: false });
            }
            return json(res, 200, { ok: true, newTaskIds, archived: false });
          }
          const index = Number(body.index);
          const step = done?.nextSteps?.[index];
          if (!done || !step) return json(res, 400, { error: 'No such next step.' });
          if (done.chosen !== undefined || nextInFlight.has(done.id)) return json(res, 409, { error: 'A next step of this card was already chosen.' });
          if (step.kind === 'remind') {
            // Not a choice that ends the card: the task hides until then and comes back with the card still open.
            if (!can(ctx, task, 'remind')) return json(res, 403, { error: deniedMessage(task, 'remind') });
            // Set once per card: a second click (a stale card, a double tap) makes no second reminder.
            if (done.reminded?.includes(index)) return json(res, 200, { ok: true, already: true });
            const r = resolveRemind(task, { step: index });
            if ('error' in r) return json(res, 400, { error: r.error });
            const done2 = await remindTask(ctx, task, r.until, r.then, r.title);
            if (done2.error) return json(res, 400, { error: done2.error });
            patchEvent(task.id, done.id, { reminded: [...(done.reminded ?? []), index] });
            return json(res, 200, { ok: true, until: r.until, ...(done2.newTaskId ? { newTaskId: done2.newTaskId } : {}) });
          }
          if (step.kind === 'here') {
            patchEvent(task.id, done.id, { chosen: index });
            if (task.status === 'archived' || task.remindAt) updateTask(task.id, { status: 'input', remindAt: null });
            void sendAs(ctx, task.id, withNote(step.reply?.trim() || step.label, stepNote), 'continue');
            return json(res, 200, { ok: true });
          }
          if (!fs.existsSync(task.cwd)) return json(res, 400, { error: 'The folder of this chat does not exist any more.' });
          nextInFlight.add(done.id);
          let nextId: string;
          try {
            const want = listProviders().some((x) => x.id === (task.provider ?? 'claude')) ? (task.provider ?? 'claude') : defaultProvider(task.owner ?? currentPerson()).provider;
            const model = await modelFor(getProvider(want), want === (task.provider ?? 'claude') ? task.model : undefined);
            if (model === null) return json(res, 400, { error: `Pick a model for ${getProvider(want).name} first.` });
            const prompt = `${withNote(step.prompt ?? '', stepNote)}\n\n(Follow-up from the Taskdesk chat "${task.title}".)`;
            // The follow-up runs in the same folder, so it belongs to the same person (whoever picked the step).
            const next = createTask({ prompt, cwd: task.cwd, provider: want, model, title: step.label, place: task.place, ...origin(ctx, task.owner) });
            void sendAs(ctx, next.id, prompt, 'continue');
            void summarize(next.id);
            patchEvent(task.id, done.id, { chosen: index, newTaskId: next.id });
            nextId = next.id;
          } finally {
            nextInFlight.delete(done.id);
          }
          return json(res, 200, { ok: true, newTaskId: nextId });
        }
        if (action === 'todo') {
          // The person turned off agent edits of their to-dos (settings.ts `agentTodos`).
          if ((ctx.actor.kind === 'agent' || !!ctx.via) && getSettings(task.owner ?? null).agentTodos === 'off') return json(res, 403, { error: 'This person turned off agent edits of their to-dos (Settings › To-dos › AI agents).' });
          // Ticks or unticks a to-do of the latest done card. The card offers Archive only when none is open.
          const done = [...getEvents(task.id)].reverse().find((e): e is Extract<ChatEvent, { kind: 'done' }> => e.kind === 'done' && !e.hidden);
          const index = Number(body.index);
          if (!done?.todos?.[index]) return json(res, 400, { error: 'No such to-do.' });
          // Edits from the to-do list (due, remind, group, text): only the fields given; `done` only when given.
          const edit = ['due', 'remind', 'group', 'text'].some((k) => k in body);
          let fields: Record<string, unknown> = {};
          if (edit) {
            try {
              fields = cardTodoFields(task.owner ?? null, done.todos[index], body);
            } catch (e) {
              return json(res, 400, { error: (e as Error).message });
            }
          }
          const todos = done.todos.map((t, i) => {
            if (i !== index) return t;
            const next = { ...t, ...fields };
            for (const k of Object.keys(next) as (keyof typeof next)[]) if (next[k] === undefined) delete next[k];
            if (edit && !('done' in body)) return next;
            const { doneAt: _was, ...rest } = next;
            return body.done !== false ? { ...rest, done: true, doneAt: Date.now() } : { ...rest, done: false };
          });
          patchEvent(task.id, done.id, { todos });
          return json(res, 200, { ok: true });
        }
        if (action === 'model') {
          // Automatic again: the router picks the subscription and its model before the next turn.
          if (isAuto(body)) {
            if (task.route) return json(res, 200, { ok: true });
            const start = autoStart(task.owner ?? currentPerson());
            if (!start) return json(res, 400, { error: 'Automatic needs a subscription that is ready: Claude, ChatGPT (Codex) or Google (Antigravity). Add one in ⇧A.' });
            updateTask(task.id, {
              provider: start.provider === 'claude' ? undefined : start.provider,
              model: start.model,
              route: { pick: 'pending' },
              ...(!isRunning(task.id) ? { liveMessages: engineCan(engineOf(getProvider(start.provider)), 'liveMessages') } : {}),
            });
            activity(task.id, 'provider', 'Model: Automatic', { by: byOf(ctx, task.id) });
            return json(res, 200, { ok: true });
          }
          const current = task.provider ?? 'claude';
          const asked = body.provider ? String(body.provider) : inferProvider(body.model, current);
          // One provider per agent (providers.ts baseIdOf): picking the agent keeps the account the task is on.
          const want = asked === baseIdOf(current) ? current : asked;
          if (!listProviders().some((x) => x.id === want)) return json(res, 400, { error: `No provider "${want}".` });
          const p = getProvider(want);
          const noIncog = task.incognito ? (unsupported(engineOf(p), 'incognito', p.name) ?? incognitoEngineProblem(engineOf(p), p.name)) : null;
          if (noIncog) return json(res, 400, { error: noIncog });
          if (task.place && task.place !== 'mac') {
            const place = getPlace(task.place, task.owner ?? currentPerson());
            const placeName = place.id === task.place ? place.name : task.place;
            const elsewhere = elsewhereProblem(p, placeName, hubName(), isRemote(place)) ?? (place.mac ? macAgentProblem(p, task.owner ?? currentPerson()) : null);
            if (elsewhere) return json(res, 400, { error: elsewhere });
          }
          const model = await modelFor(p, body.model);
          if (model === null) return json(res, 400, { error: `Pick a model for ${p.name} first.` });
          // A move at a usage limit is for the limit only: the task goes back to the subscription it left once that has room (backOf, as the automatic moves).
          const leaving = getProvider(current);
          const until = task.pending === 'limit' && leaving.kind === 'claude' && !isServer() ? (task.limitResetsAt ?? Date.now() + 3_600_000) : undefined;
          // A removed provider reads as Claude (getProvider): it is no home.
          const from = task.pending === 'limit' && leaving.id === current ? backOf(task, leaving, p, until) : null;
          setTaskModel(ctx, task, p.id, model, from ? getProvider(from.provider).name : undefined);
          updateTask(task.id, { limitFrom: from });
          // A task that waits for a usage limit goes on at once on the new model.
          if (task.pending === 'limit' && !isRunning(task.id)) {
            updateTask(task.id, { limitResetsAt: null });
            void send(task.id, `${userName()} moved this chat to ${modelLabel(p, model)}${task.limitNoModel ? '' : ' after the usage limit'}. Continue where you stopped.`, 'continue', 'system', undefined, { resume: true });
          }
          return json(res, 200, { ok: true });
        }
        if (action === 'priority') {
          // Priority on (optionally for `minutes`) or off: pinned at the top, a pop-up over other tasks, time-sensitive push.
          const on = body.on !== false;
          const value = on ? priorityFor(body.minutes) : null;
          updateTask(task.id, { priority: value });
          const left = value?.until ? ` for ${priorityLeft({ priority: value })}` : '';
          activity(task.id, 'priority', on ? `Priority${left}: pinned at the top, its questions pop up` : 'Priority off', { by: byOf(ctx, task.id) });
          return json(res, 200, { ok: true, priority: value });
        }
        if (action === 'side') {
          // The person's +, or this task's own agent (open_side_chat): another task's agent does not start a session in
          // someone's task (it would run as that task's owner, with its brief read as their words).
          if (byOf(ctx, task.id).foreign) return json(res, 403, { error: 'Only the person or this chat\'s own agent opens a side chat here.' });
          const r = await openSideChat(ctx, task, { title: typeof body.title === 'string' ? body.title : undefined, brief: typeof body.brief === 'string' ? body.brief : undefined });
          return 'error' in r ? json(res, 400, r) : json(res, 200, { ok: true, ...r, task: getTask(r.newTaskId) });
        }
        if (action === 'pin') {
          // Pinned on or off for the person who asks (web/pins.ts): a Pinned group on top of their sidebar, like Claude
          // desktop. Each person's own (`pins`, keyed by person id, '' in single-user mode); a view setting, so no
          // activity row in the chat. The older one-for-all `pinned` becomes the owner's pin here.
          const on = body.on !== false;
          const pins = pinsAfter(task, ctx.person ?? '', on, Date.now());
          updateTask(task.id, { pins, pinned: null });
          return json(res, 200, { ok: true, pins });
        }
        if (action === 'card-tick') {
          // A card's tickbox (a blocked-site card's Report to Taskdesk, siteblock.ts): the owner's own click only.
          const notOwner = isMultiplayer() && (task.owner ?? null) !== ctx.person;
          if (personOnly(ctx) || notOwner) return json(res, 403, { error: 'Only the owner of this task changes this, by their own click.' });
          const ev = getEvents(task.id).find((e): e is AskEv => e.id === body.askId && e.kind === 'ask');
          if (!ev?.tick) return json(res, 404, { error: 'No card with a tickbox here.' });
          if (ev.answered || ev.closed) return json(res, 409, { error: 'This card was already answered.' });
          patchEvent(task.id, ev.id, { tick: { ...ev.tick, on: body.on === true } });
          return json(res, 200, { ok: true, on: body.on === true });
        }
        if (action === 'seen') {
          // Read (default) or marked unread for the person who asks (web/unread.ts): a view setting, no activity row.
          const seen = { ...(task.seen ?? {}), [ctx.person ?? '']: body.unread === true ? -1 : Date.now() };
          updateTask(task.id, { seen });
          return json(res, 200, { ok: true, seen });
        }
        if (action === 'traits') {
          // The whole set of the model's options (web/modeloptions.ts); {} = back to the model's defaults (or the
          // routing mode's). Applies from the next turn.
          const traits = parseTraits(body.traits);
          if (!traits) return json(res, 400, { error: 'traits: an object of at most 16 picks, each a string (at most 40 characters) or true/false' });
          const want: Traits | undefined = Object.keys(traits).length ? traits : undefined;
          if (sameTraits(want, task.traits)) return json(res, 200, { ok: true, traits: want ?? null });
          updateTask(task.id, { traits: want });
          const options = await taskOptions(task);
          const detail = triggerDetail(options, want) || 'Default';
          const when = isRunning(task.id) ? ' from the next message' : '';
          activity(task.id, 'provider', `Reasoning: ${detail}${when}`, { by: byOf(ctx, task.id) });
          return json(res, 200, { ok: true, traits: want ?? null });
        }
        if (action === 'route-mode') {
          // Automatic's mode for this task only (the reply box's model picker); the person's setting stays as it is.
          const mode = body.mode as RouteMode;
          if (!ROUTE_MODES.includes(mode)) return json(res, 400, { error: 'mode must be economy, balanced or quality' });
          if (!task.route) return json(res, 400, { error: 'This chat does not use Automatic.' });
          if (task.route.mode === mode) return json(res, 200, { ok: true, mode });
          await setTaskRouteMode(task.id, mode);
          const when = isRunning(task.id) ? ' from the next message' : '';
          activity(task.id, 'provider', `Automatic: ${mode.charAt(0).toUpperCase()}${mode.slice(1)}${when}`, { by: byOf(ctx, task.id) });
          return json(res, 200, { ok: true, mode });
        }
        if (action === 'context') {
          // `full`: the model's whole 1M window for this task; `default` (or anything else): back to 400k.
          // The person's own default (Settings › AI providers › Advanced, fullContext) holds when the task has none.
          const full = body.window === 'full' || body.window === FULL_WINDOW;
          const personFull = task.channel !== 'whatsapp' && getSettings(task.owner ?? currentPerson()).fullContext;
          const isFull = task.contextWindow ? task.contextWindow >= FULL_WINDOW : personFull;
          if (full === isFull) return json(res, 200, { ok: true, contextWindow: task.contextWindow ?? null });
          // Back to the default: no window of its own, unless the person's default is 1M (then 400k for this task).
          const own = full ? (personFull ? undefined : FULL_WINDOW) : personFull ? (compactWindow() ?? 400_000) : undefined;
          updateTask(task.id, { contextWindow: own });
          const when = isRunning(task.id) ? ' from the next message' : '';
          activity(task.id, 'provider', full ? `Context window: 1M, compacts only near it${when}` : `Context window: ${Math.round((task.channel === 'whatsapp' ? CHAT_WINDOW : (compactWindow() ?? 400_000)) / 1000)}k${when}`, { by: byOf(ctx, task.id) });
          return json(res, 200, { ok: true, contextWindow: own ?? null });
        }
        if (action === 'slash') {
          // /context, /status, /usage, /todos, /agents: the result goes into the chat as a block (slashout.ts).
          const name = SLASH_OUT[String(body.name ?? '').replace(/^\//, '')];
          if (!name) return json(res, 400, { error: 'Not a command Taskdesk prints.' });
          const text = slashOutput(name, await slashData(task, name));
          addEvent(task.id, { kind: 'slash', name: `/${String(body.name).replace(/^\//, '')}`, text });
          return json(res, 200, { ok: true });
        }
        if (action === 'clear') {
          // Claude Code's /clear: the next message starts a new session; the chat stays as it is.
          if (task.incognito) return json(res, 400, { error: 'An incognito chat keeps its session to itself.' });
          if (isRunning(task.id)) return json(res, 409, { error: 'The agent is working: clear the conversation when it is done.' });
          if (!task.sessionId) return json(res, 200, { ok: true, already: true });
          updateTask(task.id, { sessionId: null, lastUuid: null, resumeAt: null, contextUsed: undefined, reportedContext: undefined });
          activity(task.id, 'provider', 'Conversation cleared: the next message starts a new session', { by: byOf(ctx, task.id) });
          return json(res, 200, { ok: true });
        }
        if (action === 'compact') {
          // Compact the session by hand (Claude Code's /compact): the agent summarizes the conversation and goes on
          // from the summary. Only between turns: a command the CLI reads in the middle of one compacts the wrong turn.
          if (task.incognito) return json(res, 400, { error: 'An incognito chat keeps its session to itself.' });
          const cp = getProvider(task.provider);
          const noCompact = unsupported(engineOf(cp), 'compact', cp.name);
          if (noCompact) return json(res, 400, { error: noCompact });
          if (isRunning(task.id)) return json(res, 409, { error: 'The agent is working: compact it when it is done.' });
          // The compaction runs as that message's turn; the answer comes at once (the row appears in the chat, an
          // error the CLI reports shows up there too).
          void sendAs(ctx, task.id, '/compact', 'continue');
          return json(res, 200, { ok: true });
        }
        if (action === 'place') {
          const want = String(body.place ?? 'mac');
          if (ctx.person !== null && want !== 'mac' && want !== MAC_PLACE) return json(res, 400, { error: LOCAL_ONLY });
          const p = listPlaces(task.owner ?? ctx.person).find((x) => x.id === want);
          if (!p) return json(res, 400, { error: want === MAC_PLACE ? 'No computer is paired: open the desktop app on your computer and allow it (⇧D).' : `No place "${want}".` });
          if ((task.place ?? 'mac') === p.id) return json(res, 200, { ok: true, place: p.id });
          // Its agent must run there: not a model that runs only here, not an agent that is not installed (or signed
          // in) on that computer (agentready.ts). The task stays where it is, and the one line says why.
          if (p.mac) {
            const prov = getProvider(task.provider);
            const no = elsewhereProblem(prov, p.name, hubName(), false) ?? macAgentProblem(prov, task.owner ?? ctx.person ?? null);
            if (no) return json(res, 400, { error: no });
          }
          // An agent moves a task to the person's Mac only when they let their Mac run without asking (their setting,
          // never the agent's); else the owner allows it on a card. Another person's move always gets the card.
          if (p.mac && (ctx.actor.kind === 'agent' || !!ctx.via || (isMultiplayer() && (task.owner ?? null) !== ctx.person))) {
            const own = (ctx.actor.kind === 'agent' || !!ctx.via) && (ctx.person ?? null) === (task.owner ?? null);
            if (!own || !macAuto(task.owner ?? null).on) {
              const r = proposeMacMove(task, p.name);
              return json(res, r.ok ? 202 : 409, { asked: r.ok, text: r.text });
            }
            logMac({ at: Date.now(), person: task.owner ?? '', taskId: task.id, command: `move the chat to ${p.name}`, approvedBy: autoBy(task.owner ?? null), exitCode: 0, ms: 0 });
          }
          updateTask(task.id, { place: p.id === 'mac' ? undefined : p.id });
          activity(task.id, 'place', `Moved to ${p.name}${isRunning(task.id) ? ' from the next message' : ''}`, { by: byOf(ctx, task.id) });
          goOnAfterMove(task.id, p.name);
          // Every place runs with this Mac's account, so a move does not help at a usage limit: the task still waits.
          return json(res, 200, { ok: true, place: p.id });
        }
        if (action === 'start-now') {
          // Waiting for room (placement.ts): the person starts it on this server now.
          if (!task.placeWait) return json(res, 400, { error: 'This chat is not waiting for room.' });
          startHeld(task.id, null, `Started now on ${getPlace('mac').name}.`);
          return json(res, 200, { ok: true });
        }
        if (action === 'brief') {
          void summarize(task.id);
          return json(res, 200, { ok: true });
        }
        // Names the task again with the small model (and writes its summary again), over any title: a one-time rename.
        if (action === 'retitle') {
          await summarize(task.id, { force: true });
          const t = getTask(task.id);
          return json(res, 200, { ok: true, title: t?.title, brief: t?.brief });
        }
        if (action === 'archive') {
          stop(task.id);
          updateTask(task.id, { status: 'archived', pending: null, remindAt: null });
          archiveSideChats(task);
          activity(task.id, 'archive', 'Archived', { by: byOf(ctx, task.id) });
          return json(res, 200, { ok: true });
        }
        if (action === 'unarchive') {
          updateTask(task.id, { status: 'input', pending: 'reply', remindAt: null });
          activity(task.id, 'unarchive', 'Unarchived', { by: byOf(ctx, task.id) });
          return json(res, 200, { ok: true });
        }
        if (action === 'remind') {
          // A "remind" step of the done card is set once: a second click (a stale card, a double tap) makes no second reminder.
          const card = body.step !== undefined ? [...getEvents(task.id)].reverse().find((e): e is Extract<ChatEvent, { kind: 'done' }> => e.kind === 'done') : undefined;
          if (card?.reminded?.includes(Number(body.step))) return json(res, 200, { ok: true, already: true });
          const r = resolveRemind(task, body);
          if ('error' in r) return json(res, 400, { error: r.error });
          const done2 = await remindTask(ctx, task, r.until, r.then, r.title, body.tz);
          if (done2.error) return json(res, 400, { error: done2.error });
          if (card) patchEvent(task.id, card.id, { reminded: [...(card.reminded ?? []), Number(body.step)] });
          return json(res, 200, { ok: true, until: r.until, ...(done2.newTaskId ? { newTaskId: done2.newTaskId } : {}) });
        }
        if (action === 'restore') {
          // Undo (Z): put back the status, pending and reminder from before an action; a task that was stopped by it goes on.
          const STATUSES = ['working', 'input', 'archived'];
          const PENDINGS = ['ask', 'done', 'reply', 'stopped', 'error', 'limit'];
          if (!STATUSES.includes(String(body.status))) return json(res, 400, { error: 'Unknown status' });
          // Working between turns (the orchestrator deciding, a retry's countdown, a wait for the computer): the archive's
          // stop ended that, so nothing goes on by itself; the task comes back in Needs you with Resume (#2616).
          const stopped = body.status === 'working' && body.resume !== true && !isRunning(task.id);
          const status = stopped ? 'input' : body.status as Task['status'];
          const pending = stopped ? 'stopped' : PENDINGS.includes(String(body.pending)) ? (body.pending as Task['pending']) : null;
          const remindAt = Number.isFinite(Number(body.remindAt)) && Number(body.remindAt) > Date.now() ? Number(body.remindAt) : null;
          // The state before the undo, read before updateTask changes the task.
          const was = { status: task.status, remindAt: task.remindAt };
          updateTask(task.id, { status, pending, remindAt });
          if (body.status === 'archived' && was.status !== 'archived') archiveSideChats(task);
          if (was.status === 'archived' && body.status !== 'archived') activity(task.id, 'unarchive', 'Unarchived (undo)', { by: byOf(ctx, task.id) });
          else if (body.status === 'archived' && was.status !== 'archived') activity(task.id, 'archive', 'Archived again (undo)', { by: byOf(ctx, task.id) });
          else if (was.remindAt && !remindAt) activity(task.id, 'unremind', 'Reminder removed (undo)', { by: byOf(ctx, task.id) });
          if (body.resume === true && !isRunning(task.id)) {
            void send(task.id, `${userName()} archived this chat by mistake and took it back; that stopped you. Check where you stopped and continue.`, 'continue', 'system');
          }
          return json(res, 200, { ok: true });
        }
        if (action === 'unremind') {
          if (task.remindAt) activity(task.id, 'unremind', 'Reminder removed', { by: byOf(ctx, task.id) });
          updateTask(task.id, { remindAt: null });
          return json(res, 200, { ok: true });
        }
        if (action === 'unschedule') {
          // One scheduled run (jobId), or the whole workflow.
          const jobs = task.workflow?.jobs ?? [];
          const left = typeof body.jobId === 'string' ? jobs.filter((j) => j.id !== body.jobId) : [];
          updateTask(task.id, { workflow: left.length ? { jobs: left } : null });
          const gone = jobs.filter((j) => !left.includes(j));
          if (gone.length) activity(task.id, 'unschedule', left.length ? `Scheduled run ${gone.map((j) => j.cron).join(', ')} removed` : 'Schedule ended', { by: byOf(ctx, task.id) });
          return json(res, 200, { ok: true });
        }
        if (action === 'handover') {
          if (typeof body.to !== 'string' || !body.to.trim()) return json(res, 400, { error: 'Choose a person to hand this chat to.' });
          const r = handoverOffer(ctx, task, body.to.trim());
          return 'error' in r ? json(res, r.status, { error: r.error }) : json(res, 200, { ok: true, ...r });
        }
        if (action === 'take-bot') {
          // The person a task or Bot was offered to takes it over, or says no (`no: true`).
          const r = body.no === true ? declineHandover(ctx, task) : takeHandover(ctx, task);
          return 'error' in r ? json(res, r.status, { error: r.error }) : json(res, 200, { ok: true, ...r });
        }
        if (action === 'bot') {
          // Make the task a Bot, change it (only the fields given) or end it (`off: true`); docs/bots.md.
          // An agent (also a Bot on itself, through the api tool) may do all a person does in Bot settings; a higher
          // budget only as a proposal the person approves on a card: a text a Bot reads can never give it more money.
          const byAgent = ctx.actor.kind === 'agent' || !!ctx.via;
          const goalRequest = body.goal as { action?: string; id?: string } | null | undefined;
          if (goalRequest?.action === 'preview-track') {
            const owner = !byAgent && (!isMultiplayer() || (task.owner ?? null) === ctx.person);
            const goal = metrics(task.bot).find((g) => g.id === goalRequest.id);
            const job = trackingJob(goal, task.workflow?.jobs ?? [], owner, personZone(task.owner) ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
            if ('error' in job) return json(res, 400, job);
            return json(res, 200, { firstCheck: job.nextRunAt, timeZone: job.tz });
          }
          if (body.off === true) {
            if (task.bot) activity(task.id, 'schedule', `No longer a Bot (was ${task.bot.name})`, { by: byOf(ctx, task.id) });
            const goals = metrics(task.bot);
            const jobs = goals.length ? task.workflow?.jobs.filter(job => !goals.some(g => g.id === job.id)) : undefined;
            updateTask(task.id, { bot: null, ownerOffer: null, ...(jobs ? { workflow: jobs.length ? { jobs } : null } : {}) });
            syncOfferCard(task.id);
            dropStaleGrants({ ...task, bot: null });
            return json(res, 200, { ok: true, bot: null });
          }
          if (task.incognito || task.channel) return json(res, 400, { error: 'This chat cannot be a Bot.' });
          if (!task.bot && !botsShown(ctx.person)) return json(res, 403, { error: 'Bots are turned off for you (Settings › Chats › Show Bots, or TASKDESK_BOTS on the server).' });
          // Hand the Bot over (`owner`): an offer to someone on its team; it changes hands only when they take it
          // (take-bot). Only the owner's own click: never an agent (a text an agent reads must not give a Bot away).
          const wantOwner = typeof body.owner === 'string' && body.owner ? body.owner : null;
          const bot = botFrom(body, task.bot, task.id, Date.now(), task.bot ? [] :
            listFor(ctx).flatMap(t => t.bot && t.status !== 'archived' ? [t.bot.face] : []));
          if ('error' in bot) return json(res, 400, { error: bot.error });
          // Who works with the Bot is the person's own click: an agent may take people off its team, but neither adds
          // anyone (they would see the Bot and its cards, and lend it their protected connectors) nor makes someone
          // else its manager.
          if (byAgent) {
            const had = new Set(task.bot?.team ?? []);
            const added = (bot.team ?? []).some((p) => p !== task.owner && !had.has(p));
            const manager = bot.manager && bot.manager !== task.owner ? bot.manager : null;
            if (added || (manager && manager !== (task.bot?.manager ?? null))) return json(res, 403, { error: 'Only the person adds people to a Bot\'s team or makes someone its manager.' });
            if (bot.level > (task.bot?.level ?? 1)) return json(res, 403, { error: 'Only the person can raise a Bot\'s autonomy level.' });
          }
          // A higher budget from an agent is only a proposal: the budget stays and the person gets a card (answerProposal).
          let budgetAsk: string | null = null;
          if (byAgent && raisesBudget(task.bot, bot)) {
            const want = bot.budget;
            bot.budget = task.bot?.budget ?? 0;
            budgetAsk = proposeBudget(task, bot, want, typeof body.why === 'string' ? body.why.trim().slice(0, 400) : '');
          }
          const peopleError = normalizeBotPeople(bot, task.owner);
          if (peopleError) return json(res, 400, { error: peopleError });
          const was = task.bot;
          // Its wake-ups are fresh runs: the jobs it has become fresh (bots.ts).
          let jobs = task.workflow?.jobs;
          if (body.goal !== undefined) {
            if (!task.bot) return json(res, 400, { error: 'Create the Bot first.' });
            const owner = !byAgent && (!isMultiplayer() || (task.owner ?? null) === ctx.person);
            const change = changeMetric(task.bot, jobs ?? [], body.goal, owner, personZone(task.owner) ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
            if ('error' in change) return json(res, 400, change);
            Object.assign(bot, change.fields);
            jobs = change.jobs;
          }
          // Someone who left the team: the Bot's access to their protected connectors ends now.
          dropStaleGrants({ ...task, bot });
          const workflow = jobs && (body.goal !== undefined || jobs.some((j) => !j.fresh))
            ? jobs.length ? { jobs: jobs.map((j) => ({ ...j, fresh: true })) } : null
            : undefined;
          updateTask(task.id, { bot, ...(workflow !== undefined ? { workflow } : {}), ...(!was && task.status === 'archived' ? { status: 'input' as const, pending: 'reply' as const } : {}) });
          if (!was) {
            updateTask(task.id, { title: botTitle(bot) });
            activity(task.id, 'schedule', `Now the Bot ${botTitle(bot)}: $${bot.budget}/month, level ${bot.level} (${LEVELS[bot.level]})`, { by: byOf(ctx, task.id) });
          } else {
            const changed = [was.name !== bot.name && `name ${bot.name}`, was.budget !== bot.budget && `budget $${bot.budget}/month`, was.level !== bot.level && `level ${bot.level} (${LEVELS[bot.level]})`, was.job !== bot.job && 'job', (was.team ?? []).join() !== (bot.team ?? []).join() && `team ${(bot.team ?? []).map((p) => getPerson(p)?.name ?? p).join(', ') || 'none'}`, (was.manager ?? null) !== (bot.manager ?? null) && `manager ${bot.manager ? (getPerson(bot.manager)?.name ?? bot.manager) : 'the owner'}`, (was.notify ?? 'manager') !== (bot.notify ?? 'manager') && (bot.notify === 'team' ? 'asks everyone on the team' : 'asks only the manager')].filter(Boolean);
            // The owner's own clicks post nothing (the panel shows them); an agent's or another person's change stays in the chat.
            if ((byAgent || ctx.person !== task.owner) && changed.length) activity(task.id, 'schedule', `Bot changed: ${changed.join(', ')}`, { by: byOf(ctx, task.id) });
            // The title follows a new name or face while it is still the Bot's own ("<face> <name>").
            if ((was.name !== bot.name || was.face !== bot.face) && task.title === botTitle(was)) updateTask(task.id, { title: botTitle(bot) });
          }
          if (!was) makeBotDir(task, bot.dir);
          // An offer that no longer fits (its person left the team) ends; a new one goes out after the save worked.
          const offered = getTask(task.id)?.ownerOffer;
          if (offered && (!offered.taken || offered.bot) && !bot.team?.includes(offered.to)) {
            updateTask(task.id, { ownerOffer: null });
            syncOfferCard(task.id);
          }
          if (wantOwner) {
            const offer = handoverOffer(ctx, getTask(task.id)!, wantOwner);
            if ('error' in offer) return json(res, offer.status, { error: `Saved, but not handed over: ${offer.error}` });
          }
          return json(res, 200, { ok: true, bot, ...(budgetAsk ? { budgetAsked: true, text: budgetAsk } : {}) });
        }
        if (action === 'work') {
          // Add, change or remove one item of a Bot's work list (worklist.ts applyWork); the Bot keeps it through the
          // api tool, its owner and team change it in the panel.
          if (!task.bot) return json(res, 400, { error: 'Only a Bot has a work list.' });
          const r = applyWork(task.work ?? [], body);
          if ('error' in r) return json(res, 400, { error: r.error });
          updateTask(task.id, { work: r.list });
          return json(res, 200, { ok: true, item: r.item, ...(r.removed ? { removed: true } : {}) });
        }
        if (action === 'pause-job') {
          // The person pauses one job by hand (a Bot's routine): it does not run until resumed (resume-job).
          const jobs = task.workflow?.jobs ?? [];
          const job = jobs.find((j) => j.id === body.jobId);
          if (!job) return json(res, 404, { error: 'No such scheduled run.' });
          if (!job.paused) {
            updateTask(task.id, { workflow: { jobs: jobs.map((j) => (j.id === job.id ? { ...j, paused: Date.now() } : j)) } });
            if (!task.bot || ctx.actor.kind === 'agent' || !!ctx.via || ctx.person !== task.owner) activity(task.id, 'schedule', `Paused the schedule ${job.cron}`, { by: byOf(ctx, task.id) });
          }
          return json(res, 200, { ok: true });
        }
        if (action === 'move-job') {
          // One scheduled job moves to another task (a workflow merged into a Bot): it leaves this task, so it never
          // runs twice. Same prompt, gate, model and state; its next run stays.
          const jobs = task.workflow?.jobs ?? [];
          const job = jobs.find((j) => j.id === body.jobId);
          if (!job) return json(res, 404, { error: 'No such scheduled run.' });
          const into = typeof body.to === 'string' ? getTask(body.to) : undefined;
          if (metrics(task.bot).some(g => g.id === job.id)) return json(res, 400, { error: 'A goal check belongs to its Bot.' });
          if (!into || into.id === task.id) return json(res, 404, { error: 'No such chat to move the schedule to.' });
          if (!can(ctx, into, 'schedule')) return json(res, 403, { error: deniedMessage(into, 'schedule') });
          const there = into.workflow?.jobs ?? [];
          const cron = normalizeCron(job.cron);
          if (there.some((j) => normalizeCron(j.cron) === cron)) return json(res, 409, { error: `${into.bot?.name ?? into.title} already has a job at ${cron}. Change one of the times first.` });
          // Its state file (statePath) moves with it, so the routine goes on where it was.
          // Multiplayer: the file is in the owner's home, so the move runs as the owner (this service may not write there).
          const from = stateFileOf(task, job.id, job.stateTaskId);
          // Same folder as now (the old ~/.claude one or ~/.taskdesk), so the folder exists and stateFileOf finds it.
          const to = path.join(path.dirname(from), path.basename(stateFileOf(into, job.id)));
          const owner = isMultiplayer() && task.owner ? getPerson(task.owner) : null;
          try {
            if (owner) {
              const q = (x: string) => `'${x.replace(/'/g, `'\\''`)}'`;
              runAs(owner, 'pty', ['-c', `test -f ${q(from)} && mv -n -- ${q(from)} ${q(to)}; true`], { cwd: personHome(owner) }).stdin?.end();
            } else if (fs.existsSync(from)) fs.renameSync(from, to);
          } catch (e) {
            console.error(`[move-job] state file: ${(e as Error).message}`);
          }
          updateTask(into.id, { workflow: { jobs: [...there, { ...job, cron, stateTaskId: undefined, paused: null, failures: 0 }] } });
          const left = jobs.filter((j) => j.id !== job.id);
          updateTask(task.id, { workflow: left.length ? { jobs: left } : null });
          const name = job.title || job.cron;
          activity(task.id, 'unschedule', `Moved the schedule "${name}" to ${into.bot?.name ?? into.title}`, { by: byOf(ctx, task.id) });
          activity(into.id, 'schedule', `Took over the schedule "${name}" from "${task.title}"`, { by: byOf(ctx, into.id) });
          return json(res, 200, { ok: true });
        }
        if (action === 'schedule-title' || action === 'schedule-time' || action === 'name-job') {
          // A phone can rename a routine without gaining the gate (shell command) field.
          if (action === 'schedule-title' && (typeof body.jobId !== 'string' || !body.jobId || typeof body.title !== 'string' ||
              Object.keys(body).some(k => k !== 'jobId' && k !== 'title'))) {
            return json(res, 400, { error: 'Only the title of a routine can be changed here.' });
          }
          if (action === 'schedule-time' && (typeof body.cron !== 'string' || Object.keys(body).some(k => !['jobId', 'cron', 'tz'].includes(k)))) {
            return json(res, 400, { error: 'Only the time of the schedule can be changed here.' });
          }
          // The person names a scheduled job (shown instead of its prompt). With `gate` (a shell command, or '' to remove
          // it) the same call sets the job's gate, so an existing job gets cheap skips without a new schedule; with `cron` a new time.
          const jobs = task.workflow?.jobs ?? [];
          const job = jobs.find((j) => j.id === body.jobId);
          if (!job) return json(res, 404, { error: 'No such scheduled run.' });
          const patch: Partial<typeof job> = {};
          if (body.title !== undefined) patch.title = typeof body.title === 'string' && body.title.trim() ? clip(body.title.trim(), 48) : undefined;
          // One plain sentence on what the job checks or does (a Bot's work list shows it).
          if (body.about !== undefined) patch.about = typeof body.about === 'string' && body.about.trim() ? body.about.replace(/\s+/g, ' ').trim().slice(0, 200) : undefined;
          if (body.gate !== undefined) {
            const gate = typeof body.gate === 'string' ? body.gate.trim() : '';
            if (gate.length > 2000 || /[\0\n]/.test(gate)) return json(res, 400, { error: 'The gate is one shell command line.' });
            patch.gate = gate || undefined;
          }
          if (body.cron !== undefined || body.gate !== undefined) {
            // Check the resulting schedule. Clearing a gate sets patch.gate to undefined, unlike omitting the field.
            const cron = body.cron === undefined ? job.cron : body.cron;
            const gate = body.gate === undefined ? job.gate : patch.gate;
            const followPerson = body.cron !== undefined && body.tz === null;
            const tz = followPerson ? personZone(task.owner) : (body.cron !== undefined ? zoneOrNull(body.tz) : null) ?? jobZone(task, job);
            const c = checkCron(typeof cron === 'string' ? cron : '', gate, tz);
            if (!c.ok && c.why === 'often') return json(res, 400, { error: 'This cron runs more than once an hour: give the job a gate first.' });
            if (!c.ok) return json(res, 400, { error: c.why === 'one-date' ? 'This cron fires on one date only: a job repeats.' : 'Invalid cron. Use 5 fields: minute hour day-of-month month day-of-week.' });
            if (body.cron !== undefined) {
              if (jobs.some((j) => j.id !== job.id && normalizeCron(j.cron) === c.cron)) return json(res, 409, { error: `This chat already has a schedule at ${c.cron}.` });
              patch.cron = c.cron;
              patch.nextRunAt = c.next;
              if (followPerson) patch.tz = undefined;
              else if (tz) patch.tz = tz;
            }
          }
          updateTask(task.id, { workflow: { jobs: jobs.map((j) => (j.id === job.id ? { ...j, ...patch } : j)) } });
          if (patch.cron) activity(task.id, 'schedule', `New time for ${job.title ?? job.cron}: ${patch.cron}`, { by: byOf(ctx, task.id) });
          if (body.gate !== undefined) activity(task.id, 'schedule', patch.gate ? `Gate set for ${job.title ?? job.cron}` : `Gate removed for ${job.title ?? job.cron}`, { by: byOf(ctx, task.id) });
          return json(res, 200, { ok: true });
        }
        if (action === 'run-job') {
          if (metrics(task.bot).some(g => g.id === body.jobId) && (ctx.actor.kind === 'agent' || ctx.via || (isMultiplayer() && task.owner !== ctx.person))) {
            return json(res, 403, { error: 'Only the owner can start an extra goal check.' });
          }
          const err = runJobNow(task.id, String(body.jobId ?? ''));
          if (err) return json(res, err.startsWith('No such') ? 404 : 409, { error: err });
          activity(task.id, 'schedule', 'Run started by hand', { by: byOf(ctx, task.id) });
          return json(res, 200, { ok: true });
        }
        if (action === 'resume-job') {
          // A goal check the owner paused only runs again by the owner's click (like run-job): never by an agent.
          if (metrics(task.bot).some(g => g.id === body.jobId) && (ctx.actor.kind === 'agent' || ctx.via || (isMultiplayer() && task.owner !== ctx.person))) {
            return json(res, 403, { error: 'Only the owner can resume a goal check.' });
          }
          // A job Taskdesk paused after failed runs (countFailure in runner.ts) runs again.
          const jobs = task.workflow?.jobs ?? [];
          const job = jobs.find((j) => j.id === body.jobId);
          if (!job) return json(res, 404, { error: 'No such scheduled run.' });
          // A time that passed while it was paused is not made up: the next run is the next time of its cron.
          const nextRunAt = job.nextRunAt > Date.now() ? job.nextRunAt : (nextCron(job.cron, Date.now(), jobZone(task, job)) ?? job.nextRunAt);
          updateTask(task.id, { workflow: { jobs: jobs.map((j) => (j.id === job.id ? { ...j, paused: null, failures: 0, nextRunAt } : j)) } });
          if (!task.bot || ctx.actor.kind === 'agent' || !!ctx.via || ctx.person !== task.owner) activity(task.id, 'schedule', `Resumed the schedule ${job.cron}`, { by: byOf(ctx, task.id) });
          return json(res, 200, { ok: true });
        }
        if (action === 'rewind-preview') {
          try {
            return json(res, 200, await rewindPreview(task.id, String(body.eventId ?? '')));
          } catch (e) {
            return json(res, 400, { error: (e as Error).message });
          }
        }
        if (action === 'rewind') {
          try {
            return json(res, 200, await rewind(task.id, String(body.eventId ?? ''), { code: body.code === true, conversation: body.conversation === true }));
          } catch (e) {
            return json(res, 400, { error: (e as Error).message });
          }
        }
        if (action === 'send-now') {
          try {
            await sendNow(task.id, String(body.eventId ?? ''));
            return json(res, 200, { ok: true });
          } catch (e) {
            return json(res, 409, { error: (e as Error).message });
          }
        }
        if (action === 'react') {
          // The person's emoji on a message (web/reactions.ts): on adds it, off takes it back.
          const rev = getEvents(task.id).find((e) => e.id === body.eventId);
          const emoji = String(body.emoji ?? '');
          if (!rev || rev.hidden) return json(res, 404, { error: 'No such message.' });
          if (!isEmoji(emoji)) return json(res, 400, { error: 'Not an emoji.' });
          const who = actorPerson(ctx) ?? undefined;
          patchEvent(task.id, rev.id, { reactions: toggleReaction(rev.reactions, { emoji, by: 'person', who }, body.on !== false, Date.now()) });
          return json(res, 200, { ok: true });
        }
        if (action === 'cancel-queued') {
          // Only who wrote the message (or the task's owner) takes it back.
          const qev = getEvents(task.id).find((e) => e.id === body.eventId);
          const me = actorPerson(ctx);
          if (isMultiplayer() && qev?.kind === 'user' && me && qev.person && qev.person !== me && task.owner !== me) return json(res, 403, { error: `Only ${qev.person} or the chat's owner can take this message back.` });
          try {
            await cancelQueued(task.id, String(body.eventId ?? ''));
            return json(res, 200, { ok: true });
          } catch (e) {
            return json(res, 409, { error: (e as Error).message });
          }
        }
        if (action === 'fork') {
          // A new task with the conversation up to (not with) this message; the message goes into its reply box.
          const ev = getEvents(task.id).find((e) => e.id === body.eventId);
          if (!ev || ev.kind !== 'user') return json(res, 400, { error: 'No such message.' });
          if (!fs.existsSync(task.cwd)) return json(res, 400, { error: 'The folder of this chat does not exist any more.' });
          const session = await forkAt(task.id, ev.id);
          const next = createTask({ id: typeof body.id === 'string' ? body.id : undefined, prompt: task.prompt, cwd: task.cwd, provider: task.provider ?? 'claude', model: task.model, title: `${task.title} (fork)`.slice(0, 90), place: task.place, parentTaskId: task.id, ...origin(ctx, task.owner) });
          copyEvents(task.id, next.id, ev.id);
          addEvent(next.id, { kind: 'status', text: `Forked from “${task.title}” before “${ev.text.split('\n')[0].slice(0, 80)}”.` });
          updateTask(next.id, {
            status: 'input',
            pending: 'reply',
            brief: task.brief,
            ...(session.sessionId ? { sessionId: session.sessionId, sessionProvider: task.provider ?? 'claude', sessionPlace: task.place ?? 'mac', lastUuid: session.lastUuid } : { notes: [handoverNote(next.id, task.title)] }),
          });
          return json(res, 200, { ok: true, newTaskId: next.id, text: ev.text });
        }
        if (action === 'stop') {
          stop(task.id, byOf(ctx, task.id));
          return json(res, 200, { ok: true });
        }
        if (action === 'resume') {
          if (isRunning(task.id)) return json(res, 200, { ok: true });
          const by = byOf(ctx, task.id);
          if (by.foreign) activity(task.id, 'resume', 'Resumed', { by });
          void sendAs(ctx, task.id, 'Continue.', 'continue');
          return json(res, 200, { ok: true });
        }
        if (action === 'rename') {
          const title = clip(String(body.title ?? task.title), 90);
          if (title !== task.title) activity(task.id, 'rename', `Renamed to “${title}”`, { by: byOf(ctx, task.id) });
          updateTask(task.id, { title });
          return json(res, 200, { ok: true });
        }
        if (action === 'delete') {
          stop(task.id);
          deleteTask(task.id);
          dropMcpToken(task.id);
          // Incognito: the box goes with the task (its files and its session), once its units have ended.
          if (task.incognito) {
            const unit = unitForTask(task.id);
            void Promise.allSettled([stopRunAs(unit), stopRunAs(`${unit}-ctl`)]).then(() => purgeBox(boxFor(task.id))).catch((e) => console.error(String(e)));
          }
          // Shared server: the task's own /tmp goes too (runas.ts --tmp), once its units have ended.
          const tmpOwner = !task.incognito && isMultiplayer() && task.owner ? getPerson(task.owner) : undefined;
          if (tmpOwner && wrapperHasTaskTmp()) {
            const unit = unitForTask(task.id);
            void Promise.allSettled([stopRunAs(unit), stopRunAs(`${unit}-ctl`)]).then(() => purgeTaskTmp(tmpOwner, tmpKeyForTask(task.id))).catch((e) => console.error(String(e)));
          }
          return json(res, 200, { ok: true });
        }
        if (action === 'phone-terminal' || action === 'phone-terminal-input' || action === 'phone-terminal-read') {
          if (parts.length !== 4 || personOnly(ctx) || task.status === 'archived' || task.incognito || (task.place && task.place !== 'mac') || (ctx.person && task.owner !== ctx.person)) {
            return json(res, 403, { error: 'Only the owner can use a terminal in a local chat folder.' });
          }
          res.setHeader('Cache-Control', 'no-store');
          if (action !== 'phone-terminal') {
            const read = action === 'phone-terminal-read';
            if (!read && body.stop !== true && (typeof body.data !== 'string' || body.data.length > 16384)) return json(res, 400, { error: 'Invalid input.' });
            const answer = phoneIO(ctx.person, task.id, body.token, read ? undefined : body.stop === true ? null : body.data as string);
            return answer ? json(res, 200, answer) : json(res, 404, { error: 'No such terminal.' });
          }
          if (body.kind === 'shell') return json(res, 200, phoneSession(openTerminal({ cwd: task.cwd, taskId: task.id, person: true }), false));
          if (body.kind === 'block') {
            const cmd = shellBlock(getEvents(task.id).find(e => e.id === body.eventId), body.block);
            if (!cmd) return json(res, 400, { error: 'This shell block is no longer available.' });
            return json(res, 200, phoneSession(runCommand(ctx, task.id, { command: cmd, label: cmd.split('\n')[0].slice(0, 80) }), false));
          }
          if (body.kind === 'secret' && typeof body.askId === 'string' && typeof body.index === 'number' && Number.isInteger(body.index)) {
            const ask = found0(task.id, body.askId);
            const cmd = ask?.commands[body.index];
            if (ask && !ask.answered && !ask.deciding && !ask.hidden && !ask.closed && cmd?.secret && cmd.where !== 'mac' && cmd.command === body.command) {
              const id = runCommand(ctx, task.id, cmd, { askId: ask.id, index: body.index });
              return json(res, 200, phoneSession(id, true));
            }
          }
          return json(res, 400, { error: 'This command is not on an open card.' });
        }
        if (action === 'card-command') {
          // A command of a question card, run from the iPhone (or any client): only what the agent put on the card,
          // never free text. A secret needs the interactive phone-terminal path.
          const index = Number(body.index);
          const ask = typeof body.askId === 'string' ? getEvents(task.id).find((e): e is AskEv => e.kind === 'ask' && e.id === body.askId) : undefined;
          const cmd = ask?.commands[index];
          if (!ask || !cmd) return json(res, 400, { error: 'This command is not on the card.' });
          if (ask.answered) return json(res, 409, { error: 'This card is no longer open.' });
          if (cmd.secret) return json(res, 400, { error: 'This command asks for a secret: run it from the web, where you can type into its terminal.' });
          if (cmd.where === 'mac') {
            if (ctx.person !== null && ctx.person !== task.owner) return json(res, 403, { error: 'Only the owner of the chat approves commands for their computer.' });
            if (personOnly(ctx)) return json(res, 403, { error: 'Only the person approves commands for their computer, by their own click.' });
            try {
              return json(res, 200, { mac: approveCardCommand(task.id, ask.id, index, userName(task.owner ?? currentPerson())) });
            } catch (e) {
              return json(res, 400, { error: (e as Error).message });
            }
          }
          return json(res, 200, { terminalId: track(ctx, runCommand(ctx, task.id, cmd, { askId: ask.id, index })) });
        }
        if (action === 'command') {
          // A command of a question card: run the command the agent put on the card, and remember which one it was.
          if (typeof body.askId === 'string') {
            const index = Number(body.index);
            const ask = getEvents(task.id).find((e) => e.kind === 'ask' && e.id === body.askId);
            const cmd = ask?.kind === 'ask' ? ask.commands[index] : undefined;
            if (!cmd) return json(res, 400, { error: 'This command is not on the card.' });
            // A Mac command: the click is the approval, so it must be the task's owner's own click, never an agent's.
            if (cmd.where === 'mac') {
              if (ctx.person !== null && ctx.person !== task.owner) return json(res, 403, { error: 'Only the owner of the chat approves commands for their computer.' });
              if (personOnly(ctx)) return json(res, 403, { error: 'Only the person approves commands for their computer, by their own click.' });
              try {
                const state = approveCardCommand(task.id, body.askId, index, userName(task.owner ?? currentPerson()));
                return json(res, 200, { mac: state });
              } catch (e) {
                return json(res, 400, { error: (e as Error).message });
              }
            }
            return json(res, 200, { terminalId: track(ctx, runCommand(ctx, task.id, cmd, { askId: body.askId, index })) });
          }
          const id = runCommand(ctx, task.id, {
            label: String(body.label ?? ''),
            command: String(body.command ?? ''),
            cwd: body.cwd ? String(body.cwd) : undefined,
            secret: body.secret === true,
          });
          return json(res, 200, { terminalId: track(ctx, id) });
        }
        if (action === 'terminal') {
          return json(res, 200, { terminalId: track(ctx, openTerminal({ cwd: task.cwd, taskId: task.id, person: !byAgent(ctx) })) });
        }
        if (action === 'open-claude') {
          // A real terminal with the same session, for when the person wants the provider's interactive CLI.
          if (!task.sessionId) return json(res, 400, { error: 'The session has not started yet.' });
          const p = getProvider(task.provider);
          const eng = engineOf(p);
          const sid = `'${task.sessionId.replace(/'/g, "'\\''")}'`;
          const command = eng === 'claude' ? `claude --resume ${sid}` : eng === 'codex' ? `codex resume ${sid}` : eng === 'antigravity' ? `agy --conversation ${sid}` : null;
          if (!command) return json(res, 400, { error: `${p.name} has no interactive CLI to resume this session in. Open a regular terminal (T) instead.` });
          stop(task.id);
          const id = openTerminal({ cwd: task.cwd, taskId: task.id, command, person: !byAgent(ctx) });
          return json(res, 200, { terminalId: track(ctx, id) });
        }
      }
    }
    return false;
  });
}

/**
 * Takes a report to GitHub (docs/bug-reports.md, "On GitHub"): a new task of the person whose agent opens the issue
 * in the Taskdesk repo by its contribution guide. The report is the
 * masked one, without the screenshot (an issue cannot take it from here). `storedId`: an offered report, now marked.
 */
export async function startGithubReport(ctx: Ctx, report: Report, from?: Task | null, storedId?: string, note = ''): Promise<{ task: string } | { error: string; status: number }> {
  const offered = storedId ? getStored(storedId) : null;
  // An offered report goes to GitHub once, taken in the same tick as the check: two clicks at once (web and phone, a
  // double tap, the card and the report dialog) or a retry start one task, not two (the card, answerDraft, the dialog).
  if (offered && (offered.status === 'github' || posting.has(offered.id))) return { error: 'This report was already taken to GitHub.', status: 409 };
  if (offered) posting.add(offered.id);
  try {
    return await githubTask(ctx, report, from, storedId, note);
  } finally {
    if (offered) posting.delete(offered.id);
  }
}

async function githubTask(ctx: Ctx, report: Report, from: Task | null | undefined, storedId: string | undefined, note: string): Promise<{ task: string } | { error: string; status: number }> {
  const owner = from?.owner ?? ctx.person ?? undefined;
  const me = owner ? getPerson(owner) : undefined;
  const home = me ? personHome(me) : os.homedir();
  const want = defaultProvider(owner ?? currentPerson()).provider;
  const model = await modelFor(getProvider(want), undefined);
  if (model === null) return { error: `Pick a model for ${getProvider(want).name} first.`, status: 400 };
  const { screenshot: _shot, ...rest } = previewOf(report) as Report;
  const json = JSON.stringify(rest, null, 2);
  const stored = storedId ? getStored(storedId) : null;
  // An approved draft (offerDraft): the agent posts exactly that text; `note` is the person's addition at Send.
  const draft = stored?.draft;
  const prompt = githubReportPrompt({ n: userName(owner ?? null) || 'The person', repo: reportRepo(), kind: report.kind, note: draft ? note : (report.text ?? ''), report: json.length > 20_000 ? `${json.slice(0, 20_000)}\n…` : json, fromTask: from?.id, ...(draft ? { approved: draft } : {}) });
  const title = `${report.kind === 'idea' ? 'Idea' : 'Bug'} on GitHub: ${(draft?.title || report.text || report.summary || 'Taskdesk error').split('\n')[0].slice(0, 60)}`;
  const next = createTask({ prompt, cwd: projectsRoot(home), provider: want, model, title, ...(from ? { parentTaskId: from.id } : {}), ...origin(ctx, owner) });
  void sendAs(ctx, next.id, prompt, 'continue');
  if (from) activity(next.id, 'report', 'Started from', { ref: refOf(from.id) });
  saveStored(stored ? { ...stored, report: { ...stored.report, text: report.text }, status: 'github', githubTask: next.id } : { id: report.report_id, person: owner ?? null, task: from?.id, status: 'github', at: Date.now(), tries: 0, report, githubTask: next.id });
  return { task: next.id };
}

/** The report of a manual "Take it to GitHub" from the report dialog. */
export const githubReportOf = (input: BuildInput) => buildReport({ ...input, include: { ...input.include, screenshot: false }, screenshot: null });

/** Starts a new task from a verified incoming webhook (server/routes/webhooks.ts). */
export async function startTaskFromWebhook(
  ctx: Ctx,
  opts: { title?: string; prompt: string; cwd?: string; note: string; webhookName: string },
): Promise<{ status: number; body: Record<string, unknown> }> {
  const me = ctxPerson(ctx);
  if (ctx.person !== null && !me) return { status: 403, body: { error: 'Webhook owner is not a person of this server.' } };
  const home = me ? personHome(me) : os.homedir();
  const cwd = opts.cwd ? expandHome(opts.cwd, home) : home;
  if (me && !insideHome(me, cwd)) return { status: 400, body: { error: 'Folder must be inside the person\'s home folder.' } };
  let isDir = false;
  try {
    isDir = fs.statSync(cwd).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) return { status: 400, body: { error: 'This folder does not exist.' } };

  const use = getSettings().use;
  const def = defaultProvider(currentPerson());
  const start = autoStart(currentPerson());
  const auto = !!start && !use;
  const provider = auto ? start!.provider : (use?.provider || def.provider);
  if (!listProviders().some((p) => p.id === provider)) {
    return { status: 400, body: { error: `No provider "${provider}" is configured.` } };
  }
  const model = auto ? start!.model : await modelFor(getProvider(provider), provider === use?.provider ? use.model : undefined);
  if (model === null) return { status: 400, body: { error: `Pick a model for ${getProvider(provider).name} first.` } };

  const rawPlace = me ? 'mac' : String(getSettings().place || 'mac');
  const place = rawPlace !== AUTO && listPlaces().some((x) => x.id === rawPlace) ? rawPlace : 'mac';
  const task = createTask({
    prompt: opts.prompt,
    cwd,
    provider,
    model,
    ...(opts.title ? { title: opts.title.slice(0, 90) } : {}),
    ...(auto ? { route: { pick: 'pending' } as const } : {}),
    ...(place !== 'mac' ? { place } : {}),
    ...origin(ctx),
  });
  updateTask(task.id, { notes: [opts.note] });
  addEvent(task.id, { kind: 'status', text: `Started by incoming webhook “${opts.webhookName}”.` });
  void sendAs(ctx, task.id, opts.prompt, 'continue');
  if (!opts.title) void summarize(task.id);
  return { status: 201, body: { ok: true, taskId: task.id, created: true } };
}

/** Sends a message from a verified incoming webhook to an existing task (server/routes/webhooks.ts). */
export function replyTaskFromWebhook(
  ctx: Ctx,
  taskId: string,
  opts: { prompt: string; webhookName: string },
): { status: number; body: Record<string, unknown> } {
  const task = getTask(taskId);
  if (!task) return { status: 404, body: { error: 'No such chat.' } };
  // Only the webhook person's own tasks (docs/webhooks.md, the rule of taskForLinks): on a shared server a teammate's
  // task (a Bot's team, a follower) is not theirs to post outside text into.
  if ((task.owner ?? null) !== ctx.person) return { status: 403, body: { error: 'An incoming webhook replies only to your own chats.' } };
  if (!can(ctx, task, 'reply')) return { status: 403, body: { error: deniedMessage(task, 'reply') } };
  if (task.incognito) return { status: 400, body: { error: 'Incoming webhooks cannot send messages to an incognito chat.' } };
  if (task.status === 'archived' || task.remindAt) {
    updateTask(task.id, { status: task.status === 'archived' ? 'input' : task.status, remindAt: null });
  }
  activity(task.id, 'reply', `Incoming webhook “${opts.webhookName}”`);
  // As Taskdesk, not as the person: an external tool's text must not answer a card the person has open.
  void send(task.id, opts.prompt, 'continue', 'system');
  return { status: 200, body: { ok: true, taskId: task.id, created: false } };
}

/** Why a message that starts with a command ("/compact", a skill) may not go into this task's session, or ''. Claude
 *  Code runs such a message as the command, so only who may change the task (its owner) sends one. A teammate's
 *  message in an owned task goes in behind a "[… wrote this, not …]" line (deliver in runner.ts), so Claude Code reads
 *  it as text: that one passes. Incognito tasks and tasks without an owner get the text as it is. */
function commandRefused(ctx: Ctx, task: Task, text: string): string {
  if (!isSlashCommand(text) || can(ctx, task, 'model') || (task.owner && !task.incognito)) return '';
  return `Only ${ownerName(task)} can run ${text.trimStart().split(/\s/)[0]} in this chat.`;
}

/** A message Claude Code reads as a command: "/name" first (letters, digits, - _ : .), then a space or the end.
 *  A path ("/tmp/x is broken") is no command. */
export const isSlashCommand = (text: string): boolean => /^\/[A-Za-z][\w:.-]*(\s|$)/.test(text.trimStart());
