// The address bar of the server browser and the preview, like a desktop browser's: while typing, a list of
// suggestions (what was typed, open tabs, history by how often and how recently it was used), the best address
// completes inline (Tab or → takes it, Backspace drops it), ↑/↓ pick a row, ↵ opens, Shift+Delete removes a
// history row, Esc closes the list and then puts the page's address back. The rules are in omnibox.ts.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { cn } from "./lib/utils.ts";
import { inlineFor, suggestions, type HistEntry, type Suggestion } from "./omnibox.ts";
import { t as tr } from "./i18n.ts";
import { I } from "./icons.tsx";
import { Input } from "./components/ui/input.tsx";
import { Badge, IconButton } from "./ui.tsx";

type Props = {
  /** The page's address (shown while the bar has no focus). */
  value: string;
  /** History for what was typed (best first); may answer later. */
  history: (q: string) => Promise<HistEntry[]> | HistEntry[];
  /** Open tabs: a fitting one shows as "Switch to tab". */
  tabs?: { id: string; url: string; title: string }[];
  /** Open what was typed or picked (a tab row: `row.tab` is set). */
  onGo: (text: string, row?: Suggestion) => void;
  /** Shift+Delete on a history row. */
  onForget?: (url: string) => void;
  /** Esc with the list closed, or ↵: where the focus goes next (the page). */
  onDone?: () => void;
  placeholder?: string;
  className?: string;
  title?: string;
  inputRef?: Ref<HTMLInputElement>;
  /** What the search row says ("Search DuckDuckGo for …"); without it typed words open as they are. */
  searchLabel?: (q: string) => string;
  /** How an address shows in the field and the rows (a task's file as its path). */
  show?: (url: string) => string;
};

