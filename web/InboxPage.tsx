// EXPERIMENTAL BETA — NOT READY TO USE:
// The Inbox is an experimental beta feature and is NOT ready for general use. It is hidden by default for new users
// and must be explicitly enabled in Settings › App › Advanced (web/features.ts).
//
// The Inbox page (docs/inbox.md), like Superhuman: one list of every conversation from every channel (#/inbox, G I);
// a row opens the whole thread in the middle, with its draft under it, next to that conversation's own session (App.tsx
// puts its chat on the right). Taskdesk reads the channels itself (server/inboxsync.ts), no agent fills the list. Keys: J/K move, ↵ opens, E archive, H later, / search (inboxsearch.ts), Esc back; in a thread ↵ sends the draft,
// R replies to the sender, ↵ replies to all, F forwards (like Superhuman), U marks it unread, A asks the agent about
// the thread, J/K the next and previous thread. Mail shows as it looks (MailBody.tsx). The rules are in inbox-rules.ts.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { api, type InboxAuto, type InboxRemoteHit, type InboxSearchResult, type ProviderStatus } from "./api.ts";
import { I } from "./icons.tsx";
import { ROW_MARK_TEXT, type RowMark as RowMarkKind } from "./rowstatus.ts";
import { Badge as UiBadge, Button, Chip, CloseX, Empty, IconButton, Notice, SearchEmpty, SearchField, Segmented, Select, Shimmer, StatusMark, Switch, Kbd, Count, type BadgeTone } from "./ui.tsx";
import { InboxListSkeleton } from "./skeletons.tsx";
import { Button as UiButton } from "./components/ui/button.tsx";
import { Input } from "./components/ui/input.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { ChatComposer } from "./ChatComposer.tsx";
import { Label } from "./components/ui/label.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./components/ui/collapsible.tsx";
import { ago, Md } from "./md.tsx";
import {
  avatarHue,
  channelBadge,
  channelLogo,
  channelName,
  initials,
  GROUPS,
  lastAt,
  neighbour,
  sourceName,
  STYLE_SECTIONS,
  readable,
  threadOrder,
  viewThreads,
  sourceCounts,
  focusDm,
  foldThread,
  isSlackDm,
  slackDmTarget,
  type InboxData,
  type InboxMessage,
  type InboxSource,
  type InboxThread,
  type InboxView,
} from "./inbox-rules.ts";
import { isTyping, inOverlay } from "./typing.ts";
import { useConfirm } from "./ConfirmDialog.tsx";
import { highlight, marksOf, parseSearch, searchThreads, snippetOf } from "./inboxsearch.ts";
import { quote, recordCant, undoable } from "./undo.ts";
import { getLang, langLocale, t as tMod, useT, useTN, whenAt } from "./i18n.ts";
import { RemindDialog } from "./dialogs.tsx";
import { HtmlMail, TextMail } from "./MailBody.tsx";
import { LabelPicker, type MailLabel } from "./MailLabels.tsx";
import { SlackMessage, SlackPlace, useSlackEmoji } from "./SlackBody.tsx";
import { cachedSlack, loadSlack, patchSlack, prefetchSlack, viewKey } from "./slackcache.ts";

/** How long a conversation waits for the first read of its Slack look before it shows the plain text. */
const SLACK_WAIT_MS = 4000;
import { SlackCompose } from "./SlackCompose.tsx";
import { CalendarPane, localZone } from "./InboxCalendar.tsx";
import { dayOf, shiftDay } from "./inboxcalendar.ts";
/** The Inbox page's width from which the calendar pane stands beside the list; narrower, it opens over the list. */
const CAL_BESIDE = 900;
import { emojify, toggleReaction, toSlackText, type Member } from "./slackview.ts";
import type { SlackView } from "../kit/lib/slackview.mjs";
import { fileSize, formatAddr, parseAddrs, recipientsLine, replyRecipients } from "./mailview.ts";
import { INBOX_ACT, INBOX_COMPOSE, queueAct, setInboxSel, takeAct, THREAD_ACTS, type InboxAct } from "./inboxcommands.ts";
import { SnippetBox } from "./Snippets.tsx";
import { addRecipients } from "./snippets.ts";
import { INBOX_RESTORE, RemindControl, ScheduledView, sendTimed, setRestoreThreadHook, takeRestore, ThreadTiming, TimePicker, useOutbox, type Snapshot } from "./SendTiming.tsx";
import { givenBackText, noReplyFirst, noReplyIds, type OutBody, type Remind } from "./sendlater.ts";

/** A part that opens and closes (shadcn's Collapsible, instead of <details>): a quiet button with a chevron, and its
 *  panel under it. */
function Disclosure({ label, className, children }: { label: ReactNode; className?: string; children: ReactNode }) {
  return (
    <Collapsible className={`disclosure ${className ?? ""}`}>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="disclosure-btn">
          <I.chevron /> {label}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="disclosure-body">{children}</CollapsibleContent>
    </Collapsible>
  );
}

type MailMsg = NonNullable<Awaited<ReturnType<typeof api.inboxMail>>["messages"]>[number];
/** What the compose under the thread does: Reply (sender), Reply all, or Forward; `msg` the message it answers. */
type Compose = { mode: "reply" | "all" | "forward"; msg?: string; to?: string; cc?: string; edited?: boolean; /** forward: attachments the person took out (their numbers) */ drop?: number[] };

/** Dates and times: German in German, else the browser's own (as before). */
const loc = (): string | string[] => (getLang() === "en" ? [] : langLocale());
/** "Back tomorrow 9:00": the same words as a session's Later (App.tsx setReminder). */
const snoozedSaid = (until: number) => tMod("Back {when}", { when: whenAt(until) });
const unsnoozedSaid = () => tMod("Back in the Inbox");

/** H: the same dialog as a task's reminder (dialogs.tsx RemindDialog): type a time or pick one, ↑ ↓, ↵. */
function SnoozeDialog({ t, now, onPick, onClear, onClose }: { t: InboxThread; now: number; onPick: (until: number) => void; onClear: () => void; onClose: () => void }) {
  return (
    <RemindDialog
      title={t.subject || who(t)}
      current={t.snoozeUntil && t.snoozeUntil > now ? t.snoozeUntil : null}
      heading="Later" // i18n-ignore: tr() in RemindDialog
      lede="“{title}” comes back to the Inbox at this time."
      clear={{ label: "Remove the reminder", hint: "back in the Inbox now" }} // i18n-ignore: tr() in RemindDialog
      onPick={onPick}
      onClear={onClear}
      onClose={onClose}
    />
  );
}


/** "sonnet" → "Sonnet"; full model ids stay as they are. */
const niceModel = (m: string) => (/^[a-z]+$/.test(m) ? m[0].toUpperCase() + m.slice(1) : m);

export type InboxState = { sources: InboxSource[]; threads: (InboxThread & { count?: number })[]; auto?: InboxAuto; rules?: string };

// English keys, translated where shown.
const LEVELS = ["Read only", "Drafts", "Sends routine replies", "Sends replies"];
const ADD_CHANNELS = ["email", "slack", "telegram", "whatsapp", "linkedin", "discord", "teams", "sms"];

/** A channel's logo on a small white tile (the brand's own mark), or its letter when the brand is not known. */
export function Badge({ channel, connector, account, small }: { channel: string; connector?: string; account?: string; small?: boolean }) {
  const logo = channelLogo(channel, connector, account);
  if (logo)
    return (
      <span className={`ib-ch logo${small ? " small" : ""}`} title={channelName(channel)} aria-hidden>
        <img src={`/channels/${logo}.svg`} alt="" draggable={false} />
      </span>
    );
  const b = channelBadge(channel);
  return (
    <span className={`ib-ch ib-ch-${b.key}${small ? " small" : ""}`} title={channelName(channel)} aria-hidden>
      {b.letter}
    </span>
  );
}
const SrcBadge = ({ s, small }: { s?: InboxSource; small?: boolean }) => <Badge channel={s?.channel ?? "other"} connector={s?.connector} account={s?.account} small={small} />;

/** A person's round avatar with their initials; the channel's logo sits on its corner. */
function Avatar({ name, me, s }: { name: string; me?: boolean; s?: InboxSource }) {
  const tr = useT();
  const hue = avatarHue(name);
  return (
    <span className={`ib-av${me ? " me" : ""}`} style={me ? undefined : { background: `hsl(${hue} 42% 46%)` }} aria-hidden>
      {me ? tr("You") : initials(name)}
      {s && <SrcBadge s={s} small />}
    </span>
  );
}

const time = (ts: number, now: number) => {
  const d = new Date(ts);
  const n = new Date(now);
  if (d.toDateString() === n.toDateString()) return d.toLocaleTimeString(loc(), { hour: "2-digit", minute: "2-digit" });
  if (now - ts < 6 * 86400e3) return d.toLocaleDateString(loc(), { weekday: "short" });
  return d.toLocaleDateString(loc(), { day: "numeric", month: "short" });
};

/** Inside a thread: the day and always the clock time. */
const timeFull = (ts: number, now: number) => {
  const d = new Date(ts);
  const clock = d.toLocaleTimeString(loc(), { hour: "2-digit", minute: "2-digit" });
  const t = time(ts, now);
  return new Date(now).toDateString() === d.toDateString() ? clock : `${t}, ${clock}`;
};

// English keys, translated where shown.
const STATE_TAG: Record<string, { tone: BadgeTone; label: string }> = {
  needs: { tone: "warn", label: "Needs you" }, // i18n-ignore
  draft: { tone: "outline", label: "Draft" }, // i18n-ignore
  handled: { tone: "neutral", label: "Handled" }, // i18n-ignore
  fyi: { tone: "neutral", label: "FYI" }, // i18n-ignore
  done: { tone: "neutral", label: "Archived" }, // i18n-ignore
};

/** A row's or a card's state word: the shared Badge (docs/ui.md rule 4), small. */
const Tag = ({ tone = "neutral", children }: { tone?: BadgeTone; children: ReactNode }) => (
  <UiBadge size="sm" tone={tone} className="ib-tag">
    {children}
  </UiBadge>
);

/** The row's one pill: what is going on now (researching, sending, failed), else the state. In the Inbox the group header
 *  already says Needs you / Drafts ready / Handled / FYI, so only a pill that adds something shows there. */
function rowTag(t: InboxThread, view: string, tr: (k: string) => string) {
  if (t.researching && !t.draft) return <Tag>{tr("Researching")}</Tag>;
  if (t.draft?.state === "sending") return <Tag tone="outline">{tr("Sending…")}</Tag>;
  if (t.draft?.state === "failed") return <Tag tone="bad">{tr("Not sent")}</Tag>;
  if (t.waits && !t.draft && view !== "inbox") return <Tag tone="warn">{tr("Needs you")}</Tag>;
  if (view === "inbox") return t.draft && t.state !== "draft" ? <Tag tone="outline">{tr("Draft ready")}</Tag> : null;
  const tag = STATE_TAG[t.state];
  return tag ? <Tag tone={tag.tone}>{t.state === "draft" ? tr("Draft ready") : tr(tag.label)}</Tag> : null;
}

/** The row's gray text: what the agent is doing or needs, else its summary, else the newest message. */
const rowLine = (t: InboxThread, last?: InboxMessage) =>
  t.researching && !t.draft ? t.summary || tMod("Its agent reads the conversation…") : t.waits && !t.draft ? t.waits : readable(t.summary || last?.text || "").replace(/\s+/g, " ").slice(0, 200);

const typing = () => isTyping();

/** Puts text into the agent's reply box (Chat.tsx listens) and focuses it. */
export function askAgent(agent: string, text: string) {
  window.dispatchEvent(new CustomEvent("taskdesk:draft", { detail: { taskId: agent, text } }));
}

export const who = (t: Pick<InboxThread, "people" | "messages">) => t.people.join(", ") || t.messages.at(-1)?.from || tMod("Unknown");

/** The thread's own session: the one it has, else a new one (made by the service). */
async function sessionOf(t: Pick<InboxThread, "id" | "task">): Promise<string> {
  return t.task ?? (await api.inboxSession(t.id)).task;
}

type Flash = (m: string, opts?: { undo?: boolean }) => void;
/** Optimistically hidden threads (sent, archived, snoozed or trashed from the thread view): hidden on frame 0 until the
 *  server's update changes their state/timestamp, or Undo/error brings them back. */
type HiddenMark = { state: string; snoozeUntil: number | null; updatedAt: number };
const hiddenThreads = new Map<string, HiddenMark>();
const hiddenSubs = new Set<() => void>();
const notifyHidden = () => hiddenSubs.forEach((f) => f());
function hideThread(t: Pick<InboxThread, "id" | "state" | "snoozeUntil" | "updatedAt">) {
  hiddenThreads.set(t.id, { state: t.state, snoozeUntil: t.snoozeUntil ?? null, updatedAt: t.updatedAt });
  notifyHidden();
}
function unhideThread(id: string) {
  if (!hiddenThreads.delete(id)) return;
  notifyHidden();
}
function isThreadHidden(t: Pick<InboxThread, "id" | "state" | "snoozeUntil" | "updatedAt">): boolean {
  const h = hiddenThreads.get(t.id);
  if (!h) return false;
  if (h.state === t.state && h.snoozeUntil === (t.snoozeUntil ?? null) && h.updatedAt === t.updatedAt) return true;
  hiddenThreads.delete(t.id);
  return false;
}
function useHiddenVersion(): number {
  const [v, bump] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    hiddenSubs.add(bump);
    return () => void hiddenSubs.delete(bump);
  }, []);
  return v;
}
setRestoreThreadHook(unhideThread);

/** Done and snooze are steps of the app's one undo history (undo.ts): Z puts the conversation back as it was, in the
 *  Inbox and in the mailbox (the same edit mirrors it), and goes back to it like Superhuman and a task's Archive:
 *  `back` opens it again (thread view) or puts the cursor on its row (list). Without a step, Z took back the action
 *  before it. */
function putAway(t: InboxThread, what: string, fields: Parameters<typeof api.inboxEditThread>[1], back?: () => void) {
  const before = { state: t.state, unread: t.unread, snoozeUntil: t.snoozeUntil ?? null };
  return undoable(`${what} ${quote(t.subject || who(t))}`, () => api.inboxEditThread(t.id, fields), () => (back?.(), api.inboxEditThread(t.id, before)));
}

/** A new channel: Z removes it again (only one this action made; one that was there already stays). */
function addSource(what: string, fields: Parameters<typeof api.inboxAddSource>[0]) {
  return undoable(what, () => api.inboxAddSource(fields), (r) => (r.created ? api.inboxRemoveSource(r.source.id) : undefined));
}
/** An action that has gone out (to an agent, to a channel): Z says so instead of taking back the step before it. */
const cant = (what: string, why: string) => void recordCant(what, why);

