// Tasks and their chat events, kept as plain files in ~/.taskdesk.
import type { CardQuestion } from './cardqa.ts';
import type { Stack } from './stack.ts';
import { stackWaits } from './stack.ts';
import type { Traits } from '../web/modeloptions.ts';
import { unpublishTask } from './publish.ts';
import { promptTitle } from './firsttitle.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { VoiceMeta } from './voice.ts';
import type { Route } from './modelroute.ts';
import { viewOf } from '../web/view.ts';
import { openApproval, type Approval } from './approval.ts';
import type { CardWatch } from './cardwatch.ts';
import type { Bot } from './bots.ts';
import type { JobLast, WorkItem } from './worklist.ts';
import { EDIT_TOOLS, gitOf } from './gitplace.ts';
import { addPrs, prsIn } from '../web/prs.ts';
import { QUIET_TOOLS, toolItem, type ToolItem } from '../web/toolitem.ts';
import type { StepSub } from '../web/stepsub.ts';
import { noteDef, noteItem, pickNoteVars, type NoteItem } from '../web/noteitem.ts';
import { stepNote, STEP_NOTE_FIELDS, type StepNote } from '../web/stepnote.ts';
import { activityItem, ACTIVITY_FIELDS, type ActivityItem } from '../web/activityitem.ts';
import type { Action, ItemStatus, Origin, Phase } from '../shared/contracts/chatitem.gen.ts';
import { doneTodosOf, isPlanTool, nowOf, openTodosOf, planOf, type Now, type PlanItem } from './now.ts';

import type { SessionCommand } from '../web/slash.ts';
import { fromDisk, intern, keepOnly, listsKey, TaskFileCache } from './taskfile.ts';
import { setAside } from './setaside.ts';
import { forgetToolCalls } from './toolcalls.ts';

export const DATA_DIR = process.env.TASKDESK_DATA ?? path.join(os.homedir(), '.taskdesk');
import type { Reaction } from '../web/reactions.ts';
const TASKS_FILE = path.join(DATA_DIR, 'tasks.json');
/** The sessions' slash-command lists, each once (taskfile.ts). */
const COMMANDS_FILE = path.join(DATA_DIR, 'task-commands.json');
const EVENTS_DIR = path.join(DATA_DIR, 'events');
fs.mkdirSync(EVENTS_DIR, { recursive: true });

export type Status = 'working' | 'input' | 'archived';
// Why a task in "Needs input" waits: a question, finished work, a stop, an error or a plain reply.
export type Pending = 'ask' | 'done' | 'reply' | 'stopped' | 'error' | 'limit' | null;

/** `path`: the file or folder on the server a local browser page shows (`ui` open_local_browser `path`), so the phone apps can
 *  open it in the local browser when the person taps that path as a link (#1413).
 *  `rev`: the version of what the address shows (a file's mtime, else the time the agent opened it again). It grows when
 *  the agent opens the same address again or its file changes (server/previewwatch.ts), so every client shows the newest
 *  version: the address stays the same, so without it a page kept showing the version it loaded first. */
export type LocalBrowserPage = { url: string; label: string; at: number; path?: string; rev?: number };

export type HeldPrompt = { text: string; evIds: string[]; keep?: HeldPrompt[]; note?: boolean };
export type HeldTurn = {
  by?: UserBy;
  who?: string;
  redelivered?: boolean;
  explain?: boolean;
  parts?: HeldPrompt[];
  after?: HeldPrompt[];
  jobId?: string;
  runModel?: string;
};

export type Task = {
  id: string;
  title: string;
  prompt: string;
  /** One sentence on what the task is, for the details panel. */
  brief?: string;
  /** Pages the agent opened in the local browser next to the chat (`ui` open_local_browser), newest first, at most 30 (`MAX_LOCAL_BROWSER_PAGES`; the lists show 8 and
   *  "Show more"): the Artifacts tab at the top of the details panel opens them again (web/Artifacts.tsx). */
  localBrowserPages?: LocalBrowserPage[];
  cwd: string;
  model: string;
  /** Provider id (providers.ts); missing = Claude. */
  provider?: string;
  /** Codex login folders this recovery task is repairing. The default folder is identified by "codex". */
  codexReloginTargets?: string[];
  /** The provider the current session (sessionId) belongs to; another provider starts a new session. */
  sessionProvider?: string | null;
  /** An incognito task (incognito.ts): its agent runs in a box of its own and knows nothing of the person or this server. */
  incognito?: boolean;
  /** 'whatsapp': the assistant chat (channels.ts). 'inbox': one conversation's own session in the Inbox (inbox.ts);
   *  both stay out of the task lists. */
  channel?: 'whatsapp' | 'inbox';
  /** An Inbox conversation's session the person wrote to themselves: it shows in the task lists like any task. */
  listed?: boolean;
  /** The task "Fix it" on the disk/memory/CPU notice started (routes/system.ts): the notice opens it instead of starting another. */
  systemFix?: boolean;
  /** The nightly care task (retro.ts): its idle row stays out of Needs you and Working (web/view.ts quietAway); an open card or a failure still shows. It stays in Scheduled and Settings › Maintenance. */
  quiet?: boolean;
  /** Where the agent runs (places.ts); missing = this Mac. */
  place?: string;
  /** The person's own context window for this task (tokens, e.g. 1M): the session compacts only near it. Missing = the
   *  default (COMPACT_WINDOW in env.ts, 400k). Set with the `context` action (⇧K); applies from the next turn. */
  contextWindow?: number;
  /** The person's picks of the model's options (reasoning, Fast mode, Ultracode, service tier; web/modeloptions.ts).
   *  Missing or {} = the model's defaults (or the routing mode's). Set with the `traits` action; applies from the next
   *  turn. Claude (the Claude provider) and Codex read it in runner.ts. */
  traits?: Traits;
  /** A priority task (`priority` action, ⇧X): pinned at the top of its list, its cards drop in as a pop-up over other
   *  tasks (web/Peek.tsx) and push as time-sensitive. `until` ends it by itself (null: until turned off); see
   *  `isPriority` in web/priority.ts. */
  priority?: { at: number; until: number | null } | null;
  /** Smart order (rank.ts): 1 = most important of the tasks in Needs you, set quietly in the background. */
  rank?: number | null;
  /** Pinned per person (like Claude desktop's pinned sessions; `pin` action, I on the web): person id ('' in
   *  single-user mode) → when they pinned it. Their sidebar shows it in a Pinned group on top of every list but Archive
   *  (web/pins.ts). */
  pins?: Record<string, number> | null;
  /** The first, one-for-all pin (before `pins`): read as the owner's pin (`pinnedAt` in web/pins.ts) until the next pin
   *  action moves it into `pins`. Remove after 2027-03-31. */
  pinned?: number | null;
  /** Unread per person (`seen` action, web/unread.ts): person id ('' in single-user mode) → when they last looked at
   *  the task, or -1 when they marked it unread. The row shows its title in bold while the task has news (viewAt)
   *  newer than that. */
  seen?: Record<string, number> | null;
  /** What the session's last request sent to the model (tokens: system prompt, tools, memory and the messages), as
   *  the API reported it. The panel shows it next to the window; a compaction resets it to the summary's size. */
  contextUsed?: number;
  /** When contextUsed was measured (the panel's tooltip). */
  contextUsedAt?: number;
  reportedContext?: { provider: string; used: number; capacity: number };
  /** The place the current session belongs to; another place starts a new session. */
  sessionPlace?: string | null;
  /** Multiplayer: a task or Bot its owner offered to someone (handover.ts); it changes hands only when they take it. */
  ownerOffer?: { to: string; from: string; at: number; /** taken with its Bot while it worked: moves when its turn ends */ taken?: boolean; /** the Bot itself was taken while it worked */ bot?: boolean } | null;
  /** Multiplayer: who handed this task over to its owner, and its folder then. Its next turn starts a new session as
   *  the new owner's user, with the conversation so far (runner.ts); then it is cleared. */
  ownerFrom?: { person: string; cwd: string } | null;
  /** Claude Code could not resume the session: the next turn starts a new one with a handover (runner.ts). */
  lostSession?: boolean | null;
  /** A session the person ran outside Taskdesk and brought in (sessionimport.ts): its engine, its id there and the
   *  computer it came from. The task resumes it when it is on this machine with that engine, else hands it over. */
  imported?: { engine: string; id: string; from: string; at: number } | null;
  status: Status;
  busy: boolean;
  pending: Pending;
  sessionId: string | null;
  autoTurns: number;
  costUsd: number;
  createdAt: number;
  updatedAt: number;
  /** When the task came into the list it shows in now (web/view.ts viewOf): the lists sort by it, newest on top, so a
   *  task keeps its place while it stays in a list (updatedAt changes with every small update). Old tasks: absent. */
  viewAt?: number;
  /** When the task was last archived (the Archived list sorts by it); absent while it is not archived. */
  archivedAt?: number;
  queue: { text: string; mode: 'wait' | 'continue'; /** the chat events of a message kept over a restart that lets the session run on (detach) */ evIds?: string[] }[];
  /** Server: the session went on in its unit's relay while the service restarted (`detach` in runner.ts); the next
   *  start attaches again from `offset` (recover). `pending`: Claude Code's requests no service answered yet; `run`:
   *  the turn's state (runner.ts RunSnap); `init`: Claude Code's answer to the SDK's first `initialize` (relaychild.ts).
   *  A Codex or agy turn: `engine` (runner.ts EngineSnap) and `token`, the task's MCP token its CLI still sends.
   *  Cleared once read. */
  relay?: { unit: string; offset: number; pending: string[]; at: number; init?: unknown; run: Record<string, unknown>; engine?: Record<string, unknown>; token?: string } | null;
  /** Service restart recovery: when the post-turn orchestrator check started for a plain-text stop (runner.ts
   *  `judgeStop`). If the service restarts while this is set and recent, `recover()` runs that check again instead of
   *  leaving the chat waiting. Cleared once the check finishes, or when a turn starts or the task leaves Working. */
  judgingStop?: number | null;
  /** Taskdesk's notes for the agent's next turn (streams.ts: a part was split off while it was idle). */
  notes?: string[];
  /** Messages no session read: a turn found no usable Claude account (all at their limit), so none started. The next
   *  turn (the one after the limit) hands them to the agent first (runner.ts runTurn). `evIds`: their chat events. */
  unread?: { text: string; evIds: string[] }[];
  lastMode: 'wait' | 'continue';
  turnStartedAt?: number;
  chrome?: boolean;
  /** The connectors (MCP servers) of the last Claude session and the folder rule that chose them (rule null = default). */
  mcp?: { rule: string | null; limited: boolean; servers: { name: string; status: string }[] } | null;
  /** The slash commands of the task's Claude Code session (web/slash.ts): the reply box's "/" menu. */
  commands?: SessionCommand[];
  /** Set while the task waits for the usage limit (pending 'limit'). */
  limitResetsAt?: number | null;
  /** Providers that failed a turn of this task, skipped by every automatic move: until a time after an error that can
   * pass, null (for good) after one that cannot or in the failed-turn wait, until a turn runs there again. */
  providerRetryAt?: Record<string, number | null> | null;
  /** The subscription (provider and model) the task ran on before it moved because of a usage limit: it goes back as
   * soon as that subscription has room again (returnFromLimit in runner.ts). `until` is Claude's reset on a single-user
   * computer. A model picked when the task is not at a limit clears it. */
  limitFrom?: { provider: string; model: string; until?: number } | null;
  /** Automatic model routing (modelroute.ts): on while set. A model the person picks by hand clears it. */
  route?: Route | null;
  /** The wait is for a Claude login that expired (pending 'limit'): sign in again, not a usage limit. */
  limitLogin?: boolean | null;
  /** Whether the active turn reads queued messages at the next step (true) or waits for the turn to end (false). */
  liveMessages?: boolean;
  /** The wait is for a model: no Claude login (or other provider) was ever connected (pending 'limit', loginfail.ts). */
  limitNoModel?: boolean | null;
  /** The wait is for another provider's sign-in (Codex, Antigravity, an ACP agent): signed out, not out of quota. */
  limitSignedOut?: boolean | null;
  /** Google rejected a prompt even though the CLI can still list models. */
  googleVerificationAt?: number | null;
  /** The wait follows a failed turn (settleTurn): the name of the provider that could not finish it, for the banner. */
  limitFailed?: string | null;
  /** The task's provider was removed in Settings (#1369): its id, the only name left, for the banner. */
  limitRemoved?: string | null;
  /** On the person's Mac: since when the task waits for the Mac to connect again (runner.ts `waitForMac`). */
  macWait?: number | null;
  /** Server first, then the person's computer (placement.ts): the turn a person's message started waits for room on
   *  the server or their computer; `text` etc. are that turn (for a restart). Null or absent: not waiting. */
  placeWait?: (HeldTurn & { since: number; reason: string; text: string; mode: 'wait' | 'continue'; askId?: string | null; evIds?: string[] }) | null;
  /** A command of its agent waits for one of the server's heavy-job slots (heavy.ts); null or absent: none waits. */
  heavyWait?: { since: number; label: string; inUse: number; slots: number } | null;
  /** Hidden until this time (Remind), then back in Needs input. */
  remindAt?: number | null;
  /** What happens when the reminder is due, besides coming back: the agent goes on with `reply` (a "remind" step or
   *  option of a card that has one; `askId`: the question card it answers). Null: the task only comes back. */
  remindThen?: { reply: string; askId?: string; by?: string } | null;
  /** Recurring runs Taskdesk starts itself (a Workflow). */
  workflow?: Workflow | null;
  /** A Bot (bots.ts, docs/bots.md): this task has a job instead of an end; its workflow's runs are its wake-ups. */
  bot?: Bot | null;
  /** A Bot's work list (worklist.ts): its one-off items with Backlog / In progress / Done. */
  work?: WorkItem[];
  /** A fresh scheduled run in progress (its own session), see FreshRun. */
  freshRun?: FreshRun | null;
  /** Fresh runs that ended with a card still open, one per run (#1812: two overlapping fresh runs can each leave
   *  a card; a single slot would let the second overwrite the first's): an answer to one of those cards goes on
   *  in its own run's session. */
  freshCards?: FreshRun[] | null;
  /** Fresh runs happened since the task's own session last ran: its next turn gets what they did (since this time). */
  freshSince?: number | null;
  /** A scheduled run in the task's own session (a job without `fresh`) that Taskdesk goes on with by itself: a retry,
   *  another account or provider, the end of a limit. Its job and where the task was before the run, until the turn
   *  that goes on starts (runner.ts; a fresh run keeps its job in freshRun). Kept across a restart. */
  runOn?: { jobId: string; prior?: { status: Status; pending: Pending } } | null;
  /** A card waits for the person (a question, a Mac command): the task shows in Needs input, also while its agent still
   *  works. A suggestion of Taskdesk (merge, split, bug report, …) counts only while the agent does not work, so a working
   *  task stays in Working (waitsOnCard). Kept by addEvent/patchEvent (syncAsking) and updateTask. */
  asking?: boolean;
  /** The label of the open approval card (a passkey OK, approval.ts): the lists show "Passkey". Kept by syncAsking. */
  approval?: string | null;
  /** When the decision stack's waiting picks go to the agent (stackflow.ts): kept across a restart. */
  stackDue?: number | null;
  /** The open to-dos of the newest done card (`i`: its index on the card), kept by addEvent/patchEvent (syncTodos).
   *  They stay after Archive. They are issues of the person too (issues.ts `syncCardTodos`, the To-dos page); older
   *  phone apps read them from here. */
  openTodos?: OpenTodo[];
  /** The ticked to-dos of that card (`at`: when), for "Your to-dos" › Done (undo a misclick). */
  doneTodos?: { i: number; text: string; at: number }[];
  /** While the agent works: what it does right now, from its plan or its last step (now.ts, syncNow). */
  now?: Now | null;
  /** The agent's step list (web/plan.ts planOf: work order, null when there is none or the agent stopped following
   *  it), kept by syncPlan from the plan tools' events, so no app parses them (older apps still do, from `args`). */
  plan?: PlanItem[] | null;
  /** Subagents the session started (newest last), live while they run. */
  subagents?: Subagent[];
  /** Multiplayer: the person the task belongs to (people.ts id). Absent in single-user mode. */
  owner?: string;
  /** Multiplayer: who started the task: a person, or another task's agent or workflow. */
  createdBy?: CreatedBy;
  /** Multiplayer: people besides the owner who follow a task a Bot started: the Bot's manager and team (and the
   *  followers of a task such a task started). It shows in their Mine list and its cards reach them (web/view.ts). */
  followers?: string[];
  /** The GitHub PRs the task's chat links, "owner/repo#123", newest last (web/prs.ts): the sidebar search and ⌘K find
   *  the task by them. */
  prs?: string[];
  /** The Claude account the session runs on (null = the default order). */
  account?: string | null;
  /** An account the person picked for this task; it stays on it (null = none). */
  accountPin?: string | null;
  /** The task that started this one (another task's agent or a workflow run). */
  parentTaskId?: string | null;
  /** A side chat (sidechats.ts): the main task it belongs to. It shows as a tab of that task, not in the lists. */
  sideOf?: string | null;
  /** The last entry of the session's conversation Taskdesk saw (a Claude Code message uuid): the parent of the next message. */
  lastUuid?: string | null;
  /** Rewound: the next turn resumes the session at this entry (`resumeSessionAt`), dropping what came after. */
  resumeAt?: string | null;
};

