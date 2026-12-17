// Pure rules for editing a provider's pinned models ("Models shown first in the model picker"):
// display names from the provider's model catalog, ordering, toggling, search and custom IDs.
// Mirrored in ios/Taskdesk/ProviderWizard.swift and android/.../ProviderWizardRules.kt.
import { score, terms } from './search.ts';

export type CatalogModel = { id: string; label?: string };

const CUSTOM_ID = /^[\w.:/@-]+$/;

/** Display name for a model ID: its catalog label when known, else the ID itself. */
export function providerModelLabel(id: string, catalog: readonly CatalogModel[]): string {
  const m = catalog.find((x) => x.id === id);
  const label = m?.label?.trim();
  return label || id;
}

/** Toggle a model ID in the ordered pinned list (adds at the end, or removes if already present). */
export function toggleProviderModel(selected: readonly string[], id: string): string[] {
  const trimmed = id.trim();
  if (!trimmed) return [...selected];
  return selected.includes(trimmed) ? selected.filter((x) => x !== trimmed) : [...selected, trimmed];
}

/** Move a pinned model one step up (-1) or down (+1). */
export function moveProviderModel(selected: readonly string[], index: number, delta: -1 | 1): string[] {
  const to = index + delta;
  if (index < 0 || index >= selected.length || to < 0 || to >= selected.length) return [...selected];
  const next = [...selected];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

/** Add a custom model ID if valid and not already selected. */
export function addCustomProviderModel(selected: readonly string[], raw: string): string[] {
  const id = raw.trim();
  if (!id || !CUSTOM_ID.test(id) || selected.includes(id)) return [...selected];
  return [...selected, id];
}

/** Whether a search query can be offered as a custom model ID to add. */
export function customModelCandidate(query: string, catalog: readonly CatalogModel[], selected: readonly string[]): string | null {
  const raw = query.trim();
  if (!raw || !CUSTOM_ID.test(raw)) return null;
  if (selected.includes(raw) || catalog.some((m) => m.id === raw)) return null;
  return raw;
}

/** Filter and rank the provider's catalog models for the picker list. */
export function filterProviderCatalog(
  catalog: readonly CatalogModel[],
  selected: readonly string[],
  query: string,
  limit = 60,
): { id: string; label: string; selected: boolean }[] {
  const picked = new Set(selected);
  const items = catalog.filter((m) => m.id.trim().length > 0);
  if (!terms(query).length) {
    // Unselected models first so the picker immediately shows models that can be added instead of repeating the pinned list above.
    const unselected = items.filter((m) => !picked.has(m.id));
    const already = items.filter((m) => picked.has(m.id));
    return [...unselected, ...already].slice(0, limit).map((m) => ({
      id: m.id,
      label: m.label?.trim() || m.id,
      selected: picked.has(m.id),
    }));
  }
  return items
    .map((m, i) => {
      const label = m.label?.trim() || m.id;
      const s = score([label, m.id], query);
      return { id: m.id, label, selected: picked.has(m.id), i, s };
    })
    .filter((h): h is { id: string; label: string; selected: boolean; i: number; s: number } => h.s !== null)
    .sort((a, b) => a.s - b.s || Number(b.selected) - Number(a.selected) || a.i - b.i)
    .slice(0, limit)
    .map(({ id, label, selected: isSelected }) => ({ id, label, selected: isSelected }));
}
