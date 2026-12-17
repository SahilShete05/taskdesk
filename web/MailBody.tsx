// One mail's body in the Inbox's thread view, like Superhuman and Gmail (docs/inbox.md, "Reading"). HTML mail shows as
// the sender made it, in a sandboxed frame (no scripts, no forms, links open in a new tab; a Content-Security-Policy
// allows only images through Taskdesk's proxy (server/mailimg.ts), inline styles and inline fonts), cleaned first:
// scripts, frames, forms, event handlers, remote stylesheets, tracking pixels.
// Quoted earlier mail, the signature and the footer after the sign-off fold behind "···" (rules in mailview.ts).
// Plain-text mail (and Slack) shows with links and the same fold.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { isProse, isSignoff, linkify, proxyCss, styledHtml, trimText } from "./mailview.ts";
import { useT } from "./i18n.ts";
import { useIsDark } from "./theme.ts";
import { Button } from "./ui.tsx";

// Containers of quoted earlier mail and signatures that mail apps mark (Gmail, Apple Mail, Outlook, Thunderbird, Yahoo).
const QUOTES = [
  ".gmail_quote",
  ".gmail_quote_container",
  "blockquote[type=cite]",
  ".moz-cite-prefix",
  ".yahoo_quoted",
  "[data-marker='__QUOTED_TEXT__']",
  "#mail-editor-reference-message-container",
  ".protonmail_quote",
];
const SIGNATURES = [".gmail_signature", "[data-smartmail='gmail_signature']", "#Signature", ".moz-signature", "#signature"];
// Outlook marks where the quoted mail starts; it and everything after it is the quote.
const FROM_HERE = ["#divRplyFwdMsg", "#appendonsend", "hr#stopSpelling", "div[style*='border-top:solid #E1E1E1']", "div[style*='border-top: solid #E1E1E1']", "div[style*='border-top:solid #B5C4DF']"]; // design-lint: allow Outlook's own quote colours, matched in mail HTML

