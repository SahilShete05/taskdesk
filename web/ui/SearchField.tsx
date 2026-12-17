// The one search field of the web and desktop app (docs/search.md): a magnifier on the left, the field, a clear ×
// while it has text, the page's "/" key while it is empty. Esc clears the text, a second Esc leaves the field.
// `SearchEmpty` is what a searched list shows when nothing matches; `Highlight` marks the matched terms in a row's
// title. The matching itself is web/search.ts. Styles: web/css/search-field.css.
import { useCallback, useRef, type ComponentProps, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { I } from "../icons.tsx";
import { Input } from "../components/ui/input.tsx";
import { cn } from "../lib/utils.ts";
import { useT } from "../i18n.ts";
import { ariaKeys } from "../keys.ts";
import { hitParts } from "../search.ts";
import { Button, CloseX, Empty, Kbd } from "./parts.tsx";

export type SearchFieldProps = Omit<ComponentProps<"input">, "value" | "onChange" | "size" | "type" | "ref" | "placeholder"> & {
  value: string;
  onChange: (value: string) => void;
  /** "Search <things>", sentence case, no "…" and no key: "Search to-dos", "Search 214 services". */
  placeholder: string;
  /** For screen readers when it says more than the placeholder; the placeholder otherwise. */
  label?: string;
  /** The page's key that focuses the field ("/"): shown while the field is empty, and on the input's aria-keyshortcuts. */
  shortcut?: string;
  /** "sm" (32 px) in page headers and toolbars, "md" (36 px) in dialogs and forms: one height per row (docs/ui.md 1a). */
  size?: "sm" | "md";
  className?: string;
  ref?: Ref<HTMLInputElement>;
};

export function SearchField({ value, onChange, placeholder, label, shortcut, size = "md", className, ref, onKeyDown, ...rest }: SearchFieldProps) {
  const tr = useT();
  const input = useRef<HTMLInputElement | null>(null);
  const setRef = useCallback(
    (el: HTMLInputElement | null) => {
      input.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref) ref.current = el;
    },
    [ref],
  );
  const keyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Radix may already have prevented dismissal in its capture listener. The field still owns Escape.
    const alreadyPrevented = e.defaultPrevented;
    onKeyDown?.(e);
    if (e.isPropagationStopped() || (!alreadyPrevented && e.defaultPrevented) || e.nativeEvent.isComposing || e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    if (value) {
      // The first Esc clears the text and nothing else (no dialog or page closes with it).
      onChange("");
    } else e.currentTarget.blur();
  };
  return (
    // A click anywhere on the box puts the focus into its field.
    <div
      className={cn("search-field", size === "sm" && "sm", className)}
      onMouseDown={(e) => {
        if (e.target !== input.current && !(e.target as Element).closest("button")) (e.preventDefault(), input.current?.focus());
      }}
    >
      <I.search />
      <Input
        bare
        type="search"
        ref={setRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label ?? placeholder}
        aria-keyshortcuts={shortcut ? ariaKeys(shortcut) : undefined}
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        onKeyDown={keyDown}
        {...rest}
      />
      {value ? (
        <CloseX
          className="search-clear"
          label={tr("Clear search")}
          tip={tr("Clear search · Esc")}
          onClick={() => {
            onChange("");
            input.current?.focus();
          }}
        />
      ) : (
        shortcut && <Kbd hint>{shortcut}</Kbd>
      )}
    </div>
  );
}

/** What a searched list shows when nothing matches: "No <things> match “<q>”." and Clear search. `things` is the
 *  page's noun, translated by the caller (tr("to-dos")). `page` fills the page, `boxed` in a lane or panel. */
export function SearchEmpty({ query, things, onClear, page, boxed, className, children }: { query: string; things: string; onClear: () => void; page?: boolean; boxed?: boolean; className?: string; /** more under the line (a hint, another place to look) */ children?: ReactNode }) {
  const tr = useT();
  return (
    <Empty
      center
      page={page}
      boxed={boxed}
      className={cn("search-empty", className)}
      actions={
        <Button size="sm" onClick={onClear}>
          {tr("Clear search")}
        </Button>
      }
    >
      {tr("No {things} match “{q}”.", { things, q: query.trim() })}
      {children}
    </Empty>
  );
}

/** `text` with the terms of `query` marked (web/search.ts `highlight`): a row's title in a searched list. */
export function Highlight({ text, query }: { text: string; query: string }) {
  if (!query.trim()) return <>{text}</>;
  return (
    <>
      {hitParts(text, query).map((p, i) =>
        p.hit ? (
          <mark key={i} className="search-hit">
            {p.text}
          </mark>
        ) : (
          p.text
        ),
      )}
    </>
  );
}
