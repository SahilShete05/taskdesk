---
paths:
  - "web/search.ts"
  - "web/search.test.ts"
  - "web/search.cases.json"
  - "web/ui/SearchField.tsx"
  - "web/css/search-field.css"
  - "web/find.ts"
  - "web/tasksearch.ts"
  - "server/tasklist.ts"
  - "ios/Taskdesk/SearchMatch.swift"
  - "ios/Taskdesk/SearchField.swift"
  - "ios/Taskdesk/SearchReset.swift"
  - "ios/TaskdeskTests/SearchMatchTests.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/SearchMatch.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/ui/SearchField.kt"
  - "android/app/src/test/java/dev/taskdesk/mobile/SearchMatchTest.kt"
  - "web/Issues.tsx"
  - "ios/Taskdesk/Issues.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/ui/IssuesScreen.kt"
---

Search (docs/search.md): one rule, one field, the same words on every app. Every search in Taskdesk uses the shared field and the shared rule; no hand-made search box, no own lower-case-and-includes.

- The rule: `web/search.ts` (`fold`, `foldMap`, `terms`, `matches`, `score`, `highlight`, `hitParts`, `filterBy`, `rankBy`), ported to `ios/Taskdesk/SearchMatch.swift` (`SearchMatch.fold/terms/matches/score/highlight/filter/rank`) and `android/.../SearchMatch.kt` (same names). All three run every case of `web/search.cases.json` (`web/search.test.ts`, iOS `SearchMatchTests` via the test bundle in `ios/project.yml`, Android `SearchMatchTest` via the test resources `../../web`). A change to the rule changes the three ports and adds a case. Offsets are UTF-16 units everywhere.
- Lists with their own order (chats, to-dos, archive) filter (`filterBy`); pickers and palettes rank (`rankBy`, `score`). Specialised searches (Inbox operators, Settings search's typo tolerance, ⌘F in `web/find.ts`) keep their extras on top of `fold`/`terms`; the omnibox and address bars are not list search. `server/tasklist.ts` (archive search) uses the same `terms`/`fold`.
- The field: web `SearchField` (`web/ui/SearchField.tsx`, exported from `web/ui.tsx`; `size="sm"` in headers and toolbars, default in dialogs; `shortcut="/"` shows the page's key while empty; Esc clears, a second Esc blurs), with `SearchEmpty` and `Highlight`; iPhone `SearchField` + `.pinnedSearch($q, prompt:)` (never `.searchable` in the main app: it dims and blurs the page and leaves Liquid Glass capsules on the Duo, #2712), `SearchEmptyView`, `Text(_:highlighting:)`; Android `SearchField`, `SearchEmpty`, `highlighted(text, query, searchHitColor())`, pinned above the list.
- Placeholders "Search <noun>" (sentence case, no "…", no key). New strings get German on the web (`web/i18n/de/search.ts` or the page's area) and both phones (`i18n-de-search.json`, `de-search.json`).
- Phones: leaving a page clears its query (iPhone `SearchFieldReset`, bumped by `SearchReset.clear()` on a tab switch or Duo posture change; Android keeps the query in `remember`, not `rememberSaveable`).