// SVG animation can set an href without an href attribute (animate, set), so it goes whole.
// Remote stylesheets go too: loading them would tell the sender the mail was opened.
const DROP = "script, iframe, frame, frameset, object, embed, applet, form, input, button, select, textarea, meta, link, base, audio, video, noscript, animate, set, animateMotion, animateTransform, foreignObject";
/** Links keep only these schemes: a click on anything else (taskdesk://, file:, an app's own scheme) would reach the app. */
const SAFE_LINK = /^(https?:|mailto:|tel:|#)/i;

/** The mail's HTML made safe to show and split into what shows and what folds. Runs in the page (DOMParser).
 *  `images`: the server's proxied path for each remote image address (server/mailimg.ts); an address not in it does
 *  not load (the frame's Content-Security-Policy blocks every other remote address too). */
export function prepareHtml(html: string, images: Record<string, string> = {}, origin = location.origin): { body: string; trimmed: boolean; styled: boolean } {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll(DROP).forEach((e) => e.remove());
  const via = (u: string) => (images[u.trim()] ? origin + images[u.trim()] : null);
  for (const el of doc.querySelectorAll("[src], [srcset], [background], [poster], [style], style")) {
    if (el.tagName === "STYLE") {
      el.textContent = proxyCss(el.textContent ?? "", via);
      continue;
    }
    const src = el.getAttribute("src");
    if (src && /^https?:/i.test(src.trim())) {
      const p = via(src);
      if (p) el.setAttribute("src", p);
      else el.removeAttribute("src");
    }
    if (el.hasAttribute("srcset")) el.removeAttribute("srcset"); // src is enough; each candidate would be one more fetch
    for (const a of ["background", "poster"]) {
      const v = el.getAttribute(a);
      if (v && /^https?:/i.test(v.trim())) {
        const p = via(v);
        if (p) el.setAttribute(a, p);
        else el.removeAttribute(a);
      }
    }
    const st = el.getAttribute("style");
    if (st && /url\(/i.test(st)) el.setAttribute("style", proxyCss(st, via));
  }
  for (const el of doc.querySelectorAll("*")) {
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase();
      const v = a.value.trim().toLowerCase();
      if (n.startsWith("on") || n === "srcdoc" || n === "formaction") el.removeAttribute(a.name);
      else if ((n === "href" || n === "xlink:href") && !SAFE_LINK.test(a.value.trim())) el.removeAttribute(a.name);
      else if ((n === "href" || n === "src" || n === "xlink:href" || n === "action" || n === "background") && /^(javascript|vbscript|data:text)/.test(v.replace(/\s+/g, ""))) el.removeAttribute(a.name);
    }
  }
  // Tracking pixels and hidden preheaders: nothing the person sees.
  for (const img of doc.querySelectorAll("img")) {
    const w = Number(img.getAttribute("width") ?? NaN);
    const h = Number(img.getAttribute("height") ?? NaN);
    const st = (img.getAttribute("style") ?? "").replace(/\s+/g, "").toLowerCase();
    if (w <= 2 || h <= 2 || /(^|;)(width|height):[0-2]px/.test(st) || /display:none/.test(st)) img.remove();
    else if (/^cid:/i.test(img.getAttribute("src") ?? "")) img.remove();
    else img.setAttribute("loading", "lazy");
  }
  for (const a of doc.querySelectorAll("a[href]")) {
    a.setAttribute("target", "_blank"); // only http(s), mailto, tel and # are left (SAFE_LINK)
    a.setAttribute("rel", "noopener noreferrer");
  }
  const body = doc.body;
  const fold = doc.createElement("div");
  fold.className = "td-trimmed";
  const take = (el: Element | null | undefined) => {
    if (el && body.contains(el) && el !== body) fold.appendChild(el);
  };
  // 1. Outlook's quote header and everything after it on its level.
  for (const sel of FROM_HERE) {
    const start = body.querySelector(sel);
    if (!start) continue;
    let el: Element | null = start;
    // Up to a child of the body's top block so its later siblings come along.
    while (el && el.parentElement && el.parentElement !== body && !el.nextElementSibling && el.parentElement.children.length === 1) el = el.parentElement;
    const rest: Element[] = [];
    for (let x: Element | null = el; x; x = x.nextElementSibling) rest.push(x);
    const prev = el?.previousElementSibling;
    if (prev?.tagName === "HR") rest.unshift(prev);
    rest.forEach(take);
    break;
  }
  // 2. Quotes and signatures the mail apps mark.
  // In the order they stand in the mail (the signature before the quote below it).
  const marked = [...body.querySelectorAll([...QUOTES, ...SIGNATURES].join(","))].filter((e, _, all) => !all.some((o) => o !== e && o.contains(e)));
  marked.forEach((e) => take(e));
  // 3. The sign-off: everything after the last "Viele Grüße" / "Best," line with a short tail.
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  let sign: Node | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (isSignoff(n.textContent ?? "")) sign = n;
  if (sign) {
    const range = doc.createRange();
    range.setStartAfter(sign);
    range.setEnd(body, body.childNodes.length);
    const tail = range.cloneContents();
    const tailText = (tail.textContent ?? "").trim();
    // Its first line as the person sees it: up to the next block or <br> (a line break in the HTML's source is a space).
    tail.querySelectorAll("br, div, p, table, tr, td, th, ul, ol, li, hr, h1, h2, h3, h4, h5, h6").forEach((e) => (e.before("\u2028"), e.after("\u2028")));
    const next = (tail.textContent ?? "").split("\u2028").find((l) => l.trim()) ?? "";
    const beforeRange = doc.createRange();
    beforeRange.setStart(body, 0);
    beforeRange.setEndBefore(sign);
    const beforeText = (beforeRange.toString() ?? "").trim();
    if (tailText && tailText.length < 1500 && beforeText.length >= 2 && !isProse(next)) {
      const frag = range.extractContents();
      const box = doc.createElement("div");
      box.appendChild(frag);
      fold.insertBefore(box, fold.firstChild);
    }
  }
  const trimmed = !!(fold.textContent ?? "").trim() || !!fold.querySelector("img");
  if (trimmed) body.appendChild(fold);
  // The sender's own <style> blocks stay (they are in head or body); a style in head is kept by taking head too.
  const styles = [...doc.head.querySelectorAll("style")].map((s) => s.outerHTML).join("");
  return { body: styles + body.innerHTML, trimmed, styled: styledHtml(html) };
}

const css = (styled: boolean, dark: boolean) => `
html,body{margin:0;padding:0;background:${styled ? "#fff" : "transparent"};}/* design-lint: allow inside the mail frame, which has no app tokens */
body{font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,Helvetica,Arial,sans-serif;color:${styled ? "#1a1a1a" : dark ? "#e8e8ea" : "#1d1d1f"};overflow-wrap:anywhere;${styled ? "padding:16px;" : ""}}/* design-lint: allow inside the mail frame, which has no app tokens */
a{color:${dark && !styled ? "#7ab7ff" : "#1a73e8"};}/* design-lint: allow inside the mail frame, which has no app tokens */
img{max-width:100%;height:auto;}
table{max-width:100%;}
blockquote{margin:0 0 0 .8ex;border-left:2px solid #ccc;padding-left:1ex;}/* design-lint: allow inside the mail frame, which has no app tokens */
p{margin:0 0 .6em;}
.td-trimmed{display:none;}
html.td-open .td-trimmed{display:block;margin-top:8px;opacity:.75;}
pre{white-space:pre-wrap;}
`;

/** The "···" under a mail that shows or hides its folded tail. */
export function TrimToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const tr = useT();
  return (
    <Button variant="ghost" size="sm" className={`ib-trim ${open ? "open" : ""}`} onClick={onToggle} aria-expanded={open} tip={open ? tr("Hide the quoted text") : tr("Show the quoted text")} aria-label={open ? tr("Hide the quoted text") : tr("Show the quoted text")}>
      <span aria-hidden>···</span>
    </Button>
  );
}

