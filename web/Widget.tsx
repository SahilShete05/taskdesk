// An inline widget in the chat (the agent's `widget` tool), shown like a Conductor artifact: one card with its title,
// Download and Full screen in its head, the agent's HTML in a sandboxed frame below (widget.ts). A whole page shows at
// the chat's width in a fixed shape (16:9 unless the page or the tool says otherwise); a fragment grows to its height.
// Full screen has Comment (C): click an element, write a note, and "Add to reply" puts all notes into the reply box.
// A button in the HTML that calls taskdesk.prompt() puts its text into the reply box too. Never sent by itself.
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api.ts";
import { I } from "./icons.tsx";
import { previewLink } from "./links.ts";
import { PublishButton } from "./Publish.tsx";
import { ago } from "./md.tsx";
import { commentsText, embedAspect, fileName, readWidgetMsg, widgetDoc, type Picked, type WidgetComment, type WidgetTheme, type WidgetVersion } from "./widget.ts";
import { isTyping } from "./typing.ts";
import { useT } from "./i18n.ts";
import { isDark, useIsDark } from "./theme.ts";
import { Count, Button, IconButton, Select } from "./ui.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { Dialog, DialogContent, DialogPortal, DialogTitle } from "./components/ui/dialog.tsx";

function theme(): WidgetTheme {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  return {
    ink: v("--ink", "#1c1917"),
    muted: v("--ink-muted", "#5c554f"),
    line: v("--line", "#e7e4de"),
    surface: v("--surface", "#fff"),
    soft: v("--sidebar", "#f4f3ef"),
    accent: v("--info", "#4a5f7a"),
    add: v("--add", "#15803d"),
    del: v("--del", "#b42318"),
    font: getComputedStyle(document.body).fontFamily || "system-ui, sans-serif",
    dark: isDark(),
  };
}

function draft(taskId: string, text: string) {
  // Into the reply box (in front of what is typed), never sent by itself.
  window.dispatchEvent(new CustomEvent("taskdesk:draft", { detail: { taskId, text } }));
}

type FrameProps = { html: string; id: string; taskId: string; fill?: boolean; picking?: boolean; onPick?: (p: Picked, frame: DOMRect) => void; frameRef?: React.RefObject<HTMLIFrameElement | null> };

function Frame({ html, id, taskId, fill, picking, onPick, frameRef }: FrameProps) {
  const own = useRef<HTMLIFrameElement>(null);
  const ref = frameRef ?? own;
  const [height, setHeight] = useState(120);
  const dark = useIsDark();
  const doc = useMemo(() => widgetDoc(html, id, theme()), [html, id, dark]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== ref.current?.contentWindow) return;
      const m = readWidgetMsg(e.data, id);
      if (!m) return;
      if ("height" in m) setHeight(m.height);
      else if ("picked" in m) pickRef.current?.(m.picked, ref.current!.getBoundingClientRect());
      else draft(taskId, m.prompt);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [id, taskId, ref]);
  useEffect(() => {
    ref.current?.contentWindow?.postMessage({ taskdeskWidget: id, pick: !!picking }, "*");
  }, [picking, id, ref]);
  return (
    <iframe
      ref={ref}
      className="wdg-frame"
      title="Widget" // i18n-ignore: the same word in German
      sandbox="allow-scripts"
      srcDoc={doc}
      style={fill ? undefined : { height }}
      referrerPolicy="no-referrer"
    />
  );
}

