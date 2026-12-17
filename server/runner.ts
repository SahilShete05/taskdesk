import { metrics, metricFields } from './goaltypes.ts';
import { goalRun } from './botgoal.ts';
// Runs Claude Code sessions for tasks and lets the orchestrator drive them on.
import { resumeStackFlushes, setStackNames, setStackSender, stackWaitsIn } from './stackflow.ts';
import { parseDecision, type Decision } from './decision.ts';
import { SESSION_FILE_CAP, capOutput } from './capout.ts';
import { codexRewindPoint, compactCodexThread, compactRequest, forkCodexThread, lastCodexTurn, readCodexContext, revertCodexThread } from './codexcontext.ts';
import { BRIEF_TITLE_SYSTEM, briefTitlePrompt, mayRetitle, parseBriefTitle } from './firsttitle.ts';
import { notABug, offerReport, reportRepo } from './bugreport.ts';
import { REPAIR_WAIT_MS, addFailure, careForJob, jobRanFine, loadCare, queueRepair, queuedRepairs, saveCare, setRepair, wantsRepair, withCare, type FailureInput } from './care.ts';
import { isRetroJob, nightSignals, nightWork, retroKit } from './retro.ts';
import { openModel } from './openmodels.ts';
import { activity, type By as ActBy } from './activity.ts';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import readline from 'node:readline';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { can, capsOf, foreignSession, unsupported, type Engine } from './engines.ts';
import { execFileSync } from 'node:child_process';
import { query, tool, createSdkMcpServer, forkSession, getSessionMessages, type McpServerConfig, type Options, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { loadRows, observeAntigravityTurn, observeUsage, recordCodexUsage, type UsageKind } from './usagelog.ts';
import { codexUsageRows, type CodexUsageRow } from '../kit/lib/codexusage.mjs';
import { botChatNote, botTitle, botNote, budgetLine, familyOf, spentOf, statsOf, weekStart } from './bots.ts';
import { nonBotScheduleNote } from './straycron.ts';
import { agentAppend, engineWords, type EngineWords, cardNudge, careNightlyNote, careRepairPrompt, claudeMemoryNote, freshRunNote, inboxManagerNote, inboxThreadNote, memoryNote, openStepsNote, orchestratorSystem, otherEngineNote, STEP_LIST_NOTE, stepListReminder, whatsappNote } from './prompts.ts';
import { planOf } from '../web/plan.ts';
import { isThinking, toolItem } from '../web/toolitem.ts';
import { engineStatus, exitCodeOf } from '../shared/items/chatitem.ts';
import { isOwnFlagNotice } from '../shared/items/hiddenrows.ts';
import type { ItemStatus, Origin } from '../shared/contracts/chatitem.gen.ts';
import { runningThought, thinkingEvent } from './thinking.ts';
import { AppServerMapper, AppServerUnavailable, appServerThread, codexTransport, serverRequestAnswer, type CodexTurnEvent } from './codexturn.ts';
import { stepSubOf } from '../web/stepsub.ts';
import { codexChangeStats, diffStats, toolStats } from './editstats.ts';
export { toolStats };
import { claudeMemoryEnv, claudeMemorySettings, memoryBrief, startMemoryImport, whoOf, type MemoryWho } from './memory.ts';
import { markResearching, readInbox, threadOfTask } from './inbox.ts';
import { isManagerTask, managerTurnEnded } from './inboxmanager.ts';
import { clampEffort, combinePicks, earlyCheckDue, earlyPrompt, earlySystem, failSafePick, judgeModel, parseEarly, parsePickIn, pickText, routeCalls, routePrompt, routeSystemFor, runModelFor, runModelOf, sessionOptions, stepUpEffort, taskRouteMode, upgradeReason, upText } from './modelroute.ts';
import type { RouteMode, RoutePick } from './modelroute.ts';
import { logRoute } from './routelog.ts';
import { streamedLine, type Streamed } from './streamed.ts';
import { afterRun, doneBackToWorkflows, gateDecision, gateFailure, isFailedEnd, isQuietEnd, jobConnectors, quietLineToHide, limitServers, quietNote, runGate, statePath, legacyStatePath, workflowEnd } from './schedgate.ts';
import { jobLast } from './worklist.ts';
import { downloadProfile, uploadCopyName, uploadPaths } from './uploadpaths.ts';
import { isAgentCommand, shownCommands, type SessionCommand } from '../web/slash.ts';
import { type AskEv, answerNote, cardBeforeAnswer, cardWithoutText, closedNote, asksQuestion, leftNote, stateBefore } from './asks.ts';
import { asPerson, currentPerson, getSettings, saveSettings, macTasksOf, useMacOf, userName } from './settings.ts';
import { projectInstructions } from './projectcontext.ts';
import { jobZone, nextCron, personZone, sessionZoneEnv } from './cronzone.ts';
import { RANK_MAX, RANK_SYSTEM, rankPatches, rankPrompt, readRank } from './rank.ts';
import { viewOf } from '../web/view.ts';
import { isPriority } from '../web/priority.ts';
import { getPerson, isMultiplayer, type Person } from './people.ts';
import { CONFIG_DIR, chainParent, placeConfigDir, sessionGrepScript, uuidNeedle } from './sessionfile.ts';
import { BARE_EXIT, stderrTail, withStderrTail, type StderrTail } from './stderrtail.ts';
import { claudeSpawnerFor, engineRelay, freeUnit, wrapperHasAcpRelay, runAs, stopRunAs, tmpKeyForTask, unitForTask, withRefusal, wrapperHasEngineRelay, wrapperHasRelay, wrapperHasSharedFrom, wrapperRefusal, type RelayStart } from './runas.ts';
import type { RelayChild } from './relaychild.ts';
import { ownerName, taskdeskTools } from './tools.ts';
import { toolCallsOf } from './toolcalls.ts';
import { composeHandover, formatTranscript, handoverInstructions, handoverSummary } from './sessionhandover.ts';
import { PER_SESSION, personAllServers, personNamedServers, personSessionMcp, pickServers, sessionServers, type McpPick } from './mcp.ts';
import { proxyServer } from './mcpproxy.ts';
import { repeatsAfterCard } from './cardecho.ts';
import { computerCua, computerPlatform, execOnMac, liveComputerPlatform, macAwayFor, macGraceMs, macCanSpawn, macConnected, macStatus, onMacReady, spawnOnMac } from './macchannel.ts';
import { CUA_CONNECTORS, CUA_OFF_TOOLS, CUA_SERVER_NAMES, localCuaReady } from './computercua.ts';
import { cuaPermissions } from './macperms.ts';
import { computerUseOn } from '../web/features.ts';
import { clip } from '../web/imagerefs.ts';
import { claudeRun, reasoningOf } from '../web/modeloptions.ts';
import { changeStatsScript, parseRestore, parseSnapshot, restoreScript, snapshotScript } from './gitsnap.ts';
import { CLOSE_WAIT_MS, clearClosing, closingNote, closingNow, continueNote, markClosing, parseWips, touchedOf, wipAllScript, wipLines, type WipAt } from './closing.ts';
import type { CardQRef } from './store.ts';
import { fillFromChat } from './cardqaflow.ts';
import { BROWSER_DIR, browserExpected, browserFor, browserReady, macOnline, onHandBack, profileFor, sensitiveAfterTurn, setCallingTask, taskTab } from './browser.ts';
import { checkWatches, COMMAND_TIMEOUT_MS, seenConnectors, WATCH_POLL_MS, type ConnectorSeen, type WatchDeps } from './cardwatch.ts';
import { MCP_TOKEN_HEADER, issuedMcpToken, mcpTokenFor, openTurnMcpToken, personHome, requiresMcpToken, restoreMcpToken } from './authz.ts';
import { openMcpForward } from './mcpforward.ts';
import { openCodexBroker, type BrokerChild } from './codexbroker.ts';
import { afterTurnHandover } from './handover.ts';
import { taskVaults } from './vaultmcp.ts';
import { accountProblemHit, accountReadyFor, claudeRoomFor, accountWorked, checkCappedAccounts, claudeConfigured, claudeLogin, hasClaudeAccount, loginFor, placeClaudeToken, sharedLogin, placeGhToken, serverAccountReady, serverLimitHit, serverTokenRejected } from './accounts.ts';
import { AUTH_ERROR, accountProblem, autoSwitchOn } from './serveraccounts.ts';
import { NO_MODEL_TEXT, loginFailure } from './loginfail.ts';
import { caps, hubName, isServer } from './mode.ts';
import { boxFor, incognitoAvailable, incognitoEngineProblem, INCOGNITO_CONTINUE, INCOGNITO_HOME, INCOGNITO_ONLY_HERE, INCOGNITO_UPLOADS } from './incognito.ts';
import { CHAT_WINDOW, FULL_WINDOW, cleanEnv, compactEnv, taskCompactEnv } from './env.ts';
import { chatContext, newDaySession } from './chatlog.ts';
import { chatNotesDir, chatNotesShown } from './whatsapp.ts';
import { linkedLabels } from './channels.ts';
import { gatewayStatus, kitHome, kitJson, kitText } from './kit.ts';
import { findSecret, pw } from './secrets.ts';
import { summarize as summarizeLogins, withSeal, withVaultLevels } from './logins.ts';
import { accountsOf } from './vault.ts';
import { CALLER, dropEngineServers, handleEngineMcp, registerEngineServers, setTaskdeskHandler, type SdkServer } from './enginemcp.ts';
import { LoopHttpError, askOnce, lineCount, runLoop, type ExternalTool, type LoopOptions, type LoopUsage } from './agentloop.ts';
import { loopFunctionName, loopEndpoint, loopInstructions, loopWindow, LOOP_NOTE, loopIntro } from './loopturn.ts';
import { loopGuard } from './loophooks.ts';
import { codexHooks } from './codexhooks.ts';
import { kitDir } from './github.ts';
import { limitIsAccountWide, limitStops, noteRateLimit } from './accounts.ts';
import { MAC, MIRROR, type Place, type PlaceSecrets, agentSocket, sq, fetchFiles, getPlace, isMacPlace, isRemote, prepareFolder, remoteCwd, remoteHome, remoteAgent, remoteSpawner, sshRun, syncMemory, syncMirror } from './places.ts';
import { serverLabel } from './servername.ts';
import { MAC_PLACE, macAgentProblem, macCwd, macPlace, macSpawner, prepareMacFolder, sendUploadsToMac } from './macplace.ts';
import { highMemoryPressure, MEMORY_WAIT, busyReason, decide, macRoom, placementDeps, serverNeed, startLoadSampler, waitText, type Decision as PlaceDecision } from './placement.ts';
import { Codex, type ThreadEvent, type ThreadOptions } from '@openai/codex-sdk';
import { spawn, type ChildProcess } from 'node:child_process';
import { Acp, Updates, GOOGLE_VERIFICATION, agyLoginArgs, agyBin, agySupportsSteer, isAcpSteerDeclined, allowPermission, guardedPermission, googleModels, bridgeServer, BRIDGE, readOnlyPermission, type AcpChild, type AcpPromptResult } from './antigravity.ts';
import { agentSpec, wrapperMode, antigravityModel, fullAccessCalls, lowReasoningCalls, modelCall, readOnlyCalls, resumeWay, sessionModels, traitCalls, withConfig, withInstructions, type AcpAgentSpec, type AcpCall, type AcpSession } from './acpagents.ts';
import { acpSpawn, remember } from './acpprobe.ts';
import { type Provider, KINDS, accountOf, accountsOf as providerAccountsOf, baseIdOf, knownAccountEmails, orderedAccountsOf, agentKeyEnv, cannotRunText, claudeCannotRun, refusedModel, codexAccountEnv, agyRun, needsKey, providerStatus, providerModels, loginCommandsOf, signedInQuiet, tierModelsFor, claudeEnv, claudeSettings, codexBin, codexCli, credentialToUse, elsewhereProblem, engineOf, getProvider, runsElsewhere, listProviders, ownerSession, portableSession, readKey, readKeyFor, readSharedKeyFor } from './providers.ts';
import { blocksReloginProvider, codexReloginTargets, reloginRunner, requestCodexRelogin } from './relogin.ts';
import { LimitBook, byRoom, cappedUntil, exhaustedUntil, limitMarkOf, limitNote, moveUpTarget, walkOrder, quotaText, resetsIn, roomOf, signedOutError } from './fallback.ts';
import { autoSwitchOf, looksReady, providersInOrder, smallAskProvider, subscriptionOf, subscriptionsFor } from './modelready.ts';
import {
  type ChatEvent,
  type FreshRun,
  type SessionRef,
  type Task,
  type UserBy,
  type HeldTurn,
  type HeldPrompt,
  type WorkflowJob,
  type Subagent,
  addEvent,
  retryNote,
  broadcast,
  DATA_DIR,
  getEvents,
  getTask,
  isPersonMessage,
  listTasks,
  patchEvent,
  syncAsking,
  updateTask,
} from './store.ts';
import { uploadMayGo } from './routes/media.ts';
import { STOPPED, cancelVoice, joinVoice, retriedForAgent, retryVoice, taskVoiceFiles, voiceForAgent, voiceGate, voiceMeta, type VoiceRef } from './voice.ts';
import { approvedNote, checkApprovals, POLL_MS, type ApprovalDeps } from './approval.ts';
import { resolveClaude } from './claudebin.ts';
import { heavyEngineEnv, heavyHooks, heavyInput, heavyOn, heavyPoll } from './heavy.ts';
import { flushPending, startNoteFor, takePending, topicNoteFor } from './overlap.ts';

/** Claude Code for the sessions: the one shared resolver (claudebin.ts), else the name on the PATH. */
export const claudeBin = () => resolveClaude() ?? 'claude';
const MAX_AUTO_TURNS = 8;
/** How long the orchestrator may think about one stop; after that the person decides (a hung judge never leaves a task in Working). */
const JUDGE_TIMEOUT_MS = Number(process.env.TASKDESK_JUDGE_TIMEOUT_MS) || 3 * 60_000;
/** The orchestrators thinking right now, per task: a stop ends them; drain aborts only post-turn stop checks. */
const judging = new Map<string, { abort: AbortController; kind: 'ask' | 'done' | 'stop' }>();
/** When the person last pressed Stop on a task: an orchestrator decision from before it is dropped. */
const stoppedAt = new Map<string, number>();
/** Monotonic count of Stop calls per task: a Stop after a turn leaves `running` supersedes what `settleTurn` does next. */
const stopCount = new Map<string, number>();
/** The task was stopped after `at`: a voice message (or one waiting behind it) sent before that is not read by a session. */
const stoppedSince = (taskId: string, at: number) => (stoppedAt.get(taskId) ?? 0) > at;
/** The person stopped this turn and it is shutting down. A Send now aborts a turn too, with `sendNow` set. */
const isStopped = (run: Pick<Run, 'abort' | 'sendNow'>) => run.abort.signal.aborted && !run.sendNow;
/** Who stopped a task (activity.ts), for its "Stopped" row. */
const stoppedBy = new Map<string, ActBy>();


type Mode = 'wait' | 'continue';
type TurnOutcome = {
  ask: Extract<ChatEvent, { kind: 'ask' }> | null;
  done: Extract<ChatEvent, { kind: 'done' }> | null;
  lastText: string;
  /** Claude: the row of the agent's latest text that has no phase yet: `commentary` once a tool call follows it,
   *  `final_answer` when the turn ends well (shared/items/chatitem.ts). */
  textRow?: string;
  /** Claude: the tool calls of this turn that run a shell command (their result says the exit code). */
  shellCalls?: Set<string>;
  /** Texts this turn already said that a later message must not repeat (a done card held back by questionOnlyDone). */
  said?: string[];
  /** The agent's chat texts of this turn: after a card, a text that only repeats one of them stays out (#1491). */
  texts?: string[];
  error: string | null;
  aborted: boolean;
  /** Codex reported a 401 (signed out) in its event stream: its stderr then holds only transport errors. */
  codexSignedOut?: boolean;
  googleVerification?: boolean;
  /** The turn could not start on its place (another machine's setup: the agent not installed or signed in there): no
   *  provider fault, so no usage limit, no provider retry and no move. */
  placeSetup?: boolean;
  /** Codex exited with only startup noise and no failure in its event stream. */
  codexBareExit?: boolean;
  /** Codex reported `turn.started`: from then on the thread's newest turn is this one, before it the turn before. */
  codexStarted?: boolean;
  /** The engine confirmed it read the turn's first message (Claude Code acknowledged its uuid; Codex sent turn events;
   *  an ACP agent or the own loop answered). Until then an error keeps it for the next turn (settleTurn). */
  read?: boolean;
  /** The account hit its usage limit: the text Claude Code showed, and when it resets (ms), if known. */
  limit: { text: string; resetsAt: number | null; /** a limit of one model or extra usage only: the account itself is not limited */ partial?: boolean; /** another provider's sign-in expired (not a quota): moves on like a limit */ signedOut?: boolean } | null;
};

const LIMIT_TEXT = /you['’]ve hit your .*limit|usage limit reached/i;
/** Errors of other providers that mean "no more credits or quota": the task waits like at a usage limit. */
const LIMIT_ERROR = /\b402\b|insufficient (credits|balance|quota)|quota exceeded|rate.?limit|too many requests|\b429\b|credit balance|credit.?limit/i;
/** A short-lived "no credits" error: OpenRouter holds credits for requests still running ("Retry after in-flight requests
 * settle"). The task stays on its provider and tries again by itself instead of waiting for the person. */
export const TRANSIENT_LIMIT = /in-flight requests|retry after in-flight/i;
const TRANSIENT_RETRIES = 6;
/** Tries per task after a transient limit; cleared after a turn that worked. */
const transientTries = new Map<string, number>();
/** Providers other than Claude that hit their quota, per person: a limited task skips them (fallback.ts). */
const providerLimits = new LimitBook();
/** Only a sign-in stop may be lifted before its runtime limit expires. */
const signedOutLimits = new LimitBook();
/** Short-lived cooldown for providers whose live status reported 0 % room left, so exhausted accounts ahead in the
 *  fallback order are not re-probed on every task or tick. Kept separate from `providerLimits` so UI reset times stay untouched. */
const probeExhausted = new LimitBook();
/** When a provider's runtime limit ends for this person (ms), or null when it is not limited. */
export const providerLimitedUntil = (person: string | null | undefined, provider: string): number | null => providerLimits.until(person ?? null, provider);

/** Whose credential `person` would run on `p`: a shared grant's source when that is the sign-in with room, else the
 *  person. Limits are stored on that source, so a full window blocks every member of the same credential. */
function accountSource(p: Provider, person: string | null): string | null {
  const blocked = (source: string) => providerLimits.limited(source, p.id) || probeExhausted.limited(source, p.id);
  return credentialToUse(p, person, blocked)?.source ?? person;
}

/** Linux user passed as `--shared-from` when the turn's credential is another member's sign-in. */
function sharedLinux(p: Provider, person: string): string | undefined {
  if (!wrapperHasSharedFrom()) return undefined;
  // An ACP agent whose sign-in file is not named cannot be copied. Its status still runs as the source.
  if (p.kind === 'acp' && !agentSpec(p.agent)?.authFiles?.length) return undefined;
  const blocked = (source: string) => providerLimits.limited(source, p.id) || probeExhausted.limited(source, p.id);
  const c = credentialToUse(p, person, blocked);
  return c?.shared ? c.linuxUser : undefined;
}

// End only the temporary choice that actually ran out. Other tasks may still be using an older account.
function endPreference(person: string | null, id: string, claudeAccount?: string | null) {
  const pref = getSettings(person).preferredAccount;
  if (!pref) return;
  if (id === 'claude') {
    if (pref.agent !== 'claude') return;
    if (pref.account !== 'claude' && claudeAccount && pref.account !== claudeAccount) return;
  } else if (pref.account !== id) return;
  saveSettings({ preferredAccount: null, use: null }, person);
}

/**
 * Records a live provider status check for `person`: caches exhausted usage windows in `probeExhausted`, clears it when
 * the provider has room again, and immediately wakes waiting limited tasks of `person` if a ready subscription has room
 * (instead of waiting for the 30 s `tick()` timer while the UI already offers "Continue on <provider>").
 */
export function noteProviderStatus(person: string | null | undefined, st: Provider & { cap?: import('./fallback.ts').WindowCap; ready: boolean; codexSessionVerified?: boolean; usage?: { pct: number; resetsAt?: number | null }[] }) {
  const who = person ?? null;
  if (!st.ready || st.kind === 'claude') return;
  // Full, or at the cap the person set (like a Claude account's usage cap): skipped until its reset.
  const until = exhaustedUntil(st.usage) ?? cappedUntil(st.usage, st.cap);
  if (until !== null) {
    endPreference(who, st.id);
    probeExhausted.mark(who, st.id, until);
    return;
  }
  probeExhausted.clear(who, st.id);
  if (!autoSwitchOf(st, who)) return;
  if (isServer() && !autoSwitchOn()) return;
  const waiting = listTasks().some(
    (t) =>
      t.pending === 'limit' &&
      t.status !== 'archived' &&
      !t.incognito &&
      !t.limitLogin &&
      !running.has(t.id) &&
      !transientTries.has(t.id) &&
      !fallbackChecking.has(t.id) &&
      (t.owner ?? null) === who &&
      ((t.provider || 'claude') !== st.id || (st.kind === 'codex' && !!t.limitSignedOut && !!st.codexSessionVerified)),
  );
  if (waiting) void resumeOnFallback();
}

/** "Check again" on a Codex or Antigravity account (like a Claude account's): forget its runtime limit and the last
 *  probe, so the next status check and turn decide afresh; tasks that wait for an account go on. */
export function checkProviderAgain(person: string | null | undefined, id: string): void {
  const who = person ?? null;
  providerLimits.clear(who, id);
  probeExhausted.clear(who, id);
  void resumeOnFallback();
}

/** Can a new turn of this person run on Claude now? Server: a usable account. Mac: a login whose limit is not hit. */
function claudeReadyFor(person: string | null): boolean {
  if (isServer()) return isMultiplayer() ? !!person && accountReadyFor(person) : serverAccountReady();
  return claudeConfigured(person) && !providerLimits.limited(person, 'claude');
}

/** Resolves to `fallback` when `p` takes longer than `ms`. */
const orElse = <T,>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => (clearTimeout(timer), resolve(v)),
      () => (clearTimeout(timer), resolve(fallback)),
    );
  });

/**
 * May Taskdesk put this task on `p` by itself (a limit fallback, the return after one)? On this machine any provider;
 * on another place (an SSH machine, the person's computer) only one that runs there with this machine's own setup
 * (`runsElsewhere`: Claude Code); another agent may not be installed or signed in there. This is the rule for
 * automatic moves only: a person may still move a task to an agent that runs there (`elsewhereProblem`). The place is read for the
 * task's owner, as the timer runs with no person in scope; a place that is gone does not fit (#1682).
 */
export function fitsPlace(p: Provider, task: Pick<Task, 'place' | 'owner'>): boolean {
  if (!task.place || task.place === MAC.id) return true;
  const place = getPlace(task.place, task.owner ?? null);
  if (place.id !== task.place) return false;
  if (isMacPlace(place) && macAgentProblem(p, task.owner ?? null)) return false;
  return !(isRemote(place) || isMacPlace(place)) || runsElsewhere(p);
}

/** Can `p` run this task by itself: where the task runs (fitsPlace), and on a shared server only an engine allowed there. */
function fitsTask(p: Provider, task: Task): boolean {
  return fitsPlace(p, task) && !(isMultiplayer() && !can(engineOf(p), 'sharedServer'));
}

/** True when `p` is a secondary Codex/Antigravity slot whose CLI-reported email already belongs to an earlier slot. */
function isDuplicateSlot(p: Provider, person: string | null, reportedEmail?: string): boolean {
  if (p.kind !== 'codex' && p.kind !== 'antigravity') return false;
  const emails = reportedEmail ? [reportedEmail.trim().toLowerCase()] : knownAccountEmails(p.id, person, { includeManual: false });
  if (!emails.length) return false;
  const canonical = providerAccountsOf(p.kind);
  const myIdx = canonical.findIndex((a) => a.id === p.id);
  if (myIdx <= 0) return false;
  return canonical.slice(0, myIdx).some((other) => {
    const otherEmails = knownAccountEmails(other.id, person, { includeManual: false });
    return emails.some((e) => otherEmails.includes(e));
  });
}

/**
 * The subscription a task of this person goes to (fallback.ts): Automatic's pick, and the next one when its provider is
 * out of quota or signed out. Only providers set to switch automatically (subscriptions by default, API keys and local models ask first) that are
 * ready for the owner, can run where the task runs and are not limited, in the person's order or most room left first
 * (Settings › AI providers), and only one whose live check passes (signed in, no window at 100 %). `except`: the provider it
 * leaves. `retrySignedOut`: recovery may live-probe the current provider again after its sign-in was restored.
 * Null when none fits; the task then waits as before.
 */
async function pickSubscription(task: Task, except: string | null, retrySignedOut = false): Promise<Provider | null> {
  if (task.incognito) return null;
  const person = task.owner ?? null;
  const retry = (p: Provider) => retrySignedOut && p.id === except && p.kind === 'codex';
  const exceptProvider = except ? listProviders().find((p) => p.id === except) : undefined;
  const exceptEmails = exceptProvider && (exceptProvider.kind === 'codex' || exceptProvider.kind === 'antigravity')
    ? new Set(knownAccountEmails(exceptProvider.id, person, { includeManual: false }))
    : null;
  const sameAsExcept = (p: Provider, reportedEmail?: string) => {
    if (!exceptEmails?.size || !exceptProvider || p.kind !== exceptProvider.kind || retry(p)) return false;
    const emails = reportedEmail ? [reportedEmail.trim().toLowerCase()] : knownAccountEmails(p.id, person, { includeManual: false });
    return emails.some((e) => exceptEmails.has(e));
  };
  const ok = (p: Provider) => {
    // A restored sign-in is the one exception to the cooldown: the live check below must be allowed to retry the same
    // account, or a task with no other subscription would wait for a message even after its automatic re-login worked.
    if ((p.id === except && !retry(p)) || isDuplicateSlot(p, person) || sameAsExcept(p) || blocksReloginProvider(task, p) || skips(task, p.id) || (!retry(p) && providerLimits.limited(accountSource(p, person), p.id)) || probeExhausted.limited(accountSource(p, person), p.id)) return false;
    if (!fitsTask(p, task)) return false;
    return p.kind === 'claude' ? claudeReadyFor(person) : looksReady(p, person);
  };
  // One order for every provider (subscription or API key). Every switch walks it from the top through the providers set
  // to `auto` and stops at the first usable one set to `ask`: that one needs the person's approval (the limit banner
  // offers it first), so nothing below it is taken behind their back.
  const walk = walkOrder(providersInOrder(person).map((p) => ({ p, id: p.id, usable: ok(p), mode: autoSwitchOf(p, person) ? ('auto' as const) : ('ask' as const) })));
  let subs = walk.auto.map((c) => c.p);
  const preference = !except ? getSettings(person).preferredAccount : null;
  let preferred: Provider | null = null;
  if (preference) {
    const prefId = preference.agent === 'claude' ? 'claude' : preference.account;
    const prefProvider = listProviders().find((p) => p.id === prefId);
    if (prefProvider && ok(prefProvider)) {
      preferred = prefProvider;
    } else if (prefProvider) {
      const src = accountSource(prefProvider, person);
      const out = prefProvider.kind === 'claude' ? !claudeReadyFor(person) : !looksReady(prefProvider, person) || providerLimits.limited(src, prefProvider.id) || probeExhausted.limited(src, prefProvider.id);
      if (out) endPreference(person, prefProvider.id);
    }
  }
  if (!subs.length && !preferred) return null;
  const status = new Map<string, Promise<Awaited<ReturnType<typeof providerStatus>> | null>>();
  const statusOf = (p: Provider, fresh = false) => {
    if (blocksReloginProvider(task, p)) return Promise.resolve(null);
    if (fresh || !status.has(p.id)) status.set(p.id, orElse(providerStatus(p, person), 40_000, null));
    return status.get(p.id)!;
  };
  if (getSettings(person).fallback.by === 'room' && subs.length > 1) {
    const rooms = new Map(await Promise.all(subs.map(async (p) => [p.id, p.kind === 'claude' ? await orElse(claudeRoomFor(person), 15_000, null) : roomOf((await statusOf(p))?.usage)] as const)));
    const order = byRoom(subs.map((p) => p.id), (id) => rooms.get(id) ?? null);
    subs = order.map((id) => subs.find((p) => p.id === id)!);
  }
  if (preferred) subs = [preferred, ...subs.filter((p) => p.id !== preferred.id)];
  if (subs[0]?.kind === 'claude') return subs[0];
  // Probe all non-Claude candidates in parallel so exhausted accounts ahead in the order do not delay a ready fallback.
  for (const p of subs) if (p.kind !== 'claude') void statusOf(p);
  const failed: Provider[] = [];
  for (const p of subs) {
    if (p.kind === 'claude') return p;
    const st = await statusOf(p);
    if (blocksReloginProvider(task, p)) continue;
    if (st?.ready && (isDuplicateSlot(p, person, st.email) || sameAsExcept(p, st.email))) continue;
    if (st?.ready && (!retry(p) || st.codexSessionVerified)) {
      const who = st.limitOn ?? person;
      for (const hit of st.limitHits ?? []) probeExhausted.mark(hit.person, p.id, hit.until);
      const until = exhaustedUntil(st.usage) ?? cappedUntil(st.usage, st.cap);
      if (until !== null) {
        endPreference(person, p.id);
        probeExhausted.mark(who, p.id, until);
        continue;
      }
      probeExhausted.clear(who, p.id);
      return p;
    }
    failed.push(p);
  }
  // A live probe can fail transiently under load (e.g. concurrent CLI checks). Retry failed candidates once in parallel
  // before parking the task on the limit banner.
  if (failed.length) {
    for (const p of failed) void statusOf(p, true);
    for (const p of failed) {
      const st = await statusOf(p);
      if (blocksReloginProvider(task, p)) continue;
      if (st?.ready && (!retry(p) || st.codexSessionVerified)) {
        const who = st.limitOn ?? person;
        for (const hit of st.limitHits ?? []) probeExhausted.mark(hit.person, p.id, hit.until);
        const until = exhaustedUntil(st.usage) ?? cappedUntil(st.usage, st.cap);
        if (until !== null) {
          endPreference(person, p.id);
          probeExhausted.mark(who, p.id, until);
          continue;
        }
        probeExhausted.clear(who, p.id);
        return p;
      }
    }
  }
  return null;
}

/**
 * One provider per agent with several accounts (providers.ts accountsOf, like Claude's accounts): a task on Codex or
 * Antigravity that starts a session takes the owner's first account in their order that is ready, fits where the task
 * runs and is not limited (the limits Taskdesk saw and the last status checks, no live check here; a limit the turn
 * hits moves it on, pickSubscription). A session lives in its account's own folder, so a task keeps its account while
 * it has one there.
 */
function pickAccount(task: Task): Task {
  const current = getProvider(task.provider);
  if (task.incognito || !task.provider || current.id !== task.provider) return task;
  const person = task.owner ?? null;
  const accounts = orderedAccountsOf(baseIdOf(current.id), person);
  if (accounts.length < 2) return task;
  const fr = getTask(task.id)?.freshRun;
  if ((task.sessionId && (task.sessionProvider ?? '') === current.id) || (fr?.sessionId && (fr.sessionProvider ?? '') === current.id)) return task;
  // Keep the live choice made by Automatic (including "most room left") or a recovery on its selected account.
  const pref = getSettings(person).preferredAccount;
  const first = task.route || task.limitFrom ? current.id : pref?.agent === baseIdOf(current.id) ? pref.account : undefined;
  if (first) accounts.sort((a, b) => Number(b.id === first) - Number(a.id === first));
  const next = accounts.find((a) => !isDuplicateSlot(a, person) && !blocksReloginProvider(task, a) && !providerLimits.limited(accountSource(a, person), a.id) && !probeExhausted.limited(accountSource(a, person), a.id) && !skips(task, a.id) && fitsTask(a, task) && looksReady(a, person));
  if (!next || next.id === current.id) return task;
  updateTask(task.id, { provider: next.id });
  activity(task.id, 'account', `${getProvider(baseIdOf(next.id)).name} account ${next.name}`);
  return { ...task, provider: next.id };
}

/**
 * Is there another subscription of the owner that could take this task over later, once it has room? Limits and the
 * live status do not count: they pass. Without one, a failed turn has nothing to wait for and shows the error.
 */
function couldTakeOver(task: Task, except: string): boolean {
  const person = task.owner ?? null;
  return subscriptionsFor(person).some((p) => p.id !== except && !blocksReloginProvider(task, p) && fitsTask(p, task) && looksReady(p, person) && task.providerRetryAt?.[p.id] !== null);
}

/** The model a task runs on after it moved to `to`: the one it had there before (back from a limit), else for an
 *  automatic task the same tier (strong or fast) on `to`, else `to`'s first model. */
async function modelOn(to: Provider, task: Task): Promise<string> {
  if (task.limitFrom?.provider === to.id) return task.limitFrom.model;
  if (task.route && task.route.pick !== 'pending') {
    const tiers = await tierModelsFor(to, task.owner ?? null);
    return task.route.pick === 'sonnet' ? tiers.fast : tiers.strong;
  }
  if (to.kind === 'claude') return 'opus';
  return to.models[0] ?? KINDS[to.kind].models[0] ?? '';
}

/** Do automatic moves leave `id` out for this task: skipped for good (null), or until a time still ahead? */
function skips(task: Pick<Task, 'providerRetryAt'>, id: string): boolean {
  const until = task.providerRetryAt?.[id];
  return until === null || (until !== undefined && until > Date.now());
}

/** Where a task that moves because of a limit goes back to: the subscription it was on first (kept across hops); none
 *  when it moves back there now. */
export function backOf(task: Task, from: Provider, to: Provider, until?: number): Task['limitFrom'] {
  // The task's model belongs to `from` only while the task is still on it: one that moved meanwhile (returnFromLimit
  // while a limited turn ended) holds the other provider's model, and Codex then got a Claude model on every return.
  const model = (task.provider || 'claude') === from.id ? task.model : fitModel(from, '');
  const first = task.limitFrom ?? (autoSwitchOf(from, task.owner ?? null) && task.providerRetryAt?.[from.id] !== null ? { provider: from.id, model, ...(until ? { until } : {}) } : null);
  return first && first.provider !== to.id && !blocksReloginProvider(task, getProvider(first.provider)) ? first : null;
}

/** A model that `p` can run: a Claude model kept for Codex or Antigravity (an older limit race stored one) becomes the
 *  provider's default, else every turn there fails and the task bounces between providers. */
export function fitModel(p: Provider, model: string): string {
  const engine = engineOf(p);
  if ((engine === 'codex' || engine === 'antigravity') && /^(claude-|opus$|sonnet$|haiku$|fable$)/i.test(model)) return p.models[0] ?? KINDS[p.kind].models[0] ?? '';
  return model;
}

/** The Claude Code process ended without a reason we know (a bare "exited with code 1": a crash, an OOM kill, a cut
 *  connection), the API or the network failed for a short time (overloaded, a 5xx, a reset connection), or the
 *  session the task resumes is gone (SESSION_LOST: the next try starts a new session with a handover). The task tries
 *  again by itself a few times before it waits for the person (then the Resume button, X). Errors that name another
 *  cause (stderr, a bad model, a full disk) are not retried: the same turn would fail the same way. */
export const CRASH_RETRIES = Number(process.env.TASKDESK_CRASH_RETRIES ?? 3);
/** Claude Code cannot resume the task's session: its transcript is gone (another user or machine, a cleaned folder). */
export const SESSION_LOST = /No conversation found with session ID/i;
/** Errors of the API or the network that pass by themselves. */
export const TRANSIENT_ERROR =
  /\b(overloaded(_error)?|API Error: (5\d\d|529)|Internal server error|Bad Gateway|Service Unavailable|Gateway Time-?out|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|socket hang up|fetch failed|Connection error|Request timed out)\b/i;
export function crashRetryDelay(error: string | undefined, tries: number, max = CRASH_RETRIES): number | null {
  if (!error || tries > max) return null;
  const e = error.trim();
  if (SESSION_LOST.test(e)) return tries === 1 ? 2 : 30 * tries;
  if (BARE_EXIT.test(e) || TRANSIENT_ERROR.test(e)) return 30 * tries;
  // systemd-run found the unit's name still taken (ownerSpawner stops that unit): the next try starts in a free one.
  if (/^Claude Code process exited with code \d+\. stderr: /.test(e) && UNIT_BUSY.test(e)) return 30 * tries;
  return null;
}
const crashTries = new Map<string, number>();
/** Brief startup window for an unexplained engine exit, including turns started just after boot. */
const RESTART_WINDOW_MS = 120_000;
export function inRestartWindow(uptimeMs = process.uptime() * 1000): boolean {
  return uptimeMs >= 0 && uptimeMs <= RESTART_WINDOW_MS;
}
const retryingRestart = new Set<string>();
const crashTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** A provider other than Claude's own login (a custom Anthropic-compatible endpoint, OpenRouter, …) refused the key.
 *  Claude Code prints it as its last text ("Failed to authenticate. API Error: 401 API key is invalid, expired, or
 *  revoked.") and then exits with a bare code 1, which would look like a crash. Gives the API's words (one line,
 *  at most 200 characters) when one of the texts is such an error, else null. Only text that starts like an error
 *  counts, so an agent that writes about a 401 is not taken for one. */
const KEY_ERROR_START = /^(API Error|Failed to authenticate|Invalid API key|Invalid bearer token|Authentication|Unauthori[sz]ed|Forbidden|Error)\b/i;
const KEY_REFUSED =
  /\b(401|403)\b.*\b(api[ _-]?key|x-api-key|key|token|unauthori[sz]ed|forbidden|authenticat\w*|credentials?)\b|\bAPI key is (invalid|expired|revoked)|invalid (api key|x-api-key|bearer token|authentication)|authentication_error|permission_error|Failed to authenticate/i;
export function keyRefused(texts: (string | null | undefined)[]): string | null {
  for (const t of texts) {
    const line = t?.trim().split('\n')[0]?.trim();
    if (line && KEY_ERROR_START.test(line) && KEY_REFUSED.test(line)) return line.slice(0, 200);
  }
  return null;
}

/** The model takes fewer images per request than the session holds (screenshots of browser tools add up): "API Error:
 *  400 This request has more images than the limit of 4." Resuming the same session fails the same way every time, so
 *  the task starts a new session with the conversation so far (text only). Gives the limit (0 when the error names
 *  none), or null for other texts. Only text that starts like an error counts, as in keyRefused. */
const IMAGE_LIMIT = /more images than the limit of (\d+)|too many images|at most (\d+) images|maximum of (\d+) images|image limit/i;
export function imageLimit(texts: (string | null | undefined)[]): number | null {
  for (const t of texts) {
    const line = t?.trim().split('\n')[0]?.trim();
    const m = line && KEY_ERROR_START.test(line) ? line.match(IMAGE_LIMIT) : null;
    if (m) return Number(m[1] ?? m[2] ?? m[3] ?? 0);
  }
  return null;
}

/**
 * A task on the person's Mac whose session ended because the Mac was not connected (a restart of the server or of
 * the Mac's Taskdesk, sleep, a network drop) waits a short grace (MAC_GRACE_MS) for the Mac: back in time, it goes
 * on there by itself. Still away after it, the task moves to the server (`macFailover`: the same move as ⌘K → Run
 * this task on…, so the next turn starts a new session there with a handover of the chat) and goes on there.
 * A turn that starts while the Mac has been away longer than the grace (a new message, a reminder, a workflow run)
 * moves first and runs on the server at once. Where a move is not possible (`failOverAllowed`) the task waits for
 * the Mac as before: in Working for MAC_WAIT_MS, then under Needs you, still going on when the Mac comes.
 * Never a bare error that waits for the person to nudge it.
 */
export const MAC_WAIT_MS = 15 * 60_000;
/** How long a task waits for its Mac to come back before it moves to the server (TASKDESK_MAC_GRACE_MS overrides;
 *  the same grace a run_on_mac job waits before its card, macchannel.ts). */
export { macGraceMs };
export function macWentAway(error: string | null | undefined, connected: boolean): boolean {
  if (!error) return false;
  if (/The (Mac|computer) is not connected|Could not reach the Mac|The Mac went offline/i.test(error)) return true;
  // The channel's own last words may come in as stderr (stderrtail.ts): still the Mac going away.
  return !connected && /^Claude Code process (exited with code \d+|terminated by signal \w+)(\.?$|\. stderr: )/.test(error.trim());
}
/**
 * May a task on the person's Mac move to the server by itself when the Mac is gone? Only on a Taskdesk server (the
 * Mac place exists only there; a Mac's own Taskdesk never moves anything to a server),
 * never an incognito task, and not when the server turned it off (TASKDESK_MAC_FAILOVER=0).
 */
export function failOverAllowed(t: Pick<Task, 'place' | 'incognito'>, server = isServer(), env: NodeJS.ProcessEnv = process.env): boolean {
  return server && t.place === MAC_PLACE && !t.incognito && env.TASKDESK_MAC_FAILOVER !== '0';
}
/** Milliseconds until a task whose Mac has been away `awayMs` moves to the server (0: now). */
export const macFailoverIn = (awayMs: number, grace = macGraceMs()) => Math.max(0, grace - awayMs);

/** Failures while the Mac counts as connected: three in a row are a real error, not a short drop. */
const macTries = new Map<string, number>();
const macResuming = new Set<string>();
const failoverTimers = new Map<string, NodeJS.Timeout>();

/**
 * Moves a task from the person's Mac to the server, like the person's own move (routes/tasks.ts, action "place"):
 * the place changes, the activity says so, and the next turn hands the chat over to a new session there (runTurn).
 * Returns the task as it is now.
 */
function moveToServer(taskId: string): Task | undefined {
  const t = getTask(taskId);
  if (!t) return t;
  macTries.delete(taskId);
  const timer = failoverTimers.get(taskId);
  if (timer) clearTimeout(timer);
  failoverTimers.delete(taskId);
  updateTask(taskId, { place: undefined, macWait: null });
  const name = getPlace('mac').name;
  activity(taskId, 'place', `Moved to ${name}: your computer went offline`);
  addEvent(taskId, { kind: 'status', text: `Your computer went offline and did not come back within ${Math.round(macGraceMs() / 1000)} s, so this chat moved to ${name} and goes on there. Files that were not committed and pushed there are not here. Move it back with ⌘K → Run this chat on….` });
  return getTask(taskId);
}

/** The grace is over: a task that still waits for its Mac moves to the server and goes on there. */
export function macFailover(taskId: string) {
  failoverTimers.delete(taskId);
  const t = getTask(taskId);
  if (!t?.macWait || running.has(taskId) || macResuming.has(taskId) || !failOverAllowed(t)) return;
  // Moved, archived, or the person went on meanwhile (an answer, a stop): nothing to do.
  if (t.status === 'archived' || !(t.status === 'working' || (t.status === 'input' && t.pending === 'error'))) {
    updateTask(taskId, { macWait: null });
    return;
  }
  const person = t.owner ?? null;
  if (macConnected(person)) return; // back: onMacReady resumes it there
  const left = macFailoverIn(macAwayFor(person));
  if (left > 0) return armFailover(taskId, left); // after a service restart the Mac gets the full grace too
  moveToServer(taskId);
  goOnAt(taskId, serverLabel());
}

/** The turn after a move away from a computer that went offline. */
function goOnAt(taskId: string, place: string) {
  macResuming.add(taskId);
  void send(taskId, `Your computer went offline, so this chat moved to ${place}. Files that were not committed and pushed there are not here. Check where you stopped and continue.`, 'continue', 'system').finally(() => macResuming.delete(taskId));
}

/** The person moved a task that waits for their computer (routes/tasks.ts, action "place"): the wait ends and it goes on there. */
export function goOnAfterMove(taskId: string, place: string) {
  const t = getTask(taskId);
  if (!t?.macWait) return;
  macTries.delete(taskId);
  const timer = failoverTimers.get(taskId);
  if (timer) clearTimeout(timer);
  failoverTimers.delete(taskId);
  updateTask(taskId, { macWait: null });
  if (running.has(taskId) || macResuming.has(taskId) || !(t.status === 'working' || (t.status === 'input' && t.pending === 'error'))) return;
  goOnAt(taskId, place);
}

function armFailover(taskId: string, ms: number) {
  const old = failoverTimers.get(taskId);
  if (old) clearTimeout(old);
  const timer = setTimeout(() => macFailover(taskId), ms);
  timer.unref();
  failoverTimers.set(taskId, timer);
}

function waitForMac(taskId: string, person: string | null): boolean {
  const task = getTask(taskId);
  if (!task) return false;
  const connected = macConnected(person);
  const tries = (macTries.get(taskId) ?? 0) + (connected ? 1 : 0);
  if (tries > 3) {
    macTries.delete(taskId);
    updateTask(taskId, { macWait: null });
    return false;
  }
  macTries.set(taskId, tries);
  const failover = failOverAllowed(task);
  if (!task.macWait)
    addEvent(taskId, {
      kind: 'status',
      text: failover
        ? `Your computer is not connected right now (a restart, sleep or a network drop). This chat goes on there as soon as it connects again, or on ${serverLabel()} if it is not back within ${Math.round(macGraceMs() / 1000)} s.`
        : 'Your computer is not connected right now (a restart, sleep or a network drop). This chat goes on by itself as soon as it connects again.',
    });
  updateTask(taskId, { status: 'working', pending: null, macWait: task.macWait ?? Date.now() });
  if (connected) setTimeout(() => resumeAfterMac(taskId), 5000 * tries).unref();
  else if (failover) armFailover(taskId, macFailoverIn(macAwayFor(person)));
  armMacWait(taskId);
  return true;
}

/** After MAC_WAIT_MS in Working the task waits under Needs you (it still goes on when the Mac connects). */
function armMacWait(taskId: string) {
  const since = getTask(taskId)?.macWait;
  if (!since) return;
  setTimeout(() => {
    const t = getTask(taskId);
    if (!t?.macWait || running.has(taskId) || t.status !== 'working' || t.place !== MAC_PLACE) return;
    addEvent(taskId, { kind: 'status', text: 'Your computer is still not connected. This chat goes on by itself when it connects, or move it: ⌘K → Run this chat on….', action: { key: 'move' } });
    updateTask(taskId, { status: 'input', pending: 'error' });
  }, Math.max(0, since + MAC_WAIT_MS - Date.now())).unref();
}

function resumeAfterMac(taskId: string) {
  const t = getTask(taskId);
  if (!t?.macWait || running.has(taskId) || macResuming.has(taskId)) return;
  // Moved elsewhere, archived, or the person went on meanwhile (an answer, a stop): nothing to resume.
  if (t.status === 'archived' || t.place !== MAC_PLACE || !(t.status === 'working' || (t.status === 'input' && t.pending === 'error'))) {
    updateTask(taskId, { macWait: null });
    return;
  }
  const timer = failoverTimers.get(taskId);
  if (timer) clearTimeout(timer);
  failoverTimers.delete(taskId);
  macResuming.add(taskId);
  void send(taskId, 'Your computer was not connected for a moment (a restart, sleep or a network drop), so the session there stopped. Check where you stopped and continue.', 'continue', 'system').finally(() => macResuming.delete(taskId));
}

onMacReady((person) => {
  clearClosing(person);
  for (const t of listTasks()) if (t.macWait && (t.owner ?? null) === person) setTimeout(() => resumeAfterMac(t.id), 3000).unref();
});

// ---- Server first, then the person's computer (placement.ts) ----

type Start = HeldTurn & { text: string; mode: Mode; by: UserBy; askId?: string; who: string; evIds: string[] };
/** Turns that wait for room, by task (also in Task.placeWait, for a restart). */
const placeStarts = new Map<string, Start>();
/** Turns that already passed the placement (a wait that ended, Start now): runTurn runs them as they are. */
const placeOk = new Set<string>();
/** Each placement owns its slot until the caller starts the turn or drops it. During a retry,
 *  later messages still go to holdStart, so only a new turn collects them here. */
type Placement = { more?: Start[]; reserved?: boolean };
const placing = new Map<string, Placement>();
/** A turn of the task waits for its place (being placed now, or waiting for room): it has not started yet. */
export const isPlacing = (taskId: string): boolean => placing.has(taskId) || placeStarts.has(taskId) || !!getTask(taskId)?.placeWait;

/** Where this turn should run, or null when the placement does not apply (setting off, no computer, not on the server). */
export async function placeDecision(task: Task, text: string): Promise<PlaceDecision | null> {
  if (!isServer() || task.place || task.incognito || task.macWait || scheduledRuns.has(task.id)) return null;
  const person = task.owner ?? null;
  const settings = getSettings(person);
  const mode = useMacOf(settings.useMac);
  if (mode === 'off') return null;
  const mac = macPlace(person);
  if (!mac) return null;
  const busy = busyReason(placementDeps.load());
  if (mode === 'busy' && !busy && !task.placeWait) return { where: 'server', reason: 'the server has room' };
  const st = macStatus(person);
  const there = listTasks().filter((t) => (t.owner ?? null) === person && t.status !== 'archived' &&
    (placing.get(t.id)?.reserved || (t.place === MAC_PLACE && (t.busy || running.has(t.id))))).length;
  const noRoom = closingNow(person) ? 'you are closing your computer' : macRoom({ paired: true, online: st.online, canSpawn: macCanSpawn(person), memAvailableMb: st.info?.memAvailableMb, memTotalMb: st.info?.memTotalMb, cpuPct: st.info?.cpuPct, load: st.info?.load, cpus: st.info?.cpus, tasks: there, maxTasks: macTasksOf(settings.macTasks) });
  // Count this turn before the first await: two folder checks can overlap even with just one slot.
  const attempt = placing.get(task.id);
  if (attempt && !noRoom) attempt.reserved = true;
  const folder = await placementDeps.folder(person, task.cwd);
  const work = await placementDeps.work(person, task, folder, getEvents(task.id));
  if (placing.get(task.id) !== attempt) return null;
  const provider = getProvider(task.provider);
  const need = serverNeed(task, folder, runsElsewhere(provider), text, work, macAgentProblem(provider, person));
  const d = decide(mode, busy, noRoom, need, task.placeWait ? Date.now() - task.placeWait.since : 0);
  // It would have gone to the computer (the server is busy, or the person prefers the computer) but must stay: say
  // why in the task, once per reason, so nobody wonders why the server stays full.
  if (need && d.where === 'server' && (busy || mode === 'prefer')) noteStay(task.id, need);
  if (d.where !== 'mac') return d;
  // The folder first (a clone with the computer's own git login): when the computer cannot get it, the turn stays here
  // instead of ending in an error the person never caused.
  const failed = await placementDeps.macFolder(person, task.id, task.cwd, (t) => addEvent(task.id, { kind: 'status', text: t })).then(
    () => null,
    (e: unknown) => (e instanceof Error ? e.message : String(e)),
  );
  if (placing.get(task.id) !== attempt) return null;
  if (!failed) return d;
  addEvent(task.id, { kind: 'status', text: `Your computer could not take this chat (${failed}), so it goes on on ${serverLabel()}.` });
  return { where: 'server', reason: `${mac.name} could not get the folder` };
}

/** "Stays on <server>: <reason>" as an activity row, unless the task's last placement row says the same. */
function noteStay(taskId: string, reason: string) {
  const text = `Stays on ${serverLabel()}: ${reason}`;
  const last = getEvents(taskId).findLast((e) => e.kind === 'activity' && (e as { act?: string }).act === 'place');
  if ((last as { text?: string } | undefined)?.text !== text) activity(taskId, 'place', text);
}

/** Puts the task on the person's computer before its turn: the next session starts there with a handover of the chat. */
function moveToMac(taskId: string, reason: string): Task | undefined {
  const name = macPlace(getTask(taskId)?.owner ?? null)?.name ?? 'your computer';
  updateTask(taskId, { place: MAC_PLACE });
  activity(taskId, 'place', `Moved to ${name}: ${reason}`);
  addEvent(taskId, { kind: 'status', text: `This chat runs on your computer ${name}: ${reason}. It moves back to ${serverLabel()} by itself when your computer goes offline (work that is not pushed stays there), or with ⌘K › Run this chat on….` });
  return getTask(taskId);
}

/** The turn waits for room: kept (merged with what came before) until `retryPlaceWaits` or Start now starts it. */
function holdStart(task: Task, start: Start, reason?: string) {
  const prev = placeStarts.get(task.id) ?? fromPlaceWait(task);
  // A replay, a card explanation or a scheduled prompt must keep its original first message.
  // Later messages follow it through the inbox, in arrival order, including across a restart.
  let s = start;
  if (prev) {
    if (prev.redelivered || prev.explain || prev.by !== 'person' || prev.after?.length) {
      s = { ...prev, after: [...(prev.after ?? []), { text: start.text, evIds: start.evIds }, ...(start.after ?? [])] };
    } else {
      s = { ...prev, after: start.after, text: `${prev.text}\n\n${start.text}`, mode: start.mode, askId: start.askId ?? prev.askId, evIds: [...prev.evIds, ...start.evIds] };
    }
  }
  placeStarts.set(task.id, s);
  // Read before updateTask: `task` is the store's own object.
  const first = !task.placeWait;
  const since = task.placeWait?.since ?? Date.now();
  const why = reason ?? task.placeWait?.reason ?? 'the server is busy';
  updateTask(task.id, { placeWait: { ...s, since, reason: why, askId: s.askId ?? null }, status: 'working', pending: null });
  if (first) addEvent(task.id, { kind: 'status', text: waitText(why) });
}

const fromPlaceWait = (t: Task): Start | null => (t.placeWait ? { ...t.placeWait, by: t.placeWait.by ?? 'person', askId: t.placeWait.askId ?? undefined, who: t.placeWait.who ?? ownerName(t), evIds: t.placeWait.evIds ?? [] } : null);

/** A waiting turn starts now: on the computer (`toMac`: the reason) or here. */
export function startHeld(taskId: string, toMac: string | null = null, note?: string) {
  const t = getTask(taskId);
  if (!t?.placeWait || running.has(taskId)) return false;
  placing.delete(taskId); // Start now supersedes an in-flight retry.
  const s = placeStarts.get(taskId) ?? fromPlaceWait(t)!;
  placeStarts.delete(taskId);
  updateTask(taskId, { placeWait: null });
  if (toMac) moveToMac(taskId, toMac);
  else if (note) addEvent(taskId, { kind: 'status', text: note });
  if (s.jobId) {
    scheduledRuns.add(taskId);
    runJobs.set(taskId, s.jobId);
  }
  if (s.runModel) runModels.set(taskId, s.runModel);
  void asPerson(t.owner ?? null, () => runTurn(getTask(taskId) ?? t, s.text, s.mode, s.by, s.askId, s.redelivered, s.who, s.evIds, s.explain, s.parts, { after: s.after ?? [] })).catch((e) => console.error(`[${taskId}] start after wait: ${String(e)}`));
  return true;
}

/** Stop or archive of a waiting task: the turn is dropped. */
export function dropHeld(taskId: string) {
  if (getTask(taskId)?.placeWait?.jobId) {
    scheduledRuns.delete(taskId);
    runJobs.delete(taskId);
    runModels.delete(taskId);
  }
  placeStarts.delete(taskId);
  placeOk.delete(taskId);
  placing.delete(taskId);
  if (getTask(taskId)?.placeWait) updateTask(taskId, { placeWait: null });
}

/** A chat that frees the server itself (`systemFix`, the server-busy banner's Open) never waits for memory: holding it
 *  would keep the server full until the pressure passes by itself. */
function serverMemoryWait(t: Task) {
  return isServer() && !t.systemFix && (!t.place || t.place === 'mac') && highMemoryPressure(placementDeps.load());
}

let retrying = false;
/** Every 20 s (and when a computer connects): waiting turns start where there is room now, oldest first. */
export async function retryPlaceWaits() {
  if (retrying) return;
  retrying = true;
  try {
    const now = Date.now();
    const waiting = listTasks()
      .filter((t) => t.placeWait && t.status !== 'archived' && !running.has(t.id))
      .sort((a, b) => (isPriority(a, now) ? 0 : 1) - (isPriority(b, now) ? 0 : 1) || a.placeWait!.since - b.placeWait!.since);
    let resumedAfterPressure = false;
    for (const t of waiting) {
      if (!t.placeWait) continue;
      const attempt: Placement = {};
      placing.set(t.id, attempt);
      const held = t.placeWait;
      const mayMove = (!held.by || held.by === 'person') && !held.redelivered && !held.explain;
      const d = mayMove ? await placeDecision(t, held.text).catch(() => null) : null;
      if (placing.get(t.id) !== attempt) continue;
      placing.delete(t.id);
      if (!getTask(t.id)?.placeWait) continue;
      if (d?.where !== 'mac' && serverMemoryWait(t)) {
        if (held.reason !== MEMORY_WAIT) updateTask(t.id, { placeWait: { ...t.placeWait!, reason: MEMORY_WAIT } });
        continue;
      }
      if (held.reason === MEMORY_WAIT && (!d || d.where === 'server')) {
        if (resumedAfterPressure) continue;
        resumedAfterPressure = startHeld(t.id, null, 'Starting on this server now that memory pressure has dropped.');
        continue;
      }
      if (!d) startHeld(t.id, null, 'Starting on this server: the setting changed or no computer is paired any more.');
      else if (d.where === 'mac') startHeld(t.id, d.reason);
      else if (d.where === 'server') startHeld(t.id, null, `Starting on this server: ${d.reason}.`);
      else if (d.reason !== t.placeWait!.reason) updateTask(t.id, { placeWait: { ...t.placeWait!, reason: d.reason } });
    }
  } finally {
    retrying = false;
  }
}

// ---- "I'm closing my computer" (closing.ts) ----

/** Tasks closeComputer is moving: their turn's end starts nothing, new turns wait (closeComputer goes on with them). */
const closingTasks = new Set<string>();
/** Turns that came while their task was moving: they start on the server after the move. */
const closingHeld = new Map<string, Start[]>();
/** "Send now": the messages queued after the one sent now, for the turn it starts (Inbox.held of that turn). */
const queuedAfter = new Map<string, Pushed[]>();
/** One close at a time per person: a second request (a double click, the phone and the desktop app) joins it. */
const closingRuns = new Map<string, Promise<Closed[]>>();
export type Closed = { taskId: string; title: string; working: boolean; stopped: boolean; moved: boolean; wip: WipAt[] };

/**
 * The person closes their computer: every task of theirs there moves to the server. A working agent is told to
 * finish its step, commit and push (`closingNote`) and gets CLOSE_WAIT_MS for it, else it is stopped; then Taskdesk
 * pushes what is left in every folder it worked in there (`wipAllScript`) and the task goes on on the server at once when it was working
 * (or when a message came meanwhile). A task whose session cannot be ended is not moved.
 */
export function closeComputer(person: string | null): Promise<Closed[]> {
  const key = person ?? '';
  const now = closingRuns.get(key);
  if (now) return now;
  markClosing(person);
  const onMac = listTasks().filter((t) => t.place === MAC_PLACE && (t.owner ?? null) === person && t.status !== 'archived');
  const tasks = onMac.filter((t) => !t.incognito && !closingTasks.has(t.id));
  // Read before any task moves: which folders on the computer each task there works in (a shared checkout).
  const peers = onMac.map((t) => ({ id: t.id, cwd: t.cwd, events: getEvents(t.id) }));
  const p = Promise.all(tasks.map((t) => closeOne(t.id, person, peers))).finally(() => closingRuns.delete(key));
  closingRuns.set(key, p);
  return p;
}

type Peer = { id: string; cwd: string; events: ChatEvent[] };

async function closeOne(taskId: string, person: string | null, peers: Peer[]): Promise<Closed> {
  const t0 = getTask(taskId)!;
  const title = t0.title;
  // Read first: `t0` is the store's own object.
  const working = running.has(taskId) || t0.status === 'working';
  const sessionId = t0.sessionId;
  const cwd = t0.cwd;
  const name = ownerName(t0);
  const server = hubName();
  closingTasks.add(taskId);
  let stopped = false;
  let moved = false;
  let wip: WipAt[] = [];
  // Until the turn's end is settled too (settleTurn clears `busy`), so it starts nothing on the computer.
  const live = () => running.has(taskId) || !!getTask(taskId)?.busy;
  try {
    if (running.has(taskId)) {
      await send(taskId, closingNote(name, server), 'continue', 'system');
      const end = Date.now() + CLOSE_WAIT_MS;
      while (live() && Date.now() < end) await wait(500);
      if (live()) {
        stopped = true;
        stop(taskId);
        const hard = Date.now() + 30_000;
        while (live() && Date.now() < hard) await wait(250);
      }
    }
    if (live()) {
      // The session would not end: it keeps its place, and the person sees why.
      addEvent(taskId, { kind: 'status', text: `${name} is closing the computer, but this chat's session there did not end, so it stays on the computer. Stop it (X) and move it with ⌘K › Run this chat on….`, action: { key: 'move' } });
      return { taskId, title, working, stopped, moved, wip };
    }
    // The folders on the computer: what the agent did not push (or a task that was idle with work left there), in
    // its folder and every other checkout it worked in (a worktree next to it); in a checkout another task there
    // works in too, only the files this task edited.
    let dir = '';
    if (macConnected(person) && sessionId) {
      try {
        dir = macCwd(person, cwd);
        const own = touchedOf(dir, getEvents(taskId));
        const others = peers.filter((p) => p.id !== taskId).flatMap((p) => {
          const theirs = macCwd(person, p.cwd);
          return [...touchedOf(theirs, p.events).dirs.keys()];
        });
        const r = await execOnMac(person, { script: wipAllScript(own, others, taskId, `WIP: ${title} (Taskdesk, closing the computer)`), cwd: macStatus(person).info?.home ?? dir, taskId, label: 'Push work in progress', timeoutMs: 90_000 });
        wip = parseWips(r.out.toString(), r.code, dir);
      } catch (e) {
        wip = [{ dir: dir || 'the folder', result: { kind: 'failed', reason: (e as Error).message } }];
      }
    } else if (sessionId) wip = [{ dir: 'the folder', result: { kind: 'failed', reason: 'the computer is not connected' } }];
    macTries.delete(taskId);
    const timer = failoverTimers.get(taskId);
    if (timer) clearTimeout(timer);
    failoverTimers.delete(taskId);
    updateTask(taskId, { place: undefined, macWait: null });
    moved = true;
    const line = wipLines(wip);
    const goesOn = working || closingHeld.has(taskId);
    activity(taskId, 'place', `Moved to ${server}: ${name} is closing the computer`);
    addEvent(taskId, { kind: 'status', text: `${name} is closing the computer, so this chat moved to ${server}.${stopped ? ' Its step there did not end within a minute and was stopped.' : ''}${line ? ` ${line}` : ''}${goesOn ? ' It goes on here now.' : ''}` });
  } finally {
    closingTasks.delete(taskId);
  }
  // On the server now: the continue note for a task that was working, with what came meanwhile.
  const held = closingHeld.get(taskId) ?? [];
  closingHeld.delete(taskId);
  const now = getTask(taskId);
  if (now && now.status !== 'archived' && !running.has(taskId) && (working || held.length)) {
    const note = working ? continueNote(name, server, wipLines(wip), stopped) : '';
    const noteEv = note ? addEvent(taskId, { kind: 'user', text: note, by: 'system', mode: 'continue' }) : null;
    const text = [note, ...held.map((h) => h.text)].filter(Boolean).join('\n\n');
    const last = held[held.length - 1];
    const by: UserBy = held.some((h) => h.by === 'person') ? 'person' : 'system';
    if (by === 'person') placeOk.add(taskId); // the placement chose already: this server
    void asPerson(now.owner ?? null, () => runTurn(now, text, last?.mode ?? 'continue', by, last?.askId, false, last?.who ?? name, [...(noteEv ? [noteEv.id] : []), ...held.flatMap((h) => h.evIds)])).catch((e) => console.error(`[${taskId}] go on after closing: ${String(e)}`));
  }
  return { taskId, title, working, stopped, moved, wip };
}

/** A message for the session and the chat events (user messages) it carries. `keep`: a turn's first message, the
 *  messages it is made of, in order: each waits on its own for the next turn when no engine read them, so Delete on one
 *  leaves the others (#3371). `note`: Taskdesk's own message, which waits only when no session started (else the next
 *  turn writes it again). */
type Pushed = HeldPrompt;

/** Messages for a running session. The person's replies go in while the agent works; the CLI acknowledges each one it reads. */
export class Inbox implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = [];
  private waiter: ((r: IteratorResult<SDKUserMessage>) => void) | null = null;
  closed = false;
  /** Pushed but not yet acknowledged by the CLI, by uuid. */
  readonly unread = new Map<string, Pushed>();
  /** Pushed after the inbox closed: they start the next turn. */
  readonly late: Pushed[] = [];
  /** "Send now" on one queued message: the ones the person queued after it. They stay queued and go into the next
   *  turn as queued messages, right after its first message (they are not sent now with it). */
  readonly held: Pushed[] = [];
  /** Optional hook called when a message enters the open inbox (used by steerable engines without an async iterator). */
  onPush?: () => void;
  /** `taskId`: the chat events of a message learn its uuid (rewind, cancel). */
  private taskId?: string;
  constructor(taskId?: string) {
    this.taskId = taskId;
  }

  /** Whether any pushed messages are still waiting in the JS buffer (not yet taken by the engine). */
  hasPending(): boolean {
    return this.items.length > 0;
  }

  /** `queued`: the message goes into a running turn (it shows "Queued" until the CLI reads it); a turn's first message does not. */
  push(text: string, evIds: string[] = [], queued = true): string | null {
    if (this.closed) {
      this.late.push({ text, evIds });
      if (this.taskId) for (const id of evIds) patchEvent(this.taskId, id, { queued: true });
      return null;
    }
    const msg = this.add(text, evIds, queued);
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w({ value: msg, done: false });
    } else {
      this.items.push(msg);
      this.onPush?.();
    }
    return msg.uuid!;
  }
  /** The turn's opening messages: its own (not queued), then the ones held after a "Send now" (queued). They go in
   *  front of what came while the turn was starting (routing, uploads, login), so Claude Code reads them first. Runs
   *  before Claude Code reads the inbox. Returns the uuid of its own message (null: the inbox was closed). */
  open(text: string, evIds: string[]): string | null {
    const held = this.held.splice(0);
    if (this.closed) {
      const uuid = this.push(text, evIds, false);
      for (const p of held) this.push(p.text, p.evIds);
      return uuid;
    }
    const older = [...this.unread];
    const msgs = [this.add(text, evIds, false), ...held.map((p) => this.add(p.text, p.evIds, true))];
    // unread keeps the order Claude Code reads in: Send now and left() go by it.
    for (const [uuid, p] of older) {
      this.unread.delete(uuid);
      this.unread.set(uuid, p);
    }
    this.items.unshift(...msgs);
    return msgs[0].uuid!;
  }
  private add(text: string, evIds: string[], queued: boolean): SDKUserMessage {
    const uuid = randomUUID();
    this.unread.set(uuid, { text, evIds });
    if (this.taskId) for (const id of evIds) patchEvent(this.taskId, id, { uuid, queued });
    return { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, uuid } as unknown as SDKUserMessage;
  }
  /** The CLI read the message: its events learn where they sit in the session. */
  ack(uuid: string, ref: { parentUuid: string | null | undefined; sessionId: string | null }) {
    const p = this.unread.get(uuid);
    this.unread.delete(uuid);
    if (p && this.taskId) for (const id of p.evIds) patchEvent(this.taskId, id, { queued: false, parentUuid: ref.parentUuid, ...(ref.sessionId ? { sessionId: ref.sessionId } : {}) });
  }
  /**
   * Claude Code is done with a message it never read (a hook blocked it, or it did not answer in time): it is no longer
   * unread, so the turn can end. Returns it, or null when the CLI had read it (or it is not this session's).
   */
  dropped(uuid: string): Pushed | null {
    const p = this.unread.get(uuid);
    if (!p) return null;
    this.unread.delete(uuid);
    return p;
  }
  /** Takes back a message the CLI has not been given yet. */
  unpush(uuid: string): boolean {
    const i = this.items.findIndex((m) => (m as { uuid?: string }).uuid === uuid);
    if (i < 0) return false;
    this.items.splice(i, 1);
    this.unread.delete(uuid);
    return true;
  }
  /** Every message this session did not read, in the order they go to a next session. `except`: one left out (the
   *  turn's first message, which settleTurn keeps by its parts). */
  left(except?: string): Pushed[] {
    return [...[...this.unread].filter(([uuid]) => uuid !== except).map(([, p]) => p), ...this.late, ...this.held];
  }
  /** Takes out the messages the SDK has not taken yet (a detach: they wait in the task's queue). */
  takeUnsent(): Pushed[] {
    const out: Pushed[] = [];
    for (const m of this.items.splice(0)) {
      const uuid = (m as { uuid?: string }).uuid;
      const p = uuid ? this.unread.get(uuid) : undefined;
      if (uuid) this.unread.delete(uuid);
      if (p) out.push(p);
    }
    return out;
  }
  /** Takes out waiting messages for mid-turn steering while keeping them in `unread` until the engine consumes them. */
  takeForSteer(): Array<{ uuid: string; p: Pushed }> {
    const out: Array<{ uuid: string; p: Pushed }> = [];
    for (const m of this.items.splice(0)) {
      const uuid = (m as { uuid?: string }).uuid;
      const p = uuid ? this.unread.get(uuid) : undefined;
      if (uuid && p) out.push({ uuid, p });
    }
    return out;
  }
  /** A message an earlier service gave the CLI and the CLI has not acknowledged yet (a reattach). */
  restore(uuid: string, p: Pushed) {
    this.unread.set(uuid, p);
    this.restored.add(uuid);
  }
  /** Messages an earlier service wrote to the CLI (restore): this attach never writes them itself. */
  private readonly restored = new Set<string>();
  /** A message an earlier service counted as given is still unread. */
  hasRestored(): boolean {
    return [...this.restored].some((uuid) => this.unread.has(uuid));
  }
  /** Takes out the restored messages Claude Code never acknowledged (lostRestored): they are no longer unread. */
  takeRestored(): Pushed[] {
    const out: Pushed[] = [];
    for (const uuid of this.restored) {
      const p = this.unread.get(uuid);
      this.unread.delete(uuid);
      if (p) out.push(p);
    }
    this.restored.clear();
    return out;
  }
  /** The SDK took this message but has not written it to the CLI under the relay yet (it holds it until Claude Code
   *  answers `initialize`): nobody can take it back, and the CLI does not have it either. */
  heldBySdk(uuid: string, relay: Pick<RelayChild, 'gaveUser'> | undefined): boolean {
    return !!relay && this.unread.has(uuid) && !this.restored.has(uuid) && !relay.gaveUser(uuid) && !this.items.some((m) => (m as { uuid?: string }).uuid === uuid);
  }
  /**
   * A detach of a session under the relay: takes out every message the CLI was never given (`given` false), in the
   * order they were pushed, with the ones the SDK has not taken yet. The SDK takes a message from the inbox before it
   * writes it: while Claude Code has not answered `initialize` it holds them in its own memory (its prompt hold), and
   * those die with this service. Counted as "given", they were restored after the restart as unread, never sent again,
   * and kept the session open for good (a session that answered `initialize` only after 7 minutes).
   */
  takeNotGiven(given: (uuid: string) => boolean): Pushed[] {
    const out: Pushed[] = [];
    for (const [uuid, p] of [...this.unread]) {
      if (this.restored.has(uuid) || given(uuid)) continue;
      this.unread.delete(uuid);
      out.push(p);
    }
    // Not taken by the SDK yet, so never given either: their entries were taken above, in order.
    this.items.splice(0);
    return out;
  }
  /** The messages no session will read (a stop, an error): they lose their "Queued" mark. */
  settle() {
    if (!this.taskId) return;
    for (const p of this.left()) for (const id of p.evIds) patchEvent(this.taskId, id, { queued: false, sendingNow: false });
  }
  close() {
    this.closed = true;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w({ value: undefined, done: true });
    }
  }
  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        const item = this.items.shift();
        if (item) return Promise.resolve({ value: item, done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((r) => {
          this.waiter = r;
        });
      },
    };
  }
}

type Run = {
  abort: AbortController;
  inbox: Inbox;
  outcome: TurnOutcome;
  mode: Mode;
  /** Background subagents still running: the session stays open for them (closing it would end them). */
  live: Set<string>;
  /** The last turn ended (a result came) and no new one started yet. */
  idle: boolean;
  idleTimer?: NodeJS.Timeout;
  /** The session is idle while messages restored from before a restart are still unread (checkRestored). */
  lostTimer?: NodeJS.Timeout;
  /** Server mode: the Claude account this session runs on (its usage limits count for that account). */
  account?: string | null;
  /** Multiplayer: the systemd unit the session runs in (stop goes through the run-as wrapper). */
  unit?: string;
  /** Multiplayer: why the run-as wrapper refused to start the session (its "taskdesk-as: …" line), and when its
   *  stderr ended (the SDK may report the exit before the last stderr line came in). */
  refusal?: string | null;
  stderrEnd?: () => Promise<void>;
  /** The session's stderr when Taskdesk spawned Claude Code itself (stderrtail.ts): the reason of a bare exit. */
  stderrTail?: StderrTail;
  /** The task's state before the person's message that started this turn: a turn that only answered questions
   *  goes back to it. */
  before?: { status: Task['status']; pending: Task['pending'] };
  /** The person's message that started this turn asked something (or was an Explain click). */
  asked?: boolean;
  /** The chat events of the person's message that started this turn: marked `asks` when the turn only answered it. */
  askedIds?: string[];
  /** ask_user refused a card once in this turn because the person's question had no answer yet (`askBeforeAnswer`). */
  answerFirst?: boolean;
  /** A scheduled run: the task's state before it (a quiet run keeps a reply or done card that still waits). */
  prior?: { status: Task['status']; pending: Task['pending'] };
  /** The Claude Code session (cancel a queued message). */
  q?: ReturnType<typeof query>;
  /** The last conversation entry seen in the session: the parent of the next message the CLI reads. */
  lastUuid: string | null | undefined;
  /** Tool calls of the main thread that started and have no result yet (drain waits until none is open). */
  tools: Set<string>;
  /** Stop count when this turn left `running`: a Stop after it supersedes what `settleTurn` does next. */
  stopCount?: number;
  /** The service stops (drain): the session was ended at a safe point and goes on after the restart, or the person
   *  stopped it meanwhile and the task already says so (stopInDrain). No afterTurn. */
  parked?: boolean;
  /** This run attached again to a session that outlived a restart of the service (reattach). */
  reattached?: boolean;
  /** This turn's streamed output (stream_event): all events, and the main thread's text pieces sent on as `delta`.
   *  Logged at the end of each turn, so a session whose text does not stream shows where it stops. */
  streamed?: Streamed;
  /** Claude Code under the relay (multiplayer): the session outlives a restart of the service (detach, reattach). An
   *  Antigravity turn under the relay, and a Codex turn after a reattach, have one too. */
  relay?: RelayChild;
  /** A Codex or Antigravity turn under the relay: what a detach keeps of it (null: not at a point it can let go). */
  engine?: { snap: () => EngineSnap | null };
  /** The engine this running turn started on: switching the task's provider mid-turn does not change how this turn runs. */
  engineKind?: Engine;
  /** Whether this running turn can take queued messages mid-turn (false once closed or downgraded to next-turn queueing). */
  liveMessages?: boolean;
  /** The engine turn has begun executing (past startup/initialization), so Send now aborts instead of deferring to openingReplies. */
  started?: boolean;
  /** The drain is letting go of this session (detach): it goes on in its relay and here after the restart. */
  detaching?: boolean;
  /** The turn's own message for the agent (with the messages no session read before it), without the cards still
   *  open: kept for the next turn, by its `keep`, when no engine read it (settleTurn). */
  first?: Pushed;
  /** Claude Code: the uuid of the turn's first message in the inbox (its acknowledgement sets `outcome.read`). */
  firstUuid?: string | null;
  /** When readSession last got a message (the detach waits until the SDK has handed on what it read). */
  lastMsgAt?: number;
  /** Claude Code's last word on a message it did not take (`system/informational` with `prompt_submit_outcome`). */
  promptBlocked?: PromptBlock | null;
  /** Chat events of messages already sent again once after a drop (no second try). */
  resent?: Set<string>;
  /** Messages Taskdesk itself is taking back from the CLI (Send now, Delete): their "cancelled" end is no drop. */
  cancelling?: Set<string>;
  /** Tool call ids → their chat events (kept by a detach, so a result after the restart finds its row). */
  toolEvents?: Map<string, string>;
  /** Codex's file changes are counted by git one after the other (codexChangeCounts): the base of the next one (the
   *  turn's snapshot, then the tree after the last change), and the chain that keeps them in order. */
  diffBase?: string;
  diffChain?: Promise<void>;
  /** The main thread's thinking block being streamed: its index, its start, and how long it took once it stopped. */
  thinking?: { index: number; from: number; ms?: number; ev?: string };
  /** "Send now" interrupted the turn: its end is not an error, the queued messages start the next turn at once. */
  sendNow?: boolean;
  /** Send now before the engine has received its opening prompt. */
  sendAtStart?: Set<string>;
  /** A slash command must run alone. */
  commandOnly?: boolean;
  /** The session has taken its first step (an assistant message or stream event). Claude Code loses an interrupt
   *  that comes before that (a Send now right after a turn started hung the session), so it waits for this. */
  stepped?: boolean;
  /** The interrupt of a Send now that waits for the first step. */
  onStep?: () => void;
  /** The turn runs in a fresh scheduled run's own session (Task.freshRun), not the task's. */
  fresh?: boolean;
  /** The fresh run goes on later by itself (a retry, a limit): its session stays the task's fresh run. */
  keepFresh?: boolean;
  /** The session compacted (Claude Code): the boundary it wrote. `manual`: the person asked for it (/compact, ⇧C), so
   *  the turn is only that command and the orchestrator stays out; `auto`: Claude Code compacted at the window.
   *  `row`: the chat row (the sizes); `summary` is patched into it when Claude Code sends the summary. */
  compact?: { before: number; after?: number; manual: boolean; summary?: string; row: string };
  /** The turn is only the person's `/compact`: when it fails there is no work to go on with (settleTurn). A message that
   *  comes while it runs makes it an ordinary turn. */
  compactOnly?: boolean;
};
const running = new Map<string, Run>();
/** Tasks whose current turn is a scheduled workflow run (no orchestrator at the end). */
const scheduledRuns = new Set<string>();
/** The job of a scheduled run in progress (per task): its end counts toward the job's failures (FAIL_PAUSE). */
const runJobs = new Map<string, string>();
/** The model of a task's next scheduled run (WorkflowJob.model), for a run in the task's own session. */
const runModels = new Map<string, string>();
/** Tasks whose gate runs right now (a slow gate never starts twice). */
const gating = new Set<string>();

/** Session ids of a turn: a fresh run's go to its FreshRun, everything else to the task. */
/** The WhatsApp chat task (whatsapp.ts), not incognito. */
const isChat = (task: Task) => task.channel === 'whatsapp' && !task.incognito;
/** When the compaction of a task starts: its own window, the chat's smaller one (CHAT_WINDOW), else the default. */
const windowOf = (task: Task) => task.contextWindow ?? (isChat(task) ? CHAT_WINDOW : getSettings(task.owner ?? currentPerson()).fullContext ? FULL_WINDOW : null);
/** The home folder of a task's owner (its agents' ~/.claude). */
const homeOf = (task: Task) => {
  const p = task.owner ? getPerson(task.owner) : null;
  return p ? kitHome(p) : os.homedir();
};
/** The time of the person's last message before this one (not the events of this message). */
function lastPersonAt(taskId: string, skip: string[]): number | null {
  const evs = getEvents(taskId);
  for (let i = evs.length - 1; i >= 0; i--) {
    const e = evs[i];
    if (e.kind === 'user' && e.by === 'person' && !skip.includes(e.id)) return e.at;
  }
  return null;
}
/** The WhatsApp chat: after a compaction its open threads and recent chat come back into context (chatlog.ts). */
function chatHooks(task: Task, fresh: boolean): Options['hooks'] | undefined {
  if (!isChat(task) || fresh) return undefined;
  return {
    SessionStart: [
      {
        matcher: 'compact',
        hooks: [
          async () => ({
            hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: compactChatContext(task) },
          }),
        ],
      },
    ],
  };
}

/** What a chat task's session gets after a compaction: its open threads and the last two days (chatlog.ts). Claude Code
 *  through chatHooks, Codex through its own SessionStart hook (kit/hooks/chat-context.mjs → `chatContextFor`). */
function compactChatContext(task: Task): string {
  return chatContext(task.owner ?? null, chatNotesDir(task.owner ?? null, homeOf(task)), ownerName(task), 'compact', Date.now(), isMultiplayer() ? homeOf(task) : undefined, personZone(task.owner));
}

/** The chat context for the Codex hook's request (index.ts, `/mcp/<task>/.chat-context`, task token checked there);
 *  null for a task that is no chat. */
export function chatContextFor(taskId: string): string | null {
  const task = getTask(taskId);
  return task && isChat(task) ? compactChatContext(task) : null;
}

/** The address of that request for a Codex turn (codexHooks). */
export const CHAT_CONTEXT = '.chat-context';

/** The step list's rule next to each message: the same rule in the long system prompt (`agentAppend`) alone was not
 *  enough, Sonnet made no list for any of four messages with 2–3 tasks; with this line beside the message it did. */
function stepListHooks(taskId: string): NonNullable<Options['hooks']>['UserPromptSubmit'] {
  return [{ timeout: PROMPT_HOOK_TIMEOUT_S, hooks: [async () => ({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: stepListNote(taskId) } })] }];
}
/** Seconds Claude Code waits for that hook's answer before it drops the person's message. Its own default (30 s) was
 *  shorter than a service restart: a message that came in during one was lost and the task showed Working for hours.
 *  The answer comes at once, so this only matters while the service is away. */
export const PROMPT_HOOK_TIMEOUT_S = 180;

/** The rule, plus the steps still open in the task's list (also a list the person no longer sees, so the agent closes it). */
export function stepListNote(taskId: string, planTool?: string): string {
  const plan = planOf(getEvents(taskId), { stale: true }) ?? [];
  const open = plan.filter((p) => p.status !== 'completed');
  const rule = planTool ? stepListReminder(planTool) : STEP_LIST_NOTE;
  return open.length ? `${rule}\n${openStepsNote(open, plan.length, planTool)}` : rule;
}

/** The plan tool of each engine without Claude Code's prompt hook: the step list's rule goes in front of the message. */
const PLAN_TOOL: Record<string, string> = { codex: 'update_plan', antigravity: 'update_steps', loop: 'TodoWrite', acp: 'your plan tool' };

/** The hooks of a session: the chat's (above), the step list's rule (not in the WhatsApp chat, which has no step list)
 *  and, for a session on this server, the heavy-job slots (heavy.ts). Notes about other chats that work on the same
 *  thing (overlap.ts) reach a working agent after its next tool call. */
function sessionHooks(task: Task, fresh: boolean, here: boolean): Options['hooks'] | undefined {
  const chat = chatHooks(task, fresh);
  const heavy = here && heavyOn() ? heavyHooks() : null;
  const steps = isChat(task) || task.incognito ? null : stepListHooks(task.id);
  if (!heavy && !steps) return chat;
  return { ...(chat ?? {}), ...(steps ? { UserPromptSubmit: steps, PostToolUse: overlapHooks(task.id) } : {}), ...(heavy ? { PreToolUse: heavy } : {}) };
}

/** A note waiting for a working agent (overlap.ts `tell`) after its next tool call. */
function overlapHooks(taskId: string): NonNullable<Options['hooks']>['PostToolUse'] {
  return [{ hooks: [async () => {
    const note = takePending(taskId);
    return note ? { hookSpecificOutput: { hookEventName: 'PostToolUse' as const, additionalContext: note } } : {};
  }] }];
}

/** The fresh run (of possibly several ended ones with an open card, #1812) whose own card `freshSession` names, or
 *  null when it names none of them (also when there are none to search). */
export function freshCardFor(cards: FreshRun[] | null | undefined, freshSession: string | undefined): FreshRun | null {
  if (!cards?.length || !freshSession) return null;
  return cards.find((c) => c.sessionId === freshSession) ?? null;
}

/** `cards` with `used` taken out (by identity): the other fresh runs' open cards (#1812) stay, so their own answer
 *  still finds them later. `null`, not an empty array, once none are left. */
export function withoutFreshCard(cards: FreshRun[] | null | undefined, used: FreshRun | null): FreshRun[] | null {
  if (!cards?.length) return null;
  const rest = used ? cards.filter((c) => c !== used) : cards;
  return rest.length ? rest : null;
}

function saveSession(taskId: string, patch: { sessionId?: string; sessionProvider?: string | null; lastUuid?: string | null }) {
  if (!running.get(taskId)?.fresh) return updateTask(taskId, patch);
  const fr = getTask(taskId)?.freshRun;
  if (fr) updateTask(taskId, { freshRun: { ...fr, ...patch } });
}

/** The session (Claude) or thread (Codex) this run works in: a fresh run's own (freshRun), else the task's. saveSession writes it. */
function runSessionId(taskId: string, run: Run): string | null | undefined {
  const t = getTask(taskId);
  return run.fresh ? t?.freshRun?.sessionId : t?.sessionId;
}

/** The protected connectors (vault.ts) of the task's person, and for a Bot of its manager and team, for a session on
 *  this server: through Taskdesk's own endpoint, which asks the account's person on their phone before any tool call
 *  (vaultmcp.ts); never a gateway directly. */
function vaultServers(task: Task): Record<string, McpServerConfig> {
  if (!isMultiplayer() || !task.owner) return {};
  const out: Record<string, McpServerConfig> = {};
  for (const c of taskVaults(task)) {
    out[c.name] = { type: 'http', url: `http://127.0.0.1:${PORT}/vaultmcp/${task.id}/${c.name}`, headers: { 'x-taskdesk': '1', [MCP_TOKEN_HEADER]: mcpTokenFor(task.id) } } as McpServerConfig;
  }
  return out;
}

/** The taskdesk tools a Claude Code session always has in its prompt: the ones that end a turn, and a fresh run's
 *  input. The rest load through tool search when the agent needs them (their names stay listed), like any connector's,
 *  so a session starts about as small as plain Claude Code. Without tool search (some custom endpoints) all load. */
export const ALWAYS_LOADED = new Set(['ask_user', 'report_done', 'run_input']);

/** The taskdesk tools as an in-process MCP server for a Claude Code session. */
function taskdeskServer(taskId: string, outcome: TurnOutcome) {
  return createSdkMcpServer({
    name: 'taskdesk',
    tools: taskdeskTools(taskId, () => outcome).map((d) => tool(d.name, d.description, d.shape, d.handler, { alwaysLoad: ALWAYS_LOADED.has(d.name) })),
  });
}

function summarizeInput(name: string, input: Record<string, unknown>): string {
  const pick = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '');
  const s =
    pick('description') || pick('command') || pick('file_path') || pick('pattern') || pick('url') || pick('query') || pick('prompt') || pick('skill');
  if (s) return s.split('\n')[0].slice(0, 160);
  // No field says it: the item model's label (web/toolitem.ts), never the input as JSON (older phone apps show this).
  return toolItem({ name, input }).label;
}

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (c && typeof c === 'object' && 'text' in c ? String((c as { text: unknown }).text) : c?.type === 'image' ? '[image]' : ''))
      .join('\n');
  }
  return '';
}

// TASKDESK_SESSION: taskdesk's awake hooks skip these sessions; Taskdesk's own keep awake (awake.ts, ⇧W) decides.
// CLAUDE_CODE_AUTO_COMPACT_WINDOW: sessions compact at this context size (compactWindow in env.ts), not near 1M tokens.
/** A Bot's session knows its autonomy level, so the kit's merge guard can hold a merge (below 2) or a deploy (below 3). */
const botLevelEnv = (t: { bot?: { level?: number } | null }): Record<string, string> => (t.bot ? { TASKDESK_BOT_LEVEL: String(t.bot.level ?? 1) } : {});
// CLAUDE_CODE_ENABLE_TODO_TOOLS: Claude Code's step list (TaskCreate/TaskUpdate) also in SDK sessions, where it is off
// by default; the web shows it above the reply box and in the details panel (web/plan.ts).
const sdkEnv = (extra: Record<string, string> = {}) => cleanEnv({ TASKDESK_SESSION: '1', CLAUDE_CODE_ENABLE_TODO_TOOLS: '1', ...compactEnv(), ...extra });

/** Environment of a Claude Code session on this provider: no Anthropic key or token from the service (the key comes through apiKeyHelper).
 * On Claude in server mode the session gets the server's Claude token (the Mac's CLI reads its Keychain instead). */
function providerEnv(p: Provider, model: string, login: Record<string, string> = p.kind === 'claude' ? claudeLogin().env : {}): Record<string, string> {
  const env = sdkEnv(p.kind === 'claude' ? login : claudeEnv(p, model));
  if (p.kind !== 'claude') for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']) delete env[k];
  return env;
}

/**
 * The settings and secrets of a Claude Code session on another provider that does not run as this service on this
 * machine: as the owner on a shared Taskdesk (ownerSession), or on another place (portableSession). Null: a session
 * here as the service, which reads the key through claudeSettings' helper. Claude itself: `{ secrets: {} }`.
 */
export function sessionOn(p: Provider, model: string, owner: Pick<Person, 'id'> | null, place: Place): ReturnType<typeof ownerSession> | null {
  if (isRemote(place) || isMacPlace(place)) return portableSession(p, model, owner?.id ?? null);
  return owner ? ownerSession(p, model, owner.id) : null;
}

/** A turn whose task names a provider that no longer exists (removed in Settings): matched in settleTurn (#1369). */
export const REMOVED_PROVIDER = /The provider "[^"]*" of this (?:task|chat) was removed\./;

/** A provider that is gone never falls back to Claude quietly. */
function providerOf(task: Task): Provider {
  const p = getProvider(task.provider);
  if (task.provider && p.id !== task.provider) throw new Error(`The provider "${task.provider}" of this chat was removed. Pick another model: ⌘⇧M (⌘K → Model…).`);
  return p;
}

/** A place that is gone never falls back to this Mac quietly. */
function placeOf(task: Task): Place {
  const p = getPlace(task.place);
  if (task.place && task.place !== 'mac' && p.id !== task.place) throw new Error(`The place "${task.place}" of this chat was removed. Pick another one: ⌘K → Run this chat on….`);
  return p;
}

function placeNote(place: Place, localCwd: string, cwd: string, n: string) {
  if (isMacPlace(place))
    return `
## This place: ${n}'s Mac
This chat runs on ${n}'s Mac ${place.name}, not on the server ${hubName()}: ${n} put it here. Taskdesk on the Mac started you there and streams this session to the server; the cards and tools stay the same. This overrides what the text above says about the server: here you have the Mac's screen apps, its Chrome (Claude in Chrome), Keychain, launchd, Xcode, local files and localhost, and ${n}'s own Claude setup on the Mac (instructions, skills, hooks, memory, MCP servers). Do Mac work directly with Bash; \`run_on_mac\` is not needed here.
Your folder ${cwd} is the Mac's copy of ${localCwd} on the server: a separate checkout, so share work through git (commit, push, PR). Paths you put into \`media\` are copied to the server for the card.
${n} may be using the Mac right now: do not quit apps, close windows, switch accounts or change system settings unless the task asks for it. The session ends when the Mac goes offline or to sleep; it can be resumed later.
`;
  if (isServer())
    return `
## This place
You run on ${place.name} (\`ssh ${place.ssh}\`), not on the server ${hubName()} where Taskdesk runs, to save its memory. Everything else is the same: the same Claude account, instructions, skills, hooks and memory, and the same connectors with the same logins (they run on ${hubName()}). \`gh\` and \`git push\` use the GitHub login of ${hubName()}.
Your folder ${cwd} is this machine's copy of ${localCwd} on ${hubName()}: a separate checkout, so share work through git (commit, push, PR). Paths you put into \`media\` are copied to ${hubName()} for the card. Check web work with headless Chromium here, or deploy a preview.
`;
  return `
## This place
You run on ${place.name} (\`ssh ${place.ssh}\`), not on ${userName()}'s Mac, to save the Mac's memory. Everything else is the same: the same Claude account, instructions, skills, hooks and memory, and the same connectors with the same logins (they run on the Mac, so chrome-devtools drives ${userName()}'s Chrome on the Mac; it cannot open localhost of this machine). \`gh\` and \`git push\` use ${userName()}'s GitHub login.
Your folder ${cwd} is this machine's copy of ${localCwd} on the Mac: a separate checkout, so share work through git (commit, push, PR), never by telling ${userName()} about a local file. Paths you put into \`media\` are copied to the Mac for the card. To check a web app you run here in ${userName()}'s Chrome, deploy a preview, or move this chat to the Mac (\`use_place\` "mac", thisTask).
`;
}

/** The same for an agent of another engine (Antigravity, an ACP agent) on an SSH place: it has that machine's own
 *  sign-in and git login there, only its Taskdesk tools and connectors come from here. */
function agentPlaceNote(place: Place, localCwd: string, cwd: string, agent: string, n: string) {
  const hub = isServer() ? hubName() : 'the computer Taskdesk runs on';
  if (isMacPlace(place))
    return `
## This place: ${n}'s computer
This chat runs on ${n}'s computer ${place.name}, not on ${hub}: ${n} put it here. Taskdesk there started you and passes this session to the server; the cards and tools stay the same. This overrides what the text above says about the server: here you have that computer's apps, files and localhost, and ${agent}'s own sign-in and setup there; \`run_on_mac\` is not needed here. \`git\` and \`gh\` use that computer's own logins.
Your folder ${cwd} is that computer's copy of ${localCwd} on ${hub}: a separate checkout, so share work through git (commit, push, PR). Paths you put into \`media\` are copied to ${hub} for the card.
${n} may be using the computer right now: do not quit apps, close windows, switch accounts or change system settings unless the task asks for it.
`;
  return `
## This place
You run on ${place.name} (\`ssh ${place.ssh}\`), not on ${hub}. Your Taskdesk tools and connectors are the same (they run on ${hub}). ${agent} here uses this machine's own sign-in, and \`git\` and \`gh\` use this machine's own logins.
Your folder ${cwd} is this machine's copy of ${localCwd} on ${hub}: a separate checkout, so share work through git (commit, push, PR). Paths you put into \`media\` are copied to ${hub} for the card.
`;
}

/** A conversation's session in the Inbox: its note (prompts.ts inboxThreadNote) with its channel's writing style. */
function inboxAppend(task: Task): string {
  if (task.incognito || task.channel !== 'inbox') return '';
  const d = readInbox(task.owner ?? null);
  if (d.manager === task.id) return inboxManagerNote(ownerName(task), d.sources, d.rules);
  const t = threadOfTask(task.owner ?? null, task.id);
  if (!t) return '';
  return inboxThreadNote(ownerName(task), t, d.sources.find((s) => s.id === t.source), d.rules);
}

function projectAppend(task: Task): string {
  if (task.incognito || task.channel) return '';
  return projectInstructions(task, getSettings(task.owner ?? null).sidebar);
}

/** Card media from another place: copied to this Mac so the app can play them. */
export async function placeMedia(taskId: string, media: string[]): Promise<string[]> {
  const t = getTask(taskId);
  // The place of the running session: the task may have moved during the turn.
  return t ? fetchFiles(getPlace(t.sessionPlace ?? t.place, t.owner ?? null), media, taskId, t.owner ?? null) : media;
}

/** A Bot's team by name, for its wake-up note (bots.ts botNote): owner, team, manager. Undefined without a team. */
function botNames(t: Task): { owner: string; team: string[]; manager: string } | undefined {
  const team = (t.bot?.team ?? []).filter((p) => p !== t.owner);
  if (!t.bot || !team.length) return undefined;
  const nm = (id: string) => getPerson(id)?.name ?? id;
  return { owner: ownerName(t), team: team.map(nm), manager: t.bot.manager && t.bot.manager !== t.owner ? nm(t.bot.manager) : ownerName(t) };
}

/** The other Bots on a Bot's team in the org (same company and unit, still at work), as "🤖 Name" for its note. */
function botPeers(t: Task): string[] {
  const b = t.bot;
  if (!b?.unit) return [];
  const unit = b.unit.toLowerCase();
  const co = (b.company ?? '').trim().toLowerCase();
  return listTasks()
    .filter((o) => o.id !== t.id && o.bot && o.bot.unit?.toLowerCase() === unit && (o.bot.company ?? '').trim().toLowerCase() === co && (o.status !== 'archived' || !!o.workflow?.jobs?.length))
    .map((o) => botTitle(o.bot!))
    .sort();
}

/** The name of a person (multiplayer), for the agent and the orchestrator. */
const personName = (id: string) => getPerson(id)?.name ?? id;

/**
 * Send a message to the task's agent. While it works, the message goes into the running session at once.
 * `opts.person`: who typed it (multiplayer; default the person in scope). A teammate's message tells the agent who wrote.
 * Everything the turn does runs in the scope of the task's owner (their settings, places, terminals).
 */
/** `opts.explain`: an "Explain this option" click (asks.ts explainText), the note only the agent reads: a question of
 *  the person that answers no card and leaves the task's state (and a running turn's mode) alone. */
/** `opts.voice`: a voice message (voice.ts) along with `text` (the typed part, may be empty). The chat shows it at once;
 *  the agent reads it when its transcript is ready. Every message waits for the voice messages sent before it.
 *  `opts.hold`: the chat shows the message at once, the agent reads it after `hold` (a new task's folder or place
 *  choice); every later message waits for it too. The chat's order is always the order things were sent. */
export async function send(taskId: string, text: string, mode: Mode, by: UserBy = 'person', askId?: string, opts: { person?: string | null; explain?: string; verbatim?: boolean; voice?: VoiceRef; hold?: Promise<unknown>; /** a person's act hands the task new work (a merge): the event moves on like their message */ handover?: boolean; /** only resumes a stopped turn (store.ts user event `resume`) */ resume?: boolean; /** a question on a card (cardqa.ts): the card shows it with its answer */ cardQ?: CardQRef; /** for the agent only, before the text (the chat shows the text alone): an Inbox chat's first message says which conversation it is about */ context?: string; /** who or what sent it, finer than `by` (a scheduled job): the item's origin (shared/items/chatitem.ts) */ origin?: Origin } = {}) {
  await untilRewound(taskId);
  let task = getTask(taskId);
  if (!task) return;
  // An Inbox conversation's session the person talks to themselves becomes a task of their lists (Active).
  // Not the Inbox manager: a fixed Bot, shown in the Bots views (inboxmanager.ts).
  if (task.channel === 'inbox' && by === 'person' && !task.listed && !isManagerTask(task)) task = updateTask(taskId, { listed: true }) ?? task;
  // Incognito (incognito.ts): the agent reads the person's own words and nothing else. What Taskdesk would say by
  // itself becomes one neutral line (`verbatim`: the text is the person's, sent again after a restart).
  if (task.incognito && by !== 'person' && !opts.verbatim) text = INCOGNITO_CONTINUE;
  if (task.incognito) opts = { ...opts, explain: undefined };
  const gate = voiceGate(taskId, opts.voice?.id, opts.hold);
  if (gate.before || gate.result) {
    // Shown now, read by the agent after the transcript (and the voice messages before it).
    const from = by === 'person' && isMultiplayer() ? (opts.person ?? currentPerson()) : null;
    const typed = text;
    const ev = addEvent(taskId, { kind: 'user', text, by, mode, ...(from ? { person: from } : {}), ...(opts.voice ? { voice: voiceMeta(opts.voice) } : {}), ...(opts.explain !== undefined ? { explain: true } : {}), ...(opts.cardQ ? { cardQ: opts.cardQ } : {}), ...(opts.resume ? { resume: true } : {}), ...(opts.origin ? { origin: opts.origin } : {}) });
    const was = { status: task.status, pending: task.pending };
    if (opts.voice && mode === 'continue' && !running.has(taskId) && task.status !== 'archived') updateTask(taskId, { status: 'working', pending: null });
    await gate.before;
    let forAgent = text;
    if (opts.voice && gate.result) {
      const r = await gate.result;
      text = joinVoice(typed, r.text);
      patchEvent(taskId, ev.id, { text, voice: voiceMeta(opts.voice, r) });
      forAgent = voiceForAgent(typed, r, opts.voice.id, !!opts.voice.asText);
    }
    task = getTask(taskId);
    if (!task) return;
    // Stopped while it was transcribed or waited (`stop` ended the transcription, STOPPED): like the messages a stop
    // leaves unread in a turn, no session reads it (the chat keeps it; Transcribe again sends it). A task still
    // Working for it stops now.
    if (stoppedSince(taskId, ev.at)) {
      if (!running.has(taskId) && task.status === 'working' && !task.busy) {
        stoppedRow(taskId);
        updateTask(taskId, { status: 'input', pending: 'stopped' });
      }
      return;
    }
    // Nothing was said and nothing typed: nothing for the agent.
    if (!forAgent.trim()) {
      if (!running.has(taskId) && task.status === 'working' && !task.busy) updateTask(taskId, was);
      return;
    }
    return deliver(task, ev, text, opts.context ? `${opts.context}\n${forAgent}` : forAgent, mode, by, askId, from, opts);
  }
  const from = by === 'person' && isMultiplayer() ? (opts.person ?? currentPerson()) : null;
  const ev = addEvent(taskId, { kind: 'user', text, by, mode, ...(from ? { person: from } : {}), ...(opts.explain !== undefined ? { explain: true } : {}), ...(opts.cardQ ? { cardQ: opts.cardQ } : {}), ...(opts.handover ? { handover: true } : {}), ...(opts.resume ? { resume: true } : {}), ...(opts.origin ? { origin: opts.origin } : {}) });
  if (opts.handover) updateTask(taskId, { autoTurns: 0 });
  return deliver(task, ev, text, opts.context ? `${opts.context}\n${text}` : text, mode, by, askId, from, opts);
}

/** After a restart: a voice message in the chat whose transcript the agent never got. */
async function resumeVoice(taskId: string, ev: Extract<ChatEvent, { kind: 'user' }>) {
  const v = ev.voice;
  if (!v) return;
  const gate = voiceGate(taskId, v.id);
  await gate.before;
  const r = await gate.result!;
  const text = joinVoice(ev.text, r.text);
  patchEvent(taskId, ev.id, { text, voice: voiceMeta(v, r) });
  const forAgent = voiceForAgent(ev.text, r, v.id, !!v.asText);
  const task = getTask(taskId);
  if (!task || !forAgent.trim()) return;
  return deliver(task, ev, text, forAgent, ev.mode, ev.by, undefined, ev.person ?? null, {});
}

/** Cancel on a voice message that is still transcribing (#1238): the engine stops, the bubble turns failed and the
 *  agent gets the audio's path as after any failed transcription (the waiting `send`, `resumeVoice` or
 *  `retryVoiceMessage` delivers it), and the messages sent after it go on. Returns an error, or null. */
export function cancelVoiceMessage(taskId: string, evId: string): string | null {
  const ev = getEvents(taskId).find((e) => e.id === evId);
  if (!ev || ev.kind !== 'user' || !ev.voice) return 'No such voice message in this chat.';
  if (ev.voice.state !== 'pending') return 'This voice message is not being transcribed.';
  if (!cancelVoice(ev.voice.id)) return 'This voice message is not being transcribed.';
  return null;
}

/** "Transcribe again" on a voice message whose transcription failed (or heard nothing): the bubble shows
 *  "Transcribing…" again, the saved recording is transcribed once more, and the agent gets the text when it is ready.
 *  Messages sent meanwhile wait for it (voiceGate), as after a new voice message. Returns an error, or null. */
export function retryVoiceMessage(taskId: string, evId: string): string | null {
  const ev = getEvents(taskId).find((e) => e.id === evId);
  if (!ev || ev.kind !== 'user' || !ev.voice) return 'No such voice message in this chat.';
  const v = ev.voice;
  if (v.state !== 'failed' && v.state !== 'empty') return v.state === 'pending' ? 'It is being transcribed already.' : 'This voice message is transcribed already.';
  if (!retryVoice(v.id)) return 'The recording is gone or is being transcribed already.';
  // The text of a failed or empty voice message is only the typed part; the agent read something of it when the
  // transcription failed (the note with the audio's path) or when text was typed with it.
  const typed = ev.text;
  // A message the task's Stop ended (STOPPED) reached no session, not even its typed part.
  const told = v.error === STOPPED ? false : v.state === 'failed' || !!typed.trim();
  patchEvent(taskId, ev.id, { voice: voiceMeta(v) });
  const gate = voiceGate(taskId, v.id);
  const asked = Date.now();
  void (async () => {
    await gate.before;
    const r = await gate.result!;
    const text = joinVoice(typed, r.text);
    patchEvent(taskId, ev.id, { text, voice: voiceMeta(v, r) });
    const task = getTask(taskId);
    const forAgent = task?.incognito ? (r.state === 'done' ? r.text.trim() : '') : retriedForAgent(typed, r, v.id, told);
    if (!task || !forAgent || task.status === 'archived' || stoppedSince(taskId, asked)) return;
    // As Taskdesk's own message, linked to no chat row: the person's message keeps its place (rewind, fork) and
    // answers no card a second time.
    await deliver(task, ev, text, forAgent, ev.mode, 'system', undefined, null, { unlinked: true });
  })().catch((e) => console.error(`[${taskId}] transcribe again: ${String(e)}`));
  return null;
}

/** The second half of `send`: the event is in the chat; hand `agentText` to the running session or start a turn.
 *  `opts.unlinked`: the text belongs to no chat row of its own (a voice message transcribed again). */
async function deliver(task: Task, ev: ChatEvent, text: string, agentText: string, mode: Mode, by: UserBy, askId: string | undefined, from: string | null, opts: { explain?: string; unlinked?: boolean }) {
  const taskId = task.id;
  const incog = !!task.incognito;
  const ids = opts.unlinked ? [] : [ev.id];
  return asPerson(task.owner ?? null, async () => {
    // A slash command of the session (web/slash.ts) goes as typed: Claude Code runs it only when the message is the
    // command alone (no note of who wrote it, no "still open" lines after it). It answers no card. While a turn runs it
    // would run in the middle of that turn (a /compact compacts the wrong turn): then it goes as a plain message with a
    // note in front, so it does not run (the reply box refuses it while the agent works; this is for other senders).
    // A teammate's message in an owned task is never a command: it would run in the owner's session as the owner, so
    // it goes as text behind the "[… wrote this, not …]" line (commandRefused in routes/tasks.ts relies on that).
    const teammate = !!(from && task.owner && from !== task.owner);
    const isCommand = !incog && !teammate && by === 'person' && opts.explain === undefined && isAgentCommand(agentText, task.commands);
    const busyRun = running.get(taskId);
    const command = isCommand && !(busyRun && !busyRun.parked && !isStopped(busyRun));
    if (isCommand && !command) agentText = `[Taskdesk: ${from ? personName(from) : ownerName(task)} sent this slash command while you worked. It runs only as a message of its own between turns, so it did not run; they can send it again when you are done.]\n${agentText}`;
    const forAgent0 = incog || command ? agentText : teammate ? `[${personName(from)} wrote this, not ${ownerName(task)}: ${personName(from)} works with ${ownerName(task)} on this Taskdesk.]\n${agentText}` : agentText;
    const forAgent = incog || command ? agentText : forAgent0 + (opts.explain ?? '');
    const who = from ? personName(from) : ownerName(task);
    // A session the service stop already ended (park) reads nothing more: the message waits for the restart.
    const run0 = running.get(taskId);
    const run = run0?.parked ? undefined : run0;
    if (run) {
      run.compactOnly = false;
      if (opts.explain !== undefined) {
        run.inbox.push(forAgent, ids);
        return;
      }
      run.mode = mode;
      const hadCard = !!(run.outcome.ask || run.outcome.done);
      // A scheduled run that put up no card of its own is at work, not lingering after one.
      const atWork = scheduledRuns.has(taskId) && !openAsks(taskId).some((a) => a.at >= (getTask(taskId)?.turnStartedAt ?? 0));
      let note = '';
      if (by !== 'orchestrator') {
        // The person answered (or the commands of a card all ran): that question is answered. A system message
        // (a scheduled run, a restart, a command result) answers no card: its run buttons and options stay.
        if ((by === 'person' || askId) && !command) note = markAnswered(taskId, askId, who, by === 'person' ? text : null, ev.id);
        if (!openAsks(taskId).length) run.outcome.ask = null;
        run.outcome.done = null;
        run.outcome.texts = [];
        updateTask(taskId, { ...(by === 'person' ? { autoTurns: 0 } : {}), lastMode: mode, ...(waitsWhileRun(taskId, by) ? {} : { status: mode === 'continue' ? 'working' : 'input', pending: mode === 'continue' ? null : 'reply' }) });
      }
      // Multiplayer: files attached to a reply are copied to the owner, as at the start of a turn.
      const owner = isMultiplayer() && task.owner ? getPerson(task.owner) : undefined;
      const text2 = await uploadsForSession(task, placeOf(task), owner ?? null, forAgent, incog, [from]);
      // The turn ended while the files were copied: the message goes to the turn running now, or starts the next one.
      // Engines without live messages (Codex, Antigravity, ACP agents) close the inbox when their turn starts: there a
      // closed inbox is a working turn, and the message waits in it for the next turn (`late`). A second turn next to
      // it would find its unit busy and stop that turn's process mid-step (a killed agy session then fails with 404).
      if (run.inbox.closed || running.get(taskId) !== run) {
        const now = running.get(taskId);
        // Check the running turn's own live state (an engine that can normally steer may have downgraded this turn to
        // next-turn queueing, e.g. /compact, an older CLI, exec fallback, reattach, or a declined steer).
        const betweenTurns = now ? now.liveMessages === false : !can(engineOf(getProvider(getTask(taskId)?.provider ?? task.provider)), 'liveMessages');
        const full = incog || command ? text2 : text2 + note + (by === 'orchestrator' ? '' : stillOpen(taskId));
        // A stopped turn keeps it in `late` for the turn after its "Stopped" row: placement (runTurn) could hold or move
        // the task while the stopped engine still shuts down.
        if (now && !now.parked && (!now.inbox.closed || betweenTurns || isStopped(now) || now.sendNow)) {
          // Replies arriving while a Send now shuts down the old step go behind the selected range.
          if ((betweenTurns || !now.q) && now.sendNow) {
            now.inbox.held.push({ text: full, evIds: ids });
            for (const id of ids) patchEvent(taskId, id, { queued: true });
            return;
          }
          now.inbox.push(full, ids);
          // A non-Claude engine (Antigravity, Codex, ACP, Loop) already showed a card (`ask_user` / `report_done`)
          // and is only lingering to finish its post-card turn. When the person answers, end that lingering turn
          // immediately so the answer starts the next turn right away instead of sitting "Queued" with "Send now".
          if (betweenTurns && now === run && (hadCard || (!!note && !atWork)) && (by === 'person' || !!askId) && !now.sendNow && !isStopped(now)) {
            now.sendNow = true;
            for (const id of ids) patchEvent(taskId, id, { queued: false, sendingNow: false });
            now.abort.abort();
          }
          return;
        }
        return void (await runTurn(getTask(taskId) ?? task, incog || command ? text2 : text2 + note, mode, by, askId, false, who, ids));
      }
      run.inbox.push(incog || command ? text2 : text2 + note + (by === 'orchestrator' ? '' : stillOpen(taskId)), ids);
      return;
    }
    await runTurn(task, forAgent, mode, by, askId, false, who, ids, opts.explain !== undefined);
  });
}

/** The agent's open questions. Merge and split cards are Taskdesk's (streams.ts): the agent never answers them. */
export const openAsks = (taskId: string) => getEvents(taskId).filter((e): e is AskEv => e.kind === 'ask' && !e.answered && !e.proposal);

/**
 * The person answered a question: the one they clicked, or else the newest (only one is open: a new card replaces the
 * older one; old data may still have more).
 * Every message of the person closes the card, also a side question ("What are the options again?"): the card goes
 * off the screen and the agent decides whether it still needs it and then puts it up again (`closedNote`).
 * Returns a note for the agent: that the card is closed now, and what ran of its commands. `who`: the name of who
 * answered; `text`: their message (null for a system message that answers a card: its commands all ran); `msgId`: the
 * person's message event.
 */
function markAnswered(taskId: string, askId: string | undefined, who: string, text: string | null, msgId?: string): string {
  const open = openAsks(taskId);
  const ev = askId ? open.find((e) => e.id === askId) : open[open.length - 1];
  if (!ev) return '';
  patchEvent(taskId, ev.id, { answered: true });
  // The message answered a card: it is never stamped `asks` at the turn's end (that stamp marks a question the card
  // stayed open for in older chats, web/dock.ts cardAnswers).
  const run = running.get(taskId);
  if (run?.askedIds && msgId) run.askedIds = run.askedIds.filter((id) => id !== msgId);
  // The agent learns that the card is gone (else it keeps pointing to it): what ran of its commands, and that it is closed.
  return answerNote(getEvents(taskId), ev, who) + (text === null ? '' : closedNote(ev, text, who));
}

/** The person's own words of a message (without what Taskdesk added for the agent), for `closedNote`. */
const ownText = (taskId: string, evIds: string[], fallback: string): string => {
  const ev = evIds.length ? getEvents(taskId).find((e) => e.id === evIds[0]) : undefined;
  return ev && ev.kind === 'user' ? ev.text : fallback;
};

/**
 * The agent closes an open question card that no longer applies (the state changed, it was solved another way). The
 * card stays in the chat, faded, with the reason.
 */
export function closeAsk(taskId: string, askId: string, reason: string) {
  const ev = closableAsks(taskId).find((e) => e.id === askId);
  if (!ev) return false;
  patchEvent(taskId, ev.id, { answered: true, closed: reason.trim().slice(0, 300) || 'No longer needed.', mac: {} });
  return true;
}

/** The cards the agent may still close: the open ones. */
export function closableAsks(taskId: string): AskEv[] {
  return getEvents(taskId).filter((e): e is AskEv => e.kind === 'ask' && (!e.proposal || e.proposal.kind === 'mac') && !(e as { closed?: string }).closed && !e.answered);
}

const STILL_OPEN = '[Taskdesk: still open';

/**
 * A scheduled run while a card of the agent waits: the task stays under Needs you with its card (the run works in the
 * background and never answers the card). Workflows go on while a card waits, so a watch does not go blind for hours.
 */
const waitsWhileRun = (taskId: string, by: UserBy): boolean => by === 'system' && scheduledRuns.has(taskId) && openAsks(taskId).length > 0;

/** A note for the agent about the questions the person has not answered yet, so it comes back to them. */
function stillOpen(taskId: string) {
  const open = openAsks(taskId);
  if (!open.length) return '';
  const events = getEvents(taskId);
  return `\n\n${STILL_OPEN} for ${ownerName(getTask(taskId))}, the card stays; come back to it, do not ask it again alone. A new ask_user card replaces it, so a new card must also ask what is still open here. When it no longer fits the current state (solved another way, outdated by a change, answered in this message), close it with close_question:\n${open.map((a) => `- ${a.question}${leftNote(events, a)}`).join('\n')}]`;
}

/** `redelivered`: messages the last session never read; they were already counted as answers and carry their note.
 *  `explain`: an "Explain this option" click: the person's question, but it answers no card. */
/** What the agent's text names of the owner's devices: their paired computer by its platform, only when one is paired
 *  (server mode), so a person without one never gets "Run on your Mac" cards. */
export const agentDevices = (task: Pick<Task, 'owner'>) => ({
  computer: isServer() ? computerPlatform(task.owner ?? null) : null,
  cua: isServer() ? computerCua(task.owner ?? null) : null,
  captchaOnComputer: isServer() ? getSettings(task.owner ?? null).captchaOnComputer !== false : false,
  language: getSettings(task.owner ?? currentPerson()).language,
  agentTodos: getSettings(task.owner ?? currentPerson()).agentTodos,
});

/** A scheduled run's model (runModelOf) on the task's provider: Claude as it is, another provider its own fast model
 *  for "sonnet" and "haiku", its own model id as it is (modelroute.ts runModelFor). {} keeps the task's model. */
async function runModelOn(p: Provider, runModel: string | null | undefined, owner: string | null | undefined): Promise<{ model?: string }> {
  if (!runModel) return {};
  const fast = p.kind === 'claude' || (runModel !== 'sonnet' && runModel !== 'haiku') ? '' : (await tierModelsFor(p, owner ?? null).catch(() => ({ fast: '' }))).fast;
  const m = runModelFor(p.kind, runModel, fast);
  return m ? { model: m } : {};
}

/** `parts`: the waiting messages `text` joins (settleTurn): each waits on its own again when no engine reads them. */
async function runTurn(task0: Task, text: string, mode: Mode, by: UserBy, askId?: string, redelivered = false, who = ownerName(task0), evIds: string[] = [], explain = false, parts?: Pushed[], admission?: { after: Pushed[] }) {
  // Messages queued after a "Send now" one: queued in this turn, right after its first message.
  const after = admission?.after ?? (explain ? [] : (queuedAfter.get(task0.id) ?? []));
  if (!explain && !admission) queuedAfter.delete(task0.id);
  // The person closes the computer and this task is moving (closeComputer): the turn waits and starts on the server.
  if (closingTasks.has(task0.id) && !explain) {
    const held = closingHeld.get(task0.id) ?? [];
    held.push({ text, mode, by, askId, who, evIds }, ...after.map((p) => ({ text: p.text, mode, by, askId: undefined, who, evIds: p.evIds })));
    closingHeld.set(task0.id, held);
    return;
  }
  // A new turn supersedes any in-flight post-turn stop-check from the previous stop.
  if (judging.get(task0.id)?.kind === 'stop') judging.get(task0.id)?.abort.abort();
  if (task0.judgingStop) updateTask(task0.id, { judgingStop: null });
  // The service stops: no new session (it would be ended at once). The message waits for the restart (recover).
  if (draining) {
    // An answer (an option click, a reply) still answers its card now: else the card stays open at the bottom of the
    // chat, under the person's message, and the task stays under Needs input after the restart.
    const answers = (by === 'person' || (by === 'system' && !!askId)) && !redelivered && !explain;
    const note = answers ? markAnswered(task0.id, askId, who, by === 'person' ? ownText(task0.id, evIds, text) : null, evIds[0]) : '';
    const t = getTask(task0.id);
    if (t)
      updateTask(t.id, {
        busy: true,
        // With their chat rows: a reattach after the start pushes them into the session like any queued message.
        queue: [...t.queue, { text: text + note, mode, evIds }, ...after.map((p) => ({ text: p.text, mode, evIds: p.evIds }))],
        ...(answers && !openAsks(t.id).length ? { status: mode === 'continue' ? 'working' : 'input', pending: mode === 'continue' ? null : 'reply' } : {}),
      });
    for (const id of [...evIds, ...after.flatMap((p) => p.evIds)]) patchEvent(task0.id, id, { queued: false });
    return;
  }
  if (rewinding.has(task0.id)) {
    await untilRewound(task0.id);
    task0 = getTask(task0.id) ?? task0;
  }
  // Server first, then the person's computer (placement.ts): a turn a person's message starts may go to their computer
  // or wait for room. Never a turn in the middle of work (the orchestrator's, a restart's, a scheduled run's).
  // The state from before the message: a question the agent answers puts the task back there (stateBefore).
  const before = { status: task0.status, pending: task0.pending };
  // A message (also a system one like a phone approval) that comes while a turn's placement is being decided goes along
  // with that turn instead of starting a second concurrent turn before `running.set`.
  if (!explain) {
    const along = placing.get(task0.id)?.more;
    if (along) return void along.push({ text, mode, by, askId, who, evIds });
  }
  const start = (): Start => ({ text, mode, by, askId, who, evIds, redelivered, explain, parts, after, jobId: runJobs.get(task0.id), runModel: runModels.get(task0.id) });
  if (placeStarts.has(task0.id) || task0.placeWait) return holdStart(task0, start());
  if (!admission && by === 'person' && !redelivered && !explain && !placeOk.delete(task0.id)) {
    const more: Start[] = [];
    const attempt = { more };
    placing.set(task0.id, attempt);
    // The decision can take seconds (a clone on the computer): the task shows at work meanwhile, as the turn will set
    // it, never still as the stop before (a "Done" row right after the person sent something).
    if (mode === 'continue' && task0.status !== 'archived' && !running.has(task0.id)) updateTask(task0.id, { status: 'working', pending: null });
    const d = await placeDecision(task0, text).catch((e) => (console.error(`[${task0.id}] placement: ${String(e)}`), null));
    if (placing.get(task0.id) !== attempt) return; // stopped or restarted meanwhile
    placing.delete(task0.id);
    if (more.length) {
      text = [text, ...more.map((m) => m.text)].join('\n\n');
      evIds = [...evIds, ...more.flatMap((m) => m.evIds)];
      mode = more[more.length - 1].mode;
      askId = more.findLast((m) => m.askId)?.askId ?? askId;
    }
    task0 = getTask(task0.id) ?? task0;
    if (d?.where === 'wait') return holdStart(task0, start(), serverMemoryWait(task0) ? MEMORY_WAIT : d.reason);
    if (d?.where === 'mac') task0 = moveToMac(task0.id, d.reason) ?? task0;
  }
  // Another turn may have started while we awaited `untilRewound` or `placeDecision`: hand the message to it instead
  // of overwriting `running` and running two turns side by side.
  const active = running.get(task0.id);
  if (active && !active.parked) {
    active.inbox.push(text, evIds);
    for (const p of after) active.inbox.push(p.text, p.evIds);
    return;
  }
  // The person's Mac has been away longer than the grace: the turn runs on the server (the handover below).
  if (failOverAllowed(task0) && !macConnected(task0.owner ?? null) && macFailoverIn(macAwayFor(task0.owner ?? null)) === 0) task0 = moveToServer(task0.id) ?? task0;
  if (!admission && serverMemoryWait(task0)) return holdStart(task0, start(), MEMORY_WAIT);
  let task = task0;
  const run: Run = {
    abort: new AbortController(),
    inbox: new Inbox(task0.id),
    lastUuid: null,
    outcome: { ask: null, done: null, lastText: '', error: null, aborted: false, limit: null },
    mode,
    live: new Set(),
    tools: new Set(),
    idle: false,
    compactOnly: !!compactRequest(text),
    commandOnly: !task0.incognito && by === 'person' && !explain && isAgentCommand(text, task0.commands),
    ...(by === 'person' && !redelivered ? { before, asked: explain || asksQuestion(text), askedIds: evIds } : {}),
    ...(by === 'system' && scheduledRuns.has(task0.id) ? { prior: { status: task0.status, pending: task0.pending } } : {}),
  };
  running.set(task.id, run);
  run.inbox.held.push(...after);
  // An explain click keeps the task where it is (its open question or done card stays live while the agent answers).
  // A turn lifts the skip of the provider it starts on, whoever starts it; the one place that tidies the map.
  const skipped = Object.entries(task0.providerRetryAt ?? {}).filter(([id]) => id !== (task0.provider || 'claude') && skips(task0, id));
  updateTask(task.id, {
    busy: true,
    turnStartedAt: Date.now(),
    providerRetryAt: skipped.length ? Object.fromEntries(skipped) : null,
    limitLogin: null,
    limitNoModel: null,
    limitSignedOut: null,
    googleVerificationAt: null,
    limitFailed: null,
    limitRemoved: null,
    ...(explain || waitsWhileRun(task.id, by) ? {} : { status: mode === 'continue' ? 'working' : 'input', pending: mode === 'continue' ? null : 'reply', lastMode: mode }),
    ...(by === 'person' ? { autoTurns: 0 } : {}),
  });
  const fromPerson = by === 'person' && !redelivered;
  // Automatic (modelroute.ts): the start pick (subscription and model) before the first turn; "use opus" moves up.
  if (task.route && subscriptionOf(getProvider(task.provider), task.owner ?? null)) {
    if (task.route.pick === 'pending') await routeStart(task.id, text);
    else if (fromPerson) {
      const why = upgradeReason(task.route, { personText: text });
      if (why) await routeUp(task.id, why);
    }
    const routed = getTask(task.id);
    if (routed) task = { ...task, provider: routed.provider, model: routed.model, route: routed.route ?? null };
  }
  // An answer to a card a fresh scheduled run put up goes on in that run's session (it knows the card; the task's
  // own session may be long and cold). Read before markAnswered closes the card. Several fresh runs can each have
  // left their own open card (#1812), so freshCards is a list: pick the one this answer's card belongs to.
  const cards = getTask(task.id)?.freshCards ?? null;
  const target = cards?.length && (by === 'person' || askId) ? (askId ? openAsks(task.id).find((a) => a.id === askId) : openAsks(task.id).at(-1)) : undefined;
  const matchedCard = freshCardFor(cards, target?.freshSession);
  const resumeCard = !!matchedCard;
  // An answer: from the person, or the last command of a card (a system message with the card's id).
  // A slash command of the session (web/slash.ts) goes alone: no card answered, no notes after it (kept ones wait).
  // Also a message an earlier turn left (`redelivered`): one sent after a Stop goes as typed and runs alone.
  const command = !!run.commandOnly;
  const answers = (fromPerson || (by === 'system' && !!askId)) && !redelivered && !explain && !command;
  const note = answers ? markAnswered(task.id, askId, who, by === 'person' ? ownText(task.id, evIds, text) : null, evIds[0]) : '';
  // Notes Taskdesk kept for this turn (a part split off while the agent was idle).
  const kept = command ? [] : getTask(task.id)?.notes ?? [];
  if (kept.length) updateTask(task.id, { notes: [] });
  // A system message (a scheduled run, a reminder) answers no card: the agent hears which card still waits.
  const open = !command && (answers || (by === 'system' && !text.includes(STILL_OPEN))) ? stillOpen(task.id) : '';
  const keptText = kept.map((n) => `\n\n${n}`).join('');
  let message = task.incognito ? text : text + note + open + keptText;
  // What the agent reads of this turn without the cards still open (those are told again in every turn): kept when no
  // session starts (`unreadTurn`).
  let own = task.incognito ? text : text + note + keptText;
  // The turn's own text and events, without the held messages it takes in front (run.first.keep).
  const turnText = own;
  const ownIds = evIds;
  let taken: Pushed[] = [];
  if (blocksReloginProvider(task, getProvider(task.provider))) {
    const safe = reloginRunner(codexReloginTargets(task), task.owner);
    const patch = { provider: safe.provider === 'claude' ? undefined : safe.provider, model: safe.model };
    updateTask(task.id, patch);
    task = { ...task, ...patch };
  }
  task = pickAccount(task);
  const provider = getProvider(task.provider);
  const removed = !!task.provider && provider.id !== task.provider;
  // Fresh scheduled runs (WorkflowJob.fresh): the run and its own follow-ups go on in the run's session. The person
  // (or an answer to a card) goes to the task's own session, which first hears what the fresh runs did. Other fresh
  // runs' open cards (#1812) stay in freshCards untouched: their own answer still finds them later.
  if (resumeCard) updateTask(task.id, { freshRun: matchedCard, freshCards: withoutFreshCard(cards, matchedCard) });
  const fr = getTask(task.id)?.freshRun ?? null;
  const fresh = !!fr && ((by !== 'person' && !askId) || resumeCard);
  if (fr && !fresh) updateTask(task.id, { freshRun: null });
  const runModel = runModels.get(task.id);
  runModels.delete(task.id);
  if (fresh) {
    run.fresh = true;
    // Taskdesk goes on with the run (a restart, a retry, another account, the end of a usage limit): it is still that
    // job's run, so its end counts for the job and a quiet one needs nobody.
    if (by === 'system' && !askId && !scheduledRuns.has(task.id)) {
      scheduledRuns.add(task.id);
      runJobs.set(task.id, fr.jobId);
    }
    // The run's first message stays the same every run (prompt cache): cards still open and kept notes go to run_input.
    if (!fr.sessionId && (open || kept.length)) {
      message = text + note;
      const more = [open.trim(), ...kept].filter(Boolean).join('\n\n');
      updateTask(task.id, { freshRun: { ...fr, input: [fr.input, more].filter(Boolean).join('\n\n') } });
    }
    // The run's session is its own, on the provider that started it: a follow-up (a card's answer) resumes it,
    // also when the task's main session never ran or ran on another provider.
    task = { ...task, sessionId: fr.sessionId, sessionProvider: fr.sessionId ? (fr.sessionProvider ?? provider.id) : null, lastUuid: fr.lastUuid, resumeAt: null, ...(await runModelOn(provider, fr.model, task.owner)) };
  } else {
    task = { ...task, ...(await runModelOn(provider, runModel, task.owner)) };
    // Taskdesk goes on with a scheduled run in the task's own session (settleTurn's goOn, #2852): it is still that job's
    // run, as for a fresh run above. Any other turn (the person's, an answer to a card) ends what was left of it.
    const on = getTask(task.id)?.runOn;
    if (on) updateTask(task.id, { runOn: null });
    if (on && by === 'system' && !askId && !scheduledRuns.has(task.id)) {
      scheduledRuns.add(task.id);
      runJobs.set(task.id, on.jobId);
      if (on.prior) run.prior = on.prior;
    }
    // Messages no engine read (no usable account, or a session that failed before it read them; settleTurn): the agent
    // reads them first, e.g. a message queued before a crash, before "Continue where you stopped". One cancelled or
    // rewound meanwhile (its events hidden) is left out. A slash command or Explain reads none: they wait, still
    // "Queued", for the next turn that does (#3365).
    if (!command && !explain && getTask(task.id)?.unread?.length) {
      taken = heldMessages(task.id);
      updateTask(task.id, { unread: [] });
    }
    if (taken.length) {
      const first = taken.map((u) => u.text).join('\n\n');
      message = [first, message].filter(Boolean).join('\n\n');
      own = [first, own].filter(Boolean).join('\n\n');
      evIds = [...taken.flatMap((u) => u.evIds), ...evIds];
    }
    const since = getTask(task.id)?.freshSince;
    if (since && !task.incognito) {
      updateTask(task.id, { freshSince: null });
      const what = transcript(task.id, 8000, since);
      if (what) message = `[Taskdesk: since your last turn, scheduled runs of this chat ran in their own short sessions. What they did (oldest first, long parts cut):\n${what}\n]\n\n${message}`;
    }
  }
  if (!command && !explain && (!fresh || engineOf(provider) === 'codex')) {
    const mine = (parts ?? [{ text, evIds: ownIds }]).map((p) => ({ ...p, note: by === 'system' }));
    mine[mine.length - 1].text += turnText.slice(text.length); // the notes behind the text go with the last message
    run.first = { text: own, evIds, keep: [...taken, ...mine] };
  }
  const messageBefore = message;
  // A session belongs to one provider. On another one the agent starts a new session with the conversation so far.
  if (fresh) {
    if (!removed && task.sessionId && ((task.sessionProvider ?? provider.id) !== provider.id || foreignSession(task.sessionId, engineOf(provider)))) {
      message = handoverFor(task.id, run, `this chat moved to ${provider.name} (${task.model || 'default model'}). This is a new session.`, message, HANDOVER_CHARS, fr.startedAt);
      updateTask(task.id, { freshRun: { ...fr, sessionId: null, sessionProvider: null, lastUuid: null } });
      task = { ...task, sessionId: null, sessionProvider: null, lastUuid: null };
    }
  } else if (task.lostSession) {
    // The session could not be resumed (afterTurn, SESSION_LOST), or Taskdesk reset it (a rewind or a manual compaction
    // on an engine without native checkpoints): a new session with the conversation so far (after a compaction its summary).
    message = handoverFor(task.id, run, 'the earlier session of this chat could not be resumed. This is a new session; the files are where they were.', message, 12000);
    task = { ...task, sessionId: null };
    updateTask(task.id, { lostSession: null });
  } else if (!removed && task.sessionId && ((task.sessionProvider ?? 'claude') !== provider.id || foreignSession(task.sessionId, engineOf(provider)))) {
    // Another provider, or the same provider on another engine (Claude Code ⇄ Taskdesk's own loop, `ownLoop`): a loop
    // session id (loop-…) never goes to Claude Code as --resume, and a Claude session never to the loop.
    message = handoverFor(task.id, run, `this chat moved to ${provider.name} (${task.model || 'default model'}). This is a new session.`, message);
    // Another engine has other slash commands (or none): the "/" menu waits for its list.
    updateTask(task.id, { sessionId: null, commands: undefined });
    // Also this turn's copy (the automatic model's route copies `task` above): else the other engine's session id
    // goes to Claude Code as --resume ("No conversation found with session ID").
    task = { ...task, sessionId: null };
  } else if (task.sessionId && (task.sessionPlace ?? 'mac') !== (task.place ?? 'mac')) {
    // A session lives on the machine that ran it. On another place the agent starts a new session.
    const place = getPlace(task.place);
    message = handoverFor(task.id, run, `this chat moved to ${place.name}. This is a new session there; files that were not committed and pushed on the other machine are not here.`, message);
    // Keep the old session id until the new session starts: a turn that fails before (clone, SSH) hands over again next time.
    task = { ...task, sessionId: null };
  } else if (isChat(task) && task.sessionId && !note && !openAsks(task.id).length && newDaySession(lastPersonAt(task.id, evIds), Date.now(), personZone(task.owner))) {
    // The WhatsApp chat: the first message of a new chat day (after a quiet night) starts a new session. The chat log
    // (chatlog.ts) and the open threads carry over; a session that runs for days only gets slower and dearer.
    activity(task.id, 'provider', 'New chat day: new session (the chat log and open threads carry over)');
    task = { ...task, sessionId: null };
  } else if (task.ownerFrom) {
    // Handed over to another person (handover.ts): a session belongs to the old owner's user.
    const from = getPerson(task.ownerFrom.person)?.name ?? task.ownerFrom.person;
    const moved = task.ownerFrom.cwd !== task.cwd ? ` Your folder is now ${task.cwd} (it was ${task.ownerFrom.cwd}).` : '';
    message = handoverFor(task.id, run, `${from} handed this chat over to ${ownerName(task)}. It now runs as ${ownerName(task)}'s own user on this server, with ${ownerName(task)}'s accounts, connectors and logins; ${from}'s home folder, logins and approvals are no longer yours.${moved} Notes and state files in ${from}'s home stay there: if one is missing here, ask ${ownerName(task)} to copy it. Your cards, approvals and to-dos go to ${ownerName(task)}. This is a new session.`, message);
    task = { ...task, sessionId: null };
    updateTask(task.id, { ownerFrom: null });
  } else if (isMultiplayer() && task.sessionId && serviceSession(task.sessionId)) {
    // Sessions from before multiplayer belong to the service user; the owner's user starts a new one with a handover.
    message = handoverFor(task.id, run, `this chat now runs as ${ownerName(task)}'s own user on this server. This is a new session; the files are where they were.`, message);
    task = { ...task, sessionId: null };
  }

  if (!fresh && !task.sessionId && !task.incognito && !isChat(task) && message === messageBefore) {
    // A new session on a task with a conversation before this turn (its first turn never ran, a provider switch came
    // first, the session was lost): the agent hears it, else it only reads "Continue where you stopped".
    const before = unseenConversation(task.id, evIds, text);
    if (before) message = buildHandover(task.id, 'this is a new session (your own earlier messages are marked [agent]).', message, { skip: undelivered(task.id, evIds) });
  }

  // A new session of the WhatsApp chat starts with its open threads and the last two days of the chat.
  if (isChat(task) && !fresh && !task.sessionId) message = `${chatContext(task.owner ?? null, chatNotesDir(task.owner ?? null, homeOf(task)), ownerName(task), 'new', Date.now(), isMultiplayer() ? homeOf(task) : undefined, personZone(task.owner))}\n\n${message}`;

  // The first turn of a chat: the other work in progress (overlap.ts), so its agent does not build what another chat
  // already builds. Keep commands, retries, queued messages and provider handovers intact.
  if (!fresh && !command && !redelivered && !explain && !taken.length && message === messageBefore
    && !isAgentCommand(ownText(task.id, evIds, text), task.commands)) {
    const first = !task.sessionId && !getEvents(task.id).some((e) => e.kind === 'assistant' || e.kind === 'tool');
    const other = first ? startNoteFor(task) : fromPerson && !askId ? topicNoteFor(task, text) : '';
    if (other) message = `${other}\n\n${message}`;
  }

  // The step list's rule before each message, as Claude Code gets it from its prompt hook (stepListHooks): the other
  // engines have no such hook, so it goes in front of the message the engine reads (not the one the chat shows).
  // Not in front of a slash command: the engines find `/compact` only at the start of the message.
  const planTool = PLAN_TOOL[engineOf(provider)];
  if (planTool && !command && !isChat(task) && !task.incognito) message = `[Taskdesk: ${stepListNote(task.id, planTool)}]\n\n${message}`;

  await driveTurn(task, run, provider, async () => {
    providerOf(task);
    // A model only another provider runs (an Ollama tag on the Claude login, #1600): say so before Claude Code starts.
    if (provider.kind === 'claude' && claudeCannotRun(task.model)) throw new Error(cannotRunText(task.model!.trim(), provider));
    const place = placeOf(task);
    if (task.incognito) {
      if (!incognitoAvailable()) throw new Error('Incognito chats need a shared Taskdesk server whose run-as wrapper has the incognito box.');
      const noIncog = unsupported(engineOf(provider), 'incognito', provider.name);
      if (isRemote(place) || isMacPlace(place)) throw new Error(INCOGNITO_ONLY_HERE);
      if (noIncog) throw new Error(noIncog);
      const old = incognitoEngineProblem(engineOf(provider), provider.name);
      if (old) throw new Error(old);
    }
    if (isMultiplayer()) {
      // Multiplayer runs Claude Code as the owner's Linux user on this server, with the owner's Claude account.
      // Other places would go out over SSH as the service, other providers need the service's keys: not yet.
      if (isRemote(place)) throw new Error(`Other places are not available on a shared Taskdesk yet. Move this chat to ${hubName()} (⌘K → Run this chat on…).`);
      // Every engine runs as the owner: Claude Code providers through ownerSession, Codex through codexas.ts, agy in its mode.
      const no = unsupported(engineOf(provider), 'sharedServer', provider.name);
      if (no) throw new Error(no);
    }
    // Claude Code providers with an address on the internet run on other places too (portableSession).
    const elsewhere = isRemote(place) || isMacPlace(place) ? elsewhereProblem(provider, place.name, hubName(), isRemote(place)) : null;
    if (elsewhere) {
      run.outcome.placeSetup = true;
      throw new Error(elsewhere);
    }
    // Its agent is not installed (or signed in) on the person's computer, as that computer said: no turn there. The task
    // stays (its work there may not be pushed); the person installs it there or moves the task.
    const notReady = isMacPlace(place) ? macAgentProblem(provider, task.owner ?? null) : null;
    if (notReady) {
      run.outcome.placeSetup = true;
      throw new Error(`${notReady} Then press Resume, or move this chat to ${hubName()} (⌘K → Run this chat on…).`);
    }
    const engine = engineOf(provider);
    // Engines that read new messages only between turns got this one whole: it is no longer queued.
    if (!can(engine, 'liveMessages')) {
      for (const id of evIds) patchEvent(task.id, id, { queued: false, sendingNow: false });
    }
    // Copy uploads to the owner's home (multiplayer) or Mac once for every engine, before the turn starts.
    const owner = isMultiplayer() ? taskOwner(task) : null;
    const writers = getEvents(task.id).flatMap((e) => (e.kind === 'user' && evIds.includes(e.id) ? [e.person] : []));
    let ready = await uploadsForSession(task, place, owner, message, !!task.incognito, writers);
    if (run.abort.signal.aborted) throw new Error('aborted');
    // Codex's change counts of this turn start from its snapshot (codexChangeCounts).
    run.diffBase = await snapshotBefore(task, place, engine, evIds);
    if (run.abort.signal.aborted) throw new Error('aborted');
    if (!can(engine, 'liveMessages')) {
      ({ message: ready, evIds } = openingReplies(task.id, run, ready, evIds));
      // Replies sent during setup are still in the open inbox. Keep them ahead of later replies.
      run.inbox.late.unshift(...run.inbox.held.splice(0), ...run.inbox.takeUnsent());
      run.inbox.close();
    }
    await ENGINE_TURNS[engine](task, run, provider, ready, evIds);
  });
}

/** The SDKs' words for an engine that is missing or too old, as one plain sentence. "is not installed" / "is too old"
 *  keep these out of bug report offers (`notABug`), and none is retried. */
const ENGINE_MISSING: [RegExp, string][] = [
  [/^Claude Code native binary not found\b/, 'Claude Code is not installed here, so the agent cannot start. Install it (curl -fsSL https://claude.ai/install.sh | bash), then press Resume.'],
  [/^Unable to locate Codex CLI binaries\b/, 'The Codex CLI is not installed here, so the agent cannot start. Pick another model for this chat or install Taskdesk again, then press Resume.'],
  [/^This Claude Code is too old to read MCP servers over stdin\b/, 'Claude Code is too old, Taskdesk needs 2.1.326 or newer. Update it (claude update, or: curl -fsSL https://claude.ai/install.sh | bash), then press Resume.'],
];

/** The error a turn ends with: a missing engine in plain words, else the error with the run-as wrapper's refusal. */
export function turnErrorText(error: string, refusal: string | null, stderrTail?: string | null): string {
  const missing = ENGINE_MISSING.find(([re]) => re.test(error.trim()));
  return missing ? missing[1] : withStderrTail(withRefusal(error, refusal), stderrTail);
}

function setLiveMessages(taskId: string, run: Run, value: boolean) {
  run.liveMessages = value;
  updateTask(taskId, { liveMessages: value });
}

/** Short coalesce window before dispatching a steer RPC so rapid follow-ups batch cleanly while still reaching the
 *  engine before the current tool/step finishes (matching Claude Code's mid-turn injection timing).
 *  Override via TASKDESK_STEER_DELAY_MS (0 in tests that want immediate steer). */
const steerDelayMs = () => {
  const n = Number(process.env.TASKDESK_STEER_DELAY_MS ?? 250);
  return Number.isFinite(n) && n >= 0 ? n : 250;
};

type SteerOutcome = 'ok' | 'declined' | 'unsupported' | 'error';

/**
 * Coordinates mid-turn steering for engines that accept concurrent steer RPCs (Codex app-server `turn/steer`,
 * Antigravity 1.5+ concurrent `session/prompt`). Dispatches after a short coalesce window even while a tool call is
 * running so the engine already holds the message before the current step completes and injects it into the very next
 * model step. Keeps each dispatched message in `run.inbox.unread` (with `queued: true` and `Send now` available) until
 * the engine consumes it (`ackOne` / `ackAll` at a step boundary or turn transition).
 */
function createSteerController(
  taskId: string,
  run: Run,
  opts: {
    dispatch: (p: Pushed, uuid: string) => Promise<SteerOutcome>;
    initiallyReady?: boolean;
  },
) {
  let turnReady = !!opts.initiallyReady;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let flushing = false;
  let flushDone: Promise<void> = Promise.resolve();
  const awaitingAck: Array<{ uuid: string; p: Pushed }> = [];

  const clear = () => {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const ackEntry = (entry: { uuid: string; p: Pushed }) => {
    run.inbox.unread.delete(entry.uuid);
    markTaken(taskId, entry.p);
  };

  const ackAll = () => {
    for (const entry of awaitingAck.splice(0)) ackEntry(entry);
  };

  const ackOne = (id?: string) => {
    if (!awaitingAck.length) return;
    let idx = id ? awaitingAck.findIndex((e) => e.uuid === id || e.p.evIds.includes(id)) : 0;
    if (idx < 0) idx = 0;
    const [entry] = awaitingAck.splice(idx, 1);
    if (entry) ackEntry(entry);
  };

  const revert = (uuid: string) => {
    const idx = awaitingAck.findIndex((e) => e.uuid === uuid);
    if (idx >= 0) awaitingAck.splice(idx, 1);
    run.inbox.unread.delete(uuid);
  };

  const canFlush = () =>
    !stopped &&
    turnReady &&
    !run.inbox.closed &&
    !run.abort.signal.aborted &&
    !run.sendNow &&
    !run.parked &&
    !run.detaching &&
    run.inbox.hasPending();

  const flush = () => {
    clear();
    if (flushing || !canFlush()) return;
    flushing = true;
    flushDone = (async () => {
      try {
        while (canFlush()) {
          const batch = run.inbox.takeForSteer();
          if (!batch.length) break;
          for (let i = 0; i < batch.length; i++) {
            const { uuid, p } = batch[i];
            if (stopped || !turnReady || run.abort.signal.aborted || run.sendNow || run.parked || run.detaching) {
              for (const rest of batch.slice(i)) {
                run.inbox.unread.delete(rest.uuid);
                for (const id of rest.p.evIds) patchEvent(taskId, id, { queued: true, sendingNow: false });
                run.inbox.late.push(rest.p);
              }
              return;
            }
            const outcome = await opts.dispatch(p, uuid);
            if (outcome === 'ok') {
              if (run.inbox.unread.has(uuid)) awaitingAck.push({ uuid, p });
              continue;
            }
            if (outcome === 'error') {
              run.inbox.unread.delete(uuid);
              return;
            }
            // Declined (turn ended race) or unsupported (permanent for this turn): restore queued mark and move to `late`.
            for (const rest of batch.slice(i)) {
              run.inbox.unread.delete(rest.uuid);
              for (const id of rest.p.evIds) patchEvent(taskId, id, { queued: true, sendingNow: false });
              run.inbox.late.push(rest.p);
            }
            if (outcome === 'unsupported') {
              const more = run.inbox.takeUnsent();
              if (more.length) run.inbox.late.push(...more);
              run.inbox.close();
              setLiveMessages(taskId, run, false);
            }
            return;
          }
        }
      } finally {
        flushing = false;
        if (canFlush()) schedule(true);
      }
    })();
  };

  const schedule = (immediate: boolean) => {
    if (!canFlush()) return;
    const delay = immediate ? 0 : steerDelayMs();
    if (delay <= 0) {
      flush();
      return;
    }
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      flush();
    }, delay);
    timer.unref?.();
  };

  run.inbox.onPush = () => schedule(false);

  return {
    /** Call when the active turn is ready to accept steers (`turn/start` or `session/prompt` accepted). */
    ready() {
      turnReady = true;
      schedule(false);
    },
    /** Call when a tool/command step completes: ack steered messages the engine is now injecting and flush any newly queued ones immediately. */
    onStepBoundary() {
      ackAll();
      schedule(true);
    },
    ackOne,
    ackAll,
    revert,
    /** Pause steering between consecutive reused turns on the same process and move pending items into `inbox.late`. */
    async betweenTurns() {
      turnReady = false;
      clear();
      await flushDone.catch(() => {});
      if (!run.abort.signal.aborted && !run.sendNow && !run.parked) ackAll();
      const rem = run.inbox.takeUnsent();
      if (rem.length) run.inbox.late.unshift(...rem);
    },
    /** Permanently stop the controller when the process ends, preserving any un-dispatched items in `inbox.late`. */
    async stop() {
      stopped = true;
      turnReady = false;
      clear();
      if (run.inbox.onPush) run.inbox.onPush = undefined;
      await flushDone.catch(() => {});
      if (!run.parked && !run.abort.signal.aborted && !run.sendNow) {
        ackAll();
        const rem = run.inbox.takeUnsent();
        if (rem.length) run.inbox.late.unshift(...rem);
      }
    },
  };
}

/** Whether a live ACP or Codex app-server process can stay open to run queued `inbox.late` messages directly. */
function canReuseProcess(task: Task, run: Run, provider: Provider, compact: boolean): Task | null {
  if (compact || run.fresh || run.parked || run.detaching || run.sendNow || run.abort.signal.aborted) return null;
  if (run.outcome.error || run.outcome.limit || run.outcome.aborted || run.outcome.ask || run.outcome.done) return null;
  if (closingTasks.has(task.id) || newerTurn(task.id, run)) return null;
  if (!run.inbox.late.length) return null;
  const latest = getTask(task.id);
  if (!latest || latest.status === 'archived') return null;
  if ((latest.provider ?? 'claude') !== provider.id) return null;
  if ((latest.model ?? '') !== (task.model ?? '')) return null;
  if (JSON.stringify(latest.traits ?? null) !== JSON.stringify(task.traits ?? null)) return null;
  if ((latest.place ?? 'mac') !== (task.place ?? 'mac')) return null;
  if (latest.lostSession || latest.ownerFrom || latest.resumeAt) return null;
  const firstText = run.inbox.late[0]?.text ?? '';
  if (compactRequest(firstText) || isAgentCommand(firstText, latest.commands)) return null;
  return latest;
}

/** Drain queued `inbox.late` messages for a reused process turn, taking a rewind snapshot and formatting instructions. */
async function prepareReuseTurn(latest: Task, run: Run, provider: Provider): Promise<{ text: string; evIds: string[] }> {
  const queued = run.inbox.late.splice(0);
  const evIds = queued.flatMap((p) => p.evIds);
  for (const p of queued) markTaken(latest.id, p);
  let text = queued.map((p) => p.text).join('\n\n');
  run.first = { text, evIds, keep: queued };
  run.outcome.lastText = '';
  run.diffBase = await snapshotBefore(latest, placeOf(latest), engineOf(provider), evIds);
  const planTool = PLAN_TOOL[engineOf(provider)];
  if (planTool && !isChat(latest) && !latest.incognito) text = `[Taskdesk: ${stepListNote(latest.id, planTool)}]\n\n${text}`;
  return { text, evIds };
}

/** Runs a turn (`go`) and what follows it: errors into the outcome, the session's last entry, afterTurn. Also the
 *  second half of a turn a restart interrupted (reattach). */
async function driveTurn(task: Task, run: Run, provider: Provider, go: () => Promise<void>) {
  run.engineKind = engineOf(provider);
  setLiveMessages(task.id, run, can(run.engineKind, 'liveMessages') && !run.compactOnly);
  try {
    await go();
    // An engine may also return without an error after a stop (the Codex lookups, a turn attached again).
    if (run.abort.signal.aborted) run.outcome.aborted = !run.sendNow;
  } catch (err) {
    // A Send now that had to end the session (sendNowWatchdog) is no stop: the messages sent now start the next turn.
    if (run.abort.signal.aborted) run.outcome.aborted = !run.sendNow;
    else {
      const error = err instanceof Error ? err.message : String(err);
      // A refusal of the run-as wrapper (exit 2): its reason, so the error names the cause and is not retried. Any
      // other bare exit gets the last stderr (the SDK adds it only to processes it spawned itself), so it names its cause.
      if (run.stderrEnd && !run.refusal && BARE_EXIT.test(error.trim())) await Promise.race([run.stderrEnd(), new Promise((r) => setTimeout(r, 1000).unref())]);
      // Codex emits the turn failure on stdout before exiting nonzero. Its exit message only contains stderr.
      const codexExit = run.engineKind === 'codex' && /^Codex Exec exited with code \d+:/.test(error);
      if (!(codexExit && (run.outcome.error || run.outcome.limit))) {
        run.outcome.error = turnErrorText(error, run.refusal ?? null, run.stderrTail?.text());
      }
    }
  } finally {
    // Also after a stop or an error (no result came): the next message's parent is the session's last entry.
    if (run.lastUuid && can(engineOf(provider), 'rewind') && runSessionId(task.id, run)) saveSession(task.id, { lastUuid: run.lastUuid });
    // Only this turn's own entry: a newer turn of the task (started while this one ended) keeps its own.
    if (running.get(task.id) === run) {
      running.delete(task.id);
      // Overlap notes its agent did not read in this turn (no tool call came after them) go with the next one.
      flushPending(task.id);
    }
    run.stopCount = stopCount.get(task.id) ?? 0;
    clearTimeout(run.idleTimer);
    clearTimeout(run.lostTimer);
    run.inbox.close();
    if (!run.parked) endSubagents(task.id, run.toolEvents);
  }
  // Ended by a service stop at a safe point: the task stays busy and goes on after the restart (recover).
  if (run.parked) return;
  await afterTurn(task.id, run);
}

// ---- Multiplayer: sessions run as the task's owner ----

/** The owner of a task in multiplayer. A task without one does not run (migrate.ts gives old tasks to the admin). */
function taskOwner(task: Pick<Task, 'id' | 'owner'>): Person {
  const p = task.owner ? getPerson(task.owner) : undefined;
  if (!p) throw new Error(task.owner ? `The owner "${task.owner}" of this chat is not in people.json.` : 'This chat has no owner, so Taskdesk does not know whose account it runs on.');
  return p;
}


/** The error of a turn that found no usable Claude account: the task waits like at a usage limit (afterTurn). */
const NO_ACCOUNT = 'has no Claude account Taskdesk can use (⇧A).';

/** The turn ended before any session started because no account was usable: the agent read none of its messages. */
const unreadTurn = (outcome: TurnOutcome) => !outcome.aborted && !!outcome.error?.endsWith(NO_ACCOUNT);

/** Messages no engine read: they show "Queued" while they wait, and the next turn of the task (of any engine) hands
 *  them to the agent before its own message (runTurn), once. One whose events all left the chat (Cancel, a rewind) is
 *  not kept. */
function keepUnread(taskId: string, msgs: Pushed[]) {
  const shown = shownIds(taskId);
  const add = msgs.filter((m) => m.text.trim() && (!m.evIds.length || m.evIds.some((id) => shown.has(id)))).map(({ text, evIds }) => ({ text, evIds }));
  for (const m of add) for (const id of m.evIds) patchEvent(taskId, id, { queued: true, sendingNow: false });
  if (add.length) updateTask(taskId, { unread: [...(getTask(taskId)?.unread ?? []), ...add] });
}

/** The task's held messages (Task.unread) still in the chat: Cancel and a rewind hide their events. */
function heldMessages(taskId: string): Pushed[] {
  const shown = shownIds(taskId);
  return (getTask(taskId)?.unread ?? []).filter((m) => !m.evIds.length || m.evIds.some((id) => shown.has(id)));
}
/** The texts of the held messages, for another task that reads them in this one's place (a merge): they wait here no more. */
export function takeUnread(taskId: string): string[] {
  const held = heldMessages(taskId);
  if (getTask(taskId)?.unread?.length) updateTask(taskId, { unread: [] });
  for (const m of held) for (const id of m.evIds) patchEvent(taskId, id, { queued: false, sendingNow: false });
  return held.map((m) => m.text);
}
const shownIds = (taskId: string) => new Set(getEvents(taskId).filter((e) => !e.hidden).map((e) => e.id));

/** The events "the conversation so far" leaves out: the ones the turn's message carries (`evIds`) and the messages that
 *  still wait (Task.unread) while a turn runs that reads none, like a slash command. The agent reads each once, as a
 *  message of its own. */
const undelivered = (taskId: string, evIds: string[] = []) => new Set([...evIds, ...(getTask(taskId)?.unread ?? []).flatMap((m) => m.evIds)]);

/** The conversation so far for a new session. */
const conversationFor = (taskId: string, run: Run, maxChars = HANDOVER_CHARS, since = 0) => transcript(taskId, maxChars, since, undelivered(taskId, run.first?.evIds));

/** Full handover prefix for a new session: lead + non-truncated summary + instructions + conversation transcript. */
export function buildHandover(taskId: string, lead: string, userMessage: string, opts: { maxChars?: number; since?: number; skip?: Set<string> } = {}): string {
  const { maxChars = HANDOVER_CHARS, since = 0, skip } = opts;
  const task = getTask(taskId);
  const events = getEvents(taskId);
  const summary = task
    ? handoverSummary({ task, events, ownerLabel: ownerName(task), personName, isPersonMessage, skip })
    : '';
  const hasStack = events.some((e) => !e.hidden && !skip?.has(e.id) && e.kind === 'stack');
  const instructions = task ? handoverInstructions(task, hasStack) : '';
  const conversation = transcript(taskId, maxChars, since, skip);
  return composeHandover(lead, summary, instructions, conversation, userMessage);
}

const handoverFor = (taskId: string, run: Run, lead: string, userMessage: string, maxChars = HANDOVER_CHARS, since = 0) =>
  buildHandover(taskId, lead, userMessage, { maxChars, since, skip: undelivered(taskId, run.first?.evIds) });

/** The login of a turn as env (single-user: into the session's env as today) and the account id. */
/** `plain`: env that is no secret (a full login's CLAUDE_CODE_OAUTH_SCOPES, claudelogin.ts); `env` holds the secrets. */
async function turnLogin(owner: Person | null, task: Task): Promise<{ env: Record<string, string>; account: string | null; plain?: Record<string, string> }> {
  const r = await loginFor(owner?.id ?? null, task);
  if (!r && owner) throw new Error(`${owner.name} ${NO_ACCOUNT}`);
  // A full login's scopes reach the owner's claude.ai connectors (claudelogin.ts): only in a task that is the owner's
  // alone. Teammates write in a Bot's thread and follow tasks it starts, and incognito tasks get nothing of the person.
  const ownersAlone = !task.incognito && !task.followers?.length && !task.bot?.team?.length;
  return r ? { env: r.secrets, account: r.accountId || null, ...(r.env && ownersAlone ? { plain: r.env } : {}) } : { env: {}, account: null };
}

/** The exit of the last process per unit: the next session in a unit waits until the old one is gone. */
const unitExits = new Map<string, Promise<void>>();

/** spawnClaudeCodeProcess that runs Claude Code as the owner in a systemd unit (runas.ts). `unit`: default the task's. */
async function ownerSpawner(owner: Person, taskId: string, cwd: string, secrets: Record<string, string>, onStderr?: (d: string) => void, unit = unitForTask(taskId), box?: string, relay?: RelayStart | null) {
  // The old session still runs after 15 s (its run is over, Claude Code kept it alive): stop it, the name must be free.
  if (await freeUnit(unitExits.get(unit), () => stopRunAs(unit))) console.error(`[${taskId}] ${unit}: the session before was still running, stopped it`);
  // A unit Taskdesk does not know of (left from before a restart of the service) holds the name: systemd-run refuses
  // the start ("already loaded", a bare exit 1). Stop it, so the retry of the crash starts in a free unit.
  const busy = (d: string) => {
    if (!UNIT_BUSY.test(d)) return;
    console.error(`[${taskId}] ${unit} was still running from before: stopping it`);
    stopRunAs(unit).catch((e) => console.error(String(e)));
  };
  const make = claudeSpawnerFor(owner, { cwd, unit, secrets, onStderr: (d) => (busy(d), onStderr?.(d)), box, relay });
  let stderrEnd: Promise<void> = Promise.resolve();
  const spawn: typeof make = (o) => {
    const child = make(o);
    stderrEnd = new Promise<void>((r) => (child.stderr ? child.stderr.once('close', () => r()) : r()));
    const gone = new Promise<void>((r) => child.once('exit', () => r()));
    unitExits.set(unit, gone);
    void gone.then(() => unitExits.get(unit) === gone && unitExits.delete(unit));
    return child;
  };
  return { unit, spawn, stderrEnd: () => stderrEnd };
}

/** A session Claude Code saved as the service user (before multiplayer): the owner's user cannot resume it. */
function serviceSession(sessionId: string): boolean {
  const root = path.join(os.homedir(), '.claude', 'projects');
  try {
    return fs.readdirSync(root).some((d) => fs.existsSync(path.join(root, d, `${sessionId}.jsonl`)));
  } catch {
    return false;
  }
}

/**
 * Files dropped into a message, where the session can read them: on the person's Mac (a task that runs there), else
 * multiplayer: in the owner's home (shareUploads), else they stay where they are.
 */
function uploadsForSession(task: Task, place: Place, owner: Person | null, message: string, incognito: boolean, writers: readonly (string | null | undefined)[]): Promise<string> {
  const all = [task.owner, ...writers];
  if (isMacPlace(place)) return sendUploadsToMac(owner?.id ?? null, task.id, message, all);
  return owner ? shareUploads(owner, task.cwd, task.id, message, incognito, all) : Promise.resolve(message);
}

/**
 * Multiplayer: files dropped into a message live in the service's uploads folder (voice recordings in its voice
 * folder, server-browser downloads in its browser folder), which the owner's user cannot read. Copies each one the
 * message names into the owner's ~/tmp/taskdesk-uploads (through the wrapper, as them) and points the message there.
 * A file that cannot be copied keeps its path (the agent then says it cannot read it).
 */
async function shareUploads(owner: Person, cwd: string, taskId: string, message: string, incognito: boolean, writers: readonly (string | null | undefined)[]): Promise<string> {
  const root = path.join(DATA_DIR, 'uploads') + path.sep;
  const isFile = (p: string) => { const real = path.resolve(p); return real.startsWith(root) && !!fs.statSync(real, { throwIfNoEntry: false })?.isFile() && uploadMayGo(real, writers); };
  // Files the server browser downloaded (the downloads chip's "Send to agent"): one folder per profile, the person's
  // id in multiplayer, so only a download of the owner's or a writer's own profile goes.
  const dlRoot = path.join(BROWSER_DIR, 'downloads') + path.sep;
  const dlReal = fs.existsSync(dlRoot) ? fs.realpathSync(dlRoot) + path.sep : dlRoot;
  const isDownload = (p: string) => {
    const real = fs.realpathSync(p);
    const profile = downloadProfile(real, dlReal);
    return !!profile && writers.includes(profile) && fs.statSync(real).isFile();
  };
  let out = message;
  for (const from of [...uploadPaths(message, root, isFile), ...uploadPaths(message, dlRoot, isDownload), ...taskVoiceFiles(message, taskId)]) {
    const real = path.resolve(from);
    const name = uploadCopyName(real);
    // runAs throws on a bad person or folder: then the file keeps its path, as for a failed copy.
    const ok = await new Promise<boolean>((resolve) => {
      const unit = `td-up-${randomUUID().replace(/-/g, '').slice(0, 12)}`;
      // Incognito: into the task's box (the wrapper writes it as the box's user), under a name that says nothing.
      const child = incognito
        ? runAs(owner, 'incognito-put', [name], { cwd: INCOGNITO_HOME, unit, box: boxFor(taskId) })
        : runAs(owner, 'pty', ['-c', 'umask 077; mkdir -p "$HOME/tmp/taskdesk-uploads" && cat > "$HOME/tmp/taskdesk-uploads/$1"', 'taskdesk-upload', name], { cwd, unit });
      child.stdout?.resume();
      child.stderr?.resume();
      child.once('error', () => resolve(false));
      child.once('exit', (code) => resolve(code === 0));
      child.stdin?.on('error', () => {}); // EPIPE when it exited first: never crash the service
      fs.createReadStream(real).on('error', () => child.stdin?.end()).pipe(child.stdin!);
    }).catch(() => false);
    if (ok) out = out.split(from).join(incognito ? `${INCOGNITO_UPLOADS}/${name}` : path.join(personHome(owner), 'tmp', 'taskdesk-uploads', name));
    else console.error(`[${taskId}] could not copy an upload to ${owner.linuxUser}`);
  }
  return out;
}


type TaskServers = { servers: Record<string, McpServerConfig | ReturnType<typeof proxyServer>>; mcp: McpPick; personMcp: Awaited<ReturnType<typeof personSessionMcp>> | null; only: string[] | null };
/**
 * The connectors of a task's session, the same for every engine: the folder's (or the person's kit) connectors, the
 * server browser, the Mac's Taskdesk Chrome, Cua Driver on the person's Mac. Claude Code takes them as they are; Codex
 * and Antigravity get them through Taskdesk's /mcp/<task>/<server> endpoint (engineServers, enginemcp.ts).
 */
async function taskServers(task: Task, run: Run, owner: Person | null, remote: boolean, onMac: boolean): Promise<TaskServers> {
  const incog = !!task.incognito;
  // Multiplayer: the owner's connectors through their taskdesk gateway, never the service's own.
  const personMcp = owner && !onMac && !incog ? await personSessionMcp(owner, task.cwd) : null;
  const mcp: McpPick = incog ? { rule: null, servers: {} } : onMac ? { rule: null, servers: null } : personMcp ? personMcp.pick : pickServers(task.cwd);
  const servers: Record<string, McpServerConfig | ReturnType<typeof proxyServer>> = onMac || incog ? {} : personMcp ? { ...personMcp.servers } : sessionServers(task.cwd, mcp, remote, proxyServer);
  // Server mode: the server browser (`browser`) for every session here, and the Mac's Taskdesk Chrome (`browser_mac`)
  // while the person shares it. One chrome-devtools-mcp per browser serves all sessions (each keeps its own page).
  // Multiplayer: the owner's own browser profile; its proxy is keyed per person so two people never share one.
  if (isServer() && !remote && !onMac && !incog) {
    // Right after a restart the browser is not up yet: wait for it, so the session gets its browser tools.
    if (browserExpected()) await browserReady(owner?.id ?? null);
    const online = (await macOnline(owner?.id ?? null)).online;
    const browsers = browserFor(owner?.id ?? null, online, { id: task.id, label: task.title || task.id });
    for (const [name, cfg] of Object.entries(browsers)) {
      if (name === 'browser_mac') {
        // Each task gets its own upstream chrome-devtools-mcp connection (isolated selectedPage + per-tab claim cid),
        // while sharing the initialize/tools/list cache so tasks that never call browser_mac spawn nothing.
        servers[name] = proxyServer(owner ? `${name}@${owner.id}@${task.id}` : `${name}@${task.id}`, cfg, os.homedir(), { cacheKey: 'browser_mac' });
        continue;
      }
      // The server browser's own profiles (not browser_mac): the tabs this task's agent uses belong to this task.
      const profile = name === 'browser' ? profileFor(owner?.id ?? null) : name.startsWith('browser_') ? name.slice(8) : null;
      const tabs = profile ? { task: task.id, mark: (t: string | null, tool?: string) => setCallingTask(profile, t, tool) } : undefined;
      servers[name] = proxyServer(owner ? `${name}@${owner.id}` : name, cfg, os.homedir(), { tabs });
    }
    // Computer use on the person's computer: its Cua Driver, started there through the computer channel, for a person
    // who lets agents run on it without asking (it acts at once, without a card). A Mac: `cua_mac`, also while it is
    // away for a moment (a session that starts right after a restart, before the Mac is back: its tool list comes from
    // the cache, and a call then says the Mac is not connected). A Windows PC or a Linux desktop: `cua_pc`, while it is
    // connected and has the driver (computercua.ts). The proxy keeps both in the background (macpointer.ts).
    const who = owner?.id ?? null;
    const cua = computerCua(who);
    if (cua) {
      const computer = cua === 'cua_mac' ? 'mac' : (liveComputerPlatform(who) ?? 'windows');
      // The Mac's config stays as it was (its proxy key and tool cache); the others name their platform.
      const cfg = { type: 'mac', person: who, command: 'cua-driver', args: ['mcp'], ...(computer === 'mac' ? {} : { computer }) };
      servers[cua] = proxyServer(owner ? `${cua}@${owner.id}` : cua, cfg as unknown as McpServerConfig, os.homedir());
    }
  }
  // A fresh scheduled run whose job names its connectors gets only those (plus Taskdesk's tools): a quiet run then
  // starts with a short tool list instead of every connector's (WorkflowJob.connectors).
  const only = run.fresh && !onMac && !incog ? (getTask(task.id)?.freshRun?.connectors ?? null) : null;
  if (only) {
    if (owner && personMcp && !personMcp.strict) Object.assign(servers, await personNamedServers(owner, only.filter((n) => n !== 'browser' && !(CUA_CONNECTORS as readonly string[]).includes(n) && !n.startsWith('browser_'))));
    for (const name of Object.keys(servers)) if (!only.includes(name)) delete servers[name];
    mcp.servers = { ...(servers as Record<string, McpServerConfig>) };
  }
  // Computer use turned off (Settings › Your computer › Computer use, the first-start question): no Cua Driver, so nothing asks the computer
  // for its permissions (CUA_OFF_TOOLS also keeps a session that reads its own connector list away from it).
  // A Mac's own service: this Mac's Cua Driver only once both its permissions are on. A session that starts it without
  // them starts its daemon, which opens Cua Driver's setup window and the macOS Accessibility prompt, and again after
  // each kill or "Deny" (#1373). The permissions screen, the setup chat or `cua-driver permissions grant` asks for them.
  const on = computerUseOn(getSettings(owner?.id ?? null).features);
  const localCua = on && !isServer() && process.platform === 'darwin' && CUA_SERVER_NAMES.some((n) => n in servers || !!mcp.servers?.[n]);
  if (!on || (localCua && !localCuaReady({ on, perms: await cuaPermissions().catch(() => null) }))) {
    for (const name of CUA_SERVER_NAMES) {
      delete servers[name];
      if (mcp.servers) delete mcp.servers[name];
    }
  }
  if (running.get(task.id) === run) updateTask(task.id, { mcp: { rule: mcp.rule, limited: !!mcp.servers, servers: mcp.servers ? Object.keys(mcp.servers).map((name) => ({ name, status: 'pending' })) : [] } });
  return { servers, mcp, personMcp, only };
}

/** A session that a restart of the service need not end: Claude Code runs under the relay and is still there. */
const detachable = (run: Run) => {
  if (run.parked) return false;
  const relayOk = !!run.relay && !run.relay.gone && run.relay.exitCode === null;
  // A Codex turn the SDK runs has no RelayChild here (codexas.ts holds it): its relay is there while the turn is.
  if (run.engine) return run.engine.snap() !== null && (!run.relay || relayOk);
  return relayOk;
};

/** Codex and agy under the relay: where the server's wrapper runs them there (not TASKDESK_RELAY=off). */
const engineRelayOn = () => isMultiplayer() && process.env.TASKDESK_RELAY !== 'off' && wrapperHasEngineRelay();

/** The relay for a new session (where the server's wrapper has it), or the attach of a reattach. Incognito boxes and
 *  everything off this server start as before. */
function relayStart(run: Run, incog: boolean, attach?: RelaySnap): RelayStart | null {
  const onChild = (c: RelayChild) => {
    run.relay = c;
  };
  if (attach) return { attach: true, from: attach.offset, replay: attach.pending, initResponse: attach.init, onChild };
  if (incog || process.env.TASKDESK_RELAY === 'off' || !wrapperHasRelay()) return null;
  return { attach: false, from: 0, onChild };
}

/** Claude Code engine: the Claude account, or another Anthropic-compatible API (OpenRouter, Ollama, LM Studio, …). */
async function runClaude(task: Task, run: Run, provider: Provider, message: string, evIds: string[] = [], attach?: RelaySnap) {
  const owner = isMultiplayer() ? taskOwner(task) : null;
  // Incognito (incognito.ts): the session runs in the task's box, with nothing of Taskdesk or the person.
  const incog = !!task.incognito;
  // Server mode: the account is picked once per session (the active one); a switch later does not move this session.
  // Multiplayer: an account of the owner (or one shared with them), recorded on the task. A reattach keeps the
  // running session's account (nothing starts, so no login goes out).
  const login: { env: Record<string, string>; account: string | null; plain?: Record<string, string> } = attach ? { env: {}, account: run.account ?? null } : provider.kind === 'claude' ? await turnLogin(owner, task) : { env: {}, account: null };
  run.account = login.account;
  if (owner && !attach) updateTask(task.id, { account: login.account });
  // Multiplayer: the token goes to the session as a secret (stdin of the run-as wrapper), never in its env.
  // TASKDESK_TASK: everything the session starts carries it, so Taskdesk can end what the task leaves behind (cleanup.ts).
  // TASKDESK_TASK_KEY: the task's own key (authz.ts mcpTokenFor): an "Asks you" secret's approval holds only for a
  // program that has it (secrets.ts readSecretFor), not for anyone who knows the task's id.
  const env = { ...(owner ? sdkEnv() : providerEnv(provider, task.model, login.env)), ...taskCompactEnv(windowOf(task)), TASKDESK_TASK: task.id, TASKDESK_TASK_KEY: mcpTokenFor(task.id), ...botLevelEnv(task), ...sessionZoneEnv(task), ...(login.plain ?? {}) };
  // Multiplayer on another provider: endpoint and models through the session's settings, the person's key as a secret.
  // On another place (an SSH machine, the person's Mac) the same, with a guard against that machine's own Claude login.
  const place = placeOf(task);
  const own = sessionOn(provider, task.model, owner, place);
  const settings = own ? own.settings : claudeSettings(provider);
  if (own) Object.assign(login.env, own.secrets);
  // The person's picks of the model's options (web/modeloptions.ts): effort, settings flags, an ultrathink prefix.
  // Only on Claude's own provider (other models behind Claude Code may not take them).
  const traitRun = provider.kind === 'claude' ? claudeRun(task.model, task.traits) : { settings: {} as Record<string, boolean>, prefix: '' };
  const traitSettings = Object.keys(traitRun.settings).length ? traitRun.settings : null;
  // A resumed session goes on from its last entry, or from the point the person rewound to.
  const resumeAt = task.sessionId && !run.fresh ? (getTask(task.id)?.resumeAt ?? null) : null;
  // undefined: a session from before Taskdesk tracked this (the parent of the next message is not known).
  if (!attach) {
    run.lastUuid = task.sessionId ? (run.fresh ? (task.lastUuid ?? undefined) : (resumeAt ?? getTask(task.id)?.lastUuid ?? undefined)) : null;
  }
  const toolEvents = run.toolEvents ?? new Map<string, string>();
  run.toolEvents = toolEvents;
  // Only the connectors the folder's rule allows; without a rule every connector Claude Code has here. Local ones
  // run once in this service for all sessions (mcpproxy.ts), not as a set of processes per session. On another place
  // every connector runs on this Mac (same logins, keys stay here; chrome-devtools is this Mac's Chrome). Claude in
  // Chrome comes from --chrome and stays in every session.
  const remote = isRemote(place);
  // The person's own Mac (macplace.ts): its own Claude setup and MCP servers, so none from here but the Taskdesk tools.
  const onMac = isMacPlace(place);
  const { servers, mcp, personMcp, only } = await taskServers(task, run, owner, remote, onMac);
  const log = (text: string) => addEvent(task.id, { kind: 'status', text });
  let cwd = task.cwd;
  let secrets: PlaceSecrets = { claude: null, gh: null };
  if (remote) {
    // The same Claude setup, memory and logins as on this Mac.
    [cwd] = await Promise.all([prepareFolder(place, task.cwd, log), syncMirror(place, log)]);
    await syncMemory(place, task.cwd, cwd, 'up').catch(() => {});
    secrets = { claude: provider.kind === 'claude' ? (isServer() ? (login.env.CLAUDE_CODE_OAUTH_TOKEN ?? null) : await placeClaudeToken()) : null, gh: placeGhToken(), api: login.env.ANTHROPIC_API_KEY ?? null };
  }
  if (onMac) cwd = await prepareMacFolder(owner?.id ?? null, task.id, task.cwd, log);
  if (run.abort.signal.aborted) throw new Error('aborted');
  if (incog) cwd = INCOGNITO_HOME;
  const tail = stderrTail();
  run.stderrTail = tail;
  const spawner = owner && !onMac ? await ownerSpawner(owner, task.id, incog ? INCOGNITO_HOME : task.cwd, login.env, (d) => {
    tail.add(d);
    run.refusal = wrapperRefusal(d) ?? run.refusal;
    if (/error|taskdesk-as:/i.test(d)) console.error(`[${task.id}@${owner.id}] ${d.trim()}`);
  }, undefined, incog ? boxFor(task.id) : undefined, relayStart(run, incog, attach)) : null;
  if (spawner) {
    run.unit = spawner.unit;
    run.stderrEnd = spawner.stderrEnd;
  }
  if (run.abort.signal.aborted) throw new Error('aborted');
  // Taskdesk memory (memory.ts): here Claude Code's own memory is the store; on another place it has the index and tools.
  const memWho = whoOf(task);
  const memSettings = !incog && !remote && !onMac ? claudeMemorySettings(memWho) : null;
  const memText = incog ? '' : remote || onMac ? await memoryText(task, memWho) : memSettings ? claudeMemoryNote(ownerName(task)) : '';
  if (!incog) Object.assign(env, claudeMemoryEnv(memWho));
  const { advisorModel, ...sessionOpts } = sessionOptions(provider.kind, taskRouteMode(task.route, getSettings(task.owner ?? undefined).routeMode), task.model, !!task.route, task.route?.effort);
  if (run.abort.signal.aborted) throw new Error('aborted');
  if (!attach) {
    // "Ultrathink" (web/modeloptions.ts) goes in front of the turn's first message only, never into the chat's events;
    // not in front of a slash command, which must stay first.
    ({ message, evIds } = openingReplies(task.id, run, message, evIds));
    const first = traitRun.prefix && !message.trimStart().startsWith('/') ? traitRun.prefix + message : message;
    // Its own message, then the ones queued after a "Send now" (they stay queued: the agent reads them at its next
    // step), before any line sent while the turn started. Its uuid: the CLI's acknowledgement marks it read.
    run.firstUuid = run.inbox.open(first, evIds);
  }
  const q = query({
    prompt: run.inbox,
    options: {
      cwd,
      model: task.model,
      resume: task.sessionId ?? undefined,
      ...(resumeAt ? { resumeSessionAt: resumeAt } : {}),
      // Checkpoints of the files the agent edits: rewind restores the code to any message (like Esc Esc in Claude Code).
      enableFileCheckpointing: true,
      pathToClaudeCodeExecutable: claudeBin(),
      permissionMode: 'bypassPermissions',
      allowDangerouslySkipPermissions: true,
      // Incognito: Claude Code's own prompt and nothing else (no CLAUDE.md, settings, memory, skills, hooks).
      settingSources: incog ? [] : ['user', 'project', 'local'],
      // Per mode (modelroute.ts): effort, Economy: Explore on Haiku and general-purpose on Sonnet, Sonnet fallback.
      ...(!incog ? sessionOpts : {}),
      // The person's own effort for this task (Task.traits) wins over the mode's.
      // Without a pick and without the mode's: the recommended level (Medium for Claude).
      ...(traitRun.effort ? { effort: traitRun.effort } : traitRun.defaultEffort && !(sessionOpts as { effort?: string }).effort ? { effort: traitRun.defaultEffort } : {}),
      systemPrompt: incog ? { type: 'preset', preset: 'claude_code' } : { type: 'preset', preset: 'claude_code', append: agentAppend(ownerName(task), agentDevices(task)) + (remote || onMac ? placeNote(place, task.cwd, cwd, ownerName(task)) : '') + (task.channel === 'whatsapp' ? whatsappNote(ownerName(task), chatNotesShown(task.owner ?? null, homeOf(task)), agentDevices(task), linkedLabels(task.owner ?? null)) : '') + (task.bot && !task.channel ? botChatNote({ id: task.id, bot: task.bot }, ownerName(task)) : !run.fresh ? nonBotScheduleNote(task, ownerName(task)) : '') + inboxAppend(task) + projectAppend(task) + memText },
      mcpServers: incog ? {} : { ...servers, ...(remote || onMac ? {} : limitServers(vaultServers(task), only)), taskdesk: taskdeskServer(task.id, run.outcome) },
      // SDK 0.3.333 sends the servers in the initialize request, which needs Claude Code 2.1.326+. The person's Mac and
      // SSH places run their own Claude Code (a Mac had 2.1.278): there the old --mcp-config flag, which every version reads.
      ...(remote || onMac ? { mcpServersDelivery: 'argv' as const } : {}),
      // On the Mac its own MCP servers (~/.claude.json, the project's) come in too.
      strictMcpConfig: incog ? true : onMac ? false : only ? true : personMcp ? personMcp.strict : true,
      disallowedTools: ['AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup', ...(computerUseOn(getSettings(owner?.id ?? null).features) ? [] : CUA_OFF_TOOLS)],
      // Claude in Chrome needs the extension next to Claude Code; on another place chrome-devtools (from this Mac) drives the browser.
      // Server mode has no Chrome next to it: no --chrome (agents use headless Playwright there).
      extraArgs: !onMac && (remote || !caps.chromeLocal) ? { 'replay-user-messages': null } : { chrome: null, 'replay-user-messages': null },
      abortController: run.abort,
      ...(remote ? { spawnClaudeCodeProcess: remoteSpawner(place, cwd, secrets, (d) => (tail.add(d), /error/i.test(d) && console.error(`[${task.id}@${place.id}] ${d.trim()}`))) } : {}),
      ...(spawner ? { spawnClaudeCodeProcess: spawner.spawn } : {}),
      ...(onMac ? { spawnClaudeCodeProcess: macSpawner(owner?.id ?? null, task.id, cwd, provider.kind === 'claude' ? (login.env.CLAUDE_CODE_OAUTH_TOKEN ?? null) : null, login.env.ANTHROPIC_API_KEY ?? null, tail.add) } : {}),
      includePartialMessages: true,
      agentProgressSummaries: true,
      ...(sessionHooks(task, !!run.fresh, !remote && !onMac && !incog) ? { hooks: sessionHooks(task, !!run.fresh, !remote && !onMac && !incog) } : {}),
      env,
      // The task's option flags (Fast mode, Ultracode, Thinking; traitSettings) go in too, also in incognito.
      ...((!incog && (settings || advisorModel || memSettings)) || traitSettings ? { settings: { ...(!incog ? { ...(settings ?? {}), ...(memSettings ?? {}), ...(advisorModel ? { advisorModel } : {}) } : {}), ...(traitSettings ?? {}) } } : {}),
      title: task.sessionId || incog ? undefined : `Taskdesk: ${task.title}${run.fresh ? ' (scheduled run)' : ''}`,
      stderr: (d) => {
        if (/error/i.test(d)) console.error(`[${task.id}] ${d.trim()}`);
      },
    },
  });
  run.q = q;
  try {
    await readSession(task, run, provider, q, mcp, place, toolEvents);
  } finally {
    if (remote) await syncMemory(place, task.cwd, cwd, 'down').catch(() => {});
  }
}

async function readSession(task: Task, run: Run, provider: Provider, q: ReturnType<typeof query>, mcp: McpPick, place: Place, toolEvents: Map<string, string>) {
  for await (const m of q as AsyncIterable<SDKMessage>) {
    run.lastMsgAt = Date.now();
    observeUsage({ task: task.id, person: task.owner, kind: run.fresh || scheduledRuns.has(task.id) ? 'workflow' : 'task', account: run.account ?? null, provider: provider.kind }, m);
    const block = promptBlock(m);
    if (block) run.promptBlocked = block;
    const ended = commandEnded(m);
    if (ended && promptDropped(task.id, run, ended)) closeWhenSettled(run);
    if (m.type === 'user' && 'isReplay' in m && m.isReplay && m.uuid) {
      if (m.uuid === run.firstUuid) run.outcome.read = true;
      run.inbox.ack(m.uuid, { parentUuid: run.lastUuid, sessionId: m.session_id || runSessionId(task.id, run) || null });
      run.lastUuid = m.uuid;
      // The rewind took effect: the message went in after the rewind point.
      if (!run.fresh && getTask(task.id)?.resumeAt) updateTask(task.id, { resumeAt: null, lastUuid: m.uuid });
    } else if ((m.type === 'assistant' || m.type === 'user') && !m.parent_tool_use_id && m.uuid) run.lastUuid = m.uuid;
    if (m.type === 'result') saveSession(task.id, { lastUuid: run.lastUuid });
    if (m.type === 'result' && provider.kind === 'claude') logStreamed(task.id, run);
    if (m.type === 'system' && (m as { subtype?: string }).subtype === 'commands_changed' && !run.fresh) {
      const c = (m as unknown as { commands?: SessionCommand[] }).commands;
      if (Array.isArray(c)) updateTask(task.id, { commands: shownCommands(c) });
    }
    if (m.type === 'system' && m.subtype === 'init') {
      const note = (list: { name: string; status: string }[]) =>
        updateTask(task.id, { mcp: { rule: mcp.rule, limited: !!mcp.servers, servers: list.filter((x) => x.name !== 'taskdesk').map((x) => ({ name: x.name, status: x.status })) } });
      if (run.fresh) saveSession(task.id, { sessionProvider: provider.id });
      else updateTask(task.id, { sessionProvider: provider.id, sessionPlace: place.id });
      note(m.mcp_servers);
      // The "/" menu of the reply box (web/slash.ts): the session's commands, skills included, with their texts.
      if (!run.fresh) {
        const terminal = m.terminal_slash_commands ?? [];
        q.supportedCommands().then((c) => updateTask(task.id, { commands: shownCommands(c, terminal) })).catch(() => {});
      }
      // Servers connect in the background: read their state again once they had time.
      setTimeout(() => {
        if (running.get(task.id) === run) q.mcpServerStatus().then(note).catch(() => {});
      }, 20_000);
    }
    // Usage limits and cost are about the Claude account only (another place uses this Mac's account too).
    if (provider.kind !== 'claude' && (m.type === 'rate_limit_event' || m.type === 'result')) {
      if (m.type === 'result') handleMessage(task.id, { ...m, total_cost_usd: 0 } as SDKMessage, run, toolEvents);
    } else handleMessage(task.id, m, run, toolEvents, true, run.account ?? null);
    trackSubagents(task.id, m, run);
    trackTools(run.tools, m);
    // The service stops: end the session as soon as no tool call runs (its result is in the session). A session under
    // the relay is not ended: the drain lets go of it (detach) and it goes on after the restart.
    if (draining && !detachable(run) && !run.tools.size) {
      ends.push(park(task.id, run));
      break;
    }
    if (m.type === 'result') {
      run.idle = true;
      // The step a Send now stopped is over, but the session stays open (background work): no reason to wait for
      // the session's end, the messages sent now go in at once.
      if (run.sendNow && (run.live.size || run.inbox.unread.size)) deliverSentNow(run);
    }
    else if (m.type === 'assistant' || m.type === 'stream_event') {
      run.idle = false;
      if (!run.stepped) {
        run.stepped = true;
        const go = run.onStep;
        run.onStep = undefined;
        go?.();
      }
    }
    // A turn ended. Close the session unless a message is still unread or a background subagent still works
    // (its result starts another turn).
    if (m.type === 'result') {
      closeWhenSettled(run);
      checkRestored(task.id, run);
    }
    // Sensitive sites (sensitive.ts): their sign-ins do not outlive the turn (sites with an open tab stay).
    if (m.type === 'result' && isServer() && !task.incognito) sensitiveAfterTurn(isMultiplayer() ? (task.owner ?? null) : null);
  }
}

const PORT = Number(process.env.TASKDESK_PORT ?? 5270);
const CODEX_NOTE = otherEngineNote('OpenAI Codex');
const CODEX_WORDS = engineWords('OpenAI Codex', 'update_plan');
const LOOP_WORDS = engineWords("Taskdesk's own agent", 'TodoWrite');

/** The gateway's headers of a person's connector (`taskdesk headers <name>`, run as them), kept for 10 minutes. */
const kitHeaders = new Map<string, { at: number; headers: Promise<Record<string, string>> }>();
function personHeaders(owner: Person, name: string): Promise<Record<string, string>> {
  const key = `${owner.id}:${name}`;
  const hit = kitHeaders.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.headers;
  const headers = kitText(owner, ['headers', name, '--gateway']).then((t) => JSON.parse(t) as Record<string, string>);
  headers.catch(() => kitHeaders.delete(key));
  kitHeaders.set(key, { at: Date.now(), headers });
  return headers;
}

/**
 * The same connectors as a Claude Code session of this task (taskServers, plus the protected ones), for an engine that
 * is not the Claude Agent SDK: each one becomes an SDK server here, served at /mcp/<task>/<name> (enginemcp.ts).
 * Returns their names. Incognito tasks get none.
 */
async function engineServers(task: Task, run: Run): Promise<string[]> {
  if (running.get(task.id) !== run || run.abort.signal.aborted) return [];
  if (task.incognito) {
    dropEngineServers(task.id, run);
    return [];
  }
  const owner = isMultiplayer() ? taskOwner(task) : null;
  const { servers, personMcp, only } = await taskServers(task, run, owner, false, false);
  if (running.get(task.id) !== run || run.abort.signal.aborted) return [];
  const raw: Record<string, unknown> = { ...servers };
  // Without a folder rule Claude Code reads the person's connectors from their ~/.claude.json; these engines get the
  // same list from the person's kit.
  if (owner && personMcp && !personMcp.strict && !only) for (const [n, c] of Object.entries(await personAllServers(owner).catch(() => ({})))) if (!(n in raw)) raw[n] = c;
  Object.assign(raw, limitServers(vaultServers(task), only));
  const out: Record<string, SdkServer> = {};
  for (const [name, cfg] of Object.entries(raw)) {
    const c = cfg as { type?: string; instance?: unknown; url?: string; headers?: Record<string, string>; headersHelper?: string };
    try {
      if (c.type === 'sdk' && c.instance) out[name] = c as SdkServer;
      else if (owner && c.headersHelper) {
        // The helper is the person's kit: run as them, never as the service.
        const { headersHelper: _, ...rest } = c;
        out[name] = proxyServer(`${name}@${owner.id}`, { ...rest, headers: { ...(c.headers ?? {}), ...(await personHeaders(owner, name)) } } as McpServerConfig, os.homedir()) as unknown as SdkServer;
      } else {
        // Claude Code starts these itself, one per session (PER_SESSION in mcp.ts: Cua Driver keeps state per client):
        // here one process per task instead of one shared by every task.
        const own = PER_SESSION.has(name) ? `#${task.id}` : '';
        out[name] = proxyServer(`${owner ? `${name}@${owner.id}` : name}${own}`, cfg as McpServerConfig, task.cwd) as unknown as SdkServer;
      }
    } catch (e) {
      console.error(`[${task.id}] connector ${name} for ${task.provider ?? 'engine'}: ${(e as Error).message}`);
    }
  }
  // A newer turn may have started (or this one was stopped) while we awaited taskServers / personAllServers / personHeaders:
  // never overwrite the newer turn's connectors (which this turn's finally would then drop).
  if (running.get(task.id) !== run || run.abort.signal.aborted) return [];
  const names = registerEngineServers(task.id, out, run);
  // The caller for every tool of these connectors (enginemcp.ts), for engines that show only part of a server's tools.
  // First in the list: agy shows tools in a budget and a server late in the list may get none.
  if (!names.includes(CALLER)) names.unshift(CALLER);
  // Only Claude Code reports how its connectors started; here they are ready when registered.
  const shown = getTask(task.id)?.mcp;
  if (shown?.servers.length) updateTask(task.id, { mcp: { ...shown, servers: shown.servers.map((x) => ({ ...x, status: names.includes(x.name) ? 'connected' : 'failed' })) } });
  return names;
}

/** The URL of one of the task's connectors for engines that are not the Claude Agent SDK. */
const engineUrl = (taskId: string, name: string) => `http://127.0.0.1:${PORT}/mcp/${taskId}/${encodeURIComponent(name)}`;

function codexEnv(useServiceKey: boolean, task: Task) {
  const env = Object.fromEntries(Object.entries(cleanEnv(sessionZoneEnv(task))).filter(([k]) => !/^ANTHROPIC_|^OPENROUTER_|^OPENAI_API_KEY$|^CODEX_API_KEY$/.test(k)));
  delete env.TASKDESK_MCP_TOKEN;
  // A single-user service can use its own OpenAI key if no provider key is set.
  if (useServiceKey && process.env.OPENAI_API_KEY) env.OPENAI_API_KEY = process.env.OPENAI_API_KEY;
  return env;
}

type CodexAccount = { owner: Person | null; key: string | null; sharedFrom?: string; account?: string };

// Exec and the app server need the same Codex home to see the same threads.
function codexAccount(task: Task, p: Provider): CodexAccount {
  const owner = isMultiplayer() ? taskOwner(task) : null;
  const key = readSharedKeyFor(p, owner?.id ?? null).key;
  // An incognito task has its own CODEX_HOME in the box. Only the API key goes in.
  if (task.incognito) return { owner, key };
  const sharedFrom = owner && !key ? sharedLinux(p, owner.id) : undefined;
  return { owner, key, sharedFrom, account: accountOf(p) };
}

// The wrapper copies a shared sign-in into the task owner's own Codex home for that account.
type CodexTurnHome = { account?: string };

function codexTurnHome({ account, sharedFrom }: CodexAccount): CodexTurnHome {
  return { account: sharedFrom ? ['shared', sharedFrom, account].filter(Boolean).join('-') : account };
}

/** How the Codex CLI starts for a task: the program (codexas.ts as the owner on a shared server, codexlaunch.ts on
 *  another place, codexlocal.ts with Taskdesk's hooks, else the CLI; null: the SDK's own), its env, the API key and the
 *  config. The SDK's turns (codexClient) and the app-server's (codexturn.ts) start it the same way. On a shared server
 *  the CLI runs as the task's owner in the unit `unit` (codexas.ts through the run-as wrapper), with the selected key or
 *  ChatGPT sign-in; elsewhere as this user. */
function codexLaunch(task: Task, p: Provider, extra: Record<string, unknown> = {}, unit = unitForTask(task.id), relay = false, selected = codexAccount(task, p), broker?: { path: string; token: string }) {
  // The target may have changed while a turn or a one-shot was preparing its prompt.
  if (blocksReloginProvider(task, p)) throw new Error(`${p.name} is being repaired by this re-login chat. The chat needs another provider.`);
  const { owner, key, sharedFrom, account } = selected;
  const env = codexEnv(!owner && !key, task);
  if (broker) {
    // Another place (codexAwayFor): the SDK starts codexlaunch.ts, which hands its CLI call to the broker; the CLI runs
    // there with that machine's own Codex and sign-in. Nothing of this service's Codex home or hooks goes along.
    return { bin: CODEX_LAUNCH as string | null, env: { ...env, TASKDESK_CODEX_LAUNCH: broker.path, TASKDESK_CODEX_LAUNCH_TOKEN: broker.token }, key: null as string | null, config: extra, metered: !!key };
  }
  if (owner && task.incognito) {
    // Incognito (incognito.ts): Codex in the task's box with only the provider's API key; its ChatGPT sign-in is never
    // copied into a box (a refresh there would end the person's own). No connectors, so no token.
    if (!key) throw new Error(`${p.name} runs in an incognito chat only with an OpenAI API key (⇧A → ${p.name} → API key). Its ChatGPT sign-in stays out of the box.`);
    Object.assign(env, { TASKDESK_CODEX_USER: owner.linuxUser, TASKDESK_CODEX_UNIT: unit, TASKDESK_CODEX_CWD: INCOGNITO_HOME, TASKDESK_CODEX_BOX: boxFor(task.id) });
  } else if (owner) {
    if (!codexCli()) throw new Error('Codex is not installed on this server (scripts/install-codex.sh).');
    // TASKDESK_MCP_TOKEN: the task's token for its connectors (env_http_headers), a secret of the unit, never argv.
    Object.assign(env, { TASKDESK_CODEX_USER: owner.linuxUser, TASKDESK_CODEX_UNIT: unit, TASKDESK_CODEX_CWD: task.cwd, TASKDESK_MCP_TOKEN: mcpTokenFor(task.id) });
    // Under the relay: the turn outlives a restart of the service (detach, codexReattach).
    if (relay) env.TASKDESK_CODEX_RELAY = '1';
    if (sharedFrom) env.TASKDESK_CODEX_SHARED_FROM = sharedFrom;
  } else if (!task.incognito && extra.mcp_servers && requiresMcpToken()) {
    env.TASKDESK_MCP_TOKEN = mcpTokenFor(task.id);
  }
  // Another Codex account (accountOf): its own folder. Shared server: the wrapper's --account (codexas.ts); here CODEX_HOME.
  if (account && owner) env.TASKDESK_CODEX_ACCOUNT = account;
  else Object.assign(env, codexAccountEnv(account));
  // Taskdesk's hooks in the config (codexhooks.ts): the CLI needs its hook-trust flag, which codexas.ts / codexlocal.ts add.
  const hooked = !!extra.hooks && !task.incognito;
  const real = codexBin();
  if (hooked) env.TASKDESK_CODEX_HOOKS = '1';
  if (hooked && !owner && real) env.TASKDESK_CODEX_REAL = real;
  return { bin: owner ? CODEX_AS : hooked && real ? CODEX_LOCAL : real, env, key, config: extra, metered: !!key };
}

/** The Codex SDK for a task (codexLaunch says how its CLI starts). */
function codexClient(task: Task, p: Provider, extra: Record<string, unknown> = {}, unit = unitForTask(task.id), relay = false, selected = codexAccount(task, p), broker?: { path: string; token: string }) {
  const l = codexLaunch(task, p, extra, unit, relay, selected, broker);
  const client = new Codex({
    ...(l.bin ? { codexPathOverride: l.bin } : {}),
    ...(l.key ? { apiKey: l.key } : {}),
    ...(p.baseUrl ? { baseUrl: p.baseUrl } : {}),
    env: l.env,
    config: l.config as never,
  });
  return { client, metered: l.metered, launch: l };
}

/** A person's own Codex ChatGPT sign-in ran out: their "Codex re-login" task signs it in again (relogin.ts). Not for an
 *  API key, a sign-in shared from someone else or an incognito task. */
function codexRelogin(task: Task) {
  const p = getProvider(task.provider);
  if (p.kind !== 'codex' || task.incognito || codexReloginTargets(task).length) return;
  const { owner, key, sharedFrom } = codexAccount(task, p);
  if (key || sharedFrom) return;
  requestCodexRelogin({ id: p.id, name: p.name, account: accountOf(p) }, owner?.id ?? null, (id, text) => send(id, text, 'continue', 'system'));
}

/** Codex without a ChatGPT sign-in or key: OpenAI answers 401 (its exec prints the raw transport errors). */
export const CODEX_SIGNED_OUT = /401 Unauthorized|Missing bearer or basic authentication|Not logged in/i;
export const codexSignedOut = (p: Provider, name: string) =>
  `${p.name} is not signed in for ${name}. Sign in with ChatGPT once (⇧A → ${p.name} → S, or Settings › AI providers), or add an OpenAI API key; then send the message again.`;

/** Codex on another place without a sign-in there (codexAwayFor: that machine's own Codex login). */
export const codexSignedOutThere = (placeName: string) => `Codex is not signed in on ${placeName}: run \`codex login\` there (or \`codex login --device-auth\`), then send the message again.`;

/** Codex reports provider failures in JSONL. Its process can then exit 1 with only its stdin banner on stderr. */
export function codexStreamFailure(outcome: Pick<TurnOutcome, 'error' | 'limit'>, text: string) {
  if (LIMIT_TEXT.test(text) || LIMIT_ERROR.test(text) || quotaText(text)) {
    const ms = resetsIn(text);
    outcome.limit = { text: text.slice(0, 300), resetsAt: ms ? Date.now() + ms : null };
    outcome.error = null;
  } else if (!outcome.limit) outcome.error = text;
}

export function codexExitFailure(outcome: Pick<TurnOutcome, 'error' | 'limit' | 'codexSignedOut' | 'codexBareExit'>, exit: string, provider: Provider, name: string): string | null {
  if (outcome.limit) return null;
  const details = codexExitDetails(exit);
  if (outcome.codexSignedOut || CODEX_SIGNED_OUT.test(outcome.error ?? '') || CODEX_SIGNED_OUT.test(details?.stderr ?? exit)) return codexSignedOut(provider, name);
  if (outcome.error) return outcome.error;
  outcome.codexBareExit = details?.stderr === '';
  return formatCodexExit(exit, details);
}

/** Codex's stderr lines that never name why it exited: its stdin banner and its own log lines below ERROR
 *  ("2026-01-01T00:00:00.000000Z  WARN codex_mcp_startup: MCP server unavailable …"; a connector that did not start
 *  is no reason for the exit). */
const CODEX_NOISE = /^(Reading prompt from stdin\.*|\d{4}-\d\d-\d\dT[\d:.]+Z?\s+(WARN|INFO|DEBUG|TRACE)\b.*)$/;

/** The exit of a Codex turn that sent no failure of its own: its stderr without the noise, or a plain sentence when
 *  nothing is left (the error card then showed only the banner and unrelated connector warnings). */
export function codexExitText(exit: string): string {
  return formatCodexExit(exit, codexExitDetails(exit));
}

function codexExitDetails(exit: string) {
  const m = /^Codex Exec exited with code (\d+):/.exec(exit);
  if (!m) return null;
  const stderr = exit
    .slice(m[0].length)
    .replace(/\x1b\[[0-9;]*m/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !CODEX_NOISE.test(l))
    .join('\n');
  return { code: m[1], stderr };
}

function formatCodexExit(exit: string, details: ReturnType<typeof codexExitDetails>): string {
  if (!details) return exit;
  const { code, stderr } = details;
  return stderr ? `Codex Exec exited with code ${code}: ${stderr}` : `Codex stopped (exit code ${code}) without saying why. Send the message again to go on.`;
}

/** Antigravity without a Google sign-in for the task's owner (the turn runs as the owner, so it is their sign-in). */
export const agySignedOut = (p: Provider, name: string) =>
  `${p.name} is not signed in for ${name}: ${name} signs in once (⇧A → ${p.name} → Sign in), then send the message again.`;

/** The launcher that runs the Codex CLI as the task's owner (shared server). */
const CODEX_AS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'codexas.ts');
const CODEX_LOCAL = path.join(path.dirname(fileURLToPath(import.meta.url)), 'codexlocal.ts');
const CODEX_LAUNCH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'codexlaunch.ts');

/**
 * Codex on another place: an SSH machine or the person's computer (macplace.ts), with that machine's own Codex install
 * and sign-in, like Antigravity there. `spawn` starts the CLI there with `argv` (SSH: remoteAgent, the env on stdin;
 * the computer: the channel, the task's token as the first line of stdin, since the channel passes no TASKDESK_* env).
 * The task's Taskdesk tools and connectors come back as stdio bridges (BRIDGE) through SSH's forward or that computer's
 * service, with this turn's token. Null: the task runs here. `op` names the call (a turn prepares the folder).
 */
type CodexAway = { place: Place; cwd: string; node: string; sock?: string; token: string; url: (n?: string) => string; spawn: (argv: string[], env: Record<string, string>, label: string, mcp: boolean) => BrokerChild; close: () => void };

async function codexAwayFor(task: Task, op: string): Promise<CodexAway | null> {
  if (task.incognito) return null;
  const place = placeOf(task);
  const log = (text: string) => addEvent(task.id, { kind: 'status', text });
  if (isRemote(place)) {
    const [cwd, sock] = await Promise.all([op === 'turn' ? prepareFolder(place, task.cwd, log) : remoteCwd(place, task.cwd), agentSocket(place, op === 'turn' ? task.id : `${task.id}-${op}`)]);
    const fwd = await openMcpForward(task.id);
    return {
      place, cwd, sock, node: 'node', token: fwd.token, close: fwd.close,
      url: (n) => (n ? engineUrl(task.id, n) : `http://127.0.0.1:${PORT}/mcp/${task.id}`),
      spawn: (argv, env, _label, mcp) => remoteAgent(place, { cwd, sock, local: fwd.path, bin: 'codex', args: argv, env: { ...env, ...(mcp ? { TASKDESK_MCP_TOKEN: fwd.token } : {}) } }),
    };
  }
  if (isMacPlace(place)) {
    const person = task.owner ?? null;
    const info = macStatus(person).info;
    if (!info) throw new Error(`${place.name} is not connected.`);
    if (!info.caps.includes('mcp-relay') || !info.port) throw new Error(`Update Taskdesk on ${place.name}: its version cannot pass Codex's Taskdesk tools to the server yet.`);
    const cwd = op === 'turn' ? await prepareMacFolder(person, task.id, task.cwd, log) : macCwd(person, task.cwd);
    const base = `http://127.0.0.1:${info.port}/servermcp/${task.id}`;
    const turn = openTurnMcpToken(task.id);
    const find = 'c=$(command -v codex 2>/dev/null) || c="$HOME/.local/bin/codex"; ';
    return {
      place, cwd, node: info.node ?? 'node', token: turn.token, close: turn.close,
      url: (n) => (n ? `${base}/${encodeURIComponent(n)}` : base),
      spawn: (argv, env, label, mcp) => {
        if (!mcp) return spawnOnMac(person, { argv: ['codex', ...argv], cwd, env, taskId: task.id, label, kind: 'agent' });
        const child = spawnOnMac(person, { script: `IFS= read -r TASKDESK_MCP_TOKEN; export TASKDESK_MCP_TOKEN; ${find}exec "$c" ${argv.map(sq).join(' ')}`, argv: [], cwd, env, taskId: task.id, label, kind: 'agent' });
        child.stdin.write(`${turn.token}\n`);
        return child;
      },
    };
  }
  return null;
}

/** A Codex MCP server entry for one Taskdesk endpoint on another place: the stdio bridge (antigravity.ts BRIDGE) with
 *  the token from the CLI's own env (TASKDESK_MCP_TOKEN, never in its config, which is argv there). */
function codexBridge(away: CodexAway, url: string, timeout: number) {
  return { command: away.node, args: ['-e', BRIDGE, url], env_vars: ['TASKDESK_MCP_TOKEN'], ...(away.sock ? { env: { TASKDESK_MCP_SOCKET: away.sock } } : {}), tool_timeout_sec: 3600, startup_timeout_sec: timeout, default_tools_approval_mode: 'approve' };
}

/** Codex engine: runs on `codex app-server` (mid-turn `turn/steer` + process reuse across queued turns) or falls back
 *  to `codex exec` (next-turn queueing). */

const CODEX_TOOL_ITEMS = new Set(['command_execution', 'mcp_tool_call', 'file_change', 'web_search']);

async function codexTurn(task: Task, run: Run, provider: Provider, message: string, evIds: string[]) {
  // Incognito (incognito.ts): no connectors, no taskdesk tools, no instructions; the box's home is the folder.
  const incog = !!task.incognito;
  const selected = codexAccount(task, provider);
  const home = codexTurnHome(selected);
  const closeToNextTurn = () => {
    run.inbox.late.unshift(...run.inbox.held.splice(0), ...run.inbox.takeUnsent());
    run.inbox.close();
    setLiveMessages(task.id, run, false);
  };
  let openedInbox = false;
  const openForTurn = (live: boolean) => {
    if (openedInbox) return;
    openedInbox = true;
    ({ message, evIds } = openingReplies(task.id, run, message, evIds));
    for (const id of evIds) patchEvent(task.id, id, { queued: false, sendingNow: false });
    if (live) {
      for (const p of run.inbox.held.splice(0)) run.inbox.push(p.text, p.evIds);
      setLiveMessages(task.id, run, true);
    } else {
      closeToNextTurn();
    }
    run.started = true;
  };
  // When we already know this turn cannot use `codex app-server` (SDK transport, API key / metered, or incognito),
  // switch to next-turn queueing immediately before async setup (`codexServerNames`, `engineServers`, etc.).
  if (codexTransport() !== 'appserver' || !!selected.key || incog) openForTurn(false);
  // History is in the task owner's home. It can be read without copying any current shared credentials.
  const history = incog ? selected : { owner: selected.owner, key: null, ...home };
  // The same connectors as a Claude Code session of this task, through Taskdesk's endpoint, but for the names the
  // person's own Codex already loads (codexConnectors; listed once per session, codexServerNames).
  // Another place (an SSH machine, the person's computer): that machine's own Codex runs the turn (codexAwayFor).
  const away = await codexAwayFor(task, 'turn');
  let broker: Awaited<ReturnType<typeof openCodexBroker>> | undefined;
  try {
  // A Bot's level is checked by Taskdesk's hooks, which run only where this service is (codexhooks.ts).
  if (away && task.bot && (task.bot.level ?? 1) < 3) throw new Error(`A Bot below level 3 runs ${provider.name} only on ${serverLabel()}: its level is checked there. Move it back (⌘K → Run this chat on…), or pick another model.`);
  // The person's own Codex config there is not read from here: every connector goes as a bridge of its own name.
  const [names, own] = await Promise.all([incog ? [] : engineServers(task, run), incog || away ? null : codexServerNames(task, provider, history)]);
  // The SDK hands its config to the CLI as `--config` arguments, which every local user can read (ps, the unit's
  // ExecStart). So nothing private goes there on a shared server: the task's token reaches Codex as an env variable
  // (env_http_headers; codexas.ts passes it to the unit as a secret on stdin), and the instructions go into the first
  // message of the thread (a resumed thread has them in its history).
  const shared = isMultiplayer();
  const auth = requiresMcpToken() ? { env_http_headers: { [MCP_TOKEN_HEADER]: 'TASKDESK_MCP_TOKEN' } } : {};
  const headers = { 'x-taskdesk': '1' };
  const connectors = Object.fromEntries(codexConnectors(names, own).map((n) => [n, away ? codexBridge(away, away.url(n), 30) : { url: engineUrl(task.id, n), http_headers: headers, ...auth, tool_timeout_sec: 3600, startup_timeout_sec: 30, default_tools_approval_mode: 'approve' }]));
  run.unit = unitForTask(task.id);
  const instructions = agentAppend(ownerName(task), agentDevices(task), CODEX_WORDS) + (away ? agentPlaceNote(away.place, task.cwd, away.cwd, 'Codex', ownerName(task)) : '') + (task.channel === 'whatsapp' ? whatsappNote(ownerName(task), chatNotesShown(task.owner ?? null, homeOf(task)), agentDevices(task), linkedLabels(task.owner ?? null)) : '') + (task.bot && !task.channel ? botChatNote({ id: task.id, bot: task.bot }, ownerName(task)) : !run.fresh ? nonBotScheduleNote(task, ownerName(task)) : '') + inboxAppend(task) + projectAppend(task) + (await memoryText(task, whoOf(task))) + CODEX_NOTE;
  const relayed = shared && engineRelayOn() && !incog && !away;
  // The CLI there: the person's key (an API key provider) and zone in its env; its Taskdesk tools need the token.
  broker = away
    ? await openCodexBroker(path.join(DATA_DIR, 'fwd'), (argv) => away.spawn(argv, { ...sessionZoneEnv(task), ...(selected.key ? { CODEX_API_KEY: selected.key } : {}) }, 'Codex session', true))
    : undefined;
  // The person's picks of the model's options (web/modeloptions.ts codexOptions): reasoning level and service tier.
  // Plain words only: the SDK puts the level into a `--config` argument as it is.
  const pick = (v: unknown) => (typeof v === 'string' && /^[a-z][a-z0-9_-]{0,39}$/i.test(v) ? v : undefined);
  const routedEffort = task.route?.effort ? clampEffort(taskRouteMode(task.route, getSettings(task.owner ?? undefined).routeMode), task.route.effort) : undefined;
  let reasoningEffort = pick(task.traits?.reasoningEffort);
  if (!reasoningEffort) {
    const models = await providerModels(provider, task.owner);
    const reasoning = reasoningOf(models.find(m => m.id === (task.model || ''))?.options ?? []);
    if (reasoning?.type === 'select') {
      const wanted = routedEffort && reasoning.options.some(o => o.id === routedEffort) ? routedEffort : reasoning.options.find(o => o.isDefault)?.id;
      reasoningEffort = pick(wanted);
    } else if (routedEffort) {
      reasoningEffort = pick(routedEffort);
    }
  }
  const serviceTier = pick(task.traits?.serviceTier);
  const { client: codex, metered, launch } = codexClient(task, provider, {
    ...(shared ? {} : { developer_instructions: instructions }),
    ...(serviceTier && serviceTier !== 'default' ? { service_tier: serviceTier } : {}),
    // The repository's instructions for every engine: a folder with only a CLAUDE.md (no AGENTS.md) gives Codex the
    // same rules Claude Code reads there.
    ...(incog ? {} : { project_doc_fallback_filenames: ['CLAUDE.md'] }),
    // The checks Claude Code runs before a tool call (the Bot's level, the person's and the project's PreToolUse hooks):
    // Codex runs them as its own hook (codexhooks.ts, kit/hooks/engine-guard.mjs). Not in an incognito box.
    // A chat task (WhatsApp) also gets its context back after Codex compacts, like Claude Code's chatHooks.
    ...(incog || away ? {} : { hooks: codexHooks(process.execPath, kitDir(), task.bot ? (task.bot.level ?? 1) : null, isChat(task) && !run.fresh ? `http://127.0.0.1:${PORT}/mcp/${task.id}/${CHAT_CONTEXT}` : undefined) }),
    // Heavy-job slots (heavy.ts): Codex has no hook that can change a command, so its shell reads kit/bin/heavy-env
    // (BASH_ENV), which takes a slot for a heavy command. Set through its own config, so it reaches every shell. Not on
    // another place: its shell has no kit and its commands use that machine, not this one.
    ...(incog || away || !heavyOn() ? {} : { shell_environment_policy: { set: heavyEngineEnv(task.id) } }),
    mcp_servers: incog ? {} : {
      ...connectors,
      taskdesk: away ? codexBridge(away, away.url(), 20) : { url: `http://127.0.0.1:${PORT}/mcp/${task.id}`, http_headers: headers, ...auth, tool_timeout_sec: 3600, startup_timeout_sec: 20, default_tools_approval_mode: 'approve' },
    },
  }, run.unit, relayed, selected, broker);
  const opts: ThreadOptions = {
    model: task.model || undefined,
    workingDirectory: incog ? INCOGNITO_HOME : (away?.cwd ?? task.cwd),
    skipGitRepoCheck: true,
    sandboxMode: 'danger-full-access',
    approvalPolicy: 'never',
    networkAccessEnabled: true,
    webSearchMode: 'live',
    // Any level the model lists (Codex's own `none` too, which the SDK's type leaves out).
    ...(reasoningEffort ? { modelReasoningEffort: reasoningEffort as ThreadOptions['modelReasoningEffort'] } : {}),
  };
  // The app-server (codexturn.ts): the agent's text streams word by word, a running thought shows, and mid-turn
  // `turn/steer` + consecutive queued turn reuse work. Not with an OpenAI API key (the app-server reads no
  // CODEX_API_KEY; exec does) nor in an incognito box (always a key), and not where its last start failed
  // (appServerDown), for a while: those run `codex exec` through the SDK with next-turn queueing.
  const where = `${launch.bin ?? 'sdk'}|${placeOf(task).id}|${task.owner ?? ''}|${selected.account ?? ''}`;
  let viaAppServer = codexTransport() === 'appserver' && !metered && !incog && !launch.env.OPENAI_API_KEY && !!launch.bin && !appServerDown(where);
  openForTurn(viaAppServer);
  if (shared && !task.sessionId && !incog) message = `<developer_instructions>\n${instructions}\n</developer_instructions>\n\n${message}`;
  const toolEvents = new Map<string, string>();
  run.toolEvents = toolEvents;
  let reused = false;
  for (let attempt = 0; ; attempt++) {
    const activeTools = new Set<string>();
    let seenInitialUserMsg = false;
    let steerer: ReturnType<typeof createSteerController> | null = null;
    const as = viaAppServer
      ? appServerThread(() => spawn(launch.bin!, ['app-server', '--listen', 'stdio://'], { env: launch.env, stdio: ['pipe', 'pipe', 'pipe'] }), {
          threadId: task.sessionId,
          model: task.model || undefined,
          cwd: opts.workingDirectory!,
          // What the SDK puts into `--config` arguments, here as the thread's config (JSON-RPC, not argv).
          config: {
            ...launch.config,
            ...(provider.baseUrl ? { openai_base_url: provider.baseUrl } : {}),
            'sandbox_workspace_write.network_access': true,
            web_search: 'live',
            ...(reasoningEffort ? { model_reasoning_effort: reasoningEffort } : {}),
          },
          onTurnReady: () => {
            seenInitialUserMsg = false;
            steerer?.ready();
          },
          nextTurn: async () => {
            if (steerer) await steerer.betweenTurns();
            activeTools.clear();
            seenInitialUserMsg = false;
            const latest = canReuseProcess(task, run, provider, false);
            if (!latest) return null;
            const next = await prepareReuseTurn(latest, run, provider);
            reused = true;
            return { input: next.text };
          },
        })
      : null;
    if (as) {
      steerer = createSteerController(task.id, run, {
        dispatch: async (p, uuid) => {
          const r = await as.steer(p.text, uuid);
          if (r.ok) return 'ok';
          return r.permanent ? 'unsupported' : 'declined';
        },
      });
    }
    const thread = as ?? (task.sessionId ? codex.resumeThread(task.sessionId, opts) : codex.startThread(opts));
    const live = as ? codexLive(task.id) : undefined;
    let seen = false;
    // Lines of the CLI's output handled here (one event per line; the app-server's own count): after a restart the
    // reattach reads the relay from the start and skips them.
    let lines = 0;
    // Before its first event the CLI may not run yet (nothing to let go): such a turn drains the old way.
    if (relayed) run.engine = { snap: () => (seen ? { kind: 'codex', lines: as ? as.lines : lines, metered, home, ...(as ? { proto: 'appserver' as const } : {}) } : null) };
    try {
      const { events } = await thread.runStreamed(message, { signal: run.abort.signal });
      for await (const e of events) {
        // Let go (the service stops): nothing more is handled here, the next service goes on from `lines`.
        if (run.detaching) await new Promise<never>(() => {});
        seen = true;
        lines++;
        if (as) {
          if (e.type === 'user_message.started') {
            if (seenInitialUserMsg) steerer?.ackOne(e.id);
            else seenInitialUserMsg = true;
            continue;
          }
          if (e.type === 'item.started' && CODEX_TOOL_ITEMS.has(e.item.type)) activeTools.add(e.item.id);
          else if (e.type === 'item.completed' && activeTools.delete(e.item.id) && activeTools.size === 0) steerer?.onStepBoundary();
        }
        handleCodexEvent(task.id, provider, e, run.outcome, toolEvents, codexChangeCounts(task, run), live);
      }
      if (steerer) await steerer.stop();
      return { metered, history, reused };
    } catch (e) {
      if (steerer) await steerer.stop();
      if (run.abort.signal.aborted) return { metered, history, reused, failed: e };
      const exit = e instanceof Error ? e.message : String(e);
      // The task's unit from the turn before is still stopping (a queued message starts the next turn at once):
      // stop it and start once more, as for Antigravity.
      if (!seen && attempt === 0 && shared && !away && UNIT_BUSY.test(exit)) {
        await stopRunAs(run.unit).catch(() => {});
        continue;
      }
      // The app-server did not run the turn (missing, too old, no answer): the same turn through the SDK.
      if (as && e instanceof AppServerUnavailable && !as.started) {
        console.error(`[${task.id}] codex app-server unavailable, using exec: ${exit.slice(0, 300)}`);
        markAppServerDown(where);
        viaAppServer = false;
        closeToNextTurn();
        if (shared && !away) await stopRunAs(run.unit).catch(() => {});
        continue;
      }
      const failure = codexExitFailure(run.outcome, exit, provider, ownerName(task));
      // There it is that machine's own sign-in, not the one Taskdesk keeps here.
      const signedOutThere = away && failure === codexSignedOut(provider, ownerName(task));
      return { metered, history, reused, ...(failure && { failed: new Error(signedOutThere ? codexSignedOutThere(away.place.name) : failure) }) };
    } finally {
      if (steerer) await steerer.stop();
      if (live) endCodexLive(live, run);
    }
  }
  } finally {
    broker?.close();
    away?.close();
  }
}

/** The end of a Codex or Antigravity turn: its connectors go, and sensitive sites lose their sign-ins as after a Claude
 *  Code turn (sensitive.ts; the server browser is one of its connectors now). */
function endEngineTurn(task: Task, run: Run) {
  // Only this turn's own connectors: a newer turn of the task (started while this one ended) keeps its own.
  dropEngineServers(task.id, run);
  if (isServer() && !task.incognito) sensitiveAfterTurn(isMultiplayer() ? (task.owner ?? null) : null);
}

async function codexAppServer(task: Task, provider: Provider, operation = 'context', selected = codexAccount(task, provider)) {
  const args = ['app-server', '--listen', 'stdio://', '-c', 'mcp_servers={}'];
  if (provider.baseUrl) args.push('-c', `openai_base_url=${JSON.stringify(provider.baseUrl)}`);
  if (task.model) args.push('-c', `model=${JSON.stringify(task.model)}`);
  return codexProcess(task, provider, args, operation, selected);
}

/** The Codex CLI with `args` for a task: as its owner on a shared server (in the unit `<operation>-<task>`), else as
 *  this user, in the task's folder and the Codex home of `selected`. */
async function codexProcess(task: Task, provider: Provider, args: string[], operation: string, selected: CodexAccount) {
  // A task on another place: that machine's Codex has the thread (codexAwayFor). None when it cannot be reached:
  // never this service's own Codex home, which does not know the thread.
  const where = placeOf(task);
  if (!task.incognito && (isRemote(where) || isMacPlace(where))) {
    const away = await codexAwayFor(task, operation).catch(() => null);
    if (!away) return;
    const child = away.spawn(args, { ...sessionZoneEnv(task), ...(selected.key ? { CODEX_API_KEY: selected.key } : {}) }, `Codex (${operation})`, false);
    child.once('close', () => away.close());
    return child as unknown as ChildProcess;
  }
  // A task owner on a shared server runs the root-owned CLI through the wrapper (codexCli), not the vendored copy.
  const bin = isMultiplayer() && task.owner ? codexCli() : codexBin();
  if (!bin) return;
  const { owner, key, account, sharedFrom } = selected;
  const credentials: Record<string, string> = key ? { CODEX_API_KEY: key } : {};
  // Incognito: in the task's box, where its threads are (incognito.ts).
  if (owner && task.incognito) return runAs(owner, 'incognito', args, { cwd: INCOGNITO_HOME, unit: unitForTask(`${operation}-${task.id}`), secrets: credentials, box: boxFor(task.id), engine: 'codex' });
  return owner
    ? runAs(owner, 'codex', args, { cwd: task.cwd, unit: unitForTask(`${operation}-${task.id}`), secrets: credentials, tmp: tmpKeyForTask(task.id), account, sharedFrom })
    : spawn(bin, args, { cwd: task.cwd, env: { ...codexEnv(!key, task), ...codexAccountEnv(account), ...credentials }, stdio: ['pipe', 'pipe', 'pipe'] });
}

/** The names of the MCP servers a `codex mcp list --json` child prints (every entry, enabled or not: a disabled one
 *  still breaks a same-named override). Null when it fails, prints no list, or takes longer than `ms`. */
function serverNamesFrom(child: Pick<ChildProcess, 'stdin' | 'stdout' | 'kill' | 'on'>, ms = 10_000): Promise<OwnServers | null> {
  return new Promise((resolve) => {
    let done = false;
    const settle = (names: OwnServers | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(names);
    };
    const timer = setTimeout(() => {
      settle(null);
      child.kill('SIGTERM');
    }, ms);
    let out = '';
    child.stdin?.end();
    child.stdout?.on('data', (d: Buffer | string) => (out += d));
    child.on('error', () => settle(null));
    child.on('close', (code: number | null) => {
      if (code !== 0) return settle(null);
      try {
        const list: unknown = JSON.parse(out);
        if (!Array.isArray(list)) return settle(null);
        settle(new Set(list.flatMap((s) => (typeof s?.name === 'string' ? [s.name as string] : []))));
      } catch {
        settle(null);
      }
    });
  });
}

/** Per task: the names its person's own Codex loads and the session they were read for (undefined until the first
 *  turn names one). Read once per session, not every turn; a new session (or a failed list) reads them again. */
/** The names the person's own Codex loads. */
type OwnServers = Set<string>;
const codexServerCache = new Map<string, { session?: string; names: OwnServers }>();

/** The cached entry for this task's session, if any: an entry read before the session had an id adopts it. */
export function cachedServerNames<T extends Set<string>>(cache: Map<string, { session?: string; names: T }>, taskId: string, session: string | undefined) {
  const hit = cache.get(taskId);
  if (!hit || (hit.session !== undefined && hit.session !== session)) return undefined;
  hit.session = session;
  return hit.names;
}

/** The MCP servers the person's own Codex loads, read in the turn's own Codex home and folder (`history` of codexTurn). */
async function codexServerNames(task: Task, provider: Provider, selected: CodexAccount): Promise<OwnServers | null> {
  const hit = cachedServerNames(codexServerCache, task.id, task.sessionId ?? undefined);
  if (hit) return hit;
  const child = await codexProcess(task, provider, ['mcp', 'list', '--json'], 'servers', selected);
  const names = child ? await serverNamesFrom(child) : null;
  if (names) codexServerCache.set(task.id, { session: task.sessionId ?? undefined, names });
  else codexServerCache.delete(task.id);
  return names;
}

/** Taskdesk's own servers: they reach Codex whatever the person's Codex lists. */
const TASKDESK_SERVERS = new Set(['taskdesk', CALLER, 'browser']);

/** The task's connectors Codex gets. Codex merges a `-c mcp_servers.<name>.url=…` override into the person's own entry
 *  of that name and refuses a stdio entry with a url, so a name the person's Codex has stays theirs. `own` null: all. */
export function codexConnectors(names: string[], own: Set<string> | null): string[] {
  return own ? names.filter((n) => TASKDESK_SERVERS.has(n) || !own.has(n)) : names;
}

async function refreshCodexContext(task: Task, provider: Provider, selected?: CodexAccount) {
  const sessionId = getTask(task.id)?.sessionId;
  if (!sessionId) return;
  try {
    const child = await codexAppServer(task, provider, 'context', selected);
    if (!child) return;
    const usage = await readCodexContext(child, sessionId);
    const current = getTask(task.id);
    if (usage && current?.sessionId === sessionId && current.provider === provider.id) {
      updateTask(task.id, { reportedContext: { provider: provider.id, ...usage } });
    }
  } catch {
    // Older Codex versions can run tasks without reporting context through the app server.
  }
}

// Codex exec ends with totals for the whole thread. Each response of the thread's newest turn has its own
// token counts and actual model in the rollout. On a shared server only the owner's kit reads that file.
// The turn counts however it ended; its id comes back only when it completed (the point Rewind takes).
async function completedCodexTurn(task: Task, provider: Provider, selected: CodexAccount, threadId: string, kind: UsageKind, opts: { previous?: string; metered?: boolean; replay?: boolean }) {
  let turn: Awaited<ReturnType<typeof lastCodexTurn>>;
  try {
    const child = await codexAppServer(task, provider, 'completed', selected);
    turn = child && await lastCodexTurn(child, threadId);
    if (!turn || turn.id === opts.previous) return;
    if (turn.rollout) {
      const { owner, account } = selected;
      const folder = codexTurnHome(selected).account;
      const rows = owner
        ? await kitJson(owner, ['codex-usage', turn.rollout, threadId, turn.id, ...(folder ? ['--account', folder] : [])], { timeoutMs: 5000 }) as CodexUsageRow[]
        : await codexUsageRows(turn.rollout, threadId, turn.id, account);
      recordCodexUsage({ task: task.id, person: task.owner, kind }, threadId, turn.id, rows, opts);
    }
  } catch {
    // An older kit or missing history must not change how the turn ended.
  }
  return turn?.completed ? turn.id : undefined;
}

async function compactCodex(task: Task, run: Run, provider: Provider, instructions: string) {
  run.inbox.close();
  const current = getTask(task.id);
  if (!current?.sessionId || current.provider !== provider.id) {
    run.outcome.error = 'Send a message to Codex before compacting this conversation.';
    return;
  }
  const selected = codexAccount(task, provider);
  const child = await codexAppServer(task, provider, 'compact', selected);
  const result = child && await compactCodexThread(child, current.sessionId, run.abort.signal);
  if (run.abort.signal.aborted) return;
  if (!result) {
    run.outcome.error = 'Codex could not compact this conversation.';
    return;
  }
  const before = current.reportedContext?.provider === provider.id ? current.reportedContext.used : 0;
  const after = result.usage?.used;
  updateTask(task.id, { reportedContext: result.usage ? { provider: provider.id, ...result.usage } : undefined });
  const row = addEvent(task.id, { kind: 'compact', before, after, trigger: 'manual' });
  run.compact = { before, after, manual: true, row: row.id };
  // Codex's app server compacts with its own summary prompt: it takes no instructions. Say so, so they are not lost silently.
  if (instructions) addEvent(task.id, { kind: 'status', text: 'Codex compacted the conversation in its own way: it takes no instructions for what to keep, so the text after /compact was not used. Send it as a message if it still matters.' });
  // The compaction is a Codex turn of its own: its model calls count like a message's. `replay` skips rows already saved,
  // should Codex still name the turn before it.
  if (!task.incognito) {
    const history = { owner: selected.owner, key: null, ...codexTurnHome(selected) };
    await completedCodexTurn(task, provider, history, current.sessionId, run.fresh || scheduledRuns.has(task.id) ? 'workflow' : 'task', { metered: !!selected.key, replay: true });
  }
}

async function runCodex(task: Task, run: Run, provider: Provider, message: string, evIds: string[]) {
  try {
    const compact = compactRequest(message);
    if (compact) {
      ({ message, evIds } = openingReplies(task.id, run, message, evIds));
      for (const id of evIds) patchEvent(task.id, id, { queued: false, sendingNow: false });
      run.inbox.late.unshift(...run.inbox.held.splice(0), ...run.inbox.takeUnsent());
      run.inbox.close();
      run.started = true;
      setLiveMessages(task.id, run, false);
      await compactCodex(task, run, provider, compact.instructions);
      return;
    }
    // Several queued messages can be sent together as one Codex turn. They don't have individual boundaries.
    const eventId = evIds.length === 1 && !task.incognito ? evIds[0] : undefined;
    let parentId: string | undefined;
    if (task.sessionId && eventId) {
      const child = await codexAppServer(task, provider, 'boundary');
      const parent = child && await lastCodexTurn(child, task.sessionId);
      if (parent?.completed) parentId = parent.id;
      if (parentId && !run.abort.signal.aborted) {
        patchEvent(task.id, eventId, { codexPosition: { threadId: task.sessionId, parentId } });
      }
    }
    if (run.abort.signal.aborted) return;
    const { metered, history, reused, failed } = await codexTurn(task, run, provider, message, evIds);
    // The service stops: the next one resumes this thread at once, so nothing here may hold it.
    if (run.parked) return;
    const completed = !failed && !run.outcome.error && !run.outcome.limit && !run.abort.signal.aborted;
    if (completed && !run.fresh) await refreshCodexContext(task, provider, history);
    const threadId = runSessionId(task.id, run);
    // Another place keeps its rollouts there, so a turn that did not complete has nothing to read here.
    const place = placeOf(task);
    const lookUp = completed || !(isRemote(place) || isMacPlace(place));
    if (lookUp && run.outcome.codexStarted && threadId && !task.incognito) {
      const turnId = await completedCodexTurn(task, provider, history, threadId, run.fresh || scheduledRuns.has(task.id) ? 'workflow' : 'task', { previous: parentId, metered });
      if (completed && eventId && turnId && !reused) patchEvent(task.id, eventId, { codexPosition: { threadId, parentId, turnId } });
    }
    if (failed) throw failed;
  } finally {
    if (!run.parked) endEngineTurn(task, run);
  }
}

/** An event the service before the restart already handled: only what it says about the turn's outcome counts again
 *  (the chat and tool events are there already). */
function replayCodexOutcome(outcome: TurnOutcome, e: CodexTurnEvent) {
  if (e.type === 'turn.started') outcome.codexStarted = true;
  if (e.type !== 'thread.started') outcome.read = true;
  if (e.type === 'turn.completed') outcome.error = outcome.limit = null;
  if (e.type === 'error' || e.type === 'turn.failed') codexStreamFailure(outcome, e.type === 'error' ? e.message : e.error.message);
  if (e.type === 'item.completed' && e.item.type === 'error' && CODEX_SIGNED_OUT.test(e.item.message)) outcome.codexSignedOut = true;
}

/**
 * The second half of a Codex turn a restart interrupted: the CLI went on under the relay. The relay still has its
 * output from the start; the lines the old service handled are skipped, the rest go on as in codexTurn, until the CLI
 * exits. (Codex's own calls to Taskdesk's MCP endpoint that came during the restart failed: the agent sees an error.)
 */
async function codexReattach(task: Task, run: Run, provider: Provider, snap: RelaySnap) {
  const eng = snap.engine as Extract<EngineSnap, { kind: 'codex' }>;
  // Queued messages restored by reattach() sit in inbox.items; move them to inbox.late before closing so Send now finds them.
  run.inbox.late.unshift(...run.inbox.held.splice(0), ...run.inbox.takeUnsent());
  run.inbox.close();
  run.started = true;
  setLiveMessages(task.id, run, false);
  try {
    // The connectors at /mcp/<task>/<name> again: Codex still calls them.
    await engineServers(task, run);
    if (run.abort.signal.aborted) throw new Error('aborted');
    let stderr = '';
    const child = engineRelay(taskOwner(task), 'codex', [], { cwd: task.cwd, unit: snap.unit, attach: { from: 0 }, onStderr: (d) => (stderr = (stderr + d).slice(-4000)) });
    run.relay = child;
    const ended = new Promise<number | null>((r) => child.once('exit', (code: number | null) => r(code)));
    child.on('error', (e: Error) => console.error(`[${task.id}] codex reattach: ${e.message}`));
    const toolEvents = run.toolEvents ?? new Map<string, string>();
    run.toolEvents = toolEvents;
    let lines = 0;
    run.engine = { snap: () => ({ ...eng, lines }) };
    const onAbort = () => child.kill('SIGTERM');
    run.abort.signal.addEventListener('abort', onAbort, { once: true });
    // A turn on the app-server (codexturn.ts): its lines are JSON-RPC, read with the same mapper as the live turn (the
    // lines handled before rebuild its state). It does not end by itself: its stdin closes once the turn ended.
    const mapper = eng.proto === 'appserver' ? new AppServerMapper() : null;
    const live = mapper ? codexLive(task.id) : undefined;
    try {
      for await (const line of readline.createInterface({ input: child.stdout, crlfDelay: Infinity })) {
        run.lastMsgAt = Date.now();
        // A detach of this turn (the next restart): wait; once let go, nothing more is handled here.
        while (run.detaching && !run.parked) await wait(50);
        if (run.parked) await new Promise<never>(() => {});
        lines++;
        if (mapper) {
          let m: Parameters<AppServerMapper['feed']>[0];
          try {
            m = JSON.parse(line);
          } catch {
            continue;
          }
          const fresh = lines > eng.lines;
          // A request of the app-server (none should come): refused, as the live turn does; once only.
          const reply = fresh ? serverRequestAnswer(m) : null;
          if (reply) child.stdin.write(`${JSON.stringify(reply)}\n`);
          for (const e of mapper.feed(m)) {
            if (fresh) handleCodexEvent(task.id, provider, e, run.outcome, toolEvents, codexChangeCounts(task, run), live);
            else replayCodexOutcome(run.outcome, e);
          }
          if (fresh && mapper.ended) child.stdin.end();
          continue;
        }
        let e: ThreadEvent;
        try {
          e = JSON.parse(line) as ThreadEvent;
        } catch {
          continue;
        }
        if (lines <= eng.lines) {
          replayCodexOutcome(run.outcome, e);
          continue;
        }
        handleCodexEvent(task.id, provider, e, run.outcome, toolEvents, codexChangeCounts(task, run));
      }
      if (mapper && !mapper.ended && !run.abort.signal.aborted && !child.gone && !run.parked) child.stdin.end();
      const code = await ended;
      if (child.gone || run.parked) return;
      const stopped = run.abort.signal.aborted;
      // The attach process ends at once on a stop; Codex holds the thread until its unit is gone.
      if (stopped) await stopRunAs(snap.unit).catch(() => {});
      const failure = !stopped && code !== 0 ? codexExitFailure(run.outcome, `Codex Exec exited with code ${code ?? 1}: ${stderr}`, provider, ownerName(task)) : null;
      // Older snapshots did not record the Codex home. Keep their existing account selection.
      const history = eng.home ? { owner: taskOwner(task), key: null, ...eng.home } : codexAccount(task, provider);
      if (!stopped && !failure && !run.outcome.error && !run.outcome.limit && !run.fresh) await refreshCodexContext(task, provider, history);
      const threadId = runSessionId(task.id, run);
      if (run.outcome.codexStarted && threadId) await completedCodexTurn(task, provider, history, threadId, run.fresh || scheduledRuns.has(task.id) ? 'workflow' : 'task', { metered: eng.metered, replay: true });
      if (failure) throw new Error(failure);
    } finally {
      run.abort.signal.removeEventListener('abort', onAbort);
      if (live) endCodexLive(live, run);
    }
  } finally {
    if (!run.parked) endEngineTurn(task, run);
  }
}

async function runAntigravity(task: Task, run: Run, provider: Provider, message: string, evIds: string[]) {
  try {
    await agyTurn(task, run, provider, message, evIds);
  } finally {
    if (!run.parked) endEngineTurn(task, run);
  }
}

/** The memory part of a turn's prompt for an engine without the native memory: the index and the rules (taskdesk mode). */
async function memoryText(task: Task, who: MemoryWho): Promise<string> {
  if (task.incognito) return '';
  const brief = await memoryBrief(who, task.cwd);
  return brief ? memoryNote(ownerName(task), brief) : '';
}

// ---- Taskdesk's own agent loop (agentloop.ts): OpenRouter and local models without Claude Code ----

/** The taskdesk tools and the task's connectors as functions for the loop. Taskdesk tools always; a connector's own
 *  tools while all of them stay under LOOP_TOOL_BUDGET, else only `connectors` (call_tool reaches every tool). */
const LOOP_TOOL_BUDGET = 80;
async function loopTools(task: Task, run: Run): Promise<ExternalTool[]> {
  const names = await engineServers(task, run);
  type McpTool = { name: string; description?: string; inputSchema?: Record<string, unknown> };
  type ListAnswer = { result?: { tools?: McpTool[] }; error?: { message: string } };
  const toolsOf = async (server: string): Promise<McpTool[]> => {
    const ask = (m: { id: number; method: string; params?: Record<string, unknown> }) => (server === 'taskdesk' ? handleMcp(task.id, m) : handleEngineMcp(task.id, server, m)) as Promise<ListAnswer | null>;
    try {
      await ask({ id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'taskdesk-loop', version: '1' } } });
      return (await ask({ id: 1, method: 'tools/list' }))?.result?.tools ?? [];
    } catch (e) {
      console.error(`[${task.id}] loop: tools of ${server}: ${(e as Error).message}`);
      return [];
    }
  };
  // Two tools whose names differ only in characters the API does not take (a.b and a_b) would get one name.
  const taken = new Set<string>();
  const unique = (name: string) => {
    let n = name;
    for (let i = 2; taken.has(n); i++) n = `${name.slice(0, 60)}_${i}`;
    taken.add(n);
    return n;
  };
  const fn = (server: string, t: McpTool): ExternalTool & { display: string } => {
    const { $schema: _, ...schema } = (t.inputSchema ?? { type: 'object', properties: {} }) as Record<string, unknown>;
    return {
      name: unique(loopFunctionName(server, t.name)),
      display: `mcp__${server}__${t.name}`,
      description: `${server === 'taskdesk' ? '' : `[${server}] `}${t.description ?? t.name}`,
      parameters: { type: 'object', properties: {}, ...schema },
      call: async (args) => {
        const m = { id: 2, method: 'tools/call', params: { name: t.name, arguments: args } };
        const a = (server === 'taskdesk' ? await handleMcp(task.id, m) : await handleEngineMcp(task.id, server, m)) as { result?: { content?: unknown; isError?: boolean }; error?: { message: string } } | null;
        if (!a) return { text: 'No answer.', isError: true };
        if (a.error) return { text: a.error.message, isError: true };
        return { text: toolResultText(a.result?.content) || '(no output)', isError: !!a.result?.isError };
      },
    };
  };
  const out = (await toolsOf('taskdesk')).map((t) => fn('taskdesk', t));
  const servers = names.filter((n) => n !== CALLER);
  const lists = await Promise.all(servers.map(async (n) => ({ n, tools: await toolsOf(n) })));
  const count = lists.reduce((a, l) => a + l.tools.length, 0);
  if (count && count + out.length <= LOOP_TOOL_BUDGET) for (const l of lists) out.push(...l.tools.map((t) => fn(l.n, t)));
  else if (count) out.push(...(await toolsOf(CALLER)).map((t) => fn(CALLER, t)));
  return out;
}

/** The loop's environment for its commands: the service's, without provider keys, plus the task's mark. */
function loopEnv(task: Task): Record<string, string> {
  const env = Object.fromEntries(Object.entries(cleanEnv(sessionZoneEnv(task))).filter(([k]) => !/^ANTHROPIC_|^OPENROUTER_|^OPENAI_API_KEY$|^CODEX_API_KEY$|^CLAUDE_CODE_OAUTH/.test(k)));
  return { ...env, TASKDESK_SESSION: '1', TASKDESK_TASK: task.id, TASKDESK_TASK_KEY: mcpTokenFor(task.id), ...botLevelEnv(task) };
}

/** Where the loop calls the provider (address, key, headers, model). Throws a message for the person when it cannot. */
function loopTarget(task: Task, provider: Provider, model = task.model || provider.models[0] || '') {
  const ep = loopEndpoint(provider, readKeyFor(provider.key, isMultiplayer() ? task.owner ?? null : null));
  if (!ep.baseUrl) throw new Error(`${provider.name} has no address. Set it in Settings › AI providers.`);
  if (provider.key && !ep.apiKey && needsKey(provider)) throw new Error(`${provider.name}: the key ${provider.key} is missing. Add it in Settings › AI providers.`);
  if (!model) throw new Error(`${provider.name} has no model for this chat. Pick one: ⌘⇧M (⌘K → Model…).`);
  // OpenRouter: the cost of each call in its usage. Only there: other servers may refuse a field they do not know.
  return { ...ep, model, ...(provider.kind === 'openrouter' ? { extraBody: { usage: { include: true } } } : {}) };
}

function loopUsage(task: Task, kind: 'task' | 'workflow' | 'orchestrator' | 'taskdesk', provider: Provider) {
  return (u: LoopUsage) => {
    observeUsage({ task: task.id, person: task.owner, kind, provider: provider.kind }, { type: 'assistant', message: { id: u.id || randomUUID(), model: u.model, usage: { input_tokens: Math.max(0, u.prompt - u.cached), output_tokens: u.completion, cache_read_input_tokens: u.cached } } });
    if (typeof u.cost === 'number' && u.cost > 0) {
      const t = getTask(task.id);
      if (t) updateTask(task.id, { costUsd: t.costUsd + u.cost });
    }
  };
}

/** One turn on the loop engine: the session (a JSON file per session id) goes on, or a new one starts. */
async function runLoopTurn(task: Task, run: Run, provider: Provider, message: string, evIds: string[]) {
  ({ message, evIds } = openingReplies(task.id, run, message, evIds));
  for (const id of evIds) patchEvent(task.id, id, { queued: false, sendingNow: false });
  for (const p of run.inbox.held.splice(0)) run.inbox.push(p.text, p.evIds);
  run.started = true;
  try {
    const target = loopTarget(task, provider);
    const own = task.sessionId?.startsWith('loop-') && (task.sessionProvider ?? '') === provider.id;
    const sessionId = own ? task.sessionId! : `loop-${randomUUID()}`;
    if (!own) {
      if (compactRequest(message)) {
        run.outcome.error = `Send a message to ${provider.name} before compacting this conversation.`;
        return;
      }
      // The same provider ran on Claude Code before (the setting changed): the new session hears the conversation.
      if (task.sessionId) message = handoverFor(task.id, run, "this chat now runs on Taskdesk's own agent loop. This is a new session.", message);
      if (run.fresh) saveSession(task.id, { sessionId, sessionProvider: provider.id });
      else updateTask(task.id, { sessionId, sessionProvider: provider.id, sessionPlace: placeOf(task).id, reportedContext: undefined });
    }
    const tools = await loopTools(task, run);
    const toolEvents = new Map<string, string>();
    run.toolEvents = toolEvents;
    const system = loopIntro(task.cwd, ownerName(task), personZone(task.owner)) + agentAppend(ownerName(task), agentDevices(task), LOOP_WORDS) + (task.channel === 'whatsapp' ? whatsappNote(ownerName(task), chatNotesShown(task.owner ?? null, homeOf(task)), agentDevices(task), linkedLabels(task.owner ?? null)) : '') + (task.bot && !task.channel ? botChatNote({ id: task.id, bot: task.bot }, ownerName(task)) : !run.fresh ? nonBotScheduleNote(task, ownerName(task)) : '') + inboxAppend(task) + projectAppend(task) + (await memoryText(task, whoOf(task))) + LOOP_NOTE + loopInstructions(task.cwd);
    const rawWindow = await loopWindow(provider, target.model, target.apiKey);
    const window = task.contextWindow ? Math.min(rawWindow, task.contextWindow) : rawWindow;
    const env = loopEnv(task);
    const opts: LoopOptions = {
      ...target,
      system,
      sessionFile: path.join(DATA_DIR, 'loop', `${sessionId}.json`),
      cwd: task.cwd,
      tools,
      env,
      signal: run.abort.signal,
      // The checks Claude Code runs before a tool call: the person's and the project's PreToolUse hooks, the Bot's level,
      // and on a server the heavy-job slots (loophooks.ts).
      guard: loopGuard({ cwd: task.cwd, env, sessionId, botLevel: env.TASKDESK_BOT_LEVEL, signal: run.abort.signal, rewrite: heavyOn() ? (tool, input) => (tool === 'Bash' ? heavyInput(input, undefined, undefined, task.cwd) : null) : undefined }),
      takeMessages: () => {
        if (run.abort.signal.aborted || run.sendNow) return [];
        const next = run.inbox.takeUnsent();
        for (const p of next) markTaken(task.id, p);
        return next.map((p) => p.text);
      },
      contextWindow: window,
      onText: (text) => addEvent(task.id, { kind: 'assistant', text }),
      onThought: (text) => {
        const step = thinkingEvent(text);
        if (step) addEvent(task.id, step);
      },
      onTool: (id, display, input, result) => {
        if (display.startsWith('mcp__taskdesk__')) return;
        const ev = {
          kind: 'tool' as const,
          name: display,
          summary: summarizeInput(display, input),
          input: JSON.stringify(input, null, 2).slice(0, display === 'TodoWrite' ? 20000 : 4000),
          ...toolStats(display, input),
          ...(result ? { result: result.text.slice(0, 4000), isError: !!result.isError, status: result.isError ? ('failed' as const) : ('completed' as const), ...(result.exitCode !== undefined ? { exitCode: result.exitCode } : {}) } : { status: 'running' as const }),
        };
        const known = toolEvents.get(id);
        if (known) patchEvent(task.id, known, ev);
        else toolEvents.set(id, addEvent(task.id, ev).id);
      },
      onUsage: (u) => {
        run.outcome.read = true; // the model answered: it read the message
        loopUsage(task, run.fresh || scheduledRuns.has(task.id) ? 'workflow' : 'task', provider)(u);
      },
      onContext: (used, capacity) => updateTask(task.id, { reportedContext: { provider: provider.id, used, capacity }, contextUsed: used, contextUsedAt: Date.now() }),
      onCompact: (before, after, summary) => {
        const manual = !!compactRequest(message);
        const row = addEvent(task.id, { kind: 'compact', before, after, trigger: manual ? 'manual' : 'auto', summary });
        run.compact = { before, after, manual, summary, row: row.id };
        updateTask(task.id, { reportedContext: { provider: provider.id, used: after, capacity: window }, contextUsed: after, contextUsedAt: Date.now() });
      },
    };
    const r = await runLoop(opts, message, sessionId);
    run.outcome.lastText = r.lastText;
    if (r.stopped === 'aborted' || run.abort.signal.aborted) run.outcome.aborted = !run.sendNow;
    else if (r.stopped === 'max_steps') addEvent(task.id, { kind: 'status', text: `Stopped after ${r.steps} model calls in one turn.` });
  } catch (e) {
    if (run.abort.signal.aborted) {
      run.outcome.aborted = !run.sendNow;
      return;
    }
    const text = (e as Error).message;
    const status = e instanceof LoopHttpError ? e.status : 0;
    if (status === 402 || status === 429 || LIMIT_TEXT.test(text) || LIMIT_ERROR.test(text)) {
      const ms = resetsIn(text);
      run.outcome.limit = { text: `${provider.name}: ${text}`.slice(0, 300), resetsAt: ms ? Date.now() + ms : null };
    } else if (status === 401 || status === 403) run.outcome.error = `${provider.name} refused the key (${text.slice(0, 200)}). Check the key in Settings › AI providers.`;
    else run.outcome.error = text.startsWith(provider.name) ? text : `${provider.name}: ${text}`;
  } finally {
    endEngineTurn(task, run);
  }
}

/** One question on the loop engine without tools or a kept session (the orchestrator, summaries). */
async function loopOneShot(task: Task, p: Provider, o: { system: string; prompt: string; small?: boolean; abort?: AbortController }): Promise<string> {
  const target = loopTarget(task, p);
  return askOnce({ ...target, signal: o.abort?.signal, maxTokens: 4000, onUsage: loopUsage(task, o.small ? 'taskdesk' : 'orchestrator', p) }, o.system, o.prompt);
}

/** One turn of a task, per engine (engines.ts says what each can do). A new engine is one entry here. */
const ENGINE_TURNS: Record<Engine, (task: Task, run: Run, provider: Provider, message: string, evIds: string[]) => Promise<void>> = {
  claude: runClaude,
  codex: runCodex,
  antigravity: runAntigravity,
  acp: (task, run, provider, message, evIds) => runAcp(task, run, provider, message, evIds),
  loop: runLoopTurn,
};

/** A Codex item's status (and a command's exit code) as the stored tool event's: a finished item without a known
 *  status reads as completed. */
function codexStatus(status: unknown, done: boolean, exitCode?: number | null): { status: ItemStatus; exitCode?: number } {
  const s = engineStatus(status) ?? (done ? 'completed' : 'running');
  const failed = done && typeof exitCode === 'number' && exitCode !== 0;
  return { status: failed ? 'failed' : done && s === 'running' ? 'completed' : s, ...(typeof exitCode === 'number' ? { exitCode } : {}) };
}

/** When each Codex reasoning item started (item.started), until it completes. */
const codexThoughtFrom = new Map<string, number>();

/** How long a thought runs before its step shows (running) in the chat: the app-server reports many short reasoning
 *  items without a summary, which would only flicker. A summary piece shows it at once. */
const THOUGHT_SHOW_MS = 1000;

/** A Codex turn's live part over the app-server (codexturn.ts): the agent's text pieces go to the apps as `delta`, like
 *  Claude Code's, and a thought that runs shows as a running thinking step (`thoughts`: its event, or the timer that
 *  adds it). Null for a turn through the SDK, which sends neither. */
type CodexLive = { taskId: string; streamed: Streamed; thoughts: Map<string, { ev?: string; timer?: NodeJS.Timeout }> };

function codexLive(taskId: string): CodexLive {
  return { taskId, streamed: { events: 0, pieces: 0, chars: 0 }, thoughts: new Map() };
}

/** The turn ended (or stopped, or let go): no thought runs any more. One that never completed goes without a trace, as a
 *  thought without text does; the text the apps were sent goes too, and the turn logs what it streamed. */
function endCodexLive(live: CodexLive, run?: Pick<Run, 'detaching' | 'parked' | 'reattached'>) {
  for (const [id, t] of live.thoughts) {
    clearTimeout(t.timer);
    // Also when the service lets go of the turn: the next one does not know this step, and adds the thought anew.
    if (t.ev) patchEvent(live.taskId, t.ev, { hidden: 'replaced' });
    live.thoughts.delete(id);
  }
  if (run?.detaching || run?.parked) return;
  broadcast({ type: 'delta-clear', taskId: live.taskId });
  console.log(streamedLine(live.taskId, { streamed: live.streamed, reattached: run?.reattached }));
}

/** Where the app-server last failed to start (codexTurn's `where`): those turns use the SDK until then. */
const appServerDownUntil = new Map<string, number>();
const APP_SERVER_RETRY_MS = 30 * 60_000;
const appServerDown = (where: string) => (appServerDownUntil.get(where) ?? 0) > Date.now();
const markAppServerDown = (where: string) => appServerDownUntil.set(where, Date.now() + APP_SERVER_RETRY_MS);

export function handleCodexEvent(taskId: string, provider: Provider, e: CodexTurnEvent, outcome: TurnOutcome, toolEvents: Map<string, string>, counts?: (evId: string, paths: string[]) => void, live?: CodexLive) {
  if (e.type === 'thread.started') {
    if (running.get(taskId)?.fresh) {
      saveSession(taskId, { sessionId: e.thread_id, sessionProvider: provider.id });
      return;
    }
    const newSession = getTask(taskId)?.sessionId !== e.thread_id;
    updateTask(taskId, { sessionId: e.thread_id, sessionProvider: provider.id, ...(getTask(taskId) ? { sessionPlace: placeOf(getTask(taskId)!).id } : {}), ...(newSession && { reportedContext: undefined }) });
    return;
  }
  if (e.type === 'turn.started') outcome.codexStarted = true;
  // A failed turn read nothing; any other turn event means Codex took the message.
  if (e.type !== 'turn.failed' && e.type !== 'error') outcome.read = true;
  if (e.type === 'turn.failed' || e.type === 'error') {
    codexStreamFailure(outcome, e.type === 'error' ? e.message : e.error.message);
    return;
  }
  // The agent's text as it is written (app-server): to the apps, like Claude Code's text pieces. The message itself
  // comes with its item.completed below.
  if (e.type === 'agent_message.delta') {
    if (!live) return;
    live.streamed.events++;
    live.streamed.pieces++;
    live.streamed.chars += e.delta.length;
    broadcast({ type: 'delta', taskId, text: e.delta });
    return;
  }
  if (e.type === 'reasoning.delta') {
    if (live) showThought(live, e.item_id, toolEvents);
    return;
  }
  if (e.type === 'turn.completed') outcome.error = outcome.limit = null;
  if (e.type !== 'item.started' && e.type !== 'item.updated' && e.type !== 'item.completed') return;
  const item = e.item;
  const done = e.type === 'item.completed';
  const known = toolEvents.get(item.id);
  const upsert = (ev: Parameters<typeof addEvent>[1] & { kind: 'tool' }) => {
    if (known) patchEvent(taskId, known, ev);
    else toolEvents.set(item.id, addEvent(taskId, ev).id);
  };
  switch (item.type) {
    case 'agent_message':
      // The streamed pieces of this message give way to the message itself (or to nothing, when it is left out below).
      if (done && live) broadcast({ type: 'delta-clear', taskId });
      // Codex sometimes sends the same message twice in one turn (two items, same text): show it once. After ask_user
      // or report_done it often says the card again (its question, the done summary in other words): the card shows
      // that already (cardecho.ts). A message with new content after a card still shows.
      if (done && item.text.trim() && item.text.trim() !== outcome.lastText.trim() && !repeatsAfterCard(item.text, { ...outcome, earlier: outcome.texts })) {
        addEvent(taskId, { kind: 'assistant', text: item.text });
        outcome.lastText = item.text;
        outcome.texts = [...(outcome.texts ?? []), item.text];
      }
      return;
    case 'command_execution':
      if (!done && known) return;
      upsert({
        kind: 'tool',
        name: 'Bash',
        summary: item.command.split('\n')[0].slice(0, 160),
        input: JSON.stringify({ command: item.command }, null, 2).slice(0, 4000),
        ...(done ? { result: item.aggregated_output.slice(-4000), isError: item.status === 'failed' || (item.exit_code ?? 0) !== 0 } : {}),
        // The item's status and exit code as Codex says them (shared/items/chatitem.ts).
        ...codexStatus(item.status, done, item.exit_code),
      });
      return;
    case 'file_change': {
      const failed = done && item.status === 'failed';
      upsert({
        kind: 'tool',
        name: 'Edit',
        summary: item.changes.map((c) => `${c.kind} ${c.path}`).join(', ').slice(0, 160),
        input: JSON.stringify(item.changes, null, 2).slice(0, 4000),
        file: item.changes[0]?.path,
        isError: failed,
        // The SDK's file_change status has no "running": the event stage says whether the patch is still applying.
        status: !done ? 'running' : failed ? 'failed' : 'completed',
      });
      // A change that went in: its lines added and removed, counted by git once the files are written.
      if (done && item.status !== 'failed' && counts) {
        const evId = toolEvents.get(item.id);
        if (evId) counts(evId, item.changes.map((c) => c.path));
      }
      return;
    }
    case 'mcp_tool_call': {
      if (item.server === 'taskdesk') return;
      const input = (item.arguments && typeof item.arguments === 'object' ? item.arguments : {}) as Record<string, unknown>;
      if (!done && known) return;
      upsert({
        kind: 'tool',
        name: `mcp__${item.server}__${item.tool}`,
        summary: summarizeInput(item.tool, input),
        input: JSON.stringify(input, null, 2).slice(0, 4000),
        ...(done ? { result: item.error?.message ?? toolResultText(item.result?.content).slice(0, 4000), isError: item.status === 'failed' } : {}),
        ...codexStatus(item.status, done),
      });
      return;
    }
    case 'web_search':
      // Codex says nothing of a search's result: done when it is (else it would read as running).
      if (!known) upsert({ kind: 'tool', name: 'WebSearch', summary: item.query.slice(0, 160), input: JSON.stringify({ query: item.query }), status: done ? 'completed' : 'running' });
      else if (done) patchEvent(taskId, known, { status: 'completed' });
      return;
    case 'reasoning': {
      // Codex's reasoning summary as a thinking step (thinking.ts), timed from its start when that came first. Over the
      // app-server (live) the step shows while the thought runs (no result yet: running), once it ran THOUGHT_SHOW_MS
      // or its first summary piece came; it gets its text and time when the item completes. A short thought without a
      // summary shows nothing, as before.
      if (!done) {
        if (codexThoughtFrom.size > 200) codexThoughtFrom.clear(); // items that never completed (a stopped turn)
        if (!codexThoughtFrom.has(item.id)) codexThoughtFrom.set(item.id, Date.now());
        if (live && !live.thoughts.has(item.id) && !known) live.thoughts.set(item.id, { timer: setTimeout(() => showThought(live, item.id, toolEvents), THOUGHT_SHOW_MS) });
        return;
      }
      const from = codexThoughtFrom.get(item.id);
      codexThoughtFrom.delete(item.id);
      const t = live?.thoughts.get(item.id);
      if (t) {
        clearTimeout(t.timer);
        live!.thoughts.delete(item.id);
      }
      const ms = from ? Date.now() - from : undefined;
      const step = thinkingEvent(item.text, ms);
      if (t?.ev) {
        // A thought that showed while it ran stays, as "Thought for 3 s", also without a summary (no row that vanishes).
        patchEvent(taskId, t.ev, step ? { input: step.input, result: step.result, status: 'completed' } : { input: JSON.stringify(ms ? { ms: Math.round(ms) } : {}), result: '', status: 'completed' });
        return;
      }
      if (known) return;
      if (step) toolEvents.set(item.id, addEvent(taskId, step).id);
      return;
    }
    case 'todo_list':
      upsert({
        kind: 'tool',
        name: 'TodoWrite',
        summary: `${item.items.filter((t) => t.completed).length}/${item.items.length} done`,
        input: JSON.stringify({ todos: item.items.map((t) => ({ content: t.text, status: t.completed ? 'completed' : 'pending' })) }, null, 2).slice(0, 20000),
      });
      return;
    case 'error':
      if (CODEX_SIGNED_OUT.test(item.message)) outcome.codexSignedOut = true;
      // Codex's error item: an error row, never a quiet status line that folds away. Its warning about the hook-trust
      // flag Taskdesk itself sets (codexhooks.ts) says nothing to the person: no row (shared/items/hiddenrows.ts).
      if (done && !isOwnFlagNotice(item.message)) addEvent(taskId, { kind: 'error', text: item.message.slice(0, 500) });
      return;
    default:
      return;
  }
}

/** A running thought's step (no text yet), once per reasoning item. */
function showThought(live: CodexLive, itemId: string, toolEvents: Map<string, string>) {
  const t = live.thoughts.get(itemId) ?? {};
  clearTimeout(t.timer);
  t.timer = undefined;
  if (!t.ev && !toolEvents.has(itemId)) {
    t.ev = addEvent(live.taskId, runningThought()).id;
    toolEvents.set(itemId, t.ev);
  }
  live.thoughts.set(itemId, t);
}

/** systemd-run's refusal when a unit of that name still exists. */
export const UNIT_BUSY = /already loaded or has a fragment file/i;

const AGY_NOTE = otherEngineNote('Google Antigravity');

type AcpProc = AcpChild & { exitCode: number | null; signalCode: NodeJS.Signals | null; kill: (s?: NodeJS.Signals) => boolean };

/**
 * One ACP agent as a turn runs it: Google Antigravity (agy, its own provider kind: the system prompt through `_meta`,
 * `/compact`, the relay across a restart) or an agent of the `acp` kind (acpagents.ts: the instructions in the first
 * message, full access set per session, the options it reports learned for the picker). Both share acpTurn.
 */
type AcpFlavor = {
  /** The agent's name in messages ("Antigravity", "Kiro"). */
  name: string;
  /** Null: agy. */
  spec: AcpAgentSpec | null;
  /** Its process for a task (`run`: a turn; null: a one-shot question), in `unit` on a shared server. */
  process: (task: Task, run: Run | null, unit?: string) => AcpProc;
  note: string;
  /** The engine's own words in the agent prompt (agentAppend). */
  words: EngineWords;
};

/** agy acp for this task: as the owner through the run-as wrapper (their own Google sign-in), else as this user. A
 *  turn's agy (`run`) runs under the relay where the server has it: the turn outlives a restart of the service. */
function agyProcess(task: Task, run: Run | null, unit = unitForTask(task.id)): AcpProc {
  // No --dangerously-skip-permissions: agy then asks before each shell command and file edit (session/request_permission),
  // and the turn answers through guardedPermission, so the Bot level and the PreToolUse hooks hold for agy too.
  const args = ['acp'];
  if (task.incognito) return incognitoAgent(task, run, unit, 'agy', args);
  if (isMultiplayer()) {
    const owner = taskOwner(task);
    if (run) run.unit = unit;
    const provider = getProvider(task.provider);
    // The owner's own Gemini API key, when the provider keeps one: a secret on stdin, never argv (agentKeyEnv).
    const secrets = agentKeyEnv(provider, task.owner ?? null);
    // Another Antigravity account (accountOf): the wrapper runs agy with the account's own HOME.
    const account = accountOf(provider);
    // Shared Antigravity sign-in from another member: the wrapper copies only the OAuth token into the owner's unit.
    const sharedFrom = !secrets ? sharedLinux(provider, owner.id) : undefined;
    // The person's zone as TZ (#2864); runas.ts drops it for an older wrapper.
    // A turn's shell takes heavy-job slots through BASH_ENV (heavyEngineEnv; runas.ts drops it for an older wrapper).
    const extra = { env: { ...sessionZoneEnv(task), ...(run ? heavyEngineEnv(task.id) : {}) }, ...(secrets ? { secrets } : {}), ...(account ? { account } : {}), ...(sharedFrom ? { sharedFrom } : {}) };
    if (run && engineRelayOn()) {
      const rc = engineRelay(owner, 'agy', args, { cwd: task.cwd, unit, ...extra });
      run.relay = rc;
      return rc;
    }
    return runAs(owner, 'agy', args, { cwd: task.cwd, unit, ...extra });
  }
  if (accountOf(getProvider(task.provider))) throw new Error('Another Antigravity account works on a shared Taskdesk server only: Antigravity keeps its sign-in in ~/.gemini alone.');
  const bin = agyBin();
  if (!bin) throw new Error('Google Antigravity is not installed on this machine (scripts/install-agy.sh, or Antigravity\'s own install).');
  // The provider's own Gemini API key, when it keeps one (agentKeyEnv).
  const env = { ...Object.fromEntries(Object.entries(cleanEnv(sessionZoneEnv(task))).filter(([k]) => !/^ANTHROPIC_|^OPENROUTER_|^CLAUDE_CODE_OAUTH/.test(k))), ...(run ? heavyEngineEnv(task.id) : {}), ...(agentKeyEnv(getProvider(task.provider), task.owner ?? null) ?? {}) } as NodeJS.ProcessEnv;
  return spawn(bin, args, { cwd: task.cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
}

/**
 * An ACP agent of an incognito task (incognito.ts): in the task's box through the wrapper's `--engine`, as the box's
 * user, with only the provider's own key (and, for Antigravity, the copy of the person's Google sign-in the wrapper
 * puts in the box). Never under the relay: an incognito turn keeps the old drain.
 */
function incognitoAgent(task: Task, run: Run | null, unit: string, engine: 'agy' | `acp-${string}`, args: string[]): AcpProc {
  const owner = taskOwner(task);
  if (run) run.unit = unit;
  const provider = getProvider(task.provider);
  const secrets = agentKeyEnv(provider, task.owner ?? null);
  const account = engine === 'agy' ? accountOf(provider) : undefined;
  return runAs(owner, 'incognito', args, { cwd: INCOGNITO_HOME, unit, box: boxFor(task.id), engine, ...(secrets ? { secrets } : {}), ...(account ? { account } : {}) });
}

const AGY: AcpFlavor = { name: 'Antigravity', spec: null, process: agyProcess, note: AGY_NOTE, words: engineWords('Google Antigravity', 'update_steps') };

/** An agent of the acp kind: as the owner through the wrapper's mode acp-<id> (their own sign-in), else as this user.
 *  A turn's agent (`run`) runs under the relay where the server's wrapper has it for acp-* (`wrapperHasAcpRelay`): the
 *  turn outlives a restart of the service, like agy's (`acpReattach`). */
function acpFlavor(spec: AcpAgentSpec): AcpFlavor {
  return {
    name: spec.label,
    spec,
    process: (task, run, unit = unitForTask(task.id)) => {
      if (task.incognito) return incognitoAgent(task, run, unit, wrapperMode(spec.id) as `acp-${string}`, spec.args);
      if (isMultiplayer() && run) run.unit = unit;
      const provider = getProvider(task.provider);
      const env = agentKeyEnv(provider, task.owner ?? null);
      const sharedFrom = !env && task.owner && isMultiplayer() ? sharedLinux(provider, task.owner) : undefined;
      const relay = !!run && engineRelayOn() && wrapperHasAcpRelay();
      const child = acpSpawn(spec, task.owner ?? null, { cwd: task.cwd, zone: { ...sessionZoneEnv(task), ...(run ? heavyEngineEnv(task.id) : {}) }, ...(isMultiplayer() ? { unit } : {}), ...(env ? { env } : {}), ...(sharedFrom ? { sharedFrom } : {}), ...(relay ? { relay } : {}) });
      if (relay && run) run.relay = child as unknown as RelayChild;
      return child;
    },
    note: otherEngineNote(spec.label),
    words: engineWords(spec.label, 'its plan tool'),
  };
}

/**
 * An ACP turn on an SSH place: the task's folder there (cloned when missing, prepareFolder), the forward's socket, and
 * how to start the agent there: agy, or the agent's own command (its `bin`, as on a computer), with the provider's key.
 * Never under the relay (the turn ends with the service, and the next one resumes the agent's session there).
 */
async function remoteAcp(task: Task, place: Place, flavor: AcpFlavor, provider: Provider) {
  const log = (text: string) => addEvent(task.id, { kind: 'status', text });
  const [cwd, sock] = await Promise.all([prepareFolder(place, task.cwd, log), agentSocket(place, task.id)]);
  const cmd = agentCommand(task, flavor, provider);
  const fwd = await openMcpForward(task.id);
  return { cwd, sock, node: 'node', token: fwd.token, url: undefined as ((n?: string) => string) | undefined, close: fwd.close, spawn: () => remoteAgent(place, { cwd, sock, local: fwd.path, ...cmd }) as unknown as AcpProc };
}

/** How an ACP agent starts on another machine: agy, or the agent's own command (its `bin`), with the provider's key. */
function agentCommand(task: Task, flavor: AcpFlavor, provider: Provider) {
  const key = { ...sessionZoneEnv(task), ...(agentKeyEnv(provider, task.owner ?? null) ?? {}) };
  const spec = flavor.spec;
  return spec ? { bin: spec.bin, args: spec.args, env: { ...(spec.env ?? {}), ...key } } : { bin: 'agy', args: ['acp'], env: key };
}

/**
 * An ACP turn on the person's own computer (the "my computer" place, macplace.ts): its folder there (prepareMacFolder),
 * the agent started through the channel in the person's login shell (its own install and sign-in there), and its
 * Taskdesk tools through that computer's service, which passes them over the channel (/servermcp/, cap `mcp-relay`).
 */
async function computerAcp(task: Task, place: Place, flavor: AcpFlavor, provider: Provider) {
  const person = task.owner ?? null;
  const info = macStatus(person).info;
  if (!info) throw new Error(`${place.name} is not connected.`);
  if (!info.caps.includes('mcp-relay') || !info.port) throw new Error(`Update Taskdesk on ${place.name}: its version cannot pass ${flavor.name}'s Taskdesk tools to the server yet.`);
  const log = (text: string) => addEvent(task.id, { kind: 'status', text });
  const cwd = await prepareMacFolder(person, task.id, task.cwd, log);
  const cmd = agentCommand(task, flavor, provider);
  const base = `http://127.0.0.1:${info.port}/servermcp/${task.id}`;
  const turn = openTurnMcpToken(task.id);
  return {
    cwd,
    sock: undefined as string | undefined,
    token: turn.token,
    close: turn.close,
    node: info.node ?? 'node',
    url: (n?: string) => (n ? `${base}/${encodeURIComponent(n)}` : base),
    spawn: () => spawnOnMac(person, { argv: [cmd.bin, ...cmd.args], cwd, env: cmd.env, taskId: task.id, label: `${flavor.name} session`, kind: 'agent' }) as unknown as AcpProc,
  };
}

/** The chat side of an ACP turn: text between steps becomes messages, tool calls rows (kept in `toolEvents`). */
function acpUpdates(task: Task, names: string[], toolEvents: Map<string, string>, outcome?: TurnOutcome) {
  return new Updates({
    text: (text) => {
      if (outcome) outcome.read = true;
      if (outcome && repeatsAfterCard(text, { ...outcome, earlier: outcome.texts })) return;
      addEvent(task.id, { kind: 'assistant', text });
      if (outcome) outcome.texts = [...(outcome.texts ?? []), text];
    },
    tool: (id, ev) => {
      if (outcome) outcome.read = true;
      const known = toolEvents.get(id);
      // An update that names nothing (after a restart only the result comes, without the tool) adds its result only.
      if (known) patchEvent(task.id, known, ev.name === 'tool' && !ev.summary ? { ...(ev.result !== undefined ? { result: ev.result } : {}), ...(ev.isError !== undefined ? { isError: ev.isError } : {}), ...(ev.status ? { status: ev.status } : {}), ...(ev.exitCode !== undefined ? { exitCode: ev.exitCode } : {}) } : ev);
      else toolEvents.set(id, addEvent(task.id, ev).id);
    },
    context: (used, capacity) => updateTask(task.id, { reportedContext: { provider: task.provider ?? 'antigravity', used, capacity } }),
    commands: (cmds) => updateTask(task.id, { commands: cmds }),
    thoughtStart: () => {
      if (!toolEvents.has('__acp_thought__')) toolEvents.set('__acp_thought__', addEvent(task.id, runningThought()).id);
    },
    thought: (text, ms) => {
      const step = thinkingEvent(text, ms);
      const id = toolEvents.get('__acp_thought__');
      toolEvents.delete('__acp_thought__');
      if (id) {
        if (step) patchEvent(task.id, id, { input: step.input, result: step.result, status: 'completed' });
        else patchEvent(task.id, id, { status: 'completed', result: '', hidden: 'cancelled' });
      } else if (step) addEvent(task.id, step);
    },
    subagent: (id, info) => {
      const list = [...(getTask(task.id)?.subagents ?? [])];
      const idx = list.findIndex((a) => a.id === id);
      const now = Date.now();
      const was = idx >= 0 ? list[idx] : undefined;
      if (was) {
        list[idx] = { ...was, description: info.description || was.description, ...(info.type ? { type: info.type } : {}), status: info.status, ...(info.status !== 'running' && !was.endedAt ? { endedAt: now } : {}) };
      } else {
        list.push({ id, toolUseId: id, description: info.description, ...(info.type ? { type: info.type } : {}), status: info.status, startedAt: now, ...(info.status !== 'running' ? { endedAt: now } : {}) });
      }
      updateTask(task.id, { subagents: list.slice(-40) });
      // ACP names the subagent by its call: that call's step shows its state (once it changes, not at every update).
      const a = list[idx >= 0 ? idx : list.length - 1];
      if (!was || was.status !== a.status) syncSubStep(task.id, { ...a, toolUseId: id }, toolEvents);
    },
  }, ['taskdesk', ...names]);
}

/** The client of a turn; `muted` drops the history an agent replays while it loads an earlier session. */
const acpClient = (child: AcpProc, updates: Updates, name: string, muted: () => boolean = () => false, guard?: AcpGuard) =>
  new Acp(child, (u) => !muted() && updates.on(u), (method, params) => (method === 'session/request_permission' ? (guard ? guardedPermission(params, guard.check, updates.servers, guard.onBlock) : allowPermission(params)) : null), name);

type AcpGuard = { check: (tool: string, input: Record<string, unknown>) => Promise<{ block?: string } | null>; onBlock: (tool: string, why: string) => void };

/**
 * The checks Claude Code runs before a tool call, for an ACP turn's permission requests (Antigravity and the other ACP
 * agents): the Bot's level always; the person's and the project's PreToolUse hooks only where they run as the person,
 * this computer's own service with the folder here (on a shared server the service is not the person, and on another
 * place the folder is not here). An agent in a full-access mode asks for nothing, so nothing is checked there.
 */
function acpGuard(task: Task, away: boolean): AcpGuard {
  const level = botLevelEnv(task).TASKDESK_BOT_LEVEL;
  const own = !isMultiplayer() && !away && !task.incognito;
  const check = loopGuard({ cwd: task.cwd, env: { ...cleanEnv(), ...botLevelEnv(task) }, sessionId: task.sessionId ?? task.id, botLevel: level, ...(own ? {} : { hooks: [] }) });
  return { check, onBlock: (tool, why) => void addEvent(task.id, { kind: 'status', text: `Refused ${tool}: ${why.slice(0, 600)}` }) };
}

/** An agent's answer that it has no sign-in for the task's owner. */
const ACP_TURN_SIGNED_OUT = /authentication required|sign in|not signed in|log in|unauthori[sz]ed/i;

/**
 * The part of an ACP turn from its prompt on, also for a reattach: waits for the prompt's answer, maps errors, and
 * ends the process and its unit. A detach (the service stops) leaves the prompt open: this never returns then.
 */
async function acpTurnEnd(task: Task, run: Run, provider: Provider, flavor: AcpFlavor, t: { child: () => AcpProc; acp: () => Acp; updates: Updates; sessionId: () => string | null; compactBefore?: number }, body: () => Promise<AcpPromptResult>) {
  const stop = () => {
    const sessionId = t.sessionId();
    if (sessionId) t.acp().notify('session/cancel', { sessionId });
    // A turn that does not end on cancel quickly: the process goes (the session is saved as it goes).
    // Send now uses a tighter grace so the replacement turn feels instant.
    setTimeout(() => {
      const child = t.child();
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    }, run.sendNow ? 1200 : 5000).unref();
  };
  run.abort.signal.addEventListener('abort', stop, { once: true });
  try {
    const r = await body();
    if (flavor === AGY && !run.parked) observeAntigravityTurn(task.owner, r?.usage?.totalTokens, task.id);
    t.updates.flush();
    run.outcome.lastText = t.updates.last;
    if (r.stopReason === 'cancelled' || run.abort.signal.aborted) run.outcome.aborted = !run.sendNow;
    else if (r.stopReason === 'refusal') run.outcome.error = `${flavor.name} refused to go on with this request.`;
    else if (t.compactBefore !== undefined && r.stopReason === 'end_turn') {
      // ACP reports the tokens used to generate the summary. The next normal turn reports the compacted context.
      const row = addEvent(task.id, { kind: 'compact', before: t.compactBefore, trigger: 'manual' });
      run.compact = { before: t.compactBefore, manual: true, row: row.id };
      updateTask(task.id, { reportedContext: undefined });
    }
  } catch (e) {
    if (run.relay?.gone) return;
    t.updates.flush();
    run.outcome.lastText = t.updates.last;
    if (run.abort.signal.aborted) {
      run.outcome.aborted = !run.sendNow;
      return;
    }
    const acp = t.acp();
    const text = `${(e as Error).message}${acp.stderr ? ` ${acp.stderr.slice(-300)}` : ''}`;
    const place = placeOf(task);
    const signedOut = ACP_TURN_SIGNED_OUT.test(text) || (flavor === AGY && GOOGLE_VERIFICATION.test(text));
    const missing = /\bexit 127\b|\bspawn .+ ENOENT\b/.test(text);
    if (isMacPlace(place) && (signedOut || missing)) {
      run.outcome.placeSetup = true;
      run.outcome.error = `${provider.name} is not ${signedOut ? 'signed in' : 'installed'} on ${place.name}. Install it and sign in on that computer, then press Resume, or move this chat to ${hubName()} (⌘K → Run this chat on…).`;
    } else if (signedOut) {
      run.outcome.googleVerification = flavor === AGY && GOOGLE_VERIFICATION.test(text);
      // An incognito box holds no sign-in of the person (only Antigravity's copy): an agent there needs its API key.
      const keyOnly = task.incognito && flavor.spec?.keyEnv;
      run.outcome.error = keyOnly ? `${provider.name} is not signed in for this incognito chat: its sign-in stays out of the box, so it runs there only with an API key (⇧A → ${provider.name} → API key).` : agySignedOut(provider, ownerName(task));
    }
    else if (LIMIT_TEXT.test(text) || LIMIT_ERROR.test(text) || quotaText(text) || /quota|limit (reached|exceeded)|RESOURCE_EXHAUSTED/i.test(text)) {
      const ms = resetsIn(text);
      run.outcome.limit = { text: text.slice(0, 300), resetsAt: ms ? Date.now() + ms : null };
    } else run.outcome.error = (e as Error).message;
  } finally {
    run.abort.signal.removeEventListener('abort', stop);
    const child = t.child();
    child.stdin?.end();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    // Wait until the unit is gone: the next turn of this task starts in the same unit name.
    if (isMultiplayer() && run.unit) await stopRunAs(run.unit).catch(() => {});
  }
}

/**
 * An ACP engine turn (Antigravity, and every agent of the acp kind): one agent process per turn, the session resumed
 * by id (the agent keeps it). Like Codex, messages that come while it works start the next turn. The taskdesk tools
 * come in through the stdio bridge (antigravity.ts).
 */
async function acpTurn(task: Task, run: Run, provider: Provider, message: string, flavor: AcpFlavor, evIds: string[] = []) {
  const spec = flavor.spec;
  // `/compact <instructions>` goes as typed: the ACP command takes the text after its name as its input (agy only).
  const compactReq = compactRequest(message);
  const compact = !!compactReq;
  if (spec || compact) {
    ({ message, evIds } = openingReplies(task.id, run, message, evIds));
    for (const id of evIds) patchEvent(task.id, id, { queued: false, sendingNow: false });
    run.inbox.late.unshift(...run.inbox.held.splice(0), ...run.inbox.takeUnsent());
    run.inbox.close();
    run.started = true;
    setLiveMessages(task.id, run, false);
  }
  if (compact && spec) {
    // Generic ACP agents have no standard /compact command: summarize the conversation so far into a compact
    // handover and start a fresh session on the next turn.
    const conv = conversationFor(task.id, run, HANDOVER_CHARS * 2);
    if (!conv.trim()) {
      run.outcome.error = `Send a message to ${provider.name} before compacting this conversation.`;
      return;
    }
    const before = task.reportedContext?.provider === provider.id ? task.reportedContext.used : Math.ceil(conv.length / 4);
    const focus = compactReq.instructions.trim() ? `\nFocus on: ${compactReq.instructions.trim()}` : '';
    const prompt = `Summarize this coding-agent conversation concisely so a fresh session can continue seamlessly. Keep the goal, key decisions, changed files, current state, and open items.${focus}\n\nConversation:\n${conv}`;
    const summary = (await acpOneShot(task, prompt, flavor, run.abort.signal)).trim();
    if (run.abort.signal.aborted) {
      run.outcome.aborted = !run.sendNow;
      return;
    }
    if (!summary) {
      run.outcome.error = `${provider.name} returned no summary while compacting.`;
      return;
    }
    const after = Math.ceil(summary.length / 4);
    const row = addEvent(task.id, { kind: 'compact', before, after, trigger: 'manual', summary });
    run.compact = { before, after, manual: true, summary, row: row.id };
    updateTask(task.id, { sessionId: null, lostSession: true, reportedContext: undefined, contextUsed: after, contextUsedAt: Date.now() });
    return;
  }
  if (compact && !task.sessionId) {
    run.outcome.error = 'Send a message to Antigravity before compacting this conversation.';
    return;
  }
  // On another place agy is that machine's own install: its version is not known here, so /compact goes as it is.
  if (compact && !isRemote(placeOf(task)) && !isMacPlace(placeOf(task))) {
    // Resumed ACP sessions only advertise commands after a prompt. Check the installed version before
    // sending /compact, so older versions don't process it as an ordinary model prompt.
    const version = await agyRun(['--version'], task.owner, 5000);
    const parsed = version.out.match(/^(\d+)\.(\d+)\.(\d+)\b/);
    const [major, minor, patch] = (parsed?.slice(1) ?? []).map(Number);
    if (!version.ok || !(major > 1 || (major === 1 && (minor > 5 || (minor === 5 && patch >= 21))))) {
      run.outcome.error = 'Update Antigravity to 1.5.21 or later to compact this conversation.';
      return;
    }
  }
  const compactBefore = compact
    ? task.reportedContext?.provider === provider.id ? task.reportedContext.used : 0
    : undefined;
  // Incognito (incognito.ts): no connectors, no taskdesk tools, no instructions; the box's home is the folder.
  const incog = !!task.incognito;
  // The same connectors as a Claude Code session of this task, through Taskdesk's endpoint (stdio bridges).
  const names = incog ? [] : await engineServers(task, run);
  // Another place (an SSH machine): the agent runs there in the task's folder, its tools come back through SSH.
  const place = placeOf(task);
  const away = incog ? null : isRemote(place) ? await remoteAcp(task, place, flavor, provider) : isMacPlace(place) ? await computerAcp(task, place, flavor, provider) : null;
  try {
  const cwd = incog ? INCOGNITO_HOME : (away?.cwd ?? task.cwd);
  const start = (): AcpProc => (away ? away.spawn() : flavor.process(task, run));
  let child = start();
  const toolEvents = new Map<string, string>();
  run.toolEvents = toolEvents;
  const updates = acpUpdates(task, names, toolEvents, run.outcome);
  let loading = false;
  const guard = acpGuard(task, !!away);
  let acp = acpClient(child, updates, flavor.name, () => loading, guard);
  let sessionId: string | null = null;
  // Under the relay the turn can be let go once its prompt is out (detach): what the next service needs to go on.
  let promptId: number | null = null;
  const inFlightSteered = new Set<number>();
  if (run.relay) {
    run.engine = {
      snap: () =>
        promptId === null || !sessionId
          ? null
          : {
              kind: flavor.spec ? 'acp' : 'antigravity',
              sessionId,
              promptId,
              ...(inFlightSteered.size ? { steeredPromptIds: [...inFlightSteered] } : {}),
              nextId: acp.lastId,
              text: updates.held,
              servers: names,
              compactBefore,
              ...(flavor.spec ? { agent: flavor.spec.id } : {}),
            },
    };
  }
    await acpTurnEnd(task, run, provider, flavor, { child: () => child, acp: () => acp, updates, sessionId: () => sessionId, compactBefore }, async () => {
    const init = () => acp.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
    let initRes: unknown;
    try {
      initRes = await init();
    } catch (e) {
      // The task's unit from the turn before is still stopping (a queued message starts the next turn at once):
      // stop it, wait, and start once more.
      if (!(isMultiplayer() && run.unit && UNIT_BUSY.test((e as Error).message))) throw e;
      await stopRunAs(run.unit).catch(() => {});
      child = start();
      acp = acpClient(child, updates, flavor.name, () => loading, guard);
      initRes = await init();
    }
    const token = !incog && !away && requiresMcpToken() ? mcpTokenFor(task.id) : null;
    // connectors first, then the taskdesk tools, then the task's connectors (agy shows only part of the tools, in order).
    // On another place: `node` there, and the address goes through its socket or computer service with this turn's token.
    const node = away?.node ?? process.execPath;
    const tok = away ? away.token : token;
    const url = (n?: string) => (away?.url ? away.url(n) : n ? engineUrl(task.id, n) : `http://127.0.0.1:${PORT}/mcp/${task.id}`);
    const bridge = (n: string) => bridgeServer(node, url(n), tok, n, away?.sock);
    const mcpServers = incog ? [] : [...names.filter((n) => n === CALLER).map(bridge), bridgeServer(node, url(), tok, 'taskdesk', away?.sock), ...names.filter((n) => n !== CALLER).map(bridge)];
    const append = incog ? '' : agentAppend(ownerName(task), agentDevices(task), flavor.words) + (away ? agentPlaceNote(place, task.cwd, cwd, flavor.name, ownerName(task)) : '') + (task.channel === 'whatsapp' ? whatsappNote(ownerName(task), chatNotesShown(task.owner ?? null, homeOf(task)), agentDevices(task), linkedLabels(task.owner ?? null)) : '') + (task.bot && !task.channel ? botChatNote({ id: task.id, bot: task.bot }, ownerName(task)) : !run.fresh ? nonBotScheduleNote(task, ownerName(task)) : '') + inboxAppend(task) + projectAppend(task) + (await memoryText(task, whoOf(task))) + flavor.note;
    // agy takes a system prompt through `_meta`; other agents get the instructions in the first message of a session,
    // and their own turn settings there (Grok's yoloMode: full access).
    const meta = spec ? (spec.turnMeta ? { _meta: spec.turnMeta } : {}) : incog ? {} : { _meta: { antigravity: { systemPrompt: { append } } } };
    let sess: AcpSession = {};
    let resumed = false;
    const way = spec ? resumeWay(initRes) : 'resume';
    if (task.sessionId && (task.sessionProvider ?? '') === provider.id && way) {
      try {
        loading = way === 'load';
        sess = (await acp.request<AcpSession>(`session/${way}`, { sessionId: task.sessionId, cwd, mcpServers, ...meta })) ?? {};
        sessionId = task.sessionId;
        resumed = true;
      } catch (e) {
        if (compact) throw e;
        // Gone from the agent's store (another machine, cleaned up): a new session that hears the conversation so far.
        console.error(`${spec?.id ?? 'antigravity'} resume ${task.id}: ${(e as Error).message}`);
        message = handoverFor(task.id, run, `the earlier ${flavor.name} session of this chat could not be resumed. This is a new session.`, message);
      } finally {
        loading = false;
      }
    } else if (task.sessionId && (task.sessionProvider ?? '') === provider.id && spec) {
      message = handoverFor(task.id, run, `${flavor.name} cannot go back to an earlier session, so this is a new session.`, message);
    }
    if (!resumed) {
      sess = await acp.request<AcpSession>('session/new', { cwd, mcpServers, ...meta });
      sessionId = sess.sessionId ?? null;
      if (!sessionId) throw new Error(`${flavor.name} started no session.`);
      if (run.fresh) saveSession(task.id, { sessionId, sessionProvider: provider.id });
      else updateTask(task.id, { sessionId, sessionProvider: provider.id, sessionPlace: placeOf(task).id, reportedContext: undefined });
      if (spec && !incog) message = withInstructions(append, message);
    }
    const sid = sessionId!;
    const call = async (c: AcpCall) => {
      const r = await acp.request<{ configOptions?: unknown }>(c.method, c.params);
      sess = withConfig(sess, r?.configOptions);
    };
    // Full access: Taskdesk never asks the person mid-turn (permission requests are allowed too, allowPermission).
    if (spec) for (const c of fullAccessCalls(sess, sid, spec)) await call(c).catch((e) => console.error(`${spec.id} full access ${task.id}: ${(e as Error).message}`));
    const migrated = !spec && task.model ? antigravityModel(sess, task.model) : null;
    const traits = migrated ? { thought_level: migrated.effort, ...task.traits } : task.traits;
    if (task.model) {
      let c = modelCall(sess, sid, migrated?.model ?? task.model);
      let replacement: string | undefined;
      if (c && 'error' in c) {
        const { models, current } = sessionModels(sess);
        const available = spec ? models : googleModels(models);
        replacement = available.find((m) => m.id === current)?.id ?? available[0]?.id;
        if (replacement) c = modelCall(sess, sid, replacement);
      }
      try {
        if (c && 'error' in c) throw new Error(c.error);
        if (c) await call(c);
        if (migrated && !replacement) updateTask(task.id, { model: migrated.model, traits });
        if (replacement) {
          updateTask(task.id, { model: replacement });
          addEvent(task.id, { kind: 'status', text: `${provider.name} offered no ${task.model} for this account. Using ${replacement}.` });
        }
      } catch (e) {
        throw new Error(`${provider.name} has no model "${task.model}"${spec ? '' : ' for this Google account'} (${(e as Error).message}). Pick another one: ⌘⇧M (⌘K → Model…).`);
      }
    }
    // The person's picks of the model's options (or Automatic's routed effort): only values this live session lists.
    const routedEffort = task.route?.effort ? clampEffort(taskRouteMode(task.route, getSettings(task.owner ?? undefined).routeMode), task.route.effort) : undefined;
    for (const c of traitCalls(sess, sid, traits, spec ?? undefined, routedEffort)) await call(c).catch((e) => console.error(`${spec?.id ?? 'antigravity'} option ${task.id}: ${(e as Error).message}`));
    // What this session offers for its model: the picker shows it next time (acpprobe.ts).
    // Only what this machine's install offers: another machine's sign-in may offer other models.
    if (spec && !away) remember(spec, sess, task.model ?? '', task.owner);
    if (run.abort.signal.aborted) throw new Error('stopped');
    const canSteer = flavor === AGY && !compact && agySupportsSteer(initRes);
    if (!spec && !compact) {
      ({ message, evIds } = openingReplies(task.id, run, message, evIds));
      for (const id of evIds) patchEvent(task.id, id, { queued: false, sendingNow: false });
      if (canSteer) {
        for (const p of run.inbox.held.splice(0)) run.inbox.push(p.text, p.evIds);
        run.started = true;
        setLiveMessages(task.id, run, true);
      } else {
        run.inbox.late.unshift(...run.inbox.held.splice(0), ...run.inbox.takeUnsent());
        run.inbox.close();
        run.started = true;
        setLiveMessages(task.id, run, false);
      }
    }
    let currentMessage = message;
    let steerer: ReturnType<typeof createSteerController> | null = null;
    try {
      for (;;) {
        const steered: Promise<void>[] = [];
        let steerError: unknown = null;
        if (canSteer && !run.inbox.closed) {
          steerer = createSteerController(task.id, run, {
            dispatch: async (p, uuid) => {
              const req = acp.request<AcpPromptResult>('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text: p.text }] });
              const steeredId = acp.lastId;
              inFlightSteered.add(steeredId);
              steered.push(
                req.then(
                  (sr) => {
                    inFlightSteered.delete(steeredId);
                    steerer?.ackOne(uuid);
                    if (sr?.usage?.totalTokens && !run.parked) observeAntigravityTurn(task.owner, sr.usage.totalTokens, task.id);
                  },
                  (err) => {
                    inFlightSteered.delete(steeredId);
                    if (run.abort.signal.aborted || run.parked) return;
                    if (isAcpSteerDeclined(err)) {
                      steerer?.revert(uuid);
                      for (const id of p.evIds) patchEvent(task.id, id, { queued: true, sendingNow: false });
                      run.inbox.late.push(p);
                      const more = run.inbox.takeUnsent();
                      if (more.length) run.inbox.late.push(...more);
                      run.inbox.close();
                      setLiveMessages(task.id, run, false);
                    } else {
                      steerError ??= err;
                    }
                  },
                ),
              );
              return 'ok';
            },
          });
          updates.onStepBoundary = () => steerer?.onStepBoundary();
        }
        const prompt = acp.request<AcpPromptResult>('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text: currentMessage }] });
        promptId = acp.lastId;
        steerer?.ready();
        let res: AcpPromptResult;
        try {
          res = await prompt;
          // Keep steering active while draining any in-flight steered prompts (and any further messages steered during
          // them); only pause steering once all prompts for this session have settled.
          for (;;) {
            if (steered.length) {
              steerer?.ackAll();
              const batch = steered.splice(0);
              await Promise.all(batch);
              continue;
            }
            if (steerer) await steerer.betweenTurns();
            if (!steered.length) break;
            steerer?.ready();
          }
        } finally {
          if (steerer) await steerer.betweenTurns();
        }
        if (steerError) throw steerError;
        if (res.stopReason === 'cancelled' || res.stopReason === 'refusal' || run.abort.signal.aborted) return res;
        // Reuse this live ACP process for queued next-turn messages if task settings, provider, and cards are unchanged.
        const latest = canReuseProcess(task, run, provider, compact);
        if (!latest) return res;
        if (flavor === AGY && !run.parked) observeAntigravityTurn(task.owner, res?.usage?.totalTokens, task.id);
        updates.flush();
        const next = await prepareReuseTurn(latest, run, provider);
        currentMessage = next.text;
        // Clear old steerer before looping to the next prompt on the same session.
        if (steerer) {
          await steerer.stop();
          steerer = null;
        }
      }
    } finally {
      updates.onStepBoundary = undefined;
      if (steerer) await steerer.stop();
    }
  });
  } finally {
    // The SSH place's forward lives as long as the turn (its agent is gone by now).
    away?.close();
  }
}

/** Antigravity engine: an ACP turn of agy. */
const agyTurn = (task: Task, run: Run, provider: Provider, message: string, evIds: string[]) => acpTurn(task, run, provider, message, AGY, evIds);

/** The acp engine: an ACP turn of the provider's agent. */
async function runAcp(task: Task, run: Run, provider: Provider, message: string, evIds: string[]) {
  try {
    const spec = agentSpec(provider.agent);
    if (!spec) {
      run.outcome.error = `${provider.name} names no known ACP agent.`;
      return;
    }
    await acpTurn(task, run, provider, message, acpFlavor(spec), evIds);
  } finally {
    if (!run.parked) endEngineTurn(task, run);
  }
}

/**
 * The second half of an ACP turn (agy or an agent of the acp kind) a restart interrupted: the agent went on under the
 * relay; a new client attaches from the offset, answers the agent's requests the old service had not answered, and
 * waits for the same prompt's answer.
 */
async function acpReattach(task: Task, run: Run, provider: Provider, snap: RelaySnap) {
  const eng = snap.engine as Extract<EngineSnap, { sessionId: string }>;
  const spec = eng.agent ? agentSpec(eng.agent) : undefined;
  if (eng.agent && !spec) throw new Error(`No ACP agent "${eng.agent}" any more.`);
  const flavor = spec ? acpFlavor(spec) : AGY;
  // Queued messages restored by reattach() sit in inbox.items; move them to inbox.late before closing so Send now finds them.
  run.inbox.late.unshift(...run.inbox.held.splice(0), ...run.inbox.takeUnsent());
  run.inbox.close();
  run.started = true;
  setLiveMessages(task.id, run, false);
  try {
    // The connectors at /mcp/<task>/<name> again: agy's bridges still call them.
    const names = await engineServers(task, run);
    if (run.abort.signal.aborted) throw new Error('aborted');
    const child = engineRelay(taskOwner(task), spec ? wrapperMode(spec.id) : 'agy', [], { cwd: task.cwd, unit: snap.unit, attach: { from: snap.offset, replay: snap.pending } });
    run.relay = child;
    // Only bytes that came from the live relay count (replayed snap.pending lines keep child.offset at snap.offset).
    child.stdout.on('data', () => {
      if (child.offset > snap.offset) run.lastMsgAt = Date.now();
    });
    const toolEvents = run.toolEvents ?? new Map<string, string>();
    run.toolEvents = toolEvents;
    const updates = acpUpdates(task, names.length ? names : eng.servers.filter((n) => n !== 'taskdesk'), toolEvents, run.outcome);
    updates.restore(eng.text);
    const acp = acpClient(child, updates, flavor.name, undefined, acpGuard(task, isRemote(placeOf(task)) || isMacPlace(placeOf(task))));
    const prompt = acp.adopt<AcpPromptResult>(eng.promptId, eng.nextId);
    const activeSteered = new Set<number>(eng.steeredPromptIds ?? []);
    const adoptedSteered = [...activeSteered].map((id) =>
      acp.adopt<AcpPromptResult>(id, eng.nextId).then(
        (sr) => {
          activeSteered.delete(id);
          if (flavor === AGY && sr?.usage?.totalTokens && !run.parked) observeAntigravityTurn(task.owner, sr.usage.totalTokens, task.id);
        },
        () => {
          activeSteered.delete(id);
        },
      ),
    );
    run.engine = {
      snap: () => ({
        ...eng,
        ...(activeSteered.size ? { steeredPromptIds: [...activeSteered] } : { steeredPromptIds: undefined }),
        nextId: Math.max(acp.lastId, eng.nextId),
        text: updates.held,
      }),
    };
    await acpTurnEnd(task, run, provider, flavor, { child: () => child, acp: () => acp, updates, sessionId: () => eng.sessionId, compactBefore: eng.compactBefore }, async () => {
      const res = await prompt;
      await Promise.all(adoptedSteered);
      return res;
    });
  } finally {
    if (!run.parked) endEngineTurn(task, run);
  }
}

/** One question to an ACP agent without tools or a kept session (the orchestrator, summaries): a session of its own. */
async function acpOneShot(task: Task, prompt: string, flavor: AcpFlavor, signal?: AbortSignal, opts: { model?: string; small?: boolean; readFiles?: boolean } = {}): Promise<string> {
  const child = flavor.process(task, null, `td-judge-${randomUUID().replace(/-/g, '').slice(0, 16)}`);
  let text = '';
  let rejected = false;
  const acp = new Acp(child, (u) => {
    const c = u.sessionUpdate === 'agent_message_chunk' ? (u.content as { type?: string; text?: string } | undefined) : undefined;
    if (c?.type === 'text' && c.text) text += c.text;
  }, (method, params) => {
    if (method !== 'session/request_permission') return null;
    const { allowed, response } = readOnlyPermission(params, !!opts.readFiles);
    if (!allowed) rejected = true;
    return response;
  }, flavor.name);
  const kill = () => child.exitCode === null && child.signalCode === null && child.kill('SIGTERM');
  signal?.addEventListener('abort', kill, { once: true });
  try {
    await acp.request('initialize', { protocolVersion: 1, clientCapabilities: {} });
    const s = await acp.request<AcpSession & { sessionId: string }>('session/new', { cwd: task.incognito ? INCOGNITO_HOME : task.cwd, mcpServers: [] });
    // Read only: a read-only mode when the session has one, and non-read permission requests are rejected (above).
    if (flavor !== AGY) for (const c of readOnlyCalls(s, s.sessionId)) await acp.request(c.method, c.params).catch(() => null);
    const want = opts.model ?? task.model;
    if (want) {
      const migrated = flavor === AGY ? antigravityModel(s, want) : null;
      const c = modelCall(s, s.sessionId, migrated?.model ?? want);
      if (c && !('error' in c)) await acp.request(c.method, c.params).catch(() => null);
    }
    if (opts.small) for (const c of lowReasoningCalls(s, s.sessionId, flavor.spec ?? undefined)) await acp.request(c.method, c.params).catch(() => null);
    const r = await acp.request<AcpPromptResult>('session/prompt', { sessionId: s.sessionId, prompt: [{ type: 'text', text: prompt }] });
    if (flavor === AGY) observeAntigravityTurn(task.owner, r?.usage?.totalTokens, task.id);
    // Some ACP agents (including agy) cancel the whole turn with empty text when a permission request is rejected.
    // Give the session one chance to answer directly without calling any more tools.
    if (!text.trim() && rejected && !signal?.aborted) {
      rejected = false;
      const retry = await acp.request<AcpPromptResult>('session/prompt', {
        sessionId: s.sessionId,
        prompt: [{ type: 'text', text: 'That tool call is not permitted in this read-only check. Do not call any tools; answer directly with the requested response.' }],
      });
      if (flavor === AGY) observeAntigravityTurn(task.owner, retry?.usage?.totalTokens, task.id);
    }
    await acp.request('session/close', { sessionId: s.sessionId }).catch(() => null);
    return text.trim();
  } finally {
    signal?.removeEventListener('abort', kill);
    child.stdin?.end();
    kill();
  }
}

/** The taskdesk tools over MCP (streamable HTTP, JSON responses) for engines that are not the Claude Agent SDK. */
setTaskdeskHandler((taskId, msg) => handleMcp(taskId, msg));
export async function handleMcp(taskId: string, msg: { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }): Promise<unknown | null> {
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id ?? null, result });
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });
  if (msg.id === undefined || msg.id === null) return null; // a notification
  if (!getTask(taskId)) return fail(-32602, 'Unknown chat');
  const tools = taskdeskTools(taskId, () => running.get(taskId)?.outcome ?? { ask: null, done: null, lastText: '', error: null, aborted: false, limit: null });
  switch (msg.method) {
    case 'initialize':
      return reply({ protocolVersion: (msg.params?.protocolVersion as string) ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'taskdesk', version: '1.0.0' } });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({
        tools: tools.map((t) => {
          const { $schema: _, ...schema } = z.toJSONSchema(z.object(t.shape)) as Record<string, unknown>;
          return { name: t.name, description: t.description, inputSchema: schema };
        }),
      });
    case 'tools/call': {
      const t = tools.find((x) => x.name === msg.params?.name);
      if (!t) return fail(-32602, `Unknown tool ${String(msg.params?.name)}`);
      const parsed = z.object(t.shape).safeParse(msg.params?.arguments ?? {});
      if (!parsed.success) return reply({ content: [{ type: 'text', text: `Invalid arguments: ${parsed.error.message}` }], isError: true });
      try {
        const result = await t.handler(parsed.data);
        // Engines using HTTP MCP can coordinate during a turn as well. Keep structured results intact.
        const note = takePending(taskId);
        return reply(note ? { ...result, content: [...result.content, { type: 'text', text: note }] } : result);
      } catch (e) {
        return reply({ content: [{ type: 'text', text: (e as Error).message }], isError: true });
      }
    }
    default:
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}

/** Why Claude Code did not take a message: `kept` false means it dropped it; `noVerdict` means the hook never answered
 *  (it timed out or failed), as opposed to a hook that blocked the message on purpose. */
export type PromptBlock = { kept: boolean; noVerdict: boolean; reason: string };

const HOST_RECONNECTED = /SDK host reconnected before its prompt hook answered/i;

export function promptBlock(m: unknown): PromptBlock | null {
  const s = m as { type?: string; subtype?: string; content?: unknown; prompt_submit_outcome?: { kind?: string; prompt_kept?: boolean } };
  if (s?.type !== 'system' || s.subtype !== 'informational' || !s.prompt_submit_outcome) return null;
  const o = s.prompt_submit_outcome;
  const reason = typeof s.content === 'string' ? s.content : '';
  // A reconnect of the SDK host (a service restart) is answered by Claude Code itself as a block; no hook refused it.
  return { kept: o.prompt_kept !== false, noVerdict: o.kind === 'no_verdict' || HOST_RECONNECTED.test(reason), reason };
}

/** The uuid of a message Claude Code is done with (`command_lifecycle` completed or cancelled), or null. */
export function commandEnded(m: unknown): string | null {
  const c = m as { type?: string; command_uuid?: string; state?: string };
  if (c?.type !== 'command_lifecycle' || !c.command_uuid) return null;
  return c.state === 'completed' || c.state === 'cancelled' ? c.command_uuid : null;
}

/** The note a Send now puts in front of the first message that goes now (sendNowNote). */
const SEND_NOW_NOTE = /^\[Taskdesk: [^\]]* stopped your current step to send this now\.[^\]]*\]\n\n/;

/**
 * Claude Code finished a message without reading it (no replay came for it): it dropped it. Before, it stayed unread for
 * good, so the session never closed and the task showed Working with nothing running. A message whose hook did not
 * answer (Taskdesk's own, during a restart) goes in once more; one a hook blocked, or a second drop, is left out with a
 * note in the chat. Returns true when the inbox changed.
 */
export function promptDropped(taskId: string, run: Pick<Run, 'inbox' | 'promptBlocked' | 'resent' | 'cancelling' | 'sendNow'>, uuid: string): boolean {
  const block = run.promptBlocked;
  // A message the CLI read is acknowledged before it ends; only one it dropped is still unread here.
  if (!run.inbox.unread.has(uuid)) return false;
  // Taskdesk took it back itself (Send now, Delete): the CLI ends it as cancelled, often before the cancel's answer
  // comes. That is no drop; the caller of the cancel decides what happens to it.
  if (run.cancelling?.has(uuid)) return false;
  run.promptBlocked = null;
  const p = run.inbox.dropped(uuid);
  if (!p) return false;
  // A Send now stops the step: its interrupt cancels what Claude Code had not started on yet, often the turn's own
  // first message (Send now on a second message while the session was still starting). No hook refused it: it was
  // sent before the messages that go now, so it goes first in the next turn, without a note.
  if (run.sendNow && !block) {
    for (const id of p.evIds) patchEvent(taskId, id, { queued: true, sendingNow: true });
    const late = run.inbox.late;
    const head = late[0] ? SEND_NOW_NOTE.exec(late[0].text) : null;
    if (head) late[0] = { ...late[0], text: late[0].text.slice(head[0].length) };
    late.unshift(head ? { ...p, text: head[0] + p.text } : p);
    return true;
  }
  run.resent ??= new Set();
  const again = !!block?.noVerdict && !p.evIds.some((id) => run.resent!.has(id));
  if (again) {
    for (const id of p.evIds) run.resent.add(id);
    console.error(`[${taskId}] Claude Code dropped a message (${block?.reason.replace(/\s+/g, ' ').trim() || 'no reason'}): sending it again`);
    run.inbox.push(p.text, p.evIds, false);
    return true;
  }
  for (const id of p.evIds) patchEvent(taskId, id, { queued: false, sendingNow: false });
  const why = block?.reason
    .replace(/^UserPromptSubmit operation blocked by hook:\s*/i, '')
    .replace(/\s*Send it again\.?\s*$/i, '')
    .trim();
  addEvent(taskId, { kind: 'status', text: `The agent did not get your last message${why ? ` (${why})` : ''}. Send it again.`, action: { key: 'retry', arg: p.text } });
  return true;
}

function closeWhenSettled(run: Run) {
  if (run.idle && run.inbox.unread.size === 0 && run.live.size === 0) run.inbox.close();
}

/** How long an idle session may keep a message from before a restart unacknowledged before it counts as lost. Claude
 *  Code takes a message it has right after its turn ends (in milliseconds), so this is long enough. */
const RESTORED_GRACE = 30_000;

/**
 * Messages an earlier service counted as given to Claude Code (a reattach restored them as unread) that Claude Code
 * never acknowledged, while the session is idle: Claude Code never got them (a restart lost them, e.g. while the SDK
 * held them before #3594). Left unread they kept the session open for ever, the task in Working, and a usage limit hit
 * by a later message was never handled (a chat "stuck" for 79 minutes). They no longer count as unread: with no
 * background work the session ends and they start the next turn (a usage limit is handled first); else they go into
 * the open session now. Returns how many.
 */
export function lostRestored(run: Pick<Run, 'inbox' | 'idle' | 'live'>): number {
  if (!run.idle || !run.inbox.hasRestored()) return 0;
  const lost = run.inbox.takeRestored();
  if (run.live.size === 0) run.inbox.close();
  for (const p of lost) run.inbox.push(p.text, p.evIds);
  return lost.length;
}

/** The session went idle (a result, or a reattach of an idle session): checks for lost restored messages after the grace. */
function checkRestored(taskId: string, run: Run) {
  clearTimeout(run.lostTimer);
  if (!run.idle || !run.inbox.hasRestored()) return;
  run.lostTimer = setTimeout(() => {
    if (running.get(taskId) !== run || run.detaching || run.parked) return;
    // Something came meanwhile (a new step, an acknowledgement): look again later.
    if (Date.now() - (run.lastMsgAt ?? 0) < RESTORED_GRACE) return checkRestored(taskId, run);
    const n = lostRestored(run);
    if (n) console.warn(`[${taskId}] ${n} message(s) from before a restart never reached Claude Code: sent again`);
  }, RESTORED_GRACE);
  run.lostTimer.unref?.();
}

const AGENT_TASKS = new Set(['local_agent', 'local_workflow']);

function patchSubagent(taskId: string, id: string, patch: Partial<Subagent>, steps?: Map<string, string>, progress = false) {
  const list = getTask(taskId)?.subagents ?? [];
  const i = list.findIndex((a) => a.id === id);
  if (i < 0) return;
  const next = [...list];
  next[i] = { ...next[i], ...patch };
  updateTask(taskId, { subagents: next });
  if (steps) syncSubStep(taskId, next[i], steps, progress);
}

/** When each subagent's step last got a progress patch: progress comes often, the chat needs it every few seconds. */
const subStepAt = new Map<string, number>();
const SUB_STEP_EVERY = 3000;

/** A subagent's state onto the step that started it (`sub`, web/stepsub.ts), so every app shows its progress there, also
 *  in the history (task.subagents keeps only the newest 40). `steps`: the run's call id → event id. A progress patch
 *  waits SUB_STEP_EVERY after the last one; a start or an end always goes through. */
export function syncSubStep(taskId: string, a: Subagent, steps: Map<string, string>, progress = false) {
  const evId = a.toolUseId ? steps.get(a.toolUseId) : undefined;
  if (!evId) return;
  const key = `${taskId}:${a.id}`;
  const now = Date.now();
  if (progress && now - (subStepAt.get(key) ?? 0) < SUB_STEP_EVERY) return;
  if (a.status === 'running') subStepAt.set(key, now);
  else subStepAt.delete(key);
  patchEvent(taskId, evId, { sub: stepSubOf(a) });
}

/** Subagents the session starts: shown live in the details panel. Background tasks (also shells) keep the session open. */
function trackSubagents(taskId: string, m: SDKMessage, run: Run) {
  if (m.type !== 'system') return;
  if (m.subtype === 'task_started') {
    if (!m.task_type || !AGENT_TASKS.has(m.task_type) || m.ambient) return;
    const list = (getTask(taskId)?.subagents ?? []).filter((a) => a.id !== m.task_id);
    const added: Subagent = {
      id: m.task_id,
      description: m.description || m.workflow_name || 'Subagent',
      type: m.task_type === 'local_workflow' ? 'workflow' : m.subagent_type,
      status: 'running',
      background: m.is_backgrounded,
      startedAt: Date.now(),
      ...(m.tool_use_id ? { toolUseId: m.tool_use_id } : {}),
    };
    list.push(added);
    // Keep at most 40 rows; drop the oldest finished ones first, never a running one.
    while (list.length > 40) {
      const i = list.findIndex((a) => a.status !== 'running');
      list.splice(i < 0 ? 0 : i, 1);
    }
    updateTask(taskId, { subagents: list });
    if (run.toolEvents) syncSubStep(taskId, added, run.toolEvents);
    return;
  }
  if (m.subtype === 'task_progress') {
    patchSubagent(taskId, m.task_id, {
      toolUses: m.usage.tool_uses,
      tokens: m.usage.total_tokens,
      lastTool: m.last_tool_name,
      ...(m.summary ? { summary: m.summary } : {}),
    }, run.toolEvents, true);
    return;
  }
  if (m.subtype === 'task_updated') {
    const st = m.patch.status;
    const status = st === 'completed' ? 'completed' : st === 'failed' ? 'failed' : st === 'killed' ? 'stopped' : undefined;
    patchSubagent(taskId, m.task_id, {
      ...(status ? { status, endedAt: m.patch.end_time ?? Date.now() } : {}),
      ...(m.patch.is_backgrounded !== undefined ? { background: m.patch.is_backgrounded } : {}),
    }, status ? run.toolEvents : undefined);
    if (status) settleLive(run, m.task_id);
    return;
  }
  if (m.subtype === 'task_notification') {
    patchSubagent(taskId, m.task_id, {
      status: m.status,
      endedAt: Date.now(),
      ...(m.usage ? { toolUses: m.usage.tool_uses, tokens: m.usage.total_tokens } : {}),
      ...(m.summary ? { summary: m.summary.slice(0, 400) } : {}),
    }, run.toolEvents);
    settleLive(run, m.task_id);
    return;
  }
  if (m.subtype === 'background_tasks_changed') {
    // Every background task keeps the input open, also a shell or Monitor: when it ends after the turn, its
    // notification starts a new turn, and with the input closed the taskdesk tools of that turn fail at once.
    run.live = new Set(m.tasks.filter((t) => !t.ambient).map((t) => t.task_id));
    armIdleClose(run);
  }
}

/** A subagent ended: it no longer keeps the session open, also when no background_tasks_changed follows. */
function settleLive(run: Run, id: string) {
  if (run.live.delete(id)) armIdleClose(run);
}

/** The last background subagent ended while the session was idle: its result normally starts a new turn.
 * If none comes, close the session after a while. */
function armIdleClose(run: Run) {
  clearTimeout(run.idleTimer);
  if (run.live.size === 0 && run.idle) run.idleTimer = setTimeout(() => closeWhenSettled(run), 90_000);
}

/** The session ended: subagents still marked as running ended with it. */
function endSubagents(taskId: string, steps?: Map<string, string>) {
  const list = getTask(taskId)?.subagents;
  if (!list?.some((a) => a.status === 'running')) return;
  const next = list.map((a): Subagent => (a.status === 'running' ? { ...a, status: 'stopped', endedAt: Date.now() } : a));
  updateTask(taskId, { subagents: next });
  if (steps) for (let i = 0; i < next.length; i++) if (next[i] !== list[i]) syncSubStep(taskId, next[i], steps);
}

function logStreamed(taskId: string, run: Run) {
  console.log(streamedLine(taskId, run));
  run.streamed = undefined;
}

export function handleMessage(taskId: string, m: SDKMessage, run: Run, toolEvents: Map<string, string>, ownAccount = true, account: string | null = null) {
  const outcome = run.outcome;
  if (m.type === 'system' && m.subtype === 'init') {
    saveSession(taskId, { sessionId: m.session_id });
    updateTask(taskId, { chrome: m.mcp_servers.some((s) => s.name === 'claude-in-chrome' && s.status !== 'failed') });
    return;
  }
  // The session compacted (Claude Code): the conversation is replaced by a summary, which arrives as the next message.
  // `trigger: 'manual'` = the person asked for it (/compact, the Compact button, ⇧C); a long session compacts by itself.
  if (m.type === 'system' && m.subtype === 'compact_boundary') {
    const md = m.compact_metadata;
    const row = addEvent(taskId, { kind: 'compact', before: md.pre_tokens, after: md.post_tokens, trigger: md.trigger === 'manual' ? 'manual' : 'auto' });
    run.compact = { before: md.pre_tokens, after: md.post_tokens, manual: md.trigger === 'manual', row: row.id };
    if (typeof md.post_tokens === 'number') updateTask(taskId, { contextUsed: md.post_tokens, contextUsedAt: Date.now() });
    return;
  }
  if (m.type === 'rate_limit_event') {
    const info = m.rate_limit_info;
    if (ownAccount) noteRateLimit(info, account);
    // Extra usage pays (isUsingOverage): Claude Code goes on, so the turn does too.
    if (limitStops(info)) {
      const at = typeof info.resetsAt === 'number' ? (info.resetsAt < 1e12 ? info.resetsAt * 1000 : info.resetsAt) : null;
      outcome.limit = { text: outcome.limit?.text ?? 'Usage limit reached.', resetsAt: at, ...(limitIsAccountWide(info.rateLimitType) ? {} : { partial: true }) };
    }
    return;
  }
  if (m.type === 'stream_event') {
    const seen = (run.streamed ??= { events: 0, pieces: 0, chars: 0 });
    seen.events++;
    if (m.parent_tool_use_id) return;
    const ev = m.event as { type: string; index?: number; content_block?: { type?: string }; delta?: { type: string; text?: string } };
    // How long the model thinks: from its thinking block's start to its stop (the block itself comes with the message).
    if (ev.type === 'content_block_start' && ev.content_block?.type === 'thinking') {
      const evId = addEvent(taskId, runningThought()).id;
      run.thinking = { index: ev.index ?? -1, from: Date.now(), ev: evId };
    } else if (ev.type === 'content_block_stop' && run.thinking && run.thinking.index === (ev.index ?? -1) && run.thinking.ms === undefined) run.thinking.ms = Date.now() - run.thinking.from;
    if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) {
      seen.pieces++;
      seen.chars += ev.delta.text.length;
      broadcast({ type: 'delta', taskId, text: ev.delta.text });
    }
    return;
  }
  if (m.type === 'assistant' && !m.parent_tool_use_id) {
    // Claude Code marks its own limit with an error; a spend limit does not always say rate_limit, so its words count
    // too. Without an error the same words are the answer ("Stripe says usage limit reached …").
    const limitText = m.message.content.flatMap((b) => (b.type === 'text' && LIMIT_TEXT.test(b.text) && b.text.length < 300 ? [{ text: b.text }] : []))[0];
    if (m.error === 'rate_limit' || (m.error && limitText)) {
      // Not a chat message: the task shows the limit state instead.
      broadcast({ type: 'delta-clear', taskId });
      outcome.limit = { text: limitText?.text ?? outcome.limit?.text ?? 'Usage limit reached.', resetsAt: outcome.limit?.resetsAt ?? null, ...(outcome.limit?.partial ? { partial: true } : {}) };
      return;
    }
    // What this request sent to the model (system prompt, tools, memory, messages): the panel shows it next to the
    // window, so the person sees how full the session is. A compaction writes the smaller number right after.
    const u = (m.message as { usage?: { input_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } | null }).usage;
    const used = (u?.input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0);
    if (used > 0) updateTask(taskId, { contextUsed: used, contextUsedAt: Date.now() });
    for (const block of m.message.content) {
      if (block.type === 'text' && block.text.trim()) {
        broadcast({ type: 'delta-clear', taskId });
        // After a card of this turn (ask_user, report_done, or a done card held back by questionOnlyDone) the agent
        // often says it again: the same text as its last message, the card's text (#1181), or the answer it wrote
        // before the card in other words, because Claude Code asks for visible text after the last tool call (#1491).
        // The chat shows that already (cardecho.ts). A message with new content after a card still shows.
        if (repeatsAfterCard(block.text, { ...outcome, earlier: outcome.texts })) continue;
        outcome.textRow = addEvent(taskId, { kind: 'assistant', text: block.text }).id;
        outcome.lastText = block.text;
        outcome.texts = [...(outcome.texts ?? []), block.text];
      } else if (block.type === 'thinking') {
        // The thinking as a step of its own (thinking.ts); an empty or redacted one shows nothing.
        const prev = run.thinking;
        const step = thinkingEvent(block.thinking, prev?.ms);
        run.thinking = undefined;
        if (prev?.ev) {
          if (step) patchEvent(taskId, prev.ev, { input: step.input, result: step.result, status: 'completed' });
          else patchEvent(taskId, prev.ev, { status: 'completed', result: '', hidden: 'cancelled' });
        } else if (step) addEvent(taskId, step);
      } else if (block.type === 'tool_use') {
        if (block.name.startsWith('mcp__taskdesk__')) continue;
        // A text before more work was a note on the way, not the turn's answer.
        if (outcome.textRow) patchEvent(taskId, outcome.textRow, { phase: 'commentary' });
        outcome.textRow = undefined;
        const input = (block.input ?? {}) as Record<string, unknown>;
        const ev = addEvent(taskId, {
          kind: 'tool',
          name: block.name,
          summary: summarizeInput(block.name, input),
          input: JSON.stringify(input, null, 2).slice(0, block.name === 'TodoWrite' ? 20000 : 4000),
          ...toolStats(block.name, input),
        });
        toolEvents.set(block.id, ev.id);
        if (block.name === 'Bash') (outcome.shellCalls ??= new Set()).add(block.id);
      }
    }
    return;
  }
  if (m.type === 'user' && !m.parent_tool_use_id) {
    const content = m.message.content;
    if (!Array.isArray(content)) return;
    // Right after a compaction: the summary the session keeps, into the row the boundary wrote. A local command's own
    // output ("<local-command-stdout>Compacted</local-command-stdout>") comes as a user message too: not the summary.
    if (run.compact && run.compact.summary === undefined) {
      const text = content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim();
      if (text && !text.startsWith('<')) {
        run.compact.summary = text;
        patchEvent(taskId, run.compact.row, { summary: text });
      }
    }
    for (const block of content) {
      if (block.type !== 'tool_result') continue;
      const evId = toolEvents.get(block.tool_use_id);
      if (!evId) continue;
      // Its status, and a failed shell command's exit code (Claude Code writes "Exit code N" first), for the item.
      const result = toolResultText(block.content).slice(0, 4000);
      const failed = block.is_error === true;
      const code = failed && outcome.shellCalls?.has(block.tool_use_id) ? exitCodeOf(result) : null;
      patchEvent(taskId, evId, { result, isError: failed, status: failed ? 'failed' : 'completed', ...(code !== null ? { exitCode: code } : {}) });
    }
    return;
  }
  if (m.type === 'result') {
    const t = getTask(taskId);
    if (t) updateTask(taskId, { costUsd: t.costUsd + (m.total_cost_usd ?? 0) });
    if (m.subtype !== 'success') outcome.error = `The session ended with: ${m.subtype}`;
    else if (m.is_error) outcome.error = m.result || 'The session ended with an error.';
    else if (outcome.textRow) patchEvent(taskId, outcome.textRow, { phase: 'final_answer' });
    outcome.textRow = undefined;
  }
}

/**
 * The summary a compaction keeps: Claude Code writes it into the session transcript and marks that row transcript-only,
 * so it never arrives as a stream message (`compact_boundary` carries the sizes only). The row in the chat gets it from
 * here, after the turn: read as the person (their home; their user is the only one who may read it). A miss is fine —
 * the row then shows the sizes alone.
 */
/** What a shell script prints that reads the task's session file: as the task's owner on a shared server (through
 *  the wrapper: the service user may not read the person's home), else directly. '' when it fails. */
async function readSessionFile(task: Task, script: string, label: string): Promise<string> {
  try {
    const owner = isMultiplayer() ? taskOwner(task) : null;
    if (owner) {
      // `bash -l` may print its profile first: the readers skip lines that are not theirs.
      return await new Promise<string>((resolve) => {
        const child = runAs(owner, 'pty', ['-c', script, label], { cwd: task.cwd, unit: `td-sum-${randomUUID().replace(/-/g, '').slice(0, 12)}` });
        const out = capOutput(child, [child.stdout], SESSION_FILE_CAP);
        // Past the cap it is not the row the readers expect: nothing rather than a cut row.
        const done = () => resolve(out.over ? '' : out.text);
        child.stdout?.on('error', () => {});
        child.stderr?.resume();
        child.once('error', () => resolve(''));
        child.once('exit', done);
        setTimeout(() => { child.kill(); done(); }, 15_000).unref();
      });
    }
    return execFileSync('bash', ['-c', script], { encoding: 'utf8', timeout: 15_000, maxBuffer: SESSION_FILE_CAP, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
}

async function compactionSummary(task: Task): Promise<string | null> {
  const sid = task.sessionId;
  if (!sid || !/^[0-9a-f-]{8,64}$/i.test(sid)) return null;
  // The newest summary row of the session file: {"type":"user","isCompactSummary":true,"message":{"content":[…]}}
  const script = `f=$(ls -t "$HOME"/.claude/projects/*/${sid}.jsonl 2>/dev/null | head -1); [ -n "$f" ] && grep -h '"isCompactSummary":true' "$f" | tail -1`;
  const out = await readSessionFile(task, script, 'taskdesk-summary');
  if (!out) return null;
  // The last line that is the summary row: a login profile may have written lines before it.
  for (const line of out.split('\n').reverse()) {
    const s = line.trim();
    if (!s.startsWith('{') || !s.includes('"isCompactSummary"')) continue;
    try {
      const c = (JSON.parse(s) as { message?: { content?: unknown } }).message?.content;
      const text = Array.isArray(c)
        ? c.flatMap((b) => (b && typeof b === 'object' && (b as { type?: string }).type === 'text' ? [(b as { text?: string }).text ?? ''] : [])).join('')
        : typeof c === 'string' ? c : '';
      if (text.trim()) return text.trim();
    } catch { /* not the row: keep looking */ }
  }
  return null;
}

async function afterTurn(taskId: string, run: Run) {
  // A compaction's summary (the sizes come with the boundary, the summary from the session file): into its chat row.
  if (run.compact && run.compact.summary === undefined) {
    const task = getTask(taskId);
    const text = task ? await compactionSummary(task) : null;
    if (text) {
      run.compact.summary = text;
      patchEvent(taskId, run.compact.row, { summary: text });
    }
  }
  // A question on a card the agent answered in the chat instead of with card_answer: that text goes into the card.
  if (!run.outcome.error) fillFromChat(taskId);
  await settleTurn(taskId, run);
  // A fresh run that ended (quiet, with a card, done, an error): the task's next turn is its own session again.
  const fr = getTask(taskId)?.freshRun;
  if (run.fresh && !run.keepFresh && !running.has(taskId) && fr) {
    // Its card still waits: the answer goes on in this session. Added onto freshCards, not overwriting it (#1812):
    // another fresh run's card from earlier may still be open and waiting for its own answer.
    const card = fr.sessionId && openAsks(taskId).some((a) => a.freshSession === fr.sessionId);
    const prior = (getTask(taskId)?.freshCards ?? []).filter((c) => c.sessionId !== fr.sessionId);
    updateTask(taskId, { freshRun: null, freshCards: card ? [...prior, fr] : prior.length ? prior : null });
  }  // Taken over with its Bot while it worked (handover.ts): it moves to the new owner now.
  afterTurnHandover(taskId);
}

/** A newer turn of the task started while this one was ending (a message came during an await of afterTurn): that
 *  turn owns the task's state now. */
const newerTurn = (taskId: string, run: Run) => {
  const cur = running.get(taskId);
  return cur && cur !== run && !cur.parked ? cur : null;
};
/** A newer turn runs, a person's turn is in placement, or the task was stopped after this turn ended. */
const turnSuperseded = (taskId: string, run: Run) =>
  !!newerTurn(taskId, run) || placing.has(taskId) || placeStarts.has(taskId) || (stopCount.get(taskId) ?? 0) > (run.stopCount ?? Infinity);

async function settleTurn(taskId: string, run: Run) {
  const task = getTask(taskId);
  if (!task) return;
  // Messages this session did not read go to the newer turn; its state stays as it set it.
  const newer = newerTurn(taskId, run);
  if (newer) {
    const left = run.inbox.left();
    run.inbox.settle();
    for (const p of left) newer.inbox.push(p.text, p.evIds);
    scheduledRuns.delete(taskId);
    runJobs.delete(taskId);
    return;
  }
  const { outcome, mode } = run;
  const scheduled = scheduledRuns.delete(taskId);
  const jobId = runJobs.get(taskId);
  runJobs.delete(taskId);
  // Taskdesk goes on with the run by itself below (a retry, another account or provider, the end of a limit): the turn
  // that goes on is still the job's run, also after a restart (Task.runOn, read in runTurn). A fresh run keeps its job
  // in Task.freshRun (#2852).
  const goOn = () => {
    if (scheduled && jobId && !run.fresh) updateTask(taskId, { runOn: { jobId, ...(run.prior ? { prior: run.prior } : {}) } });
  };
  updateTask(taskId, { busy: false, queue: [], liveMessages: can(engineOf(getProvider(task.provider)), 'liveMessages') });
  broadcast({ type: 'delta-clear', taskId });
  // A turn on the account worked: a problem noted on it before is over (multiplayer).
  if (!outcome.error && !outcome.limit && !outcome.aborted && isServer() && getProvider(task.provider).kind === 'claude') accountWorked(run.account ?? null);
  if (task.status === 'archived' || turnSuperseded(taskId, run)) return;
  // The person closes the computer (closeComputer): it moves the task and lets it go on, on the server; messages
  // that came meanwhile are in the chat it hands over.
  if (closingTasks.has(taskId)) {
    // Messages the session did not read wait for the server, like the ones that come during the move.
    const left = run.inbox.left();
    run.inbox.settle();
    if (left.length) closingHeld.set(taskId, [...(closingHeld.get(taskId) ?? []), ...left.map((p) => ({ text: p.text, mode: run.mode, by: 'person' as UserBy, who: ownerName(task), evIds: p.evIds }))]);
    return;
  }

  // "Send now" interrupted the step on purpose: the session's end is no error, the queued messages go in now.
  const sentNow = !!run.sendNow;
  if (run.sendNow) {
    outcome.error = null;
    outcome.aborted = false;
    run.sendNow = false;
  }
  // Messages that came after the session closed (or that it never read) start the next turn. Not after an error:
  // a session that fails before it reads anything (Claude Code missing, the run-as wrapper refusing) would start
  // again and again.
  // After "Send now" only the messages sent now start the turn; the ones queued after them stay queued in it.
  // A fresh run reads no held message (Task.unread): one that came while it failed and ran again goes in now.
  const held = run.fresh && !outcome.error && !outcome.limit && !outcome.aborted ? heldMessages(taskId) : [];
  if (held.length) updateTask(taskId, { unread: [] });
  const pending = [...held, ...(sentNow && !outcome.aborted ? run.inbox.late : run.inbox.left())];
  const queuedLater = sentNow && !outcome.aborted ? [...run.inbox.held, ...run.inbox.unread.values()] : [];
  // After an error, a message counts as delivered only when the engine confirmed it read it (outcome.read, the CLI's
  // acknowledgement). Every other one waits in Task.unread, "Queued", and the next turn of any engine (the crash
  // retry, the move to another provider, the person's reply or Resume) reads it first, once. The turn's first message
  // waits by its parts (Pushed.keep). Taskdesk's own note waits only when no session started (no usable account, e.g. a
  // scheduled run's prompt); else the next turn writes its own.
  if (outcome.error && !outcome.aborted) {
    // A fresh scheduled run's own message is not the task's: its own retry sends it again (below), never the task.
    const started = !unreadTurn(outcome);
    const first = !run.first || outcome.read || (run.fresh && started) ? [] : (run.first.keep ?? [run.first]).filter((p) => !started || !p.note);
    keepUnread(taskId, [...first, ...run.inbox.left(run.firstUuid ?? undefined)]);
  }
  // A rewind point the CLI could not go on from (not in the session any more): the next turn goes on from the end.
  if (outcome.error && getTask(taskId)?.resumeAt) {
    updateTask(taskId, { resumeAt: null });
    addEvent(taskId, { kind: 'status', text: 'Claude Code could not go on from the rewind point; the next turn goes on from the end of the session.' });
  }
  const startPending = () => runTurn(task, pending.map((p) => p.text).join('\n\n'), run.mode, 'person', undefined, true, undefined, pending.flatMap((p) => p.evIds), false, pending);
  if (pending.length && !outcome.aborted && !outcome.error) {
    if (queuedLater.length) queuedAfter.set(taskId, queuedLater);
    await startPending();
    return;
  }
  if (outcome.aborted) {
    stoppedRow(taskId);
    // Messages sent while the stopped engine shut down (stop() dropped the ones from before): they start the next turn.
    if (pending.length) {
      await startPending();
      return;
    }
    updateTask(taskId, { status: 'input', pending: 'stopped' });
    return;
  }
  // Claude Code refused the model (#1600): plain words with the model and where to pick another, not its raw error.
  // Too many images for the model: a new session (below), never taken for a refused model (Claude Code may say
  // "issue with the selected model" for the same 400 on the retry).
  const images = outcome.error ? imageLimit([outcome.lastText, outcome.error]) : null;
  const refused = images === null && outcome.error && engineOf(getProvider(task.provider)) === 'claude' ? refusedModel(outcome.error) : null;
  const refusedName = refused || task.model?.trim();
  if (refused !== null && refusedName) outcome.error = cannotRunText(refusedName, getProvider(task.provider));
  // Other providers say "no credits / quota" as an error: the task waits like at a usage limit.
  // Claude Code shows the API error as the last text ("API Error: 402 …") and then exits with code 1.
  // Only the API error Claude Code gives up with counts (it retries a 429 by itself before), not text of the work.
  const apiError = outcome.error ? [outcome.lastText, outcome.error].find((t) => t && /^API Error:/.test(t.trim()) && LIMIT_ERROR.test(t)) : undefined;
  if (!outcome.limit && apiError && getProvider(task.provider).kind !== 'claude') {
    const ms = resetsIn(apiError);
    outcome.limit = { text: apiError.replace(/^API Error:\s*/, '').slice(0, 300), resetsAt: ms ? Date.now() + ms : null };
  }
  // Some agents say it only in the chat and end the turn normally ("⚠ Third-party quota reached. … Resets in 4h55m16s.").
  const mark = limitMarkOf(engineOf(getProvider(task.provider)), getProvider(task.provider).agent);
  const note = !outcome.limit && !outcome.error && !outcome.ask && !outcome.done ? limitNote(outcome.lastText, mark) : null;
  if (note) {
    const ms = resetsIn(note);
    outcome.limit = { text: note.replace(/^⚠\s*/, '').slice(0, 300), resetsAt: ms ? Date.now() + ms : null };
  }
  const onServerClaude = isServer() && getProvider(task.provider).kind === 'claude';
  // Multiplayer: the turn failed because of the account (its organization turned Claude Code off, the token is revoked,
  // billing, …), not because of the task. The account is skipped from now on and the task goes on with the owner's next
  // account at once; without one it waits like at a usage limit.
  const problem = onServerClaude && isMultiplayer() && run.account && !outcome.limit && outcome.error ? accountProblem([outcome.lastText, outcome.error]) : null;
  const hit = problem && run.account ? accountProblemHit(run.account, problem, task.owner ?? null) : null;
  let accountHandled = false;
  if (hit) {
    if (hit.next) {
      activity(taskId, 'account', `Account switched from ${hit.from} to ${hit.next}: ${problem!.reason}`);
      const text = 'The Claude account was switched after a problem with the account. Continue where you stopped.';
      addEvent(taskId, { kind: 'user', text, by: 'system', mode: 'continue', resume: true });
      goOn();
      await runTurn(task, text, 'continue', 'system');
      return;
    }
    crashTries.delete(taskId);
    accountHandled = true;
    outcome.limit = { text: `${hit.from} cannot be used: ${problem!.reason.replace(/[.!]?$/, '.')}`, resetsAt: null };
    outcome.error = null;
  }
  // Server mode: Claude rejected this account's token. Like a limit: the task waits, or goes on with another account.
  // On the Mac: the Claude login expired and Claude Code could not renew it ("Failed to authenticate: OAuth session
  // expired and could not be refreshed"). The task waits with a "Sign in again" banner instead of a bare error.
  const loginFailed =
    getProvider(task.provider).kind === 'claude' &&
    !outcome.limit &&
    [outcome.error, outcome.lastText].some((t) => t && /^(API Error|Invalid API key|Not logged in|OAuth|Failed to authenticate)/i.test(t.trim()) && AUTH_ERROR.test(t));
  // No Claude login at all (a fresh install or server before the tour's model step): "no model connected", never
  // "the login expired" (loginfail.ts).
  const failure = !accountHandled && loginFailed ? loginFailure(onServerClaude, claudeConfigured(task.owner ?? null)) : null;
  if (failure) {
    if (failure.login && onServerClaude) serverTokenRejected(run.account ?? null, task.owner ?? null);
    outcome.limit = { text: failure.text, resetsAt: null };
  }
  // Another machine's setup says nothing about the server's account or quota, and moving could leave unpushed work.
  if (outcome.placeSetup && outcome.error && !outcome.aborted) {
    crashTries.delete(taskId);
    addEvent(taskId, { kind: 'error', text: outcome.error });
    updateTask(taskId, { status: 'input', pending: 'error' });
    return;
  }
  // Another provider's sign-in expired (Antigravity, Codex): like a quota hit, the task (also a bot's scheduled run)
  // moves on to the next ready provider, Claude first, instead of stopping with an error until the owner signs in.
  if (!outcome.limit && !outcome.aborted && getProvider(task.provider).kind !== 'claude' && signedOutError(outcome.error)) {
    outcome.limit = { text: outcome.error!, resetsAt: null, signedOut: true };
    outcome.error = null;
    codexRelogin(task);
  }
  // Another provider refused its key (a custom endpoint, OpenRouter, …): no crash to retry and no Taskdesk bug.
  // Say so at once and where to fix it, like Taskdesk's own agent loop does for a 401/403 (runLoopTurn).
  if (outcome.error && !outcome.limit && !outcome.aborted && getProvider(task.provider).kind !== 'claude') {
    const refused = keyRefused([outcome.lastText, outcome.error]);
    if (refused) {
      crashTries.delete(taskId);
      outcome.error = `${getProvider(task.provider).name} refused the key (${refused.replace(/\.$/, '')}). Check the key in Settings › AI providers.`;
    }
  }
  const transientLimit = outcome.limit && !outcome.aborted && getProvider(task.provider).kind !== 'claude' && TRANSIENT_LIMIT.test(outcome.limit.text);
  const transientFallback = transientLimit ? await pickSubscription(task, getProvider(task.provider).id) : null;
  if (transientLimit && turnSuperseded(taskId, run)) return;
  if (transientLimit && !transientFallback && outcome.limit) {
    const tries = (transientTries.get(taskId) ?? 0) + 1;
    if (tries <= TRANSIENT_RETRIES) {
      transientTries.set(taskId, tries);
      const secs = 20 * tries;
      retryNote(taskId, tries, `${getProvider(task.provider).name}: ${outcome.limit.text} Trying again in ${secs} s (${tries}/${TRANSIENT_RETRIES}).`);
      // Waits like at a limit (also after a restart), but goes on by itself unless the person moved or answered it.
      updateTask(taskId, { status: 'input', pending: 'limit', limitResetsAt: Date.now() + secs * 1000 });
      run.keepFresh = true;
      goOn();
      setTimeout(() => {
        const t = getTask(taskId);
        if (!t || t.status === 'archived' || running.has(taskId) || t.pending !== 'limit' || t.provider !== task.provider || transientTries.get(taskId) !== tries) return;
        updateTask(taskId, { limitResetsAt: null });
        void send(taskId, `The ${getProvider(t.provider).name} request failed for a short time (in-flight credits). Continue where you stopped.`, 'continue', 'system', undefined, { resume: true });
      }, secs * 1000).unref();
      return;
    }
    transientTries.delete(taskId);
  } else if (!outcome.error && !outcome.limit) {
    transientTries.delete(taskId);
    providerLimits.clear(accountSource(getProvider(task.provider), task.owner ?? null), task.provider || 'claude');
  }
  if (!outcome.error) crashTries.delete(taskId);
  // Multiplayer: no account of the owner was usable when the turn started (all limited or broken). Treat it like a
  // Claude limit so the task moves to another ready subscription right away (and back to Claude later);
  // without a ready fallback it waits in pending: 'limit' and resumes as soon as a Claude account works again.
  // The owner has no Claude account at all (a fresh server, tour skipped): "no model connected", never a usage limit
  // (#1336).
  let noAccount = false;
  if (onServerClaude && isMultiplayer() && !outcome.limit && outcome.error?.endsWith(NO_ACCOUNT)) {
    crashTries.delete(taskId);
    accountHandled = true;
    noAccount = !hasClaudeAccount(task.owner ?? null);
    outcome.limit = { text: noAccount ? NO_MODEL_TEXT : 'No Claude account is usable right now (all limited, past their usage cap or broken).', resetsAt: null };
    outcome.error = null;
  }
  if (outcome.limit) {
    // Server mode: the session's account is limited until its reset (also when no rate_limit_event said so).
    if (onServerClaude && !outcome.limit.partial && !accountHandled) serverLimitHit(run.account ?? null, outcome.limit.resetsAt, true);
    // A subscription is out of quota (or signed out): like a switch between Claude accounts, the task moves to the
    // next ready subscription of its owner (their order, or most room left) and goes on by itself; it goes back when its
    // own has room again (limitFrom, returnFromLimit). Claude first tries the owner's other Claude accounts. A
    // pay-per-use provider or a local model never takes over by itself. The old provider is skipped until its reset
    // (or an hour).
    const from = getProvider(task.provider);
    const owner = task.owner ?? null;
    const claudeHit = from.kind === 'claude' && !outcome.limit.partial && (!loginFailed || accountHandled);
    const until = outcome.limit.resetsAt ?? Date.now() + 3_600_000;
    if (!outcome.limit.partial) endPreference(owner, from.id, run.account);
    // The Mac has one Claude login: it is out until the reset.
    if (claudeHit && !isServer()) providerLimits.mark(owner, 'claude', until);
    let triedFallback = false;
    if (!claudeHit || !claudeReadyFor(owner)) {
      triedFallback = true;
      if (from.kind !== 'claude') {
        const who = accountSource(from, owner);
        providerLimits.mark(who, from.id, until);
        if (outcome.limit.signedOut) signedOutLimits.mark(who, from.id, until);
        else signedOutLimits.clear(who, from.id);
      }
      const to = transientFallback ?? await pickSubscription(task, from.id);
      if (turnSuperseded(taskId, run)) return;
      const cur = getTask(taskId) ?? task;
      // Moved back to its own provider while this limited turn ended (returnFromLimit): it goes on there, no move.
      if ((cur.provider || 'claude') !== from.id && cur.status !== 'archived') {
        const here = getProvider(cur.provider);
        const text = `${from.name} ran out of quota (${outcome.limit.text.replace(/\.?$/, '')}). This chat is back on ${here.name}. Continue where you stopped.`;
        addEvent(taskId, { kind: 'user', text, by: 'system', mode: 'continue', resume: true });
        goOn();
        await runTurn(cur, text, 'continue', 'system');
        return;
      }
      if (to) {
        const model = await modelOn(to, cur);
        if (turnSuperseded(taskId, run)) return;
        const back = backOf(cur, from, to, from.kind === 'claude' && !isServer() ? until : undefined);
        updateTask(taskId, { provider: to.id === 'claude' ? undefined : to.id, model, limitResetsAt: null, limitFrom: back ?? null });
        if (!cur.brief) void summarize(taskId);
        const why = outcome.limit.signedOut ? 'is signed out' : 'is out of quota';
        const home = back ? getProvider(back.provider).name : null;
        activity(taskId, 'provider', `Moved from ${from.name} to ${to.name}${model ? ` (${model})` : ''}: ${from.name} ${why}${home ? `; back to ${home} when it has room` : ''}`);
        const text = outcome.limit.signedOut
          ? `${from.name} is signed out (${outcome.limit.text.replace(/\.?$/, '')}). Taskdesk moved this chat to ${to.name}. Continue where you stopped.`
          : `${from.name} ran out of quota (${outcome.limit.text.replace(/\.?$/, '')}). Taskdesk moved this chat to ${to.name}. Continue where you stopped.`;
        addEvent(taskId, { kind: 'user', text, by: 'system', mode: 'continue', resume: true });
        goOn();
        await runTurn(getTask(taskId) ?? cur, text, 'continue', 'system');
        return;
      }
    }
    const noModel = noAccount || !!failure?.noModel;
    updateTask(taskId, { status: 'input', pending: 'limit', limitResetsAt: outcome.limit.resetsAt, limitLogin: loginFailed && !noModel, limitNoModel: noModel, limitSignedOut: !!outcome.limit.signedOut && !noModel, googleVerificationAt: outcome.googleVerification && !noModel && !task.incognito ? Date.now() : null });
    addEvent(taskId, {
      kind: 'status',
      text: noModel ? outcome.limit.text : `${outcome.limit.text} Switch the account or provider (⇧A) to go on.`,
      ...(noModel ? {} : { action: outcome.limit.signedOut ? { key: 'signIn', arg: from.id } : { key: 'switchAccount' } }),
    });
    run.keepFresh = true;
    goOn();
    // Capture a pending verification now, even if it finishes before the next timer tick.
    if (outcome.limit.signedOut && !task.incognito) void checkWaitingSignIns().catch(logSignInCheckError);
    if (onServerClaude && !outcome.limit.partial) {
      resumeOnServerAccount();
      // If claudeReadyFor(owner) flipped false between the check above and resumeOnServerAccount(), move to a fallback
      // subscription right away instead of waiting for the 30 s tick().
      if (!triedFallback && getTask(taskId)?.pending === 'limit' && !running.has(taskId) && !claudeReadyFor(owner)) void resumeOnFallback();
    }
    return;
  }
  if (outcome.error && task.place === MAC_PLACE && macWentAway(outcome.error, macConnected(task.owner ?? null)) && waitForMac(taskId, task.owner ?? null)) return;
  if (!outcome.error && task.macWait) {
    macTries.delete(taskId);
    updateTask(taskId, { macWait: null });
  }
  routeErrors(taskId, !!outcome.error);
  if (!outcome.error) await routeTurnDone(taskId);
  if (turnSuperseded(taskId, run)) return;
  // The task's folder is gone (a removed worktree, a deleted clone): Claude Code cannot start there, retrying does
  // not help and it is no Taskdesk bug to report. Say so and how to go on.
  if (outcome.error && !task.place && task.cwd && !fs.existsSync(task.cwd)) {
    crashTries.delete(taskId);
    addEvent(taskId, { kind: 'error', text: `The folder ${task.cwd} does not exist any more, so the agent cannot start there. Start a new chat in another folder, or make the folder again and reply.` });
    updateTask(taskId, { status: 'input', pending: 'error' });
    return;
  }
  // The task's provider was removed in Settings (providerOf): a setup state, not a Taskdesk bug (#1369). Plain
  // hint like a task without a model; the task waits (no error state, no retry, no report offer) until the person
  // picks another model. Never moved by itself (resumeOnFallback skips a removed provider).
  if (outcome.error && REMOVED_PROVIDER.test(outcome.error)) {
    crashTries.delete(taskId);
    addEvent(taskId, { kind: 'error', text: outcome.error });
    updateTask(taskId, { status: 'input', pending: 'limit', limitRemoved: task.provider ?? null });
    return;
  }
  // Shortly after service startup, give an unexplained Codex exit one retry before provider fallback or an error card.
  const provider = getProvider(task.provider);
  if (outcome.error && !run.compactOnly && outcome.codexBareExit && engineOf(provider) === 'codex' && inRestartWindow() && !retryingRestart.has(taskId)) {
    retryingRestart.add(taskId);
    run.keepFresh = true;
    // The messages Codex did not read wait in Task.unread (above); a fresh run's own prompt goes into its retry.
    const note = `${provider.name} stopped shortly after Taskdesk started. Check where you stopped and continue.`;
    const freshInput = run.fresh && !outcome.read && run.first ? [run.first.text] : [];
    addEvent(taskId, { kind: 'status', text: `${provider.name} stopped shortly after Taskdesk started. Trying again.` });
    updateTask(taskId, { status: 'working', pending: null });
    goOn();
    try {
      await send(taskId, freshInput.length ? [...freshInput, note].join('\n\n') : note, mode, 'system');
    } finally {
      retryingRestart.delete(taskId);
    }
    return;
  }
  // Keep the existing session/image/model-refusal handling for failures we can fix on this engine (or that the person must fix).
  const modelRefused = !!(outcome.error && /^Claude Code cannot run the model /.test(outcome.error));
  // A failed /compact left no work for another provider: it ends with its error (#3386).
  const canSwitchOnError = !!(outcome.error && !run.compactOnly && images === null && !SESSION_LOST.test(outcome.error) && !modelRefused && !task.incognito
    && (!isMultiplayer() || (task.owner && getPerson(task.owner))));
  let failedProviderRetry: { from: Provider; reason: string } | null = null;
  const tries = (crashTries.get(taskId) ?? 0) + 1;
  if (canSwitchOnError && outcome.error) {
    const from = getProvider(task.provider);
    const previousProvider = task.provider;
    const reason = outcome.error;
    // A bad turn on one task must not take a provider away from other tasks.
    const retryAt = Date.now() + 5 * 60_000;
    // The error can pass while the crash retry would still try it again: then the task may go back after the cooldown.
    const providerRetryAt: Record<string, number | null> = { ...task.providerRetryAt, [from.id]: crashRetryDelay(reason, tries) !== null ? retryAt : null };
    const to = await pickSubscription({ ...task, providerRetryAt }, from.id);
    const model = to && await modelOn(to, task);
    const cur = getTask(taskId);
    if (!cur || cur.status === 'archived' || cur.provider !== previousProvider || turnSuperseded(taskId, run)) return;
    if (to && model !== null) {
      crashTries.delete(taskId);
      updateTask(taskId, { providerRetryAt, provider: to.id === 'claude' ? undefined : to.id, model, limitFrom: backOf({ ...task, providerRetryAt }, from, to, retryAt) });
      activity(taskId, 'provider', `Moved from ${from.name} to ${to.name} after a failed turn`);
      const text = `${from.name} could not finish the turn. Continue where you stopped and check which actions already completed.`;
      addEvent(taskId, { kind: 'user', text, by: 'system', mode: 'continue', resume: true });
      goOn();
      await runTurn(getTask(taskId)!, text, 'continue', 'system');
      return;
    }
    failedProviderRetry = { from, reason };
  }
  if (outcome.error) {
    // The session is gone: the next turn (the retry below, or the person's Resume) starts a new one with the
    // conversation so far (lostSession in runTurn), instead of failing on the same session id again.
    const lost = SESSION_LOST.test(outcome.error) || images !== null;
    if (lost) {
      const fr = getTask(taskId)?.freshRun;
      if (run.fresh && fr) updateTask(taskId, { freshRun: { ...fr, sessionId: null, sessionProvider: null, lastUuid: null } });
      else updateTask(taskId, { sessionId: null, lastUuid: null, resumeAt: null, lostSession: true });
    }
    const secs = images !== null ? (tries > CRASH_RETRIES ? null : tries === 1 ? 2 : 30 * tries) : run.compactOnly && !lost ? null : crashRetryDelay(outcome.error, tries);
    const most = images ? `at most ${images} images` : 'only a few images';
    if (secs !== null) {
      crashTries.set(taskId, tries);
      run.keepFresh = true;
      goOn();
      const engine = capsOf(engineOf(getProvider(getTask(taskId)?.provider))).label;
      const why = images !== null ? `The model takes ${most} per request and the session held more; Taskdesk starts a new one with the conversation so far.` : lost ? `The ${engine} session of this chat is gone; Taskdesk starts a new one with the conversation so far.` : outcome.error.replace(/\.?$/, '.');
      retryNote(taskId, tries, `${why} Trying again in ${secs} s (${tries}/${CRASH_RETRIES}).`);
      updateTask(taskId, { status: 'working', pending: null });
      clearTimeout(crashTimers.get(taskId));
      const timer = setTimeout(() => {
        crashTimers.delete(taskId);
        const t = getTask(taskId);
        if (!t || t.status === 'archived' || running.has(taskId) || t.status !== 'working') return;
        void send(taskId, images !== null ? `Continue where you stopped. This model takes ${most} per request: read pages as text (snapshots, page text) instead of screenshots, and take a screenshot only when you must see the page.` : lost ? 'Continue where you stopped.' : `The ${engine} process stopped unexpectedly. Check where you stopped and continue.`, 'continue', 'system', undefined, { resume: true });
      }, secs * 1000);
      timer.unref();
      crashTimers.set(taskId, timer);
      return;
    }
    crashTries.delete(taskId);
    const report = (error: string) => {
      // Care (care.ts): into the failure log; a scheduled run's error also starts the repair.
      if (!notABug(error)) {
        const job = scheduled && jobId ? task.workflow?.jobs.find((j) => j.id === jobId) : undefined;
        careFailure(task, { kind: 'turn-error', text: error, ...(job ? { job: job.id, cron: job.cron } : {}) });
      }
      // Offer a bug report to the Taskdesk team (bugreport.ts: not for limits, sign-ins or offers turned off).
      try {
        offerReport(taskId, 'error', error);
      } catch (e) {
        console.error(`bug report offer for ${taskId} failed:`, (e as Error).message);
      }
    };
    if (failedProviderRetry && couldTakeOver(task, failedProviderRetry.from.id)) {
      const { from, reason } = failedProviderRetry;
      // Skips the failed provider for good, and ends an in-flight-credit series before it (its timer, resumeOnFallback).
      updateTask(taskId, { providerRetryAt: { ...task.providerRetryAt, [from.id]: null }, status: 'input', pending: 'limit', limitResetsAt: null, limitFailed: from.name });
      transientTries.delete(taskId);
      addEvent(taskId, { kind: 'status', text: `${from.name} could not finish the turn: ${reason} Taskdesk goes on when another subscription has room.` });
      run.keepFresh = true;
      goOn();
      report(outcome.error);
      return;
    }
    addEvent(taskId, { kind: 'error', text: outcome.error });
    updateTask(taskId, { status: 'input', pending: 'error' });
    report(outcome.error);
    return;
  }
  // One conversation's session in the Inbox (inbox.ts): its result is in the thread (a draft, or what it waits for)
  // and its reasoning in its chat; no cards, no orchestrator, nothing in Needs you.
  if (task.channel === 'inbox') {
    // The Inbox manager's round ended (inboxmanager.ts): its conversations count as looked at.
    if (isManagerTask(task)) managerTurnEnded(task.owner ?? null);
    const t = threadOfTask(task.owner ?? null, taskId);
    if (t?.researching) markResearching(task.owner ?? null, t.id, false);
    updateTask(taskId, { status: 'input', pending: null });
    return;
  }
  // Incognito: no cards and no orchestrator. The reply is the person's to read.
  if (task.incognito) {
    updateTask(taskId, { status: 'input', pending: 'reply' });
    return;
  }
  // The orchestrator already sent these to the person inside the tool call.
  if (outcome.ask || outcome.done) {
    // A scheduled run that ended on a card counts like a plain end: its last run, and its failure count (a card is
    // no "Failed:" end, so the count starts again).
    if (scheduled && jobId) noteLast(taskId, jobId, outcome.lastText || outcome.done?.summary || '');
    const paused = scheduled && jobId ? countFailure(taskId, jobId, outcome.lastText) : false;
    // A workflow's done card with nothing to pick or do goes back to Workflows by itself (the "Back to Workflows"
    // click), so the person hears from it again only when there is something to decide. An open card still waits.
    const jobs = getTask(taskId)?.workflow?.jobs.length ?? 0;
    if (outcome.done && !outcome.ask && !openAsks(taskId).length && doneBackToWorkflows(jobs, outcome.done)) {
      updateTask(taskId, { status: 'archived', pending: null, remindAt: null });
      activity(taskId, 'archive', 'Back to Scheduled: nothing left to decide');
      return;
    }
    updateTask(taskId, { status: 'input', pending: outcome.done && !paused ? 'done' : 'ask' });
    return;
  }
  // The person asked for a compact (the Compact button, ⇧C, /compact): the session summarized itself and the agent has
  // nothing to say about it. The chat shows the summary row; the task goes back to where it was, with no orchestrator.
  if (run.compact && !outcome.lastText && !outcome.ask && !outcome.done) {
    const back = run.before ? stateBefore(run.before) : { status: 'input' as const, pending: 'reply' as const };
    updateTask(taskId, back.status !== 'input' || !back.pending ? { status: 'input', pending: 'reply' } : back);
    return;
  }
  // The person asked something and the agent answered in plain text. The answer is the person's to read, with no
  // orchestrator: the task goes back to where it was (its done card stays), else a reply.
  // The person's message is marked `asks`: every client then reads it like an Explain click (web/dock.ts movesOn, the
  // iPhone's dockDone), so the done card the task goes back to shows again under the answer, not only in the list.
  if (run.before && run.asked) {
    for (const id of run.askedIds ?? []) {
      const ev = getEvents(taskId).find((e) => e.id === id);
      if (ev?.kind === 'user' && !ev.explain) patchEvent(taskId, id, { asks: true });
    }
    const back = stateBefore(run.before);
    updateTask(taskId, back.status !== 'input' || !back.pending || (back.pending === 'ask' && !openAsks(taskId).length) ? { status: 'input', pending: 'reply' } : back);
    return;
  }
  // The person is chatting ("reply and wait"): the answer stays with them.
  if (mode === 'wait') {
    updateTask(taskId, { status: 'input', pending: 'reply' });
    return;
  }
  // A scheduled run, or the turn that set up the workflow, ended in plain text: no orchestrator. Its text is for the
  // person (Needs you) unless it is the quiet end ("Quiet: …"): then the task waits in Workflows for the next run.
  // An open card of the agent (from this run or before) still waits under Needs you.
  const nowJobs = getTask(taskId)?.workflow?.jobs.length ?? 0;
  if (nowJobs && (scheduled || !task.workflow?.jobs.length)) {
    // The person's quietFyi setting: the run decided itself that its report needs no one (a last line "Quiet: …").
    const fyi = getSettings(task.owner ?? null).quietFyi;
    if (scheduled && jobId && isQuietEnd(outcome.lastText, fyi)) bumpTally(taskId, jobId, 'quiet');
    if (scheduled && jobId) noteLast(taskId, jobId, outcome.lastText);
    const paused = scheduled && jobId ? countFailure(taskId, jobId, outcome.lastText) : false;
    // A quiet end ("Quiet: nothing new") is for no one: it leaves no line in the chat.
    const quietId = scheduled ? quietLineToHide(getEvents(taskId), outcome.lastText) : null;
    if (quietId) patchEvent(taskId, quietId, { hidden: 'cancelled' });
    updateTask(taskId, { status: 'input', pending: paused ? 'ask' : workflowEnd(outcome.lastText, openAsks(taskId).length, run.prior, fyi) });
    return;
  }
  // The agent moved itself to another place and ended its turn: it goes on there at once.
  const now = getTask(taskId);
  if (now && now.sessionId && (now.sessionPlace ?? 'mac') !== (now.place ?? 'mac')) {
    const text = `You are now on ${getPlace(now.place).name}. Continue the task where you stopped.`;
    addEvent(taskId, { kind: 'user', text, by: 'orchestrator', mode: 'continue' });
    await runTurn(now, text, 'continue', 'orchestrator');
    return;
  }
  // A decision stack still waits for the person (stackflow.ts): the turn's end is a wait for their picks, which come as
  // messages and start the next turn. No orchestrator: it would only send the agent on to wait again.
  if (stackWaitsIn(taskId)) {
    updateTask(taskId, { status: 'input', pending: openAsks(taskId).length ? 'ask' : 'reply' });
    return;
  }
  await judgeStop(taskId);
}

/** Runs the post-turn orchestrator check for a plain-text stop, keeping `Task.judgingStop` on disk so a restart in the
 *  middle repeats the check instead of leaving the chat waiting. */
async function judgeStop(taskId: string, resumedAt?: number) {
  const judgeStarted = Date.now();
  updateTask(taskId, { judgingStop: resumedAt ?? judgeStarted });
  // Service is already shutting down: skip spawning a new judge now; recover() will run this check after the restart.
  if (draining) return;
  const message = await orchestrate(taskId, 'stop').catch((err) => {
    console.error(`[${taskId}] orchestrate failed:`, err instanceof Error ? err.message : String(err));
    return null;
  });
  // The judge can take minutes. Meanwhile the person may have archived, stopped, rewound, replied or deleted the task,
  // or another turn started (a workflow run, a system message): that state wins over the orchestrator.
  const after = getTask(taskId);
  if (!after || after.status === 'archived' || running.has(taskId) || placing.has(taskId) || placeStarts.has(taskId) || rewinding.has(taskId)) return;
  if ((stoppedAt.get(taskId) ?? 0) >= judgeStarted) {
    if (after.status === 'working') {
      stoppedRow(taskId);
      updateTask(taskId, { status: 'input', pending: 'stopped', judgingStop: null });
    }
    return;
  }
  // Service is shutting down for a restart: keep judgingStop + status='working' so recover() runs this check again.
  if (draining) return;
  if ((rewoundAt.get(taskId) ?? 0) >= judgeStarted || getEvents(taskId).some((e) => isPersonMessage(e) && e.at >= judgeStarted)) {
    if (after.judgingStop) updateTask(taskId, { judgingStop: null });
    return;
  }
  if (!message) {
    // The agent's text is its reply; no question card from Taskdesk. An open card of the agent stays.
    updateTask(taskId, { status: 'input', pending: openAsks(taskId).length ? 'ask' : 'reply', judgingStop: null });
    return;
  }
  updateTask(taskId, { judgingStop: null });
  addEvent(taskId, { kind: 'user', text: message, by: 'orchestrator', mode: 'continue' });
  await runTurn(after, message, 'continue', 'orchestrator');
}

/** Ask the orchestrator about a stop. Returns the text for the agent, or null when the person must act (logged either way). */
export async function orchestrate(taskId: string, situation: 'ask' | 'done' | 'stop'): Promise<string | null> {
  const task = getTask(taskId);
  if (!task) return null;
  if (task.lastMode === 'wait') return null;
  if (task.autoTurns >= MAX_AUTO_TURNS) {
    addEvent(taskId, { kind: 'orchestrator', action: 'escalate', text: '', reason: `The agent stopped ${MAX_AUTO_TURNS} times in a row without you. Please look.` });
    return null;
  }
  const started = Date.now();
  const intervened = () => getEvents(taskId).some((e) => isPersonMessage(e) && e.at > started) || (rewoundAt.get(taskId) ?? 0) > started || (stoppedAt.get(taskId) ?? 0) >= started;
  try {
    const decision = await judge(task, situation);
    // The service is shutting down for a restart: leave no decision or side effects for a stop-check so recover() can repeat it.
    if (draining && situation === 'stop') return null;
    if (decision.stuck) await routeUp(taskId, 'the orchestrator saw it was stuck');
    if (draining && situation === 'stop') return null;
    // The orchestrator saw Taskdesk itself misbehave: offer the person a bug report to the Taskdesk team.
    // A planned restart (an update, a deploy) is no bug: the agent only gets the "service restarted" note and goes on.
    if (decision.bug && !/restart/i.test(decision.bug)) {
      try {
        offerReport(taskId, 'orchestrator', decision.bug);
      } catch (e) {
        console.error(`bug report offer for ${taskId} failed:`, (e as Error).message);
      }
    }
    // The person answered, rewound or stopped while the orchestrator thought: their action wins.
    if (intervened()) return null;
    if (decision.action === 'escalate' || !decision.message.trim()) {
      // A plain reply that waits for the person's decision gets a card: the agent puts the question on one (once in a
      // row; when it stops with plain text again, the task just waits). Not in the messenger chat: there the plain
      // question already is the message (whatsappNote) and the person answers by writing; a card would send it twice.
      if (decision.action === 'escalate' && decision.card && situation === 'stop' && task.channel !== 'whatsapp' && !openAsks(taskId).length && !nudgedLast(taskId)) {
        const message = cardNudge(ownerName(task));
        addEvent(taskId, { kind: 'orchestrator', action: 'continue', text: message, reason: `${decision.reason} The agent puts its question on a card.`.trim() });
        updateTask(taskId, { autoTurns: task.autoTurns + 1 });
        return message;
      }
      addEvent(taskId, { kind: 'orchestrator', action: 'escalate', text: '', reason: decision.reason });
      return null;
    }
    addEvent(taskId, { kind: 'orchestrator', action: decision.action, text: decision.message, reason: decision.reason });
    updateTask(taskId, { autoTurns: task.autoTurns + 1 });
    return decision.message;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[${taskId}] orchestrate failed:`, msg);
    try {
      if (!(draining && situation === 'stop') && !intervened()) addEvent(taskId, { kind: 'orchestrator', action: 'escalate', text: '', reason: `Orchestrator failed: ${msg}` });
    } catch {
      // Secondary logging failure must not keep the turn stuck on Working.
    }
    return null;
  }
}

/** The newest message to the agent was the card nudge (cardNudge): the agent had its chance to put up a card. */
function nudgedLast(taskId: string): boolean {
  const last = getEvents(taskId).findLast((e) => e.kind === 'user');
  return !!last && last.kind === 'user' && last.by === 'orchestrator' && last.text.startsWith('[Taskdesk: your last message waits for');
}

/** One question to the task's provider, no session kept: the orchestrator and the one-line summary use it. */
async function oneShot(task: Task, o: { system: string; prompt: string; readFiles?: boolean; small?: boolean; maxTurns: number; abort?: AbortController; model?: string }): Promise<string> {
  const p = providerOf(task);
  const fastModel = async () => (o.small && !o.model ? (await tierModelsFor(p, task.owner ?? null).catch(() => ({ fast: '' }))).fast || undefined : undefined);
  if (engineOf(p) === 'antigravity') return acpOneShot(task, `${o.system}\n\n${o.prompt}`, AGY, o.abort?.signal, { model: o.model ?? (await fastModel()), small: o.small, readFiles: o.readFiles });
  if (engineOf(p) === 'acp') {
    const spec = agentSpec(p.agent);
    if (spec?.oneShot === false) throw new Error(`${spec.label} runs no read-only one-shots.`);
    if (spec) return acpOneShot(task, `${o.system}\n\n${o.prompt}`, acpFlavor(spec), o.abort?.signal, { model: o.model, small: o.small, readFiles: o.readFiles });
  }
  if (engineOf(p) === 'loop') return loopOneShot(o.model ? { ...task, model: o.model } : task, p, o);
  if (engineOf(p) === 'codex') {
    const model = (o.model ?? (await fastModel()) ?? task.model) || undefined;
    const thread = codexClient(task, p, {}, `td-judge-${randomUUID().replace(/-/g, '').slice(0, 16)}`).client.startThread({ model, workingDirectory: task.incognito ? INCOGNITO_HOME : task.cwd, skipGitRepoCheck: true, sandboxMode: 'read-only', approvalPolicy: 'never' });
    const r = await thread.run(`${o.system}\n\n${o.prompt}`, { signal: o.abort?.signal });
    return r.finalResponse;
  }
  const model = o.model ?? (o.small && p.kind === 'claude' ? 'haiku' : task.model);
  let text = '';
  // On another place the orchestrator runs there too (its Claude login), in the task's folder when it exists.
  const place = placeOf(task);
  const remote = isRemote(place) && p.kind === 'claude';
  // Without file access it needs no checkout there (a new task's folder may not be cloned yet).
  const cwd = remote ? (o.readFiles ? await remoteCwd(place, task.cwd) : await remoteHome(place)) : task.cwd;
  const secrets: PlaceSecrets = remote ? { claude: await placeClaudeToken(), gh: null } : { claude: null, gh: null };
  // Multiplayer: the orchestrator runs as the owner too (their files, their account), in a unit of its own.
  const owner = isMultiplayer() ? taskOwner(task) : null;
  // Another provider (OpenRouter, …): its endpoint through the settings, the person's key as a secret (ownerSession).
  const own = owner ? ownerSession(p, model, owner.id) : null;
  const login = owner ? (p.kind === 'claude' ? await turnLogin(owner, task) : { env: { ...own!.secrets }, account: null }) : null;
  const spawner = owner && login ? await ownerSpawner(owner, task.id, task.cwd, login.env, undefined, `td-judge-${randomUUID().replace(/-/g, '').slice(0, 16)}`) : null;
  const settings = own ? own.settings : claudeSettings(p);
  o.abort?.signal.throwIfAborted();
  // Multiplayer: the session runs as another user; only the wrapper can end its unit.
  const onAbort = () => {
    if (!spawner) return;
    const p = stopRunAs(spawner.unit).catch(() => {});
    if (draining) ends.push(p);
  };
  o.abort?.signal.addEventListener('abort', onAbort, { once: true });
  const q = query({
    prompt: o.prompt,
    options: {
      cwd,
      ...(remote ? { spawnClaudeCodeProcess: remoteSpawner(place, cwd, secrets) } : {}),
      ...(spawner ? { spawnClaudeCodeProcess: spawner.spawn } : {}),
      model,
      pathToClaudeCodeExecutable: claudeBin(),
      permissionMode: 'bypassPermissions',
      allowDangerouslySkipPermissions: true,
      settingSources: o.readFiles ? ['user', 'project', 'local'] : [],
      systemPrompt: o.system,
      tools: o.readFiles ? ['Read', 'Grep', 'Glob'] : [],
      // No MCP servers: with a custom system prompt their tools are not deferred and overflow the context.
      mcpServers: {},
      extraArgs: { 'strict-mcp-config': null },
      maxTurns: o.maxTurns,
      persistSession: false,
      env: owner ? sdkEnv() : providerEnv(p, model),
      ...(settings ? { settings } : {}),
      ...(o.abort ? { abortController: o.abort } : {}),
    },
  });
  try {
    for await (const m of q as AsyncIterable<SDKMessage>) {
      observeUsage({ task: task.id, person: task.owner, kind: o.small ? 'taskdesk' : 'orchestrator', provider: p.kind }, m);
      if (m.type === 'result' && m.subtype === 'success') text = m.result;
      if (m.type === 'result' && p.kind === 'claude') {
        const t = getTask(task.id);
        if (t) updateTask(task.id, { costUsd: t.costUsd + (m.total_cost_usd ?? 0) });
      }
    }
  } finally {
    o.abort?.signal.removeEventListener('abort', onAbort);
  }
  return text;
}

/** How much of the conversation a new session gets when a task moves (provider, place, owner): about 10k tokens. */
export const HANDOVER_CHARS = 40_000;

/** The conversation as text for an agent or the orchestrator. Too long, it keeps the newest part and the task's first
 *  message of the person (its goal), or the compaction summary in its place after a compaction, so a new session never
 *  loses what the task is for. `skip`: events left out (the ones the turn itself delivers). */
export function transcript(taskId: string, maxChars = 14000, since = 0, skip?: Set<string>): string {
  const task = getTask(taskId);
  return formatTranscript({
    task,
    events: getEvents(taskId),
    toolCalls: toolCallsOf(taskId),
    ownerLabel: ownerName(task),
    personName,
    isPersonMessage,
    isThinking,
    maxChars,
    since,
    skip,
  });
}

/** What a new session must hear first: the conversation before this turn that no session has seen, e.g. the first
 *  message of a task whose first turn never ran (no account was free) before it moved to another provider. Empty
 *  when there is nothing before the turn's own messages. */
export function unseenConversation(taskId: string, evIds: string[], text: string, maxChars = HANDOVER_CHARS): string {
  const own = undelivered(taskId, evIds);
  const said = text.trim();
  const before = getEvents(taskId).some((e) => !e.hidden && !own.has(e.id) && (e.kind === 'assistant' || e.kind === 'ask' || e.kind === 'done' || (e.kind === 'user' && e.text.trim() !== said && !said.endsWith(e.text.trim()))));
  return before ? transcript(taskId, maxChars, 0, own) : '';
}

// ---- Automatic model routing (modelroute.ts) ----

const ROUTE_TIMEOUT_MS = 25_000;

/** The start pick, by the person's mode (modelroute.ts): Quality: the strong model + 1 call for medium/high effort.
 *  Economy: 1 small-model call, doubt is fast + low/medium effort. Balanced: 2 calls at once, fast only when both pick
 *  it, effort low/medium/high (disagreement → medium). Fail safe: strong + mode's fallback effort.
 *  The subscription at the same time (pickSubscription: the person's order or most room left); none ready: it stays. */
/** `first`: the text of the turn that starts the task: the pick reads it when the task has no text of its own yet
 *  (a task started by a voice message gets its text from the transcript). */
async function routeStart(taskId: string, first = '') {
  const t0 = getTask(taskId);
  const t = t0 && !t0.prompt.trim() && first.trim() ? { ...t0, prompt: first } : t0;
  if (!t || t.route?.pick !== 'pending') return;
  const mode = taskRouteMode(t.route, getSettings(t.owner ?? undefined).routeMode);
  const calls = routeCalls(mode);
  // A slow status check (Antigravity can take seconds) never holds the first turn long: then it stays where it started.
  const where = orElse(pickSubscription(t, null), 20_000, null);
  const startProvider = getProvider(t.provider);
  const startReady = startProvider.kind !== 'claude' || (isServer() ? claudeReadyFor(t.owner ?? null) : claudeConfigured(null));
  const askOn = async (target: Task): Promise<{ pick: RoutePick | null; late: boolean }> => {
    try {
      const ask = () => askSmall(routeSystemFor(mode), routePrompt(t, mode), target).catch(() => '');
      const answers = await within(Promise.all(Array.from({ length: calls }, ask)), ROUTE_TIMEOUT_MS);
      const got = answers.filter(Boolean);
      if (!got.length) return { pick: null, late: false };
      const pick = got.length > 1 ? combinePicks(parsePickIn(mode, got[0]), parsePickIn(mode, got[1])) : parsePickIn(mode, got[0]);
      return { pick, late: false };
    } catch (e) {
      return { pick: null, late: (e as Error).message === 'timeout' };
    }
  };
  let to: Provider;
  let p: RoutePick;
  if (!calls) {
    to = (await where) ?? startProvider;
    p = { model: 'opus', effort: 'high', reason: 'Quality mode runs every chat on the strong model.' };
  } else if (!startReady) {
    // Placeholder provider (e.g. Claude when all accounts are limited) cannot answer: wait for the picked subscription
    // and ask it directly instead of failing on the placeholder.
    to = (await where) ?? startProvider;
    const { pick, late } = to.id === startProvider.id ? { pick: null, late: false } : await askOn({ ...t, provider: to.id === 'claude' ? undefined : to.id, model: '' });
    p = late ? failSafePick(mode, 'The router did not answer in time, so the chat runs on the strong model.') : pick ?? failSafePick(mode, 'The router gave no answer, so the chat runs on the strong model.');
  } else {
    let { pick, late } = await askOn(t);
    to = (await where) ?? startProvider;
    // If the placeholder provider gave no answer and pickSubscription chose another ready subscription, ask that one.
    if (!pick && !late && to.id !== startProvider.id) {
      ({ pick, late } = await askOn({ ...t, provider: to.id === 'claude' ? undefined : to.id, model: '' }));
    }
    p = late ? failSafePick(mode, 'The router did not answer in time, so the chat runs on the strong model.') : pick ?? failSafePick(mode, 'The router gave no answer, so the chat runs on the strong model.');
  }
  const tiers = await tierModelsFor(to, t.owner ?? null).catch(() => ({ strong: '', fast: '' }));
  const model = p.model === 'opus' ? tiers.strong : tiers.fast;
  const now = getTask(taskId);
  // The person picked a model by hand meanwhile (route cleared): theirs wins.
  if (!now || now.route?.pick !== 'pending') return;
  updateTask(taskId, { provider: to.id === 'claude' ? undefined : to.id, model, route: { pick: p.model, effort: p.effort, reason: p.reason, errors: 0, turns: 0, ...(now.route.mode ? { mode: now.route.mode } : {}) } });
  if (!now.brief) void summarize(taskId);
  activity(taskId, 'provider', pickText(to.name, model, p.reason, p.effort));
  logRoute({ task: taskId, owner: now.owner ?? null, event: 'pick', model: p.model, effort: p.effort, provider: to.id, mode, reason: p.reason, title: now.title });
}

/** A routed task on the fast model moves up to its subscription's strong model (and steps effort up) for the rest of
 *  the task. False when it is not one (or not on a subscription now). */
async function routeUp(taskId: string, why: string): Promise<boolean> {
  const t = getTask(taskId);
  const p = getProvider(t?.provider);
  if (!t || t.route?.pick !== 'sonnet' || !subscriptionOf(p, t.owner ?? null)) return false;
  const model = (await tierModelsFor(p, t.owner ?? null).catch(() => ({ strong: p.kind === 'claude' ? 'opus' : '' }))).strong;
  const now = getTask(taskId);
  if (!now || now.route?.pick !== 'sonnet' || now.provider !== t.provider) return false;
  const mode = taskRouteMode(now.route, getSettings(now.owner ?? undefined).routeMode);
  const effort = stepUpEffort(mode, now.route.effort);
  updateTask(taskId, { model, route: { ...now.route, pick: 'opus', effort, up: true, errors: 0 } });
  activity(taskId, 'provider', upText(p.name, model, why, effort));
  logRoute({ task: taskId, owner: t.owner ?? null, event: 'up', model: 'opus', effort, provider: p.id, mode, reason: why, title: t.title });
  return true;
}

/** This task's own Automatic mode (the reply box's model picker), from its next turn. Quality on a task that runs on
 *  the fast model moves it up to the strong one; an existing routed effort is clamped into the new mode's window.
 *  False: not an Automatic task. */
export async function setTaskRouteMode(taskId: string, mode: RouteMode): Promise<boolean> {
  const t = getTask(taskId);
  if (!t?.route) return false;
  if (mode === 'quality' && t.route.pick === 'sonnet') {
    updateTask(taskId, { route: { ...t.route, mode } });
    await routeUp(taskId, 'you picked Quality for this chat');
    return true;
  }
  const effort = t.route.effort ? clampEffort(mode, t.route.effort) : undefined;
  updateTask(taskId, { route: { ...t.route, mode, ...(effort ? { effort } : {}) } });
  return true;
}

/** A turn of a routed Sonnet task ended well: counts it, and after EARLY_CHECK_TURN turns a small call looks once at
 *  the conversation (is the task bigger or harder than it looked?) and moves it up to Opus when it is. */
async function routeTurnDone(taskId: string) {
  const t = getTask(taskId);
  if (!t?.route || t.route.pick !== 'sonnet') return;
  const turns = (t.route.turns ?? 0) + 1;
  const due = earlyCheckDue(t.route, turns);
  updateTask(taskId, { route: { ...t.route, turns, ...(due ? { checked: true } : {}) } });
  if (!due) return;
  const text = await within(askSmall(earlySystem, earlyPrompt(t, transcript(taskId, 14000)), t), ROUTE_TIMEOUT_MS).catch(() => '');
  const r = parseEarly(text);
  const now = getTask(taskId);
  if (!now?.route || now.route.pick !== 'sonnet') return;
  if (r.up) await routeUp(taskId, `early check: ${r.reason}`);
  else if (text) logRoute({ task: taskId, owner: now.owner ?? null, event: 'early-keep', model: 'sonnet', effort: now.route.effort, provider: now.provider || 'claude', mode: taskRouteMode(now.route, getSettings(now.owner ?? undefined).routeMode), reason: 'early check kept the fast model', title: now.title });
}

/** Counts turn errors in a row on a routed Sonnet task; two in a row move it up to Opus (the retry runs there). */
function routeErrors(taskId: string, failed: boolean) {
  const t = getTask(taskId);
  if (!t?.route || t.route.pick !== 'sonnet') return;
  const errors = failed ? (t.route.errors ?? 0) + 1 : 0;
  if (errors === (t.route.errors ?? 0)) return;
  updateTask(taskId, { route: { ...t.route, errors } });
  const why = upgradeReason({ ...t.route, errors }, { errors });
  if (why) void routeUp(taskId, why);
}

function within<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    timer.unref();
    p.then((v) => (clearTimeout(timer), resolve(v)), (e) => (clearTimeout(timer), reject(e)));
  });
}

class JudgeTimeout extends Error {}

async function judge(task: Task, kind: 'ask' | 'done' | 'stop'): Promise<Decision> {
  const n = ownerName(task);
  const situation =
    kind === 'done'
      ? `The agent called report_done (it says the work is finished; see the last [agent reports done]). "continue" sends it back to work; "escalate" shows the result to ${n}.`
      : kind === 'ask'
        ? `The agent called ask_user (it asks ${n} something; see the last [agent asks ${n}]). "answer" replies in ${n}'s place; "escalate" shows the question to ${n}.`
        : `The agent ended its turn with plain text. Plain text is a normal reply, not a missing card. "escalate" (${n} reads the text) when it answers ${n}, reports a result, or says what it needs from ${n}; "continue" only when it clearly stopped in the middle of work it can do itself (it announced a next step, asked "should I go on?", reported progress).`;
  const prompt = `Chat title: ${task.title}\nWorking folder: ${task.cwd}\n\nTask as ${n} wrote it:\n${task.prompt}\n\nConversation so far (oldest first, long parts cut):\n${transcript(task.id)}\n\nNow: ${situation}\nDecide. Reply with the JSON object only.`;
  let text = '';
  const abort = new AbortController();
  judging.get(task.id)?.abort.abort();
  judging.set(task.id, { abort, kind });
  let timer: NodeJS.Timeout | undefined;
  // Also when the provider ignores the abort (a hung SSH spawn, a stuck process): the race ends the wait.
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new JudgeTimeout()); // first: the abort below also ends the race through `stopped`
      abort.abort();
    }, JUDGE_TIMEOUT_MS);
    timer.unref();
  });
  const stopped = new Promise<never>((_, reject) => abort.signal.addEventListener('abort', () => reject(abort.signal.reason), { once: true }));
  stopped.catch(() => {});
  try {
    text = await Promise.race([oneShot(task, { system: orchestratorSystem(n), prompt, readFiles: true, maxTurns: 10, abort, model: judgeModel(providerOf(task).kind, task.model, providerOf(task).kind === 'claude' ? '' : (await tierModelsFor(providerOf(task), task.owner ?? null).catch(() => ({ fast: '' }))).fast) }), timedOut, stopped]);
  } catch (err) {
    if (err instanceof JudgeTimeout) return { action: 'escalate', message: '', reason: `The orchestrator did not decide within ${Math.round(JUDGE_TIMEOUT_MS / 1000)} s, so the chat waits for you.` };
    if (abort.signal.aborted) return { action: 'escalate', message: '', reason: 'Stopped while the orchestrator was deciding.' };
    return { action: 'escalate', message: '', reason: `Orchestrator failed: ${err instanceof Error ? err.message : String(err)}` };
  } finally {
    clearTimeout(timer);
    if (judging.get(task.id)?.abort === abort) judging.delete(task.id);
  }
  return parseDecision(text);
}

const briefing = new Set<string>();

/** The language a task's name and summary are written in: the app's language when the person turned on "Task names in
 *  the app's language", else none (the task's own language). */
function nameLanguage(task: Task): string | undefined {
  const s = getSettings(task.owner ?? null);
  return s.namesInAppLanguage ? (s.language === 'de' ? 'German' : 'English') : undefined;
}

/**
 * Writes a one-sentence summary of the task (task.brief) and, like Claude Code's session titles, a short title with a
 * small model, in one call. The title replaces only the automatic one (the start of the text, `mayRetitle`): a title the
 * person, the agent or a to-do gave meanwhile stays. `force` (the task action `retitle`): both again, over any title.
 */
export async function summarize(taskId: string, o: { force?: boolean } = {}) {
  const task = getTask(taskId);
  if (!task || (task.brief && !o.force) || briefing.has(taskId)) return;
  briefing.add(taskId);
  const prompt = briefTitlePrompt(ownerName(task), task.prompt, nameLanguage(task));
  const ask = (t: Task) => oneShot(t, { system: BRIEF_TITLE_SYSTEM, prompt, small: true, maxTurns: 1 }).catch(() => '');
  let parsed = { title: '', brief: '' };
  try {
    // A new Automatic task starts on Claude as a placeholder while routeStart picks its subscription. When Claude has
    // no ready account on this server (all limited or none configured), skip straight to a ready subscription.
    const skipFirst = isServer() && getProvider(task.provider).kind === 'claude' && !claudeReadyFor(task.owner ?? null) && !task.incognito;
    if (!skipFirst) parsed = parseBriefTitle(await ask(task));
    if (!parsed.title && !parsed.brief) {
      const cur = getTask(taskId);
      const moved = !!cur && cur.provider !== task.provider;
      if (moved) parsed = parseBriefTitle(await ask(cur));
      if (!parsed.title && !parsed.brief && cur && !cur.incognito) {
        const tried = cur.provider || 'claude';
        const alt = await pickSubscription(cur, skipFirst && !moved ? null : tried);
        if (alt && (!moved || alt.id !== tried)) {
          const model = alt.kind === 'claude' ? 'haiku' : (await tierModelsFor(alt, cur.owner ?? null).catch(() => ({ fast: '' }))).fast || alt.models[0] || '';
          parsed = parseBriefTitle(await ask({ ...cur, provider: alt.id === 'claude' ? undefined : alt.id, model }));
        }
      }
    }
  } finally {
    briefing.delete(taskId);
  }
  const { title, brief } = parsed;
  const now = getTask(taskId);
  if (!now) return;
  const retitle = title && title !== now.title && (o.force || mayRetitle(now));
  if (brief || retitle) updateTask(taskId, { ...(brief ? { brief } : {}), ...(retitle ? { title } : {}) });
}

/** Renames a task that waits in Later to why it waits (remindTask in routes/tasks.ts), with an activity row. */
export function renameForLater(taskId: string, title: string) {
  const t = getTask(taskId);
  const clean = title.trim().replace(/\s+/g, ' ').slice(0, 90);
  if (!t || !clean || clean === t.title) return;
  updateTask(taskId, { title: clean });
  activity(taskId, 'rename', `Renamed for Later: “${clean}”`);
}

const laterTitling = new Set<string>();

/**
 * A reminder without a title of its own (the person's quick pick, an agent's remind without `title`): a small model
 * reads the chat and writes why the task comes back, so the Later list shows reasons, not the first prompt. Keeps the
 * title when it already says that, and leaves it alone when the person renamed or the reminder ended meanwhile.
 */
export async function laterTitle(taskId: string, reply?: string) {
  const task = getTask(taskId);
  if (!task || laterTitling.has(taskId) || task.incognito) return;
  laterTitling.add(taskId);
  const before = task.title;
  let text = '';
  try {
    text = await oneShot(task, {
      system: 'You write short titles for chats in a list of agent chats. Reply with the title only.',
      prompt: `${ownerName(task)} set this chat aside for later (a reminder). In the Later list its title must say why to look at it again: what is still open or what we wait for, not what the chat was about at the start.\n\nCurrent title: ${before}\n${reply ? `What the agent will do when the reminder is due: ${reply}\n` : ''}\nConversation (oldest first, long parts cut):\n${transcript(taskId, 8000)}\n\nWrite the title: 3-5 words, at most 38 characters (it must fit the sidebar in one line), in the language ${ownerName(task)} writes in, no quotes, no date. If the current title already says why, repeat it unchanged.`,
      small: true,
      maxTurns: 1,
    });
  } catch {
    return; // No new title: it keeps the old one.
  } finally {
    laterTitling.delete(taskId);
  }
  const title = text.trim().split('\n')[0].replace(/^["'“„]+|["'”“]+$/g, '').trim();
  const now = getTask(taskId);
  if (!title || title.length > 90 || !now?.remindAt || now.title !== before) return;
  renameForLater(taskId, title);
}

/** The "Stopped" row, naming who stopped the task when it was not its own person. */
function stoppedRow(taskId: string) {
  const by = stoppedBy.get(taskId);
  stoppedBy.delete(taskId);
  activity(taskId, 'stop', 'Stopped', { by });
}

export function stop(taskId: string, by?: ActBy) {
  dropHeld(taskId);
  // Messages the agent has not read stay "Queued" (Task.unread, #3032): the next message or Resume hands them to the
  // agent first; Cancel and Send now work on them as on every held message.
  const after = queuedAfter.get(taskId) ?? [];
  queuedAfter.delete(taskId);
  if (by) stoppedBy.set(taskId, by);
  else stoppedBy.delete(taskId);
  // After a turn the orchestrator may be deciding (no run then): the stop ends it and afterTurn respects it.
  stoppedAt.set(taskId, Date.now());
  stopCount.set(taskId, (stopCount.get(taskId) ?? 0) + 1);
  // A voice message still transcribing (#1301): its transcription ends now (the engine stops, as with Cancel), and
  // `send` hands it to no session (stoppedSince); the bubble says Stopped and offers Transcribe again.
  for (const e of getEvents(taskId)) if (e.kind === 'user' && e.voice?.state === 'pending') cancelVoice(e.voice.id, STOPPED);
  const retry = crashTimers.get(taskId);
  if (retry) {
    clearTimeout(retry);
    crashTimers.delete(taskId);
  }
  crashTries.delete(taskId);
  const activeJudge = judging.get(taskId);
  activeJudge?.abort.abort();
  if (draining && (getTask(taskId)?.busy || getTask(taskId)?.judgingStop || activeJudge?.kind === 'stop')) return stopInDrain(taskId, after);
  if (getTask(taskId)?.judgingStop) updateTask(taskId, { judgingStop: null });
  const run = running.get(taskId);
  if (!run) {
    keepUnread(taskId, after);
    // Also stop a task waiting on a crash-retry countdown or a disconnected Mac (no active run).
    if (!judging.has(taskId) && getTask(taskId)?.status === 'working') {
      stoppedRow(taskId);
      updateTask(taskId, { status: 'input', pending: 'stopped', macWait: null });
    }
    return;
  }
  // A second Stop: the turn is shutting down already; messages sent after the first Stop still start the next turn.
  if (isStopped(run)) return;
  // The turn's own first message is the turn's, not a queued one: it is not sent again.
  keepUnread(taskId, [...after, ...run.inbox.left(run.firstUuid ?? undefined)]);
  run.inbox.unread.clear();
  run.inbox.late.length = 0;
  run.inbox.held.length = 0;
  // A stopped turn takes no new messages: from now on they go to `late` and start the next turn (settleTurn).
  run.inbox.close();
  run.sendNow = false;
  run.onStep = undefined;
  run.abort.abort();
  // Multiplayer: the session runs as another user; only the wrapper can end its unit (also its children).
  if (run.unit) stopRunAs(run.unit).catch(() => {});
}

// ---- Rewind, fork, cancel a queued message (the message actions of Claude Code) ----

type UserEv = Extract<ChatEvent, { kind: 'user' }>;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Tasks in a rewind: new turns wait until it is over (two processes on one session, or files changing under a turn). */
const rewinding = new Map<string, Promise<unknown>>();
/** When a task was last rewound: an orchestrator decision from before it is dropped. */
const rewoundAt = new Map<string, number>();
async function untilRewound(taskId: string) {
  for (let p = rewinding.get(taskId); p; p = rewinding.get(taskId)) await p.catch(() => {});
}

/** A user message the person can go back to. Claude Code uses file + conversation checkpoints; Codex uses thread
 *  revert when available; Antigravity, ACP and Loop rewind conversation history by resetting the session with a handover.
 *  The code of every engine but Claude Code comes back from Taskdesk's git snapshot (gitsnap.ts, snapshotBefore). */
function rewindable(task: Task, eventId: string): UserEv {
  const ev = getEvents(task.id).find((e) => e.id === eventId);
  if (!ev || ev.kind !== 'user' || ev.hidden || ev.queued) throw new Error('Taskdesk cannot go back to this message (the agent has not read it yet).');
  const engine = engineOf(getProvider(task.provider));
  if (engine === 'claude') {
    if (!ev.uuid) throw new Error('Taskdesk cannot go back to this message (it is from before Taskdesk kept checkpoints, or the agent has not read it yet).');
    if (!task.sessionId || (ev.sessionId && ev.sessionId !== task.sessionId)) throw new Error('This message is from an earlier session of this chat (it moved to another place or model), so Taskdesk cannot go back to it.');
  } else if (engine === 'codex' && ev.codexPosition?.turnId) {
    if (!task.sessionId || (ev.codexPosition.threadId && ev.codexPosition.threadId !== task.sessionId)) throw new Error('This message is from an earlier session of this chat (it moved to another place or model), so Taskdesk cannot go back to it.');
  }
  return ev;
}

/** Runs `fn` with the task's session open but idle (no prompt): for control requests such as rewindFiles. */
async function withSession<T>(task: Task, fn: (q: ReturnType<typeof query>) => Promise<T>): Promise<T> {
  if (!task.sessionId) throw new Error('The session has not started yet.');
  const provider = providerOf(task);
  const noRewind = unsupported(engineOf(provider), 'rewind', provider.name);
  if (noRewind) throw new Error(noRewind);
  // On another place the session and its checkpoints are in the mirror there: Claude Code runs there, as for a turn.
  const place = placeOf(task);
  const remote = isRemote(place);
  // The person's own Mac: the session runs there through the Mac channel, as for a turn.
  const onMac = isMacPlace(place);
  const owner = isMultiplayer() ? taskOwner(task) : null;
  const login = provider.kind === 'claude' ? await turnLogin(owner, task) : { env: {}, account: null };
  const own = sessionOn(provider, task.model, owner, place);
  if (own) Object.assign(login.env, own.secrets);
  const incog = !!task.incognito;
  const spawner = owner && !onMac ? await ownerSpawner(owner, task.id, incog ? INCOGNITO_HOME : task.cwd, login.env, undefined, `${unitForTask(task.id)}-ctl`, incog ? boxFor(task.id) : undefined) : null;
  const cwd = incog ? INCOGNITO_HOME : remote ? await remoteCwd(place, task.cwd) : onMac ? macCwd(owner?.id ?? null, task.cwd) : task.cwd;
  const secrets: PlaceSecrets = remote ? { claude: provider.kind !== 'claude' ? null : isServer() ? (login.env.CLAUDE_CODE_OAUTH_TOKEN ?? null) : await placeClaudeToken(), gh: null, api: login.env.ANTHROPIC_API_KEY ?? null } : { claude: null, gh: null };
  const settings = own ? own.settings : claudeSettings(provider);
  const inbox = new Inbox();
  const q = query({
    prompt: inbox,
    options: {
      cwd,
      model: task.model,
      resume: task.sessionId,
      enableFileCheckpointing: true,
      pathToClaudeCodeExecutable: claudeBin(),
      permissionMode: 'bypassPermissions',
      allowDangerouslySkipPermissions: true,
      settingSources: [],
      strictMcpConfig: true,
      mcpServers: {},
      env: { ...(owner ? sdkEnv() : providerEnv(provider, task.model, login.env)), ...taskCompactEnv(windowOf(task)), TASKDESK_TASK: task.id, TASKDESK_TASK_KEY: mcpTokenFor(task.id), ...botLevelEnv(task), ...sessionZoneEnv(task) },
      ...(settings ? { settings } : {}),
      ...(remote ? { spawnClaudeCodeProcess: remoteSpawner(place, cwd, secrets, (d) => /error/i.test(d) && console.error(`[${task.id}@${place.id}] ${d.trim()}`)) } : {}),
      ...(onMac ? { spawnClaudeCodeProcess: macSpawner(owner?.id ?? null, task.id, cwd, provider.kind === 'claude' ? (login.env.CLAUDE_CODE_OAUTH_TOKEN ?? null) : null, login.env.ANTHROPIC_API_KEY ?? null) } : {}),
      ...(spawner ? { spawnClaudeCodeProcess: spawner.spawn } : {}),
    },
  });
  const drained = (async () => {
    for await (const _ of q as AsyncIterable<SDKMessage>);
  })().catch(() => {});
  try {
    return await fn(q);
  } finally {
    inbox.close();
    await Promise.race([drained, wait(10_000)]);
    q.close();
  }
}

/** The parent of a person's message as Claude Code wrote it in the session file, where the session runs. undefined:
 *  not found (the file or the place is not reachable, or the entry is not there). Never null (a chain start): the
 *  caller then keeps what it noted, which knows about compactions. */
async function parentFromSessionFile(task: Task, place: Place, ev: UserEv): Promise<string | undefined> {
  const needle = ev.uuid ? uuidNeedle(ev.uuid) : null;
  const remote = isRemote(place);
  const script = needle ? sessionGrepScript(task.sessionId!, needle, remote ? placeConfigDir(MIRROR) : CONFIG_DIR) : null;
  if (!script) return undefined;
  let out = '';
  if (remote) out = (await sshRun(place, script, 20_000).catch(() => null))?.out ?? '';
  else if (isMacPlace(place)) {
    const person = isMultiplayer() ? (taskOwner(task)?.id ?? null) : null;
    const r = await execOnMac(person, { script, cwd: '~', taskId: task.id, label: 'find the rewind point', timeoutMs: 20_000, maxBytes: 8 << 20 }).catch(() => null);
    out = r?.out.toString('utf8') ?? '';
  } else out = await readSessionFile(task, script, 'taskdesk-rewind');
  return chainParent(out, ev.uuid!) ?? undefined;
}

/** The entry before a message in the session, from the session file (it is the truth: a stopped turn, a compaction
 *  or a message folded into a running turn all show there); what the chat event recorded only when the file cannot be
 *  read. null: the message started the session. undefined: not known. */
async function parentOf(task: Task, ev: UserEv): Promise<string | null | undefined> {
  if (!task.sessionId) return ev.parentUuid;
  const place = getPlace(task.place);
  // Where the session file is not the service's to read with the SDK (a shared server: the person's home; another
  // place; the person's computer), read the entry from the file where the session runs. The parent noted from the
  // stream is only the fallback: it can name an entry Claude Code never wrote (after a stopped turn), and resuming at
  // it fails with "No message found with message.uuid".
  if (isMultiplayer() || isRemote(place) || isMacPlace(place)) {
    const fromFile = await parentFromSessionFile(task, place, ev);
    return fromFile ?? ev.parentUuid;
  }
  const msgs = await getSessionMessages(task.sessionId!, { dir: task.cwd }).catch(() => null);
  if (!msgs) return ev.parentUuid;
  const i = msgs.findIndex((m) => m.uuid === ev.uuid);
  if (i > 0) return msgs[i - 1].uuid;
  if (i < 0) return undefined;
  // First in the file: the start of the session only when no earlier message of the person went into it (else a
  // compaction cut the file's view).
  const earlier = getEvents(task.id).filter((e): e is UserEv => e.kind === 'user' && !!e.uuid && e.at < ev.at && (!e.sessionId || e.sessionId === task.sessionId));
  return earlier.length ? undefined : null;
}

export type FilesPreview = { canRewind: boolean; error?: string; filesChanged?: string[]; insertions?: number; deletions?: number };
export type RewindPreview = { files: FilesPreview; conversation: { ok: boolean; error?: string; later: number } };

/** Engines without file checkpoints of their own (all but Claude Code): a git snapshot of the task's checkout before
 *  the turn its messages start (gitsnap.ts), so a rewind can restore the code there too. Only on this machine (the
 *  checkout of another place or the person's computer is not here); a folder that is not in git gets none. */
async function snapshotBefore(task: Task, place: Place, engine: Engine, evIds: string[]): Promise<string | undefined> {
  if (engine === 'claude' || task.incognito || isRemote(place) || isMacPlace(place)) return;
  const ids = new Set(evIds);
  const mine = getEvents(task.id).filter((e) => e.kind === 'user' && ids.has(e.id));
  if (!mine.length) return;
  const snap = parseSnapshot(await readSessionFile(task, snapshotScript(task.cwd, task.id), 'taskdesk-snapshot'));
  if (snap) for (const e of mine) patchEvent(task.id, e.id, { snapshot: snap });
  return snap?.commit;
}

/** Codex's file changes get their "+N −M" from git (its items name only the paths; editstats.ts): one after the other,
 *  each against the tree the one before left (the first against the turn's snapshot, else HEAD). Only where the
 *  checkout is on this machine (as snapshots); a folder outside git gets no counts. */
function codexChangeCounts(task: Task, run: Run) {
  return (evId: string, paths: string[]) => {
    const place = placeOf(task);
    if (!paths.length || isRemote(place) || isMacPlace(place)) return;
    run.diffChain = (run.diffChain ?? Promise.resolve())
      .then(async () => {
        const st = codexChangeStats(await readSessionFile(task, changeStatsScript(task.cwd, run.diffBase ?? 'HEAD', paths), 'taskdesk-diff'));
        if (!st) return;
        if (st.tree) run.diffBase = st.tree;
        patchEvent(task.id, evId, { added: st.added, removed: st.removed });
      })
      .catch(() => {});
  };
}

/** The code of a message's snapshot: what would change (`dry`), or restored. */
async function snapshotRestore(task: Task, ev: UserEv, dry: boolean): Promise<FilesPreview> {
  const provider = providerOf(task);
  if (!ev.snapshot) return { canRewind: false, error: `There is no snapshot of the code for this message (the folder is not in git, it ran on another place, or it is from before ${provider.name} chats kept them), so only the conversation can go back.` };
  const place = placeOf(task);
  if (isRemote(place) || isMacPlace(place)) return { canRewind: false, error: 'The snapshot of the code is on this machine, but the chat now runs on another place.' };
  return parseRestore(await readSessionFile(task, restoreScript(ev.snapshot.top, ev.snapshot.commit, dry, task.cwd), dry ? 'taskdesk-rewind-preview' : 'taskdesk-rewind'));
}

/** What going back to a message would do: the files that would change, and whether the conversation can go back. */
export async function rewindPreview(taskId: string, eventId: string): Promise<RewindPreview> {
  const task = getTask(taskId);
  if (!task) throw new Error('No such chat.');
  const ev = rewindable(task, eventId);
  const list = getEvents(taskId);
  const later = list.length - list.findIndex((e) => e.id === eventId);
  const provider = getProvider(task.provider);
  const engine = engineOf(provider);
  if (engine !== 'claude') return { files: await snapshotRestore(task, ev, true), conversation: { ok: true, later } };
  let files: FilesPreview;
  try {
    const live = running.get(taskId)?.q;
    files = live ? await live.rewindFiles(ev.uuid!, { dryRun: true }) : await withSession(task, (q) => q.rewindFiles(ev.uuid!, { dryRun: true }));
  } catch (e) {
    files = { canRewind: false, error: e instanceof Error ? e.message : String(e) };
  }
  const parent = await parentOf(task, ev);
  const conversation = parent === undefined ? { ok: false, error: 'Taskdesk does not know where this message sits in the session.', later } : { ok: true, later };
  return { files, conversation };
}

/**
 * Go back to before a message of the person: restore the code (the files the agent changed since then), the
 * conversation (the agent forgets the message and everything after it; the chat hides it), or both. A running turn
 * stops first. Returns the message text, so the person can edit it and send it again.
 */
export async function rewind(taskId: string, eventId: string, opts: { code: boolean; conversation: boolean }) {
  if (rewinding.has(taskId)) throw new Error('A rewind of this chat is already running.');
  const p = doRewind(taskId, eventId, opts);
  rewinding.set(taskId, p);
  try {
    return await p;
  } finally {
    rewinding.delete(taskId);
    rewoundAt.set(taskId, Date.now());
  }
}

async function doRewind(taskId: string, eventId: string, opts: { code: boolean; conversation: boolean }) {
  let task = getTask(taskId);
  if (!task) throw new Error('No such chat.');
  const ev = rewindable(task, eventId);
  if (!opts.code && !opts.conversation) throw new Error('Nothing to restore.');
  const provider = getProvider(task.provider);
  const engine = engineOf(provider);
  if (engine !== 'claude') {
    if (opts.code) {
      const dry = await snapshotRestore(task, ev, true);
      if (!dry.canRewind) throw new Error(dry.error ?? 'There is no snapshot of the code for this message.');
    }
    if (running.has(taskId)) {
      stop(taskId);
      for (let i = 0; i < 150 && running.has(taskId); i++) await wait(100);
      if (running.has(taskId)) throw new Error('The agent did not stop. Try again.');
      task = getTask(taskId)!;
    }
    // The code first (gitsnap.ts), after the agent stopped, so no turn writes files meanwhile.
    let files: FilesPreview | null = null;
    if (opts.code) {
      files = await snapshotRestore(task, ev, false);
      if (!files.canRewind) throw new Error(files.error ?? 'Taskdesk could not restore the code.');
    }
    const n = files?.filesChanged?.length ?? 0;
    const code = files ? (n ? `restored ${n} ${n === 1 ? 'file' : 'files'} (+${files.insertions ?? 0} −${files.deletions ?? 0})` : 'no file changed since then') : '';
    const first = ev.text.split('\n')[0].slice(0, 80);
    if (!opts.conversation) {
      addEvent(taskId, { kind: 'status', text: `Restored the code to before “${first}”: ${code}. The conversation stays.` });
      updateTask(taskId, { status: 'input', pending: 'reply', autoTurns: 0 });
      return { text: ev.text, files };
    }
    const point = engine === 'codex' ? codexRewindPoint(ev.codexPosition, task.sessionId) : null;
    if (point) {
      const child = await codexAppServer(task, provider, 'rewind');
      if (!child || !await revertCodexThread(child, point.threadId, point.beforeTurnId)) {
        throw new Error('Codex could not rewind its conversation.');
      }
      const list = getEvents(taskId);
      for (const later of list.slice(list.findIndex((e) => e.id === eventId))) patchEvent(taskId, later.id, { hidden: 'rewound' });
      updateTask(taskId, { reportedContext: undefined, status: 'input', pending: 'reply', autoTurns: 0 });
      addEvent(taskId, { kind: 'status', text: `Rewound the Codex conversation${code ? `; ${code}` : ''}.` });
      await refreshCodexContext(task, provider);
      return { text: ev.text, files };
    }
    // Antigravity, ACP, Loop, or a Codex message without a native turn checkpoint: hide the rewound messages and
    // reset the session so the next turn starts cleanly with a handover of the conversation before this message.
    const list = getEvents(taskId);
    const from = list.findIndex((e) => e.id === eventId);
    if (from >= 0) for (const later of list.slice(from)) patchEvent(taskId, later.id, { hidden: 'rewound' });
    updateTask(taskId, { sessionId: null, sessionProvider: null, lostSession: true, reportedContext: undefined, contextUsed: undefined, status: 'input', pending: 'reply', autoTurns: 0 });
    addEvent(taskId, { kind: 'status', text: `Rewound to before “${first}”; ${code || 'the code stays as it is'}.` });
    return { text: ev.text, files };
  }
  const parent = opts.conversation ? await parentOf(task, ev) : null;
  if (opts.conversation && parent === undefined) throw new Error('Taskdesk does not know where this message sits in the session, so it cannot rewind the conversation. Restoring the code still works.');
  if (running.has(taskId)) {
    stop(taskId);
    for (let i = 0; i < 150 && running.has(taskId); i++) await wait(100);
    if (running.has(taskId)) throw new Error('The agent did not stop. Try again.');
    task = getTask(taskId)!;
  }
  // What leaves the chat: the message (and the messages sent with it as one) and everything after it, as it is now.
  const list = getEvents(taskId);
  const from = list.findIndex((x) => x.kind === 'user' && (x.id === eventId || x.uuid === ev.uuid));
  const hide = from < 0 ? [] : list.slice(from).map((x) => x.id);
  let files: FilesPreview | null = null;
  if (opts.code) {
    files = await withSession(task, async (q) => {
      const dry = await q.rewindFiles(ev.uuid!, { dryRun: true });
      if (!dry.canRewind) return dry;
      const real = await q.rewindFiles(ev.uuid!);
      return real.canRewind ? dry : real;
    });
    if (!files.canRewind) throw new Error(files.error ?? 'There is no checkpoint for this message, so the code stays as it is.');
  }
  if (opts.conversation) {
    for (const id of hide) patchEvent(taskId, id, { hidden: 'rewound' });
    updateTask(taskId, parent ? { resumeAt: parent, lastUuid: parent } : { sessionId: null, resumeAt: null, lastUuid: null });
  }
  const n = files?.filesChanged?.length ?? 0;
  const code = opts.code ? (n ? `restored ${n} ${n === 1 ? 'file' : 'files'} (+${files?.insertions ?? 0} −${files?.deletions ?? 0})` : 'no file changed since then') : '';
  const first = ev.text.split('\n')[0].slice(0, 80);
  const text = opts.conversation
    ? `Rewound to before “${first}”${code ? `; ${code}` : '; the code stays as it is'}.`
    : `Restored the code to before “${first}”: ${code}. The conversation stays.`;
  addEvent(taskId, { kind: 'status', text });
  updateTask(taskId, { status: 'input', pending: 'reply', autoTurns: 0 });
  return { text: ev.text, files };
}

/** The session of a fork that starts at a message: a copy of the conversation before it (local sessions only). null:
 *  a fresh session (the message was the first one, or the session file is not on this machine). */
export async function forkAt(taskId: string, eventId: string): Promise<{ sessionId: string | null; lastUuid: string | null }> {
  const task = getTask(taskId);
  if (!task) throw new Error('No such chat.');
  const ev = getEvents(taskId).find((e) => e.id === eventId);
  if (!ev || ev.kind !== 'user') throw new Error('No such message.');
  const provider = getProvider(task.provider);
  if (engineOf(provider) === 'codex') {
    const parent = ev.codexPosition;
    if (!parent?.parentId || parent.threadId !== task.sessionId || isRemote(getPlace(task.place)) || isMacPlace(getPlace(task.place))) {
      return { sessionId: null, lastUuid: null };
    }
    try {
      const child = await codexAppServer(task, provider, 'fork');
      const sessionId = child && await forkCodexThread(child, parent.threadId, parent.parentId);
      return { sessionId: sessionId ?? null, lastUuid: null };
    } catch {
      return { sessionId: null, lastUuid: null };
    }
  }
  if (engineOf(provider) === 'loop') {
    if (!task.sessionId?.startsWith('loop-')) return { sessionId: null, lastUuid: null };
    const src = path.join(DATA_DIR, 'loop', `${task.sessionId}.json`);
    if (!fs.existsSync(src)) return { sessionId: null, lastUuid: null };
    try {
      const newId = `loop-${randomUUID()}`;
      const data = JSON.parse(fs.readFileSync(src, 'utf8')) as { id?: string; messages?: { role?: string; content?: string }[] };
      const msgs = Array.isArray(data.messages) ? data.messages : [];
      // Cut at the chosen message, so the fork starts before it (the route already copied the chat). The message is
      // found by its place among the person's messages, not by its text: ``same'' twice would cut at the first one.
      const people = getEvents(task.id).filter((e): e is Extract<ChatEvent, { kind: 'user' }> => e.kind === 'user');
      const place = people.findIndex((e) => e.id === ev.id);
      // Which of the identical texts this message is (the 1st, 2nd…): the cut lands on that one in the session, or
      // before nothing when it is not there, so a later message's text never leaks into the fork.
      const ord = place < 0 ? -1 : people.slice(0, place + 1).filter((e) => e.text === ev.text).length;
      let seen = 0;
      const cutAt = msgs.findIndex((m) => m.role === 'user' && typeof m.content === 'string' && m.content.includes(ev.text.trim()) && ++seen === ord);
      const kept = cutAt < 0 ? [] : msgs.slice(0, cutAt);
      // Nothing before this message is in the session (a compaction, a rewind or a move put it into a summary or a
      // handover): no session, so the route hands the history over.
      if (!kept.length && people.slice(0, place).some((e) => !e.hidden)) return { sessionId: null, lastUuid: null };
      fs.writeFileSync(path.join(DATA_DIR, 'loop', `${newId}.json`), JSON.stringify({ ...data, id: newId, messages: kept, updatedAt: Date.now() }), { mode: 0o600 });
      return { sessionId: newId, lastUuid: null };
    } catch {
      return { sessionId: null, lastUuid: null };
    }
  }
  if (!ev.uuid || !task.sessionId || (ev.sessionId && ev.sessionId !== task.sessionId) || isMultiplayer() || isRemote(getPlace(task.place)) || isMacPlace(getPlace(task.place)) || !can(engineOf(getProvider(task.provider)), 'forkSession')) return { sessionId: null, lastUuid: null };
  const parent = await parentOf(task, ev);
  if (!parent) return { sessionId: null, lastUuid: null };
  try {
    const forked = await forkSession(task.sessionId, { dir: task.cwd, upToMessageId: parent, title: `Taskdesk: ${task.title} (fork)` });
    const msgs = await getSessionMessages(forked.sessionId, { dir: task.cwd }).catch(() => []);
    return { sessionId: forked.sessionId, lastUuid: msgs[msgs.length - 1]?.uuid ?? null };
  } catch (e) {
    console.error(`[${taskId}] fork failed: ${e instanceof Error ? e.message : String(e)}`);
    return { sessionId: null, lastUuid: null };
  }
}

/** The conversation of a task as a handover note for a new session (a fork without a session copy). */
export const handoverNote = (taskId: string, from: string) =>
  buildHandover(taskId, `this chat is a fork of the chat “${from}”. This is a new session.`, '', { maxChars: 12000 }).trimEnd();

/** Cancels a message the person sent while the agent worked and that it has not read yet. */
export async function cancelQueued(taskId: string, eventId: string) {
  const ev = getEvents(taskId).find((e) => e.id === eventId);
  if (!ev || ev.kind !== 'user' || !ev.queued) throw new Error('The agent already read this message.');
  // Held for the next turn (Task.unread; a turn that does not read them, like a slash command, may run meanwhile).
  const unread = getTask(taskId)?.unread ?? [];
  if (unread.some((p) => p.evIds.includes(eventId))) {
    updateTask(taskId, { unread: unread.filter((p) => !p.evIds.includes(eventId)) });
    patchEvent(taskId, eventId, { hidden: 'cancelled', queued: false });
    return;
  }
  const run = running.get(taskId);
  let ok = false;
  if (run) {
    const late = run.inbox.late.findIndex((p) => p.evIds.includes(eventId));
    const held = run.inbox.held.findIndex((p) => p.evIds.includes(eventId));
    if (late >= 0) {
      run.inbox.late.splice(late, 1);
      ok = true;
    } else if (held >= 0) {
      run.inbox.held.splice(held, 1);
      ok = true;
    } else if (ev.uuid && run.inbox.unpush(ev.uuid)) ok = true;
    else if (ev.uuid && run.inbox.unread.has(ev.uuid) && run.q) {
      const q = run.q as unknown as { cancelAsyncMessage(uuid: string): Promise<boolean> };
      ok = await cancelOwn(run, q, ev.uuid);
      if (ok) run.inbox.unread.delete(ev.uuid);
    }
    // The turn may have waited only for this message: it can end now.
    if (ok) closeWhenSettled(run);
  }
  if (!ok) {
    // No session holds it (it ended, or the service restarted): nothing will read it any more.
    if (!run) ok = true;
    else throw new Error('The agent already read this message.');
  }
  patchEvent(taskId, eventId, { hidden: 'cancelled', queued: false });
}

/** "Send now" for a queued message: the agent stops its current step (a long command, a wait) and reads that message
 *  (and the ones queued before it, in their order) at once, as the next turn of the same session. Messages queued
 *  after it stay queued: the agent reads them at its next step of that turn, as before. Works on all engines. */
export function sendNow(taskId: string, eventId: string): Promise<void> {
  // One at a time per task: two presses close together (two messages, two devices) would both see no Send now in
  // progress and stop the step twice.
  const next = (sendNowChain.get(taskId) ?? Promise.resolve()).catch(() => {}).then(() => sendNowOne(taskId, eventId));
  sendNowChain.set(taskId, next);
  next.catch(() => {}).finally(() => sendNowChain.get(taskId) === next && sendNowChain.delete(taskId));
  return next;
}
const sendNowChain = new Map<string, Promise<void>>();
/** How long a Send now waits for a session's first step before it interrupts anyway, and for the turn to end after it. */
const SEND_NOW_STEP_MS = Number(process.env.TASKDESK_SEND_NOW_STEP_MS ?? 3_000);
const SEND_NOW_END_MS = Number(process.env.TASKDESK_SEND_NOW_END_MS ?? 6_000);

/** Stops the step for a Send now. A turn that started a moment ago (often the one an earlier Send now started) has not
 *  taken a step yet: Claude Code drops an interrupt then, so it goes at the first step. When the turn still has not
 *  ended a while after the interrupt, the session is ended; its messages go on in a new one (no stop, no error). */
function interruptForSendNow(taskId: string, run: Run, q: { interrupt(): Promise<unknown> }) {
  const live = () => running.get(taskId) === run && !!run.sendNow;
  const go = () => {
    clearTimeout(early);
    if (!live()) return;
    q.interrupt().catch((e: Error) => console.error(`[${taskId}] interrupt failed: ${e.message}`));
    setTimeout(() => {
      if (!live()) return;
      console.error(`[${taskId}] send now: the turn did not end after the interrupt; ending the session`);
      run.abort.abort();
      if (run.unit) stopRunAs(run.unit).catch(() => {});
    }, SEND_NOW_END_MS).unref();
  };
  const early = setTimeout(() => {
    run.onStep = undefined;
    go();
  }, run.stepped ? 0 : SEND_NOW_STEP_MS);
  early.unref();
  if (run.stepped) return;
  run.onStep = go;
}

/** Hands the messages of a Send now to a session that is between turns: the CLI reads them at once, the held ones stay
 *  queued behind them. The Send now is over then (no interrupt, no watchdog). */
export function deliverSentNow(run: Pick<Run, 'inbox' | 'sendNow' | 'onStep'>) {
  run.sendNow = false;
  run.onStep = undefined;
  for (const p of run.inbox.late.splice(0)) run.inbox.push(p.text, p.evIds, false);
  for (const p of run.inbox.held.splice(0)) run.inbox.push(p.text, p.evIds);
}

/** How long Send now waits for Claude Code to give back a queued message. During a compaction it answers only when
 *  that is over (a minute and more), so a slow answer counts as "it has the message already". */
const SEND_NOW_CANCEL_MS = Number(process.env.TASKDESK_SEND_NOW_CANCEL_MS ?? 800);

/** Takes a pushed message back from the CLI for a Send now: true when it came back, false when the CLI has it. A late
 *  "came back" (after the wait) pushes it again, so it is never lost. */
async function takeBack(taskId: string, run: Run, q: { cancelAsyncMessage(uuid: string): Promise<boolean> }, uuid: string, p: Pushed): Promise<boolean> {
  if (run.inbox.unpush(uuid)) return true;
  const cancel = cancelOwn(run, q, uuid);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), SEND_NOW_CANCEL_MS)));
  const ok = await Promise.race([cancel, late]);
  clearTimeout(timer);
  if (ok !== null) return ok;
  void cancel.then((back) => {
    if (!back || running.get(taskId) !== run || !run.inbox.unread.has(uuid)) return;
    run.inbox.unread.delete(uuid);
    if (run.inbox.closed) run.inbox.late.push(p);
    else run.inbox.push(p.text, p.evIds);
  });
  return false;
}

/** Asks the CLI to give a message back. While it asks, the message's "cancelled" end is not read as a drop
 *  (promptDropped); once the answer is in, the caller has handled it. */
function cancelOwn(run: Pick<Run, 'cancelling'>, q: { cancelAsyncMessage(uuid: string): Promise<boolean> }, uuid: string): Promise<boolean> {
  (run.cancelling ??= new Set()).add(uuid);
  return q
    .cancelAsyncMessage(uuid)
    .catch(() => false)
    .finally(() => run.cancelling?.delete(uuid));
}

/** A message the CLI has taken but not acknowledged yet (it reads it after its current step or compaction): no longer
 *  queued for the person, so Send now, Edit and Delete go away. Its ack still records where it sits. */
function markTaken(taskId: string, p: Pushed) {
  for (const id of p.evIds) patchEvent(taskId, id, { queued: false, sendingNow: false });
}

/** There is no step to interrupt during startup. Include replies through the last selected one in
 * the opening prompt, retaining their individual events for retry if the engine never reads it. */
function openingReplies(taskId: string, run: Run, message: string, evIds: string[]) {
  const { inbox, sendAtStart } = run;
  if (!sendAtStart) return { message, evIds };
  const waiting = [...inbox.held, ...inbox.unread.values()];
  const count = waiting.findLastIndex((p) => p.evIds.some((id) => sendAtStart.has(id))) + 1;
  const now = inbox.held.splice(0, count);
  for (const [uuid, p] of inbox.unread) {
    if (now.length >= count || !inbox.unpush(uuid)) break;
    now.push(p);
  }
  if (!now.length) return { message, evIds };
  for (const p of now) markTaken(taskId, p);
  const suffix = '\n\n' + now.map((p) => p.text).join('\n\n');
  evIds = [...evIds, ...now.flatMap((p) => p.evIds)];
  const first = run.first;
  if (first) run.first = { text: first.text + suffix, evIds, keep: [...(first.keep ?? [first]), ...now] };
  return { message: message + suffix, evIds };
}

async function sendNowOne(taskId: string, eventId: string) {
  const ev = getEvents(taskId).find((e) => e.id === eventId);
  // Read already: nothing to send now, and no error either (the person's goal, the agent has it, is met).
  if (!ev || ev.kind !== 'user' || !ev.queued) return;
  if ((ev as SessionRef).sendingNow) return; // pressed twice (or on two devices): it is on its way already
  const run = running.get(taskId);
  // Held after a failed turn (Task.unread): a new turn reads every held message at once, in order; a turn that does
  // not read them (a slash command) gets them queued.
  const held = getTask(taskId)?.unread ?? [];
  if (held.some((p) => p.evIds.includes(eventId))) {
    if (run) {
      updateTask(taskId, { unread: [] });
      for (const p of held) run.inbox.push(p.text, p.evIds);
    } else if (!isPlacing(taskId)) {
      const t = getTask(taskId)!;
      patchEvent(taskId, eventId, { queued: true, sendingNow: true });
      void asPerson(t.owner ?? null, () => runTurn(t, '', ev.mode, 'person', undefined, true, undefined, [])).catch((e) => console.error(`[${taskId}] send now: ${String(e)}`));
    }
    if (!run) return;
  }
  if (!run) {
    // An orphaned `queued: true` message on an idle chat: start a turn with it right away instead of failing.
    const t = getTask(taskId);
    if (!t || t.status === 'archived') return;
    patchEvent(taskId, eventId, { queued: false, sendingNow: false });
    if (!isPlacing(taskId)) {
      void asPerson(t.owner ?? null, () => runTurn(t, ev.text, ev.mode, 'person', undefined, true, undefined, [ev.id])).catch((e) => console.error(`[${taskId}] send now: ${String(e)}`));
    }
    return;
  }
  // A stopped turn: the message starts the next turn after the "Stopped" row by itself.
  if (isStopped(run)) return;
  const inbox = run.inbox;
  const has = (p: Pushed) => p.evIds.includes(eventId);
  const mark = (ps: Pushed[]) => {
    for (const p of ps) for (const id of p.evIds) patchEvent(taskId, id, { queued: true, sendingNow: true });
  };
  const sendNowNote = () => {
    const owner = getTask(taskId);
    return `[Taskdesk: ${owner ? ownerName(owner) : 'The person'} stopped your current step to send this now. A command that was running was ended; start it again only if it is still needed. Answer this message first, in a short reply from what you know now (a question such as a status request gets its answer before any new checks), then go on.]`;
  };
  if (!run.q && !run.started && !inbox.closed && !run.firstUuid && !run.commandOnly && !run.parked && (inbox.held.some(has) || [...inbox.unread.values()].some(has))) {
    (run.sendAtStart ??= new Set()).add(eventId);
    patchEvent(taskId, eventId, { queued: true, sendingNow: true });
    return;
  }
  // Held after an earlier Send now: if the step is already stopping, promote up to this message into `late`.
  // If `!run.sendNow` (the new turn started with `held` items), move them into `late` and let the stop path below run.
  const h = inbox.held.findIndex(has);
  if (h >= 0) {
    const go = inbox.held.splice(0, h + 1);
    inbox.late.push(...go);
    mark(go);
    if (run.sendNow) return;
  }
  if (!run.q) {
    // Non-Claude engines (Codex, Antigravity, ACP, Loop): drain any unsent/unread inbox items into `inbox.late`, split
    // at this message, prepend the Send now note, and abort the current turn cleanly so `settleTurn` immediately starts
    // the next turn with these messages on the same session.
    const unsent = inbox.takeUnsent();
    if (unsent.length) inbox.late.unshift(...unsent);
    for (const [uuid, p] of [...inbox.unread]) {
      if (uuid === run.firstUuid) continue;
      inbox.unread.delete(uuid);
      inbox.late.push(p);
    }
    if (!inbox.closed) inbox.close();
    let idx = inbox.late.findIndex(has);
    if (idx < 0) {
      if (run.first?.evIds.includes(eventId)) {
        patchEvent(taskId, eventId, { queued: false, sendingNow: false });
        return;
      }
      // Orphaned `queued: true` row (e.g. from an earlier restart/race): re-enqueue and interrupt immediately.
      inbox.late.push({ text: ev.text, evIds: [ev.id] });
      idx = inbox.late.length - 1;
    }
    const first = !run.sendNow;
    const after = inbox.late.splice(idx + 1);
    if (after.length) inbox.held.unshift(...after);
    mark(inbox.late);
    if (first) {
      inbox.late[0] = { ...inbox.late[0], text: `${sendNowNote()}\n\n${inbox.late[0].text}` };
      run.sendNow = true;
      activity(taskId, 'stop', 'Sent now: the current step was stopped');
      run.abort.abort();
    }
    return;
  }
  const q = run.q as unknown as { cancelAsyncMessage(uuid: string): Promise<boolean>; interrupt(): Promise<unknown> };
  // The messages the CLI has not read yet come out of the session, in order: up to this one they go now, the
  // ones after it wait (held) and go into the next turn as queued messages.
  const list = [...inbox.unread];
  const at = list.findIndex(([, p]) => has(p));
  // Mark Sending now immediately so every device reflects the click without waiting for cancelAsyncMessage.
  if (at >= 0) {
    for (let i = 0; i <= at; i++) for (const id of list[i][1].evIds) patchEvent(taskId, id, { queued: true, sendingNow: true });
  }
  const moved: Pushed[] = [];
  const kept: Pushed[] = [];
  // All at once: during a compaction each answer waits its full time.
  const back = await Promise.all(list.map(([uuid, p]) => takeBack(taskId, run, q, uuid, p)));
  for (const [i, [uuid, p]] of list.entries()) {
    const ok = back[i];
    if (!ok) {
      // The CLI has it already (read, or held through a compaction): it no longer waits in the queue. One the SDK still
      // holds (Claude Code has not answered `initialize`) stays queued: it goes in once Claude Code is up.
      if (at < 0 || i <= at) {
        if (inbox.heldBySdk(uuid, run.relay)) for (const id of p.evIds) patchEvent(taskId, id, { queued: true, sendingNow: false });
        else markTaken(taskId, p);
      }
      continue;
    }
    inbox.unread.delete(uuid);
    (h >= 0 ? false : at < 0 || i <= at ? true : false) ? moved.push(p) : kept.push(p);
  }
  // After an earlier Send now `late` holds what goes now already (older); else what came after the inbox closed (newer).
  const first = !run.sendNow;
  if (first) inbox.late.unshift(...moved);
  else inbox.late.push(...moved);
  inbox.held.push(...kept);
  if (!inbox.late.some(has)) {
    // If the message was never in `unread` or `late` (orphaned `queued: true` row), either clear it if it's already
    // the active turn's prompt, or re-enqueue it into `late` and interrupt immediately.
    if (at < 0) {
      if (run.first?.evIds.includes(eventId)) {
        patchEvent(taskId, eventId, { queued: false, sendingNow: false });
        if (!inbox.late.length) for (const p of inbox.held.splice(0)) inbox.push(p.text, p.evIds);
        return;
      }
      inbox.late.push({ text: ev.text, evIds: [ev.id] });
    } else {
      // Nothing of it left to send now (CLI already took it): put the others back as they were.
      if (!inbox.late.length) for (const p of inbox.held.splice(0)) inbox.push(p.text, p.evIds);
      return;
    }
  }
  // Still unread until the next turn starts, but on its way: the clients show "Sending now…" instead of Send now / Cancel.
  mark(inbox.late);
  if (first) {
    inbox.late[0] = { ...inbox.late[0], text: `${sendNowNote()}\n\n${inbox.late[0].text}` };
  }
  if (run.idle) {
    // Between turns (only waiting for background agents): no step to stop; the CLI reads them at once.
    deliverSentNow(run);
    return;
  }
  if (!first) return; // the step is stopping already
  run.sendNow = true;
  activity(taskId, 'stop', 'Sent now: the current step was stopped');
  interruptForSendNow(taskId, run, q);
}

export function isRunning(taskId: string) {
  return running.has(taskId);
}

/** ask_user: the turn's person's question has no answer in the chat yet (asks.ts cardBeforeAnswer). True once per
 *  turn, so a card the agent really needs goes up on its second try. */
export function askBeforeAnswer(taskId: string): boolean {
  const run = running.get(taskId);
  if (!run?.asked || run.answerFirst || !run.askedIds?.length) return false;
  if (!cardBeforeAnswer(getEvents(taskId), run.askedIds)) return false;
  run.answerFirst = true;
  return true;
}

/** ask_user / report_done: nothing the agent wrote reached the person in this turn (asks.ts cardWithoutText), so the
 *  tool's answer asks for a closing text that holds it. Not for scheduled runs or the messenger chat: their text rules
 *  differ. */
export function cardNeedsText(taskId: string): boolean {
  const run = running.get(taskId);
  const task = getTask(taskId);
  if (!run || !task || run.fresh || task.freshRun || isChat(task)) return false;
  return cardWithoutText(getEvents(taskId));
}

/** report_done in a question-only turn ("question only", mode wait) on a task whose done card stands (#1181): the
 *  answer is the chat text and the done card from before shows again under it (settleTurn, `asks`), so a new done card
 *  would only say the answer a second time. 'no-answer': nothing in the chat yet (the agent writes the answer first);
 *  'keep': no new card. Its summary and the answer count as said: a message after it that repeats them stays out. */
export function questionOnlyDone(taskId: string, summary: string): 'no-answer' | 'keep' | null {
  const run = running.get(taskId);
  if (!run || run.mode !== 'wait' || run.before?.pending !== 'done') return null;
  if (!run.outcome.lastText.trim()) return 'no-answer';
  run.outcome.said = [...(run.outcome.said ?? []), summary, run.outcome.lastText];
  return 'keep';
}

// ---- Service stop (server mode): end sessions at a safe point, go on after the restart ----

/** The service stops: no new sessions; running ones end after their current tool call (drain). */
let draining = false;
export const isDraining = () => draining;
/** The ends of the sessions parked by the drain (their processes stop). */
const ends: Promise<void>[] = [];

/**
 * Open tool calls of the main thread: a tool_use of the assistant opens one, its tool_result closes it. Subagents'
 * own calls (parent_tool_use_id) do not count: the Agent call that started them stays open until it returns.
 */
export function trackTools(open: Set<string>, m: SDKMessage) {
  if ((m.type !== 'assistant' && m.type !== 'user') || m.parent_tool_use_id) return;
  const content = (m.message as { content?: unknown }).content;
  if (!Array.isArray(content)) return;
  for (const b of content as { type?: string; id?: string; tool_use_id?: string }[]) {
    if (m.type === 'assistant' && b.type === 'tool_use' && b.id) open.add(b.id);
    if (m.type === 'user' && b.type === 'tool_result' && b.tool_use_id) open.delete(b.tool_use_id);
  }
}

/**
 * Ends a session for the restart: the task stays busy (recover() goes on with it), the messages it did not read yet
 * wait in the task's queue. Ends the process (multiplayer: its whole unit) and waits until it is gone.
 */
async function park(taskId: string, run: Run): Promise<void> {
  if (run.parked) return;
  run.parked = true;
  const t = getTask(taskId);
  const pending = run.inbox.left();
  if (t) updateTask(taskId, { busy: true, queue: [...t.queue, ...pending.map((p) => ({ text: p.text, mode: run.mode, evIds: p.evIds }))] });
  run.inbox.settle();
  run.inbox.unread.clear();
  run.inbox.late.length = 0;
  run.inbox.held.length = 0;
  run.inbox.close();
  run.abort.abort();
  if (run.unit) await stopRunAs(run.unit).catch((e) => console.error(String(e)));
}

/**
 * A Stop while the service shuts down. The turn's own end does not write it: it is skipped for a session the drain let
 * go of or ended, and may come after the exit for the others. So the task is stopped here, and what park or detach
 * saved goes, or recover() would go on with it.
 */
function stopInDrain(taskId: string, after: Pushed[] = []) {
  const run = running.get(taskId);
  const t = getTask(taskId)!;
  const snap = (t.relay ?? null) as RelaySnap | null;
  const unit = run?.unit ?? snap?.unit;
  // A Codex run is gone once let go: what it had not read is in the snapshot then.
  const given = run ? run.inbox.left(run.firstUuid ?? undefined) : (snap?.run.unread ?? []).map(([, p]) => p);
  const unread = [...after, ...given, ...t.queue.map((q) => ({ text: q.text, evIds: q.evIds ?? [] }))];
  if (run) {
    run.parked = true;
    run.sendNow = false;
    run.inbox.unread.clear(); // taken above: a second Stop must not take them again
    run.inbox.late.length = 0;
    run.inbox.held.length = 0;
    run.inbox.close();
    run.abort.abort();
  }
  if (unit) ends.push(stopRunAs(unit).catch(() => {}));
  updateTask(taskId, { busy: false, relay: null, queue: [], judgingStop: null });
  keepUnread(taskId, unread);
  endSubagents(taskId);
  if (t.status === 'archived') return;
  stoppedRow(taskId);
  updateTask(taskId, { status: 'input', pending: 'stopped', macWait: null });
}

/** The turn's state a detach keeps in `Task.relay.run`, for the reattach after the restart. */
type RunSnap = {
  mode: Mode;
  lastUuid: string | null | undefined;
  tools: string[];
  live: string[];
  idle: boolean;
  account: string | null;
  outcome: TurnOutcome;
  toolEvents: [string, string][];
  unread: [string, Pushed][];
  scheduled: boolean;
  /** The job to credit when this turn ends. Older snapshots and Care repair turns have no job id. */
  jobId?: string;
  /** The session had taken its first step (snapshots from before this field: a turn in the middle of work had). */
  stepped?: boolean;
} & Pick<Run, 'before' | 'asked' | 'askedIds' | 'prior' | 'fresh' | 'keepFresh' | 'compact' | 'compactOnly'>;
/** A Codex or agy turn under the relay, for the reattach: Codex's lines the service handled; agy's session, the id of
 *  its prompt request, the next request id, the text not in the chat yet, and its connectors. */
type EngineSnap =
  | { kind: 'codex'; lines: number; metered?: boolean; home?: CodexTurnHome; /** The turn runs on the app-server (codexturn.ts): its lines are JSON-RPC. */ proto?: 'appserver' }
  | { kind: 'antigravity' | 'acp'; sessionId: string; promptId: number; steeredPromptIds?: number[]; nextId: number; text: string; servers: string[]; compactBefore?: number; /** An ACP agent's id (acp kind); unset: agy */ agent?: string };
type RelaySnap = Omit<NonNullable<Task['relay']>, 'run' | 'engine'> & { run: RunSnap; engine?: EngineSnap };

/** The state of a run for after the restart (all plain data). */
export function snapshotRun(taskId: string, run: Run): RunSnap {
  return {
    mode: run.mode,
    lastUuid: run.lastUuid,
    tools: [...run.tools],
    live: [...run.live],
    idle: run.idle,
    account: run.account ?? null,
    outcome: run.outcome,
    toolEvents: [...(run.toolEvents ?? new Map<string, string>())],
    unread: [...run.inbox.unread],
    scheduled: scheduledRuns.has(taskId),
    jobId: runJobs.get(taskId),
    stepped: !!run.stepped,
    before: run.before,
    asked: run.asked,
    askedIds: run.askedIds,
    prior: run.prior,
    fresh: run.fresh,
    keepFresh: run.keepFresh,
    compact: run.compact,
    compactOnly: run.compactOnly,
  };
}

/** A run again from its snapshot, with a new inbox (the messages the CLI has not acknowledged yet are still its). */
export function runFromSnap(taskId: string, s: RunSnap): Run {
  const run: Run = {
    abort: new AbortController(),
    inbox: new Inbox(taskId),
    outcome: s.outcome,
    mode: s.mode,
    live: new Set(s.live),
    idle: s.idle,
    account: s.account,
    lastUuid: s.lastUuid,
    tools: new Set(s.tools),
    toolEvents: new Map(s.toolEvents),
    before: s.before,
    asked: s.asked,
    askedIds: s.askedIds,
    prior: s.prior,
    fresh: s.fresh,
    keepFresh: s.keepFresh,
    compact: s.compact,
    compactOnly: s.compactOnly,
    // A Send now after the restart interrupts at once (else it waited for a first step the session took long ago).
    stepped: s.stepped ?? (!s.idle || s.tools.length > 0),
  };
  for (const [uuid, p] of s.unread ?? []) run.inbox.restore(uuid, p);
  return run;
}

/**
 * Lets go of a session under the relay without ending it (the service stops): the SDK gets no new lines, answers what
 * it already has (MCP calls, hooks; at most 15 s, the rest goes again to the next service), readSession takes in what
 * the SDK handed on, then the turn's state and the relay's offset go into `Task.relay` and the attach ends. Claude Code
 * keeps working; recover() attaches again after the start. Messages the SDK had not taken wait in the task's queue.
 */
async function detach(taskId: string, run: Run): Promise<void> {
  const relay = run.relay;
  if ((!relay && !run.engine) || run.detaching) return;
  run.detaching = true;
  if (relay) {
    relay.hold();
    const until = Date.now() + 15_000;
    while (Date.now() < until && relay.openRequests().length) await wait(100);
    // Quiet for a moment: readSession has what the SDK read, and what the SDK wrote went through the attach.
    const quiet = Date.now() + 3_000;
    while (Date.now() < quiet && Date.now() - Math.max(run.lastMsgAt ?? 0, relay.lastWriteAt) < 300) await wait(50);
    if (run.parked) return; // stopped meanwhile (stopInDrain)
    if (relay.exitCode !== null || relay.gone) {
      // Ended meanwhile: the turn finishes as usual (or the restart resumes it).
      run.detaching = false;
      relay.release();
      return;
    }
  }
  const engine = run.engine?.snap() ?? undefined;
  const t = getTask(taskId);
  // Under the Claude relay only what reached Claude Code's stdin stays unread for the next service; for Codex/ACP
  // relays, already-dispatched steered prompts live on the relay's stdin (`steeredPromptIds`), so only un-dispatched
  // items go into the task's queue.
  const unsent = [...(relay && !engine ? run.inbox.takeNotGiven((uuid) => relay.gaveUser(uuid)) : run.inbox.takeUnsent()), ...run.inbox.late, ...run.inbox.held];
  run.inbox.late.length = 0;
  run.inbox.held.length = 0;
  // Codex and agy reach Taskdesk's MCP endpoint with the task's token, and so does a Claude session through its
  // protected connectors (/vaultmcp, vaultServers): the session keeps sending it, so it must stay the same after the restart.
  const token = engine ? mcpTokenFor(taskId) : issuedMcpToken(taskId);
  const snap: RelaySnap = { unit: run.unit ?? unitForTask(taskId), offset: relay?.offset ?? 0, pending: relay?.openRequests() ?? [], at: Date.now(), init: relay?.initResponse, run: snapshotRun(taskId, run), ...(engine ? { engine } : {}), ...(token ? { token } : {}) };
  if (t) updateTask(taskId, { busy: true, relay: snap as unknown as Task['relay'], queue: [...t.queue, ...unsent.map((p) => ({ text: p.text, mode: run.mode, evIds: p.evIds }))] });
  run.parked = true;
  if (relay) relay.detach();
  // A Codex turn the SDK runs: codexas.ts holds the attach; SIGUSR2 lets go of it without ending the unit.
  else signalCodexAs(run.unit ?? unitForTask(taskId));
}

/** SIGUSR2 to this service's codexas.ts processes of `unit` (children of the SDK's spawn, found in /proc). */
function signalCodexAs(unit: string) {
  for (const pid of fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d))) {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      if (Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]) !== process.pid) continue;
      if (!fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('codexas.ts')) continue;
      if (!fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(`TASKDESK_CODEX_UNIT=${unit}`)) continue;
      process.kill(Number(pid), 'SIGUSR2');
    } catch {}
  }
}

/**
 * The service stops (SIGTERM in server mode): no new turns start. Sessions under the relay go on in their units
 * (detach, at once); every other session ends as soon as no tool call runs, so a build or a test the agent started
 * finishes and its result is saved in the session. After `maxMs` the rest end where they are. The tasks stay busy:
 * recover() attaches again or resumes them after the restart. Turns that end by themselves meanwhile finish as usual.
 */
export async function drain(maxMs: number): Promise<{ parked: number; forced: number; detached: number }> {
  draining = true;
  if (timer) clearInterval(timer);
  timer = null;
  // Stop any in-flight post-turn orchestrator checks cleanly so their units do not linger; their tasks keep
  // `judgingStop` on disk and recover() runs the check again after the restart.
  for (const j of judging.values()) if (j.kind === 'stop') j.abort.abort();
  const all = running.size;
  let forced = 0;
  const end = (id: string, run: Run) => {
    if (run.parked || run.detaching) return;
    if (run.tools.size) forced++;
    ends.push(park(id, run));
  };
  for (const [id, run] of running) {
    const t = getTask(id);
    if (!t || !isStopped(run)) continue; // no task: deleted just before
    // Stopped just before. Messages sent after that Stop start the next turn (settleTurn): here after the restart.
    const late = run.inbox.late.splice(0);
    stopInDrain(id);
    if (late.length) void runTurn(t, late.map((p) => p.text).join('\n\n'), run.mode, 'person', undefined, true, undefined, late.flatMap((p) => p.evIds));
  }
  const detaching = [...running].filter(([, run]) => detachable(run));
  const detaches = Promise.all(detaching.map(([id, run]) => detach(id, run).catch((e) => console.error(`[${id}] detach: ${String(e)}`))));
  // Idle sessions (a turn ended, a background subagent works) and the ones between tool calls end now.
  for (const [id, run] of running) if (!run.tools.size) end(id, run);
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline && [...running.values()].some((r) => !r.parked && !r.detaching)) {
    // readSession parks a session at its next safe point; this only waits.
    for (const [id, run] of running) if (!run.parked && !run.tools.size) end(id, run);
    await wait(250);
  }
  for (const [id, run] of running) end(id, run);
  await Promise.race([Promise.all([...ends, detaches]), new Promise((r) => setTimeout(r, 30_000).unref())]);
  const detached = detaching.filter(([, run]) => run.parked).length;
  return { parked: all - forced - detached, forced, detached };
}

/** A task in Working that never got a session or a turn: the start of a new task was cut off by a restart. */
export function neverStarted(t: Pick<Task, 'status' | 'busy' | 'sessionId' | 'pending' | 'queue' | 'placeWait' | 'lostSession'>): boolean {
  // A task that waits for room (placement.ts) started on purpose: retryPlaceWaits starts it. One whose session was
  // lost (lostSession) did start: it waits for its retry (waitingForRetry), and its first prompt must not go again.
  return t.status === 'working' && !t.busy && !t.sessionId && !t.pending && !t.queue.length && !t.placeWait && !t.lostSession;
}

/** A task in Working whose session was lost (SESSION_LOST, too many images) and whose retry a restart cut off: the
 *  retry's timer lived only in memory. The next turn starts a new session with the conversation so far. */
export function waitingForRetry(t: Pick<Task, 'status' | 'busy' | 'sessionId' | 'lostSession' | 'placeWait' | 'macWait'>): boolean {
  return t.status === 'working' && !t.busy && !t.sessionId && !!t.lostSession && !t.placeWait && !t.macWait;
}

/** A task in Working with a session but no turn after a restart: the service stopped between two turns (the
 *  orchestrator deciding after a stop, or the placement of the person's next message). Nothing in memory goes on with
 *  it, so it would show as working for good. Waits that start by themselves (room, the person's computer) are no cut. */
export function cutBetweenTurns(t: Pick<Task, 'status' | 'busy' | 'sessionId' | 'placeWait' | 'macWait'>): boolean {
  return t.status === 'working' && !t.busy && !!t.sessionId && !t.placeWait && !t.macWait;
}

/** After a service restart: tasks that were mid-turn go on. */
export function recover() {
  // A card changed while the service was down: the lists need Task.asking right.
  for (const t of listTasks()) if (t.status !== 'archived') syncAsking(t.id);
  // Voice messages the agent had not read yet (their transcript was not ready): they go out when it is.
  const voiced = new Set<string>();
  for (const t of listTasks()) {
    if (t.status === 'archived') continue;
    for (const ev of getEvents(t.id)) {
      if (ev.kind !== 'user' || ev.voice?.state !== 'pending') continue;
      voiced.add(t.id);
      void resumeVoice(t.id, ev);
    }
  }
  // Tasks that waited for the person's Mac: on when it connects (onMacReady), under Needs you after the wait.
  for (const t of listTasks())
    if (t.macWait && !t.busy && t.status !== 'archived') {
      armMacWait(t.id);
      // A move to the server that was due: after the grace (counted from this start), unless the Mac is back.
      if (failOverAllowed(t)) armFailover(t.id, macFailoverIn(macAwayFor(t.owner ?? null)));
    }
  for (const t of listTasks()) {
    if (voiced.has(t.id) && !t.busy) continue;
    if (neverStarted(t) && t.ownerFrom) {
      // Moved to another person (handover.ts), with no turn or session since: it ran for its old owner before, so it is no
      // new task, and its first prompt (theirs) must not go again. It waits for its new owner.
      addEvent(t.id, { kind: 'status', text: `Taskdesk restarted before this task went on after ${getPerson(t.ownerFrom.person)?.name ?? t.ownerFrom.person} handed it over, so it waits for you. Check where it stopped and continue.` });
      updateTask(t.id, { status: 'input', pending: 'stopped' });
      continue;
    }
    if (neverStarted(t) && !t.prompt.trim()) {
      // A new task from a voice message whose text was not ready yet when the service stopped.
      addEvent(t.id, { kind: 'status', text: 'Taskdesk restarted before this voice message reached the agent. Send it again.' });
      updateTask(t.id, { status: 'input', pending: 'stopped' });
      continue;
    }
    if (neverStarted(t)) {
      // The service stopped while Taskdesk chose the folder or place of a new task (that step lives only in memory):
      // start it now where it is, else it stays in Working without a session for good.
      addEvent(t.id, { kind: 'status', text: 'Taskdesk restarted before this chat started: it starts in the folder it has now.' });
      void send(t.id, t.prompt, 'continue', 'person', undefined, { person: t.createdBy?.kind === 'person' ? t.createdBy.person : (t.owner ?? null) });
      continue;
    }
    if (waitingForRetry(t)) {
      // Its retry was due when the service stopped: it goes on now, in a new session with the conversation so far.
      const queued = t.queue;
      if (queued.length) updateTask(t.id, { queue: [] });
      resumeAfterRestart(t, queued, false);
      continue;
    }
    const snap = (t.relay ?? null) as RelaySnap | null;
    if (snap) updateTask(t.id, { relay: null });
    if (snap?.token) restoreMcpToken(t.id, snap.token);
    if (!t.busy) {
      if (cutBetweenTurns(t)) settleCut(t);
      continue;
    }
    updateTask(t.id, { busy: false });
    const queued = t.queue;
    updateTask(t.id, { queue: [] });
    // Read before send(): the task object is live and send() sets it to working.
    const asked = t.status === 'input' && t.pending === 'ask' && openAsks(t.id).length > 0;
    // The session went on in its relay while the service restarted: attach again, the turn goes on where it is.
    if (snap && reattachable(t, snap)) {
      void asPerson(t.owner ?? null, () => reattach(t, snap, queued, asked)).catch((e) => console.error(`[${t.id}] reattach: ${String(e)}`));
      continue;
    }
    resumeAfterRestart(t, queued, asked);
  }
}

/** A stop whose orchestrator check a restart interrupted: only when Taskdesk actually marked the stop-check in
 *  progress recently, the task is still Working between turns, and no open card/approval or decision stack waits. */
export function canResumeJudge(
  t: Pick<Task, 'id' | 'status' | 'busy' | 'sessionId' | 'placeWait' | 'macWait' | 'judgingStop' | 'incognito' | 'channel' | 'lastMode' | 'freshRun'>,
  now = Date.now(),
): boolean {
  if (!cutBetweenTurns(t)) return false;
  if (typeof t.judgingStop !== 'number' || !Number.isFinite(t.judgingStop) || t.judgingStop <= 0) return false;
  if (now - t.judgingStop >= 30 * 60_000) return false;
  if (t.incognito || t.channel === 'inbox' || t.lastMode === 'wait' || t.freshRun) return false;
  if (openAsks(t.id).length > 0 || stackWaitsIn(t.id)) return false;
  return true;
}

/** After a restart cut a task off between two turns (cutBetweenTurns): a message of the person no turn read yet goes to
 *  the agent now; an interrupted post-turn orchestrator check runs again; any other cut waits for the person. */
function settleCut(t: Task) {
  const last = getEvents(t.id).findLast((e) => e.kind === 'user' || e.kind === 'assistant' || e.kind === 'ask' || e.kind === 'done' || e.kind === 'tool');
  if (last?.kind === 'user' && last.by === 'person' && !last.explain) {
    if (t.judgingStop) updateTask(t.id, { judgingStop: null });
    void deliver(t, last, last.text, last.text, last.mode ?? 'continue', 'person', undefined, last.person ?? null, {});
    return;
  }
  if (canResumeJudge(t)) {
    void asPerson(t.owner ?? null, () => judgeStop(t.id, t.judgingStop!))
      .then(() => afterTurnHandover(t.id))
      .catch((e) => console.error(`[${t.id}] resume judge: ${String(e)}`));
    return;
  }
  addEvent(t.id, { kind: 'status', text: 'Taskdesk restarted while the orchestrator looked at this stop, so it waits for you.' });
  updateTask(t.id, { status: 'input', pending: openAsks(t.id).length ? 'ask' : 'reply', judgingStop: null });
}

/** The person's message a turn on Taskdesk's own loop never sent to the model: the turn names its session first
 *  (runLoopTurn), then waits for the tools and the model's window (loopWindow: OpenRouter's model list, Ollama's
 *  /api/show) before the session file is written. A restart in between leaves a session id without a file, so the
 *  agent has not read the message; "continue" would reach it without the task. Null in every other case. */
export function unsentLoopMessage(t: Pick<Task, 'id' | 'sessionId' | 'incognito'>): Extract<ChatEvent, { kind: 'user' }> | null {
  if (t.incognito || !t.sessionId?.startsWith('loop-') || fs.existsSync(path.join(DATA_DIR, 'loop', `${t.sessionId}.json`))) return null;
  const last = getEvents(t.id).findLast((e) => e.kind === 'user' || e.kind === 'assistant' || e.kind === 'ask' || e.kind === 'done' || e.kind === 'tool');
  return last?.kind === 'user' && last.by === 'person' && !last.explain ? last : null;
}

/** A snapshot this start can attach to: a session (Claude Code, Codex, agy) of a person on this server, of the engine
 *  the task still has, from the last few minutes. */
function reattachable(t: Task, snap: RelaySnap): boolean {
  if (!isMultiplayer() || !t.owner || t.incognito || t.status === 'archived') return false;
  if (blocksReloginProvider(t, getProvider(t.provider))) return false;
  if (engineOf(getProvider(t.provider)) !== (snap.engine?.kind ?? 'claude') || snap.unit !== unitForTask(t.id)) return false;
  // A generic ACP agent: only the same agent the provider still names (it may have changed while the service was down).
  if (snap.engine?.kind === 'acp' && snap.engine.agent !== getProvider(t.provider)?.agent) return false;
  return Date.now() - snap.at < 30 * 60_000 && Number.isSafeInteger(snap.offset);
}

/** After a restart: the task's session ended with the old service; a new turn resumes it with a note. */
function resumeAfterRestart(t: Task, waiting: Task['queue'], asked: boolean) {
  // On a computer the service ends together with its sessions (no drain: server/index.ts), so a message Claude Code
  // still held in its queue never reached the agent; only its chat row, still "Queued", is left. It waits in Task.unread
  // like one a failed turn did not read (#3033), and the turn below reads it first.
  const unsent = unsentLoopMessage(t);
  if (!isServer()) keepUnread(t.id, notRead(t, waiting, unsent?.id));
  // They go along with the restart's own message below, so their chat rows are not queued any more.
  for (const q of waiting) for (const id of q.evIds ?? []) patchEvent(t.id, id, { queued: false, sendingNow: false });
  const queued = waiting.map((q) => q.text);
  // Multiplayer: the session's unit is not bound to the service. One left from a crash (the service died without a
  // drain) ends first, so the old and the new session never run side by side.
  const stale = isMultiplayer() && t.owner ? stopRunAs(unitForTask(t.id)).catch((e) => console.error(String(e))) : Promise.resolve();
  // A busy task was in a turn, also when it already asked the person and kept working: it goes on where it stopped.
  if (t.status === 'archived') return;
  const note = `The Taskdesk service restarted while you were working. Check where you stopped and continue.${stillOpen(t.id)}`;
  void stale.then(() => {
    // The agent never got the message that started the turn: it gets that message now, not the note.
    if (unsent) void deliver(t, unsent, unsent.text, unsent.text + whileWorked(t, queued), unsent.mode ?? 'continue', 'person', undefined, unsent.person ?? null, {});
    // Incognito: only the person's own words (or one neutral line) reach the agent.
    else if (t.incognito) void send(t.id, queued.length ? queued.join('\n\n') : INCOGNITO_CONTINUE, 'continue', 'system', undefined, { verbatim: true });
    else void send(t.id, note + whileWorked(t, queued), 'continue', 'system');
    // Its open question still waits for the person: keep the task under Needs input while it works.
    if (asked) updateTask(t.id, { status: 'input', pending: 'ask' });
  });
}

/** The person's messages whose chat rows still say "Queued" after a restart, with no list holding them (`waiting`,
 *  Task.unread): the session that had them ended with the old service. An Explain click (or a question on a card)
 *  carries a note the row does not keep, and a voice message whose text is not ready goes out by itself (resumeVoice). */
export function notRead(t: Task, waiting: Task['queue'], unsentId?: string): Pushed[] {
  const held = new Set([...waiting, ...(t.unread ?? [])].flatMap((q) => q.evIds ?? []));
  return getEvents(t.id)
    .filter((e): e is Extract<ChatEvent, { kind: 'user' }> => e.kind === 'user' && !!e.queued && e.by === 'person' && !e.explain && e.voice?.state !== 'pending' && e.id !== unsentId && !held.has(e.id))
    .map((e) => ({ text: e.text, evIds: [e.id] }));
}

/**
 * The second half of a turn a restart interrupted: the session kept running in its relay (detach); a new SDK session
 * attaches from the offset the old service had read, and the turn ends as usual (afterTurn, the orchestrator). The
 * messages that came during the restart go in as live messages. When the relay is gone (the session ended, the
 * server rebooted) before anything came, the task resumes the old way (resumeAfterRestart).
 */
async function reattach(t: Task, snap: RelaySnap, queued: Task['queue'], asked: boolean) {
  const run = runFromSnap(t.id, snap.run);
  run.reattached = true;
  run.unit = snap.unit;
  if (snap.run.scheduled) {
    scheduledRuns.add(t.id);
    if (snap.run.jobId) runJobs.set(t.id, snap.run.jobId);
  }
  running.set(t.id, run);
  updateTask(t.id, { busy: true });
  // With their chat rows, which lose "Queued" when the agent reads them.
  for (const q of queued) run.inbox.push(q.text, q.evIds);
  if (queued.length) run.compactOnly = false;
  const provider = getProvider(t.provider);
  let fellBack = false;
  console.log(`[${t.id}] attaching again to its session (offset ${snap.offset}, ${snap.pending.length} open request(s))`);
  // An idle session that still waits for messages from before a restart: they may never come (checkRestored).
  checkRestored(t.id, run);
  await driveTurn(t, run, provider, async () => {
    try {
      const task = getTask(t.id) ?? t;
      if (snap.engine?.kind === 'codex') await codexReattach(task, run, provider, snap);
      else if (snap.engine?.kind === 'antigravity' || snap.engine?.kind === 'acp') await acpReattach(task, run, provider, snap);
      else await runClaude(task, run, provider, '', [], snap);
    } catch (e) {
      // Send now only aborts the run, and the next turn starts in the same unit name.
      if (run.abort.signal.aborted) await stopRunAs(snap.unit).catch(() => {});
      if (!run.lastMsgAt && !run.abort.signal.aborted) {
        console.error(`[${t.id}] reattach failed, resuming the session instead: ${String(e)}`);
        fellBack = true;
        run.parked = true;
        return;
      }
      throw e;
    }
    if (!run.lastMsgAt && run.relay?.gone) {
      if (run.abort.signal.aborted) throw new Error('aborted');
      console.error(`[${t.id}] reattach: relay is gone, resuming the session instead`);
      fellBack = true;
      run.parked = true;
    }
  });
  if (fellBack) {
    // The relay never delivered this turn. The restart prompt starts a separate turn, still the job's run if this one was.
    updateTask(t.id, { busy: false });
    resumeAfterRestart(getTask(t.id) ?? t, queued, asked);
  }
}

/** The messages that came while the service restarted: the person's, and the prompts of scheduled runs (never "the
 *  person wrote" for those). */
export function whileWorked(t: Pick<Task, 'workflow' | 'owner'>, queued: string[], n = ownerName(t as Task)): string {
  if (!queued.length) return '';
  const prompts = (t.workflow?.jobs ?? []).map((j) => j.prompt.trim());
  const runs = queued.filter((q) => prompts.some((p) => q.trim().startsWith(p)));
  const own = queued.filter((q) => !runs.includes(q));
  return (own.length ? `\n\n${n} wrote while you worked:\n${own.join('\n\n')}` : '') + (runs.length ? `\n\nA scheduled run of this chat came due while you worked:\n${runs[0]}` : '');
}

/** A completed sign-in and fresh status check for this exact account. A quota stop or a person's card stays put. */
export function resumeAfterSignIn(p: Provider, person: string | null, usage?: { pct: number; resetsAt?: number | null }[], verifiedThrough = 0) {
  if (exhaustedUntil(usage) !== null || googleVerificationAt(p, person) > verifiedThrough) return;
  // The stop is stored on the credential that failed. For a shared sign-in that is the source, not the viewer.
  for (const id of new Set([person, accountSource(p, person)])) {
    if (!signedOutLimits.limited(id, p.id)) continue;
    signedOutLimits.clear(id, p.id);
    providerLimits.clear(id, p.id);
  }
  for (const t of listTasks()) {
    if ((t.owner ?? null) !== person || (t.provider || 'claude') !== p.id || t.status !== 'input' || t.pending !== 'limit') continue;
    if (!(t.limitSignedOut || t.limitLogin) || running.has(t.id) || !fitsTask(p, t) || t.incognito) continue;
    updateTask(t.id, { limitSignedOut: null, googleVerificationAt: null, limitLogin: null, limitResetsAt: null });
    void send(t.id, 'The account is signed in again. Continue where you stopped.', 'continue', 'system', undefined, { resume: true });
  }
}

/**
 * After a switch: tasks stopped by a usage limit go on. A Claude account switch only resumes the tasks on Claude;
 * a provider the person picks in ⇧A (move: true) also takes over the limited tasks of other providers.
 */
export function resumeLimited(to: { provider: string; model: string }, move = false, note?: string, auto = false): number {
  let n = 0;
  const p = getProvider(to.provider);
  // Multiplayer: a switch by a person (or their agent) only moves their own tasks.
  const person = currentPerson();
  for (const t of listTasks()) {
    if (t.pending !== 'limit' || t.status === 'archived' || running.has(t.id)) continue;
    if (person && t.owner !== person) continue;
    if (blocksReloginProvider(t, p)) continue;
    // Server multiplayer: only tasks whose owner has a usable account now (else the turn would stop again at once).
    if (auto && skips(t, p.id)) continue;
    if (auto && isMultiplayer() && t.owner && (t.provider || 'claude') === p.id && p.kind === 'claude' && !accountReadyFor(t.owner)) continue;
    const same = (t.provider || 'claude') === p.id;
    if (!same && !move) continue;
    // Only to a provider the task can run on: not one its place or incognito cannot use (#1551).
    if (!same && t.incognito && (unsupported(engineOf(p), 'incognito', p.name) ?? incognitoEngineProblem(engineOf(p), p.name))) continue;
    if (isMultiplayer() && !can(engineOf(p), 'sharedServer')) continue;
    if (t.place && t.place !== 'mac') {
      const place = getPlace(t.place, t.owner);
      if (elsewhereProblem(p, place.name, '', isRemote(place))) continue;
      if (isMacPlace(place) && macAgentProblem(p, t.owner ?? null)) continue;
    }
    // Off a subscription because of the limit: back to it later (returnFromLimit).
    const from = same ? null : backOf(t, getProvider(t.provider), p);
    // An automatic task on OpenRouter gets the open model of its tier (openmodels.ts): simple work the cheap one.
    const model = !same && t.route && p.kind === 'openrouter' ? openModel(t.route.pick === 'sonnet' ? 'cheap' : 'best') : to.model;
    updateTask(t.id, { limitResetsAt: null, ...(same ? {} : { provider: p.id, model, limitFrom: from }) });
    // No model was connected at all (#1361): no usage limit to name.
    const why = t.limitNoModel ? '' : ' after the usage limit';
    void send(t.id, same && note ? note : same ? `The ${p.kind === 'claude' ? 'Claude account' : 'provider'} was switched${why}. Continue where you stopped.` : `${ownerName(t)} moved this chat to ${p.name}${why}. Continue where you stopped.`, 'continue', 'system', undefined, same && note ? {} : { resume: true });
    n++;
  }
  return n;
}

/** Server mode with auto-switch: tasks on Claude that wait at a usage limit go on as soon as an account is usable
 * (another account after a switch, or the same one after its reset). Returns how many went on. */
export function resumeOnServerAccount(): number {
  if (!isServer() || !autoSwitchOn() || !serverAccountReady()) return 0;
  returnFromLimit();
  if (!listTasks().some((t) => t.pending === 'limit' && t.status !== 'archived' && !running.has(t.id) && getProvider(t.provider).kind === 'claude')) return 0;
  return resumeLimited({ provider: 'claude', model: 'opus' }, false, 'Taskdesk can go on with a Claude account again (another account, or the limit is over). Continue where you stopped.', true);
}

/** Tasks that moved off a subscription only because of its usage limit (limitFrom) go back to it as soon as it has room
 * again for their owner (Claude: a usable account; the Mac after the reset it was told; Codex and Antigravity: their
 * limit has passed): between turns, so a running turn ends on the provider it started on. The next turn starts a session
 * there with a handover of the chat (runTurn). Returns how many went back. */
export function returnFromLimit(): number {
  let n = 0;
  for (const t of listTasks()) {
    // A failed-turn wait moves on only through resumeOnFallback, which asks the subscription live (pickSubscription);
    // looksReady here would send it to one that is signed out.
    if (!t.limitFrom || t.status === 'archived' || running.has(t.id) || t.limitFailed) continue;
    const owner = t.owner ?? null;
    const back = getProvider(t.limitFrom.provider);
    if (back.id !== t.limitFrom.provider || blocksReloginProvider(t, back) || !autoSwitchOf(back, owner)) {
      updateTask(t.id, { limitFrom: null });
      continue;
    }
    // Moved to another place since (the person's computer, an SSH machine) where its own provider does not run by
    // itself: it stays on the fallback and keeps limitFrom, so it goes back once it runs where that provider does (#1682).
    if (!fitsPlace(back, t) || skips(t, back.id)) continue;
    // This computer goes back to Claude after the reset it was told (`until`, set by automatic and hand moves alike); an old move without it stays.
    const until = t.limitFrom.until;
    const roomOn = (p: Provider) => p.kind === 'claude' ? (isServer() ? claudeReadyFor(owner) : p.id === back.id && !!(until && Date.now() >= until)) : !providerLimits.limited(accountSource(p, owner), p.id) && !probeExhausted.limited(accountSource(p, owner), p.id) && looksReady(p, owner);
    // Strictly from the top: the highest auto provider above the one the task is on now that has room again (its own
    // first provider, or one between). The provider it started on wins only when it stands higher; one below the
    // current provider is dropped as the way back.
    const order = providersInOrder(owner);
    const byId = new Map(order.map((p) => [p.id, p]));
    const ids = [...byId.keys()];
    const cur = t.provider || 'claude';
    if (ids.includes(cur) && ids.includes(back.id) && ids.indexOf(back.id) > ids.indexOf(cur)) {
      updateTask(t.id, { limitFrom: null });
      continue;
    }
    const fits = (id: string) => {
      const p = byId.get(id)!;
      return (p.id === back.id || (fitsPlace(p, t) && !skips(t, p.id) && !blocksReloginProvider(t, p))) && roomOn(p);
    };
    const toId = moveUpTarget(ids, cur, fits, (id) => autoSwitchOf(byId.get(id)!, owner));
    const to = toId ? byId.get(toId) : null;
    if (!to) continue;
    // updateTask can change `t` in place: read the model before limitFrom is cleared.
    const model = to.id === back.id ? fitModel(back, t.limitFrom.model) : fitModel(to, '');
    updateTask(t.id, { provider: to.id === 'claude' ? undefined : to.id, model, limitFrom: to.id === back.id ? null : t.limitFrom });
    activity(t.id, 'provider', `${to.id === back.id ? 'Back on' : 'Moved up to'} ${to.name}${model ? ` (${model})` : ''}: it has room again`);
    // It waited for a limit on the other provider too: it goes on now.
    if (t.pending === 'limit') {
      updateTask(t.id, { limitResetsAt: null });
      void send(t.id, `${to.name} has room again, so this chat is on it now. Continue where you stopped.`, 'continue', 'system', undefined, { resume: true });
    }
    n++;
  }
  return n;
}

/** Tasks waiting at a usage limit move to another subscription of their owner as soon as one has room (e.g. after a
 * reset or after a restart). Never onto a pay-per-use provider or a local model: this runs by itself on a timer. */
const fallbackChecking = new Set<string>();
export async function resumeOnFallback(): Promise<number> {
  let n = 0;
  for (const t of listTasks()) {
    if (!t.limitFailed && isServer() && !autoSwitchOn()) continue;
    if (t.pending !== 'limit' || t.status === 'archived' || t.incognito || t.limitLogin || running.has(t.id) || transientTries.has(t.id) || fallbackChecking.has(t.id)) continue;
    // A task whose provider was removed waits for the person to pick another model (#1369): never moved by itself.
    if (t.provider && getProvider(t.provider).id !== t.provider) continue;
    fallbackChecking.add(t.id);
    try {
      const provider = t.provider || 'claude';
      const to = await pickSubscription(t, provider, !!t.limitSignedOut);
      const cur = getTask(t.id);
      if (!to || !cur || cur.pending !== 'limit' || cur.status === 'archived' || running.has(cur.id) || blocksReloginProvider(cur, to)) continue;
      const from = getProvider(cur.provider);
      if (to.id === provider) {
        if (from.id !== provider || !cur.limitSignedOut) continue;
        // The automatic re-login fixed the provider the task already uses. Keep its model and its way back to the
        // provider it came from; only the sign-in cooldown and the waiting state end.
        providerLimits.clear(cur.owner ?? null, to.id);
        updateTask(cur.id, { limitResetsAt: null });
        activity(cur.id, 'account', `${to.name} is signed in again`);
        void send(cur.id, `${to.name} is signed in again. Continue where you stopped.`, 'continue', 'system', undefined, { resume: true });
        n++;
        continue;
      }
      const model = await modelOn(to, cur);
      if (getTask(cur.id)?.pending !== 'limit' || running.has(cur.id) || blocksReloginProvider(cur, to)) continue;
      const back = backOf(cur, from, to);
      updateTask(cur.id, { provider: to.id === 'claude' ? undefined : to.id, model, limitResetsAt: null, limitFrom: back ?? null });
      if (!cur.brief) void summarize(cur.id);
      activity(cur.id, 'provider', `Moved from ${from.name} to ${to.name}${model ? ` (${model})` : ''}: ${to.name} has room${back ? `; back to ${getProvider(back.provider).name} when it has room` : ''}`);
      void send(cur.id, cur.limitFailed ? `${to.name} is ready. Continue where you stopped and check which actions already completed.` : `${cur.limitNoModel ? `${to.name} is connected now.` : `${to.name} has room while ${from.name} is at its usage limit.`} Taskdesk moved this chat to ${to.name}. Continue where you stopped.`, 'continue', 'system', undefined, { resume: true });
      n++;
    } finally {
      fallbackChecking.delete(t.id);
    }
  }
  return n;
}

// ---- Remind and workflows: Taskdesk's own clock (session crons die with the session process) ----

/** Next time (ms) a 5-field cron matches, in a time zone (cronzone.ts, #1170). */
export { nextCron };

const MIN_GAP = 5 * 60_000;

/**
 * Reminders that are due: the task comes back to Needs input, or, when the reminder has a follow-up (a "remind" step
 * or option the agent offered), the agent goes on with its reply. `deliver` is `send` (a test passes its own).
 */
export function fireReminders(now = Date.now(), deliver: typeof send = send) {
  for (const t of listTasks()) {
    if (!t.remindAt || t.remindAt > now) continue;
    const then = t.remindThen;
    if (then?.reply && t.status !== 'archived') {
      // A reminder with a follow-up (a "remind" step or option the agent offered): the agent goes on with it.
      activity(t.id, 'reminded', 'Reminder: the agent goes on');
      updateTask(t.id, { remindAt: null, remindThen: null });
      // Named by who set it (`by`), not by who owns the task now; older reminders without it: the owner.
      const who = then.by ? (getPerson(then.by)?.name ?? then.by) : ownerName(t);
      void deliver(t.id, `[The reminder ${who} set on this chat is due.]\n${then.reply}`, 'continue', 'system', then.askId);
    } else {
      activity(t.id, 'reminded', 'Reminder: back in Needs input');
      updateTask(t.id, { remindAt: null, remindThen: null, status: t.status === 'archived' ? 'input' : t.status, pending: t.pending ?? 'reply' });
    }
  }
}

// An external verification can finish after the dialog closed. Observe a failed check followed by a
// successful one before retrying: some CLIs still report ready while a model call rejects their login.
const failedSignInChecks = new Set<string>();
const logSignInCheckError = (e: unknown) => console.warn('Sign-in check failed', (e as Error).message);
export function googleVerificationAt(p: Provider, person: string | null) {
  if (p.kind !== 'antigravity') return 0;
  let latest = 0;
  for (const t of listTasks()) {
    if (t.provider === p.id && (t.owner ?? null) === person && t.limitSignedOut && t.status === 'input' && t.pending === 'limit' && !t.incognito && fitsTask(p, t))
      latest = Math.max(latest, t.googleVerificationAt ?? 0);
  }
  return latest;
}

/** A real prompt on this Antigravity account succeeded: clear older verification holds so status and resume pass. */
export function confirmGoogleVerification(p: Provider, person: string | null, verifiedThrough: number) {
  if (p.kind !== 'antigravity' || verifiedThrough <= 0) return;
  for (const t of listTasks()) {
    if (t.provider === p.id && (t.owner ?? null) === person && t.googleVerificationAt && t.googleVerificationAt <= verifiedThrough && fitsTask(p, t))
      updateTask(t.id, { googleVerificationAt: null });
  }
}

// Only an explicit Google verification challenge warrants a model check. Reuse the sign-in
// prompt, never a task message or an API key. Back off while the challenge remains open.
async function confirmGoogle(p: Provider, person: string | null) {
  if (agentKeyEnv(p, person)) return false;
  const r = await agyRun(agyLoginArgs, person, 25_000, undefined, accountOf(p));
  return r.ok && !GOOGLE_VERIFICATION.test(r.out) && /^Signed in to Antigravity\.\s*$/m.test(r.out);
}
const verificationAttempts = new Map<string, { at: number; next: number; delay: number }>();
const checkingSignIns = new Set<string>();
export async function checkWaitingSignIns(probe: (p: Provider, person: string | null) => Promise<Pick<Awaited<ReturnType<typeof providerStatus>>, 'ready' | 'sharedFrom' | 'usage'>> = providerStatus, confirm = confirmGoogle) {
  const waiting = new Map<string, { provider: Provider; person: string | null }>();
  for (const t of listTasks()) {
    if (!t.limitSignedOut || t.status !== 'input' || t.pending !== 'limit' || t.incognito || running.has(t.id)) continue;
    const provider = getProvider(t.provider);
    if (provider.id !== t.provider || !fitsTask(provider, t)) continue;
    const person = t.owner ?? null;
    waiting.set(JSON.stringify([person, provider.id]), { person, provider });
  }
  for (const key of failedSignInChecks) if (!waiting.has(key)) failedSignInChecks.delete(key);
  for (const key of verificationAttempts.keys()) if (!waiting.has(key)) verificationAttempts.delete(key);
  await Promise.all([...waiting].map(async ([key, { person, provider }]) => {
    if (checkingSignIns.has(key)) return;
    checkingSignIns.add(key);
    try {
      const at = googleVerificationAt(provider, person);
      const old = verificationAttempts.get(key);
      if (at && old?.at === at && Date.now() < old.next) return;
      const st = await probe(provider, person);
      if (!st.ready || st.sharedFrom) {
        failedSignInChecks.add(key);
        return;
      }
      if (exhaustedUntil(st.usage) !== null) return;
      if (at) {
        const delay = old?.at === at ? Math.min(old.delay * 2, 300_000) : 30_000;
        verificationAttempts.set(key, { at, next: Date.now() + delay, delay });
        if (!(await confirm(provider, person)) || googleVerificationAt(provider, person) !== at) return;
      } else if (!failedSignInChecks.has(key)) return;
      failedSignInChecks.delete(key);
      verificationAttempts.delete(key);
      asPerson(person, () => resumeAfterSignIn(provider, person, st.usage, at));
    } finally {
      checkingSignIns.delete(key);
    }
  }));
}

export function tick() {
  const now = Date.now();
  checkCappedAccounts();
  void checkWaitingSignIns().catch(logSignInCheckError);
  resumeOnServerAccount();
  returnFromLimit();
  void resumeOnFallback();
  fireReminders(now);
  // A takeover that waited for a turn whose end never came (a placement that failed, a restart): it moves now.
  for (const t of listTasks()) if (t.ownerOffer?.taken && !t.busy) afterTurnHandover(t.id);
  startRepairs(now);
  for (const t of listTasks()) {
    const jobs = t.workflow?.jobs;
    // Archived tasks run too: Archive only puts a done card away; "End this workflow" (unschedule) stops it.
    if (!jobs?.length) continue;
    const due = jobs.filter((j) => j.nextRunAt <= now && !j.paused);
    if (!due.length) continue;
    // Busy, or stopped on something only the person can fix (limit, error, stop, a reminder): skip this run, plan the
    // next one. A question card does not stop it: the run goes on in the background and the card stays (waitsWhileRun).
    const checkingGate = gating.has(t.id);
    const free = freeForRun(t) && !checkingGate;
    // One run at a time: the first due job runs now. Other jobs due at the same time wait for the next free tick
    // (up to 2 h) while this task's gate or scheduled run is going; busy for another reason, they are skipped.
    const job = due[0];
    const lastRun = job.lastRunAt ?? undefined;
    const waits = (j: (typeof jobs)[number]) => (free ? j.id !== job.id : checkingGate || scheduledRuns.has(t.id)) && now - j.nextRunAt < 2 * 3_600_000;
    const next = jobs.map((j) => (j.nextRunAt <= now && !j.paused && !waits(j) ? { ...j, nextRunAt: nextCron(j.cron, Math.max(now, now + MIN_GAP - 60_000), jobZone(t, j)) ?? now + 3_600_000, lastRunAt: free && !j.gate ? now : j.lastRunAt } : j));
    updateTask(t.id, { workflow: { jobs: next } });
    if (!free) continue;
    if (!job.gate) {
      bumpTally(t.id, job.id, 'checks');
      // Nightly care on a quiet night (nothing new, no open failure, the update fine): no model call (retro.ts).
      if (quietNight(t, job, lastRun, now)) continue;
      startRun(t.id, job, '');
      continue;
    }
    // The gate decides first; a quiet run leaves no trace but the job's lastCheckAt and skip count.
    gating.add(t.id);
    void gated(t, job).finally(() => gating.delete(t.id));
  }
}

/**
 * "Run now" for one scheduled job (a Bot's routine on the iPhone or the web): starts its run at once, without the gate
 * (the person asked for it), when the task is free. The job's own schedule stays as it is. Returns an error text.
 */
export function runJobNow(taskId: string, jobId: string): string | null {
  const t = getTask(taskId);
  const job = t?.workflow?.jobs.find((j) => j.id === jobId);
  if (!t || !job) return 'No such scheduled run.';
  if (job.paused && metrics(t.bot).some(g => g.id === jobId)) return 'Resume goal checks before running one.';
  if (!freeForRun(t) || gating.has(t.id)) return 'It is busy now. Try again when this run has ended.';
  const cur = t.workflow!.jobs;
  updateTask(t.id, { workflow: { jobs: cur.map((j) => (j.id === job.id ? { ...j, lastRunAt: Date.now() } : j)) } });
  startRun(t.id, job, `\n\n[${ownerName(t)} started this run by hand ("Run now"); the gate was not asked.]`);
  return null;
}

/** A nightly care job with nothing to do tonight: counted as a skip, like a gate that said no. */
function quietNight(t: Task, job: WorkflowJob, lastRun: number | undefined, now: number): boolean {
  if (!isRetroJob(job.prompt) || !careForJob(job.prompt, t.owner ?? null) || process.env.TASKDESK_NIGHTLY_ALWAYS === '1') return false;
  try {
    if (nightWork(nightSignals(t.owner ?? null, lastRun, now), now)) return false;
  } catch (e) {
    console.error(`nightly: ${t.id}:`, (e as Error).message);
    return false;
  }
  const cur = getTask(t.id)?.workflow;
  // lastRunAt stays the last real run: the next night looks back to it, so nothing in between is missed.
  if (cur) updateTask(t.id, { workflow: { jobs: cur.jobs.map((j) => (j.id === job.id ? { ...j, lastRunAt: lastRun, lastCheckAt: now, skips: (j.skips ?? 0) + 1 } : j)) } });
  return true;
}

/** Busy, or stopped on something only the person can fix (limit, error, stop, a reminder): no run now. A question
 *  card does not stop it: the run goes on in the background and the card stays (waitsWhileRun). A person's turn that
 *  is being placed or waits for room (placeWait) or for their computer (macWait) is not busy yet, but it holds the
 *  task: a scheduled run started then would take its place and its turn would never come. */
const freeForRun = (t: Task) => !running.has(t.id) && !t.busy && !t.remindAt && !isPlacing(t.id) && !t.macWait && (t.pending === null || t.pending === 'reply' || t.pending === 'done' || t.pending === 'ask');

export async function gated(t: Task, job: WorkflowJob, check = runGate, launch = startRun) {
  const owner = isMultiplayer() && t.owner ? (getPerson(t.owner) ?? null) : null;
  if (isMultiplayer() && !owner) return;
  const result = await check(job.gate!, t.cwd, owner, t.id, undefined, job.id);
  const now = getTask(t.id);
  const current = now?.workflow?.jobs.find((j) => j.id === job.id);
  // A pause, deletion or schedule edit can land while the old gate is still running.
  if (!now || !current || current.paused || current.cron !== job.cron || current.tz !== job.tz ||
    current.gate !== job.gate || current.prompt !== job.prompt || current.fresh !== job.fresh ||
    current.model !== job.model || !isDeepStrictEqual(current.connectors, job.connectors)) return;
  const d = gateDecision(result);
  // Care (care.ts): a gate that errors or times out is a failure (the run still starts with a note).
  const gf = gateFailure(result);
  if (gf) careFailure(t, { kind: gf, job: job.id, cron: job.cron, text: `${gf === 'gate-timeout' ? 'The gate did not finish in time' : `The gate exited with ${result.code}`}: ${(result.err || result.out).trim().slice(-800) || '(no output)'}` });
  bumpTally(t.id, job.id, 'checks');
  const at = Date.now();
  const patchJob = (p: Partial<WorkflowJob>) => {
    const cur = getTask(t.id)?.workflow;
    if (cur) updateTask(t.id, { workflow: { jobs: cur.jobs.map((j) => (j.id === job.id ? { ...j, ...p } : j)) } });
  };
  if (!d.run) {
    patchJob({ lastCheckAt: at, skips: (current.skips ?? 0) + 1 });
    return;
  }
  // The gate took a while: the person or another turn may have come first.
  if (!freeForRun(now)) return;
  patchJob({ lastCheckAt: at, lastRunAt: at, skips: 0 });
  launch(t.id, current, d.note);
}

/** Care (care.ts): records a failure in the task owner's log and queues the immediate repair when it is due. */
function careFailure(t: Task, input: Omit<FailureInput, 'task' | 'title'>) {
  if (t.incognito) return;
  try {
    const person = t.owner ?? null;
    const on = getSettings(person).careRepair && process.env.TASKDESK_CARE_REPAIR !== 'off';
    withCare(person, (file) => {
      const f = addFailure(file, { ...input, task: t.id, title: t.title });
      if (wantsRepair(file, f, on)) queueRepair(file, f);
    });
  } catch (e) {
    console.error(`care: ${t.id}:`, (e as Error).message);
  }
}

/** A job ran fine: its open failures in the log are fixed (written only when there were some). */
function careFine(t: Task, jobId: string) {
  try {
    const file = loadCare(t.owner ?? null);
    if (jobRanFine(file, t.id, jobId)) saveCare(t.owner ?? null, file);
  } catch {
    // nothing logged
  }
}

/**
 * Immediate repairs (care.ts): a queued repair starts a turn in its task as soon as the task is free (not working, no
 * limit, not put away with a reminder), with the failure, the job and what to do (`careRepairPrompt`). It ends like a
 * scheduled run ("Quiet:" stays in Workflows). One that finds no free moment in REPAIR_WAIT_MS is dropped; the nightly
 * care run sweeps it.
 */
export function startRepairs(now = Date.now()) {
  let queued: ReturnType<typeof queuedRepairs>;
  try {
    queued = queuedRepairs();
  } catch {
    return;
  }
  for (const { person, failure: f } of queued) {
    // A care log that cannot be written (disk full) must not throw out of tick(): in its timer that ends the service.
    // A repair whose 'started' was not written does not start; it stays queued for the next tick.
    try {
      const t = getTask(f.task);
      if (!t || t.incognito) {
        setRepair(person, f.id, 'dropped', 'the chat is gone');
        continue;
      }
      if (!getSettings(t.owner ?? null).careRepair || process.env.TASKDESK_CARE_REPAIR === 'off') {
        setRepair(person, f.id, 'dropped', 'repairs are off');
        continue;
      }
      if (now - (f.repair?.at ?? now) > REPAIR_WAIT_MS) {
        setRepair(person, f.id, 'dropped', 'the chat was not free in time');
        continue;
      }
      if (running.has(t.id) || t.busy || gating.has(t.id) || scheduledRuns.has(t.id) || t.pending === 'limit' || t.remindAt || isPlacing(t.id) || t.macWait) continue;
      const job = t.workflow?.jobs.find((j) => j.id === f.job);
      setRepair(person, f.id, 'started');
      activity(t.id, 'schedule', `Care: repairing ${job?.title ?? f.cron ?? 'the schedule'} after a failure`);
      // It ends like a scheduled run (settleTurn): a "Quiet:" end leaves the task in Workflows.
      if (job) scheduledRuns.add(t.id);
      void send(t.id, careRepairPrompt({ n: ownerName(t), id: f.id, kind: f.kind, text: f.text, cron: job?.cron ?? f.cron, jobId: job?.id, gate: job?.gate, prompt: job?.prompt, paused: !!job?.paused }), 'continue', 'system', undefined, { origin: { kind: 'automation', ...(job?.id ? { jobId: job.id } : {}) } });
    } catch (e) {
      console.error(`care: repair ${f.id}:`, (e as Error).message);
    }
  }
}

/** Care's hourly sweep: Bots that are stuck (an error, a usage limit) go into their owner's failure log, once a day. */
export function careSweep() {
  for (const t of listTasks()) {
    if (!t.bot || t.status === 'archived' || t.incognito) continue;
    const stuck = statsOf(t, [], 0).stuck;
    // Paused after failed runs is in the log already (countFailure).
    if (stuck && stuck.why !== 'paused after failed runs') careFailure(t, { kind: 'stuck', text: `The Bot is stuck: ${stuck.why}.` });
  }
}

/**
 * A scheduled run of `jobId` ended: a "Failed:" end counts, any other end starts the count again. After FAIL_PAUSE
 * failed runs in a row the job pauses (tick skips it) and Taskdesk shows one card. True when it paused now.
 */
export function countFailure(taskId: string, jobId: string, lastText: string): boolean {
  const wf = getTask(taskId)?.workflow;
  const job = wf?.jobs.find((j) => j.id === jobId);
  if (!wf || !job || job.paused) return false;
  const failed = isFailedEnd(lastText);
  const r = afterRun(job.failures, failed);
  // Care (care.ts): a failed run goes into the failure log (and starts the repair at its first failure); a good run
  // marks the job's earlier failures fixed.
  const t0 = getTask(taskId)!;
  if (failed) careFailure(t0, { kind: 'run-failed', job: job.id, cron: job.cron, text: lastText.trim() });
  else careFine(t0, job.id);
  if (r.pause) careFailure(t0, { kind: 'paused', job: job.id, cron: job.cron, text: `Paused after ${r.failures} failed runs in a row: ${lastText.trim().replace(/^failed:\s*/i, '').slice(0, 500)}` });
  if (r.failures === (job.failures ?? 0) && !r.pause) return false;
  updateTask(taskId, { workflow: { jobs: wf.jobs.map((j) => (j.id === jobId ? { ...j, failures: r.failures, ...(r.pause ? { paused: Date.now() } : {}) } : j)) } });
  if (!r.pause) return false;
  activity(taskId, 'schedule', `Paused the schedule ${job.cron}: ${r.failures} failed runs in a row`);
  addEvent(taskId, {
    kind: 'ask',
    question: `The schedule \`${job.cron}\` failed ${r.failures} times in a row. It is paused now. What should happen?`,
    context: `Last run: ${lastText.trim().replace(/^failed:\s*/i, '').slice(0, 500)}\n\nWhile it is paused, it does not run and costs nothing. The chat's other schedules go on.`,
    options: [
      { label: 'Find the cause, then resume', reply: `Find out why the paused schedule (cron "${job.cron}") fails and fix what you can. Then resume it: call schedule again with the same cron, prompt and settings. If only I can fix it, ask me once.` },
      { label: 'Resume as it is', reply: `Resume the paused schedule (cron "${job.cron}"): call schedule again with the same cron, prompt and settings.` },
      { label: 'End this schedule', reply: `End the paused schedule (cron "${job.cron}"): call unschedule with that cron.` },
    ],
    links: [],
    commands: [],
  });
  return true;
}

/** How a scheduled run of `jobId` ended (worklist.ts jobLast), for the Bot's work list. A run that ended on a card
 *  counts as a report. */
function noteLast(taskId: string, jobId: string, lastText: string) {
  const wf = getTask(taskId)?.workflow;
  if (!wf?.jobs.some((j) => j.id === jobId)) return;
  const last = jobLast(lastText || (openAsks(taskId).length ? 'Asked you on a card.' : ''));
  updateTask(taskId, { workflow: { jobs: wf.jobs.map((j) => (j.id === jobId ? { ...j, last } : j)) } });
}

/** A Bot's and its workers' AI use this week (dollars, list-price equivalent): shown, never capped. */
export function botSpent(taskId: string, now = Date.now()): number {
  return spentOf(familyOf(taskId, listTasks()), loadRows(weekStart(now, personZone(getTask(taskId)?.owner)), now));
}

/** Starts a scheduled run: in the task's own session, or (fresh) in a new short one of its own. */
/** Counts a check, a run or a quiet end of a job (WorkflowJob.tally): how often its gate saves a run. */
function bumpTally(taskId: string, jobId: string, key: 'checks' | 'runs' | 'quiet') {
  const wf = getTask(taskId)?.workflow;
  if (!wf?.jobs.some((j) => j.id === jobId)) return;
  updateTask(taskId, { workflow: { jobs: wf.jobs.map((j) => (j.id === jobId ? { ...j, tally: { ...(j.tally ?? { checks: 0, runs: 0, quiet: 0, since: Date.now() }), [key]: (j.tally?.[key] ?? 0) + 1 } } : j)) } });
}

function startRun(taskId: string, job: WorkflowJob, gateNote: string) {
  const t = getTask(taskId);
  if (!t) return;
  bumpTally(taskId, job.id, 'runs');
  scheduledRuns.add(taskId);
  runJobs.set(taskId, job.id);
  // A Bot's wake-ups are always fresh (bots.ts): its memory is its folder, not the chat.
  const fresh = (!!job.fresh || !!t.bot) && !t.incognito;
  let prompt = job.prompt + gateNote + quietNote(ownerName(t), getSettings(t.owner ?? null).quietFyi);
  // The nightly retro job is the nightly care run too (docs/care.md): its care steps go along, for the job's owner.
  const care = isRetroJob(job.prompt) && careForJob(job.prompt, t.owner ?? null) ? careNightlyNote({ n: ownerName(t), reports: getSettings(t.owner ?? null).careReports, server: isServer(), repo: reportRepo(), kit: retroKit() }) : '';
  prompt += care;
  if (fresh) {
    // The first message is the same every run (the prompt cache holds it); the gate's output goes to run_input.
    const model = runModelOf(job, !!t.route);
    // A Bot works like a normal session: every connector (browser, Mac, the person's own), whatever its job names.
    const connectors = t.bot ? null : jobConnectors(job.connectors);
    const input = [gateNote.trim(), t.bot ? budgetLine(t.bot, Date.now(), personZone(t.owner)) : ''].filter(Boolean).join('\n\n');
    updateTask(taskId, { freshRun: { jobId: job.id, sessionId: null, lastUuid: null, ...(model ? { model } : {}), startedAt: Date.now(), ...(input ? { input } : {}), ...(connectors ? { connectors } : {}) }, freshSince: t.freshSince ?? Date.now() });
    const state = statePathOf(t, job.id, job.stateTaskId);
    const kept = t.bot && fs.existsSync(stateFileOf(t, job.id, job.stateTaskId)) ? `This routine also has its own state file from before it joined you: ${state}. Read it first and keep it current.\n\n` : '';
    const goals = metrics(t.bot);
    const current = goals.find(g => g.tracking && g.id === job.id);
    if (t.bot && current) {
      const run = goalRun(current, t.id);
      updateTask(t.id, { bot: { ...t.bot, ...metricFields(goals.map(g => g === current ? run.goal : g)) } });
      prompt = botNote({ id: t.id, title: t.title, bot: { ...t.bot, job: 'Check the approved goal described below.' } }, ownerName(t), connectors, botNames(t), botPeers(t)) + run.prompt;
    } else {
      prompt = (t.bot ? botNote({ id: t.id, title: t.title, bot: t.bot }, ownerName(t), connectors, botNames(t), botPeers(t)) + kept : freshRunNote(t.title, state, ownerName(t), connectors)) + job.prompt + quietNote(ownerName(t), getSettings(t.owner ?? null).quietFyi) + care;
    }
  } else if (runModelOf(job, !!t.route)) runModels.set(taskId, runModelOf(job, !!t.route)!);
  void send(taskId, prompt, 'continue', 'system', undefined, { origin: { kind: 'automation', jobId: job.id } });
}

let timer: NodeJS.Timeout | null = null;
/** The person handed the server browser back after Take over (any client): the agent of the task it was taken from
 *  goes on. Only a task of the profile's own person, never an archived one. */
export function handBackMessage(note: string): string {
  const n = note.trim();
  return `I took over the server browser for a moment and handed it back${n ? `: ${/[.!?]$/.test(n) ? n : `${n}.`}` : '.'} Go on from the page as it is now.`;
}
onHandBack((profile, taskId, note) => {
  const task = getTask(taskId);
  if (!task || task.status === 'archived' || profileFor(task.owner ?? null) !== profile) return;
  void send(taskId, handBackMessage(note), 'continue', 'person', undefined, { person: task.owner ?? null }).catch(() => {});
});

export function startTimers() {
  if (timer) return;
  // Decision stacks (stackflow.ts): the person's picks reach the agent as Taskdesk's own messages, a few seconds after
  // each pick; picks that waited across a restart go out now.
  setStackSender((taskId, text) => send(taskId, text, 'continue', 'system'));
  setStackNames((person) => userName(person ?? null));
  resumeStackFlushes();
  tick();
  timer = setInterval(tick, 30_000);
  setInterval(() => void checkApprovals(approvalDeps), POLL_MS).unref();
  // Cards that close by themselves once the sign-in or step they wait for worked (cardwatch.ts).
  setInterval(() => void checkWatches(watchDeps), WATCH_POLL_MS).unref();
  // Server first, then the person's computer (placement.ts): the server's load, and turns that wait for room.
  if (isServer()) {
    startLoadSampler();
    setInterval(() => void retryPlaceWaits(), 20_000).unref();
    onMacReady(() => setTimeout(() => void retryPlaceWaits(), 5000).unref());
  }
  // Taskdesk memory: Claude Code's own memory folders into the store, at start and every 6 hours (memory.ts).
  startMemoryImport();
  // Smart order of Needs you (rank.ts): quietly, every 2 minutes, only for people who turned it on.
  setInterval(() => void rankTick(), 120_000).unref();
  // Heavy-job slots: the lists show which task waits for one (heavy.ts).
  if (heavyOn()) heavyPoll(() => listTasks().filter((t) => t.busy || t.heavyWait), (id, w) => updateTask(id, { heavyWait: w }));
}

const rankSeen = new Map<string, string>();
/** Smart order (rank.ts): per person who turned it on, a small model orders the tasks in Needs you; a changed set only. */
async function rankTick() {
  const now = Date.now();
  const byPerson = new Map<string, Task[]>();
  for (const t of listTasks()) {
    if (viewOf(t, now) !== 'input' || isPriority(t, now)) continue;
    const k = t.owner ?? '';
    byPerson.set(k, [...(byPerson.get(k) ?? []), t]);
  }
  for (const [person, list] of byPerson) {
    if (!asPerson(person || null, () => getSettings().smartOrder)) {
      for (const t of list) if (t.rank != null) updateTask(t.id, { rank: null });
      continue;
    }
    list.sort((a, b) => (a.viewAt ?? a.updatedAt) - (b.viewAt ?? b.updatedAt));
    const ids = list.slice(0, RANK_MAX).map((t) => t.id);
    const key = ids.join(',');
    if (ids.length < 2 || rankSeen.get(person) === key) continue;
    rankSeen.set(person, key);
    try {
      const out = await askSmall(RANK_SYSTEM, rankPrompt(list, now), list[0]);
      const order = readRank(out, ids);
      if (!order.length) { rankSeen.delete(person); continue; }
      for (const p of rankPatches(order, list)) updateTask(p.id, { rank: p.rank });
    } catch {
      rankSeen.delete(person);
    }
  }
}

// Reads the card watches share within one round (a few seconds): one kit call per person, not one per card.
const READ_MS = WATCH_POLL_MS / 2;
const connectorReads = new Map<string, { at: number; p: Promise<ConnectorSeen[] | null> }>();
const providerReads = new Map<string, { at: number; p: Promise<boolean | null> }>();
function cachedRead<T>(cache: Map<string, { at: number; p: Promise<T> }>, key: string, read: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < READ_MS) return hit.p;
  for (const [k, v] of cache) if (now - v.at >= READ_MS) cache.delete(k);
  const p = read().catch(() => null as T);
  cache.set(key, { at: now, p });
  return p;
}

/** Approval cards (approval.ts): Taskdesk asks each open card's `check`; a yes answers the card and the agent goes on. */
export const watchDeps: WatchDeps = {
  tasks: listTasks,
  events: getEvents,
  run: async (taskId, cmd) => {
    const t = getTask(taskId);
    // Only for tasks on this machine (the tool refuses the rest); a person who is gone gets no run as someone else.
    if (!t || t.place) return { code: null, out: '' };
    const owner = isMultiplayer() && t.owner ? (getPerson(t.owner) ?? null) : null;
    if (isMultiplayer() && !owner) return { code: null, out: '' };
    const r = await runGate(cmd, t.cwd, owner, t.id, COMMAND_TIMEOUT_MS);
    return { code: r.timedOut ? null : r.code, out: r.out };
  },
  tab: async (taskId, host) => {
    if (!isServer()) return null;
    const owner = getTask(taskId)?.owner ?? null;
    // The tab on the sign-in's site first; after a redirect to another site, the tab the agent used last.
    const tab = (await taskTab(owner, taskId, host).catch(() => null)) ?? (await taskTab(owner, taskId).catch(() => null));
    return tab ? { url: tab.url, title: tab.title } : null;
  },
  owner: (taskId) => getTask(taskId)?.owner ?? null,
  through: (taskId, ask, note) => {
    patchEvent(taskId, ask.id, { watch: { ...ask.watch, done: Date.now() } });
    void send(taskId, note, 'continue', 'system', ask.id);
  },
  who: (taskId) => ownerName(getTask(taskId)),
  // Derived watches (cardwatch.ts deriveWatch): read as the task's owner, names and states only, never a key's value.
  secretSince: (taskId, name, since, service = 'taskdesk') => {
    const t = getTask(taskId);
    if (!t || t.place) return null;
    if (isMultiplayer() && !(t.owner && getPerson(t.owner))) return null;
    const f = findSecret(pw(t.owner), name, service);
    return !!f && Math.max(f.item.updatedAt ?? 0, f.item.createdAt ?? 0) >= since;
  },
  // A person's connectors live in their own kit on a shared server (Settings › Connectors); elsewhere: cannot tell.
  // One kit read per person within a few seconds, for all their cards.
  connectors: (taskId) => {
    const t = getTask(taskId);
    const p = isMultiplayer() && t?.owner && !t.place ? getPerson(t.owner) : null;
    if (!p) return Promise.resolve(null);
    return cachedRead(connectorReads, p.id, async () => {
      const status = await gatewayStatus(p).catch(() => null);
      return status ? seenConnectors(summarizeLogins(withSeal(withVaultLevels(status, accountsOf(p.id)), p.id), []).connectors) : null;
    });
  },
  providers: (taskId) => {
    const owner = getTask(taskId)?.owner ?? null;
    return listProviders().map((p) => ({ id: p.id, names: [...new Set([p.name, KINDS[p.kind].label])], commands: loginCommandsOf(p, owner) }));
  },
  provider: (taskId, id) => {
    const t = getTask(taskId);
    const p = listProviders().find((x) => x.id === id);
    if (!t || t.place || !p) return Promise.resolve(null);
    if (isMultiplayer() && !(t.owner && getPerson(t.owner))) return Promise.resolve(null);
    return cachedRead(providerReads, `${t.owner ?? ''}\0${id}`, async () => signedInQuiet(p, t.owner ?? null));
  },
};

export const approvalDeps: ApprovalDeps = {
  tasks: listTasks,
  events: getEvents,
  approved: (taskId, ask) => {
    patchEvent(taskId, ask.id, { approval: { ...ask.approval, done: Date.now() } });
    void send(taskId, approvedNote(ask, ownerName(getTask(taskId))), 'continue', 'system', ask.id);
  },
  // No message to the agent: a fresh request now would end too while nobody looks. The card says it expired and its
  // "New request" option asks the agent for one when the person is there.
  expired: (taskId, ask) => {
    patchEvent(taskId, ask.id, { approval: { ...ask.approval, expired: Date.now() } });
    activity(taskId, 'access', `Approval request expired: ${ask.approval.label ?? ask.question}`);
  },
};

const JOB_TITLE_SYSTEM = 'You name scheduled jobs. Answer with only a short name for the job: 2 to 5 words, title case not needed, no quotes, no emoji, no period. Say what the job does, e.g. "Slack watch", "Weekly outbound report", "Morning summary", "Travel watch". Leave out the bot or assistant name.';

/** A short title for each scheduled job that has none (shown in the app instead of the prompt). One small-model
 *  call per job; a job that fails keeps no title and the app shows the prompt's start. */
/** The absolute path of a job's state file (statePath) in the task owner's home. */
export function stateFileOf(t: Pick<Task, 'id' | 'owner'>, jobId: string, stateTaskId = t.id): string {
  const p = t.owner ? getPerson(t.owner) : null;
  return statePathOf(t, jobId, stateTaskId).replace(/^~/, p ? personHome(p) : os.homedir());
}

/** A job's state file as the agent sees it ("~/..."): the old `~/.claude/workflow-state` file while only that one
 *  exists, else the provider-agnostic `~/.taskdesk/workflow-state` one. */
export function statePathOf(t: Pick<Task, 'id' | 'owner'>, jobId: string, stateTaskId = t.id): string {
  const p = t.owner ? getPerson(t.owner) : null;
  const home = p ? personHome(p) : os.homedir();
  const now = statePath(stateTaskId, jobId), old = legacyStatePath(stateTaskId, jobId);
  return !fs.existsSync(now.replace(/^~/, home)) && fs.existsSync(old.replace(/^~/, home)) ? old : now;
}

export async function nameJobs(taskId?: string): Promise<void> {
  for (const t of taskId ? [getTask(taskId)].filter((x): x is Task => !!x) : listTasks()) {
    for (const j of t.workflow?.jobs ?? []) {
      if (j.title) continue;
      const out = await askSmall(JOB_TITLE_SYSTEM, `The job runs on the cron "${j.cron}". Its instruction:\n${j.prompt.slice(0, 3000)}`, t).catch(() => '');
      // No answer (no small model, a failure): the prompt's first words, so a restart does not ask again.
      const title = out.replace(/["'`*.]/g, '').split('\n')[0].trim().slice(0, 48) || j.prompt.replace(/\s+/g, ' ').trim().split(/(?<=[.!?:])\s/)[0].slice(0, 48);
      const now = getTask(t.id);
      if (!now?.workflow) continue;
      updateTask(t.id, { workflow: { jobs: now.workflow.jobs.map((x) => (x.id === j.id && !x.title ? { ...x, title } : x)) } });
    }
  }
}

/** One quick answer from a given provider and model without a task (the dictation clean-up on a Codex or Antigravity
 *  subscription): a throwaway task in the home folder, owned by `person`, read-only, one turn. */
export async function askProviderOnce(provider: string, model: string, system: string, prompt: string, person: string | null | undefined): Promise<string> {
  const p = getProvider(provider);
  const owner = isMultiplayer() && person ? getPerson(person) : null;
  const cwd = owner ? personHome(owner) : os.homedir();
  const now = Date.now();
  const scratch = { id: `small-${randomUUID().slice(0, 8)}`, title: '', prompt, cwd, createdAt: now, updatedAt: now, provider: p.id, model: model || (p.models.find(Boolean) ?? ''), ...(person ? { owner: person } : {}) } as unknown as Task;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 20_000);
  try {
    return await oneShot(scratch, { system, prompt, small: true, maxTurns: 1, abort: ac, ...(model ? { model } : {}) });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One short answer from a small Claude model (Taskdesk's own decisions). Single-user: on this machine with its login.
 * Multiplayer: about a task it runs as the task's owner on their account (like the orchestrator); without a task it
 * uses the first usable account the company owns or shares with everyone; with none, `opts.person`'s own other
 * provider (Codex, Gemini, OpenRouter, …), else no answer.
 */
export async function askSmall(system: string, prompt: string, task?: Task, opts: { model?: string; person?: string | null } = {}): Promise<string> {
  // The Claude model: haiku for Taskdesk's own quick decisions; a caller may ask for another (the dictation clean-up: sonnet).
  const small = opts.model ?? 'haiku';
  const other = async (t: Task) => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 20_000);
    try {
      return await oneShot(t, { system, prompt, small: true, maxTurns: 1, abort: ac });
    } finally {
      clearTimeout(timer);
    }
  };
  // A task on another provider asks its own model (an install without Claude has no small Claude model to ask).
  if (task && getProvider(task.provider).kind !== 'claude') return other(task);
  // No Claude login at all: a question without a task (the To-dos tidy, the Auto place) goes to the person's default
  // provider for new tasks (Codex, OpenRouter, …) as a throwaway task in the home folder; none ready: no answer (the
  // callers have a rule for that), instead of a Claude Code that fails.
  if (!isMultiplayer() && !claudeConfigured(null)) {
    const use = smallAskProvider(null);
    if (!use) return '';
    const p = getProvider(use.provider);
    const now = Date.now();
    const scratch = { ...(task ?? {}), id: task?.id ?? `small-${randomUUID().slice(0, 8)}`, title: task?.title ?? '', prompt, cwd: task?.cwd ?? os.homedir(), createdAt: task?.createdAt ?? now, updatedAt: now, provider: p.id, model: use.model ?? p.models.find(Boolean) ?? '' } as unknown as Task;
    return other(scratch);
  }
  const p = getProvider('claude');
  const mp = isMultiplayer();
  const owner = mp && task ? taskOwner(task) : null;
  let env: Record<string, string>;
  let spawner: Awaited<ReturnType<typeof ownerSpawner>> | null = null;
  if (owner && task) {
    const login = await turnLogin(owner, task);
    spawner = await ownerSpawner(owner, task.id, task.cwd, login.env, undefined, `td-small-${randomUUID().replace(/-/g, '').slice(0, 16)}`);
    env = sdkEnv();
  } else if (mp) {
    const login = sharedLogin();
    if (!login) {
      // No shared Claude account: the person's own other provider, as their throwaway one-shot (a server where people
      // use ChatGPT or Gemini). No person known: no answer.
      const use = opts.person ? smallAskProvider(opts.person) : null;
      return use ? askProviderOnce(use.provider, use.model ?? '', system, prompt, opts.person) : '';
    }
    env = providerEnv(p, small, login.secrets);
  } else {
    env = providerEnv(p, small);
  }
  let text = '';
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 20_000);
  const q = query({
    prompt,
    options: {
      abortController: ac,
      cwd: owner && task ? task.cwd : os.homedir(),
      ...(spawner ? { spawnClaudeCodeProcess: spawner.spawn } : {}),
      model: small,
      // Router and folder picks are short classifications: low effort answers fast and seldom hits the timeout.
      effort: 'low',
      pathToClaudeCodeExecutable: claudeBin(),
      permissionMode: 'bypassPermissions',
      allowDangerouslySkipPermissions: true,
      settingSources: [],
      systemPrompt: system,
      tools: [],
      mcpServers: {},
      extraArgs: { 'strict-mcp-config': null },
      maxTurns: 1,
      persistSession: false,
      env,
    },
  });
  try {
    for await (const m of q as AsyncIterable<SDKMessage>) {
      observeUsage({ task: task?.id, person: task?.owner, kind: 'taskdesk', provider: p.kind }, m);
      if (m.type === 'result' && m.subtype === 'success') text = m.result;
    }
  } finally {
    clearTimeout(timer);
  }
  return text;
}
