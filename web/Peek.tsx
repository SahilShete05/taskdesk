// The priority pop-up: when a priority task (web/priority.ts) needs the person while they look at another task, a
// small card drops in at the top with its question. ⌘J opens the task, ⌘⌥J writes a quick answer right here (sent
// like the reply box: to the open card), ⌘⇧J puts it away until the task needs the person again.
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type ChatEvent, type Task } from "./api.ts";
import { CHAT_TAIL } from "./chattail.ts";
import { isPriority } from "./priority.ts";
import { viewOf } from "./view.ts";
import { getLang, translate, useT } from "./i18n.ts";
import { Count, Button } from "./ui.tsx";
import { Input } from "./components/ui/input.tsx";
import { I } from "./icons.tsx";

/** The priority tasks that need the person now, newest first, without the one open and the ones put away. */
export function waiting(tasks: Task[], selected: string | null, away: Set<string>, now = Date.now()): Task[] {
  return tasks
    .filter((t) => t.id !== selected && isPriority(t, now) && viewOf(t, now) === "input" && !away.has(keyOf(t)))
    .sort((a, b) => (b.viewAt ?? b.updatedAt) - (a.viewAt ?? a.updatedAt));
}
/** One moment a task needs the person: Later hides it until the task needs them again. */
const keyOf = (t: Task) => `${t.id}:${t.viewAt ?? t.updatedAt}`;

type Open = { question: string; askId?: string };
function openCard(events: ChatEvent[]): Open | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.kind === "ask" && !e.answered && !e.closed) return { question: e.question, askId: e.id };
    if (e.kind === "done") return { question: translate(getLang(), "Done: {text}", { text: e.summary }) };
    if (e.kind === "error") return { question: translate(getLang(), "Error: {text}", { text: e.text }) };
  }
  return null;
}
// Markdown marks out (emphasis, code, heading and quote marks at a line start); a "#channel" in the text stays.
const plain = (s: string) => s.replace(/^\s*(#{1,6}|>)\s+/gm, "").replace(/[*_`]/g, "").replace(/\s+/g, " ").trim();

export function Peek({ tasks, selected, now, onOpen, flash }: { tasks: Task[]; selected: string | null; now: number; onOpen: (id: string) => void; flash: (text: string) => void }) {
  const tr = useT();
  const [away, setAway] = useState<Set<string>>(() => new Set());
  const list = useMemo(() => waiting(tasks, selected, away, now), [tasks, selected, away, now]);
  const top = list[0] ?? null;
  const [card, setCard] = useState<Open | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const topKey = top ? keyOf(top) : null;

  useEffect(() => {
    setCard(null);
    setText("");
    if (!top) return;
    let live = true;
    // The chat's end is enough (it brings the newest card along): a Bot's whole chat is tens of MB.
    api.eventsTail(top.id, CHAT_TAIL).then((p) => live && setCard(openCard(p.events))).catch(() => {});
    return () => {
      live = false;
    };
  }, [topKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const later = () => top && setAway((s) => new Set(s).add(keyOf(top)));
  const open = () => top && onOpen(top.id);
  const send = () => {
    const t = top;
    if (!t || !text.trim() || sending) return;
    setSending(true);
    api
      .reply(t.id, text.trim(), "continue", card?.askId)
      .then(() => {
        setText("");
        flash(tr("Sent to {title}.", { title: t.title }));
        setAway((s) => new Set(s).add(keyOf(t)));
      })
      .catch((e) => flash((e as Error).message))
      .finally(() => setSending(false));
  };

  useEffect(() => {
    if (!top) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.code !== "KeyJ") return;
      e.preventDefault();
      e.stopPropagation();
      if (e.altKey) input.current?.focus();
      else if (e.shiftKey) later();
      else open();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  if (!top) return null;
  const question = card ? plain(card.question) : top.pending === "limit" ? tr("Waits for a usage limit") : tr("Needs you");
  return (
    <div className="peek" role="alert" aria-live="assertive" key={topKey ?? ""}>
      <div className="peek-card">
        <div className="peek-head">
          <span className="peek-prio" aria-hidden="true"><I.zap /></span>
          <b>{top.title}</b>
          <span>{tr("· Priority")}</span>
          {list.length > 1 && <Count className="peek-n" tone="strong" label={tr("{n} waiting", { n: list.length })} n={list.length} />}
        </div>
        <div className="peek-body">{question}</div>
        <div className="peek-acts">
          <Button variant="primary" size="sm" onClick={open} tip={tr("Open the chat · ⌘J")} kbd="⌘J">
            {tr("Open")}
          </Button>
          {card?.askId && (
            <Input
              ref={input}
              value={text}
              placeholder={tr("Quick answer… (⌘⌥J)")}
              aria-label={tr("Quick answer")}
              disabled={sending}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") send();
                else if (e.key === "Escape") input.current?.blur();
                e.stopPropagation();
              }}
            />
          )}
          <Button size="sm" className={card?.askId ? undefined : "peek-later-end"} onClick={later} tip={tr("Put it away until it needs you again · ⌘⇧J")} kbd="⌘⇧J">
            {tr("Later")}
          </Button>
        </div>
      </div>
      {list.length > 1 && <div className="peek-stack" />}
    </div>
  );
}
