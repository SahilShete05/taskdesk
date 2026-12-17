# Set up Taskdesk (for an AI agent)

Starting from one prompt? [docs/AGENTS-SETUP.md](docs/AGENTS-SETUP.md) is the short path for an AI agent: it installs and opens the desktop app, and Taskdesk's own setup chat in the app does the rest.

**Recommended: run Taskdesk on a server.** This file sets Taskdesk up on the person's own Mac. We strongly advise against that: on your own computer there are far more knobs to turn than you will want, agents stop when it sleeps, and passwords, payments, protected mail, SMS codes and the server browser need a server. On a server the setup runs through in one go: [docs/deploy.md](docs/deploy.md), or section "Server" below. For the full experience, use a server; tell the person this before you start here.

You are a coding agent (Claude Code or similar) on the Mac of a new Taskdesk user. Follow this file from top to bottom and set up Taskdesk so it works for them: the app, the service, Chrome, the connectors and the UI videos. Do every step yourself. Stop and ask the person only for things only they can do (marked **Person:**). Check each step before you go to the next one.

Rules while you work:
- Never type a key, token or password yourself, and never ask for one in the chat. Keys go into the macOS Keychain with `taskdesk secret set <NAME>`; the person types the value in their own terminal.
- Never use `sudo` without asking. Never change files outside this repo, `~/.taskdesk`, `~/.claude` and `~/Library/LaunchAgents/dev.taskdesk.service.plist` without asking.
- At the end, give the person a short list: what works, what they still must do, and the checks you ran.

## Contents

