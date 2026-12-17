'use strict';
// Downloads of the app's windows (Export as Markdown with M, a widget's or the lightbox's download, a file of the
// server browser, the Chrome extension zip): saved straight into the computer's Downloads folder, like Chrome does by
// default, never through the system's Save dialog. Without a `will-download` handler Electron opens that dialog for
// every download, and on macOS it could take the whole window while it took no clicks, so only Esc got out (an
// accidental M did it). The page is told what was saved (`download:done`) and shows it in a toast.
const fs = require('node:fs');
const path = require('node:path');

/** The most UTF-8 bytes of a name: a folder entry may have 255 (macOS, Linux), and freePath may add " (999)". */
const MAX_BYTES = 200;

/** The longest start of `s` (whole letters, never half an emoji) that fits `bytes` UTF-8 bytes. */
function fit(s, bytes) {
  let out = '';
  let used = 0;
  for (const c of s) {
    used += Buffer.byteLength(c);
    if (used > bytes) break;
    out += c;
  }
  return out;
}

/** A plain file name from what the page or the server named: no folders, no leading dots, no control characters. A
 *  long one is cut before its extension (".pdf" stays), to at most MAX_BYTES bytes: 200 letters of a script with 3
 *  bytes each would be more than the file system takes, and the download would fail. */
function safeName(raw) {
  const base = String(raw || '')
    .split(/[\\/]/)
    .pop()
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_')
    .replace(/^[.\s]+/, '')
    .trim();
  if (Buffer.byteLength(base) <= MAX_BYTES) return base || 'download';
  const ext = /\.[\p{L}\p{N}]{1,10}$/u.exec(base)?.[0] ?? '';
  return fit(base.slice(0, base.length - ext.length), MAX_BYTES - Buffer.byteLength(ext)).trimEnd() + ext;
}

/** `name` in `dir`, or `name (2).ext`, `name (3).ext`, … when a file of that name is there already. */
function freePath(dir, name, exists = fs.existsSync) {
  const file = safeName(name);
  const ext = path.extname(file);
  const stem = ext ? file.slice(0, -ext.length) : file;
  let p = path.join(dir, file);
  for (let n = 2; exists(p) && n < 1000; n++) p = path.join(dir, `${stem} (${n})${ext}`);
  return p;
}

/**
 * Handles every download of `ses`. `dir()` is the Downloads folder; `tell(contents, info)` reaches the page that
 * started it (or the main window for a download of a <webview>). Paths already taken by a download still running
 * count as taken too, so two quick downloads of the same name do not write into one file.
 */
function attach(ses, { dir, tell, exists = fs.existsSync }) {
  const running = new Set();
  ses.on('will-download', (_e, item, contents) => {
    const p = freePath(dir(), item.getFilename(), (x) => running.has(x) || exists(x));
    running.add(p);
    item.setSavePath(p);
    item.once('done', (_ev, state) => {
      running.delete(p);
      tell(contents, { state, name: path.basename(p), folder: path.basename(path.dirname(p)) });
    });
  });
}

module.exports = { safeName, freePath, attach };
