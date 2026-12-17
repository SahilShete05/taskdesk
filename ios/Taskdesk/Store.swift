import Foundation
import SwiftUI
import UserNotifications

@MainActor
final class Store: ObservableObject {
    @Published var pairing: Pairing? = Pairing.load()
    /// The saved servers (Servers.swift), in the order they were added; `pairing` is the current one's. Set only when
    /// the list changes (pair, switch, remove, a new name), never by a poll.
    @Published private(set) var servers: [SavedServer] = Servers.all
    /// The Mac's list with the local changes on top (instant UI, Optimistic.swift).
    @Published private(set) var tasks: [TaskItem] = [] { didSet { lists = nil } }
    private var server: [TaskItem] = []
    /// The ETag of the list the app has (server/tasklist.ts): the 4-second poll sends it and mostly gets a 304.
    private var listEtag: String?
    /// The same for the to-dos, issues and Bots the poll reads with the list (routes/router.ts jsonCached): an unchanged
    /// one is a 304, nothing is decoded or set. `issuesEtag` is set by `loadIssues` too (Issues.swift).
    private var todosEtag: String?
    var issuesEtag: String?
    private var botsEtag: String?
    /// When the saved list was last marked current (`ListCache.touch`, at most every 30 s on a 304).
    private var touchedAt: Date?
    /// The badge and the delivered notifications follow the list: set again only when the list changed, or once
    /// after the app came to the front (a push may have changed them in the background).
    private var badgeDue = true
    /// The archive comes in pages as the person scrolls (GET /api/tasks/archive); the list leaves it out.
    @Published private(set) var archiveMore = true
    private var archiveCursor: String?
    private var archiveStarted = false
    private var archiveLoading = false
    private struct Local { var patch: TaskPatch; var at: Date; var seq: Int }
    private var local: [String: Local] = [:]
    /// Tasks this phone just started whose POST /api/tasks is still in flight: kept across list polls so a refresh
    /// never wipes them before the server has them (Android Store.kt `starting`, web `useOptimisticTasks`).
    private var starting: [String: TaskItem] = [:]
    /// When this phone started each new task, so a 404 right after creation still counts as "not there yet" (#1106).
    private var startedAt: [String: Date] = [:]
    nonisolated static let startingGrace: TimeInterval = 120
    /// Set when a starting task failed to create and was dropped, so an open chat closes instead of showing "No such chat".
    @Published private(set) var droppedTaskId: String?
    private var seq = 0
    private static let keep: TimeInterval = 15
    @Published var error: String?
    /// The server could not be reached on the last try: the app is view-only (the cached list and chats show,
    /// nothing can be sent or changed) until a list comes in again. Same rule on the Mac (web App.tsx `connected`).
    @Published private(set) var offline = false {
        didSet { API.viewOnly = offline }
    }
    /// Where agents can run (from the Mac); loaded when needed.
    @Published var places: [PlaceItem] = []
    @Published var loaded = false
    /// The list is ready to show: a list came in since the pairing and the app knows who it acts as (`me`). Until
    /// then the list shows shadow rows: without `me` the Mine filter cannot work, and the list showed everyone's tasks
    /// for a moment before it switched to mine.
    @Published var fetched = false
    /// A list (from the server or the saved one) came in since the pairing; `fetched` waits for `me` too.
    private var listIn = false
    private func markFetched() { if listIn && me != nil && !fetched { fetched = true } }
    /// True from opening the app until the list from the Mac is in: the list on screen may be old.
    @Published var updating = false
    /// When the last list came in from the server (nil before the first): while no new one comes in, the list
    /// says how old it is (`staleSince`), so an old copy never looks current. Not @Published: it changes on every
    /// 4-second poll, and each publish redraws every open screen (a chat with all its messages) for nothing. What
    /// the views show from it changes only with `updating` or `offline`, which publish.
    private(set) var listAt: Date?

    /// The time of the list on screen when it is old: no new list since the app opened (or the server is away) and the
    /// one shown is older than `staleAfter`. nil: the list is current, or there is none yet.
    nonisolated static func staleSince(listAt: Date?, waiting: Bool, now: Date = Date()) -> Date? {
        guard waiting, let at = listAt, now.timeIntervalSince(at) > staleAfter else { return nil }
        return at
    }
    nonisolated static let staleAfter: TimeInterval = 60
    func staleSince(now: Date = Date()) -> Date? {
        #if DEBUG
        // Screenshots (scripts/ios-shots.sh): the note for a list from 8 hours ago.
        if UserDefaults.standard.string(forKey: "demoStaleList") != nil { return now.addingTimeInterval(-8 * 3600) }
        #endif
        return Store.staleSince(listAt: listAt, waiting: updating || offline, now: now)
    }

    /// Keep a saved list visible during refresh, with its age (StaleNote). Wait for the list and the
    /// identity that filters Mine, even if the cached list arrives before the current person is known.
    var shadowing: Bool {
        #if DEBUG
        if UserDefaults.standard.string(forKey: "demoShadow") != nil { return true }
        if UserDefaults.standard.string(forKey: "demoStaleList") != nil { return false }
        #endif
        return Store.shadowing(updating: updating, fetched: fetched, offline: offline)
    }
    nonisolated static func shadowing(updating: Bool, fetched: Bool, offline: Bool) -> Bool {
        updating && !fetched && !offline
    }

    /// The Store the app shows (a push or a background refresh in AppDelegate loads the list into it).
    static weak var live: Store?

    init() {
        Store.live = self
        loadSaved()
    }

    /// The list as last loaded (ListCache), so the app opens on it, also after iOS ended it in the background. Read
    /// and decoded off the main thread (a long list took a noticeable moment before the first frame); until it is in,
    /// the list shows its shadow rows (`fetched` is false), as before the first load.
    private func loadSaved() {
        guard let p = pairing, !p.isDemo else { return }
        let key = p.label
        Task.detached(priority: .userInitiated) { [weak self] in
            let saved = ListCache.load(for: key)
            await self?.takeSaved(saved, key: key)
        }
    }

    /// The saved list, unless a list from the server came in first (it is newer) or the pairing changed meanwhile.
    private func takeSaved(_ saved: ListCache.Saved?, key: String) {
        guard let saved, pairing?.label == key, !fetched, listEtag == nil else { return }
        server = saved.tasks
        if listAt == nil { listAt = saved.at }
        // Who the app acted as when it saved the list: the list opens on Mine at once, not on everyone's tasks.
        if me == nil, let m = saved.me { me = m; Host.isServer = m.multiplayer; Host.person = m.multiplayer ? m.person : nil }
        listIn = true
        markFetched()
        publish()
    }

