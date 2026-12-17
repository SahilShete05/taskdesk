import Foundation

/// The iPhone's Settings tree: the profile entry at the top, the sections in their groups and order, and the groups and
/// rows of the pages that have a spec (every section the phone shows: their blocks and the rows built here). web/settings.cases.json is the source
/// (the same Settings on web, iPhone and Android); SettingsTreeTests checks this list against its "ios" entries. The
/// views read their labels and order from here (`SettingsView` walks `groups` and `sections(in:)`, the pages take their
/// group titles and row labels from the page enums), so a change in the spec fails the test until the app follows.
/// Labels are English tr() keys; the views translate them where they show (`tr(SettingsTree.App.haptics)`, a section by its `key`).
/// Runtime conditions (a shared server, the demo, a paired computer) may hide an entry, never move or rename it.
enum SettingsTree {
    struct Entry: Equatable {
        let id: String
        let label: String
        let group: String
        /// The row's SF Symbol in the Settings list.
        let icon: String
        /// A page inside that section (the spec's `parent`): not a row of the list; the parent's page has its row.
        var parent: String? = nil
        /// The tr() key of the label: the label itself, or with a context where its plain English key means something
        /// else elsewhere ("Voice" the section, as the web's `labelKey` in web/settingstree.ts).
        var key: String { id == "voice" ? "Voice##settings section" : id == "secrets" ? "Keys##api keys" : label } // i18n-ignore
    }

    struct Group: Equatable {
        let title: String
        let rows: [String]
    }

    static let groups = ["Preferences", "AI agents", "Connections", "Taskdesk"] // i18n-ignore

    static let profileId = "profile"
    static let profileLabel = "Profile settings" // i18n-ignore
    /// No second line: the profile is one row like the others (the person's picture in the icon's place).
    static let profileSub = "" // i18n-ignore

    static let sections: [Entry] = [
        Entry(id: "behavior", label: "Chats", group: "Preferences", icon: "slider.horizontal.3"), // i18n-ignore
        Entry(id: "todos", label: "To-dos", group: "Preferences", icon: "checklist"), // i18n-ignore
        Entry(id: "todo-import", label: "Import to-dos", group: "Preferences", icon: "square.and.arrow.down", parent: "todos"), // i18n-ignore
        Entry(id: "notifications", label: "Notifications", group: "Preferences", icon: "bell"), // i18n-ignore
        Entry(id: "voice", label: "Voice", group: "Preferences", icon: "mic"), // i18n-ignore
        Entry(id: "app", label: "App", group: "Preferences", icon: "square.grid.2x2"), // i18n-ignore
        Entry(id: "keybindings", label: "Keybindings", group: "Preferences", icon: "keyboard"), // i18n-ignore
        Entry(id: "accounts", label: "AI providers", group: "AI agents", icon: "sparkles"), // i18n-ignore
        Entry(id: "memory", label: "Memory", group: "AI agents", icon: "brain"), // i18n-ignore
        Entry(id: "usage", label: "AI cost", group: "AI agents", icon: "gauge.with.dots.needle.50percent"), // i18n-ignore
        Entry(id: "connectors", label: "Connectors", group: "Connections", icon: "point.3.connected.trianglepath.dotted"), // i18n-ignore
        Entry(id: "connector-github", label: "GitHub", group: "Connections", icon: "chevron.left.forwardslash.chevron.right"), // i18n-ignore
        Entry(id: "passwords", label: "Passwords and keys", group: "Connections", icon: "lock.shield"), // i18n-ignore
        Entry(id: "secrets", label: "Keys", group: "Connections", icon: "key", parent: "passwords"), // i18n-ignore
        Entry(id: "browser", label: "Agent browser", group: "Connections", icon: "globe"), // i18n-ignore
        Entry(id: "chats", label: "Messenger apps", group: "Connections", icon: "bubble.left.and.bubble.right"), // i18n-ignore
        Entry(id: "webhooks", label: "Webhooks", group: "Connections", icon: "link"), // i18n-ignore
        Entry(id: "mac", label: "Your computer", group: "Taskdesk", icon: "laptopcomputer"), // i18n-ignore
        Entry(id: "places", label: "Environments", group: "Taskdesk", icon: "macbook.and.iphone"), // i18n-ignore
        Entry(id: "care", label: "Maintenance", group: "Taskdesk", icon: "stethoscope"), // i18n-ignore
        Entry(id: "people", label: "Team", group: "Taskdesk", icon: "person.2"), // i18n-ignore
    ]

