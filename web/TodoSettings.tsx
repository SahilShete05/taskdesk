// Settings › To-dos (docs/todos.md "Settings"): how the To-dos page looks (its style, how long done ones stay), the
// groups, and the row into Import to-dos. Import to-dos is a page inside it (the spec's `todo-import`, a child with a
// back link): Linear, GitHub Issues and a CSV file (Jira, Asana, Trello, ClickUp, Notion …) as rows, each opening its
// own view with what to pick, a preview and its last runs. A run brings the open issues into shared groups; run again,
// it adds the new ones and follows what was closed or moved there (server/issueimport.ts). The iPhone and Android have
// the same pages (ios/Taskdesk/TodoSettings.swift, android/…/ui/TodoSettings.kt; web/settings.cases.json).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, type CsvPreview, type IssueGroup, type IssueImportResult, type IssueList } from "./api.ts";
import { I } from "./icons.tsx";
import { Button, Empty, Highlight, SearchEmpty, SearchField, Segmented, Select, Skeleton, SkeletonRows } from "./ui.tsx";
import { filterBy } from "./search.ts";
import { Input } from "./components/ui/input.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { Label } from "./components/ui/label.tsx";
import { Switch } from "./components/ui/switch.tsx";
import { AGENT_TODO_MODES, DONE_WINDOWS, STATUS_NAMES, agentTodosOf, doneWindowOf, todoStyleOf, type AgentTodos, type DoneWindow, type TodoStyle } from "./issues.ts";
import { GROUP_COLORS } from "./todos.ts";
import { TODOS_EVENT } from "./Todos.tsx";
import { undoable } from "./undo.ts";
import { agoText } from "./ago.ts";
import { isMultiplayer } from "./team.ts";
import { SetGroup, SetRow, SetSwitch, SetTitle } from "./Settings.tsx";
import { useT } from "./i18n.ts";
import "./css/todo-settings.css";

type Source = "linear" | "github" | "csv";
type Flash = (m: string, o?: { undo?: boolean }) => void;
type Run = IssueImportResult & { source: Source; at: number; what: string[] };
type SourceStatus = { all: number; open: number; runs: Run[] };
export type ImportStatus = Record<Source, SourceStatus>;

const reloadTodos = () => void window.dispatchEvent(new Event(TODOS_EVENT));
const settingsChanged = () => void window.dispatchEvent(new Event("taskdesk:settings"));

/** The sources in the order the page lists them, with their logo and their one line. */
const SOURCES: { id: Source; label: string; about: string; logo: ReactNode }[] = [
  { id: "linear", label: "Linear", about: "With your own Linear API key", logo: <img src="/connectors/linear.svg" alt="" /> }, // i18n-ignore: a product name
  { id: "github", label: "GitHub Issues", about: "With your GitHub login", logo: <img src="/connectors/github.svg" alt="" /> }, // i18n-ignore: a product name
  { id: "csv", label: "CSV file", about: "Jira, Asana, Trello, ClickUp, Notion", logo: <I.clip /> }, // i18n-ignore: translated where shown
];

/** What one run did, in one line (the toast and the list of last runs). */
export function importText(tr: ReturnType<typeof useT>, from: string, r: IssueImportResult): string {
  const into = r.groups.length ? tr(" into {groups}", { groups: r.groups.join(", ") }) : "";
  const parts = [
    r.added ? tr(r.added === 1 ? "{n} new to-do" : "{n} new to-dos", { n: r.added }) : "",
    r.updated ? tr(r.updated === 1 ? "{n} took the status from {from}" : "{n} took their status from {from}", { n: r.updated, from }) : "",
  ].filter(Boolean);
  if (!parts.length) return tr("Nothing new from {from}: everything open there is here already.", { from });
  return tr("Imported from {from}{into}: {what}.", { from, into, what: parts.join(", ") });
}

