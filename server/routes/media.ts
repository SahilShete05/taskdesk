// Files: uploads (dropped or pasted into a message) and the agents' videos and images shown in the chat.
import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { LOCAL_CTX, type Ctx } from '../ctx.ts';
import { openSafe, type Opened } from '../safefile.ts';
import { safeFileName } from '../filenames.ts';
import type { Router } from './router.ts';
import { allowedHost, json, route } from './router.ts';
import { DATA_DIR, eventPatches, getTask, listTasks, rawEvents, type ChatEvent } from '../store.ts';
import { can, personHome } from '../authz.ts';
import { getPerson, isMultiplayer, listPeople } from '../people.ts';
import { voiceAudio, voiceOf, voiceTask } from '../voice.ts';
import type { CardQuestion } from '../cardqa.ts';

const UPLOAD_LIMIT = 50 * 1024 * 1024;

/** Writes `buf` as `dir/name`, or `dir/2-name`, `dir/3-name`... when that name is taken: two files of one name that
 *  arrive in the same millisecond (two attachments of one email, two pasted screenshots) must not overwrite each other. */
export function writeUnique(dir: string, name: string, buf: Buffer): string {
  for (let n = 1; ; n++) {
    const file = path.join(dir, n === 1 ? name : `${n}-${name}`);
    try {
      fs.writeFileSync(file, buf, { flag: 'wx' });
      return file;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
}

/** Saves a dropped or pasted file under ~/.taskdesk/uploads/<day>/ so the agent can read it by path. */
async function saveUpload(req: http.IncomingMessage, name: string, person: string | null): Promise<{ path: string; name: string; size: number }> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > UPLOAD_LIMIT) throw new Error('The file is larger than 50 MB.');
    chunks.push(chunk as Buffer);
  }
  const safe = safeFileName(name, 'file');
  // Several people: each one's uploads in a folder of their own, so /media knows whose a file is (sendMedia).
  const dir = path.join(uploadsDir(person), new Date().toISOString().slice(0, 10));
  fs.mkdirSync(dir, { recursive: true });
  const file = writeUnique(dir, `${Date.now().toString(36)}-${safe}`, Buffer.concat(chunks));
  return { path: file, name: safe, size };
}

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[1] === 'upload' && method === 'POST') {
      try {
        return json(res, 200, await saveUpload(req, url.searchParams.get('name') ?? 'file', ctx.person));
      } catch (e) {
        return json(res, 413, { error: (e as Error).message });
      }
    }
    return false;
  });
}

/** The uploads folder name of a person (multiplayer), or null (single-user, or a name that is no safe folder name). */
const uploadOwner = (person: string | null): string | null => (isMultiplayer() && person && /^[\w-]+$/.test(person) ? person : null);

/** Where a person's files go (uploads, files from the messengers): their own folder on a shared server, so /media
 *  knows whose a file is (mayView); single-user: <data>/uploads. */
export const uploadsDir = (person: string | null): string => (uploadOwner(person) ? path.join(DATA_DIR, 'uploads', 'people', uploadOwner(person)!) : path.join(DATA_DIR, 'uploads'));

const MEDIA_MIME: Record<string, string> = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
/** The file types a card shows and a messenger sends. */
export const MEDIA_TYPES = Object.keys(MEDIA_MIME);
/** Where an agent puts card media in its home: the folders the `media` field of its tools names (tools.ts). */
export const homeMediaRoots = (home: string) => [path.join(home, 'ui-walkthroughs'), path.join(home, '.taskdesk', 'uploads')];

/** Multiplayer: the agents run as each person's own user, so their videos and images are in that person's home. Both
 *  people see all tasks, so the media of both play for both. */
const mediaRoots = () => [
  path.join(os.homedir(), 'ui-walkthroughs'),
  path.join(DATA_DIR, 'uploads'),
  ...(isMultiplayer() ? listPeople().flatMap((p) => homeMediaRoots(personHome(p))) : []),
];

/** The real paths of media folders. A folder that is itself a symlink counts as none: a person controls their home and
 *  could point ~/ui-walkthroughs at / or at another person's uploads. Its parent (the home, the data folder) is
 *  resolved, so a /home that is a link (/var/home) still works. */
