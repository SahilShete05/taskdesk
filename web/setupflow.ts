// The first-time setup as data (docs/setup-flow.md is made from this file; .mockups/onboarding-flow.html is the concept):
// every screen of the one wizard, its phase, the edges to the next screen with their conditions, and the history Back
// walks. Pure functions, no React: web/Onboarding.tsx and web/where.tsx draw the screens, web/setupflow.test.ts walks
// every path. Rules:
// - Back always returns to exactly the screen shown before, with the answers kept (they live in `answers`, not in a
//   screen). Screens that do not apply to someone (`shown` false) are skipped forward and back alike: the history
//   only ever holds screens that were shown.
// - An edge with `commit` cannot be walked back: renting a server (S4 → S5) and connecting to a server (S5/J1 → P0).
//   Behind it the history starts empty.
// - An edge with `connect` leaves this page: the desktop app opens the server, and its own page goes on at P0 with the
//   server phase ticked (`onServer`).
// The screen ids are readable names; the concept's codes (S1…S9, J1, P0…P7) are in `code`. (L1, "Install what Taskdesk
// needs", is gone: Claude Code installs on P2 when the person picks Claude, the GitHub CLI on P3.)

export type ScreenId =
  | 'where'
  | 'own-server'
  | 'host'
  | 'host-key'
  | 'host-plan'
  | 'progress'
  | 'host-other'
  | 'manual'
  | 'command'
  | 'agent'
  | 'invite'
  | 'practice'
  | 'hello'
  | 'model'
  | 'github'
  | 'bring'
  | 'computer'
  | 'access'
  | 'intro';
/** After the last screen: the setup chat (the setup task with its checklist). */
export const END = 'chat' as const;
export type Target = ScreenId | typeof END;
export type PhaseId = 'server' | 'you' | 'ai' | 'extras' | 'start';

/** What is true for this person and this window. */
export type Ctx = {
  /** The desktop app can set a server up here (its setup calls are there): the server phase is shown. */
  app: boolean;
  /** This page belongs to a Taskdesk server (setup mode 'server'): the server phase is done. */
  onServer: boolean;
  /** "Only on this computer" exists: the desktop app has a service of its own (not the Windows start page). */
  canLocal: boolean;
  /** The computer-use question shows: the desktop app (a Mac on its own service, or any desktop app on a server). */
  computer: boolean;
  /** The macOS permissions screen can follow a yes (the Mac app on its own service). */
  mac: boolean;
  /** There is something to bring over from this computer (sessions found, or a server's import from it). */
  bring: boolean;
  /** A keyboard: the practice of the app's keys (P0) shows. Not in the iPhone and Android apps (`PHONE`). */
  keys: boolean;
};

// The menu skips initial setup, but a Mac connected to a server still uses that server's API.
export function menuTourContext(mac: boolean, onServer: boolean): Ctx {
  return { app: false, onServer, canLocal: false, computer: mac, mac, bring: false, keys: true };
}

/** The person's answers. Each screen's forward sets its own answer, so a stale one from a path given up never counts. */
export type Answers = {
  /** S1: rent a new server, use a server the person already has, or only this computer. */
  where?: 'rent' | 'existing' | 'local';
  /** S2b: on an existing server, whether Taskdesk needs to be installed or is already running. */
  ownServer?: 'install' | 'invite';
  /** S2: one of the hosting companies Taskdesk rents a server at (`RENT`), or 'other'. */
  host?: string;
  /** S3: "Create the server by hand instead". */
  byHand?: boolean;
  /** S6: another hosting company's id (setup steps), or 'agent' (the coding agent's prompt). */
  other?: string;
  /** S7 at Hostinger: set a VPS bought there up with an API key instead. */
  useKey?: boolean;
  /** P1: also for code (shows GitHub). */
  dev?: boolean;
  /** P5: agents may use apps on this computer. */
  computerUse?: boolean;
};

/** The hosting companies Taskdesk rents a server at with the person's API key (electron/cloudcreate.cjs), S2's list. */
export const RENT = ['hetzner', 'digitalocean', 'vultr', 'linode'] as const;
/** S2's recommended hosting company for a time zone. Hetzner is the cheapest in Europe, but its servers outside
 *  Europe cost several times more since its June 2026 prices (4 CPUs / 8 GB: about €8.49 in Germany, €62.49 in the US),
 *  so everywhere else DigitalOcean: about the same price as the others, and the simplest key to make. */
