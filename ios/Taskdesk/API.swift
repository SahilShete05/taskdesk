import Foundation
import Security
import UIKit

// MARK: - Models (the parts of server/store.ts the phone needs)

/// One model of a provider (GET /api/models), as Android's `Model`.
struct ModelItem: Codable, Identifiable, Equatable {
    var provider: String
    var id: String
    var label: String?
    /// The provider's recommended model (the model picker shows it as "Recommended").
    var isDefault: Bool?
    /// What the model lets the person set besides itself: Reasoning, Speed, Ultracode, … (ModelOptions).
    var options: [ModelOptions.Descriptor]?
    var key: String { provider + "/" + id }
    var name: String { (label?.isEmpty == false ? label! : id) }
}

/// The display names of models the server named (GET /api/models: "Kimi K3.1 Pro" for OpenRouter's
/// "moonshotai/kimi-k3.1-pro"), kept on this device so a chat's header names its model the same way before the list loads.
enum ModelNames {
    private static let key = "modelNames"
    private static let lock = NSLock()
    nonisolated(unsafe) private static var cache: [String: String] = UserDefaults.standard.dictionary(forKey: key) as? [String: String] ?? [:]
    static func learn(_ models: [ModelItem]) {
        lock.lock(); defer { lock.unlock() }
        var next = cache
        for m in models where !m.id.isEmpty { if let l = m.label, !l.isEmpty, l != m.id { next[m.id] = l } }
        guard next != cache else { return }
        cache = next
        UserDefaults.standard.set(next, forKey: key)
    }
    static func name(_ id: String) -> String? { lock.lock(); defer { lock.unlock() }; return cache[id] }
}

struct ArchiveCounts: Decodable {
    var total: Int?
    var mine: Int?
}

/// A page of the archive (GET /api/tasks/archive).
struct ArchivePage: Decodable {
    var tasks: [TaskItem]
    var next: String?
    /// How many tasks the archive holds (newer servers; the Archived tile's count).
    var total: Int?
}

/// A Linear issue referenced in a chat, with its live status (GET /api/tasks/:id/linear).
struct LinearIssue: Decodable, Identifiable, Equatable {
    var id: String { identifier }
    let identifier: String
    let title: String
    let url: String
    let state: State
    let assignee: String?
    struct State: Decodable, Equatable { let name: String; let type: String; let color: String }
}

/// A ready provider offered on the limit banner ("Continue on {name}", GET /api/providers?offersFor=...).
struct LimitOffer: Decodable, Identifiable, Equatable {
    let id: String
    let name: String
    let credit: Bool?
    let balance: String?
}

struct TaskItem: Codable, Identifiable, Equatable {
    let id: String
    var title: String
    var prompt: String?
    var brief: String?
    var cwd: String
    var model: String?
    var provider: String? // nil: Claude
    var route: Route? // Automatic model routing (server modelroute.ts): on while set
    /// The picks of the model's options (reasoning, speed, …; ModelOptions), set with the task action `traits`.
    var traits: ModelOptions.Traits?
    struct Route: Codable, Equatable { var pick: String; var mode: String? = nil }
    /// What the session runs on now, always: "Sonnet 5.5 · Auto", "Opus 5.5", "glm-5.4 · OpenRouter".
    var modelText: String? {
        guard let m = model, !m.isEmpty else { return nil }
        let names = ["opus": "Opus 5.5", "sonnet": "Sonnet 5.5", "haiku": "Haiku 5.5", "claude-fable-5-2": "Fable 5.2", "auto": "Automatic"]
        let name = names[m] ?? ModelNames.name(m) ?? String(m.split(separator: "/").last ?? Substring(m))
        let provNames = ["openrouter": "OpenRouter", "codex": "Codex", "antigravity": "Antigravity"]
        let base = (provider != nil && provider != "claude") ? "\(name) · \(provNames[provider!] ?? provider!)" : name
        if let r = route { return r.pick == "pending" ? "Automatic · picking…" : "\(base) · Auto" }
        return base
    }
    var status: String // working | input | archived
    var busy: Bool
    /// When the running turn started (ms): a working row shows how long it has run.
    var turnStartedAt: Double?
    var pending: String? // ask | done | reply | stopped | error | limit
    var updatedAt: Double
    var viewAt: Double? // when it came into its current list (server store.ts); nil on old servers, then updatedAt
    var archivedAt: Double? // when it was archived (old archived tasks: nil, then updatedAt)
    var createdAt: Double?
    var remindAt: Double?
    /// When the reminder is due the agent goes on with this reply (a "remind" step or option of a card).
    var remindThen: RemindThen?
    var limitResetsAt: Double?
    /// The limit wait is for a Claude login that expired (sign in again), not a usage limit.
    var limitLogin: Bool?
    var liveMessages: Bool?
    var limitNoModel: Bool?
    /// The limit wait follows a failed turn: the name of the provider that could not finish it, for the banner.
    var limitFailed: String?
    /// The task's provider was removed in Settings: its id, the only name left, for the banner.
    var limitRemoved: String?
    var workflow: Workflow?
    var place: String? // nil: the default place
    var owner: String? // multiplayer: the person the task belongs to (nil in single-user Taskdesk)
    var bot: BotRef? // a Bot task: its team and who it asks (web/view.ts PeopleTask)
    /// Shared server: the Bot is offered to someone on its team (server handover.ts); it is theirs once they take it over.
    var ownerOffer: OwnerOffer?
    struct OwnerOffer: Codable, Equatable { var to: String; var from: String?; var at: Double?; var taken: Bool? }
    var followers: [String]? // a task a Bot started: the Bot's manager and team follow it (web/view.ts follows)
    var asking: Bool? // a card waits for the person, also while the agent still works
    var approval: String? // the label of the open approval card (a passkey OK): the list shows "Passkey"
    var preview: String? // Needs input: the open question or the done summary in one line (server push.ts previewOf)
    var incognito: Bool? // an incognito task: its agent runs in an empty box and knows nothing of the person (server incognito.ts)
    /// The open to-dos of the newest done card (`i`: its index on the card); they stay after Archive ("Your to-dos").
    var openTodos: [OpenTodo]?
    /// The ticked to-dos of that card (`at`: when, ms), for To-dos › Done: a misclick is undone there.
    var doneTodos: [DoneTodo]?
    /// While the agent works: what it does right now (server/now.ts), e.g. "Running the tests", step 4 of 6.
    var now: NowLine?
    /// The agent's step list in work order (server/store.ts syncPlan; nil: none, or an older server).
    var plan: [PlanItem]?
    /// A priority task (server: `priority`, ms epoch): pinned on top of its list, an amber ⚡, its cards push as
    /// time-sensitive. `until`: when it ends by itself, nil = until the person turns it off.
    var priority: Priority?
    /// "Sort by urgency" (server/rank.ts): 1 = the most important task in Needs you, set quietly by the server while the
    /// person's `smartOrder` is on; nil otherwise. The Needs-you list sorts by it (ListSettings.rankFirst).
    var rank: Int?
    /// Pinned tasks, each person's own (web/pins.ts): person id → when they pinned it ("" in single-user mode).
    var pins: [String: Double]?
    /// The older one-for-all pin, read as the owner's (Pins.at). Remove after 2027-03-31.
    var pinned: Double?
    /// When each person last looked at the task (web/unread.ts): -1 marks it unread. Nil on old servers.
    var seen: [String: Double]?

    struct Priority: Codable, Equatable { var at: Double; var until: Double? }
    /// Priority is on: set and not run out (`now` in ms).
    func isPriority(now: Double) -> Bool {
        guard let p = priority else { return false }
        return p.until.map { $0 > now } ?? true
    }
    var isPriority: Bool { isPriority(now: Date().timeIntervalSince1970 * 1000) }
    /// A handover offered to `me` that they have not answered yet (web/takeover.ts offeredToMe; takeover.cases.json).
    func offered(to me: String?) -> Bool { Takeover.offered(ownerOffer, status: status, me: me) }
    /// Time left of a priority with an end, for the list: "42 min", "2 h", "2 h 15 min"; nil without an end.
    func priorityLeft(now: Double) -> String? {
        guard isPriority(now: now), let until = priority?.until else { return nil }
        let min = max(1, Int(((until - now) / 60_000).rounded(.up)))
        if min < 60 { return "\(min) min" }
        let h = min / 60, m = min % 60
        return m == 0 ? "\(h) h" : "\(h) h \(m) min"
    }
    /// A Bot's work list (web/worklist.ts): its one-off work, Backlog · In progress · Done; the routines are `workflow`.
    var work: [WorkItem]?
    /// The pages an agent opened in the local browser (`ui` open_local_browser), newest first (LocalBrowser.swift).
    var localBrowserPages: [TaskPreview]?
    /// Legacy key from servers before `localBrowserPages`; kept so older servers still decode.
    var previews: [TaskPreview]?
    /// All local browser pages of this task, preferring `localBrowserPages` and falling back to legacy `previews`.
    var effectiveLocalBrowserPages: [TaskPreview] { localBrowserPages ?? previews ?? [] }
    /// Waiting for room (server/placement.ts): neither the server nor the person's computer has room; Start now
    /// (POST /api/tasks/:id/start-now) starts it on the server.
    var placeWait: PlaceWait?
    var contextWindow: Int?
    var channel: String?
    /// A side chat's parent. Projects and the chat list group the tabs under it.
    var sideOf: String?

    struct PlaceWait: Codable, Equatable { var since: Double; var reason: String }
    struct OpenTodo: Codable, Equatable { var i: Int; var text: String; var due: String?; var remind: [Int]?; var group: String?; var agentTask: String? }
    struct DoneTodo: Codable, Equatable { var i: Int; var text: String; var at: Double }
    /// `text` in English; a step's line also has its label `key` with `vars` (+ `sub`), shown in the app's language.
    struct NowLine: Codable, Equatable {
        var text: String; var step: Int?; var of: Int?
        var key: String?; var vars: [String: String]?; var sub: ChatEvent.LabelPart?
        /// "Step 4 of 6", nil without a plan.
        var stepText: String? { if let step, let of, of > 0 { return tr("Step {n} of {of}", ["n": step, "of": of]) }; return nil }
        /// The line in the app's language (web api.ts nowText): a step's key with its vars, else the text (a plan
        /// step's words are the agent's own).
        func shown(_ t: (String, [String: Any]) -> String = { tr($0, $1) }) -> String {
            guard let key else { return text }
            var v: [String: Any] = vars ?? [:]
            if let sub { v["sub"] = t(sub.key, sub.vars ?? [:]) }
            return t(key, v)
        }
    }

    struct RemindThen: Codable, Equatable { var reply: String; var askId: String? }
    /// One item of a Bot's work list. `status`: backlog | doing | done.
    struct WorkItem: Codable, Equatable, Identifiable {
        var id: String; var title: String; var status: String; var note: String?; var from: String?; var url: String?
        var createdAt: Double; var updatedAt: Double; var doneAt: Double?
    }
    /// A Bot's work list in the order the web shows it (web/worklist.ts sortWork): In progress, Backlog oldest first,
    /// Done newest first.
    var workSorted: [WorkItem] {
        let rank = ["doing": 0, "backlog": 1, "done": 2]
        return (work ?? []).sorted { a, b in
            let ra = rank[a.status] ?? 1, rb = rank[b.status] ?? 1
            if ra != rb { return ra < rb }
            return a.status == "done" ? (a.doneAt ?? a.updatedAt) > (b.doneAt ?? b.updatedAt) : a.createdAt < b.createdAt
        }
    }
    struct Workflow: Codable, Equatable {
        var jobs: [Job]
        /// One scheduled run (a Bot's routine). `paused`: since when (by hand, or after failed runs); nil = it runs.
        /// `about`: what each run checks, in plain words; `last`: how the last run ended (quiet | report | failed).
        struct Job: Codable, Equatable { var cron: String; var id: String?; var nextRunAt: Double?; var lastRunAt: Double?; var paused: Double?; var prompt: String?; var title: String?; var about: String?; var last: Last? }
        struct Last: Codable, Equatable { var at: Double; var end: String; var text: String }
    }

    /// An incognito task has no folder: the list says so instead.
    var folderName: String { incognito == true ? "Incognito" : (cwd as NSString).lastPathComponent }
    var updated: Date { Date(timeIntervalSince1970: updatedAt / 1000) }
    /// The Archived list sorts and shows by when a task was archived, not by its last change.
    var archivedTime: Double { archivedAt ?? updatedAt }
    /// The lists sort by it, newest on top: a task keeps its place while it stays in a list.
    var listTime: Double { viewAt ?? updatedAt }
    var isReminded: Bool { (remindAt ?? 0) > Date().timeIntervalSince1970 * 1000 }
    var isWorkflow: Bool { !(workflow?.jobs.isEmpty ?? true) }
    /// Archive on a task with a schedule sends it back to Workflows (its runs go on): the buttons say so (web/view.ts archiveLabel).
    var archiveLabel: String { isWorkflow ? "Back to Scheduled" : "Archive" }

    /// The list the task belongs in: the rule of web/view.ts (web, Mac app and the server's push), written again here.
    /// The cases both must pass: web/view.cases.json (web/view.test.ts, ios/TaskdeskTests/ViewTests.swift).
    /// A schedule never hides an agent that works: a task with a schedule shows in Workflows only while it is idle
    /// between its runs (also archived: Archive does not stop a workflow).
    var view: Section4 { view(now: Date().timeIntervalSince1970 * 1000) }

    func view(now: Double) -> Section4 {
        // A teammate's task offered to me waits for my Take it over or No: in my Needs you, wherever it is for its owner
        // (web/view.ts viewFor).
        if let p = Host.person, owner != p, let o = ownerOffer, o.to == p, o.taken != true { return .input }
        if status == "archived" && !isWorkflow { return .archived }
        if asking != true && (busy || status == "working") { return .working }
        if let remindAt, remindAt > now { return .reminders }
        if needsYou { return .input }
        // A reply to read (a run or an answer with something for the person) shows under Needs input until Archive.
        if isWorkflow && !(status == "input" && pending == "reply") { return .workflows }
        return .input
    }

    /// A Bot between its runs is in no list: it lives in the Bots section and leaves Workflows; when it works or needs the
    /// person it shows in Working or Needs you like every task (web/view.ts botAway). `botsOn`: Bots are on (`caps.bots`).
    func botAway(now: Double, botsOn: Bool) -> Bool {
        botsOn && bot != nil && view(now: now) == .workflows && !needsYou
    }

    /// The task waits for the person: an open card, or a stop not yet put away (also the badge in Workflows). Not while
    /// its agent is at work (busy, or status working: between its own turns) unless a card is open.
    var needsYou: Bool {
        asking == true || (!busy && status != "working" && pending != nil && pending != "reply")
    }

    var pendingLabel: String? {
        switch pending {
        case "ask": return tr("Question")
        case "done": return tr("Done")
        case "reply": return tr("Reply")
        case "stopped": return tr("Stopped")
        case "error": return tr("Error")
        case "limit": return tr("Usage limit")
        default: return nil
        }
    }
}

