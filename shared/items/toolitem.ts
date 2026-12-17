// One item model for the agent's tool calls, the same for every engine (Claude Code, Codex, Antigravity/ACP, Taskdesk's
// own loop): what kind of step it is (`act`), one short human line (`label`, past tense, never JSON, never a raw tool
// id), an icon name and, for an integration, its pretty name (`source`). Pure: the server sets these on every tool event
// when it is made and fills them in for old stored events when they are read (server/store.ts `withToolItem`); the
// clients only render them (web/ToolSteps.tsx, ios/Taskdesk/ToolSteps.swift, android/…/ui/ToolSteps.kt).
//
// The label is English; each client shows it in the person's language from `labelKey` + `labelVars` (+ `labelSub`, a
// label inside a label, for cua_mac's run_steps). Every key is in TOOL_LABEL_KEYS and has German on every platform
// (shared/items/toolitem.test.ts checks the web, iOS and Android dictionaries).
// Tests: shared/items/toolitem.test.ts.
import { stepTime } from './stepsub.ts';

export type ToolAct = 'command' | 'read' | 'edit' | 'search' | 'web' | 'browser' | 'computer' | 'agent' | 'skill' | 'plan' | 'think' | 'tool';
export type ToolIcon = 'terminal' | 'file' | 'pencil' | 'search' | 'globe' | 'cursor' | 'monitor' | 'robot' | 'sparkle' | 'list' | 'plug' | 'wrench';
export type LabelPart = { key: string; vars?: Record<string, string> };
export type ToolItem = {
  act: ToolAct;
  /** English, at most LABEL_MAX characters. */
  label: string;
  labelKey: string;
  labelVars?: Record<string, string>;
  /** Fills `{sub}` of labelKey: a label of its own, translated first. */
  labelSub?: LabelPart;
  icon: ToolIcon;
  source?: { name: string };
  /** Not a step in the chat: the plan's bookkeeping and tool loading (QUIET_TOOLS). */
  quiet?: true;
};
/** What toolItem reads of a tool event. `input` is the tool's input as stored (JSON text, maybe cut at 4000
 *  characters) or already an object. */
export type ToolLike = { name: string; input?: unknown; summary?: string; file?: string };

export const LABEL_MAX = 120;

export const ACT_ICON: Record<ToolAct, ToolIcon> = {
  command: 'terminal', read: 'file', edit: 'pencil', search: 'search', web: 'globe', browser: 'cursor',
  computer: 'monitor', agent: 'robot', skill: 'sparkle', plan: 'list', think: 'sparkle', tool: 'wrench',
};

/** Every label key toolItem can give (each needs German on the web, iOS and Android). */
export const TOOL_LABEL_KEYS = [
  'Ran {command}', 'Ran a command', 'Ran {command} on the computer', 'Ran a command on the computer', 'Read the output of a command', 'Stopped a command',
  'Read {file}', 'Read a file', 'Listed {path}', 'Listed files',
  'Edited {file}', 'Created {file}', 'Deleted {file}', 'Edited {n} files', 'Edited a file',
  'Searched “{query}”', 'Searched files', 'Searched the web for “{query}”', 'Searched the web', 'Opened {host}', 'Opened a page',
  'Clicked “{target}”', 'Clicked in the page', 'Clicked in {app}', 'Clicked in a window',
  'Typed in “{target}”', 'Typed “{text}”', 'Typed in the page', 'Typed in a window', 'Pressed {key}', 'Took a screenshot', 'Read the page',
  'Read the window', 'Looked at the screen', 'Scrolled', 'Hovered', 'Dragged', 'Waited for “{text}”', 'Waited',
  'Ran a script in the page', 'Listed the tabs', 'Switched tabs', 'Closed a tab', 'Resized the page', 'Uploaded {file}',
  'Answered a dialog', 'Read the console', 'Read network requests', 'Went back', 'Went forward', 'Reloaded the page',
  'Used the browser: {what}', 'Opened {app}', 'Quit {app}', 'Listed windows', 'Checked the window', '{sub} and {n} more steps', '{sub} and 1 more step',
  'Did {n} steps on the computer', 'Used the computer', 'Used the computer: {what}', 'Copied to the clipboard', 'Read the clipboard', 'Moved a window',
  'Started a subagent: {what}', 'Started a subagent', 'Messaged a subagent: {what}', 'Messaged a subagent', 'Used the {name} skill', 'Used a skill', 'Ran /{name}',
  'Updated the plan', 'Added a step: {what}', 'Read the plan', 'Proposed a plan', 'Asked you',
  'Loaded tools', 'Used {server}: {what}', 'Used {server}', '{what}', '{what}: {detail}',
  'Reported done', 'Saved a memory', 'Searched memory', 'Read a memory', 'Forgot a memory', 'Renamed the chat', 'Scheduled a run',
  'Shared port {port}', 'Filled a login', 'Listed logins', 'Got a sign-in code', 'Got an SMS code', 'Reacted', 'Showed a widget',
  'Closed a card', 'Listed chats', 'Read a chat', 'Told another chat', 'Switched the account', 'Switched the model', 'Called Taskdesk: {what}',
  'Used Taskdesk: {what}', 'Thought for {time}', 'Thought',
] as const;

/** The agent's thinking as a step (every engine; server/thinking.ts makes it): this tool name, its input `{ms}` (how long
 *  it thought, when the engine says it), its result the thinking text. Shown only opened, never on the closed line. */
export const THINKING_TOOL = 'Thinking';
export const isThinking = (ev: { kind?: string; name?: string }) => ev.name === THINKING_TOOL && (ev.kind === undefined || ev.kind === 'tool');

/** The working line's words for a step (present tense, "Running pnpm test") by its label key; a key without one
 *  keeps its own words. Each needs German on the web, iOS and Android (shared/items/toolitem.test.ts). */
