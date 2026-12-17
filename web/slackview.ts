import { rankBy, terms } from "./search.ts";

// Slack's message format for the Inbox's Slack view (docs/inbox.md, "Reading Slack"; pure, tested in slackview.test.ts).
// Slack sends "mrkdwn": *bold*, _italic_, ~strike~, `code`, ```code blocks```, "> " quotes, and its own <…> entities
// for mentions (<@U1>), channels (<#C1|general>), @here, user groups, dates and links (<https://x|label>), with
// &lt; &gt; &amp; escaped. Lists come as plain lines ("• a", "1. b"). This turns it into a small tree the view renders.

export type Inline =
  | { k: "text"; text: string }
  | { k: "b" | "i" | "s"; kids: Inline[] }
  | { k: "code"; text: string }
  | { k: "link"; href: string; kids: Inline[] }
  | { k: "user"; id: string; label?: string }
  | { k: "channel"; id: string; name?: string }
  | { k: "special"; label: string }
  | { k: "emoji"; name: string; skin?: number; /** as written, shown when no emoji has the name */ text: string };
export type Block = { k: "p"; kids: Inline[] } | { k: "pre"; text: string } | { k: "quote"; kids: Block[] };

const unescape = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const SAFE_LINK = /^(https?:|mailto:)/i;

/** One <…> entity of Slack's format. */
export function entity(body: string): Inline {
  const [head, ...rest] = body.split("|");
  const rawLabel = rest.length ? rest.join("|") : undefined;
  const label = rawLabel !== undefined ? unescape(rawLabel) : undefined;
  if (head.startsWith("@")) return { k: "user", id: head.slice(1), ...(label ? { label: label.replace(/^@/, "") } : {}) };
  if (head.startsWith("#")) return { k: "channel", id: head.slice(1), ...(label ? { name: label } : {}) };
  if (head.startsWith("!")) {
    const what = head.slice(1);
    if (/^(here|channel|everyone)$/.test(what)) return { k: "special", label: `@${what}` };
    if (what.startsWith("subteam^")) return { k: "special", label: label ? (label.startsWith("@") ? label : `@${label}`) : "@group" }; // i18n-ignore Slack's own name for a user group without a label
    if (what.startsWith("date^")) return { k: "text", text: label ?? "" };
    return { k: "text", text: label ?? `@${what}` };
  }
  const href = unescape(head);
  if (SAFE_LINK.test(href)) return { k: "link", href, kids: rawLabel ? inline(rawLabel, true) : [{ k: "text", text: href.replace(/^mailto:/i, "") }] };
  return { k: "text", text: label ?? href };
}

// The earliest of these in the text wins; on a tie the first in the list. Styles need a word edge outside and no
// space inside next to the marker, like Slack.
const TOKENS: [Inline["k"] | "ent", RegExp][] = [
  ["ent", /<([^<>\n]{1,3000})>/],
  ["code", /`([^`\n]+)`/],
  ["b", /(?<![\p{L}\p{N}*])\*(?!\s)([^*\n]*?[^\s*])\*(?![\p{L}\p{N}*])/u],
  ["i", /(?<![\p{L}\p{N}_])_(?!\s)([^_\n]*?[^\s_])_(?![\p{L}\p{N}_])/u],
  ["s", /(?<![\p{L}\p{N}~])~(?!\s)([^~\n]*?[^\s~])~(?![\p{L}\p{N}~])/u],
  ["emoji", /:([a-z0-9_+'-]{1,100}):(?::skin-tone-([2-6]):)?/i],
];

/** Inline text → nodes. `escaped`: the text is still in Slack's escaped form (it always is, except link labels). */
export function inline(text: string, escaped = true): Inline[] {
  const out: Inline[] = [];
  const pushRaw = (s: string) => {
    if (!s) return;
    const last = out.at(-1);
    if (last?.k === "text") last.text += s;
    else out.push({ k: "text", text: s });
  };
  const push = (t: string) => {
    if (t) pushRaw(escaped ? unescape(t) : t);
  };
  let rest = text;
  for (let guard = 0; rest && guard < 5000; guard++) {
    let best: { k: string; m: RegExpExecArray } | null = null;
    for (const [k, re] of TOKENS) {
      const m = re.exec(rest);
      if (m && (!best || m.index < best.m.index)) best = { k, m };
    }
    if (!best) break;
    const { k, m } = best;
    push(rest.slice(0, m.index));
    if (k === "ent") {
      const e = entity(m[1]);
      if (e.k === "text") pushRaw(e.text);
      else out.push(e);
    } else if (k === "code") out.push({ k: "code", text: codeText(m[1]) });
    else if (k === "emoji") out.push({ k: "emoji", name: m[1].toLowerCase(), ...(m[2] ? { skin: Number(m[2]) } : {}), text: m[0] });
    else out.push({ k: k as "b" | "i" | "s", kids: inline(m[1], escaped) });
    rest = rest.slice(m.index + m[0].length);
  }
  push(rest);
  return out;
}

/** Code shows as written: entities decoded, links and mentions as their text. */
function codeText(s: string): string {
  return unescape(s.replace(/<([^<>|\n]+)(?:\|([^<>\n]*))?>/g, (_, a: string, b?: string) => b ?? a.replace(/^[@#!]/, "")));
}

/** A whole message → blocks: code blocks, quotes ("> " lines, or "&gt;&gt;&gt;" for the rest) and paragraphs. */
export function parseMrkdwn(text: string): Block[] {
  const out: Block[] = [];
  const parts = String(text ?? "").split("```");
  // An unclosed fence stays text: the last two parts join again.
  if (parts.length % 2 === 0) parts.push(parts.splice(-2, 2).join("```"));
  parts.forEach((part, i) => {
    // Odd parts are inside a code block.
    if (i % 2 === 1) out.push({ k: "pre", text: codeText(part.replace(/^\n/, "").replace(/\n$/, "")) });
    else out.push(...lines(part));
  });
  return out.filter((b) => b.k !== "p" || b.kids.length);
}

