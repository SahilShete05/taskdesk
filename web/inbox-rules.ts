// EXPERIMENTAL BETA — NOT READY TO USE:
// The Inbox is an experimental beta feature and is NOT ready for general use. It is hidden by default for new users
// and gated behind an explicit opt-in setting in Settings › App › Advanced (web/features.ts).
//
// The Inbox's pure rules (docs/inbox.md), shared by the service (server/inbox.ts) and the page (web/InboxPage.tsx).
// Not web/inbox.ts: that one is the "Up next" rule of the task list.

export type ThreadState = "needs" | "draft" | "handled" | "fyi" | "done";
export const THREAD_STATES: ThreadState[] = ["needs", "draft", "handled", "fyi", "done"];
/** Autopilot level per channel: 0 read only, 1 drafts (default), 2 the agent sends routine replies itself (confirmations, scheduling, thanks), 3 it sends replies itself. */
export type Level = 0 | 1 | 2 | 3;

export const MAX_THREADS = 800;
export const MAX_MESSAGES = 300;

export type InboxMessage = {
  id: string;
  from: string;
  fromMe?: boolean;
  /** Mail: the sender's address (New mail's recipients come from the people the person mailed with). */
  addr?: string;
  /** ms */
  at: number;
  text: string;
  to?: string;
  /** In a channel with sub-threads (Slack): the id of the message this one answers in its thread. */
  reply?: string;
  url?: string;
  files?: string[];
};

export type InboxDraft = {
  text: string;
  at: number;
  by: "agent" | "person";
  state: "ready" | "sending" | "failed";
  /** When Send started (a send left "sending" over 5 minutes counts as failed). */
  sendingAt?: number;
  /** What the agent used or why (one line), shown under the draft. */
  note?: string;
  to?: string;
  error?: string;
};

export type InboxThread = {
  id: string;
  source: string;
  /** The channel's own id of the conversation. */
  ext: string;
  subject?: string;
  people: string[];
  url?: string;
  summary?: string;
  messages: InboxMessage[];
  /** List responses only. Full threads have the messages themselves. */
  searchParticipants?: { from: string; to: string; sent: boolean; received: boolean };
  state: ThreadState;
  draft?: InboxDraft;
  unread?: boolean;
  snoozeUntil?: number;
  /** When Taskdesk last changed it in the real mailbox (server/inbox.ts markMirrored). */
  mirroredAt?: number;
  /** When the conversation was last brought back into the Inbox on purpose. */
  backAt?: number;
  updatedAt: number;
  /** The newest message's time (the list's order). */
  lastAt?: number;
  /** This conversation's own agent session (a task), made only when the person opens a chat on it: it answers their
   *  questions about it, drafts and sends. New messages are sorted and drafted by the Inbox manager, not by this. */
  task?: string;
  /** When the Inbox manager (or another agent) last finished with it, and the newest message from someone else it saw
   *  then (server/inboxmanager.ts): another newest message brings it back into the manager's queue. By id, not by
   *  time: a channel's own time of a message that reaches the Inbox late can be older than the last look. */
  sortedAt?: number;
  sortedId?: string;
  /** Since when its session researches a new message (cleared when it writes a draft or says it waits). */
  researching?: number;
  /** The session could not answer alone: what it needs from the person (one or two lines). */
  waits?: string;
};

export type StyleProfile = { text: string; samples: number; at: number; by: "agent" | "person" };

export type InboxSource = {
  id: string;
  /** email, slack, telegram, whatsapp, linkedin, discord, sms, … (one word). */
  channel: string;
  /** The address, workspace or number it reads. */
  account: string;
  label?: string;
  /** The connector the agent reads it with (e.g. google-work). */
  connector?: string;
  level: Level;
  addedAt: number;
  styleState: "none" | "studying" | "ready" | "failed";
  style?: StyleProfile;
  styleError?: string;
  /** Read in code (server/inboxsync.ts): Gmail and Slack connectors. `unsupported`: no code adapter for it (the
   *  connector it names is not a Google account or a Slack workspace); `connector` is the one that was checked. */
  sync?: SourceSync;
};

export type SourceSync = {
  cursor?: string;
  at?: number;
  ok?: boolean;
  error?: string;
  unsupported?: boolean;
  connector?: string;
  /** Gmail: threads the last run could not read yet (its quota); the next run reads them first. */
  pending?: { id: string; history?: boolean }[];
  /** Gmail's quota ended the last run early (what it read is kept; the next run goes on). */
  limited?: boolean;
};

