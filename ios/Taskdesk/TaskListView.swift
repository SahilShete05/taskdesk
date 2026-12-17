import SwiftUI
import SafariServices

enum Section4: String, CaseIterable, Identifiable {
    // Workflows last: it is the view looked at least (they wait there between runs).
    // `todos`: Your to-dos, the open to-dos of my tasks; no task is "in" it (TaskItem.view).
    case input = "Needs input", working = "Working", reminders = "Reminders", archived = "Archived", workflows = "Workflows", todos = "To-dos"
    var id: String { rawValue }

    /// The chips in their order (docs/cards.md §6). Active (`input`) holds Needs you and, below it, Working: one view
    /// instead of two tabs to switch between. `working` stays a task's view (TaskItem.view) but has no chip.
    static let chips: [Section4] = [.input, .reminders, .archived, .workflows]
    /// The person's setting "Working as its own chip" (Settings, `workingChip` on the server): Needs you and Working
    /// as two chips, as before Active.
    static let splitChips: [Section4] = [.input, .working, .reminders, .archived, .workflows]
}

/// Follows the open task and tab for LastOpen (its own modifier, so the long body of TaskListView stays as it is).
private struct LastOpenTracking: ViewModifier {
    let selected: String?
    let tab: MainTab
    let fetched: Bool
    let reopen: @MainActor () -> Void
    let save: @MainActor () -> Void
    @Environment(\.scenePhase) private var phase

    func body(content: Content) -> some View {
        content
            .onAppear { reopen() }
            .onChange(of: fetched) { _, got in if got { reopen() } }
            .onChange(of: selected) { _, _ in save() }
            .onChange(of: tab) { _, _ in save() }
            .onChange(of: phase) { _, p in if p == .background { LastOpen.touch() } }
    }
}

/// The tabs (a standard TabView, so the system places its bar: at the bottom of an iPhone, in the side strip of
/// the iPhone Duo): Chats · Bots · To-dos · Settings, like the desktop sidebar's Chats · Bots switch. New task is not a
/// place: it is the compose button in the Chats page's bar, as in Mail and Notes. The server browser has no tab: the
/// globe in the Chats bar, a card or the chat opens its live view (a full-screen cover, or beside the chat).
/// `tasks` is the Chats tab (the raw value stays: LastOpen saved it).
enum MainTab: String, Hashable { case tasks, bots, todos, issues, inbox, settings }

struct TaskListView: View {
    @EnvironmentObject var store: Store
    /// The open tab: Chats, Bots, To-dos (Issues) or Settings.
    @State private var tab: MainTab = .tasks
    @ObservedObject private var push = Push.shared
    @Environment(\.horizontalSizeClass) private var sizeClass
    /// Where the person was is opened again once per launch (LastOpen), not each time this view comes back.
    private static var reopenTried = false
    @State private var section: Section4 = .input
    @State private var archiveCounts: ArchiveCounts?
    @State private var readingArchive = false
    private var archiveCount: Int? {
        guard store.me != nil, !store.offline else { return nil }
        if store.pairing?.isDemo == true { return store.archived.count }
        return store.multiplayer && store.who != .all ? archiveCounts?.mine : archiveCounts?.total
    }
    /// Back from a tile page (Later, Scheduled, Archived) to Chats: Chats comes back scrolled to the tiles at its end,
    /// where the person left it, instead of at its top (the tile pages share Chats' list, so its place is lost).
    @State private var backToTiles = false
    @State private var deleting: TaskItem?
    @State private var showNew = false
    @State private var newScheduled = false
    @State private var editSchedule: ScheduledEditTarget?
    @State private var deleteSchedule: ScheduledDeleteTarget?
    /// New task in a project (a project's header menu or its page): New task opens preset to it.
    @State private var newProject: ProjectsInfo.Project?
    /// The project page open as a sheet (ProjectView.swift).
    @State private var openProject: ProjectsInfo.Project?
    /// Folded projects of the list (project ids, "|"-separated), on this device.
    @AppStorage("foldedProjects") private var foldedProjects = ""
    /// "Share to…" (SharePicker.swift): something another app shared, for New task or one of my tasks.
    @State private var showShare = false
    /// What "Share to…" picked, done once its sheet is gone (New task is a sheet of its own).
    @State private var afterShare: (() -> Void)?
    @State private var showSettings = false
    @State private var showLogins = false
    @State private var showVault = false
    @State private var showMac = false
    @State private var showBrowser = false
    /// "Add server…" in the server switcher: the pairing screen as a sheet (Servers.swift).
    @State private var addServer = false
    /// The page the server browser opens on (nil: what is open there).
    @State private var browserURL: String?
    /// The open task: the detail column of the split view (on one page it is pushed over the list).
    @State private var selected: String?
    /// Two columns: list and chat, or the chat alone over the full width (the button in the chat's top bar).
    @State private var columns: NavigationSplitViewVisibility = .all
    /// Settings › App › This device: a task opens with the chat full width (the list hidden), e.g. for the Duo turned.
    @AppStorage(Store.chatFullscreenKey) private var chatFullscreen = false
    /// The columns when nothing asks otherwise: both, and the split view's style places them (held across the list sits
    /// beside the chat, held upright the chat is full screen and the list an overlay behind the list button); or the chat
    /// alone when that is the default (Settings › This device). Not `.automatic`: on the open Duo it hid the list held
    /// across too.
    private var restingColumns: NavigationSplitViewVisibility {
        selected != nil && chatFullscreen ? .detailOnly : .all
    }
    /// Settings › App › Sidebar: sections hidden on this device (SideHide.swift).
    @AppStorage(SideHide.key) private var hiddenSectionsRaw = ""
    /// Two columns: the server browser in the detail column; the open task's chat then moves to the list column.
    @State private var beside: Beside?
    /// Two columns side by side (regular width: the open iPhone Duo, an iPad). The split view decides it itself;
    /// this follows the same size class for what changes with it (the browser next to the chat).
    private var split: Bool { sizeClass == .regular }
    /// The column the split view shows while it is collapsed to one page (the closed iPhone Duo, an iPhone, a narrow
    /// iPad window): the list, or the open task's chat pushed over it. Always read from the open task, never kept:
    /// the system writes `.sidebar` into it when the Duo unfolds, and a kept value then showed the list on the next
    /// fold, whose list selection closed the task. Only a back on one page (the swipe) closes the task.
    private var compactColumn: Binding<NavigationSplitViewColumn> {
        Binding(get: { selected == nil ? .sidebar : .detail },
                set: { c in if c == .sidebar && !split { selected = nil } })
    }
    /// The priority heads-up: the task whose new card shows in the banner at the top (PriorityHeadsUp), nil: none.
    @State private var headsUp: String?
    /// The priority cards already seen (nil until the first list from the server: what waited then gets no banner;
    /// a push brought it already).
    @State private var seenCards: Set<CardKey>?

    /// One card of a priority task in Needs you: a new card changes its time in the list, its kind or its question.
    /// Only my own tasks (not a teammate's that shows under Everyone).
    struct CardKey: Hashable { let id: String; let at: Double; let pending: String?; let preview: String? }
    private var priorityCards: [CardKey] {
        store.needsInput.filter { $0.isPriority && !store.isTeammates($0) }.map { CardKey(id: $0.id, at: $0.listTime, pending: $0.pending, preview: $0.preview) }
    }

    struct Beside: Equatable {
        var url: String?
        /// Opened from the chat: the chat shows on the left page while the browser is open (else the list stays there).
        var fromTask: Bool
        /// The open task's previews (Previews.swift) instead of the server browser; `url` is the page to show.
        var preview = false
        var id = UUID()
    }

    /// The page of the Chats tab a task's view belongs to: Chats (`input`: Needs you and Working), or one of the tile
    /// pages Later, Scheduled (`workflows`) and Archived. There are no view chips any more, so Working is always in Chats.
    private func chipOf(_ v: Section4) -> Section4 { v == .working || v == .todos ? .input : v }
    /// One of the tile pages (Later, Scheduled, Archived) is open instead of Chats.
    private var onTilePage: Bool { section != .input }
    /// What the open page lists: Chats is Pinned, Needs you, then Working.
    private var list: [TaskItem] {
        section == .input ? offers + pins + unpinned(store.needsInput) + unpinned(store.working) : offers + unpinned(store.list(section))
    }
    /// My Pinned group (web/pins.ts): on top of Chats; its tasks are left out below it. The tile pages list their view's
    /// tasks as they are.
    private var pins: [TaskItem] { section == .input ? store.pinnedTasks.filter { !store.isOffered($0) } : [] }
    /// Handovers offered to me (web/takeover.ts withOffers): on top of every page but Archive, above the pins, in a
    /// group of their own; left out below it.
    private var offers: [TaskItem] { section == .archived ? [] : store.offeredTasks }
    /// Bots are on for the person (`caps.bots`: Settings › Chats › Show Bots and the server's flag): the Bots tab shows.
    private var botsOn: Bool { store.me?.caps?.bots == true }
    private var hiddenSections: Set<SideRow> { SideHide.read(hiddenSectionsRaw) }
    private func sideShown(_ row: SideRow) -> Bool { SideHide.isShown(hiddenSections, row) }
    private var showBotsTab: Bool { botsOn }
    @State private var showInboxChannels = false
    private var showInboxTab: Bool { store.inboxOn && store.pairing?.isDemo == false }
    private var showTodosTab: Bool { sideShown(.todos) }
    private func unpinned(_ l: [TaskItem]) -> [TaskItem] { l.filter { !store.isOffered($0) && (pins.isEmpty || !store.isPinned($0)) } }
    private var taskOpen: Bool { selected != nil }

    /// The To-dos tab: one stable tab identity (`MainTab.todos`) for both IssuesView and the plain list so loading
    /// `store.issueList` never tears down and recreates the tab's NavigationStack inside UITabBarController.
    private var todosTab: MainTab { .todos }

    var body: some View {
        withSheets
        // A tapped to-do reminder: the To-dos list.
        .onChange(of: push.openTodos, initial: true) { _, on in
            guard on else { return }
            push.openTodos = false
            showNew = false; showSettings = false
            tab = todosTab
        }
        // A tapped Mac guard request: Your Mac, where Face ID decides.
        .onChange(of: push.openMac, initial: true) { _, on in
            guard on else { return }
            push.openMac = false
            showNew = false; showSettings = false; showLogins = false; showVault = false
            showMac = true
        }
        // A tapped protected-account request: Protected accounts, where Face ID decides.
        .onChange(of: push.openVault, initial: true) { _, on in
            guard on else { return }
            push.openVault = false
            showNew = false; showSettings = false; showLogins = false
            showVault = true
        }
        // A tapped "login needs you" notification: Logins.
        .onChange(of: push.openLogins, initial: true) { _, on in
            guard on else { return }
            push.openLogins = false
            showNew = false; showSettings = false
            showLogins = true
        }
        // A tapped notification: open its task (also when the tap started the app).
        .onChange(of: push.openTask, initial: true) { _, id in
            guard let id else { return }
            push.openTask = nil
            showNew = false; showSettings = false; showLogins = false
            tab = .tasks
            section = chipOf(store.task(id)?.view ?? .input)
            open(id)
        }
        .modifier(TaskListNoticeAlerts(store: store, showNew: $showNew))
        // Where the person was (LastOpen): saved on every change, opened again on a cold start.
        .modifier(LastOpenTracking(selected: selected, tab: tab, fetched: store.fetched, reopen: reopenLast, save: saveLast))
        #if DEBUG
        .onAppear(perform: demo)
        #endif
    }

