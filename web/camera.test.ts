import assert from "node:assert/strict";
import { test } from "node:test";
import { showCamera } from "./camera.ts";

test("showCamera hides the composer camera button on computers and in the desktop app", () => {
  for (const os of ["mac", "windows", "linux", "other"] as const) {
    assert.equal(showCamera({ os, desktopApp: false, coarse: false, capture: false }), false);
    assert.equal(showCamera({ os, desktopApp: false, coarse: true, capture: true }), false);
  }
  assert.equal(showCamera({ os: "ios", desktopApp: true, coarse: true, capture: true }), false);
  assert.equal(showCamera({ os: "android", desktopApp: true, coarse: true, capture: true }), false);
});

test("showCamera keeps native camera capture on mobile touch browsers", () => {
  assert.equal(showCamera({ os: "ios", desktopApp: false, coarse: true, capture: true }), true);
  assert.equal(showCamera({ os: "android", desktopApp: false, coarse: true, capture: true }), true);
  assert.equal(showCamera({ os: "ios", desktopApp: false, coarse: false, capture: true }), false);
  assert.equal(showCamera({ os: "android", desktopApp: false, coarse: true, capture: false }), false);
});
