import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { api, type Bot, type Task } from "./api.ts";
import { charts, metrics, type Chart } from "../server/goaltypes.ts";
import { I } from "./icons.tsx";
import { Badge, Button, Dialog, IconButton, Select } from "./ui.tsx";
import { Card, CardHeader, CardTitle } from "./components/ui/card.tsx";
import { Input } from "./components/ui/input.tsx";
import { Label } from "./components/ui/label.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./components/ui/collapsible.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { isMine } from "./team.ts";
import { uiLocale, useT } from "./i18n.ts";
import { JobButtons } from "./jobs.tsx";

type Goal = NonNullable<Bot["goal"]>;
const chartInk = {
  blue: "var(--tile-blue)",
  green: "var(--tile-green)",
  purple: "var(--tile-purple)",
  orange: "var(--tile-orange)",
  gray: "var(--tile-gray)",
};

const chartNames: Record<Chart, (tr: ReturnType<typeof useT>) => string> = {
  area: (tr) => tr("Area"),
  line: (tr) => tr("Line"),
  bars: (tr) => tr("Bars"),
  steps: (tr) => tr("Steps"),
  dots: (tr) => tr("Dots"),
  lollipop: (tr) => tr("Lollipop"),
  progress: (tr) => tr("Progress"),
};

const formatValue = (value: number, unit: string) => {
  const number = value.toLocaleString(undefined, { maximumSignificantDigits: 8 });
  if (value === 1 && /^(runs|jobs|tests|builds|metrics)$/.test(unit)) return number + " " + unit.slice(0, -1);
  return unit === "%" ? number + unit : [number, unit].filter(Boolean).join(" ");
};

const shortDate = (at: number) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });

