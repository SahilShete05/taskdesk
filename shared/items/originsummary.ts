// The one-line summary of a message an automation sent (the folded Automation row). Pure; the phone apps port it
// (iOS `AutomationRow.summary` in NoteRow.swift, Android `AutomationSummary` in NoteRow.kt) and all three run
// shared/items/originsummary.cases.json.
//
// The first line that is not blank. A prompt that opens with Taskdesk's bracketed header for the agent
// ("[Taskdesk Inbox: a round of 10 conversations with new messages.] Work through each…") shows the header's words
// instead, without the brackets: "A round of 10 conversations with new messages." When the bracketed preamble fills
// the whole first line and another line follows (e.g. a fresh scheduled run or care repair preamble), the summary is
// that next non-blank line. The opened row keeps the whole text.

const HEADER = /^\[Taskdesk(?: [^:\]\n]{1,40})?:\s*([^\]\n]*)\]/;

/** When a bracketed preamble contains internal instructions after the first sentence, keep only that first sentence. */
function firstSentence(s: string): string {
  const i = s.indexOf('. ');
  return i > 0 ? s.slice(0, i + 1) : s;
}

export function automationSummary(text: string): string {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const first = lines[0] ?? '';
  const m = HEADER.exec(first);
  if (!m) return first;
  if (m[0].length === first.length && lines.length > 1) return lines[1];
  const inner = firstSentence(m[1].trim());
  if (!inner) return first;
  return inner.charAt(0).toUpperCase() + inner.slice(1);
}

const URL_CUT = /(?: (?:for|to|from|at|on|in|fetching|loading|reaching|calling|opening|getting|posting))?\s+https?:\/\/\S.*$/i;
const JSON_CUT = /\s+[\{\[].*$/;
const DASH_CUT = /\s+[—–]\s+.*$/;
const PAREN_CUT = /\s+\([^)]{20,}.*$/;
const COLON_CUT = /:\s+.{25,}$/;
const TRAIL_PUNCT = /[:;,—–-]+\s*$/;

/** Short one-line summary for a freeform error row when folded; expanding reveals the full error text.
 *  Ported to iOS (`Notes.errorSummary` in NoteRow.swift) and Android (`ErrorSummary.of` in NoteRow.kt);
 *  all three run `errorCases` in shared/items/originsummary.cases.json. */
export function errorSummary(text: string): string {
  const first = text.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  if (!first) return '';
  let s = first;
  const apply = (re: RegExp) => {
    const next = s.replace(re, '').replace(TRAIL_PUNCT, '').trim();
    if (next.length >= 4) s = next;
  };
  if (/https?:\/\//i.test(s)) apply(URL_CUT);
  if (s.length > 60) {
    apply(JSON_CUT);
    apply(DASH_CUT);
    apply(PAREN_CUT);
    apply(COLON_CUT);
  }
  return s;
}
