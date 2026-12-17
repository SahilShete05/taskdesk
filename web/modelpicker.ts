// The model picker's rules (web/ModelPicker.tsx), pure and tested: which rows a rail tab or a search shows, the
// first tab, and the picks per model this device keeps (T3 Code's sticky options).
import type { Model, ProviderStatus } from './api.ts';
import type { Traits } from './modeloptions.ts';
import { matches, score, terms } from './search.ts';

export const FAV = '★';
export type Fav = { provider: string; model: string };
export const favKey = (f: Fav) => `${f.provider}\u0000${f.model}`;

export type PickRow = { kind: 'model'; provider: string; id: string; label: string; isDefault?: boolean; typed?: boolean; recent?: boolean } | { kind: 'more'; provider: string; open: boolean };

/** The providers as a task on `place` sees them: one whose agent cannot run there (`places`, e.g. not installed on
 *  the person's computer, server/agentready.ts) shows as not ready, with that reason as its status, so the rail dims
 *  it and its tab says why. Without a place (or a reason) the list stays as it is. */
export function forPlace<T extends Pick<ProviderStatus, 'ready' | 'status' | 'places'>>(providers: T[], place: string | null | undefined): T[] {
  if (!place) return providers;
  return providers.map((p) => {
    const why = p.places?.[place];
    return why ? { ...p, ready: false, status: why } : p;
  });
}

/** Rows of a provider tab before "Show more" (T3 folds legacy models; we fold the long tail of big lists). */
export const SHOWN = 8;
const AUTO_ROW: PickRow = { kind: 'model', provider: 'auto', id: 'auto', label: 'Automatic' }; // i18n-ignore: translated where shown

/** Providers of the same kind (two OpenRouter keys, several custom endpoints) share a logo; each gets a small number. */
export function kindTags(ps: { id: string; kind: string; agent?: string }[]): Map<string, string> {
  const out = new Map<string, string>();
  // ACP agents of different agents have logos of their own: only the same agent twice gets a number.
  const key = (x: { kind: string; agent?: string }) => (x.kind === 'acp' ? `acp:${x.agent ?? ''}` : x.kind);
  for (const p of ps) {
    const same = ps.filter((x) => key(x) === key(p));
    if (same.length > 1) out.set(p.id, String(same.indexOf(p) + 1));
  }
  return out;
}

/** Kinds whose providers are accounts of one service (several ChatGPT, Google or Grok sign-ins): the server expands
 *  them in the saved provider and account order (providersInOrder), so the picker shows them as one
 *  provider, like Claude's accounts. OpenRouter keys and custom endpoints stay apart (different keys, bills or services). */
const ACCOUNT_KINDS = new Set(['codex', 'antigravity', 'acp']);
const accountKey = (p: { id: string; kind: string; agent?: string }) => (ACCOUNT_KINDS.has(p.kind) ? `${p.kind}:${p.agent ?? ''}` : `id:${p.id}`);

/** One provider per service: the accounts of a kind fold into one entry, the current provider's when it is one of them,
 *  else the first ready one, else the first, under the first account's name. `repOf` maps every provider id to the id that stands for it. */
export function foldAccounts<T extends { id: string; kind: string; agent?: string; ready?: boolean; name?: string }>(ps: T[], current?: string): { shown: T[]; repOf: Map<string, string>; count: Map<string, number> } {
  const groups = new Map<string, T[]>();
  for (const p of ps) groups.set(accountKey(p), [...(groups.get(accountKey(p)) ?? []), p]);
  const repOf = new Map<string, string>();
  const count = new Map<string, number>();
  const shown: T[] = [];
  for (const g of groups.values()) {
    const rep = g.find((p) => p.id === current) ?? g.find((p) => p.ready !== false) ?? g[0]!;
    // The service's name is the first account's (the one set up first), not the account that stands for it.
    shown.push(g.length > 1 && g[0]!.name ? { ...rep, name: g[0]!.name } : rep);
    count.set(rep.id, g.length);
    for (const p of g) repOf.set(p.id, rep.id);
  }
  return { shown, repOf, count };
}

/** Favourites and recent picks of a folded account, moved onto the account that stands for it (no doubles). */
export function foldPicks(picks: Fav[], repOf: Map<string, string>): Fav[] {
  const seen = new Set<string>();
  const out: Fav[] = [];
  for (const f of picks) {
    const m = { provider: repOf.get(f.provider) ?? f.provider, model: f.model };
    if (seen.has(favKey(m))) continue;
    seen.add(favKey(m));
    out.push(m);
  }
  return out;
}

