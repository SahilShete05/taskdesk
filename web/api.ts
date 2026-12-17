import type { InUse } from './inuse.ts';
import type { AgentTodos, DoneWindow, TodoStyle } from './issues.ts';
import type { LabelPart, ToolItem } from './toolitem.ts';
import type { ChatSteps } from './turnfold.ts';
import type { NoteItem } from './noteitem.ts';
import type { StepNote } from './stepnote.ts';
import type { ActivityItem } from './activityitem.ts';
import type { StepSub } from './stepsub.ts';
import { stepLabel } from './toolgroup.ts';
import type { PlanItem } from './plan.ts';
import type { Reaction } from './reactions.ts';
import type { ChatItem } from '../shared/contracts/chatitem.gen.ts';
import type { DevServerList, DevServerStart } from './devservers.ts';
import type { OptionDescriptor, Traits } from './modeloptions.ts';
import { serverText, t as tr } from './i18n.ts';
// Client side of the Taskdesk service.
import type { FeatureSettings } from './features.ts';
import { withUndo } from './undoapi.ts';
import type { ComputerPlatform } from './device.ts';
import type { UpdateFeed } from './updateprogress.ts';
import type { SessionCommand } from './slash.ts';
import { asList } from './lists.ts';
import type { SeenDevice } from './devices.ts';
import { SEND_TIMEOUT_MS } from './unsent.ts';
import type { Priority } from './priority.ts';
import type { JobLast, WorkItem, WorkStatus } from './worklist.ts';
import type { AutoDraft, InboxSource, InboxThread } from './inbox-rules.ts';
import type { CareReports, CareStatus } from './care.ts';

/** A published page (server/publish.ts): one public link, its versions each with their own. */
/** `mode`: what shows; `sso`: a picture of the sign-in account is known; `from`: whose it is (GitHub, Google; a server
 *  before it leaves it out); `url`: the picture's address, if any. */
export type ProfilePicture = { mode: 'sso' | 'upload' | 'initials'; sso: boolean; from?: string; url?: string };
export type PublishedPage = { key: string; title: string; at: number; url: string; versions: { n: number; at: number; event: string; url: string }[] };

/** Settings › Team: who is on this server, how they sign in and how far adding the last person got. */
export type PeopleAdmin = {
  /** `invited`: added here and not joined yet (no sign-in, no device); `setup`: root is still at it (account, gateway,
   *  invite link), they are not on the server yet; `invite`: their invite link while it is valid (network servers). */
  people: { id: string; name: string; admin: boolean; login: string; invited?: boolean; setup?: 'account' | 'gateway' | 'invite'; invite?: { code: string; expires: number } }[];
  /** A Taskdesk network server: no login to type, the new person joins with a code. */
  mesh: boolean;
  /** The admin who looks (their own row has no role change or Remove). */
  me?: string;
  /** `kind`: what the last root run did; missing on runs from before removals existed (adding). */
  status: { installed: boolean; kind?: 'add' | 'remove'; rid?: string; state?: 'running' | 'done' | 'failed'; step?: 'account' | 'gateway' | 'invite'; id?: string; name?: string; code?: string; message?: string; at?: number };
};
/** What removing a person did at once (server/removeperson.ts); `rid`: the root part to wait for. */
export type PersonRemoved = { id: string; name: string; rid?: string; stopped: number; paused: number; devices: number; note?: string };

/** One of my devices on the Taskdesk network (server/mesh.ts). */
export type MeshDevice = { id: string; name: string; ip: string | null; online: boolean; lastSeen: string | null; /** the place id when the server found this device to be the person's computer running tasks (shown once, as that place) */ place?: string | null; /** phone app, desktop app's computer, or a server (older servers send none: a computer) */ kind?: 'phone' | 'computer' | 'server'; /** the device this request came from */ self?: boolean };
/** A network-only share link for a local port on the server (server/meshshare.ts, #1240). */
export type MeshShare = { id: string; port: number; label: string; owner: string; people: string[]; task?: string; createdAt: number; path: string; link: string };

export type Status = 'working' | 'input' | 'archived';
export type Pending = 'ask' | 'done' | 'reply' | 'stopped' | 'error' | 'limit' | null;
/** The Now line of a working task: a wait for a heavy-job slot comes first (it explains why nothing moves). */
export function nowLine(t: Pick<Task, "busy" | "now" | "heavyWait">): { text: string; step?: number; of?: number; title?: string } | null {
  if (!t.busy) return null;
  if (t.heavyWait) return { text: tr('Waiting for a heavy-job slot ({inUse} of {slots} in use)', { inUse: t.heavyWait.inUse, slots: t.heavyWait.slots }), title: tr('This server runs at most {slots} heavy commands at once (type checks, linters, tests, builds). Waiting: {label}', { slots: t.heavyWait.slots, label: t.heavyWait.label }) };
  return t.now ? { ...t.now, text: nowText(t.now) } : null;
}

/** The Now line as the server sends it: English `text`, and for a step its label `key` with `vars` (+ `sub`). */
export type NowInfo = { text: string; key?: string; vars?: Record<string, string>; sub?: LabelPart; step?: number; of?: number };
/** The Now line's words in the person's language: a step's key with its vars, else the server's text (a plan step is
 *  the agent's own words). */
export const nowText = (n: NowInfo): string => (n.key ? stepLabel({ labelKey: n.key, labelVars: n.vars, labelSub: n.sub }, tr) : serverText(n.text));

export type Task = {
  /** "whatsapp": the person's WhatsApp chat (the Personal Assistant): its own chat, never in the task lists. */
  channel?: 'whatsapp' | 'inbox';
  /** An Inbox conversation's session the person wrote to: listed like any task (server/store.ts isHiddenTask). */
  listed?: boolean;
  /** Automatic model and effort routing (server/modelroute.ts): on while set. */
  route?: { pick: 'pending' | 'opus' | 'sonnet'; effort?: 'low' | 'medium' | 'high'; reason?: string; up?: boolean; /** this task's own Automatic mode (none: the person's setting) */ mode?: RouteMode } | null;
  id: string;
  title: string;
  prompt: string;
  brief?: string;
  /** Pages the agent opened in the local browser (server store.ts `localBrowserPages`), newest first.
   *  `rev` grows when the agent opens the same page again or its file changes (server/previewwatch.ts): an open local browser
   *  of it loads again. */
  localBrowserPages?: { url: string; label: string; at: number; rev?: number }[];
  cwd: string;
  model: string;
  /** Provider id; missing = Claude. */
  provider?: string;
  /** An incognito task: its agent runs in an empty box and knows nothing of the person or the server. */
  incognito?: boolean;
  /** The task "Fix it" on the disk/memory/CPU notice started: the notice opens it while it is not archived. */
  systemFix?: boolean;
  /** Where the agent runs (place id); missing = this Mac. */
  place?: string;
  /** The task's own context window (tokens); missing = the default 400k (server/env.ts). */
  contextWindow?: number;
  /** The task's picks of its model's options (reasoning, speed, …; web/modeloptions.ts); missing = the model's defaults. */
  traits?: Traits;
  /** A priority task (web/priority.ts): pinned at the top, its cards pop up over other tasks (Peek.tsx). */
  priority?: Priority | null;
  /** Smart order (server/rank.ts): 1 = most important in Needs you. */
  rank?: number | null;
  /** Pinned per person (web/pins.ts): person id ('' in single-user mode) → when they pinned it. */
  pins?: Record<string, number> | null;
  /** The older one-for-all pin, read as the owner's (pinnedAt). Remove after 2027-03-31. */
  pinned?: number | null;
  /** Unread per person (web/unread.ts). */
  seen?: Record<string, number> | null;
  /** What the session's last request sent to the model (tokens): the panel shows it next to the window. */
  contextUsed?: number;
  /** When contextUsed was measured. */
  contextUsedAt?: number;
  reportedContext?: { provider: string; used: number; capacity: number };
  status: Status;
  busy: boolean;
  pending: Pending;
  /** A card waits for the person (a question, a split or merge proposal, a Mac command), also while the agent works. */
  asking?: boolean;
  /** The label of the open approval card (a passkey OK): the lists show "Passkey". */
  approval?: string | null;
  /** Open to-dos of the newest done card (`i`: index on the card); they stay after Archive (Your to-dos). */
  /** The GitHub PRs its chat links, "owner/repo#123" (web/prs.ts). */
  prs?: string[];
  openTodos?: { i: number; text: string; due?: string; remind?: number[]; group?: string; agentTask?: string }[];
  doneTodos?: { i: number; text: string; at: number }[];
  /** While the agent works: what it does right now (server/now.ts; `nowText` gives it in the person's language). */
  now?: NowInfo | null;
  /** The agent's step list in work order (server/store.ts syncPlan; null: none). Older servers send none. */
  plan?: PlanItem[] | null;
  /** The turn waits for room on the server or the person's computer (server/placement.ts). */
  placeWait?: { since: number; reason: string } | null;
  /** A command of the agent waits for one of the server's heavy-job slots (server/heavy.ts). */
  heavyWait?: { since: number; label: string; inUse: number; slots: number } | null;
  sessionId: string | null;
  autoTurns: number;
  costUsd: number;
  createdAt: number;
  updatedAt: number;
  /** When the task came into its current list (server store.ts); old tasks: absent, then updatedAt. */
  viewAt?: number;
  /** When the task was archived (old archived tasks: absent, then updatedAt). */
  archivedAt?: number;
  queue: { text: string; mode: 'wait' | 'continue' }[];
  turnStartedAt?: number;
  chrome?: boolean;
  /** Connectors (MCP servers) of the last Claude session and the folder rule that chose them (rule null = default). */
  mcp?: { rule: string | null; limited: boolean; servers: { name: string; status: string }[] } | null;
  /** The slash commands of the task's session (slash.ts). */
  commands?: SessionCommand[];
  /** Set while the task waits for the usage limit (pending 'limit'). */
  limitResetsAt?: number | null;
  /** The wait is for a Claude login that expired: sign in again, not a usage limit. */
  limitLogin?: boolean | null;
  liveMessages?: boolean;
  /** The wait is for a model: none was ever connected (server/loginfail.ts). */
  limitNoModel?: boolean | null;
  /** The wait is for another provider's sign-in: signed out, not out of quota. */
  limitSignedOut?: boolean | null;
  /** The wait follows a failed turn (settleTurn): the name of the provider that could not finish it, for the banner. */
  limitFailed?: string | null;
  /** The task's provider was removed in Settings (#1369): its id, the only name left, for the banner. */
  limitRemoved?: string | null;
  /** Hidden until this time, then back in Needs you. */
  remindAt?: number | null;
  /** When the reminder is due the agent goes on with this reply (a "remind" step or option of a card). */
  remindThen?: { reply: string; askId?: string; by?: string } | null;
  /** Recurring runs Taskdesk starts in this session. */
  workflow?: { jobs: WorkflowJob[] } | null;
  /** A Bot (server/bots.ts, docs/bots.md): a task with a job instead of an end. */
  bot?: Bot | null;
  /** A Bot's work list (web/worklist.ts). */
  work?: WorkItem[];
  subagents?: Subagent[];
  /** Multiplayer: the person the task belongs to; absent in single-user mode. */
  owner?: string;
  /** Multiplayer: a task or Bot its owner offered to another person (server/handover.ts). */
  ownerOffer?: { to: string; from: string; at: number; taken?: boolean; bot?: boolean } | null;
  /** Multiplayer: people who follow a task a Bot started (its manager and team; server store.ts). */
  followers?: string[];
  /** Multiplayer: who started the task. */
  createdBy?: CreatedBy;
  /** The Claude account the session runs on (null = the default order). */
  account?: string | null;
  /** An account the person picked for this task (null = none). */
  accountPin?: string | null;
  /** The task that started this one. */
  parentTaskId?: string | null;
  /** A side chat (web/sidechats.ts): the main task it belongs to; it shows as a tab of that task, not in the lists. */
  sideOf?: string | null;
  /** The nightly care task: its idle row stays out of Needs you and Working (web/view.ts quietAway). */
  quiet?: boolean;
};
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
};
export type WorkflowJob = { id: string; cron: string; prompt: string; title?: string; about?: string; last?: JobLast; tally?: { checks: number; runs: number; quiet: number; since: number }; nextRunAt: number; tz?: string; lastRunAt?: number | null; gate?: string; fresh?: boolean; model?: string; connectors?: string[]; lastCheckAt?: number | null; skips?: number; failures?: number; paused?: number | null };
export type FileEntry = { name: string; dir: boolean; size: number };
export type FileList = { kind: 'dir'; path: string; entries: FileEntry[]; more: boolean };
export type FileText = { kind: 'file'; path: string; size: number; text: string | null; binary: boolean; tooBig: boolean; mtime: number };
export type AllFiles = { paths: string[]; more: boolean };
export type FileHit = { path: string; line: number; text: string };
export type Changes = { repo: boolean; files: { path: string; status: string }[]; diff: string; cut: boolean };

export type GitInfo = { branch: string | null; changed: number; ahead: number };
export type Link = { label: string; url: string };
export type SiteLoginRequest = { id: string; taskId: string; taskTitle: string; reason: string; sites: string[]; items: string[]; createdAt: number; kind?: 'card' | 'change' | 'secret'; amount?: string; onMac?: boolean; /** Why the computer could not show its Touch ID dialog (a 1Password rate limit, most often). */ macError?: string };
/** A live access the person approved (server/liveaccess.ts LiveAccess): one row with End now. */
export type LiveAccess = { kind: 'account' | 'login' | 'computer'; id: string; taskId: string; taskTitle: string; what: 'logins' | 'card' | 'key' | 'change' | 'read' | 'write' | 'computer'; name: string; scopes?: string[]; once?: boolean; amount?: string; until?: number; by?: 'phone' | 'mac' };
/** An open approval only the iPhone can give (a protected account, an SMS code). */
export type PhoneOnlyRequest = { id: string; kind: 'protected' | 'connector' | 'sms'; taskId: string; taskTitle: string; reason: string; what: string; createdAt: number };
export type SiteLoginsPage =
  | { available: false }
  | { available: true; minutes: number; key: { code: string } | null; mac: { code: string; host: string; at: number | null; publicKey?: string } | null; macToAdd: { host: string } | null; vaults: { slug: string; name: string; tier: 'free' | 'request'; items: number | null; sealedMac: boolean; manager?: 'onepassword' | 'bitwarden' | 'keepassxc' | 'taskdesk' }[]; requests: SiteLoginRequest[]; phoneOnly?: PhoneOnlyRequest[] };
/** Taskdesk's own password manager (server/routes/passwords.ts). */
export type PwLevel = 'free' | 'approval' | 'never';
export type PwVault = { slug: string; name: string; level: PwLevel; logins: number; cards: number; notes: number; passkeys?: number; secrets?: number; archived: number; onPhone: boolean; onComputer?: boolean; from: { vault: string; sync: boolean; at?: number; error?: string; count?: number } | null; createdAt: number };
export type PwSplitSuggestion = { id: string; title: string; host?: string; category: 'card' | 'banking' | 'shopping' };
export type PwItem = { id: string; archived: boolean; versions: number; kind: 'login' | 'card' | 'note' | 'passkey'; title: string; urls: string[]; hosts: string[]; folder: string | null; last4: string | null; exp: string | null; has: string[]; updatedAt: number; user?: string };
export type PwSecrets = { username?: string; password?: string; otp?: string; notes?: string; card?: { name?: string; number: string; expMonth?: string; expYear?: string; cvc?: string; zip?: string } };
/** The person's computer as a device of its own for the vaults (server/computerkey.ts): set up, linked with the phone,
 *  and how many of its vaults the phone has no copy of yet. */
/** The computer's device key: a Mac (Secure Enclave, Touch ID) or a Windows PC / Linux desktop (the desktop app's key:
 *  `store` where it is kept, `presence` how it asks; electron/devicekey.cjs). `trusted`: its approvals count now. */
/** One of the person's computers set up for their vaults (any number; server/routes/passwords.ts). `mac`: its computer
 *  channel id (null for a key the server cannot place). */
export type PwComputer = { publicKey: string; host: string; /** the name shown */ label?: string; mac: string | null; online: boolean; linked: boolean; toShare: number; bound?: boolean; onlyHere?: number; platform?: "mac" | "windows" | "linux"; store?: "dpapi" | "keyring" | "file" | null; presence?: "hello" | "dialog" | null; trusted?: boolean; canBind?: boolean; /** the request came from this computer */ here?: boolean; /** it still needs the one-time switch to the bound key (web/bindswitch.ts) */ switchKey?: boolean };
/** A connected computer that can be set up now. */
export type PwToSetUp = { mac: string; name: string; platform: "mac" | "windows" | "linux" };
export type PwPage = { available: false } | { available: true; vaults: PwVault[]; formats: { id: string; label: string; how: string }[]; phone: boolean; computers?: PwComputer[]; toSetUp?: PwToSetUp[]; anyComputer?: boolean; /** the server could tell which device asked (`here`) */ viewer?: boolean; connected: { slug: string; name: string; manager: string; tier: string; items: number | null }[] };
export type PwPreview = { format: string; label: string; logins: number; cards: number; notes: number; skipped: number; warnings: string[]; folders: string[] };
/** `where: 'mac'`: runs on the person's Mac over the Mac channel after their click (server mode). */
export type Command = { label: string; command: string; cwd?: string; secret?: boolean; where?: 'mac'; action?: { name: string; args?: Record<string, string> } };
/** A paired computer; `platform` from its hello (missing = a Mac). */
/** `hostName`: the name the computer's own hello gives (the network's `name` may carry a "-2"); matching only.
 *  `label`: its display name, the only name shown (`computerLabel` in device.ts; CLAUDE.md "Rules"). */
export type MacNode = { id: string; name: string; platform?: ComputerPlatform; hostName?: string; label?: string };
export type MacLogEntry = { at: number; taskId: string; taskTitle?: string; command: string; mac?: string; approvedBy: string; exitCode: number | null; ms: number; secret?: boolean; error?: string };
/** The Computer guard as the connected Mac says (its own setting, switched there with Touch ID): on, an iPhone paired, and
 *  whether this Mac can switch it (its Touch ID helper); null while the Mac is offline. */
/** `live: false`: the Mac is offline and this is what it said last. */
export type MacGuardState = { on: boolean; paired: boolean; live?: boolean; setOnMac: boolean; unpairQueued: boolean; /** minutes one Touch ID approval on the computer lasts (0: one step) */ window?: number; /** the computer can change it (newer Taskdesk there) */ setWindow?: boolean };
/** "Run on my Mac without asking" (commands, shell syntax, file writes, moves to the Mac). */
export type MacAuto = { on: boolean };
/** One of several paired Macs (server mode). */
/** `info`: the Mac's own CPU, memory and disk (sent every minute while it is connected), null while offline. */
export type PairedMacRow = MacNode & { pairedAt: number; primary: boolean; online: boolean; host: string | null; since: number | null; info?: { /** when its numbers last came (server macchannel.ts) */ statsAt?: number; memTotalMb?: number; memAvailableMb?: number; cpus?: number; cpuPct?: number; diskFree?: number; diskTotal?: number; caps?: string[]; /** Its own install's update channel (a Mac's service, the desktop app on Windows and Linux). */ channel?: UpdateChannel; /** An update of its own install that runs or just ended (server/computerupdate.ts). */ update?: UpdateFeed | null; /** A newer version of its channel is out; missing when it cannot say. */ available?: boolean } | null };
export type MacPage =
  | { side: 'server'; paired: (MacNode & { pairedAt: number }) | null; online: boolean; host: string | null; label?: string | null; since: number | null; pending: (MacNode & { at: number }) | null; guard?: MacGuardState | null; auto: MacAuto; log: MacLogEntry[]; macs?: PairedMacRow[]; pendingList?: (MacNode & { at: number })[]; refused?: (MacNode & { at: number })[]; primaryId?: string | null; actions: { name: string; about: string; args: string[]; writes: boolean }[] }
  | { side: 'mac'; agent: { state: string; server: string | null; error: string | null; since: number | null; runs: number } };
