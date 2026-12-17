// Add a provider, step by step (the flow of T3 Code's AddProviderInstanceDialog, MIT; Taskdesk's look): Provider (the
// main kinds, the ACP agents behind "Show more", a search) → Account email or settings (per kind, providerwizard.ts) → Sign in
// (every way the provider signs in, server/loginmethods.ts: a link from a sign-in command with Copy link and a code
// field, a one-time code, the app terminal, or a key field that goes to the key store). The status line follows the
// provider's live status. Opened from Settings › AI providers (A), the model picker's + and ⌘K "Add a provider…".
// Installing an agent is never done from here: an admin gets the exact pinned install command to run.
import { ariaKeys } from './keys.ts';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { api, logoKey, type CatalogEntry, type LoginMethod, type ProviderCatalog, type ProviderKind, type ProviderStatus, type ProviderStub } from './api.ts';
import { KIND_INFO } from './dialogs.tsx';
import { Logo } from './Logo.tsx';
import { TerminalPane } from './TerminalLazy.tsx';
import type { TermSpec } from './Terminal.tsx';
import { TourSignIn } from './TourSignIn.tsx';
import { CopySignInLink } from './CopySignInLink.tsx';
import { reserveLoginTab } from './tourSignIn.ts';
import { AddAccount } from './Team.tsx';
import { CopyBtn } from './Chat.tsx';
import { keyAway } from './surface.tsx';
import { isTyping, inOverlay } from './typing.ts';
import { serverText, useT } from './i18n.ts';
import { refreshModels } from './Models.tsx';
import { StepNumber, Badge, Button, Card, Chip, Dialog, Highlight, Icon, Kbd, Notice, SearchEmpty, SearchField, Segmented, Shimmer, SkeletonRows } from './ui.tsx';
import { buttonClass } from './ui/classes.ts';
import { Button as UiButton } from './components/ui/button.tsx';
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import {
  STEP_LABEL,
  addBody,
  backAction,
  configProblems,
  entryKey,
  existingOf,
  fieldProblem,
  fieldShown,
  fieldsOf,
  initialValues,
  linkHost,
  linkProvider,
  mergeProvider,
  methodsFor,
  moreCount,
  nextStep,
  notInstalled,
  reuses,
  stepsOf,
  updateBody,
  visibleEntries,
  type Values,
  type WizardStep,
} from './providerwizard.ts';

/** The catalog did not load (offline, an error): the kinds Taskdesk always has and the providers the opener passed in
 *  (a function: dialogs.tsx imports this file too). */
const fallback = (existing: Known[] = []): ProviderCatalog => ({
  entries: [
    { kind: 'claude', label: 'Claude', hint: 'Your Claude account.', multi: false }, // i18n-ignore: tr() at render
    ...KIND_INFO.map((k) => ({ kind: k.kind, label: k.label, hint: k.hint, multi: k.kind === 'openrouter' || k.kind === 'anthropic' || k.kind === 'ollama' || k.kind === 'lmstudio' })),
  ],
  existing,
  admin: false,
  canEdit: true,
  server: false,
  shared: false,
});

export type ProviderWizardResult = { provider?: ProviderStatus; checking?: boolean; connected?: boolean; message?: string };

/** A provider already added: its live status when the opener has it, else only what the catalog lists. */
type Known = ProviderStatus | ProviderStub;
const statusOf = (k: Known): ProviderStatus | null => ('ready' in k ? k : null);