/** A run in the list of last runs: when, and what came in. */
function runLine(tr: ReturnType<typeof useT>, r: Run): string {
  const what = [
    r.added ? tr(r.added === 1 ? "{n} new to-do" : "{n} new to-dos", { n: r.added }) : "",
    r.updated ? tr(r.updated === 1 ? "{n} status changed" : "{n} statuses changed", { n: r.updated }) : "",
  ].filter(Boolean);
  return what.length ? what.join(", ") : tr("Nothing new");
}

/** A source's state in one line: how many of its to-dos are here and when it last ran. */
function stateLine(tr: ReturnType<typeof useT>, s: SourceStatus | undefined, about: string): string {
  if (!s || (!s.all && !s.runs.length)) return tr(about);
  const n = tr(s.open === 1 ? "{n} open to-do" : "{n} open to-dos", { n: s.open });
  return s.runs[0] ? `${n} · ${tr("last run {when}", { when: agoText(s.runs[0].at, Date.now()) })}` : n;
}

// ---------- Settings › To-dos ----------

/** `inSidebar`/`onSidebar`: the To-dos row of the sidebar on this device (web/sidehide.ts, the one switch for it). */
export function TodosSettingsPage({ flash, onImport, inSidebar, onSidebar }: { flash: Flash; onImport: () => void; inSidebar: boolean; onSidebar: (on: boolean) => void }) {
  const tr = useT();
  const [style, setStyle] = useState<TodoStyle | null>(null);
  const [doneWindow, setDoneWindow] = useState<DoneWindow | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [agentTodos, setAgentTodos] = useState<AgentTodos | null>(null);
  const [data, setData] = useState<IssueList | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [status, setStatus] = useState<ImportStatus | null>(null);
  // A failed first load ends its shimmer with the error; a failed reload keeps what shows and says why.
  const load = () => void api.issues().then((d) => (setData(d), setDataError(null)), (e: Error) => (setDataError(e.message), flash(e.message)));
  useEffect(() => {
    api.settings().then((s) => (setStyle(todoStyleOf(s.todoStyle)), setDoneWindow(doneWindowOf(s.doneWindow)), setAgentTodos(agentTodosOf(s.agentTodos))), (e: Error) => setSettingsError(e.message));
    load();
    api.importStatus().then(setStatus, () => {});
    window.addEventListener(TODOS_EVENT, load);
    return () => window.removeEventListener(TODOS_EVENT, load);
  }, []);
  const saveStyle = (v: TodoStyle) => {
    const was = style;
    setStyle(v);
    api.saveSettings({ todoStyle: v }).then(settingsChanged, (e: Error) => (setStyle(was), flash(e.message)));
  };
  const saveDone = (v: DoneWindow) => {
    const was = doneWindow;
    setDoneWindow(v);
    api.saveSettings({ doneWindow: v }).then(settingsChanged, (e: Error) => (setDoneWindow(was), flash(e.message)));
  };
  const saveAgentTodos = (v: AgentTodos) => {
    const was = agentTodos;
    setAgentTodos(v);
    api.saveSettings({ agentTodos: v }).then(settingsChanged, (e: Error) => (setAgentTodos(was), flash(e.message)));
  };
  const used = status ? SOURCES.filter((s) => status[s.id].all || status[s.id].runs.length).length : 0;
  return (
    <>
      <SetTitle title="To-dos" />
      <SetGroup title={tr("View")}>
        <SetSwitch label={tr("Show in the sidebar")} tip={tr("The To-dos row in the sidebar, on this device. Hidden, G T still opens the page")} on={inSidebar} onChange={onSidebar} />
        <SetRow label={tr("To-do style")} tip={tr("Simple: a plain checklist by due date. Advanced: like Linear, with a board, status, priority and tags. Your own setting, on all your devices")}>
          {style ? <Segmented as="span" label={tr("To-do style")} value={style} options={[{ value: "simple", label: tr("Simple") }, { value: "advanced", label: tr("Advanced") }]} onChange={saveStyle} /> : settingsError ? <span className="hint">{settingsError}</span> : <Skeleton className="set-skel-val" />}
        </SetRow>
        <SetRow label={tr("Show done ones")} tip={tr("How long done to-dos stay on the board and in the list")}>
          {doneWindow ? <Select ariaLabel={tr("Show done ones")} value={doneWindow} onChange={(v) => saveDone(v as DoneWindow)} options={DONE_WINDOWS.map((w) => ({ value: w.id, label: tr(w.name) }))} /> : settingsError ? <span className="hint">{settingsError}</span> : <Skeleton className="set-skel-val" />}
        </SetRow>
      </SetGroup>
      <SetGroup title={tr("AI agents")}>
        <SetRow label={tr("Add and edit to-dos")} tip={tr("Whether AI agents may add, edit or tick your own to-dos. Your own setting, on all your devices")}>
          {agentTodos ? (
            <Select
              ariaLabel={tr("Add and edit to-dos")}
              value={agentTodos}
              onChange={(v) => saveAgentTodos(v as AgentTodos)}
              options={AGENT_TODO_MODES.map((m) => ({
                value: m.id,
                short: tr(m.name),
                label: (
                  <span className="mem-mode-opt">
                    <span>{tr(m.name)}</span>
                    <small>{tr(m.tip)}</small>
                  </span>
                ),
              }))}
            />
          ) : settingsError ? <span className="hint">{settingsError}</span> : <Skeleton className="set-skel-val" />}
        </SetRow>
      </SetGroup>
      <GroupsBlock data={data} error={dataError} onReload={load} flash={flash} />
      <SetGroup title={tr("Bring in to-dos")}>
        <SetRow
          label={
            <span className="tds-src-name">
              <span className="tds-logos" aria-hidden="true">
                {SOURCES.map((s) => (
                  <span key={s.id} className="tds-logo">{s.logo}</span>
                ))}
              </span>
              {tr("Import to-dos")}
            </span>
          }
          status={used ? tr("Linear, GitHub Issues or a CSV file · {n} in use", { n: used }) : tr("Linear, GitHub Issues or a CSV file")}
        >
          <Button variant="outline" size="sm" onClick={onImport} tip={tr("Import to-dos")}>
            {tr("Open ›")}
          </Button>
        </SetRow>
      </SetGroup>
    </>
  );
}

