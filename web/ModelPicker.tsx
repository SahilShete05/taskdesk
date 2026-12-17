// The model picker, built like T3 Code's (MIT; spec in docs) in Taskdesk's look: a bar of provider icons on top with ♥ Favorites, search over every
// model, ⌘1–⌘9, "Show more", and, docked under the reply box or in New task, the Reasoning column for the picked model
// and a bottom bar with Speed and Ultracode). One picker for every place that picks a model: the reply box's trigger
// (ModelTrigger), New task, ⌘K › Model, ⇧A and the Models page. The options per model come from the service
// (`Model.options`, web/modeloptions.ts); a task keeps its picks in `Task.traits`; the last picks per model are kept
// on this device (like T3's sticky options) and go with the next pick of that model. Pure rules in modelpicker.ts.
import { ariaKeys } from './keys.ts';
import { useEffect, useMemo, useRef, useState, type ButtonHTMLAttributes } from 'react';
import { api, logoKey, type Model, type ProviderStatus, type RouteMode, type Task } from './api.ts';
import { I } from './icons.tsx';
import { useT } from './i18n.ts';
import { Logo } from './Logo.tsx';
import { barOptions, claudeOptions, columnOptions, currentValue, levelLabel, nextTraits, reasoningOf, triggerDetail, validTraits, type OptionDescriptor, type Traits } from './modeloptions.ts';
import { providerRank } from './vendors.ts';
import { FAV, favKey, foldAccounts, foldPicks, forPlace, initialTab, kindTags, readRecents, routeModeOption, rowsFor, ROUTE_MODE_ID, ROUTE_MODE_INFO, saveRecent, stickyTraits, saveSticky, type Fav, type PickRow } from './modelpicker.ts';
import { AUTO_PICK, isAutoPick, useModels, type Pick } from './Models.tsx';
import { Badge, Chip, Count, Highlight, SearchEmpty, SearchField, Segmented, Kbd } from './ui.tsx';
import { ModelPickerSkeleton } from './skeletons.tsx';
import { accountLabel, accountOf, agentIdOf, providerOf } from './provideraccount.ts';
import { Button as UiButton } from './components/ui/button.tsx';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from './components/ui/popover.tsx';

export const OPEN_MODEL_PICKER = 'taskdesk:model-picker';
export const OPEN_MODEL_EFFORT = 'taskdesk:model-effort';

/** shadcn's Button with the picker's own look (T3's controls): no variant or size of its own, the mp-* classes of
 *  web/css/modelpicker.css draw it; the part gives the focus ring, the disabled state and the reset. */
function Btn({ ref, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { ref?: React.Ref<HTMLButtonElement> }) {
  return <UiButton type="button" variant={null} size={null} ref={ref} {...props} />;
}

const Bolt = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M13 2 3 14h9l-1 8 10-12h-9z" />
  </svg>
);
const Flow = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="3" width="8" height="8" rx="2" />
    <path d="M7 11v4a2 2 0 0 0 2 2h4" />
    <rect x="13" y="13" width="8" height="8" rx="2" />
  </svg>
);
/** The person's Automatic mode (Settings › AI providers): what an Automatic task without its own mode runs in. */
let modeCache: RouteMode | null = null;
function usePersonRouteMode(): RouteMode {
  const [mode, setMode] = useState<RouteMode>(modeCache ?? 'balanced');
  useEffect(() => {
    api.settings().then((s) => setMode((modeCache = s.routeMode ?? 'balanced')), () => {});
  }, []);
  return mode;
}

/** The person's favourite models (Settings: `favorites`, the same on every device). */
let favCache: Fav[] | null = null;
const favSubs = new Set<() => void>();
function useFavorites(): [Fav[], (f: Fav) => void] {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    favSubs.add(f);
    if (favCache === null)
      api.settings().then(
        (s) => ((favCache = (s as { favorites?: Fav[] }).favorites ?? []), favSubs.forEach((g) => g())),
        () => {},
      );
    return () => void favSubs.delete(f);
  }, []);
  const toggle = (f: Fav) => {
    const was = favCache ?? [];
    const next = was.some((x) => favKey(x) === favKey(f)) ? was.filter((x) => favKey(x) !== favKey(f)) : [...was, f];
    favCache = next;
    favSubs.forEach((g) => g());
    void api.setFavorites(next, was).catch(() => {
      favCache = was;
      favSubs.forEach((g) => g());
    });
  };
  return [favCache ?? [], toggle];
}

