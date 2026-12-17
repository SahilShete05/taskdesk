// Settings › Passwords and keys › Keys (G K; docs/secrets.md, server/routes/secrets.ts): the keys programs and agents use, in the
// person's vaults. Built like Passwords: a list sorted by what needs the person (a connector waits for a key, a check
// failed, Taskdesk cannot open a key it uses at its level), then the keys in use, then the ones only agents and
// scripts use; the open one's detail sits on the right (below its row on a narrow screen): the masked value, revealed
// only at "Fills at once", its level, what uses it (links), its check, last use, the name for scripts, Replace and Delete.
// Keys: N new secret, / filter, J/K or ↓/↑ move, ↵ open, Esc close; in the open one R replace, C check, V reveal.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, type SecretLevel, type SecretRow, type SecretsPage as Page } from "./api.ts";
import { SetTitle } from "./Settings.tsx";
import type { SettingsId } from "./Settings.tsx";
import { Badge, Button, Dot, Highlight, Kbd, Notice, SearchEmpty, SearchField, Segmented, SkeletonRows } from "./ui.tsx";
import { Input } from "./components/ui/input.tsx";
import { keyAway } from "./surface.tsx";
import { inOverlay, isTyping } from "./typing.ts";
import { ago } from "./md.tsx";
import { NEW_SECRET, OPEN_SECRET, takePendingSecret } from "./secretlink.tsx";
import { matches, partOf, sortSecrets, usedLabel } from "./secretlist.ts";
import { useT } from "./i18n.ts";
import { useConfirm } from "./ConfirmDialog.tsx";
import { I } from "./icons.tsx";

// i18n-ignore: translated at render
const LEVELS: { value: SecretLevel; label: string; tip: string }[] = [
  { value: "free", label: "Fills at once", tip: "Taskdesk and your agents use it without asking you" }, // i18n-ignore
  { value: "approval", label: "Asks you", tip: "A chat asks you first, on your phone or computer (face or fingerprint)" }, // i18n-ignore
  { value: "never", label: "Never for agents", tip: "Only you, on your own devices" }, // i18n-ignore
];
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** The line under a secret's name: what it is for. */
const usedText = (r: SecretRow, tr: (k: string, v?: Record<string, string | number>) => string) => (r.usedBy.length ? r.usedBy.map((u) => usedLabel(u, tr)).join(", ") : tr("Agents and scripts"));

function checkText(r: SecretRow, tr: (k: string, v?: Record<string, string | number>) => string): { tone: "ok" | "bad" | "wait" | "muted"; text: string } {
  if (r.missing) return { tone: "bad", text: tr("No value yet") };
  if (r.serverCannot) return { tone: "bad", text: tr("Taskdesk cannot open it at this level") };
  if (r.conflict) return { tone: "bad", text: tr("Two values: pick one") };
  if (!r.check) return { tone: "muted", text: r.checkable ? tr("Not checked yet") : tr("No automatic check") };
  if (r.check.ok === false) return { tone: "bad", text: r.check.detail || tr("Failed") };
  if (r.check.ok === null) return { tone: "wait", text: r.check.detail || tr("No automatic check") };
  return { tone: "ok", text: tr("Works · {when}", { when: ago(r.check.at) }) };
}

/** The width of the page: the detail goes beside the list from 820 px on. */
function useWide(ref: React.RefObject<HTMLElement | null>) {
  const [wide, setWide] = useState(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWide(el.clientWidth >= 820));
    ro.observe(el);
    setWide(el.clientWidth >= 820);
    return () => ro.disconnect();
  }, [ref]);
  return wide;
}

