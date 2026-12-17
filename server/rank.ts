// Smart order: a small model quietly ranks the tasks that wait in Needs you, so the most important ones sit at the top.
// Runs in the background (a timer in runner.ts), only for people who turned `smartOrder` on. It shows nothing but the
// order: the result is `Task.rank` (1 = most important), which web/priority.ts `rankFirst` sorts by. Pure parts here, tested.

import type { Task } from './store.ts';
import { clip } from '../web/imagerefs.ts';

/** At most this many tasks go to the model in one call (the oldest waiting ones first, the rest keep their order). */
export const RANK_MAX = 30;

export const RANK_SYSTEM = `You order tasks that wait for one person by how much they should look at them first.
Most important first: a blocker for other work or a deadline, then a decision that lets an agent go on, then a finished result, then an FYI.
Answer with the task ids only, one per line, most important first. No other text.`;

/** One line per task for the model: id, title, what it waits for, how long. */
export function rankPrompt(tasks: Pick<Task, 'id' | 'title' | 'pending' | 'updatedAt' | 'viewAt'>[], now = Date.now()): string {
  return tasks
    .slice(0, RANK_MAX)
    .map((t) => `${t.id} | ${clip(t.title, 80)} | ${t.pending ?? 'card'} | waiting ${Math.max(0, Math.round((now - (t.viewAt ?? t.updatedAt)) / 60_000))} min`)
    .join('\n');
}

/** The ids in the model's answer, in order, only known ones, each once. Unknown or missing ids are ignored. */
export function readRank(answer: string, ids: string[]): string[] {
  const known = new Set(ids);
  const out: string[] = [];
  for (const line of answer.split('\n')) {
    const id = line.trim().split(/[\s|,]/)[0]?.replace(/^[-*\d.)]+\s*/, '') || line.trim().split(/[\s|,]/)[0];
    for (const cand of [id, ...line.split(/[\s|,]+/)]) {
      if (cand && known.has(cand) && !out.includes(cand)) {
        out.push(cand);
        break;
      }
    }
  }
  return out;
}

/** The new ranks: ranked ids 1..n; every other task that had a rank loses it. Returns only what changes. */
export function rankPatches(order: string[], current: { id: string; rank?: number | null }[]): { id: string; rank: number | null }[] {
  const want = new Map(order.map((id, i) => [id, i + 1]));
  const out: { id: string; rank: number | null }[] = [];
  for (const t of current) {
    const r = want.get(t.id) ?? null;
    if ((t.rank ?? null) !== r) out.push({ id: t.id, rank: r });
  }
  return out;
}
