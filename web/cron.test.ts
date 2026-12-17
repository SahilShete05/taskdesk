import assert from "node:assert/strict";
import { test } from "node:test";
import { cronText, nextRunText } from "./cron.ts";
import { setLang } from "./i18n.ts";

setLang("en");

const CASES: [string, string, string?][] = [
  ["*/5 * * * *", "Every 5 min"],
  ["0,30 * * * *", "Every 30 min"],
  ["0 * * * *", "Every hour"],
  ["20 * * * *", "Every hour", "Hourly at :20"],
  ["0 */2 * * *", "Every 2 hours"],
  ["30 */2 * * *", "Every 2 hours", "Every 2 hours at :30"],
  ["5 */3 * * 1-5", "Every 3 hours, weekdays", "Every 3 hours at :05, weekdays"],
  ["0 8 * * *", "Every day at 8:00"],
  ["30 7 * * *", "Every day at 7:30"],
  ["0 8,13 * * *", "Every day at 8:00 and 13:00"],
  ["0 8,12,16 * * *", "Every day at 8:00, 12:00 and 16:00"],
  ["0 9 * * 1-5", "Every weekday at 9:00"],
  ["0 9 * * 6,0", "Every weekend day at 9:00"],
  ["0 9 * * 1", "Every Monday at 9:00"],
  ["0 9 * * 1,3,5", "Mon, Wed and Fri at 9:00"],
  ["0 9 1 * *", "Monthly on the 1st at 9:00"],
  ["0 9 15 * *", "Monthly on the 15th at 9:00"],
  ["0 9 22 * *", "Monthly on the 22nd at 9:00"],
  ["0 9 1 */3 *", "Every 3 months on the 1st at 9:00"],
  ["0 9 1 1 *", "Every year on Jan 1 at 9:00"],
  ["0 8-18 * * 1-5", "Every hour, 8:00–18:00, weekdays"],
  ["*/15 8-18 * * 1-5", "Every 15 min, 8:00–18:45, weekdays"],
  ["30 8-18 * * *", "Every hour, 8:30–18:30"],
  ["35,5,35 * * * *", "Every 30 min"],
  // All seven days, also with 7 as Sunday (server/cronzone.ts runs these every day).
  ["0 9 * * 0-6", "Every day at 9:00"],
  ["0 9 * * 1-7", "Every day at 9:00"],
  ["0 9 * * 0-7", "Every day at 9:00"],
  ["*/15 8-18 * * 0-6", "Every 15 min, 8:00–18:45"],
  ["0 9 29 2 *", "Every year on Feb 29 at 9:00"],
];

test("cronText: plain words, a time only for a fixed day time", () => {
  for (const [cron, brief, full] of CASES) {
    assert.equal(cronText(cron, true), brief, cron);
    assert.equal(cronText(cron), full ?? brief, cron);
  }
});

test("cronText: a step of 1 is every value, never \"Every 1 hours\"", () => {
  assert.equal(cronText("0 */1 * * *"), "Every hour");
  assert.equal(cronText("0 9 1 */1 *"), "Monthly on the 1st at 9:00");
});

test("cronText: what it cannot say plainly stays the cron line", () => {
  for (const cron of ["0 9 31 4 *", "0 9 30 2 *", "0 9 1 13 *", "0 9 1,15 * *", "0 9 * * mon", "0 9 1 1-3 *", "*/7 */2 * * *x", "5 9", "garbage"]) assert.equal(cronText(cron), cron, cron);
});

test("cronText: an uneven schedule is never described as a fixed interval", () => {
  for (const cron of ["0,5 * * * *", "0-5 * * * *", "0,20,50 * * 1-5", "*/45 * * * *", "*/7 8-18 * * 1-5", "0 */5 * * *", "0 9 1 */5 *"]) {
    assert.equal(cronText(cron), cron);
    assert.equal(cronText(cron, true), cron);
  }
});

test("the next run counts whole minutes, like the Scheduled row", () => {
  const now = Date.UTC(2026, 0, 5, 12, 0, 0);
  const MIN = 60_000;
  assert.equal(nextRunText(now + 30_000, now), "now");
  assert.equal(nextRunText(now + MIN + 40_000, now), "in 1 min");
  assert.equal(nextRunText(now + 25 * MIN + 50_000, now), "in 25 min");
  assert.equal(nextRunText(now + 59 * MIN + 40_000, now), "in 59 min");
  assert.match(nextRunText(now + 60 * MIN, now), /^at \d\d:\d\d$/);
});
