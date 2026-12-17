// Texts the server makes at run time (activity rows, status and error rows, orchestrator reasons, closed-card reasons,
// Now lines, default task titles, provider statuses, push notifications), translated where they are shown.
// The table is web/i18n/de/server.ts: a key without {placeholders} matches the whole text exactly; a key with them is
// a template, matched against the whole text, and its variable parts stay as they are (names, places, models). Some
// parts are server texts themselves (a reason, a status): those are translated again (DEEP). English passes through
// untouched, and so does any text the table does not know (an agent's own words, an error message).
// Pure (no React, no app state): the web calls it through serverText() in web/i18n.ts, the server's push texts
// (server/push.ts) with the person's language.
import { DE } from './de.ts';
import { DE_SERVER } from './de/server.ts';

type Lang = 'en' | 'de';

/** The placeholders whose value is itself a server text (or a list of them, "a, b"), translated again. A place can be
 *  the server's or a device's default name ("Alex's server", "Alex's MacBook Pro"): ownedPlace below. */
const DEEP = new Set(['place', 'reason', 'why', 'text', 'what', 'scopes', 'status', 'priority', 'connector', 'effort']);

type Template = { key: string; re: RegExp; names: string[] };

/** "<name>'s" in English; German "<name>s", or "<name>'" after s, ß, x, z ("Max' Server", never "Maxs"). The one copy
 *  of the rule: the server's name (server/servername.ts), the devices' names (server/devicename.ts) and an English
 *  "Max's server" or "Alex's MacBook Pro" in a server text (below) all use it, so a row and the label say the same. */
export const possessive = (name: string, lang: Lang = 'en') => (lang === 'de' ? `${name}${/[sßxz]$/i.test(name) ? "'" : 's'}` : `${name}'s`);

/** The words server/devicename.ts names a device with when its own name says no model. */
export const DEVICE_WORDS: Record<Lang, { computer: string; windows: string; linux: string; android: string; iphone: string; ipad: string; your: string }> = {
  en: { computer: 'computer', windows: 'Windows PC', linux: 'Linux computer', android: 'Android phone', iphone: 'iPhone', ipad: 'iPad', your: 'Your' },
  de: { computer: 'Computer', windows: 'Windows-PC', linux: 'Linux-Computer', android: 'Android-Handy', iphone: 'iPhone', ipad: 'iPad', your: 'Dein' },
};

/** A place named for its owner in English ("Max's server", "Alex's MacBook Pro", "Bea's Windows PC (2)") in German
 *  ("Max' Server", "Alex' MacBook Pro", "Beas Windows-PC (2)"); null for any other text. */
function ownedPlace(s: string): string | null {
  const m = /^(.+?)'s (.+?)( \(\d+\))?$/s.exec(s);
  if (!m) return null;
  const word = (Object.keys(DEVICE_WORDS.en) as (keyof (typeof DEVICE_WORDS)['en'])[]).find((k) => DEVICE_WORDS.en[k] === m[2]);
  const model = m[2] === 'server' ? 'Server' : word ? DEVICE_WORDS.de[word] : m[2];
  return `${possessive(m[1], 'de')} ${model}${m[3] ?? ''}`;
}
const SERVER_NAME_KEY = "{name}'s server";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The regular expression of a template key: each {name} is a non-empty part; the whole text must match. */
export function templateOf(key: string): Template | null {
  const names: string[] = [];
  let re = '';
  let last = 0;
  for (const m of key.matchAll(/\{(\w+)\}/g)) {
    re += escape(key.slice(last, m.index)) + '(.+?)';
    names.push(m[1]);
    last = m.index! + m[0].length;
  }
  if (!names.length) return null;
  re += escape(key.slice(last));
  return { key, re: new RegExp(`^${re}$`, 's'), names };
}

let templates: Template[] | null = null;
/** The templates in the order they are tried: first the ones that wrap another server text ("{text} by the agent
 *  of"), then the longest fixed start ("Moved to …" before "{name} is closing the computer"), then the most fixed
 *  text ("Moved to {place}: {reason}" before "Moved to {place}"). */
