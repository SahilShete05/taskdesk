import { PHONE_QUERY, useMedia } from "./useMedia.ts";
// Settings (⌘, · the gear in the sidebar · ⌘K "Settings"): every setting of Taskdesk on one screen, like the
// iPhone's Settings. Left the sections, right the open one. The heavy sections are the existing dialogs
// (accounts, connectors, Your Mac, places, iPhone pairing, Taskdesk Chrome), drawn inside <Embedded> so they keep
// their own state and calls; App passes them in `panes`. The small switches live here and call App's toggles.
import { ariaKeys, keyText } from "./keys.ts";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { t as tt, useT } from "./i18n.ts";
import { api, type ProfilePicture } from "./api.ts";
import { Avatar } from "./Team.tsx";
import { isMultiplayer, myId } from "./team.ts";
import { forgetLinkChoice, linkChoice, rememberLinkChoice, type LinkHow } from "./links.ts";
import { canNotify } from "./notify.ts";
import { ensureWebPush, stopWebPush, webPushPossible } from "./webpush.ts";
import { NOTIFY_KINDS, withKind } from "./notifykinds.ts";
import { I } from "./icons.tsx";
import { Embedded, keyAway } from "./surface.tsx";
import { catalogEntries, findRow, hitWhere, searchSettings, settingsRows, type SearchCtx } from "./settingssearch.ts";
import { Badge, Button, InfoTip, Segmented, Switch, Kbd, shortNote, SearchField, SearchEmpty, Highlight } from "./ui.tsx";
import { IconButton } from "./ui/parts.tsx";
import { isTyping } from "./typing.ts";
import { Input } from "./components/ui/input.tsx";
import { Label } from "./components/ui/label.tsx";

export type SettingsId =
  | "keybindings"
  | "accounts"
  | "providers"
  | "behavior"
  | "todos"
  | "todo-import"
  | "logins"
  | "passwords"
  | "secrets"
  | "connector-github"
  | "connectors"
  | "webhooks"
  | "folders"
  | "mac"
  | "import"
  | "places"
  | "usage"
  | "load"
  | "memory"
  | "voice"
  | "notifications"
  | "phone"
  | "network"
  | "whatsapp"
  | "telegram"
  | "slack"
  | "discord"
  | "email"
  | "chats"
  | "browser"
  | "browser-sites"
  | "home-ip"
  | "browser-signout"
  | "reports"
  | "care"
  | "profile"
  | "people"
  | "general"
  | "features"
  | "app";

/** A section in the list: its title, which group it sits in, a short state on the right, and its key if it has one. */
export type SettingsSection = {
  id: SettingsId;
  label: string;
  group: string;
  state?: string;
  warn?: boolean;
  keys?: string;
  /** A page inside another section (a messenger inside Personal assistant, Per folder inside Connectors): not in the list,
   *  its parent stays marked, and the page gets a back link to it. Search still finds its rows. */
  parent?: SettingsId;
};

/** Each section's tile in the list: its icon on a square, one tone for all (the look of the system settings on
 *  computers and phones). Few tones, all our own tokens: web/css/settings-apple.css. */
const ICON: Record<SettingsId, keyof typeof I> = {
  profile: "user",
  general: "gear",
  behavior: "sliders",
  todos: "check",
  "todo-import": "download",
  notifications: "bell",
  care: "heart",
  people: "people",
  features: "sparkle",
  app: "gear",
  keybindings: "keyboard",
  accounts: "sparkle",
  providers: "sparkle",
  usage: "gauge",
  load: "activeDot",
  memory: "pin",
  voice: "mic",
  chats: "message",
  whatsapp: "message",
  telegram: "message",
  slack: "message",
  discord: "message",
  email: "mailUnread",
  logins: "plug",
  connectors: "plug",
  folders: "folder",
  "connector-github": "github",
  passwords: "lock",
  secrets: "key",
  webhooks: "external",
  browser: "globe",
  "browser-sites": "globe",
  "home-ip": "home",
  "browser-signout": "lock",
  mac: "laptop",
  import: "download",
  phone: "phone",
  places: "server",
  network: "fork",
  reports: "bug",
};
/** A section's icon in a small tile in its group's colour (web/css/settings-apple.css, `data-group`). */
function Tile({ id, group }: { id: SettingsId; group?: string }) {
  const Ico = I[ICON[id] ?? "gear"] as () => ReactNode;
  return (
    <span className="set-tile" data-group={group?.toLowerCase()} aria-hidden="true">
      <Ico />
    </span>
  );
}

/** The person at the top of the list (the account card of the system settings): their name and first letter, or
 *  their picture on a shared server. A click opens Profile: name, picture, notifications and sound, all your own. */
/** NameField tells the card on top of the list that the name changed. */
const NAME_EVENT = "taskdesk-name";