export function recommendedHost(tz: string | null | undefined): (typeof RENT)[number] {
  return inEurope(tz) ? 'hetzner' : 'digitalocean';
}
/** A time zone in Europe (Europe/*, and the Atlantic islands that belong to European countries). */
export function inEurope(tz: string | null | undefined): boolean {
  return /^Europe\//.test(tz ?? '') || /^Atlantic\/(Canary|Madeira|Azores|Faroe|Reykjavik)$/.test(tz ?? '');
}
/** Hostinger: Taskdesk sets up a VPS bought there with its API key (its API sells none): a link on its S7. */
export const KEY_SETUP = ['hostinger'] as const;

type Edge = {
  to: Target;
  /** When this edge is taken (the first whose `when` holds wins). */
  when?: (c: Ctx, a: Answers) => boolean;
  /** For docs/setup-flow.md: the button or answer that takes it. */
  via: string;
  commit?: boolean;
  connect?: boolean;
  /** A dialog on the way (docs only). */
  dialog?: string;
};

export type ScreenDef = {
  id: ScreenId;
  /** The concept's code (S1…S9, J1, P0…P7). */
  code: string;
  phase: PhaseId;
  /** The title the screen shows (English; `{company}` is the hosting company's name). */
  title: string;
  /** The primary button's label (English, as shown; `{price}` from the hosting company). */
  primary: string;
  /** Has a Skip (or a quiet "later") next to the primary button. */
  optional?: boolean;
  /** Shown for this person; a screen that is not shown is skipped, forward and back. Default: always. */
  shown?: (c: Ctx, a: Answers) => boolean;
  next: Edge[];
  /** The answers that lead along each edge (for the walk in the test and the doc). Default: one, no answer. */
  choices?: (c: Ctx, f: Flow) => Answers[];
};

