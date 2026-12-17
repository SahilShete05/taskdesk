// Reacting to a Slack message from the Inbox, like Slack's own hover bar (docs/inbox.md, "Reading Slack"): the smiley
// opens a picker with Slack's quick reactions and a search over every emoji (standard and the workspace's own);
// ↑↓←→ move, ↵ picks, Esc closes. The reaction goes to Slack in code, the person's own click only.
import { useEffect, useMemo, useState } from "react";
import { I } from "./icons.tsx";
import { useT } from "./i18n.ts";
import { emojiChar, searchEmoji } from "./slackview.ts";
import { IconButton, SearchField, SearchEmpty } from "./ui.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "./components/ui/popover.tsx";

export function EmojiFace({ name, map, custom }: { name: string; map: Record<string, string> | null; custom: Record<string, string> }) {
  const base = name.split("::")[0];
  const skin = Number(/::skin-tone-([2-6])/.exec(name)?.[1]) || undefined;
  const ch = emojiChar(map, base, skin);
  if (ch) return <span className="sl-emoji">{ch}</span>;
  if (custom[base]) return <img className="sl-emoji-img" src={custom[base]} alt={`:${base}:`} />;
  return <span className="sl-small">{`:${base}:`}</span>;
}

const COLS = 8;

export function SlackReactPicker({ onPick, map, custom, small }: { onPick: (name: string) => void; map: Record<string, string> | null; custom: Record<string, string>; small?: boolean }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const list = useMemo(() => searchEmoji(map, custom, q, 48), [map, custom, q]);
  useEffect(() => setAt(0), [q]);
  const pick = (n: string) => {
    setOpen(false);
    setQ("");
    onPick(n);
  };
  // The field keeps the focus; the arrows move in the grid, ↵ picks (Esc and a click outside: Radix closes it).
  const key = (e: React.KeyboardEvent) => {
    const move: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLS, ArrowUp: -COLS };
    if (e.key === "Enter" && list[at]) return e.preventDefault(), e.stopPropagation(), pick(list[at]);
    if (move[e.key] !== undefined) {
      e.preventDefault();
      e.stopPropagation();
      setAt((a) => Math.min(list.length - 1, Math.max(0, a + move[e.key])));
    }
  };
  return (
    <Popover open={open} onOpenChange={(o) => (setOpen(o), o || setQ(""))}>
      <PopoverTrigger asChild>
        <IconButton size="sm" label={tr("Add a reaction")} tip={tr("Add a reaction")} className={small ? "sl-react-add" : undefined}>
          <I.react />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent onEscapeKeyDown={(e) => { if (q) (e.preventDefault(), setQ("")); }} align={small ? "start" : "end"} className="sl-react-pick" aria-label={tr("Add a reaction")} onKeyDown={key}>
        <SearchField className="sl-react-q" value={q} placeholder={tr("Search emoji")} onChange={setQ} />
        <span className="sl-react-grid" role="listbox" aria-label={tr("Emoji")}>
          {list.map((n, i) => (
            // One emoji of the grid, like Slack's: an option the arrows reach from the field, a click picks it.
            <span key={n} role="option" aria-selected={i === at} className={i === at ? "sl-react-opt on" : "sl-react-opt"} title={`:${n}:`} aria-label={tr("React with {emoji}", { emoji: `:${n}:` })} onMouseEnter={() => setAt(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(n)}>
              <EmojiFace name={n} map={map} custom={custom} />
            </span>
          ))}
        </span>
        {!list.length && <SearchEmpty query={q} things={tr("emoji")} onClear={() => setQ("")} />}
      </PopoverContent>
    </Popover>
  );
}
