// One search rule for every list in Taskdesk (docs/search.md): how a query is folded, cut into terms, matched,
// ranked and highlighted. The cases are in web/search.cases.json, run here (search.test.ts), on the iPhone
// (ios/Taskdesk/SearchMatch.swift, SearchMatchTests) and on Android (SearchMatch.kt, SearchMatchTest): change the
// three together. Offsets are UTF-16 units (JavaScript and Kotlin strings, Swift's `utf16` view).

/** The fields of one row: the first is its title (ranks highest), the rest are searched too (notes, folder, key…). */
export type Fields = string | readonly (string | null | undefined)[];

/** A highlight: [start, end) in the original text. */
export type Range = [number, number];

/** Letters that do not come apart under NFD, and the final sigma. Both cases, so the order with lower case does not matter. */
const SPECIAL: Readonly<Record<string, string>> = {
  ß: "ss", ẞ: "ss", æ: "ae", Æ: "ae", œ: "oe", Œ: "oe", ø: "o", Ø: "o", ł: "l", Ł: "l",
  đ: "d", Đ: "d", ð: "d", Ð: "d", þ: "th", Þ: "th", ı: "i", İ: "i", ς: "σ",
};

/** The combining accents NFD splits off Latin, Greek and Cyrillic letters (U+0300–U+036F). Only these are dropped:
 *  the kana's voicing marks and other scripts' signs change the letter, so they stay. */
const isAccent = (u: number) => u >= 0x300 && u <= 0x36f;

/** Whitespace, the same list on every platform (JavaScript's \s and Kotlin's isWhitespace differ on no-break spaces). */
export function isSpace(u: number): boolean {
  return u === 0x20 || (u >= 0x09 && u <= 0x0d) || u === 0x85 || u === 0xa0 || u === 0x1680 || (u >= 0x2000 && u <= 0x200a) ||
    u === 0x2028 || u === 0x2029 || u === 0x202f || u === 0x205f || u === 0x3000 || u === 0xfeff;
}

/** Quote marks that make a phrase: the plain one and the ones a phone keyboard types (“ ” „). */
const isQuote = (c: string) => c === '"' || c === "“" || c === "”" || c === "„";

/** One character (a code point) folded: accents off, special letters spelled out, lower case. */
function foldChar(ch: string): string {
  const sp = SPECIAL[ch];
  if (sp !== undefined) return sp;
  if (isSpace(ch.codePointAt(0)!)) return " ";
  const d = ch.normalize("NFD");
  let bare = "";
  for (const c of d) if (!isAccent(c.codePointAt(0)!)) bare += c;
  const base = bare.length === d.length ? ch : bare;
  let out = "";
  for (const c of base) out += SPECIAL[c] ?? c.toLowerCase();
  return out;
}

/** The folded text and, for every UTF-16 unit of it, where its original character starts and ends. */
export type FoldMap = { text: string; from: number[]; to: number[] };

/** `fold` with the way back to the original: a highlight in the folded text covers whole original characters (the
 *  "ss" of "ß" both point at the ß; an accent typed as its own character goes with the letter before it). */
export function foldMap(s: string, collapseSpaces = false): FoldMap {
  let text = "";
  const from: number[] = [];
  const to: number[] = [];
  for (let i = 0; i < s.length; ) {
    const ch = String.fromCodePoint(s.codePointAt(i)!);
    const end = i + ch.length;
    const out = foldChar(ch);
    if (!out) {
      // A lone accent: it belongs to the letter before it.
      const last = from.length - 1;
      for (let k = last; k >= 0 && from[k] === from[last]; k--) to[k] = end;
    } else if (collapseSpaces && out === " " && text.endsWith(" ")) {
      to[to.length - 1] = end;
    } else {
      for (let k = 0; k < out.length; k++) (from.push(i), to.push(end));
      text += out;
    }
    i = end;
  }
  return { text, from, to };
}

/** Case- and accent-insensitive form: NFD without accents, ß→ss, æ→ae, œ→oe, ø→o, ł→l, đ/ð→d, þ→th, ı/İ→i, lower
 *  case, every whitespace a plain space. Compare only folded text with folded text. */
export const fold = (s: string): string => s.replace(SLOW, foldChar).toLowerCase();
/** What `fold` changes beyond ASCII lower case: every character past ASCII, and the ASCII whitespace that is not a space. */
const SLOW = /[^\x00-\x7f]|[\t-\r]/gu;

let lastQ: string | null = null;
let lastTerms: string[] = [];

/** The query's terms, folded: split on whitespace; a "quoted phrase" (also “…” or „…“) is one term, its inner spaces
 *  made single. An empty query has none (no filter). */
