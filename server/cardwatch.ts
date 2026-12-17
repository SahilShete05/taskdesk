// Cards that close by themselves once the step they wait for worked (a sign-in, an OAuth consent, a CLI login).
//
// The person should not have to come back and click "Signed in" or "Done" when Taskdesk can see it worked. Two ways:
// - `command`: the agent's ask_user `watch`, a shell command that exits 0 once the step worked (`gh auth status`,
//   `taskdesk doctor`, a curl with the new key). Taskdesk runs it as the task's person every few seconds while the
//   card is open.
// - `browser`: a server-browser sign-in card (ask_user `browser`). Taskdesk looks at the task's tab: once it was on a
//   sign-in page and then stays on a page that is no sign-in page, the sign-in is through.
// Either way the card is answered and the agent gets a message to check the result and go on; the card's own button
// stays for the cases Taskdesk cannot see.
//
// Agents often forget `watch`. When a card has neither, Taskdesk derives one from the card itself (`deriveWatch`, kept
// as `derived`), only for steps it can check positively, as the card's owner:
// - `taskdesk secret set NAME` as every command on the card: the key is stored (or replaced) after the card came up,
//   seen in the key store's list (never its value);
// - a connector sign-in or key (a link to Settings › Connectors, `taskdesk login <name>`, or a card with a sign-in
//   phrase that names a connector; shared servers): the connector was seen signed out or with a key missing (or
//   failing twice in a row) while the card was open and works now with all its keys, or its key was stored since and
//   none is missing;
// - an AI provider sign-in (its own sign-in command on the card, or a link to Settings › AI providers and its name):
//   the provider was seen not signed in while the card was open and is now (account and key lists only);
// - a sign-in link (server): the task's server-browser tab was on that site's sign-in page and then left the sign-in
//   pages, as with `browser`.
// Never for a card that asks for a choice or values (options, a form, several pages, a written answer).
import type { ChatEvent } from './store.ts';

export type CardWatch = {
  /** A shell command that exits 0 once the step worked. */
  command?: string;
  /** Watch the task's server-browser tab for the end of the sign-in. */
  browser?: boolean;
  /** The person the card was put up for: the command only ever runs as them (a Bot handed over to someone else
   *  never runs it as the new owner). */
  owner?: string | null;
  /** Taskdesk derived this watch from the card (the agent gave no `watch` or `browser`). */
  derived?: DerivedWatch;
  /** When Taskdesk saw it work. */
  done?: number;
};

/** A key by name, in a service other than taskdesk when `--service` says so. */
export type SecretRef = { name: string; service?: string };

/** What Taskdesk watches by itself on a card without `watch` (deriveWatch). */
export type DerivedWatch = {
  /** `taskdesk secret set [--service S] NAME` on the card: each key stored (or replaced) after the card came up. Only
   *  when every command on the card is such a command (else the card waits for more than the keys). */
  secrets?: SecretRef[];
  /** A connector sign-in or key: the connectors the card names outright (a settings link, a kit login command);
   *  empty: the connectors whose names the card's text has. */
  connectors?: string[];
  /** An AI provider sign-in: the providers whose sign-in command is on the card, or (with a link to Settings › AI
   *  providers) whose name its text has. */
  providers?: true;
  /** A sign-in link the agent may have opened in the server browser (server only). */
  page?: string;
};

type AskEv = Extract<ChatEvent, { kind: 'ask' }>;
export type WatchedAsk = AskEv & { watch: CardWatch };

/** How often a card is checked: every 10 s at first, then less often (a command may start a unit or ask an API). */
export function checkEvery(age: number): number {
  if (age < 10 * 60_000) return WATCH_POLL_MS;
  if (age < 60 * 60_000) return 30_000;
  return 60_000;
}

/** Taskdesk stops watching this long after the card came up (the button still works). */
export const WATCH_MS = 3 * 3_600_000;
export const WATCH_POLL_MS = 10_000;
/** One run of a watch command may take this long. */
export const COMMAND_TIMEOUT_MS = 20_000;
/** A browser sign-in counts once the tab stayed off the sign-in pages this many checks in a row (redirect chains). */
export const BROWSER_HITS = 2;
export const MAX_COMMAND = 2_000;

