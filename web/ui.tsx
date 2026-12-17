// Shared UI parts (docs/ui.md, docs/design-system.md): shadcn components (web/components/ui/, Radix + Tailwind on our
// tokens) behind the app's own props, so pages import one place.
import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { I } from "./icons.tsx";
import { useT } from "./i18n.ts";
import { Select as UiSelect, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "./components/ui/select.tsx";
import { cn } from "./lib/utils.ts";

// The shared parts: one import for every page (docs/design-system.md).
export { Button, IconButton, CloseX, Badge, Card, Count, StepNumber, Dot, StatusMark, IconRow, Chip, Menu, MenuSep, Empty, Progress, Segmented, type SegOption, Notice, Kbd, Switch, SidebarRow, Icon, type IconName } from "./ui/parts.tsx";
export { SearchField, SearchEmpty, Highlight, type SearchFieldProps } from "./ui/SearchField.tsx";
export { Skeleton, SkeletonRows, SetRowsSkeleton } from "./components/ui/skeleton.tsx";
export { Shimmer } from "./components/ui/shimmer.tsx";
export { Surface as Dialog, CloseButton } from "./surface.tsx";
export type { ButtonVariant, ButtonSize, BadgeTone, CountTone, DotTone, IconSize, ProgressTone, NoticeTone, IconButtonSize, SidebarRowSize, StatusState, StatusMarkSize } from "./ui/classes.ts";

/** An ⓘ next to a title or a settings row: extra detail people can skip (never a cost, a risk or a state: those stay
 *  on the page). A tap or click opens its card and closes it again; Esc or a tap outside closes it too. On a device with
 *  a mouse the card also shows on hover (links inside it can be clicked). `label` names what it explains ("Keep awake"),
 *  so a screen reader says "More about Keep awake". */
export function InfoTip({ children, label, side = "start", warn }: { children: ReactNode; label?: string; side?: "start" | "end"; /** a warning sign instead of ⓘ: a problem to know about, its text on hover or a tap */ warn?: boolean }) {
  const tr = useT();
  // Open by a click (stays until a click elsewhere or Esc) or by the mouse resting on the ⓘ or its card.
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const shown = open || hover;
  const box = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLSpanElement>(null);
  const leave = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const cardId = useId();
  useEffect(() => {
    if (!open) return;
    const inside = (t: EventTarget | null) => !!t && (box.current?.contains(t as Node) || card.current?.contains(t as Node));
    const away = (e: PointerEvent) => !inside(e.target) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setOpen(false));
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", esc, true);
    };
  }, [open]);
  // The card floats over the whole page (a portal with a fixed place), so no box with rounded, clipped corners
  // (a settings group) and no scrolling pane cuts it off. Below the ⓘ, or above it when the room below is too small;
  // always 8 px inside the window. A scroll or a resize closes it: its place would be stale.
  useLayoutEffect(() => {
    if (!shown) return setAt(null);
    const place = () => {
      const b = btn.current?.getBoundingClientRect();
      const c = card.current;
      if (!b || !c) return;
      const w = c.offsetWidth, h = c.offsetHeight, gap = 6, edge = 8;
      const left = Math.min(Math.max(edge, side === "end" ? b.right - w + 8 : b.left - 8), window.innerWidth - w - edge);
      const below = b.bottom + gap;
      const top = below + h > window.innerHeight - edge && b.top - gap - h >= edge ? b.top - gap - h : below;
      setAt({ left, top });
    };
    place();
    const close = (e: Event) => {
      if (card.current?.contains(e.target as Node)) return;
      setOpen(false);
      setHover(false);
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [shown, side]);
  useEffect(() => () => clearTimeout(leave.current), []);
  const enter = (e: RPointerEvent) => {
    if (e.pointerType !== "mouse") return;
    clearTimeout(leave.current);
    setHover(true);
  };
  const out = (e: RPointerEvent) => {
    if (e.pointerType !== "mouse") return;
    clearTimeout(leave.current);
    leave.current = setTimeout(() => setHover(false), 120);
  };
  return (
    <span ref={box} className={`infotip ${side} ${warn ? "warn" : ""} ${open ? "open" : ""}`}>
      <button
        ref={btn}
        type="button"
        className="infotip-btn"
        aria-label={warn ? (label ? tr("Warning about {name}", { name: label }) : tr("Warning")) : label ? tr("More about {name}", { name: label }) : tr("More info")}
        aria-expanded={open}
        aria-controls={shown ? cardId : undefined}
        onPointerEnter={enter}
        onPointerLeave={out}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((o) => !o);
        }}
      >
        {warn ? <I.warn /> : <I.info />}
      </button>
      {shown &&
        createPortal(
          <span
            ref={card}
            id={cardId}
            className="infotip-card floating"
            role="tooltip"
            style={at ? { left: at.left, top: at.top } : { left: 0, top: 0, visibility: "hidden" }}
            onPointerEnter={enter}
            onPointerLeave={out}
          >
            {children}
          </span>,
          document.body,
        )}
    </span>
  );
}