/** The groups: each with its colour, name, who sees it and its open to-dos; a new one at the end. Removing one keeps its
 *  to-dos (without a group); Undo makes it again and puts them back. */
function GroupsBlock({ data, error, onReload, flash }: { data: IssueList | null; error: string | null; onReload: () => void; flash: Flash }) {
  const tr = useT();
  const multi = isMultiplayer();
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState("");
  const done = () => (onReload(), reloadTodos());
  const save = (g: IssueGroup, f: { name?: string; color?: string; shared?: boolean }) => {
    const back: typeof f = {};
    for (const k of Object.keys(f) as (keyof typeof f)[]) (back as Record<string, unknown>)[k] = g[k];
    return undoable(f.name !== undefined && f.name !== g.name ? tr("Renamed the group “{name}”", { name: g.name }) : tr("Changed the group “{name}”", { name: g.name }), () => api.editIssueGroup(g.id, f), () => api.editIssueGroup(g.id, back).then(done)).then(done, (e: Error) => flash(e.message));
  };
  const remove = (g: IssueGroup) => {
    const members = (data?.issues ?? []).filter((i) => i.group === g.id).map((i) => i.id);
    return undoable(
      tr("Removed the group “{name}”", { name: g.name }),
      () => api.deleteIssueGroup(g.id),
      async () => {
        const n = await api.addIssueGroup({ name: g.name, color: g.color, shared: g.shared, key: g.key });
        await Promise.all(members.map((id) => api.editIssue(id, { group: n.id })));
        done();
      },
    ).then(() => (setOpen(null), done(), flash(tr("Removed the group “{name}”", { name: g.name }), { undo: true })), (e: Error) => flash(e.message));
  };
  const add = () => {
    const name = adding.trim();
    if (!name) return;
    api.addIssueGroup({ name, shared: multi }).then((g) => (setAdding(""), setOpen(g.id), done()), (e: Error) => flash(e.message));
  };
  const openOf = (g: IssueGroup) => (data?.issues ?? []).filter((i) => i.group === g.id && i.status !== "done" && i.status !== "canceled").length;
  return (
    <SetGroup title={tr("Groups")} note={multi ? tr("The projects of the team (Bots' companies too). A shared group shows to everyone of this server.") : tr("Your projects (Bots' companies too).")}>
      {!data && (error ? <Empty size="sm" center boxed>{error}</Empty> : <SkeletonRows rows={3} label={tr("Loading…")} className="set-skel" />)}
      {data?.groups.map((g) => (
        <div key={g.id} className="tds-group">
          {/* design-lint: allow a settings row that opens in place, like the section rows */}
          <button type="button" className="mrow set-row tds-group-head" aria-expanded={open === g.id} onClick={() => setOpen(open === g.id ? null : g.id)}>
            <span className="tds-dot" style={{ background: g.color }} aria-hidden="true" />
            <span className="set-label">
              <span className="set-label-text">{g.name}</span>
              <span className="tds-meta">
                {g.key}
                {multi && ` · ${g.shared ? tr("shared") : tr("only you")}`}
              </span>
            </span>
            <span className="tds-count">{tr("{n} open", { n: openOf(g) })}</span>
            <I.chevronDown />
          </button>
          {open === g.id && (
            <div className="tds-group-edit">
              <SetRow label={tr("Name")}>
                <Input className="tds-name" defaultValue={g.name} aria-label={tr("Name")} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== g.name && void save(g, { name: e.target.value.trim() })} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
              </SetRow>
              <SetRow label={tr("Colour")}>
                <span className="tds-colors" role="radiogroup" aria-label={tr("Colour")}>
                  {GROUP_COLORS.map((c) => (
                    <button key={c} type="button" role="radio" aria-checked={g.color === c} aria-label={tr("Colour {c}", { c })} className={g.color === c ? "on" : ""} style={{ background: c }} onClick={() => void save(g, { color: c })}>{/* design-lint: allow colour swatches, no shared part draws one */}</button>
                  ))}
                </span>
              </SetRow>
              {multi && (
                <SetRow label={tr("Shared with the team")}>
                  <Switch checked={g.shared} aria-label={tr("Shared with the team")} onCheckedChange={(v) => void save(g, { shared: v })} />
                </SetRow>
              )}
              <SetRow label={tr("Remove the group")} status={tr("Its to-dos stay, without a group")}>
                <Button variant="outline" size="sm" onClick={() => void remove(g)}>
                  {tr("Remove")}
                </Button>
              </SetRow>
            </div>
          )}
        </div>
      ))}
      {data && (
        <div className="mrow set-row tds-add">
          <I.plus />
          <Input value={adding} onChange={(e) => setAdding(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder={tr("New group")} aria-label={tr("New group")} />
          {adding.trim() && (
            <Button size="sm" variant="primary" onClick={add}>
              {tr("Add")}
            </Button>
          )}
        </div>
      )}
    </SetGroup>
  );
}

// ---------- Settings › To-dos › Import to-dos ----------

export function TodoImportPage({ flash }: { flash: Flash }) {
  const tr = useT();
  const [status, setStatus] = useState<ImportStatus | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const load = () => void api.importStatus().then(setStatus, (e: Error) => flash(e.message));
  useEffect(load, []);
  const ran = () => (load(), reloadTodos());
  const one = SOURCES.find((s) => s.id === source);
  if (one)
    return (
      <>
        <Button variant="ghost" size="sm" className="tds-back" onClick={() => setSource(null)}>
          {tr("‹ Import to-dos")}
        </Button>
        <SetTitle title={one.label} icon={<span className="tds-title-logo">{one.logo}</span>} />
        {one.id === "linear" && <LinearImport onDone={ran} flash={flash} />}
        {one.id === "github" && <GithubImport onDone={ran} flash={flash} />}
        {one.id === "csv" && <CsvImport onDone={ran} flash={flash} />}
        <LastRuns runs={status?.[one.id].runs ?? []} from={one.label} />
      </>
    );
  return (
    <>
      <SetTitle title={tr("Import to-dos")} info={tr("The open ones come over into shared groups. Run it again any time: it adds the new ones and closes what was closed there.")} />
      <SetGroup>
        {SOURCES.map((s) => (
          <SetRow
            key={s.id}
            label={
              <span className="tds-src-name">
                <span className="tds-logo">{s.logo}</span>
                {tr(s.label)}
              </span>
            }
            status={status ? stateLine(tr, status[s.id], s.about) : tr(s.about)}
          >
            <Button variant="outline" size="sm" onClick={() => setSource(s.id)} tip={tr(s.label)}>
              {tr("Open ›")}
            </Button>
          </SetRow>
        ))}
      </SetGroup>
    </>
  );
}

function LastRuns({ runs, from }: { runs: Run[]; from: string }) {
  const tr = useT();
  if (!runs.length) return null;
  return (
    <SetGroup title={tr("Last runs")}>
      {runs.map((r) => (
        <SetRow key={r.at} label={agoText(r.at, Date.now(), { date: true })} status={r.what.length ? r.what.join(", ") : undefined}>
          <span className="tds-run" title={importText(tr, from, r)}>
            {runLine(tr, r)}
          </span>
        </SetRow>
      ))}
    </SetGroup>
  );
}

/** A list to tick (teams, repositories) as rows, with All / None in the box's head and a filter once it is long. */
function Picks({ title, placeholder, things, items, picked, setPicked, render }: {
  title: string;
  placeholder: string;
  things: string;
  items: { id: string; name: string }[];
  picked: Set<string>;
  setPicked: (s: Set<string>) => void;
  render: (id: string, title: ReactNode) => ReactNode;
}) {
  const tr = useT();
  const search = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const shown = filterBy(items, q, ({ name, id }) => [name, id]);
  const shownIds = new Set(shown.map(({ id }) => id));
  const toggle = (id: string) => {
    const n = new Set(picked);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setPicked(n);
  };
  return (
    <SetGroup
      title={title}
      actions={
        <>
          <Button size="sm" variant="ghost" onClick={() => setPicked(new Set([...picked, ...shownIds]))}>{tr("All")}</Button>
          <Button size="sm" variant="ghost" onClick={() => setPicked(new Set([...picked].filter((p) => !shownIds.has(p))))}>{tr("None")}</Button>
        </>
      }
    >
      {items.length > 8 && (
        <div className="mrow set-row tds-filter">
          <SearchField ref={search} size="sm" value={q} onChange={setQ} placeholder={placeholder} />
        </div>
      )}
      <div className="tds-picks">
        {!shown.length && <SearchEmpty query={q} things={things} onClear={() => {
          setQ("");
          search.current?.focus();
        }} />}
        {shown.map(({ id, name }) => (
          <Label key={id} htmlFor={`tds-pick-${id}`} className="mrow set-row tds-pick">
            <Checkbox id={`tds-pick-${id}`} checked={picked.has(id)} onCheckedChange={() => toggle(id)} />
            <span className="set-label">{render(id, <Highlight text={name} query={q} />)}</span>
          </Label>
        ))}
      </div>
    </SetGroup>
  );
}

/** The one action of a source's page, right under its box. */
function Go({ children }: { children: ReactNode }) {
  return <div className="tds-go">{children}</div>;
}

function LinearImport({ onDone, flash }: { onDone: () => void; flash: Flash }) {
  const tr = useT();
  const [teams, setTeams] = useState<{ key: string; name: string }[] | null>(null);
  const [own, setOwn] = useState(true);
  const [problem, setProblem] = useState<{ text: string; needsKey: boolean } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => {
    setProblem(null);
    api.linearTeams().then(
      (r) => (setTeams(r.teams), setOwn(r.own), setPicked(new Set(r.teams.map((t) => t.key)))),
      (e: Error) => setProblem({ text: e.message, needsKey: /No Linear key/.test(e.message) }),
    );
  };
  useEffect(load, []);
  const saveKey = () => {
    if (!key.trim()) return;
    setBusy(true);
    // i18n-ignore: the key's title in the vault
    api.secretSet("LINEAR_API_KEY", key.trim(), { title: "Linear API key" }).then(
      () => (setBusy(false), setKey(""), load()),
      (e: Error) => (setBusy(false), flash(e.message)),
    );
  };
  const run = () => {
    setBusy(true);
    api.importLinear([...picked]).then(
      (r) => (setBusy(false), flash(importText(tr, "Linear", r)), onDone()),
      (e: Error) => (setBusy(false), flash(e.message)),
    );
  };
  if (problem?.needsKey)
    return (
      <SetGroup title={tr("Your Linear key")} foot={tr("Make one in Linear under Settings › Account › Security & access › Personal API keys. It goes into your Keys as LINEAR_API_KEY.")}>
        <SetRow label={tr("Linear API key")}>
          <span className="tds-key">
            {/* i18n-ignore: the start of a Linear key */}
            <Input type="password" value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveKey()} placeholder="lin_api_…" aria-label={tr("Linear API key")} autoComplete="off" />
            <Button variant="primary" size="sm" busy={busy} disabled={!key.trim()} onClick={saveKey}>
              {tr("Save key")}
            </Button>
          </span>
        </SetRow>
      </SetGroup>
    );
  if (problem) return <Empty size="sm" center boxed>{problem.text}</Empty>;
  if (!teams) return <SkeletonRows rows={3} meta={false} label={tr("Asking Linear for your teams…")} className="set-skel" />;
  if (!teams.length) return <Empty size="sm" center boxed>{tr("This Linear key sees no teams.")}</Empty>;
  return (
    <>
      <Picks
        title={tr("Teams")}
        placeholder={tr("Search teams")}
        things={tr("teams")}
        items={teams.map(({ key, name }) => ({ id: key, name }))}
        picked={picked}
        setPicked={setPicked}
        render={(k, name) => (
          <>
            {name} <span className="tds-meta">{k}</span>
          </>
        )}
      />
      {!own && <p className="tds-hint">{tr("With this server's Linear key (it reads the whole workspace). Your own key goes into your Keys as LINEAR_API_KEY.")}</p>}
      <Go>
        <Button variant="primary" busy={busy} disabled={!picked.size} onClick={run}>
          {busy ? tr("Importing from Linear…") : tr(picked.size === 1 ? "Import from {n} team" : "Import from {n} teams", { n: picked.size })}
        </Button>
      </Go>
    </>
  );
}

