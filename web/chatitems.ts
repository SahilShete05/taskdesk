// The chat's rows from a task's events (web and desktop app). Pure, tested in chatitems.test.ts.
//
// Every word the agent writes shows, in full: text before a tool call, before or after a card, long markdown.
// Tool calls are grouped (one line per run of calls, with a chevron to open them). The person's "Steps in the chat"
// (foldItems, web/turnfold.ts) may fold a finished turn's steps and texts before its answer into one line, which opens
// again on a click; the phone apps do the same (TurnFold.swift, TurnFold.kt).
import type { ChatEvent } from './api.ts';
import { answeredBelow } from './dock.ts';
import { waitingCard } from './stack.ts';
import { editedFilesOf, isRunningSubagent, type ItemEvent } from '../shared/items/chatitem.ts';
import { liveThought } from '../shared/items/thinking.ts';
import { foldTurns, turnEditedFiles, type ChatSteps, type FoldRow } from './turnfold.ts';

export type Ev<K extends ChatEvent['kind']> = Extract<ChatEvent, { kind: K }>;
/** A step of a step group: the agent's tool call, a command the person ran from a card, the orchestrator's note. */
export type Tool = Ev<'tool'> | Ev<'command'> | Ev<'orchestrator'>;
export type Item = { type: 'event'; ev: ChatEvent } | { type: 'tools'; id: string; tools: Tool[] };

const isLiveSubagent = (ev: ChatEvent): boolean => isRunningSubagent(ev as unknown as ItemEvent, ev.item);

/** Turn events into chat items: runs of steps (tool calls, the person's commands, orchestrator notes) become one
 *  collapsible line; everything else is one row each. A running subagent stays on its own row so it remains visible
 *  when its turn folds. */
export function toItems(events: ChatEvent[], opts: { setupSession?: boolean } = {}): Item[] {
  const items: Item[] = [];
  // An answered card stays where it was while it was open (at the bottom): right above the message that answered
  // it, not up above the text the agent wrote after asking.
  const isReply = (e: ChatEvent) => e.kind === 'user' && e.by !== 'orchestrator' && !e.hidden;
  const held: Item[] = [];
  const hasReplyAfter = (i: number) => events.slice(i + 1).some(isReply);
  const byMsg = answeredBelow(events);
  for (const [i, ev] of events.entries()) {
    if (ev.hidden) continue;
    if (isReply(ev) && held.length) items.push(...held.splice(0));
    if (ev.kind === 'user' && ev.by === 'orchestrator') continue;
    // Plan bookkeeping and tool loading (`quiet`, web/toolitem.ts QUIET_TOOLS) show as the plan card, not as steps.
    if (ev.kind === 'tool' && ev.quiet) continue;
    // A thought that still runs is the working line ("Thinking"), not a second row labelled "Thought".
    if (liveThought(ev)) continue;
    // The setup session shows no orchestrator notes (it answers there by itself).
    if (ev.kind === 'orchestrator' && opts.setupSession) continue;
    if (ev.kind === 'tool' || ev.kind === 'command' || ev.kind === 'orchestrator') {
      const liveSub = isLiveSubagent(ev);
      const last = items[items.length - 1];
      if (!liveSub && last?.type === 'tools' && !last.tools.some(isLiveSubagent)) last.tools.push(ev);
      else items.push({ type: 'tools', id: ev.id, tools: [ev] });
    } else if (ev.kind === 'ask' && (ev.answered || byMsg.has(ev.id)) && hasReplyAfter(i)) held.push({ type: 'event', ev });
    else if (ev.kind === 'stack' && (ev.closed || !ev.cards.some(waitingCard))) held.push({ type: 'event', ev });
    else items.push({ type: 'event', ev });
  }
  return [...items, ...held];
}

/** A finished turn folded into one line (web/turnfold.ts): the rows it holds, how long it worked, and whether the
 *  person stopped it. When `foldId` is set with empty `items`, the steps were omitted by `?folded=1` and load on demand. */
export type TurnItem = { type: 'turn'; id: string; items: Item[]; ms: number | null; stopped: boolean; foldId?: string; count?: number; files?: string[] };
export type ChatItem = Item | TurnItem;

