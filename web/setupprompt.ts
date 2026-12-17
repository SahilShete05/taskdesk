// The setup progress' "Copy the problem for my coding agent" (the wizard's S5, web/ServerWizard.tsx): the problem as a
// prompt for a coding agent, in English like every prompt. electron/setupprompt.cjs keeps a copy of these builders;
// web/setupprompt.test.ts runs both on the same views, so change them together (#1333).
import type { CreateView, SetupModel, SetupView } from './setupapp.ts';
import type { ScreenId } from './setupflow.ts';

/** For a coding agent: the failed step and the server's log, to find out what went wrong. */
export function failurePrompt(v: SetupView): string {
  const failed = v.steps.find((s) => s.status === 'failed');
  return [
    `My new Taskdesk server's setup stopped${failed ? ` at "${failed.label}"` : ''}${failed?.text ? `: ${failed.text}` : '.'}`,
    v.server.ip ? `The server: ${[v.server.ip, v.server.meshHost, v.server.providerName].filter(Boolean).join(' · ')} (Ubuntu 24.04).` : '',
    'Find out why from the log below (and on the server if you can reach it), and tell me how to fix it. The installer is https://taskdesk.dev/install.sh; running it again on the server goes on where it stopped.',
    '',
    'What the server logged:',
    '```',
    ...v.log,
    '```',
    '',
  ]
    .filter((l, i) => l || i > 2)
    .join('\n');
}

/** For a coding agent: the server is not reachable (firewall) or the watch shows an error; what to open and where. */
export function fixPrompt(v: SetupView): string {
  const where = [v.server.ip, v.server.meshHost, v.server.provider !== 'other' ? v.server.providerName : ''].filter(Boolean).join(' · ');
  const port = (x?: string) => (x === 'ok' ? 'open' : x === 'fail' ? 'closed' : 'not checked yet');
  return [
    `My new Taskdesk server${where ? ` (${where}, Ubuntu 24.04)` : ''} is installing itself, and the Taskdesk desktop app reports a problem.`,
    v.error ? `The app shows: ${v.error}` : null,
    v.checks.tcp || v.checks.udp ? `Checked from my computer: 443/tcp ${port(v.checks.tcp)}, 3478/udp ${port(v.checks.udp)}.` : null,
    v.fix ? `The app's hint for ${v.fix.name}: open ${v.fix.ports}. ${v.fix.text}` : null,
    '',
    'The server must accept 443/tcp, 8444/tcp, 3478/udp and 41642/udp inbound from anywhere. Open them in the firewall in front of it (the provider\'s cloud firewall or security group) with the provider\'s CLI or API and my existing login, or tell me exactly where to click in its console. Never ask me to paste an API token into the chat. Do not reinstall the server: the install goes on by itself once the ports are open, and the app joins it when it is ready.',
    ...(v.log.length ? ['', 'What the server logged:', '```', ...v.log, '```'] : []),
    '',
  ]
    .filter((l) => l !== null)
    .join('\n');
}

/** The watch screen's one "Copy for my agent": a failed step's log first, else the reachability problem or error. */
export function helpPrompt(v: SetupView | undefined): string {
  if (!v) return '';
  if (v.phase === 'failed' && v.log.length) return failurePrompt(v);
  if (v.fix || v.error) return fixPrompt(v);
  return '';
}

const PORTS = '443/tcp, 8444/tcp, 3478/udp and 41642/udp';
const SIZE = '4 CPUs and 8 GB of RAM';

const OPEN_JOIN_STEPS = [
  'Run `sudo taskdesk-join` on the server to generate a fresh `taskdesk://join?…` invite link.',
  'Open that link directly on my computer so the Taskdesk desktop app connects automatically without me clicking or pasting anything:',
  '- macOS: `open \'<invite-link>\'`',
  '- Linux: `xdg-open \'<invite-link>\'`',
  '- Windows: `start "" "<invite-link>"`',
];

const AUTO_WATCH_NOTE =
  'You are done once the server is running and the install has started: tell me its IP address. The Taskdesk desktop app on my computer is already watching this setup token — it will automatically switch to the live setup progress screen (10 to 15 minutes) and connect to the server once it is ready, so I do not need to click anything in the Taskdesk UI.';

export type AgentPromptContext = {
  screen: ScreenId;
  where: 'rent' | 'existing';
  ownChoice: 'install' | 'invite';
  host: string;
  other: string;
  companyId?: string | null;
};

/**
 * Tailored prompt for the top-right "Copy prompt & set up with my AI agent" button on any server-phase screen.
 * Uses the real setup token, cloud-config, one-line installer, and per-provider prompts from electron/setupclaim.cjs.
 */
