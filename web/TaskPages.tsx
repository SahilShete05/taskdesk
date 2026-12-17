// Later and Scheduled have pages of their own (#/later, G R; #/scheduled, G F; the old #/workflows still works), like
// To-dos and All Bots: the sidebar keeps one row with the count that opens the page in the main column. A row opens
// its task; Later's rows can bring a task back now, Scheduled's rows run, pause, edit or delete one schedule. The phone
// keeps them as segments of its Tasks list.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { api, type Task, type WorkflowJob } from "./api.ts";
import { Page } from "./Page.tsx";
import { I } from "./icons.tsx";
import { serverText, useT, whenAt } from "./i18n.ts";
import { ago } from "./md.tsx";
import { PickPopover, RepeatPicker } from "./Repeat.tsx";
import { cronText } from "./cron.ts";
import { fromCron, toCron, type Tr } from "./repeat.ts";
import { rowMark, rowMarkText } from "./rowstatus.ts";
import { needsYou, needsYouShown, viewOf } from "./view.ts";
import { useConfirm } from "./ConfirmDialog.tsx";
import { moveScheduledSelection, resolveScheduledSelection, type ScheduledSelection } from "./scheduledselection.ts";
import { isTyping } from "./typing.ts";
import { undoable } from "./undo.ts";
import { Button, Dot, Empty, IconButton, StatusMark } from "./ui.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "./components/ui/dropdown-menu.tsx";

/** A short name for a job: its title, else its prompt up to the first "run." or sentence end (like the panel's). */
export function jobName(j: WorkflowJob) {
  if (j.title?.trim()) return j.title.trim();
  const t = j.prompt.trim().split(/\s+run\b|(?<=[.!?])\s/)[0] ?? j.prompt;
  return t.length > 60 ? `${t.slice(0, 57)}…` : t;
}

type Common = {
  now: number;
  /** The second line's place: a Bot's name, "Incognito" or the folder. */
  where: (t: Task) => string;
  /** The owner's name when the task is someone else's (multiplayer), else null. */
  owner: (t: Task) => string | null;
  onOpen: (t: Task) => void;
  onBack: () => void;
};

/** A row's StatusMark (rule `rowMark` in web/rowstatus.ts), named for screen readers and on hover. */
function RowState({ t, now }: { t: Task; now: number }) {
  const tr = useT();
  const mark = rowMark(t, viewOf(t, now), needsYou(t));
  const label = tr(rowMarkText(t, mark));
  return <StatusMark className="row-mark" state={mark} label={label} title={label} />;
}

function Row({ t, now, where, owner, onOpen, pill, meta, when, action }: Omit<Common, "onBack"> & { t: Task; pill?: ReactNode; meta?: ReactNode; when: ReactNode; action?: ReactNode }) {
  const who = owner(t);
  return (
    <div className="tp-row">
      <button type="button" className="tp-main" onClick={() => onOpen(t)}>
        <RowState t={t} now={now} />
        <span className="tp-text">
          <span className="tp-title">{t.bot?.name?.trim() || serverText(t.title)}</span>
          <span className="tp-meta">
            {pill}
            {who && <span>{who}</span>}
            <span className="tp-where">{where(t)}</span>
            {meta}
          </span>
        </span>
        <span className="tp-when">{when}</span>
      </button>
      {action}
    </div>
  );
}

export function LaterPage({ tasks, onBackNow, ...c }: Common & { tasks: Task[]; onBackNow: (t: Task) => void }) {
  // Soonest back first.
  const tr = useT();
  const rows = [...tasks].sort((a, b) => (a.remindAt ?? Infinity) - (b.remindAt ?? Infinity));
  return (
    <Page title={tr("Later")} lede={tr("Chats with a reminder. Each one comes back to Needs you by itself at its time.")} onBack={c.onBack} back={false} className="tp-pg">
      {rows.length === 0 ? (
        <Empty>{tr("Nothing for later. Press H on a chat to be reminded at a time.")}</Empty>
      ) : (
        <div className="tp-list">
          {rows.map((t) => (
            <Row
              key={t.id}
              t={t}
              {...c}
              when={t.remindAt ? tr("back {when}", { when: whenAt(t.remindAt, c.now) }) : ""}
              action={
                <Button className="tp-act" onClick={() => onBackNow(t)} tip={tr("Bring it back to Needs you now")}>
                  {tr("Back now")}
                </Button>
              }
            />
          ))}
        </div>
      )}
    </Page>
  );
}