    /// The rows of one group in the list, in their order (a page inside another section, `parent`, is not one of them).
    static func sections(in group: String) -> [Entry] { sections.filter { $0.group == group && $0.parent == nil } }

    /// A section by its id (the label a page uses as its title); an old id gives the section that has its rows now.
    static func entry(_ id: String) -> Entry { sections.first { $0.id == (moved[id] ?? id) }! }

    /// Page ids of sections that were split or merged by domain (deep links, notifications, saved pages): the page that
    /// has their rows now. Kept until 2027-06-30 (the web's MOVED in web/App.tsx, Android's SettingsTree.moved).
    static let moved = ["general": "places", "features": "app", "phone": "places", "network": "places"] // i18n-ignore

    /// Settings › Profile (`ProfileView`): who you are, nothing else.
    enum Profile {
        static let name = "Your name" // i18n-ignore
        static let picture = "Profile picture" // i18n-ignore
        static let signedInAs = "Signed in as" // i18n-ignore
        static let groups = [
            Group(title: "", rows: [name, picture, signedInAs]),
        ]
    }

    /// Settings › Chats (`BehaviorView`): how the task list, Needs you and new tasks act. Bring in
    /// sessions is the computer's (web only). The Inbox switch is Settings › App › Advanced.
    enum Behavior {
        static let taskList = "Chat list" // i18n-ignore
        static let workingSeparately = "Show working chats separately" // i18n-ignore
        static let showBots = "Show Bots" // i18n-ignore
        static let onlyMine = "Only my chats" // i18n-ignore
        static let inChat = "In the chat" // i18n-ignore
        static let chatSteps = "Steps in the chat" // i18n-ignore
        static let needsYou = "Needs you" // i18n-ignore
        static let sortByUrgency = "Sort by urgency" // i18n-ignore
        static let nextTask = "Open the next chat after a decision" // i18n-ignore
        static let quietFyi = "Scheduled runs decide what needs you" // i18n-ignore
        static let newTasks = "New chats" // i18n-ignore
        static let defaultFolder = "Default folder" // i18n-ignore
        static let sameTask = "Follow-ups in the same chat" // i18n-ignore
        static let namesInAppLanguage = "Chat names in the app's language" // i18n-ignore
        static let groups = [
            Group(title: taskList, rows: [workingSeparately, showBots, onlyMine]),
            Group(title: inChat, rows: [chatSteps]),
            Group(title: needsYou, rows: [sortByUrgency, nextTask, quietFyi]),
            Group(title: newTasks, rows: [defaultFolder, sameTask, namesInAppLanguage]),
        ]
    }

    /// Settings › To-dos (`TodoSettingsView`, TodoSettings.swift): how the To-dos tab looks, the groups, and the row into
    /// Import to-dos. The Groups block's rows are the person's groups (a list, no fixed rows).
    enum Todos {
        static let view = "View" // i18n-ignore
        /// The To-dos tab on this device (SideHide `todos`): its one switch, not under App › Sidebar.
        static let showInSidebar = "Show in the sidebar" // i18n-ignore
        static let todoStyle = "To-do style" // i18n-ignore
        static let showDone = "Show done ones" // i18n-ignore
        static let aiAgents = "AI agents" // i18n-ignore
        static let agentTodos = "Add and edit to-dos" // i18n-ignore
        static let groupsTitle = "Groups" // i18n-ignore
        static let bringIn = "Bring in to-dos" // i18n-ignore
        /// The row that opens Import to-dos (`TodoImportView`), a page inside To-dos on every app.
        static let importTodos = "Import to-dos" // i18n-ignore
        static let groups = [
            Group(title: view, rows: [showInSidebar, todoStyle, showDone]),
            Group(title: aiAgents, rows: [agentTodos]),
            Group(title: groupsTitle, rows: []),
            Group(title: bringIn, rows: [importTodos]),
        ]
    }

    /// Settings › To-dos › Import to-dos (`TodoImportView`): one row per source, each opens its own page.
    enum TodoImport {
        static let linear = "Linear" // i18n-ignore
        static let github = "GitHub Issues" // i18n-ignore
        static let csv = "CSV file" // i18n-ignore
        static let groups = [
            Group(title: "", rows: [linear, github, csv]),
        ]
    }

