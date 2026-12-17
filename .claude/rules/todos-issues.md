---
paths:
  - "server/issues.ts"
  - "server/routes/issues.ts"
  - "server/issueimport.ts"
  - "server/issuetidy.ts"
  - "web/issues.ts"
  - "web/Issues.tsx"
  - "server/issues.test.ts"
  - "web/issues.test.ts"
  - "server/todos.ts"
  - "server/routes/todos.ts"
  - "web/todos.ts"
  - "web/Todos.tsx"
  - "server/todos.test.ts"
---

To-dos (docs/todos.md): one system. `server/issues.ts` is the one store (`<data>/issues.json`: issues with keys, status, priority, labels, groups shared or private (Bots' companies are groups), who does it (a person, `agent`, nobody); a task a person starts gets its own issue and it follows the task (`issueForTask`, `watchTasks`); the old to-dos move in once; done-card to-dos become issues assigned to the person, `card` links them, ticked both ways, `syncCardTodos`/`pushToCard`; `GET /api/todos` leaves them out for the older phone apps unless `?cards=1`; `GET /api/todos` and `GET /api/issues` answer through `jsonCached`, so the phones' poll gets a 304 while nothing changed), `server/routes/issues.ts`, `server/issueimport.ts` (Import from Linear), `server/issuetidy.ts` (a small model names and files a quick-added issue), the rules in `web/issues.ts`, the page `web/Issues.tsx` (`#/todos`, also `#/issues`; filter button Only mine (default) · Everyone, F, the chat list's own menu (`ShowWho` in `web/SideSort.tsx`, iPhone toolbar menu, Android `ShowWhoMenu`); Board default and List, details pane, drag into Agents starts an agent; Display options, D, like Linear's: List · Board, Grouping per layout (status, who, priority, label, group; on the board the columns, a drop takes the column's value, `dropFields`), Ordering with direction and tie-breakers (`orderSorter`), Display properties; kept on this device; Done: how long done ones stay (a day, 7 days, 14 days default, all) is the person's own `doneWindow` setting on the service (`server/settings.ts`, `POST /api/settings {doneWindow}`, agents may change it; rules `DONE_WINDOWS`/`recentEnough` in `web/issues.ts`, #1465); the phone apps still have only Order and keep 14 days). What AI agents may do with a person's own to-dos (`agentTodos`: `auto`, `ask` [default], `off`; Settings › To-dos › AI agents, only the person changes it, never an agent) gates `server/prompts.ts`, `server/tools.ts` (`report_done`), and under `off` is also enforced on the server (`agentTodoRefusal` in `server/issues.ts`, `routes/issues.ts`, `routes/todos.ts`, `routes/tasks.ts`, `report_done`). Tests `server/issues.test.ts`, `web/issues.test.ts`. The page's simple sections (Overdue, Today, Next 7 days, Later) read a clock of their own that moves once a minute (`now` in `IssuesPage`, like `YourTodos` in `web/Todos.tsx`), so a to-do whose time or day passes while the page stays open moves with its label, not only at the next change of the list. To-dos are the issues I do myself: `server/todos.ts` (own to-dos, groups, the reminder timer with a push per due reminder; due times are the person’s wall clock, read in their Settings `timeZone`, `issueZone`), `server/routes/todos.ts`, the rules in `web/todos.ts`, the To-dos page and editor in `web/Todos.tsx` (`#/todos`, G T; the sidebar keeps one row with the counts; ⇧T new to-do); done-card to-dos take the same due/remind/group fields through the `todo` action. "Let an agent do it" (a row's ▷, the editor's ⌘⇧↵) hands a to-do to a new task: `POST /api/tasks` with `todo`, prompt `todoTaskPrompt`, the to-do marked `agentTask`. Tests `server/todos.test.ts`.

The web phone list in `web/Todos.tsx` shows a shimmer until its first successful load; only a successful empty result shows "All done." A failed load shows its error and Retry, and a failed refresh leaves the last loaded data in place.


The phone apps port these rules (iPhone `ios/Taskdesk/Issues.swift`, Android `IssueRules.kt` + `ui/IssuesScreen.kt`): the board's lanes (`boardLaneIds`, `peopleLaneName`) and the Display rules are in `web/issues.cases.json`, which `web/issues.test.ts`, iOS `IssueRulesTests` and Android `IssueRulesTest` all run. A rule changed here changes there in the same PR, with a case in that file.

If the store cannot read a chat's history, `syncCardTodos` keeps its linked issues until it can read the history again. Rewinding a card still reconciles its to-dos.

See also (notes that name the same files; read them before you change shared rules): `http-server-routes`, `android-app`, `cards-iphone`.
