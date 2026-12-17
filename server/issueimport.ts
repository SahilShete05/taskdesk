// The imports of the To-dos page (advanced view, ⋯ › Import…, docs/todos.md "Import"): Linear, GitHub Issues and a CSV
// file (Jira, Asana, Trello, ClickUp, Notion, Linear's own export …). Each brings the open issues with their key,
// status, priority, labels (with their colors), due date, description and who does it, into a shared group (a Linear
// team, a GitHub repository, the file's project). Run again, it adds the new ones and moves the ones imported before
// to the status they have there now when that changed there (server/issues.ts `importIssues`, `followsOutside`).
//
// Who reads what: Linear with the person's own key (LINEAR_API_KEY in their Keys, Settings › Passwords and keys), else
// the server's key, which reads the whole workspace (then only an admin imports); GitHub with the person's own `gh`
// login, run as them; a CSV file is what the person uploads. People are matched by email, GitHub login or name.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { linearKey } from './linear.ts';
import { importIssues, importedCount, openImported, type ImportedIssue } from './issues.ts';
import { DATA_DIR } from './store.ts';
import { getPerson, isMultiplayer, listPeople, type Person } from './people.ts';
import { serverSecret } from './secrets.ts';
import { githubLogin, githubLoginNow } from './github.ts';
import { runAs } from './runas.ts';
import { capOutput } from './capout.ts';
import { cleanEnv } from './env.ts';
import type { IssueStatus } from '../web/issues.ts';

export type ImportResult = { added: number; updated: number; skipped: number; groups: string[] };

/** A group key from a name: its first letters, upper case ("taskdesk" → "TAS"); issues.ts makes another when taken. */
export const keyFrom = (name: string): string => {
  const k = name.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^[0-9]+/, '').slice(0, 3);
  return k.length >= 2 ? k : 'IMP';
};

// ---------- Linear ----------

export type LinearNode = {
  id: string;
  identifier: string;
  title: string;
  description?: string | null;
  priority: number;
  dueDate?: string | null;
  url: string;
  createdAt: string;
  state: { name: string; type: string };
  team: { key: string; name: string };
  labels: { nodes: { name: string; color?: string | null; parent?: { name: string } | null }[] };
  assignee?: { email?: string | null; name?: string | null } | null;
  /** In Linear's trash (deleted there): its state still says what it was before. */
  trashed?: boolean | null;
};

/** Linear's state → ours: a started state named like "review" is In review. */
export function statusOf(state: { name: string; type: string }): IssueStatus {
  switch (state.type) {
    case 'completed':
      return 'done';
    case 'canceled':
      return 'canceled';
    case 'started':
      return /review/i.test(state.name) ? 'review' : 'progress';
    case 'unstarted':
      return 'todo';
    default:
      return 'backlog';
  }
}

/** One Linear issue as ours. `personOf`: a person id for an email (or null). Grouped labels read "Size: M". */
export function fromLinear(n: LinearNode, personOf: (email: string) => string | null): ImportedIssue {
  const labelColors: Record<string, string> = {};
  const labels = n.labels.nodes.map((l) => {
    const name = (l.parent?.name ? `${l.parent.name}: ${l.name}` : l.name).slice(0, 30);
    if (l.color) labelColors[name] = l.color;
    return name;
  });
  const assignee = n.assignee?.email ? personOf(n.assignee.email) : null;
  const status = n.trashed ? 'canceled' : statusOf(n.state);
  return {
    ext: { linear: n.id, url: n.url },
    key: n.identifier,
    text: n.title,
    ...(n.description ? { notes: n.description } : {}),
    // Not started and nobody on it: the backlog; started by someone not on this server: Todo, nobody yet.
    status: status === 'todo' && !assignee ? 'backlog' : status,
    priority: Math.max(0, Math.min(4, Math.round(n.priority || 0))),
    labels,
    labelColors,
    group: { name: n.team.name, key: n.team.key.toUpperCase() },
    assignee,
    ...(n.dueDate ? { due: n.dueDate } : {}),
    at: Date.parse(n.createdAt) || Date.now(),
  };
}