    /// Who the phone acts as (from /api/me); nil until known.
    @Published var me: Me? { didSet { lists = nil } }
    /// The person's Bots with their stats (only while Bots are on for them, `caps.bots`).
    @Published var bots: [BotStats] = []
    func bot(_ id: String) -> BotStats? { bots.first { $0.id == id } }
    /// Multiplayer: everyone on the server by id (names and colors for owners and authors).
    @Published var people: [String: PersonItem] = [:] { didSet { lists = nil } }
    /// Multiplayer: the list shows only mine or everyone's tasks. Every app start opens on mine.
    /// Mine or Everyone; the same filter as web/team.ts `filterTasks`.
    enum Who: String, CaseIterable { case mine = "Mine", all = "Everyone" }
    @Published var who: Who = .mine { didSet { lists = nil } }
    var onlyMine: Bool { who != .all }
    /// The person's own settings (GET /api/settings/personal), read with /api/me; nil until known (or on an older
    /// server). The phone applies them as the web does (ListSettings): "Only my tasks" keeps the list on Mine and hides
    /// the Mine / Everyone switch, Developer shows folders, places and Compact.
    @Published var personal: PersonalSettings? {
        didSet {
            lists = nil
            let w = ListSettings.who(pick: who, onlyMine: personal?.onlyMine == true)
            if w != who { who = w }
        }
    }
    /// The Mine / Everyone switch shows (a shared server, "Only my tasks" off).
    var showsWho: Bool { ListSettings.showsWho(multiplayer: multiplayer, onlyMine: personal?.onlyMine == true) }
    /// Optional features › Developer is on for the person.
    var developer: Bool { ListSettings.developer(personal) }
    var inboxOn: Bool { personal?.features?["inbox"] ?? (personal?.inboxUsed == true) }
    /// The refusal of an action (e.g. "Only Alice can archive this task."), shown once as an alert.
    @Published var notice: String?
    /// The to-do list's own to-dos and groups (server/todos.ts), loaded with the task list.
    @Published var ownTodos: [OwnTodo] = [] { didSet { lists = nil } }
    @Published var todoGroups: [TodoGroup] = []
    /// The issue tracker (server/issues.ts), loaded with the task list; nil while the server has none (an older
    /// server answers 404 or the phone listener refuses): then the Issues tab hides.
    @Published var issueList: IssueList?
    /// The person's projects (Projects.swift, GET /api/projects), loaded with the to-dos at most every 20 s; nil while
    /// the server has none (an older server answers 404): then the list shows no projects, as before.
    @Published var projects: ProjectsInfo?
    private var projectsAt: Date?
    /// A background call that failed after the screen already showed it (a new task that did not start).
    @Published var failure: String?
    /// Dictated text that came while New task was closed: the New task sheet opens with it.
    var newTaskDraft: String?
    /// New tasks that did not start (NewTaskDrafts.swift): the next empty New task opens with the first of them.
    @Published var waitingDrafts: [WaitingDraft] = []
    /// What another app shared (the share sheet, ShareInbox.swift): "Share to…" (SharePicker.swift) opens with it, and
    /// New task or the picked task's chat takes its text and files.
    @Published var shared: SharedDraft?
    struct SharedDraft: Equatable { var text: String; var files: [URL] }
    /// A share the person sent into one of their tasks: that task's chat puts it into its reply box (TaskDetailView).
    @Published var sharedInto: SharedInto?
    struct SharedInto: Equatable { var task: String; var draft: SharedDraft }

    /// A share the person did not use (Cancel in "Share to…"): its copied files go.
    func dropShared() {
        for f in shared?.files ?? [] { try? FileManager.default.removeItem(at: f) }
        shared = nil
    }

    /// Takes a share the share extension left (taskdesk://share?id=…, or any waiting one when the app comes to the front).
    func takeShared(id: String? = nil) {
        let into = FileManager.default.temporaryDirectory.appendingPathComponent("shared", isDirectory: true)
        guard let s = ShareInbox.take(id: id, into: into) else { return }
        shared = SharedDraft(text: s.text, files: s.files)
    }
    /// Multiplayer: how many of my logins or keys need me (the badge on Settings).
    @Published var brokenLogins = 0
    /// Server mode: there is a server browser for me (its live view in the task list).
    @Published var serverBrowser = false
    /// The globe shows: the server said it has a browser for me, or this is a shared server (its status check may have timed out).
    var hasBrowser: Bool { serverBrowser || multiplayer }
    /// A short note after an action that left the task ("Archived", "Reminder set · back tomorrow 9:00").
    /// `undo`: what Undo runs (nil: no Undo); `reopen`: the task Undo opens again.
    struct Flash: Identifiable, Equatable {
        let id = UUID()
        let text: String
        var undo: (() -> Void)?
        var reopen: String?
        /// The task "Next" opens: the one in Needs you that waits longest (the chat stayed open after the decision).
        var next: String?
        var icon = "bell.fill"
        static func == (a: Flash, b: Flash) -> Bool { a.id == b.id }
    }
    @Published var flash: Flash?
    /// `undoTask`: a reminder's Undo (takes the reminder back and opens that task again).
    func show(_ text: String, undoTask: String? = nil, icon: String = "bell.fill") {
        let id = undoTask
        show(text, undo: id.map { i in { [weak self] in Task { await self?.run(i, "unremind") } } }, reopen: id, icon: icon)
    }
    func show(_ text: String, undo: (() -> Void)?, reopen: String?, next: String? = nil, icon: String = "checkmark") {
        let f = Flash(text: text, undo: undo, reopen: reopen, next: next, icon: icon)
        flash = f
        Task { try? await Task.sleep(for: .seconds(6)); if flash?.id == f.id { flash = nil } }
    }

    private var timer: Timer?
    private var network: NSObjectProtocol?
    /// The push stream (LiveStream.swift): while it is connected the server says when the list changed, and the 4-second
    /// poll loads only every `listFallback` seconds.
    private let stream = LiveStream()
    /// The push stream is connected: the polls of the list and the open chat run only as a fallback.
    var streaming: Bool { stream.connected }
    /// The open chat: the push stream brings its agent's text as it writes it (LiveStream `watch`).
    func watchChat(_ taskId: String) { stream.watch(taskId, api: api) }
    nonisolated static let listFallback: TimeInterval = 30
    /// When the last whole load (the list with the to-dos, issues and Bots) came in: the stream's `tasks` loads only the
    /// list, so while it is connected the poll loads the whole every `listFallback` seconds.
    private var fullAt: Date?
    private var reportedTimeZone: (pairing: Pairing, id: String)?
    private var reportingTimeZone = false

    var api: API? { pairing.map { API(pairing: $0) } }

    /// The foreground list poll reports once per connection and zone, and tries again if a send fails.
    private func reportTimeZone(_ api: API) {
        let p = api.pairing
        guard timer != nil, pairing == p, !p.isDemo, !reportingTimeZone else { return }
        let id = TimeZone.autoupdatingCurrent.identifier
        if reportedTimeZone?.pairing == p && reportedTimeZone?.id == id { return }
        reportedTimeZone = (p, id)
        reportingTimeZone = true
        Task {
            defer { reportingTimeZone = false }
            do { try await api.setTimeZone(id) }
            catch APIError.http(404, _) { /* Older servers do not have the route. */ }
            catch { if reportedTimeZone?.pairing == p && reportedTimeZone?.id == id { reportedTimeZone = nil } }
        }
    }

    func loadPlaces() async {
        guard let api, let p = try? await api.places() else { return }
        places = p
    }

    /// The name of a task's place (the default place without one).
    func placeName(_ id: String?) -> String { places.first { $0.id == (id ?? "mac") }?.name ?? (id == nil || id == "mac" ? tr("Default") : id!) }

