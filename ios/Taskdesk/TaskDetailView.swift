import AVKit
import SwiftUI
import UniformTypeIdentifiers

/// A task's chat. It observes the Store, but only to hand it on: the chat itself (`TaskChat`) does not, so a change of
/// the task list (every 4 s while an agent works) no longer builds the whole chat again. `TaskChat` rebuilds when its
/// own task, its events or the few Store values it shows change (ChatModel).
struct TaskDetailView: View {
    let taskId: String
    /// Closes this task and goes back to the list.
    var close: () -> Void = {}
    /// After a card is answered: the next task that waits for the person opens (else the list).
    var next: (() -> Void)? = nil
    /// Opens another task (Undo's or Next's task of the note after a decision).
    var openTask: (String) -> Void = { _ in }
    @EnvironmentObject var store: Store

    var body: some View {
        TaskChat(taskId: taskId, store: store, close: close, next: next, openTask: openTask).equatable()
    }
}

/// The same chat while the task and the store are the same: its closures are new on every build of the list but act
/// the same (they name this task), so they do not count.
extension TaskChat: Equatable {
    static func == (a: TaskChat, b: TaskChat) -> Bool {
        a.taskId == b.taskId && a.store === b.store && (a.next == nil) == (b.next == nil)
    }
}

struct TaskChat: View {
    let taskId: String
    /// Held, not observed (see TaskDetailView): what the chat shows from it comes through `model.seen`, and the
    /// actions call it as before.
    let store: Store
    /// Closes this task and goes back to the list.
    var close: () -> Void = {}
    /// After a card is answered: the next task that waits for the person opens (else the list).
    var next: (() -> Void)? = nil
    /// Opens another task (Undo's or Next's task of the note after a decision).
    var openTask: (String) -> Void = { _ in }
    /// The chat's events, the poll and everything worked out from them, made once per open task (ChatModel.swift).
    @StateObject private var model: ChatModel
    /// The topic bar shows the whole title (else two lines).
    // `-demoTopicOpen 1` (debug builds): the topic bar opens whole, for the screenshots.
    @State private var topicOpen = Self.demoTopicOpen
    /// The globe in the toolbar: the server browser's live view, on the tab it has open.
    @State private var showBrowser = false
    @State private var showDetails = false
    @State private var terminal: TerminalRequest?
    private var canRunHere: Bool {
        guard let t = task, own, t.status != "archived", t.incognito != true,
              !store.offline, store.pairing?.isDemo == false else { return false }
        return (t.place ?? "mac") == "mac"
    }
    /// The pages the agent opened in the preview (Previews.swift): the one page, or their list.
    @State private var showPreviews = false
    /// Two pages on screen (TaskListView): the previews open on the right page, next to this chat.
    @Environment(\.previewBeside) private var previewBeside
    /// The page the full-screen previews open at (its url; nil: the only page, or the list).
    @State private var previewStart: String?
    /// The newest preview this chat knows about (its time): a newer one is a page the agent just opened.
    @State private var seenPreviewAt: Double?
    /// The newest page opened on this phone (PreviewSeen, kept per task): a newer one waits in the "Open preview" row.
    @State private var previewOpenedAt: Double?
    /// A tapped link that is a file on the server and none of the task's previews: a short note says so.
    @State private var serverFileNote = false
    /// Two pages on screen (TaskListView): the browser opens on the right page, this chat moves to the left one.
    @Environment(\.browserBeside) private var browserBeside
    /// The reply box's text lives in a class the chat does not observe; only the reply box does (DraftObserving). As
    /// plain state every keystroke built the whole chat again, and typing lagged.
    private var draftBox: DraftBox { model.draftBox }
    private var draft: String {
        get { draftBox.text }
        nonmutating set { draftBox.text = newValue }
    }
    /// Reply to one earlier message (Quote.swift, like WhatsApp): the quote above the reply box until it is sent or
    /// removed, kept per task next to the draft (ChatModel saves it).
    private var quote: QuoteDrafts.Saved? {
        get { model.quote }
        nonmutating set { model.quote = newValue }
    }
    /// Bumped by a tap on a quote: the chat scrolls to that message.
    @State private var quoteJump: (id: String, n: Int)?
    /// The reply's attachments: observed by the composer only (`Observing`), not the whole chat.
    private var files: AttachmentDraft { model.files }
    @State private var sending = false
    private var error: String? {
        get { model.error }
        nonmutating set { if model.error != newValue { model.error = newValue } }
    }
    /// The app came back to the front: the chat loads at once and its poll starts again (#1322).
    @Environment(\.scenePhase) private var phase
    @FocusState private var focused: Bool
    /// Files dragged over the chat (iPad): the drop target shows.
    @State private var dropTarget = false
    /// The open card folded to one line (CardFold): a card folded at once by a tap here (an Explain), and the card the
    /// person opened again with how many of their messages were after it then.
    @State private var cardFold: String?
    @State private var cardOpened: String?
    @State private var cardOpenedAt = 0
    /// Cards unfolded in the chat. The open card is the chat's last item (one scrolling pane, docs/cards.md §1); once it
    /// is out of sight, a line above the reply box leads back.
    @State private var unfolded: Set<String> = []
    /// Queued replies whose Send now was tapped: they show "Sending now…" at once, until the agent reads them.
    @State private var sendingNow: Set<String> = []
    /// Queued replies whose Edit was tapped while cancel-queued is in flight.
    @State private var editingQueued: Set<String> = []
    /// Voice bubbles whose Cancel or Transcribe again was tapped and has not come back yet.
    @State private var voiceBusy: Set<String> = []
    /// Links picker sheet ("Open a link…").
    @State private var showLinks = false
    /// Read aloud synthesizer (AVSpeechSynthesizer).
    @StateObject private var speaker = MessageSpeaker()
    /// Heights, the card's place, the paging (ChatLayout): read only by actions, never drawn, so not state that
    /// builds the chat again on each keyboard or scroll frame.
    @State private var layout = ChatLayout()
    @State private var showHomeIp = false
    /// The chat is scrolled to its very bottom (ChatScroll): it follows new rows. Flips only, so scrolling never builds
    /// the chat again; `seenAtLeave` is how many rows there were when the person left the bottom (the pill counts on).
    @State private var atEnd = true
    @State private var seenAtLeave: Int?
    /// The person reads the open card at the chat's end: its top is in the upper half of the visible chat or above it.
    /// New rows come in above the card, so the chat then holds its bottom still, not its top (ChatFollow).
    @State private var readingCard = false
    /// Where the open card starts in the chat's content (not on screen): it changes only when something above it
    /// changes, never by scrolling (ChatFollow holds the card still with it).
    @State private var cardPlace: ChatFollow.CardPlace?
    /// Any part of the card is in the visible chat (above the reply box). Kept as a yes/no, not the card's position:
    /// a position changes on every frame while the chat scrolls, and each change built the whole chat again (lag).
    @State private var cardInSight = true
    /// Bumped by the line above the reply box: the chat scrolls to the card's top.
    @State private var cardJump = 0
    @State private var showRemindPicker = false
    /// Files changed in a turn, shown in a sheet when the person taps "N files changed" (developer view only).
    @State private var turnChangesSheet: [String]?
    /// H on a keyboard: Later's times as a dialog.
    @State private var laterByKey = false
    /// The ⋯ menu's Model… (ModelPicker) and Rename (an alert with the title), as Android's chat menu.
    @State private var showModels = false
    /// `@` folder reference picker in the reply box (`FolderRefPicker`).
    @State private var showFolderRef = false
    @State private var folderRefFromAt = false
    @State private var renaming = false
    @State private var newTitle = ""
    /// A decision moved the screen on to the next task (a late error then shows as an alert there).
    @State private var moved = false
    /// The limit row's account switch (pending "limit") and ready providers to continue on.
    @State private var showAccounts = false
    @State private var limitOffers: [LimitOffer] = []
    @State private var switchingProvider: String?
    /// Linear issues referenced in this chat (GET /api/tasks/:id/linear).
    @State private var linearIssues: [LinearIssue] = []
    @State private var showLinearSheet = false
    /// A Bot's page (BotSheet.swift): a tap on its stat tiles.
    @State private var showBot = false
    /// The setup session's chat: the checklist's open items (nil for every other chat), and its sheet.
    @State private var setupOpen: Int?
    @State private var showSetup = false
    @State private var deleting: TaskItem?
    @State private var rewindTarget: ChatRewindTarget?
    @State private var handingOver = false
    @State private var clearConversation = false
    @State private var commands: [ChatHistory.Command]?
    @State private var commandPage: CommandPage?
    @State private var branching = false
    @State private var visible = false
    private enum CommandPage: String, Identifiable {
        case settings, connectors, search, help
        var id: String { rawValue }
    }
    /// The bug report sheet (BugReport.swift): from the menu (…), or an offer card's "See it first".
    @State private var bugReport: BugReportRequest?
    /// Export as Markdown: the server renders the chat (GET /api/tasks/:id/export.md, web/exportmd.ts), the share sheet sends the file.
    @State private var exported: ExportedFile?
    // Held, not observed: their changes (mic level, finger, live text) must not redraw the chat. The composer row
    // observes them through VoiceObserving, the mic and the recording bar observe the fast parts themselves.
    private var dictation: Dictation { model.dictation }
    private var voice: VoiceNote { model.voice }
    /// Voice messages on their way (and unsent ones with Retry): the model works out this chat's (`d.myVoice`).
    private var voiceOutbox: VoiceOutbox { VoiceOutbox.shared }
    /// Dictated texts still being written down (DictationJobs): observed by the composer only.
    private var dictationJobs: DictationJobs { DictationJobs.shared }

    init(taskId: String, store: Store, close: @escaping () -> Void = {}, next: (() -> Void)? = nil, openTask: @escaping (String) -> Void = { _ in }) {
        self.taskId = taskId
        self.store = store
        self.close = close
        self.next = next
        self.openTask = openTask
        // Made once (the autoclosure runs only for a new task): the saved chat, the draft and the quote are read then.
        _model = StateObject(wrappedValue: ChatModel(taskId: taskId, store: store))
    }

    private typealias Outgoing = ChatOutgoing
    /// What the chat shows, worked out once per change of the events (ChatModel).
    private var d: ChatDerived { model.d }
    private var events: [ChatEvent] { model.events }
    private var loaded: Bool { model.loaded }
    private var loadError: String? { model.loadError }
    private var outbox: [Outgoing] {
        get { model.outbox }
        nonmutating set { model.outbox = newValue }
    }
    /// Cards the person replied to on this iPhone: they leave the dock at once, before the Mac confirms, so the sent reply shows below them.
    private var repliedCards: Set<String> {
        get { model.repliedCards }
        nonmutating set { model.repliedCards = newValue }
    }

    private var task: TaskItem? { store.task(taskId) }
    /// This task's voice messages that the chat from Taskdesk does not show yet.
    private var myVoice: [VoiceOutbox.Item] { d.myVoice }

    /// The agent is idle and no card is open: a small Archive under its last text, whatever the turn ended with (a
    /// reply, also one that asks something, a stop, an error, a card not on the screen), so the person can always end
    /// the task in one click; an open question card keeps the place to itself (web/dock.ts `replyArchiveOf`).
    private var replyArchive: Bool {
        guard canArchive, !isWorking, task?.status == "input", d.noOpenAsks, dockIds.isEmpty, outbox.isEmpty, myVoice.isEmpty else { return false }
        return d.lastIsAssistant
    }

    // MARK: The dock (docs/cards.md §1)

    /// The one open question card: the server keeps one open (a new card replaces the older one); old data with
    /// several shows the newest, then the next after an answer.
    private var focusedAsk: ChatEvent? { d.focusedAsk }
    /// An open merge, split, move or Mac card: the "Taskdesk suggests" bar.
    private var dockProposal: ChatEvent? { d.dockProposal }
    /// The open done card (web/dock.ts `openDoneOf`).
    private var dockDone: ChatEvent? { d.dockDone }
    /// What the dock shows, in this order: questions, else a proposal, else the done card.
    private var dockIds: Set<String> { d.dockIds }
    /// A picked option or step never takes the reply box's text along: the text stays in the box until
    /// the person sends or deletes it. So the cards never read "X + note".
    private var hasNote: Bool { false }
    /// The focused card asks for a written answer: the reply box becomes its answer field.
    private var answerMode: Bool {
        guard let a = focusedAsk else { return false }
        return a.input != nil || ((a.options ?? []).allSatisfy(\.isRemind) && (a.commands ?? []).isEmpty && (a.browser ?? "").isEmpty)
    }

    /// The chat without the cards in the dock; tool calls in a row fold into one line.
    private var rows: [ChatRow] { d.rows }

    /// Only the newest rows render; older ones come in pages (small ones: a page is built at once in this plain VStack).
    private static let pageSize = 25
    @State private var shown = TaskChat.pageSize
    // While reading, grow the page with incoming rows. A moving suffix would evict rows above the
    // viewport and shift everything by their height, even with a perfectly stable scroll offset.
    @State private var rowsAtLeave: Int?
    private var pageLength: Int { shown + max(0, rows.count - (rowsAtLeave ?? rows.count)) }
    private var hiddenRows: Int { max(0, rows.count - pageLength) }
    private var visibleRows: ArraySlice<ChatRow> { rows.suffix(pageLength) }

    /// Shared server: the owner of a teammate's task (nil for my own tasks).
    private var teammate: PersonItem? { task.flatMap { store.teammate($0) } }
    /// Owner-only actions (archive, remind, place) show only for my own tasks; reply, answer, next, stop and resume stay.
    /// The previews: beside the chat on two pages (that page, or the list), else full screen.
    private func openPreview(_ url: String?) {
        let list = task?.effectiveLocalBrowserPages ?? []
        // The page that opens counts as seen (the newest when the list opens: it is on top there).
        let opened: TaskPreview? = url.flatMap { u in list.first(where: { $0.url == u }) } ?? list.first
        if let opened { markPreviewSeen(opened.at) }
        if let previewBeside { previewBeside(url) } else { previewStart = url; showPreviews = true }
    }

    private func markPreviewSeen(_ at: Double) {
        PreviewSeen.mark(taskId, at: at)
        withAnimation(.snappy) { previewOpenedAt = PreviewSeen.seen(taskId) }
    }

    /// The agent's newest page while it was not opened on this phone (#1413).
    private var unseenPreview: TaskPreview? {
        PreviewSeen.unseen(task?.effectiveLocalBrowserPages ?? [], seen: previewOpenedAt, since: PreviewSeen.since)
    }

    /// A tapped link in the chat or on a card: a server path opens the task's preview of it, or says it is on the
    /// server (#1413); anything else as before (Settings › App › Links › Open links in).
    /// A share link, a task's files elsewhere or (on the Taskdesk network) a page of the server open in the app's
    /// preview (NetLinks, `LinkOpening.handle` → `NetOpen`), never in a browser.
    private func openLink(_ url: URL) -> OpenURLAction.Result {
        switch PreviewTap.of(url.absoluteString, previews: task?.effectiveLocalBrowserPages ?? []) {
        case let .open(p): openPreview(p.url); return .handled
        case .serverFile where NetOpen.kind(url.absoluteString) == .web: serverFileNote = true; return .handled
        case .serverFile, .other: return LinkOpening.handle(url)
        }
    }

    private var own: Bool { store.canOwn(task) }
    private var canArchive: Bool { store.canArchive(task) }

    /// Multiplayer: who answered each question card, when it was someone else ("Answered by Alice").
    private var answeredBy: [String: String] { d.answeredBy }

    /// The agent's step list as the server keeps it (Task.plan, Plan.swift).
    private var steps: [PlanItem]? { task?.plan }

    private var isWorking: Bool { task?.busy == true || task?.status == "working" || outbox.contains { $0.accepted } }
    private var showSkeleton: Bool { !loaded && events.isEmpty && firstMessage == nil && loadError == nil }
    private var showLoadFailed: Bool { !loaded && events.isEmpty && firstMessage == nil && loadError != nil }

    /// The task's prompt as the first message while the server's chat has no message of the person yet.
    private var firstMessage: ChatEvent? { d.firstMessage }

    /// One row of the chat (a row inside a folded turn too).
    @ViewBuilder private func chatRow(_ r: ChatRow, last: String?) -> some View {
        switch r {
        case let .event(e) where (e.kind == "ask" || e.kind == "done") && !e.id.hasPrefix(Self.localPrefix):
            // Answered and closed cards (and older done cards) fold to one line.
            FoldedCard(event: e, answer: e.kind == "done" ? d.doneAnswers[e.id] : d.askAnswers[e.id], open: unfolded.contains(e.id), owner: teammate?.name, answeredBy: d.answeredBy[e.id]) {
                if unfolded.contains(e.id) { _ = unfolded.remove(e.id) } else { _ = unfolded.insert(e.id) }
            }
            .equatable()
        case let .event(e) where e.id.hasPrefix(VoiceOutbox.prefix):
            // A voice message on its way; one that finally failed offers Retry and Delete (its WAV is kept).
            let item = d.voiceItems[e.id]
            EventView(event: e, sending: item?.failed == nil, notSent: item?.failed,
                      retry: item.map { it in { voiceOutbox.retry(it.id, store: store) } },
                      discard: item.map { it in { withAnimation { voiceOutbox.discard(it.id) } } })
            .equatable()
        case let .event(e) where e.id.hasPrefix(Self.localPrefix):
            // Same height as the sent message, so nothing moves when Taskdesk's copy replaces it.
            EventView(event: e, sending: true).equatable()
        case let .event(e):
            let canReact = !store.offline && task?.status != "archived"
            let reactMe = store.multiplayer ? store.me?.person : nil
            let reactList = Reactions.applying(e.reactions, pending: model.pendingReacts[e.id] ?? [], who: reactMe)
            let chips = Reactions.chips(reactList, me: reactMe)
            let cite = d.cites[e.id]
            let replyIds = d.replies[e.id] ?? []
            EventView(event: e, author: d.authors[e.id], answeredBy: d.answeredBy[e.id], owner: teammate?.name,
                      sendingNow: sendingNow.contains(e.id),
                      liveQueue: task?.liveMessages ?? (task?.provider == nil || task?.provider == "claude"),
                      busy: task?.busy == true,
                      editingQueued: editingQueued.contains(e.id),
                      sendNow: e.queued == true ? { queuedAction("send-now", e) } : nil,
                      editQueued: e.queued == true && e.voice == nil && !(e.text ?? "").isEmpty ? { editQueuedMessage(e) } : nil,
                      cancelQueued: e.queued == true ? { queuedAction("cancel-queued", e) } : nil,
                      voiceBusy: voiceBusy.contains(e.id),
                      voiceCancel: { voiceAction("voice-cancel", e) },
                      voiceRetry: { voiceAction("voice-retry", e) },
                      reply: d.quotable.contains(e.id) ? { startQuote(e) } : nil,
                      showQuote: { q in showQuoted(q, reply: e.id) },
                      fork: forkAction(e), rewind: rewindAction(e),
                      canActNotice: activeNoticeIds.contains(e.id),
                      onNoticeAction: handleNoticeAction,
                      openTask: openTask,
                      jobNameOf: { jobId in jobName(for: jobId) },
                      onOpenSchedule: task?.workflow != nil ? { showBot = true } : nil,
                      cite: cite,
                      jumpToEvent: { id in jumpToEvent(id) },
                      replyCount: replyIds.count,
                      showReplies: replyIds.first.map { target in { jumpToEvent(target) } },
                      reactionChips: chips,
                      canReact: canReact,
                      onReact: canReact ? { emoji, on in reactTo(e.id, emoji: emoji, on: on) } : nil,
                      speaking: speaker.speakingId == e.id,
                      onSpeak: e.kind == "assistant" ? { speaker.toggle(id: e.id, text: cite?.body ?? e.text ?? "") } : nil)
            .equatable()
            if canRunHere, e.kind == "assistant", let blocks = e.shellBlocks {
                ShellButtons(blocks: blocks) { block in
                    terminal = .init(body: ["kind": "block", "eventId": e.id, "block": block])
                }
            }
        case let .tools(list): ToolGroup(tools: list, live: isWorking && r.id == last, developer: store.developer, taskId: taskId)
        case .turn: EmptyView()
        }
    }

    private var activeNoticeIds: Set<String> {
        let waitingRoom = task?.placeWait != nil && task?.busy != true
        guard !isWorking || waitingRoom else { return [] }
        let showLimitCard = task?.pending == "limit" && task?.status == "input"
        var out: Set<String> = []
        var sawTurn = false
        var addedPrioritize = false
        for e in events.reversed() {
            if e.kind == "user" || e.kind == "assistant" {
                sawTurn = true
                if !waitingRoom || addedPrioritize { break }
                continue
            }
            if (e.kind == "status" || e.kind == "error"), case .notice(let n) = e.item, let action = n.action {
                if action.key == .prioritize {
                    if waitingRoom && !addedPrioritize {
                        out.insert(e.id)
                        addedPrioritize = true
                    }
                    continue
                }
                if sawTurn || isWorking { continue }
                if showLimitCard && (action.key == .switchAccount || action.key == .signIn) { continue }
                out.insert(e.id)
            }
        }
        return out
    }

    /// True while a Waiting for room notice already shows the waiting status and Prioritize button in the stream.
    private var hasPrioritizeNotice: Bool {
        guard task?.placeWait != nil && task?.busy != true else { return false }
        let ids = activeNoticeIds
        return events.contains { e in
            guard ids.contains(e.id), case .notice(let n) = e.item else { return false }
            return n.action?.key == .prioritize
        }
    }

    private func handleNoticeAction(_ a: ChatItem.Action) {
        switch a.key {
        case .retry:
            if let text = a.arg, !text.isEmpty {
                Task { try? await store.api?.reply(taskId, text: text, mode: "continue"); _ = await store.refresh() }
            }
        case .switchAccount, .signIn:
            showAccounts = true
        case .move:
            if let t = task, let target = store.places.first(where: { !$0.isAuto && $0.id != (t.place ?? "mac") }) {
                move(to: target, t)
            }
        case .prioritize:
            Task { await store.run(taskId, "start-now") }
        case .unknown:
            break
        }
    }