/// `kind == "remind"`: a reminder the agent suggests (`at`: when, see remindAtOf in web/when.ts), not an answer.
struct Option: Codable, Hashable {
    var label: String; var reply: String?; var description: String?; var kind: String? = nil; var at: String? = nil; var atMs: Double? = nil
    var isRemind: Bool { kind == "remind" }
}
/// A button on the done card: "here" goes on in this task, "new" starts a new task and leaves this one open.
/// Something left that only the person can do. While any is open, the done card offers no Archive.
struct TodoItem: Codable, Hashable { var text: String; var done: Bool? }
/// The person's own to-dos and groups (server/todos.ts, docs/todos.md).
struct TodoGroup: Codable, Hashable, Identifiable { var id: String; var name: String; var color: String }
struct OwnTodo: Codable, Hashable, Identifiable {
    var id: String; var text: String; var notes: String?; var group: String?; var due: String?; var remind: [Int]?
    var done: Bool?; var doneAt: Double?; var taskId: String?; var agentTask: String?; var at: Double
    /// 0 none, 1 urgent … 4 low (the issue's; older servers leave it out).
    var priority: Int? = nil
}
struct TodosPage: Codable { var todos: [OwnTodo]; var groups: [TodoGroup] }
/// Issues (server/issues.ts, docs/todos.md): the to-dos grown into an issue tracker, shared with the team.
struct IssueActivity: Codable, Hashable { var at: Double; var by: String; var text: String? }
struct IssueSource: Codable, Hashable { var url: String?; var github: String?; var linear: String? }
struct Issue: Codable, Hashable, Identifiable {
    var id: String; var key: String; var text: String; var notes: String?
    /// backlog, todo, progress, review, done, canceled (web/issues.ts ISSUE_STATUSES).
    var status: String
    /// 0 none, 1 urgent, 2 high, 3 medium, 4 low.
    var priority: Int
    var labels: [String]
    var group: String?
    /// A person's id, "agent", or nil (nobody yet).
    var assignee: String?
    var creator: String?
    var due: String?
    var taskId: String?; var agentTask: String?
    var order: Double?
    var doneAt: Double?
    var at: Double; var updatedAt: Double
    var activity: [IssueActivity]? = nil
    var ext: IssueSource? = nil
    var remind: [Int]? = nil
}
struct IssueGroup: Codable, Hashable, Identifiable { var id: String; var name: String; var color: String; var key: String; var shared: Bool? }
struct IssueLabel: Codable, Hashable { var name: String; var color: String }
struct IssuePerson: Codable, Hashable { var id: String; var name: String }
struct IssueList: Codable, Equatable { var issues: [Issue]; var groups: [IssueGroup]; var labels: [IssueLabel]; var people: [IssuePerson]; var me: String }
/// kind "remind": hides the task until `at`, then it comes back (or the agent goes on with `reply`).
struct NextStep: Codable, Hashable { var label: String; var description: String?; var kind: String; var reply: String?; var prompt: String?; var at: String? = nil; var atMs: Double? = nil }
struct LinkItem: Codable, Hashable { var label: String; var url: String }
/// What "I'm closing my computer" started: tasks moving to the server, and how many of them were working.
struct MacClosing: Decodable { var moving: Int; var working: Int }

/// "Run on my Mac without asking" (commands, shell syntax, file writes, moves to the Mac).
struct MacAuto: Codable, Equatable { var on: Bool }
/// GET /api/settings/personal (server/routes/settings.ts): the person's own switches of Settings › Sessions.
struct PersonalSettings: Decodable, Equatable {
    var smartOrder: Bool
    var bots: Bool
    var onlyMine: Bool
    var sameTask: Bool
    var quietFyi: Bool
    var fullContext: Bool
    /// A path in the person's home (`~/…`), nil: none (their projects folder).
    var defaultFolder: String?
    /// Settings › AI providers: how Automatic picks (economy, balanced, quality) and the order of the subscriptions
    /// (`by`: order or room). Optional: a server before them does not send them.
    var routeMode: String?
    var fallback: Fallback?
    /// Settings › Your computer: when new tasks go to the computer (off, busy, prefer), how many at once (nil: no
    /// limit) and retrying failed server-browser steps there first. `macTasks` null and missing both read as nil.
    var useMac: String?
    var macTasks: Int?
    var captchaOnComputer: Bool?
    /// Settings › Memory and the side products' switches (FeatureSwitch, each on its domain's page): how agents remember
    /// (taskdesk, native, off), the person's own feature switches (a missing one is automatic), and what turns
    /// Developer tools and the Inbox on by themselves. Optional: a server before them does not send them.
    var memory: String?
    var features: [String: Bool]?
    var gitSeen: Bool?
    var inboxUsed: Bool?
    /// Settings › App › Agents may use the clipboard (clipboard_set, server/clipboard.ts): read here, changed through
    /// `setClipboard`. nil: a server before it, the switch stays hidden.
    var clipboard: Bool?
    /// Settings › To-dos › To-do style: "simple" (a plain checklist, the default) or "advanced" (board, status, priority;
    /// web/issues.ts todoStyleOf). nil: a server before it, the To-dos tab stays simple and the row hidden.
    var todoStyle: String?
    /// Settings › To-dos › Show done ones: how long done to-dos stay ("1d", "7d", "14d", "all"; web/issues.ts
    /// doneWindowOf). nil: a server before it, 14 days and the row hidden.
    var doneWindow: String?
    /// Settings › To-dos › AI agents: what AI agents may do with the person's own to-dos ("auto", "ask", "off";
    /// web/issues.ts agentTodosOf). nil: a server before it, "ask" and the row hidden.
    var agentTodos: String?
    /// `modes`: the person's own switch per provider, "auto" or "ask" (nil: all at their default, web/api.ts `Fallback`).
    struct Fallback: Decodable, Equatable { var by: String; var order: [String]; var modes: [String: String]? = nil }
}
/// GET /api/speech/prefs: the person's dictation choices that Settings › Voice edits on the phone.
struct DictationPrefs: Decodable, Equatable {
    struct Prefs: Decodable, Equatable {
        var languages: [String]
        var words: [SpeechWord]
        var snippets: [SpeechSnippet]
        /// Where speech becomes text (auto, local, apple, cloud, off) and with what; the Advanced switches. Optional: a
        /// server before them does not send them.
        var engine: String?
        var model: String?
        var cloud: SpeechCloudPref?
        var filterSilence: Bool?
        var removeFillers: Bool?
        var cleanup: SpeechCleanup?
    }
    var prefs: Prefs
    var appLanguage: String
}
/// The cloud service speech goes to (`custom`: an OpenAI-compatible address of the person's own).
struct SpeechCloudPref: Decodable, Equatable {
    var provider: String
    var model: String?
    var url: String?
}
/// A provider's model, for the clean-up.
struct SpeechModelRef: Decodable, Equatable, Hashable {
    var provider: String
    var model: String
}
struct SpeechCleanup: Decodable, Equatable {
    var on: Bool
    var model: SpeechModelRef?
}
/// GET /api/speech: Settings › Voice as the web shows it (server/routes/speech.ts): the person's choices, what speech
/// goes to now, the local models of this server or computer, the cloud services and the clean-up's models.
struct SpeechStatus: Decodable, Equatable {
    struct Route: Decodable, Equatable { var engine: String; var label: String; var slow: Bool? }
    struct Model: Decodable, Equatable, Identifiable {
        var id: String
        var name: String
        var size: Double
        var languages: [String]
        /// downloadable, downloading, verifying, installed
        var state: String
        var downloaded: Double?
        var error: String?
        var active: Bool
        /// recommended, faster, accurate (the catalog's picks for the person's languages)
        var role: String?
    }
    struct Cloud: Decodable, Equatable, Identifiable {
        var id: String
        var label: String
        /// The key's name in the server's env file (TASKDESK_SECRET_<key>).
        var key: String
        var hasKey: Bool
    }
    struct Apple: Decodable, Equatable { var available: Bool }
    struct Choice: Decodable, Equatable { var provider: String; var name: String; var kind: String; var models: [String]; var labels: [String: String]? }
    var supported: Bool
    var canDownload: Bool
    var prefs: DictationPrefs.Prefs
    var appLanguage: String?
    var route: Route
    var models: [Model]
    var apple: Apple?
    var cloud: [Cloud]
    /// Keys can be saved from the app (a Keychain or a shared server); else they go into the server's env file.
    var keysHere: Bool
    var cleanupChoices: [Choice]
    var cleanupDefault: SpeechModelRef?
}
/// POST /api/speech/test: the text a test recording became, before and after the clean-up, and how long each took.
struct SpeechTestResult: Decodable, Equatable {
    var raw: String
    var text: String
    var ms: Double
    var cleanupMs: Double
    var engine: String
    var language: String?
}
struct SpeechWord: Decodable, Equatable, Identifiable {
    var term: String
    var aliases: [String]
    var learned: Bool?
    var id: String { term }
    /// What goes back to the server (a word keeps its aliases and its "learned" mark).
    var json: [String: Any] {
        var d: [String: Any] = ["term": term, "aliases": aliases]
        if learned == true { d["learned"] = true }
        return d
    }
}
struct SpeechSnippet: Decodable, Equatable, Identifiable {
    var cue: String
    var text: String
    var id: String { cue }
    var json: [String: Any] { ["cue": cue, "text": text] }
}
/// GET /api/profile-picture: `mode` is upload, sso or initials; `sso`: the sign-in account has a picture to use; `from`:
/// whose it is (GitHub, Google; nil from a server before it).
struct ProfilePictureState: Decodable, Equatable { var mode: String; var sso: Bool; var from: String? }
/// The person's Mac as the server sees it (only what the app shows).
struct MacPage: Decodable {
    struct Node: Decodable { var name: String; var label: String? }
    var side: String
    var paired: Node?
    var online: Bool?
    var host: String?
    /// The connected computer's display name (the only name shown; ComputerName.swift).
    var label: String?
    /// The computer's name as shown: its display name, else its hostname made readable.
    var shownName: String { ComputerName.label(label ?? paired?.label, host, paired?.name) }
    var auto: MacAuto?
    /// A computer that asks to be paired (waits for the person's OK) or one the person refused.
    struct Asking: Decodable, Identifiable { var id: String; var name: String?; var hostName: String?; var platform: String?
        /// Its display name as the computer sent it (`label` on the wire).
        var displayName: String?
        enum CodingKeys: String, CodingKey { case id, name, hostName, platform, displayName = "label" }
        var label: String { ComputerName.label(displayName, hostName, name) } }
    var pendingList: [Asking]?
    var refused: [Asking]?
    /// Every paired computer with its `platform` (mac, windows, linux; missing: a Mac): the Computer guard is a Mac's alone.
    /// `primary`: the default one (agents use it when they name no computer); `host`: its name while it is connected.
    struct Paired: Decodable, Identifiable {
        /// What the computer said in its hello: its caps (`update-channel`: its channel can be switched from here;
        /// `update-now`: Update now from here), its own install's update channel, the step of an update that runs there
        /// (server/computerupdate.ts) and whether a newer version is out (nil: it cannot say).
        struct Info: Decodable { var caps: [String]?; var channel: String?; var update: UpdateFeed?; var available: Bool? }
        var id: String
        var platform: String?
        var name: String?
        var hostName: String?
        var host: String?
        var online: Bool?
        var primary: Bool?
        var info: Info?
        /// Its display name (`label` on the wire): the only name shown.
        var displayName: String?
        enum CodingKeys: String, CodingKey { case id, platform, name, hostName, host, online, primary, info, displayName = "label" }
        var label: String { ComputerName.label(displayName, host, hostName, name) }
        var canSwitchChannel: Bool { online == true && info?.caps?.contains("update-channel") == true }
        var canUpdate: Bool { online == true && info?.caps?.contains("update-now") == true }
    }
    var macs: [Paired]?
}

/// `where == "mac"`: runs on the person's Mac over the server's Mac channel: a run_on_mac card's buttons, or a click in the web UI or the Mac app.
struct CommandItem: Codable, Hashable { var label: String; var command: String; var cwd: String?; var secret: Bool?; var `where`: String? }

/// An approval card's page: `done` is when Taskdesk saw its `check` answer OK (then the card closed by itself);
/// `expires` when the site's request ends, `expired` when Taskdesk saw it end (the page has nothing to approve then).
struct ApprovalInfo: Codable, Equatable, Hashable {
    var url: String
    var label: String?
    var check: String?
    var done: Double?
    var expires: Double?
    var expired: Double?
    var host: String { URL(string: url)?.host ?? url }
    /// The site's request ended (web/approval.ts `approvalGone`).
    func gone(now: Date = Date()) -> Bool {
        done == nil && (expired != nil || (expires.map { $0 <= now.timeIntervalSince1970 * 1000 } ?? false))
    }
}

/// Decodes a JSON string, returning `nil` if the key is absent, `null`, or holds a non-string value
/// (e.g. a status note's structured `action: { key, arg }` object alongside an orchestrator's string `action`).
@propertyWrapper
struct LossyString: Codable, Equatable, Hashable, Sendable {
    var wrappedValue: String?
    init(wrappedValue: String? = nil) { self.wrappedValue = wrappedValue }
    init(from decoder: Decoder) throws {
        wrappedValue = try? decoder.singleValueContainer().decode(String.self)
    }
    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        if let v = wrappedValue { try c.encode(v) } else { try c.encodeNil() }
    }
}

extension KeyedDecodingContainer {
    func decode(_ type: LossyString.Type, forKey key: Key) throws -> LossyString {
        (try? decodeIfPresent(LossyString.self, forKey: key)) ?? LossyString(wrappedValue: nil)
    }
}

