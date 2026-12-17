// Model/session handover formatting and safe history lookup.
// Pure helpers used by runner.ts (transcript, handover messages) and tools.ts (read_history).
// Tested in sessionhandover.test.ts and newsession.test.ts.
import type { ChatEvent, Option, Task } from './store.ts';
import type { StackCard } from './stack.ts';
import type { ToolCall } from './toolcalls.ts';
import { clip } from '../web/imagerefs.ts';

type UserEv = Extract<ChatEvent, { kind: 'user' }>;
type AskEv = Extract<ChatEvent, { kind: 'ask' }>;
type StackEv = Extract<ChatEvent, { kind: 'stack' }>;
type DoneEv = Extract<ChatEvent, { kind: 'done' }>;

/** Keys and tokens that must never appear in handover or history tool outputs. */
const SECRET_PATTERNS = /\b(sk-ant-[\w-]+|sk-or-[\w-]+|sk-[\w-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[\w]{20,}|xox[baprs]-[\w-]+|AIza[0-9A-Za-z_-]{30,})|(\bBearer\s+)[\w.~+/=-]{8,}/g;

export function scrubSecrets(text: string): string {
  return text.replace(SECRET_PATTERNS, (_m, _key, bearer) => (bearer ? `${bearer}[hidden]` : '[hidden]'));
}

/** Formats one card option with its label, description, reply text (when distinct), and remind info. */
export function formatOption(o: Option): string {
  const parts: string[] = [o.label];
  if (o.description?.trim()) parts.push(`— ${o.description.trim()}`);
  if (o.reply?.trim() && o.reply.trim() !== o.label.trim()) parts.push(`(reply: ${o.reply.trim()})`);
  if (o.kind === 'remind') parts.push(`[remind${o.at ? ` ${o.at}` : ''}]`);
  return parts.join(' ');
}

function askStatus(ev: AskEv): string {
  if (ev.closed) return `closed: ${ev.closed}`;
  if (ev.answered) return ev.byOrchestrator ? 'answered by Taskdesk' : 'answered';
  return 'pending';
}

/** Formats an ask card with status, context, full option details, commands, and Q&A. */
export function formatAskCard(ev: AskEv, ownerLabel: string): string {
  const lines: string[] = [`[agent asks ${ownerLabel}] (${askStatus(ev)}) ${ev.question}`];
  if (ev.context) lines.push(`Context: ${ev.context}`);
  if (ev.input) lines.push('(asks for a written answer)');
  if (ev.options.length) lines.push(`Options: ${ev.options.map(formatOption).join(' | ')}`);
  if (ev.more?.length) {
    for (let i = 0; i < ev.more.length; i++) {
      const m = ev.more[i];
      lines.push(`Question ${i + 2}: ${m.question}${m.options.length ? ` — Options: ${m.options.map(formatOption).join(' | ')}` : ''}`);
    }
  }
  if (ev.commands.length) lines.push(`Commands for ${ownerLabel}: ${ev.commands.map((c) => c.command).join(' ; ')}`);
  if (ev.qa?.length) {
    for (const qa of ev.qa) {
      lines.push(`Q: ${qa.q}${qa.a ? ` | A: ${qa.a}` : ' (unanswered)'}`);
    }
  }
  return lines.join('\n');
}

function stackCardStatus(c: StackCard): string {
  switch (c.state) {
    case 'open': return 'pending';
    case 'back': return 'pending (brought back)';
    case 'decided': return 'answered';
    case 'running': return 'running';
    case 'done': return 'done';
    case 'failed': return 'failed';
    case 'withdrawn': return 'withdrawn';
    default: return c.state;
  }
}

/** Formats one card in a decision stack with full option details, decision made, note, and status. */
export function formatStackCard(c: StackCard): string {
  const lines: string[] = [`- [${c.id}] (${stackCardStatus(c)}) ${c.question}`];
  if (c.context) lines.push(`  Context: ${clip(c.context, 500)}`);
  if (c.options.length) lines.push(`  Options: ${c.options.map(formatOption).join(' | ')}`);
  if (c.decision) {
    const replyPart = c.decision.reply?.trim() && c.decision.reply.trim() !== c.decision.label.trim()
      ? ` (reply: ${c.decision.reply.trim()})`
      : '';
    const notePart = c.decision.note?.trim() ? ` | Person note: ${c.decision.note.trim()}` : '';
    const deliveryPart = c.decision.sent ? '' : ' [pending delivery]';
    const skipPart = c.decision.skip?.length && c.items?.length
      ? ` | Skipped: ${c.decision.skip.map((idx) => c.items?.[idx]?.label ?? `#${idx + 1}`).join(', ')}`
      : '';
    lines.push(`  Decision: ${c.decision.label}${replyPart}${notePart}${skipPart}${deliveryPart}`);
  }
  if (c.note?.trim()) lines.push(`  Note: ${c.note.trim()}`);
  if (c.qa?.length) {
    for (const qa of c.qa) {
      lines.push(`  Q: ${qa.q}${qa.a ? ` | A: ${qa.a}` : ' (unanswered)'}`);
    }
  }
  return lines.join('\n');
}

/** Formats a decision stack event with all its cards. */
export function formatStackEvent(ev: StackEv): string {
  const header = `[decision stack: ${ev.title}${ev.closed ? ` (closed: ${ev.closed})` : ''}]`;
  if (!ev.cards.length) return header;
  return `${header}\n${ev.cards.map(formatStackCard).join('\n')}`;
}

/** Formats a done card with summary, next steps (including descriptions/replies), and chosen step(s). */
export function formatDoneCard(ev: DoneEv, ownerLabel: string): string {
  const lines: string[] = [`[agent reports done] ${ev.summary}`];
  if (ev.nextSteps?.length) {
    const chosenSet = new Set<number>([...(ev.chosenMany ?? []), ...(ev.chosen !== undefined ? [ev.chosen] : [])]);
    const steps = ev.nextSteps.map((step, i) => {
      const kind = step.kind === 'new' ? 'new chat' : step.kind === 'remind' ? `remind ${step.at ?? ''}`.trim() : 'here';
      const desc = step.description?.trim() ? ` — ${step.description.trim()}` : '';
      const reply = step.reply?.trim() && step.reply.trim() !== step.label.trim() ? ` (reply: ${step.reply.trim()})` : '';
      const picked = chosenSet.has(i) ? ' [chosen]' : '';
      return `${step.label} (${kind})${desc}${reply}${picked}`;
    });
    lines.push(`Next steps offered to ${ownerLabel} as buttons: ${steps.join(' | ')}`);
  }
  return lines.join('\n');
}

type RoutineInfo = { key: string; label: string; cron?: string; brief: string };

function firstLineBrief(text: string, max = 160): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clip(clean, max);
}

