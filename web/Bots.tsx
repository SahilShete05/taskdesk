// Bots (docs/bots.md, server/bots.ts): tasks with a job instead of an end. The UI, like Devin's Bots:
// - BotsSide: the sidebar's Bots section, folded by default (one short row per Bot: face, name, a dot when it needs you).
// - BotsBoard: All Bots, one card per Bot in the main pane (G B), with the templates when there is none yet. By company, and
//   inside a company as a tree of teams and subteams (bot.unit), each with its count, what needs you and its spend.
// - BotTiles: channel activity for the inbox and messenger.
// - HireBot.tsx (⇧N): Hire a Bot, from a blank Bot or a template. BotSettings (⇧G on a Bot): name, face, job, budget, level and people.
import { expression } from "./botface.ts";
import { Fragment, useEffect, useRef, useState, type ReactNode, type ComponentProps } from "react";
import { inOverlay } from "./typing.ts";
import { t, useT, whenAt } from "./i18n.ts";
import { api, type BotStats, type Task } from "./api.ts";
import { record } from "./undo.ts";
import { I } from "./icons.tsx";
import { Avatar } from "./Team.tsx";
import { Badge, Button, Card, Chip, Count, Dot, Highlight, IconButton, InfoTip, SearchEmpty, SearchField, Select, SidebarRow } from "./ui.tsx";
import { matches, terms } from "./search.ts";
import { Input } from "./components/ui/input.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { Label } from "./components/ui/label.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./components/ui/collapsible.tsx";
import { Page } from "./Page.tsx";
import { FolderHead, MAX_FOLDER_DEPTH } from "./BotFolders.tsx";
import { botAlertOf, BotFace, FacePicker, faceText } from "./BotFace.tsx";
import { agoText } from "./ago.ts";
import { getMe, isMultiplayer, myId, personName } from "./team.ts";

// LEVELS, LEVEL_HINT, WAKES, NEEDS and TEMPLATES keep their English words (the Bot's own prompt reads them, botdir.ts); the UI translates them as it shows them (tr).
export const LEVELS = ["Observe only", "Draft & ask", "Act safely", "Full autonomy"] as const;
export const LEVEL_DESCRIPTIONS = [
  "Reads and reports findings. Never edits, sends, or runs changes.",
  "Prepares PRs, drafts, and plans, then asks you before applying or sending.",
  "Applies reversible changes automatically when checks pass. Asks before anything public or risky.",
  "Ships end-to-end within your standing rules and monthly budget.",
] as const;

export function levelIcon(level: number) {
  if (level === 0) return <I.search />;
  if (level === 1) return <I.pencil />;
  if (level === 2) return <I.shield />;
  return <I.sparkle />;
}
export const LEVEL_HINT = [
  "Looks and reports. Everything it wants to do is a card for you.",
  "Opens PRs and drafts. You merge and send.",
  "Merges its own PRs when CI is green. Deploys stay yours.",
  "Merges and deploys by itself. Messages to people stay cards.",
];
import { TEMPLATES, type BotTemplate } from "./bottemplates.ts";
export { AREAS, NEEDS, TEMPLATES, WAKES, type BotTemplate, type NeedId } from "./bottemplates.ts";

export const money = (n: number) => `$${n < 10 && n % 1 ? n.toFixed(2) : Math.round(n)}`;
/** "Personal" and "Other" are the app's own group names (kept in English as ids); a company name shows as typed. */
const groupName = (name: string) => (name === "Personal" || name === "Other" ? t(name) : name);

/** The org tree of a list of Bots: the ones without a team first, then the teams A-Z, each with its subteams. */
export type UnitNode = { name: string; path: string; bots: BotStats[]; kids: UnitNode[] };
export function unitTree(bots: BotStats[]): { loose: BotStats[]; teams: UnitNode[] } {
  const root: UnitNode = { name: "", path: "", bots: [], kids: [] };
  for (const b of bots) {
    let node = root;
    for (const part of unitParts(b.bot.unit)) {
      const path = node.path ? `${node.path} / ${part}` : part;
      let kid = node.kids.find((k) => k.path.toLowerCase() === path.toLowerCase());
      if (!kid) node.kids.push((kid = { name: part, path, bots: [], kids: [] }));
      node = kid;
    }
    node.bots.push(b);
  }
  const sort = (n: UnitNode) => (n.kids.sort((a, b) => a.name.localeCompare(b.name)), n.kids.forEach(sort));
  sort(root);
  return { loose: root.bots, teams: root.kids };
}
const unitParts = (u?: string) => (u ?? "").split("/").map((x) => x.trim()).filter(Boolean);
/** Every Bot in a team and its subteams. */
const allIn = (n: UnitNode): BotStats[] => [...n.bots, ...n.kids.flatMap(allIn)];

/** The sidebar's rows of one group: the Bots without a team, then each team's under a small heading (subteams indented). */
function sideRows(bots: BotStats[]): { head?: { name: string; depth: number; path: string }; bot?: BotStats }[] {
  const { loose, teams } = unitTree(bots);
  const out: { head?: { name: string; depth: number; path: string }; bot?: BotStats }[] = loose.map((bot) => ({ bot }));
  const walk = (n: UnitNode, depth: number) => {
    out.push({ head: { name: n.name, depth, path: n.path } }, ...n.bots.map((bot) => ({ bot })));
    n.kids.forEach((k) => walk(k, depth + 1));
  };
  teams.forEach((t) => walk(t, 0));
  return out;
}

