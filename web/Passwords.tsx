// Settings › Passwords and keys (server): Taskdesk's own password manager first (server/pwstore.ts, docs/passwords.md: vaults
// with a level each, items, import from every common password manager, copying a connected vault in), then the
// connected password managers (docs/logins.md): 1Password, Bitwarden / Vaultwarden or a KeePass file
// (server/pwmanagers.ts), the quickest of which is a free vault from a read-only credential typed into hidden fields
// (checked and stored on the server, never shown or sent back). Vaults that ask each time are set up on the phone or the
// computer, where their tokens stay sealed.
import { useRef, useState, type ReactNode } from "react";
import { api } from "./api.ts";
import { CopyForm, Devices, PwCell, PwNum, hasDevices, ImportFile, loginVaults, NewVault, SyncRows, usePwPage, useVaultAction, VaultPage, VaultList, BackTo } from "./PasswordVaults.tsx";
import { useSiteLogins } from "./Mac.tsx";
import { SetGroup, SetRow, SetTitle, SubpageRow } from "./Settings.tsx";
import { Notice, Segmented, Button, Card, IconButton, SkeletonRows } from "./ui.tsx";
import { I } from "./icons.tsx";
import { PW_APPS, PwAppLogo } from "./pwapps.tsx";
import { Input } from "./components/ui/input.tsx";
import { useT, useTN } from "./i18n.ts";
import { useConfirm } from "./ConfirmDialog.tsx";

type Manager = "onepassword" | "bitwarden" | "keepassxc";
const LABEL: Record<Manager, string> = { onepassword: "1Password", bitwarden: "Bitwarden", keepassxc: "KeePassXC" };
/** The logo of each manager (pwapps.data.ts). */
const APP: Record<Manager, string> = { onepassword: "1password", bitwarden: "bitwarden", keepassxc: "keepassxc" };
/** The fields of a free vault per manager: [key, placeholder, secret?, optional?]. "name" is the vault (scope). */
const FIELDS: Record<Manager, [string, string, boolean, boolean?][]> = {
  onepassword: [
    ["name", "Vault name", false],
    ["token", "Service account token (ops_…)", true],
  ],
  bitwarden: [
    ["name", "Folder, collection or organization", false],
    ["server", "Server, e.g. https://vault.bitwarden.eu", false, true],
    ["clientId", "API key client_id (user.…)", false],
    ["clientSecret", "API key client_secret", true],
    ["password", "Master password", true],
  ],
  keepassxc: [
    ["name", "Group (e.g. Agents)", false],
    ["file", "Path of the .kdbx on this server", false],
    ["password", "Database password", true, true],
    ["keyFile", "Key file path on this server", false, true],
  ],
};
// Translated at render (howOf), so a language change shows at once.
function howOf(m: Manager, tr: (k: string) => string, tn: ReturnType<typeof useTN>): React.ReactNode {
  if (m === "onepassword")
    return tn("In 1Password: Developer › Service accounts › New, with “Read items” on one vault ({how}).", {
      how: (
        <a href="https://developer.1password.com/docs/service-accounts/get-started" target="_blank" rel="noreferrer">
          {tr("how")}
        </a>
      ),
    });
  if (m === "bitwarden")
    return tn(
      "Bitwarden or a self-hosted Vaultwarden: Account settings › Security › Keys › View API key ({how}). Best a separate account for agents, with only the folder or collection they may use. Only items in the folder, collection or organization you name are ever read.",
      {
        how: (
          <a href="https://bitwarden.com/help/personal-api-key/" target="_blank" rel="noreferrer">
            {tr("how")}
          </a>
        ),
      },
    );
  return tr("A KeePass database (.kdbx) on this server, e.g. one you keep in sync with KeePassXC. Only entries in the group you name are ever read; the recycle bin and old versions never.");
}

