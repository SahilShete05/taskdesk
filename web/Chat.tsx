import { Camera } from "./Camera.tsx";
// The conversation of one task, laid out like Claude Code desktop.
import { expression } from "./botface.ts";
import { ariaKeys } from "./keys.ts";
import { botTitleText } from "./botface.ts";
import { ChatGraph, useChatGraph } from "./BotGoal.tsx";
import { botAlertOf, BotFace, followBotPointer, stopBotPointer } from "./BotFace.tsx";
import { deferSend, keptKey, RefChips, useAttachments } from "./Attach.tsx";
import { dropRef, goneRefs, imageRef, insertRef, refParts, splitAttachments } from "./imagerefs.ts";
import { DictationState, HoldBar, useDictationBox, useHoldMark, useVoice, VoiceBar, VoiceError, VoiceHead, VoiceLive, VoiceMic, VOICE_CANCEL, VOICE_RETRY, isVoiceCancelKey, isVoiceRetryKey } from "./Voice.tsx";
import { around, dictate, takeWorking, type Dictated } from "./voicetext.ts";
import { cancelableVoice, retryableVoice, type Recording } from "./voice.ts";
import { Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { newMarkIndex, readSeen, saveSeen, seenNow } from "./newmark.ts";
import { workingText } from "./working.ts";
import { automationSummary, errorSummary } from "../shared/items/originsummary.ts";
import { canResume, TaskActions } from "./optimistic.ts";
import {
  api,
  nowLine,
  type ChatEvent,
  type VoiceMeta,
  type Command,
  type GitInfo,
  type Link,
  type RemindFrom,
  type RewindPreview,
  type Task,
  isViewOnly,
} from "./api.ts";
import { remindAtOf } from "./when.ts";
import { pickName, splitPicks, type PickedShown } from "./picker.ts";
import { ArtifactCards, artifactsIn, isArtifact, PICK_NOTE_EVENT, PICKED_EVENT, type PickedDetail, type PickNoteDetail } from "./Artifact.tsx";
import { SHOT_EVENT, type ShotDetail } from "./shot.ts";
import { I } from "./icons.tsx";
import { Badge, Button, Chip, Dialog, IconButton, Kbd, Select } from "./ui.tsx";
import { ChatSkeleton } from "./skeletons.tsx";
import { Button as UiButton } from "./components/ui/button.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./components/ui/collapsible.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./components/ui/dropdown-menu.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { ChatComposer } from "./ChatComposer.tsx";
import { Input } from "./components/ui/input.tsx";
import { record } from "./undo.ts";
import { isServerMode } from "./mode.ts";
import { WidgetCard } from "./Widget.tsx";
import { widgetVersions } from "./widget.ts";
import { appPage, linkChoice, openExternal, openLink, openLinkAs, previewLink, safeHref } from "./links.ts";
import { LinkChoicePopup } from "./LinkChoice.tsx";
import { Lightbox, isVideo, mediaSrc } from "./Lightbox.tsx";
import { useModels } from "./Models.tsx";
import { providerOf } from "./provideraccount.ts";
import { creditBalance, isCreditOffer, limitOffers } from "./defaultModel.ts";
import { Md, ago, duration, kTok, tildify } from "./md.tsx";
import { MacCmd, NotRun, SiteLoginRequests } from "./Mac.tsx";
import { HANDOVER_EVENT, handoverShown, proposalShown } from "./takeover.ts";
import { stickToEnd } from "./stickend.ts";
import { NewMessagesPill, useChatScroll } from "./ChatScroll.tsx";
import { answeredBy, authorOf, canDo, getMe, isMine, isMultiplayer, myId, nameOrYou, onlyText, personName, type OwnerAction } from "./team.ts";
import { Avatar } from "./Team.tsx";
import { askIsOpen, letGoOfBox, cardAnswers, cardFolded, foldLineText, NO_FOLD, openCardOf, sentAfterCard, type CardFold, dockOf, doneAnswers, replyArchiveOf, answeredBelow, wantsText, type CardAnswer, type DoneAnswer } from "./dock.ts";
import { archiveKey } from "./view.ts";
import { DOCK_KEY, FoldedOpenCard, OpenCards } from "./Dock.tsx";
import { closeAnswered } from "./approval.ts";
import { ChatFind } from "./ChatFind.tsx";
import { showPlan } from "./plan.ts";
import { StepStrip } from "./Steps.tsx";
import { ModelTrigger } from "./ModelPicker.tsx";
import { OPEN_FIND } from "./find.ts";
import { FolderRefPicker } from "./FolderRef.tsx";
import { atTrigger, insertFolder } from "./folderrefs.ts";
import { QUICK_EMOJI, reactionChips, toggleReaction, type Reaction } from "./reactions.ts";
import { getLang, serverText, uiLocale, translate, useT, useTN, whenAt } from "./i18n.ts";
import { citedEvent, repliesTo, splitCite } from "./cite.ts";
import { SLASH_RUN, SlashMenu, type SlashRunDetail } from "./SlashMenu.tsx";
import { isAgentCommand, matchSlash, slashAction, slashList, slashQuery, type Slash } from "./slash.ts";
import { DROP_QUOTE, QUOTE_MSG, QUOTE_SELECTION, excerptOf, excerptOfEvent, sourceOf, splitQuote, whoOf, withQuote, type Quote } from "./quote.ts";

/** Tooltip for an owner-only button: its own text, or (a teammate's task) who may use it. */
const tipFor = (task: Task, action: OwnerAction, tip: string) => (canDo(task, action) ? tip : onlyText(task, action));

import { foldItems, toItems, turnFilesOf, type ChatItem, type Ev, type Item } from "./chatitems.ts";
import { filesChangedLabel, foldLabel, type ChatSteps } from "./turnfold.ts";
import { ToolGroup } from "./ToolSteps.tsx";
import type { Action as NoticeAction } from "../shared/contracts/chatitem.gen.ts";
import { noteText, partText, type NoteIcon } from "./noteitem.ts";
import { activityItem, type ActIcon } from "./activityitem.ts";
import { stepNote } from "./stepnote.ts";
import { FIRST_PAINT, MORE, countFor, firstId, grownInFront, liveCount, moreCount, openCount, rowOf, wantsMore } from "./chatwindow.ts";
import { useOlder } from "./eventstore.ts";
import { cachedRows, newRowCache, type RowCache } from "./chatrows.ts";
import { useHasStream, useStream } from "./streamstore.ts";
import { StackRow } from "./Stack.tsx";
import { QuestionThread } from "./CardQA.tsx";
import { EmbeddedChat, owns, useOwns } from "./chatowner.ts";

/** An "Explain" click as a short message: only what it asks about, not the whole instruction to the agent. */
function explainText(text: string): string {
  const m = /"([^"]+)"/.exec(text);
  return m ? translate(getLang(), "Explain “{text}”", { text: m[1] }) : translate(getLang(), "Explain");
}

const itemKey = (it: ChatItem) => (it.type === "event" ? it.ev.id : it.id);
/** Kinds of rows an older copy may stand in for (cachedRows): they show only their own event. */
const REUSABLE = new Set(["assistant", "user", "status", "activity", "compact", "slash", "error", "orchestrator"]);

/** The question card a command run belongs to. */
export type CardRef = { askId: string; index: number };

/** The last run of each command on a card (by index); undefined = not run yet. */
export function cardRuns(
  events: ChatEvent[],
  ask: Ev<"ask">,
): (Ev<"command"> | undefined)[] {
  const runs: (Ev<"command"> | undefined)[] = ask.commands.map(() => undefined);
  for (const e of events)
    if (
      e.kind === "command" &&
      e.askId === ask.id &&
      e.index !== undefined &&
      e.index < runs.length
    )
      runs[e.index] = e;
  return runs;
}

/** A compaction of the session (server/runner.ts): the row Claude Code shows for /compact and for compacting by
 *  itself. Closed it is one line with the sizes; a click shows the summary the agent keeps from now on (the row comes
 *  with the boundary, so a first version of it has no summary yet). */
function CompactRow({ ev }: { ev: Ev<"compact"> }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  // The server's item (web/stepnote.ts); an event it sent before it had one gets it here.
  const it = ev.labelKey ? ev : { ...ev, ...stepNote(ev) };
  const sizes = it.sizeKey ? <span className="trow-sum">{tr(it.sizeKey, it.sizeVars)}</span> : null;
  const name = <span className="trow-name">{tr(it.labelKey ?? "Auto-compacted", it.labelVars)}</span>;
  if (!ev.summary) return <div className="trow compact"><div className="trow-line">{name}{sizes}</div></div>;
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="trow compact">
      <CollapsibleTrigger className="trow-line" data-tip={open ? tr("Hide the summary") : tr("Show the summary the agent keeps")}>
        {name}
        {sizes}
        <span className={open ? "chev down" : "chev"}>
          <I.chevron />
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="trow-detail">
          <div className="compact-summary">
            <Md text={ev.summary} />
          </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

const MEDIA_RE = /\.(mp4|webm|mov|png|jpe?g|gif|webp)$/i;

/** Media of a card: the `media` paths plus file:// links that point to a video or image. */
export function mediaOf(ev: { media?: string[]; links: Link[] }): string[] {
  const fromLinks = ev.links
    .filter((l) => l.url.startsWith("file://") && MEDIA_RE.test(l.url))
    .map((l) => decodeURIComponent(l.url.slice("file://".length)));
  return [...new Set([...(ev.media ?? []), ...fromLinks])];
}

/** A video or image got its size: the chat scrolls down again, so the card's links and actions stay in view. */
const mediaLoaded = () => window.dispatchEvent(new Event("taskdesk:media"));

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The body with each "[image #n]" of an attached image as a chip (its thumbnail and label; a click opens it). An image
 *  that is an element picked in the local browser (`picks`) reads as that element: its name next to the screenshot. */
// The pick icon of icons.tsx as markup (the chips are HTML inside Md): an element, not an image, at a glance.
const PICK_SVG = '<svg class="pick-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3H5a2 2 0 0 0-2 2v4M3 13v2M13 3h2M19 3a2 2 0 0 1 2 2v2M3 19a2 2 0 0 0 2 2h4"/><path d="M12 12l3.6 9 1.4-3.9 3.9-1.4z"/></svg>';

function withRefChips(body: string, refs: Map<number, string>, picks: Map<number, PickedShown> = new Map()) {
  if (!refs.size) return body;
  return refParts(body)
    .map((p) => {
      if (typeof p === "string") return p;
      const f = refs.get(p.n);
      if (!f) return `[image #${p.n}]`;
      const pick = picks.get(p.n);
      if (pick) {
        const tip = esc(`${translate(getLang(), "Element from the local browser: {selector}", { selector: pick.selector || pick.what })}${pick.source ? ` · ${pick.source}` : ""} · ${translate(getLang(), "Click to see it")}`);
        return `<span class="img-ref pick-ref" data-n="${p.n}" data-tip="${tip}">${PICK_SVG}${esc(pickName(pick.selector || pick.what))}</span>`;
      }
      return `<span class="img-ref" data-n="${p.n}" data-tip="${esc(translate(getLang(), "Open image #{n}", { n: p.n }))}"><img src="${mediaSrc(f)}" alt="">${esc(translate(getLang(), "image #{n}", { n: p.n }))}</span>`;
    })
    .join("");
}

/** A quoted earlier message (quote.ts): whose and its first lines, with a bar on the left, like WhatsApp's reply.
 *  `source` is the quoted message's whole text: its attached images show as a thumbnail on the right, and each
 *  "[image #n]" of the excerpt reads "Image n" with an image icon instead of the raw label. */
export function QuoteBlock({ quote, source, onClick, onRemove }: { quote: Quote; source?: string; onClick?: () => void; onRemove?: () => void }) {
  const tr = useT();
  const who = quote.who === "the agent's message" ? tr("Agent") : quote.who === "my message" ? tr("You") : quote.who.replace(/'s message$/, "");
  const { files, refs } = splitAttachments(source ?? "");
  const images = files.filter((f) => /\.(png|jpe?g|gif|webp)$/i.test(f));
  const parts = refParts(quote.excerpt);
  // The thumbnail: the first image the excerpt names, else the message's first image.
  const named = parts.flatMap((p) => (typeof p === "string" ? [] : [refs.get(p.n)])).find((f): f is string => !!f && images.includes(f));
  const thumb = named ?? images[0];
  const inner = (
    <>
      <span className="quote-who">{who}</span>
      <span className="quote-text">
        {parts.map((p, i) =>
          typeof p === "string" ? (
            p
          ) : (
            <span key={i} className="quote-img">
              <I.image size={13} />
              {tr("Image {n}", { n: p.n })}
            </span>
          ),
        )}
      </span>
    </>
  );
  return (
    <div className={`msg-quote${onRemove ? " in-composer" : ""}`}>
      {onClick ? (
        <button type="button" className="quote-main" onClick={onClick} data-tip={tr("Show this message")}>
          {inner}
        </button>
      ) : (
        <div className="quote-main">{inner}</div>
      )}
      {thumb && (
        <span className="quote-thumb">
          <img src={mediaSrc(thumb)} alt="" />
          {images.length > 1 && <span className="quote-more">+{images.length - 1}</span>}
        </span>
      )}
      {onRemove && (
        <IconButton size="sm" className="quote-x" onClick={onRemove} tip={tr("Remove the quote · esc")} label={tr("Remove the quote")}>
          <I.close />
        </IconButton>
      )}
    </div>
  );
}

/** Above an agent message (cite.ts): the part of the task it is about, and the person message it answers as a quote
 *  that jumps to it. */
function AgentCites({ ev, events, onJump }: { ev: ChatEvent & { text: string }; events: ChatEvent[]; onJump: (id: string) => void }) {
  const { on, quote } = splitCite(ev.text);
  if (!on && !quote) return null;
  const at = events.findIndex((e) => e.id === ev.id);
  const src = quote ? citedEvent(events as (ChatEvent & { text?: string })[], quote, at < 0 ? events.length : at) : undefined;
  const mine = src && src.kind === "user" && (!src.person || src.person === myId());
  const shown = quote && (src ? { ...quote, who: mine ? "my message" : `${personName((src as { person?: string }).person ?? "")}'s message` } : quote);
  return (
    <div className="agent-cites">
      {on && (
        <div className="msg-on">
          <span className="cite-curve" aria-hidden="true" />
          {on}
        </div>
      )}
      {shown && (
        <div className="agent-quote">
          <span className="cite-curve" aria-hidden="true" />
          <QuoteBlock quote={shown} onClick={src ? () => onJump(src.id) : undefined} />
        </div>
      )}
    </div>
  );
}

/** The elements a message picked in the local browser: one row each (its image number, the element, where it is written). */
function PickedList({ picks }: { picks: PickedShown[] }) {
  const tr = useT();
  return (
    <div className="msg-picks">
      {picks.map((p, i) => (
        <div key={i} className="msg-pick" data-tip={[p.selector, p.url].filter(Boolean).join(" · ")}>
          <I.pick />
          {p.n > 0 && <span className="msg-pick-n">{tr("image #{n}", { n: p.n })}</span>}
          <span className="msg-pick-what">{p.what}</span>
          {p.source && <code className="msg-pick-src">{p.source}</code>}
        </div>
      ))}
    </div>
  );
}

/** The person's message: the text, then attached images and videos as previews, other files as names. */
function UserMsg({ text, author, label, voice, onVoiceRetry, onVoiceCancel, children, onQuote, quoteSource }: { text: string; author?: string; label?: string; voice?: VoiceMeta; onVoiceRetry?: () => Promise<unknown>; onVoiceCancel?: () => Promise<unknown>; children?: ReactNode; onQuote?: (q: Quote) => void; quoteSource?: (q: Quote) => string | undefined }) {
  useT(); // re-render on a language change (the image chips' texts)
  const { body: withPicks, files, refs } = splitAttachments(text);
  // Elements picked in the local browser (picker.ts): a short list under the text, never the block the agent reads.
  const { body: whole, picks } = splitPicks(withPicks);
  // A reply to an earlier message (quote.ts): the quote shows as a block above the text; a click jumps to that message.
  const { quote, body: rest } = splitQuote(whole);
  const body = quote ? rest.trim() : whole;
  // Picked elements named in the text show there as element chips; their screenshots then need no tile or row below.
  const inText = new Set(refParts(body).flatMap((p) => (typeof p === "string" ? [] : [p.n])));
  const pickByN = new Map(picks.filter((p) => p.n > 0 && inText.has(p.n) && refs.has(p.n)).map((p) => [p.n, p] as const));
  const shots = new Set([...pickByN.keys()].map((n) => refs.get(n)!));
  const listed = picks.filter((p) => !pickByN.has(p.n));
  const media = files.filter((f) => /\.(png|jpe?g|gif|webp|mp4|webm|mov)$/i.test(f) && !shots.has(f));
  const [shot, setShot] = useState<{ path: string; from: DOMRect } | null>(null);
  // A click on a chip in the text opens its image like a click on its tile (an element's screenshot opens by itself).
  const openRef = (e: React.MouseEvent<HTMLDivElement>) => {
    const chip = (e.target as HTMLElement).closest<HTMLElement>(".img-ref");
    const f = chip && refs.get(Number(chip.dataset.n));
    if (!f) return;
    if (shots.has(f)) return setShot({ path: f, from: chip.getBoundingClientRect() });
    const i = media.indexOf(f);
    if (i < 0) return;
    (e.currentTarget.parentElement?.querySelectorAll<HTMLElement>(".media-tiles > .media-tile")[i])?.click();
  };
  const other = files.filter((f) => !media.includes(f) && !shots.has(f));
  // A teammate's message is a bubble too, on the left with a small name on top (mine stay on the right).
  const fromOther = !!author && author !== myId();
  // Dictated text sent before it was ready (voicetext.ts): a plain message, "Transcribing…" until the text is there.
  // While it is written down it looks like a voice message (mic, wave, "Transcribing…", lines where the text comes);
  // then it is a plain message.
  const dictated = !!voice?.asText;
  const asVoice = !!voice && (!dictated || voice.state === "pending");
  return (
    <div className={`msg-user${asVoice && voice ? ` voice ${voice.state}` : ""}${dictated ? " dictated" : ""}${fromOther ? " other" : ""}`}>
      {fromOther && !label && (
        <div className="msg-author">
          <Avatar person={author} size={14} /> {personName(author)}
        </div>
      )}
      {label && (
        <div className="msg-author">{label}</div>
      )}
      {voice && (!dictated || voice.state !== "done") && <VoiceHead voice={voice} onRetry={onVoiceRetry} onCancel={onVoiceCancel} dictated={dictated && !asVoice} />}
      {quote && <QuoteBlock quote={quote} source={quoteSource?.(quote)} onClick={onQuote ? () => onQuote(quote) : undefined} />}
      {body && (
        <div className="msg-body" onClick={openRef}>
          <Md text={withRefChips(body, refs, pickByN)} />
        </div>
      )}
      {voice?.state === "pending" && (
        <div className="voice-skel" aria-hidden="true">
          <i style={{ width: `${Math.min(92, 40 + voice.seconds * 4)}%` }} />
          {voice.seconds > 6 && <i style={{ width: `${Math.min(70, 25 + voice.seconds * 2)}%` }} />}
        </div>
      )}
      {listed.length > 0 && <PickedList picks={listed} />}
      {media.length > 0 && <MediaList paths={media} tiles picked={listed.length > 0} />}
      {shot && <Lightbox paths={[shot.path]} start={0} from={shot.from} onClose={() => setShot(null)} />}
      {other.map((f) => (
        <div key={f} className="msg-file" title={f}>
          {f.split("/").pop()}
        </div>
      ))}
      {children}
    </div>
  );
}

/** A preview image downscaled in high quality to the size it shows at (Chrome's own downscale of a big screenshot
 *  into a card is soft). The full file stays for the lightbox. */
function SharpImg({ src, alt, onOpen }: { src: string; alt: string; onOpen: (from: DOMRect) => void }) {
  const tr = useT();
  const ref = useRef<HTMLImageElement>(null);
  const [shown, setShown] = useState(src);
  const done = useRef(0);
  useEffect(() => {
    const img = ref.current;
    if (!img) return;
    let url = "";
    let gone = false;
    const sharpen = async () => {
      const full = new Image();
      full.src = src;
      await full.decode().catch(() => {});
      const w = Math.round(img.clientWidth * (window.devicePixelRatio || 1));
      // Only when the browser would shrink it a lot, and again only when the card got wider.
      if (gone || !full.naturalWidth || w < 40 || full.naturalWidth < w * 1.3 || w <= done.current) return;
      try {
        const h = Math.round((full.naturalHeight * w) / full.naturalWidth);
        const bmp = await createImageBitmap(full, { resizeWidth: w, resizeHeight: h, resizeQuality: "high" });
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        c.getContext("2d")?.drawImage(bmp, 0, 0);
        bmp.close();
        const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
        if (!blob || gone) return;
        if (url) URL.revokeObjectURL(url);
        url = URL.createObjectURL(blob);
        done.current = w;
        setShown(url);
      } catch {
        // no createImageBitmap resize: the browser's own downscale stays
      }
    };
    const ro = new ResizeObserver(() => void sharpen());
    ro.observe(img);
    return () => {
      gone = true;
      ro.disconnect();
      if (url) URL.revokeObjectURL(url);
    };
  }, [src]);
  return (
    <button type="button" className="media-thumb" onClick={(e) => onOpen((e.currentTarget.querySelector("img") ?? e.currentTarget).getBoundingClientRect())} data-tip={tr("Open full size")} aria-label={tr("Open {name} full size", { name: alt })}>
      <img ref={ref} src={shown} alt={alt} onLoad={mediaLoaded} draggable={false} />
      <span className="media-expand" aria-hidden="true">
        <I.expand />
      </span>
    </button>
  );
}

/** `tiles`: the person's own attachments, a row of small previews (like the composer's) instead of full-width ones.
 * `picked`: the message has elements from the local browser; their screenshots (element-<n>.png) show whole, not cut. */
/** `captions`: a caption per file instead of its name (a decision stack card's "Before" / "After"); with two or more
 *  they stand side by side where there is room. */
export function MediaList({ paths, tiles, picked, captions }: { paths: string[]; tiles?: boolean; picked?: boolean; captions?: string[] }) {
  const tr = useT();
  const [open, setOpen] = useState<number | null>(null);
  const [from, setFrom] = useState<DOMRect | null>(null);
  if (!paths.length) return null;
  if (tiles)
    return (
      <div className="media-tiles">
        {paths.map((p, i) => {
          const name = p.split("/").pop() ?? p;
          return isVideo(p) ? (
            <video key={p} className="media-tile" src={mediaSrc(p)} controls preload="metadata" playsInline onLoadedMetadata={mediaLoaded} />
          ) : (
            <button
              type="button"
              key={p}
              className={picked && /(^|-)element-\d+\.png$/.test(name) ? "media-tile picked" : "media-tile"}
              onClick={(e) => {
                setFrom(e.currentTarget.getBoundingClientRect());
                setOpen(i);
              }}
              data-tip={name}
              aria-label={tr("Open {name} full size", { name })}
            >
              <img src={mediaSrc(p)} alt={name} onLoad={mediaLoaded} draggable={false} />
            </button>
          );
        })}
        {open !== null && <Lightbox paths={paths} start={open} from={from} onClose={() => setOpen(null)} />}
      </div>
    );
  const captioned = !!captions?.some((c) => c?.trim());
  return (
    <div className={captioned && paths.length > 1 ? "media compare" : "media"}>
      {paths.map((p, i) => {
        const src = mediaSrc(p);
        const name = p.split("/").slice(-2).join("/");
        const caption = captions?.[i]?.trim();
        return (
          <figure key={p} className="media-item">
            {isVideo(p) ? (
              <video
                src={src}
                controls
                preload="metadata"
                playsInline
                onLoadedMetadata={mediaLoaded}
              />
            ) : (
              <SharpImg
                src={src}
                alt={name}
                onOpen={(r) => {
                  setFrom(r);
                  setOpen(i);
                }}
              />
            )}
            {caption ? (
              <figcaption className="media-caption" title={p}>
                {caption}
              </figcaption>
            ) : (
              <figcaption title={p}>{name}</figcaption>
            )}
          </figure>
        );
      })}
      {open !== null && <Lightbox paths={paths} start={open} from={from} onClose={() => setOpen(null)} />}
    </div>
  );
}

export function LinkChips({ links: all }: { links: Link[] }) {
  const tr = useT();
  // Artifacts get their own card above; unsafe URL schemes (javascript:, data:, …) are dropped.
  const links = all.flatMap((l) => {
    const url = safeHref(l.url);
    return url && !isArtifact(url) ? [{ label: l.label, url }] : [];
  });
  if (!links.length) return null;
  // A page of Taskdesk itself (#/settings/connectors, #/todos, …): opens here in the app. As a web link it went to a new
  // window or the server browser, where nothing opened.
  const own = links.filter((l) => appPage(l.url));
  if (own.length) {
    const rest = links.filter((l) => !appPage(l.url));
    return (
      <>
        <div className="links">
          {own.map((l) => (
            <a key={l.url + l.label} href={l.url} className="linkchip" title={l.url}>
              <I.globe />
              <span className="lc-label">{l.label}</span>
            </a>
          ))}
        </div>
        {rest.length > 0 && <LinkChips links={rest} />}
      </>
    );
  }
  // Server mode: a click asks where to open the link (the server browser, the browser on this device or, in the
  // desktop app, the preview), unless the person told it to remember. ⌥-click or a right click always asks.
  if (isServerMode()) return <ChoiceChips links={links} />;
  return (
    <div className="links" data-tip={tr("All links of this chat · L")}>
      {links.map((l) => (
        <a
          key={l.url + l.label}
          href={l.url}
          target="_blank"
          rel="noreferrer"
          className="linkchip"
          title={l.url}
        >
          <I.globe />
          {l.label}
          <I.external />
        </a>
      ))}
    </div>
  );
}

function ChoiceChips({ links }: { links: Link[] }) {
  const tr = useT();
  const [pick, setPick] = useState<{ link: Link; rect: DOMRect } | null>(null);
  const ask = (link: Link, el: HTMLElement) => setPick({ link, rect: el.getBoundingClientRect() });
  return (
    <div className="links">
      {links.map((l) => (
        <a
          key={l.url + l.label}
          href={l.url}
          target="_blank"
          rel="noreferrer"
          data-here=""
          className="linkchip"
          data-tip={`${l.url} · ${tr("⌥-click: choose again")}`}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey) return; // opens on this device, as before
            e.preventDefault();
            if (!e.altKey && previewLink(l)) return; // desktop app: a tailnet or localhost page opens next to the chat
            const how = linkChoice();
            if (how && !e.altKey) openLinkAs(l.url, how);
            else ask(l, e.currentTarget);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            ask(l, e.currentTarget);
          }}
        >
          <I.globe />
          <span className="lc-label">{l.label}</span>
          <I.external />
        </a>
      ))}
      {pick && <LinkChoicePopup link={pick.link} rect={pick.rect} onClose={() => setPick(null)} />}
    </div>
  );
}