export type UsageWindow = { pct: number; resetsAt: number | null };
export type Account = {
  n: number;
  email: string;
  org: string;
  plan: string;
  active: boolean;
  expired: boolean;
  /** `noFiveHour`: only a weekly limit (e.g. Claude Ultra): no 5-hour bar. */
  usage: {
    fiveHour: UsageWindow | null;
    sevenDay: UsageWindow | null;
    at: number;
    noFiveHour?: boolean;
    /** Weekly limits of one model (e.g. Fable); `capPct`: its share of the weekly limit. */
    scoped?: (UsageWindow & { label: string; capPct?: number })[];
    /** Extra usage: money in minor units (cents); null = not known. */
    extra?: { enabled: boolean; reason: string | null; usedMinor: number | null; limitMinor: number | null; currency: string | null; canBuy: boolean | null; canToggle: boolean | null };
  } | null;
  source: 'live' | 'cached' | 'none';
  /** Server mode: the account hit its usage limit; new tasks skip it until then (ms). */
  limitedUntil?: number | null;
  /** Single computer: added with setup-token in the app (also the phone); only Taskdesk's tasks use it, and it can be removed here. */
  token?: boolean;
};
/** `options`: what the model lets the person set besides itself (reasoning, speed, …; web/modeloptions.ts). */
export type Model = { provider: string; id: string; label: string; isDefault?: boolean; options?: OptionDescriptor[] };
/** What an agent engine can do: the same shape as server/engines.ts `EngineCaps`. */
export type EngineCaps = { label: string; rewind: boolean; forkSession: boolean; compact: boolean; liveMessages: boolean; incognito: boolean; elsewhere: boolean; ssh: boolean; sharedServer: boolean; contextSize: boolean };
export type ProviderKind = 'claude' | 'openrouter' | 'codex' | 'antigravity' | 'acp' | 'ollama' | 'lmstudio' | 'anthropic';
/** One hit of a channel's own search of the whole mailbox (server/routes/inbox.ts `search`); `known`: the Inbox has it. */
export type InboxRemoteHit = { source: string; ext: string; subject: string; from: string; at: number; snippet: string; url: string; count?: number; unread?: boolean; starred?: boolean; inbox?: boolean; known?: string };
export type InboxSearchResult = { q: string; local: string[]; remote: InboxRemoteHit[]; errors: { source: string; error: string }[] };

/** The Inbox manager on/off (server/routes/inbox.ts) and the model it really runs on. */
export type InboxAuto = AutoDraft & { resolved?: { provider: string; model: string } | null };

export type ProviderAccountGrant = { id: string; source: string; owner: string; sharedWith: string[]; email?: string };

export type ProviderStatus = {
  /** When the displayed usage was read, including a cached fallback. */
  checkedAt?: number;
  accountGrants?: ProviderAccountGrant[];
  accountOrder?: string[];
  /** One provider per agent (server/routes/accounts.ts foldAccounts): an agent with more than one sign-in (Codex,
   *  Antigravity) carries every account's own status, itself first, in the person's order, and their ids. A task's
   *  `provider` may name one of them (provideraccount.ts providerOf). */
  accounts?: ProviderStatus[];
  accountIds?: string[];
  sharedFrom?: string;
  email?: string;
  emailReported?: boolean;
  /** The subscription in words ("ChatGPT Plus"), where the sign-in reports it. */
  plan?: string;
  /** An ACP agent signed in with a plan instead of an API key (Grok Build): it shows as an account row. */
  subscription?: boolean;
  /** A Codex or Antigravity account's usage cap (whole percents), like a Claude account's. */
  cap?: UsageCap;
  id: string;
  kind: ProviderKind;
  name: string;
  baseUrl?: string;
  key?: string;
  /** A custom endpoint that takes no key ("No key" in Add and Edit). */
  keyless?: boolean;
  models: string[];
  /** Runs on Taskdesk's own agent loop instead of Claude Code (set per provider; server/providers.ts ownLoop). */
  loop?: boolean;
  engine: 'claude' | 'codex' | 'antigravity' | 'acp' | 'loop';
  /** Kind `acp`: the agent (the ACP registry's id: kiro, opencode, cursor, gemini, …; server/acpagents.ts). */
  agent?: string;
  /** What its engine can do (server/engines.ts). Missing on an older server. */
  caps?: EngineCaps;
  /** Places where its agent cannot run now (place id → why, in words): the person's computer when it is not installed
   *  or signed in there (server/agentready.ts). */
  places?: Record<string, string>;
  /** Signs in with an account of its own ("ChatGPT", "Google") instead of a key. */
  signIn?: string;
  /** The address can be set (local servers, custom endpoints). */
  editableUrl?: boolean;
  ready: boolean;
  status: string;
  keyCommand?: string;
  loginCommand?: string;
  /** Every way it signs in, best first (server/loginmethods.ts). Missing on an older server: `loginCommand` alone. */
  loginMethods?: LoginMethod[];
  /** Its own docs (the add-provider wizard's "Open docs"). */
  docs?: string;
  /** The plan's limits where the provider reports them (Antigravity, Codex, OpenRouter resetting cap): `pct` used, `resetsAt` ms or null. */
  usage?: { group: string; window: '5h' | 'day' | 'week' | 'month'; pct: number; resetsAt: number | null }[];
  /** The provider hit its usage or rate limit; tasks skip it until then (ms). */
  limitedUntil?: number | null;
};
/** Fast metadata of a configured provider (GET /api/providers?fast=1), before its live status is checked. */
export type ProviderStub = { id: string; kind: ProviderKind; name: string; agent?: string; /** The agent's accounts when it has more than one (`?fast=1`). */ accountIds?: string[] };
/** One way a provider signs in (server/loginmethods.ts): a link from a sign-in command (browser), a one-time code
 *  (device), a command the person runs in the app terminal (terminal), or an API key typed into a field (key). */
export type LoginMethod = { id: string; label: string; kind: 'terminal' | 'key' | 'browser' | 'device'; command?: string; keyName?: string; hint?: string; link?: string; /** The link came from the agent itself (ACP authMethods). */ linkFromAgent?: boolean };
/** One entry of the add-provider wizard's list (server/providers.ts providerCatalog). */
export type CatalogEntry = { kind: ProviderKind; agent?: string; label: string; hint: string; vendor?: string; docs?: string; installed?: boolean; install?: string; multi: boolean; account?: boolean };
/** `existing`: the providers already added, without their live status. */
export type ProviderCatalog = { entries: CatalogEntry[]; existing: ProviderStub[]; admin: boolean; canEdit: boolean; server: boolean; shared: boolean };
/** The provider signs in with an account of its own (Codex: ChatGPT, Antigravity: Google). */
export const signsIn = (p: Pick<ProviderStatus, 'signIn'>) => !!p.signIn;
/** The logo of a provider (Logo.tsx): its kind, or for an ACP agent the agent itself, so each looks different. */
export const logoKey = (p: Pick<ProviderStatus, 'kind' | 'agent'>) => (p.kind === 'acp' && p.agent ? p.agent : p.kind);
/** The person may change the provider's address. */
export const urlEditable = (p: Pick<ProviderStatus, 'editableUrl'>) => !!p.editableUrl;
export type Use = { provider: string; model: string } | null;
/** `kind: 'remind'`: a reminder the agent suggests (`at`, see remindAtOf in when.ts); `reply` goes to the agent when it is due. */
/** `GET`/`POST /api/github/app` (server/github.ts `GithubApp`). */
export type GithubAppState = { slug: string; clientId: string; own: boolean; installUrl: string; signedIn: boolean; changed?: boolean; signedOut?: boolean };
export type BugReportRow = { id: string; at: number; kind: 'bug' | 'idea'; source: string; status: string; text: string; summary: string | null; task: string | null; githubTask?: string | null };
/** `more`: a rare choice of a "Taskdesk suggests" card, shown in its ⋯ menu (the key still works). */
/** A question on a card and the agent's answer (server/cardqa.ts): under the option it is about (`option`), or the whole card. */
export type CardQuestion = { id: string; q: string; option?: number; by?: string; at: number; a?: string; aAt?: number; media?: string[]; fromChat?: boolean };
/** A card of a decision stack (server/stack.ts StackCard; web/stack.ts reads it). */
export type StackCard = {
  id: string;
  question: string;
  context?: string;
  links: Link[];
  options: Option[];
  explain?: string;
  risks?: string[];
  /** Screenshots or videos (a UI change: before and after) with a caption each ("" for none). */
  media?: string[];
  captions?: string[];
  /** Questions on the card; an open one moves it to the end of the queue (web/stack.ts). */
  qa?: CardQuestion[];
  after?: string[];
  items?: { label: string; url?: string }[];
  rev: number;
  state: 'open' | 'back' | 'decided' | 'running' | 'done' | 'failed' | 'withdrawn';
  decision?: { option: number; label: string; reply: string; note?: string; skip?: number[]; by?: string; at: number; sent?: boolean };
  note?: string;
  link?: Link;
  changed?: { at: number; why?: string };
};
export type StackData = { title: string; cards: StackCard[]; closed?: string };
export type Option = { label: string; reply?: string; description?: string; kind?: 'remind'; at?: string; atMs?: number; more?: boolean };
export type NextStep = { label: string; description?: string; kind: 'here' | 'new' | 'remind'; reply?: string; prompt?: string; at?: string; atMs?: number };
/** Which card button set a reminder: a "remind" next step of the done card, or a "remind" option of a question card. */
export type RemindFrom = { step: number } | { askId: string; option: number };
export type Todo = { text: string; done?: boolean; doneAt?: number; due?: string; remind?: number[]; group?: string; agentTask?: string };
/** The person's own to-dos and groups (server/todos.ts). `due`: "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM", local time;
 *  `remind`: minutes before the due time (the due time itself always reminds). */
export type TodoGroup = { id: string; name: string; color: string };
export type OwnTodo = { id: string; text: string; notes?: string; group?: string; due?: string; /** 0 none, 1 urgent … 4 low (the issue's) */ priority?: number; remind?: number[]; done?: boolean; doneAt?: number; taskId?: string; agentTask?: string; /** from a done card: its task, the card and its place on it */ card?: IssueCard; at: number; updatedAt: number };
/** A to-do of a done card (server/issues.ts `syncCardTodos`). */
export type IssueCard = { task: string; event: string; i: number };
/** Issues (server/issues.ts, docs/todos.md): the to-dos grown into an issue tracker, shared with the team. */
export type IssueStatus = 'backlog' | 'todo' | 'progress' | 'review' | 'done' | 'canceled';
export type Issue = { id: string; key: string; aliases?: string[]; text: string; notes?: string; status: IssueStatus; priority: number; labels: string[]; group?: string; assignee: string | null; creator: string; due?: string; remind?: number[]; done?: boolean; doneAt?: number; taskId?: string; agentTask?: string; auto?: boolean; card?: IssueCard; order: number; ext?: { linear?: string; github?: string; csv?: string; url?: string; state?: IssueStatus }; activity?: { at: number; by: string; text: string }[]; at: number; updatedAt: number };
export type IssueGroup = { id: string; name: string; color: string; key: string; owner: string; shared: boolean };
export type IssueLabel = { name: string; color: string };
/** What an import did (server/issueimport.ts): new to-dos, ones that took the status they have there now, the rest. */
export type IssueImportResult = { added: number; updated: number; skipped: number; groups: string[] };
/** What a CSV file would bring (the import dialog shows it first). */
export type CsvPreview = { columns: Record<string, string>; rows: number; open: number; groups: string[]; sample: { key: string; text: string; status: IssueStatus; priority: number; labels: string[]; due?: string; assigned: boolean }[] };
export type IssueList = { issues: Issue[]; groups: IssueGroup[]; labels: IssueLabel[]; people: { id: string; name: string }[]; me: string };
export type IssueFields = { title?: string; notes?: string; status?: IssueStatus; priority?: number; labels?: string[]; group?: string | null; assignee?: string | null; due?: string | null; remind?: number[]; order?: number; taskId?: string | null; tidy?: boolean };
export type TodoFields = { text?: string; notes?: string; group?: string | null; due?: string | null; remind?: number[]; done?: boolean; taskId?: string | null };
/** 'coordinator': the removed Coordinator session wrote it (old chats only). */
export type UserBy = 'person' | 'orchestrator' | 'system' | 'coordinator';
/** Where a user message sits in the Claude Code session (server/store.ts): set once it went in; `queued` while the agent has not read it. */
export type SessionRef = { uuid?: string; parentUuid?: string | null; sessionId?: string; queued?: boolean; /** Send now was pressed: the agent's step is stopping, it reads this at once */ sendingNow?: boolean; /** web only: shown at once, the service does not have it yet */ local?: true; /** web only, with `local`: `sent` the service answered OK (its copy is on the way), `failed` it did not get through (Retry) (unsent.ts) */ sendState?: 'sent' | 'failed' };
export type Act = 'split' | 'kept' | 'merge' | 'closed' | 'account' | 'provider' | 'place' | 'schedule' | 'unschedule' | 'remind' | 'unremind' | 'reminded' | 'archive' | 'unarchive' | 'reply' | 'stop' | 'resume' | 'rename' | 'access' | 'report' | 'priority' | 'page' | 'widget' | 'import' | 'clipboard' | 'overlap';
/** One field of a card's form (ask_user `fields`). */
export type CardField = { label: string; placeholder?: string; value?: string; kind?: 'long' | 'code' };

export type ChatEvent = { id: string; at: number; hidden?: 'rewound' | 'cancelled' | 'replaced'; /** emoji reactions (reactions.ts) */ reactions?: Reaction[]; /** the event as a typed item (shared/items/chatitem.ts), sent next to the older fields; older servers send none */ item?: ChatItem } & (
  | ({ kind: 'user'; text: string; codexPosition?: { threadId: string; parentId?: string; turnId?: string }; by: UserBy; mode: 'wait' | 'continue'; person?: string; explain?: boolean; /** a question on a card (server/cardqa.ts): the card shows it with its answer, the chat leaves the bubble out */ cardQ?: { card: string; stackCard?: string; q: string }; /** the turn it started only answered a question (server runner.ts): the done card stays open */ asks?: boolean; /** Taskdesk's note of a person's act that hands this task new work (a merge): moves on like the person's own message (dock.ts movesOn) */ handover?: boolean; /** a voice message (server/voice.ts): text is the typed part plus the transcript once ready */ voice?: VoiceMeta } & SessionRef & Partial<NoteItem>)
  | { kind: 'assistant'; text: string }
  /** act, label, labelKey, labelVars, labelSub, icon, source: the one item model the server sets (web/toolitem.ts). */
  | ({ kind: 'tool'; name: string; summary: string; input: string; result?: string; isError?: boolean; file?: string; added?: number; removed?: number; /** a subagent's step: its progress (web/stepsub.ts) */ sub?: StepSub } & Partial<ToolItem>)
  /** A decision stack (server/stack.ts, web/stack.ts): many prepared decisions, one after the other. */
  | ({ kind: 'stack' } & StackData)
  | { kind: 'ask'; question: string; context?: string; options: Option[]; /** the person may tick several options (else one choice) */ multi?: boolean; /** more questions on the same card, one page each (multiask.ts) */ more?: { question: string; options: Option[]; multi?: boolean }[]; /** a small next-step box: one action and Not now (ask_user `offer`) */ offer?: boolean; /** the card asks for a written answer: a text field first, options below */ input?: { placeholder?: string }; /** a small form in the card: values only the person has (ask_user `fields`) */ fields?: CardField[]; links: Link[]; commands: Command[]; media?: string[]; /** questions on the options and their answers (server/cardqa.ts) */ qa?: CardQuestion[]; answered?: boolean; /** the orchestrator answered it, not the person: shows "Answered by Taskdesk" */ byOrchestrator?: boolean; /** server mode: a sign-in page for the server browser */ browser?: string; /** a passkey OK on a page of another site (server/approval.ts): opens in-app, closes by itself */ approval?: { url: string; label?: string; check?: string; done?: number; /** when the site's request ends (ms) */ expires?: number; /** when Taskdesk saw it end: the page has nothing to approve any more */ expired?: number }; /** a merge or split card: only its buttons answer it */ proposal?: { kind: 'merge' | 'split' | 'move' | 'mac' | 'budget' | 'bug' | 'takeover' | 'risky-login' | 'hard-site' | 'site-blocked'; report?: string; /** split: the new task's title and brief */ title?: string; brief?: string; /** takeover: the person the Bot is offered to, and its owner (web/takeover.ts) */ to?: string; from?: string }; /** a tickbox under the options (a blocked-site card's Report to Taskdesk, server/siteblock.ts) */ tick?: { label: string; on: boolean; hint?: string }; /** the agent closed it (close_question, a done report): why */ closed?: string; /** Mac commands approved but not done yet (by index) */ mac?: Record<number, { state: 'queued' | 'running'; by: string }> }
  | { kind: 'done'; summary: string; links: Link[]; media?: string[]; qa?: CardQuestion[]; nextSteps?: NextStep[]; todos?: Todo[]; chosen?: number; reminded?: number[]; chosenMany?: number[]; newTaskIds?: string[]; newTaskId?: string }
  | ({ kind: 'orchestrator'; action: 'continue' | 'answer' | 'escalate'; text: string; reason?: string } & Partial<StepNote>)
  | ({ kind: 'command'; label: string; command: string; exitCode: number | null; secret?: boolean; output?: string; askId?: string; index?: number; where?: 'mac'; approvedBy?: string } & Partial<StepNote>)
  | ({ kind: 'status'; text: string } & Partial<NoteItem>)
  /** The session compacted: what the agent keeps of the conversation from now on (server/runner.ts). */
  | ({ kind: 'compact'; summary?: string; before: number; after?: number; trigger: 'manual' | 'auto' } & Partial<StepNote>)
  /** Something done to the task without a chat message (server/activity.ts): a quiet one-line row. */
  | ({ kind: 'activity'; act: Act; text: string; ref?: { id: string; title: string }; who?: string; url?: string; label?: string; where?: 'local-browser' | 'preview' | 'browser'; title?: string; html?: string; folded?: boolean; /** widget: the shape a whole page shows in (web/widget.ts) */ aspect?: '16:9' | '4:3' | '2:1' | '1:1' } & Partial<ActivityItem>)
  | ({ kind: 'error'; text: string } & Partial<NoteItem>)
  /** The printed result of a slash command Taskdesk answers itself (/context, /status, /usage, /todos, /agents; server/slashout.ts). */
  | { kind: 'slash'; name: string; text: string }
  /** A server-folded finished turn placeholder (GET /api/tasks/:id/events?folded=1): expands on demand via `?fold=<foldId>`. */
  | { kind: 'fold'; foldId: string; ms: number | null; stopped: boolean; count: number; from: string; to: string; files?: string[] }
  /** A message between two tasks' agents. Not rendered yet: the chat skips kinds it does not know. */
);

/**
 * No connection to the service (App.tsx: the WebSocket is down): view only. Every call that changes something is
 * refused here before it leaves, and the instant UI makes no local change (optimistic.ts), so nothing waits locally
 * that would have to be synced later. Reads still go out. Same rule on the iPhone (Store.offline, API.viewOnly).
 */
let viewOnly = false;
export const VIEW_ONLY = "Offline: view only. Nothing is sent until Taskdesk is reachable again.";
const viewOnlyListeners = new Set<(v: boolean) => void>();
export function setViewOnly(v: boolean) {
  if (viewOnly === v) return;
  viewOnly = v;
  for (const fn of viewOnlyListeners) fn(v);
}
/** Follow the live view-only state (e.g. a hint that must end when the connection is back). Returns the unsubscribe. */
export function onViewOnly(fn: (v: boolean) => void): () => void {
  viewOnlyListeners.add(fn);
  return () => viewOnlyListeners.delete(fn);
}
export function isViewOnly() {
  return viewOnly;
}

const inFlightGets = new Map<string, Promise<unknown>>();

/**
 * A send's Idempotency-Key (server/idempotency.ts, the same the phone apps send): made once per message, and the
 * same again on Retry, so a send whose answer got lost (a proxy's 502, a dropped connection) never runs twice (#2979).
 */
