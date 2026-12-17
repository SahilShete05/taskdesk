// GET /api/usage?days=7 or ?month=2026-11: where the Claude capacity went (usagelog.ts). Admins see everyone; others only their own tasks.
// "Actually paid" = the calls paid per use + the subscriptions of the Claude accounts in the days shown (fees.ts: the
// plan prices from Anthropic's pricing page, each account's plan from Anthropic where it says, else picked by hand);
// POST /api/usage/plan {account, plan} picks an account's plan (admins; the single person outside a shared server).
import { setImmediate, setTimeout } from 'node:timers/promises';
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import { SOURCES, VENDORS, detectPlan, feeRows, loadPicks, planPrices, savePick, type FeeRow, type Sub } from '../fees.ts';
import { KINDS, accountEmailOf, accountOf, codexPlan, googleAccountPlan, getProvider, listProviders, type Kind } from '../providers.ts';
import { agentSpec } from '../acpagents.ts';
import { kitJson } from '../kit.ts';
import { planTokenOf } from '../accounts.ts';
import { DATA_DIR, listTasks } from '../store.ts';
import { accountName, loadRegistry } from '../serveraccounts.ts';
import type { Ctx } from '../ctx.ts';
import { isAdmin } from '../authz.ts';
import { getPerson, isMultiplayer, listPeople } from '../people.ts';
import { readKeyFor } from '../providers.ts';
import { userName } from '../settings.ts';
import { personZone } from '../cronzone.ts';
import { categoryFor, classifyMissing, costSplit, loadLedgerRows, summarize, titleOf, unsortedTasks } from '../usagelog.ts';

const KEY = 'OPENROUTER_API_KEY';

/** The classifier's OpenRouter key: the asker's own, else anyone's on this server (categories are shared). */
function classifierKey(person: string | null): string | null {
  if (!isMultiplayer()) return readKeyFor(KEY);
  const order = [person, ...listPeople().sort((a, b) => Number(b.admin) - Number(a.admin)).map((p) => p.id)].filter((x): x is string => !!x);
  for (const p of order) {
    const k = readKeyFor(KEY, p);
    if (k) return k;
  }
  return null;
}

/** The Claude accounts whose fees count for this person: on a shared server the registry's (admins: all, others: their
 *  own), elsewhere the one Claude login. */
function feeAccounts(ctx: Ctx, all: boolean): { id: string; label: string; owner?: string }[] {
  if (!isMultiplayer()) return [{ id: 'claude', label: 'Claude subscription' }];
  return loadRegistry()
    .accounts.filter((a) => all || (!!ctx.person && a.owner === ctx.person))
    .map((a) => ({ id: a.id, label: accountName(a), owner: a.owner }));
}

/** The ChatGPT and Google AI plans behind Codex and Antigravity: each person's own sign-in (admins: everyone's), only
 *  where the vendor says the plan. A person without such a sign-in has no row. One lookup per vendor, so each vendor's
 *  plans count as soon as its own lookup is done; a vendor without a provider here has none. */
function engineSubs(ctx: Ctx, all: boolean): Partial<Record<'openai' | 'google', Promise<Sub[]>>> {
  const providers = listProviders();
  const kinds = new Set(providers.map((p) => p.kind));
  const codexAccounts = providers.filter((p) => p.kind === 'codex' && accountOf(p));
  const agyAccounts = providers.filter((p) => p.kind === 'antigravity');
  const people: (string | null)[] = !isMultiplayer() ? [null] : all ? listPeople().map((p) => p.id) : ctx.person ? [ctx.person] : [];
  const nameOf = (p: string | null) => (p ? (getPerson(p)?.name ?? p) : null);
  // An account reads by its email, like a Claude account; without one known, by its provider's name.
  const named = (p: string | null, a: { id: string; name: string }) => {
    const label = accountEmailOf(p, a.id) ?? a.name;
    return p ? `${nameOf(p)} · ${label}` : label;
  };
  const settle = async (jobs: Promise<Sub | null>[]) => (await Promise.allSettled(jobs)).flatMap((r) => (r.status === 'fulfilled' && r.value ? [r.value] : []));
  const out: Partial<Record<'openai' | 'google', Promise<Sub[]>>> = {};
  if (kinds.has('codex')) {
    const jobs: Promise<Sub | null>[] = [];
    for (const p of people) {
      jobs.push(codexPlan(p).then((plan) => (plan ? { id: `openai:${p ?? 'me'}`, vendor: 'openai', label: named(p, { id: 'codex', name: 'Codex' }), ...(p ? { owner: p } : {}), plan } : null)));
      // Every other Codex account (providers.ts accountOf) is a plan of its own.
      for (const c of codexAccounts)
        jobs.push(codexPlan(p, accountOf(c)).then((plan) => (plan ? { id: `openai:${p ?? 'me'}:${c.id}`, vendor: 'openai', label: named(p, c), ...(p ? { owner: p } : {}), plan } : null)));
    }
    out.openai = settle(jobs);
  }
  if (agyAccounts.length) {
    const jobs: Promise<Sub | null>[] = [];
    // Every Antigravity sign-in is a Google AI plan of its own: the person's own and each further account.
    for (const p of people)
      for (const g of agyAccounts)
        jobs.push(
          googleAccountPlan(p, accountOf(g)).then((plan) => (plan ? { id: `google:${p ?? 'me'}${accountOf(g) ? `:${g.id}` : ''}`, vendor: 'google', label: named(p, g), ...(p ? { owner: p } : {}), plan: plan.id, planName: plan.name } : null)),
        );
    out.google = settle(jobs);
  }
  return out;
}