function Trend({ goal, compact = false }: { goal: Goal; compact?: boolean }) {
  const tr = useT();
  const data = goal.readings;
  const gradient = useId();
  const chart = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(320);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(32, entry.contentRect.width)));
    observer.observe(chart.current!);
    return () => observer.disconnect();
  }, []);
  const kind = goal.chartOverride ?? goal.chart ?? "area";
  const progress = kind === "progress";
  const plotHeight = compact ? 62 : 118;
  const top = progress ? 80 : 22;
  const bottom = top + plotHeight;
  const height = bottom + 22;
  const ink = chartInk[goal.color ?? "blue"];
  const values = [goal.target, ...(kind === "bars" || kind === "lollipop" ? [0] : []), ...data.flatMap((r) => r.value ?? [])];
  const lo = Math.min(...values),
    hi = Math.max(...values);
  const scale = lo === hi ? [lo] : [lo, hi];
  const axisWidth = Math.min(width * 0.38, Math.max(...scale.map((v) => formatValue(v, goal.unit).length)) * 7 + 10);
  const right = width - 5;
  const firstAt = data[0].at;
  const lastAt = data.at(-1)!.at;
  const showTimes = new Date(firstAt).toDateString() === new Date(lastAt).toDateString() && firstAt !== lastAt;
  const dateLabel = (at: number) => showTimes
    ? new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : shortDate(at);
  const duration = lastAt - firstAt;
  const timePosition = (at: number) => duration > 0 ? (at - firstAt) / duration : 0.5;
  const x = (at: number) => axisWidth + 4 + (right - axisWidth - 8) * timePosition(at);
  const y = (v: number) => (hi === lo ? top + plotHeight / 2 : bottom - 4 - ((plotHeight - 8) * (v - lo)) / (hi - lo));
  // Close the fill at each gap so a missed check never looks like a measurement.
  let line = "",
    area = "";
  data.forEach((r, i) => {
    if (r.value == null) return;
    const point = x(r.at) + " " + y(r.value);
    const first = data[i - 1]?.value == null;
    line += !first && kind === "steps" ? "H" + x(r.at) + "V" + y(r.value) : (first ? "M" : "L") + point;
    area += (first ? "M" + x(r.at) + " " + bottom : "") + "L" + point;
    if (data[i + 1]?.value == null) area += "L" + x(r.at) + " " + bottom + "Z";
  });
  const latest = data.at(-1)!.value;
  const baseline = data.find((r) => r.value != null)?.value ?? null;
  const distance = baseline == null ? 0 : goal.target - baseline;
  const done = latest != null && (goal.direction === "down" ? latest <= goal.target : latest >= goal.target);
  const fraction = done
    ? 1
    : latest == null || baseline == null || !distance || distance > 0 !== (goal.direction === "up")
      ? 0
      : Math.max(0, Math.min(1, (latest - baseline) / distance));
  const barWidth = Math.max(1, Math.min(28, ((right - axisWidth - 8) / data.length) * 0.65));
  const barX = (at: number) => axisWidth + 4 + barWidth / 2
    + (right - axisWidth - 8 - barWidth) * timePosition(at);
  const targetText = (goal.direction === "down" ? "≤ " : "≥ ") + formatValue(goal.target, goal.unit);
  const latestText = latest == null ? tr("No reading") : formatValue(latest, goal.unit);
  const targetLabel = tr("Goal") + " " + targetText;
  const latestX = (kind === "bars" ? barX : x)(lastAt);
  const labelHalfWidth = latestText.length * 3.5;
  const latestY = latest == null ? top : y(latest);
  const labelY = Math.abs(latestY - 8 - y(goal.target)) < 8 ? latestY - 18 : latestY - 8;
  return (
    // design-lint: allow a time series drawn from measured data
    <svg
      className="goal-trend"
      role="img"
      aria-label={tr("Readings over time") + ": " + latestText + " · " + targetLabel}
      ref={chart}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
    >
      {progress && (
        <g>
          <rect x="5" y="24" width={right - 5} height="8" rx="4" fill="var(--surface-strong)" />
          <rect x="5" y="24" width={(right - 5) * fraction} height="8" rx="4" fill={ink} />
          <text x="5" y="49">0%</text>
          <text x={right} y="49" textAnchor="end">100%</text>
          <text x={width / 2} y="49" textAnchor="middle" fill={ink}>
            {latest == null ? tr("Progress") : tr("{n}% progress", { n: Math.round(fraction * 100) })}
          </text>
        </g>
      )}
      <defs>
        <linearGradient id={gradient} x2="0" y2="1">
          <stop stopColor={ink} stopOpacity=".14" />
          <stop offset="1" stopColor={ink} stopOpacity="0" />
        </linearGradient>
      </defs>
      {scale.map((value) => (
        <g key={value}>
          <text x={axisWidth - 5} y={y(value)} dy=".32em" textAnchor="end">{formatValue(value, goal.unit)}</text>
          <path d={`M${axisWidth} ${y(value)}H${right}`} stroke="var(--line)" />
        </g>
      ))}
      <text x={right} y={top - 12} textAnchor="end">
        {latest == null && latestText + " · "}{targetLabel}
      </text>
      <text x={duration ? axisWidth : x(firstAt)} y={bottom + 15} textAnchor={duration ? "start" : "middle"}>{dateLabel(firstAt)}</text>
      {dateLabel(firstAt) !== dateLabel(lastAt) && (
        <text x={right} y={bottom + 15} textAnchor="end">{dateLabel(lastAt)}</text>
      )}
      {kind === "area" && <path d={area} fill={`url(#${gradient})`} />}
      {kind === "bars" &&
        data.map((r, i) =>
          r.value == null ? null : (
            <rect
              key={i}
              x={barX(r.at) - barWidth / 2}
              y={Math.min(y(0), y(r.value))}
              width={barWidth}
              height={Math.max(1, Math.abs(y(0) - y(r.value)))}
              rx={Math.min(3, barWidth / 3)}
              fill={ink}
            >
              <title>
                {new Date(r.at).toLocaleString()} · {r.value} {goal.unit}
              </title>
            </rect>
          ),
        )}
      <path
        d={`M${axisWidth} ${y(goal.target)}H${right}`}
        stroke="currentColor"
        strokeDasharray="6 5"
        opacity=".55"
        vectorEffect="non-scaling-stroke"
      />
      {kind === "lollipop" &&
        data.map((r, i) =>
          r.value == null ? null : <line key={i} x1={x(r.at)} x2={x(r.at)} y1={y(0)} y2={y(r.value)} stroke={ink} strokeWidth="2" />,
        )}
      {kind !== "bars" && kind !== "dots" && kind !== "lollipop" && (
        <path d={line} fill="none" stroke={ink} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      )}
      {kind !== "bars" &&
        data.map(
          (r, i) =>
            r.value != null &&
            (kind === "dots" ||
              kind === "lollipop" ||
              goal.markers !== false ||
              data[i - 1]?.value == null ||
              data[i + 1]?.value == null) && (
              <circle
                key={i}
                cx={x(r.at)}
                cy={y(r.value)}
                r={i === data.length - 1 ? 4 : kind === "dots" || kind === "lollipop" ? 3 : 2.5}
                fill={ink}
              >
                <title>
                  {new Date(r.at).toLocaleString()} · {r.value} {goal.unit}
                </title>
              </circle>
            ),
        )}
      {latest != null && (
        <text x={Math.min(right - labelHalfWidth, latestX)} y={Math.max(top, labelY)} textAnchor="middle" fill={ink} paintOrder="stroke" stroke="var(--surface)" strokeWidth="4" strokeLinejoin="round">
          {latestText}
        </text>
      )}
    </svg>
  );
}

