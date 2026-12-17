// Google Antigravity engine: the Antigravity CLI (`agy`) as a task's agent, driven over the Agent Client Protocol
// (`agy acp`, JSON-RPC 2.0 on stdio, one line per message). One `agy acp` per turn; the conversation lives in agy's own
// store and is resumed by its session id (`session/resume`), like Codex threads. Sign-in is agy's own (a Google account
// with its Gemini plan, kept in the person's ~/.gemini), so on a shared server every turn runs as the task's owner
// through the run-as wrapper (mode `agy`): one person's subscription is never used for another's tasks.
//
// The taskdesk tools reach agy as an MCP server. ACP hands agy only stdio MCP servers, so a tiny bridge (BRIDGE, run
// with `node -e`) forwards each JSON-RPC line to Taskdesk's /mcp/<task> endpoint (handleMcp in runner.ts).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EventEmitter } from 'node:events';
import type { Readable, Writable } from 'node:stream';

/** What Acp needs of the agent's process: a ChildProcess, or a RelayChild (relaychild.ts) when agy runs under the relay. */
export type AcpChild = EventEmitter & { stdin: Writable | null; stdout: Readable | null; stderr?: Readable | null };

export type AcpPromptResult = { stopReason?: string; usage?: { totalTokens?: unknown } };

/** Antigravity 1.5.0+ supports steering an active turn by sending another `session/prompt` on the same session. */
export function agySupportsSteer(initRes: unknown): boolean {
  const info = (initRes as { agentInfo?: { version?: unknown } } | null)?.agentInfo;
  const v = typeof info?.version === 'string' ? info.version.trim() : '';
  const m = /^(\d+)\.(\d+)(?:\.(\d+))?\b/.exec(v);
  if (!m) return false;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  return major > 1 || (major === 1 && minor >= 5);
}

/** Whether a steering `session/prompt` rejection means the agent declined concurrent steering (safe to fall back to
 *  next-turn queueing) rather than a real turn failure (auth expiry, quota limit, or process exit). */
export function isAcpSteerDeclined(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown } | null;
  const msg = typeof e?.message === 'string' ? e.message : String(err ?? '');
  if (NOT_SIGNED_IN.test(msg) || GOOGLE_VERIFICATION.test(msg)) return false;
  if (/quota|limit (reached|exceeded)|RESOURCE_EXHAUSTED|rate.?limit|ended \(|ENOENT|exit \d+/i.test(msg)) return false;
  if (e?.code === -32601) return true;
  return /busy|in progress|already running|active prompt|concurrent|not supported|cannot steer|method not found|unknown method|invalid request/i.test(msg);
}

/** Where install-agy.sh puts the pinned CLI: root-owned, so agy's own updater cannot replace it. */
export const AGY_SYSTEM = '/usr/local/bin/agy';

/** The agy binary on this machine: the pinned system one first, then a person's own install. */
export function agyBin(): string | null {
  for (const p of [AGY_SYSTEM, path.join(os.homedir(), '.local/bin/agy'), '/opt/homebrew/bin/agy']) if (fs.existsSync(p)) return p;
  return null;
}

/** The sign-in: a one-shot run asks for the Google sign-in (a link, then a code to paste) and answers once signed in. */
export const agyLoginArgs = ['-p', 'Reply with exactly: Signed in to Antigravity.'];

/** `agy models` output → model ids ("id<TAB>label" lines; the first line is "Fetching available models..."). */
export function parseModels(out: string): { id: string; label: string }[] {
  return out
    .split('\n')
    .map((l) => l.split('\t'))
    .filter((c) => c.length >= 2 && /^[a-z0-9][a-z0-9.-]*$/.test(c[0].trim()))
    .map((c) => ({ id: c[0].trim(), label: c[1].trim() }));
}

/** One usage window of a plan: `pct` used (0-100), when it starts again (ms; null when it has not started). */
export type UsageWindow = { group: string; window: '5h' | 'day' | 'week' | 'month'; pct: number; resetsAt: number | null };

/**
 * `agy -p /usage`: one line per model group and window, tab-separated, e.g.
 * `Gemini Models\tFive Hour Limit Remaining\t99%\t2026-12-05T03:49:16Z`. agy reports what is left; this returns what is used.
 * A window that has not started has the reset time 1970 (null here).
 */
