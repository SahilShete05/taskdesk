// The task list as the apps load it (GET /api/tasks on the web and the phone listener). A server's list grew to
// several MB: hundreds of archived tasks, and per task fields only the open task needs (its session's slash
// commands, connectors, subagents). Over Tailscale or mobile data that was the seconds before the phone app showed
// anything, every 4 s again. So a list is slim (no session details), the archive comes in pages as the person scrolls,
// and the answer is gzipped with an ETag, so an unchanged list costs one small 304. Pure, tested in tasklist.test.ts.

import type { Task } from './store.ts';
import { viewFor } from '../web/view.ts';
import { HEAVY } from '../web/tasksync.ts';
import { matches as searchMatches } from '../web/search.ts';

export { HEAVY };

/** How much of an archived task's prompt and brief the list keeps (search and the row's preview). */
export const ARCHIVED_TEXT = 600;

/** A task for a list: without its session details; an archived one also with its prompt and brief cut. */
export function slimTask<T extends Partial<Task>>(t: T): T {
  const out: Record<string, unknown> = { ...t };
  for (const k of HEAVY) delete out[k];
  if (t.status === 'archived') {
    for (const k of ['prompt', 'brief'] as const) {
      const v = out[k];
      if (typeof v === 'string' && v.length > ARCHIVED_TEXT) out[k] = v.slice(0, ARCHIVED_TEXT);
    }
  }
  return out as T;
}

/** `?archived=none`: the list without the archive (the apps load it in pages, `archivePage`). Without it the whole
 *  list as before (older apps, agents). */
export const withoutArchive = (url: URL) => url.searchParams.get('archived') === 'none';

/** How long an archived task stays in the list without the archive: Undo, the toast and "Agent finished" find it. */
export const RECENT_ARCHIVE = 24 * 3600_000;

/**
 * Whether a task is in the list without the archive: every task that is not archived, and the archived ones the apps
 * still show outside the Archive: a workflow's (its runs go on, Workflows), a Bot, open to-dos of its done card
 * ("Your to-dos" across tasks), and one archived in the last day.
 */
export function inActiveList(t: Pick<Task, 'status' | 'archivedAt' | 'updatedAt' | 'workflow' | 'bot' | 'openTodos'>, now = Date.now()): boolean {
  if (t.status !== 'archived') return true;
  if (t.workflow?.jobs?.length || t.bot || t.openTodos?.length) return true;
  return now - archivedTime(t) < RECENT_ARCHIVE;
}

/** The list a request asks for: all of it, or without the archive (`inActiveList`). */
export const listOf = <T extends Parameters<typeof inActiveList>[0]>(all: T[], url: URL, now = Date.now()) => (withoutArchive(url) ? all.filter((t) => inActiveList(t, now)) : all);

/** When a task went into the archive: the archive's order (newest first), as the apps sort it. */
export const archivedTime = (t: Pick<Task, 'archivedAt' | 'updatedAt'>) => t.archivedAt ?? t.updatedAt;

export const PAGE = 50;
export const MAX_PAGE = 200;

export type ArchivePage<T> = { tasks: T[]; /** The cursor of the next page, null at the end. */ next: string | null; /** How many tasks the archive holds (matching `q`). */ total?: number };

/** Every term somewhere in the task's title, prompt, brief, folder or id (case and accents do not count). */
export function matches(t: Pick<Task, 'id' | 'title' | 'prompt' | 'cwd'> & { brief?: string }, q: string): boolean {
  return searchMatches([t.title, t.prompt, t.brief, t.cwd, t.id], q);
}

/**
 * One page of the archive, newest first. `before`: the cursor of the page before (`<time>_<id>`, from `next`);
 * `limit`: how many (default 50, at most 200); `q`: only tasks that match all its words. The cursor is a position,
 * not an offset, so a task archived meanwhile neither repeats nor skips a row.
 */
export function archivePage<T extends Pick<Task, 'id' | 'title' | 'prompt' | 'cwd' | 'status' | 'archivedAt' | 'updatedAt'> & { brief?: string }>(
  list: T[],
  opts: { before?: string | null; limit?: number | null; q?: string | null },
): ArchivePage<T> {
  const asked = Math.floor(Number(opts.limit));
  const limit = Math.min(MAX_PAGE, asked > 0 ? asked : PAGE);
  const cur = parseCursor(opts.before);
  const q = opts.q ?? '';
  let total = 0;
  const after: T[] = [];
  for (const t of list) {
    if (t.status !== 'archived' || !matches(t, q)) continue;
    // The total includes earlier pages, but only the remaining rows need sorting.
    total++;
    if (!cur || archivedTime(t) < cur.time || (archivedTime(t) === cur.time && t.id < cur.id)) after.push(t);
  }
  after.sort((a, b) => archivedTime(b) - archivedTime(a) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  const tasks = after.slice(0, limit);
  const last = tasks[tasks.length - 1];
  return { tasks, next: after.length > limit && last ? `${archivedTime(last)}_${last.id}` : null, total };
}

/** Counts for the Archive tile, before pagination. A scheduled workflow stays in Scheduled and a handover
 *  offered to the viewer stays in Needs you. The web sidebar gives ended Bots a section of their own. */
export function archiveCounts(list: Task[], person: string | null, admin: boolean) {
  let total = 0, mine = 0, chats = 0, myChats = 0;
  for (const t of list) {
    if (t.status !== 'archived' || viewFor(t, person) !== 'archived') continue;
    total++;
    if (!t.bot) chats++;
    if (person === null || (t.owner ? t.owner === person : admin)) {
      mine++;
      if (!t.bot) myChats++;
    }
  }
  return { total, mine, chats, myChats };
}

export function parseCursor(s: string | null | undefined): { time: number; id: string } | null {
  const m = /^(\d{1,16})_([0-9a-z-]{1,64})$/.exec(String(s ?? ''));
  return m ? { time: Number(m[1]), id: m[2] } : null;
}

/** The archive page's query from a request URL. */
export const archiveQuery = (url: URL) => ({ before: url.searchParams.get('before'), limit: Number(url.searchParams.get('limit')) || null, q: url.searchParams.get('q') });
