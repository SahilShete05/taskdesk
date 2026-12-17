---
paths:
  - "server/stack.ts"
  - "server/stackflow.ts"
  - "server/tools.ts"
  - "server/cardqa.ts"
  - "server/cardqaflow.ts"
  - "web/CardQA.tsx"
  - "web/stack.ts"
  - "web/Stack.tsx"
  - "ios/Taskdesk/Stack.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/Stack.kt"
---

Decision stack (docs/cards.md "Decision stack"): the `decisions` tool (`server/tools.ts`) puts many prepared decisions up as one `stack` event; the pure rules (add, update, withdraw, order, status, pick with `rev`, undo, when picks go out) are `server/stack.ts`, the effects (the event, the 5 s grace and bundling, `Task.stackDue` across restarts, the message to the agent through runner.ts `send` as a system message, `stackUnfinished` for report_done) `server/stackflow.ts`. `flushStacks` sets the timer for the picks still waiting before it awaits `send`, which can take the agent's whole turn: a pick made in that turn sets its own timer, and a `scheduleFlush` after the send with the old `now` would push it back by the turn (#2817). The person picks with `stack-pick` / `stack-undo` (`routes/tasks.ts`, never an agent; the phone listener allows both). A waiting stack makes `Task.asking` true (`waitsOnCard` in `store.ts`), so `web/view.ts` needs no change; a turn that ends while cards wait skips the orchestrator (`stackWaitsIn` in `runner.ts`). The stack is not "one open card": `ask_user` never closes it. Cards may carry `media` + `captions` (before and after; validated in the tool like ask_user media) and `qa`, the person's questions (`stack-ask`) with the agent's `card_answer` answers (`server/cardqa.ts`, `server/cardqaflow.ts`; docs/cards.md "Questions on a card"); a card with an open question waits at the end of the queue (`queueOf`). On a shared server a teammate who may read the chat may load the `media` of its cards and of the answers on them, never a path that only stands in a card's text or links, an answer's text, a question or a decision's note (`mentionsOf` in `server/routes/media.ts`, test `server/mediaaccess.test.ts`). Tests `server/stack.test.ts`, `server/stackflow.test.ts`, `server/cardqa.test.ts`.

See also: `cards-web`, `cards-iphone`, `questions-plain-answers`.

A card's texts, the stack's title and its closing reason are cut at their limits with `clip` of `web/imagerefs.ts` (`clean` in `server/stack.ts`): never half an emoji, which Node writes as a lone `\ud83d` and the iPhone's JSON decoder refuses for the whole chat. The page row's label, a visual's title and the "Closed" row of a card (`server/tools.ts`) do the same. Test in `server/stack.test.ts`.

Closing a stack (× on the card) is optimistic on web, iOS and Android: web patches the stack event as closed through `useOptimisticEvents().patch` (optimistic.ts), iOS through `ChatModel.closedStacks` (`Stacks.applyingClosed`), and Android through `Store.closedStacks` (`Stacks.applyingClosed`), so the card leaves at once and the next open card (a proposal, the done card) shows; `stack-close` runs behind, and a refusal takes the patch back (the stack returns) with "Not closed: …" as a toast. Undo reopens it (`reopen: true`). Before, the web card waited for the call and the event's update (a round trip and more over the network), and the phone apps had no close for a stack.

Finished stacks (`done`/`failed`/`withdrawn` on every card) stay visible in the chat as a folded `StackRow` placed at the reply point (right above the `Decisions:` message or at the chat end; `web/chatitems.ts`, `ios/Taskdesk/ChatModel.swift`, `android/.../ChatScreen.kt`). A subsequent `decisions` `add` starts a new `stack` event instead of mutating a finished one (`server/stackflow.ts`), and tail pagination (`server/store.ts` `eventsPage`, `server/routes/tasks.ts` `?folded=1`) carries the newest older `stack` along with `ask` and `done`. Expanding a `StackRow` shows every card's decision (including custom-instruction notes) and lets the person inspect any past card in full (including withdrawn ones) with ←/→ navigation on web, iOS and Android.