// i18n: the titles and labels below are translated where they show (web/i18n/de/onboarding.ts has them; the test checks).
export const SCREENS: readonly ScreenDef[] = [
  {
    id: 'where',
    code: 'S1',
    phase: 'server',
    title: 'Your agents need a computer that never sleeps', // i18n-ignore
    primary: 'Continue',
    shown: (c) => c.app && !c.onServer,
    next: [
      { to: 'host', when: (_, a) => (a.where ?? 'rent') === 'rent', via: 'Set up a server for me (recommended)' },
      { to: 'own-server', when: (_, a) => a.where === 'existing', via: 'I already have a server' },
      { to: 'practice', when: (c, a) => a.where === 'local' && c.canLocal, via: 'Only on this computer', dialog: 'W1 Only on this computer? (Use this computer anyway)' },
    ],
    choices: (c) => [{ where: 'rent' }, { where: 'existing' }, ...(c.canLocal ? [{ where: 'local' as const }] : [])],
  },
  {
    id: 'own-server',
    code: 'S2b',
    phase: 'server',
    title: 'Is Taskdesk already on your server?', // i18n-ignore
    primary: 'Continue',
    shown: (c) => c.app && !c.onServer,
    next: [
      { to: 'command', when: (_, a) => (a.ownServer ?? 'install') === 'install', via: 'Taskdesk is not on it yet' },
      { to: 'invite', when: (_, a) => a.ownServer === 'invite', via: 'Taskdesk is already on it' },
    ],
    choices: () => [{ ownServer: 'install' }, { ownServer: 'invite' }],
  },
  {
    id: 'host',
    code: 'S2',
    phase: 'server',
    title: 'Which hosting company should run your server?', // i18n-ignore
    primary: 'Continue',
    shown: (c) => c.app && !c.onServer,
    next: [
      { to: 'host-key', when: (_, a) => a.host !== 'other', via: 'Hetzner, DigitalOcean, Vultr or Akamai' },
      { to: 'host-other', via: 'Another hosting company' },
    ],
    choices: () => [{ host: 'hetzner' }, { host: 'other' }],
  },
  {
    id: 'host-key',
    code: 'S3',
    phase: 'server',
    title: 'Connect your {company} account', // i18n-ignore
    primary: 'Continue',
    shown: (c) => c.app && !c.onServer,
    next: [
      { to: 'host-plan', when: (_, a) => !a.byHand, via: 'Continue (checks the API key)' },
      { to: 'manual', via: 'Create the server by hand instead' },
    ],
    // Coming from a company's steps (Hostinger's API key), by hand is where the person came from: Back, not a link.
    choices: (_, f) => (f.history[f.history.length - 1] === 'manual' ? [{ byHand: false }] : [{ byHand: false }, { byHand: true }]),
  },
  {
    id: 'host-plan',
    code: 'S4',
    phase: 'server',
    title: 'Choose your server', // i18n-ignore
    primary: 'Rent server for {price}/month',
    shown: (c) => c.app && !c.onServer,
    next: [{ to: 'progress', via: 'Rent server (cannot be undone)', commit: true }],
  },
  {
    id: 'host-other',
    code: 'S6',
    phase: 'server',
    title: 'Which hosting company?', // i18n-ignore
    primary: 'Continue',
    shown: (c) => c.app && !c.onServer,
    next: [
      { to: 'manual', when: (_, a) => a.other !== 'agent', via: 'AWS Lightsail, Hostinger, OVHcloud, Google Cloud, …' },
      { to: 'agent', via: 'Let my coding agent do it' },
    ],
    choices: () => [{ other: 'lightsail' }, { other: 'hostinger' }, { other: 'agent' }],
  },
  {
    id: 'manual',
    code: 'S7',
    phase: 'server',
    title: 'Create your server at {company}', // i18n-ignore
    primary: 'I created the server',
    shown: (c) => c.app && !c.onServer,
    next: [
      { to: 'progress', when: (_, a) => !a.useKey, via: 'I created the server' },
      { to: 'host-key', via: 'Hostinger: Set up a VPS you bought there with an API key' },
    ],
    choices: (_, f) => (company(f) && (KEY_SETUP as readonly string[]).includes(company(f)!) && f.history[f.history.length - 1] !== 'host-key' ? [{ useKey: false }, { useKey: true }] : [{ useKey: false }]),
  },
  {
    id: 'command',
    code: 'S8',
    phase: 'server',
    title: 'Run one command on your server', // i18n-ignore
    primary: 'I ran the command',
    shown: (c) => c.app && !c.onServer,
    next: [{ to: 'progress', via: 'I ran the command' }],
  },
  {
    id: 'agent',
    code: 'S9',
    phase: 'server',
    title: 'Let your coding agent set it up', // i18n-ignore
    primary: 'I started my agent',
    shown: (c) => c.app && !c.onServer,
    next: [{ to: 'progress', via: 'I started my agent' }],
  },
  {
    id: 'progress',
    code: 'S5',
    phase: 'server',
    title: 'Setting up your server', // i18n-ignore
    primary: 'Connect to my server',
    shown: (c) => c.app && !c.onServer,
    next: [{ to: 'practice', via: 'Connect to my server', commit: true, connect: true, dialog: 'D1 the desktop app asks once: Connect to taskdesk-…?' }],
  },
  {
    id: 'invite',
    code: 'J1',
    phase: 'server',
    title: 'Connect to your server', // i18n-ignore
    primary: 'Connect',
    shown: (c) => c.app && !c.onServer,
    next: [{ to: 'practice', via: 'Connect', commit: true, connect: true, dialog: 'D1 the desktop app asks once: Connect to taskdesk-…?' }],
  },
  {
    // The demo: the app's own layout with the demo's sample tasks (web/Practice.tsx, web/demo.json): each key once, until Needs you is empty. No tour bar.
    id: 'practice',
    code: 'P0',
    phase: 'you',
    title: 'Try the keys in the demo', // i18n-ignore
    primary: 'Next',
    optional: true,
    shown: (c) => c.keys,
    next: [{ to: 'hello', via: 'Needs you is empty (or Skip the demo)' }],
  },
  {
    id: 'hello',
    code: 'P1',
    phase: 'you',
    title: 'What should your agents call you?', // i18n-ignore
    primary: 'Continue',
    next: [{ to: 'model', via: 'Continue' }],
    choices: () => [{ dev: false }, { dev: true }],
  },
  {
    id: 'model',
    code: 'P2',
    phase: 'ai',
    title: 'Connect your AI account', // i18n-ignore
    primary: 'Sign in with Claude',
    // On a server the AI account is required: its agents run nowhere else.
    optional: true,
    next: [{ to: 'github', via: 'Sign in (or Connect later)' }],
  },
  {
    id: 'github',
    code: 'P3',
    phase: 'extras',
    title: 'Connect GitHub', // i18n-ignore
    primary: 'Continue',
    optional: true,
    shown: (_, a) => !!a.dev,
    next: [{ to: 'bring', via: 'Continue (or Skip)' }],
  },
  {
    id: 'bring',
    code: 'P4',
    phase: 'extras',
    title: 'Bring your work from this computer', // i18n-ignore
    primary: 'Bring it over',
    optional: true,
    shown: (c) => c.bring,
    next: [{ to: 'computer', via: 'Bring it over (or Skip)' }],
  },
  {
    id: 'computer',
    code: 'P5',
    phase: 'extras',
    title: 'Let agents use apps on this computer?', // i18n-ignore
    primary: 'Continue',
    shown: (c) => c.computer,
    next: [{ to: 'access', via: 'Yes, let agents use apps / Not now' }],
    choices: () => [{ computerUse: true }, { computerUse: false }],
  },
  {
    id: 'access',
    code: 'P6',
    phase: 'extras',
    title: 'Allow two macOS permissions', // i18n-ignore
    primary: 'Continue',
    optional: true,
    shown: (c, a) => c.mac && c.computer && !c.onServer && a.computerUse !== false,
    next: [{ to: 'intro', via: 'Continue (or Skip: computer use stays off)' }],
  },
  {
    id: 'intro',
    code: 'P7',
    phase: 'start',
    title: 'Now let’s make Taskdesk yours', // i18n-ignore
    primary: 'Start setup with my agent',
    next: [{ to: END, via: 'Start setup with my agent' }],
  },
];

