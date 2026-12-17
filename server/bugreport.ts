// Bug reports to the Taskdesk team (docs/bug-reports.md). A person reports a bug or an idea from any client (web, the
// desktop app, the iPhone, Android: "Report a bug"), or Taskdesk offers it by itself when it hits an error: a turn that
// ended in an error, or the orchestrator noticing that Taskdesk itself misbehaved (`offerReport`, a card with Send /
// See it first / Not now / Never ask). Nothing leaves without the person's own click (never an agent's call),
// except care's upstream reports, which the person's own setting allows (docs/care.md, routes/care.ts).
//
// What a report holds (schema taskdesk.bug-report/1): the person's text, the kind (bug or idea), where it came from,
// versions (Taskdesk, Claude Code, Node, OS, the client), the error with its stack trace, the client's last errors,
// this service's last error lines about the task, and the task's technical trail (tool names, failed steps, errors,
// the orchestrator's reasons; never what the person or the agent wrote), optionally a screenshot. Every text is masked
// before it is stored or sent: keys and tokens, email addresses, phone numbers, IP addresses, home folders, the
// people's names and logins, this machine's host and tailnet names. The preview shows exactly what leaves.
//
// Sending: POST JSON to TASKDESK_REPORT_URL (default the Taskdesk team's endpoint; `off` keeps reports here only and
// offers none), 15 s, no redirects. 200/201 with ok is sent; a 400 is refused (never tried again); anything else is
// kept and tried again every hour for 7 days. Kept in <data>/bug-reports/<id>.json (0600), deleted after 90 days.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { uploadMayGo } from './routes/media.ts';
import { readSafe } from './safefile.ts';
import { DATA_DIR, addEvent, getEvents, getTask, type ChatEvent, type Task } from './store.ts';
import { isThinking } from '../web/toolitem.ts';
import { getSettings, saveSettings } from './settings.ts';
import { isMultiplayer, listPeople } from './people.ts';
import { isServer } from './mode.ts';
import { getProvider } from './providers.ts';
import { clip } from '../web/imagerefs.ts';

export const SCHEMA = 'taskdesk.bug-report/1';
export const DEFAULT_REPORT_URL = 'https://reports.taskdesk.dev/api/taskdesk-reports';
/** Where Report it (via Email) ends up: the team's receiver (`TASKDESK_REPORT_URL`) mails each report there. */
export const SUPPORT_EMAIL = 'support@taskdesk.dev';

/** Where an agent takes a report on GitHub (the preferred way): issues of the open-source repo. */
export const reportRepo = (env: Record<string, string | undefined> = process.env) => env.TASKDESK_REPORT_REPO?.trim() || 'taskdeskdev/taskdesk';
export const TEXT_MAX = 5000;
export const SCREENSHOT_MAX_BYTES = 1_500_000;
const PER_HOUR = 10;
const OFFER_GAP = 24 * 3600_000;
const RETRY_DAYS = 7;
const KEEP_DAYS = 90;
/** A client's performance lines in a report: a summary of the last day and a few hang stacks. */
const PERF_LINES = 6;
const PERF_LINE_MAX = 2000;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export type ReportKind = 'bug' | 'idea';
export type ReportSource = 'manual' | 'error' | 'orchestrator' | 'crash';
export type ClientInfo = { platform?: string; version?: string; device?: string; screen?: string; userAgent?: string };
export type Parts = { system: boolean; errors: boolean; steps: boolean; screenshot: boolean };
export const ALL_PARTS: Parts = { system: true, errors: true, steps: true, screenshot: true };

/** What leaves this machine: the JSON the endpoint gets (the screenshot as a data URL). */
export type Report = {
  schema: typeof SCHEMA;
  report_id: string;
  install_ref: string;
  created_at: string;
  kind: ReportKind;
  source: ReportSource;
  text: string;
  summary?: string;
  contact?: string;
  app?: { version: string; commit: string | null; mode: 'mac' | 'server'; multiplayer: boolean };
  system?: { os: string; release: string; arch: string; node: string; claude_code: string | null; memory_gb: number };
  client?: ClientInfo;
  task?: { engine: string; model: string; place: string; status: string; pending: string | null; age_min: number; error?: string; steps?: string[] };
  errors?: { client?: string[]; service?: string[] };
  screenshot?: string;
};

export type Stored = { id: string; person: string | null; task?: string; status: 'offered' | 'pending' | 'sent' | 'kept' | 'refused' | 'declined' | 'github'; at: number; githubTask?: string; tries: number; triedAt?: number; sentAt?: number; lastError?: string; report: Report; /** An issue text an agent wrote for the person to approve (`offerDraft`), masked. */ draft?: Draft };

export type Draft = { title: string; body: string };

// ---------- masking ----------

