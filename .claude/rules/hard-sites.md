---
paths:
  - "server/hardsites.json"
  - "server/hardsites.ts"
  - "server/siteblock.ts"
  - "server/sitereport.ts"
  - "server/homeip.ts"
  - "site-reports/**"
  - "scripts/hard-sites-review.mjs"
  - ".github/ISSUE_TEMPLATE/hard_site.yml"
---
Hard sites (docs/hard-sites.md is the spec): `server/hardsites.json` is the one list (global and US first; `locks`: bans accounts signed in from a server, `blocks`: refuses a server's address; `area` for the settings list; `version` up when sites are added, so servers with a home IP seed the new ones once). It grows only by PR, with evidence (a block reproduced from a datacenter address, press reports, or several servers' reports); country or niche sites stay off.

- Before a home IP: `server/hardsites.ts` (login_fill waits for the warning card `risky-login`; a first visit shows the hint card `hard-site`). After a home IP (`server/homeip.ts`, in the app or by the server's env, e.g. Taskdesk Cloud): no warnings.
- `server/siteblock.ts`: a site that refuses the server browser. `watchBlocks` in `server/browser.ts` reads only the titles of a task's tabs (Target events, no script in the page): a bot check's or access-denied title (`blockOfTitle`) still there after 20 s puts the card up; the agent's tool `site_blocked` (tools.ts, server mode, not incognito) for what only it sees. One card per task, site and state: `setup` (no home IP: Set up a home IP / Not now), `try` (Try it through the home IP: a trial route for 2 h in `home-ip.json` `trials`, ended by `endTrials` every minute, which puts the site back on the named exit it had before (`trialFrom`, while the server still has that exit; a route set during the trial stays) / Always / Not now; Try and Always only for an admin), `home` (blocked through the home IP too: Got it). A Cloudflare check on a task's tab no longer moves the site to the home IP by itself (`toCareful` gets the target). Set up a home IP: once it is set up, the site goes onto it (`routes/browser.ts`).
- The tickbox Report to Taskdesk (`tick` on the ask event, on by default, `POST /api/tasks/:id/card-tick`, the owner's click only, also on the phone listener): the web Dock shows it under the buttons with the next number key; the iPhone (`Dock.swift`) and Android (`Dock.kt`) show a toggle. The pick sends the report only when ticked (`answerProposal` in routes/tasks.ts).
- `server/sitereport.ts`: the report (schema `taskdesk.site-report/1`: domain, how, exit server/proxy/home, listed, version, `server` = HMAC of the site with the install's key in `<data>/site-reports.json`), once a day per site/how/exit, at most 30 a day, retried hourly for 7 days; `TASKDESK_SITE_REPORT_URL` (`off`; `TASKDESK_REPORT_URL=off` turns it off too).
- `site-reports/`: the team's Cloudflare Worker (D1; README says what it keeps; `GET /v1/tally` with `TALLY_TOKEN`). `scripts/hard-sites-review.mjs` (weekly, `SITE_REPORTS_TOKEN`): propose 3+ servers outside a home IP, watch fewer, flag listed sites the home IP does not help. A maintainer approves every site by merging the PR.
- Tests: `server/siteblock.test.ts`, `server/hardsites.test.ts`, `server/homeip.test.ts`, `site-reports/reports.test.mjs`, `scripts/hard-sites-review.test.mjs`.
