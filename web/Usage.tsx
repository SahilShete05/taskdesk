// Settings › AI cost. Both cost measures come from the server ledger and share one set of report controls.
// Per day can stack by person; Per person shows who worked when (tokens per person and day).
import { keyAway } from "./surface.tsx";
import { useEffect, useState, type ReactNode } from "react";
import { api, type UsageBreakdown, type UsagePlanList, type UsageProvider, type UsageSummary, type UsageVendor } from "./api.ts";
import { SetGroup, SetTitle } from "./Settings.tsx";
import { Progress, Select, Segmented, Badge, Button, IconButton, InfoTip, Shimmer, Skeleton } from "./ui.tsx";
import { UsageDaysSkeleton, UsageSkeleton } from "./skeletons.tsx";
import { Logo } from "./Logo.tsx";
import { Avatar } from "./Team.tsx";
import { personColor, personName } from "./team.ts";
import { isTyping } from "./typing.ts";
import { I } from "./icons.tsx";
import { t, uiLocale, useT } from "./i18n.ts";
import { loc, money } from "./aicost.ts";

const pct = (x: number) => `${Math.round(x * 100)} %`;
const ago = (at: number) => {
  const h = (Date.now() - at) / 3_600_000;
  // Hours rounded before the comparison: "2 days ago", never "48 h ago".
  return h < 1 ? t("less than an hour ago") : Math.round(h) < 48 ? t("{n} h ago", { n: Math.round(h) }) : t("{n} days ago", { n: Math.round(h / 24) });
};

/** `YYYY-MM` of a date (UTC, like the ledger's days) and the month `by` steps away from it. */
const monthOf = (d: Date) => d.toISOString().slice(0, 7);
const shiftMonth = (m: string, by: number) => monthOf(new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + by, 1)));
const monthName = (m: string) => new Date(`${m}-01T12:00:00Z`).toLocaleDateString(loc(), { month: "long", year: "numeric", timeZone: "UTC" });
/** Tokens short: 950, 12K, 3.4M, 1.2B. */
const tokens = (n: number) => (n < 1000 ? String(Math.round(n)) : n.toLocaleString(loc(), { notation: "compact", maximumFractionDigits: n < 10_000 || (n >= 1e6 && n < 1e7) || (n >= 1e9 && n < 1e10) ? 1 : 0 }));
const weekDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(loc(), { weekday: "short", timeZone: "UTC" });
const dayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(loc(), { day: "numeric", month: "short", timeZone: "UTC" });

const VENDOR_NAME: Record<UsageVendor, string> = { claude: "Anthropic", openai: "OpenAI", google: "Google" };
const VENDOR_OF: Record<string, UsageVendor> = { claude: "claude", codex: "openai", antigravity: "google" };
/** The provider row of each vendor's plans, for a vendor whose plans are still being read and has no row yet. */
const VENDOR_ROW: Record<UsageVendor, { kind: string; label: string }> = { claude: { kind: "claude", label: "Claude" }, openai: { kind: "codex", label: "OpenAI Codex" }, google: { kind: "antigravity", label: "Google Antigravity" } }; // i18n-ignore: product names

/** Each provider kind keeps its own colour everywhere on the page (the share bars and the day chart): the colour
 *  follows the provider, never its rank. The colours are in web/css/ai-cost.css. */
const COLORED = new Set(["claude", "codex", "antigravity", "openrouter", "anthropic", "ollama", "lmstudio"]);
const pvColor = (kind: string) => (COLORED.has(kind) ? `var(--pv-${kind})` : "var(--ink-faint)"); // design-lint: allow the provider colours of web/css/ai-cost.css, one per kind

