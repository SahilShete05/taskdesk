// File previews: Taskdesk serves a task's files itself (HTML, SVG, PDF, images, Markdown, text, a folder's index.html)
// for the preview next to the chat, so an agent needs no port, no dev server and no tunnel to show a page it wrote.
//
// `ui` open_artifact with `path` makes a token for the file's folder (or the folder itself) and opens
// /preview/<token>/<file>. The token is the only key: 128 random bits, kept in <data>/previews.json, one per task and
// folder. Everything under the folder is served, except hidden files and files that look like secrets.
//
// The pages run in a sandbox: HTML and SVG come with `Content-Security-Policy: sandbox …` without allow-same-origin,
// so their scripts run in an opaque origin and cannot reach Taskdesk's API, cookies or storage, though they are
// served from Taskdesk's own address. A small script goes in first (`shimOf`): it gives the page a localStorage in
// memory (the sandbox has none, and many apps stop without it), tells the pane the page's title and address, and runs
// the element picker when the pane asks (web/picker.ts, the same function the desktop app runs in its webview).
// Markdown and plain text are turned into a page here, with no scripts at all. PDF, Word, Excel, PowerPoint and CSV
// files open as a page too (docview.ts).
//
// Multiplayer: a task's files are its owner's. A file is served only when that person's Linux user owns it, so a
// token can never show another person's file (the service can read some through the people's shared groups). The
// whole folder is the owner's alone, like Files and Changes: a teammate who may read the task gets only the files the
// agent opened (`opened`), no listing and nothing next to them (`previewAccess`).

import crypto from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { Marked } from 'marked';
import { headingCss } from '../shared/contracts/headings.gen.ts';
import { pickInPage } from '../web/picker.ts';
import { quietInPage } from '../web/quiet.ts';
import { DOC_KINDS, LIB_SEGMENT, MAX_DOC, docxPage, documentPage, libFile, pdfPage } from './docview.ts';
import { can, personHome } from './authz.ts';
import type { Ctx } from './ctx.ts';
import { getPerson, isMultiplayer } from './people.ts';
import { DATA_DIR, getEvents, getTask } from './store.ts';
import { WIDGET_CSP, widgetDoc, type WidgetTheme } from '../web/widget.ts';

export const LOCAL_BROWSER_PREFIX = '/local-browser/';
export const LEGACY_PREVIEW_PREFIX = '/preview/';
export const isLocalBrowserPath = (p: string) => p.startsWith(LOCAL_BROWSER_PREFIX) || p.startsWith(LEGACY_PREVIEW_PREFIX);
const FILE = () => path.join(DATA_DIR, 'local-browser.json');
const LEGACY_FILE = () => path.join(DATA_DIR, 'previews.json');

/** The file or folder an open_local_browser call names: `path`, a `file://` url, or a bare absolute path given as the url
 *  ("/home/me/x.html"; agents often pass that). An address of Taskdesk's own (`/local-browser/…` or legacy `/preview/…`), `//host` or a web url is no file. */
export function fileTarget(url?: string, p?: string): string | undefined {
  if (p) return p;
  if (!url) return undefined;
  if (url.startsWith('file://')) return url;
  if (url.startsWith('/') && !url.startsWith('//') && !isLocalBrowserPath(url)) return url;
  return undefined;
}

/** `widget`: the root is not a folder but the task's `widget` pages (chat events); its files are `<event id>.widget.html`.
 *  `opened`: the paths under the root the agent opened (`''` the root itself), all a teammate may see of it. */
export type LocalBrowserRoot = { token: string; task: string; owner?: string; root: string; at: number; widget?: true; opened?: string[] };

/** What the asker may see of a root: everything (the task's owner, or single-user), only the opened files (a teammate
 *  who may read the task; the folder's other files are the owner's, like Files), or nothing. */
export type LocalBrowserAccess = boolean | 'opened';
export function localBrowserAccess(ctx: Ctx, root: LocalBrowserRoot): LocalBrowserAccess {
  const t = getTask(root.task);
  if (!t || !can(ctx, t, 'read')) return false;
  return can(ctx, t, 'terminal') ? true : 'opened';
}