/** Detects whether a user event is a recurring/routine scheduled prompt. */
export function routineInfo(ev: UserEv, task?: Task): RoutineInfo | null {
  if (ev.origin?.kind === 'automation') {
    const jobId = ev.origin.jobId;
    if (jobId === 'setup') return null;
    const job = jobId ? task?.workflow?.jobs.find((j) => j.id === jobId) : undefined;
    const label = job?.title?.trim() || jobId || 'scheduled run';
    const brief = job?.about?.trim() || firstLineBrief(job?.prompt || ev.text, 160);
    return { key: `job:${jobId || label}`, label, ...(job?.cron ? { cron: job.cron } : {}), brief };
  }
  if (ev.by === 'system' && task?.workflow?.jobs?.length) {
    for (const job of task.workflow.jobs) {
      const p = job.prompt?.trim();
      if (p && p.length >= 20 && ev.text.includes(p)) {
        const label = job.title?.trim() || job.id;
        const brief = job.about?.trim() || firstLineBrief(p, 160);
        return { key: `job:${job.id}`, label, ...(job.cron ? { cron: job.cron } : {}), brief };
      }
    }
  }
  return null;
}

export type TranscriptOpts = {
  task?: Task;
  events: ChatEvent[];
  toolCalls: ToolCall[];
  ownerLabel: string;
  personName: (id: string) => string;
  isPersonMessage: (ev: UserEv) => boolean;
  isThinking: (ev: Extract<ChatEvent, { kind: 'tool' }>) => boolean;
  maxChars?: number;
  since?: number;
  skip?: Set<string>;
};

