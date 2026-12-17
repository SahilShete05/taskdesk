// The welcome tour: the setup wizard of web/setupflow.ts in one shell (web/SetupShell.tsx: phase bar, the same footer on
// every screen). In the desktop app before it has a server the server phase comes first (web/ServerWizard.tsx: rent a
// server, the steps at another hosting company, one command for a server the person has, a coding agent's prompt, an
// invite link; behind a warning only this computer). Nothing is installed up front: the AI account step installs Claude
// Code when Claude is picked, the GitHub step the GitHub CLI. Then for everyone, on a server
// too (where the server phase shows ticked): the name and use, the AI account, the extras (GitHub for code, bringing
// sessions and this computer's setup along, computer use and its macOS permissions), then the launch screen (`Ready`):
// the setup chat starts with an animation, an agent sets up the rest with the person, its checklist on the right
// (SetupRail). First of all, before the name, the practice: the real app in demo mode with a coach card
// (web/Practice.tsx, web/PracticeCoach.tsx), each key once until Needs you is empty. From ⌘K › Welcome tour: the practice, optional computer permissions, the
// launch screen.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from './ui/parts.tsx';
import { Kbd, Shimmer, StatusMark } from './ui.tsx';
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import { api, type OnboardingState, type SetupInfo } from './api.ts';
import { I } from './icons.tsx';
import { isMultiplayer } from './team.ts';
import { ConnectModel, type ModelFoot } from './TourModel.tsx';
import { AllowMac, canAllowMac } from './AllowMac.tsx';
import { forgetFlow, keepFlow, savedFlow } from './tourresume.ts';
import { ImportComputer, type ImportControls } from './ImportComputer.tsx';
import { ImportSessions } from './ImportSessions.tsx';
import { tourButton } from './importcomputer.ts';
import { rowsOf } from './sessionpick.ts';
import { isTyping } from './typing.ts';
import { TourChoice } from './TourChoice.tsx';
import { ConnectGithub } from './TourGithub.tsx';
import { Practice } from './Practice.tsx';
import { nameGuess } from './tourname.ts';
import { t, useT, useTN } from './i18n.ts';
import { SetupFrame, WizardScreen, footKey, type Foot } from './SetupShell.tsx';
import { ServerWizard } from './ServerWizard.tsx';
import { setupApp } from './setupapp.ts';
import { isServerMode } from './mode.ts';
import { END, menuTourContext, back as flowBack, begin, forward, isScreen, isShown, jump as flowJump, phaseStates, screenDef, type Answers, type Ctx, type Flow, type ScreenId } from './setupflow.ts';

const inElectron = navigator.userAgent.includes('Electron');
const onMac = /Mac/.test(navigator.platform || navigator.userAgent);
/** The answers of "Let agents use apps on this computer?": yes first, recommended and preselected. */
const COMPUTER: { on: boolean; key: string; title: string; about: string; rec?: boolean }[] = [
  // i18n-ignore (English keys, translated where they show)
  { on: true, key: '1', rec: true, title: 'Yes, let agents use apps', about: 'Agents can also finish work in desktop apps, not only on websites. They click and type in the background with Cua Driver, so you keep your mouse and keyboard. The next screen turns on the two macOS permissions it needs.' },
  // i18n-ignore (English keys, translated where they show)
  { on: false, key: '2', title: 'Not now', about: 'Agents use their own browser and tools. You can turn it on any time in Settings › Your computer.' },
];
/** The yes where no permissions screen follows (the desktop app on a server): the setup chat installs Cua Driver. */
// i18n-ignore (English key, translated where it shows)
const COMPUTER_YES_LATER = 'Agents can also finish work in desktop apps, not only on websites. They click and type in the background with Cua Driver, so you keep your mouse and keyboard. If needed, the setup chat helps you install Cua Driver and grant permissions.';
/** What the setup chat goes through after the tour (the launch screen's chips). */
// i18n-ignore (English keys, translated where they show)
const SETUP_TOPICS = ['GitHub', 'Your apps', 'Where agents run', 'Phone app', 'Your preferences'];
/** How the person uses Taskdesk: everyday work, code, or both (keys 1 and 2). */
const USES: { id: 'everyday' | 'dev'; key: string; title: string; about: string }[] = [
  // i18n-ignore (English keys, translated where they show)
  { id: 'everyday', key: '1', title: 'Everyday work', about: 'Email, documents, research, websites.' },
  // i18n-ignore (English keys, translated where they show)
  { id: 'dev', key: '2', title: 'Also for code', about: 'Agents work in your GitHub repositories. Turns on the developer view; Settings › App can change it.' },
];
/** The steps of the server's tour (server/onboarding.ts) each screen answers; 'hello' answers 'use' too. */
const STEP_OF: Partial<Record<ScreenId, string[]>> = { hello: ['hello', 'use'], model: ['model'], github: ['github'], computer: ['computer'], access: ['access'], intro: ['intro'] };
/** The macOS desktop app: the tour's "About you" step adds the login item (start at login), and macOS shows a notice. */
const desktop = () => (window as Window & { taskdeskApp?: { startAtLogin?: () => Promise<boolean> } }).taskdeskApp;
/** What comes after the tour: the setup task (first start), a new task, or the app as it is. */
export type TourEnd = 'agent' | 'task' | 'none';
const store = typeof localStorage === 'undefined' ? null : localStorage;

