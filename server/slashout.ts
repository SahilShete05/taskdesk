// The result of a slash command that Taskdesk answers itself (web/slash.ts, run kind "output"): /context, /status,
// /usage (and /cost, /stats), /todos and /agents print their result into the chat, like Claude Code prints it under
// the prompt. The text is plain monospace lines (a `slash` chat event, drawn as a block). Pure, tested in
// slashout.test.ts; routes/tasks.ts gathers the data.

export type SlashOutName = 'context' | 'status' | 'usage' | 'todos' | 'agents';

/** The command names (aliases included) that print here, and the one they stand for. */
export const SLASH_OUT: Record<string, SlashOutName> = {
  context: 'context',
  status: 'status',
  usage: 'usage',
  cost: 'usage',
  stats: 'usage',
  todos: 'todos',
  agents: 'agents',
};

export type UsageBar = { pct: number; resetsAt: number | null };
export type SlashData = {
  title: string;
  provider: string;
  model: string;
  /** Where it runs and in which folder. */
  place: string;
  folder: string;
  branch?: { name: string; changed: number; ahead: number } | null;
  sessionId?: string | null;
  account?: string | null;
  /** Tokens the session's context holds now, and where it compacts. */
  contextUsed?: number;
  window: number;
  reportedWindow?: boolean;
  /** The session's compactions so far (newest last). */
  compactions?: { at: number; before: number; after?: number }[];
  /** The Claude account's limits. */
  limits?: { email: string; plan?: string; fiveHour: UsageBar | null; sevenDay: UsageBar | null; noFiveHour?: boolean } | null;
  /** This task's model calls (list price, $) and tokens. */
  spend?: { cost: number; input: number; output: number; cacheRead: number; cacheWrite: number; calls: number };
  steps?: { content: string; status: string }[] | null;
  subagents?: { description: string; type?: string; status: string; startedAt: number; endedAt?: number; toolUses?: number; tokens?: number }[];
};

const BAR = 30;
/** "███████░░░░░░" for a share 0–100. */
export function bar(pct: number, width = BAR): string {
  const p = Math.max(0, Math.min(100, pct));
  const full = Math.round((p / 100) * width);
  return '█'.repeat(full) + '░'.repeat(width - full);
}

/** 168000 → "168k", 1000000 → "1M", 950 → "950". */
export function tok(n: number): string {
  // From 999,500 on the k figure would round to 1000: that is "1M".
  if (Math.round(n / 1000) >= 1000) return `${Number((n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0))}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(Math.round(n));
}

const money = (n: number) => (n >= 100 ? `$${n.toFixed(0)}` : `$${n.toFixed(2)}`);

/** "in 2 h 5 min", "in 3 days" (rounded); null: no time. */
export function resetIn(at: number | null, now: number): string | null {
  if (!at) return null;
  const min = Math.max(0, Math.round((at - now) / 60_000));
  if (min < 60) return `resets in ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `resets in ${h} h${min % 60 ? ` ${min % 60} min` : ''}`;
  return `resets in ${Math.round(h / 24)} days`;
}