function lines(src: string): Block[] {
  const out: Block[] = [];
  const tri = /(?:^|\n)&gt;&gt;&gt;/.exec(src);
  if (tri) {
    out.push(...lines(src.slice(0, tri.index)));
    const q = lines(src.slice(tri.index + tri[0].length).replace(/^\s*\n?/, ""));
    if (q.length) out.push({ k: "quote", kids: q });
    return out;
  }
  let para: string[] = [];
  let quote: string[] = [];
  const flushPara = () => {
    const t = para.join("\n").replace(/^\n+|\n+$/g, "");
    if (t) out.push({ k: "p", kids: inline(t) });
    para = [];
  };
  const flushQuote = () => {
    if (quote.length) out.push({ k: "quote", kids: [{ k: "p", kids: inline(quote.join("\n")) }] });
    quote = [];
  };
  for (const line of src.split("\n")) {
    const q = /^(?:&gt;|>) ?(.*)$/.exec(line);
    if (q) {
      flushPara();
      quote.push(q[1]);
    } else {
      flushQuote();
      para.push(line);
    }
  }
  flushPara();
  flushQuote();
  return out;
}

/** Whether a message is only emoji (Slack then shows them big). */
export function onlyEmoji(blocks: Block[]): boolean {
  if (blocks.length !== 1 || blocks[0].k !== "p") return false;
  const kids = blocks[0].kids;
  return kids.length > 0 && kids.length <= 23 && kids.every((x) => x.k === "emoji" || (x.k === "text" && !x.text.trim())) && kids.some((x) => x.k === "emoji");
}

/** The emoji character for a shortcode (with an optional skin tone), from Slack's standard set; null when unknown. */
export function emojiChar(map: Record<string, string> | null, name: string, skin?: number): string | null {
  const base = map?.[name];
  if (!base) return null;
  if (!skin || !map) return base;
  // A skin tone goes right after the first code point (before a variation selector or a joiner).
  const tone = map[`skin-tone-${skin}`];
  if (!tone) return base;
  const cps = [...base];
  return cps[0] + tone + cps.slice(1).join("").replace(/^️/, "");
}

/** The conversation's place in Slack, in words: "#general", "Ana", "Ana, Bo and Cy". */
export function placeOf(channel: { id?: string; kind: string; name?: string; user?: string } | undefined, nameOf: (id: string) => string, others: string[] = []): string {
  if (!channel) return "";
  if (channel.kind === "dm") return channel.user ? nameOf(channel.user) : (others[0] ?? "");
  if (channel.kind === "group") return others.length ? others.join(", ") : (channel.name ?? "").replace(/^mpdm-|-\d+$/g, "").split("--").join(", ");
  return `#${channel.name ?? channel.id ?? ""}`;
}

