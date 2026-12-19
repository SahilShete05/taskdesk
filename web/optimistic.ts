// Instant UI: an action changes the task on screen at once; the service gets it in the background.
// The local change stays on top of the service's list until the service shows it (or after 15 s, or when the call fails).
import { createContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isViewOnly, sendKey, VIEW_ONLY, type ChatEvent, type Task, type VoiceMeta } from "./api.ts";
import { chatOf, useChats } from "./eventstore.ts";
import { afterPrevious } from "./sendorder.ts";
import { isMultiplayer, myId } from "./team.ts";
import { isEcho, isLost, settle, type PendingMsg, type SendState } from "./unsent.ts";

export type TaskPatch = Partial<Pick<Task, "status" | "pending" | "remindAt" | "remindThen" | "busy" | "title" | "workflow" | "archivedAt" | "bot">> & { deleted?: true };
export type TaskMutation = { seq: number; patch: TaskPatch; at: number; state: "pending" | "succeeded" };
type Local = { layers: TaskMutation[] };

const KEEP_MS = 15_000;

/** The local change and what an action does on the service (server/index.ts), in one place. */
export const patches = {
  archive: (): TaskPatch => ({ status: "archived", pending: null, remindAt: null, remindThen: null, archivedAt: Date.now() }),
  unarchive: (): TaskPatch => ({ status: "input", pending: "reply", remindAt: null }),
  remind: (t: Task, until: number): TaskPatch => ({ remindAt: until, ...(t.status === "archived" ? { status: "input" } : {}) }),
  unremind: (): TaskPatch => ({ remindAt: null, remindThen: null }),
  stop: (): TaskPatch => ({ busy: false, status: "input", pending: "stopped" }),
  resume: (): TaskPatch => ({ status: "working", pending: null }),
  unschedule: (): TaskPatch => ({ workflow: null }),
  rename: (title: string): TaskPatch => ({ title: title.slice(0, 90) }),
  reply: (mode: "wait" | "continue"): TaskPatch =>
    mode === "continue" ? { status: "working", pending: null, remindAt: null } : { status: "input", pending: "reply", remindAt: null },
  delete: (): TaskPatch => ({ deleted: true }),
};

/** My message as it shows before the service has it. Multiplayer: it carries me as its author (`person`), so the chat
 *  names me from the start; without it the row fell back to the task's owner until the service's copy came. */
export function localMessage(id: string, text: string, mode: "wait" | "continue", voice: VoiceMeta | undefined, person: string | null): Extract<ChatEvent, { kind: "user" }> {
  return { id, at: Date.now(), kind: "user", text, by: "person", mode, local: true, ...(person ? { person } : {}), ...(voice ? { voice } : {}) };
}

/** The service shows the change. busy is intentionally excluded: the service changes it as a turn starts/stops. */
function shows(t: Task | undefined, p: TaskPatch): boolean {
  if (p.deleted) return !t;
  if (!t) return true;
  if (p.status !== undefined && t.status !== p.status) return false;
  if (p.pending !== undefined && t.pending !== p.pending) return false;
  if (p.remindAt !== undefined && (t.remindAt ?? null) !== (p.remindAt ?? null)) return false;
  if (p.title !== undefined && t.title !== p.title) return false;
  if (p.workflow !== undefined && !!t.workflow?.jobs.length !== !!p.workflow?.jobs.length) return false;
  return true;
}

/** Deletion is terminal; otherwise later mutations win when they write the same field. */
export function mergeTaskPatches(layers: readonly Pick<TaskMutation, "patch">[]): TaskPatch {
  if (layers.some((layer) => layer.patch.deleted)) return { deleted: true };
  let out: TaskPatch = {};
  for (const layer of layers) out = { ...out, ...layer.patch };
  return out;
}