export const threadRef = (t: Pick<InboxThread, "id" | "subject" | "people">) => `[Inbox thread ${t.id}: ${t.subject || t.people.join(", ") || "conversation"}] `;

// ---------------- The list ----------------

function readKept<T>(key: string, initial: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? initial : (JSON.parse(raw) as T);
  } catch {
    return initial;
  }
}

/** State kept on this device across the list's unmount (opening a thread) and reloads. */
function useKept<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => readKept(key, initial));
  const set = useCallback(
    (x: T) => {
      setV(x);
      try {
        localStorage.setItem(key, JSON.stringify(x));
      } catch {}
    },
    [key],
  );
  return [v, set];
}

/** The Inbox opens on Channels and style next time (the Inbox manager's gear on the Bots page). */
export function inboxOpensChannels() {
  writeKept("inbox:view", "channels");
}

/** Writes one kept value (useKept's storage) from outside the list, e.g. the thread's ⌘K going to a view. */
function writeKept(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {}
}

/** The search's words marked in a row (inboxsearch.ts highlight). */
function Hi({ text, marks }: { text: string; marks: string[] }) {
  if (!marks.length) return <>{text}</>;
  return (
    <>
      {highlight(text, marks).map((p, i) =>
        p.hit ? (
          <mark key={i} className="ib-hit">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

/** The search stays as it was when the person opens a result and comes back (the list unmounts meanwhile). */
let keptQuery: string | null = null;
/** …and the cursor on the result that was opened. */
let keptScur: string | null = null;
/** The mailbox's own search waits this long after the last key (Enter asks at once). */
const REMOTE_AFTER_MS = 350;
/** A search hit of this channel comes into the Inbox (read in code with its connector), not out to the app. */
const opensHere = (s?: { channel: string; connector?: string }) => !!s?.connector && (s.channel === "email" || s.channel === "slack");
const farKey = (h: Pick<InboxRemoteHit, "source" | "ext">) => `far:${h.source}:${h.ext}`;

export function InboxList(props: {
  data: InboxState | null;
  now: number;
  onOpen: (id: string) => void;
  flash: Flash;
  /** The mark of a conversation's session the person wrote to (`listed`): the same mark as in the task lists, so a
   *  row shows its agent at work after the person's message, and their turn again when it waits. Null: no mark. */
  markOf?: (task: string) => RowMarkKind | null;
}) {
  const { data, now, flash } = props;
  const tr = useT();
  const tn = useTN();
  const slackEmoji = useSlackEmoji(!!data?.sources.some((x) => x.channel === "slack"));
  // The view and the channel filter survive opening a conversation and coming back (this device, `kept`).
  const [view, setView] = useKept<InboxView | "channels" | "scheduled">("inbox:view", "inbox");
  const [source, setSource] = useKept<string | null>("inbox:source", null);
  // Send timing (SendTiming.tsx): "No reply yet" conversations on top, and the Scheduled view.
  const outbox = useOutbox();
  const noReply = useMemo(() => noReplyIds(outbox?.followups ?? []), [outbox]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [snoozing, setSnoozing] = useState<string | null>(null);
  const threads = data?.threads ?? [];
  // Search, like Superhuman's (docs/inbox.md "Search"): `/` opens it; every known conversation at once while typing
  // (inboxsearch.ts), then the mailbox's own search (Gmail, Slack) after a short pause or Enter. Null: closed.
  const [query, setQueryState] = useState<string | null>(keptQuery);
  const setQuery = useCallback((q: string | null) => {
    keptQuery = q;
    setQueryState(q);
  }, []);
  const searching = query !== null;
  const q = (query ?? "").trim();
  const searchBox = useRef<HTMLInputElement>(null);
  const [remote, setRemote] = useState<InboxSearchResult | null>(null);
  const [remoteError, setRemoteError] = useState<{ q: string; message: string } | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [scur, setScur] = useState<string | null>(keptScur);
  const remoteTimer = useRef<number | undefined>(undefined);
  const askRemote = useCallback((text: string) => {
    window.clearTimeout(remoteTimer.current);
    if (!text) return;
    setRemoteError(null);
    setAsking(text);
    api.inboxSearch(text).then(
      (r) => {
        if ((keptQuery ?? "").trim() === text) setRemote(r);
      },
      (e: Error) => {
        if ((keptQuery ?? "").trim() === text) setRemoteError({ q: text, message: e.message });
      },
    ).finally(() => setAsking((a) => (a === text ? null : a)));
  }, []);
  useEffect(() => {
    if (!q || remote?.q === q) return;
    remoteTimer.current = window.setTimeout(() => askRemote(q), REMOTE_AFTER_MS);
    return () => window.clearTimeout(remoteTimer.current);
  }, [q, remote?.q, askRemote]);
  const parsed = useMemo(() => parseSearch(q), [q]);
  const marks = useMemo(() => marksOf(parsed), [parsed]);
  const found = useMemo(() => {
    if (!searching || !q) return { local: [] as InboxThread[], far: [] as InboxRemoteHit[], done: false };
    const local = searchThreads(threads, parsed, now);
    const fresh = remote?.q === q ? remote : null;
    if (fresh) {
      // The service's own match over whole threads, and the mailbox's hits the Inbox already has: shown once, here.
      const have = new Set(local.map((t) => t.id));
      const byIdT = new Map(threads.map((t) => [t.id, t]));
      for (const id of [...fresh.local, ...fresh.remote.map((h) => h.known ?? "")]) {
        const t = id && !have.has(id) ? byIdT.get(id) : undefined;
        if (t) (local.push(t), have.add(id));
      }
      local.sort((a, b) => lastAt(b) - lastAt(a));
    }
    const far = fresh ? fresh.remote.filter((h) => !h.known || !threads.some((t) => t.id === h.known)) : [];
    return { local, far, done: !!fresh };
  }, [searching, q, parsed, threads, now, remote]);
  const keys = useMemo(() => [...found.local.map((t) => t.id), ...found.far.map(farKey)], [found]);
  const scurKey = scur && keys.includes(scur) ? scur : keys[0] ?? null;
  const sources = data?.sources ?? [];
  // A channel that was removed since falls back to All.
  const src = source && sources.some((s) => s.id === source) ? source : null;
  // Done and snooze act at once, like Superhuman: the row fades and folds up (`leaving`, 150 ms, css/inbox-split.css
  // `.ib-row-wrap.leaving`), then stays hidden (`gone`) until the server's list no longer has it in this view; the
  // cursor is on the next row from the first frame. A failed call brings the row back.
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const hiddenVer = useHiddenVersion();
  const shownAll = useMemo(() => (view === "channels" || view === "scheduled" ? [] : view === "inbox" ? noReplyFirst(viewThreads(threads, "inbox", now, src), outbox?.followups ?? []) : viewThreads(threads, view, now, src)), [threads, view, now, src, outbox]);
  useEffect(() => {
    // The server caught up: forget hidden rows it no longer lists here (a thread that comes back shows again).
    setGone((g) => {
      if (!g.size) return g;
      const ids = new Set(shownAll.map((t) => t.id));
      const next = new Set([...g].filter((id) => ids.has(id)));
      return next.size === g.size ? g : next;
    });
  }, [shownAll]);
  const list = useMemo(() => shownAll.filter((t) => !gone.has(t.id) && !isThreadHidden(t)), [shownAll, gone, hiddenVer]);
  // Keys and the cursor skip rows on their way out.
  const live = useMemo(() => list.filter((t) => !leaving.has(t.id)), [list, leaving]);
  const byId = useMemo(() => new Map(sources.map((s) => [s.id, s])), [sources]);
  // The Slack conversations at the top of the list read ahead (a moment after the list settles), so the one opened
  // next shows in its Slack look at once; a row under the mouse too.
  const isSlackT = useCallback((t: InboxThread) => !!byId.get(t.source)?.connector && byId.get(t.source)?.channel === "slack", [byId]);
  useEffect(() => {
    const top = shownAll.slice(0, 12).filter(isSlackT);
    if (!top.length) return;
    const timer = window.setTimeout(() => prefetchSlack(top, 4), 800);
    return () => window.clearTimeout(timer);
  }, [shownAll, isSlackT]);
  const cur = live.find((t) => t.id === cursor) ?? live[0];

  const away = useCallback(
    (t: InboxThread, ok: string, fields: Parameters<typeof api.inboxEditThread>[1]) => {
      // Z brings the row back at once, also before the server's list caught up.
      const back = () => {
        setGone((g) => {
          const n = new Set(g);
          n.delete(t.id);
          return n;
        });
        setCursor(t.id);
      };
      const call = () => putAway(t, ok, fields, back);
      // In a search the row stays (it still matches) and shows its new state once the Inbox is read again.
      if (keptQuery !== null) {
        flash(ok, { undo: true });
        call().catch((e: Error) => flash(e.message));
        return;
      }
      setCursor(neighbour(live, t.id));
      setLeaving((l) => new Set(l).add(t.id));
      const ms = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : 150;
      window.setTimeout(() => {
        setGone((g) => new Set(g).add(t.id));
        setLeaving((l) => {
          const n = new Set(l);
          n.delete(t.id);
          return n;
        });
      }, ms);
      flash(ok, { undo: true });
      call().catch((e: Error) => {
        setGone((g) => {
          const n = new Set(g);
          n.delete(t.id);
          return n;
        });
        flash(e.message);
      });
    },
    [live, flash],
  );
  /** The agent icon (and A): opens the conversation with the cursor in its own agent's reply box. */
  const askRow = useCallback(
    (t: InboxThread) => {
      queueAct(t.id, "ask");
      if (keptQuery !== null) keptScur = t.id;
      props.onOpen(t.id);
    },
    [props],
  );
  const done = useCallback(
    (t: InboxThread) =>
      away(t, t.state === "done" ? tr("Back in the Inbox") : tr("Archived"), { state: t.state === "done" ? "needs" : "done", unread: false }),
    [away, tr],
  );
  const snooze = useCallback(
    (t: InboxThread, until: number | null) => {
      setSnoozing(null);
      away(t, until ? snoozedSaid(until) : unsnoozedSaid(), { snoozeUntil: until });
    },
    [away],
  );

  const sources_ = data?.sources;
  /** A hit of the mailbox's own search: a Gmail thread or Slack conversation comes into the Inbox (Archive) and opens;
   *  a channel the Inbox does not read in code opens in its own app. */
  const openFar = useCallback(
    (h: InboxRemoteHit) => {
      const s = sources_?.find((x) => x.id === h.source);
      if (!opensHere(s)) {
        if (h.url) window.open(h.url, "_blank", "noopener");
        return;
      }
      setOpening(farKey(h));
      api.inboxOpen(h.source, h.ext).then(
        (t) => {
          setOpening(null);
          window.dispatchEvent(new Event(INBOX_EVENT));
          keptScur = t.id;
          props.onOpen(t.id);
        },
        (e: Error) => (setOpening(null), flash(e.message)),
      );
    },
    [sources_, props, flash],
  );
  const openSearch = useCallback(() => {
    if (keptQuery === null) setQuery("");
    window.setTimeout(() => searchBox.current?.focus(), 0);
  }, [setQuery]);
  const closeSearch = useCallback(() => {
    window.clearTimeout(remoteTimer.current);
    keptScur = null;
    setQuery(null);
    setRemote(null);
    setRemoteError(null);
    setScur(null);
  }, [setQuery]);
  /** J/K, ↑/↓ over the results: the Inbox's first, then the mailbox's. */
  const stepSearch = useCallback(
    (d: 1 | -1) => {
      const i = scurKey ? keys.indexOf(scurKey) : -1;
      const next = keys[Math.max(0, Math.min(keys.length - 1, i + d))];
      if (next) {
        setScur(next);
        document.querySelector(`[data-key="${CSS.escape(next)}"]`)?.scrollIntoView({ block: "nearest" });
      }
    },
    [keys, scurKey],
  );
  const openKey = useCallback(
    (key: string | null) => {
      if (!key) return;
      const far = found.far.find((h) => farKey(h) === key);
      if (far) return openFar(far);
      keptScur = key;
      props.onOpen(key);
    },
    [found.far, openFar, props],
  );
  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const take = () => (e.preventDefault(), e.stopPropagation());
    if (e.key === "Escape" && !query) return take(), closeSearch();
    if (e.key === "ArrowDown") return take(), stepSearch(1);
    if (e.key === "ArrowUp") return take(), stepSearch(-1);
    // Enter: the mailbox's own search now, and the keys go to the results (J/K, ↵ opens, E, H).
    if (e.key === "Enter") {
      take();
      if (q && remote?.q !== q) askRemote(q);
      searchBox.current?.blur();
    }
  };

  // Read and unread from the list (U), like the thread's U: in the Inbox and in Gmail (the mirror), Z takes it back.
  const markRead = useCallback(
    (t: InboxThread, unread: boolean) => {
      const ok = unread ? tr("Marked unread") : tr("Marked read");
      flash(ok, { undo: true });
      putAway(t, ok, { unread }).catch((e: Error) => flash(e.message));
    },
    [flash, tr],
  );
  // The calendar pane (InboxCalendar.tsx, docs/inbox.md "Calendar"): 0 shows or hides it. Beside the list while the page
  // is wide enough (kept on this device); narrower, the pane leaves the row and 0 opens it over the list (not kept).
  const pageRef = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = pageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < CAL_BESIDE));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [calKept, setCalKept] = useKept<boolean>("inbox:calendar", false);
  const [calOver, setCalOver] = useState(false);
  const calShown = narrow ? calOver : calKept;
  const [calDay, setCalDay] = useState(() => dayOf(Date.now(), localZone()));
  const toggleCal = useCallback(() => (narrow ? setCalOver((v) => !v) : setCalKept(!calKept)), [narrow, calKept, setCalKept]);
  const calStep = useCallback((by: number) => setCalDay((d) => (by ? shiftDay(d, by) : dayOf(Date.now(), localZone()))), []);
  // The selected conversation, for ⌘K (inboxcommands.ts): the search's cursor while searching, else the list's.
  const selected = searching ? found.local.find((x) => x.id === scurKey) ?? null : view === "channels" ? null : cur ?? null;
  useEffect(() => {
    setInboxSel({ thread: selected, open: false, starred: null, sources, query: searching && q ? q : undefined, calendar: calShown });
  }, [selected, sources, searching, q, calShown]);
  useEffect(() => () => setInboxSel(null), []);
  /** One command of ⌘K or a key (inboxcommands.ts) on the selected conversation, or on the list itself. */
  const act = useCallback(
    (a: InboxAct) => {
      if (a === "compose") return void window.dispatchEvent(new Event(INBOX_COMPOSE));
      if (a === "calendar") return toggleCal();
      if (a === "calendar:prev" || a === "calendar:next" || a === "calendar:today") return calStep(a === "calendar:prev" ? -1 : a === "calendar:next" ? 1 : 0);
      if (a === "search") return openSearch();
      if (a.startsWith("view:")) return closeSearch(), setView(a.slice(5) as InboxView | "channels" | "scheduled");
      if (a.startsWith("source:")) return closeSearch(), setView("inbox"), setSource(a === "source:all" ? null : a.slice(7));
      const t = selected;
      if (!t) return;
      if (a === "done") return done(t);
      if (a === "snooze") return setSnoozing(t.id);
      if (a === "read" || a === "unread") return markRead(t, a === "unread");
      if (a === "open") return void (t.url && window.open(t.url, "_blank", "noopener"));
      if (a === "ask") return askRow(t);
      // Reply, Star, Label, Trash: in the open thread (it runs the command once it has opened).
      if (THREAD_ACTS.has(a)) {
        queueAct(t.id, a);
        if (searching) keptScur = t.id;
        props.onOpen(t.id);
      }
    },
    [selected, done, markRead, openSearch, closeSearch, setView, setSource, searching, props, toggleCal, calStep],
  );
  useEffect(() => {
    const on = (e: Event) => act((e as CustomEvent<InboxAct>).detail);
    window.addEventListener(INBOX_ACT, on);
    return () => window.removeEventListener(INBOX_ACT, on);
  }, [act]);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (inOverlay(e)) return; // an open dropdown or menu has its own keys
      if (typing() || e.metaKey || e.ctrlKey || e.altKey || document.querySelector(".scrim")) return;
      const take = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      const k = e.key;
      // The calendar pane: 0 shows or hides it; while it shows, ← → step a day (→ leaves the toast's Next task alone), T today.
      if (k === "0") return take(), toggleCal();
      if (calShown && !e.shiftKey) {
        if (k === "ArrowLeft") return take(), calStep(-1);
        if (k === "ArrowRight" && !document.querySelector(".toast-btn.go")) return take(), calStep(1);
        if (k === "t") return take(), calStep(0);
        if (k === "Escape" && narrow) return take(), setCalOver(false);
      }
      if (k === "/" && view !== "channels") return take(), openSearch();
      if (k === "c" && sources.some((x) => x.channel === "email" && x.connector)) return take(), act("compose");
      if (k === "O" && selected?.url) return take(), act("open");
      if (k === "u" && selected) return take(), act(selected.unread ? "read" : "unread");
      if (searching) {
        if (k === "Escape") return take(), (query ? (setQuery(""), setScur(null), searchBox.current?.focus()) : closeSearch());
        if (k === "j" || k === "ArrowDown") return take(), stepSearch(1);
        if (k === "k" || k === "ArrowUp") return take(), stepSearch(-1);
        if (k === "Enter") return take(), openKey(scurKey);
        const t = found.local.find((x) => x.id === scurKey);
        if (!t) return;
        if (k === "e") return take(), done(t);
        if (k === "h") return take(), setSnoozing(t.id);
        if (k === "a") return take(), askRow(t);
        return;
      }
      if (k === "Escape" && view !== "inbox") return take(), setView("inbox");
      if (view === "channels" || view === "scheduled") return;
      const i = cur ? live.indexOf(cur) : -1;
      if (k === "j" || k === "ArrowDown") return take(), setCursor(live[Math.min(live.length - 1, i + 1)]?.id ?? null);
      if (k === "k" || k === "ArrowUp") return take(), setCursor(live[Math.max(0, i - 1)]?.id ?? null);
      if (!cur) return;
      if (k === "Enter") return take(), props.onOpen(cur.id);
      if (k === "e") return take(), done(cur);
      if (k === "h") return take(), setSnoozing(cur.id);
      if (k === "a") return take(), askRow(cur);
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [list, live, cur, view, done, props, searching, query, setQuery, openSearch, closeSearch, stepSearch, openKey, scurKey, found.local, act, selected, sources, askRow, toggleCal, calStep, calShown, narrow]);

  const counts = useMemo(() => sourceCounts(threads, now), [threads, now]);

  /** One conversation's row: the list's and the search's (`marks`: the searched words, `line`: the found text). */
  const threadRow = (t: InboxThread, o: { rowView: string; sel: boolean; hover: () => void; marks?: string[]; line?: string | null; head?: string | null; leaving?: boolean }) => {
    const s = byId.get(t.source);
    const last = t.messages.at(-1);
    const mark = t.task ? props.markOf?.(t.task) : null;
    const m = o.marks ?? [];
    const later = o.rowView === "search" && !!t.snoozeUntil && t.snoozeUntil > now;
    return (
      <div key={t.id} className={`ib-row-wrap ${o.leaving ? "leaving" : ""}`}>
        {o.head && <div className="ib-group">{o.head}</div>}
        <div role="option" data-key={t.id} aria-selected={o.sel} className={`ib-row ${o.sel ? "sel" : ""} ${t.unread ? "unread" : ""}`} onClick={() => (o.rowView === "search" && (keptScur = t.id), props.onOpen(t.id))} onMouseMove={() => !o.sel && o.hover()} onMouseEnter={() => isSlackT(t) && prefetchSlack([t], 1)}>
          <span className="ib-udot" aria-hidden />
          <SrcBadge s={s} small />
          <span className="ib-who">
            <Hi text={who(t)} marks={m} />
          </span>
          <span className="ib-line">
            {mark && <StatusMark className="row-mark" state={mark} label={tr(ROW_MARK_TEXT[mark])} title={tr(ROW_MARK_TEXT[mark])} />}
            {later ? <Tag>{tr("Later")}</Tag> : noReply.has(t.id) && o.rowView !== "done" ? <Tag tone="warn">{tr("No reply yet")}</Tag> : rowTag(t, o.rowView, tr)}
            <span className="ib-subj">
              <Hi text={(s?.channel === "slack" && t.subject ? emojify(t.subject, slackEmoji) : t.subject) || (last && readable(last.text).replace(/\s+/g, " ").slice(0, 120)) || tr("Conversation")} marks={m} />
            </span>
            <span className="ib-pv">
              — <Hi text={o.line ?? rowLine(t, last)} marks={m} />
            </span>
          </span>
          {/* The date, or on hover and the selected row the quiet actions: done, remind, its agent. */}
          <span className="ib-end">
            <span className="ib-time">{o.rowView === "snoozed" && t.snoozeUntil ? tr("until {when}", { when: time(t.snoozeUntil, now) }) : time(lastAt(t), now)}</span>
            <span className="ib-acts">
              <IconButton tip={t.state === "done" ? tr("Back to Inbox · E") : tr("Done: archive · E")} label={t.state === "done" ? tr("Back to Inbox") : tr("Done: archive")} onClick={(e) => (e.stopPropagation(), done(t))}>
                {t.state === "done" ? <I.unarchive /> : <I.check />}
              </IconButton>
              <IconButton tip={tr("Remind me later… · H")} label={tr("Later")} onClick={(e) => (e.stopPropagation(), setSnoozing(t.id))}>
                <I.clock />
              </IconButton>
              <IconButton tip={tr("Ask its agent · A")} label={tr("Ask its agent")} onClick={(e) => (e.stopPropagation(), askRow(t))}>
                <I.message />
              </IconButton>
            </span>
          </span>
        </div>
        {snoozing === t.id && <SnoozeDialog t={t} now={now} onPick={(until) => snooze(t, until)} onClear={() => snooze(t, null)} onClose={() => setSnoozing(null)} />}
      </div>
    );
  };

  /** A hit of the mailbox's own search that the Inbox does not have yet. */
  const farRow = (h: InboxRemoteHit) => {
    const key = farKey(h);
    const s = byId.get(h.source);
    const outside = !opensHere(s);
    const sel = scurKey === key;
    return (
      <div key={key} className="ib-row-wrap">
        <div
          role="option"
          data-key={key}
          aria-selected={sel}
          className={`ib-row ib-far ${sel ? "sel" : ""} ${h.unread ? "unread" : ""}`}
          onClick={() => openFar(h)}
          onMouseMove={() => !sel && setScur(key)}
          data-tip={outside ? tr("Open in Slack · ↵") : tr("Bring it into the Inbox and open it · ↵")}
        >
          <span className="ib-udot" aria-hidden />
          <SrcBadge s={s} small />
          <span className="ib-who">
            <Hi text={h.from || tr("Unknown")} marks={marks} />
          </span>
          <span className="ib-line">
            {opening === key ? <Tag>{tr("Opening…")}</Tag> : outside ? <Tag>{tr("Open in Slack")} ↗</Tag> : null}
            <span className="ib-subj">
              <Hi text={h.subject} marks={marks} />
            </span>
            {h.snippet && (
              <span className="ib-pv">
                — <Hi text={s?.channel === "slack" ? emojify(h.snippet, slackEmoji) : h.snippet} marks={marks} />
              </span>
            )}
          </span>
          <span className="ib-end">
            <span className="ib-time">{h.at ? time(h.at, now) : ""}</span>
          </span>
        </div>
      </div>
    );
  };

  const nameOf = (id: string) => {
    const s = byId.get(id);
    return s ? s.label || s.account : id;
  };
  const searchBody = () => {
    if (!q)
      return (
        <p className="ib-search-hint muted">
          {tr("Every conversation the Inbox knows (Inbox, Archive, Later), then your whole mailbox. Words in any order, \"a phrase\", -word, from:, to:, subject:, is:unread, is:starred, has:attachment, in:done, in:inbox.")}
        </p>
      );
    const fresh = remote?.q === q ? remote : null;
    const error = remoteError?.q === q ? remoteError : null;
    const busy = asking === q || (!fresh && !error);
    return (
      <div className="ib-list" role="listbox" aria-label={tr("Search results")}>
        {found.local.length ? (
          found.local.map((t, i) =>
            threadRow(t, { rowView: "search", sel: scurKey === t.id, hover: () => setScur(t.id), marks, line: snippetOf(t, marks), head: i === 0 ? tr("Conversations · {n}", { n: found.local.length }) : null }),
          )
        ) : null}
        {!found.local.length && !found.far.length && !busy && fresh && !fresh.errors.length && (
          <SearchEmpty query={q} things={tr("conversations")} onClear={() => {
            setQuery("");
            setScur(null);
            searchBox.current?.focus();
          }} />
        )}
        {(busy || fresh || error) && <div className="ib-group">{tr("In your mailbox")}</div>}
        {found.far.map(farRow)}
        {busy && <p className="ib-search-row muted"><Shimmer>{tr("Searching your mailbox…")}</Shimmer></p>}
        {!busy && fresh && !found.far.length && !fresh.errors.length && <p className="ib-search-row muted">{tr("Nothing more in your mailbox.")}</p>}
        {error && <p role="alert" className="ib-search-row ib-sync-err">{tr("Could not search your mailbox: {error}", { error: error.message })}</p>}
        {fresh?.errors.map((x) => (
          <p key={x.source} className="ib-search-row ib-sync-err">
            {tr("Could not search {name}: {error}", { name: nameOf(x.source), error: x.error })}
          </p>
        ))}
      </div>
    );
  };

  let lastGroup = "";
  return (
    <div className={`ib-page${calShown && !narrow ? " with-cal" : ""}`} ref={pageRef}>
      <header className="ib-head">
        <h1>{tr("Inbox")}</h1>
        <UiBadge tone="warn" className="ib-head-beta">{tr("Experimental beta")}</UiBadge>
        <Segmented as="nav" tabs className="ib-views" label={tr("Views")} value={view} onChange={setView} options={[{ value: "inbox", label: tr("Inbox") }, { value: "done", label: tr("Archived") }, { value: "snoozed", label: tr("Later") }, { value: "scheduled", label: tr("Scheduled") }]} />
        <span className="ib-sp" />
        {sources.some((x) => x.channel === "email" && x.connector) && (
          <IconButton label={tr("New mail")} tip={tr("New mail · C")} onClick={() => act("compose")}>
            <I.pencil />
          </IconButton>
        )}
        {view !== "channels" && !!sources.length && (
          <IconButton label={tr("Search")} tip={tr("Search every conversation and your mailbox · /")} on={searching} onClick={() => (searching ? closeSearch() : openSearch())}>
            <I.search />
          </IconButton>
        )}
        <IconButton label={calShown ? tr("Hide the calendar") : tr("Show the calendar")} tip={calShown ? tr("Hide the calendar · 0") : tr("Show the calendar · 0")} on={calShown} onClick={toggleCal}>
          <I.calendar />
        </IconButton>
        <Button size="sm" className="ib-chan" aria-pressed={view === "channels"} aria-label={tr("Channels and style")} tip={tr("Channels and style")} onClick={() => setView(view === "channels" ? "inbox" : "channels")}>
          <I.gear /> <span className="ib-chan-label">{tr("Channels and style")}</span>
        </Button>
      </header>
      <Notice tone="warn" className="ib-beta-note">
        <strong>{tr("Experimental beta — not ready to use.")}</strong>{" "}
        {tr("Inbox is still in early development and may change or break. You can turn it off in Settings › App › Advanced.")}
      </Notice>
      <div className="ib-cols">
        <div className="ib-colmain">
          {searching && view !== "channels" && (
            <div className="ib-search">
              <SearchField
                className="ib-search-field"
                size="sm"
                ref={searchBox}
                // Back from a result: the results keep the keys (J/K); a new search starts in the field.
                autoFocus={!q}
                value={query ?? ""}
                onChange={(value) => (setQuery(value), setScur(null))}
                onKeyDown={onSearchKey}
                placeholder={tr("Search Inbox")}
                shortcut="/"
              />
              {asking === q && !!q && <Shimmer className="ib-search-wait">{tr("Searching…")}</Shimmer>}
              <CloseX label={tr("Close the search")} tip={tr("Close the search · Esc")} onClick={closeSearch} />
            </div>
          )}
          {view !== "channels" && !searching && sources.length > 1 && (
            <div className="ib-filter">
              <Chip on={!src} onClick={() => setSource(null)}>
                {tr("All")}
              </Chip>
              {sources.map((s) => (
                <Chip on={src === s.id} key={s.id} onClick={() => setSource(src === s.id ? null : s.id)}>
                  <SrcBadge s={s} small /> {s.label || s.account}
                  {!!counts.get(s.id) && <Count n={counts.get(s.id)} />}
                </Chip>
              ))}
            </div>
          )}
          {!data ? (
            <InboxListSkeleton label={tr("Loading…")} />
          ) : !sources.length ? (
            <SetupCard flash={flash} />
          ) : view === "channels" ? (
            <Channels sources={sources} auto={data.auto} rules={data.rules ?? ""} flash={flash} />
          ) : searching ? (
            searchBody()
          ) : view === "scheduled" ? (
            <ScheduledView sources={sources} threads={threads} onOpen={props.onOpen} flash={flash} badge={(s) => <SrcBadge s={s} small />} />
          ) : !list.length ? (
            <Empty
              page
              icon={view === "inbox" && sources.length ? <I.check /> : view === "snoozed" ? <I.clock /> : <I.tray />}
              title={view === "inbox" ? (sources.length ? tr("Inbox zero") : tr("No channel yet")) : view === "done" ? tr("Nothing archived yet") : tr("Nothing for later")}
            >
              {view !== "inbox" ? "" : sources.length ? tr("New messages come in here by themselves, every 2 minutes.") : tr("Add a channel under Channels and style.")}
            </Empty>
          ) : (
            <div className="ib-list" role="listbox" aria-label={tr("Conversations")}>
              {list.map((t) => {
                const g = view === "inbox" ? (noReply.has(t.id) ? tr("No reply yet") : tr(GROUPS.find((x) => x.state === t.state)?.label ?? "")) : "";
                const head = g && g !== lastGroup ? ((lastGroup = g), g) : null;
                return threadRow(t, { rowView: view, sel: cur?.id === t.id, hover: () => setCursor(t.id), head, leaving: leaving.has(t.id) });
              })}
            </div>
          )}
        </div>
        {calShown && <CalendarPane day={calDay} setDay={setCalDay} now={now} full={narrow} onClose={() => (narrow ? setCalOver(false) : setCalKept(false))} onChannels={() => (setCalOver(false), closeSearch(), setView("channels"))} />}
      </div>
      <footer className="ib-keys muted">
        <span>{tn("{keys} move", { keys: <><Kbd>J</Kbd><Kbd>K</Kbd></> })}</span>
        <span>{tn("{key} open", { key: <Kbd>↵</Kbd> })}</span>
        <span>{tn("{key} archive", { key: <Kbd>E</Kbd> })}</span>
        <span>{tn("{key} later", { key: <Kbd>H</Kbd> })}</span>
        <span>{tn("{key} search", { key: <Kbd>/</Kbd> })}</span>
        <span>{tn("{key} new mail", { key: <Kbd>C</Kbd> })}</span>
        <span>{tn("{key} send later", { key: <Kbd>⌘⇧↵</Kbd> })}</span>
        <span>{tn("{key} calendar", { key: <Kbd>0</Kbd> })}</span>
        {calShown && <span>{tn("{keys} day", { keys: <><Kbd>←</Kbd><Kbd>→</Kbd></> })}</span>}
        <span>{tn("{key} commands", { key: <Kbd>⌘K</Kbd> })}</span>
        <span>{searching ? tn("{key} close the search", { key: <Kbd>Esc</Kbd> }) : tn("{key} back", { key: <Kbd>Esc</Kbd> })}</span>
      </footer>
    </div>
  );
}

type Offer = Awaited<ReturnType<typeof api.inboxConnectors>>["connectors"][number];

/** The person's Gmail and Slack connectors not added yet, one click each (GET /api/inbox/connectors). */
function useOffers(): [Offer[] | null, () => void] {
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const load = useCallback(() => {
    api.inboxConnectors().then(
      (r) => setOffers(r.connectors),
      () => setOffers([]),
    );
  }, []);
  useEffect(load, [load]);
  return [offers, load];
}

/** One click adds a connector as a channel: Taskdesk reads it at once and every 2 minutes after. */
function Offers({ offers, reload, flash }: { offers: Offer[] | null; reload: () => void; flash: Flash }) {
  const tr = useT();
  const tn = useTN();
  const [busy, setBusy] = useState<string | null>(null);
  if (!offers) return <p className="muted">{tr("Looking at your connectors…")}</p>;
  const add = (o: Offer) => {
    setBusy(o.connector);
    addSource(tr("Added the channel {name}", { name: quote(o.label) }), { channel: o.channel, account: o.account, label: o.label, connector: o.connector }).then(
      (r) => (reload(), flash(r.created ? tr("Added. Its messages come in now.") : tr("That channel is there already."), { undo: r.created })),
      (e: Error) => flash(e.message),
    ).finally(() => setBusy(null));
  };
  return (
    <>
      {offers.length > 0 && (
        <div className="ib-offers">
          {offers.map((o) => (
            <Button key={`${o.connector}|${o.account}`} busy={busy === o.connector} disabled={!!busy} onClick={() => add(o)}>
              <Badge channel={o.channel} connector={o.connector} account={o.account} small /> {o.label}
              {o.account !== o.label && <span className="muted">{o.account}</span>}
            </Button>
          ))}
        </div>
      )}
      <p className="muted">
        {offers.length ? tr("Another account?") : tr("No Gmail or Slack connector to add.")} {tn("Connect Gmail or Slack under Connectors ({key}); it shows here then.", { key: <Kbd>⇧M</Kbd> })}
      </p>
      <p className="muted">
        {tn("These are your own accounts. To write with your personal assistant itself (its own WhatsApp, Telegram, Slack, Discord or mailbox), see {link}.", { link: <a href="#/settings/whatsapp">{tr("Settings › Messenger apps")}</a> })}
      </p>
    </>
  );
}

function SetupCard({ flash }: { flash: Flash }) {
  const tr = useT();
  const [offers, reload] = useOffers();
  return (
    <div className="ib-setup">
      <h2>{tr("Set up your Inbox")}</h2>
      <p className="muted">
        {tr("Add your mail and Slack. Taskdesk reads them every 2 minutes and keeps each conversation here with its whole thread. Every new message gets its own agent, which writes a reply draft in your style for that channel. You read, edit and press Send.")}
      </p>
      <Offers offers={offers} reload={reload} flash={flash} />
    </div>
  );
}

/** When Taskdesk last read a channel, or why it could not. */
function SyncLine({ s }: { s: InboxSource }) {
  const tr = useT();
  const y = s.sync;
  if (!s.connector || !["email", "slack"].includes(s.channel)) return <span className="muted">{tr("Not read by Taskdesk (no Gmail or Slack connector)")}</span>;
  if (!y?.at) return <span className="muted">{tr("Not read yet")}</span>;
  if (y.ok) return <span className="muted">{tr("Read {t} ago", { t: ago(y.at) })}</span>;
  return <span className="ib-sync-err">{y.unsupported ? tr("Taskdesk cannot read this connector") : tr("Could not read: {error}", { error: y.error ?? tr("failed") })} · {tr("{t} ago", { t: ago(y.at) })}</span>;
}

// ---------------- Channels and their writing style ----------------

/** The Inbox manager: on or off, and the model it runs on (default: the cheaper model of your provider). */
function DraftSettings({ auto, flash }: { auto?: InboxAuto; flash: Flash }) {
  const tr = useT();
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open && !providers.length) api.providers().then((r) => setProviders(r.providers), () => {});
  }, [open, providers.length]);
  const on = auto?.on === true;
  const r = auto?.resolved;
  const prov = providers.find((p) => p.id === (auto?.provider ?? r?.provider));
  const set = (f: { on?: boolean; provider?: string; model?: string }) => {
    const before = { on, provider: auto?.provider ?? "", model: auto?.model ?? "" };
    const what = f.on !== undefined ? (f.on ? tr("Turned the Inbox manager on") : tr("Turned the Inbox manager off")) : tr("Changed the Inbox manager's model");
    return undoable(what, () => api.inboxSetAuto(f), () => api.inboxSetAuto(before)).catch((e: Error) => flash(e.message));
  };
  return (
    <section className="ib-src ib-auto">
      <div className="ib-src-head">
        <span className="ib-auto-ico" aria-hidden>
          <I.sparkle />
        </span>
        <div className="ib-src-name">
          <b>{tr("Inbox manager")}</b>
          <span className="muted">
            {on
              ? tr("A Bot of its own goes through every new message: it archives what your sorting rules say, writes drafts where a reply makes sense and sums up what you need to know. Find it under Bots. Runs on {model}.", { model: r ? (auto?.model ? niceModel(r.model) : tr("{model} (the cheaper model)", { model: niceModel(r.model) })) : tr("the cheaper model") })
              : tr("Off: nothing works on your messages by itself. Draft it for me and the chat next to a conversation still work.")}
          </span>
        </div>
        <span className="ib-sp" />
        <Button variant="ghost" size="sm" onClick={() => setOpen((x) => !x)}>
          {open ? tr("Close") : tr("Model")}
        </Button>
        <Switch checked={on} onCheckedChange={(v) => set({ on: v })} aria-label={tr("Inbox manager")} />
      </div>
      {open && (
        <div className="row ib-auto-model">
          <Select value={auto?.provider ?? ""} onChange={(v) => set({ provider: v })} ariaLabel={tr("Provider")} options={[{ value: "", label: tr("Your default provider") }, ...providers.map((p) => ({ value: p.id, label: p.name }))]} />
          <Select value={auto?.model ?? ""} onChange={(v) => set({ model: v })} ariaLabel={tr("Model")} options={[{ value: "", label: r ? tr("Cheaper model ({model})", { model: r.model }) : tr("Cheaper model") }, ...(prov?.models ?? []).map((m) => ({ value: m, label: m }))]} />
        </div>
      )}
    </section>
  );
}