export const NOW_KEYS: Record<string, string> = {
  'Ran {command}': 'Running {command}',
  'Ran a command': 'Running a command',
  'Ran {command} on the computer': 'Running {command} on the computer',
  'Ran a command on the computer': 'Running a command on the computer',
  'Read {file}': 'Reading {file}',
  'Read a file': 'Reading a file',
  'Listed {path}': 'Listing {path}',
  'Listed files': 'Listing files',
  'Edited {file}': 'Editing {file}',
  'Created {file}': 'Creating {file}',
  'Edited a file': 'Editing a file',
  'Edited {n} files': 'Editing {n} files',
  'Searched “{query}”': 'Searching “{query}”',
  'Searched files': 'Searching files',
  'Searched the web for “{query}”': 'Searching the web for “{query}”',
  'Searched the web': 'Searching the web',
  'Opened {host}': 'Opening {host}',
  'Opened a page': 'Opening a page',
  'Clicked “{target}”': 'Clicking “{target}”',
  'Clicked in the page': 'Clicking in the page',
  'Clicked in {app}': 'Clicking in {app}',
  'Clicked in a window': 'Clicking in a window',
  'Typed in “{target}”': 'Typing in “{target}”',
  'Typed in the page': 'Typing in the page',
  'Typed in a window': 'Typing in a window',
  'Took a screenshot': 'Taking a screenshot',
  'Read the page': 'Reading the page',
  'Started a subagent: {what}': 'Running a subagent: {what}',
  'Started a subagent': 'Running a subagent',
  'Used the {name} skill': 'Using the {name} skill',
  'Used {server}: {what}': 'Using {server}: {what}',
  'Used {server}': 'Using {server}',
};

/** What the working line says of a step: the item's label in present tense (NOW_KEYS), its English `text` filled in. */
export function nowItem(ev: ToolLike): { text: string; key: string; vars?: Record<string, string>; sub?: LabelPart } {
  const it = toolItem(ev);
  const key = NOW_KEYS[it.labelKey] ?? it.labelKey;
  return { text: cut(one(labelText({ key, vars: it.labelVars, sub: it.labelSub })), LABEL_MAX), key, ...(it.labelVars ? { vars: it.labelVars } : {}), ...(it.labelSub ? { sub: it.labelSub } : {}) };
}

/** Steps that are no step in the chat: the plan's bookkeeping and tool loading (the plan card above the reply box shows
 *  the plan). The server marks them `quiet` (toolItem), so the apps need no list of their own. */
export const QUIET_TOOLS = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'ToolSearch']);

// ---- small helpers ----

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

/** Cut to `max` characters with "…", never through an emoji or a surrogate pair. */
export function cut(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}
const one = (s: string) => s.replace(/\s+/g, ' ').trim();

/** A home folder as ~ (macOS /Users/x, Linux /home/x and /root). */
export const tildify = (p: string) => p.replace(/^\/Users\/[^/\s]+(?=\/|$)/, '~').replace(/^\/home\/[^/\s]+(?=\/|$)/, '~').replace(/^\/root(?=\/|$)/, '~');

/** The last part of a path ("web/Chat.tsx" → "Chat.tsx"; a folder keeps its name). */
export function baseName(p: string): string {
  const clean = p.trim().replace(/[\\/]+$/, '');
  if (!clean) return p.trim();
  const i = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  return i < 0 ? clean : clean.slice(i + 1) || clean;
}

/** The host of a URL without "www." ("https://www.example.com/a" → "example.com"); a file URL gives its file name. */
export function hostOf(url: string): string {
  const u = url.trim();
  try {
    const p = new URL(/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : `https://${u}`);
    if (p.protocol === 'file:') return baseName(decodeURIComponent(p.pathname));
    if (p.protocol === 'about:' || p.protocol === 'data:' || p.protocol === 'chrome:') return cut(u, 40);
    return p.host.replace(/^www\./, '') || cut(u, 60);
  } catch {
    return cut(u, 60);
  }
}

/** The tool's input as an object (or array). Stored inputs are JSON text cut at 4000 characters: a cut one still gives
 *  its top-level string and number fields that came before the cut. Anything else gives {}. */
export function parseInput(input: unknown): Record<string, unknown> | unknown[] {
  if (isObj(input) || Array.isArray(input)) return input;
  if (typeof input !== 'string' || !input.trim()) return {};
  try {
    const v = JSON.parse(input);
    return isObj(v) || Array.isArray(v) ? v : {};
  } catch {
    const out: Record<string, unknown> = {};
    // "key": "value" or "key": 12, at any depth (a cut input most often holds the fields it starts with).
    for (const m of input.matchAll(/"([A-Za-z_][\w-]*)"\s*:\s*(?:"((?:[^"\\]|\\.)*)"|(-?\d+(?:\.\d+)?|true|false))/g)) {
      if (m[1] in out) continue;
      if (m[2] !== undefined) {
        try {
          out[m[1]] = JSON.parse(`"${m[2]}"`);
        } catch {
          out[m[1]] = m[2];
        }
      } else out[m[1]] = m[3] === 'true' ? true : m[3] === 'false' ? false : Number(m[3]);
    }
    return out;
  }
}

/** A field by any of its spellings: case and _ / - do not count (file_path = FilePath = filePath). */
function field(o: Record<string, unknown>, ...names: string[]): unknown {
  const norm = (k: string) => k.toLowerCase().replace(/[_-]/g, '');
  const want = names.map(norm);
  for (const w of want) for (const k of Object.keys(o)) if (norm(k) === w && o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k];
  return undefined;
}
const sfield = (o: Record<string, unknown>, ...names: string[]) => {
  const v = field(o, ...names);
  if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v.join(' ');
  return str(v);
};

// ---- shell commands ----

/** A command without its wrappers (`bash -lc '…'`, `cd x &&`, `env A=1`, `sudo`, `timeout 60`, `nice`, `time`,
 *  `set -e;`), all lines. */
export function shellUnwrap(command: string): string {
  let s = command.trim();
  for (let i = 0; i < 12; i++) {
    const before = s;
    // bash -lc 'x' / /bin/zsh -c "x" / sh -c x
    const wrap = s.match(/^(?:\/\S*\/)?(?:ba|z|da|k)?sh\s+(?:-[a-zA-Z]+\s+)*-[a-zA-Z]*c\s+([\s\S]+)$/);
    if (wrap) s = unquote(wrap[1].trim());
    s = s.replace(/^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*/, '');
    s = s.replace(/^set\s+[-+][a-zA-Z]+(?:\s+-o)?(?:\s+[a-z]+)*\s*(?:&&|;|\n)\s*/, '');
    s = s.replace(/^(?:source|\.)\s+\S+\s*(?:&&|;)\s*/, '');
    s = s.replace(/^export\s+[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*)\s*(?:&&|;)\s*/, '');
    s = s.replace(/^env(?:\s+-(?:u\s*\S+|[a-zA-Z]+))*\s+/, '');
    s = s.replace(/^(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*)\s+)+(?=\S)/, '');
    s = s.replace(/^sudo(?:\s+(?:-[ugCDhpRrTt]\s*\S+|-{1,2}[a-zA-Z-]+(?:=\S+)?))*\s+/, '');
    s = s.replace(/^timeout(?:\s+-{1,2}[a-zA-Z-]+(?:[= ]\S+)?)*\s+\d+(?:\.\d+)?[smhd]?\s+/, '');
    s = s.replace(/^(?:nice(?:\s+-n\s*-?\d+|\s+-\d+)?|time|exec|command|nohup)\s+/, '');
    s = s.trim();
    if (s === before) break;
  }
  return s;
}

