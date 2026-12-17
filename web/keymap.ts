// Keybindings: every shortcut of the app, and the person's own keys for them (Settings › Keybindings, `?`).
//
// The key handlers of the app (App.tsx and each page) check their own default keys. Changing a key does not touch
// them: `installKeymap` puts one listener in front of all of them (the window's capture phase, first of all). When the
// person presses their own key for an action, it stops that key and sends the action's default key in its place
// (a synthetic keydown on the same element), so the page does exactly what its default key does. The default key of
// an action that has another key now is stopped, unless another action still uses it there. Sequences ("G T") work
// the same way. The list (`KEYMAP`, keymap.data.ts) is the one source for Settings › Keybindings, the agents' API
// (GET/POST /api/keybindings) and the desktop app's menu. Tested in keymap.test.ts.
//
// Notation (the Mac's, as everywhere in the app; keys.ts shows it as Ctrl+… outside the Mac): modifiers ⌃ ⌥ ⇧ ⌘ in
// that order, then one key: A–Z, 0–9, a symbol (/ ? , . ; [ ] \ ` - + = # '), or ↵ esc Tab ⌫ ⌦ ↑ ↓ ← → Space.
// A sequence is its steps with a space between ("G T", "⇧D C"). An action's `keys` lists its default sequences.

import { isMacLike } from './keys.ts';
import { inOverlay, inField } from './typing.ts';
import { KEYMAP, type KeyAction } from './keymap.data.ts';

export { KEYMAP, KEY_GROUPS, type KeyAction, type KeyGroup } from './keymap.data.ts';

export type Step = { ctrl: boolean; alt: boolean; shift: boolean; cmd: boolean; key: string };
export type Seq = Step[];

const NAMED: Record<string, string> = { Enter: '↵', Escape: 'esc', Backspace: '⌫', Delete: '⌦', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ' ': 'Space', Tab: 'Tab' };
const NAMED_BACK: Record<string, { key: string; code: string }> = {
  '↵': { key: 'Enter', code: 'Enter' }, esc: { key: 'Escape', code: 'Escape' }, '⌫': { key: 'Backspace', code: 'Backspace' }, '⌦': { key: 'Delete', code: 'Delete' },
  '↑': { key: 'ArrowUp', code: 'ArrowUp' }, '↓': { key: 'ArrowDown', code: 'ArrowDown' }, '←': { key: 'ArrowLeft', code: 'ArrowLeft' }, '→': { key: 'ArrowRight', code: 'ArrowRight' },
  Space: { key: ' ', code: 'Space' }, Tab: { key: 'Tab', code: 'Tab' },
};
// The key a symbol is on (a US layout, as the app's handlers expect it) and whether it needs ⇧ there.
const SYMBOL: Record<string, { code: string; shift?: boolean }> = {
  '/': { code: 'Slash' }, '?': { code: 'Slash', shift: true }, ',': { code: 'Comma' }, '.': { code: 'Period' }, ';': { code: 'Semicolon' },
  '[': { code: 'BracketLeft' }, ']': { code: 'BracketRight' }, '\\': { code: 'Backslash' }, '`': { code: 'Backquote' }, '-': { code: 'Minus' },
  '=': { code: 'Equal' }, '+': { code: 'Equal', shift: true }, '#': { code: 'Digit3', shift: true }, "'": { code: 'Quote' },
};
const MODS = '⌃⌥⇧⌘';
const MOD_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn', 'OS', 'Hyper', 'Super', 'AltGraph']);

const isSymbol = (k: string) => k.length === 1 && !/[a-z0-9]/i.test(k) && !NAMED_BACK[k];
// With ⌘/⌃/⌥ a symbol is read by its key (e.code) and keeps ⇧: ⇧⌘\ and ⇧⌘, are keys of their own. Without them it is
// the character typed (? is ⇧/, # is ⇧3 on a US layout), so ⇧ is part of it.
const CODE_SYMBOL: Record<string, string> = Object.fromEntries(Object.entries(SYMBOL).filter(([, v]) => !v.shift).map(([k, v]) => [v.code, k]));
const commandMods = (s: { cmd: boolean; ctrl: boolean; alt: boolean }) => s.cmd || s.ctrl || s.alt;