struct ChatEvent: Codable, Identifiable, Equatable {
    let id: String
    let at: Double
    let kind: String
    var text: String?
    var by: String?
    var mode: String?
    var name: String?
    var summary: String?
    var isError: Bool?
    var question: String?
    var context: String?
    var options: [Option]?
    var links: [LinkItem]?
    var commands: [CommandItem]?
    var offer: Bool?
    var canDismissOffer: Bool { offer == true && (options?.count ?? 0) >= 2 && (commands ?? []).isEmpty }
    var shellBlocks: [String]?
    /// A small form in the card (ask_user `fields`): values only the person has.
    var fields: [CardFieldItem]?
    /// Server mode: the sign-in page the agent wants signed in to, in the server browser (ask_user `browser`).
    var browser: String?
    /// A passkey OK on a page of another site (ask_user `approval`, server/approval.ts): opens in a Safari sheet.
    var approval: ApprovalInfo?
    var media: [String]?
    /// Questions on an ask card's options or a done card's next steps, and the agent's answers (server/cardqa.ts).
    var qa: [CardQuestion]?
    /// A person's question on a card (server/cardqa.ts): the card shows it with its answer, so the chat leaves the bubble out.
    var cardQ: CardQRef?
    var answered: Bool?
    /// The orchestrator answered it in the person's place, not the person: "Answered by Taskdesk".
    var byOrchestrator: Bool?
    /// The agent closed the question card because it no longer applies: why.
    var closed: String?
    var nextSteps: [NextStep]?
    var todos: [TodoItem]?
    var chosen: Int?
    /// Several next steps picked at once (`chosen` is the first of them).
    var chosenMany: [Int]?
    @LossyString var action: String? = nil
    var reason: String?
    var label: String?
    var command: String?
    var exitCode: Int?
    /// A command run from a card: "mac" when it ran on the person's computer (the group line says so, as on the web).
    var `where`: String?
    /// Multiplayer: who typed a message (a person id).
    var person: String?
    /// A reply sent while the agent works that it has not read yet ("Queued": Send now or Cancel).
    var queued: Bool?
    var uuid: String?
    /// Send now was pressed: the agent's step is being stopped and it reads this at once ("Sending now…").
    var sendingNow: Bool?
    /// An "Explain" click (asks.ts explainText): answers no card, so the open done card stays at the bottom.
    var explain: Bool?
    /// A question the agent only answered (server runner.ts stamps it when the turn ends): like an Explain, the done
    /// card the task went back to stays open.
    var asks: Bool?
    /// Taskdesk's note of a person's act (a merge): closes the done card like their message (web/dock.ts `movesOn`).
    var handover: Bool?
    /// A merge or split card ("merge" / "split"): only its buttons answer it.
    var proposal: Proposal?
    /// A tickbox under a card's buttons (a blocked-site card's Report to Taskdesk, server/siteblock.ts): the person's
    /// own tap sets it (`card-tick`), the pick sends the report only when it is on.
    var tick: Tick?
    struct Tick: Codable, Equatable { var label: String; var on: Bool; var hint: String? }
    /// An activity row (kind "activity"): what happened (its icon), the other task it names, who did it.
    var act: String?
    var ref: TaskRef?
    var who: String?
    /// An activity row's "by Alice" (web/activityitem.ts): its key and vars, set by the server.
    var whoKey: String?
    var whoVars: [String: String]?
    /// A page the agent opened (act "page") or a visual it made (act "widget", its title in `title` below): its
    /// address, a visual's page in the task's preview (`/preview/…`) (LinkCard.swift).
    var url: String?
    /// A compaction of the session (kind "compact", server/runner.ts): the summary the agent keeps from now on, the
    /// size before and after it, and whether the person asked for it ("manual") or Claude Code compacted by itself.
    var before: Int?
    var after: Int?
    var trigger: String?
    /// The step list's tools (TaskCreate, TaskUpdate, TodoWrite) keep their input and result (server/mobile.ts
    /// slimEvents) for older apps; this one shows Task.plan.
    var args: String?
    var result: String?
    /// Tool events: the one item model the server sets (web/toolitem.ts): `act` (above, shared with activity rows),
    /// `label` (above) in English, `labelKey` + `labelVars` (+ `labelSub` for `{sub}`) to show it in the app's
    /// language, `icon` (a name, ToolSteps.symbol), `source` (an integration's name). For an opened step (server
    /// mobile.ts slimEvents): `kv` its arguments as lines (key, value, depth; a sub-step's own label), `cmd` its command, `result` the start of its output;
    /// `running` while it has no result; `added`/`removed` lines of an edit.
    var labelKey: String?
    var labelVars: [String: String]?
    var labelSub: LabelPart?
    var icon: String?
    var source: ToolSource?
    /// Status lines, errors and Taskdesk's messages in the person's place (web/noteitem.ts; NoteRow.swift): `labelKey`
    /// + `labelVars` above, `labelSubs` vars that are lines of their own (translated first), `icon` above and `tone`
    /// (info, retry, warn, danger: a warning and an error never fold).
    var labelSubs: [String: NotePart]?
    var tone: String?
    /// A compaction's sizes (web/stepnote.ts): "{before} → {after} tokens" with its vars, set by the server.
    var sizeKey: String?
    var sizeVars: [String: String]?
    /// A command the person ran from a card: its output and who approved it (`where` is declared above).
    var output: String?
    var approvedBy: String?
    var kv: [ArgRow]?
    var cmd: String?
    var running: Bool?
    var added: Int?
    var removed: Int?
    /// A subagent's step: its progress (StepSub.swift, web/stepsub.ts).
    var sub: StepSub?
    /// The step list's bookkeeping and tool loading (web/toolitem.ts QUIET_TOOLS): no step in the chat.
    var quiet: Bool?
    /// A server-folded finished turn placeholder (GET /api/tasks/:id/events?folded=1): loads on demand via `?fold=<foldId>`.
    var foldId: String?
    var ms: Double?
    var stopped: Bool?
    var count: Int?
    var from: String?
    var to: String?
    var files: [String]?
    struct LabelPart: Codable, Equatable { var key: String; var vars: [String: String]? }
    /// A part of a note (web/noteitem.ts NotePart): its key, vars and subs.
    struct NotePart: Codable, Equatable { var key: String; var vars: [String: String]? = nil; var subs: [String: NotePart]? = nil }
    struct ToolSource: Codable, Equatable { var name: String }
    /// One line of an opened step (web/toolitem.ts ArgRow): `d` its depth, `label` a sub-step's label (with `sub`).
    struct ArgRow: Codable, Equatable {
        var k: String
        var v: String
        var d: Int?
        var label: RowLabel?
        struct RowLabel: Codable, Equatable { var key: String; var vars: [String: String]?; var sub: LabelPart? }
    }
    /// A decision stack (kind "stack", server/stack.ts; Stack.swift): its title and cards (a visual's title too,
    /// LinkCard.swift). `closed` says why it closed.
    var title: String?
    var cards: [StackCard]?
    struct TaskRef: Codable, Equatable { var id: String; var title: String }
    /// `report`: a bug report offer's report id (kind "bug", server bugreport.ts offerReport).
    /// `to`, `from`: a Bot takeover offer (kind "takeover", server handover.ts): the person it is offered to and the
    /// owner who offers it (Takeover.shown: only `to` sees the card). Other kinds use `from` for other things (a budget
    /// card's old budget is a number), so it is read only when it is a text.
    struct Proposal: Codable, Equatable {
        var kind: String
        var report: String?
        var to: String?
        var from: String?
        var title: String?
        var brief: String?
        var splitText: String? {
            guard kind == "split", let title, let brief else { return nil }
            return title + "\n\n" + brief
        }
        enum CodingKeys: String, CodingKey { case kind, report, to, from, title, brief }
        init(kind: String, report: String? = nil, to: String? = nil, from: String? = nil) {
            self.kind = kind; self.report = report; self.to = to; self.from = from
        }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            kind = try c.decode(String.self, forKey: .kind)
            title = try? c.decodeIfPresent(String.self, forKey: .title)
            brief = try? c.decodeIfPresent(String.self, forKey: .brief)
            report = try? c.decodeIfPresent(String.self, forKey: .report)
            to = try? c.decodeIfPresent(String.self, forKey: .to)
            from = try? c.decodeIfPresent(String.self, forKey: .from)
        }
    }
    /// A voice message (server voice.ts): sent at once, Taskdesk transcribes it afterwards. While `state` is "pending"
    /// `text` is only the typed part; when "done" it is the typed part plus the transcript (`voice.text`).
    var voice: VoiceInfo?
    /// Emoji reactions on this message (web/reactions.ts): the person's and the agent's.
    var reactions: [Reaction]?
    struct Reaction: Codable, Equatable {
        var emoji: String
        var by: String
        var who: String?
        var at: Double
    }
    struct VoiceInfo: Codable, Equatable {
        var id: String
        var seconds: Double
        /// "pending", "done", "empty" (nothing was said) or "failed" (the agent got the audio file instead).
        var state: String
        var text: String?
        var error: String?
        /// Dictated text sent before it was ready: a plain message, no audio (server voice.ts `asText`).
        var asText: Bool?
    }
    /// An open question: the agent wants a written answer (ask_user `input`), with an optional placeholder.
    var input: AskInputSpec?
    /// The person may tick several options and send them together (else one choice).
    var multi: Bool?
    /// More questions on the same card (ask_user `more`): one page each, answered together (MultiAsk.swift).
    var more: [AskPage]?
    /// ask_user: the orchestrator still decides whether it answers in the person's place; not shown as waiting yet.
    var deciding: Bool?
    /// Tool events use `input` for a string (the tool's input): that decodes as an empty spec instead of failing the whole chat.
    struct AskInputSpec: Codable, Equatable {
        var placeholder: String?
        private enum CodingKeys: String, CodingKey { case placeholder }
        init(from decoder: Decoder) throws {
            placeholder = try? decoder.container(keyedBy: CodingKeys.self).decodeIfPresent(String.self, forKey: .placeholder)
        }
    }

    /// The event as a typed item (shared/contracts/chatitem.schema.json, Gen/ChatItem.swift), sent next to the older
    /// fields. Decoded only for now: the views still read the older fields. A broken or unknown item reads as
    /// `.unknown` and never fails the chat.
    var item: ChatItem?

    var date: Date { Date(timeIntervalSince1970: at / 1000) }
}

struct Folder: Codable, Hashable { var path: String; var recent: Bool }

/// Where an agent runs: "mac", another machine, or "auto" (Taskdesk picks per new task).
/// GET /api/mesh: is the Taskdesk network on, and the person's devices on it.
struct MeshPage: Decodable { var on: Bool; var devices: [MeshDevice] }
struct MeshDevice: Decodable, Identifiable, Hashable {
    let id: String
    var name: String
    var ip: String?
    var online: Bool
    var lastSeen: String?
    /// The place id when the server found this device to be the person's computer running tasks (shown once, as that place; DeviceGroups.swift).
    var place: String?
    /// "phone", "computer" or "server" (newer servers; nil: a computer). Settings › Environments groups by it (EnvMap.swift).
    var kind: String? = nil
    /// The device that asked (`GET /api/mesh?self=<the phone's own network address>`): this phone.
    var isSelf: Bool? = nil
    private enum CodingKeys: String, CodingKey { case id, name, ip, online, lastSeen, place, kind, isSelf = "self" }
}
/// GET /api/tasks/<id>/devservers (server/devservers.ts): the dev servers of the task's .taskdesk/launch.json and their state.
struct DevServerList: Decodable { var servers: [DevServer] = [] }
struct DevServer: Decodable, Hashable, Identifiable {
    var name: String
    var configured: Bool
    var running: Bool
    var port: Int?
    var url: String?
    var id: String { name }
    private enum CodingKeys: String, CodingKey { case name, configured, running, port, url }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        configured = (try? c.decodeIfPresent(Bool.self, forKey: .configured)) ?? false
        running = (try? c.decodeIfPresent(Bool.self, forKey: .running)) ?? false
        port = try? c.decodeIfPresent(Int.self, forKey: .port)
        url = try? c.decodeIfPresent(String.self, forKey: .url)
    }
}
/// POST …/devservers/<name>/start|restart: whether it runs now, its address, else why not.
struct DevServerResult: Decodable { var ok: Bool; var url: String? = nil; var error: String? = nil }
/// POST /api/mesh/shares: the share made for a port of the server (only its id is needed here).
/// GET /api/mesh/shares: one shared link (web/api.ts `MeshShare`); `link` is its `taskdesk://netshare/<id>`.
struct MeshShareItem: Decodable, Identifiable, Equatable { var id: String; var port: Int; var label: String; var people: [String]; var link: String }
struct MeshShareMade: Decodable { var share: Share; struct Share: Decodable { var id: String } }
/// POST /api/mesh/join: the one-time code (valid once, until `expires`).
struct MeshJoin: Decodable { var code: String; var expires: String }

/// Settings › Environments › Load (GET /api/system/history, server/loadhistory.ts; web/Load.tsx's LoadHistory): the
/// last 1, 7 or 30 days of one-minute samples as chart buckets, the stats and the verdict.
struct LoadHistory: Decodable {
    struct Bucket: Decodable { var at: Double; var cpu: Double; var mem: Double; var busy: Double }
    struct Stats: Decodable {
        var minutes: Double; var cpuBusyShare: Double; var memTightShare: Double; var cpuP95: Double; var loadP95: Double
        var tasksMax: Double; var disk: Double; var cores: Double; var memGb: Double
    }
    struct Reason: Decodable { var kind: String; var share: Double?; var pct: Double? }
    struct Suggest: Decodable { var cores: Double?; var memGb: Double?; var disk: Bool? }
    struct Advice: Decodable { var verdict: String; var reasons: [Reason]; var suggest: Suggest }
    struct Computer: Decodable { var name: String }
    var days: Int
    var buckets: [Bucket]
    var stats: Stats
    var advice: Advice
    /// A server with a paired computer: its name (`machine=computer` gives its history); nil without one.
    var computer: Computer?
}

struct PlaceItem: Codable, Hashable, Identifiable {
    let id: String
    var name: String
    var `default`: Bool
    var status: Status?
    /// Unarchived tasks that run there (Settings › Environments); nil for Auto and older servers.
    var tasks: Int?
    /// An SSH place's host (alias or user@host); nil for this server, the person's computer and Auto.
    var ssh: String?
    /// The person's own computer as a place (never the default; pick it per task).
    var mac: Bool?
    struct Status: Codable, Hashable { var ok: Bool; var memAvailableMb: Double?; var memTotalMb: Double?; var error: String? }

    var isAuto: Bool { id == "auto" }
    var subtitle: String {
        if isAuto { return "Taskdesk picks per chat" }
        guard let s = status else { return "" }
        if !s.ok { return s.error ?? tr("Not reachable") }
        if let a = s.memAvailableMb, let t = s.memTotalMb { return String(format: "%.1f of %.0f GB free", a / 1024, t / 1024) }
        return id == "mac" ? "Runs here" : "Same account and connectors"
    }
}

// MARK: - Who the app talks to

/// A saved attachment (POST /api/upload).
struct Upload: Codable { var path: String; var name: String; var size: Int }
/// A saved voice recording (POST /api/voice).
struct VoiceUpload: Codable { var id: String; var seconds: Double }

/// The person the phone acts as (GET /api/me). Single-user Taskdesk: person nil, multiplayer false.
/// Logins (multiplayer): my connector logins and stored keys on the server, names and states only.
struct LoginsPage: Codable, Equatable {
    var available: Bool
    var connectors: [LoginConnector]
    var secrets: [LoginSecret]
    var broken: [LoginBroken]
    var at: String?
    /// Connect a service: the most used services of the catalog, each with the connector that has it (nil: not
    /// connected). Older servers: nil.
    var catalog: [LoginCatalogItem]?
}
struct LoginCatalogItem: Codable, Equatable, Identifiable {
    var id: String
    var title: String
    var about: String
    var connected: String?
    /// How it connects (login, none: added at once; key, app, account: a task does it) and what Add gives the kit
    /// (web/connectorCatalog.ts). Older servers send neither: then a task does it.
    var how: String?
    var add: String?
    /// The web's Connect (web/Logins.tsx `connect`): a browser login or a service without sign-in is added at once.
    var connectsAtOnce: Bool { (how == "login" || how == "none") && !(add ?? "").isEmpty }
}
/// One of the person's connectors as the kit lists it (GET /api/connectors/list): what it still waits for (a key's
/// name, a program) and whether a browser-login connector is signed in.
struct KitConnector: Codable, Equatable {
    var name: String
    var kind: String?
    var waitsFor: [String]?
    var signedIn: Bool?
}
/// A hit of the search over every catalog (GET /api/connectors/search): `id` is what Add gives the kit.
struct KitSearchHit: Codable, Equatable, Identifiable {
    var id: String
    var trust: String?
    var title: String?
    var description: String?
}
struct LoginConnector: Codable, Equatable, Identifiable {
    var name: String
    var kind: String
    var state: String
    var error: String?
    var errorAt: String?
    var expiresAt: String?
    var refreshedAt: String?
    var canLogin: Bool
    /// How it signs in: login, key, account, protected, server (server/logins.ts `groupOf`).
    var group: String
    /// The stored keys it uses, as secret ids (`service/name`).
    var keys: [String]?
    var email: String?
    /// "Sign in again on the server" goes with a code the server gets (a Microsoft account; POST /api/logins/device).
    var codeLogin: Bool?
    /// Its level (free, approval, never) and the levels it can have today (server/logins.ts `levelOf`).
    var level: String?
    var levels: [String]?
    var id: String { name }
    var levelNow: String { level ?? (group == "protected" ? "approval" : "free") }
    var levelChoices: [String] { levels ?? ["free", "never"] }
    var ok: Bool { state == "ok" }
    var how: String { group }
}

