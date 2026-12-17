// Push notifications for the iPhone and iPad app (Apple Push Notification service) and the Android app (Firebase
// Cloud Messaging, fcm.ts: the same payload as a data message). When a task lands in Needs input
// (a question, a done card, an error, a usage limit, a reminder that is due), every phone of the person it belongs to
// gets a notification; a tap opens the task. Phones register their device token over the mobile listener
// (POST /api/push, mobile.ts). The Apple key comes from the environment, never from the repo:
//   TASKDESK_SECRET_APNS_KEY  the .p8 auth key, base64 in one line (server: /etc/taskdesk/env, scripts/push-key.sh;
//                             TASKDESK_SECRET_* never reaches a session), or TASKDESK_APNS_KEY_FILE with the .p8 file
//   TASKDESK_APNS_KEY_ID    the key's id (10 characters)
//   TASKDESK_APNS_TEAM_ID   the Apple developer team id
//   TASKDESK_APNS_TOPIC     optional, the app's bundle id (default dev.taskdesk.mobile)
// Without that key, the public iPhone app (TestFlight / App Store) gets its notifications through the Taskdesk push
// relay, end to end encrypted with a key only the phone and this server know (pushrelay.ts, push-relay/README.md).
// The same for the public Android app (Google Play) without the Firebase key of its project (fcm.ts).
// Browsers get the same notifications through Web Push (webpush.ts), for people who use only the web UI.
import { openCards, stackWaits } from './stack.ts';
import { viewOf, type View, needsPerson, offeredTo, quietAway, type PeopleTask } from '../web/view.ts';
import { isPriority } from '../web/priority.ts';
import { serverTextIn } from '../web/i18n/server.ts';
import { getSettings } from './settings.ts';
import fs from 'node:fs';
import http2 from 'node:http2';
import path from 'node:path';
import { createHash, createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { DATA_DIR, eventsVersion, getEvents, getTask, listTasks, isTakeover, onChange, type Task } from './store.ts';
import { setAside } from './setaside.ts';
import { clip } from './channels.ts';
import { chatLive } from './channels.ts';
import { FCM_TOKEN_RE, fcmConfig, fcmData, fcmSend, type FcmConfig } from './fcm.ts';
import { notifyBrowsers, type WebNote, type WebSub } from './webpush.ts';
import { keyOf, relayBody, relayBundle, relayFcmProject, relayRegister, relaySend, relayUnregister, relayUrl, tokenHash } from './pushrelay.ts';
import { onMintEvent } from './sitelogins.ts';

export type ApnsEnv = 'development' | 'production';
/** What a notification is about. Each phone can turn single kinds off (Settings › Notifications on the iPhone, `off`):
 *  question: a task asks or waits for a reply; approval: a Face ID / Touch ID request (protected connector, Mac,
 *  website login, card, SMS code) or a passkey card; done: a done card; problem: an error or a usage limit;
 *  reminder: a task came back from Later; todo: a to-do reminder; account: a broken login or connector, a Bot handed over. */
export const NOTIFY_KINDS = ['question', 'approval', 'done', 'problem', 'reminder', 'todo', 'account'] as const;
export type NotifyKind = (typeof NOTIFY_KINDS)[number];

/** muted: the phone's own switch (Settings › Notifications) is off; nothing is sent to it, also no badge.
 *  off: the kinds this phone does not want (the rest still come). */
/** platform: where the token is from (no field: an iPhone, APNs; `fcm`: an Android phone).
 *  bundle: the app's bundle id (Android: its application id; newer builds send it). project: an Android app's Firebase
 *  project. key: the phone's AES key for sealed notifications (base64).
 *  relay: the phone is reached through the push relay (pushrelay.ts); `token` is then only the SHA-256 of its token.
 *  sid: the phone's own id for this server (its saved server list: "phone://host:port" or "net:<control host>"); a
 *  phone saves several servers and gets notifications from all of them, so every push says which server it is from
 *  (docs/multi-server-push.md). badgeSum: the iPhone has more than one saved server and shows the sum of their counts
 *  itself (its notification service extension and the app): it gets this server's count only inside the payload, never
 *  as `aps.badge` (forDevice). */
export type Device = { token: string; env: ApnsEnv; person: string | null; name?: string; at: number; muted?: boolean; off?: NotifyKind[]; platform?: 'fcm'; bundle?: string; project?: string; key?: string; relay?: { url: string; handle: string; secret: string }; sid?: string; badgeSum?: true };

// ---------- several servers on one phone (docs/multi-server-push.md) ----------

/** A phone's id for this server: optional, a string of at most 256 characters without control characters. '' and
 *  undefined: none (an older app). Anything else is refused. */
export function sidOf(raw: unknown): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw !== 'string' || raw.length > 256 || /[\u0000-\u001f\u007f]/.test(raw)) throw new Error('Bad sid');
  return raw;
}

/** The first 8 hex characters of the SHA-256 of the sid: the phones build the same (iOS, Android). */
export const sid8 = (sid: string) => createHash('sha256').update(sid, 'utf8').digest('hex').slice(0, 8);

/** The group of a notification on a phone with several servers: `<sid8>:<id>` (APNs collapse id and thread-id, FCM
 *  thread and collapse key, the phones' notification ids). Without a sid: the id as it is. */
export const groupId = (sid: string | undefined, id: string) => (sid ? `${sid8(sid)}:${id}` : id);

/** A payload for one phone: `sid` as a plain top-level field (outside the sealed blob on a direct push; a relay push
 *  seals the whole payload, sid included) and the thread-id grouped per server. */
export function withSid<P extends { aps?: Record<string, unknown>; [k: string]: unknown }>(payload: P, sid: string | undefined): P {
  if (!sid) return payload;
  const thread = payload.aps?.['thread-id'];
  return { ...payload, ...(typeof thread === 'string' ? { aps: { ...payload.aps, 'thread-id': groupId(sid, thread) } } : {}), sid };
}