/** What an activity row says happened (its icon). */
export type Act = 'split' | 'kept' | 'merge' | 'closed' | 'account' | 'provider' | 'place' | 'schedule' | 'unschedule' | 'remind' | 'unremind' | 'reminded' | 'archive' | 'unarchive' | 'reply' | 'stop' | 'resume' | 'rename' | 'access' | 'report' | 'priority' | 'page' | 'widget' | 'import' | 'clipboard' | 'overlap';

export type CreatedBy = { kind: 'person'; person: string } | { kind: 'agent'; taskId: string } | { kind: 'workflow'; taskId: string };

export type Subagent = {
  id: string;
  description: string;
  type?: string;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  background?: boolean;
  startedAt: number;
  endedAt?: number;
  toolUses?: number;
  tokens?: number;
  lastTool?: string;
  summary?: string;
  /** The call that started it (Claude Code's tool_use id, an ACP toolCallId): its step in the chat gets the progress as `sub`. */
  toolUseId?: string;
};

/**
 * One scheduled run of a workflow. Optional, to make quiet runs cheap (schedgate.ts):
 * `gate`: a shell command that runs as the task's user before the run; exit 1 or a `TASKDESK_SKIP` line skips the run
 *   (no agent turn, nothing in the chat), exit 0 runs it with the gate's output, another exit runs it with a note.
 * `fresh`: the run starts a new short session with only the prompt and a state file, not the task's whole chat; its
 *   cards and done report still land in this task. `model`: the Claude model for the run (e.g. "haiku", "sonnet").
 * `connectors`: fresh runs only: the connectors the run gets (names as in Connectors; "browser" for the server browser,
 *   "cua_mac" for computer use on the Mac). Absent: every connector (jobs from before). `[]`: none but Taskdesk's tools.
 * `lastCheckAt`, `skips`: when the gate last ran, how many runs it skipped in a row.
 * `failures`: runs in a row that ended with "Failed:" or an error; at FAIL_PAUSE the job pauses (`paused`: since when).
 */
/** `title`: a short name for the job (2-5 words), shown in the app instead of the prompt (`nameJobs` in runner.ts). */
export type JobTally = { checks: number; runs: number; quiet: number; since: number };
/** `tally`: checks (gate asked or a due run), runs started and runs that ended quiet, since `since` (bumpTally). */
export type WorkflowJob = { id: string; /** After a merge the job keeps its original state file. */ stateTaskId?: string; cron: string; prompt: string; title?: string; /** one sentence in plain words: what it checks or does (the work list shows it) */ about?: string; /** how its last run ended (worklist.ts jobLast) */ last?: JobLast; tally?: JobTally; nextRunAt: number; lastRunAt?: number | null; gate?: string; fresh?: boolean; model?: string; connectors?: string[]; /** the time zone its cron runs in (the app's when it was made or edited, cronzone.ts); none: the person's current one */ tz?: string; lastCheckAt?: number | null; skips?: number; failures?: number; paused?: number | null };
/** A fresh scheduled run in progress (WorkflowJob.fresh): its own session; follow-ups of the run (orchestrator, a
 *  crash retry, a restart) go on in it. The person's next message goes to the task's own session with a handover.
 *  `input`: what changes from run to run (the gate's output, cards still open). It is not in the run's first message,
 *  so that message is the same every run and the prompt cache holds its whole start; the agent reads it with the
 *  `run_input` tool exactly once (`inputRead`); a repeat gets pointed to the tool for its actual next step.
 *  `connectors`: the job's (WorkflowJob.connectors). */
export type FreshRun = { jobId: string; sessionId: string | null; lastUuid: string | null; sessionProvider?: string | null; model?: string; startedAt: number; input?: string; inputRead?: boolean; connectors?: string[] };
export type Workflow = { jobs: WorkflowJob[] };

export type Link = { label: string; url: string };
/** The sign-ins of a moved setup session's first card (movedsignin.ts). No secret: a flow id, the account's email, GitHub's one-time device code. */
export type MovedSignIn = { claude?: { flow: string; email: string; state: 'open' | 'done' | 'failed' }; github?: { code: string; state: 'open' | 'done' | 'failed' } };
/** A command on a question card. `where: 'mac'`: it runs on the person's Mac over the Mac channel (macchannel.ts),
 *  `action` then names a kit action the Mac runs without a shell (macactions.ts); `command` is what the card shows. */
export type Command = { label: string; command: string; cwd?: string; secret?: boolean; where?: 'mac'; mac?: string; action?: { name: string; args?: Record<string, string> } };
/** An option of a question card. `kind: 'remind'`: a reminder the agent suggests (`at`: when, see remindAtOf in
 *  web/when.ts); picking it hides the task until then, and `reply`, if set, goes to the agent when it is due. `title`:
 *  the task's new title while it waits in Later (why to look at it again; laterTitle in runner.ts writes one without). */
/** `more`: a rare choice of a "Taskdesk suggests" card; the web shows it in the card's ⋯ menu (its key 1–9 still works). */
/** A question on a card (cardqa.ts): the event (an ask or done card, or a decision stack) and, on a stack, the card. */
export type CardQRef = { card: string; stackCard?: string; q: string };
export type Option = { label: string; reply?: string; description?: string; kind?: 'remind'; at?: string; atMs?: number; title?: string; more?: boolean };
/** A button on the done card: "here" sends `reply` to this session; "new" starts a new task with `prompt` (this one
 *  stays open); "remind" hides the task until `at` and then brings it back (and sends `reply` to the agent, if set), with
 *  `title` as the task's title while it waits (see Option). */
