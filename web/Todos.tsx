// Your to-dos (docs/todos.md): the to-dos I do myself (issues assigned to me, the open to-dos of my done cards
// included: they are issues too), in one list ordered by due date (Overdue, Today, Next 7 days, Later, No date),
// filtered by group. The sidebar keeps one row with the count of my open ones that opens the To-dos page (#/todos,
// G T, web/Issues.tsx); the phone-sized window's To-dos tab shows this list. A row ticks with its box; a click opens
// the editor (text, notes, group, due date and time, reminders). New to-do: + or ⇧T. Groups: the chips above the
// list, + adds one, ⋯ renames, recolours or removes them. Reminders fire on the server (server/todos.ts) as a push to
// the phones; the open app shows a note (App.tsx `todo-due`).
import { DatePick, TimePick } from "./DatePick.tsx";
import { inOverlay } from "./typing.ts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useT } from "./i18n.ts";
import { undoable } from "./undo.ts";
import { api, type OwnTodo, type Task, type TodoFields, type TodoGroup } from "./api.ts";
import { I } from "./icons.tsx";
import { getCaps } from "./caps.ts";
import { BUCKETS, GROUP_COLORS, PRIO_BUCKETS, REMIND_STEPS, bucketOf, byDue, cleanGrouping, dueLabel, hasTime, prioBucketOf, remindLabel, type TodoGrouping } from "./todos.ts";
import { PriorityIcon } from "./PriorityIcon.tsx";
import { CloseButton, Surface } from "./surface.tsx";
import { Button, Chip, Count, Empty, IconButton, Segmented, Select, SidebarRow, SkeletonRows } from "./ui.tsx";

/** The group dropdown's last item: makes a new group (a name field takes the dropdown's place). */
const NEW_GROUP = "\u0001new";
import { Input } from "./components/ui/input.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { Label } from "./components/ui/label.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { chipClass } from "./ui/classes.ts";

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

/** Live updates: App.tsx fires this on the service's `todos` message; ⇧T and the palette fire NEW_TODO. */
export const TODOS_EVENT = "taskdesk:todos";
/** After an undo: every list of to-dos loads again (this one, the To-dos page). */
const reload = () => void window.dispatchEvent(new Event(TODOS_EVENT));
export const NEW_TODO = "taskdesk:new-todo";

/** One row of the list: one of my to-dos (an issue; `own.card` when it came from a done card). */
export type Row = {
  key: string;
  text: string;
  notes?: string;
  /** 0 none, 1 urgent … 4 low. */
  priority?: number;
  due?: string | null;
  remind?: number[];
  group?: string | null;
  at: number;
  done: boolean;
  doneAt?: number;
  own: OwnTodo;
  /** The task an agent does it in ("Let an agent do it"). */
  agentTask?: string;
};

const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plusDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
};
const nextMonday = () => {
  const d = new Date();
  d.setDate(d.getDate() + (((8 - d.getDay()) % 7) || 7));
  return d;
};

type TodosProps = { tasks: Task[]; /** every task shown, to find the one an agent does a to-do in */ all?: Task[]; onOpen: (t: Task) => void; onTick: (t: Task, i: number, done?: boolean) => Promise<unknown>; onError: (m: string) => void };

/**
 * `side`: the sidebar's row (counts, + new to-do), a click opens the page. `list`: the whole list (the page, the
 * phone's To-dos tab). `listen`: this one opens the editor on ⇧T (only one mounted copy may).
 */
