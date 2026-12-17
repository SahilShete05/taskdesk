// Approval cards: a passkey OK on a page of another site (a production guard, a release gate).
//
// The passkey is bound to that page's origin, so Taskdesk cannot do the WebAuthn step itself. The card has one button
// that opens the page on the device the person uses: a popup window on the web, a small Chrome app window from the
// Mac app (Electron has no iCloud Keychain passkeys), a Safari sheet in the iPhone app (SFSafariViewController). The
// card closes by itself: Taskdesk asks the agent's `check` address every few seconds while the card is open, and once
// it answers 2xx the card is answered and the agent goes on. Without `check` the person taps "Approved", or the agent
// watches the state itself and closes the card (close_question).
//
// The site's request has a life of its own (a production guard's shell request lasts an hour): a card tapped later
// would open a page with nothing to approve. So a card knows when its request ends (`expires`, from the agent) and a
// `check` that answers 410 Gone says it ended too; Taskdesk then marks the card expired (`expired`), the clients say
// so instead of offering a dead page, and the card's "New request" option asks the agent for a fresh one. That option
// is on every approval card, also without `expires` or `check`: the person sees a page with nothing to approve and
// taps it.
import type { ChatEvent } from './store.ts';
import { clip } from '../web/imagerefs.ts';

export type Approval = {
  /** The approval page (https), opened in-app on the person's device. */
  url: string;
  /** What waits, e.g. "Production release v0.2.7". */
  label?: string;
  /** An https address that answers 2xx once the approval is given (e.g. the guard's proof of this request). */
  check?: string;
  /** When Taskdesk saw `check` answer 2xx. */
  done?: number;
  /** When the site's request ends (ms): from then on the page has nothing to approve. */
  expires?: number;
  /** When Taskdesk saw the request end (`expires` passed, or `check` answered 410 Gone). */
  expired?: number;
};

type AskEv = Extract<ChatEvent, { kind: 'ask' }>;

/** Taskdesk asks `check` every POLL_MS this long after the card came up, then every SLOW_MS while the card is open. */
export const WATCH_MS = 3 * 3_600_000;
export const POLL_MS = 5_000;
export const SLOW_MS = 60_000;
export const APPROVED_LABEL = 'Approved';
export const RENEW_LABEL = 'New request';
/** The longest `expires` an agent may give (a week): anything later is a mistake, not a request. */
const MAX_LIFE_MS = 7 * 86_400_000;

/** Whether a URL hostname names this machine (localhost / *.localhost, loopback, unspecified, or IPv4-mapped IPv6). */
function isLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h === "0.0.0.0" || /^127(\.\d{1,3}){3}$/.test(h)) return true;
  const ip6 = h.startsWith('[') && h.endsWith(']') ? h.slice(1, -1) : h;
  return ip6 === '::1' || ip6 === '::' || ip6 === '::ffff:0:0' || /^::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}$/.test(ip6);
}

/** An https URL that is not this machine; null otherwise. */
export function httpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !/^https:\/\//i.test(raw.trim()) || !URL.canParse(raw.trim())) return null;
  const u = new URL(raw.trim());
  if (!u.hostname || isLocalHost(u.hostname)) return null;
  return u.toString();
}

/** The agent's `approval` argument, checked: an error text for the agent, or the approval to store. */
export function parseApproval(raw: unknown, now = Date.now()): Approval | string {
  if (!raw || typeof raw !== 'object') return 'approval must be an object with url (https).';
  const r = raw as Record<string, unknown>;
  const url = httpsUrl(r.url);
  if (!url) return 'approval.url must be the https address of the approval page (not localhost).';
  const check = r.check === undefined || r.check === '' ? undefined : httpsUrl(r.check);
  if (check === null) return 'approval.check must be an https address (not localhost) that answers 2xx once the approval is given, or left out.';
  const label = typeof r.label === 'string' && r.label.trim() ? clip(r.label.trim(), 120) : undefined;
  const expires = parseExpires(r.expires, r.minutes, now);
  if (typeof expires === 'string') return expires;
  return { url, ...(label ? { label } : {}), ...(check ? { check } : {}), ...(expires ? { expires } : {}) };
}

/** `expires` (an ISO 8601 time) or `minutes` (from now): when the site's request ends, in ms; an error text; or undefined. */
export function parseExpires(expires: unknown, minutes: unknown, now = Date.now()): number | string | undefined {
  if (expires !== undefined && expires !== '' && expires !== null) {
    const t = typeof expires === 'string' ? Date.parse(expires) : NaN;
    if (!Number.isFinite(t) || !/(z|[+-]\d\d:?\d\d)$/i.test(String(expires).trim()))
      return 'approval.expires must be an ISO 8601 time with a zone, e.g. "2026-12-10T09:00:00Z", or left out.';
    if (t <= now) return 'approval.expires is already past: make a new request on the site first.';
    if (t - now > MAX_LIFE_MS) return 'approval.expires is more than a week away: give the time the site\'s request really ends.';
    return t;
  }
  if (minutes !== undefined && minutes !== null && minutes !== '') {
    const m = Number(minutes);
    if (!Number.isFinite(m) || m <= 0 || m * 60_000 > MAX_LIFE_MS) return 'approval.minutes must be how many minutes the site\'s request stays valid (1 to 10080), or left out.';
    return now + Math.round(m * 60_000);
  }
  return undefined;
}