    private func jobName(for jobId: String?) -> String? {
        guard let jobId, !jobId.isEmpty else { return nil }
        if jobId == "inbox" { return tr("Inbox") }
        if jobId == "setup" { return tr("Setup") }
        if let job = task?.workflow?.jobs.first(where: { $0.id == jobId }) {
            if let title = job.title, !title.isEmpty { return title }
            let line = (job.prompt ?? "").components(separatedBy: "\n").first?.trimmingCharacters(in: .whitespaces) ?? ""
            return line.isEmpty ? nil : String(line.prefix(48))
        }
        return nil
    }

    /// Where a row is in the chat's rows (one inside a folded turn: that turn's place, opened).
    private func rowIndex(_ id: String) -> Int? {
        rows.firstIndex { r in
            if r.id == id { return true }
            guard case let .turn(tid, inner, _, _, _) = r, inner.contains(where: { $0.id == id }) else { return false }
            unfolded.insert(tid)
            return true
        }
    }

    /// What makes the chat scroll by itself (`autoScroll`): one handler, so two animated scrolls never fight.
    private struct ScrollTrigger: Equatable {
        var rows: Int
        var dock: Set<String>
        var working: Bool
        var sent: Int
        var loaded: Bool
    }
    var body: some View {
        // The height the screen gives (below the navigation bar, above the keyboard), never what the content asks for:
        // measured on the whole screen with onGeometryChange (ChatLayout), not with a GeometryReader around it, which
        // built the whole chat again on every height change (each frame while the keyboard moves).
        let allRows = d.rows
        ScrollViewReader { proxy in
            ScrollView {
                // A plain VStack: a LazyVStack with a bottom anchor drops rows and jumps while the keyboard or a card changes height.
                VStack(alignment: .leading, spacing: 14) {
                    Color.clear.frame(height: 0).id("top")
                    if showSkeleton { ChatSkeleton().transition(.opacity) }
                    if showLoadFailed, let loadError {
                        ChatLoadFailed(message: loadError) { Task { await load() } }
                    }
                    // Scrolled up to the oldest shown row: the next page loads by itself, and the chat stays where it was.
                    // (Where it really is on screen, not onAppear: in this plain VStack every row "appears" at once.)
                    if allRows.count > pageLength {
                        VStack(alignment: .leading, spacing: 10) { SkeletonRows(count: 2) }.padding(.vertical, 6)
                            .onGeometryChange(for: Bool.self, of: { $0.frame(in: .scrollView).maxY > -300 }) { near in
                                layout.spinnerNear = near
                                loadEarlierIfNear()
                            }
                    }
                    let last = allRows.last?.id
                    ForEach(allRows.suffix(pageLength)) { r in
                        switch r {
                        case let .turn(id, inner, ms, stopped, foldId):
                            let shownInner = inner.isEmpty ? (foldId.flatMap { model.loadedFolds[$0] } ?? []) : inner
                            let isLoading = foldId.map { model.loadingFolds.contains($0) } ?? false
                            TurnFoldLine(label: TurnFold.label(ms: ms, stopped: stopped) { tr($0, $1) }, open: unfolded.contains(id), loading: isLoading) {
                                if unfolded.contains(id) {
                                    _ = unfolded.remove(id)
                                } else {
                                    _ = unfolded.insert(id)
                                    if inner.isEmpty, let fid = foldId {
                                        Task { await model.loadFold(fid) }
                                    }
                                }
                            } content: {
                                ForEach(shownInner) { chatRow($0, last: last) }
                            }
                        default: chatRow(r, last: last)
                        }
                        if store.developer, let changed = model.d.turnFiles[r.id], !changed.isEmpty {
                            Button { turnChangesSheet = changed } label: {
                                HStack(spacing: 6) {
                                    Image(systemName: "doc.badge.ellipsis").font(.system(size: 12))
                                    Text(TurnFold.filesChangedLabel(changed.count) { tr($0, $1) }).font(.callout)
                                }
                                .foregroundStyle(Palette.inkFaint)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    // The agent's text while it writes (the push stream's `delta`): where its message will be. Only the
                    // bubble observes it; it follows the text to the end while the person is at the newest part.
                    StreamingBubble(live: model.live) {
                        if layout.atNewest(card: !dockIds.isEmpty) { proxy.scrollTo("bottom", anchor: .bottom) }
                    }
                    if isWorking && !hasPrioritizeNotice { workingLine }
                    if let t = task, t.pending == "limit", t.status == "input" { limitRow(login: t.limitLogin == true, noModel: t.limitNoModel == true, failed: t.limitFailed, removed: t.limitRemoved) }
                    if let t = task, !t.busy, t.status == "input", t.pending == "error" || t.pending == "stopped" { resumeLine(error: t.pending == "error") }
                    if dockIds.isEmpty, replyArchive { replyArchiveRow }
                    // The open card, at the end of the chat: it scrolls with the messages like any of them. Folded to one
                    // line once the person sent something while it stays open, so their message and the answer show.
                    if !dockIds.isEmpty, dockFolded, let id = openCardId {
                        DockLine(text: dockLineText, icon: "chevron.up") {
                            withAnimation(Motion.tap) { cardFold = nil; cardOpened = id; cardOpenedAt = sentAfterCard }
                            cardJump += 1
                        }
                        .accessibilityHint(tr("Shows the whole card"))
                        .id("card")
                        .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { layout.dockHeight = $0 }
                        .onGeometryChange(for: CGFloat.self, of: { $0.frame(in: .scrollView).minY }) { layout.cardTop = $0; updateCardInSight() }
                            .onGeometryChange(for: CGFloat.self, of: { $0.frame(in: .named(ChatFollow.content)).minY }) { y in
                                if let id = openCardId { cardPlace = .init(id: id, y: y) }
                            }
                    } else if !dockIds.isEmpty {
                        dockContent
                            .disabled(store.offline)
                            .opacity(store.offline ? 0.55 : 1)
                            .id("card")
                            .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { layout.dockHeight = $0 }
                            .onGeometryChange(for: CGFloat.self, of: { $0.frame(in: .scrollView).minY }) { layout.cardTop = $0; updateCardInSight() }
                            .onGeometryChange(for: CGFloat.self, of: { $0.frame(in: .named(ChatFollow.content)).minY }) { y in
                                if let id = openCardId { cardPlace = .init(id: id, y: y) }
                            }
                    }
                    // Where the chat ends: whether the person is at the newest part (auto-scroll only then).
                    Color.clear.frame(height: 1).id("bottom")
                        .onGeometryChange(for: CGFloat.self, of: { $0.frame(in: .scrollView).minY }) { y in
                            layout.bottomY = y
                            // iOS 17 has no scroll geometry: the chat's end close to the top of the reply box.
                            if #unavailable(iOS 18) { setAtEnd(y < layout.sightLine + 24) }
                        }
                }
                .padding(.horizontal, 16).padding(.vertical, 12)
                .coordinateSpace(.named(ChatFollow.content))
                // A wide screen (iPad, the chat full width): the chat keeps a readable line length in the middle.
                .frame(maxWidth: Readable.width).frame(maxWidth: .infinity)
            }
            // Opens at the newest message, no visible scroll; holds still while the person reads above the bottom.
            .modifier(ChatFollow(atEnd: atEnd, readingCard: readingCard, card: dockIds.isEmpty ? nil : cardPlace) { setAtEnd($0) })
            #if DEBUG
            .overlay(alignment: .topLeading) {
                // ChatHoldTests reads how the chat holds still (never shown: no size, no colour).
                Text(verbatim: "atEnd=\(atEnd) readingCard=\(readingCard) inSight=\(cardInSight)")
                    .font(.system(size: 1)).opacity(0.01).frame(width: 1, height: 1)
                    .accessibilityIdentifier("chatScrollState")
            }
            #endif
            .overlay(alignment: .bottom) {
                if !atEnd, let seen = seenAtLeave {
                    let n = ChatScroll.newSince(events.dropFirst(seen).map(\.kind), seen: 0)
                    if n > 0 {
                        NewMessagesPill(text: ChatScroll.pillText(n)) {
                            setAtEnd(true)
                            withAnimation(.snappy) { proxy.scrollTo("bottom", anchor: .bottom) }
                        }
                        .padding(.bottom, 10)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                    }
                }
            }
            .background(Palette.bg)
            .scrollDismissesKeyboard(.interactively)
            // Once, after the first layout: the very bottom, also under a tall card, without animation. Opened higher
            // up, the chat counted as scrolled up and every new message showed the pill.
            .onAppear { DispatchQueue.main.async { proxy.scrollTo("bottom", anchor: .bottom) } }
            .onChange(of: ScrollTrigger(rows: allRows.count, dock: dockIds, working: isWorking, sent: model.sent, loaded: loaded)) { old, new in
                autoScroll(proxy, from: old, to: new)
            }
            .onChange(of: shown) { _, _ in
                guard let a = layout.earlierAnchor else { return }
                DispatchQueue.main.async {
                    proxy.scrollTo(a, anchor: .top)
                    // Let the scroll settle before the next page may load (the spinner is off screen again).
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { layout.earlierAnchor = nil; loadEarlierIfNear() }
                }
            }
            .onChange(of: cardJump) { _, _ in withAnimation(.snappy) { proxy.scrollTo("card", anchor: .top) }; settleAtEnd() }
            // A tap on a quote: the quoted message in the middle of the screen (an older page loads first).
            .onChange(of: quoteJump?.n) { _, _ in
                guard let id = quoteJump?.id else { return }
                if let i = rowIndex(id), i < hiddenRows { shown += hiddenRows - i + 5 }
                DispatchQueue.main.async { withAnimation(.snappy) { proxy.scrollTo(id, anchor: .center) }; settleAtEnd() }
            }
            // Earlier pages may load once the chat from Taskdesk is in and laid out at its newest part; they load only
            // when the person scrolls up to the oldest shown row.
            .task(id: loaded) {
                guard loaded else { return }
                try? await Task.sleep(for: .milliseconds(450))
                layout.pagingReady = true
                loadEarlierIfNear()
                #if DEBUG
                // `-demoScrollTop 1`: the chat scrolled to its start (the line back to the card shows).
                if UserDefaults.standard.bool(forKey: "demoScrollTop") { try? await Task.sleep(for: .milliseconds(400)); proxy.scrollTo("top", anchor: .top) }
                // `-demoQuote <event id>`: that message quoted above the reply box (no keyboard), for the screenshots.
                if let q = UserDefaults.standard.string(forKey: "demoQuote"), let e = events.first(where: { $0.id == q }) { startQuote(e, focus: false) }
                #endif
            }
        }
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 6) {
                if store.offline { OfflineNote().padding(.horizontal, 12).padding(.top, 6) }
                // The agent's newest page, until it is opened here (#1413). Not while the keyboard is up: with it, the
                // step list and a card the row could push the reply box behind the keyboard; it comes back after.
                if let p = unseenPreview, !focused {
                    PreviewPending(preview: p) { openPreview(p.url) }
                        .padding(.horizontal, 12).padding(.top, 6)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
                // Offline: view only. The cards and the reply box show, but nothing can be picked or sent.
                Group {
                    dockArea
                    // The agent's steps (Claude Code's own list), from two on, while one is open.
                    // Only while the agent works, like the web (web/Chat.tsx): an idle task has no step in progress to show.
                    // With the keyboard up only its one line (the open list could push the reply box behind the keyboard).
                    if isWorking, let s = steps, Plan.shows(s) {
                        StepStrip(plan: s, compact: focused, expand: { focused = false }).padding(.horizontal, 12)
                    }
                    composer
                }
                .disabled(store.offline)
                .opacity(store.offline ? 0.55 : 1)
            }
            // The same width as the chat above it.
            .frame(maxWidth: Readable.width).frame(maxWidth: .infinity)
            .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { layout.insetHeight = $0; updateCardInSight() }
            .animation(.snappy, value: cardInSight)
            .animation(.snappy, value: focused)
            // Solid from the top of the dock down past the home indicator: no chat text shows between the cards,
            // the reply box and the screen's edge while the chat scrolls behind them.
            .background {
                Palette.bg.ignoresSafeArea(edges: .bottom)
                    .overlay(alignment: .top) { Rectangle().fill(Palette.line).frame(height: 0.5) }
            }
        }
        // The task's whole topic under the top bar (the bar itself has no room next to its buttons): one line, a tap
        // shows all of it.
        // iPad: files and pictures dragged in from another app (Files, Photos, Safari) attach to the reply, as a paste does.
        .onDrop(of: [.image, .data], isTargeted: $dropTarget) { providers in
            guard !store.offline, voice.phase == .idle else { return false }
            files.addPasted(providers, api: store.api)
            return true
        }
        .overlay {
            if dropTarget {
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .strokeBorder(Palette.ink.opacity(0.5), style: StrokeStyle(lineWidth: 2, dash: [8, 6]))
                    .padding(8).allowsHitTesting(false)
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            VStack(spacing: 0) {
                sideTabs
                topicBar
                    // The note after a decision ("Sent · nothing else needs you", Undo, Next) as a small pill in the title
                    // line for 3 s: it covers no button of the top bar and no option of a card. A swipe or a tap on it
                    // puts it away at once.
                    .overlay {
                        if let f = store.flash {
                            FlashBar(flash: f, undo: {
                                HardwareKeyboard.shared.tapped("undo")
                                store.flash = nil
                                f.undo?()
                                if let id = f.reopen, id != taskId { openTask(id) }
                            }, next: {
                                store.flash = nil
                                if let id = f.next { openTask(id) }
                            }, compact: true)
                            .padding(.horizontal, 12).padding(.bottom, 3)
                            .gesture(DragGesture(minimumDistance: 8).onEnded { _ in store.flash = nil })
                            .onTapGesture { store.flash = nil }
                            .transition(.opacity.combined(with: .scale(scale: 0.95)))
                            .task(id: f.id) {
                                try? await Task.sleep(for: .seconds(3))
                                if store.flash?.id == f.id { store.flash = nil }
                            }
                        }
                    }
                    .animation(.snappy, value: store.flash)
                if !linearIssues.isEmpty { linearBar }
            }
        }
        // The visible chat: this height less the reply box (the keyboard makes it smaller). Into ChatLayout, not state.
        .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { h in layout.viewHeight = h; updateCardInSight() }
        .navigationTitle(task?.title ?? tr("Chat"))
        .navigationBarTitleDisplayMode(.inline)
        // The topic bar's background covers the bar's area; no second material of the bar's own on top.
        .toolbarBackground(.hidden, for: .navigationBar)
        // The title shows whole in the topic bar below; the bar's own title would only show a few letters. Removed,
        // not covered by an empty title item: the iPhone Duo's side strip has no place for such an item, and the
        // system left it at the bottom of the screen as an empty glass circle (scripts/duo-poses.sh).
        .modifier(NoBarTitle())
        .toolbar {
            // iOS 17: an empty title item instead (no `.toolbar(removing: .title)` there; no Duo either).
            if #unavailable(iOS 18) {
                ToolbarItem(placement: .principal) { Color.clear.frame(width: 1, height: 1).accessibilityHidden(true) }
            }
            // Later and Archive: small buttons in the top bar (the bottom holds only the reply box and the mic).
            if own, let t = task {
                ToolbarItem(placement: .topBarTrailing) { laterButton(t) }
            }
            if canArchive, let t = task {
                ToolbarItem(placement: .topBarTrailing) {
                    // ⌃⌘A on a keyboard, as Archive in Mail.
                    if t.status == "archived" {
                        Button { Task { await store.run(taskId, "unarchive") } } label: { Label(tr("Unarchive"), systemImage: "tray.and.arrow.up") }
                            .keyboardShortcut("a", modifiers: [.control, .command])
                    } else {
                        Button { HardwareKeyboard.shared.tapped("archive"); archive() } label: { Label(ArchiveWord.shown(t.archiveLabel), systemImage: "archivebox") }
                            .keyboardShortcut("a", modifiers: [.control, .command])
                    }
                }
            }
            // The pages the agent opened in the preview: their button is in the topic line below (`PreviewButton`),
            // always in sight; this bar folds its buttons into ⋯ where it has no room (#1413).
            // On two columns the list's bar has the globe already: there it sits in ⋯ (`menuItems`). On the open iPhone
            // Duo every bar button and the tabs share the side strip, which the system does not fold when it runs out
            // of height (a Live Activity in the strip): the chat's buttons then lay over the tab bar.
            if store.hasBrowser, browserBeside == nil {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { if let browserBeside { browserBeside(nil) } else { showBrowser = true } } label: { Label(tr("Server browser"), systemImage: "globe") }
                }
            }
            // The setup session (docs/phone-setup.md): its checklist as a sheet.
            if let n = setupOpen {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showSetup = true } label: { Text(n > 0 ? tr("Setup · {n} open", ["n": n]) : tr("Setup")) }
                }
            }
            // The ⋯ menu is the system's own overflow (secondaryAction), not a Menu of ours: where the bar has no room
            // (the closed Duo's side strip) the other buttons join that same menu, so each action stays one tap away
            // instead of sitting in a nested, folded "⋯" row.
            ToolbarItemGroup(placement: .secondaryAction) { menuItems }
        }
        .onAppear { visible = true }
        .onDisappear { visible = false }
        .modifier(ChatDelete(task: $deleting, store: store) { _ in if visible { close() } })
        .modifier(ChatPanelSheets(store: store, taskId: taskId, task: task, own: own, showDetails: $showDetails, terminal: $terminal, showFolderRef: $showFolderRef, onPickFolder: { label in
            draftBox.text = FolderRefRules.insertFolder(draftBox.text, label: label, replaceTrailingAt: folderRefFromAt)
            folderRefFromAt = false
        }))
        .sheet(item: $rewindTarget) { target in
            if let api = store.api {
                RewindSheet(api: api, id: taskId, messages: target.messages, restored: restoreDraft)
            }
        }
        .sheet(item: $commandPage) { page in commandView(page).environmentObject(store) }
        .confirmationDialog(tr("Hand over to…"), isPresented: $handingOver, titleVisibility: .visible) {
            ForEach(recipients) { person in
                Button(person.id == task?.owner ? tr("Take back offer") : person.name) {
                    Task { await store.run(taskId, "handover", body: ["to": person.id]) }
                }
            }
        }
        .alert(tr("Clear conversation"), isPresented: $clearConversation) {
            Button(tr("Cancel"), role: .cancel) {}
            Button(tr("Clear conversation"), role: .destructive) {
                Task { await runCommandAction("clear") }
            }
        } message: { Text(tr("Start a new conversation in this chat (its messages stay)")) }
        .sheet(isPresented: $showAccounts) { AccountSwitchView(login: task?.limitLogin == true, taskId: taskId) }
        .sheet(isPresented: $showHomeIp) {
            NavigationStack {
                HomeIpView().toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button(tr("Done")) { showHomeIp = false } }
                }
            }.environmentObject(store)
        }
        .sheet(isPresented: $showBot) { BotSheet(taskId: taskId).environmentObject(store) }
        .sheet(isPresented: $showSetup, onDismiss: { Task { setupOpen = await SetupChecklist.openCount(store.api, taskId: taskId) } }) {
            if let api = store.api { SetupChecklistSheet(api: api) }
        }
        .sheet(isPresented: $showLinearSheet) { LinearIssuesSheet(issues: linearIssues) }
        .task(id: taskId) {
            linearIssues = []
            setupOpen = await SetupChecklist.openCount(store.api, taskId: taskId)
        }
        .task(id: "\(taskId):\(events.count)") {
            guard let api = store.api else { return }
            try? await Task.sleep(for: .milliseconds(250))
            guard !Task.isCancelled else { return }
            if let list = try? await api.linearIssues(taskId), !Task.isCancelled { linearIssues = list }
        }
        .task(id: "\(taskId):\(task?.pending ?? ""):\(task?.status ?? ""):\(task?.provider ?? ""):\(task?.place ?? ""):\(own)") {
            switchingProvider = nil
            guard let t = task, t.pending == "limit", t.status == "input", t.incognito != true, t.limitLogin != true, own, let api = store.api else {
                limitOffers = []
                return
            }
            let away = t.place != nil && t.place != "mac"
            if let offers = try? await api.limitOffers(for: t.provider, away: away), !Task.isCancelled { limitOffers = offers }
        }
        #if DEBUG
        // Simulator shots: `-demoBotSheet 1` opens the Bot's page.
        .task { if UserDefaults.standard.bool(forKey: "demoBotSheet") { try? await Task.sleep(for: .seconds(1)); showBot = true } }
        // `-demoBugReport 1`: the bug report sheet about this task, for screenshots (SHOTS_ONLY=bugreport, light and dark).
        .task { if UserDefaults.standard.bool(forKey: "demoBugReport") { try? await Task.sleep(for: .seconds(1)); openReport() } }
        // `-demoModels 1` opens the model picker (`-demoModelTab <provider>` on that provider's tab, `fav` on ♥).
        .task { if UserDefaults.standard.bool(forKey: "demoModels") { try? await Task.sleep(for: .seconds(3)); showModels = true } }
        #endif
        .sheet(item: $bugReport, onDismiss: { Task { await load() } }) { r in BugReportSheet(request: r).environmentObject(store) }
        .sheet(item: $exported) { f in ActivityView(items: [f.url]) }
        .sheet(isPresented: $showLinks) {
            LinkPickerSheet(links: ChatLinks.extract(events)) { url in
                if let u = URL(string: url) { _ = openLink(u) }
            }
        }
        .sheet(isPresented: $showModels) {
            if let t = task, let api = store.api {
                ModelPicker(current: ModelPicker.current(of: t), picked: t.traits, autoMode: t.route?.mode, personMode: store.personal?.routeMode ?? "balanced", api: api, startTab: UserDefaults.standard.string(forKey: "demoModelTab").map { $0 == "fav" ? ModelRows.fav : $0 },
                            onTraits: setTraits, onAutoMode: setRouteMode) { provider, model in
                    showModels = false
                    setModel(provider, model)
                }
            }
        }
        .alert(tr("Rename"), isPresented: $renaming) {
            TextField(tr("Title"), text: $newTitle)
            Button(tr("Cancel"), role: .cancel) {}
            Button(tr("Rename")) { rename(newTitle) }
        }
        // The chat's keys with a keyboard (PhoneKeys.swift): reply, a card's number, Archive, Later.
        .background { KeyCommands(ids: ["reply.open", "cards.pick", "task.archive", "task.remind"]) { id, n in key(id, n) } }
        // H: Later's times (the top bar's menu cannot be opened from a key).
        .confirmationDialog(tr("Remind me later…"), isPresented: $laterByKey, titleVisibility: .visible) {
            Button(tr("In 1 hour")) { setReminder(remindIn(hours: 1)) }
            Button(tr("In 3 hours")) { setReminder(remindIn(hours: 3)) }
            Button(tr("Tomorrow 9:00")) { setReminder(tomorrowMorning()) }
            Button(tr("Monday 9:00")) { setReminder(RemindTime.nextMonday()) }
            Button(tr("At…")) { showRemindPicker = true }
            Button(tr("Cancel"), role: .cancel) {}
        }
        // "Remind at…": any day and time.
        .sheet(isPresented: $showRemindPicker) {
            RemindPicker { date in setReminder(date.timeIntervalSince1970 * 1000) }
                .presentationDetents([.large])
        }
        // "N files changed": sheet listing the files edited in that turn (developer view only).
        .sheet(isPresented: Binding(get: { turnChangesSheet != nil }, set: { if !$0 { turnChangesSheet = nil } })) {
            let changed = turnChangesSheet ?? []
            NavigationStack {
                List(changed, id: \.self) { path in
                    Text(path)
                        .font(.system(.callout, design: .monospaced))
                        .foregroundStyle(Palette.ink)
                }
                .navigationTitle(TurnFold.filesChangedLabel(changed.count) { tr($0, $1) })
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(tr("Done")) { turnChangesSheet = nil }
                    }
                }
            }
            .presentationDetents([.medium, .large])
        }
        // A card that asks for a written answer: the reply box is its field (its placeholder says so). No keyboard by
        // itself: on a phone it would cover the dock and the options.
        // Leaving the task stops the pending "Up next" (it would open another task later).
        // A page the agent opens while this chat is open (`ui` open_artifact): beside the chat on two pages, as the
        // desktop app opens its pane; on one page the "Open preview" row at the bottom offers it until it is opened
        // (PreviewSeen, #1413).
        .onChange(of: taskId, initial: true) { _, id in previewOpenedAt = PreviewSeen.seen(id) }
        .onChange(of: task?.effectiveLocalBrowserPages.first?.at, initial: true) { _, at in
            guard let t = task else { return }
            let newest = at ?? 0
            guard let seen = seenPreviewAt else { seenPreviewAt = newest; return }
            guard newest > seen, let p = t.effectiveLocalBrowserPages.first else { return }
            seenPreviewAt = newest
            if let previewBeside { markPreviewSeen(p.at); previewBeside(p.url) }
        }
        .fullScreenCover(isPresented: $showPreviews) { PreviewsSheet(previews: task?.effectiveLocalBrowserPages ?? [], api: store.api, taskId: taskId, start: previewStart) }
        // Links in the chat and on the cards: a path on the server opens its preview or says why it cannot (#1413).
        // One action for the chat's life (ChatModel): a new one on each build changed every message's environment.
        .environment(\.openURL, model.openURL { openLink($0) })
        .alert(tr("This file is on the server; ask the agent to open it in the local browser."), isPresented: $serverFileNote) {
            Button(tr("OK"), role: .cancel) {}
        }
        .fullScreenCover(isPresented: $showBrowser) { if let api = store.api { LiveBrowserView(api: api, url: nil, taskId: taskId) } }
        .task { await load(); await store.loadPlaces(); if loaded, let t = task, store.isUnread(t) { await store.markSeen(t, unread: false) } }
        #if DEBUG
        // Screenshots: `-demoPreviews 1` opens the task's previews once they are in (`-demoPreviewPage <n>` one of them).
        .task {
            guard UserDefaults.standard.bool(forKey: "demoPreviews") else { return }
            var tries = 0
            while (task?.effectiveLocalBrowserPages ?? []).isEmpty, tries < 40 { try? await Task.sleep(for: .milliseconds(250)); tries += 1 }
            if let p = task?.effectiveLocalBrowserPages, !p.isEmpty {
                let n = Int(UserDefaults.standard.string(forKey: "demoPreviewPage") ?? "")
                openPreview(n.flatMap { p.indices.contains($0) ? p[$0].url : nil })
            }
        }
        #endif
        .onAppear {
            startPoll()
            model.setLinks { openLink($0) }
            #if DEBUG
            // Simulator walkthroughs: `-demoDraft <text>` fills the reply box, `-demoAttach <paths>` attaches files, `-demoSend 1` sends it after 2 s, `-demoDictation recording` shows that state.
            let d = UserDefaults.standard
            if let t = d.string(forKey: "demoDraft") { draft = t }
            // `-demoAttach "/path/a.png,/path/b.pdf"`: attaches these files (uploads them) as the paperclip would.
            if let list = d.string(forKey: "demoAttach"), files.isEmpty { files.addFiles(list.split(separator: ",").map { URL(fileURLWithPath: String($0)) }, api: store.api) }
            if let t = d.string(forKey: "demoType") { // types the text letter by letter with the keyboard open, then sends with `-demoSend 1`
                focused = true
                Task {
                    try? await Task.sleep(for: .seconds(1.5))
                    for c in t { draft.append(c); try? await Task.sleep(for: .milliseconds(90)) }
                    if d.bool(forKey: "demoSend") { try? await Task.sleep(for: .seconds(0.6)); await sendDraft() }
                }
            } else if d.bool(forKey: "demoSend"), !Self.demoSent {
                // Once per launch: the task that opens next ("Up next") must not send the same text.
                Self.demoSent = true
                Task { try? await Task.sleep(for: .seconds(2)); await sendDraft() }
            }
            if d.string(forKey: "demoDictation") == "recording" { dictation.state = .recording; dictation.level = 0.6 }
            // `-demoVoice locked`: the recording state for screenshots (no microphone in the simulator).
            if let v = d.string(forKey: "demoVoice") {
                if v == "hint" { voice.showHint(for: 60) } else {
                    voice.begin()
                    voice.started = Date().addingTimeInterval(-7)
                    for i in 0 ..< 120 {
                        let x = Double(i)
                        let a: Double = abs(sin(x * 0.37))
                        let b: Double = 0.5 + 0.5 * abs(cos(x * 0.11))
                        voice.push(Float(0.15 + 0.7 * a * b))
                    }
                    dictation.state = .recording
                    dictation.level = 0.5
                    switch v {
                    case "cancel": voice.drag = CGSize(width: -70, height: 0)
                    case "lock": voice.drag = CGSize(width: 0, height: -45)
                    case "locked": voice.phase = .locked
                    default: break
                    }
                }
            }
            if d.bool(forKey: "demoArchive"), !Self.demoArchived {
                Self.demoArchived = true
                DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { archive() }
            }
            if let f = d.string(forKey: "demoDictateUI") {
                Task {
                    try? await Task.sleep(for: .seconds(1.5))
                    try? await dictation.playDemo(f)
                    if d.bool(forKey: "demoSendWhileLive") {
                        Dictation.demoLog("demo send while live, box: \(draft)")
                        await sendDraft()
                    } else if let t = await dictation.finish(api: store.api) { draft = t }
                }
            }
            #endif
        }
        // Leaving the chat never ends a recording (VoiceRecorder): it goes on, and the RecordingPill shows it.
        .onDisappear { speaker.stop(); model.stopPoll(); DictationJobs.shared.hide(taskId); VoiceRecorder.shared.hide(taskId) }
        // A dictated text that is ready goes into the box while it shows (else into the saved draft, DictationJobs).
        .onAppear {
            files.onImageAdded = { n in draftBox.text = ImageRefRules.insertRef(draftBox.text, n) }
            files.onImageRemoved = { n in draftBox.text = ImageRefRules.dropRef(draftBox.text, n) }
            DictationJobs.shared.show(taskId) { said in draft = LiveSpeech.join(draft, said) }
            VoiceRecorder.shared.show(taskId)
        }
        // Back in front (from the background or another app): the poll may have stopped or hung on the old network,
        // so it starts again and the chat loads at once (#1322).
        .onChange(of: phase) { _, p in
            guard p == .active else { return }
            startPoll()
            Task { @MainActor in await load() }
        }
        // The phone changed networks: load the chat at once and again while the new path forms (MeshNet.changed).
        .onReceive(NotificationCenter.default.publisher(for: MeshNet.changed)) { _ in
            startPoll()
            Task { @MainActor in
                for wait in [0.3, 1, 1.5, 2, 3] {
                    try? await Task.sleep(for: .seconds(wait))
                    await load()
                    if error == nil { return }
                }
            }
        }
        // Shared into this task ("Share to…", SharePicker.swift): the files attached, the text in the box, ready for my message.
        .onChange(of: store.sharedInto, initial: true) { _, s in takeShared(s) }
    }

    private func takeShared(_ s: Store.SharedInto?) {
        guard let s, s.task == taskId else { return }
        store.sharedInto = nil
        if !s.draft.text.isEmpty { draft = draft.isEmpty ? s.draft.text : draft + "\n\n" + s.draft.text }
        if !s.draft.files.isEmpty {
            files.addFiles(s.draft.files, api: store.api)
            for f in s.draft.files { try? FileManager.default.removeItem(at: f) }
        }
        focused = true
    }

    // MARK: Reply to one message (Quote.swift)

    // The messages a reply can quote: `d.quotable` (ChatModel, once per change of the chat).

    /// Reply (a message's menu): the quote goes above the reply box, and the box gets the keyboard.
    private func startQuote(_ e: ChatEvent, focus: Bool = true) {
        let who = Quotes.who(kind: e.kind, by: e.by, person: e.person, me: store.me?.person) { store.personName($0) ?? $0 }
        withAnimation(.snappy) { quote = .init(quote: Quote(who: who, excerpt: Quotes.excerpt(e.text ?? "")), eventId: e.id) }
        if focus { focused = true }
    }

    /// A tap on a quote: the chat scrolls to that message (by id, else the newest message with that excerpt before the
    /// reply `reply` that carries it).
    private func showQuoted(_ q: Quote, id: String? = nil, reply: String? = nil) {
        let target = id.flatMap { i in events.contains { $0.id == i } ? i : nil } ?? Quotes.source(events.filter { $0.kind == "user" || $0.kind == "assistant" }, q, reply: reply)?.id
        guard let target else { return }
        jumpToEvent(target)
    }

    /// Scrolls the chat to an event by id (loads earlier pages first via `quoteJump`).
    private func jumpToEvent(_ id: String) {
        quoteJump = (id, (quoteJump?.n ?? 0) + 1)
    }

    /// Toggles an emoji reaction on a message (`POST /api/tasks/:id/react`, web/reactions.ts).
    private func reactTo(_ eventId: String, emoji: String, on: Bool) {
        guard let api = store.api, !store.offline else { return }
        let p = Reactions.Pending(emoji: emoji, on: on)
        model.pendingReacts[eventId, default: []].append(p)
        Task {
            do {
                try await api.action(taskId, "react", body: ["eventId": eventId, "emoji": emoji, "on": on])
                await load()
            } catch {
                self.error = error.localizedDescription
            }
            if var list = model.pendingReacts[eventId], let idx = list.firstIndex(of: p) {
                list.remove(at: idx)
                if list.isEmpty { model.pendingReacts.removeValue(forKey: eventId) } else { model.pendingReacts[eventId] = list }
            }
        }
    }

    /// Edit a queued message: takes it out of the queue and puts its text and quote back into the reply box.
    private func editQueuedMessage(_ e: ChatEvent) {
        guard !editingQueued.contains(e.id), let api = store.api, !store.offline else { return }
        Haptics.decide()
        editingQueued.insert(e.id)
        Task {
            do {
                try await api.action(taskId, "cancel-queued", body: ["eventId": e.id])
                model.hide(e.id)
                let restored = QueuedEdit.restore(e.text ?? "", events: events, eventId: e.id)
                if let q = restored.quote { quote = q }
                if !restored.text.isEmpty {
                    let cur = draft.trimmingCharacters(in: .whitespacesAndNewlines)
                    draft = cur.isEmpty ? restored.text : restored.text + "\n\n" + draft
                }
                focused = true
            } catch {
                self.error = error.localizedDescription
            }
            editingQueued.remove(e.id)
            await load()
        }
    }

    // MARK: Views

    private var isThinkingRunning: Bool {
        guard task?.busy == true else { return false }
        let since = task?.turnStartedAt ?? 0
        for e in events.reversed() {
            if e.at < since { break }
            if e.kind == "tool" {
                if case .reasoning(let r) = e.item { return r.status == .running }
                if e.act == "think" && e.running == true { return true }
                return false
            }
            if e.kind == "assistant" { return false }
        }
        return false
    }

    private static func formatElapsed(_ ms: Double) -> String {
        let s = max(0, Int(ms / 1000))
        if s < 60 { return "\(s)s" }
        let m = s / 60, r = s % 60
        if m < 60 { return r > 0 ? "\(m)m \(r)s" : "\(m)m" }
        let h = m / 60, rm = m % 60
        return rm > 0 ? "\(h)h \(rm)m" : "\(h)h"
    }

    /// The Working line with what the agent does right now (Task.now), elapsed turn time, and Stop.
    private var workingLine: some View {
        HStack(spacing: 8) {
            WorkWave().frame(height: 16)
            let busy = task?.busy == true || outbox.contains { $0.accepted }
            if let wait = task?.placeWait, task?.busy != true {
                // Waiting for room (server/placement.ts): the web's chip and its Start now.
                Text(wait.reason.isEmpty ? tr("Waiting for room") : tr("Waiting for room: {reason}", ["reason": wait.reason])).font(.footnote).foregroundStyle(Palette.inkMuted).lineLimit(2)
            } else if busy && isThinkingRunning {
                Text(tr("Thinking")).font(.footnote).foregroundStyle(Palette.inkMuted).shimmer()
            } else if busy, let now = task?.now {
                Text(now.shown()).font(.footnote).foregroundStyle(Palette.inkMuted).lineLimit(1)
                if let step = now.stepText { Text("· \(step)").font(.caption).foregroundStyle(Palette.inkFaint).fixedSize() }
            } else {
                // Between turns: a message no turn has picked up yet (a new task) is a turn starting; after the
                // agent's own text it is the orchestrator deciding (web Chat.tsx `turnStarting`).
                let starting = d.turnStarting
                Text(busy ? tr("Working…") : starting ? tr("Starting…") : tr("Waiting for the orchestrator…")).font(.footnote).foregroundStyle(Palette.inkMuted)
            }
            if busy, let startedAt = task?.turnStartedAt {
                TimelineView(.periodic(from: .now, by: 1)) { ctx in
                    Text(Self.formatElapsed(max(0, ctx.date.timeIntervalSince1970 * 1000 - startedAt)))
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(Palette.inkFaint)
                        .fixedSize()
                }
            }
            Spacer(minLength: 6)
            if task?.placeWait != nil, task?.busy != true {
                Button { Task { await store.run(taskId, "start-now") } } label: {
                    Label(tr("Start now"), systemImage: "play.fill").font(.caption.weight(.semibold))
                        .padding(.horizontal, 10).frame(height: 26)
                        .overlay(Capsule().strokeBorder(Palette.line, lineWidth: 1))
                        .foregroundStyle(Palette.ink)
                }
                .buttonStyle(PressableStyle())
                .accessibilityHint(tr("Starts the chat on the server now"))
            } else if task?.busy == true {
                Button { Task { await store.run(taskId, "stop") } } label: {
                    Label(tr("Stop"), systemImage: "stop.fill").font(.caption.weight(.semibold))
                        .padding(.horizontal, 10).frame(height: 26)
                        .overlay(Capsule().strokeBorder(Palette.line, lineWidth: 1))
                        .foregroundStyle(Palette.ink)
                }
                .buttonStyle(PressableStyle())
                .accessibilityHint(tr("Stops the agent"))
            }
        }
    }

    /// The agent stopped (the person's Stop, or an error it could not get past after its own tries): Resume lets it go
    /// on where it was (POST /api/tasks/:id/resume), the web's "The agent stopped · Resume X" line.
    private func resumeLine(error: Bool) -> some View {
        HStack(spacing: 8) {
            Text(error ? tr("The agent stopped after an error") : tr("The agent stopped")).font(.footnote).foregroundStyle(Palette.inkMuted)
            Spacer(minLength: 6)
            Button { Task { await store.run(taskId, "resume") } } label: {
                Label(tr("Resume"), systemImage: "play.fill").font(.caption.weight(.semibold))
                    .padding(.horizontal, 10).frame(height: 26)
                    .overlay(Capsule().strokeBorder(Palette.line, lineWidth: 1))
                    .foregroundStyle(Palette.ink)
            }
            .buttonStyle(PressableStyle())
            .accessibilityHint(tr("Lets the agent go on where it stopped"))
        }
    }

    /// The task waits for a usage limit or an expired Claude login: the same row as the web's, with ready providers to
    /// continue on and the account switch.
    private func limitRow(login: Bool, noModel: Bool = false, failed: String? = nil, removed: String? = nil) -> some View {
        let creditOnly = !limitOffers.isEmpty && limitOffers.allSatisfy { $0.credit == true }
        return Notice(tone: .danger) { VStack(alignment: .leading, spacing: 10) {
            Label(noModel ? tr("No AI model is connected yet. Connect one, then reply to go on.")
                  : login ? tr("Claude login expired.")
                  : removed.map { tr("{provider} was removed. Pick another model to go on.", ["provider": $0]) }
                        ?? failed.map { tr("{provider} could not finish the turn. Taskdesk goes on when another subscription has room.", ["provider": $0]) }
                        ?? (creditOnly ? tr("Usage limit reached on all resetting providers. Continue with a credit-based provider or switch account.")
                            : tr("The Claude account hit its usage limit. Switch the account and the chat goes on.")),
                  systemImage: login ? "person.crop.circle.badge.exclamationmark" : failed != nil && removed == nil ? "exclamationmark.circle" : "gauge.with.dots.needle.100percent")
                .font(.footnote).foregroundStyle(Palette.ink).fixedSize(horizontal: false, vertical: true)
            FlowLayout(spacing: 8) {
                ForEach(Array(limitOffers.enumerated()), id: \.element.id) { idx, offer in
                    let label = switchingProvider == offer.id
                        ? tr("Switching to {name}…", ["name": offer.name])
                        : "\(tr("Continue on {name}", ["name": offer.name]))\(offer.balance.map { " (\($0))" } ?? "")"
                    Button { continueOn(offer) } label: {
                        Text(label).font(.subheadline.weight(.semibold)).lineLimit(1)
                            .padding(.horizontal, 14).frame(height: 34)
                            .background(idx == 0 ? Palette.ink : Palette.surface, in: Capsule())
                            .overlay(Capsule().strokeBorder(idx == 0 ? Color.clear : Palette.line, lineWidth: 1))
                            .foregroundStyle(idx == 0 ? Palette.onInk : Palette.ink)
                    }
                    .buttonStyle(PressableStyle())
                    .disabled(switchingProvider != nil)
                }
                Button { showAccounts = true } label: {
                    Text(noModel ? tr("Connect a model") : login ? tr("Sign in again") : tr("Switch account")).font(.subheadline.weight(.semibold))
                        .padding(.horizontal, 14).frame(height: 34)
                        .background(limitOffers.isEmpty ? Palette.ink : Palette.surface, in: Capsule())
                        .overlay(Capsule().strokeBorder(limitOffers.isEmpty ? Color.clear : Palette.line, lineWidth: 1))
                        .foregroundStyle(limitOffers.isEmpty ? Palette.onInk : Palette.ink)
                }
                .buttonStyle(PressableStyle())
                .disabled(switchingProvider != nil)
            }
        } }
    }

    /// Continues a limited chat on another ready provider (POST /api/tasks/:id/model with model "").
    private func continueOn(_ offer: LimitOffer) {
        switchingProvider = offer.id
        let id = taskId
        let st = store
        Task {
            let ok = await st.run(id, "model", body: ["provider": offer.id, "model": ""])
            if ok {
                st.show(tr("Switched to {name}", ["name": offer.name]), undo: nil, reopen: nil, icon: "cpu")
                await load()
            } else {
                switchingProvider = nil
            }
        }
    }

    /// The small Archive under a plain reply: quiet, not a card.
    private var replyArchiveRow: some View {
        Button { archive() } label: {
            Label(ArchiveWord.shown(task?.archiveLabel ?? "Archive"), systemImage: "archivebox").font(.footnote.weight(.medium)) // i18n-ignore: the English key; ArchiveWord.shown translates it
                .padding(.horizontal, 12).frame(height: 30)
                .overlay(Capsule().strokeBorder(Palette.line, lineWidth: 1))
                .foregroundStyle(Palette.inkMuted)
        }
        .buttonStyle(PressableStyle())
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Between the chat and the reply box: the line back to the open card while the card is out of sight (scrolled
    /// up into the chat).
    @ViewBuilder private var dockArea: some View {
        // An approval this task waits for (Face ID): its own card with the button that starts it.
        ApprovalsCard(taskId: taskId).padding(.horizontal, 12)
        if !dockIds.isEmpty, !cardInSight {
            DockLine(text: dockLineText) { cardJump += 1 }
                .padding(.horizontal, 12)
                .transition(.move(edge: .bottom).combined(with: .opacity))
        }
    }

    /// The next page of earlier rows, when the oldest shown row is (nearly) on screen and no page is loading.
    private func loadEarlierIfNear() {
        guard layout.spinnerNear, layout.pagingReady, layout.earlierAnchor == nil, hiddenRows > 0 else { return }
        layout.earlierAnchor = visibleRows.first?.id
        shown += Self.pageSize
    }

    /// The card is in sight while its top is above the top of the reply box. Written only when it flips (a yes/no in
    /// state; the heights and the card's place are in ChatLayout).
    private func updateCardInSight() {
        let v = layout.cardTop < layout.sightLine
        if cardInSight != v { cardInSight = v }
        let r = !dockIds.isEmpty && ChatScroll.readingCard(cardTop: layout.cardTop, sightLine: layout.sightLine)
        if readingCard != r { readingCard = r }
    }

    /// The person reached or left the very bottom of the chat (ChatScroll.atBottom).
    private func setAtEnd(_ v: Bool) {
        layout.atEnd = v
        guard atEnd != v else { return }
        atEnd = v
        rowsAtLeave = v ? nil : rows.count
        seenAtLeave = v ? nil : events.count
    }

    /// After a jump the app makes for the person (to a card's top, to a quoted message): whether the chat is still at
    /// its end. Only the person's own scroll leaves the end by itself (ChatScroll.bottomChange), so a jump says it here,
    /// once its animation is over (the chat's end close to the top of the reply box, as on iOS 17).
    private func settleAtEnd() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) { setAtEnd(layout.bottomY < layout.sightLine + 24) }
    }

    /// A card that just opened: its top when it is taller than the visible chat, else the end (ChatScroll.cardTop on
    /// the web and Android). Only for a new card: once it is open, the chat follows the bottom like any other row.
    private func scrollToNewest(_ proxy: ScrollViewProxy) {
        if !dockIds.isEmpty, layout.dockHeight > layout.viewHeight - layout.insetHeight - 24 {
            proxy.scrollTo("card", anchor: .top)
        } else {
            proxy.scrollTo("bottom", anchor: .bottom)
        }
    }

    /// New rows, a new card, the agent starting or stopping: the chat follows to the newest part only while the person
    /// is there (reading older messages, it stays where it is). Their own message always shows. The first rows (an
    /// empty chat filled) and the first load over the saved copy go there without animation.
    private func autoScroll(_ proxy: ScrollViewProxy, from old: ScrollTrigger, to new: ScrollTrigger) {
        let mine = new.sent != old.sent
        let wasEmpty = old.rows == 0
        guard mine || wasEmpty || layout.atNewest(card: !old.dock.isEmpty) else { return }
        // Opening the chat (its first rows, or the load over the saved copy): the very bottom, like onAppear.
        if wasEmpty || (old.loaded != new.loaded && !mine) { proxy.scrollTo("bottom", anchor: .bottom); return }
        // A new card is laid out first (its height decides where to go). Only a card that just opened shows from its
        // top: a tall card already open sent the chat back up to its top on every new row, the agent stopping or the
        // person's own send, far away from the bottom the person was reading (as on the web and Android).
        if !new.dock.isEmpty, new.dock != old.dock {
            DispatchQueue.main.async { withAnimation { scrollToNewest(proxy) }; settleAtEnd() }
        } else {
            withAnimation { proxy.scrollTo("bottom", anchor: .bottom) }
        }
    }

    /// The open card (the one dockContent draws).
    private var openCardId: String? { d.openCardId }
    private var sentAfterCard: Int { d.sentAfterCard }
    /// The open card shows as its folded line (CardFold, web/dock.ts cardFolded).
    private var dockFolded: Bool {
        guard let id = openCardId else { return false }
        return CardFold.folded(card: id, sent: sentAfterCard, fold: cardFold, opened: cardOpened.map { (id: $0, n: cardOpenedAt) })
    }

    /// What the line back to the card says.
    private var dockLineText: String {
        if let a = focusedAsk { return a.question ?? tr("Needs you") }
        if let st = d.dockStack { return tr("Decisions") + " · " + (st.title ?? "") + " · " + tr("{n} wait", ["n": Stacks.counts(st.cards ?? []).waiting]) }
        if let p = dockProposal { return tr("Taskdesk suggests") + " · " + (p.question ?? "") }
        if let d = dockDone { return tr("Done") + " · " + (d.summary ?? "").replacingOccurrences(of: "\n", with: " ").replacingOccurrences(of: "**", with: "").replacingOccurrences(of: "`", with: "") }
        return tr("Needs you")
    }

    @ViewBuilder private var dockContent: some View {
        if let a = focusedAsk {
            DockAskCard(event: a, taskId: taskId, owner: teammate?.name, note: hasNote,
                        pick: { i in HardwareKeyboard.shared.tapped("option"); pickOption(a, i) }, pickMany: { idx in pickOptions(a, idx) },
                        explain: { i, text in explain(a.id, i, text) },
                        remindOption: own ? { i in let o = a.options?[safe: i]; remindFrom(["askId": a.id, "option": i], at: o?.at, atMs: o?.atMs) } : nil,
                        run: { i in try await runCommand(a, i) },
                        runSecret: canRunHere ? { i in
                            guard let command = a.commands?[safe: i] else { return }
                            terminal = .init(body: ["kind": "secret", "askId": a.id, "index": i, "command": command.command])
                        } : nil,
                        answer: { text in if send(text, askId: a.id, note: nil) { decided(tr("Sent")) } })
                .id(a.id)
        } else if let st = d.dockStack {
            StackDockCard(event: st, pick: { c, k, note, skip in try await stackPick(st, c, k, note: note, skip: skip) },
                          undo: { c in try await stackUndo(st, c) },
                          ask: { c, text, index in try await stackAsk(st, c, text, index) },
                          close: { stackClose(st) })
                .id(st.id)
        } else if let p = dockProposal {
            SuggestBar(event: p, pick: { i in pickProposal(p, i) }, setTick: { on in setCardTick(p, on) })
        } else if let d = dockDone {
            DockDoneCard(event: d, canArchive: canArchive && task?.status != "archived", archiveLabel: task?.archiveLabel ?? "Archive", note: hasNote, // i18n-ignore: the English key; DockDoneCard shows it through ArchiveWord.shown
                         archive: { HardwareKeyboard.shared.tapped("archive"); archive() }, next: { i in pickNext(i, d) }, nextMany: { idx in pickNextMany(idx, d) },
                         tick: { i, done in tickTodo(i, done) }, explain: { i, text in explain(d.id, i, text) },
                         remind: own ? { i in let s = d.nextSteps?[safe: i]; remindFrom(["step": i], at: s?.at, atMs: s?.atMs) } : nil)
                .id(d.id)
        }
    }

    // MARK: Decisions and the inbox flow (docs/cards.md §3)

    /// After a decision the chat stays open: a note says what happened, with Undo when it can be taken
    /// back and Next for the task in Needs you that waits longest. With "Open the next task" on (Settings, this device)
    /// the screen goes on to that task (or the list) at once instead.
    private func decided(_ text: String, undo: (() -> Void)? = nil) {
        guard let next else { return }
        guard store.autoNext else {
            let n = store.nextNeedsYou(after: taskId)
            store.show(n != nil ? text : tr("{what} · Nothing else needs you", ["what": text]), undo: undo, reopen: nil, next: n?.id, icon: "checkmark")
            return
        }
        focused = false
        moved = true
        let more = store.nextNeedsYou(after: taskId) != nil
        store.show(more ? text : tr("{what} · Nothing else needs you", ["what": text]), undo: undo, reopen: undo == nil ? nil : taskId, icon: "checkmark")
        next()
    }

    /// No note with a pick any more (see hasNote); the callers keep their note paths for the day it comes back.
    private var noteText: String? { nil }

    /// An option of the dock's card: sent at once; the reply box's text goes along as its note.
    private func pickOption(_ a: ChatEvent, _ i: Int) {
        guard let o = a.options?[safe: i] else { return }
        let note = noteText
        if send(o.reply ?? o.label, askId: a.id, note: note) { decided(tr("Sent")) }
    }

    /// A card of the decision stack (Stack.swift): the server checks the card's version and who decided first; a refusal
    /// comes back to the card. Undo in the note takes the pick back (silently before it reached the agent).
    private func stackPick(_ st: ChatEvent, _ c: StackCard, _ k: Int, note: String?, skip: [Int]) async throws {
        guard let api = store.api else { return }
        if store.offline { throw APIError.viewOnly }
        var body: [String: Any] = ["stack": st.id, "card": c.id, "option": k, "rev": c.rev]
        if let note { body["note"] = note }
        if !skip.isEmpty { body["skip"] = skip }
        try await api.action(taskId, "stack-pick", body: body)
        let hasNote = !(note?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true)
        let msg = k == Stacks.skip && !hasNote
            ? tr("Skipped {card}", ["card": c.id])
            : tr("Decided {card}: {label}", ["card": c.id, "label": k == Stacks.skip ? tr("Instructions only") : (c.options[safe: k]?.label ?? "")])
        store.show(msg, undo: { Task { try? await stackUndo(st, c); await load() } }, reopen: nil, icon: "checkmark")
        await load()
    }

    /// A question on a stack card or one of its options (CardQA.swift): the agent answers into the card; the card
    /// waits at the end of the queue meanwhile (Stacks.queue).
    private func stackAsk(_ st: ChatEvent, _ c: StackCard, _ text: String, _ index: Int?) async throws {
        guard let api = store.api else { return }
        if store.offline { throw APIError.viewOnly }
        var body: [String: Any] = ["stack": st.id, "card": c.id, "text": text]
        if let index { body["index"] = index }
        try await api.action(taskId, "stack-ask", body: body)
        await load()
    }

    private func stackUndo(_ st: ChatEvent, _ c: StackCard) async throws {
        guard let api = store.api else { return }
        if store.offline { throw APIError.viewOnly }
        try await api.action(taskId, "stack-undo", body: ["stack": st.id, "card": c.id])
        await load()
    }

    /// Close a decision stack without deciding the rest: patches the stack closed at once so it leaves the dock
    /// immediately; `stack-close` runs behind, and a refusal rolls the patch back with the reason as a toast.
    private func stackClose(_ st: ChatEvent) {
        guard let api = store.api else { return }
        if store.offline {
            Haptics.error()
            store.show(tr("Not closed: {error}", ["error": APIError.viewOnly.localizedDescription]), icon: "exclamationmark.circle")
            return
        }
        let title = st.title ?? tr("Decisions")
        Haptics.decide()
        model.closedStacks[st.id] = tr("Closed by you")
        Task {
            do {
                try await api.action(taskId, "stack-close", body: ["stack": st.id])
                store.show(tr("Closed {title}", ["title": title]), undo: { Task { await stackReopen(st) } }, reopen: nil, icon: "checkmark")
                await load()
                model.closedStacks.removeValue(forKey: st.id)
            } catch {
                model.closedStacks.removeValue(forKey: st.id)
                Haptics.error()
                store.show(tr("Not closed: {error}", ["error": error.localizedDescription]), icon: "exclamationmark.circle")
            }
        }
    }

    private func stackReopen(_ st: ChatEvent) async {
        guard let api = store.api, !store.offline else { return }
        model.closedStacks.removeValue(forKey: st.id)
        try? await api.action(taskId, "stack-close", body: ["stack": st.id, "reopen": true])
        await load()
    }

    /// Several options of a `multi` card, as one answer.
    private func pickOptions(_ a: ChatEvent, _ idx: [Int]) {
        let opts = a.options ?? []
        let replies = idx.filter { $0 < opts.count && !opts[$0].isRemind }.map { opts[$0].reply ?? opts[$0].label }
        guard !replies.isEmpty else { return }
        let note = noteText
        if send(Picks.combine(replies), askId: a.id, note: note) { decided(tr("Sent")) }
    }

    /// A button of a "Taskdesk suggests" bar: only its buttons answer it.
    /// A card's tickbox (Report to Taskdesk on a blocked-site card): the person's own tap, sent at once.
    private func setCardTick(_ p: ChatEvent, _ on: Bool) {
        let id = taskId
        guard let api = store.api, !store.offline else { return }
        Task {
            do { try await api.action(id, "card-tick", body: ["askId": p.id, "on": on]) } catch { self.error = error.localizedDescription }
        }
    }

    private func pickProposal(_ p: ChatEvent, _ i: Int) {
        guard let o = p.options?[safe: i] else { return }
        if p.proposal?.kind == "bug" { pickBug(p, i, o); return }
        let st = store
        let id = taskId
        guard let api = st.api else { return }
        if st.offline { error = APIError.viewOnly.errorDescription; return }
        repliedCards.insert(p.id)
        Haptics.decide()
        Task {
            do {
                try await st.mutate(id, nil) { try await api.reply(id, text: o.reply ?? o.label, mode: "continue", askId: p.id) }
                if ["risky-setup", "hard-setup", "block-setup"].contains(o.reply ?? "") {
                    showHomeIp = true
                }
                await load()
                await st.refresh()
            } catch {
                Haptics.error()
                repliedCards.remove(p.id)
                self.error = error.localizedDescription
                if moved { st.notice = error.localizedDescription }
            }
        }
        decided(SuggestBar.result(p, i))
    }

    /// The bug report sheet about this task, with a screenshot of the screen as it is (taken after the menu closed,
    /// before the sheet comes up). `offer`: an offered report (its card's "See it first").
    private func openReport(offer: String? = nil) {
        let id = taskId
        Task {
            try? await Task.sleep(for: .milliseconds(450))
            bugReport = BugReportRequest(task: id, offer: offer, shot: Screenshot.capture())
        }
    }

    /// A bug report offer card (server bugreport.ts offerReport): "See it first" opens the sheet for that report and
    /// leaves the card open; the others answer it (Send privately sends `client` along; Fix it on GitHub starts a new
    /// task, which then opens).
    private func pickBug(_ p: ChatEvent, _ i: Int, _ o: Option) {
        let choice = o.reply ?? o.label
        let st = store, id = taskId
        guard let api = st.api else { return }
        if st.offline { error = APIError.viewOnly.errorDescription; return }
        var body: [String: Any] = ["text": choice, "mode": "continue", "askId": p.id]
        if choice == "bug-look" {
            Task {
                do {
                    let data = try await api.send("/api/tasks/\(id)/reply", method: "POST", body: body)
                    let r = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
                    guard let report = r["report"] as? String ?? p.proposal?.report else { return }
                    openReport(offer: report)
                } catch {
                    self.error = error.localizedDescription
                }
            }
            return
        }
        if choice == "bug-send" { body["client"] = BugReport.client() }
        repliedCards.insert(p.id)
        Haptics.decide()
        Task {
            do {
                let data = try await api.send("/api/tasks/\(id)/reply", method: "POST", body: body, timeout: 40)
                if choice == "bug-github" {
                    let r = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
                    await st.refresh()
                    if let t = r["newTaskId"] as? String { Push.shared.openTask = t }
                    await load()
                    return
                }
                if choice == "bug-send" {
                    let r = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
                    let status = (r["report"] as? [String: Any])?["status"] as? String
                    if status != "sent" { st.show(BugReport.sentText(status), undo: nil, reopen: nil, icon: "checkmark") }
                }
                await load()
                await st.refresh()
            } catch {
                Haptics.error()
                repliedCards.remove(p.id)
                self.error = error.localizedDescription
                if moved { st.notice = error.localizedDescription }
            }
        }
        decided(SuggestBar.result(p, i))
    }

    /// Runs a command of the card on the server (or approves it for the Mac): what happened, in a few words.
    private func runCommand(_ a: ChatEvent, _ i: Int) async throws -> String {
        guard let api = store.api else { throw APIError.notPaired }
        let data = try await api.send("/api/tasks/\(taskId)/card-command", method: "POST", body: ["askId": a.id, "index": i])
        let body = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
        Task { try? await Task.sleep(for: .seconds(2)); await load() }
        return body["mac"] != nil ? tr("Approved · runs on your computer") : tr("Running {where}", ["where": Host.on])
    }

    /// The task's topic below the top bar: one line with "…", a tap shows all of it.
    private var topicBar: some View {
        HStack(alignment: .center, spacing: 0) {
        Button { withAnimation(.snappy) { topicOpen.toggle() } } label: {
            // The model the session runs on, always (also with Automatic): small, at the right of the topic.
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(task?.title ?? "")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.ink)
                    .multilineTextAlignment(.leading)
                    .lineLimit(topicOpen ? nil : 1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if let m = task?.modelText {
                    Text(m).font(.caption).foregroundStyle(.secondary).lineLimit(1).fixedSize()
                }
            }
            .padding(.leading, 16).padding(.trailing, task?.effectiveLocalBrowserPages.isEmpty == false ? 8 : 16).padding(.top, 2).padding(.bottom, 8)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(task?.title ?? tr("Chat"))
        .accessibilityAddTraits(.isHeader)
        // The pages the agent opened in the preview (on the web: the pane next to the chat), in sight at all times.
        if let p = task?.effectiveLocalBrowserPages, !p.isEmpty {
            PreviewButton(count: p.count, unseen: unseenPreview != nil) { openPreview(nil) }
                .padding(.trailing, 16).padding(.bottom, 6)
        }
        }
        // One solid head from the screen's top edge down to the topic's line: the chat never shows through above it
        // (behind the top bar's buttons) while the topic itself is solid.
        .background {
            Palette.bg.ignoresSafeArea(edges: .top)
                .overlay(alignment: .bottom) { Rectangle().fill(Palette.line).frame(height: 0.5) }
        }
    }

    /// Compact strip of Linear issues mentioned in this chat (GET /api/tasks/:id/linear), under the topic bar.
    private var linearBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(linearIssues) { issue in
                    if let url = URL(string: issue.url) {
                        Link(destination: url) {
                            HStack(spacing: 5) {
                                Circle()
                                    .fill(Color(personHex: issue.state.color) ?? Palette.inkMuted)
                                    .frame(width: 7, height: 7)
                                Text(issue.identifier)
                                    .font(.caption.monospaced().weight(.semibold))
                                    .foregroundStyle(Palette.ink)
                                Text(issue.title)
                                    .font(.caption)
                                    .foregroundStyle(Palette.inkMuted)
                                    .lineLimit(1)
                                    .frame(maxWidth: 160, alignment: .leading)
                                Text(issue.state.name)
                                    .font(.caption2.weight(.medium))
                                    .foregroundStyle(Color(personHex: issue.state.color) ?? Palette.inkMuted)
                            }
                            .padding(.horizontal, 9).padding(.vertical, 5)
                            .background(Palette.surface, in: Capsule())
                            .overlay(Capsule().strokeBorder(Palette.line, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("\(issue.identifier) \(issue.title), \(issue.state.name)")
                    }
                }
            }
            .padding(.horizontal, 16).padding(.vertical, 6)
        }
        .background {
            Palette.bg.overlay(alignment: .bottom) { Rectangle().fill(Palette.line).frame(height: 0.5) }
        }
    }

    #if DEBUG
    private static var demoTopicOpen: Bool { UserDefaults.standard.bool(forKey: "demoTopicOpen") }
    #else
    private static let demoTopicOpen = false
    #endif

    private var composer: some View {
        // The parts the reply box shows that change while the person types, records or attaches: observed here, so
        // they build the reply box again, not the whole chat.
        VoiceObserving(voice: voice, dictation: dictation) {
            DraftObserving(box: draftBox) {
                Observing(object: files) { Observing(object: DictationJobs.shared) { composerContent } }
            }
        }
    }

    private var composerContent: some View {
        VStack(spacing: 4) {
            if let error, !(showLoadFailed && error == loadError) { Text(error).font(.caption).foregroundStyle(Palette.danger) }
            if slash {
                ChatCommandMenu(items: ChatHistory.matches(draft, commands ?? []), pick: choose)
                    .task { if commands == nil { _ = await loadCommands() } }
            }
            DictationStatus(dictation: dictation, quietWhileRecording: true)
            DictationJobStatus(box: taskId)
            if let q = quote {
                QuoteBlock(quote: q.quote, onTap: { showQuoted(q.quote, id: q.eventId) }, onRemove: { withAnimation(.snappy) { quote = nil } })
                    .padding(.horizontal, 4)
                    .transition(.opacity)
            }
            // The files, typed text and live on-device dictation preview stay in view while recording and transcribing.
            AttachmentChips(files: files) { n in
                draftBox.text = ImageRefRules.insertRef(draftBox.text, n)
            }
            if voice.phase == .idle, let t = task, t.status != "archived", t.incognito != true, store.developer {
                HStack(spacing: 8) {
                    ModelTrigger(task: t) { showModels = true }
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 4)
            }
            let pendingPreview = dictationJobs.preview(taskId)
            let liveNow = voice.phase != .idle ? dictation.live.trimmingCharacters(in: .whitespacesAndNewlines) : ""
            let livePreview = [pendingPreview, liveNow].filter { !$0.isEmpty }.joined(separator: " ")
            let typedTrimmed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
            if voice.phase != .idle {
                let previewText: Text = {
                    if typedTrimmed.isEmpty && livePreview.isEmpty {
                        return Text(placeholder).foregroundColor(Palette.inkFaint)
                    }
                    if typedTrimmed.isEmpty {
                        return Text(livePreview).foregroundColor(Palette.inkFaint)
                    }
                    if livePreview.isEmpty {
                        return Text(draft).foregroundColor(Palette.ink)
                    }
                    let sep = draft.last?.isWhitespace == true ? "" : " "
                    return Text(draft).foregroundColor(Palette.ink) + Text(sep + livePreview).foregroundColor(Palette.inkFaint)
                }()
                previewText
                    .font(.body)
                    .lineLimit(1 ... 4).truncationMode(.head)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 14).padding(.vertical, 12)
                    .frame(minHeight: Composer.row)
                    .background(Palette.surface, in: RoundedRectangle(cornerRadius: Composer.row / 2, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: Composer.row / 2, style: .continuous).strokeBorder(Palette.line, lineWidth: 1))
                    .accessibilityLabel(tr("Typed text, sent with the voice reply"))
                    .transition(.opacity)
            }
            HStack(alignment: .bottom, spacing: 8) {
                if voice.phase == .idle {
                    // One big reply box with the paperclip at its left end, then the mic (or send): nothing else
                    // sits in the bottom bar; archive and remind are in the top bar.
                    HStack(alignment: .bottom, spacing: 0) {
                        AttachButton(files: files, api: store.api, inField: true,
                                     onFolderRef: (store.api != nil && !store.offline && task?.incognito != true) ? {
                                         folderRefFromAt = false
                                         showFolderRef = true
                                     } : nil)
                        VStack(alignment: .leading, spacing: 2) {
                            ZStack(alignment: .topLeading) {
                                if draft.isEmpty, !livePreview.isEmpty {
                                    Text(livePreview)
                                        .font(.body).foregroundStyle(Palette.inkFaint)
                                        .lineLimit(1 ... 4).truncationMode(.head)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .allowsHitTesting(false)
                                }
                                TextField(livePreview.isEmpty ? placeholder : "", text: Binding(get: { draftBox.text }, set: { next in
                                    let grew = next.count == draftBox.text.count + 1
                                    draftBox.text = next
                                    if grew && FolderRefRules.atTrigger(next) && store.api != nil && !store.offline && task?.incognito != true {
                                        folderRefFromAt = true
                                        showFolderRef = true
                                    }
                                }), axis: .vertical)
                                    .lineLimit(1 ... 4)
                                    // Up to 4 lines always show before the box scrolls: the full card above gives way, not the box.
                                    .fixedSize(horizontal: false, vertical: true)
                                    .focused($focused)
                                    .pastesFiles(into: files, api: store.api, focused: focused)
                            }
                            if !draft.isEmpty, !livePreview.isEmpty {
                                Text(livePreview)
                                    .font(.body).foregroundStyle(Palette.inkFaint)
                                    .lineLimit(1 ... 4).truncationMode(.head)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        }
                        .padding(.trailing, 14).padding(.vertical, 12)
                        .frame(minHeight: Composer.row) // one line: the same height as the buttons' row, so all centers line up
                    }
                    .background(Palette.surface, in: RoundedRectangle(cornerRadius: Composer.row / 2, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: Composer.row / 2, style: .continuous).strokeBorder(Palette.line, lineWidth: 1))
                } else {
                    // One pill: × · time · waveform · ✓. ✓ puts the text into the box to edit; while it is written
                    // down ("Transcribing…" above the box), ↑ sends it once ready.
                    VoiceRecordingBar(voice: voice, dictation: dictation, done: stopToBox)
                    .transition(.opacity)
                }
                // As in WhatsApp: the mic while no text is typed (attached files stay and go with the voice reply);
                // the send button when there is something to send. Files alone: both, so they can go without a word.
                let noText = draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                // Voice input off (Settings › Voice, the person's own): no mic, only the send button.
                // While a dictated text is still being written down, the send button shows: it sends it once ready.
                // While recording, the pill's ✓ takes the mic's place.
                let mic = store.me?.micShown != false && voice.phase == .idle && noText && !sending && !dictation.busy && !dictationJobs.working(taskId)
                if mic {
                    VoiceMicButton(voice: voice, dictation: dictation, prepare: { focused = false; dictation.prefix = draft }, stop: stopToBox)
                        .composerSlot()
                }
                if voice.phase == .idle && (!mic || !files.ready.isEmpty) {
                    Button {
                        if voice.phase == .locked { withAnimation { voice.reset() } }
                        Task { await sendDraft() }
                    } label: {
                        Image(systemName: sending || dictation.busy ? "hourglass" : "arrow.up")
                            .font(.system(size: 18, weight: .bold))
                            .frame(width: Composer.knob, height: Composer.knob)
                            .background(Palette.ink, in: Circle())
                            .foregroundStyle(Palette.onInk)
                            .contentShape(.hoverEffect, Circle())
                            .hoverEffect(.highlight)
                    }
                    .composerSlot()
                    // ⌘↵ on a keyboard (↵ alone adds a line).
                    .keyboardShortcut(.return, modifiers: .command)
                    .disabled(sending || dictation.busy || files.uploading)
                    .accessibilityLabel(tr("Send"))
                }
            }
            .animation(Motion.tap, value: voice.phase)
        }
        .padding(.horizontal, 12).padding(.top, 8).padding(.bottom, 6)
    }

    private var placeholder: String {
        if let a = focusedAsk {
            if answerMode { return a.input?.placeholder?.isEmpty == false ? a.input!.placeholder! : tr("Your answer…") }
            return tr("Note or own answer…")
        }
        if dockDone != nil { return tr("Reply to keep going…") }
        return tr("Reply…")
    }

    /// The overflow menu's items. Labels with text everywhere in the bar: a button that moves into the overflow shows
    /// its name there, not a bare icon.
    @ViewBuilder private var menuItems: some View {
        if let t = task {
            Section {
                if t.busy || t.status == "working" {
                    Button(tr("Stop"), systemImage: "stop.circle") { Task { await store.run(taskId, "stop") } }
                } else {
                    Button(tr("Resume"), systemImage: "play.circle") { Task { await store.run(taskId, "resume") } }
                }
                // A session that got long: summarize it now and go on from the summary (every engine can, server/engines.ts).
                // Developer detail, as on the web (its Compact button is `dev-only`).
                if store.developer, t.incognito != true, !t.busy, t.status != "working" {
                    Button(tr("Compact chat"), systemImage: "arrow.down.right.and.arrow.up.left") { Task { await store.run(taskId, "compact") } }
                }
                // Two columns: the server browser here instead of a bar button (see the toolbar).
                if store.hasBrowser, let browserBeside {
                    Button(tr("Server browser"), systemImage: "globe") { browserBeside(nil) }
                }
                if store.me?.caps?.bots == true, own, store.bot(taskId) != nil {
                    Button(tr("Bot settings and routines"), systemImage: "person.crop.circle.badge.clock") { showBot = true }
                }
                if t.status != "archived", t.channel == nil {
                    Button(store.isPinned(t) ? tr("Unpin") : tr("Pin"), systemImage: store.isPinned(t) ? "pin.slash" : "pin") {
                        toggleChatPin(t)
                    }
                }
                if !linearIssues.isEmpty {
                    Button(tr("Linear ({n})", ["n": linearIssues.count]), systemImage: "checklist") { showLinearSheet = true }
                }
            }
            if own { ownerActions(t) }
            Section {
                Button(tr("Open a link…"), systemImage: "link") { showLinks = true }
                if store.pairing?.isDemo == false {
                    Button(tr("Chat details"), systemImage: "info.circle") { showDetails = true }.disabled(store.offline)
                    if store.developer && canRunHere {
                        Button(tr("Terminal in the chat folder"), systemImage: "terminal") {
                            terminal = .init(body: ["kind": "shell"])
                        }
                    }
                }
                Button(tr("Export as Markdown"), systemImage: "square.and.arrow.up") { exportMarkdown(t) }
                Button(tr("Report a bug"), systemImage: "ladybug") { openReport() }
            }
            Section {
                if let who = teammate { Text(tr("{name}'s chat", ["name": who.name])) }
                // The folder is Developer detail (the web's Environment section is `dev-only`).
                if store.developer { Text(t.cwd) }
            }
        }
    }

    /// The clock in the top bar: Later (remind) with its times, or Unremind.
    @ViewBuilder private func laterButton(_ t: TaskItem) -> some View {
        if t.isReminded {
            Button { Task { await store.run(taskId, "unremind") } } label: { Label(tr("Unremind"), systemImage: "bell.slash") }
        } else {
            Menu {
                // A tap here may show H's hint (PhoneKeys.swift).
                Button(tr("In 1 hour"), systemImage: "clock") { HardwareKeyboard.shared.tapped("later"); setReminder(remindIn(hours: 1)) }
                Button(tr("In 3 hours"), systemImage: "clock") { HardwareKeyboard.shared.tapped("later"); setReminder(remindIn(hours: 3)) }
                Button(tr("Tomorrow 9:00"), systemImage: "sunrise") { HardwareKeyboard.shared.tapped("later"); setReminder(tomorrowMorning()) }
                Button(tr("Monday 9:00"), systemImage: "calendar") { HardwareKeyboard.shared.tapped("later"); setReminder(RemindTime.nextMonday()) }
                Button(tr("At…"), systemImage: "calendar.badge.clock") { showRemindPicker = true }
            } label: { Label(tr("Remind me later…"), systemImage: "clock") }
        }
    }

    /// Priority and moving to another place: the owner's alone (server/authz.ts), so they show only on my own tasks.
    /// Later and Archive are in the top bar.
    @ViewBuilder private func ownerActions(_ t: TaskItem) -> some View {
        if !store.offline {
            Section {
                if canAddSide { Button(tr("New side chat"), systemImage: "plus.bubble") { branch(nil) }.disabled(branching) }
                if t.incognito != true, (t.provider ?? "claude") == "claude" {
                    let full = t.contextWindow.map { $0 >= 1_000_000 } ?? (model.seen.fullContext && t.channel != "whatsapp")
                    Button(full ? tr("Context window: 400k for this chat") : tr("Context window: 1M for this chat"), systemImage: "text.alignleft") {
                        Task { await store.run(taskId, "context", body: ["window": full ? "default" : "full"]) }
                    }
                }
                if t.incognito != true, t.channel == nil, t.bot == nil, t.owner != nil, !recipients.isEmpty {
                    Button(tr("Hand over to…"), systemImage: "person.2") { handingOver = true }
                }
                Button(tr("Rewind"), systemImage: "backward.end") { chooseCheckpoint() }
                if t.incognito != true { Button(tr("Clear conversation"), systemImage: "text.badge.minus") { clearConversation = true } }
                Button(tr("Delete"), systemImage: "trash", role: .destructive) { deleting = t }
            }
        }
        // Rename and the model: the task action `rename` / `model` (server routes/tasks.ts), as Android's chat menu.
        Section {
            Button(tr("Rename"), systemImage: "pencil") { newTitle = t.title; renaming = true }
            if t.status != "archived", t.incognito != true {
                Button(tr("Model…"), systemImage: "cpu") { showModels = true }
            }
        }
        // Priority: pinned on top of its list with an amber ⚡, its cards push as time-sensitive (server routes/tasks.ts).
        // The same choices as the web (web/priority.ts PRIORITY_CHOICES).
        Section {
            if t.isPriority {
                Button(tr("Priority off"), systemImage: "bolt.slash") { setPriority(nil) }
            } else {
                Menu {
                    Button(tr("Until I turn it off"), systemImage: "bolt.fill") { setPriority(0) }
                    Button(tr("For 1 hour"), systemImage: "clock") { setPriority(60) }
                    Button(tr("For 2 hours"), systemImage: "clock") { setPriority(120) }
                    Button(tr("For 4 hours"), systemImage: "clock") { setPriority(240) }
                } label: { Label(tr("Make priority"), systemImage: "bolt.fill") }
            }
        }
        let places = store.places.filter { !$0.isAuto }
        // An incognito task stays in its box on the server: no other place to pick. Places are Developer detail
        // (the web's ⇧P "Run on…": `placesShown = devOn && …`).
        if places.count > 1 && t.incognito != true && store.developer {
            // Every place right in the menu, the current one ticked (no submenu: one tap moves the task); a move takes
            // effect from the next message (server/routes/tasks.ts).
            Section {
                ForEach(places) { p in
                    Button { move(to: p, t) } label: {
                        if p.id == (t.place ?? "mac") { Label(p.name, systemImage: "checkmark") } else { Text(p.name) }
                    }
                }
            } header: { Text(tr("Runs on")) }
        }
    }

    /// The task's model: one model of a provider, or Automatic (`provider` "auto"). From the next turn on.
    private func setModel(_ provider: String, _ model: String?) {
        let id = taskId
        let st = store
        let body: [String: Any] = provider == "auto" ? ["provider": "auto"] : ["provider": provider, "model": model ?? ""]
        Task {
            if await st.run(id, "model", body: body) {
                st.show(tr("Model changed"), undo: nil, reopen: nil, icon: "cpu")
                await load()
            }
        }
    }

    /// The model's options (reasoning, speed, …): the whole set of picks, {} = the model's defaults. From the next turn.
    private func setTraits(_ traits: ModelOptions.Traits) {
        let id = taskId
        let st = store
        let body: [String: Any] = ["traits": traits.mapValues { v -> Any in v.string ?? v.isOn }]
        Task { if await st.run(id, "traits", body: body) { await load() } }
    }

    /// Automatic's mode for this chat only (`economy`, `balanced`, `quality`; POST /api/tasks/:id/route-mode).
    private func setRouteMode(_ mode: String) {
        let id = taskId
        let st = store
        Task { if await st.run(id, "route-mode", body: ["mode": mode]) { await load() } }
    }

    /// Pin or unpin the open chat for me (POST /api/tasks/:id/pin).
    private func toggleChatPin(_ t: TaskItem) {
        Haptics.selection()
        Task { await store.setPin(t, !store.isPinned(t)) }
    }

    /// A new title (the list shows it at once, Optimistic.swift); an empty one changes nothing.
    /// The chat as a .md file in the share sheet (Files, Mail, AirDrop, …); everyone who may read the task may export it.
    private func exportMarkdown(_ t: TaskItem) {
        guard let api = store.api else { return }
        let id = taskId
        let st = store
        Task {
            do {
                let data = try await api.send("/api/tasks/\(id)/export.md")
                let url = FileManager.default.temporaryDirectory.appendingPathComponent(ExportedFile.name(t.title))
                try data.write(to: url, options: .atomic)
                exported = ExportedFile(url: url)
            } catch {
                st.error = error.localizedDescription
            }
        }
    }

    private func rename(_ title: String) {
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, t != task?.title else { return }
        let id = taskId
        Task { await store.run(id, "rename", body: ["title": t]) }
    }

    /// Priority on (`minutes`: 0 = until turned off) or off (nil). The list pins it at once (Optimistic.swift).
    private func setPriority(_ minutes: Int?) {
        let id = taskId
        let st = store
        var body: [String: Any] = ["on": minutes != nil]
        if let minutes, minutes > 0 { body["minutes"] = minutes }
        Haptics.selection()
        Task {
            if await st.run(id, "priority", body: body) {
                st.show(minutes == nil ? tr("Priority off") : tr("Priority on"), undo: nil, reopen: nil, icon: minutes == nil ? "bolt.slash" : "bolt.fill")
            }
        }
    }

    /// Moves the task to another place; picking the current one does nothing.
    private func move(to p: PlaceItem, _ t: TaskItem) {
        guard p.id != (t.place ?? "mac") else { return }
        Task { await store.run(taskId, "place", body: ["place": p.id]); await load() }
    }

    /// A question on an option or a next step ("?", CardQA.swift; empty text: "Explain this option"). Nothing is picked;
    /// the card stays open and the question and the agent's answer show inside it, under that option
    /// (server/routes/tasks.ts, action "explain").
    private func explain(_ cardId: String, _ index: Int, _ text: String?) {
        let id = taskId
        let st = store
        var body: [String: Any] = ["cardId": cardId, "index": index]
        if let t = text?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty { body["text"] = t }
        Task {
            await st.run(id, "explain", body: body)
            await load()
        }
    }

    /// Remind me (a card or the ⋯ menu): hide the task until then. It goes to Reminders, so the chat closes and the
    /// list says when it comes back (with Undo). nil removes the reminder.
    private func setReminder(_ until: Double?) {
        let id = taskId
        let st = store
        guard let until else { Haptics.selection(); Task { await st.run(id, "unremind") }; return }
        Haptics.decide()
        Task { await st.run(id, "remind", body: ["until": until]) }
        if next != nil {
            decided(tr("Reminder set · back {when}", ["when": RemindTime.text(until)])) { Task { await st.run(id, "unremind") } }
            return
        }
        st.show(tr("Reminder set · back {when}", ["when": RemindTime.text(until)]), undoTask: id)
        close()
    }

    /// The agent's own remind step or option: the Mac resolves its time and keeps its follow-up.
    private func remindFrom(_ from: [String: Any], at: String?, atMs: Double? = nil) {
        let id = taskId
        let st = store
        var body = from
        let until = RemindTime.when(at, atMs: atMs)
        body["until"] = until ?? 0
        Haptics.decide()
        if next != nil {
            Task { await st.run(id, "remind", body: body, patch: until.map { TaskPatch.remind($0, archived: false) } ?? TaskPatch()) }
            decided(until.map { tr("Reminder set · back {when}", ["when": RemindTime.text($0)]) } ?? tr("Reminder set")) { Task { await st.run(id, "unremind") } }
            return
        }
        st.show(until.map { tr("Reminder set · back {when}", ["when": RemindTime.text($0)]) } ?? tr("Reminder set"), undoTask: id)
        Task {
            await st.run(id, "remind", body: body, patch: until.map { TaskPatch.remind($0, archived: false) } ?? TaskPatch())
            // A time only the Mac reads ("mon 9:00"): the note gets it once the Mac has set the reminder.
            if until == nil, let r = st.task(id)?.remindAt, st.flash?.reopen == id { st.show(tr("Reminder set · back {when}", ["when": RemindTime.text(r)]), undoTask: id) }
        }
        close()
    }

    /// A next step of the done card: "here" goes on in this task; "new" starts a new task and leaves this one open.
    private func pickNext(_ i: Int, _ done: ChatEvent) {
        guard let steps = done.nextSteps, i < steps.count else { return }
        let s = steps[i]
        if s.kind == "remind" { remindFrom(["step": i], at: s.at, atMs: s.atMs); return }
        let id = taskId
        let st = store
        // The reply box's text goes along as the note; the step folds the card.
        var body: [String: Any] = ["index": i]
        // The box empties at once; text that was not sent comes back (it is never lost).
        let box = draft
        if let n = noteText { body["note"] = n; draft = "" }
        repliedCards.insert(done.id)
        Haptics.decide()
        Task {
            if await st.run(id, "next", body: body, patch: s.kind == "new" ? TaskPatch() : .reply("continue")) {
                if body["note"] != nil { files.clear() }
            } else {
                Haptics.error()
                repliedCards.remove(done.id)
                if body["note"] != nil { Drafts.restore(id, box); draft = draft.isEmpty ? box : draft.contains(box) ? draft : box + "\n\n" + draft }
            }
            await load()
        }
        if next != nil { decided(s.kind == "new" ? tr("Started as a new chat") : tr("Sent")) }
    }

    /// Several next steps at once: the "here" ones go on in this task as one message; each "new" one starts its own task.
    /// This task stays open, also when every pick was a new task.
    private func pickNextMany(_ idx: [Int], _ done: ChatEvent) {
        guard let steps = done.nextSteps else { return }
        let picks = idx.filter { $0 >= 0 && $0 < steps.count }
        guard !picks.isEmpty else { return }
        let allNew = picks.allSatisfy { steps[$0].kind == "new" }
        let id = taskId
        let st = store
        var body: [String: Any] = ["indices": picks]
        let box = draft
        if let n = noteText { body["note"] = n; draft = "" }
        repliedCards.insert(done.id)
        Haptics.decide()
        Task {
            if await st.run(id, "next", body: body, patch: allNew ? TaskPatch() : .reply("continue")) {
                if body["note"] != nil { files.clear() }
            } else {
                Haptics.error()
                repliedCards.remove(done.id)
                if body["note"] != nil { Drafts.restore(id, box); draft = draft.isEmpty ? box : draft.contains(box) ? draft : box + "\n\n" + draft }
            }
            await load()
        }
        if next != nil { decided(allNew ? tr("Started as a new chat") : tr("Sent")) }
    }

    /// Ticks or unticks a to-do of the done card. Archive shows only when none is open.
    private func tickTodo(_ i: Int, _ done: Bool) {
        let id = taskId
        let st = store
        Task {
            await st.run(id, "todo", body: ["index": i, "done": done])
            await load()
        }
    }

    /// A key of the chat's (PhoneKeys): ↵/R the reply box, 1–9 the open card's option or next step (the numbers the
    /// card shows: reminders are chips, not numbered), E Archive, H Later.
    private func key(_ id: String, _ n: Int) {
        switch id {
        case "reply.open":
            focused = true
        case "cards.pick":
            let i = n - 1
            if let a = focusedAsk {
                let opts = (a.options ?? []).enumerated().filter { !$0.element.isRemind }.map(\.offset)
                if opts.indices.contains(i) { pickOption(a, opts[i]) }
            } else if let p = dockProposal {
                if p.options?[safe: i] != nil { pickProposal(p, i) }
            } else if let d = dockDone {
                let steps = (d.nextSteps ?? []).enumerated().filter { $0.element.kind != "remind" }.map(\.offset)
                if steps.indices.contains(i) { pickNext(steps[i], d) }
            }
        case "task.archive":
            guard canArchive, let t = task else { return }
            if t.status == "archived" { Task { await store.run(taskId, "unarchive") } } else { archive() }
        case "task.remind":
            guard own, let t = task, t.status != "archived" else { return }
            if t.isReminded { Task { await store.run(taskId, "unremind") } } else { laterByKey = true }
        default: break
        }
    }

    /// Archives the task: the chat stays open with Undo and Next (or, with "Open the next task" on, the next task opens).
    private func archive() {
        let id = taskId
        let s = store
        if let side = task, side.sideOf != nil { archiveSide(side); return }
        let note = task?.isWorkflow == true ? tr("Back in Scheduled") : tr("Archived")
        Haptics.decide()
        Task { await s.run(id, "archive") }
        if next != nil {
            decided(note) { Task { await s.run(id, "unarchive") } }
            return
        }
        s.show(note, undo: { Task { await s.run(id, "unarchive") } }, reopen: id, icon: "archivebox")
        close()
    }

    #if DEBUG
    private static var demoArchived = false
    private static var demoSent = false
    #endif

    /// Send now / Cancel on a queued reply. Cancel hides it at once; a failed call shows the error and the next load brings it back.
    private func queuedAction(_ name: String, _ e: ChatEvent) {
        Haptics.decide()
        // Hidden here at once: the next load must bring the server's whole chat (not a 304), so a failed Cancel shows it again.
        if name == "cancel-queued" { model.hide(e.id) }
        else { withAnimation { _ = sendingNow.insert(e.id) } }
        Task {
            do { try await store.api?.action(taskId, name, body: ["eventId": e.id]) } catch {
                self.error = error.localizedDescription
                sendingNow.remove(e.id)
            }
            await load()
        }
    }

    /// A voice bubble's Cancel (it transcribes: the engine stops, the agent gets the audio, the task goes on) or
    /// Transcribe again (it failed, was cancelled or heard nothing): POST voice-cancel / voice-retry {event}, as on the web.
    private func voiceAction(_ name: String, _ e: ChatEvent) {
        guard !voiceBusy.contains(e.id) else { return }
        Haptics.decide()
        voiceBusy.insert(e.id)
        Task {
            do { try await store.api?.action(taskId, name, body: ["event": e.id]) } catch { self.error = error.localizedDescription }
            voiceBusy.remove(e.id)
            await load()
        }
    }

    /// The chat's poll (ChatModel: one loop, a load at a time, #1322).
    private func startPoll() { model.startPoll() }

    private func load() async { await model.load() }

    private static let localPrefix = ChatModel.localPrefix
    private var replyCount: Int { d.replyCount }

    /// ✓ in the recording pill: the recording stops and its text comes into the box to edit (DictationJobs: it goes on
    /// when the person leaves the task, and then waits in the task's saved draft).
    private func stopToBox() {
        let id = taskId
        VoiceRecorder.shared.stopToBox(id, before: draft, api: store.api) { said in
            Drafts.set(id, LiveSpeech.join(Drafts.get(id), said))
        }
    }

    /// Send while dictated text is still being written down (↑ in the recording bar, or the send button while
    /// "Transcribing…"): the box goes now with the dictated text once it is ready. The chat shows the message at once
    /// ("Transcribing…"); VoiceOutbox sends it in the background, so leaving the task loses nothing. Text typed in the
    /// box and the ready attachments go along. Only silence: nothing is sent, the box keeps its text.
    private func sendDictated() {
        withAnimation { voice.reset() }
        var recs = DictationJobs.shared.take(taskId).map { (file: $0.file, heard: $0.heard, voiceId: $0.voiceId) }
        if dictation.state == .recording, let file = dictation.finishRecording() { recs.append((file, dictation.lastHeard, nil)) }
        guard !recs.isEmpty else { return }
        let typed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        let sentFiles = files.ready.map(\.id)
        // The quote goes first (Quotes.with), the files' list after the text.
        let text = files.compose(Quotes.with(typed, quote?.quote))
        quote = nil
        for f in sentFiles { files.remove(f) }
        dictation.prefix = ""
        draft = ""
        error = nil
        // The card it answers, and the open done card (it ends with any reply), as `send` does.
        let askId = focusedAsk?.id
        let answers = [askId, dockDone?.id].compactMap { $0 }
        repliedCards.formUnion(answers)
        // Several recordings (rare): the typed text goes with the first, each its own message in order.
        for (i, r) in recs.enumerated() {
            voiceOutbox.send(taskId: taskId, file: r.file, typed: i == 0 ? text : "", askId: i == 0 ? askId : nil, store: store,
                             asText: true, heard: r.heard, voiceId: r.voiceId) { message in
                repliedCards.subtract(answers)
                self.error = tr("Not sent: {error}", ["error": message])
            }
        }
        // Its bubble at once (the model reads the voice outbox on the next turn otherwise), then the chat goes to it.
        model.derive()
        model.didSend()
        if askId != nil { decided(tr("Sent")) }
    }

    /// Send while you dictate: first the full transcription and clean-up, then that text goes out (never the raw live text).
    private func sendDraft() async {
        if dictation.state == .recording || dictationJobs.working(taskId) { return sendDictated() }
        if dictation.busy {
            sending = true
            let said = await dictation.finish(api: store.api)
            draft = dictation.boxText(said)
            sending = false
        }
        if slash {
            let text = draft
            guard let list = await loadCommands(), text == draft else { return }
            if let command = ChatHistory.local(text, list) { choose(command); return }
        }
        // The box answers the focused card of the dock (docs/cards.md §1), never silently the newest one.
        send(draft, askId: focusedAsk?.id, attach: true)
    }

    /// `attach`: the box's attachments go with it (a card's answer button sends only its text). True when it was sent.
    /// `note`: the reply box's text sent along with a picked option; the box empties.
    @discardableResult
    private func send(_ text: String, askId: String?, attach: Bool = false, note: String? = nil) -> Bool {
        let typed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let sentFiles = attach || note != nil ? files.ready.map(\.id) : []
        // The box's quote goes first (Quotes.with), then the text, then the files' list. A quote alone sends nothing.
        let sentQuote = attach && (!typed.isEmpty || !sentFiles.isEmpty) ? quote : nil
        let composed = attach ? files.compose(Quotes.with(typed, sentQuote?.quote)) : typed
        // The chat shows what the agent reads: the option, then the note (server asks.ts withNote).
        let t = note.map { composed + "\n\n" + $0.trimmingCharacters(in: .whitespacesAndNewlines) } ?? composed
        guard !t.isEmpty, let api = store.api else { return false }
        if store.offline { error = APIError.viewOnly.errorDescription; return false }
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "demoSendWhileLive") { Dictation.demoLog("demo sent: \(t)"); draft = ""; return true } // dry run: no agent turn
        #endif
        // Show the reply at once and empty the box; the Mac's chat replaces it when it has the reply.
        let mode = "continue"
        let local = ChatEvent(id: Self.localPrefix + UUID().uuidString, at: Date().timeIntervalSince1970 * 1000, kind: "user", text: t, by: "person", mode: mode, person: store.me?.person)
        let fromBox = note != nil || typed == draft.trimmingCharacters(in: .whitespacesAndNewlines)
        let boxText = note != nil ? draft : typed
        // The card it answers, and the open done card (it ends with any reply).
        let answers = [askId, dockDone?.id].compactMap { $0 }
        // No animation: the card moves from the bottom into the chat and the reply appears below it in one step.
        outbox.append(Outgoing(event: local, before: replyCount))
        repliedCards.formUnion(answers)
        // The chat goes to it, also when the person was reading older messages.
        model.didSend()
        // A card's answer is a decision (medium); a plain message a light tap.
        if askId != nil || note != nil { Haptics.decide() } else { Haptics.send() }
        if fromBox { draft = "" }
        if sentQuote != nil { quote = nil }
        error = nil
        // The network runs behind the screen: the reply is already in the chat, and a decision moves on at once.
        let st = store, id = taskId, reply = note == nil ? t : typed
        Task {
            do {
                // In the task's send order: it waits for a voice message sent before it (SendOrder in VoiceOutbox.swift).
                try await SendOrder.run(id) { try await st.mutate(id, .reply(mode)) { try await api.reply(id, text: reply, mode: mode, askId: askId, note: note) } }
                if let i = outbox.firstIndex(where: { $0.id == local.id }) { outbox[i].accepted = true }
                for f in sentFiles { files.remove(f) }
                await load()
                await st.refresh()
            } catch {
                // Not sent: take it out of the chat and put the text back into the box. When the screen already
                // moved on to the next task, say so there.
                outbox.removeAll { $0.id == local.id }
                repliedCards.subtract(answers)
                // Not sent: the text goes back into the box, in front of what was typed since (also when this
                // screen is gone: the saved draft gets it).
                if fromBox { Drafts.restore(id, boxText); draft = draft.isEmpty ? boxText : draft.contains(boxText) ? draft : boxText + "\n\n" + draft }
                // Its quote comes back above the box too, unless another one is there by now.
                if let sentQuote, quote == nil { quote = sentQuote; QuoteDrafts.set(id, sentQuote) }
                Haptics.error()
                self.error = error.localizedDescription
                if st.task(id) != nil, moved { st.notice = tr("Not sent: {error}", ["error": error.localizedDescription]) }
            }
        }
        // A card was answered and the agent goes on: on to the next task that waits (inbox style). The option
        // buttons do it themselves; a typed answer to a card does it here.
        if note == nil, attach, askId != nil { decided(tr("Sent")) }
        return true
    }
}

