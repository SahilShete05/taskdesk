import { useMemo } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { SHELL_LANGS, commandOf, langOf, shellTokens } from './shellblock.ts';
import { copyLine } from './copyline.ts';
import { calloutOf, linkLine, linkPlace, siteOf } from './cardparts.ts';
import { t as tr, useLang } from './i18n.ts';
import { appPage } from './links.ts';
import { FORBID_ATTR, FORBID_TAGS, keptClasses, keptInput } from './mdclean.ts';
import { SHARE_HREF } from './netlinks.ts';
import { OPEN_FILE_EVENT, chatPath, type OpenFileDetail } from './filetree.ts';

marked.setOptions({ gfm: true, breaks: true });
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  // A link to a Taskdesk page (#/settings/…) stays in this window, like a card's link chip; every other one opens apart.
  // An SVG link too: its tagName is "a", lower case, and without a target it would replace the app's page.
  if (node.nodeName.toUpperCase() === 'A' && !appPage(node.getAttribute('href'))) {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noreferrer');
  }
  // Markup in a message stays inside its message (mdclean.ts): of the form controls only a task list's check box.
  if (node.tagName === 'INPUT' && !keptInput(node.getAttribute('type'))) node.remove();
});

// A share link of the server (taskdesk://netshare/<id>, web/netlinks.ts) stays a link: a click opens it in the local browser
// (App's link handler). DOMPurify drops every other address of an app's own scheme.
DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
  if (node.tagName === 'A' && data.attrName === 'href' && SHARE_HREF.test(data.attrValue)) data.forceKeepAttr = true;
  // The app's own class names stay the app's: markup with `class="lightbox"` would cover the window (mdclean.ts).
  if (data.attrName === 'class') {
    data.attrValue = keptClasses(data.attrValue);
    if (!data.attrValue) data.keepAttr = false;
  }
});

// A copy button on every code block. Added after sanitizing (our own fixed markup), clicks are handled on the wrapper.
const COPY_SVG =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h10"/></svg>';
const RUN_SVG =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg>';
const codeRun = () => { const l = tr('Run in a terminal'); return `<button type="button" class="code-run" data-tip="${l}" aria-label="${l}">${RUN_SVG}</button>`; };
const codeCopy = (label = tr('Copy code')) => `<button type="button" class="code-copy" data-tip="${label}" aria-label="${label}">${COPY_SVG}</button>`;

function flash(el: Element, tip: string) {
  el.classList.add('done');
  el.setAttribute('data-tip', tr('Copied'));
  setTimeout(() => {
    el.classList.remove('done');
    el.setAttribute('data-tip', tip);
  }, 1200);
}

/** Colors a shell block's lines (shellblock.ts) with spans built from text nodes, so nothing becomes markup. */
function colorShell(code: Element) {
  const lines = (code.textContent ?? '').split('\n');
  code.textContent = '';
  lines.forEach((line, i) => {
    if (i) code.appendChild(document.createTextNode('\n'));
    for (const tok of shellTokens(line)) {
      if (!tok.k) code.appendChild(document.createTextNode(tok.t));
      else {
        const s = document.createElement('span');
        s.className = `sh-${tok.k}`;
        s.textContent = tok.t;
        code.appendChild(s);
      }
    }
  });
}

// A click on a code block's button copies the block; a click on inline code copies that code (not while text is selected).
function onCodeCopy(e: React.MouseEvent<HTMLDivElement>, onRun?: (command: string) => void) {
  const target = e.target as HTMLElement;
  const run = target.closest('.code-run');
  if (run && onRun) {
    const code = run.closest('pre')?.querySelector('code');
    const cmd = commandOf(code?.textContent ?? '', langOf(code?.getAttribute('class')));
    if (cmd) onRun(cmd);
    return;
  }
  const btn = target.closest('.code-copy');
  if (btn) {
    // A code block's button sits in its <pre>; a copy line's button sits in its .copy-line (no <pre> there).
    // A card's quote (a text to send): its text without the button.
    const quote = btn.closest('.card-quote');
    if (quote) {
      const text = [...quote.children].filter((c) => c !== btn).map((c) => (c as HTMLElement).innerText).join('\n\n').trim();
      void navigator.clipboard.writeText(text).then(() => flash(btn, tr('Copy')));
      return;
    }
    const box = btn.closest('pre') ?? btn.closest('.copy-line');
    const code = box?.querySelector('code') ?? box;
    const text = (code?.textContent ?? '').replace(/\n$/, '');
    void navigator.clipboard.writeText(text).then(() => flash(btn, btn.closest('.copy-line') ? tr('Copy') : tr('Copy code')));
    return;
  }
  const inline = target.closest('code');
  if (!inline || inline.closest('pre') || inline.closest('a')) return;
  if ((window.getSelection()?.toString() ?? '') !== '') return;
  const text = inline.textContent ?? '';
  // Copied at once, inside the click (Safari refuses a copy after a wait); it only says so when no file opened.
  const copying = navigator.clipboard.writeText(text);
  const copied = () => void copying.then(() => flash(inline, tr('Click to copy')));
  if (inline.classList.contains('code-path')) {
    // App.tsx asks the server whether the task's folder has this file: it opens it, else it calls `copied`.
    const ask = new CustomEvent<OpenFileDetail>(OPEN_FILE_EVENT, { detail: { text, copied }, cancelable: true });
    if (!window.dispatchEvent(ask)) return;
  }
  copied();
}

