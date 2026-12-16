import type { IBuffer, IBufferRange } from '@xterm/xterm';

// What a sign-in in the embedded terminal asks the person to do in a browser: the link to open and, for a device
// code sign-in (Codex's `login --device-auth` on a server, which has no browser of its own), the one-time code to type
// there. The terminal pane shows both above the output as a button and a copy line, so nobody has to select text in
// a terminal or knows that the link is meant for another device.

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

/** Terminal output without colors, cursor moves and window titles. */
export function plainText(out: string): string {
  return out.replace(ANSI, '').replace(/\r\n?/g, '\n');
}

const URL_RE = /https?:\/\/(?:\[[0-9a-f:.]+\]|[^\s"'<>`\]\)])[^\s"'<>`\]\)]*/gi;

function linkMatches(text: string) {
  return Array.from(text.matchAll(URL_RE), (m) => ({ index: m.index, text: m[0].replace(/[.,;:!?]+$/, '') }));
}

/** Every web link in the text, in order, without a trailing period or comma. */
export function linksIn(text: string): string[] {
  return linkMatches(text).map((m) => m.text);
}

/** xterm asks about one row (1-based), but a URL can span several soft wraps. */
export function terminalLinks(buffer: IBuffer, cols: number, y: number) {
  let first = y - 1;
  while (first > 0 && buffer.getLine(first)?.isWrapped) first--;

  // Keep spaces at the right edge. A real space there still separates two words.
  // Regex offsets count UTF-16 units, while xterm counts cells (including wide and combined glyphs).
  let line = '';
  const cells: number[] = [];
  const cell = buffer.getNullCell();
  for (let row = first; row < buffer.length; row++) {
    const part = buffer.getLine(row);
    if (!part || (row > first && !part.isWrapped)) break;
    for (let x = 0; x < cols; x++) {
      if (!part.getCell(x, cell) || !cell.getWidth()) continue;
      const chars = cell.getChars() || ' ';
      line += chars;
      for (let i = 0; i < chars.length; i++) cells.push(row * cols + x);
    }
  }

  const position = (n: number) => ({ x: n % cols + 1, y: Math.floor(n / cols) + 1 });
  const links: { text: string; range: IBufferRange }[] = [];
  for (const { index, text } of linkMatches(line)) {
    const start = position(cells[index]);
    const end = position(cells[index + text.length - 1]);
    if (start.y > y || end.y < y) continue;
    if (buffer.getLine(end.y - 1)?.getCell(end.x - 1, cell)?.getWidth() === 2) end.x++;
    links.push({ text, range: { start, end } });
  }
  return links;
}

export type SignIn = { url: string; code?: string };

/** The command line a terminal of the app echoes first (`$ <command>`, server/terminal.ts) is never output: its links
 *  (an installer's `https://claude.ai/install.sh`) are no sign-in page. */
const withoutCommands = (text: string) => text.split('\n').filter((l) => !/^\$ /.test(l)).join('\n');
/** A script to download (install.sh and the like) is never a sign-in page. */
const isScript = (u: string) => /\.(sh|ps1|py|rb)(?:[?#]|$)/i.test(u);

/** A loopback callback is not a sign-in page. URL normalizes host case and IPv6 address spelling. */
function isSignInLink(link: string): boolean {
  try {
    const { hostname } = new URL(link);
    return hostname !== 'localhost' && hostname !== 'localhost.' && hostname !== '[::1]' && !/^127(?:\.\d{1,3}){3}$/.test(hostname);
  } catch {
    return false;
  }
}

/** The last sign-in link in the output (the newest one counts), and the one-time code shown after the word "code". */
export function signInFrom(out: string, accept: (url: string) => boolean = () => true): SignIn | null {
  const text = withoutCommands(plainText(out));
  const urls = linksIn(text).filter((u) => isSignInLink(u) && !isScript(u) && accept(u));
  if (!urls.length) return null;
  const url = urls[urls.length - 1];
  // "Enter this one-time code (expires in 15 minutes)\n   ABCD-12345", or GitHub's "one-time code: 1A2B-3C4D" before its
  // link: the newest code-like word after the first mention of a code (a warning about the code may follow it).
  const from = text.search(/code/i);
  const codes = from < 0 ? [] : [...text.slice(from).matchAll(/\b([A-Z0-9]{4,}(?:-[A-Z0-9]{4,})+)\b/g)];
  const m = codes.length ? codes[codes.length - 1] : null;
  return m ? { url, code: m[1] } : { url };
}