    /// Settings › Notifications (`NotificationsView`): push to this phone, its sound when a task needs you, then the kinds
    /// that reach it.
    enum Notifications {
        static let notifications = "Notifications" // i18n-ignore
        static let sound = "Sound when a chat needs you" // i18n-ignore
        static let reaches = "What reaches this device" // i18n-ignore
        static let groups = [
            Group(title: "", rows: [notifications, sound]),
            Group(title: reaches, rows: []),
        ]
    }

    /// Settings › Voice (`VoiceView`). The Microphone block is the computer's (web only).
    enum Voice {
        static let voiceInput = "Voice input" // i18n-ignore
        static let transcribeWith = "Speech service" // i18n-ignore
        static let test = "Test dictation" // i18n-ignore
        static let languages = "Languages" // i18n-ignore
        static let liveText = "Live text" // i18n-ignore
        static let dictionary = "Your dictionary" // i18n-ignore
        static let snippets = "Your snippets" // i18n-ignore
        static let advanced = "Advanced" // i18n-ignore
        static let skipSilence = "Skip silence" // i18n-ignore
        static let removeFillers = "Remove filler words" // i18n-ignore
        static let cleanup = "Clean up transcripts" // i18n-ignore
        static let cleanupModel = "Clean-up model" // i18n-ignore
        static let groups = [
            Group(title: "", rows: [voiceInput, transcribeWith, test, languages, liveText]),
            Group(title: dictionary, rows: []),
            Group(title: snippets, rows: []),
            Group(title: advanced, rows: [skipSilence, removeFillers, cleanup, cleanupModel]),
        ]
    }

    /// Settings › App (`AppView`): the app itself: its language, Developer tools, visible sections, links, how this phone feels, help.
    enum App {
        static let language = "Language" // i18n-ignore
        static let appearance = "Appearance" // i18n-ignore
        static let developer = "Developer tools" // i18n-ignore
        static let clipboard = "Agents may use the clipboard" // i18n-ignore
        static let sidebar = "Sidebar" // i18n-ignore
        static let later = "Later" // i18n-ignore
        static let scheduled = "Scheduled" // i18n-ignore
        static let todos = "To-dos" // i18n-ignore
        static let links = "Links" // i18n-ignore
        static let openLinks = "Open links in" // i18n-ignore
        static let thisDevice = "This device" // i18n-ignore
        static let fullWidth = "Chat full width on a wide screen" // i18n-ignore
        static let haptics = "Haptics" // i18n-ignore
        static let help = "Help" // i18n-ignore
        static let welcomeTour = "Welcome tour" // i18n-ignore
        static let advanced = "Advanced" // i18n-ignore
        static let inbox = "Inbox" // i18n-ignore
        static let undoSend = "Undo send" // i18n-ignore
        static let privacy = "Privacy policy" // i18n-ignore
        static let groups = [
            Group(title: "", rows: [language, appearance, developer, clipboard]),
            Group(title: sidebar, rows: [later, scheduled]),
            Group(title: links, rows: [openLinks]),
            Group(title: thisDevice, rows: [fullWidth, haptics]),
            Group(title: help, rows: [welcomeTour, privacy]),
            Group(title: advanced, rows: [inbox, undoSend]),
        ]
    }

    /// Settings › Keybindings (`KeybindingsView`, PhoneKeys.swift): listed while a keyboard is connected.
    enum Keys {
        static let hints = "Shortcut hints" // i18n-ignore
        static let groups = [
            Group(title: "", rows: [hints]),
        ]
    }

    /// Settings › Maintenance (`CareView`): the updates on top (ServerUpdatesSections), then the care runs.
    enum Care {
        static let updates = "Updates" // i18n-ignore
        static let updateSettings = "Update settings" // i18n-ignore
        static let healthy = "Automatic repairs" // i18n-ignore
        static let nightly = "Nightly check-up" // i18n-ignore
        static let lastNightly = "Last check-up" // i18n-ignore
        static let bugReports = "Bug reports" // i18n-ignore
        static let report = "Report a bug or share an idea" // i18n-ignore
        static let showReports = "Show all reported bugs" // i18n-ignore
        static let failures = "Failures, last 7 days" // i18n-ignore
        static let showFailures = "Show all failures" // i18n-ignore
        static let advanced = "Advanced" // i18n-ignore
        static let repair = "Repair failures at once" // i18n-ignore
        static let reportProblems = "Send problems to the Taskdesk team" // i18n-ignore
        static let offerReport = "Offer a report when Taskdesk hits an error" // i18n-ignore
        static let groups = [
            Group(title: "", rows: [updates]),
            Group(title: updateSettings, rows: []),
            Group(title: healthy, rows: [nightly, lastNightly]),
            Group(title: bugReports, rows: [report, showReports]),
            Group(title: failures, rows: [showFailures]),
            Group(title: advanced, rows: [repair, reportProblems, offerReport]),
        ]
    }