/** One step from its text ("⇧⌘K", "G", "↵"), or null when it is no key (a range, a word, a click). */
export function parseStep(text: string): Step | null {
  const t = text.trim();
  let i = 0;
  const s: Step = { ctrl: false, alt: false, shift: false, cmd: false, key: '' };
  while (i < t.length - 1 && MODS.includes(t[i])) {
    if (t[i] === '⌃') s.ctrl = true;
    else if (t[i] === '⌥') s.alt = true;
    else if (t[i] === '⇧') s.shift = true;
    else s.cmd = true;
    i++;
  }
  const key = t.slice(i);
  if (/^[a-z]$/i.test(key)) s.key = key.toUpperCase();
  else if (/^[0-9]$/.test(key) || NAMED_BACK[key] || (key.length === 1 && SYMBOL[key])) s.key = key;
  else return null;
  // Without ⌘/⌃/⌥ a symbol carries its own ⇧ (? is ⇧/): written without it, matched without it.
  if (isSymbol(s.key) && !commandMods(s)) s.shift = false;
  return s;
}

/** A sequence from its text ("G T", "⌘K"), or null when any step is no key. */
export function parseSeq(text: string): Seq | null {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  if (!parts.length || parts.length > 2) return null;
  const steps = parts.map(parseStep);
  return steps.every(Boolean) ? (steps as Seq) : null;
}

export const stepText = (s: Step) => `${s.ctrl ? '⌃' : ''}${s.alt ? '⌥' : ''}${s.shift ? '⇧' : ''}${s.cmd ? '⌘' : ''}${s.key}`;
export const seqText = (q: Seq) => q.map(stepText).join(' ');
/** A key text in its one written form ("⌘⇧K" → "⇧⌘K"), or null when it is no key. */
export const normKeys = (text: string): string | null => {
  const q = parseSeq(text);
  return q ? seqText(q) : null;
};

/** The step a key press is (null for a modifier alone). ⌘ is the app's command key (Ctrl outside the Mac, keys.ts
 *  `modKey`); outside the Mac ⌃ is the same key, so it reads as ⌘ there. */
export function stepOf(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>, mac = isMacLike()): Step | null {
  if (!e.key || MOD_KEYS.has(e.key)) return null;
  let key: string;
  const mods = { cmd: mac ? e.metaKey : e.ctrlKey || e.metaKey, ctrl: mac ? e.ctrlKey : false, alt: e.altKey };
  // The printed letter, as the handlers read it (QWERTZ, AZERTY); ⌥ on the Mac and non-Latin layouts go by the key.
  if (/^[a-z]$/i.test(e.key)) key = e.key.toUpperCase();
  else if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (commandMods(mods) && CODE_SYMBOL[e.code]) key = CODE_SYMBOL[e.code];
  else if (/^Digit[0-9]$/.test(e.code) && !e.shiftKey) key = e.code.slice(5);
  else if (NAMED[e.key]) key = NAMED[e.key];
  else if (e.key.length === 1) key = /[a-z]/i.test(e.key) ? e.key.toUpperCase() : e.key;
  else return null;
  const s: Step = { ...mods, shift: e.shiftKey, key };
  if (isSymbol(key) && !commandMods(s)) s.shift = false;
  return s;
}

/** The keydown that a step is, for the app's handlers (a US layout: e.key and e.code as they expect them). */
export function eventInit(s: Step, mac = isMacLike()): KeyboardEventInit {
  let key = s.key;
  let code = '';
  let shift = s.shift;
  if (/^[A-Z]$/.test(s.key)) {
    key = s.shift ? s.key : s.key.toLowerCase();
    code = `Key${s.key}`;
  } else if (/^[0-9]$/.test(s.key)) code = `Digit${s.key}`;
  else if (NAMED_BACK[s.key]) ({ key, code } = NAMED_BACK[s.key]);
  else if (SYMBOL[s.key]) {
    code = SYMBOL[s.key].code;
    shift = commandMods(s) ? s.shift || !!SYMBOL[s.key].shift : !!SYMBOL[s.key].shift;
  }
  return { key, code, shiftKey: shift, altKey: s.alt, ctrlKey: s.ctrl || (!mac && s.cmd), metaKey: mac && s.cmd, bubbles: true, cancelable: true, composed: true };
}