type Payload = { aps?: Record<string, unknown>; [k: string]: unknown };
/**
 * The payload as one phone gets it: `sid` and the grouping (withSid), and for a phone that sums the counts of its
 * servers (`badgeSum`) the count moved out of `aps` into a plain `badge` next to `sid`: an alert gets
 * `mutable-content` so the notification service extension runs and sets the summed badge; a badge-only push becomes a
 * silent background push with the count. Other phones: unchanged.
 */
export function forDevice(d: Pick<Device, 'sid' | 'badgeSum'>, payload: Payload, type: 'alert' | 'background'): { payload: Payload; type: 'alert' | 'background' } {
  if (d.badgeSum && payload.aps && 'badge' in payload.aps) {
    const { badge, ...aps } = payload.aps;
    if (type === 'alert' && !aps.alert) payload = { ...payload, aps: { 'content-available': 1 }, badge };
    else payload = { ...payload, aps: aps.alert ? { ...aps, 'mutable-content': 1 } : aps, badge: payload.badge ?? badge };
    if (!aps.alert) type = 'background';
  }
  return { payload: withSid(payload, d.sid), type };
}

/** A token of its platform: APNs tokens are hex (lower case), FCM tokens keep their case. A relay phone's entry holds
 *  only the token's SHA-256 (hex) on either platform. */
const validToken = (d: Pick<Device, 'token' | 'platform'>) => (d.platform === 'fcm' ? FCM_TOKEN_RE.test(d.token) || HASH_RE.test(d.token) : TOKEN_RE.test(d.token));

/** Whether this phone (or browser, webpush.ts `WebSub`: no `muted`, its own `off`) wants a notification of this kind. */
export const wants = (d: { muted?: boolean; off?: readonly string[] }, kind: NotifyKind) => !d.muted && !d.off?.includes(kind);

/** The known kinds of a list from a client, in the server's order (anything else dropped). */
export const kindsOf = (raw: unknown): NotifyKind[] => (Array.isArray(raw) ? NOTIFY_KINDS.filter((k) => (raw as unknown[]).includes(k)) : []);

const DEVICES_FILE = path.join(DATA_DIR, 'push-devices.json');
const HOSTS: Record<ApnsEnv, string> = { production: 'https://api.push.apple.com', development: 'https://api.sandbox.push.apple.com' };
const TOKEN_RE = /^[0-9a-f]{64,200}$/;
const HASH_RE = /^[0-9a-f]{64}$/;

// ---------- devices ----------

function loadDevices(): Device[] {
  try {
    const list = JSON.parse(fs.readFileSync(DEVICES_FILE, 'utf8')) as Device[];
    if (!Array.isArray(list)) throw new Error('not a list');
    return list.filter(validToken);
  } catch (e) {
    // Only a missing file is no phones; a file that does not read is kept aside, not saved over.
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') setAside(DEVICES_FILE, e);
    return [];
  }
}

/** The devices pushes go to: not the muted ones. */
const liveDevices = () => loadDevices().filter((d) => !d.muted);

/** The person's paired phones (muted ones too): the setup checklist's "Phone app" item. */
export const phonesOf = (person: string | null) => loadDevices().filter((d) => d.person === person);

// A phone that paired but sent no push token (notifications off, a build without push) still talks to the phone
// listener with its pairing token: that counts as paired for the checklist and the sidebar's apps box.
const SEEN_FILE = path.join(DATA_DIR, 'phone-seen.json');
const SEEN_FRESH = 30 * 24 * 3600_000;
const seenKey = (person: string | null) => person ?? '';
const loadSeen = (): Record<string, number> => {
  try {
    return JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')) as Record<string, number>;
  } catch {
    return {};
  }
};
/** A phone made an authenticated request (written at most once an hour per person). */
export function notePhoneSeen(person: string | null, now = Date.now()) {
  const seen = loadSeen();
  if (now - (seen[seenKey(person)] ?? 0) < 3600_000) return;
  seen[seenKey(person)] = now;
  try {
    fs.writeFileSync(SEEN_FILE, JSON.stringify(seen), { mode: 0o600 });
  } catch {
    // a missing marker only shows the box again
  }
}
/** The phone unpaired: forget the marker. */
export function forgetPhoneSeen(person: string | null) {
  const seen = loadSeen();
  if (!(seenKey(person) in seen)) return;
  delete seen[seenKey(person)];
  try {
    fs.writeFileSync(SEEN_FILE, JSON.stringify(seen), { mode: 0o600 });
  } catch {
    // ignore
  }
}
export const phoneSeen = (person: string | null, now = Date.now()) => now - (loadSeen()[seenKey(person)] ?? 0) < SEEN_FRESH;