export function ProviderWizard({ initialKind, existing, onClose, onAdded }: { initialKind?: ProviderKind; existing?: Known[]; onClose: (result?: ProviderWizardResult) => void; onAdded?: (p: ProviderStatus) => void }) {
  const tr = useT();
  const uid = useId();
  const [catalog, setCatalog] = useState<ProviderCatalog | null>(null);
  const [providers, setProviders] = useState<Known[]>(() => existing ?? []);
  const [step, setStep] = useState<WizardStep>('provider');
  const [entry, setEntry] = useState<CatalogEntry | null>(null);
  const [query, setQuery] = useState('');
  const [more, setMore] = useState(false);
  const [active, setActive] = useState(0);
  const [email, setEmail] = useState('');
  const [values, setValues] = useState<Values>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [prov, setProv] = useState<ProviderStatus | null>(null);
  // The added provider picked again, while its live status is still on the way (prov stays null until it lands).
  const [provId, setProvId] = useState<string | null>(null);
  const [created, setCreated] = useState<ProviderStatus | null>(null);
  const [checkingAfterLogin, setCheckingAfterLogin] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  const closeWizard = useCallback(() => {
    onClose(prov ? { provider: prov, checking: checkingAfterLogin && !prov.ready } : undefined);
  }, [onClose, prov, checkingAfterLogin]);

  useEffect(() => {
    let live = true;
    // Step 1 shows as soon as the catalog is here: it lists the providers already added (`existing`), so it never
    // waits on GET /api/providers, whose live status checks take seconds per CLI provider.
    api.providerCatalog().catch(() => fallback(existing)).then((c) => {
      if (!live) return;
      // Keep the live status the opener passed in for a provider the catalog lists too.
      const list: Known[] = c.existing.map((x) => existing?.find((p) => p.id === x.id) ?? x);
      setCatalog(c);
      setProviders(list);
      const start = initialKind ? c.entries.find((e) => e.kind === initialKind) : undefined;
      if (start) choose(start, list);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shown = useMemo(() => (catalog ? visibleEntries(catalog.entries, { more, query }) : []), [catalog, more, query]);
  useEffect(() => setActive(0), [query, more]);

  /** Picks an entry: one already added (one sign-in per person) goes straight to its sign-in. */
  const choose = (e: CatalogEntry, list = providers) => {
    setEntry(e);
    setError(null);
    setValues(initialValues(e.kind));
    setEmail('');
    setCreated(null);
    setCheckingAfterLogin(false);
    const have = reuses(e, list) ? existingOf(e, list)[0] : null;
    if (have) {
      setProv(statusOf(have));
      setProvId(have.id);
      setStep('signin');
    } else {
      setProv(null);
      setProvId(null);
      setStep(nextStep(e, 'provider') ?? 'signin');
    }
  };

  const problems = entry && step === 'config' ? configProblems(entry.kind, values) : [];
  const forward = async () => {
    if (busy) return;
    if (step === 'provider') return void (shown[active] && choose(shown[active]));
    if (!entry) return;
    if (step === 'identity' && (entry.kind === 'codex' || entry.kind === 'antigravity') && !email.trim()) return setError(tr('Fill this in.'));
    if (step === 'config' && problems.length) return setError(tr(problems[0]));
    const next = nextStep(entry, step);
    if (next !== 'signin') return void (next && (setError(null), setStep(next)));
    if (entry.kind === 'claude') return void setStep('signin');
    // The last step before the sign-in creates (or updates) the provider for this wizard session.
    // Do not push it to the background list until sign-in finishes or the wizard closes.
    setBusy(true);
    setError(null);
    try {
      const p = created
        ? await api.updateProvider(created.id, updateBody(entry, email, values))
        : await api.addProvider(addBody(entry, email, values));
      setCreated(p);
      setProv(p);
      setProvId(p.id);
      setProviders((l) => mergeProvider<Known>(l, p));
      setCheckingAfterLogin(false);
      setStep('signin');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const back = async () => {
    if (busy) return;
    const action = backAction({ step, entry, providers, created, prov: prov ?? (provId ? { id: provId, ready: false } : null), canEdit: !!catalog?.canEdit });
    if (action.step === 'close') return closeWizard();
    setError(null);
    if (action.removeId) {
      setBusy(true);
      try {
        await api.removeProvider(action.removeId);
        setProviders((l) => l.filter((x) => x.id !== action.removeId));
        setCreated(null);
        setProv(null);
        setProvId(null);
        setCheckingAfterLogin(false);
      } catch (e) {
        setError((e as Error).message);
        setBusy(false);
        return;
      } finally {
        setBusy(false);
      }
    }
    setStep(action.step);
  };
  const handleProvUpdate = useCallback((p: ProviderStatus) => {
    setProv(p);
    setProvId(p.id);
    setCreated((c) => (c?.id === p.id ? p : c));
    setProviders((l) => mergeProvider<Known>(l, p));
    if (p.ready) onAdded?.(p);
  }, [onAdded]);

  // Keys: ↵ next, esc back, / search, M show more, 1–9 pick, ↑↓ move; the sign-in step has its own (SignInStep).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (keyAway(boxRef.current) || inOverlay(e) || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      const inField = isTyping(e);
      if (e.key === 'Escape') {
        // In the sign-in step a field or the terminal keeps its own Esc.
        if (inField && step === 'signin') return;
        if (e.target === searchRef.current) return;
        void back();
      } else if (step === 'signin') return;
      else if (e.key === 'Enter' && !e.shiftKey) void forward();
      else if (inField && !(step === 'provider' && (e.key === 'ArrowDown' || e.key === 'ArrowUp'))) return;
      else if (step === 'provider' && e.key === '/') searchRef.current?.focus();
      else if (step === 'provider' && (e.key === 'm' || e.key === 'M') && !query) setMore((m) => !m);
      else if (step === 'provider' && /^[1-9]$/.test(e.key) && shown[Number(e.key) - 1]) choose(shown[Number(e.key) - 1]);
      else if (step === 'provider' && (e.key === 'ArrowDown' || e.key === 'ArrowRight')) setActive((i) => Math.min(shown.length - 1, i + 1));
      else if (step === 'provider' && (e.key === 'ArrowUp' || e.key === 'ArrowLeft')) setActive((i) => Math.max(0, i - 1));
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const steps = entry ? stepsOf(entry) : (['provider', 'identity', 'config', 'signin'] as WizardStep[]);
  const added = (e: CatalogEntry) => reuses(e, providers);
  return (
    <Dialog ref={boxRef} onClose={closeWizard} className="acct-dialog wiz" aria-label={tr('Add a provider')}>
      <div className="wiz-head">
        <h2>{tr('Add a provider')}</h2>
        <ol className="wiz-steps" aria-label={tr('Steps')}>
          {steps.map((s, i) => (
            <li key={s} className={s === step ? 'on' : steps.indexOf(step) > i ? 'done' : ''} aria-current={s === step ? 'step' : undefined}>
              <StepNumber n={i + 1} current={s === step} done={steps.indexOf(step) > i} /> {tr(STEP_LABEL[s])}
            </li>
          ))}
        </ol>
      </div>

      {!catalog ? (
        <SkeletonRows rows={5} meta={false} leading="circle" trailing="chevron" divided label={tr('Loading…')} />
      ) : step === 'provider' ? (
        <>
          <SearchField
            ref={searchRef}
            value={query}
            onChange={setQuery}
            placeholder={tr('Search providers and agents')}
            shortcut="/"
            autoFocus
          />
          <div className="wiz-grid" role="radiogroup" aria-label={tr('Provider')}>
            {shown.map((e, i) => (
              <Card key={entryKey(e)} size="sm" selected={i === active} className="wiz-card" role="radio" aria-checked={i === active} onMouseEnter={() => setActive(i)} onClick={() => choose(e)} aria-keyshortcuts={ariaKeys(i < 9 && i + 1)}>
                <span className="wiz-card-top">
                  <Logo kind={logoKey({ kind: e.kind, agent: e.agent })} size={18} />
                  <span className="wiz-card-name"><Highlight text={tr(e.label)} query={query} /></span>
                  {i < 9 && <Kbd hint>{i + 1}</Kbd>}
                </span>
                {(added(e) || e.installed === false) && (
                  <span className="wiz-card-badges">
                    {added(e) && <Badge tone="ok">{tr('Added')}</Badge>}
                    {e.installed === false && <Badge>{tr('Not installed')}</Badge>}
                  </span>
                )}
              </Card>
            ))}
          </div>
          {!shown.length && <SearchEmpty query={query} things={tr('providers or agents')} onClear={() => setQuery('')} />}
          {!query && moreCount(catalog.entries) > 0 && (
            <Chip size="sm" on={more} className="wiz-more" onClick={() => setMore((m) => !m)} data-tip={tr('More coding agents (ACP) · M')} aria-keyshortcuts={ariaKeys("M")}>
              {more ? tr('Show fewer') : tr('Show more ({n})', { n: moreCount(catalog.entries) })} <Kbd hint>M</Kbd>
            </Chip>
          )}
        </>
      ) : step === 'identity' && entry ? (
        <div className="wiz-body">
          <EntryHead entry={entry} />
          <div className="fields">
            <Label htmlFor={`${uid}-email`}>
              {tr('Account email')}
              <Input id={`${uid}-email`} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} spellCheck={false} autoFocus maxLength={254} />
            </Label>
          </div>
          <p className="acct-note">
            {entry.multi && existingOf(entry, providers).length > 0
              ? entry.account
                ? tr('You have {n} of these already; this one is another account. Sign in with a different login next: when one account hits its limit, chats go on with the other.', { n: existingOf(entry, providers).length })
                : tr('You have {n} of these already; this one is added next to it.', { n: existingOf(entry, providers).length })
              : null}
          </p>
        </div>
      ) : step === 'config' && entry ? (
        <div className="wiz-body">
          <EntryHead entry={entry} />
          {fieldsOf(entry.kind).filter((f) => fieldShown(f, values)).map((f, i) =>
            f.type === 'select' ? (
              <div key={f.id} className="wiz-field">
                <span className="wiz-label">{tr(f.label)}</span>
                <Segmented label={tr(f.label)} value={values[f.id] ?? f.initial ?? ''} onChange={(v) => setValues((x) => ({ ...x, [f.id]: v }))} options={(f.options ?? []).map((o) => ({ value: o.value, label: tr(o.label) }))} />
              </div>
            ) : (
              <div key={f.id} className="fields">
                <Label htmlFor={`${uid}-${f.id}`}>
                  {tr(f.label)}{f.optional ? ` ${tr('(optional)')}` : ''}
                  <Input
                    id={`${uid}-${f.id}`}
                    autoFocus={i === 0}
                    value={values[f.id] ?? ''}
                    onChange={(e) => setValues((x) => ({ ...x, [f.id]: f.type === 'keyName' ? e.target.value.toUpperCase() : e.target.value }))}
                    placeholder={f.placeholder}
                    spellCheck={false}
                    aria-invalid={(!!error && !!fieldProblem(entry.kind, f, values)) || undefined}
                  />
                  {f.hint && <span className="wiz-hint">{tr(f.hint)}</span>}
                </Label>
              </div>
            ),
          )}
        </div>
      ) : step === 'signin' && entry ? (
        <SignInStep
          entry={entry}
          catalog={catalog}
          prov={prov}
          provId={provId}
          onProv={handleProvUpdate}
          onSuccess={(p, message) => onClose({ provider: p, connected: true, message })}
          checkingAfterLogin={checkingAfterLogin}
          onCheckingAfterLogin={setCheckingAfterLogin}
          onBack={() => void back()}
          onClose={closeWizard}
        />
      ) : null}

      {error && <Notice tone="danger" inline>{error}</Notice>}
      {step !== 'signin' && (
        <div className="dialog-bar">
          <Button variant="ghost" kbd="esc" disabled={busy} onClick={() => void back()}>
            {step === 'provider' ? tr('Cancel') : tr('Back')}
          </Button>
          <span className="mrow-fill" />
          {step === 'provider' && <span className="composer-hint"><span className="hint-item"><Kbd>/</Kbd> {tr('search')}</span><span className="hint-item"><Kbd>1</Kbd>–<Kbd>9</Kbd> {tr('pick')}</span></span>}
          <Button busy={busy} variant="primary" kbd="↵" disabled={busy || (step === 'provider' && !shown[active])} onClick={() => void forward()}>
            {busy ? tr('Adding…') : entry && step !== 'provider' && nextStep(entry, step) === 'signin' && entry.kind !== 'claude' ? tr('Add, then sign in') : tr('Next')}
          </Button>
        </div>
      )}
    </Dialog>
  );
}

function EntryHead({ entry }: { entry: CatalogEntry }) {
  const tr = useT();
  return (
    <div className="wiz-entry">
      <Logo kind={logoKey({ kind: entry.kind, agent: entry.agent })} size={20} />
      <span className="wiz-entry-name">{tr(entry.label)}</span>
      <span className="wiz-entry-hint">{serverText(entry.hint)}</span>
    </div>
  );
}

/** The sign-in step: the provider's live status, its sign-in methods, the chosen one's form, "Open docs". */
function SignInStep({
  entry,
  catalog,
  prov,
  provId,
  onProv,
  onSuccess,
  checkingAfterLogin,
  onCheckingAfterLogin,
  onBack,
  onClose,
}: {
  entry: CatalogEntry;
  catalog: ProviderCatalog;
  prov: ProviderStatus | null;
  /** The provider's id while its live status is still on the way (prov null). */
  provId: string | null;
  onProv: (p: ProviderStatus) => void;
  onSuccess: (p: ProviderStatus, message?: string) => void;
  checkingAfterLogin: boolean;
  onCheckingAfterLogin: (v: boolean) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const tr = useT();
  const claude = entry.kind === 'claude';
  const id = claude ? 'claude' : (prov?.id ?? provId ?? undefined);
  const [status, setStatus] = useState<ProviderStatus | null>(prov);
  const [method, setMethod] = useState<string | null>(null);
  const [term, setTerm] = useState<TermSpec | null>(null);
  const [login, setLogin] = useState<{ provider: 'claude' | 'codex' | 'antigravity'; spec: TermSpec; tab: Window | null } | null>(null);
  const [showTerm, setShowTerm] = useState(false);
  const [key, setKey] = useState('');
  const [orUrl, setOrUrl] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const cancelLogin = useRef<(() => void) | null>(null);
  const attempted = useRef(false);
  const exitConfirmed = useRef(false);
  const loginMessage = useRef<string | undefined>(undefined);
  const success = useRef(onSuccess);
  success.current = onSuccess;
  const bodyRef = useRef<HTMLDivElement>(null);
  const checkSeq = useRef(0);
  const inFlight = useRef(false);

  // The status, again every 3 s until it is ready (a sign-in finishing in the terminal or the browser shows here).
  // Sequence numbers prevent an older slow pre-login poll from overwriting a newer post-login check.
  const check = useCallback((force = false) => {
    if (!id) return;
    if (!force && inFlight.current) return;
    const seq = ++checkSeq.current;
    inFlight.current = true;
    if (force) setChecking(true);
    api.providerStatus(id).then((p) => {
      if (seq !== checkSeq.current) return;
      setStatus(p);
      if (!claude) onProv(p);
      if (p.ready && !p.sharedFrom) {
        if (attempted.current) {
          attempted.current = false;
          cancelLogin.current = null;
          success.current(p, loginMessage.current);
        }
        onCheckingAfterLogin(false);
        void refreshModels();
      } else if (exitConfirmed.current) {
        setNote(p.sharedFrom ? tr("The sign-in did not finish.") : serverText(p.status));
        onCheckingAfterLogin(false);
        setLogin(null);
        setTerm(null);
      }
    }).catch((e) => { if (seq === checkSeq.current) setNote((e as Error).message); }).finally(() => {
      if (seq === checkSeq.current) {
        inFlight.current = false;
        setChecking(false);
      }
    });
  }, [id, claude, onProv, onCheckingAfterLogin]);
  useEffect(() => {
    check(true);
    if (status?.ready && !status.sharedFrom) return;
    const t = setInterval(() => check(false), 3000);
    return () => { clearInterval(t); checkSeq.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [check, status?.ready, status?.sharedFrom]);
  useEffect(() => () => cancelLogin.current?.(), []);

  const openRouterBrowser = !catalog.server || window.location.protocol === 'https:';
  const methods: LoginMethod[] = status ? methodsFor(status, { openRouterBrowser }) : [];
  const m = methods.find((x) => x.id === method) ?? methods[0];
  const missing = entry.installed === false || notInstalled(status?.status);
  const docs = status?.docs ?? entry.docs;
  const ready = !!status?.ready && !status.sharedFrom;

  const reset = () => {
    attempted.current = false;
    exitConfirmed.current = false;
    cancelLogin.current?.();
    login?.tab?.close();
    setLogin(null);
    setTerm(null);
    setOrUrl(null);
    setNote(null);
    setShowTerm(false);
  };
  const pick = (mid: string) => {
    if (mid === m?.id) return;
    reset();
    setMethod(mid);
    setKey('');
  };

  /** Starts the chosen method: a sign-in command (its link opened), the terminal, OpenRouter's browser sign-in. */
  const start = async () => {
    if (!m || busy || !id) return;
    reset();
    attempted.current = !claude;
    const lp = linkProvider(entry.kind, m);
    const label = tr('{name}: sign in', { name: status?.name ?? tr(entry.label) });
    if (m.kind === 'key') return;
    setBusy(true);
    try {
      if (entry.kind === 'openrouter' && m.kind === 'browser') {
        const tab = reserveLoginTab();
        const r = await api.authorizeOpenRouter(id);
        setOrUrl(r.url);
        if (tab && !tab.closed) tab.location.href = r.url;
        else if (navigator.userAgent.includes('Electron')) window.open(r.url, '_blank', 'noopener');
        return;
      }
      const tab = lp && m.kind === 'browser' ? reserveLoginTab() : null;
      setShowTerm(m.kind === 'device');
      if (lp) setLogin({ provider: lp, spec: { id: '', label }, tab });
      const r = claude ? await api.loginAccount('', m.id as 'subscription' | 'console' | 'sso') : await api.providerLogin(id, m.id);
      if (lp) setLogin({ provider: lp, spec: { id: r.terminalId, label }, tab });
      else setTerm({ id: r.terminalId, label });
    } catch (e) {
      attempted.current = false;
      setLogin(null);
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /** A key: an agent provider first names the env var it is kept under; then into the key store. */
  const saveKey = async () => {
    if (!m || m.kind !== 'key' || !m.keyName || !key.trim() || busy || !status) return;
    setBusy(true);
    setNote(null);
    try {
      if (status.key !== m.keyName && (status.kind === 'acp' || status.kind === 'antigravity')) await api.updateProvider(status.id, { key: m.keyName });
      const st = await api.setProviderKey(status.id, key.trim());
      setKey('');
      setStatus(st);
      onProv(st);
      if (st.ready && !st.sharedFrom) { void refreshModels(); onSuccess(st); }
      else setNote(serverText(st.status));
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (keyAway(bodyRef.current) || inOverlay(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const inField = isTyping(e);
      if (e.key === 'Enter' && !e.shiftKey) {
        if (inField && m?.kind === 'key') void saveKey();
        else if (inField) return;
        else if (ready) onClose();
        else if (m && m.kind !== 'key' && !login && !term && !orUrl) void start();
        else return;
      } else if (inField) return;
      else if (/^[1-9]$/.test(e.key) && methods[Number(e.key) - 1]) pick(methods[Number(e.key) - 1].id);
      else if ((e.key === 'd' || e.key === 'D') && docs) window.open(docs, '_blank', 'noopener');
      else if (e.key === 'r' || e.key === 'R') check(true);
      else if ((e.key === 't' || e.key === 'T') && login) setShowTerm((s) => !s);
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const lp = m ? linkProvider(entry.kind, m) : null;
  const verifying = checkingAfterLogin && !ready;
  const onConnected = () => {
    attempted.current = true;
    exitConfirmed.current = true;
    onCheckingAfterLogin(true);
    check(true);
  };
  return (
    <>
      <div className="wiz-body wiz-signin" ref={bodyRef}>
        <div className="wiz-account">
          <Logo kind={logoKey({ kind: entry.kind, agent: entry.agent })} size={32} />
          <div>
            <div className="wiz-entry-name">{status?.name ?? tr(entry.label)}</div>
            {status?.email && <div className="wiz-email">{status.email}</div>}
          </div>
          {ready && !verifying && <Badge tone="ok">{tr('Ready')}</Badge>}
        </div>
        <Notice className="wiz-status" tone={status && !ready && !verifying ? 'warn' : 'neutral'}
          action={
            <Button variant="ghost" kbd="R" busy={checking} onClick={() => check(true)} tip={tr('Check the status again · R')}><Icon name="refresh" />{tr('Check again')}</Button>
          }>
          {verifying ? (
            <Shimmer>{tr('Sign-in complete. Checking your connection…')}</Shimmer>
          ) : status ? (
            serverText(status.status) || (ready ? tr('Ready') : tr('Not ready'))
          ) : (
            <Shimmer>{tr('Checking…')}</Shimmer>
          )}
        </Notice>

        {/* Claude adds an account each time (several accounts take turns at their limits), also when one is ready. */}
        {claude && ready && catalog.admin !== false && <p className="tm-note">{tr('Claude is ready. Add another Claude account here: chats move to the next account when one reaches its limit.')}</p>}
        {claude && ready && catalog.admin === false && <p className="tm-note">{tr('Claude is ready. Add your own Claude account here to bring your claude.ai connectors.')}</p>}
        {ready && !claude ? (
          <p className="tm-note">{tr('{name} is ready. New chats can run on it: pick it in the model picker.', { name: status?.name ?? tr(entry.label) })}</p>
        ) : missing ? (
          <div className="wiz-install">
            {catalog.admin && entry.install ? (
              <>
                <p className="tm-note">{tr('{name} is not installed on this server. Run this once as root (the pinned version), then check again:', { name: tr(entry.label) })}</p>
                <div className="wiz-copy"><code>{entry.install}</code><CopyBtn text={entry.install} /></div>
              </>
            ) : catalog.server && catalog.admin && entry.kind === 'acp' ? (
              <p className="tm-note">{tr('Taskdesk has no pinned version of {name} yet, so it cannot be installed on this server.', { name: tr(entry.label) })}</p>
            ) : catalog.server ? (
              <p className="tm-note">{tr('{name} is not installed on this server. Ask an admin to install it.', { name: tr(entry.label) })}</p>
            ) : (
              <p className="tm-note">{tr('{name} is not installed on this computer. Install its command line tool, then check again.', { name: tr(entry.label) })}</p>
            )}
          </div>
        ) : claude && catalog.server ? (
          catalog.admin ? (
            <AddAccount onCancel={onBack} onDone={(msg) => { loginMessage.current = msg; attempted.current = true; check(true); }} />
          ) : (
            <AddAccount own onCancel={onBack} onDone={(msg) => { loginMessage.current = msg; attempted.current = true; check(true); }} />
          )
        ) : !methods.length ? (
          <p className="tm-note">{status && (status.kind === 'ollama' || status.kind === 'lmstudio') ? tr('Nothing to sign in to. Start the server on this computer; the status updates by itself.') : tr('Nothing to sign in to.')}</p>
        ) : (
          <>
            {methods.length > 1 && (
              <Segmented label={tr('Sign-in method')} className="wiz-methods" value={m.id} onChange={pick} options={methods.map((x, i) => ({ value: x.id, label: serverText(x.label), kbd: i < 9 ? i + 1 : undefined, tip: x.hint ? serverText(x.hint) : undefined }))} />
            )}
            {m.hint && <p className="tm-note">{serverText(m.hint)}</p>}
            {m.kind === 'key' ? (
              <form className="tm-row" onSubmit={(e) => (e.preventDefault(), void saveKey())}>
                <Input type="password" autoComplete="off" spellCheck={false} autoFocus value={key} onChange={(e) => setKey(e.target.value)} placeholder={tr('Paste the key ({key})', { key: m.keyName ?? '' })} aria-label={tr('Your key for {name}', { name: status?.name ?? '' })} />
                <Button busy={busy} variant="primary" kbd="↵" type="submit" disabled={!key.trim() || busy}>{busy ? tr('Checking…') : tr('Save key')}</Button>
              </form>
            ) : orUrl ? (
              <div className="tm-actions">
                <UiButton asChild variant="default" className={buttonClass('primary')}><a href={orUrl} target="_blank" rel="noreferrer" data-here="">{tr('Open sign-in page')}</a></UiButton>
                <CopySignInLink key={orUrl} url={orUrl} />
              </div>
            ) : login ? (
              <>
                <TourSignIn provider={login.provider} spec={login.spec} tab={login.tab} terminal={showTerm} cancel={cancelLogin} onConnected={onConnected} onHideTerminal={() => setShowTerm(false)} onRetry={() => void start()} />
                <Button size="sm" variant="ghost" kbd="T" onClick={() => setShowTerm((s) => !s)}>{showTerm ? tr('Hide the terminal') : tr('Show the terminal')}</Button>
              </>
            ) : term ? (
              <div className="tm-term"><TerminalPane key={term.id} spec={term} onClose={() => (setTerm(null), check(true))} /></div>
            ) : (
              <div className="tm-actions wiz-start">
                <Button variant="primary" kbd="↵" busy={busy} onClick={() => void start()}>
                  {lp || m.kind === 'browser' ? tr('Sign in') : tr('Open the terminal')}
                </Button>
                {m.command && !lp && <span className="tm-note">{tr('Runs: {cmd}', { cmd: m.command })}</span>}
              </div>
            )}
            {m.link && m.kind === 'key' && linkHost(m.link) && (
              <a className="wiz-link" href={m.link} target="_blank" rel="noreferrer" title={m.link}>
                {tr('Get a key')} <span className="wiz-host">· {linkHost(m.link)}{m.linkFromAgent ? ` · ${tr('link from the agent')}` : ''}</span>
              </a>
            )}
          </>
        )}
        {note && <Notice tone="neutral" inline>{serverText(note)}</Notice>}
      </div>
      <div className="dialog-bar">
        <Button variant="ghost" kbd="esc" onClick={onBack}>{tr('Back')}</Button>
        {docs && (
          <UiButton asChild variant="ghost" className={buttonClass('ghost')}><a href={docs} target="_blank" rel="noreferrer" data-tip={tr('Open the docs · D')} aria-keyshortcuts={ariaKeys("D")}>{tr('Open docs')} <Kbd hint>D</Kbd></a></UiButton>
        )}
        <span className="mrow-fill" />
        <Button variant={ready ? 'primary' : 'ghost'} kbd={ready && !claude ? '↵' : undefined} onClick={onClose}>{ready ? tr('Done') : tr('Finish later')}</Button>
      </div>
    </>
  );
}
