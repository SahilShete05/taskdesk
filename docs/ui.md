# UI rules (web, desktop app, phone apps)

Taskdesk uses one look everywhere: shadcn's components (Radix + Tailwind v4, in `web/components/ui/`) on our own
tokens, with Geist. The tokens (colors, type, radii, spacing, layers) come from `design/tokens.json`; the shared
React parts are in `web/ui.tsx`; the gallery `#/design` shows all of them. The iPhone (`ios/Taskdesk/Theme.swift`) and
Android (`android/…/Theme.kt`) apps use the same tokens and button kinds. Where things are and how to build new UI:
[design-system.md](design-system.md).

## Rules

1. **Buttons.** `<Button>` / `<IconButton>` (web/ui.tsx), never a raw `<button>` with its own look. One primary
   (dark) button per area. Row actions are outline buttons, minor ones ghost, destructive ones `danger`. No action is
   plain text. Heights: 36 px (default) or 32 px (`sm`); icon buttons 30 px.
   Use small icon-only buttons for recurring actions in rows, cards and toolbars, including run now, pause,
   resume, stop and settings. Give each control a localized accessible name and a tooltip describing what it
   does in its current state. Distinguish the scope of similar actions, such as pausing checks and pausing
   optimization. Keep keyboard focus visible and the touch target easy to hit. Spell out commitments and
   destructive consequences in the confirmation step. Keep command names searchable in the command palette.
1a. **One height per row.** Controls with a visible box (buttons, fields, a search box, a segmented control, a
   filter or Display button) that stand next to each other share one height: a page header or toolbar uses `sm`
   (32 px) for all of them, the primary button included; a form row or dialog footer uses the default (36 px) for
   all. Ghost icon buttons (no box) may sit next to either. A field next to a button takes the button's height
   (`--control-h` / `--control-h-sm`), never a height of its own. The phone apps use the platform's toolbar items,
   which the system sizes alike; no hand-sized capsule between them. Checked by the design audit (`mixed-height`,
   scripts/design-audit.mjs) on every page and window size.
2. **Every control is a shadcn part.** Fields `Input`/`Textarea`, dropdowns `Select`, checkboxes `Checkbox`, one pick
   of a list `RadioGroup` or `Segmented`, on/off `Switch`, toggles `Chip`, action menus `DropdownMenu`, right-click
   menus `ContextMenu`, small floating panels `Popover`, modals `Dialog`, folding parts `Collapsible`. Radix gives
   them the keys (arrows, typeahead, Enter, Esc), focus handling and ARIA. Only file pickers, sliders and colour wells
   stay native. A label names its control with `htmlFor`; never put a `Select` or a button inside a `<label>` (a
   click anywhere on its row would open it).
   No Radix part is modal for the browser: a modal one puts `pointer-events: none`, a scroll lock (an inherited CSS
   variable on `<body>`) and `aria-hidden` on the app, and the browser restyles every node of the page on open and on
   close (~250 ms each with a long chat). Dialogs (`web/surface.tsx`, `components/ui/dialog.tsx`, the confirm dialog)
   pass `modal={false}`, draw their own scrim, keep Tab inside (`web/focustrap.ts`) and say `aria-modal`; `Select` is
   built on the menu's radio items, since Radix's Select is always modal; menus pass `modal={false}`.
2a. **Keys.** An open Radix overlay (dropdown, menu, popover) owns its keys: window key handlers return early on
   `inOverlay(e)` (web/typing.ts). A dialog keeps the app's Esc order (App.tsx): Radix does not close it by itself.
   A key the input method is composing with never reaches a handler (`guardComposing`, web/typing.ts): a new
   handler needs no `isComposing` check of its own.
3. **Short text.** A group shows its title and at most one short line. Longer help goes behind an ⓘ (`InfoTip` in
   `web/ui.tsx`); `SetGroup`'s `note` does this by itself when the note is longer than one line.
   The iPhone app does not use an ⓘ: its settings keep the full footer text (iOS convention).
4. **Rows.** The name first, its meta under it; a state is a `<Badge>` (tones neutral, outline, ok, bad, warn), not a long "a · b · c" text on the right. The row's main action is an outline button; the rest goes
   into its ⋯ menu.
5. **Colors.** Only the tokens of `design/tokens.json` (generated into `web/tokens.css`, `node scripts/tokens.mjs`). Green means live or connected, red means failed or
   destructive; nothing else is colored.
6. **Type.** Only the sizes of the type scale (`--fs-*`). Page titles `--fs-2xl`, group titles `--fs-lg`, body
   `--fs-md`, meta `--fs-sm`.

