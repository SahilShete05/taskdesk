// Layout-coupled screen skeletons (docs/ui.md "Loading and motion", .claude/rules/loading-skeletons.md).
// Each skeleton reuses the exact container and row CSS classes of its screen so spacing, columns, borders and
// responsive breakpoints stay in sync automatically whenever the UI changes. Keep `design/skeletons.json` updated.
import { Card } from "./ui/parts.tsx";
import { sidebarRowClass } from "./ui/classes.ts";
import { SetRowsSkeleton, Skeleton, SkeletonRows } from "./components/ui/skeleton.tsx";
import { t } from "./i18n.ts";

const SIDE_TITLES = ["sk-w-5", "sk-w-4", "sk-w-6", "sk-w-3", "sk-w-5", "sk-w-4"] as const;
const SIDE_METAS = ["sk-w-2", "sk-w-3", "sk-w-2", "sk-w-1", "sk-w-3", "sk-w-2"] as const;
const ISSUE_TITLES = ["sk-w-4", "sk-w-5", "sk-w-3", "sk-w-5", "sk-w-4", "sk-w-3"] as const;
const INBOX_WHO = ["sk-w-5", "sk-w-4", "sk-w-6", "sk-w-4", "sk-w-5", "sk-w-3"] as const;
const INBOX_PV = ["sk-w-5", "sk-w-4", "sk-w-6", "sk-w-3", "sk-w-5", "sk-w-4"] as const;
const DAY_COLS = ["sk-aic-col-2", "sk-aic-col-4", "sk-aic-col-3", "sk-aic-col-6", "sk-aic-col-5", "sk-aic-col-2", "sk-aic-col-7", "sk-aic-col-4", "sk-aic-col-6", "sk-aic-col-3", "sk-aic-col-5", "sk-aic-col-4", "sk-aic-col-1", "sk-aic-col-3"] as const;
const CODE_LINES = [
  { w: "sk-w-4", indent: "" },
  { w: "sk-w-5", indent: "sk-code-indent-1" },
  { w: "sk-w-6", indent: "sk-code-indent-1" },
  { w: "sk-w-3", indent: "sk-code-indent-2" },
  { w: "sk-w-5", indent: "sk-code-indent-2" },
  { w: "sk-w-2", indent: "sk-code-indent-1" },
  { w: "sk-w-4", indent: "" },
  { w: "sk-w-5", indent: "sk-code-indent-1" },
] as const;

/** Sidebar chat/bot list while `/api/tasks` loads: reuses `.srow` (dot, title, meta, right time). */
export function SidebarTasksSkeleton({ rows = 6, label }: { rows?: number; label?: string }) {
  return (
    <div className="sk-side-list" role="status" aria-busy="true" aria-label={label ?? t("Loading…")}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="srow td-skel" aria-hidden="true">
          <Skeleton shape="circle" className="sk-dot" />
          <div className="srow-text">
            <Skeleton className={`sk-title ${SIDE_TITLES[i % SIDE_TITLES.length]}`} />
            {i % 2 === 0 && <Skeleton className={`sk-meta ${SIDE_METAS[i % SIDE_METAS.length]}`} />}
          </div>
          <span className="srow-time">
            <Skeleton className="sk-time" />
          </span>
        </div>
      ))}
    </div>
  );
}