export function Onboarding({
  onFinish,
  firstRun = false,
}: {
  /** `task`: the setup task an outside agent already started when it finished the tour. */
  onFinish: (then: TourEnd, task?: string) => void;
  firstRun?: boolean;
}) {
  const tr = useT();
  const tn = useTN();
  const [setup, setSetup] = useState<SetupInfo | null>(null);
  const server = setup ? setup.mode === 'server' : isServerMode();
  // Sessions of Claude Code, Codex or Antigravity on this computer to bring along (null: not known yet).
  const [hasSessions, setHasSessions] = useState<boolean | null>(null);
  useEffect(() => {
    if (!firstRun) return;
    api.sessionSources().then((r) => setHasSessions(rowsOf(r.sources).length > 0), () => setHasSessions(false));
  }, [firstRun]);
  const mac = canAllowMac();
  // What holds for this window (web/setupflow.ts Ctx). The server phase only in the desktop app on its own computer
  // (not a server). ⌘K › Welcome tour: the computer-use question and the three things only.
  // The tour from the menu needs nothing of the setup info: it starts at once, also while /api/setup is slow or fails.
  const ctx = useMemo<Ctx | null>(() => {
    if (!firstRun) return menuTourContext(mac, server);
    if (!setup) return null;
    const app = !!setupApp()?.joinServer && !server;
    return { app, onServer: server, canLocal: app, computer: server ? inElectron : mac, mac, bring: server || hasSessions !== false, keys: true };
  }, [setup, firstRun, server, mac, hasSessions]);

  const [flow, setFlow] = useState<Flow | null>(null);
  // The flow starts once the setup info is in: a restart goes on where it was (macOS reopens the Mac app after some
  // permissions), else at the start for this window.
  useEffect(() => {
    if (!ctx || flow) return;
    if (!firstRun) return setFlow(begin(ctx, 'practice'));
    const saved = savedFlow(store);
    if (saved && saved.at !== END && isShown(saved.at, ctx, saved.answers)) setFlow({ ...saved, history: saved.history.filter((s) => isShown(s, ctx, saved.answers)) });
    else setFlow(begin(ctx));
  }, [ctx, flow, firstRun, mac]);
  useEffect(() => {
    if (firstRun && flow && flow.at !== END) keepFlow(flow, store);
  }, [firstRun, flow]);
  const at = flow?.at ?? null;
  const answers = flow?.answers ?? {};
  const serverPhase = !!at && at !== END && screenDef(at).phase === 'server';

  // "About you": the name and how Taskdesk is used.
  const [who, setWho] = useState<string | null>(null);
  const [uses, setUses] = useState<{ everyday: boolean; dev: boolean }>({ everyday: false, dev: false });
  // The bring screen: its two parts' controls (sessions first, then this computer's setup on a server).
  const sessionKeys = useRef<((e: KeyboardEvent) => boolean) | null>(null);
  const bindSessionKeys = useCallback((fn: ((e: KeyboardEvent) => boolean) | null) => void (sessionKeys.current = fn), []);
  const importKeys = useRef<((e: KeyboardEvent) => boolean) | null>(null);
  const bindImportKeys = useCallback((fn: ((e: KeyboardEvent) => boolean) | null) => void (importKeys.current = fn), []);
  const [importCtl, setImportCtl] = useState<ImportControls | null>(null);
  const [sessionsDone, setSessionsDone] = useState(false);
  // Parts that draw their own footer state (the AI account's list, the sessions): kept in a ref, re-drawn on a change.
  const [sessionFoot, setSessionFoot] = useState<Foot | null>(null);
  const sessionFootRef = useRef<Foot | null>(null);
  const onSessionFoot = useCallback((f: Foot) => {
    const was = sessionFootRef.current;
    sessionFootRef.current = f;
    if (!was || was.primary?.label !== f.primary?.label || was.primary?.disabled !== f.primary?.disabled || was.primary?.busy !== f.primary?.busy || !!was.back !== !!f.back) setSessionFoot(f);
  }, []);
  const modelFootRef = useRef<ModelFoot | null>(null);
  const [modelFoot, setModelFoot] = useState<{ picked: boolean; label: string } | null>(null);
  const bindModelFoot = useCallback((f: ModelFoot) => {
    modelFootRef.current = f;
    setModelFoot((was) => (was && was.picked === f.picked && was.label === f.label ? was : { picked: f.picked, label: f.label }));
  }, []);
  // The "Only on this computer?" warning (S1's small link, Finish later in the server phase).
  const [warn, setWarn] = useState(false);
  const [ghLogin, setGhLogin] = useState<string | null>(null);
  const [ghKeys, setGhKeys] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const admin = setup?.caps?.admin !== false;

  // The tour's state on the server (server/onboarding.ts, first start only): an outside agent can do or skip a step
  // there (POST /api/onboarding), and the open tour follows it. `remote` false: an older server without it.
  const remote = useRef<boolean | null>(null);
  const last = useRef<OnboardingState | null>(null);
  const base = useRef<{ screen: string; mark: string } | null>(null);
  const markOf = (st: OnboardingState | null, s: string) => {
    const m = st?.steps.find((x) => x.id === s);
    return m ? `${m.state}:${m.at ?? ''}` : '';
  };
  useEffect(() => {
    if (at) base.current = { screen: at, mark: markOf(last.current, at) };
  }, [at]);
  const record = useCallback(
    (step: string, action: 'done' | 'skip', value?: unknown) => {
      if (!firstRun || remote.current === false) return;
      void api
        .onboardingStep(step as never, action, value)
        .then((st) => {
          last.current = st;
          if (base.current?.screen === step) base.current = { screen: step, mark: markOf(st, step) };
        })
        .catch(() => {});
    },
    [firstRun],
  );

  const setupSeq = useRef(0);
  const setupInFlight = useRef(false);
  // The setup info did not load (the service did not answer): shown with Try again instead of "Checking…" forever.
  const [setupFailed, setSetupFailed] = useState<string | null>(null);
  const load = useCallback((force = true) => {
    if (!force && setupInFlight.current) return;
    const seq = ++setupSeq.current;
    setupInFlight.current = true;
    api
      .setup()
      .then((s) => {
        if (seq === setupSeq.current) {
          setSetup(s);
          setSetupFailed(null);
        }
      })
      .catch((e: unknown) => {
        if (seq === setupSeq.current) setSetupFailed(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (seq === setupSeq.current) setupInFlight.current = false;
      });
  }, []);
  useEffect(() => load(true), [load]);
  // On the AI account: check again every few seconds, so the tour goes on once one is connected.
  useEffect(() => {
    if (at !== 'model') return;
    load(true);
    const tm = setInterval(() => load(false), 3000);
    const onFocus = () => load(true);
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(tm);
      window.removeEventListener('focus', onFocus);
    };
  }, [at, load]);
  const ready = modelReady(setup);

  const finish = useCallback(
    (then: TourEnd) => {
      forgetFlow(store);
      if (firstRun) void desktop()?.startAtLogin?.().catch(() => {});
      onFinish(then);
      void api.saveSettings({ onboarded: true }).catch(() => {});
      if (firstRun && remote.current !== false) void api.onboardingFinish('none').catch(() => {});
    },
    [onFinish, firstRun],
  );
  // Open the setup task only when a connected AI account can run it, checked fresh (a sign-in in a terminal counts).
  const ending = useRef(false);
  const end = useCallback(() => {
    if (!firstRun) return finish('none');
    if (ending.current) return;
    ending.current = true;
    api
      .setup()
      .then((s) => finish(modelReady(s) ? 'agent' : 'none'))
      .catch(() => finish(ready ? 'agent' : 'none'))
      .finally(() => void (ending.current = false));
  }, [finish, firstRun, ready]);

  // The launch screen: the agent's orb grows over the window, then the setup chat opens (at once with reduced motion).
  const [launching, setLaunching] = useState(false);
  const launch = useCallback(() => {
    if (launching) return;
    if (firstRun && !ready) return finish('none');
    record('intro', 'done');
    setLaunching(true);
    const calm = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(() => finish('agent'), calm ? 0 : 900);
  }, [launching, firstRun, ready, record, finish]);

  // ---- moving along the flow
  const go = useCallback(
    (patch: Answers = {}) => {
      if (!flow || !ctx) return;
      const r = forward(flow, ctx, patch);
      // Connect leaves this page (the desktop app opens the server); nothing to draw here.
      if (r.connect) return;
      if (r.flow.at === END && firstRun) {
        setFlow(r.flow);
        return end();
      }
      setFlow(r.flow);
    },
    [flow, ctx, firstRun, end],
  );
  const goBack = useCallback(() => setFlow((f) => (f ? flowBack(f) : f)), []);
  const jumpTo = useCallback((to: ScreenId, commit = false) => setFlow((f) => (f ? flowJump(f, to, { commit }) : f)), []);
  const toLocal = useCallback(() => {
    setWarn(false);
    setFlow((f) => {
      if (!f || !ctx) return f;
      if (f.at === 'where') return forward(f, ctx, { where: 'local' }).flow;
      const answers = { ...f.answers, where: 'local' as const };
      return { at: 'hello', history: [...f.history, f.at as ScreenId], answers };
    });
  }, [ctx]);
  const backFn = flow && flow.history.length ? goBack : undefined;

  const next = useCallback(() => {
    if (!at || at === END) return;
    if (at === 'hello') {
      const name = (who ?? nameGuess(setup?.name)).trim();
      if (name) record('hello', 'done', name);
      else record('hello', 'skip');
      const used = uses.everyday || uses.dev;
      record('use', used ? 'done' : 'skip', used ? uses : undefined);
      void desktop()?.startAtLogin?.().catch(() => {});
      return go({ dev: uses.dev });
    }
    if (at === 'model') record('model', ready ? 'done' : 'skip');
    else if (at === 'github') record('github', ghLogin ? 'done' : 'skip');
    else if (at === 'access') record(at, 'done');
    go();
  }, [at, who, setup?.name, uses, record, go, ready, ghLogin]);
  // The practice is over (or skipped): on to the name, or from ⌘K straight to computer use or the launch screen.
  const practiced = useCallback(() => {
    if (firstRun) return next();
    jumpTo(mac ? 'computer' : 'intro');
  }, [firstRun, next, jumpTo, mac]);
  // Skip on an optional screen: nothing of it is saved; the server marks it skipped (model: Later on the checklist).
  const skip = useCallback(() => {
    if (!at || at === END) return;
    for (const s of STEP_OF[at] ?? []) if (s !== 'use') record(s, 'skip');
    go();
  }, [at, record, go]);
  // Computer use or not: saved at once (Settings › Your computer › Computer use), then on; a no leaves the permissions out.
  const [cu, setCu] = useState<boolean | null>(null);
  const pickComputer = useCallback(
    (on: boolean) => {
      if (!flow || !ctx) return;
      setCu(on);
      record('computer', on ? 'done' : 'skip', on ? 'on' : undefined);
      const permissions = isShown('access', ctx, { ...flow.answers, computerUse: on });
      // A yes with the permissions screen next only answers the question (#1373): that screen turns it on. A no, or a
      // yes without that screen (the desktop app on a server), is saved at once.
      if (!on || !permissions) void api.saveSettings({ features: { computerUse: on } }).catch(() => {});
      void api.setupItem('cua', on ? 'unskip' : 'decline').catch(() => {});
      if (on && !permissions && firstRun) record('access', 'skip');
      go({ computerUse: on });
    },
    [flow, ctx, record, go, firstRun],
  );

  // First start: the server's tour knows this app's screens, the tour starts on its first open step, and every 3 s it
  // checks again: a step an outside agent did or skipped moves the tour on, and a tour the agent finished closes.
  const flowRef = useRef(flow);
  flowRef.current = flow;
  const close = useRef(onFinish);
  close.current = onFinish;
  const endRef = useRef(end);
  endRef.current = end;
  const registered = useMemo(() => {
    if (!ctx || !firstRun) return null;
    const steps = ['hello', 'use', 'model', 'github'];
    if (ctx.computer) steps.push('computer');
    if (ctx.mac && !server) steps.push('access');
    steps.push('intro');
    return steps;
  }, [ctx, firstRun, server]);
  useEffect(() => {
    if (!registered) return;
    let gone = false;
    const screenOf = (step: string | null): ScreenId | null => (step === 'use' ? 'hello' : isScreen(step) ? step : null);
    const apply = (st: OnboardingState, start: boolean) => {
      last.current = st;
      if (st.finished) {
        forgetFlow(store);
        close.current(st.then === 'agent' && st.task ? 'agent' : 'none', st.task);
        return;
      }
      const f = flowRef.current;
      const cur = f?.at;
      if (!f || !cur || cur === END || screenDef(cur).phase === 'server') return;
      const target = screenOf(st.current);
      const own = st.steps.find((x) => x.id === cur);
      if (start) {
        // Resumed on a screen someone already did or skipped: on to the server's next open step.
        if (target && own && own.state !== 'open' && target !== cur) jumpTo(target);
        return;
      }
      if (!own || own.state === 'open' || base.current?.screen !== cur || base.current.mark === markOf(st, cur)) return;
      // Someone else (an agent, another window) did or skipped the screen shown: on to the first open step, or the end.
      if (cur === 'computer') setCu(own.state === 'done' && own.value === 'on');
      if (target) jumpTo(target);
      else if (!st.steps.some((x) => x.state === 'open')) endRef.current();
    };
    api
      .onboardingSteps(registered as never)
      .then((st) => {
        remote.current = true;
        if (!gone) apply(st, true);
      })
      .catch(() => {
        remote.current = false;
      });
    const tm = setInterval(() => {
      if (remote.current !== true) return;
      api
        .onboarding()
        .then((st) => !gone && apply(st, false))
        .catch(() => {});
    }, 3000);
    return () => {
      gone = true;
      clearInterval(tm);
    };
  }, [registered, jumpTo]);

  const importBtn = tourButton({ ticked: importCtl?.ticked ?? 0, busy: importCtl?.busy ?? false, reading: importCtl?.reading, unread: importCtl?.unread, failed: importCtl?.failed, results: importCtl?.results ?? null });
  const importPrimary = useCallback(() => {
    if (importBtn.action === 'import') importCtl?.run();
    else if (importBtn.action === 'scan') importCtl?.scan();
    else if (importBtn.action === 'next') next();
  }, [importBtn.action, importCtl, next]);
  // On a server the bring screen has both parts: the sessions first, then this computer's setup.
  const bringBoth = server;
  // No sessions to bring: the computer's setup gets the main button at once ("Read my computer").
  const sessionsFirst = !bringBoth || (!sessionsDone && hasSessions !== false);

  // "Finish later" (top right, Esc): in the server phase it means only this computer (the warning); the first screen has none.
  const later = !at || at === END || at === 'where' ? undefined : serverPhase ? (ctx?.canLocal ? () => setWarn(true) : undefined) : end;

  // ---- the footer of the screen shown
  const first = nameGuess(setup?.name);
  let foot: Foot = {};
  if (at === 'hello') foot = { back: backFn, primary: { label: tr('Continue'), onClick: next } };
  else if (at === 'model') {
    const later2 = server ? undefined : { label: tr('Connect later'), onClick: skip, tip: tr('Connect later: it stays on the setup checklist (S)') };
    if (ready) foot = { back: backFn, primary: { label: tr('Continue'), onClick: next } };
    else if (modelFoot?.picked) foot = { back: () => modelFootRef.current?.other(), skip: later2 };
    else foot = { back: backFn, skip: later2, primary: { label: modelFoot?.label ?? tr('Continue'), onClick: () => modelFootRef.current?.go() } };
  } else if (at === 'github') foot = ghLogin ? { back: backFn, primary: { label: tr('Continue'), onClick: next } } : { back: backFn, skip: { label: tr('Skip for now'), onClick: skip, tip: tr('Skip: it stays on the setup checklist (S)') } };
  else if (at === 'bring') {
    if (sessionsFirst && sessionFoot) foot = { ...sessionFoot, back: sessionFoot.back ?? backFn, skip: { onClick: skip } };
    else if (bringBoth) foot = { back: backFn, skip: importBtn.action === 'next' ? undefined : { onClick: skip }, primary: { label: importBtn.label, onClick: importPrimary, disabled: importBtn.action === 'wait', busy: importBtn.action === 'wait' } };
    else foot = { back: backFn, skip: { onClick: skip } };
  } else if (at === 'computer') foot = { back: backFn, primary: { label: (cu ?? true) ? tr('Yes, continue') : tr('Continue'), onClick: () => pickComputer(cu ?? true) } };
  else if (at === 'access') foot = { back: backFn, skip: { onClick: skip, tip: tr('Skip: not now. Turn it on later in Settings › Your computer (S)') }, primary: { label: tr('Continue'), onClick: next } };

  // Every key belongs to the tour while it is open: nothing reaches the app behind it. The server screens have their
  // own handler (web/ServerWizard.tsx); here only Esc (Finish later) for them.
  const keys = useRef({ at, foot, later });
  keys.current = { at, foot, later };
  const launchRef = useRef(launch);
  launchRef.current = launch;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { at: cur, foot: f, later: lt } = keys.current;
      if (!cur) return;
      // The practice handles its own keys, Esc too (a step may want it; else it skips the rest of the tour).
      if (cur === 'practice') return;
      if (cur === 'model' && connecting && !ready) return;
      e.stopPropagation();
      const own = cur !== END && screenDef(cur).phase === 'server';
      // The launch screen: ↵ starts the setup chat, Esc looks around first.
      if (cur === 'intro' && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'Enter' || e.key === 'Escape')) {
        e.preventDefault();
        if (e.key === 'Enter') launchRef.current();
        else finish('none');
        return;
      }
      if (e.key === 'Escape' && !isTyping(e) && !warn) {
        if (lt) {
          e.preventDefault();
          lt();
        }
        return;
      }
      if (own) return;
      if (cur === 'bring' && sessionsFirst && sessionKeys.current?.(e)) return void e.preventDefault();
      if (cur === 'bring' && !sessionsFirst && importKeys.current?.(e)) return void e.preventDefault();
      if (cur === 'github' && ghKeys) return;
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
      // The name field has the focus on this screen, so 1 and 2 also pick while it does (a first name has no digits).
      const inName = e.target instanceof HTMLInputElement && !!e.target.closest('.tour-field');
      if (cur === 'hello' && plain && (inName || !isTyping(e))) {
        const u = USES.find((x) => x.key === e.key);
        if (u) {
          e.preventDefault();
          setUses((v) => ({ ...v, [u.id]: !v[u.id] }));
          return;
        }
      }
      if (cur === 'computer' && plain && !isTyping(e)) {
        const c = COMPUTER.find((x) => x.key === e.key);
        if (c) {
          e.preventDefault();
          setCu(c.on);
          return;
        }
      }
      footKey(e, f);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [connecting, ready, warn, sessionsFirst, ghKeys, finish]);

  const phases = firstRun && flow && ctx ? phaseStates(flow, ctx) : [];
  const laterProp = later ? { onClick: later } : undefined;
  if (!flow || !ctx || !at) {
    return (
      <SetupFrame phases={[]}>
        <div className="tour-body">
          {setupFailed && !setup ? (
            <div className="tour-failed" role="alert">
              <p>{tr('Taskdesk could not check your setup: {error}', { error: setupFailed })}</p>
              <Button onClick={() => load(true)}>{tr('Try again')}</Button>
            </div>
          ) : (
            <Shimmer>{tr('Checking…')}</Shimmer>
          )}
        </div>
      </SetupFrame>
    );
  }
  if (serverPhase) {
    return (
      <SetupFrame phases={phases} later={laterProp}>
        <ServerWizard flow={flow} ctx={ctx} go={go} jump={jumpTo} back={goBack} warn={warn} setWarn={setWarn} onLocal={toLocal} />
      </SetupFrame>
    );
  }

  // The practice is the app itself with demo tasks: the whole window, no tour bar.
  if (at === 'practice')
    return (
      <div className="tour tour-practice">
        <Practice onDone={practiced} onEnd={firstRun ? end : () => finish("none")} />
      </div>
    );

  const say = sayFor(at, { ready, first, server, app: inElectron });
  return (
    <SetupFrame phases={phases} later={laterProp}>

      {at === 'hello' && (
        <WizardScreen id={at} mascot={say} title={tr('What should your agents call you?')} foot={foot}>
          <div className="tour-field">
            <Label htmlFor="tour-name">{tr('First name')}</Label>
            <Input id="tour-name" autoFocus value={who ?? nameGuess(setup?.name)} onChange={(e) => setWho(e.target.value)} placeholder={tr('First name')} autoComplete="given-name" spellCheck={false} maxLength={40} />
          </div>
          <p className="wz-sub">{tr('What will you use Taskdesk for? Pick one or both.')}</p>
          <div className="tour-uses" role="group" aria-label={tr('What will you use Taskdesk for?')}>
            {USES.map((u) => (
              <TourChoice key={u.id} multi on={uses[u.id]} k={u.key} title={tr(u.title)} onPick={() => setUses((v) => ({ ...v, [u.id]: !v[u.id] }))}>
                {tr(u.about)}
              </TourChoice>
            ))}
          </div>
          {onMac && inElectron && !server && <p className="tour-note">{tr('When you continue, macOS shows a notice that Taskdesk can run in the background. That is expected: it keeps your agents working while the window is closed.')}</p>}
        </WizardScreen>
      )}

      {at === 'model' && (
        <WizardScreen
          id={at}
          mascot={say}
          title={ready ? tr('Your AI account is connected') : tr('Connect your AI account')}
          lede={ready ? tr('That is the one thing Taskdesk needs. Then an agent sets up the rest with you: your apps and the phone.') : tr('Your agents think with an AI subscription you already have. Sign in once; Taskdesk uses it for every chat.')}
          wide={!ready}
          foot={foot}
        >
          {!setup ? (
            <Shimmer>{tr('Checking…')}</Shimmer>
          ) : ready ? (
            <ul className="tour-checks">
              {(setup.models?.which ?? [setup.login?.email ?? 'Claude']).map((m) => (
                <Check key={m} label={m} detail={m === 'Claude' && setup.login ? [setup.login.email, setup.login.plan].filter(Boolean).join(' · ') : tr('Ready')} />
              ))}
            </ul>
          ) : (
            <ConnectModel server={server} shared={isMultiplayer()} admin={admin} claudeInstalled={!!setup.claude} onKeys={setConnecting} onConnected={load} bindFoot={bindModelFoot} />
          )}
        </WizardScreen>
      )}

      {at === 'github' && (
        <WizardScreen id={at} mascot={say} title={ghLogin ? tr('GitHub is connected') : tr('Connect GitHub')} lede={tr('Agents report bugs as issues for you, and code only in the repositories you pick. You can do it later too: it stays on the setup checklist.')} foot={foot}>
          <ConnectGithub onKeys={setGhKeys} onLogin={setGhLogin} here={!server} />
        </WizardScreen>
      )}

      {at === 'bring' && (
        <WizardScreen
          id={at}
          mascot={say}
          title={tr('Bring your work from this computer')}
          lede={bringBoth ? tr('Your Claude Code, Codex or Antigravity sessions become chats here, and your connectors, keys, memory and rules come along, so agents work as they do on your computer. Logins are not copied.') : tr('Already working with Claude Code, Codex or Antigravity? Bring those sessions here: each becomes a chat with its conversation. Nothing changes in the original apps.')}
          foot={foot}
        >
          <ImportSessions tour bindKeys={bindSessionKeys} onFoot={onSessionFoot} onDone={bringBoth ? () => setSessionsDone(true) : next} onSkip={bringBoth ? () => setSessionsDone(true) : next} onBack={backFn} />
          {bringBoth && (
            <>
              <p className="wz-sub">{tr('Your setup')}</p>
              <div className="import-list">
                <ImportComputer fresh bindKeys={bindImportKeys} serverHost={location.hostname} onControls={setImportCtl} />
              </div>
            </>
          )}
        </WizardScreen>
      )}

      {at === 'computer' && (
        <WizardScreen id={at} mascot={say} title={tr('Let agents use apps on this computer?')} lede={tr('With it, agents finish more on their own: they can work in desktop apps too, in the background, while you keep using this computer. We recommend it.')} foot={foot}>
          <div className="tour-uses stack" role="radiogroup" aria-label={tr('Let agents use apps on this computer?')}>
            {COMPUTER.map((c) => (
              <TourChoice key={c.key} on={(cu ?? true) === c.on} k={c.key} title={tr(c.title)} badge={c.rec && <span className="tm-rec">{tr('Recommended')}</span>} onPick={() => setCu(c.on)}>
                {tr(c.on && !isShown('access', ctx, { ...answers, computerUse: true }) ? COMPUTER_YES_LATER : c.about)}
              </TourChoice>
            ))}
          </div>
        </WizardScreen>
      )}

      {at === 'access' && (
        <WizardScreen id={at} mascot={say} title={tr('Allow two macOS permissions')} lede={tr('macOS asks for two permissions for Cua Driver, the helper agents use for apps. Press Allow: a window walks you through both, and the tick turns on by itself.')} foot={foot}>
          <AllowMac only="computer" />
        </WizardScreen>
      )}

      {at === 'intro' && <Ready first={first} ready={!firstRun || ready} launching={launching} onStart={launch} onLater={() => finish('none')} />}
      {at === END && (
        <div className="tour-body">
          <Shimmer>{tr('Finishing setup…')}</Shimmer>
        </div>
      )}
    </SetupFrame>
  );
}