    private var rootTabs: some View {
        // The tab bar's own taps go through this binding (a tab switched in code does not): only they tick.
        // Tab icons stay outlined, also the picked one (iOS fills SF Symbols in a tab bar by itself; the Bots icon is drawn
        // and never filled, so the bar looked mixed): `.symbolVariants(.none)` on each tab's label.
        TabView(selection: Binding(get: { tab }, set: { t in if t != tab { Haptics.selection() }; tab = t })) {
            tasksPage
                .tabItem { Label(tr("Chats"), systemImage: "bubble.left").environment(\.symbolVariants, .none) }
                .badge(store.needsInput.count)
                .tag(MainTab.tasks)
            // Bots (docs/bots.md): the folder tree of the Bots, only while Bots are on for the person and not hidden on this device.
            if showBotsTab {
                NavigationStack { botsPage }
                    .tabItem { Label { Text(tr("Bots")) } icon: { BotTabIcon.image } }
                    .tag(MainTab.bots)
            }
            // To-dos: one stable NavigationStack and tab tag so loading `store.issueList` never swaps tab controllers
            // under iPhone Duo's side strip (the root swaps between IssuesView and the plain list for older servers).
            if showTodosTab {
                NavigationStack {
                    if store.issueList != nil {
                        IssuesView(openTask: { id in tab = .tasks; openFromTodo(id) })
                    } else {
                        todosList
                    }
                }
                .overlay(alignment: .bottom) { flashOverlay }
                .tabItem { Label(tr("To-dos"), systemImage: "checklist").environment(\.symbolVariants, .none) }
                .badge(store.issueList == nil ? store.todoEntries.count : 0)
                .tag(MainTab.todos)
            }
            if showInboxTab, let api = store.api {
                InboxView(api: api, showChannels: $showInboxChannels, openTask: { id in tab = .tasks; openFromTodo(id) })
                    .id(api.pairing.label)
                    .tabItem { Label(tr("Inbox"), systemImage: "tray").environment(\.symbolVariants, .none) }
                    .tag(MainTab.inbox)
            }
            NavigationStack { SettingsView(inTab: true) }
                .tabItem { Label(tr("Settings"), systemImage: "gearshape").environment(\.symbolVariants, .none) }
                .badge(store.brokenLogins > 0 ? Text("!") : nil)
                .tag(MainTab.settings)
        }
        // A priority task that needs me while I look elsewhere: a banner at the top, on every tab.
        // Below it, a voice recording whose box is not on screen (another task, the list, New task closed): it goes on,
        // shown on every tab until the person ends it (VoiceRecorder).
        .overlay(alignment: .top) {
            VStack(spacing: 6) {
            ZStack(alignment: .top) {
            if let id = headsUp, let t = store.task(id) {
                PriorityHeadsUp(task: t, api: store.api, open: {
                    headsUp = nil
                    showNew = false; showSettings = false
                    section = chipOf(t.view)
                    open(id)
                }, later: { headsUp = nil }, reply: { text, askId in
                    guard let api = store.api else { return tr("Offline") }
                    do {
                        try await api.reply(t.id, text: text, mode: "continue", askId: askId)
                        headsUp = nil
                        store.show(tr("Sent to {title}.", ["title": t.title]), icon: "checkmark")
                        Task { await store.refresh() }
                        return nil
                    } catch {
                        return error.localizedDescription
                    }
                })
                .padding(.horizontal, 12).padding(.top, 4)
                .transition(.move(edge: .top).combined(with: .opacity))
            }
            }
            // Only the banner animates with it, not the whole app below it.
            .animation(.snappy, value: headsUp)
            RecordingPill(recorder: VoiceRecorder.shared, title: recordingTitle, open: openRecording, done: finishRecording)
                .padding(.horizontal, 12).padding(.top, 4)
            }
        }
        .onChange(of: priorityCards, initial: true) { _, keys in noticeCards(keys) }
        .onChange(of: selected) { _, id in if id != nil, id == headsUp { headsUp = nil } }
        // A priority push while the app is open: load the list now (the banner comes from it), not at the next poll.
        .onChange(of: push.priorityCard) { _, id in
            guard id != nil else { return }
            push.priorityCard = nil
            Task { await store.refresh() }
        }
        // A tab whose content went away (Bots turned off, or a section hidden on this device):
        // another tab instead of an empty one. One modifier, so this long chain stays quick for the type checker.
        .modifier(TabFallbacks(botsOn: showBotsTab, todosOn: showTodosTab, laterOn: sideShown(.later), scheduledOn: sideShown(.scheduled), tab: $tab, section: $section))
        // Clear inline search when switching tabs.
        .onChange(of: tab) { _, _ in SearchReset.shared.clear() }
        .onReceive(NotificationCenter.default.publisher(for: Notification.Name("InboxChannels"))) { _ in
            if showInboxTab { showInboxChannels = true; tab = .inbox }
        }
        .onChange(of: showInboxTab, initial: true) { _, visible in
            if !visible { showInboxChannels = false; if tab == .inbox { tab = .tasks } }
        }
        .background { keyboardShortcuts }
        // The shortcut hint after a tap on a main action with a keyboard connected (PhoneKeys.swift).
        .overlay(alignment: .bottom) { KeyHintPill().padding(.bottom, 96) }
    }

    private var withSelectionSheets: some View {
        rootTabs
        // The tab bar stays under an open chat, as in Apple's apps. It does not shrink on scroll
        // (`tabBarMinimizeBehavior`): on the closed iPhone Duo the bar lives in the side strip, and the shrunk bar left
        // two empty glass capsules under the reply box.
        .onChange(of: split) { _, on in
            // Clear inline search across a Duo fold or unfold.
            SearchReset.shared.clear()
            // Folded or unfolded: the open Duo turns with the phone, the closed one stays upright (Orientation).
            Orientation.refresh()
            if !on { beside = nil }
            // Unfolded again: the columns as the system shows them in this pose, not what folding left behind (it left
            // the list hidden, and the open Duo then showed the chat alone across the screen).
            else { columns = restingColumns }
        }
        // A task's previews belong to it: another task picked closes them.
        .onChange(of: selected) { _, _ in if beside?.preview == true { beside = nil } }
        // Opening a task goes full width when that is the default; no open task shows the list again.
        .onChange(of: selected) { old, new in
            if new == nil || old == nil { columns = restingColumns }
        }
        .sheet(isPresented: $showNew, onDismiss: { newProject = nil; newScheduled = false }) { NewTaskView(project: newProject, startRepeat: newScheduled) { id in open(id) } }
        .modifier(ScheduledSheets(store: store, editSchedule: $editSchedule, deleteSchedule: $deleteSchedule))
    }

    private var withShareSheets: some View {
        withSelectionSheets
        .sheet(item: $openProject) { p in
            ProjectView(project: p, open: { t in
                openProject = nil
                section = chipOf(store.task(t.id)?.view ?? t.view)
                open(t.id)
            }, newTask: {
                openProject = nil
                newProject = p
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { showNew = true }
            })
            .environmentObject(store)
        }
        // Text, links or files shared from another app (TaskdeskShare): "Share to…" picks New task or one of my tasks,
        // like WhatsApp's chat picker (as on Android). A share while New task is open goes into it (NewTaskView).
        .onChange(of: store.shared, initial: true) { _, s in
            guard s != nil, !showNew, !showShare else { return }
            showSettings = false; showLogins = false; showVault = false; showMac = false
            tab = .tasks
            showShare = true
        }
        .sheet(isPresented: $showShare, onDismiss: {
            let then = afterShare
            afterShare = nil
            if let then { then() } else if store.shared != nil { store.dropShared() }
        }) {
            if let s = store.shared {
                SharePicker(share: s, newTask: {
                    afterShare = { showNew = true }
                    showShare = false
                }, into: { id in
                    store.sharedInto = Store.SharedInto(task: id, draft: s)
                    store.shared = nil
                    afterShare = {
                        section = chipOf(store.task(id)?.view ?? .input)
                        open(id)
                    }
                    showShare = false
                }, cancel: { showShare = false })
                .environmentObject(store)
            }
        }
    }

    private var withSheets: some View {
        withShareSheets
        .modifier(ChatDelete(task: $deleting, store: store) { id in
            if selected == id { selected = nil }
        })
        .onChange(of: store.droppedTaskId) { _, id in
            if let id, selected == id { selected = nil }
        }
        .sheet(isPresented: $showSettings) { SettingsView() }
        // Add server… (the pairing screen as a sheet), and another server becoming current (the switcher, Settings ›
        // Server): the open task and the page beside it were the old server's. One modifier, so this long chain stays
        // quick for the type checker.
        .modifier(ServerSwitchEffects(store: store, current: store.pairing?.id, addServer: $addServer) {
            if selected != nil { selected = nil }
            if beside != nil { beside = nil }
        })
        .fullScreenCover(isPresented: $showBrowser) { if let api = store.api { LiveBrowserView(api: api, url: browserURL) } }
        .sheet(isPresented: $showLogins) { NavigationStack { LoginsView().toolbar { ToolbarItem(placement: .confirmationAction) { Button(tr("Done")) { showLogins = false } } } } }
        .sheet(isPresented: $showVault) { NavigationStack { VaultView().toolbar { ToolbarItem(placement: .confirmationAction) { Button(tr("Done")) { showVault = false } } } } }
        .sheet(isPresented: $showMac) { NavigationStack { MacView().toolbar { ToolbarItem(placement: .confirmationAction) { Button(tr("Done")) { showMac = false } } } } }
        .sheet(item: $editingTodo) { e in TodoEditor(entry: e, openTask: { id in openFromTodo(id) }).environmentObject(store) }
        .sheet(isPresented: $newTodo) { TodoEditor(entry: nil, defaultGroup: todoFilter == "all" ? nil : todoFilter).environmentObject(store) }
    }

    private func saveLast() {
        guard Self.reopenTried, !LastOpen.off else { return }
        LastOpen.save(task: selected, tab: tab.rawValue)
    }

    /// A cold start within the hour: the tab and the chat that were open, over the saved list. Not when a tapped
    /// notification or link already opened something, and only once the list knows whether the task still exists.
    private func reopenLast() {
        guard !Self.reopenTried else { return }
        guard !LastOpen.off else { Self.reopenTried = true; return }
        // No list yet (no saved copy): wait for the first one from the server (onChange of fetched).
        guard store.fetched else { return }
        Self.reopenTried = true
        guard selected == nil, push.openTask == nil, !push.openTodos,
              let last = LastOpen.restore(LastOpen.load(), exists: { store.task($0) != nil }) else { return }
        if let id = last.task {
            section = chipOf(store.task(id)?.view ?? .input)
            open(id)
        } else if let t = last.tab.flatMap(MainTab.init(rawValue:)) {
            tab = t == .todos || t == .issues ? todosTab : (t == .bots && !botsOn || t == .inbox && !showInboxTab) ? .tasks : t
        }
    }

    /// A keyboard on an iPad: ⌘1–⌘4 switch the tabs in their order, ⌘R loads again. Holding ⌘ lists them (the
    /// buttons' titles). Invisible buttons only carry the shortcuts; the tabs and the list stay the way to reach the same.
    private var keyboardShortcuts: some View {
        let todosKey: KeyEquivalent = showBotsTab ? "3" : "2"
        let inboxKey: KeyEquivalent = showBotsTab && showTodosTab ? "4" : (showBotsTab || showTodosTab ? "3" : "2")
        let settingsKey: KeyEquivalent = !showInboxTab ? inboxKey : (showBotsTab && showTodosTab ? "5" : (showBotsTab || showTodosTab ? "4" : "3"))
        return Group {
            Button(tr("Chats")) { tab = .tasks }.keyboardShortcut("1")
            if showBotsTab { Button(tr("Bots")) { tab = .bots }.keyboardShortcut("2") }
            if showTodosTab { Button(tr("To-dos")) { tab = todosTab }.keyboardShortcut(todosKey) }
            if showInboxTab { Button(tr("Inbox")) { tab = .inbox }.keyboardShortcut(inboxKey) }
            Button(tr("Settings")) { tab = .settings }.keyboardShortcut(settingsKey)
            Button(tr("Refresh")) { Task { await store.refresh() } }.keyboardShortcut("r")
            // The web's main keys (PhoneKeys.swift, web/phonekeys.cases.json); a chat's own keys are TaskDetailView's.
            // ⌘N is the list's New task button.
            KeyCommands(ids: ["tasks.new", "tasks.next", "tasks.previous", "task.undo", "taskdesk.settings"], except: ["⌘N"]) { id, _ in key(id) }
        }
        .opacity(0).allowsHitTesting(false).accessibilityHidden(true)
    }

    /// A key of the list's (PhoneKeys): New task, J/K through the open list, Undo of the last decision, Settings.
    private func key(_ id: String) {
        switch id {
        case "tasks.new":
            tab = .tasks
            showNew = true
        case "tasks.next", "tasks.previous":
            tab = .tasks
            if let to = PhoneKeys.step(list.map(\.id), open: selected, by: id == "tasks.next" ? 1 : -1) { open(to) }
        case "task.undo":
            guard let f = store.flash, let u = f.undo else { return }
            store.flash = nil
            u()
            if let id = f.reopen { openFromFlash(id) }
        case "taskdesk.settings":
            tab = .settings
        default: break
        }
    }

    /// New priority cards: the newest one not on screen gets the heads-up; one already shown goes once it is answered.
    private func noticeCards(_ keys: [CardKey]) {
        guard store.fetched else { return }
        if let h = headsUp, !keys.contains(where: { $0.id == h }) { headsUp = nil }
        guard let seen = seenCards else { seenCards = Set(keys); return }
        seenCards = seen.union(keys)
        // Not for the task I look at right now.
        guard let card = keys.first(where: { !seen.contains($0) && !(tab == .tasks && selected == $0.id) }) else { return }
        headsUp = card.id
        Haptics.warning()
    }

    /// The RecordingPill's line: the task's title, or New task.
    private func recordingTitle(_ box: String) -> String {
        if box == DictationJobs.newTask { return tr("New chat") }
        return store.task(box).map { IssueKey.split($0.title).title } ?? tr("Reply")
    }

    /// A tap on the RecordingPill: its box opens again, with the recording bar in it.
    private func openRecording(_ box: String) {
        showSettings = false
        if box == DictationJobs.newTask { showNew = true; return }
        showNew = false
        if let t = store.task(box) { section = chipOf(t.view) }
        open(box)
    }

    /// ✓ in the RecordingPill: as the recording bar's ✓, the text goes into its box (the saved draft, or the next New
    /// task's text, until a screen shows it).
    private func finishRecording(_ box: String) {
        let st = store
        if box == DictationJobs.newTask {
            VoiceRecorder.shared.stopToBox(box, before: st.newTaskDraft ?? "", api: st.api) { said in
                st.newTaskDraft = LiveSpeech.join(st.newTaskDraft ?? "", said)
            }
        } else {
            VoiceRecorder.shared.stopToBox(box, before: Drafts.get(box), api: st.api) { said in
                Drafts.set(box, LiveSpeech.join(Drafts.get(box), said))
            }
        }
    }