/** Formats a task's chronological conversation for the orchestrator or a new session handover. */
export function formatTranscript(opts: TranscriptOpts): string {
  const { task, events, toolCalls, ownerLabel, personName, isPersonMessage, isThinking, maxChars = 14000, since = 0, skip } = opts;
  const lines: string[] = [];
  let goal = -1;
  let startIdx = 0;
  let effectiveSince = since;
  if (!since) {
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      if (!e.hidden && !skip?.has(e.id) && e.kind === 'compact' && e.summary) {
        startIdx = i + 1;
        effectiveSince = e.at;
        goal = lines.length;
        lines.push(`[Conversation summary before compaction]\n${e.summary}`);
        break;
      }
    }
  }
  const quiet = toolCalls.filter((c) => c.at >= effectiveSince);
  let q = 0;
  const quietUntil = (at: number) => {
    for (; q < quiet.length && quiet[q].at <= at; q++) {
      lines.push(`[agent tool] taskdesk ${quiet[q].name} ${quiet[q].args}${quiet[q].failed ? ' (failed)' : ''}`);
    }
  };
  const seenRoutines = new Set<string>();
  for (let i = startIdx; i < events.length; i++) {
    const ev = events[i];
    if (ev.at < since || ev.hidden || skip?.has(ev.id)) continue;
    quietUntil(ev.at);
    if (ev.kind === 'user') {
      const routine = routineInfo(ev, task);
      if (routine) {
        if (!seenRoutines.has(routine.key)) {
          seenRoutines.add(routine.key);
          lines.push(`[scheduled run "${routine.label}"${routine.cron ? ` (${routine.cron})` : ''}] ${routine.brief}`);
        } else {
          lines.push(`[scheduled run "${routine.label}" (repeat)]`);
        }
      } else {
        if (goal < 0 && isPersonMessage(ev)) goal = lines.length;
        lines.push(`[${isPersonMessage(ev) ? (ev.person ? personName(ev.person) : ownerLabel) : ev.by}] ${ev.text}`);
      }
    }
    else if (ev.kind === 'assistant') lines.push(`[agent] ${ev.text}`);
    else if (ev.kind === 'tool' && !isThinking(ev)) lines.push(`[agent tool] ${ev.name}: ${ev.summary}${ev.isError ? ' (failed)' : ''}`);
    else if (ev.kind === 'ask') lines.push(formatAskCard(ev, ownerLabel));
    else if (ev.kind === 'stack') lines.push(formatStackEvent(ev));
    else if (ev.kind === 'done') lines.push(formatDoneCard(ev, ownerLabel));
    else if (ev.kind === 'orchestrator') lines.push(`[orchestrator ${ev.action}] ${ev.text || ev.reason || ''}`);
    else if (ev.kind === 'command') lines.push(`[${ownerLabel} ran] ${ev.command} → exit ${ev.exitCode}`);
  }
  quietUntil(Infinity);
  let out = lines.join('\n');
  if (out.length > maxChars) {
    const tail = (room: number) => out.slice(out.length - room).replace(/^[^\n]*\n/, '');
    const first = goal >= 0 ? clip(lines[goal], Math.floor(maxChars / 3)) : '';
    const firstIn = goal >= 0 && tail(maxChars).includes(lines[goal]);
    out = first && !firstIn ? `${first}\n…\n${tail(maxChars - first.length)}` : `…\n${tail(maxChars)}`;
  }
  return out;
}

