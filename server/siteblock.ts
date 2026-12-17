// Blocked sites: a page in the server browser refused the server (a bot check that does not pass, "Access Denied", a
// captcha wall), seen by Taskdesk itself (`blockOfTitle`: the page's title, no script in the page) or told by the agent (the `site_blocked` tool). The task then gets one card for that site
// (docs/hard-sites.md):
//
// - no home IP on this server: Set up a home IP / Not now;
// - a home IP, the site not on it: Try it through the home IP (a trial route, TRIAL_MS, then back) / Always use the
//   home IP for <site> / Not now. Routes are the server's: only an admin gets the first two (else Not now only);
// - the site already on the home IP: it blocks that too, the card only says so (and Not now).
//
// Each card has the tickbox "Report to Taskdesk" (on by default; the person's own click on the card sends it, never an
// agent's): only the site's name, the kind of block and which exit it came through leave (sitereport.ts). The reports
// of many servers lead to new sites on the list (hardsites.json) after a maintainer's approval.
import { browserExits, carefulSites, loadHomeIp, loadSiteRoutes, saveHomeIp, saveSiteRoute } from './browsernet.ts';
import { HARD_HELPERS, hardSiteOf } from './hardsites.ts';
import { siteOf } from './sitefilter.ts';
import { addEvent, getEvents, getTask, patchEvent } from './store.ts';
import { isMultiplayer, listPeople } from './people.ts';

/** How a site refused the server: the service whose page it showed, `denied` a plain refusal, `agent` the agent said so. */
export type BlockHow = 'cloudflare' | 'akamai' | 'human' | 'imperva' | 'datadome' | 'kasada' | 'denied' | 'agent';

/** Which exit the site came through when it refused: the server's own address, a proxy or VPN exit, or the home IP. */
export type BlockExit = 'server' | 'proxy' | 'home';

export const HOW_WORDS: Record<BlockHow, string> = {
  cloudflare: "Cloudflare's bot check",
  akamai: "Akamai's bot check",
  human: "HUMAN's bot check",
  imperva: "Imperva's bot check",
  datadome: "DataDome's bot check",
  kasada: "Kasada's bot check",
  denied: 'an access denied page',
  agent: 'a block the agent saw',
};

/** Under the tickbox: what a report holds (the clients translate it). */
export const TICK_HINT = "Only the site's name, the kind of block and which address it came through.";

/** How long "Try it through the home IP" keeps the site on it. */
export const TRIAL_MS = 2 * 3600_000;

