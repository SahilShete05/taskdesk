// Relative-time formatting shared by Bots, Browser, and Issues.
// Pure, tested in ago.test.ts. The words follow the UI language (web/i18n.ts; English when none is set).
import { t, uiLocale } from "./i18n.ts";

/**
 * Formats how long ago `at` was relative to `now` (both epoch ms) in one of three modes:
 * - default: "just now", "5 min ago", "2 h ago" (< 48 h), "3 d ago".
 * - `seconds`: "now" (< 5 s, clamped at 0), "12 s ago", "3 min ago", "2 h ago".
 * - `date`: "just now" (< 60 s), "3 min ago", "2 h ago" (< 24 h), else locale short date (day + short month).
 */
export function agoText(at: number, now: number, opts?: { seconds?: boolean; date?: boolean }): string {
  // Each unit is rounded before it is compared, so a time just under an hour reads "1 h ago", never "60 min ago"
  // (and "2 d ago", never "48 h ago").
  if (opts?.seconds) {
    const s = Math.max(0, Math.round((now - at) / 1000));
    if (s < 5) return t("now");
    if (s < 60) return t("{n} s ago", { n: s });
    const m = Math.round(s / 60);
    return m < 60 ? t("{n} min ago", { n: m }) : t("{n} h ago", { n: Math.round(s / 3600) });
  }
  if (opts?.date) {
    const s = Math.round((now - at) / 1000);
    if (s < 60) return t("just now");
    const m = Math.round(s / 60);
    if (m < 60) return t("{n} min ago", { n: m });
    const h = Math.round(s / 3600);
    if (h < 24) return t("{n} h ago", { n: h });
    return new Date(at).toLocaleDateString(uiLocale(), { day: "numeric", month: "short" });
  }
  const m = Math.round((now - at) / 60_000);
  if (m < 1) return t("just now");
  if (m < 60) return t("{n} min ago", { n: m });
  const h = Math.round(m / 60);
  return h < 48 ? t("{n} h ago", { n: h }) : t("{n} d ago", { n: Math.round(m / 1440) });
}
