// Light, dark or the system's look (Settings › App › Appearance). The choice is per device (localStorage); the
// page carries the look it shows as <html data-theme="light|dark">, and the CSS keys its dark rules on that attribute
// instead of the prefers-color-scheme media query. index.html sets it before the first paint (no flash); this module
// keeps it current when the choice or the system's look changes.
import { useSyncExternalStore } from 'react';

export type ThemePref = 'system' | 'light' | 'dark';
export const THEME_KEY = 'taskdesk-theme';

export const themeOf = (v: unknown): ThemePref => (v === 'light' || v === 'dark' ? v : 'system');

/** The look a choice shows, given whether the system is dark. */
export const resolveTheme = (pref: ThemePref, systemDark: boolean): 'light' | 'dark' => (pref === 'system' ? (systemDark ? 'dark' : 'light') : pref);

const query = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null);

function readPref(): ThemePref {
  try {
    return themeOf(typeof localStorage !== 'undefined' ? localStorage.getItem(THEME_KEY) : null);
  } catch {
    return 'system';
  }
}

let pref: ThemePref = readPref();
const listeners = new Set<() => void>();

function apply() {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = resolveTheme(pref, !!query()?.matches);
  listeners.forEach((l) => l());
}

export const themePref = (): ThemePref => pref;
/** True while the page shows the dark look (the choice, or the system's when the choice is System). */
export const isDark = (): boolean => resolveTheme(pref, !!query()?.matches) === 'dark';

export function setThemePref(next: ThemePref) {
  pref = next;
  try {
    if (next === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, next);
  } catch {
    // storage blocked: the choice holds until the page loads again
  }
  apply();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The choice, for the Appearance row. */
export const useThemePref = (): ThemePref => useSyncExternalStore(subscribe, themePref, () => 'system' as ThemePref);
/** Whether the page is dark now, for parts that draw their own colours (terminal, mail frames, widgets). */
export const useIsDark = (): boolean => useSyncExternalStore(subscribe, isDark, () => false);

if (typeof window !== 'undefined') {
  query()?.addEventListener?.('change', apply);
  // Another tab or window of this app changed the choice.
  window.addEventListener('storage', (e) => {
    if (e.key !== THEME_KEY) return;
    pref = themeOf(e.newValue);
    apply();
  });
  apply();
}