/** The tab the picker opens on: the current provider when it is not ready (its setup notice shows), else Favorites when
 *  there are favourites or recent picks (or Automatic is the current pick), else the current provider. */
export function initialTab(o: { providers: Pick<ProviderStatus, 'id' | 'ready'>[]; favs: Fav[]; recents?: Fav[]; current: Fav; only?: string; auto?: boolean }): string {
  if (o.only) return o.only;
  const cur = o.providers.find((p) => p.id === o.current.provider);
  if (cur && cur.ready === false) return cur.id;
  if (o.favs.length || o.recents?.length || (o.auto && o.current.provider === 'auto')) return FAV;
  return cur?.id ?? o.providers[0]?.id ?? FAV;
}

export function rowsFor(o: {
  models: Model[];
  providers: (Pick<ProviderStatus, 'id' | 'name' | 'kind'> & { ready?: boolean })[];
  favs: Fav[];
  /** The last picks on this device, newest first (Favorites also shows each provider's last one). */
  recents?: Fav[];
  tab: string;
  q: string;
  open: Set<string>;
  auto: boolean;
  automaticLabel?: string;
  current: Fav;
}): PickRow[] {
  const ids = new Set(o.providers.map((p) => p.id));
  const order = new Map(o.providers.map((p, i) => [p.id, i]));
  const isFav = (m: { provider: string; id: string }) => o.favs.some((f) => f.provider === m.provider && f.model === m.id);
  const defaults = new Set(o.models.filter((m) => m.isDefault && m.id).map((m) => m.provider));
  const allModels = o.models.filter((m) => ids.has(m.provider));
  const models = allModels.filter((m) => m.id || !defaults.has(m.provider));
  const isAntigravity = (id: string) => o.providers.find((p) => p.id === id)?.kind === 'antigravity';
  const row = (m: Model): PickRow => ({ kind: 'model', provider: m.provider, id: m.id, label: m.label || m.id, ...(m.isDefault || (!m.id && defaults.has(m.provider)) ? { isDefault: true } : {}) });
  if (terms(o.q).length) {
    const name = (id: string) => o.providers.find((p) => p.id === id)?.name ?? id;
    const hits = models
      .map((m, i) => ({ m, i, s: score([m.label, m.id, name(m.provider), o.providers.find((p) => p.id === m.provider)?.kind], o.q) }))
      .filter((h): h is { m: Model; i: number; s: number } => h.s !== null)
      .sort((a, b) => a.s - b.s || Number(isFav(b.m)) - Number(isFav(a.m)) || a.i - b.i)
      .slice(0, 60)
      .map((h) => row(h.m));
    const auto = o.auto && matches(['automatic', 'auto', o.automaticLabel], o.q) ? [AUTO_ROW] : [];
    // A typed id the lists do not have: use it on the provider in view (or the current model's), never Claude.
    const target = o.tab !== FAV && o.tab !== 'claude' ? o.tab : o.current.provider !== 'claude' && ids.has(o.current.provider) ? o.current.provider : undefined;
    const raw = o.q.trim();
    const typed: PickRow[] =
      target && !isAntigravity(target) && /^[\w.:/@-]+$/.test(raw) && !models.some((m) => m.provider === target && m.id === raw) && o.providers.find((p) => p.id === target)?.kind !== 'claude'
        ? [{ kind: 'model', provider: target, id: raw, label: `Use “${raw}”`, typed: true }] // i18n-ignore: an id
        : [];
    return [...auto, ...hits, ...typed];
  }
  if (o.tab === FAV) {
    const favRows = o.favs
      .filter((f) => ids.has(f.provider) && (!isAntigravity(f.provider) || allModels.some((m) => m.provider === f.provider && m.id === f.model)))
      .map((f, i) => ({ f, i, m: allModels.find((m) => m.provider === f.provider && m.id === f.model) }))
      .sort((a, b) => (order.get(a.f.provider) ?? 0) - (order.get(b.f.provider) ?? 0) || (a.m ? allModels.indexOf(a.m) : 1e6 + a.i) - (b.m ? allModels.indexOf(b.m) : 1e6 + b.i))
      .map(({ f, m }): PickRow => (m ? row(m) : { kind: 'model', provider: f.provider, id: f.model, label: f.model }));
    // Then, per provider that is ready, its last used model and its recommended one (when not a favourite already).
    const seen = new Set(favRows.map((r) => (r.kind === 'model' ? favKey({ provider: r.provider, model: r.id }) : '')));
    const more: PickRow[] = [];
    const add = (r: PickRow & { kind: 'model' }) => {
      const k = favKey({ provider: r.provider, model: r.id });
      if (seen.has(k)) return;
      seen.add(k);
      more.push(r);
    };
    for (const p of o.providers) {
      if (p.ready === false) continue;
      const last = o.recents?.find((f) => f.provider === p.id);
      const lastModel = last && allModels.find((m) => m.provider === p.id && m.id === last.model);
      if (lastModel || (last && !isAntigravity(p.id))) add({ ...(lastModel ? (row(lastModel) as PickRow & { kind: 'model' }) : { kind: 'model', provider: p.id, id: last!.model, label: last!.model }), recent: true });
      const rec = models.find((m) => m.provider === p.id && (m.isDefault || !m.id));
      if (rec) add(row(rec) as PickRow & { kind: 'model' });
    }
    return [...(o.auto ? [AUTO_ROW] : []), ...favRows, ...more];
  }
  const mine = models.filter((m) => m.provider === o.tab);
  const sorted = [...mine.filter((m) => m.isDefault), ...mine.filter((m) => !m.isDefault && isFav(m)), ...mine.filter((m) => !m.isDefault && !isFav(m))];
  if (sorted.length <= SHOWN + 1) return sorted.map(row);
  // The current model stays visible when folded.
  const open = o.open.has(o.tab) || sorted.findIndex((m) => m.provider === o.current.provider && m.id === o.current.model) >= SHOWN;
  return [...(open ? sorted : sorted.slice(0, SHOWN)).map(row), { kind: 'more', provider: o.tab, open }];
}