    /// A new server (the pairing screen, a scanned code, a `taskdesk://pair` or `join` link): added to the saved
    /// servers (or updated in its place) and made the current one. The server the app was on stays saved.
    func pair(_ p: Pairing) {
        let old = pairing
        p.save()
        servers = Servers.all
        move(from: old, to: p)
    }

    /// Switches to a saved server (Settings › Environments › Connection › Your servers, the switcher in the task list, a tap on another server's
    /// notification). Every saved server keeps sending notifications; the new one is told again (a server on the
    /// Taskdesk network is registered only while the app is on it).
    func switchServer(_ id: String) {
        guard id != pairing?.id, let p = Pairing.load(id: id) else { return }
        let old = pairing
        Servers.setCurrent(id)
        move(from: old, to: p)
    }

    /// The last switch asked for: an older one that waited (`leaveOld`) does not connect after it.
    private var switchGen = 0

    private func move(from old: Pairing?, to p: Pairing) {
        switchGen += 1
        let gen = switchGen
        guard let old, old.id != p.id, let m = old.mesh, MeshNet.isRunning(for: m) else {
            if let m = old?.mesh, old?.id != p.id { MeshNet.leave(m) }
            return connect(p)
        }
        Task {
            await leaveOld(old, mesh: m)
            if gen == switchGen { connect(p) }
        }
    }

    /// A server on the Taskdesk network the app leaves while its node still runs: it is told once more (now with
    /// `badgeSum` when a second server was added; nothing goes out when nothing changed), at most 4 s, then its node
    /// ends. It keeps sending notifications (every saved server does, docs/multi-server-push.md).
    private func leaveOld(_ old: Pairing, mesh m: MeshServer) async {
        await withTaskGroup(of: Void.self) { g in
            g.addTask { await Push.shared.resend(to: old) }
            g.addTask { try? await Task.sleep(for: .seconds(4)) }
            await g.next()
            g.cancelAll()
        }
        MeshNet.leave(m)
    }

    /// The app is on `p` from now on: everything shown of the server before goes (the list, its saved copy, the chats,
    /// who the phone is), and the polls read the new one.
    private func connect(_ p: Pairing) {
        pairing = p
        wipe()
        reportedTimeZone = nil
        if offline { offline = false }
        if error != nil { error = nil }
        ApprovalCenter.shared.reset()
        if p.isDemo { ApprovalCenter.shared.stop() } else if timer != nil { ApprovalCenter.shared.start() }
        // AutoFill's own saves go to the current server (a Tailscale one; the Taskdesk network needs the app's node).
        // The vaults AutoFill shows are the old server's: they go until the new server's come in (saves made from them
        // wait for their own server, PwShared.queue).
        if !p.isDemo { PwShared.switchPage(to: p.id) }
        PwShared.setServer(p.mesh == nil && !p.isDemo ? p.baseURL.map { PwShared.Server(base: $0.absoluteString, token: p.token, sid: p.id) } : nil)
        if !p.isDemo, let api { Task { await PwShared.sendSaves(api) } }
        // The push stream reads the new server (LiveStream.swift).
        if timer != nil { stream.restart(api) }
        Task { await loadMe(); await refresh(); if !p.isDemo { await Push.shared.send() } }
    }

    /// Forgets what the app knew of the server it was on.
    private func wipe() {
        server = []; local = [:]; starting = [:]; startedAt = [:]; droppedTaskId = nil; tasks = []; resetList(); listAt = nil; fullAt = nil; ListCache.clear(); ChatCache.clear()
        me = nil; people = [:]; personal = nil
        if !bots.isEmpty { bots = [] }
        if !ownTodos.isEmpty { ownTodos = [] }
        if !todoGroups.isEmpty { todoGroups = [] }
        if issueList != nil { issueList = nil }
        if projects != nil { projects = nil }
        projectsAt = nil
        if !places.isEmpty { places = [] }
        if brokenLogins != 0 { brokenLogins = 0 }
        if serverBrowser { serverBrowser = false }
        AgentText.resetAll()  // the agent texts streamed from the server before
        loaded = false
        fetched = false
        listIn = false
    }

    /// Pairs with any Taskdesk code: a phone code at once (`pair`), a computer's join code (`needsToken`) after the
    /// phone joined the network with it (target :80, the web UI, where the network names the person) and asked for its
    /// own phone-listener token (`POST /api/mobile/token`, PhoneJoin). The node's state folder is per control host, so
    /// the node keeps its keys when it starts again for the phone listener's `target`. Throws what went wrong.
    func join(_ p: Pairing) async throws {
        guard p.needsToken, let m = p.mesh, let key = p.joinKey else { return pair(p) }
        // The same network as the pairing now: its node's folder is the one this join uses. Leave it first (without
        // the push farewell, which waits on the old node), so a later clean-up of the old pairing never deletes the new
        // node's keys.
        // With several saved servers: the saved server of the same network (its id is the control host), current or not.
        if Servers.all.contains(where: { $0.id == m.serverId }) { removeServer(m.serverId, tellServer: false) }
        MeshNet.saveKey(key, for: m)
        let reply: PhoneJoin.Reply
        do { reply = try await PhoneJoin.token(m) } catch {
            // The key is used or bad: nothing of this join stays (another network's pairing keeps its own folder).
            if !Servers.all.contains(where: { $0.id == m.serverId }) { MeshNet.forget(m) }
            throw error
        }
        let server = MeshServer(control: m.control, target: reply.target)
        // `save` ends the node of the join (or of the pairing before it); the first request starts it again for the
        // phone listener, in the same folder, without the one-time key (used up).
        pair(Pairing(host: server.targetHost, port: server.targetPort, token: reply.token, mesh: server))
    }

    /// "Try the demo": sample tasks answered inside the app (Demo.swift), until the person leaves it in Settings.
    func startDemo() {
        Demo.reset()
        pair(Demo.pairing)
    }

    /// Removes a saved server (Settings › Environments › Connection › Your servers: swipe, or Disconnect for the current one). The current one removed:
    /// the next saved server becomes current; the last one removed: the pairing screen, as before.
    /// `tellServer: false`: the server is not told to stop its notifications (a join with a computer's code of the same
    /// network, Store.join: the farewell would wait on the node the join replaces).
    func removeServer(_ id: String, tellServer: Bool = true) {
        let p = Pairing.load(id: id)
        let wasCurrent = pairing?.id == id
        let next = Servers.drop(id)
        servers = Servers.all
        let told = tellServer ? p.flatMap { $0.isDemo ? nil : Push.shared.unregister($0) } : nil
        if let m = p?.mesh { MeshNet.forget(m, after: told) }
        let badge = PushBadges.remove(id)
        Task { try? await UNUserNotificationCenter.current().setBadgeCount(badge) }
        let gone = id
        Task { await Push.clearAll(sid: gone) }
        if servers.isEmpty {
            Push.shared.forgetKey() // the next server gets a new sealing key
            Pairing.deleteAllTokens()
            PwShared.clear()  // the vaults as last seen, waiting saves and the extension's server go with the last pairing
            Host.isServer = false
            Host.person = nil
            ApprovalCenter.shared.stop()
            ApprovalCenter.shared.reset()
            pairing = nil
            stream.stop()
            wipe()
            return
        }
        // The others are told again (one server left: it sends its badge as before, no sum).
        guard wasCurrent else { Task { await Push.shared.send() }; return }
        if let id = next ?? servers.first?.id, let np = Pairing.load(id: id) {
            Servers.setCurrent(id)
            connect(np)
        }
    }

