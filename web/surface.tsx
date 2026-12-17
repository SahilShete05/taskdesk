// A dialog's frame: a modal over the app (scrim), or, inside Settings (⌘,), the right pane of that screen.
// The dialogs keep all their own state and calls; Settings only renders them inside <Embedded value>.
// This is the one dialog frame of the app (exported as `Dialog` from web/ui.tsx): a modal gets role="dialog" and
// aria-modal; give it an `aria-label` (or `aria-labelledby`) that names it.
import { createContext, useContext, useId, useLayoutEffect, useRef, type HTMLAttributes, type ReactNode, type Ref } from "react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Button } from "./ui/parts.tsx";
import { trapTab } from "./focustrap.ts";
import { useT } from "./i18n.ts";

// Settings beside the chat (⇧⌘,): a key belongs to Settings only while the person works in it (the focus, or the last
// click, is inside it, or a dialog of it is open); otherwise it belongs to the chat (or to the app's dialog over both). Settings' sections listen on the
// window, so each of their key handlers asks `keyAway()` first. Full-screen Settings is never away.
let lastClickInSettings = false;
if (typeof document !== "undefined")
  document.addEventListener("pointerdown", (e) => {
    lastClickInSettings = !!(e.target as Element | null)?.closest?.(".settings");
  }, true);
export function keyAway(own?: Element | null): boolean {
  if (typeof document === "undefined") return false;
  const scrim = own?.closest(".scrim");
  if (!scrim && !document.querySelector(".settings.beside")) return false;
  // App dialogs sit above Settings. Within each layer the last scrim is on top, so Esc closes only that dialog.
  const scrims = [...document.querySelectorAll(".scrim")];
  const appDialog = scrims.findLast((d) => !d.closest(".settings"));
  if (scrim) return scrim !== (appDialog ?? scrims.at(-1));
  if (appDialog) return true;
  if (scrims.length) return false;
  const el = document.activeElement;
  if (el?.closest(".settings")) return false;
  if ((!el || el === document.body) && lastClickInSettings) return false;
  return true;
}

const { Root: DialogRoot, Content: DialogContent } = DialogPrimitive;

export const Embedded = createContext(false);
export const useEmbedded = () => useContext(Embedded);

export function Surface({ className = "", onClose, children, ref, onKeyDown, ...rest }: { className?: string; onClose: () => void; children: ReactNode; ref?: Ref<HTMLDivElement> } & Omit<HTMLAttributes<HTMLDivElement>, "className" | "children">) {
  const embedded = useEmbedded();
  const box = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  // Without a label of its own the dialog is named by its first heading.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || embedded || el.getAttribute("aria-label") || el.getAttribute("aria-labelledby")) return;
    const h = el.querySelector("h1, h2, h3");
    if (!h) return;
    if (!h.id) h.id = titleId;
    el.setAttribute("aria-labelledby", h.id);
  });
  const setRef = (el: HTMLDivElement | null) => {
    box.current = el;
    if (typeof ref === "function") ref(el);
    else if (ref) (ref as { current: HTMLDivElement | null }).current = el;
  };
  if (embedded)
    return (
      <div ref={setRef} className={`dialog embedded ${className}`} {...rest}>
        {children}
      </div>
    );
  // shadcn's Dialog (Radix), not modal for the browser: a modal Radix dialog puts `pointer-events: none`, a scroll lock
  // (an inherited CSS variable on <body>) and `aria-hidden` on the app, and the browser then works out the style of
  // every node again, on open and on close: ~250 ms each with a long chat open (45,000 elements). The scrim takes every
  // click outside, Tab stays inside (focustrap.ts), `aria-modal` tells screen readers the rest is out of reach, and the
  // focus goes back to where it was. Not in a portal: a dialog of Settings stays inside `.settings` (keyAway). Esc and a
  // click outside stay with the app, as before: the app's key chain (App.tsx) and each dialog's own Esc decide what
  // closes first, the scrim's own click closes this one. Radix would close it a second time. A field with autoFocus
  // keeps the focus; else the dialog itself takes it (no ring on its first button).
  const keep = (e: Event) => e.preventDefault();
  return (
    <DialogRoot open modal={false}>
      <div className="scrim" data-state="open" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <DialogContent ref={setRef} aria-modal="true" className={`dialog outline-none ${className}`} aria-describedby={undefined} aria-labelledby={rest["aria-labelledby"]} onEscapeKeyDown={keep} onPointerDownOutside={keep} onInteractOutside={keep} onFocusOutside={keep} onOpenAutoFocus={(e) => (e.preventDefault(), box.current?.focus({ preventScroll: true }))} onKeyDown={(e) => (onKeyDown?.(e), trapTab(e, box.current))} {...rest}>
          {children}
        </DialogContent>
      </div>
    </DialogRoot>
  );
}

/** "Close esc" at the end of a dialog's bar; Settings has its own close. */
export function CloseButton({ onClose }: { onClose: () => void }) {
  const tr = useT();
  if (useEmbedded()) return null;
  return (
    <Button variant="ghost" kbd="esc" onClick={onClose}>
      {tr("Close")}
    </Button>
  );
}
