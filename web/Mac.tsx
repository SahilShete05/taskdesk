// The Mac channel in the web UI (server mode, server/macchannel.ts): a Mac command on a question card ("Run on computer",
// or "Approve for later" while the Mac is away), the person's Mac state, and ⇧D: pair the Mac, the log of what ran.
// An agent's run_on_mac asks on a card (Run on my computer / Always run on my computer / Don't run) unless the person switched on
// "Run on my computer without asking" here (or with "Always run on my computer" on a card).
import { ariaKeys } from "./keys.ts";
import { Button, IconButton } from "./ui/parts.tsx";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { record } from "./undo.ts";
import { api, type ChromeBridgeStatus, type Command, type ChatEvent, type MacGuardState, type MacPage, type SiteLoginsPage, type UseMac } from "./api.ts";
import { ago } from "./md.tsx";
import { I } from "./icons.tsx";
import { CloseButton, Surface, keyAway } from './surface.tsx';
import { RowMenu, rowMenuOpen } from './RowMenu.tsx';
import { clientOs, computerLabel, computerName } from "./device.ts";
import { approvalWays, approvalKey } from "./approvalways.ts";
import { inOverlay, isTyping } from './typing.ts';
import { Badge, Dot, Notice, Segmented, Select, Skeleton, Switch, Kbd, Shimmer } from "./ui.tsx";
import { getLang, t, useT, useTN } from './i18n.ts';
import { buttonClass } from './ui/classes.ts';
import { Button as UiButton } from "./components/ui/button.tsx";
import { Input } from "./components/ui/input.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./components/ui/collapsible.tsx";
import { Label } from "./components/ui/label.tsx";
import { SetGroup, SetRow } from "./Settings.tsx";
import { LiveAccesses } from "./LiveAccess.tsx";

/** A paired computer's platform as an icon before its name, its word in the tooltip (translated at render). */
const PLATFORM_ICON: Record<"mac" | "windows" | "linux", ReactNode> = { mac: <I.apple />, windows: <I.windows />, linux: <I.monitor /> };
const PLATFORM_TEXT: Record<"mac" | "windows" | "linux", string> = { mac: "Mac", windows: "Windows PC", linux: "Linux computer" };

type Ev<K extends ChatEvent["kind"]> = Extract<ChatEvent, { kind: K }>;
export const MAC_EVENT = "taskdesk:mac";
/** App fires it when the server says the person's Chrome extension connected, disconnected, or tab claims changed. */
export const CHROME_BRIDGE_EVENT = "taskdesk:chromebridge";
/** App fires it when the server says the person's website-login requests or Mac key changed. */
export const SITE_LOGINS_EVENT = "taskdesk:site-logins";
const inElectron = navigator.userAgent.includes("Electron");

/** The person's website logins (requests, the Mac's key), refreshed on SITE_LOGINS_EVENT. */
export function useSiteLogins(enabled = true): [SiteLoginsPage | null, () => void] {
  const [p, setP] = useState<SiteLoginsPage | null>(null);
  const load = useCallback(() => void api.siteLogins().then(setP).catch(() => {}), []);
  useEffect(() => {
    if (!enabled) return;
    load();
    window.addEventListener(SITE_LOGINS_EVENT, load);
    // The computer connected, left or switched its guard: whether it can approve (`onMac`) changed with it. Without
    // this a request made while the computer was still connecting kept "Open on phone" after its Touch ID came up.
    window.addEventListener(MAC_EVENT, load);
    return () => {
      window.removeEventListener(SITE_LOGINS_EVENT, load);
      window.removeEventListener(MAC_EVENT, load);
    };
  }, [load, enabled]);
  return [p, load];
}