export function HtmlMail({ html, images }: { html: string; images?: Record<string, string> }) {
  const dark = useIsDark();
  const base = useMemo(() => prepareHtml(html, images), [html, images]);
  // Mail whose own CSS paints a background (a card, a table) that styledHtml's text check missed: found after it loaded.
  const [painted, setPainted] = useState(false);
  useEffect(() => setPainted(false), [html]);
  const prepared = useMemo(() => (painted ? { ...base, styled: true } : base), [base, painted]);
  const [open, setOpen] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(60);
  const doc = useMemo(
    () =>
      `<!doctype html><html${open ? ' class="td-open"' : ""}><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${location.origin}/mailimg/ data:; style-src 'unsafe-inline'; font-src data:"><base target="_blank"><style>${css(prepared.styled, dark)}</style></head><body>${prepared.body}</body></html>`,
    [prepared, dark, open],
  );
  // The frame grows with its content (same origin without scripts: the page reads its height).
  useEffect(() => {
    const f = frame.current;
    if (!f) return;
    let ro: ResizeObserver | null = null;
    const measure = () => {
      const d = f.contentDocument;
      if (!d?.documentElement) return;
      setHeight(Math.max(20, Math.ceil(d.documentElement.scrollHeight)));
    };
    const onLoad = () => {
      measure();
      const d = f.contentDocument;
      if (d?.body && !prepared.styled && dark) {
        const w = d.defaultView;
        const els = [...d.body.querySelectorAll("*")].slice(0, 800);
        const paints = (e: Element) => {
          const m = w?.getComputedStyle(e).backgroundColor.match(/rgba?\(([^)]+)\)/);
          const p = m?.[1].split(/[ ,/]+/).map(Number);
          return !!p && p.length >= 3 && (p.length < 4 || Number.isNaN(p[3]) || p[3] > 0.5);
        };
        if (els.some(paints)) setPainted(true);
      }
      if (d?.documentElement && "ResizeObserver" in window) {
        ro = new ResizeObserver(measure);
        ro.observe(d.documentElement);
      }
      d?.querySelectorAll("img").forEach((i) => i.addEventListener("load", measure));
    };
    f.addEventListener("load", onLoad);
    return () => {
      f.removeEventListener("load", onLoad);
      ro?.disconnect();
    };
  }, [doc, prepared.styled, dark]);
  return (
    <div className={`ib-html ${prepared.styled ? "styled" : ""}`}>
      <iframe
        ref={frame}
        title="mail"
        srcDoc={doc}
        // No allow-scripts: nothing in the mail runs. allow-same-origin only lets this page measure its height.
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        style={{ height }}
      />
      {prepared.trimmed && <TrimToggle open={open} onToggle={() => setOpen((x) => !x)} />}
    </div>
  );
}

/** Plain text with links, the tail folded. */
export function TextMail({ text }: { text: string }) {
  const { body, rest } = useMemo(() => trimText(text), [text]);
  const [open, setOpen] = useState(false);
  const show = (t: string) =>
    linkify(t).map((s, i) =>
      s.href ? (
        <a key={i} href={s.href} target="_blank" rel="noopener noreferrer">
          {s.text}
        </a>
      ) : (
        <Fragment key={i}>{s.text}</Fragment>
      ),
    );
  return (
    <>
      <div className="ib-body">{show(body)}</div>
      {rest && <TrimToggle open={open} onToggle={() => setOpen((x) => !x)} />}
      {rest && open && <div className="ib-body ib-body-rest">{show(rest)}</div>}
    </>
  );
}
