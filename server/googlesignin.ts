// "Sign in again" for a Google account connector (the kit keeps its sign-in in a token file; kit/lib/signin.mjs can end
// it after N days), from any device: the web app or the iPhone, with no change to the app.
//
// Why not the usual redirect (routes/connectors.ts oauthCallback): the kit's Google client is a Desktop OAuth client,
// its only redirect is http://localhost:8000/oauth2callback, which a phone cannot reach. So the server signs in by
// itself, in the person's own server browser (already signed in to Google there):
//   1. POST /api/logins/login answers https://<public host>/oauth/google/<connector>?t=<ticket> (15 min, that person).
//   2. That page (googleRoute) starts `taskdesk login <connector> --fresh` as the person. The kit prints Google's
//      sign-in address and waits for its localhost page; Taskdesk opens the address in a background tab of the
//      person's server browser and clicks through Google's pages (nextStep: account chooser → the connector's email;
//      "Google hasn't verified this app" → Advanced → Go to … (unsafe); "Sign in to …" → Continue; the scopes →
//      the first box (Select all) → Continue). Google then sends the tab to localhost, where the kit takes the code.
//   3. The page polls …/status and goes on like oauthCallback: back into the iPhone app (APP_RETURN) or to
//      /?connectorLogin=<name>&ok=1 (or &error=).
// When Google asks for a password or passkey (the browser's Google session is gone), it stops, leaves the tab open
// and says so: the person signs in once in Taskdesk › Browser and tries again. The kit leaves the old token in place. A
// connector at "Asks you" whose sign-in is sealed works the same way (no token file here, the new one is in the clear
// until connseal.ts seals it); its row would still say signed in after a failure, so the failure is kept for the row
// (logins.ts noteSignin) until a sign-in succeeds.
// Never Runtime.enable on the page (bot checks see it): Runtime.evaluate works without it.
import { randomBytes } from 'node:crypto';
import type http from 'node:http';
import type { CdpCaller } from './cdpmux.ts';
import type { KitPerson } from './kit.ts';
import { googleLogin } from './kit.ts';
import { APP_RETURN, noteSignin, refreshLogins, takeAppLogin } from './logins.ts';
import { takeWebReturn } from './signinreturn.ts';

// ---- What to do on Google's page (pure, tested) ----

/** One clickable thing on the page (SNAPSHOT_JS). */
export type PageItem = { i: number; text: string; id: string; checkbox: boolean; checked: boolean };
export type Snapshot = { url: string; host: string; path: string; text: string; password: boolean; items: PageItem[] };
export type Action = { act: 'done' } | { act: 'signin' } | { act: 'wait' } | { act: 'click'; what: string; i: number };

/** The next step on the page for this account. */
export function nextStep(s: Snapshot, email: string): Action {
  if (/^(localhost|127\.0\.0\.1)$/.test(s.host)) return { act: 'done' };
  if (s.host !== 'accounts.google.com') return { act: 'wait' };
  // A password, passkey or e-mail field, or a challenge: the browser is not signed in to this account any more.
  if (s.password || /\/challenge\/|\/signin\/(v\d\/)?identifier|\/v3\/signin\/identifier/i.test(s.path)) return { act: 'signin' };
  const click = (what: string, it: PageItem | undefined): Action | null => (it ? { act: 'click', what, i: it.i } : null);
  const byText = (re: RegExp) => s.items.find((it) => !it.checkbox && re.test(it.text));
  const chooser = /chooseaccount|accountchooser/i.test(s.path) || /choose an account/i.test(s.text);
  if (chooser) return click('account', s.items.find((it) => it.id === email.toLowerCase())) ?? { act: 'signin' };
  const unsafe = click('go to (unsafe)', byText(/^go to .*\(unsafe\)$/i));
  if (unsafe) return unsafe;
  if (/hasn.t verified this app/i.test(s.text)) {
    const adv = click('advanced', byText(/^advanced$/i));
    if (adv) return adv;
  }
  const boxes = s.items.filter((it) => it.checkbox);
  if (boxes.length && !boxes[0].checked) return { act: 'click', what: 'select all', i: boxes[0].i };
  return click('continue', byText(/^(continue|allow)$/i)) ?? { act: 'wait' };
}

