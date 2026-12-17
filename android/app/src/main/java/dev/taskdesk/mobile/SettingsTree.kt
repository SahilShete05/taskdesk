package dev.taskdesk.mobile

/**
 * Android's Settings as a plain list: the profile entry, the root's groups and sections in their order, and for every
 * page (Profile, Sessions, To-dos (Import to-dos inside it), Notifications, Voice, App, Keybindings, AI providers, Memory, Connectors, GitHub, Passwords and keys (Keys inside it), Agent
 * browser, Messenger apps, Webhooks, Your computer, Environments, Maintenance, AI cost, Team) their group
 * titles and row labels in order. web/settings.cases.json
 * is the spec (the same Settings on web, iPhone and Android; web/settingstree.ts and ios/Taskdesk/SettingsTree.swift keep
 * their own list); SettingsTreeTest checks this one against the spec's "android" entries. The screens read their headers
 * and labels from here (ui/SettingsScreen.kt walks `groups` and `sectionsIn`, the pages take `Profile.NAME`, …), so a
 * change in the spec fails the test until the app follows. Labels are English tr() keys, translated where they show.
 * Runtime conditions (the demo, a single computer, a paired computer) may hide an entry, never move or rename it.
 */
object SettingsTree {
    /** `parent`: a page inside that section (the spec's `parent`, Keys in Passwords and keys), not a row of the list. */
    data class Section(val id: String, val label: String, val group: String, val parent: String? = null) {
        /** The tr() key of the label: the label itself, or with a context where its plain English key means something
         *  else elsewhere ("Voice" the section, as the web's `labelKey` in web/settingstree.ts). */
        val key: String get() = when (id) {
            "voice" -> "Voice##settings section"
            "secrets" -> "Keys##api keys"
            else -> label
        }
    }
    data class Group(val title: String, val rows: List<String>)

    /** The profile row at the top of Settings (a row like the others, the person's picture or initial in its icon's
     *  place): the page's title, and no second line (PROFILE_SUB is empty). */
    val profile = Section("profile", "Profile settings", "")
    const val PROFILE_SUB = ""

    val groups = listOf("Preferences", "AI agents", "Connections", "Taskdesk")

    val sections = listOf(
        Section("behavior", "Chats", "Preferences"),
        Section("todos", "To-dos", "Preferences"),
        Section("todo-import", "Import to-dos", "Preferences", parent = "todos"),
        Section("notifications", "Notifications", "Preferences"),
        Section("voice", "Voice", "Preferences"),
        Section("app", "App", "Preferences"),
        Section("keybindings", "Keybindings", "Preferences"),
        Section("accounts", "AI providers", "AI agents"),
        Section("memory", "Memory", "AI agents"),
        Section("usage", "AI cost", "AI agents"),
        Section("connectors", "Connectors", "Connections"),
        Section("connector-github", "GitHub", "Connections"),
        Section("passwords", "Passwords and keys", "Connections"),
        Section("secrets", "Keys", "Connections", parent = "passwords"),
        Section("browser", "Agent browser", "Connections"),
        Section("chats", "Messenger apps", "Connections"),
        Section("webhooks", "Webhooks", "Connections"),
        Section("mac", "Your computer", "Taskdesk"),
        Section("places", "Environments", "Taskdesk"),
        Section("care", "Maintenance", "Taskdesk"),
        Section("people", "Team", "Taskdesk"),
    )

    /** Page ids of sections that were split or merged by domain (deep links, notifications, saved pages): the page that
     *  has their rows now (Network's blocks are on Environments). Kept until 2027-06-30 (the web's MOVED in web/App.tsx). */
    val moved = mapOf("general" to "places", "features" to "app", "phone" to "places", "network" to "places")

    fun section(id: String): Section = sections.first { it.id == (moved[id] ?: id) }
    /** The rows of one group in the list: a page inside another section (`parent`) is not one of them. */
    fun sectionsIn(group: String): List<Section> = sections.filter { it.group == group && it.parent == null }

    /** The tr() key of a page's row: the label, or the section's key when the row opens a page inside (Keys). */
    fun rowKey(label: String): String = if (label == Passwords.KEYS) section("secrets").key else label

