// The shared parts' spec (web/ui/parts.cases.json) against the web: the variant names of web/ui/classes.ts, the sizes
// and colours the CSS gives them, and the two rules every platform runs (a Progress value, a Notice's role). The
// iPhone (ios/TaskdeskTests/PartsTests.swift) and Android (PartsTest.kt) check their Theme against the same file.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { CHIP_SIZES, COUNT_TONES, DOT_TONES, ICON_BUTTON_SIZES, ICON_SIZES, NOTICE_TONES, PROGRESS_SIZES, PROGRESS_TONES, STATUS_STATES, noticeRole, progressValue } from "./classes.ts";

const spec = JSON.parse(fs.readFileSync(new URL("./parts.cases.json", import.meta.url), "utf8"));
const css = ["dot", "progress", "chip", "notice", "count", "status-mark", "button"].map((f) => fs.readFileSync(new URL(`../css/${f}.css`, import.meta.url), "utf8")).join("\n");
/** The declarations of the first rule whose selector is exactly `sel`. */
const rule = (sel: string) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = css.match(new RegExp(`(?:^|\\n)${esc} \\{([^}]*)\\}`));
  assert.ok(m, `no CSS rule ${sel}`);
  return m[1];
};
const px = (decl: string, prop: string) => Number(decl.match(new RegExp(`(?:^|[ ;])${prop}: (\\d+)px`))?.[1]);
const tokenOf = (decl: string, prop: string) => decl.match(new RegExp(`(?:^|[ ;])${prop}: var\\(--([\\w-]+)\\)`))?.[1];
const keys = (o: object) => Object.keys(o).sort();

test("parts spec: the variant names are the web's", () => {
  assert.deepEqual(keys(spec.dot.tones), [...DOT_TONES].sort());
  assert.deepEqual(keys(spec.progress.tones), [...PROGRESS_TONES].sort());
  assert.deepEqual(keys(spec.progress.sizes), [...PROGRESS_SIZES].sort());
  assert.deepEqual(keys(spec.chip.sizes), [...CHIP_SIZES].sort());
  assert.deepEqual(keys(spec.notice.tones), [...NOTICE_TONES].sort());
});

test("parts spec: Dot sizes and colours are the CSS's", () => {
  assert.equal(px(rule(".dot"), "width"), spec.dot.sizes.md);
  assert.equal(px(rule(".dot.sm"), "width"), spec.dot.sizes.sm);
  for (const [tone, t] of Object.entries<{ token: string; ring?: boolean }>(spec.dot.tones)) {
    const d = rule(`.dot.${tone}`);
    if (t.ring) assert.match(d, new RegExp(`inset 0 0 0 [\\d.]+px var\\(--${t.token}\\)`), tone);
    else assert.equal(tokenOf(d, "background"), t.token, tone);
  }
});

test("parts spec: Progress heights, track and fills are the CSS's", () => {
  assert.equal(px(rule(".progress"), "height"), spec.progress.sizes.md);
  assert.equal(px(rule(".progress.sm"), "height"), spec.progress.sizes.sm);
  assert.equal(px(rule(".progress.xs"), "height"), spec.progress.sizes.xs);
  assert.equal(tokenOf(rule(".progress"), "background"), spec.progress.track);
  for (const [tone, token] of Object.entries<string>(spec.progress.tones)) {
    const d = tone === "neutral" ? rule(".progress-fill") : rule(`.progress.${tone} > .progress-fill`);
    assert.equal(tokenOf(d, "background"), token, tone);
  }
});

test("parts spec: Chip heights and colours are the CSS's", () => {
  assert.equal(px(rule(".chip-btn"), "height"), spec.chip.sizes.md);
  assert.equal(px(rule(".chip-btn.sm"), "height"), spec.chip.sizes.sm);
  assert.equal(tokenOf(rule(".chip-btn"), "background"), spec.chip.off.fill);
  assert.equal(tokenOf(rule(".chip-btn"), "color"), spec.chip.off.text);
  assert.match(rule(".chip-btn"), new RegExp(`border: 1px solid var\\(--${spec.chip.off.border}\\)`));
  assert.equal(tokenOf(rule(".chip-btn.on"), "background"), spec.chip.on.fill);
  assert.equal(tokenOf(rule(".chip-btn.on"), "color"), spec.chip.on.text);
});

