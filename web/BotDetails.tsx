import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";
import { charts, metrics, type Chart, type Goal } from "../server/goaltypes.ts";
import { api, type Bot, type BotStats, type Task, type WorkflowJob } from "./api.ts";
import {
  BentoBigChart,
  BentoSparkline,
  BentoSpendRing,
  formatGoalTarget,
  formatGoalValue,
  goalLatest,
  goalOnTarget,
  shortDay,
} from "./BentoCharts.tsx";
import {
  BotFace,
  FACE_COLORS,
  followBotPointer,
  makeFace,
  parseFace,
  stopBotPointer,
} from "./BotFace.tsx";
import { expression } from "./botface.ts";
import { useChatGraph, type AskGoal } from "./BotGoal.tsx";
import { LEVEL_DESCRIPTIONS, LEVELS, money } from "./Bots.tsx";
import { Input } from "./components/ui/input.tsx";
import { Label } from "./components/ui/label.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { useConfirm } from "./ConfirmDialog.tsx";
import { t, uiLocale, useT } from "./i18n.ts";
import { I } from "./icons.tsx";
import { toggleAllJobs, toggleJob } from "./jobs.tsx";
import { ago } from "./md.tsx";
import { cronText, nextRunText, schedTitle } from "./Panel.tsx";
import { amAdmin, getMe, initial, isMine, isMultiplayer, myId, personColor, personName } from "./team.ts";
import { Button, Chip, Dialog, IconButton, IconRow, Select, Switch } from "./ui.tsx";
import { record, undoable } from "./undo.ts";
import { safeHref } from "./links.ts";
import { STATUS_LABEL, type WorkStatus } from "./worklist.ts";
import { WORK_EVENT, type WorkEvent } from "./WorkList.tsx";

type BotDetailsProps = {
  task: Task;
  stats?: BotStats;
  sheet: boolean;
  onClose: () => void;
  ask: AskGoal;
  initialView?: { view: BentoViewKind; param?: string; nonce: number } | null;
};

export type BentoViewKind =
  | "goal"
  | "goals"
  | "newgoal"
  | "editgoal"
  | "profile"
  | "level"
  | "budget"
  | "work"
  | "shipped"
  | "team";

type ViewKind = BentoViewKind;

type Rect = { t: number; l: number; r: number; b: number; w: number; h: number };

type StackEntry = {
  id: number;
  view: ViewKind;
  param?: string;
  key: string;
  originRect?: Rect;
  originRadius?: number;
  autoAddWork?: boolean;
};

const EASE = "cubic-bezier(.2, 0, 0, 1)";
const FULL_CLIP = "inset(0px 0px 0px 0px round 0px)";
const COMPANION_THEMES = ["builder", "doctor", "banker", "developer", "gardener", "rim"] as const;
const SWATCH_IDS = ["blue", "purple", "teal", "green", "orange", "red"] as const;

const LEVEL_META = [
  { color: "gray", icon: "search" as const },
  { color: "blue", icon: "pencil" as const },
  { color: "green", icon: "shield" as const },
  { color: "purple", icon: "sparkle" as const },
] as const;

const CHART_NAMES: Record<Chart, string> = {
  area: "Area",
  line: "Line",
  bars: "Bars",
  steps: "Steps",
  dots: "Dots",
  lollipop: "Lollipop",
  progress: "Progress",
};

const flash = (msg: string) => window.dispatchEvent(new CustomEvent("taskdesk:flash", { detail: msg }));

function clipOf(r: Rect, rad = 12): string {
  return `inset(${r.t}px ${r.r}px ${r.b}px ${r.l}px round ${rad}px)`;
}

function reducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function faceAccentCss(face: string): string {
  const parsed = parseFace(face);
  const defaults: Record<string, string> = {
    builder: "blue",
    doctor: "red",
    banker: "yellow",
    developer: "teal",
    gardener: "green",
    rim: "purple",
  };
  const colorId = parsed?.color || (parsed ? defaults[parsed.glyph] : "blue") || "blue";
  return FACE_COLORS.find((c) => c.id === colorId)?.css ?? "var(--tile-blue)";
}

function isGoalTrackingActive(task: Task, goal: Goal): boolean {
  if (!goal.tracking) return false;
  const job = task.workflow?.jobs.find((j) => j.id === goal.id);
  return job ? !job.paused : !goal.paused;
}

function goalJobOf(task: Task, goal: Goal): WorkflowJob | undefined {
  return task.workflow?.jobs.find((j) => j.id === goal.id);
}

function useKeyGoalIds(taskId: string, allGoals: Goal[]) {
  const storageKey = `bot-key-goals:${taskId}`;
  const [savedIds, setSavedIds] = useState<string[] | null>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) {
        setSavedIds(null);
        return;
      }
      const parsed = JSON.parse(raw);
      setSavedIds(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : null);
    } catch {
      setSavedIds(null);
    }
  }, [storageKey]);

  const keyIds = useMemo(() => {
    const valid = new Set(allGoals.map((g) => g.id));
    if (savedIds) {
      const kept = savedIds.filter((id) => valid.has(id)).slice(0, 4);
      if (kept.length > 0) return kept;
    }
    return allGoals.slice(0, 4).map((g) => g.id);
  }, [allGoals, savedIds]);

  const toggleKey = useCallback(
    (id: string) => {
      const set = new Set(keyIds);
      if (set.has(id)) {
        if (set.size <= 1) {
          flash(t("Keep at least one goal on overview"));
          return;
        }
        set.delete(id);
      } else {
        if (set.size >= 4) {
          flash(t("Up to 4 goals on overview"));
          return;
        }
        set.add(id);
      }
      const next = [...set];
      setSavedIds(next);
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
    },
    [keyIds, storageKey],
  );

  return { keyIds, toggleKey };
}

function GoArrow({ className }: { className?: string }) {
  return (
    <span className={`bento-go${className ? ` ${className}` : ""}`} aria-hidden="true">
      <span className="bento-go-c"><I.chevron /></span>
      <span className="bento-go-a"><I.arrowUpRight /></span>
    </span>
  );
}

function LevelGlyph({ level }: { level: number }) {
  const icon = LEVEL_META[level]?.icon ?? "pencil";
  if (icon === "search") return <I.search />;
  if (icon === "shield") return <I.shield />;
  if (icon === "sparkle") return <I.sparkle />;
  return <I.pencil />;
}

function LevelPicker({
  level,
  disabled,
  onSelect,
}: {
  level: 0 | 1 | 2 | 3;
  disabled?: boolean;
  onSelect: (lvl: 0 | 1 | 2 | 3) => void;
}) {
  const tr = useT();
  return (
    <>
      <div className="bento-levels">
        {LEVELS.map((name, i) => {
          const lvl = i as 0 | 1 | 2 | 3;
          const active = level === lvl;
          const meta = LEVEL_META[i];
          return (
            <Button
              key={name}
              variant="ghost"
              disabled={disabled}
              aria-pressed={active}
              className={`bento-lv${active ? " on" : ""}`}
              onClick={() => onSelect(lvl)}
            >
              <span className={`bento-ico ${meta.color}`}>
                <LevelGlyph level={i} />
              </span>
              <span className="bento-lv-n">{tr(name)}</span>
              <span className="bento-lv-check" aria-hidden="true">
                <I.check />
              </span>
            </Button>
          );
        })}
      </div>
      <IconRow as="div" wrap className="bento-lv-hint" icon={<I.info />}>{tr(LEVEL_DESCRIPTIONS[level])}</IconRow>
    </>
  );
}

