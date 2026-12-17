// Cheap scheduled runs (WorkflowJob.gate / fresh / model). A gate is a shell command that runs as the task's user
// before a scheduled run: a quiet run then costs a process start instead of an agent turn with the task's whole chat.
//
//   exit 0                          → the run starts; the gate's output goes along with the prompt
//   exit 1, or a line TASKDESK_SKIP → no run, nothing in the chat (like `test`, `grep -q`, `jq -e`)
//   any other exit, a timeout       → the run starts with a note that the gate failed (a broken gate never hides a run)
//   a TASKDESK_SKIP line, then a timeout → no run: the gate had already answered (gateFailure logs no failure either)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { runAs, type RunAsPerson } from './runas.ts';

export const SKIP_CODE = 1;
export const SKIP_MARKER = 'TASKDESK_SKIP';
const GATE_TIMEOUT = 60_000;
const MAX_OUT = 4000;
const SKIP_LINE = new RegExp(`^${SKIP_MARKER}\\b`, 'm');

export type GateResult = { code: number | null; out: string; err: string; timedOut: boolean };
export type GateDecision = { run: false } | { run: true; note: string };

/** What a gate's result means for the run (pure). */
export function gateDecision(r: GateResult): GateDecision {
  if ((!r.timedOut && r.code === SKIP_CODE) || SKIP_LINE.test(r.out)) return { run: false };
  const out = r.out.trim().slice(-MAX_OUT);
  if (!r.timedOut && r.code === 0) return { run: true, note: out ? `\n\n[Taskdesk: the gate of this run printed:]\n${out}` : '' };
  const why = r.timedOut ? `did not finish in ${GATE_TIMEOUT / 1000} s` : `exited with ${r.code}`;
  const err = r.err.trim().slice(-1000);
  return { run: true, note: `\n\n[Taskdesk: the gate of this run ${why}, so the run starts anyway. Check the gate command (it is in the schedule).${err ? `\nIts error output: ${err}` : ''}${out ? `\nIts output: ${out}` : ''}]` };
}

/** A gate that went wrong, for the care failure log (care.ts; pure): a timeout, or an exit other than 0 (run) and 1 /
 *  TASKDESK_SKIP (skip). null: the gate worked. */
export function gateFailure(r: GateResult): 'gate-timeout' | 'gate-error' | null {
  // As gateDecision: exit 1 after a timeout is not a skip (the shell can exit before a child closes its output).
  if ((!r.timedOut && r.code === SKIP_CODE) || SKIP_LINE.test(r.out)) return null;
  if (r.timedOut) return 'gate-timeout';
  if (r.code === 0) return null;
  return 'gate-error';
}

/** Runs the gate as the task's user: in multiplayer through the run-as wrapper, else as this service's user. */
/** `TASKDESK_TASK` and `TASKDESK_JOB` (stable when the job moves to a Bot) are in the gate's environment. */
export function runGate(cmd: string, cwd: string, owner: RunAsPerson | null, taskId: string, timeout = GATE_TIMEOUT, jobId = ''): Promise<GateResult> {
  const dir = fs.existsSync(cwd) ? cwd : os.homedir();
  return new Promise((resolve) => {
    let child;
    try {
      child = owner
        ? runAs(owner, 'pty', ['-c', cmd], { cwd: dir, env: { TASKDESK_TASK: taskId, TASKDESK_JOB: jobId } })
        : spawn('/bin/bash', ['-c', cmd], { cwd: dir, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: os.homedir(), USER: os.userInfo().username, LANG: process.env.LANG ?? 'C.UTF-8', TASKDESK_TASK: taskId, TASKDESK_JOB: jobId } });
    } catch (e) {
      resolve({ code: null, out: '', err: e instanceof Error ? e.message : String(e), timedOut: false });
      return;
    }
    if (owner) child.stdin?.end();
    let out = '';
    let err = '';
    let timedOut = false;
    child.stdout?.setEncoding('utf8').on('data', (d: string) => {
      out += d;
      if (out.length <= 64_000) return;
      // A skip line the trim cuts off still counts: it stays in front of the kept end.
      out = (SKIP_LINE.test(out) ? `${SKIP_MARKER}\n` : '') + out.slice(-64_000);
    });
    child.stderr?.setEncoding('utf8').on('data', (d: string) => (err = (err + d).slice(-8_000)));
    let settled = false;
    let late: NodeJS.Timeout | undefined;
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(late);
      resolve({ code, out, err, timedOut });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      // Without the wrapper the command runs in a process group of its own: end all of it (a stalled `curl | jq`
      // would keep the pipes open otherwise). The wrapper's own kill ends its whole unit.
      if (!owner && child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      } else child.kill('SIGKILL');
      // A child that holds the pipes anyway does not keep the caller waiting.
      late = setTimeout(() => finish(null), 2_000);
    }, timeout);
    child.on('error', (e: Error) => (err += e.message));
    child.on('close', (code: number | null) => finish(code));
  });
}

