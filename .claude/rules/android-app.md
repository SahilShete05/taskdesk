---
paths:
  - "android/**"
  - "server/fcm.ts"
  - "android/app/src/main/java/dev/taskdesk/mobile/ViewRule.kt"
  - "web/view.cases.json"
  - "android/app/src/main/java/dev/taskdesk/mobile/Dock.kt"
  - "web/dock.test.ts"
  - "android/app/src/main/java/dev/taskdesk/mobile/MultiAsk.kt"
  - "web/multiask.cases.json"
  - "android/app/src/main/java/dev/taskdesk/mobile/TodoRules.kt"
  - "web/todos.ts"
  - "android/app/src/main/java/dev/taskdesk/mobile/secure/**"
  - "scripts/onepassword-sdk-android.sh"
  - "android/app/src/main/java/dev/taskdesk/mobile/vault/**"
  - "android/app/src/main/java/dev/taskdesk/mobile/ui/Protected.kt"
  - "server/vault.ts"
  - "android/app/src/main/java/dev/taskdesk/mobile/vault/Passwords.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/ui/Passwords.kt"
  - "server/pwstore.ts"
  - "android/app/src/main/java/dev/taskdesk/mobile/autofill/**"
  - "server/pwstore.cases.json"
  - "android/app/src/main/java/dev/taskdesk/mobile/MeshNode.kt"
  - "mesh/mobile/**"
  - "scripts/mesh-android.sh"
  - "android/app/src/main/java/dev/taskdesk/mobile/LiveBrowser.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/ui/LiveBrowserScreen.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/LiveVideo.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/DemoLive.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/Live.kt"
  - "android/play/**"
  - ".github/workflows/android.yml"
  - "android/app/src/main/java/dev/taskdesk/mobile/IssueRules.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/ui/IssuesScreen.kt"
  - "web/issues.ts"
  - "android/app/src/main/java/dev/taskdesk/mobile/FileNames.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/ui/SharePickerScreen.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/ui/PairScreen.kt"
  - "web/paircode.ts"
  - "web/paircode.cases.json"
  - "server/paircodes.ts"
---