export function YourTodos({ tasks, all, onOpen, onTick, onError, mode, onPage, sel, listen = true }: TodosProps & { mode: "side" | "list"; onPage?: () => void; sel?: boolean; listen?: boolean }) {
  const tr = useT();
  const open = mode === "list";
  const [showDone, setShowDone] = useState(false);
  const [own, setOwn] = useState<OwnTodo[]>([]);
  const [groups, setGroups] = useState<TodoGroup[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>(() => store.get("todos:group") ?? "all");
  /** By due date (default) or by priority; this device. */
  const [by, setBy] = useState<TodoGrouping>(() => cleanGrouping(store.get("todos:by")));
  const [editing, setEditing] = useState<Row | "new" | null>(null);
  const [manage, setManage] = useState(false);
  const [adding, setAdding] = useState(false);
  // Ticked or unticked here: moved at once, until the lists have it.
  const [flipped, setFlipped] = useState<Map<string, boolean>>(new Map());
  const [now, setNow] = useState(Date.now());
  // Folded headings (Overdue, Today, …), remembered on this device.
  const [folded, setFolded] = useState<Set<string>>(() => new Set((store.get("todos:folded") ?? "").split("|").filter(Boolean)));
  const toggleBucket = (b: string) =>
    setFolded((f) => {
      const n = new Set(f);
      if (n.has(b)) n.delete(b);
      else n.add(b);
      store.set("todos:folded", [...n].join("|"));
      return n;
    });

  const load = useCallback(() => {
    setLoadError(null);
    api
      .todos(true)
      .then((r) => {
        setOwn(r.todos);
        setGroups(r.groups);
        setFlipped(new Map());
        setLoaded(true);
      })
      .catch((e: unknown) => {
        const message = e instanceof Error && typeof e.message === "string" ? e.message : "";
        setLoadError(message.trim() ? message : "");
      });
  }, []);
  useEffect(() => {
    load();
    const on = () => load();
    const neu = () => setEditing("new");
    window.addEventListener(TODOS_EVENT, on);
    if (listen) window.addEventListener(NEW_TODO, neu);
    const tick = setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      window.removeEventListener(TODOS_EVENT, on);
      window.removeEventListener(NEW_TODO, neu);
      clearInterval(tick);
    };
  }, [load, listen]);

  const rows: Row[] = useMemo(() => {
    const out: Row[] = own.map((t) => ({ key: `own:${t.id}`, text: t.text, notes: t.notes, priority: t.priority, due: t.due, remind: t.remind, group: t.group, at: t.at, done: !!t.done, doneAt: t.doneAt, own: t, agentTask: t.agentTask }));
    return out.map((r) => (flipped.has(r.key) ? { ...r, done: flipped.get(r.key)!, doneAt: Date.now() } : r));
  }, [own, flipped]);

  const groupOf = (id?: string | null) => groups.find((g) => g.id === id);
  const shown = rows.filter((r) => filter === "all" || (filter === "none" ? !groupOf(r.group) : r.group === filter));
  const openRows = shown.filter((r) => !r.done).sort(byDue);
  const doneRows = shown.filter((r) => r.done).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
  const allOpen = rows.filter((r) => !r.done);
  const overdue = allOpen.filter((r) => r.due && dueLabel(r.due, now).tone === "overdue").length;
  const byBucket = new Map<string, Row[]>();
  for (const r of openRows) {
    const b = by === "priority" ? prioBucketOf(r.priority) : bucketOf(r.due, now);
    byBucket.set(b, [...(byBucket.get(b) ?? []), r]);
  }
  const bucketNames: string[] = by === "priority" ? PRIO_BUCKETS : BUCKETS;
  const group = (b: TodoGrouping) => {
    setBy(b);
    store.set("todos:by", b);
  };

  const pick = (g: string) => {
    setFilter(g);
    store.set("todos:group", g);
  };
  const flip = (r: Row, done: boolean) => {
    setFlipped((m) => new Map(m).set(r.key, done));
    const own = r.own;
    const call = undoable(tr(done ? "Ticked “{text}”" : "Unticked “{text}”", { text: own.text.slice(0, 40) }), () => api.editTodo(own.id, { done }), () => api.editTodo(own.id, { done: !done }).then(reload));
    Promise.resolve(call)
      .then(() => load())
      .catch((e: Error) => {
        setFlipped((m) => {
          const n = new Map(m);
          n.delete(r.key);
          return n;
        });
        onError(e.message);
      });
  };

  const agentOf = (r: Row) => (r.agentTask ? (all ?? tasks).find((t) => t.id === r.agentTask) : undefined);
  /** The task a done card's to-do came from (its row names it). */
  const fromOf = (r: Row) => (r.own.card ? (all ?? tasks).find((t) => t.id === r.own.card!.task) : undefined);

  const row = (r: Row) => {
    const g = groupOf(r.group);
    const agent = agentOf(r);
    const due = r.due ? dueLabel(r.due, now, tr) : null;
    const from = fromOf(r);
    return (
      <div className={`todo-row${r.done ? " done" : ""}`} key={r.key}>
        <Checkbox className="todo-check" checked={r.done} aria-label={r.done ? tr("Not done after all") : tr("Mark as done")} data-tip={r.done ? tr("Not done after all") : tr("Mark as done")} onCheckedChange={(v) => flip(r, v === true)} />
        <button type="button" className="todo-row-text" onClick={() => setEditing(r)} data-tip={tr("Edit: due date, reminders, group")}>
          <span className="todo-row-title">{r.text}</span>
          {(due || g || from || agent || !!r.priority) && (
            <span className="todo-row-meta">
              {!!r.priority && !r.done && (
                <span className={`todo-prio${r.priority === 1 ? " urgent" : ""}`} data-tip={tr("Priority")}>
                  <PriorityIcon p={r.priority} />
                  {r.priority === 1 && tr("Urgent")}
                </span>
              )}
              {due && !r.done && (
                <span className={`todo-due ${due.tone}`}>
                  {due.text}
                  {(r.remind?.length ?? 0) > 0 && <I.bell />}
                </span>
              )}
              {g && (
                <span className="todo-group">
                  <i style={{ background: g.color }} />
                  {g.name}
                </span>
              )}
              {agent && !r.done && <span className="todo-row-agent">{agent.status === "archived" ? tr("Agent finished") : tr("Agent on it")}</span>}
              {from && <span className="todo-row-task">{from.title}</span>}
            </span>
          )}
        </button>
        {!r.done &&
          (agent ? (
            <IconButton size="sm" className="todo-row-act" label={tr("Open the agent's chat")} onClick={() => onOpen(agent)}>
              <I.forward />
            </IconButton>
          ) : null)}
      </div>
    );
  };

  return (
    <div className={mode === "side" ? "todos-side" : "todos-page"}>
      {mode === "side" && (
        <SidebarRow
          className="todos-head"
          icon={<I.check />}
          selected={sel}
          onClick={onPage}
          tip={tr("To-dos · G T")}
          kbd="G T"
          trailing={
            (overdue > 0 || allOpen.length > 0) && (
              <>
                {overdue > 0 && (
                  <Count className="overdue" tip={tr("Overdue")}>
                    {overdue}
                  </Count>
                )}
                {allOpen.length > 0 && <Count>{allOpen.length}</Count>}
              </>
            )
          }
          actions={
            <IconButton size="sm" tip={tr("New to-do · ⇧T")} label={tr("New to-do")} onClick={() => setEditing("new")}>
              <I.plus />
            </IconButton>
          }
        >
          {tr("To-dos")}
        </SidebarRow>
      )}
      {open && (
        <div className="todos-list">
          <div className="todos-bar">
            {(groups.length > 0 || adding) && (
              <div className="todo-groups">
                <Chip on={filter === "all"} onClick={() => pick("all")}>
                  {tr("All")}
                </Chip>
                {groups.map((g) => (
                  <Chip on={filter === g.id} key={g.id} onClick={() => pick(filter === g.id ? "all" : g.id)}>
                    <i style={{ background: g.color }} />
                    {g.name}
                  </Chip>
                ))}
                {adding ? (
                  <NewGroupInput
                    onDone={(g) => {
                      setAdding(false);
                      if (g) {
                        setGroups((l) => (l.some((x) => x.id === g.id) ? l : [...l, g]));
                        pick(g.id);
                      }
                    }}
                    onError={onError}
                  />
                ) : (
                  <Chip square aria-label={tr("New group")} data-tip={tr("New group")} onClick={() => setAdding(true)}>
                    <I.plus />
                  </Chip>
                )}
                {groups.length > 0 && (
                  <Chip square aria-label={tr("Rename, recolour or remove groups")} data-tip={tr("Rename, recolour or remove groups")} onClick={() => setManage(true)}>
                    <I.more />
                  </Chip>
                )}
              </div>
            )}
            {groups.length === 0 && !adding && (
              <Button variant="ghost" size="sm" className="todos-done-head" onClick={() => setAdding(true)} tip={tr("Groups: Work, Private, …")}>
                {tr("+ Group")}
              </Button>
            )}
            <Button variant="primary" size="sm" className="todos-new" icon={<I.plus />} tip={tr("New to-do · ⇧T")} onClick={() => setEditing("new")}>
              {tr("New to-do")}
            </Button>
          </div>
          {!loaded && loadError === null && <SkeletonRows rows={3} meta={false} leading="check" label={tr("Loading…")} />}
          {loadError !== null && (
            <p className="muted" role="alert">
              {loadError || tr("Could not load your to-dos.")} <Button size="sm" variant="ghost" onClick={load}>{tr("Retry")}</Button>
            </p>
          )}
          {loaded && openRows.length === 0 && <Empty size="sm" className="todos-empty">{filter === "all" ? tr("All done.") : tr("Nothing open in this group.")}</Empty>}
          {loaded && openRows.length > 0 && (
            <Segmented
              className="todos-by"
              label={tr("Group the to-dos")}
              value={by}
              onChange={group}
              options={[
                { value: "due", label: tr("By due date") },
                { value: "priority", label: tr("By priority") },
              ]}
            />
          )}
          {bucketNames.filter((b) => byBucket.has(b)).map((b) => (
            <div key={b} className="todo-bucket">
              <button
                type="button"
                className={`todo-bucket-head${b === "Overdue" ? " overdue" : ""}`}
                onClick={() => toggleBucket(b)}
                aria-expanded={!folded.has(b)}
                data-tip={folded.has(b) ? tr("Show") : tr("Fold")}
              >
                <span className={`chev${folded.has(b) ? "" : " down"}`}>
                  <I.chevron />
                </span>
                {tr(b)}
                {folded.has(b) && <span className="count">{byBucket.get(b)!.length}</span>}
              </button>
              {!folded.has(b) && byBucket.get(b)!.map(row)}
            </div>
          ))}
          {doneRows.length > 0 && (
            <button type="button" className="todos-done-head" onClick={() => setShowDone(!showDone)} aria-expanded={showDone} data-tip={tr("The to-dos you ticked; untick one to bring it back")}>
              {tr("Done")} <span className="count">{doneRows.length}</span>
              <span className={`chev${showDone ? " down" : ""}`}>
                <I.chevron />
              </span>
            </button>
          )}
          {showDone && doneRows.slice(0, 50).map(row)}
        </div>
      )}
      {editing && (
        <TodoEditor
          row={editing === "new" ? null : editing}
          groups={groups}
          defaultGroup={filter !== "all" && filter !== "none" ? filter : undefined}
          onGroups={setGroups}
          onOpenTask={(t) => {
            setEditing(null);
            onOpen(t);
          }}
          agentTask={editing !== "new" ? agentOf(editing) : undefined}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
          onError={onError}
        />
      )}
      {manage && (
        <GroupsDialog
          groups={groups}
          onClose={() => {
            setManage(false);
            load();
          }}
          onError={onError}
        />
      )}
    </div>
  );
}

