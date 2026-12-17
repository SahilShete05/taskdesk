import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { atBottom, cardTop, firstBelow, leavesBottom, newSince, pillText, seenUpTo } from "./chatscroll.ts";

const cases = JSON.parse(fs.readFileSync(new URL("./chatscroll.cases.json", import.meta.url), "utf8"));

for (const c of cases.atBottom)
  test(`atBottom: ${c.name}`, () => assert.equal(atBottom(c.scrollHeight, c.scrollTop, c.clientHeight), c.want));

for (const c of cases.newSince) test(`newSince: ${c.name}`, () => assert.equal(newSince(c.events, c.seen), c.want));

for (const c of cases.pillText) test(`pillText: ${c.n}`, () => assert.equal(pillText(c.n), c.want));

for (const c of cases.cardTop)
  test(`cardTop: ${c.name}`, () => assert.equal(cardTop(c.offsetTop, c.height, c.clientHeight), c.want));

test("older messages that load in above are not new (a chat opened with only its end, chattail.ts)", () => {
  const all = ["a", "b", "c", "d"].map((id) => ({ id, kind: "assistant" }));
  const end = all.slice(2);
  const last = end[end.length - 1].id;
  assert.equal(newSince(all, seenUpTo(all, last)), 0);
  assert.equal(newSince([...all, { id: "e", kind: "assistant" }], seenUpTo([...all, { id: "e" }], last)), 1);
});

test('firstBelow finds the first row reaching into view, skipping rows without a box', () => {
  const bottoms = [10, 20, null, 40, 50, null, null, 80];
  const f = (top: number) => firstBelow(bottoms.length, (i) => bottoms[i], top);
  assert.equal(f(0), 0);
  assert.equal(f(15), 1);
  assert.equal(f(20), 3);
  assert.equal(f(45), 4);
  assert.equal(f(60), 7);
  assert.equal(f(100), 8);
  assert.equal(firstBelow(0, () => 0, 5), 0);
});

test("leavesBottom: only a move up leaves the bottom, growth below keeps following", () => {
  // The person scrolled up.
  assert.equal(leavesBottom(1400, 1200, 1400), true);
  // Content grew below (a widget loaded, the side panel opened): the position stayed, the gap is closed again.
  assert.equal(leavesBottom(1400, 1400, 1700), false);
  // A chat that just opened at the top and jumps down.
  assert.equal(leavesBottom(0, 900, 1400), false);
  // Rounding of fractional pixels.
  assert.equal(leavesBottom(1400, 1399.5, 1700), false);
  // A slow scroll, 1 px per event: the first step counts, the next text of the agent would undo it.
  assert.equal(leavesBottom(1400, 1399, 1400), true);
  // Content got shorter and took the chat up with it: still at the bottom.
  assert.equal(leavesBottom(1400, 1370, 1370), false);
});