export function setupAgentPrompt(model: SetupModel, ctx: AgentPromptContext): string {
  const line = (model.line || '').trim();
  const cloud = (model.cloud || '').trim();
  const providerOf = (id?: string | null) => (id ? model.providers?.find((p) => p.id === id) : undefined);

  const connectExistingPrompt = () =>
    [
      'Connect the Taskdesk desktop app on my computer to my existing Taskdesk server (Taskdesk is already installed on it).',
      '',
      'Steps:',
      '- Find my Taskdesk server over SSH (check my SSH config first; ask me for its address or SSH host if you do not know it).',
      `- ${OPEN_JOIN_STEPS[0]}`,
      `- ${OPEN_JOIN_STEPS[1]}`,
      ...OPEN_JOIN_STEPS.slice(2).map((l) => `  ${l}`),
      '- Never post the invite link anywhere public.',
      '',
      'You are done once the invite link has been handed to the Taskdesk desktop app on my computer.',
      '',
    ].join('\n');

  const installOnExistingPrompt = () =>
    [
      'Install Taskdesk (https://taskdesk.dev) on an existing Linux server that I already have.',
      '',
      'Requirements:',
      `- Connect to my server over SSH (check my SSH config first; ask me for its address if you do not know it). Check that it runs Ubuntu 24.04 with ${SIZE} or more and a public IPv4 address (fresh or dedicated to Taskdesk: the install adds Docker, a firewall and automatic updates).`,
      '- If Taskdesk is actually already installed on it, do not reinstall: instead run `sudo taskdesk-join` and open the resulting `taskdesk://join?…` link directly on my computer (`open` on macOS, `xdg-open` on Linux, `start` on Windows).',
      `- Open ${PORTS} inbound from anywhere in any cloud firewall in front of the server.`,
      '- Run "The install command" below as root, unchanged. It takes 10 to 15 minutes: start it in the background (`nohup bash -c \'<command>\' >/dev/null 2>&1 &`) and verify it started in `/var/log/taskdesk-bootstrap.log` instead of blocking on SSH.',
      '- The command carries a one-time setup token: do not change it and never post it anywhere public.',
      '',
      AUTO_WATCH_NOTE,
      '',
      'The install command (run as root):',
      '```',
      line,
      '```',
      '',
    ].join('\n');

  const createNewServerPrompt = () =>
    [
      'Set up a new Linux server for Taskdesk (https://taskdesk.dev) for me using a cloud provider CLI or API.',
      '',
      'Requirements:',
      '- Ask me which hosting provider to use if I do not already have a CLI logged in (suggest Hetzner in Europe, or DigitalOcean / Vultr / Akamai elsewhere).',
      `- Ubuntu 24.04, ${SIZE} or the nearest plan above it, a public IPv4 address, and a region near me.`,
      '- Pass "The user data (cloud-config)" below exactly as it is as the server\'s user data / cloud-init. Do not change it and never post it anywhere public.',
      `- Open ${PORTS} inbound from anywhere in any cloud firewall in front of the server.`,
      '- Use my existing CLI login. If it is not installed or signed in, tell me what to run. Never ask me to paste an API token into the chat, and never print one.',
      '- Before you create anything that costs money, tell me the plan and its monthly price and wait for my OK.',
      '- If I tell you I actually already have a Taskdesk server running, run `sudo taskdesk-join` on it and open the `taskdesk://join?…` link on my computer instead.',
      '',
      AUTO_WATCH_NOTE,
      '',
      'The user data (cloud-config):',
      '```',
      cloud,
      '```',
      '',
    ].join('\n');

  const existingServerCheckPrompt = () =>
    [
      'Set up Taskdesk (https://taskdesk.dev) on a server I already have and connect the Taskdesk desktop app on my computer to it.',
      '',
      'Steps:',
      '- Connect to my server over SSH (check my SSH config first; ask me for its address if you do not know it) and check whether Taskdesk is already installed on it.',
      '',
      'A) If Taskdesk is ALREADY installed on the server:',
      `- ${OPEN_JOIN_STEPS[0]}`,
      `- ${OPEN_JOIN_STEPS[1]}`,
      ...OPEN_JOIN_STEPS.slice(2).map((l) => `  ${l}`),
      '',
      'B) If Taskdesk is NOT installed yet:',
      `- Verify Ubuntu 24.04, ${SIZE} or more, and a public IPv4 address (fresh or dedicated to Taskdesk: the install adds Docker, a firewall and automatic updates).`,
      `- Open ${PORTS} inbound from anywhere in any cloud firewall in front of the server.`,
      '- Run "The install command" below as root, unchanged, in the background (`nohup bash -c \'<command>\' >/dev/null 2>&1 &`) and check `/var/log/taskdesk-bootstrap.log`.',
      '- The command carries a one-time setup token: do not change it and never post it anywhere public.',
      '',
      AUTO_WATCH_NOTE,
      '',
      'The install command (only if Taskdesk is not installed yet, run as root):',
      '```',
      line,
      '```',
      '',
    ].join('\n');

  const undecidedStartPrompt = () =>
    [
      'Set up Taskdesk (https://taskdesk.dev) on a Linux server for me and connect the Taskdesk desktop app on my computer to it.',
      '',
      'First step (required):',
      '- I have NOT decided yet whether I want to set up a new server or use a server I already have. Do NOT assume either option and do NOT create a server or SSH into anything yet.',
      '- Start by asking me: "Do you already have a Linux server you want to use, or should I set up a new one for you?"',
      '',
      'Once I answer, follow the matching path:',
      '',
      'A) If I already have a Linux server:',
      '- Connect to my server over SSH (check my SSH config first; ask me for its address or SSH host if you do not know it) and check whether Taskdesk is already installed on it (for example `command -v taskdesk-join`).',
      '- If Taskdesk is ALREADY installed on it (do NOT reinstall):',
      `  - ${OPEN_JOIN_STEPS[0]}`,
      `  - ${OPEN_JOIN_STEPS[1]}`,
      ...OPEN_JOIN_STEPS.slice(2).map((l) => `    ${l}`),
      '  - Never post the invite link anywhere public. You are done once the invite link has been handed to the Taskdesk desktop app on my computer.',
      '- If Taskdesk is NOT installed yet:',
      `  - Verify Ubuntu 24.04, ${SIZE} or more, and a public IPv4 address (fresh or dedicated to Taskdesk: the install adds Docker, a firewall and automatic updates).`,
      `  - Open ${PORTS} inbound from anywhere in any cloud firewall in front of the server.`,
      '  - Run "The install command" below as root, unchanged, in the background (`nohup bash -c \'<command>\' >/dev/null 2>&1 &`) and verify it started in `/var/log/taskdesk-bootstrap.log` instead of blocking on SSH.',
      '',
      'B) If I want a new Linux server:',
      '- Ask me which hosting provider to use if I do not already have a CLI logged in (suggest Hetzner in Europe, or DigitalOcean / Vultr / Akamai elsewhere).',
      `- Create an Ubuntu 24.04 server with ${SIZE} (or the nearest plan above it), a public IPv4 address, and a region near me.`,
      '- Pass "The user data (cloud-config)" below exactly as it is as the server\'s user data / cloud-init. Do not change it.',
      `- Open ${PORTS} inbound from anywhere in any cloud firewall in front of the server.`,
      '- Use my existing CLI login. If it is not installed or signed in, tell me what to run. Never ask me to paste an API token into the chat, and never print one.',
      '- Before you create anything that costs money, tell me the plan and its monthly price and wait for my OK.',
      '',
      'Important rules for either path:',
      '- The install command and the user data carry a one-time setup token: do not change them and never post them anywhere public.',
      `- ${AUTO_WATCH_NOTE}`,
      '',
      'The install command (only for an existing server without Taskdesk, run as root):',
      '```',
      line,
      '```',
      '',
      'The user data (only for a new server, cloud-config):',
      '```',
      cloud,
      '```',
      '',
    ].join('\n');

  switch (ctx.screen) {
    case 'invite':
      return connectExistingPrompt();
    case 'command':
      return installOnExistingPrompt();
    case 'own-server':
      return existingServerCheckPrompt();
    case 'where':
      return undecidedStartPrompt();
    case 'host': {
      const p = ctx.host !== 'other' ? providerOf(ctx.host) : undefined;
      return p?.prompt ? p.prompt : createNewServerPrompt();
    }
    case 'host-key':
    case 'host-plan':
    case 'manual': {
      const p = providerOf(ctx.companyId);
      return p?.prompt ? p.prompt : createNewServerPrompt();
    }
    case 'host-other': {
      const p = ctx.other !== 'agent' ? providerOf(ctx.other) : undefined;
      return p?.prompt ? p.prompt : model.prompt || createNewServerPrompt();
    }
    default:
      return model.prompt || createNewServerPrompt();
  }
}