export const PHASES: readonly { id: PhaseId; label: string }[] = [
  { id: 'server', label: 'Server' },
  { id: 'you', label: 'You' },
  { id: 'ai', label: 'AI account' }, // i18n-ignore
  { id: 'extras', label: 'Extras' }, // i18n-ignore
  { id: 'start', label: 'Start' }, // i18n-ignore
];

const BY_ID = new Map(SCREENS.map((s) => [s.id, s]));
export const screenDef = (id: ScreenId): ScreenDef => BY_ID.get(id)!;
export const isScreen = (v: unknown): v is ScreenId => typeof v === 'string' && BY_ID.has(v as ScreenId);
export const isShown = (id: ScreenId, c: Ctx, a: Answers) => screenDef(id).shown?.(c, a) ?? true;

/** Where the wizard is: the screen shown, the screens shown before it (Back pops them) and the answers so far. */
export type Flow = { at: Target; history: ScreenId[]; answers: Answers };

/** The first screen shown from `from` on (itself when it is shown, else along its first edge). */
function firstShown(from: Target, c: Ctx, a: Answers): Target {
  let at = from;
  for (let n = 0; at !== END && !isShown(at, c, a); n++) {
    if (n > SCREENS.length) throw new Error(`setupflow: no shown screen after ${from}`); // i18n-ignore
    const e = edgeOf(at, c, a);
    at = e ? e.to : END;
  }
  return at;
}

/** The edge a screen goes along with these answers (null: none fits, e.g. "only this computer" where it does not exist). */
export function edgeOf(id: ScreenId, c: Ctx, a: Answers): Edge | null {
  return screenDef(id).next.find((e) => !e.when || e.when(c, a)) ?? null;
}

/**
 * The wizard's start. `at`: a screen asked for (the desktop app's File › Set Up a New Server… opens 'host', a setup
 * that already runs 'progress'), used when it is shown here. Else in the desktop app S1, everywhere else P0, the practice (a server,
 * or a browser on a computer's own service). `seed`: the screens behind it (S1 behind S2 when the wizard opens there and has no
 * other way back).
 */