/** Several options or next steps at once: a box next to each; ⇧1–9 ticks one, ⇧↵ sends them (newest card only). */
export const PICK_TOGGLE = "taskdesk:pick-toggle";
export const PICK_SEND = "taskdesk:pick-send";
/** `offset`: how many numbered rows come before the first tickable one (the commands of a question card). */
export function usePicks(keys: boolean, onSend: (picked: number[]) => void, offset = 0) {
  const [picked, setPicked] = useState<number[]>([]);
  const mine = useOwns();
  const toggle = useCallback((i: number) => setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i].sort((a, b) => a - b))), []);
  const send = useCallback(() => {
    setPicked((p) => {
      if (p.length) onSend(p);
      return [];
    });
  }, [onSend]);
  useEffect(() => {
    if (!keys) return;
    const t = (e: Event) => {
      const i = (e as CustomEvent<number>).detail - offset;
      if (i >= 0 && mine()) toggle(i);
    };
    const go = () => mine() && send();
    window.addEventListener(PICK_TOGGLE, t);
    window.addEventListener(PICK_SEND, go);
    return () => {
      window.removeEventListener(PICK_TOGGLE, t);
      window.removeEventListener(PICK_SEND, go);
    };
  }, [keys, toggle, send, offset]);
  return { picked, toggle, send, clear: () => setPicked([]) };
}

/** One answer for several picked options: each option's reply as a list. */
export function combineReplies(replies: string[]): string {
  return replies.length === 1 ? replies[0] : `I pick several of the options:\n${replies.map((r) => `- ${r}`).join("\n")}`;
}

/** The tick box next to an option or a next step. Its name says which one it ticks (`label`): a screen reader moves
 *  from box to box and would otherwise hear the same sentence at each. */
export function PickBox({ on, n, keys, label, onToggle }: { on: boolean; n: number; keys: boolean; label: string; onToggle: () => void }) {
  const tr = useT();
  return (
    <Checkbox
      className={`opt-pick ${on ? "on" : ""}`}
      checked={on}
      onCheckedChange={onToggle}
      data-tip={`${tr("Pick several, then send them together")}${keys && n <= 9 ? ` · ⇧${n}` : ""}`}
      aria-label={tr("Pick “{label}”", { label })}
    />
  );
}

/** "?" next to an option or a next step: opens the field for a question on it (CardQA.tsx); the agent answers inside
 *  the card, nothing is picked and the card keeps its buttons. ⌥1–9 on the newest card (App.tsx sends EXPLAIN with
 *  the index). */
export const EXPLAIN = "taskdesk:explain";
export function useExplainKey(keys: boolean, onExplain: (i: number) => void) {
  const mine = useOwns();
  useEffect(() => {
    if (!keys) return;
    const f = (e: Event) => mine() && onExplain((e as CustomEvent<number>).detail);
    window.addEventListener(EXPLAIN, f);
    return () => window.removeEventListener(EXPLAIN, f);
  }, [keys, onExplain]);
}

/** `label` names the option or step in the button's accessible name, like the tick box next to it (PickBox). */
export function ExplainBtn({ n, keys, what, label, asked, onExplain }: { n: number; keys: boolean; what: "option" | "next step"; label: string; asked: boolean; onExplain: () => void }) {
  const tr = useT();
  const tip = `${asked ? tr("Ask again. The answers show under it") : what === "option" ? tr("Ask about this option before you decide. Nothing is picked") : tr("Ask about this next step before you decide. Nothing is picked")}${keys && n <= 9 ? ` · ⌥${n}` : ""}`;
  return (
    <IconButton className={`opt-explain${asked ? " asked" : ""}`} onClick={onExplain} tip={tip} label={what === "option" ? tr("Ask about the option “{label}”", { label }) : tr("Ask about the next step “{label}”", { label })}>
      <I.question />
    </IconButton>
  );
}

export function PicksBar({ count, keys, onSend, onClear, what }: { count: number; keys: boolean; onSend: () => void; onClear: () => void; what: string }) {
  const tr = useT();
  if (!count) return null;
  const sends = what === "options" ? tr("Sends the {n} picked options together", { n: count }) : what === "next steps" ? tr("Sends the {n} picked next steps together", { n: count }) : `Sends the ${count} picked ${what} together`;
  return (
    <div className="picks-bar">
      <Button variant="primary" size="sm" onClick={onSend} tip={`${sends}${keys ? " · ⇧↵" : ""}`} kbd={keys ? "⇧↵" : undefined}>
        {tr("Send {n} together", { n: count })}
      </Button>
      <Button size="sm" onClick={onClear} tip={tr("Untick all")}>
        {tr("Clear")}
      </Button>
    </div>
  );
}

/** What a past card was answered with, in one line: the picked option(s) and the note, or the written answer. */
function AnsweredWith({ ev, answer }: { ev: Ev<"ask">; answer?: CardAnswer }) {
  const tr = useT();
  if (ev.closed) return <div className="fold-answer muted">{tr("No longer needed")} · {serverText(ev.closed)}</div>;
  if (ev.approval?.done)
    return (
      <div className="fold-answer">
        <span className="fold-pick">
          <I.check /> {tr("Approved with your passkey")}
        </span>
      </div>
    );
  // The orchestrator answered it in the person's place: they never saw it (#1218).
  if (ev.byOrchestrator) return <div className="fold-answer muted">{tr("Answered by Taskdesk")}</div>;
  if (!answer) return null;
  const picked = answer.picked.flatMap((i) => (ev.options[i] ? [{ o: ev.options[i], i }] : []));
  // Like Claude's: each picked option as a row with its letter, label, description and a check.
  if (picked.length)
    return (
      <div className="fold-picked">
        {picked.map(({ o, i }) => (
          <div key={i} className="fold-opt">
            <span className="fold-letter">{String.fromCharCode(65 + (i % 26))}</span>
            <span className="opt-text">
              <span className="opt-label">{o.label}</span>
              {o.description && <span className="opt-desc">{o.description}</span>}
            </span>
            <I.check />
          </div>
        ))}
        {answer.note && <div className="fold-note">{answer.note}</div>}
      </div>
    );
  // A written answer stays a message of its own, right below the card.
  return <div className="fold-answer muted">{tr("You replied below")}</div>;
}

/** A question card that is no longer open (answered or closed): it stays in the chat, folded to the question and what
 *  the person answered (option, note or written answer); a click shows the whole card with its options. */