export type HandoverSummaryOpts = {
  task: Task;
  events: ChatEvent[];
  ownerLabel: string;
  personName: (id: string) => string;
  isPersonMessage: (ev: UserEv) => boolean;
  skip?: Set<string>;
};

/** Fixed, non-truncated handover summary block that is never cut even when the transcript exceeds HANDOVER_CHARS. */
export function handoverSummary(opts: HandoverSummaryOpts): string {
  const { task, events, ownerLabel, personName, isPersonMessage, skip } = opts;
  const visible = events.filter((e) => !e.hidden && !skip?.has(e.id));
  const sections: string[] = [];

  // 1. Chat goal / title / brief / bot folder
  const personMsgs = visible.filter((e): e is UserEv => e.kind === 'user' && isPersonMessage(e));
  const firstGoal = personMsgs[0]?.text?.trim() || task.prompt?.trim() || '';
  const headerLines = [`Title: ${task.title}`];
  if (firstGoal) headerLines.push(`Goal: ${firstGoal}`);
  if (task.brief?.trim()) headerLines.push(`Brief: ${task.brief.trim()}`);
  if (task.bot) {
    headerLines.push(`Bot: ${task.bot.name} | Folder: ${task.bot.dir} (bot.md, memory.md, threads.md, journal.md)`);
  }
  sections.push(headerLines.join('\n'));

  // 2. Current step list (plan)
  if (task.plan?.length) {
    const planLines = task.plan.map((p, i) => `${i + 1}. [${p.status}] ${p.content}`);
    sections.push(`Current step list:\n${planLines.join('\n')}`);
  }

  // 3. Running subagents
  const runningSubs = (task.subagents ?? []).filter((s) => s.status === 'running');
  if (runningSubs.length) {
    const subLines = runningSubs.map((s) => `- ${s.description}${s.type ? ` (${s.type})` : ''}${s.lastTool ? ` — last tool: ${s.lastTool}` : ''}`);
    sections.push(`Running subagents:\n${subLines.join('\n')}`);
  }

  // 4. Changed files (tracked from tool events)
  const fileStats = new Map<string, { added: number; removed: number }>();
  for (const e of visible) {
    if (e.kind === 'tool' && e.file) {
      const prev = fileStats.get(e.file) ?? { added: 0, removed: 0 };
      prev.added += e.added ?? 0;
      prev.removed += e.removed ?? 0;
      fileStats.set(e.file, prev);
    }
  }
  if (fileStats.size) {
    const fileLines = [...fileStats.entries()].map(([f, st]) => {
      const diff = st.added || st.removed ? ` (+${st.added}/-${st.removed})` : '';
      return `- ${f}${diff}`;
    });
    sections.push(`Changed files:\n${fileLines.join('\n')}`);
  }

  // 5. Open and decided cards (decision stacks + ask cards)
  const stacks = visible.filter((e): e is StackEv => e.kind === 'stack');
  const asks = visible.filter((e): e is AskEv => e.kind === 'ask');
  const openAsks = asks.filter((a) => !a.answered && !a.closed);
  const decidedAsks = asks.filter((a) => a.answered || a.closed).slice(-10);
  const cardBlocks: string[] = [];
  for (const s of stacks) cardBlocks.push(formatStackEvent(s));
  for (const a of [...openAsks, ...decidedAsks]) cardBlocks.push(formatAskCard(a, ownerLabel));
  if (cardBlocks.length) {
    sections.push(`Cards & decision stack:\n${cardBlocks.join('\n\n')}`);
  }

  // 6. User's last 5 messages verbatim
  const lastUser = personMsgs.slice(-5);
  if (lastUser.length) {
    const userLines = lastUser.map((e) => `[${e.person ? personName(e.person) : ownerLabel}] ${e.text}`);
    sections.push(`Last ${lastUser.length} user message(s) verbatim:\n${userLines.join('\n')}`);
  }

  // 7. Assistant's last 3 texts verbatim
  const lastAssistant = visible
    .filter((e): e is Extract<ChatEvent, { kind: 'assistant' }> => e.kind === 'assistant' && !!e.text.trim())
    .slice(-3);
  if (lastAssistant.length) {
    const asstLines = lastAssistant.map((e) => `[agent] ${e.text}`);
    sections.push(`Last ${lastAssistant.length} assistant message(s) verbatim:\n${asstLines.join('\n')}`);
  }

  return `--- Handover summary (always complete, never truncated) ---\n${sections.join('\n\n')}\n--- End handover summary ---`;
}

