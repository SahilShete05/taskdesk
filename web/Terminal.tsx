// Embedded terminal pane (xterm.js on a node-pty in the service).
import { CopySignInLink } from './CopySignInLink.tsx';
import { useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { wsUrl } from './api.ts';
import { terminalLinks, signInFrom, type SignIn } from './termlinks.ts';
import { tourSignIn } from './tourSignIn.ts';
import { isPasteKey } from './termkeys.ts';
import { useT } from './i18n.ts';
import { isDark, useIsDark } from './theme.ts';

// Dark and light terminal colours (the terminal stays dark in both; dark mode is a step darker).
const termTheme = (dark: boolean) =>
  dark
    ? { background: '#161412', foreground: '#ece9e4', cursor: '#ece9e4', selectionBackground: '#3a3632' }
    : { background: '#1c1917', foreground: '#f3f2ee', cursor: '#f3f2ee', selectionBackground: '#44403c' };
import { Button, Shimmer } from './ui.tsx';

const openUrl = (url: string) => window.open(url, '_blank', 'noopener');

/** id "": the service is still starting it (the pane shows at once). token: which start this pane waits for. */
export type TermSpec = { id: string; label: string; autoClose?: boolean; token?: string };

/** `docked`: a tab of the right panel (a task's shell, T), else the sheet along the bottom of the chat (sign-ins).
 *  `hidden`: another tab shows; the session and its output stay. */
export function TerminalPane({ spec, onClose, docked = false, hidden = false }: { spec: TermSpec; onClose: () => void; docked?: boolean; hidden?: boolean }) {
  const tr = useT();
  const ref = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const [exit, setExit] = useState<number | null>(null);
  // A sign-in link (and a device code) in the output: shown above it as a button and a copy line (web/termlinks.ts).
  const [signIn, setSignIn] = useState<(SignIn & { verify?: boolean }) | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!spec.id) return;
    const term = new XTerm({
      fontFamily: '"Geist Mono", ui-monospace, "SF Mono", Menlo, monospace',
      fontSize: 12,
      lineHeight: 1.25,
      cursorBlink: true,
      theme: termTheme(isDark()),
    });
    termRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(ref.current!);
    // Paste keys go to the browser's paste (web/termkeys.ts): xterm.js would send ^V outside the Mac (#1827).
    term.attachCustomKeyEventHandler((e) => !isPasteKey(e));
    // Right click: copies the selection, else pastes (as in Windows Terminal); the desktop app has no context menu here.
    const onMenu = (e: MouseEvent) => {
      e.preventDefault();
      if (term.hasSelection()) {
        void navigator.clipboard?.writeText(term.getSelection());
        term.clearSelection();
        return;
      }
      void navigator.clipboard?.readText().then((text) => text && term.paste(text), () => {});
    };
    ref.current!.addEventListener('contextmenu', onMenu);
    // Links in the output open with a click (in the desktop app: in the browser), like a terminal app's ⌘-click.
    const links = term.registerLinkProvider({
      provideLinks(y, done) {
        const found = terminalLinks(term.buffer.active, term.cols, y).map(({ text, range }) => ({
          text, range, activate: () => openUrl(text),
        }));
        done(found.length ? found : undefined);
      },
    });
    let out = '';
    const ws = new WebSocket(wsUrl(`/pty/${spec.id}`));
    const sendSize = () => {
      try {
        fit.fit();
      } catch {
        return;
      }
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
    };
    ws.onopen = () => {
      sendSize();
      term.focus();
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.data) {
        term.write(msg.data);
        out = (out + msg.data).slice(-20_000);
        const found = signInFrom(out);
        const verify = !!tourSignIn(out, 'antigravity')?.verify;
        setSignIn((was) => (found && (found.url !== was?.url || found.code !== was?.code || verify !== !!was?.verify) ? { ...found, ...(verify ? { verify: true } : {}) } : was));
      }
      if (msg.type === 'exit') setExit(msg.code);
    };
    const sub = term.onData((d) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ type: 'input', data: d })));
    const el = ref.current!;
    const ro = new ResizeObserver(sendSize);
    ro.observe(el);
    return () => {
      el.removeEventListener('contextmenu', onMenu);
      ro.disconnect();
      sub.dispose();
      links.dispose();
      ws.close();
      term.dispose();
      termRef.current = null;
    };
  }, [spec.id]);

  // The Appearance choice or the system's look changed: recolour the open terminal.
  const dark = useIsDark();
  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = termTheme(dark);
  }, [dark]);

  useEffect(() => {
    if (exit === 0 && spec.autoClose) {
      const t = setTimeout(onClose, 1600);
      return () => clearTimeout(t);
    }
  }, [exit, spec.autoClose, onClose]);

  return (
    <div className={docked ? "term docked" : "term"} hidden={hidden}>
      <div className="term-head">
        <span className="term-title">{spec.label}</span>
        {!spec.id && <Shimmer className="term-starting">{tr("Starting…")}</Shimmer>}
        {exit !== null && (
          <span className={exit === 0 ? 'term-ok' : 'term-bad'}>
            {exit === 0 ? (spec.autoClose ? tr('Done. The agent continues.') : tr('Done.')) : tr('Failed (exit {code})', { code: exit })}
          </span>
        )}
        <Button variant="ghost" size="sm" onClick={onClose} data-tip={tr("Close terminal · ⌃`")}>
          {tr("Close")}
        </Button>
      </div>
      {signIn && (exit === null || (exit !== 0 && signIn.verify)) && (
        <div className="term-signin">
          <Button variant="primary" size="sm" onClick={() => openUrl(signIn.url)} data-tip={signIn.url}>
            {tr("Open sign-in page")}
          </Button>
          <CopySignInLink key={signIn.url} url={signIn.url} />
          {signIn.code ? (
            <>
              <span className="term-signin-text">{tr("then enter")}</span>
              <Button variant="ghost" size="sm"
                className="term-code"
                data-tip={tr("Copy the code")}
                onClick={() => {
                  void navigator.clipboard?.writeText(signIn.code!).then(() => setCopied(true));
                  setTimeout(() => setCopied(false), 1600);
                }}
              >
                {signIn.code}
                <span className="term-code-copy">{copied ? tr('Copied') : tr('Copy')}</span>
              </Button>
            </>
          ) : (
            <span className="term-signin-text">
              {signIn.verify
                ? tr("Verify your Google account in your browser (Google may ask you to scan a QR code with your phone), then check again.")
                : tr("Sign in there, then come back here.")}
            </span>
          )}
        </div>
      )}
      <div className="term-body" ref={ref} />
    </div>
  );
}
