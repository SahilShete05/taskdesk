// Search in Settings (the box above the sections, / or ⌘F there; and ⌘K): every row of every section, not only the
// section names. The index is written by hand (a section's rows only exist while it is open), with the words people
// type for a row that are not in its label ("dark", "sleep", "api key"). settingssearch.test.ts checks that every
// fixed label of a SetRow / SetSwitch / SetGroup / SetTitle in web/ is in the index, so a new row cannot be left out.
// Pure: App gives the sections shown here and what this app is (server, several people, desktop app).
import { fold, hitParts, terms } from "./search.ts";
import { CATALOG } from "./connectorCatalog.ts";
import type { SettingsId } from "./Settings.tsx";
import { t } from "./i18n.ts";
import { SIDE_ROW_NAME, SIDE_ROWS, SIDEBAR_GROUP_ROWS } from "./sidehide.ts";

/** Where a row shows: only on a server, only on a Mac's own service, only with several people, only alone, only in the desktop app. */
export type Only = "server" | "mac" | "mp" | "single" | "electron";
export type SettingsEntry = {
  section: SettingsId;
  label: string;
  /** The block it sits in (shown under the label in the results). */
  group?: string;
  /** Other words people search for. */
  words?: string;
  /** The text to find on the page when it differs from the label (a word that changes, like the computer's name). */
  find?: string;
  only?: Only[];
};
export type SearchCtx = { server: boolean; mp: boolean; electron: boolean };
export type SettingsHit = { key: string; section: SettingsId; sectionLabel: string; label: string; group?: string; find: string; score: number; isSection: boolean };

/** Words for a whole section, so "claude" finds Models and "phone" finds Phone app before its rows. */
const SECTION_WORDS: Partial<Record<SettingsId, string>> = {
  profile: "me my name account picture avatar personal",
  behavior: "sessions tasks task list needs you new tasks behavior behaviour replies preferences import sessions",
  notifications: "notifications alerts push bell attention notify",
  app: "app language general help tour privacy developer links features modules optional inbox experimental beta advanced",
  keybindings: "keys keyboard shortcuts hotkeys keybindings rebind change key cheat sheet",
  people: "team people members users add person invite colleague teammate join admin login",
  care: "care health bugs repair failures nightly updates update version channel server updates self heal maintenance bug report issue feedback idea github problem system",
  accounts: "claude anthropic login subscription models providers api key llm ai",
  providers: "claude anthropic models providers",
  import: "import move bring setup from my computer connectors keys memory rules claude.md git export-to migrate",
  places: "environments places servers devices computers phones where agents run map machines ssh hosts remote placement load capacity network server address join add phone add computer add server shared links mesh connect switch",
  usage: "ai cost costs usage spend tokens price money billing pay paid",
  load: "cpu memory ram disk busy slow server size upgrade bigger cores capacity performance history",
  logins: "connectors integrations mcp tools sign in keys apps services",
  connectors: "connectors integrations mcp tools folder apps services",
  folders: "connectors per folder project mcp",
  passwords: "passwords keys website logins vaults 1password bitwarden keepass logins credentials cards",
  secrets: "secrets keys api key tokens token oauth client env environment variables credentials bot token app password",
  "connector-github": "github git gh sign in sign out log out logout repositories repos app",
  mac: "computer mac laptop desktop pc pair run commands keep awake sleep computer use",
  phone: "iphone android mobile phone app pair qr",
  chats: "personal assistant chats chat apps messenger apps messengers whatsapp telegram slack discord email channel",
  whatsapp: "whatsapp chat messages number assistant",
  telegram: "telegram bot chat messages messenger assistant botfather",
  slack: "slack app workspace direct message chat messenger assistant",
  discord: "discord bot server direct message chat messenger assistant",
  email: "email mail mailbox imap smtp gmail icloud app password assistant",
  "browser-sites": "proxy exit vpn country careful residential ip cloudflare bot check route sites",
  "browser-signout": "sensitive sites wipe cookies sign out production dashboard",
  "home-ip": "home ip residential proxy isp iproyal careful ban locked account blocked facebook instagram linkedin tiktok amazon paypal",
  browser: "browser chrome live view server browser taskdesk chrome agent browser proxy exit careful sensitive sites sign out",
  webhooks: "webhooks incoming webhook trigger url token ci sentry form funnel api post",
  memory: "memory remember notes forget facts what agents know",
  voice: "voice dictation speech to text transcription microphone mic voice input",
};