// MARK: - Chat rows

/// A slash command's printed result (server/slashout.ts): the command's name on top, then its whole output in
/// monospace (it scrolls sideways when a line is wider than the chat), like the web's `.slash-out`.
struct SlashOutput: View {
    let event: ChatEvent

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let name = event.name, !name.isEmpty {
                Text(name).font(.caption.monospaced().weight(.semibold)).foregroundStyle(Palette.inkMuted)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                Text(event.text ?? "").font(.footnote.monospaced()).foregroundStyle(Palette.ink).textSelection(.enabled)
                    .fixedSize(horizontal: true, vertical: false)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Palette.line, lineWidth: 1))
    }
}

/// A compaction of the session (server/runner.ts): one quiet line with the sizes; a tap shows the summary the agent
/// keeps from now on (the same row as on the web).
struct CompactRow: View {
    let event: ChatEvent
    @State private var open = false

    private func size(_ n: Int?) -> String {
        guard let n else { return "?" }
        return n >= 1_000_000 ? String(format: "%.1fM", Double(n) / 1_000_000) : "\(Int((Double(n) / 1000).rounded()))k"
    }

    private var line: some View {
        HStack(spacing: 6) {
            Image(systemName: "arrow.down.right.and.arrow.up.left").font(.system(size: 11, weight: .medium))
            // The server's item (web/stepnote.ts); an older server's event by its fields.
            Text(event.labelKey.map { tr($0, event.labelVars ?? [:]) } ?? (event.trigger == "manual" ? tr("Compacted") : tr("Auto-compacted"))).font(.body)
            Text(event.sizeKey.map { tr($0, event.sizeVars ?? [:]) } ?? (event.after == nil ? tr("{n} tokens", ["n": size(event.before)]) : tr("{before} → {after} tokens", ["before": size(event.before), "after": size(event.after)]))).font(.caption).foregroundStyle(Palette.inkFaint)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            // The row comes with the boundary, the summary follows: without one it is a plain line (no chevron).
            Button { withAnimation(.snappy) { open.toggle() } } label: {
                HStack(spacing: 6) {
                    line
                    if event.summary != nil {
                        Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).rotationEffect(.degrees(open ? 90 : 0))
                    }
                }
                .foregroundStyle(Palette.inkFaint)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(event.summary == nil)
            if open {
                Text(event.summary ?? "")
                    .font(.body)
                    .textSelection(.enabled)
                    .foregroundStyle(Palette.inkMuted)
                    .padding(8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 8))
            }
        }
        .frame(maxWidth: .infinity)
    }
}

