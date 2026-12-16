import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, type Upload } from './api.ts';
import { I } from './icons.tsx';
import { useT } from './i18n.ts';
import { Lightbox, mediaSrc } from './Lightbox.tsx';
import { dropSpot, fileLine, moveRef, plainRefs, refNextTo, refParts, snapSelection } from './imagerefs.ts';
import { pickBlock, pickName, type Picked } from './picker.ts';
import { Count, CloseX, IconButton } from "./ui.tsx";

/** `pick`: an element picked in the local browser (picker.ts); the image is its screenshot. */
type Item = { key: string; name: string; size: number; preview?: string; upload?: Upload; error?: string; pick?: Picked; pickOnly?: boolean };

const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** What the composer does when images come and go: put "[image #n]" into its text, take it out again (imagerefs.ts). */
/** `onDrop`: files were dropped on the zone; called before they are added, so the composer can take the focus first
 *  (the "[image #n]" labels then go in at its cursor, and the person can type at once). */
type RefHooks = { onImage?: (n: number) => void; onImageRemoved?: (n: number) => void; onDrop?: () => void };

/** What the reply box keeps of its uploaded files (local storage, per task), so a reload or another task in between
 *  does not lose them while the draft's "[image #n]" still names them. Files still uploading are not kept. */
type Kept = { name: string; size: number; image: boolean; upload: Upload; pick?: Picked };
export const keptKey = (taskId: string) => `files:${taskId}`;

function readKept(key?: string): Item[] {
  if (!key) return [];
  try {
    const list = JSON.parse(localStorage.getItem(key) ?? '[]') as Kept[];
    if (!Array.isArray(list)) return [];
    return list
      .filter((k) => k && typeof k.upload?.path === 'string')
      .map((k, i) => ({ key: `kept-${i}-${k.upload.path}`, name: k.name, size: k.size, upload: k.upload, preview: k.image ? mediaSrc(k.upload.path) : undefined, ...(k.pick ? { pick: k.pick } : {}) }));
  } catch {
    return [];
  }
}

function writeKept(key: string, items: Item[]) {
  const list: Kept[] = items.filter((it) => it.upload).map((it) => ({ name: it.name, size: it.size, image: !!it.preview, upload: it.upload!, ...(it.pick ? { pick: it.pick } : {}) }));
  try {
    if (list.length) localStorage.setItem(key, JSON.stringify(list));
    else localStorage.removeItem(key);
  } catch {
    // storage blocked
  }
}

const revoke = (url?: string) => url?.startsWith('blob:') && URL.revokeObjectURL(url);

/** Files the person drops, pastes or picks for a message. They upload at once; the message then names their paths
 *  (images with their number, so "[image #2]" in the text names one file). */
