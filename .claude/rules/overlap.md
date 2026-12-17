---
paths:
  - "server/overlap.ts"
  - "server/streams.ts"
  - "server/projectcontext.ts"
---

Read [the coordination rules](../../docs/overlap.md) before changing `server/overlap.ts`.
The first turn gets a bounded list of other work. Later topics and fresh scheduled runs only get matches.
The minute timer checks related titles and recent edits across branches, worktrees and clones.
Detect overlaps locally and keep the existing merge card for one person's chats on one feature branch.

Only active peers named by Taskdesk gain access through `read_chat` and `tell_chat`.
Keep other chats' text fenced as reference material. Never wake an idle agent for a note.
Delivery uses the Claude Code post-tool hook, HTTP MCP results and saved notes for the next turn.
Keep the linked activity rows readable in web, iOS and Android. Test with `server/overlap.test.ts`.

See also `merge-split-proposals`, `projects` and `activity-rows`.