export type NextStep = { label: string; description?: string; kind: 'here' | 'new' | 'remind'; reply?: string; prompt?: string; at?: string; atMs?: number; title?: string };
/** Something left that only the person can do. While any is open, the done card offers no Archive. */
/** A to-do of a done card. `due`, `remind`, `group`, `fired`: the to-do list's fields (server/todos.ts, web/todos.ts). */
export type Todo = { text: string; done?: boolean; doneAt?: number; due?: string; remind?: number[]; group?: string; fired?: string[]; /** the task an agent does it in */ agentTask?: string };
/** An open to-do of a task's newest done card as the lists show it (Task.openTodos). */
export type OpenTodo = { i: number; text: string; due?: string; remind?: number[]; group?: string; agentTask?: string };

/** Who wrote a user message. A person typed it ('person', with `person` in multiplayer), the orchestrator or
 *  Taskdesk itself ('system', also a note from another task's agent). 'coordinator': the removed Coordinator session
 *  wrote it (old chats only). An old stored `by: 'agent'` reads as 'system' (normalizeEvent). */
export type UserBy = 'person' | 'orchestrator' | 'system' | 'coordinator';

/** A card Taskdesk itself shows (streams.ts), answered by Taskdesk and not by the agent: merge this task into
 *  another one (`other`), or split a part off into its own task. */
export type Proposal = { kind: 'merge'; other: string } | { kind: 'split'; title: string; brief: string } | { kind: 'move'; place: string } | { kind: 'mac' } | { kind: 'budget'; usd: number; from: number } | { kind: 'bug'; report: string } | { kind: 'security'; action: 'apply-close-ssh' | 'undo' | 'confirm' } | { kind: 'dictation' } | { kind: 'takeover'; to: string; from: string } | HardSiteProposal | SiteBlockedProposal;

/** The card of siteblock.ts: a site refused the server browser. */
export type { SiteBlockedProposal } from './siteblock.ts';
import type { SiteBlockedProposal } from './siteblock.ts';

/** The cards of hardsites.ts: a sign-in that waits (risky-login) or a hint (hard-site). */
export type HardSiteProposal =
  | { kind: 'risky-login'; site: string; host: string; /** the person chose Sign in anyway */ ok?: boolean; /** the person chose Set up a home IP (homeip.ts messages the task once it is ready) */ setup?: boolean; /** that message went out */ told?: boolean }
  | { kind: 'hard-site'; site: string; host: string; ok?: boolean; setup?: boolean; told?: boolean };

/** Where a user message sits in the Claude Code session, for rewind: `uuid` is the message's own id in the session,
 *  `parentUuid` the entry before it (resume there to drop it and all after), `sessionId` the session it went into.
 *  `queued`: sent while the agent works, not read yet (it can still be cancelled). `sendingNow`: the person pressed
 *  Send now; the agent's step is being stopped and it reads the message at once (the clients show "Sending now…"). */
export type SessionRef = { uuid?: string; parentUuid?: string | null; sessionId?: string; queued?: boolean; sendingNow?: boolean };

/** `hidden`: the person rewound the conversation to before this event, or cancelled this queued message, or the agent
 *  replaced this card in the same turn before the person answered it (asks.ts replacedUnseen). Hidden events
 *  stay in the file but getEvents leaves them out. */
/** One field of a card's form (ask_user `fields`). */
export type CardField = { label: string; placeholder?: string; value?: string; kind?: 'long' | 'code' };

/** The one item model of a tool call (web/toolitem.ts): set by addEvent, filled in for old events by normalizeEvent. */
export type ToolItemFields = Partial<ToolItem>;
/** The item model of a status line, an error or Taskdesk's message in the person's place (web/noteitem.ts): set by
 *  addEvent, the key filled in for old events by normalizeEvent. */
/** web/stepnote.ts: the item of an orchestrator note, a command and a compaction (set by addEvent, filled in on read). */
export type StepNoteFields = Partial<StepNote>;
export type NoteFields = Partial<NoteItem>;

export type ChatEvent = { id: string; at: number; hidden?: 'rewound' | 'cancelled' | 'replaced'; /** emoji reactions (web/reactions.ts) */ reactions?: Reaction[] } & (
  /** Events written before multiplayer say `by: 'tim'` for 'person'; getEvents reads them through normalizeEvent. */
  | ({ kind: 'user'; text: string; codexPosition?: { threadId: string; parentId?: string; turnId?: string }; /** engines without file checkpoints: the git snapshot of the task's checkout from before the turn this message started (gitsnap.ts), for a code rewind */ snapshot?: { commit: string; top: string }; by: UserBy; mode: 'wait' | 'continue'; person?: string; /** who or what made it, finer than `by` (a scheduled job, another task's agent); chatitem.ts */ origin?: Origin; /** an "Explain this option" click (asks.ts explainText): answers no card */ explain?: boolean; /** a question on a card (cardqa.ts): the card shows it with the answer, the chat leaves the bubble out */ cardQ?: CardQRef; /** the turn it started only answered a question (runner.ts: asked): the open done card stays, as after an Explain */ asks?: boolean; /** Taskdesk's note of a person's act that hands this task new work (a merge, streams.ts mergeMessage): it moves the work on like the person's own message, so an open done card closes (web/dock.ts movesOn) */ handover?: boolean; /** Taskdesk's note that only resumes a turn a limit, a sign-in, a provider switch or a failed request stopped ("Continue where you stopped"): it gives no new work, so the message before it still started the turn (handover.ts recipientsTurn) */ resume?: boolean; /** a voice message (voice.ts): text is the typed part plus the transcript once it is ready */ voice?: VoiceMeta } & SessionRef & NoteFields)
  | { kind: 'assistant'; text: string; /** Claude: `commentary` (a text before more tool calls), `final_answer` (the turn's last text); chatitem.ts */ phase?: Phase }
  | { kind: 'tool'; name: string; summary: string; input: string; result?: string; isError?: boolean; /** where the call stands, as the engine said (shared/items/chatitem.ts); none: from result and isError */ status?: ItemStatus; /** a shell command's exit code, as the engine said */ exitCode?: number; file?: string; added?: number; removed?: number; /** a subagent's step: its progress, copied from task.subagents (web/stepsub.ts) */ sub?: StepSub; /** edits: the branch the file's checkout was on at the edit (null: detached or unknown; streams.ts) */ branch?: string | null } & ToolItemFields
  /** A decision stack (stack.ts, docs/cards.md "Decision stack"): many prepared decisions the person goes through one after the other. */
  | ({ kind: 'stack' } & Stack)
  | { kind: 'ask'; question: string; context?: string; options: Option[]; /** the person may tick several options and send them together (else one choice) */ multi?: boolean; /** more questions on the same card, one page each (web/multiask.ts) */ more?: { question: string; options: Option[]; multi?: boolean }[]; /** a small next-step box: one action and Not now (ask_user `offer`) */ offer?: boolean; /** the card asks for a written answer: a text field first, options below as suggestions */ input?: { placeholder?: string }; /** a small form in the card: values only the person has (ask_user `fields`) */ fields?: CardField[]; links: Link[]; commands: Command[]; media?: string[]; /** questions on the card and their answers (cardqa.ts) */ qa?: CardQuestion[]; answered?: boolean; /** the orchestrator answered it, not the person (they never saw it): the card says "Answered by Taskdesk" */ byOrchestrator?: boolean; /** server mode: a sign-in page for the live view */ browser?: string; /** a passkey OK on a page of another site, opened in-app (approval.ts) */ approval?: Approval; /** Taskdesk checks by itself whether the step worked and then answers the card (cardwatch.ts) */ watch?: CardWatch; proposal?: Proposal; /** A tickbox under the options (a blocked-site card's Report to Taskdesk, siteblock.ts): the person's own click sets it (`card-tick`) */ tick?: { label: string; on: boolean; hint?: string }; /** An agent's issue text for GitHub (bugreport.ts offerDraft): Taskdesk answers its Send (the person's approval) */ report?: string; /** ask_user: the orchestrator still decides whether it answers in the person's place; not shown as waiting yet */ deciding?: boolean; /** The agent closed it because it no longer applies (close_question, a done report): why */ closed?: string; /** Mac commands approved but not done: index → queued (waits for the Mac) or running */ mac?: Record<number, { state: 'queued' | 'running'; by: string }>; /** run_on_mac's "Waits for your computer" card: its one job's result answers it, whatever the exit code */ macJob?: boolean; /** Put up by a fresh scheduled run (WorkflowJob.fresh): its session; an answer goes on there (Task.freshCards) */ freshSession?: string; /** The sign-ins Taskdesk itself started after the move from the person's computer (movedsignin.ts): the card's text field takes Claude's code, GitHub finishes by itself */ signIn?: MovedSignIn }
  | { kind: 'done'; summary: string; links: Link[]; media?: string[]; /** questions on the next steps and their answers (cardqa.ts) */ qa?: CardQuestion[]; nextSteps?: NextStep[]; todos?: Todo[]; chosen?: number; /** Remind steps (indices) already set from this card: they are not offered again and a second click makes no second reminder. */ reminded?: number[]; /** Several next steps picked at once (chosen is the first of them). */ chosenMany?: number[]; newTaskIds?: string[]; newTaskId?: string }
  | ({ kind: 'orchestrator'; action: 'continue' | 'answer' | 'escalate'; text: string; reason?: string } & StepNoteFields)
  /** `askId`/`index`: the question card and the command on it that this run belongs to. */
  | ({ kind: 'command'; label: string; command: string; exitCode: number | null; secret?: boolean; output?: string; askId?: string; index?: number; where?: 'mac'; approvedBy?: string } & StepNoteFields)
  | ({ kind: 'status'; text: string; action?: Action } & NoteFields)
  /** The session compacted (`summary`: what the agent keeps of the conversation from now on; the row is written with
   *  the boundary and the summary follows when Claude Code sends it). `manual`: the person asked for it (/compact,
   *  the Compact button); else Claude Code compacted by itself at the window. */
  | ({ kind: 'compact'; summary?: string; before: number; after?: number; trigger: 'manual' | 'auto' } & StepNoteFields)
  /** Something done to the task without a chat message (activity.ts): a quiet one-line row. `ref`: the other task it
   *  names (a split, a merge, the task whose agent did it); `who`: who did it, when it was not the task's own agent. */
  | ({ kind: 'activity'; act: Act; text: string; ref?: { id: string; title: string }; who?: string; url?: string; label?: string; where?: 'local-browser' | 'preview' | 'browser'; title?: string; html?: string; folded?: boolean; /** widget: the shape a whole page shows in (web/widget.ts) */ aspect?: '16:9' | '4:3' | '2:1' | '1:1' } & Partial<ActivityItem>)
  | ({ kind: 'error'; text: string } & NoteFields)
  /** The printed result of a slash command Taskdesk answers itself (/context, /status, /usage, /todos, /agents; server/slashout.ts). */
  | { kind: 'slash'; name: string; text: string }
  /** A message between two tasks' agents: 'out' in the sender's chat, 'in' in the receiver's. */
);

type EventInput = ChatEvent extends infer E ? (E extends ChatEvent ? Omit<E, 'id' | 'at'> : never) : never;

/** The set of lists task-commands.json has (listsKey), so it is written only when that changes. */
let commandsKey: string | null = null;
let tasks: Task[] = load();
/** The same tasks by id: getTask runs for every event and live message, and a find over ~1600 tasks each time added up. */
let byId = new Map(tasks.map((t) => [t.id, t]));

/** The followers of a new task started by another task's agent or workflow: that Bot's manager and team, or the
 *  followers of the task that started it; never the owner. Pure, for tests. */
