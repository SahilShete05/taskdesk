// The item of an activity row (server/activity.ts: a split, a merge, a switch, a reminder, an approval, …), the one
// item model of the chat (web/noteitem.ts, web/stepnote.ts): `labelKey` + `labelVars` (+ `labelSubs`, parts that are
// server texts themselves) from the server's English text, matched against the table of server texts
// (web/i18n/de/server.ts through serverPart), the same for `who` ("by Alice") as `whoKey` + `whoVars`, and an `icon`
// by the row's `act`. Pure, shared by server and web; the server sets the fields when it makes or reads an event, the
// apps only translate and draw. A text the table does not know keeps its words (no key). The phones run
// shared/items/activityitem.cases.json.

import { serverPart } from '../../web/i18n/server.ts';
import type { NotePart } from './noteitem.ts';

export type ActIcon = 'globe' | 'visual' | 'split' | 'kept' | 'merge' | 'closed' | 'account' | 'model' | 'server' | 'repeat' | 'bell' | 'bellOff' | 'archive' | 'unarchive' | 'message' | 'stop' | 'play' | 'pencil' | 'lock' | 'bug' | 'copy' | 'priority' | 'import' | 'clock';

/** The icon of each act (server/store.ts Act); an act this table does not know: `clock`. */
export const ACT_ICONS: Record<string, ActIcon> = {
  page: 'globe', widget: 'visual', split: 'split', kept: 'kept', merge: 'merge', closed: 'closed', account: 'account', provider: 'model', place: 'server',
  schedule: 'repeat', unschedule: 'repeat', remind: 'bell', reminded: 'bell', unremind: 'bellOff', archive: 'archive', unarchive: 'unarchive', reply: 'message',
  stop: 'stop', resume: 'play', rename: 'pencil', access: 'lock', report: 'bug', clipboard: 'copy', priority: 'priority', import: 'import', overlap: 'merge',
};
export const ACT_ICON_NAMES: ActIcon[] = [...new Set([...Object.values(ACT_ICONS), 'clock' as const])];

export type ActivityItem = { icon: ActIcon; labelKey?: string; labelVars?: Record<string, string>; labelSubs?: Record<string, NotePart>; whoKey?: string; whoVars?: Record<string, string> };

/** The icon of an act (clock when unknown). */
export function actIcon(act: string | undefined): ActIcon {
  return typeof act === 'string' && Object.hasOwn(ACT_ICONS, act) ? ACT_ICONS[act] : 'clock';
}

function fillActivityEnglish(key: string, vars?: Record<string, string>, subs?: Record<string, NotePart>): string {
  const all: Record<string, string> = { ...(vars ?? {}) };
  for (const [k, sub] of Object.entries(subs ?? {})) all[k] = fillActivityEnglish(sub.key, sub.vars, sub.subs);
  return key.replace(/\{(\w+)\}/g, (m, k: string) => (Object.hasOwn(all, k) ? all[k] : m));
}

/** Build an activity row directly from its act, label key and vars (no English-match backfill needed). */
export function activityByKey(
  act: string,
  labelKey: string,
  labelVars?: Record<string, string>,
  opts: { labelSubs?: Record<string, NotePart>; whoKey?: string; whoVars?: Record<string, string> } = {},
): { act: string; text: string; icon: ActIcon; labelKey: string; labelVars?: Record<string, string>; labelSubs?: Record<string, NotePart>; who?: string; whoKey?: string; whoVars?: Record<string, string> } {
  const who = opts.whoKey ? fillActivityEnglish(opts.whoKey, opts.whoVars) : undefined;
  return {
    act,
    text: fillActivityEnglish(labelKey, labelVars, opts.labelSubs),
    icon: actIcon(act),
    labelKey,
    ...(labelVars && Object.keys(labelVars).length ? { labelVars } : {}),
    ...(opts.labelSubs && Object.keys(opts.labelSubs).length ? { labelSubs: opts.labelSubs } : {}),
    ...(who ? { who, whoKey: opts.whoKey, ...(opts.whoVars && Object.keys(opts.whoVars).length ? { whoVars: opts.whoVars } : {}) } : {}),
  };
}

/** The item of an activity row (English-match backfill for old stored events without keys). Never throws. */
export function activityItem(ev: { act?: string; text?: string; who?: string }): ActivityItem {
  const icon = actIcon(ev.act);
  const out: ActivityItem = { icon };
  const p = typeof ev.text === 'string' ? serverPart(ev.text) : null;
  if (p) {
    out.labelKey = p.key;
    if (p.vars) out.labelVars = p.vars;
    if (p.subs) out.labelSubs = p.subs as Record<string, NotePart>;
  }
  const w = typeof ev.who === 'string' ? serverPart(ev.who) : null;
  // "by {name}": the name stays as it came; a who never has parts that are texts of their own.
  if (w && !w.subs) {
    out.whoKey = w.key;
    if (w.vars) out.whoVars = w.vars;
  }
  return out;
}

/** The fields activityItem sets (to compare a stored event with the current rules). */
export const ACTIVITY_FIELDS = ['icon', 'labelKey', 'labelVars', 'labelSubs', 'whoKey', 'whoVars'] as const;