const FIELDS = 'id identifier title description priority dueDate url createdAt state { name type } team { key name } labels { nodes { name color parent { name } } } assignee { email name } trashed';
const QUERY = `query($after: String, $teams: [String!]) { issues(first: 100, after: $after, filter: { state: { type: { nin: ["completed", "canceled"] } }, team: { key: { in: $teams } } }) { nodes { ${FIELDS} } pageInfo { hasNextPage endCursor } } }`;
const QUERY_ALL = QUERY.replace(', $teams: [String!]', '').replace(', team: { key: { in: $teams } }', '');
// With the archived ones: Linear archives a done issue after a while and a deleted one at once (its trash), and lists
// neither without includeArchived, so they would stay open here for good.
const QUERY_IDS = `query($ids: [ID!]) { issues(first: 100, includeArchived: true, filter: { id: { in: $ids } }) { nodes { ${FIELDS} } } }`;

/** The Linear key this person imports with: their own (LINEAR_API_KEY in their Keys), else the server's. */
export function linearKeyFor(person: string | null): { key: string; own: boolean } | null {
  const own = serverSecret(person, 'LINEAR_API_KEY') ?? serverSecret(person, 'LINEAR_ADMIN_API_KEY');
  if (own) return { key: own, own: true };
  const k = linearKey();
  return k ? { key: k, own: false } : null;
}

export const NO_LINEAR_KEY = 'No Linear key yet: add your Linear API key as LINEAR_API_KEY (Settings › Passwords and keys › Keys). Linear makes one under Settings › Account › Security & access › Personal API keys.';

