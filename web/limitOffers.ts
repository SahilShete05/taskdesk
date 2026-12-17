// Shared by the web and the phone provider list. Keep this independent of window and browser storage.
import type { ProviderKind, ProviderStatus } from './api.ts';
import { agentIdOf } from './provideraccount.ts';

export type FallbackProvider = Pick<ProviderStatus, 'id' | 'kind' | 'name' | 'ready' | 'status' | 'baseUrl' | 'limitedUntil' | 'usage'> & {
  caps?: Pick<NonNullable<ProviderStatus['caps']>, 'elsewhere'>;
  accountIds?: string[];
};

const providerExhausted = (p: FallbackProvider, now: number) =>
  (!!p.limitedUntil && p.limitedUntil > now) || !!p.usage?.some((u) => u.pct >= 100 && (!u.resetsAt || u.resetsAt > now));

const isCreditProvider = (p: FallbackProvider) =>
  p.kind === 'openrouter' || p.kind === 'anthropic' || (p.kind === 'codex' && (!!p.baseUrl || /^OpenAI API key\b/i.test(p.status)));

const LOCAL_URL = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i;

/** Whether `p` can run on another place (paired computer or SSH machine), as `elsewhereProblem` on the server: its
 *  engine's caps (server/engines.ts) say so, and it does not listen on an address of this machine only. */
const runsElsewhere = (p: FallbackProvider) => !!p.caps?.elsewhere && !(p.baseUrl && LOCAL_URL.test(p.baseUrl.trim()));

/** Ready, non-exhausted resetting/flat-rate providers other than Claude and `current` (Codex plan, Antigravity, local). */
export function freeFallbacks(providers: FallbackProvider[], current: string | undefined, now = Date.now(), away = false): FallbackProvider[] {
  // A task on one of an agent's accounts (`codex-3`) is on that agent: it is never offered to itself.
  const cur = agentIdOf(current, providers);
  const rank = (k: ProviderKind) => (k === 'codex' ? 0 : k === 'antigravity' ? 1 : 2);
  return providers
    .filter((p) => p.id !== cur && p.kind !== 'claude' && p.ready && !providerExhausted(p, now) && !isCreditProvider(p) && (!away || runsElsewhere(p)))
    .sort((a, b) => rank(a.kind) - rank(b.kind));
}

/** Ready, non-limited pay-per-use providers the person can click to continue a limited task.
 * Only offered once no resetting/flat-rate fallback (Codex plan, Antigravity, local) is available. */
export function creditFallbacks(providers: FallbackProvider[], current: string | undefined, now = Date.now(), away = false): FallbackProvider[] {
  if (freeFallbacks(providers, current, now, away).length > 0) return [];
  // A task on one of an agent's accounts (`codex-3`) is on that agent: it is never offered to itself.
  const cur = agentIdOf(current, providers);
  const rank = (k: ProviderKind) => (k === 'openrouter' ? 0 : k === 'anthropic' ? 1 : 2);
  return providers
    .filter((p) => p.id !== cur && p.ready && !providerExhausted(p, now) && isCreditProvider(p) && (!away || runsElsewhere(p)))
    .sort((a, b) => rank(a.kind) - rank(b.kind));
}

/**
 * The buttons of the limit banner, the person's approval to go on elsewhere: every ready provider other than Claude and
 * `current` that still has room (subscriptions and API keys alike), in the person's one order (`order`, GET
 * /api/providers `subscriptions`), so the first button is the provider where the server's walk stopped (server/fallback.ts
 * `walkOrder`; every switch starts at the top, so higher providers come first). Providers the order does not name follow, in the old ranking (free ones first, then credit-based ones). Without
 * an order (an older server) the old rule: free ones, else credit-based ones.
 */
export function limitOffers(providers: FallbackProvider[], current: string | undefined, order: string[] | undefined, now = Date.now(), away = false): FallbackProvider[] {
  const free = freeFallbacks(providers, current, now, away);
  if (!order?.length) return free.length ? free : creditFallbacks(providers, current, now, away);
  const cur = agentIdOf(current, providers);
  const credit = providers.filter((p) => p.id !== cur && p.ready && !providerExhausted(p, now) && isCreditProvider(p) && (!away || runsElsewhere(p)));
  const all = [...free, ...credit.filter((p) => !free.includes(p))];
  const ranked = order;
  const pos = (p: FallbackProvider) => {
    const i = ranked.indexOf(p.id);
    return i < 0 ? ranked.length + all.indexOf(p) : i;
  };
  return [...all].sort((a, b) => pos(a) - pos(b));
}

/** Is this offer paid per use (its credit balance shows on its button)? */
export const isCreditOffer = (p: FallbackProvider) => isCreditProvider(p);

/** Short credit balance from a provider status string ("Key works · $49.76 left" → "$49.76 left"). */
export function creditBalance(status: string): string | null {
  return status.match(/\$\d[\d,.]*\s+left\b/i)?.[0] ?? null;
}

export type LimitOfferSummary = { id: string; name: string; credit: boolean; balance: string | null };

/** Compact offer list sent to phone clients (`GET /api/providers?offersFor=...`). */
export function summarizeLimitOffers(providers: FallbackProvider[], current: string | undefined, order: string[] | undefined, now = Date.now(), away = false): LimitOfferSummary[] {
  return limitOffers(providers, current, order, now, away).map((p) => ({
    id: p.id,
    name: p.name,
    credit: isCreditOffer(p),
    balance: isCreditOffer(p) ? creditBalance(p.status) : null,
  }));
}