export function followersOf(owner: string | undefined, createdBy: CreatedBy | undefined, parent: Pick<Task, 'bot' | 'followers'> | undefined): string[] {
  if (!owner || !createdBy || createdBy.kind === 'person' || !parent) return [];
  const all = [...(parent.bot ? [parent.bot.manager ?? '', ...(parent.bot.team ?? [])] : []), ...(parent.followers ?? [])];
  return [...new Set(all)].filter((p) => p && p !== owner);
}

// Tasks Bots started before followers existed: their followers from the Bot, once.
for (const t of tasks) {
  if (t.followers || t.createdBy?.kind !== 'agent' && t.createdBy?.kind !== 'workflow') continue;
  const f = followersOf(t.owner, t.createdBy, byId.get((t.createdBy as { taskId: string }).taskId));
  if (f.length) t.followers = f;
}
const events = new Map<string, ChatEvent[]>();
/** When each task's event list was last read or changed (performance.now()): a list nobody used for EVENTS_IDLE_MS is
 *  dropped from memory (sweepEvents) and read from its file again when needed. The open tasks' lists alone held a
 *  few hundred MB on a busy server, and every list ever opened stayed. */
const eventsUsed = new Map<string, number>();
/** Every task's question cards (the `ask` events, also answered or hidden ones), kept while its list is dropped: the
 *  checks that run over all tasks (hasOpenCard, the merge check's open proposals) read only these and so never load a
 *  whole list again. Rebuilt whenever the list is read from its file. */
const askIndex = new Map<string, ChatEvent[]>();
/** The time of each task's newest event, also kept while its list is dropped (the merge check skips tasks with no
 *  edit in its window). */
const lastAt = new Map<string, number>();
export const EVENTS_IDLE_MS = Number(process.env.TASKDESK_EVENTS_IDLE_MS ?? 10 * 60_000);
type Listener = (msg: unknown) => void;
const listeners = new Set<Listener>();

function load(): Task[] {
  let list: Task[];
  try {
    list = JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8')) as Task[];
    if (!Array.isArray(list)) throw new Error('not a list');
  } catch (e) {
    // Only a missing file starts empty; a file that does not read is kept aside, never saved over.
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') setAside(TASKS_FILE, e);
    return [];
  }
  let commands: Record<string, unknown[]> = {};
  try {
    commands = JSON.parse(fs.readFileSync(COMMANDS_FILE, 'utf8')) as Record<string, unknown[]>;
    if (!commands || typeof commands !== 'object' || Array.isArray(commands)) throw new Error('not an object');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') setAside(COMMANDS_FILE, e);
    commands = {};
  }
  commandsKey = listsKey(commands);
  const out = fromDisk(list as (Task & { commandsRef?: string })[], commands);
  // freshCards was a single FreshRun before #1812; a tasks.json from before that still has one as an object. Read
  // as a one-item list so its card still resolves instead of silently never matching again.
  for (const t of out) {
    if (t.freshCards && !Array.isArray(t.freshCards)) t.freshCards = [t.freshCards as unknown as FreshRun];
    // Migrate legacy `previews` field to `localBrowserPages` on load.
    const legacy = (t as Task & { previews?: LocalBrowserPage[] }).previews;
    if (legacy && !t.localBrowserPages) {
      t.localBrowserPages = legacy;
      delete (t as Task & { previews?: LocalBrowserPage[] }).previews;
    }
  }
  return out;
}

// A failed write (disk full, ENOSPC) must never stop the service: a crash ends every running session and the
// taskdesk tool call in flight (a report_done card is lost). Tasks and events stay in memory; writes retry.
let tasksDirty = false;
/** tasks.json one task at a time (taskfile.ts): a write stringifies only the tasks changed since the last one. */
const missed = new Set<string>();
const taskFile = new TaskFileCache<Task>(60, (id) => {
  // A change made past the store's functions: written now by the net, but it may have waited a minute.
  if (missed.has(id)) return;
  missed.add(id);
  console.error(`store: task ${id} changed without updateTask; written by the check in turn`);
});
function writeAtomic(file: string, text: string | Buffer) {
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}
const unwritten = new Map<string, string>();
/** Tasks deleted while the service runs: a turn still shutting down (stop only aborts) must not write their chat again. */
const deleted = new Set<string>();
const broken = new Set<string>();
let retryTimer: NodeJS.Timeout | null = null;
let lastWriteError = '';

function writeFailed(e: unknown) {
  const text = e instanceof Error ? e.message : String(e);
  if (text !== lastWriteError) console.error(`store: cannot write, keeping changes in memory and retrying: ${text}`);
  lastWriteError = text;
  retryTimer ??= setTimeout(() => {
    retryTimer = null;
    flush();
  }, 10_000);
}

/** Why the last write failed, while it still fails (disk.ts shows it). */
export const writeProblem = () => lastWriteError || null;

function writeEventLines(taskId: string, lines: string) {
  try {
    // A failed append may have left half a line: start on a new line, the loader skips the broken one.
    const text = broken.has(taskId) ? `\n${lines}` : lines;
    broken.add(taskId);
    fs.appendFileSync(eventsFile(taskId), text);
    broken.delete(taskId);
    unwritten.delete(taskId);
  } catch (e) {
    writeFailed(e);
  }
}

/** Writes what is still unsaved; true when everything is on disk. */
function flush(): boolean {
  for (const [taskId, lines] of unwritten) writeEventLines(taskId, lines);
  if (unwritten.size) return false; // Keep the task snapshot behind its events.
  try {
    if (tasksDirty) {
      const started = performance.now();
      const disk = taskFile.build(tasks);
      const built = performance.now();
      const key = listsKey(disk.commands);
      // The lists first: a tasks.json on disk never names a list task-commands.json does not have.
      if (key !== commandsKey) {
        writeAtomic(COMMANDS_FILE, JSON.stringify(disk.commands));
        commandsKey = key;
        keepOnly(disk.commands);
      }
      // No indent: the file is rewritten after every task change, and the indent was a fifth of its size and time.
      writeAtomic(TASKS_FILE, disk.data);
      disk.done();
      tasksDirty = false;
      noteSave(built - started, performance.now() - built, disk.stringified);
    }
    if (lastWriteError) console.error('store: writes work again');
    lastWriteError = '';
    return true;
  } catch (e) {
    writeFailed(e);
    return false;
  }
}

/** How long the tasks.json writes took (the load test prints it): count, time to build the text and to write it,
 *  the longest, in ms, and how many tasks were stringified. */
const saves = { n: 0, build: 0, write: 0, max: 0, tasks: 0 };
function noteSave(build: number, write: number, stringified: number) {
  saves.n++;
  saves.build += build;
  saves.write += write;
  saves.max = Math.max(saves.max, build + write);
  saves.tasks += stringified;
}
/** The tasks.json writes since the last call (and resets the numbers). */
export function saveStats() {
  const avg = (x: number) => (saves.n ? +(x / saves.n).toFixed(2) : 0);
  const out = { saves: saves.n, saveBuildMs: avg(saves.build), saveWriteMs: avg(saves.write), saveMaxMs: +saves.max.toFixed(2), saveTasks: avg(saves.tasks) };
  Object.assign(saves, { n: 0, build: 0, write: 0, max: 0, tasks: 0 });
  return out;
}

/** Events of a task go to disk in order: a line waits behind the ones that could not be written yet. */
function appendEventLine(taskId: string, line: string) {
  if (deleted.has(taskId)) return;
  if (eventsSize.has(taskId)) {
    eventsSize.set(taskId, (eventsSize.get(taskId) ?? 0) + line.length);
    loadedSize += line.length;
  }
  const lines = (unwritten.get(taskId) ?? '') + line;
  unwritten.set(taskId, lines);
  writeEventLines(taskId, lines);
}

/** At most one tasks.json write per this many ms. Events are appended at once, so a crash loses at most
 *  this much of the task list's own fields; a normal exit writes at once (the 'exit' hook below). */
const SAVE_EVERY = Number(process.env.TASKDESK_SAVE_MS ?? 1000);
let saveTimer: NodeJS.Timeout | null = null;
/** Marks the task `id` as changed (its JSON is made again at the next write); without an id every task's is. */
function save(id?: string) {
  if (id) taskFile.changed(id);
  else taskFile.all();
  tasksDirty = true;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flush();
  }, SAVE_EVERY);
}
/** Whatever is still unsaved goes to disk when the process ends (process.exit after a drain, a crash's exit). */
process.on('exit', () => {
  if (!tasksDirty && !unwritten.size) return;
  // Every task stringified again: also a change made past the store's functions is on disk.
  if (tasksDirty) taskFile.all();
  flush();
});

/** Writes tasks.json now (tests). */
export function flushTasks(): boolean {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  return flush();
}

export function onChange(fn: Listener) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
/** Live-only messages (streamed text), not stored. */
export function broadcast(msg: unknown) {
  emit(msg);
}
/** Grows with every change of a task that the apps hear of (a `task` or `task-deleted` message): the task lists
 *  (routes/router.ts jsonCachedBy) build again only when it changed. */
let version = 0;
export const tasksVersion = () => version;
function emit(msg: unknown) {
  const type = (msg as { type?: string } | null)?.type;
  if (type === 'task' || type === 'task-deleted') version++;
  for (const fn of listeners) fn(msg);
}
export const listTasks = () => tasks;
/** Tasks the apps show: not the WhatsApp chat (whatsapp.ts), which the person sees only in WhatsApp, and not the Inbox's
 *  conversation sessions (inbox.ts), which show in the Inbox page. Agents still see all. */
export const isHiddenTask = (t: Pick<Task, 'channel' | 'listed'> | undefined) => t?.channel === 'whatsapp' || (t?.channel === 'inbox' && !t.listed);
export const shownTasks = () => tasks.filter((t) => !isHiddenTask(t));
/** A task only its owner sees, in lists and live updates too: the WhatsApp chat, and any channel task with an owner
 *  (an Inbox conversation, listed or not), as authz.ts `can` says for reading it. */
export const ownerOnlyTask = (t: Pick<Task, 'channel' | 'listed' | 'owner'> | undefined) => isHiddenTask(t) || (!!t?.channel && !!t.owner);
/** The tasks a person's app gets: all but someone else's WhatsApp chat (its owner opens it from Bots) and Inbox
 *  conversations. */
export const tasksFor = (person: string | null) => tasks.filter((t) => !ownerOnlyTask(t) || person === null || t.owner === person);
export const getTask = (id: string): Task | undefined => byId.get(id);

/** A task id as the service makes them: 8 hex digits. */
export const isTaskId = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{8}$/.test(id);

type TaskOrigin = Pick<Task, 'owner' | 'createdBy' | 'account' | 'accountPin' | 'parentTaskId'>;

export function createTask(input: { id?: string; prompt: string; cwd: string; model: string; provider?: string; place?: string; title?: string; incognito?: boolean; channel?: 'whatsapp' | 'inbox'; route?: Route; systemFix?: boolean; quiet?: boolean; sideOf?: string; traits?: Traits } & TaskOrigin): Task {
  const now = Date.now();
  const task: Task = {
    // The app may pick the id itself (it shows the task before the service has it); never one that is taken.
    id: input.id && isTaskId(input.id) && !getTask(input.id) ? input.id : newId(),
    title: input.title?.trim() || promptTitle(input.prompt),
    prompt: input.prompt,
    cwd: input.cwd,
    model: input.model,
    provider: input.provider && input.provider !== 'claude' ? input.provider : undefined,
    place: input.place && input.place !== 'mac' ? input.place : undefined,
    status: 'working',
    busy: false,
    pending: null,
    sessionId: null,
    autoTurns: 0,
    costUsd: 0,
    createdAt: now,
    updatedAt: now,
    viewAt: now,
    queue: [],
    lastMode: 'continue',
  };
  if (input.incognito) task.incognito = true;
  if (input.route) task.route = input.route;
  if (input.channel) task.channel = input.channel;
  if (input.systemFix) task.systemFix = true;
  if (input.quiet) task.quiet = true;
  if (input.sideOf) task.sideOf = input.sideOf;
  if (input.traits && Object.keys(input.traits).length) task.traits = input.traits;
  // Multiplayer fields only when given: a single-user task stays exactly as before.
  for (const key of ['owner', 'createdBy', 'account', 'accountPin', 'parentTaskId'] as const) {
    if (input[key] !== undefined) Object.assign(task, { [key]: input[key] });
  }
  const by = input.createdBy;
  const followers = by && by.kind !== 'person' ? followersOf(input.owner, by, byId.get(by.taskId)) : [];
  if (followers.length) task.followers = followers;
  tasks.unshift(task);
  byId.set(task.id, task);
  deleted.delete(task.id);
  save(task.id);
  emit({ type: 'task', task });
  return task;
}