/** The agent's `watch` argument: an error text for the agent, or the command to store. */
export function parseWatch(raw: unknown): string | { error: string } {
  if (typeof raw !== 'string' || !raw.trim()) return { error: 'watch must be a shell command that exits 0 once the step worked, e.g. `gh auth status`.' };
  const cmd = raw.trim();
  if (cmd.length > MAX_COMMAND) return { error: `watch is too long (at most ${MAX_COMMAND} characters); put a longer check into a script file and run that.` };
  return cmd;
}

/** The open cards Taskdesk still watches. */
export function watchedCards(events: ChatEvent[], now = Date.now()): WatchedAsk[] {
  return events.filter((e): e is WatchedAsk => {
    if (e.kind !== 'ask') return false;
    const w = (e as { watch?: CardWatch }).watch;
    return !!w && (!!w.command || !!w.browser || hasDerived(w.derived)) && !w.done && !e.answered && !e.closed && !e.deciding && !(e as { hidden?: unknown }).hidden && now - e.at < WATCH_MS;
  });
}

// Hosts that only sign people in (identity providers), and words of sign-in paths.
const IDP_HOST = /(^|\.)(accounts\.google\.com|gds\.google\.com|duosecurity\.com|login\.microsoftonline\.com|login\.live\.com|login\.microsoft\.com|appleid\.apple\.com|idmsa\.apple\.com|auth0\.com|okta\.com|onelogin\.com|clerk\.accounts\.dev|accounts\.dev|workos\.com|stytch\.com)$/i;
const AUTH_HOST = /^(login|logon|signin|sign-in|auth|oauth|sso|id|identity|idp|accounts?|secure)\./i;
const AUTH_PATH = /(^|[/_.-])(log[-_]?in|log[-_]?on|sign[-_]?in|sign[-_]?on|sso|saml|oauth2?|openid|authori[sz]e|auth|authenticate|session|sessions|challenge|verify|verification|2fa|mfa|otp|totp|two-factor|passkey|webauthn|password|consent|accountchooser|identifier|select_account)([/_.-]|$)/i;
// The end of a flow: a callback or a "done" page counts as through, also on an auth host or path.
// Only a whole last path segment ("/auth/callback", "/device/success"), not "/signup/complete-profile".
const DONE_PATH = /\/(callback|success|succeeded|complete|completed|done|finished|authorized|connected|approved)\/?$/i;

/** Whether an address still looks like part of a sign-in (an identity provider, a login or consent page). */
export function signInPage(raw: string): boolean {
  if (!URL.canParse(raw)) return false;
  const u = new URL(raw);
  if (!/^https?:$/.test(u.protocol)) return false;
  if (DONE_PATH.test(u.pathname)) return false;
  if (IDP_HOST.test(u.hostname)) return true;
  if (AUTH_HOST.test(u.hostname)) return true;
  return AUTH_PATH.test(u.pathname) || /[?&](redirect_uri|client_id|response_type|continue|return_?to|next)=/i.test(u.search);
}

const bare = (raw: string) => {
  if (!URL.canParse(raw)) return raw;
  const u = new URL(raw);
  return `${u.host}${u.pathname.replace(/\/+$/, '')}`.toLowerCase();
};

/** A browser card's progress, kept in memory (a restart starts over: it only costs a few checks). */
export type BrowserState = { armed: boolean; hits: number };

/** One check of a browser card: the tab's address now → the next state and whether the sign-in is through. The watch
 *  is armed once the tab showed a sign-in page (a tab that never was on one proves nothing; the card's own page counts
 *  only when it is one: a settings page that waits for a sign-in shows no redirect to tell it). */
export function browserStep(state: BrowserState, cardUrl: string, tabUrl: string | null, armHost?: string): { state: BrowserState; through: boolean } {
  if (!tabUrl || !/^https?:/i.test(tabUrl)) return { state: { ...state, hits: 0 }, through: false };
  const onSignIn = signInPage(tabUrl) || (bare(tabUrl) === bare(cardUrl) && signInPage(cardUrl));
  // A derived watch (a sign-in link on the card) arms only on that link's site: a sign-in page elsewhere in the
  // task's tab says nothing about this card.
  if (onSignIn && !state.armed && armHost && new URL(tabUrl).hostname.toLowerCase() !== armHost.toLowerCase()) return { state, through: false };
  if (onSignIn) return { state: { armed: true, hits: 0 }, through: false };
  if (!state.armed) return { state, through: false };
  const hits = state.hits + 1;
  return { state: { armed: true, hits }, through: hits >= BROWSER_HITS };
}