export const sendKey = () => `web-${Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
/** A new task's key: from its id, the same on every try (the phone apps' `new-task:<id>`, #2973). */
export const newTaskKey = (id: string) => `new-task:${id}`;

async function call<T>(method: string, url: string, body?: unknown, timeoutMs?: number, key?: string): Promise<T> {
  if (method !== 'GET' && viewOnly) throw new Error(VIEW_ONLY);
  // Coalesce identical concurrent GET requests (e.g. startup calls to /api/settings, /api/setup, /api/account)
  // so they share one HTTP round-trip instead of saturating the browser's connection pool.
  if (method === 'GET' && !body && !timeoutMs) {
    const existing = inFlightGets.get(url);
    if (existing) return existing as Promise<T>;
  }
  const run = (async () => {
    const res = await fetch(url, {
      method,
      headers: { 'x-taskdesk': '1', ...(body ? { 'content-type': 'application/json' } : {}), ...(key ? { 'idempotency-key': key } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
    return data as T;
  })();
  if (method === 'GET' && !body && !timeoutMs) {
    inFlightGets.set(url, run);
    const forget = () => {
      if (inFlightGets.get(url) === run) inFlightGets.delete(url);
    };
    // Both ways: a failed GET is its callers' to handle, never an unhandled rejection of this cleanup (web/errors.ts
    // would report every 404 or offline read as a bug, and fill its few reports per page load with them).
    run.then(forget, forget);
  } else if (method !== 'GET') {
    // A write makes the reads started before it stale: a GET after it (a reload once it is saved) asks again.
    inFlightGets.clear();
    run.then(
      () => inFlightGets.clear(),
      () => inFlightGets.clear(),
    );
  }
  return run;
}

/** A GET that answers with a list: anything else throws (lists.ts). */
/** How long a chat's load may take before it counts as failed (#1322). */
export const EVENTS_TIMEOUT_MS = 20_000;

/** A chat or a page of it as the events route answers it; `version` only from a service that has versions. */
/** `from`: the oldest event of the page's own run (the `before` of the next older page; cards it brought along are older). */
export type EventsPage = { events: ChatEvent[]; older: number; version?: string; from?: string };
/** An answer to `eventsSince`. */
export type EventsDelta = { events: ChatEvent[]; removed: string[]; version?: string } | { reset: true; version?: string } | { whole: ChatEvent[] };
function pageOf(v: unknown): EventsPage {
  // A service from before pages sends the whole chat as a list.
  if (Array.isArray(v)) return { events: asList<ChatEvent>(v, 'chat events'), older: 0 };
  const o = (v ?? {}) as { events?: unknown; older?: unknown; version?: unknown; from?: unknown };
  return {
    events: asList<ChatEvent>(o.events, 'chat events'),
    older: typeof o.older === 'number' ? o.older : 0,
    ...(typeof o.version === 'string' ? { version: o.version } : {}),
    ...(typeof o.from === 'string' ? { from: o.from } : {}),
  };
}

function list<T>(url: string, what: string): Promise<T[]> {
  return call<unknown>('GET', url).then((v) => asList<T>(v, what));
}

export type PlaceStatus = { ok: boolean; error?: string; claude?: string; account?: string | null; memTotalMb?: number; memAvailableMb?: number; cpus?: number; load?: number; cpuPct?: number; diskFree?: number; diskTotal?: number; git?: boolean; checkedAt: number };
export type Place = { id: string; name: string; ssh?: string; home?: string; /** the person's own Mac, through Taskdesk there */ mac?: boolean; default: boolean; tasks: number; status: PlaceStatus };

export type Upload = { path: string; name: string; size: number };
export type VoiceMeta = { id: string; seconds: number; state: 'pending' | 'done' | 'empty' | 'failed'; text?: string; error?: string; /** dictated text sent before it was ready: a plain message, no audio */ asText?: boolean };

/** A voice message's recording: saved and transcribed by the service in the background (server/voice.ts). */
/** The box's text for the URL, at most about 4 KB encoded per side (a request line over Node's 16 KB header limit fails;
 *  1500 Cyrillic or CJK characters encode to about 9 KB). `end` keeps the end (the text right before the cursor). */
export function fitQuery(text: string, keep: 'start' | 'end', max = 4000): string {
  let t = text;
  while (t && encodeURIComponent(t).length > max) {
    const n = Math.floor(t.length * 0.8);
    t = keep === 'end' ? t.slice(t.length - n) : t.slice(0, n);
    // A cut through an emoji leaves half of it, and encodeURIComponent throws on a half ("URI malformed").
    t = keep === 'end' ? t.replace(/^[\uDC00-\uDFFF]/, '') : t.replace(/[\uD800-\uDBFF]$/, '');
  }
  return t;
}

/** The longest a send waits for the box-aware clean-up of dictated text (api.cleanupDictated). */
export const CLEANUP_TIMEOUT_MS = 10_000;

async function voice(wav: Blob, draft?: { before: string; after: string }): Promise<{ id: string; seconds: number }> {
  if (viewOnly) throw new Error(VIEW_ONLY);
  // Dictation into a box: the box's text around the cursor goes along for the clean-up.
  const q = new URLSearchParams({ lang: 'auto' });
  if (draft?.before.trim()) q.set('before', fitQuery(draft.before, 'end'));
  if (draft?.after.trim()) q.set('after', fitQuery(draft.after, 'start'));
  const res = await fetch(`/api/voice?${q}`, { method: 'POST', headers: { 'x-taskdesk': '1', 'content-type': 'audio/wav' }, body: wav });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
  return data as { id: string; seconds: number };
}

/** Settings › Voice (server/routes/speech.ts). */
export type SpeechWord = { term: string; aliases: string[]; learned?: boolean };
export type SpeechSnippet = { cue: string; text: string };
export type SpeechPrefs = {
  engine: 'auto' | 'local' | 'apple' | 'cloud' | 'off';
  model: string | null;
  cloud: { provider: SpeechCloudId; model?: string; url?: string } | null;
  language: string;
  languages: string[];
  translate: boolean;
  filterSilence: boolean;
  removeFillers: boolean;
  words: SpeechWord[];
  snippets: SpeechSnippet[];
  cleanup: { on: boolean; model: { provider: string; model: string } | null; prompt: string };
};
export type SpeechCloudId = 'openai' | 'openrouter' | 'gemini' | 'xai' | 'elevenlabs' | 'custom';
export type SpeechModelRow = {
  id: string; name: string; description: string; size: number; license: string; languages: string[];
  benchmark?: { accuracy: Record<string, { grade: string; errorPercent: number }>; secondsPer30s: { cpu?: number | null; accelerated: number | null } };
  supportsStreaming: boolean; supportsLanguageDetection: boolean; supportsTranslation: boolean;
  state: 'downloadable' | 'downloading' | 'verifying' | 'installed'; downloaded?: number; error?: string; active: boolean; role?: 'recommended' | 'faster' | 'accurate';
};
export type SpeechStatus = {
  supported: boolean; reason?: string; tier?: 'cpu' | 'accelerated';
  devices: { name: string; type: string }[];
  machine: { acceleration: 'auto' | 'cpu' | 'gpu'; unload: number; editable: boolean; loaded: boolean; used: number; dir?: string };
  canDownload: boolean;
  prefs: SpeechPrefs;
  /** The app's language: the one dictation expects while no languages are picked. */
  appLanguage?: string;
  route: { engine: string; label: string; /** local speech is here but too slow for this machine (server speech/bench.ts) */ slow?: boolean };
  status: { engine: string; installed: boolean; cleanup: boolean };
  models: SpeechModelRow[];
  apple: { available: boolean; locales: string[] };
  cloud: { id: SpeechCloudId; label: string; key: string; hasKey: boolean; defaultModel: string }[];
  keysHere: boolean;
  /** Each model's display name in `labels` ("Haiku 5.5", "Kimi K3.1 Pro"); older servers send none. */
  cleanupChoices: { provider: string; name: string; kind: string; models: string[]; labels?: Record<string, string> }[];
  cleanupDefault?: { provider: string; model: string } | null;
  defaultPrompt: string;
};

/** A test recording through the person's speech engine (Settings › Voice). */
export type SpeechTestResult = { raw: string; text: string; ms: number; cleanupMs: number; engine: string; language?: string };
async function speechTest(wav: Blob): Promise<SpeechTestResult> {
  if (viewOnly) throw new Error(VIEW_ONLY);
  const res = await fetch('/api/speech/test', { method: 'POST', headers: { 'x-taskdesk': '1', 'content-type': 'audio/wav' }, body: wav });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
  return data as SpeechTestResult;
}

/** A sound everyone on this Taskdesk can pick for "Sound when a chat needs you" (server/sounds.ts). */
export type SharedSound = { id: string; name: string; by?: string; at: number; mine: boolean; /** the one who added it, or an admin */ removable?: boolean };

async function addSound(file: File): Promise<SharedSound> {
  if (viewOnly) throw new Error(VIEW_ONLY);
  const res = await fetch(`/api/sounds?name=${encodeURIComponent(file.name || 'sound')}`, { method: 'POST', headers: { 'x-taskdesk': '1', 'content-type': 'application/octet-stream' }, body: file });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
  return { ...(data as SharedSound), mine: true, removable: true };
}

/** A shared sound's audio, to decode and play. */
async function soundBytes(id: string): Promise<ArrayBuffer> {
  const res = await fetch(`/api/sounds/${encodeURIComponent(id)}`, { headers: { 'x-taskdesk': '1' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.arrayBuffer();
}

async function upload(file: File): Promise<Upload> {
  if (viewOnly) throw new Error(VIEW_ONLY);
  const res = await fetch(`/api/upload?name=${encodeURIComponent(file.name || 'pasted.png')}`, { method: 'POST', headers: { 'x-taskdesk': '1' }, body: file });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
  return data as Upload;
}

export type SetupAction = 'done' | 'undone' | 'skip' | 'decline' | 'unskip' | 'start';
export type SetupItemView = {
  id: string;
  title: string;
  about: string;
  optional: boolean;
  /** Optional, but most people want it ("Recommended"). */
  recommended?: boolean;
  /** `terminal`: the manual path is a sign-in in a terminal of the app (github: `POST /api/github/login`). */
  manual: { open?: string; label: string; steps: string[]; terminal?: 'github' };
  /** What the person still does when the agent does it. */
  you: string;
  state: 'done' | 'running' | 'todo' | 'skipped' | 'declined' | 'na';
  by?: 'agent' | 'person' | 'detected';
  detail?: string;
  at?: number;
};
/** A Bot's settings (server/bots.ts). `level`: 0 watch and tell, 1 propose, 2 merge on green, 3 deploy. */
/** `budget`: USD a month of real company spend (domains, mailboxes, tools), not AI use; `spends`: what it paid. */
export type Bot = { goal?: import('../server/botgoal.ts').Goal; moreGoals?: import('../server/botgoal.ts').Goal[]; name: string; face: string; job: string; budget: number; level: 0 | 1 | 2 | 3; dir: string; /** The company it works for; All Bots and the sidebar group by it. */ company?: string; /** Its team in the org, "Engineering / Platform" for a subteam; All Bots shows a company as a tree of teams. */ unit?: string; since: number; metric?: { text: string; at: number } | null; spends?: { at: number; usd: number; what: string }[]; /** Multiplayer: the other people on its team, who it asks (default the owner), and whether it asks everyone on the team. */ team?: string[]; manager?: string | null; notify?: 'manager' | 'team' };
/** One row of GET /api/bots. */
export type BotStats = { pending?: Pending; id: string; title: string; bot: Bot; spent: number; budget: number; budgetState: 'ok' | 'near' | 'over'; /** AI use this week, information only */ aiCost: number; shipped: number; tally?: { checks: number; runs: number; quiet: number }; lastWake: number | null; nextWake: number | null; needsYou: boolean; stuck: { why: string; since: number } | null; working: boolean; status: Status; /** Taskdesk's fixed Bots: the personal assistant (`whatsapp`, the messenger chat) and the Inbox manager (`inbox`). */ channel?: 'whatsapp' | 'inbox'; wa?: AssistantInfo; ib?: ManagerInfo };
/** `via`: the messengers the chat is linked on ("WhatsApp", "Telegram"); `state` and `number` are WhatsApp's. */
export type ManagerInfo = { on: boolean; looked: number; archived: number; drafts: number; needs: number; waiting: number; lastAt: number | null };
export type AssistantInfo = { linked: boolean; via?: string[]; state: string; number: string | null; allowed: number; guests: number; fromYou: number; fromAssistant: number; lastAt: number | null; routines: { cron: string; what: string; nextRunAt: number | null; paused: boolean }[] };
/** GET /api/onboarding (server/onboarding.ts `view`). */
export type OnboardingState = {
  steps: { id: string; title: string; state: 'open' | 'done' | 'skipped'; by?: 'person' | 'agent'; at?: number; value?: unknown; how: string }[];
  current: string | null;
  finished: boolean;
  then?: 'agent' | 'none';
  task?: string;
  note?: string;
};
/** GET /api/install (server/installer.ts): what Taskdesk needs on this computer and how far its install is. */
export type InstallItem = { id: 'claude' | 'gh' | 'cua' | 'clt'; title: string; about: string; state: 'present' | 'missing' | 'waiting' | 'running' | 'done' | 'failed'; error?: string; optional?: boolean };
export type InstallStatus = { items: InstallItem[]; running: boolean; progress: number; now: string; log: string; ready: boolean };
export type SetupChecklist = { platform: 'mac' | 'server'; items: SetupItemView[]; open: number; agentTask: string | null; setupTask?: string | null };

export type SessionEngine = 'claude' | 'codex' | 'antigravity';
export type OutsideSession = { engine: SessionEngine; id: string; cwd: string | null; title: string; at: number };
export type SessionSource = { id: string; name: string; computer: boolean; sessions: OutsideSession[]; error?: string };
export type SessionPick = { from: string; engine: SessionEngine; id: string };

const rawApi = {
  upload,
  voice,
  /** Dictated text made on this computer (Apple Speech) cleaned up with the box's text around the cursor. */
  /** The box-aware clean-up of text Apple Speech already wrote down (web/voicetext.ts). Time-limited: the desktop app's own
   *  clean-up is already there, and a slow model or a dropped connection must not hold the send (2026-12-14: a network
   *  outage held a voice message for 2 minutes here). */
  cleanupDictated: async (text: string, draft: { before: string; after: string }) => (await call<{ text: string }>('POST', '/api/dictate/cleanup', { text, finish: true, ...draft }, CLEANUP_TIMEOUT_MS)).text || text,
  /** Shared sounds for "Sound when a chat needs you": list, add, the audio, remove. */
  sounds: () => call<SharedSound[]>('GET', '/api/sounds'),
  addSound,
  soundBytes,
  removeSound: (id: string) => call('DELETE', `/api/sounds/${encodeURIComponent(id)}`),
  /** Whether this Taskdesk has speech to text (voice messages need it). */
  speech: () => call<{ installed: boolean; off?: boolean }>('GET', '/api/dictate'),
  speechStatus: () => call<SpeechStatus>('GET', '/api/speech'),
  speechPrefs: (patch: Partial<SpeechPrefs>) => call<{ prefs: SpeechPrefs }>('POST', '/api/speech/prefs', patch),
  /** Adds words learned when the person corrects dictated text (web/dictlearn.ts). */
  speechLearn: (words: string[]) => call<{ added: string[]; words: SpeechWord[] }>('POST', '/api/speech/learn', { words }),
  speechMachine: (patch: { acceleration?: 'auto' | 'cpu' | 'gpu'; unload?: number }) => call('POST', '/api/speech/machine', patch),
  speechModel: (id: string, action: 'download' | 'cancel' | 'delete' | 'use') => call('POST', `/api/speech/models/${encodeURIComponent(id)}/${action}`),
  speechKey: (provider: SpeechCloudId, value: string, url?: string) => call<{ hasKey: boolean }>('POST', '/api/speech/key', { provider, value, ...(url ? { url } : {}) }),
  speechOpenRouterModels: () => call<{ models: { id: string; name: string }[] }>('GET', '/api/speech/openrouter-models'),
  speechTest,
  replyVoice: (id: string, text: string, mode: 'wait' | 'continue', askId: string | undefined, voice: string, asText = false, key?: string) => call('POST', `/api/tasks/${id}/reply`, { text, mode, askId, voice, ...(asText ? { voiceText: true } : {}) }, SEND_TIMEOUT_MS, key),
  /** A recording's text for the reply box (dictation, web/voicetext.ts): waits up to 50 s on the service. */
  voiceText: (rec: string) => call<{ state: VoiceMeta['state']; text: string; error?: string }>('GET', `/api/voice/${encodeURIComponent(rec)}/text`, undefined, 70_000),
  /** "Transcribe again" on a voice message whose transcription failed (`event`: its chat row). */
  retryVoice: (id: string, event: string) => call<{ ok: true }>('POST', `/api/tasks/${id}/voice-retry`, { event }),
  /** Cancel on a voice message still transcribing: it stops, counts as failed (the agent gets the audio) and the task goes on. */
  cancelVoice: (id: string, event: string) => call<{ ok: true }>('POST', `/api/tasks/${id}/voice-cancel`, { event }),
  // A reply that is not a list (an empty or HTML body while the service restarts) must never replace the list (lists.ts).
  // The list without the archive (server/tasklist.ts); the archive comes in pages as the person scrolls.
  tasks: () => list<Task>('/api/tasks?archived=none', 'task list'),
  projectFiles: (id: string) => call<ProjectFile[]>('GET', `/api/projects/${encodeURIComponent(id)}/files`),
  changeProjectFiles: (id: string, change: { name: string; text: string } | { remove: string }) =>
    call<ProjectFile[]>('POST', `/api/projects/${encodeURIComponent(id)}/files`, change),
  projectTasks: (id: string) => call<Task[]>('GET', `/api/tasks?project=${encodeURIComponent(id)}`),
  // The limit keeps replies from older servers small. They have no scoped counts.
  archiveCounts: () => call<{ total?: number; mine?: number; chats?: number; myChats?: number }>('GET', '/api/tasks/archive?counts=1&limit=1'),
  /** One page of the archive, newest first: `before` is the last page's `next`, `q` a search. */
  archive: (before?: string | null, q?: string) => {
    const p = new URLSearchParams();
    if (before) p.set('before', before);
    if (q?.trim()) p.set('q', q.trim());
    return call<{ tasks: Task[]; next: string | null; total?: number }>('GET', `/api/tasks/archive${p.size ? `?${p}` : ''}`);
  },
  /** The whole task, with its session details (the list leaves them out). */
  task: (id: string) => call<Task>('GET', `/api/tasks/${id}`),
  usagePlan: (account: string, plan: string | null) => call<{ ok: true }>('POST', '/api/usage/plan', { account, plan }),
  usage: async (range: number | string, waitPlans = false) => {
    const period = `${typeof range === 'number' ? 'days' : 'month'}=${range}`;
    const report = await call<UsageSummary>('GET', `/api/usage?${period}&report=1${waitPlans ? '&waitPlans=1' : ''}`, undefined, waitPlans ? 55_000 : 12_000);
    if (!report?.total || !Array.isArray(report.perDay)) throw new Error(tr('Could not load the usage.'));
    return report;
  },
  /** How this server updates itself (server mode; server/serverupdate.ts). */
  serverUpdate: () => call<ServerUpdate>('GET', '/api/server-update'),
  /** An admin: update now, switch the channel or automatic updates (the server's timer does it within seconds). */
  setServerUpdate: (r: { now?: true; channel?: UpdateChannel; auto?: boolean }) => call<ServerUpdate>('POST', '/api/server-update', r),
  // The server's security hardening (server/serversecurity.ts, scripts/server/secure.sh): firewall, updates, SSH only
  // over the private network where that works, the open ports. Admins (and their agents: the setup item `security`).
  /** Shared server, admins: rename another person (everyone renames themselves with saveSettings({name})). */
  renamePerson: (id: string, name: string) => call<{ id: string; name: string }>('POST', `/api/people/${encodeURIComponent(id)}`, { name }),
  serverSecurity: () => call<{ installed: boolean; state?: string; message?: string; ssh?: string; hardened?: boolean; ports?: { proto: string; port: number; addr: string; exposure: string; what?: string }[] }>('GET', '/api/server-security'),
  serverSecurityRun: (action: 'check' | 'apply' | 'undo', closeSsh?: boolean) => call<{ installed: boolean; pending?: string }>('POST', '/api/server-security', { action, ...(closeSsh ? { closeSsh } : {}) }),
  // Local speech to text on a server (server/serverdictation.ts, scripts/server/dictation.sh): whether it works and the
  // last install. Install: an admin's own click (an agent gets a card up instead, 202).
  serverDictation: () => call<ServerDictationState>('GET', '/api/server-dictation'),
  serverDictationInstall: () => call<ServerDictationState>('POST', '/api/server-dictation', { action: 'install' }),
  /** The code this service runs and how far it is behind the newest Taskdesk (server/serverversion.ts). */
  version: () => call<VersionInfo & { mode: 'mac' | 'server'; channel?: UpdateChannel }>('GET', '/api/version'),
  /** Settings › Maintenance › Versions: the Taskdesk version and channel of this server and of each device of the person (server/devices.ts). */
  devices: () => call<{ devices: SeenDevice[] }>('GET', '/api/devices'),
  /** The desktop app reports its own version and channel. */
  deviceSeen: (d: { kind: 'desktop'; id: string; name: string; version: string; build?: number | null; channel?: string | null }) => call<SeenDevice>('POST', '/api/devices/seen', d),
  /** This computer's own update channel (Mac mode; a server uses setServerUpdate). */
  setUpdateChannel: (channel: UpdateChannel) => call<VersionInfo & { mode: 'mac'; channel: UpdateChannel }>('POST', '/api/update-channel', { channel }),
  /** A paired computer's own update channel (Settings › Maintenance › Update settings › Your computers), the person's pick. */
  setComputerChannel: (channel: UpdateChannel, mac: string) => call<{ ok: true; channel: UpdateChannel }>('POST', '/api/mac/update-channel', { channel, mac }),
  /** Settings › Maintenance › Your computers › Update now: the computer updates its own install (server/computerupdate.ts). */
  updateComputer: (mac: string) => call<{ ok: true; state: 'started' | 'latest' | 'package' }>('POST', '/api/mac/update', { mac }),
  // A chat that hangs (a dead connection after sleep or a network change) must end, so the next load can run (#1322).
  events: (id: string) => call<unknown>('GET', `/api/tasks/${id}/events`, undefined, EVENTS_TIMEOUT_MS).then((v) => asList<ChatEvent>(v, 'chat events')),
  /** The whole chat with its version (store.ts eventsVersion), the base of a later `eventsSince`. A service from before
   *  versions sends a plain list: no version then. */
  eventsFull: (id: string, o?: { folded?: boolean }) =>
    call<unknown>('GET', `/api/tasks/${id}/events?v=1${o?.folded ? '&folded=1' : ''}`, undefined, EVENTS_TIMEOUT_MS).then((v) => pageOf(v)),
  /** Only the chat's end, for loading a chat ahead (web/chattail.ts); `older` > 0: the whole chat is longer. */
  eventsTail: (id: string, n: number, o?: { folded?: boolean }) =>
    call<unknown>('GET', `/api/tasks/${id}/events?tail=${n}${o?.folded ? '&folded=1' : ''}`, undefined, EVENTS_TIMEOUT_MS).then((v) => pageOf(v)),
  /** The `n` events before `before` (an event id), the next older page of a chat loaded in part (scrolling up). */
  eventsBefore: (id: string, before: string, n: number, o?: { folded?: boolean }) =>
    call<unknown>('GET', `/api/tasks/${id}/events?limit=${n}&before=${encodeURIComponent(before)}${o?.folded ? '&folded=1' : ''}`, undefined, EVENTS_TIMEOUT_MS).then((v) => pageOf(v)),
  /** The hidden events of one server-folded finished turn (loaded on demand when the user expands the fold). */
  eventsFold: (id: string, foldId: string) =>
    call<unknown>('GET', `/api/tasks/${id}/events?fold=${encodeURIComponent(foldId)}`, undefined, EVENTS_TIMEOUT_MS).then((v) => asList<ChatEvent>(v, 'chat events')),
  /** What changed in a chat after `version` (a reconnect): the new and changed events, the ids of the ones hidden since.
   *  `reset`: the version is not the service's (it restarted): load the chat again. A service from before deltas sends
   *  the whole chat: `whole`. */
  eventsSince: (id: string, version: string) =>
    call<unknown>('GET', `/api/tasks/${id}/events?since=${encodeURIComponent(version)}`, undefined, EVENTS_TIMEOUT_MS).then((v): EventsDelta => {
      if (Array.isArray(v)) return { whole: asList<ChatEvent>(v, 'chat events') };
      const o = (v ?? {}) as { events?: unknown; removed?: unknown; version?: unknown; reset?: unknown };
      const version = typeof o.version === 'string' ? o.version : undefined;
      if (o.reset) return { reset: true, version };
      return { events: asList<ChatEvent>(o.events, 'chat events'), removed: Array.isArray(o.removed) ? o.removed.filter((x): x is string => typeof x === 'string') : [], version };
    }),
  /** Export as Markdown: the server renders the chat (web/exportmd.ts) and this saves it as a .md file. */
  exportMarkdown: async (id: string) => {
    const res = await fetch(`/api/tasks/${encodeURIComponent(id)}/export.md`, { headers: { 'x-taskdesk': '1' } });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error ?? tr('Download failed (HTTP {status})', { status: res.status }));
    }
    const disposition = res.headers.get('content-disposition') ?? '';
    const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
    const name = (encoded && decodeURIComponent(encoded)) || /filename="([^"]+)"/.exec(disposition)?.[1] || 'task.md';
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5_000);
  },
  retroEpisodes: (since: string) => call<{ metrics: Record<string, unknown>; episodes: Record<string, unknown>[] }>('GET', `/api/retro/episodes?since=${encodeURIComponent(since)}`),
  info: (id: string) => call<GitInfo>('GET', `/api/tasks/${id}/info`),
  // Dev servers of the task's .taskdesk/launch.json (server/devservers.ts, docs/devservers.md): Taskdesk runs them.
  devServers: (id: string) => call<DevServerList>('GET', `/api/tasks/${id}/devservers`),
  /** Whether a site may show in the local browser's frame (server/framecheck.ts). */
  frameCheck: (url: string) => call<{ ok: boolean }>('GET', `/api/frame-check?url=${encodeURIComponent(url)}`),
  devServerStart: (id: string, name: string) => call<DevServerStart>('POST', `/api/tasks/${id}/devservers/${encodeURIComponent(name)}/start`, {}, 60_000),
  devServerRestart: (id: string, name: string) => call<DevServerStart>('POST', `/api/tasks/${id}/devservers/${encodeURIComponent(name)}/restart`, {}, 60_000),
  devServerStop: (id: string, name: string) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/devservers/${encodeURIComponent(name)}/stop`, {}),
  devServerLogs: (id: string, name: string) => call<{ name: string; log: string }>('GET', `/api/tasks/${id}/devservers/${encodeURIComponent(name)}/logs`),
  // The side pane (SidePane.tsx): the task folder's files and git changes, read and saved as the task's owner.
  files: (id: string, path: string) => call<FileList | FileText>('GET', `/api/tasks/${id}/files?path=${encodeURIComponent(path)}`),
  allFiles: (id: string) => call<AllFiles>('GET', `/api/tasks/${id}/files?all=1`),
  grepFiles: (id: string, q: string) => call<{ hits: FileHit[]; more: boolean }>('GET', `/api/tasks/${id}/files?grep=${encodeURIComponent(q)}`),
  changes: (id: string) => call<Changes>('GET', `/api/tasks/${id}/changes`),
  saveFile: (id: string, path: string, text: string, since?: number) => call<{ size: number; mtime: number }>('POST', `/api/tasks/${id}/file`, { path, text, since }),
  linear: (id: string) => call<{ issues: LinearIssue[]; error?: string }>('GET', `/api/tasks/${id}/linear`),
  brief: (id: string) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/brief`),
  /** Names the task again with the small model, over any title (a one-time rename). */
  retitle: (id: string) => call<{ ok: boolean; title?: string; brief?: string }>('POST', `/api/tasks/${id}/retitle`),
  folders: () => list<{ path: string; recent: boolean }>('/api/folders', 'folder list'),
  subfolders: (dir: string) => call<{ dir: string; folders: string[] }>('GET', `/api/folders/sub?dir=${encodeURIComponent(dir)}`),
  folderInfo: (cwd: string) => call<GitInfo & { exists: boolean; instructions?: boolean }>('GET', `/api/folder-info?cwd=${encodeURIComponent(cwd)}`),
  build: () => call<{ build: string }>('GET', '/api/build'),
  accounts: () => list<Account>('/api/accounts', 'account list'),
  switchAccount: (email: string, chrome: boolean) => call<{ ok: boolean; message: string; resumed: number }>('POST', '/api/accounts/switch', { email, chrome }),
  /** Single computer: forget an account added with setup-token, with its token (a saved login of the kit stays). */
  removeAccount: (email: string) => call('POST', `/api/accounts/${encodeURIComponent(email)}/delete`, {}),
  loginAccount: (email = '', method?: 'subscription' | 'console' | 'sso') => call<{ terminalId: string }>('POST', '/api/accounts/login', { email, method }),
  /** Computer: what Taskdesk installs (server/installer.ts; Claude Code on the AI account step, the GitHub CLI on the GitHub step): its state, and the start of what is missing. */
  installStatus: () => call<InstallStatus>('GET', '/api/install'),
  install: (only?: InstallItem['id'][]) => call<InstallStatus>('POST', '/api/install', only ? { only } : {}),
  models: () => list<Model>('/api/models', 'model list'),
  places: (fresh = false) => list<Place>(`/api/places${fresh ? '?fresh=1' : ''}`, 'place list'),
  addPlace: (body: { name: string; ssh: string }) => call<Place>('POST', '/api/places', body),
  removePlace: (id: string) => call('POST', `/api/places/${id}/remove`, {}),
  defaultPlace: (place: string) => call('POST', '/api/places/default', { place }),
  setPlace: (taskId: string, place: string) => call('POST', `/api/tasks/${taskId}/place`, { place }),
  providers: (refresh?: boolean) => call<{ providers: ProviderStatus[]; preferredAccount?: InUse | null; use: Use; subscriptions?: string[]; fallback?: Fallback; switchModes?: Record<string, SwitchMode>; /** the one account new tasks take (inuse.ts); missing on an older server */ inUse?: InUse | null }>('GET', `/api/providers${refresh ? '?refresh=1' : ''}`),
  /** "Use for new chats": temporary pick across all providers until its limit, keeping both saved orders intact. */
  useForNew: (agent: string, account: string) => call<{ ok: boolean; use: Use; resumed: number }>('POST', '/api/providers/in-use', { agent, account }),
  providersFast: () => call<{ providers: ProviderStub[]; preferredAccount?: InUse | null; use: Use; routeMode?: RouteMode; subscriptions?: string[]; fallback?: Fallback; switchModes?: Record<string, SwitchMode> }>('GET', '/api/providers?fast=1'),
  providerStatus: (id: string, refresh?: boolean) => call<ProviderStatus>('GET', `/api/providers/${encodeURIComponent(id)}/status${refresh ? '?refresh=1' : ''}`),
  providerCatalog: () => call<ProviderCatalog>('GET', '/api/providers/catalog'),
  addProvider: (body: { kind: ProviderKind; email?: string; baseUrl?: string; key?: string; keyless?: boolean; models?: string[]; agent?: string }) => call<ProviderStatus>('POST', '/api/providers', body),
  updateProvider: (id: string, body: { email?: string; baseUrl?: string; key?: string; keyless?: boolean; models?: string[]; loop?: boolean }) => call<ProviderStatus>('POST', `/api/providers/${id}`, body),
  removeProvider: (id: string) => call('POST', `/api/providers/${id}/delete`, {}),
  providerAccountOrder: (id: string, order: string[]) => call<{ ok: boolean }>('POST', `/api/providers/${encodeURIComponent(id)}/account-order`, { order }),
  providerCap: (id: string, cap: UsageCap) => call<{ ok: boolean; cap: UsageCap | null }>('POST', `/api/providers/${encodeURIComponent(id)}/cap`, cap),
  providerCheck: (id: string) => call<ProviderStatus>('POST', `/api/providers/${encodeURIComponent(id)}/check`, {}),
  providerAccountSharing: (provider: string, accountId: string, change: { owner?: string; sharedWith?: string[] }) =>
    call<{ ok: boolean }>('POST', `/api/providers/${encodeURIComponent(provider)}/sharing`, { accountId, ...change }),
  providerEmail: (id: string, email: string) => call('POST', `/api/providers/${id}/email`, { email }),
  providerKey: (id: string) => call<{ terminalId: string }>('POST', `/api/providers/${id}/key`, {}),
  /** Shared server: my own key for this provider (kept in the token store, never sent back). */
  setProviderKey: (id: string, value: string) => call<ProviderStatus>('POST', `/api/providers/${id}/key`, { value }),
  authorizeOpenRouter: (id: string) => call<{ url: string }>('POST', `/api/providers/${id}/authorize`, {}),
  providerLogin: (id: string, method?: string) => call<{ terminalId: string }>('POST', `/api/providers/${id}/login`, method ? { method } : {}),
  use: (provider: string, model: string) => call<{ ok: boolean; use: Use; resumed: number }>('POST', '/api/use', { provider, model }),
  setModel: (id: string, provider: string, model: string) => call('POST', `/api/tasks/${id}/model`, { provider, model }),
  /** The task's context window (⇧K): `full` = the model's 1M (compacts only near it), `default` = 400k. From the next turn. */
  /** A side chat in the task (web/sidechats.ts, N): a tab with a session of its own; `brief` starts its agent at once. */
  openSideChat: (id: string, p: { title?: string; brief?: string } = {}) => call<{ ok: boolean; newTaskId: string; task: Task }>('POST', `/api/tasks/${id}/side`, p),
  /** Read (default) or marked unread for the person (web/unread.ts). */
  setSeen: (id: string, unread = false) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/seen`, { unread }),
  /** A card's tickbox (a blocked-site card's Report to Taskdesk): the person's own click. */
  setCardTick: (id: string, askId: string, on: boolean) => call<{ ok: boolean; on: boolean }>('POST', `/api/tasks/${id}/card-tick`, { askId, on }),
  setPinned: (id: string, on: boolean) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/pin`, { on }),
  setPriority: (id: string, on: boolean, minutes?: number) => call<{ ok: boolean; priority: Priority | null }>('POST', `/api/tasks/${id}/priority`, { on, ...(minutes ? { minutes } : {}) }),
  // The task's whole set of model options (web/modeloptions.ts); {} = the model's defaults. `was`: the picks before,
  // only for Undo (undoapi.ts); the service does not read it.
  setRouteMode: (id: string, mode: RouteMode, _was?: RouteMode) => call<{ ok: boolean; mode: RouteMode }>('POST', `/api/tasks/${id}/route-mode`, { mode }),
  setTraits: (id: string, traits: Traits, _was?: Traits) => call<{ ok: boolean; traits: Traits | null }>('POST', `/api/tasks/${id}/traits`, { traits }),
  setContext: (id: string, window: 'full' | 'default') => call<{ ok: boolean; contextWindow: number | null }>('POST', `/api/tasks/${id}/context`, { window }),
  /** Compact the session now (Claude Code's /compact, ⇧C): the agent summarizes the conversation and goes on from it. */
  compact: (id: string) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/compact`, {}),
  /** A new conversation in this task (Claude Code's /clear): the next message starts a new session; the chat stays. */
  /** /context, /status, /usage, /todos, /agents: their result goes into the chat (server/slashout.ts). */
  slashOut: (id: string, name: string) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/slash`, { name }),
  clear: (id: string) => call<{ ok: boolean; already?: boolean }>('POST', `/api/tasks/${id}/clear`, {}),
  /** A task that waits for room starts on this server now (server/placement.ts). */
  startNow: (id: string) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/start-now`, {}),
  create: (body: { prompt: string; cwd: string; model: string; projectId?: string; provider?: string; place?: string; id?: string; incognito?: boolean; voice?: string; /** the voice is dictated text sent before it was ready (a plain message) */ voiceText?: boolean; /** repeat on this schedule (web/repeat.ts); the first run is now */ repeat?: { cron: string; about?: string }; /** the model's options (web/modeloptions.ts) */ traits?: Traits; /** create immediately as a Bot with startup instructions in bot.md */ bot?: { name: string; face?: string; job: string; level?: number; budget?: number; company?: string; unit?: string; team?: string[]; manager?: string | null; notify?: 'manager' | 'team' } }) => call<Task>('POST', '/api/tasks', body, undefined, body.id ? newTaskKey(body.id) : undefined),
  /** Hands a to-do to a new task: an own one (`id`) or one of a done card (`task` + `index`). The agent does it and ticks it. */
  todoTask: (todo: { id: string } | { task: string; index: number }, note?: string) => call<Task>('POST', '/api/tasks', { todo, ...(note?.trim() ? { prompt: note.trim() } : {}) }),
  /** `note`: the person's own text along with a picked option ("option + note", docs/cards.md). */
  // The service answers a reply at once: one that hangs (a restart, a dead connection) counts as not sent (unsent.ts).
  // `key`: the message's Idempotency-Key (sendKey), the same on Retry.
  reply: (id: string, text: string, mode: 'wait' | 'continue', askId?: string, note?: string, key?: string) => call('POST', `/api/tasks/${id}/reply`, { text, mode, askId, ...(note?.trim() ? { note } : {}) }, SEND_TIMEOUT_MS, key),
  /** A bug report card's option (docs/bug-reports.md): `open: 'report'` asks the client to open its report dialog. */
  replyBugCard: (id: string, text: string, askId: string, client: unknown) => call<{ ok?: boolean; open?: 'report' | 'github'; newTaskId?: string; report?: string | { id: string; status: string } }>('POST', `/api/tasks/${id}/reply`, { text, mode: 'continue', askId, client }),
  bugReports: () => call<{ sending: boolean; offers: boolean; reports: BugReportRow[]; repo?: string; github?: string | null }>('GET', '/api/bug-reports'),
  /** Take it to GitHub: a new task writes the issue and shows it first; no fork, no code change. */
  bugGithub: (body: unknown) => call<{ ok: boolean; task: string }>('POST', '/api/bug-reports/github', body),
  bugPreview: (body: unknown) => call<{ report: Record<string, unknown>; sending: boolean; issue: { title: string; body: string; url: string } }>('POST', '/api/bug-reports/preview', body),
  bugSend: (body: unknown) => call<{ id: string; status: string; error: string | null }>('POST', '/api/bug-reports', body),
  bugOffered: (id: string) => call<{ id: string; status: string; task: string | null; report: { summary?: string; source?: string } }>('GET', `/api/bug-reports/${encodeURIComponent(id)}`),
  /** clipboard_set (server/clipboard.ts): "Agents may use the clipboard" (Settings › App), each person's own. */
  setClipboard: (on: boolean) => call<Settings>('POST', '/api/settings/clipboard', { on }),
  /** This window was used (a click or a key): clipboard_set sends its text to the window in use. */
  clipboardHere: (client: string, device: 'desktop' | 'web') => call<{ ok: true }>('POST', '/api/clipboard/here', { client, device }),
  /** The newest clip no device copied yet (a window that opens offers Copy). */
  clipboardPending: () => call<{ clip: Clip | null }>('GET', '/api/clipboard'),
  clipboardCopied: (id: string, on: 'desktop' | 'web') => call<{ ok: true }>('POST', `/api/clipboard/${encodeURIComponent(id)}/copied`, { on }),
  setBugOffers: (on: boolean) => call<{ on: boolean }>('POST', '/api/settings/bug-offers', { on }),
  /** Settings › Maintenance (docs/care.md): updates, immediate repairs, upstream reports, the nightly care and the failure log. */
  care: () => call<CareStatus>('GET', '/api/care'),
  /** The person's own care settings: `repair` on/off, `reports` issue | off, `nightly` on/off. */
  setCare: (body: { repair?: boolean; reports?: CareReports; nightly?: boolean }) => call<CareStatus>('POST', '/api/care/settings', body),
  /** "Explain" under an option of a question card or a next step of a done card: the agent explains it in the chat;
   *  nothing is picked and the card keeps its buttons. */
  explain: (id: string, cardId: string, index: number, text?: string) => call('POST', `/api/tasks/${id}/explain`, { cardId, index, ...(text?.trim() ? { text: text.trim() } : {}) }),
  /** A question on a decision stack's card (or one of its options): the agent answers into the card. */
  stackAsk: (id: string, stack: string, card: string, text: string, index?: number) => call('POST', `/api/tasks/${id}/stack-ask`, { stack, card, text, ...(index !== undefined ? { index } : {}) }),
  /** A decision stack: the person's pick of an option on a card (`rev`: the version they saw), and its undo. */
  stackPick: (id: string, stack: string, card: string, option: number, rev: number, opts: { note?: string; skip?: number[] } = {}) => call('POST', `/api/tasks/${id}/stack-pick`, { stack, card, option, rev, ...opts }),
  stackUndo: (id: string, stack: string, card: string) => call('POST', `/api/tasks/${id}/stack-undo`, { stack, card }),
  stackClose: (id: string, stack: string, reopen?: boolean) => call('POST', `/api/tasks/${id}/stack-close`, { stack, ...(reopen ? { reopen: true } : {}) }),
  account: () => call<AccountInfo>('GET', '/api/account'),
  // `tz`: the activity row names the time in the zone the person saw it in (routes/tasks.ts remindLabel).
  remind: (id: string, until: number, from?: RemindFrom) => call('POST', `/api/tasks/${id}/remind`, { until, ...from, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }),
  restore: (id: string, s: { status: Status; pending: Pending; remindAt?: number | null; resume?: boolean }) =>
    call('POST', `/api/tasks/${id}/restore`, s),
  action: (id: string, action: 'archive' | 'unarchive' | 'stop' | 'resume' | 'delete' | 'unremind' | 'unschedule') => call('POST', `/api/tasks/${id}/${action}`, {}),
  /** What going back to a message would change: files (dry run) and whether the conversation can go back. */
  rewindPreview: (id: string, eventId: string) => call<RewindPreview>('POST', `/api/tasks/${id}/rewind-preview`, { eventId }),
  rewind: (id: string, eventId: string, opts: { code: boolean; conversation: boolean }) => call<{ text: string; files: FilesPreview | null }>('POST', `/api/tasks/${id}/rewind`, { eventId, ...opts }),
  fork: (id: string, eventId: string, newId?: string) => call<{ ok: boolean; newTaskId: string; text: string }>('POST', `/api/tasks/${id}/fork`, { eventId, id: newId }),
  react: (id: string, eventId: string, emoji: string, on: boolean) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/react`, { eventId, emoji, on }),
  cancelQueued: (id: string, eventId: string) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/cancel-queued`, { eventId }),
  /** The agent stops its current step and reads the queued messages now. */
  sendNow: (id: string, eventId: string) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/send-now`, { eventId }),
  /** The person's Bots with their stats (spent this week, shipped, wake-ups, needs you, stuck). */
  bots: () => list<BotStats>('/api/bots', 'Bot list'),
  /** One task's Bot settings with its folder (`dir`), or null when the task is no Bot. */
  bot: (id: string) => call<{ bot: Bot | null }>('GET', `/api/tasks/${id}/bot`),
  /** Make a task a Bot or change it (only the fields given): name, face (emoji), job, budget (USD a month of company spend, 0 = every payment is a card),
   *  level (0 watch and tell, 1 propose, 2 merge on green, 3 deploy), metric (the Bot's own status line). */
  setBot: (id: string, bot: { goal?: { action: string; id: string; chart?: string; chartOverride?: import('../server/goaltypes.ts').Chart | null; description?: string; target?: number; direction?: string; firstCheck?: number }; name?: string; face?: string; job?: string; company?: string; unit?: string; budget?: number; level?: number; metric?: string; team?: string[]; manager?: string | null; notify?: 'manager' | 'team'; owner?: string }) => call<{ ok: boolean; bot: Bot }>('POST', `/api/tasks/${id}/bot`, bot),
  previewGoalTracking: (id: string, goalId: string) => call<{ firstCheck: number; timeZone: string }>('POST', `/api/tasks/${id}/bot`, { goal: { action: 'preview-track', id: goalId } }),
  /** Offer a task or Bot to another person, or take an outstanding offer back by choosing its current owner. */
  handoverTask: (id: string, to: string) => call<{ ok: boolean; offered: string | null }>('POST', `/api/tasks/${id}/handover`, { to }),
  /** The task is no longer a Bot (its workflow stays). */
  takeBot: (id: string, no = false) => call<{ ok: boolean; waits?: boolean }>('POST', `/api/tasks/${id}/take-bot`, no ? { no: true } : {}),
  endBot: (id: string) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/bot`, { off: true }),
  unscheduleJob: (id: string, jobId: string) => call('POST', `/api/tasks/${id}/unschedule`, { jobId }),
  resumeJob: (id: string, jobId: string) => call('POST', `/api/tasks/${id}/resume-job`, { jobId }),
  pauseJob: (id: string, jobId: string) => call('POST', `/api/tasks/${id}/pause-job`, { jobId }),
  runJob: (id: string, jobId: string) => call('POST', `/api/tasks/${id}/run-job`, { jobId }),
  moveJob: (id: string, jobId: string, to: string) => call('POST', `/api/tasks/${id}/move-job`, { jobId, to }),
  nameJob: (id: string, jobId: string, title: string) => call('POST', `/api/tasks/${id}/name-job`, { jobId, title }),
  /** A new time for a scheduled job (the Scheduled page's Edit schedule): a 5-field cron, local time; the same checks as a new job. */
  // A new time uses this app's wall clock; Undo can restore the old zone (null means follow the person's zone).
  cronJob: (id: string, jobId: string, cron: string, tz: string | null = Intl.DateTimeFormat().resolvedOptions().timeZone) =>
    call('POST', `/api/tasks/${id}/name-job`, { jobId, cron, tz }),
  /** A Bot's work list: its one-off items (Backlog, In progress, Done) and its routines with their last run. */
  work: (id: string) => call<{ work: WorkItem[]; routines: { id: string; title: string | null; about: string | null; cron: string; nextRunAt: number | null; lastRunAt: number | null; last: JobLast | null; paused: boolean }[] }>('GET', `/api/tasks/${id}/work`),
  /** Add (no id: title needed), change (id + the fields to change; "" clears note, from, url) or remove (id + remove: true) one work item. */
  setWork: (id: string, item: { id?: string; title?: string; status?: WorkStatus; note?: string; from?: string; url?: string; remove?: boolean }) => call<{ ok: boolean; item: WorkItem | null }>('POST', `/api/tasks/${id}/work`, item),
  /** One plain sentence on what a scheduled job checks or does. */
  aboutJob: (id: string, jobId: string, about: string) => call('POST', `/api/tasks/${id}/name-job`, { jobId, about }),
  next: (id: string, index: number, note?: string, key?: string) => call<{ ok: boolean; newTaskId?: string }>('POST', `/api/tasks/${id}/next`, { index, ...(note?.trim() ? { note } : {}) }, undefined, key),
  /** Several next steps at once: the "here" ones go to this task as one message, each "new" one starts its own task. */
  nextMany: (id: string, indices: number[], note?: string) => call<{ ok: boolean; newTaskIds?: string[]; archived?: boolean }>('POST', `/api/tasks/${id}/next`, { indices, ...(note?.trim() ? { note } : {}) }),
  todo: (id: string, index: number, done: boolean) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/todo`, { index, done }),
  /** Due date, reminders, group or text of a done card's to-do (the to-do list's editor). */
  editCardTodo: (id: string, index: number, fields: Omit<TodoFields, 'notes' | 'taskId' | 'done'>) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/todo`, { index, ...fields }),
  /** The to-do list: own to-dos (with due date, reminders, group) and the groups. */
  // The Inbox (server/inbox.ts, docs/inbox.md): the person's page and the conversations' sessions use the same calls.
  inbox: () => call<{ sources: InboxSource[]; threads: (InboxThread & { count: number })[]; auto?: InboxAuto; rules?: string }>('GET', '/api/inbox'),
  inboxSetRules: (rules: string) => call<{ rules: string }>('POST', '/api/inbox/rules', { rules }),
  inboxSetAuto: (fields: { on?: boolean; provider?: string; model?: string }) => call<InboxAuto>('POST', '/api/inbox/auto', fields),
  inboxResearch: (threadId: string) => call<{ task: string | null }>('POST', `/api/inbox/threads/${threadId}/research`),
  inboxSession: (threadId: string, text?: string) => call<{ task: string }>('POST', `/api/inbox/threads/${threadId}/session`, text ? { text } : undefined),
  inboxThread: (threadId: string) => call<InboxThread>('GET', `/api/inbox/threads/${threadId}`),
  inboxConnectors: () => call<{ connectors: { connector: string; channel: 'email' | 'slack'; account: string; label: string }[] }>('GET', '/api/inbox/connectors'),
  inboxSync: () => call<{ ok: boolean }>('POST', '/api/inbox/sync'),
  inboxAddSource: (fields: { channel: string; account: string; label?: string; connector?: string; level?: number }) => call<{ source: InboxSource; created: boolean; studying: boolean }>('POST', '/api/inbox/sources', fields),
  inboxEditSource: (sourceId: string, fields: { label?: string; level?: number; style?: string }) => call<InboxSource>('POST', `/api/inbox/sources/${sourceId}`, fields),
  inboxRemoveSource: (sourceId: string) => call<{ ok: boolean }>('DELETE', `/api/inbox/sources/${sourceId}`),
  inboxStudyStyle: (sourceId: string) => call<{ ok: boolean }>('POST', `/api/inbox/sources/${sourceId}/study`),
  inboxSaveStyle: (sourceId: string, result: { style: string; samples: number } | { error: string }) => call<InboxSource>('POST', `/api/inbox/sources/${sourceId}/style`, result),
  inboxUpsertThread: (thread: { source: string; ext: string; subject?: string; url?: string; people?: string[]; summary?: string; state?: string; draft?: { text: string; note?: string } | string | null; messages?: { id: string; from: string; fromMe?: boolean; at: number | string; text: string; to?: string; reply?: string; url?: string }[] }) => call<InboxThread>('POST', '/api/inbox/threads', thread),
  inboxEditThread: (threadId: string, fields: { state?: string; draft?: string | null; unread?: boolean; snoozeUntil?: number | null; summary?: string }) => call<InboxThread>('POST', `/api/inbox/threads/${threadId}`, fields),
  inboxSend: (threadId: string, text?: string, how?: { mode?: 'reply' | 'all' | 'forward'; msg?: string; to?: string; cc?: string; files?: number[]; broadcast?: boolean }) => call<InboxThread & { skipped?: string[] }>('POST', `/api/inbox/threads/${threadId}/send`, { text, ...how }),
  inboxGmail: (threadId: string, op: 'star' | 'unstar' | 'trash' | 'untrash' | 'labels', change?: { add?: string[]; remove?: string[] }) => call<{ ok: boolean }>('POST', `/api/inbox/threads/${threadId}/gmail`, { op, ...change }),
  inboxLabels: (threadId: string, fresh = false) => call<{ ok: boolean; labels?: { id: string; name: string; color?: string }[]; error?: string }>('GET', `/api/inbox/threads/${threadId}/labels${fresh ? '?fresh=1' : ''}`),
  inboxMail: (threadId: string) => call<{ ok: boolean; labels?: string[]; messages?: { id: string; html?: string; images?: Record<string, string>; text?: string; from: string; replyTo?: string; to?: string; cc?: string; files: { name: string; size: number; mime: string }[] }[]; error?: string; unsupported?: boolean }>('GET', `/api/inbox/threads/${threadId}/mail`),
  inboxSlackReact: (threadId: string, ts: string, name: string, on: boolean) => call<{ ok: boolean }>('POST', `/api/inbox/threads/${threadId}/slack`, { op: 'react', ts, name, on }),
  inboxSlackMembers: (threadId: string) => call<import('../kit/lib/slackview.mjs').SlackView>('GET', `/api/inbox/threads/${threadId}/slack-members`),
  inboxSlack: (threadId: string, fresh = false) => call<import('../kit/lib/slackview.mjs').SlackView>('GET', `/api/inbox/threads/${threadId}/slack${fresh ? '?fresh=1' : ''}`),
  inboxSent: (threadId: string, result: { messageId?: string; url?: string } | { error: string }) => call<InboxThread>('POST', `/api/inbox/threads/${threadId}/sent`, result),
  inboxRemoveThread: (threadId: string) => call<{ ok: boolean }>('DELETE', `/api/inbox/threads/${threadId}`),
  // The Inbox's search (docs/inbox.md "Search"): known threads over whole threads, and each Gmail and Slack channel's own search.
  inboxSearch: (q: string) => call<InboxSearchResult>('GET', `/api/inbox/search?q=${encodeURIComponent(q)}`),
  inboxOpen: (source: string, ext: string) => call<InboxThread>('POST', '/api/inbox/open', { source, ext }),
  // New mail (C, MailCompose.tsx): the people of the synced mail, and the person's own Send of a new Gmail thread.
  // Send timing (server/inboxsend.ts, docs/inbox.md "Send timing"): Undo send, Send later, "Remind me if no reply".
  inboxOutbox: () => call<{ undoSeconds: import('./sendlater.ts').UndoSeconds; items: import('./sendlater.ts').OutItem[]; followups: import('./sendlater.ts').FollowUp[] }>('GET', '/api/inbox/outbox'),
  inboxOutSend: (send: { key: string; kind: 'reply' | 'compose'; thread?: string; source?: string; body: import('./sendlater.ts').OutBody; sendAt?: number; tz?: string; remind?: import('./sendlater.ts').Remind }) => call<{ item: import('./sendlater.ts').OutItem; thread?: InboxThread }>('POST', '/api/inbox/outbox', send),
  inboxOutCancel: (id: string) => call<{ item: import('./sendlater.ts').OutItem; thread?: InboxThread }>('POST', `/api/inbox/outbox/${encodeURIComponent(id)}/cancel`),
  inboxOutRestore: (id: string) => call<{ item: import('./sendlater.ts').OutItem; thread?: InboxThread }>('POST', `/api/inbox/outbox/${encodeURIComponent(id)}/restore`),
  inboxFollowUpCancel: (id: string) => call<{ followup: import('./sendlater.ts').FollowUp }>('POST', `/api/inbox/outbox/followups/${encodeURIComponent(id)}/cancel`),
  inboxUndoWindow: (undoSeconds: number) => call<{ undoSeconds: import('./sendlater.ts').UndoSeconds }>('POST', '/api/inbox/outbox/settings', { undoSeconds }),
  // The calendar pane (0, InboxCalendar.tsx): one day's agenda of every Google account of the Inbox. Read only.
  inboxCalendar: (day: string, tz: string, fresh = false) => call<import('./inboxcalendar.ts').Agenda>('GET', `/api/inbox/calendar?day=${encodeURIComponent(day)}&tz=${encodeURIComponent(tz)}${fresh ? '&fresh=1' : ''}`),
  inboxContacts: () => call<{ contacts: import('./mailcompose.ts').Contact[] }>('GET', '/api/inbox/contacts'),
  inboxCompose: (mail: { key?: string; source: string; to: string; cc?: string; bcc?: string; subject?: string; text: string }) => call<{ ok: boolean; messageId?: string; url?: string; to?: string[]; thread?: InboxThread }>('POST', '/api/inbox/compose', mail),
  // Snippets (docs/inbox.md "Snippets", web/Snippets.tsx): the person's saved texts, inserted in any compose with ⌘; or ";name".
  snippets: () => call<{ snippets: import('./snippets.ts').Snippet[]; myName: string }>('GET', '/api/snippets'),
  saveSnippet: (s: Partial<import('./snippets.ts').Snippet> & { name: string; body: string }) => call<{ snippet: import('./snippets.ts').Snippet; before: import('./snippets.ts').Snippet | null }>('POST', '/api/snippets', s),
  deleteSnippet: (snippetId: string) => call<{ snippet: import('./snippets.ts').Snippet }>('DELETE', `/api/snippets/${encodeURIComponent(snippetId)}`),
  /** `cards`: also my done cards' to-dos (they are issues too; older phone apps leave them out). */
  todos: (cards = false) => call<{ todos: OwnTodo[]; groups: TodoGroup[] }>('GET', cards ? '/api/todos?cards=1' : '/api/todos'),
  addTodo: (fields: TodoFields & { text: string }) => call<OwnTodo>('POST', '/api/todos', fields),
  editTodo: (todoId: string, fields: TodoFields) => call<OwnTodo>('POST', `/api/todos/${todoId}`, fields),
  deleteTodo: (todoId: string) => call<{ ok: boolean }>('DELETE', `/api/todos/${todoId}`),
  addTodoGroup: (name: string) => call<TodoGroup>('POST', '/api/todos/groups', { name }),
  editTodoGroup: (groupId: string, fields: { name?: string; color?: string }) => call<TodoGroup>('POST', `/api/todos/groups/${groupId}`, fields),
  deleteTodoGroup: (groupId: string) => call<{ ok: boolean }>('DELETE', `/api/todos/groups/${groupId}`),
  /** Issues (server/issues.ts): the list with groups, labels and people; one issue by id or key. */
  issues: () => call<IssueList>('GET', '/api/issues'),
  addIssue: (fields: IssueFields & { title: string }) => call<Issue>('POST', '/api/issues', fields),
  editIssue: (ref: string, fields: IssueFields) => call<Issue>('POST', `/api/issues/${encodeURIComponent(ref)}`, fields),
  deleteIssue: (ref: string) => call<{ ok: boolean }>('DELETE', `/api/issues/${encodeURIComponent(ref)}`),
  /** Undo of a delete: the issue as it was. */
  restoreIssue: (issue: Issue) => call<Issue>('POST', '/api/issues/restore', { issue }),
  addIssueGroup: (fields: { name: string; color?: string; shared?: boolean; key?: string }) => call<IssueGroup>('POST', '/api/issues/groups', fields),
  editIssueGroup: (groupId: string, fields: { name?: string; color?: string; shared?: boolean; key?: string }) => call<IssueGroup>('POST', `/api/issues/groups/${groupId}`, fields),
  deleteIssueGroup: (groupId: string) => call<{ ok: boolean }>('DELETE', `/api/issues/groups/${groupId}`),
  setIssueLabel: (fields: { name: string; color?: string; was?: string }) => call<IssueLabel>('POST', '/api/issues/labels', fields),
  deleteIssueLabel: (name: string) => call<{ ok: boolean }>('DELETE', `/api/issues/labels/${encodeURIComponent(name)}`),
  /** Every open Linear issue, once (again: only the new ones). The person only. */
  /** Settings › To-dos › Import to-dos: per source the to-dos from it and its last runs. */
  importStatus: () => call<import('./TodoSettings.tsx').ImportStatus>('GET', '/api/issues/import'),
  importLinear: (teams?: string[]) => call<IssueImportResult>('POST', '/api/issues/import/linear', teams ? { teams } : {}),
  linearTeams: () => call<{ teams: { key: string; name: string }[]; own: boolean }>('GET', '/api/issues/import/linear'),
  githubRepos: () => call<{ repos: { name: string; private: boolean; open: number }[] }>('GET', '/api/issues/import/github'),
  importGithub: (repos: string[]) => call<IssueImportResult>('POST', '/api/issues/import/github', { repos }),
  previewCsv: (csv: string, name: string) => call<CsvPreview>('POST', '/api/issues/import/csv', { csv, name, preview: true }),
  importCsv: (csv: string, name: string) => call<IssueImportResult>('POST', '/api/issues/import/csv', { csv, name }),
  /** The WhatsApp chat with the agent (server/whatsapp.ts): state, the link's QR code or pairing code, who may write. */
  /** The assistant chat on every messenger (server/channels.ts): which messengers this server offers, which are linked. */
  chat: () => call<ChatSummary>('GET', '/api/chat'),
  /** One messenger besides WhatsApp (routes/channels.ts): state, keys, the link code, who may write. */
  channel: (id: ChannelId) => call<ChannelStatus>('GET', `/api/channels/${id}`),
  channelSetup: (id: ChannelId, body: Record<string, string>) => call<ChannelStatus>('POST', `/api/channels/${id}/setup`, body),
  channelLink: (id: ChannelId) => call<ChannelStatus>('POST', `/api/channels/${id}/link`),
  channelAllow: (id: ChannelId, ids: string[]) => call<ChannelStatus>('POST', `/api/channels/${id}/allow`, { ids }),
  channelUnlink: (id: ChannelId) => call<ChannelStatus>('POST', `/api/channels/${id}/unlink`),
  whatsapp: () => call<WhatsAppSummary>('GET', '/api/whatsapp'),
  whatsappStatus: () => call<WhatsAppStatus>('GET', '/api/whatsapp/status'),
  whatsappLink: (phone?: string) => call<WhatsAppStatus>('POST', '/api/whatsapp/link', { phone }),
  whatsappUnlink: () => call<WhatsAppStatus>('POST', '/api/whatsapp/unlink'),
  whatsappAllow: (numbers: string[]) => call<WhatsAppStatus>('POST', '/api/whatsapp/allow', { numbers }),
  whatsappInvite: (person: string) => call<{ code: string; until: number }>('POST', '/api/whatsapp/invite', { person }),
  whatsappNewChat: () => call<WhatsAppStatus>('POST', '/api/whatsapp/new'),
  rename: (id: string, title: string) => call('POST', `/api/tasks/${id}/rename`, { title }),
  command: (id: string, cmd: Command, card?: { askId: string; index: number }) =>
    call<{ terminalId?: string; mac?: 'running' | 'queued' }>('POST', `/api/tasks/${id}/command`, { ...cmd, ...card }),
  mac: () => call<MacPage>('GET', '/api/mac'),
  /** Website logins (server/routes/sitelogins.ts): the Mac's key state and the open requests (never a token). */
  siteLogins: () => call<SiteLoginsPage>('GET', '/api/site-logins'),
  /** A free vault from the browser: a read-only 1Password service-account token (checked on the server, stored
   *  service-only, never sent back). */
  siteLoginsAddFree: (name: string, token: string) => call<{ vault: { slug: string; name: string; tier: string; items: number | null } }>('POST', '/api/site-logins/vault', { name, account: '', tier: 'free', token }),
  /** A free Bitwarden/Vaultwarden or KeePassXC vault: the credential's fields, made into the manager's token on the server. */
  siteLoginsAddFreeOther: (manager: 'bitwarden' | 'keepassxc', name: string, account: string, fields: Record<string, string>) => call<{ vault: { slug: string; name: string; tier: string; items: number | null } }>('POST', '/api/site-logins/vault', { name, account, tier: 'free', manager, fields }),
  siteLoginsRemove: (slug: string) => call<{ ok: boolean }>('POST', '/api/site-logins/remove', { slug }),
  /** Taskdesk's own vaults (Settings › Passwords and keys). */
  passwords: () => call<PwPage>('GET', '/api/passwords'),
  /** The one-time switch of a computer to the bound key (web/bindswitch.ts); `available: false` without a server. */
  passwordSwitch: () => call<{ available?: false; phone?: boolean; viewer?: boolean; computers?: PwComputer[] }>('GET', '/api/passwords/switch'),
  /** The switch's last step: a notification on the person's phone that opens linking that computer again. */
  passwordSwitchPhone: (mac: string) => call<{ sent: number; phone: boolean }>('POST', '/api/passwords/switch-phone', { mac }),
  // Settings › Passwords and keys › Keys (server/routes/secrets.ts, docs/secrets.md): never a value but from reveal.
  secrets: () => call<SecretsPage>('GET', '/api/secrets'),
  secretsNeeds: () => call<SecretsNeeds>('GET', '/api/secrets/needs'),
  secretSet: (name: string, value: string, opts: { service?: string; title?: string; level?: SecretLevel } = {}) => call<{ ok: true; created: boolean; vault: string; level: SecretLevel }>('POST', '/api/secrets/set', { name, value, ...opts }),
  secretDelete: (name: string, service?: string) => call<{ ok: true }>('POST', '/api/secrets/delete', { name, service }),
  secretLevel: (name: string, level: SecretLevel, service?: string) => call<{ ok: true; vault: string; level: SecretLevel }>('POST', '/api/secrets/level', { name, service, level }),
  secretReveal: (name: string, service?: string) => call<{ value: string }>('POST', '/api/secrets/reveal', { name, service }),
  secretCheck: (name: string, service?: string) => call<{ ok: boolean | null; detail?: string }>('POST', '/api/secrets/check', { name, service }),
  secretTitle: (name: string, title: string, service?: string) => call<{ ok: true }>('POST', '/api/secrets/title', { name, service, title }),
  passwordItems: (slug: string) => call<{ items: PwItem[]; suggestions?: PwSplitSuggestion[] }>('GET', `/api/passwords/${encodeURIComponent(slug)}/items`),
  passwordVault: (name: string, level: PwLevel) => call<{ vault: { slug: string; name: string; level: PwLevel } }>('POST', '/api/passwords/vault', { name, level }),
  passwordLevel: (slug: string, level: PwLevel) => call<{ vault: { slug: string; level: PwLevel } }>('POST', '/api/passwords/level', { slug, level }),
  passwordRename: (slug: string, name: string) => call<{ vault: { slug: string; name: string; level: PwLevel } }>('POST', '/api/passwords/rename', { slug, name }),
  passwordDeleteVault: (slug: string) => call<{ ok: boolean }>('POST', '/api/passwords/delete-vault', { slug }),
  /** Adds an item (no id) or changes the given fields of one; a secret field set to "" is removed. */
  passwordItem: (slug: string, item: Record<string, unknown>) => call<{ item: { id: string; title: string } }>('POST', '/api/passwords/item', { slug, ...item }),
  passwordDeleteItem: (slug: string, id: string, archive = true) => call<{ ok: boolean }>('POST', '/api/passwords/delete-item', { slug, id, archive }),
  passwordRestoreItem: (slug: string, id: string) => call<{ ok: boolean }>('POST', '/api/passwords/restore-item', { slug, id }),
  passwordMove: (slug: string, id: string, to: string) => call<{ item: { id: string } }>('POST', '/api/passwords/move', { slug, id, to }),
  passwordMoveMany: (slug: string, ids: string[], target: { to: string } | { newVault: { name: string; level: 'approval' | 'never' } }) =>
    call<{ moved: number; missing: number; to: string; vault?: { slug: string; name: string; level: PwLevel } }>('POST', '/api/passwords/move-many', { slug, ids, ...target }),
  /** The secrets of a free vault's item: the person's own click only. */
  passwordReveal: (slug: string, id: string) => call<{ secrets: PwSecrets }>('POST', '/api/passwords/reveal', { slug, id }),
  /** The current one-time code of a free vault's login (the secret stays on the server). */
  passwordCode: (slug: string, id: string) => call<{ code: string; left: number; period: number }>('POST', '/api/passwords/code', { slug, id }),
  passwordPreview: (fileName: string, data: string, format?: string) => call<PwPreview>('POST', '/api/passwords/preview', { fileName, data, format }),
  passwordImport: (slug: string, fileName: string, data: string, format?: string) => call<{ added: number; updated: number; failed: number; skipped: number; suggestions?: PwSplitSuggestion[] }>('POST', '/api/passwords/import', { slug, fileName, data, format }),
  /** An export file on the person's paired computer (absolute or ~/ path; `mac`: which one, default the default one), read by Taskdesk itself: agents import without the file's secrets passing through their chat. */
  passwordPreviewFromComputer: (macPath: string, mac?: string, format?: string) => call<PwPreview>('POST', '/api/passwords/preview', { macPath, mac, format }),
  passwordImportFromComputer: (slug: string, macPath: string, mac?: string, format?: string) => call<{ added: number; updated: number; failed: number; skipped: number }>('POST', '/api/passwords/import', { slug, macPath, mac, format }),
  /** Import from your computer (server/routes/computerimport.ts): the person's own click only (403 for agents). */
  importComputer: () => call<ImportComputerState>('GET', '/api/import-computer'),
  claudeFromComputer: () => call<{ offer: ClaudeOffer | null; flow: ClaudeKeyView | null }>('GET', '/api/import-computer/claude'),
  claudeFromComputerStart: (mac?: string) => call<ClaudeKeyView>('POST', '/api/import-computer/claude', { mac }),
  claudeFromComputerCode: (id: string, code: string) => call<ClaudeKeyView>('POST', '/api/import-computer/claude/code', { id, code }),
  claudeFromComputerCancel: (id: string) => call<ClaudeKeyView>('POST', '/api/import-computer/claude/cancel', { id }),
  /** "Sign in on <computer>" (server/signinoncomputer.ts): the paired computer while it is online, else null. Server only. */
  signInComputer: () => call<{ computer: SignInComputer | null }>('GET', '/api/import-computer/signin'),
  /** Opens the sign-in page of Codex's or Antigravity's login terminal, or a new OpenRouter sign-in, in the computer's default browser. */
  signInOnComputer: (body: { provider: 'codex' | 'antigravity' | 'openrouter'; terminalId?: string; providerId?: string; mac?: string }) => call<{ computer: string; code: string | null }>('POST', '/api/import-computer/signin', body),
  importComputerScan: (mac?: string, passwords?: boolean) => call<ImportScan>('POST', '/api/import-computer/scan', { mac, ...(passwords ? { passwords: true } : {}) }),
  importComputerRun: (parts: ImportPartId[], passwords?: { path: string; vault: string }, mac?: string) => call<{ results: ImportResult[]; summary: string; computer: ImportComputerInfo }>('POST', '/api/import-computer/run', { parts, passwords, mac }),
  /** Opens the import list (Settings › Import from your computer) in the person's open windows. Agents may call it (the setup checklist's `import` item); the import itself stays the person's click. Server only. */
  openImportComputer: () => call<{ ok: boolean; note: string }>('POST', '/api/import-computer/open', {}),
  passwordCopy: (from: string, to: string, sync: boolean) => call<{ added: number; updated: number; failed: number }>('POST', '/api/passwords/copy', { from, to, sync }),
  passwordStopSync: (slug: string) => call<{ ok: boolean }>('POST', '/api/passwords/stop-sync', { slug }),
  passwordGenerate: (length = 24) => call<{ password: string }>('POST', '/api/passwords/generate', { length }),
  /** The GitHub sign-in (device code) in a terminal, as the person; `star`: star Taskdesk with that login once it worked
   *  (the tickbox next to the button, `StarTick`). */
  githubLogin: (star = false, openInBrowser = true) => {
    // The terminal may run on a server without a browser: open the code page in the person's own browser right here,
    // in the click (so no popup blocker), and the code itself is in the terminal.
    if (openInBrowser && typeof window !== 'undefined') window.open('https://github.com/login/device', '_blank', 'noopener');
    return call<{ terminalId: string }>('POST', '/api/github/login', { star });
  },
  /** The GitHub App the sign-in uses: Taskdesk Agents, or the person's own (Settings › Connectors › GitHub). */
  githubApp: () => call<GithubAppState>('GET', '/api/github/app'),
  /** Uses the person's own GitHub App (`null`: back to Taskdesk Agents); another app signs them out (`signedOut`). */
  setGithubApp: (app: { slug: string; clientId: string } | null) => call<GithubAppState>('POST', '/api/github/app', app ?? { reset: true }),
  /** Signs the person out of GitHub (gh and the app's token); the person's own click, refused for agents. */
  githubLogout: () => call<{ signedOut: boolean; login: string | null; left: string[] }>('POST', '/api/github/logout', {}),
  /** Removes one computer (its key; none: the one of the phone's pairing): its copies go, the other devices keep theirs. */
  siteLoginsRemoveMac: (publicKey?: string) => call<{ ok: boolean }>('POST', '/api/site-logins/mac/remove', publicKey ? { publicKey } : {}),
  /** Sets up a computer for the vaults (`mac`: which one; its own key); the person's own click. */
  computerSetUp: (replace = false, mac?: string | null) => call<{ ok: boolean; host: string }>('POST', '/api/site-logins/computer', { replace, ...(mac ? { mac } : {}) }),
  /** Gives the linked phone a computer's vaults now (the person says yes on that computer). */
  computerShare: (mac?: string | null) => call<{ ok: boolean; shared: number; error?: string }>('POST', '/api/site-logins/computer/share', mac ? { mac } : {}),
  /** Shows an open login request in the Mac's Touch ID dialog again. */
  siteLoginsAskMac: (id: string) => call<{ ok: boolean }>('POST', '/api/site-logins/ask-mac', { id }),
  /** Asks the Mac to read its item vaults' lists now (a login added in 1Password since its last sync). */
  siteLoginsSync: (vault?: string) => call<{ asked: string[]; mac: boolean }>('POST', '/api/site-logins/sync', vault ? { vault } : {}),
  siteLoginsDeny: (id: string) => call<{ ok: boolean }>('POST', '/api/site-logins/deny', { id }),
  siteLoginsAskPhone: (id: string) => call<{ ok: boolean; sent: number }>('POST', '/api/site-logins/ask-phone', { id }),
  /** What the person approved that still runs (server/liveaccess.ts): protected accounts, website logins, the computer. */
  approvalsLive: () => call<{ live: LiveAccess[] }>('GET', '/api/approvals/live'),
  /** End now: ends one live access (only the person's own click; agents are refused). */
  approvalsEnd: (kind: LiveAccess['kind'], id: string) => call<{ ok: boolean; live: LiveAccess[] }>('POST', '/api/approvals/end', { kind, id }),
  macPairing: (allow: boolean, mac?: string) => call<MacPage>('POST', '/api/mac/pairing', { allow, ...(mac ? { mac } : {}) }),
  macUnpair: (mac?: string) => call<MacPage>('POST', '/api/mac/unpair', mac ? { mac } : {}),
  macForgetRefused: (mac: string) => call<MacPage>('POST', '/api/mac/refused/forget', { mac }),
  macPrimary: (mac: string) => call<MacPage>('POST', '/api/mac/primary', { mac }),
  macAuto: (on: boolean) => call<MacAuto>('POST', '/api/mac/auto', { on }),
  /** "I'm closing my computer": every task there moves to the server (server/closing.ts). */
  macClosing: () => call<{ moving: number; working: number }>('POST', '/api/mac/closing', {}),
  /** The Computer guard on or off: the Mac asks for Touch ID and decides; this waits for the person there. */
  /** Mac mode: Cua Driver's own macOS permissions (read-only), and its guide that walks through both switches. */
  macPermissions: () => call<CuaPermissions>('GET', '/api/mac-permissions'),
  cuaGrant: () => call<CuaPermissions>('POST', '/api/mac-permissions/cua', {}),
  macGuard: (on: boolean) => call<{ ok: boolean; guard: MacGuardState | null }>('POST', '/api/mac/guard', { on }),
  /** Forget the paired iPhone on the Mac (Touch ID there). */
  macGuardWindow: (minutes: number) => call<{ ok: boolean; guard: MacGuardState | null }>('POST', '/api/mac/guard/window', { minutes }),
  macGuardForget: () => call<{ ok: boolean; guard: MacGuardState | null }>('POST', '/api/mac/guard/forget', {}),
  terminal: (id: string) => call<{ terminalId: string }>('POST', `/api/tasks/${id}/terminal`, {}),
  setup: () => call<SetupInfo>('GET', '/api/setup'),
  /** The setup checklist (server/setupitems.ts). The setup agent ticks an item with `setupItem(id, "done")` after its check. */
  setupItems: () => call<SetupChecklist>('GET', '/api/setup-items'),
  setupItem: (id: string, action: SetupAction, note?: string) => call<SetupChecklist>('POST', `/api/setup-items/${id}`, { action, ...(note ? { note } : {}) }),
  /** "Set up the rest with the agent" (no ids: every open, not skipped item) or "Let the agent do it" (one id). */
  /** The welcome tour's state on the server (server/onboarding.ts): steps open/done/skipped, by person or agent. */
  onboarding: () => call<OnboardingState>('GET', '/api/onboarding'),
  /** Done, skip or reopen one step of the welcome tour (its effect runs on the server); `finish` ends the tour. */
  onboardingStep: (step: string, action: 'done' | 'skip' | 'reopen', value?: unknown) => call<OnboardingState>('POST', '/api/onboarding', { step, action, ...(value !== undefined ? { value } : {}) }),
  onboardingFinish: (then: 'agent' | 'none') => call<OnboardingState>('POST', '/api/onboarding', { action: 'finish', then }),
  onboardingSteps: (steps: string[]) => call<OnboardingState>('POST', '/api/onboarding', { action: 'steps', steps }),
  setupAgent: (ids?: string[]) => call<Task>('POST', '/api/setup-items/agent', ids ? { ids } : {}),
  /** Opens "Create my server" in the person's open desktop app (the setup agent's `place` step), optionally with a
   *  provider (hetzner, digitalocean, vultr, linode, hostinger) and size (small, rec, team) picked ahead. 409 when no
   *  desktop app window is open: then walk the person through docs/deploy.md (Make a setup token) instead. */
  openCreateServer: (provider?: string, size?: string) => call<{ ok: boolean; preset: { provider?: string; size?: string }; note: string }>('POST', '/api/setup/create-server', { provider, size }),
  settings: () => call<Settings>('GET', '/api/settings'),
  /** The app reports the person's time zone (server/cronzone.ts): their scheduled jobs run on its wall clock. */
  setTimeZone: (timeZone: string) => call<Settings>('POST', '/api/settings', { timeZone }),
  /** The GitHub star prompt (StarPrompt.tsx): done = the person starred or closed it before. */
  githubStar: () => call<{ repo: string; done: 'dismissed' | 'starred' | null; starred: boolean }>('GET', '/api/github-star'),
  githubStarNow: () => call<{ ok: boolean; repo: string }>('POST', '/api/github-star', { action: 'star' }),
  githubStarDismiss: () => call<{ ok: boolean }>('POST', '/api/github-star', { action: 'dismiss' }),
  awake: () => call<AwakeStatus>('GET', '/api/awake'),
  system: () => call<SystemStatus>('GET', '/api/system'),
  fixSystem: () => call<Task>('POST', '/api/system/fix'),
  loadHistory: (days: number, machine: 'server' | 'computer' = 'server') => call<LoadHistory>('GET', `/api/system/history?days=${days}${machine === 'computer' ? '&machine=computer' : ''}`),
  /** Working tasks in their own tab (each person's own, every device; off = one Active tab). Returns the new state. */
  /** The person's favorite models (the model picker's stars), the whole list in order. `was`: the list before, only for
   *  Undo (undoapi.ts). */
  /** Keybindings (Settings › Keybindings, web/keymap.ts): every action with its default and its keys now. Agents change a
   *  key for the person with setKeybinding: keys like "⇧⌘J" or "G X" (the Mac's symbols), "" for no key, null for the default. */
  keybindings: () => call<KeybindingList>('GET', '/api/keybindings'),
  setKeybinding: (id: string, keys: string | null) => call<KeybindingList>('POST', '/api/keybindings', { id, keys }),
  resetKeybindings: () => call<KeybindingList>('POST', '/api/keybindings', { reset: true }),
  setFavorites: (favorites: Favorite[], _was?: Favorite[]) => call<{ favorites: Favorite[] }>('POST', '/api/settings/favorites', { favorites }),
  setWorkingChip: (on: boolean) => call<{ on: boolean }>('POST', '/api/settings/working-chip', { on }).then((r) => r.on),
  /** Web Push of this browser (server/webpush.ts): the server's VAPID key, and whether this endpoint is subscribed. */
  webPush: (endpoint?: string) => call<{ publicKey: string | null; endpoint?: boolean; off?: string[] }>('GET', `/api/webpush${endpoint ? `?endpoint=${encodeURIComponent(endpoint)}` : ''}`),
  webPushSubscribe: (subscription: PushSubscriptionJSON, name: string, off?: string[]) => call<{ ok: true }>('POST', '/api/webpush', { subscription, name, ...(off ? { off } : {}) }),
  /** The kinds of notifications this browser does not want (Settings › Notifications › What reaches this device). */
  webPushKinds: (endpoint: string, off: string[]) => call<{ ok: true; off: string[] }>('POST', '/api/webpush/kinds', { endpoint, off }),
  webPushRemove: (endpoint: string) => call<{ ok: true }>('POST', '/api/webpush/remove', { endpoint }),
  webPushTest: (endpoint: string) => call<{ ok: boolean; status: number }>('POST', '/api/webpush/test', { endpoint }),
  saveSettings: (body: { agentTodos?: AgentTodos; defaultFolder?: string | null; name?: string; onboarded?: boolean; keepAwake?: boolean; awakeServer?: boolean; awakeComputerUse?: boolean; onlyMine?: boolean; sameTask?: boolean; quietFyi?: boolean; smartOrder?: boolean; namesInAppLanguage?: boolean; bringToFront?: boolean; routeMode?: RouteMode; bots?: boolean; appsBoxClosed?: boolean; voice?: boolean; useMac?: UseMac; macTasks?: number | null; captchaOnComputer?: boolean; memory?: MemoryMode; language?: Language; fullContext?: boolean; sidebar?: Sidebar; features?: FeatureSettings; fallback?: Partial<Fallback>; doneWindow?: DoneWindow; todoStyle?: TodoStyle; chatSteps?: ChatSteps | null }) => call<Settings>('POST', '/api/settings', body),  /** Taskdesk memory (server/memory.ts, docs/memory.md): the person's one store every engine shares. */
  memory: () => call<MemoryState>('GET', '/api/memory'),
  /** "Bring in sessions" (server/sessionimport.ts): the person's sessions from outside Taskdesk, and taking them over. */
  sessionSources: () => call<{ sources: SessionSource[] }>('GET', '/api/session-import'),
  importSessions: (picks: SessionPick[]) => call<{ imported: { id: string; taskId: string }[]; failed: { id: string; error: string }[] }>('POST', '/api/session-import', { picks }),
  memoryNote: (name: string) => call<MemoryNote>('GET', `/api/memory/notes/${encodeURIComponent(name)}`),
  memorySearch: (q: string) => call<MemoryHit[]>('GET', `/api/memory/search?q=${encodeURIComponent(q)}`),
  saveMemoryNote: (note: { name?: string; title?: string; type: MemoryType; description: string; body: string; why?: string; project?: string | null; new?: boolean }) => call<{ name: string; created: boolean }>('POST', '/api/memory/notes', note),
  forgetMemoryNote: (name: string) => call<{ name: string }>('DELETE', `/api/memory/notes/${encodeURIComponent(name)}`),
  restoreMemoryNote: (name: string) => call<{ name: string }>('POST', `/api/memory/notes/${encodeURIComponent(name)}/restore`),
  importMemory: () => call<{ imported: string[]; updated: string[]; skipped: number; from: string[] }>('POST', '/api/memory/import'),
  reindexMemory: () => call<{ index: string }>('POST', '/api/memory/reindex'),
  /** The person's messages of the day across their tasks (the nightly curator reads them). */
  memoryDay: (since?: number) => call<{ since: number; messages: number; tasks: { id: string; title: string; folder: string; chat?: boolean; messages: { at: number; text: string; before?: string }[] }[] }>('GET', `/api/memory/day${since ? `?since=${since}` : ''}`),
  connectors: () => call<ConnectorSettings>('GET', '/api/connectors'),
  saveConnectors: (body: { rules: McpRule[]; default: string[] | null }) => call<ConnectorSettings>('POST', '/api/connectors', body),
  /** A terminal on the machine the service runs on; claude: Claude Code in it (for /mcp sign-ins). */
  openTerminal: (cwd: string, claude = false) => call<{ terminalId: string }>('POST', '/api/terminal', { cwd, claude }),
  /** Server mode: open the localhost address a browser sign-in ended on, here on the server. */
  oauthCallback: (url: string) => call<{ ok: boolean; message: string }>('POST', '/api/oauth-callback', { url }),
  openClaude: (id: string) => call<{ terminalId: string }>('POST', `/api/tasks/${id}/open-claude`, {}),
  /** Server mode: the server browser and a one-time ticket for its live view. */
  browser: () => call<BrowserStatus>('GET', '/api/browser'),
  /** Server mode: where the server browser's sites go (the default exit, named exits such as "careful", moved sites). */
  browserRoutes: () => call<{ defaultExit: string; exits: string[]; sites: Record<string, string>; careful: string[] }>('GET', '/api/browser/routes'),
  /** Server mode: move a site to a named exit ("careful": residential IP and paced agents), or back with exit "default". Restarts the caller's server browser (tabs come back). */
  browserRoute: (site: string, exit: string) => call<{ defaultExit: string; exits: string[]; sites: Record<string, string>; careful: string[]; applied: boolean; note: string }>('POST', '/api/browser/routes', { site, exit }),
  /** Server mode: the home IP (server/homeip.ts): a residential proxy as the careful exit, the recommended sites on it. */
  homeIp: () => call<HomeIpStatus>('GET', '/api/browser/home-ip'),
  /** Server mode, admins: set it up (the proxy with its login, the person's own hand), remove it, Every site, one site on or off. */
  setHomeIp: (body: { upstream: string } | { remove: true } | { always: boolean } | { site: string; on: boolean }) => call<HomeIpStatus & { ip?: string; added?: number }>('POST', '/api/browser/home-ip', body),
  /** Server mode: sensitive sites (production dashboards) whose sign-ins are wiped after use (always on). */
  sensitiveSites: () => call<SensitiveSites>('GET', '/api/browser/sensitive'),
  /** Server mode: change the list (admins). */
  setSensitiveSites: (body: { sites: string[] }) => call<SensitiveSites>('POST', '/api/browser/sensitive', body),
  browserTicket: (profile: string, url?: string) => call<{ ticket: string; path: string }>('POST', '/api/browser/ticket', { profile, url }),
  /** Server mode: built-in Chrome extension bridge (all tabs of the person's Chrome via browser_mac). */
  chromeBridge: () => call<ChromeBridgeStatus>('GET', '/api/chromebridge'),
  chromeBridgeInstall: (body: { openChrome?: boolean; mac?: string } = {}) => call<{ ok: boolean; dir: string; openedChrome: boolean; hasChrome: boolean; reloaded: boolean; status: ChromeBridgeStatus }>('POST', '/api/chromebridge/install', body),
  chromeBridgeReload: () => call<{ ok: boolean }>('POST', '/api/chromebridge/reload'),
  chromeBridgeCode: () => call<ChromeBridgeOffer>('POST', '/api/chromebridge/code'),
  chromeBridgeRotate: () => call<{ ok: boolean; status: ChromeBridgeStatus }>('POST', '/api/chromebridge/rotate'),
  chromeBridgeDownload: async () => {
    const res = await fetch('/api/chromebridge/download', { headers: { 'x-taskdesk': '1' } });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error ?? tr('Download failed (HTTP {status})', { status: res.status }));
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'taskdesk-chrome-extension.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5_000);
  },
  /** Mac mode: the Taskdesk Chrome profile. */
  macBrowser: () => call<MacBrowserStatus>('GET', '/api/macbrowser'),
  macBrowserSettings: (body: { server?: string; ssh?: string; passkeyProfile?: string; passkeySites?: string[]; passkeyRelayPort?: number }) => call<MacBrowserStatus>('POST', '/api/macbrowser/settings', body),
  macBrowserOpen: (url?: string) => call<MacBrowserStatus>('POST', '/api/macbrowser/open', { url }),
  macBrowserSites: () => call<{ running: boolean; sites: SiteInfo[] }>('GET', '/api/macbrowser/sites'),
  macBrowserPreview: (site: string) => call<{ site: string; blocked: string | null; cookies: { name: string; domain: string; httpOnly: boolean }[] }>('GET', `/api/macbrowser/preview?site=${encodeURIComponent(site)}`),
  macBrowserSend: (site: string) => call<{ site: string; cookies: number; storage: number; check: { finalUrl: string; signedOut: boolean } | null }>('POST', '/api/macbrowser/send', { site }),
  macBrowserShare: (on: boolean) => call<MacBrowserStatus>('POST', '/api/macbrowser/share', { on }),
  /** Who I am; multiplayer: the people of this server too. */
  me: () => call<import('./team.ts').Me>('GET', '/api/me'),
  /** The person's own profile picture on a shared server (server/avatars.ts). */
  profilePicture: () => call<ProfilePicture>('GET', '/api/profile-picture'),
  setProfilePicture: (body: { data: string } | { mode: 'sso' }) => call<ProfilePicture>('POST', '/api/profile-picture', body),
  // Multiplayer: my own connectors and keys (my taskdesk on the server).
  kitConnectors: () => call<{ connectors: KitConnector[] }>('GET', '/api/connectors/list'),
  kitSearch: (q: string) => call<{ results: KitSearchHit[] }>('GET', `/api/connectors/search?q=${encodeURIComponent(q)}`),
  kitAdd: (input: string, name?: string) => call<{ ok: boolean; output: string; connectors: KitConnector[] }>('POST', '/api/connectors/add', { input, ...(name ? { name } : {}) }),
  kitRemove: (name: string) => call<{ ok: boolean; connectors: KitConnector[] }>('POST', '/api/connectors/remove', { name }),
  kitLogin: (name: string, redirect?: string) => call<{ url: string; expiresAt?: string; loopback?: boolean }>('POST', '/api/connectors/login', { name, ...(redirect ? { redirect } : {}) }),
  keys: () => call<KitKeys>('GET', '/api/connectors/keys'),
  setKey: (name: string, value: string) => call<KitKeys & { ok: boolean }>('POST', '/api/connectors/keys', { name, value }),
  deleteKey: (name: string) => call<KitKeys & { ok: boolean }>('DELETE', `/api/connectors/keys/${encodeURIComponent(name)}`),
  // The phone app's pairing link (iPhone and Android) for me (my own token): a QR code in ⇧I. Never stored or logged.
  // `mesh`: the server runs the Taskdesk network; then `url` is there only when Tailscale runs too (PairPhone.tsx).
  mobilePair: () => call<{ url?: string; host?: string; port?: number; mesh?: boolean }>('GET', '/api/mobile/pair'),
  // The Taskdesk network (server/mesh.ts): my devices, and a one-time invite link for a new one (the person only).
  mesh: () => call<{ on: boolean; control: string | null; devices: MeshDevice[] }>('GET', '/api/mesh'),
  meshJoin: (kind: 'desktop' | 'phone') => call<{ code: string; control: string; target: string; expires: string; short?: { address: string; code: string }; shortPort?: number }>('POST', '/api/mesh/join', { kind }),
  /** The typed phone code goes (the box that showed it closed). */
  meshJoinDrop: () => call<{ ok: boolean }>('DELETE', '/api/mesh/join'),
  // Adding people to a shared server (server/addperson.ts): an admin's own click; root does it (scripts/server/people-request.sh).
  peopleAdmin: () => call<PeopleAdmin>('GET', '/api/people-admin'),
  addPerson: (body: { name: string; login?: string; admin?: boolean }) => call<{ rid: string; id: string }>('POST', '/api/people-admin', body),
  setPersonAdmin: (id: string, admin: boolean) => call<{ id: string; admin: boolean }>('POST', `/api/people-admin/${encodeURIComponent(id)}`, { admin }),
  removePerson: (id: string) => call<PersonRemoved>('DELETE', `/api/people-admin/${encodeURIComponent(id)}`),
  /** A new invite link for a person who has not joined yet (Taskdesk network servers). */
  newInvite: (id: string) => call<{ code: string; expires: number }>('POST', `/api/people-admin/${encodeURIComponent(id)}/invite`),
  meshRemove: (id: string) => call<{ ok: boolean }>('DELETE', `/api/mesh/devices/${encodeURIComponent(id)}`),
  meshShares: () => call<{ shares: MeshShare[] }>('GET', '/api/mesh/shares'),
  createMeshShare: (body: { port: number; label?: string; people?: string[] }) => call<{ share: MeshShare; path: string; link: string }>('POST', '/api/mesh/shares', body),
  deleteMeshShare: (id: string) => call<{ ok: boolean }>('DELETE', `/api/mesh/shares/${encodeURIComponent(id)}`),
  // Published pages (server/publish.ts, like Conductor's Publish): a widget page made public by the person's click.
  published: (taskId: string) => call<{ available: boolean; pages: PublishedPage[] }>('GET', `/api/tasks/${taskId}/published`),
  publish: (taskId: string, event: string) => call<PublishedPage & { version: number; added: boolean }>('POST', `/api/tasks/${taskId}/publish`, { event }),
  /** A widget page's preview address (server/widgetpreview.ts), for its Open in the local browser button. */
  widgetLocalBrowser: (taskId: string, event: string) => call<{ url: string }>('POST', `/api/tasks/${taskId}/widget-local-browser`, { event }),
  unpublish: (key: string) => call<{ ok: boolean }>('DELETE', `/api/published/${encodeURIComponent(key)}`),
  // Multiplayer: my logins (connector sign-ins and stored keys, names only) from any device.
  logins: () => call<LoginsPage>('GET', '/api/logins'),
  loginsSummary: () => call<{ broken: number; at: string }>('GET', '/api/logins/summary'),
  // redirect: the desktop app's own loopback listener, used only when the server has no public name (loopback: true).
  loginAgain: (name: string, redirect?: string) => call<{ url: string; expiresAt?: string; loopback?: boolean }>('POST', '/api/logins/login', { name, ...(redirect ? { redirect } : {}) }),
  checkLogin: (target: { connector: string } | { service: string; name: string }) => call<LoginsPage & { result: { ok: boolean | null; error?: string; detail?: string } }>('POST', '/api/logins/check', target),
  replaceSecret: (service: string, name: string, value: string) => call<LoginsPage & { ok: boolean; result?: { ok: boolean | null; detail: string } }>('POST', '/api/logins/secret', { service, name, value }),
  /** A Microsoft account's sign-in on the server: a device code the server gets (a phone-held one moves first). */
  loginDevice: (name: string) => call<{ terminalId: string }>('POST', '/api/logins/device', { name }),
  /** That Microsoft sign-in's code and Microsoft's page while it waits, then done (server/msdevice.ts). */
  loginDeviceState: (id: string) => call<{ code: string | null; url: string; done: boolean; ok: boolean; error?: string }>('GET', `/api/logins/device/${encodeURIComponent(id)}`),
  setConnectorLevel: (name: string, level: ConnectorLevel) => call<LoginsPage & { ok: boolean; pending?: boolean }>('POST', '/api/logins/level', { name, level }),
  // Multiplayer: Claude accounts with owners and sharing.
  teamAccounts: (refresh = false) => list<TeamAccount>(refresh ? '/api/accounts?refresh=1' : '/api/accounts', 'account list'),
  accountOrder: (order: string[]) => call<{ ok: boolean; order: string[] }>('POST', '/api/accounts/order', { order }),
  accountSharing: (id: string, change: { owner?: string; sharedWith?: string[] }) => call<{ ok: boolean; sharedWith: string[] }>('POST', `/api/accounts/${encodeURIComponent(id)}/sharing`, change),
  /** Sign the account in again by itself (server/relogin.ts): a run in the person's "Claude account re-login" task. */
  accountRelogin: (id: string) => call<{ ok: boolean; taskId: string }>('POST', `/api/accounts/${encodeURIComponent(id)}/relogin`, {}),
  accountRemove: (id: string) => call<{ ok: boolean }>('POST', `/api/accounts/${encodeURIComponent(id)}/delete`, {}),
  accountCap: (id: string, cap: UsageCap) => call<{ ok: boolean; cap: UsageCap | null; resumed: number }>('POST', `/api/accounts/${encodeURIComponent(id)}/cap`, cap),
  accountCheck: (id: string) => call<{ ok: boolean; resumed: number }>('POST', `/api/accounts/${encodeURIComponent(id)}/check`, {}),
  addAccount: (body: { email?: string; account?: string; connectors?: boolean }) => call<AddFlow>('POST', '/api/accounts/add', body),
  addAccountStatus: (id: string) => call<AddFlow>('POST', `/api/accounts/add/${encodeURIComponent(id)}`, {}),
  addAccountCode: (id: string, code: string) => call<AddFlow>('POST', `/api/accounts/add/${encodeURIComponent(id)}/code`, { code }),
  addAccountCancel: (id: string) => call<unknown>('POST', `/api/accounts/add/${encodeURIComponent(id)}/cancel`, {}),
  // Incoming webhooks (server/routes/webhooks.ts): per-person secret URLs that start or reply to tasks.
  webhooks: () => call<{ webhooks: WebhookItem[]; baseUrl: string; basePublic?: boolean }>('GET', '/api/webhooks'),
  createWebhook: (body: { name: string; cwd?: string; allowReply?: boolean }) => call<{ webhook: WebhookItem; token: string; url: string; public?: boolean }>('POST', '/api/webhooks', body),
  updateWebhook: (id: string, body: { allowReply: boolean }) => call<{ webhook: WebhookItem }>('PATCH', `/api/webhooks/${encodeURIComponent(id)}`, body),
  revokeWebhook: (id: string) => call<{ ok: boolean }>('DELETE', `/api/webhooks/${encodeURIComponent(id)}`),
};