/** The Inbox manager (server/inboxmanager.ts): one fixed Bot per person that goes through new messages, sorts and
 *  archives them by the sorting rules and writes drafts where they make sense, on a cheaper model than the person's
 *  tasks (Sonnet on Claude). Off by default. */
export type AutoDraft = { on: boolean; provider?: string; model?: string };
export const AUTO_DEFAULT: AutoDraft = { on: false };

/** `agent`: from before the sync in code (an agent task filled the Inbox); read nowhere any more. `manager`: the Inbox
 *  manager's task; `managerBatch`: the conversations its current round works on. */
export type InboxData = { /** 2: conversations from before the Inbox manager are marked looked at (server/inbox.ts). */ v?: number; agent?: string; manager?: string; managerBatch?: string[]; sources: InboxSource[]; threads: InboxThread[]; auto?: AutoDraft; /** The person's sorting rules (Channels and style). */ rules?: string };

/** The cheaper model of a provider for drafts: Sonnet on Claude, a mini/flash/haiku-class model elsewhere, else the
 *  provider's first model. `cheapOpen` is OpenRouter's current cheap open model (openmodels.ts). */
export function cheapModelOf(kind: string, models: string[], cheapOpen?: string): string | null {
  if (kind === "claude") return "sonnet";
  if (kind === "openrouter" && cheapOpen) return cheapOpen;
  const pick = models.find((m) => /(^|[-_./])(mini|flash|haiku|small|lite|nano)([-_./]|$)/i.test(m));
  return pick ?? models[0] ?? null;
}

/** Conversations the Inbox manager takes per round, and how long a round counts as running before its conversations
 *  go back into the queue (a round that never ended). */
export const MANAGER_BATCH = 10;
export const MANAGER_BUSY_MS = 30 * 60_000;

/** The newest message from someone else, if any. */
export function lastOther(t: Pick<InboxThread, "messages">): InboxMessage | undefined {
  for (let i = t.messages.length - 1; i >= 0; i--) if (!t.messages[i].fromMe) return t.messages[i];
  return undefined;
}

/**
 * The Inbox manager's queue (pure, tested): open conversations with a message from someone else it has not looked at
 * yet, newest first. Not: Done, Handled, snoozed, being sent, a read-only channel (level 0), or one in a round that
 * still runs.
 */
export function managerQueue(d: Pick<InboxData, "sources" | "threads">, now: number, max = MANAGER_BATCH): InboxThread[] {
  const level = new Map(d.sources.map((s) => [s.id, s.level]));
  return d.threads
    .filter((t) => {
      if (t.state === "done" || t.state === "handled") return false;
      if (t.snoozeUntil && t.snoozeUntil > now) return false;
      if (t.draft?.state === "sending") return false;
      if (!level.has(t.source) || level.get(t.source) === 0) return false;
      if (t.researching && now - t.researching < MANAGER_BUSY_MS) return false;
      const other = lastOther(t);
      return !!other && other.id !== t.sortedId;
    })
    .sort((a, b) => (b.lastAt ?? b.updatedAt) - (a.lastAt ?? a.updatedAt))
    .slice(0, max);
}

export function cleanState(v: unknown): ThreadState {
  if (typeof v === "string" && (THREAD_STATES as string[]).includes(v)) return v as ThreadState;
  throw new Error(`state must be one of ${THREAD_STATES.join(", ")}`); // i18n-ignore: an API error of the service (server/routes/inbox.ts)
}

export function cleanLevel(v: unknown): Level {
  if (v === undefined || v === null) return 1;
  const n = Number(v);
  if (n === 0 || n === 1 || n === 2 || n === 3) return n;
  throw new Error("level must be 0, 1, 2 or 3"); // i18n-ignore: an API error of the service (server/routes/inbox.ts)
}

export const lastAt = (t: Pick<InboxThread, "lastAt" | "updatedAt" | "messages">) => t.lastAt ?? t.messages.at(-1)?.at ?? t.updatedAt;

/** Newest first. */
export const sortThreads = <T extends Pick<InboxThread, "lastAt" | "updatedAt" | "messages">>(ts: T[]): T[] => [...ts].sort((a, b) => lastAt(b) - lastAt(a));

/** The threads the Inbox keeps when it has more than `max` (server/inbox.ts, every save), newest first. Open threads
 *  (not Done) go first, then by when they were last touched: their newest message or the last change (`updatedAt`).
 *  An older mail the person opens from the mailbox's search is read in as Done with an old newest message; ranked by
 *  that message alone it was cut again in the same save once the Inbox was full, and the page said "This conversation
 *  is gone". */
