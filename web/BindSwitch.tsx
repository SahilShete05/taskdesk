// The one-time switch of a computer to the bound key (web/bindswitch.ts has the rules, docs/logins.md "Bound to the
// signed helper"). One dialog for every way in: the prompt at the app's start on that computer, the sidebar notice,
// ⌘K and Settings › Passwords and keys › Your devices › Bind key. First it says in plain words what happens and what the
// person does (Touch ID here, then confirm on the phone); "Start" then runs the whole move: the vaults only that
// computer holds go to the phone (shown only when there are some), the new bound key (Touch ID there), and the phone
// pairs again: the dialog sends the phone a notification whose tap opens linking at once (switch-phone in
// routes/passwords.ts; the phone apps also ask by themselves, `relink` in GET /api/vault). Each step shows its state; an
// error shows plainly with Try again.
import { useCallback, useEffect, useRef, useState } from "react";
import { Surface } from "./surface.tsx";
import { StepNumber, Button, Notice, SkeletonRows } from "./ui.tsx";
import { api, type PwComputer } from "./api.ts";
import { computerLabel } from "./device.ts";
import { nextRun, phoneTurn, shownSteps, switchDone, switchSteps, type Step } from "./bindswitch.ts";
import { useT } from "./i18n.ts";
import { inOverlay } from "./typing.ts";

type Tr = ReturnType<typeof useT>;

/** Settings' Bind key opens the one dialog the app holds (App.tsx), straight at the steps. */
export const BIND_SWITCH = "taskdesk:bind-switch";
/** The dialog closed: Your devices loads again. */
export const BIND_SWITCH_CLOSED = "taskdesk:bind-switch-closed";
export const openBindSwitch = (c: { mac: string | null; host: string; label?: string }) => window.dispatchEvent(new CustomEvent(BIND_SWITCH, { detail: { mac: c.mac, host: c.host, label: c.label } }));

function stepTitle(tr: Tr, s: Step): string {
  if (s.id === "give") return s.n === 1 ? tr("Copy the vault only this Mac holds to your phone") : tr("Copy the {n} vaults only this Mac holds to your phone", { n: s.n ?? 0 });
  if (s.id === "bind") return tr("Touch ID on this Mac");
  return tr("Confirm on your phone");
}

/** What the person does now, or what happened, in one line. `sent`: the phone got the notification (null: not yet). */
function stepNote(tr: Tr, s: Step, host: string, sent: number | null): string {
  if (s.state === "skip") return tr("No phone holds your vaults: nothing to confirm");
  if (s.state === "done") return s.id === "give" ? tr("Your phone has them") : s.id === "bind" ? tr("New key made: only Taskdesk can use it") : tr("Your phone is linked again");
  if (s.state === "blocked") {
    if (s.why === "offline") return tr("{host} is offline: open Taskdesk there", { host });
    if (s.why === "no-phone") return tr("They would be lost otherwise. Set up Passwords in the Taskdesk phone app first, then come back here.");
    return tr("Link your phone first: open Taskdesk on your phone, Settings › Your computer › Link with your computer.");
  }
  if (s.state === "next") return s.id === "pair" ? tr("Your phone asks you right after Touch ID") : tr("Right after the step above");
  if (s.id === "give") return tr("Touch ID on this Mac");
  if (s.id === "bind") return tr("A Touch ID dialog opens on this Mac");
  return sent ? tr("We sent a notification to your phone. Tap it, tap Link again, then click Trust on this Mac if both show the same code.") : sent === 0 ? tr("Open Taskdesk on your phone: it asks you to link this Mac again. Then click Trust on this Mac if both show the same code.") : tr("Sending a notification to your phone…");
}

/** The switch for one computer (`mac`, its channel id; `host` names it until the first load). `flow`: start right at
 *  the steps (Settings' Bind key, the sidebar's Switch now); else the explanation first, with Start and Later. */
