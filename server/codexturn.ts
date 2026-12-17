// One Codex turn over Codex's app-server (`codex app-server --listen stdio://`, JSON-RPC v2 on stdin/stdout) instead
// of `codex exec` through @openai/codex-sdk. The gain: the agent's text arrives word by word
// (`item/agentMessage/delta`) and a reasoning item is seen while it runs, like Claude Code's stream; each agent message
// also carries its native phase (commentary / final_answer).
//
// The seam is small on purpose: `appServerThread` returns an object with the SDK Thread's `runStreamed`, and its events
// are the SDK's ThreadEvents (item.started / item.completed with the SDK's item types), so runner.ts maps them as
// before (handleCodexEvent). Two optional events come on top: `agent_message.delta` and `reasoning.delta`.
// `AppServerMapper` is pure (one JSON-RPC message in, events out): the live turn uses it, and so does the reattach
// after a restart, which reads the relay's lines again from the start (runner.ts codexReattach).
//
// The process is the one the SDK would start (codexas.ts on a shared server, codexlocal.ts with Taskdesk's hooks,
// codexlaunch.ts on another place, else the CLI), started by the caller (`spawn`). The turn's config goes in
// `thread/start` / `thread/resume` as JSON (not as `--config` arguments that every local user can read).
// Before `turn/start` is accepted nothing happened yet: a process that does not start, does not answer `initialize`,
// is older than APP_SERVER_MIN or does not know the method throws `AppServerUnavailable`, and runner.ts runs the turn
// through the SDK instead. Tests: codexturn.test.ts (recorded sessions in fixtures/codex-appserver/).
import type { ChildProcess } from 'node:child_process';
import readline from 'node:readline';
import type { ThreadEvent, ThreadItem } from '@openai/codex-sdk';
import { sessionHookTrust } from './codexhooks.ts';

/** The agent's text as it is written (one piece of an `agent_message` item). */
export type AgentTextDelta = { type: 'agent_message.delta'; item_id: string; delta: string };
/** A piece of a reasoning item's summary (or raw reasoning) while it runs. */
export type ReasoningDelta = { type: 'reasoning.delta'; item_id: string; delta: string };
/** A user message item started by Codex app-server (exact ack that a `turn/steer` input entered the turn). */
export type UserMessageStarted = { type: 'user_message.started'; id: string };
/** What a Codex turn yields: the SDK's events, plus the live pieces only the app-server sends. */
export type CodexTurnEvent = ThreadEvent | AgentTextDelta | ReasoningDelta | UserMessageStarted;

/** Which way runner.ts runs a Codex turn: the app-server (default) or `codex exec` through the SDK. */
export type CodexTransport = 'appserver' | 'sdk';
export const codexTransport = (env: NodeJS.ProcessEnv = process.env): CodexTransport => (env.TASKDESK_CODEX_TRANSPORT === 'sdk' ? 'sdk' : 'appserver');

/** The oldest Codex whose app-server Taskdesk tried (protocol v2 with item deltas, `optOutNotificationMethods`). */
export const APP_SERVER_MIN = [0, 174, 0] as const;

/** The CLI's version from its `initialize` answer (`userAgent`: "<client>/0.177.1 (…)"); null when it names none. */
export function appServerVersion(userAgent: unknown): [number, number, number] | null {
  const m = typeof userAgent === 'string' ? /\/(\d+)\.(\d+)\.(\d+)/.exec(userAgent) : null;
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function versionAtLeast(v: readonly number[], min: readonly number[]): boolean {
  for (let i = 0; i < 3; i++) if ((v[i] ?? 0) !== (min[i] ?? 0)) return (v[i] ?? 0) > (min[i] ?? 0);
  return true;
}

/** Notifications a turn never reads: left out at the source, so the relay (64 MB of output kept per session) and the
 *  service do not carry them (command output arrives whole in the item's completion, as with exec). */
export const OPT_OUT = [
  'item/commandExecution/outputDelta',
  'item/commandExecution/terminalInteraction',
  'item/fileChange/outputDelta',
  'item/fileChange/patchUpdated',
  'command/exec/outputDelta',
  'process/outputDelta',
  'turn/diff/updated',
  'item/plan/delta',
  'item/mcpToolCall/progress',
  'rawResponseItem/completed',
  'rawResponse/completed',
  'thread/tokenUsage/updated',
  'account/rateLimits/updated',
  'account/updated',
  'mcpServer/startupStatus/updated',
  'remoteControl/status/changed',
  'skills/changed',
  'app/list/updated',
  'fs/changed',
  'thread/status/changed',
  'thread/sample/textDelta',
];

/** Nothing ran: the app-server is missing, too old or refused the protocol. The caller runs the turn another way. */
export class AppServerUnavailable extends Error {}

type Rpc = { id?: number | string; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: { code?: number; message?: string } };
type Item = Record<string, unknown> & { type?: string; id?: string };

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** One app-server item as the SDK's item (the shapes runner.ts reads), or null for a kind the chat does not show. The
 *  agent message keeps its `phase`, a file change each change's `diff` (extra fields; the SDK's type has neither). */