export function keptThreads<T extends Pick<InboxThread, "lastAt" | "updatedAt" | "messages" | "state">>(ts: T[], max: number): T[] {
  if (ts.length <= max) return sortThreads(ts);
  const touched = (t: T) => Math.max(lastAt(t), t.updatedAt ?? 0);
  const ranked = [...ts].sort((a, b) => Number(a.state === "done") - Number(b.state === "done") || touched(b) - touched(a));
  return sortThreads(ranked.slice(0, max));
}

/** The list's sections, in this order; Done and snoozed threads are in their own view. */
export const GROUPS: { state: ThreadState; label: string }[] = [
  { state: "needs", label: "Needs you" }, // i18n-ignore: translated where shown
  { state: "draft", label: "Drafts ready" }, // i18n-ignore: translated where shown
  { state: "handled", label: "Handled by the agent" }, // i18n-ignore: translated where shown
  { state: "fyi", label: "FYI" },
];

export type InboxView = "inbox" | "done" | "snoozed";

/** The threads a view shows, grouped (Inbox) or flat (Done, Snoozed), newest first; `source`: one channel only. */
export function viewThreads(threads: InboxThread[], view: InboxView, now: number, source?: string | null): InboxThread[] {
  const mine = source ? threads.filter((t) => t.source === source) : threads;
  const snoozed = (t: InboxThread) => !!t.snoozeUntil && t.snoozeUntil > now;
  if (view === "snoozed") return sortThreads(mine.filter(snoozed));
  if (view === "done") return sortThreads(mine.filter((t) => t.state === "done" && !snoozed(t)));
  const open = mine.filter((t) => t.state !== "done" && !snoozed(t));
  return GROUPS.flatMap((g) => sortThreads(open.filter((t) => t.state === g.state)));
}

/** The number the sidebar shows: threads that need the person (Needs you + Drafts ready), not unread ones. */
export const needsCount = (threads: InboxThread[], now: number) =>
  threads.filter((t) => (t.state === "needs" || t.state === "draft") && !(t.snoozeUntil && t.snoozeUntil > now)).length;

/** Each channel chip's number: the threads its Inbox list shows (every open, not snoozed thread, FYI included). */
export function sourceCounts(threads: InboxThread[], now: number): Map<string, number> {
  const c = new Map<string, number>();
  for (const t of viewThreads(threads, "inbox", now)) c.set(t.source, (c.get(t.source) ?? 0) + 1);
  return c;
}

/** The next thread after `id` in the list, else the one before it (after Done or Send). */
export function neighbour(list: InboxThread[], id: string): string | null {
  const i = list.findIndex((t) => t.id === id);
  if (i < 0) return list[0]?.id ?? null;
  return list[i + 1]?.id ?? list[i - 1]?.id ?? null;
}

const NAMES: Record<string, string> = { email: "Email", gmail: "Email", outlook: "Email", slack: "Slack", telegram: "Telegram", whatsapp: "WhatsApp", linkedin: "LinkedIn", discord: "Discord", sms: "SMS", teams: "Teams", x: "X" };
export const channelName = (c: string) => NAMES[c] ?? c.charAt(0).toUpperCase() + c.slice(1);
/** The letter on a channel's badge, and its colour class (styles.css `.ib-ch-<key>`). */
export function channelBadge(c: string): { letter: string; key: string } {
  const key = c === "gmail" || c === "outlook" ? "email" : c;
  const letter: Record<string, string> = { email: "@", slack: "S", telegram: "T", whatsapp: "W", linkedin: "in", discord: "D", sms: "#", teams: "T", x: "X" };
  return { letter: letter[key] ?? c.charAt(0).toUpperCase(), key: NAMES[key] ? key : "other" };
}

/** The brand logo of a channel (web/public/channels/<file>.svg), or null for a letter badge. Mail shows Gmail or
 *  Outlook when its connector or address says which (google-*, gmail.com; ms365, outlook, hotmail), else a letter. */
export function channelLogo(channel: string, connector?: string, account?: string): string | null {
  const c = channel.toLowerCase();
  if (c === "gmail") return "gmail";
  if (c === "outlook") return "outlook";
  if (c === "email" || c === "mail") {
    const hint = `${connector ?? ""} ${account ?? ""}`.toLowerCase();
    if (/google|gmail|googlemail/.test(hint)) return "gmail";
    if (/ms365|microsoft|outlook|hotmail|live\.com|office/.test(hint)) return "outlook";
    return null;
  }
  return ["slack", "telegram", "whatsapp", "linkedin", "discord", "teams", "x"].includes(c) ? c : null;
}