/** A paragraph or list item that is only `code` (+ "(note)"): its own line with a Copy button (copyline.ts). Built with DOM calls, no HTML. */
function toCopyLine(el: Element) {
  let src = '';
  for (const n of el.childNodes) {
    if (n.nodeType === Node.TEXT_NODE) src += n.textContent ?? '';
    else if (n instanceof Element && n.tagName === 'CODE') src += `\`${n.textContent ?? ''}\``;
    else return;
  }
  const line = copyLine(src);
  if (!line) return;
  const box = document.createElement('span');
  box.className = 'copy-line';
  const code = document.createElement('code');
  code.textContent = line.code;
  box.appendChild(code);
  if (line.note) {
    const note = document.createElement('span');
    note.className = 'copy-note';
    note.textContent = line.note;
    box.appendChild(note);
  }
  box.insertAdjacentHTML('beforeend', codeCopy(tr('Copy')));
  el.replaceChildren(box);
}

const OPEN_SVG =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 16L16 8M9.5 8H16v6.5"/></svg>'; // design-lint: allow plain HTML string for markdown link row

/** Card parts (cardparts.ts): a paragraph or list item that is only one link becomes a link row with Open. The row is
 *  the link itself, so the app's own link handling (server browser or this device, the preview) applies. */
function toLinkRow(el: Element) {
  const kids = [...el.childNodes].filter((n) => !(n.nodeType === Node.TEXT_NODE && !(n.textContent ?? '').trim()));
  if (kids.length !== 1 || !(kids[0] instanceof Element) || kids[0].tagName !== 'A' || kids[0].querySelector('*')) return;
  const a = kids[0] as HTMLAnchorElement;
  const href = a.getAttribute('href') ?? '';
  const text = a.textContent ?? '';
  const line = linkLine(text === href ? href : `[${text}](${href})`);
  if (!line) return;
  const place = linkPlace(line.url);
  a.className = 'card-link';
  a.setAttribute('title', line.url);
  a.replaceChildren();
  const icon = document.createElement('span');
  icon.className = 'card-link-icon';
  const site = siteOf(line.url) || place;
  icon.textContent = (site[0] ?? '?').toUpperCase();
  const body = document.createElement('span');
  body.className = 'card-link-text';
  const label = document.createElement('span');
  label.className = 'card-link-label';
  label.textContent = line.label || (/^[a-z]/i.test(site) && !site.includes('.') ? site[0].toUpperCase() + site.slice(1) : site);
  const where = document.createElement('span');
  where.className = 'card-link-place';
  where.textContent = place;
  body.append(label, where);
  const open = document.createElement('span');
  open.className = 'btn sm card-link-open';
  open.innerHTML = OPEN_SVG;
  open.append(tr('Open'));
  a.append(icon, body, open);
  el.replaceChildren(a);
  el.classList.add('card-link-line');
}

/** Card parts for a card's markdown: steps, callouts, texts to send (quotes with Copy) and key facts (tables). */
/** Agents often write "Open this page:" and the link (or code) on the next line of the same paragraph. In a card each
 *  line that is only a link or only code becomes a paragraph of its own, so it turns into a link row or copy line. */
function splitLoneLines(el: Element) {
  const segs: Node[][] = [[]];
  for (const n of [...el.childNodes]) {
    if (n instanceof HTMLBRElement) segs.push([]);
    else segs[segs.length - 1].push(n);
  }
  if (segs.length < 2) return;
  const lone = (seg: Node[]) => {
    const parts = seg.filter((n) => !(n.nodeType === Node.TEXT_NODE && !(n.textContent ?? '').trim()));
    const first = parts[0];
    if (!(first instanceof Element)) return false;
    if (first.tagName === 'A') return parts.length === 1 && /^https?:/.test(first.getAttribute('href') ?? '');
    if (first.tagName !== 'CODE') return false;
    return parts.length === 1 || (parts.length === 2 && parts[1].nodeType === Node.TEXT_NODE && /^\s*\([^()]{1,160}\)\s*$/.test(parts[1].textContent ?? ''));
  };
  if (!segs.some(lone)) return;
  const paras = segs.filter((seg) => seg.some((n) => (n.textContent ?? '').trim())).map((seg) => {
    const p = document.createElement('p');
    for (const n of seg) p.appendChild(n);
    return p;
  });
  if (el.tagName === 'P') el.replaceWith(...paras);
  else el.replaceChildren(...paras);
}