/** The person's sorting rules: what needs them, what is only to know, what goes to the archive. Every conversation's
 *  agent sorts by them (and its memory); `done` archives in the channel. */
function SortRules({ rules, flash }: { rules: string; flash: Flash }) {
  const tr = useT();
  const [text, setText] = useState(rules);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(rules);
  }, [rules, editing]);
  const save = () =>
    undoable(tr("Saved the sorting rules"), () => api.inboxSetRules(text), () => api.inboxSetRules(rules)).then(
      () => (setEditing(false), flash(tr("Sorting rules saved"), { undo: true })),
      (e: Error) => flash(e.message),
    );
  return (
    <section className="ib-src ib-rules">
      <div className="ib-src-head">
        <span className="ib-auto-ico" aria-hidden>
          <I.tray />
        </span>
        <div className="ib-src-name">
          <b>{tr("Sorting rules")}</b>
          <span className="muted">
            {rules.trim()
              ? tr("Every conversation's agent sorts by these and by what it learned: Needs you, Draft ready, Handled, FYI, or Done (archived in Gmail).")
              : tr("None yet: the agents sort by their own judgement. Write what needs you, what is only to know and what goes to the archive.")}
          </span>
        </div>
        <span className="ib-sp" />
        {!editing && (
          <Button size="sm" onClick={() => setEditing(true)}>
            {rules.trim() ? tr("Edit") : tr("Write rules")}
          </Button>
        )}
      </div>
      {editing ? (
        <div className="ib-style-edit">
          <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={16} aria-label={tr("Sorting rules")} placeholder={tr("## Keep\n- A real person writes and waits for an answer\n\n## Archive\n- Newsletters, receipts, sign-in codes")} />
          <div className="row">
            <Button variant="primary" size="sm" onClick={save}>
              {tr("Save")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => (setEditing(false), setText(rules))}>
              {tr("Cancel")}
            </Button>
          </div>
        </div>
      ) : rules.trim() ? (
        <Disclosure className="ib-style-text" label={tr("Show the rules")}>
          <Md className="ib-profile" text={rules} />
        </Disclosure>
      ) : null}
    </section>
  );
}