const sameStep = (a: Step, b: Step) => a.key === b.key && a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift && a.cmd === b.cmd;
const sameSeq = (a: Seq, b: Seq) => a.length === b.length && a.every((s, i) => sameStep(s, b[i]));
const hasMod = (s: Step) => s.cmd || s.ctrl || s.alt;

// ---------- the person's keys ----------

/** id → the person's keys for that action: a key text, or "" for no key. A missing id keeps its default keys. */
export type CustomKeys = Record<string, string>;

let custom: CustomKeys = {};
const listeners = new Set<() => void>();

export function setCustomKeys(map: CustomKeys | null | undefined) {
  custom = { ...(map ?? {}) };
  for (const l of listeners) l();
  // The desktop app's menu shows and uses the same keys (electron/main.cjs `item`).
  const app = typeof window !== 'undefined' ? (window as Window & { taskdeskApp?: { setKeys?: (m: Record<string, string>) => void } }).taskdeskApp : undefined;
  app?.setKeys?.(menuKeys(custom));
}

/** For the desktop app's menu: each default key of a changed action that works everywhere → the person's key. */
export function menuKeys(map: CustomKeys): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of KEYMAP) {
    if (a.where || !changeable(a) || !Object.prototype.hasOwnProperty.call(map, a.id)) continue;
    for (const k of a.keys) {
      const n = normKeys(k);
      if (n) out[n] = map[a.id];
    }
  }
  return out;
}
export const customKeys = (): CustomKeys => custom;
export function onKeysChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const BY_ID = new Map(KEYMAP.map((a) => [a.id, a]));
export const actionById = (id: string) => BY_ID.get(id);

/** Whether an action can get other keys: it has a default that is a key (not a range like 1 – 9 or a click). */
export const changeable = (a: KeyAction) => !a.fixed && a.keys.some((k) => parseSeq(k));

/** The keys an action has now: the person's own, or its defaults. */
export function keysOf(a: KeyAction, map: CustomKeys = custom): string[] {
  if (changeable(a) && Object.prototype.hasOwnProperty.call(map, a.id)) return map[a.id] ? [map[a.id]] : [];
  return a.keys;
}

/** Keys as an action shows them: its own keys, or the person's key for the same default where that text names one
 *  (the ⌘K palette, the menu: "⌘K" shows "⌘J" once the palette has ⌘J). Prefers an action that works everywhere. */
export function shownKeys(defaultText: string, map: CustomKeys = custom): string {
  const norm = normKeys(defaultText);
  if (!norm) return defaultText;
  const hits = KEYMAP.filter((a) => changeable(a) && Object.prototype.hasOwnProperty.call(map, a.id) && a.keys.some((k) => normKeys(k) === norm));
  const a = hits.find((x) => !x.where) ?? hits[0];
  if (!a) return defaultText;
  return map[a.id] || '';
}

/** The ⌘K palette's way of writing keys ("⇧ ⌘ E", "G, T") with the person's own key in place of a moved default
 *  (null: the action has no key now). */
export function paletteKeys(text: string, map: CustomKeys = custom): string | null {
  const flat = text.replace(/([⌃⌥⇧⌘]) +/g, '$1').replace(/,\s+/g, ' ');
  if (!normKeys(flat)) return text;
  const own = shownKeys(flat, map);
  if (own === flat) return text;
  if (!own) return null;
  return own.split(' ').map((step) => step.replace(/([⌃⌥⇧⌘])/g, '$1 ').trim()).join(', ');
}

/** Two actions clash when they work in the same place: both everywhere, or both on the same page. An action of a page
 *  and one that works everywhere may share a key: on that page the page's own wins (the remap below). */
const overlap = (a: KeyAction, b: KeyAction) => (a.where ?? '') === (b.where ?? '');

/** A single key clashes with a sequence starting with it. Two sequences may share their first step. */
function keyClashes(q: Seq, key: string): boolean {
  const other = parseSeq(key);
  return !!other && (sameSeq(q, other) || (q.length !== other.length && sameStep(q[0], other[0])));
}