function GithubImport({ onDone, flash }: { onDone: () => void; flash: Flash }) {
  const tr = useT();
  const [repos, setRepos] = useState<{ name: string; private: boolean; open: number }[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.githubRepos().then(
      (r) => setRepos(r.repos),
      (e: Error) => setProblem(e.message),
    );
  }, []);
  const run = () => {
    setBusy(true);
    api.importGithub([...picked]).then(
      (r) => (setBusy(false), flash(importText(tr, "GitHub", r)), onDone()),
      (e: Error) => (setBusy(false), flash(e.message)),
    );
  };
  if (problem) return <Empty size="sm" center boxed>{problem}</Empty>;
  if (!repos) return <SkeletonRows rows={3} meta={false} label={tr("Asking GitHub for your repositories…")} className="set-skel" />;
  if (!repos.length) return <Empty size="sm" center boxed>{tr("Your GitHub login sees no repositories with issues.")}</Empty>;
  const by = new Map(repos.map((r) => [r.name, r]));
  return (
    <>
      <Picks
        title={tr("Repositories")}
        placeholder={tr("Search repositories")}
        things={tr("repositories")}
        items={repos.map(({ name }) => ({ id: name, name }))}
        picked={picked}
        setPicked={setPicked}
        render={(n, name) => (
          <>
            {name} {by.get(n)!.private && <span className="tds-meta">{tr("private")}</span>}
          </>
        )}
      />
      <p className="tds-hint">{tr("With your own GitHub login. Each repository becomes a group; pull requests stay out.")}</p>
      <Go>
        <Button variant="primary" busy={busy} disabled={!picked.size} onClick={run}>
          {busy ? tr("Importing from GitHub…") : tr(picked.size === 1 ? "Import from {n} repository" : "Import from {n} repositories", { n: picked.size })}
        </Button>
      </Go>
    </>
  );
}