export function terms(q: string): string[] {
  if (q === lastQ) return lastTerms;
  const f = fold(q);
  const out: string[] = [];
  let i = 0;
  while (i < f.length) {
    const c = f[i]!;
    if (c === " ") {
      i++;
      continue;
    }
    if (isQuote(c)) {
      let j = i + 1;
      while (j < f.length && !isQuote(f[j]!)) j++;
      const phrase = f.slice(i + 1, j).split(" ").filter(Boolean).join(" ");
      if (phrase) out.push(phrase);
      i = j + 1;
      continue;
    }
    let j = i;
    while (j < f.length && f[j] !== " " && !isQuote(f[j]!)) j++;
    out.push(f.slice(i, j));
    i = j;
  }
  lastQ = q;
  lastTerms = out;
  return out;
}

const WORD = /[\p{L}\p{Nd}]/u;
/** A letter or digit (one UTF-16 unit; half of a surrogate pair is neither). */
const isWordUnit = (s: string, i: number) => WORD.test(s[i]!) && !(s.charCodeAt(i) >= 0xd800 && s.charCodeAt(i) <= 0xdfff);

/** Whether `term` occurs in `text` (both folded) where a word starts: at the start or after a non-letter, non-digit. */
function startsWord(text: string, term: string): boolean {
  for (let i = text.indexOf(term); i >= 0; i = text.indexOf(term, i + 1)) if (i === 0 || !isWordUnit(text, i - 1)) return true;
  return false;
}

const list = (fields: Fields) => (typeof fields === "string" ? [fields] : fields);
const searchText = (s: string) => fold(s).replace(/ {2,}/g, " ");

/** Whether every term of `q` is in at least one of the fields, in any order. An empty query matches everything. */
export function matches(fields: Fields, q: string): boolean {
  const t = terms(q);
  if (!t.length) return true;
  const fs = list(fields).map((f) => searchText(f ?? ""));
  return t.every((w) => fs.some((f) => f.includes(w)));
}

/** How well a row matches, lower is better; null when it does not. 0 the first field is the query, 1 it starts with
 *  it, 2 every term starts a word of the first field, 3 every term is in the first field, 4 every term starts a word
 *  of some field, 5 found anywhere. An empty query scores 0 (everything shows, in its own order). */
export function score(fields: Fields, q: string): number | null {
  const t = terms(q);
  if (!t.length) return 0;
  const fs = list(fields).map((f) => searchText(f ?? ""));
  if (!t.every((w) => fs.some((f) => f.includes(w)))) return null;
  const first = fs[0] ?? "";
  const whole = t.join(" ");
  const flat = first.replace(/^ | $/g, "");
  if (flat === whole) return 0;
  if (flat.startsWith(whole)) return 1;
  if (t.every((w) => startsWord(first, w))) return 2;
  if (t.every((w) => first.includes(w))) return 3;
  if (t.every((w) => fs.some((f) => startsWord(f, w)))) return 4;
  return 5;
}

/** Where the terms of `q` are in `text`: merged [start, end) ranges of the original text, in order. */
export function highlight(text: string, query: string | readonly string[]): Range[] {
  const t = typeof query === "string" ? terms(query) : query;
  if (!t.length || !text) return [];
  const m = foldMap(text, true);
  const found: Range[] = [];
  for (const w of t) {
    if (!w) continue;
    for (let i = m.text.indexOf(w); i >= 0; i = m.text.indexOf(w, i + w.length)) found.push([m.from[i]!, m.to[i + w.length - 1]!]);
  }
  found.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Range[] = [];
  for (const r of found) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

/** The text cut at the highlights, for drawing: `hit` parts get the mark. */
export function hitParts(text: string, q: string | readonly string[]): { text: string; hit: boolean }[] {
  const parts: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const [s, e] of highlight(text, q)) {
    if (s > at) parts.push({ text: text.slice(at, s), hit: false });
    parts.push({ text: text.slice(s, e), hit: true });
    at = e;
  }
  if (at < text.length || !parts.length) parts.push({ text: text.slice(at), hit: false });
  return parts;
}

/** The rows that match, in their own order (chats, to-dos, the archive: lists with an order of their own). */
export function filterBy<T>(items: readonly T[], q: string, fields: (item: T) => Fields): T[] {
  if (!terms(q).length) return items.slice();
  return items.filter((it) => matches(fields(it), q));
}

/** The rows that match, best first (`score`); equal scores keep their order (pickers, palettes). */
export function rankBy<T>(items: readonly T[], q: string, fields: (item: T) => Fields): T[] {
  if (!terms(q).length) return items.slice();
  const scored: { it: T; s: number; i: number }[] = [];
  items.forEach((it, i) => {
    const s = score(fields(it), q);
    if (s !== null) scored.push({ it, s, i });
  });
  return scored.sort((a, b) => a.s - b.s || a.i - b.i).map((x) => x.it);
}