export function parseUsage(out: string): UsageWindow[] {
  const res: UsageWindow[] = [];
  for (const line of out.split('\n')) {
    const c = line.split('\t').map((x) => x.trim());
    if (c.length < 3) continue;
    const window = /five.?hour/i.test(c[1]) ? '5h' : /week/i.test(c[1]) ? 'week' : null;
    const left = /^(\d+(?:\.\d+)?)\s*%$/.exec(c[2]);
    if (!window || !left) continue;
    const at = c[3] ? Date.parse(c[3]) : NaN;
    res.push({ group: c[0].replace(/\s+models$/i, ''), window, pct: Math.max(0, Math.min(100, 100 - Number(left[1]))), resetsAt: Number.isFinite(at) && at > 0 ? at : null });
  }
  return res;
}

/**
 * Antigravity's plan also offers Claude and GPT models (and their own usage group). Taskdesk runs Claude through
 * its own accounts, so the Antigravity provider shows and uses only Google's models and the Gemini limits.
 */
export const isGoogleModel = (id: string) => /^gemini-/i.test(id);
export const googleModels = <T extends { id: string }>(list: T[]): T[] => list.filter((m) => isGoogleModel(m.id));
export const googleUsage = (list: UsageWindow[]): UsageWindow[] => list.filter((u) => /gemini/i.test(u.group));

/** agy says it has no sign-in. */
import { GOOGLE_VERIFICATION } from '../web/tourSignIn.ts';
export { GOOGLE_VERIFICATION };
export const NOT_SIGNED_IN = /sign in|authentication required|not (logged|signed) in|log in to/i;

/**
 * stdio → HTTP bridge for the taskdesk MCP server: argv[1] is the endpoint, the task token comes in the env
 * (TASKDESK_MCP_TOKEN). While Taskdesk restarts (agy goes on under the relay) a call waits for it: a refused
 * connection, 502/503 or 404 (the connector is registered again right after the start) is tried again for up to 60 s;
 * never a reset connection, which the old service may have read already. node:http, not fetch: fetch gives up on a response after 5 minutes, and a tool (run_on_mac,
 * a login approval) may take longer.
 */
export const BRIDGE = `const http=require('node:http');const u=new URL(process.argv[1]);const t=process.env.TASKDESK_MCP_TOKEN||'';const k=process.env.TASKDESK_MCP_SOCKET;let b='',n=0,end=false;
const out=(o)=>process.stdout.write((typeof o==='string'?o:JSON.stringify(o)).replace(/\\n/g,' ')+'\\n');
const done=()=>{if(end&&!n)process.exit(0)};
function post(s){n++;const t0=Date.now();const again=(f)=>{if(Date.now()-t0>=60000)return false;setTimeout(f,1000);return true};const go=()=>{let finished=false;const finish=(e)=>{if(finished)return;finished=true;n--;if(e)fail(s,e.message);done()};const r=http.request(u,{method:'POST',...(k?{socketPath:k}:{}),headers:{'content-type':'application/json',accept:'application/json','x-taskdesk':'1',...(t?{'x-taskdesk-token':t}:{})}},(res)=>{let d='';res.setEncoding('utf8');res.on('data',(c)=>{d+=c});res.on('error',finish);res.on('end',()=>{if(finished)return;const x=d.trim();if([404,502,503].includes(res.statusCode)&&again(go)){finished=true;return}if(x&&res.statusCode===200)out(x);else if(res.statusCode!==202)fail(s,'HTTP '+res.statusCode+' '+x.slice(0,200));finish()})});r.on('error',(e)=>{if(finished)return;if(e.code==='ECONNREFUSED'&&again(go)){finished=true;return}finish(e)});r.end(s)};go()}
function fail(s,m){try{const j=JSON.parse(s);if(j.id!==undefined&&j.id!==null)out({jsonrpc:'2.0',id:j.id,error:{code:-32000,message:'Taskdesk: '+m}})}catch{}}
process.stdin.setEncoding('utf8');process.stdin.on('data',(c)=>{b+=c;let i;while((i=b.indexOf('\\n'))>=0){const l=b.slice(0,i).trim();b=b.slice(i+1);if(l)post(l)}});process.stdin.on('end',()=>{end=true;done()});`;