    /// Settings › AI providers (`AIModelsView`).
    enum Accounts {
        static let addProvider = "Add provider" // i18n-ignore
        static let preferredModel = "Preferred AI model" // i18n-ignore
        static let automaticPrefers = "Automatic choice prefers" // i18n-ignore
        static let subscriptionOrder = "Priority of usage" // i18n-ignore
        static let claude = "Claude" // i18n-ignore
        static let advanced = "Advanced" // i18n-ignore
        static let compactAt = "Compact long chats at" // i18n-ignore
        static let groups = [
            Group(title: "", rows: [addProvider, preferredModel, automaticPrefers, subscriptionOrder]),
            Group(title: claude, rows: []),
            Group(title: advanced, rows: [compactAt]),
        ]
    }

    /// Settings › Connectors (`LoginsView`). The last three blocks are the phone's own: a connector at "Asks you" asks
    /// this phone for each task's access (Face ID), and the accesses now and earlier with their calls.
    enum Connectors {
        static let needsYou = "Needs you" // i18n-ignore
        static let connected = "Connected" // i18n-ignore
        static let keysAndTokens = "Keys and tokens" // i18n-ignore
        static let connectService = "Connect a service" // i18n-ignore
        static let asksForAccess = "Asks for access" // i18n-ignore
        static let accessNow = "Account access now" // i18n-ignore
        static let asksYou = "Connectors that ask you" // i18n-ignore
        static let earlier = "Earlier" // i18n-ignore
        static let earlierAccesses = "Earlier accesses" // i18n-ignore
        static let groups = [
            Group(title: needsYou, rows: []),
            Group(title: connected, rows: [keysAndTokens]),
            Group(title: connectService, rows: []),
            Group(title: asksForAccess, rows: []),
            Group(title: accessNow, rows: []),
            Group(title: asksYou, rows: []),
            Group(title: earlier, rows: [earlierAccesses]),
        ]
    }

    /// Settings › GitHub (`GithubSettingsView`): the sign-in, the GitHub App and its repositories, then a self-hoster's
    /// own app.
    enum Github {
        static let signedIn = "Signed in" // i18n-ignore
        static let app = "GitHub App" // i18n-ignore
        static let repositories = "Repositories" // i18n-ignore
        static let useOwn = "Use your own GitHub App" // i18n-ignore
        static let ownApp = "Your own GitHub App" // i18n-ignore
        static let slug = "App slug" // i18n-ignore
        static let clientId = "Client ID" // i18n-ignore
        static let backToDefault = "Back to Taskdesk Agents" // i18n-ignore
        static let groups = [
            Group(title: "", rows: [signedIn, app, repositories]),
            Group(title: useOwn, rows: [ownApp, slug, clientId, backToDefault]),
        ]
    }

    /// Settings › Passwords and keys (`VaultView`). SMS codes and Fill in other apps at the end are the phone's own (codes
    /// from its messages, Taskdesk as its AutoFill provider).
    enum Passwords {
        /// The Passwords module's own switch (Taskdesk's own vaults), on top of the page.
        static let passwords = "Passwords" // i18n-ignore
        /// The row that opens Keys (SecretsView): a page inside Passwords and keys on every app, right under the switch.
        static let keys = "Keys" // i18n-ignore
        static let vaults = "Your vaults" // i18n-ignore
        static let newVault = "New vault" // i18n-ignore
        static let importItems = "Import" // i18n-ignore
        static let devices = "Your devices" // i18n-ignore
        static let phone = "Phone" // i18n-ignore
        static let computers = "Computers" // i18n-ignore
        /// The paired computer approves website logins too (MacView pairs it; this row adds and shows it).
        static let websiteLogins = "Website logins" // i18n-ignore
        static let copyIn = "Copy a connected vault in" // i18n-ignore
        static let connectedManagers = "Connected password managers" // i18n-ignore
        static let connectManager = "Connect a password manager" // i18n-ignore
        static let asksForLogin = "Asks for a website login" // i18n-ignore
        static let loginsNow = "Website logins now" // i18n-ignore
        static let asksForSMS = "Asks for an SMS code" // i18n-ignore
        static let smsCodes = "SMS codes" // i18n-ignore
        /// Taskdesk as the phone's AutoFill provider (FillOtherApps.swift), turned on in iOS Settings.
        static let fillOtherApps = "Fill in other apps" // i18n-ignore
        static let groups = [
            Group(title: "", rows: [passwords, keys]),
            Group(title: vaults, rows: [newVault, importItems]),
            Group(title: devices, rows: [phone, computers, websiteLogins]),
            Group(title: copyIn, rows: []),
            Group(title: connectedManagers, rows: []),
            Group(title: connectManager, rows: []),
            Group(title: asksForLogin, rows: []),
            Group(title: loginsNow, rows: []),
            Group(title: asksForSMS, rows: []),
            Group(title: smsCodes, rows: []),
            Group(title: fillOtherApps, rows: []),
        ]
    }