export function begin(c: Ctx, at?: string | null, answers: Answers = {}, seed: ScreenId[] = []): Flow {
  if (isScreen(at) && isShown(at, c, answers)) return { at, history: seed.filter((s) => isShown(s, c, answers)), answers };
  const first: ScreenId = !c.onServer && c.app ? 'where' : 'practice';
  return { at: firstShown(first, c, answers), history: [], answers };
}

/** On to the next screen: the answers of this screen first, then its edge. `connect`: the edge leaves this page. */
export function forward(f: Flow, c: Ctx, patch: Answers = {}): { flow: Flow; connect: boolean; commit: boolean } {
  const answers = { ...f.answers, ...patch };
  if (f.at === END) return { flow: { ...f, answers }, connect: false, commit: false };
  const e = edgeOf(f.at, c, answers);
  if (!e) return { flow: { ...f, answers }, connect: false, commit: false };
  const after = e.connect ? { ...c, onServer: true } : c;
  const to = firstShown(e.to, after, answers);
  const history = e.commit ? [] : [...f.history, f.at];
  return { flow: { at: to, history, answers }, connect: !!e.connect, commit: !!e.commit };
}

/** Straight to a screen (an agent did the screen shown, a setup that runs already, Start over): Back returns here. */
export function jump(f: Flow, to: ScreenId, opts: { commit?: boolean } = {}): Flow {
  if (f.at === to) return f;
  return { ...f, at: to, history: opts.commit || f.at === END ? [] : [...f.history, f.at] };
}

/** Back: exactly the screen shown before, with every answer kept. */
export function back(f: Flow): Flow {
  if (!f.history.length) return f;
  return { ...f, at: f.history[f.history.length - 1], history: f.history.slice(0, -1) };
}

export const canBack = (f: Flow) => f.history.length > 0;

/** The screens left on this path from here (the shown ones only), END last. */
export function ahead(f: Flow, c: Ctx): Target[] {
  const out: Target[] = [];
  let g = f;
  let ctx = c;
  for (let n = 0; g.at !== END && n < SCREENS.length + 2; n++) {
    const r = forward(g, ctx);
    if (r.connect) ctx = { ...ctx, onServer: true };
    g = r.flow;
    out.push(g.at);
  }
  return out;
}

/**
 * The hosting company of the screen shown: whose account S3/S4 use (S2's pick, or Hostinger reached from its steps)
 * and whose steps S7 shows (S2's pick when it came by hand from S3, else S6's pick).
 */
export function company(f: Flow): string | undefined {
  const trail = [...f.history, f.at];
  for (let i = trail.length - 1; i >= 0; i--) {
    const s = trail[i];
    const from = trail[i - 1];
    if (s === 'host-key') return from === 'manual' ? f.answers.other : f.answers.host;
    if (s === 'manual') return from === 'host-key' ? (trail[i - 2] === 'manual' ? f.answers.other : f.answers.host) : f.answers.other;
  }
  return f.answers.host;
}

/** The phases the bar shows, in order: the server phase in the desktop app (named "This computer" after "Only on this
 *  computer", ticked from P1 on), Extras only when one of its screens applies. A browser has no server phase. */
export function phasesOf(c: Ctx, a: Answers): { id: PhaseId; label: string }[] {
  const onlyHere = !c.onServer && a.where === 'local';
  return PHASES.filter((p) => {
    if (p.id === 'server') return c.app;
    if (p.id === 'extras') return SCREENS.some((s) => s.phase === 'extras' && isShown(s.id, c, { ...a, computerUse: a.computerUse ?? true }));
    return true;
  }).map((p) => (p.id === 'server' && onlyHere ? { ...p, label: 'This computer' } : p)); // i18n-ignore
}

/** Each phase of the bar: done (ticked), now, or still to come. On a server the server phase is done. */
export function phaseStates(f: Flow, c: Ctx): { id: PhaseId; label: string; state: 'done' | 'now' | 'todo' }[] {
  const list = phasesOf(c, f.answers);
  const at = f.at === END ? list.length : list.findIndex((p) => p.id === screenDef(f.at as ScreenId).phase);
  return list.map((p, i) => ({ ...p, state: (p.id === 'server' && c.onServer) || i < at ? 'done' : i === at ? 'now' : 'todo' }));
}