// The labels stay English here (the keys of web/i18n.ts); settingsRows shows them in the person's language.
export const SETTINGS_INDEX: SettingsEntry[] = [
  // Profile (the name card on top of the list), in page order (web/settings.cases.json, settingstree.test.ts)
  { section: "profile", label: "Profile settings", words: "profile me my account personal" }, // i18n-ignore
  { section: "profile", label: "Your name", words: "name call me", only: ["single"] }, // i18n-ignore
  { section: "profile", label: "Profile picture", words: "avatar photo picture image initials google account face", only: ["mp"] }, // i18n-ignore
  { section: "profile", label: "Signed in as", words: "account user who am i admin", only: ["mp"] }, // i18n-ignore
  // Notifications
  { section: "notifications", label: "Notifications", words: "browser notifications desktop alerts allow push" }, // i18n-ignore
  { section: "notifications", label: "This browser", words: "browser notifications desktop alerts allow", find: "This browser" }, // i18n-ignore
  { section: "notifications", label: "With no tab open", words: "web push notifications background closed tab phone android service worker test", find: "With no tab open" }, // i18n-ignore
  { section: "notifications", label: "Bring Taskdesk to the front when a chat needs you", words: "focus raise window popup foreground", only: ["electron"] }, // i18n-ignore
  { section: "notifications", label: "Sound when a chat needs you", words: "sound chime audio ding beep alert ping own custom mp3 upload" }, // i18n-ignore
  { section: "notifications", label: "What reaches this device", words: "kinds types which notifications push filter mute some only questions done errors this browser web push" }, // i18n-ignore
  { section: "notifications", label: "Questions", group: "What reaches this device", words: "notification push question ask reply waits" }, // i18n-ignore
  { section: "notifications", label: "Approvals", group: "What reaches this device", words: "notification push approve approval request passkey login card sms protected" }, // i18n-ignore
  { section: "notifications", label: "Done", group: "What reaches this device", words: "notification push done finished result report" }, // i18n-ignore
  { section: "notifications", label: "Errors and limits", group: "What reaches this device", words: "notification push error errors limit usage failed problem" }, // i18n-ignore
  { section: "notifications", label: "Back from Later", group: "What reaches this device", words: "notification push later reminder snooze back" }, // i18n-ignore
  { section: "notifications", label: "To-do reminders", group: "What reaches this device", words: "notification push todo to-do reminder due" }, // i18n-ignore
  { section: "notifications", label: "Logins and handovers", group: "What reaches this device", words: "notification push login connector broken handover bot" }, // i18n-ignore
  // Sessions
  { section: "behavior", label: "Chat list", words: "list order tabs bots" }, // i18n-ignore
  { section: "behavior", label: "Show working chats separately", group: "Chat list", words: "show working separately working chats separate list working as its own tab active needs you working tabs split list own tab chip" }, // i18n-ignore
  { section: "behavior", label: "Show Bots", group: "Chat list", words: "bots agents hide" }, // i18n-ignore
  { section: "behavior", label: "Only my chats", group: "Chat list", words: "mine everyone filter team", only: ["mp"] }, // i18n-ignore
  { section: "behavior", label: "In the chat", words: "steps fold turns worked for hide show all" }, // i18n-ignore
  { section: "behavior", label: "Steps in the chat", group: "In the chat", words: "steps tool calls fold folded turns worked for hide show all grey lines orchestrator notes chat details" }, // i18n-ignore
  { section: "behavior", label: "Needs you", words: "needs you urgency next decision scheduled runs quiet" }, // i18n-ignore
  { section: "behavior", label: "Sort by urgency", group: "Needs you", words: "smart order priority sort needs you order important top rank agent" }, // i18n-ignore
  { section: "behavior", label: "Open the next chat after a decision", group: "Needs you", words: "auto next inbox flow archive reminder decision" }, // i18n-ignore
  { section: "behavior", label: "Scheduled runs decide what needs you", group: "Needs you", words: "quiet fyi bot workflow wake-up needs input notify interrupt low impact back to workflows" }, // i18n-ignore
  { section: "behavior", label: "New chats", words: "new task start folder follow-ups names language" }, // i18n-ignore
  { section: "behavior", label: "Default folder", group: "New chats", words: "folder project start automatic source repository working directory cwd standard" }, // i18n-ignore
  { section: "behavior", label: "Follow-ups in the same chat", group: "New chats", words: "split new task same thread" }, // i18n-ignore
  { section: "behavior", label: "Chat names in the app's language", group: "New chats", words: "task title name language english german deutsch rename" }, // i18n-ignore
  { section: "behavior", label: "Bring in chats", group: "Bring in chats", words: "import sessions claude code codex antigravity take over move history conversations migrate" }, // i18n-ignore
  // To-dos
  { section: "todos", label: "To-dos", words: "todo to-do checklist list board kanban linear tasks issues" }, // i18n-ignore
  { section: "todos", label: "View", words: "todo to-do view style board list done" }, // i18n-ignore
  { section: "todos", label: "Show in the sidebar", group: "View", words: "sidebar hide show todo to-do row tab navigation" }, // i18n-ignore
  { section: "todos", label: "To-do style", group: "View", words: "simple advanced checklist board kanban linear status priority tags labels todo to-do" }, // i18n-ignore
  { section: "todos", label: "Show done ones", group: "View", words: "done completed finished hide show todo to-do window days" }, // i18n-ignore
  { section: "todos", label: "AI agents", words: "ai agent agents todo to-do add edit automatic ask never" }, // i18n-ignore
  { section: "todos", label: "Add and edit to-dos", group: "AI agents", words: "ai agent agents todo to-do add edit tick automatic ask never" }, // i18n-ignore
  { section: "todos", label: "Groups", words: "groups projects companies colour color shared team todo to-do" }, // i18n-ignore
  { section: "todos", label: "Colour", group: "Groups", words: "group color colour dot" }, // i18n-ignore
  { section: "todos", label: "Shared with the team", group: "Groups", words: "group shared team everyone private", only: ["mp"] }, // i18n-ignore
  { section: "todos", label: "Remove the group", group: "Groups", words: "group delete remove" }, // i18n-ignore
  { section: "todos", label: "Bring in to-dos", words: "import bring in migrate move todo to-do issues" }, // i18n-ignore
  { section: "todos", label: "Import to-dos", group: "Bring in to-dos", words: "import linear github issues csv jira asana trello clickup notion migrate" }, // i18n-ignore
  { section: "todo-import", label: "Linear", words: "linear import issues api key team" }, // i18n-ignore
  { section: "todo-import", label: "GitHub Issues", words: "github issues import repository repo gh" }, // i18n-ignore
  { section: "todo-import", label: "CSV file", words: "csv file import jira asana trello clickup notion spreadsheet export" }, // i18n-ignore
  { section: "todo-import", label: "Your Linear key", words: "linear api key token personal" }, // i18n-ignore
  { section: "todo-import", label: "Linear API key", group: "Your Linear key", words: "linear api key token personal lin_api" }, // i18n-ignore
  { section: "todo-import", label: "Columns", words: "csv columns fields mapping" }, // i18n-ignore
  { section: "todo-import", label: "First rows", words: "csv preview rows" }, // i18n-ignore
  { section: "todo-import", label: "Last runs", words: "import history runs last" }, // i18n-ignore
  // Voice
  { section: "voice", label: "Voice", words: "dictation voice speech to text transcription dictation whisper parakeet model mic" }, // i18n-ignore
  { section: "voice", label: "Voice input", words: "mic microphone dictation speech voice messages transcribe fn" }, // i18n-ignore
  { section: "voice", label: "Speech service", words: "transcribe with engine local model apple speech openai openrouter gemini google xai grok elevenlabs custom whisper server cloud off download parakeet canary api key add change check recommended better transcripts paid free" }, // i18n-ignore
  { section: "voice", label: "Address", words: "custom whisper server address url endpoint speech service" }, // i18n-ignore
  { section: "voice", label: "Free tier", words: "gemini google ai studio free key no card training" }, // i18n-ignore
  { section: "voice", label: "Apple Speech", words: "apple speech mac on device local siri dictation", find: "Speech service" }, // i18n-ignore
  { section: "voice", label: "Test dictation", words: "test it test try record transcription check speech microphone" }, // i18n-ignore
  { section: "voice", label: "Languages", words: "language languages english german deutsch spoken dictation detect multilingual" }, // i18n-ignore
  { section: "voice", label: "Live text", words: "live text preview while you speak words realtime real-time on device on-device local browser speech recognition interim" }, // i18n-ignore
  { section: "voice", label: "Shortcuts", words: "shortcuts hotkeys keys dictation key fn hands free", find: "Hold to talk" }, // i18n-ignore
  { section: "voice", label: "Hold to talk", group: "Shortcuts", words: "shortcut hotkey key fn globe right option command control hold push to talk dictation key change", find: "Hold to talk" }, // i18n-ignore
  { section: "voice", label: "Hands-free", group: "Shortcuts", words: "shortcut hotkey key toggle start stop dictation ctrl alt d hands free", find: "Hands-free" }, // i18n-ignore
  { section: "voice", label: "Microphone", words: "mic microphone input headset airpods usb order", find: "Voice input uses the first" }, // i18n-ignore
  { section: "voice", label: "Your dictionary", words: "dictionary custom words names vocabulary spelling learn corrections" }, // i18n-ignore
  { section: "voice", label: "Your snippets", words: "snippets text expansion shortcut cue saved text" }, // i18n-ignore
  { section: "voice", label: "Skip silence", group: "Advanced", words: "silence filtering vad voice activity silero noise hallucination" }, // i18n-ignore
  { section: "voice", label: "Remove filler words", group: "Advanced", words: "um uh äh filler" }, // i18n-ignore
  { section: "voice", label: "Clean up transcripts", group: "Advanced", words: "cleanup clean-up polish punctuation ai sonnet haiku model" }, // i18n-ignore
  { section: "voice", label: "Clean-up model", group: "Advanced", words: "cleanup clean-up model sonnet haiku openrouter recommended" }, // i18n-ignore
  // App
  { section: "app", label: "App", words: "app language developer links help tour privacy" }, // i18n-ignore
  { section: "app", label: "Language", words: "english german deutsch sprache ui language translate" }, // i18n-ignore
  { section: "app", label: "Appearance", words: "theme dark mode light mode white night system colors colours darstellung dunkel hell" }, // i18n-ignore
  { section: "app", label: "Developer tools", words: "developer coding code git folders branches terminal changes places models compact programmer" }, // i18n-ignore
  { section: "app", label: "Agents may use the clipboard", words: "clipboard copy paste clipboard_set agent text copy button" }, // i18n-ignore
  { section: "app", label: "Sidebar", words: "hidden rows hide show unhide restore navigation" }, // i18n-ignore
  ...SIDEBAR_GROUP_ROWS.map((row): SettingsEntry => ({ section: "app", label: SIDE_ROW_NAME[row], group: "Sidebar", words: "sidebar hide show unhide restore" })), // i18n-ignore
  { section: "app", label: "Links", words: "open links browser" }, // i18n-ignore
  { section: "app", label: "Open links in", group: "Links", words: "links browser server browser this device ask in the app local browser integrated preview", only: ["server"] }, // i18n-ignore
  { section: "app", label: "Help" }, // i18n-ignore
  { section: "app", label: "Welcome tour", group: "Help", words: "onboarding intro tutorial start" }, // i18n-ignore
  { section: "app", label: "Privacy policy", group: "Help", words: "privacy data protection gdpr dsgvo policy legal" }, // i18n-ignore
  { section: "app", label: "Inbox", group: "Advanced", words: "mail triage chats drafts experimental beta not ready" }, // i18n-ignore
  { section: "app", label: "Undo send", group: "Advanced", words: "inbox mail send delay cancel take back seconds undo window gmail" }, // i18n-ignore
  // Keybindings (web/keymap.ts)
  { section: "keybindings", label: "Keybindings", words: "keys keyboard shortcuts hotkeys keybindings rebind change key cheat sheet" }, // i18n-ignore
  { section: "keybindings", label: "Shortcut hints", words: "key hints tips keyboard" }, // i18n-ignore
  // Care (docs/care.md)
  { section: "care", label: "Updates", words: "update upgrade new version reload build number about release desktop app server which version behind" }, // i18n-ignore
  { section: "care", label: "Update settings", words: "update channel automatic versions devices" }, // i18n-ignore
  { section: "care", label: "Server updates", words: "update upgrade server deploy", only: ["server"] }, // i18n-ignore
  { section: "care", label: "This server", group: "Server updates", words: "commit version server", only: ["server"] }, // i18n-ignore
  { section: "care", label: "Update now", group: "Server updates", words: "upgrade deploy install", only: ["server"] }, // i18n-ignore
  { section: "care", label: "Update automatically", group: "Server updates", words: "auto updates timer automatic", only: ["server"] }, // i18n-ignore
  { section: "care", label: "Channel", group: "Server updates", words: "update channel stable beta edge trunk release", only: ["server"] }, // i18n-ignore
  { section: "care", label: "Desktop app follows server channel", group: "Server updates", words: "one track track channel sync server desktop phone mobile match same stable beta edge", only: ["server"] }, // i18n-ignore
  { section: "care", label: "This computer", group: "Update settings", words: "this computer updates automatic channel", only: ["mac"] }, // i18n-ignore
  { section: "care", label: "Channel", group: "This computer", words: "update channel stable beta edge trunk release", only: ["mac"] }, // i18n-ignore
  { section: "care", label: "Your computers", group: "Update settings", words: "computer computers mac windows linux pc desktop app update channel stable beta edge switch", only: ["server"] }, // i18n-ignore
  { section: "care", label: "Versions", words: "version channel stable beta edge devices phone iphone android desktop app server build which version" }, // i18n-ignore
  { section: "care", label: "Automatic repairs", words: "keeps itself healthy care health self heal repair maintenance" }, // i18n-ignore
  { section: "care", label: "Nightly check-up", group: "Automatic repairs", words: "nightly care nightly retro night maintenance update check" }, // i18n-ignore
  { section: "care", label: "Last check-up", group: "Automatic repairs", words: "last nightly run nightly last run summary" }, // i18n-ignore
  { section: "care", label: "Bug reports", words: "bug issue feedback idea report problem" }, // i18n-ignore
  { section: "care", label: "Report a bug or share an idea", group: "Bug reports", words: "bug issue feedback idea problem send" }, // i18n-ignore
  { section: "care", label: "Sending reports", group: "Bug reports", words: "send reports off private endpoint report url stay" }, // i18n-ignore
  { section: "care", label: "Show all reported bugs", group: "Bug reports", words: "your sent reports history status list" }, // i18n-ignore
  { section: "care", label: "Reported bugs", words: "your sent reports history status list" }, // i18n-ignore
  { section: "care", label: "Failures, last 7 days", words: "failed runs gates paused jobs stuck bots errors open fixed" }, // i18n-ignore
  { section: "care", label: "Show all failures", group: "Failures, last 7 days", words: "failed runs gates paused jobs stuck bots errors open fixed list" }, // i18n-ignore
  { section: "care", label: "Repair failures at once", group: "Advanced", words: "repair fix failed run gate paused stuck bot" }, // i18n-ignore
  { section: "care", label: "Send problems to the Taskdesk team", group: "Advanced", words: "report problems in taskdesk report upstream github issue pull request pr bug automatic" }, // i18n-ignore
  { section: "care", label: "Offer a report when Taskdesk hits an error", group: "Advanced", words: "error crash automatic report" }, // i18n-ignore
  // Models (accounts)
  { section: "accounts", label: "AI providers", words: "models providers accounts page", find: "AI providers" }, // i18n-ignore
  { section: "accounts", label: "Add provider", words: "add provider model api key agent acp coding agent sign in login wizard add a provider", find: "Add provider" }, // i18n-ignore
  { section: "accounts", label: "Preferred AI model", words: "new tasks use default model opus sonnet haiku fable choose model" }, // i18n-ignore
  { section: "accounts", label: "Automatic choice prefers", words: "automatic leans to automatic auto routing cheaper faster quality" }, // i18n-ignore
  { section: "accounts", label: "Priority of usage", words: "subscriptions api keys providers equal ask first approval automatic switch order next one most room left usage fallback limit runs out claude chatgpt codex google antigravity grok supergrok xai" }, // i18n-ignore
  { section: "accounts", label: "Claude", words: "claude accounts anthropic account login subscription max pro plan usage limit switch", find: "Claude" }, // i18n-ignore
  { section: "accounts", label: "Add a Claude account", words: "add claude account new email sign in browser second another", find: "Add a Claude account" }, // i18n-ignore
  { section: "accounts", label: "Get more usage", words: "fable weekly limit extra usage reset limits credits buy more usage claude.ai out of usage limited", find: "Claude" }, // i18n-ignore
  { section: "accounts", label: "Google Antigravity", group: "Providers", words: "gemini google agy antigravity", find: "Google" }, // i18n-ignore
  { section: "accounts", label: "OpenAI Codex", group: "Providers", words: "openai codex gpt chatgpt", find: "OpenAI" }, // i18n-ignore
  { section: "accounts", label: "OpenRouter", group: "Providers", words: "openrouter open models api key", find: "Open source" }, // i18n-ignore
  { section: "accounts", label: "Ollama and LM Studio", group: "Providers", words: "ollama lm studio local models offline llama", find: "Open source" }, // i18n-ignore
  { section: "accounts", label: "Custom endpoint", group: "Providers", words: "custom anthropic compatible endpoint base url proxy", find: "Add" }, // i18n-ignore
  { section: "accounts", label: "Compact long chats at", group: "Advanced", words: "compact at context window compaction 400k 1m tokens compact summary" }, // i18n-ignore
  // Places
  { section: "places", label: "Add phone", words: "add phone pair qr code invite phone app iphone android add a device network", find: "Add" }, // i18n-ignore
  { section: "places", label: "Add computer", words: "add computer invite link join code desktop app mac windows linux add a device network", find: "Add" }, // i18n-ignore
  { section: "places", label: "Add server", words: "add server join another taskdesk server address connect servers saved list switch", find: "Add" }, // i18n-ignore
  { section: "places", label: "Add SSH environment", words: "add environment ssh machine host user@host remote place where agents run", find: "Add" }, // i18n-ignore
  { section: "places", label: "Servers", words: "server servers this server where new tasks run default place switch forget remove address connection your servers" }, // i18n-ignore
  { section: "places", label: "Computers", words: "computers my devices this device laptop desktop mac windows linux remove device network runs agents" }, // i18n-ignore
  { section: "places", label: "Phones", words: "phones iphone android phone app remove device network" }, // i18n-ignore
  { section: "places", label: "SSH environments", words: "ssh environments machines hosts remote places remove gpu" }, // i18n-ignore
  { section: "places", label: "Where new chats run", words: "placement where tasks run server computer", only: ["server"] }, // i18n-ignore
  { section: "places", label: "Use my computer for chats", group: "Where new chats run", words: "placement server busy prefer my computer offload", find: "for chats", only: ["server"] }, // i18n-ignore
  { section: "places", label: "Chats on my computer at once", group: "Where new chats run", words: "limit max maximum unlimited no limit how many tasks parallel computer placement", find: "at once", only: ["server"] }, // i18n-ignore
  { section: "places", label: "Shared links", words: "share links port local browser preview network" }, // i18n-ignore
  { section: "places", label: "SSH over the Taskdesk network", words: "ssh port 22 lockdown mesh terminal" }, // i18n-ignore
  // Network
  // Memory
  { section: "memory", label: "Memory", words: "remember notes facts what agents know about me" }, // i18n-ignore
  { section: "memory", label: "How agents remember", words: "mode taskdesk memory native own off claude code codex antigravity" }, // i18n-ignore
  { section: "memory", label: "New note", words: "add remember write note" }, // i18n-ignore
  { section: "memory", label: "Notes", words: "search edit forget import claude code memory" }, // i18n-ignore
  { section: "memory", label: "Import the models' own memories", group: "Advanced", words: "import claude code codex antigravity memory folders knowledge" }, // i18n-ignore
  { section: "memory", label: "Notes to clean up", group: "Advanced", words: "to tidy duplicates clean up lint stale" }, // i18n-ignore
  { section: "memory", label: "Trash", group: "Advanced", words: "restore forgotten deleted undo" }, // i18n-ignore
  // Usage
  { section: "usage", label: "What you pay", words: "total cost money spend paid plans subscriptions pay per use api prices value bill" }, // i18n-ignore
  { section: "usage", label: "By provider", words: "providers claude codex antigravity openrouter ollama local plan subscription pick plan max pro price" }, // i18n-ignore
  { section: "usage", label: "Per day", words: "daily month calendar chart history day by day" }, // i18n-ignore
  { section: "usage", label: "Per person", words: "people team cost", only: ["mp"] }, // i18n-ignore
  { section: "usage", label: "Per chat", words: "top tasks expensive biggest tasks most" }, // i18n-ignore
  { section: "load", label: "CPU and memory", words: "cpu memory ram chart busy limit history upgrade size" }, // i18n-ignore
  // Connectors (several people: one page)
  { section: "logins", label: "Needs you", words: "broken connector sign in again failed check needs you", only: ["mp"] }, // i18n-ignore
  { section: "logins", label: "Connected", words: "connected connectors working list", only: ["mp"] }, // i18n-ignore
  { section: "logins", label: "Keys and tokens", group: "Connected", words: "keys tokens open keys api key secrets", only: ["mp"] }, // i18n-ignore
  { section: "logins", label: "Connect a service", words: "add connect service catalog popular search", only: ["mp"] }, // i18n-ignore
  { section: "logins", label: "Add a connector", words: "add search connect url mcp integration", find: "Add a connector", only: ["mp"] }, // i18n-ignore
  { section: "logins", label: "Browser logins", group: "Connectors", words: "oauth sign in again login broken", only: ["mp"] }, // i18n-ignore
  { section: "logins", label: "API keys", group: "Connectors", words: "key replace key token secret", only: ["mp"] }, // i18n-ignore
  { section: "logins", label: "Google Workspace and Microsoft 365", group: "Connectors", words: "gmail outlook calendar drive google microsoft workspace 365", only: ["mp"] }, // i18n-ignore
  { section: "logins", label: "Levels", group: "Connectors", words: "level fills at once asks you never for agents approval turn off disable protected phone face id", only: ["mp"] }, // i18n-ignore
  { section: "logins", label: "Google accounts that ask you", group: "Server setup", words: "google oauth client id server admin protected phone", only: ["mp"] }, // i18n-ignore
  { section: "logins", label: "GitHub", group: "Connectors", words: "github sign in repositories git gh", only: ["mp"] }, // i18n-ignore
  { section: "logins", label: "Other keys", group: "Connectors", words: "secrets env keys key store scripts deploys", only: ["mp"] }, // i18n-ignore
  { section: "logins", label: "Account access now", words: "end now access live approved protected connector google microsoft revoke stop take back", find: "Account access now", only: ["mp"] }, // i18n-ignore
  { section: "folders", label: "Per folder", words: "connectors per folder project", only: ["mp"] }, // i18n-ignore
  { section: "connectors", label: "Per folder", group: "Connectors per folder", words: "connectors per folder project", only: ["single"] }, // i18n-ignore
  // GitHub: the GitHub row's detail inside Connectors (the sign-in and its GitHub App)
  { section: "connector-github", label: "Signed in", words: "github sign in login gh git account sign out log out logout disconnect" }, // i18n-ignore
  { section: "connector-github", label: "GitHub App", words: "github app taskdesk agents installation" }, // i18n-ignore
  { section: "connector-github", label: "Repositories", words: "github repos pick install access" }, // i18n-ignore
  { section: "connector-github", label: "Use your own GitHub App", words: "own github app self host self-hosted client id slug device flow" }, // i18n-ignore
  { section: "connector-github", label: "Your own GitHub App", group: "Use your own GitHub App", words: "how to set up own app docs" }, // i18n-ignore
  { section: "connector-github", label: "App slug", group: "Use your own GitHub App", words: "github app slug name" }, // i18n-ignore
  { section: "connector-github", label: "Client ID", group: "Use your own GitHub App", words: "github app client id iv23 oauth" }, // i18n-ignore
  { section: "connector-github", label: "Back to Taskdesk Agents", group: "Use your own GitHub App", words: "default reset github app" }, // i18n-ignore
  // Passwords (server)
  { section: "passwords", label: "Passwords", words: "vaults logins passkeys password manager autofill", only: ["server"] }, // i18n-ignore
  // Keys is a page inside Passwords and keys on every app: its row right under the Passwords switch.
  { section: "passwords", label: "Keys##api keys", words: "keys api keys tokens secrets programs connectors scripts", find: "Keys for programs and connectors" }, // i18n-ignore
  { section: "passwords", label: "Your vaults", words: "vault new vault level free approval never access agents", find: "Vaults", only: ["server"] }, // i18n-ignore
  { section: "passwords", label: "Who can use it", group: "Your vaults", words: "access level agents directly ask first never approval free vault", only: ["server"] }, // i18n-ignore
  { section: "passwords", label: "New vault", group: "Your vaults", words: "new vault create add vault level", find: "Add", only: ["server"] }, // i18n-ignore
  { section: "passwords", label: "Import", group: "Your vaults", words: "import passwords export file csv 1password bitwarden chrome firefox apple lastpass dashlane keepass proton nordpass keeper enpass roboform add", find: "Add", only: ["server"] }, // i18n-ignore
  { section: "passwords", label: "Connections", words: "connected password managers 1password bitwarden keepassxc sync copy", only: ["server"] }, // i18n-ignore
  { section: "passwords", label: "Devices", words: "devices phone computer key approve set up", only: ["server"] }, // i18n-ignore
  { section: "passwords", label: "Your devices", words: "devices phone computer mac key link linked set up this computer approve", find: "Your devices", only: ["server"] }, // i18n-ignore
  { section: "passwords", label: "Phone", group: "Your devices", words: "phone iphone android face id passwords vaults key", only: ["server"] }, // i18n-ignore
  { section: "passwords", label: "Computers", group: "Your devices", find: "Your devices", words: "computer computers mac windows pc linux set up remove passwords vaults key secure enclave windows hello device", only: ["server"] }, // i18n-ignore
  { section: "passwords", label: "Website logins", group: "Your devices", words: "approve logins touch id 1password", only: ["server"] }, // i18n-ignore
  { section: "passwords", label: "Copy a connected vault in", words: "copy sync connected vault", only: ["server"] }, // i18n-ignore
  { section: "passwords", label: "Connected password managers", words: "1password bitwarden keepassxc connected vaults", only: ["server"] }, // i18n-ignore
  { section: "passwords", label: "Connect a password manager", words: "connect a vault that fills at once 1password bitwarden vaultwarden keepassxc password manager service account token connect free", find: "Connected password managers", only: ["server"] }, // i18n-ignore
  { section: "passwords", label: "More", group: "Website logins", words: "more options", only: ["server"] }, // i18n-ignore
  { section: "passwords", label: "Sites with “Sign in with Google”", group: "More", words: "google sign in sso microsoft apple", only: ["server"] }, // i18n-ignore
  { section: "passwords", label: "Website logins now", words: "end now approved logins card key live revoke stop take back", find: "Website logins now", only: ["server"] }, // i18n-ignore
  // Secrets (every mode)
  { section: "secrets", label: "New key", words: "add key token api key store save new secret", find: "New key" }, // i18n-ignore
  { section: "secrets", label: "Needs you", words: "missing key failed check broken no value", find: "Needs you" }, // i18n-ignore
  { section: "secrets", label: "In use", words: "keys in use connector provider model", find: "In use" }, // i18n-ignore
  { section: "secrets", label: "Agents and scripts", words: "keys agents scripts deploys taskdesk secret", find: "Agents and scripts" }, // i18n-ignore
  { section: "secrets", label: "Level", group: "Keys##api keys", words: "fills at once asks you never for agents approval protect", find: "Level" }, // i18n-ignore
  { section: "secrets", label: "Used by", group: "Keys##api keys", words: "connector provider model voice messenger which uses", find: "Used by" }, // i18n-ignore
  { section: "secrets", label: "Environment variable name", group: "Keys##api keys", words: "name for scripts taskdesk secret get env variable script command", find: "Environment variable name" }, // i18n-ignore
  // Your computer (server)
  { section: "mac", label: "Paired computers", group: "Your computer", words: "mac pc pair forget default connected offline", find: "Your computer", only: ["server"] }, // i18n-ignore
  { section: "mac", label: "Computer use", words: "cua driver apps mac computer click type accessibility screen recording permissions" }, // i18n-ignore
  { section: "mac", label: "Import from your computer", words: "import move bring setup connectors keys memory claude.md rules git export-to migrate copy", only: ["server"] }, // i18n-ignore
  { section: "mac", label: "Closing your computer? Move its chats here first", words: "closing lid move tasks to server leave", find: "Closing your", only: ["server"] }, // i18n-ignore
  { section: "mac", label: "This computer", words: "this computer power sleep awake private" }, // i18n-ignore
  { section: "mac", label: "Keep the computer awake while chats work", group: "This computer", words: "sleep awake caffeinate lid closed battery", only: ["mac"] }, // i18n-ignore
  { section: "mac", label: "Also while the server runs chats here", group: "This computer", words: "keep awake sleep server sessions commands lid", only: ["mac"] }, // i18n-ignore
  { section: "mac", label: "Also while an agent uses this computer", group: "This computer", words: "keep awake sleep computer use cua lock lease chrome", only: ["mac"] }, // i18n-ignore
  { section: "mac", label: "Security", words: "security guard permissions approve without asking", only: ["server"] }, // i18n-ignore
  { section: "mac", label: "Run on my computer without asking", group: "Security", words: "auto approve commands run_on_mac without asking", find: "without asking", only: ["server"] }, // i18n-ignore
  { section: "mac", label: "Approve commands first", group: "Security", words: "computer guard guard touch id approval face id security mac guard", only: ["server"] }, // i18n-ignore
  { section: "mac", label: "One approval on the computer lasts", group: "Security", words: "approval lasts duration hours minutes window how long", only: ["server"] }, // i18n-ignore
  { section: "mac", label: "Computer access now", words: "end now approved grant live revoke stop take back", find: "Computer access now", only: ["server"] }, // i18n-ignore
  { section: "mac", label: "Command history", words: "what ran log history commands ran", only: ["server"] }, // i18n-ignore
  // Import from your computer
  { section: "import", label: "Connect your computer", group: "Import from your computer", words: "pair desktop app connect", only: ["server"] }, // i18n-ignore
  { section: "import", label: "Or from a terminal on your computer", group: "Import from your computer", words: "export-to ssh command line fallback", only: ["server"] }, // i18n-ignore
  { section: "import", label: "Which file, into which vault", group: "Import from your computer", words: "password export file vault csv 1pux import", only: ["server"] }, // i18n-ignore
  // Phone app
  { section: "phone", label: "Connect the phone app", words: "iphone android qr code pair connect scan testflight install", find: "Phone app" }, // i18n-ignore
  // People (People.tsx, admins of a shared server)
  // Add person is the button next to the title: its row opens at the top of this list.
  { section: "people", label: "People on this server", words: "people team members users admins list add person new user invite invite link join code teammate colleague login tailscale role member remove", only: ["mp"] }, // i18n-ignore
  // Telegram (Messenger.tsx)
  { section: "telegram", label: "Connect a bot", words: "telegram bot token botfather connect", find: "Connect a bot" }, // i18n-ignore
  { section: "telegram", label: "Bot token", group: "Connect a bot", words: "token key botfather" }, // i18n-ignore
  { section: "telegram", label: "Bot", words: "telegram bot connected disconnect" }, // i18n-ignore
  { section: "telegram", label: "Link your account", words: "link code telegram account start" }, // i18n-ignore
  { section: "telegram", label: "Who may write to the assistant", group: "Telegram", words: "allowlist allow telegram user id" }, // i18n-ignore
  { section: "telegram", label: "Add an account by ID", group: "Advanced", words: "telegram user id allow" }, // i18n-ignore
  { section: "telegram", label: "Privacy", group: "Telegram", words: "data privacy token log off", find: "Telegram" }, // i18n-ignore
  // Slack (Messenger.tsx)
  { section: "slack", label: "Connect a Slack app", words: "slack app manifest tokens connect socket mode", find: "Connect a Slack app" }, // i18n-ignore
  { section: "slack", label: "Bot token", group: "Connect a Slack app", words: "xoxb bot user oauth token install" }, // i18n-ignore
  { section: "slack", label: "App-level token", group: "Connect a Slack app", words: "xapp app level token connections write socket" }, // i18n-ignore
  { section: "slack", label: "App", words: "slack app workspace connected disconnect" }, // i18n-ignore
  { section: "slack", label: "Link your account", words: "link code slack account direct message" }, // i18n-ignore
  { section: "slack", label: "Who may write to the assistant", group: "Slack", words: "allowlist allow slack member id" }, // i18n-ignore
  { section: "slack", label: "Add an account by ID", group: "Advanced", words: "slack member id allow" }, // i18n-ignore
  { section: "slack", label: "Privacy", group: "Slack", words: "data privacy token log off", find: "Slack" }, // i18n-ignore
  { section: "discord", label: "Connect a Discord bot", words: "discord bot developer portal application token connect", find: "Connect a Discord bot" }, // i18n-ignore
  { section: "discord", label: "Bot token", group: "Connect a Discord bot", words: "discord bot token reset copy" }, // i18n-ignore
  { section: "discord", label: "Bot", words: "discord bot connected disconnect" }, // i18n-ignore
  { section: "discord", label: "Link your account", words: "link code discord account direct message server invite add" }, // i18n-ignore
  { section: "discord", label: "Who may write to the assistant", group: "Discord", words: "allowlist allow discord user id" }, // i18n-ignore
  { section: "discord", label: "Add an account by ID", group: "Advanced", words: "discord user id developer mode allow" }, // i18n-ignore
  { section: "discord", label: "Privacy", group: "Discord", words: "data privacy token log off", find: "Discord" }, // i18n-ignore
  { section: "email", label: "Connect a mailbox", words: "email mailbox imap smtp gmail icloud fastmail connect", find: "Connect a mailbox" }, // i18n-ignore
  { section: "email", label: "Mailbox address", group: "Connect a mailbox", words: "email address agent mailbox" }, // i18n-ignore
  { section: "email", label: "App password", group: "Connect a mailbox", words: "app password mail program security" }, // i18n-ignore
  { section: "email", label: "IMAP server", group: "Connect a mailbox", words: "imap server host port incoming" }, // i18n-ignore
  { section: "email", label: "SMTP server", group: "Connect a mailbox", words: "smtp server host port outgoing" }, // i18n-ignore
  { section: "email", label: "Mailbox", words: "mailbox connected disconnect email" }, // i18n-ignore
  { section: "email", label: "Link your address", group: "Email", words: "link code email address mail subject" }, // i18n-ignore
  { section: "email", label: "Who may write to the assistant", group: "Email", words: "allowlist allow email address sender" }, // i18n-ignore
  { section: "email", label: "Add an address", group: "Advanced", words: "email address allow sender" }, // i18n-ignore
  { section: "email", label: "Privacy", group: "Email", words: "data privacy password log off", find: "Email" }, // i18n-ignore
  // Personal assistant
  { section: "chats", label: "Messenger apps", words: "personal assistant chat apps messengers whatsapp telegram slack discord email" }, // i18n-ignore
  { section: "chats", label: "Personal assistant", words: "whatsapp telegram slack discord email messenger chat" }, // i18n-ignore
  { section: "chats", label: "WhatsApp", find: "WhatsApp" }, // i18n-ignore
  { section: "chats", label: "Telegram", find: "Telegram" }, // i18n-ignore
  { section: "chats", label: "Slack", find: "Slack" }, // i18n-ignore
  { section: "chats", label: "Discord", find: "Discord" }, // i18n-ignore
  { section: "chats", label: "Email", find: "Email" }, // i18n-ignore
  // WhatsApp
  { section: "whatsapp", label: "Step 1: Your own WhatsApp number", words: "own personal number my whatsapp", find: "Step 1: Your own WhatsApp number" }, // i18n-ignore
  { section: "whatsapp", label: "Your WhatsApp number", group: "Step 1: Your own WhatsApp number", words: "own personal phone number" }, // i18n-ignore
  { section: "whatsapp", label: "Step 2: A second WhatsApp for Taskdesk", words: "second number whatsapp business esim sim prepaid", find: "Step 2: A second WhatsApp for Taskdesk" }, // i18n-ignore
  { section: "whatsapp", label: "Step 3: Link the second WhatsApp", words: "link a number whatsapp qr code pairing code", find: "Step 3: Link the second WhatsApp" }, // i18n-ignore
  { section: "whatsapp", label: "Privacy", group: "WhatsApp", words: "data privacy log stored off" }, // i18n-ignore
  { section: "whatsapp", label: "Your chat", words: "chat assistant" }, // i18n-ignore
  { section: "whatsapp", label: "Runs on the number of", group: "Your chat", words: "shared number guest invite" }, // i18n-ignore
  { section: "whatsapp", label: "Linked number", words: "linked device number unlink" }, // i18n-ignore
  { section: "whatsapp", label: "The second number", group: "Step 3: Link the second WhatsApp", words: "phone number" }, // i18n-ignore
  { section: "whatsapp", label: "Agent's folder for this chat", group: "Linked number", words: "notes folder threads" }, // i18n-ignore
  { section: "whatsapp", label: "Who may write to the assistant", words: "allowlist allow numbers contacts invite" }, // i18n-ignore
  { section: "whatsapp", label: "Add a number", group: "Who may write to the assistant", words: "allow number contact" }, // i18n-ignore
  { section: "whatsapp", label: "Share this number", words: "invite share guest code another person team", only: ["mp"] }, // i18n-ignore
  { section: "whatsapp", label: "Invite", group: "Share this number", words: "invite code guest person share", only: ["mp"] }, // i18n-ignore
  // Browser
  { section: "browser", label: "Agent browser", words: "taskdesk chrome profile send login share", only: ["mac"] }, // i18n-ignore
  { section: "browser", label: "Live view", words: "server browser chrome watch sign in paste key", only: ["server"] }, // i18n-ignore
  { section: "browser", label: "Home IP", words: "residential proxy isp iproyal careful ban locked account blocked meta linkedin", only: ["server"] }, // i18n-ignore
  { section: "browser", label: "Network exit per site", words: "proxy exit vpn country careful residential ip cloudflare bot check route", only: ["server"] }, // i18n-ignore
  { section: "browser", label: "Sign out after each chat", words: "sensitive sites wipe cookies sign out production dashboard", only: ["server"] }, // i18n-ignore
  { section: "home-ip", label: "Home IP", words: "residential proxy isp iproyal careful remove", only: ["server"] }, // i18n-ignore
  { section: "home-ip", label: "Set up", group: "Home IP", words: "residential proxy isp iproyal buy login", only: ["server"] }, // i18n-ignore
  { section: "home-ip", label: "Recommended provider", words: "iproyal residential isp proxy buy", only: ["server"] }, // i18n-ignore
  { section: "home-ip", label: "Proxy address", words: "proxy login user password host port paste", only: ["server"] }, // i18n-ignore
  { section: "home-ip", label: "Every site through the home IP", words: "always all sites residential proxy default exit", only: ["server"] }, // i18n-ignore
  { section: "browser-sites", label: "All other sites", words: "proxy exit vpn country careful residential ip cloudflare bot check captcha route", only: ["server"] }, // i18n-ignore
  { section: "browser-sites", label: "Find a site", words: "search filter site list careful", only: ["server"] }, // i18n-ignore
  { section: "browser-sites", label: "Add a site", words: "proxy exit careful route move site", only: ["server"] }, // i18n-ignore
  { section: "browser-signout", label: "Add a site", group: "Sign out after each chat", words: "sensitive sites wipe cookies sign out production dashboard", only: ["server"] }, // i18n-ignore
  { section: "browser", label: "Your Chrome", group: "Your Chrome", words: "chrome extension browser_mac tabs bridge connect install web store add to chrome connect code pair", only: ["server"] }, // i18n-ignore
  { section: "browser", label: "Retry failed browser steps on my computer", group: "Your Chrome", words: "captcha bot check cloudflare fallback server browser browser_mac retry failed blocked computer pc", find: "Retry failed browser", only: ["server"] }, // i18n-ignore
  // Webhooks
  { section: "webhooks", label: "Webhooks", words: "incoming webhook url token ci sentry form funnel" }, // i18n-ignore
  { section: "webhooks", label: "New webhook URL", group: "Webhooks", words: "secret url token copy curl" }, // i18n-ignore
  { section: "webhooks", label: "Active webhooks", group: "Webhooks", words: "list revoke active tokens" }, // i18n-ignore
  { section: "webhooks", label: "New webhook", group: "Active webhooks", words: "add new create incoming webhook token", find: "Active webhooks" }, // i18n-ignore
  { section: "webhooks", label: "No incoming webhooks yet", group: "Active webhooks", words: "empty off" }, // i18n-ignore
  { section: "webhooks", label: "Create webhook", words: "add new incoming webhook token form", find: "Active webhooks" }, // i18n-ignore
  { section: "webhooks", label: "Name", group: "Create webhook", words: "webhook label title", find: "Active webhooks" }, // i18n-ignore
  { section: "webhooks", label: "Default folder", group: "Create webhook", words: "cwd directory path repo", find: "Active webhooks" }, // i18n-ignore
  { section: "webhooks", label: "May reply to existing chats", group: "Create webhook", words: "reply taskId existing task allowReply link pull request deploy route same task", find: "Active webhooks" }, // i18n-ignore
  { section: "webhooks", label: "Secret token", group: "Create webhook", words: "generate create token key", find: "Active webhooks" }, // i18n-ignore
];