/** A block page by its title (the same for every site behind that service), or null. */
export function blockOfTitle(title: string): BlockHow | null {
  const t = title.trim();
  if (!t) return null;
  if (/^just a moment\.{3}$/i.test(t) || /^attention required! \| cloudflare$/i.test(t)) return 'cloudflare';
  if (/^access denied$/i.test(t)) return 'akamai';
  if (/^access to this page has been denied\.?$/i.test(t) || /^robot or human\?$/i.test(t) || /^please verify you are a human$/i.test(t)) return 'human';
  if (/^pardon our interruption/i.test(t) || /incapsula incident id/i.test(t) || /^request unsuccessful/i.test(t)) return 'imperva';
  if (/^403 forbidden$/i.test(t) || /^(you have|you've) been blocked$/i.test(t) || /^access blocked$/i.test(t)) return 'denied';
  return null;
}

/** Which exit a site goes through right now. */
export function exitOf(site: string, env: NodeJS.ProcessEnv = process.env): BlockExit {
  if (browserExits(env).careful && (loadHomeIp(env).always || carefulSites(env).includes(site))) return 'home';
  if (loadSiteRoutes(env)[site] || env.TASKDESK_BROWSER_PROXY?.trim()) return 'proxy';
  return 'server';
}

type State = 'setup' | 'try' | 'home';

export type SiteBlockedProposal = {
  kind: 'site-blocked';
  site: string;
  host: string;
  how: BlockHow;
  exit: BlockExit;
  state: State;
  /** what the person picked: setup, try, always, no */
  choice?: string;
  /** the person chose Set up a home IP (homeip.ts messages the task once it is ready) */
  setup?: boolean;
  told?: boolean;
};

type Card = { id: string; kind: string; answered?: boolean; closed?: string; proposal?: { kind: string; site?: string; state?: string }; tick?: { on: boolean } };

/** Whether the task's owner may change the server browser's routes (an admin; single-user: always). */
function ownerAdmin(taskId: string): boolean {
  if (!isMultiplayer()) return true;
  const owner = getTask(taskId)?.owner;
  return !!owner && listPeople().some((p) => p.id === owner && p.admin);
}

function cardOf(site: string, host: string, how: BlockHow, state: State, admin: boolean) {
  const who = hardSiteOf(site)?.who ?? host;
  const seen = `${host} showed ${HOW_WORDS[how]} instead of the page`;
  const report = 'With Report to Taskdesk ticked, Taskdesk tells the Taskdesk team only the site\'s name, the kind of block and whether it came through the home IP; sites many servers report go on Taskdesk\'s list of hard sites.';
  if (state === 'setup')
    return {
      question: `${host} blocked the server browser. Set up a home IP?`,
      context: `${seen}: ${who} refuses or keeps checking a server's address. A home IP (a home internet address for the server browser, set up once by an admin) usually gets through, and agents act at a person's pace there.\n\n${report}`,
      options: [
        { label: 'Set up a home IP', reply: 'block-setup' },
        { label: 'Not now', reply: 'block-no' },
      ],
    };
  if (state === 'try')
    return {
      question: `${host} blocked the server browser. Try it through the home IP?`,
      context: admin
        ? `${seen}. Try it sends ${site} through the home IP for 2 hours (for every task on this server), then back. Always keeps it there.\n\n${report}`
        : `${seen}. An admin of this server can put ${site} on the home IP (Settings › Agent browser › Home IP).\n\n${report}`,
      options: admin
        ? [
            { label: 'Try it through the home IP', reply: 'block-try' },
            { label: `Always use the home IP for ${site}`, reply: 'block-always' },
            { label: 'Not now', reply: 'block-no' },
          ]
        : [{ label: 'Not now', reply: 'block-no' }],
    };
  return {
    question: `${host} blocks the home IP too.`,
    context: `${seen}, also through the home IP. The safest way is your own browser for this step.\n\n${report}`,
    options: [{ label: 'Got it', reply: 'block-no' }],
  };
}

/**
 * A site refused the server browser in a task: puts its card up once (per site and state) and returns what the agent
 * reads, or null when nothing new went up. `url` is the page that showed the block.
 */
export function siteBlocked(taskId: string, url: string, how: BlockHow, env: NodeJS.ProcessEnv = process.env): string | null {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
  if (!host || !getTask(taskId)) return null;
  const site = siteOf(host);
  if (HARD_HELPERS.includes(site)) return null;
  const exit = exitOf(site, env);
  const state: State = !browserExits(env).careful ? 'setup' : exit === 'home' ? 'home' : 'try';
  const events = getEvents(taskId) as Card[];
  if (events.some((e) => e.kind === 'ask' && e.proposal?.kind === 'site-blocked' && e.proposal.site === site && e.proposal.state === state)) return null;
  // One open blocked-site card per site: a newer state replaces it.
  for (const e of events) if (e.kind === 'ask' && e.proposal?.kind === 'site-blocked' && e.proposal.site === site && !e.answered && !e.closed) patchEvent(taskId, e.id, { closed: 'The site changed how it refuses' });
  const admin = ownerAdmin(taskId);
  const card = cardOf(site, host, how, state, admin);
  const proposal: SiteBlockedProposal = { kind: 'site-blocked', site, host, how, exit, state };
  addEvent(taskId, { kind: 'ask', ...card, links: [], commands: [], proposal, tick: { label: 'Report to Taskdesk', on: true, hint: TICK_HINT } });
  if (state === 'setup') return `${host} blocked the server browser (${HOW_WORDS[how]}). Taskdesk put a card up that offers a home IP. Do not try to get past the check another way; go on with other steps, or use browser_mac when you have it.`;
  if (state === 'try') return `${host} blocked the server browser (${HOW_WORDS[how]}). Taskdesk put a card up that offers to send ${site} through the home IP; Taskdesk messages you when it does. Go on with other steps meanwhile; do not try to get past the check another way.`;
  return `${host} blocks the home IP too (${HOW_WORDS[how]}). Do not try to get past the check another way: use browser_mac when you have it, or ask with ask_user for that step in the person's own browser.`;
}

/** The person's tick on a blocked-site card (on by default). */
export const reportTicked = (e: { tick?: { on: boolean } }): boolean => e.tick?.on !== false;

/** "Try it through the home IP": the site on it until TRIAL_MS from now (unless it already was on it for good). The
 *  exit it had before (a named exit such as a VPN, `trialFrom`) is kept, so the trial's end puts it back there. */
export function startTrial(site: string, env: NodeJS.ProcessEnv = process.env, now = Date.now()) {
  const f = loadHomeIp(env);
  if (carefulSites(env).includes(site) && !f.trials?.[site]) return;
  const from = loadSiteRoutes(env)[site];
  saveSiteRoute(site, 'careful', env);
  for (const h of HARD_HELPERS) if (!carefulSites(env).includes(h)) saveSiteRoute(h, 'careful', env);
  const trialFrom = { ...(f.trialFrom ?? {}) };
  if (from && from !== 'careful') trialFrom[site] = from;
  saveHomeIp({ ...f, trials: { ...(f.trials ?? {}), [site]: now + TRIAL_MS }, trialFrom }, env);
}

/** "Always use the home IP": the site stays on it (a trial of it ends without going back). */
export function keepOnHomeIp(site: string, env: NodeJS.ProcessEnv = process.env) {
  saveSiteRoute(site, 'careful', env);
  for (const h of HARD_HELPERS) if (!carefulSites(env).includes(h)) saveSiteRoute(h, 'careful', env);
  const f = loadHomeIp(env);
  if (f.trials?.[site] || f.trialFrom?.[site]) {
    const { [site]: _, ...rest } = f.trials ?? {};
    const { [site]: __, ...from } = f.trialFrom ?? {};
    saveHomeIp({ ...f, trials: rest, trialFrom: from }, env);
  }
}

/** Ends the trials that ran out: their sites go back to their old exit (the named exit they had before, while this
 *  server still has it; else the default one). A route an admin set during the trial stays. Returns the sites it ended. */
export function endTrials(env: NodeJS.ProcessEnv = process.env, now = Date.now()): string[] {
  const f = loadHomeIp(env);
  const over = Object.entries(f.trials ?? {}).filter(([, until]) => until <= now).map(([s]) => s);
  if (!over.length) return [];
  const exits = browserExits(env);
  for (const s of over) {
    if (loadSiteRoutes(env)[s] !== 'careful') continue;
    const from = f.trialFrom?.[s];
    saveSiteRoute(s, from && exits[from] ? from : null, env);
  }
  const rest = Object.fromEntries(Object.entries(f.trials ?? {}).filter(([s]) => !over.includes(s)));
  const from = Object.fromEntries(Object.entries(f.trialFrom ?? {}).filter(([s]) => !over.includes(s)));
  saveHomeIp({ ...f, trials: rest, trialFrom: from }, env);
  return over;
}

/** The site of a host name (a card's `host`). */
export const siteOfHost = (host: string): string => siteOf(host.toLowerCase().replace(/^www\./, ''));