export function sdkItem(item: Item): ThreadItem | null {
  const id = str(item.id);
  const status = (s: unknown) => (s === 'inProgress' ? 'in_progress' : s === 'completed' ? 'completed' : 'failed');
  switch (item.type) {
    case 'agentMessage':
      return { id, type: 'agent_message', text: str(item.text), ...(item.phase ? { phase: item.phase } : {}) } as ThreadItem;
    case 'reasoning': {
      const parts = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && !!s.trim()) : []);
      const summary = parts(item.summary);
      return { id, type: 'reasoning', text: (summary.length ? summary : parts(item.content)).join('\n\n') };
    }
    case 'commandExecution': {
      const s = item.status;
      return {
        id,
        type: 'command_execution',
        command: str(item.command),
        aggregated_output: str(item.aggregatedOutput),
        ...(typeof item.exitCode === 'number' ? { exit_code: item.exitCode } : {}),
        // A declined command did not run: failed, as exec says.
        status: s === 'inProgress' ? 'in_progress' : s === 'completed' ? 'completed' : 'failed',
      };
    }
    case 'fileChange': {
      const changes = (Array.isArray(item.changes) ? item.changes : []) as { path?: unknown; kind?: { type?: unknown }; diff?: unknown }[];
      return {
        id,
        type: 'file_change',
        changes: changes.map((c) => ({ path: str(c.path), kind: c.kind?.type === 'add' ? 'add' : c.kind?.type === 'delete' ? 'delete' : 'update', ...(typeof c.diff === 'string' ? { diff: c.diff } : {}) })),
        status: item.status === 'completed' || item.status === 'inProgress' ? 'completed' : 'failed',
      } as ThreadItem;
    }
    case 'mcpToolCall': {
      const result = item.result as { content?: unknown; structuredContent?: unknown; _meta?: unknown } | null | undefined;
      const error = item.error as { message?: unknown } | null | undefined;
      return {
        id,
        type: 'mcp_tool_call',
        server: str(item.server),
        tool: str(item.tool),
        arguments: item.arguments,
        ...(result ? { result: { content: (Array.isArray(result.content) ? result.content : []) as never, structured_content: result.structuredContent ?? null, ...(result._meta != null ? { _meta: result._meta } : {}) } } : {}),
        ...(error ? { error: { message: str(error.message) } } : {}),
        status: status(item.status),
      };
    }
    case 'webSearch': {
      const action = item.action as { type?: string; query?: unknown; queries?: unknown; url?: unknown } | null | undefined;
      const query = str(item.query) || str(action?.query) || (Array.isArray(action?.queries) ? action.queries.filter((q) => typeof q === 'string').join(', ') : '') || str(action?.url);
      return { id, type: 'web_search', query };
    }
    default:
      return null;
  }
}

/**
 * The app-server's messages of one turn as the SDK's events (pure, one message at a time). It follows the first thread a
 * `thread/start` or `thread/resume` answer names and that thread's first turn; other threads (a subagent's) and turns
 * are left out. The plan (`turn/plan/updated`) becomes exec's `todo_list` item; a retry notice (`error` with
 * `willRetry`) shows nothing, as exec showed nothing either; the turn's end: `turn.completed`, or `turn.failed` with its
 * reason.
 */