const hasGoalReadings = (goal: Goal) => goal.readings.length > 0;
const hasGoalValue = (goal: Goal) => goal.readings.some((reading) => reading.value != null);

const BOT_GRAPH_EVENT = "taskdesk:bot-graph";

export function useChatGraph(task: Task) {
  const available = task.channel ? [] : metrics(task.bot).filter(hasGoalReadings);
  const preference = `bot-graph:${task.id}`;
  const readChoice = () => {
    try {
      return localStorage.getItem(preference);
    } catch {
      return null;
    }
  };
  const readHidden = () => {
    try {
      return localStorage.getItem(`${preference}:hidden`) === "true";
    } catch {
      return false;
    }
  };
  const [choice, setChoice] = useState(readChoice);
  const [hidden, setHidden] = useState(readHidden);
  useEffect(() => {
    setChoice(readChoice());
    setHidden(readHidden());
    const onSync = (event: Event) => {
      const detail = (event as CustomEvent<{ taskId?: string }>).detail;
      if (detail?.taskId && detail.taskId !== task.id) return;
      setChoice(readChoice());
      setHidden(readHidden());
    };
    window.addEventListener(BOT_GRAPH_EVENT, onSync);
    return () => window.removeEventListener(BOT_GRAPH_EVENT, onSync);
  }, [task.id]);
  const notify = () => window.dispatchEvent(new CustomEvent(BOT_GRAPH_EVENT, { detail: { taskId: task.id } }));
  const choose = (id: string) => {
    setChoice(id);
    try {
      localStorage.setItem(preference, id);
    } catch {
      // The current chat still honors the selection when storage is disabled.
    }
    notify();
  };
  const setVisible = (visible: boolean) => {
    setHidden(!visible);
    try {
      localStorage.setItem(`${preference}:hidden`, String(!visible));
    } catch {
      // The current chat still honors the selection when storage is disabled.
    }
    notify();
  };
  const toggle = () => setVisible(hidden);
  const showGoal = (id: string) => {
    setChoice(id);
    setHidden(false);
    try {
      localStorage.setItem(preference, id);
      localStorage.setItem(`${preference}:hidden`, "false");
    } catch {
      // The current chat still honors the selection when storage is disabled.
    }
    notify();
  };
  const goal = available.find((item) => item.id === choice) ?? available[0];
  return { available, goal, hidden, choose, toggle, setVisible, showGoal };
}

