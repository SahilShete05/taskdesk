// The address bar's rules (shared by the server, which keeps the server browser's history, and the web, which shows
// the suggestions). Like a desktop browser's: every page visited is remembered with its title; what was typed counts
// more; suggestions match every word of the input in the address or the title and rank by how often and how
// recently a page was used; the best address that starts with the input completes inline.

/** One remembered page. `typed`: how often the person typed or picked it in the address bar. */
export type HistEntry = { url: string; title: string; visits: number; typed: number; last: number };
/** One row under the address bar. `tab`: an open tab with this address (picking it switches to the tab). */
export type Suggestion = { kind: 'history' | 'tab' | 'search' | 'url'; url: string; title: string; tab?: string };

/** How many pages a history keeps (the least useful go first). */
export const HISTORY_MAX = 2000;
const DAY = 86_400_000;

/** The address without the parts people never type: the scheme, "www." and a lone trailing slash. */
export function bare(url: string): string {
  return url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');
}

/** Only real pages count (no blank tabs, settings or data pages). */
export function remembered(url: string): boolean {
  return /^https?:\/\/[^/]/i.test(url) && url.length <= 2048;
}

/** A page visited (typed: the person typed or picked it). Returns the new history, newest first. */
export function recordVisit(list: HistEntry[], url: string, title: string, now: number, typed = false): HistEntry[] {
  if (!remembered(url)) return list;
  const key = url.split('#')[0];
  const old = list.find((e) => e.url === key);
  const entry: HistEntry = { url: key, title: title || old?.title || '', visits: (old?.visits ?? 0) + 1, typed: (old?.typed ?? 0) + (typed ? 1 : 0), last: now };
  const rest = list.filter((e) => e !== old);
  if (rest.length < HISTORY_MAX) return [entry, ...rest];
  // Full: the least useful page goes.
  let worst = 0;
  for (let i = 1; i < rest.length; i++) if (worth(rest[i], now) < worth(rest[worst], now)) worst = i;
  return [entry, ...rest.filter((_, i) => i !== worst)];
}

/** A page's title arrived (it loads after the address). */
export function setTitle(list: HistEntry[], url: string, title: string): HistEntry[] {
  const key = url.split('#')[0];
  if (!title || !list.some((e) => e.url === key && e.title !== title)) return list;
  return list.map((e) => (e.url === key ? { ...e, title } : e));
}

/** How useful a page is, whatever was typed: typed visits count more, older visits less. */
export function worth(e: HistEntry, now: number): number {
  const age = (now - e.last) / DAY;
  const recent = age < 4 ? 1 : age < 14 ? 0.7 : age < 31 ? 0.5 : age < 90 ? 0.3 : 0.1;
  return (e.visits + e.typed * 4) * recent;
}

const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);

/** How well a page fits the input; 0: it does not (every word must be in its address or title). */
export function score(e: HistEntry, q: string, now: number): number {
  const ws = words(q);
  if (!ws.length) return 0;
  const addr = bare(e.url).toLowerCase();
  const title = e.title.toLowerCase();
  if (!ws.every((w) => addr.includes(w) || title.includes(w))) return 0;
  const first = q.trim().toLowerCase();
  const host = addr.split('/')[0];
  // The address starts with the input (the inline completion): best; a word of the host or the title: good.
  const fit = addr.startsWith(first) ? 8 : host.split('.').some((p) => p.startsWith(ws[0])) ? 3 : title.split(/\W+/).some((p) => p.startsWith(ws[0])) ? 2 : 1;
  return fit * (1 + worth(e, now));
}

/**
 * The sites whose name starts with the input, as pages of their own (the site's start page with every visit to the
 * site added up), so "git" offers github.com before one deep page of it. A start page in the history keeps its own
 * title and counts.
 */
