// The common services with one Connect button each (web/connectorCatalog.ts), on the Connectors page (⇧M on a
// shared server) and on Connectors per folder (⇧M on a Mac). The page decides what Connect does (`onConnect`): on a
// shared server a sign-in runs right there in a small window, and a key, an own OAuth app or an account goes to a
// Taskdesk task that does it for the person (`byAgent`); on a computer on its own a short task does every one.
// How it went shows under the service's own row (`rowNote`), with "Let an agent do it" when it failed.
import { useState, type ReactNode, type RefObject } from "react";
import { CATALOG, CATALOG_GROUPS, HOW_TEXT, connectedAs, entryOf, logoOf, type CatalogEntry, type CatalogGroup } from "./connectorCatalog.ts";
import { rankBy, terms } from "./search.ts";
import { I } from "./icons.tsx";
import { Button, Kbd, SearchField, SearchEmpty, Highlight } from "./ui.tsx";
import { Input } from "./components/ui/input.tsx";
import { useT } from "./i18n.ts";

/** A key the page asks for right after Connect (a connector that waits for its API key). */
export type KeyAsk = { entry: string; key: string; help?: string };
/** How a Connect went, right under its row (a line far above a long list looked like nothing happened). */
export type RowNote = { entry: string; ok: boolean; text: string; agent?: () => void };

/** The service's own logo on a white tile (dark marks stay visible in the dark theme); its first letter on its brand
 *  colour while the file is missing. */
function Logo({ e }: { e: CatalogEntry }) {
  const [broken, setBroken] = useState(false);
  if (broken)
    return (
      <span className="cc-logo" style={{ background: e.color }} aria-hidden="true">
        {e.title.replace(/^[^A-Za-z]*/, "").charAt(0).toUpperCase()}
      </span>
    );
  return (
    <span className="cc-logo img" aria-hidden="true">
      <img src={logoOf(e)} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} />
    </span>
  );
}

/** The logo of a connected connector by its name; a connector with no catalog entry (an own one) gets its first letter on grey. */
export function ConnectorLogo({ name, entry }: { name: string; entry?: CatalogEntry | null }) {
  const e = entry === undefined ? entryOf(name) : entry;
  if (e) return <Logo e={e} />;
  return (
    <span className="cc-logo plain" aria-hidden="true">
      {name.replace(/^[^A-Za-z]*/, "").charAt(0).toUpperCase() || "?"}
    </span>
  );
}

// English (the keys); translated where they show.
// i18n-ignore
const SHORT_HOW: Record<CatalogEntry["how"], string> = { login: "Sign-in", key: "API key", app: "Own app", account: "Account", none: "No sign-in" };
/** The same icons as the Connectors list's access column (web/Logins.tsx): a browser sign-in, a key, an account. */
const HOW_ICON: Record<CatalogEntry["how"], ReactNode> = { login: <I.globe />, key: <I.key />, app: <I.apps />, account: <I.account />, none: <I.ban /> };


/** The icon of each group's chip. */
const GROUP_ICON: Record<string, string> = { work: "message", tasks: "check", code: "code", cloud: "server", sales: "people", money: "tag", data: "gauge", design: "pencil", web: "globe", auto: "repeat" };