/** Render the current server task with its operation layers; deletion hides the task entirely. */
export function applyTaskMutations(task: Task, layers: readonly TaskMutation[]): Task | null {
  const patch = mergeTaskPatches(layers);
  if (patch.deleted) return null;
  const { deleted: _, ...fields } = patch;
  const at = layers.reduce((max, layer) => Math.max(max, layer.at), 0);
  return {
    ...task,
    ...fields,
    remindAt: "remindAt" in fields ? fields.remindAt : task.remindAt,
    updatedAt: Math.max(task.updatedAt, at),
  } as Task;
}

/** Remove exactly one operation; a failed operation never removes another task mutation. */
export function removeTaskPatch<T extends { seq: number }>(layers: readonly T[], seq: number): T[] {
  return layers.filter((layer) => layer.seq !== seq);
}

export function startTaskMutation(layers: readonly TaskMutation[], seq: number, patch: TaskPatch, at = Date.now()): TaskMutation[] {
  return [...layers, { seq, patch, at, state: "pending" }];
}

const patchFields = (p: TaskPatch): (keyof TaskPatch)[] => Object.keys(p) as (keyof TaskPatch)[];

/** HTTP success makes this layer presentation-stable until matching server state arrives.
 *  A newer success supersedes all older layers with the same fields; a newer failure removes
 *  only itself, preserving any earlier successful presentation.
 *
 *  Same-field server ordering is not assumed: WebSocket order can differ from HTTP completion,
 *  and each successful layer is removed only when server state actually matches that layer.
 */
export function succeedTaskMutation<T extends TaskMutation>(layers: readonly T[], seq: number): T[] {
  const succeeded = layers.find((layer) => layer.seq === seq);
  if (!succeeded) return [...layers];
  if (succeeded.patch.deleted) return [{ ...succeeded, state: "succeeded" as const }];
  const fields = new Set(patchFields(succeeded.patch));
  return layers.flatMap((layer) => {
    if (layer.seq === seq) return [{ ...layer, state: "succeeded" as const }];
    if (layer.seq > seq || !fields.size || layer.patch.deleted) return [layer];
    const patch = { ...layer.patch };
    for (const field of fields) delete patch[field];
    return Object.keys(patch).length ? [{ ...layer, patch }] : [];
  });
}

/** Rejection removes exactly one operation. */
export function rejectTaskMutation<T extends { seq: number }>(layers: readonly T[], seq: number): T[] {
  return removeTaskPatch(layers, seq);
}

/** Keep pending operations until their request settles; successful operations clear when the service shows them. */
export function reconcileTaskMutations(layers: readonly TaskMutation[], server: Task | undefined, now = Date.now()): TaskMutation[] {
  return layers.filter((layer) => {
    if (now - layer.at > KEEP_MS) return false;
    if (layer.state !== "succeeded") return true;
    return !shows(server, layer.patch);
  });
}

export type TaskMutationAction =
  | { type: "start"; layer: TaskMutation }
  | { type: "succeed"; seq: number }
  | { type: "reject"; seq: number };

export function updateTaskMutations(layers: readonly TaskMutation[], action: TaskMutationAction): TaskMutation[] {
  if (action.type === "start") return [...layers, action.layer];
  if (action.type === "succeed") return succeedTaskMutation(layers, action.seq);
  return rejectTaskMutation(layers, action.seq);
}

/** Production mutation lifecycle. HTTP outcome is handled separately from server reconciliation. */
export async function runTaskMutation<T>(
  seq: number,
  patch: TaskPatch,
  at: number,
  call: () => Promise<T>,
  update: (action: TaskMutationAction) => void,
): Promise<T> {
  update({ type: "start", layer: { seq, patch, at, state: "pending" } });
  try {
    const result = await call();
    update({ type: "succeed", seq });
    return result;
  } catch (e) {
    update({ type: "reject", seq });
    throw e;
  }
}

/** IDs of optimistically added tasks the service does not list yet (per-task fetches wait for creation). */
export function pendingAdded(added: readonly Pick<Task, "id">[], server: readonly Pick<Task, "id">[]): ReadonlySet<string> {
  const out = new Set<string>();
  if (!added.length) return out;
  const known = new Set(server.map((t) => t.id));
  for (const t of added) if (!known.has(t.id)) out.add(t.id);
  return out;
}