function download(title: string, html: string) {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName(title);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function FullView({ id: startId, taskId, title, versions, onClose }: { id: string; taskId: string; title: string; versions: WidgetVersion[]; onClose: () => void }) {
  // Like Conductor's top bar: the title, which version ("Latest" or vN, oldest is v1) and when it was made.
  const tr = useT();
  const [id, setId] = useState(startId);
  const cur = versions.find((v) => v.id === id) ?? versions[versions.length - 1];
  const html = cur.html;
  const latest = cur === versions[versions.length - 1];
  const [picking, setPicking] = useState(false);
  const [comments, setComments] = useState<WidgetComment[]>([]);
  const [open, setOpen] = useState<{ n: number; label: string; x: number; y: number } | null>(null);
  const [text, setText] = useState("");
  const frame = useRef<HTMLIFrameElement>(null);
  const tell = (m: Record<string, unknown>) => frame.current?.contentWindow?.postMessage({ taskdeskWidget: id, ...m }, "*");
  const save = () => {
    if (!open) return;
    if (text.trim()) setComments((cs) => [...cs.filter((c) => c.n !== open.n), { n: open.n, label: open.label, text: text.trim() }]);
    else tell({ unpin: open.n });
    setOpen(null);
    setText("");
  };
  const drop = (n: number) => {
    tell({ unpin: n });
    setComments((cs) => cs.filter((c) => c.n !== n));
    if (open?.n === n) setOpen(null);
  };
  const toReply = () => {
    const t = commentsText(title, comments);
    if (t) draft(taskId, t);
    tell({ unpinAll: true });
    setComments([]);
    onClose();
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = isTyping(e);
      if (e.key === "Escape") {
        e.stopPropagation();
        if (open) { tell({ unpin: open.n }); setOpen(null); setText(""); }
        else if (picking) setPicking(false);
        else onClose();
      } else if (!typing && (e.key === "c" || e.key === "C") && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        setPicking((p) => !p);
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  return (
    // shadcn's Dialog (Radix): focus stays inside, the app under it is inert. Esc is this view's own (the window
    // listener above: a note, then commenting, then the view).
    <Dialog open onOpenChange={(o) => !o && onClose()}>
    <DialogPortal>
    <DialogContent className="wdg-full" aria-describedby={undefined} onEscapeKeyDown={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()}>
      <div className="wdg-full-head">
        <DialogTitle asChild>
          <span className="wdg-full-title">{title}</span>
        </DialogTitle>
        {versions.length > 1 ? (
          <Select className="wdg-ver" value={cur.id} onChange={(v) => { tell({ unpinAll: true }); setComments([]); setOpen(null); setId(v); }} ariaLabel={tr("Version")} options={versions.map((v, i) => ({ value: v.id, label: i === versions.length - 1 ? tr("Latest") : `v${i + 1}` }))} />
        ) : (
          <span className="wdg-ver-one">{tr("Latest")}</span>
        )}
        <span className="wdg-made">{ago(cur.at) === tr("now") ? (latest ? tr("Created just now") : tr("Made just now")) : latest ? tr("Created {t} ago", { t: ago(cur.at) }) : tr("Made {t} ago", { t: ago(cur.at) })}</span>
        <span className="wdg-spacer" />
        <PublishButton taskId={taskId} title={title} event={cur.id} />
        <IconButton on={picking} className={picking ? "on" : undefined} onClick={() => setPicking((p) => !p)} tip={picking ? tr("Commenting: click an element · C") : tr("Comment on an element · C")} label={tr("Comment")}>
          <I.message />
        </IconButton>
        <IconButton onClick={() => download(title, html)} tip={tr("Download")} label={tr("Download")}>
          <I.download />
        </IconButton>
        <IconButton onClick={onClose} tip={tr("Close · Esc")} label={tr("Close")}>
          <I.close />
        </IconButton>
      </div>
      <div className="wdg-full-body">
        <Frame
          key={cur.id}
          html={html}
          id={cur.id}
          taskId={taskId}
          fill
          picking={picking}
          frameRef={frame}
          onPick={(p, r) => {
            if (open) save();
            setText("");
            setOpen({ n: p.n, label: p.label, x: Math.min(r.left + p.x + 14, window.innerWidth - 340), y: Math.min(r.top + p.y + 14, window.innerHeight - 140) });
          }}
        />
        {open && (
          <div className="wdg-note" style={{ left: open.x, top: open.y }}>
            <div className="wdg-note-label">{open.n} · {open.label}</div>
            <Textarea
              bare
              aria-label={tr("What should change here?")}
              autoFocus
              rows={2}
              value={text}
              placeholder={tr("What should change here?")}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); save(); }
              }}
            />
            <div className="wdg-note-row">
              <IconButton size="sm" onClick={() => drop(open.n)} tip={tr("Delete")} label={tr("Delete")}><I.trash /></IconButton>
              <Button variant="primary" size="sm" onClick={save}>{tr("Save ↵")}</Button>
            </div>
          </div>
        )}
        {comments.length > 0 && (
          <div className="wdg-comments">
            <ol>
              {comments.map((c) => (
                <li key={c.n}>
                  <Count size="step" className="wdg-pin">{c.n}</Count>
                  <span className="wdg-c-text"><b>{c.label}</b> {c.text}</span>
                  <IconButton size="sm" onClick={() => drop(c.n)} label={tr("Delete")}><I.close /></IconButton>
                </li>
              ))}
            </ol>
            <Button variant="primary" onClick={toReply}>{comments.length === 1 ? tr("Add comment to reply") : tr("Add {n} comments to reply", { n: comments.length })}</Button>
          </div>
        )}
      </div>
    </DialogContent>
    </DialogPortal>
    </Dialog>
  );
}

