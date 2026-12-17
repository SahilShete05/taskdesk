import { ProviderEmailForm } from './ProviderEmail.tsx';
import { useAntigravitySignIn } from './AntigravitySignIn.tsx';
import { ariaKeys, keyText, modKey } from './keys.ts';
import { paletteKeys } from './keymap.ts';
import { fold, rankBy } from './search.ts';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Logo } from './Logo.tsx';
import { lazyPage } from './lazypage.tsx';
import { mergeProvider } from './providerwizard.ts';
const ProviderWizard = lazyPage(() => import('./ProviderWizard.tsx').then((m) => m.ProviderWizard), false);
import { I } from './icons.tsx';
import { Badge, Button, Empty, Highlight, InfoTip, Notice, Progress, SearchEmpty, SearchField, Shimmer, Skeleton, Kbd } from './ui.tsx';
import { api, logoKey, signsIn, type Account, type Fallback, type Model, type ProviderKind, type ProviderStatus, type ProviderStub, type SwitchMode, type Task, type Use, type UsageWindow } from './api.ts';
import { record } from './undo.ts';
import { ModelPicker } from './ModelPicker.tsx';
import { AUTO_PICK, isAutoPick, modelName, refreshModels, setCachedUse, useModels } from './Models.tsx';
import { amAdmin, isMultiplayer } from './team.ts';
import type { ReactNode } from 'react';
import { at, DAY, nextWeekday, suggestWhen, tomorrowAt } from './when.ts';
import { CloseButton, Surface, keyAway } from './surface.tsx';
import { Input } from './components/ui/input.tsx';
import { Checkbox } from './components/ui/checkbox.tsx';
import { Label } from './components/ui/label.tsx';
import { NO_PROVIDER, VENDORS, byVendor, minutesText, providerLimit, providerWins, vendorOf, vendorOrder, type Win } from './vendors.ts';
import { rowMenuOpen, type Item } from './RowMenu.tsx';
import { SecretLink } from './secretlink.tsx';
import { ProviderCard, type KeyHint } from './ProviderCard.tsx';
import { SetTitle } from './Settings.tsx';
import { SubscriptionOrder, type OrderHandle } from './SubscriptionOrder.tsx';
import { serverText, uiLocale, t, useT, whenAt } from './i18n.ts';
import { useConfirm } from './ConfirmDialog.tsx';
import { inOverlay } from './typing.ts';
import { accountLabel, agentIdOf, capHit, statusLoader } from './provideraccount.ts';
import { inUseFromStatuses, rowInUse, type InUse } from './inuse.ts';
import { roomOf } from './suborder.ts';
import { ProviderAccounts, addAccountLabel, showsAccounts } from './ProviderAccounts.tsx';

const inElectron = navigator.userAgent.includes('Electron');