/** A new task id no task has. */
function newId(): string {
  for (;;) {
    const id = randomUUID().slice(0, 8);
    if (!byId.has(id)) return id;
  }
}

// Every session id a task of this install ever had (sessionimport.ts leaves them out: they are Taskdesk's own, also
// after the task moved on to a new session). Newest last, at most 20 000.
const OWN_SESSIONS = path.join(DATA_DIR, 'own-sessions.json');
let ownSessions: string[] | null = null;
export function ownSessionIds(): Set<string> {
  if (!ownSessions) {
    try {
      const raw = JSON.parse(fs.readFileSync(OWN_SESSIONS, 'utf8'));
      ownSessions = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      ownSessions = [];
    }
  }
  return new Set(ownSessions);
}
function rememberOwnSession(id: string) {
  const known = ownSessionIds();
  if (known.has(id)) return;
  ownSessions = [...ownSessions!, id].slice(-20_000);
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    writeAtomic(OWN_SESSIONS, JSON.stringify(ownSessions));
  } catch {}
}

export function updateTask(id: string, patch: Partial<Task>): Task | undefined {
  const task = getTask(id);
  if (!task) return undefined;
  const now = Date.now();
  const wasArchived = task.status === 'archived';
  const wasArchivedAt = task.archivedAt;
  // When clearing a due reminder, compare with the view just before it expired.
  const before = 'remindAt' in patch && task.remindAt && !patch.remindAt ? Math.min(now, task.remindAt - 1) : now;
  const viewBefore = viewOf(task, before);
  // A task from before viewAt keeps its place: its last update stands in for the time it came into its list.
  task.viewAt ??= task.updatedAt;
  // A result or an error that comes while a reminder is set ends the reminder:
  // the task needs the person now. One that was already there when it was put away keeps it in Later.
  // A done report keeps a reminder with a follow-up for the agent (remindThen.reply, e.g. its own "try again in 1 h"):
  // the agent wakes up as planned then, the person is not needed.
  const result = (p: Task['pending'] | undefined) => p === 'done' || p === 'error';
  const followUp = patch.pending === 'done' && !!task.remindThen?.reply && !('remindThen' in patch);
  // An error is new unless the task already shows one: one after the same turn's done report needs the person too.
  const isNew = patch.pending === 'error' ? task.pending !== 'error' : !result(task.pending);
  if ('pending' in patch && result(patch.pending) && isNew && task.remindAt && task.remindAt > now && !('remindAt' in patch) && !followUp) patch = { ...patch, remindAt: null };
  if (Array.isArray(patch.commands) && patch.commands.length) patch = { ...patch, commands: intern(patch.commands) };
  Object.assign(task, patch, { updatedAt: now });
  if (typeof patch.sessionId === 'string' && patch.sessionId) rememberOwnSession(patch.sessionId);
  // The agent starts or stops: an open suggestion card no longer (or again) counts for Needs input (waitsOnCard).
  if (('busy' in patch || 'status' in patch) && !('asking' in patch) && task.status !== 'archived') task.asking = waitsOnCard(id, agentWorks(task));
  if (viewOf(task, now) !== viewBefore) task.viewAt = now;
  // The Now line belongs to a turn: gone when the agent stops.
  if (patch.busy === false && task.now) task.now = null;
  // A stop-check belongs only to an idle Working task between turns: gone once a turn starts or the task leaves Working.
  if ((task.status !== 'working' || task.busy) && task.judgingStop) delete task.judgingStop;
  if (task.judgingStop === null) delete task.judgingStop;
  // A reminder that ends without firing (removed, a reply, archive) takes its follow-up with it.
  if (patch.remindAt === null && !('remindThen' in patch)) delete task.remindThen;
  if (task.status === 'archived') {
    if (!wasArchived) task.archivedAt = now;
  } else delete task.archivedAt;
  // Archiving a task with a schedule puts its open cards away: the person decided, and an archived workflow with an
  // open card would stay under Needs input (viewOf in push.ts, the apps' `view`). A card a later run puts up still shows.
  const closing = !wasArchived && task.status === 'archived' && !!task.workflow?.jobs?.length;
  if (closing && task.asking) task.asking = false;
  save(id);
  emit({ type: 'task', task });
  // A task that leaves Archive, by whatever way (unarchive, undo, a reply, a card answer, a reminder), takes back the
  // side chats that were put away with it: `archivedAt` is gone from the task now, so this is the one place that knows it.
  if (wasArchived && task.status !== 'archived' && wasArchivedAt && !task.sideOf) {
    for (const s of tasks) {
      if (s.sideOf === id && s.status === 'archived' && (s.archivedAt ?? 0) >= wasArchivedAt) updateTask(s.id, { status: 'input', pending: null });
    }
  }
  if (closing) {
    for (const e of storedEvents(id)) {
      if (e.kind === 'ask' && !e.answered && !e.closed) patchEvent(id, e.id, { answered: true, closed: 'Archived', mac: {} });
      if (e.kind === 'stack' && !e.closed && stackWaits(e)) patchEvent(id, e.id, { closed: 'Archived' });
    }
  }
  return task;
}

/** Startup migrations (migrate.ts): `fn` changes a task in place and returns true when it did. No updatedAt, no
 *  broadcast; written at once. Returns how many tasks changed. */
export function migrateTasks(fn: (task: Task) => boolean): number {
  let changed = 0;
  for (const task of tasks) if (fn(task)) changed++;
  if (changed) {
    version++;
    tasksDirty = true;
    taskFile.all();
    flush();
  }
  return changed;
}

export function deleteTask(id: string) {
  tasks = tasks.filter((t) => t.id !== id);
  byId = new Map(tasks.map((t) => [t.id, t]));
  dropEvents(id);
  changed.delete(id);
  // Its chat goes too, also an incognito one; lines still waiting for a write retry must not bring it back, nor the
  // last stream lines of a turn that is still shutting down (`deleted`).
  deleted.add(id);
  unwritten.delete(id);
  broken.delete(id);
  produced.delete(id);
  try {
    fs.rmSync(eventsFile(id), { force: true });
  } catch (e) {
    console.error(`store: cannot remove the chat of deleted task ${id}: ${e instanceof Error ? e.message : e}`);
  }
  for (const m of [askIndex, lastAt, revs]) m.delete(id);
  taskFile.forget(id);
  forgetToolCalls(id);
  // Its published pages (publish.ts) go with it: their links stop working.
  try {
    unpublishTask(path.join(DATA_DIR, 'published'), id);
  } catch {}
  save(id);
  emit({ type: 'task-deleted', id });
}

function eventsFile(taskId: string) {
  return path.join(EVENTS_DIR, `${taskId}.jsonl`);
}

/** A task's events in the current shape: an old `by: 'tim'` message reads as 'person' with the task's owner
 *  (see normalizeEvent). Hidden events (rewound, cancelled) are left out. The stored events and the file keep what they have. */
/** A task's events as stored (also rewound ones), without a copy: for indexes that only read them (routes/media.ts). */
export const rawEvents = (taskId: string): readonly ChatEvent[] => storedEvents(taskId);

export function getEvents(taskId: string): ChatEvent[] {
  const owner = getTask(taskId)?.owner;
  return storedEvents(taskId)
    .filter((ev) => !ev.hidden)
    .map((ev) => normalizeEvent(ev, owner));
}

/** Copies the visible events before `beforeId` into another task (a fork), with their times. The copies point to no
 *  session (a forked session has new uuids), so they offer no rewind. */
export function copyEvents(fromTask: string, toTask: string, beforeId: string) {
  const list = getEvents(fromTask);
  const end = list.findIndex((e) => e.id === beforeId);
  const target = storedEvents(toTask);
  let lines = '';
  for (const ev of end < 0 ? list : list.slice(0, end)) {
    const { uuid: _u, parentUuid: _p, sessionId: _s, queued: _q, sendingNow: _n, ...rest } = ev as ChatEvent & SessionRef;
    const copy = { ...rest, id: randomUUID().slice(0, 12) } as ChatEvent;
    target.push(copy);
    noteEvent(toTask, copy);
    lines += `${JSON.stringify(copy)}\n`;
  }
  if (lines) appendEventLine(toTask, lines);
  // A copied done card's to-dos belong to the new task's state too (openTodos), as they do on the task they came from.
  syncTodos(toTask);
}

/** The events as stored (patchEvent changes these). */
/** The events file's text: '' when there is none yet; one more try on another error (a moment of EMFILE). */
function readEventsText(taskId: string): string {
  for (let i = 0; ; i++) {
    try {
      return fs.readFileSync(eventsFile(taskId), 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return '';
      if (i >= 1) throw e;
    }
  }
}

function storedEvents(taskId: string): ChatEvent[] {
  // Newest use last (the Map keeps insertion order): trimEvents drops from the front.
  eventsUsed.delete(taskId);
  eventsUsed.set(taskId, performance.now());
  let list = events.get(taskId);
  if (list) return list;
  list = [];
  let size = 0;
  let text: string;
  // A previous process may have stopped mid-line. Separate the next append unless the file ends cleanly.
  broken.add(taskId);
  try {
    text = readEventsText(taskId);
    if (!text || text.endsWith('\n')) broken.delete(taskId);
  } catch (e) {
    // Not cached and no index changed: a short-lived error (EMFILE, EIO) must not pass as an empty chat for good,
    // which would close the task's cards and to-dos. The caller gets nothing this time; the next read tries again.
    console.error(`[store] could not read the events of ${taskId}: ${(e as Error).message}`);
    return [];
  }
  {
    const seen = new Map<string, ChatEvent>();
    size = text.length;
    for (const line of text.split('\n')) {
      if (!line) continue;
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        continue; // half a line from a write that failed (disk full)
      }
      if (rec.patch) {
        const ev = seen.get(rec.patch);
        if (ev) Object.assign(ev, rec.fields);
        // A field patched to undefined is left out of the JSON line: `unset` names it, so it goes on reading too.
        if (ev && Array.isArray(rec.unset)) for (const k of rec.unset) delete (ev as unknown as Record<string, unknown>)[k];
      } else if (!seen.has(rec.id)) {
        // An agent mail of an early version (kind 'mail', no longer written or drawn) stays in the file but reads as
        // hidden, like a rewound event: no client or rule meets the old kind.
        if (rec.kind === 'mail') rec.hidden = true;
        // A failed append's retry writes lines that already reached the disk again: the first copy wins.
        list.push(rec);
        seen.set(rec.id, rec);
      }
    }
  }
  // Older chats may have ask cards marked hidden: 'replaced' when a newer card replaced them; keep them visible (folded
  // with their closed reason) so every card that appeared in the chat stays traceable.
  for (const ev of list) {
    if (ev.kind === 'ask' && ev.hidden === 'replaced') delete ev.hidden;
  }
  events.set(taskId, list);
  askIndex.set(taskId, list.filter((e) => e.kind === 'ask' || e.kind === 'stack'));
  lastAt.set(taskId, list.reduce((m, e) => Math.max(m, e.at), 0));
  eventsSize.set(taskId, size);
  loadedSize += size;
  trimEvents(taskId);
  // A task from before Task.plan: its list once, after this read (not in the middle of the caller's work).
  if (getTask(taskId) && getTask(taskId)!.plan === undefined) queueMicrotask(() => syncPlan(taskId));
  return list;
}

