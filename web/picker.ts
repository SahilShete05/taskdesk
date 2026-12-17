// Element picker for the preview next to the chat, like the one of the Claude desktop app: the person points at an
// element of the page, clicks it, and the reply box gets it as an image chip (its screenshot) plus a short description
// the agent reads (selector, component and source file when the page tells, size, main styles, HTML).
//
// `pickInPage` runs inside the previewed page (the desktop app's <webview> runs it with executeJavaScript; Taskdesk's
// own file previews load it through their bridge script, previewbridge.ts). It must stay self-contained: no imports,
// no helpers outside its body, only DOM APIs that a strict Content-Security-Policy allows (no innerHTML, no inline
// <style>: the overlay is styled through CSSOM and constructed style sheets).
//
// The rest is pure and tested (picker.test.ts): the block in the message, and reading it back for the chat.

/** One picked element, as the page saw it. All coordinates are CSS pixels of the page's viewport. */
export type Picked = {
  url: string;
  title: string;
  tag: string;
  id?: string;
  classes: string[];
  /** A CSS selector that finds exactly this element in the page (as far as the page allows). */
  selector: string;
  /** The way down to it, short: "main > section.hero > div.card > button.btn". */
  path: string;
  text: string;
  /** The element's HTML, cut when long (its children then only counted). */
  html: string;
  role?: string;
  label?: string;
  rect: Box;
  /** The part of it that is in view (what the screenshot shows); null when it is out of view. */
  visible: Box | null;
  viewport: { width: number; height: number };
  dpr: number;
  /** Computed styles that matter for UI work, without the defaults. */
  styles: Record<string, string>;
  component?: Component;
  /** Inside a frame of another site: the frame's address (its inside cannot be read, the frame itself is picked). */
  frame?: string;
  /** ⇧-click: the person picks more after this one. */
  more?: boolean;
  /** The person's comment on it (the preview's comment field), when it has no screenshot to stand next to in the text. */
  comment?: string;
  /** An area the person marked by dragging (in the viewport). The element is the smallest one around it. */
  area?: Box;
};
export type Box = { x: number; y: number; width: number; height: number };
export type Component = {
  framework: 'react' | 'vue' | 'svelte' | 'angular';
  /** The nearest component, then its parents (at most 4 names in all). */
  chain: string[];
  /** Where the element is written in the source, when the page's dev build says it. */
  file?: string;
  line?: number;
  column?: number;
  /** The place is in the served, compiled module (this address) and no source map led back to the source. */
  compiled?: string;
};

/** Options for the page script. `stop`: only end a running pick (the person pressed the button again). */
export type PickOptions = { stop?: boolean; accent?: string };

/**
 * Runs in the page. Resolves with the picked element when the person clicks one (⇧-click: `more`), or the area they
 * mark by dragging (`area`, with the smallest element around it), or null when they press Esc or Taskdesk stops it
 * (`{stop: true}`). One pick runs at a time; a new one ends the old one.
 */