export function useAttachments(hooks: RefHooks = {}, keep?: string) {
  const tr = useT();
  const hooksRef = useRef(hooks);
  hooksRef.current = hooks;
  const [items, setItems] = useState<Item[]>(() => readKept(keep));
  // How many images are attached now: an image added gets the next number at once (before React renders).
  const imageCount = useRef(-1);
  if (imageCount.current < 0) imageCount.current = items.filter((it) => it.preview).length;
  // `keep`: the uploaded files stay in local storage under this key until the message is sent or they are removed.
  useEffect(() => {
    if (keep) writeKept(keep, items);
  }, [keep, items]);
  const [dragging, setDragging] = useState(false);
  // The composer's image open in the lightbox (its index among the images) and where its tile sits.
  const [open, setOpen] = useState<{ i: number; from: DOMRect } | null>(null);
  const depth = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  // Each upload's promise: a message can be sent before its uploads end (see `settled`).
  const uploads = useRef(new Map<string, Promise<Upload | null>>());

  const add = useCallback((files: FileList | File[] | null, opts: { pick?: Picked } = {}) => {
    for (const file of Array.from(files ?? [])) {
      const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const preview = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined;
      setItems((list) => [...list, { key, name: file.name || tr('Pasted image'), size: file.size, preview, ...(opts.pick ? { pick: opts.pick } : {}) }]);
      if (preview) hooksRef.current.onImage?.(++imageCount.current);
      const p = api.upload(file).then(
        (u) => (setItems((list) => list.map((it) => (it.key === key ? { ...it, upload: u } : it))), u),
        (e: Error) => (setItems((list) => list.map((it) => (it.key === key ? { ...it, error: e.message } : it))), null),
      );
      uploads.current.set(key, p);
    }
  }, []);

  /** Files already uploaded come back into the box (a queued message taken back to edit). The text already names its
   *  images, so no "[image #n]" goes in; returns how many images were there before, to number the new ones after. */
  const restore = useCallback((files: { path: string; image: boolean }[]) => {
    const before = imageCount.current;
    const now = Date.now();
    const back: Item[] = files.map((f, i) => {
      const name = f.path.split('/').pop() || f.path;
      return { key: `back-${now}-${i}`, name, size: 0, upload: { path: f.path, name, size: 0 }, ...(f.image ? { preview: mediaSrc(f.path) } : {}) };
    });
    imageCount.current += back.filter((it) => it.preview).length;
    setItems((list) => [...list, ...back]);
    return before;
  }, []);

  /** An element picked without a screenshot (out of view, or a page Taskdesk cannot take a picture of): a chip only. */
  const addPick = useCallback((pick: Picked) => {
    const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setItems((list) => [...list, { key, name: pick.selector, size: 0, pick, pickOnly: true }]);
  }, []);

  /** A comment typed later on a picked element that has no picture (a chip only): it travels with the element. */
  const commentPick = useCallback((pick: Picked, comment: string) => {
    setItems((list) => list.map((it) => (it.pick === pick ? { ...it, pick: { ...pick, comment } } : it)));
  }, []);

  const remove = (key: string) => {
    setOpen(null);
    const images = items.filter((x) => x.preview);
    const n = images.findIndex((x) => x.key === key) + 1;
    if (n > 0) {
      imageCount.current = Math.max(0, imageCount.current - 1);
      hooksRef.current.onImageRemoved?.(n);
    }
    setItems((list) => {
      const it = list.find((x) => x.key === key);
      revoke(it?.preview);
      uploads.current.delete(key);
      return list.filter((x) => x.key !== key);
    });
  };
  /** Images whose label was deleted from the text: their tiles go too (several at once, highest number first). */
  const removeImages = (ns: number[]) => {
    const images = items.filter((x) => x.preview);
    const keys = new Set<string>();
    for (const n of ns) if (images[n - 1]) keys.add(images[n - 1].key);
    if (!keys.size) return;
    setOpen(null);
    imageCount.current = Math.max(0, imageCount.current - keys.size);
    for (const n of ns) if (images[n - 1]) hooksRef.current.onImageRemoved?.(n);
    setItems((list) =>
      list.filter((it) => {
        if (!keys.has(it.key)) return true;
        revoke(it.preview);
        uploads.current.delete(it.key);
        return false;
      }),
    );
  };
  /** `hold`: the previews stay alive, since a send that waits for its uploads may put the files back (`putBack`). */
  const clear = (hold = false) => {
    if (keep) writeKept(keep, []); // Starting a task can unmount the composer before its effect runs.
    setOpen(null);
    imageCount.current = 0;
    if (!hold) items.forEach((it) => revoke(it.preview));
    uploads.current.clear();
    setItems([]);
  };
  /** Files of a send whose upload failed come back into the box (in front of any added since), the failed ones
   *  marked with their error, so the person can remove or add them again and send once more (#2971). */
  const putBack = useCallback((back: Item[]) => {
    imageCount.current += back.filter((it) => it.preview).length;
    setItems((list) => [...back, ...list]);
  }, []);

  const uploading = items.some((it) => !it.upload && !it.error && !it.pickOnly);
  const ready = items.filter((it) => it.upload);

  /** The message text with the uploaded files listed for the agent. */
  // An image's number is its place among the images, as on its tile.
  const numberOf = (it: Item) => (it.preview ? items.filter((x) => x.preview).indexOf(it) + 1 : undefined);
  // The picked elements' block (picker.ts), between the text and the file list; an element whose screenshot did not
  // upload is still described, without an image number.
  const picksOf = (list: Item[], uploaded: (it: Item) => boolean) =>
    pickBlock(list.filter((it) => it.pick).map((it) => ({ pick: it.pick!, n: uploaded(it) ? (numberOf(it) ?? 0) : 0 })));
  const withPicks = (text: string, block: string) => (block ? `${text}\n\n${block}`.trim() : text);
  const compose = (typed: string) => {
    const text = plainRefs(typed);
    const withBlock = withPicks(text, picksOf(items, (it) => !!it.upload));
    if (!ready.length) return withBlock;
    const list = ready.map((it) => fileLine(it.upload!.path, numberOf(it))).join('\n');
    return `${withBlock}\n\nAttached files (open them with the Read tool):\n${list}`.trim();
  };

  /**
   * The message text once every file is uploaded (failed ones left out). For a message that goes before its uploads
   * end: the UI moves on at once, the send waits for this in the background.
   */
  const settled = () => {
    const live = items.filter((it) => !it.error && !it.pickOnly);
    const pending = live.map((it) => Promise.resolve(it.upload ?? uploads.current.get(it.key) ?? null));
    const snapshot = items;
    return async (typed: string) => {
      const text = plainRefs(typed);
      const got = await Promise.all(pending);
      // An upload that failed while the message waited: the message does not go without it (#2971). The files come
      // back into the box (the failed ones marked) and the caller keeps the text as "Not sent".
      const failed = live.filter((_, i) => !got[i]);
      if (failed.length) {
        const byKey = new Map(live.map((it, i) => [it.key, got[i]] as const));
        putBack(snapshot.map((it) => (byKey.has(it.key) ? (byKey.get(it.key) ? { ...it, upload: byKey.get(it.key)! } : { ...it, error: it.error ?? tr('Upload failed') }) : it)));
        throw new Error(tr('Upload failed: {name}', { name: failed.map((it) => it.name).join(', ') }));
      }
      snapshot.forEach((it) => revoke(it.preview));
      const up = new Map(live.map((it, i) => [it.key, got[i]] as const));
      const withBlock = withPicks(text, picksOf(snapshot, (it) => !!up.get(it.key)));
      const done = live.map((it) => (up.get(it.key) ? fileLine(up.get(it.key)!.path, numberOf(it)) : null)).filter((l): l is string => !!l);
      if (!done.length) return withBlock;
      return `${withBlock}\n\nAttached files (open them with the Read tool):\n${done.join('\n')}`.trim();
    };
  };

  /** The files once they are uploaded (failed ones left out), in their order: a New task whose start fails gets them
   *  back with its text (`restore`). Call it before `clear`. */
  const settledFiles = () => {
    const live = items.filter((it) => !it.error && !it.pickOnly);
    const pending = live.map((it) => Promise.resolve(it.upload ?? uploads.current.get(it.key) ?? null));
    return Promise.all(pending).then((got) => live.flatMap((it, i) => (got[i] ? [{ path: got[i]!.path, image: !!it.preview }] : [])));
  };

  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
  const dropProps = {
    onDragEnter: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current += 1;
      setDragging(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (!depth.current) setDragging(false);
    },
    onDragOver: (e: React.DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    },
    onDrop: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      setDragging(false);
      hooksRef.current.onDrop?.();
      add(e.dataTransfer.files);
    },
  };

  const onPaste = (e: React.ClipboardEvent) => {
    if (!e.clipboardData.files.length) return;
    e.preventDefault();
    add(e.clipboardData.files);
  };

  const pick = () => input.current?.click();

  const picker = <input ref={input} type="file" multiple hidden onChange={(e) => (add(e.target.files), (e.target.value = ''))} />;

  // Images show as tiles like in the chat (a click opens them full size, numbered in order); other files as chips.
  const images = items.filter((it) => it.preview);
  const chips = items.length ? (
    <div className="attach-row">
      {items.map((it) => {
        const status = it.error ?? (it.upload ? (it.size ? kb(it.size) : '') : tr('Uploading…'));
        if (it.preview && it.pick) {
          // An element picked in the local browser reads as an element (its name), with its screenshot as the thumbnail.
          const n = images.indexOf(it);
          return (
            <span key={it.key} className={`attach picked${it.error ? ' bad' : ''}`} data-tip={`${tr('Element from the local browser: {selector}', { selector: it.pick.selector })}${it.error ? ` · ${it.error}` : it.upload ? '' : ` · ${tr('Uploading…')}`}`}>
              <button type="button" className="attach-thumb" onClick={(e) => setOpen({ i: n, from: e.currentTarget.getBoundingClientRect() })} aria-label={tr('Open the screenshot of {selector}', { selector: it.pick.selector })}>
                <img src={it.preview} alt="" draggable={false} />
              </button>
              <span className="attach-text">
                <span className="attach-name"><I.pick /> {it.pick.area ? tr('Area in {name}', { name: pickName(it.pick.selector, 20) }) : pickName(it.pick.selector)}</span>
                <span className="attach-meta">{tr('Element {n}', { n: n + 1 })}{it.pick.text ? ` · ${it.pick.text.slice(0, 40)}` : ''}</span>
              </span>
              <CloseX label={tr('Remove the element')} tip={tr('Remove')} onClick={() => remove(it.key)} />
            </span>
          );
        }
        if (it.preview) {
          const n = images.indexOf(it);
          return (
            <span key={it.key} className={`attach-tile${it.error ? ' bad' : ''}${it.upload || it.error ? '' : ' busy'}${it.pick ? ' picked' : ''}`}>
              <button
                type="button"
                className="attach-tile-open"
                onClick={(e) => setOpen({ i: n, from: e.currentTarget.getBoundingClientRect() })}
                data-tip={it.pick ? `${tr('Element from the local browser: {selector}', { selector: it.pick.selector })}${it.upload || it.error ? '' : ` · ${tr('Uploading…')}`}` : `${it.name} · ${status}`}
                aria-label={tr('Open {name} full size', { name: it.name })}
              >
                <img src={it.preview} alt="" draggable={false} />
              </button>
              <Count className="attach-tile-n" tone="strong" aria-hidden="true">{n + 1}</Count>
              {it.pick && <span className="attach-tile-pick" aria-hidden="true"><I.pick /></span>}
              <IconButton size="sm" className="close-x attach-tile-x" onClick={() => remove(it.key)} tip={tr('Remove')} label={tr('Remove {name}', { name: it.name })}>
                <I.close />
              </IconButton>
            </span>
          );
        }
        if (it.pickOnly && it.pick) {
          return (
            <span key={it.key} className="attach picked" data-tip={tr('Element from the local browser: {selector}', { selector: it.pick.selector })}>
              <span className="attach-icon"><I.pick /></span>
              <span className="attach-text">
                <span className="attach-name">{it.pick.area ? tr('Area {w}×{h}', { w: it.pick.area.width, h: it.pick.area.height }) : <>{/* i18n-ignore */}&lt;{it.pick.tag}&gt;{it.pick.text ? ` ${it.pick.text.slice(0, 40)}` : ''}</>}</span>
                <span className="attach-meta">{it.pick.comment ? `“${it.pick.comment.slice(0, 60)}”` : tr('Element, no screenshot')}</span>
              </span>
              <CloseX label={tr('Remove the element')} onClick={() => remove(it.key)} />
            </span>
          );
        }
        return (
          <span key={it.key} className={`attach ${it.error ? 'bad' : ''}`} title={it.error ?? it.upload?.path ?? tr('Uploading…')}>
            <span className="attach-icon"><I.clip /></span>
            <span className="attach-text">
              <span className="attach-name">{it.name}</span>
              <span className="attach-meta">{status}</span>
            </span>
            <CloseX label={tr('Remove {name}', { name: it.name })} onClick={() => remove(it.key)} />
          </span>
        );
      })}
      {open && images[open.i] && (
        <Lightbox paths={images.map((it) => (it.preview!.startsWith('blob:') ? it.preview! : it.upload!.path))} names={images.map((it) => it.name)} start={open.i} from={open.from} onClose={() => setOpen(null)} />
      )}
    </div>
  ) : null;

  const overlay = dragging ? <div className="drop-overlay">{tr('Drop files to attach')}</div> : null;

  const previews = images.map((it) => it.preview!);
  // Per image number: the short name of the element it shows, when it is a pick (RefChips draws it as an element).
  const pickNames = images.map((it) => (it.pick ? (it.pick.area ? tr("area") : pickName(it.pick.selector, 12)) : undefined));
  return { add, addPick, commentPick, restore, putBack, items, ready, uploading, compose, settled, settledFiles, clear, removeImages, dropProps, onPaste, pick, picker, chips, overlay, previews, pickNames };
}

