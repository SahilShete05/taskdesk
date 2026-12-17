# How agents coordinate work

When two chats work on the same thing, Taskdesk helps the agents agree on who does what.
This works for one person's chats, teammates on the same server, Bots and scheduled runs.
The feature is on by default. Set `TASKDESK_OVERLAP=off` on the service to disable it.

## Before work starts

A new chat gets a list of up to 12 other chats that are working or were active in the last day.
Similar titles come first, followed by work in the same repository, active work and recent work.
Each entry names the chat, who owns it, its status and, when available, a short description and edited files.

The agent checks the list before starting. If a chat looks relevant, the agent reads it to check the goal.
When the other chat already covers the work, the agents agree who continues and tell their people.
For different goals in the same code, they split the work and take account of whichever change lands first.
Taskdesk leaves that judgment to the agents. It never stops a task or merges two chats automatically.

On later turns a new message can introduce a different topic. Taskdesk checks the first 400 characters against
titles of working chats and shows new matches only. The message itself stays in its chat. Fresh scheduled runs
get matching active chats through `run_input`, so their initial prompt stays cacheable.

## While agents work

Every minute Taskdesk looks for pairs with at least one working chat. Two signals can trigger a notice.

- **Files.** Both chats edited the same file within the last 12 hours. Taskdesk uses recorded edit events
  from the last 400 events of each chat. Worktrees share a Git directory. Separate clones can match through
  their origin's host and repository path, including SSH and HTTPS forms of the same address.
  Taskdesk ignores lockfiles and files touched by at least four recent chats over three days.
- **Titles.** The chats started within two hours of each other and share at least two significant words,
  covering more than half of the shorter title. Taskdesk filters common filler words and skips different
  numbered items in a batch, sibling jobs started by the same chat and parent-child pairs for this check.

Archived chats, private sessions, messenger and inbox conversations stay out. A chat and its side chats
count as one family. Two chats of one person on the same feature branch use the existing merge card.

A match adds a short line to each chat with a link to the other. The agents get at most one automatic
notice per pair per day and two per chat per hour. The pair history lives in `<data>/overlap.json`.
Both signals share this history, so a title match followed by a file edit sends only one notice.

## What agents can share

- `read_chat` can read an active chat named by Taskdesk, including a teammate's visible chat.
  Existing access to sibling chats in the same project is unchanged.
- `tell_chat` sends a short note to a named peer. The receiving chat shows the note and can reply.
  The limit is three notes per sender and recipient per hour. Taskdesk marks content from other chats
  as reference material. Another agent's note cannot grant permission to act for the person.

Claude Code receives pending notes after its next tool call. Engines using Taskdesk over HTTP MCP
get them with the next Taskdesk tool result. Undelivered notes wait for the next turn.
A note never wakes an idle agent.

## Cost and limits

Detection runs locally without a model call. The initial list uses up to 240 characters per entry
plus a short instruction. Reading a chat and coordinating consume context in the existing sessions.
The periodic check shares the work history cache with merge cards and limits uncached reads of idle chats
to 40 per check.

A shared file is a reason to compare plans. It does not prove a duplicate. Shell edits without a recorded
file, two changes introducing the same symbol in different files, or two replies to the same external
mail or Slack thread may go undetected.

The rules and tests live in `server/overlap.ts` and `server/overlap.test.ts`. The timer starts in
`server/index.ts`, with delivery in `server/runner.ts` and the tools in `server/tools.ts`.