/** A Taskdesk MCP endpoint of one task (its tools, or one of its connectors), as ACP describes a stdio server.
 *  `socket`: on another place the service is a unix socket there (SSH's reverse forward, places.ts remoteAgent). */
export function bridgeServer(node: string, url: string, token: string | null, name = 'taskdesk', socket?: string) {
  const env = [...(token ? [{ name: 'TASKDESK_MCP_TOKEN', value: token }] : []), ...(socket ? [{ name: 'TASKDESK_MCP_SOCKET', value: socket }] : [])];
  return { name, command: node, args: ['-e', BRIDGE, url], env };
}

import { lineCount } from './agentloop.ts';
import { diffStats, editStats } from './editstats.ts';
import { splitMcpTool } from './enginemcp.ts';
import { toolItem } from '../web/toolitem.ts';
import type { ItemStatus } from '../shared/contracts/chatitem.gen.ts';

// ---- ACP client ----

type Msg = { jsonrpc?: string; id?: number | string | null; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { code?: number; message?: string; data?: unknown } };

/** A minimal ACP client over a child's stdio (agy, and every agent of the acp engine, acpagents.ts). Requests from the
 *  agent go to `onRequest` (its result is the answer). */
export class Acp {
  private buf = '';
  private next = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private exited: Error | null = null;
  stderr = '';
  private child: AcpChild;
  /** Id of the newest request this client sent (a detach keeps it: the prompt's answer comes after the restart). */
  lastId = 0;
  private onUpdate: (update: Record<string, unknown>) => void;
  private onRequest: (method: string, params: Record<string, unknown>) => unknown;
  /** The agent's name in errors ("Kiro ended (exit 1): …"). */
  private name: string;

  constructor(child: AcpChild, onUpdate: (update: Record<string, unknown>) => void, onRequest: (method: string, params: Record<string, unknown>) => unknown = () => null, name = 'Antigravity') {
    this.child = child;
    this.name = name;
    this.onUpdate = onUpdate;
    this.onRequest = onRequest;
    child.stdout!.setEncoding('utf8');
    child.stdout!.on('data', (d: string) => this.read(d));
    const err = (d: Buffer | string) => {
      this.stderr = (this.stderr + d.toString()).slice(-4000);
    };
    child.stderr?.on('data', err);
    child.on('stderr', err);
    child.on('exit', (code, signal) => this.fail(new Error(this.why(code, signal))));
    child.on('error', (e) => this.fail(e));
    child.stdin!.on('error', () => {}); // EPIPE after the agent ended: the exit above says why
  }

  private why(code: number | null, signal: NodeJS.Signals | null): string {
    const tail = this.stderr.trim().split('\n').filter(Boolean).slice(-3).join(' ').slice(0, 500);
    return `${this.name} ended (${signal ?? `exit ${code}`})${tail ? `: ${tail}` : ''}`;
  }

  private fail(e: Error) {
    if (this.exited) return;
    this.exited = e;
    for (const p of this.pending.values()) p.reject(e);
    this.pending.clear();
  }

  private read(d: string) {
    this.buf += d;
    for (let i = this.buf.indexOf('\n'); i >= 0; i = this.buf.indexOf('\n')) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line.startsWith('{')) continue; // a log line on stdout is not ours
      let m: Msg;
      try {
        m = JSON.parse(line);
      } catch {
        continue;
      }
      this.handle(m);
    }
  }

  private handle(m: Msg) {
    if (m.method) {
      if (m.method === 'session/update') {
        const u = (m.params as { update?: Record<string, unknown> } | undefined)?.update;
        if (u) this.onUpdate(u);
        return;
      }
      if (m.id === undefined || m.id === null) return;
      Promise.resolve()
        .then(() => this.onRequest(m.method!, m.params ?? {}))
        .then(
          (result) => this.send({ jsonrpc: '2.0', id: m.id, result: result ?? null }),
          (e: Error) => this.send({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: e.message } }),
        );
      return;
    }
    if (typeof m.id !== 'number') return;
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    if (m.error) p.reject(Object.assign(new Error(m.error.message || 'ACP error'), { code: m.error.code, data: m.error.data }));
    else p.resolve(m.result);
  }

  private send(m: Msg) {
    if (!this.exited) this.child.stdin!.write(`${JSON.stringify(m)}\n`);
  }

  request<T = Record<string, unknown>>(method: string, params: Record<string, unknown>): Promise<T> {
    if (this.exited) return Promise.reject(this.exited);
    const id = ++this.next;
    this.lastId = id;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }

  /**
   * A reattach: the answer to request `id`, which an earlier client sent to the same agent before the service restarted
   * (the session/prompt of the turn). New requests get ids after `next`.
   */
  adopt<T = Record<string, unknown>>(id: number, next = id): Promise<T> {
    this.next = Math.max(this.next, next, id);
    this.lastId = id;
    if (this.exited) return Promise.reject(this.exited);
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    });
  }

  notify(method: string, params: Record<string, unknown>) {
    this.send({ jsonrpc: '2.0', method, params });
  }
}