function Channels({ sources, auto, rules, flash }: { sources: InboxSource[]; auto?: InboxAuto; rules: string; flash: Flash }) {
  const tr = useT();
  const tn = useTN();
  const [adding, setAdding] = useState({ channel: "email", account: "", connector: "" });
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [confirmUi, ask] = useConfirm();
  // The button whose call runs (add, "remove:<id>", "study:<id>"): it shimmers until the answer comes.
  const [working, setWorking] = useState<string | null>(null);
  const [offers, reload] = useOffers();
  const [syncing, setSyncing] = useState(false);
  const syncNow = () => {
    setSyncing(true);
    api.inboxSync().then(
      () => flash(tr("Read every channel")),
      (e: Error) => flash(e.message),
    ).finally(() => setSyncing(false));
  };
  const add = () => {
    if (!adding.account.trim()) return flash(tr("Name the account: the address, workspace or number."));
    const account = adding.account.trim();
    if (working) return;
    setWorking("add");
    addSource(tr("Added the channel {name}", { name: quote(account) }), { channel: adding.channel, account, connector: adding.connector.trim() || undefined }).then(
      (r) => {
        setAdding({ ...adding, account: "", connector: "" });
        flash(r.created ? (r.studying ? tr("Added. The agent studies your writing style there now.") : tr("Added.")) : tr("That channel is there already."), { undo: r.created });
      },
      (e: Error) => flash(e.message),
    ).finally(() => setWorking(null));
  };
  return (
    <div className="ib-channels">
      <p className="muted ib-lead">
        {tr("Each channel has its own writing style: people write differently in mail and in Slack. With automatic drafts on, adding a channel makes the agent read your own sent messages there and write a profile; every draft for that channel follows it. Read it, change it, or let the agent study again.")}
      </p>
      <Notice tone="info" as="p" className="pa-note">
        <b>{tr("Your own accounts.")}</b> {tn("Here agents read your mail and Slack and write drafts for you. The personal assistant's own channels, where you write with it (WhatsApp, Telegram, Slack, Discord, Email), are in {link}.", { link: <a href="#/settings/whatsapp">{tr("Settings › Messenger apps")}</a> })}
      </Notice>
      <DraftSettings auto={auto} flash={flash} />
      <SortRules rules={rules} flash={flash} />
      <div className="row ib-sync-row">
        <span className="muted">{tr("Taskdesk reads your mail and Slack every 2 minutes, with each connector's own sign-in.")}</span>
        <span className="ib-sp" />
        <Button busy={syncing} size="sm" disabled={syncing} onClick={syncNow} title={tr("Read every channel now")}>
          <I.refresh /> {syncing ? tr("Reading…") : tr("Sync now")}
        </Button>
      </div>
      {confirmUi}
      {sources.map((s) => (
        <section key={s.id} className="ib-src">
          <div className="ib-src-head">
            <SrcBadge s={s} />
            <div className="ib-src-name">
              <b>{s.label || `${channelName(s.channel)}`}</b>
              <span className="muted">
                {s.account}
                {s.connector ? ` · ${s.connector}` : ""}
              </span>
              <SyncLine s={s} />
            </div>
            <span className="ib-sp" />
            <Select
              className="ib-level"
              tip={tr("What the agent may do in this channel")}
              ariaLabel={tr("Level")}
              value={String(s.level)}
              onChange={(v) =>
                undoable(tr("Set {name} to level {level}", { name: quote(s.label || s.account), level: v }), () => api.inboxEditSource(s.id, { level: Number(v) }), () => api.inboxEditSource(s.id, { level: s.level })).catch(
                  (er: Error) => flash(er.message),
                )
              }
              options={LEVELS.map((l, i) => ({ value: String(i), label: `${i} · ${tr(l)}` }))}
            />
            <Button
              size="sm"
              variant="ghost"
              busy={working === `remove:${s.id}`}
              onClick={async () => {
                if (!(await ask({ title: tr("Remove {name}?", { name: quote(s.label || s.account) }), body: tr("Its threads in the Inbox are removed too."), action: tr("Remove") }))) return;
                setWorking(`remove:${s.id}`);
                api.inboxRemoveSource(s.id).then(
                  () => flash(tr("Channel removed with its threads")),
                  (e: Error) => flash(e.message),
                ).finally(() => setWorking(null));
              }}
            >
              {working === `remove:${s.id}` ? tr("Removing…") : tr("Remove")}
            </Button>
          </div>
          <div className="ib-style">
            <div className="ib-style-head">
              <Tag tone={s.styleState === "ready" ? "ok" : s.styleState === "failed" ? "bad" : s.styleState === "studying" ? "outline" : "warn"}>
                {s.styleState === "ready" ? tr("Style ready") : s.styleState === "studying" ? <span className="td-shimmer-text">{tr("Studying your style…")}</span> : s.styleState === "failed" ? tr("Could not study") : tr("Style not studied")}
              </Tag>
              {s.style && (
                <span className="muted">
                  {s.style.by === "person" ? tr("edited by you") : tr("from {n} of your messages", { n: s.style.samples })} · {ago(s.style.at)}
                </span>
              )}
              {s.styleError && <span className="muted">{s.styleError}</span>}
              <span className="ib-sp" />
              {s.style && editing !== s.id && (
                <Button variant="ghost" size="sm" onClick={() => (setEditing(s.id), setText(s.style?.text ?? ""))}>
                  <I.pencil /> {tr("Edit")}
                </Button>
              )}
              <Button
                size="sm"
                disabled={s.styleState === "studying"}
                busy={working === `study:${s.id}`}
                onClick={() => {
                  setWorking(`study:${s.id}`);
                  api.inboxStudyStyle(s.id).then(
                    () => flash(tr("The agent studies your writing style now.")),
                    (e: Error) => flash(e.message),
                  ).finally(() => setWorking(null));
                }}
              >
                <I.refresh /> {s.style ? tr("Study again") : tr("Study my style")}
              </Button>
            </div>
            {editing === s.id ? (
              <div className="ib-style-edit">
                <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={14} autoFocus aria-label={tr("Writing style")} />
                <div className="row">
                  <Button
                    variant="primary" size="sm"
                    onClick={() =>
                      undoable(tr("Edited the style of {name}", { name: quote(s.label || s.account) }), () => api.inboxEditSource(s.id, { style: text }), () =>
                        api.inboxEditSource(s.id, { style: s.style?.text ?? "" }),
                      ).then(
                        () => (setEditing(null), flash(tr("Style saved"), { undo: true })),
                        (e: Error) => flash(e.message),
                      )
                    }
                  >
                    {tr("Save")}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setEditing(null)}>
                    {tr("Cancel")}
                  </Button>
                </div>
              </div>
            ) : s.style ? (
              <Disclosure className="ib-style-text" label={tr("Show the profile")}>
                <Md className="ib-profile" text={s.style.text} />
              </Disclosure>
            ) : (
              <p className="muted ib-style-what">{tr("The profile covers: {list}.", { list: STYLE_SECTIONS.map((x) => tr(x.split(" (")[0].toLowerCase().replace("the person uses", "you use"))).join(", ") })}</p>
            )}
          </div>
        </section>
      ))}
      <section className="ib-src ib-add">
        <b>{tr("Add a channel")}</b>
        <Offers offers={offers} reload={reload} flash={flash} />
        <Disclosure className="ib-add-hand" label={tr("Another channel by hand")}>
        <div className="row">
          <Select value={adding.channel} onChange={(v) => setAdding({ ...adding, channel: v })} ariaLabel={tr("Channel")} options={ADD_CHANNELS.map((c) => ({ value: c, label: channelName(c) }))} />
          <Input placeholder={tr("Account (address, workspace, number)")} aria-label={tr("Account (address, workspace, number)")} value={adding.account} onChange={(e) => setAdding({ ...adding, account: e.target.value })} onKeyDown={(e) => e.key === "Enter" && add()} />
          <Input placeholder={tr("Connector (optional)")} aria-label={tr("Connector (optional)")} value={adding.connector} onChange={(e) => setAdding({ ...adding, connector: e.target.value })} onKeyDown={(e) => e.key === "Enter" && add()} />
          <Button variant="primary" size="sm" onClick={add} busy={working === "add"}>
            {tr("Add")}
          </Button>
        </div>
        <p className="muted">{tr("Taskdesk reads only Gmail and Slack by itself; a channel added here gets its threads from an agent or your own script through POST /api/inbox/threads.")}</p>
        </Disclosure>
      </section>
    </div>
  );
}