/**
 * S5 ("Setting up your server") troubleshooting prompt for "Not working? Give this prompt to your AI agent to help".
 * Works in every progress state: waiting for first signal, running/stuck, failed step, or blocked firewall ports.
 */
export function troubleshootProgressPrompt(model: SetupModel | null, v: SetupView | undefined, create: CreateView | null): string {
  const specific = helpPrompt(v);
  const line = (model?.line || '').trim();
  const cloud = (model?.cloud || '').trim();
  const serverInfo = [
    v?.server?.ip || model?.made?.ip,
    v?.server?.meshHost,
    v?.server?.provider !== 'other' ? v?.server?.providerName : '',
    model?.made?.providerName && !v?.server?.providerName ? model.made.providerName : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const activeStep = v?.steps?.find((s) => s.status === 'failed' || s.status === 'running');
  const statusLine =
    !v || v.phase === 'waiting'
      ? 'Current status: waiting for the first signal from the server (the install has not reported in yet).'
      : v.phase === 'failed'
        ? `Current status: setup failed${activeStep ? ` at "${activeStep.label}"` : ''}${activeStep?.text ? ` (${activeStep.text})` : ''}.`
        : `Current status: ${v.phase}${activeStep ? ` — on step "${activeStep.label}"` : ''}.`;

  const parts: string[] = [
    'My Taskdesk (https://taskdesk.dev) server setup is stuck or not working. Help me diagnose what went wrong and finish setting it up and connecting the Taskdesk desktop app.',
    '',
    statusLine,
    serverInfo ? `Known server details: ${serverInfo} (Ubuntu 24.04).` : '',
    create?.error ? `Hosting provider error: ${create.error}` : '',
    v?.error ? `Desktop app message: ${v.error}` : '',
    v?.checks?.tcp || v?.checks?.udp
      ? `Port checks from my computer: 443/tcp ${v.checks.tcp === 'ok' ? 'open' : v.checks.tcp === 'fail' ? 'closed' : 'not checked'}, 3478/udp ${v.checks.udp === 'ok' ? 'open' : v.checks.udp === 'fail' ? 'closed' : 'not checked'}.`
      : '',
    v?.fix ? `Firewall hint for ${v.fix.name}: open ${v.fix.ports}. ${v.fix.text}` : '',
    '',
    'First, ask me anything you need to know before acting (only what you cannot already see):',
    '- If you do not already know my server or SSH host: ask me whether I already created/have a server (and its IP / SSH host / hosting provider) or if you should create one for me.',
    '- Ask me how I started the setup (cloud-config, one-line SSH command, or API key) and whether I saw any error on the server or in the hosting console.',
    '',
    'Then diagnose and fix it:',
    '1. If I already have a server, connect over SSH (check my SSH config first) and inspect:',
    '   - `command -v taskdesk-join` and `systemctl status taskdesk --no-pager` (is Taskdesk already installed/running?)',
    '   - `cloud-init status --long` and `tail -n 80 /var/log/cloud-init-output.log` (if created with cloud-config)',
    '   - `tail -n 80 /var/log/taskdesk-bootstrap.log` (bootstrap/install log)',
    '   - OS & specs (`cat /etc/os-release`, `nproc`, `free -h`, `ip -4 addr show scope global`) — needs Ubuntu 24.04, 4 CPUs, 8 GB RAM, public IPv4.',
    '2. If Taskdesk is ALREADY installed and running (do NOT reinstall):',
    `   - ${OPEN_JOIN_STEPS[0]}`,
    `   - ${OPEN_JOIN_STEPS[1]}`,
    ...OPEN_JOIN_STEPS.slice(2).map((l) => `     ${l}`),
    `3. If firewall ports are blocked, open ${PORTS} inbound from anywhere in the provider's cloud firewall / security group (use my existing CLI login or tell me where to click; never ask me to paste an API token into the chat).`,
    '4. If the install never started or failed mid-way: fix the root cause and run "The install command" below as root, unchanged, in the background (`nohup bash -c \'<command>\' >/dev/null 2>&1 &`) and verify progress in `/var/log/taskdesk-bootstrap.log`. Re-running https://taskdesk.dev/install.sh resumes where it stopped.',
    '5. If no server exists yet, help me create an Ubuntu 24.04 server (4 CPUs, 8 GB RAM, public IPv4) using my existing cloud CLI login (confirm plan and monthly price before creating anything billable) with "The user data (cloud-config)" below unchanged.',
    '',
    'Important rules:',
    '- Never ask me to paste an API token into the chat, and never print one. Never post setup tokens or invite links anywhere public.',
    `- ${AUTO_WATCH_NOTE}`,
  ];

  if (specific && v?.log?.length) {
    parts.push('', 'What the server logged so far:', '```', ...v.log, '```');
  }
  if (line) {
    parts.push('', 'The install command (run as root on an Ubuntu 24.04 server, unchanged):', '```', line, '```');
  }
  if (cloud) {
    parts.push('', 'The user data (for creating a new server, cloud-config, unchanged):', '```', cloud, '```');
  }
  parts.push('');
  return parts.filter((l, i) => l !== '' || parts[i - 1] !== '').join('\n');
}