/** The answer to a permission request: allow (Taskdesk tasks run without asking, like Codex with approvalPolicy never). */
export function allowPermission(params: Record<string, unknown>) {
  const options = (Array.isArray(params.options) ? params.options : []) as { optionId?: string; kind?: string }[];
  const pick = options.find((o) => o.kind === 'allow_always') ?? options.find((o) => o.kind === 'allow_once') ?? options[0];
  return pick?.optionId ? { outcome: { outcome: 'selected', optionId: pick.optionId } } : { outcome: { outcome: 'cancelled' } };
}

/** The call an ACP permission request asks for, as Claude Code would name it (Bash with its command, Edit/Write with
 *  the file, mcp__server__tool with its arguments), for the guard (loophooks.ts); null for the taskdesk tools (pure). */
export function permissionCall(params: Record<string, unknown>, servers: string[] = []): { tool: string; input: Record<string, unknown> } | null {
  const tc = (params.toolCall ?? {}) as Record<string, unknown>;
  const ev = toolEvent(tc, servers);
  if (!ev) return null;
  const raw = ((tc.rawInput ?? tc.args ?? {}) as Record<string, unknown>) || {};
  if (ev.name === 'Bash') return { tool: 'Bash', input: { command: str(raw.CommandLine) || str(raw.command) || str(tc.title) } };
  if (ev.name === 'Edit' || ev.name === 'Write') return { tool: ev.name, input: { ...raw, file_path: ev.file ?? '' } };
  return { tool: ev.name, input: raw };
}

/** A turn's answer to a permission request with Taskdesk's checks (the Bot's level, the PreToolUse hooks): reject with
 *  the reason (`onBlock` tells the chat; ACP's answer carries no text) when the guard refuses, else allow. */
export async function guardedPermission(params: Record<string, unknown>, guard: (tool: string, input: Record<string, unknown>) => Promise<{ block?: string } | null>, servers: string[] = [], onBlock: (tool: string, why: string) => void = () => {}) {
  const call = permissionCall(params, servers);
  if (call) {
    const answer = await guard(call.tool, call.input).catch(() => null);
    if (answer?.block) {
      onBlock(call.tool, answer.block);
      return rejectPermission(params);
    }
    // Allow this call only: an "allow always" would stop the agent from asking again for calls of the same kind, and
    // the next one (a merge after a harmless gh call) would then skip the guard.
    return allowOncePermission(params);
  }
  return allowPermission(params);
}

/** Allow one call: allow_once, else allow_always when the agent offers nothing else (pure). */
export function allowOncePermission(params: Record<string, unknown>) {
  const options = (Array.isArray(params.options) ? params.options : []) as { optionId?: string; kind?: string }[];
  const pick = options.find((o) => o.kind === 'allow_once') ?? options.find((o) => o.kind === 'allow_always');
  return pick?.optionId ? { outcome: { outcome: 'selected', optionId: pick.optionId } } : allowPermission(params);
}

/** A read-only session's answer to a permission request (the orchestrator, summaries, the status probe): reject once,
 *  else reject always, else cancelled; never an allow option (pure, tested). */
export function rejectPermission(params: Record<string, unknown>) {
  const options = (Array.isArray(params.options) ? params.options : []) as { optionId?: string; kind?: string }[];
  const pick = options.find((o) => o.kind === 'reject_once') ?? options.find((o) => o.kind === 'reject_always');
  return pick?.optionId ? { outcome: { outcome: 'selected', optionId: pick.optionId } } : { outcome: { outcome: 'cancelled' } };
}