export function useApprovalPrompts(enabled: boolean) {
  const [page] = useSiteLogins(enabled);
  const [later, setLater] = useState<Set<string>>(() => new Set());
  const visible = useMemo(() => page?.available
    ? [...page.requests, ...(page.phoneOnly ?? [])].filter((r) => !later.has(approvalKey(r)))
    : [], [page, later]);
  const putOff = useCallback((id: string) => {
    const request = visible.find((r) => r.id === id);
    if (request) setLater((prev) => new Set(prev).add(approvalKey(request)));
  }, [visible]);
  useEffect(() => {
    if (!page?.available) return;
    const active = new Set([...page.requests, ...(page.phoneOnly ?? [])].map(approvalKey));
    setLater((prev) => [...prev].every((key) => active.has(key)) ? prev : new Set([...prev].filter((key) => active.has(key))));
  }, [page]);
  useEffect(() => {
    if (!visible.length) return;
    const key = (e: KeyboardEvent) => {
      if (e.code !== "KeyL" || !e.altKey || e.ctrlKey || e.shiftKey || e.metaKey || e.repeat || e.defaultPrevented || keyAway() || isTyping(e)) return;
      e.preventDefault();
      putOff(visible[0].id);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [visible, putOff]);
  return useMemo(() => ({ page, visible, putOff }), [page, visible, putOff]);
}

/** The app's card for open approvals (website logins, cards, 1Password changes, protected accounts, SMS codes). Each
 *  has a button that opens the approval itself: "Approve with Touch ID" shows the computer's own dialog (when it can
 *  approve it; Windows Hello on Windows), "Open on phone" sends the phone a push that opens its Face ID approval. The web app itself cannot
 *  approve (only the two devices can open the tokens). */
export function SiteLoginRequests({ taskId, prompts }: { taskId?: string; prompts?: ReturnType<typeof useApprovalPrompts> }) {
  const tr = useT();
  const [chatPage] = useSiteLogins(!prompts);
  const page = prompts ? prompts.page : chatPage;
  const [note, setNote] = useState<{ id: string; ok: boolean; text: string } | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // The button whose call runs ("<id>:phone", "<id>:mac", "<id>:deny"): it shimmers until the answer comes.
  const [working, setWorking] = useState<string | null>(null);
  // In a task's chat (taskId): only that task's approvals, as a card right above the reply box.
  const include = (r: { taskId: string; id: string }) => taskId ? r.taskId === taskId : !!prompts?.visible.some((v) => v.id === r.id);
  const p = page?.available ? { ...page, requests: page.requests.filter(include), phoneOnly: (page.phoneOnly ?? []).filter(include) } : page;
  if (!p?.available || (!p.requests.length && !p.phoneOnly?.length)) return null;
  const run = (id: string, fn: () => Promise<{ ok: boolean }>, ok: string, bad: string, what = "") => {
    setWorking(`${id}:${what}`);
    void fn()
      .then((x) => setNote({ id, ok: x.ok, text: x.ok ? ok : bad }))
      .catch((e) => setNote({ id, ok: false, text: (e as Error).message }))
      .finally(() => setWorking(null));
  };
  const laterButton = (id: string) => prompts && (
    <Button size="sm" disabled={!!working} tip={tr("Hide here and keep the request in its chat") + (prompts.visible[0]?.id === id ? " · ⌥L" : "")} onClick={() => prompts.putOff(id)}>
      <I.clock /> {tr("Later")}
    </Button>
  );
  const phoneButton = (id: string) => (
    <Button size="sm" busy={working === `${id}:phone`} tip={tr("Send your phone a notification that opens this approval (fingerprint or face)")} onClick={() => run(id, () => api.siteLoginsAskPhone(id), tr("Sent to your phone: tap the notification, then Approve (fingerprint or face)."), tr("Your phone did not get it: open Taskdesk on the phone (Settings › Passwords and keys)."), "phone")}>
      <I.phone /> {tr("Open on phone")}
    </Button>
  );
  const detail = (id: string, text: string) => (
    <Collapsible className="login-request-more" open={!!open[id]} onOpenChange={(v) => setOpen((o) => ({ ...o, [id]: v }))}>
      <CollapsibleTrigger className="login-request-toggle">{tr(open[id] ? "Hide details" : "Show details")}</CollapsibleTrigger>
      <CollapsibleContent asChild>
        <span className="hint login-request-detail">{text}</span>
      </CollapsibleContent>
    </Collapsible>
  );
  const dismissButton = (id: string) => (
    <IconButton size="sm" className="login-request-x" label={tr("Remove")} tip={tr("Remove this request: the agent is told no")} disabled={working === `${id}:deny`} onClick={() => run(id, () => api.siteLoginsDeny(id), tr("Removed."), tr("Could not remove it."), "deny")}>
      <I.close />
    </IconButton>
  );
  const head = (id: string, title: string) => (
    <span className="login-request-head"><b>{title}</b>{dismissButton(id)}</span>
  );
  const ways = (onMac?: boolean) => approvalWays(!!onMac, inElectron, clientOs());
  const status = (id: string) => note?.id === id && (note.ok ? <div className="hint">{note.text}</div> : <Notice tone="danger" inline>{note.text}</Notice>);
  return (
    <div className={`login-requests${taskId ? " in-chat" : ""}`} aria-label={tr("Approvals")}>
      {p.requests.map((r) => (
        <div className="login-request" key={r.id}>
          <span className="login-request-main">
            {head(r.id, r.kind === "change" ? tr("Change in 1Password?") : r.kind === "card" ? (r.amount ? tr("Pay on {sites} ({amount})?", { sites: r.sites.join(", "), amount: r.amount }) : tr("Pay on {sites}?", { sites: r.sites.join(", ") })) : r.kind === "secret" ? tr("Use {sites}?", { sites: r.sites.join(", ") }) : tr("Login for {sites}?", { sites: r.sites.join(", ") }))}
            {detail(r.id, `${r.taskTitle} · ${r.items.join(", ")} · ${r.reason}`)}
          </span>
          <span className="login-request-actions">
            {ways(r.onMac).computer && (
              <Button variant="primary" size="sm" busy={working === `${r.id}:mac`} tip={tr("Approve with fingerprint or face: shows the unlock dialog on your computer now")} onClick={() => run(r.id, () => api.siteLoginsAskMac(r.id), tr("Sent to your computer: the unlock dialog opens there in a moment."), tr("Your computer is not connected or cannot approve this: use the phone."), "mac")}>
                <I.fingerprint /> {tr(ways(r.onMac).computer!)}
              </Button>
            )}
            {/* In the desktop app, the computer's own dialog is the way: no phone button next to it (approvalways.ts). */}
            {ways(r.onMac).phone && phoneButton(r.id)}
            {laterButton(r.id)}
          </span>
          {r.macError ? <Notice tone="danger" inline>{r.macError}</Notice> : status(r.id)}
        </div>
      ))}
      {(p.phoneOnly ?? []).map((r) => (
        <div className="login-request" key={r.id}>
          <span className="login-request-main">
            {head(r.id, tr(r.kind === "sms" ? "SMS code?" : r.kind === "connector" ? "Connector access?" : "Protected account?"))}
            {detail(r.id, `${r.taskTitle} · ${r.what} · ${r.reason}`)}
          </span>
          <span className="hint">{tr(r.kind === "sms" ? "Only your phone can approve this: the code arrives there." : r.kind === "connector" ? "Only your phone can approve this: the connector asks you there." : "Only your phone can approve this: the sign-in lives there.")}</span>
          <span className="login-request-actions">{phoneButton(r.id)}{laterButton(r.id)}</span>
          {status(r.id)}
        </div>
      ))}
    </div>
  );
}

/** Your Chrome (server/chromebridge.ts): the Taskdesk extension from the Chrome Web Store connects with a one-time code
 *  (its own confirm page asks the person); live tab/claim status; the developer install (onto the paired computer, or a
 *  preconfigured ZIP) stays in the row's menu. */
function ChromeBridgeRow({ online }: { online: boolean }) {
  const tr = useT();
  const [st, setSt] = useState<ChromeBridgeStatus | null>(null);
  const [busy, setBusy] = useState<"install" | "reload" | "rotate" | "download" | "code" | null>(null);
  const [offer, setOffer] = useState<{ pasteCode: string; opened: boolean } | null>(null);
  const [steps, setSteps] = useState<{ dir: string; opened: boolean; mode: "mac" | "zip" } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(() => {
    api.chromeBridge().then((next) => {
      setSt(next);
      if (next.connected) {
        setSteps(null);
        setOffer(null);
      }
    }).catch(() => {});
  }, []);

  useEffect(() => {
    load();
    window.addEventListener(CHROME_BRIDGE_EVENT, load);
    return () => window.removeEventListener(CHROME_BRIDGE_EVENT, load);
  }, [load]);

  const install = async () => {
    setBusy("install");
    setMsg(null);
    try {
      const r = await api.chromeBridgeInstall();
      setSt((prev) => ({ ...(prev ?? { macOnline: online, dir: r.dir, serverUrl: "" }), ...r.status, dir: r.dir }));
      if (r.reloaded) {
        setMsg({ ok: true, text: tr("Extension updated and reloaded in Chrome.") });
      } else {
        setSteps({ dir: r.dir, opened: r.openedChrome, mode: "mac" });
      }
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
      load();
    }
  };

  const download = async () => {
    setBusy("download");
    setMsg(null);
    try {
      await api.chromeBridgeDownload();
      setSteps({ dir: "taskdesk-chrome-extension", opened: false, mode: "zip" });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const reloadExt = async () => {
    setBusy("reload");
    setMsg(null);
    try {
      const r = await api.chromeBridgeReload();
      setMsg({ ok: r.ok, text: tr(r.ok ? "Reload sent to Chrome." : "Chrome extension is not connected.") });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    setBusy("rotate");
    setMsg(null);
    try {
      const r = await api.chromeBridgeRotate();
      setSt((prev) => (prev ? { ...prev, ...r.status } : null));
      setSteps(null);
      setMsg({ ok: true, text: tr("Disconnected and rotated the token. Click Connect to link again.") });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  // Connect: a one-time code; with the store id known, the extension's confirm page opens right away.
  const connectCode = async () => {
    setBusy("code");
    setMsg(null);
    try {
      const o = await api.chromeBridgeCode();
      const opened = !!o.connectUrl && !!window.open(o.connectUrl, "_blank", "noopener");
      setOffer({ pasteCode: o.pasteCode, opened });
      setSteps(null);
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const copyPath = (text: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }).catch(() => {});
  };

  const connected = !!st?.connected;
  const tabLabel = st?.tabCount != null ? tr(st.tabCount === 1 ? "{n} tab" : "{n} tabs", { n: st.tabCount }) : "";
  const claimLabel = st?.claims.length ? tr("{n} in use", { n: st.claims.length }) : "";
  const badgeText = connected ? [tr("Connected"), tabLabel, claimLabel].filter(Boolean).join(" · ") : tr("Not connected");
  const tip = connected
    ? tr("Agents can use your real Chrome tabs in the background through browser_mac ({version}). Each tab is claimed by one agent at a time.", { version: `${st?.version || "Chrome"}${st?.extensionVersion ? `, ${tr("extension v{v}", { v: st.extensionVersion })}` : ""}` })
    : tr("Lets agents see and drive your real Chrome tabs in the background through browser_mac (several agents at once, per-tab claims, never steals focus).");

  const storeUrl = st?.storeUrl || "";
  const menuItems = [
    ...(!connected ? [{ label: tr("Copy connect code"), run: () => void connectCode() }] : []),
    // One developer-install item: the paired computer writes the files when it is online, else the ZIP is downloaded.
    { label: connected && online ? tr("Update & reload extension") : tr("Developer install (load unpacked)"), run: () => void (online ? install() : download()) },
    ...(connected ? [{ label: tr("Reload extension"), run: () => void reloadExt() }] : []),
    ...(connected ? [{ label: tr("Disconnect Chrome"), danger: true, confirmTitle: tr("Disconnect Chrome?"), confirm: tr("Agents lose the Chrome connection until you connect it again. Its token is replaced."), run: () => void disconnect() }] : []),
  ];

  return (
    <div className="mrow" data-tip={tip}>
      <div className="mrow-main">
        <span className={`team-state ${connected ? "ok" : "wait"}`} />
        <span className="set-label">{tr("Your Chrome")}</span>
        <Badge tone={connected ? "ok" : "neutral"}>{badgeText}</Badge>
        {!connected && storeUrl && (
          <UiButton asChild variant="outline" size="sm" className={buttonClass("outline", "sm")}>
            <a href={storeUrl} target="_blank" rel="noreferrer" data-tip={tr(st?.storeChannel === "beta" ? "Install Taskdesk Beta from the Chrome Web Store: this server is on the beta channel, so it gets new versions first" : "Install the Taskdesk extension from the Chrome Web Store")}>
              {tr("Add to Chrome")}
            </a>
          </UiButton>
        )}
        {!connected && (
          <Button variant="primary" size="sm" busy={busy === "code"} disabled={!!busy && busy !== "code"} onClick={() => void connectCode()} tip={tr("Makes a one-time connect code (10 minutes). The extension asks you before it connects")}>
            {tr("Connect")}
          </Button>
        )}
        <RowMenu label={tr("Your Chrome")} items={menuItems} />
        {busy && connected && <Shimmer className="small">{tr("Working…")}</Shimmer>}
      </div>
      {connected && st?.legacyExtension && (
        <div className="mrow-note">
          {tr("Taskdesk for Chrome moved to a new Chrome Web Store listing. This one gets no more updates: install the new one, then connect it and remove the old one in chrome://extensions.")}{" "}
          <a href={storeUrl || "https://chromewebstore.google.com/detail/ljjadddbmdjmcoiiekinpfhlcpadgmeh"} target="_blank" rel="noreferrer">{tr("Open the new listing")}</a>
        </div>
      )}
      {connected && st && st.claims.length > 0 && (
        <div className="mrow-note muted">
          {tr("In use: {list}", { list: st.claims.map((c) => `${c.label || tr("agent #{id}", { id: c.cid })}${c.title ? ` (${c.title})` : ""}`).join(" · ") })}
        </div>
      )}
      {offer && !connected && (
        <div className="mrow-note">
          <div>
            {tr(offer.opened
              ? "Confirm in the Chrome tab that opened. No tab? Click the Taskdesk button in Chrome's toolbar and paste this code (valid 10 minutes, once):"
              : storeUrl
                ? "Click the Taskdesk button in Chrome's toolbar and paste this code (valid 10 minutes, once):"
                : "Install the Taskdesk extension, click its button in Chrome's toolbar and paste this code (valid 10 minutes, once):")}
          </div>
          <div className="cmd-box" style={{ marginTop: 6 }}>
            <code>{offer.pasteCode}</code>
            <IconButton onClick={() => copyPath(offer.pasteCode)} tip={tr(copied ? "Copied" : "Copy connect code")} label={tr("Copy connect code")}>
              {copied ? <I.check /> : <I.copy />}
            </IconButton>
          </div>
        </div>
      )}
      {steps && !connected && (
        <div className="mrow-note">
          <div>
            {tr(steps.mode === "mac"
              ? steps.opened
                ? "Extension ready. In the Chrome window that opened: 1) switch on Developer mode (top right), 2) drag the chrome-extension folder from Finder onto the page (or click Load unpacked)."
                : "Extension files written. Open chrome://extensions in Chrome, switch on Developer mode (top right), and click Load unpacked on:"
              : "Unzip taskdesk-chrome-extension.zip, open chrome://extensions in Chrome, switch on Developer mode (top right), and click Load unpacked on that folder.")}
          </div>
          {steps.mode === "mac" && (
            <div className="cmd-box" style={{ marginTop: 6 }}>
              <code>{steps.dir}</code>
              <IconButton onClick={() => copyPath(steps.dir)} tip={tr(copied ? "Copied" : "Copy path")} label={tr("Copy extension folder path")}>
                {copied ? <I.check /> : <I.copy />}
              </IconButton>
            </div>
          )}
        </div>
      )}
      {msg && <div className={`mrow-note ${msg.ok ? "" : "bad"}`}>{msg.text}</div>}
    </div>
  );
}

/** ⇧D's part for website logins: whether this Mac approves on-request logins with Touch ID. No step of its own: pairing
 *  the iPhone with the Mac (iPhone → Settings › Your Mac) adds it. */
export function MacLogins() {
  const tr = useT();
  const [p, reload] = useSiteLogins();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!p?.available || !p.vaults.some((v) => v.tier === "request")) return null;
  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setMsg(null);
    try {
      setMsg({ ok: true, text: await fn() });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
      reload();
    }
  };
  const missing = p.mac ? p.vaults.filter((v) => v.tier === "request" && !v.sealedMac) : [];
  const tip = p.mac
    ? `${tr("Unlock on {host} approves logins on request · key {code}", { host: computerLabel(p.mac), code: p.mac.code })}${missing.length ? ` · ${tr("not yet for {names} (run the setup again)", { names: missing.map((v) => v.name).join(", ") })}` : ""}`
    : p.macToAdd
      ? tr("Open Taskdesk on your phone (Settings › Your computer) and confirm with your fingerprint or face")
      : tr("Link the phone app with this computer (Settings › Your computer): then approving on this computer works too");
  return (
    <div className="mrow" data-tip={tip}>
      <div className="mrow-main">
        <span className={`team-state ${p.mac ? "ok" : p.macToAdd ? "wait" : "bad"}`} />
        <span className="set-label">{tr("Website logins")}</span>
        <Badge tone={p.mac ? (missing.length ? "bad" : "ok") : "neutral"}>{tr(p.mac ? (missing.length ? "Not all vaults" : "On this computer") : p.macToAdd ? "Waits for your phone" : "Phone only")}</Badge>
        <RowMenu
          label={tr("Website logins")}
          items={p.mac ? [{ label: tr("Remove this computer"), danger: true, confirmTitle: tr("Remove this computer from website logins?"), confirm: tr("Its copies of your passwords are deleted. Your other devices keep approving."), run: () => void run(async () => (await api.siteLoginsRemoveMac(p.mac?.publicKey), tr("Removed: its copies are gone, your other devices keep approving. Pair again on the phone to add it back."))) }] : []}
        />
        {busy && <Shimmer className="small">{tr("Working…")}</Shimmer>}
      </div>
      {msg && <div className={`mrow-note ${msg.ok ? "" : "bad"}`}>{msg.text}</div>}
    </div>
  );
}

/** Which waiting computer's notice the person hid in the sidebar (this device): it stays hidden until another one asks. */
const HIDDEN_PENDING = "macPendingHidden";

/**
 * The sidebar's "<computer> waits for your OK": Allow and Not mine right there, × hides it (⇧D still lists it). A
 * computer that joined with the person's own code never shows it (macchannel.ts pairs it at once); this is for one
 * that joined some other way.
 */
export function PendingComputerNotice({ onOpen }: { onOpen: () => void }) {
  const tr = useT();
  const mac = useMac();
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(HIDDEN_PENDING) ?? "";
    } catch {
      return "";
    }
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const p = mac?.side === "server" ? mac.pending : null;
  if (!p || p.id === hidden) return null;
  const name = computerLabel(p);
  const answer = async (allow: boolean) => {
    setBusy(true);
    setError("");
    try {
      await api.macPairing(allow, p.id);
      await refreshMac();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const hide = () => {
    setHidden(p.id);
    try {
      localStorage.setItem(HIDDEN_PENDING, p.id);
    } catch {
      // private browsing: hidden for this session only
    }
  };
  return (
    <div className="login-requests" aria-label={tr("Computer waiting for your OK")}>
      <div className="login-request">
        <span className="login-request-head">
          <b>{tr("{name} waits for your OK to run your chats", { name })}</b>
          <IconButton size="sm" className="login-request-x" label={tr("Hide")} tip={tr("Hide this notice (Your computer, ⇧D, still lists it)")} onClick={hide}>
            <I.close />
          </IconButton>
        </span>
        <span className="login-request-actions">
          <Button size="sm" variant="primary" disabled={busy} tip={tr("It is yours: agents can run commands on it")} onClick={() => void answer(true)}>
            {tr("Allow")}
          </Button>
          <Button size="sm" disabled={busy} tip={tr("Not yours: it stops asking (you can still allow it in Your computer)")} onClick={() => void answer(false)}>
            {tr("Not mine")}
          </Button>
          <Button size="sm" tip={tr("Your computer · ⇧D")} kbd="⇧D" onClick={onOpen}>
            {tr("Details")}
          </Button>
        </span>
        {error && <Notice tone="danger" inline>{error}</Notice>}
      </div>
    </div>
  );
}

// One shared copy of the Mac state; App fires MAC_EVENT when the server says it changed.
let cache: MacPage | null = null;
let loading: Promise<void> | null = null;
const subs = new Set<(p: MacPage | null) => void>();
export function refreshMac() {
  loading ??= api
    .mac()
    .then((p) => {
      cache = p;
      for (const f of subs) f(p);
    })
    .catch(() => {})
    .finally(() => (loading = null));
  return loading;
}
if (typeof window !== "undefined") window.addEventListener(MAC_EVENT, () => void refreshMac());

export function useMac(): MacPage | null {
  const [p, setP] = useState(cache);
  useEffect(() => {
    subs.add(setP);
    if (!cache) void refreshMac();
    return () => void subs.delete(setP);
  }, []);
  return p;
}

const macOnline = (p: MacPage | null) => p?.side === "server" && p.online;

/** On a past card's command that never ran: the card was answered by a message, not by running it. */
export function NotRun() {
  const tr = useT();
  return (
    <Badge tone="warn" size="sm" className="not-run" tip={tr("The card was answered without running this command")}>
      {tr("Command not run")}
    </Badge>
  );
}

/** A command of a card that runs on the person's Mac. */
export function MacCmd({
  c,
  run,
  state,
  n,
  live,
  can,
  tip,
  onRun,
  cardButtons,
  notRun,
}: {
  c: Command;
  run?: Ev<"command">;
  state?: { state: "queued" | "running"; by: string };
  n: number | null;
  live: boolean;
  can: boolean;
  tip: string;
  onRun: () => void;
  /** A run_on_mac card: its options (Run on my computer / Always / Don't run) start it; the button only shows the state. */
  cardButtons?: boolean;
  /** A past card answered without this command running (a written answer): says so, so it is not taken for done. */
  notRun?: boolean;
}) {
  const tr = useT();
  const mac = useMac();
  const online = macOnline(mac);
  // Instant: the click shows the approved state at once; the service's state (or a run) takes over when it comes.
  const [clicked, setClicked] = useState<{ state: "queued" | "running"; by: string } | null>(null);
  useEffect(() => setClicked(null), [state?.state, run?.id]);
  useEffect(() => {
    if (!clicked) return;
    const t = setTimeout(() => setClicked(null), 15_000);
    return () => clearTimeout(t);
  }, [clicked]);
  const shown = state ?? clicked ?? undefined;
  const ok = run?.exitCode === 0;
  const name = mac?.side === "server" ? (mac.paired ? computerLabel({ ...mac.paired, label: mac.label ?? mac.paired.label, hostName: mac.host ?? mac.paired.hostName }) : tr("your computer")) : tr("your computer");
  const label = tr(shown?.state === "running" ? "Running on the computer…" : shown?.state === "queued" ? "Waits for the computer" : run ? "Run again on computer" : online ? "Run on computer" : "Approve for later");
  return (
    <div className={`cmd mac${run ? (ok ? " ok" : " failed") : ""}`}>
      <div className="cmd-label">
        <Badge className="mac-badge">
          <I.laptop /> {tr("Computer")}
        </Badge>
        {c.label}
        {c.secret && <Badge>{tr("secret")}</Badge>}
        {notRun && !run && !shown && <NotRun />}
        {run && (
          <span className={`cmd-state ${ok ? "ok" : "failed"}`} data-tip={tr("Last run on the computer: exit code {code}", { code: run.exitCode ?? tr("none") })}>
            {ok ? <I.check /> : <I.close />} {tr("exit {code}", { code: run.exitCode ?? "–" })}
          </span>
        )}
      </div>
      <div className="cmd-box">
        <code>{c.command}</code>
        <IconButton onClick={() => navigator.clipboard.writeText(c.command)} tip={tr("Copy")} label={tr("Copy the command")}>
          <I.copy />
        </IconButton>
        {live && (!cardButtons || shown) && (
          <Button
            size="sm"
            variant={ok || shown ? "outline" : "primary"}
            disabled={!can || !!shown}
            onClick={() => {
              setClicked({ state: online ? "running" : "queued", by: "you" });
              onRun();
            }}
            tip={
              !can
                ? tip
                : shown?.state === "queued"
                  ? shown?.by === "you" ? tr("Approved by you; runs as soon as {name} connects", { name }) : tr("Approved by {who}; runs as soon as {name} connects", { who: String(shown?.by), name })
                  : online
                    ? tr("Runs on {name} now; the agent gets the output and exit code", { name })
                    : tr("Your computer is not connected: approve it now, it runs when the computer is back")
            }
            aria-keyshortcuts={ariaKeys(!shown && n)}
          >
            {run ? <I.repeat /> : <I.play />} {shown?.state === "running" ? <span className="td-shimmer-text">{label}</span> : label} {!shown && n && <Kbd hint>{n}</Kbd>}
          </Button>
        )}
      </div>
      {live && !shown && !run && (
        <div className="mac-foot">
          <Dot tone={online ? "ok" : "muted"} /> <span className="hint">{online ? tr("{name} is connected", { name }) : tr("Computer offline")}</span>
        </div>
      )}
    </div>
  );
}

/** How long one Touch ID approval on the computer lasts (native/macguard.swift's list). */
const GUARD_WINDOWS = [0, 15, 60, 120, 240, 480, 1440];
const windowLabel = (m: number, tr: ReturnType<typeof useT>) => (m === 0 ? tr("Only this step") : m < 60 ? tr("{n} minutes", { n: m }) : m === 60 ? tr("1 hour") : tr("{n} hours", { n: m / 60 }));

/** The Computer guard, a setting of the Mac: switched there, each time with Touch ID (the server only asks). */
function MacGuard({ guard, online }: { guard: MacGuardState | null; online: boolean }) {
  const tr = useT();
  const [busy, setBusy] = useState<"on" | "off" | "forget" | "window" | null>(null);
  const [error, setError] = useState("");
  const go = async (what: "on" | "off" | "forget") => {
    setBusy(what);
    setError("");
    try {
      await (what === "forget" ? api.macGuardForget() : api.macGuard(what === "on"));
      await refreshMac();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const setWindow = async (minutes: number) => {
    setBusy("window");
    setError("");
    try {
      await api.macGuardWindow(minutes);
      await refreshMac();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const tip = !guard
    ? tr("Its state shows when the computer is connected")
    : `${guard.on ? tr(guard.paired ? "Nothing runs on the computer for the server without your approval: unlock on the computer or on your paired phone" : "Nothing runs on the computer for the server without your approval: unlock on the computer") : tr("The server runs commands, chats and tools on the computer without asking you")} · ${tr(guard.paired ? "Phone approvals on" : "Phone approvals off: phone app › Settings › Your computer › Link with your computer")}${guard.unpairQueued ? ` ${tr("(stopping, waits for the computer)")}` : ""}`;
  const can = !!guard && online && guard.setOnMac;
  return (
    <>
      <div className="mrow" data-tip={tip}>
        <div className="mrow-main">
          <span className={`team-state ${guard?.on ? "ok" : guard ? "bad" : "wait"}`} />
          <span className="set-label">{tr("Approve commands first")}</span>
          <Badge tone={guard?.on ? "ok" : "neutral"}>{!guard ? tr("Computer offline") : `${tr(guard.on ? "On" : "Off")}${guard.live === false ? ` · ${tr("offline")}` : ""}`}</Badge>
          {can && (
            <Button size="sm" variant={guard.on ? "ghost" : "primary"} busy={busy === "on" || busy === "off"} disabled={!!busy && busy !== "on" && busy !== "off"} onClick={() => void go(guard.on ? "off" : "on")} tip={tr("Your computer asks you to unlock (fingerprint, face or password); only then it changes")}>
              {tr(guard.on ? "Turn off" : "Turn on")}
            </Button>
          )}
          <RowMenu label={tr("Approve commands first")} items={can && guard.paired ? [{ label: tr("Forget the phone"), run: () => void go("forget") }] : []} />
        </div>
        {busy && busy !== "window" && <div className="mrow-note">{tr("Confirm on your computer (fingerprint, face or password)…")}</div>}
        {error && <div className="mrow-note bad">{error}</div>}
        {guard && online && !guard.setOnMac && <div className="mrow-note">{tr("Update Taskdesk on your computer to switch the guard there.")}</div>}
      </div>
      {guard?.on && can && guard.setWindow && (
        <SetRow label={tr("One approval on the computer lasts")} tip={tr("The Touch ID sheet on your computer says this time, so you see what you approve")}>
          <Select
            value={String(guard.window ?? 120)}
            ariaLabel={tr("One approval on the computer lasts")}
            disabled={!!busy}
            onChange={(v) => void setWindow(Number(v))}
            options={GUARD_WINDOWS.map((m) => ({ value: String(m), label: windowLabel(m, tr) }))}
          />
        </SetRow>
      )}
    </>
  );
}

/** ⌘K "What ran on my computer": the dialog opens with the log unfolded. */
let logWish = false;
export const openMacLog = () => void (logWish = true);

/** ⇧D: the Mac channel. */
export function MacDialog({ onClose, onImport, top, thisComputer }: { onClose: () => void; onImport?: () => void; /** right under the paired computers: Computer use */ top?: ReactNode; /** this computer's own rows (keep awake) */ thisComputer?: ReactNode }) {
  const tr = useT();
  const tn = useTN();
  const mac = useMac();
  const [error, setError] = useState("");
  const [allLog, setAllLog] = useState(false);
  // "What ran" starts folded: the log is long and only sometimes needed. W opens and closes it.
  const [logOpen, setLogOpen] = useState(() => {
    const w = logWish;
    logWish = false;
    return w;
  });
  // Instant: a click shows its result at once (this overlay); the call and the refresh run in the background.
  // A failure drops the overlay (the old state shows again) and shows the error.
  type Over = { auto?: boolean; pendingGone?: string; unpaired?: string; refusedGone?: string };
  const [over, setOver] = useState<Over>({});
  useEffect(() => void refreshMac(), []);
  const act = useCallback(async (p: () => Promise<unknown>, o: Over) => {
    setOver((x) => ({ ...x, ...o }));
    setError("");
    try {
      await p();
      await refreshMac();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOver((x) => {
        const next = { ...x };
        for (const k of Object.keys(o) as (keyof Over)[]) delete next[k];
        return next;
      });
    }
  }, []);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (keyAway() || inOverlay(e)) return;
      // An open ⓘ card takes Esc first (it closes only the card).
      if (e.key !== "Escape" || rowMenuOpen() || document.querySelector(".infotip.open")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [onClose]);

  const real = mac?.side === "server" ? mac : null;
  // Several Macs can be paired; an older server sends only `paired` (one row).
  const rows = real ? (real.macs ?? (real.paired ? [{ ...real.paired, primary: true, online: real.online, host: real.host, since: real.since }] : [])).filter((m) => over.unpaired !== "*" && m.id !== over.unpaired) : [];
  const waiting = real ? (real.pendingList ?? (real.pending ? [real.pending] : [])).filter((p) => p.id !== over.pendingGone) : [];
  const refused = real ? (real.refused ?? []).filter((p) => p.id !== over.refusedGone) : [];
  const s = real && { ...real, paired: rows[0] ?? null, online: rows.some((m) => m.online) };
  // Every desktop pairs the same way: the Taskdesk app (Mac: its local service; Windows, Linux: the desktop app).
  const pairHint = tr(clientOs() === "mac" ? "Open Taskdesk on this Mac with this server set: it asks here once." : clientOs() === "windows" || clientOs() === "linux" ? "Keep the Taskdesk desktop app open on this computer with this server set: it asks here once." : "Open the Taskdesk app on your computer (Mac, Windows or Linux) with this server set: it asks here once.");
  // The paired computer by its platform ("Run on my Mac"), "computer" while none is paired.
  const cw = computerName(rows.length ? (rows.find((m) => m.primary) ?? rows[0]).platform ?? "mac" : null);
  // The computer's word in the shown language ("Mac", "PC", "Computer").
  const cwT = tr(cw);
  const auto = { ...(s?.auto ?? { on: false }), ...(over.auto !== undefined ? { on: over.auto } : {}) };
  const setAuto = useCallback((on: boolean) => void act(() => api.macAuto(on), { auto: on }), [act]);
  // A: run without asking (while no field has the focus).
  useEffect(() => {
    if (!s) return;
    const on = (e: KeyboardEvent) => {
      if (keyAway()) return;
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e)) return;
      const k = e.key.toLowerCase();
      if (k === "a") setAuto(!auto.on);
      else if (k === "w") setLogOpen((o) => !o);
      else if (k === "i" && onImport) onImport();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [s, auto.on, setAuto, onImport]);
  return (
      <Surface onClose={onClose} className="team-dialog mac-dialog">
        <div className="mpage-head">
          <h2>{tr("Your computer")}</h2>
        </div>
        {error && <Notice tone="danger" inline>{error}</Notice>}
        {mac?.side === "mac" && (
          <div className="mgroup">
            <div className="mrow set-row" data-tip={tr("Trust it and see the log in Taskdesk on the server")}>
              <span className="set-label">{tr("Channel to {server}", { server: mac.agent.server ?? tr("a server") })}</span>
              <Badge tone={mac.agent.state === "connected" ? "ok" : "neutral"}>{mac.agent.state === "waiting-for-ok" ? tr("Waiting for your OK on the server") : tr(mac.agent.state)}</Badge>
            </div>
            {mac.agent.error && <div className="mrow mrow-note bad">{mac.agent.error}</div>}
          </div>
        )}
        {s && (
          <>
            {waiting.map((p) => (
              <div className="mac-pending" key={p.id}>
                <span>
                  {tn(rows.length ? "{name} waits for your OK to run your chats (as another computer). Allow it if it is yours." : "{name} waits for your OK to run your chats. Allow it if it is yours.", { name: <b>{computerLabel(p)}</b> })}
                </span>
                <Button variant="primary" size="sm" tip={tr("Trust this computer: agents can run commands on it")} onClick={() => void act(() => api.macPairing(true, p.id), { pendingGone: p.id })}>
                  {tr("Allow")}
                </Button>
                <Button size="sm" tip={tr("Not yours: it stops asking (you can still allow it below)")} onClick={() => void act(() => api.macPairing(false, p.id), { pendingGone: p.id })}>
                  {tr("Refuse")}
                </Button>
              </div>
            ))}
            {refused.length > 0 && (
              <div className="mgroup">
                {refused.map((p) => (
                  <div className="mrow" key={p.id}>
                    <div className="mrow-main">
                      <span className="team-state bad" />
                      <span className="set-label">{computerLabel(p)}</span>
                      <Badge>{tr("Refused")}</Badge>
                      <span className="mrow-actions">
                        <Button size="sm" tip={tr("Trust it after all: it connects within a minute")} onClick={() => void act(() => api.macPairing(true, p.id), { refusedGone: p.id })}>
                          {tr("Allow")}
                        </Button>
                        <Button size="sm" tip={tr("Let it ask again next time it connects")} onClick={() => void act(() => api.macForgetRefused(p.id), { refusedGone: p.id })}>
                          {tr("Forget")}
                        </Button>
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="mgroup">
              {rows.length === 0 && (
                <div className="mrow">
                  <div className="mrow-main">
                    <span className="team-state bad" />
                    <span className="set-label">{tr("No computer connected")}</span>
                  </div>
                  <div className="mrow-note muted">{pairHint}</div>
                </div>
              )}
              {rows.map((m) => (
                <div className="mrow" key={m.id} data-tip={`${tr("Agents run a command on your computer only when it concerns that machine; the computer connects by itself while Taskdesk runs on it")}${rows.length > 1 ? ` · ${tr(m.primary ? "Default: agents use it when they name no computer" : "Agents use it when they name it")}` : ""}`}>
                  <div className="mrow-main">
                    {/* The dot says online or offline (its tooltip since when); the platform's icon before the name; on the
                        right a star for the default computer and its CPU in use, in fixed columns (the tooltip says it). */}
                    <span className={`team-state ${m.online ? "ok" : "wait"}`} data-tip={m.online ? (m.since ? tr("Connected for {when}", { when: ago(m.since) }) : tr("Connected")) : tr("Offline")} role="img" aria-label={tr(m.online ? "Connected" : "Offline")} />
                    <span className="icol lead" data-tip={tr(PLATFORM_TEXT[m.platform ?? "mac"])} role="img" aria-label={tr(PLATFORM_TEXT[m.platform ?? "mac"])}>
                      {PLATFORM_ICON[m.platform ?? "mac"]}
                    </span>
                    <span className="icol-who">
                      <span className="set-label">{computerLabel(m)}</span>
                      {!m.online && <span className="icol-sub">{tr("Offline")}</span>}
                    </span>
                    <span className="icol-cells">
                      {rows.length > 1 && m.primary ? (
                        <span className="icol on" data-tip={tr("Default: agents use it when they name no computer")} role="img" aria-label={tr("Default")}>
                          <I.star />
                        </span>
                      ) : (
                        <span className="icol" />
                      )}
                      {m.online && typeof m.info?.cpuPct === "number" ? (
                        <span className="icol-num" data-tip={tr("{n} % of its CPU in use", { n: Math.round(m.info.cpuPct) })}>
                          <I.cpu />
                          {Math.round(m.info.cpuPct)}%
                        </span>
                      ) : (
                        <span className="icol-num" />
                      )}
                    </span>
                    <RowMenu
                      label={tr("Computer")}
                      items={[
                        ...(rows.length > 1 && !m.primary ? [{ label: tr("Make default"), run: () => void act(() => api.macPrimary(m.id), {}) }] : []),
                        { label: tr("Forget this computer"), danger: true, confirm: true, run: () => void act(() => api.macUnpair(m.id), { unpaired: m.id }) },
                      ]}
                    />
                  </div>
                </div>
              ))}
              {onImport && rows.length > 0 && (
                <div className="mrow set-row" data-tip={tr("Connectors and their keys, memory, your rules and git from your {cw} · I", { cw: cwT })}>
                  <span className="set-label">
                    {tr("Import from your {cw}", { cw: cwT })} <Kbd>I</Kbd>
                  </span>
                  <Button size="sm" onClick={onImport}>
                    {tr("Open ›")}
                  </Button>
                </div>
              )}
            </div>
            {/* Computer use, and what happens when the computer closes. Where new tasks run is Environments; the
                browser fallback and Your Chrome are Agent browser. */}
            <SetGroup>
              {top}
              {rows.some((m) => m.online) && <ClosingRow cw={cw} />}
            </SetGroup>
            {thisComputer}
            {/* What agents may do there without you. */}
            <SetGroup title={tr("Security")}>
              <div className="mrow set-row" data-tip={tr("Commands of your agents (shell syntax and file writes too), named actions and moves of a chat to your computer run at once, without a card. Offline, they wait for the computer · A")}>
                <Label htmlFor="mac-auto" className="set-label">
                  {tr("Run on my {cw} without asking", { cw: cwT })} <Kbd hint>A</Kbd>
                </Label>
                <Switch id="mac-auto" aria-keyshortcuts={ariaKeys("A")} checked={auto.on} onCheckedChange={setAuto} />
              </div>
              {/* The Computer guard is the Mac's (Touch ID decides there); a Windows or Linux computer has none. */}
              {rows.some((m) => (m.platform ?? "mac") === "mac") && <MacGuard guard={s.guard ?? null} online={s.online} />}
            </SetGroup>
            {/* Computer guard grants that still run, with End now (approved on the phone or with Touch ID). */}
            <LiveAccesses kind="computer" />

            <Collapsible asChild open={logOpen} onOpenChange={setLogOpen}>
              <div className="mgroup mac-log">
                <CollapsibleTrigger className={`mgroup-head mac-log-head${logOpen ? " open" : ""}`} data-tip={tr(logOpen ? "Hide the commands that ran on your {cw} · W" : "Show the commands that ran on your {cw} · W", { cw: cwT })} aria-keyshortcuts={ariaKeys("W")}>
                  <span className="chev">
                    <I.chevron />
                  </span>
                  {tr("Command history")}{s.log.length ? ` (${s.log.length})` : ""}
                  <span className="mrow-fill" />
                  <Kbd hint>W</Kbd>
                </CollapsibleTrigger>
                <CollapsibleContent className="mac-log-rows">
                  {logOpen && s.log.length === 0 && <div className="mrow muted">{tr("Nothing yet.")}</div>}
                  {(!logOpen ? [] : allLog ? s.log : s.log.slice(0, 15)).map((e, i) => (
                    <div className="mrow" key={e.at + ":" + i} data-tip={`${e.mac ? `${e.mac} · ` : ""}${e.taskTitle ? `${e.taskTitle} · ` : ""}${tr("approved by {who}", { who: e.approvedBy })} · ${Math.round(e.ms / 100) / 10} s${e.secret ? ` · ${tr("output not kept")}` : ""}`}>
                      <div className="mrow-main">
                        <span className={`team-state ${e.exitCode === 0 ? "ok" : "bad"}`} />
                        <code className="mrow-name mono">{e.command}</code>
                        <span className="mrow-fill" />
                        <span className="mrow-usage">
                          {e.exitCode === null ? (e.error ?? tr("did not run")) : tr("exit {code}", { code: e.exitCode })} · {ago(e.at)}
                        </span>
                      </div>
                    </div>
                  ))}
                  {logOpen && !allLog && s.log.length > 15 && (
                    <Button variant="ghost" size="sm" className="mrow team-more" onClick={() => setAllLog(true)}>
                      {tr("Show all {n}", { n: s.log.length })}
                    </Button>
                  )}
                </CollapsibleContent>
              </div>
            </Collapsible>
          </>
        )}
        <div className="dialog-bar">
          <span style={{ flex: 1 }} />
          <CloseButton onClose={onClose} />
        </div>
    </Surface>
  );
}

/** What "I'm closing my computer" says it did. */
export const closingText = (r: { moving: number; working: number }, cw: string) =>
  r.moving === 0
    ? t("No chat runs on your {cw}: close it whenever you like.", { cw: t(cw) })
    : !r.working
      ? t(r.moving === 1 ? "Moving 1 chat to this server." : "Moving {n} chats to this server.", { n: r.moving })
      : t(r.working === 1 ? (r.moving === 1 ? "Moving 1 chat to this server: the working one finishes its step, pushes and goes on here (up to a minute)." : "Moving {n} chats to this server: the working one finishes its step, pushes and goes on here (up to a minute).") : "Moving {n} chats to this server: the {w} working ones finish their step, pushes and goes on here (up to a minute).", { n: r.moving, w: r.working });

/** "I'm closing my computer" (server/closing.ts): every task there moves to this server. C. */
function ClosingRow({ cw }: { cw: string }) {
  const tr = useT();
  const [note, setNote] = useState<string | null>(null);
  const close = useCallback(() => {
    setNote(tr("Moving…"));
    api
      .macClosing()
      .then((r) => setNote(closingText(r, cw)))
      .catch((e) => setNote((e as Error).message));
  }, [cw, tr]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (keyAway()) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || isTyping(e) || e.key.toLowerCase() !== "c") return;
      e.preventDefault();
      close();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [close]);
  return (
    <div className="mrow set-row" data-tip={tr("Every chat on your {cw} finishes its current step, pushes its work to its branch and goes on on this server. No new chats go there until it connects again · C", { cw: tr(cw) })}>
      <span className="set-label">
        {note ?? tr("Closing your {cw}? Move its chats here first", { cw: tr(cw) })} <Kbd>C</Kbd>
      </span>
      <Button size="sm" onClick={close}>
        {tr("I'm closing my {cw}", { cw: tr(cw) })}
      </Button>
    </div>
  );
}

// English here (App.tsx's ⌘K reads it too); translated where it shows.
export const USE_MAC: [UseMac, string, string][] = [
  ["off", "Off", "New chats always start on this server"], // i18n-ignore: translated at render
  // i18n-ignore: translated at render
  ["busy", "When the server is busy", "A new chat or a message to an idle chat goes to your computer while the server is busy (CPU over 80 % for 5 min, under 20 % of its memory free) and your computer has room (its CPU and memory under 80 %, fewer chats there than your limit)"],
  // i18n-ignore: translated at render
  ["prefer", "Prefer my computer", "New chats and messages to idle chats go to your computer whenever it has room"],
];

/** "Use my computer" (server/placement.ts): when new turns go to the paired computer. U steps through the choices. */
function UseMacRow({ cw }: { cw: string }) {
  const tr = useT();
  const [mode, setMode] = useState<UseMac | null>(null);
  const [max, setMax] = useState<number | null>(MAC_TASKS.default);
  const [draft, setDraft] = useState(String(MAC_TASKS.default));
  const lastMaxRef = useRef(MAC_TASKS.default);
  useEffect(() => {
    void api
      .settings()
      .then((v) => {
        setMode(v.useMac ?? "off");
        const next = v.macTasks === undefined ? MAC_TASKS.default : v.macTasks;
        setMax(next);
        if (next !== null) {
          lastMaxRef.current = next;
          setDraft(String(next));
        }
      })
      .catch(() => setMode("off"));
  }, []);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const pick = useCallback((m: UseMac) => {
    const was = modeRef.current;
    if (was && was !== m)
      record(t("Use my computer: {mode}", { mode: getLang() === "en" ? m : t(USE_MAC.find(([x]) => x === m)?.[1] ?? m) }), () => {
        setMode(was);
        return api.saveSettings({ useMac: was });
      });
    setMode(m);
    void api.saveSettings({ useMac: m }).catch(() => {});
  }, []);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (keyAway()) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || isTyping(e) || e.key.toLowerCase() !== "u" || !mode) return;
      e.preventDefault();
      pick(USE_MAC[(USE_MAC.findIndex(([m]) => m === mode) + 1) % USE_MAC.length][0]);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [mode, pick]);
  const maxRef = useRef<number | null>(max);
  maxRef.current = max;
  const saveMax = useCallback((next: number | null) => {
    const was = maxRef.current;
    if (next === was) return;
    const label = next === null ? t("Chats on my computer at once: no limit") : t("Chats on my computer at once: {n}", { n: next });
    record(label, () => {
      setMax(was);
      if (was !== null) {
        lastMaxRef.current = was;
        setDraft(String(was));
      }
      return api.saveSettings({ macTasks: was });
    });
    setMax(next);
    if (next !== null) {
      lastMaxRef.current = next;
      setDraft(String(next));
    }
    void api.saveSettings({ macTasks: next }).catch(() => {});
  }, []);
  const step = useCallback((by: number) => {
    const was = maxRef.current;
    if (was === null) {
      saveMax(lastMaxRef.current);
      return;
    }
    const n = Math.min(MAC_TASKS.max, Math.max(MAC_TASKS.min, was + by));
    saveMax(n);
  }, [saveMax]);
  const setLimitMode = useCallback((kind: "limit" | "none") => {
    if (kind === "none") saveMax(null);
    else if (maxRef.current === null) saveMax(lastMaxRef.current);
  }, [saveMax]);
  const commitDraft = useCallback(() => {
    const was = maxRef.current;
    const trimmed = draft.trim();
    if (!trimmed) {
      if (was !== null) setDraft(String(was));
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed)) {
      if (was !== null) setDraft(String(was));
      return;
    }
    if (parsed === 0) {
      saveMax(null);
      return;
    }
    const n = Math.min(MAC_TASKS.max, Math.max(MAC_TASKS.min, parsed));
    setDraft(String(n));
    saveMax(n);
  }, [draft, saveMax]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (keyAway() || e.metaKey || e.ctrlKey || e.altKey || isTyping(e) || !mode || mode === "off") return;
      if (e.key === "0") {
        e.preventDefault();
        saveMax(maxRef.current === null ? lastMaxRef.current : null);
        return;
      }
      const by = e.key === "-" ? -1 : e.key === "+" || e.key === "=" ? 1 : 0;
      if (!by) return;
      e.preventDefault();
      step(by);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [mode, saveMax, step]);
  const hint = USE_MAC.find(([m]) => m === mode)?.[2];
  const tip = hint ? tr(hint) : "";
  return (
    <>
      <div className="mrow set-row" data-tip={tr("{tip}. Bots, scheduled chats, browser work and folders with work that is not pushed stay on this server · U", { tip })}>
        <span className="set-label">
          {tr("Use my {cw} for chats", { cw: tr(cw) })} <Kbd>U</Kbd>
        </span>
        {mode === null ? (
          <Skeleton shape="block" className="mtop-skel-seg" />
        ) : (
          <Segmented as="span" label={tr("Use my {cw} for chats", { cw: tr(cw) })} value={mode} options={USE_MAC.map(([m, label]) => ({ value: m, label: tr(label) }))} onChange={pick} />
        )}
      </div>
      {mode && mode !== "off" && (
        <div
          className="mrow set-row"
          data-tip={
            max === null
              ? tr("No limit on the number of chats on your {cw}; its CPU and memory are still checked · − + 0", { cw: tr(cw) })
              : tr("When this many of your chats work on your {cw}, new ones stay on this server or wait for room. Its CPU and memory are checked too · − + 0", { cw: tr(cw) })
          }
        >
          <span className="set-label">
            {tr("Chats on my {cw} at once", { cw: tr(cw) })} <Kbd>−</Kbd> <Kbd>+</Kbd> <Kbd>0</Kbd>
          </span>
          <span className="mac-tasks-step">
            {max !== null && (
              <>
                <IconButton label={tr("Fewer")} tip={tr("Fewer · −")} onClick={() => step(-1)} disabled={max <= MAC_TASKS.min}>
                  −
                </IconButton>
                <Input
                  bare
                  className="mac-tasks-num"
                  type="text"
                  inputMode="numeric"
                  aria-label={tr("Chats on my {cw} at once", { cw: tr(cw) })}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value.replace(/\D+/g, "").slice(0, 3))}
                  onBlur={commitDraft}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    else if (e.key === "Escape") {
                      setDraft(String(max));
                      e.currentTarget.blur();
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      step(1);
                    } else if (e.key === "ArrowDown") {
                      e.preventDefault();
                      step(-1);
                    }
                  }}
                />
                <IconButton label={tr("More")} tip={tr("More · +")} onClick={() => step(1)} disabled={max >= MAC_TASKS.max}>
                  +
                </IconButton>
              </>
            )}
            <Segmented
              as="span"
              label={tr("Chat limit on my {cw}", { cw: tr(cw) })}
              value={max === null ? "none" : "limit"}
              options={[
                { value: "limit", label: tr("Limit") },
                { value: "none", label: tr("No limit") },
              ]}
              onChange={setLimitMode}
            />
          </span>
        </div>
      )}
    </>
  );
}

/** How many of a person's tasks may work on their computer at once (server/settings.ts `MAC_TASKS`). */
export const MAC_TASKS = { default: 3, min: 1, max: 999 };

/** "Retry failed browser steps on my computer" (server/prompts.ts): when the server browser hits a captcha,
 *  anti-bot check, or anything else that fails there, retry it on the paired computer first while it is online. On by default. */
function CaptchaOnComputerRow({ cw }: { cw: string }) {
  const tr = useT();
  const [on, setOn] = useState(true);
  useEffect(() => {
    void api.settings().then((v) => setOn(v.captchaOnComputer !== false)).catch(() => {});
  }, []);
  const toggle = useCallback((next: boolean) => {
    const was = on;
    record(t(next ? "Retry failed browser steps on my {cw}: on" : "Retry failed browser steps on my {cw}: off", { cw: t(cw) }), () => {
      setOn(was);
      return api.saveSettings({ captchaOnComputer: was });
    });
    setOn(next);
    void api.saveSettings({ captchaOnComputer: next }).catch(() => {});
  }, [on, cw]);
  return (
    <div className="mrow set-row" data-tip={tr("On (default): when the server browser hits a captcha, bot check, or anything else that fails there and your {cw} is online, agents retry it on your {cw} before asking you", { cw: tr(cw) })}>
      <Label htmlFor="captcha-on-computer" className="set-label">
        {tr("Retry failed browser steps on my {cw}", { cw: tr(cw) })}
      </Label>
      <Switch id="captcha-on-computer" checked={on} onCheckedChange={toggle} />
    </div>
  );
}

/** The paired computers' platform word ("Mac", "PC", "computer") and whether one is online, for rows that live in
 *  other sections (Environments, Agent browser). Null while no computer is paired or on a computer's own install. */
function usePaired(): { cw: string; online: boolean; windowsOnly: boolean } | null {
  const mac = useMac();
  const real = mac?.side === "server" ? mac : null;
  if (!real) return null;
  const rows = real.macs ?? (real.paired ? [{ ...real.paired, primary: true, online: real.online }] : []);
  if (!rows.length) return null;
  const main = rows.find((m) => m.primary) ?? rows[0];
  return { cw: computerName(main.platform ?? "mac"), online: rows.some((m) => m.online), windowsOnly: rows.every((m) => (m.platform ?? "mac") === "windows") };
}

/** Settings › Environments › Where new tasks run: when new turns go to the paired computer (server/placement.ts). */
export function ComputerPlacement() {
  const tr = useT();
  const p = usePaired();
  useEffect(() => void refreshMac(), []);
  if (!p || p.windowsOnly) return null;
  return (
    <SetGroup title={tr("Where new chats run")}>
      <UseMacRow cw={p.cw} />
    </SetGroup>
  );
}

/** Settings › Agent browser › Your Chrome: the Chrome extension bridge on the paired computer, and the fallback to it
 *  when the server browser fails. */
export function YourChrome() {
  const tr = useT();
  const p = usePaired();
  useEffect(() => void refreshMac(), []);
  if (!p) return null;
  return (
    <SetGroup title={tr("Your Chrome")}>
      <ChromeBridgeRow online={p.online} />
      <CaptchaOnComputerRow cw={p.cw} />
    </SetGroup>
  );
}