/** The names of the fields the preview lists, in the order people read them. */
const FIELD_NAMES: [string, string][] = [
  ["title", "Title"],
  ["id", "Key"],
  ["status", "Status"],
  ["priority", "Priority"],
  ["assignee", "Who does it"],
  ["labels", "Labels"],
  ["due", "Due date"],
  ["group", "Group"],
  ["notes", "Notes"],
  ["completed", "Completed"],
];

function CsvImport({ onDone, flash }: { onDone: () => void; flash: Flash }) {
  const tr = useT();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [preview, setPreview] = useState<CsvPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const pick = (f: File | undefined) => {
    if (!f) return;
    if (f.size > 8 * 1024 * 1024) return flash(tr("The file is larger than 8 MB."));
    f.text().then((text) => {
      setFile({ name: f.name, text });
      setPreview(null);
      api.previewCsv(text, f.name).then(setPreview, (e: Error) => (setFile(null), flash(e.message)));
    });
  };
  const run = () => {
    if (!file) return;
    setBusy(true);
    api.importCsv(file.text, file.name).then(
      (r) => (setBusy(false), setFile(null), setPreview(null), flash(importText(tr, file.name, r)), onDone()),
      (e: Error) => (setBusy(false), flash(e.message)),
    );
  };
  return (
    <>
      <SetGroup foot={tr("An export of Jira, Asana, Trello, ClickUp, Notion, Linear or any table with a title column. Taskdesk finds the columns itself and shows them first.")}>
        <SetRow label={file ? file.name : tr("CSV file")} status={preview ? tr("{open} open of {rows} rows, into {groups}.", { open: preview.open, rows: preview.rows, groups: preview.groups.join(", ") || "—" }) : file ? tr("Reading the file…") : undefined}>
          <label className="tds-file">
            <input type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" onChange={(e) => (pick(e.target.files?.[0]), (e.target.value = ""))} />
            <span>{file ? tr("Other file") : tr("Choose a CSV file")}</span>
          </label>
        </SetRow>
      </SetGroup>
      {preview &&
        (preview.columns.title ? (
          <>
            <SetGroup title={tr("Columns")}>
              {FIELD_NAMES.filter(([f]) => preview.columns[f as keyof CsvPreview["columns"]]).map(([f, n]) => (
                <SetRow key={f} label={tr(n)}>
                  <span className="tds-col">{preview.columns[f as keyof CsvPreview["columns"]]}</span>
                </SetRow>
              ))}
            </SetGroup>
            {preview.sample.length > 0 && (
              <SetGroup title={tr("First rows")}>
                {preview.sample.map((s, i) => (
                  <SetRow key={i} label={<>{s.key && <span className="tds-meta">{s.key} </span>}{s.text}</>}>
                    <span className="tds-meta">{tr(STATUS_NAMES[s.status])}</span>
                  </SetRow>
                ))}
              </SetGroup>
            )}
            <Go>
              <Button variant="primary" busy={busy} disabled={!preview.open} onClick={run}>
                {busy ? tr("Importing…") : tr(preview.open === 1 ? "Import {n} to-do" : "Import {n} to-dos", { n: preview.open })}
              </Button>
            </Go>
          </>
        ) : (
          <Empty size="sm" center boxed>{tr("No title column found: the first row needs a header like Summary, Title, Name, Task name or Card name.")}</Empty>
        ))}
    </>
  );
}

