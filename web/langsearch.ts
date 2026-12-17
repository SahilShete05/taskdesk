// The search of the "Add a language" picker in Settings › Voice (pure, tested in langsearch.test.ts).

import { fold, score, terms } from "./search.ts";

export type LangRow = { code: string; /** in the app's language */ name: string; /** in the language itself */ native: string };

/** Exact matches for an alternate name or language code rank beside an exact display name. */
export function scoreLang(row: LangRow, query: string): number {
  const full = terms(query).join(" ");
  if (!full || fold(row.code) === full || fold(row.native) === full) return 0;
  return score([row.name, row.native, row.code], query) ?? -1;
}

/** The list to show. Empty query: the suggested languages first (in their order), then all the others A–Z.
 *  A query: one list, best matches first, then A–Z. */
export function langList(rows: readonly LangRow[], query: string, suggested: readonly string[]): { suggested: LangRow[]; rest: LangRow[] } {
  const az = (a: LangRow, b: LangRow) => a.name.localeCompare(b.name);
  if (!terms(query).length) {
    const top = suggested.map((c) => rows.find((r) => r.code === c)).filter((r): r is LangRow => !!r);
    return { suggested: top, rest: rows.filter((r) => !suggested.includes(r.code)).sort(az) };
  }
  const hits = rows.map((r) => ({ r, s: scoreLang(r, query) })).filter((x) => x.s >= 0);
  hits.sort((a, b) => a.s - b.s || az(a.r, b.r));
  return { suggested: [], rest: hits.map((x) => x.r) };
}

/** Added languages stay visible in a search, but the highlight and Enter only visit choices you can add. */
export function langCursor(rows: readonly LangRow[], added: readonly string[], code?: string) {
  const choices = rows.filter((r) => !added.includes(r.code));
  const i = Math.max(0, choices.findIndex((r) => r.code === code));
  const current = choices.at(i);
  return { current, previous: choices.at(Math.max(0, i - 1)), next: choices.at(i + 1) ?? current };
}

/** The languages to suggest: the browser's own languages, then the most spoken ones; only offered ones, at most 6. */
export function suggestLangs(offered: readonly string[], browser: readonly string[]): string[] {
  const out: string[] = [];
  for (const c of [...browser.map((l) => l.split("-")[0].toLowerCase()), "en", "de", "es", "fr", "it", "pt"]) {
    if (offered.includes(c) && !out.includes(c)) out.push(c);
    if (out.length === 6) break;
  }
  return out;
}
