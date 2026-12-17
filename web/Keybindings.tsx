// Settings › Keybindings: every shortcut of the app with its key, and the person's own keys (web/keymap.ts). A click
// on a key records a new one (Esc cancels, ⌫ leaves the action without a key); a key another action already uses
// asks first and then moves over. The person's keys are saved in their settings (POST /api/keybindings), so they
// follow them to every computer and browser; their agents change them the same way. `?` opens this page.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "./api.ts";
import { keycaps } from "./dialogs.tsx";
import { matches } from "./search.ts";
import { I } from "./icons.tsx";
import { useT } from "./i18n.ts";
import { keyText } from "./keys.ts";
import {
  KEYMAP,
  KEY_GROUPS,
  changeable,
  customKeys,
  keysOf,
  onKeysChange,
  reassignKeys,
  recordingKeys,
  seqText,
  setCustomKeys,
  stepOf,
  type CustomKeys,
  type KeyAction,
  type Step,
} from "./keymap.ts";
import { SetGroup, SetRow, SetTitle } from "./Settings.tsx";
import { Button, IconButton, SearchField, SearchEmpty, Highlight } from "./ui.tsx";
import { record } from "./undo.ts";
import { here, linkTarget } from "./mode.ts";

/** The person's keys now, drawn again when they change (here, in another window or by an agent). */
function useCustomKeys(): CustomKeys {
  const [map, setMap] = useState(customKeys);
  useEffect(() => onKeysChange(() => setMap(customKeys())), []);
  return map;
}

const keysLabel = (keys: string[]) => keys.join("   or   ");

/** Saves a whole new map: the changed ids one by one (the server keeps each person's map), the page follows at once. */
async function saveMap(next: CustomKeys, was: CustomKeys) {
  setCustomKeys(next);
  const ids = new Set([...Object.keys(next), ...Object.keys(was)]);
  for (const id of ids) {
    if (next[id] === was[id]) continue;
    await api.setKeybinding(id, Object.prototype.hasOwnProperty.call(next, id) ? next[id] : null);
  }
}

type Pending = { action: KeyAction; keys: string; taken: KeyAction[] };