/** One badge style for all (neutral); only Local is green (free, on this computer or server). */
const PAID_AS: Record<UsageProvider["paidAs"], { label: string; tone: "neutral" | "ok" }> = {
  subscription: { label: "Subscription", tone: "neutral" }, // i18n-ignore: translated where shown
  perUse: { label: "Pay per use", tone: "neutral" }, // i18n-ignore: translated where shown
  mixed: { label: "Plan + per use", tone: "neutral" }, // i18n-ignore: translated where shown
  local: { label: "Local", tone: "ok" }, // i18n-ignore: translated where shown
};

/** What may be wrong with the plan prices: a vendor's page that can't be read, an old price list, Claude accounts
 *  without a known plan. Shown behind a warning sign on the "Plans" line, not as text on the page. */
function planNotes(s: UsageSummary): string[] {
  const loading = new Set(s.plansLoading ?? []);
  const used = [...new Set(s.fees.map((f) => f.vendor ?? "claude"))].filter((v) => !loading.has(v));
  const broken = used.filter((v) => s.plans[v]?.error);
  const stale = used.filter((v) => s.plans[v]?.stale && s.plans[v].fetched);
  const unknown = !loading.has("claude") && s.fees.some((f) => (f.vendor ?? "claude") === "claude" && !f.plan && !s.plans.claude?.error);
  return [
    ...broken.map((v) => t("Plan prices can't be read from {source} right now ({error}). {vendor} subscriptions don't count until an update fixes it.", { source: s.plans[v].source, error: s.plans[v].error ?? "", vendor: VENDOR_NAME[v] })),
    ...stale.map((v) => t("Prices from {date}, the pricing page could not be read ({source}). {vendor} subscriptions count at the last known prices.", { date: new Date(s.plans[v].fetched!).toLocaleDateString(uiLocale()), source: s.plans[v].source, vendor: VENDOR_NAME[v] })),
    ...(unknown ? [s.feesEditable ? t("Anthropic doesn't tell Taskdesk the plan of some Claude accounts. Pick it for each, so the page knows what you pay.") : t("Anthropic doesn't tell Taskdesk the plan of some Claude accounts. An admin can pick it here.")] : []),
  ];
}

function PlanPick({ id, label, plan, plans, setAt, onSaved }: { id: string; label: string; plan: string | null; plans: UsagePlanList["list"]; setAt?: number; onSaved: () => void }) {
  const tr = useT();
  const [err, setErr] = useState("");
  return (
    <Select
      className="aic-plan"
      value={plan ?? ""}
      ariaLabel={tr("Plan of {account}", { account: label })}
      placeholder={tr("Pick plan")}
      invalid={!!err}
      tip={err || (plan ? tr("Set by hand on {date}. Anthropic doesn't say which plan this account has, so it may have changed since (an upgrade or downgrade).", { date: new Date(setAt ?? 0).toLocaleDateString(uiLocale()) }) : tr("The plan this account is on"))}
      onChange={(v) =>
        api
          .usagePlan(id, v || null)
          .then(() => (setErr(""), onSaved()))
          .catch((x: Error) => setErr(x.message))
      }
      options={[...(plan ? [{ value: "", label: tr("Unknown") }] : []), ...plans.map((p) => ({ value: p.id, label: tr("{name} · {cost} a month", { name: p.name, cost: money(p.monthly) }), short: p.name }))]}
    />
  );
}

/** One provider: its mark, name, how it is paid and what it cost; a thin bar of its share under the name. Claude
 *  accounts whose plan Anthropic doesn't say get the plan picker in the row (one account), or behind "Pick plan". */
