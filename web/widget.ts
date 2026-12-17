// Inline widgets (the agent's `widget` tool, Widget.tsx): the HTML the agent wrote runs in a sandboxed iframe
// (scripts only: an opaque origin, no cookies, no Taskdesk API) with a CSP that blocks every network request. Its one
// way out is a message to this page: its height, a prompt for the reply box (the person sends it), or an element the
// person clicked to comment on it in full screen (like Conductor's artifact comments). Pure, tested.
//
// Two kinds, like Conductor's artifacts: a fragment (a small chart or calculator) grows to its height, up to
// WIDGET_MAX_H; a whole page (`<!doctype html>`/`<html>`, e.g. design options with tabs) shows at the full width of
// the chat in a fixed shape (16:9, or `aspect` / `<meta name="taskdesk-embed-aspect" content="4:3">`) and scrolls inside.

import { pinBox, pinValue } from './pin.ts';

export const WIDGET_MAX_H = 640;

export const ASPECTS = ['16:9', '4:3', '2:1', '1:1'] as const;
export type Aspect = (typeof ASPECTS)[number];

export type WidgetTheme = { ink: string; muted: string; line: string; surface: string; soft: string; accent: string; add: string; del: string; font: string; dark: boolean };

/** Nothing leaves the frame: no fetch, no external script, image or form target. Only Google Fonts load (like
 *  Conductor's artifacts), so a design can use its product's real font. */
export const WIDGET_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; img-src data: blob:; font-src data: https://fonts.gstatic.com; media-src data: blob:; form-action 'none'; base-uri 'none'";

/** A whole HTML page rather than a fragment. */
export function isPage(html: string): boolean {
  return /^\s*(<!--[\s\S]*?-->\s*)*(<!doctype\s+html|<html[\s>])/i.test(html);
}

/** The shape a widget shows in: the tool's `aspect`, else the page's own meta tag (Conductor's name works too), else
 *  16:9 for a whole page; null (grow to the height) for a fragment. */