const READ_ONLY_TOOLS = new Set(['read_file', 'Read', 'grep_search', 'grep', 'Grep', 'find_by_name', 'glob', 'Glob', 'list_dir', 'LS']);
const READ_ONLY_KINDS = new Set(['read', 'search']);

/** True when an ACP permission request is strictly a local read-only file/search tool (pure, tested). */
export function isReadOnlyPermission(params: Record<string, unknown>): boolean {
  const tc = (params.toolCall ?? {}) as Record<string, unknown>;
  const name = str(tc.name) || str(((tc._meta as Record<string, unknown> | undefined)?.['x.ai/tool'] as { name?: unknown } | undefined)?.name);
  const kind = str(tc.kind);
  if (/^mcp_/.test(name)) return false;
  if (kind === 'execute' || kind === 'edit' || kind === 'delete' || kind === 'move' || kind === 'fetch') return false;
  if (name === 'run_command' || name === 'write_file' || name === 'edit_file') return false;
  return READ_ONLY_TOOLS.has(name) || READ_ONLY_KINDS.has(kind);
}

/** A read-only one-shot session's answer to a permission request: when `readFiles` is true, allow local file reads and
 *  searches once (matching Claude's `tools: ['Read', 'Grep', 'Glob']` in oneShot); reject everything else (pure, tested). */
export function readOnlyPermission(params: Record<string, unknown>, readFiles: boolean): { allowed: boolean; response: ReturnType<typeof allowOncePermission> } {
  if (readFiles && isReadOnlyPermission(params)) return { allowed: true, response: allowOncePermission(params) };
  return { allowed: false, response: rejectPermission(params) };
}

// ---- Updates → chat events ----

/** What the runner does with an update (pure, tested): events to add or patch, the text so far, the context size. */
export type ToolEv = { kind: 'tool'; name: string; summary: string; input: string; result?: string; isError?: boolean; file?: string; added?: number; removed?: number; /** shared/items/chatitem.ts */ status?: ItemStatus; exitCode?: number };
export type Sink = {
  text: (text: string) => void;
  tool: (callId: string, ev: ToolEv, done: boolean) => void;
  context: (used: number, capacity: number) => void;
  title?: (title: string) => void;
  commands?: (cmds: { name: string; description: string; argumentHint?: string }[]) => void;
  subagent?: (id: string, info: { description: string; type?: string; status: 'running' | 'completed' | 'failed' }) => void;
  /** Called when the first agent_thought_chunk of a run arrives, so the chat can show a running thought right away. */
  thoughtStart?: () => void;
  /** The agent's thinking (agent_thought_chunk), one piece per run of chunks, with how long it took. */
  thought?: (text: string, ms: number) => void;
};

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const oneLine = (s: string) => s.split('\n')[0].slice(0, 160);

/** The steps of agy's update_steps tool as Taskdesk's TodoWrite (the plan checklist). */
function todos(input: Record<string, unknown>) {
  const steps = (Array.isArray(input.steps) ? input.steps : []) as { title?: string; status?: string }[];
  const status = (s?: string) => (s === 'done' || s === 'completed' ? 'completed' : s === 'in_progress' ? 'in_progress' : 'pending');
  return steps.map((s) => ({ content: str(s.title), status: status(s.status), activeForm: str(s.title) }));
}

/** The text of a tool's result (content blocks, or rawOutput.output). */
function resultText(u: Record<string, unknown>): string {
  const raw = u.rawOutput as { output?: unknown } | undefined;
  if (raw && typeof raw.output === 'string') return raw.output;
  const content = (Array.isArray(u.content) ? u.content : []) as { type?: string; content?: { text?: string }; path?: string; newText?: string; oldText?: string }[];
  return content
    .map((c) => (c.type === 'content' ? str(c.content?.text) : c.type === 'diff' ? `${c.path ?? ''}: ${lineCount(c.oldText)} → ${lineCount(c.newText)} lines` : ''))
    .filter(Boolean)
    .join('\n');
}

/** Lines an ACP edit adds and removes: from its diffs (the standard), else from the text it sends (agy's write_file
 *  `Content`, an edit's old and new text); nothing when neither says it. */