    /** Settings › Profile (ProfilePage): who you are. */
    object Profile {
        const val NAME = "Your name"
        const val PICTURE = "Profile picture"
        const val SIGNED_IN_AS = "Signed in as"
        val groups = listOf(
            Group("", listOf(NAME, PICTURE, SIGNED_IN_AS)),
        )
    }

    /** Settings › Chats (BehaviorPage): the task list, what needs you, and how new tasks start. */
    object Behavior {
        const val TASK_LIST = "Chat list"
        const val WORKING_SEPARATELY = "Show working chats separately"
        const val SHOW_BOTS = "Show Bots"
        const val ONLY_MINE = "Only my chats"
        const val IN_CHAT = "In the chat"
        const val CHAT_STEPS = "Steps in the chat"
        const val NEEDS_YOU = "Needs you"
        const val SORT_URGENCY = "Sort by urgency"
        const val NEXT_TASK = "Open the next chat after a decision"
        const val QUIET_FYI = "Scheduled runs decide what needs you"
        const val NEW_TASKS = "New chats"
        const val DEFAULT_FOLDER = "Default folder"
        const val SAME_TASK = "Follow-ups in the same chat"
        const val NAMES_IN_APP_LANGUAGE = "Chat names in the app's language"
        val groups = listOf(
            Group(TASK_LIST, listOf(WORKING_SEPARATELY, SHOW_BOTS, ONLY_MINE)),
            Group(IN_CHAT, listOf(CHAT_STEPS)),
            Group(NEEDS_YOU, listOf(SORT_URGENCY, NEXT_TASK, QUIET_FYI)),
            Group(NEW_TASKS, listOf(DEFAULT_FOLDER, SAME_TASK, NAMES_IN_APP_LANGUAGE)),
        )
    }

    /** Settings › To-dos (ui/TodoSettings.kt TodosSettingsPage): how the To-dos tab looks, the groups, and the row into
     *  Import to-dos (a page inside it). */
    object Todos {
        const val VIEW = "View"
        /** The To-dos tab on this device (SideHide `todos`): its one switch, not under App › Sidebar. */
        const val SHOW_IN_SIDEBAR = "Show in the sidebar"
        const val TODO_STYLE = "To-do style"
        const val SHOW_DONE = "Show done ones"
        const val AI_AGENTS = "AI agents"
        const val AGENT_TODOS = "Add and edit to-dos"
        const val GROUPS = "Groups"
        const val BRING_IN = "Bring in to-dos"
        /** The row that opens Import to-dos (TodoImportPage), the spec's child `todo-import`. */
        const val IMPORT = "Import to-dos"
        val groups = listOf(
            Group(VIEW, listOf(SHOW_IN_SIDEBAR, TODO_STYLE, SHOW_DONE)),
            Group(AI_AGENTS, listOf(AGENT_TODOS)),
            Group(GROUPS, emptyList()),
            Group(BRING_IN, listOf(IMPORT)),
        )
    }

    /** Settings › To-dos › Import to-dos (TodoImportPage): one row per source, each opening its own page. */
    object TodoImport {
        const val LINEAR = "Linear"
        const val GITHUB = "GitHub Issues"
        const val CSV = "CSV file"
        val groups = listOf(
            Group("", listOf(LINEAR, GITHUB, CSV)),
        )
    }

    /** Settings › Notifications (NotificationsPage): this phone's push, its sound when a task needs you, and the kinds that reach it. */
    object Notifications {
        const val NOTIFICATIONS = "Notifications"
        const val SOUND = "Sound when a chat needs you"
        const val REACHES = "What reaches this device"
        val groups = listOf(
            Group("", listOf(NOTIFICATIONS, SOUND)),
            Group(REACHES, emptyList()),
        )
    }

