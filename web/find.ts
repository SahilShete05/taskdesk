// ⌘F in a task: find text in its chat. Pure parts (tested in find.test.ts); the bar is ChatFind.tsx.
import { fold as searchFold, foldMap } from "./search.ts";

/** The event App sends on ⌘F (or Ctrl+F) while a task is open. */
export const OPEN_FIND = "taskdesk:find";

/** Case- and accent-insensitive, the one rule of every search (web/search.ts `fold`): "strasse" finds "Straße",
 *  "istanbul" finds "İstanbul", "cafe" finds "Café". */
export const fold = searchFold;

/** Whether `text` contains `query` (already folded, see `fold`): the sidebar's task search. */
export const hasFolded = (text: string, q: string) => fold(text).includes(q);

/** Where `query` occurs in `text`: [start, end) of the original text, folded (`fold`), no overlaps. The end can lie
 *  further than start + query.length ("ss" covers one "ß"). An empty query finds nothing. */
export function matchRanges(text: string, query: string): [number, number][] {
  const q = fold(query);
  if (!q.trim()) return [];
  const m = foldMap(text);
  const out: [number, number][] = [];
  for (let i = m.text.indexOf(q); i >= 0; i = m.text.indexOf(q, i + q.length)) {
    const start = m.from[i]!;
    if (start >= (out.at(-1)?.[1] ?? 0)) out.push([start, m.to[i + q.length - 1]!]);
  }
  return out;
}

/** Where `query` occurs in `text`: start offsets (see `matchRanges`). */
export const matchesIn = (text: string, query: string): number[] => matchRanges(text, query).map((r) => r[0]);

/** The next match index after a step (↵ = +1, ⇧↵ = -1), wrapping around; -1 when there is none. */
export function stepMatch(current: number, count: number, step: 1 | -1): number {
  if (count <= 0) return -1;
  if (current < 0) return step === 1 ? 0 : count - 1;
  return (current + step + count) % count;
}

/** The counter text: "3 of 12", "No results", or nothing while the field is empty. */
export function findCount(current: number, count: number, query: string): string {
  if (!query.trim()) return "";
  if (count === 0) return "No results";
  return `${current + 1} of ${count}`;
}