// Written whole or not at all: a stop halfway leaves the old list, not half of one.
function saveDevices(list: Device[]) {
  const tmp = `${DEVICES_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, DEVICES_FILE);
}

/** A phone tells us its device token (on every start: tokens can change) and whether its notifications are on (its
 *  own switch; `muted: true` = off). One entry per token. */
export function registerDevice(input: { token?: unknown; env?: unknown; name?: unknown; muted?: unknown; off?: unknown; platform?: unknown; sid?: unknown; badgeSum?: unknown }, person: string | null, more: Pick<Device, 'bundle' | 'project' | 'key' | 'relay'> = {}): Device {
  const fcm = input.platform === 'fcm';
  const token = fcm ? String(input.token ?? '') : String(input.token ?? '').toLowerCase();
  if (!validToken({ token, platform: fcm ? 'fcm' : undefined })) throw new Error('Bad device token');
  const env: ApnsEnv = input.env === 'production' ? 'production' : 'development';
  const name = typeof input.name === 'string' ? input.name.slice(0, 80) : undefined;
  const off = kindsOf(input.off);
  const sid = sidOf(input.sid);
  const d: Device = { token, env, person, ...(name ? { name } : {}), at: Date.now(), ...(input.muted === true ? { muted: true } : {}), ...(off.length ? { off } : {}), ...(fcm ? { platform: 'fcm' as const } : {}), ...(more.bundle ? { bundle: more.bundle } : {}), ...(more.project ? { project: more.project } : {}), ...(more.key ? { key: more.key } : {}), ...(more.relay ? { relay: more.relay } : {}), ...(sid ? { sid } : {}), ...(input.badgeSum === true ? { badgeSum: true as const } : {}) };
  saveDevices([...loadDevices().filter((x) => x.token !== token), d]);
  return d;
}

/** Whether this phone should go through the relay: the relay's app (an iPhone: its bundle is the relay's `topic`; an
 *  Android phone: its Firebase project is the relay's `fcm`), no key here for that app, the relay on. */
export function wantsRelay(
  input: { platform?: unknown; bundle?: unknown; project?: unknown; key?: unknown },
  relay: { topic: string | null; fcm?: string | null },
  own: { topic?: string; fcmProject?: string } = { topic: config()?.topic, fcmProject: fcm()?.projectId },
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!keyOf(input.key) || !relayUrl(env)) return false;
  if (input.platform === 'fcm') return typeof input.project === 'string' && !!relay.fcm && input.project === relay.fcm && own.fcmProject !== input.project;
  return typeof input.bundle === 'string' && !!relay.topic && input.bundle === relay.topic && own.topic !== input.bundle;
}

/**
 * POST /api/push from a phone (mobile.ts): registers it, through the relay when it needs one (signed up there once per
 * token; the relay's handle is kept, the token itself only as its hash). `configured`: notifications can reach it.
 */
export async function registerPhone(input: Parameters<typeof registerDevice>[0] & { bundle?: unknown; project?: unknown; key?: unknown }, person: string | null): Promise<{ device: Device; configured: boolean; problem?: string }> {
  const bundle = typeof input.bundle === 'string' && /^[A-Za-z0-9._-]{1,120}$/.test(input.bundle) ? input.bundle : undefined;
  const project = typeof input.project === 'string' && /^[a-z0-9-]{1,64}$/.test(input.project) ? input.project : undefined;
  const key = keyOf(input.key) ? (input.key as string) : undefined;
  const android = input.platform === 'fcm';
  sidOf(input.sid); // a bad sid fails before the relay is asked
  const url = relayUrl();
  // Only ask the relay when this server has no key of its own for the phone's app.
  const relayable = url && key && (android ? project && fcm()?.projectId !== project : bundle && config()?.topic !== bundle);
  const apps = url && relayable ? (android ? { topic: null, fcm: await relayFcmProject(url) } : { topic: await relayBundle(url) }) : null;
  if (!url || !apps || !wantsRelay({ ...input, bundle, project }, apps)) {
    const device = registerDevice(input, person, { bundle, project, key });
    return { device, configured: canDeliver(device) };
  }
  const raw = android ? String(input.token ?? '') : String(input.token ?? '').toLowerCase();
  if (!(android ? FCM_TOKEN_RE : TOKEN_RE).test(raw)) throw new Error('Bad device token');
  const hash = tokenHash(raw);
  const env: ApnsEnv = input.env === 'production' || android ? 'production' : 'development';
  const have = loadDevices().find((d) => d.token === hash && d.relay?.url === url);
  let relay = have?.relay;
  let problem: string | undefined;
  if (!relay) {
    try {
      relay = { url, ...(await relayRegister(url, raw, env, android ? 'fcm' : undefined)) };
    } catch (e) {
      problem = (e as Error).message;
      console.error(`[push] ${problem}`);
    }
  }
  // The same phone from before, registered with its token itself (the relay was off or did not serve its app): one entry.
  const before = loadDevices();
  if (before.some((d) => d.token === raw)) saveDevices(before.filter((d) => d.token !== raw));
  const device = registerDevice({ ...input, token: hash }, person, { bundle, project, key, relay });
  return { device, configured: canDeliver(device), ...(problem ? { problem } : {}) };
}

/** A notification can reach this phone from here. */
export function canDeliver(d: Device): boolean {
  if (d.relay) return !!relayUrl() && !!keyOf(d.key);
  return d.platform === 'fcm' ? fcm() !== null : config() !== null;
}

/** The phone was unpaired (or Apple says the token is gone). A relay phone is signed off there too, while the relay is
 *  on (TASKDESK_PUSH_RELAY=off or 0: no request to it). */
export function removeDevice(token: string) {
  const list = loadDevices();
  const hash = tokenHash(token);
  const gone = list.filter((d) => d.token === token || d.token === token.toLowerCase() || d.token === hash);
  if (!gone.length) return;
  saveDevices(list.filter((d) => !gone.includes(d)));
  if (relayUrl()) for (const d of gone) if (d.relay) void relayUnregister(d.relay.url, d.relay);
}

/** The phones of the person a task belongs to. Single-user: every phone. */
export function devicesFor(task: Pick<Task, 'owner'> & PeopleTask, list: Device[] = liveDevices()): Device[] {
  return list.filter((d) => !d.muted && (d.person === null || needsPerson(task, d.person)));
}

// ---------- when to notify ----------

/** The list a task shows in: the same rule as the apps (web/view.ts; the iPhone's `TaskItem.view` in ios API.swift). */
export { viewOf };

/**
 * Notify when a task comes into Needs input from Working (the agent stopped and needs the person) or from Reminders
 * (a reminder is due). Not when the person did it themselves: a stop, an unarchive.
 */
export function shouldNotify(before: View | undefined, after: View, pending: Task['pending']): boolean {
  if (after !== 'input' || before === 'input') return false;
  if (pending === 'stopped') return false;
  return before === 'working' || before === 'reminders';
}

/** A task left Needs input: its notification on the phones is stale. */
export function shouldRetract(before: View | undefined, after: View): boolean {
  return before === 'input' && after !== 'input';
}

const WHY: Record<string, string> = {
  ask: 'Question',
  done: 'Done',
  error: 'Stopped with an error',
  limit: 'Usage limit',
  reply: 'Waits for your reply',
};

/** The text of a notification: the open question or the done summary, else why the task waits. */
export function message(task: Task, events = getEvents(task.id)): { title: string; body: string } {
  const last = [...events].reverse().find((e) => (e.kind === 'ask' && !isTakeover(e)) || e.kind === 'done' || e.kind === 'error');
  let body = WHY[task.pending ?? ''] ?? 'Needs you';
  if (task.pending === 'ask' && last?.kind === 'ask') body = last.approval && !last.answered && !last.closed ? `${last.approval.label ?? last.question} waits for your passkey` : last.question;
  else if (task.pending === 'done' && last?.kind === 'done') body = `Done: ${last.summary}`;
  else if (task.pending === 'error' && last?.kind === 'error') body = `Error: ${last.text}`;
  else if (task.asking && task.status === 'working') {
    // A card while the agent goes on working (a split proposal, a Mac command): its question.
    const open = [...events].reverse().find((e) => e.kind === 'ask' && !e.answered && !e.closed && !isTakeover(e));
    if (open?.kind === 'ask') body = open.question;
  }
  // A decision stack that waits (stack.ts), with no question card in front of it: how many decisions wait.
  const openAsk = events.some((e) => e.kind === 'ask' && !e.answered && !e.closed && !e.hidden && !isTakeover(e));
  const stack = !openAsk ? events.findLast((e) => e.kind === 'stack' && !e.hidden && stackWaits(e)) : undefined;
  if (stack?.kind === 'stack') {
    const n = openCards(stack).length;
    body = `${n} decision${n === 1 ? '' : 's'} wait${n === 1 ? 's' : ''}: ${stack.title}`;
  }
  body = body.replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
  return { title: task.title || 'Taskdesk', body: body.length > 240 ? `${clip(body, 239)}…` : body };
}

/** What a task's notification is about: a reminder that came due, else by why the task waits. */
export function kindOf(task: Pick<Task, 'pending'>, events: ReturnType<typeof getEvents>, before?: View): NotifyKind {
  if (before === 'reminders') return 'reminder';
  if (task.pending === 'done') return 'done';
  if (task.pending === 'error' || task.pending === 'limit') return 'problem';
  const open = [...events].reverse().find((e) => e.kind === 'ask' && !e.answered && !e.closed && !isTakeover(e));
  if (open?.kind === 'ask' && open.approval) return 'approval';
  return 'question';
}

/**
 * What a notification can answer without opening the app (the actions in ios Push.swift): the open question with its
 * first option (the agent's recommendation; not a reminder option), or a done card.
 */
export type Card = { kind: 'ask'; askId: string; answer?: string; answerLabel?: string } | { kind: 'done' } | null;
export function cardOf(task: Pick<Task, 'pending' | 'asking'>, events: ReturnType<typeof getEvents>): Card {
  const open = [...events].reverse().find((e) => e.kind === 'ask' && !e.answered && !e.closed && !e.deciding && !isTakeover(e));
  if (open?.kind === 'ask' && (task.pending === 'ask' || task.asking)) {
    const first = open.options.find((o) => o.kind !== 'remind');
    // A card that asks for a written answer gets no one-tap answer: its options are only suggestions.
    // Nor a merge, split or Mac proposal: Taskdesk's own question, never answered blind from the lock screen.
    // Nor an approval card: only the passkey on its page answers it.
    return first && !open.input && !open.proposal && !open.approval ? { kind: 'ask', askId: open.id, answer: first.reply ?? first.label, answerLabel: first.label } : { kind: 'ask', askId: open.id };
  }
  return task.pending === 'done' ? { kind: 'done' } : null;
}

/** The notification's category (ios Push.swift registers the same names and their buttons). */
export function categoryOf(card: Card): string {
  if (card?.kind === 'ask' && card.answer) return 'td-ask-option';
  if (card?.kind === 'done') return 'td-done';
  return 'td-task';
}

const previews = new Map<string, { at: number; text: string | null }>();
/** One line for the list on the phone: what a task in Needs input waits for (cached per task change). */
export function previewOf(task: Task): string | null {
  if (viewOf(task) !== 'input') return null;
  const have = previews.get(task.id);
  if (have && have.at === task.updatedAt) return have.text;
  const { body } = message(task);
  // The row's badge already says Done / Error: no prefix twice.
  const text = body && body !== WHY[task.pending ?? ''] ? body.replace(/^(Done|Error): /, '') : null;
  previews.set(task.id, { at: task.updatedAt, text });
  return text;
}

// ---------- APNs ----------

type Config = { key: KeyObject; keyId: string; teamId: string; topic: string };

let cachedConfig: Config | null | undefined;
export function apnsConfig(env: NodeJS.ProcessEnv = process.env): Config | null {
  const raw = env.TASKDESK_SECRET_APNS_KEY ?? env.TASKDESK_APNS_KEY ?? (env.TASKDESK_APNS_KEY_FILE ? readOrNull(env.TASKDESK_APNS_KEY_FILE) : null);
  // PEM text, or the PEM in base64 (one line fits an env file).
  const keyText = raw && !raw.includes('-----BEGIN') ? Buffer.from(raw.trim(), 'base64').toString('utf8') : raw;
  const keyId = env.TASKDESK_APNS_KEY_ID;
  const teamId = env.TASKDESK_APNS_TEAM_ID;
  if (!keyText || !keyId || !teamId) return null;
  try {
    return { key: createPrivateKey(keyText.replace(/\\n/g, '\n')), keyId, teamId, topic: env.TASKDESK_APNS_TOPIC || 'dev.taskdesk.mobile' };
  } catch (e) {
    console.error(`[push] the APNs key cannot be read: ${(e as Error).message}`);
    return null;
  }
}

function config(): Config | null {
  if (cachedConfig === undefined) cachedConfig = apnsConfig();
  return cachedConfig;
}

let cachedFcm: FcmConfig | null | undefined;
function fcm(): FcmConfig | null {
  if (cachedFcm === undefined) cachedFcm = fcmConfig();
  return cachedFcm;
}

/** Some transport is set up (an iPhone build needs APNs or the relay, an Android build FCM). */
export const pushConfigured = () => config() !== null || fcm() !== null || (!!relayUrl() && loadDevices().some((d) => d.relay));

function readOrNull(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/** The provider token (an ES256 JWT). Apple wants a new one at most every 20 and at least every 60 minutes. */
export function providerToken(c: Pick<Config, 'key' | 'keyId' | 'teamId'>, now = Date.now()): string {
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: c.keyId }));
  const claims = b64url(JSON.stringify({ iss: c.teamId, iat: Math.floor(now / 1000) }));
  const sig = sign('sha256', Buffer.from(`${head}.${claims}`), { key: c.key, dsaEncoding: 'ieee-p1363' });
  return `${head}.${claims}.${b64url(sig)}`;
}

let jwt: { token: string; at: number } | null = null;
function currentJwt(c: Config): string {
  if (!jwt || Date.now() - jwt.at > 40 * 60_000) jwt = { token: providerToken(c), at: Date.now() };
  return jwt.token;
}

const sessions = new Map<ApnsEnv, http2.ClientHttp2Session>();
function session(env: ApnsEnv): http2.ClientHttp2Session {
  const have = sessions.get(env);
  if (have && !have.closed && !have.destroyed) return have;
  const s = http2.connect(HOSTS[env]);
  s.on('error', () => sessions.delete(env));
  s.on('close', () => sessions.delete(env));
  s.unref();
  sessions.set(env, s);
  return s;
}

type Sent = { status: number; reason?: string };

function post(c: Config, env: ApnsEnv, token: string, payload: object, collapseId: string, type: 'alert' | 'background' = 'alert'): Promise<Sent> {
  return new Promise((resolve) => {
    let req: http2.ClientHttp2Stream;
    try {
      req = session(env).request({
        ':method': 'POST',
        ':path': `/3/device/${token}`,
        authorization: `bearer ${currentJwt(c)}`,
        'apns-topic': c.topic,
        'apns-push-type': type,
        // Apple: background pushes must go with priority 5 and no collapse id is needed for them.
        'apns-priority': type === 'background' ? '5' : '10',
        ...(type === 'alert' ? { 'apns-collapse-id': collapseId.slice(0, 64) } : {}),
      });
    } catch (e) {
      return resolve({ status: 0, reason: (e as Error).message });
    }
    let status = 0;
    let body = '';
    req.setTimeout(15_000, () => req.close(http2.constants.NGHTTP2_CANCEL));
    req.on('response', (h) => (status = Number(h[':status'] ?? 0)));
    req.on('data', (d) => (body += d));
    req.on('error', (e) => resolve({ status: 0, reason: e.message }));
    req.on('close', () => {
      let reason: string | undefined;
      try {
        reason = body ? (JSON.parse(body) as { reason?: string }).reason : undefined;
      } catch {
        reason = body.slice(0, 100);
      }
      resolve({ status, reason });
    });
    req.end(JSON.stringify(payload));
  });
}

/** Sends to one phone. A token from the other environment (a development build vs. TestFlight) is tried there once. */
async function sendTo(d: Device, payload: object, collapseId: string, type: 'alert' | 'background' = 'alert'): Promise<boolean> {
  // Every push says which server it is from, and groups per server (a phone with several servers).
  // A phone that sums its servers' badges gets the count inside the payload (forDevice).
  ({ payload, type } = forDevice(d, payload as Payload, type));
  collapseId = groupId(d.sid, collapseId);
  // The relay turned off here (TASKDESK_PUSH_RELAY=off or 0) after this phone signed up there: nothing goes that way
  // (its sign-up stays for when the relay is on again).
  if (d.relay) return relayUrl() ? sendViaRelay(d, d.relay, payload, collapseId, type) : false;
  if (d.platform === 'fcm') {
    const f = fcm();
    if (!f) return false;
    // A badge-only push (retractTask's second send) is an APNs thing: the Android app sets its count from the first.
    if (type === 'alert' && !(payload as { aps?: { alert?: unknown } }).aps?.alert) return true;
    const r = await fcmSend(f, d.token, fcmData(payload as Record<string, unknown>), collapseId);
    if (r.ok) return true;
    if (r.gone) removeDevice(d.token);
    console.error(`[push] ${d.name ?? d.token.slice(0, 8)}: FCM ${r.status} ${r.reason ?? ''}`.trim());
    return false;
  }
  const c = config();
  if (!c) return false;
  let r = await post(c, d.env, d.token, payload, collapseId, type);
  if (r.status === 400 && r.reason === 'BadDeviceToken') {
    const other: ApnsEnv = d.env === 'development' ? 'production' : 'development';
    const again = await post(c, other, d.token, payload, collapseId, type);
    if (again.status === 200) {
      registerDevice({ token: d.token, env: other, name: d.name, muted: d.muted, off: d.off, sid: d.sid, badgeSum: d.badgeSum }, d.person, { bundle: d.bundle, project: d.project, key: d.key });
      return true;
    }
    r = again;
  }
  if (r.status === 200) return true;
  // The app was deleted or the token is gone: forget the phone.
  if (r.status === 410 || (r.status === 400 && (r.reason === 'BadDeviceToken' || r.reason === 'DeviceTokenNotForTopic'))) removeDevice(d.token);
  console.error(`[push] ${d.name ?? d.token.slice(0, 8)}: ${r.status} ${r.reason ?? ''}`.trim());
  return false;
}

/** Through the push relay, sealed with the phone's key (pushrelay.ts). */
async function sendViaRelay(d: Device, relay: NonNullable<Device['relay']>, payload: object, collapseId: string, type: 'alert' | 'background'): Promise<boolean> {
  const key = keyOf(d.key);
  if (!key) return false;
  const body = relayBody(key, payload as Parameters<typeof relayBody>[1], collapseId, type, d.platform);
  if (!body) return true;
  const r = await relaySend(relay.url, relay, body);
  if (r.ok) return true;
  if (r.gone) removeDevice(d.token);
  // The relay forgot the phone (unused for 90 days): it signs up again at the app's next start.
  else if (r.unknown) saveDevices(loadDevices().map((x) => (x.token === d.token ? { ...x, relay: undefined } : x)));
  console.error(`[push] ${d.name ?? d.token.slice(0, 8)}: relay ${r.status} ${r.reason ?? ''}`.trim());
  return false;
}

/** The badge: the tasks in Needs input of this person (single-user: all). */
function badgeFor(person: string | null): number {
  const now = Date.now();
  // A teammate's task offered to the person counts too (web/view.ts viewFor): it waits for their Take it over.
  return listTasks().filter((t) => (person !== null && t.owner !== person && offeredTo(t, person)) || (viewOf(t, now) === 'input' && !quietAway(t, 'input') && (person === null || needsPerson(t, person)))).length;
}

/** The browsers (Web Push, webpush.ts) of the person a task belongs to: the same rule as the phones. */
export const browsersFor = (task: Pick<Task, 'owner'> & PeopleTask, kind?: NotifyKind) => (s: WebSub) => (s.person === null || needsPerson(task, s.person)) && (!kind || wants(s, kind));

/** A push text in the person's app language (Settings › App › Language): the server's own words in German from
 *  web/i18n/de/server.ts, the agent's words as they are. `message` and `previewOf` stay English (they compare). */
export function inLang(person: string | null, text: string): string {
  try {
    return serverTextIn(getSettings(person).language, text);
  } catch {
    return text;
  }
}

/**
 * The `aps` of a task's push to an iPhone. `mutable-content` runs the app's notification service extension also on a
 * direct push (the relay sets it on every alert): it plays the phone's own "Sound when a task needs you" (Taskdesk's
 * sound, the system's or none; ios PushSound.swift), so the server need not know it; `default` stays for an app
 * without the extension. content-available: the push also wakes the app in the background, so it loads the newest
 * list before it opens (ios Push.swift AppDelegate). The push relay builds its own aps and leaves it out.
 */
export function taskAps(alert: Record<string, string>, badge: number, thread: string, category: string, prio: boolean): Record<string, unknown> {
  return { alert, sound: 'default', badge, 'content-available': 1, 'mutable-content': 1, 'thread-id': thread, category, ...(prio ? { 'interruption-level': 'time-sensitive' } : {}) };
}

// Notification actions are optional in browsers. Keep the payload within a single encrypted record.
// The reply button opens the focused composer where inline text input is unavailable.
export function webActions(card: Card, person: string | null): Pick<WebNote, 'actions' | 'askId' | 'answer'> {
  const title = (text: string) => {
    const out = inLang(person, text);
    return out === text ? text.replace(/##[^#]+$/, '') : out;
  };
  const actions: NonNullable<WebNote['actions']> = [];
  const recommended = card?.kind === 'ask' && card.answer && Buffer.byteLength(JSON.stringify(card.answer)) <= 900 ? card : null;
  if (recommended) actions.push({ action: 'answer', title: title('Send the recommended answer') });
  if (card?.kind === 'done') actions.push({ action: 'archive', title: title('Archive##verb') });
  actions.push({ action: 'remind', title: title('Remind in 1 hour') }, { action: 'reply', title: title('Reply') });
  return { actions, ...(recommended ? { answer: recommended.answer, askId: recommended.askId } : {}) };
}

export async function notifyTask(task: Task, before?: View): Promise<number> {
  const events = getEvents(task.id);
  const kind = kindOf(task, events, before);
  const devices = pushConfigured() ? devicesFor(task).filter((d) => wants(d, kind)) : [];
  const said = message(task, events);
  // A priority task (web/priority.ts) gets through Focus: time-sensitive on iOS, `urgent` and `priority` on Android.
  const prio = isPriority(task);
  // The push goes to the owner, a Bot's team and followers: each reads it in their own app language. A phone or browser
  // with no person (one person, no accounts) reads the owner's.
  const say = (person: string | null) => {
    const title = inLang(person ?? task.owner ?? null, said.title);
    return { title: prio ? `⚡ ${title}` : title, body: inLang(person ?? task.owner ?? null, said.body) };
  };
  const card = cardOf(task, events);
  const taskVersion = task.updatedAt + '/' + eventsVersion(task.id);
  const web = notifyBrowsers(browsersFor(task, kind), (s) => ({
    ...say(s.person), tag: task.id, taskId: task.id, urgent: prio || kind === 'approval',
    ...webActions(card, s.person ?? task.owner ?? null), taskVersion,
  }));
  if (!devices.length) return web;
  let sent = await web;
  for (const d of devices) {
    const alert: Record<string, string> = say(d.person);
    if (card?.kind === 'ask' && card.answerLabel) alert.subtitle = inLang(d.person ?? task.owner ?? null, `Recommended: ${card.answerLabel}`);
    const payload = {
      aps: taskAps(alert, badgeFor(d.person), task.id, categoryOf(card), prio),
      taskId: task.id,
      ...(prio ? { priority: true } : {}),
      ...(card?.kind === 'ask' ? { askId: card.askId, ...(card.answer ? { answer: card.answer } : {}) } : {}),
    };
    if (await sendTo(d, payload, task.id)) sent++;
  }
  return sent;
}

/**
 * The task no longer waits (answered on the web or the Mac, archived, reminded, the agent went on): its notification
 * goes from the phones' lists and the badge is right again. A silent background push wakes the app, which removes the
 * task's notifications (ios Push.swift); iOS may delay or drop those, so a badge-only push sets the number in any case.
 */
export async function retractTask(task: Task): Promise<number> {
  if (!pushConfigured()) return 0;
  let sent = 0;
  for (const d of devicesFor(task)) {
    const badge = badgeFor(d.person);
    if (await sendTo(d, { aps: { 'content-available': 1 }, clear: [task.id], badge }, `clear-${task.id}`, 'background')) sent++;
    // A phone that sums its servers' badges has the count from the silent push above: no badge-only push to it.
    if (!d.badgeSum) await sendTo(d, { aps: { badge } }, `badge-${task.id}`);
  }
  return sent;
}

/** A notification about the person, not a task (a broken login): to their phones only; a tap opens Logins. */
export async function notifyPerson(person: string, title: string, body: string): Promise<number> {
  title = inLang(person, title);
  body = inLang(person, body);
  const web = notifyBrowsers((s) => s.person === person && wants(s, 'account'), { title, body, tag: 'logins' });
  if (!pushConfigured()) return web;
  let sent = await web;
  for (const d of liveDevices().filter((x) => x.person === person && wants(x, 'account'))) {
    if (await sendTo(d, { aps: { alert: { title, body }, sound: 'default' }, open: 'logins' }, 'logins')) sent++;
  }
  return sent;
}

/** A message about one task to one person (a task or Bot offered to them, handover.ts): a tap opens that task's chat, on the
 *  phone and in the browser. Not the task's own push (notifyTask goes to whoever its Needs you is for). */
export async function notifyPersonTask(person: string, taskId: string, title: string, body: string): Promise<number> {
  title = inLang(person, title);
  body = inLang(person, body);
  const web = notifyBrowsers((s) => s.person === person && wants(s, 'question'), { title, body, tag: `offer-${taskId}`, taskId });
  if (!pushConfigured()) return web;
  let sent = await web;
  for (const d of liveDevices().filter((x) => x.person === person && wants(x, 'question'))) {
    if (await sendTo(d, { aps: { alert: { title, body }, sound: 'default', 'thread-id': taskId }, taskId }, `offer-${taskId}`)) sent++;
  }
  return sent;
}

/** The body of an approval push: the task's title and the reason, at most 220 characters, never half an emoji (a lone
 *  surrogate makes the phone's notification extension fail to open the sealed payload, and the push shows no request). */
export const approvalBody = (taskTitle: string, reason: string) => clip(`${taskTitle}: ${reason}`, 220);

/** A protected-account request (vault.ts) or a Mac guard request (open "mac", macguard.ts): to the person's phones
 *  only (single-user: every phone); a tap opens the request on the phone (Protected or Your Mac), where Face ID decides. Time-sensitive, so a Focus mode lets it through when allowed. */
export async function notifyVault(person: string | null, title: string, body: string, grantId: string, open: 'vault' | 'mac' = 'vault'): Promise<number> {
  if (!pushConfigured()) return 0;
  title = inLang(person, title);
  body = inLang(person, body);
  let sent = 0;
  for (const d of liveDevices().filter((x) => (person === null || x.person === null || x.person === person) && wants(x, 'approval'))) {
    if (await sendTo(d, { aps: { alert: { title, body }, sound: 'default', 'interruption-level': 'time-sensitive' }, open, grant: grantId }, `vault-${grantId}`)) sent++;
  }
  return sent;
}

/** A to-do reminder (todos.ts): to the person's phones (single-user: every phone); a tap opens the to-do list. The one at
 *  the due time is time-sensitive, so a Focus mode lets it through when allowed. */
export async function notifyTodo(n: { person: string | null; key: string; title: string; body: string; ref: { todo?: string; taskId?: string; i?: number }; fire: { before: number } }): Promise<number> {
  // The title is the server's ("To-do due in 1 day"), the body the person's own to-do: only the title is translated.
  const title = inLang(n.person, n.title);
  const web = notifyBrowsers((s) => (n.person === null || s.person === null || s.person === n.person) && wants(s, 'todo'), { title, body: n.body, tag: `todo-${n.key}`, url: '/#/todos', urgent: n.fire.before === 0 });
  if (!pushConfigured()) return web;
  let sent = await web;
  const aps: Record<string, unknown> = { alert: { title, body: n.body }, sound: 'default', 'thread-id': 'todos' };
  if (n.fire.before === 0) aps['interruption-level'] = 'time-sensitive';
  for (const d of liveDevices().filter((x) => (n.person === null || x.person === null || x.person === n.person) && wants(x, 'todo'))) {
    if (await sendTo(d, { aps, open: 'todos', ...(n.ref.todo ? { todo: n.ref.todo } : {}), ...(n.ref.taskId ? { todoTask: n.ref.taskId, todoIndex: n.ref.i ?? null } : {}) }, `todo-${n.key}`.slice(0, 64))) sent++;
  }
  return sent;
}

/** clipboard_set (clipboard.ts) while the person uses no Taskdesk window or open phone app: to their phones (single-user:
 *  every phone) with a Copy action (category td-clipboard); the push carries the clip's id, never its text: the app reads it
 *  when the action opens it. Browsers get a plain notification; the window offers Copy when it opens. */
export async function notifyClipboard(person: string | null, title: string, body: string, clipId: string): Promise<number> {
  title = inLang(person, title);
  body = inLang(person, body);
  const web = notifyBrowsers((s) => person === null || s.person === null || s.person === person, { title, body, tag: `clip-${clipId}` });
  if (!pushConfigured()) return web;
  let sent = await web;
  for (const d of liveDevices().filter((x) => (person === null || x.person === null || x.person === person) && !x.muted)) {
    if (await sendTo(d, { aps: { alert: { title, body }, sound: 'default', category: 'td-clipboard' }, open: 'clipboard', clip: clipId }, `clip-${clipId}`)) sent++;
  }
  return sent;
}

/** A silent background push for a sealed connector's approval on a phone (docs/security-model.md "Connector sign-ins:
 *  the device mints the access token"): `remint` wakes the phone to refresh an expiring access token without asking
 *  again; `forget` lets it drop the opened sign-in from memory when the approval ends. */
export async function notifyMint(person: string | null, change: 'remint' | 'forget', grantId: string): Promise<number> {
  if (!pushConfigured()) return 0;
  const field = change === 'remint' ? 'mintRemint' : 'mintForget';
  let sent = 0;
  for (const d of liveDevices().filter((x) => person === null || x.person === null || x.person === person)) {
    if (await sendTo(d, { aps: { 'content-available': 1 }, [field]: grantId }, `mint-${change}-${grantId}`, 'background')) sent++;
  }
  return sent;
}

/** A test notification to the phones of one person (the "Send a test" button in the app). */
export async function notifyTest(person: string | null): Promise<{ sent: number; devices: number; configured: boolean }> {
  const devices = liveDevices().filter((d) => person === null || d.person === null || d.person === person);
  if (!devices.some(canDeliver) && !pushConfigured()) return { sent: 0, devices: devices.length, configured: false };
  const body = inLang(person, 'Notifications work.');
  let sent = 0;
  for (const d of devices) {
    if (await sendTo(d, { aps: { alert: { title: 'Taskdesk', body }, sound: 'default' } }, 'test')) sent++;
  }
  return { sent, devices: devices.length, configured: true };
}

// ---------- watch the tasks ----------

let started = false;
export function startPush() {
  if (started || process.env.TASKDESK_PUSH === '0') return;
  started = true;
  if (!config()) {
    console.log(relayUrl() ? `[push] no Apple push key: the public iPhone app gets its notifications through the push relay (${relayUrl()}), end to end encrypted.` : '[push] iPhone notifications off: no Apple push key (server: sudo ./scripts/push-key.sh; Mac: TASKDESK_APNS_KEY_FILE, _KEY_ID, _TEAM_ID) and the push relay is off.');
  }
  if (!fcm() && relayUrl()) console.log(`[push] no Firebase key: the public Android app gets its notifications through the push relay (${relayUrl()}), end to end encrypted.`);
  const views = new Map<string, View>();
  for (const t of listTasks()) views.set(t.id, viewOf(t));
  const due = new Map<string, NodeJS.Timeout>();
  const gone = new Map<string, NodeJS.Timeout>();
  onMintEvent((g, change) => {
    if (g.claimedBy !== 'phone' || (change !== 'remint' && change !== 'forget')) return;
    void notifyMint(g.person || null, change, g.id).catch((e) => console.error(`[push] ${(e as Error).message}`));
  });
  onChange((msg) => {
    const m = msg as { type?: string; task?: Task; id?: string };
    if (m.type === 'task-deleted' && m.id) {
      const was = views.get(m.id);
      views.delete(m.id);
      previews.delete(m.id);
      if (was === 'input') retractTask({ id: m.id } as Task).catch((e) => console.error(`[push] ${(e as Error).message}`));
      return;
    }
    if (m.type !== 'task' || !m.task) return;
    const t = m.task;
    const before = views.get(t.id);
    const after = viewOf(t);
    views.set(t.id, after);
    if (shouldRetract(before, after)) {
      clearTimeout(due.get(t.id));
      due.delete(t.id);
      clearTimeout(gone.get(t.id));
      gone.set(
        t.id,
        setTimeout(() => {
          gone.delete(t.id);
          const now = getTask(t.id);
          if (now && viewOf(now) === 'input') return; // back in Needs input meanwhile: its notification stays
          retractTask(now ?? t).catch((e) => console.error(`[push] ${(e as Error).message}`));
        }, 3000).unref(),
      );
      return;
    }
    if (!shouldNotify(before, after, t.pending)) return;
    const from = before;
    clearTimeout(gone.get(t.id));
    // Wait a moment: the turn may go on at once (a message that came in late). Then only if it still waits.
    clearTimeout(due.get(t.id));
    due.set(
      t.id,
      setTimeout(() => {
        due.delete(t.id);
        const now = getTask(t.id);
        if (!now || viewOf(now) !== 'input') return;
        // The assistant chat (channels.ts) already reached the person in their messenger: no second notification.
        if (now.channel === 'whatsapp' && chatLive(now.owner ?? null)) return;
        // An Inbox conversation's session (inbox.ts): the Inbox shows its draft; no notification per session.
        if (now.channel === 'inbox') return;
        // The nightly care task (retro.ts): only an open card or a failure is worth a notification.
        if (quietAway(now, 'input')) return;
        notifyTask(now, from).catch((e) => console.error(`[push] ${(e as Error).message}`));
      }, 2000).unref(),
    );
  });
}
