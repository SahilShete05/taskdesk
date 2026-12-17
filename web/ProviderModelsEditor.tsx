// Ordered model picker for editing a provider's pinned models ("Models shown first in the model picker").
// Shows proper display names (with raw model IDs subtly alongside when they differ), lets the person reorder
// or remove pinned models, search the provider's catalog, or add a custom model ID.
import { useMemo, useState, type ButtonHTMLAttributes } from 'react';
import type { Model } from './api.ts';
import { Button as UiButton } from './components/ui/button.tsx';
import { useT } from './i18n.ts';
import { I } from './icons.tsx';
import {
  addCustomProviderModel,
  customModelCandidate,
  filterProviderCatalog,
  moveProviderModel,
  providerModelLabel,
  toggleProviderModel,
} from './providermodels.ts';
import { Highlight, SearchEmpty, SearchField, SkeletonRows } from './ui.tsx';

function Btn(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <UiButton type="button" variant={null} size={null} {...props} />;
}

export function ProviderModelsEditor({
  id,
  selected,
  catalog,
  loading,
  onChange,
}: {
  id?: string;
  selected: string[];
  catalog: Model[];
  loading?: boolean;
  onChange: (models: string[]) => void;
}) {
  const tr = useT();
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => filterProviderCatalog(catalog, selected, query), [catalog, selected, query]);
  const customId = useMemo(() => customModelCandidate(query, catalog, selected), [query, catalog, selected]);

  const addCustom = () => {
    if (!customId) return;
    onChange(addCustomProviderModel(selected, customId));
    setQuery('');
  };

  return (
    <div className="pme" id={id}>
      <div className="pme-label">{tr('Models shown first in the model picker')}</div>

      {selected.length > 0 ? (
        <ol className="pme-selected" aria-label={tr('Models shown first in the model picker')}>
          {selected.map((modelId, i) => {
            const label = providerModelLabel(modelId, catalog);
            const showId = label !== modelId;
            return (
              <li key={modelId} className="pme-sel-row">
                <span className="pme-rank">{i + 1}</span>
                <span className="pme-names" title={showId ? `${label} (${modelId})` : modelId}>
                  <span className="pme-name">{label}</span>
                  {showId && <span className="pme-id">{modelId}</span>}
                </span>
                <span className="pme-row-acts">
                  <Btn
                    className="pme-act"
                    disabled={i === 0}
                    aria-label={tr('Move up')}
                    data-tip={tr('Move up')}
                    onClick={() => onChange(moveProviderModel(selected, i, -1))}
                  >
                    <I.keyUp />
                  </Btn>
                  <Btn
                    className="pme-act"
                    disabled={i === selected.length - 1}
                    aria-label={tr('Move down')}
                    data-tip={tr('Move down')}
                    onClick={() => onChange(moveProviderModel(selected, i, 1))}
                  >
                    <I.keyDown />
                  </Btn>
                  <Btn
                    className="pme-act pme-act-remove"
                    aria-label={tr('Remove')}
                    data-tip={tr('Remove')}
                    onClick={() => onChange(toggleProviderModel(selected, modelId))}
                  >
                    <I.close />
                  </Btn>
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="pme-empty">{tr('No pinned models yet. Pick models below to show them first.')}</div>
      )}

      <SearchField
        value={query}
        onChange={setQuery}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && customId && !e.nativeEvent.isComposing) {
            e.preventDefault();
            addCustom();
          }
        }}
        placeholder={tr('Search models, or type a model id')}
      />

      {loading && catalog.length === 0 ? (
        <div className="pme-catalog pme-catalog-loading">
          <SkeletonRows rows={4} />
        </div>
      ) : (
        <div className="pme-catalog" role="listbox" aria-multiselectable="true" aria-label={tr('Available models')}>
          {filtered.map((m) => {
            const showId = m.label !== m.id;
            return (
              <Btn
                key={m.id}
                role="option"
                aria-selected={m.selected}
                className={m.selected ? 'pme-opt on' : 'pme-opt'}
                title={showId ? `${m.label} (${m.id})` : m.id}
                onClick={() => onChange(toggleProviderModel(selected, m.id))}
              >
                <span className="pme-opt-check" aria-hidden="true">
                  {m.selected ? <I.check /> : null}
                </span>
                <span className="pme-names">
                  <span className="pme-name"><Highlight text={m.label} query={query} /></span>
                  {showId && <span className="pme-id"><Highlight text={m.id} query={query} /></span>}
                </span>
              </Btn>
            );
          })}
          {customId && (
            <Btn className="pme-opt pme-opt-custom" onClick={addCustom}>
              <span className="pme-opt-check" aria-hidden="true">
                <I.plus />
              </span>
              <span className="pme-names">
                <span className="pme-name">{tr('Add “{id}”', { id: customId })}</span>
              </span>
            </Btn>
          )}
          {filtered.length === 0 && !customId && (
            query.trim() ? <SearchEmpty query={query} things={tr('models')} onClear={() => setQuery('')} />
              : <div className="pme-none">{tr('Type a model ID above to add one.')}</div>
          )}
        </div>
      )}
    </div>
  );
}
