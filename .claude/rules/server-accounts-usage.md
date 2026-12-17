---
paths:
  - "server/serveraccounts.ts"
  - "server/serveraccounts.test.ts"
  - "server/usage.test.ts"
  - "ios/Taskdesk/UsageView.swift"
---

`server/serveraccounts.ts`: server mode's Claude accounts (`TASKDESK_ACCOUNT_<LABEL>_TOKEN`), the active one per new session and the switch at a usage limit or an account problem (a rejected mark belongs to one token—stored as its SHA-256 hash—and ends when the token changes), and the account check (a one-token request whose `anthropic-ratelimit-unified-*` headers give the 5-hour and weekly usage; a weekly window without any 5-hour header means Claude reports no 5-hour limit for the account (also Pro/Max-priced ones, also right after use; never shown as 0 %), and `TASKDESK_ACCOUNT_<LABEL>_PLAN=Ultra` says it too: `usage.noFiveHour` (`shownUsage`), then only the weekly bar shows; pure functions, tested in `serveraccounts.test.ts` and `usage.test.ts`). Usage caps (multiplayer): an account's owner or an admin sets a cap per window (5 h, week, %) in ⇧A (`POST /api/accounts/:id/cap`, `RegAccount.cap`); `regUsable` skips an account at or past its cap until that window resets (`overCap`), so tasks move to the next account and, with every account past its cap, wait like at a limit; `checkCappedAccounts` (runner `tick`) keeps capped accounts' usage fresh. The iPhone shows them (along with other providers from read-only `GET /api/providers`: Google Antigravity, OpenAI Codex, OpenRouter, …) in `ios/Taskdesk/UsageView.swift`.

Extra usage is no limit: a refused limit that extra usage pays for (rate_limit_event with `isUsingOverage`, or `overageStatus` allowed / allowed_warning; a check's response with `anthropic-ratelimit-unified-overage-status: allowed…`) does not mark the account limited and does not stop the turn, since Claude Code goes on with it (`limitStops` in `accounts.ts`, `checkResult` in `serveraccounts.ts`). Company accounts whose organization pays past the included allowance were shown "Limited · resets …" at 1 % weekly use. Tests: `mode.test.ts`, `serveraccounts.test.ts`.

The list (`listAccountsFor`, `GET /api/accounts`) names each account's working tasks (id, title, owner), only those the asker may read (`can(ctx, t, 'read')` in `authz.ts`: never another person's Inbox conversation or WhatsApp chat); tests in `usage.test.ts`.
