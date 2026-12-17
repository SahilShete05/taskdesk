// Snippets in the Inbox, like Superhuman's (docs/inbox.md "Snippets"; rules in snippets.ts):
// - SnippetBox: hooks onto a compose's text box (Reply, Reply all, Forward, New mail). ⌘; (Ctrl+; elsewhere) or ";name"
//   typed at a word's start opens the picker (fuzzy search, ↑/↓, ↵ or Tab, Esc). A pick fills the variables from the
//   compose ({first_name} and {name} of the first person it goes to, {my_name}, {date}), hands To, Cc, Bcc and the
//   subject to the compose (`onApply`), and puts the cursor on the first {field} left; Tab and ⇧Tab move between them.
// - SaveSnippet: "Save as snippet" from a compose (a small dialog: the name).
// - SnippetsPage (#/inbox/snippets): make, change and delete them.
// ⌘K's Insert snippet goes to the compose the person typed in last (`activeBox`).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "./api.ts";
import { Button, Dialog, Empty, Highlight, IconButton, SearchEmpty, SearchField, Switch } from "./ui.tsx";
import { I } from "./icons.tsx";
import { useT } from "./i18n.ts";
import { Page } from "./Page.tsx";
import { fillSnippet, fillText, insertAt, matchSnippets, nextField, triggerAt, varsFor, varsIn, type Snippet } from "./snippets.ts";

// ---- The person's snippets, read once and again after each change ----

type State = { list: Snippet[]; myName: string; loaded: boolean };
let state: State = { list: [], myName: "", loaded: false };
const subs = new Set<(s: State) => void>();
let loading: Promise<void> | null = null;
/** Reads the snippets again (after a change, or when a picker opens and the list is older than a minute). */
export function reloadSnippets(): Promise<void> {
  return (loading ??= api.snippets().then(
    (r) => {
      loading = null;
      readAt = Date.now();
      state = { list: r.snippets, myName: r.myName, loaded: true };
      for (const f of subs) f(state);
    },
    () => void (loading = null),
  ));
}
let readAt = 0;
function useSnippets(): State {
  const [s, setS] = useState(state);
  useEffect(() => {
    subs.add(setS);
    if (!state.loaded || Date.now() - readAt > 60_000) void reloadSnippets();
    return () => void subs.delete(setS);
  }, []);
  return s;
}

/** What a compose gets from a picked snippet besides its text (the compose decides what it can take). */
export type SnippetApply = { to?: string; cc?: string; bcc?: string; subject?: string };

/** The compose the person typed in last: ⌘K's Insert snippet and Save as snippet go there. */
let activeBox: { open: () => void; save: () => void; el: () => HTMLTextAreaElement | null } | null = null;
/** ⌘K › Insert snippet: opens the picker in the compose typed in last. False: no compose is open. */
export function insertSnippetCommand(): boolean {
  if (!activeBox?.el()?.isConnected) return false;
  activeBox.open();
  return true;
}
/** ⌘K › Save as snippet. False: no compose is open. */
export function saveSnippetCommand(): boolean {
  if (!activeBox?.el()?.isConnected) return false;
  activeBox.save();
  return true;
}
/** While the picker is open, the compose's own Esc must not close the compose (MailCompose.tsx). */
export const snippetPickerOpen = () => !!document.querySelector(".snip-picker");

/** The new snippet the Snippets page opens with (⌘K › New snippet, Save as snippet with "Edit more"). */
let pendingNew: Partial<Snippet> | null = null;
export const requestNewSnippet = (s: Partial<Snippet> = {}) => void (pendingNew = s);

type Picker = { mode: "typed" | "cmd"; start: number; end: number; query: string };