async function linear<T>(key: string, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch('https://api.linear.app/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: key },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as { data?: T; errors?: { message: string }[] };
  if (!body.data) throw new Error(`Linear: ${body.errors?.[0]?.message ?? `HTTP ${res.status}`}`);
  return body.data;
}

/** The Linear teams this key sees, for the team picker. */
export async function linearTeams(key: string): Promise<{ key: string; name: string }[]> {
  const d = await linear<{ teams: { nodes: { key: string; name: string }[] } }>(key, '{ teams(first: 250) { nodes { key name } } }');
  return d.teams.nodes.map((t) => ({ key: t.key, name: t.name })).sort((a, b) => a.name.localeCompare(b.name));
}

/** A person for an email: on a shared server by their logins or git email; alone, everyone is "me". */
function personByEmail(): (email: string) => string | null {
  if (!isMultiplayer()) return () => 'me';
  const people = listPeople();
  return (email) => {
    const e = email.toLowerCase();
    return people.find((p) => p.logins.some((l) => l.toLowerCase() === e) || p.git.email.toLowerCase() === e)?.id ?? null;
  };
}

export async function importLinear(person: string | null, key: string, teams?: string[]): Promise<ImportResult> {
  const nodes: LinearNode[] = [];
  let after: string | null = null;
  // To the last page, however many: a run that stopped early would stop at the same issue every time.
  const read = new Set<string | null>();
  for (;;) {
    read.add(after);
    type Page = { issues: { nodes: LinearNode[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };
    const d: Page = await linear<Page>(key, teams?.length ? QUERY : QUERY_ALL, { after, ...(teams?.length ? { teams } : {}) });
    nodes.push(...d.issues.nodes);
    if (!d.issues.pageInfo.hasNextPage) break;
    after = d.issues.pageInfo.endCursor;
    // More to come, but from no new place: never ask for the same page forever.
    if (read.has(after)) throw new Error('Linear stopped sending the list of issues partway. Nothing was imported; try again.');
  }
  // Imported before and still open here, but not in the open list now: closed (or moved) there. Ask for their state.
  const open = new Set(nodes.map((n) => n.id));
  const gone = openImported(person, 'linear').map((e) => e.linear!).filter((id) => !open.has(id));
  for (let i = 0; i < gone.length && i < 1000; i += 100) {
    const d = await linear<{ issues: { nodes: LinearNode[] } }>(key, QUERY_IDS, { ids: gone.slice(i, i + 100) });
    nodes.push(...d.issues.nodes);
  }
  const personOf = personByEmail();
  return importIssues(person, nodes.map((n) => fromLinear(n, personOf)));
}

// ---------- GitHub ----------

/** One GitHub issue as `gh api … --jq` gives it (GH_ISSUE). */
export type GithubIssue = {
  number: number;
  title: string;
  body?: string | null;
  state: 'open' | 'closed';
  reason?: string | null;
  labels: { name: string; color?: string | null }[];
  assignees: string[];
  due?: string | null;
  url: string;
  created: string;
};
const GH_ISSUE = '{number, title, body, state, reason: .state_reason, labels: [.labels[] | {name, color}], assignees: [.assignees[].login], due: .milestone.due_on, url: .html_url, created: .created_at}';

/** A priority from a label ("P1", "priority: high", "urgent"); 0 without one. */
export function priorityFromLabels(labels: string[]): number {
  for (const l of labels) {
    const s = l.toLowerCase().replace(/^(priority|prio)\s*[:/-]?\s*/, '').trim();
    if (/^(p0|urgent|critical|blocker)$/.test(s)) return 1;
    if (/^(p1|high)$/.test(s)) return 2;
    if (/^(p2|medium|normal)$/.test(s)) return 3;
    if (/^(p3|p4|low|minor)$/.test(s)) return 4;
  }
  return 0;
}

/** One GitHub issue of `repo` ("owner/name") as ours. */
export function fromGithub(repo: string, g: GithubIssue, personOf: (login: string) => string | null): ImportedIssue {
  const name = repo.split('/')[1] ?? repo;
  const labels = g.labels.map((l) => l.name.slice(0, 30));
  const labelColors = Object.fromEntries(g.labels.filter((l) => l.color).map((l) => [l.name.slice(0, 30), l.color!]));
  const assignee = g.assignees.map(personOf).find((p) => p) ?? null;
  const status: IssueStatus = g.state === 'closed' ? (g.reason === 'not_planned' ? 'canceled' : 'done') : assignee ? 'todo' : 'backlog';
  return {
    ext: { github: `${repo}#${g.number}`, url: g.url },
    key: `${repo}#${g.number}`,
    num: g.number,
    text: g.title,
    ...(g.body ? { notes: g.body } : {}),
    status,
    priority: priorityFromLabels(labels),
    labels,
    labelColors,
    group: { name, key: keyFrom(name) },
    assignee,
    ...(g.due ? { due: g.due.slice(0, 10) } : {}),
    at: Date.parse(g.created) || Date.now(),
  };
}

const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const GH_CAP = 32 * 1024 * 1024;

/** Runs `gh api <args>` as the person (their own login) or, alone, as this user; its stdout. The output goes through
 *  base64 on a shared server: the wrapper's terminal must not touch the JSON. */
function ghApi(person: Person | undefined, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const fail = (why: string) => reject(new Error(why || 'GitHub did not answer. Is the GitHub CLI signed in (Settings › General › GitHub)?'));
    if (person) {
      let child: ReturnType<typeof runAs>;
      try {
        child = runAs(person, 'pty', ['-c', 'set -o pipefail; env -u GH_TOKEN -u GITHUB_TOKEN gh api --hostname github.com "$@" 2>/dev/null | base64 -w0', 'taskdesk-import', ...args], {
          cwd: path.join(process.env.TASKDESK_PEOPLE_HOME ?? '/home', person.linuxUser),
          unit: `td-import-${randomUUID().replace(/-/g, '').slice(0, 12)}`,
        });
      } catch (e) {
        return fail((e as Error).message);
      }
      const out = capOutput(child, [child.stdout], GH_CAP);
      child.stderr?.resume();
      const timer = setTimeout(() => child.kill(), 120_000);
      child.once('error', (e) => (clearTimeout(timer), fail(e.message)));
      child.once('exit', (code) => {
        clearTimeout(timer);
        if (code !== 0 || out.over) return fail(out.over ? 'GitHub sent more than 32 MB.' : '');
        resolve(Buffer.from(out.text.replace(/\s+/g, ''), 'base64').toString('utf8'));
      });
      return;
    }
    execFile('gh', ['api', '--hostname', 'github.com', ...args], { env: cleanEnv(), timeout: 120_000, maxBuffer: GH_CAP }, (err, out) => (err ? fail('') : resolve(String(out))));
  });
}

/** One JSON value per line (`--jq` output). */
const lines = <T>(out: string): T[] =>
  out
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l) as T);

