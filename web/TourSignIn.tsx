import { CopySignInLink } from './CopySignInLink.tsx';
import { useEffect, useRef, useState } from 'react';
import { api, wsUrl, type SignInComputer } from './api.ts';
import { remoteButton, remoteLine, type RemoteState } from './signinoncomputer.ts';
import { TerminalPane } from './TerminalLazy.tsx';
import type { TermSpec } from './Terminal.tsx';
import { pasteCodeDelayMs, tourSignIn, type BrowserProvider } from './tourSignIn.ts';
import { useT, serverText } from './i18n.ts';
import { Button, Shimmer } from './ui.tsx';
import { buttonClass } from './ui/classes.ts';
import { Button as UiButton } from './components/ui/button.tsx';
import { Input } from './components/ui/input.tsx';
import { TourMore } from './TourChoice.tsx';

/** `computer`: the person's paired computer while it is online (a server only, server/signinoncomputer.ts): Codex and
 *  Antigravity can open their page there; `onComputer`: open it there by itself once the link is known (the click that
 *  started the sign-in), instead of in this browser. */
export function TourSignIn({ provider, spec, tab, terminal, openAutomatically = true, computer = null, onComputer = false, cancel, onConnected, onRetry, onHideTerminal }: {
  provider: BrowserProvider;
  computer?: SignInComputer | null;
  onComputer?: boolean;
  spec: TermSpec;
  tab: Window | null;
  terminal: boolean;
  openAutomatically?: boolean;
  cancel: React.RefObject<(() => void) | null>;
  onConnected: () => void;
  onRetry: () => void;
  onHideTerminal?: () => void;
}) {
  const tr = useT();
  const [link, setLink] = useState<ReturnType<typeof tourSignIn>>(null);
  const [exit, setExit] = useState<number | null>(null);
  const [disconnected, setDisconnected] = useState(false);
  const [code, setCode] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [showPasteCode, setShowPasteCode] = useState(false);
  // The printed link is Claude's manual sign-in (its page ends with a code to paste): once Taskdesk or the person
  // opened it, the code field is needed right away. Only the CLI's own browser tab finishes by itself.
  const [manual, setManual] = useState(false);
  const preferTerminal = useRef(terminal);
  preferTerminal.current = terminal;
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;
  const socket = useRef<WebSocket | null>(null);
  const codeSent = useRef(false);
  const confirming = provider === 'antigravity' && submitted;
  // The page on the computer (Codex, Antigravity): opening, open (with Codex's code) or why not.
  const [remote, setRemote] = useState<RemoteState | null>(null);
  const remoteAsked = useRef(false);
  const canRemote = !!computer && (provider === 'codex' || provider === 'antigravity');
  const openThere = async () => {
    if (!computer || !spec.id || (provider !== 'codex' && provider !== 'antigravity')) return;
    setRemote({ state: 'opening' });
    try {
      const r = await api.signInOnComputer({ provider, terminalId: spec.id, mac: computer.id });
      setRemote({ state: 'open', code: r.code });
    } catch (e) {
      setRemote({ state: 'failed', message: serverText((e as Error).message) });
    }
  };
  const openThereRef = useRef(openThere);
  openThereRef.current = openThere;
  // Read in the socket's handler: a computer that shows up later must not restart the sign-in.
  const autoRemote = useRef(false);
  autoRemote.current = onComputer && canRemote;

  useEffect(() => {
    setLink(null);
    setExit(null);
    setDisconnected(false);
    setCode('');
    setSubmitted(false);
    codeSent.current = false;
    setShowPasteCode(false);
    setManual(false);
    setRemote(null);
    remoteAsked.current = false;
    if (!spec.id) return;
    let output = '';
    let lastUrl = '';
    let opened = false;
    let finished = false;
    let deviceStarted = false;
    const ws = new WebSocket(wsUrl(`/pty/${spec.id}`));
    socket.current = ws;
    cancel.current = () => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'stop' }));
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (typeof msg.data === 'string') {
        output = (output + msg.data).slice(-20_000);
        const signin = tourSignIn(output, provider);
        if (signin) {
          if (lastUrl && signin.url !== lastUrl) {
            setRemote(null);
            remoteAsked.current = false;
          }
          lastUrl = signin.url;
          setLink(signin);
          if (signin.startDevicePrompt && !deviceStarted && !preferTerminal.current) {
            deviceStarted = true;
            ws.send(JSON.stringify({ type: 'input', data: '\r' }));
          }
          // Codex prints its one-time code right after the link: wait for it, so the code shows with the page.
          if (autoRemote.current && !remoteAsked.current && !preferTerminal.current && (provider !== 'codex' || signin.code)) {
            remoteAsked.current = true;
            void openThereRef.current();
          }
          if (openAutomatically && !autoRemote.current && !opened && !preferTerminal.current && (tab || navigator.userAgent.includes('Electron'))) {
            opened = true;
            setManual(true);
            if (tab && !tab.closed) tab.location.href = signin.url;
            else if (!tab) window.open(signin.url, '_blank', 'noopener');
          }
        }
      }
      if (msg.type === 'exit') {
        finished = true;
        setExit(msg.code);
        if (msg.code === 0) onConnectedRef.current();
        if (!opened) tab?.close();
      }
    };
    ws.onclose = () => {
      if (!finished) setDisconnected(true);
      if (!opened) tab?.close();
    };
    return () => {
      // No stop here: after a detected sign-in the login command may still be saving the account (kit `account add`).
      // A cancel goes through `cancel` (reset); a login nobody watches ends after the terminal's idle time.
      ws.onclose = null;
      ws.close();
      socket.current = null;
      cancel.current = null;
      if (!opened) tab?.close();
    };
  }, [provider, spec.id, tab, openAutomatically, cancel]);

  useEffect(() => {
    const delay = pasteCodeDelayMs(provider, !!link?.pasteCode, manual);
    if (delay === null) {
      setShowPasteCode(false);
      return;
    }
    if (delay === 0) {
      setShowPasteCode(true);
      return;
    }
    setShowPasteCode(false);
    const t = setTimeout(() => setShowPasteCode(true), delay);
    return () => clearTimeout(t);
  }, [provider, spec.id, link?.pasteCode, manual]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (provider === 'antigravity' && codeSent.current) return;
    const value = code.trim();
    if (!value || /[\u0000-\u0020\u007f]/.test(value) || socket.current?.readyState !== WebSocket.OPEN) return;
    socket.current.send(JSON.stringify({ type: 'input', data: value + '\r' }));
    codeSent.current = true;
    setCode('');
    setSubmitted(true);
  };

  // Codex's one-time code: the server's (read with the page), else the one this screen read.
  const remoteCode = remote?.state === 'open' ? (remote.code ?? link?.code ?? null) : null;

  const codeForm = (
    <form className="tm-row" onSubmit={submit}>
      <Input aria-label={tr('Authorization code')} placeholder={tr('Code from the sign-in page')} autoComplete="off" spellCheck={false} type="password" value={code} onChange={(e) => setCode(e.target.value)} />
      <Button type="submit" disabled={!code.trim()}>{submitted ? tr('Send again') : tr('Confirm code')}</Button>
    </form>
  );

  return (
    <>
      {exit === 0 ? (
        <Shimmer className="tm-note">{tr('Sign-in complete. Checking your connection…')}</Shimmer>
      ) : (exit !== null || disconnected) && !link?.verify ? (
        <div className="tm-actions">
          <p className="tm-note" role="alert">{tr('Sign-in didn’t finish. You can try again.')}</p>
          <Button size="sm" onClick={onRetry}>{tr('Try again')}</Button>
        </div>
      ) : confirming && !link?.verify ? (
        <div className="tm-actions">
          <Shimmer className="tm-note">{tr('Checking authorization code…')}</Shimmer>
        </div>
      ) : link ? (
        <>
          {remote && computer && (
            <div className="tm-remote">
              <p className={`tm-note${remote.state === 'failed' ? ' err' : ''}`} role="status">{remoteLine(provider as 'codex' | 'antigravity', remote.state === 'open' ? { state: 'open', code: remoteCode } : remote, computer.name)}</p>
              {remote.state === 'open' && remoteCode && (
                <div className="tm-actions">
                  <code className="tm-device-code" aria-label={tr('Sign-in code')}>{remoteCode}</code>
                  <CopySignInLink key={remoteCode} code={remoteCode} />
                </div>
              )}
            </div>
          )}
          <div className="tm-actions">
            {remote ? (
              <UiButton asChild variant="outline" size="sm" className={buttonClass("outline", "sm")}>
                <a href={link.url} target="_blank" rel="noreferrer" data-here="" onClick={() => setManual(true)}>{tr('Open here instead')}</a>
              </UiButton>
            ) : (
              <UiButton asChild variant="default" className={buttonClass("primary")}>
                <a href={link.url} target="_blank" rel="noreferrer" data-here="" onClick={() => setManual(true)}>{tr('Open sign-in page')}</a>
              </UiButton>
            )}
            {canRemote && computer && remote?.state !== 'opening' && (
              <Button size="sm" onClick={() => void openThere()}>{remoteButton(computer.name, !!remote)}</Button>
            )}
            <CopySignInLink key={link.url} url={link.url} />
            {link.code && !(remote?.state === 'open' && remoteCode) && <CopySignInLink key={link.code} code={link.code} />}
            {link.verify && exit !== null && (
              <Button size="sm" onClick={onRetry}>{tr('Check again')}</Button>
            )}
          </div>
          {(link.verify || !(remote?.state === 'open')) && (
            <p className="tm-note">
              {link.verify
                ? tr('Verify your Google account in your browser (Google may ask you to scan a QR code with your phone), then check again.')
                : provider === 'antigravity' && showPasteCode
                  ? tr('Sign in with Google, then paste the code here.')
                  : provider === 'github' && link.code
                    ? tr('Finish signing in on GitHub. Taskdesk continues automatically.')
                    : link.code
                      ? tr('Enter this one-time code on the sign-in page.')
                      : tr('Finish signing in in your browser. Taskdesk checks the connection automatically.')}
            </p>
          )}
          {showPasteCode && (provider === 'antigravity' ? codeForm : (
            <TourMore summary={tr('Use a sign-in code instead')}>
              {codeForm}
            </TourMore>
          ))}
        </>
      ) : (
        <Shimmer className="tm-note">{tr('Getting your sign-in link…')}</Shimmer>
      )}
      {terminal && spec.id && (
        <div className="tm-term"><TerminalPane key={spec.id} spec={spec} onClose={onHideTerminal ?? (() => {})} /></div>
      )}
    </>
  );
}