const MIME: Record<string, string> = {
  '.html': 'text/html', '.htm': 'text/html', '.svg': 'image/svg+xml', '.xml': 'application/xml', '.xhtml': 'application/xhtml+xml',
  '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.map': 'application/json',
  '.wasm': 'application/wasm', '.pdf': 'application/pdf', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.txt': 'text/plain', '.csv': 'text/csv', '.log': 'text/plain',
};
/** Shown as a page of their own (Markdown rendered, the rest as text). */
const MARKDOWN = new Set(['.md', '.markdown', '.mdx']);
const TEXT = new Set(['.txt', '.log', '.csv', '.tsv', '.diff', '.patch', '.yaml', '.yml', '.toml', '.ts', '.tsx', '.jsx', '.py', '.go', '.rs', '.rb', '.sh', '.swift', '.kt', '.java', '.c', '.h', '.cpp', '.sql']);
/** Pages that can run scripts: served in the sandbox, with the shim. */
const ACTIVE = new Set(['text/html', 'image/svg+xml', 'application/xml', 'application/xhtml+xml']);

/** A file that is never served, wherever it is: hidden files and folders, keys, env files, credentials. */
export function secretName(rel: string): boolean {
  return rel.split('/').some(
    (seg) =>
      seg.startsWith('.') ||
      /^(id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|.*\.(pem|key|p12|pfx|keystore|jks|kdbx|keychain(-db)?|sqlite3?|db|gpg|asc|ovpn|tfstate|tfvars|tfstate\.backup|htpasswd|netrc)|credentials.*|secrets?(\..*)?|.*\.env|env\.local|service[-_]?account.*\.json|wp-config\.php|kubeconfig|node_modules)$/i.test(seg),
  );
}

/** Folders too wide to share as a root: /, a home, the data folder. Their files are shown from their own folder. */
export function tooWide(dir: string, homes: string[]): boolean {
  const d = path.resolve(dir);
  return d === path.parse(d).root || homes.some((h) => path.resolve(h) === d) || d === path.resolve(DATA_DIR) || d.startsWith(path.resolve(DATA_DIR) + path.sep);
}