export function useOptimisticTasks(server: Task[]) {
  const [local, setLocal] = useState<Record<string, Local>>({});
  // New tasks the service does not list yet (a new task shows at once; its create call runs in the background).
  const [added, setAdded] = useState<Task[]>([]);
  const seq = useRef(0);
  useEffect(() => {
    setAdded((list) => (list.some((t) => server.some((s) => s.id === t.id)) ? list.filter((t) => !server.some((s) => s.id === t.id)) : list));
  }, [server]);

  // Reconcile when either the server snapshot or a mutation layer changes.
  useEffect(() => {
    setLocal((all) => {
      const now = Date.now();
      let changed = false;
      const next = { ...all };
      for (const [id, l] of Object.entries(all)) {
        const layers = reconcileTaskMutations(l.layers, server.find((t) => t.id === id), now);
        if (layers.length !== l.layers.length) changed = true;
        if (layers.length) next[id] = { layers };
        else delete next[id];
      }
      return changed ? next : all;
    });
  }, [server, local]);
  useEffect(() => {
    const ids = Object.keys(local);
    if (!ids.length) return;
    const now = Date.now();
    const nextExpiry = Math.min(...Object.values(local).flatMap((l) => l.layers.map((layer) => layer.at + KEEP_MS + 1)));
    const t = setTimeout(() => setLocal((all) => {
      const now = Date.now();
      const next: Record<string, Local> = {};
      let changed = false;
      for (const [id, l] of Object.entries(all)) {
        const layers = l.layers.filter((layer) => now - layer.at <= KEEP_MS);
        if (layers.length !== l.layers.length) changed = true;
        if (layers.length) next[id] = { layers };
      }
      return changed ? next : all;
    }), Math.max(0, nextExpiry - now));
    return () => clearTimeout(t);
  }, [local]);

  const tasks = useMemo(() => {
    const fresh = added.filter((t) => !server.some((s) => s.id === t.id));
    if (!Object.keys(local).length) return fresh.length ? [...fresh, ...server] : server;
    const out: Task[] = [...fresh];
    for (const t of server) {
      const l = local[t.id];
      if (!l) out.push(t);
      else {
        const projected = applyTaskMutations(t, l.layers);
        if (projected) out.push(projected);
      }
    }
    return out;
  }, [server, local, added]);

  /** Show the change now, run the call in the background; a failed call takes the change back and throws. */
  const mutate = useCallback(async <T,>(id: string, patch: TaskPatch, call: () => Promise<T>): Promise<T> => {
    if (isViewOnly()) throw new Error(VIEW_ONLY);
    const mine = ++seq.current;
    const at = Date.now();
    return runTaskMutation(mine, patch, at, call, (action) => {
      setLocal((all) => {
        const l = all[id];
        const layers = updateTaskMutations(l?.layers ?? [], action);
        if (!layers.length) {
          const next = { ...all };
          delete next[id];
          return next;
        }
        return { ...all, [id]: { layers } };
      });
    });
  }, []);

  /** Show a new task now, create it in the background; a failed call takes it out again and throws. */
  const add = useCallback(async (task: Task, call: () => Promise<Task>): Promise<Task> => {
    if (isViewOnly()) throw new Error(VIEW_ONLY);
    setAdded((list) => [task, ...list.filter((t) => t.id !== task.id)]);
    try {
      return await call();
    } catch (e) {
      setAdded((list) => list.filter((t) => t.id !== task.id));
      throw e;
    }
  }, []);

  const pending = useMemo(() => pendingAdded(added, server), [added, server]);

  return { tasks, mutate, add, pending };
}

/** A task the agent is working on or waiting to run: Stop (X) ends it. */
export const canStop = (t: Pick<Task, "busy" | "status">): boolean =>
  t.busy || t.status === "working";