enum ChatRow: Identifiable, Equatable {
    case event(ChatEvent)
    case tools([ChatEvent])
    /// A finished turn folded into one line "Worked for 2m 3s" (TurnFold.swift, the person's "Steps in the chat").
    indirect case turn(id: String, rows: [ChatRow], ms: Double?, stopped: Bool, foldId: String? = nil)
    var id: String {
        switch self {
        case let .event(e): return e.id
        case let .tools(list): return "tools-" + (list.first?.id ?? "")
        case let .turn(id, _, _, _, _): return id
        }
    }
}

struct EventView: View {
    let event: ChatEvent
    /// A reply that is not yet in Taskdesk's chat: faded, with a clock, at the same height as the sent one.
    var sending = false
    /// Shared server: who typed this message, when it was not me ("Alice").
    var author: String? = nil
    /// Shared server: who answered this question card, when it was not me.
    var answeredBy: String? = nil
    /// Shared server: the owner of a teammate's task (the cards then speak about them, not "you").
    var owner: String? = nil
    /// A queued reply (the agent has not read it yet): "Send now" stops the agent's current step, "Edit" puts it back
    /// into the reply box, and "Cancel" takes it back.
    /// Send now was tapped on this device (the server's `sendingNow` says the same for every device).
    var sendingNow = false
    var liveQueue = true
    var busy = true
    var editingQueued = false
    var sendNow: (() -> Void)? = nil
    var editQueued: (() -> Void)? = nil
    var cancelQueued: (() -> Void)? = nil
    /// A voice message on Taskdesk: Cancel while it transcribes, Transcribe again once it failed or heard nothing
    /// (`VoiceBubble.look` decides which); `voiceBusy` while that call runs.
    var voiceBusy = false
    var voiceCancel: (() -> Void)? = nil
    var voiceRetry: (() -> Void)? = nil
    /// A voice message that could not be sent (VoiceOutbox): why, and Retry / Delete under the bubble.
    var notSent: String? = nil
    var retry: (() -> Void)? = nil
    var discard: (() -> Void)? = nil
    /// Reply to this message (its long-press menu): nil when it cannot be quoted.
    var reply: (() -> Void)? = nil
    /// A tap on the quote a reply carries: the chat shows the quoted message.
    var showQuote: ((Quote) -> Void)? = nil
    var fork: (() -> Void)? = nil
    var rewind: (() -> Void)? = nil
    var canActNotice: Bool = false
    var onNoticeAction: ((ChatItem.Action) -> Void)? = nil
    var openTask: ((String) -> Void)? = nil
    var jobNameOf: ((String?) -> String?)? = nil
    var onOpenSchedule: (() -> Void)? = nil
    /// Agent citations (`[On: …]` and `[Replying to …]`) above an assistant message.
    var cite: Cites.Resolved? = nil
    /// Jump to any message in the chat by id (used by agent cite chips).
    var jumpToEvent: ((String) -> Void)? = nil
    /// Number of agent messages that cite this user message, and a tap handler to jump to the first answer.
    var replyCount: Int = 0
    var showReplies: (() -> Void)? = nil
    /// Emoji reaction chips under this message, and whether the person can react.
    var reactionChips: [Reactions.Chip] = []
    var canReact = false
    var onReact: ((String, Bool) -> Void)? = nil
    /// Read aloud state for assistant messages.
    var speaking = false
    var onSpeak: (() -> Void)? = nil

