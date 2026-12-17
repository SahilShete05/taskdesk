// A new task's first title, like Claude Code's session titles: the task shows the start of its first message at once,
// then one small-model call (summarize in runner.ts, together with the one-sentence brief) gives it a short name.
// Only a title that is still the automatic one is replaced: a title the person, the agent (set_title), a to-do or a
// next step gave stays. Pure, tested in firsttitle.test.ts.

import { clip, cutLine } from '../web/imagerefs.ts';

const IMAGE_REF = /\[image[ \u00A0]#\d+\]/gi;
const ATTACHED_MARKERS = ['\n\nAttached files (open them with the Read tool):', '\n\nElements picked in the local browser', '\n\nElements picked in the preview'];
const LEADING_MARKERS = ['Attached files (open them with the Read tool):', 'Elements picked in the local browser', 'Elements picked in the preview'];

/** Strips attached-file footers and inline `[image #n]` markers from a prompt before deriving a display title. */
export function cleanPromptText(prompt: string): string {
  let text = prompt;
  for (const m of ATTACHED_MARKERS) {
    const i = text.indexOf(m);
    if (i >= 0) text = text.slice(0, i);
  }
  const trimmed = text.trim();
  if (LEADING_MARKERS.some((m) => trimmed.startsWith(m))) return '';
  return text.replace(IMAGE_REF, ' ');
}

/** The title a task gets from its text before the model's: the first non-empty line without image chips, at most 80 characters. */
export function promptTitle(prompt: string): string {
  const first =
    cleanPromptText(prompt)
      .split('\n')
      .map((l) => l.replace(/[ \t]+/g, ' ').trim())
      .find(Boolean) ?? '';
  return cutLine(first, 80) || 'New chat';
}

/** The small model's instructions: one title line and one summary line. */
export const BRIEF_TITLE_SYSTEM = 'You name and summarize requests for a chat list. Reply with exactly two lines and nothing else.';

/** `lang`: the language to write both lines in (the person's setting "Task names in the app's language"); without it
 *  both follow the language the task is written in, like an agent's answer. */
export function briefTitlePrompt(owner: string, prompt: string, lang?: string): string {
  const inLang = lang ? `Write it in ${lang}.` : 'Write it in the language the request is written in.';
  return `Request as ${owner} wrote it:\n${clip(prompt, 6000)}\n\nReply with exactly two lines:
Title: a short title for the chat list, 3 to 5 words, at most 38 characters so it fits the sidebar in one line, sentence case (only the first word and names capitalized), no quotes, no emoji, no period at the end. Say what the chat does, starting with a verb when it fits (e.g. "Fix login redirect on mobile", "Explain task naming", "Plan trip to Lisbon"). ${inLang}
Summary: one short sentence (max 25 words) that says what the request is. ${inLang}`;
}

/** A title without Markdown's marks, but with the same characters where they belong to the text: `user_id`, `C#`, `#123`,
 *  `*.ts`. Code marks go, so do bold and italics around words and a heading's `#` at the start. */
const unmark = (s: string) =>
  s
    .replace(/`/g, '')
    .trim()
    .replace(/^#+(?:\s+|$)/, '')
    .replace(/(?<!\/)\*{2,}(?!\/)/g, '') // also a single one: the label before the title may have taken its partner
    .replace(/(?<![\p{L}\p{N}*])\*(?=[^\s*])([^*]*[^\s*])\*(?![\p{L}\p{N}*])/gu, '$1')
    .replace(/^(__?)(?=[^\s_])([^_]*\s[^_]*[^\s_])\1$/, '$2'); // only around the whole title: `__init__` is a name

/** A model title cleaned for the list; '' when it is not usable. */
export function cleanTitle(raw: string): string {
  const t = unmark(
    raw
      .replace(/^\s*(?:[-*•]|\d+[.)])?\s*(?:\*\*)?\s*(?:title|titel)\s*(?:\*\*)?\s*:\s*(?:\*\*(?!\*))?/i, '')
      .replace(IMAGE_REF, ' '),
  )
    .trim()
    .replace(/^["'“„«]+|["'”“»]+$/g, '')
    .replace(/[.。]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t || t.length > 60) return '';
  return t;
}

/** Reads the model's two lines. A reply without the labels counts as a summary only (the older format). */
export function parseBriefTitle(text: string): { title: string; brief: string } {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const titleRe = /^(?:[-*•]|\d+[.)])?\s*(?:\*\*)?\s*(?:title|titel)\s*(?:\*\*)?\s*:/i;
  const briefRe = /^(?:[-*•]|\d+[.)])?\s*(?:\*\*)?\s*(?:summary|zusammenfassung)\s*(?:\*\*)?\s*:\s*(?:\*\*)?/i;
  const titleLine = lines.find((l) => titleRe.test(l));
  const briefLine = lines.find((l) => briefRe.test(l));
  const title = titleLine ? cleanTitle(titleLine) : '';
  const brief = (briefLine ? briefLine.replace(briefRe, '') : titleLine ? '' : text)
    .trim()
    .replace(/^["']|["']$/g, '')
    .slice(0, 300);
  return { title, brief };
}

/** Whether the model's title may replace the task's: only while the title is still the one made from the text. */
export function mayRetitle(task: { title: string; prompt: string }): boolean {
  return task.title === promptTitle(task.prompt);
}
