// What of a task may leave the service. A stored task also holds state only the service itself uses, and some of it is
// secret: `relay` (a session that outlived a restart, runner.ts `detach`) keeps the task's /mcp token, with which
// anyone could act as that task's agent. Every answer and live message that can carry a task goes through `toWire`
// (routes/router.ts json*, the phone listener's json, the WebSocket in index.ts), so no path sends these fields,
// whatever route or message a later change adds. The runner keeps them in the store as before. Tested in
// publictask.test.ts, which also fails when a new token-like field appears on Task without being listed here.

/** Task fields only the service reads. Never in an API answer, a live message or an agent's `api` result. */
export const INTERNAL_TASK_FIELDS = ['relay', 'judgingStop'] as const;

/** A stored task or a copy of one (a list row, a live message's task): an object with the fields every task has. */
function isTaskLike(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return typeof o.id === 'string' && typeof o.cwd === 'string' && typeof o.status === 'string' && 'sessionId' in o;
}

/** The task as clients see it: without INTERNAL_TASK_FIELDS. The same object when it has none of them. */
export function publicTask<T>(t: T): T {
  if (!isTaskLike(t) || !INTERNAL_TASK_FIELDS.some((k) => k in t)) return t;
  const out: Record<string, unknown> = { ...t };
  for (const k of INTERNAL_TASK_FIELDS) delete out[k];
  return out as T;
}

/** JSON.stringify's replacer: every task anywhere in the body, at any depth, goes out as `publicTask`. Half an emoji
 *  (a saved text cut through one) goes out as U+FFFD: the iPhone's JSONDecoder refuses a whole answer that holds one. */
export function wireReplacer(_key: string, value: unknown): unknown {
  return typeof value === 'string' ? value.toWellFormed() : publicTask(value);
}

/** JSON text of a body that leaves the service. */
export const toWire = (body: unknown): string => JSON.stringify(body, wireReplacer);