/** A secret-looking run: base64, base64url or hex of 24+ characters. Our own ids (t_…, 8–20 chars) stay. */
const TOKEN_RUN = /[A-Za-z0-9+/=_-]{24,}/g;
const looksSecret = (run: string) => /[\d+=]/.test(run) && !/^[a-z]+(?:[-_][a-z]+)+$/.test(run);
function replaceToken(run: string): string {
  if (!run.includes('/')) return looksSecret(run) ? '[token]' : run;
  if (/[+=]/.test(run) || (/[A-Z]/.test(run) && /[a-z]/.test(run) && /\d/.test(run) && !run.includes('.'))) return '[token]';
  return run.split('/').map((s) => (s.length >= 24 && looksSecret(s) ? '[token]' : s)).join('/');
}
const PHONE = /\+\d[\d\s().-]{6,}\d|\b00[1-9][\d\s()/.-]{6,}\d|\(\d{3}\)\s?\d{3}[\s.-]?\d{4}|\b\d{3}[\s.-]\d{3}[\s.-]\d{4}\b|\b\d{10,15}\b/g;
const OCTET = '(?:25[0-5]|2[0-4]\\d|[01]?\\d\\d?)';
// Not a version after a name (a browser version after its name).
const IPV4 = new RegExp(`(?<![A-Za-z0-9.])(?<![A-Za-z]/)(?:${OCTET}\\.){3}${OCTET}(?!\\.?[A-Za-z0-9])`, 'g');
const IPV6 = /(?<![A-Za-z0-9:.])(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}(?![\w:])|(?<![A-Za-z0-9:.])(?:[0-9a-f]{1,4}:){1,6}:[0-9a-f]{0,4}(?::[0-9a-f]{1,4}){0,5}(?![\w:])/gi;
/** A Windows home folder (C:\Users\<name>, d:/users/<name>, or JSON-escaped with doubled backslashes) or a WSL home
 *  seen from Windows (\\wsl.localhost\<distro>\home\<name>, \\wsl$\…): the drive or share goes too, so only ~ is left.
 *  A name may have spaces (a local account made with a full name, "Alice Smith") when a folder follows it. */
