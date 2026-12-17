// Documents in the local browser (preview.ts): PDF, Word, Excel, PowerPoint and CSV files open as a page, the same in the
// desktop app, a browser and the phone apps, with no viewer of the platform needed (Android's web view has none for
// PDF, and none of them shows Office files).
//
// - PDF: a viewer page with pdf.js (pdfjs-dist), served from Taskdesk itself under the preview's own token
//   (`/preview/<token>/_taskdesk/pdfjs/…`, `LIBS`), so it loads through every client's own connection. The page runs in the
//   preview's sandbox (an opaque origin): the worker starts from a `data:` module, and the file is fetched with `?raw=1`.
// - Word (.docx): docx-preview lays it out in the page as Word pages (served the same way as pdf.js).
// - Excel (.xlsx, .xlsm): read here (officezip.ts): every sheet as a table, tabs for the sheets, number and date
//   formats, bold, fills, merged cells and column widths.
// - PowerPoint (.pptx): read here: each slide as a scaled box with its text, pictures and tables where the slide
//   puts them (placeholders from the layout and master, theme colours).
// - CSV/TSV: a table.
// Older binary formats (.doc, .xls, .ppt) and OpenDocument files get a page that says so, with Download.
// No page here runs a script of the file: Office content becomes markup only, links only to http(s) and mail.

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { child, find, findAll, kids, parseXml, rels, Zip, type XmlNode } from './officezip.ts';
import { chartSvg, readChart } from './pptxchart.ts';

export const LIB_SEGMENT = '_taskdesk/';

export const DOC_KINDS: Record<string, 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'csv' | 'tsv' | 'legacy'> = {
  '.pdf': 'pdf',
  '.docx': 'docx', '.docm': 'docx', '.dotx': 'docx',
  '.xlsx': 'xlsx', '.xlsm': 'xlsx', '.xltx': 'xlsx',
  '.pptx': 'pptx', '.pptm': 'pptx', '.ppsx': 'pptx', '.potx': 'pptx',
  '.csv': 'csv', '.tsv': 'tsv',
  '.doc': 'legacy', '.xls': 'legacy', '.ppt': 'legacy', '.rtf': 'legacy',
  '.odt': 'legacy', '.ods': 'legacy', '.odp': 'legacy', '.pages': 'legacy', '.numbers': 'legacy', '.key': 'legacy',
};

/** Office and CSV files the service reads itself (Excel, PowerPoint, CSV) above this get the Download page: their parse runs on the service's main thread. */
export const MAX_DOC = 25 * 1024 * 1024;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const BASE_CSS = `*{box-sizing:border-box}body{margin:0;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;color:#1d1d1f;background:#fff}
.bar{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:8px;overflow-x:auto;padding:6px 10px;background:#f6f6f8;border-bottom:1px solid #e3e3e8;font-size:12.5px;color:#555;min-height:36px}
.bar .name{font-weight:600;color:#1d1d1f;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1}
.bar a,.bar button{font:inherit;color:#1d1d1f;background:#fff;border:1px solid #d6d6dc;border-radius:6px;padding:2px 9px;text-decoration:none;cursor:pointer;white-space:nowrap}
.bar button:disabled{opacity:.45;cursor:default}.bar .meta{font-weight:400;color:#888}
.bar select{font:inherit;color:#1d1d1f;background:#fff;border:1px solid #d6d6dc;border-radius:6px;padding:2px 4px;cursor:pointer}
.note{margin:12px;padding:8px 12px;border-radius:8px;background:#fff6e0;color:#6b4e00;font-size:13px}
.empty{padding:48px 24px;text-align:center;color:#666}
@media (prefers-color-scheme:dark){body{background:#1c1c1e;color:#eee}.bar{background:#242426;border-color:#38383c;color:#aaa}.bar .name{color:#eee}.bar a,.bar button,.bar select{background:#2c2c2e;color:#eee;border-color:#444}.note{background:#3a3220;color:#f3d48a}.empty{color:#999}}`;

function shell(title: string, body: string, shim: string, css = '', head = ''): string {
  return `<!doctype html><html><head><meta charset="utf-8">${shim}<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${BASE_CSS}${css}</style>${head}</head><body>${body}</body></html>`;
}

function bar(name: string, extra = ''): string {
  return `<div class="bar"><span class="name" title="${esc(name)}">${esc(name)}<span class="meta" id="meta"></span></span>${extra}<a href="?raw=1" download="${esc(name)}" title="Download the file">Download</a></div>`;
}

