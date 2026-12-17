// To-dos (docs/todos.md): the one list of things to do, an issue tracker like Linear shared with the team. One page
// (#/todos, G T, the sidebar's To-dos row) in two styles (the person's `todoStyle`, Settings › To-dos):
// Simple (the default) is a plain checklist by due date: a circle to tick (the to-do is struck through, then goes to
// Done at the bottom), groups only once there are groups, Mine · Everyone (F) only with several people, who does it
// only when a to-do on screen is someone else's. Advanced is the Linear-like page: List (default) or Board with the
// lanes Todo · I do it · Done, status, priority, labels and Display (D). To-dos are things people do: the issues agents
// do (each task's own) never show here (`forPeople`). The quick add on top takes one line; a small model then names and
// files it in the background (server/issuetidy.ts). A click opens the details pane on the right: everything edits in
// place, no dialogs. Keys on this page: C new to-do, J/K move, ↵ open, X done, M give it to me, F Mine/Everyone,
// ⌫ delete (Z undo), / search, Esc close; Advanced also S status, P priority, V board/list, D Display.
// The open to-dos of done cards are issues assigned to me (server/issues.ts `syncCardTodos`): ticking one ticks its card.
import { ariaKeys } from "./keys.ts";
import { DatePick, TimePick } from "./DatePick.tsx";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { agoText } from "./ago.ts";
import { api, nowText, type Issue, type IssueFields, type IssueGroup, type IssueList, type IssueStatus, type Task } from "./api.ts";
import { fold, hasFolded } from "./find.ts";
import { terms } from "./search.ts";
import { I } from "./icons.tsx";
import { ShowWho } from "./SideSort.tsx";
import { Badge, Button, Chip, Dot, Empty, Highlight, IconButton, SearchEmpty, SearchField, Segmented, Select, Kbd } from "./ui.tsx";
import { IssuesSkeleton } from "./skeletons.tsx";
import { Button as UiButton } from "./components/ui/button.tsx";
import { Input } from "./components/ui/input.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { Label } from "./components/ui/label.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { RadioGroup, RadioGroupItem } from "./components/ui/radio-group.tsx";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "./components/ui/popover.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, menuItem } from "./components/ui/dropdown-menu.tsx";
import { needsYou } from "./view.ts";
import { LANES, STATUS_NAMES, whoShown, todoStyleOf, dueSections, othersShown, type TodoStyle, PRIORITY_NAMES, NO_LABEL, ORDER_FIELDS, PROPS, DEFAULT_GROUP, FIXED_KEYS, addFieldsFor, byDone, cleanGroupBy, cleanHidden, cleanOrderDir, cleanOrderField, cleanWho, displayChanged, doneLast, dropFields, existingGroup, groupingsFor, groupIssues, hasDirection, nextGroupBy, orderSorter, recentEnough, uniqueOrder, DONE_WINDOWS, DEFAULT_DONE_WINDOW, doneWindowMs, doneWindowOf, type DoneWindow, type GroupBy, type Layout, type OrderDir, type OrderField, type Prop, dropInto, issueBack, issueChangeText, laneOf, boardLaneIds, peopleLaneName, matches, nextWho, quickAddHow, shownFor, mineGroupIds, type AddTarget, type LaneId, type Who } from "./issues.ts";
import { GROUP_COLORS, REMIND_STEPS, dueLabel, hasTime, remindLabel } from "./todos.ts";
import { NEW_TODO, TODOS_EVENT } from "./Todos.tsx";
import { record, undoable } from "./undo.ts";
import { serverText, t, useT } from "./i18n.ts";
import { isTyping, inField, inOverlay } from "./typing.ts";
import "./css/todos-simple.css";

/** After an undo: every list of to-dos loads again (this page, the sidebar). */
const reloadTodos = () => void window.dispatchEvent(new Event(TODOS_EVENT));

const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      // private mode
    }
  },
};

/** The page's filter (Mine · All · Agents) from App.tsx: ⌘K "To-dos: …" sends it with the filter as `detail`. */
export { TODOS_WHO, TODOS_ORDER, TODOS_GROUP, TODOS_DISPLAY } from "./issues.ts";
export { PriorityIcon } from "./PriorityIcon.tsx";
import { PriorityIcon } from "./PriorityIcon.tsx";
import { TODOS_WHO, TODOS_ORDER, TODOS_GROUP, TODOS_DISPLAY } from "./issues.ts";

const STATUS_ORDER: IssueStatus[] = ["backlog", "todo", "progress", "review", "done", "canceled"];
const DAY = 86_400_000;
/** The service says the person's settings changed (web/App.tsx sends it). */
const SETTINGS_EVENT = "taskdesk:settings";