function realRoots(roots: string[]): string[] {
  const out: string[] = [];
  for (const r of roots) {
    try {
      if (fs.lstatSync(r).isSymbolicLink()) continue;
      out.push(path.join(fs.realpathSync(path.dirname(r)), path.basename(r)));
    } catch {
      /* not there */
    }
  }
  return out;
}

/** Whether a card can show this file: a media file (by its extension) in one of mediaRoots() that the service can read.
 *  Same check as sendMedia. */
export function mediaServable(f: string): boolean {
  return !mediaProblem(f);
}

/** Why a card cannot show this file: `unreadable` when it is a media file in place but the service may not read it (a
 *  copy that kept mode 600 on a shared server), `invalid` for every other reason, null when it can. */
export function mediaProblem(f: string): 'invalid' | 'unreadable' | null {
  try {
    const file = fs.realpathSync(path.resolve(f));
    const roots = realRoots(mediaRoots());
    if (!MEDIA_MIME[path.extname(file).toLowerCase()] || !roots.some((r) => file.startsWith(r + path.sep)) || !fs.statSync(file).isFile()) return 'invalid';
    try {
      fs.accessSync(file, fs.constants.R_OK);
    } catch {
      return 'unreadable';
    }
    return null;
  } catch {
    return 'invalid';
  }
}

/** Plays videos and images from the agents (UI walkthroughs) inline in the chat. Only from mediaRoots(), only media files.
 *  The caller resolved the person (index.ts refuses unknown people before this). */
export function serveMedia(ctx: Ctx, req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
  // <video>/<img> cannot send the x-taskdesk header; Sec-Fetch-Site stops other websites from embedding the files.
  const site = req.headers['sec-fetch-site'];
  if (!allowedHost(req) || (site && site !== 'same-origin' && site !== 'none')) {
    res.writeHead(403);
    res.end();
    return;
  }
  sendMedia(req, res, url, ctx);
}

/** Sends one media file (with ranges for video). The caller has checked who asks. The file is opened once and every
 *  check runs on what was opened (`openMedia`), so a file swapped for a link after a check cannot go out instead. */
export function sendMedia(req: http.IncomingMessage, res: http.ServerResponse, url: URL, ctx: Ctx) {
  // `?voice=<id>`: a voice message's recording, to play it in the chat (voice.ts).
  const voiceId = url.searchParams.has('voice') ? (url.searchParams.get('voice') ?? '') : null;
  const voice = voiceId !== null ? voiceAudio(voiceId) : undefined;
  const opened =
    voiceId !== null
      ? voice && mayView(ctx, { voice: voiceId })
        ? openSafe(voice)
        : null
      : openMedia(url.searchParams.get('path') ?? '', ctx);
  if (!opened) {
    res.writeHead(404);
    res.end();
    return;
  }
  const type = voiceId !== null ? 'audio/wav' : MEDIA_MIME[path.extname(opened.real).toLowerCase()];
  const { fd, size } = opened;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      fs.closeSync(fd);
      res.writeHead(416, { 'content-range': `bytes */${size}` });
      res.end();
      return;
    }
    res.writeHead(206, { 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
    // pipeline: a read error (the file went away) ends the response instead of an unhandled 'error' event.
    pipeline(fs.createReadStream('', { fd, start, end }), res, () => {});
    return;
  }
  res.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': size });
  pipeline(fs.createReadStream('', { fd }), res, () => {});
}

/** The largest file a messenger sends (the services' own limits are lower). */
export const MEDIA_MAX = 100_000_000;

/** A media file opened for `ctx` the safe way (safefile.ts): a media file by its extension, really in one of the media
 *  folders, a regular file, and one this person may see (`mayView`, on the opened file's real path). Null otherwise.
 *  Close its fd when done. */
export function openMedia(f: string, ctx: Ctx, maxBytes?: number): Opened | null {
  if (!f) return null;
  const o = openSafe(path.resolve(f), { roots: realRoots(mediaRoots()), ...(maxBytes !== undefined ? { maxBytes } : {}) });
  if (!o) return null;
  if (MEDIA_MIME[path.extname(o.real).toLowerCase()] && mayView(ctx, { file: o.real })) return o;
  fs.closeSync(o.fd);
  return null;
}