function NewGroupInput({ onDone, onError }: { onDone: (g: TodoGroup | null) => void; onError: (m: string) => void }) {
  const tr = useT();
  const [name, setName] = useState("");
  const save = () => {
    if (!name.trim()) return onDone(null);
    api
      .addTodoGroup(name.trim())
      .then(onDone)
      .catch((e: Error) => {
        onError(e.message);
        onDone(null);
      });
  };
  return (
    <Input
      className="todo-group-input"
      autoFocus
      placeholder={tr("Group name")}
      aria-label={tr("Group name")}
      value={name}
      onChange={(e) => setName(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") save();
        if (e.key === "Escape") onDone(null);
      }}
    />
  );
}

/** Keys inside a dialog stay there: esc closes, ⌘↵ saves; the app's own keys never fire while typing. */
function useDialogKeys(onClose: () => void, onSave?: () => void, onAgent?: () => void) {
  const ref = useRef({ onClose, onSave, onAgent });
  ref.current = { onClose, onSave, onAgent };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // An open date or time picker in the dialog handles its own keys (arrows, Enter, Escape closes only the picker).
      if (inOverlay(e)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        ref.current.onClose();
      } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && e.shiftKey && ref.current.onAgent) {
        e.preventDefault();
        ref.current.onAgent();
      } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && ref.current.onSave) {
        e.preventDefault();
        ref.current.onSave();
      }
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
}

