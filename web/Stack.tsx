// The decision stack on the web (docs/cards.md "Decision stack"): the card that waits now, with its prepared plain
// words and risks, its media (before and after), the person's questions and the agent's answers (CardQA.tsx), the keys
// (1–9 pick, ⌥1–9 or "?" a question on an option, ⌘I custom instructions, W explain, S skip, → next, ← back,
// B overview, Z undo), and the overview of
// every card with its state. The rules (which card, which order) are web/stack.ts; the server checks every pick.
import { Fragment, useEffect, useRef, useState } from "react";
import { api, type StackCard, type Task } from "./api.ts";
import { Badge, Button, CloseX, Kbd, Shimmer } from "./ui.tsx";
import { Md } from "./md.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { ExplainBtn, LinkChips, MediaList, useExplainKey } from "./Chat.tsx";
import { AskField, QuestionThread } from "./CardQA.tsx";
import { useT } from "./i18n.ts";
import { safeHref } from "./links.ts";
import { history as undoHistory, record } from "./undo.ts";
import { inOverlay, isTyping } from "./typing.ts";
import { useOwns } from "./chatowner.ts";
import { flashNote } from "./shot.ts";
import { ariaKeys, modKey } from "./keys.ts";
import { stepOf, stepText } from "./keymap.ts";
import { STACK_INSTRUCTIONS_KEY } from "./keymap.data.ts";
import { DictationState, useDictationBox, useVoice, VoiceBar, VoiceError, VoiceMic } from "./Voice.tsx";
import { around, dictate } from "./voicetext.ts";
import { SKIP, askingCard, countsOf, currentOf, nextAfter, positionOf, shownCards, stackLine, STATE_WORD, undoKind, waitingCard, waitsFor, type StackEv } from "./stack.ts";
import { I } from "./icons.tsx";

/** A number key (1–9) for the open card (App.tsx sends it; Dock.tsx exports the same name). */
const DOCK_KEY = "taskdesk:dock-key";
/** The server's default question for explaining a whole card (server/cardqa.ts defaultQuestion('card')). */
const EXPLAIN_CARD_Q = "Explain this card before I decide.";

const STATE_TONE: Record<StackCard["state"], "neutral" | "outline" | "ok" | "bad" | "warn" | "now"> = {
  open: "outline",
  back: "warn",
  decided: "neutral",
  running: "now",
  done: "ok",
  failed: "bad",
  withdrawn: "outline",
};

export function StateBadge({ c }: { c: StackCard }) {
  const tr = useT();
  return (
    <Badge tone={STATE_TONE[c.state]} size="sm" className={`stack-state ${c.state}`}>
      {tr(STATE_WORD[c.state])}
    </Badge>
  );
}