export function ChatGraph({ graph }: { graph: ReturnType<typeof useChatGraph> }) {
  const tr = useT();
  const { available, goal, hidden, choose, toggle } = graph;
  if (!goal || hidden) return null;
  return (
    <Card className="bot-chat-graph">
      <CardHeader className="bot-detail-heading">
        {available.length > 1 ? (
          <Select ariaLabel={tr("Metric")} value={goal.id} onChange={choose}
            options={available.map((item) => ({ value: item.id, label: item.metric }))} />
        ) : <CardTitle>{goal.metric}</CardTitle>}
        <IconButton size="sm" label={tr("Hide graph")} tip={tr("Hide graph · Restore from More actions")}
          onClick={toggle}><I.close /></IconButton>
      </CardHeader>
      <div className="goal-head"><Trend goal={goal} compact /></div>
    </Card>
  );
}

export type AskGoal = (text: string, baselineId?: string) => Promise<void>;

export function BotGoals({ task, ask }: { task: Task; ask: AskGoal }) {
  const tr = useT();
  const all = metrics(task.bot).sort((a, b) => Number(a.tracking) - Number(b.tracking));
  const [selected, select] = useState("");
  const [expanded, setExpanded] = useState("");
  const opener = useRef<HTMLButtonElement | null>(null);
  const closeMetric = () => {
    select("");
    opener.current?.focus({ preventScroll: true });
  };
  const [showAll, setShowAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = all.find((goal) => goal.id === selected);
  const mine = isMine(task);
  if (!all.length && !mine) return null;
  const cancel = () => {
    setAdding(false);
    setText("");
    setError("");
  };
  return (
    <Card className="bot-detail-card bot-goals">
      {all.length > 0 && (
        <CardHeader className="bot-detail-heading">
          <CardTitle>{tr("Goals")}</CardTitle>
          <Badge size="sm">{all.length}</Badge>
          {mine && <IconButton size="sm" label={tr("Add goal")} onClick={() => setAdding(true)}><I.plus /></IconButton>}
        </CardHeader>
      )}
      {(showAll ? all : all.slice(0, 2)).map((goal) => {
        const last = goal.readings.at(-1)!;
        const value = last.value == null
          ? tr(goal.readings.length === 1 ? "Awaiting baseline" : "No reading")
          : formatValue(last.value, goal.unit);
        const paused = goal.tracking && !task.workflow?.jobs.some((job) => job.id === goal.id && !job.paused);
        const target = tr("Target") + " " + (goal.direction === "down" ? "≤ " : "≥ ") + formatValue(goal.target, goal.unit);
        const status = paused ? tr("Tracking paused") : !goal.tracking ? tr("Proposed goal") : "";
        const hint = [target, status].filter(Boolean).join(" · ");
        return (
          <Collapsible key={goal.id} className="bot-goal-preview" open={expanded === goal.id}
            onOpenChange={(open) => setExpanded(open ? goal.id : "")}>
            <CollapsibleTrigger asChild>
              <Button variant="ghost" className="bot-metric" tip={hint} aria-label={[goal.metric, value, hint].join(" · ")}>
                <span>{goal.metric}</span>
                {paused && <I.pause />}
                {!goal.tracking && last.value != null && <Badge size="sm">{tr("Draft")}</Badge>}
                <strong>{value}</strong>
                <I.chevronDown />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="bot-goal-preview-content">
              {hasGoalValue(goal) ? <div className="goal-head"><Trend goal={goal} compact /></div> : <Badge size="sm">{target}</Badge>}
              <Button size="sm" variant="ghost" aria-haspopup="dialog" onClick={(event) => {
                opener.current = event.currentTarget;
                select(goal.id);
              }}>
                {tr("Goal details")} <I.chevron />
              </Button>
            </CollapsibleContent>
          </Collapsible>
        );
      })}
      {all.length > 2 && (
        <Button size="sm" variant="ghost" className="bot-goals-more" onClick={() => setShowAll(!showAll)} aria-expanded={showAll}
          aria-label={showAll ? tr("Show less") : tr("View all {n} goals", { n: all.length })}>
          {showAll ? tr("Show less") : tr("View all")} <I.chevronDown />
        </Button>
      )}
      {!all.length && !adding && <Button variant="ghost" size="sm" icon={<I.plus />} onClick={() => setAdding(true)}>{tr("Set a goal")}</Button>}
      {adding && (
        <form className="goal-actions" onSubmit={async (event) => {
          event.preventDefault();
          if (!text.trim() || busy || task.busy) return;
          setBusy(true);
          try {
            await ask(text.trim());
            cancel();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}>
          <Input autoFocus aria-label={tr("Goal")} placeholder={tr("What should improve?")} value={text} onChange={(e) => setText(e.target.value)} />
          <Button size="sm" variant="primary" type="submit" disabled={!text.trim() || busy || task.busy}>{tr("Ask Bot")}</Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={cancel}>{tr("Cancel")}</Button>
          {error && <span role="alert">{error}</span>}
        </form>
      )}
      {active && <MetricCard key={active.id} task={task} goal={active} ask={ask} onClose={closeMetric} />}
    </Card>
  );
}

function MetricCard({ task, goal, ask, onClose }: { task: Task; goal: Goal; ask: AskGoal; onClose: () => void }) {
  const tr = useT();
  const descriptionId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const [description, setDescription] = useState("");
  const [style, setStyle] = useState<Chart | "auto">("auto");
  const [trackingPreview, setTrackingPreview] = useState<{ firstCheck: number; timeZone: string } | null>(null);
  const [confirm, setConfirm] = useState<false | "stop" | "approve">(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mine = isMine(task);
  useLayoutEffect(() => {
    if (!editing && !trackingPreview) dialog.current?.focus({ preventScroll: true });
  }, [editing, trackingPreview]);
  async function act(action: string) {
    setBusy(true);
    setError("");
    try {
      if (action === "preview-track") {
        setTrackingPreview(await api.previewGoalTracking(task.id, goal.id));
        return;
      }
      if (action === "baseline") {
        await ask(goal.metric, goal.id);
        return;
      }
      await api.setBot(task.id, {
        goal: {
          action,
          id: goal.id,
          ...(action === "configure" ? { description, chartOverride: style === "auto" ? null : style } : {}),
          ...(action === "track" && trackingPreview ? { firstCheck: trackingPreview.firstCheck } : {}),
        },
      });
      setEditing(false);
      setTrackingPreview(null);
      setConfirm(false);
      if (action === "stop") onClose();
    } catch (e) {
      if (action === "track") setTrackingPreview(null);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const action = (key: string, label: string, primary = false, tip?: string) => (
    <Button size="sm" variant={primary ? "primary" : "outline"} busy={busy} disabled={busy} tip={tip} aria-description={tip} onClick={() => void act(key)}>
      {label}
    </Button>
  );
  const last = goal.readings.at(-1)!;
  const edit = () => {
    setDescription(goal.description ?? goal.source);
    setStyle(goal.chartOverride ?? "auto");
    setError("");
    setEditing(true);
  };
  const cancelEdit = () => {
    if (busy) return;
    setError("");
    setEditing(false);
  };
  const cancelTracking = () => {
    if (!busy) setTrackingPreview(null);
  };
  const pendingBaseline = goal.readings[0].value == null;
  const met = last.value != null && (goal.direction === "down" ? last.value <= goal.target : last.value >= goal.target);
  const hasTrend = hasGoalValue(goal);
  const job = task.workflow?.jobs.find((j) => j.id === goal.id);
  const status = pendingBaseline
    ? tr("Awaiting baseline")
    : !goal.tracking
    ? tr("Proposed goal")
    : !job || job.paused
      ? tr("Tracking paused")
      : met
        ? tr("Goal reached")
        : goal.paused
          ? tr("Optimization paused")
          : goal.remaining
            ? tr(goal.remaining === 1 ? "1 run left" : "{n} runs left", { n: goal.remaining })
            : tr("Tracking only");
  return (
    <Dialog ref={dialog} className="goal-card" aria-label={goal.metric} onClose={onClose}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !editing && !trackingPreview) {
          e.stopPropagation();
          onClose();
        }
      }}>
        <div className="goal-summary">
          <h2>{goal.metric}</h2>
          {mine && <IconButton size="sm" label={tr("Edit goal")} aria-haspopup="dialog" onClick={edit}><I.pencil /></IconButton>}
          <IconButton size="sm" label={tr("Close")} onClick={onClose}><I.close /></IconButton>
        </div>
        <Card className="goal-section">
          {!hasTrend && <div className="goal-readout">
            <strong>{last.value == null ? tr(pendingBaseline ? "Awaiting baseline" : "No reading") : formatValue(last.value, goal.unit)}</strong>
            <Badge>{tr("Target")} {goal.direction === "down" ? "≤" : "≥"} {formatValue(goal.target, goal.unit)}</Badge>
          </div>}
          {hasTrend && <div className="goal-head"><Trend goal={goal} /></div>}
        </Card>
        {editing && (
          <Dialog className="goal-editor" aria-label={tr("Edit goal")} onClose={cancelEdit}
            onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); cancelEdit(); } }}>
            <form className="bot-form" onSubmit={(e) => {
              e.preventDefault();
              if (!busy && description.trim()) void act("configure");
            }}>
              <h2>{tr("Edit goal")}</h2>
              <div className="bot-field">
                <Label htmlFor={descriptionId}>{tr("Goal description")}</Label>
                <Textarea id={descriptionId} rows={3} maxLength={240} required value={description} onChange={(e) => setDescription(e.target.value)} />
              </div>
              <Collapsible className="bot-settings-section">
                <CollapsibleTrigger asChild>
                  <Button type="button" variant="ghost" className="bot-section-toggle"><I.chevronDown /> {tr("Chart")}</Button>
                </CollapsibleTrigger>
                <CollapsibleContent className="bot-settings-fields">
                  <div className="bot-field">
                    <Label>{tr("Style")}</Label>
                    <Select ariaLabel={tr("Style")} value={style} onChange={(v) => setStyle(v as Chart | "auto")}
                      options={[
                        { value: "auto", label: tr("Auto · Bot chooses") },
                        ...charts.map((value) => ({ value, label: chartNames[value](tr) })),
                      ]} />
                  </div>
                  {hasTrend && (
                    <Trend goal={{ ...goal, chartOverride: style === "auto" ? undefined : style }} />
                  )}
                </CollapsibleContent>
              </Collapsible>
              {error && <span role="alert">{error}</span>}
              <div className="goal-dialog-actions">
                <Button variant="ghost" disabled={busy} onClick={cancelEdit}>{tr("Cancel")}</Button>
                <Button variant="primary" type="submit" busy={busy} disabled={busy || !description.trim()}>{tr("Save changes")}</Button>
              </div>
            </form>
          </Dialog>
        )}
        {trackingPreview && (
          <Dialog className="goal-editor" aria-label={tr("Start tracking?")} onClose={cancelTracking}
            onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); cancelTracking(); } }}>
            <h2>{tr("Start tracking?")}</h2>
            <dl className="goal-tracking-facts">
              <dt>{tr("Metric")}</dt><dd>{goal.metric}</dd>
              <dt>{tr("First check")}</dt>
              <dd>{new Intl.DateTimeFormat(uiLocale(), {
                dateStyle: "medium", timeStyle: "short", timeZone: trackingPreview.timeZone,
              }).format(trackingPreview.firstCheck)} · {trackingPreview.timeZone}</dd>
              <dt>{tr("Repeats")}</dt><dd>{tr("Daily")}</dd>
            </dl>
            <p>{tr("Each check uses AI to measure and update the chart. Improvement attempts require separate approval.")}</p>
            <div className="goal-dialog-actions">
              <Button variant="ghost" disabled={busy} onClick={cancelTracking}>{tr("Cancel")}</Button>
              {action("track", tr("Start tracking"), true)}
            </div>
          </Dialog>
        )}
        {mine && (
          <Card className="goal-section">
            <CardHeader className="bot-detail-heading">
              <CardTitle>{tr("Tracking")}</CardTitle>
              <Badge size="sm">{status}</Badge>
            </CardHeader>
            {confirm === "approve" && (
              <p>{tr("Allow one improvement attempt per check for up to three checks. Existing approvals still apply.")}</p>
            )}
            <div className={goal.tracking && !confirm ? "goal-actions goal-tools" : "goal-actions"}>
              {confirm ? (
                <>
                  {confirm === "stop" ? action("stop", tr("Delete goal and history")) : action("approve", tr("Allow 3 runs"), true)}
                  <Button size="sm" onClick={() => setConfirm(false)}>
                    {tr("Cancel")}
                  </Button>
                </>
              ) : !goal.tracking ? (
                <>
                  {pendingBaseline ? (
                    <Button size="sm" variant="primary" busy={busy} disabled={busy || task.busy} onClick={() => void act("baseline")}>{tr("Ask Bot to measure")}</Button>
                  ) : action("preview-track", tr("Start tracking"), true)}
                  {action("stop", tr("Dismiss"))}
                </>
              ) : (
                <>
                  {job ? (
                    <JobButtons task={task} job={job} />
                  ) : (
                    <IconButton size="sm" label={tr("Restore daily checks")} disabled={busy} onClick={() => void act("preview-track")}>
                      <I.repeat />
                    </IconButton>
                  )}
                  {job && !job.paused && !met && (
                    <IconButton
                      size="sm"
                      disabled={busy}
                      label={!goal.remaining ? tr("Allow 3 runs") : goal.paused ? tr("Resume optimization") : tr("Pause optimization")}
                      on={!!goal.remaining && !goal.paused}
                      onClick={() => (goal.remaining ? void act(goal.paused ? "resume" : "pause") : setConfirm("approve"))}
                    >
                      <I.sparkle />
                    </IconButton>
                  )}
                  <IconButton size="sm" label={tr("Stop tracking")} disabled={busy} onClick={() => setConfirm("stop")}>
                    <I.trash />
                  </IconButton>
                </>
              )}
            </div>
          </Card>
        )}
        <Card className="goal-section">
          <CardTitle>{tr("Source")}</CardTitle>
          <span className="goal-source">{goal.source}</span>
          {goal.description && goal.description !== goal.source && <p>{goal.description}</p>}
        </Card>
        <Card className="goal-section">
          <Collapsible className="goal-history">
            <CollapsibleTrigger asChild>
              <Button className="bot-section-toggle" variant="ghost" size="sm">{tr("History")} <I.chevronDown /></Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              {[...goal.readings].reverse().map((reading, index) => (
                <div key={index} className="goal-reading">
                  <time dateTime={new Date(reading.at).toISOString()}>{new Date(reading.at).toLocaleDateString(uiLocale())}</time>
                  <strong>{reading.value == null ? tr("No reading") : formatValue(reading.value, goal.unit)}</strong>
                  {reading.note && <span>{reading.note}</span>}
                </div>
              ))}
            </CollapsibleContent>
          </Collapsible>
        </Card>
        {error && !editing && <span role="alert">{error}</span>}
    </Dialog>
  );
}