    /// Undo's or Next's task from the note after a decision (the list's bar or the open task's pill).
    private func openFromFlash(_ id: String) {
        guard store.task(id) != nil else { return }
        section = .input
        open(id)
    }

    /// The server browser's live view from the Chats bar: beside the list on two columns, else full screen.
    private func openBrowser() {
        if split { beside = Beside(url: nil, fromTask: false) } else { browserURL = nil; showBrowser = true }
    }

    private func open(_ id: String) {
        tab = .tasks
        selected = id
        // A task picked while the browser was opened from the list: its chat comes back to the detail column.
        if beside?.fromTask == false { beside = nil }
    }

    /// Tasks: one standard split view for every width. Two columns on a wide screen (the open Duo, an iPad; partly
    /// folded, the system keeps them clear of the fold); on a narrow one (an iPhone, the closed Duo, a narrow iPad
    /// window) the system collapses it to one page with the chat pushed over the list.
    /// Never two different navigation views swapped by width: every swap threw away the bars that own the chat's
    /// buttons, and on the Duo those buttons were left behind as empty glass circles (docs/cards.md).
    private var tasksPage: some View {
        NavigationSplitView(columnVisibility: $columns, preferredCompactColumn: compactColumn) {
            leftPage
                .animation(.snappy, value: beside)
                // Room for two-line titles; partly folded, the system moves the columns clear of the fold.
                .navigationSplitViewColumnWidth(min: 320, ideal: 400)
        } detail: {
            rightPage
                .animation(.snappy, value: beside)
        }
        // The system's own style and sidebar button, as Apple asks for the iPhone Duo: on the open Duo held upright (and an
        // iPad in portrait) the list lies over the chat and goes away once a chat is picked; held across, the two
        // columns sit side by side. A fixed `.balanced` kept the narrow columns side by side upright too, and a button of
        // our own in place of the system's showed in some poses only (it had to move into ⋯ on the side strip).
        .navigationSplitViewStyle(.automatic)
        // After a decision that left a task (archive, reminder, a sent answer), with Undo where it can be taken back.
        // In the list at the bottom. An open task shows it itself, as a small pill in its title line (TaskDetailView's
        // topic bar), so it never lies over the top bar's buttons or a card's options.
        .overlay(alignment: .bottom) {
            ZStack(alignment: .bottom) {
            if let f = store.flash, !taskOpen {
                FlashBar(flash: f, undo: {
                    HardwareKeyboard.shared.tapped("undo")
                    store.flash = nil
                    f.undo?()
                    if let id = f.reopen { openFromFlash(id) }
                }, next: {
                    store.flash = nil
                    if let id = f.next { openFromFlash(id) }
                })
                .padding(.bottom, 16).padding(.horizontal, 16)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            }
            .animation(.snappy, value: store.flash)
        }
    }

    /// The left page: the list, or the chat while the browser it opened is on the right page.
    @ViewBuilder private var leftPage: some View {
        if let b = beside, b.fromTask, let id = selected {
            detail(id)
                .environment(\.browserBeside, { url in beside = Beside(url: url, fromTask: true) })
                .environment(\.previewBeside, { url in beside = Beside(url: url, fromTask: true, preview: true) })
                .transition(.move(edge: .trailing))
        } else {
            decorated(ScrollViewReader { proxy in
                List(selection: $selected) { rows }
                    // Simulator shots: `-demoScrollTiles 1` scrolls to the Later · Scheduled · Archived tiles once the list is there.
                    .onChange(of: store.fetched, initial: true) { _, got in
                        guard got, UserDefaults.standard.bool(forKey: "demoScrollTiles") else { return }
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { proxy.scrollTo(Self.tilesId, anchor: .bottom) }
                    }
                    .onChange(of: section) { _, s in
                        // A tile page (Later, Scheduled, Archived) is the same list, so it kept Chats' scroll (the tiles are
                        // at its end) and opened somewhere in the middle: it starts at its top, the newest first.
                        if s != .input {
                            if let top = topRow { DispatchQueue.main.async { proxy.scrollTo(top, anchor: .top) } }
                            return
                        }
                        guard backToTiles else { return }
                        backToTiles = false
                        DispatchQueue.main.async { proxy.scrollTo(Self.tilesId, anchor: .bottom) }
                    }
            })
                // The list's status (old copy, offline, an error, a slow update) stays out of the rows, so they never move.
                .safeAreaInset(edge: .bottom, spacing: 0) { statusBar }
                .task(id: store.updating) {
                    // "Updating…" only when it takes a while: a quick update shows nothing.
                    guard store.updating else { if slowUpdate { slowUpdate = false }; return }
                    try? await Task.sleep(for: .seconds(1))
                    if store.updating && !Task.isCancelled { slowUpdate = true }
                }
                .environment(\.browserBeside, split ? { url in beside = Beside(url: url, fromTask: false) } : nil)
                .transition(.move(edge: .leading))
        }
    }

    /// The right page: the open task's chat, or the server browser.
    @ViewBuilder private var rightPage: some View {
        if let b = beside, b.preview, let id = selected {
            // A new Beside each time the agent opens a page or writes its file again (a newer `at`): a fresh page,
            // so the same address shows its newest version (server/previewwatch.ts).
            PreviewPane(taskId: id, start: b.url, onClose: { beside = nil })
                .id(b.id)
                .transition(.move(edge: .trailing))
        } else if let b = beside, !b.preview, let api = store.api {
            LiveBrowserView(api: api, url: b.url, taskId: b.fromTask ? selected : nil, onClose: { beside = nil }, inline: true)
                .id(b.fromTask ? selected : nil)
                .id(b.id)
                .transition(.move(edge: .trailing))
        } else {
            // The detail column has its own bar; no stack of ours inside it.
            Group {
                if let id = selected {
                    detail(id)
                        // One page: our own back button instead of the system's. On the iPhone Duo (iOS 27.1) the
                        // system's back button, made when the split view first collapses after an unfolded launch,
                        // stays an empty glass circle at the bottom instead of going to the side strip; bar buttons
                        // of our own always go there (scripts/duo-poses.sh checks it).
                        .navigationBarBackButtonHidden(!split)
                        .toolbar {
                            if !split {
                                ToolbarItem(placement: .topBarLeading) {
                                    Button { selected = nil } label: { Label(onTilePage ? pageTitle(section) : tr("Chats"), systemImage: "chevron.backward") }
                                        .keyboardShortcut("[", modifiers: .command)
                                }
                            }
                        }
                } else {
                    ContentUnavailableView(tr("No chat open"), systemImage: "rectangle.stack", description: Text(tr("Pick a chat on the left.")))
                        .background(Palette.bg)
                }
            }
            .environment(\.browserBeside, split ? { url in beside = Beside(url: url, fromTask: true) } : nil)
            .environment(\.previewBeside, split ? { url in beside = Beside(url: url, fromTask: true, preview: true) } : nil)
            .transition(.move(edge: .leading))
        }
    }

    /// Your to-dos: the To-dos tab.
    private var todosList: some View {
        List { todoRows }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(Palette.bg)
            .listRowSpacing(8)
            .refreshable { await store.refresh() }
            .navigationTitle(tr("To-dos"))
            // New to-do sits where New task sits on the Tasks page: top right in the bar (on the closed iPhone Duo
            // the system moves it into the side strip), not as a row in the list.
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { newTodo = true } label: { Label(tr("New to-do"), systemImage: "plus") }
                        .keyboardShortcut("n")
                }
            }
    }

    /// The Bots tab (docs/bots.md): the Bots board with filtering, folder tree and actions, Hire a Bot, and Ended Bots.
    private var botsPage: some View {
        BotsBoardView(ended: endedBots, openBot: openBot)
    }

    /// The archived Bots (they no longer wake up); the task list always carries Bots (server/tasklist.ts inActiveList).
    private var endedBots: [TaskItem] { store.archived.filter { $0.bot != nil } }

    /// A Bot's chat, from the Bots tab: in Chats, over the Chats page (not a tile page).
    private func openBot(_ id: String) {
        section = .input
        open(id)
    }

    private func detail(_ id: String) -> some View {
        TaskDetailView(taskId: id, close: { beside = nil; selected = split ? neighbour(of: id) : nil }, next: { openNext(after: id) }, openTask: { openFromFlash($0) }).id(id)
    }

    /// "Open the next task" is on (Settings): after answering a task the next one in Needs input opens (the newest other one), else back to the list.
    private func openNext(after id: String) {
        let next = store.nextNeedsYou(after: id)
        section = .input
        if let next { open(next.id) } else { selected = nil; beside = nil }
    }

    /// iPad: the task that opens when the open one leaves the list (a reminder, archive): the next row, else the one above.
    private func neighbour(of id: String) -> String? {
        let l = list
        let rest = l.filter { $0.id != id }
        guard let i = l.firstIndex(where: { $0.id == id }) else { return rest.first?.id }
        return (i < rest.count ? rest[i] : rest.last)?.id
    }

    @ViewBuilder private var rows: some View {
        // Transition banner while the pairing is over Tailscale; remove with the Tailscale code (TAS-298).
        if let text = ServerInfo.tailscaleNotice(tailscale: store.pairing?.overTailscale == true) {
            TailscaleNote(text: text)
                .id("list-top-note")
                .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 6, trailing: 0))
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
        }
        if store.shadowing {
            // No list with a known viewer yet. A saved list stays visible while it updates.
            ForEach(0 ..< 8, id: \.self) { i in
                TaskRowSkeleton(index: i)
                    .listRowBackground(Palette.surface)
                    .listRowInsets(EdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 14))
            }
            .transition(.opacity)
        } else {
            listRows
        }
    }

    /// "Updating…" waited a second: the update is slow enough to say so.
    @State private var slowUpdate = false

    /// What the status bar says (nil: nothing); one value, so the bar fades between them instead of jumping.
    private enum Status: Equatable { case stale(Date), updating, offline(Date?), error(String) }
    private var status: Status? {
        // The shadow rows say it already; the list's bar at the bottom shows the note after a decision instead.
        if store.shadowing || (store.flash != nil && !taskOpen) { return nil }
        if !store.offline, let since = store.staleSince() { return .stale(since) }
        if store.updating { return slowUpdate ? .updating : nil }
        if store.offline { return .offline(store.staleSince()) }
        if let err = store.error { return .error(err) }
        return nil
    }

    /// The list's status above the tab bar, over the list's end (a safe area inset): it never pushes the rows.
    private var statusBar: some View {
        ZStack {
            switch status {
            case .stale(let since)?: StaleNote(since: since).transition(.opacity)
            case .updating?:
                Label(tr("Updating…"), systemImage: "arrow.triangle.2.circlepath").font(.footnote).foregroundStyle(Palette.inkMuted)
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(Palette.surfaceStrong, in: Capsule())
                    .transition(.opacity)
            case .offline(let since)?: OfflineNote(since: since).transition(.opacity)
            case .error(let err)?:
                Label(err, systemImage: "exclamationmark.circle").font(.footnote).foregroundStyle(Palette.danger)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .background(Palette.surfaceStrong, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .transition(.opacity)
            case nil: EmptyView()
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, status == nil ? 0 : 8)
        .animation(.snappy, value: status)
    }

    @ViewBuilder private var listRows: some View {
        if list.isEmpty && store.loaded && !store.updating {
            Text(empty).font(.subheadline).foregroundStyle(Palette.inkFaint).frame(maxWidth: .infinity).padding(.vertical, 40)
                .listRowBackground(Color.clear).listRowSeparator(.hidden)
        }
        // First load (no list from the server yet, also while the app retries): shadow rows in the shape of task cards.
        if list.isEmpty && !store.fetched && (store.updating || store.error == nil) {
            ForEach(0 ..< 6, id: \.self) { i in
                TaskRowSkeleton(index: i)
                    .listRowBackground(Palette.surface)
                    .listRowInsets(EdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 14))
            }
            .transition(.opacity)
        }
        if !offers.isEmpty {
            Section { ForEach(offers) { t in row(t) } } header: {
                Label("\(tr("Waiting for you to take over")) · \(offers.count)", systemImage: "arrow.right.circle.fill")
                    .font(.footnote.weight(.semibold)).foregroundStyle(Palette.info).accessibilityAddTraits(.isHeader)
            }
        }
        if !pins.isEmpty { Section { ForEach(pins) { t in row(t) } } header: { listHead(tr("Pinned"), pins.count) } }
        if section == .workflows {
            scheduledRows
        } else if Projects.shows(store.projects) {
            // Sorted by projects (the person's choice on the computer): one section per project, then the chats in none.
            projectRows(section == .input ? unpinned(store.needsInput) + unpinned(store.working) : unpinned(store.list(section)))
            if section == .archived {
                Color.clear.frame(height: 0).listRowBackground(Color.clear).listRowSeparator(.hidden)
                    .task { await store.loadArchive(first: true) }
            }
            if section == .input { viewTiles }
        } else if section == .input {
            nowRows
            viewTiles
        } else {
            let rest = unpinned(store.list(section))
            if !rest.isEmpty {
                // One section, with a head only under Pinned: it is never made anew when the pins come or go.
                Section { ForEach(rest) { t in row(t) }; ArchiveMore(section: section) } header: { if !pins.isEmpty || !offers.isEmpty { listHead(tr("Chats"), rest.count) } }
            }
            if section == .archived {
                // The archive comes in pages (Store.loadArchive): the first when it opens, the next at its end.
                Color.clear.frame(height: 0).listRowBackground(Color.clear).listRowSeparator(.hidden)
                    .task { await store.loadArchive(first: true) }
            }
        }
    }

    /// The list in the person's projects (Projects.swift, the rules of web/projects.ts): a head per project that folds it
    /// (kept on this device) with its menu (Open project, New task in it), then the chats in no project. Active shows
    /// empty projects too, so their New task stays in reach.
    @ViewBuilder private func projectRows(_ chats: [TaskItem]) -> some View {
        let byId = Dictionary(chats.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let folded = foldedProjects.split(separator: "|").map(String.init)
        let sections = Projects.sections(chats, store.projects, folded: folded, showEmpty: section == .input)
        ForEach(sections, id: \.projectId) { sec in
            Section {
                ForEach(sec.ids.compactMap { byId[$0] }) { t in row(t) }
                if sec == sections.last { ArchiveMore(section: section) }
            } header: {
                if let id = sec.projectId, let p = store.projects?.project(id) {
                    projectHead(p, count: sec.count, folded: folded.contains(id))
                } else {
                    listHead(tr(Projects.noProject), sec.count)
                }
            }
            .id("project-\(sec.projectId ?? "-")")
        }
    }

    /// A project's head: a tap folds it or opens it again; the menu opens its page or starts a task in it.
    private func projectHead(_ p: ProjectsInfo.Project, count: Int, folded: Bool) -> some View {
        HStack(spacing: 6) {
            Button {
                Haptics.selection()
                withAnimation(.snappy) {
                    var set = Set(foldedProjects.split(separator: "|").map(String.init))
                    if folded { set.remove(p.id) } else { set.insert(p.id) }
                    foldedProjects = set.sorted().joined(separator: "|")
                }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).rotationEffect(.degrees(folded ? 0 : 90))
                    listHead(p.name, count)
                    Spacer(minLength: 0)
                }
                .foregroundStyle(Palette.inkMuted)
                .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .accessibilityLabel(folded ? tr("{name}, {n}, folded", ["name": p.name, "n": count]) : tr("{name}, {n}", ["name": p.name, "n": count]))
            .accessibilityHint(folded ? tr("Shows the group") : tr("Folds the group"))
            Menu {
                Button(tr("Open project"), systemImage: "folder") { openProject = p }
                Button(tr("New chat in {project}", ["project": p.name]), systemImage: "square.and.pencil") { newProject = p; showNew = true }
            } label: {
                Image(systemName: "ellipsis.circle").font(.body).foregroundStyle(Palette.inkMuted)
                    .frame(width: 32, height: 28).contentShape(Rectangle())
            }
            .accessibilityLabel(tr("Project {name}", ["name": p.name]))
        }
    }

    /// Active: what needs me on top, what works below it, each under a small head. Needs you is one section in one
    /// place whether or not something works (a task that starts or stops never makes it anew); while something works
    /// and nothing needs me it says so.
    @ViewBuilder private var nowRows: some View {
        let needs = unpinned(store.needsInput), working = unpinned(store.working)
        if !needs.isEmpty || !working.isEmpty {
            Section {
                ForEach(needs) { t in row(t) }
                if needs.isEmpty && store.loaded {
                    Text(store.multiplayer && !store.onlyMine ? tr("Nothing waits for anyone.") : tr("Nothing needs you."))
                        .font(.subheadline).foregroundStyle(Palette.inkFaint).frame(maxWidth: .infinity).padding(.vertical, 8)
                        .listRowBackground(Palette.surface)
                }
            } header: { listHead(tr("Needs you"), needs.count) }
        }
        if !working.isEmpty {
            Section { ForEach(working) { t in row(t) } } header: { listHead(tr("Working"), working.count) }
        }
    }

    /// The tile row's id (the shots scroll to it).
    static let tilesId = "view-tiles"

    /// The first row the list shows (what a tile page scrolls to when it opens), in the order of `rows`; nil while
    /// there is none (shadow rows, an empty page).
    private var topRow: String? {
        if ServerInfo.tailscaleNotice(tailscale: store.pairing?.overTailscale == true) != nil { return "list-top-note" }
        if store.shadowing { return nil }
        if let t = offers.first { return t.id }
        if let t = pins.first { return t.id }
        if Projects.shows(store.projects) {
            let folded = foldedProjects.split(separator: "|").map(String.init)
            let first = Projects.sections(unpinned(store.list(section)), store.projects, folded: folded, showEmpty: false).first
            return first.map { "project-\($0.projectId ?? "-")" }
        }
        return unpinned(store.list(section)).first?.id
    }

    /// The page title of a tile page (and of Chats).
    private func pageTitle(_ s: Section4) -> String {
        switch s {
        case .reminders: return tr("Later")
        case .workflows: return tr("Scheduled")
        case .archived: return tr("Archived")
        default: return tr("Chats")
        }
    }

    /// The end of Chats: one row of tiles (Later · Scheduled · Archived, respecting Settings › App › Sidebar), each opens its page
    /// (the views that were the segments). A tile's count hides at 0; the tile stays.
    private var viewTiles: some View {
        let showLater = sideShown(.later)
        let showScheduled = sideShown(.scheduled)
        return Section {
            HStack(spacing: 0) {
                if showLater {
                    viewTile(.reminders, icon: "clock", count: store.reminders.count)
                    Divider().frame(height: 40)
                }
                if showScheduled {
                    viewTile(.workflows, icon: "calendar", count: store.workflows.count, dot: store.workflows.contains(where: \.needsYou))
                    Divider().frame(height: 40)
                }
                viewTile(.archived, icon: "archivebox", count: archiveCount, loading: readingArchive && archiveCount == nil)
            }
            .listRowInsets(EdgeInsets())
            .listRowBackground(Palette.surface)
            .listRowSeparator(.hidden)
            // Read the tile separately from the paged list, including after an archive, undo, or server switch.
            .task(id: ArchiveCountKey(pairing: store.pairing, ids: store.archived.map(\.id), offline: store.offline)) {
                archiveCounts = nil
                readingArchive = false
                guard !store.offline, let api = store.api, store.pairing?.isDemo != true else { return }
                readingArchive = true
                let result = try? await api.archiveCounts()
                guard !Task.isCancelled else { return }
                archiveCounts = result
                readingArchive = false
            }
        }
        .id(Self.tilesId)
    }

    private struct ArchiveCountKey: Equatable {
        var pairing: Pairing?
        var ids: [String]
        var offline: Bool
    }

    private func viewTile(_ s: Section4, icon: String, count: Int?, dot: Bool = false, loading: Bool = false) -> some View {
        let name = pageTitle(s)
        return Button {
            Haptics.selection()
            withAnimation(.snappy) { section = s }
        } label: {
            VStack(spacing: 4) {
                Image(systemName: icon).font(.body.weight(.medium)).foregroundStyle(Palette.inkMuted)
                HStack(spacing: 4) {
                    Text(name).font(.footnote.weight(.semibold)).foregroundStyle(Palette.ink)
                        .lineLimit(1).minimumScaleFactor(0.8)
                    // Something on that page needs the person (a scheduled task with an open card).
                    if dot { Circle().fill(Palette.ink).frame(width: 6, height: 6) }
                }
                // The count sits under the name, so a big number never crowds the label. At 0 it hides but keeps
                // its line, so the three tiles stay aligned.
                if loading {
                    Skeleton(width: 24, height: 12)
                } else {
                    Text(count.map { String($0) } ?? " ").font(.footnote.monospacedDigit()).foregroundStyle(Palette.inkFaint)
                        .lineLimit(1).minimumScaleFactor(0.7)
                        .opacity((count ?? 0) > 0 ? 1 : 0)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 84)
            .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityLabel((count ?? 0) > 0 ? tr("{name}, {n}", ["name": name, "n": count ?? 0]) : name)
        .accessibilityHint(dot ? tr("needs you") : "")
    }

    /// The Bots by company (`bot.company`, the web's sideGroups): one group without names while no Bot has a company,
    /// else Personal (the assistant), the companies A-Z, then Other.
    static func botGroups(_ bots: [BotStats]) -> [(name: String, bots: [BotStats])] {
        guard !bots.isEmpty else { return [] }
        let company = { (b: BotStats) in (b.bot.company ?? "").trimmingCharacters(in: .whitespaces) }
        // "Personal": the person's own matters; these Bots group with the assistant.
        let personal = { (b: BotStats) in company(b).lowercased() == "personal" }
        let plain = bots.filter { !$0.isFixed }
        let named: [String] = plain.filter { !personal($0) }.map(company).filter { !$0.isEmpty }
        let names: [String] = Set(named).sorted { $0.localizedCompare($1) == .orderedAscending }
        if names.isEmpty && !plain.contains(where: personal) { return [("", bots)] }
        var groups: [(name: String, bots: [BotStats])] = []
        let mine: [BotStats] = bots.filter { $0.isFixed } + plain.filter(personal)
        groups.append(("Personal", mine))
        for n in names {
            let inCompany: [BotStats] = plain.filter { company($0) == n }
            groups.append((n, inCompany))
        }
        let other: [BotStats] = plain.filter { company($0).isEmpty }
        groups.append(("Other", other))
        return groups.filter { !$0.bots.isEmpty }
    }

    /// A group's name as shown: Personal and Other in the app's language, a company as written.
    static func groupName(_ name: String) -> String { name == "Personal" || name == "Other" ? tr(name) : name }

    /// The row's cell in its group; on two columns the task open in the detail column is shaded.
    private func rowCard(_ id: String) -> some View {
        (split && selected == id ? Palette.surfaceStrong : Palette.surface)
    }

    /// A grouped section's head, as in iOS Settings: small capitals above the rounded group.
    private func listHead(_ title: String, _ n: Int) -> some View {
        Text("\(title) · \(n)").font(.footnote.weight(.medium)).foregroundStyle(Palette.inkMuted)
            .accessibilityAddTraits(.isHeader)
    }

    /// To-dos ticked here that the server's list does not show yet: they leave at once.
    @State private var ticked: Set<String> = []
    @State private var showDone = false
    /// The to-do the editor shows (nil: closed); `newTodo` opens it empty.
    @State private var editingTodo: TodoEntry?
    @State private var newTodo = false
    /// The group filter of the to-do list ("all" or a group id), on this device.
    @AppStorage("todoGroupFilter") private var todoFilter = "all"
    /// Folded headings of the to-do list (Overdue, Today, …), "|"-separated, on this device.
    @AppStorage("todoFoldedBuckets") private var foldedBuckets = ""
    /// By due date (default) or by priority (web/todos.ts `todos:by`), on this device.
    @AppStorage("todoGroupBy") private var todoBy = "due"

    /// Your to-dos (docs/todos.md): group chips, then the open ones under Overdue, Today, Next 7 days, Later, No date;
    /// a tap opens the editor, the box ticks it. Done (folded): the ticked ones, one tap brings one back.
    @ViewBuilder private var todoRows: some View {
        let all = store.todoEntries.filter { !ticked.contains($0.id) }
        let rows = all.filter { todoFilter == "all" || $0.group == todoFilter }
        TodoGroupChips(filter: $todoFilter)
            .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
            .listRowBackground(Color.clear).listRowSeparator(.hidden)
        let now = Date()
        let byPrio = todoBy == "priority"
        if !rows.isEmpty {
            Picker(tr("Group the to-dos"), selection: Haptics.ticking($todoBy)) {
                Text(tr("By due date")).tag("due")
                Text(tr("By priority")).tag("priority")
            }
            .pickerStyle(.segmented)
            .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
            .listRowBackground(Color.clear).listRowSeparator(.hidden)
        }
        // Each to-do's heading worked out once, not once per heading.
        let bucketOf = Dictionary(rows.map { ($0.id, byPrio ? TodoRules.prioBucket($0.priority) : TodoRules.bucket($0.due, now: now)) }, uniquingKeysWith: { a, _ in a })
        ForEach(byPrio ? TodoRules.prioBuckets : TodoRules.buckets, id: \.self) { b in
            let inB = rows.filter { bucketOf[$0.id] == b }
            if !inB.isEmpty {
                let folded = foldedBuckets.split(separator: "|").contains { $0 == b }
                Button {
                    withAnimation(.snappy) {
                        var set = Set(foldedBuckets.split(separator: "|").map(String.init))
                        if folded { set.remove(b) } else { set.insert(b) }
                        foldedBuckets = set.sorted().joined(separator: "|")
                    }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).rotationEffect(.degrees(folded ? 0 : 90))
                        Text(tr(b).uppercased(with: L10n.shared.locale)).font(.caption.weight(.semibold))
                        if folded { Text("\(inB.count)").font(.caption) }
                        Spacer()
                    }
                    .foregroundStyle(b == "Overdue" || b == "Urgent" ? Palette.danger : Palette.inkFaint)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(folded ? tr("{name}, {n}, folded", ["name": tr(b), "n": inB.count]) : tr(b))
                .accessibilityAddTraits(.isHeader)
                .listRowInsets(EdgeInsets(top: 10, leading: 20, bottom: 0, trailing: 16))
                .listRowBackground(Color.clear).listRowSeparator(.hidden)
                if !folded { ForEach(inB) { r in todoRow(r) } }
            }
        }
        let doneOwn = store.doneOwnTodos.filter { todoFilter == "all" || $0.group == todoFilter }
        let doneCards = todoFilter == "all" ? store.doneTodos : []
        let doneCount = doneOwn.count + doneCards.count
        if doneCount > 0 {
            Button {
                withAnimation(.snappy) { showDone.toggle() }
            } label: {
                HStack(spacing: 6) {
                    Text(tr("Done {n}", ["n": doneCount])).font(.footnote.weight(.semibold))
                    Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).rotationEffect(.degrees(showDone ? 90 : 0))
                    Spacer()
                }
                .foregroundStyle(Palette.inkFaint)
            }
            .buttonStyle(.borderless)
            .accessibilityLabel(showDone ? tr("Hide done to-dos") : tr("Show done to-dos"))
            .listRowInsets(EdgeInsets(top: 10, leading: 20, bottom: 0, trailing: 16))
            .listRowBackground(Color.clear).listRowSeparator(.hidden)
            if showDone {
                ForEach(doneOwn.prefix(30)) { t in
                    let e = TodoEntry(id: "own:\(t.id)", text: t.text, notes: t.notes, due: t.due, remind: t.remind ?? [], group: t.group, at: t.at, own: t)
                    doneRow(e)
                }
                ForEach(doneCards) { r in
                    doneRow(TodoEntry(id: r.id, text: r.text, remind: [], at: 0, task: r.task, index: r.i))
                }
            }
        }
    }

    private func todoRow(_ r: TodoEntry) -> some View {
        Button { editingTodo = r } label: {
            TodoRowView(entry: r, group: store.todoGroup(r.group)) {
                Haptics.light()
                withAnimation(.snappy) { _ = ticked.insert(r.id) }
                Task {
                    await store.tickTodo(r, done: true)
                    ticked.remove(r.id)
                }
            }
        }
        .buttonStyle(.plain)
        .listRowBackground(Color.clear.raisedCard())
        .listRowSeparator(.hidden)
        .listRowInsets(EdgeInsets(top: 10, leading: 12, bottom: 10, trailing: 14))
    }

    @ViewBuilder private var flashOverlay: some View {
        ZStack(alignment: .bottom) {
            if let f = store.flash {
                FlashBar(flash: f, undo: {
                    HardwareKeyboard.shared.tapped("undo")
                    store.flash = nil
                    f.undo?()
                    if let id = f.reopen { openFromFlash(id) }
                }, next: {
                    store.flash = nil
                    if let id = f.next { openFromFlash(id) }
                })
                .padding(.bottom, 16).padding(.horizontal, 16)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.snappy, value: store.flash)
    }

    private func openFromTodo(_ id: String) {
        if let t = store.task(id) {
            section = chipOf(t.view)
        } else {
            section = .input
            Task { await store.ensureTask(id) }
        }
        open(id)
    }

    private func doneRow(_ r: TodoEntry) -> some View {
        TodoRowView(entry: r, group: store.todoGroup(r.group), done: true) {
            Haptics.light()
            Task { await store.tickTodo(r, done: false) }
        }
        .listRowBackground(Color.clear.raisedCard())
        .listRowSeparator(.hidden)
        .listRowInsets(EdgeInsets(top: 10, leading: 12, bottom: 10, trailing: 14))
    }

    private func decorated(_ list: some View) -> some View {
        list
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background(Palette.bg)
            .environment(\.defaultMinListRowHeight, 56)
            .refreshable { store.projectsDue(); await store.refresh() }
            .navigationTitle(pageTitle(section))
            .navigationBarTitleDisplayMode(onTilePage ? .inline : .large)
            .toolbar {
                if onTilePage {
                    // A tile page (Later, Scheduled, Archived): back to Chats.
                    ToolbarItem(placement: .topBarLeading) {
                        Button {
                            Haptics.selection()
                            backToTiles = true
                            withAnimation(.snappy) { section = .input }
                        } label: { Label(tr("Chats"), systemImage: "chevron.backward") }
                    }
                } else if store.servers.count > 1 {
                    // Two or more saved servers: the current one's name, a tap lists them all (switch, Add server…).
                    ToolbarItem(placement: .topBarLeading) { serverSwitcher }
                }
                if !onTilePage && ListFilterMenu.shown(store) {
                    // Whose chats show and how they sort, like the desktop sidebar's filter (web/SideSort.tsx).
                    ToolbarItem(placement: .topBarTrailing) { ListFilterMenu() }
                }
                if store.hasBrowser && !onTilePage {
                    // The server browser's live view (no tab of its own): beside the list on two columns, else full screen.
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { openBrowser() } label: { Label(tr("Server browser"), systemImage: "globe") }
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { HardwareKeyboard.shared.tapped("new"); showNew = true } label: { Label(tr("New chat"), systemImage: "square.and.pencil") }
                        .keyboardShortcut("n")
                }
            }
    }

    /// The server switcher (only with two or more saved servers): the current server with a chevron; its menu lists the
    /// saved servers (the current one ticked) and Add server…. Reads `store.servers` and `store.pairing`, which change
    /// only on a pair, switch or remove (no poll sets them).
    private var serverSwitcher: some View {
        let list = store.servers
        let labels = Servers.labels(list)
        let current = store.pairing?.id
        let name = list.firstIndex { $0.id == current }.map { labels[$0] } ?? tr("Server")
        return Menu {
            ForEach(Array(list.enumerated()), id: \.element.id) { i, s in
                Button {
                    if s.id != current { store.switchServer(s.id) }
                } label: {
                    if s.id == current { Label(labels[i], systemImage: "checkmark") } else { Text(labels[i]) }
                }
            }
            Divider()
            Button { addServer = true } label: { Label(tr("Add server…"), systemImage: "plus") }
        } label: {
            HStack(spacing: 4) {
                Text(name).font(.subheadline.weight(.semibold)).lineLimit(1).frame(maxWidth: 160, alignment: .leading)
                Image(systemName: "chevron.down").font(.caption2.weight(.bold))
            }
            .foregroundStyle(Palette.ink)
            .accessibilityLabel(tr("Server: {name}", ["name": name]))
            .accessibilityHint(tr("Switch to another server"))
        }
    }


    #if DEBUG
    /// Simulator walkthroughs: `-demoSection reminders|workflows|archived` (a tile page; `working` is Chats), `-demoTab bots`,
    /// `-demoScrollTiles 1` (Chats scrolled to the tiles), `-demoOpen <taskId>`, `-demoNew 1`, `-demoSettings 1`, `-demoLogins 1`, `-demoMine 1`,
    /// `-demoInApp 1 -demoTab issues` (the Issues tab on the in-app demo, `-demoIssue <key>` opens one),
    /// `-demoBrowser <url>` (the server browser's live view on that page), `-demoInAppLink <url>` (a link in the in-app
    /// browser, InAppBrowser.swift) (debug builds only).
    private func demo() {
        let d = UserDefaults.standard
        if let s = d.string(forKey: "demoSection"), let v = Section4.allCases.first(where: { "\($0)" == s }) { if v == .todos { tab = todosTab } else { section = chipOf(v) } }
        if let id = d.string(forKey: "demoOpen") {
            // With `-demoInApp 1` the in-app demo becomes the current server further down, and a server switch closes the
            // open chat (ServerSwitchEffects): open it once the demo is current and has the task (SHOTS_ONLY=store).
            if d.bool(forKey: "demoInApp"), store.pairing?.isDemo != true {
                Task {
                    for _ in 0..<40 where store.pairing?.isDemo != true || store.task(id) == nil { try? await Task.sleep(for: .milliseconds(250)) }
                    try? await Task.sleep(for: .milliseconds(300))
                    section = chipOf(store.task(id)?.view ?? .input)
                    open(id)
                }
            } else { open(id) }
        }
        // `-demoShare <text>` (with `-demoShareFile <path>`): "Share to…" as after a share from another app; `-demoShareInto
        // <task id>` then picks that task (SHOTS_ONLY=share).
        if let text = d.string(forKey: "demoShare"), store.shared == nil {
            var files: [URL] = []
            if let f = d.string(forKey: "demoShareFile") {
                let to = FileManager.default.temporaryDirectory.appendingPathComponent((f as NSString).lastPathComponent)
                try? FileManager.default.removeItem(at: to)
                if (try? FileManager.default.copyItem(at: URL(fileURLWithPath: f), to: to)) != nil { files.append(to) }
            }
            let share = Store.SharedDraft(text: text, files: files)
            if let id = d.string(forKey: "demoShareInto") {
                Task {
                    try? await Task.sleep(for: .seconds(3))
                    store.sharedInto = Store.SharedInto(task: id, draft: share)
                    section = chipOf(store.task(id)?.view ?? .input)
                    open(id)
                }
            } else { store.shared = share }
        }
        // `-demoCloseWatch 1`: the open task closes when the file `demoCloseNow` turns up in the app's tmp folder, as back,
        // archive or "nothing else needs you" close it (scripts/duo-poses.sh puts it there between pose changes); the file
        // `demoTabNow` switches the tab.
        if d.bool(forKey: "demoCloseWatch"), !Self.demoWatching {
            Self.demoWatching = true
            Task {
                while true {
                    try? await Task.sleep(for: .seconds(1))
                    let f = FileManager.default.temporaryDirectory.appendingPathComponent("demoCloseNow")
                    if FileManager.default.fileExists(atPath: f.path) {
                        try? FileManager.default.removeItem(at: f)
                        selected = nil; beside = nil
                    }
                    // `demoTabNow` with a tab's name (tasks, todos, settings): that tab, as a tap on the tab bar.
                    let t = FileManager.default.temporaryDirectory.appendingPathComponent("demoTabNow")
                    if let name = try? String(contentsOf: t, encoding: .utf8) {
                        try? FileManager.default.removeItem(at: t)
                        switch name.trimmingCharacters(in: .whitespacesAndNewlines) {
                        case "todos": tab = todosTab
                        case "bots": tab = botsOn ? .bots : .tasks
                        case "settings": tab = .settings
                        default: tab = .tasks
                        }
                    }
                }
            }
        }
        if d.bool(forKey: "demoNew") { showNew = true }
        // `-demoProject <id>` (with `-demoProjects 1` on the in-app demo): that project's page once the projects are in.
        if let pid = d.string(forKey: "demoProject") {
            Task {
                for _ in 0..<40 where store.projects?.project(pid) == nil { try? await Task.sleep(for: .milliseconds(250)) }
                openProject = store.projects?.project(pid)
            }
        }
        if d.bool(forKey: "demoSettings") { tab = .settings }
        // `-demoInApp 1`: the in-app demo (Demo.swift) instead of the shots' server; `-demoTab issues`: the Issues tab
        // once the list is there (it shows only while the server has the tracker).
        if d.bool(forKey: "demoInApp"), store.pairing?.isDemo != true { store.startDemo() }
        // `-demoLogins 1`: Settings › Connectors (with Connect a service), e.g. with `-demoApp 1` (the built-in demo).
        if d.bool(forKey: "demoLogins") {
            Task { try? await Task.sleep(for: .seconds(2)); showLogins = true }
        }
        // `-demoTab bots` (or the older `-demoScrollBots 1`): the Bots tab once the person's caps say Bots are on.
        if d.string(forKey: "demoTab") == "bots" || d.bool(forKey: "demoScrollBots") {
            Task {
                for _ in 0..<40 where !botsOn { try? await Task.sleep(for: .milliseconds(250)) }
                if botsOn { tab = .bots }
            }
        }
        if d.string(forKey: "demoTab") == "issues" {
            Task {
                for _ in 0..<40 where store.issueList == nil { try? await Task.sleep(for: .milliseconds(250)) }
                tab = todosTab
            }
        }
        if let u = d.string(forKey: "demoBrowser") { browserURL = u.isEmpty ? nil : u; showBrowser = true }
        if d.object(forKey: "demoMine") != nil { store.who = d.bool(forKey: "demoMine") ? .mine : .all }
        if let s = d.string(forKey: "demoInAppLink"), let u = URL(string: s), !Self.demoLinkShown {
            Self.demoLinkShown = true
            Task { try? await Task.sleep(for: .seconds(3)); LinkOpening.present(u) }
        }
        // `-demoActions "t2:archive,t3:remind"`: list actions one after another, as a swipe would run them.
        if let list = d.string(forKey: "demoActions"), !Self.demoRan {
            Self.demoRan = true
            Task {
                for item in list.split(separator: ",") {
                    try? await Task.sleep(for: .seconds(2.5))
                    let p = item.split(separator: ":").map(String.init)
                    guard p.count == 2 else { continue }
                    if p[1] == "remind" { await store.run(p[0], "remind", body: ["until": remindIn(hours: 1)]) } else { await store.run(p[0], p[1]) }
                }
            }
        }
    }
    #endif

    #if DEBUG
    private static var demoRan = false
    private static var demoLinkShown = false
    private static var demoWatching = false
    #endif

    private func row(_ t: TaskItem) -> some View {
        // Remind is the owner's; archive / Back to Bots is also allowed for a Bot's manager and team.
        let own = store.canOwn(t)
        let canArch = store.canArchive(t)
        // The list's selection opens it: in the detail column, or pushed over the list on one page.
        return Group {
            // A link with the task's id as its value: the split view's list selection (a chevron only on one page).
            NavigationLink(value: t.id) {
                TaskRow(task: t, owner: store.isOffered(t) ? nil : store.rowOwner(t), unread: store.isUnread(t),
                        offerFrom: store.isOffered(t) ? store.personName(t.ownerOffer?.from) ?? "" : nil).equatable()
            }
        }
            .listRowBackground(store.isOffered(t) ? AnyView(OfferCard()) : AnyView(rowCard(t.id)))
            .listRowInsets(EdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 14))
            .listRowSeparator(.hidden)
            .swipeActions(edge: .trailing) {
                if !canArch {
                    EmptyView()
                } else if t.status == "archived" {
                    Button(tr("Unarchive")) { Haptics.selection(); Task { await store.run(t.id, "unarchive") } }.tint(Palette.swipeQuiet)
                } else {
                    Button(t.isWorkflow ? tr("To Scheduled") : tr("Archive##verb")) { Haptics.selection(); Task { await store.run(t.id, "archive") } }.tint(Palette.swipe)
                }
            }
            // iPad: a right click (or a long press) on a row offers what the swipes do; a pointer cannot swipe.
            // A long press (a right click on an iPad) offers Pin for everyone and, on my own tasks, what the swipes do.
            .contextMenu { rowMenu(t, own: own, canArch: canArch) }
            .swipeActions(edge: .leading) {
                if !own {
                    EmptyView()
                } else if t.isReminded {
                    Button(tr("Unremind")) { Haptics.selection(); Task { await store.run(t.id, "unremind") } }.tint(Palette.swipeQuiet)
                } else if t.status != "archived" {
                    Button(tr("Remind 1h")) {
                        Haptics.selection()
                        let until = remindIn(hours: 1)
                        Task { await store.run(t.id, "remind", body: ["until": until]) }
                        store.show(tr("Reminder set · back {when}", ["when": RemindTime.text(until)]), undoTask: t.id)
                    }.tint(Palette.swipeQuiet)
                }
            }
    }

    /// The row's menu (long press; right click on an iPad): Pin, and on my own tasks the swipe actions as buttons.
    @ViewBuilder private func rowMenu(_ t: TaskItem, own: Bool, canArch: Bool) -> some View {
        if t.status != "archived" {
            if store.isPinned(t) {
                Button(tr("Unpin"), systemImage: "pin.slash") { Haptics.selection(); Task { await store.setPin(t, false) } }
            } else {
                Button(tr("Pin"), systemImage: "pin") { Haptics.selection(); Task { await store.setPin(t, true) } }
            }
        }
        if t.status != "archived" {
            if store.isUnread(t) {
                Button(tr("Mark as read"), systemImage: "envelope.open") { Task { await store.markSeen(t, unread: false) } }
            } else {
                Button(tr("Mark as unread"), systemImage: "envelope.badge") { Task { await store.markSeen(t, unread: true) } }
            }
        }
        if own {
            if t.isReminded {
                Button(tr("Unremind"), systemImage: "bell.slash") { Task { await store.run(t.id, "unremind") } }
            } else if t.status != "archived" {
                Button(tr("Remind in 1 hour"), systemImage: "clock") {
                    let until = remindIn(hours: 1)
                    Task { await store.run(t.id, "remind", body: ["until": until]) }
                    store.show(tr("Reminder set · back {when}", ["when": RemindTime.text(until)]), undoTask: t.id)
                }
            }
        }
        if canArch {
            if t.status == "archived" {
                Button(tr("Unarchive"), systemImage: "tray.and.arrow.up") { Task { await store.run(t.id, "unarchive") } }
            } else {
                Button(t.isWorkflow ? tr("To Scheduled") : tr("Archive##verb"), systemImage: "archivebox") { Task { await store.run(t.id, "archive") } }
            }
        }
        if own {
            Button(tr("Delete"), systemImage: "trash", role: .destructive) { deleting = t }.disabled(store.offline)
        }
    }

    private func scheduledRunNow(_ taskId: String, jobId: String) {
        Haptics.selection()
        Task { await store.run(taskId, "run-job", body: ["jobId": jobId]) }
    }

    private func scheduledPause(_ taskId: String, job: TaskItem.Workflow.Job) {
        guard let jobId = job.id else { return }
        Haptics.selection()
        Task { await store.run(taskId, job.paused == nil ? "pause-job" : "resume-job", body: ["jobId": jobId]) }
    }

    @ViewBuilder private var scheduledRows: some View {
        Section {
            Button {
                newProject = nil
                newScheduled = true
                showNew = true
            } label: {
                Label(tr("New scheduled chat"), systemImage: "plus")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.ink)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .disabled(store.offline)
            .listRowBackground(Palette.surface)
        }
        let rest = unpinned(store.list(.workflows))
        if !rest.isEmpty {
            Section {
                ForEach(rest) { t in
                    let own = store.canOwn(t)
                    let jobs = t.workflow?.jobs ?? []
                    if jobs.isEmpty {
                        row(t)
                    } else {
                        ForEach(jobs.indices, id: \.self) { i in
                            let job = jobs[i]
                            scheduledJobRow(t, job: job, own: own)
                        }
                    }
                }
            }
        }
    }

    private func scheduledJobRow(_ t: TaskItem, job: TaskItem.Workflow.Job, own: Bool) -> some View {
        let name = job.title ?? job.about ?? job.prompt ?? t.rowTitle
        let isRunning = t.busy || (t.status == "working" && !t.needsYou)
        return VStack(alignment: .leading, spacing: 8) {
            NavigationLink(value: t.id) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(name).font(.body.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(2)
                    HStack(spacing: 6) {
                        if isRunning {
                            Text(tr("Running")).font(.caption.weight(.medium)).foregroundStyle(Palette.live)
                        } else if t.needsYou {
                            Text(tr("Needs you")).font(.caption.weight(.medium)).foregroundStyle(Palette.ink)
                        } else if job.paused != nil {
                            Text(tr("Paused")).font(.caption.weight(.medium)).foregroundStyle(Palette.danger)
                        }
                        Text(RepeatSchedule.cronWords(job.cron)).font(.caption).foregroundStyle(Palette.inkMuted).lineLimit(1)
                    }
                    if t.rowTitle != name {
                        Text(t.rowTitle).font(.caption).foregroundStyle(Palette.inkFaint).lineLimit(1)
                    }
                }
            }
            if own, let jobId = job.id, !store.offline {
                HStack(spacing: 14) {
                    Button(tr("Run now")) { scheduledRunNow(t.id, jobId: jobId) }
                        .disabled(isRunning)
                    Button(job.paused == nil ? tr("Pause") : tr("Resume")) { scheduledPause(t.id, job: job) }
                    Button(tr("Edit schedule")) { editSchedule = .init(taskId: t.id, jobId: jobId, cron: job.cron) }
                    Spacer(minLength: 0)
                    Button(tr("Delete"), role: .destructive) { deleteSchedule = .init(taskId: t.id, jobId: jobId) }
                }
                .buttonStyle(.borderless)
                .font(.caption.weight(.medium))
            }
        }
        .listRowBackground(rowCard(t.id))
        .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 14))
        .contextMenu {
            if own, let jobId = job.id, !store.offline {
                Button(tr("Run now"), systemImage: "play") { scheduledRunNow(t.id, jobId: jobId) }.disabled(isRunning)
                Button(job.paused == nil ? tr("Pause") : tr("Resume"), systemImage: job.paused == nil ? "pause" : "arrow.clockwise") { scheduledPause(t.id, job: job) }
                Button(tr("Edit schedule"), systemImage: "pencil") { editSchedule = .init(taskId: t.id, jobId: jobId, cron: job.cron) }
                Button(tr("Delete"), systemImage: "trash", role: .destructive) { deleteSchedule = .init(taskId: t.id, jobId: jobId) }
            }
            rowMenu(t, own: own, canArch: store.canArchive(t))
        }
    }

    private var empty: String { Self.emptyNote(section, store) }

    /// What an empty view says (the list and "Share to…").
    static func emptyNote(_ section: Section4, _ store: Store) -> String {
        let workingChip = store.me?.workingChip == true
        switch section {
        case .todos: return tr("No open to-dos. Add one with New to-do; the open ones of your done cards land here too.")
        case .input where workingChip: return store.multiplayer && !store.onlyMine ? tr("Nothing waits for anyone.") : tr("Nothing needs you.")
        case .input: return store.multiplayer && !store.onlyMine ? tr("Nothing waits for anyone, and nothing is working.") : tr("Nothing needs you, and no chat is working.")
        case .working: return tr("No chat is working.")
        case .workflows: return tr("No scheduled chats. They wait here between runs.")
        case .reminders: return tr("No reminders.")
        case .archived: return tr("No archived chats.")
        }
    }
}