function acpEditStats(u: Record<string, unknown>, input: Record<string, unknown>, write: boolean): { added?: number; removed?: number } {
  const d = diffStats(u.content);
  if (d) return d;
  const text = (...keys: string[]) => keys.map((k) => input[k]).find((v) => typeof v === 'string') as string | undefined;
  if (write) {
    const content = text('Content', 'content', 'CodeContent');
    return content === undefined ? {} : { added: lineCount(content), removed: 0 };
  }
  const before = text('old_string', 'oldText', 'Target', 'TargetContent');
  const after = text('new_string', 'newText', 'Replacement', 'ReplacementContent');
  return before === undefined || after === undefined ? {} : editStats(before, after);
}

/** One tool call as a Taskdesk tool event; null for the taskdesk tools themselves (they show as their own cards). */
export function toolEvent(u: Record<string, unknown>, servers: string[] = []): ToolEv | null {
  // agy names the tool in `name`; standard ACP has none (Grok Build names it in `_meta["x.ai/tool"].name`).
  const name = str(u.name) || str(((u._meta as Record<string, unknown> | undefined)?.['x.ai/tool'] as { name?: unknown } | undefined)?.name);
  const input = ((u.rawInput ?? u.args ?? {}) as Record<string, unknown>) || {};
  const kind = str(u.kind);
  const status = str(u.status);
  const done = status === 'completed' || status === 'failed';
  const exit = (u.rawOutput as { exit_code?: unknown } | undefined)?.exit_code;
  const failed = status === 'failed' || (typeof exit === 'number' && exit !== 0);
  const json = (v: unknown, max = 4000) => JSON.stringify(v, null, 2).slice(0, max);
  // A finished call: its result, whether it failed, and for the item its status and exit code.
  const finish = (ev: ToolEv): ToolEv => (done ? { ...ev, result: resultText(u).slice(-4000), isError: failed, status: failed ? 'failed' : 'completed', ...(typeof exit === 'number' ? { exitCode: exit } : {}) } : ev);
  if (/^mcp_taskdesk_/.test(name)) return null;
  const grok = str(((u._meta as Record<string, unknown> | undefined)?.['x.ai/tool'] as { namespace?: unknown } | undefined)?.namespace) === 'grok_build';
  // Grok Build sends every todo_write again as an ACP plan update, which already is the step list.
  if (grok && name === 'todo_write') return null;
  // Grok Build finds MCP tools with search_tool and calls them with use_tool.
  if (grok && name === 'search_tool') {
    const found = done ? [...resultText(u).matchAll(/"tool_name"\s*:\s*"([^"]+)"/g)].map((m) => m[1]) : [];
    const ev: ToolEv = { kind: 'tool', name: 'ToolSearch', summary: oneLine(str(input.query)), input: json({ query: str(input.query) }) };
    return done ? { ...ev, result: found.join('\n') || 'No tools found', isError: failed } : ev;
  }
  if (grok && name === 'read_file') {
    const file = str(input.target_file) || str(input.file_path) || str(input.path);
    return finish({ kind: 'tool', name: 'Read', summary: file, input: json(input), ...(file ? { file } : {}) });
  }
  if (grok && name === 'grep') return finish({ kind: 'tool', name: 'Grep', summary: oneLine(str(input.pattern)), input: json(input) });
  if (grok && name === 'use_tool') {
    const tool = str(input.tool_name);
    if (!tool || tool.startsWith('taskdesk__')) return null;
    const args = (input.tool_input ?? {}) as Record<string, unknown>;
    const cut = tool.indexOf('__');
    const full = cut > 0 ? `mcp__${tool.slice(0, cut)}__${tool.slice(cut + 2)}` : tool;
    return finish({ kind: 'tool', name: full, summary: toolItem({ name: full, input: args }).label, input: json(args) });
  }
  // agy's subagent: the same step as Claude Code's Agent tool ("Started a subagent: <role>").
  if (name === 'invoke_subagent') {
    const description = oneLine(str(input.Role) || str(input.Prompt) || str(u.title));
    const args = { ...(description ? { description } : {}), ...(str(input.Prompt) ? { prompt: str(input.Prompt) } : {}), ...(str(input.TypeName) ? { subagent_type: str(input.TypeName) } : {}) };
    return finish({ kind: 'tool', name: 'Agent', summary: description, input: json(args) });
  }
  if (name === 'update_steps') return { kind: 'tool', name: 'TodoWrite', summary: `${todos(input).filter((t) => t.status === 'completed').length}/${todos(input).length} done`, input: json({ todos: todos(input) }, 20000) };
  if (kind === 'execute' || name === 'run_command') {
    const command = str(input.CommandLine) || str(input.command) || str(u.title);
    return finish({ kind: 'tool', name: 'Bash', summary: oneLine(command), input: json({ command }) });
  }
  if (kind === 'edit' || name === 'write_file' || name === 'edit_file') {
    const loc = (Array.isArray(u.locations) ? u.locations : []) as { path?: string }[];
    const file = str(input.Path) || str(input.path) || str(input.file_path) || str(loc[0]?.path);
    return finish({ kind: 'tool', name: name === 'write_file' ? 'Write' : 'Edit', summary: file, input: json(input), ...(file ? { file } : {}), ...acpEditStats(u, input, name === 'write_file') });
  }
  const mcp = splitMcpTool(name, servers);
  if (mcp) return finish({ kind: 'tool', name: `mcp__${mcp.server}__${mcp.tool}`, summary: oneLine(str(input.toolSummary)) || toolItem({ name: `mcp__${mcp.server}__${mcp.tool}`, input }).label, input: json(input) });
  const label = name || str(u.title) || 'tool';
  return finish({ kind: 'tool', name: label, summary: oneLine(str(input.toolSummary) || str(u.title) || ''), input: json(input) });
}