/** Reads the page: what can be clicked (marked data-td-i for the click), whether it asks for a password. */
export const SNAPSHOT_JS = `(() => {
  const shown = (e) => { const r = e.getBoundingClientRect(); const st = getComputedStyle(e); return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none'; };
  const items = [];
  for (const e of document.querySelectorAll('button,a,[role=button],[role=link],[role=checkbox],input[type=checkbox],[data-identifier],[data-email]')) {
    const box = e.matches('input[type=checkbox]') && !shown(e) ? e.parentElement : e;
    if (!box || !shown(box)) continue;
    e.setAttribute('data-td-i', String(items.length));
    const checkbox = e.matches('input[type=checkbox],[role=checkbox]');
    items.push({ i: items.length, text: (e.innerText || e.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ').slice(0, 120), id: (e.getAttribute('data-identifier') || e.getAttribute('data-email') || '').toLowerCase(), checkbox, checked: checkbox && (e.checked === true || e.getAttribute('aria-checked') === 'true') });
  }
  const password = [...document.querySelectorAll('input[type=password],input[type=email]')].some(shown);
  return { url: location.href, host: location.hostname, path: location.pathname, text: (document.body ? document.body.innerText : '').slice(0, 3000), password, items };
})()`;

const centerJs = (i: number) => `(() => {
  const e = document.querySelector('[data-td-i="${i}"]');
  if (!e) return null;
  e.scrollIntoView({ block: 'center' });
  let r = e.getBoundingClientRect();
  if (!(r.width > 0 && r.height > 0) && e.parentElement) r = e.parentElement.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
})()`;
const jsClick = (i: number) => `(() => { const e = document.querySelector('[data-td-i="${i}"]'); if (e) e.click(); return !!e; })()`;

/** Google's address as the kit printed it, in English (the page texts above are English). */
export function authUrl(raw: string): string | null {
  try {
    const u = new URL(raw.replace(/[)\]}>.,'"]+$/, ''));
    if (u.protocol !== 'https:' || u.hostname !== 'accounts.google.com') return null;
    u.searchParams.set('hl', 'en');
    return u.toString();
  } catch {
    return null;
  }
}

// ---- Driving the tab ----

export type DriveResult = 'done' | 'signin' | 'nobrowser' | 'stuck' | 'timeout' | 'stopped';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const DRIVE_MS = 4 * 60_000;

async function evaluate<T>(cdp: CdpCaller, sessionId: string, expression: string): Promise<T | null> {
  const r = await cdp.call<{ result?: { value?: T }; exceptionDetails?: unknown }>('Runtime.evaluate', { expression, returnByValue: true, userGesture: true }, sessionId, 10_000);
  return r.exceptionDetails ? null : (r.result?.value ?? null);
}