/** The mascot's line on each screen: a short friendly comment, never an instruction. */
function sayFor(screen: ScreenId | typeof END, s: { ready: boolean; first: string; server: boolean; app: boolean }): string {
  switch (screen) {
    case 'hello':
          // The practice came first, so the greeting has been said already.
      return s.server && s.app ? t('Your server is ready. Now a bit about you.') : t('Now a bit about you.');
    case 'model':
      return s.ready ? t('Your agents can think now. Nice!') : t('Now the brain your agents think with.');
    case 'github':
      return t('Optional: GitHub lets agents file issues and code for you.');
    case 'bring':
      return t('Already working somewhere else? Take it along.');
    case 'computer':
      return t('Say yes, and agents can use apps for you too.');
    case 'access':
      return t('Two quick permissions, then agents can use apps.');
    default:
      return '';
  }
}

/** Is an AI account ready to run agents (the setup info of GET /api/setup)? */
const modelReady = (s: SetupInfo | null) => !!s && (s.models ? s.models.ready : s.claude && !!s.login);

function Check({ label, detail }: { label: string; detail: string }) {
  return (
    <li className="tour-check ok">
      <span className="tour-check-mark">
        <StatusMark state="ok" size={20} />
      </span>
      <span className="tour-check-text">
        <b>{label}</b>
        <span>{detail}</span>
      </span>
    </li>
  );
}