export function Omnibox({ value, history, tabs = [], onGo, onForget, onDone, placeholder, className, title, inputRef, searchLabel, show = (u) => u }: Props) {
  const own = useRef<HTMLInputElement | null>(null);
  const [focused, setFocused] = useState(false);
  // What the person typed (null: not editing, the page's address shows) and the inline completion after it.
  const [typed, setTyped] = useState<string | null>(null);
  const [inline, setInline] = useState("");
  const [hist, setHist] = useState<HistEntry[]>([]);
  const [sel, setSel] = useState(-1);
  const [open, setOpen] = useState(false);
  const ask = useRef(0);
  const shown = typed === null ? show(value) : inline || typed;

  // History for the typed text (the newest answer wins).
  useEffect(() => {
    if (typed === null || !typed.trim()) {
      setHist([]);
      return;
    }
    const n = ++ask.current;
    void Promise.resolve(history(typed)).then((list) => {
      if (n === ask.current) setHist(list);
    }, () => {});
  }, [typed]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = typed === null ? [] : suggestions(typed, hist, tabs, Date.now()).filter((r) => r.kind !== "search" || searchLabel);
  const top = hist[0];
  // Inline completion: only right after typing forward (never after a delete), and only an address.
  const completeTo = useRef(false);
  useEffect(() => {
    if (!completeTo.current || typed === null) return setInline("");
    const c = inlineFor(top, typed);
    setInline(c && c.toLowerCase().startsWith(typed.toLowerCase()) ? c : "");
  }, [top, typed]);
  // The completed part stays selected, so the next letter replaces it.
  useLayoutEffect(() => {
    const el = own.current;
    if (!el || typed === null || !inline || document.activeElement !== el) return;
    el.setSelectionRange(typed.length, inline.length);
  }, [inline, typed]);

  const close = () => {
    setOpen(false);
    setSel(-1);
  };
  const reset = () => {
    setTyped(null);
    setInline("");
    close();
  };
  const go = (row?: Suggestion) => {
    const text = row ? row.url : shown;
    if (!text.trim()) return;
    reset();
    onGo(text, row?.kind === "url" || row?.kind === "search" ? undefined : row);
    onDone?.();
  };
  const setRef = (el: HTMLInputElement | null) => {
    own.current = el;
    if (typeof inputRef === "function") inputRef(el);
    else if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = el;
  };

  return (
    <div className={cn("omnibox", className)} title={focused ? undefined : title}>
      <Input
        ref={setRef}
        className="omnibox-input"
        value={shown}
        placeholder={placeholder ?? tr("Search or type an address")}
        aria-label={tr("Address")}
        role="combobox"
        aria-expanded={open && rows.length > 0}
        aria-controls="omnibox-list"
        aria-activedescendant={sel >= 0 ? `omnibox-row-${sel}` : undefined}
        aria-autocomplete="both"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        inputMode="url"
        onFocus={(e) => {
          setFocused(true);
          e.currentTarget.select();
        }}
        onBlur={() => {
          setFocused(false);
          reset();
        }}
        onChange={(e) => {
          const ev = e.nativeEvent as InputEvent;
          completeTo.current = !ev.inputType?.startsWith("delete");
          const el = e.currentTarget;
          // A delete with the completion selected only drops the completion.
          const text = !completeTo.current && inline && typed !== null && el.value === typed ? typed : el.value;
          setInline("");
          setTyped(text);
          setSel(-1);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          const n = rows.length;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            if (!n) return;
            e.preventDefault();
            setOpen(true);
            setSel((s) => (e.key === "ArrowDown" ? (s + 1 >= n ? -1 : s + 1) : s - 1 < -1 ? n - 1 : s - 1));
          } else if ((e.key === "Tab" && !e.shiftKey) || (e.key === "ArrowRight" && e.currentTarget.selectionEnd === shown.length)) {
            // Take the inline completion (or the picked row) as the text, keep typing after it.
            const next = sel >= 0 && rows[sel] ? show(rows[sel].url) : inline;
            if (!next || next === typed) return;
            e.preventDefault();
            completeTo.current = false;
            setInline("");
            setTyped(next);
            setSel(-1);
            requestAnimationFrame(() => own.current?.setSelectionRange(next.length, next.length));
          } else if (e.key === "Enter") {
            e.preventDefault(); // not also the app's ↵ (it would open the reply box)
            e.stopPropagation();
            go(sel >= 0 ? rows[sel] : undefined);
          } else if (e.key === "Delete" && e.shiftKey && sel >= 0 && rows[sel]?.kind === "history" && onForget) {
            e.preventDefault();
            const url = rows[sel].url;
            onForget(url);
            setHist((h) => h.filter((x) => x.url !== url));
            setSel((s) => Math.min(s, n - 2));
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            if (open && n) return close();
            reset();
            onDone?.();
          }
        }}
      />
      {focused && open && rows.length > 0 && (
        <ul id="omnibox-list" role="listbox" className="omnibox-list" aria-label={tr("Suggestions")} onMouseDown={(e) => e.preventDefault()}>
          {rows.map((r, i) => (
            <li
              key={`${r.kind}:${r.url}`}
              id={`omnibox-row-${i}`}
              role="option"
              aria-selected={i === sel}
              className={cn("omnibox-row", i === sel && "on")}
              onMouseEnter={() => setSel(i)}
              onClick={() => go(r)}
            >
              <span className="omnibox-icon">{rowIcon(r)}</span>
              <span className="omnibox-text">
                {r.kind === "search" ? (
                  <span className="omnibox-title">{searchLabel?.(r.url)}</span>
                ) : r.kind === "url" ? (
                  <span className="omnibox-title">{r.url}</span>
                ) : (
                  <>
                    <span className="omnibox-title">{r.title || show(r.url)}</span>
                    {r.title && <span className="omnibox-url">{show(r.url)}</span>}
                  </>
                )}
              </span>
              {r.kind === "tab" && <Badge size="sm" tone="outline">{tr("Switch to tab")}</Badge>}
              {r.kind === "history" && onForget && (
                <IconButton
                  size="sm"
                  className="close-x omnibox-x"
                  tabIndex={-1}
                  label={tr("Remove from history")}
                  tip={tr("Remove from history · Shift+Delete")}
                  onClick={(e) => {
                    e.stopPropagation();
                    onForget(r.url);
                    setHist((h) => h.filter((x) => x.url !== r.url));
                  }}
                >
                  <I.close />
                </IconButton>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function rowIcon(r: Suggestion): ReactNode {
  if (r.kind === "search") return <I.search />;
  if (r.kind === "history") return <I.clock />;
  return <I.globe />;
}