// The wizard's place survives a restart of the app (macOS reopens the Mac app after some permissions): the flow is kept
// in local storage (web/tourresume.ts) as JSON, read back only with known screens.
export function encode(f: Flow): string {
  return JSON.stringify({ at: f.at, history: f.history, answers: f.answers });
}

export function decode(raw: string | null | undefined): Flow | null {
  if (!raw) return null;
  if (isScreen(raw)) return { at: raw, history: [], answers: {} }; // an older app kept only the screen
  try {
    const v = JSON.parse(raw) as Partial<Flow>;
    if (!isScreen(v.at)) return null;
    const history = Array.isArray(v.history) ? v.history.filter(isScreen) : [];
    const answers = v.answers && typeof v.answers === 'object' ? (v.answers as Answers) : {};
    return { at: v.at, history, answers };
  } catch {
    return null;
  }
}

/** Every context the flow can meet (for the walk and the doc). */
export function allContexts(): Ctx[] {
  const out: Ctx[] = [];
  for (let n = 0; n < 64; n++) {
    const b = (i: number) => !!(n & (1 << i));
    const c: Ctx = { app: b(0), onServer: b(1), canLocal: b(2), computer: b(3), mac: b(4), bring: b(5), keys: true };
    // "Only on this computer" needs the desktop app; the permissions screen needs the computer question.
    if (c.canLocal && !c.app) continue;
    if (c.mac && !c.computer) continue;
    out.push(c);
  }
  // The phone apps: the same wizard without the keys (PHONE), before and after they joined their server.
  out.push(PHONE, { ...PHONE, onServer: true });
  return out;
}

/** Every path from `f` to the setup chat: each choice a screen offers, followed to the end (connects included). */
export function walk(c: Ctx, f: Flow = begin(c)): { path: Target[]; flows: Flow[]; ctxs: Ctx[] }[] {
  const out: { path: Target[]; flows: Flow[]; ctxs: Ctx[] }[] = [];
  const go = (g: Flow, ctx: Ctx, path: Target[], flows: Flow[], ctxs: Ctx[]) => {
    if (g.at === END || path.length > 40) return void out.push({ path, flows, ctxs });
    const def = screenDef(g.at);
    const options = def.choices?.(ctx, g) ?? [{}];
    for (const patch of options) {
      const r = forward(g, ctx, patch);
      const next = r.connect ? { ...ctx, onServer: true } : ctx;
      go(r.flow, next, [...path, r.flow.at], [...flows, r.flow], [...ctxs, next]);
    }
  };
  go(f, c, [f.at], [f], [c]);
  return out;
}

/** docs/setup-flow.md: the tree, made from SCREENS (`node scripts/setup-flow-doc.mjs` writes it; the test checks it). */
export function flowMarkdown(): string {
  const lines: string[] = [
    '# The setup flow',
    '',
    'Made from `web/setupflow.ts` by `node scripts/setup-flow-doc.mjs`; do not edit by hand (`web/setupflow.test.ts` fails when it is stale).',
    'One wizard for the first start: the desktop app (Mac, Windows, Linux) and the browser. The concept with every text: `.mockups/onboarding-flow.html`.',
    '',
    'Rules: Back always returns to exactly the screen shown before, with the answers kept. A screen that does not apply is skipped forward and back. ⛔ marks a step that cannot be undone: Back does not lead behind it. ↗ leaves the page: the desktop app opens the server, which goes on at P0 with the server phase ticked.',
    '',
    '## Phases',
    '',
    ...PHASES.map((p) => `- **${p.label}**: ${SCREENS.filter((s) => s.phase === p.id).map((s) => `${s.code} ${s.title}`).join(' · ')}`),
    '',
    '## Tree',
    '',
    ...treeLines(),
    '',
    '## Screens',
    '',
  ];
  for (const s of SCREENS) {
    lines.push(`### ${s.code} \`${s.id}\`: ${s.title}`, '');
    lines.push(`- Phase: ${PHASES.find((p) => p.id === s.phase)!.label}. Main button: “${s.primary}”${s.optional ? ', with Skip' : ''}.`);
    if (s.shown) lines.push(`- Shown only: ${SHOWN_DOC[s.id] ?? 'see setupflow.ts'}.`);
    for (const e of s.next) {
      const to = e.to === END ? 'the setup chat' : `${screenDef(e.to).code} \`${e.to}\``;
      lines.push(`- ${e.via} → ${to}${e.dialog ? ` (dialog: ${e.dialog})` : ''}${e.commit ? ' ⛔' : ''}${e.connect ? ' ↗' : ''}`);
    }
    lines.push('');
  }
  lines.push('## Where it starts', '', '- On a server (the desktop app after Connect, or a browser): P0 (the practice). The browser has no server phase.', '- In the desktop app without a server: S1 (File › Set Up a New Server… opens S2 or, while a setup runs, S5; Back on the first screen then returns to the server the app was on).', '- In a browser on a computer’s own service: P0 (no server phase).', '- “Only on this computer” (W1’s “Use this computer anyway”) goes on at P0; Back there returns to S1. Nothing is installed before the AI account: P2 installs Claude Code when Claude is picked, P3 the GitHub CLI (and on a Mac, optionally, Apple’s Command Line Tools).', '');
  return lines.join('\n');
}