function Who({ onOpen, sel }: { onOpen: () => void; sel: boolean }) {
  const tr = useT();
  const [name, setName] = useState("");
  useEffect(() => {
    api.settings().then((s) => setName(s.name || ""), () => {});
    const saved = (e: Event) => setName(String((e as CustomEvent).detail ?? ""));
    window.addEventListener(NAME_EVENT, saved);
    return () => window.removeEventListener(NAME_EVENT, saved);
  }, []);
  const me = isMultiplayer() ? myId() : null;
  // One row like the others: the person's picture (or first letter) in the icon's place.
  return (
    <Button variant="ghost" data-id="profile" className={`settings-item settings-me ${sel ? "sel" : ""}`} aria-current={sel ? "page" : undefined} onClick={onOpen} tip={name ? `${tr("Profile settings")} · ${name}` : tr("Profile settings")}>
      {me ? (
        <Avatar person={me} size={22} />
      ) : (
        <span className="settings-me-pic" aria-hidden="true">
          {name ? name.slice(0, 1).toUpperCase() : <I.user />}
        </span>
      )}
      <span className="settings-item-label">{tr("Profile settings")}</span>
    </Button>
  );
}

export function Settings({
  sections,
  section,
  onSection,
  onPreload,
  onClose,
  ctx,
  jump,
  beside = false,
  onBeside,
  children,
}: {
  sections: SettingsSection[];
  section: SettingsId;
  onSection: (id: SettingsId) => void;
  /** Prefetch a lazy Settings section chunk on hover/focus so opening it feels instant. */
  onPreload?: (id: SettingsId) => void;
  onClose: () => void;
  /** What this app is, for which rows the search may show. */
  ctx: SearchCtx;
  /** A row to show once its section is open (from ⌘K): the text to find on the page. */
  jump?: { find: string; at: number } | null;
  /** Shown beside the chat (the column right of it) instead of over the whole window. */
  beside?: boolean;
  /** Switch between beside the chat and full screen (⇧⌘,); missing where only one fits (no task open, a phone). */
  onBeside?: () => void;
  children: ReactNode;
}) {
  const tr = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  // Beside the chat, Settings' own keys (⌘F, /) count only while the person works in it: the chat keeps its own.
  const outside = keyAway;
  const navRef = useRef<HTMLElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const current = sections.find((s) => s.id === section) ?? sections[0];
  // A phone (full screen, under 700 px) works like a phone's own settings: the list of sections first, then one page
  // with a back button to the list. Beside the chat keeps its strip of sections above the page.
  const narrow = useMedia(PHONE_QUERY);
  const phone = narrow && !beside;
  // Wide screens: Settings is a window over the app (the app stays visible behind a dimmed backdrop; esc or a click
  // on the backdrop closes it); a phone keeps the full screen.
  const popup = !beside && !phone;
  // The window keeps Tab inside it (the app behind is not reachable while it is open) and gives the focus back to
  // where it was when it closes. A dialog over Settings (`.scrim`) keeps its own focus.
  useEffect(() => {
    if (!popup) return;
    const before = document.activeElement as HTMLElement | null;
    const trap = (e: KeyboardEvent) => {
      const root = rootRef.current;
      if (e.key !== "Tab" || !root || document.querySelector(".scrim")) return;
      const all = [...root.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])')].filter((el) => el.offsetParent !== null);
      if (!all.length) return;
      const inside = root.contains(document.activeElement);
      const [first, last] = [all[0], all[all.length - 1]];
      if (e.shiftKey && (!inside || document.activeElement === first)) (e.preventDefault(), last.focus());
      else if (!e.shiftKey && (!inside || document.activeElement === last)) (e.preventDefault(), first.focus());
    };
    document.addEventListener("keydown", trap);
    return () => {
      document.removeEventListener("keydown", trap);
      if (before?.isConnected && before !== document.body) before.focus({ preventScroll: true });
    };
  }, [popup]);
  // Settings opened as a whole (⌘,, the menu, #/settings) starts on the list; a link to one section opens its page.
  const [paged, setPaged] = useState(() => section !== "behavior" && section !== "general");
  // A section opened from outside (a key, a link, a card) shows its page; Settings as a whole (⌘,, the menu,
  // #/settings: Behavior or General) shows the list. A section picked in the list keeps its page.
  const picked = useRef<SettingsId | null>(null);
  useEffect(() => {
    if (picked.current === section) return;
    picked.current = null;
    setPaged(section !== "behavior" && section !== "general");
  }, [section]);
  const pick = (id: SettingsId) => {
    picked.current = id;
    setPaged(true);
    onSection(id);
  };
  const listed = sections.filter((s) => !s.parent);
  const parent = current.parent ? sections.find((s) => s.id === current.parent) : undefined;
  const marked = parent?.id ?? current.id;
  // Search (/ or ⌘F): every row of every section; the list of sections gives way to the hits while it has text.
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [target, setTarget] = useState<{ find: string; at: number } | null>(null);
  const rows = useMemo(() => settingsRows(sections, ctx, catalogEntries(ctx.mp)), [sections, ctx.server, ctx.mp, ctx.electron]); // eslint-disable-line react-hooks/exhaustive-deps
  const hits = useMemo(() => searchSettings(q, rows), [q, rows]);
  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    navRef.current?.querySelector(".settings-hit.on")?.scrollIntoView({ block: "nearest" });
  }, [active]);
  useEffect(() => {
    if (jump) setTarget(jump);
  }, [jump]);
  const open = (i: number) => {
    const h = hits[i];
    if (!h) return;
    setActive(i);
    picked.current = h.section;
    setPaged(true);
    onSection(h.section);
    setTarget(h.isSection ? null : { find: h.find, at: Date.now() });
    if (h.isSection) paneRef.current?.scrollTo(0, 0);
  };
  // Show the row: its section loads its data first, so look for it a few times, then scroll to it and light it up.
  useEffect(() => {
    if (!target) return;
    let tries = 0;
    let lit: HTMLElement | null = null;
    let off: number | undefined;
    const look = window.setInterval(() => {
      const pane = paneRef.current;
      const el = pane && findRow(pane, target.find);
      if (el || ++tries > 30) {
        window.clearInterval(look);
        if (!el) return;
        // A row folded under Advanced: open the fold first.
        const fold = el.closest<HTMLElement>(".set-adv:not(.open)");
        fold?.querySelector<HTMLButtonElement>(".set-adv-head")?.click();
        el.scrollIntoView({ block: "center", behavior: tries > 1 ? "smooth" : "auto" });
        el.classList.remove("set-hit");
        void el.offsetWidth; // restart the glow when the same row is picked again
        el.classList.add("set-hit");
        lit = el;
        off = window.setTimeout(() => el.classList.remove("set-hit"), 2200);
      }
    }, 100);
    return () => {
      window.clearInterval(look);
      window.clearTimeout(off);
      lit?.classList.remove("set-hit");
    };
  }, [target, current.id]);
  const qRef = useRef(q);
  qRef.current = q;
  // ⌘F always; / when the open page has no search of its own (Connectors and Passwords use / for theirs). A layout
  // effect, so this listener comes before the embedded pages' own (theirs are plain effects): Esc in the box with text
  // empties it instead of closing the page (Your computer, Phone app and Connectors catch Esc first otherwise).
  useLayoutEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === "Escape" && document.activeElement === searchRef.current && qRef.current) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setQ("");
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        if (outside()) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || outside()) return;
      const el = document.activeElement as HTMLElement | null;
      if (isTyping(e)) return;
      window.setTimeout(() => {
        if (e.defaultPrevented || document.activeElement !== el) return;
        searchRef.current?.focus();
      });
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);
  // ↑ / ↓ move between sections while the list has the focus; Esc closes (App, and the dialogs' own Esc).
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (q.trim() || !navRef.current?.contains(document.activeElement) || document.activeElement === searchRef.current) return;
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      // The phone's list: the arrows only move the focus (Enter opens a page), as in a phone's settings list.
      if (phone && !paged) {
        const items = [...(navRef.current?.querySelectorAll<HTMLButtonElement>(".settings-item") ?? [])];
        const at = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
        return;
      }
      const i = listed.findIndex((s) => s.id === marked);
      const next = listed[(i + (e.key === "ArrowDown" ? 1 : -1) + listed.length) % listed.length];
      onSection(next.id);
      navRef.current?.querySelector<HTMLButtonElement>(`[data-id="${next.id}"]`)?.focus();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [listed, marked, onSection, q, phone, paged]);
  useEffect(() => {
    paneRef.current?.scrollTo(0, 0);
  }, [current.id]);
  const searchKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    // Esc with text: the window listener above empties the box; an empty box lets Esc close Settings
    if (e.key === "Escape") return;
    if (!q.trim()) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        navRef.current?.querySelector<HTMLButtonElement>(`[data-id="${marked}"]`)?.focus();
      }
      return;
    }
    const down = e.key === "ArrowDown" || (e.ctrlKey && e.key === "n");
    const up = e.key === "ArrowUp" || (e.ctrlKey && e.key === "p");
    if (down) setActive((i) => Math.min(hits.length - 1, i + 1));
    else if (up) setActive((i) => Math.max(0, i - 1));
    else if (e.key === "Enter") open(active);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  // On a narrow window the sections are one row that scrolls sideways: keep the open one in view.
  useEffect(() => {
    navRef.current?.querySelector<HTMLButtonElement>(`[data-id="${marked}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [marked]);
  useEffect(() => {
    // Beside the chat, a reply being typed keeps its focus (an agent may open Settings there).
    if (beside && isTyping()) return;
    navRef.current?.querySelector<HTMLButtonElement>(`[data-id="${marked}"]`)?.focus({ preventScroll: true });
    // only when Settings opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const groups: { name: string; items: SettingsSection[] }[] = [];
  for (const s of listed) {
    if (s.id === "profile") continue;
    const g = groups.find((x) => x.name === s.group);
    if (g) g.items.push(s);
    else groups.push({ name: s.group, items: [s] });
  }
  return (
    <>
    {popup && <div className="settings-scrim" aria-hidden="true" onMouseDown={(e) => e.target === e.currentTarget && onClose()} />}
    <div ref={rootRef} className={`${beside ? "settings beside preview" : "settings"}${phone ? (paged ? " phone-page" : " phone-list") : ""}${popup ? " popup" : ""}`} role={beside ? "complementary" : "dialog"} aria-modal={popup || undefined} aria-label={tr("Settings")}>
      <div className="settings-top">
        {/* A phone's page: the bar's back goes up one level (the parent page, or the list), as in a phone's settings. */}
        {!beside && phone && paged ? (
          <Button variant="ghost" size="sm" className="page-back" onClick={() => (parent ? onSection(parent.id) : setPaged(false))} tip={parent ? tr("Back to {section}", { section: tr(parent.label) }) : tr("All settings")}>
            <I.back />
            <span>{tr(parent ? parent.label : "Settings")}</span>
          </Button>
        ) : (
          !beside && !popup && (
            <Button variant="ghost" size="sm" className="page-back" onClick={onClose} tip={tr("Back · esc")}>
              <I.back />
              <span>{tr("Back")}</span>
            </Button>
          )
        )}
        <h1>{phone && paged ? "" : tr("Settings")}</h1>
        {onBeside && (
          <IconButton label={beside ? tr("Full screen") : tr("Beside the chat")} tip={beside ? tr("Full screen · ⇧⌘,") : tr("Beside the chat · ⇧⌘,")} onClick={onBeside}>
            {beside ? <I.expand /> : <I.panel />}
          </IconButton>
        )}
        {(beside || popup) && (
          <IconButton label={tr("Close Settings")} tip={popup ? tr("Close · esc") : tr("Close · ⌘,")} onClick={onClose}>
            <I.close />
          </IconButton>
        )}
      </div>
      <div className="settings-body">
        <nav className="settings-nav" ref={navRef} aria-label={tr("Sections")}>
          <SearchField
            className="settings-search"
            size="sm"
            ref={searchRef}
            value={q}
            onChange={setQ}
            onKeyDown={searchKey}
            placeholder={tr("Search settings")}
            shortcut="/"
            role="combobox"
            aria-expanded={!!q.trim()}
            aria-controls="settings-hits"
            aria-activedescendant={hits[active] ? `settings-hit-${active}` : undefined}
          />
          {q.trim() ? (
            <div className="settings-hits" id="settings-hits" role="listbox" aria-label={tr("Settings found")}>
              {hits.length === 0 && <SearchEmpty query={q} things={tr("settings")} onClear={() => (setQ(""), searchRef.current?.focus())} />}
              {hits.map((h, i) => (
                // An option of the combobox's list (aria-activedescendant): ↑ ↓ and Enter in the field pick it, so no tab stop.
                <div
                  key={h.key}
                  id={`settings-hit-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={`settings-hit ${i === active ? "on" : ""} ${h.section === current.id && (h.isSection || i === active) ? "here" : ""}`}
                  onMouseMove={() => {
                    setActive(i);
                    onPreload?.(h.section);
                  }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => open(i)}
                >
                  <span className="settings-hit-label">
                    <Highlight text={tr(h.label)} query={q} />
                  </span>
                  <span className="settings-hit-where">{hitWhere(h, (x) => tr(x))}</span>
                </div>
              ))}
            </div>
          ) : (
          <>
          <Who onOpen={() => pick("profile")} sel={marked === "profile"} />
          {groups.map((g) => (
            <div className="settings-group" key={g.name}>
              <div className="settings-group-name">{tr(g.name)}</div>
              {g.items.map((s) => (
                <Button
                  variant="ghost"
                  size="sm"
                  key={s.id}
                  data-id={s.id}
                  className={`settings-item ${s.id === marked ? "sel" : ""}`}
                  aria-current={s.id === marked ? "page" : undefined}
                  aria-keyshortcuts={ariaKeys(s.keys)}
                  onMouseEnter={() => onPreload?.(s.id)}
                  onFocus={() => onPreload?.(s.id)}
                  onClick={() => pick(s.id)}
                  tip={s.keys ? `${tr(s.label)} · ${keyText(s.keys)}` : undefined}
                >
                  <Tile id={s.id} group={s.group} />
                  <span className="settings-item-label">{tr(s.label)}</span>
                  {s.state && <span className={`settings-item-state ${s.warn ? "warn" : ""}`}>{tr(s.state)}</span>}
                  {s.keys && !s.state && <span className="settings-item-keys" aria-hidden="true">{keyText(s.keys)}</span>}
                </Button>
              ))}
            </div>
          ))}
          </>
          )}
        </nav>
        <div className="settings-pane" ref={paneRef}>
          <div className="settings-pane-inner" key={current.id}>
            {parent && !phone && (
              <Button variant="ghost" size="sm" className="page-back set-parent" onClick={() => onSection(parent.id)} tip={tr("Back to {section}", { section: tr(parent.label) })}>
                <I.back />
                <span>{tr(parent.label)}</span>
              </Button>
            )}
            <Embedded.Provider value={true}>{children}</Embedded.Provider>
          </div>
        </div>
      </div>
    </div>
    </>
  );
}