function allTemplates(): Template[] {
  if (templates) return templates;
  const wraps = (t: Template) => (t.key.startsWith(`{${t.names[0]}}`) && DEEP.has(t.names[0]) ? 0 : 1);
  const start = (k: string) => k.indexOf('{');
  const fixed = (k: string) => k.replace(/\{\w+\}/g, '').length;
  templates = Object.keys(DE_SERVER)
    .map(templateOf)
    .filter((t): t is Template => !!t)
    .sort((a, b) => wraps(a) - wraps(b) || start(b.key) - start(a.key) || fixed(b.key) - fixed(a.key));
  return templates;
}

const fill = (text: string, vars: Record<string, string>) => text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k] : m));

/** A part that is itself a server text: the table, else any UI word of the same text (a status name), else a list. */
function deep(dict: Record<string, string>, s: string, depth: number): string {
  const whole = translateIn(dict, s, depth + 1, true);
  if (whole !== null) return whole;
  if (s.includes(', ')) {
    const parts = s.split(', ').map((p) => translateIn(dict, p, depth + 1, true));
    if (parts.every((p) => p !== null)) return parts.join(', ');
  }
  return s;
}

const cache = new Map<string, string>();

function translateIn(dict: Record<string, string>, s: string, depth: number, nested: boolean): string | null {
  if (Object.hasOwn(DE_SERVER, s)) return dict[s] ?? s;
  if (nested && Object.hasOwn(DE, s)) return DE[s];
  if (depth > 3) return null;
  for (const tpl of allTemplates()) {
    const m = tpl.re.exec(s);
    if (!m) continue;
    const vars: Record<string, string> = {};
    if (tpl.key === SERVER_NAME_KEY) return ownedPlace(s);
    tpl.names.forEach((n, i) => (vars[n] = (n === 'place' && ownedPlace(m[i + 1])) || (DEEP.has(n) ? deep(dict, m[i + 1], depth) : m[i + 1])));
    return fill(dict[tpl.key] ?? tpl.key, vars);
  }
  return null;
}

/** A server text in `lang`: German from the table, else the text as it came. */
export function serverTextIn(lang: Lang, s: string): string {
  if (lang === 'en' || !s) return s;
  const hit = cache.get(s);
  if (hit !== undefined) return hit;
  const out = translateIn(DE_SERVER, s, 0, false) ?? s;
  if (cache.size > 2000) cache.clear();
  cache.set(s, out);
  return out;
}

/** A server text as a key with its parts (the one item model, web/noteitem.ts NotePart), so an app translates it with
 *  its own table: an exact key of the table, else the first template that matches (the order serverTextIn tries). A
 *  part whose name is DEEP and that is itself a server text or a UI word becomes a sub of its own; any other part stays
 *  a var as it came. Null when the table does not know the text (an agent's own words, an error message). */
export function serverPart(s: string, depth = 0): { key: string; vars?: Record<string, string>; subs?: Record<string, { key: string; vars?: Record<string, string>; subs?: Record<string, unknown> }> } | null {
  if (!s || s.length > 4000) return null;
  if (!s.includes('##') && Object.hasOwn(DE_SERVER, s)) return { key: s };
  if (depth > 0 && !s.includes('##') && Object.hasOwn(DE, s)) return { key: s };
  if (depth > 3) return null;
  for (const tpl of allTemplates()) {
    const m = tpl.re.exec(s);
    if (!m) continue;
    const vars: Record<string, string> = {};
    const subs: Record<string, NonNullable<ReturnType<typeof serverPart>>> = {};
    tpl.names.forEach((n, i) => {
      const v = m[i + 1];
      const sub = DEEP.has(n) ? serverPart(v, depth + 1) : null;
      if (sub) subs[n] = sub;
      else vars[n] = v;
    });
    return { key: tpl.key, ...(Object.keys(vars).length ? { vars } : {}), ...(Object.keys(subs).length ? { subs } : {}) };
  }
  return null;
}