/** The launch screen: the agent says hello, the topics of the setup chat pop in, and ↵ starts that chat. */
function Ready({ first, ready, launching, onStart, onLater }: { first: string; ready: boolean; launching: boolean; onStart: () => void; onLater: () => void }) {
  const tr = useT();
  const tn = useTN();
  // The agent "types" for a moment, then its line shows.
  const [said, setSaid] = useState(false);
  useEffect(() => {
    const tm = setTimeout(() => setSaid(true), 1200);
    return () => clearTimeout(tm);
  }, []);
  return (
    <div className="tour-body">
      <section className={`tour-card wz-card tour-ready ${launching ? 'launching' : ''}`} data-screen="intro">
        <div className="ready-scene" aria-hidden>
          <div className="ready-orb">
            <span className="ready-ring" />
            <span className="ready-ring r2" />
            <span className="ready-core">
              <I.orchestrator />
            </span>
          </div>
          <div className="ready-say">
            {said ? (
              <span className="ready-text">{first ? tr('Hi {name}, I’ll set up the rest with you.', { name: first }) : tr('Hi, I’ll set up the rest with you.')}</span>
            ) : (
              <span className="ready-typing">
                <i />
                <i className="d2" />
                <i className="d3" />
              </span>
            )}
          </div>
          <div className="ready-topics">
            {SETUP_TOPICS.map((x, i) => (
              <span key={x} style={{ animationDelay: `${1400 + i * 120}ms` }}>
                {tr(x)}
              </span>
            ))}
          </div>
        </div>
        <p className="tour-eyebrow">{tr('You’re ready')}</p>
        <h1>{first ? tr('Nice work, {name}. Now let’s make Taskdesk yours.', { name: first }) : tr('Nice work. Now let’s make Taskdesk yours.')}</h1>
        {ready ? (
          <p className="tour-lede">{tr('Finish setting up and customizing Taskdesk with your agent, in a chat: it asks what you work on and walks you through each step. Every step can be skipped.')}</p>
        ) : (
          <p className="tour-lede">{tr('Connect a model first: then your agent finishes the setup with you. The checklist (⇧S) has every step until then.')}</p>
        )}
        <div className="tour-cta">
          <Button variant="primary" className="ready-go" kbd="↵" onClick={onStart} disabled={launching}>
            {ready ? tr('Start setup with my agent') : tr('Look around')}
          </Button>
          {ready && (
            <Button variant="ghost" kbd="esc" onClick={onLater}>
              {tr('Look around first')}
            </Button>
          )}
        </div>
        <p className="tour-note">{tn('{help} lists all keys, {palette} finds every command, also this tour again.', { help: <Kbd>?</Kbd>, palette: <Kbd>⌘K</Kbd> })}</p>
      </section>
    </div>
  );
}