/** Standard :shortcodes: in plain text as emoji (a subject line); unknown ones stay as written. */
export function emojify(text: string, map: Record<string, string> | null): string {
  if (!map) return text;
  return text.replace(/:([a-z0-9_+'-]{1,100}):(?::skin-tone-([2-6]):)?/gi, (all, n: string, skin?: string) => emojiChar(map, n.toLowerCase(), skin ? Number(skin) : undefined) ?? all);
}

/** The person's reactions after a click (pure, for the instant update): adds `me` to the reaction or takes it away. */
export function toggleReaction<R extends { name: string; count: number; users: string[]; mine: boolean }>(list: R[], name: string, me: string, on: boolean): R[] {
  const have = list.find((r) => r.name === name);
  if (on) {
    if (have?.mine) return list;
    if (have) return list.map((r) => (r === have ? { ...r, count: r.count + 1, users: [...r.users, me], mine: true } : r));
    return [...list, { name, count: 1, users: [me], mine: true } as R];
  }
  if (!have?.mine) return list;
  if (have.count <= 1) return list.filter((r) => r !== have);
  return list.map((r) => (r === have ? { ...r, count: r.count - 1, users: r.users.filter((u) => u !== me), mine: false } : r));
}

/** Slack's quick reactions, like its own hover bar. */
export const QUICK_REACTIONS = ["white_check_mark", "eyes", "raised_hands", "+1", "heart", "joy", "tada", "pray"];

/** Emoji whose name matches what the person typed: name starts first, then words inside, then anywhere; the
 *  workspace's own emoji among them. At most `limit`. */
export function searchEmoji(map: Record<string, string> | null, custom: Record<string, string>, q: string, limit = 40): string[] {
  const query = q.trim().replace(/^:|:$/g, "");
  if (!terms(query).length) return QUICK_REACTIONS.slice(0, limit);
  const names = [...new Set([...Object.keys(custom), ...Object.keys(map ?? {})])].filter((n) => !n.startsWith("skin-tone-"));
  return rankBy(names, query, (name) => [name, name.replace(/[_-]/g, " ")]).slice(0, limit);
}

// ---- Compose (the reply box of a Slack conversation, SlackCompose.tsx) ----

export type Member = { id: string; name: string; full?: string; avatar?: string };

/** The @word the caret is in: where its @ starts and what is typed after it; null when the caret is not in one. */
export function mentionQuery(text: string, caret: number): { start: number; q: string } | null {
  const before = text.slice(0, caret);
  const m = /(^|[\s(\[{"'>])@([\p{L}\p{N}._-]{0,40})$/u.exec(before);
  return m ? { start: caret - m[2].length - 1, q: m[2] } : null;
}

/** Members whose display name, full name or a word of them starts with the query, the first ones first. */
export function matchMembers(members: Member[], q: string, limit = 8): Member[] {
  const s = q.toLowerCase();
  const words = (m: Member) => [m.name, m.full ?? ""].flatMap((x) => x.toLowerCase().split(/[\s._-]+/)).filter(Boolean);
  const head = members.filter((m) => m.name.toLowerCase().startsWith(s) || (m.full ?? "").toLowerCase().startsWith(s));
  const rest = members.filter((m) => !head.includes(m) && words(m).some((w) => w.startsWith(s)));
  return [...head, ...rest].slice(0, limit);
}

/** Puts "@Name " in place of the typed @word; the new text and where the caret goes. */
export function insertMention(text: string, start: number, caret: number, name: string): { text: string; caret: number } {
  const ins = `@${name} `;
  const after = text.slice(caret).replace(/^[\p{L}\p{N}._-]*/u, "").replace(/^ /, "");
  return { text: text.slice(0, start) + ins + after, caret: start + ins.length };
}

/** The reply as Slack takes it: "@Name" of a known person becomes a real mention (<@ID>), the longest names first, only
 *  at a word end; &, < and > are escaped as Slack wants (a mention or a link already in Slack's own form stays). */
export function toSlackText(text: string, people: Member[]): string {
  const names = new Map<string, string>();
  for (const p of people) for (const n of [p.name, p.full]) if (n && !names.has(n.toLowerCase())) names.set(n.toLowerCase(), p.id);
  const sorted = [...names.keys()].sort((a, b) => b.length - a.length);
  const keep: string[] = [];
  // Slack's own <…> forms stay as they are; everything else is escaped.
  let out = text.replace(/<(@[UW][A-Z0-9]+|#[CG][A-Z0-9]+(\|[^<>]*)?|!(here|channel|everyone)|https?:[^<>\s]+)>/g, (all) => `\u0000${keep.push(all) - 1}\u0000`);
  out = out.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  // The lookbehind reads the text itself, so "@Ana and @Bo" finds both.
  out = out.replace(/(?<![\p{L}\p{N}_@.])@([\p{L}\p{N}][^\n@]{0,80})/gu, (all, rest: string) => {
    const low = rest.toLowerCase();
    const hit = sorted.find((n) => low.startsWith(n) && !/[\p{L}\p{N}_]/u.test(rest.charAt(n.length)));
    if (hit) return `<@${names.get(hit)}>${rest.slice(hit.length)}`;
    const special = /^(here|channel|everyone)(?![\p{L}\p{N}_])/u.exec(low);
    if (special) return `<!${special[1]}>${rest.slice(special[1].length)}`;
    return all;
  });
  // "> " at a line start stays a quote.
  out = out.replace(/(^|\n)&gt; /g, "$1> ");
  return out.replace(/\u0000(\d+)\u0000/g, (_, i: string) => keep[Number(i)]);
}

/** ⌘B, ⌘I, ⌘⇧X: the selection wrapped in Slack's marker (or the marker taken off again). */
export function wrapSelection(text: string, s: number, e: number, mark: string): { text: string; s: number; e: number } {
  const inner = text.slice(s, e);
  if (text.slice(s - mark.length, s) === mark && text.slice(e, e + mark.length) === mark) return { text: text.slice(0, s - mark.length) + inner + text.slice(e + mark.length), s: s - mark.length, e: e - mark.length };
  return { text: text.slice(0, s) + mark + inner + mark + text.slice(e), s: s + mark.length, e: e + mark.length };
}

/** Whether the reply has anything Slack formats (then a preview shows how it will look). */
export const hasMarkup = (text: string) => /[*_~`>]|:[a-z0-9_+'-]+:|@\S|^[•-] /im.test(text);
