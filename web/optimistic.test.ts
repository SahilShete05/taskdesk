import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  applyTaskMutations,
  mergeTaskPatches,
  pendingAdded,
  reconcileTaskMutations,
  rejectTaskMutation,
  runTaskMutation,
  startTaskMutation,
  succeedTaskMutation,
  updateTaskMutations,
  withLocal,
  type TaskMutation,
  type TaskMutationAction,
  type TaskPatch,
} from "./optimistic.ts";
import type { Task } from "./api.ts";
import type { PendingMsg } from "./unsent.ts";

const task = (title: string, status: string): Task =>
  ({ id: "a", title, status, createdAt: 1, updatedAt: 1 } as Task);

const layer = (seq: number, patch: TaskPatch, state: TaskMutation["state"], at: number): TaskMutation =>
  ({ seq, patch, state, at });

const mutationState = () => {
  let layers: TaskMutation[] = [];
  return {
    get layers() { return layers; },
    update(action: TaskMutationAction) { layers = updateTaskMutations(layers, action); },
    reconcile(server: Task | undefined, now?: number) {
      layers = reconcileTaskMutations(layers, server, now);
    },
  };
};

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, no) => { resolve = ok; reject = no; });
  return { promise, resolve, reject };
};

const rendered = (server: Task, layers: readonly TaskMutation[]) => applyTaskMutations(server, layers);

test("pendingAdded holds optimistic tasks until the server lists them (#1366)", () => {
  const pending = pendingAdded([{ id: "new1" }, { id: "new2" }], [{ id: "existing" }]);
  assert.equal(pending.has("new1"), true);
  assert.equal(pending.has("new2"), true);
  assert.equal(pending.has("existing"), false);
});

test("pendingAdded drops a task as soon as the server list includes it", () => {
  const pending = pendingAdded([{ id: "new1" }, { id: "new2" }], [{ id: "existing" }, { id: "new1" }]);
  assert.equal(pending.has("new1"), false);
  assert.equal(pending.has("new2"), true);
  assert.equal(pendingAdded([], [{ id: "existing" }]).size, 0);
});

test("optimistic messages carry sendState only after settle/failure and show no Sending pill while in flight", () => {
  const mk = (id: string, state: PendingMsg["state"]): PendingMsg => ({
    ev: { id, at: 1, kind: "user", text: "hi", by: "person", mode: "continue", local: true },
    seen: new Set(),
    state,
    at: 1,
  });
  const out = withLocal([], { msgs: [mk("m1", "sending"), mk("m2", "sent"), mk("m3", "failed")], patches: {} });
  assert.equal(out[0].kind === "user" && out[0].sendState, undefined);
  assert.equal(out[1].kind === "user" && out[1].sendState, "sent");
  assert.equal(out[2].kind === "user" && out[2].sendState, "failed");

  const chatSrc = readFileSync(new URL("./Chat.tsx", import.meta.url), "utf8");
  assert.equal(chatSrc.includes("msg-queued"), false, "no Sending pill on optimistic messages");
  assert.equal(chatSrc.includes('ev.local && ev.sendState === "failed"'), true, "Not sent + Retry kept on failure");
});

test("a failed rename rolls back only its layer while a later archive succeeds", async () => {
  const state = mutationState();
  const rename = deferred<void>();
  const archive = deferred<void>();
  const now = Date.now();
  const renameCall = runTaskMutation(1, { title: "Renamed" }, now, () => rename.promise, state.update);
  const archiveCall = runTaskMutation(2, { status: "archived" }, now + 1, () => archive.promise, state.update);

  rename.reject(new Error("rename failed"));
  await assert.rejects(renameCall);
  // The old merged patch kept this title because starting archive replaced the task's sequence.
  let out = rendered(task("Original", "input"), state.layers);
  assert.ok(out);
  assert.deepEqual({ title: out.title, status: out.status }, { title: "Original", status: "archived" });

  archive.resolve();
  await archiveCall;
  state.reconcile(task("Original", "archived"));
  out = rendered(task("Original", "archived"), state.layers);
  assert.ok(out);
  assert.deepEqual({ title: out.title, status: out.status }, { title: "Original", status: "archived" });
});

