// Gmail labels of one mail thread, like Superhuman's L: a popover with a search field and the labels as a list under
// it (a combobox: the focus stays in the field); each pick adds or removes the label in Gmail at once (routes/inbox.ts
// POST …/gmail { op: "labels" }). ↑ ↓ move, ↵ toggles, Esc closes (Radix gives the focus back to the button).
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Dot, SkeletonRows } from './ui.tsx';
import { api } from "./api.ts";
import { useT } from "./i18n.ts";
import { I } from "./icons.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "./components/ui/popover.tsx";
import { menuItem } from "./components/ui/dropdown-menu.tsx";
import { Input } from "./components/ui/input.tsx";

import { matchLabels, type MailLabel } from "./mailview.ts";
export type { MailLabel };

/** `children`: the button that opens it (the thread header's tag button). */
export function LabelPicker({ threadId, on, open, onOpenChange, onChange, children }: { threadId: string; on: Set<string>; open: boolean; onOpenChange: (open: boolean) => void; onChange: (id: string, add: boolean) => void; children: ReactNode }) {
  const tr = useT();
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="end" className="ib-labels" aria-label={tr("Labels")}>
        <LabelList threadId={threadId} on={on} onChange={onChange} />
      </PopoverContent>
    </Popover>
  );
}

function LabelList({ threadId, on, onChange }: { threadId: string; on: Set<string>; onChange: (id: string, add: boolean) => void }) {
  const tr = useT();
  const uid = useId();
  const [all, setAll] = useState<MailLabel[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    api.inboxLabels(threadId).then(
      (r) => live && (r.ok ? setAll(r.labels ?? []) : setError(r.error ?? tr("Could not read the labels"))),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [threadId, tr]);
  const shown = useMemo(() => matchLabels(all ?? [], q), [all, q]);
  useEffect(() => {
    list.current?.querySelector("[data-highlighted]")?.scrollIntoView({ block: "nearest" });
  }, [at]);
  const pick = (l: MailLabel | undefined) => l && onChange(l.id, !on.has(l.id));
  const optId = (i: number) => `${uid}-o${i}`;
  return (
    <>
      <Input
        className="ib-labels-q"
        value={q}
        placeholder={tr("Find a label…")}
        aria-label={tr("Find a label…")}
        role="combobox"
        aria-expanded={shown.length > 0}
        aria-controls={`${uid}-list`}
        aria-activedescendant={shown[at] ? optId(at) : undefined}
        aria-autocomplete="list"
        onChange={(e) => (setQ(e.target.value), setAt(0))}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") return e.preventDefault(), setAt((i) => Math.min(shown.length - 1, i + 1));
          if (e.key === "ArrowUp") return e.preventDefault(), setAt((i) => Math.max(0, i - 1));
          if (e.key === "Enter") return e.preventDefault(), pick(shown[at]);
        }}
        spellCheck={false}
      />
      {error ? (
        <div className="ib-labels-note muted">{error}</div>
      ) : !all ? (
        <SkeletonRows rows={3} meta={false} label={tr("Loading…")} className="ib-labels-note" />
      ) : !shown.length ? (
        <div className="ib-labels-note muted">{all.length ? tr("No label matches") : tr("This mailbox has no labels of its own yet. Make them in Gmail.")}</div>
      ) : (
        <div className="ib-labels-list" role="listbox" id={`${uid}-list`} aria-label={tr("Labels")} aria-multiselectable ref={list}>
          {shown.map((l, i) => (
            // An option of the field's list: the focus stays in the field (↑ ↓ ↵), a click picks it too.
            <div key={l.id} id={optId(i)} role="option" aria-selected={on.has(l.id)} className={menuItem} data-highlighted={i === at ? "" : undefined} onMouseEnter={() => setAt(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(l)}>
              <Dot size="sm" color={l.color || undefined} />
              <span className="ib-label-name">{l.name}</span>
              {on.has(l.id) && <I.check />}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
