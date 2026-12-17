// The Artifacts tab at the top of the details panel, like Conductor's Artifacts tab next to the chat: tiles of
// the pages the session made, newest first (web/artifacts.ts): a page the agent showed with `widget` opens full
// screen with its versions and comments, a preview opens next to the chat again. Images, videos and pull requests
// are in Outputs. The heading folds it (kept on this device).
import { useMemo, useState, type ReactElement } from 'react';
import type { ChatEvent, Task } from './api.ts';
import { I } from './icons.tsx';
import { Lightbox, mediaSrc } from './Lightbox.tsx';
import { ago } from './md.tsx';
import { FullView, WidgetThumb } from './Widget.tsx';
import { t, useT } from './i18n.ts';
import { Count, Button } from './ui.tsx';
import { openExternal } from './links.ts';
import { artifactMeta, collectArtifacts, type ArtifactItem } from './artifacts.ts';

const FIRST = 6;
const FOLD_KEY = 'panel:artifacts-folded';
// Only what opens as a page here (the preview next to the chat, or a design page full screen); images, videos and
// pull requests are in Outputs below.
const VIEWABLE = new Set<ArtifactItem['kind']>(['page', 'local-browser']);

export function ArtifactsPanel({ task, events, onPreview }: { task: Task; events: ChatEvent[] | undefined; onPreview?: (p: { url: string; label: string }) => void }) {
  const items = useMemo(() => collectArtifacts((events ?? []) as Parameters<typeof collectArtifacts>[0], task.localBrowserPages ?? []).filter((it) => VIEWABLE.has(it.kind) && (it.kind !== 'local-browser' || onPreview)), [events, task.localBrowserPages, onPreview]);
  const tr = useT();
  const [all, setAll] = useState(false);
  // Folds with a click on its heading (or Enter), like the panel's other sections; kept on this device.
  const [folded, setFolded] = useState(() => localStorage.getItem(FOLD_KEY) === '1');
  const fold = () => {
    localStorage.setItem(FOLD_KEY, folded ? '0' : '1');
    setFolded(!folded);
  };
  const [page, setPage] = useState<Extract<ArtifactItem, { kind: 'page' }> | null>(null);
  const [media, setMedia] = useState<{ path: string; from: DOMRect } | null>(null);
  if (!items.length) return null;
  const shown = all ? items : items.slice(0, FIRST);
  const open = (it: ArtifactItem, el: HTMLElement) => {
    if (it.kind === 'page') setPage(it);
    else if (it.kind === 'local-browser') onPreview?.({ url: it.url, label: it.title });
    else if (it.kind === 'media') setMedia({ path: it.path, from: el.getBoundingClientRect() });
    else openExternal(it.url);
  };
  return (
    <div className={`psec${folded ? ' folded' : ''}`} data-sec="artifacts">
      <section className="art-panel">
        <h3
          tabIndex={0}
          role="button"
          aria-expanded={!folded}
          title={`${folded ? tr('Open') : tr('Fold')} (↵)`}
          onClick={fold}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fold();
            }
          }}
        >
          {tr('Artifacts')} <Count>{items.length}</Count>
        </h3>
        <div className="art-grid">
          {shown.map((it) => (
            <button type="button" key={it.key} className={`art-tile k-${it.kind}`} onClick={(e) => open(it, e.currentTarget)} data-tip={tip(it)}>
              <span className="art-thumb">
                <Thumb it={it} />
              </span>
              <span className="art-title">{it.title}</span>
              <span className="art-meta">
                {artifactMeta(it)} · {ago(it.at) === tr('now') ? tr('just now') : tr('{t} ago', { t: ago(it.at) })}
              </span>
            </button>
          ))}
        </div>
        {items.length > FIRST && (
          <Button variant="ghost" size="sm" className="art-more" onClick={() => setAll((a) => !a)}>
            {all ? tr('Show fewer') : tr('Show all {n}', { n: items.length })}
          </Button>
        )}
        {page && <FullView id={page.versions[page.versions.length - 1].id} taskId={task.id} title={page.title} versions={page.versions} onClose={() => setPage(null)} />}
        {media && <Lightbox paths={[media.path]} start={0} from={media.from} onClose={() => setMedia(null)} />}
      </section>
    </div>
  );
}

function tip(it: ArtifactItem) {
  if (it.kind === 'page') return t('Open full screen');
  if (it.kind === 'local-browser') return t('{url} · opens next to the chat', { url: it.url });
  if (it.kind === 'media') return it.path;
  return t('{pr} · opens on GitHub', { pr: `${it.repo}#${it.number}` });
}

function Thumb({ it }: { it: ArtifactItem }): ReactElement {
  if (it.kind === 'page') {
    const last = it.versions[it.versions.length - 1];
    return <WidgetThumb id={last.id} html={last.html} />;
  }
  if (it.kind === 'media')
    return it.video ? (
      <span className="art-icon">
        <I.play />
      </span>
    ) : (
      <img src={mediaSrc(it.path)} alt="" loading="lazy" />
    );
  if (it.kind === 'pr')
    return (
      <span className="art-pr">
        <I.branch />#{it.number}
      </span>
    );
  return (
    <span className="art-icon">
      <I.globe />
    </span>
  );
}
