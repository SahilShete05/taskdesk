// The open cards (docs/cards.md §1): the questions, a proposal or the done card that wait for the person. They are the
// last thing in the chat's stream, whole, right above the reply box. web/dock.ts decides which show; this file draws them.

import { api, type ChatEvent, type Command, type RemindFrom, type Task } from "./api.ts";
import { ArtifactCards, artifactsIn } from "./Artifact.tsx";
import { Fragment, useEffect, useId, useRef, useState } from "react";
import { AskField, QuestionThread, questionsFor } from "./CardQA.tsx";
import { Dot, Badge, Button, Chip, IconButton, Kbd } from "./ui.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { Input } from "./components/ui/input.tsx";
import { Label } from "./components/ui/label.tsx";
import { RadioGroup, RadioGroupItem } from "./components/ui/radio-group.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./components/ui/dropdown-menu.tsx";
import { answerText, answered, emptyPage, pagesOf, pickOn, type PageState } from "./multiask.ts";
import { loadCardDraft, saveCardDraft } from "./carddraft.ts";
import { ariaKeys, modKey } from "./keys.ts";
import { useOwns } from "./chatowner.ts";
import { archiveKey } from "./view.ts";
import {
  ExplainBtn,
  LinkChips,
  MediaList,
  PickBox,
  PicksBar,
  cardRuns,
  combineReplies,
  mediaOf,
  remindTip,
  stepText,
  useExplainKey,
  usePicks,
  type CardRef,
} from "./Chat.tsx";
import { doneSteps, foldLineText, proposalButtons, wantsText, withNoteLabel, type AskEv, type Dock, type DoneEv } from "./dock.ts";
import { approvalGone, clock, openApproval, useMinuteTick } from "./approval.ts";
import { I } from "./icons.tsx";
import { MacCmd } from "./Mac.tsx";
import { Md } from "./md.tsx";
import { extraLinks, fieldsReply, replyWithFields } from "./cardparts.ts";
import { canDo, onlyText, personName, type OwnerAction } from "./team.ts";
import { remindAtOf } from "./when.ts";
import { useT, useTN, whenAt } from "./i18n.ts";
import { FIRST_EVENT } from "./keyhints.ts";
import { StackDock } from "./Stack.tsx";

/** A number key (1–9) for the focused open card (App.tsx sends it). */
export const DOCK_KEY = "taskdesk:dock-key";
const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : url);
const tipFor = (task: Task, action: OwnerAction, tip: string) => (canDo(task, action) ? tip : onlyText(task, action));
/** An option's label with " + note" when the reply box holds text (withNoteLabel of dock.ts, in the person's language). */
const noteLabel = (tr: (k: string, v?: Record<string, string | number>) => string, label: string, note: string) => (withNoteLabel(label, note) === label ? label : tr("{label} + note", { label }));

export type DockProps = {
  task: Task;
  events: ChatEvent[];
  dock: Dock;
  /** The reply box's text: options become "X + note" and a pick sends it along. */
  note: string;
  /** An option (or several, combined) of a question card, with the note. */
  onPick: (reply: string, askId: string, note: string) => void;
  /** The answers of a card with several questions (multiask.ts), as one message. */
  onAnswer: (reply: string, askId: string) => void;
  /** A button of a proposal ("Taskdesk suggests"). Ends when Taskdesk has acted on it (the button waits till then). */
  onProposal: (reply: string, askId: string) => Promise<void> | void;
  onCommand: (c: Command, card: CardRef) => void;
  /** "?" under an option or a next step: a question on it (empty text: "Explain this option"); the answer shows in the card (CardQA.tsx). */
  onExplain: (cardId: string, index: number, text?: string) => void;
  onRemind: (until: number | null, from?: RemindFrom) => void;
  onArchive: () => void;
  onUndo: () => void;
  /** Close a decision stack without deciding the rest: off the screen at once, the call behind (rejects on a refusal). */
  onCloseStack: (stackId: string) => Promise<unknown>;
  onNext: (index: number, note: string) => void;
  onNextMany: (indices: number[], note: string) => void;
  onTodo: (index: number, done: boolean) => void;
  /** A card that wants a written answer: the reply box opens and focuses. */
  onWrite: () => void;
};

/** The open card, the last thing in the chat's stream: only ever one (web/dock.ts). The open question, else a
 *  proposal, else the done card. Nothing when nothing waits for the person. */
export function OpenCards(p: DockProps) {
  const tr = useT();
  const { dock } = p;
  // The first real question with options and the first done card name their key once (web/keyhints.ts).
  const firstKind = dock.asks.some((a) => a.options.some((o) => o.kind !== "remind")) ? "option" : !dock.asks.length && !dock.proposal && dock.done ? "archive" : null;
  useEffect(() => {
    if (firstKind) window.dispatchEvent(new CustomEvent(FIRST_EVENT, { detail: firstKind }));
  }, [firstKind, p.task.id]);
  if (dock.asks.length) {
    const ask = dock.asks[0];
    return (
      <section className="dock" aria-label={tr("Needs you")}>
        {ask.offer && ask.options.length >= 2 && !ask.commands.length ? <DockOffer key={ask.id} p={p} ask={ask} /> : <DockAsk key={ask.id} p={p} ask={ask} />}
      </section>
    );
  }
  if (dock.stack) {
    return (
      <section className="dock" aria-label={tr("Needs you")}>
        <StackDock key={dock.stack.id} task={p.task} stack={dock.stack} onUndo={p.onUndo} onClose={p.onCloseStack} />
      </section>
    );
  }
  const split = dock.proposal?.proposal?.kind === "split" && dock.proposal.proposal.title ? dock.proposal : null;
  const body = split ? <DockSplit key={split.id} p={p} ask={split} /> : dock.proposal ? <DockProposal key={dock.proposal.id} p={p} ask={dock.proposal} /> : dock.done ? <DockDone key={dock.done.id} p={p} done={dock.done} /> : null;
  if (!body) return null;
  return (
    <section className="dock" aria-label={dock.done ? tr("Done") : tr("Taskdesk suggests")}>
      {body}
    </section>
  );
}