/// A connector's levels, as on the web (web/Logins.tsx `LEVELS`) and Android's ConnectorRules.
enum ConnectorLevels {
    static let order = ["free", "approval", "never"]
    static func text(_ l: String) -> String {
        switch l {
        case "free": return "Fills at once"
        case "approval": return "Asks you"
        default: return "Never for agents"
        }
    }
    /// Toward "Fills at once": agents get it with less asking (the phone asks for Face ID first).
    static func loosens(from: String, to: String) -> Bool {
        let rank = ["never": 0, "approval": 1, "free": 2]
        return (rank[to] ?? 0) > (rank[from] ?? 0)
    }
}

/// `GET /api/logins/device/<id>` (server/msdevice.ts): a Microsoft sign-in's code and Microsoft's page, then done.
struct CodeSignIn: Decodable, Equatable {
    var code: String?
    var url: String
    var done: Bool
    var ok: Bool
    var error: String?
}
struct LoginSecret: Codable, Equatable, Identifiable {
    var service: String
    var name: String
    var updatedAt: String?
    var check: Check?
    /// false: no check is known for this kind of key (an OAuth client id, a webhook secret).
    var checkable: Bool?
    struct Check: Codable, Equatable { var ok: Bool?; var at: String; var detail: String? }
    var id: String { "\(service)/\(name)" }
    var label: String { service == "taskdesk" ? name : "\(service) / \(name)" }
}
struct LoginBroken: Codable, Equatable { var kind: String; var id: String; var name: String; var reason: String }
struct LoginCheck: Codable, Equatable { var ok: Bool?; var error: String?; var detail: String? }
struct LoginStart: Codable { var url: String; var callbackScheme: String? }

struct Me: Codable, Equatable {
    var person: String?
    var name: String?
    var admin: Bool?
    var multiplayer: Bool
    var addsAccounts: Bool? // the app adds Claude accounts and provider keys here (a single computer or a shared server); nil from an older server: shared server only
    var incognito: Bool? // this server can run incognito tasks: New task shows the switch
    var workingChip: Bool // the person's "Working as its own chip" in the task list
    var chatSteps: String? // "Steps in the chat" in effect: fold, all or hide (web/turnfold.ts); nil from an older server: fold
    var chatStepsSet: String? // the person's own choice; nil: the default (Hide steps while Developer tools are off)
    var voice: Bool? // the person's voice input switch (the mic); nil from an older server: on
    var language: String? // the person's UI language, "en" or "de" (web/i18n.ts, I18n.swift); nil from an older server
    var namesInAppLanguage: Bool? // new tasks are named in the app's language (the web's Settings › Sessions › New tasks); nil: the server does not send it yet, the switch stays hidden
    var caps: MeCaps? // what the server has set up (server/caps.ts); nil from an older server
    /// The mic shows: voice input is on and speech to text works on the server (caps.dictation). nil fields (an older
    /// server) count as yes, as before.
    /// The mic: voice input on, and speech to text somewhere: on this phone (Apple's, the default where it has it) or
    /// on the server.
    var micShown: Bool { voice != false && (caps?.dictation != false || SpeechToText.onDevice) }
    /// The person's name for Settings' profile card, nil when it is not set.
    var shownName: String? {
        guard let n = name?.trimmingCharacters(in: .whitespaces), !n.isEmpty else { return nil }
        return n
    }
}

/// What the server has set up (server/caps.ts). A missing field means an older server: show as before.
struct MeCaps: Codable, Equatable {
    var vault: Bool? // protected connectors are configured (TASKDESK_VAULT_*_CLIENT_ID)
    var logins: Bool? // website logins from 1Password are set up for this person
    var bots: Bool? // Bots are on for this person (TASKDESK_BOTS)
    var dictation: Bool? // speech to text works here (whisper.cpp or a cloud key); false: no mic anywhere
}

/// One Bot with its stats (`GET /api/bots`, server bots.ts `BotStats`): a task with a job, a level and wake-ups.
/// What the list needs of a Bot task's `bot`: team, manager and who it asks (the rest is in BotStats).
struct BotRef: Codable, Equatable {
    var name: String?
    var face: String?
    var team: [String]?
    var manager: String?
    var notify: String?
}

struct BotStats: Codable, Identifiable, Equatable {
    struct Info: Codable, Equatable {
        var name: String
        var face: String
        var job: String
        var budget: Double
        var level: Int
        var metric: Metric?
        /// The company it works for (`bot.company`); the Bots list groups by it like the web.
        var company: String?
        /// Its team in the org (`bot.unit`, "Engineering / Platform").
        var unit: String?
        /// Shared server: the other people on its team, who it asks (`manager`, nil = the owner) and whether it asks
        /// only the manager or everyone (`notify`: "manager" | "team").
        var team: [String]?
        var manager: String?
        var notify: String?
        struct Metric: Codable, Equatable { var text: String; var at: Double }
    }
    struct Stuck: Codable, Equatable { var why: String; var since: Double }
    let id: String
    var title: String
    var bot: Info
    /// Company spend this month (not AI use) against the monthly budget.
    var spent: Double
    var budget: Double
    var budgetState: String // ok | near | over
    /// AI use this week, information only.
    var aiCost: Double?
    var shipped: Int
    var lastWake: Double?
    var nextWake: Double?
    var needsYou: Bool
    var stuck: Stuck?
    var working: Bool
    /// "whatsapp": the Personal Assistant, "inbox": the Inbox manager (read only fixed Bots).
    var channel: String?
    /// Inbox manager stats (channel == "inbox", server/inboxmanager.ts).
    var ib: InboxStats?
    var isAssistant: Bool { channel == "whatsapp" }
    var isInboxManager: Bool { channel == "inbox" }
    var isFixed: Bool { channel != nil }
    struct InboxStats: Codable, Equatable {
        var on: Bool
        var waiting: Int
        var looked: Int
        var archived: Int
        var drafts: Int
        var needs: Int
        var lastAt: Double?
    }

    static let levels = ["Watch and tell", "Propose", "Merge on green", "Deploy"] // i18n-ignore (shown through tr in levelText)
    var levelText: String { BotStats.levels.indices.contains(bot.level) ? tr(BotStats.levels[bot.level]) : "" }
    static func money(_ d: Double) -> String { d >= 100 || d == d.rounded() ? "$\(Int(d.rounded()))" : String(format: "$%.2f", d) }
    /// "$12 / $150 a month", "$12 this month", "no budget".
    var spendText: String {
        budget > 0 ? tr("{spent} / {budget} a month", ["spent": BotStats.money(spent), "budget": BotStats.money(budget)]) : spent > 0 ? tr("{spent} this month", ["spent": BotStats.money(spent)]) : tr("no budget")
    }
    /// The state in a few words: what the dot means.
    var stateText: String {
        if let s = stuck { return tr("Stuck: {why}", ["why": s.why]) }
        if needsYou { return tr("Needs you") }
        if working { return tr("Working") }
        if let n = nextWake { return tr("Next wake-up {when}", ["when": BotStats.when(n)]) }
        return tr("Idle")
    }
    static func when(_ ms: Double) -> String {
        let d = Date(timeIntervalSince1970: ms / 1000)
        let f = DateFormatter()
        f.locale = L10n.shared.locale
        f.dateFormat = Calendar.current.isDateInToday(d) ? "HH:mm" : "EEE HH:mm"
        return f.string(from: d)
    }
}

/// A ready-made Bot template (GET /api/bots/templates, web/bottemplates.ts).
struct BotTemplate: Codable, Identifiable, Equatable {
    let id: String
    var area: String
    var face: String
    var name: String
    var tagline: String
    var job: String
    var wake: String
    var budget: Double
    var level: Int
    var needs: [String]?
    var popular: Bool?
}

/// Someone on a shared server (GET /api/people).
struct PersonItem: Codable, Hashable, Identifiable {
    let id: String
    var name: String
    var color: String?
    /// The address of the person's profile picture (server/avatars.ts), when they have one; else the initial shows.
    var avatar: String?
    var initial: String { String(name.prefix(1)).uppercased() }
}

/// What the paired Taskdesk is, for the texts: a shared server says "the server", else plain "Taskdesk".
/// Saved, so an error right after the app opens already uses the right words.
enum Host {
    private static let key = "hostIsServer"
    /// Who I am on a shared server (GET /api/me), nil on a single-user Taskdesk: the lists put a task offered to me in
    /// my Needs you (TaskItem.view).
    static var person: String? {
        get { UserDefaults.standard.string(forKey: "hostPerson") }
        set { UserDefaults.standard.set(newValue, forKey: "hostPerson") }
    }
    static var isServer: Bool {
        get { UserDefaults.standard.bool(forKey: key) }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }
    /// "the server" or "Taskdesk", inside a sentence.
    static var name: String { isServer ? tr("the server") : "Taskdesk" }
    /// "on the server" or "in Taskdesk".
    static var on: String { isServer ? tr("on the server") : tr("in Taskdesk") }
}

/// "iPhone" or "iPad", for texts about this device.
enum Device {
    @MainActor static var name: String { UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone" }
}

// MARK: - Pairing (host, port, token). The token lives in the Keychain.

struct Pairing: Equatable {
    var host: String
    var port: Int
    var token: String
    /// A server on the Taskdesk network (a `taskdesk://join` code): requests go through the app's own node
    /// (MeshNet), host and port are only its name there. nil: Tailscale, straight to host:port.
    var mesh: MeshServer? = nil
    /// The invite link's one-time key, only between the scan and `save()` (then the Keychain until the first start).
    var joinKey: String? = nil

    /// Tailscale: the server itself. The Taskdesk network: the node's proxy on 127.0.0.1 (nil while it is stopped;
    /// `API.ready()` starts it).
    var baseURL: URL? {
        if mesh != nil { return MeshNet.current?.baseURL }
        return URL(string: "http://\(host):\(port)")
    }
    /// Where the phone is paired, for texts ("100.64.0.1:5272", or the network's host).
    var label: String { mesh.map { "\($0.controlHost) (Taskdesk network)" } ?? "\(host):\(port)" }
    /// The demo ("Try the demo"): `DemoURLProtocol` answers every call from Demo.swift, nothing leaves the phone.
    var isDemo: Bool { host == Demo.host }
    /// Paired over Tailscale (not the Taskdesk network, not the demo): the transition banner shows
    /// (ServerInfo.tailscaleNotice, TailscaleNote). Remove with the Tailscale code (TAS-298).
    var overTailscale: Bool { mesh == nil && !isDemo }

    private static let service = "dev.taskdesk.mobile"

    /// The current server's pairing (Servers.swift: one of the saved servers is current). Every caller that talks to
    /// "the" server (the list, push, approvals, previews) gets the current one.
    static func load() -> Pairing? {
        Servers.migrate()
        guard let id = Servers.currentId else { return nil }
        return load(id: id)
    }

    /// A saved server's pairing (the switcher).
    static func load(id: String) -> Pairing? {
        guard let s = Servers.all.first(where: { $0.id == id }), let token = readToken(account: id) else { return nil }
        return Pairing(host: s.mesh?.targetHost ?? s.host, port: s.mesh?.targetPort ?? s.port, token: token, mesh: s.mesh)
    }

    /// Adds this server to the saved ones (or updates it in its place) and makes it the current one. A new join code
    /// for a server on the Taskdesk network that is saved already starts its node afresh (new keys).
    func save(name: String = "") {
        Servers.migrate()
        let list = Servers.all
        if let mesh, joinKey != nil, list.contains(where: { $0.id == id }) { MeshNet.forget(mesh) }
        Servers.save(Servers.upsert(list, entry(name: name)))
        if let mesh, let joinKey { MeshNet.saveKey(joinKey, for: mesh) }
        Pairing.writeToken(token, account: id)
        Servers.setCurrent(id)
    }

    /// taskdesk://pair?host=100.x.y.z&port=5272&token=… (Tailscale), or
    /// taskdesk://join?control=https://…&target=<name>:5272&key=…&token=… (the Taskdesk network: Settings ›
    /// Taskdesk network › Add a phone; server/routes/mesh.ts), or a computer's join code without `token` (a new
    /// server's setup code, Add a computer): `needsToken`, the phone asks for its token after the join (Store.join,
    /// docs/phone-setup.md "The join with a computer's code").
    static func from(url: URL) -> Pairing? {
        guard url.scheme == "taskdesk", url.host == "pair" || url.host == "join",
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return nil }
        let get = { (k: String) in items.first { $0.name == k }?.value }
        let token = get("token") ?? ""
        if url.host == "join" {
            guard let control = get("control"), MeshServer.validControl(control), let target = get("target"), MeshServer.validTarget(target),
                  let key = get("key"), key.count >= 16 else { return nil }
            guard token.isEmpty || token.count >= 32 else { return nil }
            let m = MeshServer(control: control, target: target)
            return Pairing(host: m.targetHost, port: m.targetPort, token: token, mesh: m, joinKey: key)
        }
        guard token.count >= 32, let host = get("host"), isTailnet(host) else { return nil }
        return Pairing(host: host, port: Int(get("port") ?? "") ?? 5272, token: token)
    }

    /// A computer's invite link (`from` made it without a token): the phone joins the network with it and then asks the
    /// server for its own phone-listener token (`POST /api/mobile/token`, Store.join).
    var needsToken: Bool { mesh != nil && token.isEmpty }

    /// A computer's invite link (a new server's setup, `sudo taskdesk-join`, Add a computer): control, target and key but
    /// no token. It pairs the phone too now (`needsToken`).
    static func isComputerJoin(_ url: URL) -> Bool {
        guard url.scheme == "taskdesk", url.host == "join",
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return false }
        let has = { (k: String) in !(items.first { $0.name == k }?.value ?? "").isEmpty }
        return has("control") && has("target") && has("key") && !has("token")
    }

    /// Only Tailscale addresses (100.64.0.0/10) or MagicDNS names: a pairing link cannot point the app at another server.
    static func isTailnet(_ host: String) -> Bool {
        if host.hasSuffix(".ts.net") { return true }
        let p = host.split(separator: ".").compactMap { Int($0) }
        return p.count == 4 && p[0] == 100 && (64 ... 127).contains(p[1]) && p.allSatisfy { (0 ... 255).contains($0) }
    }

    /// The token of one saved server (account = its id).
    static func readToken(account: String) -> String? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account,
                                kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func writeToken(_ token: String, account: String) {
        deleteToken(account: account)
        var add: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
        add[kSecValueData as String] = Data(token.utf8)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }

    static func deleteToken(account: String) {
        SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account] as CFDictionary)
    }

    /// Every saved token (the last server removed).
    static func deleteAllTokens() {
        SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service] as CFDictionary)
    }

    /// Servers.migrate: the one token of older builds (an item without an account) moves to `account`. Only called
    /// while no saved list exists, so that item is the only one of the service.
    static func adoptLegacyToken(account: String) {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service]
        SecItemUpdate(q as CFDictionary, [kSecAttrAccount as String: account] as CFDictionary)
    }
}

// MARK: - Client

