// Updates of Taskdesk on a server (server mode), driven from the app instead of a root shell.
//
// The service runs as the unprivileged user `taskdesk` and never gets root. The root side is a systemd timer that
// install-server.sh sets up (deploy/taskdesk-update.{service,timer,path}): every 5 minutes it runs
// scripts/update-server.sh --auto, which follows the update channel (stable, beta or edge) and restarts the service only
// when server code changed (bundled: while tasks work, at most one restart every 15 min).
//
// The two sides talk through files only:
// - requests, written here into <data>/update/ (the service's own folder): `now` (update at once; a path unit starts
//   the update service when it appears), `channel` (stable | beta | edge), `auto` (on | off). The root script reads them as
//   plain words, checks them against these lists, and deletes them.
// - the state, written by the root script into /var/lib/taskdesk-update/status.json (root-owned, readable here): what
//   runs, the channel, whether auto-updates are on, the last check and its result.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, listTasks } from './store.ts';

export const STATUS_FILE = process.env.TASKDESK_UPDATE_STATUS ?? '/var/lib/taskdesk-update/status.json';
export const REQUEST_DIR = path.join(DATA_DIR, 'update');

/** Update channels (scripts/update-channel.sh): stable = releases vX.Y.Z, beta = vX.Y.Z-beta.N and releases, edge = every merge. */
export type Channel = 'stable' | 'beta' | 'edge';
export const CHANNELS: readonly Channel[] = ['stable', 'beta', 'edge'];

/** The channel a word names; `trunk` is the old name of edge (channel files and status from before the rename). */
export function channelOf(v: unknown): Channel | undefined {
  if (v === 'trunk') return 'edge';
  return CHANNELS.includes(v as Channel) ? (v as Channel) : undefined;
}
export type UpdateState = 'current' | 'updated' | 'waiting' | 'updating' | 'failed' | 'off';
export type ServerUpdate = {
  /** The timer is set up on this server (install-server.sh has run since it existed). */
  installed: boolean;
  running?: string; // the commit that runs (short)
  channel?: Channel;
  auto?: boolean;
  state?: UpdateState;
  message?: string;
  /** Last check, ms. */
  checkedAt?: number;
  /** Last time a new version went live, ms. */
  updatedAt?: number;
  /** While it waits: the tasks that work, and when it updates anyway (ms). */
  working?: number;
  waitUntil?: number;
  /** An update the person asked for waits to be picked up (the `now` file is still there). */
  pending?: boolean;
};

const STATES: UpdateState[] = ['current', 'updated', 'waiting', 'updating', 'failed', 'off'];

/** The status file as the root script writes it; anything odd in it is left out, never trusted as is. */
export function parseStatus(text: string | null): ServerUpdate {
  if (text === null) return { installed: false };
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { installed: true };
  }
  const str = (v: unknown, max = 400) => (typeof v === 'string' && v ? v.slice(0, max) : undefined);
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v * (v < 1e12 ? 1000 : 1) : undefined);
  const out: ServerUpdate = { installed: true };
  const running = str(raw.running, 40);
  if (running && /^[0-9a-f]{7,40}$/.test(running)) out.running = running.slice(0, 12);
  const channel = channelOf(raw.channel);
  if (channel) out.channel = channel;
  if (typeof raw.auto === 'boolean') out.auto = raw.auto;
  if (STATES.includes(raw.state as UpdateState)) out.state = raw.state as UpdateState;
  const message = str(raw.message);
  if (message) out.message = message;
  const checked = num(raw.checkedAt);
  if (checked) out.checkedAt = checked;
  const updated = num(raw.updatedAt);
  if (updated) out.updatedAt = updated;
  if (out.state === 'waiting') {
    if (typeof raw.working === 'number' && Number.isInteger(raw.working) && raw.working >= 0 && raw.working < 100_000) out.working = raw.working;
    const until = num(raw.waitUntil);
    if (until) out.waitUntil = until;
  }
  return out;
}

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

export function serverUpdate(): ServerUpdate {
  const s = parseStatus(readText(STATUS_FILE));
  // The timer's file describes the last update attempt. The number of running chats changes in between attempts.
  if (s.state === 'waiting') {
    s.working = listTasks().filter((t) => t.status === 'working').length;
    delete s.message; // includes the old count; clients already explain the wait and its deadline
  }
  if (fs.existsSync(path.join(REQUEST_DIR, 'now'))) s.pending = true;
  return s;
}

export type UpdateRequest = { now?: boolean; channel?: Channel; auto?: boolean };

/** Checks a request body; returns the request or an error text. */
export function readRequest(body: Record<string, unknown>): UpdateRequest | string {
  const r: UpdateRequest = {};
  if (body.now !== undefined) {
    if (body.now !== true) return 'now must be true';
    r.now = true;
  }
  if (body.channel !== undefined) {
    const channel = channelOf(body.channel);
    if (!channel) return 'channel must be stable, beta or edge';
    r.channel = channel;
  }
  if (body.auto !== undefined) {
    if (typeof body.auto !== 'boolean') return 'auto must be true or false';
    r.auto = body.auto;
  }
  if (!Object.keys(r).length) return 'Nothing to do: send now, channel or auto.';
  return r;
}

/**
 * Leaves the request for the root side. A changed channel or switch is picked up by the next run, so it also asks
 * for a run now (the timer would come within 5 minutes anyway).
 */
export function requestUpdate(r: UpdateRequest, dir = REQUEST_DIR): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o750 });
  const put = (name: string, value: string) => {
    const tmp = path.join(dir, `.${name}.${process.pid}.tmp`);
    fs.writeFileSync(tmp, `${value}\n`, { mode: 0o640 });
    fs.renameSync(tmp, path.join(dir, name));
  };
  if (r.channel) put('channel', r.channel);
  if (r.auto !== undefined) put('auto', r.auto ? 'on' : 'off');
  // Last: the path unit starts the run as soon as `now` appears, and the run reads the other two first.
  put('now', r.now ? 'now' : 'settings');
}

// The computer's own channel (Mac mode): update-mac.sh reads ~/.taskdesk/update-channel, which is <data>/update-channel
// of the service there (a test instance with its own TASKDESK_DATA keeps its own file and never switches the real one).
// The service runs as the person, so it writes the file itself; the update job follows it from its next run.
export const COMPUTER_CHANNEL_FILE = process.env.TASKDESK_UPDATE_CHANNEL_FILE ?? path.join(DATA_DIR, 'update-channel');

/** The channel of this computer's install, or undefined when it has none (a checkout run by hand, not the update copy). */
export function computerChannel(file = COMPUTER_CHANNEL_FILE): Channel | undefined {
  const text = readText(file);
  return text === null ? undefined : channelOf(text.trim());
}

export function setComputerChannel(channel: Channel, file = COMPUTER_CHANNEL_FILE): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${channel}\n`);
  fs.renameSync(tmp, file);
}