/** The connectors one click adds (Connectors page): "slack" finds Slack. */
export function catalogEntries(mp: boolean): SettingsEntry[] {
  return CATALOG.map((c) => ({ section: mp ? "logins" : "connectors", label: c.title, group: "Connect a service", words: `${c.about} ${c.id} connector`, find: c.title }));
}

const wordsOf = (s: string) => fold(s).split(/[^\p{L}\p{N}.+]+/u).filter(Boolean);

/** Edit distance, stopped early above `max` (only 0, 1 or 2 matter here). */
function near(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev2: number[] | null = null;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      // a swap of two letters counts as one ("notifcation", "seting")
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
      best = Math.min(best, cur[j]);
    }
    if (best > max) return false;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length] <= max;
}

/** How well one typed word fits a list of words: 3 a word starts with it, 2 inside a word (only where `inside`: a
 *  label, never the other words, where "voice" would find "invoices"), 1 a typo away, 0 no. */
function fit(t: string, words: string[], inside = true): number {
  let best = 0;
  for (const w of words) {
    if (w.startsWith(t)) return 3;
    if (inside && t.length >= 3 && w.includes(t)) best = Math.max(best, 2);
    else if (t.length >= 4 && w.length >= 3) {
      const typos = t.length >= 7 ? 2 : 1;
      if (near(t, w, typos) || (w.length > t.length && near(t, w.slice(0, t.length), typos))) best = Math.max(best, 1);
    }
  }
  return best;
}