enum APIError: LocalizedError {
    case notPaired, http(Int, String), offline(String), viewOnly, mesh(String)
    var errorDescription: String? {
        switch self {
        case .notPaired: return tr("Not connected yet.")
        case let .http(code, msg): return code == 401 ? tr("The connection token is wrong. Connect again.") : msg.isEmpty ? tr("Error {code}", ["code": code]) : msg
        case .offline:
            // Only after the request waited and tried again for a while (API.perform); the technical detail is in the
            // error log (Settings › Maintenance › Bug reports), not in front of the person.
            if Pairing.load()?.mesh != nil {
                return Host.isServer ? tr("The server is not reachable right now. Check your phone's connection.") : tr("Taskdesk is not reachable right now. Check your phone's connection.")
            }
            return Host.isServer ? tr("The server is not reachable right now. Is Tailscale on?") : tr("Taskdesk is not reachable right now. Is Tailscale on?")
        case let .mesh(msg): return tr("Cannot connect to the Taskdesk network: {error}", ["error": msg])
        case .viewOnly: return Host.isServer ? tr("Offline: view only. Nothing is sent until the server is reachable again.") : tr("Offline: view only. Nothing is sent until Taskdesk is reachable again.")
        }
    }
}

struct API {
    let pairing: Pairing

    /// No connection to the server (Store.offline): every call that changes something is refused here, before it
    /// leaves the phone, so nothing waits locally and nothing has to be synced later. Reads still go out (they bring
    /// the connection back). Set by the Store on the main actor, read before each request.
    nonisolated(unsafe) static var viewOnly = false
    /// A notification button: it runs straight against the server and fails there when it is down (nothing waits on
    /// the phone), so the app's view-only state does not hold it back.
    var direct = false
    /// The phone's own decisions and sign-ins (`/api/vault/…`: approvals, denials, pairing): they never wait on the
    /// phone, they only work against the live server and show its error when it is down. The approval popup opens
    /// from a push before the app's list has loaded again, while `viewOnly` still holds the state from the background,
    /// so blocking them here made the first Approve fail with "Offline: view only" and only the second one work.
    static func decidesHere(_ path: String) -> Bool { path.hasPrefix("/api/vault/") }

    nonisolated(unsafe) private static var session = makeSession()

    private static func makeSession() -> URLSession {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 12
        c.waitsForConnectivity = false
        // No URLSession cache: the app keeps its own copies (the list, chats, pictures in memory), the polls send their
        // ETags themselves, and the default cache wrote every poll's answer to disk.
        c.urlCache = nil
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        // The list poll, its to-dos, issues and Bots, the open chat and pictures go out together.
        c.httpMaximumConnectionsPerHost = 8
        c.protocolClasses = [DemoURLProtocol.self] + (c.protocolClasses ?? [])
        return URLSession(configuration: c)
    }

    /// Drops the open connections. Call it each time the app opens on a Tailscale pairing: after the background, or
    /// after Tailscale reconnected, a kept-alive connection can be dead, and requests on it hang until the timeout.
    /// (The Taskdesk network needs none: its connections go to the node on 127.0.0.1, which never goes stale.)
    ///
    /// The old session is not invalidated at once: a request off the main thread may have read `session` just before
    /// the swap and still makes its task on it, and a task on an invalidated session throws an Objective-C exception
    /// that ends the app (a TestFlight crash in `API.send` from `Store.refresh`). Its running requests are cancelled
    /// (they go out once more on the new session, ConnectionRules), and it is invalidated a minute later, when nothing
    /// can still use it.
    @MainActor static func resetConnections() {
        let old = session
        session = makeSession()
        old.getAllTasks { tasks in tasks.forEach { $0.cancel() } }
        DispatchQueue.main.asyncAfter(deadline: .now() + 60) { old.finishTasksAndInvalidate() }
    }

    func request(_ path: String, method: String = "GET", body: [String: Any]? = nil) -> URLRequest? {
        // The Taskdesk network while its node is stopped: a placeholder on loopback, which `fresh` points at the node
        // once it runs (a picture's request is built before `data` starts it).
        let placeholder = pairing.mesh != nil ? URL(string: "http://127.0.0.1") : nil
        guard let base = pairing.baseURL ?? placeholder, let url = URL(string: path, relativeTo: base) else { return nil }
        var r = URLRequest(url: url)
        r.httpMethod = method
        r.setValue("Bearer \(pairing.token)", forHTTPHeaderField: "Authorization")
        if pairing.mesh != nil, let e = MeshNet.current { r.setValue(e.secret, forHTTPHeaderField: MeshNet.header) }
        if let body {
            r.setValue("application/json", forHTTPHeaderField: "content-type")
            r.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        return r
    }

    /// The Taskdesk network: starts the app's node when it is stopped (the app came back, a notification button), or
    /// waits for the start under way (one start for every request). `within`: wait at most so long. Tailscale: nothing.
    func ready(within: TimeInterval? = nil) async throws {
        guard let m = pairing.mesh else { return }
        do { _ = try await MeshNet.ensure(m, within: within) } catch {
            ErrorLog.add("Taskdesk network: \(error.localizedDescription)")
            throw error
        }
    }

    /// A request built earlier (a picture's, before the node restarted) against the node's current port and secret.
    func fresh(_ r: URLRequest) -> URLRequest {
        guard pairing.mesh != nil, let e = MeshNet.current, let url = r.url, var c = URLComponents(url: url, resolvingAgainstBaseURL: true),
              let base = e.baseURL, let b = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return r }
        c.host = b.host
        c.port = b.port
        var out = r
        out.url = c.url
        out.setValue(e.secret, forHTTPHeaderField: MeshNet.header)
        return out
    }

    /// Every request of the app goes out here (docs/mesh.md, "Requests and the connection"): it waits for a ready
    /// connection (the node's one start), and a try that got no answer goes out again by `ConnectionRules` (after the
    /// node started again, or after the phone's new network settled) until it has an answer or its budget is spent: a
    /// read 20 s, a send 30 s. Only then it fails, with `APIError.offline`. A send carries an Idempotency-Key
    /// (`key`, else one from `SendKeys`), so the server never does it twice; a send to a server that does not dedup
    /// goes out again only when nothing of it left the phone. An answer of the server (any status) is returned as it is.
    /// `send`: the try itself (URLSession's data or upload), given the request against the node's current address.
    /// `timeout`: the request's own wait per try (dictation, an upload); nil: 12 s for a read, 30 s for a send (a send
    /// that is slow to answer must not count as lost: against a server that does not dedup it would not go out again).
    func perform(_ build: () -> URLRequest?, key: String? = nil, keyedAlways: Bool = false, timeout: TimeInterval? = nil,
                 send: (URLRequest) async throws -> (Data, URLResponse)) async throws -> (Data, HTTPURLResponse) {
        guard var first = build() else { throw APIError.notPaired }
        let method = first.httpMethod ?? "GET"
        let path = first.url.map { API.logPath($0.path) } ?? "?"
        let read = ConnectionRules.isRead(method)
        let sendKey = read ? nil : key ?? SendKeys.key(method, first.url?.path ?? "", first.httpBody)
        if let sendKey { first.setValue(sendKey, forHTTPHeaderField: "Idempotency-Key") }
        let mesh = pairing.mesh
        // A request's own longer timeout (a slow call) stretches its budget.
        let own = timeout ?? (read ? 12 : 30)
        let budget = max(ConnectionRules.budget(method), Int(own * 1000))
        // A send keeps running when the person leaves the app right after it (iOS gives it the time it needs), and the
        // node stays for it (MeshNet.stop waits for it).
        let background = read ? nil : await API.beginBackground(path)
        if mesh != nil, !read { MeshNet.began() }
        defer {
            if mesh != nil, !read { MeshNet.ended() }
            if let background { Task { await API.endBackground(background) } }
        }
        let started = Date()
        var attempt = 0
        var last = ""
        while true {
            attempt += 1
            let elapsed = Int(Date().timeIntervalSince(started) * 1000)
            let left = Double(budget - elapsed) / 1000
            let failure: ConnectionRules.Failure
            do {
                try await ready(within: max(left, 1))
                var r = fresh(first)
                r.timeoutInterval = min(own, max(left, 5))
                let (data, resp) = try await send(r)
                guard let http = resp as? HTTPURLResponse else { throw URLError(.badServerResponse) }
                if http.statusCode == 502, mesh != nil {
                    // The node's own proxy: no path to the server, or the connection to it broke.
                    let kind = http.value(forHTTPHeaderField: "X-Taskdesk-Net-Error")
                    failure = ConnectionRules.failure(ofProxyAnswer: kind)
                    last = "502 \(kind ?? "")"
                } else {
                    if mesh != nil { MeshNet.answered() }
                    if http.value(forHTTPHeaderField: "X-Taskdesk-Idempotent") == "1" { SendKeys.serverDedups = true }
                    if !read { SendKeys.answered(method, first.url?.path ?? "", first.httpBody) }
                    return (data, http)
                }
            } catch {
                // The caller went away (a view's task ended): no more tries.
                if Task.isCancelled { throw CancellationError() }
                guard let f = ConnectionRules.failure(of: error) else { throw error }
                failure = f
                last = (error as? APIError).flatMap(\.errorDescription) ?? error.localizedDescription
            }
            if mesh != nil, failure == .noAnswer || failure == .unreachable { MeshNet.noAnswer() }
            var plan = ConnectionRules.plan(method: method, keyed: sendKey != nil && (keyedAlways || SendKeys.serverDedups), failure: failure,
                                            attempt: attempt, elapsed: Int(Date().timeIntervalSince(started) * 1000),
                                            settling: mesh != nil && MeshNet.settling, budget: budget)
            // A read while the app is in the background (a list refresh that was under way) does not start the node
            // again and again there: the next open loads it anyway.
            if read, mesh != nil, !MeshNet.isInFront { plan.retry = false }
            ErrorLog.add("\(method) \(path): no answer (\(failure.rawValue): \(last)), try \(attempt)\(plan.retry ? ", again in \(plan.wait) ms" : ", giving up")") // i18n-ignore: log line
            if let m = mesh {
                switch plan.restart {
                case .now: MeshNet.restart(m, reason: "its proxy took no connection", force: true) // i18n-ignore: log line
                case .ifDue: MeshNet.restart(m, reason: "a request got no answer") // i18n-ignore: log line
                case .no: break
                }
            }
            guard plan.retry else { throw APIError.offline(last) }
            if plan.wait > 0 { try? await Task.sleep(nanoseconds: UInt64(plan.wait) * 1_000_000) }
        }
    }

    /// A send's background time (`perform`), so it finishes when the person leaves the app right after it.
    @MainActor private static func beginBackground(_ name: String) -> UIBackgroundTaskIdentifier {
        var id = UIBackgroundTaskIdentifier.invalid
        id = UIApplication.shared.beginBackgroundTask(withName: "Taskdesk send \(name)") {
            UIApplication.shared.endBackgroundTask(id)
            id = .invalid
        }
        return id
    }
    @MainActor private static func endBackground(_ id: UIBackgroundTaskIdentifier) {
        if id != .invalid { UIApplication.shared.endBackgroundTask(id) }
    }

    func send(_ path: String, method: String = "GET", body: [String: Any]? = nil, timeout: TimeInterval? = nil, key: String? = nil) async throws -> Data {
        try await exchange(path, method: method, body: body, timeout: timeout, key: key).data
    }

    /// `send` with the answer's headers. `ifNoneMatch`: the ETag of the copy the app has; the server then answers
    /// `304 Not Modified` without a body when nothing changed (`notModified`). `key`: the send's own Idempotency-Key
    /// (a new task's is its id), else `perform` picks one.
    func exchange(_ path: String, method: String = "GET", body: [String: Any]? = nil, timeout: TimeInterval? = nil, ifNoneMatch: String? = nil, key: String? = nil) async throws -> (data: Data, etag: String?, notModified: Bool) {
        if method != "GET", API.viewOnly, !direct, !API.decidesHere(path) { throw APIError.viewOnly }
        let (data, http) = try await perform({
            guard var r = request(path, method: method, body: body) else { return nil }
            if let timeout { r.timeoutInterval = timeout }
            if let ifNoneMatch {
                // The app keeps the copy itself: URLSession's own cache must neither answer nor hide the 304.
                r.cachePolicy = .reloadIgnoringLocalCacheData
                r.setValue(ifNoneMatch, forHTTPHeaderField: "If-None-Match")
            }
            return r
        }, key: key, keyedAlways: key != nil, timeout: timeout) { try await API.session.data(for: $0) }
        let code = http.statusCode
        let etag = http.value(forHTTPHeaderField: "ETag")
        if code == 304, ifNoneMatch != nil { return (Data(), etag, true) }
        guard (200 ..< 300).contains(code) else {
            let msg = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String ?? ""
            ErrorLog.add("\(method) \(API.logPath(path)): \(code) \(msg)")
            throw APIError.http(code, msg)
        }
        return (data, etag, false)
    }


    /// A file of a task's local browser (`/local-browser/…` or legacy `/preview/…`, server/localbrowser.ts) for the web view (PreviewScheme): through
    /// the app's own connection (the bearer token; on the Taskdesk network the node's proxy and secret). The answer as
    /// it is, any status, redirects not followed (the web view must see them to keep its relative links right).
    func localBrowserFile(_ path: String, headers: [String: String]) async throws -> (Data, HTTPURLResponse) {
        try await ready()
        guard var r = request(path) else { throw APIError.notPaired }
        r = fresh(r)
        r.timeoutInterval = 30
        for (k, v) in headers { r.setValue(v, forHTTPHeaderField: k) }
        let (data, resp) = try await API.session.data(for: r, delegate: NoRedirects.shared)
        guard let http = resp as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        return (data, http)
    }

    /// A request of a shared page (`/s/<id>/…`, server/meshshare.ts) for the preview's web view (ShareScheme): through
    /// the app's own connection like `previewFile`, with the page's method and body. Only `/s/…` paths; the phone's own
    /// cookie store stays out of it (ShareScheme keeps each share's cookies itself), redirects are not followed.
    func shareFile(_ path: String, method: String, body: Data?, headers: [String: String]) async throws -> (Data, HTTPURLResponse) {
        guard path.hasPrefix("/s/") else { throw URLError(.unsupportedURL) }
        if method != "GET", method != "HEAD", API.viewOnly, !direct { throw APIError.viewOnly }
        try await ready()
        guard var r = request(path, method: method) else { throw APIError.notPaired }
        r = fresh(r)
        r.timeoutInterval = 30
        r.httpShouldHandleCookies = false
        r.cachePolicy = .reloadIgnoringLocalCacheData
        for (k, v) in headers { r.setValue(v, forHTTPHeaderField: k) }
        r.httpBody = body
        let (data, resp) = try await API.session.data(for: r, delegate: NoRedirects.shared)
        guard let http = resp as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        return (data, http)
    }

    /// Taskdesk network: shares a port of the server for the phone (`POST /api/mesh/shares`, server/meshshare.ts);
    /// the share's id.
    func shareMeshPort(_ port: Int) async throws -> String {
        let data = try await send("/api/mesh/shares", method: "POST", body: ["port": port, "label": "Port \(port)"]) // i18n-ignore: the share's name on the server
        return try JSONDecoder().decode(MeshShareMade.self, from: data).share.id
    }

    /// The task's dev servers (GET /api/tasks/<id>/devservers, server/devservers.ts, docs/devservers.md): the Previews
    /// list's Dev servers section. Only the task's owner may run them (routes/devservers.ts).
    func devServers(_ task: String) async throws -> DevServerList {
        try JSONDecoder().decode(DevServerList.self, from: await send("/api/tasks/\(API.pathPart(task))/devservers"))
    }