/** The options of a model: what the service says, else Claude's own table. */
export function optionsOf(models: Model[], providers: ProviderStatus[], p: Pick): OptionDescriptor[] {
  if (isAutoPick(p)) return [];
  const prov = providerOf(p.provider, providers);
  const m = models.find((x) => x.provider === (prov?.id ?? p.provider) && x.id === p.model);
  if (m?.options) return m.options;
  const kind = prov?.kind ?? (p.provider === 'claude' || !p.provider ? 'claude' : undefined);
  return kind === 'claude' ? claudeOptions(p.model) : [];
}

const OPEN_KEY_MAC = '⌘⇧M';
const mod = (e: KeyboardEvent | React.KeyboardEvent) => e.metaKey || e.ctrlKey;
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const OPEN_KEY = isMac ? OPEN_KEY_MAC : 'Ctrl+Shift+M'; // i18n-ignore: key names

export function ModelPicker({
  models,
  providers: allProviders,
  current: given,
  onPick,
  onClose,
  only,
  incognito,
  place,
  auto,
  className = 'pick right',
  docked,
  traits,
  onTraits,
  focusEffort,
  autoMode,
  onAutoMode,
}: {
  models: Model[];
  providers: ProviderStatus[];
  current: Pick;
  onPick: (p: Pick, traits?: Traits) => void;
  onClose: () => void;
  /** Show only this provider. */
  only?: string;
  /** An incognito task: only providers whose engine has an incognito box (caps.incognito), and no Automatic. */
  incognito?: boolean;
  /** The task's place: a provider whose agent cannot run there shows as not ready, with the reason (forPlace). */
  place?: string;
  /** Offer "Automatic" first (New task, New tasks use). */
  auto?: boolean;
  className?: string;
  /** Under the reply box or in New task: stays open after a pick, with the Reasoning column and the bottom bar. */
  docked?: boolean;
  traits?: Traits;
  onTraits?: (t: Traits) => void;
  /** Open with the focus on the Reasoning column (⌘⇧E). */
  focusEffort?: boolean;
  /** Automatic's mode for this one task (Task.route.mode; none: the person's setting). With onAutoMode, the right
   *  column shows Economy, Balanced and Quality while Automatic is picked. */
  autoMode?: RouteMode;
  onAutoMode?: (m: RouteMode, was: RouteMode) => void;
}) {
  const tr = useT();
  const { loaded: modelsLoaded } = useModels();
  const providers = useMemo(() => forPlace(allProviders, place), [allProviders, place]);
  // A task on one of an agent's accounts (`codex-3`) picks within its agent (provideraccount.ts); picking the agent keeps the account.
  const agentId = isAutoPick(given) ? given.provider : agentIdOf(given.provider, providers);
  const current = useMemo(() => (agentId === given.provider ? given : { ...given, provider: agentId }), [given, agentId]);
  const [allFavs, toggleFav] = useFavorites();
  const [q, setQ] = useState('');
  const [allRecents] = useState(readRecents);
  // Several accounts of one service (Codex, Antigravity, an ACP agent) show as one provider, like Claude's accounts.
  const visible = useMemo(() => providers.filter((p) => (!only || p.id === only) && (!incognito || (p.caps ? p.caps.incognito : p.id === 'claude')) && (p.ready || p.id === current.provider || models.some((m) => m.provider === p.id))), [providers, only, incognito, current.provider, models]);
  const folded = useMemo(() => foldAccounts(visible, current.provider), [visible, current.provider]);
  const { repOf, count } = folded;
  // The rail and Favorites go in the same order as Settings: Claude, OpenAI, Google, Grok, then the rest (vendors.ts; the sort is stable).
  const shownProviders = useMemo(() => [...folded.shown].sort((a, b) => providerRank(a) - providerRank(b)), [folded.shown]);
  const favs = useMemo(() => foldPicks(allFavs, repOf), [allFavs, repOf]);
  const recents = useMemo(() => foldPicks(allRecents, repOf), [allRecents, repOf]);
  const [tab, setTab] = useState<string>(() => initialTab({ providers: shownProviders, favs, recents, current, only, auto }));
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);

  const automaticLabel = tr('Automatic');
  const rows = useMemo(() => rowsFor({ models, providers: shownProviders, favs, recents, tab, q, open, auto: !!auto && !only && !incognito, automaticLabel, current }), [models, shownProviders, favs, recents, tab, q, open, auto, only, incognito, automaticLabel, current]);
  const tags = useMemo(() => kindTags(shownProviders), [shownProviders]);
  const pickable = rows.filter((r): r is Extract<PickRow, { kind: 'model' }> => r.kind === 'model');
  const name = (id: string) => (shownProviders.find((p) => p.id === id) ?? providers.find((p) => p.id === id))?.name ?? id;
  const kindOf = (id: string) => {
    const p = providers.find((x) => x.id === id);
    return p ? logoKey(p) : id === 'claude' ? 'claude' : id === 'auto' ? 'auto' : 'anthropic';
  };
  const tabProvider = tab === FAV ? null : shownProviders.find((p) => p.id === tab) ?? providers.find((p) => p.id === tab);

  useEffect(() => {
    const i = rows.findIndex((r) => r.kind === 'model' && r.provider === current.provider && r.id === current.model);
    setActive(q ? 0 : Math.max(0, i));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, tab]);
  useEffect(() => {
    list.current?.querySelector('.mp-row.on')?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  useEffect(() => {
    if (focusEffort && docked) column.current?.querySelector<HTMLButtonElement>('.mp-level.sel, .mp-level')?.focus();
    else input.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pick = (r: Extract<PickRow, { kind: 'model' }>) => {
    const p = { provider: r.provider, model: r.id };
    const t = validTraits(optionsOf(models, providers, p), stickyTraits(p));
    saveRecent(p);
    onPick(p, t);
    if (docked) setTimeout(() => column.current?.querySelector<HTMLButtonElement>('.mp-level.sel, .mp-level')?.focus(), 0);
  };
  const tabs = [FAV, ...shownProviders.map((p) => p.id)];
  const stepTab = (dir: 1 | -1) => {
    const i = tabs.indexOf(tab);
    setTab(tabs[(i + dir + tabs.length) % tabs.length]!);
    setQ('');
  };

  // ⌘1–⌘9 and ⌘⇧↑/↓ win over the app while the picker is open (capture phase, like T3).
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!mod(e) || e.altKey || e.isComposing) return;
      if (!e.shiftKey && /^Digit[1-9]$/.test(e.code)) {
        const r = pickable[Number(e.code.slice(5)) - 1];
        if (!r) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        pick(r);
      } else if (e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        stepTab(e.key === 'ArrowDown' ? 1 : -1);
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });

  const toggleMore = (provider: string) => setOpen((s) => { const n = new Set(s); if (n.has(provider)) n.delete(provider); else n.add(provider); return n; });

  const personMode = usePersonRouteMode();
  const autoCol = isAutoPick(current) && !!onAutoMode;
  const opts = autoCol ? [routeModeOption(personMode)] : optionsOf(models, providers, current);
  const shownTraits = autoCol ? { [ROUTE_MODE_ID]: autoMode ?? personMode } : validTraits(opts, traits);
  const setTrait = (id: string, v: string | boolean) => {
    if (autoCol) {
      if (id === ROUTE_MODE_ID && typeof v === 'string') onAutoMode?.(v as RouteMode, autoMode ?? personMode);
      return;
    }
    const next = nextTraits(opts, shownTraits, id, v);
    saveSticky(current, next);
    onTraits?.(next);
  };

  let n = 0;
  const notReady = tabProvider && tabProvider.ready === false ? tabProvider : null;
  return (
    // The frame around it is the caller's: a Popover (the reply box, New task), a Dialog (⌘K › Model) or a list in ⇧A.
    <div className={`${className} mp${docked ? ' mp-docked' : ''}`} role="group" aria-label={tr('Choose a model')} onMouseDown={(e) => e.stopPropagation()}>
      {!only && (
        <div className="mp-rail" ref={rail} role="toolbar" aria-orientation="horizontal" aria-label={tr('Providers')}>
          <div className="mp-rail-list">
            <Btn className={`mp-rail-btn mp-fav-tab${tab === FAV && !q ? ' sel' : ''}`} aria-pressed={tab === FAV} data-tip={tr('Favorites')} onClick={() => { setQ(''); setTab(FAV); }}
              onKeyDown={(e) => railKey(e, rail.current, input.current)}>
              <I.heart />
            </Btn>
            <span className="mp-rail-sep" />
            {shownProviders.map((p) => (
              <Btn key={p.id} className={`mp-rail-btn${tab === p.id && !q ? ' sel' : ''}${p.ready === false ? ' off' : ''}`} aria-pressed={tab === p.id}
                data-tip={(count.get(p.id) ?? 1) > 1
                  ? `${p.name} · ${tr('{n} accounts', { n: count.get(p.id) ?? 1 })}`
                  : [p.ready === false ? tr('{name}: Not ready. {msg}', { name: p.name, msg: p.status ?? '' }) : p.name, p.email].filter(Boolean).join(' · ')}
                onClick={() => { setQ(''); setTab(p.id); }} onKeyDown={(e) => railKey(e, rail.current, input.current)}>
                <Logo kind={logoKey(p)} size={18} />
                {tags.get(p.id) && <Count size="compact" tone="strong" className="mp-rail-tag" n={tags.get(p.id)} />}
              </Btn>
            ))}
          </div>
          <Btn className="mp-rail-add" data-tip={tr('Add provider')} aria-label={tr('Add provider')}
            onClick={() => { onClose(); window.dispatchEvent(new CustomEvent('taskdesk:cmd', { detail: 'add-provider' })); }}>
            <I.plus />
          </Btn>
        </div>
      )}
      <div className="mp-main">
        <div className="mp-listcol">
            <SearchField
              className="mp-search"
              ref={input}
              placeholder={tabProvider && tabProvider.kind !== 'claude' ? tr('Search models, or type a model id') : tr('Search models')}
              value={q}
              onChange={setQ}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'ArrowDown') setActive((a) => Math.min(rows.length - 1, a + 1));
                else if (e.key === 'ArrowUp') setActive((a) => Math.max(0, a - 1));
                else if (e.key === 'Enter') {
                  const r = rows[active];
                  if (r?.kind === 'model') pick(r);
                  else if (r?.kind === 'more') toggleMore(r.provider);
                } else if ((e.key === 'ArrowLeft' && !q) || (e.key === 'Tab' && e.shiftKey)) {
                  const b = rail.current?.querySelector<HTMLButtonElement>('.mp-rail-btn.sel') ?? rail.current?.querySelector<HTMLButtonElement>('.mp-rail-btn');
                  if (!b) return;
                  b.focus();
                } else if (e.key === 'ArrowRight' && docked && e.currentTarget.selectionStart === q.length) {
                  const r = rows[active];
                  if (r?.kind === 'model' && (r.provider !== current.provider || r.id !== current.model)) pick(r);
                  else column.current?.querySelector<HTMLButtonElement>('.mp-level.sel, .mp-level')?.focus();
                } else return;
                e.preventDefault();
                e.stopPropagation();
                e.nativeEvent.stopImmediatePropagation();
              }}
            />
          <div className="mp-list" ref={list} role="listbox">
            {rows.length === 0 && !modelsLoaded && <ModelPickerSkeleton rows={5} label={tr('Loading…')} />}
            {rows.length === 0 && modelsLoaded && (q.trim()
              ? <SearchEmpty query={q} things={tr('models')} onClear={() => setQ('')} />
              : <div className="mp-empty">{tab === FAV ? tr('No favorites yet') : tr('No models found')}</div>)}
            {rows.map((r, i) => {
              if (r.kind === 'more')
                return (
                  <Btn key={`more-${r.provider}`} className={`mp-more${i === active ? ' on' : ''}`} onMouseEnter={() => setActive(i)} onClick={() => toggleMore(r.provider)}>
                    {r.open ? tr('Show less') : tr('Show more')}
                  </Btn>
                );
              const num = ++n;
              const sel = r.provider === current.provider && (r.id === current.model || (!current.model && r.isDefault));
              const fav = favs.some((f) => f.provider === r.provider && f.model === r.id);
              return (
                <div key={`${r.typed ? 't' : ''}${r.provider}/${r.id}`} className={`mp-row${i === active ? ' on' : ''}`} role="option" aria-selected={sel}
                  onMouseEnter={() => setActive(i)} onClick={() => pick(r)} aria-keyshortcuts={ariaKeys(num <= 9 && `⌘${num}`)}>
                  <span className="mp-row-icon">{r.provider === 'auto' ? <I.repeat /> : <Logo kind={kindOf(r.provider)} size={16} />}</span>
                  <span className="mp-row-name" title={r.label}><Highlight text={r.provider === 'auto' ? tr(r.label) : r.label} query={q} /></span>
                  {r.isDefault && <span className="mp-row-sub">{tab === FAV && !q ? tr('Recommended') : tr('Default')}</span>}
                  {r.recent && tab === FAV && !q && !r.isDefault && <span className="mp-row-sub">{tr('Last used')}</span>}
                  {sel && <span className="mp-row-check"><I.check /></span>}
                  {(q || tab === FAV) && r.provider !== 'auto' && !r.typed && <span className="mp-row-sub"><Highlight text={name(r.provider)} query={q} /></span>}
                  <span className="mp-row-end">
                    {r.provider !== 'auto' && !r.typed && (
                      <Btn className={`mp-star${fav ? ' fav' : ''}`} aria-label={fav ? tr('Remove from favorites') : tr('Add to favorites')} data-tip={fav ? tr('Remove from favorites') : tr('Add to favorites')}
                        onClick={(e) => { e.stopPropagation(); toggleFav({ provider: r.provider, model: r.id }); }}>
                        <I.heart />
                      </Btn>
                    )}
                    {num <= 9 && <Kbd hint className="mp-kbd">{isMac ? '⌘' : 'Ctrl+'}{num}</Kbd>} {/* i18n-ignore: key names */}
                  </span>
                </div>
              );
            })}
          </div>
          {notReady && !q && (
            <div className="mp-notice">
              <span>{notReady.status || tr('Not ready')}</span>
              <Btn className="mp-link" onClick={() => { onClose(); window.dispatchEvent(new CustomEvent('taskdesk:cmd', { detail: 'add-provider' })); }}>{tr('Open provider setup')}</Btn>
            </div>
          )}
        </div>
        {docked && <EffortColumn refEl={column} options={opts} traits={shownTraits} modelLabel={isAutoPick(current) ? tr('Automatic') : (models.find((m) => m.provider === current.provider && m.id === current.model)?.label ?? current.model)} onSet={setTrait} onBack={() => input.current?.focus()} />}
      </div>
      {docked && <Footer options={opts} traits={shownTraits} onSet={setTrait} />}
    </div>
  );
}