/**
 * Send a message with its files without waiting for their uploads: the typed text shows at once and the full text
 * (with the file list) follows when the uploads end. Only files, no text: it goes when they are uploaded.
 */
export function deferSend(files: ReturnType<typeof useAttachments>, typed: string, send: (t: string, full?: () => Promise<string>) => void, onFail?: (e: Error) => void) {
  const uploading = files.uploading;
  const full = files.settled();
  const now = uploading ? "" : files.compose(typed);
  files.clear(uploading);
  if (!uploading) return send(now);
  // A failed upload makes `full` throw: with text, the send fails into the usual "Not sent" path (the text back in the
  // box, the error shown); only files: they are back in the box and `onFail` shows the error (#2971).
  if (typed) return send(plainRefs(typed), () => full(typed));
  void full("").then(
    (t) => t && send(t),
    (e: Error) => onFail?.(e),
  );
}

// The textarea's styles a copy of its text needs to wrap exactly like it.
const MIRROR = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderLeftWidth', 'borderRightWidth', 'borderBottomWidth', 'textIndent', 'wordSpacing', 'tabSize'] as const;

/**
 * "[image #n]" in the composer shows as a chip with the image's thumbnail, like Conductor's. The textarea stays a plain
 * textarea (typing, the cursor, selection, undo, dictation work as before): while the text names an attached image, its
 * own text turns transparent and a copy of it lies on top (same place, same wrapping, clicks go through) that draws the
 * text and puts a chip over each label, exactly as wide as the label. A label split over two lines shows as tinted text.
 * `images`: the attached images' previews, in their numbers' order. `picks`: per number, the name of the element it
 * shows when it is an element picked in the local browser; its chip then reads as that element (pick icon + name).
 * A chip can be dragged with the mouse (or a pen) to another place in the text: the textarea's cursor shows where it
 * lands, Esc cancels, and `onMove` gets the new text (moveRef: it lands on a word edge). A click puts the cursor after it.
 */