/** The other actions that use these keys where `a` works (Settings warns before it takes them over). */
export function clashes(a: KeyAction, keys: string, map: CustomKeys = custom, list: KeyAction[] = KEYMAP): KeyAction[] {
  const q = parseSeq(keys);
  if (!q) return [];
  return list.filter((b) => b.id !== a.id && overlap(a, b) && keysOf(b, map).some((k) => keyClashes(q, k)));
}

/** The map after giving `a` these keys (null: back to the default; "": no key). Keys equal to the defaults are not kept. */
export function withKeys(a: KeyAction, keys: string | null, map: CustomKeys = custom): CustomKeys {
  const next = { ...map };
  const norm = keys === null ? null : keys === '' ? '' : normKeys(keys);
  if (norm === null || (a.keys.length === 1 && norm === normKeys(a.keys[0]))) delete next[a.id];
  else next[a.id] = norm;
  return next;
}

/** Settings asks again if a new action would lose a key. An action that no longer clashes keeps all its keys. */
export function reassignKeys(a: KeyAction, keys: string | null, map: CustomKeys, confirmed: KeyAction[] = [], list: KeyAction[] = KEYMAP) {
  const taken = keys ? clashes(a, keys, map, list) : [];
  const agreed = new Set(confirmed.map((b) => b.id));
  if (keys && taken.some((b) => !agreed.has(b.id))) return { ask: { action: a, keys, taken } };

  let next = withKeys(a, keys, map);
  const q = keys && parseSeq(keys);
  if (q) {
    for (const b of taken) {
      const keep = keysOf(b, map).find((k) => !keyClashes(q, k));
      next = withKeys(b, keep ?? '', next);
    }
  }
  return { next };
}

// ---------- the listener in front of every key handler ----------

type Env = { actions?: KeyAction[]; active: (a: KeyAction) => boolean; typing: (e: KeyboardEvent) => boolean; send: (target: EventTarget, init: KeyboardEventInit) => void; now: () => number; mac: boolean };

/** `recording`: while Settings records a key, every key goes to it alone (no shortcut runs, Esc included). */
export type Remap = { onKey: (e: KeyboardEvent) => void; recording: (fn: ((e: KeyboardEvent) => void) | null) => void };