export function BindSwitchDialog({ mac, host, label, flow = false, onLater, onClose, flash }: { mac: string | null; host: string; label?: string; flow?: boolean; onLater?: () => void; onClose: () => void; flash?: (t: string) => void }) {
  const tr = useT();
  const [running, setRunning] = useState(flow);
  const [c, setC] = useState<PwComputer | null>(null);
  const [phone, setPhone] = useState(false);
  const [busy, setBusy] = useState<"give" | "bind" | null>(null);
  const [error, setError] = useState("");
  // A step the flow ran by itself is not run again by itself after an error (Try again does).
  const tried = useRef(new Set<string>());
  const load = useCallback(
    () =>
      api
        .passwordSwitch()
        .then((r) => {
          setPhone(!!r.phone);
          const found = (r.computers ?? []).find((x) => (mac ? x.mac === mac : x.host === host));
          if (found) setC(found);
        })
        .catch((e) => setError((e as Error).message)),
    [mac, host],
  );
  useEffect(() => void load(), [load]);
  // While the steps run, the state comes back every few seconds (the phone's pairing, an approval on the computer).
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load(), 3_000);
    return () => clearInterval(t);
  }, [running, load]);
  const steps = c ? switchSteps(c, phone) : null;
  const done = !!steps && switchDone(steps);
  const name = computerLabel(c ?? { host, label });
  // The last step: the phone gets a notification whose tap opens linking again (routes/passwords.ts switch-phone).
  // `sent`: how many phones got it (null: not sent yet); sent once by itself, again with "Send again".
  const [sent, setSent] = useState<number | null>(null);
  const tell = useCallback(() => {
    if (!c?.mac) return;
    setSent(null);
    api
      .passwordSwitchPhone(c.mac)
      .then((r) => setSent(r.sent))
      .catch(() => setSent(0));
  }, [c?.mac]);
  const told = useRef(false);
  const turn = running && !!steps && phoneTurn(steps);
  useEffect(() => {
    if (turn && !told.current) (told.current = true), tell();
  }, [turn, tell]);
  const run = useCallback(
    (id: "give" | "bind") => {
      if (!c) return;
      tried.current.add(id);
      setBusy(id);
      setError("");
      const p = id === "give" ? api.computerShare(c.mac).then((r) => (r.error ? Promise.reject(new Error(r.error)) : r)) : api.computerSetUp(true, c.mac);
      p.then(() => load())
        .catch((e) => setError((e as Error).message))
        .finally(() => setBusy(null));
    },
    [c, load],
  );
  // The flow runs the computer's steps by itself, one after the other.
  const auto = running && steps && !busy && !error ? nextRun(steps) : null;
  useEffect(() => {
    if (auto && !tried.current.has(auto)) run(auto);
  }, [auto, run]);
  useEffect(() => {
    if (done && running) flash?.(tr("{host} uses the bound key now.", { host: name }));
  }, [done, running]); // eslint-disable-line react-hooks/exhaustive-deps
  const retry = () => {
    const id = steps ? nextRun(steps) : null;
    if (id) run(id);
    else (setError(""), void load());
  };
  const later = () => (onLater ?? onClose)();
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (inOverlay(e) && !(e.target as Element | null)?.closest?.(".bind-switch")) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!busy) (running ? onClose() : later());
      } else if (e.key === "Enter" && !running && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setRunning(true);
      }
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  });
  const only = c?.onlyHere ?? 0;
  return (
    <Surface onClose={() => !busy && (running ? onClose() : later())} className="bind-switch" aria-label={tr("Security switch for {host}", { host: name })}>
      <div className="mpage-head">
        <h2>{tr("Make your passwords safer on {host}", { host: name })}</h2>
      </div>
      {!running ? (
        <div className="bind-intro">
          <p>{tr("Taskdesk moves the key for your vaults into this Mac's Secure Enclave. Then no other program on this Mac can use it, not even an agent.")}</p>
          <p className="muted">{tr("Takes a minute. Keep your phone at hand:")}</p>
          <ol className="bind-preview">
            {only > 0 && <li>{only === 1 ? tr("Copy the vault only this Mac holds to your phone") : tr("Copy the {n} vaults only this Mac holds to your phone", { n: only })}</li>}
            <li>{tr("Touch ID on this Mac")}</li>
            <li>{tr("Confirm on your phone (we send you a notification)")}</li>
          </ol>
        </div>
      ) : (
        <ol className="bind-steps">
          {(steps ? shownSteps(steps) : []).map((s, i) => (
            <li key={s.id} className={`bind-step ${s.state}${busy === s.id ? " busy" : ""}`}>
              <StepNumber n={i + 1} current={s.state === "now"} done={s.state === "done" || s.state === "skip"} className="bind-num" label={s.state} />
              <div>
                <div className="bind-step-title">{stepTitle(tr, s)}</div>
                <div className="muted small">{busy === s.id ? tr("Waiting for Touch ID on this Mac…") : stepNote(tr, s, name, sent)}</div>
              </div>
            </li>
          ))}
          {!steps && <li><SkeletonRows rows={3} /></li>}
        </ol>
      )}
      {done && running && <Notice tone="info" inline>{tr("Done. Your passwords on {host} are safer now.", { host: name })}</Notice>}
      {error && (
        <Notice tone="danger" inline>
          {error}
        </Notice>
      )}
      <div className="dialog-bar">
        {!running ? (
          <>
            <Button variant="ghost" kbd="esc" onClick={later} tip={tr("Asks again the next time Taskdesk starts")}>
              {tr("Later")}
            </Button>
            <Button variant="primary" kbd="↵" onClick={() => setRunning(true)} tip={tr("Moves everything to the new key in one go")}>
              {tr("Start")}
            </Button>
          </>
        ) : (
          <>
            {turn && !error && (
              <Button variant="outline" disabled={sent === null} onClick={tell} tip={tr("Sends the notification to your phone again")}>
                {tr("Send again")}
              </Button>
            )}
            {error && (
              <Button variant="outline" disabled={!!busy} onClick={retry}>
                {tr("Try again")}
              </Button>
            )}
            <Button variant={done ? "primary" : "ghost"} kbd="esc" disabled={!!busy} onClick={onClose} tip={done ? undefined : tr("You can finish later: the sidebar goes on from here")}>
              {done ? tr("Done") : tr("Close")}
            </Button>
          </>
        )}
      </div>
    </Surface>
  );
}