func remindIn(hours: Double) -> Double { (Date().timeIntervalSince1970 + hours * 3600) * 1000 }

func tomorrowMorning() -> Double {
    let cal = Calendar.current
    let d = cal.date(byAdding: .day, value: 1, to: Date())!
    return (cal.date(bySettingHour: 9, minute: 0, second: 0, of: d) ?? d).timeIntervalSince1970 * 1000
}

/// A row of the task list: a status mark, the title with a short time, and one line of what it waits for or does
/// now. The folder, the Linear key and the place show in the task itself, not here.
/// Equatable on what it shows (`.equatable()` in the list): a redraw of the list redraws only the rows that changed.
struct TaskRow: View, Equatable {
    let task: TaskItem
    /// A shared server: whose task it is (every row while Everyone is picked, else a teammate's).
    var owner: PersonItem?
    /// News the person has not seen (web/unread.ts): the title is heavier.
    var unread = false
    /// A handover offered to me: who hands it over (web/takeover.ts offeredToMe). The row gets the handover mark and
    /// a second line "From Alice · take it over?".
    var offerFrom: String?
    /// The priority as of when the row was made (it ends with the clock), part of `==`.
    private let priority: Bool
    private let searchQuery: String

    init(task: TaskItem, owner: PersonItem? = nil, unread: Bool = false, offerFrom: String? = nil, searchQuery: String = "") {
        self.task = task
        self.owner = owner
        self.unread = unread
        self.offerFrom = offerFrom
        self.searchQuery = searchQuery
        priority = task.isPriority
    }

