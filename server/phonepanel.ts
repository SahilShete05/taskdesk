import type { ChatEvent, Task } from './store.ts';
import { LOCAL_RE, PR_RE, URL_RE } from '../web/panellinks.ts';

// GET /tasks/:id/panel, only while the sheet is open. Keep the list and the offline cache slim.
export function phonePanel(task: Partial<Task>, events: ChatEvent[], fullContext: boolean) {
  const links = new Map<string, string>();
  function add(url: string, label = '') {
    let clean = url.replace(/[.,;:]+$/, '');
    clean = clean.match(PR_RE)?.[0] ?? clean;
    if (!/^https?:\/\//.test(clean) || LOCAL_RE.test(clean) || !URL.canParse(clean)) return;
    links.set(clean, label || links.get(clean) || clean);
  }
  for (const e of events) {
    if (e.hidden) continue;
    if (e.kind === 'ask' || e.kind === 'done') for (const l of e.links) add(l.url, l.label);
    const text = e.kind === 'ask' ? e.question + '\n' + (e.context ?? '') : e.kind === 'done' ? e.summary
      : e.kind === 'assistant' || e.kind === 'user' ? e.text : '';
    for (const m of text.matchAll(URL_RE)) add(m[2] ?? m[3], m[1]);
  }
  const provider = task.provider ?? 'claude';
  const reported = task.reportedContext?.provider === provider ? task.reportedContext : undefined;
  const context = task.incognito || (!reported && provider !== 'claude') ? undefined : {
    used: reported?.used ?? task.contextUsed,
    capacity: reported?.capacity ?? task.contextWindow ?? (fullContext ? 1_000_000 : 400_000),
  };
  return {
    brief: task.brief,
    context,
    outputs: [...links].reverse().map(([url, label]) => ({ url, label })),
    connectors: task.mcp?.servers ?? [],
    subagents: (task.subagents ?? []).map(({ description, status }) => ({ description, status })),
  };
}
