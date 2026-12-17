import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readHidden, setHidden, SIDE_ROWS, SIDEBAR_GROUP_ROWS } from "./sidehide.ts";

test("sidebar action items span full width with right-aligned counts (styles.css, sidebar-row.css)", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  const rowCss = readFileSync(new URL("./css/sidebar-row.css", import.meta.url), "utf8");
  const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
  assert.match(css, /\.side-item\s*\{[^}]*\bwidth:\s*100%;[^}]*\bdisplay:\s*flex;/);
  assert.match(rowCss, /\.side-row\s*\{[^}]*\bwidth:\s*100%;[^}]*\bdisplay:\s*flex;/);
  assert.match(rowCss, /\.side-row-label\s*\{[^}]*\bflex:\s*1;/);
  assert.match(rowCss, /\.side-row-end\s*\{[^}]*\bflex:\s*none;/);
  assert.doesNotMatch(app, /className="side-row"/);
  assert.match(app, /<SidebarRow[\s>]/);
});

test("readHidden: nothing, broken or unknown input hides nothing", () => {
  assert.deepEqual(readHidden(null), []);
  assert.deepEqual(readHidden(""), []);
  assert.deepEqual(readHidden("{"), []);
  assert.deepEqual(readHidden('{"later":true}'), []);
  assert.deepEqual(readHidden('["nope", 3]'), []);
});

test("readHidden: known rows once, in sidebar order", () => {
  assert.deepEqual(readHidden('["todos","later","todos","x"]'), ["later", "todos"]);
});

test("readHidden: a Bots hidden by an older version drops out (Bots follow Settings › Chats › Show Bots)", () => {
  assert.deepEqual(readHidden('["bots","later"]'), ["later"]);
});

test("readHidden: an Inbox hidden by an older version drops out (its switch is the feature in Advanced)", () => {
  assert.deepEqual(readHidden('["inbox","todos"]'), ["todos"]);
});

test("setHidden: hide and show again", () => {
  const a = setHidden([], "scheduled", true);
  assert.deepEqual(a, ["scheduled"]);
  const b = setHidden(a, "later", true);
  assert.deepEqual(b, ["later", "scheduled"]);
  assert.deepEqual(setHidden(b, "later", true), ["later", "scheduled"]);
  assert.deepEqual(setHidden(b, "scheduled", false), ["later"]);
  assert.deepEqual(setHidden([], "todos", false), []);
});

test("To-dos has its one switch on Settings › To-dos, not under App › Sidebar; its saved hide still counts", () => {
  assert.ok(!SIDEBAR_GROUP_ROWS.includes("todos"));
  assert.ok(SIDE_ROWS.includes("todos"));
  assert.deepEqual(readHidden('["todos"]'), ["todos"]);
});