/** The remapping, apart from the page (tests drive it with their own Env). */
export function makeRemap(env: Env): Remap {
  const LIST = env.actions ?? KEYMAP;
  // Outside the Mac ⌃ is the command key too (stepOf reads it as ⌘): written keys read the same way.
  const pq = (text: string): Seq | null => {
    const q = parseSeq(text);
    return q && !env.mac ? q.map((x) => (x.ctrl ? { ...x, ctrl: false, cmd: true } : x)) : q;
  };
  let pending: { step: Step; at: number; target: EventTarget; typing: boolean; timer: ReturnType<typeof setTimeout> | null } | null = null;
  let last: { step: Step; at: number } | null = null;
  let rec: ((e: KeyboardEvent) => void) | null = null;

  const firstSeq = (a: KeyAction) => a.keys.map(parseSeq).find(Boolean) as Seq | undefined;
  const send = (target: EventTarget, q: Seq) => {
    for (const s of q) {
      const init = eventInit(s, env.mac);
      // Marked through the init object: the event the Env makes from it is the one we skip.
      env.send(target, Object.assign(init, { __keymap: true }));
    }
  };
  // In a text field or an open menu a key without ⌘/⌃/⌥ is text or the menu's own, except for actions made for it.
  const usable = (a: KeyAction, q: Seq, typing: boolean) => !typing || hasMod(q[0]) || !!a.inText;
  const myActions = () => LIST.filter((a) => changeable(a) && Object.prototype.hasOwnProperty.call(custom, a.id));
  const uses = (a: KeyAction, q: Seq) => keysOf(a).some((k) => {
    const kq = pq(k);
    return !!kq && sameSeq(kq, q);
  });
  const isFreed = (q: Seq, typing: boolean, mine: KeyAction[]) => {
    const freed = mine.filter((a) => a.keys.some((k) => {
      const kq = pq(k);
      return !!kq && sameSeq(kq, q);
    }) && !uses(a, q) && usable(a, q, typing) && env.active(a));
    if (!freed.length) return false;
    return !LIST.some((b) => !freed.includes(b) && uses(b, q) && env.active(b));
  };
  const stepFreed = (step: Step, at: number, typing: boolean, mine: KeyAction[]) => {
    const seqs: Seq[] = [[step]];
    if (last && at - last.at < 900) seqs.push([last.step, step]);
    return seqs.some((q) => isFreed(q, typing, mine));
  };
  const flush = () => {
    if (!pending) return;
    const p = pending;
    pending = null;
    if (p.timer) clearTimeout(p.timer);
    const at = env.now();
    if (stepFreed(p.step, at, p.typing, myActions())) {
      last = null;
      return;
    }
    last = { step: p.step, at };
    send(p.target, [p.step]);
  };

  const onKey = (e: KeyboardEvent) => {
    if ((e as KeyboardEvent & { __keymap?: boolean }).__keymap || e.isComposing) return;
    if (rec) {
      e.preventDefault();
      e.stopImmediatePropagation();
      rec(e);
      return;
    }
    const step = stepOf(e, env.mac);
    if (!step) return;
    const now = env.now();
    const target: EventTarget = e.target ?? (typeof document !== 'undefined' ? document.body : ({} as EventTarget));
    const typing = env.typing(e);
    const mine = myActions();
    const prev = pending && now - pending.at < 900 ? pending.step : null;
    const stop = () => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };

    // 1. The person's own key for an action (a page's own one wins over one that works everywhere).
    const fire = (len: 1 | 2) => {
      const hits = mine.filter((a) => {
        const q = custom[a.id] ? pq(custom[a.id]) : null;
        if (!q || q.length !== len || !usable(a, q, typing)) return false;
        const want = len === 1 ? [step] : [prev as Step, step];
        return sameSeq(q, want) && env.active(a);
      });
      const a = hits.find((x) => x.where) ?? hits[0];
      // A key the open page uses for its own action stays the page's, also when a global action got it.
      const want: Seq = len === 1 ? [step] : [prev as Step, step];
      if (a && !a.where && LIST.some((b) => b.where && b.id !== a.id && env.active(b) && uses(b, want))) return undefined;
      return a;
    };
    if (prev) {
      const a = fire(2);
      if (a) {
        stop();
        if (pending?.timer) clearTimeout(pending.timer);
        const t = pending!.target;
        pending = null;
        last = null;
        const q = firstSeq(a);
        if (q) send(t, q);
        return;
      }
      // Not one of the person's sequences: the held key does what it does by itself, then this key goes on.
      flush();
    } else if (pending) flush();
    const one = fire(1);
    if (one) {
      stop();
      last = null;
      const q = firstSeq(one);
      if (q) send(target, q);
      return;
    }
    // The first key of one of the person's sequences: hold it until the next key (or 0.9 s).
    const starts = mine.some((a) => {
      const q = custom[a.id] ? pq(custom[a.id]) : null;
      return !!q && q.length === 2 && sameStep(q[0], step) && usable(a, q, typing) && env.active(a);
    });
    if (starts) {
      stop();
      const timer = typeof setTimeout === 'function' ? setTimeout(flush, 900) : null;
      pending = { step, at: now, target, typing, timer };
      return;
    }

    // 2. A default key whose action has another key now: stopped, unless an action that still uses it works here.
    if (stepFreed(step, now, typing, mine)) {
      last = null;
      stop();
      return;
    }
    last = { step, at: now };
  };
  return { onKey, recording: (on) => (rec = on) };
}

let installed: Remap | null = null;

/** The page's remap: active where the action's `where` matches. Started once, before the app's own listeners. */
export function installKeymap(): Remap {
  if (installed) return installed;
  const mac = isMacLike();
  const remap = makeRemap({
    mac,
    now: () => Date.now(),
    active: (a) => !a.where || !!document.querySelector(a.where),
    typing: (e) => inField(e.target) || inField(document.activeElement) || inOverlay(e),
    send: (target, init) => {
      const ev = new KeyboardEvent('keydown', init);
      Object.defineProperty(ev, '__keymap', { value: true });
      (target as Element).dispatchEvent?.(ev) ?? window.dispatchEvent(ev);
    },
  });
  window.addEventListener('keydown', remap.onKey, true);
  installed = remap;
  return remap;
}

/** Settings records a key: every key press goes to `fn` alone until it is called with null. */
export const recordingKeys = (fn: ((e: KeyboardEvent) => void) | null) => installed?.recording(fn);