export function pickInPage(opts: PickOptions = {}): Promise<Picked | null> {
  type W = Window & { __taskdeskPick?: { cancel: () => void } };
  const w = window as W;
  w.__taskdeskPick?.cancel();
  if (opts.stop) return Promise.resolve(null);
  const accent = opts.accent || '#2f6feb';
  const doc = document;

  // The overlay: a box and a label in a shadow root on <html>, never in the page's own tree or styles.
  const host = doc.createElement('taskdesk-picker');
  const root = host.attachShadow({ mode: 'closed' });
  Object.assign(host.style, { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '2147483647', display: 'block' });
  const box = doc.createElement('div');
  Object.assign(box.style, {
    position: 'fixed', border: `2px solid ${accent}`, background: 'rgba(47,111,235,.12)', borderRadius: '2px',
    boxSizing: 'border-box', display: 'none', transition: 'all 60ms ease-out',
  });
  const tag = doc.createElement('div');
  Object.assign(tag.style, {
    position: 'fixed', display: 'none', font: '600 11px/1.3 -apple-system, system-ui, sans-serif', color: '#fff',
    background: accent, padding: '3px 6px', borderRadius: '4px', whiteSpace: 'nowrap', maxWidth: '70vw',
    overflow: 'hidden', textOverflow: 'ellipsis', boxShadow: '0 1px 4px rgba(0,0,0,.25)',
  });
  // A marked area: a dashed frame while the person drags.
  const mark = doc.createElement('div');
  Object.assign(mark.style, {
    position: 'fixed', border: `1.5px dashed ${accent}`, background: 'rgba(47,111,235,.06)', boxSizing: 'border-box', display: 'none',
  });
  root.append(box, tag, mark);
  doc.documentElement.append(host);
  // The crosshair over the whole page: a constructed sheet (allowed under a strict CSP, unlike an inline <style>).
  let cursor: CSSStyleSheet | null = null;
  try {
    cursor = new CSSStyleSheet();
    cursor.replaceSync('*, *::before, *::after { cursor: crosshair !important; }');
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, cursor];
  } catch {
    cursor = null;
  }

  let current: Element | null = null;
  // ↑ goes to the parent; ↓ back down the way ↑ came.
  const down: Element[] = [];

  /** The deepest element under the point: into open shadow roots and frames of the same site. */
  const deepest = (x: number, y: number): { el: Element | null; dx: number; dy: number; frame?: string } => {
    let d: Document | ShadowRoot = doc;
    let dx = 0;
    let dy = 0;
    let el: Element | null = null;
    for (let i = 0; i < 20; i++) {
      const next: Element | null = d.elementFromPoint(x - dx, y - dy);
      if (!next || next === el || next === host) break;
      el = next;
      if (el.shadowRoot && el.shadowRoot.mode === 'open') {
        d = el.shadowRoot;
        continue;
      }
      if (el instanceof HTMLIFrameElement || el instanceof HTMLFrameElement) {
        let inner: Document | null = null;
        try {
          inner = el.contentDocument;
        } catch {
          inner = null;
        }
        if (!inner) return { el, dx, dy, frame: el.src || 'a frame' };
        const r = el.getBoundingClientRect();
        dx += r.left + el.clientLeft;
        dy += r.top + el.clientTop;
        d = inner;
        continue;
      }
      break;
    }
    return { el, dx, dy };
  };

  // Where each element's own frame sits in the top page (an element in a frame of the same site).
  const offsets = new WeakMap<Element, { dx: number; dy: number; frame?: string }>();
  const rectOf = (el: Element): Box => {
    const r = el.getBoundingClientRect();
    const o = offsets.get(el) ?? { dx: 0, dy: 0 };
    return { x: r.left + o.dx, y: r.top + o.dy, width: r.width, height: r.height };
  };

  const short = (el: Element) => {
    let s = el.tagName.toLowerCase();
    if (el.id && el.id.length < 40) s += `#${el.id}`;
    const cls = Array.from(el.classList).filter((c) => c.length < 32).slice(0, 2);
    if (cls.length) s += `.${cls.join('.')}`;
    return s;
  };

  const draw = () => {
    if (!current) {
      box.style.display = tag.style.display = 'none';
      return;
    }
    const r = rectOf(current);
    Object.assign(box.style, { display: 'block', left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` });
    const comp = componentOf(current);
    tag.textContent = `${comp ? `<${comp.chain[0]}> ` : ''}${short(current)}  ${Math.round(r.width)}×${Math.round(r.height)}`;
    tag.style.display = 'block';
    const above = r.y > 24;
    tag.style.left = `${Math.max(2, Math.min(r.x, innerWidth - 200))}px`;
    tag.style.top = `${above ? r.y - 22 : Math.min(innerHeight - 22, r.y + r.height + 4)}px`;
  };

  const setCurrent = (el: Element | null, keep = false) => {
    if (!keep) down.length = 0;
    current = el;
    draw();
  };

  // ---- what the agent reads ----

  const unique = (d: Document | ShadowRoot, sel: string) => {
    try {
      return d.querySelectorAll(sel).length === 1;
    } catch {
      return false;
    }
  };
  // Class names a build tool makes up (css-1x2y3z, sc-abc, jsx-123, svelte-xyz, hashed modules) say nothing.
  const madeUp = (c: string) => /^(css|sc|jsx|svelte|emotion|tw)-[\w-]+$/i.test(c) || /_[a-z0-9]{5,}$/i.test(c) || /\d{3,}/.test(c);
  const esc = (s: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s.replace(/[^\w-]/g, (m) => `\\${m}`));
  const selectorOf = (el: Element): string => {
    const d = el.getRootNode() as Document | ShadowRoot;
    if (el.id && unique(d, `#${esc(el.id)}`)) return `#${esc(el.id)}`;
    const parts: string[] = [];
    for (let e: Element | null = el; e && e.nodeType === 1 && e.tagName !== 'HTML'; e = e.parentElement) {
      if (e !== el && e.id && unique(d, `#${esc(e.id)}`)) {
        parts.unshift(`#${esc(e.id)}`);
        break;
      }
      let p = e.tagName.toLowerCase();
      let test: [string, string] | null = null;
      for (const a of ['data-testid', 'data-test', 'data-cy']) {
        const v = e.getAttribute(a);
        if (v) {
          test = [a, v];
          break;
        }
      }
      if (test) p += `[${test[0]}="${test[1].replace(/[\\"]/g, '\\$&')}"]`;
      else {
        const cls = Array.from(e.classList).filter((c) => /^[a-zA-Z_-][\w-]*$/.test(c) && c.length < 40 && !madeUp(c)).slice(0, 2);
        if (cls.length) p += `.${cls.map(esc).join('.')}`;
        const parent = e.parentElement;
        if (parent) {
          const same = Array.from(parent.children).filter((s) => s.tagName === e!.tagName);
          if (same.length > 1) p += `:nth-of-type(${same.indexOf(e) + 1})`;
        }
      }
      parts.unshift(p);
      const sel = parts.join(' > ');
      if (unique(d, sel)) return sel;
    }
    return parts.join(' > ');
  };

  const pathOf = (el: Element) => {
    const out: string[] = [];
    for (let e: Element | null = el; e && e.tagName !== 'HTML' && e.tagName !== 'BODY' && out.length < 6; e = e.parentElement) out.unshift(short(e));
    return out.join(' > ');
  };

  const textOf = (el: Element) => {
    const t = ((el as HTMLElement).innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
    return t.length > 300 ? `${t.slice(0, 300)}…` : t;
  };

  const htmlOf = (el: Element) => {
    const full = el.outerHTML;
    if (full.length <= 1500) return full;
    // Long: the opening tag, how many children, the closing tag.
    const open = full.slice(0, full.indexOf('>') + 1);
    const n = el.children.length;
    const tagName = el.tagName.toLowerCase();
    return `${open.length > 600 ? `${open.slice(0, 600)}…>` : open}…${n ? ` ${n} child element${n === 1 ? '' : 's'}` : ''} …</${tagName}>`;
  };

  const STYLE_KEYS = [
    'display', 'position', 'width', 'height', 'margin', 'padding', 'gap', 'flex-direction', 'justify-content', 'align-items',
    'grid-template-columns', 'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-align', 'color',
    'background-color', 'background-image', 'border', 'border-radius', 'box-shadow', 'opacity', 'overflow', 'z-index',
  ];
  const DEFAULTS = new Set(['none', 'normal', 'auto', '0px', 'rgba(0, 0, 0, 0)', 'static', 'visible', 'start', '1', 'stretch', 'row', '0px none rgb(0, 0, 0)']);
  const stylesOf = (el: Element) => {
    const cs = getComputedStyle(el);
    const out: Record<string, string> = {};
    for (const k of STYLE_KEYS) {
      let v = cs.getPropertyValue(k).trim();
      if (!v || DEFAULTS.has(v)) continue;
      if (k === 'border' && /^0px /.test(v)) continue;
      if (k === 'margin' && v === '0px') continue;
      if (k === 'font-family') v = v.split(',')[0].replace(/["']/g, '').trim();
      if (k === 'opacity' && v === '1') continue;
      if (k === 'z-index' && v === 'auto') continue;
      if (v.length > 120) v = `${v.slice(0, 120)}…`;
      out[k] = v;
    }
    return out;
  };

  /** The component the element belongs to, read from the page's dev build (React, Vue, Svelte, Angular). */
  function componentOf(el: Element): Component | undefined {
    const any = el as unknown as Record<string, unknown>;
    // React: the fiber on the element; its own debug source is where this element is written.
    const fiberKey = Object.keys(any).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
    if (fiberKey) {
      type Fiber = { type?: unknown; return?: Fiber | null; _debugSource?: { fileName?: string; lineNumber?: number; columnNumber?: number }; _debugStack?: { stack?: string }; _debugOwner?: Fiber | null };
      const host = any[fiberKey] as Fiber;
      const nameOf = (t: unknown): string => {
        if (!t || typeof t === 'string') return '';
        const o = t as { displayName?: string; name?: string; render?: { displayName?: string; name?: string }; type?: unknown };
        return o.displayName || o.name || o.render?.displayName || o.render?.name || (o.type ? nameOf(o.type) : '');
      };
      const chain: string[] = [];
      for (let f: Fiber | null | undefined = host.return; f && chain.length < 4; f = f.return) {
        const n = nameOf(f.type);
        if (n && /^[A-Z]/.test(n) && !chain.includes(n)) chain.push(n);
      }
      const src = host._debugSource;
      // React 19 has no _debugSource: the stack of where the element was made (its first frame outside React). Its
      // place is in the served (compiled) module; describe() maps it back through the module's source map.
      let file: string | undefined;
      let line: number | undefined;
      let column: number | undefined;
      let at: string | undefined;
      if (src?.fileName) {
        file = src.fileName;
        line = src.lineNumber;
        column = src.columnNumber;
      } else {
        const stack = host._debugStack?.stack ?? '';
        for (const l of stack.split('\n').slice(1)) {
          const m = /\(?((?:https?|file|webpack[\w-]*):\/\/[^\s)]+?):(\d+):(\d+)\)?\s*$/.exec(l);
          if (!m || /node_modules|react-dom|react\.development|jsx-runtime|jsx-dev-runtime|\/\.vite\/deps\//.test(m[1])) continue;
          at = m[1];
          file = m[1].replace(/^(https?:\/\/[^/]+|file:\/\/|webpack[\w-]*:\/\/\/?)/, '').replace(/\?[^/]*$/, '');
          line = Number(m[2]);
          column = Number(m[3]);
          break;
        }
      }
      if (chain.length || file) return { framework: 'react', chain: chain.length ? chain : ['?'], file, line, column, ...(at ? { compiled: at } : {}) };
    }
    // Vue 3, then Vue 2.
    type VueC = { type?: { __name?: string; name?: string; __file?: string }; parent?: VueC | null };
    const vue = any.__vueParentComponent as VueC | undefined;
    if (vue) {
      const chain: string[] = [];
      for (let c: VueC | null | undefined = vue; c && chain.length < 4; c = c.parent) {
        const n = c.type?.__name || c.type?.name || (c.type?.__file ? c.type.__file.split('/').pop()?.replace(/\.vue$/, '') : '');
        if (n && !chain.includes(n)) chain.push(n);
      }
      return { framework: 'vue', chain: chain.length ? chain : ['?'], file: vue.type?.__file };
    }
    const vue2 = any.__vue__ as { $options?: { name?: string; __file?: string } } | undefined;
    if (vue2?.$options) return { framework: 'vue', chain: [vue2.$options.name || '?'], file: vue2.$options.__file };
    // Svelte (dev): where the element is written.
    for (let e: Element | null = el; e; e = e.parentElement) {
      const meta = (e as unknown as { __svelte_meta?: { loc?: { file?: string; line?: number; column?: number } } }).__svelte_meta;
      if (meta?.loc?.file) return { framework: 'svelte', chain: [meta.loc.file.split('/').pop()?.replace(/\.svelte$/, '') || '?'], file: meta.loc.file, line: meta.loc.line != null ? meta.loc.line + 1 : undefined, column: meta.loc.column };
    }
    // Angular (dev): the component that owns the element.
    const ng = (window as unknown as { ng?: { getOwningComponent?: (e: Element) => unknown } }).ng;
    const owner = ng?.getOwningComponent?.(el) as { constructor?: { name?: string } } | null | undefined;
    if (owner?.constructor?.name) return { framework: 'angular', chain: [owner.constructor.name.replace(/^_/, '')] };
    return undefined;
  }

  /** A place in a served module, back in its source: through the module's source map (inline, as Vite and most dev
   *  servers serve it, or a .map next to it). Null when there is none or it does not say. */
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const original = async (url: string, line: number, column: number): Promise<{ file: string; line: number; column: number } | null> => {
    try {
      if (!/^https?:/.test(url)) return null;
      const get = (u: string) => {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 2000);
        return fetch(u, { signal: ctl.signal, credentials: 'same-origin' }).finally(() => clearTimeout(t));
      };
      const code = await (await get(url)).text();
      if (code.length > 8_000_000) return null;
      const ref = /\/\/[#@] sourceMappingURL=(\S+)\s*$/.exec(code.slice(-2_000_000));
      if (!ref) return null;
      let map: { sources?: string[]; sourceRoot?: string; mappings?: string };
      if (ref[1].startsWith('data:')) {
        const b64 = ref[1].slice(ref[1].indexOf(',') + 1);
        const raw = ref[1].includes(';base64,') ? atob(b64) : decodeURIComponent(b64);
        map = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, (ch) => ch.charCodeAt(0))));
      } else map = await (await get(new URL(ref[1], url).href)).json();
      const lines = (map.mappings ?? '').split(';');
      if (line < 1 || line > lines.length) return null;
      let src = 0;
      let sLine = 0;
      let sCol = 0;
      let best: [number, number, number] | null = null;
      for (let i = 0; i < line; i++) {
        let gCol = 0;
        for (const seg of lines[i].split(',')) {
          if (!seg) continue;
          const v: number[] = [];
          let n = 0;
          let shift = 0;
          for (const ch of seg) {
            const d = B64.indexOf(ch);
            if (d < 0) return null;
            n += (d & 31) << shift;
            if (d & 32) shift += 5;
            else {
              v.push(n & 1 ? -(n >> 1) : n >> 1);
              n = 0;
              shift = 0;
            }
          }
          gCol += v[0];
          if (v.length >= 4) {
            src += v[1];
            sLine += v[2];
            sCol += v[3];
          }
          // The last segment of the asked line that starts at or before the asked column.
          if (i === line - 1 && v.length >= 4 && gCol <= column - 1) best = [src, sLine, sCol];
        }
      }
      if (!best) return null;
      const name = map.sources?.[best[0]];
      if (!name) return null;
      // Vite names the file by its path in the project (/src/x.tsx) or on disk; others relative to the map.
      let file = (map.sourceRoot ? `${map.sourceRoot.replace(/\/$/, '')}/` : '') + name;
      if (/^https?:/.test(file)) file = new URL(file).pathname;
      else if (!file.startsWith('/') && !/^[a-z]+:/i.test(file)) file = new URL(file, url).pathname;
      return { file: file.replace(/^\/@fs\//, '/').replace(/^webpack:\/\/[^/]*\//, ''), line: best[1] + 1, column: best[2] + 1 };
    } catch {
      return null;
    }
  };

  const describe = async (el: Element, more: boolean): Promise<Picked> => {
    const component = componentOf(el);
    if (component?.compiled && component.line && component.column) {
      const back = await original(component.compiled, component.line, component.column);
      if (back) {
        component.file = back.file;
        component.line = back.line;
        component.column = back.column;
        delete component.compiled;
      }
    }
    const r = rectOf(el);
    const vx = Math.max(0, r.x);
    const vy = Math.max(0, r.y);
    const vw = Math.min(innerWidth, r.x + r.width) - vx;
    const vh = Math.min(innerHeight, r.y + r.height) - vy;
    const o = offsets.get(el);
    const role = el.getAttribute('role') || undefined;
    const label = el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('alt') || el.getAttribute('placeholder') || undefined;
    return {
      url: location.href,
      title: doc.title,
      tag: el.tagName.toLowerCase(),
      id: el.id || undefined,
      classes: Array.from(el.classList).slice(0, 12),
      selector: selectorOf(el),
      path: pathOf(el),
      text: textOf(el),
      html: htmlOf(el),
      role,
      label,
      rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) },
      visible: vw > 0 && vh > 0 ? { x: Math.round(vx), y: Math.round(vy), width: Math.round(vw), height: Math.round(vh) } : null,
      viewport: { width: innerWidth, height: innerHeight },
      dpr: devicePixelRatio || 1,
      styles: stylesOf(el),
      component,
      frame: o?.frame,
      more,
    };
  };

  // ---- events ----

  return new Promise<Picked | null>((resolve) => {
    let lastX = -1;
    let lastY = -1;
    // A click is being described (the source map may take a moment): later clicks and keys wait for it.
    let closing = false;
    const at = (x: number, y: number) => {
      lastX = x;
      lastY = y;
      const hit = deepest(x, y);
      if (hit.el) offsets.set(hit.el, { dx: hit.dx, dy: hit.dy, frame: hit.frame });
      if (hit.el !== current) setCurrent(hit.el);
    };
    // Frames of the same site get the same listeners (their clicks would reach their own page otherwise); their
    // events say where in the frame, so each is moved by where its frame sits in the top page.
    const offsetOf = (win: Window) => {
      let dx = 0;
      let dy = 0;
      for (let v: Window = win; v !== window; ) {
        const f = v.frameElement as HTMLElement | null;
        if (!f) break;
        const r = f.getBoundingClientRect();
        dx += r.left + f.clientLeft;
        dy += r.top + f.clientTop;
        const up = f.ownerDocument.defaultView;
        if (!up) break;
        v = up;
      }
      return { dx, dy };
    };
    const topXY = (e: MouseEvent): [number, number] => {
      const v = e.view as Window | null;
      if (!v || v === window) return [e.clientX, e.clientY];
      const o = offsetOf(v);
      return [e.clientX + o.dx, e.clientY + o.dy];
    };
    const wins: Window[] = [];
    const collect = (win: Window) => {
      wins.push(win);
      for (let i = 0; i < win.frames.length; i++) {
        try {
          const f = win.frames[i];
          if (f.document) collect(f);
        } catch {
          // a frame of another site: picked as a whole (deepest)
        }
      }
    };
    collect(window);
    const sheets: Array<[Document, CSSStyleSheet]> = [];
    for (const v of wins.slice(1)) {
      try {
        const sh = new (v as unknown as { CSSStyleSheet: typeof CSSStyleSheet }).CSSStyleSheet();
        sh.replaceSync('*, *::before, *::after { cursor: crosshair !important; }');
        v.document.adoptedStyleSheets = [...v.document.adoptedStyleSheets, sh];
        sheets.push([v.document, sh]);
      } catch {
        // no constructed sheets there: the frame keeps its cursor
      }
    }
    const onMove = (e: MouseEvent) => at(...topXY(e));
    const onPointerMove = (e: PointerEvent) => {
      onDrag(e);
    };
    const swallow = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    // Dragging marks an area: from the press, once the pointer moved more than a few pixels.
    let press: { x: number; y: number } | null = null;
    let area: Box | null = null;
    let dragged = false;
    // Pointer events: the page's pointerdown is cancelled, which also holds back its mouse events while pressed.
    const onDown = (e: PointerEvent) => {
      swallow(e);
      if (e.button !== 0 || closing) return;
      const [x, y] = topXY(e);
      press = { x, y };
      area = null;
    };
    const onDrag = (e: PointerEvent) => {
      if (!press || !(e.buttons & 1)) return false;
      swallow(e);
      const [x, y] = topXY(e);
      if (!area && Math.abs(x - press.x) < 6 && Math.abs(y - press.y) < 6) return false;
      const x0 = Math.max(0, Math.min(press.x, x));
      const y0 = Math.max(0, Math.min(press.y, y));
      area = { x: x0, y: y0, width: Math.min(innerWidth, Math.max(press.x, x)) - x0, height: Math.min(innerHeight, Math.max(press.y, y)) - y0 };
      box.style.display = tag.style.display = 'none';
      Object.assign(mark.style, { display: 'block', left: `${area.x}px`, top: `${area.y}px`, width: `${area.width}px`, height: `${area.height}px` });
      return true;
    };
    // The smallest element that holds the whole area (from the one under its middle, up).
    const around = (a: Box): Element => {
      const hit = deepest(a.x + a.width / 2, a.y + a.height / 2);
      let el: Element | null = hit.el;
      if (el) offsets.set(el, { dx: hit.dx, dy: hit.dy, frame: hit.frame });
      while (el && el.parentElement && el.tagName !== 'BODY') {
        const r = rectOf(el);
        if (r.x <= a.x + 2 && r.y <= a.y + 2 && r.x + r.width >= a.x + a.width - 2 && r.y + r.height >= a.y + a.height - 2) break;
        const up: Element = el.parentElement;
        const o = offsets.get(el);
        if (o) offsets.set(up, o);
        el = up;
      }
      return el ?? doc.body;
    };
    const onUp = (e: PointerEvent) => {
      swallow(e);
      const a = area;
      press = null;
      area = null;
      if (!a || closing) return;
      dragged = true;
      closing = true;
      const r = { x: Math.round(a.x), y: Math.round(a.y), width: Math.round(a.width), height: Math.round(a.height) };
      void describe(around(a), e.shiftKey).then((p) => finish({ ...p, area: r, visible: r }));
    };
    const onClick = (e: MouseEvent) => {
      swallow(e);
      if (e.button !== 0) return;
      // The click that ends a drag: the area is picked already.
      if (dragged) return;
      at(...topXY(e));
      if (current && !closing) {
        closing = true;
        void describe(current, e.shiftKey).then(finish);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        swallow(e);
        finish(null);
      } else if (e.key === 'Enter' && current) {
        swallow(e);
        if (closing) return;
        closing = true;
        void describe(current, e.shiftKey).then(finish);
      } else if (e.key === 'ArrowUp' && current?.parentElement && current.parentElement.tagName !== 'HTML') {
        swallow(e);
        down.push(current);
        const parent = current.parentElement;
        const o = offsets.get(current);
        if (o) offsets.set(parent, o);
        setCurrent(parent, true);
      } else if (e.key === 'ArrowDown' && down.length) {
        swallow(e);
        setCurrent(down.pop() ?? null, true);
      }
    };
    const onScroll = () => (lastX >= 0 ? at(lastX, lastY) : draw());
    const blocked = ['mousedown', 'mouseup', 'dblclick', 'contextmenu', 'auxclick', 'touchstart', 'dragstart', 'selectstart'];
    const finish = (out: Picked | null) => {
      for (const v of wins) {
        try {
          v.removeEventListener('mousemove', onMove, true);
          v.removeEventListener('click', onClick, true);
          v.removeEventListener('pointerdown', onDown, true);
          v.removeEventListener('pointermove', onPointerMove, true);
          v.removeEventListener('pointerup', onUp, true);
          v.removeEventListener('keydown', onKey, true);
          v.removeEventListener('scroll', onScroll, true);
          for (const t of blocked) v.removeEventListener(t, swallow, true);
        } catch {
          // the frame went away
        }
      }
      for (const [d, sh] of sheets) {
        try {
          d.adoptedStyleSheets = d.adoptedStyleSheets.filter((x) => x !== sh);
        } catch {
          // gone
        }
      }
      host.remove();
      if (cursor) doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((s) => s !== cursor);
      if (w.__taskdeskPick === handle) delete w.__taskdeskPick;
      resolve(out);
    };
    const handle = { cancel: () => finish(null) };
    w.__taskdeskPick = handle;
    for (const v of wins) {
      v.addEventListener('mousemove', onMove, true);
      v.addEventListener('click', onClick, true);
      v.addEventListener('pointerdown', onDown, true);
      v.addEventListener('pointermove', onPointerMove, true);
      v.addEventListener('pointerup', onUp, true);
      v.addEventListener('keydown', onKey, true);
      v.addEventListener('scroll', onScroll, true);
      for (const t of blocked) v.addEventListener(t, swallow, true);
    }
  });
}

/** The page script to run: the function and its call, as one expression. */
export const pickScript = (opts: PickOptions = {}) => `(${pickInPage.toString()})(${JSON.stringify(opts)})`;

// ---- the block in the message ----

/** The line that starts the block, right after the person's text (before the composer's file list). */
export const PICKED_HEAD = 'Elements picked in the local browser (each one\'s screenshot is the image named):';
/** The same block's head before the preview was renamed "Local browser": messages sent before still carry it, so every
 *  reader (here, quote.ts, unsent.ts, server/voice.ts, server/firsttitle.ts, the phone apps) takes both. */
export const PICKED_HEAD_OLD = 'Elements picked in the preview (each one\'s screenshot is the image named):';
export const PICKED_HEADS = [PICKED_HEAD, PICKED_HEAD_OLD];

/** Where a picked-elements block starts in a text (its head, either wording) and that head, else null. */
export function pickedHeadAt(text: string): { at: number; head: string } | null {
  let best: { at: number; head: string } | null = null;
  for (const head of PICKED_HEADS) {
    const i = text.startsWith(`${head}\n`) ? 0 : text.indexOf(`\n${head}\n`);
    const at = i > 0 ? i + 1 : i;
    if (at >= 0 && (!best || at < best.at)) best = { at, head };
  }
  return best;
}

const one = (s: string, max: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};

/** "web/Bots.tsx:120:7", the source of a component, or ''. */
export function sourceOf(c: Component | undefined): string {
  if (!c?.file) return '';
  return `${c.file}${c.line ? `:${c.line}${c.column ? `:${c.column}` : ''}` : ''}`;
}

/** The opening tag in short: <a class="btn primary" id="x" role="…">. */
function openTag(p: Picked): string {
  const attrs = [p.id ? `id="${p.id}"` : '', p.classes.length ? `class="${p.classes.join(' ')}"` : '', p.role ? `role="${p.role}"` : ''].filter(Boolean);
  return `<${p.tag}${attrs.length ? ` ${attrs.join(' ')}` : ''}>`;
}

/** The lines for one element, under its image number `n` (0: no screenshot). */
export function pickLines(p: Picked, n: number): string[] {
  const head = `- ${n ? `[image #${n}]` : 'element'}: ${openTag(p)}${p.text ? ` "${one(p.text, 80)}"` : p.label ? ` "${one(p.label, 80)}"` : ''}`;
  const lines = [head, `  page: ${p.title ? `${one(p.title, 80)} · ` : ''}${p.url}`, `  selector: ${p.selector}`];
  if (p.frame) lines.push(`  inside a frame of another site (${p.frame}): only the frame itself could be picked`);
  const c = p.component;
  if (c) {
    const names = c.chain.filter((x) => x !== '?');
    const src = sourceOf(c);
    const where = src ? (c.compiled ? ` · at ${src} of the served, compiled module (its source map did not say; the source line differs)` : ` · written at ${src}`) : '';
    lines.push(`  ${c.framework}: ${names.length ? names.map((x) => `<${x}>`).join(' in ') : 'component'}${where}`);
  }
  if (p.comment) lines.push(`  comment: ${one(p.comment, 600)}`);
  if (p.area) lines.push(`  area: the person marked ${p.area.width}×${p.area.height} px at ${p.area.x},${p.area.y} (the screenshot shows it; the element is the smallest one around it)`);
  lines.push(`  path: ${p.path}`);
  lines.push(`  box: ${p.rect.width}×${p.rect.height} px at ${p.rect.x},${p.rect.y} in a ${p.viewport.width}×${p.viewport.height} viewport${p.dpr !== 1 ? ` @${p.dpr}x` : ''}${p.visible ? '' : ' (out of view)'}`);
  const styles = Object.entries(p.styles);
  if (styles.length) lines.push(`  styles: ${styles.map(([k, v]) => `${k}: ${v}`).join('; ')}`);
  if (p.label && p.text) lines.push(`  label: ${one(p.label, 120)}`);
  lines.push(`  html: ${one(p.html, 1500)}`);
  return lines;
}

/** The block for the message: one entry per picked element, with the number of its screenshot. Empty: ''. */
export function pickBlock(picks: Array<{ pick: Picked; n: number }>): string {
  if (!picks.length) return '';
  return [PICKED_HEAD, ...picks.flatMap(({ pick, n }) => pickLines(pick, n))].join('\n');
}

/** A picked element's short name for a chip: the last step of its selector ("div.card", "button#save"), cut to `max`. */
export function pickName(selector: string, max = 28): string {
  const last = selector.split('>').pop()!.trim().replace(/:nth-(child|of-type)\(\d+\)/g, '') || selector.trim();
  return last.length > max ? `${last.slice(0, max - 1)}…` : last;
}

/** One picked element read back from a sent message, for the chat (its first line, the source when there is one). */
export type PickedShown = { n: number; what: string; source: string; selector: string; url: string };

const ATTACHED = 'Attached files (open them with the Read tool):';

/** A message's text without its block, and the elements in it. The phone apps read it back the same way: their
 *  cases are web/picker.cases.json (web/picker.test.ts, ios/TaskdeskTests/PicksTests.swift); change them together. */
export function splitPicks(text: string): { body: string; picks: PickedShown[] } {
  const found = pickedHeadAt(text);
  if (!found) return { body: text, picks: [] };
  const { at, head } = found;
  const rest = text.slice(at + head.length + 1);
  const end = rest.indexOf(`\n\n${ATTACHED}`);
  const block = end >= 0 ? rest.slice(0, end) : rest;
  const after = end >= 0 ? rest.slice(end) : '';
  const picks: PickedShown[] = [];
  for (const line of block.split('\n')) {
    const head = /^- (?:\[image #(\d+)\]|element): (.*)$/.exec(line);
    if (head) {
      picks.push({ n: head[1] ? Number(head[1]) : 0, what: head[2], source: '', selector: '', url: '' });
      continue;
    }
    const last = picks[picks.length - 1];
    if (!last) continue;
    const kv = /^ {2}(\w+): (.*)$/.exec(line);
    if (!kv) continue;
    if (kv[1] === 'selector') last.selector = kv[2];
    else if (kv[1] === 'page') last.url = kv[2].split(' · ').pop() ?? '';
    else if (/^(react|vue|svelte|angular)$/.test(kv[1])) {
      const m = / · (?:written )?at (\S+)/.exec(kv[2]);
      last.source = m ? m[1] : '';
    }
  }
  return { body: (text.slice(0, at).replace(/\n+$/, '') + after).trim(), picks };
}
