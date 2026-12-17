---
paths:
  - "ios/Taskdesk/SettingsTree.swift"
  - "ios/Taskdesk/NewTaskView.swift"
  - "ios/Taskdesk/FeatureSwitch.swift"
  - "ios/Taskdesk/NetworkView.swift"
  - "ios/Taskdesk/ServerView.swift"
  - "ios/Taskdesk/ComputerLogins.swift"
  - "ios/Taskdesk/InAppBrowser.swift"
---

iPhone settings follow the shared spec (`web/settings.cases.json`, see `settings-parity`): the same groups, sections and labels as the web, by domain. `SettingsView` (`NewTaskView.swift`) walks `SettingsTree.groups` and `sections(in:)`; the profile is one row like the others on top (Profile settings, the person's picture in the icon's place, `ProfileView`: name, picture, signed in as).

- **Where a switch goes.** A new switch of how the phone acts goes on its page and into the spec, never into the Settings list: how the phone itself feels (screen, touch, links) on Settings › App (`AppView` in `NewTaskView.swift`: Language, Developer tools; Links › Open links in; This device › Chat full width on a wide screen, Haptics; Help › Welcome tour, Privacy policy); how the task list, Needs you and new tasks act on Settings › Sessions (`BehaviorView`: Task list, Needs you, New tasks). Push to this phone and its kinds are Settings › Notifications (`NotificationsView`); Voice input and dictation Settings › Voice (`VoiceView`).
- **Module switches** (web/features.ts) sit on top of their domain's page as `FeatureSwitch(id:)` (`FeatureSwitch.swift`, with `FeatureFacts`): Developer tools on App, Personal assistant on Messenger apps (the row shows "Off" while it is off, the page stays listed), Passwords on Passwords and keys (a server only), Computer use on Your computer. Inbox and Undo send are in App › Advanced on all clients.
- **Pages that took rows from others:** Maintenance (`CareView`) starts with `ServerUpdatesSections` (`ServerView.swift`: One track, Updates with Update now on a server or the care line on a computer, Update settings); Environments (`DevicesView`) ends with Where new tasks run (Use my computer for tasks, Tasks on my computer at once; a paired computer only) and then `NetworkSections` (`NetworkView.swift`: Taskdesk network › Add a phone / Add a computer with the join code, Connection with Address, Your servers and Disconnect, the demo's Leave, Shared links; a plain section on the iPhone, folded under Advanced on Android); Agent browser (`AgentBrowserView`) ends with `YourChromeSection` (Your Chrome, Retry failed browser steps on my computer); Passwords and keys › Your devices has the computer's Website logins row (`ComputerLoginsRows`, `ComputerLogins.approve` is the one Face ID that also runs right after the pairing in `MacView`); AI providers ends with Advanced › Compact long chats at.
- Links (`ios/Taskdesk/InAppBrowser.swift`): one `openURL` action at the root (`TaskdeskApp`) opens every web link of cards and messages in the default browser (Safari, Chrome, …; default) or, with Settings › App › Links › Open links in › In the app (this device, `LinkOpening.key`), in Safari's in-app view (SFSafariViewController, X to close); a link chip's long press opens it the other way once.
- Screenshots: `-demoBehavior 1` opens Sessions, `-demoNotifications 1` Notifications, `-demoEnvironments 1` Environments (`scripts/ios-shots.sh`).