/** "PDF · 3.2 KB": the file's kind and size, as the bar shows it after the name. Pure. */
export function metaLine(name: string, size?: number): string {
  const kind = path.extname(name).slice(1).toUpperCase();
  const parts = [kind];
  if (size !== undefined && size >= 0) parts.push(size < 1024 ? `${size} B` : size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`);
  return parts.filter(Boolean).join(' · ');
}

/** A page with the kind and size of its file in the bar. */
function withMeta(html: string, name: string, size?: number): string {
  return html.replace('<span class="meta" id="meta"></span>', () => `<span class="meta" id="meta"> · ${esc(metaLine(name, size))}</span>`);
}

/** The zoom menu of the PDF, Word and PowerPoint viewers: the current size, Fit width and the usual steps. */
const ZOOM_UI = `<select id="zoom" title="Zoom (−, +, 0 fits; ⌘ or Ctrl + scroll)" aria-label="Zoom"><option value="cur" id="zcur">100%</option><option value="fit">Fit width</option>${[50, 75, 100, 125, 150, 200, 300].map((z) => `<option value="${z / 100}">${z}%</option>`).join('')}</select>`;

/** `wireZoom(apply, fitScale)`: the menu, the keys − + 0, and ⌘/Ctrl + scroll (a trackpad pinch) call `apply(scale)`;
 *  fit mode follows the pane's width. Returns the current scale. */
const ZOOM_JS = `function wireZoom(apply,fitScale){let scale=1,fit=true;const sel=document.getElementById("zoom"),cur=document.getElementById("zcur");
function zoom(s,f){fit=!!f;scale=Math.max(.2,Math.min(6,s));apply(scale);cur.textContent=Math.round(scale*100)+"%";sel.value="cur";}
sel.onchange=()=>{const v=sel.value;if(v==="fit")zoom(fitScale(),true);else if(v!=="cur")zoom(+v);sel.blur();};
addEventListener("resize",()=>{if(fit)zoom(fitScale(),true)});
addEventListener("keydown",(e)=>{if(e.metaKey||e.ctrlKey||e.altKey||/^(SELECT|INPUT|TEXTAREA)$/.test(e.target.tagName))return;if(e.key==="+"||e.key==="=")zoom(scale*1.2);else if(e.key==="-")zoom(scale/1.2);else if(e.key==="0")zoom(fitScale(),true);});
addEventListener("wheel",(e)=>{if(!e.ctrlKey&&!e.metaKey)return;e.preventDefault();zoom(scale*Math.exp(-e.deltaY/300));},{passive:false});
zoom(fitScale(),true);return ()=>scale;}`;

/** The viewers' own browser libraries, served under the local browser's token (`/preview/<token>/_taskdesk/<lib>/<file>`):
 *  only these packages and, in each, only the files a viewer page loads. */
const LIBS: Record<string, { pkg: string; files: RegExp }> = {
  pdfjs: { pkg: 'pdfjs-dist', files: /^(build\/pdf(\.worker)?\.min\.mjs|web\/pdf_viewer\.css|web\/images\/[\w.-]+\.(svg|png|gif)|wasm\/[\w.-]+\.(wasm|js)|standard_fonts\/[\w.-]+\.(pfb|ttf)|cmaps\/[\w.-]+\.bcmap)$/ },
  docx: { pkg: 'docx-preview', files: /^dist\/docx-preview\.min\.js$/ },
  jszip: { pkg: 'jszip', files: /^dist\/jszip\.min\.js$/ },
};
const libRoots = new Map<string, string | null>();
function libDir(pkg: string): string | null {
  if (!libRoots.has(pkg)) {
    const req = createRequire(import.meta.url);
    let dir: string | null = null;
    try {
      dir = path.dirname(req.resolve(`${pkg}/package.json`));
    } catch {
      // A package whose exports hide package.json: from its entry up to its own folder.
      try {
        for (let d = path.dirname(req.resolve(pkg)); d !== path.dirname(d); d = path.dirname(d)) {
          if (path.basename(d) === pkg.split('/').pop() && fs.existsSync(path.join(d, 'package.json'))) {
            dir = d;
            break;
          }
        }
      } catch {
        dir = null;
      }
    }
    libRoots.set(pkg, dir);
  }
  return libRoots.get(pkg) ?? null;
}

/** The file of a viewer library a page may load (`pdfjs/build/pdf.min.mjs`), or null for anything else. */
export function libFile(rel: string): string | null {
  const i = rel.indexOf('/');
  const name = i > 0 ? rel.slice(0, i) : '';
  const lib = name && Object.hasOwn(LIBS, name) ? LIBS[name] : undefined;
  const inner = rel.slice(i + 1);
  if (!lib || !lib.files.test(inner)) return null;
  const dir = libDir(lib.pkg);
  if (!dir) return null;
  const file = path.join(dir, inner);
  try {
    return fs.statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

// ---------- PDF ----------

const PDF_CSS = `body{background:#e9e9ee}.pages{padding:12px 0 40px;display:flex;flex-direction:column;align-items:center;gap:12px}
.page{position:relative;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.18);flex:none}.page canvas{position:absolute;inset:0;width:100%;height:100%}
.bar .num{font-variant-numeric:tabular-nums;white-space:nowrap}#err{display:none}
@media (prefers-color-scheme:dark){body{background:#111113}}`;

/** The pdf.js viewer page for a PDF. `lib` is the absolute address of the viewer libraries (with the local browser's token). */
export function pdfPage(name: string, lib: string, shim: string, size?: number): string {
  const tools = `<span class="num" id="num">…</span>${ZOOM_UI}`;
  const script = `<script type="module">
${ZOOM_JS}
const LIB=${JSON.stringify(lib)};const base=new URL(LIB+"pdfjs/",location.href).href;
const $=(id)=>document.getElementById(id);
function fail(e){const n=$("err");n.style.display="block";n.textContent="This PDF could not be shown: "+(e&&e.message||e);$("num").textContent="";}
try{
const pdfjs=await import(base+"build/pdf.min.mjs");
const workerUrl=base+"build/pdf.worker.min.mjs";
// The sandbox's opaque origin can start a module worker only from a data: address (not from ours or a blob); it
// imports the real worker. Where even that fails, pdf.js runs on the page itself.
const port=await new Promise((done)=>{let w;try{w=new Worker("data:text/javascript,"+encodeURIComponent("import "+JSON.stringify(workerUrl)+";"),{type:"module"});}catch(e){return done(null);}
const t=setTimeout(()=>{w.terminate();done(null)},8000);w.addEventListener("message",()=>{clearTimeout(t);done(w)},{once:true});w.addEventListener("error",()=>{clearTimeout(t);w.terminate();done(null)},{once:true});});
if(port)pdfjs.GlobalWorkerOptions.workerPort=port;else{globalThis.pdfjsWorker=await import(workerUrl);pdfjs.GlobalWorkerOptions.workerSrc=workerUrl;}
const raw=new URL(location.href);raw.search="?raw=1";raw.hash="";
const doc=await pdfjs.getDocument({url:raw.href,disableRange:true,useWorkerFetch:false,isEvalSupported:false,wasmUrl:base+"wasm/",standardFontDataUrl:base+"standard_fonts/",cMapUrl:base+"cmaps/",cMapPacked:true}).promise;
const wrap=$("pages");const views=[];let scale=0;
for(let i=1;i<=doc.numPages;i++){const p=await doc.getPage(i);const v=p.getViewport({scale:1});const d=document.createElement("div");d.className="page";d.dataset.n=i;wrap.appendChild(d);views.push({p,v,d,s:0});}
const fitScale=()=>Math.max(.2,Math.min(4,(wrap.clientWidth-24)/Math.max(...views.map(x=>x.v.width))));
async function draw(x){if(x.s===scale||x.busy)return;x.busy=true;const s=scale;const vp=x.p.getViewport({scale:s});const dpr=Math.min(window.devicePixelRatio||1,3);
const c=document.createElement("canvas");c.width=Math.floor(vp.width*dpr);c.height=Math.floor(vp.height*dpr);
await x.p.render({canvas:c,canvasContext:c.getContext("2d"),viewport:vp,transform:dpr!==1?[dpr,0,0,dpr,0,0]:null}).promise;
const t=document.createElement("div");t.className="textLayer";
try{await new pdfjs.TextLayer({textContentSource:x.p.streamTextContent(),container:t,viewport:vp}).render();}catch(e){}
x.d.replaceChildren(c,t);x.s=s;x.busy=false;if(scale!==s)draw(x);}
const seen=new Set();
const io=new IntersectionObserver((es)=>{for(const e of es){const x=views[e.target.dataset.n-1];if(e.isIntersecting){seen.add(x);draw(x);}else seen.delete(x);}},{rootMargin:"600px 0px"});
function layout(){for(const x of views){x.d.style.width=Math.floor(x.v.width*scale)+"px";x.d.style.height=Math.floor(x.v.height*scale)+"px";x.d.style.setProperty("--scale-factor",scale);x.d.style.setProperty("--total-scale-factor",scale);}for(const x of seen)draw(x);}
wireZoom((s)=>{const top=scrollY/Math.max(1,document.body.scrollHeight);scale=s;layout();scrollTo(0,top*document.body.scrollHeight);},fitScale);views.forEach(x=>io.observe(x.d));
const meta=$("meta");meta.textContent+=" · "+doc.numPages+(doc.numPages===1?" page":" pages");
const num=$("num");const tick=()=>{let cur=1;for(const x of views){if(x.d.offsetTop-60<=scrollY)cur=+x.d.dataset.n;}num.textContent=cur+" / "+doc.numPages;};
addEventListener("scroll",tick,{passive:true});tick();
}catch(e){fail(e)}
</script>`;
  return withMeta(shell(
    name,
    `${bar(name, tools)}<div class="note" id="err"></div><div class="pages" id="pages"></div>${script}`,
    shim,
    PDF_CSS,
    `<link rel="stylesheet" href="${esc(lib)}pdfjs/web/pdf_viewer.css">`,
  ), name, size);
}

// ---------- tables (Excel, CSV) ----------

const TABLE_CSS = `html,body{height:100%}body{display:flex;flex-direction:column}.bar{flex:none}
.fx{flex:none;display:flex;align-items:center;gap:8px;padding:3px 10px;border-bottom:1px solid #e3e3e8;font-size:12.5px;min-height:28px;background:#fff}
.fx .ref{color:#777;min-width:44px;font-variant-numeric:tabular-nums}.fx .fn{color:#999;font-style:italic;font-family:Georgia,serif}.fx .val{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.panes{flex:1;min-height:0;display:flex;flex-direction:column}.panes>.note{flex:none}
.tabs{flex:none;display:flex;gap:2px;overflow-x:auto;padding:0 8px 6px;background:#f6f6f8;border-top:1px solid #e3e3e8}
.tabs label{padding:4px 12px;border-radius:0 0 6px 6px;cursor:pointer;white-space:nowrap;font-size:12.5px;color:#555;border:1px solid transparent;border-top:none}
input.tab{position:absolute;opacity:0;pointer-events:none}.sheet{display:none;flex:1;min-height:0;flex-direction:column}.sheet.only{display:flex}
.grid{flex:1;min-height:0;overflow:auto}table.cells{border-collapse:collapse;font-size:12.5px;table-layout:auto}
.cells td{cursor:cell}.cells td.sel{outline:2px solid #1a73e8;outline-offset:-2px}
.cells td,.cells th{border:1px solid #e1e1e6;padding:2px 6px;white-space:pre;vertical-align:bottom;min-width:48px}
.cells thead th{position:sticky;top:0;background:#f2f2f5;color:#777;font-weight:500;z-index:2}
.cells tbody th{position:sticky;left:0;background:#f2f2f5;color:#777;font-weight:500;text-align:right;z-index:1}
.cells td.n{text-align:right;font-variant-numeric:tabular-nums}.cells td.c{text-align:center}.cells td.r{text-align:right}.cells td.l{text-align:left}
.cells td.w{white-space:pre-wrap}
@media (prefers-color-scheme:dark){.fx{background:#1c1c1e;border-color:#38383c}.tabs{background:#242426;border-color:#38383c}.tabs label{color:#aaa}.cells td,.cells th{border-color:#3a3a3e}.cells thead th,.cells tbody th{background:#2a2a2d;color:#999}}`;

type Cell = { v: string; num?: boolean; style?: string; cls?: string; rs?: number; cs?: number; skip?: boolean; f?: string; loc?: boolean };

const MAX_ROWS = 3000;
const MAX_COLS = 200;

export function colName(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
function ref(r: string): { row: number; col: number } | null {
  const m = /^([A-Z]+)(\d+)$/i.exec(r);
  return m ? { col: colIndex(m[1]!), row: Number(m[2]) - 1 } : null;
}

/** Rows and columns a sheet hides: left out of the grid, as Excel shows it (the numbers and letters skip them). */
type Hidden = { rows: Set<number>; cols: Set<number> };

function tableHtml(rows: Map<number, Map<number, Cell>>, widths: Map<number, number>, nRows: number, nCols: number, hidden: Hidden = { rows: new Set(), cols: new Set() }): string {
  // A few empty rows and columns after the data, like a spreadsheet; the cut-off note counts only the data.
  const cols = Math.min(Math.max(nCols + 2, 26), MAX_COLS);
  const shownRows = Math.min(Math.max(nRows + 10, 60), MAX_ROWS);
  // How many of `n` rows or columns from `at` show: a merge spans only those.
  const shown = (set: Set<number>, at: number, n: number, end: number) => {
    let k = 0;
    for (let i = at; i < Math.min(at + n, end); i++) if (!set.has(i)) k++;
    return k;
  };
  let h = '<div class="grid"><table class="cells"><colgroup><col>';
  for (let c = 0; c < cols; c++) if (!hidden.cols.has(c)) h += widths.has(c) ? `<col style="width:${widths.get(c)}px;min-width:${widths.get(c)}px">` : '<col>';
  h += '</colgroup><thead><tr><th></th>';
  for (let c = 0; c < cols; c++) if (!hidden.cols.has(c)) h += `<th>${colName(c)}</th>`;
  h += '</tr></thead><tbody>';
  for (let r = 0; r < shownRows; r++) {
    if (hidden.rows.has(r)) continue;
    const row = rows.get(r);
    h += `<tr><th>${r + 1}</th>`;
    // After a merged cell or a hidden column the place in the row no longer gives the column: such cells name it (data-c).
    let shifted = false;
    for (let c = 0; c < cols; c++) {
      const cell = row?.get(c);
      if (cell?.skip || hidden.cols.has(c)) {
        shifted = true;
        continue;
      }
      const at = shifted ? ` data-c="${c}"` : '';
      if (!cell) {
        h += `<td${at}></td>`;
        continue;
      }
      const cls = [cell.num ? 'n' : '', cell.loc ? 'loc' : '', cell.cls ?? ''].filter(Boolean).join(' ');
      const rs = cell.rs && cell.rs > 1 ? shown(hidden.rows, r, cell.rs, shownRows) : 1;
      const cs = cell.cs && cell.cs > 1 ? shown(hidden.cols, c, cell.cs, cols) : 1;
      h += `<td${at}${cls ? ` class="${cls}"` : ''}${rs > 1 ? ` rowspan="${rs}"` : ''}${cs > 1 ? ` colspan="${cs}"` : ''}${cell.style ? ` style="${esc(cell.style)}"` : ''}${cell.f ? ` data-f="${esc(cell.f)}"` : ''}>${esc(cell.v)}</td>`;
      if (cell.cs && cell.cs > 1) shifted = true;
    }
    h += '</tr>';
  }
  h += '</tbody></table></div>';
  if (nRows > MAX_ROWS || nCols > MAX_COLS) h = `<div class="note">Showing the first ${Math.min(nRows, MAX_ROWS)} rows and ${Math.min(nCols, MAX_COLS)} columns of ${nRows} × ${nCols}. Download the file for all of it.</div>` + h;
  return h;
}

/** The sheet page's script: click a cell (or move with the arrow keys) to see its place and value or formula in the
 *  bar above the grid; numbers use the viewer's decimal comma where the browser's language has one. */
const SHEET_JS = `<script>(function(){
if((1.5).toLocaleString().charAt(1)===",")for(const td of document.querySelectorAll("td.loc"))td.textContent=td.textContent.replace(/[.,]/g,(c)=>c==="."?",":".");
const ref=document.getElementById("ref"),val=document.getElementById("val"),fn=document.getElementById("fn");let sel=null;
function col(td){if(td.dataset.c)return +td.dataset.c;let c=0;for(let x=td.previousElementSibling;x&&x.tagName==="TD";x=x.previousElementSibling){if(x.dataset.c)return +x.dataset.c+(x.colSpan||1)+c;c+=x.colSpan||1;}return c;}
function name(c){let s="";for(let n=c+1;n>0;n=Math.floor((n-1)/26))s=String.fromCharCode(65+((n-1)%26))+s;return s;}
function pick(td){if(!td)return;if(sel)sel.classList.remove("sel");sel=td;td.classList.add("sel");ref.textContent=name(col(td))+td.parentElement.firstElementChild.textContent;const f=td.dataset.f;val.textContent=f?"="+f:td.textContent;val.title=val.textContent;td.scrollIntoView({block:"nearest",inline:"nearest"});}
document.addEventListener("click",(e)=>{const td=e.target.closest&&e.target.closest("td");if(td&&td.closest(".cells"))pick(td);});
addEventListener("keydown",(e)=>{if(!sel||e.metaKey||e.ctrlKey||e.altKey)return;const tr=sel.parentElement;let n=null;
if(e.key==="ArrowRight")n=sel.nextElementSibling;else if(e.key==="ArrowLeft")n=sel.previousElementSibling&&sel.previousElementSibling.tagName==="TD"?sel.previousElementSibling:null;
else if(e.key==="ArrowDown"||e.key==="ArrowUp"){const row=e.key==="ArrowDown"?tr.nextElementSibling:tr.previousElementSibling;if(row){const c=col(sel);n=[...row.querySelectorAll("td")].find((x)=>col(x)+(x.colSpan||1)>c)||null;}}
if(n){e.preventDefault();pick(n);}});
for(const i of document.querySelectorAll("input.tab"))i.addEventListener("change",()=>{if(sel)sel.classList.remove("sel");sel=null;ref.textContent="";val.textContent="";});
})();</script>`;
const FX = '<div class="fx"><span class="ref" id="ref"></span><span class="fn" id="fn">fx</span><span class="val" id="val"></span></div>';

function tabbed(name: string, sheets: { name: string; html: string }[], shim: string): string {
  if (sheets.length === 0) return shell(name, `${bar(name)}<div class="empty">This file has no sheets.</div>`, shim, TABLE_CSS);
  if (sheets.length === 1) return shell(name, `${bar(name)}${FX}<div class="panes"><section class="sheet only">${sheets[0]!.html}</section></div>${SHEET_JS}`, shim, TABLE_CSS);
  let css = TABLE_CSS;
  let inputs = '';
  let labels = '';
  let panes = '';
  sheets.forEach((s, i) => {
    inputs += `<input class="tab" type="radio" name="t" id="t${i}"${i === 0 ? ' checked' : ''}>`;
    labels += `<label for="t${i}">${esc(s.name)}</label>`;
    panes += `<section class="sheet" id="s${i}">${s.html}</section>`;
    css += `#t${i}:checked~.tabs label[for=t${i}]{background:#fff;color:#1d1d1f;border-color:#e3e3e8;font-weight:600}#t${i}:checked~.panes #s${i}{display:flex}`;
    css += `@media (prefers-color-scheme:dark){#t${i}:checked~.tabs label[for=t${i}]{background:#1c1c1e;color:#eee;border-color:#38383c}}`;
  });
  return shell(name, `${bar(name)}${FX}${inputs}<div class="panes">${panes}</div><nav class="tabs">${labels}</nav>${SHEET_JS}`, shim, css);
}

/** CSV or TSV as a table (quotes and line breaks in quotes as in RFC 4180). */
export function parseDelimited(text: string, sep: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let f = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          f += '"';
          i++;
        } else q = false;
      } else f += ch;
    } else if (ch === '"' && f === '') q = true;
    else if (ch === sep) {
      row.push(f);
      f = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(f);
      out.push(row);
      row = [];
      f = '';
      if (out.length > MAX_ROWS) break;
    } else f += ch;
  }
  if (f !== '' || row.length) {
    row.push(f);
    out.push(row);
  }
  return out;
}

export function delimitedPage(name: string, text: string, sep: string, shim: string): string {
  const data = parseDelimited(text.replace(/^﻿/, ''), sep);
  const rows = new Map<number, Map<number, Cell>>();
  let nCols = 0;
  data.forEach((r, i) => {
    nCols = Math.max(nCols, r.length);
    const m = new Map<number, Cell>();
    r.forEach((v, c) => {
      if (v !== '') m.set(c, { v, num: /^-?[\d.,]+%?$/.test(v.trim()) && /\d/.test(v) });
    });
    rows.set(i, m);
  });
  let total = 1;
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) total++;
  return tabbed(name, [{ name, html: tableHtml(rows, new Map(), Math.max(data.length, data.length > MAX_ROWS ? total : 0), nCols) }], shim);
}