export function SnippetBox({ box, text, setText, to, onApply, saveFrom }: {
  box: React.RefObject<HTMLTextAreaElement | null>;
  text: string;
  setText: (v: string) => void;
  /** Who the compose goes to (its To field, or the sender of the message answered): {first_name} and {name}. */
  to: string;
  onApply?: (a: SnippetApply) => void;
  /** What Save as snippet keeps besides the text (New mail: subject and recipients). */
  saveFrom?: () => Partial<Snippet>;
}) {
  const tr = useT();
  const { list, myName } = useSnippets();
  const [el, setEl] = useState<HTMLTextAreaElement | null>(null);
  // The box may change (Reply ↔ Forward use different text boxes): follow it.
  useEffect(() => {
    if (box.current !== el) setEl(box.current);
  });
  const [picker, setPicker] = useState<Picker | null>(null);
  const [active, setActive] = useState(0);
  const [saving, setSaving] = useState<Partial<Snippet> | null>(null);
  // Fields of the snippet put in last that are still {…} in the text: Tab moves between them.
  const fields = useRef<string[]>([]);
  // A ";word" the person closed with Esc stays closed (its start).
  const dismissed = useRef(-1);
  const hits = useMemo(() => (picker ? matchSnippets(list, picker.query, 8) : []), [picker, list]);
  useEffect(() => setActive(0), [picker?.query]);
  const latest = useRef({ text, setText, to, onApply, myName, hits, active, picker, saveFrom });
  latest.current = { text, setText, to, onApply, myName, hits, active, picker, saveFrom };

  const pick = useCallback((s: Snippet | undefined) => {
    const L = latest.current;
    const box = el;
    if (!s || !L.picker || !box) return setPicker(null);
    const f = fillSnippet(s, varsFor(L.to.trim() ? L.to : (s.to ?? ""), L.myName));
    const { text: next } = insertAt(L.text, L.picker.start, L.picker.end, f.body);
    const at = L.picker.start;
    setPicker(null);
    L.setText(next);
    const extra: SnippetApply = {};
    if (s.to) extra.to = s.to;
    if (s.cc) extra.cc = s.cc;
    if (s.bcc) extra.bcc = s.bcc;
    if (f.subject) extra.subject = f.subject;
    if (Object.keys(extra).length) L.onApply?.(extra);
    fields.current = f.fields;
    // After React put the text in: the first field left, else the end of the snippet.
    requestAnimationFrame(() => {
      box.focus();
      const r = nextField(box.value, at, f.fields);
      if (r && r[0] < at + f.body.length) box.setSelectionRange(r[0], r[1]);
      else box.setSelectionRange(at + f.body.length, at + f.body.length);
    });
  }, [el]);

  const openCmd = useCallback(() => {
    const box = el;
    if (!box) return;
    void reloadSnippets();
    setPicker({ mode: "cmd", start: box.selectionStart ?? box.value.length, end: box.selectionEnd ?? box.value.length, query: "" });
  }, [el]);
  const openSave = useCallback(() => {
    const L = latest.current;
    if (!L.text.trim() && !L.saveFrom?.().subject) return;
    setSaving({ body: L.text, ...(L.saveFrom?.() ?? {}) });
  }, []);

  // ";name" typed: the picker follows what is typed after the ";".
  useEffect(() => {
    if (!el || document.activeElement !== el) return;
    const caret = el.selectionStart ?? text.length;
    const trig = el.selectionStart === el.selectionEnd ? triggerAt(text, caret) : null;
    if (trig && trig.start !== dismissed.current) setPicker((p) => (p?.mode === "cmd" ? p : { mode: "typed", start: trig.start, end: caret, query: trig.query }));
    else setPicker((p) => (p?.mode === "typed" ? null : p));
    if (!trig) dismissed.current = -1;
    // Fields the person typed over are gone.
    if (fields.current.length) fields.current = fields.current.filter((f) => varsIn(text).includes(f));
  }, [text, el]);

  useEffect(() => {
    if (!el) return;
    const me = { open: openCmd, save: openSave, el: () => el };
    const focus = () => void (activeBox = me);
    if (document.activeElement === el) focus();
    const key = (e: KeyboardEvent) => {
      const L = latest.current;
      // ⌘; (Ctrl+; on Windows and Linux): the picker.
      if (e.key === ";" && (e.metaKey || e.ctrlKey) && !e.altKey) return e.preventDefault(), e.stopPropagation(), openCmd();
      const p = L.picker;
      if (p?.mode === "typed" && L.hits.length) {
        const take = () => (e.preventDefault(), e.stopPropagation());
        if (e.key === "ArrowDown") return take(), setActive((i) => Math.min(L.hits.length - 1, i + 1));
        if (e.key === "ArrowUp") return take(), setActive((i) => Math.max(0, i - 1));
        if ((e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.shiftKey) || e.key === "Tab") return take(), pick(L.hits[L.active] ?? L.hits[0]);
      }
      if (p && e.key === "Escape") return e.preventDefault(), e.stopPropagation(), p.mode === "typed" && (dismissed.current = p.start), setPicker(null);
      // Tab / ⇧Tab: the next or the previous {field} of the snippet put in last.
      if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey && fields.current.length) {
        const r = nextField(el.value, e.shiftKey ? (el.selectionStart ?? 0) : (el.selectionEnd ?? 0), fields.current, e.shiftKey);
        if (!r) return void (fields.current = []);
        e.preventDefault();
        e.stopPropagation();
        el.setSelectionRange(r[0], r[1]);
      }
    };
    el.addEventListener("focus", focus);
    el.addEventListener("keydown", key);
    return () => {
      el.removeEventListener("focus", focus);
      el.removeEventListener("keydown", key);
      if (activeBox === me) activeBox = null;
    };
  }, [el, openCmd, openSave, pick]);

  return (
    <>
      {picker && el && (picker.mode === "cmd" || list.length > 0) && (
        <SnippetPicker
          anchor={el}
          mode={picker.mode}
          query={picker.query}
          setQuery={(q) => setPicker((p) => (p ? { ...p, query: q } : p))}
          hits={hits}
          active={active}
          setActive={setActive}
          preview={(s) => fillText(s.body, varsFor(to, myName))}
          empty={!list.length}
          onPick={pick}
          onClose={() => (setPicker(null), requestAnimationFrame(() => el.focus()))}
        />
      )}
      {saving && <SaveSnippet initial={saving} onClose={() => (setSaving(null), requestAnimationFrame(() => el?.focus()))} />}
      {el && (text.trim() || saveFrom?.().subject) ? (
        <IconButton size="sm" className="snip-save" label={tr("Save as snippet")} tip={tr("Save as snippet")} onClick={openSave}>
          <I.textT />
        </IconButton>
      ) : null}
    </>
  );
}

