// Settings › Memory (⌘K "Memory"): the person's Taskdesk memory (server/memory.ts, docs/memory.md), one store every
// model shares. The mode (Taskdesk memory, each model its own, off), the notes with search, each note inline to read,
// edit or forget (to the trash, with Undo), the trash, and the import of Claude Code's own memory. No dialogs.
import { keyAway } from "./surface.tsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type MemoryMode, type MemoryNote, type MemoryNoteMeta, type MemoryState, type MemoryType } from "./api.ts";
import { SetAdvanced, SetGroup, SetRow, SetTitle } from "./Settings.tsx";
import { isTyping } from "./typing.ts";
import { matches } from "./search.ts";
import { parseDay } from "./calendar.ts";
import { uiLocale, useT } from "./i18n.ts";
import { Empty, Segmented, Select, Badge, Button, SkeletonRows, SearchField, SearchEmpty, Highlight } from "./ui.tsx";
import { Input } from "./components/ui/input.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./components/ui/collapsible.tsx";

const MODES: [MemoryMode, string, string][] = [
  ["taskdesk", "Taskdesk memory", "One memory for every model: Claude Code, Codex, Antigravity and local models read and write the same notes, also after a switch"],
  ["native", "Each model its own", "Each agent keeps its own memory, if it has one; Taskdesk adds none"],
  ["off", "Off", "No memory: agents start every chat without notes"],
];
const TYPES: MemoryType[] = ["user", "feedback", "project", "reference"];
const TYPE_TIP: Record<MemoryType, string> = {
  user: "Who you are: role, preferences", // i18n-ignore: translated where shown
  feedback: "How agents should work, with the why", // i18n-ignore: translated where shown
  project: "Ongoing work, goals, decisions", // i18n-ignore: translated where shown
  reference: "Where something is: a URL, a dashboard, a ticket", // i18n-ignore: translated where shown
};
const upFirst = (t: string) => t.charAt(0).toLocaleUpperCase() + t.slice(1);
const kb = (b: number) => (b < 1024 ? `${b} B` : `${(b / 1024).toFixed(b < 10240 ? 1 : 0)} KB`);

/** The notes that match the search words (all words, in name, description or type) and the type filter, newest first. */
export function filterNotes(notes: MemoryNoteMeta[], q: string, type: TypeFilter = "all"): MemoryNoteMeta[] {
  const hit = (n: MemoryNoteMeta) => matches([n.name, n.description, n.type], q);
  return notes.filter((n) => (type === "all" || n.type === type) && hit(n)).sort((a, b) => b.mtimeMs - a.mtimeMs);
}
type TypeFilter = MemoryType | "all";
/** A long list shows this many notes first; "Show more" adds the same again. */
export const NOTES_PAGE = 12;