/** The option every approval card gets: the person says it is done (also when `check` is slow or missing). */
export const approvedOption = (who: string) => ({
  label: APPROVED_LABEL,
  reply: `${who} approved it with the passkey. Check that it went through, then continue.`,
});

/** The option every approval card gets too: the request ended (or the page shows nothing), the agent makes a new one. */
export const renewOption = (who: string) => ({
  label: RENEW_LABEL,
  description: 'When the page shows nothing to approve: the request expired.',
  reply: `${who} opened the approval page, but the request is gone (it expired or the page shows nothing to approve). Make a new request on the site, then put the card up again with the new link (and its check and expires).`,
});

/** What the agent reads when Taskdesk saw the approval. */
export const approvedNote = (ask: Pick<AskEv, 'question'> & { approval?: Approval }, who: string) =>
  `[Taskdesk] ${who} approved "${ask.approval?.label ?? ask.question}" with the passkey: ${ask.approval?.check} answered OK. The card is closed. Continue.`;

type Open = AskEv & { approval: Approval };

/** The open approval cards still waiting for the passkey (not approved, not expired). */
function waiting(events: ChatEvent[]): Open[] {
  return events.filter((e): e is Open => {
    if (e.kind !== 'ask') return false;
    const a = (e as { approval?: Approval }).approval;
    return !!a && !a.done && !a.expired && !e.hidden && !e.answered && !e.closed && !e.deciding;
  });
}

/** When each card's `check` was last asked: after WATCH_MS only every SLOW_MS. */
const lastAsked = new Map<string, number>();

/** The open approval cards whose `check` Taskdesk asks now: every round for WATCH_MS, then every SLOW_MS while open. */
export function watched(events: ChatEvent[], now = Date.now(), last: Map<string, number> = lastAsked): (AskEv & { approval: Approval & { check: string } })[] {
  return waiting(events).filter((e): e is AskEv & { approval: Approval & { check: string } } => {
    if (!e.approval.check) return false;
    if (e.approval.expires && e.approval.expires <= now) return false;
    return now - e.at < WATCH_MS || now - (last.get(e.id) ?? 0) >= SLOW_MS;
  });
}

/** The open approval cards whose request ended by time (`expires` passed). */
export function expiredByTime(events: ChatEvent[], now = Date.now()): Open[] {
  return waiting(events).filter((e) => !!e.approval.expires && e.approval.expires <= now);
}

/** The label of the task's open approval card (Task.approval: the lists show "Passkey"), else null. */
export function openApproval(events: ChatEvent[]): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.kind !== 'ask' || e.hidden || e.answered || e.closed || e.deciding) continue;
    const a = (e as { approval?: Approval }).approval;
    if (a) return a.label ?? e.question;
  }
  return null;
}

export type CheckAnswer = 'yes' | 'no' | 'gone';

/** What the check address says: 2xx yes, 410 Gone the request ended, anything else (404, a redirect to a sign-in
 *  page, an error) not yet. */
export async function checkOnce(url: string, fetcher: typeof fetch = fetch): Promise<CheckAnswer> {
  try {
    const r = await fetcher(url, { method: 'GET', redirect: 'manual', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(4_000) });
    await r.body?.cancel().catch(() => {});
    return r.status >= 200 && r.status < 300 ? 'yes' : r.status === 410 ? 'gone' : 'no';
  } catch {
    return 'no';
  }
}

export type ApprovalDeps = {
  tasks: () => { id: string; asking?: boolean; status: string }[];
  events: (taskId: string) => ChatEvent[];
  /** Marks the card approved and answers it (the agent goes on). */
  approved: (taskId: string, ask: AskEv & { approval: Approval & { check: string } }) => void;
  /** Marks the card's request ended: the card stays open, the clients say it expired and offer "New request". */
  expired: (taskId: string, ask: Open) => void;
  fetcher?: typeof fetch;
};

const inFlight = new Set<string>();

/** One round: asks every watched card's `check`; an approval answers its card and the agent goes on, a request that
 *  ended (by time or a 410) marks its card expired. */
export async function checkApprovals(d: ApprovalDeps, now = Date.now(), last: Map<string, number> = lastAsked) {
  const jobs: Promise<void>[] = [];
  const open = new Set<string>();
  for (const t of d.tasks()) {
    if (!t.asking || t.status === 'archived') continue;
    const events = d.events(t.id);
    for (const e of waiting(events)) open.add(e.id);
    for (const ask of expiredByTime(events, now)) d.expired(t.id, ask);
    for (const ask of watched(events, now, last)) {
      if (inFlight.has(ask.id)) continue;
      inFlight.add(ask.id);
      last.set(ask.id, now);
      jobs.push(
        checkOnce(ask.approval.check, d.fetcher)
          .then((answer) => {
            if (answer === 'no') return;
            // The person or the agent may have answered it while the request ran.
            const cur = d.events(t.id).find((e) => e.id === ask.id);
            if (!cur || cur.kind !== 'ask' || cur.answered || cur.closed) return;
            if (answer === 'yes') d.approved(t.id, ask);
            else d.expired(t.id, ask);
          })
          .finally(() => inFlight.delete(ask.id)),
      );
    }
  }
  for (const id of last.keys()) if (!open.has(id)) last.delete(id);
  await Promise.all(jobs);
}