/** The api with an undo step for each change that has none at the place of the click (undoapi.ts). */
export const api: typeof rawApi = withUndo(rawApi);
/** The calls without the undo wrapper: for inverses and background work. */
export const plainApi = rawApi;

export type KitConnector = {
  name: string;
  type?: string;
  kind: 'local' | 'key' | 'login' | 'open';
  state: 'registered' | 'not registered' | 'waiting';
  waitsFor: string[];
  describe?: string;
  email?: string;
  protected?: boolean;
  /** Level "Never for agents" (server/kit.ts). */
  off?: boolean;
  /** Level "Asks you": tasks get it only after the person approves on the phone (server/kit.ts). */
  asks?: boolean;
  signedIn?: boolean;
  expiresAt?: string;
  renews?: boolean;
  refreshedAt?: string;
};
export type KitSearchHit = { id: string; trust: string; how: string; title: string; description: string };
export type KitKeys = { backend: string; names: string[] };
export type LoginState = 'ok' | 'error' | 'expired' | 'needs-login';
export type LoginConnector = { name: string; kind: string; state: LoginState; error?: string; errorAt?: string; expiresAt?: string; refreshedAt?: string; canLogin: boolean; group?: LoginGroup; keys?: string[]; email?: string; maxAgeDays?: number; provider?: string; /** "Sign in again on the server" goes with a code (a Microsoft account) */ codeLogin?: boolean; level?: ConnectorLevel; levels?: ConnectorLevel[]; /** why a level is not offered (no device for “Asks you”) */ levelWhy?: string; /** its sign-in is sealed to your devices (server/connseal.ts) */ sealed?: boolean; /** back to “Fills at once” waits for your approval on a device */ unsealing?: boolean };
/** A connector's level, the same three as passwords and secrets (server/logins.ts `levelOf`). */
export type ConnectorLevel = 'free' | 'approval' | 'never';
/** How a connector signs in (server/logins.ts `groupOf`). */
export type LoginGroup = 'login' | 'key' | 'account' | 'protected' | 'server';
export type SecretLevel = 'free' | 'approval' | 'never';
/** What uses a secret (server/secretusage.ts): `to` is the Settings section that uses it. */
export type SecretUse = { kind: 'connector' | 'provider' | 'voice' | 'messenger' | 'agent'; label: string; to: string; id?: string };
/** One secret of Settings › Passwords and keys › Keys (server/routes/secrets.ts SecretRow); `missing`: a connector waits for it. */
export type SecretRow = {
  id: string;
  name: string;
  service: string;
  title: string;
  level: SecretLevel | null;
  vault: string | null;
  vaultName: string | null;
  missing?: true;
  updatedAt?: number;
  createdAt?: number;
  check?: { ok: boolean | null; at: number; detail?: string };
  lastUse?: { at: number; by: string; task?: string; taskTitle?: string };
  usedBy: SecretUse[];
  checkable: boolean;
  /** The move found another value for it in an older store (`from`): the person picks one; a new value settles it. */
  conflict?: { at: number; from: string };
  serverCannot?: true;
  from?: string;
};
export type SecretsPage = { secrets: SecretRow[]; vaults: { slug: string; name: string; level: SecretLevel }[]; devices: boolean; move: { at: number; done: boolean; added: number; kept: number; failed: { name: string; error: string }[]; error?: string } | null };
/** `secrets`: the Secrets page's own "Needs you"; `total`: the shared count, a connector's missing key once. */
export type SecretsNeeds = { secrets: number; connectors: number; total: number };
export type LoginSecret = { service: string; name: string; level?: SecretLevel; updatedAt?: string; checkable?: boolean; check?: { ok: boolean | null; at: string; detail?: string } };
export type LoginsPage = { available: boolean; connectors: LoginConnector[]; secrets: LoginSecret[]; broken: { kind: 'connector' | 'secret'; id: string; name: string; reason: string }[]; at?: string; signinAddress?: { url: string | null; reachedAt: number | null; problem: string | null } };
export type UsageShare = { id: string; label: string; cost: number; share: number; calls: number };
/** Update channels (server/serverupdate.ts `Channel`): releases, betas and releases, every merge. */
export type UpdateChannel = 'stable' | 'beta' | 'edge';
/** GET /api/server-update (server/serverupdate.ts). */
/** GET /api/server-dictation (server/serverdictation.ts). */
export type ServerDictationState = { installed: boolean; local?: boolean; off?: boolean; state?: "running" | "done" | "failed"; message?: string; at?: number; pending?: boolean; admin?: boolean };
export type ServerUpdate = {
  installed: boolean;
  admin?: boolean;
  running?: string;
  channel?: UpdateChannel;
  auto?: boolean;
  state?: 'current' | 'updated' | 'waiting' | 'updating' | 'failed' | 'off';
  message?: string;
  checkedAt?: number;
  updatedAt?: number;
  pending?: boolean;
  /** While it waits: the working tasks, and when it updates anyway (ms). */
  working?: number;
  waitUntil?: number;
  /** For everyone but an admin: who the admins are (they change channel and automatic updates). */
  admins?: string[];
  version?: VersionInfo;
};
/** The running code and how far it is behind (server/serverversion.ts `VersionInfo`). */
export type VersionInfo = {
  /** The Taskdesk version (package.json), the same name on every platform (docs/RELEASING.md, "Version names"). */
  version?: string;
  commit?: string;
  at?: number;
  behind?: { commits: number; days: number; latest: string; stale: boolean; checkedAt: number };
};