/** A task the agent stopped on (the person's Stop, or an error it could not get past): Resume (X) lets it go on. */
export const canResume = (t: Pick<Task, "busy" | "status" | "pending">): boolean =>
  !t.busy && t.status === "input" && (t.pending === "error" || t.pending === "stopped");

/** Task actions for parts of the UI below App (the chat header, the stop buttons). */
export const TaskActions = createContext<{ stop: (t: Task) => unknown; resume: (t: Task) => unknown; rename: (t: Task, title: string) => unknown }>({
  stop: () => {},
  resume: () => {},
  rename: () => {},
});

// ---- Instant chat: a sent message, an answered card and a ticked to-do show at once ----

/** A change to one event, shown until the service's copy of that event changes (or after KEEP_MS). */
type LocalPatch = { patch: Record<string, unknown>; base: string; at: number; seq: number };
// `key`: the send's Idempotency-Key, made once: Retry sends the same, so a send that did arrive is not done twice.
type LocalMsg = PendingMsg & { call: (key: string) => Promise<unknown>; key: string };
type LocalChat = { msgs: LocalMsg[]; patches: Record<string, LocalPatch> };

/** Thrown by `send` when the message stays in the chat as "Not sent" (with Retry): the caller keeps no draft of it. */
export class KeptUnsent extends Error {
  kept = true as const;
}

const empty = (l: LocalChat) => !l.msgs.length && !Object.keys(l.patches).length;

/** A chat with my changes on top: changed cards and my messages not in the service's copy yet. */
export function withLocal(evs: ChatEvent[], l: { msgs: PendingMsg[]; patches: Record<string, Pick<LocalPatch, "patch" | "at">> }): ChatEvent[] {
  const patched = Object.keys(l.patches).length
    ? evs.map((e) => {
        const p = l.patches[e.id];
        return p && Date.now() - p.at <= KEEP_MS ? ({ ...e, ...p.patch } as ChatEvent) : e;
      })
    : evs;
  return l.msgs.length ? [...patched, ...l.msgs.map((m) => (m.state === "sending" ? m.ev : { ...m.ev, sendState: m.state }))] : patched;
}

/**
 * A message I send shows in the chat at once (marked `local` until the service has it); a change I make to a card
 * (answered, a to-do ticked) shows at once too. The service's events replace them as they come. A message whose call
 * did not get through (network, timeout, the service restarting) stays as "Not sent" with Retry; a refusal of the
 * service takes it back. A send whose answer got lost but whose event came counts as sent (unsent.ts `settle`).
 * `keep`: text of messages still not sent when the page goes (a reload): back into the reply box, never lost.
 *
 * The chats live in web/eventstore.ts. `events` holds only the chats of `watch` (the ones the app shows) and of the
 * tasks with local changes, so a live event of another task draws nothing; `eventsOf` reads any chat with my changes.
 */