/** A block of rows in one quiet box (the Models page's look): an optional head inside the box. `note`: extra detail
 *  people can skip, behind an ⓘ after the title (a plain line at the foot when there is no title). `foot`: what people
 *  must read (a risk, a cost, data that leaves, a value shown once), as a short line under the box that always shows.
 *  `tip`: what the block is for, on hover of the head. */
export function SetGroup({ title, tip, note: noteIn, foot: footIn, actions, children }: { title?: ReactNode; tip?: string; note?: ReactNode; foot?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const tr = useT();
  // A long footnote of a box with a title goes behind the title's ⓘ: the page shows names and controls, the
  // explanation comes on hover or a tap. A short one (one line) stays visible under the box.
  const longFoot = !!title && !noteIn && typeof footIn === "string" && !shortNote(footIn);
  const note = longFoot ? footIn : noteIn;
  const foot = longFoot ? undefined : footIn;
  const box = (
    <div className="mgroup set-group">
      {title && (
        <div className="mgroup-head" data-tip={tip && tr(tip)}>
          <span className="mgroup-text">
            <span className="mgroup-title">
              {typeof title === "string" ? tr(title) : title}
              {note && <InfoTip label={typeof title === "string" ? tr(title) : undefined}>{typeof note === "string" ? tr(note) : note}</InfoTip>}
            </span>
          </span>
          {actions && <span className="mgroup-actions">{actions}</span>}
        </div>
      )}
      {children}
      {note && !title && <p className="mgroup-note">{typeof note === "string" ? tr(note) : note}</p>}
    </div>
  );
  if (!foot) return box;
  return (
    <div className="set-group-wrap">
      {box}
      <SetFoot>{typeof foot === "string" ? tr(foot) : foot}</SetFoot>
    </div>
  );
}

/** A short line under a box or at the end of a page that always shows: what people must know (a risk, a cost, where
 *  data goes), in one line. A longer text goes behind the box title's ⓘ (SetGroup does it by itself for `foot`). */
export function SetFoot({ children }: { children: ReactNode }) {
  return <div className="set-foot">{children}</div>;
}

/** Rows people rarely need, folded at the end of a page under one "Advanced" row (closed by default). The rows stay in
 *  the page, only hidden, so Settings search still finds one and opens the fold (findRow above). */
export function SetAdvanced({ title = "Advanced", groups, open: openAtFirst, children }: { title?: string; /** the fold holds whole groups (boxes), not rows */ groups?: boolean; /** open when the page opens */ open?: boolean; children: ReactNode }) {
  const tr = useT();
  const [open, setOpen] = useState(!!openAtFirst);
  return (
    <div className={`${groups ? "set-adv-groups" : "mgroup set-group"} set-adv ${open ? "open" : ""}`}>
      <Button variant="ghost" className="set-adv-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span>{tr(title)}</span>
        <I.chevronDown />
      </Button>
      <div className="set-adv-body" hidden={!open}>
        {children}
      </div>
    </div>
  );
}

/** One switch row: the label left, the switch right; the whole row toggles. `tip` says what it does: an ⓘ after the
 *  label shows it on hover or focus (a click on the ⓘ does not toggle the switch). */
export function SetSwitch({ label, on, onChange, keys, disabled, tip, status }: { label: string; on: boolean; onChange: (on: boolean) => void; keys?: string; disabled?: boolean; tip?: string; /** a line under the label that always shows: a state or a problem ("not allowed yet") */ status?: ReactNode }) {
  const tr = useT();
  const id = useId();
  const name = (
    <>
      <span id={`${id}l`}>{tr(label)}</span>
      {tip && <RowInfo tip={tip} label={tr(label)} />}
      {keys && <Kbd hint>{keys}</Kbd>}
    </>
  );
  return (
    <Label htmlFor={id} className={`mrow set-row ${disabled ? "off" : ""}`} data-tip={keys ? `${tr(label)} · ${keys}` : undefined}>
      {status ? (
        <span className="set-label set-label-2">
          <span>{name}</span>
          <span className="set-sub">{status}</span>
        </span>
      ) : (
        <span className="set-label">{name}</span>
      )}
      <Switch id={id} aria-keyshortcuts={ariaKeys(keys)} aria-labelledby={`${id}l`} checked={on} disabled={disabled} onCheckedChange={onChange} />
    </Label>
  );
}

/** The ⓘ of a settings row: its tip in a small card. Inside a switch row's label a click must not toggle the switch. */
function RowInfo({ tip, label }: { tip: ReactNode; label?: string }) {
  const tr = useT();
  return (
    <span className="set-info" onClick={(e) => e.preventDefault()}>
      <InfoTip label={label}>{typeof tip === "string" ? tr(tip) : tip}</InfoTip>
    </span>
  );
}

/** A row with a value or a button on the right. What the row does (`sub`, `tip`) sits behind an ⓘ after the label, so
 *  Settings reads as a list of labels; only a state that changes (`status`: saved, an error, a test result, a value to
 *  copy) stays as a line under the label. */
export function SetRow({ label, sub, status, tip, children }: { label: ReactNode; sub?: ReactNode; status?: ReactNode; tip?: ReactNode; children?: ReactNode }) {
  const tr = useT();
  const info = tip && sub ? <>{sub}{" · "}{tip}</> : (tip ?? sub);
  const name = (
    <>
      <span className="set-label-text">{typeof label === "string" ? tr(label) : label}</span>
      {info && <RowInfo tip={info} label={typeof label === "string" ? tr(label) : undefined} />}
    </>
  );
  return (
    <div className="mrow set-row">
      {status ? (
        <span className="set-label set-label-2">
          <span>{name}</span>
          <span className="set-sub">{status}</span>
        </span>
      ) : (
        <span className="set-label">{name}</span>
      )}
      <span className="set-value">{children}</span>
    </div>
  );
}

/** A row that opens a page inside this section (Keys in Passwords and keys, Load in AI cost): its name, a
 *  short state under it and Open ›. The page itself gets a back link here (`parent` in its section). Pages inside a
 *  section instead of tabs over its title (docs/ui.md: the title always stands on top). */
export function SubpageRow({ label, status, warn, keys, onOpen }: { label: string; status?: ReactNode; warn?: boolean; keys?: string; onOpen: () => void }) {
  const tr = useT();
  return (
    <SetGroup>
      <SetRow label={label} status={warn ? undefined : status}>
        {warn && status && <Badge tone="warn">{status}</Badge>}
        <Button variant="outline" size="sm" onClick={onOpen} tip={keys ? `${label} · ${keys}` : label}>
          {tr("Open ›")}
        </Button>
      </SetRow>
    </SetGroup>
  );
}

/** A section's head: its title, and the page's actions on the right (the one primary action last). */
export function SetTitle({ title, sub, info, icon, children }: { title: string; sub?: ReactNode; info?: ReactNode; /** a logo before the title (a service's page: GitHub) */ icon?: ReactNode; children?: ReactNode }) {
  const tr = useT();
  return (
    <div className="mpage-head">
      <span className="mpage-text">
        <h2>
          {icon && <span className="set-title-ico" aria-hidden="true">{icon}</span>}
          {tr(title)}
          {(info || sub) && (
            <InfoTip label={tr(title)}>
              {sub}
              {sub && info ? " " : null}
              {info}
            </InfoTip>
          )}
        </h2>
      </span>
      <span className="mrow-fill" />
      {children}
    </div>
  );
}

/** Server mode: where a link of a card or a message opens. The same choice the link popup remembers (links.ts), kept for good here. */
export function LinkWhere() {
  const tr = useT();
  const [how, setHow] = useState<LinkHow | null>(() => linkChoice());
  const pick = (h: LinkHow | null) => {
    if (h) rememberLinkChoice(h, "forever");
    else forgetLinkChoice();
    setHow(h);
  };
  const opts: [LinkHow | null, string][] = [
    [null, "Ask each time"],
    ["app", "Local browser (integrated)"],
    ["server", "Server browser"],
    ["here", "Standard Browser on Device"],
  ];
  return (
    <Segmented label={tr("Open links")} value={how ?? "ask"} options={opts.map(([h, label]) => ({ value: h ?? "ask", label: tr(label) }))} onChange={(v) => pick(v === "ask" ? null : (v as LinkHow))} />
  );
}

/** Browser notifications of this browser (the Mac app has none; the iPhone has its own switch). */
export function BrowserNotify({ onChange }: { onChange: (on: boolean) => void }) {
  const tr = useT();
  const [state, setState] = useState(() => canNotify());
  const ask = () =>
    void Notification.requestPermission().then((p) => {
      setState(canNotify());
      onChange(p === "granted");
    });
  // The browser says nothing when the person changes it in the site settings: read it again on demand and on return.
  const recheck = () => {
    const now = canNotify();
    setState(now);
    if (now === "on") onChange(true);
  };
  useEffect(() => {
    const on = () => setState(canNotify());
    window.addEventListener("focus", on);
    return () => window.removeEventListener("focus", on);
  }, []);
  return (
    <SetRow label={tr("This browser")} tip={tr("A system notification when a chat needs you and this tab is in the background")}>
      {state === "on" ? (
        <Badge tone="ok">{tr("On")}</Badge>
      ) : state === "ask" ? (
        <Button variant="primary" size="sm" onClick={ask}>
          {tr("Turn on")}
        </Button>
      ) : typeof Notification === "undefined" || !window.isSecureContext ? (
        <span className="muted">{tr("Not possible on this page")}</span>
      ) : (
        <>
          <Badge tone="bad" tip={tr("To allow: the icon left of the address › Notifications › Allow, then reload")}>
            {tr("Blocked")}
          </Badge>
          <Button variant="ghost" size="sm" onClick={recheck} tip={tr("Read the browser's permission again")}>
            {tr("Check again")}
          </Button>
        </>
      )}
    </SetRow>
  );
}

/** Web Push of this browser (web/webpush.ts): notifications also with no Taskdesk tab open. Shown once the browser's
 *  notifications are on. */
export function WebPushRow({ onEndpoint }: { /** this browser's subscription as it changes (null: none) */ onEndpoint?: (endpoint: string | null) => void } = {}) {
  const tr = useT();
  const [endpoint, setEndpointHere] = useState<string | null | undefined>(undefined);
  const setEndpoint = (ep: string | null) => {
    setEndpointHere(ep);
    onEndpoint?.(ep);
  };
  // A short state ("Sending…") shows as text; a failure as a warning sign with the reason on hover, so the row keeps
  // one line and its button stays on the right.
  const [note, setNote] = useState<{ text: string; warn?: boolean } | null>(null);
  const fail = (e: unknown) => setNote({ text: (e as Error).message, warn: true });
  const on = (force = false) =>
    ensureWebPush(force)
      .then((ep) => {
        setEndpoint(ep);
        setNote(null);
      })
      .catch((e) => {
        setEndpoint(null);
        fail(e);
      });
  useEffect(() => {
    if (canNotify() === "on") void on();
  }, []);
  if (!webPushPossible() || canNotify() !== "on") return null;
  const test = () => {
    if (!endpoint) return;
    setNote({ text: tr("Sending…") });
    api
      .webPushTest(endpoint)
      .then((r) => setNote(r.ok ? { text: tr("Sent. It should show in a few seconds.") } : { text: tr("The push service refused it ({status}).", { status: r.status }), warn: true }))
      .catch(fail);
  };
  const off = () =>
    void stopWebPush()
      .then(() => setEndpoint(null))
      .catch(fail);
  return (
    <SetRow label={tr("With no tab open")} tip={tr("Web Push: a notification also when no Taskdesk tab is open. End to end encrypted; the browser's push service sees only ciphertext")}>
      {note?.warn && (
        <InfoTip warn side="end" label={tr("With no tab open")}>
          {note.text}
        </InfoTip>
      )}
      {note && !note.warn && <span className="muted">{note.text}</span>}
      {endpoint === undefined ? (
        <span className="muted">…</span>
      ) : endpoint ? (
        <>
          <Badge tone="ok">{tr("On")}</Badge>
          <Button variant="ghost" size="sm" onClick={test} tip={tr("A test notification to this browser")}>
            {tr("Send a test")}
          </Button>
          <Button variant="ghost" size="sm" onClick={off} tip={tr("No notifications here while no tab is open")}>
            {tr("Turn off")}
          </Button>
        </>
      ) : (
        <Button variant="primary" size="sm" onClick={() => void on(true)}>
          {tr("Turn on")}
        </Button>
      )}
    </SetRow>
  );
}

/** What reaches this browser (like the phones' Settings › Notifications): one switch per kind of notification
 *  (web/notifykinds.ts, server/push.ts `wants`), kept by the server with this browser's Web Push subscription, so each
 *  browser has its own. Shown only while this browser has a subscription. */
export function WebPushKinds({ endpoint }: { endpoint: string }) {
  const tr = useT();
  const [off, setOff] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api
      .webPush(endpoint)
      .then((r) => live && setOff(r.off ?? []))
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [endpoint]);
  const flip = (id: string, on: boolean) => {
    if (!off) return;
    const before = off;
    const next = withKind(off, id, on);
    setOff(next);
    setError(null);
    api
      .webPushKinds(endpoint, next)
      .then((r) => setOff(r.off))
      .catch((e) => {
        setOff(before);
        setError((e as Error).message);
      });
  };
  return (
    <SetGroup title={tr("What reaches this device")} foot={error ?? tr("What you turn off still waits in the app. This browser only.")}>
      {NOTIFY_KINDS.map((k) => (
        <SetSwitch key={k.id} label={k.title} tip={k.detail} on={!!off && !off.includes(k.id)} disabled={!off} onChange={(on) => flip(k.id, on)} />
      ))}
    </SetGroup>
  );
}