/**
 * Feeds ACP session updates into the sink. Text chunks collect until a tool call (or the end) and then become one
 * message, so the chat shows what the agent said between its steps.
 */
export class Updates {
  private text = '';
  last = '';
  private sink: Sink;
  /** The MCP servers of this session (names with "_" in them, like cua_mac, are read whole). */
  servers: string[];
  /** Each open tool call as all its updates so far: ACP sends only what changed (Grok Build: a status and the output
   *  without the command), so a later update must not wipe the name and input of the row. */
  private calls = new Map<string, Record<string, unknown>>();
  /** Thinking chunks since the last other update, and when the first came. */
  private thought = '';
  private thoughtFrom = 0;
  /** Optional callback fired when all in-flight tool calls finish (step boundary for mid-turn steering). */
  onStepBoundary?: () => void;
  constructor(sink: Sink, servers: string[] = []) {
    this.sink = sink;
    this.servers = servers;
  }

  /** Whether any tool call is currently in progress. */
  get busy(): boolean {
    return this.calls.size > 0;
  }

  /** Text that came since the last tool call and is not in the chat yet (a detach keeps it). */
  get held(): string {
    return this.text;
  }
  /** A reattach: the text the earlier service held goes on from here. */
  restore(text: string) {
    this.text = text + this.text;
  }

  /** The thinking so far as one step (before the text or step that follows it). */
  flushThought() {
    const t = this.thought.trim();
    const ms = this.thoughtFrom ? Date.now() - this.thoughtFrom : 0;
    this.thought = '';
    this.thoughtFrom = 0;
    if (t) this.sink.thought?.(t, ms);
  }

  flush() {
    this.flushThought();
    const t = this.text.trim();
    this.text = '';
    if (!t) return;
    this.last = t;
    this.sink.text(t);
  }