    /// The row's VoiceOver label, built in steps (one long expression was too much for the type checker).
    private var rowLabel: String {
        var parts: [String] = []
        if offerFrom != nil { parts.append(tr("Waiting for you to take over")) }
        if priority { parts.append(tr("Priority")) }
        parts.append(task.rowTitle)
        parts.append(task.rowText)
        if task.bot != nil { parts.append("Bot") }
        return parts.joined(separator: ", ")
    }

    var body: some View {
        let kind = RowStatus.kind(task.rowInput)
        let text = task.rowText
        let title = task.rowTitle
        let since = task.busy && task.placeWait == nil ? task.turnStartedAt : nil
        // One line, like the desktop sidebar: the icon (or round Bot face with on-Bot status), the title, then the run time while it works.
        HStack(alignment: .center, spacing: 12) {
            if offerFrom != nil {
                StatusMark(.handover)
            } else if let bot = task.bot {
                BotFaceView(face: bot.face ?? BotGlyph.defaultFace, size: 24, state: BotAvatarState.from(mark: RowStatus.mark(task.rowInput)))
            } else {
                RowMark(mark: RowStatus.mark(task.rowInput))
            }
            if let owner { OwnerBadge(person: owner, showName: false) }
            if priority {
                Image(systemName: "bolt.fill").font(.footnote.weight(.bold)).foregroundStyle(Palette.priority)
                    .padding(.trailing, -6).accessibilityHidden(true)
            }
            if let offerFrom {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title, highlighting: searchQuery).font(.body.weight(unread ? .heavy : .semibold)).foregroundStyle(Palette.ink).lineLimit(1)
                    Text(tr("From {name} · take it over?", ["name": offerFrom]))
                        .font(.footnote.weight(.semibold)).foregroundStyle(Palette.info).lineLimit(1)
                }
            } else {
                Text(title, highlighting: searchQuery).font(.body.weight(unread ? .heavy : .semibold)).foregroundStyle(Palette.ink).lineLimit(1)
            }
            Spacer(minLength: 4)
            if task.priority?.until != nil { PriorityLeft(task: task) }
            if let since {
                RunTime(since: since).frame(width: 58, alignment: .trailing)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(rowLabel)
        .accessibilityValue(kind == .work ? tr("working") : "")
    }
}