export function ConnectorCatalog({
  connected,
  busy,
  onConnect,
  keyAsk,
  onKey,
  onKeyCancel,
  onSearchAll,
  searchRef,
  rowNote,
}: {
  connected: string[];
  busy: string | null;
  onConnect: (e: CatalogEntry) => void;
  keyAsk?: KeyAsk | null;
  onKey?: (value: string) => void;
  onKeyCancel?: () => void;
  /** Search every connector (the kit's search), or add a pasted URL: the page's own search; without it the box only filters. */
  onSearchAll?: (q: string) => void;
  searchRef?: RefObject<HTMLInputElement | null>;
  rowNote?: RowNote | null;
}) {
  const tr = useT();
  const [q, setQ] = useState("");
  const [group, setGroup] = useState<"all" | "popular" | CatalogGroup>("all");
  const [value, setValue] = useState("");
  const query = terms(q).length > 0;
  const isUrl = /^https?:\/\//i.test(q.trim());
  const inGroup = (e: CatalogEntry) => group === "all" || (group === "popular" ? !!e.popular : e.group === group);
  const isOn = (e: CatalogEntry) => !!connectedAs(e, connected);
  // Only what is still to connect: a connected service has its own row above, with its logo.
  const open = CATALOG.filter((e) => !isOn(e));
  const shown = rankBy(open.filter(inGroup), q, (e) => [e.title, e.id, e.about, tr(e.about)]);
  const button = (e: CatalogEntry) => {
    return (
      <Button busy={busy === e.id} variant="primary" size="sm" className="cc-connect" disabled={!!busy} onClick={() => onConnect(e)} tip={tr(HOW_TEXT[e.how])}>
        {busy === e.id ? (e.how === "login" ? tr("Signing in…") : tr("Connecting…")) : tr("Connect")}
      </Button>
    );
  };
  const keyRow = (e: CatalogEntry) =>
    keyAsk?.entry === e.id && (
      <div className="cc-key">
        <span>
          {keyAsk.help ? tr(keyAsk.help) : tr("Paste the {name} API key.", { name: e.title })} {tr("It goes into your key store; it never shows again.")}
        </span>
        <span className="cc-key-row">
          <Input
            type="password"
            className="plain"
            autoFocus
            value={value}
            onChange={(ev) => setValue(ev.target.value)}
            onKeyDown={(ev) => ev.key === "Enter" && value && (ev.preventDefault(), onKey?.(value), setValue(""))}
            placeholder={keyAsk.key}
            autoComplete="off"
            aria-label={keyAsk.key}
          />
          <Button variant="ghost" size="sm" onClick={onKeyCancel}>
            {tr("Later")}
          </Button>
          <Button variant="primary" size="sm" disabled={!value} onClick={() => (onKey?.(value), setValue(""))} kbd="↵">
            {tr("Save")}
          </Button>
        </span>
      </div>
    );
  const row = (e: CatalogEntry) => (
    <div className="mrow" key={e.id}>
      <div className="mrow-main">
        <Logo e={e} />
        <span className="cc-text">
          <b>{e.title}</b>
          <span>{tr(e.about)}</span>
        </span>
        {/* How it signs in, as the Connectors list's access column shows it: an icon, the sentence in its tooltip. */}
        <span className="icol cc-how" data-tip={`${tr(SHORT_HOW[e.how])} · ${tr(HOW_TEXT[e.how])}`} role="img" aria-label={tr(SHORT_HOW[e.how])}>
          {HOW_ICON[e.how]}
        </span>
        {button(e)}
      </div>
      {keyRow(e)}
      {rowNote?.entry === e.id && (
        <div className={`cc-note ${rowNote.ok ? "ok" : "bad"}`} role="status">
          <span>{rowNote.text}</span>
          {rowNote.agent && (
            <Button size="sm" onClick={rowNote.agent} tip={tr("A Taskdesk chat connects it for you")}>
              {tr("Let an agent do it")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
  // One list: grouped while nothing narrows it, else one block of results.
  const blocks: [string, CatalogEntry[]][] =
    group === "all" && !query
      ? CATALOG_GROUPS.map((g) => [tr(g.title), shown.filter((e) => e.group === g.id)])
      : [[query ? tr("Results for “{q}”", { q: q.trim() }) : group === "popular" ? tr("Popular") : tr(CATALOG_GROUPS.find((g) => g.id === group)?.title ?? ""), shown]];
  const searchAll = () => q.trim() && onSearchAll?.(q.trim());

  return (
    <div className="cc cc-list">
      <div className="cc-head">
        <div className="mgroup-head">{tr("Connect a service")}</div>
      </div>
      <div className="cc-bar">
        <SearchField
          size="sm"
          className="cc-search"
          ref={searchRef}
          value={q}
          onChange={setQ}
          onKeyDown={(e) => {
            if (e.key === "Enter" && onSearchAll) (e.preventDefault(), searchAll());
          }}
          placeholder={onSearchAll ? tr("Search {n} services, or paste a connector URL", { n: open.length }) : tr("Search {n} services", { n: open.length })}
          label={tr("Search services")}
          shortcut="/"
        />
      </div>
      {/* The groups as one row of chips with icons (scrolls sideways when narrow): one click shows one group. */}
      <div className="cc-cats" role="toolbar" aria-label={tr("Group")}>
        {[
          { value: "all", label: tr("All"), icon: "tray", n: open.length },
          { value: "popular", label: tr("Popular"), icon: "star", n: open.filter((e) => e.popular).length },
          ...CATALOG_GROUPS.map((g) => ({ value: g.id, label: tr(g.title), icon: GROUP_ICON[g.id], n: open.filter((e) => e.group === g.id).length })),
        ].map((c) => {
          const Ico = I[c.icon as keyof typeof I] as () => ReactNode;
          return (
            <Button key={c.value} variant="ghost" size="sm" className={`cc-cat ${group === c.value ? "on" : ""}`} aria-pressed={group === c.value} onClick={() => setGroup(c.value as typeof group)}>
              <Ico />
              <span>{c.label}</span>
              <span className="cc-cat-n">{c.n}</span>
            </Button>
          );
        })}
      </div>
      {blocks
        .filter(([, l]) => l.length)
        .map(([title, l]) => (
          <div className="mgroup" key={title}>
            <div className="cc-group">
              {title} <span className="cc-n">{l.length}</span>
            </div>
            {l.map(row)}
          </div>
        ))}
      {query && !shown.length && <SearchEmpty query={q} things={tr("services")} onClear={() => setQ("")} />}
      {(query || isUrl) && onSearchAll && (
        <div className="cc-more">
          <Button size="sm" onClick={searchAll} kbd="↵">
            {isUrl ? tr("Add this URL") : tr("Search all connectors for “{q}”", { q: q.trim() })}
          </Button>
        </div>
      )}
    </div>
  );
}
