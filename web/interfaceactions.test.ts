// One interface for every app (web/interface.actions.json, `.claude/rules/interface-parity.md`): every action of the
// main interface (the chat list, an open chat, its cards, to-dos, Bots, previews, the server browser, New task) is
// written down there with the apps that have it. This test reads the code of all three apps: each entry's `find` must
// match on exactly the apps in its `on`, so building a missing piece (or dropping one) fails here until the file
// follows. An action the phones have must also pass the phone listener's allowlist (server/mobile.ts `allowed`).
// The iPhone's InterfaceActionsTests and Android's InterfaceActionsTest check their own lists of ids against the file.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import data from "./interface.actions.json" with { type: "json" };

type Platform = "web" | "ios" | "android";
type Find = string | Partial<Record<Platform | "*", string>>;
type Action = {
  id: string;
  area: string;
  what: string;
  find?: Find;
  unchecked?: string;
  route?: string;
  phoneRoute?: string;
  on: Platform[];
  why?: string;
  approved?: boolean;
};
const SPEC = data as { areas: { id: string; label: string }[]; actions: Action[] };
const ACTIONS = SPEC.actions;
const ALL: Platform[] = ["web", "ios", "android"];
const root = fileURLToPath(new URL("..", import.meta.url));

/** Whole-line comments out ("No Hire a Bot on the phone yet" names an action the app does not have). */
function withoutComments(src: string): string {
  return src
    .split("\n")
    .filter((l) => !/^\s*(\/\/|\/\*|\*)/.test(l))
    .join("\n");
}

/** The app's own code: no tests, no translation tables (they hold every English key of every app), no demo (it plays
 * the server and answers every action, also ones the app has no button for). */
function code(dir: string, ext: RegExp, skip: RegExp): string {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) {
        if (!skip.test(p)) walk(p);
      } else if (ext.test(f) && !skip.test(p)) out.push(withoutComments(readFileSync(p, "utf8")));
    }
  };
  walk(join(root, dir));
  return out.join("\n");
}

const SRC: Record<Platform, string> = {
  web: code("web", /\.[tj]sx?$/, /\.test\.ts$|\/i18n(\/|$)|node_modules|\/dist(\/|$)|\/demo\w*\.tsx?$/),
  ios: code("ios/Taskdesk", /\.swift$/, /Localizable|\.lproj|\/L10n|\/i18n(\/|$)|Strings\w*\.swift$|InterfaceActions\.swift$|\/Demo\w*\.swift$/),
  android: code("android/app/src/main/java", /\.kt$/, /\/i18n\/|Strings\w*\.kt$|InterfaceActions\.kt$|\/Demo\w*\.kt$/),
};

/** The regular expression an app's code is checked with: its own, else the one for every app. */
function findFor(a: Action, p: Platform): string | undefined {
  if (!a.find) return undefined;
  if (typeof a.find === "string") return a.find;
  return a.find[p] ?? a.find["*"];
}

test("every entry names its area, the apps that have it, and a reason for the others", () => {
  const areas = new Set(SPEC.areas.map((a) => a.id));
  const ids = new Set<string>();
  for (const a of ACTIONS) {
    assert.ok(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(a.id), `${a.id}: an id is area.name in kebab case`);
    assert.ok(!ids.has(a.id), `${a.id} twice`);
    ids.add(a.id);
    assert.ok(areas.has(a.area), `${a.id}: no area ${a.area}`);
    assert.ok(a.id.startsWith(`${a.area}.`), `${a.id}: the id starts with its area`);
    assert.ok(a.what, `${a.id}: what it does`);
    assert.ok(a.on.length && a.on.every((p) => ALL.includes(p)) && new Set(a.on).size === a.on.length, `${a.id}: on`);
    assert.ok(a.find || a.unchecked, `${a.id}: a find, or why it cannot be found in code (unchecked)`);
    if (a.on.length === ALL.length) {
      assert.equal(a.why, undefined, `${a.id} is on every app: no why`);
      assert.equal(a.approved, undefined, `${a.id} is on every app: no approved`);
    } else {
      assert.ok(a.why, `${a.id}: why it is not on every app`);
      // An exception (any reason but "later") is Janik's call: it says whether he approved it.
      if (a.why !== "later") assert.equal(typeof a.approved, "boolean", `${a.id}: an exception says approved: true or false`);
      else assert.equal(a.approved, undefined, `${a.id}: parity debt has no approved`);
    }
  }
  for (const area of SPEC.areas) assert.ok(ACTIONS.some((a) => a.area === area.id), `area ${area.id} has no actions`);
});

test("each entry is in the code of exactly the apps it names", () => {
  const wrong: string[] = [];
  for (const a of ACTIONS) {
    if (!a.find) continue;
    for (const p of ALL) {
      const f = findFor(a, p);
      if (!f) {
        // An app that has it needs a pattern; one that does not may lack one (its absence cannot be checked then).
        if (a.on.includes(p)) wrong.push(`${a.id}: no find for ${p}`);
        continue;
      }
      const has = new RegExp(f).test(SRC[p]);
      if (has !== a.on.includes(p)) wrong.push(`${a.id}: ${has ? "found" : "not found"} on ${p} (${f}), but on is [${a.on.join(", ")}]`);
    }
  }
  assert.deepEqual(wrong, []);
});

test("what the phones do, the phone listener lets through", async () => {
  const { allowed } = await import("../server/mobile.ts");
  const wrong: string[] = [];
  for (const a of ACTIONS) {
    const phone = a.on.includes("ios") || a.on.includes("android");
    const route = (phone && a.phoneRoute) ? a.phoneRoute : a.route;
    if (!route) continue;
    const [method, path] = route.split(" ");
    assert.ok(method && path?.startsWith("/api/"), `${a.id}: route is "METHOD /api/…"`);
    const parts = path.split("/").filter(Boolean);
    // The approvals (/api/vault/…) are the phone listener's own route (mobile.ts vaultRoute), not on the allowlist.
    const ok = (parts[1] === "vault" && parts.length <= 5) || allowed(method, parts);
    if (phone && !ok) wrong.push(`${a.id}: ${route} is on a phone but server/mobile.ts does not allow it`);
  }
  assert.deepEqual(wrong, []);
});