/// How long a working task's turn has run (12m 04s), ticking once a second. The ticks fall on whole seconds of the
/// clock, so every row's time steps at the same moment, not each on the second it was first drawn.
struct RunTime: View {
    let since: Double
    var body: some View {
        TimelineView(.periodic(from: Date(timeIntervalSinceReferenceDate: Date().timeIntervalSinceReferenceDate.rounded(.up)), by: 1)) { ctx in
            let s = max(0, Int(ctx.date.timeIntervalSince1970 - since / 1000))
            Text(s < 60 ? "\(s)s" : s < 3600 ? "\(s / 60)m \(String(format: "%02d", s % 60))s" : "\(s / 3600)h \(s % 3600 / 60)m")
                .font(.caption.monospacedDigit()).foregroundStyle(Palette.inkFaint).lineLimit(1)
        }
    }
}

/// Three green dots on one clock for the list and the chat.
struct WorkWave: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        WorkWaveDots(reduceMotion: reduceMotion)
            .frame(width: 21, height: 8)
            .offset(y: -1.5)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

private struct WorkWaveDots: UIViewRepresentable {
    let reduceMotion: Bool

    func makeUIView(context: Context) -> WaveView { WaveView(frame: .zero) }

    func updateUIView(_ view: WaveView, context: Context) {
        let style: UIUserInterfaceStyle = context.environment.colorScheme == .dark ? .dark : .light
        let color = UIColor(Palette.live).resolvedColor(with: UITraitCollection(userInterfaceStyle: style))
        view.update(color: color.cgColor, reduceMotion: reduceMotion)
    }

