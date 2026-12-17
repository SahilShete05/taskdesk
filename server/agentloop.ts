// Taskdesk's own agent loop (engine `loop`, engines.ts): a coding agent in this process, without Claude Code. It talks
// to any OpenAI-compatible chat completions API with tools (OpenRouter, Ollama, LM Studio, a gateway), streamed, and
// runs the tools itself: the built-in ones below (Bash, Read, Write, Edit, Glob, Grep) and the ones the runner hands in
// (the taskdesk tools and the task's connectors, the same MCP servers Codex and Antigravity reach at /mcp/<task>).
//
// One turn = model call, tool calls, model call, … until the model answers without a tool call. The conversation is a
// JSON file per session (`sessionFile`), saved after every step: a turn a restart cut off goes on from the last step
// (tool calls without a result get one that says so). Near the model's context window the older part is summarized
// (compaction). Pure of Taskdesk's state: the runner (runLoopTurn in runner.ts) maps the callbacks to chat rows, usage
// rows and the task. Design: docs/maintainers/agent-loop.md. Tests: agentloop.test.ts.
import { isUtf8 } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';

/** Lines in a text; a final newline ends the last line and starts none ("a\nb\n" is 2, as git and `wc -l` count). */
export const lineCount = (t: unknown) => (typeof t === 'string' && t ? t.replace(/\n$/, '').split('\n').length : 0);

export type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
export type Msg =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[]; reasoning_details?: unknown[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export type Session = { id: string; messages: Msg[]; updatedAt: number };

/** A tool the runner hands in (taskdesk tools, connectors). `name` is the function name the model sees. */
export type ExternalTool = { name: string; description: string; parameters: Record<string, unknown>; call: (args: Record<string, unknown>) => Promise<ToolResult> };
export type ToolResult = { text: string; isError?: boolean; exitCode?: number };

/** One model call's usage (OpenAI fields, normalized). */
export type LoopUsage = { id: string; model: string; prompt: number; completion: number; cached: number; cost?: number };

export type LoopHooks = {
  /** Text the model wrote before its tool calls or as its answer (one chat message per step). */
  onText?: (text: string) => void;
  /** The model's reasoning of one step (its readable text, thoughtText), before the text and tool calls of that step. */
  onThought?: (text: string) => void;
  /** A tool call starts (`result` undefined) or ended. `display`: the name the chat shows (Bash, Read, mcp__x__y). */
  onTool?: (id: string, display: string, input: Record<string, unknown>, result?: ToolResult) => void;
  onUsage?: (u: LoopUsage) => void;
  /** The context the last call used, of the window. */
  onContext?: (used: number, capacity: number) => void;
  onCompact?: (before: number, after: number, summary: string) => void;
};

export type LoopOptions = LoopHooks & {
  /** OpenAI-compatible base (…/v1 or the host; chatUrl adds the rest). */
  baseUrl: string;
  apiKey?: string | null;
  /** Extra request headers (x-api-key for Anthropic-style gateways, OpenRouter's app headers). */
  headers?: Record<string, string>;
  model: string;
  system: string;
  sessionFile: string;
  cwd: string;
  tools?: ExternalTool[];
  /** Built-in tools on (default) or off (a one-shot question). */
  builtins?: boolean;
  env?: Record<string, string>;
  signal?: AbortSignal;
  /** The model's context window in tokens; compaction starts at `compactAt` of it (default 0.75). */
  contextWindow?: number;
  compactAt?: number;
  /** Model calls per turn at most (a model stuck in a loop of tool calls). */
  maxSteps?: number;
  maxTokens?: number;
  /** More fields of every request body (OpenRouter: `usage: {include: true}` for the cost). */
  extraBody?: Record<string, unknown>;
  /** Before each tool call (`tool`: the name Claude Code would see, Bash or mcp__server__tool): `block` refuses it with
   *  that text, `input` runs it with other arguments (loophooks.ts: the person's PreToolUse hooks, Bot levels). */
  guard?: (tool: string, input: Record<string, unknown>) => Promise<{ block?: string; input?: Record<string, unknown> } | null>;
  /** Pull queued person messages waiting in the inbox between tool batches (or before ending a turn). */
  takeMessages?: () => string[];
  fetch?: typeof fetch;
};

export type LoopResult = { lastText: string; steps: number; stopped: 'end' | 'max_steps' | 'aborted'; sessionId: string };

/** An API answered with an error status: the runner maps 402/429 and quota texts to a limit. */
export class LoopHttpError extends Error {
  status: number;
  constructor(status: number, body: string) {
    super(`HTTP ${status}: ${body.slice(0, 500)}`);
    this.status = status;
  }
}

const DEFAULT_WINDOW = 128_000;
const OUT_MAX = 30_000;

/** The chat completions URL of a base address: `https://openrouter.ai/api` → `…/api/v1/chat/completions`. */
export function chatUrl(base: string): string {
  const b = base.replace(/\/+$/, '');
  if (/\/chat\/completions$/.test(b)) return b;
  return `${b}${/\/v\d+$/.test(b) ? '' : '/v1'}/chat/completions`;
}

// ---- session ----

export function loadSession(file: string, id: string): Session {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8')) as Session;
    if (s && Array.isArray(s.messages)) return { id: s.id || id, messages: repair(s.messages), updatedAt: s.updatedAt ?? 0 };
  } catch {
    /* a new session */
  }
  return { id, messages: [], updatedAt: 0 };
}