/** Up to two initials of a name or address ("Jane Weber" → JW, "support@example.com" → SU). */
export function initials(name: string): string {
  const n = name.replace(/<.*?>/g, "").replace(/@.*/, "").replace(/[^\p{L}\p{N}\s._-]/gu, " ").trim();
  const words = n.split(/[\s._-]+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

/** A steady colour per person (the same name always gets the same one). */
export function avatarHue(name: string): number {
  let h = 0;
  for (const ch of name.toLowerCase()) h = (h * 31 + ch.codePointAt(0)!) % 360;
  return h;
}

export const sourceName = (s: Pick<InboxSource, "channel" | "account" | "label">) => s.label || `${channelName(s.channel)} · ${s.account}`;

/** Slack-like channels: replies inside a sub-thread show under the message they answer. */
export type ShownMessage = InboxMessage & { depth: 0 | 1 };
export function threadOrder(messages: InboxMessage[]): ShownMessage[] {
  const ids = new Set(messages.map((m) => m.id));
  const byTime = (a: InboxMessage, b: InboxMessage) => a.at - b.at;
  const roots = messages.filter((m) => !m.reply || !ids.has(m.reply) || m.reply === m.id);
  const kids = new Map<string, InboxMessage[]>();
  for (const m of messages) if (m.reply && ids.has(m.reply) && m.reply !== m.id) kids.set(m.reply, [...(kids.get(m.reply) ?? []), m]);
  const out: ShownMessage[] = [];
  const seen = new Set<string>();
  const visit = (m: InboxMessage, depth: 0 | 1) => {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    out.push({ ...m, depth });
    for (const k of [...(kids.get(m.id) ?? [])].sort(byTime)) visit(k, 1);
  };
  for (const r of [...roots].sort(byTime)) visit(r, 0);
  for (const m of [...messages].sort(byTime)) visit(m, 0);
  return out;
}

/** How a mail thread shows, like Superhuman: the newest message and the ones nobody answered yet open, the others one
 *  line each, and a long run of older ones folded into one "N more" line (after the first message). `opened` are the
 *  messages the person clicked open; `all` shows the folded run as lines. Chats (Slack and the others) show every message whole. Pure, tested. */
export type FoldItem = { kind: "open"; m: ShownMessage } | { kind: "line"; m: ShownMessage } | { kind: "more"; ids: string[] };
export function foldThread(shown: ShownMessage[], chat: boolean, opened: ReadonlySet<string> = new Set(), all = false): FoldItem[] {
  if (chat || shown.length <= 2) return shown.map((m) => ({ kind: "open", m }));
  const lastMine = shown.reduce((i, m, k) => (m.fromMe ? k : i), -1);
  const open = (m: ShownMessage, k: number) => k === shown.length - 1 || (k > lastMine && !m.fromMe) || opened.has(m.id);
  const out: FoldItem[] = [];
  let run: ShownMessage[] = [];
  const flush = () => {
    if (run.length > 2 && !all) out.push({ kind: "more", ids: run.map((m) => m.id) });
    else for (const m of run) out.push({ kind: "line", m });
    run = [];
  };
  shown.forEach((m, k) => {
    if (open(m, k)) return flush(), out.push({ kind: "open", m });
    if (k === 0) return out.push({ kind: "line", m });
    run.push(m);
  });
  flush();
  return out;
}

/** A Slack DM (all of it, not one sub-thread) shows like this: the newest message from the other side open, with what came
 *  after it, and everything before it folded into one "N earlier messages" line on top; `all` shows every message. Every
 *  reply goes into the thread of that newest message (`slackReplyTarget`). Pure, tested. */
export function focusDm(shown: ShownMessage[], all = false): FoldItem[] {
  const k = shown.reduce((i, m, j) => (!m.fromMe && !m.depth ? j : i), -1);
  if (all || k <= 0) return shown.map((m) => ({ kind: "open", m }));
  return [{ kind: "more", ids: shown.slice(0, k).map((m) => m.id) }, ...shown.slice(k).map((m) => ({ kind: "open" as const, m }))];
}

/** A Slack conversation that is a whole DM or group DM (its `ext` is the channel alone), not one sub-thread. */
export const isSlackDm = (channel: string | undefined, ext: string) => channel === "slack" && !String(ext).includes(":");

/** The message a reply in a Slack DM answers: the newest top-level message from the other side (the one the DM view
 *  shows open and marks, `focusDm`), else the newest top-level message. A reply in one of the DM's sub-threads is not
 *  a target: the Send would land in that older thread, folded away out of sight. Pure, tested. */
export function slackDmTarget<M extends InboxMessage>(messages: M[]): (M & { depth: number }) | undefined {
  const top = threadOrder(messages).filter((m) => !m.depth) as (M & { depth: number })[];
  return [...top].reverse().find((m) => !m.fromMe) ?? top.at(-1);
}

/** Where an Inbox reply goes in Slack: always a thread reply (Tim, 2026-12-08), never a top-level message. The channel is
 * the first part of the thread's `ext` ("<channel>" or "<channel>:<thread ts>"). A sub-thread or channel conversation
 * (`ext` with a ts) answers in that thread; a whole DM in the thread of the message `slackDmTarget` picks, which is the
 * one the page names ("Reply in the thread of …"). */
export function slackReplyTarget(t: Pick<InboxThread, "ext" | "messages">): { channel: string; threadTs: string | null } {
  const [channel, extTs] = String(t.ext).split(":");
  if (extTs) return { channel, threadTs: extTs };
  const m = slackDmTarget(t.messages ?? []);
  const threadTs = (m && (m.reply && m.reply !== m.id ? m.reply : m.id)) || null;
  return { channel, threadTs };
}

// ---- Writing style ----

/** The sections every style profile has, so drafts in every channel and for every person follow the same frame. */
export const STYLE_SECTIONS = [
  "Language (which language with whom; when it switches)",
  "Form of address (du/Sie, first names, how people are greeted)",
  "Greeting and sign-off (exact words, or none)",
  "Length and structure (typical number of sentences, lists, paragraphs, one message or several)",
  "Tone (direct, warm, formal, casual; humour)",
  "Punctuation and spelling (capitals, dashes, exclamation marks, emoji, typical abbreviations)",
  "Typical phrases the person uses",
  "Never does (things that would not sound like them)",
  "Examples (3 to 5 short real messages, private details removed)",
];

/** What the agent is told when a channel is added or its style is studied again (also shown to the person). */
export function styleStudyPrompt(s: Pick<InboxSource, "id" | "channel" | "account" | "connector">, name: string): string {
  return [
    `[Taskdesk Inbox: study ${name}'s writing style in ${channelName(s.channel)} (${s.account}${s.connector ? `, connector ${s.connector}` : ""}), channel id ${s.id}.]`,
    `Read ${name}'s own sent messages in exactly this channel and account: about 40 recent ones, to different people, written by ${name} (not forwarded, not automatic). Leave out messages written by an agent for ${name} where you can tell.`,
    `Then write the style profile in English, with these sections (short bullet points each, concrete, quote ${name}'s real words):`,
    ...STYLE_SECTIONS.map((x, i) => `${i + 1}. ${x}`),
    `Save it: api POST /api/inbox/sources/${s.id}/style with {"style": "<the profile in markdown>", "samples": <number of messages read>}. If you cannot read sent messages there, save {"error": "<why, one sentence>"} instead.`,
    `Every draft you write for this channel follows this profile. Say in one line what you found; no card.`,
  ].join("\n");
}

/** Text as a person reads it: character references decoded, invisible filler (mail preheaders) gone,
 * no runs of blank lines or layout indentation. The sync stores mail this way (kit/lib/inboxsync.mjs `tidyText`); this
 * also cleans what was stored before and what other sources post. A ZWNJ/ZWJ between two real characters is part of
 * the text (emoji sequences, Persian words), as in `tidyText`; between spaces, filler or the edges it is padding. */
export function readable(t: string): string {
  const named: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", zwnj: "\u200c", zwj: "\u200d", shy: "" };
  const real = (c: string | undefined) => c !== undefined && !/\s/.test(c) && !/[\u200b-\u200f\u00ad\ufeff\u034f\u2060-\u2064\u180e]/.test(c);
  return t
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
        return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : m;
      }
      const key = e.toLowerCase();
      return Object.hasOwn(named, key) ? named[key] : m;
    })
    .replace(/[\u200b-\u200f\u00ad\ufeff\u034f\u2060-\u2064\u180e]/g, (m, off: number, s: string) => ((m === "\u200c" || m === "\u200d") && real(s[off - 1]) && real(s[off + 1]) ? m : ""))
    .replace(/[\u00a0\t ]+/g, " ")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