/** A key column text ("⇧1 – ⇧9, then ⇧↵") with its keys as keycaps; words between them stay text. */
const KEY = /^(?:[⌘⇧⌥⌃]*(?:[A-Z0-9↵↑↓\\`?]|Tab)|[⌘⇧⌥⌃]+,|esc)$/;
export function keycaps(text: string): ReactNode {
  if (text === '/') return <Kbd>/</Kbd>;
  return text.split(/\s+/).filter(Boolean).map((part, i) => {
    const comma = part.endsWith(',') && part.length > 1 && !/^[⌘⇧⌥⌃]+,$/.test(part); // "⌘," is the settings key
    const word = comma ? part.slice(0, -1) : part;
    return (
      <span key={i} className="keys-part">
        {KEY.test(word) ? <Kbd>{word}</Kbd> : word === 'or' ? t('or') : word === 'then' ? t('then') : keyText(word)}
        {comma ? ',' : ''}
      </span>
    );
  });
}

export function resetText(ms: number | null): string {
  if (!ms) return '';
  const left = ms - Date.now();
  if (left <= 0) return t('resets now');
  if (left < 24 * 3600_000) {
    const mins = Math.round(left / 60_000);
    if (mins <= 0) return t('resets now');
    const at = new Intl.DateTimeFormat(uiLocale(), { hour: 'numeric', minute: '2-digit' }).format(ms);
    return t('resets in {time} · {at}', { time: minutesText(mins), at });
  }
  return t('resets {when}', { when: new Intl.DateTimeFormat(uiLocale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(ms) });
}

/** The reset time short enough for a narrow bar's own line: "resets in 2h 10m" within a day, else "resets Fri 9:00". */
export function resetShort(ms: number | null): string {
  if (!ms) return '';
  const mins = Math.round((ms - Date.now()) / 60_000);
  if (mins >= 24 * 60) return resetText(ms);
  if (mins <= 0) return t('resets now');
  return t('resets in {time}', { time: minutesText(mins) });
}

export function Bar({ label, w, tip, resetBelow }: { label: string; w: UsageWindow | null; /** The tooltip instead of the reset time (LimitBars: every window). */ tip?: string; /** The reset time on its own line under the bar (narrow rows), always shown. */ resetBelow?: boolean }) {
  const tr = useT();
  if (!w)
    return (
      <div className="ubar none" title={tr('Claude did not report this limit')}>
        <div className="ubar-top">
          <span>
            {label} <b>—</b>
          </span>
          <span>{tr('not reported')}</span>
        </div>
        <Progress value={0} />
      </div>
    );
  const used = Math.max(0, Math.min(100, Math.round(w.pct)));
  return (
    // The same as the iPhone: the bar fills with what is used, the number says the same, red from 90 %.
    <div className={`ubar ${used >= 90 ? 'full' : ''}`} title={tip ?? (w.resetsAt ? `${label}: ${resetText(w.resetsAt)}` : undefined)}>
      <div className="ubar-top">
        <span>
          {label} <b>{tr('{n}% used', { n: used })}</b>
        </span>
        <span>{w.resetsAt && !resetBelow ? resetText(w.resetsAt) : ''}</span>
      </div>
      <Progress value={used} tone={used >= 90 ? 'bad' : 'accent'} />
      {resetBelow && w.resetsAt ? <span className="ubar-reset">{resetShort(w.resetsAt)}</span> : null}
    </div>
  );
}

/** The 5-hour and weekly bars of an account, each with its reset time under it; an account with only a weekly limit
 *  (Claude Ultra) shows no 5-hour bar. */
export function UsageBars({ usage }: { usage: NonNullable<Account['usage']> }) {
  const tr = useT();
  return (
    <span className="acct-bars">
      {usage.noFiveHour ? (
        <span className="ubar-nolimit" title={tr('Claude reports only a weekly limit for this account')}>
          {tr('No 5-hour limit reported')}
        </span>
      ) : (
        <Bar label="5 h" w={usage.fiveHour} resetBelow />
      )}
      <Bar label={tr('Week')} w={usage.sevenDay} resetBelow />
      {usage.scoped?.map((s) => <Bar key={s.label} label={tr('{model} · week', { model: s.label })} w={s} resetBelow />)}
    </span>
  );
}

/** Two columns for an account or provider: the short limit (5 h or day) left, the long one (week or month) right, each
 *  the fullest of its kind (a model group's week counts as a week), so both the 5-hour and the weekly limit are in sight.
 *  The columns stay put: an account with only one kind (Claude Ultra: no 5 h; an OpenRouter key with a daily cap) shows
 *  a quiet "No … limit" in the other column, so every row's week sits under every other row's week. Each bar says when
 *  it resets on a line of its own, also while the account is far from its limit; every window with its reset time is
 *  the tooltip of both. Nothing when it reports none. */
export function LimitBars({ wins, noFiveHour, checkedAt }: { wins: Win[]; noFiveHour?: boolean; checkedAt?: number }) {
  const tr = useT();
  const fullest = (list: Win[]) => list.reduce<Win | null>((best, x) => (!best || x.pct > best.pct ? x : best), null);
  const short = fullest(wins.filter((x) => !x.long));
  const long = fullest(wins.filter((x) => x.long));
  if (!short && !long) return null;
  const cap = (n: string) => n[0].toUpperCase() + n.slice(1);
  const tip = wins.map((x) => `${cap(x.name)}: ${tr('{n}% used', { n: Math.round(x.pct) })}${x.resetsAt ? ` · ${resetText(x.resetsAt)}` : ''}`).join('\n');
  const bar = (w: Win) => <Bar label={cap(w.name)} w={{ pct: w.pct, resetsAt: w.resetsAt }} tip={tip} resetBelow />;
  return (
    <span className="acct-bars">
      {short ? bar(short) : noFiveHour ? <span className="ubar-nolimit">{tr('No 5-hour limit')}</span> : <span aria-hidden="true" />}
      {long ? bar(long) : null}
      {checkedAt ? <UsageTime at={checkedAt} /> : null}
    </span>
  );
}

/** A Claude account's windows for LimitBars: 5 h (none when Claude reports only a weekly limit), week, per-model weeks. */
export function claudeWins(usage: NonNullable<Account['usage']>): Win[] {
  return [
    !usage.noFiveHour && usage.fiveHour ? { name: '5 h', pct: usage.fiveHour.pct, resetsAt: usage.fiveHour.resetsAt ?? null } : null,
    usage.sevenDay ? { name: t('Week'), pct: usage.sevenDay.pct, resetsAt: usage.sevenDay.resetsAt ?? null, long: true } : null,
    ...(usage.scoped ?? []).map((x) => ({ name: t('{model} · week', { model: x.label }), pct: x.pct, resetsAt: x.resetsAt ?? null, long: true })),
  ].filter((x): x is Win => !!x);
}

/** A provider's usage windows as bars (Antigravity per model group, Codex 5 h and week), each with its reset time under
 *  it; nothing when it reports none. */
export function WinBars({ wins, checkedAt }: { wins: Win[]; checkedAt?: number }) {
  if (!wins.length) return null;
  return (
    <span className="acct-bars">
      {wins.map((w) => (
        <Bar key={w.name} label={w.name[0].toUpperCase() + w.name.slice(1)} w={{ pct: w.pct, resetsAt: w.resetsAt }} resetBelow />
      ))}
      {checkedAt ? <UsageTime at={checkedAt} /> : null}
    </span>
  );
}

function UsageTime({ at }: { at: number }) {
  const tr = useT();
  const d = new Date(at);
  const when = d.toLocaleString(uiLocale(), { ...(d.toDateString() === new Date().toDateString() ? {} : { dateStyle: 'short' }), timeStyle: 'short' });
  return <span className="ubar-reset usage-checked">{tr('checked {when}', { when })}</span>;
}

const minutesAgo = (at: number) => {
  const m = Math.round((Date.now() - at) / 60_000);
  // Hours rounded before the comparison: "2 days ago", never "48 h ago".
  return m < 1 ? t('just now') : m < 60 ? t('{n} min ago', { n: m }) : Math.round(m / 60) < 48 ? t('{n} h ago', { n: Math.round(m / 60) }) : t('{n} days ago', { n: Math.round(m / 1440) });
};

export const KIND_INFO: { kind: ProviderKind; label: string; hint: string; baseUrl?: string; key?: string; keyOptional?: boolean }[] = [
  { kind: 'openrouter', label: 'OpenRouter', hint: 'Any model on OpenRouter, also open-source models (Qwen, Kimi, GLM, DeepSeek). Pay per token with an API key.', key: 'OPENROUTER_API_KEY' }, // i18n-ignore: tr() at render
  { kind: 'codex', label: 'OpenAI Codex', hint: 'The Codex agent: sign in with your ChatGPT plan, or use an OpenAI API key.', key: 'OPENAI_API_KEY', keyOptional: true }, // i18n-ignore: tr() at render
  { kind: 'antigravity', label: 'Google Antigravity', hint: 'The Antigravity agent (Gemini): sign in with your Google account. Google AI Pro or Ultra gives Gemini 4 Neon.', keyOptional: true }, // i18n-ignore: tr() at render
  { kind: 'ollama', label: 'Ollama', hint: 'Models on this machine. Ollama 0.14 or newer must run (ollama serve).', baseUrl: 'http://127.0.0.1:11434', keyOptional: true }, // i18n-ignore: tr() at render
  { kind: 'lmstudio', label: 'LM Studio', hint: 'Models on this machine. LM Studio 0.4.1 or newer with the server on.', baseUrl: 'http://127.0.0.1:1234', keyOptional: true }, // i18n-ignore: tr() at render
  { kind: 'anthropic', label: 'Custom endpoint', hint: 'Any Anthropic-compatible API: a LiteLLM proxy, a gateway, the Anthropic API.', baseUrl: '', keyOptional: true }, // i18n-ignore: tr() at render
];

type Row = { type: 'acct'; a: Account } | { type: 'prov'; p: ProviderStatus } | { type: 'pacct'; p: ProviderStatus; a: ProviderStatus };

/** ⇧A: the Claude accounts with their usage, the other providers (OpenRouter, Codex, local models), and adding one. */
export function AccountSwitch({
  waiting,
  loginExpired = 0,
  noModel = 0,
  onClose,
  onSwitched,
  onTerminal,
  onStartTerminal,
  server = false,
  providersOnly = false,
}: {
  server?: boolean;
  /** Shared server: the Claude accounts have their own page (Team.tsx); this one shows only the other providers. */
  providersOnly?: boolean;
  waiting: number;
  /** Of the waiting tasks, those that stopped because the Claude login expired. */
  loginExpired?: number;
  /** Of the waiting tasks, those that stopped because no model was ever connected (a fresh install or server). */
  noModel?: number;
  onClose: () => void;
  onSwitched: (message: string) => void;
  onTerminal: (terminalId: string, label: string) => void;
  /** Instant: the terminal opens at once ("Starting…") and connects when the call has started it. */
  onStartTerminal?: (label: string, call: () => Promise<{ terminalId: string }>) => void;
}) {
  const tr = useT();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [stubs, setStubs] = useState<ProviderStub[] | null>(null);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [loadedIds, setLoadedIds] = useState<Set<string>>(() => new Set());
  const [preferred, setPreferred] = useState<InUse | null>();
  const [fastSubs, setFastSubs] = useState<string[] | undefined>(undefined);
  const [fastFallback, setFastFallback] = useState<Fallback | undefined>(undefined);
  const [fastModes, setFastModes] = useState<Record<string, SwitchMode>>({});
  const [providersLoading, setProvidersLoading] = useState(true);
  const loadSeq = useRef(0);
  const [use, setUse] = useState<Use>(null);
  const [models, setModels] = useState<Model[]>([]);
  const [error, setError] = useState<string | null>(null);
  const orderRef = useRef<OrderHandle>(null);
  const [chrome, setChrome] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [choose, setChoose] = useState<ProviderStatus | null>(null);
  // The add-provider wizard: true, or the kind of an agent that gets another account (Add account, U).
  const [adding, setAdding] = useState<ProviderKind | boolean>(false);
  // The agents that take another account (Codex; Antigravity on a shared server), for a person who may add providers.
  const [accountKinds, setAccountKinds] = useState<ProviderKind[]>([]);
  useEffect(() => {
    let live = true;
    api.providerCatalog().then((c) => live && setAccountKinds(c.canEdit ? c.entries.filter((e) => e.multi && e.account).map((e) => e.kind) : []), () => {});
    return () => void (live = false);
  }, []);
  const [confirmUi, ask] = useConfirm();
  const [accountsLoading, setAccountsLoading] = useState(true);
  const loading = accountsLoading || providersLoading;
  // Shared server: each person types their own provider key here (no terminal, no env file).
  const [emailFor, setEmailFor] = useState<string | null>(null);
  const [keyFor, setKeyFor] = useState<ProviderStatus | null>(null);
  const [keyValue, setKeyValue] = useState('');
  // Mac only: the email of a Claude account to add (taskdesk signs it in, in a terminal). null = the form is closed.
  const [newEmail, setNewEmail] = useState<string | null>(null);

  // In vendor sections (Google, OpenAI, open source), the order the keys and the numbers follow too.
  // Vendors in the one order of vendors.ts: Claude first (its own block), then ready ones, then by name.
  const otherStubs = (stubs ?? providers).filter((p) => p.id !== 'claude');
  const providerById = new Map(providers.map((p) => [p.id, p]));
  const vendorSections = vendorOrder(
    byVendor(otherStubs).map(({ vendor, providers: vStubs }) => {
      const secLoading = vStubs.some((s) => !loadedIds.has(s.id));
      const list = vStubs.map((s) => providerById.get(s.id)).filter((p): p is ProviderStatus => !!p);
      return { id: vendor.id, label: vendor.label, ready: secLoading ? true : list.some((p) => p.ready), list, stubs: vStubs, loading: secLoading };
    }),
  );
  const others = vendorSections.flatMap((s) => (s.loading ? [] : s.list));
  const shownAccounts = providersOnly ? [] : (accounts ?? []);
  const claudeRows: Row[] = shownAccounts.map((a) => ({ type: 'acct' as const, a }));
  // An agent with several accounts shows its accounts only (ProviderAccounts), one row each.
  const provRows: Row[] = others.flatMap((p): Row[] => (showsAccounts(p) ? (p.accounts?.length ? p.accounts : [p]).map((a) => ({ type: 'pacct' as const, p, a })) : [{ type: 'prov' as const, p }]));
  // The cards in the order they show; 1–9 and ↑ ↓ follow it. Adding is the head's button (A) and the Claude head's (N).
  // Claude first (vendors.ts `vendorOrder`), then the other vendors.
  const rows: Row[] = [...claudeRows, ...provRows];
  const canAddAccount = !!accounts && !server && !providersOnly;

  const providersReq = useRef(0);
  const [checkingIds, setCheckingIds] = useState<string[]>([]);
  const loadProviders = useCallback(() => {
    const seq = ++loadSeq.current;
    setProvidersLoading(true);
    api.models().then((m) => seq === loadSeq.current && setModels(m)).catch(() => undefined);
    api
      .providersFast()
      .then(async (fast) => {
        if (seq !== loadSeq.current) return;
        setStubs(fast.providers);
        setUse(fast.use);
        setPreferred(fast.preferredAccount);
        setFastSubs(fast.subscriptions ?? []);
        setFastFallback(fast.fallback);
        if (fast.switchModes) setFastModes(fast.switchModes);
        const validIds = new Set(fast.providers.map((p) => p.id));
        setProviders((prev) => prev.filter((p) => validIds.has(p.id)));
        const claudeStub = fast.providers.find((p) => p.id === 'claude');
        const vendorGroups = byVendor(fast.providers.filter((p) => p.id !== 'claude'));
        // An agent with several accounts comes folded from the whole list (provideraccount.ts statusLoader).
        const statuses = statusLoader(api.providerStatus, () => api.providers().then((r) => r.providers));
        const claudeTask = claudeStub
          ? api
              .providerStatus(claudeStub.id)
              .then((st) => {
                if (seq !== loadSeq.current) return;
                setProviders((prev) => [...prev.filter((x) => x.id !== st.id), st]);
                setLoadedIds((prev) => new Set(prev).add(st.id));
              })
              .catch(() => {})
          : Promise.resolve();
        const vendorTasks = vendorGroups.map(({ providers: groupStubs }) =>
          statuses(groupStubs)
            .then((statuses) => {
              if (seq !== loadSeq.current) return;
              const ids = new Set(statuses.map((s) => s.id));
              setProviders((prev) => [...prev.filter((x) => !ids.has(x.id)), ...statuses]);
              setLoadedIds((prev) => {
                const next = new Set(prev);
                for (const s of statuses) next.add(s.id);
                return next;
              });
              setCheckingIds((prev) => prev.filter((id) => !ids.has(id)));
            })
            .catch((e) => seq === loadSeq.current && setError((e as Error).message)),
        );
        await Promise.all([claudeTask, ...vendorTasks]);
        if (seq === loadSeq.current) setCheckingIds([]);
      })
      .catch(() =>
        api
          .providers()
          .then((r) => {
            if (seq !== loadSeq.current) return;
            setStubs(r.providers.map((p) => ({ id: p.id, kind: p.kind, name: p.name, ...(p.agent ? { agent: p.agent } : {}) })));
            setProviders(r.providers);
            setLoadedIds(new Set(r.providers.map((p) => p.id)));
            setCheckingIds([]);
            setPreferred(r.preferredAccount);
            setFastSubs(r.subscriptions ?? []);
            setFastFallback(r.fallback);
            if (r.switchModes) setFastModes(r.switchModes);
            setUse(r.use);
          })
          .catch((e) => {
            if (seq !== loadSeq.current) return;
            setCheckingIds([]);
            setError((e as Error).message);
          }),
      )
      .finally(() => {
        if (seq === loadSeq.current) setProvidersLoading(false);
      });
  }, []);
  const load = useCallback(() => {
    setError(null);
    setAccountsLoading(true);
    loadProviders();
    api
      .accounts()
      .finally(() => setAccountsLoading(false))
      .then((a) => {
        setAccounts(a);
        // Start on the usable account with the most 5-hour room (weekly room for an account without a 5-hour limit).
        const best = a
          .map((x, i) => ({ i, ok: !x.active && !x.expired, left: 100 - ((x.usage?.noFiveHour ? x.usage.sevenDay?.pct : x.usage?.fiveHour?.pct) ?? 50) }))
          .filter((x) => x.ok)
          .sort((p, q) => q.left - p.left)[0];
        setActive(best?.i ?? 0);
      })
      .catch((e) => setError((e as Error).message));
  }, [loadProviders]);
  useEffect(load, [load]);

  // "In use": the one account across every agent that new tasks take (inuse.ts, the server's rule), worked out once
  // every status is in; while one is still loading the last answer stays.
  const lastInUse = useRef<InUse | null | undefined>(undefined);
  if (!providersLoading && accounts && (stubs ?? []).every((x) => loadedIds.has(x.id))) {
    const now = accounts.find((a) => a.active)?.usage;
    const claudeRoom = now ? roomOf([now.fiveHour, now.sevenDay].filter((w): w is NonNullable<typeof w> => !!w)) : null;
    lastInUse.current = inUseFromStatuses(providers, use && !isAutoPick(use) ? use : null, fastSubs ?? [], fastFallback?.by ?? 'order', claudeRoom, Date.now(), preferred, { ...fastModes, ...(fastFallback?.modes ?? {}) });
  }
  const inUseNow = lastInUse.current ?? null;
  const claudeInUse = (a: Account) => rowInUse(inUseNow, { claude: true, active: !!a.active }, !!a.active && !(use && !isAutoPick(use) && agentIdOf(use.provider, providers) !== 'claude'));
  // Every Claude account but the one in use is clickable: "Use for new chats".
  const acctUsable = (a: Account) => !a.expired && !a.limitedUntil && !claudeInUse(a);

  // A single-user install switches its active Claude login before recording the temporary pick.
  const useForNew = (agent: string, account: string, name: string, first: (() => Promise<unknown>) | undefined, undoFirst: (() => Promise<unknown>) | undefined) => {
    const wasUse = use;
    record(tr('New chats use {name}', { name }), async () => {
      await undoFirst?.();
      if (preferred) await api.useForNew(preferred.agent, preferred.account);
      else if (wasUse && !isAutoPick(wasUse)) await api.use(wasUse.provider, wasUse.model);
      else await api.use('auto', 'auto');
      void refreshModels();
      loadProviders();
    });
    onSwitched(tr('Switching to {email}…', { email: name }));
    onClose();
    (first ? first() : Promise.resolve())
      .then(() => api.useForNew(agent, account))
      .then((r) => (setPreferred({ agent, account }), setUse(r.use), load(), void refreshModels(), onSwitched(`${tr('New chats use {name}.', { name })}${r.resumed ? ` ${tr(r.resumed > 1 ? '{n} chats go on.' : '{n} chat goes on.', { n: r.resumed })}` : ''}`)))
      .catch((e) => (load(), void refreshModels(), onSwitched(tr('Could not switch: {error}', { error: (e as Error).message }))));
  };
  const pickAccount = (a: Account) => {
    if (busy) return;
    if (a.expired && !server) return a.token ? undefined : signIn(a.email, false);
    if (!acctUsable(a)) return;
    const was = accounts?.find((x) => x.active && x.email !== a.email);
    useForNew('claude', a.email, a.email, isMultiplayer() || a.active ? undefined : () => api.switchAccount(a.email, chrome && !server), !isMultiplayer() && was ? () => api.switchAccount(was.email, chrome && !server) : undefined);
  };
  const useAgentAccount = (p: ProviderStatus, a: ProviderStatus) => {
    useForNew(p.id, a.id, accountLabel(a), undefined, undefined);
  };

  /** A terminal for a key or a sign-in: opens at once where the app can (onStartTerminal), else when the call answers. */
  const openTerminal = (label: string, call: () => Promise<{ terminalId: string }>) => {
    if (onStartTerminal) {
      onClose();
      return onStartTerminal(label, call);
    }
    call()
      .then((r) => {
        onClose();
        onTerminal(r.terminalId, label);
      })
      .catch((e) => setError((e as Error).message));
  };

  const googleLogin = useAntigravitySignIn((provider) => {
    onSwitched(tr('{name} connected.', { name: provider.email ?? provider.name }));
    load();
  });
  const terminal = (p: ProviderStatus, what: 'key' | 'login') => {
    if (what === 'login' && p.kind === 'antigravity') return void googleLogin.start(p);
    if (what === 'key' && server && isMultiplayer()) {
      setKeyFor(p);
      setKeyValue('');
      setError(null);
      return;
    }
    openTerminal(what === 'key' ? tr('{name}: enter the key {key}', { name: p.name, key: p.key ?? '' }) : tr('{name}: sign in', { name: p.name }), () => (what === 'key' ? api.providerKey(p.id) : api.providerLogin(p.id)));
  };

  // Add a Claude account or sign a saved one in again: taskdesk runs the browser sign-in in a terminal.
  const signIn = (email: string, isNew: boolean) => {
    openTerminal(isNew ? tr('Add {email}: sign in in the browser, then ⇧A again', { email: email.trim() }) : tr('{email}: sign in again', { email }), () => api.loginAccount(email.trim()));
  };

  // An account added with setup-token (the phone's Add account): ⌫ or Remove asks first, then forgets it and its token.
  // Instant: the row goes at once; a failure brings it back with the error. Was it the active one, new tasks use the
  // computer's own login again.
  const accountNote = (a: Account) => `${tr('Its token is forgotten.')}${a.active ? ` ${tr("New chats then use this computer's own login.")}` : ''}`;
  const providerNote = (p: ProviderStatus) => (p.key ? tr('Its key stays on Settings › Passwords and keys › Keys.') : undefined);
  const removeAccount = (a: Account) => void ask({ title: tr('Remove {name}?', { name: a.email }), body: accountNote(a), action: tr('Remove') }).then((yes) => yes && removeAccountNow(a));
  const removeProvider = (p: ProviderStatus) => void ask({ title: tr('Remove {name}?', { name: p.name }), body: providerNote(p), action: tr('Remove') }).then((yes) => yes && removeProviderNow(p));
  const removeAccountNow = (a: Account) => {
    setActive((i) => Math.max(0, i - 1));
    setAccounts((l) => l?.filter((x) => x.email !== a.email) ?? l);
    api
      .removeAccount(a.email)
      .then(() => onSwitched(tr('Removed {email}.', { email: a.email })))
      .catch((err) => setError((err as Error).message))
      .finally(load);
  };
  // Instant: the card goes at once; a failure brings it back with the error.
  const removeProviderNow = (p: ProviderStatus) => {
    setActive((i) => Math.max(0, i - 1));
    setProviders((l) => l.filter((x) => x.id !== p.id));
    api
      .removeProvider(p.id)
      .catch((err) => setError((err as Error).message))
      .finally(loadProviders);
  };

  const accountAgents = providers.filter((p) => accountKinds.includes(p.kind));
  // An agent's accounts (provideraccount.ts): the order new tasks try them, saved under the agent's id; Z undoes it.
  const saveAccountOrder = (p: ProviderStatus, order: string[]) => {
    const before = (p.accounts ?? []).map((a) => a.id);
    if (order.join() === before.join()) return;
    setProviders((l) => l.map((x) => (x.id === p.id && x.accounts ? { ...x, accounts: order.map((id) => x.accounts!.find((a) => a.id === id)).filter((a): a is ProviderStatus => !!a), accountIds: order } : x)));
    record(tr('Changed the order of the {name} accounts', { name: p.name }), () => api.providerAccountOrder(p.id, before).then(loadProviders));
    api.providerAccountOrder(p.id, order).then(loadProviders, (e) => (setError((e as Error).message), loadProviders()));
  };
  const removeAccountOf = (p: ProviderStatus, a: ProviderStatus) => {
    setProviders((l) => l.map((x) => (x.id === p.id && x.accounts ? { ...x, accounts: x.accounts.filter((y) => y.id !== a.id), accountIds: x.accountIds?.filter((id) => id !== a.id) } : x)));
    api
      .removeProvider(a.id)
      .then(() => onSwitched(tr('{name} removed.', { name: accountLabel(a) })))
      .catch((err) => setError((err as Error).message))
      .finally(loadProviders);
  };

  const saveKey = () => {
    const p = keyFor;
    if (!p || !keyValue.trim() || busy) return;
    setBusy(`key:${p.id}`);
    api
      .setProviderKey(p.id, keyValue.trim())
      .then((st) => {
        setKeyFor(null);
        setKeyValue('');
        setError(st.ready ? null : `${st.name}: ${serverText(st.status)}`);
        loadProviders();
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(null));
  };

  const pickProvider = (p: ProviderStatus) => {
    if (busy) return;
    if (!p.ready) {
      // Not ready: the one step that fixes it.
      if (p.loginCommand && signsIn(p)) return terminal(p, 'login');
      if (p.key && /key/i.test(p.status)) return terminal(p, 'key');
      setError(`${p.name}: ${serverText(p.status)}`);
      return;
    }
    setChoose(p);
  };

  // Instant: the dialog closes and says so at once; a failure is flashed.
  const pickModel = (p: ProviderStatus, model: string) => {
    setChoose(null);
    setCachedUse({ provider: p.id, model });
    const message = tr('New chats run on {model}.', { model: modelName(models, providers, { provider: p.id, model }) });
    onSwitched(message);
    onClose();
    api
      .use(p.id, model)
      .then((r) => (void refreshModels(), r.resumed && onSwitched(`${message} ${tr(r.resumed > 1 ? '{n} chats go on.' : '{n} chat goes on.', { n: r.resumed })}`)))
      .catch((e) => (void refreshModels(), onSwitched(tr('Could not switch: {error}', { error: (e as Error).message }))));
  };

  const pick = (r: Row | undefined) => {
    if (!r) return;
    if (r.type === 'acct') pickAccount(r.a);
    else if (r.type === 'pacct') {
      if (r.a.ready && !providerLimit(r.a) && !capHit(r.a) && !rowInUse(inUseNow, { id: r.a.id }, false)) useAgentAccount(r.p, r.a);
    } else pickProvider(r.p);
  };

  useEffect(() => {
    if (googleLogin.dialog || emailFor || choose || adding || keyFor || newEmail !== null) return;
    const onKey = (e: KeyboardEvent) => {
      if (keyAway() || rowMenuOpen() || inOverlay(e)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const cur = rows[active];
      const prov = cur?.type === 'prov' || cur?.type === 'pacct' ? cur.p : null;
      const acct = cur?.type === 'acct' && !server ? cur.a : null;
      const tokenAcct = acct?.token ? acct : null;
      if (/^[1-9]$/.test(e.key)) pick(rows[Number(e.key) - 1]);
      else if (e.key === 'ArrowDown' || e.key === 'j') setActive((i) => Math.min(rows.length - 1, i + 1));
      else if (e.key === 'ArrowUp' || e.key === 'k') setActive((i) => Math.max(0, i - 1));
      else if (e.key === 'Enter') pick(cur);
      else if (e.key === 'c' && !server) setChrome((c) => !c);
      else if (e.key === 'o' && !providersOnly) orderRef.current?.toggle();
      else if (e.key === 'a') setAdding(true);
      // N adds an account in the section under the keyboard: another Codex or Antigravity sign-in on its rows, else a
      // Claude account (one key for every agent with accounts).
      else if (e.key === 'n' && prov && accountKinds.includes(prov.kind)) setAdding(prov.kind);
      else if (e.key === 'n' && canAddAccount) setNewEmail('');
      else if (e.key === 'n' && accountAgents.length > 0) setAdding(accountAgents.length === 1 ? accountAgents[0].kind : true);
      else if (e.key === 'y' && prov?.key) terminal(prov, 'key');
      else if (e.key === 's' && cur?.type === 'pacct' && cur.a.loginCommand) terminal(cur.a, 'login');
      else if (e.key === 's' && prov?.loginCommand && !prov.accounts) terminal(prov, 'login');
      else if (e.key === 's' && acct && !acct.token) signIn(acct.email, false);
      else if (e.key === 'Backspace' && tokenAcct) removeAccount(tokenAcct);
      else if (e.key === 'Backspace' && prov && !prov.accounts && amAdmin()) removeProvider(prov);
      else if (e.key === 'r' && !busy) load();
      else if (e.key === 'Escape' && !busy) onClose();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  if (googleLogin.dialog) return googleLogin.dialog;
  if (adding)
    return (
      <ProviderWizard
        initialKind={typeof adding === 'string' ? adding : undefined}
        existing={providers.flatMap((p) => p.accounts ?? [p])}
        onClose={(result) => {
          setAdding(false);
          if (result?.provider) {
            const updated = result.provider;
            if (result.connected) onSwitched(result.message ?? tr('{name} connected.', { name: updated.email ?? updated.name }));
            setProviders((l) => mergeProvider(l, updated));
            if (result.checking && !updated.ready) {
              setCheckingIds((ids) => (ids.includes(updated.id) ? ids : [...ids, updated.id]));
            }
          }
          loadProviders();
        }}
      />
    );

  let n = 0;
  const num = () => ++n;
  const admin = amAdmin();
  /** A card's status badge (T3 Code's provider cards: every card says whether it works). */
  const accountBadge = (a: Account) =>
    a.expired ? (
      <Badge tone="bad">{server ? tr('Token rejected') : tr('Login expired')}</Badge>
    ) : a.limitedUntil ? (
      <Badge tone="bad">
        {tr('Limited')} · {resetText(a.limitedUntil)}
      </Badge>
    ) : claudeInUse(a) ? (
      <Badge tone="now">{tr('In use')}</Badge>
    ) : (
      <Badge tone="ok">{tr('Ready')}</Badge>
    );
  // The Claude accounts and the other providers as equals (vendors.ts): the providers come first while one of them is
  // ready and no Claude account is; `rows` follows the same order.
  const claudeBlock = () => (
    <>
      {(shownAccounts.length > 0 || newEmail !== null) && (
        <div className="acct-section pcards-vendor">
          <span>Claude</span>
          {canAddAccount && newEmail === null && (
            <Button variant="ghost" size="sm" icon={<I.plus />} kbd="N" onClick={() => setNewEmail('')} tip={tr('Sign in in the browser · N')}>
              {tr('Add a Claude account')}
            </Button>
          )}
        </div>
      )}
      {shownAccounts.map((a) => {
        const i = num() - 1;
        const items: Item[] = server
          ? []
          : a.token
            ? [{ label: tr('Remove'), keys: '⌫', danger: true, confirm: accountNote(a), run: () => removeAccountNow(a) }]
            : [{ label: tr('Sign in again'), keys: 'S', run: () => signIn(a.email, false) }];
        if (acctUsable(a)) items.unshift({ label: tr('Use for new chats'), run: () => pickAccount(a) });
        return (
          <ProviderCard
            key={a.email}
            num={i}
            on={i === active}
            current={claudeInUse(a)}
            disabled={!(acctUsable(a) || (a.expired && !server && !a.token)) || !!busy}
            onHover={() => setActive(i)}
            onPick={() => pickAccount(a)}
            logo={<Logo kind="claude" />}
            name={a.email}
            badges={
              <>
                {accountBadge(a)}
                {claudeInUse(a) && (a.expired || a.limitedUntil) && <Badge tone="now">{tr('In use')}</Badge>}
                {busy === a.email && <Badge><Shimmer>{tr('Switching…')}</Shimmer></Badge>}
              </>
            }
            aside={a.usage && a.source === 'cached' ? tr('checked {when}', { when: minutesAgo(a.usage.at) }) : undefined}
            sub={[a.org, a.plan, a.token ? tr('added in the app, for chats only') : ''].filter(Boolean).join(' · ')}
            note={
              a.usage
                  ? undefined
                  : a.expired
                    ? server
                      ? tr('New token: claude setup-token, then /etc/taskdesk/env')
                      : a.token
                        ? tr('No token: remove it and add it again')
                        : tr('↵ sign in again in the browser')
                    : server
                      ? tr('Usage shows after its first chat')
                      : tr('Usage not known yet')
            }
            bars={a.usage ? <UsageBars usage={a.usage} /> : undefined}
            keys={server ? [] : a.token ? [['⌫', tr('remove')]] : [['S', tr('sign in again')]]}
            items={items}
          />
        );
      })}
      {canAddAccount && newEmail !== null && (
        <form
          className="pcard pcard-form on"
          onSubmit={(e) => {
            e.preventDefault();
            // Read the field itself: computer use can set it without an input event (React state stays old).
            const field = (e.currentTarget as HTMLFormElement).querySelector('input');
            const value = (field?.value ?? newEmail).trim();
            if (/^[^\s@'"]+@[^\s@'"]+\.[^\s@'"]{2,}$/.test(value)) signIn(value, true);
          }}
        >
          <Logo kind="claude" />
          <Input
            bare
            autoFocus
            type="email"
            aria-label={tr('Email of the Claude account')}
            placeholder={tr('Email of the Claude account')}
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setNewEmail(null);
              }
            }}
          />
          <Button variant="ghost" size="sm" kbd="esc" onClick={() => setNewEmail(null)}>
            {tr('Cancel')}
          </Button>
          <Button type="submit" variant="primary" size="sm" aria-label={tr('Sign in to the new Claude account')}>
            {tr('Sign in')}
          </Button>
        </form>
      )}
      {!providersOnly && accounts && accounts.length === 1 && others.length === 0 && (
        <p className="acct-note">
          {tr('Several Claude accounts')}
          <InfoTip>
            {server
              ? tr('To use several Claude accounts on this server, add one token per account as TASKDESK_ACCOUNT_<LABEL>_TOKEN in /etc/taskdesk/env (claude setup-token) and restart the service. At a usage limit new chats then move to the next account.')
              : tr('To switch between several Claude accounts, add each one here (N); they then show here with their usage.')}
          </InfoTip>
        </p>
      )}
    </>
  );
  const providerBlock = () => (
    <>
      {vendorSections.map((sec) => (
        <Fragment key={sec.id}>
          <div className="acct-section pcards-vendor">
            <span>{tr(sec.label)}</span>
            {/* Like "Add a Claude account": an agent that signs in with accounts (Codex, Antigravity) adds one here. */}
            {!sec.loading && sec.list.filter((p) => accountKinds.includes(p.kind)).slice(0, 1).map((p) => (
              <Button key={p.id} variant="ghost" size="sm" icon={<I.plus />} kbd="N" onClick={() => setAdding(p.kind)} tip={tr('Sign in to one more account · N')}>
                {addAccountLabel(p.kind, tr)}
              </Button>
            ))}
          </div>
          {sec.loading ? (
            <div role="status" aria-busy="true" aria-label={tr('Loading…')}>
              {sec.stubs.map((s, k) => (
                <div key={s.id} className="pcard pcard-skel" aria-hidden="true">
                  <span className="pcard-pick static">
                    <span className="acct-head">
                      <Skeleton shape="circle" className="pcard-skel-logo" />
                      <Skeleton className={k % 2 ? 'pcard-skel-name short' : 'pcard-skel-name'} />
                      <Skeleton className="pcard-skel-badge" />
                    </span>
                    <Skeleton className={k % 2 ? 'pcard-skel-sub wide' : 'pcard-skel-sub'} />
                    <Skeleton className="pcard-skel-bar" />
                  </span>
                </div>
              ))}
            </div>
          ) : (
            sec.list.map((p) => {
              if (showsAccounts(p)) {
                // Codex, Antigravity: one card per account, like the Claude accounts, and no card of the agent above them.
                return (
                  <Fragment key={p.id}>
                    <ProviderAccounts
                      provider={p}
                      inUse={inUseNow}
                      onUse={(a) => useAgentAccount(p, a)}
                      checking={checkingIds}
                      canRemove={admin}
                      items={() => [
                        ...(p.ready ? [{ label: tr('Choose a model'), keys: '↵', run: () => pickProvider(p) }] : []),
                        ...(accountKinds.includes(p.kind) ? [{ label: tr('Add account'), keys: 'N', run: () => setAdding(p.kind) }] : []),
                        ...(p.key ? [{ label: p.ready && !/sign|ChatGPT/i.test(p.status) ? tr('Replace key') : tr('Enter key'), keys: 'Y', run: () => terminal(p, 'key') }] : []),
                      ]}
                      card={() => {
                        const j = num() - 1;
                        return { num: j, on: j === active, onHover: () => setActive(j), disabled: !!busy };
                      }}
                      onOrder={(order) => saveAccountOrder(p, order)}
                      onSignIn={(a) => terminal(a, 'login')}
                      onRemove={(a) => removeAccountOf(p, a)}
                      onEmail={(a) => setEmailFor(a.id)}
                      more={(a) => emailFor === a.id && <ProviderEmailForm provider={a} onClose={() => setEmailFor(null)} onSaved={loadProviders} />}
                    />
                  </Fragment>
                );
              }
              const i = num() - 1;
              const isUse = rowInUse(inUseNow, { id: p.id }, use?.provider === p.id);
              const wins = p.ready ? providerWins(p.usage) : [];
              const limit = p.ready ? providerLimit(p) : null;
              const kindLabel = KIND_INFO.find((k) => k.kind === p.kind)?.label;
              const sub = p.name !== kindLabel && kindLabel ? tr(kindLabel) : '';
              const keyLabel = p.ready && !/sign|ChatGPT/i.test(p.status) ? tr('new key') : tr('enter key');
              const loginLabel = p.signIn ? tr('sign in with {how}', { how: p.signIn }) : tr('sign in');
              // One provider per agent: its accounts are rows of their own under it (ProviderAccounts).
              const items: Item[] = [
                ...(!p.emailReported ? [{ label: tr('Account email'), run: () => setEmailFor(p.id) }] : []),
                ...(p.ready && !limit && !isUse ? [{ label: tr('Use for new chats'), run: () => useAgentAccount(p, p) }] : []),
                ...(p.ready ? [{ label: tr('Choose a model'), keys: '↵', run: () => pickProvider(p) }] : []),
                ...(p.loginCommand ? [{ label: p.signIn ? tr('Sign in with {with}', { with: p.signIn }) : tr('Sign in'), keys: 'S', run: () => terminal(p, 'login') }] : []),
                ...(accountKinds.includes(p.kind) ? [{ label: tr('Add account'), keys: 'U', run: () => setAdding(p.kind) }] : []),
                ...(p.key ? [{ label: p.ready && !/sign|ChatGPT/i.test(p.status) ? tr('Replace key') : tr('Enter key'), keys: 'Y', run: () => terminal(p, 'key') }] : []),
                ...(admin ? [{ label: tr('Remove'), keys: '⌫', danger: true, confirm: providerNote(p) ?? true, run: () => removeProviderNow(p) }] : []),
              ];
              const card = (
                <ProviderCard
                  key={p.id}
                  className="td-enter"
                  num={i}
                  on={i === active}
                  current={isUse}
                  disabled={!!busy}
                  onHover={() => setActive(i)}
                  onPick={() => pickProvider(p)}
                  logo={<Logo kind={logoKey(p)} />}
                  name={p.name}
                  badges={
                    <>
                      {!p.ready && checkingIds.includes(p.id) ? <Badge><Shimmer>{tr('Checking…')}</Shimmer></Badge> : !p.ready ? <Badge tone="bad">{tr('Not ready')}</Badge> : limit ? <Badge tone="bad">{tr('Limited')}{limit.resetsAt ? ` · ${resetText(limit.resetsAt)}` : ''}</Badge> : isUse ? <Badge tone="now">{tr('In use')}</Badge> : <Badge tone="ok">{tr('Ready')}</Badge>}
                      {isUse && (!p.ready || limit) && <Badge tone="now">{tr('In use')}</Badge>}
                      {busy === p.id && <Badge>{tr('Switching…')}</Badge>}
                    </>
                  }
                  sub={[p.email, sub].filter(Boolean).join(' · ')}
                  note={!p.ready && checkingIds.includes(p.id) ? <Shimmer>{tr('Sign-in complete. Checking your connection…')}</Shimmer> : !p.ready ? serverText(p.status) : undefined}
                  noteBad={!p.ready && !checkingIds.includes(p.id)}
                  bars={<WinBars checkedAt={p.checkedAt} wins={wins} />}
                  keys={[
                    ...(p.ready ? [['↵', tr('choose a model')] as KeyHint] : []),
                    ...(p.loginCommand ? [['S', loginLabel] as KeyHint] : []),
                    ...(accountKinds.includes(p.kind) ? [['N', tr('add account')] as KeyHint] : []),
                    ...(p.key ? [['Y', keyLabel] as KeyHint] : []),
                    ...(admin ? [['⌫', tr('remove')] as KeyHint] : []),
                  ]}
                  items={items}
                >
                  {p.key && p.kind !== 'claude' && (
                    <div className="pcard-secret">
                      <SecretLink name={p.key} />
                    </div>
                  )}
                  {emailFor === p.id && <ProviderEmailForm provider={p} onClose={() => setEmailFor(null)} onSaved={loadProviders} />}
                </ProviderCard>
              );
              return card;
            })
          )}
        </Fragment>
      ))}
    </>
  );
  return (
    <Surface onClose={() => !busy && onClose()} className="acct-dialog pcards-page">
      {confirmUi}
      {/* The head: title and what the page does on the left, Refresh and the one
          primary action, Add provider (A), on the right. It wraps under the text on a narrow window. */}
      <SetTitle
        title="AI providers" // i18n-ignore: SetTitle translates it
        sub={
          noModel && noModel === waiting
            ? waiting > 1
              ? tr('No AI model is connected yet, so {n} chats wait. Connect one below, then reply to go on.', { n: waiting })
              : tr('No AI model is connected yet, so 1 chat waits. Connect one below, then reply to go on.')
            : loginExpired && loginExpired === waiting
              ? waiting > 1
                ? tr('The Claude login expired, so {n} chats wait. Sign in again (S on the account) or pick another account, then reply to go on.', { n: waiting })
                : tr('The Claude login expired, so 1 chat waits. Sign in again (S on the account) or pick another account, then reply to go on.')
              : waiting
                ? waiting > 1
                  ? tr('{n} chats wait for a usage limit. Pick an account or a model and they go on.', { n: waiting })
                  : tr('{n} chat waits for a usage limit. Pick an account or a model and it goes on.', { n: waiting })
                : providersOnly
                  ? tr('Google Antigravity, OpenAI Codex, OpenRouter, local models or a custom endpoint. Pick one and new chats run on it.')
                  : tr('New chats run on the account or provider you pick.')
        }
      >
        <span className="pcards-head-acts">
          <Button variant="ghost" size="sm" className="acct-refresh" busy={loading} icon={<I.refresh />} onClick={() => !busy && load()} tip={tr('Check the usage again · R')} aria-label={tr('Refresh')}>
            <span>{loading ? tr('Checking usage…') : tr('Refresh')}</span>
          </Button>
          <Button variant="primary" size="sm" icon={<I.plus />} kbd="A" onClick={() => setAdding(true)} tip={tr('Google Antigravity, OpenAI Codex, OpenRouter, Ollama, LM Studio, any endpoint · A')}>
            {tr('Add provider')}
          </Button>
        </span>
      </SetTitle>
      <div className="pcards-title">{tr('Providers')}</div>
      <div className={`pick-list pcards ${loading && accounts ? 'refreshing' : ''}`}>
        {!accounts && !error && !providersOnly && (
          <div role="status" aria-busy="true" aria-label={tr('Loading…')}>
            {[0, 1].map((k) => (
              <div key={k} className="pcard pcard-skel" aria-hidden="true">
                <span className="pcard-pick static">
                  <span className="acct-head">
                    <Skeleton shape="circle" className="pcard-skel-logo" />
                    <Skeleton className={k % 2 ? 'pcard-skel-name short' : 'pcard-skel-name'} />
                    <Skeleton className="pcard-skel-badge" />
                  </span>
                  <Skeleton className={k % 2 ? 'pcard-skel-sub wide' : 'pcard-skel-sub'} />
                  <Skeleton className="pcard-skel-bar" />
                </span>
              </div>
            ))}
          </div>
        )}
        {claudeBlock()}
        {providerBlock()}
        {accounts && !providersLoading && !rows.length && !vendorSections.length && newEmail === null && (
          <div className="pcard pcard-empty">
            <span className="acct-note">{tr(NO_PROVIDER)}</span>
            <Button variant="primary" size="sm" icon={<I.plus />} kbd="A" onClick={() => setAdding(true)}>
              {tr('Add provider')}
            </Button>
          </div>
        )}
      </div>
      {keyFor && (
        <div className="team-keyform acct-keyform">
          <Input
            className="plain"
            type="password"
            value={keyValue}
            autoFocus
            onChange={(e) => setKeyValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.preventDefault(), saveKey());
              else if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), setKeyFor(null));
            }}
            placeholder={tr('Your {name} key ({key})', { name: keyFor.name, key: keyFor.key ?? '' })}
            autoComplete="off"
            aria-label={tr('Your key for {name}', { name: keyFor.name })}
          />
          <Button variant="primary" size="sm" kbd="↵" busy={busy === `key:${keyFor.id}`} disabled={!keyValue.trim() || !!busy} onClick={saveKey}>
            {busy === `key:${keyFor.id}` ? tr('Checking…') : tr('Save')}
          </Button>
          <Button variant="ghost" size="sm" kbd="esc" onClick={() => setKeyFor(null)}>
            {tr('Cancel')}
          </Button>
        </div>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
      {!providersOnly && accounts && accounts.length > 1 && server && <p className="acct-note">{tr('New chats use the account in use; running chats keep theirs. At a usage limit Taskdesk moves on to the next account by itself.')}</p>}
      {accounts && accounts.length > 1 && !server && (
        <div className="acct-opts">
          <span className="acct-opt">
            <Checkbox id="acct-chrome" aria-keyshortcuts={ariaKeys("C")} checked={chrome} onCheckedChange={(v) => setChrome(v === true)} />
            <Label htmlFor="acct-chrome">{tr('Also switch Claude in Chrome (restarts Chrome)')}</Label> <Kbd hint>C</Kbd>
          </span>
        </div>
      )}
      {!providersOnly && (
        <SubscriptionOrder section ref={orderRef} providers={providers} claudeReady={!!accounts?.some((a) => !a.expired)} rev={providers} initialSubs={fastSubs} initialFallback={fastFallback} onSaved={onSwitched} onError={(e) => setError((e as Error).message)} />
      )}
      <div className="dialog-bar">
        <span className="composer-hint">
          <span className="hint-item"><Kbd>1</Kbd>–<Kbd>9</Kbd> {tr('pick')}</span>
          <span className="hint-item"><Kbd>↑</Kbd><Kbd>↓</Kbd><Kbd>↵</Kbd> {tr('choose')}</span>
          <span className="hint-item"><Kbd>A</Kbd> {tr('add a provider')}</span>
          {!server && (<><span className="hint-item"><Kbd>S</Kbd> {tr('sign in again')}</span><span className="hint-item"><Kbd>N</Kbd> {tr('new account')}</span></>)}
          <span className="hint-item"><Kbd>R</Kbd> {tr('refresh')}</span>
          {!providersOnly && <span className="hint-item"><Kbd>O</Kbd> {tr('next subscription')}</span>}
        </span>
        <span style={{ flex: 1 }} />
        <CloseButton onClose={() => !busy && onClose()} />
      </div>
        {choose && (
          <div className="acct-models">
            <ModelPicker
              className="pick"
              models={models}
              providers={providers}
              only={choose.id}
              current={use?.provider === choose.id ? use : { provider: choose.id, model: choose.models[0] ?? '' }}
              onClose={() => setChoose(null)}
              onPick={(m) => pickModel(choose, m.model)}
            />
          </div>
        )}
    </Surface>
  );
}

/** ⌘K → "Change the model of this task": another model or provider for one task. */
export function TaskModel({ task, onClose, onDone }: { task: Task; onClose: () => void; onDone: (message: string) => void }) {
  const tr = useT();
  const { models, providers } = useModels();
  return (
    <Surface className="acct-dialog" onClose={onClose}>
        <h2>{tr('Model of this chat')}</h2>
        <p className="dialog-lede">{tr('Now: {model}.', { model: task.route ? (task.route.pick === 'pending' ? tr('Automatic') : tr('Automatic ({model})', { model: modelName(models, providers, { provider: task.provider ?? 'claude', model: task.model }) })) : modelName(models, providers, { provider: task.provider ?? 'claude', model: task.model }) })} {task.incognito ? tr('An incognito chat stays in its box: only agents that have one are listed.') : tr('Another provider starts a new chat with a handover of the chat.')}</p>
        <div className="acct-models static">
          <ModelPicker
            className="pick"
            models={models}
            providers={providers}
            incognito={task.incognito}
            place={task.place}
            auto
            current={task.route ? AUTO_PICK : { provider: task.provider ?? 'claude', model: task.model }}
            onClose={onClose}
            onPick={(m) => {
              // Instant: closes and says so at once; a failure is flashed.
              onDone(tr('Model: {model}.', { model: modelName(models, providers, m) }));
              const was = task.route ? { provider: 'auto', model: 'auto' } : { provider: task.provider ?? 'claude', model: task.model };
              record(tr('Model {model} for “{title}”', { model: modelName(models, providers, m), title: task.title.slice(0, 40) }), () => api.setModel(task.id, was.provider, was.model));
              api.setModel(task.id, m.provider, m.model).catch((e) => onDone(tr('Could not change the model: {error}', { error: (e as Error).message })));
            }}
          />
        </div>
        <div className="dialog-bar">
          <span className="composer-hint">
            <span className="hint-item"><Kbd>↑</Kbd><Kbd>↓</Kbd> {tr('choose')}</span>
            <span className="hint-item"><Kbd>↵</Kbd> {tr('set')}</span>
          </span>
          <span style={{ flex: 1 }} />
          <CloseButton onClose={onClose} />
        </div>
    </Surface>
  );
}

// ⌘K: every command in one list.

export type PaletteCommand = { id: string; label: string; group: string; keys?: string; hint?: string };

export function CommandPalette({ commands, extra, onRun, onClose, placeholder }: { commands: PaletteCommand[]; extra?: (q: string) => PaletteCommand[]; onRun: (id: string) => void; onClose: () => void; /** The field's hint (G S: "Switch to a server"); default "Search commands". */ placeholder?: string }) {
  const tr = useT();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  // Dismissing the palette over another dialog returns the keyboard to that dialog's field.
  const [before] = useState(() => document.activeElement);
  const dismiss = () => {
    onClose();
    if (before instanceof HTMLElement && before.closest('.dialog')) before.focus({ preventScroll: true });
  };
  const searchRef = useRef<HTMLInputElement>(null);
  const shown = useMemo(() => {
    const query = q.trim();
    if (!query) {
      // Keep each group together in the order it first appears.
      const order = [...new Set(commands.map((c) => c.group))];
      return order.flatMap((group) => commands.filter((c) => c.group === group));
    }
    const hits = rankBy(commands, query, (c) => [c.label, c.group, c.hint]);
    // Settings and PR results follow the commands, with duplicate labels removed.
    const labels = new Set(hits.map((c) => fold(c.label)));
    const more = extra?.(query).filter((c) => !labels.has(fold(c.label))) ?? [];
    return [...hits, ...more];
  }, [commands, extra, q]);
  useEffect(() => searchRef.current?.focus(), []);
  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector('.pal-row.on')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const run = (c: PaletteCommand | undefined) => {
    if (!c) return;
    onClose();
    onRun(c.id);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (keyAway(listRef.current) || e.isComposing || e.defaultPrevented) return;
      const down = e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n');
      const up = e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p');
      if (down) setActive((i) => Math.max(0, Math.min(shown.length - 1, i + 1)));
      else if (up) setActive((i) => Math.max(0, i - 1));
      else if (e.key === 'Enter' && (e.target === searchRef.current || !(e.target instanceof HTMLButtonElement))) run(shown[active]);
      else if (e.key === 'Escape' && q) {
        setQ('');
        searchRef.current?.focus();
      } else if (e.key === 'Escape' || (modKey(e) && e.key.toLowerCase() === 'k')) dismiss();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  let lastGroup = '';
  return (
    <Surface className="palette" onClose={dismiss} aria-label={tr('Command palette')}>
        <SearchField ref={searchRef} className="pal-search" value={q} onChange={setQ} placeholder={placeholder ?? tr('Search commands')}
          role="combobox" aria-expanded={shown.length > 0} aria-controls="palette-list" aria-activedescendant={shown[active] ? `palette-row-${active}` : undefined} aria-autocomplete="list" />
        <div className="pick-list pal-list" ref={listRef} id="palette-list" role={shown.length > 0 ? 'listbox' : undefined} aria-label={placeholder ?? tr('Search commands')}>
          {!shown.length && (q.trim() ? <SearchEmpty query={q} things={tr('commands')} onClear={() => {
            setQ('');
            searchRef.current?.focus();
          }} /> : <Empty center>{tr('No command matches.')}</Empty>)}
          {shown.map((c, i) => {
            // Typed: one head above the tasks found by a PR and the settings found (they follow the commands).
            const head = c.group !== lastGroup && (!q.trim() || c.id.startsWith('setting:') || c.id.startsWith('pr-task:')) ? c.group : null;
            lastGroup = c.group;
            return (
              <div key={c.id}>
                {head && <div className="pal-group">{head}</div>}
                <button type="button" id={`palette-row-${i}`} role="option" aria-selected={i === active} tabIndex={-1} className={`pal-row ${i === active ? 'on' : ''}`} onMouseMove={() => setActive(i)} onClick={() => run(c)} aria-keyshortcuts={ariaKeys(c.keys ? paletteKeys(c.keys) ?? undefined : undefined)}>
                  <span className="pal-label"><Highlight text={c.label} query={q} /></span>
                  {c.hint && (i === active || c.id.startsWith('setting:')) && <span className="pal-hint">{keyText(c.hint)}</span>}
                  {c.keys && paletteKeys(c.keys) && (
                    <span className="pal-keys" aria-hidden="true">
                      {paletteKeys(c.keys)!.split(', ').map((group, g) => (
                        <span key={g} className="pal-keygroup">
                          {g > 0 && <span className="pal-then">{tr('then')}</span>}
                          {group.split(' ').filter(Boolean).map((k, j) => (
                            <Kbd hint key={j}>{k}</Kbd>
                          ))}
                        </span>
                      ))}
                    </span>
                  )}
                </button>
              </div>
            );
          })}
        </div>
    </Surface>
  );
}

// H: hide the task until a time; then it comes back to Needs you.

export { parseWhen, whenText } from './when.ts';

function presets(nowMs: number): { label: string; at: number }[] {
  const now = new Date(nowMs);
  const evening = at(now, 18);
  const late = evening.getTime() - nowMs < 3600_000;
  return [
    { label: 'In 1 hour', at: nowMs + 3600_000 }, // i18n-ignore: tr() at render
    { label: 'In 3 hours', at: nowMs + 3 * 3600_000 }, // i18n-ignore: tr() at render
    late ? { label: 'Tomorrow evening', at: tomorrowAt(now, 18).getTime() } : { label: 'This evening', at: evening.getTime() }, // i18n-ignore: tr() at render
    { label: 'Tomorrow morning', at: tomorrowAt(now, 9).getTime() }, // i18n-ignore: tr() at render
    { label: 'Monday morning', at: at(nextWeekday(now, 1), 9).getTime() }, // i18n-ignore: tr() at render
    { label: 'In one week', at: nowMs + 7 * DAY }, // i18n-ignore: tr() at render
  ];
}

/** H everywhere: a task's reminder, and the Inbox's snooze (InboxPage.tsx) with its own `heading`, `lede` and clear row. */
function localMinute(at: number): string {
  const d = new Date(at);
  return new Date(at - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function RemindDialog({ title, current, onPick, onClear, onClose, heading, lede, clear }: {
  title: string;
  current: number | null;
  onPick: (at: number) => void;
  onClear: () => void;
  onClose: () => void;
  /** English keys, translated here; default: the task's reminder. */
  heading?: string;
  lede?: string;
  clear?: { label: string; hint: string };
}) {
  // Like Superhuman: the field has the focus from the start. Type "2 days", "fri 3pm", "next week"; the presets filter
  // as you type; ↑ ↓ choose, ↵ sets.
  const tr = useT();
  const [now] = useState(() => Date.now());
  const [custom, setCustom] = useState('');
  const [picked, setPicked] = useState(() => current ? localMinute(current) : '');
  const picker = useRef<HTMLFormElement>(null);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const q = custom.trim().toLowerCase();
  // Autocomplete: "2d" → In 2 days; an unclear "2" or "fri 3" lists every reading, each with its time.
  const typed = useMemo(() => (q ? suggestWhen(q, now) : []), [q, now]);
  type Row = { key: string; label: string; hint: string; run: () => void };
  const rows = useMemo(() => {
    const out: Row[] = typed.map((t, i) => ({ key: `typed-${i}`, label: t.label, hint: whenAt(t.at, now), run: () => onPick(t.at) }));
    const words = q.split(' ').filter(Boolean);
    for (const p of presets(now))
      if (words.every((w) => `${p.label} ${tr(p.label)}`.toLowerCase().split(' ').some((l) => l.startsWith(w))) && !typed.some((t) => t.at === p.at))
        out.push({ key: p.label, label: tr(p.label), hint: whenAt(p.at, now), run: () => onPick(p.at) });
    const off = clear ?? { label: 'Remove the reminder', hint: 'back to its tab now' }; // i18n-ignore: tr() below
    if (current && (!q || `${off.label} ${tr(off.label)}`.toLowerCase().split(' ').some((l) => l.startsWith(q))))
      out.push({ key: 'remove', label: tr(off.label), hint: tr(off.hint), run: onClear });
    return out;
  }, [q, typed, now, current, tr]); // eslint-disable-line react-hooks/exhaustive-deps
  const sel = Math.min(active, Math.max(0, rows.length - 1));

  useEffect(() => setActive(0), [q]);
  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (keyAway(inputRef.current)) return;
      if (picker.current?.contains(e.target as Node) && e.key !== 'Escape') return;
      if (e.key === 'Tab' && !e.shiftKey && e.target === inputRef.current) {
        e.preventDefault();
        picker.current?.querySelector('input')?.focus();
        return;
      }
      // ⌘ (Ctrl outside the Mac) keys belong to the app; Ctrl+N/P/J/K move the pick only on the Mac, where Ctrl is free.
      if (modKey(e) || e.altKey) return;
      if (e.key === 'Escape') {
        if (custom) setCustom('');
        else onClose();
      } else if (e.key === 'ArrowDown' || (e.ctrlKey && (e.key === 'n' || e.key === 'j')) || (e.key === 'Tab' && !e.shiftKey))
        setActive(rows.length ? (sel + 1) % rows.length : 0);
      else if (e.key === 'ArrowUp' || (e.ctrlKey && (e.key === 'p' || e.key === 'k')) || (e.key === 'Tab' && e.shiftKey))
        setActive(rows.length ? (sel - 1 + rows.length) % rows.length : 0);
      else if (e.key === 'Enter') rows[sel]?.run();
      else {
        // Any other key types into the field, also when the focus left it (a click on the list).
        if (document.activeElement !== inputRef.current && !e.ctrlKey) inputRef.current?.focus();
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  return (
    <Surface className="remind-dialog" onClose={onClose}>
        <h2>{tr(heading ?? 'Remind me')}</h2>
        <p className="dialog-lede">
          {tr(lede ?? '“{title}” comes back to Needs you at this time.', { title })}{current ? ` ${tr('Now set for {when}.', { when: whenAt(current) })}` : ''}
        </p>
        <div className="remind-custom">
          <Input
            bare
            ref={inputRef}
            aria-label={tr('Type a time')}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            placeholder={tr('Type a time: 2 days, 3h, tomorrow evening, fri 3pm, next week, 24.12.')}
            spellCheck={false}
            autoFocus
          />
          {q && rows.length === 0 && <span className="remind-preview bad">{tr('Not a time')}</span>}
        </div>
        <form ref={picker} className="flex items-center gap-2 my-2" onSubmit={(e) => {
          e.preventDefault();
          const at = Date.parse(picked);
          if (at > Date.now() && localMinute(at) === picked) onPick(at);
        }}>
          <Input type="datetime-local" aria-label={tr("Date and time")} min={localMinute(now + 60000)} value={picked} onChange={(e) => setPicked(e.target.value)} />
          <Button type="submit" size="sm" disabled={!(Date.parse(picked) > Date.now()) || localMinute(Date.parse(picked)) !== picked}>{tr("Set reminder")}</Button>
        </form>
        <div className="pick-list remind-list">
          {rows.map((r, i) => (
            <button type="button" key={r.key} className={`pal-row ${i === sel ? 'on' : ''}`} onMouseMove={() => setActive(i)} onClick={r.run}>
              <span className="pal-label">{r.label}</span>
              <span className="pal-hint">{keyText(r.hint)}</span>
            </button>
          ))}
        </div>
        <div className="dialog-bar">
          <span className="composer-hint">
            <span className="hint-item"><Kbd>↑</Kbd><Kbd>↓</Kbd> {tr('choose')}</span>
            <span className="hint-item"><Kbd>↵</Kbd> {tr('set')}</span>
          </span>
          <span style={{ flex: 1 }} />
          <CloseButton onClose={onClose} />
        </div>
    </Surface>
  );
}