export function AskCard({
  ev,
  task,
  by,
  runs = [],
  answer,
}: {
  ev: Ev<"ask">;
  task: Task;
  /** Multiplayer: who answered it. */
  by?: string;
  /** The last run of each command (from cardRuns). */
  runs?: (Ev<"command"> | undefined)[];
  /** How the person answered it (cardAnswers). */
  answer?: CardAnswer;
}) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const ran = runs.filter((r) => r?.exitCode === 0).length;
  // Answered (a written answer, an option) while some of its commands never ran: say so, it is not done.
  const notRun = ev.answered && !ev.closed ? ev.commands.filter((_, i) => !runs[i] && !ev.mac?.[i]).length : 0;
  if (!open)
    return (
      <Collapsible open={false} onOpenChange={setOpen} className="card ask faded folded">
        <CollapsibleTrigger className="fold-head" data-tip={tr("Show the whole card")}>
          <span className="card-icon">
            <I.question />
          </span>
          <span className="fold-q">{ev.question}</span>
          {!ev.closed && by && <span className="card-by">{tr("Answered by {name}", { name: nameOrYou(by) })}</span>}
          {notRun > 0 && <Badge tone="warn" size="sm" className="not-run">{notRun === 1 && ev.commands.length === 1 ? tr("Command not run") : tr("{n} of {count} commands not run", { n: notRun, count: ev.commands.length })}</Badge>}
          <span className="chev">
            <I.chevron />
          </span>
        </CollapsibleTrigger>
        <AnsweredWith ev={ev} answer={answer} />
      </Collapsible>
    );
  return (
    <Collapsible open onOpenChange={setOpen} className="card ask faded unfolded">
      <CollapsibleTrigger className="card-head fold-toggle" data-tip={tr("Fold the card")}>
        <span className="card-icon">
          <I.question />
        </span>
        {ev.closed ? tr("No longer needed") : tr("Asked you")}
        {!ev.closed && by && <span className="card-by">{tr("Answered by {name}", { name: nameOrYou(by) })}</span>}
        <span className="chev open">
          <I.chevron />
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent asChild>
      <div className="card-body">
      <Md text={ev.question} className="ask-q" />
      {ev.closed && <div className="ask-closed">{serverText(ev.closed)}</div>}
      {ev.context && <Md text={ev.context} className="ask-ctx" />}
      <QuestionThread qa={ev.qa} option={null} />
      {ev.options.some((o) => o.kind !== "remind") && (
        <div className="past-opts">
          {ev.options.map((o, i) =>
            o.kind === "remind" ? null : (
              <Fragment key={o.label + i}>
                <div className={`past-opt${answer?.picked.includes(i) ? " picked" : ""}`}>
                  {answer?.picked.includes(i) ? <I.check /> : <span className="past-dot" />}
                  <span>{o.label}</span>
                </div>
                <QuestionThread qa={ev.qa} option={i} />
              </Fragment>
            ),
          )}
        </div>
      )}
      {!!ev.more?.length &&
        ev.more.map((pg, pi) => (
          <div key={pg.question + pi} className="past-opts">
            <Md text={pg.question} className="ask-q" />
            {pg.options
              .filter((o) => o.kind !== "remind")
              .map((o, oi) => (
                <div key={o.label + oi} className="past-opt">
                  <span className="past-dot" />
                  <span>{o.label}</span>
                </div>
              ))}
          </div>
        ))}
      {ev.byOrchestrator && <AnsweredWith ev={ev} />}
      {answer && !ev.closed && (answer.picked.length ? answer.note && <div className="fold-answer flush"><span className="fold-note">{answer.note}</span></div> : <AnsweredWith ev={ev} answer={answer} />)}
      {ev.commands.length > 0 && (
        <div className="cmds">
          {ev.commands.length > 1 && (
            <div className="cmds-head">{tr("{n} of {count} ran", { n: ran, count: ev.commands.length })}</div>
          )}
          {ev.commands.map((c, i) => {
            const run = runs[i];
            const ok = run?.exitCode === 0;
            if (c.where === "mac")
              return (
                <MacCmd
                  key={c.command + i}
                  c={c}
                  run={run}
                  state={ev.mac?.[i]}
                  n={null}
                  live={false}
                  can={canDo(task, "command")}
                  tip=""
                  onRun={() => {}}
                  cardButtons={ev.proposal?.kind === "mac"}
                  notRun={notRun > 0}
                />
              );
            return (
              <div className={`cmd${run ? (ok ? " ok" : " failed") : ""}`} key={c.command + i}>
                <div className="cmd-label">
                  {c.label}
                  {c.secret && <Badge>{tr("secret")}</Badge>}
                  {notRun > 0 && !run && <NotRun />}
                  {run && (
                    <span
                      className={`cmd-state ${ok ? "ok" : "failed"}`}
                      data-tip={tr("Last run: exit code {code}", { code: run.exitCode ?? "null" })}
                    >
                      {ok ? <I.check /> : <I.close />} {tr("exit {code}", { code: run.exitCode ?? "" })}
                    </span>
                  )}
                </div>
                <div className="cmd-box">
                  <code>{c.command}</code>
                  <IconButton onClick={() => navigator.clipboard.writeText(c.command)} tip={tr("Copy")} label={tr("Copy the command")}>
                    <I.copy />
                  </IconButton>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <MediaList paths={mediaOf(ev)} />
      <ArtifactCards items={artifactsIn(ev.links, ev.question, ev.context)} />
      <LinkChips links={ev.links} />
      </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** The first sentence of a summary as plain text, for a one-line preview. */
export function headline(md: string): string {
  const line = md.split("\n").map((l) => l.replace(/^[#>*\-\s]+/, "").replace(/[*_`]|\[([^\]]*)\]\([^)]*\)/g, "$1").trim()).find(Boolean) ?? "";
  const m = /^(.+?[.!?])(\s|$)/.exec(line);
  return m ? m[1] : line;
}

/** A done card that is no longer open (a reply came after it, a step was picked): it stays in the chat, folded to the
 *  summary's first sentence and the picked step(s) with the person's note; a click shows the whole card. */
export function DoneCard({ ev, answer }: { ev: Ev<"done">; answer?: DoneAnswer }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const steps = ev.nextSteps ?? [];
  const todos = ev.todos ?? [];
  const openTodos = todos.filter((t) => !t.done).length;
  const picked = ev.chosenMany?.length ? ev.chosenMany : ev.chosen !== undefined ? [ev.chosen] : [];
  const chosenAll = picked.map((i) => steps[i]).filter(Boolean);
  if (!open)
    return (
      <Collapsible open={false} onOpenChange={setOpen} className="card done faded folded" data-ev={ev.id}>
        <CollapsibleTrigger className="fold-head" data-tip={tr("Show the whole card")}>
          <span className="card-icon ok">
            <I.check />
          </span>
          <span className="fold-q">{headline(ev.summary) || tr("Done")}</span>
          <span className="chev">
            <I.chevron />
          </span>
        </CollapsibleTrigger>
        {(chosenAll.length > 0 || openTodos > 0) && (
          <div className="fold-answer">
            {chosenAll.length > 0 && (
              <span className="fold-pick">
                <I.check /> {chosenAll.map((c) => (c.kind === "new" ? tr("{label} (new chat)", { label: c.label }) : c.label)).join(" · ")}
              </span>
            )}
            {answer?.note && <span className="fold-note">{answer.note}</span>}
            {!chosenAll.length && openTodos > 0 && <span className="fold-note">{openTodos === 1 ? tr("1 to-do open") : tr("{n} to-dos open", { n: openTodos })}</span>}
          </div>
        )}
      </Collapsible>
    );
  return (
    <Collapsible open onOpenChange={setOpen} className="card done faded unfolded" data-ev={ev.id}>
      <CollapsibleTrigger className="card-head fold-toggle" data-tip={tr("Fold the card")}>
        <span className="card-icon ok">
          <I.check />
        </span>
        {tr("Done")}
        <span className="chev open">
          <I.chevron />
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent asChild>
      <div className="card-body">
      <Md text={ev.summary} />
      <MediaList paths={mediaOf(ev)} />
      <ArtifactCards items={artifactsIn(ev.links, ev.summary)} />
      {todos.length > 0 && (
        <div className="todos">
          <div className="next-head">
            {tr("Your to-dos")}{openTodos ? ` · ${tr("{n} open", { n: openTodos })}` : ` · ${tr("all done")}`}
          </div>
          {todos.map((t, i) => (
            <div key={t.text + i} className={`todo ${t.done ? "done" : ""}`}>
              <span className="todo-box" role="img" aria-label={t.done ? tr("Done") : tr("Open")}>{t.done && <I.check />}</span>
              <span className="todo-text">{t.text}</span>
            </div>
          ))}
        </div>
      )}
      <QuestionThread qa={ev.qa} option={null} />
      {steps.length > 0 && (
        <div className="past-opts">
          <div className="next-head">{tr("Next steps")}</div>
          {/* The steps as they were offered, not clickable; the picked one(s) ticked (as AskCard's options). */}
          {steps.map((c, i) => (
            <Fragment key={c.label + i}>
              <div className={`past-opt${picked.includes(i) ? " picked" : ""}`}>
                {picked.includes(i) ? <I.check /> : <span className="past-dot" />}
                <span>
                  {c.label}
                  {c.kind === "new" && <span className="past-kind"> · {tr("new chat")}</span>}
                  {c.kind === "remind" && <span className="past-kind"> · {tr("reminder")}</span>}
                </span>
              </div>
              <QuestionThread qa={ev.qa} option={i} />
            </Fragment>
          ))}
        </div>
      )}
      {answer?.note && (
        <div className="fold-answer flush">
          <span className="fold-note">{answer.note}</span>
        </div>
      )}
      <LinkChips links={ev.links} />
      </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** The tooltip of an agent's remind button: when, and what happens then. */
export function remindTip(at: string, reply?: string): string {
  const until = remindAtOf(at);
  if (until === null) return translate(getLang(), "This time has passed: pick another one in Remind me");
  return reply?.trim() ? translate(getLang(), "Puts this chat in Later until {when}; then the agent goes on by itself", { when: whenAt(until) }) : translate(getLang(), "Puts this chat in Later until {when}; then it comes back to Needs you", { when: whenAt(until) });
}

/** The time of an agent's remind button, with a bell. `bare`: inside a next step's kind tag. */
export function RemindTag({ at, bare }: { at: string; bare?: boolean }) {
  const tr = useT();
  const until = remindAtOf(at);
  const body = (
    <>
      <I.bell /> {until === null ? tr("Passed") : whenAt(until)}
    </>
  );
  return bare ? body : <span className="step-kind kind-remind">{body}</span>;
}

/** The icon of each name the server gives an activity row (web/activityitem.ts ActIcon). */
const ACT_ICON: Record<ActIcon, () => ReactNode> = {
  globe: I.globe,
  visual: I.artifact,
  split: I.split,
  kept: I.keep,
  merge: I.merge,
  closed: I.closeCard,
  account: I.account,
  model: I.cpu,
  server: I.server,
  repeat: I.repeat,
  bell: I.bell,
  bellOff: I.bellOff,
  archive: I.archive,
  unarchive: I.unarchive,
  message: I.message,
  stop: I.stop,
  play: I.play,
  pencil: I.pencil,
  lock: I.lock,
  bug: I.bug,
  copy: I.copy,
  import: I.download,
  clock: I.clock,
  priority: () => <span className="prio-zap" aria-hidden="true"><I.zap /></span>,
};

/** "14:05" today, else "21 Nov, 14:05". */
function actTime(at: number): string {
  const d = new Date(at);
  const t = d.toLocaleTimeString(uiLocale(), { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? t : `${d.toLocaleDateString(uiLocale(), { day: "numeric", month: "short" })}, ${t}`;
}

/** Something done to the task without a message (a split, a merge, a reminder, …): one quiet line, icon + text + time. */
/** A page the agent opened (`ui` open_artifact / open_browser): title, address, where it opened, Open again. */
function PageCard({ ev }: { ev: Ev<"activity"> }) {
  const tr = useT();
  const [copied, setCopied] = useState(false);
  const url = safeHref(ev.url) ?? "";
  let host = url || ev.url || "";
  try {
    host = new URL(url).host || host;
  } catch {}
  const open = () => {
    if (!url) return;
    if (ev.where === "browser" && isServerMode()) openLinkAs(url, "server");
    else if (!previewLink({ label: ev.label ?? "", url })) openLink(url);
  };
  return (
    <div className="pgc-card">
      <span className="pgc-ico"><I.globe /></span>
      <span className="pgc-main">
        <span className="pgc-title">{ev.label || host}</span>
        <span className="pgc-sub">
          {ev.where === "browser" ? tr("{host}, opened in the browser", { host }) : tr("{host}, opened in the local browser", { host })} · {actTime(ev.at)}
        </span>
      </span>
      {url && (
        <Button size="sm" onClick={open}>
          {tr("Open")}
        </Button>
      )}
      <span className="pgc-more">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label={tr("More")}>
              <I.more />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onSelect={() => void navigator.clipboard.writeText(url || ev.url || "").then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>
              <I.copy /> {tr("Copy link")}
            </DropdownMenuItem>
            {url && (
              <DropdownMenuItem onSelect={() => void openExternal(url, "noreferrer")}>
                <I.external /> {tr("Open in a new tab")}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {copied && <span className="pgc-copied">{tr("Copied")}</span>}
      </span>
    </div>
  );
}

/** True when the measured element overflows its single-line box horizontally; re-checks on resize while folded (`enabled`). */
function useLineOverflow(dep: string, enabled: boolean): [(el: HTMLElement | null) => void, boolean] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (!enabled || !el) return;
    const check = () => {
      if (!el.isConnected || el.clientWidth === 0) return;
      setOver(el.scrollWidth > el.clientWidth + 1);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el, dep, enabled]);
  return [setEl, over];
}

function ActivityRow({ ev, onOpenTask, taskId, events }: { ev: Ev<"activity">; onOpenTask?: (id: string) => boolean | void; taskId: string; events?: ChatEvent[] }) {
  const tr = useT();
  if (ev.act === "page" && ev.url) return <PageCard ev={ev} />;
  if (ev.act === "widget" && ev.html) return <WidgetCard id={ev.id} taskId={taskId} title={ev.title ?? tr("Visual")} html={ev.html} folded={ev.folded} aspect={ev.aspect} at={ev.at} versions={widgetVersions(events ?? [], ev.title ?? "Visual")} url={ev.url} />;
  return <ActivityLine ev={ev} onOpenTask={onOpenTask} />;
}

function ActivityLine({ ev, onOpenTask }: { ev: Ev<"activity">; onOpenTask?: (id: string) => boolean | void }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  // The server's item (web/activityitem.ts); an event it sent before it had one gets it here.
  const it = ev.icon ? ev : { ...ev, ...activityItem(ev) };
  const Icon = it.icon && Object.hasOwn(ACT_ICON, it.icon) ? ACT_ICON[it.icon] : I.clock;
  const t = (k: string, v?: Record<string, string>) => tr(k, v);
  const text = it.labelKey ? partText({ key: it.labelKey, vars: it.labelVars, subs: it.labelSubs }, t) : serverText(ev.text);
  const who = it.whoKey ? tr(it.whoKey, it.whoVars) : ev.who && serverText(ev.who);
  const [textRef, over] = useLineOverflow(`${text}|${who ?? ""}|${ev.ref?.title ?? ""}`, !open);
  const expandable = over || open;
  const content = (
    <>
      <span className="act-ico" aria-hidden><Icon /></span>
      <span className="act-text" ref={textRef}>
        {text}
        {ev.ref && (
          <>
            {" "}
            <UiButton type="button" variant="link" size="sm" className="act-link" data-tip={tr("Open this chat")} onClick={() => onOpenTask?.(ev.ref!.id)}>
              {serverText(ev.ref.title)}
            </UiButton>
          </>
        )}
        {who && <span className="act-who"> {who}</span>}
        <time className="act-time" dateTime={new Date(ev.at).toISOString()} title={new Date(ev.at).toLocaleString(uiLocale())}>
          {actTime(ev.at)}
        </time>
      </span>
    </>
  );
  if (!expandable) {
    return (
      <div className="act-row" data-act={ev.act}>
        {content}
      </div>
    );
  }
  if (ev.ref) {
    return (
      <Collapsible open={open} onOpenChange={setOpen} className={`act-row expandable${open ? " open" : ""}`} data-act={ev.act}>
        {content}
        <CollapsibleTrigger className="act-more" aria-label={tr(open ? "Hide details" : "Show details")}>
          <span className="chev" aria-hidden><I.chevron /></span>
        </CollapsibleTrigger>
      </Collapsible>
    );
  }
  return (
    <Collapsible open={open} onOpenChange={setOpen} className={`act-row expandable${open ? " open" : ""}`} data-act={ev.act}>
      <CollapsibleTrigger className="act-trigger">
        {content}
        <span className="chev" aria-hidden><I.chevron /></span>
      </CollapsibleTrigger>
    </Collapsible>
  );
}

/** A finished turn as one line, "Worked for 2m 3s" (web/turnfold.ts): its steps and the texts before its answer,
 *  shown again on a click. When `turn.foldId` is set (loaded via `?folded=1`), the hidden steps are fetched on demand. */
function TurnFold({ turn, taskId, setupSession, children }: { turn: Extract<ChatItem, { type: "turn" }>; taskId: string; setupSession?: boolean; children: (items: Item[]) => ReactNode }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState<Item[] | null>(null);
  const [loading, setLoading] = useState(false);
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next && turn.foldId && !turn.items.length && loaded === null && !loading) {
      setLoading(true);
      void api.eventsFold(taskId, turn.foldId).then(
        (evs) => { setLoaded(toItems(evs, { setupSession })); setLoading(false); },
        () => { setLoaded([]); setLoading(false); },
      );
    }
  };
  const inner = turn.items.length ? turn.items : (loaded ?? []);
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className={`tgroup turn-fold ${open ? "open" : ""}`}>
      <CollapsibleTrigger className="tgroup-line">
        <span>{foldLabel(turn, tr)}</span>
        <span className="chev">
          <I.chevron />
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="tgroup-body turn-fold-body">
        {open && (loading ? <div className="tstep-running td-shimmer-text">{tr("Loading…")}</div> : children(inner))}
      </CollapsibleContent>
    </Collapsible>
  );
}

const NOTE_ICON: Record<NoteIcon, () => ReactNode> = {
  info: I.info, retry: I.refresh, warn: I.warn, danger: I.warn, computer: I.laptop, folder: I.folder, rewind: I.rewind, lock: I.lock, clock: I.clock, fork: I.fork, plug: I.plug,
};

const AGENT_NOTE_RE = /^\[A note from the agent of the task "([^"]+)"[^\]]*\]\n?/;

function agentSenderTitle(text: string, fallback: string): string {
  const m = AGENT_NOTE_RE.exec(text);
  return m?.[1] || fallback;
}

function AutomationRow({ ev, jobName, onOpenSchedule }: { ev: Ev<"user">; jobName?: string; onOpenSchedule?: () => void }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const firstLine = automationSummary(ev.text) || ev.text;
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="origin-auto" data-ev={ev.id}>
      <div className="origin-auto-head">
        <span className="origin-auto-badge">{tr("Automation")}</span>
        {jobName && <span>{jobName}</span>}
        {onOpenSchedule && (
          <UiButton type="button" variant="link" size="sm" className="origin-link" onClick={onOpenSchedule}>
            {tr("Open schedule")}
          </UiButton>
        )}
      </div>
      <CollapsibleTrigger className="origin-auto-trigger">
        <span className="origin-auto-sum">{firstLine}</span>
        <span className="chev"><I.chevron /></span>
      </CollapsibleTrigger>
      <CollapsibleContent className="origin-auto-body">
        <Md text={ev.text} />
      </CollapsibleContent>
    </Collapsible>
  );
}

function AgentSentRow({ ev, taskTitle }: { ev: Ev<"user">; taskTitle: string }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const body = ev.text.replace(AGENT_NOTE_RE, "").trim() || ev.text;
  return (
    <Collapsible open={open} onOpenChange={setOpen} className={`origin-agent${open ? " open" : ""}`} data-ev={ev.id}>
      <CollapsibleTrigger className="origin-agent-trigger">
        <span className="note-ico" aria-hidden><I.bot /></span>
        <span className="origin-agent-label">{tr("Received a message from {title}", { title: taskTitle })}</span>
        <span className="chev"><I.chevron /></span>
      </CollapsibleTrigger>
      <CollapsibleContent className="origin-agent-body">
        <Md text={body} />
      </CollapsibleContent>
    </Collapsible>
  );
}

function noticeActionLabel(key: NoticeAction["key"], tr: ReturnType<typeof useT>): string {
  switch (key) {
    case "retry": return tr("Send again");
    case "switchAccount": return tr("Switch account");
    case "signIn": return tr("Sign in");
    case "move": return tr("Move task");
    case "prioritize": return tr("Prioritize");
  }
}

/** Taskdesk's own line in the chat (web/noteitem.ts): a status line, an error, or the message Taskdesk sent the agent
 *  in the person's place. Always strictly one line when folded; if shortened (e.g. a verbose error) or clipped by the
 *  viewport, a chevron lets the person expand the full text. */
function NoteRow({ ev, canAct = false, onAction }: { ev: Ev<"status"> | Ev<"error"> | Ev<"user">; canAct?: boolean; onAction?: (a: NoticeAction) => void }) {
  const tr = useT();
  const [acted, setActed] = useState(false);
  const [open, setOpen] = useState(false);
  const fallback = ev.kind === "user" ? { icon: "retry" as const, tone: "info" as const } : ev.kind === "error" ? { icon: "danger" as const, tone: "danger" as const } : { icon: "info" as const, tone: "info" as const };
  const tone = ev.tone ?? fallback.tone;
  const Icon = NOTE_ICON[ev.icon ?? fallback.icon] ?? I.info;
  const raw = ev.labelKey ? noteText(ev, (k, v) => tr(k, v)) : serverText(ev.text);
  const fullText = ev.kind === "user" ? raw.split("\n")[0] : raw;
  const foldedText = ev.kind === "error" && !ev.labelKey ? errorSummary(fullText) || fullText : fullText.split("\n")[0];
  const hasDetail = foldedText !== fullText;
  const [textRef, over] = useLineOverflow(foldedText, !open);
  const expandable = hasDetail || over || open;
  const action = ev.item?.type === "notice" ? ev.item.action : undefined;
  const showAction = !!(action && canAct && !acted && onAction);
  const lineText = open && !hasDetail ? fullText : foldedText;
  return (
    <Collapsible open={open} onOpenChange={setOpen} disabled={!expandable} className={`note-row ${tone}${showAction ? " has-action" : ""}${expandable ? " expandable" : ""}${open ? " open" : ""}`} role={tone === "danger" ? "alert" : undefined} data-ev={ev.id}>
      <div className="note-head">
        {expandable ? (
          <CollapsibleTrigger className="note-trigger">
            <span className="note-ico" aria-hidden>
              <Icon />
            </span>
            <span className="note-text" ref={textRef}>{lineText}</span>
            <span className="chev" aria-hidden><I.chevron /></span>
          </CollapsibleTrigger>
        ) : (
          <span className="note-main">
            <span className="note-ico" aria-hidden>
              <Icon />
            </span>
            <span className="note-text" ref={textRef}>{lineText}</span>
          </span>
        )}
        {showAction && action && onAction && (
          <Button
            variant="outline"
            size="sm"
            className="note-action"
            onClick={() => {
              setActed(true);
              onAction(action);
            }}
          >
            {noticeActionLabel(action.key, tr)}
          </Button>
        )}
      </div>
      {hasDetail && (
        <CollapsibleContent className="note-detail">
          {fullText}
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}

// --- Copy, rewind, fork, cancel (like Claude Code desktop) -------------------------------------------------------------

const flashNote = (text: string) => window.dispatchEvent(new CustomEvent("taskdesk:flash", { detail: text }));

/** The smiley of a message's hover bar: a small row of quick emoji; a click toggles my reaction (reactions.ts). */
function ReactPicker({ onPick, small }: { onPick: (emoji: string) => void; small?: boolean }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  return (
    <span className="react-pick-wrap">
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <IconButton size="sm" className={`msg-act${small ? " react-add" : ""}${open ? " on" : ""}`} tip={tr("Add a reaction")} label={tr("Add a reaction")}>
            <I.react />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align={small ? "start" : "end"} className="react-pick" aria-label={tr("Add a reaction")}>
          {QUICK_EMOJI.map((e) => (
            <DropdownMenuItem key={e} className="react-pick-item" aria-label={tr("React with {emoji}", { emoji: e })} onSelect={() => onPick(e)}>
              {e}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

/** The reactions under a message: one chip per emoji with its count (a click toggles mine) and a smiley to add one. */
/** My reactions on their way to the server, per message: shown at once on top of the message's own (toggleReaction is
 *  idempotent, so the server's update meeting them changes nothing). */
let pendingReacts: Record<string, { emoji: string; on: boolean }[]> = {};
const reactListeners = new Set<() => void>();
function setPendingReact(eventId: string, emoji: string, on: boolean): () => void {
  const item = { emoji, on };
  pendingReacts = { ...pendingReacts, [eventId]: [...(pendingReacts[eventId] ?? []).filter((x) => x.emoji !== emoji), item] };
  reactListeners.forEach((f) => f());
  return () => {
    const rest = (pendingReacts[eventId] ?? []).filter((x) => x !== item);
    pendingReacts = { ...pendingReacts, [eventId]: rest };
    reactListeners.forEach((f) => f());
  };
}
const subscribeReacts = (f: () => void) => (reactListeners.add(f), () => void reactListeners.delete(f));
/** A message's reactions with my pending ones applied. */
function useShownReactions(ev: ChatEvent): Reaction[] | undefined {
  const pending = useSyncExternalStore(subscribeReacts, () => pendingReacts[ev.id]);
  if (!pending?.length) return ev.reactions;
  const who = isMultiplayer() ? myId() ?? undefined : undefined;
  return pending.reduce<Reaction[]>((list, p, i) => toggleReaction(list, { emoji: p.emoji, by: "person", ...(who ? { who } : {}) }, p.on, i), ev.reactions ?? []);
}

function ReactionChips({ ev, can, onToggle }: { ev: ChatEvent; can: boolean; onToggle: (emoji: string, on: boolean) => void }) {
  const tr = useT();
  const shown = useShownReactions(ev);
  const chips = reactionChips(shown, isMultiplayer() ? myId() ?? undefined : undefined);
  if (!chips.length) return null;
  return (
    <div className="react-chips">
      {chips.map((c) => {
        const who = [c.mine ? tr("You") : "", c.agent ? tr("the agent") : "", c.count - (c.mine ? 1 : 0) - (c.agent ? 1 : 0) > 0 ? tr("{n} more", { n: c.count - (c.mine ? 1 : 0) - (c.agent ? 1 : 0) }) : ""].filter(Boolean).join(", ");
        return (
          <Chip key={c.emoji} on={c.mine} className={`react-chip${c.mine ? " mine" : ""}`} disabled={!can} data-tip={tr("{who} reacted with {emoji}", { who: `${who.charAt(0).toUpperCase()}${who.slice(1)}`, emoji: c.emoji })} aria-label={tr("{who} reacted with {emoji}", { who: `${who.charAt(0).toUpperCase()}${who.slice(1)}`, emoji: c.emoji })} onClick={() => onToggle(c.emoji, !c.mine)}>
            <span className="react-emoji">{c.emoji}</span>
            <span className="react-n">{c.count}</span>
          </Chip>
        );
      })}
      {can && <ReactPicker small onPick={(e) => onToggle(e, !chips.some((c) => c.emoji === e && c.mine))} />}
    </div>
  );
}

/** Markdown as words to read: code blocks and links' addresses drop out, marks go. */
const speakable = (md: string) =>
  md.replace(/```[\s\S]*?```/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_#>|~]/g, "").replace(/\s+/g, " ").trim();

/** Reads a message aloud with the system voice; a second click stops it. */
function SpeakBtn({ text }: { text: string }) {
  const tr = useT();
  const [on, setOn] = useState(false);
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  return (
    <IconButton
      size="sm"
      className={`msg-act${on ? " on" : ""}`}
      on={on}
      label={on ? tr("Stop reading") : tr("Read aloud")}
      onClick={() => {
        speechSynthesis.cancel();
        if (on) return setOn(false);
        const u = new SpeechSynthesisUtterance(speakable(text));
        u.onend = u.onerror = () => setOn(false);
        setOn(true);
        speechSynthesis.speak(u);
      }}
    >
      <I.speak />
    </IconButton>
  );
}

/** Copies text; the icon turns into a check for a moment. */
export function CopyBtn({ text, tip = "Copy" }: { text: string; tip?: string }) {
  const tr = useT();
  const [done, setDone] = useState(false);
  return (
    <IconButton
      size="sm"
      className="msg-act"
      tip={done ? tr("Copied") : tr(tip)}
      label={tr(tip)}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(
          () => {
            setDone(true);
            setTimeout(() => setDone(false), 1200);
          },
          () => flashNote(tr("Could not copy")),
        );
      }}
    >
      {done ? <I.check /> : <I.copy />}
    </IconButton>
  );
}

type UserEv = Ev<"user">;
const isPersonMsg = (e: ChatEvent): e is UserEv => e.kind === "user" && e.by === "person" && !e.hidden;
/** A message I can rewind to: Claude Code uses its uuid checkpoint; other engines rewind the conversation and restore the code from Taskdesk's git snapshot (server/gitsnap.ts). */
export const canRewind = (task: Task, e: ChatEvent): e is UserEv =>
  isPersonMsg(e) && !e.hidden && !e.queued && !e.local && isMine(task) &&
  (!!e.uuid || (!!task.provider && task.provider !== "claude") || (!!e.codexPosition?.turnId && e.codexPosition.threadId === task.sessionId));

/** The text of a person's message without the attachment list. */
const bodyOf = (text: string) => splitPicks(splitAttachments(text).body).body || text;
const short = (text: string, n = 70) => {
  const one = bodyOf(text).replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

const CHOICES = [
  // i18n-ignore: translated where shown (RewindDialog)
  { key: "1", code: true, conversation: true, label: "Restore code and conversation", tip: "Undo the file changes and go back in the chat" },
  // i18n-ignore
  { key: "2", code: false, conversation: true, label: "Restore conversation only", tip: "Go back in the chat; keep the files as they are now" },
  // i18n-ignore
  { key: "3", code: true, conversation: false, label: "Restore code only", tip: "Undo the file changes; keep the chat" },
] as const;

/**
 * Rewind: pick one of my messages (↑ ↓ ↵), then what to restore (1 2 3). After a conversation rewind the message goes
 * back into the reply box, to change and send again.
 */
function RewindDialog({ task, events, start, onClose, onRestored }: {
  task: Task;
  events: ChatEvent[];
  start: string | null;
  onClose: () => void;
  onRestored: (text: string, conversation: boolean) => void;
}) {
  const tr = useT();
  const tn = useTN();
  const list = useMemo(() => events.filter((e) => canRewind(task, e)).reverse(), [events, task]);
  const [picked, setPicked] = useState<string | null>(start);
  const [cursor, setCursor] = useState(0);
  const [preview, setPreview] = useState<RewindPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ev = picked ? list.find((e) => e.id === picked) : undefined;

  useEffect(() => {
    if (!picked) return;
    setPreview(null);
    setError(null);
    let current = true; // ignore the answer for a message that is no longer picked
    api.rewindPreview(task.id, picked).then(
      (p) => current && setPreview(p),
      (e: Error) => current && setError(e.message),
    );
    return () => {
      current = false;
    };
  }, [picked, task.id]);

  const allowed = (c: (typeof CHOICES)[number]) =>
    !!preview && (!c.code || preview.files.canRewind) && (!c.conversation || preview.conversation.ok);

  const run = async (c: (typeof CHOICES)[number]) => {
    if (!picked || busy || !allowed(c)) return;
    setBusy(true);
    try {
      const r = await api.rewind(task.id, picked, { code: c.code, conversation: c.conversation });
      onRestored(r.text, c.conversation);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  // Keys of this dialog only: the app's shortcuts (E, A, 1–9) must not fire under it.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      if (picked && !start) setPicked(null);
      else onClose();
      return;
    }
    if (!picked) {
      if (e.key === "ArrowDown" || e.key === "j") setCursor((c) => Math.min(list.length - 1, c + 1));
      else if (e.key === "ArrowUp" || e.key === "k") setCursor((c) => Math.max(0, c - 1));
      else if (e.key === "Enter" && list[cursor]) setPicked(list[cursor].id);
      else return;
      e.preventDefault();
      return;
    }
    const c = CHOICES.find((x) => x.key === e.key);
    if (c) {
      e.preventDefault();
      void run(c);
    }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);

  const files = preview?.files;
  const filesText = !preview
    ? tr("Checking the files…")
    : files?.canRewind
      ? files.filesChanged?.length
        ? files.filesChanged.length === 1
          ? tr("1 file changed since then")
          : tr("{n} files changed since then", { n: files.filesChanged.length })
        : tr("No file changes since then")
      : tr("Code: {error}", { error: files?.error ?? tr("cannot restore") });

  return (
    <Dialog className="rewind" aria-label={tr("Rewind")} onClose={() => !busy && onClose()}>
        <h2>{tr("Rewind")}</h2>
        {!picked ? (
          <>
            <p className="dialog-lede">{tn("Go back to before one of your messages. {updown} to choose, {enter} to pick, {esc} to close.", { updown: <><Kbd>↑</Kbd> <Kbd>↓</Kbd></>, enter: <Kbd>↵</Kbd>, esc: <Kbd>esc</Kbd> })}</p>
            {list.length === 0 ? (
              <p className="rw-empty">{tr("No message to rewind to yet. Messages sent before this update, and messages the agent has not read yet, cannot be rewound.")}</p>
            ) : (
              <div className="rw-list">
                {list.map((m, i) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`rw-row${i === cursor ? " on" : ""}`}
                    onMouseEnter={() => setCursor(i)}
                    onClick={() => setPicked(m.id)}
                  >
                    <span className="rw-text">{short(m.text, 110)}</span>
                    <span className="rw-time">{new Date(m.at).toLocaleTimeString(uiLocale(), { hour: "2-digit", minute: "2-digit" })}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            <p className="dialog-lede">{tr("To before “{text}”", { text: ev ? short(ev.text) : tr("this message") })}</p>
            <div className="rw-facts">
              <div>
                {filesText}
                {files?.canRewind && !!files.filesChanged?.length && (
                  <span className="diffstat">
                    <span className="add">+{files.insertions ?? 0}</span>
                    <span className="del">−{files.deletions ?? 0}</span>
                  </span>
                )}
              </div>
              {files?.canRewind && !!files.filesChanged?.length && (
                <ul className="rw-files">
                  {files.filesChanged.slice(0, 8).map((f) => (
                    <li key={f} title={f}>{tildify(f)}</li>
                  ))}
                  {files.filesChanged.length > 8 && <li>{tr("and {n} more", { n: files.filesChanged.length - 8 })}</li>}
                </ul>
              )}
              {preview && (
                <div>
                  {preview.conversation.ok
                    ? preview.conversation.later === 1
                      ? tr("1 later item leave the chat")
                      : tr("{n} later items leave the chat", { n: preview.conversation.later })
                    : tr("Conversation: {error}", { error: preview.conversation.error ?? tr("cannot rewind") })}
                </div>
              )}
            </div>
            <div className="rw-choices">
              {CHOICES.map((c) => (
                <Button
                  key={c.key}
                  className="rw-choice"
                  disabled={busy || !allowed(c)}
                  tip={tr(c.tip)}
                  onClick={() => void run(c)}
                  aria-keyshortcuts={ariaKeys(c.key)}
                >
                  <Kbd hint>{c.key}</Kbd> {tr(c.label)}
                </Button>
              ))}
            </div>
            {task.busy && <p className="rw-note">{tr("The agent is working: rewind stops it first.")}</p>}
          </>
        )}
        {error && <div className="note danger">{error}</div>}
        <div className="rw-foot">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy} kbd="esc">
            {tr("Cancel")}
          </Button>
        </div>
    </Dialog>
  );
}

/** The Working line's clock, ticking once a second in here only: in Chat's own state it redrew the whole chat every
 *  second while the agent worked. Takes a fresh time when a turn starts (or changes), so the first frames do not count
 *  from a stale one ("Mulling it over -9s"). */
function Ticking({ on, turn, children }: { on: boolean; turn?: number; children: (now: number) => ReactNode }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on, turn]);
  return <>{children(now)}</>;
}

/** The actions a chat row calls (`stable` in Chat): the row may be drawn earlier, the call goes to the newest. */
type RowActions = {
  editQueued: (ev: Extract<ChatEvent, { kind: "user" }>) => void;
  cancelQueued: (eventId: string) => void;
  /** `reply`: the id of the message that carries the quote (`sourceOf`). */
  jumpToQuote: (q: Quote, reply: string) => void;
  react: (eventId: string, emoji: string, on: boolean) => void;
  scrollToEvent: (id: string, mark?: boolean) => boolean;
  sendNow: (eventId: string) => void;
  startQuote: (ev: Ev<"user"> | Ev<"assistant">) => void;
  fork: (eventId: string) => Promise<unknown>;
  runBlock?: (command: string) => void;
  onCommand: (c: Command, card?: CardRef) => void;
  onRetryUnsent?: (eventId: string) => void;
  discardVoice: (eventId: string) => void;
  onArchive: () => void;
  onOpenTask?: (id: string) => boolean | void;
  onOpenDiff?: (path: string) => void;
};

/** Only show rejected accounts this person can actually sign in again. The server checks ownership too. */
function SignInAgain({ account, open }: { account?: string | null; open?: (id: string) => boolean | void }) {
  const tr = useT();
  const [accounts, setAccounts] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void api.teamAccounts().then((all) => {
      if (!live) return;
      const eligible = all.filter((a) => (a.owner === myId() || getMe().admin) && (a.expired || !a.hasToken || a.state === "rejected"));
      setAccounts(eligible.some((a) => a.id === account) ? eligible.filter((a) => a.id === account) : eligible);
    }, () => {});
    return () => { live = false; };
  }, [account]);
  return accounts.map((a) => <Button key={a.id} disabled={busy} onClick={() => {
    setBusy(true);
    void api.accountRelogin(a.id).then(({ taskId }) => open?.(taskId)).catch((err: Error) => flashNote(err.message)).finally(() => setBusy(false));
  }} tip={tr("Start automatic sign-in")}>{tr("Sign in again")} · {a.name}</Button>);
}

export function Chat(props: {
  task: Task;
  events: ChatEvent[] | undefined;
  /** The chat's load failed and it has no events yet: the error with Try again instead of placeholders (#1322). */
  loadError?: string;
  onRetryLoad?: () => void;
  /** Loads the next older page of a chat loaded in part (App.tsx loadOlder); `all`: every page. */
  onOlder?: (all?: boolean) => Promise<void>;
  setupSession?: boolean;
  /** "Steps in the chat" (web/turnfold.ts): fold finished turns, show all steps or hide steps. */
  stepsMode?: ChatSteps;
  info: GitInfo | null;
  panelOpen: boolean;
  composerRef: React.RefObject<HTMLTextAreaElement | null>;
  composing: boolean;
  onOpenComposer: () => void;
  onCloseComposer: () => void;
  /** A new card opened while the reply box was empty: close it and give the keys back to the shortcuts (#1140). */
  onLetGoComposer?: () => void;
  /** `full`: the text with its files, once their uploads end (the message shows `text` at once). */
  onReply: (
    text: string,
    mode: "wait" | "continue",
    askId?: string,
    full?: () => Promise<string>,
  ) => Promise<void>;
  /** A voice message: shows at once, sent in the background; the service transcribes it (`text`: the typed part). */
  /** Send while dictated text is still being written down (voicetext.ts): it goes with the typed text once ready. */
  onDictated: (take: Dictated, text: string, mode: "wait" | "continue", askId?: string, full?: () => Promise<string>) => void;
  /** `card`: the question card the command is on (none: a shell block's Run in a message). */
  onCommand: (c: Command, card?: CardRef) => void;
  /** Fork before this message: the new task shows and opens at once. */
  onFork?: (eventId: string) => void;
  /** Take a queued message back (it hides at once); false when it could not be (the agent read it already). */
  onCancelQueued?: (eventId: string) => Promise<boolean>;
  /** Retry on a message that did not get through (optimistic.ts `retry`). */
  onRetryUnsent?: (eventId: string) => void;
  /** Edit on a message that did not get through: out of the chat, its text back into the reply box. */
  onDiscardUnsent?: (eventId: string) => string | null;
  onArchive: () => void;
  onUndo: () => void;
  /** Close a decision stack (Dock.tsx `onCloseStack`). */
  onCloseStack: (stackId: string) => Promise<unknown>;
  /** Phone width: the chat is a page of its own; this goes back to the list (the back chevron). */
  onBack?: () => void;
  /** `note`: the reply box's text along with the step ("option + note"). */
  onNext: (index: number, note?: string) => void;
  onNextMany: (indices: number[], note?: string) => void;
  /** An option of a question card picked in the dock (with the reply box's text as a note). */
  onPick?: (reply: string, askId: string, note: string) => void;
  /** A question on an option or a next step (App.tsx: api.explain); empty text: "Explain this option". */
  onExplain: (cardId: string, index: number, text?: string) => void;
  onTodo: (index: number, done: boolean) => void;
  /** Remind me on a card: hide the task until `until` (null: remove the reminder); `from`: the agent's own remind button. */
  onRemind: (until: number | null, from?: RemindFrom) => void;
  onRemindCustom: () => void;
  onShell: () => void;
  /** Opens the Changes tab when the person clicks a turn's "N files changed" line. */
  onOpenChanges?: () => void;
  /** The side panel offers the terminal (developer view): the ⋯ menu then leaves it out. */
  shellInPanel?: boolean;
  onTogglePanel: () => void;
  onExport?: () => void;
  /** The tabbed side panel (RightPanel.tsx) is open: it and Details take turns in the right column. */
  sidePanelOpen?: boolean;
  onToggleSidePanel?: () => void;
  /** Server mode: a button for the server browser's live view (⇧B), like on the iPhone; the globe (Chrome next to Taskdesk) stays. */
  onServerBrowser?: () => void;
  onSwitchAccount: () => void;
  /** Multiplayer: the task whose agent (or workflow) started this one. */
  parent?: { id: string; title: string };
  onOpenTask?: (id: string) => boolean | void;
  onOpenDiff?: (path: string) => void;
  onMoveTask?: () => void;
  /** Shown right under the header: channel tiles, schedule or side chats. */
  top?: ReactNode | (() => ReactNode);
  onBotDetails?: () => void;
  botDetailsExpanded?: boolean;
  /** A side chat in the side panel's Side chat tab (App.tsx): no header (the tab strip above names it), its own reply
   *  box, and the app's chat keys only while the person works in it (chatowner.ts). */
  embedded?: boolean;
}) {
  const tr = useT();
  const { task, events, composerRef } = props;
  // The side chat in the side panel (`embedded`) and the main chat can both be on screen: the app's chat keys and
  // events reach the one that has the input now (chatowner.ts).
  const embedded = !!props.embedded;
  const mine = () => owns(embedded);
  const [handoverOpen, setHandoverOpen] = useState(false);
  // "Hand over to…" (⇧L, the ⋯ menu, ⌘K): the person picker, or a standing offer taken back (server handover.ts).
  const handover = () => {
    if (!isMultiplayer() || !handoverShown(task, myId())) return;
    if (task.ownerOffer && task.owner) {
      void api.handoverTask(task.id, task.owner).then(
        () => flashNote(tr("Handover offer cancelled.")),
        (e: Error) => flashNote(e.message),
      );
    } else setHandoverOpen(true);
  };
  const handoverRef = useRef(handover);
  handoverRef.current = handover;
  useEffect(() => {
    const on = () => mine() && handoverRef.current();
    window.addEventListener(HANDOVER_EVENT, on);
    return () => window.removeEventListener(HANDOVER_EVENT, on);
  }, []);
  const actions = useContext(TaskActions);
  const { providers, order: providerOrder } = useModels();
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  useEffect(() => {
    setSwitchingTo(null);
  }, [task.id, task.pending, task.provider]);
  const canSwitchModel = task.pending === "limit" && task.status === "input" && !task.incognito && !task.limitLogin && canDo(task, "model");
  const awayPlace = !!task.place && task.place !== "mac";
  // The approval to go on elsewhere: every provider with room, in the person's one order (the first is where Taskdesk stopped).
  const fallbackOffers = useMemo(() => (canSwitchModel ? limitOffers(providers, task.provider, providerOrder, undefined, awayPlace) : []), [canSwitchModel, providers, task.provider, providerOrder, awayPlace]);
  // Only paid-per-use offers left: the banner says so.
  const creditOffers = fallbackOffers.length > 0 && fallbackOffers.every(isCreditOffer) ? fallbackOffers : [];
  const currentProviderName = useMemo(
    () => providerOf(task.provider, providers)?.name ?? (task.provider || "Claude"),
    [providers, task.provider],
  );
  const liveQueue = task.liveMessages ?? providerOf(task.provider, providers)?.caps?.liveMessages ?? (!task.provider || task.provider === "claude");
  const [draft, setDraft] = useState(() => {
    try {
      return localStorage.getItem(`draft:${task.id}`) ?? "";
    } catch {
      return "";
    }
  });
  // Text that was not sent comes back into the box (keepDraft in App.tsx), in front of what was typed since.
  const openComposerRef = useRef(props.onOpenComposer);
  openComposerRef.current = props.onOpenComposer;
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail as { taskId: string; text: string };
      if (d?.taskId !== task.id || !d.text) return;
      setDraft((cur) => (cur.includes(d.text) ? cur : cur.trim() ? `${d.text}\n\n${cur}` : d.text));
      openComposerRef.current(); // the box opens again, so the text is in view
    };
    window.addEventListener("taskdesk:draft", on);
    return () => window.removeEventListener("taskdesk:draft", on);
  }, [task.id]);
  const [renaming, setRenaming] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const hasStream = useHasStream(task.id);

  useEffect(() => {
    try {
      if (draft) localStorage.setItem(`draft:${task.id}`, draft);
      else localStorage.removeItem(`draft:${task.id}`);
    } catch {
      // storage blocked
    }
  }, [draft, task.id]);

  // Reply to one earlier message (quote.ts, like WhatsApp): the quote sits above the reply box until it is sent or
  // removed, and is kept per task like the draft.
  const [quote, setQuote] = useState<(Quote & { id: string }) | null>(() => {
    try {
      const q = JSON.parse(localStorage.getItem(`quote:${task.id}`) ?? "null");
      return q && typeof q.excerpt === "string" && typeof q.who === "string" ? q : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    try {
      if (quote) localStorage.setItem(`quote:${task.id}`, JSON.stringify(quote));
      else localStorage.removeItem(`quote:${task.id}`);
    } catch {
      // storage blocked
    }
  }, [quote, task.id]);


  // One stream: every event shows in the chat where it happened, also the person's questions and the agent's answers.
  // A setup session shows every step; else the person's "Steps in the chat" (a finished turn folds, or no steps).
  const stepsMode: ChatSteps = props.setupSession ? "all" : (props.stepsMode ?? "fold");
  const liveTurn = task.busy || task.status === "working";
  const rawItems = useMemo(() => toItems(events ?? [], { setupSession: props.setupSession }), [events, props.setupSession]);
  const items = useMemo(() => foldItems(rawItems, { mode: stepsMode, live: liveTurn, liveSince: task.turnStartedAt }), [rawItems, stepsMode, liveTurn, task.turnStartedAt]);
  const turnFiles = useMemo(() => turnFilesOf(rawItems, items, { live: liveTurn, liveSince: task.turnStartedAt }), [rawItems, items, liveTurn, task.turnStartedAt]);
  // The "New" divider (web/newmark.ts): fixed at what was new when the chat opened; the time is saved on leaving.
  const [seenAtOpen] = useState(() => readSeen(task.id));
  const markKey = useMemo(() => {
    const i = newMarkIndex(items, seenAtOpen);
    return i < 0 ? null : itemKey(items[i]);
  }, [items, seenAtOpen]);
  const eventsRef = useRef(events);
  eventsRef.current = events;
  useEffect(() => {
    const save = () => saveSeen(task.id, seenNow(eventsRef.current, readSeen(task.id)));
    const onHide = () => document.visibilityState === "hidden" && save();
    document.addEventListener("visibilitychange", onHide);
    return () => (document.removeEventListener("visibilitychange", onHide), save());
  }, [task.id]);
  // How each past question card was answered. A pure pick (an option, with or without a note) shows on its card, so
  // its message is not shown a second time as a bubble; a written answer stays a message of its own.
  const answers = useMemo(() => cardAnswers(events ?? []), [events]);
  // The agent's messages that quote a person message (cite.ts): "1 reply" under that message.
  const replies = useMemo(() => repliesTo(events ?? []), [events]);
  // An approval card that got answered closes the window this device opened for it (web/approval.ts).
  useEffect(() => closeAnswered(events ?? []), [events]);
  // The same for done cards: the step picked (with its note) shows on the folded card, not again as a bubble.
  const dones = useMemo(() => doneAnswers(events ?? []), [events]);
  // Cards a message of the person below them answers (before the service marks them): in the chat above it (dock.ts answeredBelow).
  const byMsg = useMemo(() => answeredBelow(events ?? []), [events]);
  const picks = useMemo(
    () => new Set([...Object.values(answers).filter((a) => a.picked.length).map((a) => a.evId), ...Object.values(dones).map((a) => a.evId)]),
    [answers, dones],
  );
  // The messages a reply can quote: the agent's and the people's, as the chat shows them (no picks, no system lines).
  const quotable = useMemo(
    () =>
      (events ?? []).filter(
        (e): e is Ev<"user"> | Ev<"assistant"> =>
          !e.hidden && (e.kind === "assistant" || (e.kind === "user" && e.by !== "system" && !picks.has(e.id) && !e.local)) && !!excerptOfEvent(e),
      ),
    [events, picks],
  );
  const quoteIds = useMemo(() => new Set(quotable.map((e) => e.id)), [quotable]);
  const canQuote = (ev: { id: string }) => quoteIds.has(ev.id);
  // The newest actions for the memoized chat rows (`rowsEl`): set on every render, called through `stable`.
  const latest = useRef<RowActions | null>(null);
  const stable = useMemo<RowActions>(
    () => ({
      editQueued: (ev) => latest.current?.editQueued(ev),
      cancelQueued: (id) => latest.current?.cancelQueued(id),
      jumpToQuote: (q, reply) => latest.current?.jumpToQuote(q, reply),
      react: (id, emoji, on) => latest.current?.react(id, emoji, on),
      scrollToEvent: (id, mark) => latest.current?.scrollToEvent(id, mark) ?? false,
      sendNow: (id) => latest.current?.sendNow(id),
      startQuote: (ev) => latest.current?.startQuote(ev),
      fork: async (id) => latest.current?.fork(id),
      runBlock: (command) => latest.current?.onCommand({ label: command.split("\n")[0].slice(0, 80), command }),
      onCommand: (c, card) => latest.current?.onCommand(c, card),
      onRetryUnsent: (id) => latest.current?.onRetryUnsent?.(id),
      discardVoice: (id) => latest.current?.discardVoice(id),
      onArchive: () => latest.current?.onArchive(),
      onOpenTask: (id) => latest.current?.onOpenTask?.(id),
    }),
    [],
  );
  const quoteOf = (ev: Ev<"user"> | Ev<"assistant">) => ({ id: ev.id, who: whoOf(ev, myId() ?? undefined, personName), excerpt: excerptOf(ev.text) });
  const startQuote = (ev: Ev<"user"> | Ev<"assistant">) => {
    setQuote(quoteOf(ev));
    // The box at once when it is open (no typed key is lost), else as soon as it opened.
    composerRef.current?.focus();
    if (!props.composing) props.onOpenComposer();
    requestAnimationFrame(() => composerRef.current?.focus());
  };
  const startQuoteRef = useRef(startQuote);
  startQuoteRef.current = startQuote;
  const quotableRef = useRef(quotable);
  quotableRef.current = quotable;
  // A (App) and ⌘K: quote the agent's last message (else the last message at all).
  useEffect(() => {
    const on = () => {
      if (!mine()) return;
      const all = quotableRef.current;
      const last = [...all].reverse().find((e) => e.kind === "assistant") ?? all[all.length - 1];
      if (last) startQuoteRef.current(last);
      else flashNote(tr("No message to reply to yet"));
    };
    window.addEventListener(QUOTE_MSG, on);
    return () => window.removeEventListener(QUOTE_MSG, on);
  }, []);
  // ⌃⌥T and ⌘K "Transcribe the voice message again": the newest voice message whose transcription failed.
  useEffect(() => {
    const retry = () => {
      if (!mine()) return;
      const ev = retryableVoice(eventsRef.current ?? []);
      if (!ev) return flashNote(tr("No voice message to transcribe again"));
      api
        .retryVoice(task.id, ev.id)
        .then(() => scrollToEvent(ev.id))
        .catch((e: Error) => flashNote(e.message));
    };
    const key = (e: KeyboardEvent) => {
      if (!isVoiceRetryKey(e) || !mine()) return;
      e.preventDefault();
      e.stopPropagation();
      retry();
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener(VOICE_RETRY, retry);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener(VOICE_RETRY, retry);
    };
  }, [task.id]);
  // ⌃⌥X and ⌘K "Cancel the transcription": the newest voice message still transcribing (#1238).
  useEffect(() => {
    const cancel = () => {
      if (!mine()) return;
      const ev = cancelableVoice(eventsRef.current ?? []);
      if (!ev) return flashNote(tr("No voice message is being transcribed"));
      api.cancelVoice(task.id, ev.id).catch((e: Error) => flashNote(e.message));
    };
    const key = (e: KeyboardEvent) => {
      if (!isVoiceCancelKey(e) || !mine()) return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener(VOICE_CANCEL, cancel);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener(VOICE_CANCEL, cancel);
    };
  }, [task.id]);
  const composingRef = useRef(props.composing);
  composingRef.current = props.composing;
  // ⌘L (Ctrl+L) and ⌘K: reply quoting only the text selected in one message of this chat, not the message's start
  // (like Conductor's "Add to chat"). Without such a selection the key is left alone.
  useEffect(() => {
    const quoteSelection = (): boolean => {
      const sel = window.getSelection();
      const node = sel && !sel.isCollapsed ? sel.anchorNode : null;
      const el = node ? (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>("[data-ev]") : null;
      if (!sel || !el || !scrollRef.current?.contains(el)) return false;
      const ev = quotableRef.current.find((e) => e.id === el.dataset.ev);
      const excerpt = excerptOf(sel.toString());
      if (!ev || !excerpt) return false;
      setQuote({ id: ev.id, who: whoOf(ev, myId() ?? undefined, personName), excerpt });
      sel.removeAllRanges();
      composerRef.current?.focus();
      if (!composingRef.current) openComposerRef.current();
      requestAnimationFrame(() => composerRef.current?.focus());
      return true;
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "l" && quoteSelection()) e.preventDefault();
    };
    const onEvent = () => {
      if (!mine()) return;
      if (!quoteSelection()) flashNote(tr("Select text in one message first"));
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener(QUOTE_SELECTION, onEvent);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(QUOTE_SELECTION, onEvent);
    };
  }, []);
  // Esc in the open reply box drops the quote first; the box stays open (App asks with DROP_QUOTE).
  const dropQuoteRef = useRef<() => boolean>(() => false);
  dropQuoteRef.current = () => {
    if (!quote || voiceRef.current.recording) return false;
    setQuote(null);
    return true;
  };
  useEffect(() => {
    const on = (e: Event) => {
      if (mine() && dropQuoteRef.current()) e.preventDefault();
    };
    window.addEventListener(DROP_QUOTE, on);
    return () => window.removeEventListener(DROP_QUOTE, on);
  }, []);
  // ⌥↑ / ⌥↓ in the reply box: quote an older / newer message instead.
  const moveQuote = (step: -1 | 1) => {
    const at = quote ? quotable.findIndex((e) => e.id === quote.id) : quotable.length;
    const next = quotable[Math.max(0, Math.min(quotable.length - 1, (at < 0 ? quotable.length : at) + step))];
    if (!next) return;
    setQuote(quoteOf(next));
    scrollToEvent(next.id, false);
  };
  // A click on a quote: the chat scrolls to that message and marks it for a moment.
  const scrollToEvent = (id: string, mark = true) => {
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-ev="${CSS.escape(id)}"]`);
    if (!el) {
      // Not drawn (older than the chat's window, chatwindow.ts): draw down to it, then jump there.
      const at = rowOf(items, id);
      // Not loaded yet (a chat loaded in part): load the rest, then jump.
      if (at < 0 && older > 0 && props.onOlder) return whenAll(() => latest.current?.scrollToEvent(id, mark));
      if (at < 0 || items.length - at <= drawnRef.current) return false;
      setCount((c) => countFor(at, items.length, Math.max(c, drawnRef.current)));
      pendingJump.current = { id, mark };
      return true;
    }
    const fold = el.closest("details");
    if (fold && !fold.open) fold.open = true;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    if (mark) {
      el.classList.remove("quote-flash");
      void el.offsetWidth;
      el.classList.add("quote-flash");
      window.setTimeout(() => el.classList.remove("quote-flash"), 1600);
    }
    return true;
  };
  const jumpToQuote = (q: Quote, reply: string) => {
    const src = sourceOf(quotable, q, reply);
    if (!src && older > 0 && props.onOlder) return void whenAll(() => latest.current?.jumpToQuote(q, reply));
    if (!src || !scrollToEvent(src.id)) flashNote(tr("That message is no longer in this chat"));
  };
  // A long chat draws a window of its newest rows (chatwindow.ts): its end in the first frame, so the task opens at
  // once, the window right after it, older rows when the person scrolls near the top. Drawing all of a Bot's 2,600
  // rows (100,000 nodes) blocked the window for seconds, and every restyle of the page after it for 1.5 s more.
  const [count, setCount] = useState(FIRST_PAINT);
  // A chat loaded in part (App.tsx: a page of its end): how many older events the service still has.
  const older = useOlder(task.id);
  // What runs once the whole chat is loaded (a jump to a message that is not loaded yet).
  const afterAll = useRef<(() => void) | null>(null);
  const whenAll = (fn: () => void) => {
    afterAll.current = fn;
    props.onOlder?.(true).catch(() => flashNote(tr("The chat did not load")));
    return true;
  };
  useEffect(() => {
    const fn = afterAll.current;
    if (!fn || older > 0) return;
    afterAll.current = null;
    requestAnimationFrame(fn);
  }, [older, events]);
  const opened = useRef(false);
  const pendingJump = useRef<{ id: string; mark: boolean } | null>(null);
  const loaded = !!events;
  useEffect(() => {
    if (!loaded || opened.current) return;
    let t = 0;
    const r = requestAnimationFrame(
      () =>
        (t = window.setTimeout(() => {
          opened.current = true;
          setCount((c) => Math.max(c, openCount(items.length, newMarkIndex(items, seenAtOpen))));
        }, 30)),
    );
    return () => {
      cancelAnimationFrame(r);
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);
  // New rows widen the window instead of pushing its oldest row out (chatwindow.ts liveCount); `base` is where the
  // count was set. Kept in a ref, so the rows that come in draw in the same render.
  const base = useRef({ count, len: items.length });
  // The chat's "at the bottom" ref (ChatScroll.tsx), known from the first render on.
  const stuckRef = useRef<{ current: boolean } | null>(null);
  if (base.current.count !== count) base.current = { count, len: items.length };
  // An older page put in front draws nothing new by itself: the window keeps its newest rows.
  const firstRow = useRef(firstId(items));
  const front = grownInFront(items, firstRow.current);
  if (front) base.current = { count: base.current.count, len: base.current.len + front };
  firstRow.current = firstId(items);
  const win = liveCount(count, items.length - base.current.len, stuckRef.current?.current ?? true);
  if (win.reset) base.current = { count, len: items.length };
  const drawn = win.draw;
  const drawnRef = useRef(drawn);
  drawnRef.current = drawn;
  const shown = drawn >= items.length ? items : items.slice(-drawn);
  const hiddenRows = items.length - shown.length;
  const itemsLenRef = useRef(items.length);
  itemsLenRef.current = items.length;
  const olderRef = useRef(older);
  olderRef.current = older;
  const onOlderRef = useRef(props.onOlder);
  onOlderRef.current = props.onOlder;
  // Every loaded row drawn: the next older page first (App.tsx loadOlder), then more rows once it is in.
  const moreAfterLoad = useRef(false);
  const showEarlier = useCallback(() => {
    if (drawnRef.current >= itemsLenRef.current && olderRef.current > 0 && onOlderRef.current) {
      moreAfterLoad.current = true;
      onOlderRef.current().catch(() => (moreAfterLoad.current = false));
      return;
    }
    setCount((c) => moreCount(Math.max(c, drawnRef.current), itemsLenRef.current));
  }, []);
  useEffect(() => {
    if (!moreAfterLoad.current || drawnRef.current >= itemsLenRef.current) return;
    moreAfterLoad.current = false;
    setCount((c) => moreCount(Math.max(c, drawnRef.current), itemsLenRef.current));
  }, [items.length]);
  // A jump to a row that was not drawn yet (scrollToEvent): once it is drawn.
  useEffect(() => {
    const j = pendingJump.current;
    if (!j) return;
    pendingJump.current = null;
    requestAnimationFrame(() => scrollToEvent(j.id, j.mark));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count]);
  const lastDone = useMemo(
    () => [...(events ?? [])].reverse().find((e) => e.kind === "done")?.id,
    [events],
  );
  // The step list as the server keeps it (Task.plan, server/store.ts syncPlan).
  const steps = task.plan ?? null;
  // The agent's steps as a tab on top of the reply box (open or folded; Steps.tsx).
  const strip = task.busy && showPlan(steps) ? <StepStrip key={task.id} plan={steps} /> : null;

  useEffect(() => {
    stickToEnd(scrollRef.current, () => stick.current);
  }, [items.length, hasStream, task.busy, events, count]);

  useEffect(() => {
    const onMedia = () => stickToEnd(scrollRef.current, () => stick.current);
    window.addEventListener("taskdesk:media", onMedia);
    return () => window.removeEventListener("taskdesk:media", onMedia);
  }, []);

  // Rewind (⇧R, ⌘K or a message's button): null = closed, "" = pick a message, else that message's event id.
  const [rewindAt, setRewindAt] = useState<string | null>(null);
  // ⌘F: the find bar over this chat (App sends OPEN_FIND; a second ⌘F focuses the open bar again).
  const [finding, setFinding] = useState(false);
  // ⌘F searches the whole chat: a chat loaded in part loads its older pages first.
  useEffect(() => {
    if (finding && older > 0) props.onOlder?.(true).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finding]);
  useEffect(() => {
    const open = () => mine() && setFinding(true);
    window.addEventListener(OPEN_FIND, open);
    return () => window.removeEventListener(OPEN_FIND, open);
  }, []);
  useEffect(() => setFinding(false), [task.id]);
  // ⌘F searches what is drawn: the whole chat while the find bar is open (chatwindow.ts draws only its newest rows).
  useEffect(() => {
    if (finding) setCount((c) => Math.max(c, itemsLenRef.current));
  }, [finding]);
  useEffect(() => {
    const on = () => mine() && setRewindAt((r) => r ?? "");
    window.addEventListener("taskdesk:rewind", on);
    return () => window.removeEventListener("taskdesk:rewind", on);
  }, []);
  const openRef = useRef(props.onOpenTask);
  openRef.current = props.onOpenTask;
  const fork = async (eventId: string) => {
    // Instant: App shows and opens the new task at once (onFork).
    if (props.onFork) return props.onFork(eventId);
    try {
      const r = await api.fork(task.id, eventId);
      try {
        localStorage.setItem(`draft:${r.newTaskId}`, r.text);
      } catch {
        // storage blocked
      }
      flashNote(tr("Forked into a new chat"));
      // The new task reaches the list over the socket; open it as soon as it is there.
      let tries = 0;
      const open = () => {
        tries++;
        // The latest prop: an older render's callback does not see the new task yet.
        if (openRef.current?.(r.newTaskId) === true) return;
        if (tries < 10) setTimeout(open, 300);
      };
      open();
    } catch (e) {
      flashNote((e as Error).message);
    }
  };
  // Instant: the message goes from the chat at once (App's onCancelQueued); a failed call brings it back.
  // Send now answers at once: the button goes and the message shows as a normal one (no label, no wait for the call;
  // the server marks it too). Only a real failure brings Send now back; "the agent has it already" is no failure.
  const [sendingNow, setSendingNow] = useState<Set<string>>(() => new Set());
  const sendNow = (eventId: string) => {
    setSendingNow((s) => new Set(s).add(eventId));
    void api.sendNow(task.id, eventId).catch((e: Error) => {
      setSendingNow((s) => {
        const n = new Set(s);
        n.delete(eventId);
        return n;
      });
      flashNote(e.message);
    });
  };
  const cancelQueued = (eventId: string) =>
    props.onCancelQueued ? props.onCancelQueued(eventId) : api.cancelQueued(task.id, eventId).then(() => true, (e: Error) => (flashNote(e.message), false));

  const { composing, onOpenComposer } = props;
  const [titleOpen, setTitleOpen] = useState(false);
  const graph = useChatGraph(task);
  const titleBot = props.onBotDetails && !renaming ? task.bot : null;
  const prevDraft = useRef(draft);
  // An image added puts "[image #n]" in at the cursor (or at the end), a removed one takes it out (imagerefs.ts).
  const pickNote = useRef("");
  const files = useAttachments({
    // A drop (on the chat or the box) puts the cursor in the reply box, so the person can type at once.
    onDrop: () => {
      window.focus();
      composerRef.current?.focus();
      if (!composingRef.current) openComposerRef.current();
      requestAnimationFrame(() => composerRef.current?.focus());
    },
    onImage: (n) => {
      const ta = composerRef.current;
      const at = ta && document.activeElement === ta ? ta.selectionStart : null;
      let caret = -1;
      // A pick's comment (the preview's comment field) goes right after its label.
      const note = pickNote.current;
      pickNote.current = "";
      setDraft((cur) => {
        const r = insertRef(cur, at ?? cur.length, n);
        if (!note) {
          caret = r.caret;
          return r.text;
        }
        const head = r.text.slice(0, r.caret).replace(/ $/, "");
        const tail = r.text.slice(r.caret);
        caret = head.length + 1 + note.length + 1;
        return `${head} ${note}\n${tail.replace(/^ /, "")}`;
      });
      requestAnimationFrame(() => {
        const el = composerRef.current;
        if (el && caret >= 0 && document.activeElement === el) el.setSelectionRange(caret, caret);
      });
    },
    onImageRemoved: (n) => {
      // The labels after it move down by one: that is no deletion by hand, so the baseline moves with them.
      prevDraft.current = dropRef(prevDraft.current, n);
      setDraft((cur) => dropRef(cur, n));
    },
  }, keptKey(task.id));
  // A queued or rewound message comes back into the reply box, with its quote above the box and its files as tiles
  // (images renumbered after those already there); text in the box stays below.
  const restoreMessage = (raw: string, id?: string) => {
    const { files: paths, refs } = splitAttachments(raw);
    const images = [...refs.entries()].sort((a, b) => a[0] - b[0]).map(([, path]) => path);
    const others = paths.filter((p) => !images.includes(p));
    const before = paths.length ? files.restore([...images.map((path) => ({ path, image: true })), ...others.map((path) => ({ path, image: false }))]) : 0;
    const { quote: q, body } = splitQuote(bodyOf(raw));
    if (q) setQuote({ ...q, id: sourceOf(quotable, q, id)?.id ?? "" });
    const text = (q ? body.trim() : bodyOf(raw)).replace(/\[image[ \u00A0]#(\d+)\]/g, (_, n: string) => imageRef(Number(n) + before));
    setDraft((cur) => (cur.trim() ? `${text}\n\n${cur}` : text));
    onOpenComposer();
  };
  // Edit a queued message (like Claude's desktop app): it leaves the queue and comes back into the reply box.
  const editQueued = async (ev: Extract<ChatEvent, { kind: "user" }>) => {
    if (ev.local) {
      if (props.onDiscardUnsent?.(ev.id) == null) return;
    } else if (!(await cancelQueued(ev.id))) return;
    restoreMessage(ev.text, ev.id);
  };
  // A label deleted from the text (select and delete, cut) takes its image out of the strip above, like its X does.
  useEffect(() => {
    const gone = goneRefs(prevDraft.current, draft);
    prevDraft.current = draft;
    if (gone.length) files.removeImages(gone);
  }, [draft]); // eslint-disable-line react-hooks/exhaustive-deps
  // An element picked in this task's preview (Artifact.tsx): its screenshot as an image chip at the cursor (or the end),
  // with its description for the agent (picker.ts, the block before the file list).
  const addFiles = files.add;
  const addPick = files.addPick;
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<PickedDetail>).detail;
      if (d?.taskId !== task.id) return;
      if (d.file) {
        pickNote.current = d.note ?? "";
        addFiles([d.file], { pick: d.pick });
      } else {
        // No screenshot, so no label in the text: the comment stays with the element (its block's comment line).
        addPick(d.note ? { ...d.pick, comment: d.note } : d.pick);
      }
    };
    window.addEventListener(PICKED_EVENT, on);
    return () => window.removeEventListener(PICKED_EVENT, on);
  }, [task.id, addFiles, addPick]);
  // A comment typed on an element already in the reply box (the preview's comment field): right after its image label,
  // or with the element itself when it has no picture.
  const itemsRef = useRef(files.items);
  itemsRef.current = files.items;
  const commentPick = files.commentPick;
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<PickNoteDetail>).detail;
      if (d?.taskId !== task.id || !d.note.trim()) return;
      const note = d.note.trim();
      const n = itemsRef.current.filter((it) => it.preview).findIndex((it) => it.pick === d.pick) + 1;
      if (n <= 0) return void commentPick(d.pick, note);
      const label = imageRef(n);
      setDraft((cur) => {
        const at = cur.indexOf(label);
        if (at < 0) return cur.trim() ? `${cur.trimEnd()}\n${label} ${note}\n` : `${label} ${note}\n`;
        const end = at + label.length;
        return `${cur.slice(0, end).replace(/ $/, "")} ${note}\n${cur.slice(end).replace(/^[ \n]/, "")}`;
      });
      onOpenComposer();
    };
    window.addEventListener(PICK_NOTE_EVENT, on);
    return () => window.removeEventListener(PICK_NOTE_EVENT, on);
  }, [task.id, commentPick, onOpenComposer]); // eslint-disable-line react-hooks/exhaustive-deps
  // A screenshot from the local browser or the server browser ("Attach to chat"): an image chip like a pasted one.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<ShotDetail>).detail;
      if (d?.taskId === task.id && d.file) addFiles([d.file]);
    };
    window.addEventListener(SHOT_EVENT, on);
    return () => window.removeEventListener(SHOT_EVENT, on);
  }, [task.id, addFiles]);
  // Dropped or pasted files need the reply box, so it opens for them: only when files come in. Files already there
  // never reopen it, so esc folds a box with an attachment (it reopened at once and esc did nothing).
  const fileCount = useRef(files.items.length);
  useEffect(() => {
    const more = files.items.length > fileCount.current;
    fileCount.current = files.items.length;
    if (more && !composing) onOpenComposer();
  }, [files.items.length, composing, onOpenComposer]);
  // Files still uploading do not hold the message back: it shows at once, the send waits for them (deferSend).
  const canSend = !!draft.trim() || files.items.some((it) => !it.error);
  // A folder reference (folderrefs.ts): "@" opens the picker and replaces text[from, to) with "@<path>/".
  const [folderPick, setFolderPick] = useState<{ from: number; to: number } | null>(null);
  const pickFolder = (label: string) => {
    const at = folderPick;
    setFolderPick(null);
    if (!at) return;
    const r = insertFolder(composerRef.current?.value ?? draft, at.from, at.to, label);
    setDraft(r.text);
    requestAnimationFrame(() => {
      const el = composerRef.current;
      el?.focus();
      el?.setSelectionRange(r.caret, r.caret);
    });
  };

  // After a send the cursor stays in the reply box (also after a click on Send), like a chat app.
  // The box can re-render, remount or be closed by a state change that lands after the send (a task leaving Needs you, the
  // optimistic update, files uploading), so one focus call is not enough: try again over the next half second, and open
  // the box again if something closed it. Stops at once when the person put the cursor somewhere else on purpose.
  const composingNow = useRef(composing);
  composingNow.current = composing;
  const keepTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const keepComposing = () => {
    const want = (el: Element | null) => !el || el === document.body || el === composerRef.current || !!el.closest(".composer");
    keepTimers.current.forEach(clearTimeout);
    keepTimers.current = [0, 50, 150, 400].map((ms) =>
      setTimeout(() => {
        if (!want(document.activeElement)) return;
        if (!composingNow.current) onOpenComposer();
        else composerRef.current?.focus();
      }, ms),
    );
  };

  // Dictation (voicetext.ts): the mic records; stopping it (mic, ✓, ↵) puts the text into the box at the
  // cursor once it is written down. Send (↵) while recording or transcribing sends the box with the text when it is ready.
  const toBox = (rec: Recording | null) => {
    const el = composerRef.current;
    if (rec) dictate(task.id, rec, around(el, document.activeElement === el));
  };
  const voice = useVoice(task.id, toBox, { label: task.title });
  const dictation = useDictationBox(task.id, composerRef, setDraft);
  const hold = useHoldMark(composerRef);
  const liveText = [dictation.preview, voice.live].map((s) => s.trim()).filter(Boolean).join(" ");
  // Only files, and an upload failed: they are back in the box, the error shows (#2971).
  const notSent = (e: Error) => flashNote(tr("Not sent: {error}", { error: e.message }));
  const sendDictated = (take: Dictated) => {
    const typed = withQuote(draft.trim(), quote);
    // The reply box stays open for the next message (esc leaves it), unless the reply decided a waiting task (App's `decided` closes it).
    keepComposing();
    setDraft("");
    setQuote(null);
    scroll.follow();
    deferSend(files, typed, (t, full) => props.onDictated(take, t, "continue", focused?.id, full), notSent);
  };
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!mine()) return;
      const v = voiceRef.current;
      // While recording: ↵ is the pill's ✓ (the text comes into the box), esc deletes the recording.
      if (v.recording && (e.key === "Enter" || e.key === "Escape") && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Enter") v.toggle();
        else v.cancel();
      }
    };
    // ⌘K "Record a voice message".
    const fromPalette = () => {
      if (!mine() || !voiceRef.current.available) return;
      if (!composing) onOpenComposer();
      if (!voiceRef.current.recording) void voiceRef.current.start();
    };
    window.addEventListener("keydown", on, true);
    window.addEventListener("taskdesk:voice", fromPalette);
    return () => {
      window.removeEventListener("keydown", on, true);
      window.removeEventListener("taskdesk:voice", fromPalette);
    };
  }, [composing, onOpenComposer]);
  // A recording is never stopped by the box closing or this chat going away (recorder.ts): only the person stops it.
  // Back on its task, the box opens again with its recording bar (the app's recording pill showed it meanwhile).
  // After App's own reset for a newly selected task (its effects run after this one).
  useEffect(() => {
    const t = setTimeout(() => {
      if (voiceRef.current.recording && !composingNow.current) onOpenComposer();
    }, 0);
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async () => {
    // Offline (view only): the reply box still takes text, kept as this task's draft; it goes out only when the
    // service is back, by the person's own send (#1185).
    if (isViewOnly()) return flashNote(tr("Offline: your reply stays in the box. Send it once Taskdesk is reachable again."));
    if (voice.recording) {
      const rec = await voice.stop();
      if (rec) dictate(task.id, rec, around(composerRef.current, document.activeElement === composerRef.current));
    }
    const take = takeWorking(task.id);
    if (take) return sendDictated(take);
    if (!canSend) return;
    const own = slashAction(draft.trim(), slashes);
    if (own) return runSlash(own.slash, own.args);
    // A command for the agent's Claude Code runs only between turns and answers no card.
    const command = isAgentCommand(draft.trim(), task.commands);
    if (command && task.busy) return flashNote(tr("The agent is working: send the command when it is done"));
    const typed = withQuote(draft.trim(), quote);
    // Sending keeps the reply box open and focused, so the next message can follow at once; esc leaves it. A reply that
    // decides a waiting task closes it instead (App's `decided`), so → (Next task) and the other keys work at once.
    keepComposing();
    setDraft("");
    setQuote(null);
    scroll.follow();
    // The reply answers the focused card, never silently the newest one.
    const askId = command ? undefined : focused?.id;
    deferSend(files, typed, (t, full) => void props.onReply(t, "continue", askId, full), notSent);
  };

  const sendRef = useRef(send);
  sendRef.current = send;

  const live = task.status !== "archived";
  // Reactions (reactions.ts): whoever may write in the thread; the server checks it again.
  const canReact = live && !task.incognito && (isMine(task) || !isMultiplayer() || !!task.bot);
  const react = (eventId: string, emoji: string, on: boolean) => {
    // The chip changes at once (pendingReacts); the server's update of the message follows, a refusal takes it back.
    const undo = setPendingReact(eventId, emoji, on);
    void api.react(task.id, eventId, emoji, on).then(
      () => setTimeout(undo, 3000),
      (e: Error) => (undo(), flashNote(e.message)),
    );
  };
  // A shell block's Run (md.tsx): the command runs in the app's terminal, in the task's folder (like a card's command).
  const runBlock = live && !task.incognito ? (command: string) => props.onCommand({ label: command.split("\n")[0].slice(0, 80), command }) : undefined;
  const lastItem = items[items.length - 1];
  // Open questions and the summary always sit at the bottom of the chat, under anything the agent did after them.
  // A newer question does not replace an older one: every unanswered question stays answerable.
  const openAsks = useMemo(
    () =>
      live
        ? (events ?? []).filter(
            (e): e is Ev<"ask"> => e.kind === "ask" && !e.answered && proposalShown(e.proposal, myId()),
          )
        : [],
    [events, live],
  );

  // Between turns (status working, not busy): a message no turn has picked up yet (a new task, a reply while the
  // placement decides) is a turn starting; after the agent's own text it is the orchestrator deciding.
  const turnStarting = useMemo(() => {
    const last = [...(events ?? [])].reverse().find((e) => !e.hidden && (e.kind === "user" || e.kind === "assistant" || e.kind === "ask" || e.kind === "done" || e.kind === "tool"));
    return !last || last.kind === "user";
  }, [events]);

  // A new Bot opens straight to its chat while it prepares its first reply.
  const botStarting = useMemo(() => {
    if (!task.bot) return false;
    let messages = 0;
    for (const event of events ?? []) {
      if (event.hidden) continue;
      if (event.kind === "assistant" || event.kind === "ask" || event.kind === "done") return false;
      if (event.kind === "user" && event.by !== "system" && ++messages > 1) return false;
    }
    return true;
  }, [events, task.bot]);

  // The turn answers an "Explain" click: the open card stays below, the label says what runs.
  const explaining = useMemo(() => {
    const last = [...(events ?? [])].reverse().find((e): e is Ev<"user"> => e.kind === "user" && e.by !== "system");
    return !!last?.explain;
  }, [events]);

  // Slash commands (slash.ts): "/" and a name opens the menu; Taskdesk's own run here, the rest go to the agent.
  const slashes = useMemo(() => slashList(task.commands), [task.commands]);
  const slashQ = composing ? slashQuery(draft) : null;
  const [slashOff, setSlashOff] = useState<string | null>(null);
  const slashItems = useMemo(() => (slashQ === null || slashOff === draft ? null : matchSlash(slashQ, slashes)), [slashQ, slashOff, draft, slashes]);
  const [slashSel, setSlashSel] = useState(0);
  useEffect(() => setSlashSel(0), [slashQ]);
  const runSlash = (slash: Slash, args: string) => {
    props.onCloseComposer();
    setDraft("");
    window.dispatchEvent(new CustomEvent<SlashRunDetail>(SLASH_RUN, { detail: { slash, args } }));
  };
  const pickSlash = (s: Slash) => {
    // A command that takes arguments waits for them; the rest run at once.
    if (s.run.kind === "agent" && s.argumentHint) {
      setDraft(`/${s.name} `);
      requestAnimationFrame(() => composerRef.current?.focus());
      return;
    }
    // /clear drops the session: picked from a part of its name it only fills the box, ↵ again runs it.
    if (s.run.kind === "clear" && draft.trim() !== `/${s.name}`) {
      setDraft(`/${s.name}`);
      setSlashOff(`/${s.name}`);
      return;
    }
    if (s.run.kind === "agent" && task.busy) return flashNote(tr("The agent is working: send the command when it is done"));
    if (s.run.kind === "agent") {
      props.onCloseComposer();
      setDraft("");
      void props.onReply(`/${s.name}`, "continue");
      return;
    }
    runSlash(s, "");
  };

  // The open cards (docs/cards.md §1) at the end of the chat, and the reply box that answers the focused one.
  const dock = useMemo(() => dockOf(events ?? [], live, myId()), [events, live]);
  // The chat holds still while the person reads above the bottom; a pill counts what came in (ChatScroll.tsx).
  const scroll = useChatScroll(scrollRef, events, dock.asks[0]?.id ?? dock.stack?.id ?? dock.proposal?.id ?? dock.done?.id ?? null);
  const stick = scroll.stick;
  stuckRef.current = stick;
  // A turn that ended with plain text and no card shows: a small Archive under that text, since the chat often just
  // ends there (also when the task waits for a card that is not on the screen: never a dead end; dock.ts).
  const replyArchiveId = live && canDo(task, "archive") ? replyArchiveOf(events ?? [], dock, task, openAsks.length) : null;
  const focused = dock.asks[0] ?? null;
  // The open card folds to one line once the person sends something while it stays open (an Explain click, a question
  // the agent only answers): their message and the agent's answer show right above it (dock.ts sentAfterCard, docs/cards.md).
  const openCard = openCardOf(dock);
  const sentAfter = useMemo(() => (openCard ? sentAfterCard(events ?? [], openCard.id) : 0), [events, openCard]);
  const [fold, setFold] = useState<CardFold>(NO_FOLD);
  const folded = !!openCard && cardFolded(openCard.id, sentAfter, fold);
  const unfold = useCallback(() => {
    if (!openCard) return;
    setFold({ fold: null, opened: { id: openCard.id, n: sentAfter } });
    scroll.follow();
  }, [openCard, sentAfter]);
  // A number key on the folded line opens the card first (no pick of an option the person cannot see).
  useEffect(() => {
    if (!folded) return;
    const h = () => mine() && unfold();
    window.addEventListener(DOCK_KEY, h);
    return () => window.removeEventListener(DOCK_KEY, h);
  }, [folded, unfold]);
  const onExplain = useCallback(
    (cardId: string, index: number, text?: string) => {
      // The card stays open: the question and the answer show inside it (CardQA.tsx).
      scroll.follow();
      props.onExplain(cardId, index, text);
    },
    [props.onExplain],
  );
  // A new card never takes the reply box (#1031, #1140, dock.ts letGoOfBox): a send keeps the box open and focused, and in
  // the narrow layout it never closes, so the next card found the cursor in it and the next ↵ or letter went there. When a
  // question card opens and the box is empty, it lets go (never for a done card or a proposal, dock.ts): the pending refocus after the send stops, the box loses the focus and
  // closes (App's onLetGoComposer). ↵ or a click opens it again.
  const openCardId = openCard?.id ?? null;
  const cardBefore = useRef(openCard);
  useEffect(() => {
    const before = cardBefore.current;
    cardBefore.current = openCard;
    // A recording or a text still being written down holds the box like typed text: the card never takes it (#3590).
    if (!letGoOfBox(before, openCard, draft, voiceRef.current.recording || dictation.working > 0)) return;
    keepTimers.current.forEach(clearTimeout);
    keepTimers.current = [];
    if (document.activeElement === composerRef.current) composerRef.current?.blur();
    props.onLetGoComposer?.();
    // Only on a card change: typing into the box must not close it.
  }, [openCardId]);
  const writeOpen = useRef<string | null>(null);
  const onWrite = useCallback(() => {
    // Once per card (it opens the reply box when it shows), and again on a click.
    onOpenComposer();
    requestAnimationFrame(() => composerRef.current?.focus());
  }, [onOpenComposer, composerRef]);
  const onWriteOnce = useCallback(() => {
    if (!focused || writeOpen.current === focused.id) return;
    writeOpen.current = focused.id;
    onWrite();
  }, [focused, onWrite]);
  const thinkingRunning = useMemo(() => {
    if (!task.busy || !events?.length) return false;
    const since = task.turnStartedAt ?? 0;
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      if (e.at < since) break;
      if (e.kind === "tool") {
        if (e.item?.type === "reasoning") return e.item.status === "running";
        if (e.act === "think" && e.result === undefined) return true;
        return false;
      }
      if (e.kind === "assistant") return false;
    }
    return false;
  }, [events, task.busy, task.turnStartedAt]);
  const showLimitCard = task.pending === "limit" && task.status === "input";
  const waitingRoom = !!task.placeWait && !task.busy;
  const { activeNoticeIds, hasPrioritizeNotice } = useMemo(() => {
    const out = new Set<string>();
    let addedPrioritize = false;
    if (task.busy || !events?.length) return { activeNoticeIds: out, hasPrioritizeNotice: false };
    let sawTurn = false;
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      if (e.kind === "user" || e.kind === "assistant") {
        sawTurn = true;
        if (!waitingRoom || addedPrioritize) break;
        continue;
      }
      if ((e.kind === "status" || e.kind === "error") && e.item?.type === "notice" && e.item.action) {
        const k = e.item.action.key;
        if (k === "prioritize") {
          if (waitingRoom && !addedPrioritize) {
            out.add(e.id);
            addedPrioritize = true;
          }
          continue;
        }
        if (sawTurn) continue;
        if (showLimitCard && (k === "switchAccount" || k === "signIn")) continue;
        out.add(e.id);
      }
    }
    return { activeNoticeIds: out, hasPrioritizeNotice: addedPrioritize };
  }, [events, task.busy, showLimitCard, waitingRoom]);
  const handleNoticeAction = (a: NoticeAction) => {
    if (a.key === "retry" && a.arg) void props.onReply(a.arg, "continue");
    else if (a.key === "switchAccount" || a.key === "signIn") props.onSwitchAccount();
    else if (a.key === "move") props.onMoveTask?.();
    else if (a.key === "prioritize") void api.startNow(task.id).catch((e: Error) => flashNote(e.message));
  };
  // What runs now (streamed text, the Working line): at the end of the stream, so below an Explain's rows.
  const liveRows = (
    <>
        {hasStream && <StreamBubble taskId={task.id} scrollRef={scrollRef} stick={stick} />}
        {task.busy && (
          <Ticking on={task.busy} turn={task.turnStartedAt}>{(now) => (
          <div className="working">
            <span>
              {botStarting && task.status === "working"
                ? tr("Preparing first steps…")
                : task.status === "working"
                ? thinkingRunning
                  ? <span className="work-text td-shimmer-text">{tr("Thinking")}</span>
                  : (() => {
                    const w = workingText(`${task.id}:${task.turnStartedAt ?? 0}`, Math.max(0, now - (task.turnStartedAt ?? now)), nowLine(task)?.text);
                    return (
                      <span key={w.slot} className={`work-text td-shimmer-text${w.info ? " info" : ""}`} title={w.info ? w.text : undefined}>
                        {w.info ? w.text : tr(w.text)}
                      </span>
                    );
                  })()
                : explaining
                  ? tr("Explaining")
                  : task.pending === "ask" || task.pending === "done"
                    ? tr("Still running in the background")
                  : tr("Answering")}
            </span>
            {!botStarting && task.turnStartedAt && (
              <span className="muted">
                {duration(Math.max(0, now - task.turnStartedAt))}
              </span>
            )}
            <UiButton type="button" variant="link" size="sm" className="link-btn" data-hint="stop" onClick={() => actions.stop(task)} aria-keyshortcuts={ariaKeys("X")}>
              {tr("Stop")} <Kbd hint>X</Kbd>
            </UiButton>
          </div>
          )}</Ticking>
        )}
        {canResume(task) && task.status !== "archived" && (
          <div className="working resume-line">
            <span className="muted">{task.pending === "error" ? tr("The agent stopped after an error") : tr("The agent stopped")}</span>
            <UiButton type="button" variant="link" size="sm" className="link-btn" onClick={() => actions.resume(task)} data-tip={tr("Let the agent go on where it stopped · X")} aria-keyshortcuts={ariaKeys("X")}>
              {tr("Resume")} <Kbd hint>X</Kbd>
            </UiButton>
          </div>
        )}
        {!task.busy && task.status === "working" && !(task.placeWait && hasPrioritizeNotice) && (
          <div className="working">
            <span className={botStarting ? undefined : "td-shimmer-text"}>{task.placeWait ? tr("Waiting for room…") : botStarting ? tr("Preparing first steps…") : turnStarting ? tr("Starting…") : tr("Waiting for the orchestrator…")}</span>
            {/* Start now right at the waiting line when no Waiting for room notice already shows Prioritize above it. */}
            {task.placeWait && <StartNowButton taskId={task.id} inline />}
          </div>
        )}
    </>
  );
  // The rows are drawn again only when what they show changes (`rowsEl` below), not on every key typed into the reply
  // box, every streamed word or the Working line's clock: redrawing a long chat each time made typing and scrolling
  // stutter. A row drawn earlier keeps its handlers, so they call the newest version of each action through `latest`.
  latest.current = {
    editQueued, cancelQueued, jumpToQuote, react, scrollToEvent, sendNow, startQuote, fork,
    onCommand: props.onCommand, onRetryUnsent: props.onRetryUnsent, discardVoice: (id) => props.onDiscardUnsent?.(id), onArchive: props.onArchive, onOpenTask: props.onOpenTask,
  };
  const withMark = (it: ChatItem): ReactNode => {
    const key = itemKey(it);
    const files = turnFiles.get(key);
    const filesEl = files?.length ? (
      <button /* design-lint: allow inline turn files summary row */
        type="button"
        className="turn-files-line dev-only"
        onClick={() => props.onOpenChanges?.()}
        disabled={!props.onOpenChanges}
        title={files.join("\n")}
      >
        <I.branch />
        <span>{filesChangedLabel(files.length, tr)}</span>
      </button>
    ) : null;
    const body = !filesEl ? (
      renderItem(it)
    ) : it.type === "event" && it.ev.kind === "assistant" ? (
      renderItem(it, filesEl)
    ) : (
      <Fragment key={key}>
        {renderItem(it)}
        {filesEl}
      </Fragment>
    );
    return !props.setupSession && key === markKey ? (
      <Fragment key={`new-${key}`}>
        <div className="new-mark" role="separator" aria-label={tr("New since you last looked")}>
          <span>{tr("New")}</span>
        </div>
        {body}
      </Fragment>
    ) : (
      body
    );
  };
  /** `after`: a row that belongs under an agent text (its turn's "N files changed"), before the text's Archive button. */
  const renderItem = (it: ChatItem, after?: ReactNode): ReactNode => {
  if (it.type === "turn") return <TurnFold key={it.id} turn={it} taskId={task.id} setupSession={props.setupSession}>{(inner) => inner.map((x) => renderItem(x))}</TurnFold>;
  if (it.type === "tools")
    return (
      <ToolGroup
        key={it.id}
        tools={it.tools}
        live={task.busy && it === lastItem}
      />
    );
  const ev = it.ev;
  switch (ev.kind) {
    case "user":
      if (picks.has(ev.id) && !ev.queued && !ev.local) return null;
      // A question on a card (server/cardqa.ts): the card shows it with its answer (CardQA.tsx).
      if (ev.cardQ && !ev.queued) return null;
      if (props.setupSession && ev.by === "system" && ev.text.startsWith("Setup with ")) return null;
      const origin = ev.item?.type === "user_message" ? ev.item.origin : undefined;
      if (origin?.kind === "automation") {
        const job = origin.jobId ? task.workflow?.jobs.find((j) => j.id === origin.jobId) : undefined;
        const jobName = job?.prompt?.split("\n")[0]?.slice(0, 48) || (origin.jobId === "inbox" ? tr("Inbox") : origin.jobId === "setup" ? tr("Setup") : undefined);
        return <AutomationRow key={ev.id} ev={ev} jobName={jobName} onOpenSchedule={task.workflow ? props.onTogglePanel : undefined} />;
      }
      if (origin?.kind === "agent") {
        const title = agentSenderTitle(ev.text, tr("another task"));
        return <AgentSentRow key={ev.id} ev={ev} taskTitle={title} />;
      }
      if (ev.by === "system") return <NoteRow key={ev.id} ev={ev} />;
      const author = isMultiplayer() && ev.by === "person" ? authorOf(ev, task) : undefined;
      // A teammate's message sits on the left: a class on the row, not `:has()` over every row (styles.css).
      const other = !!author && author !== myId();
      return (
        <div key={ev.id} className={`msg-row user${ev.queued ? " queued" : ""}${other ? " other" : ""}`} data-ev={ev.id}>
        <div className="msg-line">
        {ev.queued && !ev.sendingNow && !sendingNow.has(ev.id) && live && (isMine(task) || !isMultiplayer() || ev.person === myId()) && (
          <div className="queued-tools">
            <IconButton size="sm" className="msg-act" onClick={() => stable.editQueued(ev)} tip={tr("Edit: back into the reply box, out of the queue")} label={tr("Edit")}>
              <I.pencil />
            </IconButton>
            <CopyBtn text={splitQuote(bodyOf(ev.text)).body.trim()} />
            <IconButton size="sm" className="msg-act" onClick={() => stable.cancelQueued(ev.id)} tip={tr("Delete: take this message back before the agent reads it")} label={tr("Delete")}>
              <I.close />
            </IconButton>
          </div>
        )}
        <UserMsg
          onQuote={(q) => stable.jumpToQuote(q, ev.id)}
          quoteSource={(q) => sourceOf(quotable, q, ev.id)?.text}
          text={ev.explain ? explainText(ev.text) : ev.text}
          voice={ev.voice}
          onVoiceRetry={ev.voice && !ev.local ? () => api.retryVoice(task.id, ev.id) : undefined}
          onVoiceCancel={ev.voice && !ev.local ? () => api.cancelVoice(task.id, ev.id) : undefined}
          author={author}
          label={ev.by === "coordinator" ? (isMultiplayer() && ev.person && ev.person !== task.owner ? tr("from {name}’s Coordinator", { name: personName(ev.person) }) : tr("from Coordinator")) : undefined}
        >
          {ev.mode === "wait" && !ev.explain && <span className="msg-mode">{tr("question only")}</span>}
        </UserMsg>
        </div>
        <ReactionChips ev={ev} can={canReact} onToggle={(e, on) => stable.react(ev.id, e, on)} />
        {replies[ev.id] && (
          <UiButton type="button" variant="link" size="sm" className="msg-replies" onClick={() => stable.scrollToEvent(replies[ev.id][0])} data-tip={tr("Show the agent's answer")}>
            {replies[ev.id].length === 1 ? tr("1 reply") : tr("{n} replies", { n: replies[ev.id].length })}
          </UiButton>
        )}
        {ev.local && !ev.sendState && (
          <div className="msg-actions show">
            <span className="msg-queued" data-tip={tr("Shown now; it reaches the server in the background")}>{tr("Sending")}</span>
          </div>
        )}
        {ev.local && ev.sendState === "failed" && (
          <div className="msg-actions show msg-unsent" role="status">
            <Badge tone="bad" size="sm" tip={tr("It did not reach the server (the connection dropped or Taskdesk restarted). Retry sends it again.")}>{tr("Not sent")}</Badge>
            {live && (
              <Button variant="ghost" size="sm" onClick={() => stable.onRetryUnsent?.(ev.id)} tip={tr("Send it again")}>
                {tr("Retry")}
              </Button>
            )}
            {ev.voice ? <Button variant="ghost" size="sm" onClick={() => stable.discardVoice(ev.id)} tip={tr("Delete the unsent voice message")}>{tr("Delete")}</Button> :
              <IconButton size="sm" onClick={() => stable.editQueued(ev)} tip={tr("Edit: back into the reply box")} label={tr("Edit")}>
                <I.pencil />
              </IconButton>}
          </div>
        )}
        {ev.queued && live && (isMine(task) || !isMultiplayer() || ev.person === myId()) && (() => {
          const sending = !!(ev.sendingNow || sendingNow.has(ev.id));
          return (
            <div className={`queued-bar${sending ? " sending" : ""}`} aria-hidden={sending || undefined}>
              {(!task.busy || !liveQueue) && (
                <span className="queued-note">{!task.busy ? tr("Waiting for the next turn.") : tr("Starts when this turn ends.")}</span>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="queued-send"
                disabled={sending}
                tabIndex={sending ? -1 : undefined}
                onClick={() => stable.sendNow(ev.id)}
                tip={!task.busy
                  ? tr("Waiting for the next turn. Send now starts a turn with this message at once")
                  : liveQueue
                    ? tr("Stops the current step and sends this now")
                    : tr("Starts when this turn ends. Send now stops its current step and sends this at once")}
              >
                {tr("Send now")}
              </Button>
            </div>
          );
        })()}
        {!ev.queued && (
        <div className="msg-toolbar">
          {canReact && !ev.local && <ReactPicker onPick={(e) => stable.react(ev.id, e, !reactionChips(ev.reactions, isMultiplayer() ? myId() ?? undefined : undefined).some((c) => c.emoji === e && c.mine))} />}
          {canQuote(ev) && (
            <IconButton size="sm" className="msg-act" data-hint="quote" onClick={() => stable.startQuote(ev)} tip={tr("Reply to this message (A quotes the agent's last)")} label={tr("Reply to this message")}>
              <I.reply />
            </IconButton>
          )}
          <CopyBtn text={splitQuote(bodyOf(ev.text)).body.trim()} />
          {live && canRewind(task, ev) && (
            <IconButton size="sm" className="msg-act" onClick={() => setRewindAt(ev.id)} tip={tr("Rewind to before this message (⇧R)")} label={tr("Rewind")}>
              <I.rewind />
            </IconButton>
          )}
          {ev.by === "person" && !ev.queued && !ev.local && isMine(task) && !task.incognito && (
            <IconButton size="sm" className="msg-act" onClick={() => void stable.fork(ev.id)} tip={tr("Fork: a new chat with the conversation before this message")} label={tr("Fork")}>
              <I.fork />
            </IconButton>
          )}
        </div>
        )}
        </div>
      );
    case "assistant":
      return (
        <div key={ev.id} className="msg-agent-wrap" data-ev={ev.id}>
          <AgentCites ev={ev} events={events ?? []} onJump={(id) => stable.scrollToEvent(id) || flashNote(tr("That message is no longer in this chat"))} />
          <Md text={splitCite(ev.text).body} className="msg-agent" onRun={runBlock ? stable.runBlock : undefined} />
          <ArtifactCards items={artifactsIn([], ev.text)} />
          {after}
          {ev.id === replyArchiveId && (
            <Button size="sm" className="reply-archive" data-hint="archive" onClick={stable.onArchive} tip={task.workflow?.jobs.length ? tr("Send this chat back to Scheduled; its runs go on · E") : tr("Archive this chat · E")} icon={<I.archive />} kbd="E">
              {tr(archiveKey(task))}
            </Button>
          )}
          <ReactionChips ev={ev} can={canReact} onToggle={(e, on) => stable.react(ev.id, e, on)} />
          <div className="msg-actions agent">
            <CopyBtn text={splitCite(ev.text).body} />
            {canQuote(ev) && (
              <IconButton size="sm" className="msg-act" data-hint="quote" onClick={() => stable.startQuote(ev)} tip={tr("Reply to this message · A")} label={tr("Reply to this message")}>
                <I.reply />
              </IconButton>
            )}
            {canReact && <ReactPicker onPick={(e) => stable.react(ev.id, e, !reactionChips(ev.reactions, isMultiplayer() ? myId() ?? undefined : undefined).some((c) => c.emoji === e && c.mine))} />}
            <SpeakBtn text={ev.text} />
            <span className="msg-time" data-tip={new Date(ev.at).toLocaleString(uiLocale())}>{ago(ev.at)}</span>
          </div>
        </div>
      );
    case "ask":
      // A task takeover card is only for the person it is offered to (takeover.ts); the others see its activity rows.
      if (!proposalShown(ev.proposal, myId())) return null;
      // Only the card currently open in OpenCards is omitted from the stream; every other card (answered, closed, or
      // waiting behind a stack/newer card) stays visible here.
      if (ev.id === dock.asks[0]?.id || ev.id === dock.proposal?.id) return null;
      return <AskCard key={ev.id} ev={ev} task={task} by={isMultiplayer() ? answeredBy(events ?? [], ev.id, task) : undefined} runs={cardRuns(events ?? [], ev)} answer={answers[ev.id]} />;
    case "stack":
      return ev.id === dock.stack?.id ? null : <StackRow key={ev.id} stack={ev} />;
    case "done":
      return ev.id === dock.done?.id ? null : <DoneCard key={ev.id} ev={ev} answer={dones[ev.id]} />;
    case "orchestrator":
      // A lone note from an older list; notes join the step groups (chatitems.ts).
      return props.setupSession ? null : <ToolGroup key={ev.id} tools={[ev]} live={false} />;
    case "activity":
      return <ActivityRow key={ev.id} ev={ev} onOpenTask={props.onOpenTask ? stable.onOpenTask : undefined} taskId={task.id} events={events} />;
    case "compact":
      return <CompactRow key={ev.id} ev={ev} />;
    case "status":
      return <NoteRow key={ev.id} ev={ev} canAct={activeNoticeIds.has(ev.id)} onAction={handleNoticeAction} />;
    case "slash":
      // A slash command's printed result (server/slashout.ts), like Claude Code's output under the prompt.
      return (
        <div key={ev.id} className="slash-out">
          <div className="slash-out-name">{ev.name}</div>
          <pre>{ev.text}</pre>
        </div>
      );
    case "error":
      return <NoteRow key={ev.id} ev={ev} canAct={activeNoticeIds.has(ev.id)} onAction={handleNoticeAction} />;
    default:
      return null;
  }
  };
  // The minute: relative times ("2m") under the messages move on once a minute.
  const minute = Math.floor(Date.now() / 60_000);
  // Every event, task update or minute used to build every row again: on a long chat (1500 events, 30k nodes) that was
  // 80–95 ms of script per update, and the burst after a Send (the message, the task's state, the echo, "Starting…",
  // the first events) froze the window for seconds. An older row that shows the same item under the same settings is
  // handed back as the same element, so React skips it (`rowCache`, chatrows.ts). The last rows, cards and messages
  // with replies are always drawn again: they read the live state (queued, Working, answers).
  const rowCache = useRef<RowCache>(newRowCache());
  const rowsEl = useMemo(
    () =>
      cachedRows(rowCache.current, shown, withMark, {
        slow: [task.id, markKey, props.setupSession, canReact, replyArchiveId, dock.asks[0]?.id, dock.proposal?.id, dock.stack?.id, dock.done?.id, tr, !!runBlock, !!props.onOpenTask],
        keep: (it) => it.type !== "event" || (REUSABLE.has(it.ev.kind) && !(it.ev as { queued?: boolean }).queued && !(it.ev as { local?: boolean }).local && !replies[it.ev.id] && !byMsg.has(it.ev.id)),
        // A row reads whether its own message was a pick and whether it can be quoted: part of its stamp, so a new
        // message redraws only the rows whose state changed (a joined key of all ids threw the whole cache away).
        stamp: (it) => (it.type === "event" ? `${it.ev.kind === "assistant" ? ago(it.ev.at) : ""}|${picks.has(it.ev.id) ? 1 : 0}${quoteIds.has(it.ev.id) ? 1 : 0}` : ""),
      }),
    // biome-ignore lint/correctness/useExhaustiveDependencies: everything the rows read except the handlers (`stable`)
    [shown, markKey, task, lastItem, picks, props.setupSession, sendingNow, live, liveQueue, quotable, quoteIds, canReact, replies, events, replyArchiveId, byMsg, answers, dock.asks[0]?.id, dock.proposal?.id, dock.stack?.id, dock.done?.id, dones, tr, minute, !!runBlock, !!props.onOpenTask],
  );

  // Later and Archive as header buttons: in the quick actions while the header has room, else as `head-compact`.
  const laterArchive = (cls: string): ReactNode => (
    <>
      {task.status !== "archived" && (
        <IconButton
          className={cls}
          onClick={props.onRemindCustom}
          disabled={!canDo(task, "remind")}
          tip={tipFor(task, "remind", tr("Remind me later… · H"))}
          data-hint="later"
          label={tr("Remind me later…")}
        >
          <I.clock />
        </IconButton>
      )}
      <IconButton
        className={cls}
        onClick={props.onArchive}
        disabled={!canDo(task, task.status === "archived" ? "unarchive" : "archive")}
        data-hint={task.status === "archived" ? undefined : "archive"}
        tip={tipFor(task, task.status === "archived" ? "unarchive" : "archive", task.status === "archived" ? tr("Unarchive · E") : `${tr(archiveKey(task))} · E`)}
        label={task.status === "archived" ? tr("Unarchive") : tr(archiveKey(task))}
      >
        <I.archive />
      </IconButton>
    </>
  );

  return (
    <EmbeddedChat.Provider value={embedded}>
    <div className={`chat${embedded ? " chat-embedded" : ""}`} {...files.dropProps}>
      {rewindAt !== null && (
        <RewindDialog
          task={task}
          events={events ?? []}
          start={rewindAt || null}
          onClose={() => setRewindAt(null)}
          onRestored={(text, conversation) => {
            if (!conversation) return;
            // The rewound message comes back into the box with its files, like editing a queued one.
            restoreMessage(text);
          }}
        />
      )}
      {files.overlay}
      {!embedded && <header className={titleBot ? "chat-head bot-chat-head" : "chat-head"}>
        {props.onBack && (
          <Button variant="ghost" className="phone-back" onClick={props.onBack} aria-label={tr("Back to the chats")}>
            <I.back />
            <span>{tr("Chats")}</span>
          </Button>
        )}
        {titleBot && (
          <Button variant="outline" className="title-btn bot-title-toggle" onClick={props.onBotDetails}
            onPointerEnter={followBotPointer} onPointerMove={followBotPointer}
            onPointerLeave={stopBotPointer} onPointerCancel={stopBotPointer}
            aria-expanded={props.botDetailsExpanded}
            aria-controls={props.botDetailsExpanded ? `bot-details-${task.id}` : undefined}
            tip={tr("Bot details")}>
            <span className="title-face title-bot"><BotFace size={30} state={expression(task)} alert={botAlertOf(task)} face={titleBot.face} rowHover /></span>
            <span className="bot-title-name">{titleBot.name}</span>
            <I.chevronDown />
          </Button>
        )}
        <div className="chat-title">
          {titleBot ? null : renaming ? (
            <Input
              bare
              autoFocus
              defaultValue={task.title}
              aria-label={tr("Rename")}
              className="rename"
              onBlur={() => setRenaming(false)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  // Handled here: the app must not also open the reply box on this Enter.
                  e.preventDefault();
                  actions.rename(task, e.currentTarget.value);
                  setRenaming(false);
                }
                if (e.key === "Escape") setRenaming(false);
              }}
            />
          ) : (
            <Button
              variant="ghost"
              className={`title-btn${titleOpen ? " open" : ""}`}
              onClick={() => (props.onBack ? setTitleOpen((v) => !v) : canDo(task, "rename") && setRenaming(true))}
              tip={tipFor(task, "rename", tr("Rename"))}
            >
              {task.channel === "whatsapp" && <span className="title-face"><BotFace face="g:smile:green" /></span>}
              {task.channel === "inbox" && task.title === "Inbox manager" && <span className="title-face"><BotFace face="g:inbox:blue" /></span>}
              {!task.channel && task.bot && <span className="title-face title-bot"><BotFace size={34} state={expression(task)} alert={botAlertOf(task)} face={task.bot.face} /></span>}
              {task.channel === "whatsapp" ? tr("Personal Assistant") : task.channel === "inbox" && task.title === "Inbox manager" ? tr("Inbox manager") : botTitleText(serverText(task.title), task.bot)}
            </Button>
          )}
          {(() => {
            const nl = task.heavyWait ? nowLine(task) : null; // the plain Now line is not shown in the header
            return nl && (
              <span className={`now-chip ${task.heavyWait ? "heavy-wait" : ""}`} title={nl.title ?? nl.text}>
                <i className="now-dot" />
                <span className="chip-text">
                  {nl.text}
                  {nl.of ? ` · ${tr("step {n} of {of}", { n: nl.step ?? "", of: nl.of })}` : ""}
                </span>
              </span>
            );
          })()}
          {task.placeWait && (
            <span className="chip wait-chip" title={tr("Waiting for room: {reason}", { reason: task.placeWait.reason })}>
              <span className="chip-text">{tr("Waiting for room")}</span>
              <StartNowButton taskId={task.id} />
            </span>
          )}
          {isMultiplayer() && task.owner && !isMine(task) && (
            <span className="chip owner-chip" title={tr("{name}’s chat: you can read, reply, answer and stop it", { name: personName(task.owner) })}>
              <Avatar person={task.owner} size={16} />
              <span className="chip-text">{tr("{name}’s chat", { name: personName(task.owner) })}</span>
            </span>
          )}
          {props.parent && (
            <Chip
              className="chip chip-link"
              onClick={() => props.onOpenTask?.(props.parent!.id)}
              data-tip={tr("Open the chat that started this one")}
            >
              <I.repeat />
              <span className="chip-text">{tr("started by {title}", { title: props.parent.title })}</span>
            </Chip>
          )}
          {task.incognito && (
            <span className="chip incognito" data-tip={tr("Incognito: the agent runs in an empty box. It knows nothing of you, your files, your memory or this server; it has no connectors and no Taskdesk tools.")}>
              <I.incognito />
              <span className="chip-text">{tr("Incognito")}</span>
            </span>
          )}
        </div>
        <div className="chat-actions">
          {(() => {
            const n = (task.subagents ?? []).filter((a) => a.status === "running").length;
            return n > 0 && !props.panelOpen ? (
              <Chip
                className="sub-chip"
                onClick={props.onTogglePanel}
                data-tip={tr("Show subagents in the details panel · ⌘\\")}
              >
                <span className="td-shimmer-text">{n === 1 ? tr("{n} subagent", { n }) : tr("{n} subagents", { n })}</span>
              </Chip>
            ) : null;
          })()}
          {props.onServerBrowser && (
            <IconButton className="phone-only" onClick={props.onServerBrowser} label={tr("Server browser")}>
              <I.server />
            </IconButton>
          )}
          {/* Later and Archive stay one click away when the quick actions are hidden (a narrow header, a phone): an idle
              task always offers Archive, whatever its last message was (docs/cards.md). */}
          {laterArchive("head-compact")}
          {/* Quick actions as buttons while the header has room (CSS container query); the menu has them too. */}
          <div className="head-quick">
            {laterArchive("")}
          </div>
          {/* Details and the side panel take turns in the right column: both buttons always show (also in a narrow header). */}
          <div className="panel-toggles">
            <IconButton
              on={!!props.panelOpen}
              onClick={props.onTogglePanel}
              tip={tr("Details panel · ⌘\\")}
              label={tr("Details panel")}
            >
              <I.panel />
            </IconButton>
            {props.onToggleSidePanel && (
              <IconButton
                on={!!props.sidePanelOpen}
                onClick={props.onToggleSidePanel}
                tip={tr("Side panel · ⇧⌘\\")}
                label={tr("Side panel")}
              >
                <I.sidePanel />
              </IconButton>
            )}
          </div>
          <HeadMenu
            items={[
              ...(graph.goal ? [{
                icon: I.gauge,
                label: graph.hidden ? tr("Show graph") : tr("Hide graph"),
                run: graph.toggle,
              }] : []),
              ...(task.status !== "archived" ? [{ icon: I.clock, label: tr("Remind me later…"), keys: "H", run: props.onRemindCustom, off: !canDo(task, "remind") }] : []),
              {
                icon: task.status === "archived" ? I.unarchive : I.archive,
                label: task.status === "archived" ? tr("Unarchive") : tr(archiveKey(task)),
                keys: "E",
                run: props.onArchive,
                off: !canDo(task, task.status === "archived" ? "unarchive" : "archive"),
              },
              ...(isMultiplayer() && handoverShown(task, myId())
                ? [{ icon: I.people, label: task.ownerOffer ? tr("Cancel handover offer") : tr("Hand over to…"), keys: "⇧L", run: handover }]
                : []),
              // The side panel (its own header button, ⇧⌘\\), Details, the server browser and, in the developer view, the
              // terminal are in the header or the side panel's tools, not repeated here. No "Open in <CLI>" entry: Taskdesk
              // does not point people out of the app. An incognito task has no folder on the server: no terminal
              // (server/incognito.ts).
              ...(!task.incognito
                ? [
                    ...(!props.shellInPanel ? [{ icon: I.terminal, label: tr("Terminal in the chat folder"), keys: "T", run: props.onShell, off: !canDo(task, "terminal") }] : []),
                  ]
                : []),
              ...(props.onExport ? [{ icon: I.download, label: tr("Export as Markdown"), keys: "M", run: props.onExport }] : []),
              { icon: I.pencil, label: tr("Rename"), run: () => setRenaming(true), off: !canDo(task, "rename") },
            ]}
          />
        </div>
      </header>}
      {handoverOpen && <TaskHandoverDialog task={task} onClose={() => setHandoverOpen(false)} />}
      {!embedded && <ChatGraph graph={graph} />}
      {!embedded && (typeof props.top === "function" ? props.top() : props.top)}

      <div className="chat-row">
      <div className="chat-col">
      {finding && <ChatFind scrollRef={scrollRef} version={`${events?.length ?? 0}:${drawn}:${hasStream}`} onClose={() => setFinding(false)} />}
      <div
        className="chat-scroll"
        ref={scrollRef}
        onScroll={(e) => {
          scroll.onScroll();
          // A chat loaded in part counts one row more: scrolling up to its top loads the next older page.
          if (wantsMore(e.currentTarget.scrollTop, drawn, items.length + (older > 0 ? 1 : 0))) showEarlier();
        }}
      >
        <div className="chat-body-wrap">
        <div className="chat-body">
          {!events && props.loadError ? (
            <div className="chat-load-failed" role="alert">
              <strong>{tr("The chat did not load")}</strong>
              <span>{props.loadError}</span>
              {props.onRetryLoad && <Button size="sm" onClick={props.onRetryLoad}>{tr("Try again")}</Button>}
            </div>
          ) : !events ? (
            <ChatSkeleton label={tr("Loading…")} />
          ) : (
            <>
              {(hiddenRows > 0 || older > 0) && (
                <div className="chat-earlier">
                  <Button size="sm" variant="ghost" onClick={showEarlier} data-tip={tr("Scrolling up shows them too")}>
                    {hiddenRows === 0 ? tr("Show earlier items") : hiddenRows === 1 ? tr("Show 1 earlier item") : tr("Show {n} earlier items", { n: Math.min(hiddenRows, MORE) })}
                  </Button>
                </div>
              )}
              {rowsEl}
            </>
          )}
          {liveRows}
          {/* An approval this task waits for (1Password, a card, a protected account, an SMS code): Touch ID / iPhone. */}
          {task.id && <SiteLoginRequests taskId={task.id} />}
          {/* What needs the person: the open card, the last thing in the stream; folded to one line once the person
              sent something while it stays open. */}
          {folded && openCard ? (
            <FoldedOpenCard card={openCard} onOpen={unfold} />
          ) : (
            <OpenCards
              task={task}
              events={events ?? []}
              dock={dock}
              // A pick never takes the reply box's text along: the text stays until it is sent or deleted.
              note=""
              onPick={(reply, askId, note) => {
                if (note) {
                  setDraft("");
                  props.onCloseComposer();
                }
                scroll.follow();
                props.onPick?.(reply, askId, note);
              }}
              onProposal={(reply, askId) => props.onReply(reply, "continue", askId)}
              onAnswer={(reply, askId) => {
                scroll.follow();
                void props.onReply(reply, "continue", askId);
              }}
              onCommand={props.onCommand}
              onExplain={onExplain}
              onRemind={props.onRemind}
              onArchive={props.onArchive}
              onUndo={props.onUndo}
              onCloseStack={props.onCloseStack}
              onNext={(i, note) => {
                if (note) {
                  setDraft("");
                  props.onCloseComposer();
                }
                scroll.follow();
                props.onNext(i, note);
              }}
              onNextMany={(idx, note) => {
                if (note) {
                  setDraft("");
                  props.onCloseComposer();
                }
                props.onNextMany(idx, note);
              }}
              onTodo={props.onTodo}
              onWrite={onWriteOnce}
            />
          )}
          {task.pending === "limit" && task.status === "input" && (
            <div className="limit-banner">
              <span>
                {task.limitNoModel
                  ? tr("No AI model is connected yet. Connect one, then reply to go on.")
                  : task.limitLogin
                  ? tr("Claude login expired.")
                  : task.limitRemoved
                  ? tr("{provider} was removed. Pick another model to go on.", { provider: task.limitRemoved })
                  : task.limitFailed
                  ? tr("{provider} could not finish the turn. Taskdesk goes on when another subscription has room.", { provider: task.limitFailed })
                  : creditOffers.length > 0
                    ? tr("Usage limit reached on all resetting providers. Continue with a credit-based provider or switch account.")
                    : task.limitSignedOut && task.incognito && task.provider && task.provider !== "claude"
                      ? tr("{provider} needs an API key in an incognito chat: its sign-in stays out of the box. Add a key (⇧A → {provider} → API key) or start the chat without incognito.", { provider: currentProviderName })
                    : task.limitSignedOut && task.provider && task.provider !== "claude"
                      ? tr("{provider} is not signed in here. Sign in (⇧A → {provider}) or switch the provider, then reply to go on.", { provider: currentProviderName })
                    : task.provider && task.provider !== "claude"
                      ? tr("{provider} hit its usage limit. Switch the account or provider and the chat goes on.", { provider: currentProviderName })
                      : tr("The Claude account hit its usage limit. Switch the account and the chat goes on.")}
              </span>
              <div className="limit-banner-acts">
                {task.limitLogin && isMine(task) && isMultiplayer() && <SignInAgain key={task.id} account={task.account} open={props.onOpenTask} />}
                {fallbackOffers.map((p, i) => {
                  const bal = isCreditOffer(p) ? creditBalance(p.status) : null;
                  return (
                    <Button
                      key={p.id}
                      variant={i === 0 ? "primary" : "outline"}
                      disabled={switchingTo !== null}
                      onClick={() => {
                        setSwitchingTo(p.id);
                        const was = { provider: task.provider ?? "claude", model: task.model ?? "" };
                        record(tr("Switched to {name}", { name: p.name ?? p.id }), () => api.setModel(task.id, was.provider, was.model));
                        void api.setModel(task.id, p.id, "").catch((e) => {
                          setSwitchingTo(null);
                          flashNote((e as Error).message);
                        });
                      }}
                    >
                      {switchingTo === p.id ? tr("Switching to {name}…", { name: p.name }) : `${tr("Continue on {name}", { name: p.name })}${bal ? ` (${bal})` : ""}`}
                    </Button>
                  );
                })}
                <Button
                  variant={fallbackOffers.length > 0 ? "outline" : "primary"}
                  disabled={switchingTo !== null}
                  onClick={props.onSwitchAccount}
                  kbd="⇧A"
                >
                  {task.limitNoModel ? tr("Connect a model") : task.limitLogin && !isMultiplayer() ? tr("Sign in again") : tr("Switch account")}
                </Button>
              </div>
            </div>
          )}
        </div>
        </div>
        <NewMessagesPill count={scroll.newCount} onClick={scroll.toBottom} />
      </div>
      <div className="chat-foot">
      <div className="chat-foot-main">
        {composing && strip}
        {composing && (
          // Its state as classes, not `:has()` in the CSS (the box changes on every key; styles.css).
          <ChatComposer
            className={`${voice.recording || hold.phase === "dictating" ? "voicing " : ""}${canSend || dictation.working ? "can-send" : ""}`.trim()}
            textareaRef={composerRef}
            textareaClassName={[liveText && !draft ? "has-live" : "", hold.phase === "dictating" ? "dictating" : "", hold.phase === "polishing" ? "polishing" : ""].filter(Boolean).join(" ") || undefined}
            autoFocus={!props.onBack}
            onFocus={(e) => {
              const n = e.currentTarget.value.length;
              e.currentTarget.setSelectionRange(n, n);
            }}
            onPaste={files.onPaste}
            value={draft}
            placeholder={
              task.status === "archived"
                ? tr("Reply to reopen this chat")
                : focused
                  ? wantsText(focused)
                    ? focused.input?.placeholder || tr("Your answer…")
                    : tr("Your answer…")
                  : dock?.done
                    ? tr("Reply to keep going…")
                    : task.busy
                      ? tr("Message the agent while it works")
                      : tr("Reply")
            }
            rows={Math.min(10, Math.max(1, draft.split("\n").length))}
            onChange={(e) => {
              setDraft(e.target.value);
              // "@" at the start of a word opens the folder picker (folderrefs.ts).
              const ne = e.nativeEvent as InputEvent;
              const at = ne.inputType === "insertText" && ne.data === "@" ? atTrigger(e.target.value, e.target.selectionStart) : -1;
              if (at >= 0) setFolderPick({ from: at, to: at + 1 });
            }}
            onKeyDown={(e) => {
              // A quote (quote.ts): ⌥↑ / ⌥↓ quote an older / newer message (esc drops it: DROP_QUOTE).
              if (e.altKey && !e.metaKey && !e.ctrlKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                e.preventDefault();
                moveQuote(e.key === "ArrowUp" ? -1 : 1);
                return;
              }
              if (slashItems && !e.altKey && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
                const n = slashItems.length;
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setSlashOff(draft);
                  return;
                }
                if (n && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                  e.preventDefault();
                  setSlashSel((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
                  return;
                }
                if (n && e.key === "Tab" && !e.shiftKey) {
                  e.preventDefault();
                  setDraft(`/${slashItems[Math.min(slashSel, n - 1)].name} `);
                  return;
                }
                if (n && e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  pickSlash(slashItems[Math.min(slashSel, n - 1)]);
                  return;
                }
              }
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                void send();
              }
            }}
            top={
              <>
                {quote && (
                  <QuoteBlock
                    quote={quote}
                    source={quotable.find((e) => e.id === quote.id)?.text}
                    onClick={() => scrollToEvent(quote.id) || flashNote(tr("That message is no longer in this chat"))}
                    onRemove={() => {
                      setQuote(null);
                      composerRef.current?.focus();
                    }}
                  />
                )}
                {slashItems && <SlashMenu items={slashItems} selected={slashSel} onPick={pickSlash} onHover={setSlashSel} />}
                {folderPick && (
                  <FolderRefPicker
                    base={task.cwd}
                    onPick={pickFolder}
                    onClose={() => {
                      setFolderPick(null);
                      requestAnimationFrame(() => composerRef.current?.focus());
                    }}
                  />
                )}
              </>
            }
            afterText={
              <>
                <VoiceLive text={liveText} onFocus={() => composerRef.current?.focus()} />
                <RefChips
                  target={composerRef}
                  text={draft}
                  images={files.previews}
                  picks={files.pickNames}
                  onMove={(text, caret) => {
                    setDraft(text);
                    requestAnimationFrame(() => {
                      composerRef.current?.focus();
                      composerRef.current?.setSelectionRange(caret, caret);
                    });
                  }}
                />
                {/* Attached images sit under the text (the chips in the text name them). */}
                {files.chips}
                <VoiceError voice={voice} />
              </>
            }
            left={
              <>
                <IconButton size="sm" onClick={files.pick} tip={tr("Attach files · or drop or paste them")} label={tr("Attach files")}>
                  <I.clip />
                </IconButton>
                <Camera add={files.add} />
                {/* The model and its reasoning, in the reply box. */}
                <ModelTrigger task={task} align="start" />
                {task.chrome && <span className="chip tiny">Chrome</span>}
              </>
            }
            right={
              <>
                {/* Dictation as one pill next to the send button: recording (× · time · wave · ✓), then
                    "Transcribing…" until the text is in the box; ↵ meanwhile sends it once it is ready. */}
                {voice.recording ? <VoiceBar voice={voice} /> : hold.phase === "dictating" ? <HoldBar started={hold.started} levels={hold.levels} /> : hold.phase === "polishing" ? (
                  <div className="voice-pill" role="status" aria-label={tr("Transcribing…")}>
                    <span className="voice-pill-text td-shimmer-text">{tr("Transcribing…")}</span>
                  </div>
                ) : (
                  <DictationState box={task.id} />
                )}
                {/* The mic sits next to the send button; while its text is written down the pill takes its place. */}
                {!dictation.working && !hold.phase && <VoiceMic voice={voice} />}
                {voice.recording ? null : task.busy && !draft.trim() && !files.items.length && !dictation.working ? (
                  <IconButton className="send stop" onClick={() => actions.stop(task)} tip={tr("Stop · X")} data-hint="stop" label={tr("Stop")}>
                    <I.stop />
                  </IconButton>
                ) : (
                  <IconButton
                    className="send"
                    disabled={!canSend && !dictation.working}
                    onClick={() => void send()}
                    tip={dictation.working ? tr("Send: the dictated text goes once it is written down · ↵") : focused ? tr("Answer this card · ↵ (⇧↵ new line, esc closes)") : tr("Send · ↵ (⇧↵ new line, esc closes)")}
                    label={tr("Send")}
                  >
                    <I.arrowUp />
                  </IconButton>
                )}
              </>
            }
          />
        )}
        {/* The file input stays mounted open or closed, so a pick from the closed box still lands. */}
        {files.picker}
        {!composing && (
          // Closed, the reply box is one quiet field: a click or ↵ opens it. Attach (left) and the mic (right) sit in it
          // and work at once; the model picker shows only in the open box. The other keys (E, H, J/K, ?) are in the
          // header's tooltips and the ? help.
          <div className="reply-stub">
            {/* The steps' tab sits on the field only, so it joins it as it joins the open reply box. */}
            <div className="reply-stub-main">
            {strip}
            <div className="reply-stub-box">
              <IconButton
                size="sm"
                className="reply-stub-attach"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  files.pick();
                  onOpenComposer();
                }}
                tip={tr("Attach files · or drop or paste them")}
                label={tr("Attach files")}
              >
                <I.clip />
              </IconButton>
              <Button variant="ghost" className="reply-stub-field" data-hint="reply" onClick={onOpenComposer} tip={tr("Write · ↵")} kbd="↵">
                <span className="reply-stub-text">{draft.trim() ? draft.trim().split("\n")[0] : dock?.done ? tr("Reply to keep going") : task.status === "archived" ? tr("Reply to reopen this chat") : tr("Reply")}</span>
              </Button>
              {/* One click on the mic opens the box and dictates (#24). */}
              {!dictation.working && <VoiceMic voice={voice} onStart={onOpenComposer} />}
            </div>
            </div>
          </div>
        )}
      </div>
      </div>
      </div>
      </div>
    </div>
    </EmbeddedChat.Provider>
  );
}

function TaskHandoverDialog({ task, onClose }: { task: Task; onClose: () => void }) {
  const tr = useT();
  const people = (getMe().people ?? []).filter((p) => p.id !== task.owner);
  const [to, setTo] = useState(people[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const offer = async () => {
    if (!to) return;
    setBusy(true);
    try {
      await api.handoverTask(task.id, to);
      flashNote(tr("Handover offered to {name}. They can accept it in this chat.", { name: personName(to) }));
      onClose();
    } catch (e) {
      flashNote((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Dialog aria-label={tr("Hand over chat")} onClose={() => !busy && onClose()}>
      <h2>{tr("Hand over chat")}</h2>
      <p className="dialog-lede">{tr("Choose a person on this shared Taskdesk. Ownership changes only after they accept. If the chat is running, it moves when the turn ends. Scheduled runs pause until they review them.")}</p>
      {people.length ? (
        <Select
          value={to}
          ariaLabel={tr("Person")}
          withIcon
          onChange={setTo}
          options={people.map((p) => ({ value: p.id, label: p.name, icon: <Avatar person={p.id} size={18} /> }))}
        />
      ) : (
        <p className="muted">{tr("There is no one else on this Taskdesk to hand the chat to.")}</p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={onClose}>{tr("Cancel")}</Button>
        <Button variant="primary" busy={busy} disabled={!to || !people.length} onClick={() => void offer()}>{tr("Offer handover")}</Button>
      </div>
    </Dialog>
  );
}

/** The task header's ⋯ menu: the rare actions (terminal, Claude Code, server browser, tiling, rename), each with its key. */
function HeadMenu({ items }: { items: { icon?: () => ReactNode; label: string; keys?: string; hint?: string; off?: boolean; run: () => void }[] }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  return (
    <span className="rowmenu head-menu">
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <IconButton className={open ? "on" : undefined} label={tr("More actions")} tip={open ? "" : tr("More")}>
            <I.more />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="head-menu-list">
          {items.map((it) => (
            <DropdownMenuItem key={it.label} disabled={it.off} title={it.hint} onSelect={() => it.run()} aria-keyshortcuts={ariaKeys(it.keys)}>
              {it.icon && (
                <span className="head-menu-ico" aria-hidden>
                  <it.icon />
                </span>
              )}
              <span className="head-menu-label">{it.label}</span>
              {it.keys && <Kbd hint>{it.keys}</Kbd>}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

/** What a next step does, under its label: its description, or (older cards without one) the message it sends or the
 *  start of the new task's prompt, so a button never shows only a label. */
export function stepText(s: { description?: string; kind: string; reply?: string; prompt?: string; label: string }): string {
  if (s.description?.trim()) return s.description.trim();
  const text = (s.kind === 'new' ? s.prompt : s.reply)?.trim() ?? '';
  if (!text || text === s.label) return '';
  return text.length > 220 ? `${text.slice(0, 217).trimEnd()}…` : text;
}

/** The agent's streamed text while it writes: the only part of the app that draws on each delta (streamstore.ts). It
 *  keeps the chat at the bottom while the person has not scrolled up (`stick`). */
function StreamBubble({ taskId, scrollRef, stick }: { taskId: string; scrollRef: React.RefObject<HTMLDivElement | null>; stick: React.RefObject<boolean> }) {
  const text = useStream(taskId);
  useEffect(() => stickToEnd(scrollRef.current, () => !!stick.current), [text, scrollRef, stick]);
  return text ? <Md text={text} className="msg-agent streaming" /> : null;
}

/** "Start now" on a task that waits for room: it shimmers until the server took it, and a refusal shows as a toast. */
function StartNowButton({ taskId, inline }: { taskId: string; inline?: boolean }) {
  const tr = useT();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="ghost"
      size="sm"
      className="wait-start"
      busy={busy}
      onClick={() => {
        setBusy(true);
        api
          .startNow(taskId)
          .catch((e: Error) => flashNote(e.message))
          .finally(() => setBusy(false));
      }}
      tip={tr("Start now on this server · S")}
    >
      {inline ? tr("Start now anyway") : tr("Start now")}
    </Button>
  );
}