/** Event from ⌘K to the Scheduled page: an action on its selected row. */
export const SCHEDULED_ACT = "taskdesk:scheduled-act";
export type ScheduledAct = "run" | "pause" | "edit" | "delete";

type JobRow = { t: Task; j: WorkflowJob };

/** How the last run ended: an icon (check: reported, minus: nothing new, x: failed), the time since, and the whole
 *  report for the tooltip. */
const lastRun = (j: WorkflowJob, tr: Tr): { icon: ReactNode; label: string; tone: "" | "ok" | "bad"; when: string; tip: string } => {
  const since = (ms: number) => (ago(ms) === tr("now") ? tr("just now") : tr("{t} ago", { t: ago(ms) }));
  if (j.last) {
    const end = j.last.end;
    const how = end === "failed" ? tr("Failed") : end === "quiet" ? tr("Nothing new") : tr("Reported");
    const text = j.last.text?.trim();
    const when = since(j.last.at);
    return {
      icon: end === "failed" ? <I.close /> : end === "quiet" ? <I.minus /> : <I.check />,
      label: how,
      tone: end === "failed" ? "bad" : end === "quiet" ? "" : "ok",
      when,
      tip: `${how} · ${when}${text ? `: ${text.length > 400 ? `${text.slice(0, 397)}…` : text}` : ""}`,
    };
  }
  if (j.lastRunAt) return { icon: null, label: "", tone: "", when: since(j.lastRunAt), tip: since(j.lastRunAt) };
  return { icon: null, label: "", tone: "", when: "–", tip: tr("Not run yet") };
};

/**
 * Scheduled (#/scheduled, the old #/workflows; G F, ⌘5): every scheduled job of every task, one row each, with its
 * schedule in plain words, the next and the last run and how it ended, and Run now (R), Pause/Resume (P), Edit
 * schedule (S) and Delete (⌫, twice). J/K or ↓/↑ pick a row, ↵ opens its task. The actions are the app's own calls
 * (web/api.ts: runJob, pauseJob, resumeJob, cronJob, unscheduleJob), so agents have them through `api` too.
 */