function GoalDetailView({
  task,
  goal,
  chatGraph,
  onOpen,
  onBack,
}: {
  task: Task;
  goal: Goal;
  chatGraph: ReturnType<typeof useChatGraph>;
  onOpen: (view: ViewKind, param: string | undefined, key: string, el: HTMLElement | null) => void;
  onBack: () => void;
}) {
  const tr = useT();
  const mine = isMine(task);
  const [confirmEl, confirm] = useConfirm();
  const [showAllHist, setShowAllHist] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [trackingPreview, setTrackingPreview] = useState<{ firstCheck: number; timeZone: string } | null>(null);

  const valid = goal.readings.filter((r): r is { at: number; value: number; note?: string } => r.value != null);
  const latest = goalLatest(goal);
  const first = valid[0]?.value ?? null;
  const delta = latest != null && first != null ? latest - first : null;
  const goodDelta = delta != null && (goal.direction === "down" ? delta < 0 : delta > 0);
  const ok = goalOnTarget(goal);
  const trackingOn = isGoalTrackingActive(task, goal);
  const job = goalJobOf(task, goal);
  const shownInChat = !chatGraph.hidden && chatGraph.goal?.id === goal.id;
  const canShowInChat = valid.length > 1 && !task.channel;

  const act = async (action: string, extra?: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    try {
      if (action === "preview-track") {
        setTrackingPreview(await api.previewGoalTracking(task.id, goal.id));
        return;
      }
      await api.setBot(task.id, { goal: { action, id: goal.id, ...extra } });
      if (action === "track") {
        setTrackingPreview(null);
        flash(tr("Tracking started"));
      } else if (action === "stop") {
        flash(tr("Goal deleted"));
        onBack();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggleTracking = async () => {
    if (!mine || busy) return;
    if (!goal.tracking) {
      await act("preview-track");
      return;
    }
    if (job) {
      setBusy(true);
      try {
        await toggleJob(task, job);
      } finally {
        setBusy(false);
      }
    } else {
      await act("preview-track");
    }
  };

  const togglePinChat = (checked: boolean) => {
    if (checked) {
      chatGraph.showGoal(goal.id);
      flash(tr("Shown above chat"));
    } else {
      chatGraph.setVisible(false);
      flash(tr("Hidden from chat"));
    }
  };

  const deleteGoal = async () => {
    const yes = await confirm({
      title: tr("Delete “{name}”?", { name: goal.metric }),
      body: tr("Its chart and reading history will be removed."),
      action: tr("Delete"),
    });
    if (yes) await act("stop");
  };

  const reversed = [...goal.readings].reverse();
  const visibleRows = showAllHist ? reversed : reversed.slice(0, 5);

  return (
    <div className="bento-dv">
      {confirmEl}
      {trackingPreview && (
        <Dialog
          className="goal-editor"
          aria-label={tr("Start tracking?")}
          onClose={() => setTrackingPreview(null)}
        >
          <h2>{tr("Start tracking?")}</h2>
          <dl className="goal-tracking-facts">
            <dt>{tr("Metric")}</dt>
            <dd>{goal.metric}</dd>
            <dt>{tr("First check")}</dt>
            <dd>
              {new Intl.DateTimeFormat(uiLocale(), {
                dateStyle: "medium",
                timeStyle: "short",
                timeZone: trackingPreview.timeZone,
              }).format(trackingPreview.firstCheck)}{" "}
              · {trackingPreview.timeZone}
            </dd>
            <dt>{tr("Repeats")}</dt>
            <dd>{tr("Daily")}</dd>
          </dl>
          <p>{tr("Each check uses AI to measure and update the chart. Improvement attempts require separate approval.")}</p>
          <div className="goal-dialog-actions">
            <Button variant="ghost" disabled={busy} onClick={() => setTrackingPreview(null)}>
              {tr("Cancel")}
            </Button>
            <Button
              variant="primary"
              busy={busy}
              onClick={() => void act("track", { firstCheck: trackingPreview.firstCheck })}
            >
              {tr("Start tracking")}
            </Button>
          </div>
        </Dialog>
      )}

      <div className="bento-tile bento-static">
        <div className="bento-hero-val">
          <span className="bento-big bento-big-hero">
            {latest == null ? tr("No reading") : formatGoalValue(latest, goal.unit)}
          </span>
          {delta != null && delta !== 0 && (
            <span className={`bento-delta bento-delta-lg ${goodDelta ? "ok" : "off"}`}>
              {delta < 0 ? <I.arrowDown /> : <I.arrowUp />}
              {formatGoalValue(Math.abs(Number(delta.toFixed(1))), goal.unit)}
            </span>
          )}
          <span className={`bento-badge bento-ml-auto ${ok ? "ok" : "off"}`}>
            {ok ? <I.check /> : <I.target />}
            {ok ? tr("On target") : tr("Off target")}
          </span>
        </div>
        <div className="bento-hero-badges">
          <span className="bento-badge bento-outline">
            <I.target />
            {tr("Goal")} {formatGoalTarget(goal)}
          </span>
          {!trackingOn && (
            <span className="bento-badge">
              <I.pause />
              {goal.tracking ? tr("Paused") : tr("Proposed")}
            </span>
          )}
          <span className="bento-badge bento-outline">
            <I.history />
            {tr("{n} readings", { n: valid.length })}
          </span>
        </div>
        <BentoBigChart goal={goal} />
      </div>

      {(mine || canShowInChat) && (
        <div className="bento-tile bento-static">
          <div className="bento-list bento-list-flush">
            {mine && (
              <label className="bento-li">
                <span className={`bento-ico ${trackingOn ? "green" : "gray"}`}>
                  <I.activity />
                </span>
                <span className="bento-li-grow">
                  <span className="bento-li-t">{tr("Tracking")}</span>
                  <span className="bento-li-s">
                    {trackingOn
                      ? job
                        ? cronText(job.cron)
                        : tr("Checks daily")
                      : goal.tracking
                        ? tr("Paused")
                        : tr("Not started")}
                  </span>
                </span>
                <Switch checked={trackingOn} disabled={busy} onCheckedChange={() => void toggleTracking()} />
              </label>
            )}
            {canShowInChat && (
              <label className="bento-li">
                <span className="bento-ico blue">
                  <I.trendChart />
                </span>
                <span className="bento-li-grow">
                  <span className="bento-li-t">{tr("Show above chat")}</span>
                </span>
                <Switch checked={shownInChat} onCheckedChange={togglePinChat} />
              </label>
            )}
          </div>
        </div>
      )}

      {mine && (
        <div className="bento-row-actions">
          <Button
            variant="outline"
            className="bento-flex1"
            onClick={(e) => onOpen("editgoal", goal.id, `editgoal:${goal.id}`, e.currentTarget)}
          >
            <I.pencil /> {tr("Edit goal")}
          </Button>
          <Button
            variant="danger"
            aria-label={tr("Delete goal")}
            disabled={busy}
            onClick={() => void deleteGoal()}
          >
            <I.trash />
          </Button>
        </div>
      )}

      {error && <span className="bento-err" role="alert">{error}</span>}

      <div className="bento-tile bento-static bento-row-tile">
        <span className="bento-ico gray">
          <I.database />
        </span>
        <span className="bento-li-grow">
          <span className="bento-li-t">{goal.source}</span>
          {goal.description && goal.description !== goal.source && (
            <span className="bento-li-s">{goal.description}</span>
          )}
        </span>
        {job && (
          <span className="bento-badge sm bento-outline">
            <I.clock />
            {cronText(job.cron)}
          </span>
        )}
      </div>

      <div className="bento-tile bento-static">
        <div className="bento-tile-h">
          <span>{tr("History")}</span>
          <span className="bento-badge sm">{goal.readings.length}</span>
        </div>
        <div className="bento-list">
          {visibleRows.map((reading, idx) => {
            const origIdx = goal.readings.length - 1 - idx;
            const prev = origIdx > 0 ? goal.readings[origIdx - 1]?.value : null;
            const dd = reading.value != null && prev != null ? reading.value - prev : null;
            const better = dd != null && (goal.direction === "down" ? dd < 0 : dd > 0);
            return (
              <div key={`${reading.at}-${origIdx}`} className="bento-li">
                <span className="bento-hist-date">{shortDay(reading.at)}</span>
                <span className="bento-li-grow">
                  <span className="bento-li-v">
                    {reading.value == null ? tr("No reading") : formatGoalValue(reading.value, goal.unit)}
                  </span>
                  {reading.note && <span className="bento-li-s bento-li-note">{reading.note}</span>}
                </span>
                {dd == null ? (
                  <span className="bento-delta flat">{tr("Start")}</span>
                ) : (
                  <span className={`bento-delta ${dd === 0 ? "flat" : better ? "ok" : "off"}`}>
                    {dd === 0
                      ? "±0"
                      : `${dd > 0 ? "+" : "−"}${formatGoalValue(Math.abs(Number(dd.toFixed(1))), goal.unit === "%" ? "%" : "", true)}`}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {!showAllHist && goal.readings.length > 5 && (
          <div className="bento-hist-more">
            <Button size="sm" variant="ghost" onClick={() => setShowAllHist(true)}>
              {tr("Show all {n}", { n: goal.readings.length })}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function AllGoalsView({
  task,
  allGoals,
  keyIds,
  onToggleKey,
  onOpen,
}: {
  task: Task;
  allGoals: Goal[];
  keyIds: string[];
  onToggleKey: (id: string) => void;
  onOpen: (view: ViewKind, param: string | undefined, key: string, el: HTMLElement | null) => void;
}) {
  const tr = useT();
  const mine = isMine(task);
  const keySet = new Set(keyIds);
  const keyGoals = allGoals.filter((g) => keySet.has(g.id));
  const restGoals = allGoals.filter((g) => !keySet.has(g.id));

  const renderRow = (g: Goal) => {
    const ok = goalOnTarget(g);
    const active = isGoalTrackingActive(task, g);
    const latest = goalLatest(g);
    const starred = keySet.has(g.id);
    return (
      <div key={g.id} className="bento-li bento-li-rowwrap">
        <Button
          variant="ghost"
          className="bento-li bento-li-btn"
          data-bento-key={`row:${g.id}`}
          onClick={(e) => onOpen("goal", g.id, `row:${g.id}`, e.currentTarget)}
        >
          <span className={`bento-dot ${!active ? "idle" : ok ? "ok" : "off"}`} />
          <span className="bento-li-grow">
            <span className="bento-li-t">{g.metric}</span>
          </span>
          <BentoSparkline goal={g} mini />
          <span className="bento-li-v bento-li-val">
            {latest == null ? "—" : formatGoalValue(latest, g.unit)}
          </span>
        </Button>
        <IconButton
          size="sm"
          className={`bento-star${starred ? " on" : ""}`}
          label={starred ? tr("Remove from overview") : tr("Pin to overview")}
          aria-pressed={starred}
          onClick={() => onToggleKey(g.id)}
        >
          <I.star />
        </IconButton>
      </div>
    );
  };

  return (
    <div className="bento-dv">
      <div className="bento-tile bento-static">
        <div className="bento-tile-h">
          <I.star />
          <span>{tr("On overview")}</span>
          <span className="bento-tile-h-right">
            <span className="bento-badge sm">{keyGoals.length}/4</span>
          </span>
        </div>
        <div className="bento-list">{keyGoals.map(renderRow)}</div>
      </div>

      {restGoals.length > 0 && (
        <div className="bento-tile bento-static">
          <div className="bento-tile-h">
            <span>{tr("More")}</span>
            <span className="bento-tile-h-right">
              <span className="bento-badge sm">{restGoals.length}</span>
            </span>
          </div>
          <div className="bento-list">{restGoals.map(renderRow)}</div>
        </div>
      )}

      {mine && (
        <Button
          variant="outline"
          className="bento-dashed-btn"
          data-bento-key="newgoal2"
          onClick={(e) => onOpen("newgoal", undefined, "newgoal2", e.currentTarget)}
        >
          <I.plus /> {tr("New goal")}
        </Button>
      )}
    </div>
  );
}

function NewGoalView({
  task,
  ask,
  onBack,
}: {
  task: Task;
  ask: AskGoal;
  onBack: () => void;
}) {
  const tr = useT();
  const bot = task.bot!;
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  const presets = ["Deploy time", "Test coverage", "Error rate", "Queue time"];

  const submit = async () => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError("");
    try {
      await ask(trimmed);
      flash(tr("Asked {name}", { name: bot.name }));
      onBack();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="bento-dv"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="bento-tile bento-static">
        <div className="bento-tile-h">
          <span className="bento-ico green">
            <I.target />
          </span>
          <span>{tr("What should improve?")}</span>
        </div>
        <Input
          ref={inputRef}
          value={text}
          placeholder={tr("e.g. Deploys under 8 minutes")}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="bento-presets">
          {presets.map((preset) => (
            <Chip key={preset} onClick={() => setText(tr(preset))}>
              {tr(preset)}
            </Chip>
          ))}
        </div>
      </div>

      <div className="bento-tile bento-static bento-row-tile">
        <span className="bento-ico gray">
          <BotFace face={bot.face} size={22} />
        </span>
        <span className="bento-helper-text">
          {tr("{name} finds a metric, measures a baseline and asks you before tracking.", { name: bot.name })}
        </span>
      </div>

      {error && <span className="bento-err" role="alert">{error}</span>}

      <div className="bento-row-actions">
        <Button variant="primary" type="submit" busy={busy} disabled={busy || !text.trim()} className="bento-flex1">
          {tr("Ask {name}", { name: bot.name })}
        </Button>
      </div>
    </form>
  );
}

function EditGoalView({
  task,
  goal,
  onBack,
}: {
  task: Task;
  goal: Goal;
  onBack: () => void;
}) {
  const tr = useT();
  const id = useId();
  const [description, setDescription] = useState(goal.description || goal.metric);
  const [direction, setDirection] = useState<"up" | "down">(goal.direction);
  const [target, setTarget] = useState(String(goal.target));
  const [style, setStyle] = useState<Chart | "auto">(goal.chartOverride ?? "auto");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    const parsedTarget = Number(target);
    if (busy || !description.trim() || Number.isNaN(parsedTarget)) return;
    setBusy(true);
    setError("");
    try {
      await api.setBot(task.id, {
        goal: {
          action: "configure",
          id: goal.id,
          description: description.trim(),
          target: parsedTarget,
          direction,
          chartOverride: style === "auto" ? null : style,
        },
      });
      flash(tr("Goal saved"));
      onBack();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="bento-dv"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="bento-tile bento-static">
        <div className="bento-field">
          <Label htmlFor={`${id}-desc`}>{tr("Goal description")}</Label>
          <Textarea
            id={`${id}-desc`}
            rows={3}
            maxLength={240}
            required
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <div className="bento-field">
          <Label>{tr("Target")}</Label>
          <div className="bento-input-row">
            <Select
              ariaLabel={tr("Direction")}
              value={direction}
              onChange={(v) => setDirection(v as "up" | "down")}
              options={[
                { value: "down", label: tr("≤ at most") },
                { value: "up", label: tr("≥ at least") },
              ]}
            />
            <Input
              type="number"
              step="any"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              className="bento-flex1"
            />
            <span className="bento-badge bento-unit-badge">{goal.unit || "#"}</span>
          </div>
        </div>
        <div className="bento-field">
          <Label>{tr("Chart style")}</Label>
          <Select
            ariaLabel={tr("Chart style")}
            value={style}
            onChange={(v) => setStyle(v as Chart | "auto")}
            options={[
              { value: "auto", label: tr("Auto · Bot chooses") },
              ...charts.map((c) => ({ value: c, label: tr(CHART_NAMES[c]) })),
            ]}
          />
        </div>
      </div>
      {error && <span className="bento-err" role="alert">{error}</span>}
      <div className="bento-sticky-foot">
        <Button variant="ghost" disabled={busy} onClick={onBack}>
          {tr("Cancel")}
        </Button>
        <Button variant="primary" type="submit" busy={busy} disabled={busy || !description.trim()}>
          {tr("Save")}
        </Button>
      </div>
    </form>
  );
}

function ProfileEditView({ task, onBack }: { task: Task; onBack: () => void }) {
  const tr = useT();
  const id = useId();
  const bot = task.bot!;
  const initialParsed = parseFace(bot.face);
  const [name, setName] = useState(bot.name);
  const [job, setJob] = useState(bot.job);
  const [theme, setTheme] = useState<string>(initialParsed?.glyph || "builder");
  const [color, setColor] = useState<string>(initialParsed?.color || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const draftFace = useMemo(() => {
    if (!initialParsed && theme === "builder" && !color) return bot.face;
    return makeFace(theme, color);
  }, [bot.face, color, initialParsed, theme]);

  const accentCss = faceAccentCss(draftFace);

  const activeColorId = useMemo(() => {
    if (color) return color;
    const found = FACE_COLORS.find((c) => c.css === accentCss);
    return found?.id ?? "blue";
  }, [accentCss, color]);

  const save = async () => {
    const cleanName = name.trim();
    const cleanJob = job.trim();
    if (busy || !cleanName || !cleanJob) return;
    const patch: Partial<Pick<Bot, "name" | "job" | "face">> = {};
    if (cleanName !== bot.name) patch.name = cleanName;
    if (cleanJob !== bot.job) patch.job = cleanJob;
    if (draftFace !== bot.face) patch.face = draftFace;

    if (!Object.keys(patch).length) {
      onBack();
      return;
    }
    const previous = Object.fromEntries(
      Object.keys(patch).map((k) => [k, bot[k as keyof typeof patch]]),
    );
    setBusy(true);
    setError("");
    try {
      await api.setBot(task.id, patch);
      record(tr("Changed the Bot {name}", { name: bot.name }), () => api.setBot(task.id, previous));
      flash(tr("Profile saved"));
      onBack();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="bento-dv"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div
        className="bento-tile bento-static bento-av-hero"
        onPointerMove={followBotPointer}
        onPointerLeave={stopBotPointer}
      >
        <span className="bento-avatar-box bento-avatar-hero" style={{ "--bento-face": accentCss } as CSSProperties}>
          <BotFace face={draftFace} size={68} state="Idle" />
        </span>
        <div className="bento-swatches">
          {SWATCH_IDS.map((cid) => {
            const c = FACE_COLORS.find((x) => x.id === cid)!;
            const active = (color || "") === cid || (!color && accentCss === c.css);
            return (
              <Button
                key={cid}
                variant="ghost"
                aria-label={cid}
                aria-pressed={active}
                className={`bento-sw${active ? " on" : ""}`}
                style={{ "--bento-sw": c.css } as CSSProperties}
                onClick={() => setColor(cid)}
              />
            );
          })}
        </div>
        <div className="bento-themes">
          {COMPANION_THEMES.slice(0, 5).map((t) => {
            const active = theme === t;
            return (
              <Button
                key={t}
                variant="ghost"
                aria-label={t}
                aria-pressed={active}
                className={`bento-th${active ? " on" : ""}`}
                onClick={() => setTheme(t)}
              >
                <BotFace face={makeFace(t, activeColorId)} size={30} state="Idle" />
              </Button>
            );
          })}
        </div>
      </div>

      <div className="bento-tile bento-static">
        <div className="bento-field">
          <Label htmlFor={`${id}-name`}>{tr("Name")}</Label>
          <Input
            id={`${id}-name`}
            required
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="bento-field">
          <Label htmlFor={`${id}-job`}>{tr("Description")}</Label>
          <Input
            id={`${id}-job`}
            required
            maxLength={600}
            value={job}
            onChange={(e) => setJob(e.target.value)}
          />
        </div>
      </div>

      {error && <span className="bento-err" role="alert">{error}</span>}

      <div className="bento-sticky-foot">
        <Button variant="ghost" disabled={busy} onClick={onBack}>
          {tr("Cancel")}
        </Button>
        <Button variant="primary" type="submit" busy={busy} disabled={busy || !name.trim() || !job.trim()}>
          {tr("Save")}
        </Button>
      </div>
    </form>
  );
}

function PermissionView({ task }: { task: Task }) {
  const tr = useT();
  const bot = task.bot!;
  const mine = isMine(task);
  const [busy, setBusy] = useState(false);

  const pick = async (next: 0 | 1 | 2 | 3) => {
    if (!mine || busy || next === bot.level) return;
    const prev = bot.level;
    setBusy(true);
    try {
      await api.setBot(task.id, { level: next });
      record(tr("Changed permission to {level}", { level: tr(LEVELS[next]) }), () => api.setBot(task.id, { level: prev }));
      flash(tr(LEVELS[next]));
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bento-dv">
      <div className="bento-tile bento-static">
        <LevelPicker level={bot.level} disabled={!mine || busy} onSelect={(l) => void pick(l)} />
      </div>
    </div>
  );
}

function BudgetView({ task, stats, onBack }: { task: Task; stats?: BotStats; onBack: () => void }) {
  const tr = useT();
  const bot = task.bot!;
  const mine = isMine(task);
  const spent = stats?.spent ?? 0;
  const [cap, setCap] = useState(bot.budget || 50);
  const [busy, setBusy] = useState(false);
  const dirty = cap !== bot.budget;
  const maxSlider = Math.max(200, Math.ceil((bot.budget || 50) / 50) * 50 * 2);
  const pct = cap > 0 ? Math.round((spent / cap) * 100) : 0;

  const now = new Date();
  const dayOfMonth = Math.max(1, now.getDate());
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const monthShort = now.toLocaleDateString(uiLocale(), { month: "short" });
  const projected = (spent / dayOfMonth) * daysInMonth;
  const overBudget = cap > 0 && spent > cap;
  const nearBudget = cap > 0 && !overBudget && spent / cap >= 0.8;

  // Group spends into 4 weeks of the current month
  const weeks = useMemo(() => {
    const arr = [0, 0, 0, 0];
    for (const s of bot.spends ?? []) {
      const d = new Date(s.at);
      if (d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()) {
        const w = Math.min(3, Math.floor((d.getDate() - 1) / 7));
        arr[w] += s.usd;
      }
    }
    return arr;
  }, [bot.spends]);
  const maxWeek = Math.max(...weeks, 0.01);

  const save = async () => {
    if (!mine || busy || !dirty) return;
    const prev = bot.budget;
    setBusy(true);
    try {
      await api.setBot(task.id, { budget: cap });
      record(tr("Changed monthly budget to {amount}", { amount: `$${cap}` }), () => api.setBot(task.id, { budget: prev }));
      flash(tr("Budget set to ${n}/mo", { n: cap }));
      onBack();
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bento-dv">
      <div className="bento-tile bento-static bento-budget-hero">
        <span className="bento-ring">
          <BentoSpendRing spent={spent} cap={cap} size={156} stroke={14} />
          <span className="bento-ring-center">
            <b className="bento-ring-big">{money(spent)}</b>
            <span>{cap > 0 ? tr("of ${cap} · {pct}%", { cap, pct }) : tr("this month")}</span>
          </span>
        </span>
        <div className="bento-hero-badges bento-center-badges">
          <span className="bento-badge bento-outline">
            <I.trendChart />≈ {money(projected)} {tr("by {month} {day}", { month: monthShort, day: daysInMonth })}
          </span>
          <span className={`bento-badge ${overBudget || nearBudget ? "off" : "ok"}`}>
            {overBudget || nearBudget ? <I.warn /> : <I.check />}
            {overBudget ? tr("Over budget") : nearBudget ? tr("Near budget") : tr("Within budget")}
          </span>
        </div>
      </div>

      {mine && (
        <div className="bento-tile bento-static">
          <div className="bento-tile-h">
            <span>{tr("Monthly budget")}</span>
            <span className="bento-tile-h-right bento-big bento-big-sm">${cap}</span>
          </div>
          <input type="range" className="bento-range" min={0} max={maxSlider} step={5} value={cap} aria-label={tr("Monthly budget")} style={{ "--bento-p": `${(cap / maxSlider) * 100}%` } as CSSProperties} onChange={(e) => setCap(Number(e.target.value))} />
          <div className="bento-scale">
            <span>$0</span>
            <span>${Math.round(maxSlider / 2)}</span>
            <span>${maxSlider}</span>
          </div>
          <div className="bento-presets">
            {[25, 50, 100, 150].map((v) => (
              <Chip key={v} on={cap === v} onClick={() => setCap(v)}>
                ${v}
              </Chip>
            ))}
          </div>
        </div>
      )}

      <div className="bento-tile bento-static">
        <div className="bento-tile-h">
          <span>{tr("Per week")}</span>
          <span className="bento-tile-h-right">
            <span className="bento-badge sm">{monthShort}</span>
          </span>
        </div>
        <div className="bento-wbars">
          {weeks.map((w, i) => (
            <div key={i} className={`bento-wbar${i === 3 ? " last" : ""}`}>
              <span className="bento-wbar-amt">{money(w)}</span>
              <i style={{ height: `${Math.max(6, (w / maxWeek) * 70)}%` }} />
              <span>W{i + 1}</span>
            </div>
          ))}
        </div>
        {stats && stats.aiCost > 0 && (
          <div className="bento-ai-cost-row">
            <span>{tr("AI use · this week")}</span>
            <strong>{money(stats.aiCost)}</strong>
          </div>
        )}
      </div>

      {mine && (
        <div className="bento-sticky-foot">
          <Button variant="ghost" disabled={busy} onClick={onBack}>
            {tr("Cancel")}
          </Button>
          <Button variant="primary" busy={busy} disabled={busy || !dirty} onClick={() => void save()}>
            {tr("Save")}
          </Button>
        </div>
      )}
    </div>
  );
}

function WorkView({ task, autoAdd }: { task: Task; autoAdd?: boolean }) {
  const tr = useT();
  const mine = isMine(task);
  const jobs = task.workflow?.jobs ?? [];
  const onCount = jobs.filter((j) => !j.paused).length;
  const allOn = jobs.length > 0 && onCount === jobs.length;
  const workItems = task.work ?? [];
  const [adding, setAdding] = useState(!!autoAdd);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const addInput = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    if (adding) addInput.current?.focus({ preventScroll: true });
  }, [adding]);

  const addWork = async () => {
    const title = draft.trim();
    if (!title || busy) return;
    setBusy(true);
    try {
      await undoable(
        tr("Added “{title}” to the work list", { title: title.slice(0, 40) }),
        () => api.setWork(task.id, { title, status: "backlog" }),
        (r) => r.item && api.setWork(task.id, { id: r.item.id, remove: true }),
      );
      setDraft("");
      setAdding(false);
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bento-dv">
      <div className="bento-tile bento-static bento-row-tile">
        <span className="bento-ico orange bento-ico-lg">
          <I.calendar />
        </span>
        <span className="bento-li-grow">
          <span className="bento-big bento-big-sm">
            {jobs.length}
            <small>{tr(jobs.length === 1 ? "job" : "jobs")}</small>
          </span>
          <span>
            {onCount > 0 ? (
              <span className="bento-badge sm ok">{tr("{n} on", { n: onCount })}</span>
            ) : (
              <span className="bento-badge sm off">
                <I.pause />
                {jobs.length > 0 ? tr("All paused") : tr("None")}
              </span>
            )}
          </span>
        </span>
        {mine && jobs.length > 0 && (
          <Button
            size="sm"
            variant={allOn ? "outline" : "primary"}
            onClick={() => toggleAllJobs(task)}
          >
            {allOn ? <I.pause /> : <I.play />}
            {allOn ? tr("Pause all") : tr("Resume all")}
          </Button>
        )}
      </div>

      {jobs.length > 0 && (
        <div className="bento-tile bento-static">
          <div className="bento-list bento-list-flush">
            {jobs.map((j) => {
              const on = !j.paused;
              const title = j.title || schedTitle(j.prompt);
              return (
                <label key={j.id} className="bento-li">
                  <span className={`bento-ico ${on ? "green" : "gray"}`}>
                    {on ? <I.zap /> : <I.pause />}
                  </span>
                  <span className="bento-li-grow">
                    <span className="bento-li-t">{title}</span>
                    <span className="bento-li-s bento-sched">
                      <I.clock />
                      {cronText(j.cron)}
                      {on && j.nextRunAt ? ` · ${tr("next {when}", { when: nextRunText(j.nextRunAt) })}` : ""}
                    </span>
                  </span>
                  <Switch checked={on} disabled={!mine} onCheckedChange={() => void toggleJob(task, j)} />
                </label>
              );
            })}
          </div>
        </div>
      )}

      {workItems.length > 0 && (
        <div className="bento-tile bento-static">
          <div className="bento-tile-h">
            <span>{tr("Work list")}</span>
            <span className="bento-badge sm">{workItems.length}</span>
          </div>
          <div className="bento-list">
            {workItems.map((w) => {
              const nextStatus: WorkStatus = w.status === "backlog" ? "doing" : w.status === "doing" ? "done" : "backlog";
              const href = safeHref(w.url);
              return (
                <div key={w.id} className="bento-li">
                  <span className={`bento-dot ${w.status === "done" ? "ok" : w.status === "doing" ? "off" : "idle"}`} />
                  <span className="bento-li-grow">
                    <span className="bento-li-t">
                      {href ? <a href={href} target="_blank" rel="noreferrer">{w.title}</a> : w.title}
                    </span>
                    {w.note && <span className="bento-li-s">{w.note}</span>}
                  </span>
                  {mine ? (
                    <>
                      <Chip
                        onClick={() => {
                          record(
                            tr("Moved “{title}” to {status}", { title: w.title.slice(0, 40), status: tr(STATUS_LABEL[nextStatus]) }),
                            () => api.setWork(task.id, { id: w.id, status: w.status }),
                          );
                          void api.setWork(task.id, { id: w.id, status: nextStatus }).catch((e: Error) => flash(e.message));
                        }}
                      >
                        {tr(STATUS_LABEL[w.status])}
                      </Chip>
                      <IconButton
                        size="sm"
                        label={tr("Remove")}
                        onClick={() => {
                          record(
                            tr("Removed “{title}”", { title: w.title.slice(0, 40) }),
                            () => api.setWork(task.id, { title: w.title, status: w.status, note: w.note, url: w.url }),
                          );
                          void api.setWork(task.id, { id: w.id, remove: true }).catch((e: Error) => flash(e.message));
                        }}
                      >
                        <I.close />
                      </IconButton>
                    </>
                  ) : (
                    <span className="bento-badge sm bento-outline">{tr(STATUS_LABEL[w.status])}</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {mine && !adding && (
        <Button variant="outline" className="bento-dashed-btn" onClick={() => setAdding(true)}>
          <I.plus /> {tr("Add work")}
        </Button>
      )}
      {mine && adding && (
        <form
          className="bento-add-row"
          onSubmit={(e) => {
            e.preventDefault();
            void addWork();
          }}
        >
          <Input
            ref={addInput}
            value={draft}
            placeholder={tr("What should run, and when?")}
            onChange={(e) => setDraft(e.target.value)}
            className="bento-flex1"
          />
          <Button variant="primary" type="submit" busy={busy} disabled={busy || !draft.trim()}>
            {tr("Add")}
          </Button>
        </form>
      )}
    </div>
  );
}

function ShippedView({ task, stats }: { task: Task; stats?: BotStats }) {
  const tr = useT();
  const shipped = stats?.shipped ?? 0;
  const doneItems = (task.work ?? []).filter((w) => w.status === "done");
  const monthShort = new Date().toLocaleDateString(uiLocale(), { month: "short" });

  return (
    <div className="bento-dv">
      <div className="bento-tile bento-static bento-row-tile">
        <span className="bento-ico purple bento-ico-lg">
          <I.pr />
        </span>
        <span className="bento-big bento-big-sm">
          {shipped}
          <small>
            {tr(shipped === 1 ? "PR" : "PRs")} · {monthShort}
          </small>
        </span>
      </div>
      <div className="bento-tile bento-static">
        {doneItems.length > 0 ? (
          <div className="bento-list bento-list-flush">
            {doneItems.map((w) => {
              const href = safeHref(w.url);
              return (
                <div key={w.id} className="bento-li">
                  <span className="bento-ico purple">
                    <I.merge />
                  </span>
                  <span className="bento-li-grow">
                    <span className="bento-li-t">
                      {href ? <a href={href} target="_blank" rel="noreferrer">{w.title}</a> : w.title}
                    </span>
                    {w.doneAt && <span className="bento-li-s">{shortDay(w.doneAt)}</span>}
                  </span>
                  <span className="bento-badge sm purple">{tr("Done")}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <span className="bento-helper-text">
            {shipped > 0
              ? tr("{n} pull requests merged in the last 7 days.", { n: shipped })
              : tr("No pull requests shipped in the last 7 days.")}
          </span>
        )}
      </div>
    </div>
  );
}

function TeamView({ task }: { task: Task }) {
  const tr = useT();
  const bot = task.bot!;
  const me = getMe();
  const multi = isMultiplayer();
  const mine = isMine(task);
  const people = me.people ?? [];
  const ownerId = task.owner ?? me.person ?? "owner";
  const ownerDisplay = task.owner ? personName(task.owner) : me.name || tr("You");
  const team = bot.team ?? [];
  const others = people.filter((p) => p.id !== ownerId);
  const availableToAdd = others.filter((p) => !team.includes(p.id));
  const [busy, setBusy] = useState(false);
  const [ownerDraft, setOwnerDraft] = useState(task.ownerOffer?.to ?? task.owner ?? "");

  useEffect(() => {
    setOwnerDraft(task.ownerOffer?.to ?? task.owner ?? "");
  }, [task.owner, task.ownerOffer?.to]);

  const members = [
    { id: ownerId, name: ownerDisplay, role: tr("Owner"), isOwner: true, color: personColor(task.owner) || "var(--tile-orange)" },
    ...team
      .filter((id) => id !== task.owner)
      .map((id) => ({
        id,
        name: personName(id),
        role: bot.manager === id ? tr("Manager") : tr("Team"),
        isOwner: false,
        color: personColor(id),
      })),
  ];

  const updateTeam = async (nextTeam: string[], nextManager?: string | null, nextNotify?: "manager" | "team", label?: string) => {
    if (!mine || busy) return;
    const prev = { team, manager: bot.manager ?? null, notify: bot.notify ?? "manager" };
    const cleanManager = nextManager !== undefined
      ? nextManager
      : bot.manager && nextTeam.includes(bot.manager)
        ? bot.manager
        : null;
    const cleanNotify = nextNotify !== undefined
      ? nextNotify
      : nextTeam.length === 0
        ? "manager"
        : (bot.notify ?? "manager");
    setBusy(true);
    try {
      await api.setBot(task.id, { team: nextTeam, manager: cleanManager, notify: cleanNotify });
      if (label) record(label, () => api.setBot(task.id, prev));
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const addMember = (id: string) => {
    if (team.includes(id)) return;
    void updateTeam(
      [...team, id],
      undefined,
      undefined,
      tr("Added {name} to {bot}", { name: personName(id), bot: bot.name }),
    );
  };

  const removeMember = (id: string) => {
    const next = team.filter((x) => x !== id);
    void updateTeam(
      next,
      bot.manager === id ? null : undefined,
      next.length === 0 ? "manager" : undefined,
      tr("Removed {name} from {bot}", { name: personName(id), bot: bot.name }),
    );
  };

  const setRouting = (value: string) => {
    if (value === "__team__") {
      void updateTeam(team, bot.manager ?? null, "team");
    } else {
      const nextManager = value === ownerId ? null : value;
      void updateTeam(team, nextManager, "manager");
    }
  };

  const offerOwner = async (target: string) => {
    if (!mine || busy || !task.owner || !target) return;
    const nextTeam = target !== task.owner && !team.includes(target) ? [...team, target] : team;
    setBusy(true);
    try {
      await api.setBot(task.id, {
        ...(nextTeam !== team ? { team: nextTeam } : {}),
        owner: target,
      });
      flash(
        target === task.owner
          ? tr("Handover offer canceled")
          : tr("{name} is offered to {person}: theirs once they take it over.", { name: bot.name, person: personName(target) }),
      );
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const respondOffer = async (decline: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await api.takeBot(task.id, decline);
      flash(
        decline
          ? tr("Said no: it stays with {name}.", { name: personName(task.owner) })
          : r.waits
            ? tr("{name} works right now: it is yours as soon as this turn ends.", { name: bot.name })
            : tr("{name} is yours now.", { name: bot.name }),
      );
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const incomingOffer = multi && !!task.owner && task.ownerOffer?.to === myId();
  const routingValue = bot.notify === "team" && team.length > 0 ? "__team__" : bot.manager || ownerId;
  const crew = [ownerId, ...team].filter((x, i, a): x is string => !!x && a.indexOf(x) === i);
  const routingOptions = [
    ...crew.map((id) => ({ value: id, label: personName(id) })),
    ...(team.length > 0 ? [{ value: "__team__", label: tr("Everyone on team") }] : []),
  ];
  const ownerOptions = [
    { value: ownerId, label: tr("{name} (current)", { name: ownerDisplay }) },
    ...others.map((p) => ({ value: p.id, label: p.name })),
  ];

  return (
    <div className="bento-dv">
      {incomingOffer && (
        <div className="bento-tile bento-static">
          <div className="bento-tile-h">
            <span>
              {task.ownerOffer?.taken && task.ownerOffer.bot
                ? tr("You took it over")
                : tr("{name} hands this Bot over to you", { name: personName(task.owner) })}
            </span>
          </div>
          <div className="bento-row-actions">
            {task.ownerOffer?.taken && task.ownerOffer.bot ? (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void respondOffer(true)}>
                {tr("Undo")}
              </Button>
            ) : (
              <>
                <Button size="sm" variant="primary" className="bento-flex1" disabled={busy} onClick={() => void respondOffer(false)}>
                  {tr("Take it over")}
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void respondOffer(true)}>
                  {tr("Decline")}
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      <div className="bento-tile bento-static">
        <div className="bento-list bento-list-flush">
          {members.map((m) => (
            <div key={m.id} className="bento-li">
              <span className="bento-person" style={{ background: m.color }}>
                {m.name.trim()[0]?.toUpperCase() || initial(m.id)}
              </span>
              <span className="bento-li-grow">
                <span className="bento-li-t">{m.name}</span>
              </span>
              <span className={`bento-badge sm ${m.isOwner ? "now" : "bento-outline"}`}>{m.role}</span>
              {mine && multi && !m.isOwner && (
                <IconButton
                  size="sm"
                  label={tr("Remove {name}", { name: m.name })}
                  disabled={busy}
                  onClick={() => removeMember(m.id)}
                >
                  <I.close />
                </IconButton>
              )}
            </div>
          ))}
        </div>
      </div>

      {mine && multi && availableToAdd.length > 0 && (
        <div className="bento-tile bento-static">
          <div className="bento-tile-h">
            <I.plus />
            <span>{tr("Add people")}</span>
          </div>
          <div className="bento-presets">
            {availableToAdd.map((p) => (
              <Chip key={p.id} disabled={busy} onClick={() => addMember(p.id)}>
                <span className="bento-av bento-av-sm" style={{ background: personColor(p.id) }}>
                  {initial(p.id)}
                </span>
                {p.name}
              </Chip>
            ))}
          </div>
        </div>
      )}

      {mine && multi && team.length > 0 && (
        <div className="bento-tile bento-static">
          <div className="bento-field">
            <Label>{tr("Questions go to")}</Label>
            <Select
              ariaLabel={tr("Questions go to")}
              value={routingValue}
              disabled={busy}
              onChange={setRouting}
              options={routingOptions}
            />
          </div>
        </div>
      )}

      {mine && multi && task.owner && others.length > 0 && (
        <div className="bento-tile bento-static">
          <div className="bento-field">
            <Label>{tr("Owner")}</Label>
            {task.ownerOffer && !task.ownerOffer.taken ? (
              <div className="bento-row-actions">
                <span className="bento-badge sm off bento-flex1">
                  {tr("Offered to {name}", { name: personName(task.ownerOffer.to) })}
                </span>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void offerOwner(task.owner!)}>
                  {tr("Cancel")}
                </Button>
              </div>
            ) : (
              <div className="bento-input-row">
                <Select
                  ariaLabel={tr("Owner")}
                  value={ownerDraft}
                  disabled={busy}
                  onChange={setOwnerDraft}
                  options={ownerOptions}
                />
                {ownerDraft && ownerDraft !== task.owner && (
                  <Button size="sm" variant="primary" disabled={busy} onClick={() => void offerOwner(ownerDraft)}>
                    {tr("Hand over")}
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {mine && (!multi || others.length === 0) && (
        <div className="bento-tile bento-static bento-row-tile">
          <span className="bento-ico gray">
            <I.people />
          </span>
          <span className="bento-li-grow">
            <span className="bento-li-t">{tr("No teammates yet")}</span>
          </span>
          {amAdmin() && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                location.hash = "#/settings/people";
              }}
            >
              {tr("Add people")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function DetailLayer({
  entry,
  active,
  closing,
  originRect,
  originRadius,
  children,
}: {
  entry: StackEntry;
  active: boolean;
  closing: boolean;
  originRect?: Rect;
  originRadius?: number;
  children: React.ReactNode;
}) {
  const layerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = layerRef.current;
    if (!el || reducedMotion()) return;
    if (originRect) {
      el.animate([{ clipPath: clipOf(originRect, originRadius ?? 12) }, { clipPath: FULL_CLIP }], {
        duration: 420,
        easing: EASE,
      });
    } else {
      el.animate([{ opacity: 0, transform: "translateX(20px)" }, { opacity: 1, transform: "none" }], {
        duration: 280,
        easing: EASE,
      });
    }
    const kids = Array.from(el.querySelectorAll<HTMLElement>(".bento-dv > *"));
    kids.forEach((k, i) => {
      k.animate(
        [
          { opacity: 0, transform: "translateY(14px) scale(.98)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 360, delay: 75 + i * 40, easing: EASE, fill: "backwards" },
      );
    });
  }, [entry.id]);

  useLayoutEffect(() => {
    const el = layerRef.current;
    if (!el || !closing || reducedMotion()) return;
    const kids = Array.from(el.querySelectorAll<HTMLElement>(".bento-dv > *"));
    kids.forEach((k) => {
      k.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(6px)" }], {
        duration: 150,
        easing: EASE,
        fill: "forwards",
      });
    });
    if (originRect) {
      el.animate([{ clipPath: FULL_CLIP }, { clipPath: clipOf(originRect, originRadius ?? 12) }], {
        duration: 320,
        easing: "cubic-bezier(.4, 0, .2, 1)",
        fill: "forwards",
      });
    } else {
      el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: "forwards" });
    }
  }, [closing]);

  return (
    <div
      ref={layerRef}
      className={`bento-layer bento-detail${!active ? " bento-under" : ""}`}
      aria-hidden={!active}
    >
      {children}
    </div>
  );
}

export function BotDetails({ task, stats, sheet, onClose, ask, initialView }: BotDetailsProps) {
  const tr = useT();
  const bot = task.bot!;
  const mine = isMine(task);
  const allGoals = useMemo(() => metrics(bot), [bot]);
  const { keyIds, toggleKey } = useKeyGoalIds(task.id, allGoals);
  const chatGraph = useChatGraph(task);

  const [stack, setStack] = useState<StackEntry[]>(() =>
    initialView
      ? [{ id: 1, view: initialView.view, param: initialView.param, key: initialView.param ? `${initialView.view}:${initialView.param}` : initialView.view }]
      : [],
  );
  const [closingId, setClosingId] = useState<number | null>(null);
  const nextId = useRef(initialView ? 2 : 1);
  const vpRef = useRef<HTMLDivElement>(null);
  const lastInitialNonce = useRef(initialView?.nonce ?? 0);

  useEffect(() => {
    if (!initialView || initialView.nonce === lastInitialNonce.current) return;
    lastInitialNonce.current = initialView.nonce;
    const entry: StackEntry = {
      id: nextId.current++,
      view: initialView.view,
      param: initialView.param,
      key: initialView.param ? `${initialView.view}:${initialView.param}` : initialView.view,
    };
    setClosingId(null);
    setStack([entry]);
  }, [initialView]);

  const rectInVp = (el: HTMLElement | null): { rect: Rect; radius: number } | null => {
    const vp = vpRef.current;
    if (!el || !vp) return null;
    const a = el.getBoundingClientRect();
    const b = vp.getBoundingClientRect();
    if (!a.width || !b.width) return null;
    return {
      rect: {
        t: a.top - b.top,
        l: a.left - b.left,
        r: b.right - a.right,
        b: b.bottom - a.bottom,
        w: a.width,
        h: a.height,
      },
      radius: parseFloat(getComputedStyle(el).borderRadius) || 12,
    };
  };

  const openView = useCallback(
    (view: ViewKind, param: string | undefined, key: string, originEl: HTMLElement | null, autoAddWork?: boolean) => {
      const measured = rectInVp(originEl);
      const entry: StackEntry = {
        id: nextId.current++,
        view,
        param,
        key,
        originRect: measured?.rect,
        originRadius: measured?.radius,
        autoAddWork,
      };
      setStack((prev) => [...prev, entry]);
    },
    [],
  );

  const goBack = useCallback(() => {
    setStack((prev) => {
      if (!prev.length) return prev;
      const top = prev[prev.length - 1];
      if (reducedMotion()) return prev.slice(0, -1);
      setClosingId(top.id);
      window.setTimeout(() => {
        setStack((cur) => cur.filter((x) => x.id !== top.id));
        setClosingId((cid) => (cid === top.id ? null : cid));
      }, 310);
      return prev;
    });
  }, []);

  // Listen to ⇧E / ⌘K WORK_EVENT to jump straight into Work view
  useEffect(() => {
    const onWork = (e: Event) => {
      const detail = (e as CustomEvent<WorkEvent>).detail;
      openView("work", undefined, "work", null, detail?.add);
    };
    window.addEventListener(WORK_EVENT, onWork);
    return () => window.removeEventListener(WORK_EVENT, onWork);
  }, [openView]);

  // Escape pops detail view first
  useEffect(() => {
    if (!stack.length) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        goBack();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stack.length, goBack]);

  const titleFor = (entry: StackEntry | undefined): string => {
    if (!entry) return tr("Details");
    switch (entry.view) {
      case "goal":
        return allGoals.find((g) => g.id === entry.param)?.metric ?? tr("Goal");
      case "goals":
        return tr("Goals");
      case "newgoal":
        return tr("New goal");
      case "editgoal":
        return tr("Edit goal");
      case "profile":
        return tr("Edit profile");
      case "level":
        return tr("Permission");
      case "budget":
        return tr("Spend");
      case "work":
        return tr("Work");
      case "shipped":
        return tr("Shipped");
      case "team":
        return tr("Team");
    }
  };

  const visibleTop = stack.findLast((e) => e.id !== closingId);
  const headerTitle = titleFor(visibleTop);
  const hasBack = !!visibleTop;

  // Root Bento calculations
  const faceState = expression({
    busy: task.busy,
    working: stats?.working,
    pending: stats?.pending,
    asking: task.asking,
    needsYou: stats?.needsYou,
    nextWake: stats?.nextWake,
    workflow: task.workflow,
    status: task.status,
  });
  const isWorking = !!(task.busy || stats?.working);
  const statusBadge = isWorking
    ? { label: tr("Working"), cls: "ok", pulse: true }
    : task.asking || stats?.needsYou
      ? { label: tr("Needs you"), cls: "off", pulse: false }
      : stats?.stuck
        ? { label: tr("Stuck"), cls: "off", pulse: false }
        : { label: tr("Idle"), cls: "", pulse: false };

  const keyGoals = useMemo(() => {
    const map = new Map(allGoals.map((g) => [g.id, g]));
    return keyIds.map((id) => map.get(id)).filter((g): g is Goal => !!g);
  }, [allGoals, keyIds]);

  const offCount = allGoals.filter((g) => !goalOnTarget(g)).length;
  const jobs = task.workflow?.jobs ?? [];
  const onJobs = jobs.filter((j) => !j.paused).length;
  const spent = stats?.spent ?? 0;
  const budget = bot.budget ?? 0;
  const spendPct = budget > 0 ? Math.round((spent / budget) * 100) : 0;
  const monthShort = new Date().toLocaleDateString(uiLocale(), { month: "short" });
  const shipped = stats?.shipped ?? 0;
  const levelMeta = LEVEL_META[bot.level] ?? LEVEL_META[1];
  const hasChatGraph = chatGraph.available.length > 0;
  const accentCss = faceAccentCss(bot.face);

  const me = getMe();
  const teamAvatars = [
    {
      id: task.owner ?? me.person ?? "owner",
      letter: (task.owner ? personName(task.owner) : me.name || "Y").trim()[0]?.toUpperCase() || "Y",
      color: personColor(task.owner) || "var(--tile-orange)",
    },
    ...(bot.team ?? [])
      .filter((id) => id !== task.owner)
      .map((id) => ({
        id,
        letter: initial(id),
        color: personColor(id),
      })),
  ];

  const handleTileClick = (view: ViewKind, param: string | undefined, key: string) => (e: MouseEvent<HTMLElement>) => {
    openView(view, param, key, e.currentTarget);
  };

  const renderDetailContent = (entry: StackEntry) => {
    switch (entry.view) {
      case "goal": {
        const g = allGoals.find((x) => x.id === entry.param);
        if (!g) return null;
        return <GoalDetailView task={task} goal={g} chatGraph={chatGraph} onOpen={openView} onBack={goBack} />;
      }
      case "goals":
        return (
          <AllGoalsView
            task={task}
            allGoals={allGoals}
            keyIds={keyIds}
            onToggleKey={toggleKey}
            onOpen={openView}
          />
        );
      case "newgoal":
        return <NewGoalView task={task} ask={ask} onBack={goBack} />;
      case "editgoal": {
        const g = allGoals.find((x) => x.id === entry.param);
        if (!g) return null;
        return <EditGoalView task={task} goal={g} onBack={goBack} />;
      }
      case "profile":
        return <ProfileEditView task={task} onBack={goBack} />;
      case "level":
        return <PermissionView task={task} />;
      case "budget":
        return <BudgetView task={task} stats={stats} onBack={goBack} />;
      case "work":
        return <WorkView task={task} autoAdd={entry.autoAddWork} />;
      case "shipped":
        return <ShippedView task={task} stats={stats} />;
      case "team":
        return <TeamView task={task} />;
    }
  };

  const content = (
    <aside id={`bot-details-${task.id}`} className="panel bot-details-panel bento-panel" aria-label={tr("Bot details")}>
      {sheet && (
        <Button variant="ghost" className="bento-grabber" aria-label={tr("Close details")} onClick={onClose} />
      )}
      <header className={`bento-head${hasBack ? " has-back" : ""}`}>
        <IconButton
          size="sm"
          className="bento-back"
          label={tr("Back")}
          tabIndex={hasBack ? 0 : -1}
          onClick={goBack}
        >
          <I.back />
        </IconButton>
        <div className="bento-title">
          <span key={visibleTop?.id ?? "root"}>{headerTitle}</span>
        </div>
        <IconButton size="sm" label={tr("Close details")} onClick={onClose}>
          <I.close />
        </IconButton>
      </header>

      <div ref={vpRef} className="bento-viewport">
        <div className={`bento-layer${hasBack ? " bento-under" : ""}`} aria-hidden={hasBack}>
          <div className="bento-grid">
            {/* Profile Tile */}
            <Button
              variant="ghost"
              className={`bento-tile ${mine ? "bento-nav" : "bento-static"} bento-profile bento-span2`}
              data-bento-key="profile"
              aria-label={mine ? tr("Edit profile") : bot.name}
              onPointerMove={followBotPointer}
              onPointerLeave={stopBotPointer}
              onClick={mine ? handleTileClick("profile", undefined, "profile") : undefined}
            >
              <span className="bento-avatar-box" style={{ "--bento-face": accentCss } as CSSProperties}>
                <BotFace face={bot.face} size={46} state={faceState} />
              </span>
              <span className="bento-p-main">
                <span className="bento-p-name">{bot.name}</span>
                <span className="bento-p-desc">{bot.job}</span>
                <span className="bento-p-meta">
                  <span className={`bento-badge sm ${statusBadge.cls}`}>
                    <span className={`bento-dot${statusBadge.pulse ? " pulse" : ""}`} />
                    {statusBadge.label}
                  </span>
                  {stats?.lastWake && (
                    <span className="bento-wake" title={tr("Last wake")}>
                      <I.history />
                      {ago(stats.lastWake)}
                    </span>
                  )}
                  {stats?.nextWake && (
                    <span className="bento-wake" title={tr("Next wake")}>
                      <I.clock />
                      {nextRunText(stats.nextWake)}
                    </span>
                  )}
                </span>
              </span>
              {mine && (
                <span className="bento-edit-chip">
                  <I.pencil />
                  {tr("Edit")}
                </span>
              )}
              <span className="bento-wake-track" aria-hidden="true">
                <i style={{ "--bento-p": isWorking ? "65%" : "17%" } as CSSProperties} />
              </span>
            </Button>

            {/* GOALS Section */}
            {(allGoals.length > 0 || mine) && (
              <div className="bento-sec">
                <span>{tr("GOALS")}</span>
                <span className="bento-badge sm">{allGoals.length}</span>
                {mine && (
                  <IconButton
                    size="sm"
                    className="bento-sec-add"
                    label={tr("Add goal")}
                    data-bento-key="newgoal"
                    onClick={handleTileClick("newgoal", undefined, "newgoal")}
                  >
                    <I.plus />
                  </IconButton>
                )}
              </div>
            )}

            {keyGoals.map((g) => {
              const ok = goalOnTarget(g);
              const active = isGoalTrackingActive(task, g);
              const latest = goalLatest(g);
              const showUnitSmall = g.unit && g.unit !== "%" && g.unit !== "$";
              return (
                <Button
                  key={g.id}
                  variant="ghost"
                  className={`bento-tile bento-nav bento-goal ${ok ? "ok" : "off"}${!active ? " is-paused" : ""}`}
                  data-bento-key={`goal:${g.id}`}
                  aria-label={`${g.metric}: ${latest == null ? tr("No reading") : formatGoalValue(latest, g.unit)}, ${tr("target")} ${formatGoalTarget(g)}`}
                  onClick={handleTileClick("goal", g.id, `goal:${g.id}`)}
                >
                  <GoArrow />
                  <span className="bento-g-name">{g.metric}</span>
                  <span className="bento-g-row">
                    <span className="bento-big">
                      {latest == null ? "—" : formatGoalValue(latest, g.unit, true)}
                      {latest != null && showUnitSmall && <small>{g.unit}</small>}
                    </span>
                    {!active && (
                      <span className="bento-badge sm bento-paused-pill" title={tr("Tracking paused")}>
                        <I.pause />
                      </span>
                    )}
                    <span className={`bento-badge sm ${ok ? "ok" : "off"}`}>
                      {ok ? <I.check /> : <I.target />}
                      {formatGoalTarget(g, true)}
                    </span>
                  </span>
                  <BentoSparkline goal={g} />
                </Button>
              );
            })}

            {allGoals.length > 0 && (
              <Button
                variant="ghost"
                className="bento-tile bento-nav bento-allgoals bento-span2"
                data-bento-key="goals"
                aria-label={tr("All {n} goals", { n: allGoals.length })}
                onClick={handleTileClick("goals", undefined, "goals")}
              >
                <span className="bento-allgoals-lbl">{tr("All goals")}</span>
                <span className="bento-dots">
                  {allGoals.map((g) => {
                    const active = isGoalTrackingActive(task, g);
                    const ok = goalOnTarget(g);
                    return <i key={g.id} className={!active ? "idle" : ok ? "ok" : "off"} />;
                  })}
                </span>
                <span className={`bento-badge sm bento-ml-auto ${offCount > 0 ? "off" : "ok"}`}>
                  {offCount > 0 ? tr("{n} off", { n: offCount }) : tr("On target")}
                </span>
                <GoArrow className="bento-go-inline" />
              </Button>
            )}

            {allGoals.length === 0 && mine && (
              <Button
                variant="outline"
                className="bento-dashed-btn bento-span2"
                data-bento-key="newgoal"
                onClick={handleTileClick("newgoal", undefined, "newgoal")}
              >
                <I.plus /> {tr("Set a goal")}
              </Button>
            )}

            {/* RUNNING Section */}
            <div className="bento-sec">
              <span>{tr("RUNNING")}</span>
            </div>

            {/* Spend Tile (row-span 2) */}
            <Button
              variant="ghost"
              className="bento-tile bento-nav bento-budget bento-row2"
              data-bento-key="budget"
              aria-label={tr("Spend {spent}", { spent: money(spent) })}
              onClick={handleTileClick("budget", undefined, "budget")}
            >
              <GoArrow />
              <span className="bento-tile-top">
                <span className="bento-ico blue">
                  <I.wallet />
                </span>
                <span className="bento-t-label">{tr("Spend")}</span>
              </span>
              <span className="bento-ring">
                <BentoSpendRing spent={spent} cap={budget} size={104} stroke={11} />
                <span className="bento-ring-center">
                  <b>{money(spent)}</b>
                  <span>{budget > 0 ? tr("of ${n}", { n: budget }) : tr("this month")}</span>
                </span>
              </span>
              <span className="bento-budget-foot">
                {budget > 0 && <span className="bento-badge sm">{spendPct}%</span>}
                <span>{monthShort}</span>
              </span>
            </Button>

            {/* Work Tile */}
            <Button
              variant="ghost"
              className="bento-tile bento-nav bento-small"
              data-bento-key="work"
              aria-label={tr("Work: {n} jobs", { n: jobs.length })}
              onClick={handleTileClick("work", undefined, "work")}
            >
              <GoArrow />
              <span className="bento-tile-top">
                <span className="bento-ico orange">
                  <I.calendar />
                </span>
                <span className="bento-t-label">{tr("Work")}</span>
              </span>
              <span className="bento-small-bottom">
                <span className="bento-big">
                  {jobs.length}
                  <small>{tr(jobs.length === 1 ? "job" : "jobs")}</small>
                </span>
                {onJobs > 0 ? (
                  <span className="bento-badge sm ok">{tr("{n} on", { n: onJobs })}</span>
                ) : (
                  <span className="bento-badge sm off">
                    <I.pause />
                    {jobs.length > 0 ? tr("Paused") : tr("None")}
                  </span>
                )}
              </span>
              {jobs.length > 0 && (
                <span className="bento-jobdots">
                  {jobs.slice(0, 12).map((j) => (
                    <i key={j.id} className={!j.paused ? "on" : ""} />
                  ))}
                </span>
              )}
            </Button>

            {/* Shipped Tile */}
            <Button
              variant="ghost"
              className="bento-tile bento-nav bento-small"
              data-bento-key="shipped"
              aria-label={tr("Shipped {n} PRs", { n: shipped })}
              onClick={handleTileClick("shipped", undefined, "shipped")}
            >
              <GoArrow />
              <span className="bento-tile-top">
                <span className="bento-ico purple">
                  <I.pr />
                </span>
                <span className="bento-t-label">{tr("Shipped")}</span>
              </span>
              <span className="bento-small-bottom">
                <span className="bento-big">
                  {shipped}
                  <small>{tr(shipped === 1 ? "PR" : "PRs")}</small>
                </span>
                <span className="bento-bars" aria-hidden="true">
                  <i className="bento-bar" style={{ height: "30%" }} />
                  <i className="bento-bar" style={{ height: "55%" }} />
                  <i className="bento-bar" style={{ height: "45%" }} />
                  <i className="bento-bar last" style={{ height: "100%" }} />
                </span>
              </span>
            </Button>

            {/* Permission Tile (span 2) */}
            <Button
              variant="ghost"
              className={`bento-tile ${mine ? "bento-nav" : "bento-static"} bento-level bento-span2`}
              data-bento-key="level"
              aria-label={`${tr("Permission")}: ${tr(LEVELS[bot.level])}`}
              onClick={mine ? handleTileClick("level", undefined, "level") : undefined}
            >
              <span className={`bento-ico bento-ico-lg ${levelMeta.color}`}>
                <LevelGlyph level={bot.level} />
              </span>
              <span className="bento-lv-main">
                <span className="bento-t-label">{tr("Permission")}</span>
                <span className="bento-lv-name">{tr(LEVELS[bot.level])}</span>
              </span>
              <span className="bento-meter" aria-hidden="true">
                {LEVELS.map((name, i) => (
                  <i key={name} className={i <= bot.level ? "on" : ""} />
                ))}
              </span>
              {mine && <GoArrow className="bento-go-mid" />}
            </Button>

            {/* Chart in chat Toggle Tile */}
            {hasChatGraph && (
              <Button
                variant="ghost"
                role="switch"
                aria-checked={!chatGraph.hidden}
                aria-label={tr("Show goal chart above chat")}
                className="bento-tile bento-toggle"
                onClick={() => chatGraph.toggle()}
              >
                <span className="bento-tile-top">
                  <span className="bento-ico blue">
                    <I.trendChart />
                  </span>
                </span>
                <span className="bento-toggle-bottom">
                  <span>
                    <span className="bento-t-label">{tr("Chart in chat")}</span>
                    <span className="bento-toggle-state">
                      {!chatGraph.hidden ? tr("Shown") : tr("Hidden")}
                    </span>
                  </span>
                  <span className="bento-fake-switch" aria-hidden="true" />
                </span>
              </Button>
            )}

            {/* Team Tile */}
            <Button
              variant="ghost"
              className={`bento-tile bento-nav bento-small${!hasChatGraph ? " bento-span2" : ""}`}
              data-bento-key="team"
              aria-label={tr("Team")}
              onClick={handleTileClick("team", undefined, "team")}
            >
              <GoArrow />
              <span className="bento-tile-top">
                <span className="bento-ico gray">
                  <I.people />
                </span>
                <span className="bento-t-label">{tr("Team")}</span>
              </span>
              <span className="bento-small-bottom">
                <span className="bento-stack">
                  {teamAvatars.slice(0, 4).map((m) => (
                    <span key={m.id} className="bento-av" style={{ background: m.color }}>
                      {m.letter}
                    </span>
                  ))}
                </span>
                <span className="bento-big bento-big-md">{teamAvatars.length}</span>
              </span>
            </Button>
          </div>
        </div>

        {/* Stacked Detail Layers */}
        {stack.map((entry, idx) => (
          <DetailLayer
            key={entry.id}
            entry={entry}
            active={idx === stack.length - 1 && entry.id !== closingId}
            closing={entry.id === closingId}
            originRect={entry.originRect}
            originRadius={entry.originRadius}
          >
            {renderDetailContent(entry)}
          </DetailLayer>
        ))}
      </div>
    </aside>
  );

  if (!sheet) return content;
  return (
    <Dialog
      className="bot-details-sheet bento-sheet"
      aria-label={tr("Bot details")}
      onClose={onClose}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          if (stack.length > 0) goBack();
          else onClose();
        }
      }}
    >
      {content}
    </Dialog>
  );
}

/** Compact single-row Bento strip shown at the top of a Bot chat when the screen is too narrow to dock the sidebar. */
export function BotTopBento({
  task,
  stats,
  onExpand,
}: {
  task: Task;
  stats?: BotStats;
  onExpand: (view?: BentoViewKind, param?: string) => void;
}) {
  const tr = useT();
  const bot = task.bot;
  if (!bot) return null;

  const allGoals = metrics(bot);
  const primaryGoal = allGoals[0];
  const primaryLatest = primaryGoal ? goalLatest(primaryGoal) : null;
  const primaryOk = primaryGoal ? goalOnTarget(primaryGoal) : true;
  const primaryActive = primaryGoal ? isGoalTrackingActive(task, primaryGoal) : false;

  const jobs = task.workflow?.jobs ?? [];
  const onJobs = jobs.filter((j) => !j.paused).length;
  const spent = stats?.spent ?? 0;
  const budget = bot.budget ?? 0;
  const levelMeta = LEVEL_META[bot.level] ?? LEVEL_META[1];

  return (
    <div className="bento-top" role="region" aria-label={tr("Bot summary")}>
      {primaryGoal && (
        <Button
          variant="ghost"
          className={`bento-top-tile bento-top-goal ${primaryOk ? "ok" : "off"}`}
          title={primaryGoal.metric}
          aria-label={`${primaryGoal.metric}: ${primaryLatest == null ? tr("No reading") : formatGoalValue(primaryLatest, primaryGoal.unit)}`}
          onClick={() => onExpand("goal", primaryGoal.id)}
        >
          <span className={`bento-dot ${!primaryActive ? "idle" : primaryOk ? "ok" : "off"}`} />
          <span className="bento-top-val">
            {primaryLatest == null ? "—" : formatGoalValue(primaryLatest, primaryGoal.unit)}
          </span>
          <BentoSparkline goal={primaryGoal} mini />
          {allGoals.length > 1 && <span className="bento-badge sm">+{allGoals.length - 1}</span>}
        </Button>
      )}

      <Button
        variant="ghost"
        className="bento-top-tile"
        aria-label={tr("Spend {spent}", { spent: money(spent) })}
        onClick={() => onExpand("budget")}
      >
        <span className="bento-ico blue bento-ico-xs">
          <I.wallet />
        </span>
        <span className="bento-top-val">{money(spent)}</span>
        {budget > 0 && <span className="bento-top-sub">/${budget}</span>}
      </Button>

      <Button
        variant="ghost"
        className="bento-top-tile"
        aria-label={tr("Work: {n} jobs", { n: jobs.length })}
        onClick={() => onExpand("work")}
      >
        <span className="bento-ico orange bento-ico-xs">
          <I.calendar />
        </span>
        <span className="bento-top-val">{onJobs}/{jobs.length}</span>
      </Button>

      <Button
        variant="ghost"
        className="bento-top-tile"
        aria-label={`${tr("Permission")}: ${tr(LEVELS[bot.level])}`}
        onClick={() => onExpand("level")}
      >
        <span className={`bento-ico bento-ico-xs ${levelMeta.color}`}>
          <LevelGlyph level={bot.level} />
        </span>
        <span className="bento-meter bento-meter-sm" aria-hidden="true">
          {LEVELS.map((name, i) => (
            <i key={name} className={i <= bot.level ? "on" : ""} />
          ))}
        </span>
      </Button>

      <IconButton
        size="sm"
        className="bento-top-expand"
        label={tr("Expand Bot details")}
        onClick={() => onExpand()}
      >
        <I.chevronDown />
      </IconButton>
    </div>
  );
}
