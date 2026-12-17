// How one mail looks in the Inbox's thread view (docs/inbox.md, "Reading"), like Superhuman and Gmail: "Jakob to
// Reiner, Stefanie & Me" in the head, links instead of raw `<mailto:…>`, and the sign-off's tail (signature, quoted
// mail, footers) folded behind "···". Pure and tested (mailview.test.ts); the HTML side is in MailBody.tsx.
import { norm } from "./inboxsearch.ts";

export type Addr = { name: string; email: string };

/** Split on recipient separators, a comma or a semicolon (as Outlook copies a list: "a@x; b@x"), outside quotes and
 *  angle brackets, keeping the unfinished entry after the last one. A group ("Team: a@x, b@x;", "undisclosed-recipients:;")
 *  gives its members: the label before the colon is no recipient (kit/lib/inboxsync.mjs splitAddresses, the same). */
export function splitAddressList(value: string): string[] {
  const entries: string[] = [];
  let start = 0;
  let quoted = false;
  let angle = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (quoted && ch === "\\") {
      i++; // An escaped quote is part of the name.
      continue;
    }
    if (ch === '"') quoted = !quoted;
    if (quoted) continue;
    if (ch === "<") angle = true;
    if (ch === ">") angle = false;
    if (ch === ":" && !angle && !/[@<]/.test(value.slice(start, i))) start = i + 1;
    else if ((ch === "," || ch === ";") && !angle) {
      entries.push(value.slice(start, i));
      start = i + 1;
    }
  }
  entries.push(value.slice(start));
  return entries;
}

/** Splits an address header ("A <a@x>, \"Doe, Max\" <m@x>") into names and addresses; commas inside quotes kept. */
export function parseAddrs(v: string | undefined): Addr[] {
  const out: Addr[] = [];
  for (const entry of splitAddressList(String(v ?? ""))) {
    const s = entry.trim();
    if (!s) continue;
    // A quoted name may hold escaped quotes ("Robert \"Bob\" Smith" <bob@x>); anything else reads as before.
    const m = s.match(/^\s*(?:"((?:[^"\\]|\\.)*)"|"?([^"<]*?)"?)\s*<([^>]+)>\s*$/);
    if (m) out.push({ name: (m[1]?.replace(/\\(.)/g, "$1") ?? m[2]).trim(), email: m[3].trim() });
    else out.push({ name: "", email: s.replace(/^"|"$/g, "") });
  }
  return out.filter((a) => a.email || a.name);
}

/** The short name Superhuman shows: "Stecher, Stefanie - LBV" → Stefanie, "Reiner Oslislo" → Reiner, jane.doe@x → Jane. */
export function firstName(a: Addr): string {
  let n = a.name.replace(/\s+-\s+.*$/, "").replace(/\(.*?\)/g, "").trim();
  if (n.includes(",")) n = n.split(",")[1]?.trim() || n.split(",")[0];
  const word = n.split(/\s+/).filter(Boolean)[0];
  if (word && !word.includes("@")) return word;
  const local = (a.email || n).replace(/@.*/, "").split(/[._+-]/).filter(Boolean)[0] ?? "";
  return local ? local[0].toUpperCase() + local.slice(1) : a.email;
}