    /// Start, restart or stop a dev server (POST …/devservers/<name>/start|restart|stop). Start and restart wait until
    /// its port answers, up to about 60 s on the server.
    func devServer(_ task: String, _ name: String, _ action: String) async throws -> DevServerResult {
        let data = try await send("/api/tasks/\(API.pathPart(task))/devservers/\(API.pathPart(name))/\(action)", method: "POST", body: [:], timeout: 75)
        return (try? JSONDecoder().decode(DevServerResult.self, from: data)) ?? DevServerResult(ok: true)
    }

    /// One path segment, percent-encoded (a dev server's name may hold spaces).
    static func pathPart(_ s: String) -> String {
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove(charactersIn: "/?#")
        return s.addingPercentEncoding(withAllowedCharacters: allowed) ?? s
    }

    /// A request's path for the error log (ErrorLog, bug reports): without its query.
    static func logPath(_ path: String) -> String { String(path.split(separator: "?", maxSplits: 1).first ?? Substring(path)) }

    // The to-do list (server/todos.ts): own to-dos and groups; a done card's to-do changes through the `todo` action.
    func todos() async throws -> TodosPage { try JSONDecoder().decode(TodosPage.self, from: await send("/api/todos", timeout: 6)) }
    /// The list poll's read (`etag`: the copy the Store has): nil `value` when it did not change (a 304 without a body).
    func todos(etag: String?) async throws -> (value: TodosPage?, etag: String?) { try await polled("/api/todos", TodosPage.self, etag: etag) }
    func addTodo(_ body: [String: Any]) async throws { _ = try await send("/api/todos", method: "POST", body: body) }
    func editTodo(_ id: String, _ body: [String: Any]) async throws { _ = try await send("/api/todos/\(id)", method: "POST", body: body) }
    func deleteTodo(_ id: String) async throws { _ = try await send("/api/todos/\(id)", method: "DELETE") }
    /// "Let an agent do it": a new task does the to-do and ticks it (`todo`: `["id": …]` for an own to-do or an issue,
    /// `["task": …, "index": …]` for one of a done card). `note`: the person's own text along with it.
    func todoTask(_ todo: [String: Any], note: String? = nil) async throws -> TaskItem {
        var body: [String: Any] = ["todo": todo]
        if let note, !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { body["prompt"] = note.trimmingCharacters(in: .whitespacesAndNewlines) }
        return try JSONDecoder().decode(TaskItem.self, from: await send("/api/tasks", method: "POST", body: body))
    }
    // Issues (routes/issues.ts): the list with groups, labels and people; a new issue; changes by id (or key).
    func issues() async throws -> IssueList { try JSONDecoder().decode(IssueList.self, from: await send("/api/issues", timeout: 6)) }
    func issues(etag: String?) async throws -> (value: IssueList?, etag: String?) { try await polled("/api/issues", IssueList.self, etag: etag) }
    func addIssue(_ body: [String: Any]) async throws -> Issue { try JSONDecoder().decode(Issue.self, from: await send("/api/issues", method: "POST", body: body)) }
    func editTodoGroup(_ id: String, name: String, color: String) async throws {
        _ = try await send("/api/todos/groups/\(id)", method: "POST", body: ["name": name, "color": color])
    }
    func setIssueLabel(_ tag: IssueLabel, was: String? = nil) async throws -> IssueLabel {
        var body = ["name": tag.name, "color": tag.color]
        body["was"] = was
        return try JSONDecoder().decode(IssueLabel.self, from: await send("/api/issues/labels", method: "POST", body: body))
    }
    func deleteIssueLabel(_ name: String) async throws {
        guard let part = name.addingPercentEncoding(withAllowedCharacters: .alphanumerics) else { throw URLError(.badURL) }
        _ = try await send("/api/issues/labels/\(part)", method: "DELETE")
    }
    func deleteIssue(_ id: String) async throws { _ = try await send("/api/issues/\(id)", method: "DELETE") }
    func restoreIssue(_ id: String) async throws { _ = try await send("/api/issues/restore", method: "POST", body: ["issue": ["id": id]]) }
    func editIssue(_ ref: String, _ body: [String: Any]) async throws { _ = try await send("/api/issues/\(ref.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? ref)", method: "POST", body: body) }
    func addTodoGroup(_ name: String) async throws -> TodoGroup { try JSONDecoder().decode(TodoGroup.self, from: await send("/api/todos/groups", method: "POST", body: ["name": name])) }
    func deleteTodoGroup(_ id: String) async throws { _ = try await send("/api/todos/groups/\(id)", method: "DELETE") }

