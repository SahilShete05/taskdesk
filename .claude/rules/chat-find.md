---
paths:
  - "web/ChatFind.tsx"
  - "web/find.ts"
---

⌘F in a task: `web/ChatFind.tsx` (the find bar over the chat; CSS Custom Highlight API, no DOM changes; starts at the newest match, ↵ older, ⇧↵ newer, opens folded `<details>`), pure parts in `web/find.ts` (tested); App sends `OPEN_FIND` on ⌘F/Ctrl+F while a task is open.

Find and the sidebar's task search (`byTab` in `web/App.tsx`) fold text with the one search rule (`fold` in `web/find.ts` is `web/search.ts` `fold`, docs/search.md): case and accents do not count, ß is ss, a Turkish İ or ı counts as i. Folding can change the length (ß → ss), so find works on `matchRanges` (start and end in the original text, through `foldMap`), never on start + query length.
