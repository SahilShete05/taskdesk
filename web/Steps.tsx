// The agent's step list (Claude Code's TaskCreate/TaskUpdate, rules in plan.ts), drawn like Claude Code desktop's own
// list: one mark per step (done: a filled circle with a check, at work: the sessions' green wave, open: a dashed circle),
// done and open steps in grey, the step at work in full colour. Our step at work shows the same green wave as a working task in the sessions list,
// so one sees at a glance that the agent works. One line on top of the reply box while the agent works on an open step (a click or ⌃T shows them all), and the
// whole list in the details panel. Both only from two steps on. Only a working task waves: a step in progress of an
// idle task (waiting for the person, done, archived) shows the half-filled "in progress" mark.
import { useEffect, useState } from 'react';
import { I } from './icons.tsx';
import { Badge, StatusMark } from './ui.tsx';
import { useT } from './i18n.ts';
import { useOwns } from './chatowner.ts';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './components/ui/collapsible.tsx';
import { planHead, stepText, type PlanItem } from './plan.ts';

const OPEN_KEY = 'stepsOpen';

/** The step's mark: done is a filled circle with a check, an open step a dashed circle (StatusMark). The step at work
 *  shows the green wave of a working task in the sessions list (in step with the rows), the half-filled "in progress"
 *  mark when the task is not working. */
function Mark({ p, live }: { p: PlanItem; live: boolean }) {
  return (
    <span className={`step-mark ${p.status}${live ? ' live' : ''}`} aria-hidden="true">
      {p.status === 'completed'
        ? <I.checkCircle />
        : <StatusMark state={p.status === 'in_progress' ? (live ? 'working' : 'progress') : 'backlog'} />}
    </span>
  );
}

function StepRows({ plan, live }: { plan: PlanItem[]; live: boolean }) {
  const tr = useT();
  return (
    <ol className="step-rows">
      {plan.map((p, i) => {
        const current = p.status === 'in_progress';
        const status = p.status === 'completed' ? tr('Done') : current ? (live ? tr('In progress') : tr('Stopped')) : tr('Not started');
        return (
          <li key={`${i}:${p.content}`} className={p.status} data-testid="step">
            <Mark p={p} live={live} />
            <span className="step-text">{stepText(p)}</span>
            <span className="sr-only">, {status}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Like Claude Code: a tab on top of the reply box. Closed it is one line, the step at work with the green wave and
 *  "2/3"; open it shows every step with its mark. A click or ⌃T opens and closes it (kept per device). */
export function StepStrip({ plan }: { plan: PlanItem[] }) {
  const tr = useT();
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN_KEY) === '1');
  const { of, current, index } = planHead(plan);
  const toggle = () =>
    setOpen((was) => {
      localStorage.setItem(OPEN_KEY, was ? '0' : '1');
      return !was;
    });
  const mine = useOwns();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!mine()) return;
      if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    const fromPalette = () => mine() && toggle();
    window.addEventListener('taskdesk:steps', fromPalette);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('taskdesk:steps', fromPalette);
    };
  }, []);
  if (!current) return null;
  return (
    <Collapsible open={open} onOpenChange={toggle} className={`step-strip ${open ? 'open' : ''}`} data-testid="step-strip">
      <CollapsibleTrigger className="step-head" data-tip={`${open ? tr('Hide the steps') : tr('Show all steps')} ⌃T`}>
        {open ? (
          <span className="step-title">{tr('Steps')}</span>
        ) : (
          <>
            <Mark p={current} live />
            <span className="step-text">{stepText(current)}</span>
          </>
        )}
        <span className="step-done">
          {index + 1}/{of}
        </span>
        <span className={`chev ${open ? 'down' : ''}`}>
          <I.chevron />
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <StepRows plan={plan} live />
      </CollapsibleContent>
    </Collapsible>
  );
}

/** The details panel's Steps section. */
export function StepsPanel({ plan, live }: { plan: PlanItem[]; live: boolean }) {
  const tr = useT();
  const { done, of } = planHead(plan);
  return (
    <section className="steps" data-testid="steps-panel">
      <h3>
        {tr('Steps')} <Badge size="sm">{done === of ? tr('all done') : tr('{done} of {of} done', { done, of })}</Badge>
      </h3>
      <StepRows plan={plan} live={live} />
    </section>
  );
}