/** Opens the address in a background tab and clicks through until Google sends it to the kit's localhost page. */
export async function drive(
  conn: { cdp: CdpCaller; close: () => void } | null,
  url: string,
  email: string,
  signal: AbortSignal,
  log = (_: string) => {},
  timing = { pollMs: 800, afterClickMs: 1500 },
): Promise<DriveResult> {
  if (!conn) return 'nobrowser';
  const { cdp } = conn;
  let targetId = '';
  let sessionId = '';
  let keep = false;
  try {
    targetId = (await cdp.call<{ targetId: string }>('Target.createTarget', { url, background: true })).targetId;
    sessionId = (await cdp.call<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    const until = Date.now() + DRIVE_MS;
    let last = '';
    let same = 0;
    while (Date.now() < until) {
      if (signal.aborted) return 'stopped';
      await sleep(timing.pollMs);
      let snap: Snapshot | null = null;
      try {
        snap = await evaluate<Snapshot>(cdp, sessionId, SNAPSHOT_JS);
      } catch {
        continue; // between two pages
      }
      if (!snap) continue;
      const a = nextStep(snap, email);
      if (a.act === 'done') return 'done';
      if (a.act === 'signin') {
        keep = true;
        return 'signin';
      }
      if (a.act === 'wait') continue;
      const key = `${snap.host}${snap.path}|${a.what}`;
      same = key === last ? same + 1 : 0;
      last = key;
      if (same >= 6) return 'stuck';
      log(`${a.what}${same ? ` (again, ${same})` : ''}`);
      // Background tabs stall on DevTools mouse input (Chromium waits for a frame that never comes), so try the
      // element's own click() with userGesture first. Only if the same step stays on screen, activate the tab and
      // send a mouse click.
      if (same % 2 === 0) {
        await evaluate(cdp, sessionId, jsClick(a.i)).catch(() => null);
      } else {
        await cdp.call('Target.activateTarget', { targetId }, undefined, 5_000).catch(() => {});
        const at = await evaluate<{ x: number; y: number }>(cdp, sessionId, centerJs(a.i)).catch(() => null);
        if (at) {
          for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
            await cdp.call('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }, sessionId, 5_000).catch(() => {});
        } else await evaluate(cdp, sessionId, jsClick(a.i)).catch(() => null);
      }
      await sleep(timing.afterClickMs);
    }
    return 'timeout';
  } finally {
    if (sessionId) await cdp.call('Target.detachFromTarget', { sessionId }).catch(() => {});
    if (targetId && !keep) await cdp.call('Target.closeTarget', { targetId }).catch(() => {});
    conn.close();
  }
}

export function driveError(r: DriveResult, email: string): string {
  if (r === 'signin') return `Google needs a sign-in in the server browser: open Taskdesk › Browser and sign in to ${email}, then try again.`;
  if (r === 'nobrowser') return 'The server browser is not running. Try again in a minute.';
  if (r === 'stuck') return 'Google showed a page Taskdesk could not get past. Try again, or sign in from Taskdesk › Browser.';
  if (r === 'timeout') return 'Google did not finish the sign-in in time. Try again.';
  return 'The sign-in stopped.';
}

// ---- Tickets and jobs ----

const TICKET_MS = 15 * 60_000;
type Job = {
  person: string;
  connector: string;
  email: string;
  until: number;
  state: 'new' | 'running' | 'ok' | 'error';
  error?: string;
  /** Where the page goes at the end on the main server: the phone app (APP_RETURN) or the web app (/?connectorLogin=…). */
  to?: string;
  /** Started in the phone app; the query for the way back; the web app's public name it was started on (signinreturn.ts). */
  app?: boolean;
  back?: string;
  web?: string | null;
};
const jobs = new Map<string, Job>();

/** A ticket for this person's sign-in of this connector (POST /api/logins/login), good for 15 min. */
export function googleTicket(person: string, connector: string, email: string, now = Date.now()): string {
  for (const [t, j] of jobs) if (j.until < now && j.state !== 'running') jobs.delete(t);
  const t = randomBytes(18).toString('base64url');
  jobs.set(t, { person, connector, email, until: now + TICKET_MS, state: 'new' });
  return t;
}
export function ticketJob(t: string, person: string, connector: string, now = Date.now()): Job | null {
  const j = jobs.get(t);
  return j && j.person === person && j.connector === connector && (j.until > now || j.state === 'running') ? j : null;
}
/** Whose sign-in a ticket is (the server's own sign-in address has no identity: the ticket is its proof). */
export function ticketOwner(t: string, now = Date.now()): { person: string; connector: string } | null {
  const j = t ? jobs.get(t) : undefined;
  return j && (j.until > now || j.state === 'running') ? { person: j.person, connector: j.connector } : null;
}
export const resetGoogleSignin = () => jobs.clear();

type Io = {
  login: typeof googleLogin;
  browser: (person: string) => Promise<{ cdp: CdpCaller; close: () => void } | null>;
  drive: typeof drive;
  done: (p: KitPerson) => void;
};
let io: Io = {
  login: googleLogin,
  browser: async (person) => (await import('./browser.ts')).personCaller(person),
  drive,
  done: (p) => {
    void import('./mcp.ts').then((m) => m.forgetPersonServers(p.id));
    void refreshLogins(p, { notify: false }).catch(() => {});
  },
};
/** For tests. */
export function setGoogleSigninIo(next: Partial<Io>) {
  io = { ...io, ...next };
}

/** Runs the sign-in once per ticket; the job's state says how it went. */
export async function runJob(p: KitPerson, j: Job): Promise<void> {
  if (j.state !== 'new') return;
  j.state = 'running';
  const stopKit = new AbortController();
  const stopDrive = new AbortController();
  const run: { driving: Promise<DriveResult> | null } = { driving: null };
  let driveFailed: string | null = null;
  const tag = `[google-signin ${j.person}/${j.connector}]`;
  try {
    const r = await io.login(
      p,
      j.connector,
      (line) => {
        const raw = /https:\/\/accounts\.google\.com\/\S+/.exec(line)?.[0];
        const url = raw && authUrl(raw);
        if (!url || run.driving) return;
        console.log(`${tag} Google's page opens in the server browser`);
        run.driving = io.browser(j.person).then((conn) => io.drive(conn, url, j.email, stopDrive.signal, (s) => console.log(`${tag} ${s}`)));
        void run.driving.then(
          (d) => {
            if (d === 'done' || d === 'stopped') return;
            driveFailed = driveError(d, j.email);
            stopKit.abort();
          },
          (err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            driveFailed = msg || 'The server browser stopped.';
            stopKit.abort();
          },
        );
      },
      stopKit.signal,
    );
    stopDrive.abort();
    if (run.driving) await run.driving.catch(() => {});
    j.state = r.ok ? 'ok' : 'error';
    if (!r.ok) j.error = driveFailed ?? r.error ?? 'The sign-in did not finish.';
  } catch (e) {
    stopDrive.abort();
    if (run.driving) await run.driving.catch(() => {});
    j.state = 'error';
    j.error = driveFailed ?? (e as Error).message;
  }
  console.log(`${tag} ${j.state === 'ok' ? 'signed in' : `failed: ${j.error}`}`);
  // A sealed connector still reports signed in (its old seal): its row shows this failure until a sign-in succeeds.
  noteSignin(j.person, j.connector, j.state === 'ok' ? null : (j.error ?? 'The sign-in did not finish.'));
  io.done(p);
  const back = new URLSearchParams({ connectorLogin: j.connector, ...(j.state === 'ok' ? { ok: '1' } : { error: (j.error ?? '').slice(0, 200) }) });
  j.app = takeAppLogin(j.person, j.connector);
  j.web = takeWebReturn(j.person, j.connector);
  j.back = back.toString();
  j.to = j.app ? `${APP_RETURN}?${back}` : `/?${back}`;
  j.until = Math.max(j.until, Date.now() + 5 * 60_000);
}

// ---- The page ----

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The page the browser (or the iPhone's in-app sign-in) shows while the server signs in; it goes on by itself. */
export function waitPage(email: string, statusUrl: string, nonce?: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Signing in…</title></head>
<body style="font:16px -apple-system,system-ui,sans-serif;background:#fafaf8;color:#3d3833;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;padding:0 24px">
<style>
main { max-width: 32rem; overflow-wrap: anywhere; line-height: 1.5 }
h1 { font-size: 1.15rem; font-weight: 600; margin: 0 }
p { color: #716961; margin: 10px 0 0 }
@media (prefers-reduced-motion: no-preference) {
  h1[aria-busy=true] { background: linear-gradient(90deg, #3d3833 35%, #9a9187 50%, #3d3833 65%); background-size: 250% 100%; background-clip: text; color: transparent; animation: td-shimmer 1.6s linear infinite }
  @keyframes td-shimmer { from { background-position: 100% 0 } to { background-position: -100% 0 } }
}
</style>
<main aria-live="polite"><h1 aria-busy="true">Signing in ${esc(email)}…</h1><p id="s">Taskdesk is waiting for Google. This can take a few minutes.</p></main>
<script${nonce ? ` nonce="${esc(nonce)}"` : ''}>
const u = ${JSON.stringify(statusUrl)};
const deadline = Date.now() + 8 * 60_000;
const expired = 'This sign-in has expired. Start it again in Taskdesk.';
function finish(ok, message) {
  const title = document.querySelector('h1');
  title.removeAttribute('aria-busy');
  title.textContent = document.title = ok ? 'Signed in' : 'Google sign-in stopped';
  document.getElementById('s').textContent = message;
}
async function poll() {
  if (Date.now() >= deadline) return finish(false, 'Taskdesk could not confirm the result. Check Connectors before trying again.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const r = await fetch(u, { cache: 'no-store', credentials: 'same-origin', signal: controller.signal });
    if (r.status === 403 || r.status === 404) return finish(false, expired);
    const j = await r.json();
    if (!r.ok) return finish(false, j.error || expired);
    if (j.to) return location.replace(j.to);
    if (j.message) return finish(j.state === 'ok', j.message);
  } catch {
    // A restart or a temporary network failure can interrupt a poll.
  } finally {
    clearTimeout(timer);
  }
  setTimeout(poll, 1500);
}
poll();
</script></body></html>`;
}

/** The end of a finished job on the server's own sign-in address, where no web app runs: the phone app, the web app's
 *  public name it was started on, else a line for the page. */
export function ownAddressEnd(j: Pick<Job, 'state' | 'error' | 'to' | 'app' | 'back' | 'web'>): { to?: string; message?: string } {
  if (j.state !== 'ok' && j.state !== 'error') return {};
  if (j.app && j.to) return { to: j.to };
  if (j.web && j.back) return { to: `https://${j.web}/?${j.back}` };
  if (j.state === 'ok') return { message: 'You can close this page and go back to Taskdesk.' };
  const error = (j.error ?? 'The sign-in did not finish.').slice(0, 200);
  return { message: error.startsWith('Google returned ') ? error : `${error} Start it again in Taskdesk.` };
}

/**
 * GET /oauth/google/<connector>?t=<ticket>: the page (and the start); GET …/status?t=: { state, to?, message? }. Only
 * the person the ticket was made for (the caller checks the identity and the public host, or on the server's own
 * sign-in address, signinreturn.ts, takes the ticket's owner). `own`: served there (no web app to go back to; the
 * page's script runs only with the CSP nonce given in `head`).
 */
export function googleRoute(p: KitPerson, res: http.ServerResponse, url: URL, own?: { nonce: string; head: Record<string, string> }): void {
  const [, , , rawConnector, sub] = url.pathname.split('/'); // '', oauth, google, connector, status?
  let connector = '';
  try {
    connector = decodeURIComponent(rawConnector ?? '');
  } catch {
    connector = '';
  }
  const j = connector ? ticketJob(url.searchParams.get('t') ?? '', p.id, connector) : null;
  const head = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', ...own?.head };
  if (sub === 'status') {
    res.writeHead(j ? 200 : 403, { 'content-type': 'application/json', ...head });
    const end = j && (own ? ownAddressEnd(j) : j.to ? { to: j.to } : {});
    res.end(JSON.stringify(j ? { state: j.state, ...end } : { error: 'This sign-in is not yours or has expired. Start it again in Taskdesk.' }));
    return;
  }
  if (!j || sub) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', ...head });
    res.end('This sign-in is not yours or has expired. Start it again in Taskdesk.');
    return;
  }
  void runJob(p, j);
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...head });
  res.end(waitPage(j.email, `${url.pathname.replace(/\/$/, '')}/status?t=${encodeURIComponent(url.searchParams.get('t') ?? '')}`, own?.nonce));
}
