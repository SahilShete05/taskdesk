// The setup wizard's server phase (web/setupflow.ts S1…S9, J1 and the dialog W1): where the agents work, renting a
// server with the person's API key (electron/createflow.cjs through the desktop app's create:* calls), the manual steps
// at a hosting company, the one install command for a server the person has, the prompt for a coding agent, the
// setup's live progress (electron/setupwatch.cjs through setup:*) and connecting with an invite link. web/Onboarding.tsx
// and web/where.tsx (the desktop app's own page while it has no server) own the flow and the shell; this part draws
// the server screens, does their desktop calls and handles their keys. Every desktop call is feature-detected.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dialog, InfoTip, Select, Shimmer, Skeleton, StatusMark, Switch } from './ui.tsx';
import { I } from './icons.tsx';
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import { DataFlow } from './DataFlow.tsx';
import { TourChoice, TourMore } from './TourChoice.tsx';
import { WizardScreen, footKey, type Foot } from './SetupShell.tsx';
import { serverText, useT, useTN } from './i18n.ts';
import { pastedJoin } from './joinpaste.ts';
import { ProviderLogo } from './providerlogos.tsx';
import { helpPrompt, setupAgentPrompt, troubleshootProgressPrompt } from './setupprompt.ts';
import { isTyping } from './typing.ts';
import { RENT, KEY_SETUP, company, recommendedHost, inEurope, type Answers, type Ctx, type Flow, type ScreenId } from './setupflow.ts';
import { setupApp, type CreateView, type SetupModel, type SetupProvider } from './setupapp.ts';
import { DEMO_OPEN_URL, demoHere, tryKey } from './demolink.ts';

/** S2: the hosting companies Taskdesk rents a server at (electron/cloudcreate.cjs), with one line each. */
const HOSTS: { id: string; name: string; note: string }[] = [
  // i18n-ignore (names; the notes are translated where they show)
  { id: 'hetzner', name: 'Hetzner', note: 'Lowest price in Europe. Data centers in Germany and Finland, the US and Singapore.' },
  // i18n-ignore
  { id: 'digitalocean', name: 'DigitalOcean', note: 'Simple key setup. Data centers in North America, Europe, Asia and Australia.' },
  // i18n-ignore
  { id: 'vultr', name: 'Vultr', note: 'Data centers worldwide.' },
  // i18n-ignore
  { id: 'linode', name: 'Akamai (Linode)', note: 'Data centers worldwide.' },
];
/** The tour's time zone (S2 recommends a company by it, like the server's location is picked by it). */
const TZ = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return '';
  }
})();
/** S2: the recommended company first, the others after it in their order. */
const REC_HOST = recommendedHost(TZ);
const HOSTS_SHOWN = [...HOSTS.filter((h) => h.id === REC_HOST), ...HOSTS.filter((h) => h.id !== REC_HOST)];
/** S3: where the API key is made, per hosting company (the company's own menu words, quoted). */
const KEY_STEPS: Record<string, string[]> = {
  hetzner: ['Open a project (or create one), then go to Security › API tokens.', 'Click “Generate API token”, pick “Read & Write”, and copy it.'],
  digitalocean: ['Go to API › Tokens and click “Generate New Token”.', 'Give it full access and copy it.'],
  vultr: ['Go to Account › API and click “Enable API”.', 'Under Access Control, allow this computer’s IP address (or “Any IPv4”), then copy the key.'],
  linode: ['Go to your profile › API Tokens and click “Create a Personal Access Token”.', 'Set “Linodes” to Read/Write, then copy the token.'],
  hostinger: ['Go to your profile › API and click “New token”.', 'Copy the token.'],
};
/** S4: the three sizes (electron/cloudcreate.cjs TIERS) in plain words. */
const TIER: Record<string, { name: string; spec: string; about: string }> = {
  small: { name: 'Small', spec: '2 CPUs, 4 GB', about: 'Fine to try it out.' }, // i18n-ignore
  rec: { name: 'Recommended', spec: '4 CPUs, 8 GB', about: 'Fits one person with several agents at once.' }, // i18n-ignore
  team: { name: 'Team', spec: '8 CPUs, 16 GB', about: 'For a team.' },
};
const PORTS = '443/tcp, 8444/tcp, 3478/udp and 41642/udp';
const ENDED = ['joined', 'gone', 'tampered', 'expired', 'noreport'];
const plain = (e: KeyboardEvent) => !e.metaKey && !e.ctrlKey && !e.altKey;
const copyText = (text: string) => navigator.clipboard?.writeText(text).catch(() => {});

export type ServerWizardProps = {
  flow: Flow;
  ctx: Ctx;
  /** On along the flow with this screen's answers. */
  go: (patch?: Answers) => void;
  /** Straight to a screen (a setup that runs already, a pasted invite link, Start over with `commit`). */
  jump: (to: ScreenId, commit?: boolean) => void;
  /** Back in the flow (the screen shown before). */
  back: () => void;
  /** Back on the first screen (a wizard opened from File › Set Up a New Server…: to the server the app was on). */
  leave?: () => void;
  /** The "Only on this computer?" dialog (S1's small link, and Finish later in the server phase). */
  warn: boolean;
  setWarn: (on: boolean) => void;
  /** "Use this computer anyway": on to P1 (from S1, or from any server screen through Finish later). */
  onLocal: () => void;
  /** A preset from the desktop app (where.html ?provider=&size=). */
  preset?: { provider?: string; size?: string };
};

