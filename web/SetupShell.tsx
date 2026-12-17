// The setup wizard's one shell (web/setupflow.ts has the screens): the phase bar on top (named phases, the current one
// marked, done ones ticked), a small "Finish later" top right, and on every screen the same parts: a short mascot
// comment, the title, one sentence, the content, and the same footer: Back left (none on the first screen), Skip only
// on an optional screen, exactly one primary button right. Only ↵ and ← show as key badges; every other key stays in
// its tooltip and the ? help. Works from 420 px wide: the top bar grows with its content, nothing has a fixed height.
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { StepNumber, Button } from './ui.tsx';
import { Mascot } from './Mascot.tsx';
import { TourLogo } from './Logo.tsx';
import { useT } from './i18n.ts';
import { isTyping } from './typing.ts';
import type { PhaseId } from './setupflow.ts';

export type Phase = { id: PhaseId; label: string; state: 'done' | 'now' | 'todo' };

const TopActionCtx = createContext<((node: ReactNode) => void) | null>(null);

/** The footer of a screen. `primary` missing: the content has the screen's one main action (a sign-in button). */
export type Foot = {
  back?: () => void;
  skip?: { label?: string; onClick: () => void; tip?: string };
  primary?: { label: string; onClick: () => void; disabled?: boolean; busy?: boolean; tip?: string };
};

export function SetupFrame({ phases, later, children }: { phases: Phase[]; later?: { onClick: () => void; tip?: string }; children: ReactNode }) {
  const tr = useT();
  const [topAction, setTopAction] = useState<ReactNode>(null);
  const now = phases.findIndex((p) => p.state === 'now');
  return (
    <TopActionCtx.Provider value={setTopAction}>
      <div className="tour wz">
        <div className="drag-strip" />
        <div className="tour-top wz-top">
          <span className="tour-brand">
            <TourLogo /> <span className="wz-brand-name">Taskdesk</span>
          </span>
          {phases.length > 0 && (
            <ol className="wz-phases" aria-label={tr('Setup steps')}>
              {phases.map((p, i) => (
                <li key={p.id} className={`wz-phase is-${p.state}`} aria-current={p.state === 'now' ? 'step' : undefined}>
                  <StepNumber n={i + 1} current={p.state === 'now'} done={p.state === 'done'} aria-hidden />
                  <span className="wz-phase-label">{tr(p.label)}</span>
                  {p.state === 'done' && <span className="sr-only">{tr('done')}</span>}
                </li>
              ))}
            </ol>
          )}
          {now >= 0 && <span className="wz-phase-short" aria-hidden>{tr('{n} of {total}', { n: now + 1, total: phases.length })}</span>}
          {topAction || later ? (
            <div className="wz-top-right">
              {topAction}
              {topAction && later && <span className="wz-top-sep" aria-hidden="true" />}
              {later && (
                <Button variant="ghost" size="sm" className="tour-skip wz-later" onClick={later.onClick} tip={later.tip ?? tr('Finish the setup later (esc)')}>
                  {tr('Finish later')}
                </Button>
              )}
            </div>
          ) : (
            <span className="wz-later-room" />
          )}
        </div>
        {children}
      </div>
    </TopActionCtx.Provider>
  );
}

/** One screen: the mascot's short comment, the title, one sentence, the content, the footer. */
export function WizardScreen({ id, mascot, title, lede, wide, topAction, foot, children }: { id: string; mascot?: string; title: string; lede?: ReactNode; wide?: boolean; topAction?: ReactNode; foot: Foot; children?: ReactNode }) {
  const setTop = useContext(TopActionCtx);
  useEffect(() => {
    setTop?.(topAction ?? null);
    return () => setTop?.(null);
  }, [setTop, topAction]);
  return (
    <div className="tour-body" key={id}>
      <section className={`tour-card wz-card ${wide ? 'tw-wide' : ''}`} data-screen={id}>
        {mascot && <Mascot say={mascot} />}
        <h1>{title}</h1>
        {lede && <p className="tour-lede">{lede}</p>}
        {children}
        <FootBar {...foot} />
      </section>
    </div>
  );
}

export function FootBar({ back, skip, primary }: Foot) {
  const tr = useT();
  return (
    <div className="tour-foot wz-foot">
      {back ? (
        <Button variant="ghost" kbd="←" onClick={back} tip={tr('Back (←)')}>
          {tr('Back')}
        </Button>
      ) : (
        <span />
      )}
      <span className="tour-foot-right">
        {skip && (
          <Button variant="ghost" onClick={skip.onClick} tip={skip.tip ?? tr('Skip this step (S)')}>
            {skip.label ?? tr('Skip')}
          </Button>
        )}
        {primary && (
          <Button variant="primary" kbd="↵" onClick={primary.onClick} disabled={primary.disabled} busy={primary.busy} tip={primary.tip}>
            {primary.label}
          </Button>
        )}
      </span>
    </div>
  );
}

/** The footer's keys: ↵ the primary button, ← or Backspace Back, S Skip. True when the key was the footer's. */
export function footKey(e: KeyboardEvent, foot: Foot): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  const act = (fn: () => void) => {
    e.preventDefault();
    fn();
    return true;
  };
  if (e.key === 'Enter' && !e.shiftKey) {
    if (e.target instanceof HTMLTextAreaElement) return false;
    if (foot.primary && !foot.primary.disabled && !foot.primary.busy) return act(foot.primary.onClick);
    e.preventDefault();
    return true;
  }
  if (isTyping(e)) return false;
  if ((e.key === 'ArrowLeft' || e.key === 'Backspace') && foot.back) return act(foot.back);
  if (e.key.toLowerCase() === 's' && foot.skip) return act(foot.skip.onClick);
  return false;
}