/** The vendors whose subscriptions the Usage page counts (server/fees.ts). */
export type UsageVendor = 'claude' | 'openai' | 'google';
export type UsagePlanList = { list: { id: string; name: string; monthly: number }[]; fetched: number | null; error: string | null; source: string; stale?: boolean };

/** One provider of Settings › AI cost (server/usagelog.ts `ProviderCost`): `cost` = `subscriptions` + `perUse`;
 *  `value`: its calls at API prices; `share`: of what was paid in total. */
export type UsageProvider = { kind: string; label: string; paidAs: 'subscription' | 'perUse' | 'mixed' | 'local'; cost: number; perUse: number; subscriptions: number; share: number; calls: number; value: number };

export type UsageBreakdown = {
  perDay: { day: string; cost: number; byProvider: Record<string, number>; /** the same work per person (servers before 2026-12-14 send none) */ byPerson?: Record<string, number>; /** each person's tokens that day */ tokensByPerson?: Record<string, number> }[];
  perPerson: { id: string; label: string; cost: number; share: number; /** all their tokens in the period */ tokens?: number }[];
  perTask: { id: string; label: string; person?: string; cost: number; share: number }[];
  work: number;
};

/** GET /api/usage (server/usagelog.ts `UsageSummary` and `CostSplit`). */
export type UsageSummary = UsageBreakdown & {
  from: number;
  to: number;
  days: number;
  scope: 'all' | 'mine';
  /** `paid`: what was really paid in the days shown, `perUse` (calls paid per use) + `subscriptions` (the accounts' monthly
   *  fees, spread over the days); `cost`: the list price of all calls. */
  total: { cost: number; paid: number; perUse: number; subscriptions: number; calls: number; tokens?: number };
  antigravity?: { turns: number; tokens: number };
  /** The Claude accounts: their plan (`api`: Anthropic said so; `manual`: picked by hand, maybe out of date), its list
   *  price a month (null: unknown) and the part in the days shown. */
  fees: { id: string; vendor?: UsageVendor; label: string; owner?: string; plan: string | null; planName: string | null; source: 'api' | 'manual' | null; setAt?: number; setBy?: string; monthly: number | null; inPeriod: number }[];
  feesEditable: boolean;
  /** Each vendor's plan prices from its own public source; `error` when they can't be read (its subscriptions count
   *  nothing then). */
  plans: Record<UsageVendor, UsagePlanList>;
  providers: UsageProvider[];
  actual?: UsageBreakdown;
  plansPending?: boolean;
  /** The vendors whose plans are still being read (server/routes/usage.ts plansLoading): their subscriptions are
   *  missing from this answer, so the page shows their costs, the totals and the paid splits as loading. */
  plansLoading?: UsageVendor[];
  /** ACP agents (Kiro, Cursor, …) tasks ran on in the period: they report no usage, so they are not counted. */
  otherAgents: string[];
};
export type UsageCap = { fiveHour?: number | null; sevenDay?: number | null };
export type TeamAccount = Account & {
  id: string;
  label: string;
  /** What to show: the account's email address once known, else its label. */
  name: string;
  /** A person id or 'company'. */
  owner: string;
  /** Person ids, or '*' for everyone. */
  sharedWith: string[];
  mayUse: boolean;
  /** Its place in my order (0 = my tasks try it first); null when my tasks do not use it. */
  rank: number | null;
  hasToken: boolean;
  importedFromEnv: boolean;
  /** A full login of its owner: their tasks get their claude.ai connectors. */
  connectors?: boolean;
  /** What decides whether tasks use it. */
  state?: 'ok' | 'limited' | 'capped' | 'problem' | 'rejected' | 'no-token';
  /** Its usage cap per window (%): tasks stop using it there; null: none. */
  cap?: UsageCap | null;
  /** Past its cap now: which window and until when (ms). */
  capped?: { window: 'fiveHour' | 'sevenDay'; until: number | null } | null;
  /** When its numbers were last checked (ms); null: not checked yet. */
  checkedAt?: number | null;
  usageFrom?: 'usage' | 'probe' | 'turn' | null;
  /** Skipped because of the account itself: what Claude said (e.g. the organization turned Claude Code off), since when. */
  problem?: string | null;
  problemAt?: number | null;
  tasks: { id: string; title: string; owner: string | null }[];
};
export type AddFlow = { id: string; state: 'starting' | 'url' | 'code-sent' | 'done' | 'failed' | 'cancelled'; url: string | null; message: string; startedBy: string; accountId: string | null; startedAt: number };