function ProviderRow({ p, s, actual, onChange, loading, barLoading, stalled }: { p: UsageProvider; s: UsageSummary; actual: boolean; onChange: () => void; /** its plans are still being read: its cost isn't known yet */ loading?: boolean; /** another provider's cost isn't known yet, so no share is */ barLoading?: boolean; /** the plans could not be read: unknown, no shimmer */ stalled?: boolean }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const vendor = VENDOR_OF[p.kind];
  const fees = vendor ? s.fees.filter((f) => (f.vendor ?? "claude") === vendor) : [];
  const editable = actual && !loading && p.kind === "claude" && s.feesEditable && !s.plans.claude?.error ? fees.filter((f) => f.source !== "api") : [];
  const unknown = editable.some((f) => !f.plan);
  const as = PAID_AS[p.paidAs];
  const plansTip = fees.map((f) => `${f.label}: ${f.planName ?? f.plan ?? tr("unknown")}${f.monthly === null ? "" : ` (${tr("{cost} a month", { cost: money(f.monthly) })})`}`).join(" · ");
  const tip = [barLoading ? "" : tr("{share} of the total", { share: pct(p.share) }), p.calls ? tr("{n} calls · {cost} at API prices", { n: p.calls.toLocaleString(loc()), cost: money(p.value) }) : "", loading ? "" : plansTip].filter(Boolean).join(" · ");
  return (
    <div className="mrow aic-prov">
      <span className="aic-mark" aria-hidden>
        <Logo kind={p.kind} size={16} />
      </span>
      <span className="aic-prov-main">
        <span className="aic-prov-top">
          <span className="aic-prov-name" data-tip={tip}>
            {p.label}
          </span>
          <Badge size="sm" tone={as.tone}>
            {tr(as.label)}
          </Badge>
          <span className="mrow-fill" />
          {editable.length === 1 ? (
            <PlanPick id={editable[0].id} label={editable[0].label} plan={editable[0].plan} plans={s.plans.claude?.list ?? []} setAt={editable[0].setAt} onSaved={onChange} />
          ) : editable.length > 1 ? (
            <Button variant={unknown ? "outline" : "ghost"} size="sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {unknown ? tr("Pick plan") : tr("Plans")}
            </Button>
          ) : null}
          {loading && stalled ? <b className="aic-cost muted" data-tip={tr("Subscription costs are still unavailable.")}>–</b> : loading ? <Skeleton className="sk-aic-cost" /> : <b className="aic-cost">{p.paidAs === "local" ? tr("Free") : money(p.cost)}</b>}
        </span>
        {p.paidAs !== "local" && (loading || barLoading) && !stalled && <Skeleton className="sk-aic-bar" />}
        {p.paidAs !== "local" && !loading && !barLoading && <Progress className="aic-bar" size="xs" value={p.share * 100} color={pvColor(p.kind)} label={tr("{share} of the total", { share: pct(p.share) })} tip={tip} />}
        {open && editable.length > 1 && (
          <span className="aic-plans">
            {editable.map((f) => (
              <span key={f.id} className="aic-plan-row">
                <span className="aic-plan-name">{f.label}</span>
                <PlanPick id={f.id} label={f.label} plan={f.plan} plans={s.plans.claude?.list ?? []} setAt={f.setAt} onSaved={onChange} />
              </span>
            ))}
          </span>
        )}
      </span>
    </div>
  );
}

/** A provider whose plans are still being read and that has no row yet: its mark and name, the cost shimmering. */
function LoadingProviderRow({ kind, label, stalled }: { kind: string; label: string; stalled?: boolean }) {
  const tr = useT();
  return (
    <div className="mrow aic-prov" role="status" aria-busy={!stalled} aria-label={stalled ? tr("Subscription costs are still unavailable.") : tr("Reading the subscription plans…")}>
      <span className="aic-mark" aria-hidden>
        <Logo kind={kind} size={16} />
      </span>
      <span className="aic-prov-main">
        <span className="aic-prov-top">
          <span className="aic-prov-name">{label}</span>
          <span className="mrow-fill" />
          {stalled ? <b className="aic-cost muted">–</b> : <Skeleton className="sk-aic-cost" />}
        </span>
        {!stalled && <Skeleton className="sk-aic-bar" />}
      </span>
    </div>
  );
}