export class AppServerMapper {
  threadId: string | null = null;
  turnId: string | null = null;
  /** The turn's end came: its status (completed | interrupted | failed). */
  ended: string | null = null;
  private plan: string | null = null;
  private planItems: { text: string; completed: boolean }[] = [];

  /** Reset turn-scoped state while keeping `threadId` so the same app-server process can run another queued turn. */
  resetTurn() {
    this.turnId = null;
    this.ended = null;
    this.plan = null;
    this.planItems = [];
  }

  feed(m: Rpc): CodexTurnEvent[] {
    if (m.method === undefined) {
      // A response (to thread/start, thread/resume or turn/start): the ids the turn works with.
      const thread = (m.result?.thread as { id?: unknown } | undefined)?.id;
      if (typeof thread === 'string' && !this.threadId) {
        this.threadId = thread;
        return [{ type: 'thread.started', thread_id: thread }];
      }
      const turn = (m.result?.turn as { id?: unknown } | undefined)?.id;
      if (typeof turn === 'string') {
        if (this.ended === 'completed' && turn !== this.turnId) this.resetTurn();
        if (!this.turnId) this.turnId = turn;
      }
      return [];
    }
    const p = m.params ?? {};
    if (this.threadId && typeof p.threadId === 'string' && p.threadId !== this.threadId) return [];
    if (this.ended) {
      // Replay of a multi-turn app-server process: a subsequent turn on the same thread starts after the prior completed.
      if (m.method === 'turn/started' && this.ended === 'completed') {
        const id = (p.turn as { id?: unknown } | undefined)?.id;
        if (typeof id === 'string' && id !== this.turnId) {
          this.resetTurn();
          this.turnId = id;
          return [{ type: 'turn.started' }];
        }
      }
      return [];
    }
    const ofTurn = () => !this.turnId || typeof p.turnId !== 'string' || p.turnId === this.turnId;
    switch (m.method) {
      case 'turn/started': {
        const id = (p.turn as { id?: unknown } | undefined)?.id;
        if (typeof id === 'string') {
          if (this.turnId && id !== this.turnId) return [];
          this.turnId = id;
        }
        return [{ type: 'turn.started' }];
      }
      case 'item/started':
      case 'item/completed': {
        if (!ofTurn()) return [];
        const raw = (p.item ?? {}) as Item;
        if (m.method === 'item/started' && raw.type === 'userMessage') {
          return [{ type: 'user_message.started', id: str(raw.id) }];
        }
        const item = sdkItem(raw);
        if (!item) return [];
        return [{ type: m.method === 'item/started' ? 'item.started' : 'item.completed', item }];
      }
      case 'item/agentMessage/delta':
        return ofTurn() && typeof p.delta === 'string' && p.delta ? [{ type: 'agent_message.delta', item_id: str(p.itemId), delta: p.delta }] : [];
      case 'item/reasoning/summaryTextDelta':
      case 'item/reasoning/textDelta':
        return ofTurn() && typeof p.delta === 'string' && p.delta ? [{ type: 'reasoning.delta', item_id: str(p.itemId), delta: p.delta }] : [];
      case 'turn/plan/updated': {
        if (!ofTurn()) return [];
        const steps = (Array.isArray(p.plan) ? p.plan : []) as { step?: unknown; status?: unknown }[];
        this.planItems = steps.map((s) => ({ text: str(s.step), completed: s.status === 'completed' }));
        const first = !this.plan;
        this.plan ??= `plan-${this.turnId ?? 'turn'}`;
        return [{ type: first ? 'item.started' : 'item.updated', item: { id: this.plan, type: 'todo_list', items: this.planItems } }];
      }
      case 'error': {
        if (!ofTurn() || p.willRetry === true) return [];
        const e = (p.error ?? {}) as { message?: unknown };
        return [{ type: 'error', message: str(e.message) || 'Codex reported an error.' }];
      }
      case 'turn/completed': {
        const turn = (p.turn ?? {}) as { id?: unknown; status?: unknown; error?: { message?: unknown } | null };
        if (this.turnId && typeof turn.id === 'string' && turn.id !== this.turnId) return [];
        this.ended = str(turn.status) || 'completed';
        const out: CodexTurnEvent[] = this.plan ? [{ type: 'item.completed', item: { id: this.plan, type: 'todo_list', items: this.planItems } }] : [];
        if (this.ended === 'failed') out.push({ type: 'turn.failed', error: { message: str(turn.error?.message) || 'Codex could not finish the turn.' } });
        else if (this.ended === 'completed') out.push({ type: 'turn.completed', usage: { input_tokens: 0, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0 } });
        return out;
      }
      default:
        return [];
    }
  }
}