export function RefChips({ target, text, images, picks = [], onMove }: { target: React.RefObject<HTMLTextAreaElement | null>; text: string; images: string[]; picks?: (string | undefined)[]; onMove?: (text: string, caret: number) => void }) {
  const tr = useT();
  const box = useRef<HTMLDivElement>(null);
  const parts = refParts(text);
  const on = parts.some((p) => typeof p !== 'string' && images[p.n - 1]);
  const live = useRef({ text, onMove });
  live.current = { text, onMove };
  useChipDrag(target, box, on && !!onMove, live);
  // Where the moving end of the selection was, and whether a key moved it last (else the mouse): for snapSelection.
  const caret = useRef<{ focus: number | null; key: boolean }>({ focus: null, key: false });
  useLayoutEffect(() => {
    const ta = target.current;
    const el = box.current;
    if (!ta) return;
    ta.classList.toggle('refs-on', on);
    if (!on || !el) return () => ta.classList.remove('refs-on');
    const place = () => {
      const cs = getComputedStyle(ta);
      for (const k of MIRROR) el.style[k] = cs[k];
      el.style.borderStyle = 'solid';
      el.style.borderColor = 'transparent';
      el.style.top = `${ta.offsetTop}px`;
      el.style.left = `${ta.offsetLeft}px`;
      // Without a scrollbar the copy must wrap at the same width as the textarea's text.
      el.style.width = `${ta.clientWidth + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)}px`;
      el.style.height = `${ta.offsetHeight}px`;
      el.scrollTop = ta.scrollTop;
      for (const m of el.querySelectorAll('mark')) m.classList.toggle('split', m.getClientRects().length > 1);
    };
    // A chip lies over its label, so the textarea's selection is hidden under it: mark the chips inside the selection.
    const mark = () => {
      const a = ta.selectionStart;
      const b = ta.selectionEnd;
      for (const m of el.querySelectorAll<HTMLElement>('mark')) {
        const at = Number(m.dataset.at);
        m.classList.toggle('sel', a !== b && at < b && at + Number(m.dataset.len) > a);
      }
    };
    // A chip is one unit for the cursor too: arrow keys jump over it, a click or drag never leaves the cursor inside it.
    const snap = (key: boolean) => {
      if (document.activeElement !== ta) return;
      const back = ta.selectionDirection === 'backward';
      const r = snapSelection(ta.value, ta.selectionStart, ta.selectionEnd, back, key ? caret.current.focus : null);
      if (r) ta.setSelectionRange(r.start, r.end, ta.selectionDirection);
      caret.current.focus = ta.selectionDirection === 'backward' ? ta.selectionStart : ta.selectionEnd;
    };
    const onSelect = () => {
      mark();
      if (caret.current.key) snap(true);
      else if (!dragging) caret.current.focus = null;
    };
    let dragging = false;
    const onKey = (e: KeyboardEvent) => {
      // Backspace or Delete next to a chip takes the whole label (also with ⌥/Ctrl, the word keys): select it and let the
      // key's own deletion remove it, so undo and the composer's change handler work as for any other edit.
      if ((e.key === 'Backspace' || e.key === 'Delete') && !e.metaKey && !e.isComposing && ta.selectionStart === ta.selectionEnd) {
        const r = refNextTo(ta.value, ta.selectionStart, e.key === 'Backspace');
        if (r) ta.setSelectionRange(r[0], r[1]);
      }
      if (!caret.current.key) caret.current.focus = ta.selectionDirection === 'backward' ? ta.selectionStart : ta.selectionEnd;
      caret.current.key = true;
    };
    const onDown = () => {
      caret.current.key = false;
      dragging = true;
    };
    // After a mouse click or drag ends (setting the selection while the mouse still drags would break the drag).
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      snap(false);
    };
    place();
    mark();
    const ro = new ResizeObserver(place);
    ro.observe(ta);
    const onScroll = () => (el.scrollTop = ta.scrollTop);
    ta.addEventListener('scroll', onScroll);
    ta.addEventListener('selectionchange', onSelect);
    document.addEventListener('selectionchange', onSelect);
    ta.addEventListener('keydown', onKey);
    ta.addEventListener('pointerdown', onDown);
    window.addEventListener('pointerup', onUp);
    return () => {
      ro.disconnect();
      ta.removeEventListener('scroll', onScroll);
      ta.removeEventListener('selectionchange', onSelect);
      document.removeEventListener('selectionchange', onSelect);
      ta.removeEventListener('keydown', onKey);
      ta.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      ta.classList.remove('refs-on');
    };
  });
  if (!on) return null;
  let pos = 0;
  return (
    <div ref={box} className="ref-chips" aria-hidden="true">
      {parts.map((p, i) => {
        const at = pos;
        if (typeof p === 'string') {
          pos += p.length;
          return p;
        }
        const label = p.raw;
        pos += label.length;
        const src = images[p.n - 1];
        if (!src) return label;
        return (
          <mark key={i} data-at={at} data-len={label.length}>
            <span className="ref-label">{label}</span>
            {picks[p.n - 1] ? (
              <span className="ref-chip ref-chip-pick">
                <I.pick />
                {picks[p.n - 1]}
              </span>
            ) : (
              <span className="ref-chip">
                <img src={src} alt="" />
                {tr('image #{n}', { n: p.n })}
              </span>
            )}
          </mark>
        );
      })}
      {/* A last line break in a textarea still makes a line: keep the copy as tall. */}
      {text.endsWith('\n') ? ' ' : null}
    </div>
  );
}