    /** Settings › Voice (VoicePage). */
    object Voice {
        const val VOICE_INPUT = "Voice input"
        const val TRANSCRIBE_WITH = "Speech service"
        const val TEST = "Test dictation"
        const val LANGUAGES = "Languages"
        const val LIVE_TEXT = "Live text"
        const val DICTIONARY = "Your dictionary"
        const val SNIPPETS = "Your snippets"
        const val ADVANCED = "Advanced"
        const val SKIP_SILENCE = "Skip silence"
        const val REMOVE_FILLERS = "Remove filler words"
        const val CLEANUP = "Clean up transcripts"
        const val CLEANUP_MODEL = "Clean-up model"
        val groups = listOf(
            Group("", listOf(VOICE_INPUT, TRANSCRIBE_WITH, TEST, LANGUAGES, LIVE_TEXT)),
            Group(DICTIONARY, emptyList()),
            Group(SNIPPETS, emptyList()),
            Group(ADVANCED, listOf(SKIP_SILENCE, REMOVE_FILLERS, CLEANUP, CLEANUP_MODEL)),
        )
    }

    /** Settings › App (AppPage): the app's language, Developer tools, visible sections, links, this device and help. */
    object App {
        const val LANGUAGE = "Language"
        const val APPEARANCE = "Appearance"
        const val DEVELOPER = "Developer tools"
        const val CLIPBOARD = "Agents may use the clipboard"
        const val SIDEBAR = "Sidebar"
        const val LATER = "Later"
        const val SCHEDULED = "Scheduled"
        const val TODOS = "To-dos"
        const val LINKS = "Links"
        const val OPEN_LINKS = "Open links in"
        const val THIS_DEVICE = "This device"
        const val FULL_WIDTH = "Chat full width on a wide screen"
        const val HAPTICS = "Haptics"
        const val HELP = "Help"
        const val WELCOME_TOUR = "Welcome tour"
        const val ADVANCED = "Advanced"
        const val INBOX = "Inbox"
        const val UNDO_SEND = "Undo send"
        const val PRIVACY = "Privacy policy"
        val groups = listOf(
            Group("", listOf(LANGUAGE, APPEARANCE, DEVELOPER, CLIPBOARD)),
            Group(SIDEBAR, listOf(LATER, SCHEDULED)),
            Group(LINKS, listOf(OPEN_LINKS)),
            Group(THIS_DEVICE, listOf(FULL_WIDTH, HAPTICS)),
            Group(HELP, listOf(WELCOME_TOUR, PRIVACY)),
            Group(ADVANCED, listOf(INBOX, UNDO_SEND)),
        )
    }

    /** Settings › Maintenance (CarePage): updates and their settings first, then the care of Taskdesk itself. */
    object Care {
        const val UPDATES = "Updates"
        const val UPDATE_SETTINGS = "Update settings"
        const val HEALTHY = "Automatic repairs"
        const val NIGHTLY = "Nightly check-up"
        const val LAST_NIGHTLY = "Last check-up"
        const val BUG_REPORTS = "Bug reports"
        const val REPORT = "Report a bug or share an idea"
        const val SHOW_REPORTS = "Show all reported bugs"
        const val FAILURES = "Failures, last 7 days"
        const val SHOW_FAILURES = "Show all failures"
        const val ADVANCED = "Advanced"
        const val REPAIR = "Repair failures at once"
        const val REPORT_PROBLEMS = "Send problems to the Taskdesk team"
        const val OFFER_REPORT = "Offer a report when Taskdesk hits an error"
        val groups = listOf(
            Group("", listOf(UPDATES)),
            Group(UPDATE_SETTINGS, emptyList()),
            Group(HEALTHY, listOf(NIGHTLY, LAST_NIGHTLY)),
            Group(BUG_REPORTS, listOf(REPORT, SHOW_REPORTS)),
            Group(FAILURES, listOf(SHOW_FAILURES)),
            Group(ADVANCED, listOf(REPAIR, REPORT_PROBLEMS, OFFER_REPORT)),
        )
    }

    /** Settings › AI providers (AiModelsPage). */
    object Accounts {
        const val ADD_PROVIDER = "Add provider"
        const val PREFERRED_MODEL = "Preferred AI model"
        const val AUTOMATIC_PREFERS = "Automatic choice prefers"
        const val SUBSCRIPTION_ORDER = "Priority of usage"
        const val CLAUDE = "Claude"
        const val ADVANCED = "Advanced"
        const val COMPACT = "Compact long chats at"
        val groups = listOf(
            Group("", listOf(ADD_PROVIDER, PREFERRED_MODEL, AUTOMATIC_PREFERS, SUBSCRIPTION_ORDER)),
            Group(CLAUDE, emptyList()),
            Group(ADVANCED, listOf(COMPACT)),
        )
    }

