# Search

Every list in Taskdesk that can be searched (chats, to-dos, the archive, connectors, notes, passwords, models,
templates, languages, keys, snippets, sites, emoji, …) searches the same way and looks the same, on the web and
desktop app, the iPhone and iPad, and Android. Change the three apps together.

## Matching: one rule

The rule lives in `web/search.ts`. `ios/Taskdesk/SearchMatch.swift` and
`android/app/src/main/java/dev/taskdesk/mobile/SearchMatch.kt` are ports of it. The cases are in
`web/search.cases.json`, and all three apps run every case: `web/search.test.ts`, iOS `SearchMatchTests`, Android
`SearchMatchTest`. A change to the rule changes the three files and gets a case.

- **fold(text)** ignores case and accents. Unicode NFD with the combining accents (U+0300 to U+036F) taken off,
  plus the letters that do not come apart: ß/ẞ → ss, æ → ae, œ → oe, ø → o, ł → l, đ/ð → d, þ → th, ı/İ → i,
  final ς → σ. Then lower case. Every whitespace becomes a plain space. Kana voicing marks and Hangul stay as they
  are. `foldMap` keeps the way back to the original text, so a highlight lands on the original letters (the "ss"
  of "ß" marks the ß).
- **terms(query)** cuts the folded query at whitespace. A "quoted phrase" (also “…” or „…“, as phone keyboards
  type them) is one term. An empty query has no terms and filters nothing: everything shows.
- **matches(fields, query)**: every term is in at least one of the fields. Word order does not count: "deploy mac"
  finds "Mac deploy flow". A quoted phrase matches across a run of whitespace.
- **score(fields, query)**: null when it does not match, else lower is better. 0 the first field is the query,
  1 the first field starts with it, 2 every term starts a word of the first field, 3 every term is in the first
  field, 4 every term starts a word of some field, 5 found anywhere. A word starts after anything that is not a
  letter or a digit. Pickers and palettes rank by it (`rankBy`); lists that have an order of their own (chats,
  to-dos, the archive) keep it and only filter (`filterBy`).
- **highlight(text, query)**: the merged [start, end) ranges of every term in the original text, in UTF-16 units
  on every platform.

Searches with extras keep them, but use `fold` and `terms` underneath: the Inbox's operators (`from:`,
`subject:`, `is:unread`, …), Settings search's typo tolerance and its index (`web/settingssearch.ts`), ⌘F in a
chat (`web/find.ts`). The omnibox and the browser's address bar are address bars, not list search, and keep their
own behaviour. The server's archive search (`server/tasklist.ts`) uses the same terms and fold, so the phones and
the web find the same archived chats.

## The field: one per platform

- **Web and desktop**: `SearchField` from `web/ui.tsx` (`web/ui/SearchField.tsx`, styles in
  `web/css/search-field.css`). A magnifier on the left, `type="search"` without the browser's own ×, a clear
  button (×, "Clear search") while it has text, Esc clears the text and a second Esc leaves the field, the page's
  `/` key shown on the right while it is empty (`shortcut="/"`). `size="sm"` (32 px) in page headers and
  toolbars, the default (36 px) in dialogs and forms (docs/ui.md rule 1a). Never a hand-made search box.
- **iPhone and iPad**: `SearchField` in `ios/Taskdesk/SearchField.swift`, pinned at the top of the page with
  `.pinnedSearch($query, prompt: tr("Search to-dos"))` (`.safeAreaInset(edge: .top)` on the page background, and
  `.scrollDismissesKeyboard(.immediately)`). An inline field, not `.searchable`: no system search controller, so
  nothing dims or blurs the page and no Liquid Glass capsule stays behind on the Duo (#2712). Return (Search)
  puts the keyboard away, a hardware keyboard's Esc works as on the web. A tab switch or a Duo posture change
  clears every field (`SearchFieldReset`).
- **Android**: `SearchField` in `ui/SearchField.kt`, pinned above the list (not inside it). Leading search
  icon, trailing clear, single line, the keyboard's Search key puts it away, theme colours only.

## Words

The placeholder is "Search" and the page's noun, in sentence case, without "…" and without a key: "Search chats",
"Search to-dos", "Search settings", "Search notes", "Search passwords", "Search models", "Search services",
"Search languages", "Search keys", "Search templates", "Search sites", "Search emoji", "Search snippets". With a
count is fine: "Search 214 services". Every new string gets its German in the i18n files of the web
(`web/i18n/de/search.ts` and the page's area) and both phones (`i18n-de-search.json`, `de-search.json`), so
`node scripts/i18n-scan.mjs` and `node scripts/i18n-phone-scan.mjs` report nothing.

## Nothing found, and highlights

A searched list with no match shows `SearchEmpty` (web), `SearchEmptyView` (iPhone) or `SearchEmpty` (Android):
"No <things> match “<query>”." and a Clear search button. Every searched list marks the matched terms in the row
titles it shows: web `<Highlight text query />` (a `<mark class="search-hit">`), iPhone
`Text(title, highlighting: query)` (an `AttributedString`), Android `highlighted(title, query, searchHitColor())`
(an `AnnotatedString`).

## Leaving a page

On the phones, leaving a page clears its search. The web keeps each page's search as it does today.