/** The size of each loaded list's file (characters read plus lines added since), and their sum: trimEvents keeps the
 *  sum under EVENTS_BUDGET, so a pass over many tasks (the start's card check, the phone list's first previews, an
 *  agent searching old chats) never holds them all at once. */
const eventsSize = new Map<string, number>();
let loadedSize = 0;
export const EVENTS_BUDGET = Number(process.env.TASKDESK_EVENTS_BUDGET_MB ?? 96) * 1e6;

function dropEvents(id: string) {
  events.delete(id);
  eventsUsed.delete(id);
  plans.delete(id);
  loadedSize -= eventsSize.get(id) ?? 0;
  eventsSize.delete(id);
}

/** Whether a list may leave memory now: not a working task's, not one with lines still waiting to be written. */
const droppable = (id: string) => !unwritten.has(id) && !byId.get(id)?.busy;

/** Drops the least recently used lists (not `keep`) while the loaded lists are over the budget. */
function trimEvents(keep: string, budget = EVENTS_BUDGET) {
  for (const id of eventsUsed.keys()) {
    if (loadedSize <= budget) return;
    if (id !== keep && events.has(id) && droppable(id)) dropEvents(id);
  }
}

/** A task's question cards (also answered, closed or hidden ones), without reading its whole list when it was read
 *  before. */
export function askEvents(taskId: string): readonly ChatEvent[] {
  return askIndex.get(taskId) ?? (storedEvents(taskId), askIndex.get(taskId) ?? []);
}

/** When the task's newest event came (0: none). */
export function lastEventAt(taskId: string): number {
  return lastAt.get(taskId) ?? (storedEvents(taskId), lastAt.get(taskId) ?? 0);
}

/** Drops the event lists nobody used for `idleMs` from memory (their file has every line): not a working task's, not
 *  one with lines still waiting to be written. Returns how many it dropped. */
export function sweepEvents(idleMs = EVENTS_IDLE_MS, now = performance.now()): number {
  let n = 0;
  for (const [id, at] of eventsUsed) {
    if (now - at < idleMs || !droppable(id)) continue;
    dropEvents(id);
    n++;
  }
  return n;
}
/** For tests: trimEvents with another budget (bytes); returns the size of the lists still loaded. */
export function trimEventsTo(budget: number): number {
  trimEvents('', budget);
  return loadedSize;
}
/** Whether a task's event list is in memory. A failed read leaves it unloaded. */
export const eventsLoaded = (taskId: string) => events.has(taskId);
setInterval(() => sweepEvents(), 60_000).unref();

/** An edit's branch at the time of the edit, so the merge check (streams.ts) never reads a later switch of a shared
 *  checkout as this task's branch. Only for files in a checkout on this machine. */
function editBranch(taskId: string, ev: { name: string; file?: string; branch?: string | null }): string | null | undefined {
  if (!ev.file || ev.branch !== undefined || !EDIT_TOOLS.has(ev.name)) return undefined;
  const cwd = getTask(taskId)?.cwd;
  if (!cwd) return undefined;
  try {
    const g = gitOf(path.dirname(path.resolve(cwd, ev.file)));
    return g ? g.branch : undefined;
  } catch {
    return undefined;
  }
}

export function addEvent(taskId: string, input: EventInput): ChatEvent {
  if (input.kind === 'tool') {
    const branch = editBranch(taskId, input);
    if (branch !== undefined) input = { ...input, branch };
    input = { ...input, ...toolItem(input) };
  }
  if (isNoteInput(input)) {
    const rec = input as Record<string, unknown>;
    if (typeof rec.labelKey === 'string') {
      const def = noteDef(rec.labelKey);
      const isErr = input.kind === 'error';
      const tone = rec.tone ?? (isErr ? 'danger' : def?.tone ?? 'info');
      const rawIcon = rec.icon ?? def?.icon ?? (isErr ? 'danger' : input.kind === 'user' ? 'retry' : 'info');
      const icon = isErr && rawIcon === 'warn' ? 'danger' : rawIcon;
      if (def?.displayKey) {
        const labelKey = def.displayKey;
        const labelVars = pickNoteVars(labelKey, rec.labelVars as Record<string, string> | undefined);
        const labelSubs = pickNoteVars(labelKey, rec.labelSubs as Record<string, unknown> | undefined);
        const cleaned = { ...input } as Record<string, unknown>;
        delete cleaned.labelVars;
        delete cleaned.labelSubs;
        input = { tone, icon, ...cleaned, labelKey, ...(labelVars ? { labelVars } : {}), ...(labelSubs ? { labelSubs } : {}) } as EventInput;
      } else {
        input = { tone, icon, ...input } as EventInput;
      }
    } else {
      input = { ...noteItem(input), ...input } as EventInput;
    }
  }
  else if (isStepInput(input)) input = { ...input, ...stepNote(input as Parameters<typeof stepNote>[0]) } as EventInput;
  else if (input.kind === 'activity') {
    const rec = input as Record<string, unknown>;
    if (typeof rec.labelKey !== 'string') input = { ...input, ...activityItem(input) } as EventInput;
  }
  const ev = { id: randomUUID().slice(0, 12), at: Date.now(), ...input } as ChatEvent;
  if (deleted.has(taskId)) return ev;
  storedEvents(taskId).push(ev);
  noteEvent(taskId, ev);
  appendEventLine(taskId, `${JSON.stringify(ev)}\n`);
  emit({ type: 'event', taskId, event: ev, rev: eventsVersion(taskId) });
  if (ev.kind === 'ask' || ev.kind === 'stack') syncAsking(taskId);
  if (ev.kind === 'done') syncTodos(taskId);
  if (ev.kind === 'done' || ev.kind === 'user') {
    plans.delete(taskId);
    syncPlan(taskId);
  }
  if (ev.kind === 'tool') syncNow(taskId, ev);
  syncPrs(taskId, JSON.stringify(input));
  if (AGENT_KINDS.has(ev.kind)) syncLinks(taskId, JSON.stringify(input));
  return ev;
}

/** Keeps the indexes that outlive a dropped list (askIndex, lastAt) in step with a new event of a loaded list. */
function noteEvent(taskId: string, ev: ChatEvent) {
  revs.set(taskId, eventsRev(taskId) + 1);
  noteChange(taskId, ev.id);
  if (ev.kind === 'ask' || ev.kind === 'stack') askIndex.get(taskId)?.push(ev);
  lastAt.set(taskId, Math.max(lastAt.get(taskId) ?? 0, ev.at));
}

/** When a decision stack's picks go to the agent (stackflow.ts). Not updateTask: a pick must not move the task in the
 *  lists. */
export function setStackDue(taskId: string, at: number | null) {
  const task = getTask(taskId);
  if (!task || (task.stackDue ?? null) === at) return;
  if (at === null) delete task.stackDue;
  else task.stackDue = at;
  save(taskId);
}

/** Keeps Task.prs in step with the PR links of the chat (web/prs.ts). Not updateTask: it must not move the task in the
 *  lists. */
function syncPrs(taskId: string, text: string) {
  const found = prsIn(text);
  if (!found.length) return;
  const task = getTask(taskId);
  const next = task && addPrs(task.prs, found);
  if (!task || !next) return;
  task.prs = next;
  save(taskId);
  emit({ type: 'task', task });
}