function TodoEditor({ row, groups, defaultGroup, onGroups, onOpenTask, agentTask, onClose, onSaved, onError }: { row: Row | null; groups: TodoGroup[]; defaultGroup?: string; onGroups: (g: TodoGroup[]) => void; onOpenTask: (t: Task) => void; agentTask?: Task; onClose: () => void; onSaved: () => void; onError: (m: string) => void }) {
  const tr = useT();
  const [text, setText] = useState(row?.text ?? "");
  const [notes, setNotes] = useState(row?.notes ?? "");
  const [group, setGroup] = useState<string>(row ? (row.group ?? "") : (defaultGroup ?? ""));
  const [day, setDay] = useState(row?.due ? row.due.slice(0, 10) : "");
  const [time, setTime] = useState(row?.due && hasTime(row.due) ? row.due.slice(11, 16) : "");
  const [remind, setRemind] = useState<number[]>(row?.remind ?? []);
  const [newGroup, setNewGroup] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fromCard = row?.own.card ? row.own : undefined;
  const due = day ? (time ? `${day}T${time}` : day) : null;

  const save = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      let g: string | null = group || null;
      if (newGroup !== null && newGroup.trim()) {
        const made = await api.addTodoGroup(newGroup.trim());
        onGroups([...groups.filter((x) => x.id !== made.id), made]);
        g = made.id;
      }
      const fields: TodoFields = { text: text.trim(), group: g, due, remind: due ? remind : [] };
      const own = row?.own;
      if (own) {
        const back: TodoFields = { text: own.text, notes: own.notes ?? "", group: own.group ?? null, due: own.due ?? null, remind: own.remind ?? [] };
        await undoable(tr("Changed “{text}”", { text: own.text.slice(0, 40) }), () => api.editTodo(own.id, { ...fields, notes }), () => api.editTodo(own.id, back).then(reload));
      } else await undoable(tr("Added “{text}”", { text: text.trim().slice(0, 40) }), () => api.addTodo({ ...fields, text: text.trim(), notes }), (t) => api.deleteTodo(t.id).then(reload));
      onSaved();
    } catch (e) {
      onError((e as Error).message);
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!row?.own) return;
    try {
      const own = row.own;
      await undoable(tr("Deleted “{text}”", { text: own.text.slice(0, 40) }), () => api.deleteTodo(own.id), () =>
        api.addTodo({ text: own.text, notes: own.notes, group: own.group ?? null, due: own.due ?? null, remind: own.remind ?? [], done: own.done }).then(reload),
      );
      onSaved();
    } catch (e) {
      onError((e as Error).message);
    }
  };
  useDialogKeys(onClose, () => void save());
  const quick: [string, () => string][] = [
    ["Today", () => dayOf(new Date())],
    ["Tomorrow", () => dayOf(plusDays(1))],
    ["Next Monday", () => dayOf(nextMonday())],
    ["In a week", () => dayOf(plusDays(7))],
  ];
  const preview = due ? dueLabel(due, Date.now(), tr) : null;

  return (
    <Surface className="todo-dialog" onClose={onClose}>
      <h2>{row ? tr("To-do") : tr("New to-do")}</h2>
      {fromCard && <p className="dialog-lede">{tr("From a chat’s done card. Ticking it here ticks it there too.")}</p>}
      <div className="todo-field">
        <Label htmlFor="todo-text">{tr("To-do")}</Label>
        <Input id="todo-text" autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={tr("What needs doing")} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void save()} />
      </div>
      <div className="todo-field">
        <Label htmlFor="todo-notes">{tr("Notes")}</Label>
        <Textarea id="todo-notes" value={notes} rows={2} onChange={(e) => setNotes(e.target.value)} placeholder={tr("Optional: context, links, numbers")} />
      </div>
      <div className="todo-field">
        <span>{tr("Group")}</span>
        {/* One pick from the groups (a list that grows): a dropdown; its last item makes a new group. */}
        <div className="todo-picks">
          {newGroup === null ? (
            <Select
              value={group}
              ariaLabel={tr("Group")}
              withIcon
              onChange={(v) => (v === NEW_GROUP ? setNewGroup("") : setGroup(v))}
              options={[
                { value: "", label: tr("None") },
                ...groups.map((g) => ({ value: g.id, label: g.name, icon: <i className="todo-group-dot" style={{ background: g.color }} /> })),
                { value: NEW_GROUP, label: tr("New group…"), icon: <I.plus /> },
              ]}
            />
          ) : (
            <Input className="todo-group-input" autoFocus placeholder={tr("Group name")} aria-label={tr("Group name")} value={newGroup} onChange={(e) => setNewGroup(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setNewGroup(null))} />
          )}
        </div>
      </div>
      <div className="todo-field">
        <span>{tr("Due")}</span>
        <div className="todo-picks">
          <DatePick value={day} onChange={(d) => (setDay(d), d || setTime(""))} ariaLabel="Due day" placeholder={tr("No date")} />
          <TimePick value={time} disabled={!day} onChange={setTime} ariaLabel="Due time" empty={tr("9:00 (default)")} />
          {quick.map(([label, d]) => (
            <Chip on={day === d()} key={label} onClick={() => setDay(d())}>
              {tr(label)}
            </Chip>
          ))}
          {day && (
            <Chip onClick={() => (setDay(""), setTime(""))}>
              {tr("No date")}
            </Chip>
          )}
        </div>
        {preview && <span className={`todo-preview todo-due ${preview.tone}`}>{preview.text}</span>}
      </div>
      <div className="todo-field">
        <span>{tr("Remind me")}</span>
        <div className="todo-picks">
          {REMIND_STEPS.map((s) => (
            <Chip on={remind.includes(s.min)}
              key={s.min}
              disabled={!day}
             
              onClick={() => setRemind((r) => (r.includes(s.min) ? r.filter((x) => x !== s.min) : [...r, s.min]))}>
              {tr("{step} before", { step: tr(s.label) })}
            </Chip>
          ))}
          {remind.filter((m) => !REMIND_STEPS.some((s) => s.min === m)).map((m) => (
            <span key={m} className={chipClass(true)}>
              {tr("{step} before", { step: remindLabel(m, tr) })}
            </span>
          ))}
        </div>
        <span className="todo-hint">{day ? (getCaps().push ? (time ? tr("A push to your phone at the due time, and at each step you pick.") : tr("A push to your phone at the due time (9:00), and at each step you pick.")) : tr("The due date shows in your list.")) : tr("Set a due date to get reminders.")}</span>
      </div>
      <div className="dialog-bar">
        {row?.own && (
          <Button variant="danger" icon={<I.trash />} onClick={() => void remove()}>
            {tr("Delete")}
          </Button>
        )}
        {agentTask ? (
          <Button variant="ghost" onClick={() => onOpenTask(agentTask)} tip={tr("The chat an agent does this to-do in")}>
            {tr("Open the agent's chat")}
          </Button>
        ) : null}
        {row?.own.taskId && (
          <Button variant="ghost" onClick={() => onOpenTask({ id: row.own.taskId } as Task)}>
            {tr("Open the chat")}
          </Button>
        )}
        <span className="spacer" />
        <CloseButton onClose={onClose} />
        <Button variant="primary" kbd="⌘↵" disabled={!text.trim() || busy} onClick={() => void save()}>
          {row ? tr("Save") : tr("Add")}
        </Button>
      </div>
    </Surface>
  );
}