  on(u: Record<string, unknown>) {
    // Thinking ends where the agent writes, calls a tool or updates its plan: it shows before that.
    if (this.thought && (u.sessionUpdate === 'agent_message_chunk' || u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update' || u.sessionUpdate === 'plan')) this.flushThought();
    switch (u.sessionUpdate) {
      case 'agent_thought_chunk': {
        const c = u.content as { type?: string; text?: string } | undefined;
        if (c?.type !== 'text' || !c.text) return;
        // Text the agent wrote before it started thinking again shows first.
        if (this.text.trim()) this.flush();
        if (!this.thought) {
          this.thoughtFrom = Date.now();
          this.sink.thoughtStart?.();
        }
        // A thought past the cap is cut when it becomes a step; the buffer stops growing well before memory matters.
        if (this.thought.length < 200_000) this.thought += c.text;
        return;
      }
      case 'agent_message_chunk': {
        // pi-acp tags extension notifications (`ctx.ui.notify`, extension errors) with `_meta.piAcp.notify`
        // so ACP clients do not concatenate them into the assistant's reply text.
        if ((u._meta as { piAcp?: { notify?: unknown } } | undefined)?.piAcp?.notify) return;
        const c = u.content as { type?: string; text?: string } | undefined;
        if (c?.type === 'text' && c.text) this.text += c.text;
        return;
      }
      case 'tool_call':
      case 'tool_call_update': {
        const id = str(u.toolCallId);
        if (id) {
          const merged = { ...(this.calls.get(id) ?? {}) };
          for (const [k, v] of Object.entries(u)) {
            if (v === undefined || v === null) continue;
            // A later update never wipes what is known: an empty input or title (Grok sends `{}` when it moves a
            // command to the background) and a vaguer kind keep the earlier ones.
            const empty = v === '' || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as object).length);
            if (k in merged && (empty || (k === 'kind' && v === 'other'))) continue;
            // `_meta` holds the tool's name (Grok: `x.ai/tool`): a later update's `_meta` adds to it.
            merged[k] = k === '_meta' && typeof v === 'object' && typeof merged[k] === 'object' ? { ...(merged[k] as object), ...(v as object) } : v;
          }
          u = merged;
          const wasOpen = this.calls.has(id);
          if (str(u.status) === 'completed' || str(u.status) === 'failed') {
            this.calls.delete(id);
            if (wasOpen && this.calls.size === 0) this.onStepBoundary?.();
          } else this.calls.set(id, u);
        }
        const name = str(u.name);
        const ev = toolEvent(u, this.servers);
        if (ev) {
          this.flush();
          const status = str(u.status);
          this.sink.tool(str(u.toolCallId), ev, status === 'completed' || status === 'failed');
        }
        // After its step: the subagent's state goes onto that step (runner.ts syncSubStep).
        if (name === 'invoke_subagent' && this.sink.subagent) {
          const input = ((u.rawInput ?? u.args ?? {}) as Record<string, unknown>) || {};
          const status = str(u.status);
          const state = status === 'failed' ? 'failed' : status === 'completed' ? 'completed' : 'running';
          const desc = oneLine(str(input.Role) || str(input.Prompt) || str(u.title) || 'Subagent');
          const type = str(input.TypeName) || undefined;
          this.sink.subagent(str(u.toolCallId) || `sub-${Date.now()}`, { description: desc, type, status: state });
        }
        return;
      }
      case 'plan': {
        // ACP's own plan (every agent but agy, which has update_steps): the step list, patched in place.
        const entries = (Array.isArray(u.entries) ? u.entries : []) as { content?: string; status?: string }[];
        const todos = entries.map((e) => ({ content: str(e.content), status: e.status === 'completed' ? 'completed' : e.status === 'in_progress' ? 'in_progress' : 'pending', activeForm: str(e.content) }));
        this.flush();
        this.sink.tool('acp-plan', { kind: 'tool', name: 'TodoWrite', summary: `${todos.filter((t) => t.status === 'completed').length}/${todos.length} done`, input: JSON.stringify({ todos }, null, 2).slice(0, 20000) }, false);
        return;
      }
      case 'usage_update':
        if (typeof u.used === 'number' && Number.isSafeInteger(u.used) && u.used >= 0
          && typeof u.size === 'number' && Number.isSafeInteger(u.size) && u.size > 0) {
          this.sink.context(u.used, u.size);
        }
        return;
      case 'available_commands_update': {
        if (!this.sink.commands) return;
        const raw = (Array.isArray(u.availableCommands) ? u.availableCommands : []) as { name?: unknown; description?: unknown; input?: { hint?: unknown } }[];
        const cmds = raw
          .map((c) => ({
            name: str(c.name).replace(/^\//, ''),
            description: str(c.description),
            ...(str(c.input?.hint) ? { argumentHint: str(c.input?.hint) } : {}),
          }))
          .filter((c) => !!c.name);
        if (cmds.length) this.sink.commands(cmds);
        return;
      }
      case 'session_info_update':
        if (typeof u.title === 'string' && u.title) this.sink.title?.(u.title);
        return;
      default:
        return;
    }
  }
}