    /** Settings › Connectors (ConnectorsScreen). */
    object Connectors {
        const val NEEDS_YOU = "Needs you"
        const val CONNECTED = "Connected"
        const val KEYS = "Keys and tokens"
        const val CONNECT_SERVICE = "Connect a service"
        // The phone's own blocks (approvals happen on the phone): connectors at the level "Asks you".
        const val ASKS_ACCESS = "Asks for access"
        const val ACCESS_NOW = "Account access now"
        const val ASK_CONNECTORS = "Connectors that ask you"
        const val EARLIER = "Earlier"
        const val EARLIER_ACCESSES = "Earlier accesses"
        val groups = listOf(
            Group(NEEDS_YOU, emptyList()),
            Group(CONNECTED, listOf(KEYS)),
            Group(CONNECT_SERVICE, emptyList()),
            Group(ASKS_ACCESS, emptyList()),
            Group(ACCESS_NOW, emptyList()),
            Group(ASK_CONNECTORS, emptyList()),
            Group(EARLIER, listOf(EARLIER_ACCESSES)),
        )
    }

    /** Settings › Passwords and keys (ProtectedScreen). */
    object Passwords {
        /** The module's switch on top (web/features.ts "passwords"), a server only. */
        const val MODULE = "Passwords"
        /** The row that opens Keys (SecretsPage): a page inside Passwords and keys on every app, under the switch. */
        const val KEYS = "Keys"
        const val VAULTS = "Your vaults"
        const val CONNECTED_MANAGERS = "Connected password managers"
        const val CONNECT_MANAGER = "Connect a password manager"
        // The phone's own blocks: website logins and SMS codes approved here, and the phone's own autofill service.
        const val ASKS_LOGIN = "Asks for a website login"
        const val LOGINS_NOW = "Website logins now"
        const val ASKS_SMS = "Asks for an SMS code"
        const val SMS_CODES = "SMS codes"
        const val FILL_OTHER_APPS = "Fill in other apps"
        const val NEW_VAULT = "New vault"
        const val IMPORT = "Import"
        const val DEVICES = "Your devices"
        const val PHONE = "Phone"
        const val COMPUTERS = "Computers"
        const val WEBSITE_LOGINS = "Website logins"
        const val COPY_IN = "Copy a connected vault in"
        val groups = listOf(
            Group("", listOf(MODULE, KEYS)),
            Group(VAULTS, listOf(NEW_VAULT, IMPORT)),
            Group(DEVICES, listOf(PHONE, COMPUTERS, WEBSITE_LOGINS)),
            Group(COPY_IN, emptyList()),
            Group(CONNECTED_MANAGERS, emptyList()),
            Group(CONNECT_MANAGER, emptyList()),
            Group(ASKS_LOGIN, emptyList()),
            Group(LOGINS_NOW, emptyList()),
            Group(ASKS_SMS, emptyList()),
            Group(SMS_CODES, emptyList()),
            Group(FILL_OTHER_APPS, emptyList()),
        )
    }

    /** Settings › Your computer (ComputerScreen). */
    object Mac {
        /** The module's switch on top (web/features.ts "computerUse"). */
        const val COMPUTER_USE = "Computer use"
        const val IMPORT = "Import from your computer"
        const val CLOSING = "Closing your computer? Move its chats here first"
        const val SECURITY = "Security"
        const val RUN_WITHOUT_ASKING = "Run on my computer without asking"
        const val APPROVE_FIRST = "Approve commands first"
        const val APPROVAL_LASTS = "One approval lasts"
        // The phone's own blocks: the computer's requests this phone approves, and the accesses open now.
        const val ASKS = "Asks for your computer"
        const val ACCESS_NOW = "Computer access now"
        const val HISTORY = "Command history"
        val groups = listOf(
            Group("", listOf(COMPUTER_USE, IMPORT, CLOSING)),
            Group(SECURITY, listOf(RUN_WITHOUT_ASKING, APPROVE_FIRST, APPROVAL_LASTS)),
            Group(ASKS, emptyList()),
            Group(ACCESS_NOW, emptyList()),
            Group(HISTORY, emptyList()),
        )
    }

