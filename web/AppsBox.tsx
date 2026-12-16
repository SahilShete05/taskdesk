// Bottom left of the sidebar: the one "Set up" item. Its head opens the setup chat (⇧S) with the number of open
// setup items; below it a row per Taskdesk app the person does not use yet (the desktop app, the phone app), from the
// setup checklist's own checks (`desktop`: Taskdesk saw the Mac app; `iphone`: a phone is paired). Install starts a setup
// session that installs and opens the Mac app, Connect shows the phone app's QR code (⇧I). × hides the item for good
// (`appsBoxClosed` in the person's settings); it also hides by itself 14 days after the first start (`setupBoxShown`
// in setupItems.ts). ⌘K "Show Set up in the sidebar" brings it back.
import type { SetupChecklist } from './api.ts';
import { useT } from './i18n.ts';
import { I } from './icons.tsx';
import { Dot, Button, CloseX, Kbd } from "./ui.tsx";

export type AppRow = 'desktop' | 'iphone';

/** The apps still to show: not done and not unavailable here; the desktop app never inside the desktop app itself. */
export function appsToShow(list: SetupChecklist | null, inDesktopApp: boolean): AppRow[] {
  if (!list) return [];
  const open = (id: AppRow) => {
    const it = list.items.find((i) => i.id === id);
    return !!it && it.state !== 'done' && it.state !== 'na';
  };
  return (['desktop', 'iphone'] as const).filter((id) => open(id) && !(id === 'desktop' && inDesktopApp));
}

const LABEL = { desktop: 'Desktop app', iphone: 'Phone app' } as const;

type Props = { head: string | null; onOpen: () => void; rows: AppRow[]; onClose: () => void; onPair: () => void; onInstall: () => void };

export function AppsBox({ head, onOpen, rows, onClose, onPair, onInstall }: Props) {
  const tr = useT();
  if (!head && !rows.length) return null;
  return (
    <div className="apps-box">
      <div className="apps-head">
        {head ? (
          <Button variant="ghost" className="apps-open" onClick={onOpen} data-tip={tr("Open the setup chat · ⇧S")} kbd="⇧S">
            <Dot tone="ok" />
            <strong>{head}</strong>
          </Button>
        ) : (
          <strong>{tr("Get the Taskdesk apps")}</strong>
        )}
        <CloseX label={tr("Hide for good")} tip={tr("Hide for good (⌘K: Show Set up in the sidebar)")} onClick={onClose} />
      </div>
      {rows.map((r) => (
        <div key={r} className="apps-row">
          <span className="apps-icon">{r === 'desktop' ? <I.laptop /> : <I.phone />}</span>
          <span className="apps-name">{tr(LABEL[r])}</span>
          {r === 'desktop' ? (
            <Button variant="ghost" size="sm" className="apps-act" onClick={onInstall} data-tip={tr("Starts a setup chat: an agent installs the desktop app and opens it")}>
              {tr("Install")}
            </Button>
          ) : (
            <Button variant="ghost" size="sm" className="apps-act" onClick={onPair} data-tip={tr("Shows the QR code for the phone · ⇧I")} kbd="⇧I">
              {tr("Connect")}
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}