/** The tree from S1: each edge once, a screen met again points up ("see above"). */
function treeLines(): string[] {
  const out: string[] = [];
  const seen = new Set<Target>();
  const name = (t: Target) => (t === END ? '**the setup chat**' : `**${screenDef(t).code}** ${screenDef(t).title}${screenDef(t).optional ? ' (optional)' : ''}`);
  const go = (id: Target, depth: number, via: string, mark: string) => {
    const pad = '  '.repeat(depth);
    const again = seen.has(id);
    out.push(`${pad}- ${via ? `${via} → ` : ''}${name(id)}${mark}${again && id !== END ? ' (see above)' : ''}`);
    if (again || id === END) return;
    seen.add(id);
    for (const e of screenDef(id).next) go(e.to, depth + 1, e.via, `${e.commit ? ' ⛔' : ''}${e.connect ? ' ↗' : ''}`);
  };
  go('where', 0, '', '');
  return out;
}

const SHOWN_DOC: Partial<Record<ScreenId, string>> = {
  where: 'in the desktop app before it has a server',
  'own-server': 'in the desktop app before it has a server',
  host: 'in the desktop app before it has a server',
  'host-key': 'in the desktop app before it has a server',
  'host-plan': 'in the desktop app before it has a server',
  'host-other': 'in the desktop app before it has a server',
  manual: 'in the desktop app before it has a server',
  command: 'in the desktop app before it has a server',
  agent: 'in the desktop app before it has a server',
  progress: 'in the desktop app before it has a server',
  invite: 'in the desktop app before it has a server',
  practice: 'where there is a keyboard (not in the iPhone and Android apps)',
  github: 'when the person also uses Taskdesk for code (P1)',
  bring: 'when there is something to bring: sessions of Claude Code, Codex or Antigravity, or on a server this computer’s setup',
  computer: 'in the desktop app (a Mac on its own service, or any desktop app on a server)',
  access: 'in the Mac app on its own service, after a yes on P5',
};

// ---- The phone apps (web/setupflow.cases.json): the iPhone and Android app run this same wizard, without what a phone
// cannot have. Their own copies of the flow (ios/Taskdesk/SetupFlow.swift, android/…/setup/SetupFlow.kt) are tested
// against the cases file, as web/setupflow.test.ts tests it against this file (.claude/rules/setup-parity.md).

/** The phone apps before they have a server: the server phase as in the desktop app, nothing of this computer. */
export const PHONE: Ctx = { app: true, onServer: false, canLocal: false, computer: false, mac: false, bring: false, keys: false };

/** Why a phone leaves a screen or answer out, or has one the desktop app has not (each phone-only difference). */
export const PHONE_WHY: Record<string, string> = {
  practice: 'The practice teaches the keys of the desktop app; a phone has no keyboard.',
  'where:local': 'Only on this computer: agents cannot run on a phone.',
  bring: 'Claude Code, Codex or Antigravity sessions and a computer’s setup are on a computer, not on the phone; the setup chat brings them from there.',
  computer: 'Computer use runs on a computer (Cua Driver); the setup checklist shows a join code for the desktop app.',
  access: 'The macOS permissions belong to the Mac app.',
  'model:signin': 'ChatGPT and Google Gemini sign in with a terminal on the server, which the phone has not: the phone says where to do it and goes on by itself once a model is connected.',
  'model:openrouter': 'OpenRouter is named alone: “or a model on this computer” would mean the phone; a local model on the server is set up in Settings › AI providers.',
  'invite:scan': 'Phone only: the invite link can also be scanned as a QR code (the phone has a camera).',
  'where:demo': 'Phone only: “Try the demo” below S1, a look at the app without a server (App Store and Play review, a first look).',
};