    /// Disconnect from the current server (Settings › Environments, Leave the demo).
    func unpair(tellServer: Bool = true) {
        guard let id = pairing?.id else { return }
        removeServer(id, tellServer: tellServer)
    }

    var multiplayer: Bool { me?.multiplayer == true }
    /// Claude accounts and provider keys can be added from the phone (AddAccountView.swift): a shared server, and a single
    /// computer from the server version that sends `addsAccounts`.
    var addsAccounts: Bool { me?.addsAccounts ?? multiplayer }
    /// Settings › Passwords and keys: only when the server has protected connectors or website logins (older servers: always).
    var showProtected: Bool {
        guard let c = me?.caps else { return true }
        return (c.vault ?? true) || (c.logins ?? true)
    }

    /// The badge: how many logins or keys are broken (the server's last state).
    func loadLogins() async {
        guard let api, multiplayer, let n = try? await api.loginsBroken() else { return }
        if brokenLogins != n { brokenLogins = n }
    }

    /// Who the phone acts as, and the people on a shared server.
    func loadMe() async {
        guard let api else { return }
        do {
            let m = try await api.me()
            // Another server became current while this one answered: its answer is not for the screen.
            guard pairing == api.pairing else { return }
            me = m
            if let p = pairing, !p.isDemo, !server.isEmpty { ListCache.save(server, for: p.label, me: m) }
            if let l = m.language, let lang = Lang(rawValue: l) { L10n.shared.set(lang) }
            Host.isServer = m.multiplayer
            Host.person = m.multiplayer ? m.person : nil
            if m.multiplayer, let list = try? await api.people() { people = Dictionary(list.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a }) }
            if m.multiplayer { await loadLogins() }
            if let p = try? await api.personalSettings(), pairing == api.pairing, p != personal { personal = p }
            if let b = try? await api.serverBrowser() { serverBrowser = b.enabled && !b.profiles.isEmpty }
            withAnimation(.snappy) { markFetched(); publish() }
        } catch {
            // offline: try again on the next open
        }
    }

    /// A person's name by id (the id itself when the server does not list them).
    func personName(_ id: String?) -> String? { id.map { people[$0]?.name ?? $0.prefix(1).uppercased() + $0.dropFirst() } }

    /// The owner of a teammate's task (nil for my own tasks and in single-user Taskdesk).
    func teammate(_ t: TaskItem) -> PersonItem? {
        guard isTeammates(t), let o = t.owner else { return nil }
        return people[o] ?? PersonItem(id: o, name: personName(o) ?? o)
    }

    /// Whose badge a task row shows: every owner's while Everyone is picked (Bots have their own glyph), else a
    /// teammate's task only (as before). The web's rule: App.tsx, the row's `srow-own`.
    func rowOwner(_ t: TaskItem) -> PersonItem? {
        guard multiplayer, let o = t.owner else { return nil }
        if who == .all, t.bot == nil { return people[o] ?? PersonItem(id: o, name: personName(o) ?? o) }
        return teammate(t)
    }

    /// The task belongs to someone else (multiplayer only).
    func isTeammates(_ t: TaskItem) -> Bool { multiplayer && t.owner != nil && t.owner != me?.person }

    /// May I do the owner-only actions (archive, remind, rename, place …)? The same rule as can() in server/authz.ts:
    /// single-user always; multiplayer the owner, and for a task without owner the admin.
    func canOwn(_ t: TaskItem?) -> Bool {
        guard multiplayer, let t else { return true }
        if let o = t.owner { return o == me?.person }
        return me?.admin == true
    }

    /// May I archive / send back to Bots (and undo that)? Owner, or on a shared server a Bot's manager or team.
    func canArchive(_ t: TaskItem?) -> Bool {
        if canOwn(t) { return true }
        guard let t, let p = me?.person, let b = t.bot, t.channel == nil else { return false }
        return b.manager == p || (b.team?.contains(p) ?? false)
    }

    /// The app came to the front (TaskdeskApp: only after the background, never after a mere `.inactive` such as
    /// Control Center or Face ID). `quick`: it was in the background only a few seconds (`quickReturn`): the
    /// connections and who the phone is are still good, so only the list poll starts again.
    func start(quick: Bool = false) {
        reportedTimeZone = nil
        badgeDue = true
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 4, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                // A stream that waited out a pause (an older server, replaced by another phone) starts again.
                self.stream.start(self.api)
                // The stream says when the list changed: the poll only catches what it might have missed, and brings
                // the to-dos, issues and Bots, which the stream's list loads leave out.
                if self.streaming, let at = self.fullAt, Date().timeIntervalSince(at) < Store.listFallback { return }
                await self.refresh()
            }
        }
        stream.onList = { [weak self] in Task { @MainActor in await self?.refresh(full: false) } }
        stream.start(api, front: true)
        if !quick {
            // Tailscale: connections kept alive from before may be dead now. The Taskdesk network needs no reset (its
            // connections go to the node on 127.0.0.1); cancelling them only turned requests under way into errors.
            if pairing?.mesh == nil { API.resetConnections() }
            // What the app knew before it went away is old: sends wait for the connection (API.perform) instead of
            // being refused as view only, until a list load that waited and failed says the server is really away.
            if offline { offline = false }
        }
        if network == nil {
            network = NotificationCenter.default.addObserver(forName: MeshNet.changed, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in await self?.afterNetworkChange() }
            }
        }
        updating = true
        if !quick || me == nil { Task { await loadMe() } }
        Task { await refreshAfterOpen() }
        #if DEBUG
        if UserDefaults.standard.string(forKey: "demoPair") != nil { return } // walkthroughs: no permission prompt
        #endif
        if pairing?.isDemo == true { return } // the demo sends no notifications
        Push.shared.start()
    }

    func stop() {
        timer?.invalidate()
        timer = nil
        stream.stop()
    }

    /// A stay in the background shorter than this counts as a quick look at another app (`start(quick:)`).
    nonisolated static let quickReturn: TimeInterval = 30

    /// A wake-up in the background (a notification, a silent push, iOS's background refresh): the newest list into
    /// the app and its cache, so the app opens on a current list. Ends the Taskdesk network again when the app is
    /// still in the background.
    func backgroundRefresh() async -> Bool {
        guard let p = pairing, !p.isDemo else { return false }
        let ok = await refresh()
        if UIApplication.shared.applicationState == .background { MeshNet.stop() }
        return ok
    }

    /// The phone changed networks (MeshNet.changed): load the list at once and a few times more while the new path
    /// forms, so "offline" and an old list go away within a second or two of the network, not at the next poll.
    private func afterNetworkChange() async {
        // The stream's connection may be on the old network: a new one at once.
        if timer != nil { stream.restart(api) }
        for wait in [0.3, 1, 1.5, 2, 3] {
            try? await Task.sleep(for: .seconds(wait))
            guard timer != nil else { return }
            if await refresh(), !offline { return }
        }
    }

    /// After the app opens: try again fast until the list is in, so an old list never stays (the timer polls every 4 s).
    private func refreshAfterOpen() async {
        if let api { Task { await PwShared.sendSaves(api) } }
        for wait in [0.0, 1, 2, 3] {
            if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
            guard updating else { return } // a poll got the list already
            if await refresh(), !updating { return }
        }
        updating = false
    }

    private var inFlight = false
    private var again = false
    private var againFull = false

    /// Loads the list. Only one request at a time, so slow requests do not pile up; a call while one runs
    /// (after an action) loads once more when it is done, so the result of the action always shows.
    /// `full: false` (the push stream's `tasks`): only the list, not the to-dos, issues and Bots.
    @discardableResult
    func refresh(full: Bool = true) async -> Bool {
        guard let api else { return false }
        if inFlight { again = true; if full { againFull = true }; return false }
        inFlight = true
        defer {
            inFlight = false
            if again {
                let f = againFull
                again = false
                againFull = false
                Task { await refresh(full: f) }
            }
        }
        var ok = false
        var changed = false
        do {
            let got = try await api.tasks(etag: server.isEmpty ? nil : listEtag)
            // Another server became current while this list loaded (Servers.swift): it is not the list on screen.
            guard pairing == api.pairing else { return false }
            listEtag = got.etag
            if let list = got.tasks {
                server = Store.mergeLoaded(server, list)
                if let p = pairing, !p.isDemo { ListCache.save(list, for: p.label, me: me); touchedAt = Date() }
                listIn = true
                withAnimation(.snappy) { markFetched(); publish() }
                ChatCache.prefetch(list, api: api)
                changed = true
            } else if localExpired() {
                // A local change older than `keep` goes also while the list stays the same (a 304 publishes nothing).
                withAnimation(.snappy) { publish() }
                changed = true
            }
            // The list is in: the screen says so at once, before the to-dos, issues and Bots below.
            // Only real changes: a @Published value fires on every set, also the same value, and redraws every screen.
            if error != nil { error = nil }
            if offline { offline = false }
            reportTimeZone(api)
            if updating { withAnimation(.snappy) { updating = false } }
            listAt = Date()
            // A 304: the saved list is still current. Marked at most every 30 s (each mark is a write).
            if got.tasks == nil, let p = pairing, !p.isDemo, Date().timeIntervalSince(touchedAt ?? .distantPast) > 30 { ListCache.touch(); touchedAt = Date() }
            ok = true
        } catch is CancellationError {
            // The load was ended (the app went away): nothing failed.
        } catch {
            if error is DecodingError { ErrorLog.add("Task list did not decode: \(error)") }
            // Away after the request's whole wait (API.perform): the offline line says it once, calmly; no second
            // red line under it.
            if case APIError.offline = error {
                if self.error != nil { self.error = nil }
                if !offline { offline = true }
            } else {
                let message = error.localizedDescription
                if self.error != message { self.error = message }
            }
        }
        if !loaded { loaded = true }
        // The push stream's `tasks` (full: false) loads only the list; the to-dos, issues and Bots come with the polls.
        if ok, full {
            await loadAlongside(api)
            fullAt = Date()
        }
        #if DEBUG
        if UserDefaults.standard.string(forKey: "demoPair") != nil { return ok }
        #endif
        guard changed || badgeDue else { return ok }
        badgeDue = false
        // The badge counts what waits for me: on a shared server my own tasks only.
        // A teammate's task offered to me counts too (TaskItem.view puts it in my Needs you; server push.ts badgeFor).
        let waiting = tasks.filter { $0.view == .input && (!isTeammates($0) || $0.ownerOffer.map { $0.to == me?.person && $0.taken != true } == true) }
        // Every saved server sends its own count (docs/multi-server-push.md): the badge is the sum, this one's from its list.
        let sid = api.pairing.id
        try? await UNUserNotificationCenter.current().setBadgeCount(api.pairing.isDemo ? waiting.count : PushBadges.set(sid, waiting.count))
        // Notifications of this server's tasks that no longer wait (answered on the web or the Mac): out of the list.
        if fetched { await Push.prune(waiting: Set(tasks.filter { $0.view == .input }.map(\.id)), sid: sid) }
        return ok
    }

    /// A local change (Optimistic.swift) is older than `keep`: the next `publish` drops it.
    private func localExpired(now: Date = Date()) -> Bool {
        local.values.contains { now.timeIntervalSince($0.at) >= Self.keep }
    }

    /// The to-dos, issues and Bots, read with the list: all three at once, each with the ETag of the copy the app has
    /// (a 304 sets nothing). Failures keep what was there; a server without the tracker (404/403) hides the Issues tab.
    private func loadAlongside(_ api: API) async {
        let te = todosEtag, ie = issuesEtag, be = botsEtag, wantsBots = me?.caps?.bots == true
        async let todosR = Store.attempt { try await api.todos(etag: te) }
        async let issuesR = Store.attempt { try await api.issues(etag: ie) }
        async let botsR = Store.botsPoll(api, etag: be, on: wantsBots)
        // The projects change only on the computer (no ETag there): read again at most every 20 s, and after a pull.
        let wantsProjects = projectsAt.map { Date().timeIntervalSince($0) > 20 } ?? true
        async let projectsR = Store.projectsPoll(api, on: wantsProjects)
        let (t, i, b, p) = await (todosR, issuesR, botsR, projectsR)
        guard pairing == api.pairing else { return }
        // An agent's text for the clipboard that waits for this phone (clipboard_set, AgentClipboard.swift).
        await AgentClipboard.takePending(api)
        if case .success(let info)? = p {
            projectsAt = Date()
            if info != projects { withAnimation(.snappy) { projects = info } }
        }
        if case .success(let r) = t {
            todosEtag = r.etag
            if let page = r.value, page.todos != ownTodos || page.groups != todoGroups { ownTodos = page.todos; todoGroups = page.groups }
        }
        switch i {
        case .success(let r):
            issuesEtag = r.etag
            if let l = r.value, l != issueList { issueList = l }
        case .failure(let e):
            // Offline or slow: keep what was there.
            if let e = e as? APIError, case .http(let code, _) = e, code == 404 || code == 403 {
                issuesEtag = nil
                if issueList != nil { issueList = nil }
            }
        }
        if case .success(let r)? = b {
            botsEtag = r.etag
            if let list = r.value, list != bots { withAnimation(.snappy) { bots = list } }
        }
    }

    nonisolated private static func attempt<T>(_ f: () async throws -> T) async -> Result<T, Error> {
        do { return .success(try await f()) } catch { return .failure(error) }
    }

    /// The projects (nil result: not asked this time; a nil value: the server has none, 404).
    nonisolated private static func projectsPoll(_ api: API, on: Bool) async -> Result<ProjectsInfo?, Error>? {
        guard on else { return nil }
        return await attempt { try await api.projects() }
    }

    /// The list's filter menu: one list ("list") or by projects ("folders"), the person's own setting on the server (the
    /// computer's sidebar sorts the same way). Shown at once; back as it was when the server refuses.
    func setListSort(_ sort: String) async {
        guard let api, var info = projects, info.sort != sort else { return }
        let was = info
        info.sort = sort
        withAnimation(.snappy) { projects = info }
        do {
            if let saved = try await api.setListSort(sort) { projectsAt = Date(); if saved != projects { projects = saved } }
        } catch {
            withAnimation(.snappy) { projects = was }
            show(tr("Could not change how the list sorts."))
        }
    }

    /// The person pulled the list: the projects come along now, not after their 20 s.
    func projectsDue() { projectsAt = nil }

    /// The Bots (only while Bots are on for the person, `caps.bots`; nil otherwise).
    nonisolated private static func botsPoll(_ api: API, etag: String?, on: Bool) async -> Result<(value: [BotStats]?, etag: String?), Error>? {
        guard on else { return nil }
        return await attempt { try await api.bots(etag: etag) }
    }

    /// The list without the archive replaces the one the app has; archived tasks it loaded in pages stay, unless the
    /// new list has them (unarchived, or archived lately). Same rule as the web (web/tasksync.ts mergeLoaded).
    /// Deduplicates by id so UIKit-backed `List` / `ForEach` never sees duplicate row identities (#1006).
    nonisolated static func mergeLoaded(_ have: [TaskItem], _ loaded: [TaskItem]) -> [TaskItem] {
        var seen = Set<String>()
        var out: [TaskItem] = []
        out.reserveCapacity(loaded.count)
        for t in loaded where seen.insert(t.id).inserted { out.append(t) }
        for t in have where t.status == "archived" && seen.insert(t.id).inserted { out.append(t) }
        return out
    }

    /// Tasks loaded on their own (a page of the archive): added, or in place of an older copy (web/tasksync.ts mergeSome).
    /// Consumes each new id once so duplicate entries in a page never produce duplicate rows (#1006).
    nonisolated static func mergeSome(_ have: [TaskItem], _ got: [TaskItem]) -> [TaskItem] {
        var byId = Dictionary(got.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        var seen = Set<String>()
        var out: [TaskItem] = []
        out.reserveCapacity(have.count + got.count)
        for t in have where seen.insert(t.id).inserted {
            if let g = byId.removeValue(forKey: t.id) {
                out.append(g.updatedAt >= t.updatedAt ? g : t)
            } else {
                out.append(t)
            }
        }
        for g in got where byId.removeValue(forKey: g.id) != nil && seen.insert(g.id).inserted {
            out.append(g)
        }
        return out
    }

    /// The next page of the archive (`first`: the first one, once, when the Archive list opens).
    func loadArchive(first: Bool = false) async {
        guard let api, !archiveLoading, first ? !archiveStarted : (archiveStarted && archiveMore) else { return }
        archiveStarted = true
        archiveLoading = true
        defer { archiveLoading = false }
        guard let page = try? await api.archive(before: first ? nil : archiveCursor) else {
            if first { archiveStarted = false } // offline: the next open tries again
            return
        }
        server = Store.mergeSome(server, page.tasks)
        archiveCursor = page.next
        archiveMore = page.next != nil
        withAnimation(.snappy) { publish() }
    }

    /// Loads a single task (e.g. an archived agent chat opened from a to-do) so its title and controls appear.
    func ensureTask(_ id: String) async {
        guard task(id) == nil, let api else { return }
        guard let t = try? await api.task(id) else { return }
        server = Store.mergeSome(server, [t])
        publish()
    }

    private func resetList() {
        listEtag = nil
        todosEtag = nil
        issuesEtag = nil
        botsEtag = nil
        touchedAt = nil
        archiveCursor = nil
        archiveStarted = false
        archiveMore = true
    }

    /// The lists the views read, worked out once per change instead of on every read (a list redraw read them about
    /// five times, each a filter and sort over every task). Cleared when `tasks`, `me`, `who`, `people` or `ownTodos`
    /// change; each list is made on its first read after that. Parts of them depend on the clock (a priority's end in
    /// `pinned`, a Bot's next wake-up in `workflows`), so a cache older than `listsFresh` is made again on its next read:
    /// such a change shows at most that much later, and the views redraw on every change of the list anyway.
    private struct Lists {
        var at = Date()
        var byId: [String: TaskItem]?
        var needsInput: [TaskItem]?
        var working: [TaskItem]?
        var workflows: [TaskItem]?
        var reminders: [TaskItem]?
        var archived: [TaskItem]?
        var rolledUp: [TaskItem]?
        var pinnedTasks: [TaskItem]?
        var todos: [TodoRow]?
        var doneTodos: [TodoRow]?
        var todoEntries: [TodoEntry]?
        var listed: [Section4: [TaskItem]] = [:]
    }
    private var lists: Lists?
    nonisolated static let listsFresh: TimeInterval = 30

    /// The cache as it may be used now (a new, empty one when there is none or it is too old).
    private func freshLists() -> Lists {
        if let l = lists, Date().timeIntervalSince(l.at) < Self.listsFresh { return l }
        let l = Lists()
        lists = l
        return l
    }

    /// One list from the cache, made with `make` when it is not there yet.
    private func memo<T>(_ key: WritableKeyPath<Lists, T?>, _ make: () -> T) -> T {
        if let v = freshLists()[keyPath: key] { return v }
        let v = Perf.interval("lists") { make() }
        if lists == nil { lists = Lists() }
        lists?[keyPath: key] = v
        return v
    }

    /// Newest first, then the server's urgency order ("Sort by urgency", ListSettings.rankFirst), priority tasks on top:
    /// the web's order (App.tsx byTab: sort, rankFirst, priorityFirst).
    var needsInput: [TaskItem] { memo(\.needsInput) { Store.pinned(ListSettings.rankFirst(inView(.input).sorted { $0.listTime > $1.listTime })) } }
    var working: [TaskItem] { memo(\.working) { Store.pinned(inView(.working).sorted { $0.listTime > $1.listTime }) } }
    /// Without the Bots between their runs: they are in the Bots section (web/view.ts botAway; the iPhone has no search).
    var workflows: [TaskItem] {
        memo(\.workflows) {
            let now = Date().timeIntervalSince1970 * 1000, botsOn = me?.caps?.bots == true
            return Store.pinned(inView(.workflows).filter { !$0.botAway(now: now, botsOn: botsOn) }.sorted { $0.listTime > $1.listTime })
        }
    }
    var reminders: [TaskItem] { memo(\.reminders) { Store.pinned(inView(.reminders).sorted { ($0.remindAt ?? 0) < ($1.remindAt ?? 0) }) } }
    var archived: [TaskItem] { memo(\.archived) { Store.pinned(inView(.archived).sorted { $0.archivedTime > $1.archivedTime }) } }
    /// My open to-dos, own and from done cards (Todos.swift `makeTodoEntries`).
    var todoEntries: [TodoEntry] { memo(\.todoEntries) { makeTodoEntries() } }

    /// Priority tasks first, each part in the order it had (a stable split, not a sort).
    nonisolated static func pinned(_ list: [TaskItem], now: Double = Date().timeIntervalSince1970 * 1000) -> [TaskItem] {
        let top = list.filter { $0.isPriority(now: now) }
        return top.isEmpty ? list : top + list.filter { !$0.isPriority(now: now) }
    }

    /// Whose pins the list shows: the person ("" in single-user mode, as the server keys them).
    private var rolledUp: [TaskItem] { memo(\.rolledUp) { ChatHistory.rollUp(tasks) } }
    var pinWho: String { me?.person ?? "" }
    /// The viewer's Pinned group (web/pins.ts): on top of every view but Archive, out of the lists below it.
    var pinnedTasks: [TaskItem] { memo(\.pinnedTasks) { Pins.group(rolledUp.filter { shown($0) }, pinWho) } }
    func isPinned(_ t: TaskItem) -> Bool { Pins.isPinned(t, pinWho) }
    /// Handovers offered to me (web/takeover.ts withOffers): on top of every view but Archive, above the pins.
    var offeredTasks: [TaskItem] { rolledUp.filter { $0.offered(to: me?.person) && shown($0) } }
    func isOffered(_ t: TaskItem) -> Bool { t.offered(to: me?.person) }
    /// Pin or unpin a task for me (anyone who can read it may; it changes only my own pin).
    func setPin(_ t: TaskItem, _ on: Bool) async {
        let patch = TaskPatch(setPins: true, pins: Pins.after(t, pinWho, on: on, now: Date().timeIntervalSince1970 * 1000), pinWho: pinWho)
        if await run(t.id, "pin", body: ["on": on], patch: patch) { show(on ? tr("Pinned") : tr("Unpinned"), icon: on ? "pin.fill" : "pin.slash") }
    }

    func isUnread(_ t: TaskItem) -> Bool { Unread.isUnread(t, pinWho) }
    /// Mark a task read (looked at) or unread for me; the title turns bold or plain at once.
    func markSeen(_ t: TaskItem, unread: Bool) async {
        if unread == Unread.isUnread(t, pinWho) { return }
        var seen = t.seen ?? [:]
        seen[pinWho] = unread ? -1 : Date().timeIntervalSince1970 * 1000
        let patch = TaskPatch(setSeen: true, seen: seen, seenWho: pinWho)
        _ = await run(t.id, "seen", body: ["unread": unread], patch: patch)
    }

    private func inView(_ v: Section4) -> [TaskItem] { rolledUp.filter { $0.view == v && shown($0) } }

    /// The Mine / Everyone filter. Mine keeps my tasks; a teammate's Bot shows there only in Needs you, when it asks me.
    func shown(_ t: TaskItem) -> Bool {
        // Not yet known who I am (and whether the server is shared): nothing, rather than everyone's tasks for a moment.
        guard me != nil else { return false }
        guard multiplayer, who != .all else { return true }
        let person = me?.person
        // A handover offered to me shows in Mine too: the task is still its old owner's until I take it over.
        if t.offered(to: person) { return true }
        let inTeam = t.owner == nil || t.owner == person || (person.map { t.bot?.team?.contains($0) } ?? false) == true
        let asksMe: Bool = {
            guard let b = t.bot, let o = t.owner else { return t.owner == nil || t.owner == person }
            if b.notify == "team" { return inTeam }
            return (b.manager ?? o) == person
        }()
        // A teammate's task or Bot offered to me, not yet taken: its takeover card is only for me (web/view.ts offeredTo).
        if let p = person, let o = t.ownerOffer, o.to == p, o.taken != true { return true }
        // A task without an owner is the admin's (web/team.ts isMine).
        let mine = t.owner.map { $0 == person } ?? (me?.admin == true)
        return t.bot != nil && t.view == .input ? asksMe : mine
    }

    /// One open to-do in "Your to-dos": the task it belongs to and its index on the done card.
    struct TodoRow: Identifiable, Equatable { let task: TaskItem; let i: Int; let text: String; var id: String { "\(task.id)#\(i)" } }
    /// Your to-dos (docs/cards.md §5): the open to-dos of my own tasks, archived ones too, newest task first.
    var todos: [TodoRow] {
        memo(\.todos) { tasks.filter { !isTeammates($0) && !($0.openTodos ?? []).isEmpty }
            .sorted { $0.updatedAt > $1.updatedAt }
            .flatMap { t in (t.openTodos ?? []).map { TodoRow(task: t, i: $0.i, text: $0.text) } } }
    }
    /// The ticked ones, newest tick first: To-dos › Done, where one tap brings a to-do back.
    var doneTodos: [TodoRow] {
        memo(\.doneTodos) { tasks.filter { !isTeammates($0) && !($0.doneTodos ?? []).isEmpty }
            .flatMap { t in (t.doneTodos ?? []).map { (TodoRow(task: t, i: $0.i, text: $0.text), $0.at) } }
            .sorted { $0.1 > $1.1 }
            .map(\.0) }
    }

    /// The task that opens after a decision (docs/cards.md §3): the one in Needs you that waits longest (oldest change),
    /// not this one, and one I may act on.
    /// The person's choice on this device (Settings › After a decision): on = the next task that needs them opens by
    /// itself after a decision; off (default) = the chat stays open and the note has a Next button.
    static let autoNextKey = "autoNext"
    static let chatFullscreenKey = "chatFullscreen"
    var autoNext: Bool { UserDefaults.standard.bool(forKey: Store.autoNextKey) }

    func nextNeedsYou(after id: String) -> TaskItem? {
        needsInput.filter { $0.id != id && canOwn($0) }.min { $0.updatedAt < $1.updatedAt }
    }

    func task(_ id: String) -> TaskItem? {
        memo(\.byId) { Dictionary(tasks.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a }) }[id]
    }

    /// What a view lists, as the task list shows it: my Pinned group on top (not in Archive), then the view's tasks
    /// without the pinned ones; Active is Needs you, then Working (unless Working is its own chip). Also "Share to…".
    func listed(_ v: Section4) -> [TaskItem] {
        if let l = freshLists().listed[v] { return l }
        let l = Perf.interval("lists") { () -> [TaskItem] in
            let offers = v == .archived || v == .todos ? [] : offeredTasks
            let pins = v == .archived || v == .todos ? [] : pinnedTasks.filter { !isOffered($0) }
            let rest = v == .input && me?.workingChip != true ? needsInput + working : list(v)
            return offers + pins + rest.filter { !isPinned($0) && !isOffered($0) }
        }
        if lists == nil { lists = Lists() }
        lists?.listed[v] = l
        return l
    }

    func list(_ v: Section4) -> [TaskItem] {
        switch v {
        case .input: return needsInput
        case .working: return working
        case .workflows: return workflows
        case .reminders: return reminders
        case .archived: return archived
        case .todos: return []
        }
    }

    /// Prepends tasks this phone is still starting that the server list does not have yet (Android `withStarting`).
    nonisolated static func withStarting(_ list: [TaskItem], starting: [String: TaskItem]) -> [TaskItem] {
        guard !starting.isEmpty else { return list }
        let ids = Set(list.map(\.id))
        let pending = starting.values.filter { !ids.contains($0.id) }.sorted { $0.updatedAt > $1.updatedAt }
        return pending.isEmpty ? list : pending + list
    }

    /// A 404 ("No such chat") for a task this phone just started is "not there yet", not an error (Android `NewTaskRules.notYet`).
    nonisolated static func startingNotYet(code: Int, id: String, startedAt: [String: Date], now: Date = Date()) -> Bool {
        guard code == 404, let at = startedAt[id] else { return false }
        let elapsed = now.timeIntervalSince(at)
        return elapsed >= 0 && elapsed < startingGrace
    }

    /// Whether this phone's create call for `id` is still in flight.
    func isStarting(_ id: String) -> Bool { starting[id] != nil }

    /// Whether `id` was just started on this phone (still in flight or within the grace window).
    func isRecentlyStarted(_ id: String, now: Date = Date()) -> Bool {
        starting[id] != nil || Self.startingNotYet(code: 404, id: id, startedAt: startedAt, now: now)
    }

    /// The list on screen: the Mac's tasks with the local changes the Mac does not show yet.
    private func publish() {
        let signpost = Perf.begin("list publish")
        defer { Perf.end("list publish", signpost) }
        let now = Date()
        local = local.filter { id, l in now.timeIntervalSince(l.at) < Self.keep && !l.patch.shown(in: server.first { $0.id == id }) }
        let serverIds = Set(server.map(\.id))
        var clearedStarting = false
        for id in serverIds where starting.removeValue(forKey: id) != nil { clearedStarting = true }
        let combined = Self.withStarting(server, starting: starting)
        let next: [TaskItem] = combined.compactMap { t in
            guard let l = local[t.id] else { return t }
            if l.patch.deleted { return nil }
            var c = t
            l.patch.apply(&c)
            c.updatedAt = max(c.updatedAt, l.at.timeIntervalSince1970 * 1000)
            // Into another list (unarchive, resume, a reminder…): newest there at once, as the server will put it
            // (store.ts sets viewAt when the view changes), so the row does not move a second time when it confirms.
            if c.view != t.view { c.viewAt = max(c.viewAt ?? 0, l.at.timeIntervalSince1970 * 1000) }
            return c
        }
        // Only a real change publishes (and clears the derived lists): the same list again redraws nothing.
        if next != tasks { tasks = next }
        else if clearedStarting { objectWillChange.send() }
    }

    /// A task this phone is starting right now: kept across list polls until `finishStarting` or the server lists it.
    func start(_ t: TaskItem) {
        startedAt[t.id] = Date()
        if !server.contains(where: { $0.id == t.id }) {
            starting[t.id] = t
        }
        withAnimation(.snappy) { publish() }
    }

    /// The create call for a task this phone started succeeded: move it out of `starting` so the open chat loads it now.
    func finishStarting(_ id: String, task: TaskItem? = nil) {
        let placeholder = starting.removeValue(forKey: id)
        if let task {
            if let i = server.firstIndex(where: { $0.id == task.id }) { server[i] = task }
            else { server.insert(task, at: 0) }
        } else if let placeholder, !server.contains(where: { $0.id == id }) {
            server.insert(placeholder, at: 0)
        }
        let before = tasks
        publish()
        if tasks == before { objectWillChange.send() }
    }

    /// A task the Mac just created: in the list at once, before the next poll.
    func add(_ t: TaskItem) {
        guard !server.contains(where: { $0.id == t.id }) else { return }
        server.insert(t, at: 0)
        withAnimation(.snappy) { publish() }
    }

    /// A task shown before Taskdesk had it, whose create failed: out of the list again.
    func drop(_ id: String) {
        starting.removeValue(forKey: id)
        startedAt.removeValue(forKey: id)
        server.removeAll { $0.id == id }
        droppedTaskId = id
        withAnimation(.snappy) { publish() }
    }

    /// Shows the change at once, then runs the call in the background. A failed call takes the change back and throws.
    func mutate(_ id: String, _ patch: TaskPatch?, _ call: () async throws -> Void) async throws {
        // Offline: no local change at all (it could not reach the server, and would only have to be taken back).
        if offline { throw APIError.viewOnly }
        seq += 1
        let mine = seq
        if let patch {
            let before = local[id]?.patch
            local[id] = Local(patch: before?.then(patch) ?? patch, at: Date(), seq: mine)
            withAnimation(.snappy) { publish() }
        }
        do {
            try await call()
        } catch {
            if local[id]?.seq == mine { local[id] = nil; withAnimation(.snappy) { publish() } }
            throw error
        }
    }

    /// Runs a task action: the result shows at once, the Mac gets it in the background.
    /// false: the call did not go through (the caller puts back what it took, e.g. the reply box's text).
    @discardableResult
    func run(_ id: String, _ action: String, body: [String: Any] = [:], patch: TaskPatch? = nil) async -> Bool {
        guard let api else { return false }
        do {
            try await mutate(id, patch ?? TaskPatch.of(action, task: task(id), body: body)) {
                try await api.action(id, action, body: body)
            }
            // Not awaited: the tap returns as soon as the server took the action (the local change shows it already);
            // the list, to-dos, issues and Bots follow a moment later.
            Task { await refresh() }
            return true
        } catch let APIError.http(403, msg) {
            notice = msg.isEmpty ? tr("Only the owner can do this.") : msg
        } catch APIError.viewOnly {
            notice = APIError.viewOnly.errorDescription
        } catch {
            self.error = error.localizedDescription
        }
        return false
    }
}