const hasDerived = (d: DerivedWatch | undefined) => !!d && (!!d.secrets?.length || !!d.connectors || !!d.providers || !!d.page);

/** The parts of a card deriveWatch reads (ask_user's arguments or the stored card). */
export type CardShape = {
  question: string;
  context?: string;
  links?: { label?: string; url: string }[];
  commands?: { command: string; where?: string }[];
  options?: unknown[];
  more?: unknown[];
  fields?: unknown[];
  input?: unknown;
  offer?: boolean;
  multi?: boolean;
  approval?: unknown;
  browser?: string;
};

const SECRET_NAME = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,199}$/;
const CONNECTOR_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** Phrases of a card that waits for a sign-in or a key (a connector found by name needs one of them). Not bare
 *  "account", "token" or "connect": too many cards that wait for no sign-in have them. */
export const SIGNIN_WORDS = /\b(log[ -]?in(?: again)?|sign[ -]?in(?: again)?|re-?log[ -]?in|re-?authori[sz]e|re-?connect|replace (?:the |its |your )?(?:api )?key|store (?:the |a |your )?(?:api )?key|api key)\b/i;
const CONNECTORS_LINK = /#\/settings\/connectors?(?:$|[/?#])/;
const CONNECTOR_LINK = /#\/settings\/connector-([A-Za-z0-9._-]+)/;
const ACCOUNTS_LINK = /#\/settings\/accounts(?:$|[/?#])/;