    final class WaveView: UIView {
        private static let period: CFTimeInterval = 1.6
        private static let animationKey = "workingWave"
        private let dot = CALayer()
        private var reduceMotion = false

        override class var layerClass: AnyClass { CAReplicatorLayer.self }

        override init(frame: CGRect) {
            super.init(frame: frame)
            guard let replicator = layer as? CAReplicatorLayer else { return }
            replicator.instanceCount = 3
            replicator.instanceTransform = CATransform3DMakeTranslation(8, 0, 0)
            replicator.instanceDelay = 0.2
            dot.frame = CGRect(x: 0, y: 3, width: 5, height: 5)
            dot.cornerRadius = 2.5
            dot.opacity = 0.65
            replicator.addSublayer(dot)
        }

        required init?(coder: NSCoder) { return nil }

        func update(color: CGColor, reduceMotion: Bool) {
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            dot.backgroundColor = color
            CATransaction.commit()
            self.reduceMotion = reduceMotion
            updateAnimation()
        }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            updateAnimation()
        }

        private func updateAnimation() {
            guard window != nil, !reduceMotion else {
                dot.removeAnimation(forKey: Self.animationKey)
                return
            }
            guard dot.animation(forKey: Self.animationKey) == nil else { return }

            let lift = CABasicAnimation(keyPath: "transform.translation.y")
            lift.fromValue = 0
            lift.toValue = -3
            let opacity = CABasicAnimation(keyPath: "opacity")
            opacity.fromValue = 0.3
            opacity.toValue = 1
            for animation in [lift, opacity] {
                animation.duration = Self.period / 2
                animation.autoreverses = true
                animation.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            }

            let wave = CAAnimationGroup()
            wave.animations = [lift, opacity]
            wave.duration = Self.period
            wave.repeatCount = .infinity
            // Start within the same cycle as every other row, including replicas with a phase delay.
            let now = CACurrentMediaTime()
            let cycleStart = now - now.truncatingRemainder(dividingBy: Self.period) - Self.period
            wave.beginTime = dot.convertTime(cycleStart, from: nil)
            dot.add(wave, forKey: Self.animationKey)
        }
    }
}

/// The status icon at the start of a task row (web/rowstatus.ts `rowMark`): the shared StatusMark set (Parts.swift).
struct RowMark: View {
    let mark: RowStatus.Mark

    var body: some View { StatusMark(RowMark.kind(mark)) }

    static func kind(_ mark: RowStatus.Mark) -> StatusKind {
        switch mark {
        case .working: .working
        case .question: .ask
        case .passkey: .approve
        case .error: .failed
        case .limit: .limit
        case .done: .done
        case .later: .later
        case .workflow: .workflow
        case .archived: .archived
        case .idle: .idle
        }
    }
}

/// The in-app heads-up for a priority task's new card (amber edge, ⚡, title and its question) with Open, Later, and
/// Quick answer directly on an open question card (web/Peek.tsx); Later only puts the banner away, the task stays in Needs you.
struct PriorityHeadsUp: View {
    let task: TaskItem
    var api: API? = nil
    let open: () -> Void
    let later: () -> Void
    var reply: ((_ text: String, _ askId: String) async -> String?)? = nil
    @State private var askId: String?
    @State private var cardQuestion: String?
    @State private var answer = ""
    @State private var sending = false
    @State private var sendError: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "bolt.fill").font(.subheadline.weight(.bold)).foregroundStyle(Palette.priority)
                    .frame(width: 26, height: 26).background(Palette.prioritySoft, in: Circle())
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(IssueKey.split(task.title).title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink).lineLimit(1)
                    Text(line).font(.footnote).foregroundStyle(Palette.inkMuted).lineLimit(2)
                }
                Spacer(minLength: 0)
            }
            if let aid = askId, reply != nil {
                HStack(spacing: 6) {
                    TextField(tr("Quick answer…"), text: $answer)
                        .font(.subheadline)
                        .textFieldStyle(.plain)
                        .padding(.horizontal, 10).frame(height: 34)
                        .background(Palette.bg, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Palette.line, lineWidth: 1))
                        .disabled(sending)
                        .submitLabel(.send)
                        .onSubmit { sendQuickAnswer(aid) }
                        .accessibilityLabel(tr("Quick answer"))
                    let empty = answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                    Button { sendQuickAnswer(aid) } label: {
                        Image(systemName: sending ? "hourglass" : "arrow.up")
                            .font(.subheadline.weight(.bold))
                            .frame(width: 34, height: 34)
                            .background(empty || sending ? Palette.surfaceStrong : Palette.ink, in: Circle())
                            .foregroundStyle(empty || sending ? Palette.inkFaint : Palette.onInk)
                    }
                    .buttonStyle(PressableStyle())
                    .disabled(empty || sending)
                    .accessibilityLabel(tr("Send"))
                }
                if let sendError {
                    Text(sendError).font(.caption).foregroundStyle(Palette.danger)
                }
            }
            HStack(spacing: 8) {
                Spacer(minLength: 0)
                Button(action: later) {
                    Text(tr("Later")).font(.subheadline.weight(.medium)).foregroundStyle(Palette.inkMuted)
                        .padding(.horizontal, 14).frame(height: 32)
                        .background(Palette.surfaceStrong, in: Capsule())
                }
                Button(action: open) {
                    Text(tr("Open")).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.onInk)
                        .padding(.horizontal, 16).frame(height: 32)
                        .background(Palette.ink, in: Capsule())
                }
            }
            .buttonStyle(PressableStyle())
        }
        .padding(.leading, 16).padding(.trailing, 12).padding(.vertical, 12)
        .background(Palette.surface)
        .overlay(alignment: .leading) { Palette.priority.frame(width: 4) }
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Palette.priority.opacity(0.35), lineWidth: 1))
        .shadow(color: .black.opacity(0.14), radius: 12, y: 4)
        .frame(maxWidth: 560)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(tr("Priority: {title}. {line}", ["title": task.title, "line": line]))
        .task(id: "\(task.id):\(task.viewAt ?? task.updatedAt)") {
            askId = nil; cardQuestion = nil; answer = ""; sendError = nil
            guard let api, let evs = try? await api.events(task.id), !Task.isCancelled else { return }
            for e in evs.reversed() {
                if e.kind == "ask", e.answered != true, e.closed == nil {
                    askId = e.id
                    cardQuestion = e.question
                    return
                }
                if e.kind == "done" || e.kind == "error" { return }
            }
        }
    }

    private func sendQuickAnswer(_ aid: String) {
        let trimmed = answer.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !sending, let reply else { return }
        sending = true
        sendError = nil
        Task {
            let err = await reply(trimmed, aid)
            sending = false
            if let err { sendError = err } else { answer = "" }
        }
    }

    /// The card's question or summary, else what the list says it waits for.
    private var line: String {
        if let q = cardQuestion, !q.isEmpty { return q }
        if let p = task.preview, !p.isEmpty { return p }
        return task.pendingLabel ?? tr("Needs you")
    }
}

/// How long a priority with an end still lasts ("42 min"), in amber; it counts down by the minute and is gone at the end.
struct PriorityLeft: View {
    let task: TaskItem
    var body: some View {
        TimelineView(.periodic(from: .now, by: 30)) { ctx in
            if let left = task.priorityLeft(now: ctx.date.timeIntervalSince1970 * 1000) {
                Text(left).font(.footnote.weight(.semibold).monospacedDigit()).foregroundStyle(Palette.priority)
                    .lineLimit(1).fixedSize()
                    .accessibilityLabel(tr("Priority for {time}", ["time": left]))
            }
        }
    }
}

/// A loading row: the shape of a TaskRow (leading status dot, title, then badge, folder and time), with the shared shimmer.
struct TaskRowSkeleton: View {
    let index: Int
    private static let titles: [CGFloat] = [0.72, 0.55, 0.84, 0.62, 0.78, 0.5]

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            RoundedRectangle(cornerRadius: 4, style: .continuous).fill(Palette.surfaceStrong)
                .frame(width: 8, height: 8).padding(.top, 5)
            VStack(alignment: .leading, spacing: 9) {
                GeometryReader { g in
                    bar(width: g.size.width * Self.titles[index % Self.titles.count], height: 15)
                }
                .frame(height: 15)
                HStack(spacing: 8) {
                    if index % 3 == 0 { bar(width: 54, height: 16, radius: 8) }
                    bar(width: 70, height: 11)
                    Spacer(minLength: 4)
                    bar(width: 34, height: 11)
                }
            }
        }
        .padding(.vertical, 3)
        .shimmer()
        .accessibilityElement()
        .accessibilityLabel(Text(tr("Loading chats")))
    }

    private func bar(width: CGFloat, height: CGFloat, radius: CGFloat = 5) -> some View {
        RoundedRectangle(cornerRadius: radius, style: .continuous).fill(Palette.surfaceStrong).frame(width: width, height: height)
    }
}

/// A loading Bot row: the shape of `BotRow` (20pt face, status dot + name, metric line, level · spend, chevron).
struct BotRowSkeleton: View {
    let index: Int
    private static let names: [CGFloat] = [0.52, 0.66, 0.44, 0.60]
    private static let subs: [CGFloat] = [0.78, 0.64, 0.72, 0.56]

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            RoundedRectangle(cornerRadius: 6, style: .continuous).fill(Palette.surfaceStrong).frame(width: 20, height: 20)
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    RoundedRectangle(cornerRadius: 3.5, style: .continuous).fill(Palette.surfaceStrong).frame(width: 7, height: 7)
                    GeometryReader { g in
                        RoundedRectangle(cornerRadius: 5, style: .continuous).fill(Palette.surfaceStrong)
                            .frame(width: g.size.width * Self.names[index % Self.names.count], height: 14)
                    }
                    .frame(height: 14)
                }
                GeometryReader { g in
                    RoundedRectangle(cornerRadius: 4, style: .continuous).fill(Palette.surfaceStrong)
                        .frame(width: g.size.width * Self.subs[index % Self.subs.count], height: 12)
                }
                .frame(height: 12)
                RoundedRectangle(cornerRadius: 4, style: .continuous).fill(Palette.surfaceStrong).frame(width: 112, height: 10)
            }
        }
        .padding(.vertical, 2)
        .shimmer()
        .accessibilityElement()
        .accessibilityLabel(Text(tr("Loading…")))
        .accessibilityHidden(index > 0)
    }
}

/// The views as capsule chips, like the Mac app.
struct SectionChips: View {
    @Binding var section: Section4
    var sections: [Section4] = Section4.chips
    let label: (Section4) -> String
    /// A dot after the name: something in that view needs the person.
    var attention: (Section4) -> Bool = { _ in false }

    /// One row that scrolls sideways; the open view's chip scrolls into sight.
    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) { chips }
                    .padding(.horizontal, 16).padding(.vertical, 2)
            }
            .onChange(of: section) { _, s in withAnimation(.snappy) { proxy.scrollTo(s, anchor: .center) } }
        }
    }

    @ViewBuilder private var chips: some View {
        ForEach(sections) { s in
            let on = s == section
            Button { if s != section { Haptics.selection() }; withAnimation(.snappy) { section = s } } label: {
                HStack(spacing: 6) {
                    Text(label(s))
                    if attention(s) {
                        Circle().fill(on ? Palette.onInk : Palette.ink).frame(width: 7, height: 7)
                            .accessibilityLabel(tr("needs you"))
                    }
                }
                .font(.subheadline.weight(.medium))
                    .padding(.horizontal, 12).frame(height: 32)
                    .background(on ? Palette.ink : Palette.surface, in: Capsule())
                    .overlay(Capsule().strokeBorder(on ? .clear : Palette.line, lineWidth: 1))
                    .foregroundStyle(on ? Palette.onInk : Palette.inkMuted)
                    .fixedSize()
            }
            .buttonStyle(PressableStyle())
            .id(s)
        }
    }
}

/// The note at the bottom of the list after a reminder ("Reminder set · back Wed 25 Nov, 19:38") with Undo.
struct FlashBar: View {
    let flash: Store.Flash
    let undo: () -> Void
    var next: () -> Void = {}
    /// The small pill in an open task's title line (one line, smaller type), instead of the list's bar.
    var compact = false
    var body: some View {
        HStack(spacing: compact ? 8 : 12) {
            Image(systemName: flash.icon).font(compact ? .caption2.weight(.bold) : .footnote)
            Text(flash.text).font(compact ? .footnote : .subheadline).lineLimit(compact ? 1 : 2)
            if flash.undo != nil {
                Divider().frame(height: compact ? 14 : 18).overlay(Color.white.opacity(0.3))
                Button(tr("Undo")) { undo() }.font((compact ? Font.footnote : .subheadline).weight(.semibold))
            }
            if flash.next != nil {
                Button { next() } label: {
                    HStack(spacing: 4) { Text(tr("Next##step")); Image(systemName: "arrow.right").font(.caption.weight(.bold)) }
                        .font((compact ? Font.footnote : .subheadline).weight(.semibold)).foregroundStyle(Color(red: 0.11, green: 0.1, blue: 0.09))
                        .padding(.horizontal, compact ? 9 : 12).padding(.vertical, compact ? 3 : 5).background(Capsule().fill(.white))
                }
                .buttonStyle(.plain).accessibilityLabel(tr("Next chat that needs you"))
            }
        }
        .foregroundStyle(.white)
        .padding(.horizontal, compact ? 12 : 16).padding(.vertical, compact ? 4 : 11)
        .background(Capsule().fill(Color(red: 0.11, green: 0.1, blue: 0.09)))
        .overlay(Capsule().strokeBorder(Color.white.opacity(0.14), lineWidth: 0.5))
        .shadow(color: .black.opacity(0.2), radius: 10, y: 4)
        .accessibilityElement(children: .contain)
    }
}