`android/`: the Android app (Kotlin + Jetpack Compose), the iPhone app's features in phases (docs/android.md is the guide, docs/maintainers/android.md the plan). Same phone listener and allowlist as the iPhone; push through FCM next to APNs (`server/fcm.ts`, `Device.platform: 'fcm'` in `push.ts`; key `TASKDESK_SECRET_FCM_KEY`). Its `ViewRule.kt` runs every case of `web/view.cases.json` too (`ViewRuleTest`), its `Dock.kt` (cards, phase 2) the cases of `web/dock.test.ts` (`DockTest`, including an empty voice message leaving the done card open), its `MultiAsk.kt` (a card with several questions, `more`: pages with Other and its text field in `ui/Cards.kt` `PagedQuestions`) the cases of `web/multiask.cases.json` (`MultiAskTest`), its `TodoRules.kt` (phase 3: to-dos, voice, attachments, media, Bots, usage, offline cache) the rules of `web/todos.ts`: change them together. Phase 4 (Protected): Keystore keys behind `BiometricPrompt` (`secure/`), protected connectors, computer guard, website logins (1Password SDK in a WebView, `scripts/onepassword-sdk-android.sh`) and SMS codes (SMS User Consent API) in `vault/` and `ui/Protected.kt`; `GET /api/vault?platform=android` gives it its own OAuth redirects (`providers(env, platform)` in `vault.ts`). Taskdesk's own vaults on the phone (docs/passwords.md "On the phone"): Settings › Passwords and keys (`vault/Passwords.kt`, `ui/Passwords.kt`; the phone listener's `/api/vault/passwords`, `phoneVaultsOf` in `pwstore.ts`, the same answer the iPhone reads) and Taskdesk as the phone's autofill service and Credential Manager provider (`autofill/`, every fill behind the approval in `FillActivity`; a page's address counts only from a browser of `PwMatch.BROWSERS` signed with a key that `res/raw/privileged_browsers.json` names for it, `PwMatch.signedBrowser`, else the app is named instead; tests `PasswordsTest` with `server/pwstore.cases.json`). The Taskdesk network without Tailscale: `MeshNode.kt` runs the gomobile `.aar` of `mesh/mobile` (`scripts/mesh-android.sh`), `Pairing.parseJoin` takes `taskdesk://join` (a `taskdesk://join` or `pair` link opened from outside, MainActivity's `handle`, never pairs by itself: "Connect to this Taskdesk?" names the server, `Pairing.offer`, like the iPhone's alert; `PairingTest`), `Api` goes to its local proxy with `X-Taskdesk-Net` (docs/android.md). Tailscale transition (TAS-298, note `taskdesk-network-mesh`): a pairing over Tailscale (`Pairing.overTailscale`) shows `ServerInfo.tailscaleNotice` (`TailscaleNote`, `ServerInfoTest` runs the cases) above the task list and at the top of Settings › Environments › Connection; the pair screen offers only the phone code, typing it by hand and pasting a link (no host/token fields, no tailnet hint), while a scanned or pasted `taskdesk://pair` link still pairs until the Tailscale code goes. Phase 5: the server browser's live view (`LiveBrowser.kt` the connection, `ui/LiveBrowserScreen.kt`, `LiveVideo.kt` WebRTC in a WebView with a fallback to frames, `DemoLive.kt` for the demo; the pure rules in `Live.kt`, tested in `LiveTest`), opened full screen from the Chats top bar (globe), Settings › Agent browser and the card's button (no Browser tab since the Bots tab came); Play listing assets in `android/play/`. CI: `.github/workflows/android.yml` (debug APK as the artifact). Its To-dos tab (`IssueRules.kt`, `ui/IssuesScreen.kt`) ports the rules of `web/issues.ts` (`IssueRulesTest`). A new task opens with the app's own id before the server has it: `Store` sends no `seen` while it is starting (after that every list load marks the open chat's task read while it has news, `Unread.seeOpen`, so a task started on the phone does not turn bold with its first answer), a 404 for it counts as "not there yet" for 2 minutes (`NewTaskRules.notYet`), and an error line a read left goes with the next read that works (`afterGoodRead`; #1106). Pairing, the demo and unpairing reset `me`, the error line, the chat, to-dos and Bots (`resetList`). Shared and picked files get their names from `FileNames.kt` (the provider's `DISPLAY_NAME`, asked when the share comes in; else `image.png`-style from the MIME type, never a gallery's bare MediaStore id; `FileNamesTest`): "Share to…" (`ui/SharePickerScreen.kt`: `TaskListScreen` with a `ListPick`, so the list's segments, Bots and Mine/Everyone with New task on top and a search, `ShareTargets.kt`; the first image's thumbnail like the iPhone's SharePicker), the composer's chips and the upload.

Share links and server pages (docs/mesh.md "Pages and links"): `NetLinks.kt` runs `web/netlinks.cases.json` (`NetLinksTest`); `LinkOpening` routes every link through it first (MainActivity's hook); shares load in `ui/PreviewScreen.kt` at `https://<id>.share.taskdesk.invalid` through `Api.shareFile` (GET/HEAD only: `shouldInterceptRequest` has no body), a port link is shared first (`Api.sharePort`), deep links `taskdesk://netshare/<id>` (manifest).

Typing the code by hand (docs/phone-setup.md "Type the code"): "Type the code instead" on the pair screen and the setup's J1 (`TypeCode` in `ui/PairScreen.kt`) takes the server's address and the 12-sign code that Add phone and ⇧I show under the QR code (web `TypeCodeRow` in `GetPhoneApp.tsx`, `short` of `POST /api/mesh/join` kind phone, made by `server/paircodes.ts` only while the server's own sign-in address listens and was reached from outside, else `shortPort` and a hint to open it; one open code per person, gone once its network key is used (`keyUsed` in `mesh.ts`) and when the box or ⇧I dialog closes, `DELETE /api/mesh/join`). `PairCode` in `Pairing.kt` runs the rules of `web/paircode.ts` (cases `web/paircode.cases.json`, `PairCodeTest`: change them together): code typed any case, with or without dashes/spaces, O→0, I/L→1; a bare IPv4 address becomes `<ip>.sslip.io`, port 8444 by default. It asks `GET https://<address>/pair/<code>` (public sign-in listener, `signinreturn.ts`; single use, 30 minutes, 10 wrong tries per address (IPv6 per /64) per 10 minutes, then 429 with Retry-After; no global limit, so nobody locks others out; no redirects followed) and pairs with the returned link only when its control host is the typed address (`PairCode.answer`); a plain 404 (a server without the route) says to scan or paste instead. A `taskdesk://` link typed into either field is used as it is. The iPhone app has no typed code yet (it pastes the link).

Notification taps go through `MainActivity` and `Store.openNotification` once, after any confirmation and server switch. The active list excludes archived tasks, so a missing row needs the single-task route before opening its chat.

See also (notes that name the same files; read them before you change shared rules): `http-server-routes`, `cards-iphone`, `cards-web`, `connectors-asks-you`, `password-manager`, `todos-issues`, `view-lists`.

Main navigation (like the web's phone layout and the iPhone): bottom tabs Chats · Bots · To-dos · Settings (`MainActivity.kt`, `Store` tabs). Chats is the active list (Needs you + Working; with the Working chip on, a Needs you · Working switch) with one row of three tiles under it, Later · Scheduled · Archived (`ViewTiles` in `ui/TaskListScreen.kt`), each opening that list on a page with a back arrow. Bots (`ui/BotsScreen.kt`) is the folder tree of the active Bots by project (`bot.company`) and subfolders (`bot.unit`, up to 3 levels; `tree`/`flat`/`rows` in `Bots.kt`, `BotTreeTest`), folds kept in SharedPreferences, Ended Bots at the bottom.

A reply that fails after a server switch goes back to the sending server's saved drafts (`ServerFiles.restoreReply`), keeping newer text and quotes there. The old composer's callback must not write into the new server's live preferences. Removing the original server discards its drafts, including late failures. Tests in `ReplyFailureTest` switch away and back with the same task id on both servers.