/** Explicit instructions for a new session taking over after a model/provider/place/owner switch. */
export function handoverInstructions(task: Task, hasStack: boolean): string {
  const steps: string[] = [
    'Review the handover summary above before taking action.',
  ];
  if (hasStack) {
    steps.push('Re-read the decision stack and card statuses carefully so you do not repeat answered decisions or drop pending/running cards.');
  } else {
    steps.push('Check any open or decided cards in the summary so you do not repeat answered questions.');
  }
  if (task.bot) {
    steps.push(`Re-read your bot folder files in ${task.bot.dir} (bot.md, memory.md, threads.md, journal.md) before continuing.`);
  }
  steps.push('If earlier messages, cards, or tool outputs were cut from the transcript below, call `read_history` to search or paginate through this chat\'s full history.');
  return `Handover instructions:\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`;
}

/** Composes the full handover prefix for a new session: lead + non-truncated summary + instructions + transcript. */
export function composeHandover(
  lead: string,
  summary: string,
  instructions: string,
  conversation: string,
  userMessage: string,
): string {
  const parts = [lead];
  if (summary) parts.push(summary);
  if (instructions) parts.push(instructions);
  if (conversation) parts.push(`The conversation so far (oldest first, long parts cut):\n${conversation}`);
  return `[Taskdesk: ${parts.join('\n\n')}\n]\n\n${userMessage}`;
}

// ---- read_history MCP tool ----

export const READ_HISTORY_MAX_CHARS = 16_000;
const ENTRY_MAX_CHARS = 3_000;

export type HistoryKind = 'user' | 'assistant' | 'ask' | 'stack' | 'done' | 'tool' | 'command' | 'orchestrator' | 'compact' | 'activity' | 'status' | 'error';

export type ReadHistoryOpts = {
  task: Task;
  events: ChatEvent[];
  toolCalls: ToolCall[];
  ownerLabel: string;
  personName: (id: string) => string;
  isPersonMessage: (ev: UserEv) => boolean;
  isThinking: (ev: Extract<ChatEvent, { kind: 'tool' }>) => boolean;
  query?: string;
  kinds?: HistoryKind[];
  offset?: number;
  limit?: number;
  order?: 'newest' | 'oldest';
};

type HistoryEntry = { at: number; kind: HistoryKind; text: string };