/** The events whose links the task's agent produced: its text, its tools' input and output, its done card. */
const AGENT_KINDS = new Set<ChatEvent['kind']>(['assistant', 'tool', 'done']);
const LINK = /https:\/\/[^\s"'`<>()[\]{}\\|^]+/gi;
const LINKS_MAX = 1000;
/** Per task, the https links its agent produced (linksIn): incoming webhooks send a delivery that names one into that
 *  task (taskForLinks in webhooks.ts). Memory only: built from the events on the first ask, kept in step after that. */
const produced = new Map<string, Set<string>>();

/** The https links in a text, each once: lower case, without the #fragment, trailing punctuation or slash. */
export function linksIn(text: string): string[] {
  if (!text.includes('https://')) return [];
  const out = new Set<string>();
  for (const m of text.matchAll(LINK)) {
    const u = m[0].replace(/#.*$/, '').replace(/[.,;:!?*_'"]+$/, '').replace(/\/+$/, '').toLowerCase();
    if (u.length > 12) out.add(u);
  }
  return [...out];
}

function syncLinks(taskId: string, text: string) {
  const set = produced.get(taskId);
  if (!set) return; // not asked for yet: built from the events when it is
  for (const u of linksIn(text)) {
    set.delete(u);
    set.add(u);
  }
  for (const u of set) {
    if (set.size <= LINKS_MAX) break;
    set.delete(u);
  }
}

/** The links the task's agent produced (see `produced`). */
export function producedLinks(taskId: string): ReadonlySet<string> {
  let set = produced.get(taskId);
  if (!set) {
    produced.set(taskId, (set = new Set()));
    for (const ev of storedEvents(taskId)) if (!ev.hidden && AGENT_KINDS.has(ev.kind)) syncLinks(taskId, JSON.stringify(ev));
  }
  return set;
}

/** Tasks from before Task.prs: their PRs from their events, once (`prs-indexed` in the data folder), in the background
 *  a task at a time so the start is not held up. */
export async function indexPrs(): Promise<void> {
  const mark = path.join(DATA_DIR, 'prs-indexed');
  if (fs.existsSync(mark)) return;
  for (const t of [...tasks]) {
    let text = '';
    try {
      text = await fs.promises.readFile(eventsFile(t.id), 'utf8');
    } catch {
      continue;
    }
    const next = addPrs(t.prs, prsIn(text));
    if (next) {
      t.prs = next;
      emit({ type: 'task', task: t });
    }
  }
  save();
  try {
    fs.writeFileSync(mark, `${new Date().toISOString()}\n`);
  } catch {
    // read-only data: it runs again at the next start
  }
}

/** How often a task's events were changed in place (patchEvent): indexes over them (routes/media.ts) build again. */
const patchCount = new Map<string, number>();
export const eventPatches = (taskId: string): number => patchCount.get(taskId) ?? 0;
/** How often a task's events changed in this process (a new event or a patch): what is worked out from them can be
 *  kept until it grows (streams.ts cachedWorkInfo). */
const revs = new Map<string, number>();
export const eventsRev = (taskId: string): number => revs.get(taskId) ?? 0;
/** This process: a version from before a restart names other revs, so it never passes for a current one. */
const BOOT = randomUUID().slice(0, 8);
/** Which events changed (added or patched) in this process, and at which rev: what a client with an older version
 *  needs (eventsSince). Kept while a list is dropped from memory, so a reconnect after a quiet hour still gets a delta. */
const changed = new Map<string, Map<string, number>>();
function noteChange(taskId: string, eventId: string) {
  let m = changed.get(taskId);
  if (!m) changed.set(taskId, (m = new Map()));
  m.set(eventId, eventsRev(taskId));
}

/** A task's chat version: it changes with every new or changed event (a hidden one too) and with every restart. The
 *  events route's ETag and the base of a delta (`since`); every live event carries it (`rev`). */
export const eventsVersion = (taskId: string): string => `${BOOT}.${eventsRev(taskId)}`;

/** A page of a task's visible events, oldest first, without building the whole list: the `limit` events before event
 *  `before` (the chat's end when none). The chat's end also brings the newest question and done card when they are
 *  older (as web/chattail.ts: the dock and the list read them). `older`: visible events before the page that are not
 *  in it. A `before` the chat does not have gives an empty page. */
/** `from`: the oldest event of the page's own run of events (the open cards it brings along may be older), the `before`
 *  of the next older page. */
export function eventsPage(taskId: string, o: { limit: number; before?: string }): { events: ChatEvent[]; older: number; version: string; from?: string } {
  const list = storedEvents(taskId);
  const version = eventsVersion(taskId);
  let end = list.length;
  if (o.before) {
    end = list.findIndex((e) => e.id === o.before);
    if (end < 0) return { events: [], older: 0, version };
  }
  const at: number[] = [];
  let i = end - 1;
  for (; i >= 0 && at.length < o.limit; i--) if (!list[i].hidden) at.push(i);
  const from = at.length ? list[at[at.length - 1]].id : undefined;
  let older = 0;
  for (let j = i; j >= 0; j--) if (!list[j].hidden) older++;
  if (!o.before && older) {
    for (const kind of ['ask', 'done', 'stack'] as const) {
      if (at.some((k) => list[k].kind === kind)) continue;
      for (let j = i; j >= 0; j--) {
        if (list[j].hidden || list[j].kind !== kind) continue;
        at.push(j);
        older--;
        break;
      }
    }
  }
  at.sort((a, b) => a - b);
  const owner = getTask(taskId)?.owner;
  return { events: at.map((k) => normalizeEvent(list[k], owner)), older, version, ...(from ? { from } : {}) };
}

/** What changed in a task's chat after `since` (a version of eventsVersion): the new and changed visible events in
 *  chat order, and the ids of the events hidden since (rewound, cancelled, replaced). `reset`: `since` is not of this
 *  process (a restart) or not valid; the client loads the chat again. */
export function eventsSince(taskId: string, since: string): { events: ChatEvent[]; removed: string[]; version: string } | { reset: true; version: string } {
  const version = eventsVersion(taskId);
  const [boot, revText] = since.split('.');
  const rev = Number(revText);
  if (boot !== BOOT || !/^\d+$/.test(revText ?? '') || rev > eventsRev(taskId)) return { reset: true, version };
  const ids = new Set<string>();
  for (const [id, r] of changed.get(taskId) ?? []) if (r > rev) ids.add(id);
  if (!ids.size) return { events: [], removed: [], version };
  const owner = getTask(taskId)?.owner;
  const events: ChatEvent[] = [];
  const removed: string[] = [];
  for (const ev of storedEvents(taskId)) {
    if (!ids.has(ev.id)) continue;
    if (ev.hidden) removed.push(ev.id);
    else events.push(normalizeEvent(ev, owner));
  }
  return { events, removed, version };
}


export function patchEvent(taskId: string, eventId: string, fields: Record<string, unknown>) {
  if (deleted.has(taskId)) return;
  const ev = storedEvents(taskId).find((e) => e.id === eventId);
  if (!ev) return;
  patchCount.set(taskId, eventPatches(taskId) + 1);
  revs.set(taskId, eventsRev(taskId) + 1);
  noteChange(taskId, eventId);
  if (ev.kind === 'tool' && typeof fields.file === 'string') {
    const branch = editBranch(taskId, { name: typeof fields.name === 'string' ? fields.name : ev.name, file: fields.file, branch: ev.branch });
    if (branch !== undefined) fields = { ...fields, branch };
  }
  // A new text of a status line (a retry counting up in place) gives a new key and vars.
  if (isNoteInput(ev) && typeof fields.text === 'string') {
    const { labelKey, labelVars, labelSubs, icon, tone } = noteItem({ kind: ev.kind, text: fields.text, by: (ev as { by?: string }).by });
    fields = { labelKey, labelVars, labelSubs, icon, tone, ...fields };
  }
  // A compaction's sizes (the summary and the size after come later) and a command's label follow its fields.
  if (ev.kind === 'activity' && ('text' in fields || 'who' in fields)) fields = { ...fields, ...withoutStale(activityItem({ ...(ev as object), ...fields } as Parameters<typeof activityItem>[0])) };
  if (isStepInput(ev)) fields = { ...fields, ...stepNote({ ...(ev as object), ...fields } as Parameters<typeof stepNote>[0]) };
  // A new name or input (an engine's update of a running call) gives a new label.
  if (ev.kind === 'tool' && ('name' in fields || 'input' in fields || 'file' in fields)) {
    const next = { name: typeof fields.name === 'string' ? fields.name : ev.name, input: typeof fields.input === 'string' ? fields.input : ev.input, summary: typeof fields.summary === 'string' ? fields.summary : ev.summary, file: typeof fields.file === 'string' ? fields.file : ev.file };
    fields = { ...fields, ...toolItem(next) };
  }
  Object.assign(ev, fields);
  const unset = Object.keys(fields).filter((k) => fields[k] === undefined);
  for (const k of unset) delete (ev as unknown as Record<string, unknown>)[k];
  appendEventLine(taskId, `${JSON.stringify(unset.length ? { patch: eventId, fields, unset } : { patch: eventId, fields })}\n`);
  syncPrs(taskId, JSON.stringify(fields));
  if (AGENT_KINDS.has(ev.kind)) syncLinks(taskId, JSON.stringify(fields));
  // `patch`: an update of an event already sent (a card answered or closed), not a new one (channels.ts sends only new ones).
  emit({ type: 'event', taskId, event: ev, patch: true, rev: eventsVersion(taskId) });
  if (ev.kind === 'ask' || ev.kind === 'stack') syncAsking(taskId);
  if (ev.kind === 'done' || 'hidden' in fields) syncTodos(taskId);
  if ((ev.kind === 'tool' && isPlanTool(ev.name)) || 'hidden' in fields) {
    plans.delete(taskId);
    syncPlan(taskId);
  }
}

/** The row of a series of retries ("… Trying again in 30 s (2/3)."): the first try adds it, each next one updates that
 *  same row in place, so the chat shows one line that counts up instead of one per try. */
const retryRows = new Map<string, string>();
export function retryNote(taskId: string, tries: number, text: string) {
  const id = tries > 1 ? retryRows.get(taskId) : undefined;
  const row = id ? storedEvents(taskId).find((e) => e.id === id && e.kind === 'status' && !e.hidden) : undefined;
  if (row) return patchEvent(taskId, row.id, { text });
  retryRows.set(taskId, addEvent(taskId, { kind: 'status', text }).id);
}

/** Keeps Task.openTodos in step with the newest done card (also after Archive; the issues follow the card through
 *  issues.ts `watchTasks`). */
export function syncTodos(taskId: string) {
  const task = getTask(taskId);
  if (!task) return;
  const events = storedEvents(taskId);
  const open = openTodosOf(events);
  const done = doneTodosOf(events);
  const was = task.openTodos ?? [];
  const wasDone = task.doneTodos ?? [];
  const same = <T extends { i: number; text: string }>(a: T[], b: T[]) => a.length === b.length && a.every((t, k) => JSON.stringify(t) === JSON.stringify(b[k]));
  if (same(open, was) && same(done, wasDone)) return;
  // Not updateTask: ticking a to-do must not move the task in the lists (updatedAt).
  if (open.length) task.openTodos = open;
  else delete task.openTodos;
  if (done.length) task.doneTodos = done;
  else delete task.doneTodos;
  save(taskId);
  emit({ type: 'task', task });
}

/** The step list of each task's chat (planOf: also closed by a done card, gone once the agent stops following it),
 *  rebuilt from the events when missing. */
const plans = new Map<string, PlanItem[] | null>();

/** Keeps Task.now (what the agent does right now) in step while it works. */
function syncNow(taskId: string, ev: Extract<ChatEvent, { kind: 'tool' }>) {
  const task = getTask(taskId);
  if (!task) return;
  // Every tool call can make a list stale (planOf counts them), so the list is read again from the events; the
  // cache only saves that work for the calls between two changes of the list.
  let plan = plans.get(taskId);
  if (plan === undefined || isPlanTool(ev.name) || plan) plan = planOf(storedEvents(taskId));
  plans.set(taskId, plan);
  const planChanged = setPlan(task, plan);
  const now = nowOf(plan, isPlanTool(ev.name) ? null : ev) ?? task.now ?? null;
  const nowChanged = !!now && !sameJson(task.now ?? null, now);
  if (nowChanged) task.now = now;
  if (!planChanged && !nowChanged) return;
  save(taskId);
  emit({ type: 'task', task });
}

const sameJson = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** The longest step list a task carries, and the longest words of a step (an agent's list is short; this only keeps a
 *  runaway one from bloating every task list). */
const PLAN_MAX = 60;
const PLAN_TEXT_MAX = 300;

/** Sets Task.plan to the list (cut to PLAN_MAX steps of PLAN_TEXT_MAX characters); whether it changed. */
function setPlan(task: Task, plan: PlanItem[] | null): boolean {
  const next = plan?.length
    ? plan.slice(0, PLAN_MAX).map((p) => ({ ...p, content: p.content.slice(0, PLAN_TEXT_MAX), ...(p.activeForm !== undefined ? { activeForm: p.activeForm.slice(0, PLAN_TEXT_MAX) } : {}) }))
    : null;
  if (task.plan !== undefined && sameJson(task.plan, next)) return false;
  task.plan = next;
  return true;
}

/** Keeps Task.plan in step after a change that is no tool call (a done card, a message of the person, a rewind) and
 *  fills it in once for a task from before it existed (storedEvents). */
function syncPlan(taskId: string) {
  const task = getTask(taskId);
  if (!task) return;
  const plan = planOf(storedEvents(taskId));
  plans.set(taskId, plan);
  if (!setPlan(task, plan)) return;
  save(taskId);
  emit({ type: 'task', task });
}

/** Whether a card of the task waits for the person: not answered, not closed, not still with the orchestrator. */
export const hasOpenCard = (taskId: string) => askEvents(taskId).some((e) => e.kind === 'ask' && !e.hidden && !e.answered && !e.closed && !e.deciding);

/** A card Taskdesk itself suggests (a merge, split or move, a bug report, a budget, a security or dictation step),
 *  not one that holds the agent: a Mac command card (`mac`) waits for the person like a question. */
export const isSuggestion = (e: { proposal?: Proposal }) => !!e.proposal && e.proposal.kind !== 'mac';
/** A task takeover card (handover.ts): it is only for the recipient, so it puts the task in nobody's Needs you and
 *  no push of the task names it (the recipient gets a push of their own). */
export const isTakeover = (e: ChatEvent): boolean => e.kind === 'ask' && e.proposal?.kind === 'takeover';

/** Whether the task waits on a card of the person (Task.asking): a question card always; a suggestion only once its
 *  agent stopped, so a task whose agent still works stays in Working with "Taskdesk suggests" below its chat. */
export function waitsOnCard(taskId: string, working: boolean): boolean {
  return askEvents(taskId).some((e) => (e.kind === 'ask' && !e.hidden && !e.answered && !e.closed && !e.deciding && !isTakeover(e) && (!working || !isSuggestion(e))) || (e.kind === 'stack' && !e.hidden && stackWaits(e)));
}
const agentWorks = (t: Task) => t.busy || t.status === 'working';

/** The recent sign-in cards (ask_user `browser`, open or not) of one person's tasks (null: every task, single-user), all
 *  tasks: the sensitive-site wipe keeps an open one's site for 2 h from the first card for it (sensitive.ts
 *  `cardHolds`). Only tasks changed in the last `since` ms can have a card that counts. */
export function openSignInCards(person: string | null, since = 4 * 60 * 60_000): { url: string; at: number; open: boolean }[] {
  const out: { url: string; at: number; open: boolean }[] = [];
  const from = Date.now() - since;
  for (const t of tasks) {
    if ((t.updatedAt ?? 0) < from || (person !== null && t.owner !== person)) continue;
    for (const e of askEvents(t.id)) if (e.kind === 'ask' && e.browser && e.at >= from) out.push({ url: e.browser, at: e.at, open: !e.hidden && !e.answered && !e.closed && !e.deciding });
  }
  return out;
}

/** Keeps Task.asking in step with the task's cards (the lists show a task with an open card under Needs input). A card
 *  that opens while the task waits in Later ends the reminder: the task needs the person now and comes back to Needs
 *  you (a task put away with a card already open stays in Later). */
export function syncAsking(taskId: string) {
  const task = getTask(taskId);
  if (!task) return;
  const asking = waitsOnCard(taskId, agentWorks(task));
  const approval = asking ? openApproval(storedEvents(taskId)) : null;
  const back = asking && !task.asking && !!task.remindAt && task.remindAt > Date.now();
  if (!!task.asking !== asking || (task.approval ?? null) !== approval) updateTask(taskId, { asking, approval, ...(back ? { remindAt: null } : {}) });
}

const isStepInput = (e: { kind: string }) => e.kind === 'orchestrator' || e.kind === 'command' || e.kind === 'compact';
/** The item of an orchestrator note, a command or a compaction by the current rules (web/stepnote.ts): the same object
 *  when it already has it. */
function withCurrentStep(ev: ChatEvent): ChatEvent {
  const item = stepNote(ev as Parameters<typeof stepNote>[0]) as Record<string, unknown> | undefined;
  if (!item) return ev;
  const rec = ev as unknown as Record<string, unknown>;
  if (STEP_NOTE_FIELDS.every((k) => sameJson(rec[k], item[k]))) return ev;
  const out: Record<string, unknown> = { ...rec };
  for (const k of STEP_NOTE_FIELDS) delete out[k];
  return { ...out, ...item } as unknown as ChatEvent;
}

/** The activity item's fields with the ones it does not set as undefined (a patch then unsets a key of the old text). */
function withoutStale(item: ActivityItem): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of ACTIVITY_FIELDS) out[k] = (item as Record<string, unknown>)[k];
  return out;
}
const activityCache = new WeakMap<object, { text?: string; who?: string; item: ActivityItem }>();
/** An activity row with its item by the current rules (web/activityitem.ts; the table of server texts grows): the
 *  same object when it already has it. Worked out once per event object. */
