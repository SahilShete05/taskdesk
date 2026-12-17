// Folder references in the reply box: "@" at the start of a word opens a picker of the task folder's subfolders and
// the other folders; a pick puts "@<path>/" into the text at the cursor, where the agent reads it as a path.
// Subfolders are relative to the task's folder (the agent's working folder), other folders are full paths with ~ for
// the home folder. Pure, tested in folderrefs.test.ts; the picker is FolderRefPicker in FolderRef.tsx.
import { fold } from './search.ts';

/** Where an "@" just typed starts a folder reference: the index of the "@" when it stands right before `caret` at
 *  the start of the text or after a space or line break, else -1 (an e-mail address or "a@b" opens nothing). */
export function atTrigger(text: string, caret: number): number {
  const at = caret - 1;
  if (at < 0 || text[at] !== '@') return -1;
  return at === 0 || /\s/.test(text[at - 1]) ? at : -1;
}

/** The label a picked folder puts into the text. */
export function folderLabel(path: string): string {
  return `@${path.replace(/\/+$/, '')}/`;
}

/** The text with `label` in place of text[from, to) (the typed "@", or nothing), with a space after it unless one
 *  follows already; `caret` is right after that space. */
export function insertFolder(text: string, from: number, to: number, label: string): { text: string; caret: number } {
  const before = text.slice(0, from);
  const after = text.slice(to);
  const lead = before && !/\s$/.test(before) ? ' ' : '';
  const tail = /^\s/.test(after) ? '' : ' ';
  const out = `${before}${lead}${label}${tail}${after}`;
  return { text: out, caret: before.length + lead.length + label.length + (tail ? 1 : 0) };
}

/** Folders that fit a search: every word of `q` must be in the path; the ones whose last part starts with the
 *  search come first, then shallow ones; the order stays otherwise. */
export function matchFolders(paths: string[], q: string, max = 60): string[] {
  // A name typed in plain letters finds it: "calisma" finds "Çalışma", "cafe" finds "Café".
  const words = fold(q).split(/[\s/]+/).filter(Boolean);
  if (!words.length) return paths.slice(0, max);
  const last = words[words.length - 1];
  const hits = paths.filter((p) => {
    const l = fold(p);
    return words.every((w) => l.includes(w));
  });
  const name = (p: string) => fold(p).split('/').pop() ?? '';
  const rank = (p: string) => (name(p).startsWith(last) ? 0 : name(p).includes(last) ? 1 : 2) * 100 + p.split('/').length;
  return hits
    .map((p, i) => ({ p, i, r: rank(p) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .slice(0, max)
    .map((x) => x.p);
}

/** A full path for the label: the home folder as ~ (macOS /Users/<name>, Linux /home/<name>). */
export function homePath(p: string): string {
  return p.replace(/^\/(Users|home)\/[^/]+(?=\/|$)/, '~');
}
