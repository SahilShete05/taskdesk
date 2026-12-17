// shadcn's Popover on Taskdesk's tokens: a small card next to its button (pickers, filters, InfoTip's help text, a
// menu with a search field). Radix keeps it on screen, closes it on Esc or a click outside and gives focus back.
import type { ComponentProps } from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { cn } from "../../lib/utils.ts";

export const Popover = (props: ComponentProps<typeof PopoverPrimitive.Root>) => <PopoverPrimitive.Root data-slot="popover" {...props} />;
export const PopoverTrigger = (props: ComponentProps<typeof PopoverPrimitive.Trigger>) => <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
export const PopoverAnchor = (props: ComponentProps<typeof PopoverPrimitive.Anchor>) => <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />;

export function PopoverContent({ className, align = "start", sideOffset = 4, collisionPadding = 8, onEscapeKeyDown, ...props }: ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content onEscapeKeyDown={(e) => {
        onEscapeKeyDown?.(e);
        if (e.target instanceof HTMLInputElement && e.target.closest(".search-field")) e.preventDefault();
      }} data-slot="popover-content" align={align} sideOffset={sideOffset} collisionPadding={collisionPadding} className={cn("z-popover max-h-(--radix-popover-content-available-height) w-72 max-w-[calc(100vw-16px)] overflow-y-auto rounded-sm border border-line bg-popover p-3 text-13 text-popover-foreground shadow-md outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0", className)} {...props} />
    </PopoverPrimitive.Portal>
  );
}