export function saveSession(file: string, s: Session) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ ...s, updatedAt: Date.now() }), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** Tool calls without a result (a turn cut off between steps): each gets one that says so, else the API refuses the
 *  conversation; empty answers without tool calls go. Pure. */
export function repair(messages: Msg[]): Msg[] {
  const out: Msg[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    // An empty answer without tool calls (saved as content null by an older version): most APIs refuse it.
    if (m.role === 'assistant' && !m.tool_calls?.length && !m.content) continue;
    out.push(m);
    if (m.role !== 'assistant' || !m.tool_calls?.length) continue;
    const answered = new Set<string>();
    let j = i + 1;
    for (; j < messages.length && messages[j].role === 'tool'; j++) answered.add((messages[j] as { tool_call_id: string }).tool_call_id);
    for (; i + 1 < j; i++) out.push(messages[i + 1]);
    for (const c of m.tool_calls) if (!answered.has(c.id)) out.push({ role: 'tool', tool_call_id: c.id, content: 'No result: the turn was interrupted (Taskdesk restarted or the chat was stopped). Run it again if it is still needed.' });
  }
  return out;
}

// ---- the model call ----

type Delta = { content?: string | null; reasoning_details?: unknown[]; /** plain reasoning text (DeepSeek, Ollama, LM Studio, vLLM): shown, never sent back */ reasoning?: string | null; reasoning_content?: string | null; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] };
type Chunk = { id?: string; model?: string; choices?: { delta?: Delta; message?: Delta; finish_reason?: string | null }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number }; cost?: number }; error?: { message?: string; code?: number | string } };

type Answer = { content: string; toolCalls: ToolCall[]; usage: LoopUsage | null; finish: string | null; reasoningDetails: unknown[]; /** plain reasoning text, for the chat's thinking step */ reasoning: string };

/** For the request body: a string cut through an emoji (a long command output or file line cut to size) ends in half
 *  of a surrogate pair, which JSON.stringify writes as a lone `\ud83c`. That is not valid JSON for every API (the
 *  Anthropic API refuses the request: "no low surrogate in string"), and the saved session would send it every turn.
 *  The half becomes U+FFFD. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const wellFormed = (_key: string, v: unknown) => (typeof v === 'string' ? v.replace(LONE_SURROGATE, '\uFFFD') : v);

/** One streamed chat completion. Network errors (also a stream that drops mid-answer) and 5xx are tried again (3 times); in-stream API errors, invalid JSON and aborts throw at once. */
export async function complete(o: Pick<LoopOptions, 'baseUrl' | 'apiKey' | 'headers' | 'model' | 'signal' | 'maxTokens' | 'fetch' | 'extraBody'>, messages: Msg[], tools: { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }[]): Promise<Answer> {
  const f = o.fetch ?? fetch;
  const body = JSON.stringify({
    model: o.model,
    messages,
    ...(tools.length ? { tools, tool_choice: 'auto' } : {}),
    stream: true,
    stream_options: { include_usage: true },
    ...(o.maxTokens ? { max_tokens: o.maxTokens } : {}),
    ...(o.extraBody ?? {}),
  }, wellFormed);
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await f(chatUrl(o.baseUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream', ...(o.apiKey ? { authorization: `Bearer ${o.apiKey}` } : {}), ...(o.headers ?? {}) },
        body,
        signal: o.signal,
      });
    } catch (e) {
      if (o.signal?.aborted || attempt >= 2) throw e;
      await sleep(1000 * 2 ** attempt, o.signal);
      continue;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      if (res.status >= 500 && attempt < 2) {
        await sleep(1000 * 2 ** attempt, o.signal);
        continue;
      }
      throw new LoopHttpError(res.status, text);
    }
    try {
      return await readStream(res, o.model);
    } catch (e) {
      if (e instanceof LoopHttpError || e instanceof SyntaxError || o.signal?.aborted || attempt >= 2) throw e;
      await sleep(1000 * 2 ** attempt, o.signal);
    }
  }
}

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const on = () => (clearTimeout(t), reject(new Error('aborted')));
    const t = setTimeout(() => (signal?.removeEventListener('abort', on), resolve()), ms);
    signal?.addEventListener('abort', on, { once: true });
  });
}

/** Streamed reasoning_details come in pieces: a piece with the index and type of the last one continues it (its text,
 *  summary or data appended, other fields such as the signature taken over). */
