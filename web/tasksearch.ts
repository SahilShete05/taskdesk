// What the service finds in the archive for the search box (App.tsx). The list holds an archived task's prompt and
// brief cut (server/tasklist.ts ARCHIVED_TEXT) while the service searches them whole, so the app's own filter
// must not hide what it found. Pure, tested in tasksearch.test.ts.

import { matches } from './search.ts';

/** Same terms as the server archive search, over the fields already in the chat list. */
export const taskMatches = (t: { title: string; cwd: string; prompt: string; brief?: string }, q: string) =>
  matches([t.title, t.cwd, t.prompt, t.brief], q);

/** What the service found in the archive for one search. */
export type ArchiveFound = { q: string; ids: ReadonlySet<string> };

/** An archived task the service found for what is in the search box now. */
export const foundInArchive = (t: { id: string; status?: string }, q: string, found: ArchiveFound) =>
  t.status === 'archived' && found.q === q.trim() && found.ids.has(t.id);

/**
 * Asks the service for one search after a short pause. The returned cleanup drops the timer, and an answer that comes
 * after it: a slow answer for an earlier search must not take the place of a newer one.
 */
export function askArchive<P>(ask: () => Promise<P>, got: (page: P) => void, ms = 250): () => void {
  let stale = false;
  const timer = setTimeout(
    () =>
      void ask()
        .then((page) => {
          if (!stale) got(page);
        })
        .catch(() => {}),
    ms,
  );
  return () => {
    stale = true;
    clearTimeout(timer);
  };
}