/** "Reiner, Stefanie & Me": the recipients of a message by first name, the person last as `meWord`. */
export function recipientsLine(to: string | undefined, cc: string | undefined, me: string[], meWord: string): string {
  const mine = new Set(me.map((x) => x.toLowerCase()).filter(Boolean));
  const seen = new Set<string>();
  const names: string[] = [];
  let hasMe = false;
  for (const a of [...parseAddrs(to), ...parseAddrs(cc)]) {
    const key = a.email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (mine.has(key)) hasMe = true;
    else names.push(firstName(a));
  }
  if (hasMe) names.push(meWord);
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} & ${names.at(-1)}`;
}

// Sign-off lines after which a mail's tail (name, title, address, legal footer) folds away. One short line.
const SIGNOFF =
  /^(viele|beste|liebe|herzliche|freundliche|schöne|sonnige|mit (freundlichen|besten|herzlichen)) grüße[,.!]?$|^(mit freundlichen grüßen|mfg|vg|lg|bg|gruß|grüße|danke( dir| euch| ihnen)?|vielen dank|besten dank|beste grüsse|viele grüsse|liebe grüsse)[,.!]?$|^(best|kind|warm|many thanks and best)( regards| wishes)?[,.!]?$|^(regards|best regards|kind regards|warm regards|cheers|thanks|thank you|many thanks|all the best|best wishes|sincerely|yours|talk soon|speak soon)[,.!]?$/i;

/** Whether one line is a sign-off ("Viele Grüße", "Best,", "Cheers"). */
// "Gruß Reiner", "Viele Grüße, Jakob", "Best, Jane Doe": a sign-off with the name on the same line.
const SIGNOFF_WORD = /^((viele|beste|liebe|herzliche|freundliche) )?(gruß|grüße|grüsse|gruss|vg|lg|bg|mfg|best|cheers|thanks|regards|best regards|kind regards)[,!]?$/i;
const NAME = /^\p{Lu}[\p{L}.'-]*( \p{Lu}[\p{L}.'-]*)?$/u;
const signoffWithName = (l: string) => {
  const words = l.split(" ");
  for (const n of [1, 2]) if (words.length > n && SIGNOFF_WORD.test(words.slice(0, -n).join(" ")) && NAME.test(words.slice(-n).join(" "))) return true;
  return false;
};
export const isSignoff = (line: string) => {
  const l = line.trim().replace(/\s+/g, " ");
  return l.length <= 40 && (SIGNOFF.test(l) || signoffWithName(l));
};

/** Whether the line below a sign-off goes on with the message ("Could you send it by Friday?") and starts no signature:
 *  a name, title or company has hardly any lower-case words ("Jane Doe, Head of Sales"). "iPhone", "e:" and addresses
 *  are no words here, and a "> " line is a quote. */
export const isProse = (line: string) => {
  const l = line.trim();
  if (l.startsWith(">")) return false;
  const lower = l.split(/\s+/).filter((w) => /^\p{Ll}[\p{Ll}'’-]+[,.;:!?]*$/u.test(w)).length;
  return lower >= 3 || (lower > 0 && /[.?!]$/.test(l));
};

/** A plain-text mail as Superhuman shows it: the body up to the sign-off (or the "-- " signature line), the rest
 *  (signature, footer) behind "···". Lines like `[cid:image007.png@…]` (an inline image the text cannot show) go. */
export function trimText(text: string): { body: string; rest: string } {
  const lines = String(text ?? "")
    .split("\n")
    .filter((l) => !/^\s*\[cid:[^\]]*\]\s*$/.test(l));
  const content = (ls: string[]) => ls.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  let cut = -1;
  const dash = lines.findIndex((l) => l === "-- " || l === "--");
  if (dash > 0) cut = dash;
  else {
    // The last sign-off with some text before it and a short tail after it (a sign-off in the middle is not the end:
    // "Thanks!" and then the question).
    for (let i = lines.length - 1; i > 0; i--) {
      if (!isSignoff(lines[i])) continue;
      const before = content(lines.slice(0, i));
      const after = lines.slice(i + 1).filter((l) => l.trim());
      if (before.length >= 2 && after.length && after.length <= 25 && !isProse(after[0])) cut = i + 1;
      break;
    }
  }
  if (cut < 0) return { body: content(lines), rest: "" };
  return { body: content(lines.slice(0, cut)), rest: content(lines.slice(cut)) };
}

export type Seg = { text: string; href?: string };

// A web address in plain text. Brackets count after the host and in pairs ("…/wiki/Mercury_(planet)"), so the ")" of
// "(see https://example.com/x)" and the "(" of "https://example.com(new)" stay text, like the punctuation after it.
const PAIR = String.raw`\((?:[^\s<>()]|\([^\s<>()]*\))*\)`;
const URL_END = String.raw`[^\s<>().,;:!?'"’”]`;
const WEB_URL = String.raw`https?:\/\/(?:[^\s<>()/?#]+[/?#](?:[^\s<>()]|${PAIR})*(?:${URL_END}|${PAIR})|[^\s<>()]+${URL_END})`;

/** Plain text with its links: URLs and addresses become links, and Outlook's `Name<mailto:x>` / `text<https://…>`
 *  becomes the name (from a mention's @, else the last word) as the link, without the raw address. */
export function linkify(text: string): Seg[] {
  const src = String(text ?? "");
  const out: Seg[] = [];
  const plain = (t: string) => {
    if (!t) return;
    // An apostrophe belongs to an address between its letters (sean.o'brien@x, d'angelo@x), not around it ('a@x').
    const re = new RegExp(`(${WEB_URL})|([\\w.+-]+(?:'[\\w.+-]+)*@[\\w-]+(?:\\.[\\w-]+)+)`, "g");
    let last = 0;
    for (const m of t.matchAll(re)) {
      const i = m.index ?? 0;
      if (i > last) out.push({ text: t.slice(last, i) });
      out.push(m[1] ? { text: m[1], href: m[1] } : { text: m[2], href: `mailto:${m[2]}` });
      last = i + m[0].length;
    }
    if (last < t.length) out.push({ text: t.slice(last) });
  };
  let last = 0;
  for (const m of src.matchAll(/<((?:mailto:|https?:\/\/)[^>\s]+)>/g)) {
    const i = m.index ?? 0;
    const before = src.slice(last, i);
    const line = before.slice(before.lastIndexOf("\n") + 1);
    // A mention: from its "@" (up to 6 words back); else the last word.
    const words = line.match(/\S+\s*/g) ?? [];
    let k = words.length - 1;
    for (let j = words.length - 1; j >= Math.max(0, words.length - 6); j--) if (words[j].startsWith("@")) k = j;
    const label = words.slice(Math.max(0, k)).join("").trimEnd();
    if (!label || /\s$/.test(line)) {
      plain(before);
      out.push({ text: m[1].replace(/^mailto:/, ""), href: m[1] });
    } else {
      plain(before.slice(0, before.length - label.length));
      const at = label.startsWith("@") ? "@" : "";
      if (at) out.push({ text: at });
      out.push({ text: label.slice(at.length), href: m[1] });
    }
    last = i + m[0].length;
  }
  plain(src.slice(last));
  return out;
}

/** "1.2 MB" for an attachment's size. */
export function fileSize(n: number): string {
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Mail whose HTML sets its own colours (newsletters, layouts) shows on a white sheet in dark mode, like Gmail; plain
 *  mail written in a mail app takes the app's own colours. */
export function styledHtml(html: string): boolean {
  return /\bbgcolor\s*=|background(-color)?\s*:\s*(?!transparent|none|inherit|initial)[#a-z]|<table[^>]*\bwidth\s*=\s*["']?[4-9]\d\d/i.test(html);
}

/** One address for a header: a name with a comma, colon or quote is quoted ("Doe, Max" <m@x>), so the list splits right. */
export const formatAddr = (a: Addr) => (!a.name ? a.email : /[",:;<>@]/.test(a.name) ? `"${a.name.replace(/"/g, "")}" <${a.email}>` : `${a.name} <${a.email}>`);

/** The thread's people for the compose's To on Reply (the sender) and Reply all (sender + the others, never me). The
 *  sender is the message's Reply-To when it has one (a mailing list, a notification's reply address), else its From:
 *  where the send goes too (gmailReply, kit/lib/inboxsync.mjs). */
export function replyRecipients(from: string, to: string | undefined, cc: string | undefined, me: string[], all: boolean, replyTo?: string): { to: string; cc: string } {
  const mine = new Set(me.map((x) => x.toLowerCase()));
  const key = (a: Addr) => a.email.toLowerCase();
  const fmt = formatAddr;
  const answerTo = parseAddrs(replyTo).filter((a) => a.email.includes("@"));
  const sender = (answerTo.length ? answerTo : parseAddrs(from)).filter((a) => !mine.has(key(a)));
  const seen = new Set([...mine, ...sender.map(key)]);
  const others: Addr[] = [];
  if (all)
    for (const a of [...parseAddrs(to), ...parseAddrs(cc)]) {
      if (seen.has(key(a)) || !a.email.includes("@")) continue;
      seen.add(key(a));
      others.push(a);
    }
  // My own message: reply to its recipients again (as Gmail does).
  if (!sender.length) {
    const back = parseAddrs(to).filter((a) => !mine.has(key(a)));
    return { to: back.map(fmt).join(", "), cc: all ? parseAddrs(cc).filter((a) => !mine.has(key(a))).map(fmt).join(", ") : "" };
  }
  return { to: sender.map(fmt).join(", "), cc: others.map(fmt).join(", ") };
}

/** CSS with its remote url()s swapped for the proxied ones (`via`), others emptied. */
export function proxyCss(css: string, via: (u: string) => string | null): string {
  return css.replace(/url\(\s*(["']?)\s*(https?:[^)"'\s]+?)\s*\1\s*\)/gi, (_, _q: string, u: string) => {
    const p = via(u);
    return p ? `url("${p}")` : "none";
  });
}

export type MailLabel = { id: string; name: string; color?: string };

/** Labels whose name holds every typed word (any order; case and accents do not count); names where each word starts a word come first. Pure. */
export function matchLabels(all: MailLabel[], q: string): MailLabel[] {
  const words = norm(q).split(/\s+/).filter(Boolean);
  const starts = (name: string, w: string) => name === w || name.startsWith(w) || name.split(/[\s/._-]+/).some((p) => p.startsWith(w));
  const hit = all.filter((l) => words.every((w) => norm(l.name).includes(w)));
  return [...hit.filter((l) => words.every((w) => starts(norm(l.name), w))), ...hit.filter((l) => !words.every((w) => starts(norm(l.name), w)))];
}