export function embedAspect(html: string, aspect?: string | null): Aspect | null {
  if (aspect && (ASPECTS as readonly string[]).includes(aspect)) return aspect as Aspect;
  const m = /<meta\s+[^>]*name=["'](?:taskdesk|conductor)-embed-aspect["'][^>]*>/i.exec(html);
  const c = m && /content=["']\s*(\d+:\d+)\s*["']/i.exec(m[0]);
  if (c && (ASPECTS as readonly string[]).includes(c[1])) return c[1] as Aspect;
  return isPage(html) ? '16:9' : null;
}

// Inside the frame: taskdesk.prompt(text), the height of the body (never of the page, which is as tall as the frame),
// and comment mode: while the parent turns it on, a click on an element is not passed to the page; it gets a numbered
// pin and its label (tag and first words, like `button "OK"`) goes to the parent with the click's place.
const bridge = (id: string) => `<script>(function(){var id=${JSON.stringify(id)},pick=false,hov=null,pins={};
function post(m){m.taskdeskWidget=id;parent.postMessage(m,'*');}
window.taskdesk={prompt:function(t){post({prompt:String(t).slice(0,4000)});}};
function h(){if(document.body)post({height:Math.ceil(document.body.getBoundingClientRect().height)});}
addEventListener('DOMContentLoaded',function(){new ResizeObserver(h).observe(document.body);h();});addEventListener('load',h);
var st=document.createElement('style');st.textContent='.td-pick-hov{outline:2px solid #2f80ed!important;outline-offset:1px!important;cursor:crosshair!important}.td-pin{${pinBox};z-index:2147483647;background:#2f80ed}.td-pin>span{${pinValue}}';
addEventListener('DOMContentLoaded',function(){document.head.appendChild(st);});
function label(el){var t=(el.innerText||el.textContent||el.getAttribute('aria-label')||el.getAttribute('alt')||'').replace(/\\s+/g,' ').trim();if(t.length>40)t=t.slice(0,40)+'…';return el.tagName.toLowerCase()+(t?' "'+t+'"':'');}
addEventListener('message',function(e){if(e.source!==parent||!e.data||e.data.taskdeskWidget!==id)return;var d=e.data;
if('pick' in d){pick=!!d.pick;if(!pick&&hov){hov.classList.remove('td-pick-hov');hov=null;}}
if(d.unpin!=null&&pins[d.unpin]){pins[d.unpin].remove();delete pins[d.unpin];}
if(d.unpinAll){for(var k in pins)pins[k].remove();pins={};}});
addEventListener('mouseover',function(e){if(!pick)return;if(hov)hov.classList.remove('td-pick-hov');hov=e.target;if(hov&&hov.classList)hov.classList.add('td-pick-hov');},true);
addEventListener('click',function(e){if(!pick)return;e.preventDefault();e.stopPropagation();var el=e.target;if(!el||!el.tagName)return;
var n=Object.keys(pins).length?Math.max.apply(null,Object.keys(pins).map(Number))+1:1;var p=document.createElement('div');p.className='td-pin';var value=document.createElement('span');value.textContent=n;p.appendChild(value);
var r=el.getBoundingClientRect();p.style.left=(r.right+scrollX)+'px';p.style.top=(r.top+scrollY)+'px';document.body.appendChild(p);pins[n]=p;
post({picked:{n:n,label:label(el),x:e.clientX,y:e.clientY}});},true);})();</script>`;

// The opening of a whole page: comments, <!doctype html>, <html …>, <head …>, each optional, in this order (an attribute
// may hold a quoted ">"). Groups: 1 doctype, 2 html, 3 head.
const COMMENTS = '(?:<!--[\\s\\S]*?-->\\s*)*';
const ATTRS = `(?:\\s(?:[^>"']|"[^"]*"|'[^']*')*)?`;
const PROLOGUE = new RegExp(`^\\s*${COMMENTS}(<!doctype\\s+html[^>]*>\\s*${COMMENTS})?(<html${ATTRS}>\\s*${COMMENTS})?(<head${ATTRS}>)?`, 'i');

/** The whole document of a widget's frame: CSP, the app's colors as CSS variables, the bridge, then the agent's HTML.
 *  A fragment also gets the app's font, padding and button look; a whole page keeps its own styles. */
export function widgetDoc(html: string, id: string, t: WidgetTheme): string {
  const vars = `--ink:${t.ink};--muted:${t.muted};--line:${t.line};--surface:${t.surface};--soft:${t.soft};--accent:${t.accent};--add:${t.add};--del:${t.del}`;
  const csp = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${WIDGET_CSP}">`;
  if (isPage(html)) {
    const head = `${csp}<style>:root{${vars};color-scheme:${t.dark ? 'dark' : 'light'}}</style>${bridge(id)}`;
    // Right after <head> (else after <html> or <!doctype html>), so the CSP is in force before anything of the page loads.
    // Only the page's opening tags count, not a <head> in a comment, a script or an attribute: there the CSP would not
    // be in force (#3093).
    const m = PROLOGUE.exec(html);
    if (!m) return html;
    const at = m[0].length;
    return html.slice(0, at) + (m[3] ? head : `<head>${head}</head>`) + html.slice(at);
  }
  return `<!doctype html><html><head>${csp}
<style>:root{${vars};color-scheme:${t.dark ? 'dark' : 'light'}}html,body{margin:0;background:transparent}body{padding:16px;color:var(--ink);font:14px/1.5 ${t.font};}
button{font:inherit;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:6px 12px;cursor:pointer}button:hover{background:var(--soft)}
input,select,textarea{font:inherit;color:var(--ink)}*{box-sizing:border-box}</style>${bridge(id)}</head><body>${html}</body></html>`;
}

export type Picked = { n: number; label: string; x: number; y: number };
export type WidgetMsg = { height: number } | { prompt: string } | { picked: Picked };

/** A message from a widget frame, only from that frame's own window and id. */
export function readWidgetMsg(data: unknown, id: string): WidgetMsg | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.taskdeskWidget !== id) return null;
  if (typeof d.height === 'number' && Number.isFinite(d.height)) return { height: Math.max(40, Math.min(WIDGET_MAX_H, Math.round(d.height))) };
  if (typeof d.prompt === 'string' && d.prompt.trim()) return { prompt: d.prompt.trim().slice(0, 4000) };
  const p = d.picked as Record<string, unknown> | undefined;
  if (p && typeof p === 'object' && Number.isInteger(p.n) && typeof p.label === 'string' && Number.isFinite(p.x) && Number.isFinite(p.y))
    return { picked: { n: p.n as number, label: p.label.slice(0, 80), x: p.x as number, y: p.y as number } };
  return null;
}

export type WidgetComment = { n: number; label: string; text: string };

/** The comments made in full screen, as one message for the reply box (Conductor: "Comments go to the agent through
 *  the chat box"). The person still sends it. */
export function commentsText(title: string, comments: WidgetComment[]): string {
  const done = comments.filter((c) => c.text.trim());
  if (!done.length) return '';
  return [`Comments on "${title}":`, ...done.map((c) => `${c.n}. ${c.label}: ${c.text.trim()}`)].join('\n');
}

/** A file name for the download: the title in lowercase words. */
export function fileName(title: string): string {
  const s = title.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `${s || 'visual'}.html`;
}

export type WidgetVersion = { id: string; at: number; html: string; aspect?: string };

/** Every version of a widget: the widgets of the task with the same title, oldest first (like Conductor's
 *  "Latest ⌄": calling widget again with the same title makes the next version). */
export function widgetVersions(events: { id: string; at: number; kind: string; act?: string; title?: string; html?: string; aspect?: string; hidden?: unknown }[], title: string): WidgetVersion[] {
  return events
    .filter((e) => e.kind === 'activity' && e.act === 'widget' && !e.hidden && e.html && (e.title ?? 'Visual') === title)
    .map((e) => ({ id: e.id, at: e.at, html: e.html as string, ...(e.aspect ? { aspect: e.aspect } : {}) }));
}