// ---- The last picks on this device, newest first (Favorites shows each provider's last one) ----

const RECENT_KEY = 'model-recent';
export function readRecents(): Fav[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((f) => f && typeof f.provider === 'string' && typeof f.model === 'string') : [];
  } catch {
    return [];
  }
}
export function saveRecent(p: Fav) {
  if (p.provider === 'auto') return;
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([p, ...readRecents().filter((f) => favKey(f) !== favKey(p))].slice(0, 20)));
  } catch {
    // storage blocked
  }
}

// ---- The last picks per model on this device (they go with the next pick of that model) ----

const STICKY_KEY = 'model-traits';
function readSticky(): Record<string, Traits> {
  try {
    const v = JSON.parse(localStorage.getItem(STICKY_KEY) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
export function stickyTraits(p: Fav): Traits {
  return readSticky()[favKey(p)] ?? {};
}
export function saveSticky(p: Fav, t: Traits) {
  try {
    const all = readSticky();
    all[favKey(p)] = t;
    localStorage.setItem(STICKY_KEY, JSON.stringify(all));
  } catch {
    // storage blocked
  }
}

/** Automatic's modes (server/modelroute.ts, RouteMode): the Models page's setting and the picker's column for one task. */
export const ROUTE_MODE_INFO: Record<'economy' | 'balanced' | 'quality', { label: string; tip: string }> = {
  economy: { label: 'Economy', tip: 'More chats on the fast model, Low or Medium effort (never High)' }, // i18n-ignore: translated where shown
  balanced: { label: 'Balanced', tip: 'The fast model only when sure; Low, Medium (preferred for standard tasks) or High effort' }, // i18n-ignore: translated where shown
  quality: { label: 'Quality', tip: 'Every chat on the strong model, Medium or High effort (never Low)' }, // i18n-ignore: translated where shown
};
/** The id of Automatic's mode as a picker option (it lives in Task.route.mode, not in Task.traits). */
export const ROUTE_MODE_ID = 'routeMode';
/** Automatic's modes as the picker's right column; `isDefault` marks the person's own setting (shown as "Default"). */
export const routeModeOption = (personMode: string) => ({
  id: ROUTE_MODE_ID,
  label: 'Mode', // i18n-ignore: translated where shown
  type: 'select' as const,
  role: 'reasoning' as const,
  options: (Object.keys(ROUTE_MODE_INFO) as (keyof typeof ROUTE_MODE_INFO)[]).map((m) => ({ id: m, label: ROUTE_MODE_INFO[m].label, description: ROUTE_MODE_INFO[m].tip, ...(m === personMode ? { isDefault: true } : {}) })),
});