/** The open card folded to one line at the end of the chat: the person sent something while it stays open (an Explain
 *  click, a question the agent only answers), so their message and the agent's answer show right above it (dock.ts sentAfterCard). A
 *  click (or a number key) shows the card whole again. */
export function FoldedOpenCard({ card, onOpen }: { card: AskEv | DoneEv; onOpen: () => void }) {
  const tr = useT();
  return (
    <section className="dock" aria-label={card.kind === "done" ? tr("Done") : tr("Needs you")}>
      {/* design-lint: allow a whole card line that opens, like the folded past cards, not a Button */}
      <button type="button" className="dock-folded" onClick={onOpen} data-tip={tr("Show the whole card · 1")} aria-expanded={false}>
        <Dot tone="accent" />
        <span className="dock-folded-text">{foldLineText(card, tr)}</span>
        <span className="dock-folded-open">
          {tr("Show card")} <I.chevron />
        </span>
      </button>
    </section>
  );
}

/** Calls `f(n)` for the number keys while `on` (the focused card). */
function useDockKey(on: boolean, f: (n: number) => void) {
  const ref = useRef(f);
  ref.current = f;
  const mine = useOwns();
  useEffect(() => {
    if (!on) return;
    const h = (e: Event) => mine() && ref.current((e as CustomEvent<number>).detail);
    window.addEventListener(DOCK_KEY, h);
    return () => window.removeEventListener(DOCK_KEY, h);
  }, [on]);
}

/** A longer text of a card (the question's context, the Done summary): always whole, no "more". */
function CardText({ text, className }: { text: string; className?: string }) {
  return (
    <div className={`dock-text${className ? ` ${className}` : ""}`}>
      <Md text={text} card />
    </div>
  );
}