function cardParts(frag: DocumentFragment) {
  for (const el of frag.querySelectorAll('p, li')) splitLoneLines(el);
  for (const ol of frag.querySelectorAll('ol')) if (!ol.parentElement?.closest('ol, ul')) ol.classList.add('card-steps');
  for (const q of frag.querySelectorAll('blockquote')) {
    if (q.parentElement?.closest('blockquote')) continue;
    const first = q.querySelector('p');
    const head = first?.firstChild;
    const call = head?.nodeType === Node.TEXT_NODE ? calloutOf(head.textContent ?? '') : null;
    if (call && first && head) {
      // marked keeps "[!WARNING]" and the first line in one paragraph (breaks: a <br> follows); drop the marker.
      head.textContent = call.rest;
      if (first.firstChild?.nextSibling instanceof HTMLBRElement && !call.rest) first.firstChild.nextSibling.remove();
      if (!(first.textContent ?? '').trim()) first.remove();
      q.classList.add('card-callout', `card-callout-${call.kind}`);
      continue;
    }
    q.classList.add('card-quote');
    q.insertAdjacentHTML('afterbegin', codeCopy(tr('Copy')));
  }
  for (const t of frag.querySelectorAll('table')) {
    t.classList.add('card-facts');
    // A key/value table has an empty head row ("| | |"); it shows no empty band.
    const head = t.querySelector('thead');
    if (head && !head.textContent?.trim()) head.remove();
    const wrap = document.createElement('div');
    wrap.className = 'card-facts-wrap';
    t.replaceWith(wrap);
    wrap.appendChild(t);
  }
}

/** `onRun`: shell blocks (```bash, sh, zsh, console) get a Run button that hands their command to it. */
/** `card`: the markdown of a card, with its card parts (cardparts.ts): link rows, steps, callouts, quotes, facts. */
export function Md({ text, className, onRun, card }: { text: string; className?: string; onRun?: (command: string) => void; card?: boolean }) {
  const runs = !!onRun;
  const [lang] = useLang();
  const html = useMemo(
    () => {
      // Add the copy button to the sanitized DOM, not to the HTML string (a "<pre>" inside text stays text).
      const frag = DOMPurify.sanitize(marked.parse(text, { async: false }) as string, { RETURN_DOM_FRAGMENT: true, FORBID_TAGS, FORBID_ATTR }) as DocumentFragment;
      for (const pre of frag.querySelectorAll('pre')) {
        const code = pre.querySelector('code');
        const shell = !!code && SHELL_LANGS.has(langOf(code.getAttribute('class')));
        if (shell && code) colorShell(code);
        pre.insertAdjacentHTML('afterbegin', shell && runs ? `<span class="code-btns">${codeRun()}${codeCopy()}</span>` : codeCopy());
        if (shell) pre.classList.add('shell');
      }
      if (card) cardParts(frag);
      for (const el of frag.querySelectorAll('p, li')) {
        if (card) toLinkRow(el);
        if (!el.classList.contains('card-link-line')) toCopyLine(el);
      }
      for (const code of frag.querySelectorAll('code')) {
        if (code.closest('pre') || code.closest('a') || code.closest('.copy-line')) continue;
        // Looks like a path ("web/App.tsx:120", "task.id"): a click opens it in the task's Files tab when the folder has
        // that file (App.tsx asks the server), else it copies.
        const t = code.textContent ?? '';
        const path = t.startsWith('/') ? /^\/[^\s]+\.[A-Za-z0-9]{1,10}(:\d+(-\d+)?)?(:\d+)?$/.test(t) : !!chatPath(t, '');
        if (path) code.classList.add('code-path');
        code.setAttribute('data-tip', path ? tr('Open in Files or copy') : tr('Click to copy'));
      }
      const box = document.createElement('div');
      box.appendChild(frag);
      return box.innerHTML;
    },
    // biome-ignore lint/correctness/useExhaustiveDependencies: lang re-renders the button labels
    [text, runs, lang, card],
  );
  // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized above
  return <div className={`md ${className ?? ''}`} onClick={(e) => onCodeCopy(e, onRun)} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function ago(ts: number) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return tr('now');
  if (s < 3600) return tr('{n}m', { n: Math.floor(s / 60) });
  if (s < 86400) return tr('{n}h', { n: Math.floor(s / 3600) });
  return tr('{n}d', { n: Math.floor(s / 86400) });
}

export function duration(ms: number) {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export const folderName = (p: string) => p.split('/').filter(Boolean).slice(-1)[0] ?? p;
// The home folder as ~ on a Mac and on a Linux server alike (/Users/<name>, /home/<name>, /root): one rule with the steps.
export { tildify } from './toolitem.ts';

/** Token counts (the panel's Context row, a compaction row): 412k, 1.0M. */
export const kTok = (x: number) => (x >= 1_000_000 ? `${(x / 1_000_000).toFixed(1)}M` : `${Math.round(x / 1000)}k`);