/** The offset in the text under a point of the copy (`el`), from the browser's caret at that point; a chip counts as one
 *  piece (its nearer edge). Null when the point is not over the text. */
function offsetAt(el: HTMLElement, x: number, y: number): number | null {
  el.style.pointerEvents = 'auto';
  let node: Node | null = null;
  let off = 0;
  try {
    const d = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
    const p = d.caretPositionFromPoint?.(x, y);
    if (p) [node, off] = [p.offsetNode, p.offset];
    else {
      const r = document.caretRangeFromPoint?.(x, y);
      if (r) [node, off] = [r.startContainer, r.startOffset];
    }
  } finally {
    el.style.pointerEvents = '';
  }
  if (!node || !el.contains(node)) return null;
  const len = (n: Node) => (n instanceof HTMLElement && n.dataset.len ? Number(n.dataset.len) : (n.textContent ?? '').length);
  const mark = node instanceof Element ? node.closest('mark') : node.parentElement?.closest('mark');
  if (mark && el.contains(mark)) {
    const r = mark.getBoundingClientRect();
    const at = Number((mark as HTMLElement).dataset.at);
    return x < r.left + r.width / 2 ? at : at + Number((mark as HTMLElement).dataset.len);
  }
  let top: Node = node;
  if (node === el) {
    let sum = 0;
    for (let i = 0; i < off && i < el.childNodes.length; i++) sum += len(el.childNodes[i]);
    return sum;
  }
  while (top.parentNode && top.parentNode !== el) top = top.parentNode;
  let sum = 0;
  for (const c of el.childNodes) {
    if (c === top) break;
    sum += len(c);
  }
  return sum + off;
}