function railKey(e: React.KeyboardEvent<HTMLButtonElement>, rail: HTMLElement | null, input: HTMLInputElement | null) {
  const items = [...(rail?.querySelectorAll<HTMLButtonElement>('.mp-rail-btn') ?? [])];
  const i = items.indexOf(e.currentTarget);
  if (e.key === 'ArrowRight') items[Math.min(items.length - 1, i + 1)]?.focus();
  else if (e.key === 'ArrowLeft') items[Math.max(0, i - 1)]?.focus();
  else if (e.key === 'ArrowDown') input?.focus();
  else return;
  e.preventDefault();
}

/** The right column: "Reasoning · <model>" and its levels, then the model's other selects and switches. */
function EffortColumn({ refEl, options, traits, modelLabel, onSet, onBack }: { refEl: React.RefObject<HTMLDivElement | null>; options: OptionDescriptor[]; traits: Traits; modelLabel: string; onSet: (id: string, v: string | boolean) => void; onBack: () => void }) {
  const tr = useT();
  const col = columnOptions(options);
  const r = reasoningOf(col);
  const rest = col.filter((d) => d !== r);
  const title = r ? tr(r.label) : col.length ? tr('Options') : tr('Effort');
  const keys = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = [...(refEl.current?.querySelectorAll<HTMLButtonElement>('.mp-level') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') items[Math.min(items.length - 1, i + 1)]?.focus();
    else if (e.key === 'ArrowUp') items[Math.max(0, i - 1)]?.focus();
    else if (e.key === 'ArrowLeft') onBack();
    else if (/^[a-z]$/i.test(e.key) && !mod(e)) {
      const after = [...items.slice(i + 1), ...items.slice(0, i + 1)];
      after.find((b) => b.textContent?.trim().toLowerCase().startsWith(e.key.toLowerCase()))?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const select = (d: Extract<OptionDescriptor, { type: 'select' }>) => {
    const v = currentValue(d, traits);
    return d.options
      .filter((o) => !d.promptInjectedValues?.includes(o.id))
      .map((o) => (
        <Btn key={o.id} className={`mp-level${o.id === v ? ' sel' : ''}`} data-tip={o.description} onClick={() => onSet(d.id, o.id)}>
          <span>{tr(o.label)}</span>
          {o.isDefault && <Badge size="sm" className="mp-level-rec">{d.id === ROUTE_MODE_ID ? tr('Default') : tr('Recommended')}</Badge>}
          {o.id === v && <span className="mp-level-check"><I.check /></span>}
        </Btn>
      ));
  };
  return (
    <div className="mp-effort" ref={refEl} onKeyDown={keys}>
      <div className="mp-effort-head">
        <span className="mp-effort-title">{title}</span>
        <span className="mp-effort-model" title={modelLabel}>{modelLabel}</span>
      </div>
      <div className="mp-effort-body">
        {r && r.type === 'select' && select(r)}
        {rest.map((d) => (
          <div key={d.id} className="mp-effort-group">
            <div className="mp-effort-sub">{tr(d.label)}</div>
            {d.type === 'select' ? (
              select(d)
            ) : (
              <Btn className={`mp-level mp-switch-row${traits[d.id] === true ? ' sel' : ''}`} role="switch" aria-checked={traits[d.id] === true} onClick={() => onSet(d.id, traits[d.id] !== true)}>
                <span>{traits[d.id] === true ? tr('On') : tr('Off')}</span>
                <span className={`mp-switch${traits[d.id] === true ? ' on' : ''}`} />
              </Btn>
            )}
          </div>
        ))}
        {!col.length && <div className="mp-empty">{tr('No effort levels')}</div>}
      </div>
    </div>
  );
}

/** The bottom bar: Speed (Standard · Fast, or the service tiers), and Ultracode. */
function Footer({ options, traits, onSet }: { options: OptionDescriptor[]; traits: Traits; onSet: (id: string, v: string | boolean) => void }) {
  const tr = useT();
  const bar = barOptions(options);
  const tier = bar.find((d) => d.id === 'serviceTier');
  const fast = bar.find((d) => d.id === 'fastMode');
  const ultra = bar.find((d) => d.id === 'ultracode');
  if (!tier && !fast && !ultra) return null;
  return (
    <div className="mp-foot">
      {tier && tier.type === 'select' && (
        <Segmented as="span" label={tr('Speed')} value={String(currentValue(tier, traits))} onChange={(v) => onSet(tier.id, v)}
          options={tier.options.map((o) => ({ value: o.id, tip: o.description, label: <>{o.id !== 'default' && <Bolt />}{tr(o.label)}</> }))} />
      )}
      {!tier && fast && (
        <Segmented as="span" label={tr('Speed')} value={traits.fastMode === true ? 'fast' : 'standard'} onChange={(v) => onSet('fastMode', v === 'fast')}
          options={[{ value: 'standard', label: tr('Standard') }, { value: 'fast', tip: fast.description ? tr(fast.description) : undefined, label: <><Bolt />{tr('Fast')}</> }]} />
      )}
      {ultra && (
        <Chip size="sm" on={traits.ultracode === true} data-tip={ultra.description ? tr(ultra.description) : undefined} onClick={() => onSet('ultracode', traits.ultracode !== true)}>
          <Flow />
          {tr('Ultracode')}
        </Chip>
      )}
    </div>
  );
}

/** The button under the reply box: "<logo> Opus 5.5  Medium · Fast". It opens the picker docked above it (⌘⇧M; ⌘⇧E on
 *  the Reasoning column). A pick changes this task from the next message. */
export function ModelTrigger({ task, align = 'end' }: { task: Task; align?: 'start' | 'end' }) {
  const tr = useT();
  const { models, providers, taskLabel, providerKind } = useModels();
  const [open, setOpen] = useState<false | 'models' | 'effort'>(false);
  // The popup opens above the whole reply box (its frame) at its edge, like T3's composer picker; elsewhere above the
  // button. A virtual anchor: Radix measures it each time it places the popup.
  const btn = useRef<HTMLButtonElement>(null);
  const frame = useRef({ getBoundingClientRect: () => (btn.current?.closest('.composer') ?? btn.current)?.getBoundingClientRect() ?? new DOMRect() });
  const current: Pick = task.route ? AUTO_PICK : { provider: task.provider || 'claude', model: task.model };
  // A task on one of an agent's accounts (`codex-3`) shows as its agent; the account's email is in the tooltip.
  const real: Pick = { provider: agentIdOf(task.provider, providers), model: task.model };
  const account = accountOf(task.provider, providers);
  const opts = optionsOf(models, providers, real);
  const reasoning = reasoningOf(opts);
  const effectiveTraits = task.route?.effort && reasoning && task.traits?.[reasoning.id] === undefined ? { ...task.traits, [reasoning.id]: task.route.effort } : task.traits;
  // An Automatic task with its own mode shows the mode ("Quality") alongside the routed model's reasoning level.
  const ownMode = task.route?.mode;
  // While Automatic is still picking ("Automatic · picking…") there is no model yet, so no level either: it shows once
  // the pick is made.
  const picking = task.route?.pick === 'pending';
  const effortDetail = picking ? '' : (triggerDetail(opts, effectiveTraits) || (task.route?.effort ? levelLabel(task.route.effort) : ''));
  const detail = [ownMode ? ROUTE_MODE_INFO[ownMode].label : '', effortDetail].filter(Boolean).join(' · ');
  const detailParts = detail?.split(' · ') ?? [];
  const iconOnlyDetails = new Set(['Fast', 'Ultracode']);
  const visibleDetail = detailParts.filter((w) => !iconOnlyDetails.has(w)).map((w) => tr(w)).join(' · ');
  const iconDetail = detailParts.filter((w) => iconOnlyDetails.has(w)).map((w) => tr(w)).join(' · ');
  // The model's own name (the icon says the provider); Automatic keeps its "· Auto".
  const shortName = task.route ? taskLabel(task) : (models.find((m) => m.provider === real.provider && m.id === real.model)?.label ?? taskLabel(task));

  const triggerLabel = [shortName, visibleDetail, iconDetail].filter(Boolean).join(' ');

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!mod(e) || !e.shiftKey || e.altKey) return;
      if (e.code !== 'KeyM' && e.code !== 'KeyE') return;
      e.preventDefault();
      const want = e.code === 'KeyE' ? 'effort' : 'models';
      setOpen((o) => (o && want === 'models' ? false : want));
    };
    const show = () => setOpen('models');
    const effort = () => setOpen('effort');
    window.addEventListener('keydown', key);
    window.addEventListener(OPEN_MODEL_PICKER, show);
    window.addEventListener(OPEN_MODEL_EFFORT, effort);
    return () => (window.removeEventListener('keydown', key), window.removeEventListener(OPEN_MODEL_PICKER, show), window.removeEventListener(OPEN_MODEL_EFFORT, effort));
  }, []);

  return (
    <span className="mp-trigger-wrap">
      <Popover open={!!open} onOpenChange={(o) => setOpen(o ? 'models' : false)}>
        <PopoverAnchor virtualRef={frame} />
        <PopoverTrigger asChild>
        <Btn ref={btn} className={`mp-trigger${open ? ' open' : ''}`} aria-label={triggerLabel}
          data-tip={`${taskLabel(task)}${account ? ` · ${accountLabel(account)}` : ''}${detail ? ` · ${tr(detail)}` : ''} · ${OPEN_KEY}`}>
          <Logo kind={providerKind(task.provider) ?? (task.provider || 'claude')} size={16} />
          <span className="mp-trigger-name">{shortName}</span>{' '}
          {detail && (
            <span className="mp-trigger-detail">
              {task.traits?.fastMode === true || (task.traits?.serviceTier && task.traits.serviceTier !== 'default') ? <Bolt /> : null}
              {task.traits?.ultracode === true ? <Flow /> : null}
              {visibleDetail}
            </span>
          )}
        </Btn>
        </PopoverTrigger>
        <PopoverContent side="top" align={align} sideOffset={6} className="mp-pop" aria-label={tr('Choose a model')} onOpenAutoFocus={(e) => e.preventDefault()}>
          <ModelPicker
              className=""
              docked
              auto={!task.incognito}
              incognito={task.incognito}
              place={task.place}
              focusEffort={open === 'effort'}
              models={models}
              providers={providers}
              current={current}
              traits={task.traits}
              autoMode={task.route?.mode}
              onAutoMode={(m, was) => void api.setRouteMode(task.id, m, was).catch(() => {})}
              onClose={() => setOpen(false)}
              onPick={(p, t) => {
                if (p.provider !== (isAutoPick(current) ? current.provider : real.provider) || p.model !== current.model) void api.setModel(task.id, p.provider, p.model).catch(() => {});
                if (isAutoPick(p)) return;
                if (t && JSON.stringify(t) !== JSON.stringify(task.traits ?? {})) void api.setTraits(task.id, t, task.traits ?? {}).catch(() => {});
              }}
              onTraits={(t) => void api.setTraits(task.id, t, task.traits ?? {}).catch(() => {})}
            />
        </PopoverContent>
      </Popover>
    </span>
  );
}