/** The sidebar's Bots by company (none when no Bot has one): the assistant in "Personal", companies A-Z, then "Other". */
function sideGroups(bots: BotStats[]): { name: string; bots: BotStats[] }[] {
  const plain = bots.filter((b) => !b.channel);
  const companies = companiesOf(plain);
  if (!companies.length && !plain.some((b) => isPersonal(b.bot.company))) return [{ name: "", bots }];
  return [
    { name: "Personal", bots: [...bots.filter((b) => !!b.channel), ...plain.filter((b) => isPersonal(b.bot.company))] }, // i18n-ignore: an id, shown with groupName()
    ...companies.map((c) => ({ name: c, bots: plain.filter((b) => b.bot.company?.trim() === c) })),
    { name: "Other", bots: plain.filter((b) => !b.bot.company?.trim()) }, // i18n-ignore: an id, shown with groupName()
  ].filter((g) => g.bots.length);
}

/** Which company groups are folded, remembered on this device (`prefix` + group name; the sidebar and All Bots each keep their own). */
function useGroupFold(prefix: string): [(name: string) => boolean, (name: string) => void] {
  const [shut, setShut] = useState<Record<string, boolean>>(() => {
    const out: Record<string, boolean> = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith(prefix)) out[k.slice(prefix.length)] = localStorage.getItem(k) === "1";
      }
    } catch {
      /* private mode */
    }
    return out;
  });
  const toggle = (name: string) => {
    const next = !shut[name];
    setShut({ ...shut, [name]: next });
    try {
      if (next) localStorage.setItem(prefix + name, "1");
      else localStorage.removeItem(prefix + name);
    } catch {
      /* private mode: this session only */
    }
  };
  return [(name) => !!shut[name], toggle];
}

/** The personal assistant on All Bots: a row like every Bot's. A click opens its chat (it is a Bot whose chat is
 *  also in WhatsApp); the gear opens WhatsApp's settings (⇧H). */
function AssistantCard({ b, onOpen, onSettings, query }: { b: BotStats; onOpen: () => void; onSettings: () => void; query: string }) {
  const tr = useT();
  const wa = b.wa;
  return (
    <BotLine
      b={b}
      query={query}
      sub={tr("In WhatsApp · {state}", { state: wa?.linked ? (wa.state === "connected" ? tr("connected") : wa.state) : tr("not linked") })}
      pill={b.stuck ? <Badge tone="bad" className="bot-pill">{tr("Not linked")}</Badge> : b.working ? <Badge tone="ok" className="bot-pill">{tr("Working")}</Badge> : null}
      gear={tr("WhatsApp settings · ⇧H")}
      onOpen={onOpen}
      onSettings={onSettings}
    />
  );
}

/** The Inbox manager on All Bots (server/inboxmanager.ts): a click opens its chat (its rounds' reasoning), the gear
 *  Inbox › Channels and style, where it is turned on and off. */
function ManagerCard({ b, onOpen, onSettings, query }: { b: BotStats; onOpen: () => void; onSettings: () => void; query: string }) {
  const tr = useT();
  const ib = b.ib;
  return (
    <BotLine
      b={b}
      query={query}
      sub={tr("In your Inbox · {n} waiting", { n: ib?.waiting ?? 0 })}
      pill={b.stuck ? <Badge tone="bad" className="bot-pill">{tr("Stuck")}</Badge> : b.working ? <Badge tone="ok" className="bot-pill">{tr("Working")}</Badge> : null}
      gear={tr("Inbox › Channels and style")}
      onOpen={onOpen}
      onSettings={onSettings}
    />
  );
}

/** Each Bot has one chat button and one settings button. */
function BotLine({ b, sub, pill, gear, onOpen, onSettings, query }: { b: BotStats; sub?: string; pill: ReactNode; gear: string; onOpen: () => void; onSettings: () => void; query: string }) {
  return (
    <div className={`bot-line${b.needsYou ? " needs" : ""}`}>
      <Button variant="ghost" className="bot-line-open" onClick={onOpen}>
        <span className="bot-face"><BotFace state={expression(b)} alert={botAlertOf(b)} face={b.bot.face} /></span>
        <span className="bot-line-name">
          <b><Highlight text={b.bot.name} query={query} /></b>
          {sub && <span className="bot-sub">{sub}</span>}
        </span>
        {pill}
      </Button>
      <IconButton size="sm" label={gear} onClick={onSettings}>
        <I.gear />
      </IconButton>
    </div>
  );
}

