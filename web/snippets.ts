// Snippets in the Inbox, like Superhuman's (docs/inbox.md "Snippets"): saved texts with a name, an optional subject and
// optional To, Cc and Bcc. The body (and the subject) can hold variables: {first_name}, {name}, {my_name}, {date}, and
// fields of the person's own ({company}, {time}, …) filled in at insert time: the cursor lands on the first, Tab moves
// to the next. The rules here are pure and shared with the server (server/snippets.ts checks with `cleanSnippet`);
// tested in snippets.test.ts. The picker and the page are web/Snippets.tsx.
import { fold, score, terms } from "./search.ts";
import { parseAddrs, formatAddr } from "./mailview.ts";

export type Snippet = {
  id: string;
  name: string;
  body: string;
  subject?: string;
  to?: string;
  cc?: string;
  bcc?: string;
  /** Last change (ms). */
  at: number;
};

export const MAX_SNIPPETS = 500;
export const LIMITS = { name: 80, body: 20_000, subject: 300, rcpt: 2_000 } as const;

/** The variables Taskdesk fills itself; every other {word} is a field the person fills in. */
export const KNOWN_VARS = ["first_name", "name", "my_name", "date"] as const;
export type Vars = Partial<Record<(typeof KNOWN_VARS)[number], string>>;

const VAR = /\{([a-z][a-z0-9_]{0,39})\}/gi;

/** A snippet as the person or an agent sent it, checked: null and why when it cannot be kept. Fields that are too long
 *  are refused, never cut. */
export function cleanSnippet(raw: unknown, id: string, now = Date.now()): { snippet: Snippet } | { error: string } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const str = (k: "name" | "body" | "subject", max: number): string | { error: string } | undefined => {
    const v = r[k];
    if (v == null || v === "") return undefined;
    if (typeof v !== "string") return { error: `${k} must be text` };
    if (v.length > max) return { error: `${k} is too long (at most ${max} characters)` };
    return v;
  };
  const name = str("name", LIMITS.name);
  const body = str("body", LIMITS.body);
  const subject = str("subject", LIMITS.subject);
  for (const x of [name, body, subject]) if (x && typeof x === "object") return x;
  const n = typeof name === "string" ? name.replace(/\s+/g, " ").trim() : "";
  if (!n) return { error: "Give the snippet a name." };
  const b = typeof body === "string" ? body.replace(/\r\n/g, "\n") : "";
  const out: Snippet = { id, name: n, body: b, at: now };
  const s = typeof subject === "string" ? subject.replace(/[\r\n]+/g, " ").trim() : "";
  if (s) out.subject = s;
  for (const f of ["to", "cc", "bcc"] as const) {
    const v = r[f];
    if (v == null || v === "") continue;
    if (typeof v !== "string") return { error: `${f} must be text` };
    if (v.length > LIMITS.rcpt) return { error: `${f} is too long (at most ${LIMITS.rcpt} characters)` };
    const clean = v.replace(/[\r\n]+/g, " ").trim().replace(/,\s*$/, "");
    if (clean) out[f] = clean;
  }
  if (!out.body && !out.subject) return { error: "The snippet has no text." };
  return { snippet: out };
}

/** Titles before a name, with or without the dot: English and German, and the unambiguous Portuguese, Spanish,
 *  French and Italian ones ("Sr.", "Dra.", "Prof.ª", "Mme", "Dott.ssa"). "Eng.", "Ing." and "Sig." count only with
 *  the dot ("Eng Lee", "Ing Berg", "Sig Hansen" are names). */
const TITLES =
  /^(?:(?:dra?|profa?|mrs?|ms|herr|frau|sra?|srta|dott|mme|mlle|doña|dña)(?:(?:\.(?:ª|º|ra|ssa)|ª|º)(?:\.\s*|\s+|$)|\.\s*|\s+)|(?:eng|ing|sig)\.(?:(?:ª|º|ra|ssa)(?:\.\s*|\s+|$)|\s*))+/iu;

/** A degree or suffix, which may follow a name after a comma. */
const SUFFIX = /^(?:ph\.?d|mba|md|m\.?sc|b\.?sc|jr|sr)\.?$/i;

/** A name without the comma parts that are only degrees, so "Doe, Jane" stays and "Jane Doe, PhD" loses ", PhD". */
function dropSuffixes(name: string): string {
  return name
    .split(",")
    .filter((part, i) => i === 0 || !part.trim().split(/\s+/).every((w) => SUFFIX.test(w)))
    .join(",");
}