    var body: some View {
        switch event.kind {
        case "user" where event.by == "system":
            if case .userMessage(let u) = event.item, let origin = u.origin {
                switch origin.kind {
                case .automation:
                    AutomationRow(event: event, jobName: jobNameOf?(origin.jobId), onOpenSchedule: onOpenSchedule)
                case .agent:
                    AgentSentRow(event: event, taskTitle: OriginHelpers.senderTitle(in: event.text ?? "", fallback: tr("another task")))
                default:
                    NoteRow(event: event)
                }
            } else {
                NoteRow(event: event)
            }
        case "user":
            // A teammate's message (author set) sits on the left with its name on top; mine stay on the right (web/Chat.tsx).
            HStack(alignment: .bottom, spacing: 6) {
                if author == nil { Spacer(minLength: 48) }
                if sending { Image(systemName: "clock").font(.caption2).foregroundStyle(Palette.inkFaint).padding(.bottom, 10) }
                VStack(alignment: author == nil ? .trailing : .leading, spacing: 3) {
                    if event.by == "orchestrator" { Text(tr("Orchestrator")).font(.caption).foregroundStyle(Palette.inkFaint) }
                    if event.by == "coordinator" { Label(tr("from Coordinator"), systemImage: "safari").font(.caption.weight(.semibold)).foregroundStyle(Palette.info) }
                    if let author { Text(author).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted) }
                    let whole = Attachments.split(event.text ?? "")
                    // A reply to an earlier message (Quote.swift): the quote shows as a block above the text.
                    let split = Quotes.split(whole.body)
                    // Elements picked in the preview (Previews.swift): a short list under the text, never the block the agent reads.
                    let picked = PickedBlock.split(split.body)
                    let msg = (body: picked.body, files: whole.files, refs: whole.refs)
                    let shown = split.quote == nil ? msg.body : msg.body.trimmingCharacters(in: .whitespacesAndNewlines)
                    let media = Media.unique(msg.files.filter(Media.isMedia) + Media.inText(shown))
                    if let v = event.voice {
                        if let q = split.quote { quoteBlock(q) }
                        VoiceBubble(voice: v, text: shown, fill: userFill, busy: voiceBusy, cancel: voiceCancel, retry: voiceRetry)
                    } else if !shown.isEmpty || split.quote != nil {
                        VStack(alignment: .leading, spacing: 6) {
                            if let q = split.quote { quoteBlock(q) }
                            if !shown.isEmpty {
                                Group {
                                    if msg.refs.isEmpty { Text(Markdown.inline(shown)) } else { RefText(text: shown, refs: msg.refs, paths: media) }
                                }
                                .selectableUnless(reply != nil || fork != nil || rewind != nil || onReact != nil)
                            }
                        }
                            .padding(.horizontal, 14).padding(.vertical, 9)
                            .foregroundStyle(userInk)
                            .background(userFill, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                            .contentShape(.contextMenuPreview, RoundedRectangle(cornerRadius: 18, style: .continuous))
                            .replyMenu(reply, copy: shown, fork: fork, rewind: rewind, chips: reactionChips, onReact: event.queued == true ? nil : onReact)
                    }
                    if !picked.picks.isEmpty { PickedList(picks: picked.picks) }
                    MediaList(paths: media)
                    ForEach(msg.files.filter { !Media.isMedia($0) }, id: \.self) { f in
                        Label((f as NSString).lastPathComponent, systemImage: "doc").font(.caption).foregroundStyle(Palette.inkMuted)
                    }
                    if event.mode == "wait" { Text(tr("Agent waits")).font(.caption).foregroundStyle(Palette.inkFaint) }
                    if !reactionChips.isEmpty {
                        ReactionChips(chips: reactionChips, canReact: canReact) { e, on in onReact?(e, on) }
                    }
                    if replyCount > 0, let showReplies {
                        Button(action: showReplies) {
                            Text(replyCount == 1 ? tr("1 reply") : tr("{n} replies", ["n": replyCount]))
                                .font(.caption)
                                .foregroundStyle(Palette.inkFaint)
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint(tr("Show the agent's answer"))
                    }
                    if let notSent { VoiceNotSent(message: notSent, retry: retry, discard: discard) }
                    if event.queued == true, !sending { QueuedBar(sendingNow: sendingNow || event.sendingNow == true, liveQueue: liveQueue, busy: busy, editing: editingQueued, sendNow: sendNow, edit: editQueued, cancel: cancelQueued) }
                }
                .opacity(sending ? 0.55 : 1)
                if author != nil { Spacer(minLength: 48) }
            }
        case "slash":
            Markdown(text: event.text ?? "").font(.callout)
        case "assistant":
            let bodyText = cite?.body ?? event.text ?? ""
            VStack(alignment: .leading, spacing: 10) {
                if let cite {
                    AgentCites(cite: cite) { id in jumpToEvent?(id) }
                }
                // With a long-press menu the long press opens Reply, Copy, Read aloud and React instead of text selection.
                Markdown(text: bodyText).font(.body)
                    .environment(\.textSelectable, reply == nil && onSpeak == nil && onReact == nil)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(.contextMenuPreview, RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .replyMenu(reply, copy: bodyText, chips: reactionChips, onReact: onReact, speaking: speaking, onSpeak: onSpeak)
                MediaList(paths: Media.inText(bodyText))
                if speaking, let onSpeak {
                    Button(action: onSpeak) {
                        Label(tr("Stop reading"), systemImage: "stop.circle.fill")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(Palette.ink)
                            .padding(.horizontal, 10).padding(.vertical, 5)
                            .background(Palette.surfaceHover, in: Capsule())
                    }
                    .buttonStyle(.plain)
                }
                if !reactionChips.isEmpty {
                    ReactionChips(chips: reactionChips, canReact: canReact) { e, on in onReact?(e, on) }
                }
            }
        case "ask":
            AskCard(event: event, owner: owner, answeredBy: answeredBy)
        case "done":
            DoneCard(event: event)
        case "stack":
            StackRow(event: event)
        case "activity":
            // A page the agent opened or a visual it made: a card with Open (LinkCard.swift), else the quiet row.
            if let card = LinkCard.of(event) {
                LinkCardRow(event: event, card: card)
            } else {
                ActivityRow(event: event).frame(maxWidth: .infinity)
            }
        case "compact":
            CompactRow(event: event)
        case "orchestrator":
            // Notes join the step groups (ChatModel); a lone one is a group of one.
            ToolGroup(tools: [event])
        case "command":
            ToolGroup(tools: [event])
        case "status", "error":
            NoteRow(event: event, canAct: canActNotice, onAction: onNoticeAction)
        case "slash":
            SlashOutput(event: event)
        default:
            Text(event.text ?? "").font(.caption).foregroundStyle(Palette.inkFaint)
        }
    }

    private func quoteBlock(_ q: Quote) -> some View {
        QuoteBlock(quote: q, onTap: showQuote.map { f in { f(q) } })
    }

    private var userFill: Color { event.by == "orchestrator" ? Palette.surfaceHover : Palette.bubble }
    private var userInk: Color { Palette.ink }
}

/// A message redraws only when what it shows changed (`.equatable()` in the chat). The chat view redraws on every key
/// typed into the reply box, every poll and every scroll step that moves the card; its closures are new each time, so
/// without this every message (Markdown, quotes, media) was laid out again each time: the chat stuttered while
/// scrolling and typing. The closures act the same as long as the message is the same, so only whether there is one counts.
extension EventView: Equatable {
    static func == (a: EventView, b: EventView) -> Bool {
        a.event == b.event && a.sending == b.sending && a.author == b.author && a.answeredBy == b.answeredBy
            && a.owner == b.owner && a.sendingNow == b.sendingNow && a.liveQueue == b.liveQueue && a.busy == b.busy && a.editingQueued == b.editingQueued && a.voiceBusy == b.voiceBusy && a.notSent == b.notSent
            && a.cite == b.cite && a.replyCount == b.replyCount && a.reactionChips == b.reactionChips
            && a.canReact == b.canReact && a.speaking == b.speaking
            && (a.sendNow == nil) == (b.sendNow == nil) && (a.editQueued == nil) == (b.editQueued == nil) && (a.cancelQueued == nil) == (b.cancelQueued == nil)
            && (a.voiceCancel == nil) == (b.voiceCancel == nil) && (a.voiceRetry == nil) == (b.voiceRetry == nil)
            && (a.retry == nil) == (b.retry == nil) && (a.discard == nil) == (b.discard == nil)
            && (a.fork == nil) == (b.fork == nil) && (a.rewind == nil) == (b.rewind == nil)
            && (a.reply == nil) == (b.reply == nil) && (a.showQuote == nil) == (b.showQuote == nil)
            && a.canActNotice == b.canActNotice && (a.onNoticeAction == nil) == (b.onNoticeAction == nil)
            && (a.openTask == nil) == (b.openTask == nil) && (a.onOpenSchedule == nil) == (b.onOpenSchedule == nil)
            && (a.jumpToEvent == nil) == (b.jumpToEvent == nil) && (a.showReplies == nil) == (b.showReplies == nil)
            && (a.onReact == nil) == (b.onReact == nil) && (a.onSpeak == nil) == (b.onSpeak == nil)
    }
}

/// A past question from the agent, unfolded from its line in the chat (answered or closed): a quiet outline. Open
/// questions are in the dock (Dock.swift).
struct AskCard: View {
    let event: ChatEvent
    /// Shared server: the owner of a teammate's task ("Asked Alice"); nil for my own tasks.
    var owner: String? = nil
    /// Shared server: who answered, when it was not me ("Answered by Alice").
    var answeredBy: String? = nil
    /// How it was answered: the picked option is ticked, the note shows below the options.
    var answer: PastAnswer? = nil
    /// Folds it back to its line in the chat.
    var fold: (() -> Void)? = nil

    private var title: String { event.closed != nil ? tr("No longer needed") : (owner.map { tr("Asked {name}", ["name": $0]) } ?? tr("Asked you")) }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                CardHead(icon: "questionmark", title: title, strong: false)
                Spacer(minLength: 8)
                if let answeredBy, event.closed == nil { Text(tr("Answered by {name}", ["name": answeredBy])).font(.caption).foregroundStyle(Palette.inkFaint) }
                if let fold {
                    Button(action: fold) {
                        Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                    }
                    .buttonStyle(.plain).accessibilityLabel(tr("Fold the card"))
                }
            }
            Markdown(text: event.question ?? "").font(.body.weight(.medium))
            if let why = event.closed, !why.isEmpty {
                Text(why).font(.footnote).foregroundStyle(Palette.inkMuted)
            }
            if let c = event.context, !c.isEmpty {
                Markdown(text: c).font(.subheadline).foregroundStyle(Palette.inkMuted)
            }
            QuestionThread(qa: event.qa, option: nil)
            // The options as they were, the picked one ticked; the note or "answered below" after them.
            let opts = (event.options ?? []).enumerated().filter { !$0.element.isRemind }
            if !opts.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(opts, id: \.offset) { i, o in
                        let on = answer?.picked.contains(i) == true
                        HStack(spacing: 8) {
                            Image(systemName: on ? "checkmark" : "circle.fill").font(.system(size: on ? 11 : 5, weight: .bold))
                                .frame(width: 14).foregroundStyle(on ? Palette.ink : Palette.line)
                            Text(o.label).font(.subheadline.weight(on ? .semibold : .regular)).foregroundStyle(on ? Palette.ink : Palette.inkFaint)
                        }
                        QuestionThread(qa: event.qa, option: i)
                    }
                }
            }
            if event.closed == nil, event.approval?.done != nil {
                Label(tr("Approved with your passkey"), systemImage: "checkmark").font(.footnote.weight(.semibold)).foregroundStyle(Palette.ink)
            } else if event.closed == nil, let a = answer {
                if !a.picked.isEmpty {
                    if !a.note.isEmpty {
                        Text(a.note).font(.subheadline).foregroundStyle(Palette.inkMuted)
                            .padding(.leading, 10).overlay(alignment: .leading) { Rectangle().fill(Palette.line).frame(width: 2) }
                    }
                } else {
                    Text(tr("You replied below")).font(.footnote).foregroundStyle(Palette.inkMuted)
                }
            }
            // Video, links and commands stay after the answer, as on the Mac; only the answer buttons go.
            MediaList(paths: event.mediaPaths)
            LinkChips(links: event.plainLinks)
            if let cmds = event.commands, !cmds.isEmpty { CommandList(commands: cmds) }
        }
        .modifier(CardChrome())
    }
}