7. **Loading and motion.** One system (`web/css/motion.css`, tokens `--dur-fast`, `--dur`, `--dur-slow`, `--ease`):
   - **Hard rule, every platform: whatever still loads shows the shimmer**, so the person always sees "more is
     coming". Never a blank area (a white sheet, an empty list, a section that pops in later), never a wrong empty
     state before the first answer ("No models found", "Nothing to do", "Not connected"), never an empty `Suspense`
     fallback (`fallback={null}` or an empty `<div />`), plain static "Loading…" / "Checking…" / "Connecting…" /
     "Searching…" / "Starting…" text, a spinner, a pulse of its own or bouncing dots. A failed load ends the shimmer
     and shows the error; nothing shimmers forever.
   - One look per platform, the same parts under the same names (each drawn in its platform's own way): web
     `Skeleton`, `SkeletonRows`, `SetRowsSkeleton`, `PageSkeleton`, `Shimmer`, `<Button busy>` (`web/ui.tsx`) plus
     layout-coupled screen skeletons (`web/skeletons.tsx`, `web/css/skeletons.css`); iPhone `Skeleton`,
     `SkeletonRows` (with `leading`/`trailing`), `SkeletonBarChart`, `.skeletonPlaceholder()`, `ShimmerMark`,
     `ShimmerText`, `.shimmer()`, `.busy()` (`ios/Taskdesk/Loading.swift`); Android `Skeleton`, `SkeletonRows` (with
     `SkeletonLeading`/`SkeletonTrailing`/`divided`), `SkeletonBarChart`, `ShimmerMark`, `ShimmerText`,
     `Modifier.shimmer()`, `Modifier.busy()` (`android/…/ui/Loading.kt`); the desktop app's own pages a shimmering
     text (`.shim` in `electron/connect.cjs`, `install.cjs`, `cloudpage.cjs`); the page before the web app runs a
     shimmering outline of the app (`web/index.html`).
   - Use layout-coupled screen skeletons (`web/skeletons.tsx` and the co-located phone equivalents registered in
     `design/skeletons.json`, checked by `web/skeletons.test.ts`) so every loading screen reuses the real layout
     containers/rows and stays in sync on future adjustments; `SetRowsSkeleton` / `SkeletonRows` for Settings groups
     and generic lists (title always wider than meta), `Shimmer` for a line or badge that waits ("Checking the code…"),
     and `<Button busy>` while a click is answered (its label shimmers, its size stays). The working line shimmers
     while the agent writes; a running tool row keeps its known label calm with a live dot and shimmers `Running…`
     only inside its opened detail while waiting for output.
   - Coming in: `td-enter` (fade and a 4 px rise) for what appears (toasts, banners, cards, new rows); `td-pop` (fade
     and scale from 95 %) for what opens over the page, the same as the shadcn overlays. Going: a short fade.
   - Hover and press change colour only. `prefers-reduced-motion` stops all of it. Determinate progress stays a
     `Progress` bar (`PartProgress` on the iPhone, `Progress` on Android). Lint: `spinner`, `loading-static` (web,
     iPhone, Android, the desktop app's pages).
8. **Keycaps.** `<Kbd>`: on the Mac the modifiers are drawn glyphs (⇧ ⌘ ⌥ ⌃ ↵ ⌫ ⇥ and the arrows,
   `web/ui/keycap.ts`), elsewhere the words ("Ctrl+Shift+K"). Never a raw `<kbd>`.
   Use `<Button kbd="E">` to keep the shortcut out of the accessible name. For other controls, use `<Kbd hint>`
   and set `aria-keyshortcuts={ariaKeys("E")}` on the control. Keep keys in help and instructions readable.

A new page or component follows these rules from its first version; screenshots of every UI change (light and dark)
go into its PR.

## Small elements

Use the parts in `web/ui/parts.tsx`, `ios/Taskdesk/Parts.swift` and `Theme.swift`, and Android's `ui/Parts.kt`.
The gallery at `#/design` shows the set. Keep the shared cases in `web/ui/parts.cases.json` in sync.

- A **StatusMark** shows the state of a row. Use an outline question for a question (info), an exclamation for a failure (danger), a key for approval (ink), the live wave while working, a clock for later and a muted check in a circle for done. Review has its own symbol. Only a checkbox fills when checked.
- Use an 8-unit **Dot** in lists or 6 inside text and chips, with a gap of 6. A waiting dot is a ring. Keep group colours chosen by the person.
- A **Badge** holds a short state word. Use neutral, outline, ok, bad, warn or now, 22 high or 18 in tight spaces. A **Count** holds a number, 16 high and at least 16 wide. Use neutral or strong ink in lists, filters, headers and the sidebar. Preserve the alert colour for overdue to-dos. Use the same part at 14 on provider logos and at 20 for step numbers (web `StepNumber`). Centre the digits between cap height and baseline, clear inherited tracking, and let multiple digits widen the circle into a pill. Keep the platform's red notification badge on iOS tabs, Android's Material navigation bar and the macOS Dock.
- A **Chip** selects a filter or performs a small action. Use a capsule with an outline when off and ink fill when selected. The two heights are 26/22 on web and 32/28 on phones.
- Use the platform's own icons. The three sizes for inline text, rows and toolbars are 12/16/20 px on web, caption/body/title3 with Dynamic Type on iOS and 16/20/24 dp on Android. Web icon buttons are 30 px or 24 px for inline actions. Keep 44 pt hit areas on iOS and Material's 48 dp on Android (40 dp for dense toolbars).
- Centre a symbol on its text. For wrapping labels use **IconRow** with `wrap` on web or **IconLabel** on phones so it stays on the first line. Keep accessible names for standalone marks and icon buttons. Hide decorative icons from screen readers.

## Design lint

`pnpm design:check` (CI, job "Typecheck, test, build") reads web, iOS and Android and fails on new raw colors,
font sizes, radii, z-index values, fixed inline styles, inline `<svg>` outside `web/icons.tsx`, own dialogs,
`var(--…)` names that no file defines, and one-off parts: a `<button>` with a class of its own (`button-raw`), a
hand-written class of a part that has a component (`part-class`, `count` → `<Count>`, `badge` → `<Badge>`, `notice` and `field-error` → `<Notice>`, `dot` → `<Dot>`, `progress` → `<Progress>`, `empty` → `<Empty>`, `seg` → `<Segmented>`, `chip-btn` → `<Chip>`, `menu` → `<Menu>`), a hand-made `role="menu"` popover (`menu-raw`), a native field, dropdown, `<details>` or hand-made scrim outside the
parts (`control-raw`), a `Select` inside a `<label>` (`select-in-label`), a toggle hover that makes an off toggle look
on (`toggle-hover`), SwiftUI's `.borderedProminent` on the iPhone (`prominent-raw`: its label is always white, white on
the near-white ink in dark mode; use `InkButtonStyle`), styled/filled buttons inside phone navigation toolbars
(`toolbar-button`: iOS 26 already wraps every `ToolbarItem` in Liquid Glass chrome so `.buttonStyle(…)` draws a button
inside a pill; Android `TopAppBar` `actions` use `TextButton`/`IconButton`, not `Button`), `all: unset`
(`css-unset`), a selector given a rule a second time outside `@media` (`selector-dup`; `.a, .b { … }` lists are fine),
and every rule in `web/styles.css` (`styles-rule`: that file only shrinks, new CSS goes into `web/css/`). Today's findings are in `design/lint-baseline.json`; the counts may only go
down (checked against both `design/lint-baseline.json` and the git base commit, so feature PRs do not need to edit `design/lint-baseline.json` when counts drop — only run `node scripts/design-lint.mjs --update` when intentionally resyncing the snapshot or adding a rule). `--list` prints every finding. A value that must
stay gets `design-lint: allow <reason>` on its line. Rules and tests: `scripts/design-lint.mjs`.

## Design audit

`pnpm build && pnpm design:audit` opens every main page (the gallery `#/design`, Chats, To-dos, Later,
Scheduled, Bots, Hire a Bot and the Settings sections) on a test instance with demo data in headless Chrome, at desktop
width (light and dark), the desktop app's narrow window (760 px) and phone width (light and dark). It also opens
states that only show after a key or a click (`STATES` in `scripts/design-audit.mjs`: ⌘K, ?, ⇧A, ⇧P, a settings
search, an open setup item) and the open cards of three demo chats (`DEMO_TASKS`, written into the test instance
before it starts: a multi-pick question, a question with a reminder, a done card with next steps), and the gallery's "Notices in place" shows the floating parts (toast, update panel, setup
checklist) with long texts in the page, so their wrapping is checked at every width. A new dialog or floating part
goes into one of the two. It checks what the static lint cannot see:

- axe-core (WCAG 2.2 AA): contrast, names of buttons and fields, roles;
- colors, font sizes and radii on screen that are no token value;
- pages wider than the screen (sideways overflow);
- errors in the page.

Like the lint it ratchets: `design/audit-baseline.json` holds the counts per page, view and rule, which may only go
down (`--update` after a fix, `--list` shows each finding, `--only design,todos` runs a few pages). `--shots <dir>`
writes a screenshot per page and view, `--compare <old dir>` marks the screens that look different
(`scripts/pngdiff.mjs`, `<dir>/diff/*.png`, `<dir>/summary.md`). The workflow `.github/workflows/design.yml` runs it
every 3 hours on master (and by hand), skips itself when the web UI and the audit did not change since its last run,
and lists the findings in the job summary. Chrome comes from `$CHROME` or the usual places (`scripts/headless.mjs`).
