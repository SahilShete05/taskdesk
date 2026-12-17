// A Claude Code session behind the relay (deploy/taskdesk-relay.mjs), as the process the Agent SDK expects.
//
// On a shared server Claude Code runs in the task's unit under the relay, which holds its stdin and stdout; the service
// talks to it through an attach process (the run-as wrapper's `attach`, or the `start … --relay` that starts it). This
// file turns that attach process into the SDK's SpawnedProcess: it reads the relay's frames (stderr, the exit code,
// "gone"), counts the offset of the stdout lines the SDK got, keeps the control requests Claude Code is still waiting
// for, and can hold the stream and let go of the session without ending it (detach), so the service can restart
// and attach again (runner.ts: detachAll on SIGTERM, reattach in recover()).
import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import type { SpawnedProcess } from '@anthropic-ai/claude-agent-sdk';

/** Exit code of the attach process when the relay is gone or no longer has the offset. */
export const RELAY_GONE = 75;

/** What the session speaks on stdio: Claude Code's stream-json with control requests, JSON-RPC 2.0 (agy acp: requests
 *  of the agent wait for the client's answer), or plain lines that need no answer (codex exec --experimental-json). */
export type RelayProto = 'claude' | 'jsonrpc' | 'lines';

export type RelayChildOpts = {
  /** Default 'claude'. */
  proto?: RelayProto;
  /** Offset of the relay's stdout the attach started at (0 for a new session). */
  from: number;
  /** Lines to give the SDK first: control requests Claude Code still waits for (a reattach after a detach). */
  replay?: string[];
  /** Claude Code's answer to the first `initialize` (a reattach): the new SDK's own `initialize` is answered with it here
   *  and never reaches Claude Code, which would otherwise treat it as a reconnect and deny a hook that waits. */
  initResponse?: unknown;
  onStderr?: (d: string) => void;
  /** Ends the session for good (the unit): kill() outside a detach. */
  stopUnit: () => void;
};

/** A request Claude Code sent and the SDK has not answered yet (its line, as it came). */
type Pending = { id: string; line: string };

export class RelayChild extends EventEmitter implements SpawnedProcess {
  readonly stdin: Writable;
  readonly stdout = new PassThrough();
  /** Offset after the last stdout line the SDK was given. */
  offset: number;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  killed = false;
  /** The relay no longer has the session (or not this offset): the session cannot go on from here. */
  gone = false;
  /** Let go of the session without ending it (the service restarts). */
  detached = false;
  /** When the SDK last wrote to Claude Code (a detach waits until that went through). */
  lastWriteAt = 0;
  /** Claude Code's answer to `initialize` (kept for the next reattach). */
  initResponse: unknown;
  /** The user messages (by uuid) the SDK wrote to Claude Code through this attach. The SDK takes a message from its
   *  input before it writes it and may hold it (until Claude Code answers `initialize`): a detach must know which
   *  ones really went out. */
  private sentUsers = new Set<string>();
  private initId: string | null = null;
  private answerInit: boolean;
  private held: Buffer[] | null = null;
  private pending = new Map<string, Pending>();
  private rest = Buffer.alloc(0);
  private relayed: number | null = null;
  private atLineStart = true;
  private acked: number;
  private proc: ChildProcess;
  private opts: RelayChildOpts;
  private proto: RelayProto;

  constructor(proc: ChildProcess, opts: RelayChildOpts) {
    super();
    this.proc = proc;
    this.opts = opts;
    this.proto = opts.proto ?? 'claude';
    this.offset = opts.from;
    this.acked = opts.from;
    this.initResponse = opts.initResponse;
    this.answerInit = this.proto === 'claude' && opts.initResponse !== undefined;
    const self = this;
    this.stdin = new Writable({
      write(chunk: Buffer, _enc, cb) {
        self.lastWriteAt = Date.now();
        if (self.answerInit) chunk = self.takeInit(chunk);
        if (!chunk.length) return cb();
        self.watchOut(chunk);
        self.atLineStart = chunk.length > 0 ? chunk[chunk.length - 1] === 10 : self.atLineStart;
        if (!proc.stdin || proc.stdin.destroyed) return cb();
        proc.stdin.write(chunk, () => cb());
      },
      // The SDK closed Claude Code's stdin: the relay ends it (the attach's own end is only a detach).
      final(cb) {
        if (self.detached || !proc.stdin || proc.stdin.destroyed) return cb();
        proc.stdin.write(`${self.atLineStart ? '' : '\n'}\0eof\n`, () => {
          proc.stdin?.end();
          cb();
        });
      },
    });
    proc.stdin?.on('error', () => {});
    for (const l of opts.replay ?? []) this.deliver(Buffer.from(l.endsWith('\n') ? l : `${l}\n`), false);
    proc.stdout?.on('data', (d: Buffer) => this.read(d));
    proc.stderr?.on('data', (d: Buffer) => this.stderrOut(d.toString()));
    let errored = false;
    let exited = false;
    proc.on('error', (e) => {
      errored = true;
      this.emit('error', e);
    });
    proc.on('exit', () => {
      exited = true;
    });
    // Wait for 'close' so buffered stdout/stderr (final lines, '\0x', '\0g') drain before ending.
    proc.on('close', (code, signal) => {
      if (errored && !exited) return;
      if (this.detached) {
        // Held lines stay in the relay: the next attach starts at this.offset.
        this.exitCode = 0;
        return;
      }
      if (this.rest.length) this.read(Buffer.from('\n'));
      if (this.held) this.release();
      // The attach itself exited 75 (unit inactive or socket gone, no `\0g` frame): same "gone" as a dropped offset.
      if (this.relayed === null && code === RELAY_GONE) this.gone = true;
      this.exitCode = this.relayed ?? (this.gone ? RELAY_GONE : (code ?? null));
      this.signalCode = this.relayed !== null || this.gone ? null : signal;
      this.stdout.end();
      this.emit('exit', this.exitCode, this.signalCode);
    });
  }