export function MemoryPage({ flash }: { flash: (text: string) => void }) {
  const tr = useT();
  const [state, setState] = useState<MemoryState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [type, setType] = useState<TypeFilter>("all");
  const [limit, setLimit] = useState(NOTES_PAGE);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  // The note just forgotten: a row with Undo above the list (the trash below keeps it too).
  const [gone, setGone] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const load = () =>
    api
      .memory()
      .then((s) => {
        setState(s);
        setError(null);
      })
      .catch((e) => setError((e as Error).message));
  useEffect(() => {
    void load();
  }, []);
  // "/" searches the notes while this page is open (the app's own "/" is the task search).
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (keyAway()) return;
      if (e.key !== "/" || isTyping(e)) return;
      e.preventDefault();
      e.stopPropagation();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);
  const shown = useMemo(() => (state ? filterNotes(state.notes, q, type) : []), [state, q, type]);
  // A new search or filter starts at the top again.
  useEffect(() => setLimit(NOTES_PAGE), [q, type]);
  // The note open stays in view also when it is past the limit (an agent's link, a note just added).
  const openAt = open ? shown.findIndex((n) => n.name === open) : -1;
  const visible = shown.slice(0, Math.max(limit, openAt + 1));

  const setMode = (m: MemoryMode) =>
    void api
      .saveSettings({ memory: m })
      .then(() => load())
      .then(() => flash(m === "taskdesk" ? tr("Every model now shares one memory, from its next turn.") : m === "native" ? tr("Each model keeps its own memory from its next turn.") : tr("Memory is off from the next turn.")))
      .catch((e) => flash((e as Error).message));
  const importNow = () => {
    setBusy(true);
    api
      .importMemory()
      .then((r) => {
        const n = r.imported.length + r.updated.length;
        flash(n ? (n === 1 ? tr("{n} note imported from the models' own memories.", { n }) : tr("{n} notes imported from the models' own memories.", { n })) : tr("Nothing new in the models' own memories."));
        return load();
      })
      .catch((e) => flash((e as Error).message))
      .finally(() => setBusy(false));
  };
  const forget = (name: string) =>
    void api
      .forgetMemoryNote(name)
      .then(() => {
        setOpen(null);
        setGone(name);
        void load();
      })
      .catch((e) => flash((e as Error).message));
  const restore = (name: string) =>
    void api
      .restoreMemoryNote(name)
      .then(() => load())
      .then(() => flash(tr('"{name}" is back.', { name })))
      .catch((e) => flash((e as Error).message));

  if (error) return <SetTitle title={tr("Memory")}><Badge tone="bad">{error}</Badge></SetTitle>;
  if (!state)
    return (
      <>
        <SetTitle title={tr("Memory")} />
        <SetGroup title={tr("How agents remember")}>
          <SkeletonRows variant="settings" rows={2} label={tr("Loading…")} trailing="value" />
        </SetGroup>
        <SetGroup title={tr("Notes")}>
          <SkeletonRows variant="settings" rows={4} label={tr("Loading…")} trailing="value" />
        </SetGroup>
      </>
    );
  const l = state.lint;
  const issues = [
    l.duplicates.length && (l.duplicates.length === 1 ? tr("{n} pair that look like duplicates", { n: 1 }) : tr("{n} pairs that look like duplicates", { n: l.duplicates.length })),
    l.tooLong.length && tr("{n} too long", { n: l.tooLong.length }),
    l.gonePaths.length && tr("{n} with a path that is gone", { n: l.gonePaths.length }),
    l.secrets?.length && tr("{n} with a secret", { n: l.secrets.length }),
    l.indexOver && tr("the index is over 4 KB"),
  ].filter(Boolean) as string[];
  return (
    <>
      <SetTitle title={tr("Memory")}>
        <Button variant="primary" size="sm" onClick={() => setAdding(true)} tip={tr("Write a note yourself")}>
          {tr("Add note")}
        </Button>
      </SetTitle>
      <SetGroup>
        <SetRow label={tr("How agents remember")} tip={tr("Taskdesk memory: one store in your home folder (~/.taskdesk/memory) that every model reads and writes through Taskdesk.")}>
          <Select
            className="mem-mode"
            ariaLabel={tr("How agents remember")}
            value={state.setting}
            onChange={(m) => setMode(m as MemoryMode)}
            options={MODES.map(([m, label, tip]) => ({
              value: m,
              short: tr(label),
              label: (
                <span className="mem-mode-opt">
                  <span>{tr(label)}</span>
                  <small>{tr(tip)}</small>
                </span>
              ),
            }))}
          />
        </SetRow>
        {state.mode !== state.setting && (
          <SetRow label={tr("This server")}>
            <span className="muted">{tr("An admin set it to “{mode}” for everyone", { mode: tr(MODES.find(([m]) => m === state.mode)?.[1] ?? "") })}</span>
          </SetRow>
        )}
      </SetGroup>
      {adding && (
        <SetGroup title={tr("New note")}>
          <NoteEditor
            onCancel={() => setAdding(false)}
            onSaved={(name) => {
              setAdding(false);
              void load();
              setOpen(name);
              flash(tr('Saved "{name}".', { name }));
            }}
          />
        </SetGroup>
      )}
      <SetGroup
        title={q || type !== "all" ? tr("Notes · {n} of {total}", { n: shown.length, total: state.notes.length }) : tr("Notes")}
        tip={`${l.notes} · ${kb(l.bytes)} · ${tr("index {size}", { size: kb(l.indexBytes) })} · ${state.dir}`}
        actions={<SearchField size="sm" ref={searchRef} className="mem-search-input" placeholder={tr("Search notes")} value={q} onChange={setQ} shortcut="/" />}
      >
        {state.notes.length > NOTES_PAGE && (
          <div className="mrow mem-filter">
            <Segmented
              label={tr("Type")}
              value={type}
              onChange={setType}
              options={[
                { value: "all" as TypeFilter, label: tr("All"), count: state.notes.length },
                ...TYPES.map((t) => ({ value: t as TypeFilter, label: upFirst(tr(t)), tip: tr(TYPE_TIP[t]), count: state.notes.filter((n) => n.type === t).length })).filter((o) => o.count > 0),
              ]}
            />
          </div>
        )}
        {gone && (
          <div className="mrow mem-gone">
            <span>
              {tr("Forgot “{name}”.", { name: gone })}
            </span>
            <span className="mrow-fill" />
            <Button variant="ghost" size="sm" onClick={() => (restore(gone), setGone(null))}>
              {tr("Undo")}
            </Button>
          </div>
        )}
        {shown.length === 0 && (q.trim() ? <SearchEmpty query={q} things={tr("notes")} onClear={() => setQ("")} /> : <Empty>{state.notes.length ? tr("No note matches.") : tr("No notes yet. Agents save what you tell them to remember, and the nightly run adds what the day taught.")}</Empty>)}
        {visible.map((n) => (
          <NoteRow key={n.name} note={n} query={q} open={open === n.name} onToggle={() => setOpen(open === n.name ? null : n.name)} onForget={() => forget(n.name)} onSaved={() => void load()} flash={flash} />
        ))}
        {shown.length > visible.length && (
          <div className="mrow mem-more">
            <Button variant="ghost" size="sm" onClick={() => setLimit(visible.length + NOTES_PAGE)}>
              {tr("Show {n} more", { n: Math.min(NOTES_PAGE, shown.length - visible.length) })}
            </Button>
            <span className="muted">{tr("{n} of {total}", { n: visible.length, total: shown.length })}</span>
            <span className="mrow-fill" />
            <Button variant="ghost" size="sm" onClick={() => setLimit(shown.length)}>
              {tr("Show all {n}", { n: shown.length })}
            </Button>
          </div>
        )}
      </SetGroup>
      <SetAdvanced>
        <SetRow label={tr("Import the models' own memories")} tip={tr("Bring in what Claude Code, Codex and Antigravity kept in their own memories (also runs every 6 hours)")}>
          <Button busy={busy} size="sm" onClick={importNow} disabled={busy}>
            {busy ? tr("Importing…") : tr("Import")}
          </Button>
        </SetRow>
        {issues.length > 0 && (
          <SetRow label={tr("Notes to clean up")} tip={tr("The nightly run merges duplicates, removes what is stale and keeps the index small")}>
            <span className="muted">{issues.join(" · ")}</span>
          </SetRow>
        )}
        {state.trash.length > 0 && <SetRow label={tr("Trash")} tip={tr("Forgotten notes: bring one back with Restore. The trash keeps the last 200 for 180 days.")} />}
        {state.trash.slice(0, 8).map((t) => (
          <SetRow key={`${t.name}-${t.at}`} label={<span className="mem-trash-name">{t.name}</span>}>
            <span className="muted">{new Date(t.at).toLocaleDateString(uiLocale())}</span>
            {!state.notes.some((n) => n.name === t.name) && (
              <Button variant="ghost" size="sm" onClick={() => restore(t.name)}>
                {tr("Restore")}
              </Button>
            )}
          </SetRow>
        ))}
      </SetAdvanced>
    </>
  );
}

