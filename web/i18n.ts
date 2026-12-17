// Lightweight translation layer for the web and desktop UI (English source strings, zero external dependencies).
// Call `useT()` in React components so they re-render immediately on language change, or `t(...)` in plain modules.
// The choice is mirrored in localStorage (instant boot, no flash) and saved per person on the server (/api/settings).
import { Fragment, createElement, useCallback, useSyncExternalStore, type ReactNode } from 'react';
import { DE } from './i18n/de.ts';
import { serverTextIn } from './i18n/server.ts';
import { whenText } from './when.ts';
import { keyText } from './keys.ts';

export type Lang = 'en' | 'de';

export const LANGUAGES: readonly { code: Lang; name: string; native: string }[] = [
  { code: 'en', name: 'English', native: 'English' },
  { code: 'de', name: 'German', native: 'Deutsch' },
];

export const LANG_KEY = 'taskdesk-lang';

export const langOf = (v: unknown): Lang => (v === 'de' ? 'de' : 'en');

export const DICTS: Record<Lang, Readonly<Record<string, string>>> = {
  en: {},
  de: DE,
};

function readInitial(): Lang {
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(LANG_KEY) : null;
    if (saved === 'en' || saved === 'de') return saved;
  } catch {
    // storage blocked
  }
  return 'en';
}

let current: Lang = readInitial();
const listeners = new Set<() => void>();

function applyDom(lang: Lang) {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = lang;
  }
}
applyDom(current);

// The desktop app's own menus, dialogs and start pages follow the page's language (electron/i18n.cjs, preload's
// setLanguage): told once at boot and on every change. Nothing outside the desktop app.
function tellDesktop(lang: Lang) {
  try {
    const app = typeof window !== 'undefined' ? (window as Window & { taskdeskApp?: { setLanguage?: (l: string) => void } }).taskdeskApp : undefined;
    app?.setLanguage?.(lang);
  } catch {
    // an older desktop app without the call
  }
}
tellDesktop(current);

export function getLang(): Lang {
  return current;
}

export function setLang(next: Lang): void {
  const clean = langOf(next);
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(LANG_KEY, clean);
  } catch {
    // storage blocked
  }
  tellDesktop(clean);
  if (clean === current) {
    applyDom(clean);
    return;
  }
  current = clean;
  applyDom(clean);
  for (const fn of listeners) fn();
}

export function subscribeLang(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function langLocale(lang: Lang = current): string {
  return lang === 'de' ? 'de-DE' : 'en-GB';
}

/** The locale for dates and numbers shown in the UI; undefined in English, so English keeps the system's format. */
export function uiLocale(lang: Lang = current): string | undefined {
  return lang === 'en' ? undefined : langLocale(lang);
}

export type Vars = Record<string, string | number>;

function interpolate(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? String(vars[key]) : match));
}

// A key may carry a context after "##" when one English word needs two German ones: t('Archive##verb') shows
// "Archive" in English and "Archivieren" in German (the noun 'Archive' stays "Archiv").
export function englishOf(key: string): string {
  const i = key.indexOf('##');
  return i < 0 ? key : key.slice(0, i);
}

function rawText(lang: Lang, key: string): string {
  if (lang === 'en') return englishOf(key);
  return DICTS[lang]?.[key] ?? englishOf(key);
}

export function translate(lang: Lang, key: string, vars?: Vars): string {
  // Key hints inside a text read Ctrl, Alt and Shift outside the Mac (keys.ts); the values in vars stay as they are.
  const raw = keyText(rawText(lang, key));
  return interpolate(raw, vars);
}

export function t(key: string, vars?: Vars): string {
  return translate(current, key, vars);
}

export function useLang(): [Lang, (next: Lang) => void] {
  const lang = useSyncExternalStore(subscribeLang, getLang, (): Lang => 'en');
  return [lang, setLang];
}

export function useT(): (key: string, vars?: Vars) => string {
  const lang = useSyncExternalStore(subscribeLang, getLang, (): Lang => 'en');
  return useCallback((key: string, vars?: Vars) => translate(lang, key, vars), [lang]);
}

// A sentence with elements inside (a link, <b>, <kbd>): the whole sentence is one key, the elements fill its {marks}.
// tNodes('Press {key} to archive', { key: <kbd>E</kbd> }) → German "Drücke <kbd>E</kbd> zum Archivieren".
export function translateNodes(lang: Lang, key: string, vars: Record<string, ReactNode>): ReactNode {
  const raw = keyText(rawText(lang, key));
  const parts = raw.split(/\{(\w+)\}/);
  return parts.map((part, i) => {
    if (i % 2 === 0) return part;
    const v = part in vars ? vars[part] : `{${part}}`;
    return createElement(Fragment, { key: i }, v);
  });
}

export function tNodes(key: string, vars: Record<string, ReactNode>): ReactNode {
  return translateNodes(current, key, vars);
}

export function useTN(): (key: string, vars: Record<string, ReactNode>) => ReactNode {
  const lang = useSyncExternalStore(subscribeLang, getLang, (): Lang => 'en');
  return useCallback((key: string, vars: Record<string, ReactNode>) => translateNodes(lang, key, vars), [lang]);
}

/** when.ts's whenText ("today 14:00", "tomorrow 9:00", "Wed 14:00") in the UI's language. */
export function whenAt(ms: number, nowMs = Date.now()): string {
  return whenText(ms, nowMs, t, uiLocale());
}

/** A text the server made at run time (an activity row, a status line, a Now line, a default title: web/i18n/server.ts)
 *  in the UI's language. Components call it during render after useT(), so they re-render on a language change. */
export function serverText(s: string): string;
export function serverText(s: string | undefined): string | undefined;
export function serverText(s: string | undefined): string | undefined {
  return s ? keyText(serverTextIn(current, s)) : s;
}