struct SafariView: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController {
        let c = SFSafariViewController(url: url)
        c.dismissButtonStyle = .close
        return c
    }
    func updateUIViewController(_ vc: SFSafariViewController, context: Context) {}
}

/// One Bot in the list: round Bot face with on-Bot status, name, status line (its metric, else its state), and spend.
struct BotRow: View {
    let b: BotStats
    var searchQuery = ""
    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            BotFaceView(face: b.bot.face, size: 28, state: BotAvatarState.from(bot: b))
            VStack(alignment: .leading, spacing: 3) {
                Text(b.bot.name, highlighting: searchQuery).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink).lineLimit(1)
                Text((b.isFixed && b.stuck != nil) ? b.stateText : b.bot.metric?.text ?? b.stateText).font(.footnote).foregroundStyle(Palette.inkMuted).lineLimit(1)
                Text(b.isAssistant ? tr("In WhatsApp") : b.isInboxManager ? tr("In your Inbox · {n} waiting", ["n": b.ib?.waiting ?? 0]) : "\(b.levelText) · \(b.spendText)").font(.caption).foregroundStyle(Palette.inkFaint).lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }
}

/// The chat on one page has its own back button (TaskListView.rightPage), and a hidden system back button turns off
/// iOS's swipe from the left edge. This keeps that swipe wherever there is a page to go back to.
extension UINavigationController: @retroactive UIGestureRecognizerDelegate {
    override open func viewDidLoad() {
        super.viewDidLoad()
        interactivePopGestureRecognizer?.delegate = self
    }

    public func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        gestureRecognizer == interactivePopGestureRecognizer ? viewControllers.count > 1 : true
    }
}

/// Lucide "bot", drawn in the 24-unit grid: marks a Bot's row, left of the run time.
struct RobotMark: View {
    var body: some View {
        Canvas { ctx, size in
            let k = min(size.width, size.height) / 24
            var p = Path()
            p.move(to: CGPoint(x: 12 * k, y: 8 * k)); p.addLine(to: CGPoint(x: 12 * k, y: 4 * k)); p.addLine(to: CGPoint(x: 8 * k, y: 4 * k))
            p.addRoundedRect(in: CGRect(x: 4 * k, y: 8 * k, width: 16 * k, height: 12 * k), cornerSize: CGSize(width: 2 * k, height: 2 * k))
            for (x1, y1, x2, y2) in [(2.0, 14.0, 4.0, 14.0), (20.0, 14.0, 22.0, 14.0), (15.0, 13.0, 15.0, 15.0), (9.0, 13.0, 9.0, 15.0)] {
                p.move(to: CGPoint(x: x1 * k, y: y1 * k)); p.addLine(to: CGPoint(x: x2 * k, y: y2 * k))
            }
            ctx.stroke(p, with: .color(Palette.violet), style: StrokeStyle(lineWidth: 2.2 * k, lineCap: .round, lineJoin: .round))
        }
        .frame(width: 16, height: 16)
        .accessibilityHidden(true)
    }
}

/// The Bots tab's icon: the same Lucide robot as the Bot rows (SF Symbols has none; "cpu" looked like a chip). Drawn once
/// into a template image so the tab bar tints it like its other icons.
enum BotTabIcon {
    @MainActor static let image: Image = {
        let view = Canvas { ctx, size in
            let k = min(size.width, size.height) / 24
            var p = Path()
            p.move(to: CGPoint(x: 12 * k, y: 8 * k)); p.addLine(to: CGPoint(x: 12 * k, y: 4 * k)); p.addLine(to: CGPoint(x: 8 * k, y: 4 * k))
            p.addRoundedRect(in: CGRect(x: 4 * k, y: 8 * k, width: 16 * k, height: 12 * k), cornerSize: CGSize(width: 2 * k, height: 2 * k))
            for (x1, y1, x2, y2) in [(2.0, 14.0, 4.0, 14.0), (20.0, 14.0, 22.0, 14.0), (15.0, 13.0, 15.0, 15.0), (9.0, 13.0, 9.0, 15.0)] {
                p.move(to: CGPoint(x: x1 * k, y: y1 * k)); p.addLine(to: CGPoint(x: x2 * k, y: y2 * k))
            }
            ctx.stroke(p, with: .color(.black), style: StrokeStyle(lineWidth: 1.9 * k, lineCap: .round, lineJoin: .round))
        }.frame(width: 26, height: 26)
        let r = ImageRenderer(content: view)
        r.scale = 3
        guard let ui = r.uiImage else { return Image(systemName: "face.smiling") }
        return Image(uiImage: ui.withRenderingMode(.alwaysTemplate))
    }()
}

/// The views as a segmented control (Active · Later · Archive · Flows), as in iOS: "Share to…"'s (SharePicker.swift). The
/// task list has no segments any more: Chats, then the Later · Scheduled · Archived tiles at its end.
struct ViewChips: View {
    @EnvironmentObject var store: Store
    @Binding var section: Section4
    private var workingChip: Bool { store.me?.workingChip == true }

    var body: some View {
        Picker(tr("View"), selection: Haptics.ticking($section)) {
            ForEach(shownChips) { s in Text(label(s)).tag(s) }
        }
        .pickerStyle(.segmented)
        .controlSize(.large)
        .onChange(of: workingChip) { _, on in
            if !on && section == .working { section = .input }
            // The shots' `-demoSection working`: the setting loads after the launch.
            if on && UserDefaults.standard.string(forKey: "demoSection") == "working" { section = .working }
        }
        .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 6, trailing: 0))
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
    }

    /// To-dos, Later and Workflows show only when they hold something (or are the open view).
    private func chipShown(_ s: Section4) -> Bool {
        if s == section { return true }
        switch s {
        case .todos: return !store.todoEntries.isEmpty
        case .reminders: return !store.reminders.isEmpty
        case .workflows: return !store.workflows.isEmpty
        default: return true
        }
    }

    /// The chip names (docs/cards.md: Active · To-dos · Later · Archived · Scheduled). Active counts what needs me.
    private func label(_ s: Section4) -> String {
        let n: Int
        switch s {
        case .input: n = store.needsInput.count
        case .working: n = store.working.count
        case .todos: n = store.todoEntries.count
        case .reminders: n = store.reminders.count
        case .archived: return tr("Archived")
        case .workflows:
            n = store.workflows.count
        }
        let name = s == .input ? (workingChip ? tr("Needs you") : tr("Active")) : s == .reminders ? tr("Later") : s == .workflows ? tr("Scheduled") : tr(s.rawValue)
        // A segment has no room for a dot: a scheduled chat that needs the person shows as "Scheduled ●".
        if attention(s) { return "\(name) ●" }
        return n > 0 ? "\(name) \(n)" : name
    }

    /// The chips in view order. A view that needs the person comes right after Needs you, so its dot is never
    /// off the screen in the one-row list.
    private var shownChips: [Section4] {
        let all = (workingChip ? Section4.splitChips : Section4.chips).filter { chipShown($0) }
        let urgent = all.filter { $0 != .input && attention($0) }
        guard !urgent.isEmpty else { return all }
        let rest = all.filter { !urgent.contains($0) }
        guard let first = rest.first, first == .input else { return urgent + rest }
        return [first] + urgent + Array(rest.dropFirst())
    }

    /// A dot on the chip: a workflow needs the person.
    private func attention(_ s: Section4) -> Bool {
        s == .workflows && store.workflows.contains(where: \.needsYou)
    }
}

/// Shared server: Mine (default) or Everyone's tasks (Store.shown), in the task list and in "Share to…".
struct WhoFilter: View {
    @EnvironmentObject var store: Store
    var body: some View {
        Picker(tr("Show"), selection: Haptics.ticking($store.who)) {
            ForEach(Store.Who.allCases, id: \.self) { Text(tr($0.rawValue)).tag($0) }
        }
        .pickerStyle(.segmented)
        .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 4, trailing: 0))
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
    }
}

/// The Chats list's filter (top right), the desktop sidebar's menu (web/SideSort.tsx) on the phone: Show (Only mine or
/// Everyone, on a shared server with "Only my tasks" off) and Sort into (One list or Projects, while the person has
/// projects; the same setting as the computer, POST /api/settings/sidebar-sort). Filled while not at the defaults.
struct ListFilterMenu: View {
    @EnvironmentObject var store: Store

    /// Anything to pick: the Mine / Everyone switch or projects to sort by.
    static func shown(_ store: Store) -> Bool { store.showsWho || hasProjects(store) }
    static func hasProjects(_ store: Store) -> Bool { !(store.projects?.projects.isEmpty ?? true) }

    var body: some View {
        let sort = store.projects?.sort == "folders" ? "folders" : "list"
        let active = (store.showsWho && store.who == .all) || (Self.hasProjects(store) && sort == "folders")
        Menu {
            if store.showsWho {
                Picker(selection: Haptics.ticking($store.who)) {
                    Label(tr("Only mine"), systemImage: "person").tag(Store.Who.mine)
                    Label(tr("Everyone"), systemImage: "person.2").tag(Store.Who.all)
                } label: { Text(tr("Show")) }
                .pickerStyle(.inline)
            }
            if Self.hasProjects(store) {
                Picker(selection: Binding(get: { sort }, set: { v in Haptics.selection(); Task { await store.setListSort(v) } })) {
                    Label(tr("One list"), systemImage: "list.bullet").tag("list")
                    Label(tr("Projects"), systemImage: "folder").tag("folders")
                } label: { Text(tr("Sort into")) }
                .pickerStyle(.inline)
            }
        } label: {
            Label(tr("Sort and filter chats"), systemImage: active ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
        }
    }
}

/// TaskListView's server switch effects: the Add server… sheet and the reset when another server became current.
/// A tab whose content went away: the tracker (an older server after a switch) back to the plain To-dos and the other
/// way, and Bots turned off (or another server without them) back to Chats.
private struct TabFallbacks: ViewModifier {
    let botsOn: Bool
    let todosOn: Bool
    let laterOn: Bool
    let scheduledOn: Bool
    @Binding var tab: MainTab
    @Binding var section: Section4

    func body(content: Content) -> some View {
        content
            .onChange(of: botsOn) { _, on in if !on && tab == .bots { tab = .tasks } }
            .onChange(of: todosOn) { _, on in if !on && (tab == .todos || tab == .issues) { tab = .tasks } }
            .onChange(of: laterOn) { _, on in if !on && section == .reminders { section = .input } }
            .onChange(of: scheduledOn) { _, on in if !on && section == .workflows { section = .input } }
    }
}

private struct ServerSwitchEffects: ViewModifier {
    let store: Store
    let current: String?
    @Binding var addServer: Bool
    let onSwitch: () -> Void

    func body(content: Content) -> some View {
        content
            .sheet(isPresented: $addServer) { NavigationStack { PairView(onClose: { addServer = false }) }.environmentObject(store) }
            .onChange(of: current) { _, _ in onSwitch() }
    }
}

private struct TaskListNoticeAlerts: ViewModifier {
    @ObservedObject var store: Store
    @Binding var showNew: Bool

    private var hasNotice: Binding<Bool> {
        Binding(get: { store.notice != nil }, set: { if !$0 { store.notice = nil } })
    }

    private var hasFailure: Binding<Bool> {
        Binding(get: { store.failure != nil }, set: { if !$0 { store.failure = nil } })
    }

    func body(content: Content) -> some View {
        content
            .alert(tr("Not allowed"), isPresented: hasNotice) {
                Button("OK", role: .cancel) {}
            } message: { Text(store.notice ?? "") }
            // A new task that did not start (NewTaskView starts it in the background): its text waits in New task.
            .alert(tr("Not started"), isPresented: hasFailure) {
                Button(tr("Open New chat")) { showNew = true }
                Button(tr("Later"), role: .cancel) {}
            } message: { Text(store.failure ?? "") }
    }
}

/// The card behind a handover offered to me: the info tint with a bar on the left (the web's `.srow.offer`).
struct OfferCard: View {
    var body: some View {
        Palette.infoSoft.overlay(alignment: .leading) {
            RoundedRectangle(cornerRadius: 2).fill(Palette.info).frame(width: 3).padding(.vertical, 8)
        }
    }
}

/// Load the next archive page when its placeholder comes into view.
struct ArchiveMore: View {
    @EnvironmentObject var store: Store
    let section: Section4

    var body: some View {
        if section == .archived && store.archiveMore {
            ForEach(0..<2, id: \.self) { i in
                TaskRowSkeleton(index: i)
                    .listRowBackground(Palette.surface)
                    .listRowInsets(EdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 14))
            }
            .onAppear { Task { await store.loadArchive() } }
        }
    }
}