/** The hooks of a `hooks/list` answer, every folder's. */
function hookEntries(result: Record<string, unknown> | undefined): { key?: string; currentHash?: string; trustStatus?: string }[] {
  const data = Array.isArray(result?.data) ? (result.data as { hooks?: unknown }[]) : [];
  return data.flatMap((d) => (Array.isArray(d.hooks) ? (d.hooks as { key?: string; currentHash?: string; trustStatus?: string }[]) : []));
}

/** The answer to a request the app-server sends (an approval, an MCP form, a token refresh): Taskdesk runs Codex with
 *  approval `never` and full access, so none should come; any that does is refused, never left waiting. */
export function serverRequestAnswer(m: Rpc): Rpc | null {
  if (m.method === undefined || m.id === undefined) return null;
  return { id: m.id, error: { code: -32601, message: `Taskdesk does not answer ${m.method} here.` } };
}

export type CodexSteerResult =
  | { ok: true; turnId: string }
  | { ok: false; code?: number; message: string; permanent?: boolean };

/** True when a `turn/steer` error means steering cannot work for this turn (method missing or non-steerable turn). */
export function isPermanentCodexSteerError(code: number | undefined, message: string): boolean {
  return code === -32601 || /ActiveTurnNotSteerable|not steerable|method not found|unknown method/i.test(message);
}

export type AppServerTurnOptions = {
  /** The thread to resume (the task's session), else a new one. */
  threadId?: string | null;
  model?: string;
  cwd: string;
  /** The turn's config (the same keys the SDK put into `--config`: MCP servers, hooks, instructions, …). */
  config: Record<string, unknown>;
  /** How long `initialize` may take (the run-as wrapper, a place over SSH). */
  startMs?: number;
  /** Called once a turn has accepted `turn/start` (including subsequent turns reused on the same process). */
  onTurnReady?: (turnId: string | null) => void;
  /** Called after a turn completes cleanly: return `{ input }` to run the next queued turn on the same live process. */
  nextTurn?: () => Promise<{ input: string } | null>;
};

/** The Codex CLI's process for one turn (or consecutive queued turns on the same thread), started with `app-server --listen stdio://`. */
export type AppServerSpawn = () => ChildProcess;

type AppServerState = {
  lines: number;
  started: boolean;
  steer: (text: string, clientUserMessageId?: string) => Promise<CodexSteerResult>;
};

/**
 * One turn (or consecutive queued turns) on Codex's app-server, shaped like the SDK's Thread: `runStreamed(input, {signal})`
 * gives the turn's events, and `steer(text)` injects a mid-turn follow-up via `turn/steer` with `expectedTurnId`.
 * The process ends once no queued follow-up remains: its stdin closes after `turn/completed` (Codex lets go of the
 * thread's writer lock only when the process is gone). A stop sends `turn/interrupt` and ends the process once the
 * turn says it ended (or after a few seconds). `lines` counts the process's output lines handled so far.
 */
export function appServerThread(spawnChild: AppServerSpawn, opts: AppServerTurnOptions) {
  const noTurn = async (): Promise<CodexSteerResult> => ({ ok: false, message: 'No active turn' });
  const state: AppServerState = { lines: 0, started: false, steer: noTurn };
  return {
    get lines() {
      return state.lines;
    },
    /** turn/start was accepted: from here on a failure is the turn's, not a reason to run it another way. */
    get started() {
      return state.started;
    },
    steer(text: string, clientUserMessageId?: string): Promise<CodexSteerResult> {
      return state.steer(text, clientUserMessageId);
    },
    async runStreamed(input: string, o: { signal?: AbortSignal } = {}) {
      return { events: run(spawnChild, opts, input, o.signal, state) };
    },
  };
}