    /** Settings › Environments (DevicesScreen): Add, the network map and grouped list, placement, and shared links. */
    object Places {
        const val ADD_PHONE = "Add phone"
        const val ADD_COMPUTER = "Add computer"
        const val ADD_SERVER = "Add server"
        const val ADD_SSH = "Add SSH environment"
        const val SERVERS = "Servers"
        const val COMPUTERS = "Computers"
        const val PHONES = "Phones"
        const val SSH_ENVIRONMENTS = "SSH environments"
        const val WHERE_NEW_TASKS = "Where new chats run"
        const val USE_MAC = "Use my computer for chats"
        const val TASKS_AT_ONCE = "Chats on my computer at once"
        const val SHARED_LINKS = "Shared links"
        val groups = listOf(
            Group("", listOf(ADD_PHONE, ADD_COMPUTER, ADD_SERVER, ADD_SSH)),
            Group(SERVERS, emptyList()),
            Group(COMPUTERS, emptyList()),
            Group(PHONES, emptyList()),
            Group(SSH_ENVIRONMENTS, emptyList()),
            Group(WHERE_NEW_TASKS, listOf(USE_MAC, TASKS_AT_ONCE)),
            Group(SHARED_LINKS, emptyList()),
        )
    }

    /** Settings › AI cost (UsageReportScreen). */
    object Usage {
        const val WHAT_YOU_PAY = "What you pay"
        const val BY_PROVIDER = "By provider"
        const val PER_DAY = "Per day"
        const val PER_PERSON = "Per person"
        const val PER_TASK = "Per chat"
        val groups = listOf(
            Group(WHAT_YOU_PAY, emptyList()),
            Group(BY_PROVIDER, emptyList()),
            Group(PER_DAY, emptyList()),
            Group(PER_PERSON, emptyList()),
            Group(PER_TASK, emptyList()),
        )
    }

    /** Settings › Memory (MemoryPage). */
    object Memory {
        const val HOW = "How agents remember"
        const val NEW_NOTE = "New note"
        const val NOTES = "Notes"
        const val ADVANCED = "Advanced"
        const val IMPORT = "Import the models' own memories"
        const val CLEAN_UP = "Notes to clean up"
        const val TRASH = "Trash"
        val groups = listOf(
            Group("", listOf(HOW)),
            Group(NEW_NOTE, emptyList()),
            Group(NOTES, emptyList()),
            Group(ADVANCED, listOf(IMPORT, CLEAN_UP, TRASH)),
        )
    }

    /** Settings › Messenger apps (ChatAppsPage): the Personal assistant switch, then one row per messenger, each opening its own
     *  page (a child, not in the spec). */
    object Chats {
        /** The module's switch on top (web/features.ts "assistant"). */
        const val ASSISTANT = "Personal assistant"
        const val WHATSAPP = "WhatsApp"
        const val TELEGRAM = "Telegram"
        const val SLACK = "Slack"
        const val DISCORD = "Discord"
        const val EMAIL = "Email"
        val groups = listOf(Group("", listOf(ASSISTANT, WHATSAPP, TELEGRAM, SLACK, DISCORD, EMAIL)))
    }

    /** Settings › Passwords and keys › Keys (SecretsPage). */
    object Secrets {
        const val NEW_KEY = "New key"
        const val NEEDS_YOU = "Needs you"
        const val IN_USE = "In use"
        const val AGENTS = "Agents and scripts"
        val groups = listOf(
            Group("", listOf(NEW_KEY)),
            Group(NEEDS_YOU, emptyList()),
            Group(IN_USE, emptyList()),
            Group(AGENTS, emptyList()),
        )
    }