const codeLines = (s: string) => s.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));

/** A line that only sets the scene for the next ones (`cd x`, `export A=…`, `set -e`, `source f`, `A=1`). */
const PREAMBLE = /^(?:cd\s+(?:"[^"]*"|'[^']*'|\S+)|export\s+[A-Za-z_]\w*=.*|set\s+[-+][a-zA-Z]+(?:\s+-o\s+\w+)*|(?:source|\.)\s+\S+|[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*))\s*;?$/;

/** The lines that do the work: wrappers dropped (shellUnwrap), and scene-setting lines before the first real one. */
function workLines(command: string): string[] {
  const lines = codeLines(shellUnwrap(command));
  let i = 0;
  while (i < lines.length - 1 && PREAMBLE.test(lines[i])) i++;
  return i ? [shellUnwrap(lines[i]), ...lines.slice(i + 1)] : lines;
}

/** The command a person would recognise: wrappers dropped (shellUnwrap), first working line only. */
export function shellCore(command: string): string {
  return (workLines(command)[0] ?? '').replace(/\s*\\$/, '').trim();
}

function unquote(s: string): string {
  if (s.length >= 2 && ((s[0] === "'" && s.endsWith("'")) || (s[0] === '"' && s.endsWith('"')))) {
    const inner = s.slice(1, -1);
    return s[0] === "'" ? inner.replace(/'\\''/g, "'") : inner.replace(/\\(["\\$`])/g, '$1');
  }
  return s;
}

// ---- names ----

/** `mcp__<server>__<tool>` (Claude Code, Codex), `mcp_<server>_<tool>` is not split here (the engine does it). */
export function splitMcp(name: string): { server: string; tool: string } | null {
  const m = name.match(/^mcp__(.+?)__(.+)$/);
  return m ? { server: m[1], tool: m[2] } : null;
}

const PRETTY: Record<string, string> = {
  github: 'GitHub', gitlab: 'GitLab', linear: 'Linear', slack: 'Slack', notion: 'Notion', google: 'Google', gmail: 'Gmail',
  gdrive: 'Google Drive', hubspot: 'HubSpot', cloudflare: 'Cloudflare', vercel: 'Vercel', stripe: 'Stripe', sentry: 'Sentry',
  qonto: 'Qonto', calcom: 'Cal.com', resend: 'Resend', lovable: 'Lovable', figma: 'Figma', jira: 'Jira', atlassian: 'Atlassian',
  asana: 'Asana', airtable: 'Airtable', supabase: 'Supabase', postgres: 'Postgres', sqlite: 'SQLite', context7: 'Context7',
  playwright: 'Playwright', puppeteer: 'Puppeteer', chrome: 'Chrome', 'chrome-devtools': 'Chrome', browser: 'Browser',
  'browser-mac': 'Browser', 'claude-in-chrome': 'Chrome', 'cua-mac': 'Computer', 'cua-driver': 'Computer', cua: 'Computer',
  'computer-use': 'Computer', taskdesk: 'Taskdesk', memory: 'Memory', filesystem: 'Files', fetch: 'Fetch', twilio: 'Twilio',
  telnyx: 'Telnyx', shopify: 'Shopify', paypal: 'PayPal', intercom: 'Intercom', zendesk: 'Zendesk', dropbox: 'Dropbox', box: 'Box',
  monday: 'monday.com', clickup: 'ClickUp', todoist: 'Todoist', trello: 'Trello', discord: 'Discord', telegram: 'Telegram',
  whatsapp: 'WhatsApp', openai: 'OpenAI', posthog: 'PostHog', datadog: 'Datadog', grafana: 'Grafana', neon: 'Neon', aws: 'AWS',
  azure: 'Azure', gcp: 'Google Cloud', firebase: 'Firebase', mongodb: 'MongoDB', redis: 'Redis', docker: 'Docker', kubernetes: 'Kubernetes',
};

/** The pretty name of an MCP server ("claude_ai_Linear" → "Linear", "google-work" → "Google", "my_crm" → "My crm"). */
export function prettyServer(server: string): string {
  const s = server.replace(/^claude_ai_/i, '').replace(/^plugin_[^_]+_/i, '');
  const key = s.toLowerCase().replace(/_/g, '-');
  if (PRETTY[key]) return PRETTY[key];
  const head = key.split('-')[0];
  if (PRETTY[head]) return PRETTY[head];
  const words = s.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  if (!words) return server;
  // A name with capitals of its own ("Linear", "HubSpot") stays as it is; a lower-case one gets a capital first letter.
  return /[A-Z]/.test(words) ? words : words.charAt(0).toUpperCase() + words.slice(1);
}

/** Tool words for people ("create_issue" → "create issue", "getEvents" → "get events", "hubspot-list-objects" under
 *  hubspot → "list objects"). */
export function humanize(tool: string, server?: string): string {
  let s = tool.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_\-.:/]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  if (server) {
    const lead = server.replace(/^claude_ai_/i, '').toLowerCase().split(/[_-]/)[0];
    if (lead && s.startsWith(`${lead} `)) s = s.slice(lead.length + 1);
  }
  return s;
}
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

const BROWSER_SERVER = /^(?:browser|browser[_-]\w+|chrome[_-]?devtools.*|claude[_-]in[_-]chrome|claude_browser|playwright.*|puppeteer.*|chrome)$/i;
const COMPUTER_SERVER = /^(?:cua(?:[_-]\w+)?|computer[_-]?use.*|computer)$/i;

// ---- the item ----

type Draft = { act: ToolAct; key: string; vars?: Record<string, string>; sub?: LabelPart; icon?: ToolIcon; source?: string };

const fillKey = (key: string, vars?: Record<string, string>) => key.replace(/\{(\w+)\}/g, (m, k: string) => (vars && k in vars ? vars[k] : m));

/** The English text of a label part. */
export function labelText(p: LabelPart & { sub?: LabelPart }): string {
  const vars = { ...(p.vars ?? {}) };
  if (p.sub) vars.sub = labelText(p.sub);
  return fillKey(p.key, vars);
}

function finish(d: Draft): ToolItem {
  const vars = d.vars && Object.keys(d.vars).length ? d.vars : undefined;
  const label = cut(one(labelText({ key: d.key, vars, sub: d.sub })), LABEL_MAX);
  return {
    act: d.act,
    label,
    labelKey: d.key,
    ...(vars ? { labelVars: vars } : {}),
    ...(d.sub ? { labelSub: d.sub } : {}),
    icon: d.icon ?? (d.source && d.act === 'tool' ? 'plug' : ACT_ICON[d.act]),
    ...(d.source ? { source: { name: d.source } } : {}),
  };
}

/** A short value for a label: one line, cut. */
const v = (s: string, max = 80) => cut(one(s), max);

/** act, label, icon and source of one tool call. Never throws; never JSON. */
export function toolItem(ev: ToolLike): ToolItem {
  try {
    const item = finish(draft(ev));
    return QUIET_TOOLS.has(ev.name) ? { ...item, quiet: true } : item;
  } catch {
    return finish({ act: 'tool', key: '{what}', vars: { what: cap(humanize(ev.name || 'tool')) || 'Tool' } }); // i18n-ignore: tool words, like a tool's name
  }
}

function draft(ev: ToolLike, depth = 0): Draft {
  const name = ev.name || '';
  const parsed = parseInput(ev.input);
  const o: Record<string, unknown> = Array.isArray(parsed) ? {} : parsed;
  const inner = wrapped(name, o);
  if (inner && depth < 3) return draft({ name: inner.name, input: inner.input, summary: ev.summary }, depth + 1);
  const mcp = splitMcp(name);
  if (mcp) return mcpDraft(mcp.server, mcp.tool, o);
  const bare = name.match(/^mcp__(.+?)__$/);
  if (bare) return mcpDraft(bare[1], '', o);
  // Antigravity's taskdesk tools come as mcp_taskdesk_<tool> (the engine skips them; old events may have them).
  const td = name.match(/^mcp_taskdesk_(.+)$/) ?? name.match(/^taskdesk__(.+)$/);
  if (td) return taskdeskDraft(td[1], o);
  const known = builtin(name, o, parsed, ev) ?? (typeof o.variant === 'string' && o.variant !== name ? builtin(o.variant, o, parsed, ev) : null);
  if (known) return known;
  if (TASKDESK_TOOLS[name]) return taskdeskDraft(name, o);
  return byShape(name, o, ev);
}

/** A tool that only carries another one: the connector gateway's `call_tool` ({server, tool, arguments}) and a model's
 *  `use_tool` ({tool_name, tool_input}). The step is the inner tool. */
function wrapped(name: string, o: Record<string, unknown>): { name: string; input: unknown } | null {
  const gate = splitMcp(name);
  if (gate && /^connectors?$/i.test(gate.server) && gate.tool === 'call_tool') {
    const server = str(o.server);
    const tool = str(o.tool);
    if (!server) return null;
    return { name: tool ? `mcp__${server}__${tool}` : `mcp__${server}__`, input: isObj(o.arguments) ? o.arguments : {} }; // i18n-ignore: a tool id, never shown
  }
  if (name === 'use_tool' || o.variant === 'UseTool') {
    const inner = str(o.tool_name) || str(o.name);
    if (inner && inner !== name) return { name: inner, input: isObj(o.tool_input) ? o.tool_input : isObj(o.input) ? o.input : {} };
  }
  return null;
}

/** Claude Code's own tools (and the names the other engines map theirs to). */
function builtin(name: string, o: Record<string, unknown>, parsed: Record<string, unknown> | unknown[], ev: ToolLike): Draft | null {
  const file = () => sfield(o, 'file_path', 'notebook_path', 'path', 'target_file', 'absolute_path', 'AbsolutePath', 'TargetFile', 'filename') || ev.file || '';
  switch (name) {
    case THINKING_TOOL: {
      const ms = o.ms;
      return typeof ms === 'number' && Number.isFinite(ms) && ms >= 500 ? { act: 'think', key: 'Thought for {time}', vars: { time: stepTime(ms) } } : { act: 'think', key: 'Thought' };
    }
    case 'Bash':
    case 'shell':
    case 'local_shell':
    case 'exec_command':
      return commandDraft(o);
    case 'BashOutput':
    case 'TaskOutput':
    case 'get_command_or_subagent_output':
      return { act: 'command', key: 'Read the output of a command' };
    case 'KillShell':
    case 'KillBash':
    case 'TaskStop':
      return { act: 'command', key: 'Stopped a command' };
    case 'SendMessage': {
      const d = sfield(o, 'summary');
      return d ? { act: 'agent', key: 'Messaged a subagent: {what}', vars: { what: v(d) } } : { act: 'agent', key: 'Messaged a subagent' };
    }
    case 'Read':
    case 'NotebookRead': {
      const f = file();
      return f ? { act: 'read', key: 'Read {file}', vars: { file: v(baseName(f)) } } : { act: 'read', key: 'Read a file' };
    }
    case 'LS': {
      const p = sfield(o, 'path');
      return p ? { act: 'read', key: 'Listed {path}', vars: { path: v(baseName(tildify(p))) } } : { act: 'read', key: 'Listed files' };
    }
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
    case 'apply_patch':
      if (Array.isArray(parsed)) return changesDraft(parsed);
      return fileDraft('Edited {file}', file());
    case 'Write':
      return fileDraft('Created {file}', file());
    case 'Grep':
    case 'Glob': {
      const q = sfield(o, 'pattern', 'query', 'glob');
      return q ? { act: 'search', key: 'Searched “{query}”', vars: { query: v(q, 60) } } : { act: 'search', key: 'Searched files' };
    }
    case 'WebSearch':
    case 'web_search': {
      const q = sfield(o, 'query', 'q');
      return q ? { act: 'web', key: 'Searched the web for “{query}”', vars: { query: v(q, 70) } } : { act: 'web', key: 'Searched the web' };
    }
    case 'WebFetch': {
      const u = sfield(o, 'url');
      return u ? { act: 'web', key: 'Opened {host}', vars: { host: hostOf(u) } } : { act: 'web', key: 'Opened a page' };
    }
    case 'Agent':
    case 'Task': {
      const d = sfield(o, 'description') || sfield(o, 'subagent_type');
      return d ? { act: 'agent', key: 'Started a subagent: {what}', vars: { what: v(d) } } : { act: 'agent', key: 'Started a subagent' };
    }
    case 'Skill': {
      const s = sfield(o, 'skill', 'command', 'name');
      return s ? { act: 'skill', key: 'Used the {name} skill', vars: { name: v(s.replace(/^\//, ''), 50) } } : { act: 'skill', key: 'Used a skill' };
    }
    case 'SlashCommand': {
      const c = sfield(o, 'command').replace(/^\//, '').split(/\s/)[0];
      return c ? { act: 'skill', key: 'Ran /{name}', vars: { name: v(c, 40) } } : { act: 'skill', key: 'Used a skill' };
    }
    case 'TodoWrite':
    case 'todo_write':
    case 'TaskUpdate':
      return { act: 'plan', key: 'Updated the plan' };
    case 'TaskCreate': {
      const s = sfield(o, 'subject', 'content', 'title');
      return s ? { act: 'plan', key: 'Added a step: {what}', vars: { what: v(s) } } : { act: 'plan', key: 'Updated the plan' };
    }
    case 'TaskList':
    case 'TaskGet':
      return { act: 'plan', key: 'Read the plan' };
    case 'ExitPlanMode':
      return { act: 'plan', key: 'Proposed a plan' };
    case 'ToolSearch':
      return { act: 'tool', key: 'Loaded tools' };
    case 'AskUserQuestion':
      return { act: 'tool', key: 'Asked you', icon: 'sparkle' };
    default:
      return null;
  }
}

function commandDraft(_o: Record<string, unknown>, onComputer = false): Draft {
  return { act: 'command', key: onComputer ? 'Ran a command on the computer' : 'Ran a command' };
}

function fileDraft(key: 'Edited {file}' | 'Created {file}' | 'Deleted {file}', file: string): Draft {
  return file ? { act: 'edit', key, vars: { file: v(baseName(file)) } } : { act: 'edit', key: 'Edited a file' };
}

/** Codex's file_change: a list of { path, kind: add | delete | update }. */
function changesDraft(list: unknown[]): Draft {
  const changes = list.filter(isObj).map((c) => ({ path: str(c.path), kind: str(c.kind) }));
  if (!changes.length) return { act: 'edit', key: 'Edited a file' };
  if (changes.length > 1) return { act: 'edit', key: 'Edited {n} files', vars: { n: String(changes.length) } };
  const c = changes[0];
  return fileDraft(c.kind === 'add' ? 'Created {file}' : c.kind === 'delete' ? 'Deleted {file}' : 'Edited {file}', c.path);
}

/** A tool no rule knows: by the shape of its input, else its name in words. */
function byShape(name: string, o: Record<string, unknown>, ev: ToolLike): Draft {
  const n = name.toLowerCase();
  if (field(o, 'command', 'CommandLine', 'cmd') !== undefined || /(?:^|_)(?:run_command|shell|bash|exec|terminal)(?:$|_)/.test(n)) return commandDraft(o);
  const path = sfield(o, 'file_path', 'path', 'target_file', 'absolute_path', 'notebook_path', 'filename', 'file') || ev.file || '';
  const writes = field(o, 'content', 'old_string', 'new_string', 'edits', 'patch', 'replacement', 'diff', 'code_edit', 'new_text') !== undefined;
  if (/(?:^|_)(?:write|create)_?file/.test(n) && path) return fileDraft('Created {file}', path);
  if (/(?:^|_)(?:delete|remove)_?file/.test(n) && path) return fileDraft('Deleted {file}', path);
  if ((writes || /(?:^|_)(?:edit|replace|patch|modify)/.test(n)) && (path || writes)) return fileDraft('Edited {file}', path);
  if (/(?:^|_)(?:list_dir|list_directory|ls|list_files)(?:$|_)/.test(n)) {
    const d = sfield(o, 'directory_path', 'DirectoryPath', 'path', 'dir');
    return d ? { act: 'read', key: 'Listed {path}', vars: { path: v(baseName(tildify(d))) } } : { act: 'read', key: 'Listed files' };
  }
  const url = sfield(o, 'url', 'uri', 'href', 'Url');
  if (/search_web|web_search|websearch/.test(n)) {
    const q = sfield(o, 'query', 'q');
    return q ? { act: 'web', key: 'Searched the web for “{query}”', vars: { query: v(q, 70) } } : { act: 'web', key: 'Searched the web' };
  }
  if (url && /^(?:https?:|www\.)/i.test(url.trim())) return { act: 'web', key: 'Opened {host}', vars: { host: hostOf(url) } };
  const q = sfield(o, 'pattern', 'query', 'regex', 'search', 'search_term', 'Query');
  if (q && (/(?:search|grep|find|glob|lookup)/.test(n) || !path)) return { act: 'search', key: 'Searched “{query}”', vars: { query: v(q, 60) } };
  if (path && (/(?:read|view|open|cat|get|show)/.test(n) || !Object.keys(o).some((k) => !/path|file|offset|limit|line|start|end/i.test(k)))) {
    return { act: 'read', key: 'Read {file}', vars: { file: v(baseName(path)) } };
  }
  const words = cap(humanize(name)) || 'Tool';
  const summary = ev.summary ? one(ev.summary) : '';
  const rawId = (t: string) => !!name && (t === name || t.split(/[\s:]+/).includes(name));
  const detail = one(detailOf(o)) || (summary && !/^[[{]/.test(summary) && !rawId(summary) ? summary : '');
  return detail && detail.toLowerCase() !== words.toLowerCase()
    ? { act: 'tool', key: '{what}: {detail}', vars: { what: v(words, 40), detail: v(detail, 70) } }
    : { act: 'tool', key: '{what}', vars: { what: v(words, 60) } };
}

/** The one field that says what a tool call is about (for a label's tail). */
function detailOf(o: Record<string, unknown>): string {
  return sfield(o, 'description', 'title', 'subject', 'name', 'query', 'text', 'prompt', 'summary', 'toolSummary', 'message', 'action', 'id');
}

// ---- MCP ----

function mcpDraft(server: string, tool: string, o: Record<string, unknown>): Draft {
  // No tool named (a gateway call that only names its server): the integration alone.
  if (!tool) {
    if (server === 'taskdesk') return { act: 'tool', key: 'Used {server}', vars: { server: 'Taskdesk' }, icon: 'sparkle' };
    if (COMPUTER_SERVER.test(server)) return { act: 'computer', key: 'Used the computer', source: prettyServer(server) };
    if (BROWSER_SERVER.test(server)) return { act: 'browser', key: 'Opened a page', source: prettyServer(server) };
  }
  if (server === 'taskdesk') return taskdeskDraft(tool, o);
  if (COMPUTER_SERVER.test(server)) return computerDraft(tool, o, prettyServer(server));
  if (BROWSER_SERVER.test(server) || /browser|chrome|playwright|puppeteer/i.test(server)) return browserDraft(tool, o, prettyServer(server));
  const source = prettyServer(server);
  const what = tool ? humanize(tool, server) : '';
  if (!what) return { act: 'tool', key: 'Used {server}', vars: { server: source }, source };
  return { act: 'tool', key: 'Used {server}: {what}', vars: { server: source, what: v(what, 60) }, source };
}

/** The element a click or a typing goes to, as a person reads it (text, label, name), never a token. */
function targetOf(o: Record<string, unknown>, typing = false): string {
  // In a typing tool `text` and `value` are what is typed (maybe a password): never a name there.
  const t = (typing ? '' : sfield(o, 'text')) || sfield(o, 'label', 'element_text', 'element_label', 'element_name', 'name', 'title', 'aria_label', 'description', 'placeholder', 'field', 'button');
  if (t) return t;
  const el = field(o, 'element', 'target');
  if (typeof el === 'string' && !/^[\w-]*\d+[:_]\d+$/.test(el)) return el;
  if (isObj(el)) return targetOf(el, typing);
  return '';
}
function appOf(o: Record<string, unknown>): string {
  const a = sfield(o, 'app', 'app_name', 'application', 'appName', 'process_name');
  if (a) return a;
  const b = sfield(o, 'bundle_id', 'bundleId', 'bundle_identifier');
  return b ? cap(b.split('.').pop() ?? b) : '';
}
function keyOf(o: Record<string, unknown>): string {
  const k = field(o, 'key', 'keys', 'combo', 'hotkey', 'shortcut');
  if (Array.isArray(k)) return k.map(str).filter(Boolean).join('+');
  return str(k);
}

function browserDraft(tool: string, o: Record<string, unknown>, source: string, act: 'browser' | 'computer' = 'browser'): Draft {
  const t = tool.toLowerCase().replace(/^browser_/, '').replace(/^mac_/, '').replace(/_mcp$/, '');
  const base = { act, source } as const;
  const where = act === 'browser';
  // One tool for every action ({action: "left_click" | "type" | "screenshot" | …}): the action is the step.
  const action = sfield(o, 'action').toLowerCase();
  if (t === 'computer' && action && action !== 'computer' && /^[a-z_]+$/.test(action)) return browserDraft(action === 'left_click_drag' ? 'drag' : action === 'mouse_move' ? 'hover' : action, o, source, act);
  if (/^(?:navigate(?:_page|_to)?|goto|go_to|open(?:_url|_page)?|new_page|new_tab|tabs_create|visit)$/.test(t)) {
    // Claude in Chrome goes back and forward through navigate's url: "back" / "forward".
    const url = sfield(o, 'url', 'uri', 'href').trim().toLowerCase();
    const kind = (sfield(o, 'type', 'direction', 'action') || (url === 'back' || url === 'forward' ? url : '')).toLowerCase();
    if (kind === 'back') return { ...base, key: 'Went back' };
    if (kind === 'forward') return { ...base, key: 'Went forward' };
    if (kind === 'reload' || kind === 'refresh') return { ...base, key: 'Reloaded the page' };
    const u = sfield(o, 'url', 'uri', 'href');
    return u ? { ...base, key: 'Opened {host}', vars: { host: hostOf(u) } } : { ...base, key: 'Opened a page' };
  }
  if (/^(?:(?:go|navigate)_?back|back)$/.test(t)) return { ...base, key: 'Went back' };
  if (/^(?:(?:go|navigate)_?forward|forward)$/.test(t)) return { ...base, key: 'Went forward' };
  if (/^(?:reload|refresh)(?:_page)?$/.test(t)) return { ...base, key: 'Reloaded the page' };
  if (/(?:^|_)(?:click|double_click|right_click|left_click|middle_click|triple_click|tap|press_element)$/.test(t) || t === 'click') {
    const target = targetOf(o);
    if (target) return { ...base, key: 'Clicked “{target}”', vars: { target: v(target, 60) } };
    const app = appOf(o);
    if (app) return { ...base, key: 'Clicked in {app}', vars: { app: v(app, 40) } };
    return { ...base, key: where ? 'Clicked in the page' : 'Clicked in a window' };
  }
  if (/^(?:fill|fill_form|type|type_text|set_value|input|input_text|form_input|enter_text|select|select_option)$/.test(t)) {
    const target = targetOf(o, true);
    if (target) return { ...base, key: 'Typed in “{target}”', vars: { target: v(target, 60) } };
    return { ...base, key: where ? 'Typed in the page' : 'Typed in a window' };
  }
  if (/^(?:press_key|press|hotkey|key|keypress|key_press|send_keys)$/.test(t)) {
    const k = keyOf(o) || (t === 'key' ? sfield(o, 'text') : '');
    return k ? { ...base, key: 'Pressed {key}', vars: { key: v(k, 30) } } : { ...base, key: 'Pressed {key}', vars: { key: '…' } };
  }
  if (/(?:screenshot|zoom|capture)/.test(t)) return { ...base, key: 'Took a screenshot' };
  if (/^(?:take_snapshot|snapshot|read_page|get_page_text|get_browser_state|get_accessibility_tree|get_text|page|find|get_window_state)$/.test(t)) return { ...base, key: where ? 'Read the page' : 'Read the window' };
  if (t === 'get_desktop_state' || t === 'parse_visual_regions') return { ...base, key: 'Looked at the screen' };
  if (/^scroll/.test(t)) return { ...base, key: 'Scrolled' };
  if (/^hover/.test(t) || t === 'move_cursor' || t === 'pointer') return { ...base, key: 'Hovered' };
  if (/^drag/.test(t)) return { ...base, key: 'Dragged' };
  if (/^wait/.test(t)) {
    const text = sfield(o, 'text', 'selector', 'for');
    return text ? { ...base, key: 'Waited for “{text}”', vars: { text: v(text, 50) } } : { ...base, key: 'Waited' };
  }
  if (/^(?:evaluate(?:_script)?|javascript(?:_tool)?|execute_script|run_js)$/.test(t)) return { ...base, key: 'Ran a script in the page' };
  if (/^(?:list_pages|list_tabs|tabs_context(?:_mcp)?|tabs_list)$/.test(t)) return { ...base, key: 'Listed the tabs' };
  if (/^(?:select_page|switch_tab|select_tab|tabs_select|bring_to_front)$/.test(t)) return { ...base, key: 'Switched tabs' };
  if (/^(?:close_page|close_tab|tabs_close)$/.test(t)) return { ...base, key: 'Closed a tab' };
  if (/^(?:resize(?:_page|_window)?|set_viewport)$/.test(t)) return { ...base, key: 'Resized the page' };
  if (/(?:upload_file|set_input_files|file_upload)/.test(t)) {
    const fv = field(o, 'file_path', 'path', 'paths', 'files', 'file', 'file_paths');
    const f = Array.isArray(fv) ? str(fv.find((x) => typeof x === 'string')) : str(fv);
    return f ? { ...base, key: 'Uploaded {file}', vars: { file: v(baseName(f), 50) } } : { ...base, key: 'Uploaded {file}', vars: { file: '…' } };
  }
  if (/dialog/.test(t)) return { ...base, key: 'Answered a dialog' };
  if (/console/.test(t)) return { ...base, key: 'Read the console' };
  if (/network/.test(t)) return { ...base, key: 'Read network requests' };
  const what = v(humanize(tool.replace(/_mcp$/i, '').replace(/^browser_/i, '')) || tool, 50);
  if (!what) return where ? { ...base, key: 'Opened a page' } : { ...base, key: 'Used the computer' };
  return { ...base, key: where ? 'Used the browser: {what}' : 'Used the computer: {what}', vars: { what } };
}

/** cua_mac / computer use: the browser rules (click, type, keys, screenshots) on windows, plus apps and run_steps. */
function computerDraft(tool: string, o: Record<string, unknown>, source: string, depth = 0): Draft {
  const t = tool.toLowerCase();
  const base = { act: 'computer', source } as const;
  if (t === 'run_steps' || t === 'run_script') {
    const steps = (Array.isArray(o.steps) ? o.steps : []).filter(isObj);
    if (steps.length < 2 && (!steps.length || depth > 1)) return { ...base, key: 'Used the computer' };
    if (depth > 1) return { ...base, key: 'Did {n} steps on the computer', vars: { n: String(steps.length) } };
    const parts = steps.map((s) => computerDraft(stepTool(s), stepInput(s), source, depth + 1));
    // The step that says most: the first click or typing on a named element, else the first step.
    const main = parts.find((p) => p.vars?.target) ?? parts.find((p) => /^(?:Clicked|Typed|Opened|Pressed)/.test(p.key)) ?? parts[0];
    if (steps.length === 1) return main;
    const sub = { key: main.key, ...(main.vars ? { vars: main.vars } : {}) };
    if (steps.length === 2) return { ...base, key: '{sub} and 1 more step', sub };
    return { ...base, key: '{sub} and {n} more steps', vars: { n: String(steps.length - 1) }, sub };
  }
  if (/^(?:launch_app|open_app|activate_app)$/.test(t)) {
    const app = appOf(o) || sfield(o, 'name');
    return app ? { ...base, key: 'Opened {app}', vars: { app: v(app, 40) } } : { ...base, key: 'Used the computer: {what}', vars: { what: 'launch app' } }; // i18n-ignore: tool words, like a tool's name
  }
  if (t === 'kill_app' || t === 'quit_app') {
    const app = appOf(o) || sfield(o, 'name');
    return app ? { ...base, key: 'Quit {app}', vars: { app: v(app, 40) } } : { ...base, key: 'Used the computer: {what}', vars: { what: 'quit app' } }; // i18n-ignore: tool words, like a tool's name
  }
  if (t === 'list_windows' || t === 'list_apps') return { ...base, key: 'Listed windows' };
  if (t === 'verify_state') return { ...base, key: 'Checked the window' };
  if (t === 'clipboard_write') return { ...base, key: 'Copied to the clipboard' };
  if (t === 'clipboard_read') return { ...base, key: 'Read the clipboard' };
  if (t === 'set_window_frame') return { ...base, key: 'Moved a window' };
  if (t === 'get_screen_size' || t === 'get_cursor_position') return { ...base, key: 'Looked at the screen' };
  // cua's browser_* tools act in Chrome through the computer: browser words, computer kind.
  if (t.startsWith('browser_')) {
    const d = browserDraft(t, o, source, 'browser');
    return d.key === 'Used the browser: {what}' ? { ...d, act: 'computer' } : { ...d, act: 'browser' };
  }
  return browserDraft(t, o, source, 'computer');
}

// ---- Taskdesk's own tools ----

const TASKDESK_TOOLS: Record<string, string> = {
  ask_user: 'Asked you', report_done: 'Reported done', memory_save: 'Saved a memory', memory_search: 'Searched memory',
  memory_read: 'Read a memory', memory_forget: 'Forgot a memory', set_title: 'Renamed the chat', schedule: 'Scheduled a run',
  login_fill: 'Filled a login', login_list: 'Listed logins', login_otp: 'Got a sign-in code', sms_code: 'Got an SMS code',
  react: 'Reacted', widget: 'Showed a widget', close_question: 'Closed a card', list_tasks: 'Listed chats', read_chat: 'Read a chat', tell_chat: 'Told another chat',
  switch_account: 'Switched the account', use_provider: 'Switched the model', clipboard_set: 'Copied to the clipboard',
};

function taskdeskDraft(tool: string, o: Record<string, unknown>): Draft {
  if (tool === 'run_on_mac') return commandDraft(o, true);
  if (tool === 'share_port') {
    const p = sfield(o, 'port');
    return p ? { act: 'tool', key: 'Shared port {port}', vars: { port: v(p, 10) }, icon: 'sparkle' } : { act: 'tool', key: 'Used Taskdesk: {what}', vars: { what: 'share port' }, icon: 'sparkle' }; // i18n-ignore: tool words, like a tool's name
  }
  if (tool === 'api') {
    const method = sfield(o, 'method').toUpperCase() || 'GET';
    const p = sfield(o, 'path', 'url');
    return p ? { act: 'tool', key: 'Called Taskdesk: {what}', vars: { what: v(`${method} ${p.split('?')[0]}`, 70) }, icon: 'sparkle' } : { act: 'tool', key: 'Used Taskdesk: {what}', vars: { what: 'api' }, icon: 'sparkle' };
  }
  const key = TASKDESK_TOOLS[tool];
  if (key) return { act: 'tool', key, icon: 'sparkle' };
  return { act: 'tool', key: 'Used Taskdesk: {what}', vars: { what: v(humanize(tool) || tool, 60) }, icon: 'sparkle' };
}

// ---- the opened step ----

/** One line of an opened step: `k` and its value `v` at depth `d` (0 = top; a nested value's lines are indented). A
 *  line with an empty `v` heads the lines below it. A sub-step of a step list (cua_mac's run_steps) carries its own
 *  `label` (an i18n key with vars, as toolItem gives), which the clients translate; `v` is its English text. */
export type ArgRow = { k: string; v: string; d?: number; label?: LabelPart & { sub?: LabelPart } };
export type ToolArgs = { command?: string; args: ArgRow[]; raw?: string };

const ARG_MAX = 600;
/** Lines of an opened step at most, and how deep nested values go before "…". */
export const ARG_ROWS_MAX = 60;
export const ARG_DEPTH_MAX = 3;

/** A value as one compact text: strings plain (a home folder as ~), numbers and booleans as they are, a list of plain
 *  values joined. Objects and other lists are lines of their own (toolArgs), never JSON. */
export function argText(val: unknown): string {
  if (typeof val === 'string') return cut(/^\/(?:Users|home|root)\b/.test(val) ? tildify(val) : val, ARG_MAX);
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val) && val.every(plain)) return cut(val.map(String).join(', '), ARG_MAX);
  return '';
}
const plain = (x: unknown) => typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean';

/** Nothing to show: null, "", [], {}, or a list/object of only such values (`observe: {}`). */
export function emptyArg(val: unknown): boolean {
  if (val === null || val === undefined || val === '') return true;
  if (Array.isArray(val)) return val.every(emptyArg);
  if (isObj(val)) return Object.values(val).every(emptyArg);
  return false;
}

/** A step written as its tool's name holding its arguments ({ click: { element_token } }): that one key. */
const soleKey = (s: Record<string, unknown>) => {
  const keys = Object.keys(s);
  return keys.length === 1 && /^[a-z][a-z_]*$/i.test(keys[0]) && (isObj(s[keys[0]]) || s[keys[0]] === null) ? keys[0] : '';
};
function stepTool(s: Record<string, unknown>): string {
  return str(s.tool) || str(s.action) || (isObj(s.args) || isObj(s.input) || isObj(s.arguments) ? str(s.name) : '') || soleKey(s);
}
function stepInput(s: Record<string, unknown>): Record<string, unknown> {
  if (isObj(s.args)) return s.args;
  if (isObj(s.input)) return s.input;
  if (isObj(s.arguments)) return s.arguments;
  const k = !str(s.tool) && !str(s.action) ? soleKey(s) : '';
  return k ? ((s[k] as Record<string, unknown> | null) ?? {}) : s;
}

/** A list of steps, each `{tool, args}` (cua_mac's run_steps, batch tools). */
export function isStepList(val: unknown): val is Record<string, unknown>[] {
  return Array.isArray(val) && val.length > 0 && val.every((s) => isObj(s) && !!stepTool(s));
}

/** The label of one step of a step list, by the tool family of the step that holds it. */
function subStep(parent: string, s: Record<string, unknown>): ArgRow['label'] {
  const tool = stepTool(s);
  const input = stepInput(s);
  try {
    const mcp = splitMcp(parent);
    const d = mcp ? mcpDraft(mcp.server, tool, input) : draft({ name: tool, input: JSON.stringify(input) });
    // Opened, a typing step may say what it typed: the opened step shows its arguments anyway (the closed line never).
    const typed = d.key.startsWith('Typed in') ? sfield(input, 'text', 'value') : '';
    if (typed) return { key: 'Typed “{text}”', vars: { text: v(typed, 60) } };
    return { key: d.key, ...(d.vars && Object.keys(d.vars).length ? { vars: d.vars } : {}), ...(d.sub ? { sub: d.sub } : {}) };
  } catch {
    return { key: '{what}', vars: { what: cap(humanize(tool)) || 'Tool' } }; // i18n-ignore: tool words, like a tool's name
  }
}

/** The lines of one value: plain values on the key's line; a step list as one label line per step; objects and lists
 *  as a heading line with their parts indented below, to ARG_DEPTH_MAX (then "…"). Empty values are left out. */
function argRows(parent: string, k: string, val: unknown, d: number, out: ArgRow[]): void {
  if (out.length > ARG_ROWS_MAX || emptyArg(val)) return;
  const push = (r: ArgRow) => {
    if (out.length === ARG_ROWS_MAX) out.push({ k: '…', v: '' });
    if (out.length < ARG_ROWS_MAX) out.push(d ? { ...r, d } : r);
  };
  if (plain(val) || (Array.isArray(val) && val.every((x) => plain(x) || x === null))) return push({ k, v: argText(Array.isArray(val) ? val.filter((x) => x !== null) : val) });
  if (d >= ARG_DEPTH_MAX) return push({ k, v: '…' });
  push({ k, v: '' });
  if (isStepList(val)) {
    val.forEach((s, i) => {
      const label = subStep(parent, s);
      if (out.length === ARG_ROWS_MAX) out.push({ k: '…', v: '' });
      if (out.length < ARG_ROWS_MAX && label) out.push({ k: String(i + 1), v: cut(one(labelText(label)), LABEL_MAX), d: d + 1, label });
    });
    return;
  }
  const entries = Array.isArray(val) ? val.map((x, i): [string, unknown] => [String(i + 1), x]) : Object.entries(val as Record<string, unknown>);
  for (const [ck, cv] of entries) argRows(parent, ck, cv, d + 1, out);
}

/** What an opened step shows: its command (in a shell block) and the other arguments as `key  value` lines, nested
 *  values indented, never JSON. */
export function toolArgs(ev: { name: string; input?: unknown }): ToolArgs {
  // Thinking has no arguments to show: its text is the opened step.
  if (ev.name === THINKING_TOOL) return { args: [] };
  const parsed = parseInput(ev.input);
  const name = ev.name || '';
  if (Array.isArray(parsed)) {
    // Codex's file_change: one line per file ("update  web/App.tsx").
    if (parsed.length && parsed.every((c) => isObj(c) && typeof c.path === 'string')) {
      return { args: parsed.slice(0, ARG_ROWS_MAX).map((c) => ({ k: str((c as Record<string, unknown>).kind) || 'change', v: argText((c as Record<string, unknown>).path) })) };
    }
    const out: ArgRow[] = [];
    if (isStepList(parsed)) parsed.slice(0, ARG_ROWS_MAX).forEach((s, i) => { const label = subStep(name, s); if (label) out.push({ k: String(i + 1), v: cut(one(labelText(label)), LABEL_MAX), label }); });
    else parsed.forEach((x, i) => argRows(name, String(i + 1), x, 0, out));
    return { args: out };
  }
  const o = parsed;
  const cmdKey = Object.keys(o).find((k) => /^(?:command|commandline|cmd)$/i.test(k) && (typeof o[k] === 'string' || (Array.isArray(o[k]) && (o[k] as unknown[]).every((x) => typeof x === 'string'))));
  const command = cmdKey ? (Array.isArray(o[cmdKey]) ? (o[cmdKey] as string[]).join(' ') : (o[cmdKey] as string)) : undefined;
  const args: ArgRow[] = [];
  for (const [k, val] of Object.entries(o)) if (k !== cmdKey) argRows(name, k, val, 0, args);
  const raw = !Object.keys(o).length && typeof ev.input === 'string' && ev.input.trim() && ev.input.trim() !== '{}' ? cut(ev.input, 4000) : undefined;
  return { ...(command ? { command: cut(command, 4000) } : {}), args, ...(raw ? { raw } : {}) };
}