  /** The relay's bytes: stdout lines go to the SDK (or wait while held), frames are read here. */
  private read(d: Buffer) {
    let data = this.rest.length ? Buffer.concat([this.rest, d]) : d;
    let at = 0;
    for (let nl = data.indexOf(10); nl >= 0; nl = data.indexOf(10, at)) {
      const line = data.subarray(at, nl + 1);
      at = nl + 1;
      if (line[0] === 0) this.frame(line.subarray(1, line.length - 1).toString());
      else if (this.held) {
        this.held.push(Buffer.from(line));
        if (this.waitsForAnswer(line)) this.flushHeld();
      } else this.deliver(line, true);
    }
    this.rest = Buffer.from(data.subarray(at));
  }

  private frame(f: string) {
    if (f.startsWith('e ')) {
      try {
        this.stderrOut(JSON.parse(f.slice(2)) as string);
      } catch {}
    } else if (f.startsWith('x ')) this.relayed = Number(f.slice(2)) || 0;
    else if (f === 'g') this.gone = true;
  }

  /** Stderr of the session (and of the attach): to onStderr and as a 'stderr' event (Acp reads it there). */
  private stderrOut(d: string) {
    this.opts.onStderr?.(d);
    this.emit('stderr', d);
  }

  /** One stdout line to the SDK. `counted`: it came from the relay (a replayed request already had its offset). */
  private deliver(line: Buffer, counted: boolean) {
    if (counted) this.offset += line.length;
    this.watchIn(line);
    this.stdout.write(line);
    // Frees the relay's copy of what the SDK has, now and then.
    // Plain lines (Codex) are read again from 0 after a restart (the service counts lines, not bytes): no acks there.
    if (counted && this.proto !== 'lines' && this.offset - this.acked > 1 << 20 && this.atLineStart && this.proc.stdin && !this.proc.stdin.destroyed) {
      this.acked = this.offset;
      this.proc.stdin.write(`\0k ${this.acked}\n`);
    }
  }