/// A past done card, unfolded from its line in the chat: the summary, the to-dos as they were ticked and the picked
/// next steps. The open done card is in the dock (Dock.swift `DockDoneCard`).
struct DoneCard: View {
    let event: ChatEvent

    private var steps: [NextStep] { event.nextSteps ?? [] }
    private var todos: [TodoItem] { event.todos ?? [] }
    private var openTodos: Int { todos.filter { $0.done != true }.count }
    /// The indexes of every picked step of an answered card (several when they were sent together).
    private var picked: [Int] {
        let many = event.chosenMany ?? []
        return many.isEmpty ? (event.chosen.map { [$0] } ?? []) : many
    }

    /// The first sentence of a summary as plain text, for a one-line preview (web/Chat.tsx `headline`).
    static func headline(_ md: String) -> String {
        let line = md.split(separator: "\n").lazy.map { l in
            String(l).replacingOccurrences(of: #"^[#>*\-\s]+"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: #"\[([^\]]*)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
                .replacingOccurrences(of: #"[*_`]"#, with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespaces)
        }.first { !$0.isEmpty } ?? ""
        if let r = line.range(of: #"^.+?[.!?](?=\s|$)"#, options: .regularExpression) { return String(line[r]) }
        return line
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            CardHead(icon: "checkmark", title: tr("Done"), strong: false)
            Markdown(text: event.summary ?? "").font(.callout)
            MediaList(paths: event.mediaPaths)
            LinkChips(links: event.plainLinks)
            if !todos.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text(openTodos > 0 ? tr("Your to-dos · {n} open", ["n": openTodos]) : tr("Your to-dos · all done"))
                        .font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                    ForEach(Array(todos.enumerated()), id: \.offset) { _, t in
                        let done = t.done == true
                        HStack(alignment: .top, spacing: 10) {
                            Checkbox(on: done, style: .callout)
                            Text(t.text).font(.callout).multilineTextAlignment(.leading)
                                .strikethrough(done).foregroundStyle(done ? Palette.inkMuted : Palette.ink)
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 12).padding(.vertical, 9)
                        .background(Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                }
            }
            QuestionThread(qa: event.qa, option: nil)
            // The next steps as they were offered, not tappable; the picked one(s) ticked (as AskCard's options).
            if !steps.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text(tr("Next steps")).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                    ForEach(Array(steps.enumerated()), id: \.offset) { i, c in
                        let on = picked.contains(i)
                        HStack(spacing: 8) {
                            Image(systemName: on ? "checkmark" : "circle.fill").font(.system(size: on ? 11 : 5, weight: .bold))
                                .frame(width: 14).foregroundStyle(on ? Palette.ink : Palette.line)
                            Text(c.label + (c.kind == "new" ? " · " + tr("new chat") : c.kind == "remind" ? " · " + tr("reminder") : ""))
                                .font(.subheadline.weight(on ? .semibold : .regular)).foregroundStyle(on ? Palette.ink : Palette.inkFaint)
                        }
                        QuestionThread(qa: event.qa, option: i)
                    }
                }
            }
        }
        .modifier(CardChrome())
    }
}