function withCurrentActivity(ev: Extract<ChatEvent, { kind: 'activity' }>): ChatEvent {
  let c = activityCache.get(ev);
  if (!c || c.text !== ev.text || c.who !== ev.who) {
    c = { text: ev.text, who: ev.who, item: activityItem(ev) };
    activityCache.set(ev, c);
  }
  const rec = ev as unknown as Record<string, unknown>;
  const it = c.item as unknown as Record<string, unknown>;
  if (ACTIVITY_FIELDS.every((k) => sameJson(rec[k], it[k]))) return ev;
  const out: Record<string, unknown> = { ...rec };
  for (const k of ACTIVITY_FIELDS) delete out[k];
  return { ...out, ...c.item } as unknown as ChatEvent;
}

/** A status line, an error or a message Taskdesk sent in the person's place: it carries a note item. */
function isNoteInput(e: { kind: string; by?: unknown }): boolean {
  return e.kind === 'status' || e.kind === 'error' || (e.kind === 'user' && e.by === 'system');
}
const noteCache = new WeakMap<object, { text: string; item: NoteItem }>();
const NOTE_KEYS_OF = ['labelKey', 'labelVars', 'labelSubs'] as const;
/** The note item by the current rules: the key and vars from the text (old events have none, and the table grows),
 *  the tone and icon as stored when the event has them (set where it was made). */
function withCurrentNote(ev: ChatEvent): ChatEvent {
  const rec = ev as unknown as Record<string, unknown>;
  // New events written by key at the call site already carry their labelKey: resolve tone/icon by key without regex backfill.
  if (typeof rec.labelKey === 'string') {
    const def = noteDef(rec.labelKey);
    if (def) {
      const isErr = ev.kind === 'error';
      const tone = rec.tone ?? (isErr ? 'danger' : def.tone);
      const rawIcon = rec.icon ?? def.icon;
      const icon = isErr && rawIcon === 'warn' ? 'danger' : rawIcon;
      const labelKey = def.displayKey ?? rec.labelKey;
      const labelVars = def.displayKey ? pickNoteVars(labelKey, rec.labelVars as Record<string, string> | undefined) : rec.labelVars;
      const labelSubs = def.displayKey ? pickNoteVars(labelKey, rec.labelSubs as Record<string, unknown> | undefined) : rec.labelSubs;
      if (rec.labelKey === labelKey && sameJson(rec.labelVars, labelVars) && sameJson(rec.labelSubs, labelSubs) && rec.tone === tone && rec.icon === icon) return ev;
      const out: Record<string, unknown> = { ...rec, labelKey, tone, icon };
      if (labelVars === undefined) delete out.labelVars;
      else out.labelVars = labelVars;
      if (labelSubs === undefined) delete out.labelSubs;
      else out.labelSubs = labelSubs;
      return out as unknown as ChatEvent;
    }
  }
  const text = (ev as { text?: string }).text ?? '';
  let c = noteCache.get(ev);
  if (!c || c.text !== text) {
    c = { text, item: noteItem({ kind: ev.kind, text, by: (ev as { by?: string }).by }) };
    noteCache.set(ev, c);
  }
  const item = c.item;
  const want: Record<string, unknown> = { labelKey: item.labelKey, labelVars: item.labelVars, labelSubs: item.labelSubs, tone: rec.tone ?? item.tone, icon: rec.icon ?? item.icon };
  if ([...NOTE_KEYS_OF, 'tone', 'icon'].every((k) => sameJson(rec[k], want[k]))) return ev;
  const out: Record<string, unknown> = { ...rec };
  for (const k of NOTE_KEYS_OF) delete out[k];
  for (const [k, v] of Object.entries(want)) if (v !== undefined) out[k] = v;
  return out as unknown as ChatEvent;
}

/** An Answer card of the removed `answer` tool (events written before 01.12.2026). */
/** The item of a tool event by the current rules, worked out once per event object and call (a long chat is read
 *  often; toolItem parses the stored input). */
const itemCache = new WeakMap<object, { name: string; input?: string; summary?: string; file?: string; item: ToolItem }>();
function currentItem(ev: Extract<ChatEvent, { kind: 'tool' }>): ToolItem {
  const c = itemCache.get(ev);
  if (c && c.name === ev.name && c.input === ev.input && c.summary === ev.summary && c.file === ev.file) return c.item;
  const item = toolItem(ev);
  itemCache.set(ev, { name: ev.name, input: ev.input, summary: ev.summary, file: ev.file, item });
  return item;
}
const ITEM_KEYS = ['act', 'label', 'labelKey', 'labelVars', 'labelSub', 'icon', 'source', 'quiet'] as const;
function withCurrentItem(ev: Extract<ChatEvent, { kind: 'tool' }>): ChatEvent {
  const item = currentItem(ev);
  const rec = ev as unknown as Record<string, unknown>;
  const it = item as unknown as Record<string, unknown>;
  if (ITEM_KEYS.every((k) => sameJson(rec[k], it[k]))) return ev;
  const rest: Record<string, unknown> = { ...rec };
  for (const k of ITEM_KEYS) delete rest[k];
  return { ...rest, ...item } as unknown as ChatEvent;
}

type OldAnswer = { id: string; at: number; kind: 'answer'; question: string; answer: string; links?: Link[] };

/** The current shape of an event: an old `by: 'tim'` becomes `by: 'person'` with the task's owner (none in
 *  single-user mode), an old `by: 'agent'` becomes 'system'; an old Answer card reads as the agent's plain text. Returns a copy when it changes something;
 *  the stored event stays as it is. */
export function normalizeEvent(ev: ChatEvent, owner?: string): ChatEvent {
  if ((ev as { kind: string }).kind === 'answer') {
    const { id, at, question, answer, links } = ev as unknown as OldAnswer;
    const more = (links ?? []).map((l) => `- [${l.label}](${l.url})`).join('\n');
    return { id, at, kind: 'assistant', text: `**${question}**\n\n${answer}${more ? `\n\n${more}` : ''}` };
  }
  // Tool events get their act, label and icon as the current rules give them when they are read: events stored before
  // the item model have none, and a stored label from older rules (web/toolitem.ts got better since) is not kept. A plan
  // tool stored with an item from before `quiet` gets it too, so no app shows it as a step.
  if (ev.kind === 'tool') return withCurrentItem(ev);
  // A note of another task's agent from an early version (`by: 'agent'`): Taskdesk's message, as such notes are now.
  if (ev.kind === 'user' && (ev.by as string) === 'agent') {
    const { fromTask: _t, fromOwner: _o, hop: _h, ...rest } = ev as typeof ev & { fromTask?: string; fromOwner?: string; hop?: number };
    return withCurrentNote({ ...rest, by: 'system' } as ChatEvent);
  }
  if (isNoteInput(ev)) return withCurrentNote(ev);
  if (isStepInput(ev)) return withCurrentStep(ev);
  if (ev.kind === 'activity') return withCurrentActivity(ev);
  if (ev.kind !== 'user' || (ev.by as string) !== 'tim') return ev;
  const person = ev.person ?? owner;
  return { ...ev, by: 'person', ...(person ? { person } : {}) };
}

/** A message a person typed (of getEvents, where an old 'tim' already reads as 'person'). */
export const isPersonMessage = (ev: ChatEvent) => ev.kind === 'user' && ev.by === 'person';

/** How many pages a task keeps. The lists show the newest 8 and "Show more" (web/LocalBrowserList.tsx, the phone apps). */
export const MAX_LOCAL_BROWSER_PAGES = 30;

/** A page the agent showed in the local browser: newest first, one entry per address, at most `MAX_LOCAL_BROWSER_PAGES`. */
export function addLocalBrowserPage(list: LocalBrowserPage[] | undefined, url: string, label: string, at = Date.now(), file?: string, rev?: number): LocalBrowserPage[] {
  const old = (list ?? []).find((p) => p.url === url);
  const where = file ?? old?.path;
  // Never lower: the clients reload a page whose rev grew, and the same address opened again is always news.
  const r = Math.max(rev ?? at, (old?.rev ?? 0) + (old ? 1 : 0));
  return [{ url, label: label || old?.label || '', at, ...(where ? { path: where } : {}), rev: r }, ...(list ?? []).filter((p) => p.url !== url)].slice(0, MAX_LOCAL_BROWSER_PAGES);
}

/** A shown file changed (server/previewwatch.ts): its entry gets the new `rev` and comes first again (newest), so the
 *  open local browser reloads and the phone apps offer it again. Unchanged (the same list) when the address is not there or
 *  the rev is not newer. */
export function bumpLocalBrowserPage(list: LocalBrowserPage[] | undefined, url: string, rev: number, at = Date.now()): LocalBrowserPage[] | undefined {
  const old = list?.find((p) => p.url === url);
  if (!list || !old || (old.rev ?? 0) >= rev) return list;
  return [{ ...old, at, rev }, ...list.filter((p) => p !== old)];
}