/** All Bots: one card per Bot; with none yet, the templates to start from. */
/** The folder actions of the Bots page's headings (the sidebar's, web/BotFolders.tsx); paths "Project / Sub". */
export type BotFolderActions = { folders: string[]; add: (parent: string, name: string) => void; rename: (path: string, name: string) => void; remove: (path: string) => void };
export function BotsBoard({ bots: all, archived = [], now, onOpen, onHire, onSettings, onAssistant, onManager, folderActions }: { bots: BotStats[]; archived?: Task[]; now: number; onOpen: (id: string) => void; onHire: (t?: BotTemplate) => void; onSettings: (id: string) => void; onAssistant: () => void; onManager?: () => void; folderActions?: BotFolderActions }) {
  const tr = useT();
  const bots = all.filter((b) => !b.channel);
  const pa = all.find((b) => b.channel === "whatsapp");
  const im = all.find((b) => b.channel === "inbox");
  const search = useRef<HTMLInputElement>(null);
  const [botQuery, setBotQuery] = useState("");
  const searching = terms(botQuery).length > 0;
  const showAssistant = pa && matches([pa.bot.name, pa.bot.job, pa.bot.metric?.text, "WhatsApp"], botQuery);
  const showManager = im && matches([im.bot.name, im.bot.job, im.bot.metric?.text, tr("Inbox")], botQuery);
  // Taskdesk's fixed Bots (the assistant, the Inbox manager) lead the Personal group.
  const fixed = (showAssistant || showManager) && (
    <>
      {showAssistant && <AssistantCard b={pa} onOpen={() => onOpen(pa.id)} onSettings={onAssistant} query={botQuery} />}
      {showManager && <ManagerCard b={im} onOpen={() => onOpen(im.id)} onSettings={() => onManager?.()} query={botQuery} />}
    </>
  );
  const fixedCount = Number(!!showAssistant) + Number(!!showManager);
  const spent = bots.reduce((n, b) => n + b.spent, 0);
  const budget = bots.reduce((n, b) => n + b.budget, 0);
  const shipped = bots.reduce((n, b) => n + b.shipped, 0);
  const card = (b: BotStats) => (
    <BotLine
      key={b.id}
      b={b}
      query={botQuery}
      pill={b.stuck ? <Badge tone="bad" className="bot-pill">{tr("Stuck")}</Badge> : b.needsYou ? <Badge tone="now" className="bot-pill">{tr("Needs you")}</Badge> : b.working ? <Badge tone="ok" className="bot-pill">{tr("Working")}</Badge> : null}
      gear={tr("Settings of {name}", { name: b.bot.name })}
      onOpen={() => onOpen(b.id)}
      onSettings={() => onSettings(b.id)}
    />
  );
  const [groupShut, toggleGroup] = useGroupFold("bots:gfold:");
  const [botGroup, setBotGroup] = useState<string>("all");
  const [botState, setBotState] = useState<"all" | "needs" | "working">("all");
  const allCompanies = companiesOf(bots);
  const allPersonal = bots.filter((b) => isPersonal(b.bot.company));
  const groupOptions: string[] = [
    ...(pa || im || allPersonal.length ? ["Personal"] : []),
    ...allCompanies,
    ...(bots.some((b) => !b.bot.company?.trim()) ? ["Other"] : []),
  ];
  const matchBot = (b: BotStats) => {
    if (botState === "needs" && !(b.needsYou || b.stuck)) return false;
    if (botState === "working" && !b.working) return false;
    if (botGroup !== "all") {
      const g = isPersonal(b.bot.company) ? "Personal" : b.bot.company?.trim() || "Other";
      if (g !== botGroup) return false;
    }
    if (searching && !matches([b.bot.name, b.bot.job, b.bot.company, b.bot.unit, b.bot.metric?.text], botQuery)) return false;
    return true;
  };
  const shownBots = bots.filter(matchBot);
  const shownArchived = archived.filter((t) => {
    if (botState !== "all") return false;
    if (botGroup !== "all") {
      const g = isPersonal(t.bot?.company) ? "Personal" : t.bot?.company?.trim() || "Other";
      if (g !== botGroup) return false;
    }
    if (searching && !matches([t.bot?.name, t.bot?.job, t.bot?.company, t.bot?.unit, t.title], botQuery)) return false;
    return true;
  });
  const showFixed = !!fixed && botState === "all" && (botGroup === "all" || botGroup === "Personal");
  const filtered = searching || botGroup !== "all" || botState !== "all";
  // Grouped by company (bot.company) when any Bot has one: companies A-Z, then the rest; the assistant in "Personal".
  const companies = companiesOf(shownBots);
  const personal = shownBots.filter((b) => isPersonal(b.bot.company));
  const groups: { name: string; bots: BotStats[]; pa?: boolean }[] = companies.length || personal.length
    ? [
        ...(showFixed || personal.length ? [{ name: "Personal", bots: personal, pa: showFixed }] : []), // i18n-ignore: an id, shown with groupName()
        ...companies.map((c) => ({ name: c, bots: shownBots.filter((b) => b.bot.company?.trim() === c) })),
        ...(shownBots.some((b) => !b.bot.company?.trim()) ? [{ name: "Other", bots: shownBots.filter((b) => !b.bot.company?.trim()) }] : []), // i18n-ignore: an id, shown with groupName()
      ]
    : showFixed || shownBots.length
      ? [{ name: "", bots: shownBots, pa: showFixed }]
      : [];
  const anyNeeds = bots.some((b) => b.needsYou || b.stuck);
  const anyWorking = bots.some((b) => b.working);
  return (
    <section className="bots-board" data-testid="bots-board">
      <header className="bots-board-head">
        <h1>{tr("Manage Bots")}</h1>
        {bots.length > 0 && (
          <span className="bots-sum">
            {budget > 0 ? tr("{spent} of {budget} spent this month", { spent: money(spent), budget: money(budget) }) : tr("{spent} spent this month", { spent: money(spent) })} · {tr(shipped === 1 ? "{n} PR shipped" : "{n} PRs shipped", { n: shipped })}
          </span>
        )}
        <Button variant="primary" onClick={() => onHire()} tip={tr("Hire a Bot · ⇧N")} kbd="⇧N">
          <I.plus /> {tr("Hire a Bot")}</Button>
      </header>
      {(bots.length > 0 || archived.length > 0) && (
        <div className="bots-filter-bar">
          <SearchField
            ref={search}
            size="sm"
            className="bots-filter-search"
            value={botQuery}
            onChange={setBotQuery}
            placeholder={tr("Search Bots")}
            shortcut="/"
          />
          <div className="bots-filter-chips" role="group" aria-label={tr("Filter Bots")}>
            {groupOptions.length > 1 && (
              <>
                <Chip on={botGroup === "all"} onClick={() => setBotGroup("all")}>
                  {tr("All")}
                </Chip>
                {groupOptions.map((g) => (
                  <Chip key={g} on={botGroup === g} onClick={() => setBotGroup(botGroup === g ? "all" : g)}>
                    {groupName(g)}
                  </Chip>
                ))}
              </>
            )}
            {anyNeeds && (
              <Chip on={botState === "needs"} onClick={() => setBotState(botState === "needs" ? "all" : "needs")}>
                {tr("Needs you")}
              </Chip>
            )}
            {anyWorking && (
              <Chip on={botState === "working"} onClick={() => setBotState(botState === "working" ? "all" : "working")}>
                {tr("Working")}
              </Chip>
            )}
          </div>
        </div>
      )}
      {bots.length === 0 ? (
        <>
          {fixed && <div className="bots-list">{fixed}</div>}
          <p className="bots-intro">
            {tr("A teammate with a standing job. Popular ones to start with:")}
            <InfoTip>
              {tr("A Bot is a teammate with a job, not a chat with an end. It wakes up on its own, does the work, keeps its own notes, and asks you only when it must. Each one has a level of trust and, when its job costs money, a monthly budget for company spend.")}
            </InfoTip>
          </p>
          <div className="bots-grid">
            {TEMPLATES.filter((t) => t.popular).map((t) => (
              <Card key={t.id} className="bot-card tpl" onClick={() => onHire(t)}>
                <span className="bot-card-top">
                  <span className="bot-face big"><BotFace face={t.face} /></span>
                  <span className="bot-card-title">
                    <b>{tr(t.name)}</b>
                    <span className="bot-sub">{tr(LEVELS[t.level])} · {tr(t.wake)}{t.budget ? ` · ${tr("${n}/month", { n: t.budget })}` : ""}</span>
                  </span>
                </span>
                <span className="bot-job">{tr(t.tagline)}</span>
              </Card>
            ))}
          </div>
          <Button size="sm" onClick={() => onHire()} tip={tr("Hire a Bot · ⇧N")}>{tr("All templates, or describe your own")}</Button>
        </>
      ) : groups.length === 0 && shownArchived.length === 0 && filtered ? (
        searching && botGroup === "all" && botState === "all" ? (
          <SearchEmpty things={tr("Bots")} query={botQuery} onClear={() => { setBotQuery(""); search.current?.focus(); }} />
        ) : (
          <div className="bots-filter-empty">
            <span>{tr("No Bots match this filter.")}</span>
            <Button size="sm" variant="ghost" onClick={() => { setBotQuery(""); setBotGroup("all"); setBotState("all"); }}>
              {tr("Clear filter")}
            </Button>
          </div>
        )
      ) : (
        <>
          {groups.map((g) => (
            <div key={g.name} className="bots-group">
              {groups.length > 1 && g.name !== "Other" &&
                (() => {
                  const head = (
                    <button type="button" onClick={() => toggleGroup(g.name)} aria-expanded={!groupShut(g.name)}>
                      <span className={`chev${groupShut(g.name) ? "" : " down"}`}>
                        <I.chevron />
                      </span>
                      <span className="bots-folder-icon"><I.folder /></span>
                      {groupName(g.name)} <span>{g.bots.length + (g.pa ? fixedCount : 0)}</span>
                    </button>
                  );
                  return folderActions && g.name && g.name !== "Other" ? (
                    <FolderHead
                      path={g.name}
                      className="bots-group-head"
                      canAdd
                      onAddStart={() => groupShut(g.name) && toggleGroup(g.name)}
                      onAdd={(name) => folderActions.add(g.name, name)}
                      onRename={(name) => folderActions.rename(g.name, name)}
                      onDelete={() => folderActions.remove(g.name)}
                    >
                      {head}
                    </FolderHead>
                  ) : (
                    <h2 className="bots-group-head">{head}</h2>
                  );
                })()}
              {!(groups.length > 1 && g.name !== "Other" && groupShut(g.name)) && <Org group={g.name} bots={g.bots} card={card} lead={g.pa && fixed} folderActions={g.name && g.name !== "Other" ? folderActions : undefined} />}
            </div>
          ))}
        </>
      )}
      <ArchivedBots bots={shownArchived} now={now} onOpen={onOpen} />
    </section>
  );
}