/** Where offset `at` of the text is drawn in the copy (`el`): left, top and height in the copy's own coordinates. */
function spotRect(el: HTMLElement, at: number): { left: number; top: number; height: number } | null {
  const box = el.getBoundingClientRect();
  const put = (r: { left: number; top: number; height: number }) => ({ left: r.left - box.left + el.scrollLeft, top: r.top - box.top + el.scrollTop, height: r.height });
  let pos = 0;
  for (const c of el.childNodes) {
    if (c instanceof HTMLElement && c.dataset.len) {
      const len = Number(c.dataset.len);
      const rects = c.getClientRects();
      if (at === pos && rects.length) return put(rects[0]);
      if (at === pos + len && rects.length) {
        const r = rects[rects.length - 1];
        return put({ left: r.right, top: r.top, height: r.height });
      }
      pos += len;
      continue;
    }
    const len = (c.textContent ?? '').length;
    if (c.nodeType === Node.TEXT_NODE && at <= pos + len) {
      const r = document.createRange();
      r.setStart(c, at - pos);
      r.collapse(true);
      const rr = r.getClientRects()[0] ?? r.getBoundingClientRect();
      return rr.height ? put(rr) : null;
    }
    pos += len;
  }
  return null;
}

/** Drag a chip to another place in the text (mouse and pen; a finger keeps scrolling and selecting as before). */
function useChipDrag(
  target: React.RefObject<HTMLTextAreaElement | null>,
  box: React.RefObject<HTMLDivElement | null>,
  enabled: boolean,
  live: React.RefObject<{ text: string; onMove?: (text: string, caret: number) => void }>,
) {
  useLayoutEffect(() => {
    const ta = target.current;
    if (!ta || !enabled) return;
    const chipAt = (x: number, y: number) => {
      for (const m of box.current?.querySelectorAll<HTMLElement>('mark') ?? [])
        for (const r of m.getClientRects()) if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return m;
      return null;
    };
    const marker = document.createElement('i');
    marker.className = 'ref-drop';
    const showSpot = (at: number | null) => {
      const el = box.current;
      const r = el && at !== null ? spotRect(el, at) : null;
      if (!el || !r) return marker.remove();
      if (marker.parentNode !== el) el.appendChild(marker);
      marker.style.left = `${r.left - 1}px`;
      marker.style.top = `${r.top}px`;
      marker.style.height = `${r.height}px`;
    };
    let drag: { id: number; mark: HTMLElement; from: number; len: number; x: number; y: number; moved: boolean; to: number | null } | null = null;
    const end = (apply: boolean) => {
      if (!drag) return;
      const d = drag;
      drag = null;
      marker.remove();
      d.mark.classList.remove('dragging');
      ta.classList.remove('chip-dragging');
      ta.style.cursor = '';
      if (ta.hasPointerCapture(d.id)) ta.releasePointerCapture(d.id);
      window.removeEventListener('keydown', onKey, true);
      const { text, onMove } = live.current;
      if (!d.moved) {
        ta.focus();
        ta.setSelectionRange(d.from + d.len, d.from + d.len);
        return;
      }
      const r = apply && d.to !== null ? moveRef(text, d.from, d.to) : null;
      if (r && onMove) onMove(r.text, r.caret);
      else {
        ta.focus();
        ta.setSelectionRange(d.from + d.len, d.from + d.len);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !drag) return;
      e.preventDefault();
      e.stopPropagation();
      end(false);
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || e.pointerType === 'touch' || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
      const mark = chipAt(e.clientX, e.clientY);
      if (!mark) return;
      e.preventDefault();
      ta.focus();
      try {
        ta.setPointerCapture(e.pointerId);
      } catch {
        /* a pointer the browser no longer tracks: the moves still reach the textarea while over it */
      }
      drag = { id: e.pointerId, mark, from: Number(mark.dataset.at), len: Number(mark.dataset.len), x: e.clientX, y: e.clientY, moved: false, to: null };
      window.addEventListener('keydown', onKey, true);
    };
    const move = (e: PointerEvent) => {
      if (!drag) {
        ta.style.cursor = e.pointerType !== 'touch' && chipAt(e.clientX, e.clientY) ? 'grab' : '';
        return;
      }
      if (e.pointerId !== drag.id) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
      if (!drag.moved) {
        drag.moved = true;
        drag.mark.classList.add('dragging');
        ta.classList.add('chip-dragging');
        ta.style.cursor = 'grabbing';
      }
      const el = box.current;
      const r = ta.getBoundingClientRect();
      // Near the top or bottom edge the text scrolls, so a drop can reach lines out of view.
      if (e.clientY < r.top + 12) ta.scrollTop -= 8;
      else if (e.clientY > r.bottom - 12) ta.scrollTop += 8;
      const x = Math.max(r.left + 1, Math.min(e.clientX, r.right - 1));
      const y = Math.max(r.top + 1, Math.min(e.clientY, r.bottom - 1));
      const at = el ? offsetAt(el, x, y) : null;
      if (at === null) return;
      drag.to = at;
      // A line shows where the chip lands (on a word edge); none on its own place, where a drop changes nothing.
      const { text } = live.current;
      const spot = dropSpot(text, at);
      showSpot(moveRef(text, drag.from, at) ? spot : null);
    };
    const up = (e: PointerEvent) => {
      if (drag && e.pointerId === drag.id) end(true);
    };
    const cancel = (e: PointerEvent) => {
      if (drag && e.pointerId === drag.id) end(false);
    };
    const leave = () => {
      if (!drag) ta.style.cursor = '';
    };
    ta.addEventListener('pointerdown', down);
    ta.addEventListener('pointermove', move);
    ta.addEventListener('pointerup', up);
    ta.addEventListener('pointercancel', cancel);
    ta.addEventListener('pointerleave', leave);
    return () => {
      end(false);
      ta.style.cursor = '';
      ta.removeEventListener('pointerdown', down);
      ta.removeEventListener('pointermove', move);
      ta.removeEventListener('pointerup', up);
      ta.removeEventListener('pointercancel', cancel);
      ta.removeEventListener('pointerleave', leave);
    };
  }, [target, box, enabled, live]);
}