/// Past cards in the chat are a thin outline; the open ones are raised in the dock.
struct CardChrome: ViewModifier {
    func body(content: Content) -> some View {
        content.padding(14).frame(maxWidth: .infinity, alignment: .leading)
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.line, lineWidth: 1))
            .opacity(0.85)
    }
}

struct CommandList: View {
    let commands: [CommandItem]
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(commands, id: \.self) { c in
                VStack(alignment: .leading, spacing: 4) {
                    Text(c.where == "mac" ? tr("On your computer · {label}", ["label": c.label]) : c.label).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                    Text(c.command).font(.caption.monospaced()).textSelection(.enabled)
                        .padding(8).frame(maxWidth: .infinity, alignment: .leading)
                        .background(Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 8))
                }
            }
            if commands.contains(where: { $0.where == "mac" }) {
                Text(tr("Runs on your computer after your OK (the card's buttons, or Run on computer on the web). Approved while the computer is offline, it runs when the computer is back.")).font(.caption2).foregroundStyle(Palette.inkFaint)
            }
            if commands.contains(where: { $0.where != "mac" }) {
                Text(tr("Commands run {where}, not on this device.", ["where": Host.on])).font(.caption2).foregroundStyle(Palette.inkFaint)
            }
        }
    }
}

// MARK: - Media (walkthrough videos and screenshots from the Mac), as in the Mac app

enum Media {
    static let exts: Set<String> = ["mp4", "webm", "mov", "png", "jpg", "jpeg", "gif", "webp"]
    static func isMedia(_ p: String) -> Bool { exts.contains((p as NSString).pathExtension.lowercased()) }
    static func isVideo(_ p: String) -> Bool { ["mp4", "webm", "mov"].contains((p as NSString).pathExtension.lowercased()) }

    static func unique(_ paths: [String]) -> [String] {
        var seen = Set<String>()
        return paths.filter { seen.insert($0).inserted }
    }

    /// Video and image paths written in a message ("Video: /Users/…/ui-walkthroughs/…/walkthrough.mp4", also file:// links).
    /// Only the folders the Mac serves (~/ui-walkthroughs, ~/.taskdesk/uploads).
    static func inText(_ text: String) -> [String] {
        guard text.contains("ui-walkthroughs") || text.contains(".taskdesk/uploads") else { return [] }
        let re = /(?:file:\/\/)?(\/Users\/[^\/\s]+\/(?:ui-walkthroughs|\.taskdesk\/uploads)\/[^\s)\]"'`<>]+?\.(?i:mp4|webm|mov|png|jpe?g|gif|webp))(?=$|[\s)\]"'`<>.,;:!?])/
        return unique(text.matches(of: re).map { String($0.1).removingPercentEncoding ?? String($0.1) })
    }
}

extension ChatEvent {
    /// The card's media plus file:// links to a video or image (as on the Mac).
    var mediaPaths: [String] {
        let fromLinks = (links ?? []).filter { $0.url.hasPrefix("file://") && Media.isMedia($0.url) }
            .map { String($0.url.dropFirst("file://".count)).removingPercentEncoding ?? String($0.url.dropFirst("file://".count)) }
        return Media.unique((media ?? []) + fromLinks)
    }

    /// Links without the ones shown as media.
    var plainLinks: [LinkItem] { (links ?? []).filter { !($0.url.hasPrefix("file://") && Media.isMedia($0.url)) } }
}

/// The file list the Mac composer appends to a message ("Attached files …").
enum Attachments {
    static let marker = "Attached files (open them with the Read tool):"
    /// A file line's image number ("/x.png (image #2)", web/imagerefs.ts): not part of the path.
    private static let numbered = #/^(.*\S)\s+\(image #(\d+)\)$/#
    /// The typed text, the files, and which file each "[image #n]" in the text names.
    static func split(_ text: String) -> (body: String, files: [String], refs: [Int: String]) {
        guard let r = text.range(of: marker) else { return (text, [], [:]) }
        var refs: [Int: String] = [:]
        let files = text[r.upperBound...].split(separator: "\n")
            .map { line -> String in
                let l = line.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: #"^- "#, with: "", options: .regularExpression)
                guard let m = l.wholeMatch(of: numbered), let n = Int(m.2) else { return l }
                refs[n] = String(m.1)
                return String(m.1)
            }
            .filter { !$0.isEmpty }
        return (String(text[..<r.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines), files, refs)
    }

    /// The scheme of an image label's link inside a message ("taskdesk-image://2").
    static let refScheme = "taskdesk-image"
    /// One piece of a message with image chips: a word with its spaces (keeps its Markdown styling), a line break, or a chip.
    enum RefPiece: Equatable { case text(AttributedString), lineBreak, chip(Int) }

    /// The rendered text cut into words, line breaks and the chips of the image links `refMarkdown` made.
    static func refPieces(_ a: AttributedString) -> [RefPiece] {
        var out: [RefPiece] = []
        for run in a.runs {
            if let url = run.link, url.scheme == refScheme, let n = Int(url.host() ?? "") { out.append(.chip(n)); continue }
            let part = a[run.range]
            var start = part.startIndex
            var i = part.startIndex
            var inSpaces = false
            func flush(_ end: AttributedString.Index) { if start < end { out.append(.text(AttributedString(part[start..<end]))) }; start = end }
            while i < part.endIndex {
                let c = part.characters[i]
                let next = part.characters.index(after: i)
                if c == "\n" { flush(i); out.append(.lineBreak); start = next; inSpaces = false }
                else if c == " " { inSpaces = true }
                else if inSpaces { flush(i); inSpaces = false }
                i = next
            }
            flush(part.endIndex)
        }
        return out
    }

    /// The text with each "[image #n]" of an attached image as a Markdown link, so it becomes one tappable run.
    static func refMarkdown(_ body: String, numbers: Set<Int>) -> String {
        body.replacing(#/\[image #(\d+)\]/#) { m in
            guard let n = Int(m.1), numbers.contains(n) else { return String(m.0) }
            return "[image #\(n)](\(refScheme)://\(n))"
        }
    }
}

/// A sent message's text with each "[image #n]" as a chip: the image's thumbnail and "image #n" on the card colour with
/// a hairline, like the web and Conductor. A tap on a chip opens that image full screen among the message's media.
/// Text cannot hold a view, so the words and chips flow in lines of their own (`WordFlow`).
struct RefText: View {
    let text: String
    let refs: [Int: String]
    /// The message's media, in the order the viewer swipes through them.
    let paths: [String]
    // Not observed: the store's every change (each list poll) built every chip again. Only its api is needed, on load.
    @State private var thumbs: [Int: UIImage] = [:]
    @State private var open: Int?

    var body: some View {
        WordFlow {
            ForEach(Array(Attachments.refPieces(Markdown.inline(Attachments.refMarkdown(text, numbers: Set(refs.keys)))).enumerated()), id: \.offset) { _, piece in
                switch piece {
                case let .text(t): Text(t)
                case .lineBreak: Color.clear.frame(width: 0, height: 0).layoutValue(key: LineBreakKey.self, value: true)
                case let .chip(n): chip(n)
                }
            }
        }
        // Links follow the chat's openURL (TaskDetailView `openLink`: a server path opens its preview, #1413).
        .fullScreenCover(item: Binding(get: { open.map(Opened.init) }, set: { open = $0?.id })) { o in
            MediaViewer(paths: paths, index: o.id)
        }
        .task(id: refs) {
            guard let api = Store.live?.api else { return }
            for (n, p) in refs.sorted(by: { $0.key < $1.key }) where thumbs[n] == nil {
                if let img = await MediaCache.image(p, api: api) { thumbs[n] = img }
            }
        }
    }

    private func chip(_ n: Int) -> some View {
        Button {
            if let p = refs[n], let i = paths.firstIndex(of: p) { open = i }
        } label: {
            HStack(spacing: 4) {
                Group {
                    if let img = thumbs[n] { Image(uiImage: img).resizable().scaledToFill() } else { Palette.surfaceStrong }
                }
                .frame(width: 18, height: 14)
                .clipShape(RoundedRectangle(cornerRadius: 3, style: .continuous))
                Text(tr("image #{n}", ["n": n])).font(.subheadline.weight(.medium))
            }
            .padding(.horizontal, 5).padding(.vertical, 2)
            .background(Palette.surface, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(Palette.inkFaint.opacity(0.35), lineWidth: 1))
            .padding(.horizontal, 1)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(tr("Image {n}", ["n": n]))
        .accessibilityHint(tr("Opens the image full screen"))
    }
    private struct Opened: Identifiable { let id: Int }
}

/// Marks a forced line break in a `WordFlow`.
struct LineBreakKey: LayoutValueKey { static let defaultValue = false }

/// Words and chips in lines like text: each piece goes on the line while it fits, lines sit on their text baseline.
struct WordFlow: Layout {
    var lineSpacing: CGFloat = 2

    private struct Row { var items: [(index: Int, size: CGSize, ascent: CGFloat)] = []; var width: CGFloat = 0; var ascent: CGFloat = 0; var descent: CGFloat = 0 }

    private func rows(_ subviews: Subviews, width: CGFloat) -> [Row] {
        var out: [Row] = [Row()]
        for (i, v) in subviews.enumerated() {
            if v[LineBreakKey.self] { out.append(Row()); continue }
            var size = v.sizeThatFits(.unspecified)
            if size.width > width { size = v.sizeThatFits(ProposedViewSize(width: width, height: nil)) }
            if out[out.count - 1].width + size.width > width, !out[out.count - 1].items.isEmpty { out.append(Row()) }
            let d = v.dimensions(in: ProposedViewSize(size))
            let ascent = d[VerticalAlignment.firstTextBaseline]
            var r = out[out.count - 1]
            r.items.append((i, size, ascent))
            r.width += size.width
            r.ascent = max(r.ascent, ascent)
            r.descent = max(r.descent, size.height - ascent)
            out[out.count - 1] = r
        }
        return out
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rs = rows(subviews, width: proposal.width ?? .infinity)
        let h = rs.reduce(0) { $0 + $1.ascent + $1.descent } + lineSpacing * CGFloat(max(0, rs.count - 1))
        return CGSize(width: rs.map(\.width).max() ?? 0, height: h)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for r in rows(subviews, width: bounds.width) {
            var x = bounds.minX
            for it in r.items {
                subviews[it.index].place(at: CGPoint(x: x, y: y + r.ascent - it.ascent), proposal: ProposedViewSize(it.size))
                x += it.size.width
            }
            y += r.ascent + r.descent + lineSpacing
        }
    }
}

struct MediaList: View {
    let paths: [String]
    /// A caption per file instead of its name (a decision stack card's "Before" / "After"; "" for none). With two or
    /// more captioned ones they stand side by side when there is room, else one below the other (web Chat.tsx MediaList).
    var captions: [String]? = nil
    /// The image or video open full screen (its index in `paths`).
    @State private var open: Int?

    private func caption(_ i: Int) -> String? {
        guard let c = captions?[safe: i]?.trimmingCharacters(in: .whitespacesAndNewlines), !c.isEmpty else { return nil }
        return c
    }
    private var compare: Bool { paths.count > 1 && paths.indices.contains { caption($0) != nil } }

    var body: some View {
        if !paths.isEmpty {
            Group {
                if compare {
                    ViewThatFits(in: .horizontal) {
                        HStack(alignment: .top, spacing: 10) { items(side: true) }
                        VStack(alignment: .leading, spacing: 10) { items(side: false) }
                    }
                } else {
                    VStack(alignment: .leading, spacing: 10) { items(side: false) }
                }
            }
            .fullScreenCover(item: Binding(get: { open.map(Opened.init) }, set: { open = $0?.id })) { o in
                MediaViewer(paths: paths, index: o.id)
            }
            #if DEBUG
            // Simulator walkthroughs: `-demoViewer <index>` opens the first media list of the open task full screen, once.
            .task {
                guard let i = UserDefaults.standard.string(forKey: "demoViewer"), let n = Int(i), paths.indices.contains(n) else { return }
                try? await Task.sleep(for: .seconds(2))
                if !MediaViewer.demoShown { open = n }
            }
            #endif
        }
    }
    private struct Opened: Identifiable { let id: Int }

    /// Side by side each one asks for at least 150 points, so a narrow screen stacks them instead.
    @ViewBuilder private func items(side: Bool) -> some View {
        ForEach(Array(paths.enumerated()), id: \.element) { i, p in
            if side {
                MediaView(path: p, caption: caption(i)) { open = i }.frame(minWidth: 150, idealWidth: 150, maxWidth: .infinity)
            } else {
                MediaView(path: p, caption: caption(i)) { open = i }
            }
        }
    }
}

/// A video (inline player, starts on tap) or an image, with its name below, like the Mac. A tap on the image, or the
/// expand button on a video, opens it full screen.
struct MediaView: View {
    let path: String
    var onOpen: () -> Void = {}
    // The store is not observed (Store.live, only for its api): each list poll redrew every picture of the chat.
    @State private var image: UIImage?
    @State private var player: AVPlayer?
    /// Plays the video's sound also with the silent switch on, while it plays (MediaAudio).
    @State private var sound: VideoSound?
    @State private var aspect: CGFloat = 16 / 10

    /// Shown below instead of the file's name (a stack card's "Before" / "After").
    var caption: String? = nil

    init(path: String, caption: String? = nil, onOpen: @escaping () -> Void = {}) {
        self.path = path
        self.caption = caption
        self.onOpen = onOpen
        // Loaded images stay in memory, so a card that moves in the chat shows its image at once, at the same height.
        if let img = MediaCache.cached(path) {
            _image = State(initialValue: img)
            if img.size.height > 0 { _aspect = State(initialValue: img.size.width / img.size.height) }
        } else if let a = MediaCache.aspect(path) {
            // Let go of to save memory but seen before: its place keeps the image's height while it loads again.
            _aspect = State(initialValue: a)
        }
    }
    @State private var failed = false

