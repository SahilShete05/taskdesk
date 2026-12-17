// shadcn's Dialog on Taskdesk's tokens: over the app with the scrim, focus kept inside, focus goes back to where it was.
// Not modal for the browser by default, like the app's frame <Dialog> (web/surface.tsx, which says why): Tab stays
// inside (focustrap.ts) and `aria-modal` tells screen readers the rest is out of reach.
import { useRef, type ComponentProps } from "react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { cn } from "../../lib/utils.ts";
import { trapTab } from "../../focustrap.ts";

export const Dialog = ({ modal = false, ...props }: ComponentProps<typeof DialogPrimitive.Root>) => <DialogPrimitive.Root data-slot="dialog" modal={modal} {...props} />;
export const DialogTrigger = (props: ComponentProps<typeof DialogPrimitive.Trigger>) => <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
export const DialogPortal = (props: ComponentProps<typeof DialogPrimitive.Portal>) => <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
export const DialogClose = (props: ComponentProps<typeof DialogPrimitive.Close>) => <DialogPrimitive.Close data-slot="dialog-close" {...props} />;

/** The scrim. Children are allowed (the content sits inside it, so a long dialog scrolls with the scrim). */
export function DialogOverlay({ className, ...props }: ComponentProps<"div">) {
  // A plain element: Radix draws its overlay only for a modal dialog.
  return <div data-slot="dialog-overlay" data-state="open" className={cn("fixed inset-0 z-overlay grid place-items-start justify-center overflow-y-auto bg-(--scrim) pt-[12vh] pb-6 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0", className)} {...props} />;
}

export function DialogContent({ className, onKeyDown, onEscapeKeyDown, ref, ...props }: ComponentProps<typeof DialogPrimitive.Content>) {
  const box = useRef<HTMLDivElement | null>(null);
  const setRef = (el: HTMLDivElement | null) => {
    box.current = el;
    if (typeof ref === "function") ref(el);
    else if (ref) ref.current = el;
  };
  return <DialogPrimitive.Content onEscapeKeyDown={(e) => {
        onEscapeKeyDown?.(e);
        if (e.target instanceof HTMLInputElement && e.target.closest(".search-field")) e.preventDefault();
      }} ref={setRef} data-slot="dialog-content" aria-modal="true" onKeyDown={(e) => (onKeyDown?.(e), trapTab(e, box.current))} className={cn("relative z-dialog flex w-[min(620px,calc(100vw-32px))] flex-col gap-3 rounded-md bg-surface p-5 text-foreground shadow-lg outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98]", className)} {...props} />;
}

export const DialogTitle = ({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) => <DialogPrimitive.Title data-slot="dialog-title" className={cn("m-0 text-lg font-semibold", className)} {...props} />;
export const DialogDescription = ({ className, ...props }: ComponentProps<typeof DialogPrimitive.Description>) => <DialogPrimitive.Description data-slot="dialog-description" className={cn("text-13 text-ink-muted", className)} {...props} />;
export const DialogFooter = ({ className, ...props }: ComponentProps<"div">) => <div data-slot="dialog-footer" className={cn("flex items-center justify-end gap-2", className)} {...props} />;