function SnippetPicker({ anchor, mode, query, setQuery, hits, active, setActive, preview, empty, onPick, onClose }: {
  anchor: HTMLTextAreaElement;
  mode: Picker["mode"];
  query: string;
  setQuery: (q: string) => void;
  hits: Snippet[];
  active: number;
  setActive: (f: (i: number) => number) => void;
  preview: (s: Snippet) => string;
  empty: boolean;
  onPick: (s: Snippet | undefined) => void;
  onClose: () => void;
}) {
  const tr = useT();
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [at, setAt] = useState<{ left: number; top: number; up: boolean } | null>(null);
  // Next to the text box: below its first lines when there is room, else above it.
  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    const h = box.current?.offsetHeight ?? 300;
    const below = r.top + 34;
    const up = below + h > window.innerHeight - 8;
    setAt({ left: Math.max(8, Math.min(r.left + 8, window.innerWidth - 400)), top: up ? Math.max(8, r.top - h - 6) : below, up });
  }, [anchor, hits.length, empty]);
  // At once, so the first letters typed after ⌘; land in the search.
  useLayoutEffect(() => {
    if (mode === "cmd") input.current?.focus();
  }, [mode]);
  useEffect(() => {
    box.current?.querySelector(".snip-opt.on")?.scrollIntoView({ block: "nearest" });
  }, [active]);
  // A click outside closes it.
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node) && e.target !== anchor) onClose();
    };
    window.addEventListener("mousedown", down, true);
    return () => window.removeEventListener("mousedown", down, true);
  }, [anchor, onClose]);
  const onKey = (e: React.KeyboardEvent) => {
    const take = () => (e.preventDefault(), e.stopPropagation());
    if (e.key === "ArrowDown") return take(), setActive((i) => Math.min(hits.length - 1, i + 1));
    if (e.key === "ArrowUp") return take(), setActive((i) => Math.max(0, i - 1));
    if (hits.length && ((e.key === "Enter" && !e.metaKey && !e.ctrlKey) || e.key === "Tab")) return take(), onPick(hits[active] ?? hits[0]);
    if (e.key === "Escape") return take(), onClose();
  };
  return createPortal(
    <div
      ref={box}
      className={`snip-picker ${at?.up ? "up" : ""}`}
      style={at ? { left: at.left, top: at.top } : { opacity: 0 }}
      onKeyDown={(e) => {
        if (e.key === "Escape" || e.target === input.current) onKey(e);
      }}
      onMouseDown={(e) => {
        // Keep the cursor in the text box while the person clicks a row (typed mode).
        if (mode === "typed") e.preventDefault();
      }}
    >
      {mode === "cmd" ? (
        <SearchField ref={input} className="snip-search" value={query} onChange={setQuery} placeholder={tr("Search snippets")} role="combobox" aria-expanded aria-controls="snip-list" onKeyDown={(e) => {
          if (e.key === "Escape" && !query) onKey(e);
        }} />
      ) : (
        <div className="snip-typed muted">
          {tr("Snippets")}
          {query ? <b> · {query}</b> : null}
        </div>
      )}
      <div className="snip-list" role="listbox" id="snip-list" aria-label={tr("Snippets")}>
        {hits.map((s, i) => (
          <div key={s.id} role="option" aria-selected={i === active} className={`snip-opt ${i === active ? "on" : ""}`} onMouseMove={() => setActive(() => i)} onClick={() => onPick(s)}>
            <span className="snip-name"><Highlight text={s.name} query={query} /></span>
            <span className="snip-prev"><Highlight text={(s.subject ? `${s.subject} · ` : "") + preview(s).replace(/\s+/g, " ").slice(0, 140)} query={query} /></span>
          </div>
        ))}
      </div>
      {!hits.length && (empty || mode === "typed" ? (
        <div className="snip-none muted">{empty ? tr("No snippets yet. Make one with Save as snippet, or on the Snippets page.") : tr("No snippet fits “{q}”.", { q: query })}</div>
      ) : <SearchEmpty query={query} things={tr("snippets")} onClear={() => {
        setQuery("");
        input.current?.focus();
      }} />)}
      <div className="snip-foot muted">
        <span>{mode === "cmd" && query ? tr("↵ insert · Esc clear") : tr("↵ insert · Esc close")}</span>
        <span className="snip-sp" />
        <a href="#/inbox/snippets" onMouseDown={(e) => e.preventDefault()}>{tr("Manage snippets")}</a>
      </div>
    </div>,
    document.body,
  );
}