    /// The list without the archive (server/tasklist.ts: slim, gzipped). `etag`: the list the app has; nil `tasks`
    /// means it did not change (a 304 without a body, the usual answer of the 4-second poll).
    func tasks(etag: String? = nil) async throws -> (tasks: [TaskItem]?, etag: String?) {
        let r = try await exchange("/api/tasks?archived=none", timeout: 10, ifNoneMatch: etag)
        if r.notModified { return (nil, r.etag ?? etag) }
        return (try Perf.interval("list decode") { try JSONDecoder().decode([TaskItem].self, from: r.data) }, r.etag)
    }
    func archiveCounts() async throws -> ArchiveCounts {
        try JSONDecoder().decode(ArchiveCounts.self, from: await send("/api/tasks/archive?counts=1&limit=1", timeout: 15))
    }
    /// One page of the archive, newest first (`before`: the last page's `next`; nil `next`: no more).
    func archive(before: String? = nil) async throws -> ArchivePage {
        var path = "/api/tasks/archive"
        if let before, let q = before.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) { path += "?before=\(q)" }
        return try JSONDecoder().decode(ArchivePage.self, from: await send(path, timeout: 15))
    }
    func events(_ id: String, folded: Bool = false) async throws -> [ChatEvent] {
        try JSONDecoder().decode([ChatEvent].self, from: await send("/api/tasks/\(id)/events\(folded ? "?folded=1" : "")"))
    }
    /// One tool step's raw JSON input for "Copy the input as JSON" (mobile.ts slimEvents omits large inputs).
    func toolInput(_ taskId: String, eventId: String) async throws -> String {
        struct Reply: Decodable { var input: String }
        let tid = taskId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? taskId
        let eid = eventId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? eventId
        return try JSONDecoder().decode(Reply.self, from: await send("/api/tasks/\(tid)/events/\(eid)/input", timeout: 8)).input
    }
    /// The chat's poll: `etag` is the chat the view has; nil `events` means it did not change (a 304 without a body, the
    /// usual answer while nothing happens), so the phone neither downloads nor decodes the whole chat every 2.5 s.
    func events(_ id: String, etag: String?, folded: Bool = false) async throws -> (events: [ChatEvent]?, etag: String?) {
        let r = try await exchange("/api/tasks/\(id)/events\(folded ? "?folded=1" : "")", ifNoneMatch: etag)
        if r.notModified { return (nil, r.etag ?? etag) }
        return (try Perf.interval("chat decode") { try JSONDecoder().decode([ChatEvent].self, from: r.data) }, r.etag)
    }
    /// The hidden events of one server-folded finished turn (loaded on demand when the user expands the fold).
    func foldEvents(_ id: String, fold: String) async throws -> [ChatEvent] {
        let q = fold.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? fold
        return try JSONDecoder().decode([ChatEvent].self, from: await send("/api/tasks/\(id)/events?fold=\(q)"))
    }
    /// The person's projects and which chat is in which (Projects.swift). Older servers answer 404: then nil.
    func projects() async throws -> ProjectsInfo? {
        do { return try JSONDecoder().decode(ProjectsInfo.self, from: await send("/api/projects", timeout: 6)) }
        catch let APIError.http(code, _) where code == 404 { return nil }
    }
    /// How the list sorts ("list" or "folders"), alone (POST /api/settings/sidebar-sort); the projects as saved.
    func setListSort(_ sort: String) async throws -> ProjectsInfo? {
        try JSONDecoder().decode(ProjectsInfo.self, from: await send("/api/settings/sidebar-sort", method: "POST", body: ["sort": sort], timeout: 15))
    }
    /// A project's chats, the archived ones too (the person's own; the same slim shape as the list).
    func projectTasks(_ id: String) async throws -> [TaskItem] {
        let q = id.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? id
        return try JSONDecoder().decode([TaskItem].self, from: await send("/api/tasks?project=\(q)", timeout: 15))
    }
    func folders() async throws -> [Folder] { try JSONDecoder().decode([Folder].self, from: await send("/api/folders")) }
    func me() async throws -> Me { try JSONDecoder().decode(Me.self, from: await send("/api/me", timeout: 6)) }
    func bots() async throws -> [BotStats] { try JSONDecoder().decode([BotStats].self, from: await send("/api/bots", timeout: 6)) }
    func bots(etag: String?) async throws -> (value: [BotStats]?, etag: String?) { try await polled("/api/bots", [BotStats].self, etag: etag) }
    func botTemplates() async throws -> [BotTemplate] {
        try JSONDecoder().decode([BotTemplate].self, from: await send("/api/bots/templates", timeout: 8))
    }
    func hireBot(id: String, want: String, template: String, bots: [BotStats], company: String, unit: String) async throws -> TaskItem {
        let companies = Array(Set(bots.compactMap { $0.bot.company?.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })).sorted()
        let units = Array(Set(bots.compactMap { $0.bot.unit?.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })).sorted()
        let body: [String: Any] = [
            "id": id, "want": want, "template": template,
            "company": company, "unit": unit,
            "companies": companies, "units": units,
        ]
        struct Brief: Decodable { let prompt: String }
        let brief = try JSONDecoder().decode(Brief.self, from: await send("/api/bots/brief", method: "POST", body: body, timeout: 10))
        return try await newTask(prompt: brief.prompt, cwd: "~", id: id, provider: "auto", model: "auto")
    }
    /// A read the app polls with the ETag of its copy (server routes/router.ts jsonCached): nil `value` when the server
    /// answered 304, so nothing is downloaded or decoded and the Store sets nothing.
    func polled<T: Decodable>(_ path: String, _ type: T.Type, etag: String?, timeout: TimeInterval = 6) async throws -> (value: T?, etag: String?) {
        let r = try await exchange(path, timeout: timeout, ifNoneMatch: etag)
        if r.notModified { return (nil, r.etag ?? etag) }
        return (try JSONDecoder().decode(T.self, from: r.data), r.etag)
    }
    func people() async throws -> [PersonItem] { try JSONDecoder().decode([PersonItem].self, from: await send("/api/people", timeout: 6)) }
    /// The Claude accounts and their usage; `refresh` checks every account now (slower).
    func accounts(refresh: Bool = false) async throws -> [AccountUsage] {
        try JSONDecoder().decode([AccountUsage].self, from: await send(refresh ? "/api/accounts?refresh=1" : "/api/accounts", timeout: refresh ? 30 : 20))
    }
    /// The models of every provider (ids and labels only): the model picker of a task (ModelPicker in TaskDetailView.swift).
    func models() async throws -> [ModelItem] {
        let list = try JSONDecoder().decode([ModelItem].self, from: await send("/api/models", timeout: 20))
        ModelNames.learn(list)
        return list
    }
    /// The favourite models of the model picker (the same list on every device) and saving the whole list.
    func favorites() async throws -> [ModelRows.Pick] {
        struct Resp: Codable { var favorites: [ModelRows.Pick] }
        return try JSONDecoder().decode(Resp.self, from: await send("/api/settings/favorites", timeout: 15)).favorites
    }
    func setFavorites(_ list: [ModelRows.Pick]) async throws {
        _ = try await send("/api/settings/favorites", method: "POST", body: ["favorites": list.map { ["provider": $0.provider, "model": $0.model] }], timeout: 15)
    }
    /// Other providers (Google Antigravity, OpenAI Codex, OpenRouter, …) and their usage limits (read only).
    func providers() async throws -> [ProviderUsage] {
        struct Resp: Codable { var providers: [ProviderUsage] }
        return try JSONDecoder().decode(Resp.self, from: await send("/api/providers", timeout: 35)).providers
    }
    /// Ready providers the person can switch a limited chat onto (web/limitOffers.ts, GET /api/providers?offersFor=...).
    func limitOffers(for provider: String?, away: Bool) async throws -> [LimitOffer] {
        struct Resp: Decodable { var offers: [LimitOffer]? }
        let cur = (provider?.isEmpty == false ? provider! : "claude")
            .addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "claude"
        let path = "/api/providers?offersFor=\(cur)&away=\(away ? "1" : "0")"
        return try JSONDecoder().decode(Resp.self, from: await send(path, timeout: 20)).offers ?? []
    }
    /// Linear issues mentioned in a task's chat, with their live status (GET /api/tasks/:id/linear).
    func linearIssues(_ id: String) async throws -> [LinearIssue] {
        struct Resp: Decodable { var issues: [LinearIssue]? }
        return try JSONDecoder().decode(Resp.self, from: await send("/api/tasks/\(id)/linear", timeout: 15)).issues ?? []
    }
    /// Settings › AI cost: the selected period, then subscription costs once the provider lookup finishes.
    func usage(days: Int, month: String? = nil, waitPlans: Bool = false) async throws -> UsageSummary {
        let period = month.map { "month=\($0)" } ?? "days=\(days)" // i18n-ignore: API query parameters
        let path = "/api/usage?\(period)&report=1" + (waitPlans ? "&waitPlans=1" : "")
        return try JSONDecoder().decode(UsageSummary.self, from: await send(path, timeout: waitPlans ? 55 : 12))
    }
    /// Settings › AI cost › By provider › Pick plan: the plan of a Claude account whose plan Anthropic does not say
    /// (nil: unknown again). The route lets only admins, or the single person outside a shared server, set it.
    func setUsagePlan(account: String, plan: String?) async throws {
        _ = try await send("/api/usage/plan", method: "POST", body: ["account": account, "plan": plan.map { $0 as Any } ?? NSNull()], timeout: 20)
    }
    /// The limit row: put this account first for new tasks (tasks that wait on a limit go on), or let Taskdesk sign a
    /// rejected login in again by itself (a "Claude account re-login" task; shared server only).
    func switchAccount(_ a: AccountUsage) async throws {
        var body: [String: Any] = ["email": a.email, "chrome": false]
        if let id = a.accountId { body["account"] = id }
        _ = try await send("/api/accounts/switch", method: "POST", body: body, timeout: 30)
    }
    /// Adding a Claude account on a shared server (accounts.ts `startAddAccount`, the web's `AddAccount` in Team.tsx):
    /// start with the account's email (or `account` to sign a known one in again), ask for the state until it has
    /// Claude's sign-in link, then send the code that page shows. Never a token in an answer. `connectors`: a full
    /// sign-in of the person's own account, so their tasks get their claude.ai connectors (server/claudelogin.ts).
    func addAccount(email: String? = nil, account: String? = nil, connectors: Bool = false) async throws -> AddAccountFlow {
        var body: [String: Any] = [:]
        if let email { body["email"] = email }
        if let account { body["account"] = account }
        if connectors { body["connectors"] = true }
        return try JSONDecoder().decode(AddAccountFlow.self, from: await send("/api/accounts/add", method: "POST", body: body, timeout: 30))
    }
    func addAccountStatus(_ id: String) async throws -> AddAccountFlow {
        try JSONDecoder().decode(AddAccountFlow.self, from: await send("/api/accounts/add/\(API.pathPart(id))", method: "POST", body: [:]))
    }
    func addAccountCode(_ id: String, code: String) async throws -> AddAccountFlow {
        try JSONDecoder().decode(AddAccountFlow.self, from: await send("/api/accounts/add/\(API.pathPart(id))/code", method: "POST", body: ["code": code], timeout: 60))
    }
    func addAccountCancel(_ id: String) async throws {
        _ = try await send("/api/accounts/add/\(API.pathPart(id))/cancel", method: "POST", body: [:])
    }
    /// A provider of a fixed kind with its default address and key name (`addsDefault` in routes/accounts.ts lets
    /// anyone add the first of a kind; everything else stays with an admin on the web).
    func addProvider(kind: String) async throws -> ProviderUsage {
        try JSONDecoder().decode(ProviderUsage.self, from: await send("/api/providers", method: "POST", body: ["kind": kind], timeout: 35))
    }
    /// The person's own key for a provider on a shared server (the token store; never sent back). Empty removes it.
    func setProviderKey(_ id: String, value: String) async throws -> ProviderUsage {
        try JSONDecoder().decode(ProviderUsage.self, from: await send("/api/providers/\(API.pathPart(id))/key", method: "POST", body: ["value": value], timeout: 35))
    }
    func reloginAccount(_ id: String) async throws {
        let q = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? id
        _ = try await send("/api/accounts/\(q)/relogin", method: "POST", body: [:], timeout: 30)
    }
    /// One attachment, saved where the agent can read it; the message then names `path`.
    // Logins: read, log in again (the provider's page; it ends on taskdesk://logins), check, replace a key.
    /// The brief of the task that connects one service of the catalog (server/routes/connectors.ts), the web's too.
    func connectPrompt(_ id: String) async throws -> String {
        struct R: Decodable { var prompt: String }
        let q = id.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? id
        return try JSONDecoder().decode(R.self, from: await send("/api/connectors/prompt?id=\(q)")).prompt
    }
    /// The person's connectors as the kit lists them.
    func kitConnectors() async throws -> [KitConnector] {
        struct R: Decodable { var connectors: [KitConnector] }
        return try JSONDecoder().decode(R.self, from: await send("/api/connectors/list", timeout: 60)).connectors
    }
    /// Search every catalog (ours, Anthropic's directory, the MCP Registry).
    func kitSearch(_ q: String) async throws -> [KitSearchHit] {
        struct R: Decodable { var results: [KitSearchHit] }
        let e = q.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? q
        return try JSONDecoder().decode(R.self, from: await send("/api/connectors/search?q=\(e)", timeout: 60)).results
    }
    /// Add a connector (a catalog name, a registry name or a URL; `name`: the name it gets). The connectors after it.
    func kitAdd(_ input: String, name: String? = nil) async throws -> [KitConnector] {
        struct R: Decodable { var connectors: [KitConnector] }
        var body: [String: Any] = ["input": input]
        if let name { body["name"] = name }
        return try JSONDecoder().decode(R.self, from: await send("/api/connectors/add", method: "POST", body: body, timeout: 180)).connectors
    }
    /// Remove a connector from the server (its level and sealed sign-in go with it).
    func kitRemove(_ name: String) async throws {
        _ = try await send("/api/connectors/remove", method: "POST", body: ["name": name], timeout: 60)
    }
    func logins() async throws -> LoginsPage { try JSONDecoder().decode(LoginsPage.self, from: await send("/api/logins", timeout: 60)) }
    func loginsBroken() async throws -> Int {
        struct S: Codable { var broken: Int }
        return try JSONDecoder().decode(S.self, from: await send("/api/logins/summary", timeout: 30)).broken
    }
    func loginAgain(_ name: String) async throws -> LoginStart { try JSONDecoder().decode(LoginStart.self, from: await send("/api/logins/login", method: "POST", body: ["name": name, "app": true], timeout: 60)) }
    /// Check a connector (`["connector": name]`) or a key (`["service": …, "name": …]`): the result and the page again.
    func checkLogin(_ target: [String: Any]) async throws -> (LoginCheck?, LoginsPage) {
        struct R: Codable { var result: LoginCheck? }
        let data = try await send("/api/logins/check", method: "POST", body: target, timeout: 130)
        return (try JSONDecoder().decode(R.self, from: data).result, try JSONDecoder().decode(LoginsPage.self, from: data))
    }
    /// A connector's level (the person only; the route refuses agents). pending: it waits for an approval on a device.
    func setConnectorLevel(_ name: String, _ level: String) async throws -> (Bool, LoginsPage) {
        struct R: Codable { var pending: Bool? }
        let data = try await send("/api/logins/level", method: "POST", body: ["name": name, "level": level], timeout: 60)
        return (try JSONDecoder().decode(R.self, from: data).pending == true, try JSONDecoder().decode(LoginsPage.self, from: data))
    }
    /// A Microsoft account's sign-in with a code: the server starts it (and moves a phone-held one first); its id.
    func loginDevice(_ name: String) async throws -> String {
        let o = try JSONSerialization.jsonObject(with: await send("/api/logins/device", method: "POST", body: ["name": name], timeout: 90)) as? [String: Any]
        guard let id = o?["terminalId"] as? String, !id.isEmpty else { throw APIError.http(500, tr("the sign-in did not finish")) }
        return id
    }
    func loginDeviceState(_ id: String) async throws -> CodeSignIn {
        let safe = id.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? id
        return try JSONDecoder().decode(CodeSignIn.self, from: await send("/api/logins/device/\(safe)"))
    }
    func replaceSecret(service: String, name: String, value: String) async throws -> (LoginCheck?, LoginsPage) {
        struct R: Codable { var result: LoginCheck? }
        let data = try await send("/api/logins/secret", method: "POST", body: ["service": service, "name": name, "value": value], timeout: 130)
        return (try JSONDecoder().decode(R.self, from: data).result, try JSONDecoder().decode(LoginsPage.self, from: data))
    }

    func upload(_ data: Data, name: String) async throws -> Upload {
        let q = name.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&=+?#"))) ?? "file"
        if API.viewOnly { throw APIError.viewOnly }
        let (data2, resp) = try await perform({
            guard var r = request("/api/upload?name=\(q)", method: "POST") else { return nil }
            r.timeoutInterval = 300
            r.setValue("application/octet-stream", forHTTPHeaderField: "content-type")
            return r
        }, key: API.newKey(), keyedAlways: true, timeout: 300) { try await API.session.upload(for: $0, from: data) }
        let code = resp.statusCode
        guard (200 ..< 300).contains(code) else {
            let msg = (try? JSONSerialization.jsonObject(with: data2) as? [String: Any])?["error"] as? String ?? ""
            ErrorLog.add("POST /api/upload: \(code) \(msg)")
            throw APIError.http(code, msg)
        }
        return try JSONDecoder().decode(Upload.self, from: data2)
    }
    // Settings › Maintenance: the version (both modes) and, on a server, its updates (routes/update.ts).
    func version() async throws -> VersionInfo { try JSONDecoder().decode(VersionInfo.self, from: await send("/api/version", timeout: 10)) }
    func serverUpdate() async throws -> ServerUpdate { try JSONDecoder().decode(ServerUpdate.self, from: await send("/api/server-update", timeout: 10)) }
    /// One track: does this app's build belong on the server's channel (routes/update.ts, server/track.ts)?
    func track() async throws -> TrackReport {
        try JSONDecoder().decode(TrackReport.self, from: await send("/api/track?platform=ios&build=\(TrackSource.build)&source=\(TrackSource.current)\(TrackSource.deviceQuery)", timeout: 10))
    }
    /// Update now (`now`), or an admin's channel or automatic updates.
    func askServerUpdate(_ body: [String: Any]) async throws -> ServerUpdate {
        try JSONDecoder().decode(ServerUpdate.self, from: await send("/api/server-update", method: "POST", body: body, timeout: 15))
    }
    /// Update settings › Versions: each device's Taskdesk version and channel (routes/update.ts, server/devices.ts).
    func devices() async throws -> [SeenDevice] {
        struct R: Decodable { var devices: [SeenDevice] }
        return try JSONDecoder().decode(R.self, from: await send("/api/devices", timeout: 10)).devices
    }
    /// Update settings › Your computers: a paired computer's own update channel, the person's pick (the computer writes it).
    func setComputerChannel(_ channel: String, mac: String) async throws -> String {
        struct R: Decodable { var channel: String }
        return try JSONDecoder().decode(R.self, from: await send("/api/mac/update-channel", method: "POST", body: ["channel": channel, "mac": mac], timeout: 20)).channel
    }
    /// Settings › Maintenance › Your computers › Update now (POST /api/mac/update): the computer updates its own install.
    /// Answers `started`, `latest` or `package` (a Linux .deb or .rpm: the system's package manager). With the Computer
    /// guard on, the server waits for its approval first (up to 90 s).
    func updateComputer(mac: String) async throws -> String {
        struct R: Decodable { var state: String }
        return try JSONDecoder().decode(R.self, from: await send("/api/mac/update", method: "POST", body: ["mac": mac], timeout: 120)).state
    }
    // Settings › Maintenance (routes/care.ts): the status, and the person's own care settings (`repair`, `reports`, `nightly`).
    func care() async throws -> CareStatus { try JSONDecoder().decode(CareStatus.self, from: await send("/api/care", timeout: 15)) }
    func setCare(_ body: [String: Any]) async throws -> CareStatus {
        try JSONDecoder().decode(CareStatus.self, from: await send("/api/care/settings", method: "POST", body: body, timeout: 15))
    }
    // The Mac channel (server mode): the paired Mac and "Run on my Mac without asking".
    func mac() async throws -> MacPage { try JSONDecoder().decode(MacPage.self, from: await send("/api/mac", timeout: 15)) }
    func setMacAuto(on: Bool) async throws -> MacAuto {
        try JSONDecoder().decode(MacAuto.self, from: await send("/api/mac/auto", method: "POST", body: ["on": on], timeout: 15))
    }
    /// Allow (pairs it, also a refused one) or refuse a computer that asks to be paired.
    /// (The answer is the Mac status without `side`, so the page reloads with `mac()` after it.)
    func macPairing(allow: Bool, mac: String) async throws {
        _ = try await send("/api/mac/pairing", method: "POST", body: ["allow": allow, "mac": mac], timeout: 15)
    }
    /// A refused computer may ask again.
    func macForgetRefused(mac: String) async throws {
        _ = try await send("/api/mac/refused/forget", method: "POST", body: ["mac": mac], timeout: 15)
    }
    /// Several computers: the default one (run_on_mac without a name, "my-mac").
    func macPrimary(mac: String) async throws {
        _ = try await send("/api/mac/primary", method: "POST", body: ["mac": mac], timeout: 15)
    }
    /// Forget a paired computer (it asks again next time it connects).
    func macUnpair(mac: String) async throws {
        _ = try await send("/api/mac/unpair", method: "POST", body: ["mac": mac], timeout: 15)
    }
    /// Asks the computer to turn Approve commands first on or off: the computer decides with its own Touch ID (up to two
    /// minutes). The phone's own signed way to turn it off is /api/vault/mac/unpair (MacView.unpairMac).
    func macGuard(on: Bool) async throws {
        _ = try await send("/api/mac/guard", method: "POST", body: ["on": on], timeout: 140)
    }
    /// Asks the computer to forget its paired phone (Touch ID there).
    func macGuardForget() async throws {
        _ = try await send("/api/mac/guard/forget", method: "POST", body: [:], timeout: 140)
    }
    /// "I'm closing my computer" (server/closing.ts): every task there moves to the server; the answer says how many.
    func macClosing() async throws -> MacClosing {
        try JSONDecoder().decode(MacClosing.self, from: await send("/api/mac/closing", method: "POST", body: [:], timeout: 15))
    }
    /// "Working as its own chip", the person's own setting on the server (settings.ts).
    func setWorkingChip(on: Bool) async throws -> Bool {
        let r = try JSONDecoder().decode(MacAuto.self, from: await send("/api/settings/working-chip", method: "POST", body: ["on": on], timeout: 15))
        return r.on
    }
    /// "Steps in the chat", the person's own setting on the server (settings.ts); nil: back to the default. Answers the
    /// mode in effect.
    func setChatSteps(_ mode: String?) async throws -> String {
        struct R: Decodable { var effective: String }
        let v: Any = mode.map { $0 as Any } ?? NSNull()
        let r = try JSONDecoder().decode(R.self, from: await send("/api/settings/chat-steps", method: "POST", body: ["mode": v], timeout: 15))
        return r.effective
    }
    /// Voice input (the mic here, ⌃⌥R and hold fn on the Mac), the person's own setting on the server (settings.ts).
    func setVoice(on: Bool) async throws -> Bool {
        let r = try JSONDecoder().decode(MacAuto.self, from: await send("/api/settings/voice", method: "POST", body: ["on": on], timeout: 15))
        return r.on
    }
    /// "Agents may use the clipboard", the person's own setting on the server (POST /api/settings/clipboard, the web's
    /// route; agents get 403 there). Answers the setting as saved.
    func setClipboard(on: Bool) async throws -> Bool {
        struct Saved: Decodable { var clipboard: Bool }
        return try JSONDecoder().decode(Saved.self, from: await send("/api/settings/clipboard", method: "POST", body: ["on": on], timeout: 15)).clipboard
    }
    /// The UI language, the person's own setting on the server (settings.ts), the same one the web uses.
    func setLanguage(_ lang: String) async throws {
        _ = try await send("/api/settings/language", method: "POST", body: ["language": lang], timeout: 15)
    }
    /// Task names in the app's language, the person's own setting on the server (settings.ts `namesInAppLanguage`, the
    /// same one the web's Settings › Sessions › New tasks switches). Needs the server's phone route; Me.namesInAppLanguage says it is there.
    func setNamesInAppLanguage(on: Bool) async throws -> Bool {
        let r = try JSONDecoder().decode(MacAuto.self, from: await send("/api/settings/names-in-app-language", method: "POST", body: ["on": on], timeout: 15))
        return r.on
    }

    /// Settings › Sessions: the person's own switches and default folder (settings.ts, GET/POST /api/settings/personal).
    func personalSettings() async throws -> PersonalSettings {
        try JSONDecoder().decode(PersonalSettings.self, from: await send("/api/settings/personal", timeout: 15))
    }
    /// Saves one of them (`key`: smartOrder, bots, onlyMine, sameTask, quietFyi, fullContext, captchaOnComputer with a Bool;
    /// defaultFolder with a path or NSNull; routeMode and useMac with a String; macTasks with an Int or NSNull; fallback with
    /// `["by": …]` or `["order": […]]`) and answers all of them as the server has them.
    func setPersonal(_ key: String, _ value: Any) async throws -> PersonalSettings {
        try JSONDecoder().decode(PersonalSettings.self, from: await send("/api/settings/personal", method: "POST", body: [key: value], timeout: 15))
    }

    /// Settings › Voice: the person's languages, dictionary and snippets (speech/prefs.ts, GET /api/speech/prefs).
    func dictationPrefs() async throws -> DictationPrefs {
        try JSONDecoder().decode(DictationPrefs.self, from: await send("/api/speech/prefs", timeout: 15))
    }
    /// Saves some of them (`languages`, `language`, `words`, `snippets`) and answers all of them.
    func saveDictationPrefs(_ patch: [String: Any]) async throws -> DictationPrefs.Prefs {
        struct Saved: Decodable { var prefs: DictationPrefs.Prefs }
        return try JSONDecoder().decode(Saved.self, from: await send("/api/speech/prefs", method: "POST", body: patch, timeout: 15)).prefs
    }
    /// Settings › Voice as the web shows it (GET /api/speech): engines, models, cloud services, clean-up models.
    func speechStatus() async throws -> SpeechStatus {
        try JSONDecoder().decode(SpeechStatus.self, from: await send("/api/speech", timeout: 20))
    }
    /// Speech goes to this local model; the server downloads it when it is not there yet (an admin's pick on a shared server).
    func useSpeechModel(_ id: String) async throws {
        let enc = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? id
        _ = try await send("/api/speech/models/\(enc)/use", method: "POST", body: [:], timeout: 20)
    }
    /// The person's own key for a cloud speech service: the server tries it with one second of quiet audio and keeps it
    /// only when the service takes it (422 with the reason otherwise); an empty value removes it. The key goes only into
    /// this call: the app never keeps, shows or logs it. Answers whether a key is saved now.
    func setSpeechKey(provider: String, value: String, url: String?) async throws -> Bool {
        var body: [String: Any] = ["provider": provider, "value": value]
        if let url, !url.isEmpty { body["url"] = url }
        struct Saved: Decodable { var hasKey: Bool }
        return try JSONDecoder().decode(Saved.self, from: await send("/api/speech/key", method: "POST", body: body, timeout: 40)).hasKey
    }
    /// A test recording (16 kHz mono WAV) through the person's speech engine and clean-up, with the timings.
    func speechTest(wav: Data) async throws -> SpeechTestResult {
        if API.viewOnly { throw APIError.viewOnly }
        let (data, resp) = try await perform({
            guard var r = request("/api/speech/test", method: "POST") else { return nil }
            r.setValue("audio/wav", forHTTPHeaderField: "content-type")
            r.timeoutInterval = 90
            return r
        }, key: API.newKey(), keyedAlways: true, timeout: 90) { try await API.session.upload(for: $0, from: wav) }
        guard (200 ..< 300).contains(resp.statusCode) else {
            throw APIError.http(resp.statusCode, (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String ?? "")
        }
        return try JSONDecoder().decode(SpeechTestResult.self, from: data)
    }

    /// Settings › Profile › Profile picture (shared server only): what is set.
    func profilePicture() async throws -> ProfilePictureState {
        try JSONDecoder().decode(ProfilePictureState.self, from: await send("/api/profile-picture", timeout: 15))
    }
    /// Uploads the person's own picture (a JPEG, a few hundred KB at most) or goes back to the sign-in account's (`sso`).
    func setProfilePicture(jpeg: Data? = nil, sso: Bool = false) async throws -> ProfilePictureState {
        let body: [String: Any] = sso ? ["mode": "sso"] : ["data": (jpeg ?? Data()).base64EncodedString()]
        return try JSONDecoder().decode(ProfilePictureState.self, from: await send("/api/profile-picture", method: "POST", body: body, timeout: 30))
    }

    /// Settings › Profile › Your name: the saved name back (the server cleans it).
    func setName(_ name: String) async throws -> String {
        struct R: Decodable { var name: String }
        return try JSONDecoder().decode(R.self, from: await send("/api/settings/name", method: "POST", body: ["name": name], timeout: 15)).name
    }

    func setTimeZone(_ timeZone: String) async throws {
        _ = try await send("/api/settings/time-zone", method: "POST", body: ["timeZone": timeZone], timeout: 6)
    }
    func places(fresh: Bool = false) async throws -> [PlaceItem] { try JSONDecoder().decode([PlaceItem].self, from: await send(fresh ? "/api/places?fresh=1" : "/api/places", timeout: 20)) }
    /// Add an SSH place (an admin; the server checks it at once and answers with its status).
    func addPlace(name: String, ssh: String) async throws -> PlaceItem {
        try JSONDecoder().decode(PlaceItem.self, from: await send("/api/places", method: "POST", body: ["name": name, "ssh": ssh], timeout: 30))
    }
    func removePlace(_ id: String) async throws { _ = try await send("/api/places/\(id)/remove", method: "POST", body: [:], timeout: 15) }
    func defaultPlace(_ id: String) async throws { _ = try await send("/api/places/default", method: "POST", body: ["place": id], timeout: 15) }

    // The Taskdesk network (server/routes/mesh.ts): the person's devices, a one-time code for a new one, removing one.
    /// `selfIP`: this phone's own address on the Taskdesk network (MeshNet's endpoint): the server marks that device
    /// `self` (its requests come through a local forward, so the server cannot see the phone's address itself).
    func mesh(selfIP: String? = nil) async throws -> MeshPage {
        let ip = (selfIP ?? "").addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: ".:"))) ?? ""
        return try JSONDecoder().decode(MeshPage.self, from: await send(ip.isEmpty ? "/api/mesh" : "/api/mesh?self=\(ip)", timeout: 15))
    }
    /// `kind`: "desktop" (a code to paste into the desktop app) or "phone" (a QR code another phone app scans).
    func meshJoin(_ kind: String) async throws -> MeshJoin { try JSONDecoder().decode(MeshJoin.self, from: await send("/api/mesh/join", method: "POST", body: ["kind": kind], timeout: 20)) }
    /// Settings › Environments › Load: `machine` "computer" for the paired computer's history.
    func loadHistory(days: Int, computer: Bool) async throws -> LoadHistory {
        try JSONDecoder().decode(LoadHistory.self, from: await send("/api/system/history?days=\(days)\(computer ? "&machine=computer" : "")", timeout: 20))
    }
    func meshRemove(_ id: String) async throws { _ = try await send("/api/mesh/devices/\(id)", method: "DELETE", timeout: 20) }
    /// Settings › Environments › Shared links: the share links the person sees (GET /api/mesh/shares, server/meshshare.ts).
    func meshShares() async throws -> [MeshShareItem] {
        struct R: Decodable { var shares: [MeshShareItem] }
        return try JSONDecoder().decode(R.self, from: await send("/api/mesh/shares", timeout: 15)).shares
    }
    /// Stops sharing a port (owner or admin; DELETE /api/mesh/shares/<id>).
    func stopMeshShare(_ id: String) async throws { _ = try await send("/api/mesh/shares/\(id)", method: "DELETE", timeout: 20) }

    /// `note`: "option + note", the person's own text along with a picked option (server asks.ts withNote).
    /// `voice`: the id of a recording from `voice(wav:)`; `text` is then only the typed part (may be empty).
    /// `voiceText`: the recording is dictated text sent before it was ready (a plain message, no audio).
    func reply(_ id: String, text: String, mode: String = "continue", askId: String? = nil, note: String? = nil, voice: String? = nil, voiceText: Bool = false) async throws {
        var body: [String: Any] = ["text": text, "mode": mode]
        if let askId { body["askId"] = askId }
        if let note, !note.isEmpty { body["note"] = note }
        if let voice { body["voice"] = voice }
        if voice != nil, voiceText { body["voiceText"] = true }
        _ = try await send("/api/tasks/\(id)/reply", method: "POST", body: body)
    }

    func action(_ id: String, _ name: String, body: [String: Any] = [:]) async throws {
        _ = try await send("/api/tasks/\(id)/\(name)", method: "POST", body: body)
    }

    /// `voice`: a recording as the task (`prompt` may be empty then; the title says "Voice message" until the transcript is in).
    /// `id`: picked by the app; it is also the send's Idempotency-Key (`newTaskKey`), so the same new task sent again (a
    /// try whose answer was lost, Open New task after "Not started", the voice outbox) never starts a second task.
    /// `provider`/`model`: the model picked on New task (none: the default model; "auto": Automatic); `traits` its
    /// options (reasoning, speed, …), not for an incognito task.
    func newTask(prompt: String, cwd: String, place: String? = nil, id: String? = nil, incognito: Bool = false, voice: String? = nil, voiceText: Bool = false,
                 provider: String? = nil, model: String? = nil, traits: ModelOptions.Traits? = nil, projectId: String? = nil, repeatCron: String? = nil) async throws -> TaskItem {
        var body: [String: Any] = ["prompt": prompt, "cwd": cwd]
        // In a project: the project's folder replaces Automatic (server routes/tasks.ts); an incognito task has none.
        if let projectId, !incognito { body["projectId"] = projectId }
        if let provider, !provider.isEmpty { body["provider"] = provider }
        if let model, !model.isEmpty { body["model"] = model }
        if let traits, !traits.isEmpty, !incognito { body["traits"] = traits.mapValues { v -> Any in v.string ?? v.isOn } }
        if let voice { body["voice"] = voice }
        if voice != nil, voiceText { body["voiceText"] = true }
        if incognito { body["incognito"] = true }
        if let place, !incognito { body["place"] = place }
        if let repeatCron, !repeatCron.isEmpty, !incognito {
            let schedule: [String: Any] = ["repeat": ["cron": repeatCron], "tz": TimeZone.current.identifier]
            for (k, v) in schedule { body[k] = v }
        }
        if let id { body["id"] = id }
        return try JSONDecoder().decode(TaskItem.self, from: await send("/api/tasks", method: "POST", body: body, key: id.map(API.newTaskKey)))
    }

    func subfolders(_ dir: String) async throws -> [String] {
        struct Response: Decodable { let folders: [String] }
        let query = dir.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        return try JSONDecoder().decode(Response.self, from: await send("/api/folders/sub?dir=\(query)")).folders
    }

    /// A new task's Idempotency-Key: from its id, the same on every try and after the app started again.
    static func newTaskKey(_ id: String) -> String { "new-task:\(id)" }
    /// A fresh Idempotency-Key for one send.
    static func newKey() -> String { "ios-" + UUID().uuidString.lowercased() }

    /// Fetches a single task (e.g. an archived chat opened from a to-do).
    func task(_ id: String) async throws -> TaskItem {
        try JSONDecoder().decode(TaskItem.self, from: await send("/api/tasks/\(API.pathPart(id))", timeout: 8))
    }

    /// Whether a new task the app sent has started after all (its answer was lost): the server knows its id.
    /// nil: that cannot be told now either.
    func taskExists(_ id: String) async -> Bool? {
        do {
            _ = try await send("/api/tasks/\(API.pathPart(id))", timeout: 8)
            return true
        } catch let APIError.http(code, _) where code == 404 {
            return false
        } catch {
            return nil
        }
    }

    /// The person's speech languages (Settings › Voice, GET /api/dictate), for Apple's speech to text on this phone.
    /// Nil when Taskdesk cannot be reached (then the last known list counts).
    func dictateLanguages() async -> [String]? {
        guard let data = try? await send("/api/dictate", timeout: 4),
              let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let list = o["languages"] as? [String] else { return nil }
        return list
    }

    /// Speech to text in Taskdesk (whisper.cpp). Empty when nothing was said.
    func dictate(wav: Data) async throws -> String {
        let (data, resp) = try await perform({
            guard var r = request("/api/dictate?lang=auto", method: "POST") else { return nil }
            r.setValue("audio/wav", forHTTPHeaderField: "content-type")
            r.timeoutInterval = 60
            return r
        }, key: API.newKey(), keyedAlways: true, timeout: 60) { try await API.session.upload(for: $0, from: wav) }
        let body = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
        let code = resp.statusCode
        guard (200 ..< 300).contains(code) else {
            let msg = body["error"] as? String ?? ""
            throw APIError.http(code, msg == "dictation-not-installed" ? (Host.isServer ? tr("Dictation is not set up on the server (SETUP.md §5).") : tr("Dictation is not set up in Taskdesk (SETUP.md §5).")) : msg)
        }
        return (body["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// A voice message's recording (16 kHz mono WAV): saved in Taskdesk, which starts transcribing it at once. The id
    /// then goes with a reply or a new task; the phone never waits for the text. `key`: the recording's own
    /// Idempotency-Key (VoiceOutbox keeps one per recording), so a recording sent again is saved once.
    /// `before`: dictation into a box: the box's text before the new text, for the clean-up.
    func voice(wav: Data, key: String? = nil, before: String = "") async throws -> VoiceUpload {
        if API.viewOnly { throw APIError.viewOnly }
        var q = URLComponents()
        q.path = "/api/voice"
        q.queryItems = [URLQueryItem(name: "lang", value: "auto")] + (before.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? [] : [URLQueryItem(name: "before", value: String(before.suffix(1500)))])
        let path = q.string ?? "/api/voice?lang=auto"
        let (data, resp) = try await perform({
            guard var r = request(path, method: "POST") else { return nil }
            r.setValue("audio/wav", forHTTPHeaderField: "content-type")
            r.timeoutInterval = 120
            return r
        }, key: key ?? API.newKey(), keyedAlways: true, timeout: 120) { try await API.session.upload(for: $0, from: wav) }
        let code = resp.statusCode
        guard (200 ..< 300).contains(code) else {
            let msg = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String ?? ""
            throw APIError.http(code, msg)
        }
        return try JSONDecoder().decode(VoiceUpload.self, from: data)
    }

    /// A recording's text for the reply box (dictation, DictationJobs): Taskdesk waits up to 50 s for it, then says
    /// "pending" and the app asks again. state: pending, done, empty or failed.
    func voiceText(_ id: String) async throws -> (state: String, text: String, error: String?) {
        let data = try await send("/api/voice/\(API.pathPart(id))/text", timeout: 70)
        let o = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
        return (o["state"] as? String ?? "failed", (o["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines), o["error"] as? String)
    }

    /// The AI clean-up in Taskdesk (filler words, self-corrections, punctuation). `finish`: the text was made on this
    /// device (Apple's speech to text), so Taskdesk first gives it the person's dictionary and filler words.
    func cleanup(_ text: String, finish: Bool = false, before: String = "") async throws -> String {
        var body: [String: Any] = finish ? ["text": text, "finish": true] : ["text": text]
        if !before.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { body["before"] = String(before.suffix(1500)) }
        let data = try await perform({
            guard var r = request("/api/dictate/cleanup", method: "POST", body: body) else { return nil }
            r.timeoutInterval = 10
            return r
        }, key: API.newKey(), keyedAlways: true, timeout: 10) { try await API.session.data(for: $0) }.0
        return ((try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["text"] as? String ?? text).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func mediaRequest(_ path: String) -> URLRequest? {
        var c = URLComponents()
        c.path = "/media"
        c.queryItems = [URLQueryItem(name: "path", value: path)]
        return c.string.flatMap { request($0) }
    }

    /// A voice message's recording, to play it in the chat (server voice.ts, `/media?voice=<id>`).
    func voiceAudio(_ id: String) async throws -> Data {
        var c = URLComponents()
        c.path = "/media"
        c.queryItems = [URLQueryItem(name: "voice", value: id)]
        let (data, res) = try await perform({ c.string.flatMap { request($0) } }) { try await API.session.data(for: $0) }
        guard res.statusCode == 200 else { throw URLError(.fileDoesNotExist) }
        return data
    }

    /// A picture or file (`mediaRequest`), through the same connection rules as every request.
    func data(_ r: URLRequest) async throws -> Data {
        try await perform({ r }) { try await API.session.data(for: $0) }.0
    }
}

/// Hands a redirect back as the answer instead of following it (API.previewFile).
final class NoRedirects: NSObject, URLSessionTaskDelegate {
    static let shared = NoRedirects()
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

/// One field of a card's form (ask_user `fields`; kind "long" several lines, "code" a code from a device).
struct CardFieldItem: Codable, Hashable {
    var label: String
    var placeholder: String?
    var value: String?
    var kind: String?
}
