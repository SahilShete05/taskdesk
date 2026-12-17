---
paths:
  - "server/streams.ts"
  - "server/gitplace.ts"
  - "web/i18n/de/settings.ts"
---

`server/streams.ts`: merge and split proposals. Every minute it checks a person's tasks for one work stream: both changed files on the same branch of a repository within 3 days of each other (`BRANCH_WINDOW`; an edit's branch is the one stamped at the edit; never the trunk, `isTrunk` in `gitplace.ts`: main, master, the origin's default branch; the same file on two branches is parallel work, no card; never the WhatsApp chat) and posts one "Merge with …?" card in the newer task; an open merge card whose pair no longer meets the rule closes by itself (`STALE_MERGE`); Merge hands the state over (`handover`) and archives the other task, "Keep separate" is remembered (`streams.json`). Agents start no tasks on their own: `propose_split` (`tools.ts`) posts a "Split … into its own task?" card; Split starts the task with the brief (`answerProposal` in `routes/tasks.ts`). Only when the person asks for a new task does the agent start it itself, with `api` `POST /api/tasks` `{prompt, cwd}` (the route allows agents; `createdBy` names the agent's task). A person who wants one task per topic turns on "Follow-ups in the same task" (⌘K; `sameTask` in `settings.ts`, each person's own): `propose_split` then shows no card, and a `report_done` next step of kind "new" becomes one of kind "here" with its prompt as the message.

On Merge, scheduled jobs move with the chat. They keep their next run, pause status and original state file (`WorkflowJob.stateTaskId`), even across repeated merges. A duplicate cron or job ID leaves both tasks and the merge card unchanged.

Messages the archived task's agent had not read yet ("Queued", `Task.unread`) go along at the end of the merge message (`takeUnread` in `server/runner.ts`, after `stop`) and wait in the old task no more, so nothing reads them twice. Tests are in `server/streams.test.ts`.

Chats on different branches, of different people or with similar titles: `overlap` (notes to both agents, no card).

See also (notes that name the same files; read them before you change shared rules): `overlap`, `http-server-routes`, `github-star`, `settings`, `store-terminal-env`, `model-routing`.
