---
paths:
  - "web/App.tsx"
  - "web/Chat.tsx"
  - "web/Panel.tsx"
  - "web/NewSession.tsx"
  - "web/dialogs.tsx"
  - "web/sidehide.ts"
---

The desktop sidebar saves hidden rows on this device (`web/sidehide.ts`). Settings › App › Sidebar lists Later and Scheduled with switches (To-dos has its switch under Settings › To-dos, and Inbox under Settings › App › Advanced; iPhone and Android store the same device-local flags in `SideHide.swift` / `SideHide.kt`, hiding the corresponding tiles and tabs). Bots are not a sidebar row: Settings › Chats › Show Bots (the person's own, on all devices, `caps.bots`) is their one switch, and every client reads only `caps.bots`. The switches and command palette use the same hide and restore action.

`web/App.tsx` (shell, keys, footer), `Chat.tsx`, `Panel.tsx`, `NewSession.tsx` (New task: folder chips, the Repeat chip, the composer), `Models.tsx` (the model list cache and labels), `ModelPicker.tsx` (the model picker for all providers: a bar of provider icons on top, search, favourites (the ♥ tab also lists each ready provider's last used model, kept on this device, and its recommended one; the phone apps have the same picker: iOS `ModelPicker.swift` + `ModelRows.swift`, Android `ui/ModelSheet.kt` + `ModelRows.kt`, all three run `web/modelpicker.cases.json`; their logos are made from `web/Logo.tsx` by `scripts/phone-logos.mjs`, checked in `pnpm test`; the phone reads and saves the favourites through `/api/settings/favorites`; the phones show the picked model's options as chips under the list (iOS `ModelOptions.swift`, Android `ModelOptions.kt`, the rules of `modeloptions.ts` with `nextTraits`, all three run `web/modeloptions.cases.json`; the phone sets them with the task action `traits`; New task on both phones opens the same picker from its Model row (Android `ui/NewTaskScreen.kt` `ModelField`, iOS `NewTaskView.swift` `modelField`: Default, Automatic or a model with its options) and starts the task with `provider`, `model` and `traits`, a voice task too (`VoiceOutbox.Item.NewTask`); shots `SHOTS_ONLY=models` 87/88), ⌘1–9, the Reasoning column and Speed/Ultracode for the picked model; the reply box's model button `ModelTrigger`, ⌘⇧M / ⌘⇧E; rules in `modelpicker.ts`, the options per model in `modeloptions.ts`, a task's picks in `Task.traits`, tested), `dialogs.tsx` (also ⇧A accounts and providers), `Onboarding.tsx` (welcome tour), `styles.css`.

On the web and in the desktop app, opening a page in the local browser from chat adds a new tab to the right panel and selects it. Opening the same link again adds another tab with its own page state. Picking a page from inside a Local browser tab opens it in that tab.

Dialog key handlers pass an element inside their dialog to `keyAway` in `web/surface.tsx`. Only the front dialog handles the key. With Settings beside the chat, open Add a provider from ⌘K, press ⌘K again, then Esc. The palette closes and focus returns to the provider search. Settings sections still call `keyAway()` without an element.