/** The screens and answers of PHONE_WHY (a screen not on the phones must be one of them). */
export const PHONE_WHY_KEYS = Object.keys(PHONE_WHY).map((k) => k.split(':')[0]);

/** The words each screen shows besides its title and main button: the phones use the same English (their German from
 *  their own tables). The web test finds each in the web's wizard; the phone tests in theirs. */
export const WORDS: Record<ScreenId | 'common', string[]> = {
  common: ['Back', 'Continue'],
  where: ['Set up a new server for me', 'I already have a server'],
  'own-server': ['Taskdesk is not on the server yet', 'Default', 'Taskdesk is already installed on my server'],
  host: ['Another hosting company'],
  'host-key': ['API key', 'Create the server by hand instead'],
  'host-plan': ['Location', 'Size'],
  'host-other': ['Any other hosting company', 'Let my coding agent do it'],
  manual: ['Copy setup text'],
  command: ['Copy command'],
  agent: ['The prompt'],
  progress: ['Start over'],
  invite: ['Invite link'],
  practice: [],
  hello: ['First name', 'What will you use Taskdesk for? Pick one or both.', 'Everyday work', 'Also for code'],
  model: ['Claude', 'ChatGPT', 'Google Gemini', 'Sign in with ChatGPT', 'Sign in with Google'],
  github: ['Skip for now'],
  bring: [],
  computer: [],
  access: [],
  intro: ['Look around first'],
};

type CaseStep = { answers: Answers; at: Target; back: Target | null; connect?: true; company?: string; phases: string };

/** The phone apps' cases: every screen with its words, and every path from the start (before and after the join), each
 *  step with the answers given, the screen it leads to, where Back goes from there, the company and the phase bar. */
export function setupCases() {
  const bar = (f: Flow, c: Ctx) => phaseStates(f, c).map((p) => `${p.id}:${p.state}`).join(' ');
  const paths = (c: Ctx) => {
    const out: { ctx: Ctx; start: Target; phases: string; steps: CaseStep[] }[] = [];
    const f0 = begin(c);
    const go = (g: Flow, ctx: Ctx, steps: CaseStep[]) => {
      if (g.at === END || steps.length > 40) return void out.push({ ctx: c, start: f0.at, phases: bar(f0, c), steps });
      for (const patch of screenDef(g.at).choices?.(ctx, g) ?? [{}]) {
        const r = forward(g, ctx, patch);
        const next = r.connect ? { ...ctx, onServer: true } : ctx;
        const at = r.flow.at;
        const step: CaseStep = { answers: patch, at, back: canBack(r.flow) ? back(r.flow).at : null, phases: bar(r.flow, next) };
        if (r.connect) step.connect = true;
        if (at === 'host-key' || at === 'host-plan' || at === 'manual') step.company = company(r.flow) ?? '';
        go(r.flow, next, [...steps, step]);
      }
    };
    go(f0, c, []);
    return out;
  };
  return {
    _: 'Made from web/setupflow.ts by node scripts/setup-flow-doc.mjs; do not edit by hand. The iPhone and Android tests read it.',
    phone: PHONE,
    why: PHONE_WHY,
    phases: PHASES,
    screens: SCREENS.map((s) => ({
      id: s.id,
      code: s.code,
      phase: s.phase,
      title: s.title,
      primary: s.primary,
      optional: !!s.optional,
      phone: [PHONE, { ...PHONE, onServer: true }].some((c) => walk(c).some((w) => w.path.includes(s.id))),
      words: WORDS[s.id],
    })),
    common: WORDS.common,
    paths: [...paths(PHONE), ...paths({ ...PHONE, onServer: true })],
  };
}

/** web/setupflow.cases.json as written (2 spaces, a newline at the end). */
export const casesJson = () => `${JSON.stringify(setupCases(), null, 2)}\n`;