type PlanVendor = (typeof VENDORS)[number];
/** Each vendor finishes independently. A previous price must not stand in for a lookup still in progress. */
type PlanSnapshot = { busy: Set<PlanVendor>; detected: Record<string, string | null>; engines: Sub[]; pending?: Promise<void>; checked: number };
const planSnapshots = new Map<string, PlanSnapshot>();

/** One refresh per visibility scope. Ledger reads never need to wait for a cold provider lookup. */
function subscriptionSnapshot(ctx: Ctx, all: boolean, accounts: ReturnType<typeof feeAccounts>): PlanSnapshot {
  const key = JSON.stringify([all, all ? null : ctx.person, accounts.map((a) => [a.id, a.owner])]);
  let snapshot = planSnapshots.get(key);
  if (!snapshot) {
    snapshot = { busy: new Set(), detected: {}, engines: [], checked: 0 };
    planSnapshots.set(key, snapshot);
  }
  if (snapshot.pending || Date.now() - snapshot.checked < 60_000) return snapshot;
  const entry = snapshot;
  const done = (v: PlanVendor) => { entry.busy.delete(v); };
  const engines = engineSubs(ctx, all);
  const lookups: Promise<void>[] = [
    Promise.allSettled(accounts.map(async (a) => [a.id, await detectPlan(a.id, await planTokenOf(a.id))] as const)).then((claude) => {
      entry.detected = Object.fromEntries(claude.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : [])));
    }).finally(() => done('claude')),
  ];
  if (accounts.length) entry.busy.add('claude');
  for (const v of ['openai', 'google'] as const) {
    const job = engines[v];
    if (!job) {
      // No such provider here: nothing to look up, and an earlier lookup's plans are gone.
      entry.engines = entry.engines.filter((e) => e.vendor !== v);
      done(v);
      continue;
    }
    entry.busy.add(v);
    lookups.push(job.then((subs) => {
      entry.engines = [...entry.engines.filter((e) => e.vendor !== v), ...subs];
    }).finally(() => done(v)));
  }
  entry.pending = setImmediate().then(() => Promise.all(lookups)).then(() => undefined).catch((error: unknown) => {
    console.error('Could not refresh usage plans:', error instanceof Error ? error.name : 'unknown error');
  }).finally(() => {
    entry.checked = Date.now();
    entry.pending = undefined;
    for (const [k, cached] of planSnapshots) if (!cached.pending && entry.checked - cached.checked > 600_000) planSnapshots.delete(k);
  });
  return entry;
}

/** Even a recent snapshot can change during a refresh. Otherwise clients skip the follow-up read entirely. */
export function plansLoading(s: Pick<PlanSnapshot, 'busy'>): PlanVendor[] {
  return VENDORS.filter((v) => s.busy.has(v));
}