/** A note is short when it fits one line next to the title; longer ones go behind an ⓘ. */
export const shortNote = (note: ReactNode) => typeof note === "string" && note.length <= 90;

export type SelectOption = { value: string; label: ReactNode; /** shorter text for the closed button */ short?: string; disabled?: boolean; /** its sign in the list (a status icon, an avatar, a group's colour): every row of a list with signs keeps the same room for it */ icon?: ReactNode; /** a group's heading in the list ("On this computer", "Cloud"): not a choice */ heading?: boolean };

/** Our dropdown (docs/ui.md rule 2): shadcn's Select (Radix, web/components/ui/select.tsx) behind the app's props. A
 *  button with the current choice and a chevron, a list in a small card below (in a portal, kept on screen). Keys:
 *  Enter, Space, ↑ or ↓ open it; ↑ ↓ move, Home and End jump, Enter picks, Esc closes, typing jumps to a match.
 *  `short` is the closed button's text for an option; `withIcon` shows the picked option's icon there too. The value
 *  "" works (Radix refuses it, so it travels as EMPTY). Never put it inside a <label>: the label would open it from a
 *  click anywhere on its row (scripts/design-lint.mjs, select-in-label). */
const EMPTY = "\u0000";
const enc = (v: string) => (v === "" ? EMPTY : v);
export function Select({ value, options, onChange, ariaLabel, className = "", disabled, placeholder, tip, invalid, withIcon }: { value: string; options: SelectOption[]; onChange: (v: string) => void; ariaLabel: string; className?: string; disabled?: boolean; placeholder?: string; tip?: string; invalid?: boolean; withIcon?: boolean }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const uid = useId();
  const cur = options.find((o) => o.value === value);
  const signs = options.some((o) => o.icon && !o.heading);
  return (
    <span className={cn("select", open && "open", className)}>
      <UiSelect value={cur ? enc(value) : ""} open={open} onOpenChange={setOpen} disabled={disabled} onValueChange={(v) => { const out = v === EMPTY ? "" : v; if (out !== value) onChange(out); }}>
        <SelectTrigger className="select-btn" aria-labelledby={`${uid}n ${uid}v`} aria-invalid={invalid || undefined} data-tip={open ? undefined : tip}>
          {/* The name is "<label> <value>", so the visible value is part of it (WCAG 2.5.3, label in name). */}
          <span id={`${uid}n`} hidden>
            {ariaLabel}
          </span>
          {withIcon && cur?.icon && <span className="select-ico grid w-[18px] shrink-0 place-items-center text-ink-muted" aria-hidden="true">{cur.icon}</span>}
          <span id={`${uid}v`} className={cn("select-val min-w-0 flex-1 truncate text-left", !cur && "ph text-ink-faint")}>
            <SelectValue placeholder={placeholder ?? tr("Choose…")}>{cur ? (cur.short ?? cur.label) : undefined}</SelectValue>
          </span>
        </SelectTrigger>
        <SelectContent aria-label={ariaLabel}>
          {options.some((o) => o.heading)
            ? options
                .reduce<{ heading?: SelectOption; items: SelectOption[] }[]>((groups, o) => {
                  if (o.heading) groups.push({ heading: o, items: [] });
                  else {
                    if (!groups.length) groups.push({ items: [] });
                    groups[groups.length - 1].items.push(o);
                  }
                  return groups;
                }, [])
                .map((g, gi) => (
                  <SelectGroup key={g.heading?.value ?? `g:${gi}`}>
                    {g.heading && <SelectLabel className="select-heading">{g.heading.label}</SelectLabel>}
                    {g.items.map((o) => (
                      <SelectItem key={o.value} value={enc(o.value)} disabled={o.disabled} icon={signs ? (o.icon ?? null) : false}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))
            : options.map((o) => (
                <SelectItem key={o.value} value={enc(o.value)} disabled={o.disabled} icon={signs ? (o.icon ?? null) : false}>
                  {o.label}
                </SelectItem>
              ))}
        </SelectContent>
      </UiSelect>
    </span>
  );
}