test("parts spec: Notice colours are the CSS's", () => {
  for (const [tone, t] of Object.entries<{ text: string; fill: string; fillPercent?: number }>(spec.notice.tones)) {
    const d = rule(`.notice.${tone}`);
    assert.equal(tokenOf(d, "color"), t.text, tone);
    if (t.fillPercent) assert.match(d, new RegExp(`background: color-mix\\(in srgb, var\\(--${t.fill}\\) ${t.fillPercent}%, transparent\\)`), tone);
    else assert.equal(tokenOf(d, "background"), t.fill, tone);
  }
});

test("parts spec: every colour is a token of design/tokens.json", () => {
  const tokens = JSON.parse(fs.readFileSync(new URL("../../design/tokens.json", import.meta.url), "utf8"));
  const used = new Set<string>([
    ...Object.values<{ token: string }>(spec.dot.tones).map((t) => t.token),
    spec.progress.track, ...Object.values<string>(spec.progress.tones),
    ...Object.values<string>(spec.chip.on), ...Object.values<string>(spec.chip.off),
    ...Object.values<{ text: string; fill: string }>(spec.notice.tones).flatMap((t) => [t.text, t.fill]),
  ]);
  for (const t of used) assert.ok(tokens.theme[t], `${t} is not a theme token`);
});

test("parts rules: a Progress value and a Notice's role", () => {
  for (const c of spec.progress.clamp) assert.equal(progressValue(c.in === null ? NaN : c.in), c.out, String(c.in));
  for (const c of spec.notice.role) assert.equal(noticeRole(c.tone), c.role, c.tone);
});

test("parts spec: Count, StatusMark, icon sizes and icon buttons are the web's", () => {
  assert.deepEqual(keys(spec.count.tones), [...COUNT_TONES].sort());
  const c = rule(".count");
  assert.equal(px(c, "height"), spec.count.height);
  assert.equal(px(c, "min-width"), spec.count.minWidth);
  const compact = rule(".count.count-compact");
  assert.equal(px(compact, "height"), spec.count.compactHeight);
  assert.equal(px(compact, "min-width"), spec.count.compactHeight);
  const step = rule(".count.count-step");
  assert.equal(px(step, "height"), spec.count.stepHeight);
  assert.equal(px(step, "min-width"), spec.count.stepHeight);
  assert.match(c, /letter-spacing: normal/);
  assert.match(c, /font-variant-numeric: tabular-nums/);
  assert.match(rule(".count-value"), /text-box: trim-both cap alphabetic/);
  assert.match(c, /border-radius: var\(--radius-full\)/); // a pill: round at its 16 px height (spec.count.radius)
  assert.equal(tokenOf(c, "background"), spec.count.tones.neutral.fill);
  assert.equal(tokenOf(c, "color"), spec.count.tones.neutral.text);
  assert.equal(tokenOf(rule(".count.strong"), "background"), spec.count.tones.strong.fill);
  assert.deepEqual(keys(spec.statusMark.tones), [...STATUS_STATES].sort());
  assert.equal(px(rule(".smark"), "width"), spec.statusMark.sizes.md);
  assert.equal(tokenOf(rule(".smark"), "color"), "ink-faint");
  for (const [state, token] of Object.entries<string>(spec.statusMark.tones)) {
    if (token === "ink-faint") assert.doesNotMatch(css, new RegExp(`\\.smark\\[data-state="${state}"\\]`), state);
    else assert.match(css, new RegExp(`\\.smark\\[data-state="${state}"\\][^{]*\\{ color: var\\(--${token}\\)`), state);
  }
  assert.deepEqual(spec.iconSizes.web, ICON_SIZES);
  assert.deepEqual(keys(spec.iconButton.sizes), [...ICON_BUTTON_SIZES].sort());
  assert.equal(px(rule(".icon-btn"), "width"), spec.iconButton.sizes.md);
  assert.equal(px(rule(".icon-btn.sm"), "width"), spec.iconButton.sizes.sm);
});
