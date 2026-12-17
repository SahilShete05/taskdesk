// Safeguard against one-off (non-Bot) tasks silently staying permanent recurring workflows:
// any task can call `schedule` to watch a build or check a status, and then forget the cron is still
// firing after the wait is over (even Archive leaves `workflow.jobs` running).
// Bots (`task.bot`) and channel tasks (`task.channel`, e.g. WhatsApp/Inbox) are meant to have
// standing schedules and are excluded, and so is the nightly care job of the nightly care task (retro.ts).
import type { Task } from './store.ts';
import { isRetroJob } from './retro.ts';
import { careForJob } from './care.ts';

export type WorkflowJob = NonNullable<Task['workflow']>['jobs'][number];
type ScheduleTask = Pick<Task, 'bot' | 'channel' | 'workflow' | 'owner' | 'quiet'>;

/** Active (unpaused) scheduled jobs on a normal (non-Bot, non-channel) task; empty for Bots/channels. The nightly care
 *  job never counts: on the nightly care task (`quiet`), a retro job for the task's owner (the scheduler's check). */
export function activeNonBotJobs(task: ScheduleTask | undefined | null): WorkflowJob[] {
  if (!task || task.bot || task.channel) return [];
  return (task.workflow?.jobs ?? []).filter((j) => !j.paused && !(task.quiet && isRetroJob(j.prompt) && careForJob(j.prompt, task.owner ?? null)));
}

/** Short human-readable label for a scheduled job: its title, or the first line of its prompt. */
export function jobLabel(job: Pick<WorkflowJob, 'title' | 'prompt' | 'cron'>): string {
  const title = job.title?.trim();
  if (title) return title;
  const first = (job.prompt ?? '').replace(/\s+/g, ' ').trim();
  if (!first) return job.cron;
  return first.length > 48 ? `${first.slice(0, 47)}…` : first;
}

// One-line summary of active jobs, e.g. `"Master CI watch" (*/10 * * * *)`.
export function formatJobList(jobs: Pick<WorkflowJob, 'title' | 'prompt' | 'cron'>[]): string {
  return jobs.map((j) => `"${jobLabel(j)}" (${j.cron})`).join(', ');
}

/** Key identifying the current set of active jobs so `report_done` turns back once per job set. */
export function jobSetKey(jobs: Pick<WorkflowJob, 'id'>[]): string {
  return jobs
    .map((j) => j.id)
    .sort()
    .join(',');
}

/** System-prompt note appended to non-Bot tasks that still have active recurring jobs (all engines). */
export function nonBotScheduleNote(task: ScheduleTask | undefined | null, n: string): string {
  const jobs = activeNonBotJobs(task);
  if (!jobs.length) return '';
  const list = jobs.map((j) => `- ${jobLabel(j)} (\`${j.cron}\`)`).join('\n');
  return `\n\n# Active schedule on this chat\nThis is a normal chat (not a Bot), and it still has ${jobs.length === 1 ? 'a recurring scheduled job' : `${jobs.length} recurring scheduled jobs`} running in the background (even after \`report_done\` or Archive):\n${list}\nIf ${jobs.length === 1 ? 'this monitor is' : 'these monitors are'} no longer needed, call \`unschedule\` so it stops burning tokens, or ask ${n} whether to stop it. Standing monitors that should run indefinitely belong on a Bot, not on a one-off chat.`;
}

/** One-time refusal returned by `report_done` when a non-Bot task still has active recurring jobs. */
export function notDoneWhileScheduled(n: string, jobs: Pick<WorkflowJob, 'title' | 'prompt' | 'cron'>[]): string {
  const list = formatJobList(jobs);
  return `Not reported yet: this is not a Bot, and it still has ${jobs.length === 1 ? 'an active recurring job' : `${jobs.length} active recurring jobs`} that will keep running even after ${n} archives the chat: ${list}. If the monitor or wait is finished, call \`unschedule\` first, then call \`report_done\`. If the schedule really should keep running on this chat, call \`report_done\` again unchanged.`;
}

/** Short reminder appended to `ask_user`'s tool result when a non-Bot task has active recurring jobs. */
export function askScheduleReminder(jobs: Pick<WorkflowJob, 'title' | 'prompt' | 'cron'>[]): string {
  if (!jobs.length) return '';
  return `\nNote: this non-Bot chat still has ${jobs.length === 1 ? 'an active recurring job' : `${jobs.length} active recurring jobs`} (${formatJobList(jobs)}). If no longer needed, call \`unschedule\` when you continue.`;
}