export function mergeDetail(list: unknown[], piece: unknown) {
  const p = piece as Record<string, unknown>;
  const last = list[list.length - 1] as Record<string, unknown> | undefined;
  if (!p || typeof p !== 'object') return;
  if (!last || last.type !== p.type || (last.index ?? 0) !== (p.index ?? 0)) {
    list.push({ ...p });
    return;
  }
  for (const [k, v] of Object.entries(p)) {
    if ((k === 'text' || k === 'summary' || k === 'data') && typeof v === 'string' && typeof last[k] === 'string') last[k] = (last[k] as string) + v;
    else if (v !== null && v !== undefined) last[k] = v;
  }
}

/** The readable reasoning of an answer: the plain reasoning text, else the text or summary of its reasoning_details
 *  (encrypted ones have none). */
export function thoughtText(ans: { reasoning?: string; reasoningDetails?: unknown[] }): string {
  if (ans.reasoning?.trim()) return ans.reasoning.trim();
  return (ans.reasoningDetails ?? [])
    .map((d) => (d && typeof d === 'object' ? ((d as { text?: unknown }).text ?? (d as { summary?: unknown }).summary) : ''))
    .filter((t): t is string => typeof t === 'string' && !!t.trim())
    .join('\n\n')
    .trim();
}

/** Reads an SSE stream (or a plain JSON answer from a server that does not stream) into one answer. */
async function readStream(res: Response, model: string): Promise<Answer> {
  const ans: Answer = { content: '', toolCalls: [], usage: null, finish: null, reasoningDetails: [], reasoning: '' };
  const calls: { id: string; name: string; args: string }[] = [];
  let id = '';
  let usedModel = model;
  const take = (c: Chunk) => {
    if (c.error) throw new LoopHttpError(Number(c.error.code) || 500, c.error.message ?? JSON.stringify(c.error));
    if (c.id) id = c.id;
    if (c.model) usedModel = c.model;
    for (const ch of c.choices ?? []) {
      const d = ch.delta ?? ch.message;
      if (d?.content) ans.content += d.content;
      // Reasoning models (OpenRouter): reasoning_details go back with the assistant message, else some refuse the
      // next call (thought signatures) or lose their thread.
      if (Array.isArray(d?.reasoning_details)) for (const r of d.reasoning_details) mergeDetail(ans.reasoningDetails, r);
      const plain = d?.reasoning ?? d?.reasoning_content;
      if (typeof plain === 'string' && ans.reasoning.length < 200_000) ans.reasoning += plain;
      for (const t of d?.tool_calls ?? []) {
        // A delta without an index (some servers): a new call when it brings a new id, else the last one goes on.
        const last = calls.length - 1;
        const i = t.index ?? (last < 0 || (t.id && calls[last]?.id && t.id !== calls[last].id) ? calls.length : last);
        calls[i] ??= { id: '', name: '', args: '' };
        if (t.id) calls[i].id = t.id;
        if (t.function?.name) calls[i].name += t.function.name;
        if (t.function?.arguments) calls[i].args += t.function.arguments;
      }
      if (ch.finish_reason) ans.finish = ch.finish_reason;
    }
    if (c.usage) {
      const cached = c.usage.prompt_tokens_details?.cached_tokens ?? 0;
      ans.usage = { id, model: usedModel, prompt: c.usage.prompt_tokens ?? 0, completion: c.usage.completion_tokens ?? 0, cached, ...(typeof c.usage.cost === 'number' ? { cost: c.usage.cost } : {}) };
    }
  };
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('event-stream')) take((await res.json()) as Chunk);
  else if (res.body) {
    const dec = new TextDecoder();
    let buf = '';
    for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
      buf += dec.decode(part, { stream: true });
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue; // comments (": OPENROUTER PROCESSING"), event names
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        let c: Chunk;
        try {
          c = JSON.parse(data) as Chunk;
        } catch {
          continue;
        }
        take(c);
      }
    }
  }
  if (ans.usage) ans.usage = { ...ans.usage, id: ans.usage.id || id, model: usedModel };
  ans.toolCalls = calls.filter(Boolean).map((c, i) => ({ id: c.id || `call_${Date.now().toString(36)}_${i}`, type: 'function', function: { name: c.name, arguments: c.args || '{}' } }));
  return ans;
}

// ---- built-in tools ----