/// The task list as last loaded, on disk (Caches, not backed up): the app opens on it, also after iOS ended it. With
/// the time it was last current (`touch`: a 304 means the list is still right). One list, for the paired Taskdesk.
enum ListCache {
    /// `me`: who the app acted as (nil in a file from before it), so the next start filters Mine before /api/me answers.
    struct Saved: Codable { var key: String; var at: Date; var tasks: [TaskItem]; var me: Me? }
    private static let file = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("task-list.json")
    private static let atKey = "listCacheAt"
    /// Saves and the clear in order: a save queued before `clear()` never writes the list of the server before after it.
    private static let disk = DispatchQueue(label: "dev.taskdesk.list-cache", qos: .utility)

    static func load(for key: String) -> Saved? {
        guard let data = try? Data(contentsOf: file), var s = try? JSONDecoder().decode(Saved.self, from: data), s.key == key else { return nil }
        let at = UserDefaults.standard.double(forKey: atKey)
        if at > 0 { s.at = max(s.at, Date(timeIntervalSince1970: at)) }
        return s
    }

    static func save(_ tasks: [TaskItem], for key: String, me: Me? = nil) {
        let s = Saved(key: key, at: Date(), tasks: tasks, me: me), url = file
        disk.async {
            guard let data = try? JSONEncoder().encode(s) else { return }
            try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
    }

    /// The list on disk is still current (an unchanged list, 304).
    static func touch() { UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: atKey) }

    static func clear() {
        let url = file
        disk.async { try? FileManager.default.removeItem(at: url) }
        UserDefaults.standard.removeObject(forKey: atKey)
    }

    /// Waits for the saves queued so far (tests).
    static func flush() { disk.sync {} }
}