/** The repositories the person's GitHub login can read, most recently pushed first (the repo picker): every page, as
 *  a login in an organization often sees more than 100. */
export async function githubRepos(person: Person | undefined): Promise<{ name: string; private: boolean; open: number }[]> {
  const out = await ghApi(person, ['--paginate', 'user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member', '--jq', '.[] | select(.has_issues) | {name: .full_name, private, open: .open_issues_count}']);
  return lines<{ name: string; private: boolean; open: number }>(out);
}

/** A person for a GitHub login: alone, the own login is "me"; on a shared server each person's own login. */
async function personByGithub(person: Person | undefined): Promise<(login: string) => string | null> {
  if (!isMultiplayer()) {
    const mine = (await githubLoginNow(undefined))?.toLowerCase();
    return (l) => (mine && l.toLowerCase() === mine ? 'me' : null);
  }
  const people = listPeople();
  if (person) await githubLoginNow(person);
  return (l) => people.find((p) => githubLogin(p)?.toLowerCase() === l.toLowerCase())?.id ?? null;
}

export async function importGithub(personId: string | null, repos: string[]): Promise<ImportResult> {
  const person = personId && isMultiplayer() ? getPerson(personId) : undefined;
  const list = repos.filter((r) => REPO.test(r));
  if (!list.length) throw new Error('Pick at least one repository.');
  const personOf = await personByGithub(person);
  const items: ImportedIssue[] = [];
  for (const repo of list) {
    // The open issues (pull requests are issues too on GitHub's list: left out).
    const out = await ghApi(person, ['--paginate', `repos/${repo}/issues?state=open&per_page=100`, '--jq', `.[] | select(.pull_request | not) | ${GH_ISSUE}`]);
    items.push(...lines<GithubIssue>(out).map((g) => fromGithub(repo, g, personOf)));
  }
  // Imported before, still open here, no longer open there: ask each one's state (closed, or gone: left as it is).
  const open = new Set(items.map((x) => x.ext.github));
  const gone = openImported(personId, 'github')
    .map((e) => e.github!)
    .filter((id) => !open.has(id) && list.includes(id.split('#')[0]))
    .slice(0, 200);
  for (const id of gone) {
    const [repo, n] = id.split('#');
    try {
      items.push(fromGithub(repo, JSON.parse(await ghApi(person, [`repos/${repo}/issues/${n}`, '--jq', GH_ISSUE])) as GithubIssue, personOf));
    } catch {
      // deleted or moved there: it stays as it is here
    }
  }
  return importIssues(personId, items);
}

// ---------- CSV ----------

/** RFC 4180 rows; the separator is the one of , ; or tab the header line has most of. A header with none of them is a
 * list of one column: each line is one cell, so a title with a comma ("Buy milk, eggs and bread") stays whole. */
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^﻿/, '');
  const head = t.slice(0, t.search(/\r?\n/) >>> 0 || t.length);
  const [best, parts] = [',', ';', '\t'].map((s) => [s, head.split(s).length] as const).sort((a, b) => b[1] - a[1])[0];
  const sep = parts > 1 ? best : null;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) row.push(cell), (cell = '');
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(cell), rows.push(row), (row = []), (cell = '');
    } else cell += c;
  }
  if (cell !== '' || row.length) row.push(cell), rows.push(row);
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export type CsvField = 'title' | 'id' | 'status' | 'priority' | 'assignee' | 'labels' | 'due' | 'notes' | 'created' | 'group' | 'completed' | 'url';