const BUILTINS: { name: string; description: string; parameters: Record<string, unknown> }[] = [
  {
    name: 'Bash',
    description: 'Run a shell command (bash -c) in the chat folder. Output (stdout and stderr) is returned, long output cut in the middle. Default timeout 120000 ms, at most 600000. Each call is a new shell: use absolute paths or cd in the same command.',
    parameters: { type: 'object', properties: { command: { type: 'string' }, timeout: { type: 'number', description: 'ms' }, description: { type: 'string', description: 'What it does, 5-10 words' } }, required: ['command'] },
  },
  {
    name: 'Read',
    description: 'Read a text file. Lines come numbered (cat -n). offset: first line (1-based), limit: number of lines (default 2000).',
    parameters: { type: 'object', properties: { file_path: { type: 'string' }, offset: { type: 'number' }, limit: { type: 'number' } }, required: ['file_path'] },
  },
  {
    name: 'Write',
    description: 'Write a file (creates folders, overwrites a file that exists).',
    parameters: { type: 'object', properties: { file_path: { type: 'string' }, content: { type: 'string' } }, required: ['file_path', 'content'] },
  },
  {
    name: 'Edit',
    description: 'Replace exact text in a file. old_string must be found once (or set replace_all). Read the file first.',
    parameters: { type: 'object', properties: { file_path: { type: 'string' }, old_string: { type: 'string' }, new_string: { type: 'string' }, replace_all: { type: 'boolean' } }, required: ['file_path', 'old_string', 'new_string'] },
  },
  {
    name: 'Glob',
    description: 'Find files by a glob pattern (e.g. "src/**/*.ts"), relative to path (default the chat folder). node_modules and .git are skipped.',
    parameters: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string' } }, required: ['pattern'] },
  },
  {
    name: 'Grep',
    description: 'Search file contents with a regular expression (ripgrep when installed, else grep -rnE). Returns file:line:text.',
    parameters: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string' }, glob: { type: 'string', description: 'Only files matching this glob' }, ignore_case: { type: 'boolean' } }, required: ['pattern'] },
  },
  {
    name: 'TodoWrite',
    description: 'Update the step list shown next to the chat. Always send the full ordered list of steps.',
    parameters: {
      type: 'object',
      properties: {
        todos: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              content: { type: 'string' },
              status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
              activeForm: { type: 'string' },
            },
            required: ['content', 'status'],
          },
        },
      },
      required: ['todos'],
    },
  },
];

const cut = (s: string, max = OUT_MAX) => (s.length <= max ? s : `${s.slice(0, max / 2)}\n… [${s.length - max} characters cut] …\n${s.slice(-max / 2)}`);

/** Leave room for the omission note and any error prefix so delivery to the model never cuts the command a second time. */
function commandText(out: string, dropped: number, tail = ''): string {
  const text = out.trimEnd();
  const budget = OUT_MAX - tail.length - 'Error: '.length;
  if (!dropped && text.length <= budget) return text + tail;
  const note = (count: number) => `\n… [${count} characters cut] …\n`;
  const keep = Math.min(text.length, budget - note(dropped + text.length).length);
  const split = Math.ceil(keep / 2);
  return text.slice(0, split) + note(dropped + text.length - keep) + text.slice(text.length - (keep - split)) + tail;
}
const str = (v: unknown) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));

/** After the command's own process exits, output still in the pipes is read this long. A child it started in the
 *  background (`server &`, a daemon) may hold the pipes open for ever: the command counts as done anyway. */
export const DRAIN_MS = 200;

