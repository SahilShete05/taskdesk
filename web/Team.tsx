// Multiplayer screens (a shared server with people.json): the person's own connectors and keys (their taskdesk on
// the server), and the Claude accounts with their owners, sharing and the person's own order. Single-user Taskdesk
// never shows these; it keeps Connectors.tsx and the ⇧A dialog in dialogs.tsx. The Models page (⇧A) is ModelsPage.tsx.
import { Embedded, Surface, keyAway } from './surface.tsx';
import { CopySignInLink } from './CopySignInLink.tsx';
import { reserveLoginTab } from './tourSignIn.ts';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { api, type AddFlow, type TeamAccount } from './api.ts';
import { I } from './icons.tsx';
import { getMe, initial, myId, personAvatar, personColor, personName } from './team.ts';
import { isTyping, inOverlay } from './typing.ts';
import { StepNumber, Notice, Chip, Button, Kbd, Select, Shimmer } from "./ui.tsx";
import { Input } from "./components/ui/input.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { Label } from "./components/ui/label.tsx";
import { Button as UiButton } from "./components/ui/button.tsx";
import { buttonClass } from "./ui/classes.ts";
import { useT } from './i18n.ts';

/** A small round badge: the person's profile picture, else their initial in their colour. */
export function Avatar({ person, size = 18, title }: { person: string | null | undefined; size?: number; title?: string }) {
  const tr = useT();
  const company = person === 'company';
  const pic = company ? undefined : personAvatar(person);
  // A picture that does not load (gone, offline) falls back to the initial.
  const [broken, setBroken] = useState<string | null>(null);
  const showPic = !!pic && broken !== pic;
  return (
    <span
      className={`avatar ${company ? 'company' : ''} ${showPic ? 'pic' : ''}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.55), ...(company ? {} : { background: personColor(person) }) }}
      title={title ?? (company ? tr('Company') : personName(person))}
      aria-hidden={!title}
    >
      {company ? <I.server /> : showPic ? <img src={pic} alt="" width={size} height={size} draggable={false} onError={() => setBroken(pic!)} /> : initial(person)}
    </span>
  );
}

export function useKeys(handler: (e: KeyboardEvent) => boolean) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || keyAway() || inOverlay(e)) return;
      if (ref.current(e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, []);
}

export const typing = () => isTyping();

/** The kit's own key for the person's gateway: never set or deleted here (server/kit.ts refuses it). */


// --- Claude accounts ------------------------------------------------------------------------------------------------

type SharingChange = { owner?: string; sharedWith?: string[] };
export function Sharing({ a, onSaved, onError, onChange, saveGrant, onClose }: { a: Pick<TeamAccount, 'id' | 'owner' | 'sharedWith'>; onSaved: () => void; onError: (m: string) => void; onChange: (change: SharingChange) => void; saveGrant?: (change: SharingChange) => Promise<unknown>; onClose?: () => void }) {
  const tr = useT();
  const people = getMe().people ?? [];
  const everyone = a.sharedWith.includes('*');
  const others = people.filter((p) => p.id !== a.owner);
  const named = others.filter((p) => a.sharedWith.includes(p.id));
  const none = !everyone && named.length === 0;
  // Instant: the chips change at once (onChange); a failure reloads the real state and shows the error.
  const save = (change: { owner?: string; sharedWith?: string[] }) => {
    onChange(change);
    (saveGrant ? saveGrant(change) : api.accountSharing(a.id, change)).then(onSaved, (e) => (onError((e as Error).message), onSaved()));
  };
  const toggle = (id: string) => {
    // Clicking a person while "Everyone" is active switches straight to sharing with just that person.
    if (everyone) return save({ sharedWith: [id] });
    save({ sharedWith: a.sharedWith.includes(id) ? a.sharedWith.filter((x) => x !== id) : [...a.sharedWith, id] });
  };
  const pickOwner = (o: string) => {
    if (a.owner === o) return;
    if (o === 'company' && !a.sharedWith.length) return save({ owner: o, sharedWith: ['*'] });
    const nextShared = a.sharedWith.filter((id) => id !== o);
    save(nextShared.length !== a.sharedWith.length ? { owner: o, sharedWith: nextShared } : { owner: o });
  };
  const summary = everyone
    ? tr('Everyone')
    : a.owner === 'company'
      ? (named.length ? named.map((p) => personName(p.id)).join(', ') : tr('Private'))
      : (named.length ? [personName(a.owner), ...named.map((p) => personName(p.id))].join(', ') : personName(a.owner));
  return (
    <div className="team-sharing" onClick={(e) => e.stopPropagation()}>
      <div className="team-sharing-head">
        <span className="team-sharing-title">
          {tr('Sharing')} <span className="muted">· {summary}</span>
        </span>
        {onClose && (
          <Button size="sm" variant="ghost" onClick={onClose}>
            {tr('Done')}
          </Button>
        )}
      </div>
      <div className="team-sharing-row">
        <span className="muted">{tr("Owner")}</span>
        {/* One pick from a list that grows with the team: a dropdown, not a row of chips. */}
        <Select
          value={a.owner}
          ariaLabel={tr("Owner")}
          withIcon
          onChange={(o) => pickOwner(o)}
          options={['company', ...people.map((p) => p.id)].map((o) => ({ value: o, label: o === 'company' ? tr('Company') : personName(o), icon: <Avatar person={o} size={18} /> }))}
        />
      </div>
      <div className="team-sharing-row">
        <span className="muted">{tr("Shared with")}</span>
        <div className="team-sharing-chips">
          <Chip on={everyone} onClick={() => save({ sharedWith: everyone ? [] : ['*'] })}>
            {tr('Everyone')}
          </Chip>
          {a.owner !== 'company' && (
            <Chip on={none} onClick={() => !none && save({ sharedWith: [] })}>
              {tr('Private')}
            </Chip>
          )}
          {others.map((p) => (
            <Chip on={!everyone && a.sharedWith.includes(p.id)} key={p.id} onClick={() => toggle(p.id)}>
              <Avatar person={p.id} size={14} /> {personName(p.id)}
            </Chip>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Add a Claude account (or sign one in again): its email address, then Claude's sign-in page, then the code it shows. No name: accounts show as their email. */
/** `dialog`: its own window over the page (the AI providers page); Esc or a click outside cancels. `own`: a person who is
 *  not an admin adds their own account, always with their claude.ai connectors (they cannot add shared accounts). */
/** `upgrade`: an account already here gets a full sign-in, so it brings the person's claude.ai connectors (their own
 *  account alone becomes the full login; a shared one stays as it is and the person gets an account of their own next to it). */
export function AddAccount({ again, upgrade, openBrowser = false, dialog = false, own = false, onDone, onCancel }: { again?: TeamAccount; upgrade?: TeamAccount; openBrowser?: boolean; dialog?: boolean; own?: boolean; onDone: (message: string) => void; onCancel: () => void }) {
  const tr = useT();
  const [email, setEmail] = useState('');
  // A full login of the person's own account: their tasks then get their claude.ai connectors (server/claudelogin.ts).
  const [connectors, setConnectors] = useState(own || !!upgrade);
  const connectorsId = useId();
  const loginTab = useRef<Window | null>(null);
  const opened = useRef(false);
  const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
  // The fields are read from the page when a button is pressed, not only from React state: an agent's computer use
  // (accessibility "set value") changes the field without an input event, and the buttons must still work.
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const emailNow = () => emailRef.current?.value ?? email;
  const codeNow = () => codeRef.current?.value ?? code;
  const [flow, setFlow] = useState<AddFlow | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const start = useCallback(
    (body: { email?: string; account?: string; connectors?: boolean }) => {
      setBusy(true);
      setError('');
      api
        .addAccount(body)
        .then(setFlow)
        .catch((e) => setError((e as Error).message))
        .finally(() => setBusy(false));
    },
    [],
  );
  const startWithEmail = () => {
    const value = emailNow().trim();
    if (!isEmail(value)) return setError(tr('Enter the email address of the Claude account.'));
    setEmail(value);
    if (openBrowser) {
      opened.current = false;
      loginTab.current = reserveLoginTab();
    }
    start(connectors ? { email: value, connectors: true } : { email: value });
  };
  useEffect(() => {
    if (again) start({ account: again.id });
  }, [again, start]);
  useEffect(() => {
    if (!upgrade) return;
    const alone = upgrade.owner === myId() && !upgrade.sharedWith.length;
    start(alone ? { account: upgrade.id, connectors: true } : { email: upgrade.email, connectors: true });
  }, [upgrade, start]);
  // The flow runs on the server: ask for its state until it has the link, then until the code went through.
  const state = flow?.state;
  useEffect(() => {
    if (!openBrowser || !flow?.url || opened.current) return;
    opened.current = true;
    const tab = loginTab.current;
    if (tab && !tab.closed) tab.location.href = flow.url;
    else if (!tab && navigator.userAgent.includes('Electron')) window.open(flow.url, '_blank', 'noopener');
  }, [flow?.url, openBrowser]);
  useEffect(() => {
    if (error && !opened.current) loginTab.current?.close();
  }, [error]);
  useEffect(() => {
    if (!flow || state === 'done' || state === 'failed' || state === 'cancelled' || (state === 'url' && !busy)) return;
    const t = setTimeout(() => api.addAccountStatus(flow.id).then(setFlow).catch((e) => setError((e as Error).message)), 800);
    return () => clearTimeout(t);
  }, [flow, state, busy]);
  useEffect(() => {
    if (state === 'done') onDone(again ? tr('{name} is signed in again.', { name: again.name }) : connectors ? tr('{email} added. Your chats now get your claude.ai connectors.', { email: (upgrade?.email ?? emailNow()).trim().toLowerCase() }) : tr("{email} added. Everyone's chats can use it.", { email: emailNow().trim().toLowerCase() }));
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps
  const cancel = () => {
    loginTab.current?.close();
    if (flow && (state === 'url' || state === 'starting' || state === 'code-sent')) void api.addAccountCancel(flow.id).catch(() => {});
    onCancel();
  };
  const sendCode = () => {
    const value = codeNow().trim();
    if (!flow || !value) return setError(flow ? tr('Paste the code from the sign-in page first.') : '');
    setBusy(true);
    api
      .addAccountCode(flow.id, value)
      .then((f) => {
        setFlow(f);
        setCode('');
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(false));
  };
  const step = !flow ? 1 : state === 'url' ? 2 : 3;
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;
  useEffect(() => {
    if (!dialog) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.preventDefault(), e.stopImmediatePropagation(), cancelRef.current());
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [dialog]);
  const body = (
    <div className={`team-add ${dialog ? 'in-dialog' : ''}`} onMouseDown={(e) => e.stopPropagation()}>
      <div className="team-add-head">
        {again ? tr('Sign {name} in again', { name: again.name }) : upgrade ? tr('Bring claude.ai connectors to {name}', { name: upgrade.name }) : own ? tr('Add my Claude account') : tr('Add a Claude account')}
        <span className="team-steps">
          {[1, 2, 3].map((n) => (
            <span key={n} className={n <= step ? 'on' : ''} />
          ))}
        </span>
      </div>
      {!flow && !again && !upgrade && (
        <div className="team-keyform">
          <Input
            ref={emailRef}
            autoFocus
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.preventDefault(), startWithEmail());
              if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), cancel());
            }}
            className="plain"
            placeholder={tr("Email of the Claude account")}
            spellCheck={false}
            autoComplete="off"
            aria-label={tr("Email of the Claude account")}
          />
          <Button busy={busy} variant="primary" size="sm" disabled={busy} onClick={startWithEmail} aria-label={tr("Continue to Claude's sign-in page")} kbd="↵">
            {busy ? tr('Starting…') : tr('Next##step')}
          </Button>
        </div>
      )}
      {!flow && !again && !upgrade && own && (
        <p className="team-connectors">{tr('Your own account, with the connectors you connected on claude.ai (Microsoft 365, Google Drive, …). Only your chats use it.')}</p>
      )}
      {!flow && !again && !upgrade && !own && (
        <div className="team-connectors" data-tip={tr('A full sign-in of your own account. Your chats then use the connectors you connected on claude.ai (Microsoft 365, Google Drive, …), with no new sign-in and no new admin approval. The account stays yours alone.')}>
          <Checkbox id={connectorsId} checked={connectors} onCheckedChange={(v) => setConnectors(v === true)} />
          <Label htmlFor={connectorsId}>{tr('Bring my claude.ai connectors')}</Label>
        </div>
      )}
      {flow && (state === 'starting' || (state === 'url' && !flow.url)) && (
        <div className="muted small">
          <Shimmer>{tr("Getting the sign-in link from Claude…")}</Shimmer>
        </div>
      )}
      {flow && state === 'url' && flow.url && (
        <>
          <div className="team-add-step">
            <StepNumber n={1} />
            <span className="team-step-text">{tr("Open Claude’s sign-in page and allow access with the account you want to add.")}</span>
            {/* data-here: always this device's browser, never the server browser (claude.ai shows a captcha there, and the person signs in themselves). */}
            <UiButton asChild variant="default" size="sm" className={buttonClass("primary", "sm")}>
              <a href={flow.url} target="_blank" rel="noreferrer" data-here="">
                {tr("Open sign-in page")} <I.external />
              </a>
            </UiButton>
            <CopySignInLink key={flow.url} url={flow.url} />
          </div>
          <div className="team-add-step">
            <StepNumber n={2} />
            <span className="team-step-text">{tr("Paste the code it shows:")}</span>
          </div>
          <div className="team-keyform">
            <Input
              ref={codeRef}
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), sendCode())}
              placeholder={tr("Code from the sign-in page")}
              spellCheck={false}
              autoComplete="off"
              aria-label={tr("Code")}
            />
            <Button busy={busy} variant="primary" size="sm" disabled={busy} onClick={sendCode} aria-label={tr("Finish adding the account")} kbd="↵">
              {busy ? tr('Checking…') : tr('Finish')}
            </Button>
          </div>
        </>
      )}
      {flow && state === 'code-sent' && (
        <div className="muted small">
          <Shimmer>{tr("Checking the code…")}</Shimmer>
        </div>
      )}
      {flow && (state === 'failed' || state === 'cancelled') && <Notice tone="danger" inline>{flow.message || tr('The sign-in did not finish.')}</Notice>}
      {error && <Notice tone="danger" inline>{error}</Notice>}
      <div className="dialog-bar">
        {flow && state === 'failed' && (
          <Button size="sm" onClick={() => (setFlow(null), again && start({ account: again.id }))}>
            {tr('Try again')}
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={cancel}>
          {tr('Cancel')}
        </Button>
      </div>
    </div>
  );
  if (!dialog) return body;
  // Its own dialog over the page, also inside Settings (Embedded would draw it in place).
  return (
    <Embedded.Provider value={false}>
      <Surface onClose={() => cancelRef.current()} className="acct-dialog add-claude" aria-label={again ? tr('Sign {name} in again', { name: again.name }) : tr('Add a Claude account')}>
        {body}
      </Surface>
    </Embedded.Provider>
  );
}