export function KeybindingsPage({ shown, flash, hints }: { shown: (a: KeyAction) => boolean; flash: (text: string) => void; hints?: ReactNode }) {
  const tr = useT();
  const map = useCustomKeys();
  const [q, setQ] = useState("");
  const [rec, setRec] = useState<string | null>(null);
  const [first, setFirst] = useState<Step | null>(null);
  const [ask, setAsk] = useState<Pending | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A few labels name a place ("Open a link in {where}"): filled in here.
  const label = (a: KeyAction) =>
    tr(a.label, a.params ? Object.fromEntries(Object.entries(a.params).map(([k, v]) => [k, tr(v === "linkTarget" ? linkTarget() : here())])) : undefined);
  const hit = (a: KeyAction) => {
    const keys = keysOf(a, map).join(" ");
    return matches([label(a), a.label, a.note, a.note && tr(a.note), tr(a.group), keys, keyText(keys), a.fixed], q);
  };
  const rows = useMemo(() => KEYMAP.filter((a) => shown(a) && hit(a)), [map, q, shown]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = Object.keys(map).length;

  const apply = async (a: KeyAction, keys: string | null, confirmed?: KeyAction[]) => {
    const was = customKeys();
    const { ask, next } = reassignKeys(a, keys, was, confirmed);
    if (ask) return setAsk(ask);
    try {
      await saveMap(next, was);
      const now = keysOf(a, next);
      record(tr("Key for {name}: {keys}", { name: label(a), keys: now.length ? keyText(now.join(", ")) : tr("none") }), () => saveMap(was, customKeys()));
    } catch (e) {
      setCustomKeys(was);
      flash(tr("Could not save the key: {error}", { error: (e as Error).message }));
    }
  };

  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    recordingKeys(null);
    setRec(null);
    setFirst(null);
  };
  const done = (a: KeyAction, keys: string) => {
    stop();
    void apply(a, keys);
  };

  // While one row records, every key goes here (keymap.ts lets no shortcut run meanwhile).
  useEffect(() => {
    if (!rec) return;
    const a = KEYMAP.find((x) => x.id === rec);
    if (!a) return;
    let held: Step | null = null;
    recordingKeys((e) => {
      if (e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) return stop();
      if ((e.key === "Backspace" || e.key === "Delete") && !held && !e.metaKey && !e.ctrlKey && !e.altKey) {
        stop();
        return void apply(a, "");
      }
      const s = stepOf(e);
      if (!s) return;
      if (held) return done(a, seqText([held, s]));
      // A key without ⌘/⌃/⌥ may start a sequence ("G T"): wait a moment for a second key.
      if (!s.cmd && !s.ctrl && !s.alt && /^[A-Z]$/.test(s.key)) {
        held = s;
        setFirst(s);
        timer.current = setTimeout(() => done(a, seqText([s])), 900);
        return;
      }
      done(a, seqText([s]));
    });
    return () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      recordingKeys(null);
    };
  }, [rec]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => stop(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const resetAll = async () => {
    const was = customKeys();
    setCustomKeys({});
    try {
      await api.resetKeybindings();
      record(tr("All keys back to their defaults"), () => saveMap(was, customKeys()));
    } catch (e) {
      setCustomKeys(was);
      flash(tr("Could not save the key: {error}", { error: (e as Error).message }));
    }
  };

  const keyCell = (a: KeyAction) => {
    if (!changeable(a)) {
      return (
        <span className="kb-fixed" data-tip={tr("This key cannot change")}>
          {keycaps(a.fixed ?? keysLabel(a.keys))}
        </span>
      );
    }
    const keys = keysOf(a, map);
    const mine = Object.prototype.hasOwnProperty.call(map, a.id);
    const recording = rec === a.id;
    return (
      <span className="kb-cell">
        {mine && (
          <IconButton size="sm" label={tr("Back to {keys}", { keys: keyText(keysLabel(a.keys)) })} tip={tr("Back to {keys}", { keys: keyText(keysLabel(a.keys)) })} onClick={() => void apply(a, null)}>
            <I.rewind />
          </IconButton>
        )}
        <Button
          size="sm"
          variant="outline"
          className={`kb-key${recording ? " kb-rec" : ""}${mine ? " kb-mine" : ""}`}
          tip={recording ? tr("Press the new key · esc cancels · ⌫ no key") : tr("Change the key")}
          onClick={() => (recording ? stop() : (setAsk(null), setFirst(null), setRec(a.id)))}
        >
          {recording ? (first ? <>{keycaps(seqText([first]))} …</> : tr("Press keys…")) : keys.length ? keycaps(keysLabel(keys)) : <span className="muted">{tr("No key")}</span>}
          <span className="sr-only">{tr("Change the key for {name}", { name: label(a) })}</span>
        </Button>
      </span>
    );
  };

  return (
    <>
      <SetTitle title={tr("Keybindings")} info={tr("Click a key to change it. Your keys apply on every computer and browser you use Taskdesk on. Agents can change them for you too: ask in any chat.")}>
        {changed > 0 && (
          <Button size="sm" variant="outline" onClick={() => void resetAll()}>
            {tr("Reset all")}
          </Button>
        )}
      </SetTitle>
      {hints && <SetGroup>{hints}</SetGroup>}
      <SearchField size="sm" className="kb-filter" value={q} onChange={setQ} placeholder={tr("Search keys")} />
      {rows.length === 0 && q.trim() && <SearchEmpty query={q} things={tr("keys")} onClear={() => setQ("")} />}
      {KEY_GROUPS.map((g) => {
        const list = rows.filter((a) => a.group === g);
        if (!list.length) return null;
        return (
          <SetGroup key={g} title={tr(g)}>
            {list.map((a) => (
              <div key={a.id} className="kb-row">
                <SetRow
                  label={
                    <>
                      <Highlight text={label(a)} query={q} />
                      {a.note && <span className="muted kb-note"> · {tr(a.note)}</span>}
                    </>
                  }
                >
                  {keyCell(a)}
                </SetRow>
                {ask?.action.id === a.id && (
                  <div className="kb-ask" role="alert">
                    <I.warn aria-hidden />
                    <span>{tr("{keys} is used by {names}.", { keys: keyText(ask.keys), names: ask.taken.map(label).join(", ") })}</span>
                    <Button size="sm" variant="primary" onClick={() => (setAsk(null), void apply(ask.action, ask.keys, ask.taken))}>
                      {tr("Use it here")}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setAsk(null)}>
                      {tr("Cancel")}
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </SetGroup>
        );
      })}
    </>
  );
}