/** The file a fresh run keeps its memory between runs in (in the home of the user the session runs as). */
export const statePath = (taskId: string, jobId: string) => `~/.taskdesk/workflow-state/${taskId}-${jobId}.md`;
/** Where state files were before they moved out of `~/.claude` (provider-agnostic paths). A job whose file is still
 *  there keeps using it (`stateFileOf` in runner.ts), so it does not lose its memory. Remove after 2027-06-30. */
export const legacyStatePath = (taskId: string, jobId: string) => `~/.claude/workflow-state/${taskId}-${jobId}.md`;

/** The start of the one line a scheduled run ends with when it found nothing for the person. */
export const QUIET_PREFIX = 'Quiet:';

/** The start of the one line a scheduled run ends with when it could not do its work (blocked, a tool or access failed). */
export const FAILED_PREFIX = 'Failed:';
/** Failed runs in a row after which Taskdesk pauses the job and asks the person once. */
export const FAIL_PAUSE = 3;

/** A scheduled run's last text says it failed: one line that starts with `Failed:`. */
export function isFailedEnd(lastText: string): boolean {
  const t = lastText.trim();
  return /^failed:/i.test(t) && !t.includes('\n');
}

/** What a job's failure count becomes after a run, and whether the job pauses now (pure). */
export function afterRun(failures: number | undefined, failed: boolean): { failures: number; pause: boolean } {
  if (!failed) return { failures: 0, pause: false };
  const n = (failures ?? 0) + 1;
  return { failures: n, pause: n >= FAIL_PAUSE };
}

/** Jobs that run more often than this need a gate (a quiet check costs a process start, not an agent turn). */
export const GATE_MIN_GAP = 60 * 60_000;

/** The shortest time between two runs of a cron in the next week (ms); null for an invalid cron. `next`: nextCron. */
export function minGap(cron: string, next: (cron: string, from: number) => number | null, from = Date.now()): number | null {
  let at = next(cron, from);
  if (at === null) return null;
  let gap = Infinity;
  const end = at + 7 * 24 * 3_600_000;
  for (let i = 0; i < 2100 && at < end; i++) {
    const n = next(cron, at);
    if (n === null) break;
    gap = Math.min(gap, n - at);
    at = n;
  }
  return gap;
}

/** Connectors a fresh run of a job gets (WorkflowJob.connectors): cleaned names, null = all (jobs from before). */
export function jobConnectors(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  return [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter((x) => /^[a-z0-9][a-z0-9._-]{0,79}$/i.test(x)))];
}

/** The servers of a fresh run limited to the job's connectors; `keep`: always there (Taskdesk's own tools). */
export function limitServers<T>(servers: Record<string, T>, allowed: string[] | null, keep: string[] = ['taskdesk']): Record<string, T> {
  if (!allowed) return servers;
  return Object.fromEntries(Object.entries(servers).filter(([name]) => keep.includes(name) || allowed.includes(name)));
}

/**
 * A scheduled run's last text says "nothing for the person": one line that starts with `Quiet:`, or no text at all.
 * `fyi` (the person's quietFyi setting, on by default): the run decided itself that its report is of low impact, so a
 * report whose last line starts with `Quiet:` counts too; the report stays in the chat, the task goes back to Workflows.
 */