// ---------------- One thread ----------------

export function InboxThreadPane(props: {
  id: string;
  data: InboxState;
  now: number;
  onBack: () => void;
  onOpen: (id: string) => void;
  flash: Flash;
  /** Opened from the task list (not the Inbox): J/K, E and Esc stay the list's keys, for the session. */
  inList?: boolean;
  /** Set next to a session in the task list: hides the message and leaves a normal session. */
  onHide?: () => void;
  /** Its session has an open question card (shown in its chat on the right). */
  asking?: boolean;
}) {
  const { id, data, now, flash } = props;
  const tr = useT();
  const tn = useTN();
  const brief = data.threads.find((t) => t.id === id);
  const [full, setFull] = useState<InboxThread | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [dirty, setDirty] = useState(false);
  const [snoozing, setSnoozing] = useState(false);
  const hiddenVer = useHiddenVersion();
  // Messages the person clicked open (folded ones), per thread.
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [unfold, setUnfold] = useState(false);
  // Mail as it looks (HTML, recipients, attachments), read from Gmail when the thread opens; null until then.
  const [mail, setMail] = useState<Map<string, MailMsg> | null>(null);
  // A Slack conversation as it looks in Slack (SlackBody.tsx), read when it opens.
  const [slack, setSlack] = useState<SlackView | null>(() => cachedSlack(props.id)?.view ?? null);
  // The first read of its Slack view is under way: the conversation waits for it (briefly) instead of showing the
  // plain text first and then jumping to the Slack look.
  const [slackWait, setSlackWait] = useState(() => !cachedSlack(props.id));
  // Slack's compose: "also send to the channel", and the workspace's people a send turns @Names into mentions with.
  const [broadcast, setBroadcast] = useState(false);
  const slackMembers = useRef<Member[]>([]);
  const onSlackMembers = useCallback((m: Member[]) => (slackMembers.current = m), []);
  const [compose, setCompose] = useState<Compose>({ mode: "all" });
  const [fwdText, setFwdText] = useState("");
  // Send timing (SendTiming.tsx): "Remind me if no reply" for the next send, its menu (⇧H), Send later's picker (⌘⇧↵).
  const [remind, setRemind] = useState<Remind | null>(null);
  const [remindOpen, setRemindOpen] = useState(false);
  const [laterOpen, setLaterOpen] = useState(false);
  const outbox = useOutbox();
  // The thread's Gmail labels (STARRED, Label_…) from the mail read, changed at once by S and L; and their names.
  const [labels, setLabels] = useState<Set<string> | null>(null);
  // The conversation on screen: a star or label that changes later (Z, a failure) after J/K changes only its own.
  const shownId = useRef(id);
  shownId.current = id;
  const toggleLabel = useCallback((thread: string, lid: string, on: boolean) => {
    if (shownId.current !== thread) return;
    setLabels((l) => {
      const n = new Set(l ?? []);
      if (on) n.add(lid);
      else n.delete(lid);
      return n;
    });
  }, []);
  const [labelNames, setLabelNames] = useState<MailLabel[]>([]);
  const [labeling, setLabeling] = useState(false);
  const [details, setDetails] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const toBox = useRef<HTMLInputElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  // J/K and the next conversation after Done stay in the view and channel picked in the list.
  const list = useMemo(() => {
    const k = readKept<InboxView | "channels" | "scheduled">("inbox:view", "inbox");
    const s = readKept<string | null>("inbox:source", null);
    const src = s && data.sources.some((x) => x.id === s) ? s : null;
    const raw =
      k !== "inbox" && k !== "channels" && k !== "scheduled"
        ? viewThreads(data.threads, k, now, src)
        : noReplyFirst(viewThreads(data.threads, "inbox", now, src), outbox?.followups ?? []);
    return raw.filter((x) => x.id === id || !isThreadHidden(x));
  }, [data.threads, data.sources, now, outbox, id, hiddenVer]);
  const source = data.sources.find((s) => s.id === (full ?? brief)?.source);
  const slackEmoji = useSlackEmoji(source?.channel === "slack");

  useEffect(() => {
    setDirty(false);
    setFull(null);
    setError(null);
    setOpened(new Set());
    setUnfold(false);
    setMail(null);
    setSlack(cachedSlack(id)?.view ?? null);
    setSlackWait(!cachedSlack(id));
    setBroadcast(false);
    setLabels(null);
    setLabeling(false);
    setCompose({ mode: "all" });
    setFwdText("");
    setDetails(null);
    setRemind(null);
    setRemindOpen(false);
    setLaterOpen(false);
  }, [id]);
  // Undo of a send (Z, the toast's Undo, Edit of a send later, a failure): the compose comes back as it was at Send.
  // It waits for the conversation to load, so a newer draft (or text typed since) is known and kept (`givenBack` below).
  const [back, setBack] = useState<{ id: string; body: OutBody; snap?: Snapshot } | null>(null);
  useEffect(() => {
    const restore = () => {
      const r = takeRestore(id);
      if (r) setBack({ id, ...r });
    };
    restore();
    window.addEventListener(INBOX_RESTORE, restore);
    return () => window.removeEventListener(INBOX_RESTORE, restore);
  }, [id]);
  const isMail = source?.channel === "email" && !!source.connector;
  const msgCount = full?.messages.length ?? 0;
  useEffect(() => {
    if (!isMail || !msgCount) return;
    let live = true;
    api.inboxMail(id).then(
      (r) => {
        if (!live || !r.ok) return;
        setMail(new Map((r.messages ?? []).map((m) => [m.id, m])));
        setLabels(new Set(r.labels ?? []));
        // Names for the thread's own labels (the server keeps the list 10 minutes).
        if ((r.labels ?? []).some((l) => l.startsWith("Label_"))) api.inboxLabels(id).then((x) => live && x.ok && setLabelNames(x.labels ?? []), () => {});
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [id, isMail, msgCount]);
  const isSlack = source?.channel === "slack" && !!source.connector;
  // The person's own reaction in Slack: shows at once, goes to Slack in code; Z takes it back.
  const reactSlack = useCallback(
    (ts: string, name: string, on: boolean) => {
      const me = slack?.me;
      if (!me) return;
      const change = (v: boolean) => (sv: SlackView) => ({ ...sv, messages: sv.messages?.map((x) => (x.id === ts ? { ...x, reactions: toggleReaction(x.reactions, name, me, v) } : x)) });
      const apply = (v: boolean) => (patchSlack(id, change(v)), setSlack((sv) => (sv ? change(v)(sv) : sv)));
      apply(on);
      undoable(on ? tr("Reacted with :{name}: in Slack", { name }) : tr("Took back :{name}: in Slack", { name }), () => api.inboxSlackReact(id, ts, name, on), () => (apply(!on), api.inboxSlackReact(id, ts, name, !on))).catch((e: Error) => (apply(!on), flash(e.message)));
    },
    [slack?.me, id, tr, flash],
  );
  // The Slack view: the one kept in the page shows at once; read (again) when there is none yet or the conversation
  // got new messages. The list's brief is enough to start, so it reads while the whole thread loads too.
  // (Right after J/K `full` is still the conversation before for one render: only this conversation's own counts.)
  const slackOf = full?.id === id ? full : brief;
  const slackKey = slackOf ? viewKey(slackOf) : "";
  useEffect(() => {
    if (!isSlack || !slackOf) return;
    const kept = cachedSlack(id);
    if (kept) setSlack(kept.view);
    if (kept?.fresh(slackOf)) return setSlackWait(false);
    let live = true;
    // Slack slow or away: after a moment the plain conversation shows, the Slack look follows when it comes.
    const give = window.setTimeout(() => live && setSlackWait(false), SLACK_WAIT_MS);
    loadSlack(slackOf).then((r) => {
      if (!live) return;
      if (r) setSlack(r);
      setSlackWait(false);
    });
    return () => {
      live = false;
      window.clearTimeout(give);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read again only for another conversation or new messages
  }, [id, isSlack, slackKey]);
  // J/K's neighbours read ahead, so the next Slack conversation opens in its Slack look at once.
  useEffect(() => {
    const i = list.findIndex((x) => x.id === id);
    if (i < 0) return;
    const near = [list[i + 1], list[i - 1]].filter((x) => x && data.sources.some((s) => s.id === x.source && s.channel === "slack" && s.connector));
    const timer = window.setTimeout(() => prefetchSlack(near, 2), 300);
    return () => window.clearTimeout(timer);
  }, [id, list, data.sources]);
  // The agent's reply box focuses itself when its chat opens; in the Inbox the keys belong to the thread first
  // (J/K, E, H, ⌘↵). A click into the agent's box still types there.
  useEffect(() => {
    const free = () => {
      const a = document.activeElement as HTMLElement | null;
      if (a?.closest(".ib-agent")) a.blur();
    };
    const ts = [0, 150, 500].map((ms) => window.setTimeout(free, ms));
    return () => ts.forEach((x) => window.clearTimeout(x));
  }, [id]);
  // Read the whole thread when it opens and whenever it changed.
  useEffect(() => {
    let live = true;
    api.inboxThread(id).then(
      (t) => live && setFull(t),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [id, brief?.updatedAt]);
  useEffect(() => {
    if (!dirty) setDraft(full?.draft?.text ?? "");
  }, [full?.draft?.text, full?.draft?.at, dirty]);
  // After the effect above, so the text given back is the last word in this render.
  useEffect(() => {
    if (!back || back.id !== id || (full?.id !== id && !error)) return;
    setBack(null);
    const snap = (back.snap ?? {}) as { compose?: Compose; text?: string; fwdText?: string; remind?: Remind | null; broadcast?: boolean };
    const b = back.body;
    const c: Compose = snap.compose ?? { mode: b.mode ?? "all", msg: b.msg, ...(b.to || b.cc ? { to: b.to, cc: b.cc, edited: true } : {}) };
    setCompose(c);
    // What the box holds now (text typed since, or a newer draft) stays under the text given back (givenBackText).
    if (c.mode === "forward") setFwdText(givenBackText(snap.fwdText ?? b.text ?? "", fwdText));
    else (setDraft(givenBackText(snap.text ?? b.text ?? "", dirty ? draft : (full?.draft?.text ?? ""))), setDirty(true));
    setRemind(snap.remind ?? null);
    setBroadcast(!!snap.broadcast);
    window.setTimeout(() => box.current?.focus(), 0);
  }, [back, id, full, error, dirty, draft, fwdText]);
  // Opening marks it read.
  useEffect(() => {
    if (brief?.unread) void api.inboxEditThread(id, { unread: false }).catch(() => {});
  }, [id, brief?.unread]);
  // Like Slack: a conversation opens at its newest message (and the draft below it), also once a late draft or a
  // new message changes the height. The list scrolls itself, never the page around it.
  useEffect(() => {
    if (!full) return;
    const down = () => {
      const el = bottom.current?.closest(".ib-msgs");
      if (el) el.scrollTop = el.scrollHeight;
    };
    down();
    const f = requestAnimationFrame(down);
    return () => cancelAnimationFrame(f);
  }, [full?.id, full?.messages.length, !!full?.draft]);

  const t = full ?? (brief as InboxThread | undefined);
  const goNext = useCallback(() => {
    const n = neighbour(list, id);
    if (n && n !== id) props.onOpen(n);
    else props.onBack();
  }, [list, id, props]);
  // Z after Done or snooze comes back to this conversation, wherever the person went since (props.onOpen is App's go).
  const onOpen = props.onOpen;
  const reopen = useCallback((tid: string) => () => onOpen(tid), [onOpen]);
  // Send (⌘↵) and Send later (⌘⇧↵) feel instant like Archive: clear compose, advance to the next conversation on reply,
  // and run the send in the background with the undo toast (SendTiming.tsx).
  const sendIt = useCallback((at?: number) => {
    if (!t) return;
    const name = quote(t.subject || who(t));
    const snapshot = { compose, text: draft, fwdText, remind, broadcast };
    if (compose.mode === "forward") {
      const to = (compose.to ?? "").trim();
      if (!to.includes("@")) return flash(tr("Name who to forward it to.")), toBox.current?.focus();
      // The message forwarded (as shown in the compose) and its attachments the person kept.
      const ms = threadOrder(full?.messages ?? t.messages);
      const of = (compose.msg && ms.find((m) => m.id === compose.msg)) || [...ms].reverse().find((m) => !m.fromMe) || ms.at(-1);
      const files = (of && mail?.get(of.id)?.files ? mail.get(of.id)!.files : []).map((_, i) => i).filter((i) => !compose.drop?.includes(i));
      const body = { text: fwdText, mode: "forward" as const, msg: of?.id, to, cc: compose.cc, files };
      const rem = remind;
      setFwdText("");
      setCompose({ mode: "all" });
      setBroadcast(false);
      setRemind(null);
      if (at) flash(tr("Scheduled for {when}", { when: whenAt(at) }), { undo: true });
      sendTimed({ kind: "reply", thread: t.id, scope: `reply:${t.id}`, body, sendAt: at, remind: rem, what: tr("Forwarded {name}", { name }), snapshot }).catch(
        (e: Error) => flash(e.message),
      );
      return;
    }
    const text = draft.trim();
    if (!text) return flash(tr("Nothing to send: write a reply or ask the agent for a draft."));
    if (isMail && compose.edited && !compose.to?.trim()) return flash(tr("Name who it goes to.")), toBox.current?.focus();
    const how = isMail ? { mode: compose.mode, msg: compose.msg, ...(compose.edited ? { to: compose.to, cc: compose.cc } : {}) } : isSlack && broadcast ? { broadcast: true } : {};
    // Slack: "@Name" of a known person goes out as a real mention, &, < and > escaped as Slack wants.
    const people = [...Object.entries(slack?.people ?? {}).map(([id, p]) => ({ id, name: p.name, full: p.full })), ...slackMembers.current];
    const body = { text: isSlack ? toSlackText(text, people) : text, ...how };
    const rem = remind;
    setDirty(false);
    setDraft("");
    setCompose({ mode: "all" });
    setBroadcast(false);
    setRemind(null);
    hideThread(t);
    if (at) flash(tr("Scheduled for {when}", { when: whenAt(at) }), { undo: true });
    sendTimed({ kind: "reply", thread: t.id, scope: `reply:${t.id}`, body, sendAt: at, remind: rem, what: tr("Sent {name}", { name }), snapshot }).catch(
      (e: Error) => (unhideThread(t.id), flash(tr("Not sent: {error}", { error: e.message }))),
    );
    goNext();
  }, [t, draft, flash, tr, compose, fwdText, isMail, full, mail, isSlack, broadcast, slack, remind, goNext]);
  const saveDraft = useCallback(() => {
    if (!t || !dirty) return;
    const old = t.draft?.text ?? null;
    undoable(tr("Edited the draft of {name}", { name: quote(t.subject || who(t)) }), () => api.inboxEditThread(t.id, { draft: draft.trim() ? draft : null }), () =>
      api.inboxEditThread(t.id, { draft: old }),
    ).then(() => setDirty(false), (e: Error) => flash(e.message));
  }, [t, dirty, draft, flash, tr]);
  const done = useCallback(() => {
    if (!t) return;
    hideThread(t);
    flash(tr("Archived"), { undo: true });
    putAway(t, tr("Archived"), { state: "done", unread: false }, () => (unhideThread(t.id), reopen(t.id)())).catch((e: Error) => (unhideThread(t.id), flash(e.message)));
    goNext();
  }, [t, flash, goNext, reopen, tr]);
  // Which of the draft's buttons waits for its call (Shorter, More formal, Draft it for me): it shimmers until then.
  const [acting, setActing] = useState<string | null>(null);
  // A: put the cursor into this conversation's own session (on the right), made when it has none yet.
  const ask = useCallback(
    (what = "") => {
      if (!t) return;
      sessionOf(t).then((task) => askAgent(task, what), (e: Error) => flash(e.message));
    },
    [t, flash],
  );
  // Shorter, More formal: straight to the session, which rewrites the draft.
  const tell = useCallback(
    (what: string) => {
      if (!t || acting) return;
      setActing(what);
      sessionOf(t)
        .then((task) => api.reply(task, what, "continue"))
        .then(() => (cant(tr("Asked for a new draft of {name}", { name: quote(t.subject || who(t)) }), tr("The agent already has the message.")), flash(tr("The agent rewrites the draft"))), (e: Error) => flash(e.message))
        .finally(() => setActing(null));
    },
    [t, flash, tr, acting],
  );
  // Reply (R), Reply all (↵), Forward (F), from the thread or one message's own buttons.
  const startCompose = useCallback((mode: Compose["mode"], msg?: string) => {
    setCompose({ mode, msg });
    window.setTimeout(() => (mode === "forward" ? toBox.current : box.current)?.focus(), 0);
  }, []);
  // S: star in Gmail (Z takes it back).
  const starred = !!labels?.has("STARRED");
  const star = useCallback(() => {
    if (!t || !labels) return;
    const on = !labels.has("STARRED");
    const set = (v: boolean) => toggleLabel(t.id, "STARRED", v);
    set(on);
    const name = quote(t.subject || who(t));
    flash(on ? tr("Starred") : tr("Star removed"), { undo: true });
    undoable(on ? tr("Starred {name}", { name }) : tr("Unstarred {name}", { name }), () => api.inboxGmail(t.id, on ? "star" : "unstar"), () => (set(!on), api.inboxGmail(t.id, on ? "unstar" : "star"))).catch(
      (e: Error) => (set(!on), flash(e.message)),
    );
  }, [t, labels, flash, tr, toggleLabel]);
  // #: into Gmail's trash and out of the Inbox (Z brings it back from the trash).
  const trash = useCallback(() => {
    if (!t) return;
    const before = { state: t.state, unread: t.unread, snoozeUntil: t.snoozeUntil ?? null };
    const back = () => (unhideThread(t.id), reopen(t.id)());
    hideThread(t);
    flash(tr("Moved to the trash"), { undo: true });
    undoable(
      tr("Moved {name} to the trash", { name: quote(t.subject || who(t)) }),
      () => Promise.all([api.inboxEditThread(t.id, { state: "done", unread: false }), api.inboxGmail(t.id, "trash")]),
      () => (back(), Promise.all([api.inboxEditThread(t.id, before), api.inboxGmail(t.id, "untrash")])),
    ).catch((e: Error) => (unhideThread(t.id), flash(e.message)));
    goNext();
  }, [t, flash, goNext, reopen, tr]);
  // L: one label on or off, in Gmail at once.
  const setLabel = useCallback(
    (lid: string, add: boolean) => {
      if (!t) return;
      const set = (v: boolean) => toggleLabel(t.id, lid, v);
      set(add);
      const name = labelNames.find((l) => l.id === lid)?.name ?? "";
      undoable(
        add ? tr("Added the label {label}", { label: name }) : tr("Removed the label {label}", { label: name }),
        () => api.inboxGmail(t.id, "labels", add ? { add: [lid] } : { remove: [lid] }),
        () => (set(!add), api.inboxGmail(t.id, "labels", add ? { remove: [lid] } : { add: [lid] })),
      ).catch((e: Error) => (set(!add), flash(e.message)));
    },
    [t, flash, tr, labelNames, toggleLabel],
  );
  const openLabels = useCallback(() => {
    setLabeling(true);
    if (t) api.inboxLabels(t.id).then((x) => x.ok && setLabelNames(x.labels ?? []), () => {});
  }, [t]);
  const markUnread = useCallback(() => {
    if (!t) return;
    flash(tr("Marked unread"), { undo: true });
    putAway(t, tr("Marked unread"), { unread: true }, reopen(t.id)).catch((e: Error) => flash(e.message));
    props.onBack();
  }, [t, flash, reopen, props, tr]);
  const researchNow = useCallback(() => {
    if (!t || acting) return;
    setActing("research");
    api.inboxResearch(t.id)
      .then(
        () => flash(tr("The agent researches it and writes a draft")),
        (e: Error) => flash(e.message),
      )
      .finally(() => setActing(null));
  }, [t, flash, tr, acting]);

  // ⌘K's commands (inboxcommands.ts) for this conversation, the same as its keys.
  const runAct = useCallback(
    (a: InboxAct) => {
      if (!t) return;
      if (a === "compose") return void window.dispatchEvent(new Event(INBOX_COMPOSE));
      if (a.startsWith("view:") || a.startsWith("source:") || a === "search") {
        // The list's views and channels: back to the list, which takes them.
        if (a.startsWith("view:")) writeKept("inbox:view", a.slice(5));
        if (a === "source:all") writeKept("inbox:source", null);
        else if (a.startsWith("source:")) (writeKept("inbox:view", "inbox"), writeKept("inbox:source", a.slice(7)));
        props.onBack();
        if (a === "search") window.setTimeout(() => window.dispatchEvent(new CustomEvent(INBOX_ACT, { detail: a })), 0);
        return;
      }
      if (a === "done") return done();
      if (a === "snooze") return setSnoozing(true);
      if (a === "reply") return startCompose(isMail ? "reply" : "all");
      if (a === "all") return startCompose("all");
      if (a === "forward" && isMail) return startCompose("forward");
      if (a === "star" && isMail && labels) return star();
      if (a === "label" && isMail && labels) return openLabels();
      if (a === "trash" && isMail) return trash();
      if (a === "unread") return markUnread();
      if (a === "ask") return ask();
      if (a === "read") return void api.inboxEditThread(t.id, { unread: false }).catch((e: Error) => flash(e.message));
      if (a === "open" && t.url) window.open(t.url, "_blank", "noopener");
      if (a === "sendlater") return setLaterOpen(true);
      if (a === "remind") return setRemindOpen(true);
    },
    [t, props, done, startCompose, isMail, labels, star, openLabels, trash, markUnread, flash],
  );
  useEffect(() => {
    if (props.inList) return;
    const on = (e: Event) => runAct((e as CustomEvent<InboxAct>).detail);
    window.addEventListener(INBOX_ACT, on);
    return () => window.removeEventListener(INBOX_ACT, on);
  }, [runAct, props.inList]);
  // A command picked in the list for this conversation (Reply, Star, …): it runs once the thread can (star and labels
  // need the mail's labels).
  useEffect(() => {
    if (!t) return;
    const a = takeAct(id, (x) => !((x === "star" || x === "label") && isMail && !labels));
    if (a) runAct(a);
  }, [id, t, labels, isMail, runAct]);
  useEffect(() => {
    if (props.inList || !t) return;
    setInboxSel({ thread: t, open: true, starred: labels ? labels.has("STARRED") : null, sources: data.sources });
  }, [t, labels, data.sources, props.inList]);
  useEffect(() => () => setInboxSel(null), []);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (inOverlay(e)) return; // an open dropdown or menu has its own keys
      if (document.querySelector(".scrim, .snd-menu")) return;
      const take = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      // Send later (⌘⇧↵) and "Remind me if no reply" (⌘⇧H; ⇧H outside the text), also while typing.
      const canSend = !!t && t.draft?.state !== "sending";
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && e.shiftKey && canSend) return take(), setLaterOpen(true);
      if ((e.key === "h" || e.key === "H") && (e.metaKey || e.ctrlKey) && e.shiftKey) return take(), setRemindOpen((x) => !x);
      // In the draft: ⌘↵ sends, Esc leaves the box (and saves).
      if (document.activeElement === toBox.current || (document.activeElement as HTMLElement | null)?.classList.contains("ib-cc-in")) {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) return take(), sendIt();
        if (e.key === "Escape") return take(), (document.activeElement as HTMLElement).blur();
        return;
      }
      if (document.activeElement === box.current) {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) return take(), sendIt();
        // Esc with the people to mention open (SlackCompose) closes only that list.
        if (e.key === "Escape" && document.querySelector(".sl-mentions")) return;
        if (e.key === "Escape") return take(), saveDraft(), box.current?.blur();
        return;
      }
      // ⌘↵ sends from anywhere in the thread; a plain ↵ never sends (one ↵ opens the thread, a second must not send it).
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !typing() && t?.draft && t.draft.state !== "sending") return take(), sendIt();
      if (e.key === "R" && e.shiftKey && !typing() && !e.metaKey && !e.ctrlKey) return take(), startCompose("all");
      if (e.key === "H" && e.shiftKey && !typing() && !e.metaKey && !e.ctrlKey && !e.altKey) return take(), setRemindOpen((x) => !x);
      if (typing() || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key;
      if (props.inList && (k === "Escape" || k === "j" || k === "k" || k === "e")) return;
      if (k === "Escape") return take(), props.onBack();
      if (k === "c" && !props.inList && data.sources.some((x) => x.channel === "email" && x.connector)) return take(), runAct("compose");
      if (k === "O" && t?.url) return take(), runAct("open");
      const i = list.findIndex((x) => x.id === id);
      if (k === "j") return take(), list[i + 1] && props.onOpen(list[i + 1].id);
      if (k === "k") return take(), i > 0 && props.onOpen(list[i - 1].id);
      if (k === "r") return take(), startCompose(isMail ? "reply" : "all");
      if (k === "Enter" && !props.inList) return take(), startCompose("all");
      if (k === "f" && isMail) return take(), startCompose("forward");
      if (k === "u") return take(), markUnread();
      if (k === "s" && isMail && labels) return take(), star();
      if (k === "l" && isMail && labels) return take(), openLabels();
      if (k === "#" && isMail) return take(), trash();
      if (k === "e") return take(), done();
      if (k === "h") return take(), setSnoozing(true);
      if (k === "a") return take(), ask();
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [list, id, t, sendIt, saveDraft, done, ask, goNext, flash, props, reopen, startCompose, markUnread, isMail, labels, star, openLabels, trash, runAct, data.sources]);

  if (!t) {
    return (
      <section className="ib-thread">
        <Empty
          page
          title={error ? tr("This conversation is gone") : <span className="td-shimmer-text">{tr("Loading…")}</span>}
          actions={
            <Button onClick={props.onBack} kbd="Esc">
              {tr("Back to the Inbox")}
            </Button>
          }
        />
      </section>
    );
  }
  const shown = threadOrder(full?.messages ?? t.messages);
  const chat = !!source && source.channel !== "email";
  const dm = isSlackDm(source?.channel, t.ext);
  const fold = dm ? focusDm(shown, unfold) : foldThread(shown, chat, opened, unfold);
  // A Slack DM: the reply goes into the thread of the newest message from the other side.
  const target = dm ? slackDmTarget(shown) : undefined;
  const sending = t.draft?.state === "sending";
  const openIds = (ids: string[]) => setOpened((o) => new Set([...o, ...ids]));
  const toWho = (() => {
    if (target) return tr("Reply in the thread of {who}'s message · {when}", { who: target.from, when: timeFull(target.at, now) });
    if (source?.channel === "slack") return tr("Reply in the thread");
    const last = [...shown].reverse().find((m) => !m.fromMe);
    return last ? tr("To: {who}", { who: last.from.replace(/\s*<.*>$/, "") }) : "";
  })();
  const me = source ? [source.account] : [];
  const nameOf = (m: InboxMessage) => (m.fromMe ? tr("Me") : m.from.replace(/\s*<.*>$/, ""));
  const mailMsg = (m: InboxMessage) => mail?.get(m.id);
  const msg = (m: (typeof shown)[number]) => {
    const mm = mailMsg(m);
    if (isMail) {
      // Like Superhuman: "Jakob Hölterhoff to Reiner, Stefanie & Me", reply / reply all / forward and the time on the right.
      const rcpt = recipientsLine(mm?.to ?? m.to, mm?.cc, me, tr("Me"));
      const open = details === m.id;
      return (
        <article key={m.id} className={`ib-item ib-msg ib-mail ${m.fromMe ? "me" : ""}`}>
          <div className="ib-msg-main">
            <header className="ib-mh">
              <button /* design-lint: allow the message head itself opens the addresses */ type="button" className="ib-mh-who" onClick={() => setDetails(open ? null : m.id)} aria-expanded={open} data-tip={tr("Show the addresses")}>
                <b>{nameOf(m)}</b>
                {rcpt && <span className="ib-mh-to">{tr("to {who}", { who: rcpt })}</span>}
              </button>
              <span className="ib-sp" />
              <span className="ib-macts">
                <IconButton size="sm" label={tr("Reply")} tip={tr("Reply · R")} onClick={() => startCompose("reply", m.id)}>
                  <I.reply />
                </IconButton>
                <IconButton size="sm" label={tr("Reply all")} tip={tr("Reply all · ↵")} onClick={() => startCompose("all", m.id)}>
                  <I.replyAll />
                </IconButton>
                <IconButton size="sm" label={tr("Forward##mail")} tip={tr("Forward · F")} onClick={() => startCompose("forward", m.id)}>
                  <I.mailForward />
                </IconButton>
              </span>
              {m.url ? (
                <a className="ib-at" href={m.url} target="_blank" rel="noreferrer" title={new Date(m.at).toLocaleString(loc())}>
                  {timeFull(m.at, now)}
                </a>
              ) : (
                <span className="ib-at" title={new Date(m.at).toLocaleString(loc())}>
                  {timeFull(m.at, now)}
                </span>
              )}
            </header>
            {open && (
              <dl className="ib-mdetails">
                <dt>{tr("From")}</dt>
                <dd>{mm?.from || m.from}</dd>
                {(mm?.to ?? m.to) && (
                  <>
                    <dt>{tr("To")}</dt>
                    <dd>{parseAddrs(mm?.to ?? m.to).map(formatAddr).join(", ")}</dd>
                  </>
                )}
                {mm?.cc && (
                  <>
                    <dt>{tr("Cc")}</dt>
                    <dd>{parseAddrs(mm.cc).map(formatAddr).join(", ")}</dd>
                  </>
                )}
                <dt>{tr("Date")}</dt>
                <dd>{new Date(m.at).toLocaleString(loc())}</dd>
              </dl>
            )}
            {mm?.html ? <HtmlMail html={mm.html} images={mm.images} /> : <TextMail text={readable(mm?.text || m.text)} />}
            {mm?.files.length ? (
              <div className="ib-files">
                {mm.files.map((f, i) => (
                  <span key={`${f.name}-${i}`} className="ib-file" title={f.mime}>
                    <I.clip /> {f.name}
                    {f.size ? <span className="muted"> · {fileSize(f.size)}</span> : null}
                  </span>
                ))}
              </div>
            ) : m.files?.length ? (
              <div className="ib-files">
                {m.files.map((f) => (
                  <span key={f} className="ib-file">
                    <I.clip /> {f}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </article>
      );
    }
    const sm = slack?.messages?.find((x) => x.id === m.id);
    if (sm && slack)
      return (
        <SlackMessage
          key={m.id}
          m={sm}
          view={slack}
          emoji={slackEmoji}
          className={`ib-item ib-msg ${m.fromMe ? "me" : ""} ${m.depth ? "reply" : ""} ${target?.id === m.id ? "target" : ""}`}
          time={timeFull(m.at, now)}
          title={new Date(m.at).toLocaleString(loc())}
          fallback={<Avatar name={m.from} me={m.fromMe} />}
          youLabel
          onReact={(name, on) => reactSlack(m.id, name, on)}
        />
      );
    return (
    <article key={m.id} className={`ib-item ib-msg ${m.fromMe ? "me" : ""} ${m.depth ? "reply" : ""} ${target?.id === m.id ? "target" : ""}`}>
      <Avatar name={m.from} me={m.fromMe} />
      <div className="ib-msg-main">
        <header>
          <b>{m.fromMe ? tr("You") : m.from.replace(/\s*<.*>$/, "")}</b>
          {m.to && <span className="ib-to muted">{tr("to {who}", { who: m.to })}</span>}
          <span className="ib-sp" />
          {m.url ? (
            <a className="ib-at" href={m.url} target="_blank" rel="noreferrer">
              {timeFull(m.at, now)}
            </a>
          ) : (
            <span className="ib-at" title={new Date(m.at).toLocaleString(loc())}>
              {timeFull(m.at, now)}
            </span>
          )}
        </header>
        <TextMail text={readable(m.text)} />
        {m.files?.length ? (
          <div className="ib-files">
            {m.files.map((f) => (
              <span key={f} className="ib-file">
                <I.clip /> {f}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </article>
    );
  };
  // The compose's recipients: what the person typed, else the answered message's sender, its Reply-To when it has one
  // (Reply), or everyone (Reply all).
  const answered = (compose.msg && shown.find((m) => m.id === compose.msg)) || [...shown].reverse().find((m) => !m.fromMe) || shown.at(-1);
  const worked = answered && compose.mode !== "forward" ? replyRecipients(mailMsg(answered)?.from || answered.from, mailMsg(answered)?.to ?? answered.to, mailMsg(answered)?.cc, me, compose.mode === "all", mailMsg(answered)?.replyTo) : { to: "", cc: "" };
  const cTo = compose.edited || compose.mode === "forward" ? (compose.to ?? "") : worked.to;
  const cCc = compose.edited || compose.mode === "forward" ? (compose.cc ?? "") : worked.cc;
  const editRcpt = (f: { to?: string; cc?: string }) => setCompose((c) => ({ ...c, to: cTo, cc: cCc, ...f, edited: true }));
  const fwd = compose.mode === "forward";
  const fwdFiles = (fwd && answered && mail?.get(answered.id)?.files) || [];
  return (
    <section className="ib-thread" aria-label={tr("Conversation")}>
      <header className="ib-thread-head">
        <Button variant="ghost" size="sm" className="ib-back" onClick={props.onBack} tip={tr("Back to the Inbox · Esc")} kbd="Esc">
          <I.back /> <span className="ib-btn-label">{tr("Inbox")}</span></Button>
        <span className="ib-sp" />
        {props.onHide && (
          <IconButton label={tr("Hide the Inbox message")} tip={tr("Hide the Inbox message and continue as a normal chat")} onClick={props.onHide}>
            <I.eyeOff />
          </IconButton>
        )}
        {t.url && (
          <UiButton asChild variant="ghost" size="icon">
            <a href={t.url} target="_blank" rel="noreferrer" data-tip={tr("Open the original")} aria-label={tr("Open the original")}>
              <I.external />
            </a>
          </UiButton>
        )}
        {isMail && (
          <>
            <IconButton label={tr("Reply")} tip={tr("Reply · R")} onClick={() => startCompose("reply")}>
              <I.reply />
            </IconButton>
            <IconButton label={tr("Reply all")} tip={tr("Reply all · ↵")} onClick={() => startCompose("all")}>
              <I.replyAll />
            </IconButton>
            <IconButton label={tr("Forward##mail")} tip={tr("Forward · F")} onClick={() => startCompose("forward")}>
              <I.mailForward />
            </IconButton>
          </>
        )}
        {isMail && labels && (
          <>
            <IconButton label={starred ? tr("Remove the star") : tr("Star##mail")} tip={starred ? tr("Remove the star · S") : tr("Star · S")} on={starred} className="ib-star" onClick={star}>
              <I.star />
            </IconButton>
            <LabelPicker threadId={t.id} on={labels} open={labeling} onOpenChange={(o) => (o ? openLabels() : setLabeling(false))} onChange={setLabel}>
              <IconButton label={tr("Labels")} tip={tr("Labels · L")}>
                <I.tag />
              </IconButton>
            </LabelPicker>
          </>
        )}
        {isMail && (
          <IconButton label={tr("Move to the trash")} tip={tr("Move to the trash · #")} onClick={trash}>
            <I.trash />
          </IconButton>
        )}
        <IconButton label={tr("Mark unread")} tip={tr("Mark unread · U")} onClick={markUnread}>
          <I.mailUnread />
        </IconButton>
        {/* Like a session's Later and Archive (Chat.tsx): they act on the conversation and its session together
            (routes/inbox.ts pairSessions). */}
        <Button variant="ghost" size="sm" onClick={() => setSnoozing((x) => !x)} tip={tr("Remind me later… · H")} kbd="H">
          <I.clock /> <span className="ib-btn-label">{tr("Later")}</span></Button>
        <Button variant="ghost" size="sm" onClick={done} tip={tr("Archive · E")} kbd="E">
          <I.archive /> <span className="ib-btn-label">{tr("Archive")}</span></Button>
      </header>
      {snoozing && (
        <SnoozeDialog
          t={t}
          now={now}
          onPick={(until) => {
            setSnoozing(false);
            const said = snoozedSaid(until);
            hideThread(t);
            flash(said, { undo: true });
            putAway(t, said, { snoozeUntil: until }, () => (unhideThread(t.id), reopen(t.id)())).catch((e: Error) => (unhideThread(t.id), flash(e.message)));
            goNext();
          }}
          onClear={() => {
            setSnoozing(false);
            const said = unsnoozedSaid();
            flash(said, { undo: true });
            putAway(t, said, { snoozeUntil: null }, reopen(t.id)).catch((e: Error) => flash(e.message));
          }}
          onClose={() => setSnoozing(false)}
        />
      )}
      <div className="ib-msgs">
        <div className="ib-thread-title">
          <h2>{(isSlack && t.subject ? emojify(t.subject, slackEmoji) : t.subject) || t.people.join(", ") || tr("Conversation")}</h2>
          <span className="ib-thread-sub muted">
            <SrcBadge s={source} small />
            {source ? sourceName(source) : ""}
            {t.people.length ? ` · ${t.people.join(", ")}` : ""}
            {full && full.messages.length > 1 ? ` · ${tr("{n} messages", { n: full.messages.length })}` : ""}
          </span>
          {labels && labelNames.some((l) => labels.has(l.id)) && (
            <span className="ib-label-chips">
              {labelNames
                .filter((l) => labels.has(l.id))
                .map((l) => (
                  <span key={l.id} className="ib-label-chip">
                    <span className="ib-label-dot" style={l.color ? { background: l.color } : undefined} />
                    {l.name}
                  </span>
                ))}
            </span>
          )}
        </div>
        {t.summary && (
          <div className="ib-summary">
            <span className="ib-spark" aria-hidden><I.sparkle /></span> {readable(t.summary)}
          </div>
        )}
        {slack && <SlackPlace view={slack} thread={t.ext.includes(":")} />}
        {!full && <Shimmer className="ib-known">{tr("Loading the whole conversation…")}</Shimmer>}
        {isSlack && slackWait && !slack ? (
          <div className="sl-wait" role="status" aria-label={tr("Loading the conversation from Slack…")}>
            {[0, 1, 2].map((i) => (
              <div key={i} className="sl-wait-row">
                <span className="sl-wait-av" />
                <span className="sl-wait-lines">
                  <span />
                  <span />
                </span>
              </div>
            ))}
          </div>
        ) : (
        <div className={`ib-stack ${chat ? "flat" : ""}`}>
          {fold.map((f) =>
            f.kind === "open" ? (
              msg(f.m)
            ) : f.kind === "line" ? (
              <button key={f.m.id} type="button" className="ib-item ib-fold" onClick={() => openIds([f.m.id])}>
                <b>{f.m.fromMe ? tr("You") : f.m.from.replace(/\s*<.*>$/, "")}</b>
                <span className="ib-fold-text">{readable(f.m.text).replace(/\s+/g, " ").slice(0, 200)}</span>
                <span className="ib-at">{timeFull(f.m.at, now)}</span>
              </button>
            ) : (
              <button key={`more-${f.ids[0]}`} type="button" className="ib-item ib-more" onClick={() => setUnfold(true)}>
                <span>{dm ? (f.ids.length > 1 ? tr("↑ Show {n} earlier messages", { n: f.ids.length }) : tr("↑ Show {n} earlier message", { n: f.ids.length })) : tr("{n} more messages", { n: f.ids.length })}</span>
              </button>
            ),
          )}
        </div>
        )}
        <ThreadTiming thread={t.id} outbox={outbox} flash={flash} />
        <div className={`ib-draft ${t.draft?.state === "failed" ? "failed" : ""} ${t.draft ? "" : "empty"}`}>
          <div className="ib-draft-head">
            {(t.draft || !isMail) && <Tag tone="outline">{t.draft ? (t.draft.by === "person" ? tr("Your draft") : tr("Draft")) : tr("Reply")}</Tag>}
            {t.draft?.by === "agent" && (
              <span className="ib-by">
                {tr("by its agent")}
                {source?.styleState === "ready" ? ` · ${tr("your {channel} style", { channel: source.label || channelName(source.channel) })}` : ""}
              </span>
            )}
            {t.draft?.state === "failed" && <span className="ib-err">{tr("Not sent: {error}", { error: t.draft.error ?? "" })}</span>}
          </div>
          {isMail ? (
            <div className="ib-compose">
              <div className="ib-compose-modes">
                <Segmented
                  className="ib-modes"
                  label={tr("Reply")}
                  value={compose.mode}
                  onChange={(mode) => startCompose(mode, compose.msg)}
                  options={(
                    [
                      ["reply", tr("Reply"), "R", <I.reply key="r" />],
                      ["all", tr("Reply all"), "↵", <I.replyAll key="a" />],
                      ["forward", tr("Forward##mail"), "F", <I.mailForward key="f" />],
                    ] as const
                  ).map(([mode, label, key, icon]) => ({ value: mode, tip: `${label} · ${key}`, label: <>{icon} {label}</> }))}
                />
                {compose.msg && answered && answered.id !== [...shown].reverse().find((m) => !m.fromMe)?.id && (
                  <span className="muted ib-compose-of">{tr("to the message of {who} · {when}", { who: nameOf(answered), when: timeFull(answered.at, now) })}</span>
                )}
              </div>
              <div className="ib-rcpt-row">
                <Label htmlFor={`${t.id}-to`}>{tr("To")}</Label>
                <Input bare id={`${t.id}-to`} ref={toBox} value={cTo} onChange={(e) => editRcpt({ to: e.target.value })} placeholder={fwd ? tr("Name or address") : ""} spellCheck={false} />
              </div>
              {(cCc || compose.edited) && (
                <div className="ib-rcpt-row">
                  <Label htmlFor={`${t.id}-cc`}>{tr("Cc")}</Label>
                  <Input bare id={`${t.id}-cc`} className="ib-cc-in" value={cCc} onChange={(e) => editRcpt({ cc: e.target.value })} spellCheck={false} />
                </div>
              )}
            </div>
          ) : (
            toWho && <div className="ib-draft-to muted">{toWho}</div>
          )}
          {t.researching && !t.draft && (
            <div className="ib-working">
              <span className="td-shimmer-text">{tr("The agent reads the conversation, checks the facts and writes a draft. Its reasoning shows on the right.")}</span>
            </div>
          )}
          {t.waits && !t.draft && (
            <div className="ib-waits">
              <b>{tr("The agent needs you")}</b>
              <span>{t.waits}</span>
              {props.asking && <span className="ib-waits-card">{tr("Answer on its card on the right (1–9).")}</span>}
            </div>
          )}
          {fwd ? (
            <>
              <Textarea bare ref={box} aria-label={tr("Add a note (optional)")} value={fwdText} placeholder={tr("Add a note (optional)")} onChange={(e) => setFwdText(e.target.value)} rows={Math.min(12, Math.max(2, fwdText.split("\n").length + 1))} />
              {answered && (
                <div className="ib-fwd-of muted">
                  <I.mailForward /> {tr("Forwarded message from {who} · {when}", { who: nameOf(answered), when: timeFull(answered.at, now) })}
                </div>
              )}
              {fwdFiles.length > 0 && (
                <div className="ib-files ib-fwd-files">
                  {fwdFiles.map((f, i) => {
                    const out = !!compose.drop?.includes(i);
                    const flip = () => setCompose((c) => ({ ...c, drop: out ? (c.drop ?? []).filter((x) => x !== i) : [...(c.drop ?? []), i] }));
                    return (
                      <span key={`${f.name}-${i}`} className={`ib-file ${out ? "out" : ""}`} title={f.mime}>
                        <I.clip /> {f.name}
                        {f.size ? <span className="muted"> · {fileSize(f.size)}</span> : null}
                        <IconButton size="sm" className="ib-file-x" onClick={flip} label={out ? tr("Attach {name} again", { name: f.name }) : tr("Leave out {name}", { name: f.name })} tip={out ? tr("Attach again") : tr("Leave out")}>
                          {out ? <I.plus /> : <I.close />}
                        </IconButton>
                      </span>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
          <Textarea
            bare
            ref={box}
            aria-label={tr("Reply")}
            value={draft}
            disabled={sending}
            placeholder={t.draft ? "" : t.researching ? tr("Or write it yourself…") : tr("Write a reply yourself, or let the agent draft it…")}
            onChange={(e) => (setDraft(e.target.value), setDirty(true))}
            onBlur={saveDraft}
            rows={Math.min(18, Math.max(3, draft.split("\n").length + 1))}
          />
          )}
          {isSlack && !fwd && (
            <SlackCompose
              box={box}
              text={draft}
              setText={(v) => (setDraft(v), setDirty(true))}
              threadId={t.id}
              view={slack}
              emoji={slackEmoji}
              thread={t.ext.includes(":") || !!target}
              broadcast={broadcast}
              setBroadcast={setBroadcast}
              onMembers={onSlackMembers}
            />
          )}
          <div className="ib-draft-acts">
            <Button busy={!fwd && sending} variant="primary" size="sm" disabled={fwd ? !cTo.includes("@") : sending || !draft.trim()} onClick={() => sendIt()} tip={tr("Send · ⌘↵")} kbd="⌘↵">
              {fwd ? tr("Forward##mail") : sending ? tr("Sending…") : t.draft?.state === "failed" ? tr("Send again") : tr("Send")}</Button>
            <IconButton size="sm" label={tr("Send later")} tip={tr("Send later · ⌘⇧↵")} disabled={fwd ? !cTo.includes("@") : sending || !draft.trim()} onClick={() => setLaterOpen(true)}>
              <I.clock />
            </IconButton>
            <RemindControl value={remind} onChange={setRemind} open={remindOpen} setOpen={setRemindOpen} keyHint="⇧H" />
            {fwd ? (
              <Button variant="ghost" size="sm" onClick={() => (setCompose({ mode: "all" }), setFwdText(""))}>
                {tr("Cancel")}
              </Button>
            ) : t.draft ? (
              <>
                <Button variant="ghost" size="sm" busy={acting === "Make the draft shorter, same style."} disabled={!!acting} onClick={() => tell("Make the draft shorter, same style.")}>
                  {tr("Shorter")}
                </Button>
                <Button variant="ghost" size="sm" busy={acting === "Make the draft a bit more formal, same style otherwise."} disabled={!!acting} onClick={() => tell("Make the draft a bit more formal, same style otherwise.")}>
                  {tr("More formal")}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => ask(tr("Rewrite the draft: "))} tip={tr("Ask for other changes · A")} kbd="A">
                  {tr("Other changes")}</Button>
              </>
            ) : (
              <Button variant="ghost" size="sm" onClick={researchNow} busy={acting === "research"} disabled={!!t.researching || !!acting}>
                {t.waits ? tr("Draft anyway") : tr("Draft it for me")}
              </Button>
            )}
            <span className="ib-sp" />
            {/* Snippets (⌘; or ;name, Snippets.tsx): a reply takes a snippet's To and Cc; its subject and Bcc stay out. */}
            <SnippetBox
              box={box}
              text={fwd ? fwdText : draft}
              setText={fwd ? setFwdText : (v) => (setDraft(v), setDirty(true))}
              to={isMail ? cTo : answered && !answered.fromMe ? answered.from : ""}
              onApply={isMail ? (a) => (a.to || a.cc) && editRcpt({ to: addRecipients(cTo, a.to), cc: addRecipients(cCc, a.cc) }) : undefined}
            />
            {t.draft && (
              <IconButton
                className="ib-discard"
                title={tr("Discard the draft")} label={tr("Discard the draft")}
                onClick={() => {
                  setDirty(false);
                  const old = t.draft?.text ?? null;
                  // Said at once; the draft leaves with the server's update, and a refusal shows instead.
                  flash(tr("Draft discarded"), { undo: true });
                  undoable(tr("Discarded the draft of {name}", { name: quote(t.subject || who(t)) }), () => api.inboxEditThread(t.id, { draft: null }), () => api.inboxEditThread(t.id, { draft: old })).catch((e: Error) => flash(e.message));
                }}
              >
                <I.trash />
              </IconButton>
            )}
          </div>
          {t.draft?.note && <div className="ib-used">{tr("Used: {note}", { note: t.draft.note })}</div>}
          <div className="snd-hints">
            <span>{tn("{key} send", { key: <Kbd>⌘↵</Kbd> })}</span>
            <span>{tn("{key} send later", { key: <Kbd>⌘⇧↵</Kbd> })}</span>
            <span>{tn("{key} remind me if no reply", { key: <Kbd>⇧H</Kbd> })}</span>
          </div>
        </div>
        {laterOpen && <TimePicker onPick={(r) => (setLaterOpen(false), r.at && sendIt(r.at))} onClose={() => setLaterOpen(false)} />}
        <div ref={bottom} />
      </div>
    </section>
  );
}

/** The right side of a conversation without its own chat: the normal chat view, empty. The chat (a session) starts
 *  only with the person's first message there; until then nothing runs. "Draft it for me" goes to the Inbox manager. */
export function InboxNoSession({ id, data, flash }: { id: string; data: InboxState; flash: Flash }) {
  const tr = useT();
  const t = data.threads.find((x) => x.id === id);
  const slackEmoji = useSlackEmoji(data.sources.some((x) => x.id === t?.source && x.channel === "slack"));
  const [draft, setDraft] = useState("");
  // The first message, shown at once while the chat starts (the real chat replaces this view when it is there).
  const [sent, setSent] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  const box = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    setDraft("");
    setSent(null);
    setDrafting(false);
  }, [id]);
  const model = data.auto?.resolved?.model;
  const title = (t?.subject ? emojify(t.subject, slackEmoji) : "") || t?.people.join(", ") || tr("Conversation");
  const send = () => {
    const text = draft.trim();
    if (!t || !text || sent !== null) return;
    setSent(text);
    setDraft("");
    api.inboxSession(t.id, text).then(
      // Show the chat now: the thread's link comes with the next Inbox load too, but that load can take seconds.
      (r) => window.dispatchEvent(new CustomEvent(INBOX_LINK_EVENT, { detail: { thread: t.id, task: r.task } })),
      (e: Error) => {
        setSent(null);
        setDraft(text);
        flash(e.message);
      },
    );
  };
  return (
    <div className="chat ib-prechat">
      <header className="chat-head">
        <div className="chat-title">
          <span className="ib-prechat-title">{title}</span>
        </div>
      </header>
      <div className="chat-scroll">
        <div className="chat-body-wrap">
          <div className="chat-body">
            {sent !== null ? (
              <>
                <div className="msg-user">
                  <div className="msg-body">
                    <Md text={sent} />
                  </div>
                </div>
                <div className="ib-prechat-status muted">
                  <Shimmer>{tr("Starting the chat…")}</Shimmer>
                </div>
              </>
            ) : (
              <div className="ib-prechat-empty">
                <div className="empty-ico">
                  <I.message />
                </div>
                <h3>{tr("Ask about this conversation")}</h3>
                <p className="muted">{tr("An agent reads the whole thread and can research, draft and send. It starts with your first message.")}</p>
                <Button
                  size="sm"
                  disabled={drafting || !t}
                  onClick={() => {
                    if (!t) return;
                    setDrafting(true);
                    api.inboxResearch(t.id).then(
                      () => (setDrafting(false), flash(tr("The Inbox manager researches it and writes a draft"))),
                      (e: Error) => (setDrafting(false), flash(e.message)),
                    );
                  }}
                >
                  {tr("Draft it for me")}
                </Button>
                {model && <p className="muted ib-model-line">{tr("Runs on {model}. Change it in Inbox › Channels and style.", { model: niceModel(model) })}</p>}
              </div>
            )}
          </div>
        </div>
      </div>
      <ChatComposer
        framed
        className={draft.trim() ? "can-send" : undefined}
        textareaRef={box}
        value={draft}
        disabled={sent !== null || !t}
        placeholder={tr("Ask about this conversation…")}
        rows={Math.min(10, Math.max(1, draft.split("\n").length))}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
        right={
          <IconButton className="send" disabled={!draft.trim() || sent !== null || !t} onClick={send} tip={tr("Send · ↵ (⇧↵ new line)")} label={tr("Send")}>
            <I.arrowUp />
          </IconButton>
        }
      />
    </div>
  );
}

/** The sidebar's count and the page's data, kept fresh by the `inbox` live message. */
export function useInbox(on: boolean): [InboxState | null, () => void] {
  const [data, setData] = useState<InboxState | null>(null);
  const load = useCallback(() => {
    api.inbox().then(setData, () => {});
  }, []);
  useEffect(() => {
    if (!on) return;
    load();
    const h = () => load();
    // A conversation's chat just started (InboxNoSession): link it here at once, before the next full load.
    const link = (e: Event) => {
      const { thread, task } = (e as CustomEvent<{ thread: string; task: string }>).detail;
      setData((d) => (d ? { ...d, threads: d.threads.map((x) => (x.id === thread ? { ...x, task } : x)) } : d));
    };
    window.addEventListener(INBOX_EVENT, h);
    window.addEventListener(INBOX_LINK_EVENT, link);
    const iv = setInterval(load, 120_000);
    return () => {
      window.removeEventListener(INBOX_EVENT, h);
      window.removeEventListener(INBOX_LINK_EVENT, link);
      clearInterval(iv);
    };
  }, [on, load]);
  return [data, load];
}
export const INBOX_EVENT = "taskdesk:inbox";
const INBOX_LINK_EVENT = "taskdesk:inbox-link";
export type { InboxData };