/** The header names each field goes by in the common exports (Jira, Asana, Trello, ClickUp, Notion, Linear, GitHub). */
const HEADERS: Record<CsvField, string[]> = {
  title: ['summary', 'title', 'name', 'task name', 'card name', 'task', 'issue', 'subject'],
  id: ['issue key', 'key', 'id', 'issue id', 'task id', 'card id', 'identifier', 'task custom id', 'number'],
  status: ['status', 'state', 'list name', 'section/column', 'list', 'column', 'stage'],
  priority: ['priority'],
  assignee: ['assignee', 'assignee email', 'assignees', 'owner', 'assigned to', 'members'],
  // Every column of these names, together (Jira repeats Labels; its Issue Type, Bug or Story, is a label too).
  labels: ['labels', 'label', 'tags', 'tag', 'issue type', 'type'],
  due: ['due date', 'due', 'due at', 'deadline', 'due on'],
  notes: ['description', 'notes', 'card description', 'task content', 'content', 'body', 'details'],
  created: ['created', 'created at', 'created date', 'date created', 'created on'],
  group: ['project', 'team', 'board name', 'board', 'project name', 'projects', 'space'],
  completed: ['completed at', 'completed', 'closed', 'resolved', 'date done', 'archived'],
  url: ['url', 'link', 'card url', 'task url', 'issue url'],
};

/** Which column each field reads (labels may come from several: Jira repeats its Labels column). */
export function csvColumns(header: string[]): Partial<Record<CsvField, number[]>> {
  const norm = header.map((h) => h.trim().toLowerCase().replace(/\s+/g, ' '));
  const out: Partial<Record<CsvField, number[]>> = {};
  const used = new Set<number>();
  for (const f of Object.keys(HEADERS) as CsvField[]) {
    if (f === 'labels') {
      const at = norm.flatMap((h, i) => (HEADERS.labels.includes(h) && !used.has(i) ? [i] : []));
      if (at.length) out.labels = at;
      continue;
    }
    for (const name of HEADERS[f]) {
      const at = norm.findIndex((h, i) => h === name && !used.has(i));
      if (at < 0) continue;
      out[f] = [at];
      used.add(at);
      break;
    }
  }
  return out;
}

