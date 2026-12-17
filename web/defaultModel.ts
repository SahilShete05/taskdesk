// Pure helpers for the default model cache and NewSession's model resolution (tested in defaultModel.test.ts).
import type { Model, ProviderKind, ProviderStatus } from './api.ts';
import { t } from './i18n.ts';
import { providerOf } from './provideraccount.ts';

export type ModelPick = { provider: string; model: string };

/** "Automatic" (server/modelroute.ts): Taskdesk picks a subscription and its strong or fast model per task. */
export const AUTO_PICK: ModelPick = { provider: 'auto', model: 'auto' };
export const isAutoPick = (p: ModelPick | null | undefined): boolean => !!p && (p.provider === 'auto' || p.model === 'auto');

/** Tiny localStorage snapshot of the person's last known default model, so cold loads never flash "Automatic". */
export type SavedDefault = {
  use: ModelPick;
  modelLabel?: string;
  providerName?: string;
  providerKind?: ProviderKind;
};

const KINDS: ReadonlySet<string> = new Set<ProviderKind>(['claude', 'openrouter', 'codex', 'antigravity', 'acp', 'ollama', 'lmstudio', 'anthropic']);

export function parseSavedDefault(raw: string | null): SavedDefault | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    if (!o || typeof o !== 'object') return null;
    const u = o.use as Record<string, unknown> | undefined;
    if (!u || typeof u !== 'object' || typeof u.provider !== 'string' || typeof u.model !== 'string' || !u.provider) return null;
    return {
      use: { provider: u.provider, model: u.model },
      ...(typeof o.modelLabel === 'string' && o.modelLabel ? { modelLabel: o.modelLabel } : {}),
      ...(typeof o.providerName === 'string' && o.providerName ? { providerName: o.providerName } : {}),
      ...(typeof o.providerKind === 'string' && KINDS.has(o.providerKind) ? { providerKind: o.providerKind as ProviderKind } : {}),
    };
  } catch {
    return null;
  }
}

export function serializeSavedDefault(
  use: ModelPick,
  models: Model[],
  providers: Pick<ProviderStatus, 'id' | 'name' | 'kind' | 'accountIds'>[],
  prev?: SavedDefault | null,
): SavedDefault {
  if (isAutoPick(use)) return { use: AUTO_PICK };
  const prov = providerOf(use.provider, providers);
  const pid = prov?.id ?? (use.provider || 'claude');
  const m = models.find((x) => x.provider === pid && x.id === use.model);
  const sameModel = prev && prev.use.provider === use.provider && prev.use.model === use.model;
  const sameProv = prev && prev.use.provider === use.provider;
  const modelLabel = m?.label ?? (sameModel ? prev.modelLabel : undefined);
  const providerName = prov?.name ?? (sameProv ? prev.providerName : undefined);
  const providerKind = prov?.kind ?? (sameProv ? prev.providerKind : undefined);
  return {
    use: { provider: use.provider, model: use.model },
    ...(modelLabel ? { modelLabel } : {}),
    ...(providerName ? { providerName } : {}),
    ...(providerKind ? { providerKind } : {}),
  };
}

/** "Opus 5.5", "qwen3-coder · OpenRouter": what a task runs on, short. Falls back to `saved` before lists load. */
export function formatModelName(
  models: Model[],
  providers: Pick<ProviderStatus, 'id' | 'name' | 'accountIds'>[],
  p: ModelPick,
  saved?: SavedDefault | null,
): string {
  if (isAutoPick(p)) return t('Automatic');
  // A task on one of an agent's accounts (`codex-3`) reads as its agent ("GPT-5 · OpenAI Codex"; provideraccount.ts).
  const prov = providerOf(p.provider, providers);
  const pid = prov?.id ?? (p.provider || 'claude');
  const m = models.find((x) => x.provider === pid && x.id === p.model);
  const savedLabel = !m && saved && saved.use.provider === pid && saved.use.model === p.model ? saved.modelLabel : undefined;
  const savedProv = !prov && saved && saved.use.provider === pid ? saved.providerName : undefined;
  const raw = m?.label ?? savedLabel ?? (p.model || t('Default model'));
  const name = raw.includes('/') ? raw.split('/').slice(1).join('/') : raw;
  return pid === 'claude' ? name : `${name} · ${prov?.name ?? savedProv ?? p.provider}`;
}

/** Effective model for NewSession: explicit pick wins, else default; incognito constrains to providers with a box
 *  (`incognitoOk`, the provider's caps.incognito; Claude by default). When the pick cannot run there, the task takes the
 *  first provider of the normal order (`ready`: the set-up providers in the app's order, Claude first) that can, on its
 *  default model (Claude: Automatic); with none of them, Automatic. Null while unknown. */
export function resolveSessionModel(picked: ModelPick | null, defaultModel: ModelPick | null, incognito: boolean, incognitoOk: (provider: string) => boolean = (p) => p === 'claude', ready: string[] = ['claude']): ModelPick | null {
  const base = picked ?? defaultModel;
  if (!base) return null;
  if (incognito && base.provider !== 'claude' && !isAutoPick(base) && !incognitoOk(base.provider)) return fallbackPick(ready, incognitoOk);
  return base;
}

/** The first provider of the normal order that `ok` allows, on its default model (Claude: Automatic). None: Automatic. */
export function fallbackPick(ready: string[], ok: (provider: string) => boolean): ModelPick {
  const id = ready.find((p) => p === 'claude' || ok(p));
  return !id || id === 'claude' ? AUTO_PICK : { provider: id, model: '' };
}

/** Fields for POST /api/tasks: when neither picked nor loaded yet, omit provider/model so the server uses getSettings().use. */
export function createModelFields(picked: ModelPick | null, defaultModel: ModelPick | null, incognito: boolean, incognitoOk?: (provider: string) => boolean, ready?: string[]): { model: string; provider?: string } {
  const m = resolveSessionModel(picked, defaultModel, incognito, incognitoOk, ready);
  if (!m) return { model: '' };
  if (incognito) return { model: m.model, provider: isAutoPick(m) ? 'auto' : m.provider || 'claude' };
  return { model: m.model, provider: m.provider };
}

export { freeFallbacks, creditFallbacks, limitOffers, isCreditOffer, creditBalance, summarizeLimitOffers, type FallbackProvider, type LimitOfferSummary } from './limitOffers.ts';