/** Searches and paginates a chat's own full history safely (bounded output, secrets scrubbed). */
export function readHistory(opts: ReadHistoryOpts): string {
  const { task, events, toolCalls, ownerLabel, personName, isPersonMessage, isThinking } = opts;
  const kindSet = opts.kinds?.length ? new Set<HistoryKind>(opts.kinds) : null;
  const words = (opts.query ?? '').toLowerCase().trim().split(/\s+/).filter(Boolean);
  const order = opts.order === 'oldest' ? 'oldest' : 'newest';
  const offset = Math.max(0, Math.floor(opts.offset ?? 0));
  const limit = Math.min(100, Math.max(1, Math.floor(opts.limit ?? 30)));

  const entries: HistoryEntry[] = [];
  for (const ev of events) {
    if (ev.hidden) continue;
    let body = '';
    let kind: HistoryKind | null = null;
    if (ev.kind === 'user') {
      kind = 'user';
      const who = isPersonMessage(ev) ? (ev.person ? personName(ev.person) : ownerLabel) : ev.by;
      body = `[${who}] ${ev.text}`;
    } else if (ev.kind === 'assistant') {
      kind = 'assistant';
      body = `[agent] ${ev.text}`;
    } else if (ev.kind === 'tool' && !isThinking(ev)) {
      kind = 'tool';
      const filePart = ev.file ? ` (${ev.file})` : '';
      body = `[agent tool] ${ev.name}: ${ev.summary}${filePart}${ev.isError ? ' (failed)' : ''}`;
    } else if (ev.kind === 'ask') {
      kind = 'ask';
      body = formatAskCard(ev, ownerLabel);
    } else if (ev.kind === 'stack') {
      kind = 'stack';
      body = formatStackEvent(ev);
    } else if (ev.kind === 'done') {
      kind = 'done';
      body = formatDoneCard(ev, ownerLabel);
    } else if (ev.kind === 'command') {
      kind = 'command';
      const outPart = ev.secret ? ' [secret command output hidden]' : ev.output ? `\nOutput: ${clip(ev.output, 600)}` : '';
      body = `[${ownerLabel} ran] ${ev.command} → exit ${ev.exitCode}${outPart}`;
    } else if (ev.kind === 'orchestrator') {
      kind = 'orchestrator';
      body = `[orchestrator ${ev.action}] ${ev.text || ev.reason || ''}`;
    } else if (ev.kind === 'compact') {
      kind = 'compact';
      body = `[compact ${ev.trigger}] ${ev.summary ? ev.summary : `${ev.before} → ${ev.after ?? '?'} tokens`}`;
    } else if (ev.kind === 'activity') {
      kind = 'activity';
      body = `[activity:${ev.act}] ${ev.text}`;
    } else if (ev.kind === 'status') {
      kind = 'status';
      body = `[status] ${ev.text}`;
    } else if (ev.kind === 'error') {
      kind = 'error';
      body = `[error] ${ev.text}`;
    }
    if (!kind || !body) continue;
    entries.push({ at: ev.at, kind, text: scrubSecrets(body) });
  }

  for (const tc of toolCalls) {
    entries.push({
      at: tc.at,
      kind: 'tool',
      text: scrubSecrets(`[agent tool] taskdesk ${tc.name} ${tc.args}${tc.failed ? ' (failed)' : ''}`),
    });
  }

  entries.sort((a, b) => (order === 'newest' ? b.at - a.at : a.at - b.at));

  const matched = entries.filter((e) => {
    if (kindSet && !kindSet.has(e.kind)) return false;
    if (words.length && !words.every((w) => e.text.toLowerCase().includes(w))) return false;
    return true;
  });

  if (!matched.length) {
    return `History for "${clip(task.title, 80)}": 0 matching entries${opts.query ? ` for query "${opts.query}"` : ''}.`;
  }

  const page = matched.slice(offset, offset + limit);
  const outLines: string[] = [];
  let chars = 0;
  let included = 0;
  for (const item of page) {
    const ts = new Date(item.at).toISOString();
    const formatted = `[${ts}] ${clip(item.text, ENTRY_MAX_CHARS)}`;
    if (included > 0 && chars + formatted.length + 2 > READ_HISTORY_MAX_CHARS) break;
    const bounded = formatted.length > READ_HISTORY_MAX_CHARS ? clip(formatted, READ_HISTORY_MAX_CHARS) : formatted;
    outLines.push(bounded);
    chars += bounded.length + 2;
    included++;
  }

  const nextOffset = offset + included;
  const hasMore = nextOffset < matched.length;
  const header = `History for "${clip(task.title, 80)}": showing ${included ? offset + 1 : 0}-${nextOffset} of ${matched.length} matching entries (order: ${order}${hasMore ? `, nextOffset: ${nextOffset}` : ', end of results'}).`;
  return `${header}\n\n${outLines.join('\n\n')}`;
}