    private var name: String { path.split(separator: "/").suffix(2).joined(separator: "/") }

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Group {
                if Media.isVideo(path) {
                    if let player {
                        VideoPlayer(player: player).aspectRatio(aspect, contentMode: .fit)
                            .overlay(alignment: .topTrailing) {
                                Button { player.pause(); onOpen() } label: {
                                    Image(systemName: "arrow.up.left.and.arrow.down.right").font(.system(size: 13, weight: .semibold))
                                        .foregroundStyle(.white).frame(width: 32, height: 32).background(.black.opacity(0.45), in: Circle())
                                }
                                .padding(8)
                                .accessibilityLabel(tr("Full screen"))
                            }
                    } else {
                        Palette.surfaceHover.aspectRatio(aspect, contentMode: .fit).shimmer()
                    }
                } else if let image {
                    Image(uiImage: image).resizable().interpolation(.high).antialiased(true).scaledToFit()
                        .contentShape(Rectangle())
                        .onTapGesture { onOpen() }
                        .accessibilityAddTraits(.isButton)
                        .accessibilityHint(tr("Opens the image full screen"))
                } else {
                    Palette.surfaceHover.aspectRatio(aspect, contentMode: .fit).overlay { if failed { Image(systemName: "photo").foregroundStyle(Palette.inkFaint) } }.shimmer(!failed)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: 420)
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Palette.line, lineWidth: 1))
            if let caption {
                Text(caption).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted).lineLimit(2)
            } else {
                Text(name).font(.caption2).foregroundStyle(Palette.inkFaint).lineLimit(1).truncationMode(.middle)
            }
        }
        .task(id: path) { Media.isVideo(path) ? await loadVideo() : await loadImage() }
    }

    private func loadVideo() async {
        guard player == nil, let api = Store.live?.api, let asset = MediaCache.asset(path, api: api) else { return }
        if let track = try? await asset.loadTracks(withMediaType: .video).first, let size = try? await track.load(.naturalSize),
           let t = try? await track.load(.preferredTransform) {
            let s = size.applying(t)
            if abs(s.height) > 0 { aspect = abs(s.width) / abs(s.height) }
        }
        let p = AVPlayer(playerItem: AVPlayerItem(asset: asset))
        await p.seek(to: CMTime(seconds: 0.5, preferredTimescale: 600)) // a frame as the poster, as on the computer
        player = p
        sound = VideoSound(p)
    }

    private func loadImage() async {
        guard image == nil, let api = Store.live?.api else { return }
        if let img = await MediaCache.image(path, api: api) {
            image = img
            if img.size.height > 0 { aspect = img.size.width / img.size.height }
        } else {
            failed = true
        }
    }
}

/// A message's long-press menu: Reply, Copy, Read aloud (assistant), and React.
private struct ReplyMenu: ViewModifier {
    let reply: (() -> Void)?
    let copy: String
    var fork: (() -> Void)? = nil
    var rewind: (() -> Void)? = nil
    var chips: [Reactions.Chip] = []
    var onReact: ((String, Bool) -> Void)? = nil
    var speaking: Bool = false
    var onSpeak: (() -> Void)? = nil

    @ViewBuilder func body(content: Content) -> some View {
        if reply != nil || fork != nil || rewind != nil || onReact != nil || onSpeak != nil {
            content.contextMenu {
                if let fork { Button(tr("Fork"), systemImage: "arrow.triangle.branch", action: fork) }
                if let rewind { Button(tr("Rewind"), systemImage: "backward.end", action: rewind) }
                if let reply {
                    Button(tr("Reply"), systemImage: "arrowshape.turn.up.left", action: reply)
                }
                Button(tr("Copy"), systemImage: "doc.on.doc") { UIPasteboard.general.string = copy }
                if let onSpeak {
                    Button(speaking ? tr("Stop reading") : tr("Read aloud"), systemImage: speaking ? "stop.circle" : "speaker.wave.2", action: onSpeak)
                }
                if let onReact {
                    Menu(tr("Add a reaction"), systemImage: "face.smiling") {
                        ForEach(Reactions.quickEmoji, id: \.self) { emoji in
                            let on = chips.contains { $0.emoji == emoji && $0.mine }
                            Button {
                                Haptics.light()
                                onReact(emoji, !on)
                            } label: {
                                if on {
                                    Label(emoji, systemImage: "checkmark")
                                } else {
                                    Text(emoji)
                                }
                            }
                        }
                    }
                }
            }
        } else {
            content
        }
    }
}

extension View {
    func replyMenu(_ reply: (() -> Void)?, copy: String, fork: (() -> Void)? = nil, rewind: (() -> Void)? = nil, chips: [Reactions.Chip] = [], onReact: ((String, Bool) -> Void)? = nil, speaking: Bool = false, onSpeak: (() -> Void)? = nil) -> some View {
        modifier(ReplyMenu(reply: reply, copy: copy, fork: fork, rewind: rewind, chips: chips, onReact: onReact, speaking: speaking, onSpeak: onSpeak))
    }
    /// Text the person can select, unless the message has a long-press menu of its own (it has Copy then).
    @ViewBuilder func selectableUnless(_ menu: Bool) -> some View {
        if menu { self } else { textSelection(.enabled) }
    }
}

/// The text in the reply box, saved per task, so it stays when you leave the task or the app (also after the app was closed).
/// The text in a task's reply box, saved as it is typed (Drafts). Observed only by the reply box (DraftObserving).
@MainActor final class DraftBox: ObservableObject {
    let taskId: String
    /// Off once the chat left the screen: a send that fails later puts its text back with `Drafts.restore`, and an
    /// old box must not then overwrite what the person typed in a newer copy of this chat.
    var live = true
    @Published var text: String {
        didSet { if live, text != oldValue { Drafts.set(taskId, text) } }
    }
    init(taskId: String) {
        self.taskId = taskId
        text = Drafts.get(taskId)
    }
}

/// Builds its content again when the reply box's text changes, and only that part of the screen.
struct DraftObserving<Content: View>: View {
    @ObservedObject var box: DraftBox
    @ViewBuilder var content: () -> Content
    var body: some View { content() }
}

enum Drafts {
    private static func key(_ taskId: String) -> String { "draft.\(taskId)" }
    static func get(_ taskId: String) -> String { UserDefaults.standard.string(forKey: key(taskId)) ?? "" }
    /// Text that was not sent goes back into the saved draft, in front of what is there (the task's screen may be closed).
    static func restore(_ taskId: String, _ text: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines), now = get(taskId)
        guard !t.isEmpty, !now.contains(t) else { return }
        set(taskId, now.isEmpty ? text : text + "\n\n" + now)
    }
    static func set(_ taskId: String, _ text: String) {
        if text.isEmpty { UserDefaults.standard.removeObject(forKey: key(taskId)) } else { UserDefaults.standard.set(text, forKey: key(taskId)) }
    }
}

/// Reminder times on cards, as in web/when.ts: the four quick picks, and the agent's `at` ("+2h", an ISO time; words
/// such as "mon 9:00" the Mac resolves, so they show as written).
enum RemindTime {
    static func presets(_ now: Date = Date()) -> [(label: String, at: Double)] {
        let cal = Calendar.current
        let ms = now.timeIntervalSince1970 * 1000
        let tomorrow = cal.date(bySettingHour: 9, minute: 0, second: 0, of: cal.date(byAdding: .day, value: 1, to: now)!)!
        var monday = cal.nextDate(after: now, matching: DateComponents(weekday: 2), matchingPolicy: .nextTime)!
        monday = cal.date(bySettingHour: 9, minute: 0, second: 0, of: monday)!
        return [(tr("In 1 h"), ms + 3_600_000), (tr("In 3 h"), ms + 3 * 3_600_000), (tr("Tomorrow 9:00"), tomorrow.timeIntervalSince1970 * 1000), (tr("Monday 9:00"), monday.timeIntervalSince1970 * 1000)]
    }

    /// Next Monday 9:00 in ms (the Later menu's preset; on a Monday the one a week on, as Android's RemindTimes).
    static func nextMonday(_ now: Date = Date()) -> Double { presets(now)[3].at }

    /// The time an agent's `at` means now, in ms; nil when only the Mac can read it.
    static func of(_ at: String, now: Date = Date()) -> Double? {
        let s = at.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("+") {
            let body = s.dropFirst().trimmingCharacters(in: .whitespaces).lowercased()
            let num = body.prefix { $0.isNumber || $0 == "." }
            let unit = body.dropFirst(num.count).trimmingCharacters(in: .whitespaces)
            let secs: Double? = switch unit { case "w": 7 * 86_400; case "d": 86_400; case "h": 3_600; case "m", "min": 60; default: nil }
            if let n = Double(num), n > 0, let secs {
                // Whole days or weeks land at 9:00 that day (web/when.ts remindAtOf); minutes and hours from now.
                if (unit == "d" || unit == "w"), n == n.rounded(),
                   let nine = Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: now.addingTimeInterval(n * secs)) {
                    return nine.timeIntervalSince1970 * 1000
                }
                return now.timeIntervalSince1970 * 1000 + n * secs * 1000
            }
            return nil
        }
        let iso = ISO8601DateFormatter()
        if let d = iso.date(from: s) { return d.timeIntervalSince1970 * 1000 }
        return nil
    }

    static func text(_ ms: Double) -> String {
        let d = Date(timeIntervalSince1970: ms / 1000)
        let cal = Calendar.current
        let locale = L10n.shared.locale
        let time = d.formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(locale))
        if cal.isDateInToday(d) { return tr("today {time}", ["time": time]) }
        if cal.isDateInTomorrow(d) { return tr("tomorrow {time}", ["time": time]) }
        return d.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated).hour().minute().locale(locale))
    }

    /// The tag on an agent's remind button: its time, or what the agent wrote.
    static func tag(_ at: String?, atMs: Double? = nil) -> String { when(at, atMs: atMs).map(text) ?? at ?? "" }

    /// The time of an agent's remind button: its `at` read here ("+2h", ISO), else the time the server read when the
    /// card went up (`atMs`: "tomorrow 9:00", "fri 14:00" and other words only web/when.ts reads).
    static func when(_ at: String?, atMs: Double?) -> Double? {
        if let local = at.flatMap({ of($0) }) { return local }
        // An old card can outlive its preview. Let the server resolve the words again at tap time.
        guard let atMs, atMs > Date().timeIntervalSince1970 * 1000 else { return nil }
        return atMs
    }
}


/// Under a queued reply: when the engine reads it, then Send now (stop the agent's step, deliver now), Edit (back into
/// the reply box), and Cancel.
struct QueuedBar: View {
    /// Send now was tapped: the agent's step is being stopped; hide the bar with a short transition.
    var sendingNow = false
    var liveQueue = true
    var busy = true
    var editing = false
    let sendNow: (() -> Void)?
    var edit: (() -> Void)? = nil
    let cancel: (() -> Void)?

    var body: some View {
        ZStack {
            if !sendingNow {
                buttons
                    .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .animation(.easeOut(duration: 0.18), value: sendingNow)
    }

    private var buttons: some View {
        HStack(spacing: 6) {
            if !busy || !liveQueue {
                Text(tr(!busy ? "Waiting for the next turn." : "Starts when this turn ends."))
                    .font(.caption2).foregroundStyle(Palette.inkFaint)
            }
            if let sendNow {
                Button(tr("Send now"), action: sendNow)
                    .font(.caption.weight(.semibold)).foregroundStyle(Palette.ink)
                    .padding(.horizontal, 10).padding(.vertical, 5)
                    .background(Palette.surfaceStrong, in: Capsule())
                    .accessibilityHint(tr("Stops the agent's current step and sends this now"))
            }
            if let edit {
                Button(tr("Edit"), action: edit)
                    .font(.caption).foregroundStyle(Palette.inkMuted)
                    .padding(.horizontal, 8).padding(.vertical, 5)
                    .disabled(editing)
                    .accessibilityHint(tr("Edit: back into the reply box, out of the queue"))
            }
            if let cancel {
                Button(tr("Cancel"), action: cancel)
                    .font(.caption).foregroundStyle(Palette.inkMuted)
                    .padding(.horizontal, 8).padding(.vertical, 5)
                    .accessibilityHint(tr("Takes this message back before the agent reads it"))
            }
        }
        .buttonStyle(PressableStyle())
    }
}

/// "Remind at…": a day and a time of the person's choosing (the quick picks are 1 h, 3 h, tomorrow 9:00 and Monday 9:00).
struct RemindPicker: View {
    let set: (Date) -> Void
    @State private var date = Calendar.current.date(bySettingHour: 9, minute: 0, second: 0,
                                                     of: Calendar.current.date(byAdding: .day, value: 1, to: Date())!)!
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                DatePicker(tr("Remind me"), selection: $date, in: Date()..., displayedComponents: [.date, .hourAndMinute])
                    .datePickerStyle(.graphical)
                    .environment(\.locale, L10n.shared.locale)
                Text(tr("The chat leaves your list until then, then comes back.")).font(.footnote).foregroundStyle(Palette.inkMuted)
            }
            .navigationTitle(tr("Remind at"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(tr("Set")) { set(date); dismiss() }.disabled(date <= Date())
                }
            }
        }
    }
}

/// A Bot's stat tiles under the topic (the web's BotTiles): outcome, shipped, company spend, wake-ups.
struct BotTiles: View {
    let b: BotStats
    /// A tap opens the Bot's page: a chevron says so.
    var more = false
    var body: some View {
        HStack(spacing: 8) {
            if b.isInboxManager, let ib = b.ib {
                tile(tr("Inbox manager"), !ib.on ? tr("Off") : b.working ? tr("Working now") : tr("On"), warn: b.stuck != nil)
                tile(tr("Looked at"), "\(ib.looked)")
                tile(tr("Drafts ready"), "\(ib.drafts)")
                tile(tr("AI use"), BotStats.money(b.aiCost ?? 0))
            } else {
                tile(tr("Outcome"), b.bot.metric?.text ?? b.stateText)
                tile(tr("Shipped"), b.shipped == 1 ? tr("{n} PR", ["n": b.shipped]) : tr("{n} PRs", ["n": b.shipped]))
                tile(tr("Spend"), b.budget > 0 ? "\(BotStats.money(b.spent)) / \(BotStats.money(b.budget))" : BotStats.money(b.spent), warn: b.budgetState != "ok" && b.budget > 0)
                tile(tr("Next"), b.working ? tr("now") : b.nextWake.map(BotStats.when) ?? tr("none"))
            }
            if more { Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Palette.inkFaint) }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background {
            Palette.bg.overlay(alignment: .bottom) { Rectangle().fill(Palette.line).frame(height: 0.5) }
        }
    }
    private func tile(_ head: String, _ value: String, warn: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(head).font(.caption2).foregroundStyle(Palette.inkFaint).lineLimit(1)
            Text(value).font(.caption.weight(.semibold)).foregroundStyle(warn ? Palette.danger : Palette.ink).lineLimit(2).minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(8)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 10))
        .accessibilityElement(children: .combine)
    }
}

/// No title in the navigation bar (the chat's topic bar shows it whole). iOS 18 removes it; iOS 17 keeps an empty
/// principal item in its place (TaskDetailView's toolbar).
private struct NoBarTitle: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 18, *) { content.toolbar(removing: .title) } else { content }
    }
}

/// A chat exported as Markdown, for the share sheet. `name`: the same file name as the server's (web/exportmd.ts exportFileName).
struct ExportedFile: Identifiable {
    let id = UUID()
    let url: URL

    static func name(_ title: String) -> String {
        // Unicode scalars, not Characters: the split and the limit of 60 count code points like the server.
        // CharacterSet.alphanumerics is the categories L*, M* and N*.
        let dash: Unicode.Scalar = "-"
        var kept: [Unicode.Scalar] = []
        var gap = false
        for s in title.lowercased().precomposedStringWithCanonicalMapping.unicodeScalars {
            guard CharacterSet.alphanumerics.contains(s) else { gap = true; continue }
            if gap && !kept.isEmpty { kept.append(dash) }
            gap = false
            kept.append(s)
        }
        var cut = Array(kept.prefix(60))
        while cut.last == dash { cut.removeLast() }
        let slug = String(String.UnicodeScalarView(cut))
        return (slug.isEmpty ? "task" : slug) + ".md"
    }
}

// MARK: - History and session commands
private extension TaskChat {
    var editable: Bool { own && !store.offline && task != nil && store.api != nil }
    var canAddSide: Bool { editable && task?.status != "archived" && task?.channel == nil && task?.incognito != true }
    var recipients: [PersonItem] {
        store.people.values.filter { $0.id != task?.owner || task?.ownerOffer != nil }.sorted { $0.name < $1.name }
    }

    var sideTabs: some View {
        SideTabs(tabs: model.seen.tabs, current: taskId, open: openTask, archive: editable ? archiveSide : nil,
                 add: canAddSide && !branching ? { branch(nil) } : nil)
    }

    func forkAction(_ e: ChatEvent) -> (() -> Void)? {
        guard editable, task?.incognito != true, ChatHistory.message(e) else { return nil }
        return { branch(e.id) }
    }

    func rewindAction(_ e: ChatEvent) -> (() -> Void)? {
        guard editable, ChatHistory.checkpoint(task, e) else { return nil }
        return { rewindTarget = ChatRewindTarget(messages: [e]) }
    }

    func chooseCheckpoint() {
        rewindTarget = ChatRewindTarget(messages: Array(events.filter { ChatHistory.checkpoint(task, $0) }.reversed()))
    }

    func restoreDraft(_ text: String?) {
        if let text {
            Drafts.restore(taskId, text)
            if draft.isEmpty { draft = text }
            else if !draft.contains(text) { draft = text + "\n\n" + draft }
            focused = true
        }
        Task { await load(); await store.refresh(full: false) }
    }

    func archiveSide(_ side: TaskItem) {
        let current = store.pairing
        Task {
            guard await store.run(side.id, "archive"), current == store.pairing else { return }
            if visible, taskId == side.id, let parent = side.sideOf { openTask(parent) }
            store.show(tr("Archived"), undo: { Task { await store.run(side.id, "unarchive") } }, reopen: side.id, icon: "archivebox")
        }
    }

    func branch(_ eventId: String?) {
        guard editable, let api = store.api, !branching else { return }
        let current = store.pairing
        branching = true
        Task {
            defer { branching = false }
            do {
                let result: ChatHistory.Opened
                if let eventId { result = try await api.historyAction(taskId, "fork", ["eventId": eventId]) }
                else { result = try await api.historyAction(taskId, "side") }
                guard current == store.pairing else { return }
                if let text = result.text { Drafts.set(result.newTaskId, text) }
                let data = try await api.send("/api/tasks/\(API.pathPart(result.newTaskId))")
                guard current == store.pairing else { return }
                store.add(try JSONDecoder().decode(TaskItem.self, from: data))
                if visible { openTask(result.newTaskId) }
            } catch { self.error = error.localizedDescription }
        }
    }

    var slash: Bool { editable && quote == nil && files.isEmpty && draft.hasPrefix("/") }

    func loadCommands() async -> [ChatHistory.Command]? {
        if let commands { return commands }
        guard let api = store.api else { return nil }
        do {
            let list = try await api.slashCommands(taskId)
            commands = list
            return list
        } catch { if !Task.isCancelled { self.error = error.localizedDescription }; return nil }
    }

    func runCommandAction(_ name: String, _ body: [String: Any] = [:]) async {
        let previous = draft
        if await store.run(taskId, name, body: body) {
            if previous.hasPrefix("/"), draft == previous { draft = "" }
            await load()
        }
    }

    func choose(_ command: ChatHistory.Command) {
        switch command.run.kind {
        case "agent": draft = "/" + command.name + " "; focused = true
        case "clear": clearConversation = true
        case "output": Task { await runCommandAction("slash", ["name": command.name]) }
        case "command":
            switch command.run.id {
            case "compact": Task { await runCommandAction("compact") }; return
            case "rewind": chooseCheckpoint()
            case "model": showModels = true
            case "account": showAccounts = true
            case "report-bug": openReport()
            case "setup": showSetup = true
            case "settings": commandPage = .settings
            case "connectors": commandPage = .connectors
            case "search": commandPage = .search
            case "help": commandPage = .help
            default: error = tr("Open this command on your computer."); return
            }
            draft = ""
        default: break
        }
    }

    @ViewBuilder private func commandView(_ page: CommandPage) -> some View {
        switch page {
        case .connectors: NavigationStack { LoginsView() }
        case .settings: SettingsView()
        case .search: HistorySearch(tasks: ChatHistory.rollUp(store.tasks).filter { store.shown($0) }, open: openTask)
        case .help:
            NavigationStack {
                List(commands ?? []) { command in
                    VStack(alignment: .leading) {
                        Text("/" + command.name).font(.headline)
                        Text(command.run.kind == "agent" ? command.description : tr(command.description))
                    }
                }.navigationTitle(tr("Help"))
            }
        }
    }
}

private struct HistorySearch: View {
    let tasks: [TaskItem]
    let open: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    var body: some View {
        NavigationStack {
            let found = SearchMatch.filter(tasks, query) { [$0.rowTitle, $0.cwd] }
            List {
                ForEach(found) { task in
                    Button { dismiss(); open(task.id) } label: { Text(task.rowTitle, highlighting: query) }
                }
                if found.isEmpty && !SearchMatch.terms(query).isEmpty {
                    SearchEmptyView(query: query, things: tr("chats")) { query = "" }
                }
            }
            .pinnedSearch($query, prompt: tr("Search chats"))
            .navigationTitle(tr("Chats"))
        }
    }
}

/// Full list of Linear issues referenced in a chat, opened from the chat's ⋯ menu.
private struct LinearIssuesSheet: View {
    let issues: [LinearIssue]
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List(issues) { issue in
                if let url = URL(string: issue.url) {
                    Link(destination: url) {
                        HStack(alignment: .top, spacing: 10) {
                            Circle()
                                .fill(Color(personHex: issue.state.color) ?? Palette.inkMuted)
                                .frame(width: 9, height: 9)
                                .padding(.top, 5)
                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 6) {
                                    Text(issue.identifier)
                                        .font(.caption.monospaced().weight(.semibold))
                                        .foregroundStyle(Palette.ink)
                                    Text(issue.state.name)
                                        .font(.caption2.weight(.medium))
                                        .foregroundStyle(Color(personHex: issue.state.color) ?? Palette.inkMuted)
                                        .padding(.horizontal, 6).padding(.vertical, 2)
                                        .overlay(Capsule().strokeBorder(Color(personHex: issue.state.color) ?? Palette.line, lineWidth: 1))
                                }
                                Text(issue.title)
                                    .font(.subheadline)
                                    .foregroundStyle(Palette.ink)
                                if let assignee = issue.assignee, !assignee.isEmpty {
                                    Text(assignee)
                                        .font(.caption)
                                        .foregroundStyle(Palette.inkMuted)
                                }
                            }
                            Spacer(minLength: 4)
                            Image(systemName: "arrow.up.right")
                                .font(.caption)
                                .foregroundStyle(Palette.inkFaint)
                                .padding(.top, 4)
                        }
                        .padding(.vertical, 2)
                    }
                    .buttonStyle(.plain)
                }
            }
            .navigationTitle("Linear") // i18n-ignore: product name
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(tr("Close")) { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }
}