// ---------- Excel ----------

const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
const BUILTIN_FMT: Record<number, string> = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 14: 'yyyy-mm-dd', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy-mm-dd h:mm', 37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 49: '@' };
/** Excel keeps a number format to 255 characters; a longer one comes from no spreadsheet app and is read per cell,
 *  so it is left out (the cell shows as General). */
const MAX_FMT = 255;
/** `[Red]`, `[$€-407]`, `[h]` in a format: stops at the next `[`, so an unclosed one costs one pass, not one per `[`. */
const BRACKETS = /\[[^\][]*\]/g;

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** `n` (0 or more) rounded to `dec` decimals as Excel shows it: the number read to 15 significant digits, a half
 *  rounded up. `toFixed` rounds the binary number instead: 1.005 is 1.00499999999999989… there, so it gave 1.00 (Excel
 *  1.01), 2.675 gave 2.67 (2.68), 0.285 as 0% gave 28% (29%). */
function roundShown(n: number, dec: number): number {
  const [m, e] = n.toExponential(14).split('e');
  const shifted = Number(`${m}e${Number(e) + dec}`);
  return Math.abs(shifted) < 2 ** 53 ? Number(`${Math.round(shifted)}e${-dec}`) : n;
}

/** The text a number format section shows before and after its number: quoted text (`"K"`, `" items"`), escaped
 *  characters and plain ones such as a space. Not what formatNumber writes itself (a currency sign standing alone, the
 *  minus and brackets of a negative section, %, the commas that scale), nor padding (`_x`), fill (`*x`), colours or
 *  locales. Nothing for a section without digits. */
function textAround(section: string, cur: string | undefined): [string, string] {
  const parts: { text: string; digit?: boolean }[] = [];
  for (let i = 0; i < section.length; i++) {
    const ch = section[i]!;
    if (ch === '"') {
      const end = section.indexOf('"', i + 1);
      if (end < 0) return ['', ''];
      parts.push({ text: section.slice(i + 1, end) });
      i = end;
    } else if (ch === '[') {
      const end = section.indexOf(']', i);
      if (end < 0) return ['', ''];
      i = end;
    } else if (ch === '_' || ch === '*') i++;
    else if (ch === '0' || ch === '#' || ch === '?') parts.push({ text: '', digit: true });
    else {
      const c = ch === '\\' ? (section[++i] ?? '') : ch;
      if (!/[-+()%,.Ee]/.test(c)) parts.push({ text: c });
    }
  }
  const first = parts.findIndex((x) => x.digit);
  if (first < 0) return ['', ''];
  const last = parts.findLastIndex((x) => x.digit);
  const join = (xs: typeof parts) => {
    const t = xs.filter((x) => x.text !== cur).map((x) => x.text).join('');
    return t.trim() ? t : '';
  };
  return [join(parts.slice(0, first)), join(parts.slice(last + 1))];
}

