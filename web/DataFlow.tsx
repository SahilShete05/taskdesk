// Where the data is, at a glance (the first server screen, web/ServerWizard.tsx): your devices ⇄ your server → your AI
// account, with dots that move along the links. Few words on purpose: people decide here where their data goes, so the
// picture says it (everything lives on the server; devices reach it encrypted; the AI account gets only what a task
// sends; Taskdesk the company keeps nothing). Moving dots stop with prefers-reduced-motion (web/css/setup-wizard.css).
import { I } from './icons.tsx';
import { Logo } from './Logo.tsx';
import { useT } from './i18n.ts';

export function DataFlow() {
  const tr = useT();
  return (
    <figure className="df" aria-label={tr('Your data lives on your server. Your devices reach it encrypted; your AI account gets only what a chat sends. Taskdesk keeps no copy.')}>
      <div className="df-row">
        <div className="df-node">
          <span className="df-icons">
            <I.laptop />
            <I.phone />
          </span>
          <b>{tr('Your devices')}</b>
        </div>
        <div className="df-link both" aria-hidden="true">
          <span className="df-track">
            <i />
            <i className="back" />
          </span>
          <small>
            <I.lock /> {tr('encrypted')}
          </small>
        </div>
        <div className="df-node main">
          <span className="df-icons">
            <I.server />
            <span className="df-live" />
          </span>
          <b>{tr('Your server')}</b>
        </div>
        <div className="df-link" aria-hidden="true">
          <span className="df-track">
            <i />
          </span>
          <small>{tr('prompts only')}</small>
        </div>
        <div className="df-node">
          <span className="df-icons ai">
            <Logo kind="claude" size={18} />
            <Logo kind="codex" size={18} />
            <Logo kind="antigravity" size={18} />
          </span>
          <b>{tr('Your AI account')}</b>
        </div>
      </div>
      <figcaption>
        <I.lock /> {tr('Only you own your data')}
      </figcaption>
    </figure>
  );
}