export function SecretsPage({ flash, onSection }: { flash: (text: string) => void; onSection: (id: SettingsId) => void }) {
  const tr = useT();
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const wide = useWide(rootRef);
  const load = useCallback(
    () =>
      void api
        .secrets()
        .then((p) => (setPage(p), setError("")))
        .catch((e: Error) => setError(e.message)),
    [],
  );
  useEffect(() => {
    load();
    const take = () => {
      const id = takePendingSecret();
      if (id === NEW_SECRET) (setCreating(true), setOpen(null));
      else if (id) (setOpen(id), setCreating(false));
    };
    take();
    window.addEventListener(OPEN_SECRET, take);
    return () => window.removeEventListener(OPEN_SECRET, take);
  }, [load]);
  const rows = useMemo(() => sortSecrets((page?.secrets ?? []).filter((r) => matches(r, q))), [page, q]);
  const current = rows.find((r) => r.id === open) ?? page?.secrets.find((r) => r.id === open) ?? null;

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (keyAway() || inOverlay(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(e)) return;
      const at = rows.findIndex((r) => r.id === open);
      const move = (d: number) => {
        e.preventDefault();
        const next = rows[Math.min(rows.length - 1, Math.max(0, at + d))];
        if (next) setOpen(next.id);
      };
      if (e.key === "n" || e.key === "N") (e.preventDefault(), setCreating(true), setOpen(null));
      else if (e.key === "/" || e.key === "f") (e.preventDefault(), filterRef.current?.focus());
      else if (e.key === "j" || e.key === "ArrowDown") move(at < 0 ? 0 : 1);
      else if (e.key === "k" || e.key === "ArrowUp") move(at < 0 ? 0 : -1);
      else if (e.key === "Escape" && (open || creating)) (e.preventDefault(), e.stopPropagation(), setOpen(null), setCreating(false));
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [rows, open, creating]);

  const parts: { id: "needs" | "used" | "agents"; title: string }[] = [
    { id: "needs", title: tr("Needs you") },
    { id: "used", title: tr("In use") },
    { id: "agents", title: tr("Agents and scripts") },
  ];
  const detail = current ? <SecretDetail key={current.id} row={current} page={page!} wide={wide} flash={flash} reload={load} onClose={() => setOpen(null)} onSection={onSection} /> : creating ? <NewSecret page={page} onDone={(id) => (setCreating(false), load(), id && setOpen(id))} flash={flash} /> : null;
  const failed = page?.move?.failed ?? [];

  return (
    <div className="sec-page" ref={rootRef}>
      <SetTitle title={tr("Keys##api keys")} sub={tr("Keys and tokens your agents, connectors and models use.")}>
        <Button variant="primary" size="sm" kbd="N" onClick={() => (setCreating(true), setOpen(null))} tip={tr("A new key · N")}>
          {tr("New key")}
        </Button>
      </SetTitle>
      {error && <Notice tone="danger" inline>{error}</Notice>}
      {(failed.length > 0 || page?.move?.error) && (
        <Notice tone="warn" inline>
          {page?.move?.error ? tr("Moving your keys into the vaults did not run yet: {why}. Taskdesk tries again at its next start.", { why: page.move.error }) : tr("{n} keys could not move into the vaults yet ({names}). Taskdesk tries again at its next start; until then they work from where they were.", { n: failed.length, names: failed.map((f) => f.name).join(", ") })}
        </Notice>
      )}
      <div className={`sec-split ${wide && detail ? "with-detail" : ""}`}>
        <div className="sec-list">
          <SearchField ref={filterRef} className="sec-filter" size="sm" value={q} onChange={setQ} placeholder={tr("Search API keys")} shortcut="/" />
          {!page && !error && (
            <div className="mgroup">
              <SkeletonRows variant="settings" rows={4} label={tr("Loading…")} leading="icon" trailing="value" />
            </div>
          )}
          {!wide && creating && detail}
          {page && page.secrets.length === 0 && !creating && (
            <div className="mgroup">
              <div className="mrow muted">{tr("No keys yet. Agents store keys here with “taskdesk secret set”, and connectors ask for theirs.")}</div>
            </div>
          )}
          {page && rows.length === 0 && page.secrets.length > 0 && <SearchEmpty query={q} things={tr("API keys")} onClear={() => {
            setQ("");
            filterRef.current?.focus();
          }} />}
          {page &&
            parts.map((p) => {
              const list = rows.filter((r) => partOf(r) === p.id);
              if (!list.length) return null;
              return (
                <div className={`mgroup sec-group ${p.id === "needs" ? "sec-needs" : ""}`} key={p.id} aria-label={p.title}>
                  <div className="mgroup-head">
                    {p.title} <span className="muted">{list.length}</span>
                  </div>
                  {list.map((r) => {
                    const c = checkText(r, tr);
                    const lv = LEVELS.find((l) => l.value === r.level);
                    const on = r.id === open;
                    return (
                      <div key={r.id} className={`sec-item ${on ? "on" : ""}`}>
                        <Button variant="ghost" className="sec-row" aria-expanded={on} onClick={() => (setOpen(on ? null : r.id), setCreating(false))}>
                          <span className="sec-mark" aria-hidden>
                            {(r.title || r.name).charAt(0).toUpperCase()}
                          </span>
                          <span className="sec-names">
                            <span className="sec-title"><Highlight text={r.title || r.name} query={q} /></span>
                            {(r.title !== r.name || r.service !== "taskdesk") && <span className="sec-sub mono"><Highlight text={r.service === "taskdesk" ? r.name : `${r.service} / ${r.name}`} query={q} /></span>}
                          </span>
                          <span className="sec-used">{usedText(r, tr)}</span>
                          <span className="sec-level">{lv ? tr(lv.label) : ""}</span>
                          <span className="sec-check">
                            <Dot tone={c.tone} /> <span className="sec-check-text">{c.text}</span>
                          </span>
                        </Button>
                        {!wide && on && detail}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          <div className="composer-hint sec-hints">
            <span className="hint-item"><Kbd>N</Kbd> {tr("new")}</span>
            <span className="hint-item"><Kbd>/</Kbd> {tr("filter")}</span>
            <span className="hint-item"><Kbd>J</Kbd><Kbd>K</Kbd> {tr("move")}</span>
          </div>
        </div>
        {wide && detail && <div className="sec-detail-col">{detail}</div>}
      </div>
    </div>
  );
}

function NewSecret({ page, onDone, flash }: { page: Page | null; onDone: (id?: string) => void; flash: (t: string) => void }) {
  const tr = useT();
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [level, setLevel] = useState<SecretLevel>("free");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = () => {
    const n = name.trim();
    if (!NAME.test(n)) return setErr(tr("A name of letters, digits and _ (like LINEAR_API_KEY)."));
    if (!value) return setErr(tr("The value is missing."));
    setBusy(true);
    api
      .secretSet(n, value, { level })
      .then((r) => (flash(tr("{name} stored in {vault}.", { name: n, vault: r.vault })), onDone(`taskdesk/${n}`)))
      .catch((e: Error) => setErr(e.message))
      .finally(() => (setBusy(false), setValue("")));
  };
  return (
    <div className="sec-detail td-enter" role="group" aria-label={tr("New key")}>
      <div className="sec-detail-head">
        <span className="sec-detail-title">{tr("New key")}</span>
      </div>
      <div className="sec-field">
        <span className="sec-label">{tr("Environment variable name")}</span>
        <Input className="plain mono" autoFocus value={name} onChange={(e) => setName(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_"))} placeholder="EXAMPLE_API_KEY" /* i18n-ignore */ spellCheck={false} aria-label={tr("Environment variable name")} />
      </div>
      <div className="sec-field">
        <span className="sec-label">{tr("Value")}</span>
        <Input className="plain" type="password" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), save())} autoComplete="off" aria-label={tr("Value")} />
      </div>
      <div className="sec-field stack">
        <span className="sec-label">{tr("Level")}</span>
        <Segmented label={tr("Level")} value={level} onChange={setLevel} options={LEVELS.map((l) => ({ value: l.value, label: tr(l.label), tip: tr(l.tip), disabled: l.value !== "free" && !page?.devices }))} />
      </div>
      {!page?.devices && <div className="sec-note muted">{tr("“Asks you” and “Never for agents” open on your phone or computer: set one up on Passwords first.")}</div>}
      {err && <Notice tone="danger" inline>{err}</Notice>}
      <div className="sec-actions">
        <Button variant="ghost" size="sm" onClick={() => onDone()}>
          {tr("Cancel")}
        </Button>
        <Button variant="primary" size="sm" kbd="↵" busy={busy} disabled={!name || !value} onClick={save}>
          {tr("Save")}
        </Button>
      </div>
    </div>
  );
}

function SecretDetail({ row: r, page, wide, flash, reload, onClose, onSection }: { row: SecretRow; page: Page; wide: boolean; flash: (t: string) => void; reload: () => void; onClose: () => void; onSection: (id: SettingsId) => void }) {
  const tr = useT();
  const [shown, setShown] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(!!r.missing);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [confirmUi, ask] = useConfirm();
  const valueRef = useRef<HTMLInputElement>(null);
  const svc = r.service === "taskdesk" ? undefined : r.service;
  const run = (what: string, fn: () => Promise<unknown>) => {
    setBusy(what);
    setErr("");
    return fn()
      .catch((e: Error) => setErr(e.message))
      .finally(() => setBusy(null));
  };
  const reveal = () => (shown !== null ? setShown(null) : void run("reveal", () => api.secretReveal(r.name, svc).then((x) => setShown(x.value))));
  const check = () => void run("check", () => api.secretCheck(r.name, svc).then((c) => (flash(c.ok === true ? tr("{name} works.", { name: r.name }) : c.ok === false ? tr("{name} failed: {why}", { name: r.name, why: c.detail ?? "" }) : tr("No check is known for {name}.", { name: r.name })), reload())));
  const save = () => {
    if (!value) return;
    void run("save", () =>
      api.secretSet(r.name, value, { service: svc }).then(() => {
        flash(r.missing ? tr("{name} stored.", { name: r.name }) : tr("{name} replaced.", { name: r.name }));
        setValue("");
        setReplacing(false);
        reload();
      }),
    );
  };
  const level = (l: SecretLevel) => void run("level", () => api.secretLevel(r.name, l, svc).then((x) => (flash(tr("{name} is in {vault} now.", { name: r.name, vault: x.vault })), reload())));
  const remove = async () => {
    if (!(await ask({ title: tr("Delete {name}?", { name: r.name }), body: tr("Agents can no longer use it. It stays in the archive of its vault."), action: tr("Delete") }))) return;
    void run("delete", () => api.secretDelete(r.name, svc).then(() => (flash(tr("{name} deleted (in the archive of its vault).", { name: r.name })), onClose(), reload())));
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (keyAway() || inOverlay(e) || isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "r" || e.key === "R") (e.preventDefault(), setReplacing(true), window.setTimeout(() => valueRef.current?.focus()));
      else if ((e.key === "c" || e.key === "C") && r.checkable) (e.preventDefault(), check());
      else if ((e.key === "v" || e.key === "V") && r.level === "free") (e.preventDefault(), reveal());
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  });
  const c = checkText(r, tr);
  const copy = (text: string, what: string) => void navigator.clipboard?.writeText(text).then(() => flash(tr("{what} copied.", { what })), () => {});
  const from = (cur: SecretLevel | null, to: SecretLevel) => (cur === to ? false : cur !== "free" || (to !== "free" && !page.devices));
  return (
    <div className={`sec-detail ${wide ? "" : "inline"} td-enter`} role="group" aria-label={r.name}>
      <div className="sec-detail-head">
        <span className="sec-mark" aria-hidden>
          {(r.title || r.name).charAt(0).toUpperCase()}
        </span>
        <span className="sec-names">
          <span className="sec-detail-title">{r.title !== r.name ? r.title : r.name}</span>
          <span className="sec-sub">{r.vaultName ? tr("Key · vault {vault}", { vault: r.vaultName }) : tr("A connector waits for this key")}</span>
        </span>
        {wide && (
          <Button variant="ghost" size="sm" onClick={onClose} tip={tr("Close · esc")} aria-label={tr("Close")}>
            <I.close />
          </Button>
        )}
      </div>
      {!r.missing && (
        <div className="sec-field">
          <span className="sec-label">{tr("Value")}</span>
          {r.level === "free" ? (
            <span className="sec-value">
              <span className="mono sec-mask">{shown ?? "•".repeat(12)}</span>
              <Button size="sm" busy={busy === "reveal"} onClick={reveal} tip={tr("Show or hide · V")}>
                {shown !== null ? tr("Hide") : tr("Show")}
              </Button>
              {shown !== null && (
                <Button size="sm" onClick={() => copy(shown, r.name)}>
                  {tr("Copy")}
                </Button>
              )}
            </span>
          ) : (
            <span className="muted small">{tr("Opens only on your phone or computer")}</span>
          )}
        </div>
      )}
      {!r.missing && (
        <div className="sec-field stack">
          <span className="sec-label">{tr("Level")}</span>
          <Segmented label={tr("Level")} value={r.level ?? "free"} onChange={level} options={LEVELS.map((l) => ({ value: l.value, label: tr(l.label), tip: tr(l.tip), disabled: from(r.level, l.value) || busy === "level" }))} />
        </div>
      )}
      {r.level && r.level !== "free" && <div className="sec-note muted">{tr("Back to “Fills at once”, or to another level, on your phone or computer (Passwords there). Replacing the value here keeps its level.")}</div>}
      {r.level === "free" && !page.devices && <div className="sec-note muted">{tr("“Asks you” and “Never for agents” open on your phone or computer: set one up on Passwords first.")}</div>}
      {r.conflict && <Notice tone="warn" inline>{tr("When Taskdesk moved your keys into the vaults, an older copy of this key had another value than the one kept here. Taskdesk uses the one here. Replace the value to keep the right one.")}</Notice>}
      {r.serverCannot && <Notice tone="warn" inline>{tr("Taskdesk itself uses this key (a model, voice or a messenger) and opens only keys that fill at once.")}</Notice>}
      <div className="sec-field">
        <span className="sec-label">{tr("Used by")}</span>
        <span className="sec-uses">
          {r.usedBy.length === 0 && <span className="muted small">{tr("Agents and scripts")}</span>}
          {r.usedBy.map((u) => (
            <Button key={`${u.kind}-${u.label}`} variant="ghost" size="sm" className="secret-link" onClick={() => onSection(u.to as SettingsId)}>
              {usedLabel(u, tr)} ›
            </Button>
          ))}
        </span>
      </div>
      {!r.missing && (
        <div className="sec-field">
          <span className="sec-label">{tr("Check")}</span>
          <span className="sec-value">
            <Dot tone={c.tone} /> <span className="small" title={r.check?.detail}>{c.text}</span>
            {r.checkable && (
              <Button size="sm" busy={busy === "check"} onClick={check} tip={tr("One cheap request with it · C")}>
                {tr("Check")}
              </Button>
            )}
          </span>
        </div>
      )}
      {!r.missing && (
        <div className="sec-field">
          <span className="sec-label">{tr("Last use")}</span>
          <span className="small">
            {r.lastUse ? (
              <>
                {ago(r.lastUse.at)}
                {r.lastUse.taskTitle ? ` · “${r.lastUse.taskTitle}”` : ""} · {r.lastUse.by}
              </>
            ) : (
              <span className="muted">{tr("Not used yet")}</span>
            )}
          </span>
        </div>
      )}
      <div className="sec-field stack">
        <span className="sec-label">{tr("Environment variable name")}</span>
        <span className="sec-value">
          <span className="mono small">{r.name}</span>
          <Button size="sm" onClick={() => copy(`"$(taskdesk secret get ${r.name}${svc ? ` --service ${svc}` : ""})"`, tr("The command"))} tip={tr("Copies the command that reads it in a script")}>
            {tr("Copy command")}
          </Button>
        </span>
      </div>
      {replacing && (
        <div className="sec-field">
          <span className="sec-label">{r.missing ? tr("Value") : tr("New value")}</span>
          <span className="sec-value grow">
            <Input ref={valueRef} className="plain" type="password" autoFocus value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), save())} autoComplete="off" aria-label={tr("New value for {name}", { name: r.name })} />
          </span>
        </div>
      )}
      {err && <Notice tone="danger" inline>{err}</Notice>}
      <div className="sec-actions">
        {replacing ? (
          <>
            {!r.missing && (
              <Button variant="ghost" size="sm" onClick={() => (setReplacing(false), setValue(""))}>
                {tr("Cancel")}
              </Button>
            )}
            <Button variant="primary" size="sm" kbd="↵" busy={busy === "save"} disabled={!value} onClick={save}>
              {r.missing ? tr("Add value") : tr("Save")}
            </Button>
          </>
        ) : (
          <Button variant="primary" size="sm" kbd="R" onClick={() => (setReplacing(true), window.setTimeout(() => valueRef.current?.focus()))} tip={tr("A new value from the service · R")}>
            {tr("Replace")}
          </Button>
        )}
        <span className="mrow-fill" />
        {!r.missing && (
          <Button variant="ghost" size="sm" busy={busy === "delete"} onClick={() => void remove()}>
            {tr("Delete")}
          </Button>
        )}
        {confirmUi}
      </div>
      {r.missing && <Badge tone="warn">{tr("Connectors that need it connect once it is stored")}</Badge>}
    </div>
  );
}