export function ScheduledPage({ tasks, flash, onNew, ...c }: Common & { tasks: Task[]; flash: (m: string) => void; onNew: () => void }) {
  const tr = useT();
  // Running also between its own turns (the orchestrator deciding after a run), never shown as idle meanwhile.
  const running = (t: Task) => t.busy || (t.status === "working" && !needsYou(t));
  const rank = (t: Task, j: WorkflowJob) => (running(t) ? 0 : needsYou(t) ? 1 : j.paused ? 3 : 2);
  const rows: JobRow[] = tasks
    .flatMap((t) => (t.workflow?.jobs ?? []).map((j) => ({ t, j })))
    .sort((a, b) => rank(a.t, a.j) - rank(b.t, b.j) || a.j.nextRunAt - b.j.nextRunAt);
  const [sel, setSel] = useState<ScheduledSelection>({ key: null, index: 0 });
  const [editing, setEditing] = useState<string | null>(null);
  const [confirmUi, ask] = useConfirm();
  // Each row's menu cell, where Edit schedule's picker opens; the row whose picker opens once its menu has closed.
  const anchors = useRef(new Map<string, HTMLElement>());
  const editNext = useRef<string | null>(null);
  const key = (r: JobRow) => `${r.t.id}:${r.j.id}`;
  const keys = rows.map(key);
  const selection = resolveScheduledSelection(keys, sel);
  // Record the latest visible position and make a deletion fallback the new selection.
  if (selection !== sel) setSel(selection);
  if (editing !== null && !keys.includes(editing)) setEditing(null);
  const cur = rows[selection.index];
  const fail = (e: unknown) => flash((e as Error).message);
  const act = (r: JobRow | undefined, a: ScheduledAct) => {
    if (!r) return;
    const name = jobName(r.j);
    if (a === "run") void api.runJob(r.t.id, r.j.id).then(() => flash(tr("Started: {name}", { name })), fail);
    else if (a === "pause")
      void (r.j.paused ? api.resumeJob(r.t.id, r.j.id) : api.pauseJob(r.t.id, r.j.id)).then(() => flash(tr(r.j.paused ? "Resumed: {name}" : "Paused: {name}", { name })), fail);
    else if (a === "edit") setEditing(key(r));
    else
      void ask({ title: tr("Delete the schedule {name}?", { name }), body: tr("The chat stays; it no longer runs on this schedule."), action: tr("Delete") }).then(
        (yes) => void (yes && api.unscheduleJob(r.t.id, r.j.id).then(() => flash(tr("Deleted: {name}", { name })), fail)),
      );
  };
  const ref = useRef({ keys, cur, act, editing, open: c.onOpen });
  ref.current = { keys, cur, act, editing, open: c.onOpen };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const r = ref.current;
      const { cur } = r;
      if (r.editing || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || !cur) return;
      if (isTyping(e)) return;
      if (document.querySelector(".scrim, .palette, [role=menu]")) return;
      const k = e.key.toLowerCase();
      const go = (f: () => void) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        f();
      };
      if (k === "j" || e.key === "ArrowDown") go(() => setSel((s) => moveScheduledSelection(r.keys, s, 1)));
      else if (k === "k" || e.key === "ArrowUp") go(() => setSel((s) => moveScheduledSelection(r.keys, s, -1)));
      else if (e.key === "Enter" && !(document.activeElement instanceof HTMLButtonElement)) go(() => r.open(cur.t));
      else if (e.shiftKey) return;
      else if (k === "r") go(() => r.act(cur, "run"));
      else if (k === "p") go(() => r.act(cur, "pause"));
      else if (k === "s") go(() => r.act(cur, "edit"));
      else if (e.key === "Backspace" || e.key === "Delete") go(() => r.act(cur, "delete"));
    };
    const onAct = (e: Event) => ref.current.act(ref.current.cur, (e as CustomEvent<ScheduledAct>).detail);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener(SCHEDULED_ACT, onAct);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener(SCHEDULED_ACT, onAct);
    };
  }, []);
  return (
    <Page title={tr("Scheduled")} lede={tr("Chats that run again on a schedule. Each row is one schedule.")} onBack={c.onBack} back={false} className="tp-pg sch-pg">
      {confirmUi}
      <div className="sch-top">
        <Button variant="primary" size="sm" onClick={onNew} tip={tr("A new chat with Repeat on · ⇧⌘E on New chat")}>
          <I.plus />
          <span>{tr("New scheduled chat")}</span>
        </Button>
      </div>
      {rows.length === 0 ? (
        <Empty>{tr("Nothing scheduled. Start a chat with Repeat on, or ask a chat to do something again and again.")}</Empty>
      ) : (
        <div className="tp-list sch-list" role="list">
          <div className="sch-head" aria-hidden="true">
            <span className="sch-cols">
              <span className="sch-job">{tr("Job")}</span>
              <span className="sch-sched">{tr("Schedule")}</span>
              <span>{tr("Next")}</span>
              <span>{tr("Last")}</span>
            </span>
            <span className="sch-more-sp" />
          </div>
          {rows.map((r, i) => {
            const { t, j } = r;
            const k = keys[i];
            const on = selection.key === k;
            const name = jobName(j);
            const taskName = t.bot?.name?.trim() || serverText(t.title);
            const who = c.owner(t);
            const about = [taskName !== name ? tr("Chat: {name}", { name: taskName }) : null, who, c.where(t)].filter(Boolean).join(" · ");
            const last = lastRun(j, tr);
            const next = j.paused ? tr("paused") : whenAt(j.nextRunAt, c.now);
            const mark = running(t) ? (
              <Dot tone="ok" pulse label={tr("Running")} tip={tr("Running")} />
            ) : needsYouShown(t) ? (
              <RowState t={t} now={c.now} />
            ) : j.paused ? (
              <span className="sch-ico warn" data-tip={tr("Paused")} aria-label={tr("Paused")} role="img">
                <I.pause />
              </span>
            ) : (
              <Dot tone="muted" label={tr("Waiting for its next run")} tip={tr("Waiting for its next run")} />
            );
            return (
              <div key={k} role="listitem" className={`tp-row sch-row${on ? " sel" : ""}${j.paused ? " paused" : ""}`} onPointerDown={() => setSel({ key: k, index: i })}>
                <button type="button" className="tp-main sch-cols" onClick={() => c.onOpen(t)} data-tip={tr("Open its chat · ↵")}>
                  <span className="sch-job">
                    <span className="sch-mark">{mark}</span>
                    <span className="tp-title" data-tip={about ? `${name} · ${about}` : name}>
                      {name}
                    </span>
                  </span>
                  <span className="sch-sched" data-tip={j.cron}>
                    {cronText(j.cron)}
                  </span>
                  <span className="sch-next" data-tip={next}>
                    {next}
                  </span>
                  <span className={`sch-last ${last.tone}`} data-tip={last.tip}>
                    {last.icon && (
                      <span className="sch-ico" role="img" aria-label={last.label}>
                        {last.icon}
                      </span>
                    )}
                    <span className="sch-ago">{last.when}</span>
                  </span>
                </button>
                <span className="sch-acts" ref={(el) => void (el ? anchors.current.set(k, el) : anchors.current.delete(k))}>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <IconButton size="sm" tip={tr("More actions")} label={tr("More actions")}>
                        <I.more />
                      </IconButton>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" onCloseAutoFocus={(e) => editNext.current === k && e.preventDefault()}>
                      <DropdownMenuItem onSelect={() => act(r, "run")} aria-keyshortcuts="R">
                        <I.play /> {tr("Run now")} <DropdownMenuShortcut aria-hidden="true">R</DropdownMenuShortcut>
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => act(r, "pause")} aria-keyshortcuts="P">
                        {j.paused ? <I.repeat /> : <I.pause />} {j.paused ? tr("Resume") : tr("Pause")} <DropdownMenuShortcut aria-hidden="true">P</DropdownMenuShortcut>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => {
                          // Opens once the menu has closed, so the menu's focus return does not close it again.
                          editNext.current = k;
                          setTimeout(() => {
                            editNext.current = null;
                            act(r, "edit");
                          }, 0);
                        }}
                        aria-keyshortcuts="S"
                      >
                        <I.pencil /> {tr("Edit schedule")} <DropdownMenuShortcut aria-hidden="true">S</DropdownMenuShortcut>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => act(r, "delete")} aria-keyshortcuts="Backspace">
                        <I.trash /> {tr("Delete")} <DropdownMenuShortcut aria-hidden="true">⌫</DropdownMenuShortcut>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <PickPopover
                    open={editing === k}
                    onOpenChange={(o) => (o ? act(r, "edit") : setEditing(null))}
                    frame={{ current: { getBoundingClientRect: () => (anchors.current.get(k) ?? document.body).getBoundingClientRect() } }}
                    align="end"
                    label={tr("Edit schedule")}
                    trigger={<span className="sch-anchor" aria-hidden="true" />}
                  >
                    <RepeatPicker
                      edit
                      value={fromCron(j.cron)}
                      onClose={() => setEditing(null)}
                      onDone={(rp) => {
                        setEditing(null);
                        const cron = toCron(rp);
                        if (cron && cron !== j.cron) void undoable(tr("Changed the schedule of {name}", { name }), () => api.cronJob(t.id, j.id, cron), () => api.cronJob(t.id, j.id, j.cron, j.tz ?? null)).then(() => flash(tr("{name}: {when}", { name, when: cronText(cron) })), fail);
                      }}
                    />
                  </PickPopover>
                </span>
              </div>
            );
          })}
        </div>
      )}
    </Page>
  );
}