- [1. What the Mac needs](#1-what-the-mac-needs)
- [2. Install Taskdesk](#2-install-taskdesk)
- [3. taskdesk: accounts and connectors (recommended)](#3-taskdesk-accounts-and-connectors-recommended)
- [4. Chrome](#4-chrome)
- [5. Dictation (optional, like Wispr Flow)](#5-dictation-optional-like-wispr-flow)
- [6. Other providers: OpenRouter, Codex, local models (optional)](#6-other-providers-openrouter-codex-local-models-optional)
- [6b. iPhone and iPad app (optional)](#6b-iphone-and-ipad-app-optional)
- [6b1. Android app (optional)](#6b1-android-app-optional)
- [6b2. Windows desktop app (optional)](#6b2-windows-desktop-app-optional)
- [6b3. Linux desktop app (optional)](#6b3-linux-desktop-app-optional)
- [6c. Keep awake (on by default)](#6c-keep-awake-on-by-default)
- [7. First start](#7-first-start)
- [8. Hand over](#8-hand-over)
- [Server: Taskdesk on a Linux server (optional)](#server-taskdesk-on-a-linux-server-optional)
  - [What the server needs](#what-the-server-needs)
  - [Several Claude accounts](#several-claude-accounts)
  - [Server browser (⇧B)](#server-browser-b)
  - [Run on the Mac (⇧D)](#run-on-the-mac-d)
  - [Several people](#several-people)
  - [Optional server scripts](#optional-server-scripts)
  - [Browser exits](#browser-exits)
  - [Backups and restore](#backups-and-restore)
  - [More keys in /etc/taskdesk/env (optional)](#more-keys-in-etctaskdeskenv-optional)

## 1. What the Mac needs

Check each one and install what is missing (Homebrew: https://brew.sh; ask before you install Homebrew itself):

| Tool | Check | Install |
| --- | --- | --- |
| macOS | `uname` is `Darwin` | For Linux server deployment, see [Server setup](docs/deploy.md) |
| Node 22.18 or newer | `node -v` | `brew install node` |
| pnpm | `pnpm -v` | `corepack enable pnpm` or `npm install -g pnpm` |
| ffmpeg (UI videos) | `ffmpeg -version` | `brew install ffmpeg` |
| Google Chrome | `/Applications/Google Chrome.app` | **Person:** install from google.com/chrome |
| Claude Code | `claude --version` | `curl -fsSL https://claude.ai/install.sh \| bash` |
| Claude login | `claude auth status` or `~/.claude.json` has `oauthAccount` | **Person:** run `claude` once in a terminal and sign in |

## 2. Install Taskdesk

Clone this repo anywhere (for example `~/Source/taskdesk`) and run:

```bash
./scripts/install.sh
```

Taskdesk does not run from that clone: the installer makes its own copy in `~/.taskdesk/app` (a clone on the trunk of origin, `scripts/update-mac.sh`) and installs from there, so branches and edits in your clone never change what runs. The launchd job `dev.taskdesk.update` updates the copy every 5 minutes (only merged code; the open app shows "New version ready" top right; an update that restarts the service waits up to 10 min for a moment without a running agent session; log `~/.taskdesk/update.log`). Update now: Taskdesk › Update Now in the menu bar, or `./scripts/update-mac.sh`. Developing Taskdesk itself: `TASKDESK_INSTALL_HERE=1 ./scripts/install.sh` runs your clone instead (live reload; the update job is then off until you run `update-mac.sh` again). `TASKDESK_AUTO_UPDATE=0` keeps the job off.

Forked or cloned it? [Star the original repository](https://github.com/taskdeskdev/taskdesk) to save it to your GitHub stars and help others find Taskdesk.

It checks the tools above, builds the UI, starts the background service (launchd job `dev.taskdesk.service`, http://127.0.0.1:5270), installs `~/Applications/Taskdesk.app` and links the `ui-walkthrough` skill to `~/.claude/skills/ui-walkthrough` (with Playwright's Chromium). Read its output: every line with `!` or `✗` is a step for you.

Check: `curl -s -H 'x-taskdesk: 1' http://127.0.0.1:5270/api/setup` returns JSON. `claude`, `chrome` and `walkthrough` are `true` and `login` is not `null`.

**With a Taskdesk server** (recommended; set one up with File › Set Up a New Server… in the app, [docs/deploy.md](docs/deploy.md)): the Mac connects to it with the server's invite link (`taskdesk://join?…`, the end of its setup, Settings › Environments › Taskdesk network or `sudo taskdesk-join` on the server). For a person who only uses Taskdesk this whole section is not needed: the downloaded desktop app (README, the Mac's .dmg) carries Taskdesk, joins with the link on its first page or File › Server › Add Server…, and that join connects the Mac to the server as theirs (no OK on top). With this checkout: run the install with it, `TASKDESK_JOIN='taskdesk://join?…' ./scripts/install.sh` (the app opens the link and asks once, naming the server), or paste it later: the welcome tour's first screen ("I already have a server › Taskdesk is already on it", or paste the link anywhere in the tour) or File › Server › Add Server…. No SSH login or host name is needed. The local service stays as the Mac's link to the server.

## 3. taskdesk: accounts and connectors (recommended)

Taskdesk's command line (connectors, keys, accounts) is `kit/` in this checkout, command `taskdesk`. `install.sh` puts it on the PATH (`~/.local/bin/taskdesk`) and moves settings from an older layout to `~/.config/taskdesk`. It updates with Taskdesk (within minutes, or `./scripts/update-mac.sh`; `install.sh` runs its setup again and moves the link along when Taskdesk moved to its own copy).

Taskdesk works without the kit: it then shows the one Claude login of the terminal and the MCP servers in `~/.claude.json`, and keys go into the Keychain with `security add-generic-password -U -s taskdesk -a <NAME> -w` (Taskdesk shows this command where it needs a key). With taskdesk you get several Claude accounts to switch between (bottom left in Taskdesk, `⇧A`), connectors that stay after an account switch, and shared rules and hooks:

```bash
taskdesk setup --profile <profiles>
taskdesk account add                         # Person: one sign-in per Claude account
taskdesk doctor
```

Connectors: add the ones the person needs with `taskdesk search <service>`, then `taskdesk add <name>` (for a second account of one service: `--account <a>`). Ask the person which services they use. Keys: **Person:** `taskdesk secret set <NAME>` in their terminal. Browser logins: **Person:** `/mcp` in Claude Code → the server → Authenticate. Then `taskdesk doctor` again.

Never add connectors as claude.ai account connectors and never use `claude mcp add`: taskdesk owns them.

Check: Taskdesk's bottom left shows "Tools: N connectors" with the right names.

## 4. Chrome

Agents check their work in the person's real Chrome. Preferred: the `chrome-devtools` connector (Chrome DevTools MCP with `--autoConnect`). It is faster and needs no extension login:

1. **Person:** turn on `chrome://inspect/#remote-debugging` once (Chrome 144+).
2. `taskdesk add chrome-devtools`.
3. Add `chrome-devtools` to the folder's connector rule in Taskdesk.
4. **Person:** click "Allow" in Chrome when a session connects.

Without taskdesk: `claude mcp add chrome-devtools -s user -- npx -y chrome-devtools-mcp@latest --autoConnect --no-usage-statistics` instead of step 2.

Fallback, and for providers without the connector: the **Claude in Chrome** extension.

1. **Person:** install it from the Chrome Web Store (search "Claude", publisher Anthropic) in the Chrome profile they work in, and sign in to claude.ai in the extension.
2. Check: `/api/setup` shows `extension: true`.

Known limit: the extension has its own claude.ai login. After a Claude account switch in Taskdesk the agents use the new account, but the extension stays on the old one until the person signs in again in Chrome. Taskdesk cannot do this step for them yet. Ideas for a better way are in [docs/chrome.md](docs/chrome.md).

## 5. Dictation (optional, like Wispr Flow)

Hold **fn** and speak in the Taskdesk reply box; on release the text is typed there. Hands-free (⌃⌥D) also works only in that box. Esc cancels. To keep fn for macOS or another app, untick View › Dictation › **Hold fn / 🌐 to Dictate** (`"fn": false` in `~/.taskdesk/dictation.json`); the mic button and an extra key still work inside Taskdesk. Speech to text uses Apple Speech on this Mac by default (on the device; nothing leaves the machine). `scripts/install.sh` installs the fn helper; whisper-cpp, llama.cpp and their models (`~/.taskdesk/models`, about 3 GB) only with `WITH_DICTATION=1`, or pick a model that fits this computer in Settings › Voice.

- **Mic button** in the reply box: click, speak, click again.
- **Own words:** names and terms Whisper should know go into `~/.taskdesk/dictation.json` as `"words": ["Alex", "Acme"]`; `pnpm restart` after a change.
- **AI clean-up** (View › Dictation, on by default): a small local model (Qwen3-4B, llama.cpp) removes filler words and false starts, keeps only the corrected version of a self-correction and fixes punctuation. It never translates. If it fails or is slow, the raw text is used.
- **Logitech MX Keys**: the fn key of Logitech keyboards never leaves the keyboard (it is handled in the keyboard firmware, also over HID++), so it cannot start dictation. Hold the **🎤 Dictation key (F5)** instead: Taskdesk reads it over HID++ (Bolt receiver or Bluetooth). If Logi Options+ also gives the key an action, set it to "No action" in Logi Options+ so only Taskdesk reacts.
- **Other keyboards**: their fn key often never reaches macOS. View › Dictation › **Set Key…**, then press the key. If the bar says the key sends nothing, pick **Right Option** (or Right Command / Right Control) in the same menu. The setting is in `~/.taskdesk/dictation.json`.
- **In Taskdesk** the live text goes straight into the text box at the cursor (else the reply box) and stays editable; at the end the cleaned-up text replaces it. In other apps a bar at the bottom shows the live text and the text is pasted at the end.

**Person:**
1. System Settings › Keyboard › "Press 🌐 key to" → **Do Nothing** (else macOS opens its own dictation or the emoji picker).
2. Allow Taskdesk in System Settings › Privacy & Security › **Input Monitoring** (to see fn), **Accessibility** (to paste into other apps) and **Microphone**. The welcome tour has a screen for this ("Allow Taskdesk on this Mac", with Notifications and Cua Driver's two permissions too); macOS asks on first use otherwise. `install.sh` signs the app with an Apple Development or Developer ID certificate from the Keychain that Apple has not revoked (never Xcode's throwaway "Created via API" ones: macOS moves an app signed with a revoked certificate to the Trash as malware), else with a local self-signed one it makes once ("Taskdesk Local Signing" in the login keychain), so the switches stay on after updates (an ad-hoc signature, `TASKDESK_ADHOC_SIGN=1`, loses them with each app rebuild: the switch still shows on, but macOS asks again). When fn is off, View › Dictation shows a link to the setting; `~/.taskdesk/dictation.log` shows `perm listen=… ax=…`.

Check: `curl -s -H 'x-taskdesk: 1' http://127.0.0.1:5270/api/dictate` shows `installed: true`. Menu View › Dictation › Start / Stop Dictation (⌃⌥D) starts it without a key.

## 6. Other providers: OpenRouter, Codex, local models (optional)

Chats can also run on other models than Claude, with all of Taskdesk (questions, done cards, schedules, the orchestrator). `⇧A` → **Add a provider** (`A`):

| Provider | Runs on | What the person needs |
| --- | --- | --- |
| OpenRouter | Claude Code (Anthropic-compatible API) | a key from openrouter.ai/keys, typed with `taskdesk secret set OPENROUTER_API_KEY` |
| OpenAI Codex | the Codex CLI that comes with `@openai/codex-sdk` | sign in with ChatGPT (`S` in `⇧A`), or an OpenAI key (`OPENAI_API_KEY`). On a server the sign-in is a device code: allow it once in ChatGPT › Settings › Security › "Enable device code sign-in for Codex", else ChatGPT stops at the code |
| Ollama | Claude Code | Ollama 0.14 or newer running (`ollama serve`) and a model pulled (`ollama pull qwen3-coder:30b`) |
| LM Studio | Claude Code | LM Studio 0.4.1 or newer with the server on (port 1234) |
| Custom endpoint | Claude Code | any Anthropic-compatible address (LiteLLM, a gateway); key optional |

- Keys stay in the macOS Keychain (service `taskdesk`). Taskdesk only stores the key's name in `~/.taskdesk/providers.json`; Claude Code reads the key through `apiKeyHelper`, so it is never in the agent's environment. **Person:** types the key in the terminal that `Y` (in `⇧A`) opens. Never type it into a chat or a file.
- Pick a provider row in `⇧A` (number or `↵`), then a model: new chats run on it, and chats stopped by a usage limit move to it and go on. The footer shows "Chats: <model>". Picking the Claude account goes back to Claude.
- One chat to another model: `⌘⇧M` (or `⌘K` → "Model…", or click the model in the panel). The new provider gets a handover of the chat.
- Known limit: on a non-Claude provider Claude Code says "claude.ai connectors are disabled". claude.ai account connectors do not load there; connectors from taskdesk / `~/.claude.json` do.

Check: `⇧A` shows the provider without "Not ready", and a small chat on it ends with a done card.

## 6b. iPhone and iPad app (optional)

Building it with your own Apple team, step by step (free or paid, push optional): [docs/iphone.md](docs/iphone.md). The details:

`ios/` holds a SwiftUI app for the iPhone and the iPad: the lists (Chats, Later, Archived, Scheduled and To-dos), the chat with question and done cards (answer buttons, links, walkthrough videos), replies, new chats, stop/resume, Remind me and Archive. It reaches a Taskdesk server over the Taskdesk network, which the app carries inside it ([docs/mesh.md](docs/mesh.md)): one scan of the phone code (Settings › Environments › Taskdesk network › Add a phone) joins and pairs. The service opens a second listener for the app, port 5272 (`TASKDESK_MOBILE_PORT`; `TASKDESK_MOBILE=0` turns it off), with a token in `~/.taskdesk/mobile-token`: on a server on `127.0.0.1` behind the network's node; paired with the Taskdesk on a Mac itself (no server), still on the Mac's Tailscale address. It never listens on other addresses, and it opens only the calls the app needs (no terminals, commands, accounts or settings).

**TestFlight (no Mac needed; only for a team that runs its own App Store Connect setup, else build it yourself as below):** every merge to master that touches `ios/` builds the app in the cloud (`.github/workflows/testflight.yml`, also by hand: `gh workflow run testflight.yml`) and uploads it to TestFlight. Everyone on the Apple developer team gets each build: the workflow puts all team members into the internal TestFlight group "Team" (`scripts/testflight-testers.mjs`). For a new person: invite them in App Store Connect › Users and Access (any role); after they accept, `.github/workflows/testflight-testers.yml` adds them within 6 hours (or at once: `gh workflow run testflight-testers.yml`) and TestFlight mails them an invitation. On the iPhone: install the TestFlight app, accept the invitation, install Taskdesk, then pair it (web UI `⇧I`, scan the QR code). TestFlight updates the app in place; its pairing stays. Repo secrets: `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8_B64` (an App Store Connect API key with the Admin role; Xcode signs with it in the cloud). The steps below build on a Mac instead, for trying changes before a merge.

**Needs:** for a server on the Taskdesk network nothing on the phone but the app (`TASKDESK_PAIR='taskdesk://join?…'` with the server's phone invite link, ⇧I there; only pairing with the Taskdesk on this Mac itself still needs Tailscale on the Mac and the phone); Xcode with the iOS platform (`xcodebuild -downloadPlatform iOS`), `brew install xcodegen`, an Apple ID in Xcode › Settings › Accounts; Developer Mode on (iPhone and iPad: Settings › Privacy & Security › Developer Mode).

1. iPhone or iPad on the cable, unlocked: `pnpm mobile:install` (builds, installs and pairs). It installs on every paired iPhone and iPad it finds (`TASKDESK_DEVICE=<id>` for just one). Later installs work without the cable when the device is unlocked and on the same Wi-Fi as the Mac.
2. **Person:** the macOS firewall must let the service's `node` take incoming connections: System Settings › Environments › Firewall › Options, or `sudo /usr/libexec/ApplicationFirewall/socketfilterfw --add "$(readlink -f "$(which node)")" --unblockapp "$(readlink -f "$(which node)")"`. After a Node upgrade, do it again.
   - **App already installed under another bundle id** (e.g. `dev.taskdesk.mobile.xyz`, because the default one belongs to another team): `TASKDESK_BUNDLE_ID=dev.taskdesk.mobile.xyz pnpm mobile:install` updates that app in place. Without it, a second app appears next to the old one.
   - **App paired with a Taskdesk server** (not this Mac): `TASKDESK_PAIR=skip pnpm mobile:install` keeps that pairing. `TASKDESK_PAIR='taskdesk://pair?…'` sends a pairing link instead (it holds the token: keep it private); on a server with the Taskdesk network its phone invite link (`TASKDESK_PAIR='taskdesk://join?…'`, ⇧I there) joins and pairs in one go. Default `local` pairs with the Taskdesk on this Mac.
   - **Update over the air from a Taskdesk server** (no cable, no shared Wi-Fi): `TASKDESK_OTA=<server>:/srv/ota/<you> TASKDESK_OTA_URL=https://<public name>/ota/<you> pnpm mobile:install`. Safari on the iPhone cannot open the server over the Taskdesk network (that network lives inside the app), so the folder needs a public HTTPS name (a reverse proxy that serves `/srv/ota` as `/ota/`); else use TestFlight. The Mac builds the app and copies it with `scp` into that folder on the server (on a server: `sudo mkdir /srv/ota/<you> && sudo chown td-<you> /srv/ota/<you>`). Then open the printed page in Safari on the iPhone and tap Install: the app updates in place and keeps its pairing. The iPhone must be in the app's provisioning profile (the first cable install puts it there); a free Apple team's profile runs out after 7 days, then build again.
   - To set these once: put the `KEY=value` lines (`TASKDESK_BUNDLE_ID`, `TASKDESK_PAIR`, `TASKDESK_TEAM`, `TASKDESK_DEVICE`, `TASKDESK_OTA`, `TASKDESK_OTA_URL`, `TASKDESK_PUSH`) into `~/.taskdesk/mobile.env`. `TASKDESK_PUSH=off` builds without push at once (default `auto`: with push, else without). The environment wins over the file. With a custom bundle id, push notifications on the server need `TASKDESK_APNS_TOPIC=<that id>`.
3. Another iPhone, or pair again: `pnpm mobile:pair` shows a QR code; scan it on the app's pairing screen (or with the Camera app) and confirm in the app. Whoever has the token controls Taskdesk and so this computer: never share the QR code. To make a new token (unpairs all phones): delete `~/.taskdesk/mobile-token`, `pnpm restart`, pair again.

Dictation (the mic button): Taskdesk makes the text (on the Mac whisper.cpp, needs §5 dictation; on a server OpenAI), then the AI clean-up. While you speak, the text box shows a quick preview from the iPhone's own speech recognizer (Settings › Voice › Live text: German + English, German or English; with German + English, English goes to Apple's speech server). The final text replaces it; when Taskdesk cannot transcribe, the preview stays. Send during dictation waits for the final text.

With a free Apple ID the app runs for 7 days; then run `pnpm mobile:install` again. To update the app: `git pull`, then `pnpm mobile:install`. The app polls while it is open.

**Push notifications** for the TestFlight app need nothing here: they come through the push relay, end-to-end encrypted (`push-relay/README.md`; `TASKDESK_PUSH_RELAY=off` turns it off). For a build of your own (needs a paid Apple developer team; with a free Apple ID the install script builds without them): a notification each time a chat needs you (question, done card, error, usage limit, due reminder), with the question or summary as text; a tap opens the chat. On a shared server each person gets only their own chats. **Person:** at developer.apple.com › Certificates, Identifiers & Profiles › Keys, make a key with "Apple Push Notifications service (APNs)" and download the `.p8` (only possible once). Server: `sudo ./scripts/push-key.sh` (asks for Key ID, Team ID and the key text, restarts Taskdesk). Mac: `TASKDESK_APNS_KEY_FILE=/path/AuthKey_….p8`, `TASKDESK_APNS_KEY_ID`, `TASKDESK_APNS_TEAM_ID` in the service's environment. Then in the app: Settings › Notifications › Send a test notification.

Check: the app shows the same chats as the desktop app.

## 6b1. Android app (optional)

`android/` holds the native Android app (Kotlin + Jetpack Compose, Android 9 and newer) with everything the iPhone app has: the chat lists, cards, replies, new chats, to-dos, voice, attachments, Bots, connector approvals, website logins, SMS codes, and the server browser's live view (a Browser tab, and the card's "Open server browser" button). It talks to the same phone listener (port 5272, the same token and allowlist) over the Taskdesk network (docs/mesh.md) and gets push through Firebase Cloud Messaging: pair it with the code of Settings › Environments › Taskdesk network › Add a phone.

1. Install the app: Google Play (`dev.taskdesk.mobile`) is coming soon. Until then testers get it through our internal test on Google Play, with updates from the Play Store (ask us in an [issue](https://github.com/taskdeskdev/taskdesk/issues)), or build it yourself ([docs/android.md](docs/android.md)). The phone invite link (Settings › Environments › Taskdesk network › P) joins and pairs in one scan.
2. Pair: in the web UI `⇧I` (or `⌘K` → "Connect phone…") shows your QR code; the app's pairing screen scans it (or paste the pairing link). Settings › Unpair this phone forgets it again.
3. Push needs the server's `TASKDESK_SECRET_FCM_KEY` (docs/android.md, "Push"); without it the app works and says that notifications are off.

"Try the demo" on the pairing screen runs the whole app with sample chats on the phone alone (the same sample chats as the desktop app's "Try the demo", `web/demo.json`). Building it yourself: [docs/android.md](docs/android.md); releases and the Play Console: [docs/maintainers/android.md](docs/maintainers/android.md).

## 6b2. Windows desktop app (optional)

The desktop app also runs on Windows (and Linux, 6b3), as a window on a Taskdesk server: the service itself runs on a
Mac or a Linux server, not on Windows.

**Install:** download [TaskdeskSetup.exe](https://github.com/taskdeskdev/taskdesk/releases/download/desktop/TaskdeskSetup.exe)
and run it. It installs Taskdesk for you alone (no admin) into `%LOCALAPPDATA%\taskdesk`, with a Start menu and a
desktop shortcut; Apps & features uninstalls it. It is code-signed; while the certificate is still new to
SmartScreen, it may ask once: More info › Run anyway. The first page asks for your server's invite link (`taskdesk://join?…`, the one its setup gave you; a new one from
Settings › Environments › Taskdesk network or `sudo taskdesk-join`). File › Server › Add Server… changes it later.

**Updates:** the installed app checks GitHub Releases a minute after it starts and every 5 minutes (like the Mac's update job), downloads a new
version in the background and starts it the next time the app starts (it starts at sign-in). File › Update Now (⇧U, or
⌘K "Update Taskdesk", Settings › Maintenance) gets it at once and restarts into it. CI builds the app whenever it
changes on master (`.github/workflows/desktop-release.yml`); the app takes the files of its channel's release: the
rolling `desktop-edge`, or the beta or stable release `vX.Y.Z…` itself (`electron/updater.cjs`).

The app starts at sign-in, links and sign-ins open in your default browser, and the menu keys use Ctrl instead of ⌘. Mac only: the
claude.ai sign-in copy for the local browser, and fn dictation (Ctrl+Alt+D works; for another app the text is left on the
clipboard).

**Computer use (Cua Driver):** while the app shows a server, it installs [Cua Driver](https://github.com/trycua/cua)
for you alone (no admin, no prompt) into `%LOCALAPPDATA%\Taskdesk\cua-driver` and updates it once a day to the
newest stable release that is out for 3 days (`electron/cuadriver.cjs`: the release's own zip for this PC, checked
against the release's `SHA256SUMS` and GitHub's digests, used only when every program in it is signed by Cua AI, Inc.;
no script of trycua runs). A driver you installed with trycua's own installer is used too. When you turn on "Run on my computer without
asking" (Settings › Your computer), your agents get `cua_pc`: they use the apps on this PC in the background, never your
mouse, keyboard focus or window order. `TASKDESK_CUA=0` turns it off, `TASKDESK_CUA_UPDATE=0` only the updates. On a
Linux desktop nothing is installed; a `cua-driver` you installed yourself (on the PATH or in `~/.local/bin`) is offered
the same way.

**Build it yourself** on a Windows PC with Node 22.18+ and pnpm:

```powershell
pnpm install --frozen-lockfile --ignore-scripts
node node_modules/electron/install.js
node scripts/build-desktop.mjs --zip --installer   # dist-desktop\Taskdesk-win32-x64\Taskdesk.exe, the .zip, dist-desktop\installer\TaskdeskSetup.exe
```

The zip (also the `Taskdesk-win32-x64` artifact of every CI run, "Desktop app (Windows)") is the same app without an
installer: unzip it anywhere and start `Taskdesk.exe`; it does not update itself.

**Code signing** (`scripts/windows-sign.mjs`, with the Windows SDK's signtool 10.0.22621 or newer): the build signs
every .exe and .dll of the app that has no signature yet, and with `--installer` also Squirrel's Update.exe, its stubs
and TaskdeskSetup.exe, all timestamped. Two ways:

- Azure Artifact Signing: `AZURE_SIGNING_ENDPOINT` (the region's endpoint, e.g. `https://weu.codesigning.azure.net`
  for West Europe), `AZURE_SIGNING_ACCOUNT`, `AZURE_SIGNING_PROFILE` and `AZURE_SIGNING_DLIB` (the x64
  `Azure.CodeSigning.Dlib.dll` of the NuGet package `Microsoft.ArtifactSigning.Client`), signed in to Azure as an identity
  with the role "Artifact Signing Certificate Profile Signer" (`az login`; .NET 8 runtime needed). The release workflow
  does this (docs/RELEASING.md, "The Windows app").
- A .pfx certificate: `WINDOWS_CERT_FILE` and `WINDOWS_CERT_PASSWORD`.

A signed app still starts with a SmartScreen question until the certificate has built up reputation (downloads over
time); a signature makes it say who published the app and lets the reputation grow.

## 6b3. Linux desktop app (optional)

The same desktop app for a Linux desktop (x86_64 and arm64; GNOME, KDE and the others). It carries Taskdesk itself:
with no server set it starts its own service on this computer (`~/.taskdesk`, http://127.0.0.1:5270, log
`~/.taskdesk/service.log`) while the app is open, and the first start goes straight into the welcome tour; "Connect to
a server instead" (S) on the start page makes it a window on a Taskdesk server. Nothing else to install: the app
brings its own Node.js; the tour installs Claude Code into your home when it is missing. Three packages, all on every
beta and stable release `vX.Y.Z…` and, under fixed names, on the release `desktop`:

- **AppImage** (recommended, updates itself):
  [Taskdesk-x86_64.AppImage](https://github.com/taskdeskdev/taskdesk/releases/download/desktop/Taskdesk-x86_64.AppImage)
  or [Taskdesk-aarch64.AppImage](https://github.com/taskdeskdev/taskdesk/releases/download/desktop/Taskdesk-aarch64.AppImage).
  Put it where it stays (for example `~/Applications`), `chmod +x` it and start it. On its first start it adds itself
  to the app menu (`~/.local/share/applications/taskdesk.desktop`, with the icon and the `taskdesk://` handler) and to
  the sign-in start (`~/.config/autostart/taskdesk.desktop`); both follow the file when you move it. It needs FUSE
  (`fuse3` or `libfuse2`, there on most desktops). Where the system forbids unprivileged user namespaces (Ubuntu 24.04+)
  it starts without Chromium's sandbox, since an AppImage cannot carry the setuid helper; the .deb/.rpm keep it.
- **apt** (Debian, Ubuntu; amd64 and arm64), from our signed repository:

  ```bash
  sudo curl -fsSLo /usr/share/keyrings/taskdesk-archive-keyring.asc https://taskdesk.dev/linux/taskdesk.asc
  sudo curl -fsSLo /etc/apt/sources.list.d/taskdesk.sources https://taskdesk.dev/linux/taskdesk.sources
  sudo apt update && sudo apt install taskdesk
  ```

  Or download [taskdesk_amd64.deb](https://github.com/taskdeskdev/taskdesk/releases/download/desktop/taskdesk_amd64.deb)
  ([arm64](https://github.com/taskdeskdev/taskdesk/releases/download/desktop/taskdesk_arm64.deb)) and
  `sudo apt install ./taskdesk_amd64.deb`: the package brings the same two files, so the repository is set up either way.
- **dnf** (Fedora, RHEL and the like; x86_64 and aarch64):

  ```bash
  sudo curl -fsSLo /etc/yum.repos.d/taskdesk.repo https://taskdesk.dev/linux/taskdesk.repo
  sudo curl -fsSLo /etc/pki/rpm-gpg/RPM-GPG-KEY-taskdesk https://taskdesk.dev/linux/taskdesk.asc
  sudo dnf install taskdesk
  ```

  Or `sudo dnf install ./taskdesk-x86_64.rpm` from
  [taskdesk-x86_64.rpm](https://github.com/taskdeskdev/taskdesk/releases/download/desktop/taskdesk-x86_64.rpm)
  ([aarch64](https://github.com/taskdeskdev/taskdesk/releases/download/desktop/taskdesk-aarch64.rpm)), which brings
  the repository too. openSUSE: `sudo zypper addrepo https://taskdesk.dev/linux/taskdesk.repo`
  after `sudo rpm --import https://taskdesk.dev/linux/taskdesk.asc`.

The packages install to `/opt/Taskdesk` with the menu entry, the icon, the `taskdesk://` handler and the launcher
`taskdesk-desktop` (not `taskdesk`: that is the command line of section 3). A server's address: the start page's
"Connect to a server instead", `--server=https://…` once, or later File › Server › Add Server…, Settings › Environments › Connection ›
Connection or ⌘K (on every computer, the Mac too). The app's own service runs only while no server is set;
`TASKDESK_LOCAL_SERVICE=0` turns it off.

**The repository and its key.** Everything is signed with one key, `taskdesk.asc`, fingerprint
`1E1C 0183 C573 A490 D7CF  C87F 2BDB 2D4C B60A 0265` (check it with `gpg --show-keys taskdesk.asc`): apt's index
(`InRelease`), dnf's `repomd.xml` and every .rpm, and `SHA256SUMS` of each release (`SHA256SUMS.asc`; `gpg --verify
SHA256SUMS.asc SHA256SUMS` after importing the key). The packages themselves are the files of the stable GitHub release
`vX.Y.Z`: apt's index sits on the release `desktop` and points into it (a flat repository,
`https://github.com/taskdeskdev/taskdesk/releases/download/ desktop/`), dnf's repodata is on the website
(`https://taskdesk.dev/rpm/`) and points there too. The repository file the package installs is yours to
change: an update keeps your version (a conffile, `%config(noreplace)`).

**Updates:** the AppImage checks GitHub Releases a minute after it starts and every 5 minutes, downloads the new
AppImage next to itself, checks its SHA-256 against the release's `SHA256SUMS` (and GitHub's own digest of the file)
and swaps it in with one rename; it runs from the next start, or at once with File › Update Now (⇧U). Its folder must
be writable by you. A .deb or .rpm updates with the system: `sudo apt update && sudo apt upgrade` or
`sudo dnf upgrade` (and the desktop's own update tool, which runs them for you). The app also says when a new
version is out (a notification; File › Download Taskdesk … and ⇧U open the release page).

Everything else is as on Windows (6b2): it starts at sign-in (turn it off in your desktop's startup settings; Taskdesk
keeps it off), links and sign-ins open in your default browser, and "Run on your
computer" (⇧D on the server) works through the app.

**Build it yourself** on Linux with Node 22.18+, pnpm, `squashfs-tools` and `dpkg-deb` (`rpm` for the .rpm):

```bash
pnpm install --frozen-lockfile --ignore-scripts
node node_modules/electron/install.js
node scripts/build-desktop.mjs --linux   # dist-desktop/Taskdesk-<arch>.AppImage, taskdesk_<arch>.deb, taskdesk-<arch>.rpm
xvfb-run -a node scripts/build-desktop.mjs --linux --smoke   # the same, then starts the app and its own service once
xvfb-run -a scripts/linux-install-check.sh -A dist-desktop -VersionA 0.2.0 -NoDeb   # start it, check the menu entry
```

The AppImage is packed with AppImage's own type2 runtime (one pinned release, checked by SHA-256 in
`scripts/desktop-linux.mjs`) and `mksquashfs`; no packaging framework. CI ("Desktop app (Linux)" and "Desktop app
(Linux, arm64)") builds all three, installs the .deb, lets the AppImage update itself from a second build, runs "Run
on your computer" in the packaged app, installs the .rpm on Fedora, and makes signed apt and dnf repositories with a
throwaway key, installs the first build from them on clean Ubuntu and Fedora and upgrades it to the second
(`scripts/linux-repo-check.sh local`); the artifacts are kept 14 days. `scripts/linux-repo.mjs` makes the
repositories (`createrepo-c` for dnf).

## 6b4. macOS app from the download (optional)

Instead of a checkout and `./scripts/install.sh` (sections 1–2), the Mac can take the signed app:
[Apple silicon](https://github.com/taskdeskdev/taskdesk/releases/download/desktop/Taskdesk-arm64.dmg) or
[Intel](https://github.com/taskdeskdev/taskdesk/releases/download/desktop/Taskdesk-x64.dmg). Open it and drag Taskdesk into Applications (the app offers to move itself there when started from elsewhere).
It carries the service and its own Node.js: on the first start it sets up the launchd job `dev.taskdesk.service`
(macOS only: launchd keeps the service running when the app is closed; data in `~/.taskdesk`, log
`~/.taskdesk/service.log`) and opens the welcome tour, which asks where agents run and installs what Taskdesk needs when it is missing: Claude Code,
the GitHub CLI and Cua Driver (`server/installer.ts`, no admin rights or Homebrew). Dictation is not part of it
(whisper.cpp, llama.cpp and their models; the setup chat sets it up, or a checkout's `install.sh`). It never touches
a service `install.sh` set up: that one stays and the app shows it. With a server set (File › Server › Add Server…), the
app still starts this service at every start, in the background and without a window: it is the Mac's link to the
server ("Connect your computer", `server/macagent.ts`). The app also
keeps Cua Driver on the Mac (`electron/cuadriver.cjs`, with or without a server). It installs a missing one only after
the person's yes to computer use (the welcome tour, or Settings › Your computer › Computer use; the tour's install on this
app goes through the app too, `~/.taskdesk/cua-install-request.json`, so two installers never run at once) and then
adds its connector; an installed one it keeps current without asking: a minute after it starts and then once
a day, the newest stable release out for 3 days, its universal tarball checked against the release's `SHA256SUMS` and
GitHub's digests, and its `CuaDriver.app` used only when `codesign` says it is Cua AI, Inc.'s (Developer ID, their
signing team); it goes to `/Applications/CuaDriver.app` with `~/.local/bin/cua-driver` pointing into it (macOS keeps the
two permissions for that app across updates; no script of trycua runs). No admin prompt: an admin account (the
first account of a Mac) may write `/Applications`; a standard account may not, and then nothing is installed (the log
says so). An app there that is not Cua AI's release, or that belongs to another account, is left alone, and so is a `~/.local/bin/cua-driver` of the person's own. The check at each start only reads: the installed version comes from the app's `Info.plist`, nothing in `CuaDriver.app` runs or changes unless an update really installs (#1425); replacing the app needs macOS' App Management for Taskdesk, and when macOS refuses it the app waits 30 days before it tries again (one notice, not one a day). A service on this Mac that is not the app's (a checkout's `install.sh`, one run by hand) keeps Cua Driver with `scripts/cua-maintain.sh` instead. `TASKDESK_CUA=0` turns it off,
`TASKDESK_CUA_UPDATE=0` only the updates. The app updates itself from the releases
(Squirrel.Mac, `RELEASES-darwin-<arch>.json`), and the service with it: `scripts/update-mac.sh` is not used there. Codex is not in
this app (its CLI alone is about 400 MB); a checkout install has it.

**Build it yourself** on a Mac with Node 22, pnpm, Go and Xcode's command line tools (`swiftc`, `lipo`):

```bash
pnpm install --frozen-lockfile --ignore-scripts
node scripts/build-desktop.mjs --mac --installer --smoke   # this Mac's architecture: dist-desktop/Taskdesk-darwin-<arch>/Taskdesk.app, dist-desktop/Taskdesk-<arch>.dmg (--mac-arch arm64|x64 picks the other)
```

The app is for one architecture and only ad hoc signed, so it runs on the Mac that built it; the release signs and notarizes it
(docs/RELEASING.md, "The desktop app").

## 6c. Keep awake (on by default)

While at least one chat is in **Working**, the Mac does not sleep, also with the lid closed and on battery (`pmset disablesleep 1`). Needs you, Scheduled and Later do not count. With no working chat (or when the service stops) the Mac sleeps as usual again. `⇧W` (or `⌘K` → "Keep awake") turns it off and on; the setting is `keepAwake` in `~/.taskdesk/settings.json`.

**Person, once:** allow exactly that pmset call: `taskdesk setup --awake` prints the `sudo` command (or run `curl -s -H 'x-taskdesk: 1' http://127.0.0.1:5270/api/awake` and use `command`). With taskdesk's awake hooks on, Taskdesk shares their markers in `~/.claude/awake` (`taskdesk-5270.busy`), so the two never fight; Taskdesk sessions run with `TASKDESK_SESSION=1`, and the kit hooks skip them (a current taskdesk), so `⇧W` off really lets the Mac sleep; other Claude Code sessions still keep it awake through the kit.

Warning: with the lid closed the Mac keeps running, also in a bag. Turn it off with `⇧W` when you do not want that.

## 7. First start

```bash
open ~/Applications/Taskdesk.app
```

The welcome tour starts on the first open, the same on every computer: in the desktop app first "Your agents need a computer that never sleeps" (set up a server or connect to one with its invite link; Windows shows this before any server is set; its "Try the demo" (D), like the start page's, opens the app with sample chats, answered on this computer alone, and ⇧⌘L leaves it). Then a one-minute keyboard demo in the app's own layout with the demo's sample chats (the same as the desktop app's and the phone apps' "Try the demo", `web/demo.json`), until nothing needs you (S skips it). Then it asks for the person's name (agents use it) and how they use Taskdesk (everyday work or software development; this sets the Developer tools switch in Settings › App), installs what Taskdesk needs (on a computer, not on a server), connects a model account (required on a server; on a computer "Connect later" leaves it on the checklist), asks whether agents may use apps on this computer (computer use: on a Mac, and in the desktop app on Windows or Linux once it is on a server; a Mac then shows its two permissions, Windows installs Cua Driver only after a yes) and ends with a launch screen whose main button starts the setup chat. Then the app opens the setup chat with its checklist (⇧S). **Person:** go through it (about 3 minutes).

Check: the tour's agent connection screen says "Your agents can think." Then start one small chat (for example "Tell me which git repos are in ~/Source") and see that it ends with a done card.

## 8. Hand over

Tell the person:
- How to develop Taskdesk: see [CLAUDE.md](CLAUDE.md) (`pnpm watch` for the UI, `pnpm restart` for the service).
- What is still open for them (keys, logins, the Chrome extension sign-in, provider keys).
- Where the log is: `~/.taskdesk/service.log`.

## Server: Taskdesk on a Linux server (optional)

Taskdesk can also run around the clock on an Ubuntu 24.04 server, so chats go on while your computer is closed. The person reaches the web UI and the apps over the server's own private network, the Taskdesk network ([docs/mesh.md](docs/mesh.md), an invite link per device, no Tailscale account). The web UI is never on the public internet. Devices still on Tailscale see a banner and move to the Taskdesk network.

**The short way:** [docs/deploy.md](docs/deploy.md). One command on a fresh server (`curl -fsSL https://taskdesk.dev/install.sh | sudo bash`), or a cloud-init file pasted when you create the machine ([deploy/cloud-init.yaml](deploy/cloud-init.yaml), nothing to fill in): [scripts/bootstrap.sh](scripts/bootstrap.sh) clones to `/opt/taskdesk-deploy`, runs `install-server.sh` (several-people mode, hardening) and [scripts/server/mesh-first.sh](scripts/server/mesh-first.sh): the Taskdesk network ([docs/mesh.md](docs/mesh.md), no Tailscale account), the first person (admin) and an invite link with a QR code for the desktop or phone app (`sudo taskdesk-join` makes a new one). Everything below is the same by hand, with every option. Everything server-only sits behind `TASKDESK_MODE=server`; on a Mac nothing changes.

What is different in server mode:
- **Claude accounts as tokens.** No Keychain: each Claude account is one long-lived token from `claude setup-token` in `/etc/taskdesk/env` (root only; systemd reads it for the service), as `TASKDESK_ACCOUNT_<LABEL>_TOKEN=` with optional `TASKDESK_ACCOUNT_<LABEL>_EMAIL=` and `_PLAN=` for what `⇧A` shows (`TASKDESK_ACCOUNTS="WORK PERSONAL"` sets the order, commas or spaces, any case; else alphabetical by label). A single `CLAUDE_CODE_OAUTH_TOKEN=` still works as the one account. See "Several Claude accounts" below.
- **Keys** for providers and Linear go into the same file as `TASKDESK_SECRET_<NAME>=…` (for example `TASKDESK_SECRET_OPENROUTER_API_KEY`). Taskdesk removes them and the Claude token from the environment of sessions and terminals. The agents run as the same Unix user as the service, so this is no hard boundary yet; use a server without production secrets.
- **No local-computer parts:** no Electron app, no keep awake, no Chrome next to the app and no `--chrome`. Instead the **server browser** (`⇧B`, below): one Chrome on the server with saved sign-ins that agents drive and the person watches and types into from any device. Agents still use headless Chromium (Playwright, the `ui-walkthrough` skill) for screenshots and videos. Speech to text (the mic in every app, voice messages): Apple Speech on the person's Mac or iPhone by default. On the server a cloud key (OpenAI `TASKDESK_SECRET_OPENAI_KEY`, the person's OpenRouter key, or a Gemini key, free to start) or a local model that fits the machine (Settings › Voice; slower ones are not offered). `install-server.sh` installs no model by itself (`WITH_DICTATION=1` builds whisper.cpp, pinned, checked by SHA-256). Where nothing is set up, the mic is dimmed and opens Settings › Voice.
- **Connector sign-ins** (OAuth) without a browser on the server: `⇧M` → "Open Claude Code on this server" → `/mcp` → the connector → Authenticate, open the link on your device, and paste the `localhost` address the browser ends on into `⇧M`. Add connectors with `taskdesk add <name>` in a Taskdesk terminal.
- **Phone app (iPhone and Android):** in the desktop app, `⇧I` (or `⌘K` → "Connect phone…", Settings › Environments › Taskdesk network › Add a phone) shows your phone invite link as a QR code: scan it on the app's pairing screen (iPhone: the Camera app works too; Android: scan it in the app, not with the camera app). One scan joins the network and pairs; no SSH needed; keep the code private. On a shared server (people.json) each person has their own token in `/srv/taskdesk/data/mobile-tokens/<person>`, made when the service starts; the phone code carries it. **Notifications** in the browser: `⌘K` → "Browser notifications: on".
- **Updates by themselves:** `install-server.sh` sets up a timer (`taskdesk-update.timer`, every 5 minutes) that runs `scripts/update-server.sh --auto` as root in the deploy checkout and follows the update channel; a new version that restarts the service is bundled: while chats work, at most one restart every 15 minutes (`TASKDESK_UPDATE_GAP` seconds), also when someone runs `update-server.sh` by hand; without a working chat, and with Update now or `RESTART_NOW=1`, it goes at once. Admins change it in the app without a root shell: Settings › Maintenance › Server updates (Update now ⇧U, channel Stable, Beta or Edge, pause), also an agent through `POST /api/server-update`. The service never gets root: it only leaves a request in `/srv/taskdesk/data/update/`, a path unit starts the update, and the result shows from `/var/lib/taskdesk-update/status.json` (output of the last run: `last.log` there). A server from before this: run `sudo ./scripts/update-server.sh` once, it sets the timer up. `TASKDESK_AUTO_UPDATE=0` keeps it off. Details: [docs/deploy.md](docs/deploy.md), "Updates: how it fits together".
- **Update by hand:** `sudo ./scripts/update-server.sh` in the checkout (fetch the trunk, install; it restarts the service only when `server/`, a `web/` or `kit/` file the service imports, `native/`, the packages or the unit changed, so a UI-only change keeps every chat running; `RESTART=1` forces a restart, `RESTART=0` skips it). Only merged code goes live: both scripts refuse a checkout that is not on the trunk, has uncommitted changes or is older than the live commit (`/etc/taskdesk/deployed-commit`); `DEPLOY_BRANCH=1` deploys anyway. Test a branch on a second instance (`env -u TASKDESK_SOCKET -u TASKDESK_ADMIN_SOCKET TASKDESK_DATA=/tmp/td-test TASKDESK_PORT=5271 node server/index.ts`). It works for a root-owned detached deploy copy too: run with sudo from a user with `gh auth login`, and the fetch uses that login for this one command (nothing stored for root). Or fetch from a local clone: `sudo UPDATE_FROM=~/Source/taskdesk ./scripts/update-server.sh` (its `origin/master`); `UPDATE_REF=<branch|tag|sha>` picks another commit. apt waits for a held lock (unattended-upgrades) up to `APT_LOCK_WAIT` seconds (900). Two installs never run at once (the second waits), and Ubuntu's needrestart never restarts Taskdesk or its agents after a library update (`/etc/needrestart/conf.d/50-taskdesk.conf`). Logs: `journalctl -u taskdesk -f`.
- **Restart without lost work:** a stop or restart of `taskdesk.service` lets each working agent finish its current tool call first (a build or a test it started ends and its result is saved in the session), then ends the session; after the start the chat goes on by itself. The wait is at most `TASKDESK_DRAIN_SECONDS` (30, in `/etc/taskdesk/env`); a tool call still running then is cut off as before. The web UI keeps answering meanwhile; messages sent then wait for the start. Multiplayer chat units are not bound to the service (`taskdesk-as` starts them without `BindsTo=`): the service ends them itself, and one left from a crash on its next start.
- What works where, feature by feature: [docs/server-parity.md](docs/server-parity.md).
- **Network:** the service listens on `127.0.0.1:5270` and on the unix sockets `/run/taskdesk/http.sock` (for the Taskdesk network's node) and `/run/taskdesk/admin.sock` (for scripts on the server), both 0600 and owned by `taskdesk`. The node's `tailscale serve` puts the first one on the Taskdesk network (`taskdesk.mesh.internal`, [docs/mesh.md](docs/mesh.md)); `mesh.sh` puts that name into `TASKDESK_PUBLIC_HOSTS` (comma list) so the Host, media and WebSocket checks accept it. Any other Host gets 403.
- **Desktop app on the server:** the desktop app (the downloads in the README, Mac, Windows and Linux) connects with the server's invite link on its first screen, the welcome tour's "Your agents need a computer that never sleeps" ("I already have a server › Taskdesk is already on it"; Windows shows the same screen before any server is set), or File › Server › Add Server… ( a Mac checkout: `TASKDESK_JOIN='taskdesk://join?…' ./scripts/install.sh`). Connecting with the person's own link (also the first one, from the setup page or `sudo taskdesk-join`) pairs that computer's channel at once, no OK in Your computer. The app remembers the server in its `server.json` (on a Mac `~/Library/Application Support/Taskdesk/server.json`) across updates; `TASKDESK_URL=http://127.0.0.1:5270 ./scripts/install.sh` switches a Mac checkout back to its local service. `TASKDESK_URL=… pnpm app` overrides the saved address for one development run.

### What the server needs

- **Machine:** Ubuntu 24.04 LTS, amd64 (arm64 works, but the server browser then uses Playwright's Chromium instead of Google Chrome). A fresh VM or bare-metal box that runs nothing else important.
- **Size:** for one person with the server browser at least 4 vCPU, 8 GB RAM and 80 GB disk; agents that build and test large repos want more. For a team, 16 GB RAM or more (about 4 GB per person who works at the same time) and 8 vCPU.
- **Accounts you need:** one model account (a Claude subscription for `claude setup-token`, or a provider key: OpenRouter, OpenAI, …), and a GitHub account or token for the repos the agents work on.
- **Optional accounts:** an S3-compatible bucket or any other restic repository for backups; a VPN with WireGuard configs or a residential proxy for the browser exits; an OpenAI key for cloud dictation; an Apple developer account for iPhone push; a Google Cloud project or a Microsoft Entra app for Google or Microsoft connectors (each self-hosted install uses its own; only Taskdesk Cloud has Taskdesk's clients, docs/cloud-clients.md); a 1Password account for website logins.

Install by hand (**Person:** has root on the server; the agent may run the steps over SSH when the person allows it):

```bash
git clone https://github.com/taskdeskdev/taskdesk.git taskdesk && cd taskdesk
sudo ./scripts/install-server.sh
sudo ./scripts/server/mesh-first.sh
```

It installs git, ffmpeg, Node 22.18+, pnpm, Claude Code, gh, Docker CE, Playwright's Chromium with its libraries, Google Chrome (amd64; on arm64 the server browser uses Playwright's Chromium) with fonts and an AppArmor profile that keeps Chrome's sandbox on, and Tailscale's client (the engine of the server's node on the Taskdesk network, which `mesh.sh` runs in userspace; nothing signs in to Tailscale); creates the user `taskdesk` (home `/home/taskdesk`, repos in `~/Source`), `/srv/taskdesk/{app,data,work,repos,run}` and `/etc/taskdesk/env`; copies the checkout to `/srv/taskdesk/app`, builds it and installs and starts `deploy/taskdesk.service`. Run it again after `git pull` to update. It never signs in anywhere. `mesh-first.sh` then sets up the Taskdesk network ([docs/mesh.md](docs/mesh.md)), makes the first person (admin), runs the base hardening and prints an invite link with a QR code (`sudo taskdesk-join` makes a new one). The list install-server.sh prints at its end still names the old tailnet steps (`tailscale up`, the tailnet name, `tailscale serve`): skip them, `mesh-first.sh` does the network. Left for the person:

1. **Person:** paste the invite link into the desktop app (its first page, or File › Server › Add Server…).
2. **Person:** a token per Claude account (below), or one as `CLAUDE_CODE_OAUTH_TOKEN=`. Never paste a token into a chat.
3. **Person:** `sudo -u taskdesk -H /opt/taskdesk/kit/bin/taskdesk github login` (Taskdesk's GitHub App: a one-time code, then pick the repos the agents may change; it is the only GitHub login Taskdesk keeps on a server, any other `gh` login there is signed out; a person's own computer keeps its own login).
4. **Person:** `⇧B` in Taskdesk and sign in to the sites the agents need (below).
5. Optional: the scripts in "Optional server scripts" below (hardening, limits, reboots, backups, browser exits), and "Several people" for a team.

Check: `sudo /srv/taskdesk/app/scripts/doctor-server.sh` passes, and the desktop app that joined shows Taskdesk. Opened on the server itself (curl, the server browser) it answers 403 when it reaches Taskdesk over the unix socket (`TASKDESK_SOCKET`): a request from the server itself names no person (SECURITY.md). Scripts on the server use `TASKDESK_ADMIN_SOCKET` instead. Logs: `journalctl -u taskdesk -f`. `./scripts/smoke-server.sh` checks server mode without systemd (it starts a second instance on port 5297).

### Several Claude accounts

Like `⇧A` on a local install: new chats run on the account in use, and at a usage limit Taskdesk moves on by itself.

1. **Person**, once per account: `sudo -u taskdesk -H /home/taskdesk/.local/bin/claude setup-token`. It shows a link: open it in a browser that is signed in to **that** Claude account (a private window per account helps), approve, and copy the token it prints (shown once).
2. `sudoedit /etc/taskdesk/env` and add it under its own label, for example `TASKDESK_ACCOUNT_WORK_TOKEN=…`, `TASKDESK_ACCOUNT_WORK_EMAIL=you@example.com`, `TASKDESK_ACCOUNT_WORK_PLAN=Team` (labels: letters, digits, `_`; any case, Taskdesk reads them in upper case). `TASKDESK_ACCOUNTS="WORK PERSONAL"` (or `work,personal`) sets the order. Remove `CLAUDE_CODE_OAUTH_TOKEN` (with account tokens it is not used).
3. `sudo systemctl restart taskdesk`, then `sudo /srv/taskdesk/app/scripts/doctor-server.sh`: it tries each token with one tiny `claude -p` call (`DOCTOR_PROBE=0` skips that) and checks that the service sees every account.

How it decides:
- Each new Claude session gets the token of the active account (the first one, or the one picked in `⇧A`; the choice survives restarts in `server-accounts.json` in the data folder, without tokens). Running sessions keep their account.
- When a session reports that its account's limit is used up (a `rate_limit_event` with status `rejected`, or Claude Code's "usage limit" message), that account is limited until the reset time Claude gives (else for an hour). If it was the active account, the next account in order that is neither limited nor rejected becomes active, and the chats waiting at the limit go on with it. When every account is limited, chats wait and go on once one resets.
- When Claude rejects a token (expired or revoked), that account is skipped until the service restarts with a new token; `⇧A` shows "Token rejected".
- `TASKDESK_ACCOUNT_AUTOSWITCH=off` keeps the active account at a limit (chats wait, as on a local install). Usage bars come from the sessions' rate-limit events; Taskdesk also asks Anthropic's usage endpoint with each token at most every 5 minutes (`TASKDESK_ACCOUNT_USAGE=off` never asks).
- Claude in Chrome is not switched on a server; the server browser has its own sign-ins, independent of Claude accounts.
- The app names each account by its email address (`_EMAIL`), else by its label. A token from `claude setup-token` cannot read the account's profile, so Taskdesk cannot look the address up itself: set `_EMAIL` so people can tell the accounts apart. An `_EMAIL` added after the account is already known is taken over at the next restart.

### Server browser (⇧B)

One Chrome per profile runs on the server as part of the service (restarted when it crashes), with its sign-ins saved in `/srv/taskdesk/data/browser/<profile>`. It has no debugging port: Taskdesk talks to it over a pipe and gives agents the `browser` tools (chrome-devtools-mcp) through a loopback-only endpoint with a token (0600 config files), plus a 0600 Unix socket for scripts. Each agent gets its own tabs; agents cannot close the browser.

- **Live view:** `⇧B` (or ⌘K → "Server browser", or the button on a question card) shows the page; click, type, scroll, address bar, tabs. **Paste** opens a box for a key or password: agents pause while it is open, and the text goes straight into the focused field (never into a chat, log or event). **Fit** lays the page out for the screen (default on phones); **Keys** opens the phone keyboard. The phone apps have it built in (iPhone and Android: the Browser tab and the card's button; tap, type, scroll, pinch to zoom, long-press for the menu); in a phone's browser it is the web UI. A red bar shows when an agent is using the page; "Pause agents" stops them while you work.
- **Agents ask:** an agent that needs a login calls `ask_user` with a sign-in URL; the question card gets "Open the server browser", and "Signed in" lets it go on.
- **Location (VPN for the browser only):** `TASKDESK_BROWSER_PROXY=socks5://127.0.0.1:25344` sends the server browser's traffic (and the Cloudflare solver's) through a proxy, e.g. a VPN exit with `wireproxy` (WireGuard → SOCKS5; `scripts/server/browser-exit.sh wireguard`, see "Browser exits" below). Loopback, `*.ts.net`, the tailnet range and `.local` stay direct. WebRTC sends no UDP outside the proxy: Taskdesk sets the profile preference `webrtc.ip_handling_policy=disable_non_proxied_udp` before Chrome starts (Chrome 158 ignores the `--force-webrtc-ip-handling-policy` flag; a STUN test showed the real IPv4 and IPv6 until the preference was set). Set `TASKDESK_BROWSER_TZ` (e.g. `America/New_York`) and `TASKDESK_BROWSER_LANG=en-US` with it: a time zone that does not match the IP is itself a bot signal (`server/browsernet.ts`). The service, agents and deploys keep the server's own connection. **Only some sites:** `TASKDESK_BROWSER_PROXY_SITES=openai.com,telnyx.com,…` sends only those sites (and their subdomains) through the proxy and all others direct, with the server's speed. Through the VPN a new connection takes about 0.5 s longer (Europe to New York); direct sites see the server's real IP but still the browser's time zone. WebRTC stays closed for UDP on every site with it, and also with only `_PROXY_ROUTES` or `_EXITS` set (the live view then shows pictures instead of video; a server browser that runs already takes it at its next start). **A default exit with exceptions:** `TASKDESK_BROWSER_PROXY_ROUTES=socks5://127.0.0.1:25344=openai.com,telnyx.com;…` gives the listed sites their own proxy (e.g. a US exit) while every other site uses `TASKDESK_BROWSER_PROXY` (e.g. a German exit, a second `wireproxy` unit on another port); it wins over `_PROXY_SITES`. **Named exits and careful mode:** `TASKDESK_BROWSER_EXITS=careful=http://127.0.0.1:25346;us=socks5://127.0.0.1:25344` names exits that a site can be moved to while Taskdesk runs: `POST /api/browser/routes {site, exit}` (exit `default` moves it back; agents call it with `api`) saves `<data>/browser/site-routes.json`; it applies at once for every profile, without a browser restart. Chrome has one fixed proxy, a local one the browser host runs (`server/browserproxy.ts`, `--proxy-server=http://127.0.0.1:<port>`): it picks the exit per host (CONNECT and plain HTTP; SOCKS5 or HTTP upstreams, host names resolved at the exit), reads the routes file again when it changes and closes the open connections of a moved site, so Chrome connects again through the new exit. The Cloudflare solver's Chrome uses the same proxy, so it gets the same IP. Without the browser host (a Mac, a test instance) the service runs the proxy itself. The exit `careful` is careful mode: a residential IP for sites with hard bot checks (e.g. a residential or ISP proxy behind the small local forwarder of `scripts/server/browser-exit.sh forward`, which adds its login; exits are URLs without credentials), and an agent's clicks, typing and page loads on those sites wait a moment like a person's (`server/careful.ts`: about 0.35–0.9 s before a click, 40 ms a character up to 2.5 s, at least 3 s between page loads on one site; the live view is never paced). One good IP keeps its reputation only while what comes from it looks human, so don't route everything through it. `TASKDESK_BROWSER_PROXY_NAME="VPN Germany"` names the default exit in the agents' instructions, which also list the careful sites and tell agents to move a site there as soon as it shows a check. A full-page Cloudflare check ("Just a moment...") on a site that is not careful yet moves it there by itself (`cfsolve.ts`, `toCareful`), together with `challenges.cloudflare.com` (the check must come from the same IP as the site), and reloads the tab through it before the solver tries. **Show as a Mac:** `TASKDESK_BROWSER_OS=mac` makes the server browser's user agent, `navigator.platform` and client hints (`Sec-CH-UA-Platform`) say macOS: the flag changes the user agent, and `server/uapersona.ts` sets the rest on every page and frame, since a Mac user agent with Linux hints is itself a bot signal.
- **Real clicks:** with a real window (Xvfb, `xdisplay.ts`) and `xdotool` installed, a click of an agent or of the live view on a tab is a real X11 click, not a DevTools one (`server/realinput.ts`; bot checks such as Cloudflare's reject DevTools clicks). The tab comes to the front of its window, the pointer moves there and presses; hover, wheel, touch and keys stay on DevTools. One pointer per screen: presses of parallel agents run one after another (about 0.2 s each), everything else stays parallel. A tab sized for a phone (Fit) or zoomed falls back to DevTools. `TASKDESK_BROWSER_REALINPUT=0` turns it off.
- **Idle tabs are frozen:** the server browser runs background tabs unthrottled (agents work in them), so every open tab used CPU all the time (40 tabs: about 22 % of a core). A tab nobody used for 5 minutes (no agent call, not watched in the live view, no Taskdesk fill) is frozen (`Page.setWebLifecycleState`, `server/tabfreeze.ts`): its timers and scripts stop (40 tabs: about 2 %). Any message for it (an agent's call, the live view, a login fill) makes it active first (`server/cdpmux.ts`), so nothing waits on a frozen page. An agent's setup when it attaches (enabling domains, reading the frame tree) is answered without waking the tab. Never frozen: the window's visible tab, the watched tab, a tab with a call running or a download, a page still loading, playing sound or showing a dialog. `TASKDESK_TAB_FREEZE_MIN=10` changes the 5 minutes, `0` or `off` turns it off. Freezing frees no memory.
- **Cloudflare checks** ("Just a moment...", claude.ai and other sites): Cloudflare rejects a "Verify you are human" click sent over DevTools, so in the headless server browser the check looped forever. Webdriver off, a headed Chrome on Xvfb and a home IP each did not fix it (tested 2026-11-20); a real X11 click did. So `server/cfsolve.ts` watches every tab: on the check page it opens a short-lived headed Chrome on its own Xvfb display (empty profile, same user agent and IP), clicks the checkbox with `xdotool` when one shows, copies only the Cloudflare cookies (`cf_clearance`, `__cf_bm`, ...) back and reloads the tab. At most 3 tries per site in 10 minutes. Needs `xvfb` and `xdotool` (`install-server.sh` installs them). "Send login to server" no longer brings Cloudflare cookies along: they are bound to the Mac's browser and IP.
- **Profiles:** `TASKDESK_BROWSER_PROFILES=default,client` in `/etc/taskdesk/env` (agents get `browser` for the first, `browser_<name>` for the others). `TASKDESK_BROWSER=off` turns the server browser off. The sandbox stays on (`TASKDESK_BROWSER_SANDBOX=0` only if a host cannot give Chrome user namespaces).
- **Send login to server** (desktop app, `⇧B` on the Mac): for sites the server cannot sign in to (passkeys, Touch ID, a device check). It opens a separate **Taskdesk Chrome** profile (`~/Library/Application Support/Taskdesk/chrome-profile`, never the person's own Chrome profiles). **Person:** sign in there, pick that one site and press "Send login to server": only that site's cookies (and its https local storage) go to the server the desktop app is connected to, over the Taskdesk network ([docs/mesh.md](docs/mesh.md)); Google, Apple, Microsoft and mail logins are refused. Another address can be set in the same dialog.
- **Share the Mac's Taskdesk Chrome** (optional, off by default): "Share with the server" opens `ssh -N -R /srv/taskdesk/run/mac-chrome.sock:127.0.0.1:<port> <ssh target>` from the Mac; while it runs, new agent turns on the server get `browser_mac`. It ends after 2 hours or with "Stop sharing", and only the Taskdesk Chrome is reachable (its debugging port listens on the Mac's 127.0.0.1 only). The SSH login must be the server user `taskdesk`, with a key only for this, in `/home/taskdesk/.ssh/authorized_keys` as `restrict,port-forwarding,permitopen="127.0.0.1:9",command="/bin/false" ssh-ed25519 …` (no shell; `permitopen` points local forwards at a closed port, so the key can only offer the reverse tunnel).
- `doctor-server.sh` checks the browser: Chrome found, running, sandbox on, no Chrome TCP port, the socket and config files 0600, every listener on loopback or Tailscale only.

### Run on the Mac (⇧D)

Server agents run things on the person's computer (a paired Mac, Windows PC or Linux desktop) only when a step concerns that machine (on a Mac: Keychain logins and Claude accounts, the desktop app, its Chrome profiles, launchd jobs, a local file); everything else runs on the server.

- **The channel:** Taskdesk on the Mac (the service, `server/macagent.ts`) opens a WebSocket to `/macchannel` on the server it knows (the app's saved server: the one it joined with an invite link, else the "Send login to server" address) and keeps it open while it runs; it reconnects by itself. Nothing connects into the Mac: no Remote Login, no SSH to it. `TASKDESK_MAC_CHANNEL=off` on the Mac turns it off.
- **Which Mac:** the request must come through the Taskdesk network's node (its `tailscale serve`) with the network login of a person of `people.json`, and `tailscale whois` on the forwarded address must be a Mac, Windows or Linux device of that same person (never the server itself). A computer that joined with the person's own invite link is paired at once ([docs/mesh.md](docs/mesh.md), "Connecting a device"); any other first connection only asks: the person sees "<Mac> wants to connect as your Mac" in the sidebar and allows it once in ⇧D. From then on only that device counts as their Mac (`mac.json` in the data folder; "Forget" in ⇧D unpairs). A Mac that a newer Mac replaced, or that the person refused, does not ask again (it is turned away without a question), so an old Mac that still runs Taskdesk cannot take the pairing back with every reconnect; "Forget" clears that list. Only the person's own chats run on their Mac.
- **Agents:** `run_on_mac` (a shell command in the person's login shell, the kit on the PATH, or a named action: `account.list`, `account.add`, `account.rm`, `account.use`, `desktop.use`, `chrome.use`, `chrome.profiles`, `jobs.setup`, `kit.doctor`, `file.read`, `file.write`; `server/macactions.ts`), or `ask_user` with `commands[].where: "mac"`. `run_on_mac` shows the chat's owner a card (**Run on my Mac** / **Always run on my Mac** / **Don't run**, on the web and the iPhone), unless they switched on **Run on my Mac without asking** (⇧D, key A; ⌘K; the iPhone's Settings; or "Always run on my Mac" on a card; per person, default off). With it on, the command runs at once while the Mac is online and returns the output; offline it waits and runs as soon as the Mac connects. That covers every kind: plain commands, shell syntax and file writes (`file.write`). The same setting lets an agent's `use_place "my-mac"` move the chat without the Move card (the Move card has "Always run on my Mac" too). Only the owner's own chats, only their paired Mac; agents can never change the setting. Every run is in the log (⇧D: chat, command, who or which setting approved it, exit code, time; never the output). A command on an `ask_user` card runs when the chat's owner clicks "Run on Mac" ("Approve for later" while the Mac is away).
- **Updating Taskdesk through the channel:** `./scripts/update-mac.sh`, `./scripts/install.sh` (and `pnpm restart`) restart the service that carries the channel. Run through it, they only leave a mark (`$TASKDESK_RESTART_MARK`, `~/.taskdesk/restart-after-run`); the Mac agent restarts the service once the server has the command's result (at the latest after 5 min), through a one-shot launchd job `dev.taskdesk.restart` (`scripts/restart-service.sh --detached`, log `~/.taskdesk/restart.log`), and the channel is back seconds later. Run from Taskdesk's terminal on the Mac, `install.sh` uses that job too. A Mac on an older checkout loses the result; the agent then hears that the command restarted the service, not that the Mac slept.
- **Log:** every run goes into `mac-log.jsonl` (chat, command, who approved, exit code, time, never the output); ⇧D shows the last ones. `secret: true` keeps the output out of the agent's result and the chat too.


### Several people

One server can serve a team. Each person joins with their own invite link (`add-person.sh <id> --login <id>@taskdesk.invalid`, then `sudo taskdesk-join <id>`, [docs/deploy.md](docs/deploy.md); or Settings › Team in the app), sees only their own chats (admins see everyone's), and their agents run as their own Linux user `td-<id>`, with their own `~/.claude`, connectors, keys and repos.

1. `sudo TASKDESK_MULTIPLAYER=1 ./scripts/install-server.sh`: installs the root wrapper `/usr/local/libexec/taskdesk-as` (from `deploy/taskdesk-as`; it starts each chat as a transient systemd unit `td-task-*` of that person's user, with a sandbox, and the incognito boxes in `/var/lib/tdx`), its sudoers rule `/etc/sudoers.d/taskdesk-as` (the service may run only that wrapper as root), the lists `/etc/taskdesk/people.allow` (Linux users the wrapper may run as) and `people.sudo` (users whose chats run without the sandbox), a `security` shim for scripts that expect the macOS Keychain command, and the service drop-in that lets the service read the people's homes.
2. Per person: `sudo ./scripts/add-person.sh <id> --login <id>@taskdesk.invalid [--name N] [--admin] [--docker]` (`--dry-run` first shows everything). It makes the user (no password, no SSH key), installs Claude Code for it, adds it to `people.allow`, writes its entry in `people.json`, gives it a connector gateway port and starts its gateway (`taskdesk-gateway@td-<id>`). `--sudo` gives that person's agents root; leave it out unless you trust every agent they run. Run install-server.sh with `TASKDESK_MULTIPLAYER=1` again afterwards (and `limits.sh`, when you use it).
3. `sudo taskdesk-join <id>` prints the person's invite link; the device that joins with it is theirs, and their network login decides who they are. Their keys and connectors: `taskdesk export-to td-<id>@taskdesk.mesh.internal --use-server` from their computer while the desktop app runs ([kit/docs/server.md](kit/docs/server.md)), or the Connectors page (⇧L).

Admins change a person's role and remove a person in the app: Settings › Team, the ⋯ menu of their row (never their own row, never the last admin). Remove ends the access at once (out of `people.json`, phone token and Taskdesk network devices gone, working chats stopped, scheduled chats paused) and then runs `scripts/remove-person.sh` as root: the gateway stops, the user leaves `people.allow`, what still runs as `td-<id>` ends and the user is locked. Their chats, messages and `/home/td-<id>` stay; `sudo userdel -r td-<id>` deletes the home when nobody needs it. By hand: `sudo ./scripts/remove-person.sh <id>` (`--dry-run` first).

`/srv/taskdesk/data/people.json` (owner `taskdesk`, 0640; add-person.sh keeps it, editing by hand works too, then restart):

```json
{
  "people": [
    {
      "id": "alice",                        // lower case; the Linux user is td-alice
      "name": "Alice",
      "logins": ["alice@taskdesk.invalid"], // network logins of this person (<id>@taskdesk.invalid)
      "linuxUser": "td-alice",
      "admin": true,                        // may manage people, accounts and other people's tasks
      "color": "#3b82f6",                   // optional
      "git": { "name": "Alice", "email": "alice@example.com" },
      "gateway": { "port": 7391 },          // the person's connector gateway (one port each)
      "accountOrder": ["WORK"],             // Claude account labels in the order their tasks use them
      "allowAgentWake": "notify"            // yes | notify | no: may other people's agents wake this person's tasks
    }
  ]
}
```

Claude accounts on a shared server (`/etc/taskdesk/env`, next to `TASKDESK_ACCOUNT_<LABEL>_TOKEN`):
- `TASKDESK_ACCOUNT_<LABEL>_OWNER=company` or `=<person id>`: whose account it is. Without it, the person whose id equals the label (`ALICE` → `alice`) owns it, else the first admin.
- `TASKDESK_ACCOUNT_<LABEL>_SHARED=*` or `=<id>,<id>`: who else may use it. A `company` account is shared with everyone unless `_SHARED` says otherwise; a person's account is not shared unless `_SHARED` says so.

### Optional server scripts

All of them are optional, safe to run again, take `--dry-run` (shows every file and command, changes nothing) and leave out anything specific to one provider: you give the bucket, the VPN config or the proxy. Run them by hand, or let install-server.sh run them with a flag:

| Flag for install-server.sh | Script | What it does |
| --- | --- | --- |
| `WITH_HARDEN=1` | `scripts/server/harden.sh` | Automatic security updates (never an automatic reboot), journald cap, sysctl and file limits, a swapfile, SSH with keys only and no root login (refuses when that would lock you out), ufw (SSH plus 443/tcp, 3478/udp and 41642/udp for the Taskdesk network and the sign-in port, 8444/tcp; public SSH with fail2ban until `--lockdown`). `--lockdown` closes public SSH once SSH over the Taskdesk network works; `--undo-lockdown` opens it again. |
| `WITH_LIMITS=1` | `scripts/server/limits.sh` | Memory ceilings so that one runaway agent cannot take the machine down: the service, all agents of several people (`taskdesk-agents.slice`), system Docker (`taskdesk-docker.slice`, plus safe `daemon.json` defaults: ports on 127.0.0.1, rotated logs) and each person's user slice. Values as sizes or shares of the RAM. |
| on by default (`CPU_PRIORITY=0` skips it) | `scripts/server/cpu.sh` | CPU and disk weights (not limits; they only count while the machine is busy): the service 1000, the server browser 500, every agent unit (`td-*`) 50 (systemd's default is 100). Without them 30 busy agents leave the app a few percent of the CPU and it feels slow. Applies to running units at once. |
| `WITH_AUTO_REBOOT=1` | `scripts/server/auto-reboot.sh` | Reboots for updates only inside a window (`REBOOT_WINDOW`, 04:00–06:00), only when no chat works and nobody is logged in. Settings `/etc/taskdesk/reboot.env`; `sudo taskdesk-reboot-if-needed --status`. |
| `WITH_BACKUP=1` | `scripts/server/backup.sh` | Daily encrypted restic backup to any restic repository (below). |
| `TASKDESK_MULTIPLAYER=1` | wrapper, sudoers, lists | Several people (above); `scripts/add-person.sh` per person. |
| — | `scripts/server/browser-exit.sh` | VPN and proxy exits for the server browser (below). |

Updates keep the commands these scripts installed (`taskdesk-backup`, `taskdesk-reboot-if-needed`, `taskdesk-join`, …) at the server's version; settings and timers change only when you run the script again.

`sudo /srv/taskdesk/app/scripts/doctor-server.sh` checks the parts that are installed (sockets, wrapper, people, hardening, limits, reboots, backups, exits) and skips the others.

Not in these scripts (do it your own way if you want it): a regular malware/rootkit scan (e.g. a weekly `rkhunter`/`clamav` timer) and a weekly `docker system prune` per person; a remote desktop for the server.

### Browser exits

Where the server browser appears to be on the internet (the routing is in "Server browser" above). Each exit is a proxy on `127.0.0.1` used only by the server browser:

- **VPN (WireGuard):** `sudo ./scripts/server/browser-exit.sh wireguard us 25344 ~/us.conf` runs a wg-quick config from any VPN provider as a SOCKS5 proxy with `wireproxy` (a pinned release, SHA-256 checked; unit `taskdesk-exit-wireproxy@us`). The config is copied to `/etc/taskdesk/exits/us.conf` (root 0600) and given to the unit as a systemd credential; delete your copy.
- **Proxy with a login (residential or ISP proxy):** easiest in the app: Settings › Agent browser › Home IP (admins) takes the address with its login, checks it and puts the recommended hard sites on it (`server/homeip.ts`, kept in `<data>/browser/home-ip.json`). Or by hand: `sudo ./scripts/server/browser-exit.sh forward careful 25346` asks for `http://user:pass@host:port` (hidden) and runs a small forwarder that adds the login (`deploy/proxy-forward.mjs`, unit `taskdesk-exit-forward@careful`), so Chrome and Taskdesk only see `http://127.0.0.1:25346`.
- `list` and `remove <name>` manage them. The script never edits `/etc/taskdesk/env`; it prints the lines to add, e.g. `TASKDESK_BROWSER_PROXY=socks5://127.0.0.1:25344` or `TASKDESK_BROWSER_EXITS=careful=http://127.0.0.1:25346`, then `sudo systemctl restart taskdesk`.

### Backups and restore

`sudo ./scripts/server/backup.sh` installs restic, `taskdesk-backup` and a daily timer, and writes `/etc/taskdesk/backup.env` (root 0600, all settings commented out) and a random password in `/etc/taskdesk/restic.pass`. The timer stays off until you set the repository:

1. For an S3 bucket (Cloudflare R2, AWS S3, B2, …): `sudo ./scripts/server/backup.sh --bucket`. It asks for the address (Cloudflare R2: the line under "Use jurisdiction-specific endpoints for S3 clients" on the key page, e.g. `https://<account>.eu.r2.cloudflarestorage.com`; with only the endpoint it uses the bucket `taskdesk-backup`), the access key ID, the secret (hidden) and the region (Enter: `auto` for R2). It shows back the endpoint, bucket and folder it understood, replaces the old values in `backup.env`, runs `restic init` (which also checks the key) and turns the timer on (`BACKUP_TIME`, 03:15). Without a terminal it reads the four answers as lines on stdin, e.g. `printf '%s\n' "$ADDR" "$KEY_ID" "$SECRET" auto | ssh root@<server> /path/to/taskdesk/scripts/server/backup.sh --bucket`; it never prints the secret. Use a bucket at another provider than the server, with a key for that bucket only.
   Anything else restic takes (`sftp:…`, a local path): `sudoedit /etc/taskdesk/backup.env`, set `RESTIC_REPOSITORY` (and its keys), then `sudo ./scripts/server/backup.sh` again.
2. Keep a copy of `restic.pass` outside the server (`sudo cat /etc/taskdesk/restic.pass` into your password manager): without it the backups cannot be read.
3. Check: `sudo taskdesk-backup run`, `sudo taskdesk-backup snapshots`. doctor-server.sh warns when the last good backup is older than two days. A file deleted while the backup runs (an agent at work, the server browser) is left out and the run still counts; any other file restic cannot read fails it.

It backs up `/srv/taskdesk/data`, `/srv/taskdesk/secrets`, `/etc/taskdesk` and `/home`, and where the server has them `/var/lib/headscale` and `/var/lib/taskdesk-mesh` (the Taskdesk network: its devices and keys) and `/var/lib/taskdesk-accounts` (`BACKUP_PATHS` replaces this list), without caches, `node_modules` and worktrees, and keeps `BACKUP_KEEP` (7 daily, 4 weekly, 6 monthly; pruned on Sundays). The backup holds every token and key of the server.

Restore on a new server: `sudo ./scripts/install-server.sh` (and `TASKDESK_MULTIPLAYER=1` plus add-person.sh with the same ids, when it had several people), copy `backup.env` and `restic.pass` to `/etc/taskdesk/`, `sudo systemctl stop taskdesk`, `sudo taskdesk-backup restore latest /` (or `sudo taskdesk-backup restore latest / --include /srv/taskdesk/data` for one folder), then `sudo ./scripts/install-server.sh` again and `doctor-server.sh` restic gives files back with the user ids of the old server, and people added in another order (or on another image) have other ids here, so a restore to `/` gives each restored home the ids of the user of its name on this server and the service's folders those of `taskdesk` (only files that had the folder's old owner change, links are not followed). A home whose user is not here yet is locked to root: add that person, then restore again. A restore to another folder keeps the old ids (a new target folder is made root only); copy from there with care. A server restored before this fix: update, then run the restore to `/` once more. On the Taskdesk network, stop `taskdesk-headscale` and `taskdesk-mesh` before the restore if they already run, and run `sudo ./scripts/server/mesh.sh` after it: devices stay joined when the network's name points at the new server (your own `TASKDESK_MESH_HOST`, or the same IP address moved over). With a new IP address under the default `sslip.io` name, delete `/etc/taskdesk/mesh.conf`, `/var/lib/headscale` and `/var/lib/taskdesk-mesh` before `mesh.sh` and invite the devices again. Headscale's database is not copied while it runs: each backup holds a consistent `sqlite3 .backup` dump of it in `/var/backups/taskdesk/headscale/db.sqlite` (backup.sh installs `sqlite3`; without it the run backs up everything else and fails with a message), and the restore to `/` puts that dump back as `/var/lib/headscale/db.sqlite` while `taskdesk-headscale` is stopped. By hand: stop `taskdesk-headscale`, copy the dump over `db.sqlite` (owner `headscale`, mode 0600), delete `db.sqlite-wal` and `db.sqlite-shm`, start it again.

### Local speech to text on an existing server

`install-server.sh` builds whisper.cpp and its model only with `WITH_DICTATION=1` (skipped under 2 GB free disk or when the build fails), and `TASKDESK_DICTATION=0` in `/etc/taskdesk/env` turns it off. To turn it on later without a root shell (sudo does not work in agent sessions or the embedded terminal): Settings › Voice › Speech to text on this server › **Install** (admins; an agent that asks puts a card up for an admin's click). The service leaves the word `install` in `/srv/taskdesk/data/dictation/request`; `taskdesk-dictation.path` starts `taskdesk-dictation.service`, which runs `scripts/server/dictation.sh --from-request` as root from the deploy checkout: it builds the pinned whisper.cpp, downloads the model (both checked by SHA-256), sets `TASKDESK_DICTATION=1` and restarts Taskdesk only when it was `0` (working chats resume). The state shows in the same row (`GET /api/server-dictation`, `/var/lib/taskdesk-dictation/status.json`); the mic shows without a reload when it is done.

By hand over SSH, the same steps:

```bash
sudo /opt/taskdesk-deploy/scripts/server/dictation.sh install   # build, download, TASKDESK_DICTATION=1, restart if it was off
cat /var/lib/taskdesk-dictation/status.json                      # state: done
```

A server from before this has the units after its next update (`sudo /opt/taskdesk-deploy/scripts/update-server.sh`, or Update now in the app).

### More keys in /etc/taskdesk/env (optional)

- **Cloud dictation:** `TASKDESK_SECRET_OPENAI_KEY=…` turns dictation and voice messages on without whisper.cpp (OpenAI `gpt-transcribe`, clean-up with `gpt-4.1-mini`; a transcript far too short for the speech in the recording goes once more through `whisper-1` and the longer one wins; `TASKDESK_STT_MODEL`, `TASKDESK_STT_RETRY_MODEL` and `TASKDESK_CLEANUP_MODEL` change them; voice messages go first to Mistral's Voxtral through the person's OpenRouter provider key or `TASKDESK_SECRET_OPENROUTER_KEY`; docs/voice-transcription.md, the comparison in docs/maintainers/voice-transcription.md). `TASKDESK_OPENAI_BASE_URL` (default `https://api.openai.com/v1`) sends these OpenAI calls to any OpenAI-compatible endpoint instead, e.g. a gateway that holds the real key while the server's `TASKDESK_SECRET_OPENAI_KEY` is a token of its own; only https, or http to 127.0.0.1/localhost.
- **iPhone and Android push:** the TestFlight app and the Android app get their notifications through the push relay without any setup (`push-relay/README.md`, `TASKDESK_PUSH_RELAY=off` to turn it off). For an app built under your own team, `sudo ./scripts/push-key.sh` asks for an APNs auth key (developer.apple.com › Certificates, Identifiers & Profiles › Keys › "+" › Apple Push Notifications service: Key ID, Team ID and the `.p8` file) and writes `TASKDESK_SECRET_APNS_KEY`, `TASKDESK_APNS_KEY_ID`, `TASKDESK_APNS_TEAM_ID`. `TASKDESK_APNS_TOPIC` is the app's bundle id when you build the app under your own.
- **Phone-held Google and Microsoft accounts (until 2027-06-30):** `TASKDESK_VAULT_GOOGLE_CLIENT_ID` and `TASKDESK_VAULT_MICROSOFT_CLIENT_ID` only keep Google or Microsoft accounts added in the phone app before working until they are signed in again on the server (kit/docs/connectors.md, "Levels"). Don't set them up on a new server: Google and Microsoft connectors sign in on the server like the others.
- **Tuning and debugging:** these only change thresholds and timing, not behaviour; set them in `/etc/taskdesk/env` (server) or the shell that starts the service, then restart. The default is what you get when the variable is unset.
  - `TASKDESK_CPU_WARN=90` — percent of CPU busy, averaged over a minute, at which the system status counts as high (`server/system.ts`).
  - `TASKDESK_MEM_WARN=80` — percent of memory used at which the low-memory warning starts (on macOS and Linux; on other platforms the warning only fires when this is set).
  - `TASKDESK_DISK_WARN_GB` — free disk below this many GB counts as low; unset means the smaller of 20 GB and 5% of the disk.
  - `TASKDESK_CRASH_RETRIES=3` — how many times a chat retries by itself after a crash or a short-lived API/network failure before it waits for the person (`server/runner.ts`).
  - `TASKDESK_JUDGE_TIMEOUT_MS=180000` — how long the orchestrator may judge one stop (3 minutes); after that the person decides.
  - `TASKDESK_TERMINAL_GRACE_MS=600000` — how long a terminal with no client attached lives (10 minutes) before it is killed (`server/terminal.ts`).
  - `TASKDESK_EMAIL_POLL_MS` — how often the mail watcher checks for new mail: every 5 minutes when the server supports IDLE, every 30 seconds when it does not (`server/email.ts`).
  - `TASKDESK_TODO_REMINDERS=0` — turns off the due-todo reminders (on by default; checked every 30 seconds).
  - `TASKDESK_WHISPER_PORT=5279` — port of the local whisper-server used for dictation (`server/dictate.ts`).
  - `TASKDESK_LLM_PORT=5278` — port of the local LLM server that cleans up dictated text.
  - `TASKDESK_BROWSER_HEADLESS=1` — keeps the server browser headless; without it, Linux runs a headed Chrome on a virtual screen (Xvfb) when one is installed (`server/xdisplay.ts`).