export function ServerWizard({ flow, ctx, go, jump, back, leave, warn, setWarn, onLocal, preset }: ServerWizardProps) {
  const tr = useT();
  const tn = useTN();
  const app = setupApp();
  const at = flow.at as ScreenId;
  const a = flow.answers;
  const canRent = !!app?.createServerStart;
  const [model, setModel] = useState<SetupModel | null>(null);
  const [cv, setCv] = useState<CreateView | null>(null);
  // S1's marked answer (kept in the flow's answers once the person goes on).
  const [where, setWhere] = useState<'rent' | 'existing'>(a.where === 'existing' ? 'existing' : 'rent');
  // S2b's marked answer ("I already have a server": install Taskdesk vs already installed).
  const [ownChoice, setOwnChoice] = useState<NonNullable<Answers['ownServer']>>(a.ownServer ?? 'install');
  const [host, setHost] = useState<string>(a.host ?? preset?.provider ?? (canRent ? REC_HOST : 'other'));
  const [other, setOther] = useState<string>(a.other ?? 'lightsail');
  const [code, setCode] = useState('');
  const [joinErr, setJoinErr] = useState('');
  const [joining, setJoining] = useState(false);
  // The API key field: sent once to the desktop app, then emptied; never kept anywhere else.
  const [key, setKey] = useState('');
  const [sentKey, setSentKey] = useState(false);
  const [copied, setCopied] = useState('');
  const [flash, setFlash] = useState('');
  const [showLog, setShowLog] = useState(false);
  const [showText, setShowText] = useState(false);
  const [startErr, setStartErr] = useState('');
  // Taskdesk Cloud, the hosted version: the desktop app offers it only on the edge channel (electron/cloudsignin.cjs).
  const [cloudOn, setCloudOn] = useState(false);
  useEffect(() => {
    let live = true;
    void app?.cloudAvailable?.().then((on) => live && setCloudOn(!!on)).catch(() => {});
    return () => {
      live = false;
    };
  }, [app]);
  const openCloud = useCallback(() => void app?.openCloud?.().catch(() => {}), [app]);

  const say = (t: string) => {
    setFlash(t);
    window.setTimeout(() => setFlash((x) => (x === t ? '' : x)), 2600);
  };
  const didCopy = (k: string) => {
    setCopied(k);
    window.setTimeout(() => setCopied((x) => (x === k ? '' : x)), 2000);
  };

  // The setup the desktop app watches and the rent under way: every change comes over IPC.
  useEffect(() => {
    const offs: (() => void)[] = [];
    if (app?.onServerSetup) offs.push(app.onServerSetup((m) => setModel(m)));
    if (app?.onCreateServer) offs.push(app.onCreateServer((v) => setCv(v)));
    void app?.serverSetupState?.().then((m) => m && setModel(m)).catch(() => {});
    void app?.createServerState?.().then((v) => v && setCv(v)).catch(() => {});
    return () => offs.forEach((off) => off());
  }, [app]);
  const create = cv ?? model?.create ?? null;
  // A setup that already runs (an app restart, File › Set Up a New Server… again): straight to its progress, once.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || at !== 'where' || (!model && !create)) return;
    resumed.current = true;
    if (create?.creating || create?.step === 'creating') jump('progress', true);
    else if (model?.saved) jump('progress');
  }, [at, model, create, jump]);

  // The screens with setup text, a command or a prompt need the watcher started (one token for all of them). Never on
  // the rent path: there the rented server's own setup starts the watcher.
  const needsSetup = at === 'host-other' || at === 'manual' || at === 'command' || at === 'agent';
  useEffect(() => {
    if (!needsSetup || model?.active || !app?.serverSetupStart) return;
    void app.serverSetupStart().then(setModel).catch((e: unknown) => setStartErr(String((e as Error)?.message || e)));
  }, [needsSetup, model?.active, app]);
  // Once the new server reports its first step, the install has started: on to its progress by itself from any server
  // screen (including after copying the AI agent prompt on S1/S2/S3/S2b/J1), no extra click needed.
  const reported = !!model?.view && model.view.phase !== 'waiting';
  const autoOn = useRef(false);
  useEffect(() => {
    if (at === 'progress' || !reported || autoOn.current) return;
    autoOn.current = true;
    if (at === 'manual') go({ useKey: false });
    else if (at === 'command' || at === 'agent') go();
    else jump('progress');
  }, [at, reported, go, jump]);

  // S3: once the desktop app read the account with the key (its plan step), on to S4.
  useEffect(() => {
    if (at === 'host-key' && sentKey && create?.step === 'plan' && !create.busy) {
      setSentKey(false);
      go({ byHand: false });
    }
    if (sentKey && create?.error) setSentKey(false);
  }, [at, sentKey, create?.step, create?.busy, create?.error, go]);
  // S4: the Create started (it answers at once with `creating`): on to the progress, no way back into renting.
  const [renting, setRenting] = useState(false);
  useEffect(() => {
    if (at === 'host-plan' && renting && (create?.creating || create?.step === 'creating' || create?.step === 'done')) {
      setRenting(false);
      go();
    }
    if (renting && create?.error && create.step === 'plan') setRenting(false);
  }, [at, renting, create, go]);

  const providers = model?.providers ?? [];
  const who = company(flow);
  const prov = providers.find((p) => p.id === who);
  const companyName = HOSTS.find((h) => h.id === who)?.name ?? (who === 'other' ? tr('your hosting company') : prov?.name) ?? create?.providerName ?? '';
  // S6: every company with steps (the ones Taskdesk rents at are on S2 already, where it can).
  const others = useMemo(() => providers.filter((p) => !(canRent && (RENT as readonly string[]).includes(p.id))), [providers, canRent]);

  // ---- actions
  const startRent = useCallback(
    (id: string) => {
      setKey('');
      setSentKey(false);
      void app?.createServerStart?.({ provider: id, ...(preset?.size ? { size: preset.size } : {}) }).then(setCv).catch((e: unknown) => say(String((e as Error)?.message || e)));
    },
    [app, preset?.size],
  );
  const sendKey = useCallback(() => {
    const k = key.trim();
    if (!k || !app?.createServerToken) return;
    // The key goes to the desktop app once and leaves this page's state at once.
    setKey('');
    setSentKey(true);
    void app.createServerToken(k).then(setCv).catch((e: unknown) => {
      setSentKey(false);
      say(String((e as Error)?.message || e));
    });
  }, [key, app]);
  const act = useCallback(
    (action: Parameters<NonNullable<typeof app>['createServerAct'] & object>[0], params?: Record<string, string>) => {
      void app?.createServerAct?.(action, params).then((v) => v && v !== 'leave' && setCv(v)).catch((e: unknown) => say(String((e as Error)?.message || e)));
    },
    [app],
  );
  const openUrl = (which: 'token' | 'buy' | 'console') => void app?.createServerOpenUrl?.(which).catch(() => {});
  const goBack = useCallback(() => {
    // Leaving S3 for the list: the rent flow starts over (its key is dropped); leaving S4: back to the key step.
    if (at === 'host-key') act('cancel');
    if (at === 'host-plan') act('back');
    back();
  }, [at, act, back]);
  const rent = useCallback(() => {
    if (!create || create.step !== 'plan' || create.busy) return;
    setRenting(true);
    act('create');
  }, [create, act]);
  const openCompany = useCallback(() => {
    if (!prov) return;
    void copyText(prov.userData);
    if (prov.url) window.open(prov.url, '_blank', 'noopener');
    say(prov.url ? tr('The setup text is on your clipboard, and {name} opened in your browser.', { name: prov.name }) : tr('The setup text is on your clipboard.'));
  }, [prov, tr]);
  const copySetupText = useCallback(() => {
    if (!prov) return;
    void copyText(prov.userData);
    didCopy('text');
  }, [prov]);
  const line = model?.line || providers.find((p) => p.kind === 'line')?.userData || '';
  const copyLine = useCallback(() => {
    if (!line) return;
    void copyText(line);
    didCopy('line');
  }, [line]);
  const prompt = model?.prompt || '';
  const copyPrompt = useCallback(() => {
    if (!prompt) return;
    void copyText(prompt);
    didCopy('prompt');
  }, [prompt]);
  const joinNow = useCallback(() => {
    const c = code.trim();
    if (!c || !app?.joinServer || joining) return;
    setJoining(true);
    setJoinErr('');
    app
      .joinServer(c)
      .then((r) => {
        if (!r.ok) setJoinErr(r.error || tr('That did not work. Copy the invite link again.'));
      })
      .catch((e: unknown) => setJoinErr(String((e as Error)?.message || e)))
      .finally(() => setJoining(false));
  }, [app, code, joining, tr]);

  const v = model?.view;
  const ended = !!v && ENDED.includes(v.phase);
  const help = ended ? '' : helpPrompt(v);
  const copyHelp = useCallback(() => {
    if (!help) return;
    void copyText(help);
    didCopy('help');
    say(tr('Copied. Paste it into Claude Code, Codex or another coding agent.'));
  }, [help, tr]);
  const startOver = useCallback(() => {
    void Promise.resolve(app?.serverSetupForget?.()).finally(() => {
      setModel(null);
      act('cancel');
      jump('where', true);
    });
  }, [app, act, jump]);
  const connect = useCallback(() => void app?.serverSetupJoin?.(), [app]);

  // A taskdesk://join link pasted anywhere on these screens (not while the progress shows): on to the invite screen.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const pasted = pastedJoin(e.clipboardData?.getData('text'), at === 'progress' ? 'watch' : 'pick');
      if (!pasted) return;
      // Always ours, also in the invite field: the browser's own paste would put the link in a second time after ours.
      e.preventDefault();
      setCode(pasted);
      setJoinErr('');
      if (at !== 'invite') {
        setWhere('existing');
        setOwnChoice('invite');
        jump('invite');
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [at, jump]);

  const [copyingAgent, setCopyingAgent] = useState(false);
  const copyAgentPrompt = useCallback(async () => {
    if (copyingAgent) return;
    setCopyingAgent(true);
    try {
      let m = model;
      if (!m?.active && app?.serverSetupStart) {
        resumed.current = true;
        m = await app.serverSetupStart();
        setModel(m);
      }
      const text = setupAgentPrompt(m ?? { active: false, saved: false }, {
        screen: at,
        where,
        ownChoice,
        host,
        other,
        companyId: who,
      });
      await copyText(text);
      didCopy('agent-top');
    } catch (e: unknown) {
      say(String((e as Error)?.message || e));
    } finally {
      setCopyingAgent(false);
    }
  }, [copyingAgent, model, app, at, where, ownChoice, host, other, who]);

  // ---- the screen
  const backFoot = flow.history.length ? goBack : leave;
  let screen: { mascot?: string; title: string; lede?: React.ReactNode; wide?: boolean; foot: Foot; body: React.ReactNode; keys?: (e: KeyboardEvent) => boolean } | null = null;
  const pickKeys = <T extends string>(e: KeyboardEvent, list: T[], cur: T, set: (x: T) => void) => {
    if (!plain(e) || isTyping(e)) return false;
    const i = list.indexOf(cur);
    const n = /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : e.key === 'ArrowDown' || e.key.toLowerCase() === 'j' ? i + 1 : e.key === 'ArrowUp' || e.key.toLowerCase() === 'k' ? i - 1 : -2;
    if (n === -2 || !list[n]) return false;
    e.preventDefault();
    set(list[n]);
    return true;
  };

  if (at === 'where') {
    // The demo (web/demo.html) before any server: only on the desktop app's own copy of this page (where.html of
    // taskdesk-app://local), which can open it (electron/main.cjs openDemo).
    const demoOn = ctx.app && !ctx.onServer && demoHere(location.protocol);
    const openDemo = () => {
      location.href = DEMO_OPEN_URL;
    };
    const rentOk = !!app?.serverSetupStart || canRent;
    const whereChoices: { id: 'rent' | 'existing'; title: string; icon: React.ReactNode; disabled?: boolean }[] = [
      {
        id: 'rent',
        title: tr('Set up a new server for me'),
        icon: <I.server />,
        disabled: !rentOk,
      },
      {
        id: 'existing',
        title: tr('I already have a server'),
        icon: <I.terminal />,
      },
    ];
    screen = {
      mascot: tr('Hi! First, a home for your agents.'),
      title: tr('Your agents need a computer that never sleeps'),
      lede: tr('Taskdesk runs on a small server that stays on while your computer sleeps, so your agents keep working and you can reach them from your phone.'),
      foot: {
        back: leave,
        primary: {
          label: tr('Continue'),
          onClick: () => go({ where }),
          disabled: where === 'rent' && !rentOk,
        },
      },
      body: (
        <>
          <div className="tour-uses stack" role="radiogroup" aria-label={tr('Where your agents run')}>
            {whereChoices.map((o, i) => (
              <TourChoice
                key={o.id}
                on={where === o.id}
                k={String(i + 1)}
                title={o.title}
                icon={o.icon}
                disabled={o.disabled}
                onPick={() => !o.disabled && setWhere(o.id)}
              />
            ))}
          </div>
          <div className="wz-agent-box">
            <span className="wz-agent-box-text">
              <I.copy />
              <span>
                <b>{tr('Prefer to use your AI agent?')}</b>{' '}
                {tr('Copy the prompt for your AI agent — we stay here until setup starts.')}
              </span>
            </span>
            <Button size="sm" className="wz-agent-btn" busy={copyingAgent} onClick={() => void copyAgentPrompt()}>
              {copied === 'agent-top' ? <I.check /> : <I.copy />}
              {copied === 'agent-top' ? tr('Copied prompt') : tr('Copy prompt')}
            </Button>
          </div>
          <DataFlow />
          {cloudOn && (
            <Button variant="ghost" size="sm" className="tw-local" onClick={openCloud} tip={tr('Taskdesk runs the server for you: sign in to Taskdesk Cloud (C)')}>
              {tr('Taskdesk Cloud (hosted)')}
            </Button>
          )}
          {ctx.canLocal && (
            <Button variant="ghost" size="sm" className="tw-local" onClick={() => setWarn(true)} tip={tr('Agents run only while this computer is on (H)')}>
              {tr('Only on this computer (not recommended)')}
            </Button>
          )}
          {demoOn && (
            <Button variant="ghost" size="sm" className="tw-local" onClick={openDemo} tip={tr('Try Taskdesk with sample chats first. Nothing leaves this computer (D)')}>
              {tr('Try the demo')}
            </Button>
          )}
        </>
      ),
      keys: (e) => {
        if (pickKeys(e, ['rent', 'existing'], where, setWhere)) return true;
        if (!plain(e) || isTyping(e)) return false;
        if (e.key === '3') {
          e.preventDefault();
          void copyAgentPrompt();
          return true;
        }
        const k = e.key.toLowerCase();
        if (cloudOn && k === 'c') {
          e.preventDefault();
          openCloud();
          return true;
        }
        if (ctx.canLocal && k === 'h') {
          e.preventDefault();
          setWarn(true);
          return true;
        }
        if (demoOn && tryKey(e)) {
          e.preventDefault();
          openDemo();
          return true;
        }
        return false;
      },
    };
  } else if (at === 'own-server') {
    const ownChoices: { id: 'install' | 'invite'; title: string; about: string; icon: React.ReactNode; badge?: string }[] = [
      {
        id: 'install',
        title: tr('Taskdesk is not on the server yet'),
        about: tr('Install Taskdesk on an Ubuntu server you already rent. You run one command and Taskdesk does the rest.'),
        icon: <I.terminal />,
        badge: tr('Default'),
      },
      {
        id: 'invite',
        title: tr('Taskdesk is already installed on my server'),
        about: tr('You set it up before and have an invite link from it.'),
        icon: <I.globe />,
      },
    ];
    screen = {
      mascot: tr('Quick check — then we will connect it.'),
      title: tr('Is Taskdesk already on your server?'),
      lede: tr('Choose whether you need to install Taskdesk on this server or connect to an existing installation.'),
      foot: {
        back: backFoot,
        primary: {
          label: tr('Continue'),
          onClick: () => go({ ownServer: ownChoice }),
        },
      },
      body: (
        <div className="tour-uses stack" role="radiogroup" aria-label={tr('Taskdesk on your server')}>
          {ownChoices.map((o, i) => (
            <TourChoice
              key={o.id}
              on={ownChoice === o.id}
              k={String(i + 1)}
              title={o.title}
              icon={o.icon}
              badge={o.badge ? <span className="wz-rec-badge">{o.badge}</span> : undefined}
              onPick={() => setOwnChoice(o.id)}
            >
              {o.about}
            </TourChoice>
          ))}
        </div>
      ),
      keys: (e) => pickKeys(e, ['install', 'invite'], ownChoice, setOwnChoice),
    };
  } else if (at === 'host') {
    const list = [...(canRent ? HOSTS_SHOWN.map((h) => h.id) : []), 'other'];
    const pick = list.includes(host) ? host : list[0];
    screen = {
      mascot: tr('Any of these works. The first one fits you best.'),
      title: tr('Which hosting company should run your server?'),
      lede: tr('You rent the server there and pay them directly. Taskdesk does the setup.'),
      foot: {
        back: backFoot,
        primary: {
          label: tr('Continue'),
          onClick: () => {
            if (pick !== 'other') startRent(pick);
            go({ host: pick });
          },
        },
      },
      body: (
        <div className="tour-uses stack wz-hosts" role="radiogroup" aria-label={tr('Hosting company')}>
          {canRent &&
            HOSTS_SHOWN.map((h, i) => (
              <TourChoice key={h.id} on={pick === h.id} k={String(i + 1)} title={h.name} icon={<ProviderLogo id={h.id} />} badge={h.id === REC_HOST ? <span className="wz-rec-badge">{tr('Recommended')}</span> : undefined} className="tw-prov-item" onPick={() => setHost(h.id)}>
                {h.id === 'hetzner' && !inEurope(TZ) ? tr('Lowest price in Europe, but much more expensive outside Europe.') : tr(h.note)}
              </TourChoice>
            ))}
          <TourChoice on={pick === 'other'} k={String(list.length)} title={tr('Another hosting company')} icon={<ProviderLogo id="other" />} className="tw-prov-item" onPick={() => setHost('other')}>
            {tr('AWS, Hostinger, OVHcloud and more, or let a coding agent do it.')}
          </TourChoice>
        </div>
      ),
      keys: (e) => pickKeys(e, list, pick, setHost),
    };
  } else if (at === 'host-key') {
    const fromSteps = flow.history[flow.history.length - 1] === 'manual';
    const busy = !!create?.busy || sentKey;
    screen = {
      mascot: tr('This is the only fiddly part, promise.'),
      title: tr('Connect your {company} account', { company: companyName }),
      lede: tr('Taskdesk rents the server in your {company} account. For that it needs an API key: a password that only lets Taskdesk manage servers there.', { company: companyName }),
      foot: { back: backFoot, primary: { label: busy ? tr('Checking the key…') : tr('Continue'), onClick: sendKey, disabled: !key.trim() || busy, busy } },
      body: (
        <>
          <ol className="tw-steps">
            <li>
              {tr('Open {company} and sign in, or create a free account.', { company: companyName })}{' '}
              <Button variant="ghost" size="sm" className="wz-inline" onClick={() => openUrl('token')} tip={tr('Open {company} in your browser (O)', { company: companyName })}>
                {tr('Open {company}', { company: companyName })}
              </Button>
            </li>
            {(KEY_STEPS[who ?? ''] ?? ['Make an API key with permission to create servers, and copy it.']).map((s) => (
              <li key={s}>{tr(s)}</li>
            ))}
            <li>{tr('Paste it here:')}</li>
          </ol>
          <form
            className="tour-field wz-key"
            onSubmit={(e) => {
              e.preventDefault();
              sendKey();
            }}
          >
            <Label htmlFor="wz-key">{tr('API key')}</Label>
            <Input id="wz-key" type="password" autoFocus value={key} onChange={(e) => setKey(e.target.value)} placeholder={create?.tokenMasked || ''} spellCheck={false} autoComplete="off" disabled={busy} />
          </form>
          {create?.error && <p className="tm-note err" role="alert">{serverText(create.error)}</p>}
          {busy && create?.busy && <p className="tour-note" role="status">{serverText(create.busy)}</p>}
          <p className="tour-note">{tr('The key stays on this computer and is deleted once your server runs.')}</p>
          {!fromSteps && who !== 'hostinger' && (
            <Button variant="ghost" size="sm" className="tw-local" onClick={() => go({ byHand: true })} tip={tr('Create it in {company}’s website yourself and paste a setup text (D)', { company: companyName })}>
              {tr('Create the server by hand instead')}
            </Button>
          )}
        </>
      ),
      keys: (e) => {
        if (!plain(e) || isTyping(e)) return false;
        const k = e.key.toLowerCase();
        if (k === 'o') return (e.preventDefault(), openUrl('token'), true);
        if (k === 'd' && !fromSteps && who !== 'hostinger') return (e.preventDefault(), go({ byHand: true }), true);
        return false;
      },
    };
  } else if (at === 'host-plan') {
    const setupKind = create?.kind === 'setup';
    const tiers = create?.tiers ?? [];
    const price = create?.price || '';
    const label = setupKind ? tr('Set up this VPS') : price ? tr('Rent server for {price}/month', { price }) : tr('Rent server');
    const ready = create?.step === 'plan' && (setupKind ? !!create.vpsId : !!create.size || !!price);
    screen = {
      mascot: setupKind ? tr('Pick the VPS, I do the rest.') : tr('The recommended size is plenty to start.'),
      title: tr('Choose your server'),
      lede: setupKind ? tr('Taskdesk sets up one VPS you bought at {company}. Only a VPS that is not set up yet shows here.', { company: companyName }) : tr('The recommended size fits one person with several agents at once.'),
      foot: { back: backFoot, primary: { label, onClick: rent, disabled: !ready || !!create?.busy || renting, busy: renting } },
      body: !create || create.step !== 'plan' ? (
        <Skeleton shape="block" />
      ) : (
        <>
          {!setupKind && !!create.regions?.length && (
            <div className="tour-field">
              <Label>{tr('Location')}</Label>
              <Select value={create.region ?? ''} options={create.regions.map((r) => ({ value: r.id, label: r.label }))} onChange={(id) => act('region', { id })} ariaLabel={tr('Location')} />
            </div>
          )}
          {!setupKind && (
            <div className="tour-uses stack" role="radiogroup" aria-label={tr('Size')}>
              {tiers.map((t, i) => {
                const name = TIER[t.id];
                return (
                  <TourChoice key={t.id} on={create.tier === t.id} disabled={!t.available} k={String(i + 1)} title={name ? `${tr(name.name)} · ${tr(name.spec)}` : t.label} onPick={() => t.available && act('tier', { id: t.id })}>
                    {t.available ? `${t.price ? tr('{price} a month.', { price: t.price }) : ''} ${name ? tr(name.about) : t.note}`.trim() : tr('Not offered in this location. Pick another location.')}
                  </TourChoice>
                );
              })}
            </div>
          )}
          {setupKind && (
            <>
              {create.vps?.length ? (
                <div className="tour-uses stack" role="radiogroup" aria-label={tr('VPS')}>
                  {create.vps.map((x, i) => (
                    <TourChoice key={x.id} on={create.vpsId === x.id} k={String(i + 1)} title={x.hostname || x.plan} onPick={() => act('vps', { id: x.id })}>
                      {[x.plan, x.spec, x.ip].filter(Boolean).join(' · ')}
                    </TourChoice>
                  ))}
                </div>
              ) : (
                <p className="tour-note">{tr('No VPS waits for its setup at {company}.', { company: companyName })}</p>
              )}
              <div className="tw-row">
                <Button size="sm" onClick={() => act('reload')}>
                  {tr('Look again')}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => openUrl('buy')}>
                  {tr('Buy a VPS at {company}', { company: companyName })}
                </Button>
              </div>
            </>
          )}
          {create.sshKey && (
            <label className="wz-switch">
              <Switch checked={!!create.useKey} onCheckedChange={(on) => act('key', { on: on ? '1' : '0' })} />
              <span>{tr('Also let me sign in to it with my SSH key ({file})', { file: create.sshKey.file })}</span>
            </label>
          )}
          {create.pending && (
            <div className="tw-box bad">
              <b>{tr('A server creation at {company} did not finish', { company: create.pending.providerName })}</b>
              <span>{tr('It may have made a server. Taskdesk looks for that server before it makes a new one.')}</span>
              <div className="tw-row">
                <Button size="sm" onClick={() => openUrl('console')}>
                  {tr('Open {company}', { company: create.pending.providerName })}
                </Button>
                {create.confirmForget ? (
                  <>
                    <Button size="sm" variant="danger" onClick={() => act('forget', { sure: '1' })}>
                      {tr('Yes, forget it')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => act('unforget')}>
                      {tr('Keep it')}
                    </Button>
                  </>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => act('forget')}>
                    {tr('Forget it')}
                  </Button>
                )}
              </div>
            </div>
          )}
          {create.error && <p className="tm-note err" role="alert">{serverText(create.error)}</p>}
          {!setupKind && price && <p className="tour-note">{tr('{company} bills you {price} a month until you delete the server.', { company: companyName, price })}</p>}
        </>
      ),
      keys: (e) => (create?.step === 'plan' && !setupKind ? pickKeys(e, tiers.filter((t) => t.available).map((t) => t.id), create.tier ?? '', (id) => act('tier', { id })) : false),
    };
  } else if (at === 'host-other') {
    const list = [...others.map((p) => p.id), 'agent'];
    const pick = list.includes(other) ? other : list[0];
    screen = {
      mascot: tr('Plenty of choice out there.'),
      title: tr('Which hosting company?'),
      lede: tr('You create the server there yourself, with a short setup text from Taskdesk. Or a coding agent does it for you.'),
      wide: true,
      foot: { back: backFoot, primary: { label: tr('Continue'), onClick: () => go({ other: pick }), disabled: !others.length && pick !== 'agent' } },
      body: (
        <>
          {!others.length && (startErr ? <p className="tm-note err">{startErr}</p> : <Skeleton shape="block" />)}
          <div className="tour-uses wz-grid" role="radiogroup" aria-label={tr('Hosting company')}>
            {others.map((p, i) => (
              <TourChoice key={p.id} on={pick === p.id} k={i < 9 ? String(i + 1) : undefined} title={p.id === 'other' ? tr('Any other hosting company') : p.name} icon={<ProviderLogo id={p.id} />} className="tw-prov-item" onPick={() => setOther(p.id)}>
                {p.id === 'other' ? tr('Any server with Ubuntu 24.04.') : p.where}
              </TourChoice>
            ))}
          </div>
          <TourChoice on={pick === 'agent'} k="A" title={tr('Let my coding agent do it')} icon={<I.terminal />} className="tw-prov-item wz-agent" onPick={() => setOther('agent')}>
            {tr('Claude Code, Codex or another coding agent creates the server for you.')}
          </TourChoice>
        </>
      ),
      keys: (e) => {
        if (plain(e) && !isTyping(e) && e.key.toLowerCase() === 'a') return (e.preventDefault(), setOther('agent'), true);
        return pickKeys(e, list, pick, setOther);
      },
    };
  } else if (at === 'manual') {
    const p: SetupProvider | undefined = prov;
    const kind = p?.kind ?? 'cloud';
    const steps: React.ReactNode[] = [];
    if (p) {
      steps.push(
        <>
          {p.url ? tr('Open {company}, sign up or sign in, and start a new server.', { company: companyName }) : tr('Start a new server at {company}.', { company: companyName })}{' '}
          {p.url && (
            <Button variant="ghost" size="sm" className="wz-inline" onClick={openCompany} tip={tr('Copy the setup text and open {company} (O)', { company: companyName })}>
              {tr('Open {company}', { company: companyName })}
            </Button>
          )}
        </>,
      );
      steps.push(p.prefilled ? tr('The page has Ubuntu 24.04 and {plan} picked already. Choose a location near you.', { plan: p.plan ?? '' }) : tr('Pick Ubuntu 24.04 with 4 CPUs and 8 GB memory{plan}, and a location near you.', { plan: p.plan ? ` (${p.plan})` : '' }));
      const copyBtn = (
        <Button variant="ghost" size="sm" className="wz-inline" onClick={copySetupText} tip={tr('Copy the setup text (C)')}>
          {copied === 'text' ? tr('Copied') : tr('Copy setup text')}
        </Button>
      );
      if (kind === 'line') {
        steps.push(tr('Create the server with a password, or your SSH key if you have one.'));
        steps.push(
          <>
            {tr('Once it runs, open its browser console (the terminal on the website) and paste the setup text there.')} {copyBtn}
          </>,
        );
      } else {
        steps.push(
          <>
            {p.id === 'other' ? tr('Paste the setup text into the field called “user data”, “cloud-init” or “startup script”.') : tr('In “{field}”, paste the setup text.', { field: p.field ?? '' })} {copyBtn}
          </>,
        );
        steps.push(tr('Create the server. You don’t need to sign in to it.'));
      }
      if (p.fw || p.id === 'other') steps.push(tr('Its firewall must let in {ports}. If they are closed, the next screen shows where to open them.', { ports: PORTS }));
    }
    const viaKey = (KEY_SETUP as readonly string[]).includes(who ?? '') && canRent && flow.history[flow.history.length - 1] !== 'host-key';
    screen = {
      mascot: tr('Take your time, I’ll wait here.'),
      title: tr('Create your server at {company}', { company: companyName }),
      lede: kind === 'line' ? tr('You create the server in your {company} account, then paste a short setup text into its console. It installs Taskdesk on its own.', { company: companyName }) : tr('You create the server in your {company} account. A short setup text makes it install Taskdesk on its own.', { company: companyName }),
      foot: { back: backFoot, primary: { label: tr('I created the server'), onClick: () => go({ useKey: false }), disabled: !p } },
      body: !p ? (
        startErr ? <p className="tm-note err">{startErr}</p> : <Skeleton shape="block" />
      ) : (
        <>
          <ol className="tw-steps">
            {steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
          <TourMore summary={tr('Show the setup text')} open={showText} onOpenChange={setShowText}>
            <pre className="ti-log wz-code">{p.userData}</pre>
          </TourMore>
          <p className="tour-note">{tr('This screen moves on by itself once your server starts the install.')}</p>
          {viaKey && (
            <p className="tour-note">
              {tr('Bought a VPS there already?')}{' '}
              <Button
                variant="ghost"
                size="sm"
                className="wz-inline"
                onClick={() => {
                  startRent('hostinger');
                  go({ useKey: true });
                }}
              >
                {tr('Let Taskdesk set it up with an API key')}
              </Button>
            </p>
          )}
        </>
      ),
      keys: (e) => {
        if (!plain(e) || isTyping(e)) return false;
        const k = e.key.toLowerCase();
        if (k === 'o' && p?.url) return (e.preventDefault(), openCompany(), true);
        if (k === 'c') return (e.preventDefault(), copySetupText(), true);
        return false;
      },
    };
  } else if (at === 'command') {
    screen = {
      mascot: tr('One line, and the server does the rest.'),
      title: tr('Run one command on your server'),
      lede: tr('Sign in to your server (SSH, or the browser console of your hosting company) and run this as root. It installs Taskdesk; you watch the progress here.'),
      foot: { back: backFoot, primary: { label: tr('I ran the command'), onClick: () => go(), disabled: !line } },
      body: (
        <>
          {line ? (
            <div className="tw-paste">
              <div className="tw-paste-head">
                <span className="wz-paste-title">
                  <b>{tr('The command')}</b>
                  <InfoTip label={tr('Server requirements')}>
                    {tr('Your server needs Ubuntu 24.04, 4 CPUs and 8 GB memory, and should be used only for Taskdesk. The command works once, for this setup.')}
                  </InfoTip>
                </span>
                <Button size="sm" onClick={copyLine} tip={tr('Copy the command (C)')}>
                  {copied === 'line' ? tr('Copied') : tr('Copy command')}
                </Button>
              </div>
              <pre className="tw-paste-code wz-line">{line}</pre>
            </div>
          ) : startErr ? (
            <p className="tm-note err">{startErr}</p>
          ) : (
            <Skeleton shape="block" />
          )}
        </>
      ),
      keys: (e) => (plain(e) && !isTyping(e) && e.key.toLowerCase() === 'c' ? (e.preventDefault(), copyLine(), true) : false),
    };
  } else if (at === 'agent') {
    screen = {
      mascot: tr('Your coding agent can handle this.'),
      title: tr('Let your coding agent set it up'),
      lede: tr('Paste this into Claude Code, Codex or another coding agent. It creates a server or uses one you have, and installs Taskdesk on it.'),
      foot: { back: backFoot, primary: { label: tr('I started my agent'), onClick: () => go(), disabled: !prompt } },
      body: prompt ? (
        <div className="tw-paste">
          <div className="tw-paste-head">
            <b>{tr('The prompt')}</b>
            <Button size="sm" onClick={copyPrompt} tip={tr('Copy the prompt (C)')}>
              {copied === 'prompt' ? tr('Copied') : tr('Copy')}
            </Button>
          </div>
          <pre className="tw-paste-code">{prompt}</pre>
        </div>
      ) : startErr ? (
        <p className="tm-note err">{startErr}</p>
      ) : (
        <Skeleton shape="block" />
      ),
      keys: (e) => (plain(e) && !isTyping(e) && e.key.toLowerCase() === 'c' ? (e.preventDefault(), copyPrompt(), true) : false),
    };
  } else if (at === 'progress') {
    const rented = create && (create.creating || create.step === 'creating' || ((create.step === 'done' || create.step === 'failed') && !v));
    const createFailed = !!create && !create.creating && (create.step === 'failed' || (create.step === 'plan' && !!create.error)) && !model?.made;
    const made = model?.made;
    const failed = v?.phase === 'failed' || createFailed;
    const canConnect = !!v?.join && !model?.joining;
    const waitingSignal = (!v || v.phase === 'waiting') && !rented && !createFailed && !ended;
    const title = createFailed ? tr('Something stopped the setup') : v?.phase === 'failed' ? tr('Something stopped the setup') : v?.phase === 'ready' || canConnect ? tr('Your server is ready') : ended && v ? serverText(v.title) : tr('Setting up your server');
    const steps = v?.steps ?? [];
    const copyAgain = prov && !made && !rented;
    screen = {
      mascot: failed ? tr('Hmm, something got stuck. Let’s look.') : canConnect ? tr('Your server is ready!') : waitingSignal ? tr('Listening for your server…') : tr('Grab a coffee, I’ll keep an eye on it.'),
      title,
      lede: createFailed ? undefined : ended && v ? serverText(v.body) : failed ? tr('Below is where it stopped and what helps.') : canConnect ? tr('Connect to it: the desktop app asks once, then opens your server.') : waitingSignal ? tr('This screen updates automatically once your server starts the install.') : tr('This takes a few minutes. You can leave this window open and do something else.'),
      foot: {
        back: flow.history.length ? goBack : leave,
        skip: failed || ended ? { label: tr('Start over'), onClick: startOver, tip: tr('Forget this setup on this computer. A server you rented keeps running at the hosting company.') } : undefined,
        primary: { label: model?.joining ? tr('Connecting…') : tr('Connect to my server'), onClick: connect, disabled: !canConnect, busy: !!model?.joining },
      },
      body: (
        <>
          {waitingSignal && (
            <div className="wz-wait-banner" role="status" aria-live="polite">
              <span className="wz-wait-mark">
                <StatusMark state="working" size={20} />
              </span>
              <span className="wz-wait-text">
                <b>{tr('Waiting for the first signal from your server…')}</b>
                <span>{tr('The install has not started yet. Once your server checks in, progress appears below.')}</span>
              </span>
            </div>
          )}
          {(rented || made || createFailed || steps.length > 0) && (
            <ul className="tour-checks tw-watch">
              {(rented || made || createFailed) && (
                <li className={`tour-check tw-${createFailed ? 'failed' : made || create?.step === 'done' ? 'done' : 'running'}`}>
                  <span className="tour-check-mark">{createFailed ? <StatusMark state="error" size={20} /> : made || create?.step === 'done' ? <StatusMark state="ok" size={20} /> : <StatusMark state="working" size={20} />}</span>
                  <span className="tour-check-text">
                    <b>{made || create?.step === 'done' ? tr('Server rented at {company}', { company: made?.providerName || create?.providerName || companyName }) : tr('Renting the server at {company}', { company: create?.providerName || companyName })}</b>
                    {!made && create?.busy && <span>{serverText(create.busy)}</span>}
                    {made && <span>{[made.name, made.ip, made.price && tr('{price} a month', { price: made.price })].filter(Boolean).join(' · ')}</span>}
                  </span>
                </li>
              )}
              {steps.map((s) => (
                <li key={s.id} className={`tour-check tw-${s.status}`}>
                  <span className="tour-check-mark">{s.status === 'running' ? <StatusMark state="working" size={20} /> : <StatusMark state={s.status === 'done' ? 'ok' : s.status === 'failed' ? 'error' : 'todo'} size={20} />}</span>
                  <span className="tour-check-text">
                    <b>{serverText(s.label)}</b>
                    {s.id === 'start' && v?.server.ip ? <span>{[v.server.ip, v.server.provider !== 'other' ? v.server.providerName : ''].filter(Boolean).join(' · ')}</span> : s.text && s.status !== 'pending' && <span>{serverText(s.text)}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {createFailed && create?.error && (
            <div className="tw-box bad">
              <span className="tw-box-err">{serverText(create.error)}</span>
              {create.step === 'plan' && (
                <Button size="sm" onClick={() => jump('host-plan', true)}>
                  {tr('Try again')}
                </Button>
              )}
            </div>
          )}
          {v?.error && !v.fix && v.phase !== 'failed' && !ended && (
            <div className="tw-box bad">
              <span className="tw-box-err">{serverText(v.error)}</span>
              <HelpButton on={copied === 'help'} onClick={copyHelp} />
            </div>
          )}
          {v && (v.checks.due || v.checks.tcp) && !ended && (
            <div className={`tw-box ${v.fix ? 'bad' : ''}`}>
              <b>{tr('Reachable from the internet')}</b>
              <span className="tw-ports">
                <span className={`tw-port ${v.checks.tcp ?? ''}`}>443/tcp</span>{/* i18n-ignore */}
                <span className={`tw-port ${v.checks.udp ?? ''}`}>3478/udp</span>{/* i18n-ignore */}
              </span>
              {v.fix && <span>{tr('Open {ports} in the firewall at {name}. The setup goes on by itself after that. {text}', { ports: v.fix.ports, name: v.fix.name, text: serverText(v.fix.text) })}</span>}
              {v.fix && !(v.phase === 'failed' && v.log.length > 0) && <HelpButton on={copied === 'help'} onClick={copyHelp} />}
            </div>
          )}
          {v?.phase === 'failed' && v.log.length > 0 && (
            <div className="tw-box bad">
              <b>{tr('What the server logged')}</b>
              <pre className="ti-log">{v.log.join('\n')}</pre>
              <HelpButton on={copied === 'help'} onClick={copyHelp} />
            </div>
          )}
          {!ended && v?.phase !== 'failed' && (v?.log.length || copyAgain) ? (
            <p className="tour-note wz-links">
              {!!v?.log.length && (
                <Button variant="ghost" size="sm" className="wz-inline" onClick={() => setShowLog((x) => !x)} tip={tr('Show the server’s log (L)')}>
                  {showLog ? tr('Hide the server’s log') : tr('Show the server’s log')}
                </Button>
              )}
              {copyAgain && (
                <Button variant="ghost" size="sm" className="wz-inline" onClick={() => setShowText((x) => !x)} tip={tr('Show the setup text again (U)')}>
                  {showText ? tr('Hide the setup text') : tr('Show the setup text again')}
                </Button>
              )}
            </p>
          ) : null}
          {showText && copyAgain && prov && (
            <div className="tw-box">
              <pre className="ti-log">{prov.userData}</pre>
              <Button size="sm" onClick={copySetupText}>
                {copied === 'text' ? tr('Copied') : tr('Copy setup text')}
              </Button>
            </div>
          )}
          {showLog && v && v.log.length > 0 && v.phase !== 'failed' && <pre className="ti-log">{v.log.join('\n')}</pre>}
          {!canConnect && !model?.joining && v?.phase !== 'ready' && (
            <div className="wz-agent-box">
              <span className="wz-agent-box-text">
                <I.copy />
                <span>
                  <b>{tr('Not working?')}</b>{' '}
                  {tr('Give this prompt to your AI agent to help troubleshoot and finish setup.')}
                </span>
              </span>
              <Button
                size="sm"
                className="wz-agent-btn"
                busy={copyingAgent}
                onClick={() => {
                  if (copyingAgent) return;
                  setCopyingAgent(true);
                  void (async () => {
                    try {
                      let m = model;
                      if (!m?.active && app?.serverSetupStart) {
                        resumed.current = true;
                        m = await app.serverSetupStart();
                        setModel(m);
                      }
                      await copyText(troubleshootProgressPrompt(m, m?.view ?? v, create));
                      didCopy('troubleshoot');
                    } catch (e: unknown) {
                      say(String((e as Error)?.message || e));
                    } finally {
                      setCopyingAgent(false);
                    }
                  })();
                }}
              >
                {copied === 'troubleshoot' ? <I.check /> : <I.copy />}
                {copied === 'troubleshoot' ? tr('Copied prompt') : tr('Copy prompt')}
              </Button>
            </div>
          )}
          {model?.joining && <p className="tour-note"><Shimmer>{tr('Connecting… The desktop app asks once, then opens your server.')}</Shimmer></p>}
        </>
      ),
      keys: (e) => {
        if (!plain(e) || isTyping(e)) return false;
        const k = e.key.toLowerCase();
        if (k === 'a' && help) return (e.preventDefault(), copyHelp(), true);
        if (k === 'l' && v?.log.length) return (e.preventDefault(), setShowLog((x) => !x), true);
        if (k === 'u' && copyAgain) return (e.preventDefault(), setShowText((x) => !x), true);
        return false;
      },
    };
  } else if (at === 'invite') {
    screen = {
      mascot: tr('Welcome back!'),
      title: tr('Connect to your server'),
      lede: tr('Paste the invite link from your server.'),
      foot: { back: backFoot, primary: { label: joining ? tr('Connecting…') : tr('Connect'), onClick: joinNow, disabled: !code.trim() || joining || !app?.joinServer, busy: joining } },
      body: (
        <form
          className="tour-join"
          onSubmit={(e) => {
            e.preventDefault();
            joinNow();
          }}
        >
          <div className="tour-field">
            <Label htmlFor="wz-invite">{tr('Invite link')}</Label>
            <Input
              id="wz-invite"
              autoFocus
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                setJoinErr('');
              }}
              placeholder="taskdesk://join?…"
              spellCheck={false}
              autoComplete="off"
              disabled={joining}
            />
          </div>
          {joinErr && <p className="tm-note err">{joinErr}</p>}
          <p className="tour-note">{tn('Where to find it: on a computer that already uses this server, open Settings › Environments › Taskdesk network › Add a computer. Or ask the person who set it up. On the server itself, {cmd} makes a new one.', { cmd: <code>sudo taskdesk-join</code> })}</p>
        </form>
      ),
    };
  }

  // The keys: the screen's own first, then the footer's (↵, ←, S). The warning dialog has its own.
  const keysRef = useRef<{ screen: typeof screen; warn: boolean }>({ screen, warn });
  keysRef.current = { screen, warn };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { screen: s, warn: w } = keysRef.current;
      if (!s) return;
      e.stopPropagation();
      if (w) {
        // The warning's default is the server: ↵ and esc both. "Use this computer anyway" needs a deliberate click.
        if ((e.key === 'Enter' && !(document.activeElement as HTMLElement | null)?.dataset?.anyway) || e.key === 'Escape') {
          e.preventDefault();
          setWarn(false);
        }
        return;
      }
      if (e.key === 'Escape' && isTyping(e)) {
        e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur();
        return;
      }
      if (s.keys?.(e)) return;
      footKey(e, s.foot);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [setWarn]);

  const showTopAgent = at !== 'where' && at !== 'progress' && at !== 'agent';
  const topAgentAction = useMemo(
    () =>
      showTopAgent ? (
        <Button
          size="sm"
          className="wz-agent-btn"
          busy={copyingAgent}
          onClick={() => void copyAgentPrompt()}
          tip={tr('Copy a tailored prompt for Claude Code, Codex, or another AI agent to finish the rest of the setup for you')}
        >
          {copied === 'agent-top' ? <I.check /> : <I.copy />}
          {copied === 'agent-top' ? tr('Copied prompt') : tr('Copy AI setup prompt')}
        </Button>
      ) : null,
    [showTopAgent, copyingAgent, copyAgentPrompt, copied, tr],
  );

  if (!screen) {
    return (
      <WizardScreen
        id={at}
        title={tr('Setup step unavailable')}
        lede={tr('Return to the start of server setup to continue.')}
        foot={{ primary: { label: tr('Start over'), onClick: startOver } }}
      />
    );
  }
  return (
    <>
      <WizardScreen id={at} mascot={screen.mascot} title={screen.title} lede={screen.lede} wide={screen.wide} topAction={topAgentAction} foot={screen.foot}>
        {screen.body}
        {flash && (
          <p className="tour-note tw-flash" role="status">
            {flash}
          </p>
        )}
      </WizardScreen>
      {warn && ctx.canLocal && (
        <Dialog onClose={() => setWarn(false)} className="tw-warn" aria-label={tr('Only on this computer?')}>
          <h2>{tr('Only on this computer?')}</h2>
          <ul className="tw-warn-list">
            <li>{tr('Agents stop when this computer sleeps, its lid closes or it loses Wi-Fi.')}</li>
            <li>{tr('No phone app: you cannot answer your agents on the go.')}</li>
            <li>{tr('Agents use this computer’s memory and battery.')}</li>
            <li>{tr('No team, and no scheduled Bots while it is off.')}</li>
          </ul>
          <p className="dialog-lede">{tr('Your setup is not lost when you move later: once you connect to a server, Import from your computer brings its connectors, keys, memory and rules over.')}</p>
          <div className="dialog-bar">
            <Button
              data-anyway="1"
              onClick={() => {
                setWarn(false);
                onLocal();
              }}
            >
              {tr('Use this computer anyway')}
            </Button>
            <Button variant="primary" kbd="↵" autoFocus onClick={() => setWarn(false)}>
              {tr('Set up a server instead')}
            </Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

/** "Copy the problem for my coding agent" next to a problem on the progress screen (A). */
function HelpButton({ on, onClick }: { on: boolean; onClick: () => void }) {
  const tr = useT();
  return (
    <Button size="sm" onClick={onClick} tip={tr('Copy the problem as a prompt for Claude Code, Codex or another coding agent (A)')}>
      {on ? tr('Copied') : tr('Copy the problem for my coding agent')}
    </Button>
  );
}