export function PasswordsPage({ flash, top }: { flash: (text: string) => void; /** right under the title: the row that opens Keys */ top?: ReactNode }) {
  const tr = useT();
  const tn = useTN();
  const [page, reload] = useSiteLogins();
  const [manager, setManager] = useState<Manager>("onepassword");
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmUi, ask] = useConfirm();
  // Read from the fields when a button is pressed too (an agent's computer use may set a value without an input event).
  const refs = useRef<Record<string, HTMLInputElement | null>>({});
  const [pw, loadPw] = usePwPage();
  // A page inside Passwords, like Keys: the connected password managers, or the devices that hold the keys.
  const [sub, setSub] = useState<null | "connections" | "devices">(null);
  const [openSlug, setOpenSlug] = useState<string | null>(null);
  // The Add panel: its four ways in (a new vault, an import, a connected password manager, a copy of one), and the step open.
  const [add, setAdd] = useState<null | "menu" | "new" | "import" | "connect" | "copy">(null);
  useVaultAction((kind) => {
    if (kind === "computer") return (setOpenSlug(null), setAdd(null), setSub("devices"));
    setOpenSlug(null);
    setSub(null);
    setAdd(kind);
  });

  if (!page)
    return (
      <>
        <SetTitle title={tr("Passwords and keys")} />
        {top}
        <SetGroup title={tr("Your vaults")}>
          <SkeletonRows variant="settings" rows={2} label={tr("Loading…")} leading="icon" trailing="badge" />
        </SetGroup>
        <SetGroup title={tr("Connected password managers")}>
          <SkeletonRows variant="settings" rows={2} label={tr("Loading…")} leading="icon" trailing="badge" />
        </SetGroup>
      </>
    );
  if (!page.available)
    return (
      <>
        <SetTitle title={tr("Passwords and keys")} />
        {top}
        <SetGroup note={tr("Website logins from your password manager work when agents run on a server.")}>{null}</SetGroup>
      </>
    );

  const fields = FIELDS[manager];
  const valOf = (k: string) => (refs.current[k]?.value ?? vals[k] ?? "").trim();
  const clearSecrets = () => {
    // Secrets leave the page either way: they are on the server now, or they have to be typed again.
    const next = { ...vals };
    for (const [k, , secret] of fields) if (secret) {
      delete next[k];
      if (refs.current[k]) refs.current[k]!.value = "";
    }
    setVals(next);
  };
  const add_ = () => {
    const missing = fields.find(([k, , , optional]) => !optional && !valOf(k));
    if (missing) return setError(tr("{field} is missing.", { field: tr(missing[1]) }));
    if (manager === "keepassxc" && !valOf("password") && !valOf("keyFile")) return setError(tr("A password or a key file is needed."));
    const n = valOf("name");
    setBusy(true);
    setError("");
    const call =
      manager === "onepassword"
        ? api.siteLoginsAddFree(n, valOf("token"))
        : api.siteLoginsAddFreeOther(
            manager,
            n,
            manager === "bitwarden" ? valOf("server") || "https://vault.bitwarden.com" : valOf("file"),
            Object.fromEntries(fields.filter(([k]) => k !== "name").map(([k]) => [k, valOf(k)]).filter(([, v]) => v)),
          );
    call
      .then((r) => {
        setVals({});
        for (const k of Object.keys(refs.current)) if (refs.current[k]) refs.current[k]!.value = "";
        flash(tr("{name} added: {n} logins agents can use.", { name: r.vault.name, n: r.vault.items ?? 0 }));
        setAdd(null);
        reload();
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => {
        clearSecrets();
        setBusy(false);
      });
  };
  const remove = async (slug: string, vault: string, m: Manager) => {
    if (!(await ask({ title: tr("Remove {name}?", { name: vault }), body: tr("Taskdesk forgets this vault and its key. Nothing in the password manager is deleted."), action: tr("Remove") }))) return;
    api
      .siteLoginsRemove(slug)
      .then(() => (flash(m === "onepassword" ? tr("{name} removed. Delete its service account in 1Password too.", { name: vault }) : m === "bitwarden" ? tr("{name} removed. Rotate the API key in Bitwarden too.", { name: vault }) : tr("{name} removed.", { name: vault })), reload()))
      .catch((e) => flash((e as Error).message));
  };

  const tierText = (t: string) => tr(t === "free" ? "Fills at once" : t === "request" ? "Asks you each time" : "Asks you per item");
  const connected = page.vaults.filter((v) => v.manager !== "taskdesk");
  const own = pw?.available ? pw : null;
  const vaults = own ? loginVaults(own) : [];
  const openVault = own && openSlug ? vaults.find((v) => v.slug === openSlug) : undefined;
  if (own && openVault)
    return <VaultPage key={openVault.slug} vault={openVault} all={vaults} flash={flash} reload={loadPw} onBack={() => setOpenSlug(null)} phone={hasDevices(own)} />;
  const canCopy = !!own && vaults.length > 0 && own.connected.some((c) => c.tier === "free");
  const close = () => (setAdd(null), setError(""));
  const ways: { id: "new" | "import" | "connect" | "copy"; title: string; sub: string; off?: boolean }[] = [
    ...(own ? [{ id: "new" as const, title: tr("New vault"), sub: tr("Start empty and add logins yourself") }] : []),
    ...(own ? [{ id: "import" as const, title: tr("Import from a file"), sub: tr("The export file of another password manager"), off: !vaults.length }] : []),
    { id: "connect", title: tr("Connect a password manager"), sub: tr("1Password, Bitwarden or KeePassXC, read live") },
    ...(canCopy ? [{ id: "copy" as const, title: tr("Copy a connected vault in"), sub: tr("Once, or kept in sync") }] : []),
  ];
  const addPanel = add && (
    <SetGroup
      title={add === "menu" ? tr("Add") : (ways.find((w) => w.id === add)?.title ?? tr("Add"))}
      actions={
        <>
          {add !== "menu" && (
            <Button variant="ghost" size="sm" onClick={() => (setAdd("menu"), setError(""))}>
              ‹ {tr("Back")}
            </Button>
          )}
          <Button variant="ghost" size="sm" kbd="Esc" onClick={close}>
            {tr("Cancel")}
          </Button>
        </>
      }
      note={add === "connect" ? <>{howOf(manager, tr, tn)} {tr("Put only logins there that agents may use without asking you. Passwords and keys are checked, kept on this server only, and never shown or sent back.")}</> : undefined}
    >
      {add === "menu" && (
        <div className="pw-add-grid">
          {ways.map((w) => (
            <Card key={w.id} className="pw-add-card" disabled={w.off} onClick={() => setAdd(w.id)} data-tip={w.off ? tr("Make a vault first") : undefined}>
              <b>{w.title}</b>
              <span className="muted small">{w.sub}</span>
            </Card>
          ))}
        </div>
      )}
      {add === "new" && own && (
        <NewVault phone={hasDevices(own)} onDone={(slug) => (setAdd(null), slug && (loadPw(), setOpenSlug(slug)))} flash={flash} />
      )}
      {add === "import" && own && vaults.length > 0 && <ImportFile page={own} onClose={close} flash={flash} reload={loadPw} />}
      {add === "copy" && own && <CopyForm page={own} flash={flash} reload={loadPw} onDone={close} />}
      {add === "connect" && (
        <div className="pw-form">
          <Segmented label={tr("Password manager")} value={manager} onChange={(m) => (setManager(m), setError(""))} options={(Object.keys(LABEL) as Manager[]).map((m) => ({ value: m, label: LABEL[m] }))} />
          <div className="team-keyform" style={fields.length > 2 ? { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 } : undefined}>
            {fields.map(([k, placeholder, secret, optional], i) => (
              <Input
                key={`${manager}-${k}`}
                ref={(el) => {
                  refs.current[k] = el;
                }}
                type={secret ? "password" : "text"}
                value={vals[k] ?? ""}
                onChange={(e) => setVals({ ...vals, [k]: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  const next = fields[i + 1];
                  if (next) refs.current[next[0]]?.focus();
                  else add_();
                }}
                className="plain"
                placeholder={optional ? tr("{field} (optional)", { field: tr(placeholder) }) : tr(placeholder)}
                spellCheck={false}
                autoComplete={secret ? "new-password" : "off"}
                aria-label={tr(placeholder)}
              />
            ))}
            <Button variant="primary" size="sm" style={fields.length > 2 ? { justifySelf: "end" } : undefined} disabled={busy} onClick={add_} aria-label={tr("Add the vault")} kbd="↵">
              {tr(busy ? "Checking…" : "Add")}
            </Button>
          </div>
          {error && <Notice tone="danger" inline>{error}</Notice>}
        </div>
      )}
    </SetGroup>
  );
  const connectionsGroup = (
    <SetGroup
      foot={tr("Logins stay in that app and Taskdesk reads them from there. Agents never see a password or a card number: Taskdesk types them into the page. Copy a connected vault into one of yours above to stop depending on it.")}
      actions={
        <Button size="sm" onClick={() => (setSub(null), setAdd("connect"))} tip={tr("1Password, Bitwarden or KeePassXC, a vault that fills at once")}>
          {tr("Connect")}
        </Button>
      }
      title={tr("Connected password managers")}
    >
      {confirmUi}
      {connected.length === 0 && <SetRow label={tr("None connected")}>{tr("Optional")}</SetRow>}
      {connected.map((v) => ({ ...v, manager: (v.manager ?? "onepassword") as Manager })).map((v) => {
        const app = PW_APPS.find((a) => a.id === APP[v.manager]);
        const level = `${tierText(v.tier)} · ${tr(v.tier === "free" ? "Free: agents use these logins without asking you" : "On request: you approve on your phone or computer (fingerprint or face)")}`;
        return (
          <div key={v.slug} className="mrow set-row pwl-row">
            <span className="pwl-lead" data-tip={LABEL[v.manager]} aria-label={LABEL[v.manager]} role="img">
              {app && <PwAppLogo app={app} size={22} />}
            </span>
            <span className="pwl-who">
              <span className="set-label-text pwl-name" title={v.name}>{v.name}</span>
            </span>
            <span className="pwl-cells">
              <PwNum n={v.items} tip={tr("{n} logins", { n: v.items ?? 0 })}><I.key /></PwNum>
              <PwCell tip={level}>
                {v.tier === "free" ? <I.zap /> : <I.fingerprint />}
                {v.tier !== "free" && v.tier !== "request" && <span className="pwl-one">1</span>}
              </PwCell>
              <span className="pwl-end">
                <IconButton size="sm" onClick={() => void remove(v.slug, v.name, v.manager)} label={tr("Remove {name}", { name: v.name })} tip={tr("Remove {name}", { name: v.name })}>
                  <I.trash />
                </IconButton>
              </span>
            </span>
          </div>
        );
      })}
      {own && <SyncRows page={own} reload={loadPw} />}
    </SetGroup>
  );
  if (sub === "connections")
    return (
      <>
        <BackTo label={tr("Passwords and keys")} onBack={() => setSub(null)} />
        <SetTitle title={tr("Connections")} />
        {connectionsGroup}
      </>
    );
  if (sub === "devices" && own)
    return (
      <>
        <BackTo label={tr("Passwords and keys")} onBack={() => setSub(null)} />
        <SetTitle title={tr("Devices")} />
        <Devices page={own} flash={flash} reload={loadPw} />
      </>
    );
  const computers = own?.computers?.length ?? 0;
  return (
    <>
      <SetTitle title={tr("Passwords and keys")}>
        {!add && (
          <Button variant="primary" size="sm" kbd="N" onClick={() => setAdd("menu")} tip={tr("A new vault, an import, a connected password manager · N")}>
            {tr("Add")}
          </Button>
        )}
      </SetTitle>
      {top}
      {addPanel}
      {!add && (
        <>
          {own ? (
            <VaultList page={own} onOpen={setOpenSlug} onAdd={() => setAdd("new")} />
          ) : pw === null ? (
            <SetGroup title={tr("Your vaults")}>
              <SkeletonRows variant="settings" rows={2} label={tr("Loading…")} leading="icon" trailing="badge" />
            </SetGroup>
          ) : null}
          <SubpageRow label={tr("Connections")} status={connected.length ? tr("{n} connected", { n: connected.length }) : tr("1Password, Bitwarden or KeePassXC")} onOpen={() => setSub("connections")} />
          {own && <SubpageRow label={tr("Devices")} status={[own.phone ? tr("Phone ready") : tr("Phone not set up"), computers ? tr("{n} computers", { n: computers }) : ""].filter(Boolean).join(" · ")} onOpen={() => setSub("devices")} />}
        </>
      )}
    </>
  );
}
