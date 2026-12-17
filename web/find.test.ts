import { test } from "node:test";
import assert from "node:assert/strict";
import { findCount, fold, hasFolded, matchRanges, matchesIn, stepMatch } from "./find.ts";

test("matchesIn: case-insensitive, no overlaps, empty finds nothing", () => {
  assert.deepEqual(matchesIn("Deploy the deploy script", "deploy"), [0, 11]);
  assert.deepEqual(matchesIn("aaaa", "aa"), [0, 2]);
  assert.deepEqual(matchesIn("text", ""), []);
  assert.deepEqual(matchesIn("text", "   "), []);
  assert.deepEqual(matchesIn("text", "x y"), []);
});

test("matchesIn: a Turkish İ or ı keeps the search case-insensitive and the offsets right", () => {
  assert.deepEqual(matchesIn("İstanbul: Project meeting", "project"), [10]);
  assert.deepEqual(matchesIn("İstanbul, istanbul, ISTANBUL", "istanbul"), [0, 10, 20]);
  assert.deepEqual(matchesIn("istanbul", "İSTANBUL"), [0]);
  assert.deepEqual(matchesIn("IŞIK, ışık", "ışık"), [0, 6]);
});

test("stepMatch wraps both ways", () => {
  assert.equal(stepMatch(-1, 3, 1), 0);
  assert.equal(stepMatch(-1, 3, -1), 2);
  assert.equal(stepMatch(2, 3, 1), 0);
  assert.equal(stepMatch(0, 3, -1), 2);
  assert.equal(stepMatch(0, 0, 1), -1);
});

test("findCount", () => {
  assert.equal(findCount(0, 0, ""), "");
  assert.equal(findCount(-1, 0, "zz"), "No results");
  assert.equal(findCount(2, 12, "a"), "3 of 12");
});

test("hasFolded: the sidebar's task search finds a title with a Turkish İ or ı however it is typed", () => {
  for (const typed of ["istanbul", "İstanbul", "ISTANBUL", "ıstanbul"]) assert.ok(hasFolded("İstanbul meeting", fold(typed)), typed);
  assert.ok(hasFolded("Kırmızı button", fold("kirmizi")));
  assert.ok(!hasFolded("İzmir", fold("ankara")));
});

test("matchRanges: accents and ß fold, the range covers the original letters", () => {
  assert.deepEqual(matchRanges("Die Straße", "strasse"), [[4, 10]]);
  assert.deepEqual(matchRanges("ßs", "s"), [[0, 1], [1, 2]]);
  assert.deepEqual(matchRanges("Café, cafe", "cafe"), [[0, 4], [6, 10]]);
  assert.deepEqual(matchesIn("Café, cafe", "cafe"), [0, 6]);
});