    /// Settings › Your computer (`MacView`): the computer (Computer use, Import, Closing), Security, then the phone's own
    /// blocks (the computer's requests this phone approves with Approve commands first, and its access now) and the
    /// Command history. This computer (keep awake) is the computer's own (web only).
    enum Mac {
        /// The Computer use module's own switch (agents use apps on the computer, Cua Driver).
        static let computerUse = "Computer use" // i18n-ignore
        static let importFromComputer = "Import from your computer" // i18n-ignore
        static let closing = "Closing your computer? Move its chats here first" // i18n-ignore
        static let security = "Security" // i18n-ignore
        static let runWithoutAsking = "Run on my computer without asking" // i18n-ignore
        static let approveFirst = "Approve commands first" // i18n-ignore
        static let approvalLasts = "One approval lasts" // i18n-ignore
        static let asksForComputer = "Asks for your computer" // i18n-ignore
        static let computerAccessNow = "Computer access now" // i18n-ignore
        static let commandHistory = "Command history" // i18n-ignore
        static let groups = [
            Group(title: "", rows: [computerUse, importFromComputer, closing]),
            Group(title: security, rows: [runWithoutAsking, approveFirst, approvalLasts]),
            Group(title: asksForComputer, rows: []),
            Group(title: computerAccessNow, rows: []),
            Group(title: commandHistory, rows: []),
        ]
    }

    /// Settings › Environments (`DevicesView`): Add, the network map and grouped list, placement, and shared links.
    enum Places {
        static let addPhone = "Add phone" // i18n-ignore
        static let addComputer = "Add computer" // i18n-ignore
        static let addServer = "Add server" // i18n-ignore
        static let addSSH = "Add SSH environment" // i18n-ignore
        static let servers = "Servers" // i18n-ignore
        static let computers = "Computers" // i18n-ignore
        static let phones = "Phones" // i18n-ignore
        static let sshEnvironments = "SSH environments" // i18n-ignore
        static let whereNewTasks = "Where new chats run" // i18n-ignore
        static let useComputer = "Use my computer for chats" // i18n-ignore
        static let tasksAtOnce = "Chats on my computer at once" // i18n-ignore
        static let sharedLinks = "Shared links" // i18n-ignore
        static let groups = [
            Group(title: "", rows: [addPhone, addComputer, addServer, addSSH]),
            Group(title: servers, rows: []),
            Group(title: computers, rows: []),
            Group(title: phones, rows: []),
            Group(title: sshEnvironments, rows: []),
            Group(title: whereNewTasks, rows: [useComputer, tasksAtOnce]),
            Group(title: sharedLinks, rows: []),
        ]
    }

    /// Settings › AI cost (`UsageReportView`).
    enum Usage {
        static let whatYouPay = "What you pay" // i18n-ignore
        static let byProvider = "By provider" // i18n-ignore
        static let perDay = "Per day" // i18n-ignore
        static let perPerson = "Per person" // i18n-ignore
        static let perTask = "Per chat" // i18n-ignore
        static let groups = [
            Group(title: whatYouPay, rows: []),
            Group(title: byProvider, rows: []),
            Group(title: perDay, rows: []),
            Group(title: perPerson, rows: []),
            Group(title: perTask, rows: []),
        ]
    }