/** The day a note was last changed: its "updated" day (YYYY-MM-DD) as that calendar day here, not as midnight UTC,
 *  which shows the day before west of UTC; else the file's time. */
const noteDay = (note: MemoryNoteMeta) => (note.updated ? (parseDay(note.updated) ?? new Date(note.updated)) : new Date(note.mtimeMs));

/** A note's day, short for a long list: "12 Dec", with the year only when it is not this year. */
function shortDay(d: Date): string {
  if (Number.isNaN(d.getTime())) return "";
  const thisYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(uiLocale(), thisYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
}

function NoteRow({ note, query, open, onToggle, onForget, onSaved, flash }: { note: MemoryNoteMeta; query: string; open: boolean; onToggle: () => void; onForget: () => void; onSaved: () => void; flash: (t: string) => void }) {
  const tr = useT();
  const [full, setFull] = useState<MemoryNote | null>(null);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!open) {
      setEditing(false);
      return;
    }
    api
      .memoryNote(note.name)
      .then(setFull)
      .catch((e) => flash((e as Error).message));
  }, [open, note.name, note.mtimeMs]);
  return (
    <Collapsible className={`mem-note ${open ? "open" : ""}`} open={open} onOpenChange={onToggle}>
      <CollapsibleTrigger className="mrow mem-head">
        <Badge className={`mem-type t-${note.type ?? "none"}`} tip={tr(TYPE_TIP[(note.type ?? "") as MemoryType] ?? "No type")}>
          {tr(note.type ?? "note")}
        </Badge>
        <span className="mem-text">
          <span className="mem-name"><Highlight text={note.name} query={query} /></span>
          <span className="mem-desc"><Highlight text={note.description} query={query} /></span>
        </span>
        <span className="muted mem-date" title={note.updated ?? new Date(note.mtimeMs).toISOString().slice(0, 10)}>{shortDay(noteDay(note))}</span>
      </CollapsibleTrigger>
      <CollapsibleContent>
      {full && !editing && (
        <div className="mem-body">
          <pre>{full.body}</pre>
          <div className="mem-meta muted">
            {full.source && <span>{tr("from {source}", { source: full.source })}</span>}
            {full.project && <span>{tr("only in {project}", { project: full.project })}</span>}
          </div>
          <div className="mem-actions">
            <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
              {tr("Edit")}
            </Button>
            <Button variant="ghost" size="sm" onClick={onForget} tip={tr("To the trash: Undo, or Restore below")}>
              {tr("Forget")}
            </Button>
          </div>
        </div>
      )}
      {full && editing && (
        <div className="mem-body">
          <NoteEditor
            note={full}
            onCancel={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              onSaved();
              flash(tr('Saved "{name}".', { name: note.name }));
            }}
          />
        </div>
      )}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Inline editor of one note (new or existing): type, one-line description, the text. ⌘↵ saves, esc cancels. */
