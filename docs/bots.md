# Bots: chats that never end

Status: on for everyone by default; `TASKDESK_BOTS=off` turns them off, a comma list of person ids limits them to those people. The first picture is [bots.html](bots.html) (open it in a browser).

## The idea in one paragraph

A chat has an end: it is done, you archive it. A **Bot** has a job: "keep master green", "triage new Sentry errors", "keep the dependencies current". It wakes up, looks at its job, does what is necessary (itself, or with worker chats it starts), reports only when something is new or it needs you, writes down what it learned, and sleeps again. It is a continuous employee, not a one-off chat. We do not build org charts or departments; one person with a few Bots is the target.

## What Cognition built (Devin Bots, Nov 2026)

Sources: [launch post](https://devin.ai/blog/introducing-devin-bots), [docs](https://docs.devin.ai/work-with-devin/bots), [usage limits](https://docs.devin.ai/work-with-devin/bots/usage-limits), [release notes](https://docs.devin.ai/release-notes/overview), [Level 7 essay](https://x.com/walden_yan/status/2128579875783196872).

- **A Bot owns an outcome, not a task.** "Give a Bot an outcome to own, not a task to finish." You describe the outcome in its chat.
- **Loop: investigate, delegate, evaluate.** Each piece of work runs in a **child Devin session** with its own machine. The Bot starts them, follows up, and decides what to do next.
- **Identity:** a name per scope ("Android Bot", "Layout Bot"), its own Slack app, iMessage, and its own connectors and secrets (separate from the people who talk to it).
- **Instructions** that it reads at the start of every session (a settings page), plus **memory** files it writes itself. Nightly "dreaming" refines memory from recent sessions, with rules made for Bot memory.
- **Automations** (schedule or event: Slack, Linear, GitHub) that the Bot can create itself from chat, with an approval switch.
- **Needs you inbox:** decision (recommended option marked), review/merge PR, permission request (new access, automation, network host, usage limit increase), report/FYI. Reply, snooze, dismiss.
- **Evidence:** screen recordings and before/after videos with each change; it learns how you like to review.
- **Lifecycle:** Recycle (end the current session; a fresh one starts when needed), Archive, Delete. Templates and a marketplace.
- **Money:** the creator pays. Teams: an on-demand $ cap per Bot; Enterprise: ACU or $ limit, the Bot stops until reset or raise.
- **Results they report:** an Android Bot merged 1,134 PRs in 44 days, and the person sent no message on 22 of those days; a Layout Bot ran a check every 3 h and merged 159 PRs in 3 weeks.

We did not try it ourselves: Bots need a paid Devin plan (Max $200/month or Teams), and the docs and blog are detailed enough for this concept.

**What we take:** outcome instead of task, a fresh session per wake-up with instructions and memory read at start, child sessions for real work, one Needs-you inbox, a $ cap per Bot, evidence with every change.
**What we leave:** org charts, Bot marketplaces, enterprise roles, cloud machines per child (we use worktrees and places).

## The starting point (written before the build; most of the gaps are built now)

| Bot part | What existed then | What was missing then |
| --- | --- | --- |
| Wake-ups | scheduled chats: cron + `gate` (`schedgate.ts`), fresh runs, `run_input` | event triggers (webhooks) |
| Job description | the scheduled chat's prompt | a file the person and the Bot both edit (`bot.md`) |
| Memory | the person's Taskdesk memory (`~/.taskdesk/memory`, shared by every model, docs/memory.md), 2 KB state file of a scheduled chat | a folder per Bot: memory, journal, open threads |
| Long chat with you | the WhatsApp chat: one session per day, threads.md and the last days injected (`chatHooks`) | the same for every Bot |
| Needs you | `ask_user` cards, push, iPhone dock | a "more budget" / "higher level" card kind is just an ask |
| Cost | `usagelog.ts`: every model call per chat, list-price $ | a cap per Bot, summed over its runs and workers |
| Real work | chats, worktrees, places | a Bot may start worker chats (today agents may not start chats) |
| Nightly learning | nightly retro (`retro.ts`) | the same per Bot, for its own memory |
| Proto-Bots | Slack watch, daily call analysis, inbox cleaner, nightly retro: all scheduled chats | "Turn into a Bot" |

So a Bot is mostly **a scheduled chat with a face, a folder, a budget and the right to start workers**.

## Anatomy of a Bot

- **Name and face:** a Rim avatar on the web. When no face is supplied, the server matches the name and job to a theme and prefers the least used color among visible active Bots. Choose a theme such as banker, developer or gardener, or pick a detail and a color. Existing glyphs and emoji appear as details on the avatar. The sidebar, chat and Bot picker show the same face. The avatar follows the pointer across its sidebar row and hops while the pointer is over the row. It finishes its current hop when the pointer leaves.
- **`bot.md`:** the job, the outcome to protect, what it must never do, how to report. Read at every wake-up. Both you and the Bot edit it (the Bot proposes changes on a card).
- **Metric:** a shell check (the gate) that prints a state or a number. Taskdesk keeps its history, so the stats can show a trend.
- **Triggers:** cron + gate (now), events later.
- **Desk:** the Bot's one chat with you. Talk to it like a colleague ("why did you skip the flaky test?"). Built like the WhatsApp chat: a new session per day, `threads.md` and the last journal days injected.
- **Folder:** `~/.claude/bots/<name>-<first 6 of the chat id>` in the owner's home (`bot.dir`, `botDirOf` in `web/botdir.ts`; it stays when the Bot is renamed) with `bot.md`, `memory.md`, `journal.md` (one line per wake-up), `threads.md` (open work). Taskdesk makes the folder when the chat becomes a Bot (as the owner on a shared server; on another place the agent makes it). Hire a Bot's first message names it, every wake-up note names it, and the agent reads it any time with `GET /api/tasks/self/bot` (`{"bot": {..., "dir": "~/.claude/bots/..."}}`, `null` when the chat is no Bot).
- **Workers:** normal chats that the Bot starts, with `parent: <bot>`. They run in their own worktree, report back to the Bot (not to you), and their cost counts to the Bot. You can open any of them.
- **Budget:** $ per month of real company spend (domains, mailboxes, tools), not AI use. The Bot records each payment (`{"spend": {usd, what}}`); within what is left it may start a payment (card_fill still asks the person), above it a card first. AI use shows on the Bot page as information and is never capped.
- **Autonomy level:** 0 watch and tell, 1 propose (PR, draft), 2 merge on green, 3 deploy. Everything above the level becomes a card. You raise it when the Bot has earned it. The level is enforced too: a Bot's session gets `TASKDESK_BOT_LEVEL`, and the kit's merge-needs-green hook refuses a PR merge below level 2 (`gh pr merge` also by a full path or with `-R` before `merge`, the REST merge call by `gh api` or `curl`, the GitHub MCP merge tool) and a deploy or publish command (update-server.sh, public-publish.sh, wrangler/fly/kamal deploy, vercel --prod, a deploy script or workflow) below level 3. A level change applies from the Bot's next session. The hook is a guard, not a sandbox (a script file that runs gh still passes): a Bot below level 2 should hold a GitHub token without merge rights.
- **Stats line:** metric · shipped (PRs, fixes) · spent/budget · stuck since · next wake-up.

## The loop

1. **Wake:** a trigger fires (cron, gate change, an event, your message).
2. **Look:** a fresh session reads `bot.md`, memory, the last journal lines, the open threads and what woke it. Small and cheap: the start is the same every run, so the prompt cache holds it.
3. **Act:** small work itself; big or parallel work as worker chats. It waits for them across wake-ups (open threads), not in one long session.
4. **Report:** nothing new: no message at all (the `Quiet:` end of today's scheduled runs). News of low impact: a short report that ends with a `Quiet:` line; it stays in the chat and the Bot goes back to its place, not into Needs you (Settings › Chats › "Scheduled runs decide what needs you", on by default; `quietFyi`). News: one line in the Bot's feed. Needs you: one card. A daily digest only when something happened.
5. **Remember:** one journal line per wake-up; at night the Bot reads its runs and your corrections and makes its memory better.
6. **Repair:** a wake-up that fails (a `Failed:` end, a gate that errors or is too slow, an error) starts a repair turn in the Bot at once, once a day per routine; a stuck Bot goes into its owner's failure log, and the nightly care run looks at it again ([care.md](care.md)).

## Design decisions

- **Fresh session per wake-up, not one endless session.** Same as Devin's Recycle and our cheap scheduled runs: a long session costs the whole context at every turn (see `kit/docs/token-budget.md`). The continuity lives in files (journal, threads, memory), not in the context.
- **Workers are chats, not subagents.** They survive restarts, have their own worktree, can run on another place, and you can open them. The Bot judges their result like the orchestrator judges a turn.
- **Fresh wake-ups keep AI use low.** AI use is shown per Bot, not capped; the budget is for money the Bot spends.
- **Quiet by default.** The Taskdesk promise is "you hear only when it matters". A Bot that reports every wake-up fails it.
- **Owner = the person who made it**, plus a team (below): the owner or the manager answers its cards.
- **Only a person raises a Bot's budget.** Agents can do everything Bot settings (⇧G) can, also a Bot on itself through the `api` tool: name, face, job, level, taking people off its team, who it asks, its status line (`metric`), spend (`spend`), lowering its budget, ending it. Adding someone to its team or making someone else its manager is the person's own click (403 for agents): they would see the Bot and lend it their protected connectors. A higher budget from an agent is a proposal: the budget stays, and the person gets a card "Raise the budget to $X/month?" (Approve / Keep; the agent may add `why`). Only a person's click applies it; the agent cannot answer that card. Approve needs the same right as Bot settings: the Bot's owner or an admin of the server (others, also people on its team, get 403 and the card stays open); Keep is open to anyone who may answer the card. So a text the Bot reads during a wake-up (a mail, an issue) can never give it more money.
- **One run at a time.** Two routines due at the same time run one after the other (the second within 2 h), never side by side and never skipped silently.

## UI

- A **Bots** section at the top of the sidebar, folded by default: one short row per Bot (face and name) to open it. An archived Bot whose wake-ups go on stays there (Archive only clears it from Needs you); End this schedule (⌘K) fires it. What a Bot needs from you is in Needs you; its stats are on All Bots. All Bots ends with an Archived section (folded, with a count): the archived Bots that no longer wake up, newest first; a click opens one (Unarchive brings it back).
- A Bot opens in chat. Select the avatar or name to see its job, work, goals and usage. Bot details open on the right on a wide screen, or as a compact Bento bar on top of the chat that opens a sheet on a narrow one. The Bot menu's Edit opens the same settings.
- Company: a Bot can belong to a company or area (Hire a Bot, Bot settings); All Bots and the sidebar then group by it.
- Teams and subteams (`bot.unit`, e.g. `"Engineering / Platform"`, up to 3 levels; "Team" in Hire a Bot and Bot settings): inside a company All Bots shows a tree, the Bots without a team first, then each team with its subteams indented. A team's heading sums up its Bots and subteams: how many, how many need you or are stuck, spend of its budget this month; a click folds it (remembered per device). The sidebar lists the Bots under small team headings. A Bot's wake-up note names its team and the other Bots on it (same company and team), so they keep out of each other's jobs. The people who work with a Bot (`bot.team`) are "People" in its settings.
- "Hire a Bot" (⇧N, `web/HireBot.tsx`) starts from a Blank Bot or a template (a ready-made Bot with a clear name, a one-line promise and its usual setup; Popular first, then Engineering, Growth, Customers, Finance; `TEMPLATES` in `web/Bots.tsx`). Each template names what it works with (`needs`, `NEEDS`): "Ready" when those connectors (or the GitHub sign-in) are there, "Needs …" when not; the Bot then helps connect them in its chat. On a wide window it is a catalog: the templates as a searchable list on the left (⌥↑ ⌥↓ move through it), the chosen Bot on the right; on a narrow one two steps: Blank Bot and the template cards, then one page for the chosen Bot. The page asks only for the job and, optionally, where it works: Company, Team and Folder as three pickers (⌥C ⌥T ⌥F; search, Automatic, the names in use, suggestions, or a new name). Name, face, wake-ups, level and budget are not asked there: the new chat's agent drafts them (`builderPrompt` in `web/botdir.ts`), makes the chat a Bot at once with `POST /api/tasks/<id>/bot`, and its first card shows its plan and asks when to wake up and how much to do alone, its suggestion first so one tap takes it (a template's usual setup is that suggestion). Company and team set on the page the agent keeps as they are (`chosenLine`). Bot settings or a message in its chat change anything later. A scheduled chat becomes a Bot with "Turn into a Bot" in its panel.
- iPhone and Android: a Bots tab, Bots in project folders (company) and subfolders (team) like the web's sidebar; a Bot's page has its settings like the web's (name, face, job, company, team, budget, level, people, manager, who it asks, owner and taking over, routines, End Bot). Hire a Bot is on the web.

## Work list

One list per Bot of what it works on, so the person sees at one glance what it does now, what waits and what runs on a schedule, without reading its chat (`web/worklist.ts` the rules, shared by the server and the web; tests `server/worklist.test.ts`).

- **One-off work** lives on the chat (`Task.work`): items with a title, a status (Backlog, In progress, Done), and optionally a note (the next step, or the result), who asked (`from`) and a link (PR, issue). At most 100 open items; the newest 50 done ones stay.
- **Continuous work** is the Bot's routines (its scheduled jobs). Each can carry `about` (one plain sentence: what each run checks and when it speaks up; the `schedule` tool's `about`, or `name-job`), and Taskdesk records how the last run ended (`last`: quiet, a report or failed, and its last words; `noteLast` in `runner.ts`).
- **The Bot keeps it itself.** `POST /api/tasks/<id>/work` `{title, status, note, from, url}` adds an item; with `id` it changes only the fields given (`""` clears one); `{id, remove: true}` removes it. `GET` returns the list and the routines. Every wake-up gets the open items in `run_input` (`workText`), and both the wake-up note and the Bot's chat (`workRule`, `botChatNote` in `bots.ts`) tell it: one item per new request at once, doing when it starts, done only when shipped, with the result as the note. threads.md stays the Bot's own detail notes; the work list is what the people see.
- **Who**: the owner, the team and the Bot's own agent may change it (`reply` right); everyone who may read the chat sees it.
- On the web, Work summarizes the current item and next routine. Open it for Now, Backlog, Schedule and Done. The dot moves an item through the list. Removing one offers Undo. Open a routine for timing, last run and deletion. ⇧E opens Backlog and focuses Add work. The command palette can open each list directly.
- **Phones** (the work list read only): the iPhone's Bot page (`BotSheet.swift`) and Android's Bot sheet ("Bot" in the chat's menu of a Bot, `ui/BotSheet.kt`, the words in `BotRules.kt`, the order in `WorkRules.kt`) have a Work section (open items, Done folded) and each routine's `about` and last run with Run now and Pause/Resume; both edit face, name, job, budget and level and have End Bot.

## Rollout

1. **Bot = upgraded scheduled chat (built).** Bot flag on a chat (name, face, folder, `bot.md`); fresh wake-ups read the folder instead of the 2 KB state file; a monthly budget for company spend; stats line and the Bots section; "Turn into a Bot" for the existing scheduled chats.
2. **Bots that delegate.** Worker chats with `parent`; autonomy levels; metric history; nightly memory refinement; templates.
3. **Bots in your channels.** Webhook triggers (GitHub, Linear, Sentry, Slack); talk to a Bot by name on WhatsApp and the iPhone; Bot-to-Bot messages; shared Bots on a team server.

## Open questions

- Budget unit (decided): the budget is real company spend in $ (domains, mailboxes, tools). AI use is shown per Bot, never capped (see "Budget" and "Fresh wake-ups keep AI use low" above).
- How does a Bot wait for workers: a wake-up when a worker finishes (event) or the next scheduled wake-up? Proposal: the worker's done card wakes the Bot.
- Where may workers run: always on this server, or Auto places? Proposal: same rules as chats.
- Do Bots replace scheduled chats fully? Proposal: yes in the end; a scheduled chat is a Bot without workers at level 0.

## Moving a scheduled chat into a Bot

A scheduled chat that a Bot takes over moves with its job, so it never runs twice: `POST /api/tasks/<old task>/move-job {"jobId": "...", "to": "<bot task>"}`. The job (prompt, gate, model, connectors, title, next run) leaves the old chat (its schedule ends when it was the last job) and joins the Bot's routines; both chats get an activity line. A job at a cron the Bot already uses is refused: change one time first. Its state file moves too (as the owner). A gate gets `TASKDESK_JOB` (the job id, the same after a move) next to `TASKDESK_TASK`, for its own cursor file. Each job counts its checks, runs and quiet runs (`tally`), shown on the Bot's wake-ups tile and in the panel's tooltip: a high share of quiet runs means its gate should be stricter. To give an existing job a gate (or change or remove it), `POST /api/tasks/<task>/name-job {"jobId": "...", "gate": "<command>"}` (`""` removes it); the chat gets an activity line. `"cron": "<5 fields>"` in the same call gives the job a new time (same checks as the schedule tool).

Each scheduled job has a short `title` (2-5 words) that the panel, the Bot's routines and the iPhone show instead of the prompt. The schedule tool takes one; jobs without one get a name from the small model once. Double-click a job in the panel to rename it (`name-job`).

## The Personal Assistant (WhatsApp)

The WhatsApp chat (docs/whatsapp.md) is a Bot too: one that lives in WhatsApp. `GET /api/bots` lists it last with `channel: "whatsapp"` (`assistantStats` in `server/bots.ts`): messages this week, the last message, who can write, its routines and its AI use. It has a row in the sidebar's Bots list and a card on All Bots; a click opens its chat like any Bot's, with WhatsApp tiles on top (the gear opens WhatsApp's settings, ⇧H). You can read and write there: a message typed in Taskdesk goes into the chat log and to WhatsApp too. The chat never shows in the chat lists or Needs you (its cards are answered in WhatsApp), and only its owner sees it.

## The Inbox manager

The Inbox's own Bot (docs/inbox.md, "The Inbox manager"; `server/inboxmanager.ts`): while the person has it on (Inbox › Channels and style, off by default), it goes through every new message in rounds, archives what the sorting rules say, writes drafts where a reply makes sense and sums up what the person needs to know. `GET /api/bots` lists it after the Personal Assistant with `channel: "inbox"` (`managerStats`): conversations looked at in 7 days, archived, drafts ready, Needs you, waiting. It has a row in the sidebar's Bots list and a card on All Bots; a click opens its chat (each round's reasoning), with its tiles on top (the gear opens Inbox › Channels and style). Like the assistant it never shows in the chat lists or Needs you, and only its owner sees it.

### Fixed Bots in the chat lists

The Personal Assistant and the Inbox manager are hidden chats (`isHiddenTask` in `server/store.ts`). Like every Bot they still show in Working while they work and in Needs you when they need the person (an open card, an error, a stop); a reply to read is not enough, since the assistant answers in its messenger and the manager in the Inbox. One rule: `fixedBotListed` in `web/view.ts`. The web adds them to its lists with the Bot's name and face; the phones get them in the phone listener's list only then (`server/fixedbots.ts`, `phoneTasks` in `server/mobile.ts`, `inList` in `server/mobilestream.ts`). Push is unchanged: they send none.

The Inbox manager keeps each turn short, since no new round starts while it works: longer work (receipts, bookings, wide research, a bigger request of the person in its chat) goes to a chat of its own (`POST /api/tasks`, `inboxManagerNote` in `server/prompts.ts`).

## Teams (multiplayer)

A Bot can work for several people. Bot settings (⇧G) has its **team** (the owner plus the people picked), its **manager** (default: the owner) and who it asks when it needs someone: **the manager** (default) or **everyone on the team**. Everyone on the team sees the Bot in Bots and writes in its thread like in a WhatsApp group; each message shows who wrote it, and the agent is told so too (`[Alice wrote this, not Bob: …]`). Its cards land in the Needs you (and push) of the manager only, or of everyone on the team (`needsPerson` in `web/view.ts`; the first answer counts). API: `POST /api/tasks/:id/bot {"team": ["alice"], "manager": "alice", "notify": "manager" | "team"}`. An **admin** of the server has the owner's rights on every Bot: all of Bot settings (team, manager, name, job, level, budget, ending it) and its routines (pause, resume, run, remove a job), also through their agent (except adding people to the team or picking a manager, which stay their own click); the activity row names who did it. As for the owner, a higher budget from an agent stays a proposal, and only the admin's own click (never an agent) offers a Bot to someone else.

**Hand a Bot over** (Bot settings › Owner, `server/handover.ts`): two clicks of two people. The owner (or an admin) picks someone on its team and saves: an offer (`POST /api/tasks/:id/bot {"owner": "alice"}`; they get a push that opens the Bot's chat). The offer shows there as a card with **Take it over** / **No** (proposal kind `takeover`; `syncOfferCard` keeps it in step with the offer: one open card while it stands, closed once it is taken, declined, taken back or ends). Only the person it is offered to sees the card (`proposalShown` in `web/takeover.ts`, cases `web/takeover.cases.json`, also run by the phone apps), and it puts the Bot in nobody's Needs you. Only that person's own click takes it (the card, Bot settings › "Take it over" on the web or in the phone apps, `POST /api/tasks/:id/take-bot`, or `{"no": true}`; while the Bot works the click counts and it moves when its turn ends, `waits: true`, `ownerOffer.taken`; the phone listener allows `take-bot`, its token is the person's own); the owner takes the offer back by picking themselves. No agent can offer or take a Bot, also not one acting for the person: a text an agent reads must never give a Bot away or make code run as someone else. Once taken, it is fully theirs: it runs as their Linux user (its folder moves to the same path in their home when it is there, else to their home; a new session starts with the conversation so far), with their accounts, connectors and 1Password; its cards, approvals and to-dos go to them; the old owner leaves its team; what the old owner approved for it (logins, cards, connectors at "Asks you", SMS codes) ends; its connector token (`/mcp`, `/vaultmcp`) is replaced and what still runs for it as the old owner ends (a session's unit, terminals, dev servers); a reminder keeps its time but its follow-up for the agent ends (a follow-up names the person who set it); its routines (and those of the chats that move along) pause until the new owner resumes them after a look, so no job or gate set up before runs as them unseen. One that waits for the old owner's computer when it moves (that computer went away) comes to the new owner's Needs you with a line saying so: its step does not go on by itself as them. An offer ends when its person leaves the team or the Bot ends. The open chats the Bot started for the old owner go along, and the chats those started (one that works moves when its turn ends). Files in the old owner's home stay there: copy what it needs (its notes folder, state files).

The Bot can also use the **connectors at "Asks you"** of its manager and team, next to the owner's: a teammate's shows as `<connector>_<person>` (e.g. `google-acme_alice`) and in `protected_access` with that person's name. Each request goes only to the phone of the person whose account it is (Face ID there), with the same scope and time limits; the calls run through that person's own gateway, and nothing is copied to the owner. Taking a person off the team ends the Bot's access to their accounts.

### Goals

Open Bot details, choose **Set a goal** and describe a target. The Bot proposes a short description, measurement source, unit, window, baseline and any available historical readings from the source so the chart starts filled with real history right away. If the source has insufficient data, choose **Ask Bot to measure** to fill the existing draft when data arrives. Select **Start tracking** to review the exact first daily check and its time zone before confirming. Tracking runs an AI measurement and updates the chart. Improvement attempts require separate approval.

Click the Bot's name at the top of the chat to open its details. Choose **Edit profile** to change the name, description, avatar or permission level from the profile card. The full Bot settings (⇧G) include budget and assignment.

Bot details show two goals at first. Select **View all** for more. Expand a metric for its chart preview. **Goal details** opens the chart, tracking controls, source and history. **Edit goal** changes its description and chart. A pinned style stays in place across readings until it is set back to **Auto**. Adding another metric creates a separate draft, history and schedule. A new measurement definition or unit needs its own baseline.

The chat shows the goal graph pinned at the top as soon as a Bot has a goal. Use the graph's close button to hide it and **More actions → Show graph** to restore it. The selected metric and visibility are saved per Bot on this device.

Each metric gets a separate check in the 9 am hour in the owner's time zone. Checks use AI even in tracking-only mode. The graph shows the baseline and up to 89 recent observations. A failed measurement leaves a gap.

**Allow 3 runs** permits one improvement attempt per goal check until the target is met or the allowance is used. A manual **Run now** counts too. The server reserves a slot at dispatch, including on failed runs. This limits scheduled attempts, not AI cost or purchases. Existing permission and review rules apply. Pause optimization to keep measuring, or pause checks to suspend the routine. Pausing affects future starts. Stopping deletes the goal history and removes its routine. Other Bot routines keep their own schedules.


The Bot chooses area, line, bar, step, dot, lollipop or progress per metric. It can change chart type, color and markers with a reading or a separate `present` update. Bars start at zero. Time-series charts place observations by timestamp and label their value and date axes. Progress shows the distance covered from baseline to target above the dated readings. Presentation changes preserve readings, targets and approvals. Changing the target or direction clears the selected metric's remaining attempts. Other metrics keep their own history, schedules and approvals.

Open **Usage** for monthly company spending, the configured budget, weekly AI use and shipped PRs. Goal controls handle checks and optimization separately.