test("a failed archive rolls back only its layer while a later rename succeeds", async () => {
  const state = mutationState();
  const archive = deferred<void>();
  const rename = deferred<void>();
  const now = Date.now();
  const archiveCall = runTaskMutation(1, { status: "archived" }, now, () => archive.promise, state.update);
  const renameCall = runTaskMutation(2, { title: "Renamed" }, now + 1, () => rename.promise, state.update);

  archive.reject(new Error("archive failed"));
  await assert.rejects(archiveCall);
  // The old merged patch kept this status because starting rename replaced the task's sequence.
  let out = rendered(task("Original", "input"), state.layers);
  assert.ok(out);
  assert.deepEqual({ title: out.title, status: out.status }, { title: "Renamed", status: "input" });

  rename.resolve();
  await renameCall;
  state.reconcile(task("Renamed", "input"));
  out = rendered(task("Renamed", "input"), state.layers);
  assert.ok(out);
  assert.deepEqual({ title: out.title, status: out.status }, { title: "Renamed", status: "input" });
});

test("a newer successful patch supersedes only overlapping fields", async () => {
  const state = mutationState();
  const first = deferred<void>();
  const second = deferred<void>();
  const now = Date.now();
  const firstCall = runTaskMutation(1, { title: "First", status: "archived" }, now, () => first.promise, state.update);
  const secondCall = runTaskMutation(2, { title: "Second" }, now + 1, () => second.promise, state.update);

  second.resolve();
  await secondCall;
  let out = rendered(task("Original", "input"), state.layers);
  assert.ok(out);
  assert.deepEqual({ title: out.title, status: out.status }, { title: "Second", status: "archived" });

  state.reconcile(task("Second", "input"));
  out = rendered(task("Second", "input"), state.layers);
  assert.ok(out);
  assert.deepEqual({ title: out.title, status: out.status }, { title: "Second", status: "archived" });

  first.reject(new Error("first mutation failed"));
  await assert.rejects(firstCall);
  out = rendered(task("Second", "input"), state.layers);
  assert.ok(out);
  assert.deepEqual({ title: out.title, status: out.status }, { title: "Second", status: "input" });
});

test("a matching snapshot does not clear a pending operation", () => {
  const pending = startTaskMutation([], 1, { title: "Renamed" }, 1);
  assert.deepEqual(reconcileTaskMutations(pending, task("Renamed", "input"), 2), pending);
});

test("a matching snapshot is reconciled when the HTTP response succeeds", async () => {
  const state = mutationState();
  const response = deferred<void>();
  const matching = task("Renamed", "input");
  const call = runTaskMutation(1, { title: "Renamed" }, 1, () => response.promise, state.update);

  state.reconcile(matching, 2);
  assert.equal(state.layers[0]?.state, "pending");

  response.resolve();
  await call;
  assert.equal(state.layers[0]?.state, "succeeded");

  // The local-state change reruns the hook's reconciliation effect against this same snapshot.
  state.reconcile(matching, 3);
  assert.deepEqual(state.layers, []);

  const later = task("Changed later", "input");
  state.reconcile(later, 4);
  const out = rendered(later, state.layers);
  assert.ok(out);
  assert.equal(out.title, "Changed later");
});

test("the reconciliation effect reruns when mutation layers change", () => {
  const source = readFileSync(new URL("./optimistic.ts", import.meta.url), "utf8");
  assert.match(
    source,
    /\/\/ Reconcile when either the server snapshot or a mutation layer changes\.\n  useEffect\(\(\) => \{[\s\S]*?reconcileTaskMutations\([\s\S]*?\n  \}, \[server, local\]\);/,
  );
});

test("an empty patch does not supersede another operation", () => {
  let layers = startTaskMutation([], 1, { title: "Renamed" }, 1);
  layers = startTaskMutation(layers, 2, {}, 2);
  layers = succeedTaskMutation(layers, 2);
  assert.deepEqual(mergeTaskPatches(layers), { title: "Renamed" });
});

test("timeout removes expired layers individually", () => {
  const layers = [
    layer(1, { title: "Old" }, "pending", 1_000),
    layer(2, { status: "archived" }, "pending", 10_000),
  ];
  const remaining = reconcileTaskMutations(layers, task("Original", "input"), 16_001);
  assert.deepEqual(remaining, [layers[1]]);
});

test("deletion hides the task, rolls back independently, and clears when the server removes it", () => {
  let layers = startTaskMutation([], 1, { title: "Renamed" }, 1);
  layers = startTaskMutation(layers, 2, { deleted: true }, 2);
  assert.equal(rendered(task("Original", "input"), layers), null);

  layers = rejectTaskMutation(layers, 2);
  const restored = rendered(task("Original", "input"), layers);
  assert.ok(restored);
  assert.equal(restored.title, "Renamed");

  layers = startTaskMutation(layers, 3, { deleted: true }, 3);
  layers = succeedTaskMutation(layers, 3);
  assert.equal(rendered(task("Original", "input"), layers), null);
  assert.deepEqual(reconcileTaskMutations(layers, undefined, 4), []);
});
