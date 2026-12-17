# Hard sites, the home IP and site reports

Some sites lock an account that signs in from a server, or refuse a server's address outright. Taskdesk handles both
with one list and one answer: a **home IP** (a residential or ISP proxy as the server browser's `careful` exit) plus
careful pacing. This page is the spec for the list, the cards and how the list grows.

## The list

`server/hardsites.json`, read by `server/hardsites.ts`. Global and US first. Each site has `who` (for the card's text),
`why` (`locks`: bans or locks accounts signed in from a server; `blocks`: refuses or keeps checking a server's address)
and `area` (social, shopping, money, work, travel, local, tools). `helpers` go onto the home IP with the list but get no
warning (`challenges.cloudflare.com`: Cloudflare's check must come from the site's address). `version` goes up when sites
are added: servers with a home IP then put the new sites on it once (`seedHomeIp` in `server/homeip.ts`).

A site goes on only with evidence: a block we reproduce from a datacenter address (headless Chrome with a normal user
agent, no proxy), press reports, or reports from several servers (below). Sites that matter only in one country or one
niche stay off; a server's admin can still put any site on the home IP in Settings › Agent browser.

## Before and after a home IP

- **No home IP yet**: a sign-in on a `locks` or `blocks` site waits for the warning card (Sign in anyway / Set up a home
  IP / Not from the server), and an agent's first visit to one shows a hint card once per task.
- **A home IP** (set up in Settings › Agent browser › Home IP, or by the server's own settings, as Taskdesk Cloud does):
  nothing warns any more. The sites the admin keeps on the home IP go through it.

## A site that blocks: the blocked-site card

`server/siteblock.ts`. Taskdesk sees a block page by itself: a page in a task's tab whose title is a bot check's or an
access-denied page (Cloudflare, Akamai, HUMAN, Imperva, a plain 403) and still is after 20 seconds (Cloudflare's check
often passes by itself or through `cfsolve.ts`). Only titles from Chrome's target events: nothing runs in the page. The
agent tells Taskdesk what only it sees (a refused sign-in, "unusual activity", DataDome's captcha) with the tool
`site_blocked`. Each task gets one card per site and state:

| State | Card | Options |
| --- | --- | --- |
| no home IP | "… blocked the server browser. Set up a home IP?" | Set up a home IP / Not now |
| home IP, site not on it | "… blocked the server browser. Try it through the home IP?" | Try it through the home IP (2 hours, then back) / Always use the home IP for … / Not now |
| site already on the home IP | "… blocks the home IP too." | Got it |

Routes are the server's: only an admin gets Try and Always; others see the card with Not now. "Then back" is the
exit the site had before the trial: a site an admin had sent through another exit (a VPN or proxy named in
`TASKDESK_BROWSER_EXITS`) goes back to that one, while the server still has it; a route an admin set during the trial
stays. On a task's tab a
Cloudflare check no longer moves the site to the home IP by itself (the card asks); tabs without a task keep that.
Set up a home IP opens the settings, and once it is set up the site goes onto it and the agent hears so.

## Report to Taskdesk

Every blocked-site card has the tickbox **Report to Taskdesk**, ticked by default (key: the number after the last
option). The person's pick on the card sends it (never an agent's call), through `server/sitereport.ts` to the
team's Worker (`site-reports/`, its README says what it keeps): only the site's domain, whose check it was, the exit
(server, proxy or home IP), whether the site is listed, the version, and an id that counts different servers per site
without linking a server's sites. `TASKDESK_SITE_REPORT_URL=off` (or `TASKDESK_REPORT_URL=off`) sends nothing.

People outside the app use the GitHub issue template **Hard site**.

## Approval: a person decides every site

1. **Collect**: the Worker counts reports per site by different servers, and apart from those the blocks that came
   through a home IP.
2. **Review weekly**: `SITE_REPORTS_TOKEN=… node scripts/hard-sites-review.mjs` lists sites to propose (3 or more
   servers outside a home IP), sites to watch, and listed sites the home IP does not help. Open "Hard site" issues count
   as reports too. The maintainers' Bot runs it and opens one PR that adds the proposed sites to `hardsites.json` (with
   `who`, `why`, `area`) and bumps `version`; the PR text gives each site's numbers. Before that it checks each site from
   a datacenter address itself.
3. **Approve by hand**: a maintainer merges the PR or drops sites from it. Nothing goes on the list automatically.
4. **Ship**: the next update brings the list to every server; servers with a home IP put the new sites on it once.
5. **Remove**: a listed site nobody reported for 6 months, or one the home IP does not help, comes up for removal the
   same way.