/** All Bots' last section: the archived Bots (botlist.ts), folded by default; a click opens one (Unarchive is in its chat). */
function ArchivedBots({ bots, now, onOpen }: { bots: Task[]; now: number; onOpen: (id: string) => void }) {
  const tr = useT();
  const [isOpen, toggle] = useGroupFold("bots:archived:");
  if (!bots.length) return null;
  const open = isOpen("open");
  return (
    <div className="bots-group" data-testid="bots-archived">
      <h2 className="bots-group-head">
        <button type="button" onClick={() => toggle("open")} aria-expanded={open}>
          <span className={`chev${open ? " down" : ""}`}>
            <I.chevron />
          </span>
          {tr("Ended Bots")} <span>{bots.length}</span>
        </button>
      </h2>
      {open && (
        <div className="bots-list">
          {bots.map((b) => (
            <div key={b.id} className="bot-line">
              <Button variant="ghost" className="bot-line-open" onClick={() => onOpen(b.id)}>
                <span className="bot-face"><BotFace face={b.bot!.face} /></span>
                <span className="bot-line-name"><b>{b.bot!.name}</b></span>
                <span className="bot-sub">{agoText(b.archivedAt ?? b.updatedAt, now)}</span>
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The Bots of one company on All Bots: the ones without a team in one list, then a block per team (subteams inside,
 *  indented), each with its heading: name, Bots, what needs you or is stuck, spend this month. A click on the heading
 *  folds the team (remembered on this device). */
function Org({ group, bots, card, lead, folderActions }: { group: string; bots: BotStats[]; card: (b: BotStats) => ReactNode; lead?: ReactNode; folderActions?: BotFolderActions }) {
  const tr = useT();
  const { loose, teams } = unitTree(bots);
  // A new subfolder shows before a Bot is in it (kept on this device, like the sidebar's).
  for (const f of folderActions?.folders ?? []) {
    if (!f.startsWith(`${group} / `)) continue;
    let kids = teams;
    let path = "";
    for (const part of unitParts(f.slice(group.length + 3))) {
      path = path ? `${path} / ${part}` : part;
      let kid = kids.find((k) => k.path.toLowerCase() === path.toLowerCase());
      if (!kid) kids.push((kid = { name: part, path, bots: [], kids: [] }));
      kids = kid.kids;
    }
  }
  const key = (path: string) => `bots:fold:${group}:${path.toLowerCase()}`;
  const [folded, setFolded] = useState<Record<string, boolean>>(() => {
    const out: Record<string, boolean> = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith(`bots:fold:${group}:`)) out[k] = localStorage.getItem(k) === "1";
      }
    } catch {
      /* private mode */
    }
    return out;
  });
  const fold = (path: string) => {
    const k = key(path);
    const next = !folded[k];
    setFolded({ ...folded, [k]: next });
    try {
      if (next) localStorage.setItem(k, "1");
      else localStorage.removeItem(k);
    } catch {
      /* private mode: this session only */
    }
  };
  const team = (n: UnitNode, depth: number): ReactNode => {
    const all = allIn(n);
    const needs = all.filter((b) => b.needsYou).length;
    const stuck = all.filter((b) => b.stuck).length;
    const spent = all.reduce((x, b) => x + b.spent, 0);
    const budget = all.reduce((x, b) => x + b.budget, 0);
    const shut = !!folded[key(n.path)];
    return (
      <div key={n.path} className={`bots-unit${depth ? " sub" : ""}`}>
        {(() => {
          const head = (
        <button type="button" className="bots-unit-head" onClick={() => fold(n.path)} aria-expanded={!shut} title={n.path.split(" / ").join(" › ")}>
          <span className={`chev${shut ? "" : " down"}`}>
            <I.chevron />
          </span>
          <span className="bots-folder-icon"><I.folder /></span>
          <b>{n.name}</b>
          <span className="bots-unit-n">
            {tr(all.length === 1 ? "{n} Bot" : "{n} Bots", { n: all.length })}
            {n.kids.length > 0 && ` · ${tr(n.kids.length === 1 ? "{n} subteam" : "{n} subteams", { n: n.kids.length })}`}
          </span>
          {stuck > 0 && <Badge tone="bad" className="bot-pill">{tr("{n} stuck", { n: stuck })}</Badge>}
          {needs > 0 && <Badge tone="now" className="bot-pill">{tr(needs === 1 ? "{n} needs you" : "{n} need you", { n: needs })}</Badge>}
          <span className="bots-unit-money">{budget > 0 ? `${money(spent)} / ${money(budget)}` : spent > 0 ? tr("{money} this month", { money: money(spent) }) : ""}</span>
        </button>
          );
          const full = `${group} / ${n.path}`;
          return folderActions ? (
            <FolderHead
              path={full}
              className="bots-unit-headrow"
              canAdd={depth + 1 < MAX_FOLDER_DEPTH}
              onAddStart={() => shut && fold(n.path)}
              onAdd={(name) => folderActions.add(full, name)}
              onRename={(name) => folderActions.rename(full, name)}
              onDelete={() => folderActions.remove(full)}
            >
              {head}
            </FolderHead>
          ) : (
            head
          );
        })()}
        {!shut && (
          <>
            {n.bots.length > 0 && <div className="bots-list">{n.bots.map(card)}</div>}
            {n.kids.map((k) => team(k, depth + 1))}
          </>
        )}
      </div>
    );
  };
  return (
    <>
      {(lead || loose.length > 0) && (
        <div className="bots-list">
          {lead}
          {loose.map(card)}
        </div>
      )}
      {teams.map((t) => team(t, 0))}
    </>
  );
}

/** The stat tiles on top of a Bot's chat. */
export function BotTiles({ b, now, onSettings }: { b: BotStats; now: number; onSettings: () => void }) {
  const tr = useT();
  const tile = (k: string, v: ReactNode, sub: ReactNode, extra?: ReactNode) => (
    <div className="bot-tile">
      <span className="bot-tile-k">{k}</span>
      <span className="bot-tile-v">{v}</span>
      <span className="bot-tile-s">{sub}</span>
      {extra}
    </div>
  );
  const ib = b.ib;
  if (b.channel === "inbox" && ib) {
    return (
      <div className="bot-tiles" data-testid="bot-tiles">
        {tile(tr("Inbox manager"), <span className={b.stuck ? "bad" : ""}>{!ib.on ? tr("Off") : b.working ? tr("Working now") : tr("On")}</span>, ib.waiting ? tr("{n} conversations wait for its next round", { n: ib.waiting }) : tr("nothing waits; it looks again after every sync"))}
        {tile(tr("Looked at · 7 days"), `${ib.looked}`, tr("{n} archived by your rules", { n: ib.archived }) + (ib.lastAt ? ` · ${tr("last {when}", { when: agoText(ib.lastAt, now) })}` : ""))}
        {tile(tr("Drafts ready"), `${ib.drafts}`, tr("{n} need you", { n: ib.needs }))}
        {tile(tr("AI use · this week"), money(b.aiCost), tr("information only"))}
        <IconButton size="sm" className="bot-tiles-gear" onClick={onSettings} label={tr("Inbox › Channels and style")} tip={tr("Inbox › Channels and style")}>
          <I.gear />
        </IconButton>
      </div>
    );
  }
  const wa = b.wa;
  if (b.channel === "whatsapp" && wa) {
    // Older servers send no `via`: the chat was WhatsApp only then.
    const via = wa.via ?? (wa.linked ? ["WhatsApp"] : []);
    const next = wa.routines.filter((r) => r.nextRunAt).sort((x, y) => x.nextRunAt! - y.nextRunAt!)[0];
    return (
      <div className="bot-tiles" data-testid="bot-tiles">
        {tile(
          via.length ? via.join(" · ") : tr("Messenger"),
          <span className={b.stuck ? "bad" : ""}>{!wa.linked ? tr("Not linked") : via.includes("WhatsApp") && wa.state !== "connected" ? wa.state : tr("Connected")}</span>,
          `${wa.number && via.includes("WhatsApp") ? `${wa.number} · ` : ""}${tr("this chat is also in {where}", { where: via.length ? via.join(` ${tr("and")} `) : tr("your messenger") })}`,
        )}
        {tile(tr("Messages · this week"), `${wa.fromYou + wa.fromAssistant}`, `${tr("{you} from you · {it} from it", { you: wa.fromYou, it: wa.fromAssistant })}${wa.lastAt ? ` · ${tr("last {when}", { when: agoText(wa.lastAt, now) })}` : ""}`)}
        {tile(tr("Routines"), `${wa.routines.length}`, next ? tr("next: {what} {when}", { what: next.what.slice(0, 40), when: whenAt(next.nextRunAt!, now) }) : tr("none scheduled"))}
        {tile(tr("AI use · this week"), money(b.aiCost), tr("information only"))}
        <IconButton size="sm" className="bot-tiles-gear" onClick={onSettings} label={tr("Messenger settings")} tip={via.includes("WhatsApp") || !via.length ? tr("WhatsApp settings · ⇧H") : tr("{name} settings", { name: via[0] })}>
          <I.gear />
        </IconButton>
      </div>
    );
  }
  return null;
}

/** Esc closes a Bot dialog (the app's own keys stay off while it is open). */
function useEsc(onClose: () => void) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !inOverlay(e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [onClose]);
}

/** Multiplayer: whose Bot it is. Picking someone on its team offers it to them on Save; it is theirs once they take
 *  it over (server/handover.ts): it then runs as their user with their accounts and logins, its cards, approvals and
 *  to-dos go to them, and the old owner leaves it. */
function Owner({ was, owner, setOwner, team }: { was: string; owner: string; setOwner: (o: string) => void; team: string[] }) {
  const tr = useT();
  const people = (getMe().people ?? []).filter((p) => p.id === was || team.includes(p.id));
  return (
    <div className="bot-team">
      <span className="bot-team-label">{tr("Owner")}</span>
      <Select value={owner} ariaLabel={tr("Owner")} withIcon onChange={setOwner} options={people.map((p) => ({ value: p.id, label: p.name, icon: <Avatar person={p.id} size={18} /> }))} />
      <span className="bot-hint">
        {owner !== was
          ? tr("Save offers it to {name}. Once {name} takes it over, it runs as {name} with their accounts and logins, its cards, approvals and to-dos go to them, and you leave it. Files in your home stay there.", { name: personName(owner) })
          : people.length > 1
            ? tr("To hand it over, pick someone on its team.")
            : tr("To hand it over, put the person on its team first.")}
      </span>
    </div>
  );
}

/** The person a Bot was offered to: take it over, or say no. */
function TakeOver({ task, flash, onClose }: { task: Task; flash: (m: string) => void; onClose: () => void }) {
  const tr = useT();
  const [busy, setBusy] = useState(false);
  const act = async (no: boolean) => {
    setBusy(true);
    try {
      const r = await api.takeBot(task.id, no);
      flash(no ? tr("Said no: it stays with {name}.", { name: personName(task.owner) }) : r.waits ? tr("{name} works right now: it is yours as soon as this turn ends.", { name: task.bot!.name }) : `${faceText(task.bot!.face)} ${tr("{name} is yours now.", { name: task.bot!.name })}`.trim());
      onClose();
    } catch (e) {
      flash((e as Error).message);
      setBusy(false);
    }
  };
  if (task.ownerOffer?.taken && task.ownerOffer.bot)
    return (
      <div className="bot-team">
        <span className="bot-team-label">{tr("You took it over")}</span>
        <span className="bot-hint">{tr("It works right now: it is yours as soon as this turn ends.")}</span>
        <div className="bot-chips">
          <Button size="sm" disabled={busy} onClick={() => void act(true)}>
            {tr("Undo")}
          </Button>
        </div>
      </div>
    );
  return (
    <div className="bot-team">
      <span className="bot-team-label">{tr("{name} hands this Bot over to you", { name: personName(task.owner) })}</span>
      <span className="bot-hint">{tr("It then runs as you, with your accounts and logins; its cards, approvals and to-dos come to you, and {name} leaves it. The open chats it started for {name} come along. Its routines pause: resume them after a look.", { name: personName(task.owner) })}</span>
      <div className="bot-chips">
        <Button variant="primary" size="sm" disabled={busy} onClick={() => void act(false)}>
          {tr("Take it over")}
        </Button>
        <Button size="sm" disabled={busy} onClick={() => void act(true)}>
          {tr("No")}
        </Button>
      </div>
    </div>
  );
}

/** Clean shadcn-style access & Needs you routing controls (no grey subtext paragraphs). */
export function AccessControls({
  owner,
  team,
  setTeam,
  manager,
  setManager,
  notify,
  setNotify,
  showRouting = true,
  onRemoveRouting,
}: {
  owner?: string;
  team: string[];
  setTeam: (t: string[]) => void;
  manager: string;
  setManager: (m: string) => void;
  notify: "manager" | "team";
  setNotify: (n: "manager" | "team") => void;
  showRouting?: boolean;
  onRemoveRouting?: () => void;
}) {
  const tr = useT();
  const multi = isMultiplayer();
  const people = getMe().people ?? [];
  const ownerId = owner || myId() || "";
  const others = people.filter((p) => p.id !== ownerId);
  const crew = [ownerId, ...team].filter((x, i, a): x is string => !!x && a.indexOf(x) === i);
  const flip = (id: string) => {
    const next = team.includes(id) ? team.filter((x) => x !== id) : [...team, id];
    setTeam(next);
    if (!next.length) setNotify("manager");
    if (!next.includes(manager) && manager !== ownerId) setManager(ownerId);
  };
  const routingValue = notify === "team" && team.length > 0 ? "__team__" : multi ? manager || ownerId : "__me__";
  const routingOptions = multi
    ? [
        ...crew.map((id) => ({
          value: id,
          label: tr("{name} (Needs you)", { name: personName(id) }),
          icon: <Avatar person={id} size={18} />,
        })),
        ...(team.length > 0 ? [{ value: "__team__", label: tr("Everyone with access") }] : []),
      ]
    : [{ value: "__me__", label: tr("You (Needs you)"), icon: <Avatar person={ownerId || "me"} size={18} /> }];
  return (
    <>
      {showRouting && (
        <div className="bot-field">
          <div className="bot-label-row">
            <Label>{tr("Questions go to")}</Label>
            <InfoTip>{tr("Chooses whose Needs you tab this Bot appears in when it asks a question or needs approval.")}</InfoTip>
            {onRemoveRouting && <IconButton label={tr("Remove assignment")} size="sm" onClick={onRemoveRouting}><I.close /></IconButton>}
          </div>
          <Select
            className="bot-select"
            withIcon
            value={routingValue}
            onChange={(v) => {
              if (v === "__team__") setNotify("team");
              else if (v !== "__me__") {
                setNotify("manager");
                setManager(v);
              }
            }}
            ariaLabel={tr("Questions go to")}
            options={routingOptions}
          />
        </div>
      )}
      {multi && others.length > 0 && (
        <div className="bot-field">
          <div className="bot-label-row">
            <Label>{tr("Who can see & message")}</Label>
            <InfoTip>{tr("People enabled here can open this Bot and write in its thread like a group chat. The owner always has access.")}</InfoTip>
          </div>
          <div className="bot-chips" role="group" aria-label={tr("Who can see & message")}>
            <Chip on disabled title={tr("The owner always has access")}>
              <Avatar person={ownerId} size={16} />
              {tr("{name} · Owner", { name: personName(ownerId) })}
            </Chip>
            {others.map((p) => (
              <Chip key={p.id} on={team.includes(p.id)} onClick={() => flip(p.id)}>
                <Avatar person={p.id} size={16} />
                {p.name}
              </Chip>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

export function Levels({ level, setLevel }: { level: number; setLevel: (l: 0 | 1 | 2 | 3) => void }) {
  const tr = useT();
  return (
    <div className="bot-field">
      <div className="bot-label-row">
        <Label>{tr("Permission level")}</Label>
        <InfoTip>{`${tr(LEVELS[level])}: ${tr(LEVEL_DESCRIPTIONS[level])}`}</InfoTip>
      </div>
      <Select
        className="bot-select"
        withIcon
        value={String(level)}
        onChange={(v) => setLevel(Number(v) as 0 | 1 | 2 | 3)}
        ariaLabel={tr("Permission level")}
        options={LEVELS.map((l, i) => ({ value: String(i), label: tr(l), icon: levelIcon(i) }))}
      />
    </div>
  );
}

/** The teams in use with every level above them ("Engineering" and "Engineering / Platform"), A-Z. */
export const unitsOf = (bots: { bot: { unit?: string } }[]) => {
  const out = new Set<string>();
  for (const b of bots) {
    const parts = unitParts(b.bot.unit);
    parts.forEach((_, i) => {
      const u = parts.slice(0, i + 1).join(" / ");
      if (![...out].some((x) => x.toLowerCase() === u.toLowerCase())) out.add(u);
    });
  }
  return [...out].sort((a, b) => a.localeCompare(b));
};
/** "Personal": the person's own matters; these Bots group with the assistant. */
const isPersonal = (c?: string) => c?.trim().toLowerCase() === "personal";
/** The companies in use, A-Z ("Personal" not counted: it has its own group). */
export const companiesOf = (bots: { bot: { company?: string } }[]) => [...new Set(bots.map((b) => b.bot.company?.trim()).filter((c): c is string => !!c && !isPersonal(c)))].sort((a, b) => a.localeCompare(b));


export function BotPermissions({
  owner, level, setLevel, budgetId, budget, setBudget, team, setTeam,
  manager, setManager, notify, setNotify, showRouting, setShowRouting,
}: ComponentProps<typeof Levels> & ComponentProps<typeof AccessControls> & {
  budgetId: string;
  budget?: number;
  setBudget: (value: number | undefined) => void;
  showRouting: boolean;
  setShowRouting: (show: boolean) => void;
}) {
  const tr = useT();
  return (
    <>
      <Levels level={level} setLevel={setLevel} />
      {budget !== undefined && (
        <div className="bot-field">
          <div className="bot-label-row">
            <Label htmlFor={budgetId}>{tr("Monthly budget")}</Label>
            <InfoTip>{tr("Real company spend a month (domains, mailboxes, tools). Not its AI use. Every payment still needs your OK on the phone.")}</InfoTip>
            <IconButton label={tr("Remove monthly budget")} size="sm" onClick={() => setBudget(undefined)}><I.close /></IconButton>
          </div>
          <span className="bot-money">
            $<Input id={budgetId} type="number" min={0} max={100000} step={5} value={budget} onChange={(e) => setBudget(Math.max(0, Math.min(100000, Number(e.target.value) || 0)))} />
          </span>
        </div>
      )}
      <AccessControls
        owner={owner}
        team={team}
        setTeam={setTeam}
        manager={manager}
        setManager={setManager}
        notify={notify}
        setNotify={setNotify}
        showRouting={showRouting}
        onRemoveRouting={() => {
          setShowRouting(false);
          setManager(owner ?? myId() ?? "");
          setNotify("manager");
        }}
      />
      {(budget === undefined || !showRouting) && (
        <div className="hire-perm-add">
          {budget === undefined && (
            <Button variant="outline" icon={<I.plus />} onClick={() => setBudget(0)}>{tr("Add monthly budget")}</Button>
          )}
          {!showRouting && (
            <Button variant="outline" icon={<I.plus />} onClick={() => setShowRouting(true)}>{tr("Add assignment")}</Button>
          )}
        </div>
      )}
    </>
  );
}

function BotSettingsForm({ task, onClose, flash }: { task: Task; onClose: () => void; flash: (m: string) => void }) {
  const tr = useT();
  const bot = task.bot!;
  const [face, setFace] = useState(bot.face);
  const [name, setName] = useState(bot.name);
  const [job, setJob] = useState(bot.job);
  const [budget, setBudget] = useState<number | undefined>(bot.budget || undefined);
  const [showRouting, setShowRouting] = useState(!!bot.manager || bot.notify === "team");
  const [level, setLevel] = useState<0 | 1 | 2 | 3>(bot.level);
  const [team, setTeam] = useState<string[]>(bot.team ?? []);
  const [owner, setOwner] = useState<string>(task.ownerOffer?.to ?? task.owner ?? "");
  const [manager, setManager] = useState<string>(bot.manager ?? task.owner ?? "");
  const [notify, setNotify] = useState<"manager" | "team">(bot.notify ?? "manager");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      // Another owner: an offer, theirs once they take it over. Back to the owner: the offer is taken back.
      const offer = isMultiplayer() && !!owner && owner !== (task.ownerOffer?.to ?? task.owner);
      const old = { face: bot.face, name: bot.name, job: bot.job, company: bot.company ?? "", unit: bot.unit ?? "", budget: bot.budget, level: bot.level, ...(isMultiplayer() ? { team: bot.team ?? [], manager: bot.manager ?? null, notify: bot.notify ?? "manager" } : {}) };
      record(tr("Changed the Bot {name}", { name: bot.name }), () => api.setBot(task.id, old));
      await api.setBot(task.id, { face, name: name.trim(), job: job.trim(), budget: budget ?? 0, level, ...(isMultiplayer() ? { team, manager: manager && manager !== task.owner && team.includes(manager) ? manager : null, notify } : {}), ...(offer ? { owner } : {}) });
      flash(`${faceText(face)} ${offer && owner !== task.owner ? tr("{name} is offered to {person}: theirs once they take it over.", { name: name.trim(), person: personName(owner) }) : tr("{name} saved.", { name: name.trim() })}`.trim());
      setBusy(false);
      onClose();
    } catch (e) {
      flash((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <form
      className="bot-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="bot-field">
        <Label htmlFor={`bot-name-${task.id}`}>{tr("Name")}</Label>
        <Input id={`bot-name-${task.id}`} required value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="bot-field">
        <Label htmlFor={`bot-job-${task.id}`}>{tr("Description")}</Label>
        <Textarea id={`bot-job-${task.id}`} rows={3} required value={job} onChange={(e) => setJob(e.target.value)} />
      </div>
      <Collapsible className="bot-settings-section">
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost" className="bot-section-toggle"><I.chevronDown /> <BotFace face={face} size={22} /> {tr("Avatar")}</Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="bot-settings-fields"><FacePicker face={face} onPick={setFace} /></CollapsibleContent>
      </Collapsible>
      <BotPermissions
        owner={task.owner}
        budgetId={`bot-budget-${task.id}`}
        level={level} setLevel={setLevel}
        budget={budget} setBudget={setBudget}
        team={team} setTeam={setTeam}
        manager={manager} setManager={setManager}
        notify={notify} setNotify={setNotify}
        showRouting={showRouting} setShowRouting={setShowRouting}
      />
      {isMultiplayer() && task.owner && task.ownerOffer?.to === myId() && <TakeOver task={task} flash={flash} onClose={onClose} />}
      {isMultiplayer() && task.owner && task.owner === myId() && (team.length > 0 || task.ownerOffer) && (
        <Collapsible className="bot-settings-section" defaultOpen={!!task.ownerOffer}>
          <CollapsibleTrigger asChild>
            <Button type="button" variant="ghost" className="bot-section-toggle"><I.chevronDown /> {tr("Ownership")}</Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="bot-settings-fields">
            <Owner was={task.owner} owner={owner} setOwner={setOwner} team={team} />
          </CollapsibleContent>
        </Collapsible>
      )}
      <div className="bot-actions">
        <Button variant="ghost" onClick={onClose} kbd="esc">{tr("Cancel")}</Button>
        <Button type="submit" variant="primary" disabled={busy || !name.trim() || !job.trim()} kbd="↵">
          {tr("Save")}
        </Button>
      </div>
    </form>
  );
}

/** One editor for the sidebar menu, details, Manage Bots and keyboard shortcut. */
export function BotSettings({ task, onClose, flash }: { task: Task; onClose: () => void; flash: (m: string) => void }) {
  useEsc(onClose);
  const tr = useT();
  return (
    <Page
      title={tr("Bot settings")}
      onBack={onClose}
      label={tr("Bot settings")}
      className="bot-page"
    >
      <div className="bot-dialog">
        <BotSettingsForm task={task} onClose={onClose} flash={flash} />
      </div>
    </Page>
  );
}