/** The shown question: the keys and the reply box answer it. */
function DockAsk({ p, ask }: { p: DockProps; ask: AskEv }) {
  const tr = useT();
  const tn = useTN();
  const on = true;
  const { task } = p;
  const note = p.note.trim();
  // The card's form values live here, not in the form: an option's button sends them too (replyWithFields), so a typed value is never lost.
  // What was typed stays as a draft of this card on this device (carddraft.ts): leaving the task never loses it.
  const fieldsAt = (id: string) => {
    const given = (ask.fields ?? []).map((f) => f.value ?? "");
    const kept = loadCardDraft<string[]>(id, "fields");
    return Array.isArray(kept) && kept.length === given.length && kept.every((v) => typeof v === "string") ? kept : given;
  };
  const [fieldState, setFieldStateRaw] = useState(() => ({ id: ask.id, values: fieldsAt(ask.id) }));
  const setFieldState = (s: { id: string; values: string[] }) => {
    setFieldStateRaw(s);
    saveCardDraft(s.id, "fields", s.values.some((v) => v.trim()) ? s.values : undefined);
  };
  const fieldValues = fieldState.id === ask.id ? fieldState.values : fieldsAt(ask.id);
  const withFields = (reply: string) => replyWithFields(ask.fields, fieldValues, reply);
  // Number keys follow the order on the card: the commands, then the options (no reminders).
  const opts = ask.options.flatMap((o, i) => (o.kind === "remind" ? [] : [{ o, i }]));
  const reminds = ask.options.flatMap((o, i) => (o.kind === "remind" && o.at ? [{ o, i }] : []));
  // Several questions (ask_user `more`): one page each, picked and sent together (DockPages).
  const paged = !!ask.more?.length && opts.length > 0;
  const multi = !paged && !!ask.multi && opts.length > 1;
  // An approval card: its page button is number 1 (after the commands); the options follow.
  const approval = ask.approval;
  // The site's request ended (approval.ts): its page has nothing to approve, so the button is off until a new request.
  const gone = !!approval && approvalGone(approval, Date.now());
  useMinuteTick(!!approval?.expires && !gone);
  const cmds = ask.commands.length + (approval ? 1 : 0);
  const picks = usePicks(multi && on, (idx) => p.onPick(withFields(combineReplies(idx.map((k) => opts[k]).filter(Boolean).map(({ o }) => o.reply || o.label))), ask.id, note), cmds);
  const [asking, setAsking] = useState<number | null>(null);
  useExplainKey(on, (k) => k >= cmds && k - cmds < opts.length && setAsking(opts[k - cmds].i));
  const runs = cardRuns(p.events, ask);
  const pick = (k: number) => {
    if (approval && k === ask.commands.length) return gone ? undefined : openApproval(approval.url);
    if (k < cmds) return p.onCommand(ask.commands[k], { askId: ask.id, index: k });
    const x = opts[k - cmds];
    if (x) p.onPick(withFields(x.o.reply || x.o.label), ask.id, note);
  };
  useDockKey(on && !paged, (n) => pick(n - 1));
  // ⌘↵ (Ctrl+↵) takes the proposed answer: the ticked options of a multi card, else the first (recommended) option.
  // Not on a passkey card (its first option is no proposal), a card with a form or pages (there ⌘↵ sends those).
  const modEnter = !paged && !approval && !ask.fields?.length && opts.length > 0;
  useModEnter(on && modEnter, () => (multi && picks.picked.length ? picks.send() : pick(cmds)));
  const text = !paged && wantsText(ask);
  // A card that wants text does not open or focus the reply box by itself: after a send the next card must not steal the focus (↵ or a click opens it).
  const an = ask.commands.length + 1;
  return (
    <div className={`dock-card ask${approval ? " approval" : ""}`}>
      {/* No "Needs you" head: the question is the head (the list already says it waits). A passkey card keeps its lock. */}
      {approval && (
        <div className="dock-head">
          <span className="dock-title">
            <span className="card-icon">
              <I.lock />
            </span>
            {tr("Needs your passkey")}
          </span>
        </div>
      )}
      <div className="dock-body">
        {!paged && <Md text={ask.question} className="dock-q" card />}
        {ask.context && <CardText text={ask.context} className="dock-ctx" />}
        {ask.commands.length > 0 && (
          <div className="dock-cmds">
            {ask.commands.map((c, ci) => {
              const n = ci + 1;
              const run = runs[ci];
              if (c.where === "mac")
                return (
                  <MacCmd
                    key={c.command + ci}
                    c={c}
                    run={run}
                    state={ask.mac?.[ci]}
                    n={on && n <= 9 ? n : null}
                    live
                    can={canDo(task, "command")}
                    tip={tipFor(task, "command", "")}
                    onRun={() => p.onCommand(c, { askId: ask.id, index: ci })}
                  />
                );
              const ok = run?.exitCode === 0;
              return (
                <div className={`dock-cmd${run ? (ok ? " ok" : " failed") : ""}`} key={c.command + ci}>
                  <span className="dock-cmd-label">
                    {c.label}
                    {c.secret && <Badge>{tr("secret")}</Badge>}
                    {run && <span className={`cmd-state ${ok ? "ok" : "failed"}`}>{ok ? <I.check /> : <I.close />} {tr("exit {code}", { code: run.exitCode ?? "" })}</span>}
                  </span>
                  <code title={c.command}>{c.command}</code>
                  <IconButton size="sm" onClick={() => navigator.clipboard.writeText(c.command)} tip={tr("Copy")} label={tr("Copy the command")}>
                    <I.copy />
                  </IconButton>
                  <Button
                    size="sm"
                    variant={ok ? "outline" : "primary"}
                    disabled={!canDo(task, "command")}
                    onClick={() => p.onCommand(c, { askId: ask.id, index: ci })}
                    tip={tipFor(task, "command", `${tr("Runs in the terminal; the agent gets the result")}${on && n <= 9 ? ` · ${n}` : ""}`)}
                    icon={run ? <I.repeat /> : <I.play />}
                    kbd={on && n <= 9 ? String(n) : undefined}
                  >
                    {run ? tr("Again") : tr("Run")}
                  </Button>
                </div>
              );
            })}
          </div>
        )}
        {approval && (
          <div className="approval-box">
            <div className="approval-what">
              {tn("{what} waits for your passkey", { what: <strong>{approval.label || tr("This approval")}</strong> })}
            </div>
            <Button
              variant={gone ? "outline" : "primary"}
              className="approval-btn"
              disabled={!canDo(task, "command") || gone}
              onClick={() => openApproval(approval.url)}
              tip={tipFor(task, "command", `${tr("Opens {host} in a small window on this device", { host: hostOf(approval.url) })}${on && an <= 9 ? ` · ${an}` : ""}`)}
              icon={<I.lock />}
              kbd={on && an <= 9 ? String(an) : undefined}
            >
              {tr("Approve with passkey")}
            </Button>
            <div className={`approval-hint${gone ? " expired" : ""}`}>
              {gone
                ? tr("The request on {host} expired at {time}. Pick New request below for a fresh one.", { host: hostOf(approval.url), time: clock(approval.expires ?? approval.expired ?? 0) })
                : `${hostOf(approval.url)}${approval.expires ? ` · ${tr("valid until {time}", { time: clock(approval.expires) })}` : ""} · ${approval.check ? tr("this card closes by itself once you approved") : tr("tap Approved below when you are done")}`}
            </div>
          </div>
        )}
        {ask.browser && (
          <div className="row">
            <Button
              variant="primary"
              size="sm"
              disabled={!canDo(task, "browser")}
              onClick={() => window.dispatchEvent(new CustomEvent("taskdesk:browser", { detail: ask.browser }))}
              tip={tipFor(task, "browser", tr("Sign in in the server browser · ⇧B"))}
              kbd="⇧B"
            >
              {tr("Open the server browser")}
            </Button>
          </div>
        )}
        <MediaList paths={mediaOf(ask)} />
        <ArtifactCards items={artifactsIn(ask.links, ask.question, ask.context)} />
        {!!ask.fields?.length && <CardFields key={ask.id} fields={ask.fields} values={fieldValues} onValues={(values) => setFieldState({ id: ask.id, values })} hasOptions={opts.length > 0} can onSend={(reply) => p.onAnswer(reply, ask.id)} />}
        {paged && <DockPages ask={ask} cmds={cmds} onRunCmd={(k) => pick(k)} onSend={(reply) => p.onAnswer(withFields(reply), ask.id)} />}
        {!paged && opts.length > 0 && (
          <div className="dock-opts">
            {opts.map(({ o, i }, k) => (
              <Fragment key={o.label + i}>
              <div className={`dock-opt-wrap${picks.picked.includes(k) ? " picked" : ""}`}>
                <button
                  type="button"
                  className={`dock-opt${k === 0 && !approval ? " first" : ""}`}
                  onClick={() => pick(cmds + k)}
                  data-hint={on && cmds + k < 9 ? "option" : undefined}
                  data-hint-key={String(cmds + k + 1)}
                  data-tip={note ? tr("Sends this option with your text from the reply box as a note") : undefined}
                  aria-keyshortcuts={[ariaKeys(on && cmds + k < 9 && cmds + k + 1), k === 0 && modEnter ? ariaKeys("⌘↵") : undefined].filter(Boolean).join(" ") || undefined}
                >
                  {on && cmds + k < 9 && <Kbd hint>{cmds + k + 1}</Kbd>}
                  <span className="opt-text">
                    <span className="opt-label">{noteLabel(tr, o.label, note)}</span>
                    {o.description && <span className="opt-desc">{o.description}</span>}
                  </span>
                  {k === 0 && modEnter && <Kbd className="dock-mod">⌘↵</Kbd>}
                </button>
                {multi && <PickBox on={picks.picked.includes(k)} n={cmds + k + 1} keys={on} label={o.label} onToggle={() => picks.toggle(k)} />}
                <ExplainBtn n={cmds + k + 1} keys={on} what="option" label={o.label} asked={questionsFor(ask.qa, i).length > 0} onExplain={() => setAsking((a) => (a === i ? null : i))} />
              </div>
              {asking === i && <AskField onSend={(text) => p.onExplain(ask.id, i, text)} onClose={() => setAsking(null)} />}
              <QuestionThread qa={ask.qa} option={i} />
              </Fragment>
            ))}
            {multi && <PicksBar count={picks.picked.length} keys={on} onSend={picks.send} onClear={picks.clear} what="options" />}
          </div>
        )}
        {reminds.length > 0 && <RemindChips task={task} items={reminds.map(({ o, i }) => ({ at: o.at!, label: o.label, reply: o.reply, from: { askId: ask.id, option: i } }))} onRemind={p.onRemind} />}
        <LinkChips links={extraLinks(ask.links, ask.question, ask.context)} />
        {text && !ask.fields?.length && (
          <Button variant="ghost" size="sm" className="dock-write" onClick={p.onWrite} aria-keyshortcuts={ariaKeys("↵")}>
            <Kbd hint>↵</Kbd> {tr("Write your answer")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** A card's small form (ask_user `fields`): one field per value only the person has, one Send (⌘↵, or ↵ in a one-line
 *  field) for all. The message says "label: value" per line (cardparts.ts `fieldsReply`). */
function CardFields({ fields, values, onValues, hasOptions, can, onSend }: { fields: NonNullable<AskEv["fields"]>; values: string[]; onValues: (v: string[]) => void; hasOptions: boolean; can: boolean; onSend: (reply: string) => void }) {
  const tr = useT();
  const setValues = (f: (all: string[]) => string[]) => onValues(f(values));
  const ready = values.some((v) => v.trim());
  const send = () => ready && can && onSend(fieldsReply(fields, values));
  const keys = (e: React.KeyboardEvent, long: boolean) => {
    e.stopPropagation();
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey || (!long && !e.shiftKey))) {
      e.preventDefault();
      send();
    }
  };
  return (
    <form className="card-fields" onSubmit={(e) => (e.preventDefault(), send())}>
      {fields.map((f, i) => {
        const set = (v: string) => setValues((all) => all.map((x, k) => (k === i ? v : x)));
        const id = `card-field-${i}`;
        return (
          <label className={`card-field${f.kind ? ` ${f.kind}` : ""}`} key={f.label + i} htmlFor={id}>
            <span className="card-field-label">{f.label}</span>
            {f.kind === "long" ? (
              <Textarea id={id} rows={3} value={values[i]} placeholder={f.placeholder} onChange={(e) => set(e.target.value)} onKeyDown={(e) => keys(e, true)} disabled={!can} />
            ) : (
              <Input
                id={id}
                value={values[i]}
                placeholder={f.placeholder}
                onChange={(e) => set(e.target.value)}
                onKeyDown={(e) => keys(e, false)}
                disabled={!can}
                autoFocus={i === 0}
                {...(f.kind === "code" ? { inputMode: "text" as const, autoComplete: "one-time-code", spellCheck: false, autoCapitalize: "off" } : { autoComplete: "off" })}
              />
            )}
          </label>
        );
      })}
      <div className="card-fields-foot">
        <Button type="submit" variant="primary" size="sm" disabled={!ready || !can} kbd={fields.length === 1 && fields[0].kind !== "long" ? "↵" : "⌘↵"}>
          {tr("Send")}
        </Button>
        {hasOptions && <span className="card-fields-hint">{tr("The buttons below send what you typed here too")}</span>}
      </div>
    </form>
  );
}

/** A card with several questions, like Claude's: one page per question with "‹ 1 of 3 ›", radio buttons or tick
 *  boxes, Other with a text field, Skip, and Next / Submit (⌘↵). Number keys pick on the shown page. */
function DockPages({ ask, cmds, onRunCmd, onSend }: { ask: AskEv; cmds: number; onRunCmd: (k: number) => void; onSend: (reply: string) => void }) {
  const tr = useT();
  const uid = useId();
  const pages = pagesOf(ask);
  // The picks, Other texts and the shown page stay as a draft of this card on this device (carddraft.ts), so leaving
  // the task and coming back goes on where it was.
  const [kept] = useState(() => {
    const d = loadCardDraft<{ at: number; states: PageState[] }>(ask.id, "pages");
    const ok = d && Array.isArray(d.states) && d.states.length === pages.length && d.states.every((x) => x && Array.isArray(x.picked));
    return ok ? { at: Math.min(Math.max(0, d.at | 0), pages.length - 1), states: d.states } : null;
  });
  const [at, setAt] = useState(kept?.at ?? 0);
  const [states, setStates] = useState<PageState[]>(() => kept?.states ?? pages.map(emptyPage));
  useEffect(() => {
    const touched = at > 0 || states.some((x) => x.skipped || x.picked.length > 0 || x.other !== null);
    saveCardDraft(ask.id, "pages", touched ? { at, states } : undefined);
  }, [ask.id, at, states]);
  const otherRef = useRef<HTMLTextAreaElement>(null);
  const page = pages[at];
  const st = states[at] ?? emptyPage();
  const last = at === pages.length - 1;
  const set = (s: PageState) => setStates((all) => all.map((x, i) => (i === at ? s : x)));
  // From the newest state: two quick picks in a row must both count.
  const choose = (i: number) => {
    setStates((all) => all.map((x, k) => (k === at ? pickOn(page, x, i) : x)));
  };
  // The text field exists only once Other is on: focus it then (a picked-again Other, a page change or the 1-9 key too).
  const otherOn = st.other !== null;
  useEffect(() => {
    if (otherOn) otherRef.current?.focus();
  }, [otherOn, at]);
  // Long answers wrap and the box grows with them (up to a limit, then it scrolls); it fits again when its width changes.
  const otherText = st.other ?? "";
  useEffect(() => {
    const el = otherRef.current;
    if (!el) return;
    const fit = () => {
      if (!el.offsetWidth) return;
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    let w = el.offsetWidth;
    const ro = new ResizeObserver(() => {
      if (el.offsetWidth === w) return;
      w = el.offsetWidth;
      fit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [otherText, otherOn, at]);
  const go = (dir: number) => setAt((a) => Math.min(pages.length - 1, Math.max(0, a + dir)));
  // Submit sends once: a second ⌘↵ or click while the card is still on screen must not send the answers again.
  const [sent, setSent] = useState(false);
  const sentRef = useRef(false);
  const next = (skip = false) => {
    if (sentRef.current) return;
    const s = skip ? { ...emptyPage(), skipped: true } : st;
    const all = states.map((x, i) => (i === at ? s : x));
    setStates(all);
    if (!last) return go(1);
    sentRef.current = true;
    setSent(true);
    onSend(answerText(pages, all));
  };
  const nextRef = useRef(next);
  nextRef.current = next;
  useDockKey(true, (n) => {
    if (n <= cmds) return onRunCmd(n - 1);
    const k = n - cmds - 1;
    if (k < page.options.length) choose(k);
    else if (k === page.options.length) choose(-1);
  });
  // ⌘↵ (Ctrl+↵): Next, or Submit on the last page. Not while the reply box holds text (↵ sends that).
  const mineQ = useOwns();
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !modKey(e) || !mineQ()) return;
      const t = e.target as HTMLElement | null;
      if (t && t !== otherRef.current && (t.tagName === "TEXTAREA" || t.tagName === "INPUT") && (t as HTMLInputElement).value.trim()) return;
      e.preventDefault();
      e.stopPropagation();
      nextRef.current();
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, []);
  const ok = answered(st);
  const num = (k: number) => cmds + k + 1;
  const row = (k: number, label: string, desc?: string) => {
    const on = k < 0 ? st.other !== null : st.picked.includes(k);
    const n = num(k < 0 ? page.options.length : k);
    const id = `${uid}-${at}-${k}`;
    // The whole row is the control's label: a click anywhere on it picks (Radix RadioGroup / Checkbox), arrows move.
    return (
      <Label key={k} htmlFor={id} className={`ask-page-opt${on ? " on" : ""}`}>
        {page.multi ? <Checkbox id={id} aria-keyshortcuts={ariaKeys(n <= 9 && n)} className="ask-mark box" checked={on} onCheckedChange={() => choose(k)} /> : <RadioGroupItem id={id} aria-keyshortcuts={ariaKeys(n <= 9 && n)} value={String(k)} className="ask-mark dot" onFocus={(e) => { if (!on && e.currentTarget.matches(":focus-visible")) choose(k); }} />}
        <span className="opt-text">
          <span className="opt-label">{label}</span>
          {desc && <span className="opt-desc">{desc}</span>}
        </span>
        {n <= 9 && <Kbd hint>{n}</Kbd>}
      </Label>
    );
  };
  const otherBox = st.other !== null && (
    // One field per page (key): a write that comes after the page changed (an IME commit on blur) stays on its page.
    <Textarea
            key={at}
            ref={otherRef}
            rows={1}
            className="ask-other"
            aria-label={tr("Write your own answer")}
            value={st.other}
            placeholder={tr("Write your own answer")}
            onChange={(e) => set({ ...st, other: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                next();
              }
            }}
          />
  );
  return (
    <div className="ask-pages">
      <div className="ask-page-head">
        <Md text={page.question} className="dock-q" card />
        <span className="ask-page-nav">
          <IconButton size="sm" disabled={at === 0} onClick={() => go(-1)} label={tr("Previous question")}>
            <I.back />
          </IconButton>
          <span className="ask-page-n">{tr("{n} of {count}", { n: at + 1, count: pages.length })}</span>
          <IconButton size="sm" disabled={last} onClick={() => go(1)} label={tr("Next question")}>
            <I.forward />
          </IconButton>
        </span>
      </div>
      {page.multi ? (
        <div className="ask-page-opts" role="group" aria-label={page.question}>
          {page.options.map((o, k) => row(k, o.label, o.description))}
          {row(-1, tr("Other"))}
          {otherBox}
        </div>
      ) : (
        <RadioGroup className="ask-page-opts" aria-label={page.question} value={st.other !== null ? "-1" : st.picked.length ? String(st.picked[0]) : ""} onValueChange={(v) => choose(Number(v))}>
          {page.options.map((o, k) => row(k, o.label, o.description))}
          {row(-1, tr("Other"))}
          {otherBox}
        </RadioGroup>
      )}
      <div className="ask-page-foot">
        <Button disabled={sent} onClick={() => next(true)} tip={tr("Skip this question")}>
          {tr("Skip")}
        </Button>
        <Button variant="primary" disabled={!ok || sent} onClick={() => next()} tip={last ? tr("Send all answers") : tr("Next question")} kbd={sent ? undefined : "⌘↵"}>
          {sent ? tr("Sent") : last ? tr("Submit") : tr("Next##step")}
        </Button>
      </div>
    </div>
  );
}
/** ⌘↵ (Ctrl+↵) calls `f` while `on`; not while a text field holds text (↵ sends that). */
export function useModEnter(on: boolean, f: () => void) {
  const ref = useRef(f);
  ref.current = f;
  const mine = useOwns();
  useEffect(() => {
    if (!on) return;
    const h = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !modKey(e) || !mine()) return;
      const t = e.target as HTMLInputElement | null;
      if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT") && t.value.trim()) return;
      e.preventDefault();
      e.stopPropagation();
      ref.current();
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [on]);
}

/** A card's button that waits for Taskdesk (a proposal, a suggested task): the clicked one shimmers (`busy`) until the
 *  call ends, the others take no clicks, so a click never looks lost and never goes out twice. */
function useSending() {
  const [sending, setSending] = useState<string | null>(null);
  const run = (key: string, f: () => Promise<unknown> | unknown) => {
    if (sending) return;
    setSending(key);
    void Promise.resolve()
      .then(f)
      .finally(() => setSending(null));
  };
  return { sending, run };
}

/** A next-step box (ask_user `offer`), like Claude's: a short recap, one question, the action (⌘↵) and Not now; the ×
 *  is Not now too. */
function DockOffer({ p, ask }: { p: DockProps; ask: AskEv }) {
  const tr = useT();
  const [yes, no] = ask.options;
  const send = (o: typeof yes) => p.onPick(o.reply || o.label, ask.id, "");
  useDockKey(true, (n) => (n === 1 ? send(yes) : n === 2 ? send(no) : undefined));
  useModEnter(true, () => send(yes));
  return (
    <div className="dock-card offer">
      <IconButton size="sm" className="offer-x" onClick={() => send(no)} label={tr("Not now")} tip={tr("Not now · 2")}>
        <I.close />
      </IconButton>
      {ask.context && <Md text={ask.context} className="offer-recap" />}
      <Md text={ask.question} className="offer-q" card />
      <div className="offer-btns">
        <Button variant="primary" onClick={() => send(yes)} tip={yes.description} kbd="⌘↵">
          {yes.label}
        </Button>
        <Button onClick={() => send(no)}>{no.label}</Button>
      </div>
    </div>
  );
}

/** A suggested task (propose_split), like Claude's: "Suggested chat", the title and the start of the brief; Start
 *  task (1) splits it off, Do it here (2) keeps it in this task; Options shows the whole brief and why, or copies it. */
function DockSplit({ p, ask }: { p: DockProps; ask: AskEv }) {
  const tr = useT();
  const [whole, setWhole] = useState(false);
  const { title = "", brief = "" } = ask.proposal ?? {};
  const why = (ask.context ?? "").split(/\n\nThe new (?:chat|task)'s brief:/)[0].trim();
  const start = ask.options.find((o) => o.reply === "split") ?? ask.options[0];
  const here = ask.options.find((o) => o.reply === "together") ?? ask.options[1];
  const { sending, run } = useSending();
  const send = (o?: { label: string; reply?: string }) => o && run(o.reply || o.label, () => p.onProposal(o.reply || o.label, ask.id));
  useDockKey(true, (n) => (n === 1 ? send(start) : n === 2 ? send(here) : undefined));
  return (
    <div className="dock-card split-card">
      <div className="split-head">{tr("Suggested chat")}</div>
      <div className="split-body">
        <div className="split-title">{title}</div>
        <div className={`split-brief${whole ? " whole" : ""}`}>
          <Md text={brief} />
        </div>
        {whole && why && <div className="split-why">{why}</div>}
      </div>
      <div className="split-foot">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost">{tr("Options")}</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start">
            <DropdownMenuItem onSelect={() => setWhole((w) => !w)}>{whole ? tr("Show less") : tr("Show the whole brief and why")}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void navigator.clipboard.writeText(`${title}\n\n${brief}`)}>{tr("Copy the brief")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="split-btns">
          <Button onClick={() => send(here)} busy={!!here && sending === (here.reply || here.label)} disabled={!!sending} tip={tr("Keep it in this chat: the agent does it here · 2")} kbd="2">
            {tr("Do it here")}
          </Button>
          <Button variant="primary" onClick={() => send(start)} busy={!!start && sending === (start.reply || start.label)} disabled={!!sending} tip={tr("Start it as a chat of its own, in the same folder · 1")} kbd="1">
            {tr("Start chat")}
          </Button>
        </span>
      </div>
    </div>
  );
}

/** The agent's suggested reminders: small bell chips ("🔔 Fri 9:35"). The chip shows only the time, so its accessible
 *  name also says what the reminder is (the option's or step's label). */
function RemindChips({ task, items, onRemind }: { task: Task; items: { at: string; label: string; reply?: string; from: RemindFrom }[]; onRemind: (until: number | null, from?: RemindFrom) => void }) {
  const tr = useT();
  return (
    <div className="dock-reminds">
      {items.map((r, k) => {
        const until = remindAtOf(r.at);
        return (
          <Chip
            key={k}
            className="dock-remind"
            disabled={until === null || !canDo(task, "remind")}
            onClick={() => until !== null && onRemind(until, r.from)}
            data-tip={tipFor(task, "remind", remindTip(r.at, r.reply))}
            aria-label={tr("Remind me: {label}, {when}", { label: r.label, when: until === null ? tr("Passed") : whenAt(until) })}
          >
            <I.bell /> {until === null ? tr("Passed") : whenAt(until)}
          </Chip>
        );
      })}
    </div>
  );
}

const PROPOSAL_ICON: Partial<Record<NonNullable<AskEv["proposal"]>["kind"], typeof I.merge>> = { merge: I.merge, split: I.split, move: I.server, mac: I.server, bug: I.bug, takeover: I.user, "risky-login": I.warn, "hard-site": I.warn, "site-blocked": I.warn };

/** "Taskdesk suggests": the icon, the question and its first line of context, then the main choice, the others as
 *  plain buttons, the last one (Not now, Keep separate, …) quiet on the right and rare ones (`more`) in a ⋯ menu.
 *  Every choice keeps its key 1–9 (proposalButtons in dock.ts). */
/** What a site report holds, as the server writes it under the tickbox (server/siteblock.ts TICK_HINT). */
const TICK_HINT = "Only the site's name, the kind of block and which address it came through.";

function DockProposal({ p, ask }: { p: DockProps; ask: AskEv }) {
  const tr = useT();
  const Icon = PROPOSAL_ICON[ask.proposal!.kind] ?? I.split;
  // An approved Mac command waits or runs: its buttons are done.
  const opts = ask.proposal?.kind === "mac" && ask.mac?.[0] ? [] : ask.options;
  const { sending, run } = useSending();
  // "Set up a home IP" on a hard-site or blocked-site card (server/hardsites.ts, siteblock.ts) also opens Settings ›
  // Agent browser › Home IP.
  const pick = (o: (typeof opts)[number]) =>
    run(o.reply || o.label, async () => {
      await p.onProposal(o.reply || o.label, ask.id);
      if (/^(risky|hard|block)-setup$/.test(o.reply || "")) location.hash = "#/settings/home-ip";
    });
  // The card's tickbox (Report to Taskdesk): its key is the one after the last option.
  const [ticked, setTicked] = useState(ask.tick?.on ?? false);
  useEffect(() => setTicked(ask.tick?.on ?? false), [ask.tick?.on]);
  const toggle = () => {
    const next = !ticked;
    setTicked(next);
    void api.setCardTick(p.task.id, ask.id, next).catch(() => setTicked(!next));
  };
  useDockKey(true, (n) => {
    const o = opts[n - 1];
    if (o) pick(o);
    else if (ask.tick && n === opts.length + 1) toggle();
  });
  const b = proposalButtons(opts);
  // A bug offer and a task handover say what it means in their first line of context.
  const warns = ask.proposal?.kind === "risky-login" || ask.proposal?.kind === "hard-site" || ask.proposal?.kind === "site-blocked";
  const why = (ask.proposal?.kind === "bug" || ask.proposal?.kind === "takeover" || warns) && ask.context ? ask.context.split("\n\n")[0] : "";
  const btn = (x: { o: (typeof opts)[number]; key: number }, cls: "primary" | "outline" | "ghost") => (
    <Button key={x.o.label} size="sm" variant={cls} onClick={() => pick(x.o)} busy={sending === (x.o.reply || x.o.label)} disabled={!!sending} tip={x.o.description} kbd={x.key <= 9 ? String(x.key) : undefined}>
      {x.o.label}
    </Button>
  );
  return (
    <div className="dock-card proposal">
      <div className="dock-suggest">
        <span className="dock-suggest-icon">
          <Icon />
        </span>
        <span className="dock-suggest-text">
          <span className="dock-suggest-k">{ask.proposal?.kind === "takeover" ? tr("Handover from {name}", { name: personName(ask.proposal.from) }) : warns ? tr("Taskdesk warns") : tr("Taskdesk suggests")}</span>
          <span className="dock-suggest-q" title={ask.question}>
            {ask.question.replace(/\s+/g, " ")}
          </span>
        </span>
      </div>
      {why && <p className={`dock-suggest-why${ask.proposal?.kind === "takeover" || warns ? " full" : ""}`} title={why}>{why}</p>}
      {ask.commands.length > 0 && (
        <div className="dock-suggest-cmd">
          {ask.commands.map((c, i) => (
            <code key={i} title={c.command}>
              {c.command}
            </code>
          ))}
        </div>
      )}
      {(opts.length > 0 || ask.mac?.[0]) && (
        <div className="dock-suggest-btns">
          {b.main.map((x, k) => btn(x, k === 0 ? "primary" : "outline"))}
          {ask.proposal?.kind === "mac" && ask.mac?.[0] && <span className="hint">{ask.mac[0].state === "queued" ? tr("Waits for your computer") : tr("Runs on your computer…")}</span>}
          <span className="dock-suggest-end">
            {b.decline && btn(b.decline, "ghost")}
            {b.more.length > 0 && <SuggestMore items={b.more} onPick={pick} />}
          </span>
        </div>
      )}
      {ask.tick && (
        <label className="dock-tick">
          <Checkbox checked={ticked} onCheckedChange={toggle} disabled={!!sending} />
          <span>{ask.tick.label === "Report to Taskdesk" ? tr("Report to Taskdesk") : ask.tick.label}</span>
          {opts.length < 9 && <Kbd hint>{String(opts.length + 1)}</Kbd>}
        </label>
      )}
      {ask.tick?.hint && <p className="dock-tick-hint">{ask.tick.hint === TICK_HINT ? tr("Only the site's name, the kind of block and which address it came through.") : ask.tick.hint}</p>}
    </div>
  );
}

/** The ⋯ menu of a suggestion card: its rare choices, each with its key. Opens upward (the card sits above the reply box). */
function SuggestMore<O extends { label: string; description?: string }>({ items, onPick }: { items: { o: O; key: number }[]; onPick: (o: O) => void }) {
  const tr = useT();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="dock-suggest-more" aria-label={tr("More choices")} tip={tr("More: {list}", { list: items.map((x) => x.o.label).join(", ") })}>
          <I.more />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top">
        {items.map((x) => (
          <DropdownMenuItem key={x.o.label} title={x.o.description} onSelect={() => onPick(x.o)} aria-keyshortcuts={ariaKeys(x.key <= 9 && x.key)}>
            {x.o.label}
            {x.key <= 9 && <Kbd hint>{x.key}</Kbd>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DockDone({ p, done }: { p: DockProps; done: DoneEv }) {
  const tr = useT();
  const uid = useId();
  const { task } = p;
  const note = p.note.trim();
  const steps = done.nextSteps ?? [];
  const todos = done.todos ?? [];
  const openTodos = todos.filter((t) => !t.done).length;
  const s = doneSteps(steps, done.reminded);
  const picks = usePicks(true, (idx) => p.onNextMany(idx.map((k) => s.keys[k]).filter((i) => i !== undefined), note));
  const [asking, setAsking] = useState<number | null>(null);
  useExplainKey(true, (k) => k < s.keys.length && setAsking(s.keys[k]));
  // With only reminders, 1 sets the first one (the card's main button).
  const firstRemind = s.main === "remind" ? remindAtOf(steps[s.remind[0]].at ?? "") : null;
  // ⌘↵ (Ctrl+↵) takes the proposed next step: the ticked ones, else the first (recommended) one.
  useModEnter(s.keys.length > 0, () => (picks.picked.length ? picks.send() : p.onNext(s.keys[0], note)));
  useDockKey(true, (n) => {
    const i = s.keys[n - 1];
    if (i !== undefined) p.onNext(i, note);
    else if (n === 1 && firstRemind !== null && canDo(task, "remind")) p.onRemind(firstRemind, { step: s.remind[0] });
  });
  const kindTag = (kind: string) =>
    kind === "new" ? (
      <span className="step-kind kind-new">
        <I.plus /> {tr("New chat")}
      </span>
    ) : null;
  const canArchive = canDo(task, "archive");
  return (
    <div className="dock-card done">
      <div className="dock-body">
        <CardText text={done.summary} className="dock-summary" />
        <MediaList paths={mediaOf(done)} />
        <ArtifactCards items={artifactsIn(done.links, done.summary)} />
        {todos.length > 0 && (
          <div className="dock-todos">
            {todos.map((t, i) => (
              <Label key={t.text + i} htmlFor={`${uid}-todo-${i}`} className={`todo ${t.done ? "done" : ""}`} data-tip={t.done ? tr("Mark as open") : tr("Mark as done")}>
                <Checkbox id={`${uid}-todo-${i}`} className="todo-box" checked={!!t.done} onCheckedChange={(v) => p.onTodo(i, v === true)} />
                <span className="todo-text">{t.text}</span>
              </Label>
            ))}
          </div>
        )}
        {/* The steps as a list, the first (recommended) one dark, like the classic cards; several can be ticked. */}
        {s.keys.length > 0 && (
          <div className="dock-steps">
            {s.keys.map((i, k) => (
              <Fragment key={steps[i].label + i}>
              <div className={`dock-opt-wrap${picks.picked.includes(k) ? " picked" : ""}`}>
                <button
                  type="button"
                  className={`dock-opt${k === 0 ? " first" : ""}`}
                  onClick={() => p.onNext(i, note)}
                  data-tip={steps[i].kind === "new" ? `${tr("Starts a new chat in the same folder; this one stays open")} · ${k + 1}` : `${tr("The agent goes on with this here")} · ${k + 1}`}
                  aria-keyshortcuts={[ariaKeys(k < 9 && k + 1), k === 0 ? ariaKeys("⌘↵") : undefined].filter(Boolean).join(" ") || undefined}
                >
                  {k < 9 && <Kbd hint>{k + 1}</Kbd>}
                  <span className="opt-text">
                    <span className="opt-label">{noteLabel(tr, steps[i].label, note)}</span>
                    {stepText(steps[i]) && <span className="opt-desc">{stepText(steps[i])}</span>}
                  </span>
                  {kindTag(steps[i].kind)}
                  {k === 0 && <Kbd className="dock-mod">⌘↵</Kbd>}
                </button>
                {s.keys.length > 1 && <PickBox on={picks.picked.includes(k)} n={k + 1} keys label={steps[i].label} onToggle={() => picks.toggle(k)} />}
                <ExplainBtn n={k + 1} keys what="next step" label={steps[i].label} asked={questionsFor(done.qa, i).length > 0} onExplain={() => setAsking((a) => (a === i ? null : i))} />
              </div>
              {asking === i && <AskField placeholder={tr("Your question on this next step. ↵ sends, empty ↵ asks for an explanation")} onSend={(text) => p.onExplain(done.id, i, text)} onClose={() => setAsking(null)} />}
              <QuestionThread qa={done.qa} option={i} />
              </Fragment>
            ))}
            {s.keys.length > 1 && <PicksBar count={picks.picked.length} keys onSend={picks.send} onClear={picks.clear} what="next steps" />}
          </div>
        )}
        {/* One foot row: Archive, the agent's reminders and the links. No divider, no hint line (the to-dos note is in the tip).
            With only reminders, the first one is the main button before Archive: an archived task gets no reminder. */}
        <div className="dock-foot">
          {s.main === "remind" && (
            <Button
              variant="primary"
              size="sm"
              className="dock-archive primary"
              disabled={firstRemind === null || !canDo(task, "remind")}
              onClick={() => firstRemind !== null && p.onRemind(firstRemind, { step: s.remind[0] })}
              tip={tipFor(task, "remind", `${remindTip(steps[s.remind[0]].at ?? "", steps[s.remind[0]].reply)} · 1`)}
              icon={<I.bell />}
              kbd="1"
            >
              {firstRemind === null ? tr("Passed") : tr("Remind me {when}", { when: whenAt(firstRemind) })}
            </Button>
          )}
          <Button
            variant={s.main === "archive" ? "primary" : "outline"}
            size="sm"
            className={`dock-archive${s.main === "archive" ? " primary" : ""}`}
            disabled={!canArchive}
            onClick={p.onArchive}
            data-hint="archive"
            tip={tipFor(task, "archive", openTodos ? tr("{action}; the open to-dos stay in To-dos · E", { action: tr(archiveKey(task)) }) : `${tr(archiveKey(task))} · E`)}
            icon={<I.archive />}
            kbd="E"
          >
            {tr(archiveKey(task))}
          </Button>
          {(() => {
            const chips = s.main === "remind" ? s.remind.slice(1) : s.remind;
            return chips.length > 0 && <RemindChips task={task} items={chips.map((i) => ({ at: steps[i].at ?? "", label: steps[i].label, reply: steps[i].reply, from: { step: i } }))} onRemind={p.onRemind} />;
          })()}
          <LinkChips links={extraLinks(done.links, done.summary)} />
        </div>
      </div>
    </div>
  );
}