const INTERRUPT_GRACE_MS = 1500;
const EXIT_GRACE_MS = 1000;

async function* run(spawnChild: AppServerSpawn, opts: AppServerTurnOptions, input: string, signal: AbortSignal | undefined, state: AppServerState): AsyncGenerator<CodexTurnEvent> {
  let child: ChildProcess;
  try {
    child = spawnChild();
  } catch (e) {
    throw new AppServerUnavailable(`Codex app-server did not start: ${(e as Error).message}`);
  }
  const { stdin, stdout } = child;
  if (!stdin || !stdout) {
    child.kill();
    throw new AppServerUnavailable('Codex app-server has no stdio');
  }
  let stderr = '';
  child.stderr?.on('data', (d: Buffer | string) => (stderr = (stderr + d).slice(-4000)));
  stdin.on('error', () => {});
  let spawnError: Error | null = null;
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once('exit', (code, sig) => resolve({ code, signal: sig }));
    child.once('error', (e) => {
      spawnError = e;
      resolve({ code: null, signal: null });
    });
  });
  let exit: { code: number | null; signal: NodeJS.Signals | null } | null = null;
  void exited.then((x) => (exit = x));

  // Messages in, in order, each with its line number (`state.lines` follows the handled ones); `wake` resumes the
  // reader below.
  const queue: { n: number; m: Rpc }[] = [];
  let read = 0;
  let closed = false;
  let wake: (() => void) | null = null;
  const poke = () => {
    const w = wake;
    wake = null;
    w?.();
  };
  const lines = readline.createInterface({ input: stdout, crlfDelay: Infinity });
  lines.on('line', (line) => {
    const n = ++read;
    const t = line.trim();
    if (!t.startsWith('{')) return;
    try {
      queue.push({ n, m: JSON.parse(t) as Rpc });
    } catch {
      return;
    }
    poke();
  });
  lines.on('close', () => {
    closed = true;
    poke();
  });
  void exited.then(() => {
    // stdout may close after the exit; a missing process (spawn error) never closes it.
    setTimeout(() => {
      closed = true;
      poke();
    }, 200);
  });

  let nextId = 0;
  const pending = new Map<number, (m: Rpc) => void>();
  const write = (m: Rpc | { method: string; params?: unknown }) => {
    if (!stdin.destroyed && stdin.writable) stdin.write(`${JSON.stringify(m)}\n`);
  };
  const request = (method: string, params: unknown) => {
    const id = ++nextId;
    write({ id, method, params } as Rpc);
    return id;
  };
  const mapper = new AppServerMapper();

  let last = 0;
  /** The next message; 'end' once the output ended, 'timeout' after `ms`, 'abort' on a stop before the turn started. */
  const next = async (ms?: number): Promise<Rpc | 'end' | 'timeout' | 'abort'> => {
    // The message handed out before this one is handled now (its events went out).
    if (last) state.lines = last;
    for (;;) {
      if (queue.length) {
        const q = queue.shift()!;
        last = q.n;
        return q.m;
      }
      if (closed) return 'end';
      if (signal?.aborted && !state.started) return 'abort';
      let timer: NodeJS.Timeout | undefined;
      const timedOut = await new Promise<boolean>((resolve) => {
        wake = () => resolve(false);
        if (ms !== undefined) timer = setTimeout(() => resolve(true), ms);
      });
      clearTimeout(timer);
      if (timedOut) return 'timeout';
    }
  };
  const failText = (code?: number) => {
    const x = exit as { code: number | null; signal: NodeJS.Signals | null } | null;
    return x?.signal && code === undefined ? `Codex Exec exited with signal ${x.signal}: ${stderr}` : `Codex Exec exited with code ${code ?? x?.code ?? 1}: ${stderr}`;
  };
  const stop = async (hard: boolean) => {
    lines.close();
    if (!hard) stdin.end();
    if (exit) return;
    const kill = setTimeout(() => child.kill('SIGTERM'), hard ? 0 : EXIT_GRACE_MS);
    const cap = new Promise((r) => setTimeout(r, EXIT_GRACE_MS + 2000));
    await Promise.race([exited, cap]);
    clearTimeout(kill);
  };

  const flushPending = (message: string) => {
    for (const fn of pending.values()) fn({ error: { message } });
    pending.clear();
  };

  /** Waits for the answer to request `id`, mapping (and handing back) what comes meanwhile. */
  const answer = async function* (id: number, ms: number, before: string): AsyncGenerator<CodexTurnEvent, Rpc> {
    const deadline = Date.now() + ms;
    for (;;) {
      const m = await next(Math.max(1, deadline - Date.now()));
      if (m === 'abort') throw new Error('aborted');
      if (m === 'timeout') throw new AppServerUnavailable(`Codex app-server did not answer ${before} in time`);
      if (m === 'end') throw new AppServerUnavailable(spawnError ? `Codex app-server did not start: ${(spawnError as Error).message}` : `Codex app-server ended before ${before}: ${stderr.trim().slice(-500)}`);
      const reply = serverRequestAnswer(m);
      if (reply) {
        write(reply);
        continue;
      }
      if (m.method === undefined && m.id === id) return m;
      if (m.method === undefined && typeof m.id === 'number' && pending.has(m.id)) {
        const fn = pending.get(m.id)!;
        pending.delete(m.id);
        fn(m);
        continue;
      }
      yield* mapper.feed(m);
    }
  };

  let interrupted = false;
  const onAbort = () => {
    if (!interrupted && state.started && mapper.threadId && mapper.turnId) {
      interrupted = true;
      request('turn/interrupt', { threadId: mapper.threadId, turnId: mapper.turnId });
    }
    poke();
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    if (signal?.aborted) throw new Error('aborted');
    const init = yield* answer(request('initialize', {
      clientInfo: { name: 'taskdesk', title: 'Taskdesk', version: '1' },
      capabilities: { experimentalApi: false, requestAttestation: false, optOutNotificationMethods: OPT_OUT },
    }), opts.startMs ?? 60_000, 'initialize');
    if (init.error) throw new AppServerUnavailable(`Codex app-server refused initialize: ${init.error.message ?? ''}`);
    const version = appServerVersion(init.result?.userAgent);
    if (!version || !versionAtLeast(version, APP_SERVER_MIN)) throw new AppServerUnavailable(`Codex ${version?.join('.') ?? '(unknown version)'} is older than ${APP_SERVER_MIN.join('.')}`);
    write({ method: 'initialized' });
    // Hooks (codexhooks.ts): the app-server runs only trusted ones and has no flag that trusts them all, as exec has.
    // Taskdesk's own (the turn's config) are trusted by their hash; so are those of the person and the repository that
    // Codex lists for the folder, as exec's flag trusted them.
    const hooks = opts.config.hooks && typeof opts.config.hooks === 'object' ? (opts.config.hooks as Parameters<typeof sessionHookTrust>[0]) : null;
    const own = hooks ? sessionHookTrust(hooks) : [];
    let config = opts.config;
    if (hooks) {
      const listed = yield* answer(request('hooks/list', { cwds: [opts.cwd] }), 60_000, 'hooks/list');
      if (listed.error) throw new AppServerUnavailable(`Codex app-server cannot list hooks: ${listed.error.message ?? ''}`);
      const trust: Record<string, { trusted_hash: string }> = {};
      for (const h of hookEntries(listed.result)) if (h.trustStatus !== 'trusted' && h.trustStatus !== 'managed' && h.key && h.currentHash) trust[h.key] = { trusted_hash: h.currentHash };
      for (const h of own) trust[h.key] = { trusted_hash: h.hash };
      config = { ...opts.config, hooks: { ...hooks, state: trust } };
    }
    const thread = {
      ...(opts.model ? { model: opts.model } : {}),
      cwd: opts.cwd,
      approvalPolicy: 'never',
      sandbox: 'danger-full-access',
      config,
    };
    const resumed = !!opts.threadId;
    const t = yield* answer(resumed ? request('thread/resume', { threadId: opts.threadId, ...thread, excludeTurns: true }) : request('thread/start', thread), 120_000, resumed ? 'thread/resume' : 'thread/start');
    if (t.error) {
      // An older app-server without the method: run the turn another way. Any other refusal is the turn's failure
      // (exec fails the same way, e.g. a thread whose history is gone).
      if (t.error.code === -32601) throw new AppServerUnavailable(`Codex app-server has no ${resumed ? 'thread/resume' : 'thread/start'}`);
      throw new Error(t.error.message || 'Codex could not open the thread.');
    }
    yield* mapper.feed(t);
    if (own.length) {
      // Taskdesk's hooks check a Bot's level: a turn without them would run unchecked. The thread must list each one as
      // trusted, else the turn runs through exec (its flag trusts them).
      const listed = yield* answer(request('hooks/list', { threadId: mapper.threadId }), 60_000, 'hooks/list');
      const trusted = new Set(hookEntries(listed.result).filter((h) => h.trustStatus === 'trusted').map((h) => h.key));
      const missing = own.filter((h) => !trusted.has(h.key));
      if (listed.error || missing.length) throw new AppServerUnavailable(`Codex app-server did not trust Taskdesk's hooks (${listed.error?.message ?? missing.map((h) => h.key).join(', ')})`);
    }
    let currentInput: string | null = input;
    let firstTurn = true;
    state.steer = (text: string, clientUserMessageId?: string) => {
      if (!state.started || interrupted || mapper.ended || !mapper.threadId || !mapper.turnId || closed) {
        return Promise.resolve({ ok: false, message: 'No active turn' });
      }
      const id = request('turn/steer', {
        threadId: mapper.threadId,
        expectedTurnId: mapper.turnId,
        ...(clientUserMessageId ? { clientUserMessageId } : {}),
        input: [{ type: 'text', text, text_elements: [] }],
      });
      return new Promise<CodexSteerResult>((resolve) => {
        pending.set(id, (res) => {
          if (res.error) {
            const msg = res.error.message || 'Codex declined turn/steer.';
            resolve({ ok: false, code: res.error.code, message: msg, permanent: isPermanentCodexSteerError(res.error.code, msg) });
          } else {
            resolve({ ok: true, turnId: str(res.result?.turnId) || mapper.turnId! });
          }
        });
      });
    };

    while (currentInput !== null) {
      if (!firstTurn) mapper.resetTurn();
      const turn = yield* answer(request('turn/start', { threadId: mapper.threadId, input: [{ type: 'text', text: currentInput, text_elements: [] }] }), 120_000, 'turn/start');
      if (turn.error) {
        if (firstTurn && turn.error.code === -32601) throw new AppServerUnavailable('Codex app-server has no turn/start');
        throw new Error(turn.error.message || 'Codex could not start the turn.');
      }
      state.started = true;
      firstTurn = false;
      yield* mapper.feed(turn);
      opts.onTurnReady?.(mapper.turnId);
      if (signal?.aborted) onAbort();
      let stopAt = 0;
      while (!mapper.ended) {
        const m = await next(interrupted ? Math.max(1, (stopAt ||= Date.now() + INTERRUPT_GRACE_MS) - Date.now()) : undefined);
        if (m === 'timeout' || m === 'abort') break; // a stop the app-server did not finish in time
        if (m === 'end') {
          if (interrupted) break;
          await Promise.race([exited, new Promise((r) => setTimeout(r, 1000))]);
          throw new Error(failText());
        }
        const reply = serverRequestAnswer(m);
        if (reply) {
          write(reply);
          continue;
        }
        if (m.method === undefined && typeof m.id === 'number' && pending.has(m.id)) {
          const fn = pending.get(m.id)!;
          pending.delete(m.id);
          fn(m);
          continue;
        }
        for (const e of mapper.feed(m)) yield e;
      }
      flushPending('Turn ended before steer completed.');
      if (interrupted || signal?.aborted) {
        await stop(true);
        throw new Error('aborted');
      }
      if (mapper.ended !== 'completed') break;
      const followUp = await opts.nextTurn?.();
      currentInput = followUp ? followUp.input : null;
    }
    await stop(false);
    // exec exits 1 after a failed turn; its caller reads the reason from the events (runner.ts codexExitFailure).
    if (mapper.ended === 'failed') throw new Error(failText(1));
  } finally {
    state.steer = async () => ({ ok: false, message: 'No active turn' });
    flushPending('Codex app-server ended before steer completed.');
    signal?.removeEventListener('abort', onAbort);
    if (!exit && !closed) await stop(true);
  }
}
