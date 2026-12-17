# Cards, questions and Needs you

One system on the web (desktop app, browser) and the iPhone. Same rules, same words. This file is the spec both clients
follow; when one changes a rule here, the other follows in the same PR or the next.

Why (measured on one person's chats over a week): 85 % of option clicks pick the first (recommended) option; 31 % of card answers
are typed, often "option, but …"; 23 % of question cards go stale; 22 % of new cards arrive while another is open;
61 % of done cards are followed by more work in the same chat; "wait" mode, Explain and multi-select on questions were
used 2, 1 and 2 times; only 21 % of to-dos get ticked while open to-dos blocked Archive.

## Words

| Thing | Name everywhere |
| --- | --- |
| One agent conversation, and the main list | **chat**, **Chats** |
| A child chat beside a chat | **side chat** |
| The list of chats that wait for the person | **Needs you** |
| Hidden until a time | **Later** (the action: **Remind me**; the thing: a reminder) |
| Archived chats | **Archived** (the action: **Archive**) |
| Recurring chats | **Scheduled** (formerly Workflows) |
| The agent's done card | **Done** (never "Finished") |
| The agent's answers to the person's questions | plain chat messages (no panel, no sheet) |
| Open to-dos of done cards, across chats | **Your to-dos** |
| Split / merge / move / computer cards | **Taskdesk suggests** |

## Web and desktop app: one stream

On the web and in the desktop app a chat is **one continuous stream**: everything shows in the chat, in the order it
happened. There is no pinned dock and no Questions column: the open card is the last thing in the stream. Only past question cards fold (below). Where §1 and §2 below describe a dock, they describe the iPhone only.

- **Past cards** stay where they were in the chat. An older done card folds to the summary's first sentence and the
  picked step(s) with the note; a click shows it whole (`DoneCard` in `web/Chat.tsx`, `doneAnswers` in `web/dock.ts`). The
  message that picked the step is not shown again as a bubble. A past question card (so the person sees how they interacted with the cards) folds to the
  question and how it was answered: the picked option(s) with the note, "You replied below" for a
  written answer, or "No longer needed · reason". A click shows the whole card with its options, the pick ticked, the
  note below (`AskCard`; `cardAnswers`/`readAnswer` in `web/dock.ts`). A message that only picked an option is not
  shown again as a bubble; a written answer stays a message. The iPhone does the same (`FoldedCard`, `PastAnswer`).
- **Open cards** (the same choice as in §1: the open questions, else a proposal, else the open done card; `web/dock.ts`)
  are the last thing in the stream, right above the reply box, whole: no height limit, no scroll of their own, no fold,
  no handle, no F key (`OpenCards` in `web/Dock.tsx`). Only ever one open card shows: no tabs, no "1 of 2". The number keys and the reply box
  answer it.
- **Questions and answers** show in the chat like every message: the person's question (tagged "question only"), what
  the agent looked at, then its answer as plain text. An Explain click shows as a short message ("Explain “EU”").
- **The open card folds once the person sends something while it stays open** (an Explain click, a question the agent only answered on a done card): it becomes one line at the end of the stream ("Done · <first
  line>", the question, "Taskdesk suggests · …"), and the person's message and the agent's answer show right above it,
  so the person sees at once that it went out and then the answer. A click on the line (or a number key) shows the card
  whole again, until the next such message folds it again; a new card comes in open. An Explain folds it at once, before
  the service has the click. `sentAfterCard`/`cardFolded` in `web/dock.ts`, `FoldedOpenCard` in `web/Dock.tsx`; the
  iPhone (`CardFold` in `Dock.swift`, the folded `DockLine`) and Android (`Cards.sentAfterCard`, `FoldedOpenCard`) do
  the same and run the cases of `web/cardfold.cases.json`.
- **There is no separate question field:** a question typed into the reply box is answered as a question (the agent
  answers in plain text, `asksSomething` puts the chat back where it was). ↵ opens the reply box, which sends `continue`.
- **Web: the closed reply box** is one quiet field ("Reply", or the draft's first line) with ↵, Attach inside it on the
  left and the mic inside it on the right (both work at once and open the box); the model picker shows only once the
  box is open. No row of key hints (E, H, J/K, ? are in the header's tooltips and the ? help). Open, its placeholder is
  "Your answer…" while a question card is open.
- **Web chat header:** title, folder (and branch) as quiet text, then Next (J/K), Later (H), Archive (E), a ⋯ menu
  (terminal T, export M, Rename; the side panel has its own header button, ⇧⌘\) and the details panel (⌘\). The details
  panel: the chat's summary (only when it says more than the title), subagents, Outputs (filters only when two kinds
  have items), Details (folder, branch, connectors with the folder rule in the tip, model, place).
- The cards themselves (options, option + note, Explain, multi, commands, reminders, the done card's steps and Archive)
  are as described in §1.

## One open card

A chat has at most **one open card of its agent** (a decision stack is not such a card, see "Decision stack"). A new `ask_user` card replaces the earlier open one: the server
closes it ("Replaced by a newer card.", `tools.ts`) and tells the agent, whose instructions say to put everything that
still needs the person on the one new card. A done card closes open questions too. No client has tabs for several
questions. "Taskdesk suggests" cards (merge, split, move,
computer) are the app's own and wait behind an open question.

A card also closes when the person answers it: an option, its field, or any message from the reply box while it is
open, also a side question ("What are the options again?"). The card goes off the screen and the agent decides whether
it still needs it: then it answers the message first and puts the card up again with `ask_user`. The agent is told
every time (`closedNote` in `server/asks.ts`, added by `markAnswered` in `runner.ts`): a pick in one line; a written
message with "the card is closed now, nothing is open to click; decide yourself, put it up again only if you still need
its answer". A card never comes back by itself. Before this, a side question kept the card open, which left the card on
the screen while the person talked about something else. Cards that stay open are named under every message ("still
open", `stillOpen`). Older chats may still have a side question stamped `asks` that the card stayed open for:
`cardAnswers` skips it and reads the pick after it as the answer.

## Decision stack

When an agent needs many decisions of the person at once (a round of PRs, a pile of mails to sort, a review of what
agents decided), one card after the other makes the person wait for the agent after every answer. The agent puts them
up as one **decision stack** instead (the `decisions` tool, `server/tools.ts`; rules `server/stack.ts`, effects
`server/stackflow.ts`; tests `stack.test.ts`, `stackflow.test.ts`).

- **One event** `stack` in the chat: `{title, cards[], closed?}`. Each card: `id` (the agent's, e.g. "pr-2059"),
  question, context, links, options (the recommendation first, at most 9), `explain` and `risks` (plain words the agent
  writes beforehand, shown on "?" without an agent turn), `after` (ids it waits for: it shows "waits for …" and can still
  be decided), `items` (a group card: several things decided together, the person may leave some out), `rev`, `state`,
  `decision`, `note`, `link`, `changed`.
- **States:** open → decided (the person's pick) → running → done | failed (the agent's status). `back`: the agent
  brought it back to the person with a note (master moved, a test failed); it waits like an open card. `withdrawn`: the
  agent took it off with a reason.
- **The stack is not "a card"** of "One open card": `ask_user` does not close it, and a question card shows in front of
  it. Any message of the person leaves it open too. The chat is under **Needs you** while any card waits, also while the
  agent works (`waitsOnCard` counts it, so `Task.asking`; no change to `web/view.ts`). Ending a turn while cards wait
  needs no orchestrator: the chat waits for the picks.
- **Media and questions:** a card may show `media` with `captions` (before and after), and the person can ask about a card or an option; see "Questions on a card" below.
- **A pick** (`POST /api/tasks/:id/stack-pick {stack, card, option, rev, note?, skip?}`, the person only, never an
  agent; also on the phone listener) is checked against `rev`: a card the agent changed since the person saw it answers
  409 with the new card. A card someone else decided first answers 409 with who and what. The next card shows at once.
- **Skip** (S, `option: -1`): the card is done for the person without an option ("Skipped"); Undo (Z) opens it again.
  Instructions written on a waiting card are sent the same way, as the whole answer ("Instructions only", the note
  says what to do), so a card handed to its own chat never comes back. ← and → only move between the cards.
- **To the agent:** picks go out 5 s after the newest one (`GRACE_MS`), at most 15 s after the oldest waiting one
  (`BUNDLE_MAX_MS`), several in one message (`decisionsText`), as Taskdesk's own message: live into a running turn
  (Claude Code), else it starts the next turn (Codex and Antigravity get it at the turn's end). The chat shows its first
  line, "Decisions: pr-2059 Merge · …". `Task.stackDue` keeps the time across a restart (`resumeStackFlushes`).
- **Undo** (`stack-undo {stack, card}`): before it went out, the pick is gone without a word; after, a decided card
  waits again and the agent hears it was taken back; once running or done, the agent is asked whether it can still be
  undone and answers with the card's status.
- **The agent** keeps the stack right with the same tool: `update` (a new question, options or items void a decision
  not started yet; the card shows "Changed"), `withdraw`, `order`, `status`; without arguments it reads the stack back.
  `report_done` is refused while cards wait, run or a pick is not sent yet.
- **Push:** the chat comes into Needs you once ("2 decisions wait: PR round 2"), not once per card.
- Archive of a scheduled chat closes its waiting stack, like its open cards.

## Questions on a card

The person can ask about an option of a question card, a next step of a done card, or a decision stack card (one of its
options or the whole card) before deciding, and the answer shows **inside that card**, not in the chat (`server/cardqa.ts`
the rules, `server/cardqaflow.ts` the effects; tests `server/cardqa.test.ts`).

- **The data:** `qa: CardQuestion[]` on the `ask` and `done` events and on each stack card: `{id, q, option?, by?, at, a?,
  aAt?, media?, fromChat?}`. `option` is the index of the option or next step; none means the whole card. No `a` yet:
  the agent has not answered.
- **Asking:** "?" next to an option or a next step opens a small field under it (⌥1–9 on the web); ↵ sends, an empty ↵
  sends the default "Explain … before I decide." A stack card also has Custom Instructions (⌘I on the web; Ask on the phone apps) for the whole card: ↵ on a waiting card sends them as its answer (a Skip with the note, see "Decision stack"), on a decided card as a question; with an option picked they go along as its note. Calls:
  `explain {cardId, index, text?}` (ask and done cards; an old client without `text` gets the default question) and
  `stack-ask {stack, card, text, index?}`; both are person-only, also on the phone listener.
- **To the agent:** the person's text as a message with `explain` (it answers no card, the chat stays where it is, a
  running turn gets it live) and `cardQ {card, stackCard?, q}` on the chat event, plus a note only the agent reads with
  the question id. The chat leaves these messages out (the card shows them).
- **The answer:** the agent calls `card_answer {question, text, media?}`; the answer shows under the option. A turn that
  ends without one (and without an error) takes the agent's chat text after the question as the answer (`fillFromChat`,
  never Claude Code's own error lines), so a card never waits forever.
- **Stack order:** a waiting card with an open question goes to the end of the person's queue, after the skipped ones
  (`queueOf` in `web/stack.ts`, cases in `web/stack.cases.json`); after asking, the next card shows with a short note, and
  the card comes back to its place once answered. The card on screen stays put while answers come in.
- **Media on stack cards:** `media` (paths, checked like a card's media) with `captions` ("Before", "After"); captioned
  pictures stand side by side where there is room. The agents are told that a UI change goes up with a before and an
  after screenshot taken on a test instance (`agentAppend`), and adding media later never voids a decision.

## 1. The dock

On the iPhone, the one place in a chat that needs the person: pinned between the chat and the reply box (on the web the open card is the last thing in the chat instead, see above). It shows, in this order:

1. the open question cards of the agent (`ask`, not answered, not closed, not `deciding`, no `proposal`);
2. else an open proposal (`ask` with `proposal`) as a compact "Taskdesk suggests" card;
3. else the open done card: the newest `done` event that no person message (other than a question only, mode `wait`, or
   an Explain) came after, and whose next step was not chosen;
4. else nothing (no card is open).

- Only one question card is open (see "One open card"): no tabs. Old data with several open questions shows the
  newest, then the next after an answer.
- **iPhone: the dock sits between the chat and the reply box** (`ios/Taskdesk/Dock.swift`). It is as tall as its card, up to right below the navigation bar, and scrolls inside when the card is longer. The ↓ in the card's head folds the dock to one line ("Needs you · <question>", "Done · <summary>"); the ↑ on that line opens it again. A new card comes in open. The question's context and the Done summary always show whole.
- Answered and closed cards leave the dock. In the chat they stay where they were, folded to the question and the
  pick with the note (or "You replied below", or "No longer needed · reason"); a tap unfolds them.
- **The reply box answers the open card** (send its `askId`), also with a side question (see "One open card").

### Question card in the dock

- Head: "Needs you" (iPhone; the web has no head line: the question is the head). Then question (bold), context (muted, 3 lines, "more").
- **Options are single choice** unless the card has `multi: true`. A click or the number key (1–9, web) sends at once.
  The first option is the recommendation: drawn dark (the iPhone app adds a small "Recommended" tag when the label does
  not say so already; the web shows its ⌘↵ key instead). A "?" next to each option explains it; checkboxes only with `multi`. ⌘↵ (Ctrl+↵) on the web takes it
  (the ticked ones on a `multi` card) and the option shows that key; the same for a done card's first next step. Not on
  a passkey card, a card with `fields` or pages (there ⌘↵ sends those), nor while the reply box holds text.
- **Option + note** (off: a pick never takes the reply box's text; it stays until it is sent or deleted. The server still reads `note`): when the reply box had text, the options read "EU + note"; a click sends `{ text: reply, note }`
  and empties the box. Without text a click sends the reply alone.
- `multi: true`: checkboxes next to the options and "Send N" (⇧1–9, ⇧↵ on the web), as before.
- **Explain**: a "?" next to every option and next step (web: shows on hover or focus, always on touch screens; also ⌥1–9; iPhone: always visible, also long-press).
- **No text field inside the card.** A card with `input` (or without options) puts the reply box into answer mode: its
  placeholder becomes the card's placeholder (else "Your answer…"), the web opens and focuses the reply box.
- Remind options: one row of small bell chips under the options ("🔔 Fri 9:35"), not big buttons.
- Commands, the server-browser button, links and media stay on the card, compact. Commands run from both clients
  (`card-command`); secret commands only on the web (they need the terminal).
- **Several questions** (`more` on ask_user, web/multiask.ts; iPhone `MultiAsk.swift`, Android `MultiAsk.kt`, the same cases in web/multiask.cases.json): one page per question with "‹ 1 of 3 ›"
  in a grey head, radio buttons (or tick boxes with `multi`), Other with a text field, Skip, and Next / Submit (⌘↵).
  Number keys pick on the shown page. Nothing goes out before Submit; then one message lists each question with its
  answer ("(skipped)" for a skipped one). The orchestrator never answers such a card. The phone apps show the same pages (Other with its text field, Skip,
  Next / Submit), without the keys.
- **Next-step box** (`offer` on ask_user; web for now): one optional follow-up as a small box like Claude's: the
  recap (`context`, muted), the question, the action as the primary button (⌘↵, 1) and "Not now" (2, and the ×),
  which Taskdesk adds and which tells the agent no. The orchestrator never answers it. Phones show it as a normal card.

### Cards that close by themselves (sign-ins)

A card that waits for a step Taskdesk can check answers itself once the step worked, so the person does not have to
come back and click "Signed in" or "Done" (`server/cardwatch.ts`). The card's own button stays as the fallback.

- `watch` (ask_user): a shell command that exits 0 once the step worked (`gh auth status`, a curl with the new key, a
  token file). Taskdesk runs it as the person in the chat's folder every 10 s for 3 h while the card is open (20 s per
  run; only for chats on this machine, other places are refused at the call).
- `browser` (ask_user, server): Taskdesk watches the chat's server-browser tab. Once it showed the card's page or a
  sign-in page (identity providers, login, consent and 2FA pages) and then stays off them for two checks in a row (a
  callback or "success" page counts as off), the sign-in is through.
- Neither given: Taskdesk derives a watch from the card itself for steps it can check, and only fires on a positive
  check. Never for a card that asks for a choice or values: one with options, a form (`fields`), several pages
  (`more`), a request for a written answer (`input`), a next-step offer, tick boxes (`multi`) or an approval.
  - `taskdesk secret set [--service S] NAME` as every command on the card: the key is stored or replaced after the
    card came up (seen in the key store's list; the value is never read);
  - a connector sign-in or key (shared servers; a link to Settings › Connectors, `taskdesk login <name>`, or a card
    with a sign-in phrase that names a connector): the connector was seen signed out, expired, missing or with a key
    missing (or failing two reads in a row) while the card was open and works now with all its keys stored, or its key
    was stored since and none is missing;
  - an AI provider sign-in (its own sign-in command on the card, or a link to Settings › AI providers and its name):
    the provider was seen not signed in while the card was open and is now, read from Taskdesk's account and key
    lists only (no key value, no network). Sign-ins Taskdesk cannot see that way (Codex with ChatGPT, Antigravity
    with Google, ACP agents) need the agent's own `watch`;
  - a sign-in link on the card (server): the chat's server-browser tab was on that site's sign-in page and then left
    the sign-in pages, as with `browser`.
- Either way the card is answered and the agent gets a message that says what Taskdesk saw; it checks the result and
  goes on, or puts the card up again.

### Approval cards (passkey)

A card with `approval` ({url, label, check, expires | minutes}, ask_user; `server/approval.ts`) waits for the person's passkey on a page of
another site: a production guard, a release OK, a shell window. The passkey belongs to that page's origin, so Taskdesk
cannot sign itself; the page opens in a window of its own on the device the person uses.

- Head "Needs your passkey" with a lock. A box: "<label> waits for your passkey", one button **Approve with passkey**
  (web: number key 1 after the commands) and the page's host. The card also gets an option **Approved** (not drawn as
  the recommendation): the fallback when there is no `check` or it is slow.
- Where the page opens: web in a browser: a popup window (`web/approval.ts`); desktop app: a small Chrome app window
  (`electron/approval.cjs`: Electron has no iCloud Keychain passkeys for other sites, Chrome has; Apple's sign-in sheet,
  ASWebAuthenticationSession, hands the page to the default browser too). Chrome opens it behind the Taskdesk window,
  so the app raises it (`frontScript`) and first closes a window of the same request from an earlier click; iPhone: Safari's
  in-app view as a sheet (`ApprovalButton` in `Dock.swift`, SFSafariViewController: Safari's passkeys for that origin).
  The card shows on every device, so the person approves where they are.
- Closes by itself: while the card is open Taskdesk asks `check` (every 5 s for 3 h, then every minute); a 2xx answers the card
  (`approval.done`), the agent gets a message and goes on, and the window this device opened closes again (desktop app: the
  Chrome window on that page; iPhone: the sheet). The folded card reads "✓ Approved with your passkey".
- The site's request has a life of its own (a production guard's shell request lasts an hour), and a card tapped later
  would open a page with nothing to approve. The agent gives `expires` (ISO time) or `minutes` when the site says how long
  a request lasts, and a `check` that answers **410 Gone** says the request ended. Taskdesk then marks the card
  `approval.expired` (an activity row, no message to the agent: a new request now would run out too while nobody looks).
  The card stays open; every client turns the passkey button off and says "The request expired at 09:00", and the
  window this device opened closes. Every approval card has a second option **New request** (also without `expires` or
  `check`: the person sees an empty page and taps it): it asks the agent for a fresh request and a new card. While the
  request is valid the hint says "valid until 09:00". `check` is asked every 5 s for 3 h, then every minute while the
  card is open.
- The lists show a "Passkey" badge (`Task.approval`, kept by `syncAsking`); the push says "<label> waits for your
  passkey" and has no one-tap answer. The orchestrator never answers such a card.

### Done card in the dock

- Head "✓ Done" (iPhone; the web has no head line). Summary clamped to 3 lines with "more".
- To-dos as a checklist (tick = `todo`). They never block anything.
- The next steps as one list, like the classic cards: each a full-width row with its description (a step that starts
  a new chat has the tag "New chat" and leaves this chat open: Archive stays its own click), the first one dark (the recommendation), a "?" next to each; with two or more, boxes to tick several
  and "Send n together". **Archive** below (E on the web), dark when there are no next steps; on the web in one foot row with the reminders and links.
- Remind steps: bell chips. Links: chips.
- A done card comes only when the work is shipped (Archive is on it): a question answered, a decision to build
  nothing, or the change merged and live. `report_done` refuses while a GitHub PR it names is still open
  (`server/prcheck.ts`, the person's own `gh`; an unknown state never blocks) and tells the agent to merge it, or to ask
  for the merge on a question card; the agent's instructions and the orchestrator say the same (`agentAppend`,
  `orchestratorSystem`).
- Archive with open to-dos: archives; the to-dos stay in Your to-dos (`Task.openTodos`). Archive's tooltip says so.
- A normal reply folds the done card into the chat (one line) and the dock goes away while the agent works. A side
  question or an Explain does **not** close it: it stays open, folded to its line below the answer (see "The open card
  folds" above).

### Taskdesk suggests (proposals)

A compact card in the dock: icon, "Taskdesk suggests", the question (up to 3 lines), for a bug offer the first line of
its context (2 lines), then the buttons: the first option as the main button, the last one (Not now, Keep separate,
Stay here) quiet on the right, options marked `more` in a ⋯ menu (`proposalButtons` in `web/dock.ts`). Every option keeps
its key 1–9 on the web, also the ones in the menu. No Explain, no note. After a choice the client shows what happened ("Split into its own chat", "Merged").

A Bot takeover offer (proposal kind `takeover`, `server/handover.ts` `syncOfferCard`) is such a card in the Bot's chat
with **Take it over** / **No**, shown only to the person the Bot is offered to (`proposalShown` in `web/takeover.ts`,
cases `web/takeover.cases.json`, run by the web, iPhone and Android): for everyone else it is not in the chat at all, and
it puts the Bot in nobody's Needs you. It closes by itself when the offer ends.

## 2. Questions

Questions and answers stay in the chat on every client (web, desktop app, iPhone); there is no Questions sheet or column.
Since 01.12.2026 this is the only mode (it was the "Lean mode" setting before; the setting, the `answer` tool and its
Answer cards are gone):

- the agent answers questions, Explain clicks and replies in plain chat text, like Claude Code itself; cards only for
  Needs you (`ask_user`) and Done (`report_done`) (`agentAppend` in `server/prompts.ts`). Old `answer` events read as
  plain agent text (`normalizeEvent` in `server/store.ts`);
- a card is the final answer of its turn: the agent writes no chat text before it that the card repeats, only what the
  card does not hold (often nothing). A question the person asked is answered in the chat first; the card then holds
  only what comes next;
- a plain-text turn after a message that asked something (a `?`, or an Explain click) waits under Needs you at once,
  with no orchestrator: its open question or done card stays, else as a reply (`runner.ts`);
- any other plain-text stop still goes to the orchestrator, which is told that plain text is a normal reply: it sends
  the agent on only when it clearly stopped in the middle of work. When it escalates, Taskdesk puts up no card of its
  own: the text waits as a reply;
- the reply box sends `continue`;
- whenever the agent is idle (the chat waits for the person, whatever its last turn was: a reply, also one that asks
  something like "Which demo do you mean?", a stop, an error, a card that is not shown) and no card is open, the agent's
  last text gets a small Archive under it (web `replyArchiveOf` in `dock.ts`, iPhone `replyArchive`, Android
  `Cards.replyArchive`): such chats often just end there, and the person can always end a chat in one click. An open
  question card keeps the place to itself. E archives too, and the header's Archive is always there (web: in the quick
  actions, or as its own icon with Later when the header is narrow or on a phone, `head-compact`).
- a question in the reply box (`continue`, with a "?") that the agent only answers: the chat goes back to its done card
  and the service stamps the message `asks`, so every client keeps the done card open under the answer (like Explain).

## 3. Needs you flow

After a decision in a chat (an option, a next step, a proposal, Archive, a reminder) every client stays in the chat: the toast has a **Next chat** button (web: →) that opens the next chat that needs the person. The iPhone has
a setting on the device, "Open the next chat after a decision" (off by default), that opens it **at once** instead; the web and the desktop app have the same switch, by the same name, for a chat that is put away (off by default, per device: Archive, a merge or a reminder opens it at once, a chat that goes on stays open). Off is the default on every device, so the person sees what they just decided and can press Undo. The chat's row leaves Needs you at once (only the chat stays open). The call never waits (no waiting bar, no waiting for the network: the call runs behind the screen). A toast
says what happened ("Sent", "Archived", "Back Fri 9:35"), with **Undo** when the action has one (Archive, reminder).
Next = the chat in Needs you that waits longest (oldest `updatedAt`), not the current one. Nothing left: back to the
list (iPhone) or stay (web), with "Nothing else needs you". A call that fails after the screen moved on shows as an
alert (iPhone) or a toast (web).

## 4. Now line

`Task.now` (server/now.ts): while a chat works, what it does right now ("Running the tests", "step 4 of 6").

- Web: the sidebar row's second line (green dot) for working chats; next to the title in the chat header.
- iPhone: the list row's preview line for working chats; the "Working…" line in the chat says it too, with **Stop**.

## 5. Your to-dos

`Task.openTodos` of the person's own chats (also archived ones): one list.

- Web: one "To-dos" row in the sidebar with the counts; it opens the To-dos page (`#/todos`, G T, docs/todos.md), where each row has a checkbox (tick = `todo` with `index: i`), the text and the chat's title (click opens the chat).
- iPhone: a list chip "To-dos n" with the same rows.

## 6. Lists

- Web sidebar: **Needs you · Working · Later · Archive · Scheduled** (+ the To-dos row).
- iPhone: the standard tab bar **Chats · Bots · To-dos · Settings** (a SwiftUI `TabView`, so the system places it:
  at the bottom of an iPhone, in the side strip at the right edge of the iPhone Duo, together with the navigation bar's
  buttons; Apple's Duo guidelines adapt only standard bars). New chat is the compose button in the Chats page's bar,
  as in Mail and Notes. On Chats, the list of
  grouped rows with one row of three tiles below it, **Later · Scheduled · Archived**, each opening its list with a
  way back (swipe: Archive, Remind 1h). Active is Needs you with Working below it (a section head over each when both have
  chats), so nobody switches between two tabs; its count is what needs the person. Settings › "Show working chats separately"
  (each person's own, `workingChip` in settings.ts, off by default) shows **Needs you · Working** as two segments
  instead of Active. An open chat: back chevron, Later (clock) and Archive as small buttons in the top bar, and at the
  bottom only the big reply box (paperclip inside) and the mic.
- Web at phone width (≤ 700 px, `phone` in App.tsx): the same layout, one page at a time: the list with a large title,
  segmented **Needs you · Working · Archive · Later · Flows**, grouped rows and the bottom bar; the chat with a back
  chevron, Later and Archive top right, and the reply box with the mic below.
- One standard `NavigationSplitView` for every width, in the system's own style (`.automatic`) with the system's own
  sidebar button (Apple's iPhone Duo guidance: split views are fully adaptive, "tiled and as overlays"). Regular width
  (the open iPhone Duo, an iPad): held across, the list in the first column and the open chat in the second;
  held upright, the chat full screen and the list as an overlay that the sidebar button opens and that closes once a
  chat is picked. While the Duo is partly folded the system keeps the columns clear of the fold. No checks of the
  device type, the orientation or `UIScreen.main` for layout (Apple: size classes and the scene instead). The server browser opens in the second column and the chat moves to the first; Done
  brings the list and the chat back. The closed Duo and an iPhone: the system collapses the same split view to one
  page, the chat pushed over the list; the tab bar stays (it does not shrink on scroll). Never two different
  navigation views swapped by width or pose: each swap threw away the bars that own the chat's buttons, and on the
  Duo they were left behind as empty glass circles at the bottom (#464 brought the swap; #546 and #563 patched single
  triggers and it came back). `scripts/duo-poses.sh` (Mac, Duo simulator) folds, unfolds and partly folds around an
  open chat and the ways it closes, and checks that nothing is left behind: run it after every change to the chat
  pages' navigation or bars.
- iPad: the same two columns, and one page in a narrow window (Slide Over, a third of Split View, a small Stage
  Manager window); the same split view collapses and expands as the window crosses the size-class line. The chat
  and its reply box keep a readable width (`Readable.width`, 820 pt) in the middle of a wider column. A keyboard:
  ⌘1–⌘4 the tabs, ⌘N new chat (new to-do in To-dos), ⌘R refresh, ⌃⌘S show or hide the list (the system's), ⌘↵ send, ⌃⌘A
  archive (holding ⌘ lists them). A pointer: the app's own buttons highlight under it, and a right click on a chat row
  offers the swipe actions (Remind in 1 hour / Unremind, Archive / Unarchive). Files and pictures dragged onto a chat
  attach to the reply, as a paste does. One window (no second window of the app).
- A row in Needs you: title; one preview line (the open question, "Recommended: …", or the done summary); kind and age.

## 7. Limit row

A chat that waits for a usage limit, an expired Claude login, a failed turn or a removed provider (`pending: "limit"`,
with `limitLogin`, `limitFailed` or `limitRemoved`) shows one row at the end of the chat, on the web and in the phone
apps: "The Claude account hit its usage limit. Switch the account and the chat goes on." with **Switch account**, or
"The Claude login expired. Sign in again (or switch the account), then reply to go on." with **Sign in again**. After a
failed turn it says "{provider} could not finish the turn. Taskdesk goes on when another subscription has room." and
the chat list row shows "!" and "Turn failed"; for a removed provider "{provider} was removed. Pick another model to go
on." and the row keeps the gauge with "No model". The web opens ⇧A; the phone apps open their account list: "Use this account" puts it first
(`POST /api/accounts/switch`), "Sign in again" on a rejected login starts Taskdesk's automatic re-login
(`POST /api/accounts/:id/relogin`, shared server). These two are the only account changes the phone may make
(`allowed` in `server/mobile.ts`).

## Web: what the spec left open (decided in the web PR)

- Up next names what happened: "Sent", "Archived", "Back Fri 9:35" (a reminder), "New chat started", or the
  proposal's outcome ("Split off into a new chat"). Decisions on cards, Archive, reminders and a typed reply that
  answers a waiting chat show it, for 8 s, with "Next chat" (→) while another chat needs the person. Nothing jumps. Z undoes. With nothing left the web stays where it is.
- Number keys in the open card follow the order on the card: the commands, then the options that are not reminders; remind
  options and links have no number. On the done card the steps are numbered 1… in list order.
- The reply box still opens on ↵ (it opens by itself for a card that wants text). Option + note works with the box
  open (click) or closed with its draft kept (esc, then 1–9).
- The To-dos row sits under Later and Scheduled in the sidebar. A working chat's Now
  line replaces the row's folder line while it works.

### Decision stack on the web

`web/Stack.tsx` draws the stack's waiting card as the last thing in the chat (`OpenCards` in `Dock.tsx`, when no question card is open; `dockOf` in `web/dock.ts` picks it with `openStackOf`), with a compact footer (`Explain` W, `Custom Instructions` ⌘I (Ctrl+I), `Undo` Z once a card of the stack is decided, and `Overview` B on the left, `Back` ← and `Skip` → on the right) and the card state squares below it. Keys: 1–9 pick (the server checks `rev`), W the prepared plain words and risks, ⌘I (Ctrl+I) custom instructions (↵ sends them to the agent, or picking an option attaches them as a note; ⌘I again closes the field and empties it, so no hidden text goes with a pick; the options say "+ instructions" while the open field has text). The iPhone and Android apps have the same `Custom Instructions` button in the card's foot, with the same field, Send and attach rules, → the next card and ← the previous card (including decided cards, wrapping at both ends), B the overview of every card with its state, Z undoes the last pick (`record` in `web/undo.ts`). Skip moves a waiting card to the end of the queue used after a pick. The focused side-panel tabs keep their arrow navigation. While the stack is open, Next chat in a toast remains a button. Where the stack was put up, the chat shows one line with the counts (`StackRow`), a click shows the overview. The order rules are `web/stack.ts`, with the cases in `web/stack.cases.json` that the phone apps run too.