const openMediaFor = (person: string | null, f: string, maxBytes?: number) => openMedia(f, person === null ? LOCAL_CTX : { person, actor: { kind: 'person', person } }, maxBytes);

/** Whether `readMediaFor` gives this file. */
export function mediaReadableFor(person: string | null, f: string, maxBytes?: number): boolean {
  const o = openMediaFor(person, f, maxBytes);
  if (o) fs.closeSync(o.fd);
  return !!o;
}

/** The bytes of a media file a messenger sends to `person` (their chat's card media), read once (`openMedia`): only
 *  their own files or what a task they may read shows. Null when it may not go out. */
export function readMediaFor(person: string | null, f: string, maxBytes?: number): Buffer<ArrayBuffer> | null {
  const o = openMediaFor(person, f, maxBytes);
  if (!o) return null;
  try {
    return fs.readFileSync(o.fd);
  } catch {
    return null;
  } finally {
    fs.closeSync(o.fd);
  }
}

/** Events from before files had an owner (uploads/<day>, files of the messengers): such a file is shown to whoever
 *  may read a task that named it before this time. A file without an owner named later shows to nobody but admins of
 *  single-user servers (everyone there). */
const OWNERLESS_UNTIL = Date.parse('2026-12-07T21:00:00Z');

/** Whose a file is (its real path), on a shared server: a person's home media folders and uploads folder, a task's
 *  files copied from another place (uploads/places/<task>: the task's owner). undefined: nobody's (from before owners). */
export function fileOwner(file: string): string | undefined {
  const uploads = path.join(realRoots([path.join(DATA_DIR, 'uploads')])[0] ?? path.join(DATA_DIR, 'uploads'));
  const rel = path.relative(uploads, file).split(path.sep);
  if (!rel[0].startsWith('..') && rel.length > 2) {
    if (rel[0] === 'people' && getPerson(rel[1])) return rel[1];
    if (rel[0] === 'places') return getTask(rel[1])?.owner;
  }
  for (const p of listPeople()) if (realRoots(homeMediaRoots(personHome(p))).some((r) => file.startsWith(r + path.sep))) return p.id;
  return undefined;
}

type Mention = { by: string | null; at: number };
/** Per task: every media path its events name, with who named it and when. Built once, then only new events; again
 *  from the start after an event changed in place. */
const mentions = new Map<string, { n: number; patches: number; refs: Map<string, Mention[]> }>();
const MEDIA_EXT = /\.(?:png|jpe?g|gif|webp|mp4|webm|mov)(?!\w|\.\w)/gi;

/** Every non-overlapping `/….<ext>` span in a JSON-stringified text, in linear time (no regex backtracking on `/`). */
export function mediaSpans(s: string): string[] {
  const out: string[] = [];
  let floor = 0;
  for (const m of s.matchAll(MEDIA_EXT)) {
    const end = m.index + m[0].length;
    let firstSlash = -1;
    for (let i = m.index - 1; i >= floor; i--) {
      const ch = s.charCodeAt(i);
      if (ch === 34 || ch === 10 || ch === 92) break; // ", \n, \
      if (ch === 47) firstSlash = i; // /
    }
    if (firstSlash >= 0) out.push(s.slice(firstSlash, end));
    floor = end;
  }
  return out;
}

/** What of an event names files, whose it is and from when: a text with paths in it, or the paths themselves. */
type Said = { by: string | null; at: number } & ({ text: string } | { files: string[] });

/** The pictures of the agent's answers on a card. The answer sits in the card's event, so it has a time of its own;
 *  without one it counts as new, so it never unlocks a file without an owner. */
const answersOf = (qa: CardQuestion[] | undefined, by: string | null): Said[] =>
  (qa ?? []).map((q) => ({ by, at: q.aAt ?? Infinity, files: q.media ?? [] }));

/** What of an event counts as a mention, and whose: only what its author wrote. A person's message (its writer), the
 *  agent's text and its cards' text, media and links (the task's owner: their agent); of a decision stack and of the
 *  answers on a card only the media, what the card shows. Not a question on a card, the note on a decision, tool calls,
 *  to-dos, activity rows or anything else another person or another task can put into the event. */