/** The first name of a person from how a mail names them: "Jane Doe <jane@example.com>", "Doe, Jane", "jane.doe@…". */
export function firstNameOf(who: string): string {
  const a = parseAddrs(who)[0];
  // A bare name without an address ("Ana Lima", as a chat or an unread mail names the sender).
  const bare = a && !a.name && !a.email.includes("@") ? a.email : "";
  let name = (bare || a?.name || "").replace(/^["']|["']$/g, "").trim();
  if (name.includes("@")) name = "";
  name = dropSuffixes(name)
    .split(",")
    .map((part) => part.trim().replace(TITLES, ""))
    .join(",");
  if (name.includes(",")) name = name.split(",").slice(1).join(",").trim() || name.split(",")[0];
  let first = name.split(/\s+/).find((w) => /\p{L}/u.test(w)) ?? "";
  if (!first) {
    const local = (a?.email || who).split("@")[0] ?? "";
    // An address like "jane.doe" or "jane_doe" gives "Jane"; "info", "hello", "noreply" give nothing.
    // "no-reply" and "do-not-reply" are checked whole, before the split would turn them into "No" or "Do".
    if (/^(?:do[-_.]?not[-_.]?reply|no[-_.]?reply)(?:[._+-]|$)/i.test(local)) return "";
    const w = local.split(/[._+-]/)[0] ?? "";
    if (!/^\p{L}{2,}$/u.test(w) || /^(info|hello|hi|mail|office|team|support|contact|sales|admin|no-?reply|kontakt)$/i.test(w) || w === local && /\d/.test(local)) return "";
    first = w;
  }
  return first.charAt(0).toLocaleUpperCase() + first.slice(1);
}

/** The full name of a person from how a mail names them (no address). */
export function fullNameOf(who: string): string {
  const a = parseAddrs(who)[0];
  const bare = a && !a.name && !a.email.includes("@") ? a.email : "";
  const name = dropSuffixes((bare || a?.name || "").replace(/^["']|["']$/g, "").trim());
  if (!name || name.includes("@")) return firstNameOf(who);
  return name.includes(",") ? `${name.split(",").slice(1).join(",").trim()} ${name.split(",")[0].trim()}`.trim() : name;
}

/** The variables of a compose: the first person it goes to, the person's own name and today's date. */
export function varsFor(to: string, myName: string, now = new Date(), locale?: string): Vars {
  const first = to.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((x) => x.trim()).find(Boolean) ?? "";
  const v: Vars = { date: now.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" }) };
  if (myName.trim()) v.my_name = myName.trim();
  if (first) {
    const f = firstNameOf(first);
    const n = fullNameOf(first);
    if (f) v.first_name = f;
    if (n) v.name = n;
  }
  return v;
}

/** The {words} of a text, in order, each once. */
export function varsIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(VAR)) if (!out.includes(m[1].toLowerCase())) out.push(m[1].toLowerCase());
  return out;
}

/** A text with the known variables filled in; a variable without a value and every field stay as {word}. */
export function fillText(text: string, vars: Vars): string {
  return text.replace(VAR, (all, k: string) => {
    const v = vars[k.toLowerCase() as keyof Vars];
    return v ? v : all;
  });
}

/** A snippet filled for one compose: the body and subject with the variables in, and the {fields} still to fill. */
export function fillSnippet(s: Pick<Snippet, "body" | "subject">, vars: Vars): { body: string; subject?: string; fields: string[] } {
  const body = fillText(s.body, vars);
  const subject = s.subject ? fillText(s.subject, vars) : undefined;
  return { body, ...(subject ? { subject } : {}), fields: varsIn(body) };
}

/** Where the cursor goes after an insert or on Tab: the next {field} of `fields` after `from` (wrapping around; with
 *  `back`, the one before). Null: none is left. */
export function nextField(text: string, from: number, fields: string[], back = false): [number, number] | null {
  if (!fields.length) return null;
  const hits: [number, number][] = [];
  for (const m of text.matchAll(VAR)) if (fields.includes(m[1].toLowerCase())) hits.push([m.index!, m.index! + m[0].length]);
  if (!hits.length) return null;
  if (back) return [...hits].reverse().find(([a]) => a < from) ?? hits.at(-1)!;
  return hits.find(([a]) => a >= from) ?? hits[0];
}

/** ";name" typed right before the cursor, at the start of a word: where it starts and what is typed after the ";". */
export function triggerAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const m = /(^|\s);([\p{L}\p{N}_-]{0,40})$/u.exec(before);
  if (!m) return null;
  return { start: caret - m[2].length - 1, query: m[2] };
}

/** How well a snippet fits (0: no match). Shared search ranks name matches first. A single-term
 *  abbreviation in the name, like "fup" for "follow-up", still outranks a match only in the text. */
export function scoreSnippet(s: Pick<Snippet, "name" | "body" | "subject">, q: string): number {
  const queryTerms = terms(q);
  if (!queryTerms.length) return 1;
  const nameScore = score(s.name, q);
  if (nameScore !== null) return 100 - nameScore * 10;
  const [query] = queryTerms;
  if (queryTerms.length === 1 && query && !query.includes(" ")) {
    const name = fold(s.name);
    let at = -1;
    let gaps = 0;
    for (const ch of query) {
      const i = name.indexOf(ch, at + 1);
      if (i < 0) {
        at = -1;
        break;
      }
      if (at >= 0) gaps += i - at - 1;
      at = i;
    }
    if (at >= 0) return Math.max(21, 40 - gaps);
  }
  return score([s.name, s.subject, s.body], q) === null ? 0 : 10;
}

/** The snippets that fit, best first (a tie: the name A-Z). */
export function matchSnippets<T extends Pick<Snippet, "name" | "body" | "subject">>(all: T[], q: string, n = 8): T[] {
  return all
    .map((s) => ({ s, r: scoreSnippet(s, q) }))
    .filter((x) => x.r > 0)
    .sort((a, b) => b.r - a.r || a.s.name.localeCompare(b.s.name))
    .slice(0, n)
    .map((x) => x.s);
}

/** A recipients field with more people added, each once (by address), the field's own first. */
export function addRecipients(field: string, more: string | undefined): string {
  if (!more?.trim()) return field;
  const have = parseAddrs(field);
  const seen = new Set(have.map((a) => a.email.toLowerCase()));
  const add = parseAddrs(more).filter((a) => a.email && !seen.has(a.email.toLowerCase()) && (seen.add(a.email.toLowerCase()), true));
  if (!add.length) return field;
  const base = field.trim().replace(/,\s*$/, "");
  return [base, ...add.map((a) => formatAddr(a))].filter(Boolean).join(", ");
}

/** The text with a snippet put in place of [start, end) (the ";name" typed, or the selection). */
export function insertAt(text: string, start: number, end: number, body: string): { text: string; caret: number } {
  return { text: text.slice(0, start) + body + text.slice(end), caret: start + body.length };
}