export function StatusIcon({ s, size = 14 }: { s: IssueStatus; size?: number }) {
  const tr = useT();
  const c = { backlog: "var(--ink-faint)", todo: "var(--ink-muted)", progress: "var(--st-progress)", review: "var(--st-review)", done: "var(--st-done)", canceled: "var(--ink-faint)" }[s];
  return (
    <svg className="is-st" width={size} height={size} viewBox="0 0 14 14" aria-label={tr(STATUS_NAMES[s])} role="img">
      {s === "backlog" && <circle cx="7" cy="7" r="5.5" fill="none" stroke={c} strokeWidth="1.5" strokeDasharray="2.2 2" />}
      {s === "todo" && <circle cx="7" cy="7" r="5.5" fill="none" stroke={c} strokeWidth="1.5" />}
      {s === "progress" && (
        <>
          <circle cx="7" cy="7" r="5.5" fill="none" stroke={c} strokeWidth="1.5" />
          <path d="M7 3.5A3.5 3.5 0 0 1 7 10.5Z" fill={c} />
        </>
      )}
      {s === "review" && (
        <>
          <circle cx="7" cy="7" r="5.5" fill="none" stroke={c} strokeWidth="1.5" />
          <path d="M7 3.5A3.5 3.5 0 1 1 3.5 7H7Z" fill={c} />
        </>
      )}
      {s === "done" && (
        <>
          <circle cx="7" cy="7" r="6.25" fill={c} />
          <path d="M4.5 7.2l1.8 1.8 3.3-3.6" fill="none" stroke="var(--surface)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      {s === "canceled" && (
        <>
          <circle cx="7" cy="7" r="6.25" fill={c} />
          <path d="M5 5l4 4M9 5l-4 4" stroke="var(--surface)" strokeWidth="1.5" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

/** "+ tag" in a to-do's details: type to filter the tags, ↑ ↓ and Enter or a click pick one; a new name makes the tag.
 *  Our own list (no browser datalist), each tag with its colour. */
function TagPick({ value, onChange, tags, onPick }: { value: string; onChange: (v: string) => void; tags: { name: string; color: string }[]; onPick: (t: string) => void }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  const q = fold(value.trim());
  const shown = tags.filter((t) => hasFolded(t.name, q)).slice(0, 12);
  const fresh = q && !tags.some((t) => fold(t.name) === q) ? value.trim() : null;
  const rows: { name: string; color?: string; fresh?: boolean }[] = [...shown, ...(fresh ? [{ name: fresh, fresh: true }] : [])];
  const pick = (n: string) => {
    onPick(n);
    setHi(0);
  };
  const listId = useId();
  const listOpen = open && rows.length > 0;
  return (
    // The tags under the field: a listbox attached to it (a popover; the focus stays in the field).
    <Popover open={listOpen} onOpenChange={(o) => o || setOpen(false)}>
      <PopoverAnchor asChild>
        <span className="tag-pick">
          <Input
            ref={field}
            className="is-inline-input small"
            value={value}
            placeholder={tr("+ tag")}
            role="combobox"
            aria-expanded={listOpen}
            aria-controls={listOpen ? listId : undefined}
            aria-activedescendant={listOpen && rows[hi] ? `${listId}-${hi}` : undefined}
            aria-autocomplete="list"
            aria-label={tr("Add a tag")}
            onFocus={() => { cancelled.current = false; setOpen(true); }}
            onBlur={() => {
              const skip = cancelled.current;
              cancelled.current = false;
              setOpen(false);
              if (!skip && value.trim()) pick(value.trim());
            }}
            onChange={(e) => (onChange(e.target.value), setHi(0), setOpen(true))}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") (e.preventDefault(), setHi((h) => Math.min(rows.length - 1, h + 1)));
              else if (e.key === "ArrowUp") (e.preventDefault(), setHi((h) => Math.max(0, h - 1)));
              else if (e.key === "Enter") (e.preventDefault(), rows[hi] ? pick(rows[hi].name) : value.trim() && pick(value.trim()));
              else if (e.key === "Escape") { e.stopPropagation(); cancelled.current = true; onChange(""); (e.target as HTMLInputElement).blur(); }
            }}
          />
        </span>
      </PopoverAnchor>
      <PopoverContent className="tag-pick-list" role="listbox" id={listId} aria-label={tr("Tags")} onOpenAutoFocus={(e) => e.preventDefault()} onCloseAutoFocus={(e) => e.preventDefault()} onInteractOutside={(e) => e.target === field.current && e.preventDefault()}>
        {rows.map((r, k) => (
          <div key={r.name + (r.fresh ? "+" : "")} id={`${listId}-${k}`} role="option" aria-selected={k === hi} className={menuItem} data-highlighted={k === hi ? "" : undefined} onMouseEnter={() => setHi(k)} onMouseDown={(e) => (e.preventDefault(), pick(r.name))}>
            <span className="select-ico">{r.fresh ? <I.plus /> : <i className="tag-dot" style={{ background: r.color }} />}</span>
            {r.fresh ? tr("Make the tag “{name}”", { name: r.name }) : r.name}
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}

function Avatar({ who, people, task }: { who: string | null; people: IssueList["people"]; task?: Task }) {
  const tr = useT();
  if (who === "agent") {
    const state = task ? (task.status === "archived" ? "" : task.busy || task.status === "working" ? "working" : needsYou(task) ? "needs" : "") : "";
    return (
      <span className={`is-av agent ${state}`} data-tip={tr("An agent does it")}>
        <I.orchestrator />
      </span>
    );
  }
  if (!who) return <span className="is-av none" data-tip={tr("Nobody yet")} />;
  const name = people.find((p) => p.id === who)?.name ?? who;
  return (
    <span className="is-av person" data-tip={name === "You" ? tr("I do it") : name}>
      {(name === "You" ? tr("Y") : name[0] ?? "?").toUpperCase()}
    </span>
  );
}

/** The live state of an agent's task: working (with its Now line), needs you, or done. */
export function AgentState({ task }: { task?: Task }) {
  const tr = useT();
  if (!task) return null;
  if (task.status === "archived") return <Badge size="sm">{tr("Archived")}</Badge>;
  if (needsYou(task)) return <Badge tone="warn" size="sm"><Dot tone="warn" size="sm" />{task.pending === "done" ? tr("Done · check it") : tr("Needs you")}</Badge>;
  if (task.busy || task.status === "working") return <Badge tone="ok" size="sm"><Dot tone="ok" size="sm" pulse />{tr("Working")}</Badge>;
  return <Badge size="sm">{tr("Idle")}</Badge>;
}

const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function Due({ due, done }: { due?: string; done?: boolean }) {
  const tr = useT();
  if (!due) return null;
  const l = dueLabel(due, Date.now(), tr);
  return <span className={`is-due ${done ? "" : l.tone}`}>{l.text}</span>;
}

type Props = {
  tasks: Task[];
  multi: boolean;
  onOpenTask: (t: Task) => void;
  flash: (m: string, o?: { undo?: boolean }) => void;
  onBack: () => void;
  /** Beside a task (web/side.ts, the split version): always the list, the page keys only after a click into it. */
  side?: boolean;
  /** The full page: its button to show the to-dos beside the task instead (⇧J). */
  onBeside?: () => void;
};

export function IssuesPage({ tasks, multi, onOpenTask, flash, onBack, side = false, onBeside }: Props) {
  const tr = useT();
  const [data, setData] = useState<IssueList | null>(null);
  // Advanced's layout (this device): the list by default, the board when picked (V, Display).
  const [savedView, setView] = useState<"board" | "list">(() => (store.get("issues:view") === "board" ? "board" : "list"));
  const view = side ? "list" : savedView;
  // Beside a task the page's keys work only while the person works in it (the last click was inside).
  const rootRef = useRef<HTMLElement>(null);
  const active = useRef(!side);
  useEffect(() => {
    if (!side) return;
    const on = (e: PointerEvent) => {
      active.current = !!rootRef.current?.contains(e.target as Node);
    };
    window.addEventListener("pointerdown", on, true);
    return () => window.removeEventListener("pointerdown", on, true);
  }, [side]);
  const [group, setGroup] = useState<string>(() => store.get("issues:group") ?? "all");
  const [who, setWho] = useState<Who>(() => cleanWho(store.get("issues:who"), store.get("issues:mine")));
  // Display (D, like Linear's Display options; this device): the Grouping of each layout (the list's sections, the
  // board's columns), one Ordering with its direction (tie-breakers inside it) and the properties a row shows.
  const [listBy, setListBy] = useState<GroupBy>(() => cleanGroupBy(store.get("issues:listBy"), "list"));
  const [boardBy, setBoardBy] = useState<GroupBy>(() => cleanGroupBy(store.get("issues:boardBy"), "board"));
  const [orderBy, setOrderBy] = useState<OrderField>(() => cleanOrderField(store.get("issues:orderBy")));
  const [orderDir, setOrderDir] = useState<OrderDir>(() => cleanOrderDir(store.get("issues:orderDir")));
  /** The board's Done column (or Done ones in other columns): older ones too, after "Show N older". */
  const [allDone, setAllDone] = useState(false);
  // How long done ones stay (Display › Done): the person's own setting on the service (`doneWindow`, #1465), so it
  // follows them to every device and their agents can change it; read again when the service says settings changed.
  const [doneWindow, setDoneWindowState] = useState<DoneWindow>(DEFAULT_DONE_WINDOW);
  // Simple checklist or the advanced page: the person's own setting (`todoStyle`), read the same way.
  const [style, setStyleState] = useState<TodoStyle>("simple");
  const simple = style === "simple";
  useEffect(() => {
    let live = true;
    const read = () =>
      void api
        .settings()
        .then((s) => live && (setDoneWindowState(doneWindowOf(s.doneWindow)), setStyleState(todoStyleOf(s.todoStyle))))
        .catch(() => {});
    read();
    window.addEventListener(SETTINGS_EVENT, read);
    return () => {
      live = false;
      window.removeEventListener(SETTINGS_EVENT, read);
    };
  }, []);
  const setDoneWindow = (w: DoneWindow) => {
    const was = doneWindow;
    setDoneWindowState(w);
    setAllDone(false);
    api.saveSettings({ doneWindow: w }).catch((e: Error) => (setDoneWindowState(was), flash(e.message)));
  };
  const setStyle = (v: TodoStyle) => {
    const was = style;
    setStyleState(v);
    setOrderOpen(false);
    api.saveSettings({ todoStyle: v }).then(
      () => flash(v === "simple" ? tr("To-dos: simple checklist") : tr("To-dos: advanced, with board, status and priority")),
      (e: Error) => (setStyleState(was), flash(e.message)),
    );
  };
  const doneWin = DONE_WINDOWS.find((w) => w.id === doneWindow)!;
  const [hidden, setHidden] = useState<Prop[]>(() => cleanHidden(store.get("issues:hide")));
  const shows = (p: Prop) => !hidden.includes(p);
  const [orderOpen, setOrderOpen] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  /** Board columns folded to a thin strip (this device), e.g. Done: a lane's id, or `<grouping>:<key>` for the others. */
  const [shutLanes, setShutLanes] = useState<string[]>(() => (store.get("issues:folded") ?? "").split(",").filter(Boolean));
  useEffect(() => store.set("issues:folded", shutLanes.join(",")), [shutLanes]);
  const toggleFold = (id: string) => setShutLanes((f) => (f.includes(id) ? f.filter((x) => x !== id) : [...f, id]));
  const [tagsOpen, setTagsOpen] = useState(false);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [addingAt, setAddingAt] = useState<string | null>(null);
  // The one way to add a to-do from the top: New to-do (C, ⇧T). In the list a slim row above it (Esc or leaving it empty
  // closes it); on the board by who does it, the lane's own input in the lane a new to-do lands in (set below).
  const [quickOpen, setQuickOpen] = useState(false);
  const openQuickRef = useRef(() => {});
  const openQuick = useCallback(() => openQuickRef.current(), []);
  // Undo (Z): every change here goes on the app's one history (undo.ts); App.tsx's Z takes them back, newest first.
  const addRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    api
      .issues()
      .then(setData)
      .catch((e: Error) => flash(e.message));
  }, [flash]);
  useEffect(() => {
    load();
    const on = () => load();
    window.addEventListener(TODOS_EVENT, on);
    return () => window.removeEventListener(TODOS_EVENT, on);
  }, [load]);
  useEffect(() => {
    const on = () => openQuick();
    // ⇧T (App.tsx) while this page shows: the quick add, not the sidebar's editor (YourTodos does not listen then).
    window.addEventListener(NEW_TODO, on);
    return () => window.removeEventListener(NEW_TODO, on);
  }, [openQuick]);
  useEffect(() => store.set("issues:view", savedView), [savedView]);
  useEffect(() => store.set("issues:group", group), [group]);
  useEffect(() => store.set("issues:who", who), [who]);
  useEffect(() => {
    const on = (e: Event) => setWho(cleanWho((e as CustomEvent<string>).detail));
    window.addEventListener(TODOS_WHO, on);
    return () => window.removeEventListener(TODOS_WHO, on);
  }, []);
  useEffect(() => {
    store.set("issues:listBy", listBy);
    store.set("issues:boardBy", boardBy);
    store.set("issues:orderBy", orderBy);
    store.set("issues:orderDir", orderDir);
    store.set("issues:hide", hidden.join(","));
  }, [listBy, boardBy, orderBy, orderDir, hidden]);
  const resetDisplay = () => (setListBy(DEFAULT_GROUP.list), setBoardBy(DEFAULT_GROUP.board), setOrderBy("priority"), setOrderDir("asc"), setHidden([]));
  /** The grouping of the layout on screen, and its change (Display › Grouping, G). */
  const layout: Layout = view;
  const groupBy = layout === "board" ? boardBy : listBy;
  const setGroupBy = (g: GroupBy) => (layout === "board" ? setBoardBy(cleanGroupBy(g, "board")) : setListBy(g));
  useEffect(() => {
    // ⌘K "To-dos: order by …", "group by …" (the layout on screen; "no grouping" shows the list) and "display options".
    const order = (e: Event) => (setOrderBy(cleanOrderField((e as CustomEvent<string>).detail)), setOrderDir("asc"));
    const grp = (e: Event) => {
      const g = cleanGroupBy((e as CustomEvent<string>).detail);
      if (store.get("issues:view") === "board" && g !== "none") setBoardBy(g);
      else (setListBy(g), setView("list"));
    };
    const disp = () => setOrderOpen(true);
    window.addEventListener(TODOS_ORDER, order);
    window.addEventListener(TODOS_GROUP, grp);
    window.addEventListener(TODOS_DISPLAY, disp);
    return () => (window.removeEventListener(TODOS_ORDER, order), window.removeEventListener(TODOS_GROUP, grp), window.removeEventListener(TODOS_DISPLAY, disp));
  }, []);

  const me = data?.me ?? "me";
  const people = data?.people ?? [];
  // Mine · Everyone only with several people on this server; alone everything is mine.
  const team = whoShown(people);
  const groups = data?.groups ?? [];
  const byTaskId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const taskOf = useCallback((id?: string) => (id ? byTaskId.get(id) : undefined), [byTaskId]);

  /** Change an issue at once on screen, then on the server; on an error load the truth again. */
  const edit = useCallback(
    (i: Issue, fields: IssueFields) => {
      const back = issueBack(i, fields);
      record(issueChangeText(i, fields, tr), () => api.editIssue(i.id, back).then(reloadTodos));
      setData((d) => (d ? { ...d, issues: d.issues.map((x) => (x.id === i.id ? optimistic(x, fields) : x)) } : d));
      return api.editIssue(i.id, fields).then(
        (n) => setData((d) => (d ? { ...d, issues: d.issues.map((x) => (x.id === n.id ? n : x)) } : d)),
        (e: Error) => {
          flash(e.message);
          load();
        },
      );
    },
    [flash, load, tr],
  );

  /** Ticks a to-do (X, its circle): done, or open again. In the simple list a ticked one stays in its place, struck
   *  through, for 3 s (Z takes it back), then goes to Done at the bottom. */
  const [justDone, setJustDone] = useState<string[]>([]);
  const check = useCallback(
    (i: Issue) => {
      const closed = i.status === "done" || i.status === "canceled";
      if (!closed) {
        setJustDone((j) => [...j, i.id]);
        setTimeout(() => setJustDone((j) => j.filter((x) => x !== i.id)), 3000);
      }
      void edit(i, { status: closed ? "todo" : "done" });
    },
    [edit],
  );

  const remove = useCallback(
    (i: Issue) => {
      setData((d) => (d ? { ...d, issues: d.issues.filter((x) => x.id !== i.id) } : d));
      if (open === i.id) setOpen(null);
      undoable(tr("Deleted “{text}”", { text: i.text.slice(0, 40) }), () => api.deleteIssue(i.id), () => api.restoreIssue(i).then(reloadTodos)).then(
        () => flash(tr("Deleted “{text}”", { text: i.text.slice(0, 40) }), { undo: true }),
        (e: Error) => {
          flash(e.message);
          load();
        },
      );
    },
    [flash, load, open, tr],
  );

  // Let an agent do it (▷ on a row, A, the details pane): a new task does the to-do and ticks it when done; its chat opens
  // at once. The to-do stays on the list with the agent's state.
  const [handing, setHanding] = useState<string | null>(null);
  const handOff = useCallback(
    (i: Issue) => {
      if (handing) return;
      setHanding(i.id);
      undoable(
        tr("Handed “{text}” to an agent", { text: i.text.slice(0, 40) }),
        () => api.todoTask({ id: i.id }),
        async (t) => {
          await api.action(t.id, "stop").catch(() => {});
          await api.action(t.id, "delete");
          reloadTodos();
        },
      )
        .then((t) => {
          load();
          onOpenTask(t);
        })
        .catch((e: Error) => flash(e.message))
        .finally(() => setHanding(null));
    },
    [handing, flash, load, onOpenTask, tr],
  );
  /** The agent's task of a to-do while it still runs (not archived). */
  const liveAgent = (i: Issue) => {
    const t = i.agentTask ? taskOf(i.agentTask) : undefined;
    return t && t.status !== "archived" ? t : undefined;
  };

  // Build Mine's tabs before filtering the list so a search stays in the selected group.
  const scoped = useMemo(() => (data?.issues ?? []).filter((i) => shownFor(i, who, me, team, simple)), [data, who, me, team, simple]);
  const showOlder = !simple && view === "board" && allDone;
  const mineGroups = useMemo(() => mineGroupIds(scoped, who, me, team, simple, Date.now(), showOlder ? Infinity : doneWindowMs(doneWindow)), [team, who, me, simple, scoped, showOlder, doneWindow]);
  const tabs = useMemo(() => mineGroups ? groups.filter((g) => mineGroups.has(g.id)) : groups, [groups, mineGroups]);
  const noGroup = mineGroups ? mineGroups.has("none") : data?.issues.some((i) => !i.group);
  useEffect(() => {
    if (data && group !== "all" && !(group === "none" ? noGroup : tabs.some((g) => g.id === group))) setGroup("all");
  }, [data, group, tabs, noGroup]);
  const shown = useMemo(() => scoped.filter((i) => (group === "all" || (i.group || "none") === group) && matches(i, q)), [scoped, group, q]);
  const shownLanes = useMemo(() => LANES.filter((l) => boardLaneIds(who, team).includes(l.id)), [who, team]);
  // The board's lanes, in order.
  const lanes = useMemo(() => {
    const by: Record<LaneId, Issue[]> = { backlog: [], people: [], agents: [], done: [] };
    for (const i of shown) by[laneOf(i)].push(i);
    const cmp = orderSorter<Issue>(orderBy, orderDir);
    by.backlog.sort(cmp);
    by.people.sort(cmp);
    by.agents.sort(cmp);
    by.done.sort(byDone);
    return by;
  }, [shown, orderBy, orderDir]);
  const recentDone = (i: Issue) => recentEnough(i, Date.now(), doneWindowMs(doneWindow));
  // The board's Done lane: the chosen window (Display › Done, 14 days by default), all after "Show N older".
  const doneShown = allDone ? lanes.done : lanes.done.filter(recentDone);
  const boardLanes = shownLanes;

  // What a group shows as its head, where + adds into it (Display › Grouping), for list sections and board columns.
  type Sec = { id: string; title: string; icon: ReactNode; items: Issue[]; target: AddTarget; agent?: boolean };
  const metaOf = useCallback(
    (by: GroupBy, k: string, labelOf: (k: string) => string): Omit<Sec, "items" | "id"> => {
      if (by === "status") return { title: tr(STATUS_NAMES[k as IssueStatus]), icon: <StatusIcon s={k as IssueStatus} />, target: { kind: "status", status: k as IssueStatus } };
      if (by === "priority") return { title: tr(PRIORITY_NAMES[Number(k)]), icon: <PriorityIcon p={Number(k)} />, target: { kind: "priority", priority: Number(k) } };
      if (by === "label") {
        const name = k === NO_LABEL ? NO_LABEL : labelOf(k);
        return { title: k === NO_LABEL ? tr("No label") : name, icon: <span className={`is-lbl-dot ${k === NO_LABEL ? "none" : ""}`} style={k === NO_LABEL ? undefined : { background: data?.labels.find((l) => l.name === name)?.color ?? "var(--ink-disabled)" }} />, target: { kind: "label", label: name } };
      }
      if (by === "group") {
        const g = groups.find((x) => x.id === k);
        return { title: g ? g.name : tr("No group"), icon: <span className={`is-gdot ${g ? "" : "none"}`} style={g ? { background: g.color } : undefined} />, target: { kind: "fields", fields: g ? { group: g.id } : {} } };
      }
      if (by === "who") {
        const name = k === "agent" ? tr("An agent") : !k ? tr("Nobody yet") : k === me ? tr("You") : (people.find((p) => p.id === k)?.name ?? k);
        return { title: name, icon: <Avatar who={k || null} people={people} />, target: { kind: "who", who: k || "none" }, agent: k === "agent" };
      }
      return { title: tr("To-dos"), icon: <StatusIcon s="todo" />, target: { kind: "all" } };
    },
    [tr, data, groups, me, people],
  );
  /** Groups of `by` over `items` (done ones last; `empty`: every group of a fixed grouping). */
  const groupsOf = useCallback(
    (items: Issue[], by: GroupBy, empty: boolean): Sec[] => {
      const cmp = doneLast(orderSorter<Issue>(orderBy, orderDir));
      const ctx = { me, people: people.map((p) => p.id), groups: groups.map((g) => g.id), labels: (data?.labels ?? []).map((l) => l.name) };
      const labelOf = (k: string) => data?.labels.find((l) => l.name.toLowerCase() === k)?.name ?? items.flatMap((i) => i.labels).find((l) => l.toLowerCase() === k) ?? k;
      return groupIssues(items, by, ctx, cmp, empty).map((g) => ({ id: g.key, items: g.items, ...metaOf(by, g.key, labelOf) }));
    },
    [orderBy, orderDir, me, people, groups, data, metaOf],
  );
  // The list's sections (done ones of the chosen window, last in each; a to-do with several labels is in each label's).
  const sections = useMemo(() => groupsOf(shown.filter(recentDone), listBy, false), [groupsOf, shown, listBy, doneWindow]);
  // The board's columns when it is grouped other than by who does it (its classic lanes). Status and priority keep their
  // empty columns, so a card can go there; "Won't do" only when something is in it.
  const lanesBoard = boardBy === "who";
  const cols = useMemo(() => (lanesBoard ? [] : groupsOf(shown.filter((i) => allDone || recentDone(i)), boardBy, FIXED_KEYS.includes(boardBy)).filter((c) => c.items.length || !(boardBy === "status" && c.id === "canceled"))), [lanesBoard, groupsOf, shown, boardBy, allDone, doneWindow]);
  const olderDone = useMemo(() => shown.filter((i) => !recentDone(i)).length, [shown, doneWindow]);
  /** Folded list sections (this device), keyed by grouping and section: Done and Won't do start folded. */
  const [folded, setFolded] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(store.get("issues:secFolded") ?? "") as Record<string, boolean>;
    } catch {
      return { "status:done": true, "status:canceled": true };
    }
  });
  useEffect(() => store.set("issues:secFolded", JSON.stringify(folded)), [folded]);

  // Simple: the open to-dos by due date (a just ticked one keeps its place), and the done ones of the window, last done
  // first, in their own section at the bottom (folded until opened, this device).
  const closedOf = (i: Issue) => i.status === "done" || i.status === "canceled";
  // The clock the sections read (like YourTodos in Todos.tsx): once a minute, so a to-do whose time or day passes while the
  // page stays open moves to Overdue (or Today, at midnight) with its label, not only at the next change of the list.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(tick);
  }, []);
  const simpleSecs = useMemo(() => {
    const keep = new Set(justDone);
    return dueSections(shown.filter((i) => !closedOf(i) || keep.has(i.id)).map((i) => (keep.has(i.id) ? { ...i, status: "todo" as const } : i)), now);
  }, [shown, justDone, now]);
  const simpleDone = useMemo(() => shown.filter((i) => closedOf(i) && !justDone.includes(i.id) && recentDone(i)).sort(byDone), [shown, justDone, doneWindow]);
  const searching = terms(q).length > 0;
  const doneKey = searching ? "simple:search:done" : "simple:done";
  const doneShut = folded[doneKey] ?? !searching;

  // The order J/K walks: what is on screen, top to bottom, column by column.
  const colKey = (id: string) => `${boardBy}:${id}`;
  const order = useMemo(() => {
    if (simple) return uniqueOrder([...simpleSecs.flatMap((x) => x.items), ...(doneShut ? [] : simpleDone)].map((i) => i.id));
    if (view === "board" && lanesBoard) return shownLanes.flatMap((l) => (l.id === "done" ? doneShown : lanes[l.id])).map((i) => i.id);
    if (view === "board") return uniqueOrder(cols.flatMap((c) => (shutLanes.includes(`${boardBy}:${c.id}`) ? [] : c.items)).map((i) => i.id));
    return uniqueOrder(sections.flatMap((s) => (folded[`${listBy}:${s.id}`] ? [] : s.items)).map((i) => i.id));
  }, [simple, simpleSecs, simpleDone, doneShut, view, lanesBoard, lanes, doneShown, cols, shutLanes, boardBy, sections, folded, shownLanes, listBy]);
  const byId = useCallback((id: string | null) => (id ? data?.issues.find((x) => x.id === id) : undefined), [data]);
  const current = byId(open);

  const add = (raw: string, asked: "backlog" | "me") => {
    const how = quickAddHow(team ? who : "all", asked, simple);
    const title = raw.trim();
    if (!title) return;
    const g = group !== "all" && group !== "none" ? group : undefined;
    const fields: IssueFields & { title: string } = { title, tidy: true, ...(g ? { group: g } : {}), assignee: how === "me" ? me : null, status: how === "me" ? "todo" : "backlog" };
    undoable(tr("Added “{text}”", { text: title.slice(0, 40) }), () => api.addIssue(fields), (i) => api.deleteIssue(i.id).then(reloadTodos)).then(
      (i) => {
        setData((d) => (d ? { ...d, issues: [...d.issues.filter((x) => x.id !== i.id), i] } : d));
        setSel(i.id);
        flash(simple ? tr("Added “{text}”", { text: title.slice(0, 40) }) : how === "me" ? tr("Added to your to-dos. We sort and tag it for you.") : tr("Added to the inbox. We sort and tag it for you."), { undo: true });
      },
      (e: Error) => flash(e.message),
    );
  };

  /** Add directly into a specific board column or list section (from its top-right + button). */
  const addAt = (raw: string, target: AddTarget, label: string) => {
    const title = raw.trim();
    if (!title) return;
    const g = group !== "all" && group !== "none" ? group : undefined;
    const init = addFieldsFor(target, me);
    const fields: IssueFields & { title: string } = { title, tidy: true, ...(g ? { group: g } : {}), status: init.status, assignee: init.assignee, ...(init.labels ? { labels: init.labels } : {}), ...(init.priority !== undefined ? { priority: init.priority } : {}) };
    undoable(tr("Added “{text}”", { text: title.slice(0, 40) }), () => api.addIssue(fields), (i) => api.deleteIssue(i.id).then(reloadTodos)).then(
      (i) => {
        setData((d) => (d ? { ...d, issues: [...d.issues.filter((x) => x.id !== i.id), i] } : d));
        setSel(i.id);
        flash(tr("Added to {list}. We sort and tag it for you.", { list: label }), { undo: true });
      },
      (e: Error) => flash(e.message),
    );
  };

  openQuickRef.current = () => {
    const lane: LaneId = quickAddHow(team ? who : "all", "backlog", simple) === "me" ? "people" : "backlog";
    if (!simple && view === "board" && lanesBoard && shownLanes.some((l) => l.id === lane)) {
      if (shutLanes.includes(lane)) toggleFold(lane);
      setAddingAt(`lane:${lane}`);
      return;
    }
    setQuickOpen(true);
    setTimeout(() => addRef.current?.focus(), 0);
  };

  const openInlineAdd = (key: string, unfoldSec?: string) => {
    if (unfoldSec) setFolded((f) => (f[unfoldSec] ? { ...f, [unfoldSec]: false } : f));
    setAddingAt((cur) => (cur === key ? null : key));
  };

  // Page keys: before the app's own (capture), only when not typing and no dialog is open.
  const keyState = useRef({ order, sel, open, view, data, orderBy, layout, simple, team, handOff, liveAgent });
  keyState.current = { order, sel, open, view, data, orderBy, layout, simple, team, handOff, liveAgent };
  useEffect(() => {
    const typing = () => isTyping();
    const on = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      // Display's own keys while it is open (each shows in its row's tooltip): G grouping, O ordering, R direction, 0 back
      // to the defaults; V, F and D as on the page, also with the focus inside it (Esc: Radix closes it). Not while one
      // of its dropdowns is open or the focus is in a field.
      const inDisplay = e.target instanceof Element && !!e.target.closest(".is-display");
      if (orderOpen && !keyState.current.simple && !e.metaKey && !e.ctrlKey && !e.altKey && !inField(e.target) && (inDisplay || !inOverlay(e)) && !document.querySelector("[data-slot=select-content]")) {
        const take = () => (e.preventDefault(), e.stopImmediatePropagation());
        const k = e.key;
        const step = <T,>(list: { id: T }[], cur: T) => list[(list.findIndex((x) => x.id === cur) + 1) % list.length].id;
        if (k === "g") return take(), keyState.current.layout === "board" ? setBoardBy((g) => nextGroupBy(g, "board")) : setListBy((g) => nextGroupBy(g, "list"));
        if (k === "o") return take(), setOrderBy((x) => step(ORDER_FIELDS, x));
        if (k === "r") return take(), setOrderDir((d) => (d === "asc" ? "desc" : "asc"));
        if (k === "0") return take(), resetDisplay();
        if (k === "d") return take(), setOrderOpen(false);
        if (k === "v" && !side) return take(), setView((v) => (v === "board" ? "list" : "board"));
        if (k === "f" && keyState.current.team) return take(), setWho(nextWho);
      }
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector(".scrim")) return;
      if (inOverlay(e)) return; // an open dropdown or calendar has its own keys
      if (!active.current && !rootRef.current?.contains(document.activeElement)) return;
      const s = keyState.current;
      const take = () => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      if (e.key === "Escape") {
        if (e.target === searchRef.current) return;
        if (typing()) {
          if (document.activeElement?.closest(".is-inline-add")) {
            take();
            setAddingAt(null);
            return;
          }
          if (document.activeElement?.closest(".is-add")) {
            take();
            setQuickOpen(false);
            return;
          }
          if (document.activeElement?.closest(".is-search")) {
            take();
            // Same as Settings and the chat list: Esc clears the text first, and leaves the field once it is empty.
            if (searchRef.current?.value) setQ("");
            else (document.activeElement as HTMLElement).blur();
            return;
          }
          if (document.activeElement?.closest(".issues-pg")) {
            take();
            (document.activeElement as HTMLElement).blur();
          }
          return;
        }
        if (orderOpen || tagsOpen || groupsOpen || addingAt) return take(), setOrderOpen(false), setTagsOpen(false), setGroupsOpen(false), setAddingAt(null);
        if (s.open) return take(), setOpen(null);
        return;
      }
      if (typing()) return;
      const i = s.data?.issues.find((x) => x.id === s.sel);
      const k = e.key;
      const move = (d: number) => {
        take();
        const idx = s.sel ? s.order.indexOf(s.sel) : -1;
        const next = s.order[Math.max(0, Math.min(s.order.length - 1, idx + d))];
        if (next) {
          setSel(next);
          if (s.open) setOpen(next);
          document.querySelector(`[data-issue="${next}"]`)?.scrollIntoView({ block: "nearest" });
        }
      };
      if (k === "j" || k === "ArrowDown") return move(1);
      if (k === "k" || k === "ArrowUp") return move(-1);
      if (k === "c") return take(), openQuick();
      if (k === "/") return take(), searchRef.current?.focus();
      if (k === "f" && s.team) return take(), setWho(nextWho);
      if (k === "v" && !s.simple) return take(), setView((v) => (v === "board" ? "list" : "board"));
      if (k === "d" && !s.simple) return take(), setOrderOpen((o) => !o);
      if (!i) return;
      if (k === "Enter") return take(), setOpen(i.id);
      if (k === "x") return take(), check(i);
      if (k === "a" && i.status !== "done" && i.status !== "canceled") {
        take();
        const t = keyState.current.liveAgent(i);
        return t ? onOpenTask(t) : keyState.current.handOff(i);
      }
      if (s.simple && (k === "s" || k === "p")) return;
      if (k === "s") return take(), void edit(i, { status: STATUS_ORDER[(STATUS_ORDER.indexOf(i.status) + 1) % 5] });
      if (k === "p") return take(), void edit(i, { priority: (i.priority + 1) % 5 });
      if (k === "m") return take(), void edit(i, { assignee: me, ...(i.status === "backlog" ? { status: "todo" as const } : {}) });
      if (k === "Backspace" || k === "Delete") return take(), remove(i);
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [edit, check, remove, me, side, orderOpen, tagsOpen, groupsOpen, addingAt]);

  // Drag and drop on the board.
  const [drag, setDrag] = useState<string | null>(null);
  /** The column a card is dragged from (a grouped board: the label it leaves) and the place it would land. */
  const [dragFrom, setDragFrom] = useState<string | null>(null);
  const [over, setOver] = useState<{ lane: string; before: string | null } | null>(null);
  const drop = (col: string, before: string | null) => {
    const i = byId(drag);
    setDrag(null);
    setOver(null);
    if (!i) return;
    if (!lanesBoard) return dropInCol(i, col, before);
    const lane = col as LaneId;
    const list = (lane === "done" ? doneShown : lanes[lane]).filter((x) => x.id !== i.id);
    const at = before ? list.findIndex((x) => x.id === before) : list.length;
    const prev = list[at - 1]?.order;
    const next = list[at]?.order;
    const ord = prev === undefined && next === undefined ? i.order : prev === undefined ? next! - 1 : next === undefined ? prev + 1 : (prev + next) / 2;
    if (lane === laneOf(i)) {
      if (lane === "done") return;
      // Your own order only shows under Order: Manual (Linear's rule); elsewhere the drop would seem to do nothing.
      if (orderBy !== "manual") return flash(tr("To drag into your own order, pick Display › Ordering › Manual · D"));
      void edit(i, { order: ord });
      return;
    }
    void edit(i, { ...dropInto(lane, i, me), order: ord });
  };

  /** A drop on a board grouped by status, priority, label or group: the card takes the column's value (a label column
   *  swaps the label it came from); inside its own column it only moves under Ordering › Manual. */
  const dropInCol = (i: Issue, col: string, before: string | null) => {
    const column = cols.find((c) => c.id === col);
    const list = (column?.items ?? []).filter((x) => x.id !== i.id);
    const at = before ? list.findIndex((x) => x.id === before) : list.length;
    const prev = list[at - 1]?.order;
    const next = list[at]?.order;
    const ord = prev === undefined && next === undefined ? i.order : prev === undefined ? next! - 1 : next === undefined ? prev + 1 : (prev + next) / 2;
    const f = dragFrom === null ? null : dropFields(i, boardBy, dragFrom, col, column?.target.kind === "label" ? column.target.label : col);
    if (!f) {
      if (orderBy !== "manual") return flash(tr("To drag into your own order, pick Display › Ordering › Manual · D"));
      return void edit(i, { order: ord });
    }
    void edit(i, { ...f, ...(orderBy === "manual" ? { order: ord } : {}) });
  };

  const groupOf = (id?: string) => (id ? groups.find((g) => g.id === id) : undefined);

  const card = (i: Issue) => {
    const g = groupOf(i.group);
    const t = taskOf(i.agentTask);
    return (
      <div
        key={i.id}
        data-issue={i.id}
        className={`is-card ${sel === i.id ? "sel" : ""} ${open === i.id ? "open" : ""} ${drag === i.id ? "dragging" : ""} ${over?.before === i.id ? "drop-before" : ""}`}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData("text/plain", i.key);
          e.dataTransfer.effectAllowed = "move";
          setDrag(i.id);
          setDragFrom(laneOfEl(e.currentTarget as HTMLElement) ?? null);
        }}
        onDragEnd={() => {
          setDrag(null);
          setOver(null);
        }}
        onDragOver={(e) => {
          if (!drag) return;
          e.preventDefault();
          e.stopPropagation();
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          const lane = laneOfEl(e.currentTarget as HTMLElement);
          if (lane) setOver({ lane, before: e.clientY < r.top + r.height / 2 ? i.id : nextIdIn(lane, i.id) });
        }}
        onClick={() => {
          setSel(i.id);
          setOpen(i.id);
        }}
      >
        <div className="is-card-top">
          {g && shows("group") && (
            <span className="is-card-group">
              <span className="is-gdot" style={{ background: g.color }} />
              {g.name}
            </span>
          )}
          <span className="sp" />
          {i.priority > 0 && shows("priority") && <PriorityIcon p={i.priority} />}
          {shows("assignee") && <Avatar who={i.assignee} people={people} task={t} />}
        </div>
        <div className="is-card-title"><Highlight text={i.text} query={q} /></div>
        {i.assignee === "agent" && t && i.status !== "done" && (
          <div className="is-card-now">
            <AgentState task={t} />
            {t.now?.text && (t.busy || t.status === "working") && <span className="is-now">{nowText(t.now)}</span>}
          </div>
        )}
        {((shows("labels") && i.labels.length > 0) || (shows("due") && i.due) || (shows("task") && i.card && taskOf(i.taskId)) || (shows("status") && i.status !== "backlog" && i.status !== "todo" && i.status !== "done" && i.assignee !== "agent")) && (
          <div className="is-card-meta">
            {shows("status") && (i.status === "review" || (i.status === "progress" && i.assignee !== "agent")) ? (
              <span className="is-stchip">
                <StatusIcon s={i.status} size={12} />
                {tr(STATUS_NAMES[i.status])}
              </span>
            ) : null}
            {shows("labels") && i.labels.map((l) => (
              <Lbl key={l} name={l} labels={data?.labels} />
            ))}
            {shows("due") && <Due due={i.due} done={i.status === "done"} />}
            {shows("task") && i.card && taskOf(i.taskId) && (
              <span className="is-from" title={tr("From this chat's done card")}>
                {taskOf(i.taskId)!.title}
              </span>
            )}
          </div>
        )}
      </div>
    );
  };
  const laneOfEl = (el: HTMLElement) => (el.closest("[data-lane]") as HTMLElement | null)?.dataset.lane;
  const nextIdIn = (lane: string, id: string) => {
    const l = !lanesBoard ? (cols.find((c) => c.id === lane)?.items ?? []) : lane === "done" ? doneShown : lanes[lane as LaneId];
    const k = l.findIndex((x) => x.id === id);
    return l[k + 1]?.id ?? null;
  };
  // Under Mine the people's lane is only mine: "I do it"; with several people and All or Agents, "We do it".
  const we = peopleLaneName(who, multi) === "We do it";
  const laneTitle: Record<LaneId, ReactNode> = {
    backlog: (
      <>
        <StatusIcon s="backlog" /> {tr("Todo")}
      </>
    ),
    people: (
      <>
        <I.user /> {we ? tr("We do it") : tr("I do it")}
      </>
    ),
    agents: (
      <>
        <I.orchestrator /> {tr("Agent does it")}
      </>
    ),
    done: (
      <>
        <StatusIcon s="done" /> {tr("Done")}
      </>
    ),
  };
  const laneHint: Record<LaneId, string> = { backlog: tr("not started"), people: tr("by {name}", { name: tr(ORDER_FIELDS.find((o) => o.id === orderBy)!.name).toLowerCase() }), agents: tr("working on it"), done: allDone ? tr("all") : tr(doneWin.hint) };

  const laneBoard = (
    <div className="is-board" style={{ gridTemplateColumns: boardLanes.map((l) => (shutLanes.includes(l.id) ? "44px" : "var(--lane-w)")).join(" ") }}>
      {boardLanes.map((l) => {
        const items = l.id === "done" ? doneShown : lanes[l.id];
        const n = items.length;
        const shut = shutLanes.includes(l.id);
        const name = tr(LANES.find((x) => x.id === l.id)?.name ?? l.id);
        const addName = l.id === "people" && we ? tr("We do it") : name;
        return (
          <section
            key={l.id}
            className={`is-lane ${l.id} ${shut ? "folded" : ""} ${over?.lane === l.id ? "over" : ""}`}
            data-lane={l.id}
            onDragOver={(e) => {
              if (!drag) return;
              e.preventDefault();
              if (over?.lane !== l.id || over.before !== null) {
                const target = e.target as HTMLElement;
                if (!target.closest(".is-card")) setOver({ lane: l.id, before: null });
              }
            }}
            onDragLeave={(e) => {
              if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setOver((o) => (o?.lane === l.id ? null : o));
            }}
            onDrop={(e: DragEvent) => {
              e.preventDefault();
              drop(l.id, over?.lane === l.id ? over.before : null);
            }}
          >
            {shut ? (
              <button type="button" className="is-lane-strip" onClick={() => toggleFold(l.id)} aria-label={tr("Show the column {name}", { name })} data-tip={tr("Show {name}", { name })}>
                <I.chevron />
                <span className="n">{n}</span>
                <span className="is-lane-vname">{laneTitle[l.id]}</span>
              </button>
            ) : (
            <header className="is-lane-head">
              <span className="is-lane-title">{laneTitle[l.id]}</span>
              <span className="n">{n}</span>
              <span className="sp" />
              <span className="hint">{laneHint[l.id]}</span>
              <span className="is-lane-acts">
                <IconButton size="sm" className="is-lane-add" on={addingAt === `lane:${l.id}`} onClick={() => openInlineAdd(`lane:${l.id}`)} label={tr("Add to {name}", { name: addName })} tip={tr("Add to {name}", { name: addName })}>
                  <I.plus />
                </IconButton>
                <IconButton size="sm" className="is-lane-fold" onClick={() => toggleFold(l.id)} label={tr("Fold the column {name}", { name })} tip={tr("Fold this column")}>
                  <I.chevron />
                </IconButton>
              </span>
            </header>
            )}
            {!shut && <div className="is-lane-body">
              {addingAt === `lane:${l.id}` && (
                <InlineAdd
                  variant="card"
                  placeholder={l.id === "agents" ? tr("Start an agent on…") : tr("Add to {name}…", { name: addName })}
                  submitLabel={l.id === "agents" ? tr("Start##verb") : tr("Add")}
                  agent={l.id === "agents"}
                  group={groupOf(group)}
                  onAdd={(t) => addAt(t, { kind: "lane", lane: l.id }, addName)}
                  onClose={() => setAddingAt(null)}
                />
              )}
              {items.map(card)}
              {l.id === "agents" && <div className={`is-drophint ${drag && byId(drag) && laneOf(byId(drag)!) !== "agents" ? "on" : ""}`}>{tr("Drop here: an agent starts on it")}</div>}
              {l.id === "done" && lanes.done.length > doneShown.length && (
                <Button variant="ghost" size="sm" className="is-more" onClick={() => setAllDone(true)}>
                  {tr("Show {n} older", { n: lanes.done.length - doneShown.length })}
                </Button>
              )}
              {l.id === "done" && allDone && lanes.done.some((i) => !recentDone(i)) && (
                <Button variant="ghost" size="sm" className="is-more" onClick={() => setAllDone(false)}>
                  {tr(doneWin.only)}
                </Button>
              )}
              {!n && l.id !== "agents" && !(l.id === "done" && lanes.done.length) && <Empty size="sm" center boxed>{l.id === "backlog" ? tr("Nothing waiting. Add one above.") : l.id === "people" ? tr("Nothing for you to do.") : tr("Nothing done lately.")}</Empty>}
            </div>}
          </section>
        );
      })}
    </div>
  );

  // The board grouped by status, priority, label or group: one column per group, the same cards, + and fold per column.
  const colBoard = (
    <div className="is-board" style={{ gridTemplateColumns: cols.map((c) => (shutLanes.includes(colKey(c.id)) ? "44px" : "var(--lane-w)")).join(" ") }}>
      {cols.map((c) => {
        const key = colKey(c.id);
        const shut = shutLanes.includes(key);
        const n = c.items.length;
        const title = (
          <>
            {c.icon} {c.title}
          </>
        );
        return (
          <section
            key={key}
            className={`is-lane ${shut ? "folded" : ""} ${over?.lane === c.id ? "over" : ""}`}
            data-lane={c.id}
            onDragOver={(e) => {
              if (!drag) return;
              e.preventDefault();
              if ((over?.lane !== c.id || over.before !== null) && !(e.target as HTMLElement).closest(".is-card")) setOver({ lane: c.id, before: null });
            }}
            onDragLeave={(e) => {
              if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setOver((o) => (o?.lane === c.id ? null : o));
            }}
            onDrop={(e: DragEvent) => {
              e.preventDefault();
              drop(c.id, over?.lane === c.id ? over.before : null);
            }}
          >
            {shut ? (
              <button type="button" className="is-lane-strip" onClick={() => toggleFold(key)} aria-label={tr("Show the column {name}", { name: c.title })} data-tip={tr("Show {name}", { name: c.title })}>{/* design-lint: allow the same fold strip as the lanes' */}
                <I.chevron />
                <span className="n">{n}</span>
                <span className="is-lane-vname">{title}</span>
              </button>
            ) : (
              <header className="is-lane-head">
                <span className="is-lane-title">{title}</span>
                <span className="n">{n}</span>
                <span className="sp" />
                <span className="is-lane-acts">
                  <IconButton size="sm" className="is-lane-add" on={addingAt === key} onClick={() => openInlineAdd(key)} label={tr("Add to {name}", { name: c.title })} tip={tr("Add to {name}", { name: c.title })}>
                    <I.plus />
                  </IconButton>
                  <IconButton size="sm" className="is-lane-fold" onClick={() => toggleFold(key)} label={tr("Fold the column {name}", { name: c.title })} tip={tr("Fold this column")}>
                    <I.chevron />
                  </IconButton>
                </span>
              </header>
            )}
            {!shut && (
              <div className="is-lane-body">
                {addingAt === key && <InlineAdd variant="card" placeholder={tr("Add to {name}…", { name: c.title })} submitLabel={tr("Add")} group={groupOf(group)} onAdd={(t) => addAt(t, c.target, c.title)} onClose={() => setAddingAt(null)} />}
                {c.items.map(card)}
                {!n && addingAt !== key && <Empty size="sm" center boxed>{tr("No to-dos")}</Empty>}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
  const board = terms(q).length > 0 && !shown.length
    ? <SearchEmpty query={q} things={tr("to-dos")} onClear={() => { setQ(""); searchRef.current?.focus(); }} />
    : lanesBoard ? laneBoard : colBoard;

  const row = (i: Issue) => {
    const g = groupOf(i.group);
    const t = taskOf(i.agentTask);
    return (
      <div
        key={i.id}
        data-issue={i.id}
        className={`is-row ${sel === i.id ? "sel" : ""} ${open === i.id ? "open" : ""}`}
        onClick={() => {
          setSel(i.id);
          setOpen(i.id);
        }}
      >
        {shows("status") && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton size="sm" className="is-st-btn" label={tr("Status") + " · " + tr(STATUS_NAMES[i.status])} tip={tr("Status")} onClick={(e) => e.stopPropagation()}>
                <StatusIcon s={i.status} />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" onClick={(e) => e.stopPropagation()}>
              {STATUS_ORDER.map((s) => (
                <DropdownMenuItem key={s} onSelect={() => { if (i.status !== s) void edit(i, { status: s }); }}>
                  <StatusIcon s={s} /> {tr(STATUS_NAMES[s])}
                  {i.status === s && <I.check />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <span className="is-row-title"><Highlight text={i.text} query={q} /></span>
        {i.assignee === "agent" && t && i.status !== "done" && <AgentState task={t} />}
        <span className="is-row-meta">
          {i.priority > 0 && shows("priority") && <PriorityIcon p={i.priority} />}
          {shows("labels") && i.labels.map((l) => (
            <Lbl key={l} name={l} labels={data?.labels} />
          ))}
          {g && shows("group") && (
            <span className="is-gchip">
              <span className="is-gdot" style={{ background: g.color }} />
              {g.name}
            </span>
          )}
          {shows("due") && <Due due={i.due} done={i.status === "done"} />}
          {shows("task") && i.card && taskOf(i.taskId) && (
            <span className="is-from" title={tr("From this chat's done card")}>
              {taskOf(i.taskId)!.title}
            </span>
          )}
        </span>
        {shows("assignee") && <Avatar who={i.assignee} people={people} task={t} />}
      </div>
    );
  };

  // One section of the list: its head (folds, + adds into it) and its rows.
  const section = (s: Sec): ReactNode => {
    const key = `${listBy}:${s.id}`;
    const openAdd = addingAt === key;
    const shut = !!folded[key];
    const n = s.items.length;
    return (
      <section key={key} className="is-sec">
        <div className="is-sec-head">
          <button type="button" className="is-sec-toggle" onClick={() => setFolded((f) => ({ ...f, [key]: !f[key] }))} aria-expanded={!shut} data-tip={shut ? tr("Show") : tr("Fold")}>
            <span className={`chev ${shut ? "" : "down"}`}>
              <I.chevron />
            </span>
            {s.icon}
            <span className="is-sec-title">{s.title}</span>
            <span className="n">{n}</span>
          </button>
          <IconButton size="sm" className="is-sec-add" on={openAdd} onClick={() => openInlineAdd(key, key)} label={tr("Add to {name}", { name: s.title })} tip={tr("Add to {name}", { name: s.title })}>
            <I.plus />
          </IconButton>
        </div>
        {!shut && (
          <>
            {openAdd && (
              <InlineAdd
                variant="row"
                placeholder={s.agent ? tr("Start an agent on…") : tr("Add to {name}…", { name: s.title })}
                submitLabel={s.agent ? tr("Start##verb") : tr("Add")}
                agent={!!s.agent}
                group={groupOf(group)}
                onAdd={(t) => addAt(t, s.target, s.title)}
                onClose={() => setAddingAt(null)}
              />
            )}
            {s.items.map(row)}
          </>
        )}
      </section>
    );
  };
  // New to-do's row: the first row of the list, under the column names.
  const quick = quickOpen && <QuickAdd inputRef={addRef} onAdd={add} onClose={() => setQuickOpen(false)} groupName={groupOf(group)?.name} simple={simple} />;
  const list = (
    <div className="is-list">
      {quick}
      {sections.map(section)}
      {!shown.length && data && (q.trim() ? <SearchEmpty page boxed query={q} things={tr("to-dos")} onClear={() => setQ("")} /> : <Empty page boxed>{tr("Nothing here yet. Add a to-do above.")}</Empty>)}
    </div>
  );

  // Simple's rows, a table: a circle to tick, the title (struck through when done), the group column (while all groups
  // show), the due date column, and who does it only when a to-do on screen is someone else's.
  const others = othersShown(shown, me);
  const simpleRow = (x: Issue) => {
    const i = byId(x.id) ?? x;
    const closed = closedOf(i);
    const g = groupOf(i.group);
    const agent = liveAgent(i);
    return (
      <div
        key={i.id}
        data-issue={i.id}
        className={`is-row is-simple-row ${closed ? "done" : ""} ${sel === i.id ? "sel" : ""} ${open === i.id ? "open" : ""}`}
        onClick={() => {
          setSel(i.id);
          setOpen(i.id);
        }}
      >
        {/* design-lint: allow a round tick box, no shared part draws one */}
        <button
          type="button"
          role="checkbox"
          aria-checked={closed}
          className="is-check"
          aria-label={closed ? tr("Mark as not done") : tr("Mark as done")}
          data-tip={closed ? tr("Mark as not done · X") : tr("Mark as done · X")}
          onClick={(e) => {
            e.stopPropagation();
            check(i);
          }}
        >
          <I.check />
        </button>
        <span className="is-row-title"><Highlight text={i.text} query={q} /></span>
        {agent && !closed && <AgentState task={agent} />}
        {group === "all" && (
          <span className="is-col-group">
            {g && (
              <span className="is-gchip">
                <span className="is-gdot" style={{ background: g.color }} />
                <span className="is-gname">{g.name}</span>
              </span>
            )}
          </span>
        )}
        <span className="is-col-due">
          <Due due={i.due} done={closed} />
        </span>
        <span className="is-col-act">
          {!closed &&
            (agent ? (
              <IconButton
                size="sm"
                label={tr("Open the agent's chat")}
                tip={tr("Open the agent's chat · A")}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenTask(agent);
                }}
              >
                <I.forward />
              </IconButton>
            ) : (
              <IconButton
                size="sm"
                disabled={handing === i.id}
                label={tr("Let an agent do it")}
                tip={tr("Let an agent do it: a new chat does this to-do and ticks it · A")}
                onClick={(e) => {
                  e.stopPropagation();
                  handOff(i);
                }}
              >
                <I.play />
              </IconButton>
            ))}
        </span>
        {others && <Avatar who={i.assignee} people={people} />}
      </div>
    );
  };
  // One table: the column names once on top, every row's group and due date under them.
  const simpleList = (
    <div className="is-list is-simple">
      {(simpleSecs.length > 0 || (searching && simpleDone.length > 0)) && (
        <div className="is-simple-cols" aria-hidden="true">
          <span className="is-check-gap" />
          <span className="is-row-title">{tr("To-do")}</span>
          {group === "all" && <span className="is-col-group">{tr("Group")}</span>}
          <span className="is-col-due">{tr("Due")}</span>
          <span className="is-col-act" />
          {others && <span className="is-av-gap" />}
        </div>
      )}
      {quick}
      {simpleSecs.map((x) => (
        <section key={x.bucket} className="is-sec">
          <div className={`is-simple-head ${x.bucket === "Overdue" ? "late" : ""}`}>
            {tr(x.bucket)} <span className="n">{x.items.length}</span>
          </div>
          {x.items.map(simpleRow)}
        </section>
      ))}
      {simpleDone.length > 0 && (
        <section className="is-sec">
          <div className="is-sec-head">
            {/* design-lint: allow the same section toggle as the list's sections */}
            <button type="button" className="is-sec-toggle" onClick={() => setFolded((f) => ({ ...f, [doneKey]: !doneShut }))} aria-expanded={!doneShut} data-tip={doneShut ? tr("Show") : tr("Fold")}>
              <span className={`chev ${doneShut ? "" : "down"}`}>
                <I.chevron />
              </span>
              <span className="is-sec-title">{tr("Done")}</span>
              <span className="n">{simpleDone.length}</span>
            </button>
          </div>
          {!doneShut && simpleDone.map(simpleRow)}
        </section>
      )}
      {!simpleSecs.length && data && (searching
        ? !simpleDone.length && <SearchEmpty page boxed query={q} things={tr("to-dos")} onClear={() => setQ("")} />
        : <Empty page boxed>{tr("Nothing to do. Add a to-do above.")}</Empty>)}
    </div>
  );

  return (
    <section ref={rootRef} className={`page issues-pg ${current ? "with-detail" : ""} ${side ? "beside" : ""} ${simple || view !== "board" ? "centered" : ""}`} aria-label={tr("To-dos")}>
      <header className="is-top">
        {!side && <h1>{tr("To-dos")}</h1>}
        {/* Whose to-dos: the chat list's own filter menu (web/SideSort.tsx ShowWho), only with several people. */}
        {team && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" className={`is-filter ${who === "all" ? "on" : ""}`} aria-label={tr("Whose to-dos")} tip={tr("Filter: only mine or everyone · F")}>
                <I.filter /> <span className="is-filter-lbl">{who === "all" ? tr("Everyone") : tr("Only mine")}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="side-sort-menu" aria-label={tr("Whose to-dos")}>
              <ShowWho who={who} onWho={setWho} />
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <span className="sp" />
        <Button variant="primary" size="sm" className="is-new" icon={<I.plus />} onClick={openQuick} tip={tr("New to-do · C")}>
          {tr("New to-do")}
        </Button>
        {/* Display and Beside the chat stay icon-only, in one group with ⋯, so none of them wraps onto its own row. */}
        <div className="is-tools">
          {!simple && (
            <Popover open={orderOpen} onOpenChange={setOrderOpen}>
              <PopoverTrigger asChild>
                <IconButton className="is-order" label={tr("Display options")} tip={tr("Display options: layout, grouping, ordering · D")} on={displayChanged({ order: orderBy, dir: orderDir, listBy, boardBy, hidden })}>
                  <I.sliders />
                </IconButton>
              </PopoverTrigger>
              <DisplayPop
                view={view}
                side={side}
                setView={setView}
                by={groupBy}
                setBy={setGroupBy}
                order={orderBy}
                setOrder={setOrderBy}
                dir={orderDir}
                setDir={setOrderDir}
                hidden={hidden}
                setHidden={setHidden}
                doneWindow={doneWindow}
                setDoneWindow={setDoneWindow}
                changed={displayChanged({ order: orderBy, dir: orderDir, listBy, boardBy, hidden })}
                onReset={resetDisplay}
              />
            </Popover>
          )}
          {onBeside && (
            <IconButton className="is-beside" label={tr("Beside the chat")} tip={tr("Show the to-dos beside the chat instead · ⇧J")} onClick={onBeside}>
              <I.panel />
            </IconButton>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton className="is-more" label={tr("More")} tip={tr("More")}>
                <I.more />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
            <DropdownMenuItem onSelect={() => setStyle(simple ? "advanced" : "simple")}>{simple ? tr("Advanced to-dos: board, status, priority") : tr("Simple checklist")}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => { setGroupsOpen(false); setTagsOpen(true); }}>{tr("Manage tags")}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => { setTagsOpen(false); setGroupsOpen(true); }}>{tr("Groups…")}</DropdownMenuItem>
            {/* Import to-dos lives in Settings › To-dos (web/TodoSettings.tsx); the menu opens it there. */}
            <DropdownMenuItem onSelect={() => void (location.hash = "#/settings/todo-import")}>{tr("Import to-dos…")}</DropdownMenuItem>
          </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <SearchField size="sm" className="is-search" ref={searchRef} value={q} onChange={setQ} placeholder={tr("Search to-dos")} shortcut="/" />
      </header>
      {(!simple || groups.length > 0) && <div className="is-filters">
        <div className="is-tabs" role="tablist" aria-label={tr("Groups")}>
        <GroupChip on={group === "all"} onClick={() => setGroup("all")} label={tr("All")} />
        {tabs.map((g) => (
          <GroupChip key={g.id} on={group === g.id} onClick={() => setGroup(g.id)} label={g.name} color={g.color} tip={g.shared ? (multi ? tr("Shared with the team") : g.name) : tr("Only you")} />
        ))}
        {noGroup && <GroupChip on={group === "none"} onClick={() => setGroup("none")} label={tr("No group")} />}
        </div>
        <NewGroup groups={groups} onDone={(g) => g && setGroup(g.id)} onError={flash} multi={multi} />
      </div>}
      {!simple && view === "board" && quick}
      <div className="is-body">
        <div className="is-main">{!data ? <IssuesSkeleton simple={simple} view={view} showGroup={group === "all"} label={tr("Loading…")} /> : simple ? simpleList : view === "board" ? board : list}</div>
        {current && (
          <Detail
            key={current.id}
            issue={current}
            data={data!}
            task={taskOf(current.agentTask)}
            from={taskOf(current.taskId)}
            onEdit={(f) => edit(current, f)}
            simple={simple}
            team={team}
            onOpenTask={onOpenTask}
            onDelete={() => remove(current)}
            onHandOff={() => handOff(current)}
            handing={handing === current.id}
            onClose={() => setOpen(null)}
            onReload={load}
            flash={flash}
          />
        )}
      </div>
      {tagsOpen && data && <TagsPanel data={data} onClose={() => setTagsOpen(false)} flash={flash} />}
      {groupsOpen && data && <GroupsPanel data={data} multi={multi} onClose={() => setGroupsOpen(false)} onReload={load} flash={flash} />}
    </section>
  );
}

/** Display options (D), like Linear's: the layout (List · Board) on top, then Grouping and Ordering (with its
 *  direction) as rows with a dropdown on the right, and Display properties as chips. The grouping is the layout's own:
 *  the list's sections or the board's columns. Its keys are handled by the page while it is open (in the tooltips),
 *  also while the focus is inside it. */
function DisplayPop(p: {
  view: Layout; side: boolean; setView: (v: Layout) => void;
  by: GroupBy; setBy: (g: GroupBy) => void;
  order: OrderField; setOrder: (o: OrderField) => void; dir: OrderDir; setDir: (d: OrderDir) => void;
  hidden: Prop[]; setHidden: (h: Prop[]) => void; changed: boolean; onReset: () => void;
  doneWindow: DoneWindow; setDoneWindow: (w: DoneWindow) => void;
}) {
  const tr = useT();
  const groupIcon: Record<GroupBy, ReactNode> = { status: <StatusIcon s="progress" />, who: <I.user />, priority: <PriorityIcon p={2} />, label: <I.tag />, group: <I.folder />, none: <I.close /> };
  const orderIcon: Record<OrderField, ReactNode> = { priority: <PriorityIcon p={2} />, due: <I.calendar />, updated: <I.pencil />, created: <I.plus />, status: <StatusIcon s="progress" />, title: <I.textT />, manual: <I.pin /> };
  const dirName = p.dir === "asc" ? tr("Ascending") : tr("Descending");
  return (
    // A popover (Radix: Esc, a click outside, the focus back to the Display button); its dropdowns are layers of it.
    <PopoverContent className="is-display" aria-label={tr("Display options")}>
      {!p.side && (
        <Segmented
          className="is-disp-layout"
          label={tr("Layout")}
          value={p.view}
          onChange={p.setView}
          options={(["list", "board"] as const).map((v) => ({ value: v, tip: `${v === "list" ? tr("List") : tr("Board")} · V`, label: (<>{v === "list" ? <I.listView /> : <I.boardView />} {v === "list" ? tr("List") : tr("Board")}</>) }))}
        />
      )}
      <div className="is-disp-rows">
        <div className="is-disp-row">
          <span className="is-disp-name">{p.view === "board" ? tr("Columns") : tr("Grouping")}</span>
          <Select className="is-disp-sel" withIcon ariaLabel={tr("Grouping")} tip={`${p.view === "board" ? tr("The board's columns") : tr("The list's sections")} · G`} value={p.by} onChange={(v) => p.setBy(v as GroupBy)} options={groupingsFor(p.view).map((g) => ({ value: g.id, label: tr(g.name), icon: groupIcon[g.id] }))} />
        </div>
        <div className="is-disp-row">
          <span className="is-disp-name">{tr("Ordering")}</span>
          <span className="is-disp-order">
            {hasDirection(p.order) && (
              <IconButton size="sm" className={`is-disp-dir ${p.dir}`} label={tr("Direction: {dir}", { dir: dirName })} tip={`${tr("Reverse the order")} · R`} onClick={() => p.setDir(p.dir === "asc" ? "desc" : "asc")}>
                <I.sortDir />
              </IconButton>
            )}
            <Select className="is-disp-sel" withIcon ariaLabel={tr("Ordering")} tip={`${tr(ORDER_FIELDS.find((o) => o.id === p.order)!.then)} · O`} value={p.order} onChange={(v) => p.setOrder(v as OrderField)} options={ORDER_FIELDS.map((o) => ({ value: o.id, label: tr(o.name), icon: orderIcon[o.id] }))} />
          </span>
        </div>
        <div className="is-disp-row">
          <span className="is-disp-name">{tr("Done")}</span>
          <Select className="is-disp-sel" withIcon ariaLabel={tr("Done ones shown")} tip={tr("How long done to-dos stay on the board and in the list")} value={p.doneWindow} onChange={(v) => p.setDoneWindow(v as DoneWindow)} options={DONE_WINDOWS.map((w) => ({ value: w.id, label: tr(w.name), icon: <StatusIcon s="done" /> }))} />
        </div>
      </div>
      <div className="is-disp-props">
        <div className="is-disp-sub">{tr("Display properties")}</div>
        <div className="is-disp-chips">
          {PROPS.map((x) => {
            const on = !p.hidden.includes(x.id);
            return (
              <Chip key={x.id} size="sm" on={on} className="is-disp-chip" onClick={() => p.setHidden(on ? [...p.hidden, x.id] : p.hidden.filter((h) => h !== x.id))}>
                {tr(x.name)}
              </Chip>
            );
          })}
        </div>
      </div>
      {p.changed && (
        <div className="is-disp-foot">
          <Button variant="ghost" size="sm" onClick={p.onReset} tip={tr("Back to the defaults · 0")}>
            {tr("Reset to default")}
          </Button>
        </div>
      )}
    </PopoverContent>
  );
}

/** The issue with the fields applied, as the server will have it (shown at once). */
function optimistic(i: Issue, f: IssueFields): Issue {
  const n: Issue = { ...i };
  if (f.title !== undefined) n.text = f.title;
  if (f.notes !== undefined) n.notes = f.notes || undefined;
  if (f.status) {
    n.status = f.status;
    n.done = f.status === "done" || undefined;
    if (f.status === "done") n.doneAt = Date.now();
  }
  if (f.priority !== undefined) n.priority = f.priority;
  if (f.labels) n.labels = f.labels;
  if (f.group !== undefined) n.group = f.group ?? undefined;
  if (f.assignee !== undefined) n.assignee = f.assignee;
  if (f.due !== undefined) n.due = f.due ?? undefined;
  if (f.remind) n.remind = f.remind;
  if (f.order !== undefined) n.order = f.order;
  return n;
}

function Lbl({ name, labels }: { name: string; labels?: { name: string; color: string }[] }) {
  const c = labels?.find((l) => l.name === name)?.color ?? "var(--ink-disabled)";
  return (
    <span className="is-lbl">
      <i style={{ background: c }} />
      {name}
    </span>
  );
}

function GroupChip({ on, onClick, label, color, tip }: { on: boolean; onClick: () => void; label: string; color?: string; tip?: string }) {
  return (
    <Chip on={on} tab onClick={onClick} data-tip={tip}>
      {color && <span className="is-gdot" style={{ background: color }} />}
      {label}
    </Chip>
  );
}

function NewGroup({ groups, onDone, onError, multi }: { groups: IssueGroup[]; onDone: (g: IssueGroup | null) => void; onError: (m: string) => void; multi: boolean }) {
  const tr = useT();
  const [on, setOn] = useState(false);
  const [name, setName] = useState("");
  if (!on)
    return (
      <Chip square onClick={() => setOn(true)} data-tip={multi ? tr("New group, shared with the team") : tr("New group")} aria-label={tr("New group")}>
        <I.plus />
      </Chip>
    );
  const save = () => {
    const n = name.trim();
    setOn(false);
    setName("");
    if (!n) return onDone(null);
    const existing = existingGroup(groups, n);
    if (existing) return onDone(existing);
    undoable(tr("Made the group “{name}”", { name: n }), () => api.addIssueGroup({ name: n }), (g) => api.deleteIssueGroup(g.id).then(reloadTodos)).then(onDone, (e: Error) => onError(e.message));
  };
  return (
    <Input
      className="is-chip-input"
      aria-label={tr("Group name")}
      autoFocus
      placeholder={tr("Group name")}
      value={name}
      onChange={(e) => setName(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") {
          // Handled here: the app must not also take this Enter (it would open a reply box behind this page).
          e.preventDefault();
          save();
        }
        if (e.key === "Escape") {
          e.stopPropagation();
          setOn(false);
          setName("");
        }
      }}
    />
  );
}

function QuickAdd({ inputRef, onAdd, onClose, groupName, simple }: { inputRef: React.RefObject<HTMLInputElement | null>; onAdd: (t: string, how: "backlog" | "me") => void; onClose: () => void; groupName?: string; simple: boolean }) {
  const tr = useT();
  const [v, setV] = useState("");
  const go = (how: "backlog" | "me") => {
    if (!v.trim()) return;
    onAdd(v, how);
    setV("");
  };
  return (
    // Leaving the row empty closes it; with text it stays, so nothing typed is lost.
    <div className="is-add" onBlur={(e) => !v.trim() && !e.currentTarget.contains(e.relatedTarget as Node | null) && onClose()}>
      <I.plus />
      <Input
        bare
        ref={inputRef}
        value={v}
        onChange={(e) => setV(e.target.value)}
        placeholder={simple ? (groupName ? tr("New to-do in {group}…", { group: groupName }) : tr("New to-do…")) : groupName ? tr("New to-do in {group}… we sort and tag it for you", { group: groupName }) : tr("New to-do… we sort and tag it for you")}
        aria-label={tr("New to-do")}
        aria-keyshortcuts={ariaKeys("C")}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") {
            e.preventDefault();
            go(simple || e.shiftKey ? "me" : "backlog");
          }
        }}
      />
      {v.trim() ? (
        simple ? (
          <span className="is-add-acts">
            <Button variant="primary" size="sm" kbd="↵" onClick={() => go("me")} tip={tr("Add · ↵")}>
              {tr("Add")}
            </Button>
          </span>
        ) : (
          <span className="is-add-acts">
            <Button size="sm" kbd="↵" onClick={() => go("backlog")} tip={tr("To Todo · ↵")}>
              {tr("Todo")}
            </Button>
            <Button variant="primary" size="sm" kbd="⇧↵" onClick={() => go("me")} tip={tr("I do it · ⇧↵")}>
              {tr("I do it")}
            </Button>
          </span>
        )
      ) : (
        <Kbd hint className="is-add-key">esc</Kbd>
      )}
    </div>
  );
}

/** Inline composer opened from a column's or list section's top-right + button. */
function InlineAdd({
  variant,
  placeholder,
  submitLabel,
  agent,
  group,
  onAdd,
  onClose,
}: {
  variant: "card" | "row";
  placeholder: string;
  submitLabel: string;
  agent?: boolean;
  group?: IssueGroup;
  onAdd: (title: string) => void;
  onClose: () => void;
}) {
  const tr = useT();
  const [v, setV] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const submit = () => {
    const t = v.trim();
    if (!t) return;
    onAdd(t);
    setV("");
    if (agent) onClose();
    else inputRef.current?.focus();
  };
  return (
    <div className={`is-inline-add ${variant}`}>
      {variant === "card" && group && (
        <div className="is-inline-add-group">
          <span className="is-gdot" style={{ background: group.color }} />
          {group.name}
        </div>
      )}
      <div className="is-inline-add-main">
        <Input
          bare
          ref={inputRef}
          autoFocus
          value={v}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(e) => setV(e.target.value)}
          onBlur={(e) => {
            if (!v.trim() && !e.currentTarget.closest(".is-inline-add")?.contains(e.relatedTarget as Node | null)) onClose();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            }
          }}
        />
        <span className="is-inline-add-acts">
          <Button variant="primary" size="sm" icon={agent ? <I.play /> : undefined} disabled={!v.trim()} onMouseDown={(e) => e.preventDefault()} onClick={submit}>
            {submitLabel}
          </Button>
          <IconButton size="sm" label={tr("Cancel")} tip={tr("Cancel · esc")} onMouseDown={(e) => e.preventDefault()} onClick={onClose}>
            <I.close />
          </IconButton>
        </span>
      </div>
    </div>
  );
}

function Detail({
  issue: i,
  data,
  task,
  from,
  onEdit,
  simple,
  team,
  onOpenTask,
  onDelete,
  onHandOff,
  handing,
  onClose,
  onReload,
  flash,
}: {
  issue: Issue;
  data: IssueList;
  task?: Task;
  from?: Task;
  onEdit: (f: IssueFields) => Promise<unknown>;
  /** The simple checklist: no status, priority or tags here. */
  simple: boolean;
  /** Several people: who does it shows. */
  team: boolean;
  onOpenTask: (t: Task) => void;
  onDelete: () => void;
  /** Let an agent do it: a new task does this to-do and ticks it. */
  onHandOff: () => void;
  handing: boolean;
  onClose: () => void;
  onReload: () => void;
  flash: (m: string, o?: { undo?: boolean }) => void;
}) {
  const tr = useT();
  const [title, setTitle] = useState(i.text);
  const [notes, setNotes] = useState(i.notes ?? "");
  const [label, setLabel] = useState("");
  const [newGroup, setNewGroup] = useState(false);
  useEffect(() => setTitle(i.text), [i.text]);
  useEffect(() => setNotes(i.notes ?? ""), [i.notes]);
  const g = data.groups.find((x) => x.id === i.group);
  const nameOf = (by: string) => (by === "agent" ? tr("Agent") : by === "taskdesk" ? "Taskdesk" : by === data.me ? tr("You") : data.people.find((p) => p.id === by)?.name ?? by);
  const due = i.due ?? "";
  const dueDay = due.slice(0, 10);
  const dueTime = hasTime(due) ? due.slice(11, 16) : "";
  const setDue = (day: string, time: string) => void onEdit({ due: day ? (time ? `${day}T${time}` : day) : null });
  const saveTitle = () => {
    const t = title.trim();
    if (!t) return setTitle(i.text);
    if (t !== i.text) void onEdit({ title: t });
  };
  const live = task && task.status !== "archived";
  return (
    <aside className="is-detail" aria-label={tr("To-do")}>
      <header className="is-d-top">
        {g && <span className="is-gdot" style={{ background: g.color }} />}
        <span className="is-d-crumb">
          {g ? g.name : tr("No group")}
        </span>
        <span className="sp" />
        {i.ext?.url && (
          <UiButton asChild variant="ghost" size="icon">
            <a href={i.ext.url} target="_blank" rel="noreferrer" data-tip={i.ext.github ? tr("Open on GitHub") : i.ext.linear ? tr("Open in Linear") : tr("Open where it came from")} aria-label={i.ext.github ? tr("Open on GitHub") : i.ext.linear ? tr("Open in Linear") : tr("Open where it came from")}>
              <I.external />
            </a>
          </UiButton>
        )}
        <IconButton onClick={onDelete} tip={tr("Delete · ⌫")} label={tr("Delete")}>
          <I.trash />
        </IconButton>
        <IconButton onClick={onClose} tip={tr("Close · esc")} label={tr("Close")}>
          <I.close />
        </IconButton>
      </header>
      <div className="is-d-scroll">
        <Textarea
          bare
          className="is-d-title"
          value={title}
          rows={1}
          onChange={(e) => setTitle(e.target.value.replace(/\n/g, " "))}
          onBlur={saveTitle}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              (e.target as HTMLTextAreaElement).blur();
            }
          }}
          aria-label={tr("Title")}
        />
        <Textarea bare className="is-d-notes" value={notes} placeholder={tr("Add notes…")} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== (i.notes ?? "") && void onEdit({ notes })} aria-label={tr("Notes")} />
        <div className="is-props">
          {!simple && <Prop label={tr("Status")}>
            <span className="is-pick">
            <StatusIcon s={i.status} />
            <Select value={i.status} onChange={(v) => void onEdit({ status: v as IssueStatus })} ariaLabel={tr("Status")} options={STATUS_ORDER.map((s) => ({ value: s, label: tr(STATUS_NAMES[s]), icon: <StatusIcon s={s} /> }))} />
            </span>
          </Prop>}
          {(team || (i.assignee && i.assignee !== data.me)) && <Prop label={tr("Who")}>
            <span className="is-pick">
            <Avatar who={i.assignee} people={data.people} task={task} />
            <Select
              value={i.assignee ?? ""}
              onChange={(v) => {
                void onEdit({ assignee: v || null, ...(v && i.status === "backlog" ? { status: "todo" as const } : {}) });
              }}
              ariaLabel={tr("Who does it")}
              options={[{ value: "", label: tr("Nobody yet"), icon: <Avatar who={null} people={data.people} /> }, ...data.people.map((p) => ({ value: p.id, label: p.id === data.me ? tr("You") : p.name, icon: <Avatar who={p.id} people={data.people} /> }))]}
            />
            </span>
          </Prop>}
          {!simple && <Prop label={tr("Priority")}>
            <span className="is-pick">
            <PriorityIcon p={i.priority} />
            <Select value={String(i.priority)} onChange={(v) => void onEdit({ priority: Number(v) })} ariaLabel={tr("Priority")} options={[1, 2, 3, 4, 0].map((p) => ({ value: String(p), label: tr(PRIORITY_NAMES[p]), icon: <PriorityIcon p={p} /> }))} />
            </span>
          </Prop>}
          <Prop label={tr("Group")}>
            <span className="is-pick">
            {g && <span className="is-gdot" style={{ background: g.color }} />}
            {newGroup ? (
              <Input
                autoFocus
                className="is-inline-input"
                placeholder={tr("Group name")}
                aria-label={tr("Group name")}
                onBlur={(e) => {
                  setNewGroup(false);
                  const n = e.target.value.trim();
                  if (n) {
                    const existing = existingGroup(data.groups, n);
                    if (existing) void onEdit({ group: existing.id });
                    else
                      undoable(tr("Made the group “{name}”", { name: n }), () => api.addIssueGroup({ name: n }), (g) => api.deleteIssueGroup(g.id).then(reloadTodos)).then(
                        (ng) => {
                          onReload();
                          void onEdit({ group: ng.id });
                        },
                        (err: Error) => flash(err.message),
                      );
                  }
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Enter") (e.preventDefault(), (e.target as HTMLInputElement).blur());
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setNewGroup(false);
                  }
                }}
              />
            ) : (
              <Select
                value={i.group ?? ""}
                onChange={(v) => {
                  if (v === "+new") return setNewGroup(true);
                  void onEdit({ group: v || null });
                }}
                ariaLabel={tr("Group")}
                options={[{ value: "", label: tr("No group"), icon: <span className="is-gdot none" /> }, ...data.groups.map((x) => ({ value: x.id, label: x.name, icon: <span className="is-gdot" style={{ background: x.color }} /> })), { value: "+new", label: tr("New group…"), icon: <I.plus /> }]}
              />
            )}
            </span>
          </Prop>
          {!simple && <Prop label={tr("Tags")} wrap>
            {i.labels.map((l) => (
              <span key={l} className="is-lbl removable">
                <i style={{ background: data.labels.find((x) => x.name === l)?.color ?? "var(--ink-disabled)" }} />
                {l}
                <IconButton size="sm" className="close-x" label={tr("Remove {name}", { name: l })} onClick={() => void onEdit({ labels: i.labels.filter((x) => x !== l) })}>
                  <I.close />
                </IconButton>
              </span>
            ))}
            <TagPick
              value={label}
              onChange={setLabel}
              tags={data.labels.filter((l) => !i.labels.includes(l.name))}
              onPick={(l) => {
                setLabel("");
                if (l && !i.labels.includes(l)) void onEdit({ labels: [...i.labels, l] });
              }}
            />
          </Prop>}
          <Prop label={tr("Due")}>
            <DatePick value={dueDay} onChange={(d) => setDue(d, d ? dueTime : "")} ariaLabel="Due day" placeholder={tr("No due date")} />
            {dueDay && <TimePick value={dueTime} onChange={(t) => setDue(dueDay, t)} ariaLabel="Due time" />}
          </Prop>
          {dueDay && (
            <Prop label={tr("Remind")} wrap>
              {REMIND_STEPS.map((s) => {
                const on = (i.remind ?? []).includes(s.min);
                return (
                  <Chip key={s.min} size="sm" on={on} onClick={() => void onEdit({ remind: on ? (i.remind ?? []).filter((x) => x !== s.min) : [...(i.remind ?? []), s.min] })}>
                    {remindLabel(s.min, tr)}
                  </Chip>
                );
              })}
            </Prop>
          )}
        </div>
        <div className="is-session">
          {live ? (
            <>
              <div className="is-session-head">
                <Avatar who="agent" people={data.people} task={task} />
                {tr("Agent chat")}
                <AgentState task={task} />
              </div>
              <p>{task.now?.text && (task.busy || task.status === "working") ? nowText(task.now) : serverText(task.title)}</p>
              <Button size="sm" onClick={() => onOpenTask(task)}>
                {tr("Open the chat")}
              </Button>
            </>
          ) : i.status !== "done" && i.status !== "canceled" ? (
            <Button size="sm" icon={<I.play />} disabled={handing} onClick={onHandOff} tip={tr("A new chat does this to-do and ticks it · A")}>
              {tr("Let an agent do it")}
            </Button>
          ) : i.status === "done" || i.status === "canceled" ? (
            <>
              <div className="is-session-head">{tr(STATUS_NAMES[i.status])}</div>
              {task && (
                <Button size="sm" onClick={() => onOpenTask(task)}>
                  {tr("Open its chat")}
                </Button>
              )}
            </>
          ) : null}
          {from && from.id !== task?.id && (
            <UiButton variant="link" className="is-link" onClick={() => onOpenTask(from)}>
              {tr("Came from: {title}", { title: from.title })}
            </UiButton>
          )}
        </div>
        {!!i.activity?.length && (
          <ol className="is-activity" aria-label={tr("Activity")}>
            {[...i.activity].reverse().map((a, k) => (
              <li key={k}>
                <b>{nameOf(a.by)}</b> {serverText(a.text)} <span>{agoText(a.at, Date.now(), { date: true })}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </aside>
  );
}

function Prop({ label, children, wrap }: { label: string; children: ReactNode; wrap?: boolean }) {
  return (
    <div className={`is-prop ${wrap ? "wrap" : ""}`}>
      <span className="is-prop-label">{label}</span>
      <span className="is-prop-val">{children}</span>
    </div>
  );
}

/** Groups: rename, colour, key, shared with the team or only me, remove. A panel on the page, no dialog. */
function GroupsPanel({ data, multi, onClose, onReload, flash }: { data: IssueList; multi: boolean; onClose: () => void; onReload: () => void; flash: (m: string, o?: { undo?: boolean }) => void }) {
  const tr = useT();
  const save = (g: IssueGroup, f: { name?: string; color?: string; shared?: boolean; key?: string }) => {
    const back: typeof f = {};
    for (const k of Object.keys(f) as (keyof typeof f)[]) (back as Record<string, unknown>)[k] = g[k];
    return undoable(f.name !== undefined && f.name !== g.name ? tr("Renamed the group “{name}”", { name: g.name }) : tr("Changed the group “{name}”", { name: g.name }), () => api.editIssueGroup(g.id, f), () => api.editIssueGroup(g.id, back).then(reloadTodos)).then(onReload, (e: Error) => flash(e.message));
  };
  // Removing a group: its to-dos stay, without a group. Undo makes it again (a new id) and puts them back in it.
  const removeGroup = (g: IssueGroup) => {
    const members = data.issues.filter((i) => i.group === g.id).map((i) => i.id);
    return undoable(
      tr("Removed the group “{name}”", { name: g.name }),
      () => api.deleteIssueGroup(g.id),
      async () => {
        const n = await api.addIssueGroup({ name: g.name, color: g.color, shared: g.shared, key: g.key });
        await Promise.all(members.map((id) => api.editIssue(id, { group: n.id })));
        reloadTodos();
      },
    ).then(() => (onReload(), flash(tr("Removed the group “{name}”", { name: g.name }), { undo: true })), (e: Error) => flash(e.message));
  };
  return (
    <div className="is-groups" role="region" aria-label={tr("Groups")}>
      <header>
        <div className="is-groups-title">
          <b>{tr("Groups")}</b>
          <p className="hint">{multi ? tr("The projects of the team (Bots' companies too). A shared group shows to everyone of this server.") : tr("Your projects (Bots' companies too).")}</p>
        </div>
        <IconButton onClick={onClose} label={tr("Close")} tip={tr("Close · esc")}>
          <I.close />
        </IconButton>
      </header>
      {data.groups.map((g) => (
        <div key={g.id} className="is-grow">
          <RadioGroup className="is-colors" value={g.color} onValueChange={(c) => void save(g, { color: c })} aria-label={tr("Colour")}>
            {GROUP_COLORS.map((c) => (
              <RadioGroupItem key={c} value={c} style={{ background: c }} aria-label={tr("Colour {c}", { c })} />
            ))}
          </RadioGroup>
          <Input className="is-inline-input" defaultValue={g.name} aria-label={tr("Name")} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== g.name && void save(g, { name: e.target.value })} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
          {multi && (
            <span className="is-share">
              <Checkbox id={`is-share-${g.id}`} checked={g.shared} onCheckedChange={(v) => void save(g, { shared: v === true })} />
              <Label htmlFor={`is-share-${g.id}`}>{tr("Shared")}</Label>
            </span>
          )}
          <span className="n">{tr("{n} open", { n: data.issues.filter((i) => i.group === g.id && i.status !== "done" && i.status !== "canceled").length })}</span>
          <IconButton label={tr("Remove {name}", { name: g.name })} tip={tr("Remove the group (its to-dos stay)")} onClick={() => void removeGroup(g)}>
            <I.trash />
          </IconButton>
        </div>
      ))}
      {!data.groups.length && <Empty size="sm" center boxed>{tr("No groups yet: + next to the group chips adds one.")}</Empty>}
    </div>
  );
}

function TagsPanel({ data, onClose, flash }: { data: IssueList; onClose: () => void; flash: (message: string, opts?: { undo?: boolean }) => void }) {
  const tr = useT();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  type Tag = IssueList["labels"][number];
  async function change(before?: Tag, after?: { name: string; color?: string }) {
    if (busy || (after && !after.name.trim())) return;
    if (after && data.labels.some((l) => l !== before && l.name.toLowerCase() === after.name.trim().toLowerCase())) {
      flash(tr("This tag already exists."));
      return;
    }
    const members = before ? data.issues.filter((i) => i.labels.includes(before.name)).map((i) => i.id) : [];
    setBusy(true);
    try {
      await undoable(tr("Tags"), async () => {
        if (after) return api.setIssueLabel({ ...after, was: before?.name });
        await api.deleteIssueLabel(before!.name);
      }, async (saved) => {
        if (!before && saved) await api.deleteIssueLabel(saved.name);
        if (before) {
          await api.setIssueLabel({ ...before, was: saved?.name });
          if (!saved) {
            const fresh = await api.issues();
            for (const i of fresh.issues) {
              if (members.includes(i.id) && !i.labels.includes(before.name)) await api.editIssue(i.id, { labels: [...i.labels, before.name] });
            }
          }
        }
        reloadTodos();
      });
      if (!before) setName("");
      reloadTodos();
      flash(tr("Tags"), { undo: true });
    } catch (e) { flash((e as Error).message); }
    finally { setBusy(false); }
  }
  return (
    <div className="is-groups" role="region" aria-label={tr("Manage tags")}>
      <header>
        <div className="is-groups-title"><b>{tr("Manage tags")}</b></div>
        <IconButton label={tr("Close")} tip={tr("Close · esc")} onClick={onClose}><I.close /></IconButton>
      </header>
      <form className="is-grow" onSubmit={(e) => { e.preventDefault(); void change(undefined, { name }); }}>
        <Input className="is-inline-input" value={name} maxLength={30} placeholder={tr("New tag")} aria-label={tr("New tag")} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" size="sm" disabled={busy || !name.trim()}>{tr("Add")}</Button>
      </form>
      {data.labels.map((tag) => (
        <div key={tag.name} className="is-grow">
          <RadioGroup className="is-colors" value={tag.color} disabled={busy} onValueChange={(color) => void change(tag, { ...tag, color })} aria-label={tr("Colour")}>
            {GROUP_COLORS.map((c) => <RadioGroupItem key={c} value={c} style={{ background: c }} aria-label={tr("Colour {c}", { c })} />)}
          </RadioGroup>
          <Input className="is-inline-input" maxLength={30} defaultValue={tag.name} aria-label={tr("Name")} onBlur={(e) => {
            const value = e.target.value.trim();
            e.target.value = tag.name;
            if (value && value !== tag.name) void change(tag, { ...tag, name: value });
          }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
          <IconButton disabled={busy} label={tr("Remove {name}", { name: tag.name })} tip={tr("Remove {name}", { name: tag.name })} onClick={() => void change(tag)}><I.trash /></IconButton>
        </div>
      ))}
    </div>
  );
}
