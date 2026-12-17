// The side pane's rules (SidePane.tsx): its tabs, the diff split per file, and the file view's modes. Pure, tested.

export type PaneTab = { kind: 'changes' } | { kind: 'files' } | { kind: 'file'; path: string };
export type Pane = { tabs: PaneTab[]; active: number };

export const tabKey = (t: PaneTab) => (t.kind === 'file' ? `file:${t.path}` : t.kind);

/** Open a tab: focus it when it is there, else add it after the active one. */
export function openTab(pane: Pane | null, tab: PaneTab): Pane {
  const tabs = pane?.tabs ?? [];
  const at = tabs.findIndex((t) => tabKey(t) === tabKey(tab));
  if (at >= 0) return { tabs, active: at };
  const pos = pane ? Math.min(pane.active + 1, tabs.length) : 0;
  const next = [...tabs.slice(0, pos), tab, ...tabs.slice(pos)];
  return { tabs: next, active: pos };
}

/** Close a tab; the one left of it (else right of it) becomes active. null when none is left. */
export function closeTab(pane: Pane, index: number): Pane | null {
  const tabs = pane.tabs.filter((_, i) => i !== index);
  if (!tabs.length) return null;
  const active = index < pane.active ? pane.active - 1 : index === pane.active ? Math.max(0, index - 1) : pane.active;
  return { tabs, active: Math.min(active, tabs.length - 1) };
}

/** A key (D, F) opens its tab, or closes the pane when that tab is the active one. */
export function toggleTab(pane: Pane | null, tab: PaneTab): Pane | null {
  if (pane && tabKey(pane.tabs[pane.active]) === tabKey(tab)) return null;
  return openTab(pane, tab);
}

export const tabLabel = (t: PaneTab) => (t.kind === 'changes' ? 'Changes' : t.kind === 'files' ? 'Files' : baseName(t.path));
export const baseName = (p: string) => p.split('/').filter(Boolean).pop() ?? p;
/** The breadcrumb of a path: each step with the path up to it. */
export const crumbs = (p: string) => p.split('/').filter(Boolean).map((name, i, all) => ({ name, path: all.slice(0, i + 1).join('/') }));
export const parentOf = (p: string) => p.split('/').filter(Boolean).slice(0, -1).join('/');
export const joinPath = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

export const isMarkdown = (p: string) => /\.(md|markdown|mdx)$/i.test(p);

export type DiffLine = { kind: 'add' | 'del' | 'ctx' | 'hunk' | 'meta'; text: string };
export type FileDiff = { path: string; adds: number; dels: number; lines: DiffLine[] };

const pathEscapes: Record<string, string> = { a: '\x07', b: '\b', t: '\t', n: '\n', v: '\v', f: '\f', r: '\r', '"': '"', '\\': '\\' };
const pathDecoder = new TextDecoder('utf-8', { ignoreBOM: true });

/** Git quotes paths with C escapes and writes non-ASCII UTF-8 bytes in octal. */
function unquoteGitPath(path: string): string {
  if (!path.startsWith('"') || !path.endsWith('"')) return path;
  return path.slice(1, -1).replace(/(?:\\[0-3][0-7]{2})+|\\([abtnvfr"\\])/g, (escaped, char: string | undefined) => {
    if (char !== undefined) return pathEscapes[char];
    const bytes = escaped.match(/[0-3][0-7]{2}/g) ?? [];
    return pathDecoder.decode(Uint8Array.from(bytes, (byte) => parseInt(byte, 8)));
  });
}

/** `git diff` output split per file, with + and − counts. */
export function splitDiff(diff: string): FileDiff[] {
  const files: FileDiff[] = [];
  let cur: FileDiff | null = null;
  let inHunk = false;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const destination = / ("b\/(?:[^"\\]|\\.)*")$/.exec(line)?.[1] ?? / (b\/.+)$/.exec(line)?.[1];
      cur = { path: destination ? unquoteGitPath(destination).slice(2) : line.slice(11), adds: 0, dels: 0, lines: [] };
      files.push(cur);
      inHunk = false;
      continue;
    }
    if (!cur) continue;
    if (!inHunk && (line.startsWith('+++ ') || line.startsWith('--- '))) {
      const path = unquoteGitPath(line.slice(4).split('\t', 1)[0]);
      if (line.startsWith('+++ ') && path.startsWith('b/')) cur.path = path.slice(2);
      continue;
    }
    if (!inHunk && line.startsWith('rename to ')) {
      cur.path = unquoteGitPath(line.slice('rename to '.length));
      continue;
    }
    if (!inHunk && /^(index |new file mode|deleted file mode|similarity index|rename from|old mode|new mode|Binary files)/.test(line)) {
      if (line.startsWith('Binary files')) cur.lines.push({ kind: 'meta', text: 'Binary file' }); // i18n-ignore: translated where shown (SidePane.tsx)
      continue;
    }
    if (line.startsWith('@@')) {
      inHunk = true;
      cur.lines.push({ kind: 'hunk', text: line });
    }
    else if (line.startsWith('+')) {
      cur.adds++;
      cur.lines.push({ kind: 'add', text: line.slice(1) });
    } else if (line.startsWith('-')) {
      cur.dels++;
      cur.lines.push({ kind: 'del', text: line.slice(1) });
    } else if (line.startsWith('\\')) continue;
    else if (line || cur.lines.length) cur.lines.push({ kind: 'ctx', text: line.slice(1) });
  }
  for (const f of files) while (f.lines.length && f.lines[f.lines.length - 1].kind === 'ctx' && !f.lines[f.lines.length - 1].text) f.lines.pop();
  return files;
}

/** The editor's text with the file's own line ends: a textarea turns every CRLF into LF. */
export function withLineEnds(edited: string, loaded: string): string {
  const crlf = loaded.split('\r\n').length - 1;
  return crlf > loaded.split('\n').length - 1 - crlf ? edited.replace(/\n/g, '\r\n') : edited;
}

/** The word for a git status code. */
export function statusWord(s: string): string {
  if (s === '??') return 'New';
  if (s.includes('U') || s === 'AA' || s === 'DD') return 'Conflict';
  if (s.includes('A')) return 'Added';
  if (s.includes('D')) return 'Deleted';
  if (s.includes('R')) return 'Renamed';
  return 'Changed';
}

/** "512 B", "12 KB", "1.5 MB". A size that rounds to 1024 KB (from 1023.5 KB on) reads as MB: "1.0 MB", not "1024 KB". */
export const humanSize = (n: number) => (n < 1024 ? `${n} B` : Math.round(n / 1024) < 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