/** The ACP agents (Kiro, Cursor, …) tasks ran on in the period: they report no usage, so their cost is not counted. */
function otherAgents(ctx: Ctx, all: boolean, from: number, to: number): string[] {
  const names = new Set<string>();
  for (const t of listTasks()) {
    if (!t.provider || t.updatedAt < from || t.createdAt > to) continue;
    if (!all && (!ctx.person || t.owner !== ctx.person)) continue;
    const p = getProvider(t.provider);
    if (p.kind === 'acp') names.add(agentSpec(p.agent)?.label ?? p.name);
  }
  return [...names].sort();
}

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[1] !== 'usage') return false;
    if (parts[2] === 'plan' && parts.length === 3 && method === 'POST') {
      if (isMultiplayer() && !isAdmin(ctx)) return json(res, 403, { error: 'Only an admin can set the plans of the accounts.' });
      const body = await readBody(req);
      const id = String(body.account ?? '');
      if (!feeAccounts(ctx, true).some((a) => a.id === id)) return json(res, 400, { error: `No account "${id}".` });
      const plan = body.plan === null || body.plan === '' ? null : String(body.plan ?? '');
      const known = planPrices('claude').plans;
      if (plan !== null && known && !known.some((p) => p.id === plan)) return json(res, 400, { error: `No plan "${plan}".` });
      savePick(DATA_DIR, id, plan, ctx.person ?? userName());
      return json(res, 200, { ok: true });
    }
    if (parts.length !== 2 || method !== 'GET') return false;
    // `month=YYYY-MM` (UTC, like the ledger's days): that whole calendar month, up to now for the current one.
    const month = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(url.searchParams.get('month') ?? '');
    const days = Math.min(60, Math.max(1, Number(url.searchParams.get('days')) || 7));
    const from = month ? Date.UTC(Number(month[1]), Number(month[2]) - 1, 1) : Date.now() - days * 86_400_000;
    const to = month ? Math.min(Date.now(), Date.UTC(Number(month[1]), Number(month[2]), 1) - 1) : Date.now();
    // The days the period covers (the subscriptions are spread over them): the month's days up to now, else `days`.
    const now = new Date();
    const span = !month ? days : Number(month[1]) === now.getUTCFullYear() && Number(month[2]) === now.getUTCMonth() + 1 ? now.getUTCDate() : new Date(Date.UTC(Number(month[1]), Number(month[2]), 0)).getUTCDate();
    const all = isAdmin(ctx);
    const compact = url.searchParams.get('report') === '1';
    const accounts = feeAccounts(ctx, all);
    const snapshot = subscriptionSnapshot(ctx, all, accounts);
    if (snapshot.pending && (!compact || url.searchParams.get('waitPlans') === '1')) {
      const deadline = new AbortController();
      try {
        await Promise.race([snapshot.pending, setTimeout(compact ? 50_000 : 15_000, undefined, { signal: deadline.signal, ref: false })]);
      } finally {
        deadline.abort();
      }
    }
    const ledger = loadLedgerRows(from, to).filter((r) => all || (!!ctx.person && r.p === ctx.person));
    const rows = ledger.filter((r) => 'm' in r);
    const antigravity = { turns: 0, tokens: 0 };
    const agTurns = ledger.filter((r): r is Extract<typeof r, { antigravityTokens: number }> => 'antigravityTokens' in r);
    for (const r of agTurns) {
      antigravity.turns++;
      antigravity.tokens += r.antigravityTokens;
    }
    const names = (id: string) => getPerson(id)?.name ?? (id === 'unknown' ? (isMultiplayer() ? 'Unknown' : userName()) : id);
    const { detected, engines } = snapshot;
    const loading = plansLoading(snapshot);
    const prices = Object.fromEntries(VENDORS.map((v) => [v, planPrices(v)])) as Record<(typeof VENDORS)[number], ReturnType<typeof planPrices>>;
    const fees: FeeRow[] = feeRows([...accounts, ...engines], detected, loadPicks(DATA_DIR), Object.fromEntries(VENDORS.map((v) => [v, prices[v].plans])), span);
    const split = costSplit(rows, fees, { from, to, antigravity: agTurns, label: (k) => KINDS[k as Kind]?.label ?? k, names, title: titleOf });
    const report = {
      ...split,
      from,
      to,
      otherAgents: otherAgents(ctx, all, from, to),
      antigravity,
      days: span,
      fees,
      feesEditable: !isMultiplayer() || all,
      plans: Object.fromEntries(VENDORS.map((v) => [v, { list: prices[v].plans ?? [], fetched: prices[v].fetched, error: prices[v].error, source: SOURCES[v], ...(prices[v].stale ? { stale: true } : {}) }])),
      scope: all ? 'all' : 'mine',
    };
    const subscriptions = fees.reduce((x, f) => x + f.inPeriod, 0);
    if (compact) {
      const perUse = split.providers.reduce((sum, p) => sum + p.perUse, 0);
      return json(res, 200, {
        ...report,
        total: { cost: split.work, perUse, subscriptions, paid: subscriptions + perUse, calls: rows.length },
        // Old apps: wait for the plans and say "Updating subscription costs…". plansLoading: the vendors not known yet.
        plansPending: loading.length > 0,
        plansLoading: loading,
      });
    }
    void classifyMissing(unsortedTasks(rows), classifierKey(ctx.person));
    const zones = new Map<string, string | null>();
    const categories = new Map<string, ReturnType<typeof categoryFor>>();
    const summary = summarize(rows, {
      from,
      to,
      names,
      title: titleOf,
      category: (id) => {
        if (!categories.has(id)) categories.set(id, categoryFor(id));
        return categories.get(id);
      },
      zoneOf: (person) => {
        if (!zones.has(person)) zones.set(person, personZone(person === 'unknown' ? null : person));
        return zones.get(person);
      },
    });
    return json(res, 200, {
      ...summary,
      ...report,
      total: { ...summary.total, perUse: summary.total.paid, subscriptions, paid: summary.total.paid + subscriptions },
      daily: summary.daily.map((d) => ({ ...d, paid: d.paid + subscriptions / span })),
    });
  });
}