export type BrowserStatus = {
  enabled: boolean;
  error: string | null;
  agentsTool: boolean;
  profiles: { name: string; state: string; error: string | null; version: number | null; sandbox: boolean; restarts: number; viewers: number; agents: number; paused: boolean; socket: string | null }[];
  mac: { online: boolean; version: string };
};
export type SiteInfo = { site: string; cookies: number; blocked: string | null };
export type MacBrowserStatus = { profile: string; running: boolean; server: string; /** The desktop app shows a server: an empty address sends there. */ appServer?: boolean; ssh: string; passkeyProfile: string; passkeySites: string[]; passkeyRelayPort: number; share: { on: boolean; until: number | null; target: string | null; error: string | null } };
export type ChromeBridgeClaim = { tabId?: number; targetId?: string; title?: string; url?: string; cid: number; label: string; since: number };
export type ChromeBridgeStatus = { connected: boolean; version: string; extensionVersion: string; extensionId?: string; legacyExtension?: boolean; connectedAt: number | null; tabCount: number | null; clients: number; claims: ChromeBridgeClaim[]; hasToken: boolean; macOnline: boolean; dir: string; serverUrl: string; storeUrl?: string; storeVersion?: string; storeChannel?: "stable" | "beta" };
/** A one-time connect code for the Chrome extension (10 minutes, single use); connectUrl only once the store id is known. */
export type ChromeBridgeOffer = { code: string; expiresAt: number; server: string; pasteCode: string; connectUrl: string; storeUrl: string };