  /** Control requests of Claude Code (MCP calls of the in-process servers, hooks): open until the SDK answers. */
  private watchIn(line: Buffer) {
    if (this.proto === 'jsonrpc') return this.rpcIn(line);
    if (this.proto !== 'claude' || line.indexOf('"control_') < 0) return;
    try {
      const m = JSON.parse(line.toString()) as { type?: string; request_id?: string; response?: { subtype?: string; request_id?: string; response?: unknown } };
      if (m.type === 'control_response' && this.initId && m.response?.request_id === this.initId) {
        if (m.response.subtype === 'success') this.initResponse = m.response.response ?? {};
        this.initId = null;
      } else if (m.type === 'control_request' && m.request_id) this.pending.set(m.request_id, { id: m.request_id, line: line.toString() });
      else if (m.type === 'control_cancel_request' && m.request_id) this.pending.delete(m.request_id);
    } catch {}
  }
  /** A reattach: the SDK's `initialize` is answered here with the first one's answer (Claude Code already is set up). */
  private takeInit(chunk: Buffer): Buffer {
    if (chunk.indexOf('"initialize"') < 0 || chunk[chunk.length - 1] !== 10) return chunk;
    const keep: string[] = [];
    for (const l of chunk.toString().split('\n').slice(0, -1)) {
      let m: { type?: string; request_id?: string; request?: { subtype?: string } } | null = null;
      try {
        m = JSON.parse(l);
      } catch {}
      if (this.answerInit && m?.type === 'control_request' && m.request?.subtype === 'initialize' && m.request_id) {
        this.answerInit = false;
        const res = { type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: this.initResponse } };
        setImmediate(() => this.stdout.write(`${JSON.stringify(res)}\n`));
      } else keep.push(`${l}\n`);
    }
    return Buffer.from(keep.join(''));
  }

  /** JSON-RPC: a request of the agent (method and id) is open until the client writes a response with its id. */
  private rpcIn(line: Buffer) {
    if (line.indexOf('"method"') < 0) return;
    try {
      const m = JSON.parse(line.toString()) as { id?: unknown; method?: unknown };
      if (typeof m.method === 'string' && m.id !== undefined && m.id !== null) this.pending.set(JSON.stringify(m.id), { id: JSON.stringify(m.id), line: line.toString() });
    } catch {}
  }
  private rpcOut(chunk: Buffer) {
    for (const l of chunk.toString().split('\n')) {
      if (!l.includes('"id"')) continue;
      try {
        const m = JSON.parse(l) as { id?: unknown; method?: unknown };
        if (m.method === undefined && m.id !== undefined && m.id !== null) this.pending.delete(JSON.stringify(m.id));
      } catch {}
    }
  }

  private watchOut(chunk: Buffer) {
    if (this.proto === 'jsonrpc') {
      if (this.pending.size) this.rpcOut(chunk);
      return;
    }
    if (this.proto !== 'claude') return;
    if (chunk.indexOf('"user"') >= 0) {
      for (const l of chunk.toString().split('\n')) {
        if (!l.includes('"user"')) continue;
        try {
          const m = JSON.parse(l) as { type?: string; uuid?: unknown };
          if (m.type === 'user' && typeof m.uuid === 'string') this.sentUsers.add(m.uuid);
        } catch {}
      }
    }
    if (this.initId === null && this.initResponse === undefined && chunk.indexOf('"initialize"') >= 0) {
      for (const l of chunk.toString().split('\n')) {
        try {
          const m = JSON.parse(l) as { type?: string; request_id?: string; request?: { subtype?: string } };
          if (m.type === 'control_request' && m.request?.subtype === 'initialize' && m.request_id) this.initId = m.request_id;
        } catch {}
      }
    }
    if (!this.pending.size || chunk.indexOf('control_response') < 0) return;
    for (const l of chunk.toString().split('\n')) {
      if (!l.includes('control_response')) continue;
      try {
        const m = JSON.parse(l) as { type?: string; response?: { request_id?: string } };
        if (m.type === 'control_response' && m.response?.request_id) this.pending.delete(m.response.request_id);
      } catch {}
    }
  }

  /** The SDK wrote this user message to Claude Code (through this attach). Other engines (Codex, agy) send no such
   *  lines: for them every message counts as given, as before. */
  gaveUser(uuid: string): boolean {
    return this.proto !== 'claude' || this.sentUsers.has(uuid);
  }

  /** Requests the SDK has not answered yet. */
  openRequests(): string[] {
    return [...this.pending.values()].map((p) => p.line);
  }

  /** Stops giving the SDK new lines (they wait, here and in the relay). */
  hold() {
    this.held ??= [];
  }
  /**
   * A held line the SDK must see before the detach ends: a control request (a hook, an MCP call of an in-process server)
   * or the answer to `initialize`. Held, a hook call waited through the whole restart and Claude Code gave up on it
   * after 30 s (it then drops the person's message), and a missing init answer let the next attach send Claude Code a
   * second `initialize`, which denies a hook that waits. Not after the detach: the snapshot already has the offset.
   */
  private waitsForAnswer(line: Buffer): boolean {
    if (this.detached || this.proto !== 'claude' || line.indexOf('"control_') < 0) return false;
    if (line.indexOf('"control_request"') >= 0) return true;
    return this.initId !== null && line.indexOf(this.initId) >= 0;
  }
  /** Gives the held lines so far to the SDK (in order, so the offset stays right) and keeps holding the next ones. */
  private flushHeld() {
    const held = this.held ?? [];
    this.held = [];
    for (const l of held) this.deliver(l, true);
  }

  /** Gives the held lines to the SDK and goes on. */
  release() {
    const held = this.held ?? [];
    this.held = null;
    for (const l of held) this.deliver(l, true);
  }

  /** Lets go of the session: the attach ends, Claude Code goes on in the relay. Call after hold(). */
  detach() {
    this.detached = true;
    this.proc.kill('SIGTERM');
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    if (this.detached) return true;
    // After SIGTERM the Claude SDK can send SIGKILL five seconds later (exitCode stays null
    // on a signal). The next provider may already be running under the same unit name.
    if (this.exitCode !== null || this.signalCode !== null) return false;
    this.killed = true;
    this.opts.stopUnit();
    this.proc.kill(signal);
    return true;
  }
}