/** Save as snippet: the compose's text (and for New mail its subject and recipients, when the person keeps them). */
export function SaveSnippet({ initial, onClose }: { initial: Partial<Snippet>; onClose: () => void }) {
  const tr = useT();
  const [name, setName] = useState("");
  const extra = !!(initial.subject || initial.to || initial.cc || initial.bcc);
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    const s = { name, body: initial.body ?? "", ...(keep ? { subject: initial.subject, to: initial.to, cc: initial.cc, bcc: initial.bcc } : {}) };
    api.saveSnippet(s).then(
      () => (void reloadSnippets(), onClose()),
      (e: Error) => (setBusy(false), setErr(e.message)),
    );
  };
  return (
    <Dialog onClose={onClose} className="snip-dialog" aria-label={tr("Save as snippet")}>
      <h2>{tr("Save as snippet")}</h2>
      <p className="dialog-lede">{tr("Insert it later in any reply or new mail with ⌘; or by typing ;name.")}</p>
      <label className="snip-field">
        <span>{tr("Name")}</span>
        <input
          autoFocus
          value={name}
          onChange={(e) => (setName(e.target.value), setErr(null))}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.preventDefault(), save());
          }}
          placeholder={tr("e.g. Follow-up")}
          maxLength={80}
        />
      </label>
      {extra && (
        <label className="snip-check">
          <Switch checked={keep} onCheckedChange={setKeep} />
          <span>{tr("Keep the subject and the recipients too")}</span>
        </label>
      )}
      <pre className="snip-peek">{(initial.body ?? "").slice(0, 600)}</pre>
      {err && <p className="snip-err">{err}</p>}
      <div className="dialog-bar">
        <Button variant="ghost" kbd="esc" onClick={onClose}>
          {tr("Cancel")}
        </Button>
        <Button variant="primary" kbd="↵" disabled={!name.trim() || busy} onClick={save}>
          {tr("Save snippet")}
        </Button>
      </div>
    </Dialog>
  );
}