function GroupsDialog({ groups, onClose, onError }: { groups: TodoGroup[]; onClose: () => void; onError: (m: string) => void }) {
  const tr = useT();
  const [list, setList] = useState(groups);
  useDialogKeys(onClose);
  const rename = (g: TodoGroup, name: string) => {
    if (!name.trim() || name.trim() === g.name) return;
    undoable(tr("Renamed the group “{name}”", { name: g.name }), () => api.editTodoGroup(g.id, { name: name.trim() }), () => api.editTodoGroup(g.id, { name: g.name }).then(reload))
      .then((n) => setList((l) => l.map((x) => (x.id === g.id ? n : x))))
      .catch((e: Error) => onError(e.message));
  };
  const recolor = (g: TodoGroup) => {
    const color = GROUP_COLORS[(GROUP_COLORS.indexOf(g.color) + 1) % GROUP_COLORS.length];
    undoable(tr("Changed the color of “{name}”", { name: g.name }), () => api.editTodoGroup(g.id, { color }), () => api.editTodoGroup(g.id, { color: g.color }).then(reload))
      .then((n) => setList((l) => l.map((x) => (x.id === g.id ? n : x))))
      .catch((e: Error) => onError(e.message));
  };
  const remove = (g: TodoGroup) => {
    // No confirm: Z (and the toast's Undo) makes the group again.
    undoable(tr("Removed the group “{name}”", { name: g.name }), () => api.deleteTodoGroup(g.id), () => api.addTodoGroup(g.name).then((n) => api.editTodoGroup(n.id, { color: g.color })).then(reload))
      .then(() => setList((l) => l.filter((x) => x.id !== g.id)))
      .catch((e: Error) => onError(e.message));
  };
  return (
    <Surface className="todo-dialog" onClose={onClose}>
      <h2>{tr("Groups")}</h2>
      <p className="dialog-lede">{tr("Groups sort your to-dos (for example by company or private). Removing one keeps its to-dos.")}</p>
      <div className="todo-group-list">
        {list.map((g) => (
          <div key={g.id} className="todo-group-row">
            <IconButton size="sm" className="todo-color" style={{ background: g.color }} label={tr("Next colour")} onClick={() => recolor(g)} />
            <Input aria-label={tr("Name")} defaultValue={g.name} onBlur={(e) => rename(g, e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
            <IconButton label={tr("Remove the group")} onClick={() => remove(g)}>
              <I.trash />
            </IconButton>
          </div>
        ))}
      </div>
      <div className="dialog-bar">
        <span className="spacer" />
        <CloseButton onClose={onClose} />
      </div>
    </Surface>
  );
}