export function siteEntries(list: HistEntry[], q: string): HistEntry[] {
  const typed = q.trim().toLowerCase();
  if (!typed || /\s/.test(typed) || typed.includes('/')) return [];
  const sites = new Map<string, HistEntry>();
  const ranks = new Map<string, number>();
  for (const e of list) {
    const m = /^(https?):\/\/([^/?#]+)/i.exec(e.url);
    if (!m) continue;
    const host = m[2].toLowerCase();
    if (!bare(`${m[1]}://${host}`).startsWith(typed)) continue;
    // One site, however it was reached: scheme and "www." are the parts people never type (bare),
    // so they must not split the entry or its counts. The start page shown is the best variant seen.
    const key = host.replace(/^www\./, '');
    const root = `${m[1].toLowerCase()}://${host}/`;
    const rank = (m[1].toLowerCase() === 'https' ? 0 : 2) + (host === key ? 0 : 1);
    const s = sites.get(key) ?? { url: root, title: '', visits: 0, typed: 0, last: 0 };
    if (rank < (ranks.get(key) ?? 9)) {
      s.url = root;
      ranks.set(key, rank);
    }
    s.visits += e.visits;
    s.typed += e.typed;
    s.last = Math.max(s.last, e.last);
    if (bare(e.url) === key && e.title) s.title = e.title;
    sites.set(key, s);
  }
  return [...sites.values()];
}

/** The history's pages that fit the input, best first. */
export function matches(list: HistEntry[], q: string, now: number, limit = 8): HistEntry[] {
  const sites = siteEntries(list, q);
  const roots = new Set(sites.map((e) => bare(e.url)));
  return [...sites, ...list.filter((e) => !roots.has(bare(e.url)))]
    .map((e) => ({ e, s: score(e, q, now) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || b.e.last - a.e.last)
    .slice(0, limit)
    .map((x) => x.e);
}

/** What the input completes to inline (only the rest is added), or "". Only while typing forward, and only an
 *  address that starts with what was typed (never a title: the completion must be the address it opens). */
export function inlineFor(top: HistEntry | undefined, q: string): string {
  const typed = q.trim();
  if (!top || !typed || /\s/.test(typed) || typed !== q) return '';
  const addr = bare(top.url);
  if (!addr.toLowerCase().startsWith(typed.toLowerCase()) || addr.length === typed.length) return '';
  // The typed letters keep their case; the rest comes from the address.
  return typed + addr.slice(typed.length);
}

/** Does the input look like an address (opens it) rather than words to search for? */
export function looksLikeUrl(q: string): boolean {
  const s = q.trim();
  if (!s || /\s/.test(s)) return false;
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^(localhost|\[::1\])(:\d+)?(\/|$)/i.test(s) || /^[\w-]+(\.[\w-]+)+(:\d+)?(\/|$|\?|#)/.test(s) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?/.test(s);
}

/**
 * The rows under the address bar: what was typed (open it, or search for it) first, then open tabs that fit, then
 * history. An address already shown as a tab is not shown again as history.
 */
export function suggestions(q: string, hist: HistEntry[], tabs: { id: string; url: string; title: string }[], now: number, limit = 8): Suggestion[] {
  const s = q.trim();
  if (!s) return [];
  const rows: Suggestion[] = [looksLikeUrl(s) ? { kind: 'url', url: s, title: '' } : { kind: 'search', url: s, title: '' }];
  const seen = new Set<string>();
  const tabHits = tabs.filter((t) => remembered(t.url) && score({ url: t.url, title: t.title, visits: 0, typed: 0, last: now }, s, now) > 0).slice(0, 3);
  for (const t of tabHits) {
    seen.add(t.url.split('#')[0]);
    rows.push({ kind: 'tab', url: t.url, title: t.title, tab: t.id });
  }
  for (const e of matches(hist, s, now, limit)) {
    if (seen.has(e.url) || rows.length >= limit) continue;
    seen.add(e.url);
    rows.push({ kind: 'history', url: e.url, title: e.title });
  }
  return rows;
}

/** The Google search page for words typed into an address bar. */
export function searchUrl(q: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(q.trim())}`;
}

/** What ↵ in the local browser's address bar opens, like a browser's: an address as it is (http for localhost, its
 *  subdomains (app.localhost, which browsers send to this computer too) and IPs, else https), anything else as a
 *  Google search. The whole host decides: localhost.run or localhosting.com is a site like any other. */
export function addressOrSearch(q: string): string {
  const s = q.trim();
  if (!looksLikeUrl(s)) return searchUrl(s);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s;
  const host = /^(\[[^\]]*\]|[^:/?#]*)/.exec(s)?.[1] ?? '';
  return /^(?:(?:[\w-]+\.)*localhost|\[::1\]|\d{1,3}(?:\.\d{1,3}){3})$/i.test(host) ? `http://${s}` : `https://${s}`;
}