export function useOptimisticEvents(watch: readonly string[], keep?: (taskId: string, text: string) => void) {
  const [local, setLocal] = useState<Record<string, LocalChat>>({});
  const watchKey = [...new Set([...watch, ...Object.keys(local)])].sort().join(" ");
  const ids = useMemo(() => (watchKey ? watchKey.split(" ") : []), [watchKey]);
  const server = useChats(ids);
  const seq = useRef(0);
  // One task's sends go one after the other (like WhatsApp): a text typed while a voice message or files still
  // upload reaches the service after them, so the chat's order is the order things were sent.
  const chains = useRef(new Map<string, Promise<unknown>>());
  const localRef = useRef(local);
  localRef.current = local;
  // When the last full load of each chat finished (App.tsx loadEvents, after every reconnect).
  const [synced, setSynced] = useState<Record<string, number>>({});

  // Drop what the service shows now: echoed messages, sent ones the service settled, events the service changed since,
  // old changes.
  const tidy = useCallback(() => {
    setLocal((all) => {
      let changed = false;
      const next: Record<string, LocalChat> = {};
      const now = Date.now();
      for (const [id, l] of Object.entries(all)) {
        const evs = chatOf(id) ?? [];
        const msgs = settle(l.msgs, evs, now, synced[id] ?? null, !isViewOnly()) as LocalMsg[];
        const patches = Object.fromEntries(
          Object.entries(l.patches).filter(([evId, p]) => {
            const ev = evs.find((e) => e.id === evId);
            return !!ev && JSON.stringify(ev) === p.base && now - p.at <= KEEP_MS;
          }),
        );
        if (msgs.length !== l.msgs.length || Object.keys(patches).length !== Object.keys(l.patches).length) changed = true;
        const n = { msgs, patches };
        if (!empty(n)) next[id] = n;
      }
      return changed ? next : all;
    });
  }, [synced]);
  useEffect(tidy, [server, tidy]);
  // Old changes and sent messages go also when no event comes.
  useEffect(() => {
    if (!Object.keys(local).length) return;
    const t = setTimeout(tidy, KEEP_MS + 100);
    return () => clearTimeout(t);
  }, [local, tidy]);
  // A reload with messages still not sent: their text goes back into the reply box.
  useEffect(() => {
    if (!keep) return;
    const away = () => {
      for (const [id, l] of Object.entries(localRef.current)) for (const m of l.msgs) if (m.state !== "sent" && m.ev.text.trim()) keep(id, m.ev.text);
    };
    window.addEventListener("pagehide", away);
    return () => window.removeEventListener("pagehide", away);
  }, [keep]);

  const events = useMemo(() => {
    if (!Object.keys(local).length) return server;
    const out = { ...server };
    for (const [id, l] of Object.entries(local)) {
      const evs = server[id];
      if (evs) out[id] = withLocal(evs, l);
    }
    return out;
  }, [server, local]);
  /** Any loaded chat with my changes on top (not only the watched ones), read at the moment of the call. */
  const eventsOf = useCallback((taskId: string): ChatEvent[] | undefined => {
    const evs = chatOf(taskId);
    const l = localRef.current[taskId];
    return evs && l ? withLocal(evs, l) : evs;
  }, []);

  /** Show a change to one event now, run the call in the background; a failed call takes it back and throws. */
  const patch = useCallback(async <T,>(taskId: string, evId: string, change: Record<string, unknown>, call: () => Promise<T>): Promise<T> => {
    if (isViewOnly()) throw new Error(VIEW_ONLY);
    const ev = chatOf(taskId)?.find((e) => e.id === evId);
    const mine = ++seq.current;
    if (ev)
      setLocal((all) => {
        const l = all[taskId] ?? { msgs: [], patches: {} };
        const before = l.patches[evId];
        // A second change to the same event before the service answered: both stay until the service's copy changes.
        const p: LocalPatch = { patch: { ...before?.patch, ...change }, base: before?.base ?? JSON.stringify(ev), at: Date.now(), seq: mine };
        return { ...all, [taskId]: { ...l, patches: { ...l.patches, [evId]: p } } };
      });
    try {
      return await call();
    } catch (e) {
      setLocal((all) => {
        const l = all[taskId];
        if (l?.patches[evId]?.seq !== mine) return all;
        const patches = { ...l.patches };
        delete patches[evId];
        return { ...all, [taskId]: { ...l, patches } };
      });
      throw e;
    }
  }, []);

  const setState = (taskId: string, id: string, state: SendState) =>
    setLocal((all) => {
      const l = all[taskId];
      if (!l?.msgs.some((m) => m.ev.id === id)) return all;
      return { ...all, [taskId]: { ...l, msgs: l.msgs.map((m) => (m.ev.id === id ? { ...m, state, at: Date.now() } : m)) } };
    });
  const drop = (taskId: string, id: string) =>
    setLocal((all) => {
      const l = all[taskId];
      if (!l) return all;
      return { ...all, [taskId]: { ...l, msgs: l.msgs.filter((m) => m.ev.id !== id) } };
    });
  // Still in the chat as mine: not yet replaced by the service's copy of it.
  const stillLocal = (taskId: string, id: string) => !!localRef.current[taskId]?.msgs.some((m) => m.ev.id === id);

  /** Run one try of a local message's call, in the task's order; settles its state. */
  const attempt = useCallback(async <T,>(taskId: string, id: string, call: (key: string) => Promise<T>, key: string): Promise<T> => {
    const run = afterPrevious(chains.current.get(taskId), () => call(key));
    chains.current.set(taskId, run);
    void run.then(
      () => chains.current.get(taskId) === run && chains.current.delete(taskId),
      () => chains.current.get(taskId) === run && chains.current.delete(taskId),
    );
    try {
      const r = await run;
      setState(taskId, id, "sent");
      return r;
    } catch (e) {
      // Its event came meanwhile (the answer got lost on the way back, a restart): it was sent.
      await new Promise((ok) => setTimeout(ok, 0));
      if (!stillLocal(taskId, id)) return undefined as T;
      if (isLost(e)) {
        setState(taskId, id, "failed");
        throw new KeptUnsent((e as Error).message);
      }
      drop(taskId, id);
      throw e;
    }
  }, []);

  /** Show the message (and the card as answered) now, send it in the background. A send that did not get through
   *  stays as "Not sent" (throws KeptUnsent); a refusal takes the message and the answer back and throws. */
  const send = useCallback(
    async <T,>(taskId: string, text: string, mode: "wait" | "continue", askId: string | undefined, call: (key: string) => Promise<T>, voice?: VoiceMeta): Promise<T> => {
      if (isViewOnly()) throw new Error(VIEW_ONLY);
      const id = `local-${++seq.current}`;
      const key = sendKey();
      const withAnswer = askId ? (k: string) => patch(taskId, askId, { answered: true }, () => call(k)) : call;
      const msg: LocalMsg = {
        ev: localMessage(id, text, mode, voice, isMultiplayer() ? myId() : null),
        seen: new Set((chatOf(taskId) ?? []).map((e) => e.id)),
        state: "sending",
        at: Date.now(),
        call: withAnswer,
        key,
      };
      setLocal((all) => {
        const l = all[taskId] ?? { msgs: [], patches: {} };
        return { ...all, [taskId]: { ...l, msgs: [...l.msgs, msg] } };
      });
      localRef.current = { ...localRef.current, [taskId]: { ...(localRef.current[taskId] ?? { msgs: [], patches: {} }), msgs: [...(localRef.current[taskId]?.msgs ?? []), msg] } };
      return attempt(taskId, id, withAnswer, key);
    },
    [patch, attempt],
  );

  /** Retry on a "Not sent" message: the same call again, with the same Idempotency-Key. */
  const retry = useCallback(
    async (taskId: string, id: string) => {
      if (isViewOnly()) throw new Error(VIEW_ONLY);
      const m = localRef.current[taskId]?.msgs.find((x) => x.ev.id === id);
      if (!m || m.state !== "failed") return;
      setState(taskId, id, "sending");
      await attempt(taskId, id, m.call, m.key);
    },
    [attempt],
  );

  /** Take a "Not sent" message out of the chat (Edit: its text goes back into the reply box). Returns its text. */
  const discard = useCallback((taskId: string, id: string): string | null => {
    const m = localRef.current[taskId]?.msgs.find((x) => x.ev.id === id);
    if (!m || m.state !== "failed") return null;
    drop(taskId, id);
    return m.ev.text;
  }, []);

  /** A task that went (its create failed): its messages go too. */
  const forget = useCallback((taskId: string) => setLocal((all) => (all[taskId] ? { ...all, [taskId]: { ...all[taskId], msgs: [] } } : all)), []);

  /** A full load of the task's chat finished (App.tsx): sent messages it does not show are settled. */
  const loaded = useCallback((taskId: string) => setSynced((s) => ({ ...s, [taskId]: Date.now() })), []);

  return { events, eventsOf, send, patch, retry, discard, loaded, forget };
}
