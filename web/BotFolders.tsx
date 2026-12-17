// A Bots folder's heading actions, the same in the sidebar and on the Bots page: on hover + (new subfolder) and ⋯
// (New subfolder, Rename, Delete folder), the ⋯ menu also on right-click; + and Rename open a small form beside the
// heading. A folder is a project (bot.company) or a subfolder in it (bot.unit), its path "Taskdesk / Growth / SEO".
import { useState, type ReactNode } from "react";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "./components/ui/popover.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "./components/ui/dropdown-menu.tsx";
import { Input } from "./components/ui/input.tsx";
import { Label } from "./components/ui/label.tsx";
import { Button } from "./ui.tsx";
import { I } from "./icons.tsx";
import { useT } from "./i18n.ts";

/** Subfolders go at most this deep under a project. */
export const MAX_FOLDER_DEPTH = 3;
const clean = (name: string) => name.replace(/\//g, " ").trim();

export function FolderHead({
  path,
  className,
  canAdd,
  onAddStart,
  onAdd,
  onRename,
  onDelete,
  children,
}: {
  path: string;
  className: string;
  /** false: no + (the deepest level). */
  canAdd: boolean;
  /** Before the form opens: a collapsed folder opens, so the new subfolder shows where it lands. */
  onAddStart?: () => void;
  onAdd: (name: string) => void;
  onRename: (name: string) => void;
  onDelete: () => void;
  /** The heading itself (name, count, chevron). */
  children: ReactNode;
}) {
  const tr = useT();
  const [edit, setEdit] = useState<"add" | "rename" | null>(null);
  const [menu, setMenu] = useState(false);
  const name = path.split(" / ").pop() ?? path;
  const startAdd = () => {
    onAddStart?.();
    setEdit("add");
  };
  return (
    <div className={`${className} has-acts${menu || edit ? " acting" : ""}`} onContextMenu={(e) => (e.preventDefault(), setMenu(true))}>
      <Popover open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <PopoverAnchor asChild>{children}</PopoverAnchor>
        <PopoverContent align="start" className="w-64 p-3">
          <form
            key={edit ?? ""}
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const v = clean(String(new FormData(e.currentTarget).get("name") ?? ""));
              const mode = edit;
              setEdit(null);
              if (!v) return;
              if (mode === "rename") {
                if (v !== name) onRename(v);
              } else onAdd(v);
            }}
          >
            <Label htmlFor="bot-folder-name" className="text-xs text-muted-foreground">
              {edit === "rename" ? tr("Rename folder") : tr("New subfolder in {folder}", { folder: path.split(" / ").join(" › ") })}
            </Label>
            <Input id="bot-folder-name" name="name" autoFocus defaultValue={edit === "rename" ? name : ""} placeholder={tr("Name")} onFocus={(e) => e.currentTarget.select()} />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setEdit(null)}>
                {tr("Cancel")}
              </Button>
              <Button size="sm" variant="primary" type="submit">
                {edit === "rename" ? tr("Rename") : tr("Create")}
              </Button>
            </div>
          </form>
        </PopoverContent>
      </Popover>
      <span className="srow-acts folder-acts">
        {canAdd && (
          <span role="button" tabIndex={-1} className="srow-pin" aria-label={tr("New subfolder")} data-tip={tr("New subfolder")} onClick={startAdd}>
            <I.plus />
          </span>
        )}
        <DropdownMenu open={menu} onOpenChange={setMenu}>
          <DropdownMenuTrigger asChild>
            <span role="button" tabIndex={-1} className="srow-pin srow-more" aria-label={tr("More")} data-tip={tr("More")}>
              <I.more />
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" aria-label={tr("Folder actions")} onCloseAutoFocus={(e) => e.preventDefault()}>
            {canAdd && (
              <DropdownMenuItem onSelect={startAdd}>
                <I.plus />
                <span>{tr("New subfolder")}</span>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => setEdit("rename")}>
              <I.pencil />
              <span>{tr("Rename")}</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onDelete}>
              <I.trash />
              <span>{tr("Delete folder")}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    </div>
  );
}

/** Creates a top-level folder from a right-click in the empty Bots sidebar area. */
export function NewBotFolderPopover({
  at,
  onCreate,
  onClose,
}: {
  at: { x: number; y: number } | null;
  onCreate: (name: string) => void;
  onClose: () => void;
}) {
  const tr = useT();
  if (!at) return null;
  return (
    <Popover open onOpenChange={(o) => !o && onClose()}>
      <PopoverAnchor asChild>
        <span style={{ position: "fixed", left: at.x, top: at.y, width: 1, height: 1, pointerEvents: "none" }} />
      </PopoverAnchor>
      <PopoverContent align="start" className="w-64 p-3" onClick={(e) => e.stopPropagation()}>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const v = clean(String(new FormData(e.currentTarget).get("name") ?? ""));
            onClose();
            if (v) onCreate(v);
          }}
        >
          <Label htmlFor="bot-root-folder-name" className="text-xs text-muted-foreground">
            {tr("New folder")}
          </Label>
          <Input id="bot-root-folder-name" name="name" autoFocus placeholder={tr("Name")} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={onClose}>
              {tr("Cancel")}
            </Button>
            <Button size="sm" variant="primary" type="submit">
              {tr("Create")}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

/** Sticky "New Folder" button below the last chat or Bot when folders are active; anchors its popover directly to the button. */
export function NewFolderButton({
  onCreate,
  size = "sm",
}: {
  onCreate: (name: string) => void;
  size?: "sm" | "md";
}) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="side-new-folder-wrap">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size={size}
            className="side-bots-btn side-new-folder-btn"
          >
            <I.folderPlus />
            <span>{tr("New Folder")}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" sideOffset={6} className="w-64 p-3" onClick={(e) => e.stopPropagation()}>
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const v = clean(String(new FormData(e.currentTarget).get("name") ?? ""));
              setOpen(false);
              if (v) onCreate(v);
            }}
          >
            <Label htmlFor="side-new-folder-name" className="text-xs text-muted-foreground">
              {tr("New Folder")}
            </Label>
            <Input id="side-new-folder-name" name="name" autoFocus placeholder={tr("Name")} />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
                {tr("Cancel")}
              </Button>
              <Button size="sm" variant="primary" type="submit">
                {tr("Create")}
              </Button>
            </div>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  );
}