export function isQuietEnd(lastText: string, fyi = false): boolean {
  const t = lastText.trim();
  if (!t || (/^quiet:/i.test(t) && !t.includes('\n'))) return true;
  return fyi && /^quiet:/i.test(t.split('\n').pop()!.trim());
}

/** The chat line to hide after a scheduled run: its own quiet end ("Quiet: …") when it is the whole message, the newest
 *  assistant message with that text. A quiet report (text above the Quiet line) stays: the person may read it later. */
export function quietLineToHide(events: { id: string; kind: string; text?: string }[], lastText: string): string | null {
  if (!lastText.trim() || !isQuietEnd(lastText)) return null;
  return [...events].reverse().find((e) => e.kind === 'assistant' && e.text === lastText)?.id ?? null;
}

type Pending = 'ask' | 'done' | 'reply' | 'stopped' | 'error' | 'limit' | null;

/**
 * A done report in a workflow task (a scheduled run, or the turn after the person answered its card) with nothing left
 * to decide: no next steps and no to-dos. It goes back to Workflows by itself, as if the person clicked "Back to
 * Workflows"; the summary stays in the chat. Only a done card with something to pick or do shows under Needs you.
 */
export function doneBackToWorkflows(jobs: number, done: { nextSteps?: unknown[]; todos?: unknown[] }): boolean {
  return jobs > 0 && !done.nextSteps?.length && !done.todos?.length;
}

/**
 * Where a workflow task goes after a scheduled run (or the turn that set the schedule up) that ended in plain text:
 * the pending it gets. Every end with something for the person shows the task under Needs you ('reply'); only the
 * quiet end puts it back into Workflows. A quiet run keeps what was waiting for the person before it (a reply or a
 * done card not yet put away), unless they had sent the task back (archived). An open card always counts.
 */
export function workflowEnd(lastText: string, openCards: number, prior?: { status: string; pending: Pending }, fyi = false): Pending {
  if (openCards) return 'ask';
  // A failed run is quiet too: Taskdesk counts them and asks once after FAIL_PAUSE in a row (runner.ts).
  if (!isQuietEnd(lastText, fyi) && !isFailedEnd(lastText)) return 'reply';
  if (prior && prior.status !== 'archived' && (prior.pending === 'reply' || prior.pending === 'done')) return prior.pending;
  return null;
}

/** Added to every scheduled run's message: how to end a run that has nothing for the person. `fyi` (the person's
 *  quietFyi setting): the run also decides itself whether a report is worth a place under Needs you. */
export const quietNote = (n: string, fyi = false) =>
  fyi
    ? `\n\n[Taskdesk: you decide whether ${n} must see this run. Needs you is only for what ${n} must act on, decide or would want to know now: a decision or approval, a risk, money, a message from a person to answer, something that went wrong and needs ${n}. Routine work done as planned, a short FYI, nothing new: end with a last line that starts with "${QUIET_PREFIX}" (e.g. "${QUIET_PREFIX} merged #12, nothing else needs ${n}.") and no tool call; a short report above that line may stay, ${n} can read it in the chat, and the chat stays in Scheduled. When the run could not do its work (blocked, a tool, login or access failed), end with one line that starts with "${FAILED_PREFIX}" and the reason, and no card: after ${FAIL_PAUSE} failed runs in a row Taskdesk pauses this schedule and asks ${n} once. Any other end shows this chat to ${n} under Needs you.]`
    : `\n\n[Taskdesk: when this run has nothing for ${n}, end with one line that starts with "${QUIET_PREFIX}" (e.g. "${QUIET_PREFIX} no new mail since 09:00.") and no tool call; the chat then stays in Scheduled. When the run could not do its work (blocked, a tool, login or access failed), end with one line that starts with "${FAILED_PREFIX}" and the reason, and no card: after ${FAIL_PAUSE} failed runs in a row Taskdesk pauses this schedule and asks ${n} once. Any other end shows this chat to ${n} under Needs you.]`;