function NoteEditor({ note, onCancel, onSaved }: { note?: MemoryNote; onCancel: () => void; onSaved: (name: string) => void }) {
  const tr = useT();
  const [type, setType] = useState<MemoryType>(((note?.type as MemoryType) ?? "user") as MemoryType);
  const [description, setDescription] = useState(note?.description ?? "");
  const [body, setBody] = useState(note?.body ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [similar, setSimilar] = useState(false);
  const save = () => {
    setErr(null);
    api
      .saveMemoryNote({ name: note?.name, type, description, body, ...(similar ? { new: true } : {}) })
      .then((r) => onSaved(r.name))
      .catch((e) => {
        const m = (e as Error).message;
        setErr(m);
        if (/nearly the same/.test(m)) setSimilar(true);
      });
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      save();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    }
  };
  return (
    <div className="mem-edit" onKeyDown={keys}>
      <Segmented className="mem-types" label={tr("Type")} value={type} onChange={setType} options={TYPES.map((t) => ({ value: t, label: tr(t), tip: tr(TYPE_TIP[t]) }))} />
      <Input className="set-input" placeholder={tr("One line: what it is and when it matters")} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} autoFocus={!note} aria-label={tr("Description")} />
      <Textarea className="set-input mem-area" placeholder={type === "feedback" || type === "project" ? tr("The fact. Then a line **Why:** with the reason.") : tr("The fact, in plain words.")} value={body} onChange={(e) => setBody(e.target.value)} rows={Math.min(14, Math.max(4, body.split("\n").length + 1))} aria-label={tr("Text")} />
      {err && <div className="mem-err">{err}</div>}
      <div className="mem-actions">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          {tr("Cancel")}
        </Button>
        <Button variant="primary" size="sm" onClick={save} disabled={!description.trim() || !body.trim()} tip="⌘↵">
          {similar ? tr("Save anyway") : tr("Save")}
        </Button>
      </div>
    </div>
  );
}