// ---- The Snippets page (#/inbox/snippets) ----

type Edit = { id?: string; name: string; body: string; subject: string; to: string; cc: string; bcc: string };
const toEdit = (s?: Partial<Snippet>): Edit => ({ id: s?.id, name: s?.name ?? "", body: s?.body ?? "", subject: s?.subject ?? "", to: s?.to ?? "", cc: s?.cc ?? "", bcc: s?.bcc ?? "" });

export function SnippetsPage({ onBack, flash }: { onBack: () => void; flash: (m: string, o?: { undo?: boolean }) => void }) {
  const tr = useT();
  const { list, loaded } = useSnippets();
  const [edit, setEdit] = useState<Edit | null>(() => {
    const p = pendingNew;
    pendingNew = null;
    return p ? toEdit(p) : null;
  });
  const [cur, setCur] = useState(0);
  const [busy, setBusy] = useState(false);
  const name = useRef<HTMLInputElement>(null);
  useEffect(() => void reloadSnippets(), []);
  useEffect(() => {
    if (edit) requestAnimationFrame(() => name.current?.focus());
  }, [!!edit]);
  // ⌘K › New snippet while the page is open.
  useEffect(() => {
    const on = () => {
      const p = pendingNew;
      pendingNew = null;
      setEdit(toEdit(p ?? {}));
    };
    window.addEventListener(SNIPPET_NEW, on);
    return () => window.removeEventListener(SNIPPET_NEW, on);
  }, []);

  const save = () => {
    if (!edit || busy) return;
    setBusy(true);
    api.saveSnippet({ ...(edit.id ? { id: edit.id } : {}), name: edit.name, body: edit.body, subject: edit.subject, to: edit.to, cc: edit.cc, bcc: edit.bcc }).then(
      (r) => {
        setBusy(false);
        setEdit(null);
        void reloadSnippets();
        flash(edit.id ? tr("Saved the snippet {name}", { name: r.snippet.name }) : tr("Made the snippet {name}", { name: r.snippet.name }), { undo: true });
      },
      (e: Error) => (setBusy(false), flash(e.message)),
    );
  };
  const remove = (s: Snippet) =>
    api.deleteSnippet(s.id).then(
      () => (void reloadSnippets(), setEdit(null), flash(tr("Deleted the snippet {name}", { name: s.name }), { undo: true })),
      (e: Error) => flash(e.message),
    );

  // Keys: N new, J/K move, ↵ edit, ⌫ delete, Esc back (or closes the editor). In the editor: ⌘↵ saves.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector(".scrim")) return;
      const typing = !!(document.activeElement as HTMLElement | null)?.closest("input, textarea, select, [contenteditable=true]");
      if (edit) {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) return e.preventDefault(), save();
        if (e.key === "Escape") return e.preventDefault(), e.stopImmediatePropagation(), setEdit(null);
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      const take = () => (e.preventDefault(), e.stopImmediatePropagation());
      if (k === "escape") return take(), onBack();
      if (k === "n" || k === "c") return take(), setEdit(toEdit());
      if (k === "j" || e.key === "ArrowDown") return take(), setCur((i) => Math.min(list.length - 1, i + 1));
      if (k === "k" || e.key === "ArrowUp") return take(), setCur((i) => Math.max(0, i - 1));
      if (e.key === "Enter" && list[cur]) return take(), setEdit(toEdit(list[cur]));
      if ((e.key === "Backspace" || e.key === "Delete") && list[cur]) return take(), void remove(list[cur]);
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  });

  const set = (f: Partial<Edit>) => setEdit((e) => (e ? { ...e, ...f } : e));
  const fieldsHere = edit ? varsIn(`${edit.subject}\n${edit.body}`).filter((v) => !["first_name", "name", "my_name", "date"].includes(v)) : [];
  return (
    <Page
      className="snip-page"
      title={tr("Snippets")}
      lede={tr("Saved texts for your replies and new mail. Insert one with ⌘; or by typing ;name in any compose.")}
      onBack={onBack}
    >
          <div className="snip-bar">
            <Button variant="primary" size="sm" kbd="N" onClick={() => setEdit(toEdit())}>
              <I.plus /> {tr("New snippet")}
            </Button>
            <span className="snip-keys muted">{tr("N new · J/K move · ↵ edit · ⌫ delete · Z undo · Esc back")}</span>
          </div>
          {edit && (
            <div className="snip-edit" onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && (e.preventDefault(), save())}>
              <label className="snip-field">
                <span>{tr("Name")}</span>
                <input ref={name} value={edit.name} onChange={(e) => set({ name: e.target.value })} placeholder={tr("e.g. Follow-up")} maxLength={80} />
              </label>
              <label className="snip-field">
                <span>{tr("Subject")}</span>
                <input value={edit.subject} onChange={(e) => set({ subject: e.target.value })} placeholder={tr("Optional: used in a new mail with no subject yet")} />
              </label>
              <div className="snip-rcpt">
                {(["to", "cc", "bcc"] as const).map((f) => (
                  <label key={f} className="snip-field">
                    <span>{f === "to" ? tr("To") : f === "cc" ? tr("Cc") : tr("Bcc")}</span>
                    <input value={edit[f]} onChange={(e) => set({ [f]: e.target.value })} placeholder={tr("Optional")} spellCheck={false} />
                  </label>
                ))}
              </div>
              <label className="snip-field snip-body">
                <span>{tr("Text")}</span>
                <textarea value={edit.body} onChange={(e) => set({ body: e.target.value })} rows={Math.min(16, Math.max(6, edit.body.split("\n").length + 1))} placeholder={tr("Hi {first_name},\n\n…\n\n{my_name}")} />
              </label>
              <p className="snip-vars muted">
                {tr("Variables: {first_name}, {name}, {my_name}, {date}. Any other {word} is a field you fill in when you insert it; Tab moves to the next.")}
                {fieldsHere.length > 0 && <> {tr("Fields here: {list}", { list: fieldsHere.map((f) => `{${f}}`).join(", ") })}</>}
              </p>
              <div className="snip-acts">
                <Button variant="primary" size="sm" kbd="⌘↵" disabled={busy || !edit.name.trim() || (!edit.body.trim() && !edit.subject.trim())} onClick={save}>
                  {tr("Save snippet")}
                </Button>
                <Button variant="ghost" size="sm" kbd="esc" onClick={() => setEdit(null)}>
                  {tr("Cancel")}
                </Button>
                <span className="snip-sp" />
                {edit.id && (
                  <IconButton size="sm" label={tr("Delete the snippet")} tip={tr("Delete the snippet")} onClick={() => {
                    const s = list.find((x) => x.id === edit.id);
                    if (s) void remove(s);
                  }}>
                    <I.trash />
                  </IconButton>
                )}
              </div>
            </div>
          )}
          <div className="snip-rows">
            {loaded && !list.length ? (
              <Empty size="sm" title={tr("No snippets yet")}>{tr("Press N to make your first one, or use Save as snippet in a reply.")}</Empty>
            ) : (
              list.map((s, i) => (
                <div key={s.id} className={`snip-row ${i === cur ? "on" : ""}`} onClick={() => (setCur(i), setEdit(toEdit(s)))} onMouseMove={() => setCur(i)} role="button" tabIndex={-1}>
                  <span className="snip-row-name">{s.name}</span>
                  <span className="snip-row-prev">{(s.subject ? `${s.subject} · ` : "") + s.body.replace(/\s+/g, " ").slice(0, 160)}</span>
                  {(s.to || s.cc || s.bcc) && <span className="snip-row-to muted">{[s.to, s.cc && `Cc ${s.cc}`, s.bcc && `Bcc ${s.bcc}`].filter(Boolean).join(" · ")}</span>}
                </div>
              ))
            )}
          </div>
    </Page>
  );
}

/** ⌘K › New snippet while the Snippets page is open already. */
export const SNIPPET_NEW = "taskdesk:snippet-new";