/** Opens a widget page in the local browser beside the chat (its own address, server/widgetpreview.ts). */
async function openInPreview(taskId: string, id: string, title: string, url: string | undefined) {
  // Asked each time: the server's address stays the same, but a stored one may be gone (an old token).
  const u = (await api.widgetLocalBrowser(taskId, id).then((r) => r.url, () => null)) ?? url;
  if (u) previewLink({ label: title, url: u });
}

export function WidgetCard({ id, taskId, title, html, folded, aspect, at, versions, url }: { id: string; taskId: string; title: string; html: string; folded?: boolean; aspect?: string; at?: number; versions?: WidgetVersion[]; url?: string }) {
  const all = versions?.some((v) => v.id === id) ? versions : [...(versions ?? []), { id, at: at ?? Date.now(), html }];
  const n = all.findIndex((v) => v.id === id);
  const tr = useT();
  const [open, setOpen] = useState(!folded);
  const [full, setFull] = useState(false);
  const shape = embedAspect(html, aspect);
  return (
    <div className={`wdg${shape ? " wdg-page" : ""}`}>
      <div className="wdg-card">
        <div className="wdg-head">
          <Button variant="ghost" className="wdg-open" onClick={() => setFull(true)} tip={tr("Open full screen")}>
            <I.artifact />
            <span className="wdg-title">{title}</span>
            {all.length > 1 && <span className="wdg-vtag">{n === all.length - 1 ? tr("Latest") : `v${n + 1}`}</span>}
          </Button>
          <Button size="sm" variant="primary" className="wdg-preview" onClick={() => void openInPreview(taskId, id, title, url)} tip={tr("Open in the local browser")}>
            {tr("Open in the local browser")}
          </Button>
          <IconButton size="sm" onClick={() => download(title, html)} tip={tr("Download")} label={tr("Download")}>
            <I.download />
          </IconButton>
          <IconButton size="sm" onClick={() => setFull(true)} tip={tr("Full screen, comment on it")} label={tr("Full screen")}>
            <I.expand />
          </IconButton>
          <IconButton size="sm" className={`wdg-fold${open ? " open" : ""}`} onClick={() => setOpen((o) => !o)} aria-expanded={open} tip={open ? tr("Fold") : tr("Show")} label={open ? tr("Fold") : tr("Show")}>
            <I.chevron />
          </IconButton>
        </div>
        {open && !full && (
          <div className="wdg-body" style={shape ? { aspectRatio: shape.replace(":", " / ") } : undefined}>
            <Frame html={html} id={id} taskId={taskId} fill={!!shape} />
          </div>
        )}
      </div>
      {full && <FullView id={id} taskId={taskId} title={title} versions={all} onClose={() => setFull(false)} />}
    </div>
  );
}

/** A small, still picture of a widget page for the Artifacts tab: the page drawn at 1280 px wide and scaled down
 *  to the tile. Not clickable inside (the tile opens it full screen). */
export function WidgetThumb({ id, html }: { id: string; html: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.2);
  const dark = useIsDark();
  const doc = useMemo(() => widgetDoc(html, `${id}-thumb`, theme()), [html, id, dark]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / 1280));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="art-thumb-frame" ref={box}>
      <iframe title="" tabIndex={-1} aria-hidden sandbox="allow-scripts" srcDoc={doc} referrerPolicy="no-referrer" loading="lazy" style={{ width: 1280, height: 800, transform: `scale(${scale})` }} />
    </div>
  );
}