const WINDOWS_HOME = /\b[A-Za-z]:[\\/]+(?:Users|Documents and Settings)[\\/]+(?:[^\\/\s'"]+(?: [^\\/\s'":]+){1,3}(?=[\\/])|[^\\/\s'"]+)|\\{2,}wsl(?:\.localhost|\$)\\+[^\\\s'"]+\\+home\\+[^\\\s'"]+/gi;
const URL_PASSWORD = /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^:\s/@"']*:)(?!\[secret\])([^\s/@"']+)@/g;
const AUTH_SCHEME = /\b((?:[Bb]earer|Basic)\s+)(?!\[secret\])([^\s"',;]{8,})/g;
// A quoted value, here and below, ends at the quote it began with, backslashes included: \"…\" is JSON in JSON. A line
// that was cut may have none. A name that ends in _PWD / -PWD (MYSQL_PWD) is a password; a plain PWD or OLDPWD is the
// shell's folder.
const KEY_VALUE = /\b([A-Za-z0-9_-]*?(?:api[_-]?key|token|secret|password|passwd|pass|[_-]pwd|authorization|cookie|session)(?:\\*["'])?\s*[:=]\s*(?:[^\s\w"',;]*(?:Bearer|Basic)\s+)?)(?:(\\*["'])(?!\2).+?(?:(?<!\\)\2|$)|(?!\\+["'])[^\s"',;]{6,})/gim;
// A secret flag with a space before its value, as command lines write it ("--password hunter2"; the `=` form is
// KEY_VALUE's). The flag's name ends in the secret word ("--admin-password", "--github-token"), so "--max-tokens 4096"
// and "--token-count 5" stay; a next flag is no value. keytool writes one dash ("-storepass", "-srckeypass").
const SECRET_FLAG = /(?<![\w-])(--(?:[a-z0-9]+-)*(?:password|passwd|secret|token|api-?key|apikey)(?![\w-])\s+|-(?:src|dest)?(?:store|key)pass\s+)(?:(\\*["'])(?!\2).+?(?:(?<!\\)\2|$)|(?!\[secret\]|-|\\+["'])[^\s"',;]+)/gim;
// "gh secret set NAME --body X" (or -b X, --body=X): the secret's value.
const GH_SECRET = /(\bgh\s+secret\s+set\b[^\r\n]*?\s(?:--body|-b)(?:\s+|=))(?:(\\*["'])(?!\2).+?(?:(?<!\\)\2|$)|(?!\[secret\]|-|\\+["'])[^\s"',;]+)/gm;
// A .netrc entry, on one line or several: "machine host login name password X" (also "default …").
const NETRC = /(\b(?:machine\s+\S+|default)(?:\s+(?:login|account|port)\s+\S+)*\s+password\s+)(?!\[secret\])(\S+)/g;
// curl's "-u name:password" / "--user name:password": the password part. Only after curl: "docker run -u 1000:1000" is ids.
const CURL_USER = /(\bcurl\b[^\r\n]*?\s(?:-u\s*|--user[\s=]+)(?:\\*["'])?[^\s:"']*:)(?!\[secret\])([^\s"']+)/g;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The words this install knows that would name someone or something: people, logins, Linux users, homes, hosts. */
export function knownWords(): string[] {
  const words = new Set<string>();
  const add = (w: string | undefined | null) => {
    const v = (w ?? '').trim();
    if (v.length >= 3) words.add(v);
  };
  add(os.homedir());
  add(os.userInfo().username);
  add(os.hostname());
  add(os.hostname().split('.')[0]);
  try {
    add(getSettings(null).name);
  } catch {
    // no settings yet
  }
  for (const p of isMultiplayer() ? listPeople() : []) {
    add(p.name);
    for (const part of p.name.split(/\s+/)) add(part);
    add(p.linuxUser);
    add(path.join(process.env.TASKDESK_PEOPLE_HOME ?? '/home', p.linuxUser));
    for (const l of p.logins) {
      add(l);
      add(l.split('@')[0]);
    }
    add(p.git?.name);
    add(p.git?.email);
  }
  // Longest first, so a home folder goes before the user name inside it.
  return [...words].sort((a, b) => b.length - a.length);
}

/** A masked value keeps its quotes. */
const quoted = (_: string, before: string, quote = '') => `${before}${quote}[secret]${quote}`;

/** A text as it may leave: secrets, emails, phone numbers, IPs, tailnet names and the known words replaced. */
export function mask(text: string, known: string[] = knownWords()): string {
  let t = text;
  for (const w of known) {
    const label = w.includes('/') ? '~' : w.includes('@') ? '[email]' : '[name]';
    t = t.replace(new RegExp(w.includes('/') ? escape(w) : `(?<![A-Za-z0-9])${escape(w)}(?![A-Za-z0-9])`, 'gi'), label);
  }
  return t
    .replace(WINDOWS_HOME, '~')
    .replace(/\/(?:home|Users)\/[^/\s'"]+/g, '~')
    .replace(URL_PASSWORD, '$1[secret]@')
    .replace(SECRET_FLAG, quoted)
    .replace(GH_SECRET, quoted)
    .replace(NETRC, '$1[secret]')
    .replace(CURL_USER, '$1[secret]')
    .replace(KEY_VALUE, quoted)
    .replace(AUTH_SCHEME, '$1[secret]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/\b[\w-]+(?:\.[\w-]+)*\.ts\.net\b/gi, '[host].ts.net')
    .replace(TOKEN_RUN, replaceToken)
    .replace(IPV4, (ip) => (ip === '127.0.0.1' || ip === '0.0.0.0' ? ip : '[ip]'))
    .replace(IPV6, (ip) => (ip.split(':').filter(Boolean).length >= 3 || /::/.test(ip) && /\d/.test(ip) ? '[ip]' : ip))
    .replace(PHONE, (n) => `[phone …${n.replace(/\D/g, '').slice(-2)}]`);
}

// ---------- the service's own error lines ----------

type LogLine = { at: number; text: string };
const serviceLines: LogLine[] = [];
let watching = false;

/** Keeps the service's last 300 console.error/warn lines in memory (never on disk), for the task a report is about. */
export function watchServiceLog() {
  if (watching) return;
  watching = true;
  for (const level of ['error', 'warn'] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      try {
        const text = args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}\n${a.stack ?? ''}` : typeof a === 'string' ? a : safeJson(a))).join(' ');
        serviceLines.push({ at: Date.now(), text: mask(text, []).slice(0, 2000) }); // masked before the cut: a cut secret keeps no part
        if (serviceLines.length > 300) serviceLines.splice(0, serviceLines.length - 300);
      } catch {
        // never break logging
      }
      original(...args);
    };
  }
}
const safeJson = (v: unknown) => {
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
};
export function serviceLinesFor(taskId: string | undefined, now = Date.now()): string[] {
  // Only lines that name the task: in multiplayer the rest can be about other people.
  if (!taskId) return [];
  return serviceLines.filter((l) => l.text.includes(taskId) && now - l.at < 24 * 3600_000).slice(-20).map((l) => `${new Date(l.at).toISOString()} ${l.text}`);
}

/** The person's own client errors (clienterrors.ts) of the last day, newest last. */
export function clientErrorsOf(person: string | null, now = Date.now(), dataDir = DATA_DIR): string[] {
  const out: string[] = [];
  for (const d of [now - 24 * 3600_000, now]) {
    const file = path.join(dataDir, 'errors', `client-${new Date(d).toISOString().slice(0, 10)}.jsonl`);
    let text = '';
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      try {
        const e = JSON.parse(line) as { at: number; person: string | null; kind: string; message: string; stack?: string; where?: string };
        if ((e.person ?? null) !== (person ?? null) || now - e.at > 24 * 3600_000) continue;
        const entry = `${new Date(e.at).toISOString()} ${e.kind}: ${e.message}${e.where ? ` (${e.where})` : ''}${e.stack ? `\n${e.stack.split('\n').slice(0, 8).join('\n')}` : ''}`;
        if (!out.includes(entry)) out.push(entry);
      } catch {
        // a broken line
      }
    }
  }
  return out.slice(-10);
}

// ---------- the task's technical trail ----------

/** Codex reports a command as its shell's line, quoted once more, in pieces where it holds a $ or a ! (/bin/zsh -lc
 *  "…"'$x'"…"): the command as it was typed, for the masking. */
const asTyped = (s: string): string => {
  const shell = /^\S*sh -l?c (?=["'])/.exec(s);
  return shell ? s.slice(shell[0].length).replace(/"((?:\\.|[^"\\])*)\\?(?:"|$)|'([^']*)(?:'|$)/g, (_, double?: string, single?: string) => single ?? double!.replace(/\\(["\\$`])/g, '$1')) : s;
};

/** The steps of a task, without what anyone wrote: tool names and failures, errors, statuses, the orchestrator's reasons.
 *  Each text is masked before it is cut, so a secret at the cut keeps no part of it. */
export function trailOf(events: ChatEvent[], max = 40, masked?: (s: string) => string): string[] {
  const known = masked ? [] : knownWords();
  const cut = (s: string, n: number) => (masked ?? ((t: string) => mask(t, known)))(s).slice(0, n);
  const lines: string[] = [];
  for (const ev of events) {
    const at = new Date(ev.at).toISOString().slice(11, 19);
    if (ev.kind === 'user') lines.push(`${at} message (${ev.by ?? 'person'}${ev.mode ? `, ${ev.mode}` : ''})`);
    else if (ev.kind === 'assistant') lines.push(`${at} agent text (${ev.text.length} chars)`);
    else if (ev.kind === 'tool' && isThinking(ev)) continue; // the agent's thinking stays out of reports
    else if (ev.kind === 'tool') lines.push(`${at} tool ${ev.name}${ev.isError ? ` FAILED: ${cut(asTyped(ev.summary ?? ''), 300)}` : ''}`);
    else if (ev.kind === 'error') lines.push(`${at} ERROR ${cut(ev.text, 1500)}`);
    else if (ev.kind === 'status') lines.push(`${at} status ${cut(ev.text, 300)}`);
    else if (ev.kind === 'orchestrator') lines.push(`${at} orchestrator ${ev.action}${ev.reason ? `: ${cut(ev.reason, 300)}` : ''}`);
    else if (ev.kind === 'ask') lines.push(`${at} card${ev.proposal ? ` (${ev.proposal.kind})` : ''}${ev.answered ? ' answered' : ev.closed ? ' closed' : ''}`);
    else if (ev.kind === 'done') lines.push(`${at} done card`);
    else if (ev.kind === 'activity') lines.push(`${at} ${ev.act}`);
    else lines.push(`${at} ${ev.kind}`);
  }
  // Repeated tools fold into one line.
  const folded: string[] = [];
  for (const l of lines) {
    const prev = folded[folded.length - 1];
    const body = l.slice(9);
    const m = prev?.match(/^(.{8}) (.*?)(?: ×(\d+))?$/);
    if (m && m[2] === body && !body.includes('FAILED') && !body.startsWith('ERROR')) folded[folded.length - 1] = `${m[1]} ${body} ×${Number(m[3] ?? 1) + 1}`;
    else folded.push(l);
  }
  return folded.slice(-max);
}

// ---------- versions ----------

let commitCache: string | null | undefined;
function commit(): string | null {
  if (commitCache !== undefined) return commitCache;
  try {
    commitCache = execFileSync('git', ['-C', ROOT, 'rev-parse', '--short=10', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).trim() || null;
  } catch {
    commitCache = null;
  }
  return commitCache;
}
const readVersion = (file: string): string | null => {
  try {
    return (JSON.parse(fs.readFileSync(file, 'utf8')) as { version?: string }).version ?? null;
  } catch {
    return null;
  }
};
export const appVersion = () => readVersion(path.join(ROOT, 'package.json')) ?? 'unknown';
const claudeCodeVersion = () => readVersion(path.join(ROOT, 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'package.json'));

/** A random id of this install (no machine or person in it): the endpoint's rate limit per install. */
export function installRef(dataDir = DATA_DIR): string {
  const file = path.join(dataDir, 'install-id');
  try {
    const v = fs.readFileSync(file, 'utf8').trim();
    if (/^[a-f0-9]{24}$/.test(v)) return v;
  } catch {
    // first report
  }
  const v = crypto.randomBytes(12).toString('hex');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, v, { mode: 0o600 });
  return v;
}

// ---------- building ----------

export type BuildInput = {
  person: string | null;
  kind?: ReportKind;
  source?: ReportSource;
  text?: string;
  summary?: string;
  contact?: string;
  task?: Task | null;
  include?: Partial<Parts>;
  client?: ClientInfo;
  /** The client's own last errors (the phone apps keep theirs; the web's are already on the server). */
  clientErrors?: string[];
  /** The client's performance lines (the iPhone app: MetricKit's last day and hangs); go with `errors`. */
  clientPerf?: string[];
  screenshot?: string | null;
  id?: string;
  now?: number;
};

const cleanClient = (c: ClientInfo | undefined): ClientInfo | undefined => {
  if (!c) return undefined;
  const s = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined);
  const out: ClientInfo = { platform: s(c.platform, 20), version: s(c.version, 40), device: s(c.device, 80), screen: s(c.screen, 40), userAgent: s(c.userAgent, 300) };
  return Object.values(out).some(Boolean) ? (Object.fromEntries(Object.entries(out).filter(([, v]) => v)) as ClientInfo) : undefined;
};

/** A screenshot as a data URL (PNG or JPEG, checked by its first bytes, under the size limit), else null. */
export function screenshotOf(value: unknown, person: string | null = null): string | null {
  if (typeof value !== 'string') return null;
  let bytes: Buffer;
  let type: string;
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (m) {
    bytes = Buffer.from(m[2], 'base64');
    type = m[1];
  } else {
    // An uploaded file (POST /api/upload, the phone apps): only from the uploads folder.
    const uploads = path.join(DATA_DIR, 'uploads');
    try {
      const file = fs.realpathSync(path.resolve(value));
      // Multiplayer: only the reporter's own upload (a report leaves the server).
      if (!file.startsWith(fs.realpathSync(uploads) + path.sep) || !uploadMayGo(file, [person])) return null;
      const read = readSafe(file, { maxBytes: SCREENSHOT_MAX_BYTES });
      if (!read) return null;
      bytes = read;
    } catch {
      return null;
    }
    type = bytes[0] === 0x89 ? 'png' : 'jpeg';
  }
  const png = bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const jpeg = bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (bytes.length > SCREENSHOT_MAX_BYTES || !(png || jpeg)) return null;
  return `data:image/${png ? 'png' : 'jpeg'};base64,${bytes.toString('base64')}`;
}

/** The report exactly as it would leave (masked). */
export function buildReport(input: BuildInput): Report {
  const include = { ...ALL_PARTS, ...input.include };
  const known = knownWords();
  const m = (s: string) => mask(s, known);
  const now = input.now ?? Date.now();
  const task = input.task ?? null;
  const report: Report = {
    schema: SCHEMA,
    report_id: input.id ?? `br_${crypto.randomBytes(10).toString('hex')}`,
    install_ref: installRef(),
    created_at: new Date(now).toISOString(),
    kind: input.kind === 'idea' ? 'idea' : 'bug',
    source: input.source ?? 'manual',
    text: clip(m((input.text ?? '').trim()), TEXT_MAX),
  };
  if (input.summary?.trim()) report.summary = clip(m(input.summary.trim()), 500);
  const contact = input.contact?.trim();
  if (contact && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contact) && contact.length <= 254) report.contact = contact;
  if (include.system) {
    report.app = { version: appVersion(), commit: commit(), mode: isServer() ? 'server' : 'mac', multiplayer: isMultiplayer() };
    report.system = { os: os.platform(), release: os.release(), arch: os.arch(), node: process.version, claude_code: claudeCodeVersion(), memory_gb: Math.round(os.totalmem() / 1e9) };
    const client = cleanClient(input.client);
    if (client) report.client = { ...client, ...(client.userAgent ? { userAgent: m(client.userAgent) } : {}), ...(client.device ? { device: m(client.device) } : {}) };
  }
  if (task && (include.steps || include.errors)) {
    const events = getEvents(task.id);
    const lastError = [...events].reverse().find((e): e is Extract<ChatEvent, { kind: 'error' }> => e.kind === 'error');
    report.task = {
      engine: getProvider(task.provider).kind,
      model: task.model || 'default',
      place: !task.place || task.place === 'mac' ? 'here' : task.place === 'my-mac' ? 'my-mac' : 'other',
      status: task.status,
      pending: task.pending ?? null,
      age_min: Math.round((now - task.createdAt) / 60_000),
      ...(include.errors && lastError ? { error: clip(m(lastError.text), 4000) } : {}),
      ...(include.steps ? { steps: trailOf(events, 40, m) } : {}),
    };
  }
  if (include.errors) {
    // The client's performance lines go after its errors, each marked `perf:` (the schema stays as the receiver knows it).
    const perf = (input.clientPerf ?? []).filter((x) => typeof x === 'string' && x.trim()).slice(-PERF_LINES).map((x) => `perf: ${m(x).slice(0, PERF_LINE_MAX)}`);
    const client = [...clientErrorsOf(input.person).map(m), ...(input.clientErrors ?? []).filter((x) => typeof x === 'string').slice(-10).map((x) => m(x).slice(0, 2000)), ...perf];
    const service = serviceLinesFor(task?.id).map(m);
    if (client.length || service.length) report.errors = { ...(client.length ? { client } : {}), ...(service.length ? { service } : {}) };
  }
  if (include.screenshot && input.screenshot) {
    const shot = screenshotOf(input.screenshot, input.person ?? null);
    if (shot) report.screenshot = shot;
  }
  return report;
}

/** The report for a preview: the screenshot as its size, not its bytes. */
export const previewOf = (r: Report) => ({ ...r, ...(r.screenshot ? { screenshot: `[image, ${Math.round((r.screenshot.length * 3) / 4 / 1024)} KB]` } : {}) });

// ---------- storing ----------

export const reportsDir = (dataDir = DATA_DIR) => path.join(dataDir, 'bug-reports');
const fileOf = (id: string) => path.join(reportsDir(), `${id.replace(/[^a-z0-9_]/gi, '')}.json`);

export function saveStored(s: Stored) {
  fs.mkdirSync(reportsDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(`${fileOf(s.id)}.tmp`, JSON.stringify(s), { mode: 0o600 });
  fs.renameSync(`${fileOf(s.id)}.tmp`, fileOf(s.id));
}
export function getStored(id: string): Stored | null {
  try {
    return JSON.parse(fs.readFileSync(fileOf(id), 'utf8')) as Stored;
  } catch {
    return null;
  }
}
export function listStored(): Stored[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(reportsDir()).filter((n) => n.endsWith('.json'));
  } catch {
    return [];
  }
  return names.map((n) => getStored(n.slice(0, -5))).filter((s): s is Stored => !!s).sort((a, b) => b.at - a.at);
}
/** A person's reports for the clients' list: no report bodies. */
export const reportsOf = (person: string | null) =>
  listStored()
    .filter((s) => (s.person ?? null) === (person ?? null) && s.status !== 'offered' && s.status !== 'declined')
    .slice(0, 30)
    .map((s) => ({ id: s.id, at: s.at, kind: s.report.kind, source: s.report.source, status: s.status, text: clip(s.report.text, 140), summary: s.report.summary ? clip(s.report.summary, 140) : null, task: s.task ?? null, githubTask: s.githubTask ?? null }));

// ---------- sending ----------

/** Where reports go: TASKDESK_REPORT_URL, the default when unset, null when `off`. */
export function reportUrl(env: Record<string, string | undefined> = process.env): string | null {
  const v = env.TASKDESK_REPORT_URL?.trim();
  if (!v) return DEFAULT_REPORT_URL;
  if (v.toLowerCase() === 'off') return null;
  return /^https?:\/\//.test(v) ? v : null;
}

/** Refuses past the hourly limit of one person. */
export function overLimit(person: string | null, now = Date.now()): boolean {
  return listStored().filter((s) => (s.person ?? null) === (person ?? null) && s.status !== 'offered' && s.status !== 'declined' && now - s.at < 3600_000).length >= PER_HOUR;
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** One try; the stored state after it. */
export async function deliver(id: string, fetcher: Fetcher = fetch): Promise<Stored | null> {
  const s = getStored(id);
  if (!s || s.status === 'sent' || s.status === 'refused') return s;
  const url = reportUrl();
  if (!url) {
    s.status = 'kept';
    s.lastError = 'Sending is off here (TASKDESK_REPORT_URL=off).';
    saveStored(s);
    return s;
  }
  s.tries += 1;
  s.triedAt = Date.now();
  try {
    const res = await fetcher(url, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': `Taskdesk/${appVersion()}` }, body: JSON.stringify(s.report), redirect: 'manual', signal: AbortSignal.timeout(15_000) });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if ((res.status === 200 || res.status === 201) && body?.ok) {
      s.status = 'sent';
      s.sentAt = Date.now();
      delete s.lastError;
    } else if (res.status === 400) {
      s.status = 'refused';
      s.lastError = `Refused: ${String(body?.error ?? 'invalid').slice(0, 200)}`;
    } else {
      s.status = 'kept';
      s.lastError = `HTTP ${res.status}${body?.error ? ` (${String(body.error).slice(0, 100)})` : ''}`;
    }
  } catch (e) {
    s.status = 'kept';
    s.lastError = (e as Error).message.slice(0, 200);
  }
  saveStored(s);
  return s;
}

/** Stores a report the person sent and tries it at once. */
export async function sendReport(input: BuildInput & { offerId?: string }, fetcher: Fetcher = fetch): Promise<Stored> {
  const offered = input.offerId ? getStored(input.offerId) : null;
  const id = offered && offered.status === 'offered' && (offered.person ?? null) === (input.person ?? null) ? offered.id : undefined;
  const report = buildReport({ ...input, id, source: input.source ?? offered?.report.source, summary: input.summary ?? offered?.report.summary, task: input.task ?? (offered?.task ? getTask(offered.task) : null) });
  const s: Stored = { id: report.report_id, person: input.person, task: input.task?.id ?? offered?.task, status: 'pending', at: Date.now(), tries: 0, report };
  saveStored(s);
  return (await deliver(s.id, fetcher)) ?? s;
}

/** Tries kept reports again (hourly) and deletes old ones. */
export async function retryKept(now = Date.now(), fetcher: Fetcher = fetch) {
  for (const s of listStored()) {
    if (now - s.at > KEEP_DAYS * 86400_000 || (s.status === 'offered' || s.status === 'declined') && now - s.at > 7 * 86400_000) {
      fs.rmSync(fileOf(s.id), { force: true });
      continue;
    }
    if (s.status === 'kept' && reportUrl() && now - s.at < RETRY_DAYS * 86400_000 && now - (s.triedAt ?? 0) > 55 * 60_000) await deliver(s.id, fetcher);
  }
}

export function startReportTimers() {
  watchServiceLog();
  const t = setInterval(() => void retryKept().catch(() => {}), 3600_000);
  t.unref();
}

// ---------- offers ----------

/** Errors that are not Taskdesk's bugs: limits, the person's own stop, a computer that went away, sign-ins, a model
 *  the provider cannot run (#1600), a removed provider (#1369). */
export function notABug(text: string): boolean {
  return /usage limit|rate.?limit|quota|out of (?:credits|quota)|stopped by|you stopped|not logged in|not signed in|please run \/login|invalid api key|refused the key|overloaded|credit balance|went offline|is offline|not connected|is not installed|Claude Code (?:\d[\d.]* )?is too old|runs only on |cannot reach\. Move this task to |cannot run the model|Pick another model/i.test(text);
}

const offered = new Map<string, number>();

/**
 * Offers a bug report on a card in the task: Send / See it first / Not now / Never ask. Not when the person turned
 * offers off, sending is off, an offer for the same error is open or was made in the last day, or the task has another
 * open card of its agent (one open card at a time). The report is built now (so it holds the state of the error) and
 * kept as `offered` until the person decides.
 */
export function offerReport(taskId: string, source: Exclude<ReportSource, 'manual'>, summary: string, now = Date.now()): { ok: boolean; why?: string } {
  const task = getTask(taskId);
  if (!task || task.incognito) return { ok: false, why: 'no task' };
  const person = task.owner ?? null;
  if (!getSettings(person).bugOffers) return { ok: false, why: 'the person turned bug report offers off' };
  if (source === 'error' && notABug(summary)) return { ok: false, why: 'not a bug of Taskdesk' };
  const events = getEvents(taskId);
  if (events.some((e) => e.kind === 'ask' && !e.answered && !e.closed && (e.proposal?.kind === 'bug' || !e.proposal))) return { ok: false, why: 'a card is open' };
  const sig = `${person ?? ''}\u0000${summary.replace(/\d+/g, '#').slice(0, 200)}`;
  if (now - (offered.get(sig) ?? 0) < OFFER_GAP) return { ok: false, why: 'offered for this error in the last day' };
  offered.set(sig, now);
  const report = buildReport({ person, source, summary, task, kind: 'bug' });
  saveStored({ id: report.report_id, person, task: taskId, status: 'offered', at: now, tries: 0, report });
  const short = summary.length > 220 ? `${clip(summary, 220)}…` : summary;
  addEvent(taskId, {
    kind: 'ask',
    question: 'Report this error to the Taskdesk team?',
    context: `${source === 'orchestrator' ? 'Taskdesk noticed a problem' : 'Taskdesk hit an error'}: ${short}\n\nVia GitHub, an agent writes a public issue in ${reportRepo()} with steps to reproduce it and shows it to you before it posts; it signs you in to GitHub first if needed and changes no code.${reportUrl() ? ` Via Email, Taskdesk sends it to ${SUPPORT_EMAIL}, not public; no mail account needed.` : ''} Either way it holds the error with its stack trace, the versions and this chat's technical steps (no chat text), with keys, emails, names, addresses and hosts masked.`,
    options: [
      { label: 'Report it (via GitHub)', reply: 'bug-github', description: `A new chat writes a public issue in ${reportRepo()} for you to review; no fork, no code change` },
      ...(reportUrl() ? [{ label: 'Report it (via Email)', reply: 'bug-send', description: `To ${SUPPORT_EMAIL}, not public` }] : []),
      { label: 'Show me how the report will look first', reply: 'bug-look', description: 'Opens the report: what goes along, a screenshot and your note' },
      { label: 'Not now', reply: 'bug-no' },
      { label: 'Never ask', reply: 'bug-never', description: 'No more offers; Report a bug still works (⌘K)', more: true },
    ],
    links: [],
    commands: [],
    proposal: { kind: 'bug', report: report.report_id },
  });
  return { ok: true };
}

/**
 * An agent's issue text for GitHub, bug or idea (issue #963): a card with the exact text, masked as it will be posted,
 * and Send / Not now. The person's click on Send is the approval (`answerDraft` in routes/tasks.ts starts the task that
 * posts it); typing a message closes the card like any question card, and the agent puts the changed text up again.
 * The card is a plain question card (no `proposal`), so every client shows its whole text; `report` marks it as Taskdesk's.
 * Not shown for incognito tasks; the person's "Never ask" (offers on errors) does not apply: they asked for this one.
 */
export function offerDraft(taskId: string, kind: ReportKind, title: string, body: string, now = Date.now()): { ok: true; id: string; card: string } | { ok: false; why: string } {
  const task = getTask(taskId);
  if (!task || task.incognito) return { ok: false, why: 'no task' };
  const known = knownWords();
  const t = clip(mask(title.replace(/\s+/g, ' ').trim(), known), 200);
  const b = clip(mask(body.trim(), known), TEXT_MAX);
  if (!t) return { ok: false, why: 'title: the issue title' };
  if (!b) return { ok: false, why: 'text: the issue text in Markdown' };
  const person = task.owner ?? null;
  const report = buildReport({ person, source: 'manual', kind, text: b, task: null, include: { system: true, errors: false, steps: false, screenshot: false }, now });
  saveStored({ id: report.report_id, person, task: taskId, status: 'offered', at: now, tries: 0, report, draft: { title: t, body: b } });
  const what = kind === 'idea' ? 'idea' : 'bug report';
  const card = addEvent(taskId, {
    kind: 'ask',
    question: `Report this ${what} to the Taskdesk team?`,
    context: `**${t}**\n\n${b}\n\n---\n\nVia GitHub, a new chat posts it as a public issue in ${reportRepo()} with your GitHub account, exactly as shown (keys, emails, names and hosts are masked).${reportUrl() ? ` Via Email, Taskdesk sends exactly this text to ${SUPPORT_EMAIL}, not public.` : ''} To change it, write what to change.`,
    options: [
      { label: 'Report it (via GitHub)', reply: 'report-send', description: `Post it in ${reportRepo()} (public)` },
      ...(reportUrl() ? [{ label: 'Report it (via Email)', reply: 'report-email', description: `To ${SUPPORT_EMAIL}, not public` }] : []),
      { label: 'Not now', reply: 'report-no', description: 'Nothing is posted' },
    ],
    links: [],
    commands: [],
    report: report.report_id,
  });
  return { ok: true, id: report.report_id, card: card.id };
}

/** The person's pick on an offer card. `note` is their typed text, which goes into the report. */
export async function answerOffer(taskId: string, reportId: string, choice: string, note: string, client?: ClientInfo, fetcher: Fetcher = fetch): Promise<{ status: number; body: Record<string, unknown>; close: boolean }> {
  const s = getStored(reportId);
  if (choice === 'bug-look') return { status: 200, body: { open: 'report', report: reportId, task: taskId }, close: false };
  if (choice === 'bug-never' || choice === 'bug-no') {
    if (choice === 'bug-never') saveSettings({ bugOffers: false }, s?.person ?? null);
    if (s && s.status === 'offered') saveStored({ ...s, status: 'declined' });
    return { status: 200, body: { ok: true }, close: true };
  }
  if (choice === 'bug-github') return { status: 200, body: { open: 'github', report: reportId, task: taskId }, close: false };
  if (choice !== 'bug-send') return { status: 400, body: { error: 'Unknown choice.' }, close: false };
  if (!s) return { status: 410, body: { error: 'This report is gone (older than 7 days).' }, close: true };
  if (overLimit(s.person)) return { status: 429, body: { error: `At most ${PER_HOUR} reports an hour. Try again later.` }, close: false };
  const sent = await sendReport({ person: s.person, offerId: s.id, text: note, client, task: getTask(taskId) }, fetcher);
  return { status: 200, body: { ok: true, report: { id: sent.id, status: sent.status } }, close: true };
}

/** The report as a GitHub issue (title and Markdown body): what the fallback buttons of the report dialog copy and
 *  prefill, when neither the agent's GitHub issue nor the email to support goes (sending off, offline). The preview's
 *  report is already masked by the server. */
type PreviewReport = {
  kind?: string; text?: string; summary?: string;
  app?: { version?: string; commit?: string | null; mode?: string };
  system?: { os?: string; release?: string; arch?: string; node?: string; claude_code?: string | null };
  client?: { platform?: string; version?: string };
  task?: { engine?: string; model?: string; status?: string; error?: string; steps?: string[] };
  errors?: { client?: string[]; service?: string[] };
};

const firstLine = (s: string | undefined) => (s ?? '').split('\n').map((x) => x.trim()).find(Boolean) ?? '';

export function issueOf(r: PreviewReport): { title: string; body: string } {
  const idea = r.kind === 'idea';
  const head = firstLine(r.text) || firstLine(r.summary) || (idea ? 'Idea' : 'Bug');
  const title = head.length > 120 ? `${clip(head, 119)}…` : head;
  const out: string[] = [];
  const section = (name: string, lines: (string | undefined | null | false)[], code = false) => {
    const l = lines.filter((x): x is string => !!x);
    if (!l.length) return;
    out.push(`### ${name}`, code ? '```\n' + l.join('\n') + '\n```' : l.join('\n'), '');
  };
  section(idea ? 'The idea' : 'What happened', [r.text?.trim()]);
  section('Error', [r.summary], true);
  const a = r.app ?? {}, s = r.system ?? {}, c = r.client ?? {};
  section('Versions', [
    a.version && `- Taskdesk ${a.version}${a.commit ? ` (${a.commit})` : ''}${a.mode ? `, ${a.mode}` : ''}`,
    s.os && `- ${[s.os, s.release, s.arch].filter(Boolean).join(' ')}${s.node ? `, Node ${s.node}` : ''}${s.claude_code ? `, Claude Code ${s.claude_code}` : ''}`,
    c.platform && `- Client: ${[c.platform, c.version].filter(Boolean).join(' ')}`,
  ]);
  if (r.task) section('Steps', [...(r.task.steps ?? []).slice(-30), r.task.error && `Last error: ${r.task.error}`], true);
  const lines = [...(r.errors?.service ?? []), ...(r.errors?.client ?? [])].slice(-10);
  section('Error lines', lines, true);
  return { title, body: out.join('\n').trim() };
}

/** GitHub's "new issue" page with the title and body filled in. The address stays under GitHub's limit: the body is
 *  cut (with a note) when the address would get too long. */
export function prefilledIssueUrl(repo: string, issue: { title: string; body: string }, max = 7000): string {
  // Half an emoji (a report kept from before, a cut below) makes encodeURIComponent throw: never into the address.
  const base = `https://github.com/${repo}/issues/new?title=${encodeURIComponent(issue.title.toWellFormed())}&body=`;
  let body = issue.body.toWellFormed();
  const note = '\n\n_(cut: the rest did not fit into the address)_';
  while (body && base.length + encodeURIComponent(body).length > max) body = clip(body, Math.floor(body.length * 0.8));
  return base + encodeURIComponent(body === issue.body.toWellFormed() ? body : body + note);
}