    /// Settings › Memory (`MemoryView`).
    enum Memory {
        static let how = "How agents remember" // i18n-ignore
        static let newNote = "New note" // i18n-ignore
        static let notes = "Notes" // i18n-ignore
        static let advanced = "Advanced" // i18n-ignore
        static let importClaude = "Import the models' own memories" // i18n-ignore
        static let cleanUp = "Notes to clean up" // i18n-ignore
        static let trash = "Trash" // i18n-ignore
        static let groups = [
            Group(title: "", rows: [how]),
            Group(title: newNote, rows: []),
            Group(title: notes, rows: []),
            Group(title: advanced, rows: [importClaude, cleanUp, trash]),
        ]
    }

    /// Settings › Messenger apps (`ChatAppsView`): the Personal assistant's own switch on top, then one row per messenger
    /// that opens its page.
    enum Chats {
        static let assistant = "Personal assistant" // i18n-ignore
        static let rows = ["WhatsApp", "Telegram", "Slack", "Discord", "Email"] // i18n-ignore
        static let groups = [Group(title: "", rows: [assistant] + rows)]
    }

    /// Settings › Passwords and keys › Keys (`SecretsView`).
    enum Secrets {
        static let newKey = "New key" // i18n-ignore
        static let needsYou = "Needs you" // i18n-ignore
        static let inUse = "In use" // i18n-ignore
        static let agents = "Agents and scripts" // i18n-ignore
        static let groups = [
            Group(title: "", rows: [newKey]),
            Group(title: needsYou, rows: []),
            Group(title: inUse, rows: []),
            Group(title: agents, rows: []),
        ]
    }

    /// Settings › Webhooks (`WebhooksView`).
    enum Webhooks {
        static let newURL = "New webhook URL" // i18n-ignore
        static let active = "Active webhooks" // i18n-ignore
        static let newWebhook = "New webhook" // i18n-ignore
        static let create = "Create webhook" // i18n-ignore
        static let name = "Name" // i18n-ignore
        static let folder = "Default folder" // i18n-ignore
        static let allowReply = "May reply to existing chats" // i18n-ignore
        static let token = "Secret token" // i18n-ignore
        static let groups = [
            Group(title: newURL, rows: []),
            Group(title: active, rows: [newWebhook]),
            Group(title: create, rows: [name, folder, allowReply, token]),
        ]
    }

    /// Settings › Agent browser (`AgentBrowserView`).
    enum Browser {
        static let liveView = "Live view" // i18n-ignore
        static let homeIp = "Home IP" // i18n-ignore
        static let exits = "Network exit per site" // i18n-ignore
        static let signOut = "Sign out after each chat" // i18n-ignore
        /// On the child pages Network exit per site and Sign out after each task (not in the spec).
        static let addSite = "Add a site" // i18n-ignore
        /// On the child page Network exit per site (not in the spec, like the web's `browser-sites`).
        static let otherSites = "All other sites" // i18n-ignore
        /// The person's own Chrome on the paired computer, and the fallback to it when the server browser fails.
        static let yourChrome = "Your Chrome" // i18n-ignore
        static let retryBrowser = "Retry failed browser steps on my computer" // i18n-ignore
        static let groups = [
            Group(title: "", rows: [liveView, homeIp, exits, signOut]),
            Group(title: yourChrome, rows: [yourChrome, retryBrowser]),
        ]
    }

    /// Settings › Team (`PeopleView`), admins of a shared server only.
    /// Add person is the button at the top right: its row opens at the top of this list.
    enum People {
        static let onServer = "People on this server" // i18n-ignore
        static let groups = [
            Group(title: onServer, rows: []),
        ]
    }

    /// The pages with a spec, by the spec's page id.
    static let pages: [String: [Group]] = [
        "profile": Profile.groups,
        "behavior": Behavior.groups,
        "todos": Todos.groups,
        "todo-import": TodoImport.groups,
        "notifications": Notifications.groups,
        "voice": Voice.groups,
        "app": App.groups,
        "keybindings": Keys.groups,
        "accounts": Accounts.groups,
        "memory": Memory.groups,
        "connectors": Connectors.groups,
        "connector-github": Github.groups,
        "passwords": Passwords.groups,
        "secrets": Secrets.groups,
        "browser": Browser.groups,
        "chats": Chats.groups,
        "webhooks": Webhooks.groups,
        "mac": Mac.groups,
        "places": Places.groups,
        "care": Care.groups,
        "usage": Usage.groups,
        "people": People.groups,
    ]
}