/** What the turn fold reads of an item. */
export function foldRowOf(it: Item): FoldRow {
  if (it.type === 'tools') {
    const running = it.tools.some(isLiveSubagent);
    const allHaveKeep = it.tools.length > 0 && it.tools.every((t) => t.item?.keep !== undefined);
    const keep = allHaveKeep ? it.tools.some((t) => t.item?.keep === true) : undefined;
    const files = [...new Set(it.tools.flatMap((t) => editedFilesOf(t as unknown as ItemEvent, t.item)))];
    // The agent's calls give the group's time; a group of only commands the person ran from a card is theirs.
    const calls = it.tools.filter((t) => t.kind === 'tool');
    if (!calls.length) return { id: it.id, kind: 'tools', at: it.tools[0]?.at, end: it.tools[it.tools.length - 1]?.at, by: 'you', ...(keep !== undefined ? { keep } : {}), ...(running ? { running: true } : {}), ...(files.length ? { files } : {}) };
    return { id: it.id, kind: 'tools', at: calls[0].at, end: calls[calls.length - 1].at, ...(keep !== undefined ? { keep } : {}), ...(running ? { running: true } : {}), ...(files.length ? { files } : {}) };
  }
  const e = it.ev as ChatEvent & { by?: string; act?: string; text?: string; queued?: boolean; cardQ?: unknown; tone?: string; files?: string[] };
  const activity = e.kind === 'activity';
  const tone = e.item?.type === 'notice' ? e.item.tone : e.tone;
  const keep = e.item?.keep;
  const files = editedFilesOf(e as unknown as ItemEvent, e.item);
  return {
    id: e.id,
    kind: e.kind,
    at: e.at,
    by: e.by,
    act: activity ? e.act : undefined,
    ...((activity && e.act === 'stop') || e.kind === 'assistant' || e.kind === 'status' ? { text: e.text } : {}),
    queued: !!e.queued,
    cardQ: !!e.cardQ,
    ...(tone ? { tone } : {}),
    ...(keep !== undefined ? { keep } : {}),
    ...(files.length ? { files } : {}),
  };
}

/** The chat's items in the person's "Steps in the chat" mode: finished turns folded, or steps left out. */
export function foldItems(items: Item[], o: { mode: ChatSteps; live?: boolean; liveSince?: number | null }): ChatItem[] {
  const toTurn = (it: Item): ChatItem => {
    if (it.type === 'event' && it.ev.kind === 'fold') {
      return { type: 'turn', id: it.ev.id, items: [], ms: it.ev.ms, stopped: it.ev.stopped, foldId: it.ev.foldId, count: it.ev.count, files: it.ev.files };
    }
    return it;
  };
  if (o.mode === 'all') return items.some((it) => it.type === 'event' && it.ev.kind === 'fold') ? items.map(toTurn) : items;
  return foldTurns(items.map(foldRowOf), o).map((x): ChatItem =>
    x.type === 'row' ? toTurn(items[x.i]) : { type: 'turn', id: x.id, items: x.rows.map((i) => items[i]), ms: x.ms, stopped: x.stopped },
  );
}

/** Deduplicated edited file paths for each finished turn that edited files, keyed by the id of that turn's last shown
 *  item in `folded`. */
export function turnFilesOf(items: Item[], folded: ChatItem[], o: { live?: boolean; liveSince?: number | null }): Map<string, string[]> {
  const byEnd = turnEditedFiles(items.map(foldRowOf), o);
  if (!byEnd.size) return new Map();
  // Map each raw item id to the shown item key that contains it (either itself or its TurnItem).
  const shownKeyOf = new Map<string, string>();
  for (const it of folded) {
    if (it.type === 'turn') {
      shownKeyOf.set(it.id, it.id);
      for (const inner of it.items) shownKeyOf.set(inner.type === 'event' ? inner.ev.id : inner.id, it.id);
    } else {
      const k = it.type === 'event' ? it.ev.id : it.id;
      shownKeyOf.set(k, k);
    }
  }
  const out = new Map<string, string[]>();
  for (const [endIdx, files] of byEnd) {
    // Walk backward from endIdx inside the turn to find the last visible item in `folded`.
    for (let i = endIdx; i >= 0; i--) {
      const item = items[i];
      const rawId = item.type === 'event' ? item.ev.id : item.id;
      const shownId = shownKeyOf.get(rawId);
      if (shownId) {
        out.set(shownId, files);
        break;
      }
    }
  }
  return out;
}