/** One bar per day: the work of the day, stacked by provider in the providers' order (biggest at the bottom), or by
 *  person (`by: "person"`, each in their own colour, with their tokens in the tip); the day's split on hover. The bars
 *  stand in a plot area of their own above the day numbers, with 10 % headroom, so the tallest day never touches the
 *  top and no bar reaches below the baseline. */
function PerDay({ rows, providers, people, by }: { rows: UsageBreakdown["perDay"]; providers: UsageProvider[]; people: UsageBreakdown["perPerson"]; by: "provider" | "person" }) {
  const tr = useT();
  const byPerson = by === "person";
  const order = byPerson ? people.map((p) => p.id) : providers.map((p) => p.kind);
  const label = (k: string) => (byPerson ? people.find((p) => p.id === k)?.label : providers.find((p) => p.kind === k)?.label) ?? k;
  const split = (d: UsageBreakdown["perDay"][number]) => (byPerson ? d.byPerson ?? {} : d.byProvider);
  const color = (k: string) => (byPerson ? (k === "unknown" ? "var(--ink-faint)" : personColor(k)) : pvColor(k)); // design-lint: allow each person's own colour, as on Team
  const max = (Math.max(...rows.map((d) => d.cost), 0) || 1) * 1.1;
  const dense = rows.length > 14;
  return (
    <div className={`aic-days ${dense ? "dense" : ""}`} role="img" aria-label={byPerson ? tr("The work per day, by person") : tr("The work per day, by provider")}>
      {rows.map((d, i) => {
        const parts = order.filter((k) => (split(d)[k] ?? 0) > 0);
        const tip = [`${dayName(d.day)}: ${money(d.cost)}`, ...parts.map((k) => (byPerson ? tr("{person} {cost} ({tokens} tokens)", { person: label(k), cost: money(split(d)[k]), tokens: tokens(d.tokensByPerson?.[k] ?? 0) }) : `${label(k)} ${money(split(d)[k])}`))].join(" · ");
        const n = Number(d.day.slice(8));
        return (
          <div key={d.day} className="aic-day" data-tip={tip}>
            <span className="aic-plot">
              {d.cost > 0 && (
                <span className="aic-stack" style={{ height: `${(d.cost / max) * 100}%` }}>
                  {parts.map((k) => (
                    <span key={k} style={{ flexGrow: split(d)[k], background: color(k) }} />
                  ))}
                </span>
              )}
            </span>
            <span className="aic-day-n">{!dense || n === 1 || n % 7 === 1 || i === rows.length - 1 ? n : ""}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Who worked when: one row per person with a cell per day of the period, the darker the more tokens that day (the
 *  same scale for everyone, so rows compare by eye), and their tokens in the period on the right. A day's tokens and
 *  work on hover. Under the rows the day numbers, as under Per day. */
function PeopleDays({ rows, people, listPrice }: { rows: UsageBreakdown["perDay"]; people: UsageBreakdown["perPerson"]; /** costs at API prices, else as paid */ listPrice: boolean }) {
  const tr = useT();
  const max = Math.max(0, ...rows.flatMap((d) => Object.values(d.tokensByPerson ?? {}))) || 1;
  const dense = rows.length > 14;
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className={`aic-who ${dense ? "dense" : ""}`} role="table" aria-label={tr("Tokens per person and day")}>
      {people.map((p) => {
        const color = p.id === "unknown" ? "var(--ink-muted)" : personColor(p.id); // design-lint: allow each person's own colour, as on Team
        const active = rows.filter((d) => (d.tokensByPerson?.[p.id] ?? 0) > 0).length;
        return (
          <div key={p.id} className="aic-who-row" role="row">
            <span className="aic-who-name" role="rowheader">
              <Avatar person={p.id === "unknown" ? null : p.id} size={20} />
              <span>{p.label}</span>
            </span>
            <span className="aic-who-cells">
              {rows.map((d) => {
                const n = d.tokensByPerson?.[p.id] ?? 0;
                const w = d.byPerson?.[p.id] ?? 0;
                // A square root keeps small days visible next to a big one; a day with any use is at least 18 %.
                const level = n ? 18 + 82 * Math.sqrt(n / max) : 0;
                return (
                  <span
                    key={d.day}
                    role="cell"
                    className={`aic-who-cell ${n ? "on" : ""} ${d.day === today ? "today" : ""}`}
                    style={n ? { background: `color-mix(in srgb, ${color} ${level.toFixed(0)}%, transparent)` } : undefined}
                    data-tip={n ? tr(listPrice ? "{day} · {person}: {tokens} tokens · {cost} at API prices" : "{day} · {person}: {tokens} tokens · {cost}", { day: `${weekDay(d.day)} ${dayName(d.day)}`, person: p.label, tokens: tokens(n), cost: money(w) }) : tr("{day} · {person}: nothing", { day: `${weekDay(d.day)} ${dayName(d.day)}`, person: p.label })}
                  />
                );
              })}
            </span>
            <span className="aic-who-total" data-tip={tr(listPrice ? "{tokens} tokens on {n} of {days} days · {cost} at API prices, {share} of the work" : "{tokens} tokens on {n} of {days} days · {cost}, {share} of the cost", { tokens: (p.tokens ?? 0).toLocaleString(loc()), n: active, days: rows.length, cost: money(p.cost), share: pct(p.share) })}>
              <b>{tokens(p.tokens ?? 0)}</b>
              <span className="aic-who-cost">{money(p.cost)}</span>
            </span>
          </div>
        );
      })}
      <div className="aic-who-row aic-who-axis" aria-hidden>
        <span className="aic-who-name" />
        <span className="aic-who-cells">
          {rows.map((d, i) => {
            const n = Number(d.day.slice(8));
            return <span key={d.day}>{!dense || n === 1 || n % 7 === 1 || i === rows.length - 1 ? n : ""}</span>;
          })}
        </span>
        <span className="aic-who-total" />
      </div>
    </div>
  );
}

function ShareRow({ name, lead, share, cost, color, onOpen }: { name: string; lead?: ReactNode; share: number; cost: number; color?: string; onOpen?: () => void }) {
  const tr = useT();
  const body = (
    <>
      {lead}
      <span className="aic-row-name">{name}</span>
      <Progress className="aic-row-bar" size="xs" value={share * 100} color={color} label={tr("{share} of the total", { share: pct(share) })} tip={tr("{share} of the total", { share: pct(share) })} />
      <b className="aic-cost">{money(cost)}</b>
    </>
  );
  return onOpen ? (
    <Button variant="ghost" className="mrow aic-row link" onClick={onOpen}>
      {body}
    </Button>
  ) : (
    <div className="mrow aic-row">{body}</div>
  );
}

/** Share rows (Per person, Per chat) whose costs are not known yet: the rows' own layout, every part shimmering. */
function ShareRowsSkeleton({ rows, avatar }: { rows: number; avatar?: boolean }) {
  const tr = useT();
  const widths = ["sk-w-4", "sk-w-3", "sk-w-5", "sk-w-2", "sk-w-3"];
  return (
    <div role="status" aria-busy="true" aria-label={tr("Reading the subscription plans…")}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="mrow aic-row td-skel" aria-hidden="true">
          {avatar && <Skeleton shape="circle" className="sk-aic-avatar" />}
          <span className="aic-row-name">
            <Skeleton className={widths[i % widths.length]} />
          </span>
          <Skeleton className="aic-row-bar sk-aic-bar" />
          <Skeleton className="sk-aic-cost" />
        </div>
      ))}
    </div>
  );
}

const DAYS = [7, 30];
const TASKS_FIRST = 5;

export function UsagePage({ onOpenTask, onLimits }: { onOpenTask?: (id: string) => void; /** opens AI providers, where the limits are */ onLimits?: () => void }) {
  const tr = useT();
  const [days, setDays] = useState(30);
  // A calendar month (YYYY-MM) instead of the last N days; null = the last N days.
  const [month, setMonth] = useState<string | null>(null);
  const thisMonth = monthOf(new Date());
  const [s, setS] = useState<UsageSummary | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [actual, setActual] = useState(true);
  const [loading, setLoading] = useState(true);
  const [allTasks, setAllTasks] = useState(false);
  // Per day split by provider or by person (only with 2+ people); kept across visits.
  const [dayBy, setDayBy] = useState<"provider" | "person">(() => (localStorage.getItem("aic.dayBy") === "person" ? "person" : "provider"));
  const pickDayBy = (v: "provider" | "person") => {
    setDayBy(v);
    localStorage.setItem("aic.dayBy", v);
  };
  useEffect(() => {
    let live = true;
    setLoading(true);
    setS(null);
    setError("");
    void (async () => {
      let awaitingPlans = false;
      try {
        const first = await api.usage(month ?? days);
        if (!live) return;
        setS(first);
        setLoading(false);
        if (first.plansPending) {
          awaitingPlans = true;
          const complete = await api.usage(month ?? days, true);
          if (!live) return;
          setS(complete);
          if (complete.plansPending) setError(t("Subscription costs are still unavailable."));
        }
      } catch {
        if (live) setError(awaitingPlans ? t("Subscription costs are still unavailable.") : t("Could not load the usage."));
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, [days, month, reload]);
  // Keys on this page: D steps through 7 / 30 days, M the month view, ← / → the month before / after, T this month.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (keyAway()) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || isTyping(e)) return;
      const k = e.key.toLowerCase();
      if (k === "d") {
        // From the month view D goes back to the last N days; there it steps to the next span.
        if (!month) setDays((d) => DAYS[(DAYS.indexOf(d) + 1) % DAYS.length]);
        setMonth(null);
      } else if (k === "m") setMonth((m) => m ?? thisMonth);
      else if (k === "t" && month) setMonth(thisMonth);
      else if (e.key === "ArrowLeft" && month) setMonth(shiftMonth(month, -1));
      else if (e.key === "ArrowRight" && month && month < thisMonth) setMonth(shiftMonth(month, 1));
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [month, thisMonth]);
  const notes = s ? planNotes(s) : [];
  // The vendors whose plans are still being read: in Actual cost their subscriptions are missing, so their rows, the
  // totals and everything split by what was paid show as loading until they are in (List price needs no plans).
  // Older servers only flag the whole lookup. Hide subscription amounts without guessing which providers exist.
  const waiting = new Set<UsageVendor>(actual ? s?.plansLoading ?? (s?.plansPending ? ["claude", "openai", "google"] : []) : []);
  const provisional = waiting.size > 0;
  // They could not be read in time (the error line says so, with Retry): unknown, not loading any more.
  const stalled = provisional && !!error;
  const split = actual ? s?.actual ?? s : s;
  const tasks = split?.perTask.filter((x) => x.cost > 0) ?? [];
  const people = s?.scope === "all" && (split?.perPerson.length ?? 0) > 1 ? split!.perPerson : [];
  const providers = !s || actual ? s?.providers ?? [] : s.providers.map((p) => ({
    ...p, cost: p.value, share: s.work ? p.value / s.work : 0,
  })).sort((a, b) => Number(a.paidAs === "local") - Number(b.paidAs === "local") || b.cost - a.cost);
  const workTip = !s?.actual || !actual
    ? tr("Plans count at API prices here, so each day shows how much was done; pay per use counts as paid.")
    : tr("Subscription fees are allocated by recorded usage. Fees without matching usage appear as unassigned.");
  // Servers before the per-person days (tokensByPerson) send none: then the old rows.
  const whoWhen = people.length > 0 && !!split?.perDay.some((d) => d.tokensByPerson);
  const read = s ? [...new Set(s.fees.map((f) => f.vendor ?? "claude"))].map((v) => (s.plans[v]?.fetched ? tr("{source} (read {ago})", { source: s.plans[v].source, ago: ago(s.plans[v].fetched!) }) : s.plans[v]?.source ?? "")).filter(Boolean).join(", ") : "";
  return (
    <div className="aic">
      <SetTitle title={tr("AI cost")}>
        <Segmented
          as="span"
          label={tr("Period")}
          value={month ? "month" : String(days)}
          onChange={(v) => (v === "month" ? setMonth(month ?? thisMonth) : (setMonth(null), setDays(Number(v))))}
          options={[...DAYS.map((d) => ({ value: String(d), label: tr("{n} days", { n: d }), tip: tr("The last {n} days · D", { n: d }) })), { value: "month", label: tr("Month"), tip: tr("One calendar month · M") }]}
        />
      </SetTitle>
      {month && (
        <div className="umonth">
          <IconButton label={tr("Previous month")} tip={tr("Previous month · ←")} onClick={() => setMonth(shiftMonth(month, -1))}>
            ‹
          </IconButton>
          <b>{monthName(month)}</b>
          <IconButton label={tr("Next month")} tip={tr("Next month · →")} disabled={month >= thisMonth} onClick={() => setMonth(shiftMonth(month, 1))}>
            ›
          </IconButton>
          {month !== thisMonth && (
            <Button variant="ghost" size="sm" onClick={() => setMonth(thisMonth)} tip={tr("Back to this month · T")}>
              {tr("This month")}
            </Button>
          )}
        </div>
      )}
      {s?.actual && (
        <Segmented
          as="span"
          label={tr("Cost basis")}
          value={actual ? "actual" : "list"}
          onChange={(v) => setActual(v === "actual")}
          options={[
            { value: "actual", label: tr("Actual cost") },
            { value: "list", label: tr("List price") },
          ]}
        />
      )}
      {error && (
        <p className="muted" role="status">{error} <Button size="sm" variant="ghost" onClick={() => setReload((n) => n + 1)}>{tr("Retry")}</Button></p>
      )}
      {loading && <UsageSkeleton label={tr("Loading…")} />}
      {!loading && s && split && (
        <>
          <SetGroup
            title={actual ? tr("What you pay") : tr("Value at API prices")}
            tip={actual ? tr("Plans at their list price (from {read}), spread over the {n} days shown, plus the calls paid per use. Discounts, vouchers and credits are not included.", { read, n: s.days }) : undefined}
          >
            <div className="aic-total">
              {stalled ? <b className="muted">–</b> : provisional ? <Skeleton shape="block" className="sk-aic-big" /> : <b>{money(actual ? s.total.paid : s.work)}</b>}
              {provisional && <span className="aic-split">
                {!stalled && <><Shimmer>{tr("Reading the subscription plans…")}</Shimmer> · </>}{tr("Pay per use {perUse}", { perUse: money(s.total.perUse) })}
              </span>}
              {actual && !provisional && <span className="aic-split">
                {tr("Plans {plans} + pay per use {perUse}", { plans: money(s.total.subscriptions), perUse: money(s.total.perUse) })}
                {notes.length > 0 && (
                  <InfoTip warn label={tr("Plan prices")}>
                    {notes.join(" ")}
                  </InfoTip>
                )}
              </span>}
              {!s.actual && <span className="aic-split">{tr("At pay-per-token API prices this work would cost {cost}.", { cost: money(s.total.cost) })}</span>}
            </div>
          </SetGroup>
          {(providers.length > 0 || provisional) && (
            <SetGroup title={tr("By provider")}>
              {providers.map((p) => (
                <ProviderRow key={p.kind} p={p} s={s} actual={actual} loading={!!VENDOR_OF[p.kind] && waiting.has(VENDOR_OF[p.kind])} barLoading={provisional} stalled={stalled} onChange={() => setReload((n) => n + 1)} />
              ))}
              {s.plansLoading && [...waiting].filter((v) => !providers.some((p) => VENDOR_OF[p.kind] === v)).map((v) => (
                <LoadingProviderRow key={v} kind={VENDOR_ROW[v].kind} label={VENDOR_ROW[v].label} stalled={stalled} />
              ))}
            </SetGroup>
          )}
          {provisional && !stalled && (
            <>
              <SetGroup title={tr("Per day")} tip={workTip}>
                <UsageDaysSkeleton label={tr("Reading the subscription plans…")} />
              </SetGroup>
              {people.length > 0 && (
                <SetGroup title={tr("Per person")}>
                  <ShareRowsSkeleton rows={Math.min(people.length, 4)} avatar />
                </SetGroup>
              )}
              {tasks.length > 0 && (
                <SetGroup title={tr("Per chat")} tip={workTip}>
                  <ShareRowsSkeleton rows={Math.min(tasks.length, TASKS_FIRST)} avatar={s.scope === "all" && people.length > 0} />
                </SetGroup>
              )}
            </>
          )}
          {!provisional && split.perDay.some((d) => d.cost > 0) && (
            <SetGroup
              title={tr("Per day")}
              tip={workTip}
              actions={
                whoWhen ? (
                  <Segmented
                    as="span"
                    label={tr("Split by")}
                    value={dayBy}
                    onChange={pickDayBy}
                    options={[
                      { value: "provider", label: tr("Provider"), tip: tr("Each day split by provider") },
                      { value: "person", label: tr("Person"), tip: tr("Each day split by person") },
                    ]}
                  />
                ) : undefined
              }
            >
              <PerDay rows={split.perDay} providers={providers} people={people} by={whoWhen ? dayBy : "provider"} />
            </SetGroup>
          )}
          {!provisional && people.length > 0 && (
            <SetGroup title={tr("Per person")} tip={whoWhen ? (actual ? tr("Who worked when: the darker a day, the more tokens. On the right each person's tokens and their cost.") : tr("Who worked when: the darker a day, the more tokens. On the right each person's tokens and their work at API prices.")) : workTip}>
              {whoWhen ? (
                <PeopleDays rows={split.perDay} people={people} listPrice={!actual} />
              ) : (
                people.map((p) => <ShareRow key={p.id} name={p.label} lead={<Avatar person={p.id === "unknown" ? null : p.id} size={20} />} share={p.share} cost={p.cost} color="var(--ink-muted)" />)
              )}
            </SetGroup>
          )}
          {!provisional && tasks.length > 0 && (
            <SetGroup title={tr("Per chat")} tip={workTip}>
              {(allTasks ? tasks : tasks.slice(0, TASKS_FIRST)).map((x) => (
                <ShareRow key={x.id} name={x.id === "k:unassigned-plan" ? tr("Unassigned subscriptions") : x.label} share={x.share} cost={x.cost} color="var(--ink-muted)" lead={s.scope === "all" && people.length > 0 && x.person ? <Avatar person={x.person} size={16} title={personName(x.person)} /> : undefined} onOpen={onOpenTask && !x.id.includes(":") ? () => onOpenTask(x.id) : undefined} />
              ))}
              {tasks.length > TASKS_FIRST && (
                <Button variant="ghost" size="sm" className="aic-more" onClick={() => setAllTasks((a) => !a)}>
                  {allTasks ? tr("Show less") : tr("Show more")}
                </Button>
              )}
            </SetGroup>
          )}
          <div className="aic-foot">
            {onLimits && (
              <Button variant="ghost" size="sm" onClick={onLimits}>
                {tr("Limits are on AI providers ›")}
              </Button>
            )}
            {s.otherAgents.length > 0 && <span className="aic-uncounted">{tr("Not counted: {agents}. They report no usage.", { agents: s.otherAgents.join(", ") })}</span>}
          </div>
        </>
      )}
    </div>
  );
}