    /** Settings › Webhooks (WebhooksPage). */
    object Webhooks {
        const val NEW_URL = "New webhook URL"
        const val ACTIVE = "Active webhooks"
        const val NEW_WEBHOOK = "New webhook"
        const val CREATE = "Create webhook"
        const val NAME = "Name"
        const val DEFAULT_FOLDER = "Default folder"
        const val MAY_REPLY = "May reply to existing chats"
        const val SECRET_TOKEN = "Secret token"
        val groups = listOf(
            Group(NEW_URL, emptyList()),
            Group(ACTIVE, listOf(NEW_WEBHOOK)),
            Group(CREATE, listOf(NAME, DEFAULT_FOLDER, MAY_REPLY, SECRET_TOKEN)),
        )
    }

    /** Settings › Agent browser (AgentBrowserPage): a server's browser, and your own Chrome on your computer. */
    object Browser {
        const val LIVE_VIEW = "Live view"
        const val HOME_IP = "Home IP"
        const val EXITS = "Network exit per site"
        const val SIGN_OUT = "Sign out after each chat"
        // On the child pages Network exit per site and Sign out after each task (not in the spec).
        const val ADD_SITE = "Add a site"
        const val YOUR_CHROME = "Your Chrome"
        const val RETRY_ON_COMPUTER = "Retry failed browser steps on my computer"
        // On the child page Network exit per site (not in the spec, like the web's `browser-sites`).
        const val ALL_OTHER = "All other sites"
        val groups = listOf(
            Group("", listOf(LIVE_VIEW, HOME_IP, EXITS, SIGN_OUT)),
            Group(YOUR_CHROME, listOf(YOUR_CHROME, RETRY_ON_COMPUTER)),
        )
    }

    /** Settings › GitHub (GithubPage): the sign-in, the GitHub App and its repositories, then a self-hoster's own app. */
    object Github {
        const val SIGNED_IN = "Signed in"
        const val APP = "GitHub App"
        const val REPOSITORIES = "Repositories"
        const val USE_OWN = "Use your own GitHub App"
        const val OWN_APP = "Your own GitHub App"
        const val SLUG = "App slug"
        const val CLIENT_ID = "Client ID"
        const val BACK_TO_DEFAULT = "Back to Taskdesk Agents"
        val groups = listOf(
            Group("", listOf(SIGNED_IN, APP, REPOSITORIES)),
            Group(USE_OWN, listOf(OWN_APP, SLUG, CLIENT_ID, BACK_TO_DEFAULT)),
        )
    }

    /** Settings › Team (PeoplePage), admins of a shared server. */
    // Add person is the button at the top right: its row opens at the top of this list.
    object People {
        const val ON_SERVER = "People on this server"
        val groups = listOf(
            Group(ON_SERVER, emptyList()),
        )
    }

    /** Settings › Keybindings (ui/Keybindings.kt): listed while a hardware keyboard is connected (PhoneKeys.kt). */
    object Keys {
        const val HINTS = "Shortcut hints"
        val groups = listOf(
            Group("", listOf(HINTS)),
        )
    }

    /** The pages with a spec, by the spec's page id. */
    val pages: Map<String, List<Group>> = mapOf(
        "profile" to Profile.groups,
        "behavior" to Behavior.groups,
        "todos" to Todos.groups,
        "todo-import" to TodoImport.groups,
        "notifications" to Notifications.groups,
        "voice" to Voice.groups,
        "app" to App.groups,
        "keybindings" to Keys.groups,
        "accounts" to Accounts.groups,
        "memory" to Memory.groups,
        "connectors" to Connectors.groups,
        "connector-github" to Github.groups,
        "passwords" to Passwords.groups,
        "secrets" to Secrets.groups,
        "browser" to Browser.groups,
        "chats" to Chats.groups,
        "webhooks" to Webhooks.groups,
        "mac" to Mac.groups,
        "places" to Places.groups,
        "care" to Care.groups,
        "usage" to Usage.groups,
        "people" to People.groups,
    )

    /** Every English key of the tree (the test checks each has German). */
    val keys: Set<String> get() = buildSet {
        add(profile.label); if (PROFILE_SUB.isNotEmpty()) add(PROFILE_SUB); addAll(groups); sections.forEach { add(it.key) }
        pages.values.flatten().forEach { g -> if (g.title.isNotEmpty()) add(g.title); g.rows.forEach { add(rowKey(it)) } }
    }
}