let cache: LocalBrowserRoot[] | null = null;
function load(): LocalBrowserRoot[] {
  if (cache) return cache;
  for (const p of [FILE(), LEGACY_FILE()]) {
    try {
      const raw = JSON.parse(fs.readFileSync(p, 'utf8')) as unknown;
      cache = Array.isArray(raw) ? (raw as LocalBrowserRoot[]).filter((r) => r && typeof r.token === 'string' && typeof r.root === 'string') : [];
      return cache;
    } catch {
      // try next
    }
  }
  cache = [];
  return cache;
}
function save(list: LocalBrowserRoot[]) {
  cache = list;
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  const tmp = `${FILE()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list), { mode: 0o600 });
  fs.renameSync(tmp, FILE());
}
/** Tests: forget the cached list (another data folder). */
export function resetLocalBrowser() {
  cache = null;
}

const MAX_ROOTS = 500;
const MAX_OPENED = 100;

/**
 * The local browser address of a file or folder for a task: `/local-browser/<token>/<path>`. A file's folder becomes the root,
 * so its pictures, styles and scripts load too; a folder opens its index.html (or a list of its files).
 * Throws with a sentence for the agent when the path cannot be shown.
 */
export function localBrowserUrlFor(task: { id: string; owner?: string; cwd: string; home?: string }, file: string, homes: string[] = []): string {
  // `~/…` is the task owner's home, as in a shell (not a folder named `~` in the task's folder).
  const local = file.replace(/^file:\/\//, '');
  const abs = path.resolve(task.cwd || '/', task.home ? local.replace(/^~(?=\/|$)/, task.home) : local);
  let real: string;
  try {
    real = fs.realpathSync(abs);
  } catch {
    throw new Error(`${abs} does not exist.`);
  }
  const st = fs.statSync(real);
  // Multiplayer: only the owner's own files; the same answer as for a missing one (no probing of other homes).
  if (!ownedByOwner(st, { owner: task.owner })) throw new Error(`${abs} does not exist.`);
  let root = st.isDirectory() ? real : path.dirname(real);
  let entry = st.isDirectory() ? '' : path.basename(real);
  if (tooWide(root, homes)) {
    if (st.isDirectory()) throw new Error(`${real} is too wide to share as a whole; open a file in it, or a folder below it.`);
    // A single file right in a home or /: shown alone, from a root of its own name (nothing else of the folder).
    root = real;
    entry = path.basename(real);
  }
  const rel = entry;
  if (rel && secretName(rel)) throw new Error(`${path.basename(real)} looks like a hidden or secret file; it is not shown in the local browser.`);
  const list = load();
  let hit = list.find((r) => r.task === task.id && r.root === root);
  if (!hit) {
    hit = { token: crypto.randomBytes(16).toString('base64url'), task: task.id, ...(task.owner ? { owner: task.owner } : {}), root, at: Date.now() };
    list.push(hit);
  } else hit.at = Date.now();
  const tail = root === real && !st.isDirectory() ? '' : rel.split('/').map(encodeURIComponent).join('/');
  const opened = root === real && !st.isDirectory() ? '' : rel;
  hit.opened = [opened, ...(hit.opened ?? []).filter((o) => o !== opened)].slice(0, MAX_OPENED);
  save(list.sort((a, b) => b.at - a.at).slice(0, MAX_ROOTS));
  return `${LOCAL_BROWSER_PREFIX}${hit.token}/${tail}`;
}

/** The local browser address of one `widget` page of a task (a chat event of act `widget`): `/local-browser/<token>/<id>.widget.html`,
 *  one token per task, so the page shows in the side panel and the local browser's page list like a file the agent opened. */
export function widgetLocalBrowserUrl(task: { id: string; owner?: string }, eventId: string): string {
  const list = load();
  const root = `widget:${task.id}`;
  let hit = list.find((r) => r.task === task.id && r.widget && r.root === root);
  if (!hit) {
    hit = { token: crypto.randomBytes(16).toString('base64url'), task: task.id, ...(task.owner ? { owner: task.owner } : {}), root, at: Date.now(), widget: true };
    list.push(hit);
  } else hit.at = Date.now();
  save(list.sort((a, b) => b.at - a.at).slice(0, MAX_ROOTS));
  return `${LOCAL_BROWSER_PREFIX}${hit.token}/${encodeURIComponent(eventId)}.widget.html`;
}

/** A widget page has no app around it to read colors from: the light theme's values (web/Widget.tsx `theme`). */
const WIDGET_THEME: WidgetTheme = { ink: '#1c1917', muted: '#5c554f', line: '#e7e4de', surface: '#fff', soft: '#f4f3ef', accent: '#4a5f7a', add: '#15803d', del: '#b42318', font: '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, system-ui, sans-serif', dark: false };

/** The page of a widget root's `<event id>.html`: the widget's own document (its CSP blocks every request) with the
 *  local browser's shim (title, picker). Null when the event is not a widget of that task (or is rewound). */
export function widgetPage(root: LocalBrowserRoot, rel: string): string | null {
  const m = /^([\w-]{1,64})\.widget\.html$/.exec(rel);
  if (!root.widget || !m) return null;
  const ev = getEvents(root.task).find((e) => e.id === m[1]) as { kind: string; act?: string; html?: string } | undefined;
  if (!ev || ev.kind !== 'activity' || ev.act !== 'widget' || typeof ev.html !== 'string') return null;
  return withShim(widgetDoc(ev.html, m[1], WIDGET_THEME), shimOf());
}

/** Drops the tokens of tasks that are gone (deleted). */
export function forgetLocalBrowser(taskId: string) {
  const list = load();
  const rest = list.filter((r) => r.task !== taskId);
  if (rest.length !== list.length) save(rest);
}

export type Resolved =
  /** `fd`: the file opened once, checked as opened; read only through it (the caller closes it). */
  | { kind: 'file'; file: string; fd: number; size: number; root: LocalBrowserRoot; rel: string }
  | { kind: 'dir'; dir: string; root: LocalBrowserRoot; rel: string }
  | { kind: 'missing' };

/** The file a /local-browser/ (or legacy /preview/) address names, after every check, or missing (one answer for all refusals: 404). */
export function resolveLocalBrowser(pathname: string): Resolved {
  const m = /^\/(?:local-browser|preview)\/([\w-]{16,40})(?:\/(.*))?$/.exec(pathname);
  if (!m) return { kind: 'missing' };
  const root = load().find((r) => r.token === m[1]);
  // A widget root has no folder behind it (serveLocalBrowser answers its pages itself).
  if (!root || root.widget) return { kind: 'missing' };
  let rel: string;
  try {
    rel = decodeURIComponent(m[2] ?? '');
  } catch {
    return { kind: 'missing' };
  }
  if (rel.includes('\0') || rel.split('/').includes('..') || secretName(rel)) return { kind: 'missing' };
  let realRoot: string;
  let file: string;
  try {
    realRoot = fs.realpathSync(root.root);
    file = fs.realpathSync(path.join(realRoot, rel));
  } catch {
    return { kind: 'missing' };
  }
  if (!inside(realRoot, file)) return { kind: 'missing' };
  let fd: number;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  } catch {
    return { kind: 'missing' };
  }
  // Check what was opened, not what the name points to by now (a folder on the way may have been swapped for a link
  // since the realpath): its owner and type from the open file, and on Linux its real place from /proc.
  let keep = false;
  try {
    const st = fs.fstatSync(fd);
    if (!ownedByOwner(st, root)) return { kind: 'missing' };
    const opened = process.platform === 'linux' ? fs.readlinkSync(`/proc/self/fd/${fd}`) : file;
    if (!inside(realRoot, opened)) return { kind: 'missing' };
    if (st.isDirectory()) return { kind: 'dir', dir: opened, root, rel };
    if (!st.isFile()) return { kind: 'missing' };
    keep = true;
    return { kind: 'file', file: opened, fd, size: st.size, root, rel };
  } catch {
    return { kind: 'missing' };
  } finally {
    if (!keep) fs.closeSync(fd);
  }
}

/** Whether `file` is the root or below it, and no part of it below the root (or the root's own name, when the root is
 *  a single file) looks like a secret. */
function inside(realRoot: string, file: string): boolean {
  if (file !== realRoot && !file.startsWith(realRoot + path.sep)) return false;
  const rel = file === realRoot ? path.basename(file) : path.relative(realRoot, file).split(path.sep).join('/');
  return !secretName(rel);
}

/** Multiplayer: only files of the task's owner (their home's owner). Elsewhere every file the service can read. */
function ownedByOwner(st: fs.Stats, root: { owner?: string }): boolean {
  if (!isMultiplayer()) return true;
  const p = root.owner ? getPerson(root.owner) : undefined;
  if (!p) return false;
  try {
    return fs.statSync(personHome(p)).uid === st.uid;
  } catch {
    return false;
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * The first script of every served page: storage in memory (the sandbox has none), the page's title and address
 * for the pane, the element picker on the pane's request, and quiet while the pane is hidden (web/quiet.ts: its
 * sound pauses). It talks only to its parent window. (Anyone who
 * frames the page needs its token; what it hears is the page's own title, address and the elements picked in it.)
 */
export function shimOf(): string {
  const pick = pickInPage.toString();
  const quiet = quietInPage.toString();
  return `<script>(function(){
function mem(){var d={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},setItem:function(k,v){d[k]=String(v)},removeItem:function(k){delete d[k]},clear:function(){d={}},key:function(i){return Object.keys(d)[i]||null},get length(){return Object.keys(d).length}}}
["localStorage","sessionStorage"].forEach(function(n){try{window[n].length}catch(e){try{Object.defineProperty(window,n,{value:mem(),configurable:true})}catch(_){}}});
try{document.cookie}catch(e){try{Object.defineProperty(document,"cookie",{get:function(){return""},set:function(){},configurable:true})}catch(_){}}
if(window.parent===window)return;
var P=${pick};
var Q=${quiet};
function say(m){try{window.parent.postMessage(Object.assign({taskdesk:1},m),"*")}catch(e){}}
var last="";function info(){var k=document.title+"\\n"+location.href;if(k===last)return;last=k;say({kind:"page",title:document.title,url:location.href})}
addEventListener("DOMContentLoaded",info);addEventListener("load",function(){last="";info()});addEventListener("hashchange",info);
new MutationObserver(function(){info()}).observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributeFilter:["title"]});
addEventListener("message",function(e){
  if(e.source!==window.parent||!e.data||e.data.taskdesk!==1)return;
  var d=e.data;
  if(d.kind==="pick"){Promise.resolve(P(d.opts||{})).then(function(p){say({kind:"picked",id:d.id,pick:p})},function(){say({kind:"picked",id:d.id,pick:null})})}
  else if(d.kind==="stop"){try{P({stop:true})}catch(_){}}
  else if(d.kind==="focus"){try{window.focus()}catch(_){}}
  else if(d.kind==="quiet"){try{Q(!!d.on)}catch(_){}}
});
})();</script>`;
}

/** Puts the shim first into an HTML page (before the page's own scripts), whatever shape its head has. */
export function withShim(html: string, shim: string): string {
  // [^<>]: a page full of '<head' without a closing '>' stays linear (each try stops at the next '<').
  const m = /<head\b[^<>]*>/i.exec(html);
  if (m) return html.slice(0, m.index + m[0].length) + shim + html.slice(m.index + m[0].length);
  const h = /<html\b[^<>]*>/i.exec(html);
  if (h) return html.slice(0, h.index + h[0].length) + shim + html.slice(h.index + h[0].length);
  const d = /<!doctype\b[^<>]*>/i.exec(html);
  if (d) return html.slice(0, d.index + d[0].length) + shim + html.slice(d.index + d[0].length);
  return shim + html;
}

const PAGE_CSS = `body{font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;color:#1d1d1f;max-width:860px;margin:32px auto;padding:0 24px}
pre,code{font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}pre{background:#f5f5f7;padding:14px 16px;border-radius:8px;overflow:auto}
:not(pre)>code{background:#f2f2f4;padding:1px 5px;border-radius:4px}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:6px 10px}
a{color:#2f6feb}${headingCss()}blockquote{margin:0;padding-left:14px;border-left:3px solid #ddd;color:#555}
ul.files{list-style:none;padding:0}ul.files li{padding:4px 0;border-bottom:1px solid #eee}
@media (prefers-color-scheme:dark){body{background:#1c1c1e;color:#eee}pre,:not(pre)>code{background:#2c2c2e}td,th{border-color:#444}ul.files li{border-color:#333}}`;

function page(title: string, body: string, shim: string): string {
  return `<!doctype html><html><head><meta charset="utf-8">${shim}<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${PAGE_CSS}</style></head><body>${body}</body></html>`;
}

// Raw HTML in Markdown is shown as text: the page gets no markup (or scripts) the file did not mean as Markdown.
const md2html = new Marked({ gfm: true, renderer: { html: ({ text }: { text: string }) => esc(text) } });

/** A Markdown file as a page. Raw HTML in it is shown as text, so the page stays without scripts of its own. */
export function markdownPage(name: string, md: string, shim: string): string {
  const html = md2html.parse(md, { async: false }) as string;
  const title = /^#\s+(.+)$/m.exec(md)?.[1]?.trim() || name;
  return page(title, html, shim);
}

/** Video and sound files the pane shows in a player of its own (`mediaPage`). */
const MEDIA_KIND: Record<string, 'video' | 'audio'> = { '.mp4': 'video', '.webm': 'video', '.mov': 'video', '.mp3': 'audio', '.wav': 'audio', '.ogg': 'audio', '.m4a': 'audio' };

/** A video or sound file in a player: controls, no autoplay; the file itself comes from `?raw=1`. */
export function mediaPage(name: string, kind: 'video' | 'audio', shim: string): string {
  const src = `${encodeURIComponent(name)}?raw=1`;
  const player = kind === 'video' ? `<video controls playsinline preload="metadata" src="${esc(src)}" style="max-width:100%;max-height:80vh"></video>` : `<audio controls preload="metadata" src="${esc(src)}" style="width:100%"></audio>`;
  return page(name, `<h1>${esc(name)}</h1>${player}`, shim);
}

export function textPage(name: string, text: string, shim: string): string {
  return page(name, `<pre>${esc(text)}</pre>`, shim);
}

export function listPage(rel: string, names: { name: string; dir: boolean }[], shim: string): string {
  const items = names.map((n) => `<li><a href="${encodeURIComponent(n.name)}${n.dir ? '/' : ''}">${esc(n.name)}${n.dir ? '/' : ''}</a></li>`).join('');
  return page(rel || 'Files', `<h1>${esc(rel || 'Files')}</h1><ul class="files">${items || '<li>Empty</li>'}</ul>`, shim);
}

/** The sandbox of active pages; Markdown and text pages also get no scripts but the shim (by its hash would need
 *  the hash of each build, so the shim runs by `unsafe-inline` there and the page has no other script). */
const SANDBOX =
  "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-pointer-lock; " +
  // Its scripts may read the folder's files, but send nothing out: fetches, sockets and forms only to this address.
  // (Styles, fonts, pictures and scripts from a CDN still load, so mockups look right.)
  "connect-src 'self' data: blob:; form-action 'self'";

function headers(type: string, active: boolean): Record<string, string> {
  return {
    'content-type': /^text\/|json|xml|javascript/.test(type) ? `${type}; charset=utf-8` : type,
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-cache',
    'referrer-policy': 'no-referrer',
    // The sandboxed page has no origin of its own ("null"): its fetches of its own files are cross-origin.
    'access-control-allow-origin': '*',
    ...(active ? { 'content-security-policy': SANDBOX } : {}),
  };
}

const MAX_RENDER = 2 * 1024 * 1024;

function documentPageTooBig(name: string, shim: string): string {
  return page(name, `<p>${esc(name)} is too big to show here. <a href="?raw=1" download="${esc(name)}">Download</a></p>`, shim);
}

/** Answers a /local-browser/ (or legacy /preview/) request. The caller has checked the Host; `allow` says whether the asker may see the
 *  task's files (the web: whoever may read the task; the phone listener checks its own way). */
export function serveLocalBrowser(req: http.IncomingMessage, res: http.ServerResponse, url: URL, allow: (root: LocalBrowserRoot) => LocalBrowserAccess = () => true) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' }).end();
    return;
  }
  const notFound = () => res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' }).end('Not found');
  // The document viewers' own files (pdf.js, docx-preview), under the local browser's token so every client loads them its own way.
  const lib = /^\/(?:local-browser|preview)\/([\w-]{16,40})\/_taskdesk\/(.+)$/.exec(url.pathname);
  if (lib) {
    const root = load().find((x) => x.token === lib[1]);
    const file = root && allow(root) ? libFile(lib[2]!) : null;
    if (!file) return void notFound();
    const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    const body = fs.readFileSync(file);
    res.writeHead(200, { ...headers(type, false), 'cache-control': 'max-age=86400', 'content-length': String(body.length) });
    res.end(req.method === 'HEAD' ? undefined : body);
    return;
  }
  // A widget page (no file behind it): only scripts in the sandbox, and the widget's CSP, so it sends nothing out.
  const w = /^\/(?:local-browser|preview)\/([\w-]{16,40})\/(.*)$/.exec(url.pathname);
  const wroot = w ? load().find((x) => x.token === w[1] && x.widget) : undefined;
  if (wroot) {
    let rel = '';
    try {
      rel = decodeURIComponent(w![2] ?? '');
    } catch {
      // a bad address: not found
    }
    const html = allow(wroot) ? widgetPage(wroot, rel) : null;
    if (html === null) return void notFound();
    const buf = Buffer.from(html);
    res.writeHead(200, { ...headers('text/html', false), 'content-security-policy': `sandbox allow-scripts allow-modals allow-downloads; ${WIDGET_CSP}`, 'content-length': String(buf.length) });
    res.end(req.method === 'HEAD' ? undefined : buf);
    return;
  }
  let r = resolveLocalBrowser(url.pathname);
  const access = r.kind === 'missing' ? false : allow(r.root);
  // A teammate: only what the agent opened (a folder's index page, never its list), nothing next to it.
  if (r.kind !== 'missing' && (!access || (access === 'opened' && !(r.root.opened ?? []).includes(r.rel.replace(/\/$/, ''))))) {
    if (r.kind === 'file') fs.closeSync(r.fd);
    r = { kind: 'missing' };
  }
  if (r.kind === 'missing') return void notFound();
  const shim = shimOf();
  const send = (type: string, body: string) => {
    const buf = Buffer.from(body);
    res.writeHead(200, { ...headers(type, true), 'content-length': String(buf.length) });
    res.end(req.method === 'HEAD' ? undefined : buf);
  };
  if (r.kind === 'dir') {
    // A folder without a slash: its files' relative links need one.
    if (!url.pathname.endsWith('/')) {
      res.writeHead(301, { location: `${url.pathname}/${url.search}` }).end();
      return;
    }
    // Its index page goes through every check of a file of its own.
    for (const n of ['index.html', 'index.htm']) {
      const index = resolveLocalBrowser(url.pathname + n);
      if (index.kind === 'file') return sendFile(req, res, index, shim);
    }
    if (access === 'opened') return void notFound();
    let names: { name: string; dir: boolean }[] = [];
    try {
      names = fs
        .readdirSync(r.dir, { withFileTypes: true })
        .filter((d) => !secretName(d.name))
        .map((d) => ({ name: d.name, dir: d.isDirectory() }))
        .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
    } catch {
      // unreadable: an empty list
    }
    return send('text/html', listPage(r.rel.replace(/\/$/, ''), names, shim));
  }
  const ext = path.extname(r.file).toLowerCase();
  const dest = req.headers['sec-fetch-dest'];
  // Documents as a page when opened as a page; ?raw=1 (Download, the PDF viewer's own fetch) gets the file itself.
  const doc = DOC_KINDS[ext];
  if (doc && url.searchParams.get('raw') !== '1' && (!dest || dest === 'iframe' || dest === 'document')) {
    const name = path.basename(r.file);
    const token = r.root.token;
    if (doc === 'pdf' || doc === 'docx') {
      fs.closeSync(r.fd);
      // Below the address it was asked at: the phone apps up to 0.5.0 load nothing outside /preview/.
      const lib = `${url.pathname.startsWith(LEGACY_PREVIEW_PREFIX) ? LEGACY_PREVIEW_PREFIX : LOCAL_BROWSER_PREFIX}${token}/${LIB_SEGMENT}`;
      return send('text/html', doc === 'pdf' ? pdfPage(name, lib, shim, r.size) : docxPage(name, lib, shim, r.size));
    }
    if (r.size > MAX_DOC) {
      fs.closeSync(r.fd);
      return send('text/html', documentPageTooBig(name, shim));
    }
    let buf: Buffer;
    try {
      buf = fs.readFileSync(r.fd);
    } finally {
      fs.closeSync(r.fd);
    }
    documentPage(doc, name, buf, shim).then(
      (html) => send('text/html', html),
      () => notFound(),
    );
    return;
  }
  // A video or a sound as a page with a player that does not start by itself (the browser's own media page plays at
  // once, also in a hidden pane after a restart) and has the shim, so a hidden pane can pause it.
  const media = MEDIA_KIND[ext];
  if (media && url.searchParams.get('raw') !== '1' && (!dest || dest === 'iframe' || dest === 'document')) {
    fs.closeSync(r.fd);
    return send('text/html', mediaPage(path.basename(r.file), media, shim));
  }
  // Code and text as a readable page when opened as a page; ?raw=1 and a page's own fetch get the file itself.
  if (url.searchParams.get('raw') !== '1' && (MARKDOWN.has(ext) || TEXT.has(ext)) && r.size <= MAX_RENDER && (!dest || dest === 'iframe' || dest === 'document')) {
    let text: string;
    try {
      text = fs.readFileSync(r.fd, 'utf8');
    } finally {
      fs.closeSync(r.fd);
    }
    return send('text/html', MARKDOWN.has(ext) ? markdownPage(path.basename(r.file), text, shim) : textPage(path.basename(r.file), text, shim));
  }
  return sendFile(req, res, r, shim);
}

/** Sends an opened file (and closes it). */
function sendFile(req: http.IncomingMessage, res: http.ServerResponse, f: { file: string; fd: number; size: number }, shim: string) {
  const ext = path.extname(f.file).toLowerCase();
  const type = MIME[ext] ?? (TEXT.has(ext) || MARKDOWN.has(ext) ? 'text/plain' : 'application/octet-stream');
  const active = ACTIVE.has(type);
  const size = f.size;
  const stream = (start: number, end: number) => {
    if (req.method === 'HEAD' || size === 0) {
      fs.closeSync(f.fd);
      return void res.end();
    }
    pipeline(fs.createReadStream('', { fd: f.fd, start, end, autoClose: true }), res, () => {});
  };
  if (type === 'text/html' && size <= MAX_RENDER) {
    let html: string;
    try {
      html = fs.readFileSync(f.fd, 'utf8');
    } finally {
      fs.closeSync(f.fd);
    }
    const body = Buffer.from(withShim(html, shim));
    res.writeHead(200, { ...headers(type, true), 'content-length': String(body.length) });
    res.end(req.method === 'HEAD' ? undefined : body);
    return;
  }
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      fs.closeSync(f.fd);
      res.writeHead(416, { 'content-range': `bytes */${size}` }).end();
      return;
    }
    res.writeHead(206, { ...headers(type, active), 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) });
    return stream(start, end);
  }
  res.writeHead(200, { ...headers(type, active), 'accept-ranges': 'bytes', 'content-length': String(size) });
  stream(0, Math.max(0, size - 1));
}