/** The name agents use for you: each person's own (on a shared server it is saved in the team list, people.json). */
/** Make a picture square and small (256 px, cut from the middle) before it goes to the server. */
export async function squarePicture(file: File, size = 256): Promise<string> {
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d");
  if (!g) throw new Error(tt("This browser cannot read the picture."));
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
  bmp.close();
  const webp = canvas.toDataURL("image/webp", 0.9);
  return webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/png");
}

/** The line under "Profile picture": where the picture shown comes from (the phones show the same, `pictureSource` in
 *  ios/Taskdesk/SettingsRows.swift and android/…/ui/SettingsRows.kt). */
function pictureSource(pic: ProfilePicture, tr: ReturnType<typeof useT>): string {
  if (pic.mode === "upload") return tr("Your own picture");
  if (pic.mode === "sso") return pic.from ? tr("From {provider}", { provider: pic.from }) : tr("From your sign-in account");
  return tr("Your initial");
}

/** Shared server: the person's profile picture (server/avatars.ts): the sign-in account's picture, one of their own,
 *  or the initial. Everyone sees it next to the person's tasks and messages. */
export function ProfilePictureField({ onSaved }: { onSaved: (m: string) => void }) {
  const tr = useT();
  const [pic, setPic] = useState<ProfilePicture | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    api.profilePicture().then(setPic).catch(() => setPic({ mode: "initials", sso: false }));
  }, []);
  const save = async (body: Parameters<typeof api.setProfilePicture>[0], done: string) => {
    setBusy(true);
    try {
      setPic(await api.setProfilePicture(body));
      onSaved(done);
    } catch (e) {
      onSaved((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    try {
      await save({ data: await squarePicture(file) }, tr("Profile picture saved"));
    } catch (e) {
      onSaved((e as Error).message || tr("Not a picture"));
    }
  };
  return (
    <SetRow label={tr("Profile picture")} status={pic ? pictureSource(pic, tr) : undefined} tip={tr("Everyone on this server sees it next to your chats and messages. Without a picture they see your initial.")}>
      <span className="pp-now">
        <Avatar person={myId()} size={28} />
      </span>
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => void upload(e.target.files?.[0]).finally(() => (e.target.value = ""))} />
      <Button size="sm" variant="outline" disabled={busy || !pic} onClick={() => fileRef.current?.click()} tip={tr("Choose a picture from this device")}>
        {tr("Upload…")}
      </Button>
      {pic?.sso && pic.mode !== "sso" && (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void save({ mode: "sso" }, pic.from ? tr("Using your {provider} picture", { provider: pic.from }) : tr("Using the picture of your sign-in account"))}
          tip={pic.from ? tr("The picture of your {provider} account, the one you sign in to this server with", { provider: pic.from }) : tr("The picture of the account you sign in to this server with")}
        >
          {pic.from ? tr("Use your {provider} picture", { provider: pic.from }) : tr("Use sign-in picture")}
        </Button>
      )}
    </SetRow>
  );
}

export function NameField({ onSaved }: { onSaved: (m: string) => void }) {
  const tr = useT();
  const [name, setName] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  useEffect(() => {
    api
      .settings()
      .then((s) => {
        setName(s.name);
        setSaved(s.name);
      })
      .catch(() => setName(""));
  }, []);
  const save = () => {
    const n = (name ?? "").trim();
    if (!n || n === saved) return;
    api
      .saveSettings({ name: n })
      .then(() => {
        setSaved(n);
        window.dispatchEvent(new CustomEvent(NAME_EVENT, { detail: n }));
        onSaved(tr("Agents call you {name} from their next turn.", { name: n }));
      })
      .catch((e) => onSaved((e as Error).message));
  };
  return (
    <SetRow label={tr("Your name")}>
      <Input
        className="set-input"
        value={name ?? ""}
        disabled={name === null}
        onChange={(e) => setName(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
        spellCheck={false}
        aria-label={tr("Your name")}
      />
    </SetRow>
  );
}