/** A cell's number as Excel would show it with that format (the common cases: dates, times, decimals, thousands,
 *  percent, a currency sign; anything else falls back to the plain number). Pure. */
export function formatNumber(v: number, code: string | undefined, date1904 = false): string {
  const general = () => (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(11))));
  if (!code || /^general$/i.test(code) || code === '@') return general();
  const sec = code.split(';');
  const pick = v < 0 && sec[1] ? sec[1] : v === 0 && sec[2] ? sec[2] : sec[0]!;
  const bare = pick.replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(BRACKETS, '');
  // An elapsed time counts on past a day: `[h]:mm` (also `[hh]`, or after `[Red]` or `[$-409]`) is 36:00 for 1.5 days,
  // `[mm]:ss` 2160:00, `[ss]` 129600; the unit in brackets has no limit, the ones after it wrap as on a clock.
  const elapsed = /\[(h+|m+|s+)\]/i.exec(pick.replace(/"[^"]*"/g, '').replace(/\\./g, ''))?.[1];
  if (elapsed) {
    const unit = elapsed[0]!.toLowerCase();
    const total = Math.round(Math.abs(v) * 86400);
    const big = unit === 'h' ? Math.floor(total / 3600) : unit === 'm' ? Math.floor(total / 60) : total;
    const mins = unit === 'h' && /m/i.test(bare) ? `:${pad(Math.floor((total % 3600) / 60))}` : '';
    const secs = unit !== 's' && /s/i.test(bare) ? `:${pad(total % 60)}` : '';
    return `${v < 0 ? '-' : ''}${pad(big, elapsed.length)}${mins}${secs}`;
  }
  if (/[dmyhs]/i.test(bare) && !/^[#0.,%\sE+-]*$/.test(bare)) {
    // Tenths, hundredths or thousandths of a second ("mm:ss.0", built-in 47): the clock is rounded to them.
    const fracDigits = Math.min(3, /s\.(0+)/i.exec(bare)?.[1]?.length ?? 0);
    const step = 10 ** (3 - fracDigits);
    const ms = Math.round(Math.round(((date1904 ? v + 1462 : v) - 25569) * 86400000) / step) * step;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return general();
    const hasDate = /[dy]/i.test(bare) || (/m/i.test(bare) && !/[hs]/i.test(bare));
    const hasTime = /[hs]/i.test(bare);
    const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    const hour = d.getUTCHours();
    const amPm = /(\s*)AM\/PM/i.exec(bare);
    // A clock without hours ("mm:ss", built-in 45 and 47) starts at the minutes: 65 seconds is 01:05, not 00:01:05.
    const hasHour = /h/i.test(bare);
    const hours = !hasHour ? '' : amPm ? pad(hour % 12 || 12, /hh/i.test(bare) ? 2 : 1) : pad(hour);
    const minutes = hasHour ? (!amPm || /h[^a-z]*m/i.test(bare) ? `:${pad(d.getUTCMinutes())}` : '') : /m[^a-z]*s/i.test(bare) ? pad(d.getUTCMinutes(), /mm/i.test(bare) ? 2 : 1) : '';
    const seconds = /s/i.test(bare) ? `${hours || minutes ? ':' : ''}${pad(d.getUTCSeconds())}` : '';
    const fraction = fracDigits ? `.${pad(d.getUTCMilliseconds(), 3).slice(0, fracDigits)}` : '';
    const period = amPm ? amPm[1] + (hour < 12 ? 'AM' : 'PM') : '';
    const time = hours + minutes + seconds + fraction + period;
    return hasDate && hasTime ? `${date} ${time}` : hasTime ? time : date;
  }
  const pct = bare.includes('%');
  const sci = /E[+-]/i.test(bare);
  // Decimals: as many as the format has 0s after the point; `#`s after them are shown only when not zero ("0.0#":
  // 1.25 is 1.25, 1.5 is 1.5; "000.##": 5.5678 is 005.57, 5 is 005). Capped at 100: toFixed throws above, and one such
  // cell would fail the whole workbook.
  const frac = /\.([0#]+)/.exec(bare)?.[1] ?? '';
  const dec = Math.min(100, /^0+/.exec(frac)?.[0].length ?? 0);
  const maxDec = Math.min(100, Math.max(dec, frac.length));
  const thousands = /[#0],[#0]/.test(bare);
  // "00000" (a zip code), "000.0": the integer part has at least as many digits as the format has 0s before the point.
  const minInt = (/^[^.E]*/i.exec(bare)?.[0].match(/0/g) ?? []).length;
  // A comma right after the last digit of a part divides by 1,000 each ("#,##0," shows thousands, "0.0,," millions);
  // a comma between digits only separates thousands.
  const scale = [...bare.matchAll(/[0#?](,+)(?![0#?,])/g)].reduce((k, m) => k + m[1]!.length, 0);
  const n = (Math.abs(v) * (pct ? 100 : 1)) / 1000 ** scale;
  let s: string;
  if (sci) {
    // The exponent has as many digits as the format's 0s after E (1.23E+04 for "0.00E+00"); a + shows only with "E+".
    const [m, e] = n.toExponential(14).split('e');
    let mant = roundShown(Number(m), Math.max(0, dec));
    let exp = Number(e);
    if (mant >= 10) {
      mant /= 10;
      exp++;
    }
    const expDigits = /E[+-](0+)/i.exec(bare)?.[1]?.length ?? 1;
    s = `${mant.toFixed(Math.max(0, dec))}E${exp < 0 ? '-' : /E\+/i.test(bare) ? '+' : ''}${pad(Math.abs(exp), expDigits)}`;
  } else {
    s = roundShown(n, maxDec).toFixed(maxDec);
    if (maxDec > dec) s = s.replace(new RegExp(`(\\.\\d{${dec}}\\d*?)0+$`), '$1').replace(/\.$/, '');
    if (minInt > 1) {
      const [i, f] = s.split('.');
      s = i!.padStart(minInt, '0') + (f ? `.${f}` : '');
    }
    if (thousands) {
      const [i, f] = s.split('.');
      s = i!.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? `.${f}` : '');
    }
  }
  const cur = /\[\$([^\]-]+)/.exec(pick)?.[1] ?? /["]?([€$£¥₹])["]?/.exec(pick.replace(BRACKETS, ''))?.[1];
  // Text around the number stays: `0.0,"K"` is 1.2K, `0 "items"` 3 items, `"USD "#,##0` USD 1,234.
  if (pct) s += '%';
  const [before, after] = textAround(pick, cur);
  s = before + s + after;
  if (cur && !(before + after).includes(cur)) s = pick.indexOf(cur) < pick.search(/[#0]/) ? `${cur}${s}` : `${s} ${cur}`;
  const neg = v < 0 && !sec[1];
  const paren = v < 0 && sec[1] && /\(/.test(sec[1]);
  return paren ? `(${s})` : neg || (v < 0 && sec[1] && !paren && /-/.test(sec[1])) ? `-${s}` : s;
}

type XfStyle = { fmt?: string; css: string; date?: boolean; align?: string; wrap?: boolean };

/** A colour from a file only as `#rrggbb`: anything else is dropped, so nothing of the file reaches the CSS but hex digits. */
export function hex6(c: string | undefined): string | undefined {
  return c && /^#[0-9a-f]{6}$/i.test(c) ? c : undefined;
}

function rgbOf(n: XmlNode | undefined, theme: string[] = []): string | undefined {
  if (!n) return undefined;
  const rgb = n.attrs.rgb;
  if (rgb && /^[0-9a-f]{8}$/i.test(rgb)) return rgb.slice(0, 2).toUpperCase() === '00' && rgb.slice(2) === '000000' ? undefined : `#${rgb.slice(2)}`;
  if (rgb && /^[0-9a-f]{6}$/i.test(rgb)) return `#${rgb}`;
  if (n.attrs.theme !== undefined) return hex6(theme[Number(n.attrs.theme)]);
  return undefined;
}

function themeColors(zip: Zip, part: string | undefined): string[] {
  const xml = part ? zip.text(part) : undefined;
  if (!xml) return [];
  const scheme = find(parseXml(xml), 'clrScheme');
  const order = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
  return order.map((k) => {
    const n = child(scheme, k);
    const c = child(n, 'srgbClr')?.attrs.val ?? child(n, 'sysClr')?.attrs.lastClr;
    return hex6(c ? `#${c}` : undefined) ?? '';
  });
}

export function xlsxPage(name: string, buf: Buffer, shim: string): string {
  const zip = new Zip(buf);
  const wbPart = 'xl/workbook.xml';
  const wb = parseXml(zip.text(wbPart) ?? '');
  const date1904 = ['1', 'true'].includes(find(wb, 'workbookPr')?.attrs.date1904 ?? '');
  const wbRels = rels(zip, wbPart);
  const themePart = [...wbRels.values()].find((r) => r.type.endsWith('/theme'))?.target;
  const theme = themeColors(zip, themePart);
  // Spreadsheet theme indexes: 0 lt1, 1 dk1, 2 lt2, 3 dk2, then the accents.
  const shared: string[] = [];
  const ssPart = [...wbRels.values()].find((r) => r.type.endsWith('/sharedStrings'))?.target ?? 'xl/sharedStrings.xml';
  const ss = zip.text(ssPart);
  if (ss) for (const si of findAll(parseXml(ss), 'si')) shared.push(textOf(si, new Set(['rPh', 'phoneticPr'])));
  const styles: XfStyle[] = [];
  const stPart = [...wbRels.values()].find((r) => r.type.endsWith('/styles'))?.target ?? 'xl/styles.xml';
  const st = zip.text(stPart);
  if (st) {
    const t = parseXml(st);
    const fmts = new Map<number, string>();
    for (const f of findAll(find(t, 'numFmts'), 'numFmt')) if ((f.attrs.formatCode ?? '').length <= MAX_FMT) fmts.set(Number(f.attrs.numFmtId), f.attrs.formatCode ?? '');
    const fonts = kids(find(t, 'fonts'), 'font');
    const fills = kids(find(t, 'fills'), 'fill');
    for (const xf of kids(find(t, 'cellXfs'), 'xf')) {
      const id = Number(xf.attrs.numFmtId ?? 0);
      const css: string[] = [];
      const font = fonts[Number(xf.attrs.fontId ?? 0)];
      if (font && Number(xf.attrs.fontId ?? 0) !== 0) {
        if (child(font, 'b') && child(font, 'b')!.attrs.val !== '0') css.push('font-weight:600');
        if (child(font, 'i') && child(font, 'i')!.attrs.val !== '0') css.push('font-style:italic');
        if (child(font, 'u')) css.push('text-decoration:underline');
        const c = rgbOf(child(font, 'color'), theme);
        if (c && c !== '#000000') css.push(`color:${c}`);
      }
      const fill = child(fills[Number(xf.attrs.fillId ?? 0)], 'patternFill');
      if (fill && fill.attrs.patternType && fill.attrs.patternType !== 'none') {
        const c = rgbOf(child(fill, 'fgColor'), theme);
        if (c) {
          css.push(`background:${c}`);
          if (!css.some((x) => x.startsWith('color:'))) css.push('color:#1d1d1f');
        }
      }
      const al = child(xf, 'alignment');
      styles.push({
        fmt: fmts.get(id) ?? BUILTIN_FMT[id],
        date: DATE_IDS.has(id),
        css: css.join(';'),
        align: al?.attrs.horizontal,
        wrap: al?.attrs.wrapText === '1' || al?.attrs.wrapText === 'true',
      });
    }
  }
  const sheets: { name: string; html: string }[] = [];
  for (const s of findAll(find(wb, 'sheets'), 'sheet')) {
    if (s.attrs.state === 'hidden' || s.attrs.state === 'veryHidden') continue;
    const target = wbRels.get(s.attrs.id ?? '')?.target;
    const sheetName = s.attrs.name ?? 'Sheet';
    const raw = target ? zip.get(target) : undefined;
    if (!raw) {
      sheets.push({ name: sheetName, html: '<div class="empty">This sheet is a chart or is empty.</div>' });
      continue;
    }
    if (raw.length > 40 * 1024 * 1024) {
      sheets.push({ name: sheetName, html: '<div class="empty">This sheet is too big to preview. Download the file to open it.</div>' });
      continue;
    }
    sheets.push({ name: sheetName, html: sheetHtml(parseXml(raw.toString('utf8')), shared, styles, date1904) });
  }
  return tabbed(name, sheets, shim);
}

function textOf(n: XmlNode, skip: Set<string> = new Set()): string {
  let s = n.name === 't' ? n.text : '';
  for (const c of n.children) if (!skip.has(c.name)) s += textOf(c, skip);
  return s;
}

function sheetHtml(t: XmlNode, shared: string[], styles: XfStyle[], date1904: boolean): string {
  const rows = new Map<number, Map<number, Cell>>();
  const hidden: Hidden = { rows: new Set(), cols: new Set() };
  const isOn = (v: string | undefined) => v === '1' || v === 'true';
  let nRows = 0;
  let nCols = 0;
  const data = find(t, 'sheetData');
  let rowIdx = -1;
  for (const r of kids(data, 'row')) {
    rowIdx = r.attrs.r ? Number(r.attrs.r) - 1 : rowIdx + 1;
    if (rowIdx >= MAX_ROWS) {
      nRows = Math.max(nRows, rowIdx + 1);
      continue;
    }
    if (isOn(r.attrs.hidden)) hidden.rows.add(rowIdx);
    const m = new Map<number, Cell>();
    let colIdx = -1;
    for (const c of kids(r, 'c')) {
      const at = c.attrs.r ? ref(c.attrs.r) : null;
      colIdx = at ? at.col : colIdx + 1;
      const type = c.attrs.t ?? 'n';
      const v = child(c, 'v')?.text ?? '';
      const formula = child(c, 'f')?.text || undefined;
      const style = styles[Number(c.attrs.s ?? 0)];
      let text = '';
      let num = false;
      if (type === 's') text = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') text = textOf(child(c, 'is') ?? c);
      else if (type === 'b') text = v === '1' ? 'TRUE' : 'FALSE';
      else if (type === 'e' || type === 'str') text = v;
      else if (type === 'd') text = v.replace('T', ' ').replace(/(\.000)?Z?$/, '');
      else if (v !== '') {
        const n = Number(v);
        num = Number.isFinite(n);
        text = num ? formatNumber(n, style?.fmt ?? (style?.date ? 'yyyy-mm-dd' : undefined), date1904) : v;
      }
      if (!text && !style?.css) continue;
      const cls = style?.align === 'center' || style?.align === 'centerContinuous' ? 'c' : style?.align === 'right' ? 'r' : style?.align === 'left' ? 'l' : '';
      const fmt = style?.fmt ?? '';
      const isDate = !!style?.date || (/[dmyhs]/i.test(fmt.replace(/"[^"]*"|\[[^\][]*\]/g, '')) && !/^[#0.,%\sE+-]*$/.test(fmt));
      m.set(colIdx, { v: text, num: num && !cls, loc: num && !isDate, f: formula, style: style?.css || undefined, cls: [cls, style?.wrap ? 'w' : ''].filter(Boolean).join(' ') || undefined });
      if (text) nCols = Math.max(nCols, colIdx + 1);
    }
    if (m.size) {
      rows.set(rowIdx, m);
      if ([...m.values()].some((x) => x.v)) nRows = Math.max(nRows, rowIdx + 1);
    }
  }
  // One budget of cell writes for all merges and column widths together: repeated or overlapping ranges cannot add up.
  let budget = MAX_ROWS * MAX_COLS;
  const merges: { s: { row: number; col: number }; e: { row: number; col: number } }[] = [];
  for (const mc of findAll(find(t, 'mergeCells'), 'mergeCell')) {
    const [a, b] = (mc.attrs.ref ?? '').split(':');
    const s = a ? ref(a) : null;
    const e = b ? ref(b) : null;
    if (!s || !e || s.row >= MAX_ROWS || s.col >= MAX_COLS || s.row < 0 || s.col < 0) continue;
    e.row = Math.min(Math.max(e.row, s.row), MAX_ROWS - 1);
    e.col = Math.min(Math.max(e.col, s.col), MAX_COLS - 1);
    const area = (e.row - s.row + 1) * (e.col - s.col + 1);
    if (area > budget || rows.get(s.row)?.get(s.col)?.skip) continue;
    budget -= area;
    let row = rows.get(s.row);
    if (!row) rows.set(s.row, (row = new Map()));
    const first = row.get(s.col) ?? { v: '' };
    first.rs = e.row - s.row + 1;
    first.cs = e.col - s.col + 1;
    row.set(s.col, first);
    merges.push({ s, e });
    for (let r = s.row; r <= Math.min(e.row, MAX_ROWS - 1); r++) {
      let rr = rows.get(r);
      if (!rr) rows.set(r, (rr = new Map()));
      for (let c = s.col; c <= e.col; c++) if (r !== s.row || c !== s.col) rr.set(c, { v: '', skip: true });
    }
    nRows = Math.max(nRows, Math.min(e.row + 1, MAX_ROWS));
    nCols = Math.max(nCols, e.col + 1);
  }
  const widths = new Map<number, number>();
  for (const col of findAll(find(t, 'cols'), 'col')) {
    const w = Number(col.attrs.width);
    const off = isOn(col.attrs.hidden);
    if (!off && (!Number.isFinite(w) || col.attrs.customWidth === '0')) continue;
    const from = Math.max(0, Math.floor(Number(col.attrs.min)) - 1 || 0);
    if (budget <= 0) break;
    budget -= Math.max(0, Math.min(Math.floor(Number(col.attrs.max)) || 0, MAX_COLS) - from);
    for (let c = from; c < Math.min(Math.floor(Number(col.attrs.max)) || 0, MAX_COLS); c++) {
      if (off) hidden.cols.add(c);
      else widths.set(c, Math.round(w * 7 + 5));
    }
  }
  // A merge whose first cell is hidden is no merge here: its other cells show as cells of their own.
  for (const { s, e } of merges) {
    if (!hidden.rows.has(s.row) && !hidden.cols.has(s.col)) continue;
    const first = rows.get(s.row)?.get(s.col);
    if (first) {
      delete first.rs;
      delete first.cs;
    }
    for (let r = s.row; r <= e.row; r++) for (let c = s.col; c <= e.col; c++) if (r !== s.row || c !== s.col) rows.get(r)?.delete(c);
  }
  if (!nRows || !nCols) return '<div class="empty">This sheet is empty.</div>';
  return tableHtml(rows, widths, nRows, nCols, hidden);
}

// ---------- Word ----------

const DOCX_CSS = `body{background:#e9e9ee}#doc{transform-origin:0 0}#doc .docx-wrapper{background:transparent;padding:12px 0 40px}
#doc .docx-wrapper>section.docx{margin-bottom:12px;box-shadow:0 1px 4px rgba(0,0,0,.18)}#err{display:none}
@media (prefers-color-scheme:dark){body{background:#111113}}`;

/** Only links that leave nothing to run: http(s), mail, phone and anchors in the page. Pure. */
export function safeLinks(html: string): string {
  return html.replace(/\shref="([^"]*)"/gi, (m, href: string) => (/^(https?:|mailto:|tel:|#)/i.test(href.replace(/&amp;/g, '&').trim()) ? m : ''));
}

/** The Word viewer page: docx-preview lays the document out in the page as Word pages (its styles, fonts, colours,
 *  headers and footers), scaled to the pane. `lib` as for `pdfPage`. */
export function docxPage(name: string, lib: string, shim: string, size?: number): string {
  const tools = ZOOM_UI;
  const script = `<script src="${esc(lib)}jszip/dist/jszip.min.js"></script><script src="${esc(lib)}docx/dist/docx-preview.min.js"></script><script>
${ZOOM_JS}
(async function(){
const $=(id)=>document.getElementById(id);
try{
const raw=new URL(location.href);raw.search="?raw=1";raw.hash="";
const blob=await fetch(raw.href).then(r=>{if(!r.ok)throw new Error("HTTP "+r.status);return r.blob()});
const doc=$("doc");
await window.docx.renderAsync(blob,doc,undefined,{className:"docx",inWrapper:true,breakPages:true,useBase64URL:true,renderComments:false,renderAltChunks:false,experimental:false});
for(const a of doc.querySelectorAll("a[href]")){if(!/^(https?:|mailto:|tel:|#)/i.test(a.getAttribute("href").trim()))a.removeAttribute("href");else if(!/^#/.test(a.getAttribute("href")))a.target="_blank";}
for(const s of doc.querySelectorAll("script,iframe,object,embed"))s.remove();
// Word writes bullets as Symbol/Wingdings private-use characters; without those fonts they show as nothing.
const PUA={"\uf0b7":"\u2022","\uf0a7":"\u25aa","\uf076":"\u2756","\uf0d8":"\u27a2","\uf0fc":"\u2713","\uf06e":"\u25a0","\uf0a8":"\u25cb"};
for(const st of document.querySelectorAll("style"))if(/[\uf000-\uf0ff]/.test(st.textContent))st.textContent=st.textContent.replace(/[\uf000-\uf0ff]/g,(c)=>PUA[c]||"\u2022");
const width=()=>Math.max(...[...doc.querySelectorAll("section.docx")].map(s=>s.offsetWidth),1);
wireZoom((s)=>{doc.style.zoom=s;},()=>Math.min(1.5,(document.documentElement.clientWidth-16)/width()));
}catch(e){const n=$("err");n.style.display="block";n.textContent="This document could not be shown: "+(e&&e.message||e);}
})();
</script>`;
  return withMeta(shell(name, `${bar(name, tools)}<div class="note" id="err"></div><div id="doc"></div>${script}`, shim, DOCX_CSS), name, size);
}

// ---------- PowerPoint ----------

const SLIDE_CSS = `body{background:#e9e9ee}.slides{padding:14px;display:flex;flex-direction:column;align-items:center;gap:14px}
.sw{position:relative;width:var(--sw,100%);flex:none}.slides{overflow-x:auto}
.slide{position:relative;width:100%;background:#fff;color:#000;box-shadow:0 1px 4px rgba(0,0,0,.18);overflow:hidden;container-type:inline-size}
.slide .sh{position:absolute;display:flex;flex-direction:column;overflow:hidden}.slide .sh.ctr{justify-content:center}.slide .sh.b{justify-content:flex-end}
.slide p{margin:0;line-height:1.15;white-space:pre-wrap;overflow-wrap:break-word}.slide .pic{position:absolute;background-size:100% 100%;background-repeat:no-repeat}
.slide .sh.chart svg{width:100%;height:100%;display:block}.slide .sh.chart .empty{font-size:1.2cqw;color:#777;padding:1cqw}
.slide table{border-collapse:collapse;width:100%;height:100%}.slide td{border:1px solid #bbb;padding:.3cqw .6cqw;vertical-align:top}
.sw .num{position:absolute;right:8px;bottom:8px;font-size:11px;line-height:1;color:#fff;background:rgba(40,40,44,.78);border-radius:4px;padding:4px 7px;pointer-events:none}
@media (prefers-color-scheme:dark){body{background:#111113}}`;

const IMG_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.webp': 'image/webp' };

type Rels = ReturnType<typeof rels>;
type Box = { x: number; y: number; w: number; h: number };
type Ph = { box?: Box; size?: number; anchor?: string; algn?: string; color?: string };

function xfrmOf(n: XmlNode | undefined): Box | undefined {
  const x = n && (n.name === 'xfrm' ? n : child(child(n, 'spPr') ?? child(n, 'grpSpPr') ?? n, 'xfrm'));
  const off = child(x, 'off');
  const ext = child(x, 'ext');
  if (!off || !ext) return undefined;
  return { x: Number(off.attrs.x), y: Number(off.attrs.y), w: Number(ext.attrs.cx), h: Number(ext.attrs.cy) };
}

export function pptxPage(name: string, buf: Buffer, shim: string): string {
  const zip = new Zip(buf);
  const presPart = 'ppt/presentation.xml';
  const pres = parseXml(zip.text(presPart) ?? '');
  const sz = find(pres, 'sldSz');
  const cx = Number(sz?.attrs.cx) || 12192000;
  const cy = Number(sz?.attrs.cy) || 6858000;
  const presRels = rels(zip, presPart);
  const slideParts = findAll(find(pres, 'sldIdLst'), 'sldId')
    .map((s) => presRels.get(s.attrs.id ?? '')?.target)
    .filter((p): p is string => !!p && zip.has(p));
  const cache = new Map<string, { tree: XmlNode; rels: Rels }>();
  const load = (part: string) => {
    let hit = cache.get(part);
    if (!hit) cache.set(part, (hit = { tree: parseXml(zip.text(part) ?? ''), rels: rels(zip, part) }));
    return hit;
  };
  let out = '';
  const pics = Object.assign(new Map(), { bytes: 0 }) as Pics;
  slideParts.forEach((part, i) => {
    out += '<div class="sw">';
    try {
      out += slideHtml(zip, part, load, cx, cy, pics);
    } catch (e) {
      out += `<div class="slide" style="aspect-ratio:${cx}/${cy}"><div class="empty">This slide could not be read (${esc((e as Error).message)}).</div></div>`;
    }
    out += `<div class="num">${i + 1} / ${slideParts.length}</div></div>`;
  });
  if (!slideParts.length) return shell(name, `${bar(name)}<div class="empty">This presentation has no slides.</div>`, shim, SLIDE_CSS);
  // 100 % is the slide at 96 dpi (a 16:9 slide: 1280 px wide); text sizes follow the slide's width (cqw).
  const natural = Math.round(cx / 9525);
  const script = `<script>${ZOOM_JS}
(function(){const w=document.getElementById("slides");
wireZoom((s)=>{w.style.setProperty("--sw",Math.round(${natural}*s)+"px")},()=>Math.min(1.5,(document.documentElement.clientWidth-28)/${natural}));})();
</script>`;
  return shell(name, `${bar(name, ZOOM_UI)}<div class="slides" id="slides">${out}</div>${script}`, shim, SLIDE_CSS + [...pics.values()].map((x) => x.css).join(''));
}

/** A theme font as a CSS stack, with metric-compatible free fonts after the Office ones. Pure. */
export function fontStack(face: string): string {
  const alt: Record<string, string> = { calibri: 'Carlito', 'calibri light': 'Carlito', cambria: 'Caladea', arial: 'Liberation Sans', 'times new roman': 'Liberation Serif', 'courier new': 'Liberation Mono' };
  const extra = alt[face.toLowerCase()];
  // Font names only of letters, digits, spaces, dots and dashes, in single quotes: nothing else of the file gets into the CSS.
  const clean = face.replace(/[^\p{L}\p{N} .-]/gu, '').trim().slice(0, 64);
  return [clean, extra, '-apple-system', 'Segoe UI', 'Helvetica', 'Arial', 'sans-serif'].filter(Boolean).map((f) => (/^[\w-]+$/.test(f!) ? f : `'${f}'`)).join(',');
}

/** A colour with its DrawingML modifiers (lumMod, lumOff, tint, shade, alpha is ignored). Pure. */
export function withMods(hex: string, n: XmlNode): string {
  if (!hex6(hex)) return '';
  let [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  if (![r, g, b].every(Number.isFinite)) return '';
  const v = (name: string) => {
    const m = child(n, name)?.attrs.val;
    return m === undefined ? undefined : Number(m) / 100000;
  };
  const tint = v('tint');
  const shade = v('shade');
  if (tint !== undefined) [r, g, b] = [r, g, b].map((c) => c * tint + (1 - tint)) as [number, number, number];
  if (shade !== undefined) [r, g, b] = [r, g, b].map((c) => c * shade) as [number, number, number];
  const mod = v('lumMod');
  const off = v('lumOff');
  if (mod !== undefined || off !== undefined) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    let l = (max + min) / 2;
    const d = max - min;
    const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    let h = 0;
    if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    if (h < 0) h += 6;
    l = Math.min(1, Math.max(0, l * (mod ?? 1) + (off ?? 0)));
    const c = (1 - Math.abs(2 * l - 1)) * sat;
    const x = c * (1 - Math.abs((h % 2) - 1));
    const m = l - c / 2;
    const [r1, g1, b1] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
    [r, g, b] = [r1 + m, g1 + m, b1 + m];
  }
  return `#${[r, g, b].map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/** Pictures of a deck: each once, as a CSS class with its data, with a cap on their bytes for the whole page. */
type Pics = Map<string, { cls: string; css: string }> & { bytes: number };
const MAX_PIC_BYTES = 40 * 1024 * 1024;

function slideHtml(zip: Zip, part: string, load: (p: string) => { tree: XmlNode; rels: Rels }, cx: number, cy: number, pics: Pics): string {
  const slide = load(part);
  const layoutPart = [...slide.rels.values()].find((r) => r.type.endsWith('/slideLayout'))?.target;
  const layout = layoutPart ? load(layoutPart) : undefined;
  const masterPart = layout ? [...layout.rels.values()].find((r) => r.type.endsWith('/slideMaster'))?.target : undefined;
  const master = masterPart ? load(masterPart) : undefined;
  const themePart = master ? [...master.rels.values()].find((r) => r.type.endsWith('/theme'))?.target : undefined;
  const t = themeColors(zip, themePart);
  const scheme: Record<string, string> = { lt1: t[0]!, dk1: t[1]!, lt2: t[2]!, dk2: t[3]!, accent1: t[4]!, accent2: t[5]!, accent3: t[6]!, accent4: t[7]!, accent5: t[8]!, accent6: t[9]!, hlink: t[10]!, folHlink: t[11]! };
  scheme.tx1 = scheme.dk1!;
  scheme.bg1 = scheme.lt1!;
  scheme.tx2 = scheme.dk2!;
  scheme.bg2 = scheme.lt2!;
  const color = (n: XmlNode | undefined): string | undefined => {
    const f = n && (n.name === 'solidFill' ? n : child(n, 'solidFill'));
    if (!f) return undefined;
    const s = child(f, 'srgbClr');
    if (s?.attrs.val) return withMods(`#${s.attrs.val}`, s) || undefined;
    const sc = child(f, 'schemeClr');
    if (sc?.attrs.val && scheme[sc.attrs.val]) return withMods(scheme[sc.attrs.val]!, sc) || undefined;
    return undefined;
  };
  // The theme's fonts: headings (major) and body (minor).
  const themeTree = themePart ? parseXml(zip.text(themePart) ?? '') : undefined;
  const major = child(find(themeTree, 'majorFont'), 'latin')?.attrs.typeface;
  const minor = child(find(themeTree, 'minorFont'), 'latin')?.attrs.typeface;
  const family = (f: string | undefined) => (f ? `font-family:${fontStack(f)}` : '');
  // Placeholders of the layout and master: their place and default text size, by idx and by type.
  const masterStyles = find(master?.tree, 'txStyles');
  const defSize = (kind: string, lvl: number): number | undefined => {
    const st = child(masterStyles, kind === 'title' ? 'titleStyle' : kind === 'other' ? 'otherStyle' : 'bodyStyle');
    const v = child(child(st, `lvl${lvl + 1}pPr`), 'defRPr')?.attrs.sz;
    return v ? Number(v) : undefined;
  };
  const defColor = (kind: string): string | undefined =>
    color(child(child(child(masterStyles, kind === 'title' ? 'titleStyle' : 'bodyStyle'), 'lvl1pPr'), 'defRPr'));
  const defAlgn = (kind: string, lvl: number): string | undefined =>
    child(child(masterStyles, kind === 'title' ? 'titleStyle' : kind === 'other' ? 'otherStyle' : 'bodyStyle'), `lvl${lvl + 1}pPr`)?.attrs.algn;
  const phs = (tree: XmlNode | undefined) => {
    const byIdx = new Map<string, Ph>();
    const byType = new Map<string, Ph>();
    for (const sp of findAll(find(tree, 'spTree'), 'sp')) {
      const ph = find(child(sp, 'nvSpPr'), 'ph');
      if (!ph) continue;
      const info: Ph = { box: xfrmOf(sp), anchor: find(child(sp, 'txBody'), 'bodyPr')?.attrs.anchor };
      const s = find(find(child(sp, 'txBody'), 'lstStyle'), 'defRPr')?.attrs.sz;
      if (s) info.size = Number(s);
      const al = find(find(child(sp, 'txBody'), 'lstStyle'), 'lvl1pPr')?.attrs.algn;
      if (al) info.algn = al;
      const c = color(find(find(child(sp, 'txBody'), 'lstStyle'), 'defRPr'));
      if (c) info.color = c;
      if (ph.attrs.idx) byIdx.set(ph.attrs.idx, info);
      byType.set(ph.attrs.type ?? 'body', info);
    }
    return { byIdx, byType };
  };
  const lay = phs(layout?.tree);
  const mas = phs(master?.tree);
  const lookup = (ph: XmlNode): Ph => {
    const type = ph.attrs.type ?? 'body';
    const alt = type === 'ctrTitle' ? 'title' : type === 'subTitle' ? 'body' : type;
    const pick = (k: 'box' | 'size' | 'anchor' | 'algn' | 'color') =>
      (ph.attrs.idx ? lay.byIdx.get(ph.attrs.idx)?.[k] : undefined) ?? lay.byType.get(type)?.[k] ?? lay.byType.get(alt)?.[k] ?? mas.byType.get(type)?.[k] ?? mas.byType.get(alt)?.[k];
    return { box: pick('box') as Box | undefined, size: pick('size') as number | undefined, anchor: pick('anchor') as string | undefined, algn: pick('algn') as string | undefined, color: pick('color') as string | undefined };
  };
  const fs = (hundredths: number) => `${((hundredths / 100) * 12700 * 100) / cx}cqw`;
  const pct = (b: Box) => `left:${(b.x / cx) * 100}%;top:${(b.y / cy) * 100}%;width:${(b.w / cx) * 100}%;height:${(b.h / cy) * 100}%`;

  const paras = (body: XmlNode | undefined, kind: string, phSize: number | undefined, bullets: boolean, phAlgn?: string): string => {
    if (!body) return '';
    let h = '';
    const listSize = find(child(body, 'lstStyle'), 'defRPr')?.attrs.sz;
    for (const p of kids(body, 'p')) {
      const pPr = child(p, 'pPr');
      const lvl = Number(pPr?.attrs.lvl ?? 0);
      const algn = pPr?.attrs.algn ?? find(child(body, 'lstStyle'), `lvl${lvl + 1}pPr`)?.attrs.algn ?? phAlgn ?? (kind === 'other' ? undefined : defAlgn(kind, lvl));
      const base = Number(listSize ?? phSize ?? defSize(kind, lvl) ?? 1800);
      let inner = '';
      let first: number | undefined;
      for (const r of p.children) {
        if (r.name === 'br') {
          inner += '\n';
          continue;
        }
        if (r.name !== 'r' && r.name !== 'fld') continue;
        const rPr = child(r, 'rPr');
        const size = rPr?.attrs.sz ? Number(rPr.attrs.sz) : base;
        first ??= size;
        const css: string[] = [];
        if (size !== base) css.push(`font-size:${fs(size)}`);
        if (rPr?.attrs.b === '1') css.push('font-weight:700');
        if (rPr?.attrs.i === '1') css.push('font-style:italic');
        if (rPr?.attrs.u && rPr.attrs.u !== 'none') css.push('text-decoration:underline');
        const c = color(rPr);
        if (c) css.push(`color:${c}`);
        const text = esc(child(r, 't')?.text ?? '');
        inner += css.length ? `<span style="${esc(css.join(';'))}">${text}</span>` : text;
      }
      const hasBullet = bullets && inner.trim() && !child(pPr, 'buNone') && kind !== 'title';
      const bu = child(pPr, 'buChar')?.attrs.char;
      const end = child(p, 'endParaRPr')?.attrs.sz;
      const style = [`font-size:${fs(first ?? (end ? Number(end) : base))}`, algn === 'ctr' ? 'text-align:center' : algn === 'r' ? 'text-align:right' : algn === 'just' ? 'text-align:justify' : '', lvl || hasBullet ? `padding-left:${lvl * 3 + (hasBullet ? 2 : 0)}cqw;text-indent:${hasBullet ? -1.6 : 0}cqw` : ''].filter(Boolean).join(';');
      h += `<p style="${esc(style)}">${hasBullet ? `${esc(bu ?? '•')} ` : ''}${inner || '&#8203;'}</p>`;
    }
    return h;
  };

  const walk = (tree: XmlNode | undefined, partRels: Rels, map: (b: Box) => Box, isSlide: boolean): string => {
    let h = '';
    for (const n of tree?.children ?? []) {
      if (n.name === 'sp') {
        const ph = find(child(n, 'nvSpPr'), 'ph');
        // A layout's or master's placeholders are empty frames on the slide itself; only their other shapes show.
        if (!isSlide && ph) continue;
        const info = ph ? lookup(ph) : {};
        const box = xfrmOf(n) ?? info.box;
        const body = child(n, 'txBody');
        const fill = color(child(n, 'spPr'));
        if (!box || (!body && !fill)) continue;
        const kind = ph ? (/title/i.test(ph.attrs.type ?? '') ? 'title' : 'body') : 'other';
        const anchor = find(body, 'bodyPr')?.attrs.anchor ?? info.anchor ?? (kind === 'title' ? 'ctr' : 't');
        const text = paras(body, kind, info.size, !!ph && kind === 'body' && ph.attrs.type !== 'subTitle' && ph.attrs.type !== 'ctrTitle', info.algn);
        // A shape's own text colour from its style (e.g. white on a filled shape).
        const fontRef = child(child(n, 'style'), 'fontRef');
        const fontColor = (fontRef ? color({ name: 'solidFill', attrs: {}, text: '', children: fontRef.children }) : undefined) ?? info.color ?? (ph ? defColor(kind) : undefined);
        if (!text.replace(/<[^>]+>|&#8203;/g, '').trim() && !fill) continue;
        h += `<div class="sh${anchor === 'ctr' ? ' ctr' : anchor === 'b' ? ' b' : ''}" style="${esc(`${pct(map(box))}${fill ? `;background:${fill}` : ''}${fontColor ? `;color:${fontColor}` : ''};${family(kind === 'title' ? major : minor)};padding:${(91440 / cx) * 100}cqw ${(91440 / cx) * 100 * 1.4}cqw`)}">${text}</div>`;
      } else if (n.name === 'pic') {
        const box = xfrmOf(n);
        const id = find(child(n, 'blipFill'), 'blip')?.attrs.embed;
        const target = id ? partRels.get(id) : undefined;
        if (!box || !target || target.external) continue;
        const type = IMG_TYPES[path.extname(target.target).toLowerCase()];
        const data = type ? zip.get(target.target) : undefined;
        if (!data || data.length > 15 * 1024 * 1024) continue;
        // Each picture goes into the page once (a class), however many slides show it (a logo on the master).
        let pic = pics.get(target.target);
        if (!pic) {
          if (pics.bytes + data.length > MAX_PIC_BYTES) continue;
          pics.bytes += data.length;
          pics.set(target.target, (pic = { cls: `im${pics.size}`, css: `.${`im${pics.size}`}{background-image:url(data:${type};base64,${data.toString('base64')})}` }));
        }
        h += `<div class="pic ${pic.cls}" style="${esc(pct(map(box)))}"></div>`;
      } else if (n.name === 'graphicFrame') {
        const box = xfrmOf(child(n, 'xfrm'));
        // A chart: its own part, drawn from the values it keeps (pptxchart.ts).
        const chartRef = find(child(n, 'graphic'), 'chart')?.attrs.id;
        const chartPart = chartRef ? partRels.get(chartRef) : undefined;
        if (box && chartPart && !chartPart.external && zip.has(chartPart.target)) {
          const chart = readChart(parseXml(zip.text(chartPart.target) ?? ''), (x) => color(x && (x.name === 'solidFill' ? x : child(x, 'solidFill'))));
          const palette = [scheme.accent1, scheme.accent2, scheme.accent3, scheme.accent4, scheme.accent5, scheme.accent6].filter((c): c is string => !!hex6(c));
          h += `<div class="sh chart" style="${esc(pct(map(box)))}">${chart ? chartSvg(chart, box.w, box.h, palette) : '<div class="empty">This chart type is not shown here.</div>'}</div>`;
          continue;
        }
        const tbl = find(n, 'tbl');
        if (!box || !tbl) continue;
        let t = '<table>';
        for (const tr of kids(tbl, 'tr')) {
          t += '<tr>';
          for (const tc of kids(tr, 'tc')) {
            if (tc.attrs.hMerge === '1' || tc.attrs.vMerge === '1') continue;
            const n = (v: string | undefined) => Math.min(100, Math.max(1, Math.floor(Number(v)) || 1));
            const span = `${tc.attrs.gridSpan ? ` colspan="${n(tc.attrs.gridSpan)}"` : ''}${tc.attrs.rowSpan ? ` rowspan="${n(tc.attrs.rowSpan)}"` : ''}`;
            const bg = color(child(tc, 'tcPr'));
            t += `<td${span}${bg ? ` style="background:${esc(bg)}"` : ''}>${paras(child(tc, 'txBody'), 'other', 1400, false)}</td>`;
          }
          t += '</tr>';
        }
        h += `<div class="sh" style="${esc(pct(map(box)))}">${t}</table></div>`;
      } else if (n.name === 'grpSp') {
        const x = child(child(n, 'grpSpPr'), 'xfrm');
        const off = child(x, 'off');
        const ext = child(x, 'ext');
        const choff = child(x, 'chOff');
        const chext = child(x, 'chExt');
        const sx = ext && chext && Number(chext.attrs.cx) ? Number(ext.attrs.cx) / Number(chext.attrs.cx) : 1;
        const sy = ext && chext && Number(chext.attrs.cy) ? Number(ext.attrs.cy) / Number(chext.attrs.cy) : 1;
        const inner = (b: Box): Box =>
          map({ x: Number(off?.attrs.x ?? 0) + (b.x - Number(choff?.attrs.x ?? 0)) * sx, y: Number(off?.attrs.y ?? 0) + (b.y - Number(choff?.attrs.y ?? 0)) * sy, w: b.w * sx, h: b.h * sy });
        h += walk(n, partRels, inner, isSlide);
      }
    }
    return h;
  };
  const bgOf = (tree: XmlNode | undefined) => color(find(find(tree, 'bg'), 'bgPr'));
  const bg = bgOf(slide.tree) ?? bgOf(layout?.tree) ?? bgOf(master?.tree);
  const id = (b: Box) => b;
  // The master's and the layout's own shapes (logos, bars) under the slide's, unless the slide hides them.
  const showMaster = find(slide.tree, 'sld')?.attrs.showMasterSp !== '0';
  let body = '';
  if (showMaster && master) body += walk(find(master.tree, 'spTree'), master.rels, id, false);
  if (showMaster && layout) body += walk(find(layout.tree, 'spTree'), layout.rels, id, false);
  body += walk(find(slide.tree, 'spTree'), slide.rels, id, true);
  return `<div class="slide" style="${esc(`aspect-ratio:${cx}/${cy}${bg ? `;background:${bg}` : ''};${family(minor)}`)}">${body}</div>`;
}

// ---------- the rest ----------

export function legacyPage(name: string, shim: string): string {
  const ext = path.extname(name).toLowerCase();
  const modern: Record<string, string> = { '.doc': '.docx', '.xls': '.xlsx', '.ppt': '.pptx' };
  const hint = modern[ext] ? ` Saved as ${modern[ext]}, it shows here.` : '';
  return shell(name, `${bar(name)}<div class="empty">${esc(name)} can't be previewed here.${hint}</div>`, shim);
}

export function failedPage(name: string, why: string, shim: string): string {
  return shell(name, `${bar(name)}<div class="empty">${esc(name)} could not be read: ${esc(why)}</div>`, shim);
}

/** The page for an Office or CSV file's bytes (PDF has its own, `pdfPage`). Never throws: a broken file gets a page that says so. */
export async function documentPage(kind: string, name: string, buf: Buffer, shim: string): Promise<string> {
  let html: string;
  try {
    if (kind === 'xlsx') html = xlsxPage(name, buf, shim);
    else if (kind === 'pptx') html = pptxPage(name, buf, shim);
    else if (kind === 'csv' || kind === 'tsv') {
      const encoding = buf[0] === 0xff && buf[1] === 0xfe ? 'utf-16le'
        : buf[0] === 0xfe && buf[1] === 0xff ? 'utf-16be' : 'utf-8';
      const decoder = new TextDecoder(encoding, { ignoreBOM: true }); // guessSep and delimitedPage already strip the mark.
      const sep = kind === 'tsv' ? '\t' : guessSep(decoder.decode(buf.subarray(0, 4096)));
      html = delimitedPage(name, decoder.decode(buf), sep, shim);
    } else html = legacyPage(name, shim);
  } catch (e) {
    html = failedPage(name, (e as Error).message || String(e), shim);
  }
  return withMeta(html, name, buf.length);
}

/** A CSV's separator: comma, semicolon (Excel in many countries) or tab. */
export function guessSep(head: string): string {
  // Remove quoted fields before splitting into records, including a field cut short by the sample boundary.
  const unquoted = head.replace(/^\uFEFF/, '').replace(/(^|[,;\t\r\n])"(?:[^"]|"")*(?:"|$)/g, '$1');
  const rows = unquoted.split(/\r\n?|\n/).slice(0, 5).filter(Boolean);
  const line = rows.join('\n');
  const count = (c: string) => line.split(c).length - 1;
  const separators = [',', ';', '\t'].sort((a, b) => count(b) - count(a));
  const best = separators[0]!;
  // Decimal commas can outnumber the separators but be absent from the header.
  // Only override the frequency guess if one separator gives every record the same width.
  if (rows.length > 1 && !rows[0]!.includes(best)) {
    const consistent = separators.filter((sep) => {
      const width = rows[0]!.split(sep).length;
      return width > 1 && rows.every((row) => row.split(sep).length === width);
    });
    if (consistent.length === 1) return consistent[0]!;
  }
  return count(best) ? best : ',';
}