const ago = (t: number, now: number) => {
  const min = Math.max(0, Math.round((now - t) / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} days`;
};

/** Label: value rows with the values in one column. */
function rows(pairs: [string, string][]): string[] {
  const w = Math.max(...pairs.map(([k]) => k.length));
  return pairs.map(([k, v]) => `${(k + ':').padEnd(w + 2)}${v}`);
}

function contextText(d: SlashData, now: number): string {
  if (d.reportedWindow && !d.window) return 'No context measurement has been reported for this session yet.';
  const used = d.contextUsed ?? 0;
  const pct = d.window ? Math.round((used / d.window) * 100) : 0;
  const out = [`${bar(pct)}  ${pct}% · ${d.model}`, ''];
  out.push(...rows([
    ['Used', used ? `${tok(used)} tokens` : 'nothing yet (no turn has run)'],
    [d.reportedWindow ? 'Context window' : 'Compacts at', tok(d.window)],
    ['Free', `${tok(Math.max(0, d.window - used))} tokens`],
  ]));
  const last = d.compactions?.at(-1);
  if (last) out.push('', `Compacted ${d.compactions!.length}× · last ${ago(last.at, now)} ago (${tok(last.before)}${last.after ? ` → ${tok(last.after)}` : ''})`);
  if (!d.reportedWindow) out.push('', 'Compact now: /compact · Compact at: Settings › AI providers › Advanced · ⇧K changes this chat');
  return out.join('\n');
}

function statusText(d: SlashData): string {
  const pairs: [string, string][] = [
    ['Chat', d.title],
    ['Model', d.model],
    ['Provider', d.provider],
  ];
  if (d.account) pairs.push(['Account', d.account]);
  pairs.push(['Runs on', d.place], ['Folder', d.folder]);
  if (d.branch) pairs.push(['Branch', [d.branch.name, d.branch.changed ? `${d.branch.changed} changed` : '', d.branch.ahead ? `${d.branch.ahead} ahead` : ''].filter(Boolean).join(' · ')]);
  pairs.push(['Session', d.sessionId ?? 'none yet']);
  const used = d.contextUsed ?? 0;
  if (d.window || !d.reportedWindow) pairs.push(['Context', `${tok(used)} of ${tok(d.window)} (${d.window ? Math.round((used / d.window) * 100) : 0}%)`]);
  return rows(pairs).join('\n');
}

function usageText(d: SlashData, now: number): string {
  const out: string[] = [];
  const l = d.limits;
  if (l) {
    out.push(`${l.email}${l.plan ? ` · ${l.plan}` : ''}`);
    const line = (label: string, u: UsageBar | null) => {
      if (!u) return;
      out.push('', label, `${bar(u.pct)}  ${Math.round(u.pct)}% used`);
      const r = resetIn(u.resetsAt, now);
      if (r) out.push(r);
    };
    if (!l.noFiveHour) line('Current session (5 h)', l.fiveHour);
    line('Current week', l.sevenDay);
    if (!l.fiveHour && !l.sevenDay) out.push('No usage known yet for this account.');
  } else {
    out.push('No plan limits reported for this provider yet.');
  }
  const s = d.spend;
  out.push('', 'This chat');
  if (s && s.calls) {
    out.push(...rows([
      ['Cost', `${money(s.cost)} at list price`],
      ['Calls', String(s.calls)],
      ['Input', `${tok(s.input)} new · ${tok(s.cacheRead)} from cache · ${tok(s.cacheWrite)} to cache`],
      ['Output', tok(s.output)],
    ]));
  } else out.push('No model calls yet.');
  out.push('', 'All of it: Settings › AI cost (⇧Y)');
  return out.join('\n');
}

function todosText(d: SlashData): string {
  if (!d.steps?.length) return 'No step list in this chat.';
  const mark = (s: string) => (s === 'completed' ? '☒' : s === 'in_progress' ? '▶' : '☐');
  return [...d.steps.map((s) => `${mark(s.status)} ${s.content}`)].join('\n');
}

function agentsText(d: SlashData, now: number): string {
  const list = d.subagents ?? [];
  if (!list.length) return 'No subagents in this chat.';
  const out: string[] = [];
  for (const a of list) {
    const how = a.status === 'running' ? `running ${ago(a.startedAt, now)}` : `${a.status}${a.endedAt ? ` · took ${ago(a.startedAt, a.endedAt)}` : ''}`;
    const extra = [a.toolUses ? `${a.toolUses} tools` : '', a.tokens ? `${tok(a.tokens)} tokens` : ''].filter(Boolean).join(' · ');
    out.push(`${a.status === 'running' ? '●' : '○'} ${a.description}${a.type ? ` (${a.type})` : ''}`, `  ${how}${extra ? ` · ${extra}` : ''}`);
  }
  return out.join('\n');
}

/** The text a command prints. */
export function slashOutput(name: SlashOutName, d: SlashData, now = Date.now()): string {
  switch (name) {
    case 'context':
      return contextText(d, now);
    case 'status':
      return statusText(d);
    case 'usage':
      return usageText(d, now);
    case 'todos':
      return todosText(d);
    case 'agents':
      return agentsText(d, now);
  }
}