export function wsUrl(path: string) {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`;
}

export type AccountInfo = {
  code: { email: string; org: string; plan: string } | null;
  /** Claude in Chrome, from the Chrome profile used last. */
  chrome: { email: string; profile: string; extension: boolean } | null;
  /** Connectors (MCP servers) Claude Code has for every folder. */
  connections: string[];
  /** taskdesk is set up: only then can the app switch accounts. */
  kit: boolean;
};

export type McpRule = { folder: string; servers: string[] };
/** rules: longest matching folder wins; default null = every connector. servers: all connectors (local = a process per session). */
export type ConnectorSettings = { rules: McpRule[]; default: string[] | null; servers: { name: string; local: boolean }[] };

/** When new turns go to the person's paired computer (server/placement.ts). */
export type UseMac = 'off' | 'busy' | 'prefer';
export type MemoryMode = 'taskdesk' | 'native' | 'off';
export type MemoryType = 'user' | 'feedback' | 'project' | 'reference';
export type MemoryNoteMeta = { name: string; file: string; description: string; type: string | null; updated: string | null; source: string | null; project: string | null; mtimeMs: number; bytes: number };
export type MemoryNote = MemoryNoteMeta & { body: string; text: string };
export type MemoryHit = { name: string; description: string; type: string | null; updated: string | null; score: number; excerpt: string };
export type MemoryLint = { notes: number; bytes: number; indexBytes: number; indexOver: boolean; duplicates: { a: string; b: string; score: number }[]; noType: string[]; noDescription: string[]; tooLong: string[]; notInIndex: string[]; indexWithoutNote: string[]; gonePaths: { name: string; path: string }[]; secrets?: string[] };
export type MemoryState = { mode: MemoryMode; setting: MemoryMode; dir: string; notes: MemoryNoteMeta[]; lint: MemoryLint; trash: { name: string; at: number }[] };
export type Language = 'en' | 'de';
/** The order of the person's providers (subscriptions and API keys alike) for Automatic and when one runs out (server/fallback.ts). */
/** `modes`: the person's own switch per provider (missing = the default: subscriptions auto, everything paid per use or local ask first). */
export type SwitchMode = 'auto' | 'ask';
export type Fallback = { by: 'order' | 'room'; order: string[]; modes?: Record<string, SwitchMode> };
export type KeybindingList = { keybindings: Record<string, string>; actions: { id: string; group: string; label: string; note?: string; default: string[]; keys: string[]; changed: boolean; fixed?: string; clashes: string[] }[] };
/** A text an agent put into the person's clipboard (server/clipboard.ts). */
export type Clip = { id: string; text: string; note: string; taskId: string; title?: string };
export type Settings = { /** what AI agents may do with the person's own to-dos (server/settings.ts; ask by default) */ agentTodos?: AgentTodos; clipboard?: boolean; /** where new tasks with the Automatic folder start when the prompt names no project (`~/…`; server/folderpick.ts) */ defaultFolder?: string | null; fallback?: Fallback; /** the person's time zone as their app reported it (server/cronzone.ts) */ timeZone?: string | null; name: string; onboardedAt: number | null; use: Use; keepAwake: boolean; awakeServer?: boolean; awakeComputerUse?: boolean; useMac?: UseMac; macTasks?: number | null; captchaOnComputer?: boolean; memory?: MemoryMode; onlyMine?: boolean; sameTask?: boolean; quietFyi?: boolean; smartOrder?: boolean; namesInAppLanguage?: boolean; bringToFront?: boolean; routeMode?: RouteMode; bots?: boolean; appsBoxClosed?: boolean; voice?: boolean; language?: Language; fullContext?: boolean; sidebar?: Sidebar; features?: FeatureSettings; gitSeen?: boolean; favorites?: Favorite[]; /** how long done to-dos stay on the board (web/issues.ts) */ doneWindow?: DoneWindow; /** the To-dos page: simple checklist or advanced (web/issues.ts) */ todoStyle?: TodoStyle; /** Steps in the chat (web/turnfold.ts); null: by the Developer switch */ chatSteps?: ChatSteps | null; /** the person's own keys: action id → key text, "" no key (web/keymap.ts) */ keybindings?: Record<string, string> };
/** A model the person starred in the model picker (server/settings.ts Favorite). */
export type Favorite = { provider: string; model: string };
export type ProjectFile = { id: string; name: string };
export type ProjectAppearance = { icon?: 'star' | 'code'; color?: 'green' | 'amber' };
export type SidebarProject = { id: string; name: string; cwd?: string; instructions?: string } & ProjectAppearance;
/** A person's sidebar layout, projects, and chat membership by project ID. */
export type Sidebar = { sort: 'list' | 'groups' | 'folders'; projects: SidebarProject[]; taskProjects: Record<string, string> };
/** How Automatic picks (server/modelroute.ts). */
export type RouteMode = 'economy' | 'balanced' | 'quality';
/** Keep awake (⇧W): on = the Mac does not sleep while a task works; ready = the pmset sudoers rule exists, else command sets it up. */
/** This Mac's health (server/system.ts). Disk: free/total bytes, low = below 5% or 20 GB, saveError = Taskdesk cannot save.
 *  CPU: busy percent now and over the last minute, cpuHigh = 90% or more for a minute. Memory: used/total bytes, memLow = under pressure. */
export type SystemStatus = {
  free: number; total: number; low: boolean; saveError: string | null;
  cpu: number; cpuAvg: number; cpuHigh: boolean;
  memUsed: number; memTotal: number; memLow: boolean;
};
/** Settings › Load (server/loadhistory.ts): one-minute samples of this machine as chart buckets, stats and a verdict. */
export type LoadBucket = { at: number; cpu: number; cpuMax: number; load: number; mem: number; tasks: number; busy: number };
export type LoadHistory = {
  days: number; bucketMin: number; buckets: LoadBucket[];
  stats: { minutes: number; cpuBusyShare: number; memTightShare: number; cpuP95: number; loadP95: number; memP95: number; tasksP95: number; tasksMax: number; disk: number; cores: number; memGb: number };
  advice: { verdict: 'collecting' | 'ok' | 'watch' | 'upgrade'; reasons: { kind: 'cpu' | 'memory' | 'disk'; level: 'watch' | 'upgrade'; share?: number; pct?: number }[]; suggest: { cores?: number; memGb?: number; disk?: boolean } };
  /** Server mode: the person's paired computer (its history with `machine=computer`), null without one. */
  computer?: { name: string } | null;
};
export type AwakeStatus = { on: boolean; working: number; holding: boolean; ready: boolean; command: string | null };
export type CuaPermissions = { installed: boolean; accessibility: boolean; screenRecording: boolean };
/** Import from your computer: the paired computer, what a scan found there, and the last import's results. */
export type ImportPartId = 'claude' | 'connectors' | 'memory' | 'claudeMd' | 'git' | 'github' | 'passwords';
export type ImportComputerInfo = { id: string; name: string; platform: 'mac' | 'windows' | 'linux'; online: boolean };
export type ImportPart = {
  id: ImportPartId;
  title: string;
  detail: string;
  importable: boolean;
  tick: boolean;
  why?: string;
  guide?: { label: string; open: 'accounts' | 'github' | 'passwords' };
  here?: boolean;
  files?: { path: string; name: string; size: number }[];
  vaults?: { slug: string; name: string }[];
  /** Connectors: what each local connector that is not a tested recipe would start on the server. */
  runs?: string[];
  /** Passwords: a "Look for an export file" button ('again': "Look again"); on a Mac macOS asks for each folder then. */
  look?: 'first' | 'again';
  /** The scan looked and found nothing of this part on the computer. */
  none?: boolean;
};
export type ImportScan = { computer: ImportComputerInfo; at: number; parts: ImportPart[] };
export type ImportResult = { id: ImportPartId; state: 'done' | 'skipped' | 'failed'; detail: string };
/** "Use Claude from <computer>" (server/claudefromcomputer.ts): offered when the computer is signed in to Claude Code. */
export type SignInComputer = { id: string; name: string; platform: 'mac' | 'windows' | 'linux' };
export type ClaudeOffer = { computer: { id: string; name: string; platform: 'mac' | 'windows' | 'linux' }; email: string | null };
export type ClaudeKeyLine = 'waiting' | 'codeSent' | 'saving' | 'done' | 'noClaude' | 'ended' | 'refused' | 'slow' | 'cancelled' | 'saveFailed';
/** The key being made on the computer: never the token. */
export type ClaudeKeyView = { id: string; state: 'waiting' | 'code-sent' | 'saving' | 'done' | 'failed' | 'cancelled'; computer: string; platform: 'mac' | 'windows' | 'linux'; url: string | null; email: string | null; line: ClaudeKeyLine; message: string; detail: string | null; at: number };
export type ImportComputerState = { available: boolean; computer: ImportComputerInfo | null; scan: ImportScan | null; result: { at: number; computer: string; results: ImportResult[] } | null };

export type SetupInfo = {
  name: string;
  claude: boolean;
  login: { email: string; org: string; plan: string } | null;
  chrome: boolean;
  extension: boolean;
  profiles: { name: string; email: string; extension: boolean }[];
  folders: number;
  connections: string[];
  kit: boolean;
  walkthrough: boolean;
  root: string;
  /** 'server' (TASKDESK_MODE=server on Linux): no keep awake, no Electron. */
  mode?: 'mac' | 'server';
  /** "This Mac", or the server's hostname. */
  hub?: string;
  /** This server can run incognito tasks (server/incognito.ts): New task shows the switch. */
  incognito?: boolean;
  /** At least one provider can run for this person (Claude, Codex, OpenRouter, local models, …; server/modelready.ts). */
  models?: { ready: boolean; which: string[] };
  /** What is set up here (server/caps.ts); missing from an older server. */
  caps?: Partial<import('./caps.ts').ServerCaps>;
  /** This server runs the WhatsApp chat (server/whatsapp.ts; TASKDESK_WHATSAPP=off: no). */
  whatsapp?: boolean;
};

export type LinearIssue = { identifier: string; title: string; url: string; state: { name: string; type: string; color: string }; assignee: string | null };

export type FilesPreview = { canRewind: boolean; error?: string; filesChanged?: string[]; insertions?: number; deletions?: number };
export type RewindPreview = { files: FilesPreview; conversation: { ok: boolean; error?: string; later: number } };

/** The home IP (server/homeip.ts): never its login, only host:port. */
export type HomeIpStatus = {
  set: boolean;
  source: 'app' | 'server' | null;
  host: string | null;
  always: boolean;
  sites: { site: string; who: string; why: 'locks' | 'blocks'; on: boolean }[];
  helpers: string[];
  provider: { name: string; product: string; url: string };
  canEdit: boolean;
};

export type SensitiveSites = { sites: string[]; canEditSites: boolean };

export type WhatsAppStatus = { available: boolean; state: 'off' | 'linking' | 'connecting' | 'connected'; number: string | null; allow: string[]; taskId: string | null; notes: string; line?: string | null; qr?: string; qrText?: string; qrFile?: string; code?: string; error?: string };
/** GET /api/whatsapp: the cheap state (sidebar, setup checklist); the own number masked. */
/** The messengers of the assistant chat (server/channels.ts). */
export type ChannelId = 'whatsapp' | 'telegram' | 'slack' | 'discord' | 'email' | 'imessage';
export type ChatSummary = { taskId: string | null; via: ChannelId | null; channels: { id: ChannelId; label: string; linked: boolean; live: boolean }[] };
/** A messenger's state: `bot` is the account Taskdesk writes as (the bot's username, the mailbox); `code`/`link` only right after a link request. */
export type ChannelStatus = { available: boolean; state: 'off' | 'connecting' | 'connected' | 'error'; bot: string | null; /** Slack: the workspace. */ team?: string | null; /** Slack: the link that creates the app from Taskdesk's manifest. */ manifest?: string; /** Discord: the page that adds the bot to a server. */ invite?: string; allow: string[]; /** How each allowed account calls itself, when known. */ names?: Record<string, string>; linked: boolean; error?: string; code?: string; link?: string; until?: number };
export type WhatsAppSummary = { available: boolean; linked: boolean; state: WhatsAppStatus['state']; number: string | null; allowed: number };
export type WebhookItem = { id: string; person: string | null; name: string; prefix: string; cwd?: string; allowReply: boolean; createdAt: number; lastUsedAt?: number; useCount: number };
