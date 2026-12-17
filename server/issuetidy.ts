// The background tidy of a new issue (Issues' quick add, `tidy: true`): a small model gives it a clear short title,
// a group and a few labels from the ones in use, so the person only types a line. Nothing the person set is changed:
// a group or labels given stay. Off with TASKDESK_ISSUE_TIDY=off.
import { findIssue, listIssues, updateIssue, type Issue } from './issues.ts';
import { clip } from '../web/imagerefs.ts';

/** What the model answered, checked against what exists: a known group, labels (at most two new ones). */
export function readTidy(raw: string, groups: { id: string; name: string }[], labels: string[]): { title?: string; group?: string; labels?: string[] } {
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return {};
  let j: { title?: unknown; group?: unknown; labels?: unknown };
  try {
    j = JSON.parse(m[0]);
  } catch {
    return {};
  }
  const out: { title?: string; group?: string; labels?: string[] } = {};
  if (typeof j.title === 'string' && j.title.trim()) out.title = j.title.replace(/\s+/g, ' ').trim().slice(0, 120);
  if (typeof j.group === 'string') {
    const g = groups.find((x) => x.name.toLowerCase() === String(j.group).trim().toLowerCase());
    if (g) out.group = g.id;
  }
  if (Array.isArray(j.labels)) {
    const known = new Map(labels.map((l) => [l.toLowerCase(), l]));
    let fresh = 0;
    const picked: string[] = [];
    for (const x of j.labels) {
      if (typeof x !== 'string' || !x.trim()) continue;
      const k = known.get(x.trim().toLowerCase());
      if (k) picked.push(k);
      else if (fresh < 2 && x.trim().length <= 20) (fresh++, picked.push(x.trim().toLowerCase()));
    }
    if (picked.length) out.labels = [...new Set(picked)].slice(0, 3);
  }
  return out;
}

const SYSTEM = 'You file issues in a small team\'s issue tracker. Answer with one JSON object only: {"title": "...", "group": "...", "labels": ["..."]}. title: the same task as a clear, short imperative title in the language it was written in (fix typos, capitalise the first word, at most 80 characters, no key, no trailing dot). group: exactly one of the given groups that fits, or "" when none clearly fits. labels: 1 to 3 short lowercase labels, the given ones first; a new one only when none fits.';

export function tidyLater(person: string | null, issue: Issue) {
  if (process.env.TASKDESK_ISSUE_TIDY === 'off') return;
  // The store hands out its own object: remember when it was made, to see a change by the person meanwhile.
  const stamp = issue.updatedAt;
  void (async () => {
    try {
      const l = listIssues(person);
      const groups = l.groups.map((g) => ({ id: g.id, name: g.name }));
      const labels = l.labels.map((x) => x.name);
      const prompt = `Groups: ${groups.map((g) => g.name).join(', ') || '(none)'}\nLabels in use: ${labels.join(', ') || '(none)'}\nIssue: ${issue.text}${issue.notes ? `\nNotes: ${clip(issue.notes, 800)}` : ''}`;
      const { askSmall } = await import('./runner.ts');
      const t = readTidy(await askSmall(SYSTEM, prompt, undefined, { person }), groups, labels);
      const now = findIssue(person, issue.id);
      // The person changed it meanwhile: their version stays.
      if (!now || now.updatedAt !== stamp) return;
      const set: Record<string, unknown> = {};
      if (t.title && t.title !== now.text) set.title = t.title;
      if (t.group && !now.group) set.group = t.group;
      if (t.labels && !now.labels.length) set.labels = t.labels;
      if (Object.keys(set).length) updateIssue({ person, agent: true }, issue.id, set);
    } catch (e) {
      console.error(`[issues] tidy: ${(e as Error).message}`);
    }
  })();
}