/** Sidebar bottom drawers (Later, Scheduled, Archived) while loading: reuses `.side-drawers` / `sidebarRowClass({ size: "sm" })`. */
export function SidebarDrawersSkeleton({ botsMode = false }: { botsMode?: boolean }) {
  const count = botsMode ? 1 : 3;
  const widths = ["sk-w-2", "sk-w-3", "sk-w-2"] as const;
  return (
    <div className="side-drawers" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="side-drawer">
          <div className={sidebarRowClass({ size: "sm" }, "td-skel")}>
            <span className="side-row-label">
              <Skeleton className={`sk-title ${widths[i % widths.length]}`} />
            </span>
            <Skeleton className="sk-drawer-n" />
            <Skeleton shape="block" className="sk-chev" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Chat conversation while its events load (or the centre pane on boot): right user bubbles + left agent paragraphs. */
export function ChatSkeleton({ label, centered = false }: { label?: string; centered?: boolean }) {
  return (
    <div className={centered ? "sk-chat sk-chat-center" : "sk-chat"} role="status" aria-busy="true" aria-label={label ?? t("Loading…")}>
      <div className="msg-row user" aria-hidden="true">
        <div className="msg-user td-skel sk-u1">
          <Skeleton className="sk-title sk-w-full" />
          <Skeleton className="sk-title sk-w-4" />
        </div>
      </div>
      <div className="sk-chat-agent" aria-hidden="true">
        <div className="sk-chat-tool">
          <Skeleton shape="circle" className="sk-dot" />
          <Skeleton className="sk-chat-tool-bar" />
        </div>
        <Skeleton className="sk-title sk-w-full" />
        <Skeleton className="sk-title sk-w-6" />
        <Skeleton className="sk-title sk-w-5" />
        <Skeleton className="sk-title sk-w-2" />
      </div>
      <div className="msg-row user" aria-hidden="true">
        <div className="msg-user td-skel sk-u2">
          <Skeleton className="sk-title sk-w-full" />
        </div>
      </div>
      <div className="sk-chat-agent" aria-hidden="true">
        <Skeleton className="sk-title sk-w-6" />
        <Skeleton className="sk-title sk-w-4" />
      </div>
    </div>
  );
}

/** To-dos / Issues page skeleton: matches Simple table, Advanced list, or Kanban board (reuses `.is-*` classes). */
export function IssuesSkeleton({
  simple = true,
  view = "list",
  showGroup = true,
  label,
}: {
  simple?: boolean;
  view?: "list" | "board";
  showGroup?: boolean;
  label?: string;
}) {
  const aria = label ?? t("Loading…");
  if (simple) {
    return (
      <div className="is-list is-simple" role="status" aria-busy="true" aria-label={aria}>
        <div className="is-simple-cols td-skel" aria-hidden="true">
          <span className="is-check-gap" />
          <span className="is-row-title">{t("To-do")}</span>
          {showGroup && <span className="is-col-group">{t("Group")}</span>}
          <span className="is-col-due">{t("Due")}</span>
          <span className="is-col-act" />
        </div>
        {[3, 3].map((n, sec) => (
          <section key={sec} className="is-sec" aria-hidden="true">
            <div className="is-simple-head">
              <Skeleton className="sk-head" />
            </div>
            {Array.from({ length: n }, (_, i) => {
              const idx = sec * 3 + i;
              return (
                <div key={i} className="is-row is-simple-row td-skel">
                  <Skeleton shape="circle" className="sk-check" />
                  <span className="is-row-title">
                    <Skeleton className={`sk-title ${ISSUE_TITLES[idx % ISSUE_TITLES.length]}`} />
                  </span>
                  {showGroup && (
                    <span className="is-col-group">
                      <span className="sk-is-group-wrap">
                        <Skeleton shape="circle" className="sk-dot" />
                        <Skeleton className="sk-is-group" />
                      </span>
                    </span>
                  )}
                  <span className="is-col-due">
                    <span className="sk-is-due-wrap">
                      <Skeleton className="sk-is-due" />
                    </span>
                  </span>
                  <span className="is-col-act" />
                </div>
              );
            })}
          </section>
        ))}
      </div>
    );
  }
  if (view === "board") {
    return (
      <div className="is-board" role="status" aria-busy="true" aria-label={aria}>
        {[3, 2, 2].map((cards, col) => (
          <div key={col} className="is-lane" aria-hidden="true">
            <div className="is-lane-head">
              <Skeleton shape="circle" className="sk-is-st" />
              <Skeleton className="sk-head" />
            </div>
            <div className="is-lane-body">
              {Array.from({ length: cards }, (_, i) => (
                <div key={i} className="is-card td-skel">
                  <div className="is-card-top">
                    <Skeleton shape="block" className="sk-is-prio" />
                    <Skeleton className="sk-is-key" />
                    <span className="sp" />
                    <Skeleton shape="circle" className="sk-av" />
                  </div>
                  <div className="is-card-title">
                    <Skeleton className={`sk-title ${ISSUE_TITLES[(col + i) % ISSUE_TITLES.length]}`} />
                    {i % 2 === 0 && <Skeleton className="sk-title sk-w-3" />}
                  </div>
                  <div className="is-card-meta">
                    <Skeleton shape="block" className="sk-badge" />
                    <Skeleton className="sk-is-due" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="is-list" role="status" aria-busy="true" aria-label={aria}>
      {[3, 3].map((n, sec) => (
        <section key={sec} className="is-sec" aria-hidden="true">
          <div className="is-sec-head">
            <Skeleton shape="block" className="sk-chev" />
            <Skeleton shape="circle" className="sk-is-st" />
            <Skeleton className="sk-head" />
          </div>
          {Array.from({ length: n }, (_, i) => {
            const idx = sec * 3 + i;
            return (
              <div key={i} className="is-row td-skel">
                <Skeleton shape="block" className="sk-is-prio" />
                <Skeleton shape="circle" className="sk-is-st" />
                <span className="is-key">
                  <Skeleton className="sk-is-key" />
                </span>
                <span className="is-row-title">
                  <Skeleton className={`sk-title ${ISSUE_TITLES[idx % ISSUE_TITLES.length]}`} />
                </span>
                <span className="is-row-meta">
                  <Skeleton className="sk-is-group" />
                  <Skeleton className="sk-is-due" />
                  <Skeleton shape="circle" className="sk-av" />
                </span>
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}

/** Inbox conversation list skeleton: reuses `.ib-list`, `.ib-group`, and the 5-column `.ib-row` grid. */
export function InboxListSkeleton({ label }: { label?: string }) {
  return (
    <div className="ib-list" role="status" aria-busy="true" aria-label={label ?? t("Loading…")}>
      {[4, 4].map((n, g) => (
        <div key={g} aria-hidden="true">
          <div className="ib-group">
            <Skeleton className="sk-head" />
          </div>
          {Array.from({ length: n }, (_, i) => {
            const idx = g * 4 + i;
            return (
              <div key={i} className="ib-row td-skel">
                <Skeleton shape="circle" className="sk-dot" />
                <Skeleton shape="block" className="sk-av-sm" />
                <span className="ib-who">
                  <Skeleton className={`sk-ib-who ${INBOX_WHO[idx % INBOX_WHO.length]}`} />
                </span>
                <span className="ib-line">
                  <Skeleton className="sk-ib-subj" />
                  <Skeleton className={`sk-ib-pv ${INBOX_PV[idx % INBOX_PV.length]}`} />
                </span>
                <span className="ib-time">
                  <Skeleton className="sk-time" />
                </span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** Inbox calendar pane skeleton: reuses `.ib-cal-ev` (44px time column + title/meta + colour bar). */
export function InboxCalendarSkeleton({ rows = 4, label }: { rows?: number; label?: string }) {
  const widths = ["sk-w-5", "sk-w-4", "sk-w-6", "sk-w-3"] as const;
  return (
    <div role="status" aria-busy="true" aria-label={label ?? t("Loading…")}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="ib-cal-ev td-skel" aria-hidden="true">
          <div className="ib-cal-time">
            <Skeleton className="sk-time" />
            <Skeleton className="sk-time" />
          </div>
          <div className="ib-cal-main">
            <Skeleton className={`sk-title ${widths[i % widths.length]}`} />
            <Skeleton className="sk-meta sk-w-2" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Usage / AI cost skeleton: matches What you pay total + By provider rows + Per day stacked bar chart. */
export function UsageSkeleton({ label }: { label?: string }) {
  return (
    <div className="aic" role="status" aria-busy="true" aria-label={label ?? t("Loading…")}>
      <div className="mgroup" aria-hidden="true">
        <div className="sk-mgroup-head">
          <Skeleton className="sk-head-wide" />
        </div>
        <div className="aic-total">
          <Skeleton shape="block" className="sk-aic-big" />
          <Skeleton className="sk-aic-split" />
        </div>
      </div>
      <div className="mgroup" aria-hidden="true">
        <div className="sk-mgroup-head">
          <Skeleton className="sk-head-wide" />
        </div>
        {[0, 1, 2].map((i) => (
          <div key={i} className="aic-prov td-skel">
            <Skeleton shape="block" className="aic-mark" />
            <div className="aic-prov-main">
              <div className="aic-prov-top">
                <Skeleton className={`sk-title ${i === 1 ? "sk-w-2" : "sk-w-3"}`} />
                <Skeleton shape="block" className="sk-badge" />
                <Skeleton className="sk-aic-cost" />
              </div>
              <Skeleton className="sk-aic-bar" />
            </div>
          </div>
        ))}
      </div>
      <div className="mgroup" aria-hidden="true">
        <div className="sk-mgroup-head">
          <Skeleton className="sk-head" />
        </div>
        <DayBars />
      </div>
    </div>
  );
}

function DayBars() {
  return (
    <div className="aic-days" aria-hidden="true">
      {DAY_COLS.map((h, i) => (
        <div key={i} className="aic-day">
          <div className="aic-plot">
            <Skeleton shape="block" className={`aic-stack td-skel ${h}`} />
          </div>
          <Skeleton className="sk-aic-lbl" />
        </div>
      ))}
    </div>
  );
}

/** AI cost › Per day while the subscription plans are still being read: the day bars without their heights known. */
export function UsageDaysSkeleton({ label }: { label?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label ?? t("Loading…")}>
      <DayBars />
    </div>
  );
}

/** Settings › Load skeleton: matches Verdict banner + 5 KPI cards (.usum) + CPU/memory chart (.lchart). */
export function LoadSkeleton({ label }: { label?: string }) {
  return (
    <div className="sk-load" role="status" aria-busy="true" aria-label={label ?? t("Loading…")}>
      <div className="lverdict td-skel" aria-hidden="true">
        <Skeleton shape="circle" className="sk-icon" />
        <div className="sk-verdict-body">
          <Skeleton className="sk-title sk-w-2" />
          <Skeleton className="sk-meta sk-w-6" />
        </div>
      </div>
      <div className="usum" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((i) => (
          <Card key={i} size="sm" className="td-skel">
            <Skeleton shape="block" className="sk-kpi-num" />
            <Skeleton className="sk-kpi-lbl" />
          </Card>
        ))}
      </div>
      <div className="mgroup" aria-hidden="true">
        <div className="sk-mgroup-head">
          <Skeleton className="sk-head-wide" />
        </div>
        <div className="lchart">
          <Skeleton shape="block" className="sk-lchart-plot" />
          <div className="lchart-ticks">
            <Skeleton className="sk-lchart-tick" />
            <Skeleton className="sk-lchart-tick" />
            <Skeleton className="sk-lchart-tick" />
            <Skeleton className="sk-lchart-tick" />
          </div>
          <div className="lchart-legend">
            <Skeleton className="sk-lchart-key" />
            <Skeleton className="sk-lchart-key" />
          </div>
        </div>
      </div>
    </div>
  );
}

/** SidePane Changes tab skeleton: reuses `.sp-changes`, `.sp-bar` and `.sp-diff`. */
export function ChangesSkeleton({ label }: { label?: string }) {
  return (
    <div className="sp-changes" role="status" aria-busy="true" aria-label={label ?? t("Loading…")}>
      <div className="sp-bar td-skel" aria-hidden="true">
        <Skeleton className="sk-head" />
        <Skeleton className="sk-val-sm" />
      </div>
      {[0, 1, 2].map((i) => (
        <section key={i} className="sp-diff td-skel" aria-hidden="true">
          <header>
            <Skeleton className="sk-sp-file" />
            <span className="sp-fill" />
            <Skeleton className="sk-val-sm" />
          </header>
          <div className="sk-sp-diff-body">
            <Skeleton className="sk-meta sk-w-5" />
            <Skeleton className="sk-meta sk-w-6" />
            <Skeleton className="sk-meta sk-w-3" />
          </div>
        </section>
      ))}
    </div>
  );
}

/** SidePane file viewer skeleton: line-number gutter + indented code lines. */
export function FileCodeSkeleton({ label }: { label?: string }) {
  return (
    <div className="sk-code" role="status" aria-busy="true" aria-label={label ?? t("Loading…")}>
      {CODE_LINES.map((line, i) => (
        <div key={i} className="sk-code-row" aria-hidden="true">
          <Skeleton className="sk-code-num" />
          <Skeleton className={`sk-meta ${line.w} ${line.indent}`} />
        </div>
      ))}
    </div>
  );
}

/** Model picker list skeleton: provider logo + model name + trailing badge. */
export function ModelPickerSkeleton({ rows = 5, label }: { rows?: number; label?: string }) {
  const widths = ["sk-w-4", "sk-w-3", "sk-w-5", "sk-w-4", "sk-w-3"] as const;
  return (
    <div className="sk-mp-list" role="status" aria-busy="true" aria-label={label ?? t("Loading…")}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="sk-mp-row td-skel" aria-hidden="true">
          <Skeleton shape="circle" className="sk-av" />
          <div className="sk-row-main">
            <Skeleton className={`sk-title ${widths[i % widths.length]}`} />
            <Skeleton className="sk-meta sk-w-2" />
          </div>
          <Skeleton shape="block" className="sk-badge" />
        </div>
      ))}
    </div>
  );
}

/** Lazy-chunk fallback for ModelsPage: top control chips + two vendor sections with provider cards. */
export function ModelsPageSkeleton({ label }: { label?: string }) {
  return (
    <div className="lazy-page" role="status" aria-busy="true" aria-label={label ?? t("Loading…")}>
      <Skeleton className="lazy-page-title" />
      <div className="sk-models-top" aria-hidden="true">
        <Skeleton shape="block" className="mtop-skel-ctl" />
        <Skeleton shape="block" className="mtop-skel-seg" />
      </div>
      {[0, 1].map((s) => (
        <div key={s} className="pcards pcards-skel" aria-hidden="true">
          <div className="acct-section pcards-vendor">
            <Skeleton shape="circle" className="pcards-skel-logo" />
            <Skeleton className="pcards-skel-title" />
          </div>
          <div className="mcards">
            {[0, 1].map((i) => (
              <div key={i} className="pcard pcard-skel">
                <span className="pcard-pick static">
                  <span className="acct-head">
                    <Skeleton shape="circle" className="pcard-skel-logo" />
                    <Skeleton className={i % 2 ? "pcard-skel-name short" : "pcard-skel-name"} />
                    <Skeleton className="pcard-skel-badge" />
                  </span>
                  <Skeleton className={i % 2 ? "pcard-skel-sub wide" : "pcard-skel-sub"} />
                  <Skeleton className="pcard-skel-bar" />
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Lazy-chunk fallback for Hire a Bot: template catalog + job editor box. */
export function HireBotSkeleton({ label }: { label?: string }) {
  return (
    <div className="lazy-page" role="status" aria-busy="true" aria-label={label ?? t("Loading…")}>
      <Skeleton className="lazy-page-title" />
      <div className="sk-hire-grid" aria-hidden="true">
        <div className="mgroup">
          <SkeletonRows rows={5} meta={false} leading="circle" divided />
        </div>
        <div className="mgroup set-skel">
          <Skeleton className="sk-head-wide" />
          <Skeleton shape="block" className="sk-hire-box" />
          <SkeletonRows rows={2} meta={false} trailing="value" />
        </div>
      </div>
    </div>
  );
}

/** Lazy-chunk fallback for Settings pages: page title + two `.mgroup` cards with real `.set-row` dividers. */
export function SettingsPageSkeleton({ label }: { label?: string }) {
  const text = label ?? t("Loading…");
  return (
    <div className="lazy-page" role="status" aria-busy="true" aria-label={text}>
      <Skeleton className="lazy-page-title" />
      <div className="mgroup">
        <SetRowsSkeleton rows={3} label={text} trailing="switch" />
      </div>
      <div className="mgroup">
        <SetRowsSkeleton rows={2} label={text} trailing="value" />
      </div>
    </div>
  );
}