type Row = { key: string; section: SettingsId; sectionLabel: string; label: string; group?: string; words?: string; find: string; isSection: boolean };

/** Every row the search may show here, the sections themselves first. */
export function settingsRows(sections: { id: SettingsId; label: string }[], ctx: SearchCtx, extra: SettingsEntry[] = []): Row[] {
  const name = new Map(sections.map((s) => [s.id, s.label]));
  const fits = (o: Only) => (o === "server" ? ctx.server : o === "mac" ? !ctx.server : o === "mp" ? ctx.mp : o === "single" ? !ctx.mp : ctx.electron);
  const rows: Row[] = sections.map((s) => ({ key: `section:${s.id}`, section: s.id, sectionLabel: s.label, label: s.label, words: SECTION_WORDS[s.id], find: "", isSection: true }));
  const seen = new Set<string>();
  for (const e of [...SETTINGS_INDEX, ...extra]) {
    const sectionLabel = name.get(e.section);
    if (!sectionLabel || (e.only && !e.only.every(fits))) continue;
    const key = `${e.section}:${e.label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // Shown in the person's language (web/i18n.ts); the English label stays findable through the other words.
    const label = t(e.label);
    const words = label === e.label ? e.words : `${e.words ?? ""} ${e.label}`.trim();
    rows.push({ key, section: e.section, sectionLabel, label, group: e.group && t(e.group), words, find: e.find ? t(e.find) : label, isSection: false });
  }
  return rows;
}

/** Where a hit is, under its label: "Section › Block", each name once. A block named like its section ("Features ›
 *  Features") or like the row itself says nothing twice; a section hit says "Section". `tr` shows the names in the
 *  person's language (the comparison stays on the English). */
export function hitWhere(h: Pick<SettingsHit, "isSection" | "sectionLabel" | "group" | "label">, tr: (s: string) => string = (s) => s): string {
  if (h.isSection) return tr("Section");
  const parts: string[] = [];
  for (const x of [h.sectionLabel, h.group]) if (x && x !== h.label && x !== parts[parts.length - 1]) parts.push(x);
  return parts.map((x) => tr(x)).join(" › ");
}

/** The rows that fit what was typed, best first: every typed word must fit the label, its block, its section or its
 *  other words. A label that starts with the query wins, then words at a word's start, then inside a word, then typos. */
export function searchSettings(q: string, rows: Row[], limit = 40): SettingsHit[] {
  const query = fold(q).trim();
  const typed = terms(q).flatMap((term) => term.includes(" ") ? [term] : wordsOf(term));
  if (!typed.length) return [];
  const hits: SettingsHit[] = [];
  for (const r of rows) {
    const label = wordsOf(r.label);
    const place = wordsOf(`${r.group ?? ""} ${r.sectionLabel}`);
    const other = wordsOf(r.words ?? "");
    let score = 0;
    let ok = true;
    for (const t of typed) {
      if (t.includes(" ")) {
        const phrase = (text: string) => fold(text).replace(/ +/g, " ").includes(t);
        const exact = phrase(r.label) ? 12 : phrase(r.words ?? "") ? 6 : phrase(`${r.group ?? ""} ${r.sectionLabel}`) ? 4.5 : 0;
        if (!exact) {
          ok = false;
          break;
        }
        score += exact;
        continue;
      }
      const a = fit(t, label) * 4;
      const b = fit(t, other, false) * 2;
      const c = fit(t, place, false) * 1.5;
      const s = Math.max(a, b, c);
      if (!s) {
        ok = false;
        break;
      }
      score += s;
    }
    if (!ok) continue;
    const l = fold(r.label);
    if (l === query) score += 40;
    else if (l.startsWith(query)) score += 20;
    else if (l.includes(query)) score += 8;
    if (r.isSection) score += 6;
    hits.push({ key: r.key, section: r.section, sectionLabel: r.sectionLabel, label: r.label, group: r.group, find: r.find, score, isSection: r.isSection });
  }
  return hits.sort((a, b) => b.score - a.score || a.label.length - b.label.length).slice(0, limit);
}

/** The parts of a label to mark for what was typed: [text, marked][] (a word's start or inside a word). */
export function markParts(label: string, q: string): [string, boolean][] {
  return hitParts(label, q).map(({ text, hit }) => [text, hit]);
}

/** The element on the open section that shows a row: the smallest one whose text starts with `find` (else contains
 *  it), lifted to its row or block so the whole row lights up. Null when the page does not show it (yet). */
export function findRow(pane: HTMLElement, find: string): HTMLElement | null {
  const want = fold(find).trim();
  if (!want) return null;
  const all = pane.querySelectorAll<HTMLElement>(".set-label, .mrow-name, .mgroup-head, h2, label, .mrow, button, span, div");
  let starts: HTMLElement | null = null;
  let contains: HTMLElement | null = null;
  // The text a row shows: an ⓘ card's text (hidden until opened) does not count.
  const shown = (el: HTMLElement) => {
    if (!el.querySelector(".infotip-card")) return el.textContent ?? "";
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelectorAll(".infotip-card").forEach((c) => c.remove());
    return copy.textContent ?? "";
  };
  for (const el of all) {
    if (el.closest(".infotip-card")) continue;
    const text = fold(shown(el)).trim();
    if (!text || text.length > want.length + 60) continue;
    if (text.startsWith(want)) {
      if (!starts || starts.contains(el)) starts = el;
    } else if (text.includes(want) && (!contains || contains.contains(el))) contains = el;
  }
  const el = starts ?? contains;
  return el ? (el.closest<HTMLElement>(".mrow, .mgroup-head, .mpage-head, .mac-pending") ?? el) : null;
}