function mentionsOf(ev: ChatEvent, owner: string | undefined): Said[] {
  const by = owner ?? null;
  const at = ev.at;
  switch (ev.kind) {
    case 'user':
      return ev.by === 'person' ? [{ by: ev.person ?? by, at, text: ev.text }] : [];
    case 'assistant':
      return [{ by, at, text: ev.text }];
    case 'ask':
      return [{ by, at, text: JSON.stringify([ev.question, ev.context ?? '', ev.media ?? [], ev.links.map((l) => l.url)]) }, ...answersOf(ev.qa, by)];
    case 'done':
      return [{ by, at, text: JSON.stringify([ev.summary, ev.media ?? [], ev.links.map((l) => l.url)]) }, ...answersOf(ev.qa, by)];
    case 'stack':
      return ev.cards.flatMap((c) => [{ by, at, files: c.media ?? [] }, ...answersOf(c.qa, by)]);
    default:
      return [];
  }
}

/** The paths a text may name. A match may start at an earlier "/" of the text ("I/O, see /a/b.png"): every "/" in it may
 *  start the path. */
function* pathsIn(text: string): Generator<string> {
  for (const span of mediaSpans(JSON.stringify(text))) for (let k = 0; k >= 0; k = span.indexOf('/', k + 1)) yield span.slice(k);
}

function indexOf(taskId: string): Map<string, Mention[]> {
  const evs = rawEvents(taskId);
  const owner = getTask(taskId)?.owner;
  const patches = eventPatches(taskId);
  let c = mentions.get(taskId);
  if (!c || c.patches !== patches || c.n > evs.length) c = { n: 0, patches, refs: new Map() };
  for (const said of evs.slice(c.n).flatMap((ev) => mentionsOf(ev, owner))) {
    for (const key of 'files' in said ? said.files : pathsIn(said.text)) {
      if (key.length > 4096) continue;
      // Also under its real path (a home reached through a link, "..") when the file is there: lookups use that.
      let real: string | undefined;
      try {
        real = fs.realpathSync(key);
      } catch {
        /* no such file */
      }
      for (const ref of real && real !== key ? [key, real] : [key]) {
        const list = c.refs.get(ref) ?? [];
        list.push({ by: said.by, at: said.at });
        c.refs.set(ref, list);
      }
    }
  }
  c.n = evs.length;
  mentions.set(taskId, c);
  return c.refs;
}

/** Several people (multiplayer): whether this person may see a media file (its real path) or a voice recording.
 *  Their own files, else what a task they may read shows, named there by the file's owner or the owner's agent (a
 *  teammate's upload in a Bot's thread, the owner's card media). A path someone else wrote into a task unlocks
 *  nothing. Single-user: everything in the media folders, as before. */
/** Multiplayer: whether the service may copy an upload a message names into a session's reach (the owner's home, their
 *  computer): only a file of one of the people who wrote the message or own the task. Anyone may name any path in a
 *  message, and the service can read every person's uploads, so without this a person could have another person's
 *  upload copied into their own task. Single-user: every file. */
export function uploadMayGo(file: string, writers: readonly (string | null | undefined)[]): boolean {
  if (!isMultiplayer()) return true;
  let real: string;
  try {
    real = fs.realpathSync(file);
  } catch {
    return false;
  }
  const owner = fileOwner(real);
  return !!owner && writers.includes(owner);
}

export function mayView(ctx: Ctx, what: { file: string } | { voice: string }): boolean {
  const person = ctx.person;
  if (person === null || !isMultiplayer()) return true;
  if ('voice' in what) {
    if (voiceOf(what.voice, person)) return true;
    const t = voiceTask(what.voice);
    const task = t ? getTask(t) : undefined;
    return !!task && can(ctx, task, 'read');
  }
  const owner = fileOwner(what.file);
  if (owner === person) return true;
  const ok = (refs: Map<string, Mention[]>) => (refs.get(what.file) ?? []).some((m) => (owner ? m.by === owner : m.at < OWNERLESS_UNTIL));
  return listTasks().some((t) => can(ctx, t, 'read') && ok(indexOf(t.id)));
}