/** Kills a child spawned `detached` with everything in its process group (a child of it holds its pipes too). */
export function killGroup(child: ChildProcess): void {
  try {
    if (child.pid) process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

/** Lets go of a finished command's output: a background child that still writes no longer reaches it (its writes are
 *  read and dropped: no SIGPIPE for it, no full pipe that blocks it), and nothing of it keeps this process waiting. */
export function releasePipes(child: ChildProcess): void {
  for (const p of [child.stdout, child.stderr]) {
    p?.removeAllListeners('data').resume();
    (p as unknown as { unref?: () => void } | null)?.unref?.();
  }
  child.unref();
}

/**
 * Runs a command. It is done when its own process exits (plus a short drain of the pipes), like Claude Code's Bash:
 * a child started in the background keeps running and is not waited for. At the timeout or the abort the whole process
 * group ends (background children too, since the command did not finish).
 */
export function runCommand(cmd: string, args: string[], o: { cwd: string; env?: Record<string, string>; timeoutMs: number; signal?: AbortSignal; shell?: boolean }): Promise<{ out: string; code: number | null; timedOut: boolean; signal?: NodeJS.Signals; dropped: number }> {
  if (o.signal?.aborted) return Promise.resolve({ out: '', code: null, timedOut: false, dropped: 0 });
  return new Promise((resolve) => {
    let out = '';
    // Characters of the middle left out while the output streamed: `cut` counts them in its note.
    let dropped = 0;
    let timedOut = false;
    const child = spawn(cmd, args, { cwd: o.cwd, env: o.env ?? (process.env as Record<string, string>), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const add = (d: string) => {
      out += d;
      if (out.length > OUT_MAX * 4) {
        dropped += out.length - OUT_MAX * 3;
        out = `${out.slice(0, OUT_MAX)}${out.slice(-OUT_MAX * 2)}`;
      }
    };
    child.stdout.setEncoding('utf8').on('data', add);
    child.stderr.setEncoding('utf8').on('data', add);
    const kill = () => killGroup(child);
    const timer = setTimeout(() => ((timedOut = true), kill()), o.timeoutMs);
    o.signal?.addEventListener('abort', kill, { once: true });
    let drain: NodeJS.Timeout | null = null;
    child.on('error', (e) => ((out += String(e.message)), finish(127)));
    // 'close' comes when the pipes close too (no background child holds them); else 'exit' plus the drain.
    child.on('close', (code, signal) => finish(code, signal));
    child.on('exit', (code, signal) => {
      drain = setTimeout(() => finish(code, signal), DRAIN_MS);
    });
    let done = false;
    function finish(code: number | null, signal?: NodeJS.Signals | null) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (drain) clearTimeout(drain);
      o.signal?.removeEventListener('abort', kill);
      releasePipes(child);
      resolve({ out, code, timedOut, dropped, ...(signal ? { signal } : {}) });
    }
  });
}

/** What a binary file is, from its first bytes, for Read's answer: `, a PNG image` or nothing. */
function binaryKind(b: Buffer): string {
  const starts = (sig: number[], at = 0) => sig.every((x, i) => b[at + i] === x);
  if (starts([0x89, 0x50, 0x4e, 0x47])) return ', a PNG image';
  if (starts([0xff, 0xd8, 0xff])) return ', a JPEG image';
  if (starts([0x47, 0x49, 0x46, 0x38])) return ', a GIF image';
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return ', a WebP image';
  if (starts([0x25, 0x50, 0x44, 0x46])) return ', a PDF';
  if (starts([0x50, 0x4b, 0x03, 0x04])) return ', a zip archive (also docx, xlsx, jar)';
  return '';
}

let hasRg: boolean | null = null;

export async function runBuiltin(name: string, a: Record<string, unknown>, o: { cwd: string; env?: Record<string, string>; signal?: AbortSignal }): Promise<ToolResult> {
  const abs = (p: unknown) => {
    const s = str(p);
    if (!s) throw new Error('file_path is missing.');
    return path.resolve(o.cwd, s.replace(/^~(?=\/|$)/, process.env.HOME ?? '~'));
  };
  switch (name) {
    case 'TodoWrite': {
      const list = Array.isArray(a.todos) ? a.todos : [];
      return { text: `Updated step list (${list.length} steps).` };
    }
    case 'Bash': {
      const command = str(a.command);
      if (!command.trim()) return { text: 'command is missing.', isError: true };
      const timeoutMs = Math.min(Math.max(Number(a.timeout) || 120_000, 1000), 600_000);
      const r = await runCommand('bash', ['-c', command], { cwd: o.cwd, env: o.env, timeoutMs, signal: o.signal });
      const tail = r.timedOut ? `\n[timed out after ${timeoutMs} ms]` : r.code === null ? `\n[${r.signal ?? 'cancelled'}]` : r.code ? `\n[exit code ${r.code}]` : '';
      return { text: commandText(r.out, r.dropped, tail) || '(no output)', isError: r.timedOut || r.code !== 0, ...(r.code !== null ? { exitCode: r.code } : {}) };
    }
    case 'Read': {
      const file = abs(a.file_path);
      const bytes = fs.readFileSync(file);
      // A binary file (a NUL byte near the start, git's test) would reach the model as thousands of characters of
      // mojibake: say what it is instead, as Claude Code's Read does for files it cannot show.
      if (bytes.subarray(0, 8000).includes(0)) return { text: `${file} is a binary file (${bytes.length} bytes${binaryKind(bytes)}): Read shows only text. Look at it with Bash (file, xxd, a converter) if you need to.`, isError: true };
      const text = bytes.toString('utf8');
      if (!text) return { text: '(empty file)' };
      // The newline that ends the last line starts no line of its own (cat -n, Claude Code's Read). A CRLF line end
      // shows as a plain one: the model writes \n, and Edit matches that in a CRLF file.
      const lines = text.replace(/\r?\n$/, '').split(/\r?\n/);
      const from = Math.max(1, Number(a.offset) || 1);
      // Past the end is no empty file: a model told so may write over the file.
      if (from > lines.length) return { text: `offset ${from} is past the end of ${file}: it has ${lines.length} line${lines.length === 1 ? '' : 's'}.`, isError: true };
      const n = Math.max(1, Number(a.limit) || 2000);
      const shown = lines.slice(from - 1, from - 1 + n).map((l, i) => `${String(from + i).padStart(6)}\t${l.length > 2000 ? `${l.slice(0, 2000)}…` : l}`);
      const more = from - 1 + n < lines.length ? `\n[${lines.length - (from - 1 + n)} more lines: read on with offset ${from + n}]` : '';
      return { text: cut(shown.join('\n') + more) };
    }
    case 'Write': {
      if (typeof a.content !== 'string') return { text: 'Write requires content as a string.', isError: true };
      const file = abs(a.file_path);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, a.content);
      return { text: `Wrote ${file} (${lineCount(a.content)} lines).` };
    }
    case 'Edit': {
      if (typeof a.old_string !== 'string' || typeof a.new_string !== 'string') return { text: 'Edit requires old_string and new_string as strings.', isError: true };
      if (a.replace_all !== undefined && typeof a.replace_all !== 'boolean') return { text: 'replace_all must be a boolean.', isError: true };
      const file = abs(a.file_path);
      const bytes = fs.readFileSync(file);
      if (!isUtf8(bytes)) return { text: 'Edit requires valid UTF-8. The file was left unchanged.', isError: true };
      const raw = bytes.toString('utf8');
      // A file whose every line ends in CRLF is matched and edited with LF line ends and written back with CRLF, so a
      // multi-line old_string (which the model writes with \n) is found and new lines get the file's own line end.
      const crlf = raw.includes('\r\n') && !/(^|[^\r])\n/.test(raw);
      const lf = (s: string) => (crlf ? s.replace(/\r\n/g, '\n') : s);
      const text = lf(raw);
      const old = lf(a.old_string);
      const neu = lf(a.new_string);
      if (!old) return { text: 'old_string is empty.', isError: true };
      const count = text.split(old).length - 1;
      if (!count) return { text: `old_string not found in ${file}. Read the file and copy the text exactly.`, isError: true };
      if (count > 1 && !a.replace_all) return { text: `old_string is found ${count} times in ${file}: give more context, or set replace_all.`, isError: true };
      const out = a.replace_all ? text.split(old).join(neu) : text.replace(old, () => neu);
      fs.writeFileSync(file, crlf ? out.replace(/\n/g, '\r\n') : out);
      return { text: `Edited ${file} (${a.replace_all ? count : 1} replacement${a.replace_all && count > 1 ? 's' : ''}).` };
    }
    case 'Glob': {
      const base = a.path ? abs(a.path) : o.cwd;
      // An absolute pattern comes back as absolute paths: resolve, not join, keeps them as they are.
      const found = fs.globSync(str(a.pattern), { cwd: base, exclude: (p: string) => /(^|\/)(node_modules|\.git)(\/|$)/.test(p) }) as string[];
      const list = found.filter((f) => !/(^|\/)(node_modules|\.git)\//.test(f)).slice(0, 500);
      return { text: list.length ? list.map((f) => path.resolve(base, f)).join('\n') + (found.length > 500 ? `\n[${found.length - 500} more]` : '') : 'No files found.' };
    }
    case 'Grep': {
      const where = a.path ? abs(a.path) : o.cwd;
      hasRg ??= (await runCommand('rg', ['--version'], { cwd: o.cwd, timeoutMs: 5000 })).code === 0;
      const args = hasRg
        ? ['-n', '--no-heading', '--max-columns', '400', ...(a.ignore_case ? ['-i'] : []), ...(a.glob ? ['--glob', str(a.glob)] : []), '-e', str(a.pattern), where]
        : ['-rnE', '--exclude-dir=node_modules', '--exclude-dir=.git', ...(a.ignore_case ? ['-i'] : []), ...(a.glob ? [`--include=${str(a.glob)}`] : []), '-e', str(a.pattern), where];
      const r = await runCommand(hasRg ? 'rg' : 'grep', args, { cwd: o.cwd, timeoutMs: 60_000, signal: o.signal });
      if (r.timedOut || r.code === null) return { text: commandText(r.out, r.dropped, `\n[${r.timedOut ? 'timed out' : r.signal ?? 'cancelled'}]`), isError: true };
      if (r.code === 1 && !r.out.trim()) return { text: 'No matches.' };
      return { text: commandText(r.out, r.dropped) || 'No matches.', isError: r.code > 1 };
    }
  }
  return { text: `Unknown tool ${name}.`, isError: true };
}

// ---- compaction ----

const SUMMARY_SYSTEM = 'You write the handover summary of a coding agent\'s conversation, so the agent can go on with it after the older messages are gone. Keep: the goal and every instruction of the person, decisions made, files changed (paths) and why, commands that matter and their results, what is done, what is still open and the next step. Leave out chatter and full file contents. Plain text, at most about 1500 words.';

/** Rough token count of messages (4 characters a token) when no usage came yet. */
export const estimate = (messages: Msg[]) => Math.ceil(JSON.stringify(messages).length / 4);

/** Messages as text for the summary, the oldest cut first when it does not fit. */
function asText(messages: Msg[], max: number): string {
  const parts = messages.map((m) => {
    if (m.role === 'tool') return `[tool result] ${cut(m.content, 2000)}`;
    if (m.role === 'assistant') return `[agent] ${m.content ?? ''}${m.tool_calls?.length ? ` ${m.tool_calls.map((c) => `[calls ${c.function.name} ${cut(c.function.arguments, 600)}]`).join(' ')}` : ''}`;
    return `[${m.role === 'user' ? 'person' : m.role}] ${m.content}`;
  });
  let text = parts.join('\n\n');
  if (text.length > max) text = `[… earlier part cut …]\n${text.slice(-max)}`;
  return text;
}

/**
 * Replaces the older part of the session with a summary. The current turn (from its last person message on) stays,
 * unless it alone is the bulk: then everything is summarized and the agent is told to go on. Returns the sizes.
 */
export async function compactSession(o: LoopOptions, s: Session, instructions = ''): Promise<{ before: number; after: number; summary: string } | null> {
  if (s.messages.length < 2) return null;
  // The sizes the chat shows: the whole context, the system prompt (and tools, roughly) included.
  const fixed = Math.ceil(o.system.length / 4) + 2000;
  const before = estimate(s.messages) + fixed;
  let last = -1;
  for (let i = s.messages.length - 1; i >= 0; i--) if (s.messages[i].role === 'user') {
    last = i;
    break;
  }
  const window = o.contextWindow ?? DEFAULT_WINDOW;
  const keepTail = last > 0 && estimate(s.messages.slice(last)) < window * 0.3;
  const head = keepTail ? s.messages.slice(0, last) : s.messages;
  const tail = keepTail ? s.messages.slice(last) : [];
  const text = asText(head, Math.floor(window * 0.5 * 4));
  const focus = instructions.trim() ? `Focus on: ${instructions.trim()}\n\n` : '';
  const ans = await complete({ ...o, maxTokens: 4000 }, [
    { role: 'system', content: SUMMARY_SYSTEM },
    { role: 'user', content: `The conversation so far:\n\n${text}\n\n${focus}Write the summary now.` },
  ], []);
  if (ans.usage) o.onUsage?.(uniqueUsage(ans.usage, `${s.id}:compact:${Date.now().toString(36)}`));
  const summary = ans.content.trim();
  if (!summary) return null;
  const note: Msg = { role: 'user', content: `[Taskdesk: the earlier part of this conversation was compacted. Its summary:\n${summary}\n]${keepTail ? '' : '\n\nGo on with the task from where the summary ends.'}` };
  s.messages = keepTail ? [note, { role: 'assistant', content: 'Understood.' }, ...tail] : [note];
  const after = estimate(s.messages) + fixed;
  o.onCompact?.(before, after, summary);
  return { before, after, summary };
}

// ---- the loop ----

/** A usage row's id that no other call shares: the API's id (Ollama's repeat across calls, some send none) plus the
 *  session and the call. */
const uniqueUsage = (u: LoopUsage, call: string): LoopUsage => ({ ...u, id: `${u.id || 'call'}:${call}` });

/** Races a promise against the abort: Stop ends a tool call that hangs (a connector that never answers). */
function orAbort<T>(p: Promise<T>, signal: AbortSignal | undefined, stopped: T): Promise<T> {
  if (!signal) return p;
  if (signal.aborted) return Promise.resolve(stopped);
  return new Promise<T>((resolve, reject) => {
    const on = () => resolve(stopped);
    signal.addEventListener('abort', on, { once: true });
    p.then(
      (v) => (signal.removeEventListener('abort', on), resolve(v)),
      (e) => (signal.removeEventListener('abort', on), reject(e)),
    );
  });
}

const CUT_NOTE = '\n\n[Taskdesk: this answer was cut: the model reached its output limit.]';

/** One turn: `message` from the person (or Taskdesk), then model and tools until the model answers without tools. */
export async function runLoop(o: LoopOptions, message: string, sessionId: string): Promise<LoopResult> {
  const s = loadSession(o.sessionFile, sessionId);
  const window = o.contextWindow ?? DEFAULT_WINDOW;
  const limit = Math.floor(window * (o.compactAt ?? 0.75));
  const save = () => saveSession(o.sessionFile, s);
  const compactMatch = message.trim().match(/^\/compact(?:\s+([\s\S]*))?$/);
  if (compactMatch) {
    await compactSession(o, s, compactMatch[1] ?? '');
    save();
    return { lastText: '', steps: 0, stopped: 'end', sessionId: s.id };
  }
  s.messages.push({ role: 'user', content: message });
  save();
  const ext = new Map((o.tools ?? []).map((t) => [t.name, t]));
  const builtins = o.builtins === false ? [] : BUILTINS;
  const tools = [...builtins, ...(o.tools ?? [])].map((t) => ({ type: 'function' as const, function: { name: t.name, description: t.description.slice(0, 1024), parameters: t.parameters } }));
  const builtinNames = new Set(builtins.map((t) => t.name));
  // The part of every call compaction cannot shrink: the system prompt and the tools.
  const fixed = Math.ceil((o.system.length + JSON.stringify(tools).length) / 4);
  let used = estimate(s.messages) + fixed;
  // The messages' size right after the last compaction: the next one only when they grew a tenth of the window since.
  let compactedAt = -Infinity;
  let lastText = '';
  const max = o.maxSteps ?? 150;
  const turn = Date.now().toString(36);
  for (let step = 0; step < max; step++) {
    if (o.signal?.aborted) return { lastText, steps: step, stopped: 'aborted', sessionId: s.id };
    // Compact when the whole call nears the window and the messages are what fills it (a big system prompt or many
    // tools alone are no reason; a summary would not make them smaller), at most once per step.
    const messages = Math.max(0, used - fixed);
    if (used > limit && messages > window * 0.2 && messages > compactedAt + window * 0.1 && s.messages.length > 2) {
      const c = await compactSession(o, s);
      // An empty summary waits for the same growth as one that worked, counted from the size that asked for it
      // (the estimate can be far below it), else every step pays for another.
      compactedAt = c ? estimate(s.messages) : messages;
      if (c) {
        used = compactedAt + fixed;
        save();
      }
    }
    const ans = await complete(o, [{ role: 'system', content: o.system }, ...s.messages], tools);
    if (ans.usage) {
      o.onUsage?.(uniqueUsage(ans.usage, `${s.id}:${turn}:${step}`));
      used = ans.usage.prompt + ans.usage.completion;
      o.onContext?.(used, window);
    } else used = estimate(s.messages) + fixed + Math.ceil(ans.content.length / 4);
    const wasCut = ans.finish === 'length';
    // A truncated completion is incomplete even if its tool arguments parse. Drop its calls from the session too.
    const toolCalls = wasCut ? [] : ans.toolCalls;
    const text = ans.content.trim() + (wasCut ? CUT_NOTE : '');
    // OpenRouter's reasoning_details (thought signatures) go back with the message; plain reasoning text does not
    // (servers that do not know the field may refuse it).
    const reasoning = ans.reasoningDetails.length ? { reasoning_details: ans.reasoningDetails } : {};
    // An empty answer without tool calls is not kept: APIs refuse an assistant message without content.
    if (toolCalls.length) s.messages.push({ role: 'assistant', content: ans.content || null, tool_calls: toolCalls, ...reasoning });
    else if (ans.content) s.messages.push({ role: 'assistant', content: ans.content, ...reasoning });
    save();
    const thought = thoughtText(ans);
    if (thought) o.onThought?.(thought);
    if (text) {
      lastText = text;
      o.onText?.(text);
    }
    const appendIncoming = () => {
      if (o.signal?.aborted) return false;
      const incoming = o.takeMessages?.() ?? [];
      if (!incoming.length) return false;
      for (const msg of incoming) {
        s.messages.push({ role: 'user', content: msg });
        used += Math.ceil(msg.length / 4);
      }
      save();
      return true;
    };
    if (!toolCalls.length) {
      if (appendIncoming()) continue;
      return { lastText, steps: step + 1, stopped: 'end', sessionId: s.id };
    }
    for (const c of toolCalls) {
      let args: Record<string, unknown> = {};
      let result: ToolResult;
      const name = c.function.name;
      const display = ext.has(name) ? (ext.get(name) as ExternalTool & { display?: string }).display ?? name : name;
      try {
        const parsed = JSON.parse(c.function.arguments || '{}') as unknown;
        args = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
        o.onTool?.(c.id, display, args);
        const stopped = { text: 'Stopped by the person.', isError: true };
        const known = builtinNames.has(name) || ext.has(name);
        const g = known && o.guard && !o.signal?.aborted ? await o.guard(display, args) : null;
        if (g?.input) args = g.input;
        if (o.signal?.aborted) result = stopped;
        else if (g?.block) result = { text: g.block, isError: true };
        else if (builtinNames.has(name)) result = await runBuiltin(name, args, { cwd: o.cwd, env: o.env, signal: o.signal });
        else if (ext.has(name)) result = await orAbort(ext.get(name)!.call(args), o.signal, stopped);
        else result = { text: `There is no tool "${name}". Use one of: ${[...builtinNames, ...ext.keys()].join(', ')}.`, isError: true };
      } catch (e) {
        if (!(e instanceof SyntaxError)) o.onTool?.(c.id, display, args);
        result = { text: e instanceof SyntaxError ? `The arguments are not valid JSON (${e.message}). Call the tool again with a JSON object.` : `Error: ${(e as Error).message}`, isError: true };
      }
      o.onTool?.(c.id, display, args, result);
      s.messages.push({ role: 'tool', tool_call_id: c.id, content: cut(result.isError ? `Error: ${result.text}` : result.text) });
      used += Math.ceil(Math.min(result.text.length, OUT_MAX) / 4);
      save();
    }
    appendIncoming();
  }
  return { lastText, steps: max, stopped: 'max_steps', sessionId: s.id };
}

/** One question without tools or a kept session (the orchestrator, summaries). */
export async function askOnce(o: Pick<LoopOptions, 'baseUrl' | 'apiKey' | 'headers' | 'model' | 'signal' | 'fetch' | 'onUsage' | 'maxTokens' | 'extraBody'>, system: string, prompt: string): Promise<string> {
  const ans = await complete(o, [{ role: 'system', content: system }, { role: 'user', content: prompt }], []);
  if (ans.usage) o.onUsage?.(uniqueUsage(ans.usage, `once:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`));
  return ans.content.trim();
}