/** Status words of the common tools → ours. */
export function csvStatus(s: string): IssueStatus {
  const v = s.trim().toLowerCase();
  if (!v) return 'todo';
  if (/cancel|won'?t|wont|declined|rejected|duplicate|obsolete|not planned/.test(v)) return 'canceled';
  if (/\b(done|closed|complete|completed|resolved|finished|shipped|released|erledigt)\b/.test(v)) return 'done';
  if (/review|qa\b|testing|to check|verify/.test(v)) return 'review';
  // Jira's "Selected for Development", "Ready", "Not started": not begun yet.
  if (/^(to ?do|open|new|selected|ready|planned|next|not started)\b/.test(v)) return 'todo';
  if (/progress|doing|started|active|in dev|development|working|blocked/.test(v)) return 'progress';
  if (/backlog|icebox|triage|someday|idea|later|unscheduled/.test(v)) return 'backlog';
  return 'todo';
}

/** Priority words or numbers → 0 none, 1 urgent … 4 low (Linear's scale). */
export function csvPriority(s: string): number {
  const v = s.trim().toLowerCase();
  if (/^[1-4]$/.test(v)) return Number(v);
  if (/urgent|highest|critical|blocker|\bp0\b/.test(v)) return 1;
  if (/high|\bp1\b|major/.test(v)) return 2;
  if (/medium|normal|\bp2\b/.test(v)) return 3;
  if (/low|minor|trivial|\bp3\b|\bp4\b/.test(v)) return 4;
  return 0;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y < 100 ? 2000 + y : y}-${pad(m)}-${pad(d)}` : null);

const SLASH_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/;

/** Whether a column's d/d/yyyy dates put the day first (UK, Europe, India: 16/12/2026) rather than the month (US):
 *  one date whose first number cannot be a month, and none whose second one cannot, as a spreadsheet decides. */
export function dayFirstDates(cells: string[]): boolean {
  const slash = cells.map((c) => SLASH_DATE.exec(c.trim())).filter((m) => m !== null);
  return slash.some((m) => +m[1] > 12) && !slash.some((m) => +m[2] > 12);
}

/** A date in the exports' forms as YYYY-MM-DD: ISO, Jira's 16/Dec/26, US 12/16/2026 (16/12/2026 with `dayFirst`, see
 *  dayFirstDates), German 16.12.2026, "Dec 16, 2026",
 *  and Unix time in milliseconds or seconds (ClickUp's Due Date and Date Created; the text is in its "… Text" columns). */
export function csvDate(s: string, dayFirst = false): string | null {
  const v = s.trim();
  if (/^\d{10}(?:\d{3})?$/.test(v)) {
    const d = new Date(v.length === 10 ? +v * 1000 : +v);
    return ymd(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})\/([A-Za-z]{3})[a-z]*\/(\d{2,4})/.exec(v);
  if (m && MONTHS.includes(m[2].toLowerCase())) return ymd(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  m = SLASH_DATE.exec(v);
  if (m) return dayFirst ? ymd(+m[3], +m[2], +m[1]) : ymd(+m[3], +m[1], +m[2]);
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{2,4})/.exec(v);
  if (m) return ymd(+m[3], +m[2], +m[1]);
  const t = Date.parse(v);
  if (!Number.isNaN(t) && /[a-z]/i.test(v)) {
    const d = new Date(t);
    return ymd(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }
  return null;
}

const KEY_LIKE = /^([A-Za-z][A-Za-z0-9]{0,9})-(\d{1,7})$/;

/** A person for an assignee cell (email, login or name); alone, anyone named is "me". */
function personByCell(): (cell: string) => string | null {
  if (!isMultiplayer()) return (c) => (c.trim() ? 'me' : null);
  const people = listPeople();
  return (cell) => {
    for (const part of cell.split(/[,;]/).map((x) => x.trim().toLowerCase()).filter(Boolean)) {
      const p = people.find((x) => x.logins.some((l) => l.toLowerCase() === part) || x.git.email.toLowerCase() === part || x.name.toLowerCase() === part || x.id === part);
      if (p) return p.id;
    }
    return null;
  };
}

/** The rows of a CSV file as ours. `name`: the file's name, the group when the file names no project. */
export function fromCsv(rows: string[][], name: string, personOf: (cell: string) => string | null = personByCell()): { items: ImportedIssue[]; columns: Partial<Record<CsvField, string>> } {
  const [header = [], ...body] = rows;
  const col = csvColumns(header);
  const columns = Object.fromEntries(Object.entries(col).map(([f, at]) => [f, [...new Set(at!.map((i) => header[i].trim()))].join(', ')])) as Partial<Record<CsvField, string>>;
  if (col.title === undefined) return { items: [], columns };
  const cell = (r: string[], f: CsvField) => (col[f] ? (r[col[f]![0]] ?? '').trim() : '');
  // Each date column reads its d/d/yyyy dates in one order, the one its cells show.
  const dayFirst = (f: CsvField) => dayFirstDates(body.map((r) => cell(r, f)));
  const dueDayFirst = dayFirst('due');
  const createdDayFirst = dayFirst('created');
  const fileGroup = name.replace(/\.(csv|tsv|txt)$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, 60) || 'Imported';
  const items: ImportedIssue[] = [];
  for (const r of body) {
    const text = cell(r, 'title');
    if (!text) continue;
    const id = cell(r, 'id');
    const key = KEY_LIKE.test(id) ? id.toUpperCase() : '';
    const groupName = cell(r, 'group').split(/[,;]/)[0].trim().slice(0, 60) || fileGroup;
    const completed = cell(r, 'completed');
    let status = csvStatus(cell(r, 'status'));
    if (completed && !/^(false|no|0)$/i.test(completed) && status !== 'canceled') status = 'done';
    const assignee = personOf(cell(r, 'assignee'));
    if (status === 'todo' && !assignee) status = 'backlog';
    const labels = [...new Set((col.labels ?? []).flatMap((i) => (r[i] ?? '').split(/[,;|]/).map((l) => l.trim().slice(0, 30)).filter(Boolean)))];
    const due = csvDate(cell(r, 'due'), dueDayFirst);
    const created = csvDate(cell(r, 'created'), createdDayFirst);
    const notes = cell(r, 'notes');
    const url = cell(r, 'url');
    // The same row again (the same file once more, or a newer export): its id, else its title, group and date.
    const ext = `${groupName.toLowerCase()}/${id || createHash('sha1').update(`${text}\n${created ?? ''}`).digest('hex').slice(0, 12)}`;
    items.push({
      ext: { csv: ext, ...(/^https?:\/\//.test(url) ? { url } : {}) },
      key,
      ...(key ? { num: Number(KEY_LIKE.exec(key)![2]) } : {}),
      text,
      ...(notes ? { notes } : {}),
      status,
      priority: csvPriority(cell(r, 'priority')),
      labels,
      group: { name: groupName, key: key ? KEY_LIKE.exec(key)![1].toUpperCase().slice(0, 6) : keyFrom(groupName) },
      assignee,
      ...(due ? { due } : {}),
      at: created ? Date.parse(`${created}T12:00:00Z`) : Date.now(),
    });
  }
  return { items, columns };
}

export type CsvPreview = { columns: Partial<Record<CsvField, string>>; rows: number; open: number; groups: string[]; sample: { key: string; text: string; status: IssueStatus; priority: number; labels: string[]; due?: string; assigned: boolean }[] };

/** What a CSV file would bring, without importing (the dialog shows it first). */
export function previewCsv(text: string, name: string): CsvPreview {
  const { items, columns } = fromCsv(parseCsv(text), name);
  const open = items.filter((x) => x.status !== 'done' && x.status !== 'canceled');
  return {
    columns,
    rows: items.length,
    open: open.length,
    groups: [...new Set(open.map((x) => x.group.name))],
    sample: open.slice(0, 5).map((x) => ({ key: x.key, text: x.text, status: x.status, priority: x.priority, labels: x.labels, ...(x.due ? { due: x.due } : {}), assigned: !!x.assignee })),
  };
}

export function importCsv(person: string | null, text: string, name: string): ImportResult {
  const { items } = fromCsv(parseCsv(text), name);
  if (!items.length) throw new Error('No to-dos found: the file needs a header row with a title column (Summary, Title, Name, Task name or Card name).');
  return importIssues(person, items);
}

// ---------- The runs (Settings › To-dos › Import) ----------

export type ImportSource = 'linear' | 'github' | 'csv';
/** One import run: when, what it read (teams, repositories, the file's name) and what it did. */
export type ImportRun = { source: ImportSource; at: number; what: string[] } & ImportResult;
const RUNS = () => path.join(DATA_DIR, 'issue-imports.json');
const KEEP = 20;

function readRuns(): Record<string, ImportRun[]> {
  try {
    const v = JSON.parse(fs.readFileSync(RUNS(), 'utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/** Keeps the person's last runs (the newest first), so the Import page can say what came in when. */
export function recordRun(person: string | null, source: ImportSource, what: string[], r: ImportResult): ImportResult {
  const all = readRuns();
  const k = person ?? '';
  all[k] = [{ source, at: Date.now(), what: what.slice(0, 20), ...r }, ...(all[k] ?? [])].slice(0, KEEP);
  const tmp = `${RUNS()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 });
  fs.renameSync(tmp, RUNS());
  return r;
}

export type SourceStatus = { all: number; open: number; runs: ImportRun[] };
/** Per source: the to-dos from it this person sees here and their last runs of it (3, newest first). */
export function importStatus(person: string | null): Record<ImportSource, SourceStatus> {
  const runs = readRuns()[person ?? ''] ?? [];
  const one = (s: ImportSource): SourceStatus => ({ ...importedCount(person, s), runs: runs.filter((r) => r.source === s).slice(0, 3) });
  return { linear: one('linear'), github: one('github'), csv: one('csv') };
}