/** The words of one shell command up to its end (`;`, `&&`, `|`, a newline), quotes taken off. */
function shellWords(cmd: string): string[][] {
  return cmd
    .split(/;|&&|\|\||\||\n/)
    .map((part) => (part.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^["']|["']$/g, '')))
    .filter((w) => w.length);
}

/** Flags of the kit's commands that take a value (`--service S`): their value is no argument. */
const VALUE_FLAGS = new Set(['--service', '--level', '--title', '--account', '--name']);

/** The first argument after `words[i..]` that is no flag and no flag's value. */
function firstArg(words: string[], i: number): string | undefined {
  for (let k = i; k < words.length; k++) {
    const w = words[k];
    if (VALUE_FLAGS.has(w)) k++;
    else if (!w.startsWith('-')) return w;
  }
  return undefined;
}

/** A flag's value in `words[i..]` (`--service S` or `--service=S`). */
function flagValue(words: string[], i: number, flag: string): string | undefined {
  for (let k = i; k < words.length; k++) {
    if (words[k] === flag) return words[k + 1];
    if (words[k].startsWith(`${flag}=`)) return words[k].slice(flag.length + 1);
  }
  return undefined;
}

const isTaskdesk = (w: string | undefined) => !!w && /(^|\/)taskdesk$/.test(w);

/** The keys one shell part stores with `taskdesk secret set [--service S] NAME`, or null when it is no such part. */
function secretSetOf(w: string[]): SecretRef | null {
  const at = w.findIndex((x, i) => isTaskdesk(x) && w[i + 1] === 'secret' && w[i + 2] === 'set');
  if (at < 0) return null;
  const name = firstArg(w, at + 3);
  if (!name || !SECRET_NAME.test(name)) return null;
  const service = flagValue(w, at + 3, '--service');
  return service && service !== 'taskdesk' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(service) ? { name, service } : { name };
}

/** The keys a card's commands store with `taskdesk secret set`. Empty unless every command on the card does only
 *  that (plus `taskdesk apply`), for this machine: a card with other commands waits for more than the keys. */
export function secretsSet(commands: { command: string; where?: string }[] = []): SecretRef[] {
  const out = new Map<string, SecretRef>();
  if (!commands.length) return [];
  for (const c of commands) {
    // A command for the person's computer stores the key there, not where this Taskdesk looks.
    if (c.where === 'mac') return [];
    const parts = shellWords(c.command);
    let found = false;
    for (const w of parts) {
      const ref = secretSetOf(w);
      if (ref) {
        out.set(`${ref.service ?? 'taskdesk'}/${ref.name}`, ref);
        found = true;
      } else if (!(isTaskdesk(w[0]) && w[1] === 'apply')) return [];
    }
    if (!found) return [];
  }
  return [...out.values()];
}

/** Connectors a card's commands sign in or add (`taskdesk login <name>`, `taskdesk gateway login <name>`, `taskdesk add
 *  <name>`, `taskdesk github login`). */
function connectorCommands(commands: { command: string; where?: string }[] = []): string[] {
  const out = new Set<string>();
  for (const c of commands.filter((c) => c.where !== 'mac'))
    for (const w of shellWords(c.command)) {
      const at = w.findIndex(isTaskdesk);
      if (at < 0) continue;
      const [a, b] = [w[at + 1], w[at + 2]];
      const name = a === 'login' ? firstArg(w, at + 2) : a === 'gateway' && b === 'login' ? firstArg(w, at + 3) : a === 'add' ? firstArg(w, at + 2) : a === 'github' && b === 'login' ? 'github' : undefined;
      if (name && CONNECTOR_NAME.test(name)) out.add(name);
    }
  return [...out];
}

/** The card's own words (question, context, link labels): where a connector's or provider's name is looked for. */
export const cardText = (c: Pick<CardShape, 'question' | 'context' | 'links'>) => [c.question, c.context ?? '', ...(c.links ?? []).map((l) => l.label ?? '')].join('\n');

/** Whether the card's text names this (a connector or provider name, whole word, any case). */
export function names(text: string, name: string): boolean {
  const n = name.trim();
  if (n.length < 3) return false;
  const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_-])${esc}($|[^A-Za-z0-9_-])`, 'i').test(text);
}

/** A watch Taskdesk can keep by itself for a card that has none, or null. Never for a card that asks for a choice or
 *  values (options, a form, several pages, a written answer, an offer, an approval): only a card that waits for a
 *  step. */
export function deriveWatch(c: CardShape, opts: { server: boolean; /** connector states can be read here (a shared server) */ connectors?: boolean }): DerivedWatch | null {
  if (c.options?.length || c.more?.length || c.fields?.length || c.input || c.offer || c.multi || c.approval) return null;
  const links = c.links ?? [];
  const text = cardText(c);
  const words = SIGNIN_WORDS.test(text);
  const out: DerivedWatch = {};
  const secrets = secretsSet(c.commands);
  if (secrets.length) out.secrets = secrets;
  const named = [...new Set([...links.flatMap((l) => CONNECTOR_LINK.exec(l.url)?.[1] ?? []), ...connectorCommands(c.commands)])];
  if (opts.connectors === false) {
    // Nothing reads connector states here: no connector watch.
  } else if (named.length) out.connectors = named;
  else if (links.some((l) => CONNECTORS_LINK.test(l.url)) || words) out.connectors = [];
  // A provider's own sign-in command (matched against the providers' sign-in commands, not one of Taskdesk's), or a
  // link to Settings › AI providers (then by name).
  const otherCommands = (c.commands ?? []).some((x) => x.where !== 'mac' && shellWords(x.command).some((w) => w.length && !isTaskdesk(w[0])));
  if (links.some((l) => ACCOUNTS_LINK.test(l.url)) || otherCommands) out.providers = true;
  if (opts.server && !c.browser) {
    const page = links.find((l) => /^https:\/\//i.test(l.url) && signInPage(l.url));
    if (page) out.page = page.url;
  }
  return hasDerived(out) ? out : null;
}

/** The binary's name and first argument of a command, without env settings, sudo and quotes (`"/usr/bin/codex" login
 *  --device-auth` → `codex login`): a card's command and a provider's sign-in command match on it. */
export function commandKey(cmd: string): string {
  const w = shellWords(cmd)[0] ?? [];
  let i = 0;
  for (;;) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w[i] ?? '')) i++;
    else if (w[i] === 'env' || w[i] === 'exec') i++;
    else if (w[i] === 'sudo') {
      i++;
      while (w[i]?.startsWith('-')) i += /^-[ugCDhpRrT]$/.test(w[i]) ? 2 : 1;
    } else break;
  }
  const bin = (w[i] ?? '').split('/').pop() ?? '';
  const arg = firstArg(w, i + 1) ?? '';
  return bin ? `${bin} ${arg}`.trim().toLowerCase() : '';
}

/** What the agent reads when a watch command passed. */
export const commandNote = (ask: Pick<AskEv, 'question'>, cmd: string, out: string, who: string) => {
  const line = out.trim().split('\n').filter(Boolean).pop()?.slice(0, 300);
  return `[Taskdesk] The card "${ask.question}" is answered by itself: your watch \`${cmd.length > 200 ? `${cmd.slice(0, 200)}…` : cmd}\` now exits 0${line ? ` (last line: ${line})` : ''}, so ${who} did the step. The card is closed. Check the result and continue.`;
};

/** What the agent reads when the server browser's sign-in went through. */
export const browserNote = (ask: Pick<AskEv, 'question'>, tab: { url: string; title?: string }, who: string) =>
  `[Taskdesk] The card "${ask.question}" is answered by itself: ${who}'s sign-in tab in the server browser left the sign-in pages and now shows ${tab.url}${tab.title ? ` ("${tab.title.slice(0, 120)}")` : ''}. The card is closed. Check in the server browser that the sign-in worked, then continue; if it did not, put the card up again.`;

/** What the agent reads when a derived watch saw the step work. */
export const derivedNote = (ask: Pick<AskEv, 'question'>, saw: string) =>
  `[Taskdesk] The card "${ask.question}" is answered by itself: ${saw}. The card is closed. Check the result and continue; if it did not work, put the card up again.`;

/** A connector as the derived watch sees it: its state on Connectors and the keys it uses (names, service taskdesk). */
export type ConnectorSeen = { name: string; state: 'ok' | 'needs-login' | 'expired' | 'error'; keys?: string[] };
/** An AI provider as the derived watch sees it: its names and its static sign-in commands (nothing probed). */
export type ProviderSeen = { id: string; names: string[]; commands: string[] };

/** Connectors rows (logins.ts summarize) as the derived watch sees them: state, and the keys of service taskdesk by name. */
export function seenConnectors(rows: { name: string; state: string; keys?: string[] }[]): ConnectorSeen[] {
  const states = new Set(['ok', 'needs-login', 'expired', 'error']);
  return rows.map((c) => ({
    name: c.name,
    state: (states.has(c.state) ? c.state : 'error') as ConnectorSeen['state'],
    ...(c.keys?.some((k) => k.startsWith('taskdesk/')) ? { keys: c.keys.filter((k) => k.startsWith('taskdesk/')).map((k) => k.slice('taskdesk/'.length)) } : {}),
  }));
}

export type WatchDeps = {
  tasks: () => { id: string; asking?: boolean; status: string; place?: string }[];
  events: (taskId: string) => ChatEvent[];
  /** Runs the command as the task's person in its folder: exit code and output. */
  run: (taskId: string, cmd: string) => Promise<{ code: number | null; out: string }>;
  /** The task's server-browser tab now (the one on the sign-in's host first), or null. */
  tab: (taskId: string, host: string) => Promise<{ url: string; title?: string } | null>;
  /** The task's owner now (a handover changes it). */
  owner: (taskId: string) => string | null;
  /** Marks the card done, answers it with the note (the agent goes on). */
  through: (taskId: string, ask: WatchedAsk, note: string) => void;
  who: (taskId: string) => string;
  /** Whether the owner's key NAME (service taskdesk unless given) was stored or changed at or after `since`: from the
   *  key store's list, never the value. null: cannot tell here. */
  secretSince?: (taskId: string, name: string, since: number, service?: string) => boolean | null;
  /** The owner's connectors and their states now; null: cannot tell here (a failed read is no state). */
  connectors?: (taskId: string) => Promise<ConnectorSeen[] | null>;
  /** The AI providers (cheap: names and static sign-in commands). */
  providers?: (taskId: string) => ProviderSeen[];
  /** Whether a provider is signed in for the owner now, from what Taskdesk keeps (no key value, no network, never
   *  through another member's grant); null: cannot tell for this provider. */
  provider?: (taskId: string, id: string) => Promise<boolean | null>;
};

const inFlight = new Set<string>();
const lastCheck = new Map<string, number>();
const browserStates = new Map<string, BrowserState>();
/** A derived watch's progress (memory only: after a restart it starts again unarmed, which never answers too early). */
type DerivedState = { connectors: Set<string>; errors: Map<string, number>; providers: Set<string>; matched?: string[]; noConnector?: boolean };
/** A connector whose last renewal or call failed (state error) arms the watch only after this many such reads in a
 *  row: a short hiccup is no sign-in to wait for. needs-login, expired and missing arm at once. */
export const ERROR_READS = 2;
const derivedStates = new Map<string, DerivedState>();

/** Forgets the browser states of cards no longer watched (tests, and a tidy map). */
export function resetWatchState() {
  inFlight.clear();
  lastCheck.clear();
  browserStates.clear();
  derivedStates.clear();
}

/** One round over every watched card. */
export async function checkWatches(d: WatchDeps, now = Date.now()) {
  const jobs: Promise<void>[] = [];
  const live = new Set<string>();
  for (const t of d.tasks()) {
    if (!t.asking || t.status === 'archived') continue;
    for (const ask of watchedCards(d.events(t.id), now)) {
      live.add(ask.id);
      if (inFlight.has(ask.id)) continue;
      const last = lastCheck.get(ask.id);
      if (last !== undefined && now - last < checkEvery(now - ask.at) - 1_000) continue;
      lastCheck.set(ask.id, now);
      inFlight.add(ask.id);
      jobs.push(
        checkOne(d, t.id, ask)
          .then((note) => {
            if (!note) return;
            // The person or the agent may have answered it while the check ran.
            const cur = d.events(t.id).find((e) => e.id === ask.id);
            if (!cur || cur.kind !== 'ask' || cur.answered || cur.closed) return;
            browserStates.delete(ask.id);
            derivedStates.delete(ask.id);
            d.through(t.id, ask, note);
          })
          .catch(() => {})
          .finally(() => inFlight.delete(ask.id)),
      );
    }
  }
  for (const id of browserStates.keys()) if (!live.has(id)) browserStates.delete(id);
  for (const id of lastCheck.keys()) if (!live.has(id)) lastCheck.delete(id);
  for (const id of derivedStates.keys()) if (!live.has(id)) derivedStates.delete(id);
  await Promise.all(jobs);
}

async function checkOne(d: WatchDeps, taskId: string, ask: WatchedAsk): Promise<string | null> {
  const who = d.who(taskId);
  // Only as the person the card was put up for: after a handover nobody's command runs as the new owner unseen.
  if (ask.watch.command && (ask.watch.owner ?? null) === d.owner(taskId)) {
    const r = await d.run(taskId, ask.watch.command);
    if (r.code === 0) return commandNote(ask, ask.watch.command, r.out, who);
  }
  if (ask.watch.browser && ask.browser && URL.canParse(ask.browser)) {
    const tab = await d.tab(taskId, new URL(ask.browser).hostname);
    const step = browserStep(browserStates.get(ask.id) ?? { armed: false, hits: 0 }, ask.browser, tab?.url ?? null);
    browserStates.set(ask.id, step.state);
    if (step.through && tab) return browserNote(ask, tab, who);
  }
  // A derived watch checks only as the person the card was put up for, like a command.
  if (ask.watch.derived && (ask.watch.owner ?? null) === d.owner(taskId)) return checkDerived(d, taskId, ask, ask.watch.derived, who);
  return null;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const list = (xs: string[]) => xs.map((x) => `\`${x}\``).join(', ');

async function checkDerived(d: WatchDeps, taskId: string, ask: WatchedAsk, w: DerivedWatch, who: string): Promise<string | null> {
  const st = derivedStates.get(ask.id) ?? { connectors: new Set<string>(), errors: new Map<string, number>(), providers: new Set<string>() };
  derivedStates.set(ask.id, st);
  const stored = (name: string, service?: string) => d.secretSince?.(taskId, name, ask.at, service) === true;
  // Every key the card's commands store is there now (stored after the card came up).
  if (w.secrets?.length && w.secrets.every((k) => stored(k.name, k.service))) {
    const names = w.secrets.map((k) => (k.service ? `${k.service}/${k.name}` : k.name));
    return derivedNote(ask, `${who} stored the ${plural(names.length, 'key', 'keys')} ${list(names)} (Taskdesk saw ${plural(names.length, 'it', 'them')} in the key store; it did not read the value), so ${who} did the step`);
  }
  if (w.connectors && d.connectors && !st.noConnector) {
    const rows = await d.connectors(taskId);
    if (rows) {
      const text = cardText(ask);
      const row = (n: string) => rows.find((r) => r.name === n);
      // Named outright (a settings link, a kit command), else the connectors the card's text names. A named one that is
      // not there yet (`taskdesk add <name>`) counts as missing.
      const mine = w.connectors.length ? w.connectors : rows.filter((r) => names(text, r.name)).map((r) => r.name);
      // The card names no connector the person has: no need to ask the kit again every few seconds.
      if (!mine.length) st.noConnector = true;
      // A connector that uses keys works only once each of them is in the key store, as Connectors counts it ("Key
      // missing"): its state is `ok` either way, and `taskdesk add` saves it before it asks for the key. In the store
      // at all is the same list read with no time (since 0); cannot tell (null) is no missing key.
      const lacking = new Set(mine.filter((n) => row(n)?.keys?.some((k) => d.secretSince?.(taskId, k, 0) === false)));
      const keyed = mine.map(row).find((r) => r && !lacking.has(r.name) && r.keys?.some((k) => stored(k)));
      if (keyed) return derivedNote(ask, `${who} stored a new key for the connector \`${keyed.name}\` (${list(keyed.keys!.filter((k) => stored(k)))}; Taskdesk saw it in the key store, it did not read the value)`);
      for (const n of mine) {
        const r = row(n);
        if (!r || r.state === 'needs-login' || r.state === 'expired' || lacking.has(n)) st.connectors.add(n);
        else if (r.state === 'error') {
          const k = (st.errors.get(n) ?? 0) + 1;
          st.errors.set(n, k);
          if (k >= ERROR_READS) st.connectors.add(n);
        } else st.errors.delete(n);
      }
      const armed = mine.filter((n) => st.connectors.has(n)).map((n) => ({ name: n, ok: row(n)?.state === 'ok' && !lacking.has(n) }));
      if (armed.length && armed.every((r) => r.ok)) return derivedNote(ask, `the ${plural(armed.length, 'connector', 'connectors')} ${list(armed.map((r) => r.name))} ${plural(armed.length, 'works', 'work')} now (Connectors showed ${plural(armed.length, 'it', 'them')} not signed in while the card was open), so ${who} signed in`);
    }
  }
  if (w.providers && d.providers && d.provider) {
    const all = d.providers(taskId);
    if (!st.matched) {
      // By the provider's own sign-in command on the card; by name only with a link to Settings › AI providers.
      const keys = new Set(ask.commands.filter((c) => c.where !== 'mac').map((c) => commandKey(c.command)).filter(Boolean));
      const byCommand = all.filter((p) => p.commands.some((c) => keys.has(commandKey(c))));
      const text = cardText(ask);
      const byName = ask.links.some((l) => ACCOUNTS_LINK.test(l.url)) ? all.filter((p) => p.names.some((n) => names(text, n))) : [];
      st.matched = [...new Set([...byCommand, ...byName].map((p) => p.id))];
    }
    const now: { id: string; ready: boolean }[] = [];
    for (const id of st.matched) {
      const ready = await d.provider(taskId, id);
      // Cannot tell: neither arms nor fires.
      if (ready !== null) now.push({ id, ready });
    }
    for (const p of now) if (!p.ready) st.providers.add(p.id);
    const armed = now.filter((p) => st.providers.has(p.id));
    if (armed.length && armed.every((p) => p.ready)) {
      const label = (id: string) => all.find((p) => p.id === id)?.names[0] ?? id;
      return derivedNote(ask, `the AI ${plural(armed.length, 'provider', 'providers')} ${list(armed.map((p) => label(p.id)))} ${plural(armed.length, 'is', 'are')} signed in now (${plural(armed.length, 'it was', 'they were')} not while the card was open), so ${who} did the step`);
    }
  }
  if (w.page && URL.canParse(w.page)) {
    const host = new URL(w.page).hostname;
    const tab = await d.tab(taskId, host);
    const step = browserStep(browserStates.get(ask.id) ?? { armed: false, hits: 0 }, w.page, tab?.url ?? null, host);
    browserStates.set(ask.id, step.state);
    if (step.through && tab) return browserNote(ask, tab, who);
  }
  return null;
}