/** The stack's card that waits now, the last thing in the chat's stream (Dock.tsx OpenCards). */
export function StackDock({ task, stack, onUndo, onClose }: { task: Task; stack: StackEv; onUndo: () => void; onClose: (stackId: string) => Promise<unknown> }) {
  const tr = useT();
  const root = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<string | null>(null);
  const [plain, setPlain] = useState(false);
  const [overview, setOverview] = useState(false);
  const [comment, setComment] = useState("");
  const [commentOpen, setCommentOpen] = useState(false);
  const [sendingComment, setSendingComment] = useState(false);
  const [explaining, setExplaining] = useState<string | null>(null);
  const commentButton = useRef<HTMLButtonElement>(null);
  const commentBox = useRef<HTMLTextAreaElement>(null);
  // Dictation into the Custom Instructions field, the same mic as the reply box (Voice.tsx): the words come into the field.
  const dictBox = `stack:${stack.id}`;
  const voice = useVoice(dictBox, (rec) => rec && dictate(dictBox, rec, around(commentBox.current, document.activeElement === commentBox.current)), { label: tr("Custom instructions") });
  const dictation = useDictationBox(dictBox, commentBox, setComment);
  const [leftOut, setLeftOut] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  // The cards whose pick is on its way: only the same card waits for its answer, the next one can be picked at once.
  const sending = useRef(new Set<string>());
  // The last waiting card was picked: the card shows that its answers go out (and then went out) instead of staying
  // as it was until the server's update takes the stack away, so a click on the last card never looks lost.
  const [finishing, setFinishing] = useState<"sending" | "sent" | null>(null);
  // The stack as it was when the last answer went out: a newer stack that still has a waiting card (the agent brought
  // one back, or the pick was undone) shows the cards again.
  const sentStack = useRef<StackEv | null>(null);
  useEffect(() => {
    if (finishing === "sent" && sentStack.current && stack !== sentStack.current && stack.cards.some(waitingCard)) setFinishing(null);
  }, [stack, finishing]);
  // The card on screen stays there while the stack changes under it (an answer brings another card back to its place).
  const [pin, setPin] = useState<string | null>(null);
  // An option's question field, by index.
  const [asking, setAsking] = useState<number | null>(null);
  const [info, setInfo] = useState<{ card: string; text: string } | null>(null);
  // Who may decide is the server's rule (stack-pick checks it, like a card's options); a refusal shows as the error.
  const can = true;
  const pinned = pin && stack.cards.some((c) => c.id === pin && waitingCard(c)) ? pin : null;
  const card = currentOf(stack, [], at ?? pinned);
  useEffect(() => {
    if (card && waitingCard(card) && card.id !== pin) setPin(card.id);
  }, [card, pin]);
  const counts = countsOf(stack);
  const pos = card ? positionOf(stack, card.id) : null;
  const blocked = card ? waitsFor(stack, card) : [];
  const decidedView = !!card && !waitingCard(card);
  // A new card on screen starts clean: no comment, every item ticked, the plain words folded.
  const shownId = card?.id ?? null;
  const lastShown = useRef<string | null>(null);
  if (lastShown.current !== shownId) {
    lastShown.current = shownId;
    if (comment) setComment("");
    if (commentOpen) setCommentOpen(false);
    if (leftOut.length) setLeftOut([]);
    if (plain) setPlain(false);
    if (asking !== null) setAsking(null);
  }

  const go = (id: string | null) => {
    setError(null);
    setAt(id);
    if (id === null) setPin(null);
  };
  /** A question on the card or one of its options: it goes to the agent, and the person goes on with the next card;
   *  this one comes back with the answer (web/stack.ts queueOf). */
  const ask = async (text: string, index?: number) => {
    if (!card) return false;
    setError(null);
    try {
      await api.stackAsk(task.id, stack.id, card.id, text, index);
      if (lastShown.current !== card.id) return true;
      const next = waitingCard(card) ? nextAfter(stack, [], card.id) : null;
      if (next && next !== card.id) {
        setInfo({ card: card.id, text: tr("The agent’s reply will appear on the card.") });
        go(next);
      } else setInfo(null);
      return true;
    } catch (e) {
      if (lastShown.current === card.id) setError((e as Error).message);
      return false;
    }
  };
  const sendComment = async () => {
    if (!card || !comment.trim() || sending.current.has(card.id) || sendingComment) return;
    // Instructions on a waiting card are its answer ("open a new task for this"): the card is done and does not come
    // back like a question. On a decided card they go to the agent as a question on it.
    if (waitingCard(card)) {
      const text = comment.trim();
      setComment("");
      setCommentOpen(false);
      await pick(SKIP, text);
      return;
    }
    setSendingComment(true);
    try {
      if (await ask(comment.trim()) && lastShown.current === card.id) {
        setComment("");
        setCommentOpen(false);
        commentButton.current?.focus();
      }
    } finally {
      setSendingComment(false);
    }
  };
  const navigate = (direction: 1 | -1) => {
    if (!card) return;
    // Both arrows only move along the progress indicators; nothing is decided or deferred. Skip (S) decides a card.
    const cards = shownCards(stack);
    if (cards.length < 2) return;
    const index = cards.findIndex((entry) => entry.id === card.id);
    const next = cards[(index + direction + cards.length) % cards.length];
    go(next.id);
  };

  /** An option (0–8), or SKIP: the card is done for the person without an option (with the instructions as the whole
   *  answer, when they wrote some); Undo (Z) opens it again. */
  const pick = async (k: number, instructions?: string) => {
    if (!card || !waitingCard(card) || !can || sending.current.has(card.id) || finishing || sendingComment) return;
    const note = instructions ?? (commentOpen ? comment.trim() : "");
    const o = k === SKIP ? { label: note ? tr("Instructions only") : tr("Skipped") } : card.options[k];
    if (!o) return;
    sending.current.add(card.id);
    // The next card shows at once; a refused pick brings this one back with the reason. After the last one the card
    // says the answers go to the agent. Cards whose pick is still on its way count as done, so a quick second pick
    // never jumps back to them.
    const next = nextAfter(stack, [...sending.current], card.id);
    const last = !next || next === card.id || sending.current.has(next);
    if (last) setFinishing("sending");
    go(last ? null : next);
    try {
      const undoneId = card.id;
      await api.stackPick(task.id, stack.id, undoneId, k, card.rev, { ...(note ? { note } : {}), ...(leftOut.length ? { skip: leftOut } : {}) });
      record(k === SKIP && !note ? tr("Skipped {card}", { card: undoneId }) : tr("Decided {card}: {label}", { card: undoneId, label: o.label }), async () => {
        await api.stackUndo(task.id, stack.id, undoneId);
        setFinishing(null);
        setOverview(false);
        go(undoneId);
      });
      if (last) {
        sentStack.current = stack;
        setFinishing("sent");
        // The stack leaves the chat with the server's update; the toast says where the answers went.
        flashNote(tr("All decided. Your answers go to the agent."));
      }
    } catch (e) {
      if (last) setFinishing(null);
      setAt(card.id);
      setError((e as Error).message);
    } finally {
      sending.current.delete(card.id);
    }
  };
  const undo = async () => {
    if (!card) return;
    try {
      await api.stackUndo(task.id, stack.id, card.id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  // App.tsx resolves the number keys and B. The remaining shortcuts belong to the visible card.
  const toggleComment = () => {
    if (!card || overview) return;
    if (commentOpen) closeComment();
    else setCommentOpen(true);
  };
  // Closing the field empties it (Tim, 15.12.2026): text the person can no longer see never goes with a pick.
  const closeComment = () => {
    setComment("");
    setCommentOpen(false);
    commentButton.current?.focus();
  };
  const canUndo = stack.cards.some((c) => !!undoKind(c));
  const handleUndo = () => {
    if (undoHistory.size() === 0 && card && undoKind(card)) void undo();
    else onUndo();
  };
  // Close goes off the screen at once (App.tsx patches the stack event as closed, optimistic.ts) and the call runs
  // behind; a refused close brings the stack back and says why (Tim, 15.12.2026: it waited for the round trip).
  const closeStack = async () => {
    if (finishing) return;
    const title = stack.title;
    try {
      await onClose(stack.id);
      record(tr("Closed {title}", { title }), () => api.stackClose(task.id, stack.id, true));
    } catch (e) {
      flashNote(tr("Not closed: {error}", { error: (e as Error).message }));
    }
  };
  const explainQ = card?.qa ? [...card.qa].reverse().find((q) => q.option === undefined && q.q === EXPLAIN_CARD_Q) : undefined;
  const otherQa = card?.qa?.filter((q) => !(q.option === undefined && q.q === EXPLAIN_CARD_Q));
  const requestExplain = async () => {
    if (!card || explaining === card.id) return;
    setError(null);
    setExplaining(card.id);
    try {
      await api.stackAsk(task.id, stack.id, card.id, "");
    } catch (e) {
      if (lastShown.current === card.id) setError((e as Error).message);
    } finally {
      setExplaining((id) => (id === card.id ? null : id));
    }
  };
  const toggleExplain = () => {
    if (!card || overview) return;
    if (plain) {
      setPlain(false);
      return;
    }
    setPlain(true);
    // Only a card without plain words of its own asks the agent on opening: with them, Explain just shows them (and
    // their risks), and "Ask the agent to explain more" is one click away (as on the phones). Asking every time cost a
    // turn and showed "Asking the agent to explain…" for minutes over text that was already there.
    if (!explainQ && !card.explain?.trim()) void requestExplain();
  };
  const skip = () => void pick(SKIP);
  const keys = useRef({ pick, navigate, skip, toggleComment, closeComment, commentOpen, plain: toggleExplain });
  keys.current = { pick, navigate, skip, toggleComment, closeComment, commentOpen, plain: toggleExplain };
  useExplainKey(!overview && !!card, (k) => card && k < card.options.length && setAsking(k));
  const mine = useOwns();
  useEffect(() => {
    const num = (e: Event) => {
      if (!overview && mine()) void keys.current.pick((e as CustomEvent<number>).detail - 1);
    };
    const hasVisibleDialog = () =>
      Array.from(document.querySelectorAll("[role=dialog]")).some((el) => !el.closest("[hidden]") && el.getClientRects().length > 0);
    const letters = (e: KeyboardEvent) => {
      if (overview || finishing || !mine() || !root.current?.getClientRects().length || e.defaultPrevented || e.isComposing || hasVisibleDialog()) return;
      if (modKey(e) && !(e.metaKey && e.ctrlKey)) {
        const step = stepOf(e);
        if (step && stepText(step) === STACK_INSTRUCTIONS_KEY) {
          if (inOverlay(e) || document.activeElement?.closest(".term, .xterm, iframe, webview")) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          if (!e.repeat) keys.current.toggleComment();
          return;
        }
      }
      if (isTyping(e)) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (e.key === "Escape" && keys.current.commentOpen) {
        e.preventDefault();
        e.stopImmediatePropagation();
        keys.current.closeComment();
        return;
      }
      const arrow = e.key === "ArrowRight" || e.key === "ArrowLeft";
      if (arrow && document.activeElement?.closest(".rp-tabs")) return;
      const explain = e.key.toLowerCase() === "w";
      const skipKey = e.key.toLowerCase() === "s";
      if (!explain && !arrow && !skipKey) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (skipKey) {
        if (!e.repeat) keys.current.skip();
      } else if (explain) keys.current.plain();
      else keys.current.navigate(e.key === "ArrowRight" ? 1 : -1);
    };
    window.addEventListener(DOCK_KEY, num);
    window.addEventListener("keydown", letters, true);
    return () => {
      window.removeEventListener(DOCK_KEY, num);
      window.removeEventListener("keydown", letters, true);
    };
  }, [overview, finishing]);

  return (
    <div ref={root} className="dock-card stack-card" aria-label={tr("Decision stack")}>
      <div className="stack-head">
        <span className="stack-title">{stack.title}</span>
        <span className="stack-meta">
          {pos ? tr("{n} of {of}", { n: pos.n, of: pos.of }) : ""} · {tr("{n} wait", { n: counts.waiting })}
          {counts.running ? ` · ${tr("{n} running", { n: counts.running })}` : ""}
        </span>
        {!finishing && (
          <CloseX
            className="stack-close"
            label={tr("Close decision stack")}
            tip={tr("Close without deciding the rest")}
            onClick={() => void closeStack()}
          />
        )}
      </div>
      {overview ? (
        <Overview stack={stack} onGo={(id) => (setOverview(false), go(id))} />
      ) : finishing && at === null ? (
        <div className="stack-empty stack-finishing" role="status" aria-live="polite">
          {finishing === "sending" ? (
            <Shimmer>{tr("All decided. Sending your answers to the agent…")}</Shimmer>
          ) : (
            <>
              <span className="stack-finished-mark" aria-hidden="true"><I.check /></span>
              {tr("All decided. Your answers go to the agent.")}
            </>
          )}
        </div>
      ) : !card ? (
        <div className="stack-empty">{tr("Every card is decided. The agent works on them; their state shows in the overview.")}</div>
      ) : (
        <div className="dock-body">
          <div className="stack-kicker">
            <span className="stack-id">{card.id}</span>
            {decidedView && <StateBadge c={card} />}
          </div>
          {card.state === "back" && card.note && <div className="stack-banner back">↩ {tr("Came back")}: {card.note}</div>}
          {card.changed && waitingCard(card) && <div className="stack-banner changed">↻ {tr("Changed by the agent")}{card.changed.why ? `: ${card.changed.why}` : ""}</div>}
          {blocked.length > 0 && <div className="stack-banner wait">⏸ {tr("Waits for {ids}. You can still decide it now.", { ids: blocked.join(", ") })}</div>}
          {(otherQa?.some((q) => !q.a) || (askingCard(card) && !plain)) && <div className="stack-banner asking" role="status">{tr("Waiting for the agent’s reply. You can decide the other cards now.")}</div>}
          {info && card.id !== info.card && <div className="stack-banner info">{info.text}</div>}
          {error && <div className="stack-banner error">{error}</div>}
          <Md text={card.question} className="dock-q" card />
          {card.context && (
            <div className="dock-text dock-ctx">
              <Md text={card.context} />
            </div>
          )}
          {!!card.media?.length && <MediaList paths={card.media} captions={card.captions} />}
          <LinkChips links={card.links} />
          <QuestionThread qa={otherQa} option={null} />
          {!!card.items?.length && (
            <div className="stack-items">
              {card.items.map((it, i) => {
                const href = safeHref(it.url);
                return (
                <label key={it.label + i} className="stack-item">
                  <Checkbox checked={!leftOut.includes(i)} disabled={!waitingCard(card)} onCheckedChange={(on) => setLeftOut((l) => (on === true ? l.filter((x) => x !== i) : [...l, i]))} />
                  {href ? (
                    <a href={href} target="_blank" rel="noreferrer">
                      {it.label}
                    </a>
                  ) : (
                    it.label
                  )}
                </label>
                );
              })}
            </div>
          )}
          {plain && (
            <div className="stack-plain" role="region" aria-label={tr("Explanation")}>
              {card.explain && (
                <>
                  <div className="stack-plain-h">{tr("In plain words")}</div>
                  <Md text={card.explain} />
                </>
              )}
              {explainQ?.a ? (
                <>
                  {card.explain && <div className="stack-plain-h">{tr("More from the agent")}</div>}
                  <Md text={explainQ.a} />
                  {!!explainQ.media?.length && <MediaList paths={explainQ.media} />}
                </>
              ) : explainQ || explaining === card.id ? (
                <div className="stack-plain-wait" role="status">
                  <Shimmer>{tr("Asking the agent to explain…")}</Shimmer>
                </div>
              ) : (
                <Button size="sm" variant="ghost" className="stack-plain-more" onClick={() => void requestExplain()}>
                  {tr("Ask the agent to explain more")}
                </Button>
              )}
              {!!card.risks?.length && (
                <>
                  <div className="stack-plain-h">{tr("Risks")}</div>
                  <ul>
                    {card.risks.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
          {decidedView ? (
            <div className="stack-decided">
              <div>
                {card.decision ? tr("Your answer: {label}", { label: card.decision.label }) : tr(STATE_WORD[card.state])}
                {card.decision?.note ? ` · ${card.decision.note}` : ""}
              </div>
              {card.note && <div className="stack-note">{card.note}</div>}
              {card.link && <LinkChips links={[card.link]} />}
              {undoKind(card) && (
                <Button size="sm" variant="outline" disabled={!can} onClick={() => void undo()} tip={undoKind(card) === "undo" ? tr("The card waits for you again") : tr("Asks the agent to take it back")}>
                  {undoKind(card) === "undo" ? tr("Change answer") : tr("Ask to undo")}
                </Button>
              )}
            </div>
          ) : (
            <div className="dock-opts">
              {card.options.map((o, k) => (
                <Fragment key={o.label + k}>
                <div className="dock-opt-wrap">
                  {/* design-lint: allow the same option button as the question card's (Dock.tsx), shared look in dock-opt */}
                  <button
                    type="button"
                    className={`dock-opt${k === 0 ? " first" : ""}`}
                    disabled={!can || sendingComment || !!finishing}
                    onClick={() => void pick(k)}
                    aria-keyshortcuts={ariaKeys(k < 9 && k + 1)}
                  >
                    {k < 9 && <Kbd hint>{k + 1}</Kbd>}
                    <span className="opt-text">
                      <span className="opt-label">{commentOpen && comment.trim() ? tr("{label} + instructions", { label: o.label }) : o.label}</span>
                      {o.description && <span className="opt-desc">{o.description}</span>}
                    </span>
                    {k === 0 && !/recommend/i.test(o.label) && <span className="dock-rec">{tr("Recommended")}</span>}
                  </button>
                  <ExplainBtn n={k + 1} keys what="option" label={o.label} asked={!!card.qa?.some((q) => q.option === k)} onExplain={() => setAsking((a) => (a === k ? null : k))} />
                </div>
                {asking === k && <AskField onSend={(text) => void ask(text, k)} onClose={() => setAsking(null)} />}
                <QuestionThread qa={card.qa} option={k} />
                </Fragment>
              ))}
            </div>
          )}
          {commentOpen && (
            <form className="stack-comment" onSubmit={(e) => { e.preventDefault(); void sendComment(); }}>
              <Textarea
                ref={commentBox}
                rows={2}
                value={comment}
                readOnly={sendingComment}
                autoFocus
                aria-label={tr("Custom Instructions")}
                placeholder={decidedView ? tr("Write instructions") : tr("Send instructions or pick an option to attach them")}
                onChange={(e) => setComment(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    void sendComment();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    if (comment.trim()) e.currentTarget.blur();
                    else closeComment();
                  }
                }}
              />
              <VoiceError voice={voice} />
              <div className="stack-comment-bar">
                <Button type="submit" size="sm" kbd="↵" disabled={!comment.trim() || sendingComment || dictation.working > 0}>
                  {tr("Send instructions")}
                </Button>
                {voice.recording ? <VoiceBar voice={voice} /> : <DictationState box={dictBox} />}
                {!dictation.working && <VoiceMic voice={voice} />}
              </div>
            </form>
          )}
        </div>
      )}
      <div className="stack-foot">
        {!overview && card && !finishing && (
          <>
            <Button size="sm" variant="ghost" onClick={toggleExplain} kbd="W" aria-expanded={plain} tip={tr("What it means, in plain words, and the risks")}>
              {tr("Explain")}
            </Button>
            <Button ref={commentButton} size="sm" variant="ghost" onClick={toggleComment} kbd={STACK_INSTRUCTIONS_KEY} aria-expanded={commentOpen} tip={tr("Add instructions for this decision")}>
              {tr("Custom Instructions")}
            </Button>
            {waitingCard(card) && (
              <Button size="sm" variant="ghost" onClick={skip} kbd="S" tip={tr("Done without an option; Z opens it again")}>
                {tr("Skip")}
              </Button>
            )}
            {/* Only once something on the stack was decided: before that there is nothing here to take back. */}
            {canUndo && (
              <Button size="sm" variant="ghost" onClick={handleUndo} kbd="Z" tip={tr("Undo the last action")}>
                {tr("Undo")}
              </Button>
            )}
          </>
        )}
        <Button size="sm" variant="ghost" className="stack-overview-toggle" onClick={() => setOverview((v) => !v)} kbd="B" aria-expanded={overview} tip={tr("Every card with its state")}>
          {overview ? tr("Back to the card") : tr("Overview")}
        </Button>
        {!overview && card && !finishing && (
          <div className="stack-nav">
            <Button size="sm" variant="ghost" onClick={() => navigate(-1)} kbd="←" aria-label={tr("Previous card")} tip={tr("Previous card")} />
            <Button size="sm" variant="ghost" onClick={() => navigate(1)} kbd="→" aria-label={tr("Next card")} tip={tr("Next card")} />
          </div>
        )}
      </div>
      <Dots stack={stack} current={card?.id ?? null} onGo={(id) => (setOverview(false), go(id))} />
    </div>
  );
}

/** One small square per card, in the stack's order: its state, the card on screen ringed. A click shows that card. */
function Dots({ stack, current, onGo }: { stack: StackEv; current: string | null; onGo: (id: string) => void }) {
  const tr = useT();
  return (
    <div className="stack-dots" role="group" aria-label={tr("Cards")}>
      {shownCards(stack).map((c) => (
        // design-lint: allow a tiny square per card, a whole-row button would not fit 50 of them
        <button key={c.id} type="button" className={`stack-dot ${c.state}${askingCard(c) ? " asking" : ""}${c.id === current ? " cur" : ""}`} onClick={() => onGo(c.id)} data-tip={`${c.id} · ${tr(STATE_WORD[c.state])}`} aria-label={`${c.id}: ${tr(STATE_WORD[c.state])}`} aria-current={c.id === current || undefined} />
      ))}
    </div>
  );
}

/** Every card with its state and answer: the overview (B) and, folded in the chat, the summary at the end. */
export function Overview({ stack, onGo, allowWithdrawn = false }: { stack: StackEv; onGo?: (id: string) => void; allowWithdrawn?: boolean }) {
  const tr = useT();
  return (
    <div className="stack-overview">
      <table>
        <thead>
          <tr>
            <th>{tr("State")}</th>
            <th>{tr("Card")}</th>
            <th>{tr("Answer")}</th>
          </tr>
        </thead>
        <tbody>
          {stack.cards.map((c) => {
            const clickable = !!onGo && (allowWithdrawn || c.state !== "withdrawn");
            return (
              <tr key={c.id} onClick={clickable ? () => onGo(c.id) : undefined} className={clickable ? "go" : undefined}>
                <td>
                  <StateBadge c={c} />
                </td>
                <td className="q">
                  <span className="stack-id">{c.id}</span> {c.question}
                  {c.note && <div className="stack-note">{c.note}</div>}
                </td>
                <td>
                  {c.decision?.label ?? ""}
                  {c.decision?.note && <div className="stack-note">{c.decision.note}</div>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** One card of a past decision stack, opened read-only from StackRow so every detail stays inspectable afterwards. */
function PastStackCard({ stack, card, onBack, onGo }: { stack: StackEv; card: StackCard; onBack: () => void; onGo: (id: string) => void }) {
  const tr = useT();
  const cards = stack.cards;
  const idx = cards.findIndex((c) => c.id === card.id);
  const step = (dir: -1 | 1) => {
    if (cards.length < 2 || idx < 0) return;
    onGo(cards[(idx + dir + cards.length) % cards.length].id);
  };
  const skipped = new Set(card.decision?.skip ?? []);
  return (
    <div className="stack-past">
      <div className="stack-past-nav">
        <Button size="sm" variant="ghost" onClick={onBack}>
          ← {tr("Overview")}
        </Button>
        <span className="stack-meta">{tr("{n} of {of}", { n: idx + 1, of: cards.length })}</span>
        {cards.length > 1 && (
          <div className="stack-nav">
            <Button size="sm" variant="ghost" onClick={() => step(-1)} aria-label={tr("Previous card")} tip={tr("Previous card")}>
              ←
            </Button>
            <Button size="sm" variant="ghost" onClick={() => step(1)} aria-label={tr("Next card")} tip={tr("Next card")}>
              →
            </Button>
          </div>
        )}
      </div>
      <div className="stack-past-body">
        <div className="stack-kicker">
          <span className="stack-id">{card.id}</span>
          <StateBadge c={card} />
        </div>
        <Md text={card.question} className="ask-q" />
        {card.context && <Md text={card.context} className="ask-ctx" />}
        {!!card.media?.length && <MediaList paths={card.media} captions={card.captions} />}
        <LinkChips links={card.links} />
        <QuestionThread qa={card.qa} option={null} />
        {!!card.items?.length && (
          <div className="stack-items">
            {card.items.map((it, i) => {
              const href = safeHref(it.url);
              const leftOut = skipped.has(i);
              return (
                <div key={it.label + i} className={`stack-item${leftOut ? " skipped" : ""}`}>
                  {leftOut ? <span className="past-dot" /> : <I.check />}
                  {href ? (
                    <a href={href} target="_blank" rel="noreferrer">
                      {it.label}
                    </a>
                  ) : (
                    <span>{it.label}</span>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {!!card.options.length && (
          <div className="past-opts">
            {card.options.map((o, k) => {
              const picked = card.decision?.option === k;
              return (
                <Fragment key={o.label + k}>
                  <div className={`past-opt${picked ? " picked" : ""}`}>
                    {picked ? <I.check /> : <span className="past-dot" />}
                    <span>
                      {o.label}
                      {o.description && <span className="opt-desc"> · {o.description}</span>}
                    </span>
                  </div>
                  <QuestionThread qa={card.qa} option={k} />
                </Fragment>
              );
            })}
          </div>
        )}
        {(card.decision?.option === SKIP || card.decision?.note || card.note || card.link) && (
          <div className="stack-decided">
            {card.decision?.option === SKIP && <div>{tr("Your answer: {label}", { label: card.decision.label })}</div>}
            {card.decision?.note && <div className="fold-note">{card.decision.note}</div>}
            {card.note && <div className="stack-note">{card.note}</div>}
            {card.link && <LinkChips links={[card.link]} />}
          </div>
        )}
        {(card.explain || !!card.risks?.length) && (
          <div className="stack-plain">
            {card.explain && (
              <>
                <div className="stack-plain-h">{tr("In plain words")}</div>
                <Md text={card.explain} />
              </>
            )}
            {!!card.risks?.length && (
              <>
                <div className="stack-plain-h">{tr("Risks")}</div>
                <ul>
                  {card.risks.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** The stack in the chat once it is finished or closed: one line with the counts; a click shows the overview and lets
 *  the person inspect every card in full. While cards wait, StackDock shows it at the end of the chat. */
export function StackRow({ stack }: { stack: StackEv }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = selectedId ? (stack.cards.find((c) => c.id === selectedId) ?? null) : null;
  const toggle = () => {
    setOpen((v) => {
      if (v) setSelectedId(null);
      return !v;
    });
  };
  return (
    <div className={`stack-row${open ? " open" : ""}`} data-ev={stack.id}>
      {/* design-lint: allow a whole line that opens, like the folded past cards */}
      <button type="button" className="stack-row-line" onClick={toggle} aria-expanded={open} data-tip={open ? tr("Fold the card") : tr("Show the whole card")}>
        <span className="card-icon">
          <I.listView />
        </span>
        <span className="stack-row-title">
          {tr("Decisions")} · {stack.title}
        </span>
        <span className="stack-row-counts">{stack.closed ? `${stackLine(stack)} · ${stack.closed}` : stackLine(stack)}</span>
        <span className={`chev${open ? " open" : ""}`}>
          <I.chevron />
        </span>
      </button>
      {open && (selected ? <PastStackCard stack={stack} card={selected} onBack={() => setSelectedId(null)} onGo={(id) => setSelectedId(id)} /> : <Overview stack={stack} onGo={(id) => setSelectedId(id)} allowWithdrawn />)}
    </div>
  );
}
